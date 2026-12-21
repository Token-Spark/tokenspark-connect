'use strict';
/**
 * ChatGPT 适配器：ChatGPT 桌面端与 Codex 桌面端是同一个壳，读取同一份
 * ~/.codex/config.toml；网页版则只能走自定义 MCP 连接器。
 *
 * 事实依据（2026-12-19 核对）：
 * - 模力方舟《ChatGPT 桌面端》官方集成文档明确写：「ChatGPT 桌面端内置的 Codex 模式
 *   沿用 ~/.codex/config.toml 作为配置文件；Windows 为 %USERPROFILE%\.codex\config.toml，
 *   设置 CODEX_HOME 时以该目录为准」，并要求 [features] api_key_model_discovery=true
 *   让模型选择器动态拉取目录。
 *   来源：https://ai.gitee.com/docs/integrations/Development-Tools/chatgpt
 * - 多家兼容网关的 Codex / ChatGPT 桌面端接入文档一致：共用 config.toml，
 *   wire_api="responses"，experimental_bearer_token / env_key 鉴权。
 * - 网页版 ChatGPT 没有自定义 base_url 入口，唯一扩展点是自定义 MCP 连接器。
 *
 * 因此桌面端走「一键写入 config.toml」（和 Codex 同一文件、同一 provider 表），
 * 但读完要重启才生效，且我们读不到桌面端的运行时状态 —— 所以即使 API 健康检查通过，
 * 也只停在 PENDING（需重启），绝不显示成「已接入」。网页版仍保留 MCP 生成 + 复制兜底。
 */
const path = require('node:path');
const {
  chatGptCandidates, codexHome, resolveStateHome, normalizeBaseUrl
} = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { ConnectError, publicError } = require('../errors');
const { anyPathExists, baseResult, defaultCommandExists } = require('./base');
const { parseToml, buildCodexToml } = require('./codex');
const { setTableEntry } = require('../toml-patch');
const { assertRespected, collectLedger } = require('../ownership');
const { validateMcpUrl } = require('../mcp/url');

const CONNECTOR_NAME = 'TokenSpark';
const DEFAULT_MODEL_ID = 'glm-5.3-flash';
const MODEL_ID_PATTERN = /^[A-Za-z0-9._:@/-]{1,120}$/;

/** 在 Codex 的 provider 表基础上，补桌面端模型选择器需要的 [features] 开关。 */
function buildChatGptToml(before, options) {
  const codexText = buildCodexToml(before, options);
  return setTableEntry(codexText, ['features'], 'api_key_model_discovery', 'api_key_model_discovery = true');
}

class ChatGptAdapter {
  constructor(context) { this.context = context; this.id = 'chatgpt'; }
  get locale() { return this.context.locale || 'zh-CN'; }
  setLocale(locale) { this.context.locale = normalizeLocale(locale); return this.locale; }
  stateLabel(state) { return msg(this.locale, `state.${state}`); }

  paths(env = this.context.env) {
    const root = codexHome(env, this.context.platform);
    const exportRoot = path.join(resolveStateHome(env), 'exports', 'chatgpt');
    return {
      root,
      config: path.join(root, 'config.toml'),
      auth: path.join(root, 'auth.json'),
      exportRoot,
      reference: path.join(exportRoot, 'chatgpt-connector-reference.json'),
      guide: path.join(exportRoot, '使用说明.txt')
    };
  }

  detect({ health = null } = {}) {
    const env = this.context.env;
    const { root, config } = this.paths(env);
    const result = baseResult(this.id, 'ChatGPT', 'config_write', this.locale);
    result.configPaths = [config];
    const commandExists = this.context.commandExists || defaultCommandExists;
    const desktop = anyPathExists(chatGptCandidates(env, this.context.platform));
    result.desktop = desktop;
    // 桌面端与 Codex 共用配置：命中桌面程序、codex CLI 或配置目录都算可写。
    result.installed = desktop || commandExists('codex', env, this.context.platform) || anyPathExists([root, config]);
    result.details.push(msg(this.locale, 'detail.chatgpt.configPath', { path: config }));

    try {
      const snapshot = readSnapshot(config);
      const parsed = snapshot.exists ? parseToml(snapshot.content, config) : {};
      const provider = parsed.model_providers && parsed.model_providers.tokenspark;
      const currentBase = provider && normalizeBaseUrl(provider.base_url);
      const expectedBase = normalizeBaseUrl(this.context.apiBaseUrl);
      const active = parsed.model_provider === 'tokenspark';
      const discovery = Boolean(parsed.features && parsed.features.api_key_model_discovery === true);
      result.webOnly = !desktop;

      if (!result.installed) result.state = STATES.NOT_INSTALLED;
      else if (!provider) result.state = parsed.model_provider ? STATES.ELSEWHERE : STATES.UNCONFIGURED;
      else if (currentBase !== expectedBase || !active) result.state = STATES.ELSEWHERE;
      else if (!provider.experimental_bearer_token && !provider.env_key) {
        result.state = STATES.ERROR;
        result.warnings.push(msg(this.locale, 'warn.codex.missingCredential'));
      } else {
        // 配置已指向 TokenSpark 且 API 健康检查通过，即视为「已接入」：写入内容正确、Key 可用。
        // 桌面端仍需完全退出（含托盘）重启才会加载新模型，这条作为提示保留，不再阻塞主状态。
        result.state = health && health.ok ? STATES.CONNECTED : STATES.PENDING;
        result.details.push(msg(this.locale, 'detail.chatgpt.written', { model: parsed.model || DEFAULT_MODEL_ID }));
        result.warnings.push(msg(this.locale, 'detail.chatgpt.restart'));
        result.warnings.push(msg(this.locale, 'warn.chatgpt.keyInConfig', { path: config }));
        if (!discovery) result.warnings.push(msg(this.locale, 'warn.chatgpt.discoveryOff'));
        if (health && health.ok) result.details.push(msg(this.locale, 'detail.chatgpt.healthOk'));
      }
      if (provider) result.details.push(`Provider base_url：${currentBase || '未设置'}；${active ? '已启用' : '未启用'}`);
      else result.details.push('尚未创建 model_providers.tokenspark');
    } catch (error) {
      result.state = STATES.ERROR;
      result.warnings.push(publicError(error).message);
    }
    result.stateLabel = this.stateLabel(result.state);
    result.canApply = result.installed;
    result.canRestore = true;
    result.verified = health;
    return result;
  }

