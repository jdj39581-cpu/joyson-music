// functions/_lib/lyrics.js
// Pure Web Standard synchronized lyrics service for Cloudflare Pages Functions.
// Uses official LRCLIB API via fetchWithTimeout + Cloudflare Edge Cache (caches.default, 0 KV writes).
// Preserves Stage D improvements: enhanced-LRC leading-text preservation & language-query network error tracking.

import { fetchWithTimeout, normalizeOrigin } from './http.js';

const LYRICS_USER_AGENT = 'AuraBeatMusicPlayer/2.0 (https://joyson-music.pages.dev)';
const SYNCED_CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
const PLAIN_CACHE_TTL_SEC = 60 * 60; // 1 hour
const MISS_CACHE_TTL_SEC = 5 * 60; // 5 minutes (never used for network errors)
const MIN_CONFIDENCE_SCORE = 110;

export const VERSION_TAG_PATTERNS = [
  ['live', /\blive\b|\bin concert\b/i],
  ['remix', /\bremix\b|\bflip\b|\bbootleg\b|\bclub mix\b|\bdj mix\b/i],
  ['acoustic', /\bacoustic\b|\bunplugged\b/i],
  ['instrumental', /\binstrumental\b|\bkaraoke\b|\bminus one\b/i],
  ['cover', /\bcover\b|\btribute\b/i],
  ['slowed', /\bslowed\b|\breverb\b/i],
  ['sped_up', /\bsped up\b|\bnightcore\b/i],
  ['lofi', /\blo[\s-]?fi\b/i],
  ['demo', /\bdemo\b/i],
  ['mashup', /\bmashup\b/i],
  ['reprise', /\breprise\b/i],
  ['extended', /\bextended\b|\bclub edit\b/i],
  ['dub', /\bdub\b/i],
  ['sad_version', /\bsad version\b|\bsad reprise\b/i],
  ['female_version', /\bfemale version\b/i],
  ['male_version', /\bmale version\b/i]
];

const SCRIPT_RANGES = [
  ['kannada', /[\u0C80-\u0CFF]/g],
  ['tamil', /[\u0B80-\u0BFF]/g],
  ['telugu', /[\u0C00-\u0C7F]/g],
  ['malayalam', /[\u0D00-\u0D7F]/g],
  ['devanagari', /[\u0900-\u097F]/g],
  ['gurmukhi', /[\u0A00-\u0A7F]/g],
  ['latin', /[a-zA-Z]/g]
];

const INDIC_SCRIPTS = new Set(['kannada', 'tamil', 'telugu', 'malayalam', 'devanagari', 'gurmukhi']);

const LANGUAGE_TO_SCRIPT = {
  kannada: 'kannada',
  tamil: 'tamil',
  telugu: 'telugu',
  malayalam: 'malayalam',
  hindi: 'devanagari',
  konkani: 'devanagari',
  marathi: 'devanagari',
  punjabi: 'gurmukhi',
  english: 'latin'
};

const SCRIPT_TO_LANGUAGE_OPTION = {
  devanagari: { language: 'hindi', label: 'Hindi (Devanagari)', script: 'devanagari' },
  latin: { language: 'english', label: 'English / Romanized (Latin)', script: 'latin' },
  kannada: { language: 'kannada', label: 'Kannada', script: 'kannada' },
  tamil: { language: 'tamil', label: 'Tamil', script: 'tamil' },
  telugu: { language: 'telugu', label: 'Telugu', script: 'telugu' },
  malayalam: { language: 'malayalam', label: 'Malayalam', script: 'malayalam' },
  gurmukhi: { language: 'punjabi', label: 'Punjabi (Gurmukhi)', script: 'gurmukhi' }
};

function getEdgeCache(cacheImpl) {
  if (cacheImpl) return cacheImpl;
  try {
    if (typeof caches !== 'undefined' && caches?.default) return caches.default;
  } catch {}
  return null;
}

