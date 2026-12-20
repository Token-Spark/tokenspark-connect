const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, write, assertConfidentialMode, claudePath, codexPath, KEY } = require('./helpers');

test('预览 diff 脱敏；应用前备份，原子写入与 0600 权限', async (t) => {
  const { manager, env } = fixture(t);
  const original = '{"name":"keep-me","env":{"OTHER":"yes"}}\n';
  write(claudePath(env), original);
  const plan = manager.preview('claude-code', { apiKey: KEY });
  assert.equal(JSON.stringify(plan).includes(KEY), false);
  assert.ok(plan.files[0].diff.includes('[API Key 已脱敏]') || plan.files[0].diff.includes('[已脱敏]'));
  assert.equal(Object.hasOwn(plan, 'changes'), false); // 公开计划没有 after 明文。
  await assert.rejects(manager.apply(plan.id, { consent: false }), (error) => error.code === 'CONSENT_REQUIRED');
  const result = await manager.apply(plan.id, { consent: true });
  const config = JSON.parse(fs.readFileSync(claudePath(env), 'utf8'));
  assert.equal(config.name, 'keep-me');
  assert.equal(config.env.OTHER, 'yes');
  assert.equal(config.env.ANTHROPIC_BASE_URL, 'https://tokenspark.uno');
  assert.equal(config.env.ANTHROPIC_AUTH_TOKEN, KEY);
  // 冲突键从「写空串」改为「删除」：空串在部分客户端里仍算已设置，会把请求继续导向 Bedrock。
  assert.equal(Object.hasOwn(config.env, 'CLAUDE_CODE_USE_BEDROCK'), false);
  assertConfidentialMode(claudePath(env), 0o600);
  const manifest = JSON.parse(fs.readFileSync(path.join(result.backupDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'applied');
  const backup = path.join(result.backupDir, manifest.entries[0].backupFile);
  assert.equal(fs.readFileSync(backup, 'utf8'), original);
  assertConfidentialMode(backup, 0o600);
  assertConfidentialMode(path.join(result.backupDir, 'manifest.json'), 0o600);
});

test('外部改动拒写：不覆盖、不创建应用备份', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{}\n');
  const plan = manager.preview('claude-code', { apiKey: KEY });
  write(claudePath(env), '{"user":"edited-after-preview"}\n');
  await assert.rejects(manager.apply(plan.id, { consent: true }), (error) => error.code === 'EXTERNAL_MODIFICATION');
  assert.equal(JSON.parse(fs.readFileSync(claudePath(env), 'utf8')).user, 'edited-after-preview');
  assert.equal(manager.listBackups('claude-code').length, 0);
});

test('预览 10 分钟过期，旧预览被新预览替换', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{}\n');
  let now = Date.now();
  manager.now = () => now;
  const first = manager.preview('claude-code', { apiKey: KEY });
  const second = manager.preview('claude-code', { apiKey: KEY });
  await assert.rejects(manager.apply(first.id, { consent: true }), (error) => error.code === 'PLAN_NOT_FOUND');
  now += 10 * 60 * 1000 + 1;
  await assert.rejects(manager.apply(second.id, { consent: true }), (error) => error.code === 'PLAN_EXPIRED');
});

test('同一计划并发确认只成功一次', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{}\n');
  const plan = manager.preview('claude-code', { apiKey: KEY });
  const results = await Promise.allSettled([manager.apply(plan.id, { consent: true }), manager.apply(plan.id, { consent: true })]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.code, 'PLAN_NOT_FOUND');
});

test('一键还原恢复原文；接入后外部改动会阻止还原', async (t) => {
  const { manager, env } = fixture(t);
  const original = '{"keep":123}\n';
  write(claudePath(env), original);
  const plan = manager.preview('claude-code', { apiKey: KEY });
  const applied = await manager.apply(plan.id, { consent: true });
  await manager.restore(applied.backupId);
  assert.equal(fs.readFileSync(claudePath(env), 'utf8'), original);
  const secondPlan = manager.preview('claude-code', { apiKey: KEY });
  await manager.apply(secondPlan.id, { consent: true });
  write(claudePath(env), '{"new":"manual-change"}\n');
  await assert.rejects(manager.restoreLatest('claude-code'), (error) => error.code === 'RESTORE_DRIFT');
  assert.equal(fs.readFileSync(claudePath(env), 'utf8'), '{"new":"manual-change"}\n');
});

