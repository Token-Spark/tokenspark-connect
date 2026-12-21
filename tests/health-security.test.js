const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyHealth, dryRunSelfCheck, redactSecrets, redactObject } = require('../core');
const { KEY } = require('./helpers');

test('健康检查：200 才成功，并提取模型数量', async () => {
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://tokenspark.uno/v1/models');
    assert.equal(options.headers.Authorization, `Bearer ${KEY}`);
    return new Response(JSON.stringify({ data: [{ id: 'gpt-test' }, { id: 'claude-test' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const result = await verifyHealth({ apiKey: KEY, baseUrl: 'https://tokenspark.uno/v1/', fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.modelCount, 2);
  assert.deepEqual(result.modelSample, ['gpt-test', 'claude-test']);
  assert.deepEqual(result.models, ['gpt-test', 'claude-test']);
});

test('健康检查：模型目录去重去空、限量，供界面下拉使用', async () => {
  const data = Array.from({ length: 300 }, (_, index) => ({ id: `model-${index}` }))
    .concat([{ id: '  ' }, { name: 'no-id' }, 'plain-id']);
  const result = await verifyHealth({ apiKey: KEY, baseUrl: 'https://tokenspark.uno/v1', fetchImpl: async () => new Response(JSON.stringify({ data }), { status: 200 }) });
  assert.equal(result.modelCount, 303);
  assert.equal(result.models.length, 200, '下拉目录限量 200，避免撑爆 IPC');
  assert.deepEqual(result.modelSample, result.models.slice(0, 8));
});

test('健康检查：真实大目录响应也能数出模型数量', async () => {
  const data = Array.from({ length: 300 }, (_, index) => ({ id: `model-${index}`, padding: 'x'.repeat(100) }));
  const fetchImpl = async () => new Response(JSON.stringify({ data }), { status: 200 });
  const result = await verifyHealth({ apiKey: KEY, baseUrl: 'https://tokenspark.uno/v1', fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.modelCount, 300);
});

test('健康检查：401/403、404、429、500 均给出不同原因', async () => {
  for (const [status, code] of [[401, 'AUTH_FAILED'], [403, 'AUTH_FAILED'], [404, 'MODELS_NOT_FOUND'], [429, 'RATE_LIMITED'], [500, 'HTTP_ERROR']]) {
    const result = await verifyHealth({ apiKey: KEY, baseUrl: 'https://tokenspark.uno/v1', fetchImpl: async () => new Response('bad', { status }) });
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
  }
});

test('健康检查：网络错误与超时不伪造成功', async () => {
  const network = await verifyHealth({ apiKey: KEY, baseUrl: 'https://tokenspark.uno/v1', fetchImpl: async () => { throw new Error('ENOTFOUND'); } });
  assert.equal(network.code, 'NETWORK_ERROR');
  const timeout = await verifyHealth({ apiKey: KEY, baseUrl: 'https://tokenspark.uno/v1', timeoutMs: 10, fetchImpl: (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) });
  assert.equal(timeout.code, 'TIMEOUT');
});

test('无 Key 是 skipped；dry-run 不调用网络', async () => {
  const result = await verifyHealth({ apiKey: '', baseUrl: 'https://tokenspark.uno/v1', fetchImpl: async () => { throw new Error('不应调用'); } });
  assert.equal(result.skipped, true);
  const dry = await dryRunSelfCheck({ baseUrl: 'https://tokenspark.uno/v1', env: {} });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.ok, true);
});

test('脱敏覆盖精确 Key、Bearer、JSON/TOML 字段和嵌套对象', () => {
  const input = `Authorization: Bearer ${KEY}\napi_key = "${KEY}"\n${KEY}`;
  const redacted = redactSecrets(input, [KEY]);
  assert.equal(redacted.includes(KEY), false);
  const object = redactObject({ key: KEY, nested: { text: `Bearer ${KEY}` }, safe: 1 }, [KEY]);
  assert.equal(JSON.stringify(object).includes(KEY), false);
  assert.equal(object.safe, 1);
});
