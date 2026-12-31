const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.NODE_ENV = 'test';

const PROJECT_DIR = path.resolve(__dirname, '../..');
const PROXY_FILE = path.join(PROJECT_DIR, 'functions/api/[[path]].js');
const REAL_STORE_PATH = path.join(PROJECT_DIR, 'server', 'data', 'store.json');
const app = require('../index');
const { parseSpotifyPlaylistId, resolveSpotifyShortlink, getSpotifyPlaylist } = require('../spotify');
const { sanitizePreferencesPatch, loadStoreFromPath, saveStoreToPath, buildStoreTempPath } = require('../userStore');

async function startTestServer(t) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('Stage A #1: KV invalidation only runs when backend confirms evicted === true, and foreign Origin is blocked', async (t) => {
  const { onRequest, buildYtKvKey } = await import(pathToFileURL(PROXY_FILE).href);
  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });

  const kvKey = buildYtKvKey('Sanam Re', 'Mithoon');
  const kvStore = new Map([[kvKey, JSON.stringify({ videoIds: ['DS-raAyMxl4', 'p9HagleRgYk'], savedAt: Date.now() })]]);
  const pendingBg = [];
  const mockKv = {
    get: async (k) => (kvStore.has(k) ? JSON.parse(kvStore.get(k)) : null),
    put: async (k, v) => { kvStore.set(k, v); },
    delete: async (k) => { kvStore.delete(k); }
  };

  // evicted: false must NOT mutate KV even with HTTP 200
  global.fetch = async () => new Response(JSON.stringify({ success: true, evicted: false }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
  const noEvictRes = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/candidate-videos/invalidate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Sanam Re', artist: 'Mithoon', videoId: 'DS-raAyMxl4' })
    }),
    env: { YT_CACHE_KV: mockKv, PROXY_SECRET: 's' },
    waitUntil: (p) => pendingBg.push(p)
  });
  assert.equal(noEvictRes.status, 200);
  await Promise.all(pendingBg);
  assert.deepEqual(JSON.parse(kvStore.get(kvKey)).videoIds, ['DS-raAyMxl4', 'p9HagleRgYk']);

  // Backend rejects disallowed Origin on /api/candidate-videos/invalidate with 403
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://joyson-music.pages.dev';
  t.after(() => { process.env.ALLOWED_ORIGINS = prevAllowed; });

  const baseUrl = await startTestServer(t);
  const forbiddenRes = await origFetch(`${baseUrl}/api/candidate-videos/invalidate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.example.com'
    },
    body: JSON.stringify({ title: 'Sanam Re', artist: 'Mithoon', videoId: 'DS-raAyMxl4' })
  });
  assert.equal(forbiddenRes.status, 403);
  assert.equal((await forbiddenRes.json()).code, 'ORIGIN_NOT_ALLOWED');
});

test('Stage A #2: Spotify shortlink SSRF blocks HTTP downgrade, ports, credentials, IPv6, redirect loops & swallows nothing', async () => {
  const blockedTargets = [
    'http://169.254.169.254/latest/meta-data/',
    'https://127.0.0.1/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'https://[::1]/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'https://open.spotify.com:80/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'https://open.spotify.com:8443/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'https://user:pass@open.spotify.com/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'http://open.spotify.com/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'https://open.spotify.com.evil.com/playlist/37i9dQZF1DX0XUfTFmNBRM',
    'https://evil.example.com/open.spotify.com/playlist/37i9dQZF1DX0XUfTFmNBRM',
    '//evil.com/playlist/37i9dQZF1DX0XUfTFmNBRM'
  ];

  for (const location of blockedTargets) {
    const httpClient = { head: async () => ({ headers: { location } }) };
    await assert.rejects(
      resolveSpotifyShortlink('https://spotify.link/abc123', { httpClient }),
      /Blocked unsafe redirect/,
      `Expected redirect target to be blocked: ${location}`
    );
    await assert.rejects(
      parseSpotifyPlaylistId('https://spotify.link/abc123', { httpClient }),
      (err) => err && err.statusCode === 400 && err.code === 'INVALID_SPOTIFY_URL'
    );
  }

  // Initial non-HTTPS shortlink is rejected immediately
  await assert.rejects(
    resolveSpotifyShortlink('http://spotify.link/abc123', { httpClient: { head: async () => { throw new Error('Must not fetch'); } } }),
    /Disallowed Spotify short link host/
  );

  // Redirect loop exceeding 5 hops fails cleanly
  let hopCount = 0;
  const loopClient = {
    head: async () => {
      hopCount++;
      return { headers: { location: `https://spotify.link/hop-${hopCount}` } };
    }
  };
  await assert.rejects(
    resolveSpotifyShortlink('https://spotify.link/start', { httpClient: loopClient }),
    /Too many redirects/
  );
  assert.equal(hopCount, 5);

  // getSpotifyPlaylist must NOT silently swallow unsafe shortlink redirects
  await assert.rejects(
    getSpotifyPlaylist('http://spotify.link/unsafe'),
    (err) => err && err.statusCode === 400 && err.code === 'INVALID_SPOTIFY_URL'
  );

  // Legitimate HTTPS redirect to open.spotify.com/playlist/<id> succeeds
  const okHttp = {
    head: async () => ({ headers: { location: 'https://open.spotify.com/playlist/37i9dQZF1DX0XUfTFmNBRM' } })
  };
  assert.equal(
    await parseSpotifyPlaylistId('https://spotify.link/valid', { httpClient: okHttp }),
    '37i9dQZF1DX0XUfTFmNBRM'
  );
});

