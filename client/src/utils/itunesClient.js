// client/src/utils/itunesClient.js
// Browser-direct official Apple iTunes Search API client.
// Reduces shared Cloudflare/Render egress HTTP 429s by using each listener's own IP quota.
// Simple GET with credentials: 'omit' — zero API keys, zero cookies, zero CORS preflight.

import { publicApiFetch } from './apiClient.js';

export const ITUNES_SEARCH_ENDPOINT = 'https://itunes.apple.com/search';
const MAX_CACHE_ENTRIES = 200;
const DEFAULT_HIT_TTL_SEC = 6 * 60 * 60; // 6h fallback if Cache-Control header absent/unreadable
const GENUINE_MISS_TTL_SEC = 5 * 60; // 5m for genuine HTTP 200 empty results
const MAX_TTL_SEC = 24 * 60 * 60; // Respect Apple's max-age=86400 cap

export const LANGUAGE_DISCOVERY_QUERIES = {
  konkani: [
    'Konkani',
    'Goan Konkani',
    'Mangalorean Konkani',
    'Konkani baila',
    'Konkani songs',
    'Konkani love songs',
    'Lorna Konkani',
    'Wilfy Rebimbus',
    'Konkani devotional',
    'Konkani hymns'
  ],
  kannada: [
    'Kannada hits',
    'Sandalwood hits',
    'Kannada melody',
    'Kannada mass',
    'Kannada love songs',
    'Kannada movie songs',
    'Kannada classics'
  ],
  hindi: [
    'Bollywood hits',
    'Hindi romantic',
    'Bollywood romantic',
    'Hindi party',
    'Bollywood party',
    'Bollywood retro',
    'Arijit Singh'
  ],
  telugu: [
    'Telugu hits',
    'Telugu melody',
    'Telugu love songs',
    'Telugu movie songs',
    'Telugu classics',
    'Devi Sri Prasad Telugu'
  ],
  malayalam: [
    'Malayalam hits',
    'Malayalam love songs',
    'Malayalam movie songs',
    'Malayalam party',
    'Vineeth Sreenivasan'
  ],
  tamil: [
    'Tamil hits',
    'Kollywood kuthu',
    'Tamil love songs',
    'Tamil movie songs',
    'Ilaiyaraaja Tamil'
  ],
  punjabi: [
    'Punjabi hits',
    'Punjabi love songs',
    'Diljit Dosanjh',
    'Punjabi classics',
    'Punjabi trap'
  ],
  english: [
    'English pop songs',
    'Classic rock songs',
    'Modern R&B hits',
    'Acoustic singer songwriter',
    'Dance pop hits',
    'Indie pop chill'
  ]
};

const responseCache = new Map(); // url -> { data, expiresAt }
const inFlightRequests = new Map(); // url -> Promise

