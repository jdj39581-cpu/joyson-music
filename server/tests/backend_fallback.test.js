const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');

const PROJECT_DIR = path.resolve(__dirname, '../..');
process.env.NODE_ENV = 'test';

async function loadApiClient() {
  const modUrl = pathToFileURL(path.join(PROJECT_DIR, 'client/src/utils/apiClient.js')).href;
  return import(modUrl);
}

function makeJsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }
  });
}

test('Option B fallback: primary proxy success makes single call with no fallback', async () => {
  const { publicApiFetch } = await loadApiClient();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return makeJsonResponse({ status: 'ok' }, 200);
  };

  const res = await publicApiFetch('/api/health', { cache: 'no-store' }, {
    fetchImpl,
    currentOrigin: 'https://joyson-music.pages.dev'
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/health');
});

test('Option B fallback: BACKEND_CHALLENGE triggers single direct fallback preserving method, body, query & safe headers', async () => {
  const { publicApiFetch, DIRECT_BACKEND_ORIGIN } = await loadApiClient();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (calls.length === 1) {
      return makeJsonResponse(
        { error: 'rate-limited', code: 'BACKEND_CHALLENGE', status: 429, retryAfter: null },
        429
      );
    }
    return makeJsonResponse({ tracks: [{ title: 'Blinding Lights' }], hasMore: true, nextPage: 1 }, 200);
  };

  const reqBody = JSON.stringify({ mood: 'english', existingTitles: ['Shape of You'], page: 0 });
  const res = await publicApiFetch('/api/more-tracks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Custom-Safe': 'ok',
      'Cookie': 'sid=must-strip',
      'Authorization': 'Bearer must-strip',
      'X-Proxy-Secret': 'must-strip',
      'X-Client-IP': '1.2.3.4'
    },
    body: reqBody
  }, {
    fetchImpl,
    currentOrigin: 'https://joyson-music.pages.dev'
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.tracks[0].title, 'Blinding Lights');
  assert.equal(calls.length, 2, 'Must make exactly 1 primary + 1 fallback request');
  assert.equal(calls[0].url, '/api/more-tracks');
  assert.equal(calls[1].url, `${DIRECT_BACKEND_ORIGIN}/api/more-tracks`);
  assert.equal(calls[1].opts.method, 'POST');
  assert.equal(calls[1].opts.body, reqBody);
  assert.equal(calls[1].opts.credentials, 'omit', 'Direct fallback must never send cookies');
  assert.equal(calls[1].opts.mode, 'cors');
  assert.equal(calls[1].opts.headers.get('content-type'), 'application/json');
  assert.equal(calls[1].opts.headers.get('x-custom-safe'), 'ok');
  assert.equal(calls[1].opts.headers.get('cookie'), null);
  assert.equal(calls[1].opts.headers.get('authorization'), null);
  assert.equal(calls[1].opts.headers.get('x-proxy-secret'), null);
  assert.equal(calls[1].opts.headers.get('x-client-ip'), null);

  // Also verify query strings are preserved on GET /api/candidate-videos & /api/lyrics
  calls.length = 0;
  const getRes = await publicApiFetch('/api/candidate-videos?title=Sanam%20Re&artist=Mithoon', {}, {
    fetchImpl,
    currentOrigin: 'https://joyson-music.pages.dev'
  });
  assert.equal(getRes.status, 200);
  assert.equal(calls[1].url, `${DIRECT_BACKEND_ORIGIN}/api/candidate-videos?title=Sanam%20Re&artist=Mithoon`);
});

test('Option B fallback: both routes failing stops after exactly 2 calls (no infinite retries)', async () => {
  const { publicApiFetch } = await loadApiClient();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return makeJsonResponse(
      { error: 'challenge', code: 'BACKEND_CHALLENGE', status: 429, retryAfter: null },
      429
    );
  };

  const res = await publicApiFetch('/api/health', {}, {
    fetchImpl,
    currentOrigin: 'https://joyson-music.pages.dev'
  });

  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'BACKEND_CHALLENGE');
  assert.equal(calls.length, 2, 'Must stop after 1 primary + 1 fallback attempt');
});

