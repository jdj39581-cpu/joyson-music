const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const os = require('node:os');
const {
  getCandidateVideoIds,
  getCachedVideoIdsSync,
  invalidateCachedVideoId,
  buildVideoCacheKey,
  getNextPacificMidnightMs,
  getYouTubeQuotaStatus,
  resetYouTubeQuotaCircuit,
  clearVideoCache,
  reloadVideoCacheFromDisk,
  analyzeMoodAndRecommend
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
  assert.ok(playerSrc.includes('aurabeat_yt_video_cache_v1'));
  assert.ok(playerSrc.includes('getLocalCachedVideoIds'));
  assert.ok(playerSrc.includes('saveLocalCachedVideoIds'));
  assert.ok(playerSrc.includes('evictLocalCachedVideoId'));
  assert.ok(playerSrc.includes('local_hit'));
  assert.ok(theaterSrc.includes('onSelectLyricsLanguage'));
  assert.ok(theaterSrc.includes('Language: {selectedLyricsLanguage}'));
  assert.ok(theaterSrc.includes('Lyrics Preview'));
  assert.ok(theaterSrc.includes('Show Lyrics'));
  assert.ok(theaterSrc.includes('openingPreviewLines'));
  assert.ok(theaterSrc.includes('YouTube Full Player'));
  assert.ok(!theaterSrc.includes('duration || 210'));
  assert.ok(!theaterSrc.includes('Spotify Playback'));
});

