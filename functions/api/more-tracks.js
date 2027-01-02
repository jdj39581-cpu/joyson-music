// functions/api/more-tracks.js
// Native Cloudflare Pages Function for POST /api/more-tracks (overrides [[path]].js proxy).

import { jsonResponse, methodNotAllowed } from '../_lib/http.js';
import { getMoreTracksPage, buildItunesDiagnosticHeaders } from '../_lib/catalog.js';

export async function onRequest(context) {
  const method = (context?.request?.method || 'GET').toUpperCase();
  if (method !== 'POST') {
    return methodNotAllowed(['POST']);
  }

  const headers = { 'X-AuraBeat-Runtime': 'cloudflare-pages' };
  let body;
  try {
    body = await context.request.json();
  } catch {
    return jsonResponse({ error: 'Mood is required' }, { status: 400, headers });
  }

  const mood = body?.mood;
  if (!mood || typeof mood !== 'string' || !mood.trim()) {
    return jsonResponse({ error: 'Mood is required' }, { status: 400, headers });
  }
  const trimmedMood = mood.trim();
  if (trimmedMood.length > 200) {
    return jsonResponse({ error: 'Mood must be 200 characters or fewer.' }, { status: 400, headers });
  }

  if (body?.existingTitles !== undefined && !Array.isArray(body.existingTitles)) {
    return jsonResponse({ error: 'existingTitles must be an array.' }, { status: 400, headers });
  }
  if (Array.isArray(body?.existingTitles) && body.existingTitles.length > 500) {
    return jsonResponse({ error: 'existingTitles cannot exceed 500 entries.' }, { status: 400, headers });
  }

  let upstreamDiag = null;
  try {
    const existingTitles = Array.isArray(body?.existingTitles)
      ? body.existingTitles
          .filter(t => typeof t === 'string')
          .map(t => t.trim().slice(0, 200))
      : [];
    const result = await getMoreTracksPage(trimmedMood, existingTitles, body?.page, {
      onDiagnostic: d => { upstreamDiag = d; }
    });
    return jsonResponse(
      {
        tracks: result.tracks,
        hasMore: result.hasMore,
        nextPage: result.nextPage,
        sourceExhausted: result.sourceExhausted,
        totalQueries: result.totalQueries
      },
      { status: 200, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  } catch {
    return jsonResponse(
      { error: 'Failed to load more tracks' },
      { status: 500, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  }
}
