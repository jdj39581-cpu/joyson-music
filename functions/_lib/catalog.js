// functions/_lib/catalog.js
// Pure Web Standard music discovery, mood detection, track-audio & enrichment helpers
// for Cloudflare Pages Functions (zero express, fs, os, axios, dotenv, or SDK deps).
// Preserves Stage D improvements: honest null stats, word-boundary matching, Konkani artwork fixes.

import { fetchWithTimeout, normalizeOrigin } from './http.js';
import { SONG_DATABASE, LANGUAGE_DISCOVERY_QUERIES, POPULAR_PLAYLIST_FALLBACKS } from './songs.js';

const AUDIO_CACHE_HIT_TTL_SEC = 6 * 60 * 60; // 6 hours
const AUDIO_CACHE_MISS_TTL_SEC = 5 * 60; // 5 minutes
const MAX_EXISTING_TITLES = 500;
const MAX_TITLE_CHARS = 200;
const ITUNES_USER_AGENT = 'AuraBeatMusicPlayer/2.0 (https://joyson-music.pages.dev)';
const DEFAULT_FALLBACK_ARTWORK = 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80';

function classifyHttpStatus(status) {
  if (status === 403) return 'http_403';
  if (status === 429) return 'http_429';
  if (status >= 500) return 'http_5xx';
  return 'http_other';
}

function classifyFetchError(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timeout';
  if (err?.name === 'SyntaxError') return 'parse';
  return 'network';
}

function mergeItunesDiagnostics(list) {
  const valid = (list || []).filter(Boolean);
  if (valid.length === 0) return { upstreamStatus: null, errorCategory: 'none', elapsedMs: 0 };
  const elapsedMs = valid.reduce((max, d) => Math.max(max, d.elapsedMs || 0), 0);
  const okHit = valid.find(d => d.errorCategory === 'ok');
  if (okHit) return { upstreamStatus: okHit.upstreamStatus, errorCategory: 'ok', elapsedMs };
  const firstErr = valid.find(d => d.errorCategory && d.errorCategory !== 'empty');
  if (firstErr) return { upstreamStatus: firstErr.upstreamStatus, errorCategory: firstErr.errorCategory, elapsedMs };
  const emptyHit = valid.find(d => d.errorCategory === 'empty');
  return { upstreamStatus: emptyHit?.upstreamStatus ?? 200, errorCategory: 'empty', elapsedMs };
}

export function buildItunesDiagnosticHeaders(diag) {
  if (!diag || diag.errorCategory === 'none') return {};
  return {
    'X-AuraBeat-Upstream': 'itunes',
    'X-AuraBeat-Upstream-Status': diag.upstreamStatus != null ? String(diag.upstreamStatus) : 'none',
    'X-AuraBeat-Upstream-Result': String(diag.errorCategory || 'unknown'),
    'X-AuraBeat-Upstream-Ms': String(Math.max(0, Math.round(diag.elapsedMs || 0)))
  };
}

