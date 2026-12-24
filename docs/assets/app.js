/* 页面编排：加载 Release 数据、驱动测速与线路切换、下载与辅助工具交互 */
(function () {
  'use strict';

  var source = window.TSC.source;
  var view = window.TSC.view;
  var mirrors = window.TSC.mirrors;

  var state = {
    releases: [],
    targetKey: view.pickDefaultTarget(),
    sourceNote: ''
  };

  var els = {
    version: document.getElementById('hero-version'),
    heroCard: document.getElementById('hero-card'),
    lineTabs: document.getElementById('line-tabs'),
    lineNote: document.getElementById('line-note'),
    lineRefresh: document.getElementById('line-refresh'),
    hashPanel: document.getElementById('hash-panel'),
    versionList: document.getElementById('version-list'),
    sourceNote: document.getElementById('dl-source-note'),
    toast: document.getElementById('toast')
  };

  var toastTimer = null;
  function toast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('is-show'); }, 2400);
  }

  function copyText(text, okMessage) {
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); toast(okMessage); } catch (error) { toast('复制失败，请手动复制'); }
      document.body.removeChild(area);
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast(okMessage); }, fallback);
    } else {
      fallback();
    }
  }

  function latestRelease() {
    return state.releases[0] || null;
  }

  function currentAsset() {
    return view.findAsset(latestRelease(), state.targetKey);
  }

  function currentUrl() {
    var asset = currentAsset();
    if (!asset) return '';
    var lineId = mirrors.getSnapshot().activeId;
    return mirrors.buildUrl(lineId, asset.downloadUrl);
  }

  function renderHero() {
    els.heroCard.innerHTML = view.renderHeroCard({
      release: latestRelease(),
      targetKey: state.targetKey,
      lineId: mirrors.getSnapshot().activeId
    });
    if (els.hashPanel && !els.hashPanel.hidden) {
      els.hashPanel.innerHTML = view.renderHashPanel(currentAsset());
    }
  }

  function renderLines() {
    var snap = mirrors.getSnapshot();
    els.lineTabs.innerHTML = view.renderLineTabs(snap);
    els.lineNote.textContent = view.describeLine(snap);
    if (els.lineRefresh) {
      els.lineRefresh.disabled = snap.testing;
      els.lineRefresh.textContent = snap.testing ? '测速中…' : '重新测速';
    }
  }

  function renderVersions() {
    els.versionList.innerHTML = view.renderVersionList(state.releases, mirrors.getSnapshot().activeId);
  }

  function renderAll() {
    renderHero();
    renderLines();
    renderVersions();
  }

  function initAgentRotator() {
    var wordEl = document.getElementById('agent-word');
    if (!wordEl) return;
    var box = wordEl.parentNode;
    var chips = document.querySelectorAll('.agent-chip');
    var words = ['WorkBuddy', 'ChatGPT', 'Claude Code', 'Codex'];
    var index = 0;
    var timer = null;
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function syncChips() {
      for (var i = 0; i < chips.length; i += 1) {
        var on = Number(chips[i].getAttribute('data-agent-index')) === index;
        chips[i].classList.toggle('is-current', on);
        chips[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }

    function measure(text) {
      var probe = document.createElement('span');
      probe.className = 'agent-word-probe';
      probe.textContent = text;
      box.appendChild(probe);
      var width = probe.getBoundingClientRect().width;
      box.removeChild(probe);
      return Math.ceil(width) + 2;
    }

    function apply(next, animate) {
      index = ((next % words.length) + words.length) % words.length;
      var text = words[index];
      syncChips();
      if (!animate || reduced) {
        wordEl.textContent = text;
        box.style.width = measure(text) + 'px';
        return;
      }
      wordEl.classList.add('is-out');
      setTimeout(function () {
        wordEl.textContent = text;
        box.style.width = measure(text) + 'px';
        wordEl.classList.remove('is-out');
        wordEl.classList.add('is-pre');
        void wordEl.offsetWidth;
        wordEl.classList.remove('is-pre');
      }, 180);
    }

    function schedule() {
      clearInterval(timer);
      timer = setInterval(function () {
        if (!document.hidden) apply(index + 1, true);
      }, 2600);
    }

    for (var i = 0; i < chips.length; i += 1) {
      chips[i].addEventListener('click', function (event) {
        apply(Number(event.currentTarget.getAttribute('data-agent-index')), true);
        schedule();
      });
    }

    box.style.width = measure(words[0]) + 'px';
    syncChips();
    schedule();
  }

  function buildAria2Command() {
    var asset = currentAsset();
    if (!asset) return '';
    var lineId = mirrors.getSnapshot().activeId;
    var urls = [mirrors.buildUrl(lineId, asset.downloadUrl)];
    // 多镜像同时分片下载，速度叠加（各源文件内容一致）
    mirrors.LINES.forEach(function (line) {
      if (line.id === lineId || line.id === 'direct') return;
      urls.push(mirrors.buildUrl(line.id, asset.downloadUrl));
    });
    return 'aria2c -x16 -s16 -k1M --file-allocation=none --max-tries=0 --retry-wait=3 -o "' +
      asset.name + '" ' + urls.map(function (u) { return '"' + u + '"'; }).join(' ');
  }

  function bindEvents() {
    mirrors.onChange(function () {
      renderHero();
      renderLines();
      renderVersions();
    });

    els.lineTabs.addEventListener('click', function (event) {
      var btn = event.target.closest('[data-line]');
      if (!btn) return;
      mirrors.select(btn.getAttribute('data-line'));
    });

    if (els.lineRefresh) {
      els.lineRefresh.addEventListener('click', function () {
        var sample = currentAsset();
        if (sample) mirrors.runSpeedTest(sample.downloadUrl);
      });
    }

    els.heroCard.addEventListener('click', function (event) {
      var btn = event.target.closest('[data-target]');
      if (!btn) return;
      state.targetKey = btn.getAttribute('data-target');
      renderHero();
    });

    document.addEventListener('click', function (event) {
      var copyBtn = event.target.closest('[data-copy]');
      if (copyBtn) {
        copyText(copyBtn.getAttribute('data-copy'), '已复制');
        return;
      }
      var tool = event.target.closest('[data-tool]');
      if (!tool) return;
      var kind = tool.getAttribute('data-tool');
      if (kind === 'url') {
        var url = currentUrl();
        if (url) copyText(url, '下载链接已复制，可粘贴到迅雷 / IDM');
      } else if (kind === 'aria2') {
        var cmd = buildAria2Command();
        if (cmd) copyText(cmd, '多线程下载命令已复制（需安装 aria2）');
      } else if (kind === 'copy-sha') {
        var shaVal = tool.getAttribute('data-sha');
        if (shaVal) copyText(view.b64ToHex(shaVal), 'SHA-512 校验值已复制');
      } else if (kind === 'hash') {
        if (!els.hashPanel) return;
        var willShow = els.hashPanel.hidden;
        els.hashPanel.hidden = !willShow;
        if (willShow) els.hashPanel.innerHTML = view.renderHashPanel(currentAsset());
      }
    });
  }

  function loadReleases() {
    // 国内访问 api.github.com 易触发限流，直接读取同源清单（由 GitHub Releases 同步生成）
    return source.fetchFallbackManifest({ url: 'assets/releases.json', timeoutMs: 8000 }).then(function (manifest) {
      state.releases = (manifest.releases || []).filter(function (r) { return !r.draft; });
      var release = latestRelease();
      if (release && els.version) els.version.textContent = release.tag;
      if (els.sourceNote) {
        els.sourceNote.innerHTML = '每个安装包均来自官方发布，下载链接按上方选中的线路生成。完整更新日志见 <a href="https://github.com/Token-Spark/tokenspark-connect/releases" target="_blank" rel="noopener noreferrer">GitHub Releases</a>。';
      }
      renderAll();
      return latestRelease();
    }).catch(function (error) {
      els.heroCard.innerHTML = '<div class="dl-loading">获取版本信息失败（' +
        view.escapeHtml(error.message) + '）。可前往 <a href="https://github.com/Token-Spark/tokenspark-connect/releases" target="_blank" rel="noopener noreferrer">GitHub Releases</a> 手动下载。</div>';
      if (els.lineNote) els.lineNote.textContent = '网络受限时无法自动测速，可切换「官方直连」或前往 GitHub Releases 页面。';
      return null;
    });
  }

  bindEvents();
  initAgentRotator();
  loadReleases().then(function (release) {
    var asset = view.findAsset(release, state.targetKey) || (release && release.assets[0]);
    var sampleUrl = asset ? asset.downloadUrl :
      'https://github.com/Token-Spark/tokenspark-connect/releases/download/v0.1.4/tokenspark-connect-0.1.4-win-x64.exe';
    mirrors.init(sampleUrl);
  });
})();
