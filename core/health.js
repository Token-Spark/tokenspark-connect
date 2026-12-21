const { normalizeBaseUrl } = require('./paths');
const { redactSecrets } = require('./redact');

// 模型目录只在界面下拉里用，限量避免超大响应撑爆 IPC 与渲染层。
const MAX_MODEL_IDS = 200;

async function verifyHealth({ baseUrl, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 12000, logger = null }) {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return { ok: false, code: 'INVALID_BASE_URL', message: 'API 地址无效，只支持 HTTP/HTTPS。' };
  if (!apiKey) return { ok: false, skipped: true, code: 'NO_API_KEY', message: '尚未填写 API Key；可运行 dry-run 自检，但不会伪造连接成功。' };
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'FETCH_UNAVAILABLE', message: '当前 Node 环境不支持网络请求。' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(`${normalized}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', 'User-Agent': 'TokenSpark-Connect/0.1' },
      signal: controller.signal,
      redirect: 'error'
    });
    const body = await response.text();
    const elapsedMs = Date.now() - startedAt;
    if (response.status === 401 || response.status === 403) {
      return { ok: false, code: 'AUTH_FAILED', status: response.status, elapsedMs, message: 'TokenSpark 拒绝了 API Key（401/403）。请检查 Key 是否有效、是否有可用额度。' };
    }
    if (response.status === 404) return { ok: false, code: 'MODELS_NOT_FOUND', status: 404, elapsedMs, message: '服务可访问，但 /v1/models 不存在。请确认 Base URL 是否填写到 /v1。' };
    if (response.status === 429) return { ok: false, code: 'RATE_LIMITED', status: 429, elapsedMs, message: '请求被限流，暂时无法确认接入状态；这不等同于 Key 无效。' };
    if (!response.ok) return { ok: false, code: 'HTTP_ERROR', status: response.status, elapsedMs, message: `健康检查返回 HTTP ${response.status}：${redactSecrets(body.slice(0, 8192), [apiKey]).slice(0, 300)}` };
    let modelCount = null;
    let modelSample = [];
    let models = [];
    try {
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed.data)) {
        modelCount = parsed.data.length;
        models = parsed.data
          .map((model) => typeof model === 'string' ? model : model && model.id)
          .filter((id) => typeof id === 'string' && id.trim())
          .slice(0, MAX_MODEL_IDS);
        modelSample = models.slice(0, 8);
      }
    } catch { /* 200 但响应不是模型 JSON 时仍只报告 HTTP 可达，不伪造模型数量。 */ }
    const result = { ok: true, code: 'OK', status: response.status, elapsedMs, modelCount, modelSample, models, message: 'TokenSpark /v1/models 请求成功，API Key 已通过服务端验证。' };
    if (logger) logger.info('health.success', { status: result.status, elapsedMs, modelCount });
    return result;
  } catch (error) {
    const timedOut = error && error.name === 'AbortError';
    return {
      ok: false,
      code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
      elapsedMs: Date.now() - startedAt,
      message: timedOut ? `健康检查超过 ${timeoutMs} ms，已停止。请检查网络或代理。` : `无法连接 TokenSpark：${redactSecrets(error.message || String(error), [apiKey])}`
    };
  } finally {
    clearTimeout(timer);
  }
}

async function dryRunSelfCheck({ baseUrl, env = process.env } = {}) {
  const normalized = normalizeBaseUrl(baseUrl);
  const checks = [
    { name: 'Node.js 版本', ok: Number(process.versions.node.split('.')[0]) >= 20, detail: process.version },
    { name: 'Base URL 格式', ok: Boolean(normalized), detail: normalized || '无效' },
    { name: 'API Key', ok: true, skipped: true, detail: 'dry-run 不读取、不保存、不验证 Key' },
    { name: '配置目录环境变量', ok: true, detail: `CLAUDE_CONFIG_DIR=${env.CLAUDE_CONFIG_DIR ? '已设置' : '默认'}；CODEX_HOME=${env.CODEX_HOME ? '已设置' : '默认'}` }
  ];
  return { ok: checks.every((check) => check.ok), dryRun: true, checks, message: '本地自检完成；未发起网络请求，未验证 API Key。' };
}

module.exports = { verifyHealth, dryRunSelfCheck };
