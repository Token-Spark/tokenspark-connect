'use strict';
/**
 * P0-5：首写永久备份 + 备份清理边界。
 * 用户真正离不开的是「我装这个工具之前，配置长什么样」那一份。
 * 以后的备份可以按数量滚动，但这一份永远不能被清理掉。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, write, claudePath, KEY } = require('./helpers');

const readManifest = (env, id) => JSON.parse(fs.readFileSync(path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', id, 'manifest.json'), 'utf8'));

test('第一次接入的备份被标记为原始备份', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OTHER":"original"}}\n');
  const plan = manager.preview('claude-code', { apiKey: KEY });
  const result = await manager.apply(plan.id, { consent: true });
  const manifest = readManifest(env, result.backupId);
  assert.equal(manifest.pristine, true);
  assert.equal(manifest.entries[0].pristine, true);
});

test('第二次接入不再标原始备份（原始那份已经存在）', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OTHER":"original"}}\n');
  const first = manager.preview('claude-code', { apiKey: KEY });
  await manager.apply(first.id, { consent: true });
  const second = manager.preview('claude-code', { apiKey: `${KEY}-2` });
  const applied = await manager.apply(second.id, { consent: true });
  const manifest = readManifest(env, applied.backupId);
  assert.equal(manifest.pristine, false);
  assert.ok(!manifest.entries.some((entry) => entry.pristine === true));
});

test('清理保留原始备份，哪怕它已经很旧', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OTHER":"original"}}\n');
  const first = manager.preview('claude-code', { apiKey: KEY });
  const pristine = await manager.apply(first.id, { consent: true });
  for (let index = 0; index < 4; index += 1) {
    const plan = manager.preview('claude-code', { apiKey: `${KEY}-${index}` });
    await manager.apply(plan.id, { consent: true });
  }
  const removed = manager.pruneBackups({ keep: 2 });
  assert.ok(removed.removed.length > 0, '确实清掉了一些');
  assert.ok(!removed.removed.includes(pristine.backupId), '原始备份绝不能被清');
  assert.ok(fs.existsSync(path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', pristine.backupId)));
  assert.ok(removed.kept.includes(pristine.backupId));
});

test('清理永远保留最新一份，否则用户想还原都没得选', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OTHER":"original"}}\n');
  const plans = [];
  for (let index = 0; index < 3; index += 1) {
    const plan = manager.preview('claude-code', { apiKey: `${KEY}-${index}` });
    plans.push(await manager.apply(plan.id, { consent: true }));
  }
  const removed = manager.pruneBackups({ keep: 0 });
  const latest = plans[plans.length - 1].backupId;
  assert.ok(removed.kept.includes(latest), '最新一份必须留');
  assert.ok(!removed.removed.includes(latest));
});

test('清理只动 applied 状态的备份，pending / 失败的不乱删', async (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{"env":{"OTHER":"original"}}\n');
  const plan = manager.preview('claude-code', { apiKey: KEY });
  const applied = await manager.apply(plan.id, { consent: true });
  const stray = path.join(env.TOKENSPARK_CONNECT_HOME, 'backups', 'semi-finished');
  fs.mkdirSync(stray, { recursive: true });
  write(path.join(stray, 'manifest.json'), `${JSON.stringify({ schema: 'tokenspark.backup/v1', id: 'semi-finished', clientId: 'claude-code', createdAt: '2000-01-01T00:00:00.000Z', status: 'rolled_back', entries: [] })}\n`);
  const removed = manager.pruneBackups({ keep: 1 });
  assert.ok(fs.existsSync(stray), '非 applied 的备份留给恢复逻辑判断，不在这里删');
  assert.ok(!removed.removed.includes('semi-finished'));
  assert.equal(readManifest(env, applied.backupId).status, 'applied');
});
