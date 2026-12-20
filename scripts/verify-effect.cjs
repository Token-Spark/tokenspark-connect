#!/usr/bin/env node
'use strict';
/* 验证「一键接入」是否真正生效：磁盘文件变化 + 真实模型请求。
   用法：
     node scripts/verify-effect.cjs snapshot           点击前：记录各客户端配置快照
     node scripts/verify-effect.cjs diff               点击后：对比快照，报告变更与新增条目（脱敏）
     node scripts/verify-effect.cjs live  <client>     用配置里真实的 base_url/key 发一次模型请求
   快照只存 SHA-256 与脱敏摘要，不保存明文 Key。 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ConfigManager } = require('../core');
const { resolveStateHome, normalizeBaseUrl } = require('../core/paths');

const SNAPSHOT_PATH = path.join(resolveStateHome(), 'verify', 'snapshot.json');
const DEFAULT_MODEL = 'glm-5.3-flash';
const CLIENTS = ['claude-code', 'codex', 'chatgpt', 'workbuddy'];

function hash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function maskKey(key) {
  if (!key) return '(无)';
  return key.length <= 8 ? `${key.slice(0, 2)}…` : `${key.slice(0, 6)}…${key.slice(-4)} · ${key.length} 字符`;
}

/** 列出所有客户端当前配置文件的路径（存在与否都列出，缺失记为 null）。 */
function trackedFiles(manager) {
  const seen = new Map();
  for (const client of manager.scan()) {
    if (!CLIENTS.includes(client.id)) continue;
    for (const file of client.configPaths || []) {
      if (seen.has(file)) continue;
      seen.set(file, { path: file, client: client.id });
    }
  }
  return [...seen.values()];
}

function readFileState(file) {
  if (!fs.existsSync(file)) return { exists: false, sha256: null, size: 0, lines: 0 };
  const content = fs.readFileSync(file, 'utf8');
  return {
    exists: true,
    sha256: hash(content),
    size: Buffer.byteLength(content),
    lines: content.split(/\r?\n/).length
  };
}

/** 从配置文件内容里提取新增的 TokenSpark 条目摘要（不含明文 Key）。 */
function extractEntries(file, content) {
  const name = path.basename(file).toLowerCase();
  try {
    if (name === 'models.json') {
      const parsed = JSON.parse(content);
      const list = Array.isArray(parsed) ? parsed : (parsed.models || []);
      return list.filter((m) => /tokenspark/i.test(m.url || ''))
        .map((m) => ({ id: m.id, url: m.url, apiKey: maskKey(m.apiKey) }));
    }
    if (name === 'settings.json') {
      const env = (JSON.parse(content).env) || {};
      if (/tokenspark/i.test(env.ANTHROPIC_BASE_URL || '')) {
        return [{ id: env.ANTHROPIC_MODEL || '(默认模型)', url: env.ANTHROPIC_BASE_URL, apiKey: maskKey(env.ANTHROPIC_AUTH_TOKEN) }];
      }
    }
    if (name === 'config.toml') {
      const base = (content.match(/base_url\s*=\s*"([^"]+)"/) || [])[1] || '';
      if (/tokenspark/i.test(base)) {
        const model = (content.match(/model\s*=\s*"([^"]+)"/) || [])[1] || DEFAULT_MODEL;
        return [{ id: model, url: base, apiKey: /experimental_bearer_token|env_key/.test(content) ? '(见 config.toml)' : '(无)' }];
      }
    }
  } catch { return [{ id: '(无法解析)', url: '', apiKey: '(原文可能含敏感信息，已省略)' }]; }
  return [];
}

function cmdSnapshot(manager) {
  const files = trackedFiles(manager).map((meta) => ({
    ...meta,
    ...readFileState(meta.path)
  }));
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify({ capturedAt: new Date().toISOString(), files }, null, 2));
  console.log(`快照已保存：${SNAPSHOT_PATH}`);
  console.log(`记录 ${files.length} 个配置文件：`);
  for (const f of files) {
    console.log(`  [${f.client}] ${f.exists ? '存在' : '缺失'} ${f.sha256 ? f.sha256.slice(0, 12) : '        '} ${f.path}`);
  }
  console.log('\n现在到界面上点「一键接入」，然后运行：node scripts/verify-effect.cjs diff');
}

