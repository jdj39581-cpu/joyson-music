const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../..');

async function importEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

function createMemoryEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const res = store.get(key);
      return res ? res.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, res.clone());
    }
  };
}

test('Batch 2A #1: Zero Node-only imports across all new edge modules and handlers', () => {
  const files = [
    'functions/_lib/songs.js',
    'functions/_lib/lyrics.js',
    'functions/_lib/catalog.js',
    'functions/api/search.js',
    'functions/api/playlist.js',
    'functions/api/more-tracks.js',
    'functions/api/track-audio.js',
    'functions/api/lyrics.js'
  ];
  const forbiddenImportRe = /(?:from\s+|require\s*\()\s*['"](?:express|fs|node:fs|os|node:os|axios|dotenv|path|node:path|@google\/generative-ai)['"]/;

  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!forbiddenImportRe.test(src), `${rel} must not import Node-only modules`);
  }
});

test('Batch 2A #2: functions/_lib/songs.js preserves 8 languages and Stage D Konkani artwork fixes', async () => {
  const songs = await importEsm('functions/_lib/songs.js');
  const langs = Object.keys(songs.SONG_DATABASE);
  assert.equal(langs.length, 8);
  assert.ok(langs.includes('konkani') && langs.includes('kannada') && langs.includes('english'));

  const brokenTokens = [
    '11335577-8899-aabb-ccdd-eeff00112233',
    '99887766-5544-3322-1100-aabbccddeeff',
    'aabbccdd-eeff-0011-2233-445566778899',
    'bf258908-4171-aa30-4e38-fc3377759dc6',
    'e5228800-4b51-9689-53e7-1335b3e64f89',
    '27989528-98e9-51f7-e435-0c159d3e5124',
    '01f31f90-136b-6712-ae29-598eb2b947c6',
    '28993357-19aa-7711-236b-4e05b95874c2'
  ];
  for (const track of songs.SONG_DATABASE.konkani) {
    if (track.artworkUrl) {
      for (const tok of brokenTokens) {
        assert.ok(!track.artworkUrl.includes(tok), `Konkani track ${track.title} has broken URL token ${tok}`);
      }
    }
  }
  assert.ok(songs.LANGUAGE_DISCOVERY_QUERIES.konkani.length >= 8);
  assert.ok(songs.POPULAR_PLAYLIST_FALLBACKS.kannada);
});

