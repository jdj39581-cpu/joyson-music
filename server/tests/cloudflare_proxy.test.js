const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.NODE_ENV = 'test';

const app = require('../index');

const PROXY_FILE = path.resolve(__dirname, '../../functions/api/[[path]].js');

test('Cloudflare Pages Function proxy: fixed backend, header overwrite, redirect manual & multi Set-Cookie preservation', async (t) => {
  const { onRequest, buildProxyTargetUrl, FIXED_BACKEND_ORIGIN } = await import(pathToFileURL(PROXY_FILE).href);
  assert.equal(FIXED_BACKEND_ORIGIN, 'https://joyson-music.onrender.com');

  // 1. Strict target URL locking: only /api/* on fixed Render origin allowed
  assert.equal(buildProxyTargetUrl('https://aurabeat.pages.dev/not-api'), null);
  assert.equal(buildProxyTargetUrl('https://aurabeat.pages.dev//evil.com/api/health'), null);
  const okUrl = buildProxyTargetUrl('https://aurabeat.pages.dev/api/auth/me?foo=bar');
  assert.equal(okUrl.targetUrl.toString(), 'https://joyson-music.onrender.com/api/auth/me?foo=bar');
  assert.equal(okUrl.targetUrl.origin, FIXED_BACKEND_ORIGIN);

  // 2. Non-/api/* returns 404 without calling fetch
  const origFetch = global.fetch;
  let fetchCalled = false;
  global.fetch = async () => {
    fetchCalled = true;
    throw new Error('Should not be called');
  };
  t.after(() => {
    global.fetch = origFetch;
  });
  const notApiRes = await onRequest({
    request: new Request('https://aurabeat.pages.dev/etc/passwd'),
    env: { PROXY_SECRET: 'real-proxy-secret' }
  });
  assert.equal(notApiRes.status, 404);
  assert.equal(fetchCalled, false);

  // 3. Overwrites client-supplied X-Proxy-Secret / X-Client-IP / X-Forwarded-*, uses CF-Connecting-IP,
  //    sets redirect: 'manual', and preserves multiple Set-Cookie headers independently + 302 Location.
  let capturedUrl = '';
  let capturedOpts = null;
  global.fetch = async (url, opts) => {
    capturedUrl = url;
    capturedOpts = opts;
    const h = new Headers();
    h.append('Set-Cookie', 'aurabeat_sid=abc.def; Path=/; HttpOnly; SameSite=Lax; Secure');
    h.append('Set-Cookie', 'aurabeat_guest=g123.sig; Path=/; HttpOnly; SameSite=Lax; Secure');
    h.set('Location', 'https://accounts.google.com/o/oauth2/v2/auth?state=xyz123');
    h.set('Content-Type', 'application/json');
    return new Response(null, { status: 302, statusText: 'Found', headers: h });
  };

  const clientHeaders = new Headers({
    'x-proxy-secret': 'spoofed-secret',
    'x-client-ip': '1.2.3.4',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'http',
    'x-forwarded-for': '9.9.9.9',
    'CF-Connecting-IP': '203.0.113.42',
    'accept': 'application/json'
  });

  const proxyRes = await onRequest({
    request: new Request('https://aurabeat.pages.dev/api/auth/google/login?test=1', {
      method: 'GET',
      headers: clientHeaders
    }),
    env: { PROXY_SECRET: 'real-proxy-secret' }
  });

  assert.equal(capturedUrl, 'https://joyson-music.onrender.com/api/auth/google/login?test=1');
  assert.equal(capturedOpts.redirect, 'manual');
  assert.equal(capturedOpts.headers.get('x-proxy-secret'), 'real-proxy-secret');
  assert.equal(capturedOpts.headers.get('x-client-ip'), '203.0.113.42');
  assert.equal(capturedOpts.headers.get('x-forwarded-host'), 'aurabeat.pages.dev');
  assert.equal(capturedOpts.headers.get('x-forwarded-proto'), 'https');
  assert.equal(capturedOpts.headers.get('x-forwarded-for'), null);
  assert.equal(capturedOpts.headers.get('accept'), 'application/json');

  assert.equal(proxyRes.status, 302);
  assert.equal(proxyRes.headers.get('Location'), 'https://accounts.google.com/o/oauth2/v2/auth?state=xyz123');
  const outCookies = proxyRes.headers.getSetCookie();
  assert.equal(outCookies.length, 2, 'Both Set-Cookie headers must be preserved independently');
  assert.ok(outCookies[0].includes('aurabeat_sid=abc.def'));
  assert.ok(outCookies[1].includes('aurabeat_guest=g123.sig'));

  // 4. Strips client-supplied x-proxy-secret / x-client-ip even when env lacks PROXY_SECRET / CF-Connecting-IP
  await onRequest({
    request: new Request('https://aurabeat.pages.dev/api/health', {
      headers: { 'x-proxy-secret': 'spoofed', 'x-client-ip': '1.2.3.4' }
    }),
    env: {}
  });
  assert.equal(capturedOpts.headers.get('x-proxy-secret'), null);
  assert.equal(capturedOpts.headers.get('x-client-ip'), null);

  // 5. Upstream network failure returns safe 502 JSON without leaking internals
  global.fetch = async () => {
    throw new Error('connect ETIMEDOUT secret-internal-host');
  };
  const errRes = await onRequest({
    request: new Request('https://aurabeat.pages.dev/api/health'),
    env: { PROXY_SECRET: 'real-proxy-secret' }
  });
  assert.equal(errRes.status, 502);
  const errBody = await errRes.json();
  assert.equal(errBody.code, 'BACKEND_UNAVAILABLE');
  assert.ok(!JSON.stringify(errBody).includes('secret-internal-host'));
});

