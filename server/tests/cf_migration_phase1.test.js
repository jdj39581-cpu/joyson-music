const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../..');

async function importEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('Phase 1 #1: functions/_lib/http.js helpers work with zero Node-only imports', async () => {
  const httpLib = await importEsm('functions/_lib/http.js');

  const okRes = httpLib.jsonResponse({ hello: 'world' }, { headers: { 'X-Test': '1' } });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(okRes.headers.get('cache-control'), 'no-store');
  assert.equal(okRes.headers.get('x-test'), '1');
  assert.deepEqual(await okRes.json(), { hello: 'world' });

  const errRes = httpLib.errorResponse('Bad input', { status: 400, code: 'BAD_INPUT' });
  assert.equal(errRes.status, 400);
  assert.deepEqual(await errRes.json(), { error: 'Bad input', code: 'BAD_INPUT' });

  const mnaRes = httpLib.methodNotAllowed(['GET', 'HEAD']);
  assert.equal(mnaRes.status, 405);
  assert.equal(mnaRes.headers.get('allow'), 'GET, HEAD');

  assert.equal(httpLib.normalizeOrigin('https://joyson-music.pages.dev/foo'), 'https://joyson-music.pages.dev');
  assert.equal(httpLib.normalizeOrigin('javascript:alert(1)'), null);
  assert.equal(httpLib.safeString('  hi\n\tthere  ', 20), 'hi there');
  assert.equal(httpLib.safeString('   '), null);
  assert.equal(httpLib.safeNumber('12.345'), 12.35);
  assert.equal(httpLib.safeNumber(-1), null);

  // fetchWithTimeout: aborts slow requests cleanly
  const slowFetch = (_url, opts) =>
    new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
    });
  await assert.rejects(
    () => httpLib.fetchWithTimeout('https://example.invalid/slow', {}, 25, slowFetch),
    err => err && err.name === 'AbortError'
  );
});

test('Phase 1 #2: GET/HEAD /api/health returns edge JSON and rejects non-GET methods', async () => {
  const health = await importEsm('functions/api/health.js');

  const getRes = await health.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/health', { method: 'GET' })
  });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(getRes.headers.get('cache-control'), 'no-store');
  assert.equal(getRes.headers.get('x-aurabeat-runtime'), 'cloudflare-pages');
  const body = await getRes.json();
  assert.equal(body.status, 'ok');
  assert.ok(!Number.isNaN(Date.parse(body.time)), 'time must be a valid ISO timestamp');

  const headRes = await health.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/health', { method: 'HEAD' })
  });
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');

  const postRes = await health.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/health', { method: 'POST' })
  });
  assert.equal(postRes.status, 405);
  assert.equal(postRes.headers.get('allow'), 'GET, HEAD');
});

test('Phase 1 #3: GET/HEAD /api/network-info preserves response shape using request origin', async () => {
  const netInfo = await importEsm('functions/api/network-info.js');

  const prodRes = await netInfo.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/network-info', { method: 'GET' })
  });
  assert.equal(prodRes.status, 200);
  assert.equal(prodRes.headers.get('x-aurabeat-runtime'), 'cloudflare-pages');
  assert.deepEqual(await prodRes.json(), {
    localIp: null,
    port: 443,
    mobileUrl: 'https://joyson-music.pages.dev'
  });

  // Spoofed x-forwarded-host must NOT alter mobileUrl
  const spoofRes = await netInfo.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/network-info', {
      method: 'GET',
      headers: { 'X-Forwarded-Host': 'evil.example' }
    })
  });
  assert.equal((await spoofRes.json()).mobileUrl, 'https://joyson-music.pages.dev');

  const postRes = await netInfo.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/network-info', { method: 'DELETE' })
  });
  assert.equal(postRes.status, 405);
});

test('Phase 1 #4: Edge handlers contain zero Node-only imports and [[path]].js still proxies unmigrated routes', async () => {
  const edgeFiles = [
    'functions/_lib/http.js',
    'functions/api/health.js',
    'functions/api/network-info.js'
  ];
  const forbiddenImportRe = /(?:from\s+|require\s*\()\s*['"](?:express|fs|node:fs|os|node:os|axios|dotenv|path|node:path)['"]/;

  for (const rel of edgeFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!forbiddenImportRe.test(src), `${rel} must not import Node-only modules`);
  }

  // Verify catch-all Render proxy still exists, targets Render, and handles unmigrated routes
  const proxy = await importEsm('functions/api/[[path]].js');
  assert.equal(proxy.FIXED_BACKEND_ORIGIN, 'https://joyson-music.onrender.com');

  const origFetch = global.fetch;
  let capturedUrl = null;
  global.fetch = async (url) => {
    capturedUrl = String(url);
    return new Response(JSON.stringify({ tracks: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  };

  try {
    const res = await proxy.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'Kannada' })
      }),
      env: {}
    });
    assert.equal(res.status, 200);
    assert.equal(capturedUrl, 'https://joyson-music.onrender.com/api/playlist');
  } finally {
    global.fetch = origFetch;
  }
});