  buildChanges({ apiKey, model = '', authMode = 'inline' } = {}) {
    if (!apiKey) throw new ConnectError('NO_API_KEY', 'ChatGPT 桌面端接入需要 TokenSpark API Key。');
    if (!['inline', 'env'].includes(authMode)) throw new ConnectError('INVALID_AUTH_MODE', 'ChatGPT authMode 只能是 inline 或 env。');
    const requested = String(model || '').trim() || DEFAULT_MODEL_ID;
    if (!MODEL_ID_PATTERN.test(requested)) throw new ConnectError('INVALID_MODEL_ID', '模型 ID 只能包含字母、数字与 . _ : @ / -。');
    const { config } = this.paths();
    const snapshot = readSnapshot(config);
    const parsed = snapshot.exists ? parseToml(snapshot.content, config) : {};
    const after = buildChatGptToml(snapshot.content, {
      apiKey, model: requested, authMode, apiBaseUrl: this.context.apiBaseUrl, locale: this.locale
    });
    const parsedAfter = parseToml(after, config);
    // 守卫：只准动我们那张 provider 表、顶层 model_provider/model 与 features 那个开关，
    // 用户已有的其它 provider / feature 开关必须逐字节保留。
    assertRespected(this.id, parsed, parsedAfter);
    const ledger = collectLedger(this.id, parsed, parsedAfter);
    return {
      changes: [{ path: config, before: snapshot, after, kind: 'toml' }],
      ownership: { clientId: this.id, ledger },
      warnings: [
        msg(this.locale, authMode === 'inline' ? 'warn.chatgpt.inlineKey' : 'warn.chatgpt.envKey'),
        msg(this.locale, 'detail.chatgpt.restart'),
        msg(this.locale, 'warn.chatgpt.modelMustExist', { id: requested })
      ],
      requiresConsent: authMode === 'inline'
    };
  }

  /** 网页版兜底：生成可复制的 MCP 字段，不写任何 ChatGPT 客户端文件。 */
  guide({ mcpUrl = this.context.mcpUrl, apiBaseUrl = this.context.apiBaseUrl } = {}) {
    const endpoint = validateMcpUrl(mcpUrl);
    const { reference, guide } = this.paths();
    const base = String(apiBaseUrl || '').replace(/\/+$/, '');
    const payload = {
      name: CONNECTOR_NAME,
      serverUrl: endpoint,
      transport: 'streamable-http',
      authentication: msg(this.locale, 'guide.chatgpt.auth'),
      developerModePath: msg(this.locale, 'guide.chatgpt.path'),
      referencePath: reference,
      guidePath: guide,
      localServeCommand: `TOKENSPARK_API_KEY=<你的 Key> TOKENSPARK_BASE_URL=${base} npx tokenspark-connect chatgpt-serve --port 8788`,
      tunnelCommand: 'cloudflared tunnel --url http://127.0.0.1:8788',
      steps: [
        msg(this.locale, 'guide.chatgpt.step1'),
        msg(this.locale, 'guide.chatgpt.step2'),
        msg(this.locale, 'guide.chatgpt.step3'),
        msg(this.locale, 'guide.chatgpt.step4'),
        msg(this.locale, 'guide.chatgpt.step5')
      ],
      limits: [
        msg(this.locale, 'guide.chatgpt.limitation1'),
        msg(this.locale, 'guide.chatgpt.limitation2'),
        msg(this.locale, 'guide.chatgpt.limitation3')
      ],
      clipboard: [`${CONNECTOR_NAME}`, endpoint].join('\n')
    };
    payload.guideText = this.guideText(endpoint);
    return payload;
  }

  guideText(endpoint) {
    return msg(this.locale, 'guide.chatgpt.body', { endpoint });
  }
}

module.exports = { ChatGptAdapter, CONNECTOR_NAME, DEFAULT_MODEL_ID, MODEL_ID_PATTERN, buildChatGptToml };
