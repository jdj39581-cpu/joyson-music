const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../..');

async function loadClient() {
  return import(pathToFileURL(path.join(ROOT, 'client/src/utils/itunesClient.js')).href);
}

test('Batch 2B #1: Uses official endpoint with credentials: omit and no API keys/secrets', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  const seen = [];
  const mockFetch = async (url, opts) => {
    seen.push({ url: String(url), opts });
    return new Response(
      JSON.stringify({
        results: [
          {
            trackName: 'Sanam Re',
            artistName: 'Mithoon & Arijit Singh',
            collectionName: 'Sanam Re OST',
            trackTimeMillis: 308599,
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg',
            previewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
            trackViewUrl: 'https://music.apple.com/in/album/1'
          }
        ]
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'max-age=86400'
        }
      }
    );
  };

  const out = await itunes.searchItunesWithFallback('Sanam Re', { fetchImpl: mockFetch });
  assert.equal(out.source, 'browser_itunes');
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].artworkUrl, 'https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg');
  assert.equal(out.results[0].previewUrl, 'https://audio-ssl.itunes.apple.com/preview.m4a');
  assert.equal(out.results[0].streamCount, null);
  assert.equal(out.results[0].popularity, null);
  assert.equal(out.results[0].duration, '5:08');

  for (const call of seen) {
    assert.ok(call.url.startsWith('https://itunes.apple.com/search?'));
    assert.equal(call.opts.credentials, 'omit');
    assert.equal(call.opts.method, 'GET');
    assert.equal(call.opts.headers, undefined, 'No custom headers so CORS preflight is avoided');
  }
});

test('Batch 2B #2: In-memory deduplication & Cache-Control caching prevent duplicate requests', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls++;
    await new Promise(r => setTimeout(r, 25));
    return new Response(
      JSON.stringify({
        results: [{ trackName: 'Dedup Song', artistName: 'Artist', trackTimeMillis: 180000 }]
      }),
      { status: 200, headers: { 'Cache-Control': 'max-age=86400' } }
    );
  };

  const url = itunes.buildItunesSearchUrl('Dedup Song', { country: 'IN', limit: 2 });
  const [a, b] = await Promise.all([
    itunes.fetchItunesJson(url, { fetchImpl: mockFetch }),
    itunes.fetchItunesJson(url, { fetchImpl: mockFetch })
  ]);
  assert.equal(fetchCalls, 1, 'Simultaneous identical requests must deduplicate');
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);

  const c = await itunes.fetchItunesJson(url, { fetchImpl: mockFetch });
  assert.equal(fetchCalls, 1, 'Cached response must avoid network call');
  assert.equal(c.fromCache, true);
});

