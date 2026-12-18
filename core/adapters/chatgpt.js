'use strict';
/**
 * ChatGPT 适配器：能力边界是「只能走 MCP 连接器」，不能改 base_url。
 *
 * 事实依据（2026-12-18 核对）：
 * - OpenAI 官方文档《连接自定义 MCP 服务器》：入口是 **网页版 ChatGPT** 的 Plugins →
 *   Add custom MCP server，需要填 Server URL（或选择 Tunnel），认证支持 OAuth / 无认证；
 *   支持 SSE 与流式 HTTP 两种 MCP 传输。
 *   来源：https://platform.openai.com/docs（镜像文本：https://attach.w3cschool.cn/openai_api/openai_api-docs-custom-mcp-server.html）
 * - 该文档与 ChatGPT 设置界面里都不存在「自定义 API 地址 / base_url / OpenAI 兼容端点」入口；
 *   自定义 MCP 服务器是唯一的第三方扩展点。
 *
 * 所以这里不做假的「一键接入」：一键能做的是生成并复制连接器所需的字段，
 * 真正的按钮点击（Add custom MCP server → 填 URL → 保存 → 授权）只能在 ChatGPT 网页里完成。
 */
const path = require('node:path');
const { chatGptCandidates, resolveStateHome } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { publicError } = require('../errors');
const { serializeJson, anyPathExists, baseResult } = require('./base');
const { validateMcpUrl } = require('../mcp/url');

const CONNECTOR_NAME = 'TokenSpark';

class ChatGptAdapter {
  constructor(context) { this.context = context; this.id = 'chatgpt'; }
  get locale() { return this.context.locale || 'zh-CN'; }
  setLocale(locale) { this.context.locale = normalizeLocale(locale); return this.locale; }
  stateLabel(state) { return msg(this.locale, `state.${state}`); }

  paths(env = this.context.env) {
    const root = path.join(resolveStateHome(env), 'exports', 'chatgpt');
    return { root, reference: path.join(root, 'chatgpt-connector-reference.json'), guide: path.join(root, '使用说明.txt') };
  }

  detect() {
    const result = baseResult(this.id, 'ChatGPT', 'mcp_only', this.locale);
    const candidates = chatGptCandidates(this.context.env, this.context.platform);
    const { reference, guide } = this.paths();
    result.installed = true; // 网页版永远可用，桌面端是否存在都不影响连接器这条路。
    result.desktop = anyPathExists(candidates);
    result.configPaths = [reference, guide];
    result.details.push(msg(this.locale, 'detail.chatgpt.webOnly'));
    result.warnings.push(msg(this.locale, 'warn.chatgpt.noCustomBase'));
    result.warnings.push(msg(this.locale, 'warn.chatgpt.publicHttps'));
    try {
      const snapshot = readSnapshot(reference);
      result.state = snapshot.exists ? STATES.PENDING : STATES.UNCONFIGURED;
      if (snapshot.exists) result.details.push(msg(this.locale, 'detail.chatgpt.referenceExists', { path: reference }));
    } catch (error) {
      result.state = STATES.ERROR;
      result.warnings.push(publicError(error).message);
    }
    result.stateLabel = this.stateLabel(result.state);
    result.canApply = true;
    result.canRestore = true;
    result.verified = null;
    return result;
  }

  /** 一键能复制的那部分：字段齐全、可直接贴进 Add custom MCP server 表单。 */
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
      clipboard: [
        `${CONNECTOR_NAME}`,
        endpoint
      ].join('\n')
    };
    payload.guideText = this.guideText(endpoint);
    return payload;
  }

  guideText(endpoint) {
    return msg(this.locale, 'guide.chatgpt.body', { endpoint });
  }

  /** 只写 TokenSpark 自己的导出目录，不触碰任何 ChatGPT 文件。 */
  buildChanges({ mcpUrl = this.context.mcpUrl } = {}) {
    const endpoint = validateMcpUrl(mcpUrl);
    const { reference, guide } = this.paths();
    const referenceValue = {
      schema: 'tokenspark.chatgpt-connector/v1',
      note: msg(this.locale, 'guide.chatgpt.warning'),
      name: CONNECTOR_NAME,
      transport: 'streamable-http',
      'server URL': endpoint,
      authentication: msg(this.locale, 'guide.chatgpt.auth'),
      formPath: msg(this.locale, 'guide.chatgpt.path'),
      limits: [
        msg(this.locale, 'guide.chatgpt.limitation1'),
        msg(this.locale, 'guide.chatgpt.limitation2'),
        msg(this.locale, 'guide.chatgpt.limitation3')
      ]
    };
    return {
      changes: [
        { path: reference, before: readSnapshot(reference), after: serializeJson(referenceValue), kind: 'guide' },
        { path: guide, before: readSnapshot(guide), after: this.guideText(endpoint), kind: 'guide' }
      ],
      warnings: [msg(this.locale, 'warn.chatgpt.manualOnly')],
      requiresConsent: false
    };
  }
}

module.exports = { ChatGptAdapter, CONNECTOR_NAME };