async function fetchItunesSearch(url, timeoutMs, fetchImpl = globalThis.fetch) {
  const startedAt = Date.now();
  let res;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': ITUNES_USER_AGENT
        }
      },
      timeoutMs,
      fetchImpl
    );
  } catch (err) {
    return {
      ok: false,
      results: [],
      diagnostic: {
        upstreamStatus: null,
        errorCategory: classifyFetchError(err),
        elapsedMs: Date.now() - startedAt
      }
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      results: [],
      diagnostic: {
        upstreamStatus: res.status,
        errorCategory: classifyHttpStatus(res.status),
        elapsedMs: Date.now() - startedAt
      }
    };
  }

  let data;
  try {
    data = await res.json();
  } catch {
    return {
      ok: false,
      results: [],
      diagnostic: {
        upstreamStatus: res.status,
        errorCategory: 'parse',
        elapsedMs: Date.now() - startedAt
      }
    };
  }

  if (!data || !Array.isArray(data.results)) {
    return {
      ok: false,
      results: [],
      diagnostic: {
        upstreamStatus: res.status,
        errorCategory: 'parse',
        elapsedMs: Date.now() - startedAt
      }
    };
  }

  const results = data.results;
  return {
    ok: true,
    results,
    diagnostic: {
      upstreamStatus: res.status,
      errorCategory: results.length > 0 ? 'ok' : 'empty',
      elapsedMs: Date.now() - startedAt
    }
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasWholeWord(text, term) {
  if (!text || !term) return false;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?=$|[^\\p{L}\\p{N}])`, 'iu');
  return pattern.test(text);
}

export function normalizeTitle(str) {
  const base = (str || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '');
  return (base.match(/[\p{L}\p{M}\p{N}]/gu) || []).join('');
}

function isDuplicate(title, existingSet) {
  const norm = normalizeTitle(title);
  if (!norm) return false;
  for (const ex of existingSet) {
    if (ex === norm || (ex.length > 4 && norm.length > 4 && (ex.includes(norm) || norm.includes(ex)))) {
      return true;
    }
  }
  return false;
}

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getEdgeCache(cacheImpl) {
  if (cacheImpl) return cacheImpl;
  try {
    if (typeof caches !== 'undefined' && caches?.default) return caches.default;
  } catch {}
  return null;
}

function formatDurationMs(durationMs) {
  if (!durationMs || durationMs <= 0) return null;
  const mins = Math.floor(durationMs / 60000);
  const secs = Math.floor((durationMs % 60000) / 1000);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function detectLanguage(query = '') {
  const lower = String(query).toLowerCase();
  if (hasWholeWord(lower, 'kannada') || hasWholeWord(lower, 'sandalwood')) return 'kannada';
  if (hasWholeWord(lower, 'konkani') || hasWholeWord(lower, 'goa') || hasWholeWord(lower, 'mangalore')) return 'konkani';
  if (hasWholeWord(lower, 'telugu') || hasWholeWord(lower, 'tollywood')) return 'telugu';
  if (hasWholeWord(lower, 'malayalam') || hasWholeWord(lower, 'mollywood') || hasWholeWord(lower, 'kerala')) return 'malayalam';
  if (hasWholeWord(lower, 'tamil') || hasWholeWord(lower, 'kollywood')) return 'tamil';
  if (hasWholeWord(lower, 'punjabi')) return 'punjabi';
  if (hasWholeWord(lower, 'hindi') || hasWholeWord(lower, 'bollywood') || hasWholeWord(lower, 'desi')) return 'hindi';
  if (hasWholeWord(lower, 'english') || hasWholeWord(lower, 'pop') || hasWholeWord(lower, 'western') || hasWholeWord(lower, 'billboard')) return 'english';
  return null;
}

export async function searchLiveMusicCatalog(
  query,
  country = 'IN',
  limit = 40,
  fetchImpl = globalThis.fetch,
  onDiagnostic = null
) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=${encodeURIComponent(country)}&entity=song&limit=${limit}`;
  const out = await fetchItunesSearch(url, 3500, fetchImpl);
  if (typeof onDiagnostic === 'function') onDiagnostic(out.diagnostic);
  if (!out.ok) return [];

  return out.results.map(r => {
    const durationMs = r.trackTimeMillis || 0;
    return {
      title: r.trackName,
      artist: r.artistName,
      album: r.collectionName || '',
      duration: formatDurationMs(durationMs),
      durationMs: durationMs > 0 ? durationMs : null,
      durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
      durationKnown: durationMs > 0,
      streamCount: null,
      popularity: null,
      reason: 'Trending from global catalog',
      artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg') : null,
      previewUrl: r.previewUrl || null,
      spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(r.trackName + ' ' + r.artistName)}`,
      youtubeUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(r.trackName + ' ' + r.artistName + ' official song')}`,
      appleMusicUrl: r.trackViewUrl || null,
      candidateVideoIds: [],
      youtubeVideoId: null
    };
  });
}

const AUDIO_VERSION_TAG_PATTERNS = [
  ['remix', /\bremix\b|\bflip\b|\bbootleg\b|\bclub mix\b|\bdj mix\b/i],
  ['cover', /\bcover\b|\btribute\b/i],
  ['instrumental', /\binstrumental\b|\bkaraoke\b|\bminus one\b/i],
  ['acoustic', /\bacoustic\b|\bunplugged\b/i],
  ['slowed', /\bslowed\b|\breverb\b/i],
  ['sped_up', /\bsped[\s-]?up\b|\bnightcore\b/i],
  ['lofi', /\blo[\s-]?fi\b/i]
];

