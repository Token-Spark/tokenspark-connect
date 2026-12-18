const fs = require('node:fs');
const path = require('node:path');
const { workbuddyHome, resolveStateHome } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { ConnectError, publicError } = require('../errors');
const { parseJson, serializeJson, defaultCommandExists, anyPathExists, baseResult } = require('./base');

function validateMcpUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new ConnectError('INVALID_MCP_URL', 'MCP 地址无效。'); }
  const local = ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new ConnectError('INSECURE_MCP_URL', 'MCP 服务必须使用公网 HTTPS；仅本机测试允许 HTTP。');
  }
  return url.toString();
}

class WorkBuddyAdapter {
  constructor(context) { this.context = context; this.id = 'workbuddy'; }
  get locale() { return this.context.locale || 'zh-CN'; }
  setLocale(locale) { this.context.locale = normalizeLocale(locale); return this.locale; }
  stateLabel(state) { return msg(this.locale, `state.${state}`); }
  paths(env = this.context.env) {
    const root = workbuddyHome(env, this.context.platform);
    return {
      root,
      config: path.join(root, 'mcp.json'),
      bridge: path.join(resolveStateHome(env), 'bin', 'tokenspark-mcp-stdio.cjs')
    };
  }
  detect() {
    const env = this.context.env;
    const { root, config, bridge } = this.paths(env);
    const result = baseResult(this.id, 'WorkBuddy', 'mcp_stdio_bridge', this.locale);
    result.configPaths = [config, bridge];
    const commandExists = this.context.commandExists || defaultCommandExists;
    result.installed = commandExists('workbuddy', env, this.context.platform) || anyPathExists([root, config]);
    result.details.push(`MCP 配置：${config}`);
    result.warnings.push(msg(this.locale, 'warn.workbuddy.mcpOnly'));
    result.warnings.push(msg(this.locale, 'warn.workbuddy.providerUnverified'));
    try {
      const snapshot = readSnapshot(config);
      const parsed = snapshot.exists ? parseJson(snapshot.content, config) : {};
      const servers = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
      const entry = servers.tokenspark;
      if (!result.installed) result.state = STATES.NOT_INSTALLED;
      else if (!entry) result.state = STATES.UNCONFIGURED;
      else {
        const args = Array.isArray(entry.args) ? entry.args : [];
        let endpointMatches = false;
        try { endpointMatches = validateMcpUrl(String(args[1] || '')) === validateMcpUrl(this.context.mcpUrl); } catch { endpointMatches = false; }
        if (args[0] === bridge && endpointMatches) result.state = STATES.PENDING;
        else result.state = STATES.ELSEWHERE;
        if (!entry.env || !entry.env.TOKENSPARK_API_KEY) {
          result.state = STATES.ERROR;
          result.warnings.push(msg(this.locale, 'warn.workbuddy.missingKey'));
        }
      }
      result.details.push(entry ? '已存在 mcpServers.tokenspark，只能标记为待验证，不能据此宣称 WorkBuddy 已可用。' : '尚未创建 mcpServers.tokenspark');
      result.details.push('运行桥接器需要 Node.js 20+；桥接文件会在应用时生成。');
    } catch (error) {
      result.state = STATES.ERROR;
      result.warnings.push(publicError(error).message);
    }
    result.stateLabel = this.stateLabel(result.state);
    result.canApply = result.installed;
    result.verified = null;
    return result;
  }
  buildChanges({ apiKey, mcpUrl = this.context.mcpUrl }) {
    if (!apiKey) throw new ConnectError('NO_API_KEY', 'WorkBuddy MCP 桥接需要 API Key。');
    const { config, bridge } = this.paths();
    const endpoint = validateMcpUrl(mcpUrl);
    const snapshot = readSnapshot(config);
    const parsed = snapshot.exists ? parseJson(snapshot.content, config) : {};
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new ConnectError('INVALID_JSON', 'mcp.json 顶层必须是对象。');
    const next = structuredClone(parsed);
    next.mcpServers = next.mcpServers && typeof next.mcpServers === 'object' && !Array.isArray(next.mcpServers) ? next.mcpServers : {};
    next.mcpServers.tokenspark = {
      command: process.execPath && path.basename(process.execPath).startsWith('node') ? process.execPath : 'node',
      args: [bridge, endpoint],
      env: { TOKENSPARK_API_KEY: apiKey }
    };
    const bridgeSource = fs.readFileSync(path.join(__dirname, '..', 'mcp', 'stdio-bridge.cjs'), 'utf8');
    const bridgeSnapshot = readSnapshot(bridge);
    return {
      changes: [
        { path: bridge, before: bridgeSnapshot, after: bridgeSource, kind: 'javascript' },
        { path: config, before: snapshot, after: serializeJson(next), kind: 'json' }
      ],
      warnings: [
        msg(this.locale, 'warn.workbuddy.keyInJson'),
        msg(this.locale, 'warn.workbuddy.remote', { endpoint }),
        msg(this.locale, 'warn.workbuddy.commandPath')
      ],
      requiresConsent: true
    };
  }
}

module.exports = { WorkBuddyAdapter, validateMcpUrl };
