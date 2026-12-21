/* 在已通过 --remote-debugging-port=9222 启动的隔离测试应用上运行。 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function main() {
  const home = process.env.TOKENSPARK_TEST_HOME;
  if (!home) throw new Error('必须设置隔离的 TOKENSPARK_TEST_HOME');
  const key = 'sk-gui-e2e-secret-never-real';
  let pages;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try { pages = await (await fetch('http://127.0.0.1:9222/json')).json(); if (pages.some((item) => item.type === 'page' && item.title === 'Token Spark Connect')) break; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const page = pages && pages.find((item) => item.type === 'page');
  if (!page) throw new Error('没有找到 Electron 渲染页面');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id); pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    }
  };
  function evaluate(expression) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    }).then((result) => {
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    });
  }
  const title = await evaluate('document.title');
  assert.equal(title, 'Token Spark Connect');
  await evaluate('new Promise(resolve => setTimeout(resolve, 800))');
  const cards = await evaluate('document.querySelectorAll(".client-card").length');
  assert.equal(cards, 4);
  const selfCheck = await evaluate('window.tokenspark.selfCheck()');
  assert.equal(selfCheck.ok, true);
  const keyStatus = await evaluate(`window.tokenspark.saveKey(${JSON.stringify(key)})`);
  assert.equal(keyStatus.configured, true);
  const plan = await evaluate('window.tokenspark.preview("claude-code", {model:""})');
  assert.equal(JSON.stringify(plan).includes(key), false);
  const applied = await evaluate(`window.tokenspark.apply(${JSON.stringify(plan.id)}, true)`);
  assert.equal(applied.ok, true);
  const settingsPath = path.join(home, '.claude', 'settings.json');
  assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, key);
  const restored = await evaluate('window.tokenspark.restore("claude-code")');
  assert.equal(restored.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), { ui: 'original' });
  const diagnostic = await evaluate('window.tokenspark.exportDiagnostics()');
  assert.equal(fs.readFileSync(diagnostic.path, 'utf8').includes(key), false);
  await evaluate('window.tokenspark.clearKey()');
  console.log(JSON.stringify({ ok: true, title, cards, keyStorage: keyStatus.storage, backup: applied.backupId, diagnostic: diagnostic.path }, null, 2));
  socket.close();
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
