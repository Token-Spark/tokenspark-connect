const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, write, claudePath, codexPath, workbuddyPath, workbuddyLegacyPath, KEY } = require('./helpers');
const { STATES } = require('../core/constants');

test('六态：未安装与已安装未配置', (t) => {
  const empty = fixture(t, []);
  assert.equal(empty.manager.scan().find((c) => c.id === 'claude-code').state, STATES.NOT_INSTALLED);
  const { manager, env } = fixture(t);
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  write(claudePath(env), '{}\n');
  const result = manager.scan().find((c) => c.id === 'claude-code');
  assert.equal(result.state, STATES.UNCONFIGURED);
  assert.equal(result.canApply, true);
});

test('六态：指向他处、TokenSpark 待验、已接入可用', (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://other.example/v1', ANTHROPIC_AUTH_TOKEN: KEY } }));
  assert.equal(manager.scan().find((c) => c.id === 'claude-code').state, STATES.ELSEWHERE);
  write(claudePath(env), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno', ANTHROPIC_AUTH_TOKEN: KEY } }));
  assert.equal(manager.scan().find((c) => c.id === 'claude-code').state, STATES.PENDING);
  assert.equal(manager.scan({ health: { ok: true } }).find((c) => c.id === 'claude-code').state, STATES.CONNECTED);
});

test('六态：坏 JSON 与缺失 token 都进入异常，不假报成功', (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{bad json');
  assert.equal(manager.scan().find((c) => c.id === 'claude-code').state, STATES.ERROR);
  write(claudePath(env), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno' } }));
  const missing = manager.scan({ health: { ok: true } }).find((c) => c.id === 'claude-code');
  assert.equal(missing.state, STATES.ERROR);
});

test('Codex：TOML 检测、auth.json 只读检查、file 存储警告', async (t) => {
  const { manager, env } = fixture(t);
  write(codexPath(env), 'model = "gpt-old"\ncli_auth_credentials_store = "file"\n');
  write(path.join(env.CODEX_HOME, 'auth.json'), '{"OPENAI_API_KEY":"existing-login"}\n');
  const plan = manager.preview('codex', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  const config = fs.readFileSync(codexPath(env), 'utf8');
  assert.match(config, /model_provider = "tokenspark"/);
  assert.match(config, /wire_api = "responses"/);
  assert.match(config, /experimental_bearer_token/);
  assert.equal(fs.readFileSync(path.join(env.CODEX_HOME, 'auth.json'), 'utf8'), '{"OPENAI_API_KEY":"existing-login"}\n');
  const pending = manager.scan().find((c) => c.id === 'codex');
  assert.equal(pending.state, STATES.PENDING);
  assert.ok(pending.warnings.some((warning) => warning.includes('file')));
  assert.equal(manager.scan({ health: { ok: true } }).find((c) => c.id === 'codex').state, STATES.CONNECTED);
});

test('Codex：坏 TOML 进入异常且 preview 拒绝', (t) => {
  const { manager, env } = fixture(t);
  write(codexPath(env), '[model_providers.tokenspark\nbase_url = nope');
  assert.equal(manager.scan().find((c) => c.id === 'codex').state, STATES.ERROR);
  assert.throws(() => manager.preview('codex', { apiKey: KEY }), /TOML 配置损坏/);
});

test('WorkBuddy：合并写入 models.json，保留其他模型，只到待验', async (t) => {
  const { manager, env } = fixture(t);
  write(workbuddyPath(env), JSON.stringify({
    models: [{ id: 'deepseek-chat', name: 'deepseek', vendor: 'DeepSeek', url: 'https://api.deepseek.com/v1/chat/completions', apiKey: 'other-key' }],
    availableModels: ['deepseek-chat'],
    theme: 'dark'
  }, null, 2));
  const plan = manager.preview('workbuddy', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  const config = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));
  assert.equal(config.theme, 'dark', '未知顶层字段必须保留');
  assert.equal(config.models.length, 2);
  assert.equal(config.models[0].id, 'deepseek-chat');
  assert.equal(config.models[0].apiKey, 'other-key');
  const added = config.models[1];
  assert.equal(added.id, 'glm-5.3-flash');
  assert.equal(added.name, 'TokenSpark');
  assert.equal(added.vendor, 'TokenSpark');
  assert.equal(added.url, 'https://tokenspark.uno/v1/chat/completions');
  assert.equal(added.apiKey, KEY);
  assert.equal(added.supportsToolCall, true);
  assert.deepEqual(config.availableModels, ['deepseek-chat', 'glm-5.3-flash']);
  const pending = manager.scan().find((c) => c.id === 'workbuddy');
  assert.equal(pending.state, STATES.PENDING);
  assert.equal(pending.canApply, true);
  assert.ok(pending.warnings.some((warning) => warning.includes('完全退出')));
  assert.ok(pending.warnings.some((warning) => warning.includes('明文')));
  // 配置正确 + 健康检查通过即「已接入」；重启提示保留，不再阻塞主状态。
  const healthy = manager.scan({ health: { ok: true } }).find((c) => c.id === 'workbuddy');
  assert.equal(healthy.state, STATES.CONNECTED);
  assert.ok(healthy.warnings.some((warning) => warning.includes('完全退出')));
});

test('WorkBuddy：Windows 真机顶层数组 schema 可检测并一键追加', async (t) => {
  const { manager, env } = fixture(t);
  const original = [{
    id: 'claude-fable-5-2', name: 'claude-fable-5-2', vendor: 'Custom',
    url: 'https://tokenspark.uno/v1', apiKey: 'old-key',
    supportsReasoning: true, reasoning: { supportedEfforts: ['low', 'high'] }
  }];
  write(workbuddyPath(env), JSON.stringify(original, null, 2));
  assert.equal(manager.scan().find((c) => c.id === 'workbuddy').state, STATES.PENDING);

  const plan = manager.preview('workbuddy', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  const config = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));
  assert.equal(Array.isArray(config), true, '顶层数组形态必须保留');
  assert.equal(config.length, 2);
  assert.equal(config[0].apiKey, 'old-key');
  const added = config[1];
  assert.equal(added.id, 'glm-5.3-flash');
  assert.equal(added.url, 'https://tokenspark.uno/v1');
  assert.equal(added.apiKey, KEY);
  assert.deepEqual(added.reasoning, { supportedEfforts: ['low', 'high'] });
  assert.equal(manager.scan().find((c) => c.id === 'workbuddy').state, STATES.PENDING);
});

test('WorkBuddy：没有 models.json 时以官方 schema 新建，坏 JSON 不覆盖', async (t) => {
  const { manager, env } = fixture(t);
  fs.mkdirSync(env.WORKBUDDY_HOME, { recursive: true });
  assert.equal(manager.scan().find((c) => c.id === 'workbuddy').state, STATES.UNCONFIGURED);
  const plan = manager.preview('workbuddy', { apiKey: KEY });
  await manager.apply(plan.id, { consent: true });
  const created = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));
  assert.equal(created.models.length, 1);
  assert.equal(created.models[0].id, 'glm-5.3-flash');
  assert.equal(fs.readFileSync(workbuddyPath(env), 'utf8').includes('\uFEFF'), false, 'UTF-8 不能带 BOM');

  write(workbuddyPath(env), '{broken');
  assert.equal(manager.scan().find((c) => c.id === 'workbuddy').state, STATES.ERROR);
  assert.throws(() => manager.preview('workbuddy', { apiKey: KEY }), /JSON/);
  assert.equal(fs.readFileSync(workbuddyPath(env), 'utf8'), '{broken');
});

