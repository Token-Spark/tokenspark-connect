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
    'warn.env.conflict': '你的环境里还设着 {variable}，它可能盖过配置文件里的设置，导致请求走到别的通道。建议先在终端里清掉再重启客户端。',
    'warn.env.related': '环境里还有 {variable}，如果不是你刻意设的，建议一并清掉，避免和本工具的配置互相干扰。',
    'warn.env.missing': '当前选用「环境变量」方式提供 Key，但 {variable} 没有设置，客户端会因此报鉴权失败。请在启动客户端的终端里先设置它。',
    'warn.claude.conflict': '将移除 ANTHROPIC_API_KEY 与 Bedrock / Vertex / Foundry 开关（不是置空），避免请求被其他通道接管；原值记入备份清单，可用「按归属还原」放回。',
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
    'detail.chatgpt.configPath': '桌面端配置（内置 Codex，共用）：{path}',
    'detail.chatgpt.written': '已写入模型：{model}',
    'detail.chatgpt.restart': '配置写盘后要完全退出 ChatGPT 桌面端（含托盘图标退出）再启动，新的模型才会出现在列表里。',
    'detail.chatgpt.healthOk': 'TokenSpark API 健康检查通过；重启桌面端后模型才会出现在列表里。',
    'warn.chatgpt.keyInConfig': 'API Key 将以明文保存在 {path} 的 experimental_bearer_token（这是 Codex 配置的标准字段，不上传云端）；0600 权限写入，还原会整文件回滚。',
    'warn.chatgpt.discoveryOff': '检测到 [features] 未开启 api_key_model_discovery；桌面端模型下拉可能不显示远程目录，点「重新配置」可补齐。',
    'warn.chatgpt.inlineKey': '为做到装完即用，API Key 将写入 config.toml 的 experimental_bearer_token（POSIX 0600；Windows 由当前用户配置目录 ACL 保护）。这是明文字段，请确认本机磁盘与备份安全。',
    'warn.chatgpt.envKey': '未向 config.toml 写入 Key。你必须自行在桌面端运行环境中设置 TOKENSPARK_API_KEY，否则无法鉴权。',
    'warn.chatgpt.modelMustExist': '模型 ID {id} 必须存在于 TokenSpark 的可用模型列表；否则模型下拉里会显示“未配置完整”或报 4100。可在应用里重选模型后再写一次。',
    'warn.workbuddy.mcpOnly': '当前仅验证 MCP stdio 配置写入；远程 MCP 服务可用性需在 TokenSpark 服务端另行验收。',
    'warn.workbuddy.providerUnverified': '自定义 API Provider / base_url 尚未验证，本版本不会写入相关字段。',
    'warn.workbuddy.entryExists': '已存在 mcpServers.tokenspark，只能标记为待验证，不能据此宣称 WorkBuddy 已可用。',
    'warn.workbuddy.noEntry': '尚未创建 mcpServers.tokenspark',
    'warn.workbuddy.nodeRuntime': '运行桥接器需要 Node.js 20+；桥接文件会在应用时生成。',
    'warn.workbuddy.missingKey': 'mcpServers.tokenspark 缺少 env.TOKENSPARK_API_KEY。',
    'warn.workbuddy.keyInJson': 'API Key 将写入 mcp.json 的 env（POSIX 0600；Windows 由用户目录 ACL 保护），桥接器只从环境变量读取，不在命令行参数或日志中携带 Key。',
    'warn.workbuddy.remote': '远程地址：{endpoint}。本工具只保证本地配置与桥接程序正确，不把配置写入等同于远端服务验收通过。',
    'warn.workbuddy.commandPath': '若 WorkBuddy 使用独立 Node 路径，请在应用中把 command 改为本机 Node.js 20+ 的绝对路径。',

    'detail.workbuddy.restart': '写入或修改 models.json 后要完全退出 WorkBuddy（含托盘图标退出）再启动，模型才会出现在下拉列表里。',
    'detail.chatgpt.webOnly': 'ChatGPT 的自定义连接器在网页版完成：Plugins → Add custom MCP server；桌面端没有自定义 API 地址的入口。',
    'detail.chatgpt.referenceExists': '已生成连接器字段：{path}；仍需在 ChatGPT 网页里添加并实测。',
    'warn.workbuddy.keyInModels': 'API Key 将以明文保存在 {path} 的 models.json 里（这是 WorkBuddy 官方的本地存储方式，不上传云端）；0600 权限写入，还原会整文件回滚。',
    'warn.workbuddy.modelMustExist': '模型 ID {id} 必须存在于 TokenSpark 的可用模型列表；否则模型下拉里会显示“未配置完整”或报 4100。可在应用里重选模型后再写一次。',
    'warn.workbuddy.legacy': '发现旧版目录配置：{path}。本版本只写 ~/.workbuddy/models.json，不修改旧文件。',
    'guide.chatgpt.auth': '无认证或 OAuth（以 ChatGPT 工作区允许的方式为准；本工具不写入 Key）',
    'guide.chatgpt.path': '网页版 ChatGPT → Plugins → + → Add custom MCP server（需在 Settings → Apps → Advanced 里开启 Developer mode）',
    'guide.chatgpt.step1': '先确认下面这个 MCP Server URL 能从公网访问（HTTPS）。',
    'guide.chatgpt.step2': '打开网页版 ChatGPT，Settings → Apps → Advanced settings 打开 Developer mode。',
    'guide.chatgpt.step3': '到 Plugins 页点 +，选 Add custom MCP server，名称填 TokenSpark，Server URL 粘贴上面的地址。',
    'guide.chatgpt.step4': '认证按工作区允许的方式选择；保存前阅读风险提示并确认。',
    'guide.chatgpt.step5': '在对话里 @ 选 TokenSpark，让它调用一次 tokenspark_chat，返回内容才算接通。',
    'config.codex.header': '# 本节由 Token Spark Connect 写入，可用应用内的“还原”回滚；Key 为明文，请确认本机磁盘与备份安全。',
    'config.codex.headerEnv': '# 本节由 Token Spark Connect 写入，凭据从环境变量 TOKENSPARK_API_KEY 读取，可在应用内“还原”。',

    'guide.chatgpt.warning': '这是人工填写参考，不是 ChatGPT 官方可导入格式。',
    'guide.chatgpt.token': '<在 ChatGPT 连接器设置中填写；不要分享真实 Key>',
    'guide.chatgpt.limitation1': '网页版 ChatGPT 没有自定义 base_url / API 端点这一项，只能走 MCP；桌面端（内置 Codex）请用卡片的一键接入写 config.toml。连接器地址必须是公网 HTTPS，127.0.0.1 不行。',
    'guide.chatgpt.limitation2': '连接器功能受 ChatGPT 套餐、地区、工作区管理员和 OpenAI 审核政策限制。',
    'guide.chatgpt.limitation3': '这一段只生成 MCP 字段，不修改 ChatGPT 客户端；桌面端改模型请走一键接入。',
    'guide.chatgpt.title': 'TokenSpark × ChatGPT MCP Connector 手工接入说明',
    'guide.chatgpt.body': 'TokenSpark × ChatGPT 连接器（MCP）设置\n\nChatGPT 不能改 base_url，也不支持 OpenAI 兼容的第三方中转直连；唯一入口是自定义 MCP 连接器。\n\n1. MCP Server URL：{endpoint}（必须是公网 HTTPS；本机 127.0.0.1 不行）\n2. 网页版 ChatGPT → Settings → Apps → Advanced settings → 打开 Developer mode\n3. Plugins → + → Add custom MCP server → 名称 TokenSpark，Server URL 填上面的地址\n4. 认证按工作区允许的方式选择（OAuth / 无认证）；本工具不写入你的 Key\n5. 保存后在对话里 @ TokenSpark，调用一次 tokenspark_chat 验证\n\n没有公网 MCP 服务时可在本机跑：\n  TOKENSPARK_API_KEY=<你的 Key> npx tokenspark-connect chatgpt-serve --port 8788\n  cloudflared tunnel --url http://127.0.0.1:8788\n把隧道给出的 https 地址加 /mcp?token=... 填进 ChatGPT。\n\n能力边界：本工具只生成字段和说明，不修改 ChatGPT 客户端，也不会把健康检查显示成 ChatGPT 已接入。\n',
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
    'warn.env.conflict': '{variable} is also set in your environment. It can override the config file and send requests to another channel; clear it and restart the client.',
    'warn.env.related': '{variable} is also set. If you did not set it on purpose, clear it so it cannot interfere with this config.',
    'warn.env.missing': 'You chose the environment-variable auth mode, but {variable} is not set, so the client will fail authentication. Set it in the terminal that starts the client.',
    'warn.claude.conflict': 'ANTHROPIC_API_KEY and the Bedrock / Vertex / Foundry switches are removed (not blanked) so another channel cannot take over requests. Their previous values are recorded in the backup ledger and can be restored with ownership-scoped restore.',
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
    'detail.chatgpt.configPath': 'Desktop config (shared with embedded Codex): {path}',
    'detail.chatgpt.written': 'Model written: {model}',
    'detail.chatgpt.restart': 'After writing, fully quit the ChatGPT desktop app (including the tray icon) and relaunch it before the new models appear in the list.',
    'detail.chatgpt.healthOk': 'TokenSpark API health check passed; the models appear in the list only after the desktop app is restarted.',
    'warn.chatgpt.keyInConfig': 'The API key is stored in plain text in experimental_bearer_token in {path} (the standard Codex field, never uploaded); written with 0600 and rolled back as a whole file on restore.',
    'warn.chatgpt.discoveryOff': 'Detected [features] without api_key_model_discovery; the desktop model picker may not list remote models. Click Reconfigure to add it.',
    'warn.chatgpt.inlineKey': 'To work right after install, the API key goes into experimental_bearer_token in config.toml (0600 on POSIX; current-user ACL on Windows). This field is stored in plain text, so keep the disk and backups safe.',
    'warn.chatgpt.envKey': 'No key was written to config.toml. You must set TOKENSPARK_API_KEY in the desktop app runtime environment, otherwise authentication fails.',
    'warn.chatgpt.modelMustExist': 'Model ID {id} must exist in the TokenSpark model list; otherwise the picker shows "incomplete config" or error 4100. Reselect a model and write again if needed.',
    'warn.workbuddy.mcpOnly': 'Only the MCP stdio config is written and verified locally. Remote MCP availability must be verified separately on the TokenSpark side.',
    'warn.workbuddy.providerUnverified': 'A custom API provider / base_url has not been verified, so this version writes no such fields.',
    'warn.workbuddy.entryExists': 'mcpServers.tokenspark exists and can only be marked unverified; do not claim WorkBuddy works from that alone.',
    'warn.workbuddy.noEntry': 'mcpServers.tokenspark has not been created yet',
    'warn.workbuddy.nodeRuntime': 'The bridge needs Node.js 20+; the bridge file is generated when you apply.',
    'warn.workbuddy.missingKey': 'mcpServers.tokenspark is missing env.TOKENSPARK_API_KEY.',
    'warn.workbuddy.keyInJson': 'The API key will be written to env in mcp.json (0600 on POSIX; current-user ACL on Windows). The bridge reads it from the environment only, never from argv or logs.',
    'warn.workbuddy.remote': 'Remote endpoint: {endpoint}. This tool guarantees the local config and bridge only; a written config is not a remote service acceptance.',
    'warn.workbuddy.commandPath': 'If WorkBuddy uses its own Node runtime, set command to the absolute path of Node.js 20+ inside the app.',

    'detail.workbuddy.restart': 'After writing models.json, quit WorkBuddy completely (including the tray icon) and start it again before the model appears in the picker.',
    'detail.chatgpt.webOnly': 'ChatGPT custom connectors are created on the web: Plugins → Add custom MCP server. The desktop app has no custom API endpoint field.',
    'detail.chatgpt.referenceExists': 'Connector fields written: {path}. You still have to add it in ChatGPT on the web and test it there.',
    'warn.workbuddy.keyInModels': 'The API key is stored in plain text inside {path} (WorkBuddy stores custom models locally and does not upload them). Written with 0600 and fully rolled back by Restore.',
    'warn.workbuddy.modelMustExist': 'Model id {id} must exist on TokenSpark, otherwise the picker shows “incomplete configuration” or returns 4100. Pick another model in the app and write again if needed.',
    'warn.workbuddy.legacy': 'Legacy config found: {path}. This version only writes ~/.workbuddy/models.json and never touches the old file.',
    'guide.chatgpt.auth': 'No authentication or OAuth, whichever the ChatGPT workspace allows (this tool never writes a key)',
    'guide.chatgpt.path': 'ChatGPT on the web → Plugins → + → Add custom MCP server (enable Developer mode under Settings → Apps → Advanced)',
    'guide.chatgpt.step1': 'Make sure the MCP Server URL below is reachable from the public internet over HTTPS.',
    'guide.chatgpt.step2': 'Open ChatGPT on the web, go to Settings → Apps → Advanced settings and turn on Developer mode.',
    'guide.chatgpt.step3': 'Open Plugins, press +, choose Add custom MCP server, name it TokenSpark and paste the URL.',
    'guide.chatgpt.step4': 'Pick the authentication your workspace allows, read the risk notice and confirm.',
    'guide.chatgpt.step5': 'In a chat, type @ and pick TokenSpark, then call tokenspark_chat once. Only a returned answer counts.',
    'config.codex.header': '# Written by Token Spark Connect. Roll back with Restore inside the app. The key is stored in plain text, so keep this disk and its backups safe.',
    'config.codex.headerEnv': '# Written by Token Spark Connect. Credentials come from the TOKENSPARK_API_KEY environment variable; roll back with Restore inside the app.',

    'guide.chatgpt.warning': 'This is a manual reference, not an importable ChatGPT format.',
    'guide.chatgpt.token': '<Fill in under ChatGPT connector settings; never share a real key>',
    'guide.chatgpt.limitation1': 'ChatGPT on the web has no custom base_url / API endpoint field and can only use MCP; the desktop app (with embedded Codex) should use the card one-click write to config.toml. The connector URL must be public HTTPS, so 127.0.0.1 will not work.',
    'guide.chatgpt.limitation2': 'Connector support depends on the ChatGPT plan, region, workspace admin and OpenAI review policy.',
    'guide.chatgpt.limitation3': 'This section only generates MCP fields and does not modify the ChatGPT client; desktop model changes go through the one-click write.',
    'guide.chatgpt.title': 'TokenSpark × ChatGPT MCP Connector setup',
    'guide.chatgpt.body': 'TokenSpark × ChatGPT connector (MCP)\n\nChatGPT cannot use a custom base_url and does not accept an OpenAI-compatible relay directly; a custom MCP connector is the only entry point.\n\n1. MCP Server URL: {endpoint} (public HTTPS only; 127.0.0.1 will not work)\n2. ChatGPT on the web → Settings → Apps → Advanced settings → enable Developer mode\n3. Plugins → + → Add custom MCP server → name TokenSpark, paste the URL\n4. Choose the authentication your workspace allows (OAuth / none); this tool never writes your key\n5. After saving, type @ TokenSpark in a chat and call tokenspark_chat once\n\nIf you have no public MCP service yet, run it locally:\n  TOKENSPARK_API_KEY=<你的 Key> npx tokenspark-connect chatgpt-serve --port 8788\n  cloudflared tunnel --url http://127.0.0.1:8788\nThen paste the tunnel https URL plus /mcp?token=... into ChatGPT.\n\nBoundary: this tool only writes fields and instructions. It does not modify the ChatGPT client and never reports a health check as a ChatGPT connection.\n',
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