test('Permanent playback reliability: daily PT quota reset vs 429, persistent disk cache, normalized keys, playlist hydration & invalidation', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  const origYtKey = process.env.YOUTUBE_API_KEY;
  const origCachePath = process.env.YOUTUBE_CACHE_PATH;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurabeat-yt-cache-'));
  const tmpCacheFile = path.join(tmpDir, 'youtube_video_cache.json');
  process.env.YOUTUBE_API_KEY = 'test_yt_persistent_key';
  process.env.YOUTUBE_CACHE_PATH = tmpCacheFile;
  clearVideoCache({ removeDiskFile: true });

  let apiSearchMode = 'ok';
  let searchCalls = 0;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://www.googleapis.com/youtube/v3/search')) {
      searchCalls++;
      if (apiSearchMode === 'rate_limit') {
        const err = new Error('Too Many Requests');
        err.response = {
          status: 429,
          data: { error: { code: 429, message: 'Rate limit exceeded', errors: [{ reason: 'rateLimitExceeded' }] } }
        };
        throw err;
      }
      if (apiSearchMode === 'daily_quota') {
        const err = new Error('Daily quota exceeded');
        err.response = {
          status: 403,
          data: { error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ reason: 'quotaExceeded' }] } }
        };
        throw err;
      }
      return {
        data: {
          items: [
            { id: { videoId: 'goodVideo01' }, snippet: { title: 'Kar Gayi Chull Official Video' } },
            { id: { videoId: 'backupVid02' }, snippet: { title: 'Kar Gayi Chull Audio' } }
          ]
        },
        status: 200, statusText: 'OK', headers: {}, config
      };
    }
    if (url.startsWith('https://www.googleapis.com/youtube/v3/videos')) {
      return {
        data: {
          items: [
            { id: 'goodVideo01', status: { embeddable: true, uploadStatus: 'processed' }, contentDetails: { duration: 'PT3M08S' } },
            { id: 'backupVid02', status: { embeddable: true, uploadStatus: 'processed' }, contentDetails: { duration: 'PT3M09S' } }
          ]
        },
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
    clearVideoCache({ removeDiskFile: true });
    if (origCachePath === undefined) delete process.env.YOUTUBE_CACHE_PATH;
    else process.env.YOUTUBE_CACHE_PATH = origCachePath;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    await new Promise(resolve => server.close(resolve));
  });

  // 1. Pacific Time midnight helper always returns a valid future timestamp within ~25h
  const now = Date.now();
  const nextMidnight = getNextPacificMidnightMs(now);
  assert.ok(nextMidnight > now + 30 * 1000, 'Next PT midnight must be in the future');
  assert.ok(nextMidnight <= now + 26 * 60 * 60 * 1000, 'Next PT midnight must be within 26 hours (DST safe)');

  // 2. Normalized cache key groups artist-list & official-tag variations, separates remixes
  assert.equal(
    buildVideoCacheKey('Kar Gayi Chull (Official Video)', 'Badshah, Neha Kakkar, Fazilpuria'),
    buildVideoCacheKey('Kar Gayi Chull', 'Badshah')
  );
  assert.notEqual(
    buildVideoCacheKey('Kar Gayi Chull', 'Badshah'),
    buildVideoCacheKey('Kar Gayi Chull (Remix)', 'Badshah')
  );

  // 3. Resolve once -> writes persistent JSON cache file
  const first = await getCandidateVideoIds('Kar Gayi Chull', 'Badshah, Neha Kakkar, Fazilpuria');
  assert.equal(first.available, true);
  assert.deepEqual(first.videoIds, ['goodVideo01', 'backupVid02']);
  assert.equal(fs.existsSync(tmpCacheFile), true, 'Persistent cache file must be written');

  // 4. Temporary 429 rateLimitExceeded uses short cooldown (~60s), NOT daily midnight PT
  apiSearchMode = 'rate_limit';
  const rlRes = await getCandidateVideoIds('Rate Limited Track', 'Some Artist');
  assert.equal(rlRes.available, false);
  assert.equal(rlRes.reason, 'YOUTUBE_RATE_LIMITED');
  assert.equal(rlRes.rateLimited, true);
  assert.equal(rlRes.dailyQuotaExceeded, false);
  assert.ok(rlRes.retryAfterSeconds > 0 && rlRes.retryAfterSeconds <= 120, '429 cooldown must be short (~60s)');
  resetYouTubeQuotaCircuit();

  // 5. Daily quotaExceeded stays open until next midnight PT & persists across simulated restart
  apiSearchMode = 'daily_quota';
  const dqRes = await getCandidateVideoIds('Daily Quota Track', 'Another Artist');
  assert.equal(dqRes.available, false);
  assert.equal(dqRes.reason, 'YOUTUBE_QUOTA_EXCEEDED');
  assert.equal(dqRes.dailyQuotaExceeded, true);
  assert.equal(dqRes.rateLimited, false);
  assert.ok(dqRes.resetAt, 'Must include ISO resetAt timestamp');
  const expectedPtDelta = Math.abs(new Date(dqRes.resetAt).getTime() - getNextPacificMidnightMs(Date.now()));
  assert.ok(expectedPtDelta < 5000, 'Daily quota circuit must wait until next midnight PT (not 15m)');

  // Simulate full server restart by clearing memory and reloading from disk
  reloadVideoCacheFromDisk();
  const statusAfterRestart = getYouTubeQuotaStatus();
  assert.equal(statusAfterRestart.dailyQuotaExceeded, true, 'Daily quota circuit must survive restart');
  assert.deepEqual(
    getCachedVideoIdsSync('Kar Gayi Chull', 'Badshah'),
    ['goodVideo01', 'backupVid02'],
    'Cached track-to-video mapping must survive restart and match primary artist variation'
  );

  // 6. Playlist recommendations hydrate cached YouTube IDs directly even while daily quota is open
  const callsBeforePlaylist = searchCalls;
  const hindiMix = await analyzeMoodAndRecommend('hindi');
  const karGayi = hindiMix.tracks.find(tr => tr.title === 'Kar Gayi Chull');
  assert.ok(karGayi, 'Curated Hindi playlist should include Kar Gayi Chull');
  assert.equal(karGayi.youtubeVideoId, 'goodVideo01');
  assert.deepEqual(karGayi.candidateVideoIds, ['goodVideo01', 'backupVid02']);
  assert.equal(searchCalls, callsBeforePlaylist, 'Playlist hydration must make 0 YouTube API calls');

  // 7. POST /api/candidate-videos/invalidate validates ID and rotates/evicts broken video
  const badReq = await fetch(`${baseUrl}/api/candidate-videos/invalidate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Kar Gayi Chull', artist: 'Badshah', videoId: 'not-valid' })
  });
  assert.equal(badReq.status, 400);

  const invRes = await fetch(`${baseUrl}/api/candidate-videos/invalidate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Kar Gayi Chull', artist: 'Badshah', videoId: 'goodVideo01' })
  });
  assert.equal(invRes.status, 200);
  const invJson = await invRes.json();
  assert.equal(invJson.evicted, true);
  assert.deepEqual(invJson.remainingVideoIds, ['backupVid02']);

  // Eviction survives restart too!
  reloadVideoCacheFromDisk();
  assert.deepEqual(getCachedVideoIdsSync('Kar Gayi Chull', 'Badshah'), ['backupVid02']);

  // Invalidating the last remaining candidate deletes the entry cleanly
  const inv2 = invalidateCachedVideoId('Kar Gayi Chull', 'Badshah', 'backupVid02');
  assert.equal(inv2.evicted, true);
  assert.deepEqual(inv2.remainingVideoIds, []);
  assert.deepEqual(getCachedVideoIdsSync('Kar Gayi Chull', 'Badshah'), []);

  // 8. /api/youtube/config exposes dailyQuotaExceeded & resetAt accurately
  const cfgRes = await fetch(`${baseUrl}/api/youtube/config`);
  const cfgJson = await cfgRes.json();
  assert.equal(cfgJson.dailyQuotaExceeded, true);
  assert.equal(cfgJson.rateLimited, false);
  assert.ok(cfgJson.resetAt);

  // 9. Player.jsx rotates candidates, invalidates broken IDs, handles init race & removes fake 3:30 fallback
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(playerSrc.includes('/api/candidate-videos/invalidate'));
  assert.ok(playerSrc.includes('Trying alternate official YouTube video...'));
  assert.ok(playerSrc.includes('pendingYtLoadRef'));
  assert.ok(playerSrc.includes('activePlayRequestIdRef'));
  assert.ok(playerSrc.includes('currentYtPlayReqIdRef'));
  assert.ok(playerSrc.includes('currentAudioPlayReqIdRef'));
  assert.ok(playerSrc.includes('isCurrentAudioEvent'));
  assert.ok(playerSrc.includes('tryLoadUntriedYouTubeCandidate'));
  assert.ok(playerSrc.includes('sync_throw_rotating'));
  assert.ok(playerSrc.includes('onError: (event)'));
  assert.ok(playerSrc.includes('event?.data'));
  assert.ok(playerSrc.includes('Playback Diagnostics'));
  assert.ok(playerSrc.includes('onLoadedMetadata'));
  assert.ok(playerSrc.includes('onDurationChange'));
  assert.ok(playerSrc.includes('activePlaybackEngine === "youtube" && /quota/i.test(playbackStatusMessage)'));
  assert.ok(!playerSrc.includes('{track.duration || "3:30"}'));
  assert.ok(!playerSrc.includes('return 210;'));
  assert.ok(!playerSrc.includes('duration || 210'));

  // 10. /api/candidate-videos returns structured diagnostics (zero secrets!)
  // First verify previously-invalidated IDs are blocked from re-selection and reported honestly
  resetYouTubeQuotaCircuit();
  apiSearchMode = 'ok';
  const rejDiagRes = await fetch(`${baseUrl}/api/candidate-videos?title=${encodeURIComponent("Let's Nacho")}&artist=${encodeURIComponent('Nucleya, Benny Dayal, Badshah')}`);
  const rejDiagJson = await rejDiagRes.json();
  assert.equal(rejDiagRes.status, 200);
  assert.equal(rejDiagJson.candidatesFound, 2);
  assert.equal(rejDiagJson.verifiedCount, 0);
  assert.equal(rejDiagJson.rejectedCount, 2);
  assert.equal(rejDiagJson.cacheStatus, 'miss');
  assert.equal(rejDiagJson.validationResult, 'all_rejected_unembeddable_or_short');

  // Then clear caches/rejections and verify miss -> hit diagnostics cleanly
  clearVideoCache({ removeDiskFile: true });
  const diagRes = await fetch(`${baseUrl}/api/candidate-videos?title=${encodeURIComponent("Let's Nacho")}&artist=${encodeURIComponent('Nucleya, Benny Dayal, Badshah')}`);
  const diagJson = await diagRes.json();
  assert.equal(diagRes.status, 200);
  assert.equal(diagJson.candidatesFound, 2);
  assert.equal(diagJson.verifiedCount, 2);
  assert.equal(diagJson.rejectedCount, 0);
  assert.equal(diagJson.cacheStatus, 'miss');
  assert.equal(diagJson.validationResult, 'verified');
  assert.ok(!JSON.stringify(diagJson).includes('test_yt_persistent_key'), 'Never leak API keys in diagnostics');

  const hitRes = await fetch(`${baseUrl}/api/candidate-videos?title=${encodeURIComponent("Let's Nacho")}&artist=${encodeURIComponent('Nucleya, Benny Dayal, Badshah')}`);
  const hitJson = await hitRes.json();
  assert.equal(hitJson.cacheStatus, 'hit');
  assert.equal(hitJson.validationResult, 'cached_valid');
});
