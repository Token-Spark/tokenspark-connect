const path = require('node:path');
const { claudeSettingsPath, normalizeBaseUrl, homeDir } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { publicError } = require('../errors');
const { parseJson, serializeJson, defaultCommandExists, anyPathExists, baseResult } = require('./base');
const { assertRespected, collectLedger } = require('../ownership');
const { envConflicts } = require('../env-checker');

const CONFLICTING_ENV = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];

class ClaudeCodeAdapter {
  constructor(context) { this.context = context; this.id = 'claude-code'; }
  get locale() { return this.context.locale || 'zh-CN'; }
  setLocale(locale) { this.context.locale = normalizeLocale(locale); return this.locale; }
  stateLabel(state) { return msg(this.locale, `state.${state}`); }

  paths(env = this.context.env) {
    const settings = claudeSettingsPath(env, this.context.platform);
    return { settings, root: path.dirname(settings) };
  }
  detect({ health = null } = {}) {
    const env = this.context.env;
    const { settings, root } = this.paths(env);
    const result = baseResult(this.id, 'Claude Code', 'direct_api', this.locale);
    result.configPaths = [settings];
    const commandExists = this.context.commandExists || defaultCommandExists;
    result.installed = commandExists('claude', env, this.context.platform) || anyPathExists([root, settings]);
    result.details.push(`配置：${settings}`);
    let snapshot;
    let config;
    try {
      snapshot = readSnapshot(settings);
      config = snapshot.exists ? parseJson(snapshot.content, settings) : {};
      if (!config || Array.isArray(config) || typeof config !== 'object') throw new Error('settings.json 顶层必须是对象');
      const currentBase = normalizeBaseUrl(config.env && config.env.ANTHROPIC_BASE_URL, { stripV1: true });
      const expectedBase = normalizeBaseUrl(this.context.apiBaseUrl, { stripV1: true });
      const token = config.env && config.env.ANTHROPIC_AUTH_TOKEN;
      if (!result.installed) result.state = STATES.NOT_INSTALLED;
      else if (!currentBase) result.state = STATES.UNCONFIGURED;
      else if (currentBase !== expectedBase) result.state = STATES.ELSEWHERE;
      else if (!token) {
        result.state = STATES.ERROR;
        result.warnings.push(msg(this.locale, 'warn.claude.missingToken'));
      } else result.state = health && health.ok ? STATES.CONNECTED : STATES.PENDING;
      result.details.push(currentBase ? `Base URL：${currentBase}` : '尚未设置 ANTHROPIC_BASE_URL');
    } catch (error) {
      result.state = STATES.ERROR;
      result.warnings.push(publicError(error).message);
    }
    result.warnings.push(...this.envWarnings());
    result.stateLabel = this.stateLabel(result.state);
    result.canApply = result.installed;
    result.verified = health;
    return result;
  }

  /** 环境变量里同名的键会盖过 settings.json，先说清楚，别让用户以为是配置写错了。 */
  envWarnings() {
    return envConflicts(this.id, this.context.env).map((conflict) => msg(
      this.locale,
      conflict.reason === 'related' ? 'warn.env.related' : 'warn.env.conflict',
      { variable: conflict.variable }
    ));
  }

  buildChanges({ apiKey, model = '' }) {
    if (!apiKey) throw new (require('../errors').ConnectError)('NO_API_KEY', 'Claude Code 接入需要 API Key。');
    const { settings } = this.paths();
    const snapshot = readSnapshot(settings);
    const config = snapshot.exists ? parseJson(snapshot.content, settings) : {};
    if (!config || Array.isArray(config) || typeof config !== 'object') throw new (require('../errors').ConnectError)('INVALID_JSON', 'settings.json 顶层必须是对象。');
    const next = structuredClone(config);
    next.env = next.env && typeof next.env === 'object' && !Array.isArray(next.env) ? next.env : {};
    next.env.ANTHROPIC_BASE_URL = normalizeBaseUrl(this.context.apiBaseUrl, { stripV1: true });
    next.env.ANTHROPIC_AUTH_TOKEN = apiKey;
    if (model && model.trim()) next.env.ANTHROPIC_MODEL = model.trim();
    // 冲突键直接删除而不是写空串：空串在部分客户端里仍被当作「已设置」，
    // 会把请求继续导向 Bedrock / Vertex 等通道。原值记进账本，按归属还原时再放回去。
    for (const key of CONFLICTING_ENV) delete next.env[key];
    // 守卫：任何越出四类键的改动在这里就抛 OwnershipViolation，不会走到写盘。
    assertRespected(this.id, config, next);
    const ledger = collectLedger(this.id, config, next);
    return {
      changes: [{ path: settings, before: snapshot, after: serializeJson(next), kind: 'json' }],
      ownership: { clientId: this.id, ledger },
      warnings: [
        msg(this.locale, 'warn.claude.consent'),
        msg(this.locale, 'warn.claude.conflict')
      ],
      requiresConsent: true
    };
  }
}

module.exports = { ClaudeCodeAdapter, CONFLICTING_ENV };