test('Batch 2B #3: HTTP 429, 403, 503, timeout, network, and invalid JSON are never cached & fall back to server', async () => {
  const itunes = await loadClient();

  const failureCases = [
    { name: '429', impl: async () => new Response('rate limit', { status: 429 }), category: 'http_429' },
    { name: '403', impl: async () => new Response('forbidden', { status: 403 }), category: 'http_403' },
    { name: '503', impl: async () => new Response('error', { status: 503 }), category: 'http_5xx' },
    { name: 'timeout', impl: async () => { throw new DOMException('timeout', 'TimeoutError'); }, category: 'timeout' },
    { name: 'network', impl: async () => { throw new TypeError('Failed to fetch'); }, category: 'network' },
    { name: 'invalid JSON', impl: async () => new Response('<html>oops</html>', { status: 200 }), category: 'parse' }
  ];

  for (const fc of failureCases) {
    itunes.clearItunesClientCache();
    let count = 0;
    const url = itunes.buildItunesSearchUrl(`Fail-${fc.name}`, { country: 'IN', limit: 2 });
    const countingFetch = async (u, o) => { count++; return fc.impl(u, o); };

    const first = await itunes.fetchItunesJson(url, { fetchImpl: countingFetch });
    const second = await itunes.fetchItunesJson(url, { fetchImpl: countingFetch });
    assert.equal(first.ok, false, `${fc.name}: ok must be false`);
    assert.equal(first.errorCategory, fc.category, `${fc.name}: wrong category`);
    assert.equal(count, 2, `${fc.name}: failures must NEVER be cached`);
    assert.equal(second.fromCache, false);
  }

  // Graceful fallback to /api/search when browser-direct iTunes hits 429
  itunes.clearItunesClientCache();
  let calledServer = false;
  const searchOut = await itunes.searchItunesWithFallback('FallbackSong', {
    fetchImpl: async (url) => {
      if (String(url).startsWith('https://itunes.apple.com/')) {
        return new Response('Too Many Requests', { status: 429 });
      }
      if (String(url).startsWith('/api/search?')) {
        calledServer = true;
        return new Response(JSON.stringify({ results: [{ title: 'Server Fallback Track', artist: 'A' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      throw new Error('Unexpected URL: ' + url);
    }
  });
  assert.equal(calledServer, true);
  assert.equal(searchOut.source, 'server_fallback');
  assert.equal(searchOut.results[0].title, 'Server Fallback Track');
});

test('Batch 2B #4: Audio/artwork resolution prefers previewUrl & falls back to /api/track-audio on 429', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  const audio = await itunes.resolveTrackAudioWithFallback('PreviewTest', 'Singer', {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'PreviewTest', artistName: 'Singer', artworkUrl100: 'https://x/100x100bb.jpg', previewUrl: null },
            { trackName: 'PreviewTest', artistName: 'Singer', artworkUrl100: 'https://y/100x100bb.jpg', previewUrl: 'https://audio/p.m4a', trackTimeMillis: 210000 }
          ]
        }),
        { status: 200 }
      )
  });
  assert.equal(audio.previewUrl, 'https://audio/p.m4a');
  assert.equal(audio.artworkUrl, 'https://y/600x600bb.jpg');
  assert.equal(audio.duration, '3:30');

  itunes.clearItunesClientCache();
  let hitFallback = false;
  const fb = await itunes.resolveTrackAudioWithFallback('ServerAudio', 'Singer', {
    fetchImpl: async (url) => {
      if (String(url).startsWith('https://itunes.apple.com/')) {
        return new Response('rate limit', { status: 429 });
      }
      if (String(url).startsWith('/api/track-audio?')) {
        hitFallback = true;
        return new Response(
          JSON.stringify({ realTitle: 'ServerAudio', artworkUrl: 'https://srv/cover.jpg', previewUrl: 'https://srv/p.m4a' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('Unexpected URL: ' + url);
    }
  });
  assert.equal(hitFallback, true);
  assert.equal(fb.previewUrl, 'https://srv/p.m4a');
});

test('Batch 2B #5: fetchMoreTracksWithFallback uses US/GB for English, deduplicates Unicode, and handles exhaustion', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  const seenUrls = [];
  const res = await itunes.fetchMoreTracksWithFallback('English', ['Existing Track'], 1, {
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      return new Response(
        JSON.stringify({
          results: [
            { trackName: 'Existing Track', artistName: 'A', trackTimeMillis: 180000 },
            { trackName: 'New Global Hit', artistName: 'B', trackTimeMillis: 200000 }
          ]
        }),
        { status: 200 }
      );
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'browser_itunes');
  assert.ok(seenUrls.some(u => u.includes('country=US')));
  assert.ok(seenUrls.some(u => u.includes('country=GB')));
  assert.equal(res.data.tracks.length, 1);
  assert.equal(res.data.tracks[0].title, 'New Global Hit');
  assert.equal(res.data.nextPage, 2);
  assert.equal(res.data.hasMore, true);

  // Exhausted page makes zero calls
  seenUrls.length = 0;
  const exh = await itunes.fetchMoreTracksWithFallback('English', [], 99, {
    fetchImpl: async (u) => { seenUrls.push(String(u)); return new Response('{}'); }
  });
  assert.equal(seenUrls.length, 0);
  assert.equal(exh.data.hasMore, false);
  assert.equal(exh.data.sourceExhausted, true);

  // Curated languages untouched by enrichCustomMoodIfEmpty
  const curated = { mood: 'Kannada', tracks: [] };
  assert.equal(await itunes.enrichCustomMoodIfEmpty('Kannada', curated), curated);
});

test('Batch 2B #6: Strict track matching prevents wrong-song previews & artwork', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  // 1. Exact title & artist match (keeps original studio version with "(From ...)")
  const studio = itunes.selectStrictItunesAudioMatch(
    [
      { trackName: 'Sanam Re (Remix)', artistName: 'Mithoon', collectionName: 'Remixes', previewUrl: 'https://audio/remix.m4a', artworkUrl100: 'https://img/remix/100x100bb.jpg' },
      { trackName: 'Sanam Re (From "Sanam Re")', artistName: 'Mithoon & Arijit Singh', collectionName: 'Sanam Re OST', previewUrl: 'https://audio/orig.m4a', artworkUrl100: 'https://img/orig/100x100bb.jpg' }
    ],
    'Sanam Re',
    'Mithoon'
  );
  assert.equal(studio?.previewUrl, 'https://audio/orig.m4a');

  // 2. Different artist with identical title -> rejected
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Sanam Re', artistName: 'Completely Different Singer', previewUrl: 'https://audio/wrong.m4a' }],
      'Sanam Re',
      'Mithoon'
    ),
    null
  );

  // 3. Unrequested remix rejected
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Kesariya (Remix)', artistName: 'Arijit Singh', collectionName: 'Club Mix', previewUrl: 'https://audio/r.m4a' }],
      'Kesariya',
      'Arijit Singh'
    ),
    null
  );

  // 4. Unrequested live version rejected (in title OR album)
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Fix You', artistName: 'Coldplay', collectionName: 'Live 2012', previewUrl: 'https://audio/live.m4a' }],
      'Fix You',
      'Coldplay'
    ),
    null
  );

  // 5. Cover rejected
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Shape of You (Cover)', artistName: 'Ed Sheeran', previewUrl: 'https://audio/cov.m4a' }],
      'Shape of You',
      'Ed Sheeran'
    ),
    null
  );

  // 6. Karaoke / instrumental rejected
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Tum Hi Ho (Karaoke)', artistName: 'Arijit Singh', previewUrl: 'https://audio/k.m4a' }],
      'Tum Hi Ho',
      'Arijit Singh'
    ),
    null
  );
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Tum Hi Ho', artistName: 'Arijit Singh', collectionName: 'Instrumental Hits', previewUrl: 'https://audio/inst.m4a' }],
      'Tum Hi Ho',
      'Arijit Singh'
    ),
    null
  );

  // 7. Explicitly requested remix accepted (and original excluded)
  const reqRemix = itunes.selectStrictItunesAudioMatch(
    [
      { trackName: 'Kesariya', artistName: 'Arijit Singh', collectionName: 'Brahmastra', previewUrl: 'https://audio/orig.m4a' },
      { trackName: 'Kesariya (Remix)', artistName: 'Arijit Singh', collectionName: 'Brahmastra Remixes', previewUrl: 'https://audio/remix.m4a' }
    ],
    'Kesariya (Remix)',
    'Arijit Singh'
  );
  assert.equal(reqRemix?.previewUrl, 'https://audio/remix.m4a');

  // 8. Ambiguous result (multiple distinct artists, no artist requested) -> rejected instead of guessing
  assert.equal(
    itunes.selectStrictItunesAudioMatch(
      [
        { trackName: 'Home', artistName: 'Artist One', previewUrl: 'https://audio/1.m4a' },
        { trackName: 'Home', artistName: 'Artist Two', previewUrl: 'https://audio/2.m4a' }
      ],
      'Home',
      ''
    ),
    null
  );

  // 9. Correct artwork and preview stay associated through resolveTrackAudioWithFallback (and wrong match does NOT hit server fallback)
  let hitServer = false;
  const resolved = await itunes.resolveTrackAudioWithFallback('Believer', 'Imagine Dragons', {
    fetchImpl: async (url) => {
      if (String(url).startsWith('/api/track-audio')) {
        hitServer = true;
        return new Response('{}', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          results: [
            { trackName: 'Believer', artistName: 'Cover Band', artworkUrl100: 'https://wrong/100x100bb.jpg', previewUrl: 'https://wrong/p.m4a' },
            { trackName: 'Believer (Remix)', artistName: 'Imagine Dragons', artworkUrl100: 'https://remix/100x100bb.jpg', previewUrl: 'https://remix/p.m4a' },
            { trackName: 'Believer', artistName: 'Imagine Dragons', collectionName: 'Evolve', artworkUrl100: 'https://real/100x100bb.jpg', previewUrl: 'https://real/p.m4a', trackTimeMillis: 204000 }
          ]
        }),
        { status: 200 }
      );
    }
  });
  assert.equal(hitServer, false);
  assert.equal(resolved.previewUrl, 'https://real/p.m4a');
  assert.equal(resolved.artworkUrl, 'https://real/600x600bb.jpg');
  assert.equal(resolved.album, 'Evolve');
});