export function clearItunesClientCache() {
  responseCache.clear();
  inFlightRequests.clear();
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeWord(text, term) {
  if (!text || !term) return false;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?=$|[^\\p{L}\\p{N}])`, 'iu');
  return pattern.test(text);
}

export function detectLanguageClient(query = '') {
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

export function normalizeItunesTitle(str) {
  const base = (str || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '');
  return (base.match(/[\p{L}\p{M}\p{N}]/gu) || []).join('');
}

function isDuplicateTitle(title, existingSet) {
  const norm = normalizeItunesTitle(title);
  if (!norm) return false;
  for (const ex of existingSet) {
    if (ex === norm || (ex.length > 4 && norm.length > 4 && (ex.includes(norm) || norm.includes(ex)))) {
      return true;
    }
  }
  return false;
}

function formatDurationMs(durationMs) {
  if (!durationMs || durationMs <= 0) return null;
  const mins = Math.floor(durationMs / 60000);
  const secs = Math.floor((durationMs % 60000) / 1000);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function parseMaxAgeSeconds(cacheControlHeader, fallbackSec = DEFAULT_HIT_TTL_SEC) {
  if (!cacheControlHeader || typeof cacheControlHeader !== 'string') return fallbackSec;
  if (/no-store|no-cache/i.test(cacheControlHeader)) return 0;
  const m = cacheControlHeader.match(/max-age=(\d+)/i);
  if (!m) return fallbackSec;
  const sec = parseInt(m[1], 10);
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  return Math.min(sec, MAX_TTL_SEC);
}

function getCacheEntry(url, now = Date.now()) {
  const entry = responseCache.get(url);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    responseCache.delete(url);
    return undefined;
  }
  responseCache.delete(url);
  responseCache.set(url, entry);
  return entry.value;
}

function setCacheEntry(url, value, ttlSec, now = Date.now()) {
  if (!ttlSec || ttlSec <= 0) return;
  if (responseCache.has(url)) {
    responseCache.delete(url);
  } else if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) responseCache.delete(oldestKey);
  }
  responseCache.set(url, { value, expiresAt: now + ttlSec * 1000 });
}

export function buildItunesSearchUrl(term, { country = '', limit = 20 } = {}) {
  const params = new URLSearchParams({
    term: String(term || '').trim().slice(0, 200),
    entity: 'song',
    limit: String(Math.max(1, Math.min(200, Number(limit) || 20)))
  });
  if (country) params.set('country', String(country).trim().slice(0, 4).toUpperCase());
  return `${ITUNES_SEARCH_ENDPOINT}?${params.toString()}`;
}

export function mapItunesTrack(r) {
  if (!r || typeof r !== 'object' || !r.trackName) return null;
  const durationMs = Number(r.trackTimeMillis) || 0;
  const title = String(r.trackName);
  const artist = String(r.artistName || 'Unknown Artist');
  return {
    title,
    artist,
    album: r.collectionName || '',
    duration: formatDurationMs(durationMs),
    durationMs: durationMs > 0 ? durationMs : null,
    durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
    durationKnown: durationMs > 0,
    streamCount: null,
    popularity: null,
    reason: 'Trending from global catalog',
    artworkUrl: typeof r.artworkUrl100 === 'string'
      ? r.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg').replace('100x100bb', '600x600bb')
      : null,
    previewUrl: r.previewUrl || null,
    spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(title + ' ' + artist)}`,
    youtubeUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' ' + artist + ' official song')}`,
    appleMusicUrl: r.trackViewUrl || null,
    candidateVideoIds: [],
    youtubeVideoId: null
  };
}

/**
 * Raw browser-direct iTunes GET with timeout, in-flight deduplication, and cache-control respect.
 * Never caches HTTP 403, 429, 5xx, timeout, network, or invalid JSON responses.
 */
export async function fetchItunesJson(
  url,
  { timeoutMs = 3500, signal = null, fetchImpl = globalThis.fetch } = {}
) {
  const cached = getCacheEntry(url);
  if (cached !== undefined) {
    return { ok: true, status: 200, errorCategory: cached.length > 0 ? 'ok' : 'empty', results: cached, fromCache: true };
  }

  // Note: do not share an AbortSignal-bound promise across independent callers if aborted.
  const canDedup = !signal;
  if (canDedup && inFlightRequests.has(url)) {
    return inFlightRequests.get(url);
  }

  const run = (async () => {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(signal.reason);
    if (signal) {
      if (signal.aborted) {
        return { ok: false, status: null, errorCategory: 'aborted', results: [], fromCache: false };
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);

    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        credentials: 'omit',
        signal: controller.signal
      });

      if (!res.ok) {
        const category = res.status === 429
          ? 'http_429'
          : (res.status === 403 ? 'http_403' : (res.status >= 500 ? 'http_5xx' : 'http_other'));
        return { ok: false, status: res.status, errorCategory: category, results: [], fromCache: false };
      }

      let data;
      try {
        data = await res.json();
      } catch {
        return { ok: false, status: res.status, errorCategory: 'parse', results: [], fromCache: false };
      }

      if (!data || !Array.isArray(data.results)) {
        return { ok: false, status: res.status, errorCategory: 'parse', results: [], fromCache: false };
      }

      const results = data.results;
      const ttlSec = results.length > 0
        ? parseMaxAgeSeconds(res.headers?.get?.('cache-control'), DEFAULT_HIT_TTL_SEC)
        : GENUINE_MISS_TTL_SEC;
      setCacheEntry(url, results, ttlSec);

      return {
        ok: true,
        status: res.status,
        errorCategory: results.length > 0 ? 'ok' : 'empty',
        results,
        fromCache: false
      };
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, status: null, errorCategory: 'aborted', results: [], fromCache: false };
      }
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      return {
        ok: false,
        status: null,
        errorCategory: isTimeout ? 'timeout' : 'network',
        results: [],
        fromCache: false
      };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  })();

  if (canDedup) {
    inFlightRequests.set(url, run);
    try {
      return await run;
    } finally {
      inFlightRequests.delete(url);
    }
  }
  return run;
}

function buildVersionAwareTrackKey(title, artist = '') {
  const normTitle = normalizeItunesTitle(title);
  if (!normTitle) return '';
  const primaryArtist = extractArtistNames(artist)[0] || normalizeItunesTitle(artist);
  const tags = [...extractAudioVersionTags(title)].sort().join(',');
  return `${normTitle}::${primaryArtist}::${tags}`;
}

function getVersionPreferenceRank(title, requestedTags) {
  const candTags = extractAudioVersionTags(title);
  if (requestedTags.size === 0) {
    // Ordinary search: prefer clean original studio cut over remix/live/acoustic/etc.
    return candTags.size === 0 ? 0 : 1;
  }
  // Explicit version search (e.g. "Blinding Lights remix"): prefer exact requested version first
  const exactMatch =
    candTags.size === requestedTags.size &&
    [...requestedTags].every(t => candTags.has(t));
  if (exactMatch) return 0;
  const coversRequested = [...requestedTags].every(t => candTags.has(t));
  if (coversRequested) return 1;
  return candTags.size === 0 ? 2 : 3;
}

/**
 * Browser-direct search (IN + US parallel) with version-aware deduplication
 * (keeps studio + legitimate alternate cuts separate, prefers studio for ordinary searches
 * and explicit version when requested) and graceful /api/search fallback.
 */
export async function searchItunesWithFallback(
  query,
  { limit = 40, signal = null, fetchImpl = globalThis.fetch } = {}
) {
  const cleanQuery = String(query || '').trim().slice(0, 200);
  if (!cleanQuery) return { results: [], source: 'empty' };

  const inUrl = buildItunesSearchUrl(cleanQuery, { country: 'IN', limit: 35 });
  const usUrl = buildItunesSearchUrl(cleanQuery, { country: 'US', limit: 25 });

  const [inOut, usOut] = await Promise.all([
    fetchItunesJson(inUrl, { timeoutMs: 3500, signal, fetchImpl }),
    fetchItunesJson(usUrl, { timeoutMs: 3500, signal, fetchImpl })
  ]);

  if (signal?.aborted) return { results: [], source: 'aborted' };

  const byKey = new Map();
  const orderedKeys = [];
  for (const r of [...inOut.results, ...usOut.results]) {
    const mapped = mapItunesTrack(r);
    if (!mapped) continue;
    const key = buildVersionAwareTrackKey(mapped.title, mapped.artist);
    if (!key) continue;
    if (!byKey.has(key)) {
      byKey.set(key, mapped);
      orderedKeys.push(key);
    } else {
      // Same title + primary artist + version tags: keep whichever release carries a playable previewUrl
      const existing = byKey.get(key);
      if (!existing.previewUrl && mapped.previewUrl) {
        byKey.set(key, mapped);
      }
    }
  }

  const requestedTags = extractAudioVersionTags(cleanQuery);
  const merged = orderedKeys
    .map((key, idx) => ({ track: byKey.get(key), rank: getVersionPreferenceRank(byKey.get(key).title, requestedTags), idx }))
    .sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx))
    .map(entry => entry.track);

  if (merged.length > 0) {
    return { results: merged.slice(0, limit), source: 'browser_itunes' };
  }

  // Fallback to existing server endpoint on upstream error or empty browser result
  try {
    const fallbackRes = await fetchImpl(`/api/search?q=${encodeURIComponent(cleanQuery)}`, { signal });
    if (fallbackRes.ok) {
      const data = await fallbackRes.json();
      return { results: Array.isArray(data?.results) ? data.results : [], source: 'server_fallback' };
    }
  } catch {}
  return { results: [], source: 'unavailable' };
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
// Distinguish genuine live-album descriptors from ordinary studio album titles like "Live Your Life"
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
    .map(part => normalizeItunesTitle(part))
    .filter(tok => tok.length >= 2);
}

function hasArtistOverlap(reqArtist, candArtist) {
  const reqTokens = extractArtistNames(reqArtist);
  if (reqTokens.length === 0) return { matched: false, primaryMatched: false, noReqArtist: true };
  const candTokens = extractArtistNames(candArtist);
  if (candTokens.length === 0) return { matched: false, primaryMatched: false, noReqArtist: false };

  const primaryReq = reqTokens[0];
  const primaryCand = candTokens[0];
  const tokenMatches = (a, b) => a === b;

  const primaryMatched = candTokens.some(ct => tokenMatches(primaryReq, ct))
    || reqTokens.some(rt => tokenMatches(rt, primaryCand));
  const anyMatched = reqTokens.some(rt => candTokens.some(ct => tokenMatches(rt, ct)));
  return { matched: anyMatched, primaryMatched, noReqArtist: false };
}

/**
 * Strictly pick the best matching iTunes audio/artwork result for the requested track.
 * Rejects wrong artists, unrequested remix/live/cover/karaoke/instrumental cuts, and ambiguous ties.
 */
export function selectStrictItunesAudioMatch(results, reqTitle, reqArtist = '') {
  if (!Array.isArray(results) || results.length === 0) return null;
  const normReqTitle = normalizeItunesTitle(reqTitle);
  if (!normReqTitle) return null;
  const reqTags = extractAudioVersionTags(reqTitle);
  const hasReqArtist = extractArtistNames(reqArtist).length > 0;

  const scored = [];
  for (const cand of results) {
    if (!cand || typeof cand !== 'object' || !cand.trackName) continue;

    // 1. Normalized title must match (strips parentheticals like "(From ...)" and brackets)
    const normCandTitle = normalizeItunesTitle(cand.trackName);
    if (!normCandTitle || normCandTitle !== normReqTitle) continue;

    // 2. Version tag parity: reject unrequested alternate cuts; accept ONLY when explicitly requested.
    const candTags = extractAudioVersionTags(cand.trackName, cand.collectionName || '');
    let versionOk = true;
    for (const tag of candTags) {
      if (!reqTags.has(tag)) {
        versionOk = false;
        break;
      }
    }
    if (!versionOk) continue;
    for (const tag of reqTags) {
      if (!candTags.has(tag)) {
        versionOk = false;
        break;
      }
    }
    if (!versionOk) continue;

    // 3. Artist verification (required whenever requested artist is provided)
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

  // Ambiguity guard: if multiple distinct primary artists tie at top score, refuse to guess.
  const distinctArtists = new Set(topCandidates.map(x => x.candPrimaryArtist).filter(Boolean));
  if (distinctArtists.size > 1) return null;

  return topCandidates[0].cand;
}

/**
 * Browser-direct track audio & HD artwork lookup with strict matching & graceful /api/track-audio fallback.
 */
export async function resolveTrackAudioWithFallback(
  title,
  artist = '',
  { fetchImpl = globalThis.fetch, signal = null } = {}
) {
  const cleanTitle = String(title || '').trim().slice(0, 200);
  const cleanArtist = String(artist || '').trim().slice(0, 200);
  if (!cleanTitle) {
    return {
      realTitle: '',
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
  }

  const primaryArtist = cleanArtist.split(',')[0].split('&')[0].trim();
  const queries = [
    `${cleanTitle} ${primaryArtist}`.trim(),
    `${cleanTitle} ${cleanArtist}`.trim(),
    cleanTitle
  ];
  const seen = new Set();
  let hadError = false;

  for (const q of queries) {
    if (!q || seen.has(q)) continue;
    seen.add(q);
    const url = buildItunesSearchUrl(q, { limit: 5 });
    const out = await fetchItunesJson(url, { timeoutMs: 2500, signal, fetchImpl });
    if (signal?.aborted) break;
    if (!out.ok) {
      hadError = true;
      continue;
    }
    const match = selectStrictItunesAudioMatch(out.results, cleanTitle, cleanArtist);
    if (match) {
      const durationMs = Number(match.trackTimeMillis) || 0;
      return {
        realTitle: cleanTitle,
        realArtist: cleanArtist,
        album: match.collectionName || '',
        artworkUrl: typeof match.artworkUrl100 === 'string'
          ? match.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg').replace('100x100bb', '600x600bb')
          : null,
        previewUrl: match.previewUrl || null,
        duration: formatDurationMs(durationMs),
        durationMs: durationMs > 0 ? durationMs : null,
        durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
        durationKnown: durationMs > 0,
        appleMusicUrl: match.trackViewUrl || null
      };
    }
  }

  // Fallback to existing server endpoint when browser-direct hit upstream errors
  if (hadError && !signal?.aborted) {
    try {
      const res = await fetchImpl(
        `/api/track-audio?title=${encodeURIComponent(cleanTitle)}&artist=${encodeURIComponent(cleanArtist)}`,
        { signal }
      );
      if (res.ok) {
        return await res.json();
      }
    } catch {}
  }

  return {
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
}

/**
 * Browser-direct paginated discovery using the same query banks as the server,
 * with graceful fallback to POST /api/more-tracks.
 */
export async function fetchMoreTracksWithFallback(
  mood,
  existingTitles = [],
  page = 0,
  { fetchImpl = globalThis.fetch, signal = null, serverFallback = null } = {}
) {
  const safePage = Math.max(0, Math.floor(Number(page) || 0));
  const rawMood = String(mood || '').trim().slice(0, 200) || 'popular music';
  const detectedLang = detectLanguageClient(rawMood);
  const queryBank = (detectedLang && LANGUAGE_DISCOVERY_QUERIES[detectedLang])
    ? LANGUAGE_DISCOVERY_QUERIES[detectedLang]
    : [rawMood, `${rawMood} hits`, `${rawMood} chill`, `${rawMood} mix`];
  const totalQueries = queryBank.length;

  if (safePage >= totalQueries) {
    return { ok: true, status: 200, data: { tracks: [], hasMore: false, nextPage: safePage, sourceExhausted: true, totalQueries } };
  }

  const queryUsed = queryBank[safePage];
  const primaryCountry = detectedLang === 'english' ? 'US' : 'IN';
  const secondaryCountry = detectedLang === 'english' ? 'GB' : 'US';
  const [pOut, sOut] = await Promise.all([
    fetchItunesJson(buildItunesSearchUrl(queryUsed, { country: primaryCountry, limit: 200 }), { timeoutMs: 4000, signal, fetchImpl }),
    fetchItunesJson(buildItunesSearchUrl(queryUsed, { country: secondaryCountry, limit: 100 }), { timeoutMs: 4000, signal, fetchImpl })
  ]);

  const normalizedExisting = new Set(
    (Array.isArray(existingTitles) ? existingTitles : []).slice(0, 500).map(t => normalizeItunesTitle(t)).filter(Boolean)
  );
  const seen = new Set();
  const tracks = [];
  for (const r of [...pOut.results, ...sOut.results]) {
    const mapped = mapItunesTrack(r);
    if (!mapped) continue;
    if (isDuplicateTitle(mapped.title, normalizedExisting)) continue;
    const key = normalizeItunesTitle(mapped.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (detectedLang) mapped.language = detectedLang;
    tracks.push(mapped);
  }

  if (tracks.length > 0 || (pOut.ok && sOut.ok && safePage > 0)) {
    const nextPage = safePage + 1;
    const hasMore = nextPage < totalQueries;
    return {
      ok: true,
      status: 200,
      source: 'browser_itunes',
      data: { tracks: tracks.slice(0, 60), hasMore, nextPage, sourceExhausted: !hasMore, totalQueries }
    };
  }

  // Fallback to existing server POST /api/more-tracks endpoint
  const payload = { mood: rawMood, existingTitles: (existingTitles || []).slice(0, 500), page: safePage };
  const res = typeof serverFallback === 'function'
    ? await serverFallback(payload)
    : await publicApiFetch(
        '/api/more-tracks',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal
        },
        { fetchImpl }
      );
  if (!res.ok) {
    return { ok: false, status: res.status, data: null };
  }
  return { ok: true, status: res.status, source: 'server_fallback', data: await res.json() };
}

export const LOCAL_MOOD_EXPANSIONS = Object.freeze({
  'rainy evening': 'rainy evening acoustic lofi romantic songs',
  'rainy night': 'rainy night chill acoustic romantic songs',
  'rainy day': 'rainy monsoon romantic acoustic songs',
  heartbreak: 'heartbreak sad soulful breakup songs',
  heartbroken: 'heartbreak sad soulful breakup songs',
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

export function expandMoodQueryLocal(mood) {
  const clean = String(mood || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return LOCAL_MOOD_EXPANSIONS[clean] || null;
}

/**
 * Enrich custom mood playlists when the server returned empty tracks, fell back to the generic
 * SONG_DATABASE list after an upstream iTunes error, or returned only partial local matches
 * (e.g. 1 song) while server iTunes was rate-limited. Curated 8-language playlists are untouched.
 * - generic_fallback: replaces unrelated fallback tracks when browser-direct iTunes succeeds.
 * - partial_local_fallback: merges verified local matches with browser-direct iTunes results.
 */
export async function enrichCustomMoodIfEmpty(mood, playlistData, { fetchImpl = globalThis.fetch, signal = null } = {}) {
  if (!playlistData || detectLanguageClient(mood)) return playlistData;
  const isEmpty = !Array.isArray(playlistData.tracks) || playlistData.tracks.length === 0;
  const isPartialLocal = playlistData.tracksSource === 'partial_local_fallback';
  const isGenericFallback =
    playlistData.tracksSource === 'generic_fallback' ||
    (playlistData.usedFallback === true && !isPartialLocal);
  if (!isEmpty && !isGenericFallback && !isPartialLocal) return playlistData;

  const searchTerms = [];
  const cleanMood = String(mood || '').trim();
  const serverQuery = typeof playlistData.searchQuery === 'string' ? playlistData.searchQuery.trim() : '';
  const localExpanded = expandMoodQueryLocal(cleanMood);

  // Prefer server-expanded query (e.g. Gemini or server mood map); otherwise use local mood expansion first.
  if (serverQuery && serverQuery.toLowerCase() !== cleanMood.toLowerCase()) {
    searchTerms.push(serverQuery);
  }
  if (localExpanded && !searchTerms.includes(localExpanded)) {
    searchTerms.push(localExpanded);
  }
  if (serverQuery && !searchTerms.includes(serverQuery)) {
    searchTerms.push(serverQuery);
  }
  if (cleanMood && !searchTerms.includes(cleanMood)) {
    searchTerms.push(cleanMood);
  }

  for (const term of searchTerms) {
    if (signal?.aborted) return playlistData;
    const inUrl = buildItunesSearchUrl(term, { country: 'IN', limit: 35 });
    const usUrl = buildItunesSearchUrl(term, { country: 'US', limit: 25 });
    const [inOut, usOut] = await Promise.all([
      fetchItunesJson(inUrl, { timeoutMs: 3500, signal, fetchImpl }),
      fetchItunesJson(usUrl, { timeoutMs: 3500, signal, fetchImpl })
    ]);
    if (signal?.aborted) return playlistData;

    const byKey = new Map();
    const orderedKeys = [];
    const upsertTrack = (candidate) => {
      if (!candidate || !candidate.title) return;
      const key = buildVersionAwareTrackKey(candidate.title, candidate.artist);
      if (!key) return;
      if (!byKey.has(key)) {
        byKey.set(key, candidate);
        orderedKeys.push(key);
      } else if (!byKey.get(key).previewUrl && candidate.previewUrl) {
        byKey.set(key, candidate);
      }
    };

    const browserMapped = [];
    for (const r of [...inOut.results, ...usOut.results]) {
      const mapped = mapItunesTrack(r);
      if (mapped) browserMapped.push(mapped);
    }

    if (browserMapped.length === 0) continue;

    // For partial local matches (e.g. 1 verified "Blinding Lights" track when server iTunes hit 429),
    // keep the genuine local track(s) AND merge browser-direct results.
    if (isPartialLocal && Array.isArray(playlistData.tracks)) {
      for (const localTrack of playlistData.tracks) upsertTrack(localTrack);
    }
    for (const mapped of browserMapped) upsertTrack(mapped);

    const reqTags = extractAudioVersionTags(term);
    const enrichedTracks = orderedKeys
      .map((k, idx) => ({ track: byKey.get(k), rank: getVersionPreferenceRank(byKey.get(k).title, reqTags), idx }))
      .sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx))
      .map(entry => entry.track)
      .slice(0, 35);

    if (enrichedTracks.length > 0) {
      return {
        ...playlistData,
        searchQuery: term,
        tracks: enrichedTracks,
        tracksSource: 'browser_itunes',
        usedFallback: false
      };
    }
  }

  // Graceful degradation: preserve existing tracks if browser-direct iTunes also fails or returns empty
  return playlistData;
}