const LIVE_TRACK_RE = /\blive\b|\bin concert\b/i;
const LIVE_ALBUM_RE = /\bin concert\b|\blive\s+(?:at|in|from|on|recording|session|sessions|version|album|acoustic|unplugged|concert|tour|edition|show|performance)\b|\blive\s+\d{4}\b|\(\s*live\b|\[\s*live\b|\blive\s*$/i;

function extractAudioVersionTags(trackName, collectionName = '') {
  const titleStr = String(trackName || '');
  const albumStr = String(collectionName || '');
  const combined = `${titleStr} ${albumStr}`;
  const tags = new Set();
  for (const [label, regex] of AUDIO_VERSION_TAG_PATTERNS) {
    if (regex.test(combined)) tags.add(label);
  }
  if (LIVE_TRACK_RE.test(titleStr) || LIVE_ALBUM_RE.test(albumStr)) {
    tags.add('live');
  }
  return tags;
}

function extractArtistNames(artistStr) {
  return String(artistStr || '')
    .split(/,|&|•|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\/|\bx\b/i)
    .map(part => normalizeTitle(part))
    .filter(tok => tok.length >= 2);
}

function hasArtistOverlap(reqArtist, candArtist) {
  const reqTokens = extractArtistNames(reqArtist);
  if (reqTokens.length === 0) return { matched: false, primaryMatched: false };
  const candTokens = extractArtistNames(candArtist);
  if (candTokens.length === 0) return { matched: false, primaryMatched: false };
  const primaryReq = reqTokens[0];
  const primaryCand = candTokens[0];
  const primaryMatched = candTokens.some(ct => ct === primaryReq) || reqTokens.some(rt => rt === primaryCand);
  const anyMatched = reqTokens.some(rt => candTokens.some(ct => rt === ct));
  return { matched: anyMatched, primaryMatched };
}

export function selectStrictItunesAudioMatch(results, reqTitle, reqArtist = '') {
  if (!Array.isArray(results) || results.length === 0) return null;
  const normReqTitle = normalizeTitle(reqTitle);
  if (!normReqTitle) return null;
  const reqTags = extractAudioVersionTags(reqTitle);
  const hasReqArtist = extractArtistNames(reqArtist).length > 0;

  const scored = [];
  for (const cand of results) {
    if (!cand || typeof cand !== 'object' || !cand.trackName) continue;
    const normCandTitle = normalizeTitle(cand.trackName);
    if (!normCandTitle || normCandTitle !== normReqTitle) continue;

    const candTags = extractAudioVersionTags(cand.trackName, cand.collectionName || '');
    let versionOk = true;
    for (const tag of candTags) {
      if (!reqTags.has(tag)) { versionOk = false; break; }
    }
    if (!versionOk) continue;
    for (const tag of reqTags) {
      if (!candTags.has(tag)) { versionOk = false; break; }
    }
    if (!versionOk) continue;

    let score = 100;
    const overlap = hasArtistOverlap(reqArtist, cand.artistName || '');
    if (hasReqArtist) {
      if (!overlap.matched) continue;
      score += overlap.primaryMatched ? 60 : 30;
    }
    const candPrimaryArtist = extractArtistNames(cand.artistName || '')[0] || '';
    if (cand.previewUrl) score += 20;
    scored.push({ cand, score, candPrimaryArtist });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const topScore = scored[0].score;
  const topCandidates = scored.filter(x => x.score === topScore);
  const distinctArtists = new Set(topCandidates.map(x => x.candPrimaryArtist).filter(Boolean));
  if (distinctArtists.size > 1) return null;
  return topCandidates[0].cand;
}

export async function fetchRealTrackAudio(
  title,
  artist = '',
  { fetchImpl = globalThis.fetch, cacheImpl = null, cacheOrigin = null, waitUntil = null, onDiagnostic = null } = {}
) {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();
  const cacheKey = `${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
  const edgeCache = getEdgeCache(cacheImpl);
  const safeOrigin = normalizeOrigin(cacheOrigin);
  const cacheReq = (edgeCache && safeOrigin)
    ? new Request(`${safeOrigin}/__cache/track-audio?k=${encodeURIComponent(cacheKey)}`, { method: 'GET' })
    : null;

  if (edgeCache && cacheReq) {
    try {
      const hit = await edgeCache.match(cacheReq);
      if (hit) {
        if (typeof onDiagnostic === 'function') {
          onDiagnostic({ upstreamStatus: null, errorCategory: 'cache_hit', elapsedMs: 0 });
        }
        return await hit.json();
      }
    } catch {}
  }

  const primaryArtist = cleanArtist.split(',')[0].split('&')[0].trim();
  const searchQueries = [
    `${cleanTitle} ${primaryArtist}`.trim(),
    `${cleanTitle} ${cleanArtist}`.trim(),
    cleanTitle
  ];
  const seenQ = new Set();

  const writeCache = async (value, ttlSec) => {
    if (!edgeCache || !cacheReq) return;
    const resp = new Response(JSON.stringify(value), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${ttlSec}`
      }
    });
    const p = Promise.resolve(edgeCache.put(cacheReq, resp)).catch(() => {});
    if (typeof waitUntil === 'function') waitUntil(p);
    else await p;
  };

  let hadUpstreamError = false;
  const diagnostics = [];

  for (const q of searchQueries) {
    if (!q || seenQ.has(q)) continue;
    seenQ.add(q);
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=5`;
    const out = await fetchItunesSearch(url, 1500, fetchImpl);
    diagnostics.push(out.diagnostic);
    if (!out.ok) {
      hadUpstreamError = true;
      continue;
    }
    const match = selectStrictItunesAudioMatch(out.results, cleanTitle, cleanArtist);
    if (match) {
      const durationMs = match.trackTimeMillis || 0;
      const audioResult = {
        realTitle: cleanTitle,
        realArtist: cleanArtist,
        album: match.collectionName || '',
        artworkUrl: match.artworkUrl100 ? match.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg') : null,
        previewUrl: match.previewUrl || null,
        duration: formatDurationMs(durationMs),
        durationMs: durationMs > 0 ? durationMs : null,
        durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
        durationKnown: durationMs > 0,
        appleMusicUrl: match.trackViewUrl || null
      };
      if (typeof onDiagnostic === 'function') {
        onDiagnostic(mergeItunesDiagnostics(diagnostics));
      }
      await writeCache(audioResult, AUDIO_CACHE_HIT_TTL_SEC);
      return audioResult;
    }
  }

  const finalDiag = mergeItunesDiagnostics(diagnostics);
  if (typeof onDiagnostic === 'function') {
    onDiagnostic(finalDiag);
  }

  const defaultResult = {
    realTitle: cleanTitle,
    realArtist: cleanArtist,
    album: '',
    artworkUrl: null,
    previewUrl: null,
    duration: null,
    durationMs: null,
    durationSeconds: null,
    durationKnown: false,
    appleMusicUrl: null
  };

  // Never cache upstream 403/429/5xx/timeout/network/parse failures as genuine misses.
  // Preserve 300s caching strictly for genuine HTTP 200 empty iTunes responses.
  if (!hadUpstreamError) {
    await writeCache(defaultResult, AUDIO_CACHE_MISS_TTL_SEC);
  }
  return defaultResult;
}

export function enrichTracksFast(tracks, defaultLanguage = null) {
  return (tracks || []).map(t => {
    const songTitle = t.title;
    const songArtist = t.artist;
    const popScore = typeof t.popularity === 'number' ? t.popularity : null;
    const streams = t.streamCount || null;
    const ytQuery = encodeURIComponent(`${songTitle} ${songArtist} official song`);
    const hasKnownDuration = Boolean(
      t.durationKnown === true ||
      (typeof t.durationSeconds === 'number' && t.durationSeconds > 5) ||
      (typeof t.durationMs === 'number' && t.durationMs > 5000) ||
      (typeof t.duration === 'string' && /^\d{1,2}:\d{2}$/.test(t.duration.trim()))
    );
    const cachedVideoIds = Array.isArray(t.candidateVideoIds) && t.candidateVideoIds.length > 0
      ? t.candidateVideoIds
      : (t.youtubeVideoId ? [t.youtubeVideoId] : []);
    const resolvedVideoId = t.youtubeVideoId || cachedVideoIds[0] || null;

    return {
      title: songTitle,
      artist: songArtist,
      album: t.album || '',
      language: t.language || defaultLanguage || null,
      duration: hasKnownDuration ? t.duration : null,
      durationMs: t.durationMs || null,
      durationSeconds: t.durationSeconds || null,
      durationKnown: hasKnownDuration,
      popularity: popScore,
      streamCount: streams,
      reason: t.reason || 'Popular Blockbuster DJ Hit',
      artworkUrl: t.artworkUrl || (resolvedVideoId ? `https://i.ytimg.com/vi/${resolvedVideoId}/hqdefault.jpg` : DEFAULT_FALLBACK_ARTWORK),
      previewUrl: t.previewUrl || null,
      youtubeVideoId: resolvedVideoId,
      candidateVideoIds: cachedVideoIds,
      spotifyUrl: t.spotifyUrl || `https://open.spotify.com/search/${encodeURIComponent(songTitle + ' ' + songArtist)}`,
      youtubeUrl: resolvedVideoId
        ? `https://www.youtube.com/watch?v=${resolvedVideoId}`
        : `https://www.youtube.com/results?search_query=${ytQuery}`,
      appleMusicUrl: t.appleMusicUrl || null
    };
  });
}

