// functions/api/network-info.js
// Native Cloudflare Pages Function for GET /api/network-info (overrides [[path]].js proxy).
// Returns the public request origin without relying on Node's `os` module or Render container IPs.

import { jsonResponse, methodNotAllowed, normalizeOrigin } from '../_lib/http.js';

export function onRequest(context) {
  const method = (context?.request?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return methodNotAllowed(['GET', 'HEAD']);
  }

  const headers = { 'X-AuraBeat-Runtime': 'cloudflare-pages' };
  if (method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...headers
      }
    });
  }

  const rawUrl = context?.request?.url || '';
  let port = null;
  let mobileUrl = null;

  try {
    const parsed = new URL(rawUrl);
    mobileUrl = normalizeOrigin(parsed.origin);
    port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
  } catch {
    mobileUrl = null;
    port = null;
  }

  return jsonResponse(
    {
      localIp: null,
      port,
      mobileUrl
    },
    { status: 200, headers }
  );
}
