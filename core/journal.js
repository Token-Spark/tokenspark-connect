'use strict';
/**
 * 写入事务日志。
 *
 * 备份清单能回答「改之前长什么样」，但不能回答「这次写入进行到哪一步了」。
 * 断电/被杀进程时，我们需要后者：下次启动才能判断该把文件退回原样、
 * 还是承认「其实已经写完了、只是清单没来得及更新」。
 *
 * 日志放 <state>/pending/<id>.json，任何一步都先落盘再继续，写完就删。
 * 里面只有路径与哈希，没有 Key。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { atomicWrite } = require('./fs-utils');

const SCHEMA = 'tokenspark.pending/v1';

class Journal {
  constructor({ stateHome, now = Date.now }) {
    this.stateHome = stateHome;
    this.now = now;
  }

  get dir() {
    return path.join(this.stateHome, 'pending');
  }

  file(id) {
    if (!/^[A-Za-z0-9_.-]+$/.test(id)) throw new Error(`非法日志编号：${id}`);
    return path.join(this.dir, `${id}.json`);
  }

  begin({ backupId, clientId, entries }) {
    const id = `${new Date(this.now()).toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`;
    this.write({
      schema: SCHEMA,
      id,
      backupId,
      clientId,
      phase: 'writing',
      startedAt: new Date(this.now()).toISOString(),
      entries: entries.map((entry) => ({
        path: entry.path,
        existed: Boolean(entry.existed),
        backupFile: entry.backupFile || null,
        beforeHash: entry.beforeHash || null,
        afterHash: entry.afterHash || null
      }))
    });
    return id;
  }

  write(record) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    atomicWrite(this.file(record.id), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  }

  mark(id, phase, extra = {}) {
    let record;
    try { record = this.read(id); } catch { return; }
    this.write({ ...record, ...extra, phase, updatedAt: new Date(this.now()).toISOString() });
  }

  finish(id) {
    try { fs.rmSync(this.file(id), { force: true }); } catch { /* 删不掉不影响恢复判定 */ }
  }

  read(id) {
    return JSON.parse(fs.readFileSync(this.file(id), 'utf8'));
  }

  /** 列出所有未收尾的日志；坏日志单独回报，绝不因为一条坏的让启动失败。 */
  list() {
    if (!fs.existsSync(this.dir)) return { records: [], broken: [] };
    const records = [];
    const broken = [];
    for (const name of fs.readdirSync(this.dir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      try {
        const record = this.read(id);
        if (!record || !Array.isArray(record.entries)) throw new Error('缺少 entries');
        records.push(record);
      } catch (error) {
        broken.push({ id, reason: `事务日志损坏或无法解析：${name}` });
      }
    }
    return { records, broken };
  }
}

module.exports = { Journal, SCHEMA };