function cmdDiff(manager) {
  if (!fs.existsSync(SNAPSHOT_PATH)) {
    throw new Error(`没有找到快照 ${SNAPSHOT_PATH}，请先运行 snapshot。`);
  }
  const before = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  const beforeMap = new Map(before.files.map((f) => [f.path, f]));
  let changedCount = 0;

  console.log(`对比快照（拍于 ${before.capturedAt}）：\n`);
  for (const meta of trackedFiles(manager)) {
    const prev = beforeMap.get(meta.path);
    const now = readFileState(meta.path);
    const prevHash = prev && prev.sha256;
    const changed = (!prevHash && now.exists) || (prevHash && !now.exists) || (prevHash && now.sha256 !== prevHash);
    const verdict = changed ? '已变更 ✓' : '无变化';
    if (changed) changedCount += 1;
    console.log(`  [${meta.client}] ${verdict}  ${meta.path}`);
    if (changed && prevHash) {
      console.log(`      sha256: ${prevHash.slice(0, 12)} → ${now.sha256.slice(0, 12)}；行数 ${prev.lines} → ${now.lines}`);
      const content = fs.readFileSync(meta.path, 'utf8');
      const entries = extractEntries(meta.path, content);
      for (const e of entries) {
        console.log(`      新增/现存条目：id=${e.id} url=${e.url} key=${e.apiKey}`);
      }
    }
  }
  console.log(`\n共 ${changedCount} 个文件被改写。`);
  if (changedCount > 0) {
    console.log('磁盘文件确已变化。再验证配置能否真实调用模型：node scripts/verify-effect.cjs live workbuddy');
  } else {
    console.log('提示：若界面显示成功但文件未变，说明点击未真正写入。ChatGPT 桌面端与 Codex 共用 config.toml，已按路径去重。');
  }
}

/** 从指定客户端的实际配置中提取 { baseUrl, apiKey, model }。 */
function readCredentials(client) {
  // ChatGPT 桌面端与 Codex 共用 config.toml；trackedFiles 按路径去重后归到 codex 名下。
  const owner = client === 'chatgpt' ? 'codex' : client;
  const meta = trackedFiles(new ConfigManager({})).filter((f) => f.client === owner);
  for (const { path: file } of meta) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    const name = path.basename(file).toLowerCase();
    try {
      if (name === 'models.json') {
        const parsed = JSON.parse(content);
        const list = Array.isArray(parsed) ? parsed : (parsed.models || []);
        const entry = list.find((m) => /tokenspark/i.test(m.url || '') && m.apiKey);
        if (entry) return { baseUrl: entry.url, apiKey: entry.apiKey, model: entry.id || DEFAULT_MODEL, source: file };
      }
      if (name === 'settings.json') {
        const env = (JSON.parse(content).env) || {};
        if (/tokenspark/i.test(env.ANTHROPIC_BASE_URL || '') && env.ANTHROPIC_AUTH_TOKEN) {
          return { baseUrl: env.ANTHROPIC_BASE_URL, apiKey: env.ANTHROPIC_AUTH_TOKEN, model: env.ANTHROPIC_MODEL || DEFAULT_MODEL, source: file };
        }
      }
      if (name === 'config.toml' && /experimental_bearer_token/.test(content) && /model_providers\.tokenspark/i.test(content)) {
        const base = (content.match(/base_url\s*=\s*"([^"]+)"/) || [])[1];
        const token = (content.match(/experimental_bearer_token\s*=\s*"([^"]+)"/) || [])[1];
        const model = (content.match(/model\s*=\s*"([^"]+)"/) || [])[1] || DEFAULT_MODEL;
        if (base && /tokenspark/i.test(base) && token) return { baseUrl: base, apiKey: token, model, source: file };
      }
    } catch { /* 换下一个文件继续尝试 */ }
  }
  throw new Error(`无法从 ${client} 的本地配置提取 base_url/key。可能尚未接入，或使用了环境变量存 Key 的模式。`);
}

