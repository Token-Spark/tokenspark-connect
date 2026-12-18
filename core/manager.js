const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ClaudeCodeAdapter } = require('./adapters/claude-code');
const { CodexAdapter } = require('./adapters/codex');
const { ChatGptAdapter } = require('./adapters/chatgpt');
const { WorkBuddyAdapter } = require('./adapters/workbuddy');
const { ConnectError, asConnectError, publicError } = require('./errors');
const { readSnapshot, atomicWrite, assertUnchanged, removeFile, sha256, ensureParent } = require('./fs-utils');
const { unifiedDiff } = require('./diff');
const { redactSecrets, redactObject } = require('./redact');
const { normalizeLocale, msg, stateLabels } = require('./i18n');
const { planResidue, applyResidue } = require('./ownership');
const { Journal } = require('./journal');
const {
  parseDocument, serializeDocument, normalizeDocumentRoot, denormalizeDocumentRoot, applyResidueToTomlText
} = require('./doc-io');
const { resolveStateHome, DEFAULT_API_BASE_URL, DEFAULT_MCP_URL, PLAN_TTL_MS } = (() => {
  const paths = require('./paths');
  const constants = require('./constants');
  return { ...paths, ...constants };
})();

class ConfigManager {
  constructor(options = {}) {
    this.env = options.env || process.env;
    this.platform = options.platform || process.platform;
    this.stateHome = options.stateHome || resolveStateHome(this.env);
    this.logger = options.logger || { info() {}, warn() {}, error() {}, addSecret() {} };
    this.now = options.now || (() => Date.now());
    this.context = {
      env: this.env,
      platform: this.platform,
      apiBaseUrl: options.apiBaseUrl || DEFAULT_API_BASE_URL,
      mcpUrl: options.mcpUrl || DEFAULT_MCP_URL,
      commandExists: options.commandExists,
      locale: normalizeLocale(options.locale || 'zh-CN')
    };
    this.adapters = new Map([
      ['claude-code', new ClaudeCodeAdapter(this.context)],
      ['codex', new CodexAdapter(this.context)],
      ['chatgpt', new ChatGptAdapter(this.context)],
      ['workbuddy', new WorkBuddyAdapter(this.context)]
    ]);
    this.plans = new Map();
    this.locks = new Map();
    this.journal = new Journal({ stateHome: this.stateHome, now: this.now });
    this.recovery = null;
  }

  get clientIds() { return [...this.adapters.keys()]; }

  /** 首次扫描前先收拾未完成的事务，只做一次；结果留在 this.recovery 供界面展示。 */
  ensureRecovered() {
    if (this.recovery) return this.recovery;
    try {
      this.recovery = this.recoverPending();
      if (this.recovery.conflicts.length > 0) {
        this.logger.warn('config.recovery_conflict', { conflicts: this.recovery.conflicts });
      } else if (this.recovery.rolledBack.length > 0) {
        this.logger.warn('config.recovery_rolled_back', { rolledBack: this.recovery.rolledBack.map((row) => row.clientId) });
      }
    } catch (error) {
      this.logger.error('config.recovery_failed', { error: publicError(error) });
      this.recovery = { completed: [], rolledBack: [], conflicts: [], skipped: [], failed: publicError(error).message };
    }
    return this.recovery;
  }

  get locale() { return this.context.locale; }

  get stateLabels() { return stateLabels(this.context.locale); }

  /** 切换语言：只影响后续读取的文案与之后生成的配置注释，已写入的文件不会自动改写。 */
  setLocale(locale) {
    this.context.locale = normalizeLocale(locale);
    for (const adapter of this.adapters.values()) {
      if (typeof adapter.setLocale === 'function') adapter.setLocale(this.context.locale);
    }
    return this.context.locale;
  }

  adapter(clientId) {
    const adapter = this.adapters.get(clientId);
    if (!adapter) throw new ConnectError('UNKNOWN_CLIENT', `不支持的客户端：${clientId}`);
    return adapter;
  }

  scan({ health = null } = {}) {
    this.ensureRecovered();
    return this.clientIds.map((id) => {
      try { return this.adapter(id).detect({ health }); }
      catch (error) {
        return {
          id, name: id, state: 'error', stateLabel: msg(this.context.locale, 'state.error'),
          installed: true, canApply: false, warnings: [publicError(error).message], details: [], configPaths: []
        };
      }
    });
  }

