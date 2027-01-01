// functions/api/health.js
// Native Cloudflare Pages Function for GET /api/health (overrides [[path]].js proxy).
// Serves directly at the edge with 0ms cold start and no Render dependency.

import { jsonResponse, methodNotAllowed } from '../_lib/http.js';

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

  return jsonResponse(
    {
      status: 'ok',
      time: new Date().toISOString()
    },
    { status: 200, headers }
  );
}