test('Stage A #3: Google link token uses URL fragment and real HTTP lockout enforces 401x4 -> 429 -> 400, expiry & success', async (t) => {
  const indexSrc = fs.readFileSync(path.join(PROJECT_DIR, 'server/index.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');

  // Server redirects link token in #fragment (never ?query); client reads hash & wipes URL
  assert.ok(indexSrc.includes('`${cleanReturn}#google_link_token='));
  assert.ok(!indexSrc.includes('`${cleanReturn}?google_link_token='));
  assert.ok(appSrc.includes('const rawHash = window.location.hash || "";'));
  assert.ok(appSrc.includes('hashParams.get("google_link_token")'));
  assert.ok(appSrc.includes('window.history.replaceState(null, "", window.location.pathname)'));

  // Backup real store.json so test user never persists on disk
  const hadStore = fs.existsSync(REAL_STORE_PATH);
  const originalStore = hadStore ? fs.readFileSync(REAL_STORE_PATH) : null;
  t.after(() => {
    if (hadStore && originalStore) {
      fs.writeFileSync(REAL_STORE_PATH, originalStore);
    } else if (!hadStore && fs.existsSync(REAL_STORE_PATH)) {
      fs.unlinkSync(REAL_STORE_PATH);
    }
  });

  const baseUrl = await startTestServer(t);
  const email = `lockout_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`;
  const realPassword = 'CorrectPassword123!';

  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Lockout User', email, password: realPassword })
  });
  assert.equal(signupRes.status, 201);
  const signupData = await signupRes.json();
  const userId = signupData.user.id;
  const { pendingGoogleLinks } = app._securityHelpers;

  // 1. Attempts 1–4 return 401; attempt 5 returns 429 GOOGLE_LINK_LOCKED; attempt 6 returns 400 expired
  const lockToken = `tok_lock_${Date.now()}`;
  pendingGoogleLinks.set(lockToken, {
    targetUserId: userId,
    googleSub: 'sub_lock_1',
    email,
    name: 'Lockout User',
    avatarUrl: null,
    attempts: 0,
    createdAt: Date.now()
  });

  for (let i = 1; i <= 4; i++) {
    const r = await fetch(`${baseUrl}/api/auth/google/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ linkToken: lockToken, password: 'WrongPassword!' })
    });
    assert.equal(r.status, 401, `Wrong password attempt ${i} must return 401`);
  }

  const r5 = await fetch(`${baseUrl}/api/auth/google/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkToken: lockToken, password: 'WrongPassword!' })
  });
  assert.equal(r5.status, 429, 'Attempt 5 must lock token and return 429');
  assert.equal((await r5.json()).code, 'GOOGLE_LINK_LOCKED');

  const r6 = await fetch(`${baseUrl}/api/auth/google/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkToken: lockToken, password: realPassword })
  });
  assert.equal(r6.status, 400, 'Locked/deleted token on attempt 6 must return 400');

  // 2. Expired token (> 10 minutes old) returns 400
  const expiredToken = `tok_exp_${Date.now()}`;
  pendingGoogleLinks.set(expiredToken, {
    targetUserId: userId,
    googleSub: 'sub_exp_1',
    email,
    name: 'Lockout User',
    avatarUrl: null,
    attempts: 0,
    createdAt: Date.now() - 15 * 60 * 1000
  });
  const expRes = await fetch(`${baseUrl}/api/auth/google/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkToken: expiredToken, password: realPassword })
  });
  assert.equal(expRes.status, 400, 'Expired token must return 400');

  // 3. Valid token with correct password links successfully (200) and consumes token
  const okToken = `tok_ok_${Date.now()}`;
  pendingGoogleLinks.set(okToken, {
    targetUserId: userId,
    googleSub: 'sub_ok_1',
    email,
    name: 'Lockout User',
    avatarUrl: null,
    attempts: 0,
    createdAt: Date.now()
  });
  const okRes = await fetch(`${baseUrl}/api/auth/google/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ linkToken: okToken, password: realPassword })
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.user.email, email);
  assert.equal(pendingGoogleLinks.has(okToken), false, 'Successful link must consume token');
});

test('Stage A #4: Preferences allowlist, prototype-pollution protection & real HTTP >32 KB 400 rejection', async (t) => {
  assert.throws(
    () => sanitizePreferencesPatch(['not', 'an', 'object']),
    (err) => err && err.statusCode === 400
  );
  assert.throws(
    () => sanitizePreferencesPatch(null),
    (err) => err && err.statusCode === 400
  );

  const sanitized = sanitizePreferencesPatch({
    preferredLanguage: 'Kannada',
    volume: 99,
    autoShowLyrics: false,
    eqGains: [20, -20, 0, 1, 2, 3, 4, 5, 6, 7],
    crossfadeDuration: 999,
    isAdmin: true,
    __proto__: { polluted: true },
    evilBlob: 'x'.repeat(100000)
  });

  assert.equal(sanitized.preferredLanguage, 'Kannada');
  assert.equal(sanitized.volume, 1);
  assert.equal(sanitized.autoShowLyrics, false);
  assert.equal(sanitized.crossfadeDuration, 12);
  assert.equal(sanitized.eqGains[0], 12);
  assert.equal(sanitized.eqGains[1], -12);
  assert.equal('isAdmin' in sanitized, false);
  assert.equal('evilBlob' in sanitized, false);
  assert.equal(({}).polluted, undefined);

  // Real HTTP test: oversized (>32 KB) customPlaylists payload returns 400, while valid update returns 200
  const hadStore = fs.existsSync(REAL_STORE_PATH);
  const originalStore = hadStore ? fs.readFileSync(REAL_STORE_PATH) : null;
  t.after(() => {
    if (hadStore && originalStore) {
      fs.writeFileSync(REAL_STORE_PATH, originalStore);
    } else if (!hadStore && fs.existsSync(REAL_STORE_PATH)) {
      fs.unlinkSync(REAL_STORE_PATH);
    }
  });

  const baseUrl = await startTestServer(t);
  const email = `prefs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`;
  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Prefs User', email, password: 'ValidPassword123!' })
  });
  assert.equal(signupRes.status, 201);
  const cookie = signupRes.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');

  const validRes = await fetch(`${baseUrl}/api/auth/preferences`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ preferredLanguage: 'Hindi', autoShowLyrics: false, volume: 0.7 })
  });
  assert.equal(validRes.status, 200);
  const validBody = await validRes.json();
  assert.equal(validBody.preferences.preferredLanguage, 'Hindi');
  assert.equal(validBody.preferences.autoShowLyrics, false);
  assert.equal(validBody.preferences.volume, 0.7);

  // 20 playlists × 100 tracks × ~180 chars each > 32 KB after sanitization
  const hugePlaylists = Array.from({ length: 20 }, (_, p) => ({
    id: `pl_${p}`,
    title: `Playlist ${p}`,
    tracks: Array.from({ length: 10 }, (__, i) => ({
      title: `T${p}_${i}_` + 'a'.repeat(180),
      artist: 'A'.repeat(180),
      album: 'B'.repeat(180)
    }))
  }));
  const hugeRes = await fetch(`${baseUrl}/api/auth/preferences`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ customPlaylists: hugePlaylists })
  });
  assert.equal(hugeRes.status, 400, 'Preferences exceeding 32 KB must return 400');
  assert.ok((await hugeRes.json()).error.toLowerCase().includes('size'));
});

test('Stage A #5: Cloudflare proxy blocks encoded slashes, double-encoding, double slashes & path traversal', async () => {
  const { buildProxyTargetUrl, onRequest } = await import(pathToFileURL(PROXY_FILE).href);

  const blockedUrls = [
    'https://joyson-music.pages.dev/api/../secret',
    'https://joyson-music.pages.dev/api/%2e%2e/secret',
    'https://joyson-music.pages.dev/api/%2E%2e/secret',
    'https://joyson-music.pages.dev/api/%252e%252e/secret',
    'https://joyson-music.pages.dev/api/foo/..%2f..%2fsecret',
    'https://joyson-music.pages.dev/api/foo/%252fbar',
    'https://joyson-music.pages.dev/api/./health',
    'https://joyson-music.pages.dev/api/health\\..\\x',
    'https://joyson-music.pages.dev/api/health%5c..%5cx',
    'https://joyson-music.pages.dev/api/foo/bar/../../..',
    'https://joyson-music.pages.dev/api//evil.com/x',
    'https://joyson-music.pages.dev/API/health',
    'https://joyson-music.pages.dev//api/health'
  ];

  for (const url of blockedUrls) {
    assert.equal(buildProxyTargetUrl(url), null, `Proxy must block traversal URL: ${url}`);
  }

  // Valid API path (even with harmless query parameter) still passes
  const ok = buildProxyTargetUrl('https://joyson-music.pages.dev/api/health?a=../b');
  assert.ok(ok && ok.targetUrl.toString() === 'https://joyson-music.onrender.com/api/health?a=../b');

  const res = await onRequest({
    request: new Request('https://joyson-music.pages.dev/api/foo/..%2f..%2fsecret'),
    env: { PROXY_SECRET: 's' }
  });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'Not Found');
});

test('Stage A #6: store.json uses random temp suffix, backs up corrupt file, and blocks overwrite until recovered', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurabeat-store-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const corruptFile = path.join(tmpDir, 'store.json');
  const rawCorrupt = '{not valid json!!!';
  fs.writeFileSync(corruptFile, rawCorrupt, 'utf8');

  // Random suffix produces unique temp filenames even within the same millisecond
  const tmp1 = buildStoreTempPath(corruptFile);
  const tmp2 = buildStoreTempPath(corruptFile);
  assert.notEqual(tmp1, tmp2, 'Temp filenames must include a random suffix to prevent collisions');

  const origError = console.error;
  console.error = () => {};
  t.after(() => { console.error = origError; });

  const recovered = loadStoreFromPath(corruptFile);
  assert.equal(recovered._corrupted, true);
  assert.deepEqual(recovered.users, {});
  assert.ok(typeof recovered.meta?.sessionSecret === 'string' && recovered.meta.sessionSecret.length >= 32);

  const files = fs.readdirSync(tmpDir);
  const backup = files.find((f) => f.startsWith('store.json.corrupt.') && f.endsWith('.bak'));
  assert.ok(backup, 'Corrupt store.json must be backed up before returning fresh store');
  assert.equal(fs.readFileSync(path.join(tmpDir, backup), 'utf8'), rawCorrupt);

  // Overwriting a corrupt-locked store is refused so the corrupt original is preserved
  assert.throws(
    () => saveStoreToPath(recovered, corruptFile, { corruptLocked: true }),
    (err) => err && err.statusCode === 503 && err.code === 'STORE_RECOVERY_REQUIRED'
  );
  assert.equal(fs.readFileSync(corruptFile, 'utf8'), rawCorrupt, 'Corrupt original file must remain untouched');

  // Normal unlocked save writes cleanly and leaves no temp file behind
  const healthyFile = path.join(tmpDir, 'healthy.json');
  saveStoreToPath({ meta: { sessionSecret: 'a'.repeat(32) }, users: {}, guestSessions: {} }, healthyFile, { corruptLocked: false });
  assert.equal(JSON.parse(fs.readFileSync(healthyFile, 'utf8')).meta.sessionSecret, 'a'.repeat(32));
});

test('Stage A #7: Unknown /api/* routes return JSON 404 for GET, POST, and DELETE', async (t) => {
  const baseUrl = await startTestServer(t);
  for (const method of ['GET', 'POST', 'DELETE']) {
    const res = await fetch(`${baseUrl}/api/does-not-exist`, { method });
    assert.equal(res.status, 404, `${method} /api/does-not-exist must return 404`);
    assert.ok((res.headers.get('content-type') || '').includes('application/json'));
    const body = await res.json();
    assert.equal(body.code, 'API_NOT_FOUND');
  }
});
