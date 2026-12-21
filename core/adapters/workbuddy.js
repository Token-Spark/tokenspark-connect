'use strict';
/**
 * WorkBuddy 适配器：写入本地自定义模型配置（一键，无 GUI 手工步骤）。
 *
 * 事实依据（2026-12-18 核对）：
 * - WorkBuddy 官方文档《模型配置》写明：自定义模型的配置参数（含 API Key）只保存在本地
 *   `workbuddy/models.json`，不上传云端；并且明确承认第三方工具写入 models.json 的情况
 *   （“例如通过第三方工具写入了模型名称，但没有配置完整”）。
 *   来源：https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model
 * - 字段结构与路径（models / availableModels、url 需填到 /chat/completions）由腾讯云
 *   CodeBuddy 官方《models.json 配置指南》给出；WorkBuddy 文档同时说明 `~/.codebuddy/models.json`
 *   配置的自定义模型在界面升级后仍可用。
 *   来源：https://intl.cloud.tencent.com/document/product/1256/77292
 * - 社区实测补足了 WorkBuddy 侧路径：Windows `%USERPROFILE%\.workbuddy\models.json`、
 *   macOS/Linux `~/.workbuddy/models.json`，UTF-8 无 BOM，改完要完全退出（含托盘）再启动。
 *   来源：https://developer.cloud.tencent.com/article/2729007
 *
 * 因此这里做的是「官方认可的本地配置文件写入」，不是猜字段：写的是同一个 models.json，
 * 只是把 GUI 里手填的四个字段换成一次点击。
 */
const path = require('node:path');
const { workbuddyHome, codebuddyHome, normalizeBaseUrl } = require('../paths');
const { readSnapshot } = require('../fs-utils');
const { STATES } = require('../constants');
const { msg, normalizeLocale } = require('../i18n');
const { ConnectError, publicError } = require('../errors');
const { parseJson, serializeJson, defaultCommandExists, anyPathExists, baseResult } = require('./base');
const { assertRespected, collectLedger } = require('../ownership');

const DEFAULT_MODEL_ID = 'glm-5.3-flash';
const MODEL_ID_PATTERN = /^[A-Za-z0-9._:@/-]{1,120}$/;
const VENDOR = 'TokenSpark';

function chatCompletionsUrl(apiBaseUrl) {
  const base = normalizeBaseUrl(apiBaseUrl);
  if (!base) throw new ConnectError('INVALID_BASE_URL', 'TokenSpark API 地址无效。');
  return `${base}/chat/completions`;
}

/** 真实 WorkBuddy 会写 /v1，官方文档写 /v1/chat/completions；比较时都归到 /v1。 */
function endpointKey(url) {
  return normalizeBaseUrl(url).replace(/\/chat\/completions$/i, '');
}

/** 我们写进去的条目：vendor 固定为 TokenSpark，或 url 落在 tokenspark.uno 上。 */
function isTokensparkEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.vendor === 'string' && entry.vendor.trim().toLowerCase() === 'tokenspark') return true;
  if (typeof entry.url !== 'string') return false;
  try {
    const host = new URL(entry.url).hostname.toLowerCase();
    return host === 'tokenspark.uno' || host.endsWith('.tokenspark.uno');
  } catch { return false; }
}

/** Windows 真机样本与官方文档各有一种合法写法，读入时统一成 { models }，写出时还原原形态。 */
function parseModelsConfig(content, source) {
  const parsed = parseJson(content, source); // 坏 JSON 抛 INVALID_JSON，绝不覆盖
  if (Array.isArray(parsed)) return { config: { models: parsed }, schema: 'array' };
  if (!parsed || typeof parsed !== 'object') {
    throw new ConnectError('INVALID_JSON', `配置顶层必须是对象或数组，未做任何修改：${source}`);
  }
  if (parsed.models !== undefined && !Array.isArray(parsed.models)) {
    throw new ConnectError('INVALID_JSON', `models 必须是数组，未做任何修改：${source}`);
  }
  return { config: parsed, schema: 'object' };
}

function readModels(filePath, { required = false } = {}) {
  const snapshot = readSnapshot(filePath);
  if (!snapshot.exists) return { snapshot, config: {}, schema: 'object' };
  const { config, schema } = parseModelsConfig(snapshot.content, filePath);
  if (required && !Array.isArray(config.models)) {
    throw new ConnectError('INVALID_JSON', `缺少 models 数组：${filePath}`);
  }
  return { snapshot, config, schema };
}

function serializeModels(config, schema) {
  return schema === 'array' ? `${JSON.stringify(config.models || [], null, 2)}\n` : serializeJson(config);
}

class WorkBuddyAdapter {
  constructor(context) { this.context = context; this.id = 'workbuddy'; }
  get locale() { return this.context.locale || 'zh-CN'; }
  setLocale(locale) { this.context.locale = normalizeLocale(locale); return this.locale; }
  stateLabel(state) { return msg(this.locale, `state.${state}`); }

  paths(env = this.context.env) {
    const root = workbuddyHome(env, this.context.platform);
    return { root, config: path.join(root, 'models.json'), legacy: path.join(codebuddyHome(env, this.context.platform), 'models.json') };
  }

