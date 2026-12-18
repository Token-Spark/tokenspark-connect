const path = require('node:path');
const { chatGptCandidates, resolveStateHome } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { publicError } = require('../errors');
const { serializeJson, anyPathExists, baseResult } = require('./base');
const { validateMcpUrl } = require('./workbuddy');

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
    const result = baseResult(this.id, 'ChatGPT', 'guided_mcp_only', this.locale);
    const candidates = chatGptCandidates(this.context.env, this.context.platform);
    const { reference, guide } = this.paths();
    result.installed = anyPathExists(candidates);
    result.configPaths = [reference, guide];
    result.details.push('官方桌面客户端不支持通过本地配置文件自定义 OpenAI base_url；本工具不会改写 ChatGPT 登录或网络配置。');
    result.warnings.push(msg(this.locale, 'warn.chatgpt.boundary'));
    result.warnings.push(msg(this.locale, 'warn.chatgpt.publicHttps'));
    try {
      const snapshot = readSnapshot(reference);
      if (!result.installed) result.state = STATES.NOT_INSTALLED;
      else result.state = snapshot.exists ? STATES.PENDING : STATES.UNCONFIGURED;
      if (snapshot.exists) result.details.push(`已生成引导文件：${reference}；仍需在 ChatGPT 中手工添加并验证。`);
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
  buildChanges({ mcpUrl = this.context.mcpUrl }) {
    const endpoint = validateMcpUrl(mcpUrl);
    const { reference, guide } = this.paths();
    const referenceValue = {
      schema: 'tokenspark.connector-reference/v1',
      warning: msg(this.locale, 'guide.chatgpt.warning'),
      name: 'TokenSpark',
      transport: 'streamable-http',
      url: endpoint,
      authentication: { type: 'bearer', token: msg(this.locale, 'guide.chatgpt.token') },
      limitations: [
        msg(this.locale, 'guide.chatgpt.limitation1'),
        msg(this.locale, 'guide.chatgpt.limitation2'),
        msg(this.locale, 'guide.chatgpt.limitation3')
      ]
    };
    const guideText = msg(this.locale, 'guide.chatgpt.body', { endpoint });
    return {
      changes: [
        { path: reference, before: readSnapshot(reference), after: serializeJson(referenceValue), kind: 'guide' },
        { path: guide, before: readSnapshot(guide), after: guideText, kind: 'guide' }
      ],
      warnings: [msg(this.locale, 'warn.chatgpt.manualOnly')],
      requiresConsent: false
    };
  }
}

module.exports = { ChatGptAdapter };