test('Option B fallback: auth, callbacks, privileged, and cookie-bearing endpoints NEVER fall back', async () => {
  const { publicApiFetch, isPublicFallbackEligible, PUBLIC_FALLBACK_PATHS } = await loadApiClient();

  assert.deepEqual(
    [...PUBLIC_FALLBACK_PATHS].sort(),
    ['/api/candidate-videos', '/api/health', '/api/lyrics', '/api/more-tracks', '/api/playlist', '/api/spotify/import']
  );

  const forbidden = [
    '/api/auth/me',
    '/api/auth/login',
    '/api/auth/signup',
    '/api/auth/logout',
    '/api/auth/preferences',
    '/api/auth/google',
    '/api/auth/google/callback',
    '/api/auth/google/config',
    '/api/auth/google/link',
    '/api/candidate-videos/invalidate',
    '/api/lyrics/report',
    '/api/spotify/token',
    '/api/spotify/play',
    '//evil.example.com/api/health',
    'https://evil.example.com/api/health'
  ];

  for (const url of forbidden) {
    assert.equal(isPublicFallbackEligible(url, 'https://joyson-music.pages.dev'), false, `${url} must NOT be eligible`);
    let count = 0;
    await publicApiFetch(url, {}, {
      currentOrigin: 'https://joyson-music.pages.dev',
      fetchImpl: async () => {
        count++;
        return makeJsonResponse({ code: 'BACKEND_CHALLENGE' }, 429);
      }
    });
    assert.equal(count, 1, `${url} must never retry directly`);
  }

  // Even allowlisted path with credentials: 'include' must NOT fall back
  let credCount = 0;
  await publicApiFetch('/api/health', { credentials: 'include' }, {
    currentOrigin: 'https://joyson-music.pages.dev',
    fetchImpl: async () => {
      credCount++;
      return makeJsonResponse({ code: 'BACKEND_CHALLENGE' }, 429);
    }
  });
  assert.equal(credCount, 1);

  // Already on Render origin must NOT double-call Render
  let sameOriginCount = 0;
  await publicApiFetch('/api/health', {}, {
    currentOrigin: 'https://joyson-music.onrender.com',
    fetchImpl: async () => {
      sameOriginCount++;
      return makeJsonResponse({ code: 'BACKEND_CHALLENGE' }, 429);
    }
  });
  assert.equal(sameOriginCount, 1);
});

test('Option B fallback: normal app 429/errors and aborted signals NEVER trigger fallback', async () => {
  const { publicApiFetch } = await loadApiClient();

  const nonFallbackResponses = [
    () => makeJsonResponse({ code: 'RATE_LIMITED', error: 'Too many requests' }, 429),
    () => makeJsonResponse({ code: 'SPOTIFY_RATE_LIMITED', error: 'Spotify limit' }, 429),
    () => makeJsonResponse({ code: 'BACKEND_RATE_LIMITED', error: 'Upstream 429' }, 429),
    () => makeJsonResponse({ error: 'Plain 429' }, 429),
    () => new Response('<html>Just a moment</html>', { status: 429, headers: { 'Content-Type': 'text/html' } }),
    () => makeJsonResponse({ error: 'Server error' }, 500),
    () => makeJsonResponse({ error: 'Bad request' }, 400),
    () => makeJsonResponse({ error: 'Not found' }, 404),
    () => makeJsonResponse({ code: 'BACKEND_CHALLENGE' }, 403)
  ];

  for (const buildRes of nonFallbackResponses) {
    let count = 0;
    const res = await publicApiFetch('/api/more-tracks', { method: 'POST' }, {
      currentOrigin: 'https://joyson-music.pages.dev',
      fetchImpl: async () => {
        count++;
        return buildRes();
      }
    });
    assert.equal(count, 1, `Status ${res.status} non-challenge response must NOT trigger fallback`);
  }

  // Aborted request must NOT trigger fallback
  const controller = new AbortController();
  let abortCalls = 0;
  await publicApiFetch('/api/lyrics?title=Test', { signal: controller.signal }, {
    currentOrigin: 'https://joyson-music.pages.dev',
    fetchImpl: async () => {
      abortCalls++;
      controller.abort();
      return makeJsonResponse({ code: 'BACKEND_CHALLENGE' }, 429);
    }
  });
  assert.equal(abortCalls, 1, 'Aborted request must not launch fallback');
});

