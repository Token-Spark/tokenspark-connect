const path = require('node:path');
const TOML = require('@iarna/toml');
const { codexHome, normalizeBaseUrl } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { ConnectError, publicError } = require('../errors');
const { parseJson, defaultCommandExists, anyPathExists, baseResult } = require('./base');
const { assertRespected, collectLedger } = require('../ownership');
const { envConflicts } = require('../env-checker');

function parseToml(content, filePath) {
  if (!content.trim()) return {};
  try { return TOML.parse(content); } catch (error) {
    throw new ConnectError('INVALID_TOML', `TOML 配置损坏，未自动修改：${filePath}`, { cause: error.message });
  }
}

const { setTopLevel, upsertTable } = require('../toml-patch');

function buildCodexToml(before, { apiKey, model, authMode = 'inline', apiBaseUrl, locale = 'zh-CN' }) {
  // 按区域改写：顶层只换 model_provider / model 两行，我们自己那张表整段替换，
  // 其余行（注释、别的 provider、用户的 mcp_servers）逐字保留。
  let text = setTopLevel(before || '', 'model_provider', 'model_provider = "tokenspark"');
  if (model && model.trim()) text = setTopLevel(text, 'model', `model = ${JSON.stringify(model.trim())}`);
  const credential = authMode === 'env'
    ? 'env_key = "TOKENSPARK_API_KEY"'
    : `experimental_bearer_token = ${JSON.stringify(apiKey)}`;
  const header = msg(locale, authMode === 'env' ? 'config.codex.headerEnv' : 'config.codex.header');
  const body = [
    header,
    'name = "TokenSpark"',
    `base_url = ${JSON.stringify(normalizeBaseUrl(apiBaseUrl))}`,
    'wire_api = "responses"',
    'supports_websockets = false',
    'requires_openai_auth = false',
    `model_catalog_url = ${JSON.stringify(normalizeBaseUrl(apiBaseUrl) + '/models')}`,
    credential
  ];
  text = upsertTable(text, ['model_providers', 'tokenspark'], body);
  return text.endsWith('\n') ? text : text + '\n';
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
      for (const conflict of envConflicts(this.id, this.context.env, { authMode: (parsed.model_providers && parsed.model_providers.tokenspark && parsed.model_providers.tokenspark.env_key) ? 'env' : 'inline' })) {
        result.warnings.push(msg(this.locale, conflict.kind === 'missing' ? 'warn.env.missing' : 'warn.env.conflict', { variable: conflict.variable }));
      }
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
