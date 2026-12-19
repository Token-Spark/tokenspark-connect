'use strict';
/**
 * P0-1 落地测试：所有权守卫接进适配器，以及「按归属还原」（只清我们写的键）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, write, assertConfidentialMode, claudePath, codexPath, workbuddyPath, KEY } = require('./helpers');

test('Claude：用户的 permissions / hooks / statusLine / 自定义 env 一字不动', async (t) => {
  const { manager, env } = fixture(t);
  const userConfig = {
    permissions: { allow: ['Bash(npm test:*)'], deny: ['Read(./secrets/**)'] },
    hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo done' }] }] },
    statusLine: { type: 'command', command: 'git status -sb' },
    env: { OTHER: 'keep', ANTHROPIC_API_KEY: 'sk-user-own-key' },
    includeCoAuthoredBy: false
  };
  write(claudePath(env), `${JSON.stringify(userConfig, null, 2)}\n`);

  const plan = manager.preview('claude-code', { apiKey: KEY });
  const applied = await manager.apply(plan.id, { consent: true });
  const written = JSON.parse(fs.readFileSync(claudePath(env), 'utf8'));

  assert.deepEqual(written.permissions, userConfig.permissions);
  assert.deepEqual(written.hooks, userConfig.hooks);
  assert.deepEqual(written.statusLine, userConfig.statusLine);
  assert.equal(written.includeCoAuthoredBy, false);
  assert.equal(written.env.OTHER, 'keep');
  assert.equal(written.env.ANTHROPIC_BASE_URL, 'https://tokenspark.uno');
  assert.equal(written.env.ANTHROPIC_AUTH_TOKEN, KEY);
  // 冲突键改为「删除」而不是写空串：空串在某些客户端里仍算「已设置」。
  assert.equal(Object.hasOwn(written.env, 'ANTHROPIC_API_KEY'), false);
  assert.equal(Object.hasOwn(written.env, 'CLAUDE_CODE_USE_BEDROCK'), false);

  const manifest = JSON.parse(fs.readFileSync(path.join(applied.backupDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.ownership.clientId, 'claude-code');
  assert.equal(manifest.ownership.owned['env.ANTHROPIC_AUTH_TOKEN'], KEY);
  assert.equal(manifest.ownership.removed['env.ANTHROPIC_API_KEY'], 'sk-user-own-key');
  // 清单里只能有 Key 的用途记录，不能把 Key 明文写进可被随手分享的文件……这里要落盘，
  // 因为还原需要它；但文件权限必须是 0600，且不能被导出诊断。
  assertConfidentialMode(path.join(applied.backupDir, 'manifest.json'), 0o600);
});

test('Claude：按归属还原只清我们的键，保留用户接入后的新编辑', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), `${JSON.stringify({
    permissions: { allow: ['Bash'] },
    env: { ANTHROPIC_API_KEY: 'sk-user-own-key', OTHER: 'keep' }
  }, null, 2)}\n`);

  const plan = manager.preview('claude-code', { apiKey: KEY });
  const applied = await manager.apply(plan.id, { consent: true });

  // 用户接入后自己又改了点东西（这是常态，不能被我们回滚掉）。
  const afterUserEdit = JSON.parse(fs.readFileSync(claudePath(env), 'utf8'));
  afterUserEdit.permissions.allow.push('Read');
  afterUserEdit.env.MY_NEW_VAR = 'mine';
  afterUserEdit.env.ANTHROPIC_MODEL = 'user-picked-model';
  write(claudePath(env), `${JSON.stringify(afterUserEdit, null, 2)}\n`);

  const result = await manager.restore(applied.backupId, { mode: 'ownership' });
  assert.equal(result.mode, 'ownership');
  const restored = JSON.parse(fs.readFileSync(claudePath(env), 'utf8'));

  assert.equal(Object.hasOwn(restored.env, 'ANTHROPIC_BASE_URL'), false, '我们写的地址要清掉');
  assert.equal(Object.hasOwn(restored.env, 'ANTHROPIC_AUTH_TOKEN'), false, '我们写的 Key 要清掉');
  assert.equal(restored.env.ANTHROPIC_API_KEY, 'sk-user-own-key', '被我们清掉的用户原值要恢复');
  assert.equal(restored.env.MY_NEW_VAR, 'mine', '用户新加的键不能丢');
  assert.equal(restored.env.ANTHROPIC_MODEL, 'user-picked-model', '用户改过的值不能覆盖回我们的');
  assert.deepEqual(restored.permissions.allow, ['Bash', 'Read'], '用户的其它编辑不能丢');
  assert.equal(restored.env.OTHER, 'keep');
});

test('Claude：整文件还原仍然拒绝覆盖外部改动', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{}\n');
  const plan = manager.preview('claude-code', { apiKey: KEY });
  const applied = await manager.apply(plan.id, { consent: true });
  write(claudePath(env), '{"manual":"change"}\n');
  await assert.rejects(manager.restore(applied.backupId), (error) => error.code === 'RESTORE_DRIFT');
});

test('Codex：用户自己的 provider 段与注释保留', async (t) => {
  const { manager, env } = fixture(t);
  const original = [
    '# 我自己的配置，别动',
    'model_provider = "openai"',
    'model = "gpt-5"',
    '',
    '[model_providers.openai]',
    'name = "OpenAI"',
    'base_url = "https://api.openai.com/v1"',
    'wire_api = "responses"',
    '',
    '[mcp_servers.local]',
    'command = "npx"',
    'args = ["-y", "some-mcp"]',
    ''
  ].join('\n');
  write(codexPath(env), original);
  const plan = manager.preview('codex', { apiKey: KEY });
  await manager.apply(plan.id, { consent: true });
  const written = fs.readFileSync(codexPath(env), 'utf8');

  assert.ok(written.includes('# 我自己的配置，别动'), '用户注释必须保留');
  assert.ok(written.includes('[model_providers.openai]'));
  assert.ok(written.includes('base_url = "https://api.openai.com/v1"'), '别的 provider 地址不能被改');
  assert.ok(written.includes('[mcp_servers.local]'), '用户自己的 MCP 段不能丢');
  assert.ok(written.includes('[model_providers.tokenspark]'));
});

test('WorkBuddy：外来模型条目逐字节保留，只增改我们自己的', async (t) => {
  const { manager, env } = fixture(t);
  const foreign = { id: 'my-lora', name: '本地 LoRA', vendor: 'Self', url: 'http://127.0.0.1:8000/v1/chat/completions', apiKey: 'local', maxInputTokens: 4096 };
  write(workbuddyPath(env), `${JSON.stringify({ models: [foreign], availableModels: ['my-lora'], theme: 'dark' }, null, 2)}\n`);

  const plan = manager.preview('workbuddy', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  const written = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));

  assert.deepEqual(written.models[0], foreign, '外来条目必须原对象不变');
  assert.equal(written.theme, 'dark');
  assert.deepEqual(written.availableModels, ['my-lora', 'glm-5.3-flash']);
  const ours = written.models.find((entry) => entry.id === 'glm-5.3-flash');
  assert.equal(ours.vendor, 'TokenSpark');
});

test('WorkBuddy：按归属还原不碰外来条目与用户主题', async (t) => {
  const { manager, env } = fixture(t);
  const foreign = { id: 'my-lora', url: 'http://127.0.0.1:8000/v1/chat/completions' };
  write(workbuddyPath(env), `${JSON.stringify({ models: [foreign], availableModels: ['my-lora'] }, null, 2)}\n`);
  const plan = manager.preview('workbuddy', { apiKey: KEY, model: 'glm-5.3-flash' });
  const applied = await manager.apply(plan.id, { consent: true });

  const edited = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));
  edited.theme = 'light';
  write(workbuddyPath(env), `${JSON.stringify(edited, null, 2)}\n`);

  await manager.restore(applied.backupId, { mode: 'ownership' });
  const restored = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));
  assert.deepEqual(restored.models, [foreign]);
  assert.deepEqual(restored.availableModels, ['my-lora']);
  assert.equal(restored.theme, 'light');
});

test('适配器越权会被当场拒绝（守卫不是装饰）', () => {
  const { assertRespected, OwnershipViolation } = require('../core/ownership');
  const { ClaudeCodeAdapter } = require('../core/adapters/claude-code');
  const adapter = new ClaudeCodeAdapter({ env: {}, platform: 'linux', apiBaseUrl: 'https://tokenspark.uno/v1', locale: 'zh-CN' });
  const before = { permissions: { allow: [] }, env: {} };
  const bad = { permissions: { allow: ['Bash'] }, env: { ANTHROPIC_AUTH_TOKEN: 'x' } };
  assert.throws(() => assertRespected(adapter.id, before, bad), OwnershipViolation);
});
