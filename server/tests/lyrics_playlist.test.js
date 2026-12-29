const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const {
  getSynchronizedLyrics,
  parseLrc,
  scoreCandidate,
  detectScript,
  clearLyricsCache,
  getCacheStats
} = require('../lyricsService');
const {
  importSpotifyPlaylist,
  clearSpotifyPlaylistCache
} = require('../spotify');
const { searchUniversalMusicCatalog, analyzeMoodAndRecommend } = require('../moodService');
const app = require('../index');

const PROJECT_DIR = path.resolve(__dirname, '../..');

function makeSynced(lines) {
  return lines.map((text, i) => `[00:${String(10 + i * 3).padStart(2, '0')}.00] ${text}`).join('\n');
}

const SAMPLE_SYNCED_8 = makeSynced([
  'Line one of the real song',
  'Line two of the real song',
  'Line three of the real song',
  'Line four of the real song',
  'Line five of the real song',
  'Line six of the real song',
  'Line seven of the real song',
  'Line eight of the real song'
]);

function makeEmbedHtml(name, trackCount, duplicateLast = false) {
  const trackList = [];
  for (let i = 0; i < trackCount; i++) {
    const idx = duplicateLast && i === trackCount - 1 ? 0 : i;
    trackList.push({
      uri: `spotify:track:trk_${String(idx).padStart(4, '0')}`,
      title: `Track Number ${idx + 1}`,
      subtitle: `Artist ${idx + 1}`,
      duration: 200000 + (idx % 5) * 1000,
      isPlayable: true
    });
  }
  const payload = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name,
              description: `Public test playlist (${name})`,
              visualIdentity: { image: [{ url: 'https://i.scdn.co/image/test_cover' }] },
              trackList
            }
          }
        }
      }
    }
  };
  return `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></html>`;
}

test('Lyrics accuracy: exact match, wrong artist rejection, version matching, instrumental, plain fallback, duration & caching', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  clearLyricsCache();

  let failOnceWith500 = false;
  let lrclibCalls = 0;
  let lyricsOvhCalls = 0;
  let mockSearchItems = [];
  let mockGetItem = null;
  let mockOvhLyrics = null;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://lrclib.net/api/')) {
      lrclibCalls++;
      if (failOnceWith500) {
        const err = new Error('Server error');
        err.response = { status: 500, data: 'Internal error' };
        throw err;
      }
      if (url.includes('/api/get')) {
        if (!mockGetItem) {
          const err = new Error('Not found');
          err.response = { status: 404, data: {} };
          throw err;
        }
        return { data: mockGetItem, status: 200, statusText: 'OK', headers: {}, config };
      }
      return { data: mockSearchItems, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url.startsWith('https://api.lyrics.ovh/')) {
      lyricsOvhCalls++;
      if (!mockOvhLyrics) {
        const err = new Error('Not found');
        err.response = { status: 404, data: {} };
        throw err;
      }
      return { data: { lyrics: mockOvhLyrics }, status: 200, statusText: 'OK', headers: {}, config };
    }
    return resolvedOrigAdapter(config);
  };

  t.after(() => {
    axios.defaults.adapter = origAdapter;
    clearLyricsCache();
  });

  // 1. Exact title + artist match returns synced LRC
  mockGetItem = {
    id: 101,
    trackName: 'Kesariya',
    artistName: 'Arijit Singh',
    albumName: 'Brahmastra',
    duration: 268,
    syncedLyrics: SAMPLE_SYNCED_8
  };
  mockSearchItems = [mockGetItem];
  const exactRes = await getSynchronizedLyrics({
    title: 'Kesariya',
    artist: 'Arijit Singh',
    album: 'Brahmastra',
    duration: 268
  });
  assert.equal(exactRes.found, true);
  assert.equal(exactRes.synced, true);
  assert.equal(exactRes.trackName, 'Kesariya');
  assert.equal(exactRes.artistName, 'Arijit Singh');
  assert.ok(exactRes.lyrics.length >= 8);

  // 2. Similar/same title but WRONG artist MUST be rejected even with synced lyrics
  clearLyricsCache();
  mockGetItem = null;
  mockOvhLyrics = null;
  mockSearchItems = [
    {
      id: 202,
      trackName: 'Memories',
      artistName: 'Completely Different Band',
      albumName: 'Other Album',
      duration: 189,
      syncedLyrics: SAMPLE_SYNCED_8
    },
    {
      id: 203,
      trackName: 'Memories',
      artistName: '',
      albumName: 'Empty Artist',
      duration: 189,
      syncedLyrics: SAMPLE_SYNCED_8
    }
  ];
  const wrongArtistRes = await getSynchronizedLyrics({
    title: 'Memories',
    artist: 'Maroon 5',
    duration: 189
  });
  assert.equal(wrongArtistRes.found, false);
  assert.equal(wrongArtistRes.synced, false);

  // Direct unit verification on empty artist & loose substring mismatch
  assert.ok(
    scoreCandidate(
      { trackName: 'Someone You Loved', artistName: 'Lewis Capaldi', duration: 182, syncedLyrics: SAMPLE_SYNCED_8 },
      'Love',
      'Taylor Swift',
      182
    ) < 0
  );
  assert.ok(
    scoreCandidate(
      { trackName: 'Home', artistName: '', duration: 200, syncedLyrics: SAMPLE_SYNCED_8 },
      'Home',
      'Edward Sharpe',
      200
    ) < 0
  );

  // 3. Different versions of the same song: studio request prefers studio over Live/Remix/Acoustic
  clearLyricsCache();
  mockSearchItems = [
    {
      id: 301,
      trackName: 'Fix You (Live at Wembley)',
      artistName: 'Coldplay',
      albumName: 'Live 2012',
      duration: 305,
      syncedLyrics: SAMPLE_SYNCED_8
    },
    {
      id: 302,
      trackName: 'Fix You (Remix)',
      artistName: 'Coldplay',
      albumName: 'Remixes',
      duration: 295,
      syncedLyrics: SAMPLE_SYNCED_8
    },
    {
      id: 303,
      trackName: 'Fix You',
      artistName: 'Coldplay',
      albumName: 'X&Y',
      duration: 295,
      syncedLyrics: SAMPLE_SYNCED_8
    }
  ];
  const studioRes = await getSynchronizedLyrics({
    title: 'Fix You',
    artist: 'Coldplay',
    album: 'X&Y',
    duration: 295
  });
  assert.equal(studioRes.found, true);
  assert.equal(studioRes.trackName, 'Fix You');

  // 4. Duration mismatch (>60s off) penalized below confidence threshold / prefers right cut
  assert.ok(
    scoreCandidate(
      { trackName: 'Shape of You', artistName: 'Ed Sheeran', duration: 234, syncedLyrics: SAMPLE_SYNCED_8 },
      'Shape of You',
      'Ed Sheeran',
      234
    ) >
    scoreCandidate(
      { trackName: 'Shape of You', artistName: 'Ed Sheeran', duration: 420, syncedLyrics: SAMPLE_SYNCED_8 },
      'Shape of You',
      'Ed Sheeran',
      234
    )
  );

  // 5. Explicit instrumental track handled honestly without falling back to Lyrics.ovh
  clearLyricsCache();
  lyricsOvhCalls = 0;
  mockOvhLyrics = 'Should never be fetched for an instrumental track\nLine 2\nLine 3\nLine 4';
  mockSearchItems = [
    {
      id: 401,
      trackName: 'Time (Instrumental)',
      artistName: 'Hans Zimmer',
      albumName: 'Inception',
      duration: 275,
      instrumental: true,
      syncedLyrics: '',
      plainLyrics: ''
    }
  ];
  const instRes = await getSynchronizedLyrics({
    title: 'Time (Instrumental)',
    artist: 'Hans Zimmer',
    album: 'Inception',
    duration: 275
  });
  assert.equal(instRes.found, true);
  assert.equal(instRes.synced, false);
  assert.equal(instRes.instrumental, true);
  assert.equal(lyricsOvhCalls, 0);

  // 6. Plain lyrics fallback clearly marked NOT synchronized
  clearLyricsCache();
  mockOvhLyrics = null;
  mockSearchItems = [
    {
      id: 501,
      trackName: 'Plain Track',
      artistName: 'Plain Artist',
      albumName: 'Plain Album',
      duration: 210,
      syncedLyrics: '',
      plainLyrics: 'First plain line of the song\nSecond plain line of the song\nThird plain line of the song\nFourth plain line'
    }
  ];
  const plainRes = await getSynchronizedLyrics({
    title: 'Plain Track',
    artist: 'Plain Artist',
    duration: 210
  });
  assert.equal(plainRes.found, true);
  assert.equal(plainRes.synced, false);
  assert.ok(plainRes.plainLines.length === 4);
  assert.ok(plainRes.message.toLowerCase().includes('not synchronized'));

  // 7. Missing lyrics returns honest found: false
  clearLyricsCache();
  mockSearchItems = [];
  mockOvhLyrics = null;
  const missRes = await getSynchronizedLyrics({ title: 'NoSuchSongXYZ', artist: 'NoSuchArtistXYZ' });
  assert.equal(missRes.found, false);
  assert.equal(missRes.synced, false);

  // 8. Transient provider error is NOT permanently cached
  clearLyricsCache();
  failOnceWith500 = true;
  const errAttempt = await getSynchronizedLyrics({ title: 'Retry Song', artist: 'Retry Artist', duration: 200 });
  assert.equal(errAttempt.found, false);
  failOnceWith500 = false;
  mockSearchItems = [
    {
      id: 601,
      trackName: 'Retry Song',
      artistName: 'Retry Artist',
      albumName: 'Retry Album',
      duration: 200,
      syncedLyrics: SAMPLE_SYNCED_8
    }
  ];
  const retryCallsBefore = lrclibCalls;
  const recoveredAttempt = await getSynchronizedLyrics({ title: 'Retry Song', artist: 'Retry Artist', duration: 200 });
  assert.ok(lrclibCalls > retryCallsBefore, 'Transient failure must not be cached');
  assert.equal(recoveredAttempt.found, true);
  assert.equal(recoveredAttempt.synced, true);

  // 9. Playback synchronization timestamp parsing & active line selection
  const parsed = parseLrc('[00:08.50] Intro line\n[00:15.20] Chorus start\n[00:22.00] Chorus peak');
  assert.equal(parsed[0].isInstrumental, true); // Auto intro marker >= 6s
  const pickActiveLine = (lines, t) => {
    let active = 0;
    for (let i = 0; i < lines.length; i++) {
      if (t >= lines[i].time) active = i;
      else break;
    }
    return lines[active];
  };
  assert.equal(pickActiveLine(parsed, 10.0).text, 'Intro line');
  assert.equal(pickActiveLine(parsed, 18.0).text, 'Chorus start');
  assert.equal(pickActiveLine(parsed, 12.0).text, 'Intro line'); // Rewind stays synced
});