function buildEdgeCacheRequest(cacheOrigin, namespace, key) {
  const safeOrigin = normalizeOrigin(cacheOrigin);
  if (!safeOrigin) return null;
  return new Request(`${safeOrigin}/__cache/${namespace}?k=${encodeURIComponent(key)}`, { method: 'GET' });
}

export function detectScript(text) {
  const s = String(text || '');
  if (!s.trim()) return 'unknown';
  let bestScript = 'unknown';
  let bestCount = 0;
  let totalLetters = 0;
  const counts = {};
  for (const [name, regex] of SCRIPT_RANGES) {
    const m = s.match(regex);
    const c = m ? m.length : 0;
    counts[name] = c;
    totalLetters += c;
    if (c > bestCount) {
      bestCount = c;
      bestScript = name;
    }
  }
  if (totalLetters === 0) return 'unknown';
  for (const [name] of SCRIPT_RANGES) {
    if (name === 'latin') continue;
    if (counts[name] >= 4 && counts[name] / totalLetters >= 0.15 && counts[name] === Math.max(...[...INDIC_SCRIPTS].map(k => counts[k] || 0))) {
      return name;
    }
  }
  if (bestScript === 'latin' && bestCount / totalLetters >= 0.45) {
    return 'latin';
  }
  return bestCount >= 4 ? bestScript : 'unknown';
}

function expectedScriptForLanguage(language) {
  const lang = String(language || '').toLowerCase().trim();
  if (!lang) return null;
  for (const [key, script] of Object.entries(LANGUAGE_TO_SCRIPT)) {
    if (lang.includes(key)) return script;
  }
  return null;
}

function candidateTextSample(candidate) {
  const raw = candidate?.syncedLyrics || candidate?.plainLyrics || '';
  return raw.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, ' ').slice(0, 1200);
}

export function extractVersionTags(str) {
  const s = String(str || '');
  const tags = new Set();
  for (const [label, regex] of VERSION_TAG_PATTERNS) {
    if (regex.test(s)) tags.add(label);
  }
  return tags;
}

function isGenericAlbum(album) {
  const a = String(album || '').trim();
  if (!a) return true;
  return /^(spotify|spotify playlist|public spotify playlist|imported spotify playlist|youtube|youtube worldwide audio|youtube official embed|mix|playlist|single|unknown|unknown album|ai curated playlist|custom playlist)$/i.test(a);
}

function normalizeText(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/feat\.|ft\.|featuring/gi, ' ')
    .replace(/[^a-z0-9\s\u0900-\u0D7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanTrackTitle(title) {
  return (title || '')
    .replace(/\(from\s+["']?[^)"']+["']?\)/gi, '')
    .replace(/\[(official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer)[^\]]*\]/gi, '')
    .replace(/\((official|lyric|lyrics|audio|video|hd|4k|full song|music video|feat\.[^)]*|ft\.[^)]*)\)/gi, '')
    .replace(/\s+-\s+(remaster(ed)?|radio edit|single version|album version|from\s+.*|live.*)$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPrimaryArtist(artist) {
  if (!artist) return '';
  return String(artist)
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\/|\bx\b/i)[0]
    .trim();
}

