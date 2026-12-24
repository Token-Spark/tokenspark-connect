/* 页面编排：连接数据层与视图层，处理交互。 */
(function (global) {
  'use strict';

  var source = global.TSC.source;
  var view = global.TSC.view;
  var root = document.getElementById('release-root');
  var note = document.getElementById('release-source-note');
  var dialog = document.getElementById('token-dialog');
  var tokenInput = document.getElementById('token-input');
  var state = {
    platform: source.detectPlatform(),
    manifest: null,
    source: '',
    hasToken: Boolean(source.getToken()),
    needsToken: false,
    empty: false
  };

  function describeLoad(hasToken) {
    if (note) note.textContent = hasToken
      ? '正在使用 GitHub Token 读取 Releases…'
      : '正在从 GitHub Releases 获取最新版本…';
  }

  function describeResult(result) {
    if (result.source === 'github') return '自动同步自 GitHub Releases，选择操作系统即可下载。';
    if (result.empty) return 'GitHub Releases 暂未发布可用安装包，已展示本地打包清单；发布 Release 后将自动同步实时版本。';
    if (result.needsToken) return 'GitHub Releases 需要授权访问，已展示本地打包清单；可配置只读 Token 获取实时 Release。';
    return 'GitHub Releases 暂不可用，已展示本地打包清单。';
  }

  function renderFromState() {
    view.render(root, {
      manifest: state.manifest,
      source: state.source,
      platform: state.platform,
      hasToken: state.hasToken,
      needsToken: state.needsToken,
      empty: state.empty
    });
  }

  function load() {
    describeLoad(state.hasToken);
    return source.loadReleases().then(function (result) {
      state.manifest = result.manifest;
      state.source = result.source;
      state.hasToken = Boolean(source.getToken());
      state.needsToken = Boolean(result.needsToken);
      state.empty = Boolean(result.empty);
      if (note) note.textContent = describeResult(result);
      renderFromState();
    }).catch(function (error) {
      if (note) note.textContent = '加载失败：' + error.message;
      root.innerHTML = '<div class="release-latest"><p>' + error.message +
        ' <a href="https://github.com/' + source.REPO + '/releases" target="_blank" rel="noopener noreferrer">前往 GitHub Releases</a></p></div>';
    });
  }

  function handleShaClick(button) {
    var item = button.closest('.asset-item');
    if (!item) return;
    var valueEl = item.querySelector('.sha-value');
    if (!valueEl) return;
    valueEl.hidden = false;
    view.copyText(valueEl.textContent).then(function () {
      button.textContent = '已复制 ✓';
      setTimeout(function () { button.textContent = 'SHA-512'; }, 2000);
    }).catch(function () {
      button.textContent = '请手动复制';
    });
  }

  root.addEventListener('click', function (event) {
    var button = event.target.closest('button');
    if (!button) return;
    var platform = button.getAttribute('data-platform');
    if (platform) {
      state.platform = platform;
      renderFromState();
      return;
    }
    var action = button.getAttribute('data-action');
    if (action === 'sha') handleShaClick(button);
    else if (action === 'refresh') load();
    else if (action === 'token') {
      tokenInput.value = source.getToken();
      dialog.showModal();
    }
  });

  document.getElementById('token-form').addEventListener('submit', function (event) {
    event.preventDefault();
    source.setToken(tokenInput.value.trim());
    dialog.close();
    load();
  });

  document.getElementById('token-clear').addEventListener('click', function () {
    source.setToken('');
    tokenInput.value = '';
    dialog.close();
    load();
  });

  load();
})(window);