export function deduplicateTracks(trackList) {
  const byKey = new Map();
  const orderedKeys = [];
  for (const t of trackList || []) {
    if (!t || !t.title) continue;
    const normTitle = normalizeTitle(t.title);
    if (!normTitle) continue;
    const primaryArtist = extractArtistNames(t.artist || '')[0] || normalizeTitle(t.artist || '');
    const tags = [...extractAudioVersionTags(t.title)].sort().join(',');
    const key = `${normTitle}::${primaryArtist}::${tags}`;
    if (!byKey.has(key)) {
      byKey.set(key, t);
      orderedKeys.push(key);
    } else if (!byKey.get(key).previewUrl && t.previewUrl) {
      byKey.set(key, t);
    }
  }
  return orderedKeys.map(k => byKey.get(k));
}

// Maintainable local mood-keyword expansion map (works without requiring Gemini API).
// Expands short mood-only phrases into descriptive music search queries.
export const MOOD_PHRASE_EXPANSIONS = Object.freeze({
  'rainy evening': 'rainy evening acoustic lofi romantic songs',
  'rainy night': 'rainy night chill acoustic romantic songs',
  'rainy day': 'rainy monsoon romantic acoustic songs',
  heartbreak: 'heartbreak sad soulful breakup songs',
  'heartbroken': 'heartbreak sad soulful breakup songs',
  breakup: 'breakup sad emotional ballad songs',
  'sad mood': 'sad emotional soulful breakup songs',
  'peaceful night': 'peaceful night calm acoustic chill songs',
  'romantic mood': 'romantic love melodious acoustic hits',
  'energetic workout': 'energetic workout gym pump hype hits',
  'late night chill': 'late night chill lofi calm songs',
  'morning coffee': 'morning coffee acoustic chill indie songs',
  'long drive': 'long drive road trip chill pop songs',
  'study focus': 'calm lofi instrumental study focus beats',
  'party night': 'party dance club dj hits'
});

