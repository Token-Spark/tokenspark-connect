'use strict';
/**
 * P0-3：事务日志与崩溃恢复。
 * 真实场景：写第一个文件时断电/被杀进程，留下「备份有了、manifest 还是 pending、
 * 文件写了一半」的状态。下次启动必须能自己收拾干净，而不是把用户配置晾在中间态。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fixture, write, claudePath, KEY } = require('./helpers');

const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

test('正常应用后不留事务日志', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OTHER":"keep"}}\n');
  const plan = manager.preview('claude-code', { apiKey: KEY });
  await manager.apply(plan.id, { consent: true });
  const pendingDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'pending');
  const left = fs.existsSync(pendingDir) ? fs.readdirSync(pendingDir) : [];
  assert.deepEqual(left, []);
});

test('崩溃在写一半：恢复把已写文件退回原样，manifest 标为已回滚', async (t) => {
  const { manager, env } = fixture(t);
  const appHome = path.join(env.TOKENSPARK_CONNECT_HOME, '..');
  const firstFile = path.join(appHome, 'client-a.json');
  const secondFile = path.join(appHome, 'client-b.json');
  const firstBefore = '{"a":1}\n';
  const firstAfter = '{"a":2}\n';
  const secondBefore = '{"b":1}\n';
  // 半写现场：第一个文件已经改成新内容，第二个还没动。
  write(firstFile, firstAfter);
  write(secondFile, secondBefore);
  const backupDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', 'crash-1');
  fs.mkdirSync(backupDir, { recursive: true });
  write(path.join(backupDir, '000.before'), firstBefore);
  write(path.join(backupDir, '001.before'), secondBefore);
  write(path.join(backupDir, 'manifest.json'), `${JSON.stringify({
    schema: 'tokenspark.backup/v1', id: 'crash-1', clientId: 'claude-code', planId: 'p',
    createdAt: new Date().toISOString(), status: 'pending',
    entries: [
      { path: firstFile, kind: 'json', existed: true, backupFile: '000.before', beforeHash: sha256(firstBefore), afterHash: sha256(firstAfter) },
      { path: secondFile, kind: 'json', existed: true, backupFile: '001.before', beforeHash: sha256(secondBefore), afterHash: sha256('{"b":2}\n') }
    ]
  }, null, 2)}\n`);
  const pendingDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });
  write(path.join(pendingDir, 'crash-1.json'), `${JSON.stringify({
    schema: 'tokenspark.pending/v1', id: 'crash-1', backupId: 'crash-1', clientId: 'claude-code',
    phase: 'writing', startedAt: new Date().toISOString(),
    entries: [
      { path: firstFile, existed: true, backupFile: '000.before', beforeHash: sha256(firstBefore), afterHash: sha256(firstAfter) },
      { path: secondFile, existed: true, backupFile: '001.before', beforeHash: sha256(secondBefore), afterHash: sha256('{"b":2}\n') }
    ]
  }, null, 2)}\n`);

  const report = manager.recoverPending();
  assert.equal(report.rolledBack.length, 1);
  assert.equal(fs.readFileSync(firstFile, 'utf8'), firstBefore, '已写的那个要退回接入前');
  assert.equal(fs.readFileSync(secondFile, 'utf8'), secondBefore, '没写的那个不动');
  const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'rolled_back');
  assert.deepEqual(fs.readdirSync(pendingDir), [], '日志要清掉');
});

test('全部写完只差 manifest：恢复认定为已应用，不动文件', async (t) => {
  const { manager, env } = fixture(t);
  const original = '{"env":{"OTHER":"keep"}}\n';
  const applied = '{"env":{"OTHER":"keep","ANTHROPIC_AUTH_TOKEN":"x"}}\n';
  write(claudePath(env), applied);
  const backupDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', 'crash-2');
  fs.mkdirSync(backupDir, { recursive: true });
  write(path.join(backupDir, '000.before'), original);
  write(path.join(backupDir, 'manifest.json'), `${JSON.stringify({
    schema: 'tokenspark.backup/v1', id: 'crash-2', clientId: 'claude-code', planId: 'p',
    createdAt: new Date().toISOString(), status: 'pending',
    entries: [{ path: claudePath(env), kind: 'json', existed: true, backupFile: '000.before', beforeHash: sha256(original), afterHash: sha256(applied) }]
  }, null, 2)}\n`);
  const pendingDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });
  write(path.join(pendingDir, 'crash-2.json'), `${JSON.stringify({
    schema: 'tokenspark.pending/v1', id: 'crash-2', backupId: 'crash-2', clientId: 'claude-code',
    phase: 'written', startedAt: new Date().toISOString(),
    entries: [{ path: claudePath(env), existed: true, backupFile: '000.before', beforeHash: sha256(original), afterHash: sha256(applied), done: true }]
  }, null, 2)}\n`);

  const report = manager.recoverPending();
  assert.equal(report.completed.length, 1);
  assert.equal(fs.readFileSync(claudePath(env), 'utf8'), applied, '文件保持写完的样子');
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8')).status, 'applied');
});

test('文件在崩溃后又被改过：不覆盖，报冲突交给人', async (t) => {
  const { manager, env } = fixture(t);
  const original = '{"env":{"OTHER":"keep"}}\n';
  const applied = '{"env":{"OTHER":"keep","A":"1"}}\n';
  const handEdited = '{"env":{"OTHER":"user-edit-after-crash"}}\n';
  write(claudePath(env), handEdited);
  const backupDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', 'crash-3');
  fs.mkdirSync(backupDir, { recursive: true });
  write(path.join(backupDir, '000.before'), original);
  write(path.join(backupDir, 'manifest.json'), `${JSON.stringify({
    schema: 'tokenspark.backup/v1', id: 'crash-3', clientId: 'claude-code', planId: 'p',
    createdAt: new Date().toISOString(), status: 'pending',
    entries: [{ path: claudePath(env), kind: 'json', existed: true, backupFile: '000.before', beforeHash: sha256(original), afterHash: sha256(applied) }]
  }, null, 2)}\n`);
  const pendingDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });
  write(path.join(pendingDir, 'crash-3.json'), `${JSON.stringify({
    schema: 'tokenspark.pending/v1', id: 'crash-3', backupId: 'crash-3', clientId: 'claude-code',
    phase: 'writing', startedAt: new Date().toISOString(),
    entries: [{ path: claudePath(env), existed: true, backupFile: '000.before', beforeHash: sha256(original), afterHash: sha256(applied), done: true }]
  }, null, 2)}\n`);

  const report = manager.recoverPending();
  assert.equal(report.conflicts.length, 1);
  assert.equal(fs.readFileSync(claudePath(env), 'utf8'), handEdited, '人的改动优先，绝不覆盖');
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8')).status, 'conflict');
});

test('坏日志不影响启动：跳过并报告，不抛错', async (t) => {
  const { manager, env } = fixture(t);
  const pendingDir = path.join(env.TOKENSPARK_CONNECT_HOME, 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });
  write(path.join(pendingDir, 'broken.json'), '{not json');
  const report = manager.recoverPending();
  assert.equal(report.skipped.length, 1);
  assert.match(report.skipped[0].reason, /损坏|无法解析/);
});

test('恢复是幂等的：连跑两次第二次无事可做', async (t) => {
  const { manager, env } = fixture(t);
  const original = '{"env":{"OTHER":"keep"}}\n';
  write(claudePath(env), original);
  manager.recoverPending();
  const second = manager.recoverPending();
  assert.equal(second.rolledBack.length + second.completed.length + second.conflicts.length, 0);
});

test('scan 首次调用会顺手做一次恢复，且只做一次', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OK":true}}\n');
  const first = manager.scan();
  assert.ok(Array.isArray(first));
  assert.ok(manager.recovery, '恢复报告应当留下来');
  const again = manager.recovery;
  manager.scan();
  assert.equal(manager.recovery, again, '只做一次，不重复动文件');
});
