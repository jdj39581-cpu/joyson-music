const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const PROJECT_DIR = path.resolve(__dirname, '../..');
const STORE_PATH = path.join(PROJECT_DIR, 'server', 'data', 'store.json');

process.env.NODE_ENV = 'test';
require('dotenv').config({ path: path.join(PROJECT_DIR, '.env') });

const axios = require('axios');
const app = require('../index');

async function req(baseUrl, route, opts = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      ...(opts.headers || {})
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    redirect: 'manual'
  });
  const setCookie = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {}
  return { status: res.status, headers: res.headers, setCookie, text, json };
}

function mergeCookies(prev, setCookies) {
  const out = {};
  if (prev) {
    prev.split(';').forEach(kv => {
      const idx = kv.indexOf('=');
      if (idx > 0) out[kv.slice(0, idx).trim()] = kv.slice(idx + 1).trim();
    });
  }
  for (const c of (setCookies || [])) {
    const first = c.split(';')[0];
    const idx = first.indexOf('=');
    if (idx > 0) {
      const k = first.slice(0, idx).trim();
      const v = first.slice(idx + 1).trim();
      if (!v) delete out[k];
      else out[k] = v;
    }
  }
  return Object.entries(out).map(([k, v]) => `${k}=${v}`).join('; ');
}