test('WorkBuddy：指向他处与旧版 ~/.codebuddy 兼容识别', async (t) => {
  const { manager, env } = fixture(t);
  write(workbuddyPath(env), JSON.stringify({ models: [{ id: 'x', vendor: 'Other', url: 'https://other.example/v1/chat/completions', apiKey: 'k' }] }));
  assert.equal(manager.scan().find((c) => c.id === 'workbuddy').state, STATES.ELSEWHERE);

  fs.rmSync(env.WORKBUDDY_HOME, { recursive: true, force: true });
  write(workbuddyLegacyPath(env), JSON.stringify({ models: [{ id: 'glm-5.3-flash', vendor: 'TokenSpark', url: 'https://tokenspark.uno/v1/chat/completions', apiKey: KEY }] }));
  const legacy = manager.scan().find((c) => c.id === 'workbuddy');
  assert.equal(legacy.installed, true);
  assert.equal(legacy.state, STATES.PENDING);
  assert.ok(legacy.warnings.some((warning) => warning.includes('.codebuddy')));
});

test('ChatGPT：桌面端共用 config.toml 一键写入，验证通过后标记已接入并保留重启提示', async (t) => {
  const { manager, env, root } = fixture(t);
  const exe = path.join(root, 'LocalAppData', 'Microsoft', 'WindowsApps', 'ChatGPT.exe');
  // 让候选路径在 win32 语义下命中；路径内容只是检测 fixture。
  manager.platform = 'win32'; manager.context.platform = 'win32';
  write(exe, 'fixture');
  const before = manager.scan({ health: { ok: true } }).find((c) => c.id === 'chatgpt');
  assert.equal(before.state, STATES.UNCONFIGURED);
  assert.equal(before.desktop, true);
  const plan = manager.preview('chatgpt', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  const after = manager.scan({ health: { ok: true } }).find((c) => c.id === 'chatgpt');
  assert.equal(after.state, STATES.CONNECTED);
  assert.equal(after.capability, 'config_write');
  assert.ok(after.warnings.some((warning) => warning.includes('再启动') || warning.includes('重启')));
  assert.ok(fs.readFileSync(codexPath(env), 'utf8').includes('api_key_model_discovery = true'));
  // 桌面程序本体文件不能被改动。
  assert.equal(fs.readFileSync(exe, 'utf8'), 'fixture');
});

test('模型选择：用户指定的模型 ID 写进各客户端配置', async (t) => {
  const chosen = 'deepseek-v3-custom';
  const cases = [
    ['claude-code', claudePath, (text) => assert.equal(JSON.parse(text).env.ANTHROPIC_MODEL, chosen)],
    ['codex', codexPath, (text) => assert.match(text, new RegExp(`model = "${chosen}"`))],
    ['chatgpt', codexPath, (text) => assert.match(text, new RegExp(`model = "${chosen}"`))],
    ['workbuddy', workbuddyPath, (text) => assert.equal(JSON.parse(text).models[0].id, chosen)]
  ];
  for (const [clientId, pathOf, check] of cases) {
    const context = fixture(t);
    const plan = context.manager.preview(clientId, { apiKey: KEY, model: chosen });
    await context.manager.apply(plan.id, { consent: true });
    check(fs.readFileSync(pathOf(context.env), 'utf8'));
  }
});
