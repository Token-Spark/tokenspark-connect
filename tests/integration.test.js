const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

test('端到端：真实 stdio 子进程 → 本机 HTTP MCP → SSE 响应', async (t) => {
  const key = 'integration-secret';
  const server = http.createServer((request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${key}`);
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const message = JSON.parse(body);
      response.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'local-session' });
      response.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26' } })}\n\n`);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'core', 'mcp', 'stdio-bridge.cjs'), `http://127.0.0.1:${port}/mcp`], {
    env: { ...process.env, TOKENSPARK_API_KEY: key }, stdio: ['pipe', 'pipe', 'pipe']
  });
  t.after(() => { child.kill(); server.close(); });
  const response = await new Promise((resolve, reject) => {
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => reject(new Error(`桥接超时；stderr=${stderr}`)), 5000);
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(stdout.trim())); }
    });
    child.on('error', reject);
    child.stdin.write('{"jsonrpc":"2.0","id":7,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}\n');
  });
  assert.equal(response.id, 7);
  assert.equal(response.result.protocolVersion, '2025-03-26');
});

test('CLI dry-run 实际进程可执行，不需要 Key 或网络', async () => {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'cli.js'), '--dry-run'], { env: { ...process.env, TOKENSPARK_API_KEY: '' } });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(JSON.parse(stdout)) : reject(new Error(stderr)));
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.ok, true);
});
