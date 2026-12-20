#!/usr/bin/env node
'use strict';
/**
 * 本地 MCP（Streamable HTTP）服务：把 TokenSpark 的 OpenAI 兼容接口包成一个 MCP 工具。
 *
 * 用途只有一个：ChatGPT 的自定义连接器要求「公网 HTTPS 的 MCP Server URL」。
 * 本进程监听 127.0.0.1，用户再用 cloudflared 之类的隧道把它变成 HTTPS 地址。
 *
 * 安全边界：
 * - 默认只绑定 127.0.0.1，不监听 0.0.0.0。
 * - 公网可见的地址上不带 TokenSpark 的 Key；URL 里带的是本进程随机生成的连接器令牌，
 *   Key 只存在于本进程内存（来自环境变量），不出现在响应、错误或日志里。
 * - 令牌可用 ?token= 或 Authorization: Bearer 传入。
 */
const http = require('node:http');
const crypto = require('node:crypto');

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'tokenspark-mcp', version: '0.1.4' };
const MAX_BODY_BYTES = 1024 * 1024;

const TOOLS = [
  {
    name: 'tokenspark_chat',
    description: 'Ask any model served by the TokenSpark relay (OpenAI-compatible /v1/chat/completions) and return its reply.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The user message to send.' },
        model: { type: 'string', description: 'Model id available on TokenSpark. Defaults to the configured model.' },
        max_output_tokens: { type: 'integer', description: 'Upper bound for the reply length.', minimum: 1, maximum: 8192 }
      },
      required: ['prompt'],
      additionalProperties: false
    }
  },
  {
    name: 'tokenspark_list_models',
    description: 'List model ids currently available to this TokenSpark API key.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function tokenFromRequest(req, url) {
  const query = url.searchParams.get('token');
  if (query) return query;
  const header = String(req.headers.authorization || '');
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
}

function json(res, status, value) {
  const body = `${JSON.stringify(value)}\n`;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id, error: { code, message } }; }

function createToolRunner({ baseUrl, apiKey, fetchImpl = globalThis.fetch, defaultModel = 'glm-5.3-flash' }) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new Error('TokenSpark base URL 无效');
  if (!apiKey) throw new Error('缺少 TokenSpark API Key（请用 TOKENSPARK_API_KEY 环境变量传入）');
  const authHeaders = { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', Accept: 'application/json' };

  async function chat(args) {
    const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
    if (!prompt) throw new Error('prompt 不能为空');
    const model = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : defaultModel;
    const maxTokens = Number.isInteger(args.max_output_tokens) ? Math.min(Math.max(args.max_output_tokens, 1), 8192) : 1024;
    const response = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens, stream: false })
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`TokenSpark 返回 HTTP ${response.status}：${text.slice(0, 300)}`);
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error('TokenSpark 返回了非 JSON 响应'); }
    const content = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message
      ? parsed.choices[0].message.content
      : '';
    if (!content) throw new Error('TokenSpark 响应里没有 message.content');
    return String(content);
  }

  async function listModels() {
    const response = await fetchImpl(`${base}/models`, { method: 'GET', headers: authHeaders });
    const text = await response.text();
    if (!response.ok) throw new Error(`TokenSpark 返回 HTTP ${response.status}：${text.slice(0, 300)}`);
    const parsed = JSON.parse(text);
    const ids = Array.isArray(parsed.data)
      ? parsed.data.map((item) => (typeof item === 'string' ? item : item && item.id)).filter(Boolean)
      : [];
    return ids;
  }

  return { chat, listModels, baseUrl: base, defaultModel };
}

function createServer(options) {
  const runner = createToolRunner(options);
  const token = String(options.token || crypto.randomBytes(24).toString('base64url'));

  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { json(res, 400, { error: 'bad url' }); return; }
    if (req.method === 'GET' && url.pathname === '/health') {
      json(res, 200, { ok: true, server: SERVER_INFO.name, model: runner.defaultModel });
      return;
    }
    if (url.pathname !== '/mcp' && url.pathname !== '/') { json(res, 404, { error: 'not found' }); return; }
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return; }
    if (!constantTimeEqual(tokenFromRequest(req, url), token)) { json(res, 401, { error: 'invalid connector token' }); return; }

    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', async () => {
      let message;
      try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { json(res, 400, rpcError(null, -32700, 'parse error')); return; }
      const messages = Array.isArray(message) ? message : [message];
      const responses = [];
      for (const item of messages) {
        const id = item && item.id !== undefined ? item.id : null;
        const method = item && item.method;
        try {
          if (method === 'initialize') {
            responses.push(rpcResult(id, {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: { tools: { listChanged: false } },
              serverInfo: SERVER_INFO,
              instructions: 'TokenSpark relay tools. Use tokenspark_chat to ask a model, tokenspark_list_models to see available ids.'
            }));
          } else if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
            /* 通知无需响应 */
          } else if (method === 'ping') {
            responses.push(rpcResult(id, {}));
          } else if (method === 'tools/list') {
            responses.push(rpcResult(id, { tools: TOOLS }));
          } else if (method === 'tools/call') {
            const params = (item && item.params) || {};
            const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
            if (params.name === 'tokenspark_chat') {
              const answer = await runner.chat(args);
              responses.push(rpcResult(id, { content: [{ type: 'text', text: answer }], isError: false }));
            } else if (params.name === 'tokenspark_list_models') {
              const ids = await runner.listModels();
              responses.push(rpcResult(id, { content: [{ type: 'text', text: ids.join('\n') }], isError: false }));
            } else {
              responses.push(rpcError(id, -32602, `unknown tool: ${String(params.name)}`));
            }
          } else {
            responses.push(rpcError(id, -32601, `method not found: ${String(method)}`));
          }
        } catch (error) {
          responses.push(rpcError(id, -32000, String(error && error.message ? error.message : error).slice(0, 500)));
        }
      }
      if (!responses.length) { res.writeHead(202); res.end(); return; }
      json(res, 200, Array.isArray(message) ? responses : responses[0]);
    });
  });

  server.connectorToken = token;
  server.runner = runner;
  return server;
}

module.exports = { createServer, createToolRunner, TOOLS, PROTOCOL_VERSION, SERVER_INFO };
