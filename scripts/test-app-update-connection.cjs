require('./no-paid-ai.cjs');
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const http = require('node:http');
let check;
before(async () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/appUpdateConnection.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  check = (await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))).checkAppUpdateConnection;
});
const options = fetchImpl => ({ online: () => true, fetchImpl });
const issue = reason => error => error.issue === reason;

test('без сети запрос не уходит, обновление запрещено', async () => {
  let calls = 0;
  await assert.rejects(check('/api/health', { online: () => false, fetchImpl: async () => { calls++; } }), issue('offline'));
  assert.equal(calls, 0);
});
test('успех разрешает обновление только после получения и проверки тела ответа', async () => {
  let release, completed = false;
  const request = check('/api/health', options(async () => ({ ok: true, json: () => new Promise(resolve => { release = resolve; }) }))).then(() => { completed = true; });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(completed, false);
  release({ status: 'ok' }); await request; assert.equal(completed, true);
});
test('проверка идёт свежим GET к API без кеша, cookies и перенаправлений', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return Response.json({ status: 'ok' }); };
  await check('https://example.test/api/health', options(fetchImpl));
  await check('https://example.test/api/health', options(fetchImpl));
  assert.notEqual(calls[0].url, calls[1].url);
  for (const { url, opts } of calls) {
    assert.equal(new URL(url).pathname, '/api/health'); assert(new URL(url).searchParams.get('_refresh'));
    assert.equal(opts.method, 'GET'); assert.equal(opts.cache, 'no-store'); assert.equal(opts.credentials, 'omit'); assert.equal(opts.redirect, 'error');
    assert.deepEqual(opts.headers, { Accept: 'application/json' });
  }
});
test('HTTP 503/403/404 не считается доступным сервером', async () => {
  for (const status of [503, 403, 404]) await assert.rejects(check('/api/health', options(async () => Response.json({ status: 'ok' }, { status }))), issue('server'));
});
test('HTML с HTTP 200 и JSON с неподходящим статусом не разрешают перезагрузку', async () => {
  for (const response of [new Response('<html>Wi-Fi login</html>'), Response.json({ status: 'error' }), Response.json(null), Response.json({}), new Response('broken')]) {
    await assert.rejects(check('/api/health', options(async () => response)), issue('server'));
  }
});
test('ошибка сети при navigator.onLine=true не выдаётся за работающий интернет', async () => {
  await assert.rejects(check('/api/health', options(async () => { throw TypeError('Failed to fetch'); })), issue('network'));
});
test('таймаут ограничивает ожидание запроса и чтения тела, даже если fetch завис', async () => {
  for (const fetchImpl of [async () => new Promise(() => {}), async () => ({ ok: true, json: () => new Promise(() => {}) })]) {
    await assert.rejects(check('/api/health', { ...options(fetchImpl), timeoutMs: 20 }), issue('timeout'));
  }
});
test('проверка отменяется при закрытии окна; поздний ответ не разрешает обновление', async () => {
  const controller = new AbortController(); let release;
  const request = check('/api/health', { ...options(async () => new Promise(resolve => { release = resolve; })), signal: controller.signal });
  controller.abort(); await assert.rejects(request, error => error.name === 'AbortError');
  release(Response.json({ status: 'ok' }));
  let calls = 0; await assert.rejects(check('/api/health', { signal: controller.signal, online: () => true, fetchImpl: async () => { calls++; } }), error => error.name === 'AbortError'); assert.equal(calls, 0);
});
test('потеря интернета во время проверки запрещает перезагрузку даже с ответом API', async () => {
  let connected = true;
  await assert.rejects(check('/api/health', { online: () => connected, fetchImpl: async () => { connected = false; return Response.json({ status: 'ok' }); } }), issue('offline'));
});
test('после неудачи можно повторить проверку и продолжить при восстановлении связи', async () => {
  await assert.rejects(check('/api/health', options(async () => { throw TypeError('NetworkError'); })), issue('network'));
  await check('/api/health', options(async () => Response.json({ status: 'ok' })));
});
test('настоящий HTTP: корректный health проходит, captive portal с HTTP 200 отклоняется', async () => {
  let portal = false; const methods = [];
  const server = http.createServer((req, res) => {
    methods.push(req.method); assert(new URL(req.url, 'http://localhost').searchParams.get('_refresh'));
    res.writeHead(200, { 'Content-Type': portal ? 'text/html' : 'application/json' }); res.end(portal ? '<html>Sign in</html>' : '{"status":"ok"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { const url = `http://127.0.0.1:${server.address().port}/api/health`; await check(url, { online: () => true }); portal = true; await assert.rejects(check(url, { online: () => true }), issue('server')); assert.deepEqual(methods, ['GET', 'GET']); }
  finally { await new Promise(resolve => server.close(resolve)); }
});