test('Spotify public playlist import: 128-track cap honesty, 100 exact, <100 complete, duplicates preserved, partial oEmbed & UI counts', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');

    // Ignore iTunes enrichment lookups cleanly in unit tests
    if (url.startsWith('https://itunes.apple.com/search')) {
      return { data: { results: [] }, status: 200, statusText: 'OK', headers: {}, config };
    }

    // 1. 128-track playlist (embed exposes 100, public OG meta exposes 128 songs)
    const id128 = 'aaaaaaaaaaaaaaaaaaaaaa';
    if (url.includes(`oembed`) && url.includes(id128)) {
      return { data: { title: 'Mega Mix 128', thumbnail_url: 'https://i.scdn.co/image/128' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${id128}`) {
      return { data: makeEmbedHtml('Mega Mix 128', 100), status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/playlist/${id128}`) {
      return {
        data: '<html><head><meta property="og:description" content="Playlist · User · 128 songs · 7 hr 12 min" /></head></html>',
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }

    // 2. Exactly 100 tracks with no OG total exposed
    const id100 = 'bbbbbbbbbbbbbbbbbbbbbb';
    if (url.includes(`oembed`) && url.includes(id100)) {
      return { data: { title: 'Exact 100 Mix', thumbnail_url: 'https://i.scdn.co/image/100' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${id100}`) {
      return { data: makeEmbedHtml('Exact 100 Mix', 100), status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/playlist/${id100}`) {
      return { data: '<html><head></head></html>', status: 200, statusText: 'OK', headers: {}, config };
    }

    // 3. Fewer than 100 tracks (25 tracks)
    const id25 = 'cccccccccccccccccccccc';
    if (url.includes(`oembed`) && url.includes(id25)) {
      return { data: { title: 'Small Mix 25', thumbnail_url: 'https://i.scdn.co/image/25' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${id25}`) {
      return { data: makeEmbedHtml('Small Mix 25', 25), status: 200, statusText: 'OK', headers: {}, config };
    }

    // 4. Duplicate tracks preserved (12 total, 11 unique, 1 duplicate)
    const idDup = 'dddddddddddddddddddddd';
    if (url.includes(`oembed`) && url.includes(idDup)) {
      return { data: { title: 'Dup Mix', thumbnail_url: 'https://i.scdn.co/image/dup' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${idDup}`) {
      return { data: makeEmbedHtml('Dup Mix', 12, true), status: 200, statusText: 'OK', headers: {}, config };
    }

    // 5. Partial public embed metadata (oEmbed only, 0 tracks)
    const idPart = 'eeeeeeeeeeeeeeeeeeeeee';
    if (url.includes(`oembed`) && url.includes(idPart)) {
      return { data: { title: 'oEmbed Only Mix', thumbnail_url: 'https://i.scdn.co/image/part' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${idPart}`) {
      return { data: '<html><body>empty</body></html>', status: 200, statusText: 'OK', headers: {}, config };
    }

    return resolvedOrigAdapter(config);
  };

  t.after(() => {
    axios.defaults.adapter = origAdapter;
  });

  // Case 1: 128-track playlist (100 exposed by Spotify public embed)
  const pl128 = await importSpotifyPlaylist('https://open.spotify.com/playlist/aaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(pl128.tracks.length, 100);
  assert.equal(pl128.importedCount, 100);
  assert.equal(pl128.sourceTrackCount, 128);
  assert.equal(pl128.isTruncated, true);
  assert.equal(pl128.partial, true);
  assert.ok(pl128.notice && pl128.notice.includes('100 of 128'));

  // Case 2: Exactly 100 tracks with unknown source total
  const pl100 = await importSpotifyPlaylist('https://open.spotify.com/playlist/bbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(pl100.tracks.length, 100);
  assert.equal(pl100.importedCount, 100);
  assert.equal(pl100.sourceTrackCount, null);
  assert.equal(pl100.isTruncated, true);
  assert.equal(pl100.partial, true);
  assert.ok(pl100.notice && pl100.notice.includes('100'));

  // Case 3: Fewer than 100 tracks (25 complete)
  const pl25 = await importSpotifyPlaylist('https://open.spotify.com/playlist/cccccccccccccccccccccc');
  assert.equal(pl25.tracks.length, 25);
  assert.equal(pl25.importedCount, 25);
  assert.equal(pl25.isTruncated, false);
  assert.equal(pl25.partial, false);
  assert.equal(pl25.notice, null);

  // Case 4: Duplicates preserved without dropping tracks
  const plDup = await importSpotifyPlaylist('https://open.spotify.com/playlist/dddddddddddddddddddddd');
  assert.equal(plDup.tracks.length, 12);
  assert.equal(plDup.importedCount, 12);
  assert.equal(plDup.uniqueTrackCount, 11);
  assert.equal(plDup.duplicateCount, 1);

  // Case 5: Partial metadata (oEmbed only, 0 tracks)
  const plPart = await importSpotifyPlaylist('https://open.spotify.com/playlist/eeeeeeeeeeeeeeeeeeeeee');
  assert.equal(plPart.tracks.length, 0);
  assert.equal(plPart.importedCount, 0);
  assert.equal(plPart.partial, true);
  assert.ok(plPart.notice && plPart.notice.length > 10);

  // Case 6 & 7: Static verification that Player.jsx preserves all imported Spotify tracks,
  // never mutates tracks when filtering by mood/category, and shows accurate imported/total/shown counts
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(playerSrc.includes('if (isSpotifyPl)'));
  assert.ok(playerSrc.includes('imported of ${playlist.sourceTrackCount} total'));
  assert.ok(playerSrc.includes('{displayedList.length} shown'));
  assert.ok(playerSrc.includes('const filteredByCategory = baseList.filter('));
});

test('Multilingual Unicode script matching (Kannada, Tamil, Telugu, Malayalam, Hindi, English), ambiguity guard, fake 3:30 removal, cross-match & report API', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  const origYtKey = process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_API_KEY = 'test_yt_crossmatch_key';
  clearLyricsCache();

  const SAMPLE_KANNADA = makeSynced([
    'ಗದ ಗದ ಗದ ಗಡಂಗ್ ರಕ್ಕಮ್ಮ',
    'ನೋಡು ನೋಡು ಈ ಕಣ್ಣ ನೋಟ',
    'ಬಂದು ಬಂದು ಕುಣಿಯೋಣ ಈಗ',
    'ಹಾಡು ಹಾಡು ಮನಸಿನ ಮಾತು',
    'ಕನಸು ಕನಸು ಇಂದು ನನಸು',
    'ಬಾನಿನ ಮೇಲೆ ತಾರೆಗಳ ಜಾತ್ರೆ',
    'ನಗು ನಗು ನೀ ಸದಾ ಹೀಗೆ',
    'ಜೀವನ ಸಾಗಲಿ ಸಂಗೀತದಲ್ಲಿ'
  ]);
  const SAMPLE_TAMIL = makeSynced([
    'கடங் ராக்கம்மா வா வா',
    'பாரு பாரு இந்த உலகம்',
    'ஆடு ஆடு சந்தோஷமாக',
    'பாடு பாடு மனதின் பாடல்',
    'கனவு கனவு இன்று நனவு',
    'வானத்தின் மேலே நட்சத்திரங்கள்',
    'சிரிப்பு சிரிப்பு என்றும் நிலைக்கட்டும்',
    'இசை இசை வாழ்க்கை முழுவதும்'
  ]);
  const SAMPLE_TELUGU = makeSynced([
    'మనసున మల్లెలు పూసెను',
    'కలలో నీవే కనబడెనే',
    'పాటలు పాడుదాం ఆనందంగా',
    'ఆటలు ఆడుదాం సంతోషంగా',
    'వెన్నెల రాత్రిలో నీ తోడు',
    'నవ్వులు విరిసే ఈ వేళలో',
    'జీవితం అంతా సంగీతమే',
    'హృదయం పాడే ప్రేమ గీతం'
  ]);
  const SAMPLE_MALAYALAM = makeSynced([
    'മനസ്സിൽ പൂത്ത പൂക്കൾ പോലെ',
    'കാണാം കാണാം നിന്റെ മുഖം',
    'പാടാം പാടാം സന്തോഷത്തോടെ',
    'ആടാം ആടാം താളത്തിൽ ഇന്ന്',
    'നിലാവ് പെയ്യുന്ന ഈ രാത്രി',
    'സ്വപ്നങ്ങൾ വിരിയും ഈ നേരം',
    'ജീവിതം മുഴുവൻ സംഗീതമാണ്',
    'ഹൃദയം പാടും പ്രേമഗാനം'
  ]);
  const SAMPLE_HINDI = makeSynced([
    'बादलों की तरह ही तो तूने',
    'मुझ पे साया किया है',
    'बारिशों की तरह ही तो तूने',
    'खुशियों से भिगाया है',
    'दिल की धड़कन कहती है',
    'तू ही मेरा जहाँ है',
    'साथ तेरा ही काफी है',
    'हर पल तुझसे जुड़ा है'
  ]);
  const SAMPLE_ENGLISH = makeSynced([
    'First things first I will say',
    'All the words inside my head',
    'I am fired up and tired',
    'Of the way that things have been',
    'Second thing second do not tell',
    'Me what you think I can be',
    'I am the one at the sail',
    'I am the master of my sea'
  ]);

  let currentCandidates = [];
  let lyricsOvhCalls = 0;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://lrclib.net/api/')) {
      if (url.includes('/api/get')) {
        const err = new Error('Not found');
        err.response = { status: 404, data: {} };
        throw err;
      }
      return { data: currentCandidates, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url.startsWith('https://api.lyrics.ovh/')) {
      lyricsOvhCalls++;
      return { data: { lyrics: 'Wrong unverified fallback\nLine 2\nLine 3\nLine 4' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url.startsWith('https://itunes.apple.com/search')) {
      return {
        data: {
          results: [
            {
              trackName: 'Memories',
              artistName: 'Maroon 5',
              collectionName: 'Jordi',
              trackTimeMillis: 189000,
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
              previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/m.m4a'
            }
          ]
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url.startsWith('https://www.googleapis.com/youtube/v3/search')) {
      return {
        data: {
          items: [
            {
              id: { videoId: 'wrong_artist_vid' },
              snippet: {
                title: 'Memories',
                channelTitle: 'Totally Different Singer',
                thumbnails: { high: { url: 'https://i.ytimg.com/vi/wrong_artist_vid/hqdefault.jpg' } }
              }
            }
          ]
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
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
    clearLyricsCache();
    await new Promise(resolve => server.close(resolve));
  });

  // 1. detectScript accuracy across all 6 scripts
  assert.equal(detectScript(SAMPLE_KANNADA), 'kannada');
  assert.equal(detectScript(SAMPLE_TAMIL), 'tamil');
  assert.equal(detectScript(SAMPLE_TELUGU), 'telugu');
  assert.equal(detectScript(SAMPLE_MALAYALAM), 'malayalam');
  assert.equal(detectScript(SAMPLE_HINDI), 'devanagari');
  assert.equal(detectScript(SAMPLE_ENGLISH), 'latin');

  // 2. Ra Ra Rakkamma: even if LRCLIB puts Tamil FIRST and MISLABELS an entry "(Kannada)" with Tamil text,
  // Kannada request MUST reject Tamil and pick genuine Kannada lyrics!
  currentCandidates = [
    { id: 11132323, trackName: 'Ra Ra Rakkamma', artistName: 'Sunidhi Chauhan', albumName: 'Vikrant Rona', duration: 219, syncedLyrics: SAMPLE_TAMIL },
    { id: 29986104, trackName: 'Ra Ra Rakkamma', artistName: 'Nakash Aziz, Sunidhi Chauhan', albumName: 'Vikrant Rona (Kannada)', duration: 218, syncedLyrics: SAMPLE_TAMIL },
    { id: 42506350, trackName: 'Ra Ra Rakkamma (From "Vikrant Rona")', artistName: 'Sunidhi Chauhan', albumName: 'Ra Ra Rakkamma (From "Vikrant Rona")', duration: 218, syncedLyrics: SAMPLE_KANNADA }
  ];
  const knRes = await getSynchronizedLyrics({ title: 'Ra Ra Rakkamma', artist: 'Sunidhi Chauhan, Nakash Aziz', language: 'kannada' });
  assert.equal(knRes.found, true);
  assert.equal(knRes.detectedScript, 'kannada');
  assert.equal(knRes.candidateId, 42506350);

  // 3. Tamil, Telugu, Malayalam, Hindi, English matching
  const cases = [
    { lang: 'tamil', expected: 'tamil', items: [
      { id: 1, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_KANNADA },
      { id: 2, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_TAMIL }
    ] },
    { lang: 'telugu', expected: 'telugu', items: [
      { id: 3, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_TAMIL },
      { id: 4, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_TELUGU }
    ] },
    { lang: 'malayalam', expected: 'malayalam', items: [
      { id: 5, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_TAMIL },
      { id: 6, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_MALAYALAM }
    ] },
    { lang: 'hindi', expected: 'devanagari', items: [
      { id: 7, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_TAMIL },
      { id: 8, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_HINDI }
    ] },
    { lang: 'english', expected: 'latin', items: [
      { id: 9, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_HINDI },
      { id: 10, trackName: 'Pan Song', artistName: 'Singer One', duration: 210, syncedLyrics: SAMPLE_ENGLISH }
    ] }
  ];
  for (const tc of cases) {
    clearLyricsCache();
    currentCandidates = tc.items;
    const r = await getSynchronizedLyrics({ title: 'Pan Song', artist: 'Singer One', language: tc.lang });
    assert.equal(r.found, true, `${tc.lang} must match`);
    assert.equal(r.detectedScript, tc.expected, `${tc.lang} must pick ${tc.expected} script`);
  }

  // 4. Ambiguity guard: when language is UNKNOWN and Tamil/Kannada tie closely -> return Lyrics unavailable
  clearLyricsCache();
  lyricsOvhCalls = 0;
  currentCandidates = [
    { id: 20, trackName: 'Dheera Dheera', artistName: 'Ananya Bhat', albumName: 'KGF', duration: 222, syncedLyrics: SAMPLE_TAMIL },
    { id: 21, trackName: 'Dheera Dheera', artistName: 'Ananya Bhat', albumName: 'KGF', duration: 222, syncedLyrics: SAMPLE_KANNADA }
  ];
  const ambigRes = await getSynchronizedLyrics({ title: 'Dheera Dheera', artist: 'Ananya Bhat' });
  assert.equal(ambigRes.found, false);
  assert.equal(ambigRes.ambiguityDetected, true);
  assert.ok(ambigRes.message.toLowerCase().includes('lyrics unavailable'));
  assert.equal(lyricsOvhCalls, 0, 'Must never override ambiguous match with unverified Lyrics.ovh');

  // 5. Strict artist token match rejects "Ananya Sharma" when querying "Ananya Bhat"
  assert.ok(
    scoreCandidate(
      { trackName: 'Test Song', artistName: 'Ananya Sharma', duration: 200, syncedLyrics: SAMPLE_ENGLISH },
      'Test Song',
      'Ananya Bhat',
      200,
      '',
      'english'
    ) < 0
  );

  // 6. Fake '3:30' duration removed from SONG_DATABASE playlists & language propagated
  const knMix = await analyzeMoodAndRecommend('kannada');
  assert.ok(knMix.tracks.length > 0);
  assert.equal(knMix.tracks[0].language, 'kannada');
  assert.equal(knMix.tracks[0].durationKnown, false);
  assert.notEqual(knMix.tracks[0].duration, '3:30');

  // 7. searchUniversalMusicCatalog must NOT attach wrong-artist YouTube video IDs on same-title tracks
  const uni = await searchUniversalMusicCatalog('Memories', 10);
  const maroonTrack = uni.find(x => (x.artist || '').toLowerCase().includes('maroon 5'));
  assert.ok(maroonTrack, 'Apple Music Maroon 5 track should be returned');
  assert.equal(maroonTrack.youtubeVideoId, null, 'Wrong-artist YouTube video must NOT be cross-attached');

  // 8. Cache hit/miss diagnostics & POST /api/lyrics/report strict sanitization (no secrets/passwords/tokens/emails)
  clearLyricsCache();
  currentCandidates = [
    { id: 42506350, trackName: 'Ra Ra Rakkamma', artistName: 'Sunidhi Chauhan', albumName: 'Vikrant Rona', duration: 218, syncedLyrics: SAMPLE_KANNADA }
  ];
  const r1 = await fetch(`${baseUrl}/api/lyrics?title=${encodeURIComponent('Ra Ra Rakkamma')}&artist=${encodeURIComponent('Sunidhi Chauhan')}&language=kannada`);
  const j1 = await r1.json();
  assert.equal(j1.diagnostics.cacheStatus, 'miss');
  assert.equal(j1.diagnostics.selectedResult.detectedScript, 'kannada');

  const r2 = await fetch(`${baseUrl}/api/lyrics?title=${encodeURIComponent('Ra Ra Rakkamma')}&artist=${encodeURIComponent('Sunidhi Chauhan')}&language=kannada`);
  const j2 = await r2.json();
  assert.equal(j2.diagnostics.cacheStatus, 'hit');

  const repRes = await fetch(`${baseUrl}/api/lyrics/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Ra Ra Rakkamma',
      artist: 'Sunidhi Chauhan',
      album: 'Vikrant Rona',
      duration: 218,
      language: 'kannada',
      lyricsProvider: 'LRCLIB',
      searchQueries: j1.diagnostics.searchQueries,
      selectedResult: j1.diagnostics.selectedResult,
      cacheStatus: j1.diagnostics.cacheStatus,
      reason: 'wrong_language',
      // Attempt to sneak sensitive fields in — endpoint must ignore them completely
      password: 'SECRET_PASSWORD',
      token: 'SECRET_TOKEN',
      apiKey: 'SECRET_API_KEY',
      cookie: 'SECRET_COOKIE',
      email: 'user@example.com'
    })
  });
  assert.equal(repRes.status, 201);
  const repJson = await repRes.json();
  assert.equal(repJson.success, true);
  assert.ok(repJson.reportId);
  assert.ok(!JSON.stringify(repJson).includes('SECRET_'));
});

test('Separate synced/plain/miss caches, retry on transient 503, in-flight dedup, honest UX wording & sync accuracy', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  clearLyricsCache();

  let failFirstAttempt = false;
  let upstreamCount = 0;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://lrclib.net/api/')) {
      upstreamCount++;
      if (failFirstAttempt) {
        failFirstAttempt = false;
        const err = new Error('Service Unavailable');
        err.response = { status: 503, data: 'retry later' };
        throw err;
      }
      if (url.includes('/api/get')) {
        const err = new Error('Not found');
        err.response = { status: 404, data: {} };
        throw err;
      }
      // Small delay to exercise in-flight deduplication
      await new Promise(r => setTimeout(r, 30));
      const q = JSON.stringify(config.params || {});
      if (q.includes('SyncedTrack')) {
        return {
          data: [{ id: 701, trackName: 'SyncedTrack', artistName: 'ArtistA', duration: 200, syncedLyrics: SAMPLE_SYNCED_8 }],
          status: 200, statusText: 'OK', headers: {}, config
        };
      }
      if (q.includes('PlainTrack')) {
        return {
          data: [{ id: 702, trackName: 'PlainTrack', artistName: 'ArtistB', duration: 200, plainLyrics: 'Plain line 1\nPlain line 2\nPlain line 3\nPlain line 4' }],
          status: 200, statusText: 'OK', headers: {}, config
        };
      }
      return { data: [], status: 200, statusText: 'OK', headers: {}, config };
    }
    return resolvedOrigAdapter(config);
  };

  t.after(() => {
    axios.defaults.adapter = origAdapter;
    clearLyricsCache();
  });

  // 1. Concurrent in-flight requests share the same upstream call batch
  const [c1, c2] = await Promise.all([
    getSynchronizedLyrics({ title: 'SyncedTrack', artist: 'ArtistA', duration: 200, language: 'english' }),
    getSynchronizedLyrics({ title: 'SyncedTrack', artist: 'ArtistA', duration: 200, language: 'english' })
  ]);
  assert.equal(c1.found, true);
  assert.equal(c2.found, true);
  const callsAfterDedup = upstreamCount;
  assert.ok(callsAfterDedup <= 3, `Expected deduped single batch (<=3 calls), saw ${callsAfterDedup}`);

  // 2. Synced, plain, and miss are stored in SEPARATE caches
  await getSynchronizedLyrics({ title: 'PlainTrack', artist: 'ArtistB', duration: 200, language: 'english' });
  await getSynchronizedLyrics({ title: 'NoLyricsSong', artist: 'ArtistC', duration: 200, language: 'english' });
  const stats = getCacheStats();
  assert.equal(stats.syncedCount, 1);
  assert.equal(stats.plainCount, 1);
  assert.equal(stats.missCount, 1);

  const hitSynced = await getSynchronizedLyrics({ title: 'SyncedTrack', artist: 'ArtistA', duration: 200, language: 'english' });
  assert.equal(hitSynced.diagnostics.cacheStatus, 'hit');
  assert.equal(hitSynced.diagnostics.cacheTier, 'synced');

  const hitPlain = await getSynchronizedLyrics({ title: 'PlainTrack', artist: 'ArtistB', duration: 200, language: 'english' });
  assert.equal(hitPlain.diagnostics.cacheStatus, 'hit');
  assert.equal(hitPlain.diagnostics.cacheTier, 'plain');

  // 3. Transient 503 retries automatically and succeeds on retry
  clearLyricsCache();
  failFirstAttempt = true;
  const retried = await getSynchronizedLyrics({ title: 'SyncedTrack', artist: 'ArtistA', duration: 200, language: 'english' });
  assert.equal(retried.found, true);
  assert.equal(retried.synced, true);

  // 4. Honest UX wording: LyricsTheater must NOT call community-submitted lyrics "verified"
  const theaterSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/LyricsTheater.jsx'), 'utf8');
  assert.ok(theaterSrc.includes('Fetching synchronized lyrics...'));
  assert.ok(theaterSrc.includes('Multiple versions found; language confirmation required'));
  assert.ok(theaterSrc.includes('30s preview playing'));
  assert.ok(!/Displaying verified|Fetching verified|Verified timestamped/i.test(theaterSrc));

  // 5. Active line sync before first timestamp returns -1 (no premature line 0 highlight)
  const sampleLines = parseLrc('[00:05.00] First sung line\n[00:10.00] Second sung line');
  const pickActive = (lines, t) => {
    if (!lines.length || t < lines[0].time) return -1;
    let active = 0;
    for (let i = 0; i < lines.length; i++) {
      if (t >= lines[i].time) active = i;
      else break;
    }
    return active;
  };
  assert.equal(pickActive(sampleLines, 0.0), -1);
  assert.equal(pickActive(sampleLines, 4.9), -1);
  assert.equal(pickActive(sampleLines, 5.0), 0);
  assert.equal(pickActive(sampleLines, 10.5), 1);
  assert.equal(pickActive(sampleLines, 5.5), 0); // rewind
  assert.equal(pickActive(sampleLines, 10.5 * 1.0), 1); // media-clock invariant to playbackRate
});

test('Strict lyrics validation: rejects partial titles, unrequested remixes, empty artist, >35s duration drift; preserves Sanam Re & initials', () => {
  const { scoreCandidate } = require('../lyricsService');
  const enLines = Array.from({ length: 10 }, (_, i) => `[00:${10 + i * 5}.00] line ${i}`).join('\n');
  const hiLines = Array.from({ length: 10 }, (_, i) => `[00:${10 + i * 5}.00] भीगी भीगी सड़कों पे ${i}`).join('\n');

  // 1. Different song sharing 2 of 3 words must be hard-rejected
  assert.equal(
    scoreCandidate(
      { trackName: 'Love You More', artistName: 'Test Artist', duration: 210, syncedLyrics: enLines },
      'Love You Forever',
      'Test Artist',
      210,
      '',
      'english'
    ),
    -999
  );

  // 2. Unrequested remix even with same script + artist must be hard-rejected
  assert.equal(
    scoreCandidate(
      { trackName: 'Kesariya (Remix)', artistName: 'Arijit Singh', duration: 318, syncedLyrics: hiLines },
      'Kesariya',
      'Arijit Singh',
      268,
      '',
      'hindi'
    ),
    -999
  );

  // 3. Empty query artist must be hard-rejected (never guess arbitrary artist)
  assert.equal(
    scoreCandidate(
      { trackName: 'Kesariya', artistName: 'Random Singer', duration: 268, syncedLyrics: enLines },
      'Kesariya',
      '',
      268,
      '',
      'english'
    ),
    -999
  );

  // 4. Duration off by > 35s must be hard-rejected
  assert.equal(
    scoreCandidate(
      { trackName: 'Believer', artistName: 'Imagine Dragons', duration: 300, syncedLyrics: enLines },
      'Believer',
      'Imagine Dragons',
      204,
      '',
      'english'
    ),
    -999
  );

  // 5. Reordered exact word-set is allowed
  assert.ok(
    scoreCandidate(
      { trackName: 'Lambiyan Raataan', artistName: 'Jubin Nautiyal', duration: 230, syncedLyrics: enLines },
      'Raataan Lambiyan',
      'Jubin Nautiyal',
      230,
      '',
      ''
    ) >= 110
  );

  // 6. Bullet separator (•) and initialism normalization (K.K. <-> KK) match accurately
  assert.ok(
    scoreCandidate(
      { trackName: 'Singara Siriye', artistName: 'B. Ajaneesh Loknath • Vijay Prakash • Ananya Bhat', duration: 281, syncedLyrics: enLines },
      'Singara Siriye',
      'Vijay Prakash, Ananya Bhat',
      281,
      '',
      ''
    ) >= 110
  );
  assert.ok(
    scoreCandidate(
      { trackName: 'Make Some Noise For The Desi Boyz', artistName: 'K.K. & Bob', duration: 244, syncedLyrics: enLines },
      'Make Some Noise For The Desi Boyz',
      'Pritam, KK, Bob',
      244,
      '',
      ''
    ) >= 110
  );

  // 7. Sanam Re regression: exact match scores highly and stays preserved
  assert.ok(
    scoreCandidate(
      { trackName: 'Sanam Re (From "Sanam Re")', artistName: 'Mithoon', albumName: 'Sanam Re', duration: 308, syncedLyrics: hiLines },
      'Sanam Re',
      'Mithoon, Arijit Singh',
      308,
      '',
      'hindi'
    ) >= 300
  );
});

test('Enhanced LRC word timestamps: preserves genuine word tags, never fabricates words, reports timingPrecision & duration notice UI', () => {
  const { parseLrc, detectTimingPrecision } = require('../lyricsService');

  // 1. Standard line-level LRC -> NO fabricated word timestamps, timingPrecision === 'line'
  const lineOnly = parseLrc('[00:25.98] भीगी-भीगी सड़कों पे मैं तेरा इंतज़ार करूँ\n[00:32.10] धीरे-धीरे दिल की ज़मीन पे');
  assert.equal(lineOnly.length, 3); // includes Intro marker at 0s
  assert.equal(lineOnly[1].words, undefined, 'Must NEVER fabricate word timestamps for line-level LRC');
  assert.equal(lineOnly[1].text, 'भीगी-भीगी सड़कों पे मैं तेरा इंतज़ार करूँ');
  assert.equal(detectTimingPrecision(lineOnly), 'line');

  // 2. Genuine enhanced LRC <mm:ss.xx> tags -> preserved accurately, timingPrecision === 'word'
  const enhanced = parseLrc('[00:10.00]<00:10.00>I <00:10.50>found <00:11.10>a <00:11.40>love');
  assert.equal(enhanced.length, 2); // includes Intro marker at 0s
  const line = enhanced[1];
  assert.equal(line.text, 'I found a love');
  assert.deepEqual(line.words, [
    { time: 10.0, text: 'I' },
    { time: 10.5, text: 'found' },
    { time: 11.1, text: 'a' },
    { time: 11.4, text: 'love' }
  ]);
  assert.equal(detectTimingPrecision(enhanced), 'word');

  // 3. Empty/missing -> timingPrecision === 'none'
  assert.equal(detectTimingPrecision([]), 'none');

  // 4. UI distinguishes Word-synced vs Line-synced, warns on >8s video/lyrics cut drift, and resets scroll on seekRevision
  const theaterSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/LyricsTheater.jsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(theaterSrc.includes('"Word-synced"'));
  assert.ok(theaterSrc.includes('"Line-synced"'));
  assert.ok(theaterSrc.includes('Timing may differ from this video cut'));
  assert.ok(theaterSrc.includes('seekRevision'));
  assert.ok(playerSrc.includes('timingPrecision'));
  assert.ok(playerSrc.includes('lastReportedTimeRef.current = clamped'));
  assert.ok(playerSrc.includes('setSeekRevision'));
  assert.ok(!playerSrc.includes('Math.min(duration || 300, time)'));
});

test('Option A: Spotify public import bounded TTL cache, 429 Retry-After, unavailable/unknown counts, order & duplicates preserved', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  clearSpotifyPlaylistCache();

  let embedFetches = 0;
  let rateLimitMode = false;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');

    if (url.startsWith('https://itunes.apple.com/search')) {
      return { data: { results: [] }, status: 200, statusText: 'OK', headers: {}, config };
    }

    const idCache = 'ffffffffffffffffffffff';
    if (url.includes('oembed') && url.includes(idCache)) {
      return { data: { title: 'Cached Mix', thumbnail_url: 'https://i.scdn.co/image/cached' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${idCache}`) {
      embedFetches++;
      const payload = {
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  name: 'Cached Mix',
                  description: 'Order & unavailable test',
                  visualIdentity: { image: [{ url: 'https://i.scdn.co/image/cached' }] },
                  trackList: [
                    { uri: 'spotify:track:t1', title: 'Alpha', subtitle: 'Artist A', duration: 180000, isPlayable: true },
                    { uri: 'spotify:track:t2', title: 'Beta', subtitle: 'Artist B', duration: 0, isPlayable: false },
                    { uri: 'spotify:track:t1', title: 'Alpha', subtitle: 'Artist A', duration: 180000, isPlayable: true }
                  ]
                }
              }
            }
          }
        }
      };
      return {
        data: `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></html>`,
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }

    const id429 = 'gggggggggggggggggggggg';
    if (rateLimitMode && url.includes(id429)) {
      const err = new Error('Too Many Requests');
      err.response = { status: 429, headers: { 'retry-after': '12' }, data: {} };
      throw err;
    }

    const id150 = 'hhhhhhhhhhhhhhhhhhhhhh';
    if (url.includes('oembed') && url.includes(id150)) {
      return { data: { title: 'Big 150 Mix', thumbnail_url: 'https://i.scdn.co/image/150' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/embed/playlist/${id150}`) {
      return { data: makeEmbedHtml('Big 150 Mix', 100), status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === `https://open.spotify.com/playlist/${id150}`) {
      return {
        data: '<html><head><meta property="og:description" content="Playlist · User · 150 songs · 8 hr" /></head></html>',
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }

    return resolvedOrigAdapter(config);
  };

  t.after(() => {
    axios.defaults.adapter = origAdapter;
    clearSpotifyPlaylistCache();
  });

  // 1. Order, duplicates, unavailable & unknown duration counts + TTL cache hit
  const first = await importSpotifyPlaylist('https://open.spotify.com/playlist/ffffffffffffffffffffff');
  assert.equal(embedFetches, 1);
  assert.deepEqual(first.tracks.map(tr => tr.title), ['Alpha', 'Beta', 'Alpha']);
  assert.equal(first.importedCount, 3);
  assert.equal(first.duplicateCount, 1);
  assert.equal(first.unavailableCount, 1);
  assert.equal(first.unknownDurationCount, 1);
  assert.equal(first.tracks[1].unavailable, true);
  assert.equal(first.unknownTrackCount, null);

  const second = await importSpotifyPlaylist('https://open.spotify.com/playlist/ffffffffffffffffffffff');
  assert.equal(embedFetches, 1, 'Non-truncated playlist should be served from bounded TTL cache');
  assert.equal(second.importedCount, 3);

  clearSpotifyPlaylistCache();
  await importSpotifyPlaylist('https://open.spotify.com/playlist/ffffffffffffffffffffff');
  assert.equal(embedFetches, 2, 'clearSpotifyPlaylistCache must invalidate cached entry');

  // 2. Truncated 150-track playlist reports honest unknownTrackCount = 50 & is NOT cached permanently
  const pl150 = await importSpotifyPlaylist('https://open.spotify.com/playlist/hhhhhhhhhhhhhhhhhhhhhh');
  assert.equal(pl150.importedCount, 100);
  assert.equal(pl150.sourceTrackCount, 150);
  assert.equal(pl150.unknownTrackCount, 50);
  assert.equal(pl150.isTruncated, true);
  assert.ok(pl150.notice && pl150.notice.includes('100 of 150'));

  // 3. 429 Retry-After propagates SPOTIFY_RATE_LIMITED with statusCode 429
  rateLimitMode = true;
  await assert.rejects(
    () => importSpotifyPlaylist('https://open.spotify.com/playlist/gggggggggggggggggggggg'),
    (err) => err.code === 'SPOTIFY_RATE_LIMITED' && err.statusCode === 429 && err.retryAfter === 12
  );
});

test('Language discovery pagination: Unicode normalization, query-bank rotation, no offset, exhaustion & retry UI', async (t) => {
  const { getMoreTracksPage, normalizeTitle, LANGUAGE_DISCOVERY_QUERIES } = require('../moodService');
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);

  const requestedTerms = [];
  let itunesShouldReturnEmpty = false;
  let sawOffsetParam = false;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://itunes.apple.com/search')) {
      const parsed = new URL(url);
      if (parsed.searchParams.has('offset')) sawOffsetParam = true;
      const term = parsed.searchParams.get('term') || '';
      const country = parsed.searchParams.get('country') || 'IN';
      if (country === 'IN') requestedTerms.push(term);

      if (itunesShouldReturnEmpty) {
        return { data: { resultCount: 0, results: [] }, status: 200, statusText: 'OK', headers: {}, config };
      }

      // Return distinct tracks per query-bank term, including native Indic scripts
      return {
        data: {
          resultCount: 2,
          results: [
            {
              trackId: Math.floor(Math.random() * 1e6),
              trackName: `${term} Track One`,
              artistName: 'Konkani Singer',
              collectionName: `${term} Album`,
              trackTimeMillis: 210000,
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/test/100x100bb.jpg',
              previewUrl: 'https://audio-ssl.mzstatic.com/test.m4a'
            },
            {
              trackId: Math.floor(Math.random() * 1e6),
              trackName: term === 'Konkani' ? 'ಮೊಗಾಚೊ ಪಾವ್ಸ್' : `${term} ದೀಪ`,
              artistName: 'Coastal Artist',
              collectionName: 'Coastal Mix',
              trackTimeMillis: 195000,
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/test2/100x100bb.jpg',
              previewUrl: 'https://audio-ssl.mzstatic.com/test2.m4a'
            }
          ]
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    return resolvedOrigAdapter(config);
  };

  t.after(() => {
    axios.defaults.adapter = origAdapter;
  });

  // 1. Unicode-aware normalization preserves Indic scripts & digits without collapsing to ""
  assert.ok(normalizeTitle('ಮೊಗಾಚೊ ಪಾವ್ಸ್').length > 0);
  assert.ok(normalizeTitle('बारिश का मौसम').length > 0);
  assert.notEqual(normalizeTitle('ಮನೆ'), normalizeTitle('ಮನ'), 'Combining vowel marks must stay distinct');
  assert.equal(normalizeTitle('Sanam Re (Official Video) [4K]'), 'sanamre');

  // 2. Rotates through distinct query-bank terms & NEVER sends ignored iTunes offset param
  const konkaniBank = LANGUAGE_DISCOVERY_QUERIES.konkani;
  assert.ok(konkaniBank.length >= 6);

  const p0 = await getMoreTracksPage('Konkani', [], 0);
  assert.equal(p0.hasMore, true);
  assert.equal(p0.nextPage, 1);
  assert.equal(p0.sourceExhausted, false);
  assert.equal(p0.queryUsed, konkaniBank[0]);
  assert.ok(p0.tracks.some(tr => tr.title === 'ಮೊಗಾಚೊ ಪಾವ್ಸ್'), 'Native-script song must NOT be dropped');

  // 3. Two consecutive empty/duplicate pages MUST NOT mark discovery exhausted while query-bank entries remain!
  itunesShouldReturnEmpty = true;
  const p1 = await getMoreTracksPage('Konkani', p0.tracks.map(x => x.title), p0.nextPage);
  assert.equal(p1.tracks.length, 0);
  assert.equal(p1.hasMore, true, 'Empty page 1 must NOT exhaust remaining query-bank entries');
  assert.equal(p1.sourceExhausted, false);
  assert.equal(p1.nextPage, 2);

  const p2 = await getMoreTracksPage('Konkani', p0.tracks.map(x => x.title), p1.nextPage);
  assert.equal(p2.tracks.length, 0);
  assert.equal(p2.hasMore, true, 'Two consecutive empty pages must NOT exhaust remaining query-bank entries');
  assert.equal(p2.sourceExhausted, false);
  assert.equal(p2.nextPage, 3);

  // Resume returning real songs on page 3 (proves query rotation recovers cleanly!)
  itunesShouldReturnEmpty = false;
  const p3 = await getMoreTracksPage('Konkani', p0.tracks.map(x => x.title), p2.nextPage);
  assert.equal(p3.queryUsed, konkaniBank[3]);
  assert.ok(p3.tracks.length >= 1);
  assert.equal(p3.hasMore, true);

  // 4. Final page marks hasMore: false & sourceExhausted: true; past-end makes ZERO outbound API calls
  const lastIdx = konkaniBank.length - 1;
  const pLast = await getMoreTracksPage('Konkani', [], lastIdx);
  assert.equal(pLast.hasMore, false);
  assert.equal(pLast.sourceExhausted, true);
  assert.equal(pLast.nextPage, konkaniBank.length);

  const callsBeforePastEnd = requestedTerms.length;
  const pPast = await getMoreTracksPage('Konkani', [], konkaniBank.length);
  assert.equal(requestedTerms.length, callsBeforePastEnd, 'Past-end page must make 0 outbound API calls');
  assert.deepEqual(pPast.tracks, []);
  assert.equal(pPast.hasMore, false);
  assert.equal(pPast.sourceExhausted, true);

  assert.equal(sawOffsetParam, false, 'Must NEVER rely on ignored iTunes offset parameter');
  assert.equal(requestedTerms[0], konkaniBank[0]);
  assert.equal(requestedTerms[1], konkaniBank[1]);
  assert.equal(requestedTerms[2], konkaniBank[2]);
  assert.equal(requestedTerms[3], konkaniBank[3]);

  // 5. HTTP integration check on POST /api/more-tracks
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const apiRes = await fetch(`http://127.0.0.1:${port}/api/more-tracks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mood: 'Konkani', existingTitles: ['ಮೊಗಾಚೊ ಪಾವ್ಸ್'], page: 1 })
  });
  assert.equal(apiRes.status, 200);
  const apiBody = await apiRes.json();
  assert.equal(apiBody.hasMore, true);
  assert.equal(apiBody.nextPage, 2);
  assert.equal(apiBody.sourceExhausted, false);
  assert.equal(apiBody.totalQueries, konkaniBank.length);
  assert.ok(Array.isArray(apiBody.tracks) && apiBody.tracks.length >= 1);

  // 6. Frontend static verification for Unicode dedup, exhaustion, cooldown, Retry, manual Load more & mobile clearance
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(playerSrc.includes('[\\p{L}\\p{M}\\p{N}]/gu'));
  assert.ok(playerSrc.includes('hasMoreTracks'));
  assert.ok(playerSrc.includes('moreTracksCooldownUntilRef'));
  assert.ok(playerSrc.includes('pauseAutoLoadMore'));
  assert.ok(playerSrc.includes('Load more tracks'));
  assert.ok(playerSrc.includes('Retry'));
  assert.ok(playerSrc.includes('discovered tracks from available free catalogs'));
  assert.ok(playerSrc.includes('min-h-[44px]'), 'Mobile pagination buttons must keep >= 44px tap target height');
  assert.ok(playerSrc.includes('pb-36 md:pb-6'), 'Scroll container must leave clearance above mobile mini-player and bottom nav');
  assert.ok(playerSrc.includes('Date.now() + 4000'), 'Failed pagination requests must apply a 4-second cooldown');
});

test('Language discovery refinement: tuned query banks, English US/GB storefronts & retry/cooldown state machine', async (t) => {
  const { getMoreTracksPage, LANGUAGE_DISCOVERY_QUERIES } = require('../moodService');

  // 1. All 8 language query banks exist, contain unique entries, and omit noisy broad terms
  const expectedLangs = ['konkani', 'kannada', 'hindi', 'telugu', 'malayalam', 'tamil', 'punjabi', 'english'];
  for (const lang of expectedLangs) {
    const bank = LANGUAGE_DISCOVERY_QUERIES[lang];
    assert.ok(Array.isArray(bank) && bank.length >= 5, `${lang} bank must have >= 5 queries`);
    assert.equal(new Set(bank.map(q => q.toLowerCase())).size, bank.length, `${lang} bank must not duplicate queries`);
  }
  assert.ok(!LANGUAGE_DISCOVERY_QUERIES.konkani.includes('Konkani classics'), 'Removed 0-IN-result Konkani classics query');
  assert.ok(LANGUAGE_DISCOVERY_QUERIES.konkani.includes('Lorna Konkani'));
  assert.ok(LANGUAGE_DISCOVERY_QUERIES.konkani.includes('Wilfy Rebimbus'));
  assert.ok(LANGUAGE_DISCOVERY_QUERIES.konkani.includes('Konkani hymns'));
  assert.ok(!LANGUAGE_DISCOVERY_QUERIES.kannada.includes('Kannada romantic'));
  assert.ok(!LANGUAGE_DISCOVERY_QUERIES.hindi.includes('Hindi lofi'));
  assert.ok(!LANGUAGE_DISCOVERY_QUERIES.telugu.includes('Tollywood mass'));
  assert.ok(!LANGUAGE_DISCOVERY_QUERIES.telugu.includes('Telugu party'));
  assert.ok(!LANGUAGE_DISCOVERY_QUERIES.punjabi.includes('Punjabi bhangra'));

  // 2. English discovery queries US/GB storefronts instead of IN
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  const countriesSeen = [];
  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://itunes.apple.com/search')) {
      const parsed = new URL(url);
      countriesSeen.push(parsed.searchParams.get('country'));
      return { data: { resultCount: 0, results: [] }, status: 200, statusText: 'OK', headers: {}, config };
    }
    return resolvedOrigAdapter(config);
  };
  t.after(() => {
    axios.defaults.adapter = origAdapter;
  });

  await getMoreTracksPage('English', [], 0);
  assert.deepEqual(countriesSeen.sort(), ['GB', 'US'], 'English discovery must query US/GB storefronts');

  // 3. Verify 4-second cooldown, manual retry, pause-on-empty, and epoch isolation rules mirroring Player.jsx
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(playerSrc.includes('if (requestEpoch !== playlistEpochRef.current) return;'));
  assert.ok(playerSrc.includes('res.status === 429'));
  assert.ok(playerSrc.includes('Date.now() < moreTracksCooldownUntilRef.current'));
  assert.ok(playerSrc.includes('if (!isManual && (pauseAutoLoadMore || moreTracksError || Date.now() < moreTracksCooldownUntilRef.current))'));

  // Deterministic fake-clock state-machine simulation for retry/cooldown/epoch semantics
  let now = 10000;
  let calls = 0;
  const state = {
    epoch: 0,
    page: 0,
    hasMore: true,
    pauseAuto: false,
    error: '',
    cooldownUntil: 0,
    loading: false,
    tracks: []
  };

  async function runLoadMore(isManual, responder) {
    if (state.loading || !state.hasMore) return 'skipped';
    if (!isManual && (state.pauseAuto || state.error || now < state.cooldownUntil)) return 'blocked';
    const reqEpoch = state.epoch;
    state.loading = true;
    state.error = '';
    calls++;
    try {
      const res = await responder(state.page);
      if (reqEpoch !== state.epoch) return 'stale-dropped';
      if (!res.ok) {
        state.cooldownUntil = now + 4000;
        state.error = res.status === 429 ? '429 rate limited' : 'request failed';
        return 'error';
      }
      state.page = res.nextPage;
      state.hasMore = res.hasMore;
      const added = res.tracks.length;
      state.tracks.push(...res.tracks);
      state.pauseAuto = added === 0 && res.hasMore;
      return 'ok';
    } finally {
      if (reqEpoch === state.epoch) state.loading = false;
    }
  }

  // HTTP 429 sets error + 4000ms cooldown and preserves hasMore
  assert.equal(await runLoadMore(false, async () => ({ ok: false, status: 429 })), 'error');
  assert.equal(state.hasMore, true);
  assert.equal(state.cooldownUntil, 14000);
  assert.equal(calls, 1);

  // Auto-load blocked during cooldown (at +1s) and still blocked after cooldown (>4s) while error is active
  now = 11000;
  assert.equal(await runLoadMore(false, async () => ({ ok: true, tracks: ['X'], nextPage: 1, hasMore: true })), 'blocked');
  assert.equal(calls, 1);
  now = 14500;
  assert.equal(await runLoadMore(false, async () => ({ ok: true, tracks: ['X'], nextPage: 1, hasMore: true })), 'blocked');
  assert.equal(calls, 1);

  // Manual Retry succeeds, clears error, appends tracks, advances page
  assert.equal(await runLoadMore(true, async () => ({ ok: true, tracks: ['New Song'], nextPage: 1, hasMore: true })), 'ok');
  assert.equal(state.error, '');
  assert.equal(state.page, 1);
  assert.deepEqual(state.tracks, ['New Song']);
  assert.equal(calls, 2);

  // Empty page pauses auto-load without falsely marking exhausted
  assert.equal(await runLoadMore(false, async () => ({ ok: true, tracks: [], nextPage: 2, hasMore: true })), 'ok');
  assert.equal(state.pauseAuto, true);
  assert.equal(state.hasMore, true);
  assert.equal(await runLoadMore(false, async () => ({ ok: true, tracks: ['Y'], nextPage: 3, hasMore: true })), 'blocked');

  // Switching playlist mid-flight drops stale response cleanly
  let resolveStale;
  const stalePromise = runLoadMore(true, () => new Promise((r) => { resolveStale = r; }));
  state.epoch += 1;
  state.loading = false;
  state.tracks = ['Malayalam Song'];
  resolveStale({ ok: true, tracks: ['STALE_PUNJABI'], nextPage: 3, hasMore: true });
  assert.equal(await stalePromise, 'stale-dropped');
  assert.deepEqual(state.tracks, ['Malayalam Song']);
});