function normalizeArtistName(str) {
  return normalizeText(str)
    .replace(/\b([a-z])\s+([a-z])\b/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAllArtistTokens(artist) {
  if (!artist) return [];
  return String(artist)
    .split(/,|&|•|\bfeat\.?\b|\bft\.?\b|\//i)
    .map(a => normalizeArtistName(a))
    .filter(a => a.length >= 2);
}

function tokenize(text) {
  return normalizeText(text).split(' ').filter(w => w.length >= 2);
}

function parseTimeTagToSec(minsStr, secsStr, fracStr, globalOffsetSec = 0) {
  const mins = parseInt(minsStr, 10);
  const secs = parseInt(secsStr, 10);
  const frac = fracStr ? parseInt(fracStr, 10) / Math.pow(10, fracStr.length) : 0;
  // Per official LRC spec: positive [offset:+ms] shifts lyrics EARLIER (subtract); negative shifts LATER (add).
  return Math.max(0, Number((mins * 60 + secs + frac - globalOffsetSec).toFixed(2)));
}

function parseEnhancedWords(rawLineWithoutLineTags, globalOffsetSec = 0, lineStartTimeSec = null) {
  const wordTagRegex = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;
  const tagMatches = [...rawLineWithoutLineTags.matchAll(wordTagRegex)];
  if (tagMatches.length === 0) return null;

  const words = [];
  const leadingText = rawLineWithoutLineTags.slice(0, tagMatches[0].index).trim();
  if (leadingText && typeof lineStartTimeSec === 'number' && !Number.isNaN(lineStartTimeSec)) {
    words.push({ time: lineStartTimeSec, text: leadingText });
  }
  for (let i = 0; i < tagMatches.length; i++) {
    const m = tagMatches[i];
    const startIdx = m.index + m[0].length;
    const endIdx = i < tagMatches.length - 1 ? tagMatches[i + 1].index : rawLineWithoutLineTags.length;
    const text = rawLineWithoutLineTags.slice(startIdx, endIdx).trim();
    if (!text) continue;
    const time = parseTimeTagToSec(m[1], m[2], m[3], globalOffsetSec);
    words.push({ time, text });
  }
  return words.length >= 2 ? words : null;
}

export function parseLrc(lrcString) {
  if (!lrcString || typeof lrcString !== 'string') return [];

  let globalOffsetSec = 0;
  const offsetMatch = lrcString.match(/\[offset:([+-]?\d+)\]/i);
  if (offsetMatch) {
    globalOffsetSec = parseInt(offsetMatch[1], 10) / 1000;
  }

  const lines = lrcString.split(/\r?\n/);
  const parsed = [];
  const timeTagRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of lines) {
    const matches = [...rawLine.matchAll(timeTagRegex)];
    if (matches.length === 0) continue;

    const withoutLineTags = rawLine.replace(timeTagRegex, '');
    const textContent = withoutLineTags
      .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    for (const m of matches) {
      const timeSec = parseTimeTagToSec(m[1], m[2], m[3], globalOffsetSec);
      const genuineWords = parseEnhancedWords(withoutLineTags, globalOffsetSec, timeSec);
      const entry = {
        time: timeSec,
        text: textContent,
        isInstrumental: textContent.length === 0
      };
      if (genuineWords && !entry.isInstrumental) {
        entry.words = genuineWords;
      }
      parsed.push(entry);
    }
  }

  parsed.sort((a, b) => a.time - b.time);

  const cleaned = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    const isLast = i === parsed.length - 1;
    if (item.isInstrumental) {
      if (isLast) continue;
      const nextItem = parsed[i + 1];
      const prevWasInstrumental = cleaned.length > 0 && cleaned[cleaned.length - 1].isInstrumental;
      if (!prevWasInstrumental && nextItem && (nextItem.time - item.time) >= 4) {
        cleaned.push({ time: item.time, text: '♪ • • • ♪', isInstrumental: true });
      }
    } else {
      const out = { time: item.time, text: item.text, isInstrumental: false };
      if (item.words) out.words = item.words;
      cleaned.push(out);
    }
  }

  if (cleaned.length > 0 && !cleaned[0].isInstrumental && cleaned[0].time >= 6) {
    cleaned.unshift({ time: 0, text: '♪ Intro ♪', isInstrumental: true });
  }

  for (let i = 0; i < cleaned.length; i++) {
    cleaned[i].endTime = i < cleaned.length - 1 ? cleaned[i + 1].time : null;
  }

  return cleaned;
}

export function detectTimingPrecision(parsedLines) {
  if (!Array.isArray(parsedLines) || parsedLines.length === 0) return 'none';
  const hasGenuineWords = parsedLines.some(l => !l.isInstrumental && Array.isArray(l.words) && l.words.length >= 2);
  return hasGenuineWords ? 'word' : 'line';
}

function isMostlyLatin(text) {
  if (!text) return false;
  const asciiLetters = (text.match(/[a-zA-Z]/g) || []).length;
  const nonSpace = text.replace(/\s+/g, '').length || 1;
  return asciiLetters / nonSpace > 0.45;
}

export function scoreCandidate(candidate, queryTitle, queryArtist, targetDurationSec, targetAlbum = '', targetLanguage = '') {
  const rawCandTitle = candidate.trackName || candidate.name || '';
  const candTitle = normalizeText(cleanTrackTitle(rawCandTitle));
  const rawCandNormTitle = normalizeText(rawCandTitle);
  const candArtist = normalizeArtistName(candidate.artistName || '');
  const candAlbum = normalizeText(candidate.albumName || '');
  const normQueryTitle = normalizeText(queryTitle);
  const cleanQueryTitle = normalizeText(cleanTrackTitle(queryTitle));
  const artistTokens = extractAllArtistTokens(queryArtist);
  const normTargetAlbum = isGenericAlbum(targetAlbum) ? '' : normalizeText(targetAlbum);
  const expectedScript = expectedScriptForLanguage(targetLanguage);
  const candScript = detectScript(candidateTextSample(candidate));

  let score = 0;

  if ((!candTitle && !rawCandNormTitle) || (!normQueryTitle && !cleanQueryTitle)) return -999;

  if (
    rawCandNormTitle === normQueryTitle ||
    candTitle === cleanQueryTitle ||
    rawCandNormTitle === cleanQueryTitle ||
    candTitle === normQueryTitle
  ) {
    score += 100;
  } else {
    const queryWords = tokenize(cleanQueryTitle).sort();
    const candWords = tokenize(candTitle).sort();
    const sameWordSet =
      queryWords.length >= 2 &&
      queryWords.length === candWords.length &&
      queryWords.every((w, i) => w === candWords[i]);
    if (sameWordSet) {
      score += 85;
    } else {
      return -999;
    }
  }

  if (artistTokens.length === 0 || !candArtist) return -999;
  const candArtistTokens = extractAllArtistTokens(candidate.artistName || '');
  const matchedArtists = artistTokens.filter(tok => {
    if (tok.length < 2) return false;
    if (candArtist === tok) return true;
    return candArtistTokens.some(ct => ct === tok);
  });
  if (matchedArtists.length === 0) return -999;
  const exactPrimary = candArtistTokens[0] && artistTokens[0] && candArtistTokens[0] === artistTokens[0];
  score += (exactPrimary ? 60 : 40) + Math.min(20, (matchedArtists.length - 1) * 10);

  if (expectedScript && candScript !== 'unknown') {
    if (INDIC_SCRIPTS.has(expectedScript)) {
      if (candScript === expectedScript) score += 80;
      else if (INDIC_SCRIPTS.has(candScript)) return -999;
      else if (candScript === 'latin') score += 10;
    } else if (expectedScript === 'latin') {
      if (INDIC_SCRIPTS.has(candScript)) return -999;
      if (candScript === 'latin') score += 30;
    }
  }

  const reqTags = extractVersionTags(queryTitle);
  const candTags = extractVersionTags(`${rawCandTitle} ${candidate.albumName || ''}`);
  if (candidate.instrumental) candTags.add('instrumental');

  for (const tag of candTags) {
    if (reqTags.has(tag)) score += 25;
    else return -999;
  }
  for (const tag of reqTags) {
    if (!candTags.has(tag)) return -999;
  }

  if (normTargetAlbum && candAlbum) {
    if (candAlbum === normTargetAlbum) score += 30;
    else if (normTargetAlbum.length >= 4 && (candAlbum.includes(normTargetAlbum) || normTargetAlbum.includes(candAlbum))) score += 15;
  }

  if (targetDurationSec && targetDurationSec > 20 && candidate.duration) {
    const diff = Math.abs(candidate.duration - targetDurationSec);
    if (diff > 35) return -999;
    if (diff <= 3) score += 75;
    else if (diff <= 6) score += 45;
    else if (diff <= 12) score += 10;
    else score -= 25;
  }

  if (candidate.syncedLyrics) {
    const lines = parseLrc(candidate.syncedLyrics);
    const sungLines = lines.filter(l => !l.isInstrumental);
    if (sungLines.length >= 8) {
      score += 50;
      if (!expectedScript && isMostlyLatin(candidate.syncedLyrics)) score += 6;
    } else if (sungLines.length >= 4) {
      score += 25;
    } else {
      score -= 30;
    }
  } else if (candidate.plainLyrics && candidate.plainLyrics.trim().length > 40) {
    score += 12;
  } else if (candidate.instrumental && reqTags.has('instrumental')) {
    score += 20;
  } else if (!candidate.instrumental) {
    score -= 90;
  }

  return score;
}

async function fetchJsonWithRetry(baseUrl, params, { headers = {}, timeoutMs = 4000, retries = 1, fetchImpl = globalThis.fetch } = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v) !== '') qs.set(k, String(v));
  }
  const fullUrl = qs.toString() ? `${baseUrl}?${qs.toString()}` : baseUrl;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(fullUrl, { method: 'GET', headers }, timeoutMs, fetchImpl);
      if (res.ok) {
        return { data: await res.json(), transientError: false };
      }
      if (res.status === 404) {
        return { data: null, transientError: false };
      }
      const isTransient = res.status === 429 || res.status >= 500;
      if (isTransient && attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 350));
        continue;
      }
      return { data: null, transientError: isTransient };
    } catch {
      // Network, AbortError, and TimeoutError fetch exceptions are transient: retry once.
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 350));
        continue;
      }
      return { data: null, transientError: true };
    }
  }
  return { data: null, transientError: true };
}

