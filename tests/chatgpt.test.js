const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, KEY } = require('./helpers');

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

test('ChatGPT：拒绝非 HTTPS 的 MCP 地址，不生成假的接入', (t) => {
  const { manager } = fixture(t);
  manager.context.mcpUrl = 'http://example.com/mcp';
  assert.throws(() => manager.chatgptGuide(), (error) => error.code === 'INSECURE_MCP_URL');
  manager.context.mcpUrl = 'file:///tmp/mcp';
  assert.throws(() => manager.chatgptGuide(), (error) => error.code === 'INVALID_MCP_URL');
});

test('ChatGPT：写入只落在 TokenSpark 自己的导出目录，不碰客户端文件', async (t) => {
  const { manager, env } = fixture(t);
  const { reference, guide } = manager.adapter('chatgpt').paths(env);
  const plan = manager.preview('chatgpt', {});
  assert.equal(plan.requiresConsent, false);
  assert.ok(plan.files.every((file) => file.path.startsWith(manager.stateHome)));
  await manager.apply(plan.id, { consent: false });
  const written = JSON.parse(fs.readFileSync(reference, 'utf8'));
  assert.equal(written['server URL'], 'https://mcp.tokenspark.uno/mcp');
  assert.equal(fs.readFileSync(guide, 'utf8').includes('sk-'), false);
  assert.equal(manager.scan().find((c) => c.id === 'chatgpt').state, 'tokenspark_pending');
  // 还原后回到「未生成」状态，可重新生成
  await manager.restoreLatest('chatgpt');
  assert.equal(fs.existsSync(reference), false);
  assert.equal(manager.scan().find((c) => c.id === 'chatgpt').state, 'installed_unconfigured');
});
