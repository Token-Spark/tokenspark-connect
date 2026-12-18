#!/usr/bin/env node
'use strict';

/**
 * TokenSpark MCP stdio → Streamable HTTP 桥。
 * 输入/输出：MCP 标准的换行分隔 JSON-RPC；上游：HTTP POST + JSON 或 SSE 响应。
 * API Key 只从 TOKENSPARK_API_KEY 环境变量读取，绝不出现在 argv 或 stdout。
 */
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

function validateEndpoint(value) {
  const url = new URL(value);
  const local = ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('MCP endpoint 必须使用 HTTPS（仅本机测试允许 HTTP）。');
  }
  return url;
}

function parseSseBlock(block) {
  const data = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return [];
  const text = data.join('\n');
  if (text.trim() === '[DONE]') return [];
  return [text];
}

function responseMessages(contentType, body) {
  if (contentType.includes('text/event-stream')) {
    return body.split(/\r?\n\r?\n/).flatMap(parseSseBlock).filter((text) => text.trim()).map((text) => JSON.parse(text));
  }
  if (!body.trim()) return [];
  const parsed = JSON.parse(body);
  return Array.isArray(parsed) ? parsed : [parsed];
}

class Bridge {
  constructor(endpoint, apiKey) {
    this.endpoint = validateEndpoint(endpoint);
    this.apiKey = apiKey;
    this.sessionId = null;
    this.protocolVersion = null;
  }

  headers() {
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      'User-Agent': 'TokenSpark-MCP-Stdio/0.1'
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    if (this.protocolVersion) headers['MCP-Protocol-Version'] = this.protocolVersion;
    return headers;
  }

  async send(message) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch(this.endpoint, {
        method: 'POST', headers: this.headers(), body: JSON.stringify(message),
        signal: controller.signal, redirect: 'error'
      });
      this.sessionId = response.headers.get('mcp-session-id') || this.sessionId;
      const contentType = response.headers.get('content-type') || '';
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_RESPONSE_BYTES) throw new Error('上游响应超过 16 MiB。');
      const body = buffer.toString('utf8');
      if (!response.ok) throw new Error(`上游 HTTP ${response.status}：${body.slice(0, 300)}`);
      const primary = Array.isArray(message) ? message[0] : message;
      if (primary && primary.method === 'initialize' && primary.params && primary.params.protocolVersion) {
        this.protocolVersion = primary.params.protocolVersion;
      }
      return responseMessages(contentType, body);
    } finally { clearTimeout(timer); }
  }

  errorResponse(message, error) {
    const primary = Array.isArray(message) ? message[0] : message;
    if (!primary || primary.id === undefined || primary.id === null) return [];
    return [{ jsonrpc: '2.0', id: primary.id, error: { code: -32000, message: `TokenSpark MCP 桥接失败：${String(error.message || error).slice(0, 500)}` } }];
  }
}

async function main() {
  const endpoint = process.argv[2];
  if (!endpoint || endpoint === '--help') {
    process.stderr.write('用法：node tokenspark-mcp-stdio.cjs https://mcp.example.com/mcp\nKey 从 TOKENSPARK_API_KEY 环境变量读取。\n');
    process.exitCode = endpoint ? 0 : 2;
    return;
  }
  if (!process.env.TOKENSPARK_API_KEY) throw new Error('缺少 TOKENSPARK_API_KEY 环境变量。');
  const bridge = new Bridge(endpoint, process.env.TOKENSPARK_API_KEY);
  let buffer = '';
  let queue = Promise.resolve();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      queue = queue.then(async () => {
        let message;
        try { message = JSON.parse(line); } catch (error) {
          process.stderr.write(`忽略无效 JSON 输入：${error.message}\n`);
          return;
        }
        try {
          const responses = await bridge.send(message);
          for (const response of responses) process.stdout.write(`${JSON.stringify(response)}\n`);
        } catch (error) {
          process.stderr.write(`请求失败：${String(error.message || error).replace(/sk-[A-Za-z0-9_-]+/g, '[已脱敏]')}\n`);
          for (const response of bridge.errorResponse(message, error)) process.stdout.write(`${JSON.stringify(response)}\n`);
        }
      }).catch((error) => process.stderr.write(`桥接内部错误：${error.message}\n`));
    }
  });
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { Bridge, parseSseBlock, responseMessages, validateEndpoint };