export async function detectMoodMetadata(rawInput, { geminiApiKey = null, fetchImpl = globalThis.fetch } = {}) {
  const text = String(rawInput || '').trim();
  const lower = text.toLowerCase().replace(/\s+/g, ' ');

  const MOOD_RULES = [
    { keys: ['heartbreak', 'heartbroken', 'broken', 'sad', 'sadness', 'melancholy', 'tears', 'lonely', 'cry', 'miss', 'breakup', 'pain'], detectedMood: 'Heartbreak & Melancholy', emoji: '💔', colorTheme: ['#3b82f6', '#1e1b4b'], searchQuery: 'sad soulful romantic songs' },
    { keys: ['rain', 'rainy', 'drizzle', 'monsoon', 'storm', 'cloudy', 'barish', 'baarish'], detectedMood: 'Rainy Day Vibes', emoji: '🌧️', colorTheme: ['#06b6d4', '#0f172a'], searchQuery: 'rainy monsoon romantic acoustic songs' },
    { keys: ['workout', 'gym', 'beast', 'run', 'fitness', 'pump', 'cardio', 'energetic', 'energy', 'hype', 'power'], detectedMood: 'High-Octane Workout', emoji: '🔥', colorTheme: ['#ef4444', '#7c2d12'], searchQuery: 'high energy workout gym hype songs' },
    { keys: ['party', 'dance', 'club', 'dj', 'friday', 'wedding', 'mass'], detectedMood: 'Party & Dance Energy', emoji: '💃', colorTheme: ['#ec4899', '#3b0764'], searchQuery: 'party dance club dj hits' },
    { keys: ['romantic', 'romance', 'love', 'loving', 'sweetheart', 'date', 'crush', 'cuddle', 'kiss', 'ishq'], detectedMood: 'Pure Romance', emoji: '❤️', colorTheme: ['#f43f5e', '#4c0519'], searchQuery: 'romantic love melodious hits' },
    { keys: ['chill', 'lofi', 'relax', 'coffee', 'calm', 'sleep', 'peace', 'peaceful', 'soothing', 'serene', 'unwind', 'cozy', 'study', 'focus'], detectedMood: 'Chill & Deep Focus', emoji: '🌙', colorTheme: ['#22d3ee', '#0f172a'], searchQuery: 'chill lofi acoustic relax beats' },
    { keys: ['drive', 'night', 'highway', 'midnight', 'car', 'synth'], detectedMood: 'Midnight Drive', emoji: '🚗', colorTheme: ['#06b6d4', '#1e293b'], searchQuery: 'night drive synthwave chill pop' },
    { keys: ['happy', 'sunny', 'morning', 'joy', 'feel good', 'celebrate'], detectedMood: 'Feel-Good Euphoria', emoji: '☀️', colorTheme: ['#22c55e', '#064e3b'], searchQuery: 'happy feel good upbeat pop hits' }
  ];

  const exactExpansion = MOOD_PHRASE_EXPANSIONS[lower] || null;
  for (const rule of MOOD_RULES) {
    if (rule.keys.some(k => hasWholeWord(lower, k))) {
      const expandedQuery = exactExpansion
        || (text.split(/\s+/).length >= 3 ? `${rule.searchQuery} ${text}` : rule.searchQuery);
      return { ...rule, searchQuery: expandedQuery };
    }
  }
  if (exactExpansion) {
    return {
      detectedMood: `${text.charAt(0).toUpperCase() + text.slice(1)} Mix`,
      emoji: '🎵',
      colorTheme: ['#06b6d4', '#0f172a'],
      searchQuery: exactExpansion,
      vibeDescription: null
    };
  }

  // Optional direct Gemini REST call (no SDK, never logs key or fails mood generation)
  const key = typeof geminiApiKey === 'string' ? geminiApiKey.trim() : '';
  if (key && text.split(/\s+/).length >= 3) {
    try {
      const prompt = `Analyze the user's music mood/request: "${text}". Return ONLY valid JSON: {"detectedMood":"Short 2-3 word mood name","emoji":"1 emoji","searchQuery":"4-6 music search keywords matching the mood","vibeDescription":"1 sentence description"}`;
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 200 }
          })
        },
        2200,
        fetchImpl
      );
      if (res.ok) {
        const data = await res.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleaned = rawText.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed && parsed.searchQuery) {
          return {
            detectedMood: parsed.detectedMood || 'Custom Vibe',
            emoji: parsed.emoji || '🎵',
            colorTheme: ['#06b6d4', '#0f172a'],
            searchQuery: parsed.searchQuery,
            vibeDescription: parsed.vibeDescription || null
          };
        }
      }
    } catch {}
  }

  return null;
}