test('原本不存在的文件在还原时删除', async (t) => {
  const { manager, env } = fixture(t);
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  const plan = manager.preview('claude-code', { apiKey: KEY });
  await manager.apply(plan.id, { consent: true });
  assert.equal(fs.existsSync(claudePath(env)), true);
  await manager.restoreLatest('claude-code');
  assert.equal(fs.existsSync(claudePath(env)), false);
});

test('Codex auth.json 作为只读守卫：预览后变化会拒写', async (t) => {
  const { manager, env } = fixture(t);
  write(codexPath(env), '');
  write(path.join(env.CODEX_HOME, 'auth.json'), '{"OPENAI_API_KEY":"old"}\n');
  const plan = manager.preview('codex', { apiKey: KEY });
  write(path.join(env.CODEX_HOME, 'auth.json'), '{"OPENAI_API_KEY":"new-login"}\n');
  await assert.rejects(manager.apply(plan.id, { consent: true }), (error) => error.code === 'EXTERNAL_MODIFICATION');
  assert.equal(fs.readFileSync(codexPath(env), 'utf8'), '');
});

test('符号链接配置拒绝写入', async (t) => {
  const { manager, env, root } = fixture(t);
  const target = write(path.join(root, 'real-settings.json'), '{}\n');
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  fs.symlinkSync(target, claudePath(env));
  assert.throws(() => manager.preview('claude-code', { apiKey: KEY }), (error) => error.code === 'SYMLINK_REJECTED');
  assert.equal(fs.readFileSync(target, 'utf8'), '{}\n');
});

test('诊断导出与日志不包含 Key 或完整配置', (t) => {
  const { manager, env } = fixture(t);
  const target = path.join(env.TOKENSPARK_CONNECT_HOME, 'diagnostic.json');
  manager.logger.addSecret(KEY);
  manager.logger.info('test.secret', { apiKey: KEY, nested: { authorization: `Bearer ${KEY}` }, text: `token=${KEY}` });
  manager.exportDiagnostics(target, { clients: manager.scan(), logs: manager.logger.recent(), raw: KEY });
  const content = fs.readFileSync(target, 'utf8');
  assert.equal(content.includes(KEY), false);
  assert.match(content, /已脱敏/);
  assertConfidentialMode(target, 0o600);
});

test('多文件写入中途失败会回滚已写文件并保留失败清单', async (t) => {
  const { manager, env } = fixture(t);
  // 在预览计划里追加第二个文件，模拟多文件写入；第二个文件失败时第一个必须回滚。
  const publicPlan = manager.preview('chatgpt', { apiKey: KEY, model: 'glm-5.3-flash' });
  const internal = manager.plans.get('chatgpt');
  const first = internal.changes[0].path;
  const second = path.join(env.TOKENSPARK_CONNECT_HOME, 'second.toml');
  const { readSnapshot } = require('../core/fs-utils');
  internal.changes.push({ path: second, before: readSnapshot(second), after: 'second\n', kind: 'toml' });
  const rename = fs.renameSync;
  fs.renameSync = function (source, target) {
    if (target === second) {
      const error = new Error('injected rename failure');
      error.code = 'EINJECTED';
      throw error;
    }
    return rename.call(fs, source, target);
  };
  t.after(() => { fs.renameSync = rename; });
  await assert.rejects(manager.apply(publicPlan.id, { consent: true }), (error) => error.code === 'APPLY_ROLLED_BACK');
  assert.equal(fs.existsSync(first), false, '第一个文件必须回滚删除');
  assert.equal(fs.existsSync(second), false);
  const manifests = fs.readdirSync(path.join(env.TOKENSPARK_CONNECT_HOME, 'backups'));
  assert.equal(manifests.length, 1);
  const manifest = JSON.parse(fs.readFileSync(path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', manifests[0], 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'failed');
  assert.equal(manager.listBackups('chatgpt').length, 0);
});

test('WorkBuddy 一键写入后可整文件还原', async (t) => {
  const { manager, env } = fixture(t);
  const { workbuddyPath } = require('./helpers');
  const original = `${JSON.stringify({ models: [{ id: 'keep-me', vendor: 'Other', url: 'https://other.example/v1/chat/completions', apiKey: 'k' }] }, null, 2)}\n`;
  write(workbuddyPath(env), original);
  const plan = manager.preview('workbuddy', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  assert.notEqual(fs.readFileSync(workbuddyPath(env), 'utf8'), original);
  assert.equal(manager.listBackups('workbuddy').length, 1);
  await manager.restoreLatest('workbuddy');
  assert.equal(fs.readFileSync(workbuddyPath(env), 'utf8'), original, '还原必须回到接入前的字节内容');
});
