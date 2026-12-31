const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.NODE_ENV = 'test';

const PROJECT_DIR = path.resolve(__dirname, '../..');
const PROXY_FILE = path.join(PROJECT_DIR, 'functions/api/[[path]].js');
const app = require('../index');
const { extractVersionTags } = require('../lyricsService');

test('Stage C #1: Rate limiter prunes expired entries per key without wiping active IPs and covers public routes', () => {
  const { createRateLimiter } = app._securityHelpers;
  const limiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 2,
    maxEntries: 3,
    bypassInTest: false
  });

  const makeRes = () => {
    const res = {
      statusCode: 200,
      headers: {},
      body: null,
      setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; }
    };
    return res;
  };

  // Use maxEntries=3: exhaust B (oldest), C, and A; then D evicts ONLY B
  for (const ip of ['10.0.0.2', '10.0.0.3', '10.0.0.1']) {
    for (let i = 0; i < 2; i++) {
      let called = false;
      limiter({ ip, path: '/x', headers: {} }, makeRes(), () => { called = true; });
      assert.equal(called, true);
    }
    const blocked = makeRes();
    limiter({ ip, path: '/x', headers: {} }, blocked, () => {});
    assert.equal(blocked.statusCode, 429);
  }

  // Adding IP D evicts ONLY oldest entry (10.0.0.2), leaving C and A intact (table: [C, A, D])
  limiter({ ip: '10.0.0.4', path: '/x', headers: {} }, makeRes(), () => {});

  // Wait: checking existing keys must check expired entries FIRST and only evict if key is not already present!
  const stillBlockedC = makeRes();
  limiter({ ip: '10.0.0.3', path: '/x', headers: {} }, stillBlockedC, () => {});
  assert.equal(stillBlockedC.statusCode, 429, 'Existing active IP 10.0.0.3 must remain rate-limited');

  const stillBlockedA = makeRes();
  limiter({ ip: '10.0.0.1', path: '/x', headers: {} }, stillBlockedA, () => {});
  assert.equal(stillBlockedA.statusCode, 429, 'Existing active IP 10.0.0.1 must remain rate-limited');

  // Verify route coverage & no skipPaths on GET /api/lyrics
  const indexSrc = fs.readFileSync(path.join(PROJECT_DIR, 'server/index.js'), 'utf8');
  assert.ok(indexSrc.includes("app.use('/api/search', createRateLimiter("));
  assert.ok(indexSrc.includes("app.use('/api/playlist', createRateLimiter("));
  assert.ok(indexSrc.includes("app.use('/api/more-tracks', createRateLimiter("));
  assert.ok(indexSrc.includes("app.use('/api/track-audio', createRateLimiter("));
  assert.ok(indexSrc.includes("app.use('/api/lyrics', createRateLimiter({ windowMs: 60 * 1000, max: 120 }));"));
  assert.ok(!indexSrc.includes("if (hits.size > 2000) hits.clear();"));
});

