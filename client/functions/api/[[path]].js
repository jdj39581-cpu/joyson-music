// client/functions/api/[[path]].js
// Cloudflare Pages Function: same-origin /api/* reverse proxy to the fixed Render backend.
// Preserves first-party SameSite=Lax cookies, OAuth 302 redirects, and client IP safely.

export const FIXED_BACKEND_ORIGIN = 'https://joyson-music.onrender.com';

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
  const incomingUrl = new URL(requestUrl);
  if (!incomingUrl.pathname.startsWith('/api/')) {
    return null;
  }

  // Strictly lock destination to FIXED_BACKEND_ORIGIN — never allow arbitrary origins or protocol-relative paths.
  const safePath = incomingUrl.pathname.replace(/^\/+/, '/');
  if (safePath.startsWith('//') || !safePath.startsWith('/api/')) {
    return null;
  }

  const targetUrl = new URL(safePath + incomingUrl.search, FIXED_BACKEND_ORIGIN);
  if (targetUrl.origin !== FIXED_BACKEND_ORIGIN) {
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

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  let upstream;
  try {
    upstream = await fetch(targetUrl.toString(), {
      method,
      headers: outgoingHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual'
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: 'The music server is temporarily unreachable or waking up. Please try again shortly.',
        code: 'BACKEND_UNAVAILABLE'
      }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      }
    );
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

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}
