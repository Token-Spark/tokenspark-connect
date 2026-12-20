'use strict';
/**
 * 所有权模型：明确「这个客户端配置里哪些键属于 TokenSpark」。
 *
 * 只拥有四类键：
 *  1) 请求发到哪    base_url / endpoint / url
 *  2) 凭什么鉴权    api key / auth token / bearer
 *  3) 用哪个模型    model 名称
 *  4) 说哪种协议    wire_api / use_bedrock / use_vertex / 之类的通道开关
 *
 * 其余键（permissions、hooks、statusLine、别的 provider 段、用户自己加的任何字段）
 * 一律归用户，写入前后必须逐字节不变。切换离开时只清理「上一家带进来、且值没被
 * 用户改过」的残留（residue），并把当初被我们清空的用户原值恢复回去。
 *
 * 设计参照 CC Switch v4 的 floor / residue 模型（见 docs/ROADMAP.md P0-1），
 * 但这里是独立实现，不复制其代码。
 */

const OWNED_TOP_KEYS = Object.freeze({
  'claude-code': Object.freeze(['model']),
  codex: Object.freeze(['model_provider', 'model', 'review_model', 'openai_base_url', 'base_url', 'wire_api']),
  // ChatGPT 桌面端与 Codex 共用 ~/.codex/config.toml；顶层写 model_provider/model。
  chatgpt: Object.freeze(['model_provider', 'model']),
  workbuddy: Object.freeze([])
});

const CLAUDE_ENV_PREFIXES = Object.freeze(['ANTHROPIC_', 'AWS_', 'VERTEX_REGION_']);
const CLAUDE_ENV_EXACT = Object.freeze([
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'CLOUD_ML_REGION',
  'GOOGLE_APPLICATION_CREDENTIALS'
]);
// `CLAUDE_CODE_USE_*` 是协议选择器：Bedrock / Vertex / Foundry / Gateway 等通道开关。
const CLAUDE_ENV_SELECTOR_PREFIX = 'CLAUDE_CODE_USE_';

const SPECS = Object.freeze({
  'claude-code': Object.freeze({
    id: 'claude-code',
    format: 'json',
    ownedTopKeys: OWNED_TOP_KEYS['claude-code'],
    envContainer: 'env',
    envPrefixes: CLAUDE_ENV_PREFIXES,
    envExact: CLAUDE_ENV_EXACT,
    envSelectorPrefix: CLAUDE_ENV_SELECTOR_PREFIX
  }),
  codex: Object.freeze({
    id: 'codex',
    format: 'toml',
    ownedTopKeys: OWNED_TOP_KEYS.codex,
    // 只拥有我们自己那一节；别的 provider 段（openai / azure / 用户自建）不归我们。
    ownedTables: Object.freeze([Object.freeze(['model_providers', 'tokenspark'])])
  }),
  // ChatGPT 桌面端（内置 Codex）与 Codex 共用同一份 config.toml：拥有同一张 provider 表，
  // 外加桌面端模型选择器需要的 [features] api_key_model_discovery 那一个键。
  chatgpt: Object.freeze({
    id: 'chatgpt',
    format: 'toml',
    ownedTopKeys: OWNED_TOP_KEYS.chatgpt,
    ownedTables: Object.freeze([
      Object.freeze(['model_providers', 'tokenspark']),
      Object.freeze(['features', 'api_key_model_discovery'])
    ])
  }),
  workbuddy: Object.freeze({
    id: 'workbuddy',
    format: 'json',
    ownedTopKeys: Object.freeze(['availableModels']),
    // models 是数组，按条目归属：只认我们写进去的那些条目，外来条目必须原样保留。
    entryScoped: Object.freeze({
      models: Object.freeze({ ownerKeys: Object.freeze(['vendor', 'providerId']), ownerValues: Object.freeze(['tokenspark']) })
    })
  })
});

class OwnershipViolation extends Error {
  constructor(clientId, violations) {
    super(`写入越过了 ${clientId} 的用户字段：${violations.join('、')}`);
    this.name = 'OwnershipViolation';
    this.code = 'OWNERSHIP_VIOLATION';
    this.clientId = clientId;
    this.violations = violations;
  }
}

