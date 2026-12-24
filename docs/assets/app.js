/* 页面编排：连接数据层与视图层，处理交互。 */
(function (global) {
  'use strict';

  var source = global.TSC.source;
  var view = global.TSC.view;
  var root = document.getElementById('release-root');
  var note = document.getElementById('release-source-note');
  var dialog = document.getElementById('token-dialog');
  var tokenInput = document.getElementById('token-input');
  var state = { platform: source.detectPlatform(), manifest: null, source: '', hasToken: Boolean(source.getToken()) };

  function describeLoad(hasToken) {
    if (note) note.textContent = hasToken
      ? '正在使用 GitHub Token 读取私有仓库 Releases…'
      : '正在从 GitHub Releases 获取最新版本…';
  }

  function load() {
    describeLoad(state.hasToken);
    return source.loadReleases().then(function (result) {
      state.manifest = result.manifest;
      state.source = result.source;
      state.hasToken = Boolean(source.getToken());
      if (note) {
        note.textContent = result.source === 'github'
          ? '自动同步自 GitHub Releases，选择操作系统即可下载。'
          : 'GitHub Releases 当前不可公开访问，已展示本地打包清单；可配置只读 Token 获取实时 Release。';
      }
      view.render(root, {
        manifest: result.manifest,
        source: result.source,
        platform: state.platform,
        hasToken: state.hasToken
      });
    }).catch(function (error) {
      if (note) note.textContent = '加载失败：' + error.message;
      root.innerHTML = '<div class="release-latest"><p>' + error.message +
        ' <a href="https://github.com/' + source.REPO + '/releases" target="_blank" rel="noopener noreferrer">前往 GitHub Releases</a></p></div>';
    });
  }

  function handlePlatformClick(button) {
    state.platform = button.getAttribute('data-platform');
    view.render(root, {
      manifest: state.manifest,
      source: state.source,
      platform: state.platform,
      hasToken: state.hasToken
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
    var action = button.getAttribute('data-action');
    if (button.getAttribute('data-platform')) handlePlatformClick(button);
    else if (action === 'sha') handleShaClick(button);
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
