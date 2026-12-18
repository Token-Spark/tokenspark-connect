const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, write, claudePath, codexPath, workbuddyPath, KEY } = require('./helpers');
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

test('WorkBuddy：保留其他 MCP server，TokenSpark 只到待验；Provider 明确禁用', async (t) => {
  const { manager, env } = fixture(t);
  write(workbuddyPath(env), JSON.stringify({ mcpServers: { filesystem: { command: 'filesystem-server' } } }));
  const plan = manager.preview('workbuddy', { apiKey: KEY });
  await manager.apply(plan.id, { consent: true });
  const config = JSON.parse(fs.readFileSync(workbuddyPath(env), 'utf8'));
  assert.equal(config.mcpServers.filesystem.command, 'filesystem-server');
  assert.equal(config.mcpServers.tokenspark.env.TOKENSPARK_API_KEY, KEY);
  assert.equal(manager.scan().find((c) => c.id === 'workbuddy').state, STATES.PENDING);
  const { WorkBuddyProviderAdapter } = require('../core/adapters/workbuddy-provider');
  const provider = new WorkBuddyProviderAdapter({ env });
  assert.equal(provider.isEnabled(), false);
  assert.throws(() => provider.buildChanges(), /尚未验证/);
});

test('ChatGPT：只生成参考文件，永远不因 API 健康检查变成已接入', async (t) => {
  const { manager, env, root } = fixture(t);
  const exe = path.join(root, 'LocalAppData', 'Microsoft', 'WindowsApps', 'ChatGPT.exe');
  // 让候选路径在 win32 语义下命中；路径内容只是检测 fixture。
  manager.platform = 'win32'; manager.context.platform = 'win32';
  write(exe, 'fixture');
  const before = manager.scan({ health: { ok: true } }).find((c) => c.id === 'chatgpt');
  assert.equal(before.state, STATES.UNCONFIGURED);
  const plan = manager.preview('chatgpt', {});
  await manager.apply(plan.id, { consent: false });
  const after = manager.scan({ health: { ok: true } }).find((c) => c.id === 'chatgpt');
  assert.equal(after.state, STATES.PENDING);
  assert.notEqual(after.state, STATES.CONNECTED);
  assert.equal(fs.readFileSync(exe, 'utf8'), 'fixture');
});
