'use strict';
/**
 * P0-1 所有权模型测试：只碰「请求地址 / 鉴权 / 模型 / 协议」四类键，
 * 用户自己的键（permissions、hooks、其它 provider）必须零改动。
 */
const test = require('node:test');
const assert = require('node:assert');

const {
  SPECS, isOwnedPath, diffPaths, assertRespected, OwnershipViolation,
  collectLedger, planResidue, applyResidue, joinPath
} = require('../core/ownership');

test('Claude：env 里四类键算我们的，permissions/hooks/statusLine 不算', () => {
  assert.equal(isOwnedPath('claude-code', ['env', 'ANTHROPIC_BASE_URL']), true);
  assert.equal(isOwnedPath('claude-code', ['env', 'ANTHROPIC_AUTH_TOKEN']), true);
  assert.equal(isOwnedPath('claude-code', ['env', 'ANTHROPIC_API_KEY']), true);
  assert.equal(isOwnedPath('claude-code', ['env', 'AWS_PROFILE']), true);
  assert.equal(isOwnedPath('claude-code', ['env', 'CLAUDE_CODE_USE_BEDROCK']), true);
  assert.equal(isOwnedPath('claude-code', ['model']), true);
  assert.equal(isOwnedPath('claude-code', ['permissions']), false);
  assert.equal(isOwnedPath('claude-code', ['hooks']), false);
  assert.equal(isOwnedPath('claude-code', ['statusLine']), false);
  // 不在 env 容器里的同名变量不属于我们：避免误删顶层用户字段。
  assert.equal(isOwnedPath('claude-code', ['ANTHROPIC_API_KEY']), false);
});

test('Codex：只拥有 model_providers.tokenspark 与顶层四类键', () => {
  assert.equal(isOwnedPath('codex', ['model_providers', 'tokenspark', 'base_url']), true);
  assert.equal(isOwnedPath('codex', ['model_provider']), true);
  assert.equal(isOwnedPath('codex', ['model']), true);
  assert.equal(isOwnedPath('codex', ['model_providers', 'openai', 'base_url']), false);
  assert.equal(isOwnedPath('codex', ['profiles', 'fast', 'model']), false);
});

test('WorkBuddy：models 条目按归属判定，availableModels 归我们维护', () => {
  assert.equal(isOwnedPath('workbuddy', ['availableModels']), true);
  assert.equal(isOwnedPath('workbuddy', ['models']), true);
  assert.equal(isOwnedPath('workbuddy', ['theme']), false);
});

test('diffPaths：对象递归到叶子，数组当整体，新增/删除都记录', () => {
  const before = { a: 1, env: { X: '1' }, list: [1, 2] };
  const after = { a: 2, env: { X: '1', Y: '2' }, list: [1, 2, 3], added: true };
  const diff = diffPaths(before, after);
  const paths = diff.map((item) => joinPath(item.path)).sort();
  assert.deepEqual(paths, ['a', 'added', 'env.Y', 'list']);
  const list = diff.find((item) => joinPath(item.path) === 'list');
  assert.deepEqual(list.before, [1, 2]);
  assert.deepEqual(list.after, [1, 2, 3]);
});

test('diffPaths：删除键记为 after=undefined', () => {
  const diff = diffPaths({ a: 1, b: 2 }, { a: 1 });
  assert.equal(diff.length, 1);
  assert.equal(joinPath(diff[0].path), 'b');
  assert.equal(diff[0].after, undefined);
});

