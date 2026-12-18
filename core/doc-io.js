'use strict';
/**
 * 配置文档的解析与序列化。
 * 单独放一处，是为了让「按归属还原」不必依赖某个适配器的私有实现。
 *
 * TOML 的序列化会丢注释（@iarna/toml 不支持保留注释），所以按归属还原目前只对 JSON
 * 客户端开放；Codex 走整文件还原。P0-2 会补行级 TOML 补丁，届时再放开。
 */
const TOML = require('@iarna/toml');
const { ConnectError } = require('./errors');

function parseDocument(kind, content, filePath = '') {
  if (kind === 'toml') {
    if (!content.trim()) return {};
    try { return TOML.parse(content); } catch (error) {
      throw new ConnectError('INVALID_TOML', `TOML 配置损坏，未自动修改：${filePath}`, { cause: error.message });
    }
  }
  if (!content.trim()) return {};
  try { return JSON.parse(content); } catch (error) {
    throw new ConnectError('INVALID_JSON', `JSON 配置损坏，未自动修改：${filePath}`, { cause: error.message });
  }
}

function serializeDocument(kind, value) {
  if (kind === 'toml') return TOML.stringify(value);
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * WorkBuddy 的 models.json 有两种合法形态：{"models":[...]} 与顶层数组 [...]
 * （GUI 自己写的是后者）。归属记账统一按 {"models":[...]} 算，读写时在这里转换，
 * 避免还原时找不到 models 键而整段不认。
 */
function normalizeDocumentRoot(raw) {
  if (Array.isArray(raw)) return { wrapped: true, value: { models: raw } };
  if (!raw || typeof raw !== 'object') return { wrapped: false, value: {} };
  return { wrapped: false, value: raw };
}

function denormalizeDocumentRoot(next, wrapped) {
  if (!wrapped) return next;
  return Array.isArray(next.models) ? next.models : [];
}

module.exports = { parseDocument, serializeDocument, normalizeDocumentRoot, denormalizeDocumentRoot };