test('Batch 2B #7: Version-tag parity (acoustic, unplugged, slowed, reverb, sped-up, lo-fi) and live-album precision', async () => {
  const itunes = await loadClient();

  const rejectedAltCuts = [
    ['Kesariya (Acoustic)', 'Arijit Singh', ''],
    ['Tum Hi Ho (Unplugged)', 'Arijit Singh', ''],
    ['Kesariya (Slowed + Reverb)', 'Arijit Singh', ''],
    ['Kesariya (Slowed)', 'Arijit Singh', ''],
    ['Kesariya (Reverb)', 'Arijit Singh', ''],
    ['Kesariya (Sped Up)', 'Arijit Singh', ''],
    ['Kesariya (Sped-Up)', 'Arijit Singh', ''],
    ['Kesariya (Lo-Fi)', 'Arijit Singh', ''],
    ['Kesariya (Lofi Mix)', 'Arijit Singh', '']
  ];
  for (const [candTitle, candArtist, candAlbum] of rejectedAltCuts) {
    const reqTitle = candTitle.replace(/\s*\(.*?\)\s*/g, '').trim();
    assert.equal(
      itunes.selectStrictItunesAudioMatch(
        [{ trackName: candTitle, artistName: candArtist, collectionName: candAlbum, previewUrl: 'https://a/x.m4a' }],
        reqTitle,
        candArtist
      ),
      null,
      `Must reject unrequested alternate cut: ${candTitle}`
    );
  }

  // Explicitly requested alternate cuts accepted
  assert.ok(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Tum Hi Ho (Unplugged)', artistName: 'Arijit Singh', previewUrl: 'https://a/u.m4a' }],
      'Tum Hi Ho (Unplugged)',
      'Arijit Singh'
    )
  );
  assert.ok(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Kesariya (Lo-Fi)', artistName: 'Arijit Singh', previewUrl: 'https://a/l.m4a' }],
      'Kesariya (Lo-Fi)',
      'Arijit Singh'
    )
  );
  assert.ok(
    itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Kesariya (Sped-Up)', artistName: 'Arijit Singh', previewUrl: 'https://a/s.m4a' }],
      'Kesariya (Sped Up)',
      'Arijit Singh'
    )
  );

  // Ordinary album names containing "Live" MUST NOT be falsely rejected
  for (const album of ['Live Your Life', 'Live Forever', 'To Live and Die']) {
    const ok = itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Morning Sun', artistName: 'Pop Artist', collectionName: album, previewUrl: 'https://a/m.m4a' }],
      'Morning Sun',
      'Pop Artist'
    );
    assert.ok(ok, `Ordinary album "${album}" must NOT be falsely rejected as a live recording`);
  }

  // Genuine live-album descriptors MUST be rejected
  for (const album of ['Live 2012', 'Live at Wembley', 'In Concert', 'World Tour (Live)', 'Greatest Hits Live']) {
    const bad = itunes.selectStrictItunesAudioMatch(
      [{ trackName: 'Fix You', artistName: 'Coldplay', collectionName: album, previewUrl: 'https://a/l.m4a' }],
      'Fix You',
      'Coldplay'
    );
    assert.equal(bad, null, `Genuine live album "${album}" MUST be rejected for studio request`);
  }
});

