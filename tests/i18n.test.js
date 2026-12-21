const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fixture, write, claudePath, codexPath, KEY } = require('./helpers');
const { CATALOG, normalizeLocale, msg, stateLabels } = require('../core/i18n');
const { buildCodexToml } = require('../core/adapters/codex');

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');

/** 用 vm 跑词条文件，拿到 window.TS_LOCALES（不依赖 Electron）。 */
function loadCatalogs() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const file of ['zh-CN.js', 'en.js']) {
    const code = fs.readFileSync(path.join(RENDERER_DIR, 'i18n', file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
  return sandbox.window.TS_LOCALES;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const CJK = /[\u4e00-\u9fff]/;

test('词条：zh-CN 与 en 的 key 集合完全一致、无空值、无重复 key', () => {
  const catalogs = loadCatalogs();
  const zh = Object.keys(catalogs['zh-CN']);
  const en = Object.keys(catalogs.en);
  assert.deepEqual([...zh].sort(), [...en].sort(), '两种语言的 key 集合必须完全一致');
  for (const key of zh) {
    assert.ok(String(catalogs['zh-CN'][key]).trim().length > 0, `zh-CN 词条为空：${key}`);
    assert.ok(String(catalogs.en[key]).trim().length > 0, `en 词条为空：${key}`);
  }
  for (const file of ['zh-CN.js', 'en.js']) {
    const source = fs.readFileSync(path.join(RENDERER_DIR, 'i18n', file), 'utf8');
    const keys = [...source.matchAll(/^\s*'([^']+)':/gm)].map((match) => match[1]);
    assert.equal(new Set(keys).size, keys.length, `${file} 存在重复 key（后写会静默覆盖）`);
  }
});

test('界面：HTML 里每个 data-i18n* 都有对应词条', () => {
  const catalogs = loadCatalogs();
  const html = fs.readFileSync(path.join(RENDERER_DIR, 'index.html'), 'utf8');
  const used = [...html.matchAll(/data-i18n(?:-placeholder|-title|-aria)?="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(used.length >= 15, '静态节点应当全部走词条');
  for (const key of used) {
    assert.ok(key in catalogs['zh-CN'], `HTML 引用了不存在的词条：${key}`);
    assert.ok(key in catalogs.en, `HTML 引用了不存在的英文词条：${key}`);
  }
});

test('界面：app.js 的动态文案有词条、且没有写死中文', () => {
  const catalogs = loadCatalogs();
  const source = fs.readFileSync(path.join(RENDERER_DIR, 'app.js'), 'utf8');
  const used = [...source.matchAll(/\bt\(\s*'([^']+)'/g)].map((match) => match[1]);
  for (const key of used) {
    assert.ok(key in catalogs['zh-CN'], `app.js 引用了不存在的词条：${key}`);
    assert.ok(key in catalogs.en, `app.js 引用了不存在的英文词条：${key}`);
  }
  const code = stripComments(source);
  const literals = [...code.matchAll(/'([^'\\]*)'/g)].map((match) => match[1]).filter((value) => CJK.test(value));
  assert.deepEqual(literals, [], `app.js 不应写死中文：${literals.join(' / ')}`);
});

test('界面：按前缀动态拼接的 key 在两种语言里都存在', () => {
  const catalogs = loadCatalogs();
  const ids = ['claude-code', 'codex', 'chatgpt', 'workbuddy'];
  const states = ['not_installed', 'installed_unconfigured', 'configured_elsewhere', 'tokenspark_pending', 'connected', 'error', 'guided'];
  const stages = ['backup', 'write', 'verify'];
  const required = [];
  for (const id of ids) {
    required.push(`clients.${id}.description`, `clients.${id}.capability`);
  }
  for (const state of states) required.push(`pill.${state}`);
  for (const stage of stages) {
    required.push(`progress.${stage}`, `progress.note${stage[0].toUpperCase()}${stage.slice(1)}`);
  }
  for (const key of required) {
    assert.ok(key in catalogs['zh-CN'], `缺少词条：${key}`);
    assert.ok(key in catalogs.en, `缺少英文词条：${key}`);
  }
  // 六态必须能被用户区分：指向他处、需修复都不能和「待接入」同字
  for (const locale of ['zh-CN', 'en']) {
    const catalog = catalogs[locale];
    assert.notEqual(catalog['pill.configured_elsewhere'], catalog['pill.installed_unconfigured'], `${locale}: 指向他处与待接入必须文案不同`);
    assert.notEqual(catalog['pill.error'], catalog['pill.configured_elsewhere'], `${locale}: 需修复与指向他处必须文案不同`);
  }
});

test('主进程：zh-CN 与 en 目录对齐，状态标签与 Codex 注释随语言切换', () => {
  assert.deepEqual(Object.keys(CATALOG['zh-CN']).sort(), Object.keys(CATALOG.en).sort());
  for (const key of Object.keys(CATALOG['zh-CN'])) {
    assert.ok(String(CATALOG['zh-CN'][key]).trim().length > 0, `主进程中文词条为空：${key}`);
    assert.ok(String(CATALOG.en[key]).trim().length > 0, `主进程英文词条为空：${key}`);
  }
  assert.equal(normalizeLocale('zh-Hans-CN'), 'zh-CN');
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('fr'), 'zh-CN');
  assert.equal(stateLabels('zh-CN').connected, '已接入，可用');
  assert.equal(stateLabels('en').connected, 'Connected and usable');
  assert.equal(msg('en', 'warn.codex.inlineKey').includes('  '), false);

  const options = { apiKey: KEY, model: 'glm-5.3-flash', authMode: 'inline', apiBaseUrl: 'https://tokenspark.uno/v1' };
  const zhToml = buildCodexToml('', { ...options, locale: 'zh-CN' });
  const enToml = buildCodexToml('', { ...options, locale: 'en' });
  assert.match(zhToml, /# 本节由 Token Spark Connect 写入/);
  assert.match(enToml, /# Written by Token Spark Connect/);
  assert.equal(CJK.test(enToml.replace(/"[^"]*"/g, '""')), false, '英文配置里不应出现中文注释');
});

test('主进程：切换语言后状态标签、警告与 diff 同步，并持久影响写入内容', (t) => {
  const { manager, env } = fixture(t);
  write(claudePath(env), '{}\n');
  assert.equal(manager.scan().find((c) => c.id === 'claude-code').stateLabel, '已安装，未配置');

  assert.equal(manager.setLocale('en'), 'en');
  const scanned = manager.scan().find((c) => c.id === 'claude-code');
  assert.equal(scanned.stateLabel, 'Installed, not configured');

  const enPlan = manager.preview('claude-code', { apiKey: KEY, model: '' });
  assert.ok(enPlan.warnings.some((warning) => /plain text|0600/i.test(warning)), '英文警告应生效');
  assert.equal(enPlan.files[0].diff.includes('sk-test'), false, 'diff 必须脱敏');

  manager.setLocale('zh-CN');
  const zhPlan = manager.preview('claude-code', { apiKey: KEY, model: '' });
  assert.ok(zhPlan.warnings.some((warning) => /明文字段|钥匙串|0600/.test(warning)), '中文警告应生效');

  // Codex 的配置注释跟当前语言走
  write(codexPath(env), 'model = "gpt-5"\n');
  manager.setLocale('en');
  const codexPlan = manager.preview('codex', { apiKey: KEY, model: 'glm-5.3-flash' });
  assert.ok(codexPlan.files[0].diff.includes('# Written by Token Spark Connect'));
  manager.setLocale('zh-CN');
  const codexZh = manager.preview('codex', { apiKey: KEY, model: 'glm-5.3-flash' });
  assert.ok(codexZh.files[0].diff.includes('# 本节由 Token Spark Connect 写入'));
});