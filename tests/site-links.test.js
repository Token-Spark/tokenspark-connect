const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  SITE_ORIGIN, SITE_TARGETS, siteTargets, buildSiteUrl, isOfficialUrl
} = require('../core/site-links');

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');

test('站点跳转：每个 target 生成官方 HTTPS 链接，路径、语言与 UTM 参数齐全', () => {
  const expected = {
    home: '/',
    keys: '/dashboard/keys',
    console: '/dashboard',
    billing: '/dashboard/billing',
    pricing: '/pricing',
    docs: '/docs'
  };
  assert.deepEqual(siteTargets().sort(), Object.keys(expected).sort());
  for (const [target, route] of Object.entries(expected)) {
    const url = new URL(buildSiteUrl(target, { locale: 'zh-CN', source: 'key-panel' }));
    assert.equal(SITE_ORIGIN, 'https://tokenspark.uno');
    assert.equal(url.origin, SITE_ORIGIN);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.pathname, route);
    assert.equal(url.searchParams.get('lang'), 'zh-CN');
    assert.equal(url.searchParams.get('utm_source'), 'tokenspark-connect');
    assert.equal(url.searchParams.get('utm_medium'), 'desktop_app');
    assert.equal(url.searchParams.get('utm_campaign'), `connect_${target}`);
    assert.equal(url.searchParams.get('utm_content'), 'key-panel');
    assert.equal(isOfficialUrl(url.toString()), true);
  }
  const en = new URL(buildSiteUrl('keys', { locale: 'en' }));
  assert.equal(en.searchParams.get('lang'), 'en');
  assert.equal(en.searchParams.has('utm_content'), false);
});

test('站点跳转：未知 target 一律拒绝，原型链键不能被当成入口', () => {
  for (const bad of ['', 'admin', 'external', '__proto__', 'constructor', 'toString', null, undefined, 42]) {
    assert.throws(() => buildSiteUrl(bad), /UNKNOWN_SITE_TARGET/);
  }
  for (const key of Object.keys(SITE_TARGETS)) {
    assert.equal(typeof SITE_TARGETS[key].path, 'string');
    assert.ok(SITE_TARGETS[key].path.startsWith('/'));
  }
});

test('站点跳转：source 只接受小写标识，非法值不写进链接也不污染 utm 来源', () => {
  for (const bad of ['x&utm_source=evil', 'UPPER', 'a b', '../etc', 'a'.repeat(41), null, undefined, 7]) {
    const url = new URL(buildSiteUrl('console', { source: bad }));
    assert.equal(url.searchParams.get('utm_source'), 'tokenspark-connect');
    assert.equal(url.searchParams.has('utm_content'), false);
  }
  const ok = new URL(buildSiteUrl('billing', { source: 'key-connected' }));
  assert.equal(ok.searchParams.get('utm_content'), 'key-connected');
});

test('站点跳转：官方白名单只接受 HTTPS 的 tokenspark.uno 及其 www', () => {
  assert.equal(isOfficialUrl('https://tokenspark.uno/dashboard'), true);
  assert.equal(isOfficialUrl('https://www.tokenspark.uno/docs'), true);
  assert.equal(isOfficialUrl('http://tokenspark.uno/'), false);
  assert.equal(isOfficialUrl('https://tokenspark.uno.evil.example/'), false);
  assert.equal(isOfficialUrl('https://evil.example/?next=https://tokenspark.uno'), false);
  assert.equal(isOfficialUrl('https://tokenspark.uno@evil.example/'), false);
  assert.equal(isOfficialUrl('javascript:alert(1)'), false);
  assert.equal(isOfficialUrl('not a url'), false);
});

test('界面入口：HTML 里的 data-site-target 都在跳转表内，首屏只保留控制台 Key 页，其余覆盖充值、文档、控制台', () => {
  const html = fs.readFileSync(path.join(RENDERER_DIR, 'index.html'), 'utf8');
  const targets = [...html.matchAll(/data-site-target="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(targets.length >= 5, '至少保留各关键入口按钮');
  for (const target of targets) assert.ok(target in SITE_TARGETS, `HTML 引用了未知跳转目标：${target}`);
  for (const required of ['keys', 'console', 'billing', 'docs']) {
    assert.ok(targets.includes(required), `HTML 缺少入口：${required}`);
  }
  assert.equal(targets.includes('register'), false, '首屏不再提供注册入口');
  const keyPanel = html.match(/<div class="key-site-links">([\s\S]*?)<\/div>/);
  assert.ok(keyPanel, '缺少 Key 输入区的站点入口容器');
  assert.deepEqual([...keyPanel[1].matchAll(/data-site-target="([^"]+)"/g)].map((m) => m[1]), ['keys']);
  assert.equal(keyPanel[1].includes('site.register'), false);
  assert.deepEqual(targets.slice().sort(), ['billing', 'console', 'console', 'docs', 'keys']);
});