test('Option B wiring & CORS safety: exact allowlist callers, auth untouched & non-wildcard CORS', async (t) => {
  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  const accountSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/AccountModal.jsx'), 'utf8');

  // Public allowlisted endpoints wired to publicApiFetch
  assert.ok(appSrc.includes('publicApiFetch("/api/health"'));
  assert.ok(appSrc.includes('publicApiFetch("/api/spotify/import"'));
  assert.ok(appSrc.includes('publicApiFetch("/api/playlist"'));
  assert.ok(playerSrc.includes('publicApiFetch(`/api/lyrics?'));
  assert.ok(playerSrc.includes('publicApiFetch(`/api/candidate-videos?'));
  assert.ok(playerSrc.includes('publicApiFetch("/api/more-tracks"'));
  assert.ok(playerSrc.includes('publicApiFetch("/api/playlist"'));

  // Auth routes remain on plain same-origin fetch()
  assert.ok(appSrc.includes('fetch("/api/auth/me"'));
  assert.ok(appSrc.includes('fetch("/api/auth/logout"'));
  assert.ok(appSrc.includes('fetch("/api/auth/preferences"'));
  assert.ok(!accountSrc.includes('publicApiFetch'));

  // Backend CORS rejects evil origins and never emits wildcard '*'
  const prevOrigins = process.env.ALLOWED_ORIGINS;
  const prevNodeEnv = process.env.NODE_ENV;
  t.after(() => {
    process.env.ALLOWED_ORIGINS = prevOrigins;
    process.env.NODE_ENV = prevNodeEnv;
  });
  const app = require('../index');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;

  process.env.ALLOWED_ORIGINS = 'https://joyson-music.pages.dev';
  process.env.NODE_ENV = 'production';

  const okRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'https://joyson-music.pages.dev' }
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('access-control-allow-origin'), 'https://joyson-music.pages.dev');

  const evilRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'https://evil.example.com' }
  });
  assert.equal(evilRes.headers.get('access-control-allow-origin'), null);
});

test('Option B fallback: direct fallback network/CORS failure and challenge HTML preserve original proxy JSON error', async () => {
  const { publicApiFetch } = await loadApiClient();

  // 1. Direct fallback throws TypeError('Failed to fetch') -> returns preserved primary 429 JSON
  const calls1 = [];
  const res1 = await publicApiFetch('/api/playlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mood: 'kannada' })
  }, {
    currentOrigin: 'https://joyson-music.pages.dev',
    fetchImpl: async (url) => {
      calls1.push(url);
      if (calls1.length === 1) {
        return makeJsonResponse(
          { error: 'Our music server is temporarily unavailable. Please try again shortly.', code: 'BACKEND_CHALLENGE', status: 429, retryAfter: null },
          429
        );
      }
      throw new TypeError('Failed to fetch');
    }
  });
  assert.equal(calls1.length, 2);
  assert.equal(res1.status, 429);
  assert.deepEqual(await res1.json(), {
    error: 'Our music server is temporarily unavailable. Please try again shortly.',
    code: 'BACKEND_CHALLENGE',
    status: 429,
    retryAfter: null
  });

  // 2. Direct fallback returns non-JSON 429 cf-mitigated challenge HTML -> preserves primary structured JSON
  const calls2 = [];
  const res2 = await publicApiFetch('/api/health', {}, {
    currentOrigin: 'https://joyson-music.pages.dev',
    fetchImpl: async (url) => {
      calls2.push(url);
      if (calls2.length === 1) {
        return makeJsonResponse(
          { error: 'Our music server is temporarily unavailable. Please try again shortly.', code: 'BACKEND_CHALLENGE', status: 429, retryAfter: null },
          429
        );
      }
      return new Response('<!DOCTYPE html><title>Just a moment...</title>', {
        status: 429,
        headers: { 'Content-Type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge' }
      });
    }
  });
  assert.equal(calls2.length, 2);
  assert.equal(res2.status, 429);
  assert.equal((await res2.json()).code, 'BACKEND_CHALLENGE');

  // 3. Direct fallback aborted by caller -> preserves real AbortError
  const controller = new AbortController();
  await assert.rejects(
    publicApiFetch('/api/health', { signal: controller.signal }, {
      currentOrigin: 'https://joyson-music.pages.dev',
      fetchImpl: async (url) => {
        if (url === '/api/health') {
          return makeJsonResponse({ code: 'BACKEND_CHALLENGE', status: 429 }, 429);
        }
        controller.abort();
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      }
    }),
    (err) => err && err.name === 'AbortError'
  );

  // 4. App.jsx does not blame user internet connection for server errors
  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');
  assert.ok(!appSrc.includes('Check your connection and retry.'));
  assert.ok(appSrc.includes('Our music server is temporarily unavailable. Please try again shortly.'));
});
