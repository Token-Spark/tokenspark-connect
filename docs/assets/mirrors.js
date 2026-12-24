/* 下载线路配置与测速：为国内用户提供镜像加速、自动测速择优与手动切换 */
(function (global) {
  'use strict';

  var STORE_KEY = 'tsc.download.line';

  var LINES = [
    {
      id: 'ghproxy',
      label: '国内加速',
      hint: '国内加速线路',
      prefix: 'https://gh-proxy.com/',
      cors: true
    },
    {
      id: 'edgeone',
      label: '加速线路 2',
      hint: '加速线路 2',
      prefix: 'https://edgeone.gh-proxy.org/',
      cors: true
    },
    {
      id: 'sixyin',
      label: '加速线路 3',
      hint: '加速线路 3',
      prefix: 'https://gh.sixyin.com/',
      cors: false
    },
    {
      id: 'direct',
      label: '官方直连',
      hint: 'GitHub 官方直连',
      prefix: '',
      cors: false
    }
  ];

  var state = {
    results: {},
    testing: false,
    mode: 'auto', // 'auto' 或线路 id
    activeId: 'ghproxy',
    listeners: []
  };

  function emit() {
    state.listeners.forEach(function (fn) {
      try { fn(snapshot()); } catch (error) { /* 忽略单个监听异常 */ }
    });
  }

  function snapshot() {
    return {
      activeId: state.activeId,
      mode: state.mode,
      testing: state.testing,
      results: state.results,
      line: getLine(state.activeId)
    };
  }

  function getLine(id) {
    for (var i = 0; i < LINES.length; i += 1) {
      if (LINES[i].id === id) return LINES[i];
    }
    return LINES[0];
  }

  function buildUrl(lineId, officialUrl) {
    var line = getLine(lineId);
    return line.prefix ? line.prefix + officialUrl : officialUrl;
  }

  function persistMode(mode) {
    try { global.localStorage.setItem(STORE_KEY, mode); } catch (error) { /* 隐私模式忽略 */ }
  }

  function readSavedMode() {
    try {
      var value = global.localStorage.getItem(STORE_KEY) || 'auto';
      if (value === 'auto' || getLine(value).id === value) return value;
    } catch (error) { /* 忽略 */ }
    return 'auto';
  }

  function ttfbScore(ttfbSeconds) {
    if (ttfbSeconds < 0.8) return 0.5 * 1024 * 1024;
    if (ttfbSeconds < 1.8) return 0.25 * 1024 * 1024;
    return 0.08 * 1024 * 1024;
  }

  function readStream(response, maxBytes) {
    if (!response.body || !response.body.getReader) return response.arrayBuffer();
    var reader = response.body.getReader();
    var chunks = [];
    var total = 0;
    function pump() {
      return reader.read().then(function (step) {
        if (step.done || !step.value) return total;
        chunks.push(step.value);
        total += step.value.byteLength;
        if (total >= maxBytes) {
          try { reader.cancel(); } catch (error) { /* 忽略 */ }
          return total;
        }
        return pump();
      });
    }
    return pump();
  }

  function testLine(line, sampleUrl, timeoutMs) {
    var url = buildUrl(line.id, sampleUrl);
    var controller = new AbortController();
    var timeout = timeoutMs || 8000;
    var timer = setTimeout(function () { controller.abort(); }, timeout);
    var start = performance.now();
    var init = { method: 'GET', mode: line.cors ? 'cors' : 'no-cors', signal: controller.signal, cache: 'no-store' };
    if (line.cors) init.headers = { Range: 'bytes=0-262143' };

    return fetch(url, init).then(function (response) {
      var ttfb = (performance.now() - start) / 1000;
      if (!line.cors) {
        clearTimeout(timer);
        controller.abort();
        return { ok: true, speed: null, ttfb: ttfb, score: ttfbScore(ttfb), precise: false };
      }
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return readStream(response, 262144).then(function (bytes) {
        var seconds = Math.max((performance.now() - start) / 1000, 0.05);
        var speed = bytes / seconds;
        return { ok: true, speed: speed, ttfb: ttfb, score: speed, precise: true };
      });
    }).then(function (result) {
      clearTimeout(timer);
      return result;
    }, function (error) {
      clearTimeout(timer);
      return { ok: false, speed: 0, ttfb: 0, score: 0, precise: false, error: String(error) };
    });
  }

  function chooseAuto(results) {
    var entries = LINES.map(function (line) {
      return { id: line.id, line: line, r: results[line.id] };
    }).filter(function (item) { return item.r && item.r.ok; });

    if (!entries.length) return 'ghproxy';

    var mirrorsOnly = entries.filter(function (item) { return item.line.id !== 'direct'; });

    // 优先选用可精确测速的镜像，按实测吞吐取最快
    var preciseMirrors = mirrorsOnly.filter(function (item) { return item.r.precise; });
    if (preciseMirrors.length) {
      return preciseMirrors.reduce(function (a, b) { return b.r.score > a.r.score ? b : a; }).id;
    }

    // 其次用仍可达的备用加速线路；只有镜像全部不可用时才退回官方直连
    if (mirrorsOnly.length) {
      return mirrorsOnly.reduce(function (a, b) { return b.r.score > a.r.score ? b : a; }).id;
    }
    return 'direct';
  }

  function runSpeedTest(sampleUrl) {
    if (state.testing || !sampleUrl) return Promise.resolve(snapshot());
    state.testing = true;
    emit();

    var tasks = LINES.map(function (line) {
      return testLine(line, sampleUrl).then(function (result) {
        state.results[line.id] = result;
        emit();
        return result;
      });
    });

    return Promise.all(tasks).then(function () {
      state.testing = false;
      state.activeId = state.mode === 'auto' ? chooseAuto(state.results) : state.mode;
      emit();
      return snapshot();
    });
  }

  function select(id) {
    if (id === 'auto') {
      state.mode = 'auto';
      persistMode('auto');
      state.activeId = chooseAuto(state.results);
    } else {
      state.mode = id;
      persistMode(id);
      state.activeId = getLine(id).id;
    }
    emit();
  }

  function formatSpeed(result) {
    if (!result) return '';
    if (!result.ok) return '连不上';
    if (result.precise && result.speed) {
      var mb = result.speed / 1024 / 1024;
      if (mb >= 1) return (mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)) + ' MB/s';
      return Math.max(Math.round(result.speed / 1024), 1) + ' KB/s';
    }
    return '响应 ' + result.ttfb.toFixed(1) + 's';
  }

  function onChange(fn) {
    state.listeners.push(fn);
  }

  function init(sampleUrl) {
    state.mode = readSavedMode();
    if (state.mode !== 'auto') state.activeId = getLine(state.mode).id;
    return runSpeedTest(sampleUrl);
  }

  global.TSC = global.TSC || {};
  global.TSC.mirrors = {
    LINES: LINES,
    getLine: getLine,
    buildUrl: buildUrl,
    formatSpeed: formatSpeed,
    runSpeedTest: runSpeedTest,
    select: select,
    onChange: onChange,
    init: init,
    getSnapshot: snapshot
  };
})(window);