  /** ChatGPT 只有 MCP 一条路：这里生成“能一键复制的那部分”，不写任何 ChatGPT 文件。 */
  chatgptGuide() {
    return this.adapter('chatgpt').guide({
      mcpUrl: this.context.mcpUrl,
      apiBaseUrl: this.context.apiBaseUrl
    });
  }

  preview(clientId, options = {}) {
    const adapter = this.adapter(clientId);
    const detected = adapter.detect({ health: null });
    if (!detected.installed && clientId !== 'chatgpt') {
      throw new ConnectError('CLIENT_NOT_INSTALLED', `未检测到 ${detected.name}。请先安装客户端，再执行一键接入。`);
    }
    if (options.apiKey) this.logger.addSecret(options.apiKey);
    const built = adapter.buildChanges(options);
    const id = crypto.randomUUID();
    const now = this.now();
    const plan = {
      id, clientId, createdAt: now, expiresAt: now + PLAN_TTL_MS,
      changes: built.changes,
      guardSnapshots: built.guardSnapshots || [],
      ownership: built.ownership || null,
      requiresConsent: Boolean(built.requiresConsent),
      warnings: built.warnings || []
    };
    this.plans.set(clientId, plan); // 每个客户端只保留一个待确认预览，旧预览立即失效。
    const publicPlan = this.publicPlan(plan, options.apiKey);
    this.logger.info('config.preview', { clientId, planId: id, files: plan.changes.map((change) => change.path) });
    return publicPlan;
  }

  publicPlan(plan, apiKey = '') {
    return {
      id: plan.id,
      clientId: plan.clientId,
      expiresAt: new Date(plan.expiresAt).toISOString(),
      requiresConsent: plan.requiresConsent,
      warnings: redactObject(plan.warnings, apiKey ? [apiKey] : []),
      files: plan.changes.map((change) => ({
        path: change.path,
        action: change.before.exists ? 'modify' : 'create',
        diff: redactSecrets(unifiedDiff(change.before.content, change.after, change.path), apiKey ? [apiKey] : [])
      }))
    };
  }

  async apply(planId, { consent = false, onStage = null } = {}) {
    const found = [...this.plans.values()].find((candidate) => candidate.id === planId);
    if (!found) throw new ConnectError('PLAN_NOT_FOUND', '预览不存在或已使用，请重新生成。');
    return this.withLock(found.clientId, async () => {
      const plan = this.plans.get(found.clientId);
      if (!plan || plan.id !== planId) throw new ConnectError('PLAN_NOT_FOUND', '预览已失效，请重新生成。');
      if (this.now() > plan.expiresAt) throw new ConnectError('PLAN_EXPIRED', '预览已超过 10 分钟，请重新生成。');
      if (plan.requiresConsent && consent !== true) throw new ConnectError('CONSENT_REQUIRED', '必须明确同意客户端配置中的明文 Key 存储方式。');
      this.plans.delete(found.clientId); // 校验通过后单次使用；并发确认不会重复写入。
      for (const change of plan.changes) assertUnchanged(change.path, change.before);
      for (const guard of plan.guardSnapshots) assertUnchanged(guard.path, guard);
      if (typeof onStage === 'function') onStage('backup');
      const backup = this.createBackup(plan);
      if (typeof onStage === 'function') onStage('write');
      // 先落事务日志再动文件：万一写到一半进程没了，下次启动能照日志收拾干净。
      const journalId = this.journal.begin({
        backupId: backup.id,
        clientId: plan.clientId,
        entries: backup.manifest.entries.map((entry) => ({
          path: entry.path, existed: entry.existed, backupFile: entry.backupFile,
          beforeHash: entry.beforeHash, afterHash: entry.afterHash
        }))
      });
      const written = [];
      try {
        for (const change of plan.changes) {
          atomicWrite(change.path, change.after, { mode: 0o600 });
          written.push(change);
        }
        this.journal.mark(journalId, 'written');
        this.writeManifest({ ...backup.manifest, status: 'applied', appliedAt: new Date().toISOString() });
        this.journal.finish(journalId);
        this.logger.info('config.applied', { clientId: plan.clientId, backupId: backup.id, files: written.map((change) => change.path) });
        return { ok: true, backupId: backup.id, backupDir: backup.dir, files: written.map((change) => change.path) };
      } catch (error) {
        const rollbackErrors = [];
        for (const change of [...written].reverse()) {
          try {
            if (change.before.exists) atomicWrite(change.path, change.before.content, { mode: 0o600 });
            else removeFile(change.path);
          } catch (rollbackError) { rollbackErrors.push(`${change.path}: ${rollbackError.message}`); }
        }
        this.journal.finish(journalId);
        this.writeManifest({ ...backup.manifest, status: 'failed', error: publicError(error).message, rollbackErrors });
        this.logger.error('config.apply_failed', { clientId: plan.clientId, backupId: backup.id, error: publicError(error), rollbackErrors });
        throw new ConnectError('APPLY_ROLLED_BACK', `应用失败，已回滚本次写入：${publicError(error).message}`, { backupId: backup.id, rollbackErrors });
      }
    });
  }

