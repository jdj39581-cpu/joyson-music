const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const {
  getCandidateVideoIds,
  getYouTubeQuotaStatus,
  resetYouTubeQuotaCircuit,
  clearVideoCache
} = require('../moodService');
const { getSynchronizedLyrics, clearLyricsCache } = require('../lyricsService');
const app = require('../index');

const PROJECT_DIR = path.resolve(__dirname, '../..');

function makeSynced8(lines) {
  return lines.map((text, i) => `[00:${String(10 + i * 4).padStart(2, '0')}.00] ${text}`).join('\n');
}

test('Playback reliability: YouTube cache, dedup, embeddability check, quota circuit breaker, lyrics language options & honest UI labels', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  const origYtKey = process.env.YOUTUBE_API_KEY;

  process.env.YOUTUBE_API_KEY = 'test_yt_reliability_key';
  clearVideoCache();
  clearLyricsCache();

  let searchCalls = 0;
  let videosCalls = 0;
  let forceQuotaError = false;
  let scrapeAttempted = false;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.includes('youtube.com/results')) {
      scrapeAttempted = true;
      throw new Error('FORBIDDEN: YouTube scraping attempted');
    }
    if (url.startsWith('https://www.googleapis.com/youtube/v3/search')) {
      searchCalls++;
      await new Promise(r => setTimeout(r, 25));
      if (forceQuotaError) {
        const err = new Error('Quota exceeded');
        err.response = {
          status: 403,
          data: { error: { code: 403, message: 'Quota exceeded', errors: [{ reason: 'quotaExceeded' }] } }
        };
        throw err;
      }
      return {
        data: {
          items: [
            { id: { videoId: 'unembed1234' }, snippet: { title: 'Blocked Video' } },
            { id: { videoId: 'shortClip12' }, snippet: { title: '15s Teaser' } },
            { id: { videoId: 'validFull01' }, snippet: { title: 'Kar Gayi Chull Full Song' } }
          ]
        },
        status: 200, statusText: 'OK', headers: {}, config
      };
    }
    if (url.startsWith('https://www.googleapis.com/youtube/v3/videos')) {
      videosCalls++;
      return {
        data: {
          items: [
            { id: 'unembed1234', status: { embeddable: false, uploadStatus: 'processed' }, contentDetails: { duration: 'PT3M10S' } },
            { id: 'shortClip12', status: { embeddable: true, uploadStatus: 'processed' }, contentDetails: { duration: 'PT15S' } },
            { id: 'validFull01', status: { embeddable: true, uploadStatus: 'processed' }, contentDetails: { duration: 'PT3M08S' } }
          ]
        },
        status: 200, statusText: 'OK', headers: {}, config
      };
    }
    if (url.startsWith('https://lrclib.net/api/')) {
      if (url.includes('/api/get')) {
        const err = new Error('Not found');
        err.response = { status: 404, data: {} };
        throw err;
      }
      const hindi = makeSynced8([
        'लेट्स नाचो सब मिलकर आज',
        'डीजे पर बजे जोरदार बास',
        'दिल की धड़कन तेज हो गई',
        'सारी रात बस नाचना है आज',
        'हाथ उठाओ ऊपर हवा में',
        'मस्ती में झूमो साथ हमारे',
        'गाना बजे तो रुकना नहीं',
        'लेट्स नाचो सब मिलकर आज'
      ]);
      const latin = makeSynced8([
        'Lets nacho everybody dance tonight',
        'Turn the volume up on the beat',
        'Move your feet across the floor',
        'Party till the morning comes',
        'Hands up high into the air',
        'Dancing together without a care',
        'Keep the rhythm going strong',
        'Lets nacho all night long'
      ]);
      return {
        data: [
          { id: 801, trackName: "Let's Nacho", artistName: 'Nucleya, Benny Dayal, Badshah', duration: 215, syncedLyrics: hindi },
          { id: 802, trackName: "Let's Nacho", artistName: 'Nucleya, Benny Dayal, Badshah', duration: 215, syncedLyrics: latin }
        ],
        status: 200, statusText: 'OK', headers: {}, config
      };
    }
    return resolvedOrigAdapter(config);
  };

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    axios.defaults.adapter = origAdapter;
    if (origYtKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = origYtKey;
    clearVideoCache();
    clearLyricsCache();
    await new Promise(resolve => server.close(resolve));
  });

  // 1. Concurrent lookups for the same track are deduplicated AND unembeddable/short clips are filtered out
  const [a, b, c] = await Promise.all([
    getCandidateVideoIds('Kar Gayi Chull', 'Badshah'),
    getCandidateVideoIds('Kar Gayi Chull', 'Badshah'),
    getCandidateVideoIds('Kar Gayi Chull', 'Badshah')
  ]);
  assert.equal(searchCalls, 1, 'Simultaneous searches must be deduplicated into 1 API call');
  assert.equal(videosCalls, 1, 'Playability check must run once for batch');
  assert.equal(a.videoId, 'validFull01');
  assert.deepEqual(a.videoIds, ['validFull01']);
  assert.equal(b.videoId, 'validFull01');
  assert.equal(c.videoId, 'validFull01');

  // 2. Trip quota circuit breaker on an uncached track
  forceQuotaError = true;
  const qRes = await getCandidateVideoIds('Uncached Song 1', 'Artist 1');
  assert.equal(qRes.available, false);
  assert.equal(qRes.reason, 'YOUTUBE_QUOTA_EXCEEDED');
  assert.equal(qRes.quotaExceeded, true);
  assert.equal(getYouTubeQuotaStatus().quotaExceeded, true);
  const callsAfterTrip = searchCalls;

  // 3. Subsequent uncached track MUST NOT call exhausted API again (circuit breaker open!)
  const qRes2 = await getCandidateVideoIds('Uncached Song 2', 'Artist 2');
  assert.equal(qRes2.available, false);
  assert.equal(qRes2.reason, 'YOUTUBE_QUOTA_EXCEEDED');
  assert.equal(searchCalls, callsAfterTrip, 'Circuit breaker must block repeated calls to exhausted API');

  // 4. Cached track STILL returns valid video ID even while quota circuit breaker is open!
  const cachedWhileExhausted = await getCandidateVideoIds('Kar Gayi Chull', 'Badshah');
  assert.equal(cachedWhileExhausted.available, true);
  assert.equal(cachedWhileExhausted.cached, true);
  assert.equal(cachedWhileExhausted.videoId, 'validFull01');

  // 5. /api/youtube/config exposes honest quotaExceeded status
  const cfgRes = await fetch(`${baseUrl}/api/youtube/config`);
  const cfgJson = await cfgRes.json();
  assert.equal(cfgJson.quotaExceeded, true);
  assert.ok(cfgJson.retryAfterSeconds > 0);
  assert.equal(scrapeAttempted, false);

  resetYouTubeQuotaCircuit();

  // 6. Lyrics language confirmation ("Let's Nacho" — Devanagari vs Latin)
  const ambig = await getSynchronizedLyrics({ title: "Let's Nacho", artist: 'Nucleya, Benny Dayal, Badshah' });
  assert.equal(ambig.found, false);
  assert.equal(ambig.ambiguityDetected, true);
  assert.ok(Array.isArray(ambig.availableLanguages));
  assert.ok(ambig.availableLanguages.some(l => l.language === 'hindi'));
  assert.ok(ambig.availableLanguages.some(l => l.language === 'english'));

  const pickHindi = await getSynchronizedLyrics({ title: "Let's Nacho", artist: 'Nucleya, Benny Dayal, Badshah', language: 'hindi' });
  assert.equal(pickHindi.found, true);
  assert.equal(pickHindi.detectedScript, 'devanagari');

  const pickEnglish = await getSynchronizedLyrics({ title: "Let's Nacho", artist: 'Nucleya, Benny Dayal, Badshah', language: 'english' });
  assert.equal(pickEnglish.found, true);
  assert.equal(pickEnglish.detectedScript, 'latin');

  // 7. Honest preview labeling, manual YouTube URL player, and mobile indicators in UI
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  const theaterSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/LyricsTheater.jsx'), 'utf8');
  assert.ok(playerSrc.includes('Preview only —'));
  assert.ok(playerSrc.includes('Open full song on YouTube'));
  assert.ok(playerSrc.includes('handlePlayManualYouTubeUrl'));
  assert.ok(playerSrc.includes('Paste YouTube video URL to play full song'));
  assert.ok(playerSrc.includes('Full-length YouTube playback'));
  assert.ok(theaterSrc.includes('onSelectLyricsLanguage'));
  assert.ok(theaterSrc.includes('Language: {selectedLyricsLanguage}'));
});