test('Independent AuraBeat: Google Auth, Removed Spotify OAuth, Public Playlist Import, Mood, Lyrics & UI', async (t) => {
  const hadStore = fs.existsSync(STORE_PATH);
  const prevStore = hadStore ? fs.readFileSync(STORE_PATH, 'utf8') : null;
  const origGId = process.env.GOOGLE_CLIENT_ID;
  const origGSec = process.env.GOOGLE_CLIENT_SECRET;
  const origSpId = process.env.SPOTIFY_CLIENT_ID;
  const origSpSec = process.env.SPOTIFY_CLIENT_SECRET;
  const origYtKey = process.env.YOUTUBE_API_KEY;

  process.env.GOOGLE_CLIENT_ID = 'test_google_client.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test_google_secret';
  delete process.env.YOUTUBE_API_KEY;

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  let youtubeScrapeAttempted = false;
  let mockYtQuotaExceeded = false;

  let gProfile = {
    sub: 'google_sub_001',
    email: 'listener@gmail.com',
    email_verified: true,
    name: 'Listener One',
    picture: 'https://lh3.googleusercontent.com/listener1'
  };

  axios.defaults.adapter = async (config) => {
    const url = config.params
      ? `${config.url}${config.url.includes('?') ? '&' : '?'}${new URLSearchParams(config.params).toString()}`
      : config.url;

    // Mock Google OAuth endpoints
    if (url === 'https://oauth2.googleapis.com/token') {
      return { data: { access_token: 'g_tok_1' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return { data: gProfile, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      return {
        data: {
          aud: process.env.GOOGLE_CLIENT_ID,
          sub: gProfile.sub,
          email: gProfile.email,
          email_verified: String(Boolean(gProfile.email_verified)),
          name: gProfile.name,
          picture: gProfile.picture
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }

    // Mock public Spotify playlist: full success (oEmbed + embed tracks)
    if (url.includes('open.spotify.com/oembed') && url.includes('1111111111111111111111')) {
      return {
        data: {
          title: 'Public Indie Mix',
          thumbnail_url: 'https://i.scdn.co/image/public_indie',
          provider_name: 'Spotify'
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url === 'https://open.spotify.com/embed/playlist/1111111111111111111111') {
      const payload = {
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  name: 'Public Indie Mix',
                  visualIdentity: { image: [{ url: 'https://i.scdn.co/image/public_indie' }] },
                  trackList: [
                    {
                      uri: 'spotify:track:abc123',
                      title: 'Believer',
                      subtitle: 'Imagine Dragons',
                      duration: 204000
                    },
                    {
                      uri: 'spotify:track:def456',
                      title: 'Blinding Lights',
                      subtitle: 'The Weeknd',
                      duration: 200000
                    }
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

    // Mock public Spotify playlist: partial (oEmbed only, no exposed embed tracks)
    if (url.includes('open.spotify.com/oembed') && url.includes('2222222222222222222222')) {
      return {
        data: {
          title: 'Metadata Only Mix',
          thumbnail_url: 'https://i.scdn.co/image/meta_only',
          provider_name: 'Spotify'
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url === 'https://open.spotify.com/embed/playlist/2222222222222222222222') {
      return { data: '<html><body>No next data</body></html>', status: 200, statusText: 'OK', headers: {}, config };
    }

    // Mock public Spotify playlist: total failure (private/deleted)
    if (url.includes('3333333333333333333333')) {
      const err = new Error('Not found');
      err.response = { status: 404, data: 'Not Found' };
      throw err;
    }

    // Guard: fail test immediately if code ever tries to scrape YouTube HTML search results
    if (String(url).includes('youtube.com/results')) {
      youtubeScrapeAttempted = true;
      throw new Error('FORBIDDEN: YouTube HTML scraping detected!');
    }

    // Mock official YouTube Data API v3 search endpoint
    if (url.startsWith('https://www.googleapis.com/youtube/v3/search')) {
      if (mockYtQuotaExceeded) {
        const err = new Error('Request failed with status code 403');
        err.response = {
          status: 403,
          data: {
            error: {
              code: 403,
              message: 'The request cannot be completed because you have exceeded your quota.',
              errors: [{ reason: 'quotaExceeded' }]
            }
          }
        };
        throw err;
      }
      return {
        data: {
          items: [
            {
              id: { videoId: '7wtfhZwyrcc' },
              snippet: {
                title: 'Imagine Dragons - Believer (Official Music Video)',
                channelTitle: 'ImagineDragonsVEVO',
                thumbnails: { high: { url: 'https://i.ytimg.com/vi/7wtfhZwyrcc/hqdefault.jpg' } }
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

    // Mock iTunes search for artwork/previewUrl enrichment (no Spotify needed)
    if (url.startsWith('https://itunes.apple.com/search')) {
      if (url.includes('NoPreviewSong')) {
        return {
          data: {
            results: [
              {
                trackName: 'NoPreviewSong',
                artistName: 'Unknown',
                collectionName: 'Single',
                artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
                previewUrl: null,
                trackTimeMillis: 180000
              }
            ]
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config
        };
      }
      return {
        data: {
          results: [
            {
              trackName: 'Believer',
              artistName: 'Imagine Dragons',
              collectionName: 'Evolve',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
              previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/preview.m4a',
              trackTimeMillis: 204000
            }
          ]
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }

    // Mock LRCLIB synchronized lyrics response (requires >= 4 timestamped lines)
    if (url.startsWith('https://lrclib.net/api/')) {
      const lrclibItem = {
        id: 999,
        trackName: 'Believer',
        artistName: 'Imagine Dragons',
        albumName: 'Evolve',
        duration: 204,
        syncedLyrics: [
          '[00:07.50] First things first',
          '[00:10.00] Ima say all the words inside my head',
          '[00:13.50] Im fired up and tired of the way',
          '[00:17.00] That things have been oh ooh'
        ].join('\n')
      };
      return {
        data: url.startsWith('https://lrclib.net/api/get') ? lrclibItem : [lrclibItem],
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }

    // Mock Spotify Client Credentials unavailable (simulates free/restricted app)
    if (url === 'https://accounts.spotify.com/api/token') {
      const err = new Error('Spotify unavailable');
      err.response = { status: 403, data: { error: 'access_denied' } };
      throw err;
    }

    return resolvedOrigAdapter(config);
  };

  t.after(async () => {
    axios.defaults.adapter = origAdapter;
    if (origGId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origGId;
    if (origGSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = origGSec;
    if (origSpId === undefined) delete process.env.SPOTIFY_CLIENT_ID;
    else process.env.SPOTIFY_CLIENT_ID = origSpId;
    if (origSpSec === undefined) delete process.env.SPOTIFY_CLIENT_SECRET;
    else process.env.SPOTIFY_CLIENT_SECRET = origSpSec;
    if (origYtKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = origYtKey;
    await new Promise(resolve => server.close(resolve));
    if (hadStore) fs.writeFileSync(STORE_PATH, prevStore, 'utf8');
    else if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  // 1. Unauthorized private endpoint protection
  const unauthPref = await req(baseUrl, '/api/auth/preferences', { method: 'PATCH', body: { autoShowLyrics: false } });
  assert.equal(unauthPref.status, 401);

  // 2. Spotify config clearly declares independent mode (no OAuth, no Premium)
  const spCfg = await req(baseUrl, '/api/spotify/config');
  assert.equal(spCfg.status, 200);
  assert.equal(spCfg.json.oauthEnabled, false);
  assert.equal(spCfg.json.premiumRequired, false);
  assert.equal(spCfg.json.mode, 'public_import_only');

  // 3. Removed legacy Spotify OAuth / linking / Premium routes return 410 Gone JSON
  const removedRoutes = [
    ['GET', '/api/spotify/login'],
    ['GET', '/api/spotify/callback'],
    ['GET', '/callback'],
    ['POST', '/api/spotify/disconnect'],
    ['GET', '/api/spotify/token'],
    ['GET', '/api/spotify/user-playlists'],
    ['GET', '/api/spotify/saved-tracks'],
    ['GET', '/api/spotify/saved-albums'],
    ['POST', '/api/spotify/playlists/abc/items'],
    ['PUT', '/api/spotify/saved-tracks'],
    ['GET', '/api/spotify/devices'],
    ['PUT', '/api/spotify/transfer'],
    ['PUT', '/api/spotify/play'],
    ['POST', '/api/spotify/playlists/save']
  ];
  for (const [method, route] of removedRoutes) {
    const r = await req(baseUrl, route, { method, body: method !== 'GET' ? { test: 1 } : undefined });
    assert.equal(r.status, 410, `${method} ${route} must return 410 Gone`);
    assert.equal(r.json?.code, 'SPOTIFY_OAUTH_REMOVED');
    assert.equal(r.json?.oauthEnabled, false);
  }

  // 4. Google Sign-In auto-creates new user & session persists independently of Spotify
  const gLogin = await req(baseUrl, '/api/auth/google/login');
  assert.equal(gLogin.status, 302);
  const gState = new URL(gLogin.headers.get('location')).searchParams.get('state');
  const gCb = await req(baseUrl, `/api/auth/google/callback?code=g_code_1&state=${encodeURIComponent(gState)}`);
  assert.ok(gCb.headers.get('location').endsWith('#google_signed_in=1'));
  const userCookie = mergeCookies('', gCb.setCookie);

  const meRes = await req(baseUrl, '/api/auth/me', { cookie: userCookie });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json.authenticated, true);
  assert.equal(meRes.json.user.email, 'listener@gmail.com');
  assert.equal(meRes.json.spotify.connected, false);
  assert.equal(meRes.json.spotify.oauthEnabled, false);
  assert.equal(meRes.json.spotify.mode, 'independent');
  const userId = meRes.json.user.id;

  // 5. Logout & Returning Google Login keeps exact same account
  await req(baseUrl, '/api/auth/logout', { method: 'POST', cookie: userCookie });
  const gReturn = await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'valid_tok' } });
  assert.equal(gReturn.status, 200);
  assert.equal(gReturn.json.isNewUser, false);
  assert.equal(gReturn.json.user.id, userId);

  // 6. Existing password account with same email requires verified password ownership before Google link
  const collideEmail = 'collide_owner@gmail.com';
  await req(baseUrl, '/api/auth/signup', { method: 'POST', body: { name: 'Local Owner', email: collideEmail, password: 'OwnerPassword99' } });
  gProfile = { sub: 'google_sub_003', email: collideEmail, email_verified: true, name: 'Google Claim', picture: '' };
  const collideRes = await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'valid_tok_3' } });
  assert.equal(collideRes.status, 409);
  assert.equal(collideRes.json.code, 'GOOGLE_LINK_REQUIRED');
  const linkBad = await req(baseUrl, '/api/auth/google/link', { method: 'POST', body: { linkToken: collideRes.json.linkToken, password: 'wrong' } });
  assert.equal(linkBad.status, 401);
  const linkOk = await req(baseUrl, '/api/auth/google/link', { method: 'POST', body: { linkToken: collideRes.json.linkToken, password: 'OwnerPassword99' } });
  assert.equal(linkOk.status, 200);
  assert.equal(linkOk.json.user.authProvider, 'local+google');

  // 7. Production loopback GOOGLE_REDIRECT_URI safeguard
  const origGRedir = process.env.GOOGLE_REDIRECT_URI;
  process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1:4000/api/auth/google/callback';
  const prodGCfg = await req(baseUrl, '/api/auth/google/config', {
    headers: { host: 'joyson-music.onrender.com', 'x-forwarded-proto': 'https', referer: 'https://joyson-music.onrender.com/' }
  });
  assert.equal(prodGCfg.json.redirectUri, 'https://joyson-music.onrender.com/api/auth/google/callback');
  if (origGRedir === undefined) delete process.env.GOOGLE_REDIRECT_URI;
  else process.env.GOOGLE_REDIRECT_URI = origGRedir;

  // 8. Missing / unverified Google email & invalid OAuth state rejected safely
  gProfile = { sub: 'google_sub_noemail', email: '', email_verified: false, name: 'No Email', picture: '' };
  assert.equal((await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'no_email_tok' } })).status, 401);
  gProfile = { sub: 'google_sub_unverified', email: 'unverified@gmail.com', email_verified: false, name: 'Unverified', picture: '' };
  assert.equal((await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'unverified_tok' } })).status, 401);
  const badStateCb = await req(baseUrl, '/api/auth/google/callback?code=fake&state=invalid_state');
  assert.ok(badStateCb.headers.get('location').includes('google_error='));

  // 9. Phone-only account signup & login preserved
  const phoneSignup = await req(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { name: 'Phone Listener', phone: '+91 90000 12345', password: 'PhonePassword1' }
  });
  assert.equal(phoneSignup.status, 201);
  assert.equal(phoneSignup.json.user.authProvider, 'phone');
  const phoneLogin = await req(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { identifier: '+919000012345', password: 'PhonePassword1' }
  });
  assert.equal(phoneLogin.status, 200);

  // 10. Public Spotify playlist URL validation rejects invalid/non-playlist links
  const badUrls = [
    '',
    'not-a-url',
    'https://www.youtube.com/playlist?list=PL12345',
    'https://open.spotify.com/track/1111111111111111111111',
    'https://open.spotify.com/album/1111111111111111111111'
  ];
  for (const badUrl of badUrls) {
    const r = await req(baseUrl, '/api/spotify/import', { method: 'POST', body: { url: badUrl } });
    assert.equal(r.status, 400, `URL "${badUrl}" must return 400`);
    assert.equal(r.json?.code, 'INVALID_SPOTIFY_URL');
  }

  // 11. Public playlist import: success, partial (metadata only, zero fake tracks), and failure
  const impOk = await req(baseUrl, '/api/spotify/import', {
    method: 'POST',
    body: { url: 'https://open.spotify.com/playlist/1111111111111111111111?si=xyz' }
  });
  assert.equal(impOk.status, 200);
  assert.equal(impOk.json.playlist.title, 'Public Indie Mix');
  assert.equal(impOk.json.playlist.tracks.length, 2);
  assert.equal(impOk.json.playlist.partial, false);
  assert.equal(impOk.json.playlist.tracks[0].title, 'Believer');

  const impPartial = await req(baseUrl, '/api/spotify/import', {
    method: 'POST',
    body: { url: 'https://open.spotify.com/playlist/2222222222222222222222' }
  });
  assert.equal(impPartial.status, 200);
  assert.equal(impPartial.json.playlist.title, 'Metadata Only Mix');
  assert.equal(impPartial.json.playlist.tracks.length, 0);
  assert.equal(impPartial.json.playlist.partial, true);
  assert.ok(impPartial.json.playlist.notice && impPartial.json.playlist.notice.length > 10);

  const impFail = await req(baseUrl, '/api/spotify/import', {
    method: 'POST',
    body: { url: 'https://open.spotify.com/playlist/3333333333333333333333' }
  });
  assert.equal(impFail.status, 422);
  assert.equal(impFail.json.code, 'SPOTIFY_PLAYLIST_UNAVAILABLE');

  // 12. Independent audio playback, universal catalog search, AI mood & lyrics endpoints work without Spotify OAuth
  const audioRes = await req(baseUrl, '/api/track-audio?title=Believer&artist=Imagine%20Dragons');
  assert.equal(audioRes.status, 200);
  assert.ok(audioRes.json.previewUrl && audioRes.json.previewUrl.includes('itunes.apple.com'));

  const spSearchFallback = await req(baseUrl, '/api/spotify/search?q=Believer');
  assert.equal(spSearchFallback.status, 200);
  assert.equal(spSearchFallback.json.source, 'universal');
  assert.ok(Array.isArray(spSearchFallback.json.tracks) && spSearchFallback.json.tracks.length > 0);

  const lyricsRes = await req(baseUrl, '/api/lyrics?title=Believer&artist=Imagine%20Dragons');
  assert.equal(lyricsRes.status, 200);
  assert.equal(lyricsRes.json.found, true);
  assert.equal(lyricsRes.json.synced, true);
  assert.ok(lyricsRes.json.lyrics.length >= 2);

  const moodRes = await req(baseUrl, '/api/playlist', {
    method: 'POST',
    body: { mood: 'happy roadtrip' }
  });
  assert.equal(moodRes.status, 200);
  assert.ok(moodRes.json.vibeTitle);
  assert.ok(Array.isArray(moodRes.json.tracks) && moodRes.json.tracks.length > 0);

  // 12b. Official YouTube Data API v3 compliance (missing key, success, quota exceeded, ZERO HTML scraping)
  const ytCfgOff = await req(baseUrl, '/api/youtube/config');
  assert.equal(ytCfgOff.status, 200);
  assert.equal(ytCfgOff.json.enabled, false);

  const ytMissing = await req(baseUrl, '/api/candidate-videos?title=Believer&artist=Imagine%20Dragons');
  assert.equal(ytMissing.status, 200);
  assert.equal(ytMissing.json.available, false);
  assert.equal(ytMissing.json.reason, 'YOUTUBE_API_KEY_MISSING');
  assert.deepEqual(ytMissing.json.videoIds, []);
  assert.equal(ytMissing.json.videoId, null);

  process.env.YOUTUBE_API_KEY = 'test_youtube_key';
  const ytCfgOn = await req(baseUrl, '/api/youtube/config');
  assert.equal(ytCfgOn.json.enabled, true);

  const ytOk = await req(baseUrl, '/api/candidate-videos?title=Believer&artist=Imagine%20Dragons');
  assert.equal(ytOk.status, 200);
  assert.equal(ytOk.json.available, true);
  assert.equal(ytOk.json.videoId, '7wtfhZwyrcc');

  mockYtQuotaExceeded = true;
  const ytQuota = await req(baseUrl, '/api/candidate-videos?title=QuotaSong&artist=TestArtist');
  assert.equal(ytQuota.status, 200);
  assert.equal(ytQuota.json.available, false);
  assert.equal(ytQuota.json.reason, 'YOUTUBE_QUOTA_EXCEEDED');
  assert.deepEqual(ytQuota.json.videoIds, []);
  mockYtQuotaExceeded = false;
  delete process.env.YOUTUBE_API_KEY;

  // Missing iTunes preview handled honestly with previewUrl: null
  const noPreviewRes = await req(baseUrl, '/api/track-audio?title=NoPreviewSong&artist=Unknown');
  assert.equal(noPreviewRes.status, 200);
  assert.equal(noPreviewRes.json.previewUrl, null);

  assert.equal(youtubeScrapeAttempted, false, 'Must NEVER scrape YouTube HTML search results');

  // 13. Production build exists, uses visible official YouTube player, and contains zero secrets
  const distHtml = path.join(PROJECT_DIR, 'client', 'dist', 'index.html');
  assert.ok(fs.existsSync(distHtml), 'Built client/dist/index.html must exist');
  const assetsDir = path.join(PROJECT_DIR, 'client', 'dist', 'assets');
  let sawOfficialYtPlayer = false;
  for (const file of fs.readdirSync(assetsDir)) {
    const txt = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    if (process.env.SPOTIFY_CLIENT_SECRET) assert.ok(!txt.includes(process.env.SPOTIFY_CLIENT_SECRET));
    assert.ok(!txt.includes('test_google_secret'));
    assert.ok(!txt.includes('test_youtube_key'));
    assert.ok(!txt.includes('Connect Official Spotify Account'));
    assert.ok(!txt.includes('full-song-audio-engine'), 'Hidden 1x1 YouTube audio engine must be removed');
    if (txt.includes('official-youtube-player')) sawOfficialYtPlayer = true;
  }
  assert.ok(sawOfficialYtPlayer, 'Built bundle must contain official visible YouTube player');

  // 14. Async Chrome headless DOM smoke test on desktop (1440x900) and mobile (390x844)
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (process.platform === 'win32' && fs.existsSync(chromePath)) {
    const os = require('node:os');
    const { spawn } = require('node:child_process');
    const checkViewport = (size) => new Promise((resolve) => {
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurabeat-test-'));
      const proc = spawn(chromePath, [
        '--headless=new', '--disable-gpu', '--no-sandbox',
        '--disable-extensions', '--disable-dev-shm-usage',
        `--user-data-dir=${userDataDir}`,
        `--window-size=${size}`,
        '--dump-dom', baseUrl
      ], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const cleanup = () => {
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
      };
      const timer = setTimeout(() => { proc.kill(); cleanup(); resolve({ status: -1, stdout, stderr }); }, 20000);
      proc.stdout.on('data', d => { stdout += d.toString(); });
      proc.stderr.on('data', d => { stderr += d.toString(); });
      proc.on('close', status => { clearTimeout(timer); cleanup(); resolve({ status, stdout, stderr }); });
    });

    const domDesk = await checkViewport('1440,900');
    assert.equal(domDesk.status, 0, `Desktop Chrome failed (${domDesk.status}): ${domDesk.stderr.slice(0, 300)}`);
    assert.ok(domDesk.stdout.includes('AuraBeat'));
    assert.ok(domDesk.stdout.includes('Import Playlist') || domDesk.stdout.includes('No Spotify Premium Needed'));
    assert.ok(!domDesk.stdout.includes('Connect Official Spotify Account'));
    assert.ok(!domDesk.stdout.includes('Connect Your Real Spotify Account'));
    assert.ok(!domDesk.stdout.includes('No Spotify account found'));
    assert.ok(!domDesk.stdout.includes('AuraBeat Encountered an Error'));

    const domMob = await checkViewport('390,844');
    assert.equal(domMob.status, 0, `Mobile Chrome failed (${domMob.status}): ${domMob.stderr.slice(0, 300)}`);
    assert.ok(domMob.stdout.includes('AuraBeat'));
    assert.ok(!domMob.stdout.includes('AuraBeat Encountered an Error'));
    assert.ok(!domMob.stdout.includes('Connect Official Spotify Account'));
  }
});
