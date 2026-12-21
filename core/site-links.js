'use strict';

// TokenSpark 官网（中转站）跳转表：渲染层只传 target 名字，不传任意 URL。
// 站点路径与导航口径一致；所有链接统一带 lang 与 utm_*，便于站点侧归因来自桌面端的获取 Key/充值转化。
const SITE_ORIGIN = 'https://tokenspark.uno';
const OFFICIAL_HOSTS = Object.freeze(['tokenspark.uno', 'www.tokenspark.uno']);
const UTM_SOURCE = 'tokenspark-connect';
const UTM_MEDIUM = 'desktop_app';
const SOURCE_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

const SITE_TARGETS = Object.freeze({
  home: Object.freeze({ path: '/' }),
  keys: Object.freeze({ path: '/dashboard/keys' }),
  console: Object.freeze({ path: '/dashboard' }),
  billing: Object.freeze({ path: '/dashboard/billing' }),
  pricing: Object.freeze({ path: '/pricing' }),
  docs: Object.freeze({ path: '/docs' })
});

function siteTargets() {
  return Object.keys(SITE_TARGETS);
}

function buildSiteUrl(target, options = {}) {
  const entry = Object.prototype.hasOwnProperty.call(SITE_TARGETS, target) ? SITE_TARGETS[target] : null;
  if (!entry) {
    throw new Error(`UNKNOWN_SITE_TARGET::unsupported target "${String(target).slice(0, 40)}"`);
  }
  const url = new URL(entry.path, SITE_ORIGIN);
  url.searchParams.set('lang', options.locale === 'en' ? 'en' : 'zh-CN');
  url.searchParams.set('utm_source', UTM_SOURCE);
  url.searchParams.set('utm_medium', UTM_MEDIUM);
  url.searchParams.set('utm_campaign', `connect_${target}`);
  const source = typeof options.source === 'string' ? options.source : '';
  if (SOURCE_PATTERN.test(source)) url.searchParams.set('utm_content', source);
  return url.toString();
}

function isOfficialUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && OFFICIAL_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

module.exports = {
  SITE_ORIGIN, OFFICIAL_HOSTS, UTM_SOURCE, UTM_MEDIUM,
  SITE_TARGETS, siteTargets, buildSiteUrl, isOfficialUrl
};