  /**
   * 收拾上次没走完的写入。判定顺序：
   *  1) 所有文件都等于目标哈希 → 其实已经写完，只补清单状态；
   *  2) 所有文件都还是原样 → 什么都没落地，标 aborted；
   *  3) 出现既不是原样也不是目标的哈希 → 有人在中间动过，报冲突，绝不覆盖；
   *  4) 其余（写了一半）→ 把我们写进去的退回去。
   */
  recoverPending() {
    const report = { completed: [], rolledBack: [], conflicts: [], skipped: [] };
    const { records, broken } = this.journal.list();
    for (const item of broken) report.skipped.push(item);

    for (const record of records) {
      let manifest = null;
      try { manifest = this.readManifest(record.backupId); } catch { manifest = null; }
      const state = record.entries.map((entry) => {
        const snapshot = readSnapshot(entry.path);
        const currentHash = snapshot.exists ? snapshot.hash : null;
        let verdict = 'unknown';
        if (currentHash !== null && entry.afterHash && currentHash === entry.afterHash) verdict = 'after';
        else if (currentHash !== null && entry.beforeHash && currentHash === entry.beforeHash) verdict = 'before';
        else if (currentHash === null && !entry.existed) verdict = 'before';
        return { entry, snapshot, verdict };
      });

      const settleManifest = (status) => {
        if (!manifest) return;
        try { this.writeManifest({ ...manifest, status, recoveredAt: new Date(this.now()).toISOString() }); } catch { /* 清单写不了不阻塞恢复 */ }
      };

      if (state.every((row) => row.verdict === 'after')) {
        settleManifest('applied');
        this.journal.finish(record.id);
        report.completed.push({ id: record.id, clientId: record.clientId, backupId: record.backupId });
        continue;
      }
      if (state.every((row) => row.verdict === 'before')) {
        settleManifest('aborted');
        this.journal.finish(record.id);
        report.completed.push({ id: record.id, clientId: record.clientId, backupId: record.backupId, noop: true });
        continue;
      }
      const unknown = state.filter((row) => row.verdict === 'unknown');
      if (unknown.length > 0) {
        settleManifest('conflict');
        this.journal.finish(record.id);
        report.conflicts.push({
          id: record.id, clientId: record.clientId, backupId: record.backupId,
          files: unknown.map((row) => row.entry.path)
        });
        continue;
      }
      const restored = [];
      const failed = [];
      for (const row of state) {
        if (row.verdict !== 'after') continue;
        try {
          if (row.entry.existed) {
            const backupFile = path.join(this.stateHome, 'backups', record.backupId, row.entry.backupFile);
            const original = readSnapshot(backupFile, { allowMissing: false });
            atomicWrite(row.entry.path, original.content, { mode: 0o600 });
          } else {
            removeFile(row.entry.path);
          }
          restored.push(row.entry.path);
        } catch (error) {
          failed.push(`${row.entry.path}: ${publicError(error).message}`);
        }
      }
      settleManifest(failed.length > 0 ? 'rollback_incomplete' : 'rolled_back');
      this.journal.finish(record.id);
      report.rolledBack.push({ id: record.id, clientId: record.clientId, backupId: record.backupId, restored, failed });
    }
    return report;
  }

  /** 某个路径是否已经有原始备份（用户接入前的样子），用来决定这次的备份是否算「首写」。 */
  hasPristineBackup(clientId, filePath) {
    const root = path.join(this.stateHome, 'backups');
    if (!fs.existsSync(root)) return false;
    for (const id of fs.readdirSync(root)) {
      try {
        const manifest = this.readManifest(id);
        if (manifest.clientId !== clientId) continue;
        if (!manifest.pristine) continue;
        if (manifest.entries.some((entry) => entry.path === filePath && entry.pristine)) return true;
      } catch { /* 坏备份不参与判定 */ }
    }
    return false;
  }

