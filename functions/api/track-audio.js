// functions/api/track-audio.js
// Native Cloudflare Pages Function for GET /api/track-audio (overrides [[path]].js proxy).

import { jsonResponse, methodNotAllowed } from '../_lib/http.js';
import { fetchRealTrackAudio, buildItunesDiagnosticHeaders } from '../_lib/catalog.js';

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
  const title = (url.searchParams.get('title') || '').trim();
  const artist = (url.searchParams.get('artist') || '').trim();

  if (!title) {
    return jsonResponse({ error: 'Title is required' }, { status: 400, headers });
  }
  if (title.length > 200 || artist.length > 200) {
    return jsonResponse({ error: 'Title and artist must be 200 characters or fewer.' }, { status: 400, headers });
  }

  let upstreamDiag = null;
  try {
    const waitUntil = typeof context?.waitUntil === 'function' ? p => context.waitUntil(p) : null;
    const audioData = await fetchRealTrackAudio(title, artist, {
      cacheOrigin: url.origin,
      waitUntil,
      onDiagnostic: d => { upstreamDiag = d; }
    });
    return jsonResponse(
      audioData,
      { status: 200, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  } catch {
    return jsonResponse(
      { error: 'Could not fetch track audio' },
      { status: 500, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  }
}