export async function searchUniversalMusicCatalog(
  query,
  limit = 40,
  { fetchImpl = globalThis.fetch, onDiagnostic = null } = {}
) {
  const qLower = String(query || '').toLowerCase().trim();
  if (!qLower) return [];

  const localMatches = [];
  for (const lang of Object.keys(SONG_DATABASE)) {
    const matched = SONG_DATABASE[lang].filter(s =>
      s.title.toLowerCase().includes(qLower) ||
      s.artist.toLowerCase().includes(qLower)
    );
    if (matched.length > 0) {
      localMatches.push(...matched.map(s => ({ ...s, language: s.language || lang })));
    }
  }

  // Official iTunes IN + US parallel search (conserves YouTube Data API quota for playback!)
  const diagnostics = [];
  const collectDiag = d => diagnostics.push(d);
  const [itunesInRes, itunesUsRes] = await Promise.allSettled([
    searchLiveMusicCatalog(query, 'IN', 35, fetchImpl, collectDiag),
    searchLiveMusicCatalog(query, 'US', 25, fetchImpl, collectDiag)
  ]);

  if (typeof onDiagnostic === 'function') {
    onDiagnostic(mergeItunesDiagnostics(diagnostics));
  }

  const itunesIn = itunesInRes.status === 'fulfilled' ? itunesInRes.value : [];
  const itunesUs = itunesUsRes.status === 'fulfilled' ? itunesUsRes.value : [];
  const unique = deduplicateTracks([...localMatches, ...itunesIn, ...itunesUs]);
  return unique.slice(0, limit);
}

