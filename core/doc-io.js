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
const { splitBlocks, setTopLevel, removeTopLevel, removeTable, removeTableEntry } = require('./toml-patch');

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

function tomlLiteral(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(tomlLiteral).join(', ')}]`;
  throw new ConnectError('OWNERSHIP_RESTORE_UNSUPPORTED', '不支持还原为 TOML 内联表，请改用整文件还原。');
}

/**
 * TOML 的按归属还原走「按区域改写」，不整份重新序列化（否则注释全丢）：
 *  - 顶层键：删掉或写回原值
 *  - 整张属于我们的表（如 model_providers.tokenspark）：整段删除
 *  - 表内单个键（如 features.api_key_model_discovery）：只删那个键，保留同表其它键
 * 表内如果存在「写回原值」这种情形（说明用户原本就有同名表），先如实报不支持，
 * 而不是猜着重写一张表。
 */
function applyResidueToTomlText(text, ops) {
  let next = text;
  const tableOps = ops.filter((op) => op.path.length > 1);
  const unsupported = tableOps.filter((op) => op.op !== 'delete');
  if (unsupported.length > 0) {
    throw new ConnectError(
      'OWNERSHIP_RESTORE_UNSUPPORTED',
      `TOML 表内有需要写回原值的键（${unsupported.map((op) => op.rendered).join('、')}），请改用整文件还原。`
    );
  }
  for (const op of ops) {
    if (op.path.length !== 1) continue;
    const key = op.path[0];
    if (op.op === 'delete') next = removeTopLevel(next, key);
    else next = setTopLevel(next, key, `${key} = ${tomlLiteral(op.value)}`);
  }
  // 深度 2 且父表真实存在 → 第二项是表内键（如 features.api_key_model_discovery），
  // 只删那个键；其余（深度 >=3、或父表不存在）按整表删除。
  const wholeTables = new Set();
  const singleKeys = [];
  for (const op of tableOps) {
    if (op.path.length === 2 && parentTableExists(next, [op.path[0]])) singleKeys.push(op);
    else wholeTables.add(`${op.path[0]}.${op.path[1]}`);
  }
  for (const table of wholeTables) next = removeTable(next, table.split('.'));
  for (const op of singleKeys) next = removeTableEntry(next, [op.path[0]], op.path[1]);
  return next;
}

function parentTableExists(text, tablePath) {
  return splitBlocks(text).some((block) => block.type === 'table'
    && block.path.length === tablePath.length
    && block.path.every((segment, index) => segment === tablePath[index]));
}

module.exports = {
  parseDocument, serializeDocument, normalizeDocumentRoot, denormalizeDocumentRoot,
  tomlLiteral, applyResidueToTomlText
};