  detect({ health = null } = {}) {
    const env = this.context.env;
    const { root, config, legacy } = this.paths(env);
    const result = baseResult(this.id, 'WorkBuddy', 'config_write', this.locale);
    result.configPaths = [config];
    const commandExists = this.context.commandExists || defaultCommandExists;
    result.installed = commandExists('workbuddy', env, this.context.platform) || anyPathExists([root, config, legacy]);
    result.details.push(`模型配置：${config}`);
    try {
      let snapshot = readSnapshot(config);
      let source = config;
      if (!snapshot.exists && readSnapshot(legacy).exists) {
        source = legacy;
        snapshot = readSnapshot(legacy);
        result.warnings.push(msg(this.locale, 'warn.workbuddy.legacy', { path: legacy }));
      }
      const parsed = snapshot.exists ? parseModelsConfig(snapshot.content, source).config : {};
      const models = Array.isArray(parsed.models) ? parsed.models : [];
      const ours = models.filter(isTokensparkEntry);
      const expected = chatCompletionsUrl(this.context.apiBaseUrl);
      if (!result.installed) result.state = STATES.NOT_INSTALLED;
      else if (models.length === 0) result.state = STATES.UNCONFIGURED;
      else if (ours.length === 0) {
        result.state = STATES.ELSEWHERE;
        result.details.push(`已有 ${models.length} 个自定义模型，但没有任何一个指向 TokenSpark。`);
      } else {
        const matches = ours.filter((entry) => endpointKey(entry.url) === endpointKey(expected));
        // 旧条目可能是 Custom vendor；优先报告我们写入的 TokenSpark 条目。
        const matching = matches.find((entry) => typeof entry.vendor === 'string' && entry.vendor.trim().toLowerCase() === VENDOR.toLowerCase()) || matches[0];
        if (!matching) {
          result.state = STATES.ELSEWHERE;
          result.details.push(`TokenSpark 条目存在，但接口地址是 ${ours[0].url}，与当前的 ${expected} 不一致。`);
        } else if (!matching.apiKey) {
          result.state = STATES.ERROR;
          result.warnings.push(msg(this.locale, 'warn.workbuddy.missingKey', { id: matching.id }));
        } else {
          // 配置已指向 TokenSpark 且 API 健康检查通过，即视为「已接入」；重启仅作为提示保留。
          result.state = health && health.ok ? STATES.CONNECTED : STATES.PENDING;
          result.details.push(`已写入模型：${matching.id}`);
          result.warnings.push(msg(this.locale, 'detail.workbuddy.restart'));
          result.warnings.push(msg(this.locale, 'warn.workbuddy.keyInModels', { path: config }));
          if (health && health.ok) result.details.push('TokenSpark API 健康检查通过；重启 WorkBuddy 后模型才会出现在列表里。');
        }
      }
      if (snapshot.exists && source === config) {
        const available = Array.isArray(parsed.availableModels) ? parsed.availableModels : null;
        if (available) result.details.push(`availableModels 限制为 ${available.length} 项，写入时会自动补入 TokenSpark 模型。`);
      }
    } catch (error) {
      result.state = STATES.ERROR;
      result.warnings.push(publicError(error).message);
    }
    result.stateLabel = this.stateLabel(result.state);
    result.canApply = true;
    result.canRestore = true;
    return result;
  }

  buildChanges({ apiKey, model = '' } = {}) {
    if (!apiKey) throw new ConnectError('NO_API_KEY', '写入 WorkBuddy 需要 TokenSpark API Key。');
    const requested = String(model || '').trim() || DEFAULT_MODEL_ID;
    if (!MODEL_ID_PATTERN.test(requested)) throw new ConnectError('INVALID_MODEL_ID', '模型 ID 只能包含字母、数字与 . _ : @ / -。');
    const { config } = this.paths();
    const endpoint = chatCompletionsUrl(this.context.apiBaseUrl);
    const { snapshot, config: parsed, schema } = readModels(config);
    const next = structuredClone(parsed);
    const models = Array.isArray(next.models) ? next.models : [];
    const existing = models.find(isTokensparkEntry);
    // 顶层数组是 WorkBuddy GUI 自己写的形态：沿用它的 base URL 与推理字段，避免新增条目GUI不认。
    const url = schema === 'array' ? endpointKey(endpoint) : endpoint;
    const entry = {
      id: requested,
      // provider 名称固定为 TokenSpark；WorkBuddy 展示时会自行拼接模型 id，写进模型名会重复。
      name: VENDOR,
      vendor: VENDOR,
      url,
      apiKey,
      maxInputTokens: 128000,
      maxOutputTokens: 8192,
      supportsToolCall: true,
      supportsImages: false
    };
    for (const field of ['supportsReasoning', 'useCustomProtocol', 'reasoning']) {
      if (existing && Object.hasOwn(existing, field)) entry[field] = structuredClone(existing[field]);
    }
    const index = models.findIndex((item) => item && item.id === requested);
    if (index >= 0) models[index] = { ...models[index], ...entry };
    else models.push(entry);
    next.models = models;
    if (Array.isArray(next.availableModels) && !next.availableModels.includes(requested)) {
      next.availableModels = [...next.availableModels, requested];
    }
    // 守卫：models 数组里别人的条目必须逐字节保留，只准增改我们自己那条。
    assertRespected(this.id, parsed, next);
    const ledger = collectLedger(this.id, parsed, next);
    return {
      changes: [{ path: config, before: snapshot, after: serializeModels(next, schema), kind: 'json' }],
      ownership: { clientId: this.id, ledger },
      warnings: [
        msg(this.locale, 'warn.workbuddy.keyInModels', { path: config }),
        msg(this.locale, 'detail.workbuddy.restart'),
        msg(this.locale, 'warn.workbuddy.modelMustExist', { id: requested })
      ],
      requiresConsent: true
    };
  }
}

module.exports = { WorkBuddyAdapter, DEFAULT_MODEL_ID, MODEL_ID_PATTERN, isTokensparkEntry, chatCompletionsUrl };
