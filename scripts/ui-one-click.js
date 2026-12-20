#!/usr/bin/env node
'use strict';
/* 在已启动且启用 CDP 的应用上执行真实 DOM 操作并截图。API Key 只从环境变量读取。
   用法：TOKENSPARK_API_KEY=... TOKENSPARK_SCREENSHOT_DIR=... CDP_PORT=9223 node scripts/ui-one-click.js */
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = global.WebSocket;
if (!WebSocket) throw new Error('需要 Node.js 22+ 内置 WebSocket。');

const key = process.env.TOKENSPARK_API_KEY;
if (!key) throw new Error('请通过 TOKENSPARK_API_KEY 环境变量提供测试 Key。');
const port = process.env.CDP_PORT || '9223';
const outputDir = process.env.TOKENSPARK_SCREENSHOT_DIR || '';
if (outputDir) fs.mkdirSync(outputDir, { recursive: true });

let socket; let sequence = 0; const pending = new Map(); const assertions = [];
const problems = [];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Renderer evaluation failed');
  return result.result.value;
}
async function waitFor(expression, label, timeout = 70000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (await evaluate(expression)) return true; } catch { /* 页面重载瞬间可能取不到节点 */ }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  throw new Error(`Timeout: ${label}`);
}
async function click(selector) {
  await evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) throw new Error('missing ${selector}'); node.click(); })()`);
}
/** 省略号/截断检测：文本节点的 scrollWidth 超过 clientWidth 即为被截断。 */
const TRUNCATION_PROBE = `(() => {
  const selectors = ['.card-description', '.capability', '.guide-copy', '.status-pill', '.card-title h3', '.progress-note', '.key-message', '.button', '.text-button'];
  const bad = [];
  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (node.offsetParent === null) continue;
      if (node.scrollWidth > node.clientWidth + 1) bad.push({ selector, text: node.textContent.trim().slice(0, 60), scrollWidth: node.scrollWidth, clientWidth: node.clientWidth });
    }
  }
  return bad;
})()`;
async function screenshot(name) {
  const layout = await evaluate(`({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight})`);
  const truncated = await evaluate(TRUNCATION_PROBE);
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
  if (outputDir) fs.writeFileSync(path.join(outputDir, name), Buffer.from(result.data, 'base64'));
  const noOverflow = layout.scrollWidth <= layout.width && layout.scrollHeight <= layout.height;
  assertions.push({ screenshot: name, ...layout, noOverflow, truncated });
  if (!noOverflow) problems.push(`${name}: 溢出 ${layout.scrollWidth}x${layout.scrollHeight} > ${layout.width}x${layout.height}`);
  if (truncated.length) problems.push(`${name}: 文字被截断 ${JSON.stringify(truncated)}`);
}

async function setKey(value) {
  await evaluate(`(() => { const input = document.getElementById('api-key'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
}

async function main() {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find((item) => item.type === 'page' && item.url.endsWith('index.html'));
  if (!target) throw new Error('未找到 TokenSpark 窗口。');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id); pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
    }
  });
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  await send('Runtime.enable'); await send('Page.enable');

  /* 00 归零：清掉 Key、回到中文（系统非中文时应用默认回落 en） */
  await waitFor(`window.tokenspark && document.querySelectorAll('[data-client]').length === 3`, '首屏三张卡片');
  if (await evaluate(`document.documentElement.lang !== 'zh-CN'`)) {
    await click('[data-locale="zh-CN"]');
    await waitFor(`document.documentElement.lang === 'zh-CN'`, '切到中文');
  }
  await evaluate(`window.tokenspark.clearKey()`);
  await send('Page.reload', { ignoreCache: true });
  await waitFor(`window.tokenspark && document.querySelectorAll('[data-client]').length === 3 && document.documentElement.lang === 'zh-CN'`, '中文首屏重载完成');

  /* 01 首屏未填 Key */
  assertions.push({
    step: 'initial',
    cards: await evaluate(`document.querySelectorAll('[data-client]').length`),
    keyEditorVisible: await evaluate(`!document.getElementById('key-editor').classList.contains('hidden')`),
    pills: await evaluate(`Array.from(document.querySelectorAll('[data-pill-for]')).map((n) => n.textContent)`)
  });
  await screenshot('01_首屏未填_Key.png');

  /* 02 Key 已验证、三卡待接入 */
  await setKey(key);
  await click('#connect-key');
  await waitFor(`!document.getElementById('key-connected').classList.contains('hidden')`, 'Key 真实验证成功');
  await waitFor(`document.getElementById('status-entry-text').textContent === 'TokenSpark 已连接'`, '顶部状态已连接');
  assertions.push({ step: 'key_verified', maskedKey: await evaluate(`document.getElementById('masked-key').textContent`), fullKeyInDom: await evaluate(`document.body.innerText.includes(${JSON.stringify(key)})`), pills: await evaluate(`Array.from(document.querySelectorAll('[data-pill-for]')).map((n) => n.textContent)`) });
  await screenshot('02_Key已验证_三卡待接入.png');

  /* 03 点击即自动写入（卡内进度） */
  await click('[data-connect-for="claude-code"]');
  await waitFor(`document.querySelector('[data-client="claude-code"] .progress-panel')`, '卡内进度出现');
  await waitFor(`Array.from(document.querySelectorAll('[data-client="claude-code"] .progress-step.current')).some((n) => n.textContent.includes('写入中'))`, '写入阶段', 8000).catch(() => null);
  assertions.push({ step: 'writing', stage: await evaluate(`document.querySelector('[data-client="claude-code"] .progress-step.current')?.textContent || ''`), noConfirmStep: await evaluate(`!document.querySelector('[data-client="claude-code"] .inline-confirm, [data-client="claude-code"] .confirm-apply')`) });
  await screenshot('03_点击后自动写入中.png');

  /* 04 接入成功 */
  await waitFor(`document.querySelector('[data-pill-for="claude-code"]').textContent.includes('已接入')`, '一键接入并真实验证', 90000);
  assertions.push({ step: 'connected', pill: await evaluate(`document.querySelector('[data-pill-for="claude-code"]').textContent`), restoreVisible: await evaluate(`Boolean(document.querySelector('[data-restore-for="claude-code"]'))`), keyAbsentFromDiff: await evaluate(`(() => { const d = document.querySelector('[data-diff-for="claude-code"]'); return d ? !d.innerText.includes(${JSON.stringify(key)}) : true; })()`) });
  await screenshot('04_接入成功_验证通过.png');

  /* 05 还原入口与诊断导出 */
  await click('#export');
  await waitFor(`document.getElementById('toast').textContent.includes('诊断包已导出')`, '诊断包导出');
  assertions.push({ step: 'diagnostics', toast: await evaluate(`document.getElementById('toast').textContent`), keyAbsentFromToast: await evaluate(`!document.getElementById('toast').textContent.includes(${JSON.stringify(key)})`) });
  await screenshot('05_还原入口与诊断导出.png');

  /* 06 网页版 MCP 兜底：次要入口「生成字段 + 复制」 */
  await click('[data-guide-for="chatgpt"]');
  await waitFor(`document.querySelector('[data-client="chatgpt"] .guide-panel .guide-fields')`, 'ChatGPT 卡内 MCP 字段');
  await waitFor(`document.getElementById('toast').textContent.includes('已复制')`, '复制到剪贴板');
  assertions.push({
    step: 'chatgpt_mcp',
    chatgptBadge: await evaluate(`document.querySelector('[data-mode-for="chatgpt"]').textContent`),
    workbuddyBadge: await evaluate(`document.querySelector('[data-mode-for="workbuddy"]').textContent`),
    chatgptFields: await evaluate(`Array.from(document.querySelectorAll('[data-client="chatgpt"] .guide-row')).map((n) => n.innerText.replace(/\\s+/g, ' ').trim())`),
    chatgptBoundary: await evaluate(`document.querySelector('[data-client="chatgpt"] .guide-notice').textContent`),
    chatgptPill: await evaluate(`document.querySelector('[data-pill-for="chatgpt"]').textContent`),
    chatgptNotConnected: await evaluate(`!document.querySelector('[data-pill-for="chatgpt"]').textContent.includes('已接入')`),
    keyAbsentFromPanel: await evaluate(`!document.querySelector('[data-client="chatgpt"]').innerText.includes(${JSON.stringify(key)})`)
  });
  await screenshot('06_ChatGPT_需MCP_生成并复制.png');

  /* 07 WorkBuddy：同一套一键写入，写完只到「待重启」 */
  await click('[data-connect-for="workbuddy"]');
  await waitFor(`document.querySelector('[data-pill-for="workbuddy"]').textContent.includes('需重启')`, 'WorkBuddy 一键写入完成', 90000);
  assertions.push({
    step: 'workbuddy_one_click',
    workbuddyBadge: await evaluate(`document.querySelector('[data-mode-for="workbuddy"]').textContent`),
    workbuddyPill: await evaluate(`document.querySelector('[data-pill-for="workbuddy"]').textContent`),
    workbuddyRestore: await evaluate(`Boolean(document.querySelector('[data-restore-for="workbuddy"]'))`),
    workbuddyWarnings: await evaluate(`Array.from(document.querySelectorAll('[data-warnings-for="workbuddy"] li')).map((n) => n.textContent.slice(0, 80))`)
  });
  await screenshot('07_WorkBuddy_一键写入_待重启.png');

  /* 08 英文首屏（未接入） */
  await click('[data-locale="en"]');
  await waitFor(`document.documentElement.lang === 'en'`, '切到英文');
  await evaluate(`window.tokenspark.clearKey()`);
  await send('Page.reload', { ignoreCache: true });
  await waitFor(`window.tokenspark && document.querySelectorAll('[data-client]').length === 3 && document.documentElement.lang === 'en'`, '英文首屏');
  assertions.push({ step: 'english_first', heading: await evaluate(`document.querySelector('.brand-copy h1').textContent`), pills: await evaluate(`Array.from(document.querySelectorAll('[data-pill-for]')).map((n) => n.textContent)`), badges: await evaluate(`Array.from(document.querySelectorAll('[data-mode-for]')).map((n) => n.textContent)`), localeStored: await evaluate(`document.body.dataset.locale`) });
  await screenshot('08_英文首屏_未接入.png');

  /* 09 英文接入态（Codex / ChatGPT 合并卡真实写入并验证） */
  await setKey(key);
  await click('#connect-key');
  await waitFor(`!document.getElementById('key-connected').classList.contains('hidden')`, '英文界面 Key 验证');
  await click('[data-connect-for="chatgpt"]');
  await waitFor(`document.querySelector('[data-pill-for="chatgpt"]').textContent.includes('restart')`, '合并卡写入并验证', 90000);
  assertions.push({ step: 'english_connected', mergedPill: await evaluate(`document.querySelector('[data-pill-for="chatgpt"]').textContent`), status: await evaluate(`document.getElementById('status-entry-text').textContent`) });
  await screenshot('09_英文已接入态.png');

  const ok = problems.length === 0 && assertions.every((item) => item.fullKeyInDom !== true && item.keyAbsentFromDiff !== false && item.keyAbsentFromToast !== false);
  const result = { ok, problems, assertions };
  if (outputDir) fs.writeFileSync(path.join(outputDir, 'ui-automation-result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!ok) process.exitCode = 1;
  socket.close();
}
main().catch((error) => { console.error(error.message); if (socket) socket.close(); process.exit(1); });