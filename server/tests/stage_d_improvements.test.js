const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');

const {
  SONG_DATABASE,
  detectLanguage,
  detectMoodMetadata,
  enrichTracksFast,
  searchLiveMusicCatalog,
  getCachedAudio,
  setCachedAudio,
  audioCache,
  MAX_AUDIO_CACHE_ENTRIES,
  AUDIO_CACHE_TTL_MS,
  AUDIO_CACHE_MISS_TTL_MS,
} = require('../moodService');

const { parseLrc, getSynchronizedLyrics, clearLyricsCache, getCacheStats } = require('../lyricsService');

const ROOT = path.resolve(__dirname, '../..');

test('Stage D #1: Konkani database removes all dead/fake mzstatic artwork URLs', () => {
  const brokenTokens = [
    '11335577-8899-aabb-ccdd-eeff00112233',
    '99887766-5544-3322-1100-aabbccddeeff',
    'aabbccdd-eeff-0011-2233-445566778899',
    'bf258908-4171-aa30-4e38-fc3377759dc6',
    'e5228800-4b51-9689-53e7-1335b3e64f89',
    '27989528-98e9-51f7-e435-0c159d3e5124',
    '01f31f90-136b-6712-ae29-598eb2b947c6',
    '28993357-19aa-7711-236b-4e05b95874c2',
  ];

  const konkani = SONG_DATABASE.konkani || [];
  assert.ok(konkani.length >= 10, 'Konkani song list must remain populated');

  for (const track of konkani) {
    if (track.artworkUrl) {
      for (const token of brokenTokens) {
        assert.ok(
          !track.artworkUrl.includes(token),
          `Track "${track.title}" still references broken URL token ${token}`
        );
      }
    }
  }

  const sopon = konkani.find(t => t.title === 'Sopon');
  assert.ok(sopon?.artworkUrl?.includes('5e19fe9e-e2e8-2451-33bc-2eeccb9f71c7'), 'Verified Sopon artwork should remain');

  const enriched = enrichTracksFast([{ title: 'Yo Moga', artist: "Prajoth D'Sa", artworkUrl: null }], 'konkani');
  assert.equal(enriched.length, 1);
  assert.ok(enriched[0].artworkUrl && enriched[0].artworkUrl.startsWith('https://'), 'Null artwork should receive a clean fallback URL');
});

test('Stage D #2: Catalog search and enrichTracksFast never fabricate streamCount or popularity', async () => {
  const origGet = axios.get;
  axios.get = async () => ({
    data: {
      results: [
        {
          trackName: 'Honest Track',
          artistName: 'Real Artist',
          collectionName: 'Real Album',
          trackTimeMillis: 210000,
          artworkUrl100: 'https://example.com/100x100bb.jpg',
          previewUrl: 'https://example.com/preview.m4a',
          trackViewUrl: 'https://music.apple.com/track/1',
        },
      ],
    },
  });

  try {
    const results = await searchLiveMusicCatalog('honest track', 'IN', 5);
    assert.equal(results.length, 1);
    assert.equal(results[0].streamCount, null);
    assert.equal(results[0].popularity, null);

    const enriched = enrichTracksFast(results, 'english');
    assert.equal(enriched[0].streamCount, null);
    assert.equal(enriched[0].popularity, null);

    const withRealStats = enrichTracksFast([{ title: 'Real', artist: 'A', streamCount: '10M Streams', popularity: 91 }]);
    assert.equal(withRealStats[0].streamCount, '10M Streams');
    assert.equal(withRealStats[0].popularity, 91);
  } finally {
    axios.get = origGet;
  }
});

test('Stage D #3a: detectLanguage and detectMoodMetadata use word-boundary matching', async () => {
  // False-positive traps that failed with raw .includes()
  assert.equal(detectLanguage('goal motivation'), null);
  assert.equal(detectLanguage('goat vibes'), null);
  assert.equal(detectLanguage('popular acoustic'), null);
  assert.equal(detectLanguage('desire midnight'), null);
  assert.equal(detectLanguage('kpop dance'), null);

  // Genuine whole-word matches
  assert.equal(detectLanguage('goa beach party'), 'konkani');
  assert.equal(detectLanguage('Top Kannada melodies'), 'kannada');
  assert.equal(detectLanguage('desi beats'), 'hindi');
  assert.equal(detectLanguage('pop hits'), 'english');

  // Mood traps
  assert.equal(await detectMoodMetadata('train'), null);
  assert.equal(await detectMoodMetadata('carnival'), null);
  assert.equal(await detectMoodMetadata('missing'), null);
  assert.equal(await detectMoodMetadata('arun'), null);

  // Genuine mood matches
  assert.equal((await detectMoodMetadata('rain'))?.detectedMood, 'Rainy Day Vibes');
  assert.equal((await detectMoodMetadata('car'))?.detectedMood, 'Midnight Drive');
  assert.equal((await detectMoodMetadata('miss'))?.detectedMood, 'Heartbreak & Melancholy');
  assert.equal((await detectMoodMetadata('run'))?.detectedMood, 'High-Octane Workout');
});

