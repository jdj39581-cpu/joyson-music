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

test('Google Auth, Separate Spotify Account Linking, Encryption, & Playlists Integration', async (t) => {
  const hadStore = fs.existsSync(STORE_PATH);
  const prevStore = hadStore ? fs.readFileSync(STORE_PATH, 'utf8') : null;
  const origGId = process.env.GOOGLE_CLIENT_ID;
  const origGSec = process.env.GOOGLE_CLIENT_SECRET;
  const origSpId = process.env.SPOTIFY_CLIENT_ID;
  const origSpSec = process.env.SPOTIFY_CLIENT_SECRET;
  const origSpRedir = process.env.SPOTIFY_REDIRECT_URI;

  process.env.GOOGLE_CLIENT_ID = 'test_google_client.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test_google_secret';
  process.env.SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || 'test_spotify_client';
  process.env.SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET || 'test_spotify_secret';
  process.env.SPOTIFY_REDIRECT_URI = 'https://joyson-music.onrender.com/api/spotify/callback';

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  let gProfile = {
    sub: 'google_sub_001',
    email: 'listener@gmail.com',
    email_verified: true,
    name: 'Listener One',
    picture: 'https://lh3.googleusercontent.com/listener1'
  };
  let spProfile = {
    id: 'spotify_user_001',
    display_name: 'Spotify Listener',
    email: 'different_sp@outlook.com',
    product: 'premium',
    images: [{ url: 'https://i.scdn.co/image/sp1' }],
    followers: { total: 14 }
  };
  let triggerExpiredOnce = true;
  let mockSpotify403 = null;

  axios.defaults.adapter = async (config) => {
    const url = config.params
      ? `${config.url}${config.url.includes('?') ? '&' : '?'}${new URLSearchParams(config.params).toString()}`
      : config.url;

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
    if (url === 'https://accounts.spotify.com/api/token') {
      const bodyStr = String(config.data || '');
      if (bodyStr.includes('refresh_token')) {
        return {
          data: { access_token: 'sp_rotated_token', refresh_token: 'sp_rotated_refresh', expires_in: 3600 },
          status: 200,
          statusText: 'OK',
          headers: {},
          config
        };
      }
      return {
        data: {
          access_token: 'sp_initial_token_PLAINTEXT_CHECK',
          refresh_token: 'sp_initial_refresh_PLAINTEXT_CHECK',
          expires_in: 3600,
          scope: 'user-read-private playlist-read-private playlist-read-collaborative user-library-read'
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url === 'https://api.spotify.com/v1/me') {
      if (mockSpotify403) {
        const err = new Error('Request failed with status code 403');
        err.response = { status: 403, data: mockSpotify403 };
        throw err;
      }
      return { data: spProfile, status: 200, statusText: 'OK', headers: {}, config };
    }
    if (url.startsWith('https://api.spotify.com/v1/me/playlists') && config.method === 'get') {
      const auth = config.headers?.Authorization || '';
      if (triggerExpiredOnce && auth.includes('sp_initial_token_PLAINTEXT_CHECK')) {
        triggerExpiredOnce = false;
        const err = new Error('Token expired');
        err.response = { status: 401, data: { error: { status: 401, message: 'Expired' } } };
        throw err;
      }
      return {
        data: {
          items: [
            {
              id: 'real_pl_1',
              name: 'My Real Roadtrip Mix',
              description: 'Personal Spotify Playlist',
              owner: { display_name: 'Spotify Listener' },
              public: false,
              collaborative: true,
              images: [{ url: 'https://i.scdn.co/image/roadtrip' }],
              items: { total: 2 },
              external_urls: { spotify: 'https://open.spotify.com/playlist/real_pl_1' }
            }
          ],
          next: null
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url.startsWith('https://api.spotify.com/v1/me/tracks')) {
      return {
        data: { items: [], next: null },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url.startsWith('https://api.spotify.com/v1/playlists/real_pl_1/items')) {
      return {
        data: {
          items: [
            {
              item: {
                id: 'trk_1',
                name: 'Starboy',
                duration_ms: 230000,
                explicit: true,
                artists: [{ name: 'The Weeknd' }],
                album: { name: 'Starboy', images: [{ url: 'https://i.scdn.co/image/sb' }] }
              }
            }
          ],
          next: null
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (url === 'https://api.spotify.com/v1/playlists/real_pl_1') {
      return {
        data: {
          id: 'real_pl_1',
          name: 'My Real Roadtrip Mix',
          description: 'Personal Spotify Playlist',
          images: [{ url: 'https://i.scdn.co/image/roadtrip' }],
          owner: { display_name: 'Spotify Listener' }
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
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
    if (origSpRedir === undefined) delete process.env.SPOTIFY_REDIRECT_URI;
    else process.env.SPOTIFY_REDIRECT_URI = origSpRedir;
    await new Promise(resolve => server.close(resolve));
    if (hadStore) fs.writeFileSync(STORE_PATH, prevStore, 'utf8');
    else if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  // 1. Unauthorized private endpoint protection
  const unauthPref = await req(baseUrl, '/api/auth/preferences', { method: 'PATCH', body: { autoShowLyrics: false } });
  assert.equal(unauthPref.status, 401);

  // 2. Render production redirect URI preservation check
  const prodLogin = await req(baseUrl, '/api/spotify/login', {
    headers: {
      host: 'joyson-music.onrender.com',
      'x-forwarded-proto': 'https',
      referer: 'https://joyson-music.onrender.com/'
    }
  });
  assert.equal(prodLogin.status, 302);
  const prodAuthUrl = new URL(prodLogin.headers.get('location'));
  assert.equal(prodAuthUrl.searchParams.get('redirect_uri'), 'https://joyson-music.onrender.com/api/spotify/callback');

  // 3. Google Sign-In auto-creates new user & My Account shows user cleanly even without Spotify
  const gLogin = await req(baseUrl, '/api/auth/google/login');
  assert.equal(gLogin.status, 302);
  const gState = new URL(gLogin.headers.get('location')).searchParams.get('state');
  const gCb = await req(baseUrl, `/api/auth/google/callback?code=g_code_1&state=${encodeURIComponent(gState)}`);
  assert.ok(gCb.headers.get('location').endsWith('#google_signed_in=1'));
  const userCookie = mergeCookies('', gCb.setCookie);

  const meBeforeSpotify = await req(baseUrl, '/api/auth/me', { cookie: userCookie });
  assert.equal(meBeforeSpotify.status, 200);
  assert.equal(meBeforeSpotify.json.authenticated, true);
  assert.equal(meBeforeSpotify.json.user.email, 'listener@gmail.com');
  assert.equal(meBeforeSpotify.json.spotify.connected, false);
  const userId = meBeforeSpotify.json.user.id;

  // 4. Logout & Returning Google Login keeps exact same account
  await req(baseUrl, '/api/auth/logout', { method: 'POST', cookie: userCookie });
  const gReturn = await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'valid_tok' } });
  assert.equal(gReturn.status, 200);
  assert.equal(gReturn.json.isNewUser, false);
  assert.equal(gReturn.json.user.id, userId);
  const authCookie = mergeCookies('', gReturn.setCookie);

  // 5. Connect real Spotify account separately -> linked to Google user with AES-256-GCM encryption
  const spLogin = await req(baseUrl, `/api/spotify/login?redirect_uri=${encodeURIComponent(baseUrl + '/api/spotify/callback')}`, { cookie: authCookie });
  const spState = new URL(spLogin.headers.get('location')).searchParams.get('state');
  const spCb = await req(baseUrl, `/api/spotify/callback?code=sp_code_1&state=${encodeURIComponent(spState)}`, { cookie: authCookie });
  assert.equal(spCb.status, 302);
  assert.ok(spCb.headers.get('location').endsWith('#spotify_connected=1'));

  const meAfterSpotify = await req(baseUrl, '/api/auth/me', { cookie: authCookie });
  assert.equal(meAfterSpotify.json.spotify.connected, true);
  assert.equal(meAfterSpotify.json.spotify.spotifyAccountId, 'spotify_user_001');
  assert.equal(meAfterSpotify.json.spotify.profile.displayName, 'Spotify Listener');

  const diskData = fs.readFileSync(STORE_PATH, 'utf8');
  assert.ok(!diskData.includes('sp_initial_token_PLAINTEXT_CHECK'));
  assert.ok(!diskData.includes('sp_initial_refresh_PLAINTEXT_CHECK'));
  assert.ok(diskData.includes('enc:v1:'));

  // 6. Fetch real playlists (triggers automatic 401 refresh + rotation) & fetch playlist tracks
  const plsRes = await req(baseUrl, '/api/spotify/user-playlists?refresh=1', { cookie: authCookie });
  assert.equal(plsRes.status, 200);
  assert.equal(plsRes.json.playlists.length, 1);
  assert.equal(plsRes.json.playlists[0].title, 'My Real Roadtrip Mix');
  assert.equal(plsRes.json.playlists[0].trackCount, 2);

  const plTracksRes = await req(baseUrl, '/api/spotify/playlist/real_pl_1', { cookie: authCookie });
  assert.equal(plTracksRes.status, 200);
  assert.equal(plTracksRes.json.playlist.tracks[0].title, 'Starboy');
  assert.equal(plTracksRes.json.playlist.tracks[0].explicit, true);

  // 7. Disconnect Spotify safely while keeping Google AuraBeat session signed in
  const discRes = await req(baseUrl, '/api/spotify/disconnect', { method: 'POST', cookie: authCookie });
  assert.equal(discRes.status, 200);
  const meAfterDisc = await req(baseUrl, '/api/auth/me', { cookie: authCookie });
  assert.equal(meAfterDisc.json.authenticated, true);
  assert.equal(meAfterDisc.json.user.id, userId);
  assert.equal(meAfterDisc.json.spotify.connected, false);

  // 8. Reconnect Spotify as User 1, then ensure User 2 cannot link the SAME Spotify account ID
  const spLoginRe = await req(baseUrl, `/api/spotify/login?redirect_uri=${encodeURIComponent(baseUrl + '/api/spotify/callback')}`, { cookie: authCookie });
  const spStateRe = new URL(spLoginRe.headers.get('location')).searchParams.get('state');
  await req(baseUrl, `/api/spotify/callback?code=sp_code_re&state=${encodeURIComponent(spStateRe)}`, { cookie: authCookie });

  gProfile = { sub: 'google_sub_002', email: 'other@gmail.com', email_verified: true, name: 'Listener Two', picture: '' };
  const gLogin2 = await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'valid_tok_2' } });
  const cookie2 = mergeCookies('', gLogin2.setCookie);
  const spLogin2 = await req(baseUrl, `/api/spotify/login?redirect_uri=${encodeURIComponent(baseUrl + '/api/spotify/callback')}`, { cookie: cookie2 });
  const spState2 = new URL(spLogin2.headers.get('location')).searchParams.get('state');
  const spCb2 = await req(baseUrl, `/api/spotify/callback?code=sp_code_2&state=${encodeURIComponent(spState2)}`, { cookie: cookie2 });
  assert.ok(decodeURIComponent(spCb2.headers.get('location')).includes('already linked'));

  // 9. Existing password account with same email requires verified password ownership before Google link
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

  // 9b. Production loopback env var safeguard & untrusted query param rejection
  const origGRedir = process.env.GOOGLE_REDIRECT_URI;
  process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1:4000/api/auth/google/callback';
  const prodGCfg = await req(baseUrl, '/api/auth/google/config', {
    headers: { host: 'joyson-music.onrender.com', 'x-forwarded-proto': 'https', referer: 'https://joyson-music.onrender.com/' }
  });
  assert.equal(prodGCfg.json.redirectUri, 'https://joyson-music.onrender.com/api/auth/google/callback');
  if (origGRedir === undefined) delete process.env.GOOGLE_REDIRECT_URI;
  else process.env.GOOGLE_REDIRECT_URI = origGRedir;

  const untrustedSpLogin = await req(baseUrl, '/api/spotify/login?redirect_uri=https://evil.example/cb', {
    headers: { host: 'joyson-music.onrender.com', 'x-forwarded-proto': 'https', referer: 'https://joyson-music.onrender.com/' }
  });
  assert.equal(
    new URL(untrustedSpLogin.headers.get('location')).searchParams.get('redirect_uri'),
    'https://joyson-music.onrender.com/api/spotify/callback'
  );

  // 9c. Missing / unverified Google email & invalid OAuth state rejected safely
  gProfile = { sub: 'google_sub_noemail', email: '', email_verified: false, name: 'No Email', picture: '' };
  const missingEmailRes = await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'no_email_tok' } });
  assert.equal(missingEmailRes.status, 401);
  gProfile = { sub: 'google_sub_unverified', email: 'unverified@gmail.com', email_verified: false, name: 'Unverified', picture: '' };
  const unverifiedRes = await req(baseUrl, '/api/auth/google', { method: 'POST', body: { credential: 'unverified_tok' } });
  assert.equal(unverifiedRes.status, 401);
  const badStateCb = await req(baseUrl, '/api/auth/google/callback?code=fake&state=invalid_state');
  assert.ok(badStateCb.headers.get('location').includes('google_error='));

  // 9d. Phone-only account signup & login preserved alongside Google Sign-In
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

  // 9e. Spotify 403 preserves exact Spotify error reason & never breaks Google session
  mockSpotify403 = 'User not registered in the Developer Dashboard';
  const sp403Login = await req(baseUrl, `/api/spotify/login?redirect_uri=${encodeURIComponent(baseUrl + '/api/spotify/callback')}`, { cookie: authCookie });
  const sp403State = new URL(sp403Login.headers.get('location')).searchParams.get('state');
  const sp403Cb = await req(baseUrl, `/api/spotify/callback?code=sp_403&state=${encodeURIComponent(sp403State)}`, { cookie: authCookie });
  const sp403Loc = decodeURIComponent(sp403Cb.headers.get('location'));
  assert.ok(sp403Loc.includes('403') && sp403Loc.includes('User not registered in the Developer Dashboard'));
  assert.ok(!sp403Loc.includes('google_error='));
  const meStillGoogle = await req(baseUrl, '/api/auth/me', { cookie: authCookie });
  assert.equal(meStillGoogle.json.authenticated, true);
  assert.equal(meStillGoogle.json.user.id, userId);

  // 9f. Mid-OAuth AuraBeat session switch rejected safely
  mockSpotify403 = null;
  const spSwitchLogin = await req(baseUrl, `/api/spotify/login?redirect_uri=${encodeURIComponent(baseUrl + '/api/spotify/callback')}`, { cookie: authCookie });
  const spSwitchState = new URL(spSwitchLogin.headers.get('location')).searchParams.get('state');
  const spSwitchCb = await req(baseUrl, `/api/spotify/callback?code=sp_sw&state=${encodeURIComponent(spSwitchState)}`, { cookie: cookie2 });
  assert.ok(decodeURIComponent(spSwitchCb.headers.get('location')).includes('AuraBeat account changed'));

  // 10. Production build exists and contains zero secrets
  const distHtml = path.join(PROJECT_DIR, 'client', 'dist', 'index.html');
  assert.ok(fs.existsSync(distHtml), 'Built client/dist/index.html must exist');
  const assetsDir = path.join(PROJECT_DIR, 'client', 'dist', 'assets');
  for (const file of fs.readdirSync(assetsDir)) {
    const txt = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    if (process.env.SPOTIFY_CLIENT_SECRET) assert.ok(!txt.includes(process.env.SPOTIFY_CLIENT_SECRET));
    assert.ok(!txt.includes('test_google_secret'));
  }

  // 11. Async Chrome headless DOM smoke test of rendered Google login & Connect Spotify UI (never spawnSync!)
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (process.platform === 'win32' && fs.existsSync(chromePath)) {
    const { spawn } = require('node:child_process');
    const checkViewport = (size) => new Promise((resolve) => {
      const proc = spawn(chromePath, [
        '--headless=new', '--disable-gpu', '--no-sandbox',
        `--window-size=${size}`, '--virtual-time-budget=5000',
        '--dump-dom', baseUrl
      ], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      const timer = setTimeout(() => { proc.kill(); resolve({ status: -1, stdout }); }, 15000);
      proc.stdout.on('data', d => { stdout += d.toString(); });
      proc.on('close', status => { clearTimeout(timer); resolve({ status, stdout }); });
    });
    const domDesk = await checkViewport('1440,900');
    assert.equal(domDesk.status, 0);
    assert.ok(domDesk.stdout.includes('AuraBeat') && domDesk.stdout.includes('Connect Spotify'));
    assert.ok(!domDesk.stdout.includes('AuraBeat Encountered an Error'));
    assert.ok(!domDesk.stdout.includes('No Spotify account found'));
    const domMob = await checkViewport('390,844');
    assert.equal(domMob.status, 0);
    assert.ok(domMob.stdout.includes('AuraBeat'));
    assert.ok(!domMob.stdout.includes('AuraBeat Encountered an Error'));
  }
});
