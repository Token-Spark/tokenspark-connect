'use strict';
/** MCP 端点校验：公网必须 HTTPS，只有本机回环允许 HTTP。 */
const { ConnectError } = require('../errors');

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackHost(hostname) {
  return LOOPBACK.has(String(hostname || '').toLowerCase());
}

function validateMcpUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new ConnectError('INVALID_MCP_URL', 'MCP 地址无效。'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ConnectError('INVALID_MCP_URL', 'MCP 地址必须是 http(s) URL。');
  }
  if (url.protocol !== 'https:' && !isLoopbackHost(url.hostname)) {
    throw new ConnectError('INSECURE_MCP_URL', 'MCP 服务必须使用公网 HTTPS；仅本机测试允许 HTTP。');
  }
  return url.toString();
}

module.exports = { validateMcpUrl, isLoopbackHost, LOOPBACK };
