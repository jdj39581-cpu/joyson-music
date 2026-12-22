// server/lyricsService.js
const axios = require('axios');

const LYRICS_USER_AGENT = 'AuraBeatMusicPlayer/2.0 (https://joyson-music.onrender.com)';
const MAX_CACHE_ENTRIES = 500;
const lyricsCache = new Map();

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

function scoreCandidate(candidate, queryTitle, queryArtist, targetDurationSec) {
  const candTitle = normalizeText(candidate.trackName || candidate.name || '');
  const candArtist = normalizeText(candidate.artistName || '');
  const normQueryTitle = normalizeText(queryTitle);
  const cleanQueryTitle = normalizeText(cleanTrackTitle(queryTitle));
  const artistTokens = extractAllArtistTokens(queryArtist);

  let score = 0;

  // Title verification
  if (!candTitle || (!normQueryTitle && !cleanQueryTitle)) return -999;

  if (candTitle === normQueryTitle || candTitle === cleanQueryTitle) {
    score += 90;
  } else if (candTitle.includes(cleanQueryTitle) || cleanQueryTitle.includes(candTitle)) {
    score += 55;
  } else {
    const queryWords = cleanQueryTitle.split(' ').filter(w => w.length >= 2);
    const matchCount = queryWords.filter(w => candTitle.includes(w)).length;
    if (queryWords.length === 0 || matchCount === 0) {
      return -500; // Different song altogether
    }
    score += Math.round((matchCount / queryWords.length) * 45);
  }

  // Artist verification
  if (artistTokens.length > 0) {
    const matchedArtists = artistTokens.filter(tok => candArtist.includes(tok) || tok.includes(candArtist));
    if (matchedArtists.length > 0) {
      score += 50 + Math.min(20, matchedArtists.length * 10);
    } else {
      score -= 45;
    }
  }

  // Avoid matching instrumental/karaoke versions unless requested
  const reqWantsInstrumental = /instrumental|karaoke/i.test(queryTitle);
  const candIsInstrumental = candidate.instrumental || /instrumental|karaoke/i.test(candidate.trackName || '');
  if (!reqWantsInstrumental && candIsInstrumental) {
    score -= 90;
  }

  // Duration closeness verification
  if (targetDurationSec && targetDurationSec > 20 && candidate.duration) {
    const diff = Math.abs(candidate.duration - targetDurationSec);
    if (diff <= 2.5) score += 65;
    else if (diff <= 6) score += 45;
    else if (diff <= 15) score += 20;
    else if (diff <= 30) score += 0;
    else if (diff > 60) score -= 55;
    else score -= 25;
  }

  // Prefer genuine synced LRC lyrics with complete coverage
  if (candidate.syncedLyrics) {
    const lines = parseLrc(candidate.syncedLyrics);
    const sungLines = lines.filter(l => !l.isInstrumental);
    if (sungLines.length >= 8) {
      score += 120 + Math.min(40, sungLines.length);
      if (isMostlyLatin(candidate.syncedLyrics)) {
        score += 22; // Prefer readable Latin/Romanized lyrics when multiple scripts exist
      }
    } else if (sungLines.length >= 4) {
      score += 40;
    } else {
      score -= 60; // Tiny snippet
    }
  } else if (candidate.plainLyrics && candidate.plainLyrics.trim().length > 40) {
    score += 25;
  } else {
    score -= 100;
  }

  return score;
}

async function fetchFromLrclib(title, artist, album = '', durationSec = null) {
  const cleanedTitle = cleanTrackTitle(title);
  const primaryArtist = extractPrimaryArtist(artist);
  const headers = { 'User-Agent': LYRICS_USER_AGENT };

  let allCandidates = [];
  const seenIds = new Set();

  // 1. Direct exact endpoint attempt + primary search in parallel
  const requests = [];
  if (cleanedTitle && primaryArtist) {
    const getParams = { track_name: cleanedTitle, artist_name: primaryArtist };
    if (album && !/spotify|mix|playlist/i.test(album)) getParams.album_name = album;
    if (durationSec && durationSec > 20) getParams.duration = Math.round(durationSec);
    requests.push(
      axios.get('https://lrclib.net/api/get', { params: getParams, headers, timeout: 3000 })
        .then(r => (r.data ? [r.data] : []))
        .catch(() => [])
    );
    requests.push(
      axios.get('https://lrclib.net/api/search', {
        params: { track_name: cleanedTitle, artist_name: primaryArtist },
        headers,
        timeout: 3500
      }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(() => [])
    );
  }

  if (cleanedTitle) {
    requests.push(
      axios.get('https://lrclib.net/api/search', {
        params: { q: primaryArtist ? `${cleanedTitle} ${primaryArtist}` : cleanedTitle },
        headers,
        timeout: 3500
      }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(() => [])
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

  // Fallback broader title-only search if nothing usable came back
  const hasGoodSynced = allCandidates.some(c => scoreCandidate(c, title, artist, durationSec) >= 160 && c.syncedLyrics);
  if (!hasGoodSynced && cleanedTitle) {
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
    } catch (e) {}
  }

  if (allCandidates.length === 0) return null;

  const ranked = allCandidates
    .map(c => ({ c, score: scoreCandidate(c, title, artist, durationSec) }))
    .filter(x => x.score > 40)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return null;

  const best = ranked[0].c;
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
        found: true,
        synced: true,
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
      };
    }
  }

  if (best.plainLyrics && best.plainLyrics.trim().length > 20) {
    const plainLines = best.plainLyrics.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return {
      found: true,
      synced: false,
      source: 'LRCLIB',
      trackName: best.trackName,
      artistName: best.artistName,
      albumName: best.albumName,
      duration: best.duration,
      lyrics: [],
      plainLyrics: best.plainLyrics,
      plainLines,
      message: 'Real-time timestamps are unavailable for this track. Showing verified plain lyrics.'
    };
  }

  return null;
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

  const durationSec = duration ? Number(duration) : null;
  const cacheKey = `${cleanTrackTitle(title).toLowerCase()}::${extractPrimaryArtist(artist).toLowerCase()}::${durationSec ? Math.round(durationSec / 10) : 'any'}`;

  if (lyricsCache.has(cacheKey)) {
    return lyricsCache.get(cacheKey);
  }

  let result = await fetchFromLrclib(title, artist, album, durationSec);

  if (!result) {
    result = await fetchPlainFromLyricsOvh(title, artist);
  }

  if (!result) {
    result = {
      found: false,
      synced: false,
      source: null,
      trackName: title,
      artistName: artist,
      lyrics: [],
      plainLines: [],
      message: 'Exact synchronized lyrics are unavailable for this track.'
    };
  }

  if (lyricsCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = lyricsCache.keys().next().value;
    lyricsCache.delete(firstKey);
  }
  lyricsCache.set(cacheKey, result);
  return result;
}

module.exports = {
  getSynchronizedLyrics,
  parseLrc,
  cleanTrackTitle
};
