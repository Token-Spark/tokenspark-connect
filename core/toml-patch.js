'use strict';
/**
 * TOML 的「按区域」改写。
 *
 * 为什么不直接把整份配置 parse 成对象再 stringify 回去：@iarna/toml 不保留注释与键顺序，
 * 用户辛苦写的注释、自己的表位置会被冲掉。而这个程序的原则是「只动自己那几个键」，
 * 所以按行扫描出「顶层区 + 各张表」的块结构，只重写目标块，其余字节原样拼回去。
 *
 * 只支持我们实际需要的最小操作：
 *   - setTopLevel / removeTopLevel / readTopLevel：只作用于第一个表头之前的顶层区
 *   - upsertTable / removeTable：整段替换或删除某张表
 * 数组表 [[x]] 与内联表一律当普通块处理，不解析、不重排。
 */

const TABLE_HEADER = /^\s*\[\[?([^\]]*?)\]\]?\s*(?:#.*)?$/;

function parseHeaderPath(raw) {
  const inner = raw.trim().replace(/^\[+/, '').replace(/\]+$/, '');
  return inner
    .split('.')
    .map((segment) => segment.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1'))
    .filter((segment) => segment.length > 0);
}

/** 切成块：{ type:'top'|'table', path, header, lines } —— lines 不含表头本身。 */
function splitBlocks(text) {
  const lines = text.split('\n');
  const blocks = [{ type: 'top', path: [], header: null, lines: [] }];
  for (const line of lines) {
    const header = TABLE_HEADER.exec(line);
    if (header) {
      blocks.push({ type: 'table', path: parseHeaderPath(header[1]), header: line, lines: [] });
      continue;
    }
    blocks[blocks.length - 1].lines.push(line);
  }
  return blocks;
}

function joinBlocks(blocks) {
  const out = [];
  for (const block of blocks) {
    if (block.type === 'table') out.push(block.header);
    out.push(...block.lines);
  }
  return out.join('\n');
}

function samePath(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left.length !== right.length) return false;
  return left.every((segment, index) => segment === right[index]);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const KEY_LINE = (key) => new RegExp(`^[ \\t]*(?:${escapeRegExp(key)}|"${escapeRegExp(key)}"|'${escapeRegExp(key)}')[ \\t]*=`);

function lastMeaningfulIndex(lines) {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].trim() !== '') return index;
  }
  return -1;
}

/** 只在顶层区替换/插入一个键。 */
function setTopLevel(text, key, line) {
  const blocks = splitBlocks(text);
  const top = blocks[0];
  const pattern = KEY_LINE(key);
  const index = top.lines.findIndex((candidate) => pattern.test(candidate));
  if (index >= 0) {
    top.lines[index] = line;
    return joinBlocks(blocks);
  }
  const anchor = lastMeaningfulIndex(top.lines);
  if (anchor >= 0) top.lines.splice(anchor + 1, 0, line);
  else {
    // 顶层区全是空行：把新行放在最前面，避免落到第一张表之后。
    const leadingBlank = top.lines.filter((candidate) => candidate.trim() === '').length;
    top.lines.splice(0, leadingBlank, line);
  }
  return joinBlocks(blocks);
}

function removeTopLevel(text, key) {
  const blocks = splitBlocks(text);
  const top = blocks[0];
  const pattern = KEY_LINE(key);
  const kept = top.lines.filter((candidate) => !pattern.test(candidate));
  if (kept.length === top.lines.length) return text;
  top.lines = kept;
  return joinBlocks(blocks);
}

/** 读顶层区的值（原样字符串，不含 key= 与行尾注释），不存在返回 null。 */
function readTopLevel(text, key) {
  const blocks = splitBlocks(text);
  const pattern = KEY_LINE(key);
  for (const line of blocks[0].lines) {
    if (!pattern.test(line)) continue;
    const value = line.slice(line.indexOf('=') + 1).trim();
    return value.replace(/\s+#.*$/, '').replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
  return null;
}

/** 整段替换一张表；不存在就追加到文件末尾。 */
function upsertTable(text, pathParts, bodyLines) {
  const blocks = splitBlocks(text);
  const target = blocks.find((block) => block.type === 'table' && samePath(block.path, pathParts));
  if (target) {
    target.lines = [...bodyLines, ''];
    // 表尾空行只保留一个，避免多次写入后文件越来越空
    while (target.lines.length > 1 && target.lines[target.lines.length - 2].trim() === '') {
      target.lines.splice(target.lines.length - 2, 1);
    }
    return joinBlocks(blocks);
  }
  const draft = [...blocks[0].lines];
  while (draft.length > 0 && draft[draft.length - 1].trim() === '') draft.pop();
  blocks[0].lines = draft;
  blocks.push({
    type: 'table',
    path: [...pathParts],
    header: `[${pathParts.join('.')}]`,
    lines: [...bodyLines, '']
  });
  return joinBlocks(blocks);
}

/**
 * 在同一张表内 upsert 单个键，保留该表其它键与整份文件其它字节。
 * 供 ChatGPT 桌面端写入 [features] api_key_model_discovery=true 使用：
 * 用户已有的其它 feature 开关不能被我们冲掉。
 */
function setTableEntry(text, pathParts, key, line) {
  const blocks = splitBlocks(text);
  let target = blocks.find((block) => block.type === 'table' && samePath(block.path, pathParts));
  if (!target) {
    const draft = [...blocks[0].lines];
    while (draft.length > 0 && draft[draft.length - 1].trim() === '') draft.pop();
    blocks[0].lines = draft;
    target = { type: 'table', path: [...pathParts], header: `[${pathParts.join('.')}]`, lines: [] };
    blocks.push(target);
  }
  const pattern = KEY_LINE(key);
  const index = target.lines.findIndex((candidate) => pattern.test(candidate));
  if (index >= 0) target.lines[index] = line;
  else target.lines.push(line);
  return joinBlocks(blocks);
}

/** 从一张表内删除单个键；表不存在或键不存在时原样返回。 */
function removeTableEntry(text, pathParts, key) {
  const blocks = splitBlocks(text);
  const target = blocks.find((block) => block.type === 'table' && samePath(block.path, pathParts));
  if (!target) return text;
  const pattern = KEY_LINE(key);
  const kept = target.lines.filter((candidate) => !pattern.test(candidate));
  if (kept.length === target.lines.length) return text;
  target.lines = kept;
  return joinBlocks(blocks);
}

function removeTable(text, pathParts) {
  const blocks = splitBlocks(text);
  const kept = blocks.filter((block) => !(block.type === 'table' && samePath(block.path, pathParts)));
  if (kept.length === blocks.length) return text;
  // 删表时把它前面遗留的空行一并收掉，保证「加表→删表」是幂等回环。
  const draft = [...kept[0].lines];
  while (draft.length > 0 && draft[draft.length - 1].trim() === '') draft.pop();
  kept[0].lines = draft.length > 0 ? [...draft, ''] : draft;
  const result = joinBlocks(kept);
  return result;
}

module.exports = {
  parseHeaderPath, splitBlocks, joinBlocks, setTopLevel, removeTopLevel, readTopLevel,
  upsertTable, setTableEntry, removeTable, removeTableEntry
};