test('Render backend security hardening: ALLOWED_ORIGINS CORS, OAuth redirect/returnUrl allowlist & PROXY_SECRET IP trust', async (t) => {
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  const prevProxySecret = process.env.PROXY_SECRET;
  const prevGoogleClient = process.env.GOOGLE_CLIENT_ID;
  const prevGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;
  const prevGoogleRedirect = process.env.GOOGLE_REDIRECT_URI;

  process.env.ALLOWED_ORIGINS = 'https://aurabeat.pages.dev,https://joyson-music.onrender.com';
  process.env.PROXY_SECRET = 'super-secret-proxy-token-123';
  process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
  process.env.GOOGLE_REDIRECT_URI = 'https://joyson-music.onrender.com/api/auth/google/callback';

  t.after(() => {
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS; else process.env.ALLOWED_ORIGINS = prevAllowed;
    if (prevProxySecret === undefined) delete process.env.PROXY_SECRET; else process.env.PROXY_SECRET = prevProxySecret;
    if (prevGoogleClient === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevGoogleClient;
    if (prevGoogleSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevGoogleSecret;
    if (prevGoogleRedirect === undefined) delete process.env.GOOGLE_REDIRECT_URI; else process.env.GOOGLE_REDIRECT_URI = prevGoogleRedirect;
  });

  const {
    isAllowedOrigin,
    isTrustedProxyRequest,
    getClientIp,
    resolveGoogleRedirectUri,
    resolveAllowedReturnUrl
  } = app._securityHelpers;

  // 1. Origin allowlist
  assert.equal(isAllowedOrigin('https://aurabeat.pages.dev'), true);
  assert.equal(isAllowedOrigin('https://joyson-music.onrender.com'), true);
  assert.equal(isAllowedOrigin('http://localhost:5173'), true);
  assert.equal(isAllowedOrigin('https://evil.example'), false);

  // 2. PROXY_SECRET constant-time check & trusted client IP
  const untrustedReq = { headers: { 'x-proxy-secret': 'wrong', 'x-client-ip': '203.0.113.99' }, ip: '10.0.0.1' };
  const trustedReq = { headers: { 'x-proxy-secret': 'super-secret-proxy-token-123', 'x-client-ip': '203.0.113.99' }, ip: '10.0.0.1' };
  const badIpReq = { headers: { 'x-proxy-secret': 'super-secret-proxy-token-123', 'x-client-ip': 'not-an-ip;rm' }, ip: '10.0.0.1' };
  assert.equal(isTrustedProxyRequest(untrustedReq), false);
  assert.equal(getClientIp(untrustedReq), '10.0.0.1');
  assert.equal(isTrustedProxyRequest(trustedReq), true);
  assert.equal(getClientIp(trustedReq), '203.0.113.99');
  assert.equal(getClientIp(badIpReq), '10.0.0.1');

  // 3. Google redirect URI: proxied allowlisted origin keeps callback on pages.dev; direct Render stays on Render
  const proxiedPagesReq = {
    headers: {
      'x-proxy-secret': 'super-secret-proxy-token-123',
      'x-forwarded-host': 'aurabeat.pages.dev',
      'x-forwarded-proto': 'https',
      referer: 'https://evil.example/phish'
    },
    get: (k) => (k.toLowerCase() === 'host' ? 'joyson-music.onrender.com' : ''),
    protocol: 'https'
  };
  assert.equal(resolveGoogleRedirectUri(proxiedPagesReq), 'https://aurabeat.pages.dev/api/auth/google/callback');
  // Open-redirect Referer MUST be rejected & replaced with allowlisted origin
  assert.equal(resolveAllowedReturnUrl(proxiedPagesReq), 'https://aurabeat.pages.dev/');

  const spoofedProxyReq = {
    headers: {
      'x-proxy-secret': 'wrong',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'https',
      referer: 'https://evil.example/phish'
    },
    get: (k) => (k.toLowerCase() === 'host' ? 'joyson-music.onrender.com' : ''),
    protocol: 'https'
  };
  assert.equal(resolveGoogleRedirectUri(spoofedProxyReq), 'https://joyson-music.onrender.com/api/auth/google/callback');
  assert.equal(resolveAllowedReturnUrl(spoofedProxyReq), 'https://joyson-music.onrender.com/');

  // 4. Live HTTP CORS check: allowlisted origin gets ACAO; untrusted origin does NOT
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const allowedCorsRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'https://aurabeat.pages.dev' }
  });
  assert.equal(allowedCorsRes.status, 200);
  assert.equal(allowedCorsRes.headers.get('access-control-allow-origin'), 'https://aurabeat.pages.dev');
  assert.equal(allowedCorsRes.headers.get('access-control-allow-credentials'), 'true');

  const blockedCorsRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'https://evil.example' }
  });
  assert.equal(blockedCorsRes.status, 200);
  assert.equal(blockedCorsRes.headers.get('access-control-allow-origin'), null);

  // 5. /api/auth/google/login redirect_uri uses allowlisted proxied origin
  const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/google/login`, {
    redirect: 'manual',
    headers: {
      'x-proxy-secret': 'super-secret-proxy-token-123',
      'x-forwarded-host': 'aurabeat.pages.dev',
      'x-forwarded-proto': 'https',
      'referer': 'https://evil.example/attack'
    }
  });
  assert.equal(loginRes.status, 302);
  const loc = new URL(loginRes.headers.get('location'));
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://aurabeat.pages.dev/api/auth/google/callback');
});

test('Final security hardening: production loopback rejection, double-slash normalization, POST/PATCH/PUT body forwarding & empty PROXY_SECRET fail-closed', async (t) => {
  const { onRequest } = await import(pathToFileURL(PROXY_FILE).href);
  const {
    isAllowedOrigin,
    isTrustedProxyRequest,
    getClientIp,
    resolveAllowedReturnUrl
  } = app._securityHelpers;

  const prevEnv = process.env.NODE_ENV;
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  const prevProxySecret = process.env.PROXY_SECRET;
  const origFetch = global.fetch;

  process.env.ALLOWED_ORIGINS = 'https://aurabeat.pages.dev,https://joyson-music.onrender.com';

  t.after(() => {
    process.env.NODE_ENV = prevEnv;
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS; else process.env.ALLOWED_ORIGINS = prevAllowed;
    if (prevProxySecret === undefined) delete process.env.PROXY_SECRET; else process.env.PROXY_SECRET = prevProxySecret;
    global.fetch = origFetch;
  });

  // 1. Production loopback-origin rejection (while dev mode still allows loopback)
  assert.equal(isAllowedOrigin('http://localhost:5173'), true);
  process.env.NODE_ENV = 'production';
  assert.equal(isAllowedOrigin('http://localhost:5173'), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:9999'), false);
  assert.equal(isAllowedOrigin('https://aurabeat.pages.dev'), true);

  const loopbackReturnReq = {
    headers: { referer: 'http://localhost:9999/steal' },
    get: (k) => (k.toLowerCase() === 'host' ? 'joyson-music.onrender.com' : ''),
    protocol: 'https'
  };
  assert.equal(resolveAllowedReturnUrl(loopbackReturnReq), 'https://joyson-music.onrender.com/');

  // Live HTTP CORS check in production rejects loopback origin
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const prodLoopbackCors = await origFetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'http://localhost:5173' }
  });
  assert.equal(prodLoopbackCors.status, 200);
  assert.equal(prodLoopbackCors.headers.get('access-control-allow-origin'), null);

  // 2. Double-slash return URL normalization & external Referer rejection
  const doubleSlashReq = {
    headers: { referer: 'https://aurabeat.pages.dev//evil.com?next=x#hash' },
    get: (k) => (k.toLowerCase() === 'host' ? 'joyson-music.onrender.com' : ''),
    protocol: 'https'
  };
  assert.equal(resolveAllowedReturnUrl(doubleSlashReq), 'https://aurabeat.pages.dev/evil.com');

  const tripleSlashReq = {
    headers: { referer: 'https://aurabeat.pages.dev///app/home' },
    get: (k) => (k.toLowerCase() === 'host' ? 'joyson-music.onrender.com' : ''),
    protocol: 'https'
  };
  assert.equal(resolveAllowedReturnUrl(tripleSlashReq), 'https://aurabeat.pages.dev/app/home');

  const externalDoubleSlashReq = {
    headers: { referer: 'https://evil.example//phish' },
    get: (k) => (k.toLowerCase() === 'host' ? 'joyson-music.onrender.com' : ''),
    protocol: 'https'
  };
  assert.equal(resolveAllowedReturnUrl(externalDoubleSlashReq), 'https://joyson-music.onrender.com/');

  // 3. PROXY_SECRET unset/empty fail-closed behavior
  delete process.env.PROXY_SECRET;
  const noSecretReq = { headers: { 'x-proxy-secret': 'anything', 'x-client-ip': '203.0.113.5' }, ip: '10.0.0.2' };
  assert.equal(isTrustedProxyRequest(noSecretReq), false);
  assert.equal(getClientIp(noSecretReq), '10.0.0.2');

  process.env.PROXY_SECRET = '   ';
  const blankSecretReq = { headers: { 'x-proxy-secret': '   ', 'x-client-ip': '203.0.113.6' }, ip: '10.0.0.3' };
  assert.equal(isTrustedProxyRequest(blankSecretReq), false);
  assert.equal(getClientIp(blankSecretReq), '10.0.0.3');

  // 4. POST / PATCH / PUT request body forwarding through Pages proxy (and undefined body on GET/HEAD)
  for (const method of ['POST', 'PATCH', 'PUT']) {
    let seenMethod = '';
    let seenBodyText = '';
    let seenContentType = '';
    let seenRedirect = '';
    const payload = JSON.stringify({ method, sample: 'aurabeat-test' });
    global.fetch = async (url, opts) => {
      seenMethod = opts.method;
      seenContentType = opts.headers.get('content-type') || '';
      seenRedirect = opts.redirect;
      seenBodyText = opts.body ? await new Response(opts.body).text() : '';
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    };

    const res = await onRequest({
      request: new Request('https://aurabeat.pages.dev/api/auth/preferences', {
        method,
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
        body: payload
      }),
      env: { PROXY_SECRET: 'test-secret' }
    });
    assert.equal(res.status, 200);
    assert.equal(seenMethod, method);
    assert.equal(seenContentType, 'application/json');
    assert.equal(seenRedirect, 'manual');
    assert.equal(seenBodyText, payload);
  }

  for (const method of ['GET', 'HEAD']) {
    let seenBody = 'unset';
    global.fetch = async (url, opts) => {
      seenBody = opts.body;
      return new Response(null, { status: 200 });
    };
    const res = await onRequest({
      request: new Request('https://aurabeat.pages.dev/api/health', { method }),
      env: { PROXY_SECRET: 'test-secret' }
    });
    assert.equal(res.status, 200);
    assert.equal(seenBody, undefined);
  }
});

test('Stage 2 Cloudflare Workers KV shared YouTube cache: hit, miss, populate, invalidation sync, quota exhaustion & missing KV fallback', async (t) => {
  const { onRequest, buildYtKvKey } = await import(pathToFileURL(PROXY_FILE).href);
  const origFetch = global.fetch;

  const store = new Map();
  let pendingBg = [];
  const createContext = (request, env) => ({
    request,
    env,
    waitUntil: (p) => pendingBg.push(p)
  });
  const flushBg = async () => {
    await Promise.all(pendingBg);
    pendingBg = [];
  };

  const mockKv = {
    get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); }
  };

  t.after(() => {
    global.fetch = origFetch;
  });

  // 1. Key normalization keeps studio vs remix separate & strips noise tags
  assert.equal(
    buildYtKvKey('Sanam Re (Official Video)', 'Mithoon, Arijit Singh'),
    buildYtKvKey('Sanam Re (From "Sanam Re") [4K]', 'Mithoon & Arijit Singh')
  );
  assert.notEqual(
    buildYtKvKey('Kesariya', 'Arijit Singh'),
    buildYtKvKey('Kesariya (Remix)', 'Arijit Singh')
  );

  // 2. Cache MISS -> calls Render -> populates shared KV asynchronously
  let upstreamCalls = 0;
  global.fetch = async () => {
    upstreamCalls++;
    return new Response(
      JSON.stringify({
        videoIds: ['dQw4w9WgXcQ', 'abc123DEF45'],
        videoId: 'dQw4w9WgXcQ',
        available: true,
        cached: false,
        quotaExceeded: false
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const missRes = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos?title=Sanam%20Re&artist=Mithoon%2C%20Arijit%20Singh'),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(missRes.status, 200);
  assert.equal(missRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-STORED');
  assert.equal(upstreamCalls, 1);
  // Single-read write already completed synchronously before returning (no waitUntil clone race!)
  assert.equal(store.size, 1);
  const missBody = await missRes.json();
  assert.deepEqual(missBody.videoIds, ['dQw4w9WgXcQ', 'abc123DEF45']);
  assert.equal(missBody.available, true);

  // 3. Cache HIT (even when upstream would fail / quota exhausted!) -> serves directly from KV with 0 Render calls
  global.fetch = async () => {
    throw new Error('Upstream should NOT be called on KV hit');
  };
  const hitRes = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos?title=Sanam%20Re%20%5BOfficial%20Audio%5D&artist=Mithoon'),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(hitRes.status, 200);
  assert.equal(hitRes.headers.get('X-AuraBeat-Cache'), 'HIT-KV');
  const hitBody = await hitRes.json();
  assert.equal(hitBody.available, true);
  assert.equal(hitBody.cached, true);
  assert.equal(hitBody.cacheStatus, 'edge_kv_hit');
  assert.deepEqual(hitBody.videoIds, ['dQw4w9WgXcQ', 'abc123DEF45']);

  // 4. Quota-exceeded response for an UNCACHED track must NEVER be cached in KV
  global.fetch = async () => new Response(
    JSON.stringify({
      videoIds: [],
      videoId: null,
      available: false,
      quotaExceeded: true,
      dailyQuotaExceeded: true,
      reason: 'YOUTUBE_QUOTA_EXCEEDED'
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
  const quotaRes = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos?title=BrandNewUncachedSong&artist=NewArtist'),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(quotaRes.status, 200);
  assert.equal(quotaRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-SKIPPED');
  const quotaBody = await quotaRes.json();
  assert.equal(quotaBody.quotaExceeded, true);
  await flushBg();
  assert.equal(store.has(buildYtKvKey('BrandNewUncachedSong', 'NewArtist')), false, 'Quota failure must NEVER poison KV');

  // Empty-videoIds non-quota response is also skipped cleanly
  global.fetch = async () => new Response(
    JSON.stringify({ videoIds: [], videoId: null, available: false, quotaExceeded: false }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
  const emptyRes = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos?title=NoVideoFoundTrack&artist=Nobody'),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-SKIPPED');
  assert.equal(store.has(buildYtKvKey('NoVideoFoundTrack', 'Nobody')), false);

  // Original upstream headers & status are preserved on GET /api/candidate-videos
  global.fetch = async () => new Response(
    JSON.stringify({ videoIds: ['hdr123ABC45'], available: true, quotaExceeded: false }),
    { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Render-Origin-Server': 'Render' } }
  );
  const hdrRes = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos?title=HeaderCheckSong&artist=Tester'),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(hdrRes.status, 200);
  assert.equal(hdrRes.headers.get('X-Render-Origin-Server'), 'Render');
  assert.equal(hdrRes.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(hdrRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-STORED');

  // 5. Invalidating a bad video ID removes only that ID (preserving remaining candidate), then deletes entry when empty
  global.fetch = async () => new Response(JSON.stringify({ success: true, evicted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const inv1 = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos/invalidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Sanam Re', artist: 'Mithoon', videoId: 'dQw4w9WgXcQ' })
      }),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(inv1.status, 200);
  await flushBg();
  const after1 = JSON.parse(store.get(buildYtKvKey('Sanam Re', 'Mithoon')));
  assert.deepEqual(after1.videoIds, ['abc123DEF45']);

  // Backend 400 must NOT mutate KV
  global.fetch = async () => new Response(JSON.stringify({ error: 'bad request' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  const invBad = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos/invalidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Sanam Re', artist: 'Mithoon', videoId: 'abc123DEF45' })
      }),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  assert.equal(invBad.status, 400);
  await flushBg();
  assert.equal(store.has(buildYtKvKey('Sanam Re', 'Mithoon')), true);

  // Removing the last valid ID deletes the KV entry cleanly
  global.fetch = async () => new Response(JSON.stringify({ success: true, evicted: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos/invalidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Sanam Re', artist: 'Mithoon', videoId: 'abc123DEF45' })
      }),
      { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' }
    )
  );
  await flushBg();
  assert.equal(store.has(buildYtKvKey('Sanam Re', 'Mithoon')), false);

  // 6. Missing KV binding OR throwing KV read gracefully falls through to Render
  global.fetch = async () => new Response(JSON.stringify({ videoIds: ['xyz987ABC12'], available: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const noKvRes = await onRequest(
    createContext(
      new Request('https://joyson-vibes.com/api/candidate-videos?title=NoKvSong&artist=Artist'),
      { PROXY_SECRET: 's' }
    )
  );
  assert.equal(noKvRes.status, 200);
  assert.equal(noKvRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-UNBOUND');
  assert.deepEqual((await noKvRes.json()).videoIds, ['xyz987ABC12']);

  const brokenKv = {
    get: async () => { throw new Error('KV quota exceeded'); },
    put: async () => { throw new Error('KV write limit reached'); }
  };
  const origConsoleError = console.error;
  const loggedErrors = [];
  console.error = (...args) => loggedErrors.push(args.join(' '));
  try {
    const brokenKvRes = await onRequest(
      createContext(
        new Request('https://joyson-vibes.com/api/candidate-videos?title=BrokenKvSong&artist=Artist'),
        { YT_CACHE_KV: brokenKv, PROXY_SECRET: 's' }
      )
    );
    assert.equal(brokenKvRes.status, 200);
    assert.equal(brokenKvRes.headers.get('X-AuraBeat-Cache'), 'MISS-KV-ERROR');
    assert.deepEqual((await brokenKvRes.json()).videoIds, ['xyz987ABC12']);
    assert.ok(loggedErrors.some(msg => msg.includes('YT KV read failed')));
    assert.ok(loggedErrors.some(msg => msg.includes('YT KV write failed')));
  } finally {
    console.error = origConsoleError;
  }

  // 7. Upstream non-JSON 429 / Cloudflare Managed Challenge HTML is normalized to structured JSON
  global.fetch = async () => new Response(
    '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>window._cf_chl_opt</body></html>',
    {
      status: 429,
      headers: {
        'Content-Type': 'text/html; charset=UTF-8',
        'Retry-After': '15'
      }
    }
  );
  const chalRes = await onRequest(
    createContext(
      new Request('https://joyson-music.pages.dev/api/auth/me'),
      { PROXY_SECRET: 's' }
    )
  );
  assert.equal(chalRes.status, 429);
  assert.equal(chalRes.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(chalRes.headers.get('Retry-After'), '15');
  const chalBody = await chalRes.json();
  assert.equal(chalBody.code, 'BACKEND_CHALLENGE');
  assert.equal(chalBody.retryAfter, 15);
  assert.equal(chalBody.error, 'Our music server is temporarily unavailable. Please try again shortly.');

  global.fetch = async () => new Response('Too Many Requests', {
    status: 429,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
  const plain429Res = await onRequest(
    createContext(
      new Request('https://joyson-music.pages.dev/api/health'),
      { PROXY_SECRET: 's' }
    )
  );
  assert.equal(plain429Res.status, 429);
  const plain429Body = await plain429Res.json();
  assert.equal(plain429Body.code, 'BACKEND_RATE_LIMITED');
  assert.equal(plain429Body.error, 'Our music server is temporarily unavailable. Please try again shortly.');

  // 8. cf-mitigated: challenge header reliably triggers BACKEND_CHALLENGE even for non-matching body or JSON content-type
  global.fetch = async () => new Response('Blocked by edge', {
    status: 429,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'cf-mitigated': 'challenge'
    }
  });
  const cfHeaderRes = await onRequest(
    createContext(
      new Request('https://joyson-music.pages.dev/api/playlist', { method: 'POST', body: JSON.stringify({ mood: 'hi' }) }),
      { PROXY_SECRET: 's' }
    )
  );
  assert.equal(cfHeaderRes.status, 429);
  const cfHeaderBody = await cfHeaderRes.json();
  assert.equal(cfHeaderBody.code, 'BACKEND_CHALLENGE');
  assert.equal(cfHeaderBody.error, 'Our music server is temporarily unavailable. Please try again shortly.');

  global.fetch = async () => new Response(JSON.stringify({ msg: 'edge' }), {
    status: 503,
    headers: {
      'Content-Type': 'application/json',
      'cf-mitigated': 'challenge'
    }
  });
  const cfJsonRes = await onRequest(
    createContext(
      new Request('https://joyson-music.pages.dev/api/health'),
      { PROXY_SECRET: 's' }
    )
  );
  assert.equal(cfJsonRes.status, 503);
  const cfJsonBody = await cfJsonRes.json();
  assert.equal(cfJsonBody.code, 'BACKEND_CHALLENGE');
});
