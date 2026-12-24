/* Release 数据层：只负责获取与规范化，不操作 DOM。 */
(function (global) {
  'use strict';

  var REPO = 'Token-Spark/tokenspark-connect';
  var FALLBACK_URL = 'assets/releases.json';
  var TOKEN_KEY = 'tsc-github-token';
  var CACHE_KEY = 'tsc-releases-cache';
  var CACHE_TTL = 10 * 60 * 1000;

  function detectPlatform() {
    var ua = (global.navigator && global.navigator.userAgent) || '';
    if (/Windows/i.test(ua)) return 'windows';
    if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
    return 'linux';
  }

  function classifyAsset(name) {
    var lower = name.toLowerCase();
    if (/\.blockmap$|\.yml$|\.json$/.test(lower)) return null;
    var platform = /win|\.exe$/.test(lower) ? 'windows'
      : /mac|darwin|\.dmg$/.test(lower) ? 'macos' : null;
    if (!platform) return null;
    var arch = /arm64|aarch64/.test(lower) ? 'arm64'
      : /x64|x86_64/.test(lower) ? 'x64' : 'universal';
    return { platform: platform, arch: arch, kind: /\.exe$/.test(lower) ? 'installer' : 'archive' };
  }

  function normalizeGithubRelease(item) {
    var assets = (item.assets || []).map(function (asset) {
      var kind = classifyAsset(asset.name);
      if (!kind) return null;
      return {
        name: asset.name,
        platform: kind.platform,
        arch: kind.arch,
        kind: kind.kind,
        size: asset.size || 0,
        sha512: '',
        downloadCount: asset.download_count || 0,
        downloadUrl: asset.browser_download_url
      };
    }).filter(Boolean);
    return {
      tag: item.tag_name,
      name: item.name || item.tag_name,
      version: (item.tag_name || '').replace(/^v/i, ''),
      publishedAt: item.published_at,
      prerelease: Boolean(item.prerelease),
      notes: item.body || '',
      url: item.html_url,
      assets: assets
    };
  }

  function getToken() {
    try { return global.sessionStorage.getItem(TOKEN_KEY) || ''; } catch (error) { return ''; }
  }

  function setToken(token) {
    try {
      if (token) global.sessionStorage.setItem(TOKEN_KEY, token);
      else global.sessionStorage.removeItem(TOKEN_KEY);
    } catch (error) { /* 隐私模式下忽略存储失败 */ }
  }

  function readCache() {
    try {
      var raw = global.sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (Date.now() - entry.savedAt > CACHE_TTL) return null;
      return entry.manifest;
    } catch (error) { return null; }
  }

  function writeCache(manifest) {
    try {
      global.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), manifest: manifest }));
    } catch (error) { /* 忽略配额或隐私模式错误 */ }
  }

  function fetchJson(url, options) {
    var headers = Object.assign({ Accept: 'application/vnd.github+json' }, options.headers || {});
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, options.timeoutMs || 10000);
    return fetch(url, { headers: headers, signal: controller.signal })
      .finally(function () { clearTimeout(timer); })
      .then(function (response) {
        if (!response.ok) {
          var error = new Error('HTTP ' + response.status);
          error.status = response.status;
          throw error;
        }
        return response.json();
      });
  }

  function fetchGithubReleases(options) {
    var repo = options.repo || REPO;
    var headers = options.token ? { Authorization: 'Bearer ' + options.token } : {};
    return fetchJson('https://api.github.com/repos/' + repo + '/releases?per_page=50', {
      headers: headers,
      timeoutMs: options.timeoutMs
    }).then(function (data) {
      if (!Array.isArray(data)) throw new Error('响应不是数组');
      var manifest = {
        schemaVersion: 1,
        repository: repo,
        source: 'github',
        generatedAt: new Date().toISOString(),
        releases: data
          .filter(function (item) { return !item.draft; })
          .map(normalizeGithubRelease)
          .filter(function (item) { return item.assets.length > 0; })
      };
      if (manifest.releases.length === 0) {
        var emptyError = new Error('GitHub Releases 暂无已发布版本');
        emptyError.code = 'empty';
        throw emptyError;
      }
      return manifest;
    });
  }

  function fetchFallbackManifest(options) {
    return fetchJson(options.url || FALLBACK_URL, { timeoutMs: options.timeoutMs || 6000 });
  }

  function loadReleases(options) {
    var opts = options || {};
    var token = opts.token !== undefined ? opts.token : getToken();
    var cached = token ? null : readCache();
    var githubPromise = cached
      ? Promise.resolve(cached)
      : fetchGithubReleases({ repo: opts.repo || REPO, token: token, timeoutMs: opts.timeoutMs });

    return githubPromise.then(function (manifest) {
      writeCache(manifest);
      return { manifest: manifest, source: 'github', error: null, needsToken: false, empty: false };
    }).catch(function (githubError) {
      return fetchFallbackManifest({ url: opts.fallbackUrl, timeoutMs: 6000 }).then(function (manifest) {
        return {
          manifest: manifest,
          source: 'fallback',
          error: githubError,
          needsToken: githubError.status === 404 || githubError.status === 403,
          empty: githubError.code === 'empty'
        };
      }).catch(function (fallbackError) {
        throw new Error('无法加载 Release 列表：GitHub API 返回 ' + githubError.message +
          '，本地清单读取失败（' + fallbackError.message + '）。请检查网络或稍后重试。');
      });
    });
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 0) return '大小未知';
    var units = ['B', 'KB', 'MB', 'GB'];
    var index = 0;
    var value = bytes;
    while (value >= 1024 && index < units.length - 1) {
      value /= 1024;
      index += 1;
    }
    return value.toFixed(index === 0 ? 0 : 1) + ' ' + units[index];
  }

  function formatDate(iso) {
    if (!iso) return '发布日期未知';
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '发布日期未知';
    return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
  }

  global.TSC = global.TSC || {};
  global.TSC.source = {
    REPO: REPO,
    TOKEN_KEY: TOKEN_KEY,
    detectPlatform: detectPlatform,
    getToken: getToken,
    setToken: setToken,
    loadReleases: loadReleases,
    fetchGithubReleases: fetchGithubReleases,
    fetchFallbackManifest: fetchFallbackManifest,
    formatBytes: formatBytes,
    formatDate: formatDate
  };
})(window);