test('Batch 2C #1: searchItunesWithFallback performs version-aware deduplication and studio/explicit ordering', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  // Ordinary search: Remix returned first, studio without preview second, studio with preview third, plus Live and Acoustic
  const ordinaryOut = await itunes.searchItunesWithFallback('Blinding Lights', {
    limit: 10,
    fetchImpl: async (url) => {
      if (String(url).includes('country=US')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                trackName: 'Blinding Lights',
                artistName: 'The Weeknd',
                collectionName: 'After Hours',
                trackTimeMillis: 200000,
                artworkUrl100: 'https://img/studio/100x100bb.jpg',
                previewUrl: 'https://audio/studio.m4a'
              },
              {
                trackName: 'Blinding Lights (Acoustic)',
                artistName: 'The Weeknd',
                collectionName: 'Sessions',
                trackTimeMillis: 195000,
                previewUrl: 'https://audio/acoustic.m4a'
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              trackName: 'Blinding Lights (Remix)',
              artistName: 'The Weeknd & Rosalía',
              collectionName: 'Remixes',
              trackTimeMillis: 210000,
              previewUrl: 'https://audio/remix.m4a'
            },
            {
              trackName: 'Blinding Lights',
              artistName: 'The Weeknd',
              collectionName: 'After Hours (No Preview)',
              trackTimeMillis: 200000,
              previewUrl: null
            },
            {
              trackName: 'Blinding Lights (Live)',
              artistName: 'The Weeknd',
              collectionName: 'Live at SoFi',
              trackTimeMillis: 215000,
              previewUrl: 'https://audio/live.m4a'
            }
          ]
        }),
        { status: 200 }
      );
    }
  });

  assert.equal(ordinaryOut.source, 'browser_itunes');
  assert.equal(ordinaryOut.results.length, 4, 'Studio duplicate collapses while remix/live/acoustic stay distinct');
  assert.equal(ordinaryOut.results[0].title, 'Blinding Lights', 'Original studio cut must rank first on ordinary search');
  assert.equal(ordinaryOut.results[0].previewUrl, 'https://audio/studio.m4a', 'Same-version dedup must keep release with previewUrl');
  const ordinaryTitles = ordinaryOut.results.map(t => t.title);
  assert.ok(ordinaryTitles.includes('Blinding Lights (Remix)'), 'Remix must remain available');
  assert.ok(ordinaryTitles.includes('Blinding Lights (Live)'), 'Live cut must remain available');
  assert.ok(ordinaryTitles.includes('Blinding Lights (Acoustic)'), 'Acoustic cut must remain available');

  // Explicit remix search: Remix ranks first while studio stays preserved
  itunes.clearItunesClientCache();
  const remixOut = await itunes.searchItunesWithFallback('Blinding Lights remix', {
    limit: 10,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              trackName: 'Blinding Lights',
              artistName: 'The Weeknd',
              collectionName: 'After Hours',
              trackTimeMillis: 200000,
              previewUrl: 'https://audio/studio.m4a'
            },
            {
              trackName: 'Blinding Lights (Remix)',
              artistName: 'The Weeknd & Rosalía',
              collectionName: 'Remixes',
              trackTimeMillis: 210000,
              previewUrl: 'https://audio/remix.m4a'
            },
            {
              trackName: 'Blinding Lights (Live)',
              artistName: 'The Weeknd',
              collectionName: 'Live at SoFi',
              trackTimeMillis: 215000,
              previewUrl: 'https://audio/live.m4a'
            }
          ]
        }),
        { status: 200 }
      )
  });

  assert.equal(remixOut.source, 'browser_itunes');
  assert.equal(remixOut.results[0].title, 'Blinding Lights (Remix)', 'Explicit remix request must rank remix first');
  assert.ok(remixOut.results.some(t => t.title === 'Blinding Lights'), 'Studio cut must still be preserved');
  assert.ok(remixOut.results.some(t => t.title === 'Blinding Lights (Live)'), 'Live cut must stay distinct');
});

