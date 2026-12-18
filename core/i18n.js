'use strict';
/**
 * 主进程侧文案表。渲染层有自己的 src/renderer/i18n/*，两边 key 各自独立，
 * 但都遵守「加语言 = 加一份词条文件」的原则，不在组件里写死句子。
 */

const CATALOG = Object.freeze({
  'zh-CN': Object.freeze({
    'state.not_installed': '未安装',
    'state.installed_unconfigured': '已安装，未配置',
    'state.configured_elsewhere': '已配置，指向其他服务',
    'state.tokenspark_pending': '已指向 TokenSpark，待验证',
    'state.connected': '已接入，可用',
    'state.error': '异常，需要修复',
    'state.unverified_provider': '待真机验证',

    'warn.claude.consent': 'API Key 将写入 Claude Code 的 settings.json；POSIX 权限设为 0600；Windows 使用当前用户配置目录 ACL。应用内保存的副本使用系统钥匙串加密。',
    'warn.claude.conflict': '已清空 ANTHROPIC_API_KEY 与 Bedrock / Vertex / Foundry 开关，避免请求被其他通道接管；原有值可在备份中恢复。',
    'warn.claude.missingToken': 'ANTHROPIC_BASE_URL 已指向 TokenSpark，但缺少 ANTHROPIC_AUTH_TOKEN。',
    'warn.codex.storeFile': 'cli_auth_credentials_store={store}：Codex 会使用文件保存凭据。本工具不自动迁移现有登录态。',
    'warn.codex.authExists': '检测到已有 auth.json：本工具只读检查，不覆盖 ChatGPT/OpenAI 登录态，还原时也不会删除它。',
    'warn.codex.inlineKey': '为做到装完即用，API Key 将写入 config.toml 的 experimental_bearer_token（POSIX 0600；Windows 由当前用户配置目录 ACL 保护）。这是 Codex 配置中的明文字段，请确认本机磁盘与备份安全。',
    'warn.codex.envKey': '未向 config.toml 写入 Key。你必须自行在 Codex 运行环境中设置 TOKENSPARK_API_KEY，否则 Codex 无法鉴权。',
    'warn.codex.missingCredential': 'TokenSpark provider 已存在，但没有 experimental_bearer_token 或 env_key。',
    'warn.chatgpt.manualOnly': '只写入 TokenSpark 的导出目录，不修改任何 ChatGPT 文件。完成后仍需手工添加连接器并实测。',
    'warn.chatgpt.noCustomBase': '官方桌面客户端不支持通过本地配置文件自定义 OpenAI base_url；本工具不会改写 ChatGPT 登录或网络配置。',
    'warn.chatgpt.boundary': '这里只生成 MCP Connector 参考配置和手工步骤，不代表 ChatGPT 已接入，也不提供“一键破解”能力。',
    'warn.chatgpt.publicHttps': '需要 TokenSpark 提供公网 HTTPS MCP 服务；ChatGPT 连接器可用套餐、地区与审核要求以 OpenAI 当期文档为准。',
    'warn.chatgpt.generated': '已生成引导文件：{path}；仍需在 ChatGPT 中手工添加并验证。',
    'warn.workbuddy.mcpOnly': '当前仅验证 MCP stdio 配置写入；远程 MCP 服务可用性需在 TokenSpark 服务端另行验收。',
    'warn.workbuddy.providerUnverified': '自定义 API Provider / base_url 尚未验证，本版本不会写入相关字段。',
    'warn.workbuddy.entryExists': '已存在 mcpServers.tokenspark，只能标记为待验证，不能据此宣称 WorkBuddy 已可用。',
    'warn.workbuddy.noEntry': '尚未创建 mcpServers.tokenspark',
    'warn.workbuddy.nodeRuntime': '运行桥接器需要 Node.js 20+；桥接文件会在应用时生成。',
    'warn.workbuddy.missingKey': 'mcpServers.tokenspark 缺少 env.TOKENSPARK_API_KEY。',
    'warn.workbuddy.keyInJson': 'API Key 将写入 mcp.json 的 env（POSIX 0600；Windows 由用户目录 ACL 保护），桥接器只从环境变量读取，不在命令行参数或日志中携带 Key。',
    'warn.workbuddy.remote': '远程地址：{endpoint}。本工具只保证本地配置与桥接程序正确，不把配置写入等同于远端服务验收通过。',
    'warn.workbuddy.commandPath': '若 WorkBuddy 使用独立 Node 路径，请在应用中把 command 改为本机 Node.js 20+ 的绝对路径。',

    'config.codex.header': '# 本节由 TokenSpark Connect 写入，可用应用内的“还原”回滚；Key 为明文，请确认本机磁盘与备份安全。',
    'config.codex.headerEnv': '# 本节由 TokenSpark Connect 写入，凭据从环境变量 TOKENSPARK_API_KEY 读取，可在应用内“还原”。',

    'guide.chatgpt.warning': '这是人工填写参考，不是 ChatGPT 官方可导入格式。',
    'guide.chatgpt.token': '<在 ChatGPT 连接器设置中填写；不要分享真实 Key>',
    'guide.chatgpt.limitation1': '需要公网 HTTPS，不能直接填写 127.0.0.1 或局域网地址。',
    'guide.chatgpt.limitation2': '连接器功能受 ChatGPT 套餐、地区、工作区管理员和 OpenAI 审核政策限制。',
    'guide.chatgpt.limitation3': '此操作不修改 ChatGPT 客户端，也不能改变其默认模型 API。',
    'guide.chatgpt.title': 'TokenSpark × ChatGPT MCP Connector 手工接入说明',
    'guide.chatgpt.body': 'TokenSpark × ChatGPT MCP Connector 手工接入说明\n\n1. 先确认 TokenSpark 已在 {endpoint} 提供可公网访问的 HTTPS MCP 服务。\n2. 在 ChatGPT 支持连接器的版本中，打开设置 → 连接器/开发者模式（名称以当期客户端为准）。\n3. 新建连接器，名称填写 TokenSpark，URL 填写上述地址。\n4. 按界面支持的方式配置 Bearer Token。不要把真实 Key 写进参考 JSON 后分享。\n5. 保存后，在 ChatGPT 内实际调用一次连接器；只有该调用成功，才能认定接入完成。\n\n能力边界：本助手只生成本目录中的参考文件，没有修改 ChatGPT 客户端，也不会把健康检查成功显示为 ChatGPT 已接入。\n'
  }),
  en: Object.freeze({
    'state.not_installed': 'Not installed',
    'state.installed_unconfigured': 'Installed, not configured',
    'state.configured_elsewhere': 'Configured for another service',
    'state.tokenspark_pending': 'Points to TokenSpark, unverified',
    'state.connected': 'Connected and usable',
    'state.error': 'Needs repair',
    'state.unverified_provider': 'Awaiting device verification',

    'warn.claude.consent': 'The API key will be written to Claude Code settings.json (0600 on POSIX; current-user ACL on Windows). The copy kept inside the app is encrypted with the system keychain.',
    'warn.claude.conflict': 'ANTHROPIC_API_KEY and the Bedrock / Vertex / Foundry switches will be cleared so another channel cannot take over requests. Previous values remain in the backup.',
    'warn.claude.missingToken': 'ANTHROPIC_BASE_URL already points to TokenSpark, but ANTHROPIC_AUTH_TOKEN is missing.',
    'warn.codex.storeFile': 'cli_auth_credentials_store={store}: Codex will keep credentials in a file. This tool does not migrate an existing login.',
    'warn.codex.authExists': 'Existing auth.json detected: it is only inspected, never overwritten, and not deleted on restore.',
    'warn.codex.inlineKey': 'To make it work right after install, the API key goes into experimental_bearer_token in config.toml (0600 on POSIX; current-user ACL on Windows). This field is stored in plain text, so keep the disk and backups safe.',
    'warn.codex.envKey': 'No key was written to config.toml. You must export TOKENSPARK_API_KEY in the Codex runtime, otherwise Codex cannot authenticate.',
    'warn.codex.missingCredential': 'The TokenSpark provider exists but has neither experimental_bearer_token nor env_key.',
    'warn.chatgpt.manualOnly': 'Only the TokenSpark export folder is written; no ChatGPT file is touched. You still have to add the connector manually and test it.',
    'warn.chatgpt.noCustomBase': 'The official desktop app cannot point at a custom OpenAI base_url through a local file. This tool never rewrites ChatGPT sign-in or network settings.',
    'warn.chatgpt.boundary': 'This only generates an MCP connector reference and manual steps. It does not mean ChatGPT is connected, and it is not a way around OpenAI limits.',
    'warn.chatgpt.publicHttps': 'TokenSpark must expose a public HTTPS MCP service. Connector availability depends on the current OpenAI plan, region and review policy.',
    'warn.chatgpt.generated': 'Guide files written: {path}. You still need to add the connector in ChatGPT and verify it there.',
    'warn.workbuddy.mcpOnly': 'Only the MCP stdio config is written and verified locally. Remote MCP availability must be verified separately on the TokenSpark side.',
    'warn.workbuddy.providerUnverified': 'A custom API provider / base_url has not been verified, so this version writes no such fields.',
    'warn.workbuddy.entryExists': 'mcpServers.tokenspark exists and can only be marked unverified; do not claim WorkBuddy works from that alone.',
    'warn.workbuddy.noEntry': 'mcpServers.tokenspark has not been created yet',
    'warn.workbuddy.nodeRuntime': 'The bridge needs Node.js 20+; the bridge file is generated when you apply.',
    'warn.workbuddy.missingKey': 'mcpServers.tokenspark is missing env.TOKENSPARK_API_KEY.',
    'warn.workbuddy.keyInJson': 'The API key will be written to env in mcp.json (0600 on POSIX; current-user ACL on Windows). The bridge reads it from the environment only, never from argv or logs.',
    'warn.workbuddy.remote': 'Remote endpoint: {endpoint}. This tool guarantees the local config and bridge only; a written config is not a remote service acceptance.',
    'warn.workbuddy.commandPath': 'If WorkBuddy uses its own Node runtime, set command to the absolute path of Node.js 20+ inside the app.',

    'config.codex.header': '# Written by TokenSpark Connect. Roll back with Restore inside the app. The key is stored in plain text, so keep this disk and its backups safe.',
    'config.codex.headerEnv': '# Written by TokenSpark Connect. Credentials come from the TOKENSPARK_API_KEY environment variable; roll back with Restore inside the app.',

    'guide.chatgpt.warning': 'This is a manual reference, not an importable ChatGPT format.',
    'guide.chatgpt.token': '<Fill in under ChatGPT connector settings; never share a real key>',
    'guide.chatgpt.limitation1': 'A public HTTPS endpoint is required; 127.0.0.1 and LAN addresses do not work.',
    'guide.chatgpt.limitation2': 'Connector support depends on the ChatGPT plan, region, workspace admin and OpenAI review policy.',
    'guide.chatgpt.limitation3': 'This does not modify the ChatGPT client and cannot change its default model API.',
    'guide.chatgpt.title': 'TokenSpark × ChatGPT MCP Connector setup',
    'guide.chatgpt.body': 'TokenSpark × ChatGPT MCP Connector setup\n\n1. Confirm TokenSpark exposes a public HTTPS MCP service at {endpoint}.\n2. In a ChatGPT build that supports connectors, open Settings → Connectors / developer mode (the label follows the current client).\n3. Create a connector named TokenSpark with the URL above.\n4. Configure the bearer token the way the UI allows. Never paste a real key into the reference JSON and share it.\n5. After saving, call the connector once inside ChatGPT. Only a successful call counts as connected.\n\nBoundary: this assistant only writes the reference files in this folder. It does not modify the ChatGPT client and never reports a health check as a ChatGPT connection.\n'
  })
});

const SUPPORTED = Object.freeze(['zh-CN', 'en']);
const FALLBACK = 'zh-CN';

function normalizeLocale(value) {
  if (typeof value !== 'string') return FALLBACK;
  const lower = value.toLowerCase();
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  if (lower === 'zh' || lower.startsWith('zh-')) return 'zh-CN';
  return SUPPORTED.includes(value) ? value : FALLBACK;
}

function msg(locale, key, vars = {}) {
  const normalized = normalizeLocale(locale);
  const table = CATALOG[normalized] || CATALOG[FALLBACK];
  const template = table[key] !== undefined ? table[key] : CATALOG[FALLBACK][key];
  if (template === undefined) return key;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined ? String(vars[name]) : match));
}

function stateLabels(locale = FALLBACK) {
  const labels = {};
  for (const id of ['not_installed', 'installed_unconfigured', 'configured_elsewhere', 'tokenspark_pending', 'connected', 'error', 'unverified_provider']) {
    labels[id] = msg(locale, `state.${id}`);
  }
  return labels;
}

module.exports = { CATALOG, SUPPORTED, FALLBACK, normalizeLocale, msg, stateLabels };