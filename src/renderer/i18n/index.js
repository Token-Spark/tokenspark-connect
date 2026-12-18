'use strict';
/**
 * 渲染层 i18n 运行时。
 * 用法：TSi18n.t(key, vars)、TSi18n.apply(root)、TSi18n.setLocale(code)、TSi18n.onChange(fn)。
 * 新增语言只需在 i18n/ 下加一份词条文件并登记 SUPPORTED，组件内不写死任何句子。
 */
(function () {
  const SUPPORTED = ['zh-CN', 'en'];
  const FALLBACK = 'zh-CN';
  const catalogs = window.TS_LOCALES || {};
  let locale = FALLBACK;
  const listeners = [];
  let localeSwitched = false;

  function normalize(value) {
    if (typeof value !== 'string') return FALLBACK;
    const lower = value.toLowerCase();
    if (lower === 'en' || lower.startsWith('en-')) return 'en';
    if (lower === 'zh' || lower.startsWith('zh-')) return 'zh-CN';
    return SUPPORTED.includes(value) ? value : FALLBACK;
  }

  function has(key, code) {
    const table = catalogs[code || locale] || {};
    return Object.prototype.hasOwnProperty.call(table, key);
  }

  function t(key, vars) {
    const table = catalogs[locale] || {};
    const template = has(key) ? table[key] : (catalogs[FALLBACK] || {})[key];
    if (template === undefined) return key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined ? String(vars[name]) : match));
  }

  function number(value) {
    try { return new Intl.NumberFormat(locale).format(value); } catch { return String(value); }
  }

  function applyNode(node) {
    if (!(node instanceof Element)) return;
    const nodes = [node, ...node.querySelectorAll('[data-i18n],[data-i18n-placeholder],[data-i18n-title],[data-i18n-aria]')];
    for (const target of nodes) {
      const key = target.getAttribute('data-i18n');
      if (key) target.textContent = t(key);
      const placeholder = target.getAttribute('data-i18n-placeholder');
      if (placeholder) target.setAttribute('placeholder', t(placeholder));
      const title = target.getAttribute('data-i18n-title');
      if (title) target.setAttribute('title', t(title));
      const aria = target.getAttribute('data-i18n-aria');
      if (aria) target.setAttribute('aria-label', t(aria));
    }
  }

  function apply(root) {
    const scope = root || document;
    if (scope instanceof Element && scope.hasAttribute && scope.hasAttribute('data-i18n')) applyNode(scope.parentElement || scope);
    else if (scope instanceof Element) applyNode(scope);
    else applyNode(document.body);
    if (document.documentElement) document.documentElement.lang = locale;
    if (document.body && document.body.dataset) document.body.dataset.locale = locale;
    document.title = t('app.title');
    const options = document.querySelectorAll('[data-locale]');
    for (const option of options) option.classList.toggle('active', option.getAttribute('data-locale') === locale);
  }

  function setLocale(code, options = {}) {
    const next = normalize(code);
    locale = next;
    apply();
    for (const listener of listeners) {
      try { listener(locale, options); } catch { /* 单个监听器失败不应阻断界面切换。 */ }
    }
    return locale;
  }

  function onChange(fn) {
    if (typeof fn === 'function') listeners.push(fn);
    return () => {
      const index = listeners.indexOf(fn);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  window.TSi18n = {
    SUPPORTED, FALLBACK, normalize, t, number, apply, setLocale,
    get locale() { return locale; },
    set locale(code) { setLocale(code); },
    has,
    onChange,
    markLocaleSwitch(code) { localeSwitched = SUPPORTED.includes(code); return localeSwitched; },
    get localeSwitched() { return localeSwitched; }
  };
})();