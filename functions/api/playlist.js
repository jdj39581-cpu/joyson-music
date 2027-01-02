// functions/api/playlist.js
// Native Cloudflare Pages Function for POST /api/playlist (overrides [[path]].js proxy).

import { jsonResponse, methodNotAllowed } from '../_lib/http.js';
import { analyzeMoodAndRecommend, buildItunesDiagnosticHeaders } from '../_lib/catalog.js';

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
    return jsonResponse({ error: 'Mood query is required' }, { status: 400, headers });
  }

  const mood = body?.mood;
  if (!mood || typeof mood !== 'string' || !mood.trim()) {
    return jsonResponse({ error: 'Mood query is required' }, { status: 400, headers });
  }

  const trimmedMood = mood.trim();
  if (trimmedMood.length > 200) {
    return jsonResponse({ error: 'Mood query must be 200 characters or fewer.' }, { status: 400, headers });
  }
  let upstreamDiag = null;
  try {
    const aiResult = await analyzeMoodAndRecommend(
      trimmedMood,
      { shuffle: Boolean(body?.shuffle) },
      {
        geminiApiKey: context?.env?.GEMINI_API_KEY || null,
        onDiagnostic: d => { upstreamDiag = d; }
      }
    );
    const spotifyUrl = `https://open.spotify.com/search/${encodeURIComponent(aiResult.spotifySearchQuery || trimmedMood)}`;

    return jsonResponse(
      {
        mood: trimmedMood,
        detectedMood: aiResult.detectedMood || null,
        vibeTitle: aiResult.vibeTitle,
        vibeDescription: aiResult.vibeDescription,
        emoji: aiResult.emoji,
        genre: aiResult.genre,
        energy: aiResult.energy,
        colorTheme: aiResult.colorTheme,
        playlistEmbedId: aiResult.playlistEmbedId || '37i9dQZF1DX0XUfTFmZeZw',
        spotifyUrl,
        searchQuery: aiResult.searchQuery || aiResult.spotifySearchQuery || trimmedMood,
        tracksSource: aiResult.tracksSource || 'catalog',
        usedFallback: Boolean(aiResult.usedFallback),
        tracks: aiResult.tracks || []
      },
      { status: 200, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  } catch {
    return jsonResponse(
      { error: 'Could not generate mood playlist. Please try again.' },
      { status: 500, headers: { ...headers, ...buildItunesDiagnosticHeaders(upstreamDiag) } }
    );
  }
}