test('Batch 2A #3: GET/HEAD /api/search validates methods, preserves honest null stats, handles TimeoutError', async () => {
  const search = await importEsm('functions/api/search.js');

  const mna = await search.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/search?q=test', { method: 'POST' })
  });
  assert.equal(mna.status, 405);
  assert.equal(mna.headers.get('allow'), 'GET, HEAD');

  const headRes = await search.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/search?q=test', { method: 'HEAD' })
  });
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');

  const emptyRes = await search.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/search', { method: 'GET' })
  });
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), { results: [] });

  const origFetch = global.fetch;
  global.fetch = async () =>
    new Response(
      JSON.stringify({
        results: [
          {
            trackName: 'Edge Honest Song',
            artistName: 'Edge Artist',
            collectionName: 'Edge Album',
            trackTimeMillis: 195000,
            artworkUrl100: 'https://example.com/100x100bb.jpg',
            previewUrl: 'https://example.com/p.m4a',
            trackViewUrl: 'https://music.apple.com/t/1'
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    const res = await search.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/search?q=EdgeHonest', { method: 'GET' })
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-aurabeat-runtime'), 'cloudflare-pages');
    const data = await res.json();
    assert.equal(data.results.length, 1);
    assert.equal(data.results[0].streamCount, null);
    assert.equal(data.results[0].popularity, null);
    assert.equal(data.results[0].duration, '3:15');
    assert.equal(data.results[0].artworkUrl, 'https://example.com/600x600bb.jpg');

    // TimeoutError handled gracefully without 500 crash
    global.fetch = async () => {
      throw new DOMException('Timed out', 'TimeoutError');
    };
    const timeoutRes = await search.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/search?q=TimeoutUniqueXYZ', { method: 'GET' })
    });
    assert.equal(timeoutRes.status, 200);
    assert.deepEqual(await timeoutRes.json(), { results: [] });
  } finally {
    global.fetch = origFetch;
  }
});
test('Batch 2A #4: POST /api/playlist validates body, isolates languages, uses word boundaries, handles optional Gemini REST', async () => {
  const playlist = await importEsm('functions/api/playlist.js');
  const catalog = await importEsm('functions/_lib/catalog.js');

  const mna = await playlist.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/playlist', { method: 'GET' })
  });
  assert.equal(mna.status, 405);

  const badJson = await playlist.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid'
    })
  });
  assert.equal(badJson.status, 400);

  const missingMood = await playlist.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mood: '   ' })
    })
  });
  assert.equal(missingMood.status, 400);

  // Language isolation check (no outbound fetch needed!)
  const knRes = await playlist.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mood: 'Kannada' })
    }),
    env: {}
  });
  assert.equal(knRes.status, 200);
  assert.equal(knRes.headers.get('x-aurabeat-runtime'), 'cloudflare-pages');
  const knData = await knRes.json();
  assert.equal(knData.mood, 'Kannada');
  assert.ok(knData.vibeTitle.includes('Kannada'));
  assert.ok(knData.tracks.length >= 10);
  assert.ok(knData.spotifyUrl.startsWith('https://open.spotify.com/search/'));

  // Word-boundary checks (Stage D parity)
  assert.equal(catalog.detectLanguage('goal motivation'), null);
  assert.equal(catalog.detectLanguage('popular acoustic'), null);
  assert.equal(catalog.detectLanguage('goa beach'), 'konkani');
  assert.equal(await catalog.detectMoodMetadata('train'), null);
  assert.equal((await catalog.detectMoodMetadata('rain'))?.detectedMood, 'Rainy Day Vibes');

  // Optional Gemini REST call (mocked)
  const calls = [];
  const geminiMeta = await catalog.detectMoodMetadata('late evening rooftop tea vibe', {
    geminiApiKey: 'fake-key-for-test',
    fetchImpl: async (url) => {
      calls.push(String(url));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n{"detectedMood":"Rooftop Sunset","emoji":"🌇","searchQuery":"sunset indie acoustic chill","vibeDescription":"Warm evening acoustics."}\n```'
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
  });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('generativelanguage.googleapis.com'));
  assert.equal(geminiMeta.detectedMood, 'Rooftop Sunset');
  assert.equal(geminiMeta.searchQuery, 'sunset indie acoustic chill');
});

test('Batch 2A #5: POST /api/more-tracks rotates query bank, uses US/GB for English, and reports exhaustion', async () => {
  const moreTracks = await importEsm('functions/api/more-tracks.js');
  const songs = await importEsm('functions/_lib/songs.js');

  const mna = await moreTracks.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/more-tracks', { method: 'GET' })
  });
  assert.equal(mna.status, 405);

  const badRes = await moreTracks.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/more-tracks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    })
  });
  assert.equal(badRes.status, 400);

  const fetchedUrls = [];
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    fetchedUrls.push(String(url));
    return new Response(
      JSON.stringify({
        results: [
          { trackName: 'Brand New Track', artistName: 'New Artist', trackTimeMillis: 200000 },
          { trackName: 'Duplicate Song', artistName: 'Dup Artist', trackTimeMillis: 180000 }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const res = await moreTracks.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/more-tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'English', existingTitles: ['Duplicate Song'], page: 1 })
      })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(fetchedUrls.some(u => u.includes('country=US')));
    assert.ok(fetchedUrls.some(u => u.includes('country=GB')));
    assert.equal(data.nextPage, 2);
    assert.equal(data.hasMore, true);
    assert.equal(data.sourceExhausted, false);
    assert.equal(data.totalQueries, songs.LANGUAGE_DISCOVERY_QUERIES.english.length);
    assert.ok(data.tracks.some(t => t.title === 'Brand New Track'));
    assert.ok(!data.tracks.some(t => t.title === 'Duplicate Song'));
    assert.equal(data.tracks[0].streamCount, null);

    // Exhausted page makes zero outbound calls
    fetchedUrls.length = 0;
    const exhRes = await moreTracks.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/more-tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'English', page: 99 })
      })
    });
    const exhData = await exhRes.json();
    assert.equal(fetchedUrls.length, 0);
    assert.equal(exhData.hasMore, false);
    assert.equal(exhData.sourceExhausted, true);
    assert.deepEqual(exhData.tracks, []);
  } finally {
    global.fetch = origFetch;
  }
});
test('Batch 2A #6: GET/HEAD /api/track-audio validates title and uses caches.default with hit/miss TTLs', async () => {
  const trackAudio = await importEsm('functions/api/track-audio.js');
  const catalog = await importEsm('functions/_lib/catalog.js');

  const mna = await trackAudio.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/track-audio?title=x', { method: 'POST' })
  });
  assert.equal(mna.status, 405);

  const missing = await trackAudio.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/track-audio', { method: 'GET' })
  });
  assert.equal(missing.status, 400);

  const memCache = createMemoryEdgeCache();
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    return new Response(
      JSON.stringify({
        results: [
          {
            trackName: 'CachedSong',
            artistName: 'Artist',
            collectionName: 'Hit Album',
            artworkUrl100: 'https://example.com/100x100bb.jpg',
            previewUrl: 'https://example.com/audio.m4a',
            trackTimeMillis: 240000,
            trackViewUrl: 'https://music.apple.com/a/1'
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const first = await catalog.fetchRealTrackAudio('CachedSong', 'Artist', {
    fetchImpl: mockFetch,
    cacheImpl: memCache,
    cacheOrigin: 'https://joyson-music.pages.dev'
  });
  const second = await catalog.fetchRealTrackAudio('CachedSong', 'Artist', {
    fetchImpl: mockFetch,
    cacheImpl: memCache,
    cacheOrigin: 'https://joyson-music.pages.dev'
  });
  assert.equal(calls, 1, 'Second request must hit Edge Cache');
  assert.equal(first.artworkUrl, 'https://example.com/600x600bb.jpg');
  assert.equal(second.previewUrl, 'https://example.com/audio.m4a');

  const [[cachedKey, cachedHitResp]] = [...memCache.store.entries()];
  assert.ok(cachedKey.startsWith('https://joyson-music.pages.dev/__cache/track-audio?k='));
  assert.ok(!cachedKey.includes('aurabeat-edge-cache.internal'));
  assert.equal(cachedHitResp.headers.get('cache-control'), 'public, max-age=21600');

  // Missing/invalid cacheOrigin safely skips Edge Cache without throwing or inventing synthetic domain
  const skippedCache = createMemoryEdgeCache();
  await catalog.fetchRealTrackAudio('NoOriginSong', 'Artist', {
    fetchImpl: mockFetch,
    cacheImpl: skippedCache,
    cacheOrigin: null
  });
  assert.equal(skippedCache.store.size, 0);

  // Miss uses shorter 5m TTL
  const missCache = createMemoryEdgeCache();
  const miss = await catalog.fetchRealTrackAudio('MissingSong', 'Nobody', {
    fetchImpl: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
    cacheImpl: missCache,
    cacheOrigin: 'https://joyson-music.pages.dev'
  });
  assert.equal(miss.previewUrl, null);
  const missResp = [...missCache.store.values()][0];
  assert.equal(missResp.headers.get('cache-control'), 'public, max-age=300');
});

test('Batch 2A #7: GET/HEAD /api/lyrics preserves LRC offset, leading words, caching, and never caches network errors', async () => {
  const lyricsRoute = await importEsm('functions/api/lyrics.js');
  const lyricsLib = await importEsm('functions/_lib/lyrics.js');

  const mna = await lyricsRoute.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/lyrics?title=x', { method: 'POST' })
  });
  assert.equal(mna.status, 405);

  const missing = await lyricsRoute.onRequest({
    request: new Request('https://joyson-music.pages.dev/api/lyrics', { method: 'GET' })
  });
  assert.equal(missing.status, 400);

  // LRC offset spec + Stage D leading word preservation
  const parsed = lyricsLib.parseLrc('[offset:+500]\n[00:12.00]Hello <00:12.50>world <00:13.00>again');
  const sung = parsed.filter(l => !l.isInstrumental);
  assert.equal(sung.length, 1);
  assert.equal(sung[0].time, 11.5);
  assert.deepEqual(sung[0].words, [
    { time: 11.5, text: 'Hello' },
    { time: 12.0, text: 'world' },
    { time: 12.5, text: 'again' }
  ]);

  // Network/TimeoutError on language query MUST NOT be cached as a miss
  const errCache = createMemoryEdgeCache();
  const resErr = await lyricsLib.getSynchronizedLyrics(
    { title: 'KannadaNetFail', artist: 'Test Artist', language: 'kannada' },
    {
      cacheImpl: errCache,
      cacheOrigin: 'https://joyson-music.pages.dev',
      fetchImpl: async (url) => {
        if (String(url).toLowerCase().includes('kannada')) {
          throw new DOMException('Timed out', 'TimeoutError');
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }
  );
  assert.equal(resErr.found, false);
  assert.equal(errCache.store.size, 0, 'Transient network/TimeoutError must NEVER be cached as miss');

  // Successful synced lookup caches in caches.default under actual request origin and serves hit on 2nd call
  const okCache = createMemoryEdgeCache();
  const sampleSynced = [
    '[00:01.00]Line one here',
    '[00:05.00]Line two here',
    '[00:09.00]Line three here',
    '[00:13.00]Line four here',
    '[00:17.00]Line five here',
    '[00:21.00]Line six here',
    '[00:25.00]Line seven here',
    '[00:29.00]Line eight here'
  ].join('\n');
  let lrclibCalls = 0;
  const mockLrcFetch = async () => {
    lrclibCalls++;
    return new Response(
      JSON.stringify([
        {
          id: 991,
          trackName: 'Cache Me Song',
          artistName: 'Test Singer',
          albumName: 'Real Album',
          duration: 180,
          syncedLyrics: sampleSynced
        }
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const firstLrc = await lyricsLib.getSynchronizedLyrics(
    { title: 'Cache Me Song', artist: 'Test Singer', duration: 180 },
    { fetchImpl: mockLrcFetch, cacheImpl: okCache, cacheOrigin: 'https://joyson-music.pages.dev' }
  );
  assert.equal(firstLrc.found, true);
  assert.equal(firstLrc.synced, true);
  assert.equal(firstLrc.diagnostics.cacheStatus, 'miss');
  assert.equal(okCache.store.size, 1);
  const [[lrcCacheKey]] = [...okCache.store.entries()];
  assert.ok(lrcCacheKey.startsWith('https://joyson-music.pages.dev/__cache/lyrics?k='));
  assert.ok(!lrcCacheKey.includes('aurabeat-edge-cache.internal'));

  const callsAfterFirst = lrclibCalls;
  const secondLrc = await lyricsLib.getSynchronizedLyrics(
    { title: 'Cache Me Song', artist: 'Test Singer', duration: 180 },
    { fetchImpl: mockLrcFetch, cacheImpl: okCache, cacheOrigin: 'https://joyson-music.pages.dev' }
  );
  assert.equal(secondLrc.diagnostics.cacheStatus, 'hit');
  assert.equal(lrclibCalls, callsAfterFirst, 'Second call must hit Edge Cache without network requests');
});

test('Batch 2A #9: Input bounds, no synthetic cache domain, and retry cleanup', async () => {
  const lyricsSrc = fs.readFileSync(path.join(ROOT, 'functions/_lib/lyrics.js'), 'utf8');
  const catalogSrc = fs.readFileSync(path.join(ROOT, 'functions/_lib/catalog.js'), 'utf8');
  assert.ok(!lyricsSrc.includes('aurabeat-edge-cache.internal'));
  assert.ok(!catalogSrc.includes('aurabeat-edge-cache.internal'));
  assert.ok(!lyricsSrc.includes('|| true'), 'Dead || true expression must be removed');

  const search = await importEsm('functions/api/search.js');
  const playlist = await importEsm('functions/api/playlist.js');
  const moreTracks = await importEsm('functions/api/more-tracks.js');
  const trackAudio = await importEsm('functions/api/track-audio.js');
  const lyrics = await importEsm('functions/api/lyrics.js');

  const long201 = 'a'.repeat(201);
  const long41 = 'l'.repeat(41);

  assert.equal((await search.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/search?q=${long201}`) })).status, 400);
  assert.equal((await playlist.onRequest({ request: new Request('https://joyson-music.pages.dev/api/playlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mood: long201 }) }) })).status, 400);
  assert.equal((await moreTracks.onRequest({ request: new Request('https://joyson-music.pages.dev/api/more-tracks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mood: long201 }) }) })).status, 400);
  assert.equal((await moreTracks.onRequest({ request: new Request('https://joyson-music.pages.dev/api/more-tracks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mood: 'Kannada', existingTitles: 'not-an-array' }) }) })).status, 400);
  assert.equal((await moreTracks.onRequest({ request: new Request('https://joyson-music.pages.dev/api/more-tracks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mood: 'Kannada', existingTitles: new Array(501).fill('song') }) }) })).status, 400);
  assert.equal((await trackAudio.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/track-audio?title=${long201}`) })).status, 400);
  assert.equal((await trackAudio.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/track-audio?title=ok&artist=${long201}`) })).status, 400);
  assert.equal((await lyrics.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/lyrics?title=${long201}`) })).status, 400);
  assert.equal((await lyrics.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/lyrics?title=ok&artist=${long201}`) })).status, 400);
  assert.equal((await lyrics.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/lyrics?title=ok&album=${long201}`) })).status, 400);
  assert.equal((await lyrics.onRequest({ request: new Request(`https://joyson-music.pages.dev/api/lyrics?title=ok&language=${long41}`) })).status, 400);

  // Confirm transient fetch failure still retries once (2 total attempts per URL)
  const lyricsLib = await importEsm('functions/_lib/lyrics.js');
  let attempts = 0;
  await lyricsLib.getSynchronizedLyrics(
    { title: 'RetryMe', artist: 'RetryArtist' },
    {
      cacheOrigin: 'https://joyson-music.pages.dev',
      fetchImpl: async () => {
        attempts++;
        throw new Error('ECONNRESET');
      }
    }
  );
  // 3 endpoints (get, search track/artist, search q) x (1 initial + 1 retry) = 6 attempts
  assert.equal(attempts, 6);
});

test('Batch 2A #8: Unmigrated routes still proxy to Render via functions/api/[[path]].js', async () => {
  const proxy = await importEsm('functions/api/[[path]].js');
  const origFetch = global.fetch;
  const proxied = [];
  global.fetch = async (url) => {
    proxied.push(String(url));
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  try {
    for (const p of ['/api/auth/me', '/api/spotify/import', '/api/candidate-videos?title=A&artist=B']) {
      const res = await proxy.onRequest({
        request: new Request(`https://joyson-music.pages.dev${p}`, { method: 'GET' }),
        env: {}
      });
      assert.equal(res.status, 200);
    }
    assert.deepEqual(proxied, [
      'https://joyson-music.onrender.com/api/auth/me',
      'https://joyson-music.onrender.com/api/spotify/import',
      'https://joyson-music.onrender.com/api/candidate-videos?title=A&artist=B'
    ]);
  } finally {
    global.fetch = origFetch;
  }
});

test('Batch 2A #10: iTunes diagnostics, User-Agent, and cache-poisoning protection across all 8 cases', async () => {
  const catalog = await importEsm('functions/_lib/catalog.js');
  const search = await importEsm('functions/api/search.js');
  const moreTracks = await importEsm('functions/api/more-tracks.js');

  const cases = [
    {
      name: 'HTTP 200 with results',
      impl: async (_url, opts) => {
        assert.equal(opts.headers.Accept, 'application/json');
        assert.ok(String(opts.headers['User-Agent'] || '').includes('AuraBeatMusicPlayer'));
        return new Response(
          JSON.stringify({
            results: [
              {
                trackName: 'DiagTrack',
                artistName: 'DiagArtist',
                collectionName: 'Ok Album',
                trackTimeMillis: 180000,
                artworkUrl100: 'https://example.com/100x100bb.jpg',
                previewUrl: 'https://example.com/ok.m4a',
                trackViewUrl: 'https://music.apple.com/ok'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'text/javascript; charset=utf-8' } }
        );
      },
      expectStatus: 200,
      expectResult: 'ok',
      expectCached: true,
      expectCacheControl: 'public, max-age=21600'
    },
    {
      name: 'HTTP 200 empty results (genuine miss)',
      impl: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
      expectStatus: 200,
      expectResult: 'empty',
      expectCached: true,
      expectCacheControl: 'public, max-age=300'
    },
    {
      name: 'HTTP 403 forbidden',
      impl: async () => new Response('<html>Forbidden secret-body-token</html>', { status: 403 }),
      expectStatus: 403,
      expectResult: 'http_403',
      expectCached: false
    },
    {
      name: 'HTTP 429 rate limited',
      impl: async () => new Response('Too Many Requests secret-body-token', { status: 429 }),
      expectStatus: 429,
      expectResult: 'http_429',
      expectCached: false
    },
    {
      name: 'HTTP 503 server error',
      impl: async () => new Response('Upstream error secret-body-token', { status: 503 }),
      expectStatus: 503,
      expectResult: 'http_5xx',
      expectCached: false
    },
    {
      name: 'Timeout error',
      impl: async () => {
        throw new DOMException('Timed out', 'TimeoutError');
      },
      expectStatus: null,
      expectResult: 'timeout',
      expectCached: false
    },
    {
      name: 'Network error',
      impl: async () => {
        throw new TypeError('fetch failed secret-body-token');
      },
      expectStatus: null,
      expectResult: 'network',
      expectCached: false
    },
    {
      name: 'Invalid JSON payload',
      impl: async () => new Response('<html>not json secret-body-token</html>', { status: 200 }),
      expectStatus: 200,
      expectResult: 'parse',
      expectCached: false
    }
  ];

  for (const tc of cases) {
    const cache = createMemoryEdgeCache();
    let diag = null;
    await catalog.fetchRealTrackAudio('DiagTrack', 'DiagArtist', {
      fetchImpl: tc.impl,
      cacheImpl: cache,
      cacheOrigin: 'https://joyson-music.pages.dev',
      onDiagnostic: d => { diag = d; }
    });

    assert.equal(diag.upstreamStatus, tc.expectStatus, `${tc.name}: upstreamStatus mismatch`);
    assert.equal(diag.errorCategory, tc.expectResult, `${tc.name}: errorCategory mismatch`);
    assert.equal(typeof diag.elapsedMs, 'number', `${tc.name}: elapsedMs must be numeric`);
    assert.equal(cache.store.size > 0, tc.expectCached, `${tc.name}: cache decision mismatch`);
    if (tc.expectCacheControl) {
      const stored = [...cache.store.values()][0];
      assert.equal(stored.headers.get('cache-control'), tc.expectCacheControl, `${tc.name}: TTL mismatch`);
    }

    const hdrs = catalog.buildItunesDiagnosticHeaders(diag);
    const joined = Object.values(hdrs).join(' ');
    assert.ok(!joined.includes('secret-body-token'), `${tc.name}: raw body leaked into headers`);
    assert.ok(!joined.includes('http://') && !joined.includes('https://'), `${tc.name}: URL leaked into headers`);
    assert.equal(hdrs['X-AuraBeat-Upstream'], 'itunes');
  }

  // Verify route-level diagnostic headers on /api/search and /api/more-tracks
  const origFetch = global.fetch;
  global.fetch = async () => new Response('Forbidden', { status: 403 });
  try {
    const searchRes = await search.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/search?q=NonExistentZZZ')
    });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.headers.get('x-aurabeat-upstream'), 'itunes');
    assert.equal(searchRes.headers.get('x-aurabeat-upstream-status'), '403');
    assert.equal(searchRes.headers.get('x-aurabeat-upstream-result'), 'http_403');
    assert.ok(searchRes.headers.get('x-aurabeat-upstream-ms') !== null);

    const moreRes = await moreTracks.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/more-tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'English', page: 1 })
      })
    });
    assert.equal(moreRes.status, 200);
    assert.equal(moreRes.headers.get('x-aurabeat-upstream'), 'itunes');
    assert.equal(moreRes.headers.get('x-aurabeat-upstream-status'), '403');
    assert.equal(moreRes.headers.get('x-aurabeat-upstream-result'), 'http_403');
  } finally {
    global.fetch = origFetch;
  }
});

test('Batch 2A #11: Server track-audio fallback enforces strict matching & live-album precision', async () => {
  const catalog = await importEsm('functions/_lib/catalog.js');
  const cache = createMemoryEdgeCache();

  const audio = await catalog.fetchRealTrackAudio('Fix You', 'Coldplay', {
    cacheImpl: cache,
    cacheOrigin: 'https://joyson-music.pages.dev',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Fix You', artistName: 'Cover Band', collectionName: 'Tribute', previewUrl: 'https://wrong/cov.m4a', artworkUrl100: 'https://wrong/100x100bb.jpg' },
            { trackName: 'Fix You (Acoustic)', artistName: 'Coldplay', collectionName: 'Sessions', previewUrl: 'https://wrong/ac.m4a', artworkUrl100: 'https://wrong/100x100bb.jpg' },
            { trackName: 'Fix You', artistName: 'Coldplay', collectionName: 'Live 2012', previewUrl: 'https://wrong/live.m4a', artworkUrl100: 'https://wrong/100x100bb.jpg' },
            { trackName: 'Fix You', artistName: 'Coldplay', collectionName: 'Live Your Life', previewUrl: 'https://good/orig.m4a', artworkUrl100: 'https://good/100x100bb.jpg', trackTimeMillis: 295000 }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  });

  assert.equal(audio.previewUrl, 'https://good/orig.m4a');
  assert.equal(audio.artworkUrl, 'https://good/600x600bb.jpg');
  assert.equal(audio.album, 'Live Your Life');

  // Unrelated artist only -> returns honest null fields (never wrong artist preview!)
  const none = await catalog.fetchRealTrackAudio('Sanam Re', 'Mithoon', {
    cacheImpl: createMemoryEdgeCache(),
    cacheOrigin: 'https://joyson-music.pages.dev',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Sanam Re', artistName: 'Totally Wrong Artist', previewUrl: 'https://wrong/p.m4a', artworkUrl100: 'https://wrong/100x100bb.jpg' }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  });
  assert.equal(none.previewUrl, null);
  assert.equal(none.artworkUrl, null);
});

test('Batch 2C #3: POST /api/playlist tags generic_fallback + diagnostic headers on 429, catalog on 200, curated_language for languages', async () => {
  const playlist = await importEsm('functions/api/playlist.js');
  const origFetch = global.fetch;

  try {
    // 1. Curated language -> curated_language, usedFallback: false
    const knRes = await playlist.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'Kannada' })
      }),
      env: {}
    });
    assert.equal(knRes.status, 200);
    const knData = await knRes.json();
    assert.equal(knData.tracksSource, 'curated_language');
    assert.equal(knData.usedFallback, false);

    // 2. Custom mood "rainy evening" when upstream iTunes returns HTTP 429 -> generic_fallback + diagnostic headers
    global.fetch = async () => new Response('Too Many Requests', { status: 429 });
    const fallbackRes = await playlist.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'rainy evening' })
      }),
      env: {}
    });
    assert.equal(fallbackRes.status, 200);
    assert.equal(fallbackRes.headers.get('x-aurabeat-upstream'), 'itunes');
    assert.equal(fallbackRes.headers.get('x-aurabeat-upstream-status'), '429');
    assert.equal(fallbackRes.headers.get('x-aurabeat-upstream-result'), 'http_429');
    const fbData = await fallbackRes.json();
    assert.equal(fbData.usedFallback, true);
    assert.equal(fbData.tracksSource, 'generic_fallback');
    assert.ok(typeof fbData.searchQuery === 'string' && fbData.searchQuery.trim().length > 0);
    assert.ok(Array.isArray(fbData.tracks) && fbData.tracks.length > 0);

    // 3. Normal custom mood when upstream iTunes returns HTTP 200 with results -> catalog, usedFallback: false
    global.fetch = async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              trackName: 'Monsoon Melody',
              artistName: 'Rain Artist',
              collectionName: 'Rainy Nights',
              trackTimeMillis: 210000,
              artworkUrl100: 'https://example.com/rain/100x100bb.jpg',
              previewUrl: 'https://example.com/rain.m4a',
              trackViewUrl: 'https://music.apple.com/rain/1'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const okRes = await playlist.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'rainy evening' })
      }),
      env: {}
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-aurabeat-upstream-status'), '200');
    assert.equal(okRes.headers.get('x-aurabeat-upstream-result'), 'ok');
    const okData = await okRes.json();
    assert.equal(okData.usedFallback, false);
    assert.equal(okData.tracksSource, 'catalog');
    assert.ok(okData.tracks.some(t => t.title === 'Monsoon Melody'));

    // 4. Phase 3A: Worldwide playlist ("Blinding Lights") with 1 local match + upstream HTTP 429 -> partial_local_fallback
    global.fetch = async () => new Response('Too Many Requests', { status: 429 });
    const partialRes = await playlist.onRequest({
      request: new Request('https://joyson-music.pages.dev/api/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'Blinding Lights' })
      }),
      env: {}
    });
    assert.equal(partialRes.status, 200);
    assert.equal(partialRes.headers.get('x-aurabeat-upstream-status'), '429');
    const partialData = await partialRes.json();
    assert.equal(partialData.usedFallback, true);
    assert.equal(partialData.tracksSource, 'partial_local_fallback');
    assert.ok(partialData.tracks.some(t => t.title === 'Blinding Lights' && /weeknd/i.test(t.artist)));
  } finally {
    global.fetch = origFetch;
  }
});

