// functions/api/lyrics.js
// Native Cloudflare Pages Function for GET /api/lyrics (overrides [[path]].js proxy).

import { jsonResponse, methodNotAllowed, safeString, safeNumber } from '../_lib/http.js';
import { getSynchronizedLyrics } from '../_lib/lyrics.js';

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
  const album = (url.searchParams.get('album') || '').trim();
  const duration = url.searchParams.get('duration');
  const language = (url.searchParams.get('language') || '').trim();

  if (!title) {
    return jsonResponse({ error: 'Title is required' }, { status: 400, headers });
  }
  if (title.length > 200 || artist.length > 200 || album.length > 200) {
    return jsonResponse({ error: 'Title, artist, and album must be 200 characters or fewer.' }, { status: 400, headers });
  }
  if (language.length > 40) {
    return jsonResponse({ error: 'Language must be 40 characters or fewer.' }, { status: 400, headers });
  }

  try {
    const waitUntil = typeof context?.waitUntil === 'function' ? p => context.waitUntil(p) : null;
    const result = await getSynchronizedLyrics(
      {
        title,
        artist,
        album,
        duration: duration !== null && duration !== '' ? duration : null,
        language
      },
      {
        cacheOrigin: url.origin,
        waitUntil
      }
    );
    return jsonResponse(result, { status: 200, headers });
  } catch {
    return jsonResponse(
      {
        found: false,
        synced: false,
        lyrics: [],
        variants: [],
        plainLines: [],
        message: 'Failed to load lyrics from provider.',
        diagnostics: {
          query: {
            title: safeString(title, 200),
            artist: safeString(artist, 200),
            album: safeString(album, 200),
            duration: safeNumber(duration),
            language: safeString(language, 40)
          },
          provider: 'LRCLIB',
          searchQueries: [],
          selectedResult: null,
          cacheStatus: 'bypass',
          ambiguityDetected: false
        }
      },
      { status: 500, headers }
    );
  }
}
