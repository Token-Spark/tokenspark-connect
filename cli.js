#!/usr/bin/env node
'use strict';
const path = require('node:path');
const os = require('node:os');
const { ConfigManager, verifyHealth, dryRunSelfCheck, Logger, publicError } = require('./core');

function argument(name, fallback = undefined) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
function has(name) { return process.argv.includes(`--${name}`); }
function output(value) { process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); }

async function main() {
  const command = process.argv[2] || 'scan';
  const apiKey = process.env.TOKENSPARK_API_KEY || '';
  const apiBaseUrl = argument('base-url', 'https://tokenspark.uno/v1');
  const mcpUrl = argument('mcp-url', 'https://mcp.tokenspark.uno/mcp');
  const logger = new Logger({ secrets: apiKey ? [apiKey] : [] });
  const manager = new ConfigManager({ apiBaseUrl, mcpUrl, logger });
  if (has('dry-run')) { output(await dryRunSelfCheck({ baseUrl: apiBaseUrl })); return; }
  if (command === 'scan') { output(manager.scan()); return; }
  if (command === 'verify') {
    const health = await verifyHealth({ baseUrl: apiBaseUrl, apiKey, logger });
    output({ health, clients: manager.scan({ health }) });
    if (!health.ok) process.exitCode = 1;
    return;
  }
  if (command === 'doctor') { output({ selfCheck: await dryRunSelfCheck({ baseUrl: apiBaseUrl }), clients: manager.scan(), logs: logger.recent() }); return; }
  if (command === 'preview') {
    const client = argument('client');
    if (!client) throw new Error('缺少 --client');
    output(manager.preview(client, { apiKey, model: argument('model', (client === 'codex' || client === 'chatgpt') ? 'glm-5.3-flash' : ''), authMode: argument('auth-mode', 'inline'), mcpUrl }));
    return;
  }
  if (command === 'apply') {
    const client = argument('client');
    if (!client) throw new Error('缺少 --client');
    if (!has('yes')) throw new Error('apply 会先在本进程生成预览；确认写入请添加 --yes。CLI 不持久化 Key，请用 TOKENSPARK_API_KEY 环境变量传入。');
    const plan = manager.preview(client, { apiKey, model: argument('model', (client === 'codex' || client === 'chatgpt') ? 'glm-5.3-flash' : ''), authMode: argument('auth-mode', 'inline'), mcpUrl });
    output(plan);
    output(await manager.apply(plan.id, { consent: has('yes') }));
    return;
  }
  if (command === 'backups') { output(manager.listBackups(argument('client'))); return; }
  if (command === 'restore') {
    const backup = argument('backup');
    output(backup ? await manager.restore(backup) : await manager.restoreLatest(argument('client')));
    return;
  }
  if (command === 'chatgpt-serve') {
    // ChatGPT 只认公网 HTTPS 的 MCP Server：本进程把 TokenSpark 包成本地 MCP，再用隧道暴露。
    const port = Number(argument('port', '8788'));
    const server = require('./core/mcp/http-server.cjs').createServer({
      baseUrl: apiBaseUrl, apiKey, defaultModel: argument('model', 'glm-5.3-flash')
    });
    server.listen(port, '127.0.0.1', () => {
      output({
        ok: true,
        localUrl: `http://127.0.0.1:${port}/mcp?token=${server.connectorToken}`,
        healthUrl: `http://127.0.0.1:${port}/health`,
        connectorPath: `/mcp?token=${server.connectorToken}`,
        tunnelCommand: `cloudflared tunnel --url http://127.0.0.1:${port}`,
        note: '把隧道给出的 https 域名 + /mcp?token=... 填进 ChatGPT 的 Add custom MCP server。令牌是本进程随机生成，不含你自己的 API Key。'
      });
    });
    return;
  }
  if (command === 'diagnostics') {
    const target = argument('output', path.join(os.tmpdir(), `tokenspark-diagnostics-${Date.now()}.json`));
    manager.exportDiagnostics(target, { node: process.version, platform: process.platform, clients: manager.scan(), logs: logger.recent() });
    output({ ok: true, target });
    return;
  }
  throw new Error(`未知命令：${command}。支持 scan / preview / apply / restore / backups / verify / doctor / diagnostics / chatgpt-serve`);
}

main().catch((error) => {
  const safe = publicError(error);
  process.stderr.write(`${JSON.stringify(safe)}\n`);
  process.exitCode = 1;
});
