// functions/api/[[path]].js
// Cloudflare Pages Function: same-origin /api/* reverse proxy to the fixed Render backend.
// Preserves first-party SameSite=Lax cookies, OAuth 302 redirects, and client IP safely.
// Optionally uses free-tier Cloudflare Workers KV (env.YT_CACHE_KV) for shared persistent
// YouTube candidate-video caching across users and Render restarts.

export const FIXED_BACKEND_ORIGIN = 'https://joyson-music.onrender.com';
const YT_KV_PREFIX = 'yt:v1:';
const YT_KV_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const YT_KV_MAX_KEY_BYTES = 480; // Safely below Cloudflare KV's 512-byte UTF-8 key limit
const UPSTREAM_TIMEOUT_MS = 25000;
const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

// Exact canonical parity with server/lyricsService.js VERSION_TAG_PATTERNS
const VERSION_TAG_PATTERNS = [
  ['live', /\blive\b|\bin concert\b/i],
  ['remix', /\bremix\b|\bflip\b|\bbootleg\b|\bclub mix\b|\bdj mix\b/i],
  ['acoustic', /\bacoustic\b|\bunplugged\b/i],
  ['instrumental', /\binstrumental\b|\bkaraoke\b|\bminus one\b/i],
  ['cover', /\bcover\b|\btribute\b/i],
  ['slowed', /\bslowed\b|\breverb\b/i],
  ['sped_up', /\bsped up\b|\bnightcore\b/i],
  ['lofi', /\blo[\s-]?fi\b/i],
  ['demo', /\bdemo\b/i],
  ['mashup', /\bmashup\b/i],
  ['reprise', /\breprise\b/i],
  ['extended', /\bextended\b|\bclub edit\b/i],
  ['dub', /\bdub\b/i],
  ['sad_version', /\bsad version\b|\bsad reprise\b/i],
  ['female_version', /\bfemale version\b/i],
  ['male_version', /\bmale version\b/i]
];

const utf8Encoder = new TextEncoder();

export function truncateUtf8Bytes(str, maxBytes = YT_KV_MAX_KEY_BYTES) {
  const input = String(str || '');
  if (utf8Encoder.encode(input).byteLength <= maxBytes) return input;
  let out = '';
  let usedBytes = 0;
  for (const ch of input) {
    const chBytes = utf8Encoder.encode(ch).byteLength;
    if (usedBytes + chBytes > maxBytes) break;
    out += ch;
    usedBytes += chBytes;
  }
  return out;
}

export function extractKvVersionTags(title) {
  const s = String(title || '');
  const tags = [];
  for (const [label, regex] of VERSION_TAG_PATTERNS) {
    if (regex.test(s)) tags.push(label);
  }
  return tags.sort().join(',');
}

export function buildYtKvKey(title, artist = '') {
  const rawTitle = String(title || '').toLowerCase();
  const versionTags = extractKvVersionTags(title);

  const cleanedTitle = rawTitle
    .replace(/\(from\s+["']?[^)"']+["']?\)/gi, ' ')
    .replace(/\[(official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer|mv)[^\]]*\]/gi, ' ')
    .replace(/\((official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer|mv|feat\.|ft\.)[^)]*\)/gi, ' ')
    .replace(/\s+-\s+(remaster(ed)?|radio edit|single version|album version|from\s+.*)$/gi, ' ')
    .replace(/[^a-z0-9\s\u0900-\u0D7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanedTitle) return null;

  const primaryArtist = String(artist || '')
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\/|\bx\b/i)[0]
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0D7F]/g, '')
    .trim();

  const key = `${YT_KV_PREFIX}${cleanedTitle}|${primaryArtist}|${versionTags}`;
  return truncateUtf8Bytes(key, YT_KV_MAX_KEY_BYTES);
}