test('Batch 2C #2: enrichCustomMoodIfEmpty replaces generic fallback, handles empty, preserves normal, and degrades gracefully', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  const genericFallbackPayload = {
    mood: 'rainy evening',
    searchQuery: 'rainy monsoon romantic acoustic songs',
    tracksSource: 'generic_fallback',
    usedFallback: true,
    tracks: [{ title: 'Kala Chashma', artist: 'Badshah' }]
  };

  // 1. Generic fallback after server 429 -> enriched by browser-direct iTunes using searchQuery
  const seenUrls = [];
  const enriched = await itunes.enrichCustomMoodIfEmpty('rainy evening', genericFallbackPayload, {
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      return new Response(
        JSON.stringify({
          results: [
            {
              trackName: 'Baarish (Remix)',
              artistName: 'Ash King',
              trackTimeMillis: 220000,
              previewUrl: 'https://audio/baarish-remix.m4a'
            },
            {
              trackName: 'Baarish',
              artistName: 'Ash King',
              trackTimeMillis: 215000,
              previewUrl: 'https://audio/baarish.m4a'
            },
            {
              trackName: 'Tip Tip Barsa Paani',
              artistName: 'Udit Narayan',
              trackTimeMillis: 250000,
              previewUrl: 'https://audio/tiptip.m4a'
            }
          ]
        }),
        { status: 200 }
      );
    }
  });
  assert.ok(seenUrls.some(u => new URL(u).searchParams.get('term') === 'rainy monsoon romantic acoustic songs'));
  assert.equal(enriched.tracksSource, 'browser_itunes');
  assert.equal(enriched.usedFallback, false);
  assert.ok(!enriched.tracks.some(t => t.title === 'Kala Chashma'), 'Unrelated generic fallback track must be replaced');
  assert.equal(enriched.tracks[0].title, 'Baarish', 'Studio cut preferred over remix in mood enrichment');
  assert.ok(enriched.tracks.some(t => t.title === 'Baarish (Remix)'), 'Alternate version preserved distinctly');

  // 2. Graceful degradation when browser-direct iTunes also hits HTTP 429
  itunes.clearItunesClientCache();
  const degraded = await itunes.enrichCustomMoodIfEmpty('rainy evening', genericFallbackPayload, {
    fetchImpl: async () => new Response('Too Many Requests', { status: 429 })
  });
  assert.equal(degraded, genericFallbackPayload);
  assert.equal(degraded.usedFallback, true);
  assert.equal(degraded.tracksSource, 'generic_fallback');
  assert.equal(degraded.tracks[0].title, 'Kala Chashma');

  // 3. Normal non-fallback custom mood result -> untouched with zero browser iTunes calls
  itunes.clearItunesClientCache();
  let calls = 0;
  const normalPayload = {
    mood: 'rainy evening',
    searchQuery: 'rainy monsoon romantic acoustic songs',
    tracksSource: 'catalog',
    usedFallback: false,
    tracks: [{ title: 'Real Mood Track', artist: 'Singer' }]
  };
  const untouched = await itunes.enrichCustomMoodIfEmpty('rainy evening', normalPayload, {
    fetchImpl: async () => {
      calls++;
      return new Response('{}', { status: 200 });
    }
  });
  assert.equal(calls, 0);
  assert.equal(untouched, normalPayload);

  // 4. Empty custom mood tracks -> enriched via browser-direct iTunes
  itunes.clearItunesClientCache();
  const emptyPayload = {
    mood: 'rainy evening',
    tracksSource: 'catalog',
    usedFallback: false,
    tracks: []
  };
  const filled = await itunes.enrichCustomMoodIfEmpty('rainy evening', emptyPayload, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Raindrops Keep Fallin', artistName: 'B.J. Thomas', trackTimeMillis: 180000, previewUrl: 'https://audio/rain.m4a' }
          ]
        }),
        { status: 200 }
      )
  });
  assert.equal(filled.tracksSource, 'browser_itunes');
  assert.equal(filled.usedFallback, false);
  assert.equal(filled.tracks.length, 1);
  assert.equal(filled.tracks[0].title, 'Raindrops Keep Fallin');
});

