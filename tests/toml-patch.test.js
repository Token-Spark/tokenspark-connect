'use strict';
/**
 * P0-2：TOML 按区域结构化改写。
 * 目标不是「重写整个文件」，而是「只动我们拥有的那几个键/那一段」，
 * 其余字节（注释、顺序、别人的表）必须原样。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, write, codexPath, KEY } = require('./helpers');
const {
  setTopLevel, removeTopLevel, upsertTable, setTableEntry, removeTable, removeTableEntry, readTopLevel
} = require('../core/toml-patch');

const SAMPLE = [
  '# 我自己的 Codex 配置',
  'model_provider = "openai"',
  'model = "gpt-5"',
  'approval_policy = "on-request"',
  '',
  '[profiles.fast]',
  'model = "o3"',
  'model_provider = "openai"',
  '',
  '[model_providers.openai]',
  'name = "OpenAI"',
  'base_url = "https://api.openai.com/v1"',
  '',
  '[mcp_servers.local]',
  'command = "npx"',
  'args = ["-y", "some-mcp"]',
  ''
].join('\n');

test('setTopLevel：只换顶层那一行，别的表的同名键不受影响', () => {
  const next = setTopLevel(SAMPLE, 'model', 'model = "glm-5.3-flash"');
  assert.ok(next.includes('model_provider = "openai"'), '顶层别的键不动');
  assert.ok(next.includes('approval_policy = "on-request"'));
  assert.match(next, /^model = "glm-5\.3-flash"$/m);
  // [profiles.fast] 里的 model 必须保持 o3
  assert.ok(next.includes('[profiles.fast]\nmodel = "o3"'));
  assert.ok(next.startsWith('# 我自己的 Codex 配置'));
});

test('setTopLevel：键不存在时插入到顶层区域，不落到某个表里', () => {
  const next = setTopLevel(SAMPLE, 'model_provider', 'model_provider = "tokenspark"');
  const topRegion = next.slice(0, next.indexOf('[profiles.fast]'));
  assert.match(topRegion, /model_provider = "tokenspark"/);
  assert.ok(!topRegion.includes('model_provider = "openai"'));

  const added = setTopLevel(SAMPLE, 'review_model', 'review_model = "glm-4.6"');
  const addedTop = added.slice(0, added.indexOf('[profiles.fast]'));
  assert.match(addedTop, /review_model = "glm-4\.6"/);
});

test('removeTopLevel：删掉顶层键，其余字节不变', () => {
  const next = removeTopLevel(SAMPLE, 'approval_policy');
  assert.ok(!next.includes('approval_policy'));
  assert.ok(next.includes('[profiles.fast]\nmodel = "o3"'));
  assert.ok(next.includes('command = "npx"'));
  // 删不存在的键应当原样返回
  assert.equal(removeTopLevel(SAMPLE, 'not_there'), SAMPLE);
});

test('upsertTable：替换整段，段外字节不变；表不存在时追加到末尾', () => {
  const body = ['name = "TokenSpark"', 'base_url = "https://tokenspark.uno/v1"'];
  const next = upsertTable(SAMPLE, ['model_providers', 'tokenspark'], body);
  assert.ok(next.includes('[model_providers.tokenspark]'));
  assert.ok(next.includes('base_url = "https://tokenspark.uno/v1"'));
  // 别人的表逐字保留
  assert.ok(next.includes('[model_providers.openai]\nname = "OpenAI"\nbase_url = "https://api.openai.com/v1"'));
  assert.ok(next.includes('[mcp_servers.local]\ncommand = "npx"'));
  assert.ok(next.includes('# 我自己的 Codex 配置'));

  // 再 upsert 一次不应产生第二段
  const again = upsertTable(next, ['model_providers', 'tokenspark'], ['base_url = "https://tokenspark.uno/v2"']);
  assert.equal(again.split('[model_providers.tokenspark]').length - 1, 1);
  assert.ok(again.includes('https://tokenspark.uno/v2'));
  assert.ok(!again.includes('https://tokenspark.uno/v1'));
});

test('removeTable：删掉我们那一段，别人的段与注释都在', () => {
  const withOurs = upsertTable(SAMPLE, ['model_providers', 'tokenspark'], ['name = "TokenSpark"']);
  const back = removeTable(withOurs, ['model_providers', 'tokenspark']);
  assert.ok(!back.includes('[model_providers.tokenspark]'));
  assert.equal(back, SAMPLE);
});

test('引号包裹的表名与点号表名视为同一段', () => {
  const quoted = SAMPLE.replace('[model_providers.openai]', '[model_providers."openai"]');
  const next = removeTable(quoted, ['model_providers', 'openai']);
  assert.ok(!next.includes('model_providers'));
  assert.ok(next.includes('[mcp_servers.local]'));
});

test('readTopLevel：只读顶层区域，不会误读表内键', () => {
  assert.equal(readTopLevel(SAMPLE, 'model'), 'gpt-5');
  assert.equal(readTopLevel(SAMPLE, 'approval_policy'), 'on-request');
  assert.equal(readTopLevel(SAMPLE, 'command'), null);
});

test('Codex 写入后：注释与用户段逐字保留，且只出现一段 tokenspark', async (t) => {
  const { manager, env } = fixture(t);
  write(codexPath(env), SAMPLE);
  const plan = manager.preview('codex', { apiKey: KEY, model: 'glm-5.3-flash' });
  await manager.apply(plan.id, { consent: true });
  const written = fs.readFileSync(codexPath(env), 'utf8');

  assert.ok(written.startsWith('# 我自己的 Codex 配置'));
  assert.ok(written.includes('approval_policy = "on-request"'));
  assert.ok(written.includes('[profiles.fast]\nmodel = "o3"'));
  assert.ok(written.includes('args = ["-y", "some-mcp"]'));
  assert.equal(written.split('[model_providers.tokenspark]').length - 1, 1);
  assert.match(written, /^model_provider = "tokenspark"$/m);
});

test('Codex 按归属还原：摘掉我们的段与顶层键，用户改动保留', async (t) => {
  const { manager, env } = fixture(t);
  write(codexPath(env), SAMPLE);
  const plan = manager.preview('codex', { apiKey: KEY, model: 'glm-5.3-flash' });
  const applied = await manager.apply(plan.id, { consent: true });

  // 用户接入后又加了东西
  const edited = `${fs.readFileSync(codexPath(env), 'utf8')}[mcp_servers.extra]\ncommand = "uvx"\n`;
  write(codexPath(env), edited);

  const result = await manager.restore(applied.backupId, { mode: 'ownership' });
  assert.equal(result.mode, 'ownership');
  const restored = fs.readFileSync(codexPath(env), 'utf8');

  assert.ok(!restored.includes('[model_providers.tokenspark]'), '我们那段要摘掉');
  assert.match(restored, /^model_provider = "openai"$/m, '顶层键要回到原值');
  assert.ok(restored.includes('[mcp_servers.extra]'), '用户新加的段要留住');
  assert.ok(restored.includes('# 我自己的 Codex 配置'), '注释不能丢');
  assert.ok(restored.includes('[model_providers.openai]'));
  assert.ok(!restored.includes(KEY), 'Key 不能残留在文件里');
});

test('setTableEntry：表内只加/改一个键，保留同表其它键与段外字节', () => {
  const text = [
    'model = "gpt-5"',
    '',
    '[features]',
    'other_feature = true',
    '',
    '[mcp_servers.x]',
    'command = "uvx"',
    ''
  ].join('\n');
  const added = setTableEntry(text, ['features'], 'api_key_model_discovery', 'api_key_model_discovery = true');
  assert.match(added, /other_feature = true/, '同表其它键必须保留');
  assert.match(added, /api_key_model_discovery = true/);
  assert.match(added, /\[mcp_servers\.x\]/, '段外字节不变');
  assert.equal((added.match(/\[features\]/g) || []).length, 1, '不能重复声明表头');
  const again = setTableEntry(added, ['features'], 'api_key_model_discovery', 'api_key_model_discovery = false');
  assert.match(again, /api_key_model_discovery = false/);
  assert.equal((again.match(/api_key_model_discovery/g) || []).length, 1, '重复写入是幂等替换，不是新增');
  const created = setTableEntry('model = "gpt-5"\n', ['features'], 'api_key_model_discovery', 'api_key_model_discovery = true');
  assert.match(created, /\[features\]/);
  assert.match(created, /api_key_model_discovery = true/);
  assert.match(created, /^model = "gpt-5"$/m);
});

test('removeTableEntry：只删表内一个键，整段与其余键保留', () => {
  const text = [
    '[features]',
    'other_feature = true',
    'api_key_model_discovery = true',
    '',
    '[mcp_servers.x]',
    'command = "uvx"',
    ''
  ].join('\n');
  const next = removeTableEntry(text, ['features'], 'api_key_model_discovery');
  assert.equal(next.includes('api_key_model_discovery'), false);
  assert.match(next, /other_feature = true/, '同表其它键保留');
  assert.match(next, /\[features\]/);
  assert.match(next, /\[mcp_servers\.x\]/);
  const missing = removeTableEntry(text, ['features'], 'not_there');
  assert.equal(missing, text, '键不存在时原样返回');
});

test('ChatGPT 按归属还原：只摘掉 features 那个键，用户的其它 feature 开关留住', async (t) => {
  const { manager, env } = fixture(t);
  const config = codexPath(env);
  const original = [
    'model = "gpt-5"',
    '',
    '[features]',
    'other_feature = true',
    '',
    '[model_providers.openai]',
    'name = "OpenAI"',
    'base_url = "https://api.openai.com/v1"',
    ''
  ].join('\n');
  write(config, original);
  const plan = manager.preview('chatgpt', { apiKey: KEY, model: 'glm-5.3-flash' });
  const applied = await manager.apply(plan.id, { consent: true });
  const result = await manager.restore(applied.backupId, { mode: 'ownership' });
  assert.equal(result.mode, 'ownership');
  const restored = fs.readFileSync(config, 'utf8');
  assert.equal(restored.includes('api_key_model_discovery'), false, '我们那个开关要摘掉');
  assert.match(restored, /other_feature = true/, '用户 feature 开关留住');
  assert.ok(!restored.includes('[model_providers.tokenspark]'), '我们那段要摘掉');
  assert.match(restored, /\[model_providers\.openai\]/, '用户 provider 留住');
  assert.match(restored, /^model = "gpt-5"$/m, '顶层 model 回到原值');
  assert.equal(restored.includes(KEY), false, 'Key 不残留');
});
