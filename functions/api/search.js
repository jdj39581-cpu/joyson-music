// functions/api/search.js
// Native Cloudflare Pages Function for GET /api/search (overrides [[path]].js proxy).

import { jsonResponse, methodNotAllowed } from '../_lib/http.js';
import { searchUniversalMusicCatalog, buildItunesDiagnosticHeaders } from '../_lib/catalog.js';

export async function onRequest(context) {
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

  const url = new URL(context.request.url);
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) {
    return jsonResponse({ results: [] }, { status: 200, headers });
  }
  if (q.length > 200) {
    return jsonResponse({ error: 'Search query must be 200 characters or fewer.' }, { status: 400, headers });
  }

  let upstreamDiag = null;
  try {
    const results = await searchUniversalMusicCatalog(q, 40, {
      onDiagnostic: d => { upstreamDiag = d; }
    });
    return jsonResponse(
      { results },
      { status: 200, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  } catch {
    return jsonResponse(
      { error: 'Search failed' },
      { status: 500, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  }
}
