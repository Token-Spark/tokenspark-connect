const test = require('node:test');
const assert = require('node:assert/strict');
const { Bridge, parseSseBlock, responseMessages, validateEndpoint } = require('../core/mcp/stdio-bridge.cjs');
const { validateMcpUrl } = require('../core/mcp/url');

test('MCP SSE 多行 data 与 DONE 解析', () => {
  assert.deepEqual(parseSseBlock('event: message\ndata: {"jsonrpc":\ndata: "2.0"}\n\n'), ['{"jsonrpc":\n"2.0"}']);
  assert.deepEqual(parseSseBlock('data: [DONE]'), []);
  const messages = responseMessages('text/event-stream', 'data: {"jsonrpc":"2.0","id":1,"result":{}}\n\ndata: [DONE]\n\n');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].id, 1);
});

test('MCP JSON 与空 202 响应解析', () => {
  assert.deepEqual(responseMessages('application/json', '{"jsonrpc":"2.0","id":2}'), [{ jsonrpc: '2.0', id: 2 }]);
  assert.deepEqual(responseMessages('application/json', '[{"id":1},{"id":2}]'), [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(responseMessages('', ''), []);
});

test('MCP 只允许 HTTPS 或本机 HTTP', () => {
  assert.equal(validateEndpoint('https://mcp.tokenspark.uno/mcp').protocol, 'https:');
  assert.equal(validateEndpoint('http://127.0.0.1:3000/mcp').protocol, 'http:');
  assert.throws(() => validateEndpoint('http://example.com/mcp'), /HTTPS/);
  assert.throws(() => validateMcpUrl('file:///tmp/mcp'), (error) => error.code === 'INVALID_MCP_URL');
  assert.throws(() => validateMcpUrl('not a url'), (error) => error.code === 'INVALID_MCP_URL');
  assert.equal(validateMcpUrl('http://127.0.0.1:8788/mcp'), 'http://127.0.0.1:8788/mcp');
  assert.equal(validateMcpUrl('https://abc.trycloudflare.com/mcp?token=x'), 'https://abc.trycloudflare.com/mcp?token=x');
});

test('MCP 请求头从环境语义取 Key，支持 session 与协议版本', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let seen;
  global.fetch = async (_url, options) => {
    seen = options;
    return new Response('{"jsonrpc":"2.0","id":1,"result":{}}', { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 'session-1' } });
  };
  const bridge = new Bridge('https://mcp.tokenspark.uno/mcp', 'secret-key');
  const result = await bridge.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(result.length, 1);
  assert.equal(seen.headers.Authorization, 'Bearer secret-key');
  assert.equal(bridge.sessionId, 'session-1');
  assert.equal(bridge.protocolVersion, '2025-03-26');
  assert.equal(bridge.headers()['Mcp-Session-Id'], 'session-1');
});