async function fetchFromLrclib(title, artist, album = '', durationSec = null, targetLanguage = '', fetchImpl = globalThis.fetch) {
  const cleanedTitle = cleanTrackTitle(title);
  const primaryArtist = extractPrimaryArtist(artist);
  const headers = { 'User-Agent': LYRICS_USER_AGENT, Accept: 'application/json' };
  const searchQueries = [];
  const allCandidates = [];
  const seenIds = new Set();
  let hadNetworkError = false;

  const requests = [];
  if (cleanedTitle && primaryArtist) {
    const getParams = { track_name: cleanedTitle, artist_name: primaryArtist };
    if (album && !isGenericAlbum(album)) getParams.album_name = album;
    if (durationSec && durationSec > 20) getParams.duration = Math.round(durationSec);
    searchQueries.push(`lrclib:get(${cleanedTitle} | ${primaryArtist}${getParams.duration ? ` | ${getParams.duration}s` : ''})`);
    requests.push(
      fetchJsonWithRetry('https://lrclib.net/api/get', getParams, { headers, timeoutMs: 3500, retries: 1, fetchImpl })
        .then(r => {
          if (r.transientError) hadNetworkError = true;
          return r.data ? [r.data] : [];
        })
    );

    searchQueries.push(`lrclib:search(track=${cleanedTitle}, artist=${primaryArtist})`);
    requests.push(
      fetchJsonWithRetry('https://lrclib.net/api/search', { track_name: cleanedTitle, artist_name: primaryArtist }, { headers, timeoutMs: 4000, retries: 1, fetchImpl })
        .then(r => {
          if (r.transientError) hadNetworkError = true;
          return Array.isArray(r.data) ? r.data : [];
        })
    );
  }

  if (cleanedTitle) {
    const qVal = primaryArtist ? `${cleanedTitle} ${primaryArtist}` : cleanedTitle;
    searchQueries.push(`lrclib:search(q=${qVal})`);
    requests.push(
      fetchJsonWithRetry('https://lrclib.net/api/search', { q: qVal }, { headers, timeoutMs: 4000, retries: 1, fetchImpl })
        .then(r => {
          if (r.transientError) hadNetworkError = true;
          return Array.isArray(r.data) ? r.data : [];
        })
    );
  }

  const expectedScript = expectedScriptForLanguage(targetLanguage);
  if (cleanedTitle && primaryArtist && expectedScript && INDIC_SCRIPTS.has(expectedScript)) {
    const langQ = `${cleanedTitle} ${targetLanguage}`;
    searchQueries.push(`lrclib:search(q=${langQ})`);
    requests.push(
      fetchJsonWithRetry('https://lrclib.net/api/search', { q: langQ }, { headers, timeoutMs: 4000, retries: 1, fetchImpl })
        .then(r => {
          if (r.transientError) hadNetworkError = true;
          return Array.isArray(r.data) ? r.data : [];
        })
    );
  }

  const initialBatches = await Promise.all(requests);
  for (const batch of initialBatches) {
    for (const item of batch) {
      if (item && item.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        allCandidates.push(item);
      }
    }
  }

  const hasGoodSynced = allCandidates.some(
    c => scoreCandidate(c, title, artist, durationSec, album, targetLanguage) >= MIN_CONFIDENCE_SCORE && c.syncedLyrics
  );
  if (!hasGoodSynced && cleanedTitle && !primaryArtist) {
    searchQueries.push(`lrclib:search(q=${cleanedTitle})`);
    const broadRes = await fetchJsonWithRetry('https://lrclib.net/api/search', { q: cleanedTitle }, { headers, timeoutMs: 3500, retries: 0, fetchImpl });
    if (broadRes.transientError) hadNetworkError = true;
    if (Array.isArray(broadRes.data)) {
      for (const item of broadRes.data) {
        if (item && item.id && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          allCandidates.push(item);
        }
      }
    }
  }

  if (allCandidates.length === 0) return { result: null, hadNetworkError, searchQueries, ambiguityDetected: false };

  const ranked = allCandidates
    .map(c => ({
      c,
      score: scoreCandidate(c, title, artist, durationSec, album, targetLanguage),
      script: detectScript(candidateTextSample(c))
    }))
    .filter(x => x.score >= MIN_CONFIDENCE_SCORE)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return { result: null, hadNetworkError, searchQueries, ambiguityDetected: false };

  const bestEntry = ranked[0];
  if (!expectedScript) {
    const closeContenders = ranked.filter(x => x.score >= bestEntry.score - 25 && x.script !== 'unknown');
    const distinctScripts = [...new Set(closeContenders.map(x => x.script))];
    if (distinctScripts.length >= 2) {
      const availableLanguages = distinctScripts.map(
        s => SCRIPT_TO_LANGUAGE_OPTION[s] || { language: s, label: s.charAt(0).toUpperCase() + s.slice(1), script: s }
      );
      return {
        hadNetworkError: false,
        searchQueries,
        ambiguityDetected: true,
        result: {
          found: false,
          synced: false,
          instrumental: false,
          ambiguityDetected: true,
          availableScripts: distinctScripts,
          availableLanguages,
          source: 'LRCLIB',
          trackName: title,
          artistName: artist,
          lyrics: [],
          variants: [],
          plainLines: [],
          message: `Lyrics unavailable — multiple versions found in different scripts (${distinctScripts.join(', ')}). Choose your preferred language below to load accurate lyrics.`
        }
      };
    }
  }

  const best = bestEntry.c;
  const bestScore = bestEntry.score;
  const bestScript = bestEntry.script;

  if (best.instrumental && !best.syncedLyrics && !(best.plainLyrics && best.plainLyrics.trim().length > 20)) {
    return {
      hadNetworkError: false,
      searchQueries,
      ambiguityDetected: false,
      result: {
        found: true,
        synced: false,
        instrumental: true,
        confidence: bestScore,
        detectedScript: bestScript,
        source: 'LRCLIB',
        candidateId: best.id || null,
        trackName: best.trackName,
        artistName: best.artistName,
        albumName: best.albumName,
        duration: best.duration,
        lyrics: [],
        variants: [],
        plainLyrics: '',
        plainLines: [],
        message: 'This track is marked as instrumental.'
      }
    };
  }

  if (best.syncedLyrics) {
    const parsed = parseLrc(best.syncedLyrics);
    if (parsed.filter(l => !l.isInstrumental).length >= 4) {
      const firstSungBucket = (linesArr) => {
        const first = (linesArr || []).find(l => !l.isInstrumental);
        return first ? Math.round(first.time / 3) : -1;
      };
      const variants = [];
      const seenVariantSigs = new Set([`${bestScript}:${Math.round((best.duration || 0) / 5)}:${firstSungBucket(parsed)}`]);
      for (let i = 1; i < ranked.length && variants.length < 3; i++) {
        const alt = ranked[i].c;
        const altScript = ranked[i].script;
        if (!alt.syncedLyrics) continue;
        const altParsed = parseLrc(alt.syncedLyrics);
        if (altParsed.filter(l => !l.isInstrumental).length < 6) continue;
        const sig = `${altScript}:${Math.round((alt.duration || 0) / 5)}:${firstSungBucket(altParsed)}`;
        if (!seenVariantSigs.has(sig)) {
          seenVariantSigs.add(sig);
          const firstAlt = altParsed.find(l => !l.isInstrumental);
          const introTag = firstAlt ? ` • ${Math.round(firstAlt.time)}s intro` : '';
          const scriptLabel = altScript === 'latin' ? 'Romanized / Latin' : (altScript.charAt(0).toUpperCase() + altScript.slice(1));
          variants.push({
            label: `${scriptLabel}${alt.duration ? ` (${Math.floor(alt.duration / 60)}:${String(Math.round(alt.duration % 60)).padStart(2, '0')})` : ''}${introTag}`,
            trackName: alt.trackName,
            artistName: alt.artistName,
            duration: alt.duration,
            detectedScript: altScript,
            lyrics: altParsed
          });
        }
      }

      return {
        hadNetworkError: false,
        searchQueries,
        ambiguityDetected: false,
        result: {
          found: true,
          synced: true,
          timingPrecision: detectTimingPrecision(parsed),
          instrumental: false,
          confidence: bestScore,
          detectedScript: bestScript,
          source: 'LRCLIB',
          candidateId: best.id || null,
          trackName: best.trackName,
          artistName: best.artistName,
          albumName: best.albumName,
          duration: best.duration,
          lyrics: parsed,
          variants,
          plainLyrics: best.plainLyrics || '',
          plainLines: (best.plainLyrics || '').split(/\r?\n/).filter(Boolean),
          message: null
        }
      };
    }
  }

  if (best.plainLyrics && best.plainLyrics.trim().length > 20) {
    const plainLines = best.plainLyrics.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return {
      hadNetworkError: false,
      searchQueries,
      ambiguityDetected: false,
      result: {
        found: true,
        synced: false,
        timingPrecision: 'none',
        instrumental: false,
        confidence: bestScore,
        detectedScript: bestScript,
        source: 'LRCLIB',
        candidateId: best.id || null,
        trackName: best.trackName,
        artistName: best.artistName,
        albumName: best.albumName,
        duration: best.duration,
        lyrics: [],
        variants: [],
        plainLyrics: best.plainLyrics,
        plainLines,
        message: 'Real-time timestamps are unavailable for this track. Showing plain lyrics from LRCLIB (not synchronized).'
      }
    };
  }

  return { result: null, hadNetworkError, searchQueries, ambiguityDetected: false };
}

