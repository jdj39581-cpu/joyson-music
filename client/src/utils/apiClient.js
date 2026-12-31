// client/src/utils/apiClient.js
// Safe automatic direct-backend fallback for verified public, cookie-free endpoints.
// Primary route is ALWAYS the same-origin Cloudflare Pages API proxy (/api/*).
// Falls back ONCE directly to Render ONLY when the proxy returns the specific
// BACKEND_CHALLENGE JSON error emitted when Render's Cloudflare edge challenges
// shared Cloudflare Workers egress IPs. Auth and cookie-bearing routes never fall back.

export const DIRECT_BACKEND_ORIGIN = 'https://joyson-music.onrender.com';

export const PUBLIC_FALLBACK_PATHS = Object.freeze(new Set([
  '/api/health',
  '/api/playlist',
  '/api/more-tracks',
  '/api/lyrics',
  '/api/candidate-videos',
  '/api/spotify/import'
]));

const FORBIDDEN_FALLBACK_HEADERS = new Set([
  'cookie',
  'authorization',
  'x-proxy-secret',
  'x-client-ip'
]);

function parseRelativeApiPath(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed.startsWith('/api/') || trimmed.startsWith('//')) return null;
  try {
    const parsed = new URL(trimmed, 'http://local.invalid');
    if (parsed.origin !== 'http://local.invalid') return null;
    if (!parsed.pathname.startsWith('/api/')) return null;
    return { pathname: parsed.pathname, search: parsed.search };
  } catch {
    return null;
  }
}

export function isPublicFallbackEligible(input, currentOrigin = '') {
  const parsed = parseRelativeApiPath(input);
  if (!parsed) return false;
  if (!PUBLIC_FALLBACK_PATHS.has(parsed.pathname)) return false;
  if (currentOrigin === DIRECT_BACKEND_ORIGIN) return false;
  return true;
}

function buildSanitizedFallbackHeaders(rawHeaders) {
  if (!rawHeaders) return undefined;
  const sanitized = new Headers();
  const source = rawHeaders instanceof Headers ? rawHeaders : new Headers(rawHeaders);
  for (const [key, value] of source.entries()) {
    if (!FORBIDDEN_FALLBACK_HEADERS.has(key.toLowerCase())) {
      sanitized.set(key, value);
    }
  }
  return sanitized;
}

export async function isBackendChallengeResponse(response) {
  if (!response || (response.status !== 429 && response.status !== 503)) {
    return false;
  }
  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return false;
  }
  try {
    const clone = typeof response.clone === 'function' ? response.clone() : null;
    if (!clone) return false;
    const body = await clone.json();
    return Boolean(body && body.code === 'BACKEND_CHALLENGE');
  } catch {
    return false;
  }
}

/**
 * Fetch via the same-origin proxy first; fall back ONCE directly to Render
 * exclusively for verified public cookie-free endpoints returning BACKEND_CHALLENGE.
 */
export async function publicApiFetch(input, options = {}, deps = {}) {
  const fetchFn = deps.fetchImpl || globalThis.fetch;
  const currentOrigin = typeof deps.currentOrigin === 'string'
    ? deps.currentOrigin
    : (typeof window !== 'undefined' && window.location ? window.location.origin : '');

  // Primary request always goes through same-origin route (Cloudflare Pages proxy)
  const primaryResponse = await fetchFn(input, options);

  // Fast-path exit: success, aborted, non-allowlisted route, or already on Render origin
  if (primaryResponse.ok) return primaryResponse;
  if (options?.signal?.aborted) return primaryResponse;
  if (options?.credentials === 'include') return primaryResponse;
  if (!isPublicFallbackEligible(input, currentOrigin)) return primaryResponse;

  // Fallback strictly ONLY for the specifically identified BACKEND_CHALLENGE response
  const isChallenge = await isBackendChallengeResponse(primaryResponse);
  if (!isChallenge) return primaryResponse;
  if (options?.signal?.aborted) return primaryResponse;

  const parsed = parseRelativeApiPath(input);
  const directUrl = `${DIRECT_BACKEND_ORIGIN}${parsed.pathname}${parsed.search}`;

  const fallbackOptions = {
    ...options,
    credentials: 'omit',
    mode: 'cors'
  };
  const cleanHeaders = buildSanitizedFallbackHeaders(options?.headers);
  if (cleanHeaders) {
    fallbackOptions.headers = cleanHeaders;
  } else {
    delete fallbackOptions.headers;
  }

  // Single direct fallback attempt — never loop or retry again.
  // If the direct fallback fails (e.g. CORS-blocked 429 challenge throwing "Failed to fetch")
  // or returns a non-JSON 429/503 challenge page, preserve the structured proxy error response.
  try {
    const fallbackResponse = await fetchFn(directUrl, fallbackOptions);
    const fbContentType = (fallbackResponse?.headers?.get?.('content-type') || '').toLowerCase();
    const fbMitigated = (fallbackResponse?.headers?.get?.('cf-mitigated') || '').toLowerCase();
    if (
      !fallbackResponse.ok &&
      (fallbackResponse.status === 429 || fallbackResponse.status === 503) &&
      (fbMitigated === 'challenge' || !fbContentType.includes('application/json'))
    ) {
      return primaryResponse;
    }
    return fallbackResponse;
  } catch (err) {
    if (options?.signal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    return primaryResponse;
  }
}