function getValidVideoIds(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const valid = [];
  for (const id of list) {
    if (typeof id === 'string' && YT_ID_RE.test(id) && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  return valid;
}

function runInBackground(context, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  if (typeof context?.waitUntil === 'function') {
    context.waitUntil(safe);
  }
}

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'accept-encoding',
  // Security-sensitive headers that must NEVER be accepted from clients
  'x-proxy-secret',
  'x-client-ip',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-for'
]);

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  // Avoid mismatch after runtime auto-decompression of proxied response body
  'content-encoding',
  'content-length',
  'set-cookie'
]);

export function buildProxyTargetUrl(requestUrl) {
  const rawStr = String(requestUrl || '');
  // Extract raw path before WHATWG URL normalization collapses backslashes, double slashes, or dot-segments
  const schemeIdx = rawStr.indexOf('://');
  const rawAfterOrigin = schemeIdx >= 0 ? rawStr.slice(rawStr.indexOf('/', schemeIdx + 3)) : rawStr;
  const rawPath = (rawAfterOrigin.split(/[?#]/)[0] || '').toLowerCase();
  if (
    !rawPath.startsWith('/api/') ||
    rawPath.includes('//') ||
    /\/\.{1,2}(\/|$)/.test(rawPath) ||
    rawPath.includes('%2e') ||
    rawPath.includes('%2f') ||
    rawPath.includes('%25') ||
    rawPath.includes('\\') ||
    rawPath.includes('%5c')
  ) {
    return null;
  }

  const incomingUrl = new URL(requestUrl);
  if (!incomingUrl.pathname.startsWith('/api/') || incomingUrl.pathname.includes('//')) {
    return null;
  }

  // Strictly lock destination to FIXED_BACKEND_ORIGIN — never allow arbitrary origins or protocol-relative paths.
  const safePath = incomingUrl.pathname.replace(/^\/+/, '/');
  if (safePath.startsWith('//') || !safePath.startsWith('/api/') || safePath.includes('//')) {
    return null;
  }

  const targetUrl = new URL(safePath + incomingUrl.search, FIXED_BACKEND_ORIGIN);
  if (
    targetUrl.origin !== FIXED_BACKEND_ORIGIN ||
    !targetUrl.pathname.startsWith('/api/') ||
    targetUrl.pathname.includes('//') ||
    /\/\.{1,2}(\/|$)/.test(targetUrl.pathname)
  ) {
    return null;
  }
  return { incomingUrl, targetUrl };
}

export async function onRequest(context) {
  const { request, env } = context;

  const urls = buildProxyTargetUrl(request.url);
  if (!urls) {
    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  const { incomingUrl, targetUrl } = urls;
  const method = request.method.toUpperCase();
  const kv = env?.YT_CACHE_KV && typeof env.YT_CACHE_KV.get === 'function' ? env.YT_CACHE_KV : null;
  const isCandidateLookup = method === 'GET' && incomingUrl.pathname === '/api/candidate-videos';
  const isCandidateInvalidate = method === 'POST' && incomingUrl.pathname === '/api/candidate-videos/invalidate';

  // 1. Free-tier Cloudflare Workers KV shared lookup (serves verified IDs even if Render sleeps or YouTube quota is hit)
  let lookupKvKey = null;
  let kvCacheHeader = 'MISS-KV-UNBOUND';
  if (isCandidateLookup) {
    const title = incomingUrl.searchParams.get('title') || '';
    const artist = incomingUrl.searchParams.get('artist') || '';
    lookupKvKey = buildYtKvKey(title, artist);
    if (!kv) {
      kvCacheHeader = 'MISS-KV-UNBOUND';
    } else if (!lookupKvKey) {
      kvCacheHeader = 'MISS-KV-SKIPPED';
    } else {
      kvCacheHeader = 'MISS-KV-SKIPPED';
      try {
        const cached = await kv.get(lookupKvKey, { type: 'json' });
        const videoIds = getValidVideoIds(cached?.videoIds);
        if (videoIds.length > 0) {
          return new Response(
            JSON.stringify({
              videoIds,
              videoId: videoIds[0],
              available: true,
              cached: true,
              quotaExceeded: false,
              dailyQuotaExceeded: false,
              rateLimited: false,
              resetAt: null,
              retryAfterSeconds: 0,
              candidatesFound: videoIds.length,
              verifiedCount: videoIds.length,
              rejectedCount: 0,
              cacheStatus: 'edge_kv_hit',
              validationResult: 'verified',
              reason: null,
              message: null
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-AuraBeat-Cache': 'HIT-KV'
              }
            }
          );
        }
      } catch (err) {
        kvCacheHeader = 'MISS-KV-ERROR';
        console.error('YT KV read failed:', err?.name || 'Error', err?.message || '');
      }
    }
  }

  // Clone invalidation payload before request.body stream is consumed by fetch()
  let invalidatePayload = null;
  if (isCandidateInvalidate && kv) {
    try {
      const body = await request.clone().json();
      const key = buildYtKvKey(body?.title || '', body?.artist || '');
      const badId = typeof body?.videoId === 'string' ? body.videoId.trim() : '';
      if (key && YT_ID_RE.test(badId)) {
        invalidatePayload = { key, badId };
      }
    } catch (e) {}
  }

  // Rebuild outgoing headers cleanly, overwriting any client-supplied proxy/IP headers.
  const outgoingHeaders = new Headers();
  for (const [key, value] of request.headers.entries()) {
    if (!HOP_BY_HOP_REQUEST_HEADERS.has(key.toLowerCase())) {
      outgoingHeaders.set(key, value);
    }
  }

  outgoingHeaders.set('x-forwarded-host', incomingUrl.host);
  outgoingHeaders.set('x-forwarded-proto', incomingUrl.protocol.replace(':', '') || 'https');

  // Derive client IP exclusively from Cloudflare's trusted incoming CF-Connecting-IP header.
  const cfConnectingIp = request.headers.get('CF-Connecting-IP');
  if (cfConnectingIp && cfConnectingIp.trim()) {
    outgoingHeaders.set('x-client-ip', cfConnectingIp.trim());
  } else {
    outgoingHeaders.delete('x-client-ip');
  }

  const proxySecret = typeof env?.PROXY_SECRET === 'string' ? env.PROXY_SECRET.trim() : '';
  if (proxySecret) {
    outgoingHeaders.set('x-proxy-secret', proxySecret);
  } else {
    outgoingHeaders.delete('x-proxy-secret');
  }

  const hasBody = method !== 'GET' && method !== 'HEAD';

  const upstreamAbort = new AbortController();
  const upstreamTimeoutMs = typeof env?.__TEST_UPSTREAM_TIMEOUT_MS === 'number'
    ? env.__TEST_UPSTREAM_TIMEOUT_MS
    : UPSTREAM_TIMEOUT_MS;
  const timeoutId = setTimeout(() => upstreamAbort.abort(), upstreamTimeoutMs);

  let upstream;
  try {
    upstream = await fetch(targetUrl.toString(), {
      method,
      headers: outgoingHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
      signal: upstreamAbort.signal
    });
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return new Response(
      JSON.stringify({
        error: isTimeout
          ? 'The music server took too long to respond. Please try again shortly.'
          : 'The music server is temporarily unreachable or waking up. Please try again shortly.',
        code: isTimeout ? 'BACKEND_TIMEOUT' : 'BACKEND_UNAVAILABLE'
      }),
      {
        status: isTimeout ? 504 : 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      }
    );
  } finally {
    clearTimeout(timeoutId);
  }

  // 2. Single-read KV population for GET /api/candidate-videos (avoids Workers clone()/tee() + waitUntil() race)
  const isNullBodyStatus = NULL_BODY_STATUSES.has(upstream.status);
  let responseBody = isNullBodyStatus ? null : upstream.body;
  const upstreamContentType = (upstream.headers.get('content-type') || '').toLowerCase();

  // Gracefully normalize upstream HTML/plain-text rate-limit or Cloudflare challenge pages (403/429/503)
  // into structured JSON errors so the frontend never crashes trying to parse HTML as JSON.
  const cfMitigated = (upstream.headers.get('cf-mitigated') || '').toLowerCase();
  if (
    !upstream.ok &&
    (upstream.status === 403 || upstream.status === 429 || upstream.status === 503) &&
    (cfMitigated === 'challenge' || !upstreamContentType.includes('application/json'))
  ) {
    const errText = await upstream.text();
    const isChallenge = cfMitigated === 'challenge' || /just a moment|cf_chl_opt|challenge-platform/i.test(errText);
    if (upstream.status !== 403 || isChallenge) {
      const retryAfter = upstream.headers.get('retry-after');
      const headers = new Headers({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      if (retryAfter) headers.set('Retry-After', retryAfter);
      if (isCandidateLookup) {
        headers.set('X-AuraBeat-Cache', kvCacheHeader);
      }
      return new Response(
        JSON.stringify({
          error: 'Our music server is temporarily unavailable. Please try again shortly.',
          code: isChallenge ? 'BACKEND_CHALLENGE' : (upstream.status === 429 ? 'BACKEND_RATE_LIMITED' : 'BACKEND_UNAVAILABLE'),
          status: upstream.status,
          retryAfter: retryAfter ? Number(retryAfter) || null : null
        }),
        { status: upstream.status, headers }
      );
    }
    responseBody = errText;
  }

  if (isCandidateLookup && !isNullBodyStatus) {
    const rawText = await upstream.text();
    responseBody = rawText;

    if (kv && lookupKvKey && upstream.ok) {
      if (upstreamContentType.includes('application/json')) {
        try {
          const data = JSON.parse(rawText);
          // Never cache unverified YouTube fallback IDs for 30 days in shared KV
          if (data && data.available && !data.quotaExceeded && data.validationResult !== 'unverified_api_fallback') {
            const videoIds = getValidVideoIds(data.videoIds);
            if (videoIds.length > 0 && typeof kv.put === 'function') {
              await kv.put(
                lookupKvKey,
                JSON.stringify({ videoIds, savedAt: Date.now() }),
                { expirationTtl: YT_KV_TTL_SECONDS }
              );
              kvCacheHeader = 'MISS-KV-STORED';
            }
          }
        } catch (err) {
          kvCacheHeader = 'MISS-KV-ERROR';
          console.error('YT KV write failed:', err?.name || 'Error', err?.message || '');
        }
      }
    }
  }

  // 3. Synchronize invalidation in shared KV only after backend explicitly confirms evicted === true
  if (isCandidateInvalidate && kv && invalidatePayload && upstream.ok) {
    const invText = await upstream.text();
    responseBody = invText;
    let shouldEvictKv = false;
    if (upstreamContentType.includes('application/json')) {
      try {
        const invData = JSON.parse(invText);
        shouldEvictKv = invData?.evicted === true;
      } catch (e) {}
    }
    if (shouldEvictKv) {
      runInBackground(
        context,
        (async () => {
          const existing = await kv.get(invalidatePayload.key, { type: 'json' });
          const currentIds = getValidVideoIds(existing?.videoIds);
          const remaining = currentIds.filter(id => id !== invalidatePayload.badId);
          if (remaining.length > 0 && typeof kv.put === 'function') {
            await kv.put(
              invalidatePayload.key,
              JSON.stringify({ videoIds: remaining, savedAt: Date.now() }),
              { expirationTtl: YT_KV_TTL_SECONDS }
            );
          } else if (currentIds.length > 0 && typeof kv.delete === 'function') {
            await kv.delete(invalidatePayload.key);
          }
        })()
      );
    }
  }

  // Build response headers while preserving every Set-Cookie independently (never comma-folded).
  const responseHeaders = new Headers();
  for (const [key, value] of upstream.headers.entries()) {
    if (!HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      responseHeaders.append(key, value);
    }
  }

  const setCookies = typeof upstream.headers.getSetCookie === 'function'
    ? upstream.headers.getSetCookie()
    : [];
  for (const cookie of setCookies) {
    responseHeaders.append('Set-Cookie', cookie);
  }

  if (isCandidateLookup) {
    responseHeaders.set('X-AuraBeat-Cache', kvCacheHeader);
  }

  return new Response(responseBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}