test('assertRespected：改 env 与 model 通过，改 permissions 抛 OwnershipViolation', () => {
  const before = { permissions: { allow: ['Bash'] }, env: { ANTHROPIC_BASE_URL: 'https://old' } };
  const ok = { permissions: { allow: ['Bash'] }, env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno' }, model: 'glm-5.3-flash' };
  assert.deepEqual(assertRespected('claude-code', before, ok), []);

  const bad = { permissions: { allow: ['Bash', 'Read'] }, env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno' } };
  assert.throws(() => assertRespected('claude-code', before, bad), (error) => {
    assert.ok(error instanceof OwnershipViolation);
    assert.deepEqual(error.violations, ['permissions.allow']);
    return true;
  });
});

test('assertRespected：Codex 改别人的 provider 段会被抓住', () => {
  const before = { model_provider: 'openai', model_providers: { openai: { base_url: 'https://api.openai.com/v1' } } };
  const bad = { model_provider: 'tokenspark', model_providers: { openai: { base_url: 'https://evil.example' } } };
  assert.throws(() => assertRespected('codex', before, bad), OwnershipViolation);
});

test('ledger：记录我们写了什么、删了什么', () => {
  const before = { env: { ANTHROPIC_API_KEY: 'sk-user', ANTHROPIC_BASE_URL: 'https://old' }, permissions: { allow: [] } };
  const after = { env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno/v1', ANTHROPIC_AUTH_TOKEN: 'sk-new' }, permissions: { allow: [] } };
  const ledger = collectLedger('claude-code', before, after);
  assert.equal(ledger.owned['env.ANTHROPIC_BASE_URL'], 'https://tokenspark.uno/v1');
  assert.equal(ledger.owned['env.ANTHROPIC_AUTH_TOKEN'], 'sk-new');
  assert.equal(ledger.removed['env.ANTHROPIC_API_KEY'], 'sk-user');
  assert.equal(ledger.owned['env.ANTHROPIC_API_KEY'], undefined);
});

test('residue：只清「我们写的值没被改过」的键，并恢复被我们删掉的用户键', () => {
  const ledger = {
    owned: { 'env.ANTHROPIC_BASE_URL': 'https://tokenspark.uno/v1', 'env.ANTHROPIC_AUTH_TOKEN': 'sk-new' },
    removed: { 'env.ANTHROPIC_API_KEY': 'sk-user' }
  };
  const current = {
    env: {
      ANTHROPIC_BASE_URL: 'https://tokenspark.uno/v1', // 仍是我们写的 → 删
      ANTHROPIC_AUTH_TOKEN: 'sk-user-changed', // 用户改过 → 保留
      ANTHROPIC_API_KEY: undefined // 缺失 → 恢复用户原值
    },
    permissions: { allow: [] }
  };
  const ops = planResidue('claude-code', ledger, current);
  const rendered = ops.map((op) => `${op.op}:${joinPath(op.path)}`).sort();
  assert.deepEqual(rendered, ['delete:env.ANTHROPIC_BASE_URL', 'restore:env.ANTHROPIC_API_KEY']);

  const next = applyResidue(current, ops);
  assert.equal(next.env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(next.env.ANTHROPIC_AUTH_TOKEN, 'sk-user-changed');
  assert.equal(next.env.ANTHROPIC_API_KEY, 'sk-user');
  assert.deepEqual(next.permissions, { allow: [] });
});

test('clone：applyResidue 不修改传入对象', () => {
  const current = { env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno/v1' } };
  const ops = planResidue('claude-code', { owned: { 'env.ANTHROPIC_BASE_URL': 'https://tokenspark.uno/v1' }, removed: {} }, current);
  applyResidue(current, ops);
  assert.equal(current.env.ANTHROPIC_BASE_URL, 'https://tokenspark.uno/v1');
});

test('WorkBuddy：models 数组按条目归属，外来条目必须逐字节保留', () => {
  const ours = { id: 'glm-5.3-flash', vendor: 'TokenSpark', url: 'https://tokenspark.uno/v1/chat/completions' };
  const foreign = { id: 'my-lora', name: '我自己的模型', url: 'http://127.0.0.1:8000/v1/chat/completions' };
  const before = { models: [foreign], availableModels: ['my-lora'] };
  const after = { models: [foreign, ours], availableModels: ['my-lora', 'glm-5.3-flash'] };
  assert.deepEqual(assertRespected('workbuddy', before, after), []);

  const clobbered = { models: [{ ...foreign, name: '被改过' }], availableModels: ['my-lora'] };
  assert.throws(() => assertRespected('workbuddy', before, clobbered), (error) => {
    assert.ok(error instanceof OwnershipViolation);
    assert.ok(error.violations.some((item) => item.startsWith('models')));
    return true;
  });
});

test('WorkBuddy：删除外来条目同样是越权', () => {
  const foreign = { id: 'my-lora', url: 'http://127.0.0.1:8000/v1' };
  const before = { models: [foreign] };
  const after = { models: [] };
  assert.throws(() => assertRespected('workbuddy', before, after), OwnershipViolation);
});

test('规格表包含四个适配器，且都声明了格式', () => {
  for (const id of ['claude-code', 'codex', 'workbuddy']) {
    assert.ok(SPECS[id], `${id} 缺少所有权规格`);
    assert.ok(['json', 'toml'].includes(SPECS[id].format));
  }
});