test('Stage D #3b: parseLrc preserves leading enhanced-LRC text using line timestamp', () => {
  const lrc = '[00:12.00]Hello <00:12.50>world <00:13.00>again';
  const parsed = parseLrc(lrc).filter(l => !l.isInstrumental);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0].words, [
    { time: 12, text: 'Hello' },
    { time: 12.5, text: 'world' },
    { time: 13, text: 'again' },
  ]);
  assert.equal(parsed[0].text, 'Hello world again');
});

test('Stage D #3c: lrclib language-search 5xx error is not cached as a permanent miss', async () => {
  clearLyricsCache();
  const origGet = axios.get;
  axios.get = async (url, config) => {
    const q = config?.params?.q || '';
    if (String(q).toLowerCase().includes('kannada')) {
      const err = new Error('Simulated 503');
      err.response = { status: 503 };
      throw err;
    }
    return { data: [] };
  };

  try {
    const res = await getSynchronizedLyrics({
      title: 'StageDTestSong',
      artist: 'StageDArtist',
      language: 'kannada',
    });
    assert.equal(res.found, false);
    const stats = getCacheStats();
    assert.equal(stats.missCount, 0, 'Network error on language query must prevent caching a miss');
  } finally {
    axios.get = origGet;
    clearLyricsCache();
  }
});

test('Stage D #4: audioCache enforces bounded LRU eviction and shorter miss TTL', () => {
  audioCache.clear();
  assert.ok(MAX_AUDIO_CACHE_ENTRIES === 500);
  assert.ok(AUDIO_CACHE_MISS_TTL_MS < AUDIO_CACHE_TTL_MS);

  const baseNow = 1_000_000;
  setCachedAudio('miss::key', { artworkUrl: null, previewUrl: null }, AUDIO_CACHE_MISS_TTL_MS, baseNow);
  assert.ok(getCachedAudio('miss::key', baseNow + 1000));
  assert.equal(getCachedAudio('miss::key', baseNow + AUDIO_CACHE_MISS_TTL_MS + 1), undefined);

  // Fill to max + refresh oldest entry to verify LRU order
  audioCache.clear();
  for (let i = 0; i < MAX_AUDIO_CACHE_ENTRIES; i++) {
    setCachedAudio(`track::${i}`, { idx: i }, AUDIO_CACHE_TTL_MS, baseNow + i);
  }
  assert.equal(audioCache.size, MAX_AUDIO_CACHE_ENTRIES);
  assert.deepEqual(getCachedAudio('track::0', baseNow + 600), { idx: 0 }); // refresh LRU

  setCachedAudio('track::overflow', { idx: 999 }, AUDIO_CACHE_TTL_MS, baseNow + 700);
  assert.equal(audioCache.size, MAX_AUDIO_CACHE_ENTRIES);
  assert.deepEqual(getCachedAudio('track::0', baseNow + 800), { idx: 0 }, 'Refreshed entry must survive');
  assert.equal(getCachedAudio('track::1', baseNow + 800), undefined, 'Least-recently-used entry must be evicted');
  assert.deepEqual(getCachedAudio('track::overflow', baseNow + 800), { idx: 999 });

  audioCache.clear();
});

test('Stage D #5: Player.jsx gates 80ms interval when hidden, local, or paused', () => {
  const playerSrc = fs.readFileSync(path.join(ROOT, 'client/src/components/Player.jsx'), 'utf8');
  assert.match(
    playerSrc,
    /if\s*\(\s*document\.hidden\s*\|\|\s*isDraggingScrubberRef\.current\s*\|\|\s*mediaSessionOwnerRef\.current\s*===\s*'local'\s*\)\s*return;/
  );
  assert.match(playerSrc, /if\s*\(\s*state\s*!==\s*1\s*&&\s*!pending\s*\)/);
  assert.match(playerSrc, /now\s*-\s*lastIdlePollRef\.current\s*<\s*500/);
});

test('Stage D #6 & #7: App.jsx closes 1280px-1535px chip gap and fixes mobileUrl default', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'client/src/App.jsx'), 'utf8');
  assert.ok(!appSrc.includes('192.168.1.105'), 'Hardcoded private LAN IP must be removed');
  assert.match(appSrc, /window\.location\.origin/);
  assert.match(appSrc, /isLoopbackHost[\s\S]{0,160}fetch\("\/api\/network-info"\)/);
  assert.match(appSrc, /className="flex 2xl:hidden items-center/);
  assert.match(appSrc, /className="hidden 2xl:flex items-center/);
  assert.match(appSrc, /navigator\.clipboard\?\.writeText\(mobileUrl\)\?\.catch/);
});