function joinPath(pathParts) {
  return pathParts.join('.');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function spec(clientId) {
  const found = SPECS[clientId];
  if (!found) return null;
  return found;
}

/** 这个键是否属于我们（可按路径判定）。 */
function isOwnedPath(clientId, pathParts) {
  const current = spec(clientId);
  if (!current || !Array.isArray(pathParts) || pathParts.length === 0) return false;
  const [head, second] = pathParts;

  if (current.ownedTopKeys && pathParts.length === 1 && current.ownedTopKeys.includes(head)) return true;

  if (current.envContainer && head === current.envContainer) {
    if (pathParts.length !== 2) return false;
    const name = String(second);
    if (current.envExact.includes(name)) return true;
    if (name.startsWith(current.envSelectorPrefix)) return true;
    return current.envPrefixes.some((prefix) => name.startsWith(prefix));
  }

  if (current.ownedTables) {
    for (const table of current.ownedTables) {
      if (table.length > pathParts.length) continue;
      if (table.every((segment, index) => pathParts[index] === segment)) return true;
    }
  }

  if (current.entryScoped && pathParts.length === 1 && Object.prototype.hasOwnProperty.call(current.entryScoped, head)) {
    // 数组级改动要再过一道「外来条目保留」检查，见 assertRespected。
    return true;
  }

  return false;
}

/** 深度比较出所有叶子差异；数组与类型变化当整体叶子。
 *  一侧缺失、另一侧是对象时也要继续下钻——否则「整段新增 env」会被记成 ['env']，
 *  容器级路径就绕过了按 key 的归属判断。 */
function diffPaths(before, after, prefix = []) {
  const out = [];
  const recursable = (value) => value === undefined || isPlainObject(value);
  if (recursable(before) && recursable(after) && (isPlainObject(before) || isPlainObject(after))) {
    const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
    for (const key of keys) {
      out.push(...diffPaths((before || {})[key], (after || {})[key], [...prefix, key]));
    }
    return out;
  }

  if (deepEqual(before, after)) return [];
  out.push({ path: prefix, before, after });
  return out;
}

function deepEqual(left, right) {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (typeof left !== typeof right) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    return left.every((item, index) => deepEqual(item, right[index]));
  }
  if (typeof left === 'object') {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key) => deepEqual(left[key], right[key]));
  }
  return false;
}

function entryKey(entry, scoped) {
  if (!isPlainObject(entry)) return null;
  for (const key of scoped.ownerKeys) {
    const value = entry[key];
    if (typeof value === 'string' && scoped.ownerValues.includes(value.trim().toLowerCase())) return String(entry.id || entry.name || '');
  }
  return null;
}

/** 数组里外来条目必须逐字节保留：既不能被改，也不能被删。 */
function foreignEntryViolations(arrayPath, beforeList, afterList, scoped) {
  const violations = [];
  const beforeForeign = (Array.isArray(beforeList) ? beforeList : []).filter((entry) => entryKey(entry, scoped) === null);
  const afterListNormalized = Array.isArray(afterList) ? afterList : [];
  for (const entry of beforeForeign) {
    const label = String(entry && (entry.id || entry.name) || '(未命名条目)');
    const matched = afterListNormalized.find((candidate) => isPlainObject(candidate)
      && candidate.id === entry.id
      && entryKey(candidate, scoped) === null
      && deepEqual(candidate, entry));
    if (!matched) violations.push(`${arrayPath}[${label}]`);
  }
  return violations;
}

/** 返回越权路径列表（空数组表示合规）。 */
function assertRespected(clientId, before, after) {
  const current = spec(clientId);
  if (!current) return [];
  const violations = [];

  for (const item of diffPaths(before, after)) {
    if (item.path.length === 0) continue;
    const rendered = joinPath(item.path);
    if (!isOwnedPath(clientId, item.path)) {
      violations.push(rendered);
      continue;
    }
    const scopedKey = item.path.length === 1 ? item.path[0] : null;
    if (scopedKey && current.entryScoped && current.entryScoped[scopedKey]) {
      violations.push(...foreignEntryViolations(scopedKey, item.before, item.after, current.entryScoped[scopedKey]));
    }
  }

  if (violations.length > 0) throw new OwnershipViolation(clientId, violations);
  return [];
}

function getAtPath(root, pathParts) {
  let cursor = root;
  for (const segment of pathParts) {
    if (cursor === null || cursor === undefined) return undefined;
    cursor = cursor[segment];
  }
  return cursor;
}

