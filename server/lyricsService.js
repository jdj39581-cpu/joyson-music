// server/lyricsService.js
const axios = require('axios');

const LYRICS_USER_AGENT = 'AuraBeatMusicPlayer/2.0 (https://joyson-music.onrender.com)';
const MAX_CACHE_ENTRIES = 500;
const POSITIVE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours for verified matches
const NEGATIVE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 mins for plain / instrumental / misses
const lyricsCache = new Map();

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
  ['mashup', /\bmashup\b/i]
];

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
  lyricsCache.clear();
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

function extractAllArtistTokens(artist) {
  if (!artist) return [];
  return String(artist)
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\//i)
    .map(a => normalizeText(a))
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

/**
 * Parse standard LRC format into chronologically sorted timestamped objects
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

    const textContent = rawLine
      .replace(timeTagRegex, '')
      .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '') // Strip enhanced LRC word tags cleanly if present
      .trim();

    for (const m of matches) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      let frac = 0;
      if (m[3]) {
        // Handle 1, 2, or 3 digit milliseconds (.5 -> 0.5, .27 -> 0.27, .275 -> 0.275)
        frac = parseInt(m[3], 10) / Math.pow(10, m[3].length);
      }
      const timeSec = Math.max(0, Number((mins * 60 + secs + frac + globalOffsetSec).toFixed(2)));
      parsed.push({
        time: timeSec,
        text: textContent,
        isInstrumental: textContent.length === 0
      });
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
      cleaned.push({ time: item.time, text: item.text, isInstrumental: false });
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

function isMostlyLatin(text) {
  if (!text) return false;
  const asciiLetters = (text.match(/[a-zA-Z]/g) || []).length;
  const nonSpace = text.replace(/\s+/g, '').length || 1;
  return asciiLetters / nonSpace > 0.45;
}

function scoreCandidate(candidate, queryTitle, queryArtist, targetDurationSec, targetAlbum = '') {
  const rawCandTitle = candidate.trackName || candidate.name || '';
  const candTitle = normalizeText(rawCandTitle);
  const candArtist = normalizeText(candidate.artistName || '');
  const candAlbum = normalizeText(candidate.albumName || '');
  const normQueryTitle = normalizeText(queryTitle);
  const cleanQueryTitle = normalizeText(cleanTrackTitle(queryTitle));
  const artistTokens = extractAllArtistTokens(queryArtist);
  const normTargetAlbum = isGenericAlbum(targetAlbum) ? '' : normalizeText(targetAlbum);

  let score = 0;

  // 1. Strict Title Verification
  if (!candTitle || (!normQueryTitle && !cleanQueryTitle)) return -999;

  if (candTitle === normQueryTitle || candTitle === cleanQueryTitle) {
    score += 100;
  } else {
    const queryWords = tokenize(cleanQueryTitle);
    const candWords = tokenize(candTitle);
    const overlap = computeTokenOverlap(queryWords, candWords);
    const sameSingleBase =
      queryWords.length >= 2 &&
      candWords.length >= 2 &&
      (candTitle === cleanQueryTitle || overlap >= 0.75);
    if (sameSingleBase) {
      score += Math.round(overlap * 70);
    } else if (queryWords.length >= 2 && overlap >= 0.6) {
      score += Math.round(overlap * 55);
    } else {
      // Reject loose partial/substring matches to avoid wrong songs with similar titles
      return -999;
    }
  }

  // 2. Strict Artist Verification (empty candArtist MUST NOT match; wrong artist MUST be rejected)
  if (artistTokens.length > 0) {
    if (!candArtist) return -999;
    const candArtistTokens = extractAllArtistTokens(candidate.artistName || '');
    const matchedArtists = artistTokens.filter(tok => {
      if (tok.length < 2) return false;
      if (candArtist === tok) return true;
      if (candArtistTokens.some(ct => ct === tok)) return true;
      if (tok.length >= 4 && candArtist.includes(tok)) return true;
      if (candArtist.length >= 4 && tok.includes(candArtist)) return true;
      return false;
    });
    if (matchedArtists.length === 0) {
      return -999; // Hard reject: completely different artist
    }
    const exactPrimary = candArtistTokens[0] && artistTokens[0] && candArtistTokens[0] === artistTokens[0];
    score += (exactPrimary ? 60 : 40) + Math.min(20, (matchedArtists.length - 1) * 10);
  }

  // 3. Version / Edition Accuracy (live, remix, acoustic, cover, instrumental, slowed, etc.)
  const reqTags = extractVersionTags(queryTitle);
  const candTags = extractVersionTags(`${rawCandTitle} ${candidate.albumName || ''}`);
  if (candidate.instrumental) candTags.add('instrumental');

  for (const tag of candTags) {
    if (reqTags.has(tag)) {
      score += 25;
    } else {
      score -= tag === 'instrumental' ? 140 : 85;
    }
  }
  for (const tag of reqTags) {
    if (!candTags.has(tag)) {
      score -= tag === 'instrumental' ? 100 : 60;
    }
  }

  // 4. Album Verification (when meaningful album metadata is provided)
  if (normTargetAlbum && candAlbum) {
    if (candAlbum === normTargetAlbum) {
      score += 30;
    } else if (normTargetAlbum.length >= 4 && (candAlbum.includes(normTargetAlbum) || normTargetAlbum.includes(candAlbum))) {
      score += 15;
    }
  }

  // 5. Duration Closeness Verification
  if (targetDurationSec && targetDurationSec > 20 && candidate.duration) {
    const diff = Math.abs(candidate.duration - targetDurationSec);
    if (diff <= 3) score += 60;
    else if (diff <= 7) score += 40;
    else if (diff <= 15) score += 15;
    else if (diff <= 30) score -= 10;
    else if (diff <= 60) score -= 45;
    else score -= 120; // Strongly reject drastically different track durations
  }

  // 6. Lyrics Availability Tie-Breaker (capped so it can NEVER override artist/version/duration)
  if (candidate.syncedLyrics) {
    const lines = parseLrc(candidate.syncedLyrics);
    const sungLines = lines.filter(l => !l.isInstrumental);
    if (sungLines.length >= 8) {
      score += 50;
      if (isMostlyLatin(candidate.syncedLyrics)) score += 6;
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
    // Allow exact instrumental track to surface honestly as instrumental only if no vocal match exists
    score += 0;
  } else {
    score -= 90;
  }

  return score;
}

const MIN_CONFIDENCE_SCORE = 110;

async function fetchFromLrclib(title, artist, album = '', durationSec = null) {
  const cleanedTitle = cleanTrackTitle(title);
  const primaryArtist = extractPrimaryArtist(artist);
  const headers = { 'User-Agent': LYRICS_USER_AGENT };

  let allCandidates = [];
  const seenIds = new Set();
  let hadNetworkError = false;

  // 1. Direct exact endpoint attempt + primary artist/title search in parallel
  const requests = [];
  if (cleanedTitle && primaryArtist) {
    const getParams = { track_name: cleanedTitle, artist_name: primaryArtist };
    if (album && !isGenericAlbum(album)) getParams.album_name = album;
    if (durationSec && durationSec > 20) getParams.duration = Math.round(durationSec);
    requests.push(
      axios.get('https://lrclib.net/api/get', { params: getParams, headers, timeout: 3000 })
        .then(r => (r.data ? [r.data] : []))
        .catch(err => {
          if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
          return [];
        })
    );
    requests.push(
      axios.get('https://lrclib.net/api/search', {
        params: { track_name: cleanedTitle, artist_name: primaryArtist },
        headers,
        timeout: 3500
      }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(err => {
        if (!err.response || err.response.status >= 500 || err.response.status === 429) hadNetworkError = true;
        return [];
      })
    );
  }

  if (cleanedTitle) {
    requests.push(
      axios.get('https://lrclib.net/api/search', {
        params: { q: primaryArtist ? `${cleanedTitle} ${primaryArtist}` : cleanedTitle },
        headers,
        timeout: 3500
      }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(err => {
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

  // Only do a broader title-only search when no artist was provided OR nothing confident matched yet
  const hasGoodSynced = allCandidates.some(
    c => scoreCandidate(c, title, artist, durationSec, album) >= MIN_CONFIDENCE_SCORE && c.syncedLyrics
  );
  if (!hasGoodSynced && cleanedTitle && !primaryArtist) {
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

  if (allCandidates.length === 0) return { result: null, hadNetworkError };

  const ranked = allCandidates
    .map(c => ({ c, score: scoreCandidate(c, title, artist, durationSec, album) }))
    .filter(x => x.score >= MIN_CONFIDENCE_SCORE)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return { result: null, hadNetworkError };

  const best = ranked[0].c;
  const bestScore = ranked[0].score;

  // Honest instrumental track handling (do not fetch unrelated lyrics from fallback providers)
  if (best.instrumental && !best.syncedLyrics && !(best.plainLyrics && best.plainLyrics.trim().length > 20)) {
    return {
      hadNetworkError: false,
      result: {
        found: true,
        synced: false,
        instrumental: true,
        confidence: bestScore,
        source: 'LRCLIB',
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
      // Collect up to 2 distinct verified alternate scripts/versions if available
      const variants = [];
      const seenVariantSigs = new Set([`${isMostlyLatin(best.syncedLyrics)}:${best.duration || 0}`]);
      for (let i = 1; i < ranked.length && variants.length < 2; i++) {
        const alt = ranked[i].c;
        if (!alt.syncedLyrics) continue;
        const altParsed = parseLrc(alt.syncedLyrics);
        if (altParsed.filter(l => !l.isInstrumental).length < 6) continue;
        const sig = `${isMostlyLatin(alt.syncedLyrics)}:${alt.duration || 0}`;
        if (!seenVariantSigs.has(sig)) {
          seenVariantSigs.add(sig);
          variants.push({
            label: `${isMostlyLatin(alt.syncedLyrics) ? 'Romanized' : 'Original Script'}${alt.duration ? ` (${Math.floor(alt.duration / 60)}:${String(Math.round(alt.duration % 60)).padStart(2, '0')})` : ''}`,
            trackName: alt.trackName,
            artistName: alt.artistName,
            duration: alt.duration,
            lyrics: altParsed
          });
        }
      }

      return {
        hadNetworkError: false,
        result: {
          found: true,
          synced: true,
          instrumental: false,
          confidence: bestScore,
          source: 'LRCLIB',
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
      result: {
        found: true,
        synced: false,
        instrumental: false,
        confidence: bestScore,
        source: 'LRCLIB',
        trackName: best.trackName,
        artistName: best.artistName,
        albumName: best.albumName,
        duration: best.duration,
        lyrics: [],
        variants: [],
        plainLyrics: best.plainLyrics,
        plainLines,
        message: 'Real-time timestamps are unavailable for this track. Showing verified plain lyrics (not synchronized).'
      }
    };
  }

  return { result: null, hadNetworkError };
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
          message: 'Real-time timestamps are unavailable for this track. Showing verified plain lyrics.'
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
async function getSynchronizedLyrics({ title, artist = '', album = '', duration = null }) {
  if (!title || !String(title).trim()) {
    return {
      found: false,
      synced: false,
      source: null,
      lyrics: [],
      plainLines: [],
      message: 'Track title is required to fetch lyrics.'
    };
  }

  const durationSec = duration && !isNaN(Number(duration)) && Number(duration) > 0 ? Number(duration) : null;
  const normAlbum = isGenericAlbum(album) ? '' : normalizeText(album);
  const versionKey = [...extractVersionTags(title)].sort().join(',');
  const cacheKey = `${normalizeText(cleanTrackTitle(title))}::${versionKey}::${normalizeText(extractPrimaryArtist(artist))}::${normAlbum}::${durationSec ? Math.round(durationSec / 10) : 'any'}`;

  const cached = lyricsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  if (cached) {
    lyricsCache.delete(cacheKey);
  }

  const lrcLookup = await fetchFromLrclib(title, artist, album, durationSec);
  let result = lrcLookup.result;
  let hadNetworkError = lrcLookup.hadNetworkError;

  // Do not fall back to Lyrics.ovh if LRCLIB identified an exact instrumental track
  if (!result) {
    result = await fetchPlainFromLyricsOvh(title, artist);
  }

  if (!result) {
    result = {
      found: false,
      synced: false,
      instrumental: false,
      source: null,
      trackName: title,
      artistName: artist,
      lyrics: [],
      variants: [],
      plainLines: [],
      message: 'Exact synchronized lyrics are unavailable for this track.'
    };
  }

  // Never permanently cache transient provider/network failures
  if (!hadNetworkError || result.found) {
    const ttl = result.found && result.synced ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS;
    if (lyricsCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = lyricsCache.keys().next().value;
      lyricsCache.delete(firstKey);
    }
    lyricsCache.set(cacheKey, { value: result, expiresAt: Date.now() + ttl });
  }
  return result;
}

module.exports = {
  getSynchronizedLyrics,
  parseLrc,
  cleanTrackTitle,
  scoreCandidate,
  extractVersionTags,
  clearLyricsCache
};