export async function analyzeMoodAndRecommend(
  mood,
  options = {},
  { geminiApiKey = null, fetchImpl = globalThis.fetch, onDiagnostic = null } = {}
) {
  const detectedLang = detectLanguage(mood);

  if (detectedLang && SONG_DATABASE[detectedLang]) {
    const rawCurated = SONG_DATABASE[detectedLang];
    let combinedList;
    if (options.shuffle) {
      combinedList = shuffleArray(rawCurated);
      if (combinedList.length > 1 && combinedList[0].title === rawCurated[0].title) {
        const swapIdx = 1 + Math.floor(Math.random() * (combinedList.length - 1));
        [combinedList[0], combinedList[swapIdx]] = [combinedList[swapIdx], combinedList[0]];
      }
    } else {
      combinedList = [...rawCurated].sort((a, b) => (b.popularity || 80) - (a.popularity || 80));
    }

    const enrichedTracks = enrichTracksFast(deduplicateTracks(combinedList), detectedLang);

    const langTitles = {
      kannada: 'Kannada Blockbuster DJ Hits & Sandalwood Mix',
      hindi: 'Bollywood DJ Remixes & Party Hits',
      konkani: 'Konkani Coastal Baila & Brass Classics',
      telugu: 'Telugu Mass Anthems & DJ Blockbusters',
      malayalam: 'Malayalam Viral Party Hits & Beats',
      tamil: 'Tamil Mass Kuthu & Party Anthems',
      punjabi: 'Punjabi Banger DJ Hits & Trap Pop',
      english: 'Global Billboard Top DJ & Pop Hits'
    };

    const langDescriptions = {
      kannada: '100% pure Sandalwood high-bass mass beats, party DJ hits, and evergreen romantic chartbusters.',
      hindi: '100% pure Bollywood party remixes, high-energy dance anthems, and top-streamed love hits.',
      konkani: '100% pure Goan and Mangalorean coastal baila anthems, brass jazz, and festive dance classics.',
      telugu: '100% pure Tollywood blockbuster party tracks, electrifying mass beats, and top dance hits.',
      malayalam: '100% pure Mollywood viral party anthems, trap grooves, and high-energy festival beats.',
      tamil: '100% pure Kollywood mass kuthu anthems, high-voltage dance beats, and chartbuster melodies.',
      punjabi: '100% pure high-energy Punjabi trap bangers, urban hip-hop swagger, and club DJ hits.',
      english: '100% pure global Billboard dance pop, synthwave chartbusters, and high-energy party anthems.'
    };

    const langEmojis = {
      kannada: '🟡❤️',
      hindi: '🇮🇳💃',
      konkani: '🌴🌊',
      telugu: '🕺🔥',
      malayalam: '🥥🌴',
      tamil: '✨🔥',
      punjabi: '👳💥',
      english: '🇺🇸🎵'
    };

    const colorThemes = {
      kannada: ['#eab308', '#dc2626'],
      hindi: ['#f59e0b', '#ef4444'],
      konkani: ['#10b981', '#06b6d4'],
      telugu: ['#8b5cf6', '#ec4899'],
      malayalam: ['#059669', '#10b981'],
      tamil: ['#f97316', '#ef4444'],
      punjabi: ['#e11d48', '#f59e0b'],
      english: ['#3b82f6', '#8b5cf6']
    };

    return {
      vibeTitle: langTitles[detectedLang] || `${detectedLang.toUpperCase()} Collection`,
      vibeDescription: langDescriptions[detectedLang] || `100% authentic ${detectedLang} songs.`,
      emoji: langEmojis[detectedLang] || '🎵✨',
      genre: `${detectedLang.charAt(0).toUpperCase() + detectedLang.slice(1)} Hits`,
      energy: '98% High Voltage',
      colorTheme: colorThemes[detectedLang] || ['#6366f1', '#a855f7'],
      spotifySearchQuery: `${detectedLang} party songs`,
      playlistEmbedId: POPULAR_PLAYLIST_FALLBACKS[detectedLang] || POPULAR_PLAYLIST_FALLBACKS.party,
      spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(detectedLang + ' top party hits')}`,
      tracksSource: 'curated_language',
      usedFallback: false,
      tracks: deduplicateTracks(enrichedTracks)
    };
  }

  const moodMeta = await detectMoodMetadata(mood, { geminiApiKey, fetchImpl });
  const searchQuery = moodMeta?.searchQuery || mood;
  const diagnostics = [];
  const collectDiag = d => diagnostics.push(d);
  let baseTracks = await searchUniversalMusicCatalog(searchQuery, 50, { fetchImpl, onDiagnostic: collectDiag });

  if (baseTracks.length === 0 && searchQuery !== mood) {
    baseTracks = await searchUniversalMusicCatalog(mood, 40, { fetchImpl, onDiagnostic: collectDiag });
  }
  const mergedDiag = diagnostics.length > 0 ? mergeItunesDiagnostics(diagnostics) : null;
  if (typeof onDiagnostic === 'function' && mergedDiag) {
    onDiagnostic(mergedDiag);
  }
  const hadUpstreamError = Boolean(
    mergedDiag &&
    mergedDiag.errorCategory &&
    mergedDiag.errorCategory !== 'ok' &&
    mergedDiag.errorCategory !== 'empty'
  );

  let usedFallback = false;
  let tracksSource = 'catalog';
  if (baseTracks.length === 0) {
    usedFallback = true;
    tracksSource = 'generic_fallback';
    baseTracks = SONG_DATABASE.hindi;
  } else if (baseTracks.length < 5 && hadUpstreamError) {
    // Preserve genuine local match(es) (e.g. "Blinding Lights" — The Weeknd) while signaling
    // the browser to enrich the rest of the worldwide playlist via browser-direct iTunes.
    usedFallback = true;
    tracksSource = 'partial_local_fallback';
  }

  let sortedFinal;
  if (options.shuffle) {
    sortedFinal = shuffleArray(baseTracks);
    if (sortedFinal.length > 1 && sortedFinal[0].title === baseTracks[0].title) {
      const swapIdx = 1 + Math.floor(Math.random() * (sortedFinal.length - 1));
      [sortedFinal[0], sortedFinal[swapIdx]] = [sortedFinal[swapIdx], sortedFinal[0]];
    }
  } else {
    sortedFinal = [...baseTracks].sort((a, b) => (b.popularity || 80) - (a.popularity || 80));
  }

  const enrichedTracks = enrichTracksFast(deduplicateTracks(sortedFinal));
  return {
    vibeTitle: moodMeta?.detectedMood || `${mood.charAt(0).toUpperCase() + mood.slice(1)} Mix`,
    detectedMood: moodMeta?.detectedMood || null,
    vibeDescription: moodMeta?.vibeDescription || `AI-curated tracks for "${mood}" with real-time synchronized lyrics.`,
    emoji: moodMeta?.emoji || '🎵✨',
    genre: moodMeta?.detectedMood ? `AI Mood • ${moodMeta.detectedMood}` : 'Universal Worldwide Collection',
    energy: '98% High Energy',
    colorTheme: moodMeta?.colorTheme || ['#06b6d4', '#0f172a'],
    spotifySearchQuery: searchQuery,
    playlistEmbedId: POPULAR_PLAYLIST_FALLBACKS.chill,
    spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(searchQuery)}`,
    searchQuery,
    tracksSource,
    usedFallback,
    tracks: deduplicateTracks(enrichedTracks)
  };
}

