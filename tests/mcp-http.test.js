const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../core/mcp/http-server.cjs');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function rpc(port, body, token = 'test-token') {
  return fetch(`http://127.0.0.1:${port}/mcp?token=${token}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
}

test('本地 MCP：initialize / tools/list / tools/call 走真实 HTTP', async (t) => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body), auth: options.headers.Authorization });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'relay answer' } }] }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  };
  const server = createServer({ baseUrl: 'https://tokenspark.uno/v1', apiKey: 'sk-unit-secret', fetchImpl, token: 'test-token' });
  const port = await listen(server);
  t.after(() => server.close());

  const init = await (await rpc(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'tokenspark-mcp');

  const list = await (await rpc(port, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map((tool) => tool.name), ['tokenspark_chat', 'tokenspark_list_models']);

  const call = await (await rpc(port, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tokenspark_chat', arguments: { prompt: 'ping' } } })).json();
  assert.equal(call.result.content[0].text, 'relay answer');
  assert.equal(calls[0].url, 'https://tokenspark.uno/v1/chat/completions');
  assert.equal(calls[0].auth, 'Bearer sk-unit-secret');
  assert.equal(calls[0].body.max_tokens, 1024);

  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(JSON.stringify(health).includes('sk-unit-secret'), false);
});

test('本地 MCP：令牌不对拒绝，未知方法与方法不存在都给出错误码', async (t) => {
  const server = createServer({
    baseUrl: 'https://tokenspark.uno/v1', apiKey: 'sk-unit-secret', token: 'test-token',
    fetchImpl: async () => new Response('{}', { status: 200 })
  });
  const port = await listen(server);
  t.after(() => server.close());

  const denied = await rpc(port, { jsonrpc: '2.0', id: 1, method: 'ping' }, 'wrong');
  assert.equal(denied.status, 401);

  const unknownTool = await (await rpc(port, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nope', arguments: {} } })).json();
  assert.equal(unknownTool.error.code, -32602);

  const unknownMethod = await (await rpc(port, { jsonrpc: '2.0', id: 3, method: 'resources/list' })).json();
  assert.equal(unknownMethod.error.code, -32601);

  const notification = await rpc(port, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notification.status, 202);
});

test('本地 MCP：上游报错时不泄露 Key', async (t) => {
  const server = createServer({
    baseUrl: 'https://tokenspark.uno/v1', apiKey: 'sk-unit-secret', token: 'test-token',
    fetchImpl: async () => new Response('{"error":"quota"}', { status: 402 })
  });
  const port = await listen(server);
  t.after(() => server.close());
  const failed = await (await rpc(port, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tokenspark_chat', arguments: { prompt: 'x' } } })).json();
  assert.equal(failed.error.code, -32000);
  assert.match(failed.error.message, /HTTP 402/);
  assert.equal(JSON.stringify(failed).includes('sk-unit-secret'), false);
});