function chatUrl(baseUrl) {
  const base = normalizeBaseUrl(baseUrl, { stripV1: true });
  if (!base) throw new Error(`配置里的 base_url 无效：${baseUrl}`);
  return `${base}/v1/chat/completions`;
}

/** 用一组凭据发一次真实 chat 请求，返回结构化结果（不打印）。 */
async function probe(cred) {
  const target = chatUrl(cred.baseUrl);
  const started = Date.now();
  const response = await fetch(target, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cred.apiKey}` },
    body: JSON.stringify({ model: cred.model, messages: [{ role: 'user', content: 'Reply with exactly: PONG' }], max_tokens: 16 })
  });
  const body = await response.text();
  let reply = null;
  try { reply = JSON.parse(body).choices?.[0]?.message?.content || null; } catch { /* 非 JSON */ }
  return { target, status: response.status, elapsed: Date.now() - started, reply, body, ok: response.ok && Boolean(reply) };
}

async function cmdLive(client) {
  if (!CLIENTS.includes(client)) throw new Error(`未知客户端 ${client}；支持 ${CLIENTS.join(' / ')}。`);
  const cred = readCredentials(client);
  console.log(`从配置读取：${cred.source}`);
  console.log(`  base_url=${cred.baseUrl}  model=${cred.model}  key=${maskKey(cred.apiKey)}`);

  const result = await probe(cred);
  console.log(`\nPOST ${result.target} → HTTP ${result.status}（${result.elapsed}ms）`);
  if (result.ok) {
    console.log(`模型回复：${JSON.stringify(result.reply)}`);
    console.log('\n结论：写进配置文件的 base_url + Key 真实可用。点击确实生效。');
  } else {
    console.log(`响应片段：${result.body.slice(0, 300)}`);
    console.log('\n结论：请求未成功，需检查 Key / 模型 id / 网络。');
    process.exitCode = 1;
  }
}

/** 一键验收：对所有能提取到凭据的客户端发真实请求，汇总 PASS / FAIL。 */
async function cmdAll() {
  const results = [];
  for (const client of CLIENTS) {
    let cred;
    try { cred = readCredentials(client); } catch { continue; } // 未接入的客户端跳过
    const result = await probe(cred);
    results.push({ client, model: cred.model, ...result });
  }

  if (results.length === 0) {
    console.log('结论：未在任何客户端找到 TokenSpark 配置。请先在界面上完成一次「一键接入」。');
    process.exitCode = 1;
    return;
  }

  console.log('一键接入 · 真实生效验收\n');
  for (const r of results) {
    const flag = r.ok ? 'PASS' : 'FAIL';
    console.log(`  [${flag}] ${r.client}  model=${r.model}  HTTP ${r.status}（${r.elapsed}ms）`);
    if (r.ok) console.log(`         模型回复：${JSON.stringify(r.reply)}`);
    else console.log(`         响应片段：${r.body.slice(0, 160)}`);
  }
  const passed = results.filter((r) => r.ok).length;
  const allOk = passed === results.length;
  console.log(`\n结果：${passed}/${results.length} 个客户端真实调用成功。`);
  console.log(allOk
    ? '验收结论：PASS —— 写进配置文件的地址与 Key 均可调通模型，一键接入确实生效。'
    : '验收结论：FAIL —— 存在调用失败的客户端，请检查对应 Key / 模型 id / 网络。');
  if (!allOk) process.exitCode = 1;
}

async function main() {
  const [command, arg] = process.argv.slice(2);
  const manager = new ConfigManager({});
  if (command === 'snapshot') return cmdSnapshot(manager);
  if (command === 'diff') return cmdDiff(manager);
  if (command === 'live') return cmdLive(arg);
  if (command === 'all') return cmdAll();
  throw new Error('用法：verify-effect.cjs snapshot | diff | live <client> | all');
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error: error.message })}\n`);
  process.exitCode = 1;
});
