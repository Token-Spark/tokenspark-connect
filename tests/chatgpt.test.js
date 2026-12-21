const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { fixture, KEY, codexPath } = require('./helpers');
const { STATES } = require('../core/constants');

test('ChatGPT：guide 输出可直接粘贴的字段，且不含 Key', (t) => {
  const { manager } = fixture(t);
  const guide = manager.chatgptGuide();
  assert.equal(guide.name, 'TokenSpark');
  assert.equal(guide.serverUrl, 'https://mcp.tokenspark.uno/mcp');
  assert.equal(guide.transport, 'streamable-http');
  assert.ok(guide.steps.length >= 4);
  assert.ok(guide.limits.some((limit) => limit.includes('base_url') || limit.includes('API 地址')));
  assert.match(guide.localServeCommand, /chatgpt-serve/);
  assert.match(guide.tunnelCommand, /cloudflared/);
  const serialized = JSON.stringify(guide);
  assert.equal(serialized.includes(KEY), false);
  assert.equal(serialized.includes('sk-'), false, 'guide 里不能出现任何 key 片段');
  assert.equal(guide.clipboard, 'TokenSpark\nhttps://mcp.tokenspark.uno/mcp');
});

test('ChatGPT：拒绝非 HTTPS 的 MCP 地址（网页版兜底）', (t) => {
  const { manager } = fixture(t);
  manager.context.mcpUrl = 'http://example.com/mcp';
  assert.throws(() => manager.chatgptGuide(), (error) => error.code === 'INSECURE_MCP_URL');
  manager.context.mcpUrl = 'file:///tmp/mcp';
  assert.throws(() => manager.chatgptGuide(), (error) => error.code === 'INVALID_MCP_URL');
});

test('ChatGPT：一键写入共用 config.toml，含 features 开关与脱敏 diff', async (t) => {
  const { manager, env } = fixture(t);
  const config = codexPath(env);
  const plan = manager.preview('chatgpt', { apiKey: KEY, model: 'glm-5.3-flash' });
  assert.equal(plan.requiresConsent, true);
  assert.equal(plan.files.length, 1);
  assert.equal(plan.files[0].path, config);
  assert.equal(plan.files[0].diff.includes(KEY), false, '预览 diff 必须脱敏');
  assert.match(plan.files[0].diff, /api_key_model_discovery = true/);
  await manager.apply(plan.id, { consent: true });

  const written = fs.readFileSync(config, 'utf8');
  assert.match(written, /model_provider = "tokenspark"/);
  assert.match(written, /model = "glm-5.3-flash"/);
  assert.match(written, /\[model_providers\.tokenspark\]/);
  assert.match(written, /wire_api = "responses"/);
  assert.match(written, /model_catalog_url = "https:\/\/tokenspark\.uno\/v1\/models"/);
  assert.match(written, /experimental_bearer_token = "sk-test-super-secret-1234567890"/);
  assert.match(written, /\[features\]/);
  assert.match(written, /api_key_model_discovery = true/);

  // 配置正确 + 健康检查通过即「已接入」；重启提示仍在 warnings 里，但不阻塞主状态。
  const connected = manager.scan({ health: { ok: true } }).find((c) => c.id === 'chatgpt');
  assert.equal(connected.state, STATES.CONNECTED);
  assert.ok(connected.warnings.some((warning) => warning.includes('再启动') || warning.includes('重启')));
  assert.equal(connected.capability, 'config_write');
  // 没有健康结果时仍是待验证，不假报成功。
  assert.equal(manager.scan().find((c) => c.id === 'chatgpt').state, STATES.PENDING);

  // 还原后回到「已安装，未配置」。
  await manager.restoreLatest('chatgpt');
  assert.equal(fs.existsSync(config), false);
  assert.equal(manager.scan().find((c) => c.id === 'chatgpt').state, STATES.UNCONFIGURED);
});

test('ChatGPT：合并进用户已有 config.toml，不冲掉其它 provider 与 feature 开关', async (t) => {
  const { manager, env } = fixture(t);
  const config = codexPath(env);
  const original = [
    'model = "gpt-5"',
    '',
    '[features]',
    'other_feature = true',
    '',
    '[model_providers.openai]',
    'name = "OpenAI"',
    'base_url = "https://api.openai.com/v1"',
    ''
  ].join('\n');
  fs.mkdirSync(require('node:path').dirname(config), { recursive: true });
  fs.writeFileSync(config, original, { mode: 0o600 });
  const plan = manager.preview('chatgpt', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });

  const written = fs.readFileSync(config, 'utf8');
  assert.match(written, /other_feature = true/, '用户的其它 feature 开关必须保留');
  assert.match(written, /\[model_providers\.openai\]/, '用户的其它 provider 段必须保留');
  assert.match(written, /base_url = "https:\/\/api\.openai\.com\/v1"/);
  assert.equal((written.match(/\[model_providers\.tokenspark\]/g) || []).length, 1);
  assert.equal((written.match(/\[features\]/g) || []).length, 1, '不能重复声明 [features]');
  assert.match(written, /api_key_model_discovery = true/);
});

test('ChatGPT：env 模式不写 Key，但设 env_key', async (t) => {
  const { manager, env } = fixture(t);
  const config = codexPath(env);
  const plan = manager.preview('chatgpt', { apiKey: KEY, model: 'glm-5.3-flash', authMode: 'env' });
  assert.equal(plan.requiresConsent, false);
  await manager.apply(plan.id, { consent: false });
  const written = fs.readFileSync(config, 'utf8');
  assert.match(written, /env_key = "TOKENSPARK_API_KEY"/);
  assert.equal(written.includes(KEY), false);
  const detected = manager.scan().find((c) => c.id === 'chatgpt');
  assert.equal(detected.state, STATES.PENDING);
});