test('Phase 3B/3C: Local mood-keyword expansion works without Gemini and server deduplicateTracks preserves different artists', async () => {
  const catalog = await importEsm('functions/_lib/catalog.js');

  const cases = [
    ['rainy evening', 'Rainy Day Vibes', 'acoustic'],
    ['heartbreak', 'Heartbreak & Melancholy', 'breakup'],
    ['peaceful night', 'Chill & Deep Focus', 'calm'],
    ['romantic mood', 'Pure Romance', 'romantic'],
    ['energetic workout', 'High-Octane Workout', 'workout'],
    ['sad mood', 'Heartbreak & Melancholy', 'sad']
  ];
  for (const [phrase, expectedMood, expectedKeyword] of cases) {
    const meta = await catalog.detectMoodMetadata(phrase, { geminiApiKey: null });
    assert.ok(meta, `Expected mood match for "${phrase}"`);
    assert.equal(meta.detectedMood, expectedMood, `Wrong mood category for "${phrase}"`);
    assert.ok(meta.searchQuery.toLowerCase().includes(expectedKeyword), `Expected expanded query for "${phrase}", got "${meta.searchQuery}"`);
    assert.notEqual(meta.searchQuery.toLowerCase(), phrase, `Should expand "${phrase}" instead of echoing literal input`);
  }

  // Non-mood false-positive traps stay null
  for (const trap of ['train', 'carnival', 'missing', 'arun']) {
    assert.equal(await catalog.detectMoodMetadata(trap, { geminiApiKey: null }), null);
  }

  // Artist+version-aware server deduplicateTracks preserves Loi & The Weeknd, Adele & Lionel Richie, collapses same-artist dup
  const deduped = catalog.deduplicateTracks([
    { title: 'Blinding Lights', artist: 'Loi', previewUrl: 'https://a/loi.m4a' },
    { title: 'Blinding Lights', artist: 'The Weeknd', previewUrl: null },
    { title: 'Blinding Lights', artist: 'The Weeknd', previewUrl: 'https://a/weeknd.m4a' },
    { title: 'Hello', artist: 'Adele', previewUrl: 'https://a/adele.m4a' },
    { title: 'Hello', artist: 'Lionel Richie', previewUrl: 'https://a/lionel.m4a' }
  ]);
  assert.equal(deduped.length, 4);
  assert.equal(deduped.find(t => t.artist === 'The Weeknd')?.previewUrl, 'https://a/weeknd.m4a');
  assert.ok(deduped.some(t => t.artist === 'Loi'));
  assert.ok(deduped.some(t => t.artist === 'Adele'));
  assert.ok(deduped.some(t => t.artist === 'Lionel Richie'));
});
