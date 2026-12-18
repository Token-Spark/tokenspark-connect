'use strict';
/**
 * P0-4：环境变量冲突扫描。
 * 最常见的「配了却没用」：用户 shell 里本来就 export 了 ANTHROPIC_API_KEY /
 * CLAUDE_CODE_USE_BEDROCK，配置文件写得再对，请求还是往别处跑。
 * 这里只做「发现 + 说清楚」，绝不打印变量值。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { envConflicts, MASK } = require('../core/env-checker');
const { fixture, write, claudePath, KEY } = require('./helpers');

const SECRET = 'sk-ant-should-never-appear-abcdef';

test('Claude：抓到 API Key 与 Bedrock 开关，且不泄露值', () => {
  const report = envConflicts('claude-code', { ANTHROPIC_API_KEY: SECRET, CLAUDE_CODE_USE_BEDROCK: '1', PATH: '/usr/bin' });
  assert.equal(report.length, 2);
  const key = report.find((row) => row.variable === 'ANTHROPIC_API_KEY');
  assert.equal(key.severity, 'high');
  assert.ok(!JSON.stringify(report).includes(SECRET), '报告里不能出现变量值');
  assert.equal(key.masked, MASK);
  const bedrock = report.find((row) => row.variable === 'CLAUDE_CODE_USE_BEDROCK');
  assert.equal(bedrock.severity, 'high');
});

test('Claude：别的 ANTHROPIC_* 变量算低一级提醒，不至于把用户吓到', () => {
  const report = envConflicts('claude-code', { ANTHROPIC_MODEL: 'opus', ANTHROPIC_SMALL_FAST_MODEL: 'haiku' });
  assert.equal(report.length, 2);
  assert.ok(report.every((row) => row.severity === 'warn'));
  assert.ok(report.every((row) => row.variable.startsWith('ANTHROPIC_')));
});

test('Claude：空值视为未设置，不误报', () => {
  assert.deepEqual(envConflicts('claude-code', { ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: '   ' }), []);
});

test('Codex：OPENAI_API_KEY 与 OPENAI_BASE_URL 会和我们写的 provider 抢', () => {
  const report = envConflicts('codex', { OPENAI_API_KEY: 'sk-openai-xyz', OPENAI_BASE_URL: 'https://api.openai.com/v1' });
  assert.equal(report.length, 2);
  assert.ok(report.some((row) => row.variable === 'OPENAI_API_KEY' && row.severity === 'high'));
  assert.ok(!JSON.stringify(report).includes('sk-openai-xyz'));
});

test('Codex：env 鉴权模式要求 TOKENSPARK_API_KEY 存在，缺了要报出来', () => {
  const missing = envConflicts('codex', {}, { authMode: 'env' });
  assert.equal(missing.length, 1);
  assert.equal(missing[0].variable, 'TOKENSPARK_API_KEY');
  assert.equal(missing[0].severity, 'error');
  assert.equal(missing[0].kind, 'missing');
  assert.deepEqual(envConflicts('codex', { TOKENSPARK_API_KEY: 'x' }, { authMode: 'env' }), []);
});

test('无关变量不产生噪音', () => {
  assert.deepEqual(envConflicts('claude-code', { HOME: '/root', PATH: '/usr/bin', LANG: 'zh_CN.UTF-8' }), []);
  assert.deepEqual(envConflicts('workbuddy', { ANTHROPIC_API_KEY: SECRET }), []);
});

test('检测流程把冲突带进 warnings，界面上看得见', async (t) => {
  const { manager, env } = fixture(t);
  env.ANTHROPIC_API_KEY = SECRET;
  write(claudePath(env), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://tokenspark.uno', ANTHROPIC_AUTH_TOKEN: KEY } }));
  const card = manager.scan().find((item) => item.id === 'claude-code');
  assert.ok(card.warnings.some((warning) => warning.includes('ANTHROPIC_API_KEY')), '要提示是哪个变量');
  assert.ok(!JSON.stringify(card).includes(SECRET), '卡片里不能带变量的值');
});
