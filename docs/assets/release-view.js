/* Release 视图层：只负责把规范化的数据渲染成 DOM，不发起请求。 */
(function (global) {
  'use strict';

  var source = global.TSC.source;
  var PLATFORM_LABELS = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
  var ARCH_LABELS = { x64: 'x64 / Intel', arm64: 'Apple Silicon', universal: '通用' };

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    return /^https:\/\//i.test(url || '') ? url : '';
  }

  function renderAsset(asset, pending) {
    var size = source.formatBytes(asset.size);
    var arch = ARCH_LABELS[asset.arch] || asset.arch;
    var meta = [size, arch, asset.kind === 'installer' ? 'NSIS 安装包' : 'zip 压缩包'];
    if (asset.downloadCount > 0) meta.push('下载 ' + asset.downloadCount + ' 次');
    var href = safeUrl(asset.downloadUrl);
    var shaBlock = asset.sha512
      ? '<div class="sha-value" hidden>' + escapeHtml('sha512-' + asset.sha512) + '</div>'
      : '';
    var shaToggle = asset.sha512
      ? '<button type="button" class="sha-toggle" data-action="sha">SHA-512</button>'
      : '';
    var action = pending
      ? '<span class="badge badge-warn">待发布到 GitHub Releases</span>'
      : href
        ? '<a class="btn btn-primary btn-sm" href="' + escapeHtml(href) + '" download>下载</a>'
        : '<span class="badge badge-warn">下载地址不可用</span>';
    return '<div class="asset-item">' +
      '<div class="asset-main">' +
        '<div class="asset-name">' + escapeHtml(asset.name) + '</div>' +
        '<div class="asset-sub">' + meta.map(escapeHtml).join('<span>·</span>') + '</div>' +
        shaBlock +
      '</div>' +
      '<div class="asset-actions">' + shaToggle + action + '</div>' +
    '</div>';
  }

  function renderLatest(release, platform, pending) {
    var assets = release.assets.slice();
    var platforms = ['windows', 'macos'].filter(function (name) {
      return assets.some(function (asset) { return asset.platform === name; });
    });
    if (platforms.length === 0) platforms = ['all'];
    var active = platforms.indexOf(platform) >= 0 ? platform : platforms[0];
    var visible = active === 'all' ? assets : assets.filter(function (asset) {
      return asset.platform === active;
    });
    var tabs = platforms.length > 1
      ? '<div class="release-platform-tabs" role="tablist" aria-label="选择操作系统">' +
        platforms.map(function (name) {
          var selected = name === active;
          return '<button type="button" class="platform-tab" role="tab" data-platform="' + name +
            '" aria-selected="' + selected + '">' + (PLATFORM_LABELS[name] || name) + '</button>';
        }).join('') + '</div>'
      : '';

    var notes = release.notes && release.notes.trim()
      ? '<div class="release-notes"><h4>更新日志</h4>' + escapeHtml(release.notes.trim()) + '</div>'
      : '';

    return '<div class="release-latest">' +
      '<div class="release-title-row">' +
        '<span class="release-tag">最新版本 ' + escapeHtml(release.name || release.tag) + '</span>' +
        (release.prerelease ? '<span class="badge badge-warn">预发布</span>'
                            : '<span class="badge">稳定版</span>') +
        '<span class="release-meta">' + escapeHtml(source.formatDate(release.publishedAt)) + '</span>' +
      '</div>' +
      tabs +
      '<div class="asset-list" role="tabpanel">' +
        visible.map(function (asset) { return renderAsset(asset, pending); }).join('') +
      '</div>' +
      notes +
    '</div>';
  }

  function renderHistory(releases, pending) {
    if (releases.length <= 1) return '';
    var rows = releases.slice(1).map(function (release) {
      var links = pending
        ? ''
        : release.assets.map(function (asset) {
            var href = safeUrl(asset.downloadUrl);
            return href
              ? '<a href="' + escapeHtml(href) + '" download>' + escapeHtml(PLATFORM_LABELS[asset.platform] || asset.platform) +
                ' ' + escapeHtml(asset.arch) + '</a>'
              : '';
          }).join('');
      return '<div class="history-row"><strong>' + escapeHtml(release.tag) + '</strong>' +
        '<span>' + escapeHtml(source.formatDate(release.publishedAt)) + '</span>' +
        '<div class="history-links">' + links +
          '<a href="' + escapeHtml(safeUrl(release.url)) + '" target="_blank" rel="noopener noreferrer">说明</a>' +
        '</div></div>';
    }).join('');
    return '<details class="release-history"><summary>历史版本（' + (releases.length - 1) + '）</summary>' + rows + '</details>';
  }

  function renderStatus(data) {
    var sourceText = data.source === 'github'
      ? '数据来源：GitHub Releases API（实时）'
      : data.empty
        ? '数据来源：本地打包清单（GitHub Releases 暂无可用版本）'
        : data.needsToken
          ? '数据来源：本地打包清单（GitHub Releases 需要授权访问，可配置只读 Token）'
          : '数据来源：本地打包清单（GitHub Releases 暂不可用）';
    var tokenButton = data.needsToken
      ? '<button type="button" data-action="token">' + (data.hasToken ? '更新 Token' : '配置只读 Token') + '</button>'
      : '';
    return '<div class="release-status">' +
      '<span>' + sourceText + '</span>' +
      '<button type="button" data-action="refresh">刷新</button>' +
      tokenButton +
      '<a href="https://github.com/' + source.REPO + '/releases" target="_blank" rel="noopener noreferrer">在 GitHub 查看全部</a>' +
    '</div>';
  }

  function render(root, data) {
    var releases = (data.manifest && data.manifest.releases) || [];
    if (releases.length === 0) {
      root.innerHTML = '<div class="release-latest"><p>暂无可下载的安装包，请稍后刷新或前往 GitHub Releases 查看。</p></div>';
      return;
    }
    var pending = data.source === 'fallback' && Boolean(data.empty);
    root.innerHTML = renderLatest(releases[0], data.platform, pending) +
      renderHistory(releases, pending) +
      renderStatus(data);
  }

  function copyText(text) {
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      return global.navigator.clipboard.writeText(text);
    }
    return Promise.reject(new Error('当前浏览器不支持剪贴板 API'));
  }

  global.TSC = global.TSC || {};
  global.TSC.view = { render: render, copyText: copyText };
})(window);
