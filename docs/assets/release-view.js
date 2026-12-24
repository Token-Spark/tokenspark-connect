/* 视图层：首屏下载卡、线路标签、SHA-512 面板与全部版本列表（纯函数，不直接发请求） */
(function (global) {
  'use strict';

  var source = global.TSC.source;
  var mirrors = global.TSC.mirrors;

  var TARGETS = [
    { key: 'win-x64', label: 'Windows 64 位', short: 'Windows', platform: 'windows', arch: 'x64' },
    { key: 'mac-arm64', label: 'Mac（M 系列芯片）', short: 'macOS M 系列', platform: 'macos', arch: 'arm64' },
    { key: 'mac-x64', label: 'Mac（Intel 芯片）', short: 'macOS Intel', platform: 'macos', arch: 'x64' }
  ];

  function escapeHtml(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function pickDefaultTarget() {
    var ua = navigator.userAgent || '';
    var data = navigator.userAgentData;
    var platform = (data && data.platform) || navigator.platform || '';
    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
      if (navigator.maxTouchPoints > 1) return 'mac-arm64';
      return 'mac-arm64'; // Apple Silicon 占多数；Intel 用户一键切换
    }
    return 'win-x64';
  }

  function findAsset(release, targetKey) {
    var target = TARGETS.filter(function (t) { return t.key === targetKey; })[0] || TARGETS[0];
    var assets = (release && release.assets) || [];
    for (var i = 0; i < assets.length; i += 1) {
      var a = assets[i];
      if (a.platform === target.platform && (a.arch === target.arch || target.arch === 'x64' && a.arch === 'universal')) {
        return a;
      }
    }
    return null;
  }

  function b64ToHex(base64) {
    if (!base64) return '';
    try {
      var bin = atob(base64);
      var hex = '';
      for (var i = 0; i < bin.length; i += 1) {
        hex += bin.charCodeAt(i).toString(16).padStart(2, '0');
      }
      return hex;
    } catch (error) {
      return base64;
    }
  }

  function renderLineTabs(snapshot) {
    return mirrors.LINES.map(function (line) {
      var active = snapshot.activeId === line.id;
      var res = snapshot.results[line.id];
      var badge = '';
      if (res) badge = '<span class="line-speed">' + escapeHtml(mirrors.formatSpeed(res)) + '</span>';
      return '<button type="button" class="line-tab' + (active ? ' is-active' : '') + '" ' +
        'data-line="' + line.id + '" role="radio" aria-checked="' + active + '">' +
        '<span>' + escapeHtml(line.label) + '</span>' + badge +
      '</button>';
    }).join('');
  }

  function describeLine(snapshot) {
    var line = snapshot.line;
    var res = snapshot.results[line.id];
    if (snapshot.testing && (!res || !res.ok)) {
      return '正在测试各条线路，稍候会自动选择当前最快的一条…';
    }
    if (res && !res.ok) {
      return '这条线路当前连接较慢，建议点「国内加速」或「重新测速」换一条试试。';
    }
    if (line.id === 'direct') {
      return res && res.ttfb
        ? '当前使用 GitHub 官方直连（响应 ' + res.ttfb.toFixed(1) + ' 秒）。如果你开了代理，官方源最稳定。'
        : '当前使用 GitHub 官方直连，未经过第三方中转。';
    }
    var speedText = res && res.precise
      ? '实测下载速度 ' + mirrors.formatSpeed(res)
      : res && res.ttfb ? '已连通（响应 ' + res.ttfb.toFixed(1) + ' 秒）' : '';
    return '经「' + line.label + '」中转' + (speedText ? '，' + speedText : '') +
      '。文件与官方一致，可用下方 SHA-512 校验。';
  }

  function renderHeroCard(model) {
    var release = model.release;
    if (!release) {
      return '<div class="dl-loading">正在获取最新版本下载信息…</div>';
    }
    var target = TARGETS.filter(function (t) { return t.key === model.targetKey; })[0];
    var asset = findAsset(release, model.targetKey);
    var primary = '';
    if (asset) {
      var url = mirrors.buildUrl(model.lineId, asset.downloadUrl);
      primary = '<a class="btn-download" href="' + escapeHtml(url) + '" id="primary-download">' +
        '<span class="dl-text">下载 ' + escapeHtml(target.short) + ' 版' +
          '<small>' + escapeHtml(source.formatBytes(asset.size)) + ' · ' + escapeHtml(release.tag) + '</small>' +
        '</span>' +
        '<span class="dl-arrow" aria-hidden="true">↓</span>' +
      '</a>';
    } else {
      primary = '<div class="dl-loading">该系统安装包暂未发布，请查看下方全部下载。</div>';
    }

    var tabs = TARGETS.map(function (t) {
      var selected = t.key === model.targetKey;
      var enabled = Boolean(findAsset(release, t.key));
      return '<button type="button" class="target-tab' + (selected ? ' is-active' : '') + '" ' +
        'data-target="' + t.key + '" aria-pressed="' + selected + '"' + (enabled ? '' : ' disabled') + '>' +
        escapeHtml(t.label) + '</button>';
    }).join('');

    return primary +
      '<div class="target-tabs" role="group" aria-label="选择操作系统">' + tabs + '</div>';
  }

  function renderHashPanel(asset) {
    if (!asset || !asset.sha512) {
      return '<p class="hash-empty">该安装包暂未提供 SHA-512 校验值。</p>';
    }
    var hex = b64ToHex(asset.sha512);
    var file = asset.name;
    var psCmd = '(Get-FileHash -Algorithm SHA512 "' + file + '").Hash';
    return '<div class="hash-box">' +
      '<div class="hash-title">SHA-512 校验值（十六进制，点击复制）' +
        '<button type="button" class="link-btn" data-copy="' + escapeHtml(hex) + '">复制</button></div>' +
      '<code class="hash-value">' + escapeHtml(hex) + '</code>' +
      '<div class="hash-tip">在文件所在目录运行可核对：<br><code>' + escapeHtml(psCmd) + '</code>' +
        '<button type="button" class="link-btn" data-copy="' + escapeHtml(psCmd) + '">复制命令</button></div>' +
      '<p class="hash-note">macOS 在终端执行 <code>shasum -a 512 "' + escapeHtml(file) + '"</code> 对比即可。</p>' +
    '</div>';
  }

  function renderVersionList(releases, lineId) {
    if (!releases.length) return '<p class="sub">暂未找到可用安装包。</p>';
    return releases.map(function (release, index) {
      var assets = (release.assets || []).filter(function (a) {
        return ['win-x64', 'mac-arm64', 'mac-x64'].some(function (k) { return findAsset(release, k) === a; });
      });
      var rows = assets.map(function (asset) {
        var url = mirrors.buildUrl(lineId, asset.downloadUrl);
        var label = asset.platform === 'windows' ? 'Windows 64 位'
          : asset.arch === 'arm64' ? 'Mac（M 系列芯片）' : 'Mac（Intel 芯片）';
        return '<div class="version-row">' +
          '<div class="vr-main">' +
            '<strong>' + escapeHtml(label) + '</strong>' +
            '<span>' + escapeHtml(asset.name) + ' · ' + escapeHtml(source.formatBytes(asset.size)) + '</span>' +
          '</div>' +
          '<div class="vr-actions">' +
            (asset.sha512 ? '<button type="button" class="link-btn" data-tool="copy-sha" data-sha="' + escapeHtml(asset.sha512) + '">SHA-512</button>' : '') +
            '<a class="btn-small" href="' + escapeHtml(url) + '" download>下载</a>' +
          '</div>' +
        '</div>';
      }).join('');
      return '<div class="version-group' + (index === 0 ? ' is-latest' : '') + '">' +
        '<div class="version-head">' +
          '<span class="version-tag">' + escapeHtml(release.tag) + (index === 0 ? '<em>最新</em>' : '') + '</span>' +
          '<span class="version-date">' + escapeHtml(source.formatDate(release.publishedAt)) + '</span>' +
        '</div>' + rows +
      '</div>';
    }).join('');
  }

  global.TSC = global.TSC || {};
  global.TSC.view = {
    TARGETS: TARGETS,
    escapeHtml: escapeHtml,
    pickDefaultTarget: pickDefaultTarget,
    findAsset: findAsset,
    b64ToHex: b64ToHex,
    renderLineTabs: renderLineTabs,
    describeLine: describeLine,
    renderHeroCard: renderHeroCard,
    renderHashPanel: renderHashPanel,
    renderVersionList: renderVersionList
  };
})(window);