export async function getMoreTracksPage(
  mood,
  existingTitles = [],
  page = 0,
  { fetchImpl = globalThis.fetch, onDiagnostic = null } = {}
) {
  const safePage = Math.max(0, Math.floor(Number(page) || 0));
  const boundedExisting = Array.isArray(existingTitles)
    ? existingTitles
        .slice(0, MAX_EXISTING_TITLES)
        .filter(t => typeof t === 'string')
        .map(t => t.slice(0, MAX_TITLE_CHARS))
    : [];
  const normalizedExisting = new Set(boundedExisting.map(t => normalizeTitle(t)).filter(Boolean));
  const detectedLang = detectLanguage(mood);
  const rawMood = String(mood || '').trim() || 'popular music';

  const queryBank = (detectedLang && LANGUAGE_DISCOVERY_QUERIES[detectedLang])
    ? LANGUAGE_DISCOVERY_QUERIES[detectedLang]
    : [rawMood, `${rawMood} hits`, `${rawMood} chill`, `${rawMood} mix`];

  const totalQueries = queryBank.length;
  if (safePage >= totalQueries) {
    return {
      tracks: [],
      hasMore: false,
      nextPage: safePage,
      sourceExhausted: true,
      totalQueries,
      queryUsed: null
    };
  }

  const queryUsed = queryBank[safePage];
  const candidatePool = [];

  if (safePage === 0 && detectedLang && SONG_DATABASE[detectedLang]) {
    candidatePool.push(...SONG_DATABASE[detectedLang].filter(s => !isDuplicate(s.title, normalizedExisting)));
  }

  const primaryCountry = detectedLang === 'english' ? 'US' : 'IN';
  const secondaryCountry = detectedLang === 'english' ? 'GB' : 'US';
  const diagnostics = [];
  const collectDiag = d => diagnostics.push(d);
  const [itunesPrimaryRes, itunesSecondaryRes] = await Promise.allSettled([
    searchLiveMusicCatalog(queryUsed, primaryCountry, 200, fetchImpl, collectDiag),
    searchLiveMusicCatalog(queryUsed, secondaryCountry, 100, fetchImpl, collectDiag)
  ]);

  if (typeof onDiagnostic === 'function') {
    onDiagnostic(mergeItunesDiagnostics(diagnostics));
  }

  const primaryTracks = itunesPrimaryRes.status === 'fulfilled' ? itunesPrimaryRes.value : [];
  const secondaryTracks = itunesSecondaryRes.status === 'fulfilled' ? itunesSecondaryRes.value : [];

  for (const track of [...primaryTracks, ...secondaryTracks]) {
    if (!track || !track.title) continue;
    if (isDuplicate(track.title, normalizedExisting)) continue;
    candidatePool.push(track);
  }

  const uniqueTracks = deduplicateTracks(enrichTracksFast(candidatePool, detectedLang || undefined));
  const nextPage = safePage + 1;
  const hasMore = nextPage < totalQueries;

  return {
    tracks: uniqueTracks.slice(0, 60),
    hasMore,
    nextPage,
    sourceExhausted: !hasMore,
    totalQueries,
    queryUsed
  };
}