  createBackup(plan) {
    const id = `${new Date(this.now()).toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`;
    const dir = path.join(this.stateHome, 'backups', id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const entries = plan.changes.map((change, index) => {
      const backupFile = path.join(dir, `${String(index).padStart(3, '0')}.before`);
      if (change.before.exists) atomicWrite(backupFile, change.before.content, { mode: 0o600 });
      const pristine = !this.hasPristineBackup(plan.clientId, change.path);
      return {
        path: change.path,
        kind: change.kind || 'json',
        pristine,
        existed: change.before.exists,
        backupFile: change.before.exists ? path.basename(backupFile) : null,
        beforeHash: change.before.hash,
        afterHash: sha256(change.after)
      };
    });
    const manifest = {
      schema: 'tokenspark.backup/v1', id, clientId: plan.clientId, planId: plan.id,
      createdAt: new Date(this.now()).toISOString(), status: 'pending',
      // 原始备份（用户接入前的样子）要永久保留，清理逻辑绕着它走。
      pristine: entries.some((entry) => entry.pristine === true),
      entries,
      ownership: plan.ownership
        ? { clientId: plan.ownership.clientId || plan.clientId, ...plan.ownership.ledger }
        : null
    };
    const backup = { id, dir, manifest };
    this.writeManifest(manifest);
    return backup;
  }

  /**
   * 滚动清理备份。两条红线：
   *  1) 原始备份（pristine）永不删除；
   *  2) 每个客户端最新一份永不删除。
   * 只动 status==='applied' 的，其余交给 recoverPending 判断。
   */
  pruneBackups({ keep = 10 } = {}) {
    const root = path.join(this.stateHome, 'backups');
    const result = { removed: [], kept: [] };
    if (!fs.existsSync(root)) return result;
    const byClient = new Map();
    for (const id of fs.readdirSync(root)) {
      let manifest;
      try { manifest = this.readManifest(id); } catch { result.kept.push(id); continue; }
      if (manifest.status !== 'applied') { result.kept.push(id); continue; }
      const list = byClient.get(manifest.clientId) || [];
      list.push({ id, manifest });
      byClient.set(manifest.clientId, list);
    }
    for (const list of byClient.values()) {
      list.sort((left, right) => String(right.manifest.createdAt).localeCompare(String(left.manifest.createdAt)));
      list.forEach((item, index) => {
        const protectedByAge = index < keep;
        const protectedBecauseNewest = index === 0;
        if (protectedByAge || protectedBecauseNewest || item.manifest.pristine) {
          result.kept.push(item.id);
          return;
        }
        try {
          fs.rmSync(path.join(root, item.id), { recursive: true, force: true });
          result.removed.push(item.id);
        } catch {
          result.kept.push(item.id);
        }
      });
    }
    return result;
  }

  manifestPath(backupId) {
    if (!/^[A-Za-z0-9_.-]+$/.test(backupId)) throw new ConnectError('INVALID_BACKUP_ID', '备份编号无效。');
    return path.join(this.stateHome, 'backups', backupId, 'manifest.json');
  }

  writeManifest(manifest) {
    atomicWrite(this.manifestPath(manifest.id), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  }

  readManifest(backupId) {
    const file = this.manifestPath(backupId);
    const snapshot = readSnapshot(file, { allowMissing: false });
    try { return JSON.parse(snapshot.content); } catch (error) {
      throw new ConnectError('INVALID_BACKUP', `备份清单损坏：${file}`, { cause: error.message });
    }
  }

  listBackups(clientId = null) {
    const root = path.join(this.stateHome, 'backups');
    if (!fs.existsSync(root)) return [];
    const backups = [];
    for (const id of fs.readdirSync(root)) {
      try {
        const manifest = this.readManifest(id);
        if (manifest.status === 'applied' && (!clientId || manifest.clientId === clientId)) {
          backups.push({ id, clientId: manifest.clientId, createdAt: manifest.createdAt, files: manifest.entries.map((entry) => entry.path) });
        }
      } catch { /* 损坏备份保留在磁盘，但不作为可还原项展示。 */ }
    }
    return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * 还原。两种口径：
   *  - 默认 mode='file'：整文件回到接入前，文件在接入后又被改过就拒绝（RESTORE_DRIFT）。
   *  - mode='ownership'：只摘掉我们写进去的键、放回被我们清掉的用户原值，
   *    用户在接入后的其它编辑全部保留。这是「想让客户端回到原样但不想丢自己配置」的路径。
   */
  async restore(backupId, { mode = 'file' } = {}) {
    const manifest = this.readManifest(backupId);
    if (manifest.status !== 'applied') throw new ConnectError('BACKUP_NOT_RESTORABLE', '该备份不是可还原的应用备份。');
    if (mode === 'ownership') return this.restoreOwnership(manifest);
    if (mode !== 'file') throw new ConnectError('INVALID_RESTORE_MODE', '还原方式只能是 file 或 ownership。');
    return this.withLock(manifest.clientId, async () => {
      for (const entry of manifest.entries) {
        const current = readSnapshot(entry.path);
        const currentHash = current.exists ? current.hash : null;
        if (currentHash !== entry.afterHash) {
          throw new ConnectError('RESTORE_DRIFT', `还原已取消：文件在接入后又被修改，为避免覆盖新改动，请先手工处理：${entry.path}`, { path: entry.path });
        }
      }
      for (const entry of [...manifest.entries].reverse()) {
        if (entry.existed) {
          const backupContent = readSnapshot(path.join(path.dirname(this.manifestPath(backupId)), entry.backupFile), { allowMissing: false });
          if (backupContent.hash !== entry.beforeHash) throw new ConnectError('BACKUP_CORRUPT', `备份校验失败：${entry.path}`);
          atomicWrite(entry.path, backupContent.content, { mode: 0o600 });
        } else removeFile(entry.path);
      }
      this.writeManifest({ ...manifest, status: 'restored', restoredAt: new Date().toISOString() });
      this.logger.info('config.restored', { backupId, clientId: manifest.clientId });
      return { ok: true, backupId, clientId: manifest.clientId };
    });
  }

  async restoreOwnership(manifest) {
    if (!manifest.ownership) throw new ConnectError('NO_OWNERSHIP_LEDGER', '该备份没有归属记录，无法按归属还原；请用整文件还原。');
    return this.withLock(manifest.clientId, async () => {
      const results = [];
      for (const entry of manifest.entries) {
        const current = readSnapshot(entry.path);
        if (!current.exists) { results.push({ path: entry.path, action: 'missing' }); continue; }
        const raw = parseDocument(entry.kind || 'json', current.content, entry.path);
        const { wrapped, value } = normalizeDocumentRoot(raw);
        const ops = planResidue(manifest.clientId, manifest.ownership, value);
        if (ops.length === 0) { results.push({ path: entry.path, action: 'unchanged', ops: [] }); continue; }
        const payload = (entry.kind || 'json') === 'toml'
          ? applyResidueToTomlText(current.content, ops)
          : serializeDocument(entry.kind || 'json', denormalizeDocumentRoot(applyResidue(value, ops), wrapped));
        atomicWrite(entry.path, payload, { mode: 0o600 });
        results.push({ path: entry.path, action: 'rewritten', ops: ops.map((op) => `${op.op}:${op.rendered}`) });
      }
      this.writeManifest({ ...manifest, status: 'restored_ownership', restoredAt: new Date().toISOString() });
      this.logger.info('config.restored_ownership', { backupId: manifest.id, clientId: manifest.clientId });
      return { ok: true, backupId: manifest.id, clientId: manifest.clientId, mode: 'ownership', files: results };
    });
  }

  async restoreLatest(clientId) {
    const latest = this.listBackups(clientId)[0];
    if (!latest) throw new ConnectError('NO_BACKUP', '没有可还原的备份。');
    return this.restore(latest.id);
  }

  async withLock(key, operation) {
    const previous = this.locks.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this.locks.set(key, current);
    try { return await current; } finally {
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }

  exportDiagnostics(targetPath, data) {
    const safe = redactObject({
      schema: 'tokenspark.diagnostics/v1',
      generatedAt: new Date().toISOString(),
      note: this.context.locale === 'en'
        ? 'Redacted: no API key or full config content. File hashes help support troubleshooting.'
        : '本文件已脱敏；不包含 API Key 或完整配置内容。文件哈希可用于支持排障。',
      ...data
    });
    atomicWrite(targetPath, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 });
    return targetPath;
  }
}

module.exports = { ConfigManager };