function setAtPath(root, pathParts, value) {
  let cursor = root;
  for (let index = 0; index < pathParts.length - 1; index += 1) {
    const segment = pathParts[index];
    if (!isPlainObject(cursor[segment]) && !Array.isArray(cursor[segment])) cursor[segment] = {};
    cursor = cursor[segment];
  }
  cursor[pathParts[pathParts.length - 1]] = value;
}

function deleteAtPath(root, pathParts) {
  let cursor = root;
  for (let index = 0; index < pathParts.length - 1; index += 1) {
    cursor = cursor[pathParts[index]];
    if (cursor === null || typeof cursor !== 'object') return;
  }
  delete cursor[pathParts[pathParts.length - 1]];
}

/**
 * 记账：写入时我们到底写了哪些键、删掉了哪些用户原值。
 * 这份账要跟备份清单一起落盘，才能在「切走」时精确回滚。
 */
function collectLedger(clientId, before, after) {
  const ledger = { clientId, owned: {}, removed: {}, prev: {} };
  for (const item of diffPaths(before, after)) {
    if (item.path.length === 0) continue;
    if (!isOwnedPath(clientId, item.path)) continue;
    const rendered = joinPath(item.path);
    if (item.after === undefined) { ledger.removed[rendered] = item.before; continue; }
    ledger.owned[rendered] = item.after;
    // 记下「改之前是什么」：值是标量时还原要回到原值，而不是简单删掉。
    if (item.before !== undefined) ledger.prev[rendered] = item.before;
  }
  return ledger;
}

/**
 * 残留清理计划：
 *  - 当前值仍等于我们写的值 → 删掉（这是我们带进来的）
 *  - 当前值被用户改过          → 保留（用户接管了）
 *  - 当初被我们清空/删除的用户键，现在仍缺失 → 恢复原值
 */
function planResidue(clientId, ledger, current) {
  const ops = [];
  if (!ledger) return ops;
  const current_spec = spec(clientId);
  const prev = ledger.prev || {};
  for (const [rendered, writtenValue] of Object.entries(ledger.owned || {})) {
    const pathParts = rendered.split('.');
    const currentValue = getAtPath(current, pathParts);
    if (!deepEqual(currentValue, writtenValue)) continue; // 值被用户改过 → 用户接管，保留。
    const scopedKey = pathParts.length === 1 ? pathParts[0] : null;
    if (scopedKey && current_spec && current_spec.entryScoped && current_spec.entryScoped[scopedKey]) {
      // 数组按条目归属：只摘掉我们自己的条目，别的条目原样留下。
      ops.push({ op: 'removeEntries', path: pathParts, rendered, scope: current_spec.entryScoped[scopedKey] });
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(prev, rendered)) {
      ops.push({ op: 'set', path: pathParts, rendered, value: prev[rendered] });
      continue;
    }
    ops.push({ op: 'delete', path: pathParts, rendered });
  }
  for (const [rendered, originalValue] of Object.entries(ledger.removed || {})) {
    const pathParts = rendered.split('.');
    const currentValue = getAtPath(current, pathParts);
    if (currentValue === undefined) ops.push({ op: 'restore', path: pathParts, rendered, value: originalValue });
  }
  return ops;
}

/** 返回新对象，不改入参。 */
function applyResidue(current, ops) {
  const next = structuredClone(current);
  for (const op of ops) {
    if (op.op === 'delete') { deleteAtPath(next, op.path); continue; }
    if (op.op === 'restore' || op.op === 'set') { setAtPath(next, op.path, op.value); continue; }
    if (op.op === 'removeEntries') {
      const list = getAtPath(next, op.path);
      if (!Array.isArray(list)) continue;
      const kept = list.filter((entry) => entryKey(entry, op.scope) === null);
      setAtPath(next, op.path, kept);
    }
  }
  return next;
}

module.exports = {
  SPECS, CLAUDE_ENV_PREFIXES, CLAUDE_ENV_EXACT, CLAUDE_ENV_SELECTOR_PREFIX,
  isOwnedPath, diffPaths, assertRespected, collectLedger, planResidue, applyResidue,
  getAtPath, setAtPath, deleteAtPath, joinPath, deepEqual, OwnershipViolation
};
