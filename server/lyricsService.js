// server/lyricsService.js
const axios = require('axios');

const LYRICS_USER_AGENT = 'AuraBeatMusicPlayer/2.0 (https://joyson-music.onrender.com)';
const MAX_CACHE_ENTRIES = 500;
const SYNCED_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours for synchronized LRC matches
const PLAIN_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour for plain / instrumental matches
const MISS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 mins for genuine misses (never used for network errors)

// Separate caches so synchronized lyrics, plain lyrics, and misses never contaminate each other
const syncedLyricsCache = new Map();
const plainLyricsCache = new Map();
const missLyricsCache = new Map();
const inFlightLyricsRequests = new Map();

const VERSION_TAG_PATTERNS = [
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

function detectScript(text) {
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
  // Check if any Indic script has meaningful presence (>= 15% of letters, >= 4 chars)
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

function extractVersionTags(str) {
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

function clearLyricsCache() {
  syncedLyricsCache.clear();
  plainLyricsCache.clear();
  missLyricsCache.clear();
  inFlightLyricsRequests.clear();
}

function getCacheStats() {
  return {
    syncedCount: syncedLyricsCache.size,
    plainCount: plainLyricsCache.size,
    missCount: missLyricsCache.size,
    inFlightCount: inFlightLyricsRequests.size
  };
}

function cacheSetBounded(map, key, value, ttlMs) {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const firstKey = map.keys().next().value;
    map.delete(firstKey);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function cacheGetFresh(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

async function axiosGetWithRetry(url, config, retries = 1) {
  try {
    return await axios.get(url, config);
  } catch (err) {
    const status = err.response?.status;
    const isTransient = !err.response || status === 429 || status >= 500;
    if (retries > 0 && isTransient) {
      await new Promise(resolve => setTimeout(resolve, 350));
      return axiosGetWithRetry(url, config, retries - 1);
    }
    throw err;
  }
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

function cleanTrackTitle(title) {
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
    .replace(/\b([a-z])\s+([a-z])\b/g, '$1$2') // collapse short initials like "k.k." -> "k k" -> "kk"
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

function computeTokenOverlap(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setB = new Set(tokensB);
  const matches = tokensA.filter(t => setB.has(t)).length;
  return matches / Math.max(tokensA.length, tokensB.length);
}

function parseTimeTagToSec(minsStr, secsStr, fracStr, globalOffsetSec = 0) {
  const mins = parseInt(minsStr, 10);
  const secs = parseInt(secsStr, 10);
  const frac = fracStr ? parseInt(fracStr, 10) / Math.pow(10, fracStr.length) : 0;
  // Per official LRC spec: positive [offset:+ms] shifts lyrics EARLIER (subtract from timestamp);
  // negative [offset:-ms] shifts lyrics LATER (add to timestamp).
  return Math.max(0, Number((mins * 60 + secs + frac - globalOffsetSec).toFixed(2)));
}

/**
 * Parse genuine enhanced LRC word-level tags (<mm:ss.xx>) when present.
 * Returns null when no genuine word tags exist — NEVER fabricates or distributes timestamps!
 */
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

/**
 * Parse standard & enhanced LRC format into chronologically sorted timestamped objects.
 * Preserves genuine <mm:ss.xx> word timestamps when provided; never invents word timings.
 */
function parseLrc(lrcString) {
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

  // Clean up redundant instrumental gaps or trailing empty end marker
  const cleaned = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    const isLast = i === parsed.length - 1;
    if (item.isInstrumental) {
      if (isLast) continue; // drop trailing empty timestamp marker at end of track
      const nextItem = parsed[i + 1];
      // Only show instrumental marker if there is a meaningful pause (>= 4s) and previous wasn't already instrumental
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

  // If first sung line starts >= 6s in, insert clean intro marker at t=0
  if (cleaned.length > 0 && !cleaned[0].isInstrumental && cleaned[0].time >= 6) {
    cleaned.unshift({ time: 0, text: '♪ Intro ♪', isInstrumental: true });
  }

  // Attach endTime for progress bar calculations
  for (let i = 0; i < cleaned.length; i++) {
    cleaned[i].endTime = i < cleaned.length - 1 ? cleaned[i + 1].time : null;
  }

  return cleaned;
}

function detectTimingPrecision(parsedLines) {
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

function scoreCandidate(candidate, queryTitle, queryArtist, targetDurationSec, targetAlbum = '', targetLanguage = '') {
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

  // 1. Strict Title Verification (exact match or exact same word-set only — NEVER fuzzy partial-word matches!)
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
      // Allow exact word reordering (e.g. "Raataan Lambiyan" <-> "Lambiyan Raataan"), reject missing/extra/different words!
      score += 85;
    } else {
      return -999;
    }
  }

  // 2. Strict Artist Verification (require query artist AND exact artist token match — NEVER guess arbitrary artists!)
  if (artistTokens.length === 0 || !candArtist) return -999;
  const candArtistTokens = extractAllArtistTokens(candidate.artistName || '');
  const matchedArtists = artistTokens.filter(tok => {
    if (tok.length < 2) return false;
    if (candArtist === tok) return true;
    return candArtistTokens.some(ct => ct === tok);
  });
  if (matchedArtists.length === 0) {
    return -999;
  }
  const exactPrimary = candArtistTokens[0] && artistTokens[0] && candArtistTokens[0] === artistTokens[0];
  score += (exactPrimary ? 60 : 40) + Math.min(20, (matchedArtists.length - 1) * 10);

  // 3. Unicode Script & Language Verification (immune to mislabeled LRCLIB album names!)
  if (expectedScript && candScript !== 'unknown') {
    if (INDIC_SCRIPTS.has(expectedScript)) {
      if (candScript === expectedScript) {
        score += 80; // Strong match for native script
      } else if (INDIC_SCRIPTS.has(candScript)) {
        return -999; // Hard reject wrong Indic script (e.g. Tamil lyrics for Kannada song!)
      } else if (candScript === 'latin') {
        score += 10; // Romanized fallback allowed only if no native script match exists
      }
    } else if (expectedScript === 'latin') {
      if (INDIC_SCRIPTS.has(candScript)) {
        return -999; // Hard reject Indic script lyrics for English song
      }
      if (candScript === 'latin') score += 30;
    }
  }

  // 4. Hard Version / Edition Accuracy (reject unrequested remix/live/acoustic/cover/instrumental/slowed/etc.)
  const reqTags = extractVersionTags(queryTitle);
  const candTags = extractVersionTags(`${rawCandTitle} ${candidate.albumName || ''}`);
  if (candidate.instrumental) candTags.add('instrumental');

  for (const tag of candTags) {
    if (reqTags.has(tag)) {
      score += 25;
    } else {
      return -999; // Never substitute a remix, live, cover, slowed, or instrumental cut for the requested version!
    }
  }
  for (const tag of reqTags) {
    if (!candTags.has(tag)) {
      return -999; // Never substitute the original for a specifically requested remix/live/cover/instrumental cut!
    }
  }

  // 5. Album Verification (when meaningful album metadata is provided)
  if (normTargetAlbum && candAlbum) {
    if (candAlbum === normTargetAlbum) {
      score += 30;
    } else if (normTargetAlbum.length >= 4 && (candAlbum.includes(normTargetAlbum) || normTargetAlbum.includes(candAlbum))) {
      score += 15;
    }
  }

  // 6. Strict Duration Closeness Verification (reject tracks more than 35s off from known duration!)
  if (targetDurationSec && targetDurationSec > 20 && candidate.duration) {
    const diff = Math.abs(candidate.duration - targetDurationSec);
    if (diff > 35) return -999;
    if (diff <= 3) score += 75;
    else if (diff <= 6) score += 45;
    else if (diff <= 12) score += 10;
    else score -= 25;
  }

  // 7. Lyrics Availability Tie-Breaker (capped so it can NEVER override artist/script/version/duration)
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
  } else if (candidate.instrumental) {
    score += 0;
  } else {
    score -= 90;
  }

  return score;
}

const MIN_CONFIDENCE_SCORE = 110;

async function fetchFromLrclib(title, artist, album = '', durationSec = null, targetLanguage = '') {
  const cleanedTitle = cleanTrackTitle(title);
  const primaryArtist = extractPrimaryArtist(artist);
  const headers = { 'User-Agent': LYRICS_USER_AGENT };
  const searchQueries = [];

  let allCandidates = [];
  const seenIds = new Set();
  let hadNetworkError = false;

  const requests = [];
  if (cleanedTitle && primaryArtist) {
    const getParams = { track_name: cleanedTitle, artist_name: primaryArtist };
    if (album && !isGenericAlbum(album)) getParams.album_name = album;
    if (durationSec && durationSec > 20) getParams.duration = Math.round(durationSec);
    searchQueries.push(`lrclib:get(${cleanedTitle} | ${primaryArtist}${getParams.duration ? ` | ${getParams.duration}s` : ''})`);
    requests.push(
      axiosGetWithRetry('https://lrclib.net/api/get', { params: getParams, headers, timeout: 3500 }, 1)
        .then(r => (r.data ? [r.data] : []))
        .catch(err => {
          if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
          return [];
        })
    );
    searchQueries.push(`lrclib:search(track=${cleanedTitle}, artist=${primaryArtist})`);
    requests.push(
      axiosGetWithRetry('https://lrclib.net/api/search', {
        params: { track_name: cleanedTitle, artist_name: primaryArtist },
        headers,
        timeout: 4000
      }, 1).then(r => (Array.isArray(r.data) ? r.data : [])).catch(err => {
        if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
        return [];
      })
    );
  }

  if (cleanedTitle) {
    const qVal = primaryArtist ? `${cleanedTitle} ${primaryArtist}` : cleanedTitle;
    searchQueries.push(`lrclib:search(q=${qVal})`);
    requests.push(
      axiosGetWithRetry('https://lrclib.net/api/search', {
        params: { q: qVal },
        headers,
        timeout: 4000
      }, 1).then(r => (Array.isArray(r.data) ? r.data : [])).catch(err => {
        if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
        return [];
      })
    );
  }

  // Also search explicitly with language qualifier when known (helps dubbed multilingual soundtracks!)
  const expectedScript = expectedScriptForLanguage(targetLanguage);
  if (cleanedTitle && primaryArtist && expectedScript && INDIC_SCRIPTS.has(expectedScript)) {
    const langQ = `${cleanedTitle} ${targetLanguage}`;
    searchQueries.push(`lrclib:search(q=${langQ})`);
    requests.push(
      axiosGetWithRetry('https://lrclib.net/api/search', {
        params: { q: langQ },
        headers,
        timeout: 4000
      }, 1).then(r => (Array.isArray(r.data) ? r.data : [])).catch(err => {
        if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
        return [];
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

  // Broader title-only search ONLY when no artist was provided
  const hasGoodSynced = allCandidates.some(
    c => scoreCandidate(c, title, artist, durationSec, album, targetLanguage) >= MIN_CONFIDENCE_SCORE && c.syncedLyrics
  );
  if (!hasGoodSynced && cleanedTitle && !primaryArtist) {
    searchQueries.push(`lrclib:search(q=${cleanedTitle})`);
    try {
      const searchRes = await axios.get('https://lrclib.net/api/search', {
        params: { q: cleanedTitle },
        headers,
        timeout: 3500
      });
      if (Array.isArray(searchRes.data)) {
        for (const item of searchRes.data) {
          if (item && item.id && !seenIds.has(item.id)) {
            seenIds.add(item.id);
            allCandidates.push(item);
          }
        }
      }
    } catch (err) {
      if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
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

const SCRIPT_TO_LANGUAGE_OPTION = {
  devanagari: { language: 'hindi', label: 'Hindi (Devanagari)', script: 'devanagari' },
  latin: { language: 'english', label: 'English / Romanized (Latin)', script: 'latin' },
  kannada: { language: 'kannada', label: 'Kannada', script: 'kannada' },
  tamil: { language: 'tamil', label: 'Tamil', script: 'tamil' },
  telugu: { language: 'telugu', label: 'Telugu', script: 'telugu' },
  malayalam: { language: 'malayalam', label: 'Malayalam', script: 'malayalam' },
  gurmukhi: { language: 'punjabi', label: 'Punjabi (Gurmukhi)', script: 'gurmukhi' }
};

  // Ambiguity protection: if language is unknown and top candidates contain conflicting Indic/non-Latin scripts
  // within 25 points of each other, honestly report Lyrics unavailable and return selectable language options!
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

  // Honest instrumental track handling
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
      // Deduplicate variants by Unicode script + 5s duration bucket + first sung timestamp bucket
      // so alternate intro-offset cuts within 5s of each other remain selectable!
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

async function fetchPlainFromLyricsOvh(title, artist) {
  const cleanedTitle = cleanTrackTitle(title);
  const primaryArtist = extractPrimaryArtist(artist);
  if (!cleanedTitle || !primaryArtist) return null;

  try {
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(primaryArtist)}/${encodeURIComponent(cleanedTitle)}`;
    const res = await axios.get(url, { timeout: 2500 });
    const raw = res.data?.lyrics;
    if (raw && raw.trim().length > 25) {
      const plainLines = raw
        .replace(/^Paroles de la chanson.*\n?/i, '')
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
      if (plainLines.length > 2) {
        return {
          found: true,
          synced: false,
          source: 'Lyrics.ovh',
          trackName: cleanedTitle,
          artistName: primaryArtist,
          albumName: '',
          duration: null,
          lyrics: [],
          plainLyrics: plainLines.join('\n'),
          plainLines,
          message: 'Real-time timestamps are unavailable for this track. Showing plain lyrics from Lyrics.ovh (not synchronized).'
        };
      }
    }
  } catch (e) {}
  return null;
}

/**
 * Fetch authentic, legitimate synchronized LRC lyrics (with verified plain-lyrics fallback).
 * Never fabricates or AI-hallucinates lyrics.
 */
async function getSynchronizedLyrics({ title, artist = '', album = '', duration = null, language = '' }) {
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
  const providerKey = 'lrclib';
  const cacheKey = `${providerKey}::${normalizeText(cleanTrackTitle(title))}::${versionKey}::${normalizeText(extractPrimaryArtist(artist))}::${normAlbum}::${normLang}::${durationSec ? Math.round(durationSec / 10) : 'any'}`;

  // Prefer synchronized cache first, then plain cache, then short-TTL miss cache
  const cachedSynced = cacheGetFresh(syncedLyricsCache, cacheKey);
  if (cachedSynced) {
    return { ...cachedSynced, diagnostics: { ...(cachedSynced.diagnostics || {}), cacheStatus: 'hit', cacheTier: 'synced' } };
  }
  const cachedPlain = cacheGetFresh(plainLyricsCache, cacheKey);
  if (cachedPlain) {
    return { ...cachedPlain, diagnostics: { ...(cachedPlain.diagnostics || {}), cacheStatus: 'hit', cacheTier: 'plain' } };
  }
  const cachedMiss = cacheGetFresh(missLyricsCache, cacheKey);
  if (cachedMiss) {
    return { ...cachedMiss, diagnostics: { ...(cachedMiss.diagnostics || {}), cacheStatus: 'hit', cacheTier: 'miss' } };
  }

  // Deduplicate concurrent requests for the exact same track identity
  if (inFlightLyricsRequests.has(cacheKey)) {
    return inFlightLyricsRequests.get(cacheKey);
  }

  const lookupPromise = (async () => {
    const lrcLookup = await fetchFromLrclib(title, artist, album, durationSec, normLang);
    let result = lrcLookup.result;
    const hadNetworkError = lrcLookup.hadNetworkError;
    const searchQueries = lrcLookup.searchQueries || [];
    const ambiguityDetected = Boolean(lrcLookup.ambiguityDetected);

    // Do NOT fall back to unverified Lyrics.ovh results on wrong-script/ambiguity/instrumental conflicts.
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

    // Never cache temporary network/provider failures as permanent missing lyrics
    if (!hadNetworkError || result.found) {
      if (result.found && result.synced) {
        cacheSetBounded(syncedLyricsCache, cacheKey, result, SYNCED_CACHE_TTL_MS);
      } else if (result.found) {
        cacheSetBounded(plainLyricsCache, cacheKey, result, PLAIN_CACHE_TTL_MS);
      } else {
        cacheSetBounded(missLyricsCache, cacheKey, result, MISS_CACHE_TTL_MS);
      }
    }
    return result;
  })();

  inFlightLyricsRequests.set(cacheKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightLyricsRequests.delete(cacheKey);
  }
}

module.exports = {
  getSynchronizedLyrics,
  parseLrc,
  detectTimingPrecision,
  cleanTrackTitle,
  scoreCandidate,
  extractVersionTags,
  detectScript,
  clearLyricsCache,
  getCacheStats
};
