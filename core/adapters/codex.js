const path = require('node:path');
const TOML = require('@iarna/toml');
const { codexHome, normalizeBaseUrl } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { ConnectError, publicError } = require('../errors');
const { parseJson, defaultCommandExists, anyPathExists, baseResult } = require('./base');
const { assertRespected, collectLedger } = require('../ownership');

function parseToml(content, filePath) {
  if (!content.trim()) return {};
  try { return TOML.parse(content); } catch (error) {
    throw new ConnectError('INVALID_TOML', `TOML 配置损坏，未自动修改：${filePath}`, { cause: error.message });
  }
}

function replaceTopLevel(prefix, key, line) {
  const expression = new RegExp(`^\\s*${key}\\s*=.*(?:\\n|$)`, 'gm');
  const without = prefix.replace(expression, '');
  return `${without.trimEnd()}${without.trim() ? '\n' : ''}${line}\n`;
}

function removeProviderSection(content) {
  return content.replace(/(^|\n)[ \t]*\[model_providers(?:\.tokenspark|\."tokenspark")\][ \t]*\r?\n[\s\S]*?(?=\r?\n[ \t]*\[|$)/g, '\n');
}

function buildCodexToml(before, { apiKey, model, authMode = 'inline', apiBaseUrl, locale = 'zh-CN' }) {
  const firstSection = before.search(/^[ \t]*\[/m);
  let prefix = firstSection >= 0 ? before.slice(0, firstSection) : before;
  let sections = firstSection >= 0 ? before.slice(firstSection) : '';
  prefix = replaceTopLevel(prefix, 'model_provider', 'model_provider = "tokenspark"');
  if (model && model.trim()) prefix = replaceTopLevel(prefix, 'model', `model = ${JSON.stringify(model.trim())}`);
  sections = removeProviderSection(sections).trimEnd();
  const credential = authMode === 'env'
    ? 'env_key = "TOKENSPARK_API_KEY"'
    : `experimental_bearer_token = ${JSON.stringify(apiKey)}`;
  const header = msg(locale, authMode === 'env' ? 'config.codex.headerEnv' : 'config.codex.header');
  const provider = [
    '[model_providers.tokenspark]',
    header,
    'name = "TokenSpark"',
    `base_url = ${JSON.stringify(normalizeBaseUrl(apiBaseUrl))}`,
    'wire_api = "responses"',
    'supports_websockets = false',
    'requires_openai_auth = false',
    `model_catalog_url = ${JSON.stringify(`${normalizeBaseUrl(apiBaseUrl)}/models`)}`,
    credential,
    ''
  ].join('\n');
  return `${prefix.trimEnd()}\n${sections ? `\n${sections}\n` : ''}\n${provider}`;
}

class CodexAdapter {
  constructor(context) { this.context = context; this.id = 'codex'; }
  get locale() { return this.context.locale || 'zh-CN'; }
  setLocale(locale) { this.context.locale = normalizeLocale(locale); return this.locale; }
  stateLabel(state) { return msg(this.locale, `state.${state}`); }

  paths(env = this.context.env) {
    const root = codexHome(env, this.context.platform);
    return { root, config: path.join(root, 'config.toml'), auth: path.join(root, 'auth.json') };
  }
  inspectAuth(parsed) {
    const { auth } = this.paths();
    const snapshot = readSnapshot(auth);
    const store = parsed.cli_auth_credentials_store || 'auto';
    const warnings = [];
    if (!['auto', 'keyring'].includes(store)) {
      warnings.push(msg(this.context.locale || 'zh-CN', 'warn.codex.storeFile', { store: String(store) }));
    }
    if (snapshot.exists) {
      parseJson(snapshot.content, auth);
      warnings.push(msg(this.context.locale || 'zh-CN', 'warn.codex.authExists'));
    }
    return { snapshot, store, warnings };
  }
  detect({ health = null } = {}) {
    const env = this.context.env;
    const { root, config } = this.paths(env);
    const result = baseResult(this.id, 'Codex', 'direct_api', this.locale);
    result.configPaths = [config, this.paths(env).auth];
    const commandExists = this.context.commandExists || defaultCommandExists;
    result.installed = commandExists('codex', env, this.context.platform) || anyPathExists([root, config]);
    result.details.push(`配置：${config}`);
    try {
      const snapshot = readSnapshot(config);
      const parsed = snapshot.exists ? parseToml(snapshot.content, config) : {};
      const auth = this.inspectAuth(parsed);
      result.warnings.push(...auth.warnings);
      const provider = parsed.model_providers && parsed.model_providers.tokenspark;
      const currentBase = provider && normalizeBaseUrl(provider.base_url);
      const expectedBase = normalizeBaseUrl(this.context.apiBaseUrl);
      const active = parsed.model_provider === 'tokenspark';
      if (!result.installed) result.state = STATES.NOT_INSTALLED;
      else if (!provider) result.state = parsed.model_provider ? STATES.ELSEWHERE : STATES.UNCONFIGURED;
      else if (currentBase !== expectedBase || !active) result.state = STATES.ELSEWHERE;
      else if (!provider.experimental_bearer_token && !provider.env_key) {
        result.state = STATES.ERROR;
        result.warnings.push(msg(this.locale, 'warn.codex.missingCredential'));
      } else result.state = health && health.ok ? STATES.CONNECTED : STATES.PENDING;
      if (provider) result.details.push(`Provider base_url：${currentBase || '未设置'}；${active ? '已启用' : '未启用'}`);
      else result.details.push('尚未创建 model_providers.tokenspark');
      result.details.push(`auth.json：${auth.snapshot.exists ? '存在（只读保留）' : '不存在'}；凭据存储=${auth.store}`);
    } catch (error) {
      result.state = STATES.ERROR;
      result.warnings.push(publicError(error).message);
    }
    result.stateLabel = this.stateLabel(result.state);
    result.canApply = result.installed;
    result.verified = health;
    return result;
  }
  buildChanges({ apiKey, model = 'glm-5.3-flash', authMode = 'inline' }) {
    if (!apiKey) throw new ConnectError('NO_API_KEY', 'Codex 接入需要 API Key。');
    if (!['inline', 'env'].includes(authMode)) throw new ConnectError('INVALID_AUTH_MODE', 'Codex authMode 只能是 inline 或 env。');
    const { config } = this.paths();
    const snapshot = readSnapshot(config);
    const parsed = snapshot.exists ? parseToml(snapshot.content, config) : {};
    const auth = this.inspectAuth(parsed);
    const after = buildCodexToml(snapshot.content, { apiKey, model, authMode, apiBaseUrl: this.context.apiBaseUrl, locale: this.locale });
    const parsedAfter = parseToml(after, config);
    // 守卫：只准动 model_providers.tokenspark 与顶层四类键，别的 provider 段必须原样。
    assertRespected(this.id, parsed, parsedAfter);
    const ledger = collectLedger(this.id, parsed, parsedAfter);
    const warnings = [...auth.warnings];
    warnings.push(msg(this.locale, authMode === 'inline' ? 'warn.codex.inlineKey' : 'warn.codex.envKey'));
    return {
      changes: [{ path: config, before: snapshot, after, kind: 'toml' }],
      ownership: { clientId: this.id, ledger },
      guardSnapshots: [auth.snapshot],
      warnings,
      requiresConsent: authMode === 'inline'
    };
  }
}

module.exports = { CodexAdapter, parseToml, buildCodexToml };
