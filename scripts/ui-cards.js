#!/usr/bin/env node
'use strict';
/* 0.1.3 能力徽标与「需 MCP / 一键写入」两张卡的真实 DOM 截图。不需要 API Key：
   本脚本只验证「界面怎么区分能力」和 ChatGPT 的复制流程，任何健康检查结论都不在这里伪造。
   用法：CDP_PORT=9241 TOKENSPARK_SCREENSHOT_DIR=artifacts/screenshots node scripts/ui-cards.js */

const stage = process.env.TOKENSPARK_CARDS_STAGE || 'first';
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = global.WebSocket;
if (!WebSocket) throw new Error('需要 Node.js 22+ 内置 WebSocket。');

const port = process.env.CDP_PORT || '9223';
const outputDir = process.env.TOKENSPARK_SCREENSHOT_DIR || '';
if (outputDir) fs.mkdirSync(outputDir, { recursive: true });

let socket; let sequence = 0; const pending = new Map(); const assertions = [];
const problems = [];
const key = 'sk-not-used-in-this-run';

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
async function screenshot(name, { full = false } = {}) {
  let layout = await evaluate(`({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight})`);
  if (full) {
    // 卡片网格是内部滚动的：把视口临时加高到「窗口高度 + 网格溢出量」，展开的面板一次进图（不改窗口默认尺寸）。
    const deficit = await evaluate(`(() => { const g = document.querySelector('.client-grid'); return g ? Math.max(0, g.scrollHeight - g.clientHeight) : 0; })()`);
    if (deficit > 0) {
      await send('Emulation.setDeviceMetricsOverride', { width: layout.width, height: layout.height + deficit + 2, deviceScaleFactor: 1, mobile: false });
      await new Promise((resolve) => setTimeout(resolve, 240));
    }
  }
  const truncated = await evaluate(TRUNCATION_PROBE);
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
  if (outputDir) fs.writeFileSync(path.join(outputDir, name), Buffer.from(result.data, 'base64'));
  const after = await evaluate(`({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight})`);
  if (full) await send('Emulation.clearDeviceMetricsOverride');
  // 只有横向溢出算问题；纵向可滚动是正常的长页面。
  const noHorizontalOverflow = after.scrollWidth <= after.width;
  assertions.push({ screenshot: name, ...after, noHorizontalOverflow, truncated });
  if (!noHorizontalOverflow) problems.push(`${name}: 横向溢出 ${after.scrollWidth} > ${after.width}`);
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

  await waitFor(`window.tokenspark && document.querySelectorAll('[data-client]').length === 4`, '四张卡片');
  if (await evaluate(`document.documentElement.lang !== 'zh-CN'`)) {
    await click('[data-locale="zh-CN"]');
    await waitFor(`document.documentElement.lang === 'zh-CN'`, '切到中文');
  }

  if (stage === 'first') {
    /* 01 四卡：能力徽标必须一眼可区分 */
    assertions.push({
      step: 'badges',
      badges: await evaluate(`Array.from(document.querySelectorAll('[data-mode-for]')).map((n) => [n.getAttribute('data-mode-for'), n.textContent])`),
      pills: await evaluate(`Array.from(document.querySelectorAll('[data-pill-for]')).map((n) => [n.getAttribute('data-pill-for'), n.textContent])`),
      chatgptButton: await evaluate(`document.querySelector('[data-connect-for="chatgpt"]').textContent`),
      workbuddyButtonDisabled: await evaluate(`document.querySelector('[data-connect-for="workbuddy"]').disabled`)
    });
    await screenshot('01_四卡能力徽标.png');

    /* 02 ChatGPT：一次点击 → 字段 + 复制 + 步骤，且不碰客户端 */
    await click('[data-connect-for="chatgpt"]');
    await waitFor(`document.querySelector('[data-client="chatgpt"] .guide-fields')`, 'ChatGPT MCP 字段');
    await waitFor(`document.getElementById('toast').textContent.includes('已复制')`, '复制到剪贴板');
    assertions.push({
      step: 'chatgpt_panel',
      rows: await evaluate(`Array.from(document.querySelectorAll('[data-client="chatgpt"] .guide-row')).map((n) => n.innerText.replace(/\\s+/g, ' ').trim())`),
      steps: await evaluate(`Array.from(document.querySelectorAll('[data-client="chatgpt"] .guide-steps li')).length`),
      boundary: await evaluate(`document.querySelector('[data-client="chatgpt"] .guide-notice').textContent`),
      limits: await evaluate(`Array.from(document.querySelectorAll('[data-client="chatgpt"] .guide-limits li')).map((n) => n.textContent.slice(0, 50))`),
      toast: await evaluate(`document.getElementById('toast').textContent`),
      pillAfter: await evaluate(`document.querySelector('[data-pill-for="chatgpt"]').textContent`)
    });
    // 复制提示 6.5s 后自动消失；等它消失再拍整页，避免固定定位的 toast 覆盖卡片底部按钮。
    await waitFor(`document.getElementById('toast').classList.contains('hidden')`, '复制提示自动消失', 12000);
    await evaluate(`(() => { const node = document.querySelector('.guide-limits-wrap'); if (node) node.open = true; })()`);
    await screenshot('02_ChatGPT_需MCP_生成并复制.png', { full: true });
    await evaluate(`(() => { const node = document.querySelector('.guide-limits-wrap'); if (node) node.open = false; })()`);

    /* 03 英文：徽标同样区分（先重载，避免中文面板展开状态带过去） */
    await send('Page.reload', { ignoreCache: true });
    await waitFor(`window.tokenspark && document.querySelectorAll('[data-client]').length === 4`, '重载');
    await click('[data-locale="en"]');
    await waitFor(`document.documentElement.lang === 'en'`, '切到英文');
    await waitFor(`document.querySelectorAll('[data-mode-for]').length === 4`, '英文徽标');
    assertions.push({ step: 'english_badges', badges: await evaluate(`Array.from(document.querySelectorAll('[data-mode-for]')).map((n) => n.textContent)`), capabilities: await evaluate(`Array.from(document.querySelectorAll('.capability-text')).map((n) => n.textContent)`) });
    await screenshot('03_英文能力徽标.png', { full: true });
    await click('[data-locale="zh-CN"]');
  } else {
    /* 04 WorkBuddy 已写入：只到「已写入 · 需重启」，并展示注意项 */
    await waitFor(`document.querySelector('[data-pill-for="workbuddy"]').textContent.includes('需重启')`, 'WorkBuddy 已写入状态');
    await evaluate(`(() => { const node = document.querySelector('[data-warnings-for="workbuddy"]'); if (node) node.open = true; })()`);
    await new Promise((resolve) => setTimeout(resolve, 260));
    assertions.push({
      step: 'workbuddy_written',
      badge: await evaluate(`document.querySelector('[data-mode-for="workbuddy"]').textContent`),
      pill: await evaluate(`document.querySelector('[data-pill-for="workbuddy"]').textContent`),
      warnings: await evaluate(`Array.from(document.querySelectorAll('[data-warnings-for="workbuddy"] li')).map((n) => n.textContent.slice(0, 90))`),
      restore: await evaluate(`Boolean(document.querySelector('[data-restore-for="workbuddy"]'))`),
      notClaimedConnected: await evaluate(`!document.querySelector('[data-pill-for="workbuddy"]').textContent.includes('已接入')`)
    });
    await screenshot('04_WorkBuddy_已写入_需重启.png', { full: true });
  }

  const ok = problems.length === 0;
  const result = { ok, stage, problems, assertions };
  if (outputDir) fs.writeFileSync(path.join(outputDir, `ui-cards-${stage}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!ok) process.exitCode = 1;
  socket.close();
}

main().catch((error) => { console.error(error.message); if (socket) socket.close(); process.exit(1); });