test('Batch 2D #1: Artist-aware version deduplication preserves different artists while collapsing same-artist duplicates', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  // 1. Blinding Lights: Loi AND The Weeknd studio versions BOTH preserved; same-artist duplicate collapses; studio ranks before remix/live/acoustic
  const blOut = await itunes.searchItunesWithFallback('Blinding Lights', {
    limit: 10,
    fetchImpl: async (url) => {
      if (String(url).includes('country=US')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                trackName: 'Blinding Lights',
                artistName: 'The Weeknd',
                collectionName: 'After Hours',
                trackTimeMillis: 200000,
                previewUrl: 'https://audio/weeknd-studio.m4a'
              },
              {
                trackName: 'Blinding Lights (Acoustic)',
                artistName: 'The Weeknd',
                collectionName: 'Sessions',
                trackTimeMillis: 195000,
                previewUrl: 'https://audio/weeknd-acoustic.m4a'
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              trackName: 'Blinding Lights (Remix)',
              artistName: 'The Weeknd & Rosalía',
              collectionName: 'Remixes',
              trackTimeMillis: 210000,
              previewUrl: 'https://audio/weeknd-remix.m4a'
            },
            {
              trackName: 'Blinding Lights',
              artistName: 'Loi',
              collectionName: 'Blinding Lights - Single',
              trackTimeMillis: 147000,
              previewUrl: 'https://audio/loi-studio.m4a'
            },
            {
              trackName: 'Blinding Lights',
              artistName: 'The Weeknd',
              collectionName: 'After Hours (No Preview)',
              trackTimeMillis: 200000,
              previewUrl: null
            },
            {
              trackName: 'Blinding Lights (Live)',
              artistName: 'The Weeknd',
              collectionName: 'Live at SoFi',
              trackTimeMillis: 215000,
              previewUrl: 'https://audio/weeknd-live.m4a'
            }
          ]
        }),
        { status: 200 }
      );
    }
  });

  assert.equal(blOut.source, 'browser_itunes');
  assert.equal(blOut.results.length, 5, 'Loi + Weeknd studio + Remix + Live + Acoustic all preserved; duplicate Weeknd studio collapsed');
  assert.ok(blOut.results.some(t => t.title === 'Blinding Lights' && t.artist === 'Loi'), 'Loi studio cut preserved');
  const weekndStudio = blOut.results.find(t => t.title === 'Blinding Lights' && t.artist === 'The Weeknd');
  assert.ok(weekndStudio, 'The Weeknd studio cut preserved alongside Loi');
  assert.equal(weekndStudio.previewUrl, 'https://audio/weeknd-studio.m4a', 'Same-artist duplicate keeps release with previewUrl');
  // Ordinary search places both studio cuts ahead of remix/live/acoustic
  assert.equal(blOut.results[0].title, 'Blinding Lights');
  assert.equal(blOut.results[1].title, 'Blinding Lights');

  // 2. Explicit remix search: remix still ranks first while both studio cuts remain preserved
  itunes.clearItunesClientCache();
  const blRemixOut = await itunes.searchItunesWithFallback('Blinding Lights remix', {
    limit: 10,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Blinding Lights', artistName: 'Loi', trackTimeMillis: 147000, previewUrl: 'https://audio/loi.m4a' },
            { trackName: 'Blinding Lights', artistName: 'The Weeknd', trackTimeMillis: 200000, previewUrl: 'https://audio/weeknd.m4a' },
            { trackName: 'Blinding Lights (Remix)', artistName: 'The Weeknd & Rosalía', trackTimeMillis: 210000, previewUrl: 'https://audio/remix.m4a' }
          ]
        }),
        { status: 200 }
      )
  });
  assert.equal(blRemixOut.results[0].title, 'Blinding Lights (Remix)');
  assert.ok(blRemixOut.results.some(t => t.title === 'Blinding Lights' && t.artist === 'The Weeknd'));
  assert.ok(blRemixOut.results.some(t => t.title === 'Blinding Lights' && t.artist === 'Loi'));

  // 3. Hello: Adele and Lionel Richie studio cuts BOTH preserved
  itunes.clearItunesClientCache();
  const helloOut = await itunes.searchItunesWithFallback('Hello', {
    limit: 10,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Hello', artistName: 'Adele', trackTimeMillis: 295000, previewUrl: 'https://audio/adele.m4a' },
            { trackName: 'Hello', artistName: 'Lionel Richie', trackTimeMillis: 249000, previewUrl: 'https://audio/lionel.m4a' },
            { trackName: 'Hello (Live)', artistName: 'Lionel Richie', trackTimeMillis: 278000, previewUrl: 'https://audio/lionel-live.m4a' }
          ]
        }),
        { status: 200 }
      )
  });
  assert.equal(helloOut.results.length, 3);
  assert.ok(helloOut.results.some(t => t.title === 'Hello' && t.artist === 'Adele'));
  assert.ok(helloOut.results.some(t => t.title === 'Hello' && t.artist === 'Lionel Richie'));
  assert.ok(helloOut.results.some(t => t.title === 'Hello (Live)' && t.artist === 'Lionel Richie'));

  // 4. Home: different artists remain distinct, while same primary artist + same version collapses
  itunes.clearItunesClientCache();
  const homeOut = await itunes.searchItunesWithFallback('Home', {
    limit: 10,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Home', artistName: 'Phillip Phillips', trackTimeMillis: 210000, previewUrl: null },
            { trackName: 'Home', artistName: 'Phillip Phillips', trackTimeMillis: 210000, previewUrl: 'https://audio/pp.m4a' },
            { trackName: 'Home', artistName: 'Michael Bublé', trackTimeMillis: 225000, previewUrl: 'https://audio/mb.m4a' },
            { trackName: 'Home', artistName: 'Daughtry', trackTimeMillis: 255000, previewUrl: 'https://audio/daughtry.m4a' }
          ]
        }),
        { status: 200 }
      )
  });
  assert.equal(homeOut.results.length, 3);
  assert.equal(homeOut.results.find(t => t.artist === 'Phillip Phillips')?.previewUrl, 'https://audio/pp.m4a');
  assert.ok(homeOut.results.some(t => t.artist === 'Michael Bublé'));
  assert.ok(homeOut.results.some(t => t.artist === 'Daughtry'));
});