test('Stage C #2: Unverified YouTube fallback video IDs are NOT cached in backend disk or Cloudflare KV', async (t) => {
  const moodSrc = fs.readFileSync(path.join(PROJECT_DIR, 'server/moodService.js'), 'utf8');
  assert.ok(moodSrc.includes('const isUnverifiedFallback = Boolean(verification && verification.skippedVerification);'));
  assert.ok(moodSrc.includes('const savedIds = (verifiedIds.length > 0 && !isUnverifiedFallback)'));

  const { onRequest } = await import(pathToFileURL(PROXY_FILE).href);
  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });

  const kvStore = new Map();
  const mockKv = {
    get: async (k) => (kvStore.has(k) ? JSON.parse(kvStore.get(k)) : null),
    put: async (k, v) => { kvStore.set(k, v); },
    delete: async (k) => { kvStore.delete(k); }
  };

  // Unverified fallback response must NOT populate KV
  global.fetch = async () => new Response(JSON.stringify({
    videoIds: ['dQw4w9WgXcQ'],
    videoId: 'dQw4w9WgXcQ',
    available: true,
    cached: false,
    quotaExceeded: false,
    validationResult: 'unverified_api_fallback'
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const unverifiedRes = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/candidate-videos?title=Test%20Song&artist=Test%20Artist'),
    env: { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
  });
  assert.equal(unverifiedRes.status, 200);
  assert.equal(unverifiedRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-SKIPPED');
  assert.equal(kvStore.size, 0, 'Unverified fallback IDs must NEVER be stored in shared KV');
  assert.deepEqual((await unverifiedRes.json()).videoIds, ['dQw4w9WgXcQ']);

  // Verified response DOES populate KV, and subsequent request hits KV
  global.fetch = async () => new Response(JSON.stringify({
    videoIds: ['DS-raAyMxl4'],
    videoId: 'DS-raAyMxl4',
    available: true,
    cached: false,
    quotaExceeded: false,
    validationResult: 'verified'
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const missRes = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/candidate-videos?title=Test%20Song&artist=Test%20Artist'),
    env: { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
  });
  assert.equal(missRes.status, 200);
  assert.equal(missRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-STORED');
  assert.equal(kvStore.size, 1);

  global.fetch = async () => { throw new Error('Should not hit Render on KV hit'); };
  const hitRes = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/candidate-videos?title=Test%20Song&artist=Test%20Artist'),
    env: { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
  });
  assert.equal(hitRes.status, 200);
  assert.equal(hitRes.headers.get('X-AuraBeat-Cache'), 'HIT-KV');
});

test('Stage C #3: Cloudflare KV keys truncate by UTF-8 bytes (<=480B) and maintain version-tag parity with backend', async () => {
  const { buildYtKvKey, truncateUtf8Bytes, extractKvVersionTags } = await import(pathToFileURL(PROXY_FILE).href);
  const enc = new TextEncoder();

  // Long Indic title (3 bytes per codepoint in UTF-8)
  const longKannada = 'ನನ್ನ ಪ್ರೀತಿಯ ಹಾಡು '.repeat(40);
  const key = buildYtKvKey(longKannada, 'ಎಸ್ ಪಿ ಬಾಲಸುಬ್ರಹ್ಮಣ್ಯಂ');
  assert.ok(key && enc.encode(key).byteLength <= 480, `KV key must stay <= 480 UTF-8 bytes (got ${enc.encode(key).byteLength})`);
  assert.equal(truncateUtf8Bytes('ಅ'.repeat(200), 10).length, 3, 'Must not split multi-byte UTF-8 codepoints');

  // Exact canonical version-tag parity with server/lyricsService.js extractVersionTags
  const samples = [
    'Song (Unplugged)',
    'Song (Acoustic)',
    'Song (Karaoke)',
    'Song (Minus One)',
    'Song (Slowed + Reverb)',
    'Song (Club Mix)',
    'Song (Bootleg)',
    'Song (Nightcore)',
    'Song (Sped Up)',
    'Song (Tribute)',
    'Song (Demo)',
    'Song (Reprise)',
    'Song (Club Edit)',
    'Song (Dub)',
    'Song (Sad Version)',
    'Song (Female Version)',
    'Song (Male Version)',
    'Song (Lo-Fi)'
  ];
  for (const s of samples) {
    const backendTags = [...extractVersionTags(s)].sort().join(',');
    const kvTags = extractKvVersionTags(s);
    assert.equal(kvTags, backendTags, `Version tag mismatch for "${s}": kv="${kvTags}" vs backend="${backendTags}"`);
  }
  assert.equal(extractKvVersionTags('Kesariya (Unplugged)'), 'acoustic');
  assert.equal(extractKvVersionTags('Kesariya (Acoustic)'), 'acoustic');
  assert.equal(extractKvVersionTags('Tum Hi Ho (Karaoke)'), 'instrumental');
  assert.equal(extractKvVersionTags('Tum Hi Ho (Instrumental)'), 'instrumental');
  assert.ok(buildYtKvKey('Kesariya (Unplugged)', 'Arijit').endsWith('|acoustic'));
  assert.ok(buildYtKvKey('Tum Hi Ho (Karaoke)', 'Arijit').endsWith('|instrumental'));
});

test('Stage C #4: Proxy handles upstream timeout (504), 403 Cloudflare challenge (JSON), normal 403 passthrough, and 204/304 null-body statuses', async (t) => {
  const { onRequest } = await import(pathToFileURL(PROXY_FILE).href);
  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });

  // 1. Upstream timeout returns 504 BACKEND_TIMEOUT JSON
  global.fetch = async (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      reject(err);
    });
  });
  const timeoutRes = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/health'),
    env: { PROXY_SECRET: 's', __TEST_UPSTREAM_TIMEOUT_MS: 25 }
  });
  assert.equal(timeoutRes.status, 504);
  assert.equal((await timeoutRes.json()).code, 'BACKEND_TIMEOUT');

  // 2. 403 Cloudflare Managed Challenge HTML normalizes to structured JSON BACKEND_CHALLENGE
  global.fetch = async () => new Response('<!DOCTYPE html><title>Just a moment...</title>', {
    status: 403,
    headers: { 'Content-Type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge' }
  });
  const chal403Res = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/playlist', { method: 'POST', body: '{}' }),
    env: { PROXY_SECRET: 's' }
  });
  assert.equal(chal403Res.status, 403);
  assert.equal((await chal403Res.json()).code, 'BACKEND_CHALLENGE');

  // 3. Normal non-challenge 403 text/plain passes through without being labeled BACKEND_CHALLENGE
  global.fetch = async () => new Response('Forbidden', {
    status: 403,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
  const normal403Res = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/candidate-videos/invalidate', { method: 'POST', body: '{}' }),
    env: { PROXY_SECRET: 's' }
  });
  assert.equal(normal403Res.status, 403);
  assert.equal(await normal403Res.text(), 'Forbidden');

  // 4. Null-body statuses (204, 304) succeed without throwing Response body TypeError
  for (const status of [204, 304]) {
    global.fetch = async () => new Response(null, { status });
    const nbRes = await onRequest({
      request: new Request('https://joyson-music.pages.dev/api/candidate-videos?title=Empty&artist=Artist'),
      env: { PROXY_SECRET: 's' }
    });
    assert.equal(nbRes.status, status);
  }
});
