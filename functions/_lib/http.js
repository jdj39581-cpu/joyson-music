// functions/_lib/http.js
// Pure Web Standard HTTP helpers for Cloudflare Pages Functions.
// Zero Node-only dependencies (no express, fs, os, axios, or dotenv).

export const DEFAULT_JSON_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
});

export function jsonResponse(data, { status = 200, headers = {} } = {}) {
  const outHeaders = new Headers(DEFAULT_JSON_HEADERS);
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined && value !== null) {
      outHeaders.set(key, String(value));
    }
  }
  return new Response(JSON.stringify(data), { status, headers: outHeaders });
}

export function errorResponse(
  error,
  { status = 400, code = 'ERROR', headers = {}, extra = {} } = {}
) {
  return jsonResponse({ error, code, ...extra }, { status, headers });
}

export function methodNotAllowed(allowed = ['GET', 'HEAD']) {
  return errorResponse('Method not allowed.', {
    status: 405,
    code: 'METHOD_NOT_ALLOWED',
    headers: { Allow: allowed.join(', ') }
  });
}

export function normalizeOrigin(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function safeString(val, maxLen = 200) {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/[\r\n\t]+/g, ' ').trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

export function safeNumber(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 8000, fetchImpl = globalThis.fetch) {
  const controller = new AbortController();
  const externalSignal = options.signal || null;

  const onExternalAbort = () => controller.abort(externalSignal.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