test('Phase 3A/3B: partial_local_fallback merges verified local track with browser iTunes and local mood expansion works', async () => {
  const itunes = await loadClient();
  itunes.clearItunesClientCache();

  // 1. partial_local_fallback ("Blinding Lights" matched 1 local track while server hit 429)
  const partialPayload = {
    mood: 'Blinding Lights',
    searchQuery: 'Blinding Lights',
    tracksSource: 'partial_local_fallback',
    usedFallback: true,
    tracks: [{ title: 'Blinding Lights', artist: 'The Weeknd', previewUrl: null }]
  };
  const merged = await itunes.enrichCustomMoodIfEmpty('Blinding Lights', partialPayload, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { trackName: 'Blinding Lights', artistName: 'Loi', trackTimeMillis: 147000, previewUrl: 'https://audio/loi.m4a' },
            { trackName: 'Blinding Lights', artistName: 'The Weeknd', trackTimeMillis: 200000, previewUrl: 'https://audio/weeknd.m4a' },
            { trackName: 'Blinding Lights (Remix)', artistName: 'The Weeknd & Rosalía', trackTimeMillis: 210000, previewUrl: 'https://audio/remix.m4a' }
          ]
        }),
        { status: 200 }
      )
  });
  assert.equal(merged.tracksSource, 'browser_itunes');
  assert.equal(merged.usedFallback, false);
  assert.equal(merged.tracks.length, 3);
  assert.equal(merged.tracks.find(t => t.artist === 'The Weeknd')?.previewUrl, 'https://audio/weeknd.m4a');
  assert.ok(merged.tracks.some(t => t.artist === 'Loi'));
  assert.ok(merged.tracks.some(t => t.title === 'Blinding Lights (Remix)'));

  // 2. If browser iTunes also returns 429, partial local verified track is gracefully preserved
  itunes.clearItunesClientCache();
  const preserved = await itunes.enrichCustomMoodIfEmpty('Blinding Lights', partialPayload, {
    fetchImpl: async () => new Response('Too Many Requests', { status: 429 })
  });
  assert.equal(preserved, partialPayload);
  assert.equal(preserved.tracks.length, 1);
  assert.equal(preserved.tracks[0].artist, 'The Weeknd');

  // 3. Local mood expansion when server returned raw mood phrase (e.g. legacy backend or unexpanded query)
  itunes.clearItunesClientCache();
  const seenTerms = [];
  await itunes.enrichCustomMoodIfEmpty(
    'peaceful night',
    { mood: 'peaceful night', searchQuery: 'peaceful night', tracksSource: 'generic_fallback', usedFallback: true, tracks: [{ title: 'Kala Chashma' }] },
    {
      fetchImpl: async (url) => {
        seenTerms.push(new URL(url).searchParams.get('term'));
        return new Response(
          JSON.stringify({ results: [{ trackName: 'Calm Night', artistName: 'Ambient Artist', trackTimeMillis: 190000, previewUrl: 'https://a/c.m4a' }] }),
          { status: 200 }
        );
      }
    }
  );
  assert.ok(seenTerms.some(t => t.includes('calm') && t.includes('acoustic')));
  assert.equal(itunes.expandMoodQueryLocal('heartbreak'), 'heartbreak sad soulful breakup songs');
  assert.equal(itunes.expandMoodQueryLocal('energetic workout'), 'energetic workout gym pump hype hits');
});