export async function getSynchronizedLyrics(
  { title, artist = '', album = '', duration = null, language = '' },
  { fetchImpl = globalThis.fetch, cacheImpl = null, cacheOrigin = null, waitUntil = null } = {}
) {
  if (!title || !String(title).trim()) {
    return {
      found: false,
      synced: false,
      source: null,
      lyrics: [],
      variants: [],
      plainLines: [],
      message: 'Track title is required to fetch lyrics.',
      diagnostics: {
        query: { title: '', artist, album, duration: null, language },
        provider: null,
        searchQueries: [],
        selectedResult: null,
        cacheStatus: 'bypass',
        ambiguityDetected: false
      }
    };
  }

  const durationSec = duration && !isNaN(Number(duration)) && Number(duration) > 5 ? Number(duration) : null;
  const normAlbum = isGenericAlbum(album) ? '' : normalizeText(album);
  const normLang = String(language || '').toLowerCase().trim();
  const versionKey = [...extractVersionTags(title)].sort().join(',');
  const cacheKey = `lrclib::${normalizeText(cleanTrackTitle(title))}::${versionKey}::${normalizeText(extractPrimaryArtist(artist))}::${normAlbum}::${normLang}::${durationSec ? Math.round(durationSec / 10) : 'any'}`;

  const edgeCache = getEdgeCache(cacheImpl);
  const cacheReq = edgeCache ? buildEdgeCacheRequest(cacheOrigin, 'lyrics', cacheKey) : null;

  if (edgeCache && cacheReq) {
    try {
      const hit = await edgeCache.match(cacheReq);
      if (hit) {
        const cachedData = await hit.json();
        const tier = cachedData?.found ? (cachedData.synced ? 'synced' : 'plain') : 'miss';
        return {
          ...cachedData,
          diagnostics: { ...(cachedData?.diagnostics || {}), cacheStatus: 'hit', cacheTier: tier }
        };
      }
    } catch {}
  }

  const lrcLookup = await fetchFromLrclib(title, artist, album, durationSec, normLang, fetchImpl);
  let result = lrcLookup.result;
  const hadNetworkError = lrcLookup.hadNetworkError;
  const searchQueries = lrcLookup.searchQueries || [];
  const ambiguityDetected = Boolean(lrcLookup.ambiguityDetected);

  if (!result) {
    result = {
      found: false,
      synced: false,
      timingPrecision: 'none',
      instrumental: false,
      ambiguityDetected: false,
      source: null,
      trackName: title,
      artistName: artist,
      lyrics: [],
      variants: [],
      plainLines: [],
      message: 'Lyrics unavailable for this track.'
    };
  }

  result.diagnostics = {
    query: {
      title: String(title).trim(),
      artist: String(artist || '').trim(),
      album: String(album || '').trim(),
      duration: durationSec,
      language: normLang || null
    },
    provider: result.source || 'LRCLIB (community-submitted)',
    searchQueries,
    selectedResult: result.found
      ? {
          id: result.candidateId || null,
          trackName: result.trackName || null,
          artistName: result.artistName || null,
          albumName: result.albumName || null,
          duration: result.duration || null,
          detectedScript: result.detectedScript || 'unknown',
          confidence: result.confidence || null
        }
      : null,
    cacheStatus: 'miss',
    cacheTier: result.found ? (result.synced ? 'synced' : 'plain') : 'miss',
    ambiguityDetected
  };

  // NEVER cache temporary network/provider failures as missing lyrics
  if (edgeCache && cacheReq && (!hadNetworkError || result.found)) {
    const ttlSec = result.found
      ? (result.synced ? SYNCED_CACHE_TTL_SEC : PLAIN_CACHE_TTL_SEC)
      : MISS_CACHE_TTL_SEC;
    const cacheResp = new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${ttlSec}`
      }
    });
    const putPromise = Promise.resolve(edgeCache.put(cacheReq, cacheResp)).catch(() => {});
    if (typeof waitUntil === 'function') {
      waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  return result;
}
