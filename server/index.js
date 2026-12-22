// server/index.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const axios = require('axios');
const crypto = require('crypto');
const os = require('os');
const path = require('path');

const {
  analyzeMoodAndRecommend,
  getMoreTracks,
  getCandidateVideoIds,
  fetchRealTrackAudio,
  fetchTrackLyrics,
  searchUniversalMusicCatalog
} = require('./moodService');

const {
  getAccessToken,
  importSpotifyPlaylist,
  getSpotifyPlaylist,
  getSpotifyAuthUrl,
  handleSpotifyCallback,
  getUserSpotifyProfile,
  getUserSpotifyPlaylists,
  getUserSavedTracks,
  getUserSavedAlbums,
  refreshUserAccessToken,
  searchSpotifyTracks,
  searchSpotifyCatalog,
  addTracksToSpotifyPlaylist,
  saveSpotifyTracksForUser,
  getUserSpotifyDevices,
  transferSpotifyPlayback,
  createAndPopulateSpotifyPlaylist,
  SPOTIFY_SCOPES
} = require('./spotify');

const {
  verifyPassword,
  createUser,
  findUserByEmail,
  findUserByIdentifier,
  findUserById,
  resolveGoogleAuth,
  linkGoogleToVerifiedUser,
  updateUserPreferences,
  getSessionContext,
  issueUserSessionCookie,
  issueGuestSessionCookie,
  clearUserSessionCookie,
  getSpotifyConnection,
  setSpotifyConnection,
  clearSpotifyConnection,
  toSafeUser,
  toSafeSpotify
} = require('./userStore');

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: true, credentials: true }));
app.use(bodyParser.json({ limit: '2mb' }));

// Lightweight sliding-window rate limiter protecting Auth & Spotify API routes
function createRateLimiter({ windowMs = 60 * 1000, max = 90, skipPaths = [] }) {
  const hits = new Map();
  return (req, res, next) => {
    if (process.env.NODE_ENV === 'test' || skipPaths.includes(req.path)) return next();
    const now = Date.now();
    if (hits.size > 2000) hits.clear();
    const key = req.ip || 'unknown';
    const entry = hits.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + windowMs;
    }
    entry.count++;
    hits.set(key, entry);
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `Too many requests. Please wait ${retryAfter}s and try again.`,
        code: 'RATE_LIMITED',
        retryAfter
      });
    }
    next();
  };
}

app.use('/api/auth', createRateLimiter({ windowMs: 60 * 1000, max: 50, skipPaths: ['/me'] }));
app.use('/api/spotify', createRateLimiter({ windowMs: 60 * 1000, max: 120 }));

// Short-TTL (60s) per-user cache for Spotify user-playlists to avoid redundant API hits
const userSpotifyPlaylistsCache = new Map();
function invalidateUserPlaylistCache(ctxKey) {
  const cacheId = ctxKey?.userId || ctxKey?.guestId;
  if (cacheId) userSpotifyPlaylistsCache.delete(cacheId);
}

// Static assets & React dist serving
const distPath = path.join(__dirname, '../client/dist');
app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true }));
app.use(express.static(distPath));

// Proactively warm up app client token if credentials exist
getAccessToken().catch(e => console.warn('Spotify initial auth check:', e.message));

// Short-lived CSRF OAuth state stores (10 min TTL)
const pendingSpotifyStates = new Map();
const pendingGoogleStates = new Map();
const pendingGoogleLinks = new Map();

function prunePendingStates(map) {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [k, v] of map.entries()) {
    if (!v || v.createdAt < cutoff) map.delete(k);
  }
}

function getBaseUrl(req) {
  const referer = req.headers['referer'] || req.headers['origin'] || '';
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch (e) {}
  }

  const host = req.get('host') || '';
  const protoHeader = req.headers['x-forwarded-proto'];
  const protocol = protoHeader
    ? protoHeader.split(',')[0].trim()
    : ((host.includes('localhost') || host.includes('127.0.0.1')) ? 'http' : (req.protocol || 'https'));

  return `${protocol}://${host || 'joyson-music.onrender.com'}`;
}

function isLoopbackUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(urlStr.trim());
}

function resolveSpotifyRedirectUri(req) {
  const baseUrl = getBaseUrl(req);
  const isLocal = isLoopbackUrl(baseUrl);
  const envUri = process.env.SPOTIFY_REDIRECT_URI?.trim() || '';

  if (!isLocal) {
    if (envUri && !isLoopbackUrl(envUri)) {
      return envUri;
    }
    if (envUri && isLoopbackUrl(envUri)) {
      console.warn(`Ignoring loopback SPOTIFY_REDIRECT_URI (${envUri}) on non-local host (${baseUrl}).`);
    }
    return `${baseUrl}/api/spotify/callback`;
  }

  if (req?.query?.redirect_uri && typeof req.query.redirect_uri === 'string') {
    const candidate = req.query.redirect_uri.trim();
    if (isLoopbackUrl(candidate)) {
      return candidate;
    }
  }
  return `${baseUrl}/api/spotify/callback`;
}

function resolveGoogleRedirectUri(req) {
  const baseUrl = getBaseUrl(req);
  const isLocal = isLoopbackUrl(baseUrl);
  const envUri = process.env.GOOGLE_REDIRECT_URI?.trim() || '';

  if (!isLocal) {
    if (envUri && !isLoopbackUrl(envUri)) {
      return envUri;
    }
    if (envUri && isLoopbackUrl(envUri)) {
      console.warn(`Ignoring loopback GOOGLE_REDIRECT_URI (${envUri}) on non-local host (${baseUrl}).`);
    }
    return `${baseUrl}/api/auth/google/callback`;
  }

  return `${baseUrl}/api/auth/google/callback`;
}

/**
 * Resolve & auto-refresh Spotify user access token for the current session
 */
async function getValidUserSpotifyToken(sessionCtx, forceRefresh = false) {
  const ctxKey = { userId: sessionCtx.user?.id || null, guestId: sessionCtx.guestId || null };
  const conn = getSpotifyConnection(ctxKey);
  if (!conn || !conn.connected || !conn.accessToken) return null;

  const isExpiring = forceRefresh || (conn.expiresAt && Date.now() >= conn.expiresAt - 60 * 1000);
  if (isExpiring && conn.refreshToken) {
    try {
      const refreshed = await refreshUserAccessToken(conn.refreshToken);
      const updated = setSpotifyConnection(ctxKey, {
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token || conn.refreshToken,
        expiresAt: Date.now() + ((refreshed.expires_in || 3600) * 1000),
        scope: refreshed.scope || conn.scope,
        profile: conn.profile
      });
      return updated?.accessToken || refreshed.access_token;
    } catch (err) {
      console.warn('Spotify token refresh failed:', err.response?.data || err.message);
      if (forceRefresh) {
        clearSpotifyConnection(ctxKey);
        return null;
      }
    }
  }
  return conn.accessToken;
}

/**
 * Helper to execute a Spotify user API function with automatic 401 refresh & retry
 */
async function withUserSpotifyToken(req, res, fn) {
  const sessionCtx = getSessionContext(req, res, false);
  const bearerHeader = req.headers['authorization'];
  const fallbackHeaderToken = (bearerHeader && bearerHeader.startsWith('Bearer ')) ? bearerHeader.slice(7) : null;

  let token = await getValidUserSpotifyToken(sessionCtx, false);
  if (!token) token = fallbackHeaderToken;
  if (!token) {
    const err = new Error('Spotify account is not connected.');
    err.statusCode = 401;
    err.code = 'SPOTIFY_NOT_CONNECTED';
    throw err;
  }

  try {
    return await fn(token, sessionCtx);
  } catch (err) {
    const status = err.response?.status || err.statusCode;
    if (status === 401) {
      const freshToken = await getValidUserSpotifyToken(sessionCtx, true);
      if (freshToken && freshToken !== token) {
        return await fn(freshToken, sessionCtx);
      }
      const expiredErr = new Error('Spotify session expired. Please reconnect your Spotify account.');
      expiredErr.statusCode = 401;
      expiredErr.code = 'SPOTIFY_TOKEN_EXPIRED';
      throw expiredErr;
    }
    throw err;
  }
}

// ============================================================================
// HEALTH & NETWORK
// ============================================================================

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.get('/api/network-info', (req, res) => {
  const interfaces = os.networkInterfaces();
  let localIp = 'localhost';
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        localIp = iface.address;
        break;
      }
    }
  }
  res.json({ localIp, port: 5173, mobileUrl: `http://${localIp}:5173` });
});

// ============================================================================
// USER ACCOUNT SYSTEM (Email/Password + Separate Optional Google Sign-In)
// Never treats Google Login as Spotify Connection!
// ============================================================================

app.get('/api/auth/me', (req, res) => {
  const sessionCtx = getSessionContext(req, res, true);
  const ctxKey = { userId: sessionCtx.user?.id || null, guestId: sessionCtx.guestId || null };
  const spotifyConn = getSpotifyConnection(ctxKey);

  res.json({
    authenticated: Boolean(sessionCtx.user),
    user: toSafeUser(sessionCtx.user),
    spotify: toSafeSpotify(spotifyConn),
    googleOAuthEnabled: Boolean(process.env.GOOGLE_CLIENT_ID),
    googleFullOAuthEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    googleClientId: process.env.GOOGLE_CLIENT_ID || null,
    googleRedirectUri: resolveGoogleRedirectUri(req)
  });
});

app.post('/api/auth/signup', (req, res) => {
  const { name, email, phone, password } = req.body || {};
  const cleanEmail = email ? String(email).trim() : '';
  const cleanPhone = phone ? String(phone).trim() : '';

  if (!cleanEmail && !cleanPhone) {
    return res.status(400).json({ error: 'Please enter a valid email address or phone number.' });
  }
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (cleanPhone && cleanPhone.replace(/[\s\-().]/g, '').length < 7) {
    return res.status(400).json({ error: 'Please enter a valid phone number.' });
  }
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  try {
    const user = createUser({
      name: (name && String(name).trim()) || (cleanEmail ? cleanEmail.split('@')[0] : cleanPhone),
      email: cleanEmail || null,
      phone: cleanPhone || null,
      password: String(password),
      authProvider: cleanEmail ? 'local' : 'phone'
    });
    issueUserSessionCookie(res, user, req);
    res.status(201).json({
      user: toSafeUser(user),
      spotify: toSafeSpotify(user.spotify)
    });
  } catch (err) {
    const msg = err.message || 'Could not create account.';
    const status = msg.toLowerCase().includes('already exists') ? 409 : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { identifier, email, phone, password } = req.body || {};
  const loginKey = identifier || email || phone;
  if (!loginKey || !password) {
    return res.status(400).json({ error: 'Email/phone and password are required.' });
  }

  const user = findUserByIdentifier(loginKey);
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials.' });
  }
  if (!user.passwordHash) {
    return res.status(401).json({ error: 'This account uses Google Sign-In. Please continue with Google.' });
  }
  if (!verifyPassword(String(password), user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid credentials.' });
  }

  issueUserSessionCookie(res, user, req);
  res.json({
    user: toSafeUser(user),
    spotify: toSafeSpotify(user.spotify)
  });
});

app.post('/api/auth/logout', (req, res) => {
  clearUserSessionCookie(res, req);
  res.json({ success: true });
});

app.patch('/api/auth/preferences', (req, res) => {
  const sessionCtx = getSessionContext(req, res, false);
  if (!sessionCtx.user) {
    return res.status(401).json({ error: 'Sign in required to save cloud account preferences.' });
  }

  const updatedPrefs = updateUserPreferences(sessionCtx.user.id, req.body || {});
  res.json({ preferences: updatedPrefs });
});

// Google OAuth 2.0 Login Flow (Separate User Identity Only - NEVER grants Spotify access)
app.get('/api/auth/google/config', (req, res) => {
  res.json({
    enabled: Boolean(process.env.GOOGLE_CLIENT_ID),
    fullOAuthEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    clientId: process.env.GOOGLE_CLIENT_ID || null,
    redirectUri: resolveGoogleRedirectUri(req)
  });
});

app.get('/api/auth/google/login', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    const returnUrl = getBaseUrl(req);
    return res.redirect(`${returnUrl}/?google_error=${encodeURIComponent('Google OAuth requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server .env.')}`);
  }

  prunePendingStates(pendingGoogleStates);
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = resolveGoogleRedirectUri(req);
  const returnUrl = req.headers['referer'] || getBaseUrl(req) + '/';
  pendingGoogleStates.set(state, { redirectUri, returnUrl, createdAt: Date.now() });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get('/api/auth/google/callback', async (req, res) => {
  const { code, error, state } = req.query;
  const savedState = state ? pendingGoogleStates.get(state) : null;
  if (state) pendingGoogleStates.delete(state);

  const returnUrl = savedState?.returnUrl || getBaseUrl(req) + '/';
  const cleanReturn = returnUrl.split('#')[0].split('?')[0];

  if (error || !code || !savedState) {
    return res.redirect(`${cleanReturn}?google_error=${encodeURIComponent(error || 'Google authentication cancelled or session expired. Please try again.')}`);
  }

  try {
    const tokenRes = await axios.post(
      'https://oauth2.googleapis.com/token',
      new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET.trim(),
        redirect_uri: savedState.redirectUri,
        grant_type: 'authorization_code'
      }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 7000 }
    );

    const profileRes = await axios.get('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
      timeout: 5000
    });

    const gUser = profileRes.data || {};
    const authResult = resolveGoogleAuth({
      googleSub: gUser.sub,
      email: gUser.email,
      emailVerified: gUser.email_verified,
      name: gUser.name || gUser.email?.split('@')[0],
      avatarUrl: gUser.picture
    });

    if (authResult.status === 'link_required') {
      prunePendingStates(pendingGoogleLinks);
      const linkToken = crypto.randomBytes(24).toString('hex');
      pendingGoogleLinks.set(linkToken, {
        targetUserId: authResult.userId,
        googleSub: gUser.sub,
        email: authResult.email,
        name: gUser.name || gUser.email?.split('@')[0],
        avatarUrl: gUser.picture,
        createdAt: Date.now()
      });
      return res.redirect(
        `${cleanReturn}?google_link_token=${encodeURIComponent(linkToken)}&google_link_email=${encodeURIComponent(authResult.email)}`
      );
    }

    issueUserSessionCookie(res, authResult.user, req);
    res.redirect(`${cleanReturn}#google_signed_in=1`);
  } catch (err) {
    console.error('Google OAuth callback error:', err.response?.data || err.message);
    const detail = err.response?.data?.error_description || err.response?.data?.error || err.message || 'Google authentication failed.';
    res.redirect(`${cleanReturn}?google_error=${encodeURIComponent(detail)}`);
  }
});

// Verify Google Identity Services ID Token (when using Google One Tap / GIS button)
app.post('/api/auth/google', async (req, res) => {
  const { credential } = req.body || {};
  if (!credential) {
    return res.status(400).json({ error: 'Google ID token credential is required.' });
  }
  if (!process.env.GOOGLE_CLIENT_ID) {
    return res.status(503).json({ error: 'Google Sign-In is not configured on this server (missing GOOGLE_CLIENT_ID).' });
  }

  try {
    const infoRes = await axios.get('https://oauth2.googleapis.com/tokeninfo', {
      params: { id_token: credential },
      timeout: 5000
    });
    const info = infoRes.data || {};
    if (info.aud !== process.env.GOOGLE_CLIENT_ID.trim()) {
      return res.status(401).json({ error: 'Google token audience mismatch.' });
    }

    const authResult = resolveGoogleAuth({
      googleSub: info.sub,
      email: info.email,
      emailVerified: info.email_verified,
      name: info.name || info.email?.split('@')[0],
      avatarUrl: info.picture
    });

    if (authResult.status === 'link_required') {
      prunePendingStates(pendingGoogleLinks);
      const linkToken = crypto.randomBytes(24).toString('hex');
      pendingGoogleLinks.set(linkToken, {
        targetUserId: authResult.userId,
        googleSub: info.sub,
        email: authResult.email,
        name: info.name || info.email?.split('@')[0],
        avatarUrl: info.picture,
        createdAt: Date.now()
      });
      return res.status(409).json({
        code: 'GOOGLE_LINK_REQUIRED',
        error: `An AuraBeat password account already exists for ${authResult.email}. Verify your password to link Google Sign-In.`,
        linkToken,
        email: authResult.email
      });
    }

    issueUserSessionCookie(res, authResult.user, req);
    res.json({
      user: toSafeUser(authResult.user),
      isNewUser: authResult.isNewUser,
      spotify: toSafeSpotify(authResult.user.spotify) // Completely independent of Google Sign-In
    });
  } catch (err) {
    console.error('Google ID token verification error:', err.response?.data || err.message);
    const status = err.statusCode || (err.response ? 401 : (err.message?.includes('verified') ? 401 : 500));
    res.status(status).json({ error: err.message || 'Invalid or expired Google credential.' });
  }
});

// Verify ownership of an existing email/password account before linking a Google identity
app.post('/api/auth/google/link', (req, res) => {
  const { linkToken, password } = req.body || {};
  if (!linkToken || !password) {
    return res.status(400).json({ error: 'Linking token and your existing account password are required.' });
  }

  prunePendingStates(pendingGoogleLinks);
  const pending = pendingGoogleLinks.get(linkToken);
  if (!pending) {
    return res.status(400).json({ error: 'Google account link session expired. Please click Continue with Google again.' });
  }

  const targetUser = findUserById(pending.targetUserId);
  if (!targetUser || !targetUser.passwordHash) {
    pendingGoogleLinks.delete(linkToken);
    return res.status(404).json({ error: 'Target password account no longer exists.' });
  }

  if (!verifyPassword(String(password), targetUser.passwordHash)) {
    return res.status(401).json({ error: 'Incorrect AuraBeat password. Account ownership could not be verified.' });
  }

  try {
    const linkedUser = linkGoogleToVerifiedUser(targetUser.id, {
      googleSub: pending.googleSub,
      name: pending.name,
      avatarUrl: pending.avatarUrl
    });
    pendingGoogleLinks.delete(linkToken);

    issueUserSessionCookie(res, linkedUser, req);
    res.json({
      user: toSafeUser(linkedUser),
      spotify: toSafeSpotify(linkedUser.spotify)
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to link Google account.' });
  }
});

// ============================================================================
// REAL-TIME SYNCHRONIZED LYRICS (LRCLIB - Authentic LRC Timestamps, Zero Fake AI)
// ============================================================================

app.get('/api/lyrics', async (req, res) => {
  const { title, artist, album, duration } = req.query;
  if (!title) return res.status(400).json({ error: 'Title is required' });

  try {
    const result = await fetchTrackLyrics(title, artist || '', album || '', duration || null);
    res.json(result);
  } catch (err) {
    console.error('Lyrics fetch error:', err.message);
    res.status(500).json({
      found: false,
      synced: false,
      lyrics: [],
      plainLines: [],
      message: 'Failed to load lyrics from provider.'
    });
  }
});

// ============================================================================
// TRACK AUDIO & VIDEO ENGINE ENDPOINTS
// ============================================================================

app.get('/api/track-audio', async (req, res) => {
  const { title, artist } = req.query;
  if (!title) return res.status(400).json({ error: 'Title is required' });

  try {
    const audioData = await fetchRealTrackAudio(title, artist || '');
    res.json(audioData);
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch track audio' });
  }
});

app.get('/api/candidate-videos', async (req, res) => {
  const { title, artist } = req.query;
  if (!title) return res.status(400).json({ error: 'Title is required' });

  try {
    const videoIds = await getCandidateVideoIds(title, artist || '');
    res.json({ videoIds, videoId: videoIds[0] || null });
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch candidate video IDs' });
  }
});

// ============================================================================
// SPOTIFY OAUTH 2.0, PLAYLISTS & SUPPORTED PLAYBACK
// ============================================================================

let lastSpotifyOAuthStatus = {
  stage: 'idle',
  redirectUri: null,
  statusCode: null,
  error: null,
  timestamp: null
};

app.get('/api/spotify/config', (req, res) => {
  const redirectUri = resolveSpotifyRedirectUri(req);
  res.json({
    configured: Boolean(process.env.SPOTIFY_CLIENT_ID?.trim()),
    hasClientSecret: Boolean(process.env.SPOTIFY_CLIENT_SECRET?.trim()),
    redirectUri,
    envRedirectUri: process.env.SPOTIFY_REDIRECT_URI?.trim() || null,
    scopes: SPOTIFY_SCOPES.split(' '),
    lastOAuthStatus: lastSpotifyOAuthStatus,
    dashboardUrl: 'https://developer.spotify.com/dashboard'
  });
});

app.get('/api/spotify/login', (req, res) => {
  try {
    if (!process.env.SPOTIFY_CLIENT_ID?.trim() || !process.env.SPOTIFY_CLIENT_SECRET?.trim()) {
      throw new Error('Spotify OAuth credentials (SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET) are missing in server .env');
    }
    const sessionCtx = getSessionContext(req, res, true);
    const redirectUri = resolveSpotifyRedirectUri(req);
    const returnUrl = req.headers['referer'] || getBaseUrl(req) + '/';

    prunePendingStates(pendingSpotifyStates);
    const state = crypto.randomBytes(16).toString('hex');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    pendingSpotifyStates.set(state, {
      redirectUri,
      returnUrl,
      codeVerifier,
      userId: sessionCtx.user?.id || null,
      guestId: sessionCtx.guestId || null,
      createdAt: Date.now()
    });

    lastSpotifyOAuthStatus = {
      stage: 'authorize_redirect',
      redirectUri,
      statusCode: null,
      error: null,
      timestamp: new Date().toISOString()
    };

    const url = getSpotifyAuthUrl(redirectUri, state, codeChallenge);
    res.redirect(url);
  } catch (err) {
    lastSpotifyOAuthStatus = {
      stage: 'login_init',
      redirectUri: resolveSpotifyRedirectUri(req),
      statusCode: 500,
      error: err.message || 'Spotify OAuth configuration error',
      timestamp: new Date().toISOString()
    };
    const base = getBaseUrl(req);
    res.redirect(`${base}/?spotify_error=${encodeURIComponent(err.message || 'Spotify OAuth configuration error')}`);
  }
});

function formatSpotifyOAuthError(err, stage, redirectUri) {
  if (err.code === 'SPOTIFY_ACCOUNT_ALREADY_LINKED') {
    return err.message;
  }
  const status = err.response?.status;
  const data = err.response?.data;
  const rawDesc =
    data?.error_description ||
    data?.error?.message ||
    (typeof data === 'string' ? data : null) ||
    err.message ||
    'Spotify authorization failed.';

  const lower = String(`${data?.error || ''} ${rawDesc}`).toLowerCase();
  if (lower.includes('redirect_uri') || lower.includes('invalid redirect')) {
    return `Spotify Redirect URI mismatch (${redirectUri}). Add this exact URL in Spotify Developer Dashboard -> Settings -> Redirect URIs.`;
  }
  if (lower.includes('invalid_client') || lower.includes('invalid client')) {
    return 'Invalid Spotify Client ID or Client Secret. Check SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in server environment.';
  }
  if (status === 403 || lower.includes('not registered') || lower.includes('developer dashboard')) {
    if (lower.includes('premium')) {
      return `Spotify blocked access (403: ${rawDesc}). In Spotify Development Mode, the app owner must have an active Spotify Premium subscription.`;
    }
    return `Spotify blocked access (403: ${rawDesc}). In Spotify Developer Dashboard -> Settings -> User Management, add this Spotify account email while the app is in Development Mode.`;
  }
  if (stage === 'token_exchange') {
    return `Spotify token exchange failed (${status || 'network'}): ${rawDesc}`;
  }
  return `Spotify connection failed at ${stage} (${status || 'error'}): ${rawDesc}`;
}

const handleSpotifyCallbackRoute = async (req, res) => {
  const { code, error, state } = req.query;
  const savedState = state ? pendingSpotifyStates.get(state) : null;
  if (state) pendingSpotifyStates.delete(state);

  const returnUrl = savedState?.returnUrl || getBaseUrl(req) + '/';
  const cleanReturn = returnUrl.split('#')[0].split('?')[0];

  if (error) {
    lastSpotifyOAuthStatus = {
      stage: 'spotify_authorize_callback',
      redirectUri: savedState?.redirectUri || resolveSpotifyRedirectUri(req),
      statusCode: 400,
      error: String(error),
      timestamp: new Date().toISOString()
    };
    return res.redirect(`${cleanReturn}?spotify_error=${encodeURIComponent(`Spotify denied authorization: ${error}`)}`);
  }

  if (!code || !savedState) {
    lastSpotifyOAuthStatus = {
      stage: 'state_validation',
      redirectUri: resolveSpotifyRedirectUri(req),
      statusCode: 400,
      error: !code ? 'Missing authorization code' : 'Invalid or expired OAuth state',
      timestamp: new Date().toISOString()
    };
    return res.redirect(`${cleanReturn}?spotify_error=${encodeURIComponent('Spotify authorization session expired or invalid. Please click Connect Spotify again.')}`);
  }

  let stage = 'token_exchange';
  try {
    const tokenData = await handleSpotifyCallback(code, savedState.redirectUri, savedState.codeVerifier);

    stage = 'fetch_profile';
    const profile = await getUserSpotifyProfile(tokenData.access_token);

    // Determine target user/guest context and prevent cross-account session hijacking mid-OAuth
    const currentCtx = getSessionContext(req, res, false);
    if (savedState.userId && currentCtx.user && currentCtx.user.id !== savedState.userId) {
      const mismatchErr = new Error('Your AuraBeat account changed during Spotify authorization. Please try connecting Spotify again.');
      mismatchErr.statusCode = 409;
      mismatchErr.code = 'AURABEAT_SESSION_MISMATCH';
      throw mismatchErr;
    }
    const resolvedUser = currentCtx.user || (savedState.userId ? findUserById(savedState.userId) : null);
    let resolvedGuestId = currentCtx.guestId || savedState.guestId || null;

    if (resolvedUser) {
      issueUserSessionCookie(res, resolvedUser, req);
    } else {
      if (!resolvedGuestId) {
        resolvedGuestId = 'gst_' + crypto.randomUUID();
      }
      issueGuestSessionCookie(res, resolvedGuestId, req);
    }

    stage = 'save_connection';
    setSpotifyConnection(
      { userId: resolvedUser?.id || null, guestId: resolvedGuestId },
      {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || null,
        expiresAt: Date.now() + ((tokenData.expires_in || 3600) * 1000),
        scope: tokenData.scope || '',
        profile
      }
    );
    invalidateUserPlaylistCache({ userId: resolvedUser?.id, guestId: resolvedGuestId });

    lastSpotifyOAuthStatus = {
      stage: 'connected',
      redirectUri: savedState.redirectUri,
      statusCode: 200,
      error: null,
      timestamp: new Date().toISOString()
    };
    console.log(`Spotify OAuth connected cleanly for "${profile.displayName}" (${profile.product}) via ${savedState.redirectUri}`);

    res.redirect(`${cleanReturn}#spotify_connected=1`);
  } catch (err) {
    const msg = formatSpotifyOAuthError(err, stage, savedState.redirectUri);
    lastSpotifyOAuthStatus = {
      stage,
      redirectUri: savedState.redirectUri,
      statusCode: err.response?.status || 500,
      error: msg,
      timestamp: new Date().toISOString()
    };
    console.error(`Spotify callback error [${stage}] (redirectUri=${savedState.redirectUri}):`, err.response?.status, err.response?.data || err.message);
    res.redirect(`${cleanReturn}?spotify_error=${encodeURIComponent(msg)}`);
  }
};

app.get('/api/spotify/callback', handleSpotifyCallbackRoute);
app.get('/callback', handleSpotifyCallbackRoute);

app.post('/api/spotify/disconnect', (req, res) => {
  const sessionCtx = getSessionContext(req, res, false);
  const key = { userId: sessionCtx.user?.id || null, guestId: sessionCtx.guestId || null };
  clearSpotifyConnection(key);
  invalidateUserPlaylistCache(key);
  res.json({ success: true, spotify: { connected: false, spotifyAccountId: null, profile: null, hasPremium: false } });
});

// Returns refreshed short-lived Spotify token strictly for Premium Web Playback SDK initialization
app.get('/api/spotify/token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const data = await withUserSpotifyToken(req, res, async (token, ctx) => {
      const conn = getSpotifyConnection({ userId: ctx.user?.id, guestId: ctx.guestId });
      const product = (conn?.profile?.product || 'free').toLowerCase();
      if (product !== 'premium') {
        const freeErr = new Error('Spotify Web Playback SDK requires a Spotify Premium subscription.');
        freeErr.statusCode = 403;
        freeErr.code = 'SPOTIFY_PREMIUM_REQUIRED';
        throw freeErr;
      }
      return {
        accessToken: token,
        expiresAt: conn?.expiresAt || (Date.now() + 3000 * 1000),
        product,
        hasPremium: true
      };
    });
    res.json(data);
  } catch (err) {
    res.status(err.statusCode || 401).json({
      error: err.message,
      code: err.code || 'SPOTIFY_NOT_CONNECTED',
      requiresPremium: err.code === 'SPOTIFY_PREMIUM_REQUIRED'
    });
  }
});

// Fetch ALL connected user Spotify playlists (paginated, cached 60s, ?refresh=1 bypasses)
app.get('/api/spotify/user-playlists', async (req, res) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  try {
    const playlists = await withUserSpotifyToken(req, res, async (token, ctx) => {
      const cacheKey = ctx.user?.id || ctx.guestId;
      if (!forceRefresh && cacheKey) {
        const cached = userSpotifyPlaylistsCache.get(cacheKey);
        if (cached && Date.now() - cached.at < 60 * 1000) {
          return cached.playlists;
        }
      }

      const [userPlRes, likedRes] = await Promise.allSettled([
        getUserSpotifyPlaylists(token),
        getUserSavedTracks(token, 1)
      ]);
      if (userPlRes.status === 'rejected') {
        throw userPlRes.reason;
      }
      const list = [...(userPlRes.value || [])];
      if (likedRes.status === 'fulfilled' && likedRes.value && Array.isArray(likedRes.value.tracks) && likedRes.value.tracks.length > 0) {
        list.unshift({
          ...likedRes.value,
          trackCount: likedRes.value.tracks.length,
          tracksCount: likedRes.value.tracks.length
        });
      }
      if (cacheKey) {
        userSpotifyPlaylistsCache.set(cacheKey, { at: Date.now(), playlists: list });
      }
      return list;
    });
    res.json({ playlists });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    const rawDetail = err.response?.data?.error?.message || (typeof err.response?.data === 'string' ? err.response.data : null) || err.message;
    console.error(`Spotify /api/spotify/user-playlists error (${status}):`, rawDetail);
    const msg = status === 403
      ? `Spotify API returned 403 (${rawDetail || 'Access denied'}). Verify your Spotify account is added under Developer Dashboard -> Settings -> User Management and has required scopes.`
      : (rawDetail || 'Failed to fetch user Spotify playlists');
    res.status(status).json({ error: msg, code: err.code });
  }
});

// Fetch user's Liked Songs directly from Spotify
app.get('/api/spotify/saved-tracks', async (req, res) => {
  try {
    const playlist = await withUserSpotifyToken(req, res, async (token) => {
      return await getUserSavedTracks(token);
    });
    res.json({ playlist });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ error: err.message || 'Could not fetch Spotify Liked Songs', code: err.code });
  }
});

// Fetch user's Saved Albums directly from Spotify
app.get('/api/spotify/saved-albums', async (req, res) => {
  try {
    const albums = await withUserSpotifyToken(req, res, async (token) => {
      return await getUserSavedAlbums(token);
    });
    res.json({ albums });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ error: err.message || 'Could not fetch Spotify Saved Albums', code: err.code });
  }
});

// Search real Spotify Tracks, Artists & Albums using authorized token (or app token fallback)
app.get('/api/spotify/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ tracks: [], artists: [], albums: [] });

  try {
    const sessionCtx = getSessionContext(req, res, false);
    let token = await getValidUserSpotifyToken(sessionCtx, false);
    if (!token) token = await getAccessToken();
    if (!token) {
      return res.status(503).json({ error: 'Spotify search unavailable: missing authorization.' });
    }
    const results = await searchSpotifyCatalog(q, token, 12);
    res.json(results);
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ error: err.response?.data?.error?.message || err.message || 'Spotify search failed' });
  }
});

// Add track URIs to an existing Spotify playlist owned by the user
app.post('/api/spotify/playlists/:id/items', async (req, res) => {
  const { id } = req.params;
  const { uris = [] } = req.body || {};
  if (!id || !Array.isArray(uris) || uris.length === 0) {
    return res.status(400).json({ error: 'Playlist ID and Spotify track URIs are required.' });
  }
  try {
    const result = await withUserSpotifyToken(req, res, async (token, ctx) => {
      const resAdd = await addTracksToSpotifyPlaylist(token, id.trim(), uris);
      invalidateUserPlaylistCache({ userId: ctx.user?.id, guestId: ctx.guestId });
      return resAdd;
    });
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ success: false, code: err.code, error: err.response?.data?.error?.message || err.message });
  }
});

// Save track IDs/URIs to the connected user's Spotify Liked Library
app.put('/api/spotify/saved-tracks', async (req, res) => {
  const { trackIds = [] } = req.body || {};
  if (!Array.isArray(trackIds) || trackIds.length === 0) {
    return res.status(400).json({ error: 'Spotify trackIds are required.' });
  }
  try {
    const result = await withUserSpotifyToken(req, res, async (token, ctx) => {
      const saved = await saveSpotifyTracksForUser(token, trackIds);
      invalidateUserPlaylistCache({ userId: ctx.user?.id, guestId: ctx.guestId });
      return saved;
    });
    res.json({ success: true, ...result });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ success: false, code: err.code, error: err.response?.data?.error?.message || err.message });
  }
});

// Fetch connected user's active Spotify Connect playback devices
app.get('/api/spotify/devices', async (req, res) => {
  try {
    const devices = await withUserSpotifyToken(req, res, (token) => getUserSpotifyDevices(token));
    res.json({ devices });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ error: err.response?.data?.error?.message || err.message, code: err.code });
  }
});

// Transfer Spotify playback to a selected device (Premium required)
app.put('/api/spotify/transfer', async (req, res) => {
  const { deviceId, play = true } = req.body || {};
  if (!deviceId) return res.status(400).json({ error: 'deviceId is required.' });
  try {
    await withUserSpotifyToken(req, res, (token) => transferSpotifyPlayback(token, deviceId, play));
    res.json({ success: true });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    res.status(status).json({ error: err.response?.data?.error?.message || err.message, code: err.code });
  }
});

// Fetch Spotify Playlist by ID (using user session token if connected, fallback to public embed)
app.get('/api/spotify/playlist/:id', async (req, res) => {
  const { id } = req.params;
  if (!id || !id.trim()) {
    return res.status(400).json({ error: 'Spotify playlist ID is required' });
  }

  try {
    const sessionCtx = getSessionContext(req, res, false);
    const sessionToken = await getValidUserSpotifyToken(sessionCtx, false);
    const playlist = sessionToken
      ? await withUserSpotifyToken(req, res, (tok) => getSpotifyPlaylist(id.trim(), tok))
      : await getSpotifyPlaylist(id.trim(), null);

    res.json({ playlist });
  } catch (err) {
    console.error('Spotify playlist fetch error:', err.response?.data || err.message);
    try {
      // Fallback for public playlists if user token failed
      const publicPl = await importSpotifyPlaylist(id.trim());
      return res.json({ playlist: publicPl });
    } catch (fallbackErr) {
      const status = err.response?.status || 500;
      res.status(status).json({ error: 'Could not fetch Spotify playlist. Private playlists require connecting your Spotify account.' });
    }
  }
});

// Import ANY Spotify Playlist URL
app.post('/api/spotify/import', async (req, res) => {
  const { url } = req.body || {};
  if (!url || !url.trim()) {
    return res.status(400).json({ error: 'Spotify playlist URL is required' });
  }

  try {
    const sessionCtx = getSessionContext(req, res, false);
    const userToken = await getValidUserSpotifyToken(sessionCtx, false);
    let playlist;
    if (userToken) {
      try {
        playlist = await withUserSpotifyToken(req, res, (tok) => getSpotifyPlaylist(url.trim(), tok));
      } catch (e) {
        playlist = await importSpotifyPlaylist(url.trim());
      }
    } else {
      playlist = await importSpotifyPlaylist(url.trim());
    }
    res.json({ playlist });
  } catch (err) {
    console.error('Spotify import error:', err.message);
    res.status(500).json({ error: 'Could not import Spotify playlist. Check the URL and ensure the playlist is public (or connect your Spotify account).' });
  }
});

// Resolve real Spotify Track URIs for AI Mood recommendations when user is connected
app.post('/api/spotify/resolve-tracks', async (req, res) => {
  const { tracks } = req.body || {};
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return res.json({ resolved: [] });
  }

  try {
    const sessionCtx = getSessionContext(req, res, false);
    const userToken = await getValidUserSpotifyToken(sessionCtx, false);
    const token = userToken || (await getAccessToken());
    if (!token) return res.json({ resolved: [] });

    const subset = tracks.slice(0, 12);
    const results = await Promise.all(
      subset.map(async (t) => {
        if (t.spotifyUri) return { title: t.title, spotifyUri: t.spotifyUri, spotifyUrl: t.spotifyUrl };
        const q = `track:${t.title} artist:${(t.artist || '').split(',')[0].split('&')[0].trim()}`;
        const matches = await searchSpotifyTracks(q, token, 1);
        const m = matches[0] || (await searchSpotifyTracks(`${t.title} ${t.artist || ''}`, token, 1))[0];
        if (m) {
          return {
            title: t.title,
            spotifyUri: m.spotifyUri,
            spotifyUrl: m.spotifyUrl,
            durationMs: m.durationMs,
            duration: m.duration,
            artworkUrl: m.artworkUrl,
            previewUrl: m.previewUrl
          };
        }
        return { title: t.title, spotifyUri: null };
      })
    );

    res.json({ resolved: results });
  } catch (err) {
    res.json({ resolved: [] });
  }
});

// Start/Transfer Spotify Playback via Official Connect API (Premium required by Spotify)
app.put('/api/spotify/play', async (req, res) => {
  const { deviceId, uris, positionMs = 0 } = req.body || {};
  if (!deviceId || !Array.isArray(uris) || uris.length === 0) {
    return res.status(400).json({ error: 'deviceId and uris are required for Spotify playback.' });
  }

  try {
    await withUserSpotifyToken(req, res, async (token) => {
      await axios.put(
        `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`,
        { uris, position_ms: Math.max(0, Math.round(positionMs)) },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          timeout: 6000
        }
      );
    });
    res.json({ success: true });
  } catch (err) {
    const status = err.response?.status || 500;
    const msg = err.response?.data?.error?.message || err.message || 'Spotify playback failed';
    res.status(status).json({ error: msg, reason: err.response?.data?.error?.reason || null });
  }
});

// Save a playlist genuinely to user's connected Spotify account (ONLY confirms success on HTTP 201)
app.post('/api/spotify/playlists/save', async (req, res) => {
  const { name, description, tracks = [], isPublic = false } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Playlist name is required.' });

  try {
    const result = await withUserSpotifyToken(req, res, async (token, ctx) => {
      const conn = getSpotifyConnection({ userId: ctx.user?.id, guestId: ctx.guestId });
      const spotifyUserId = conn?.profile?.id || (await getUserSpotifyProfile(token)).id;

      // Resolve any missing URIs
      const uris = [];
      for (const t of tracks.slice(0, 50)) {
        if (t.spotifyUri && t.spotifyUri.startsWith('spotify:track:')) {
          uris.push(t.spotifyUri);
        } else {
          const matches = await searchSpotifyTracks(`${t.title} ${t.artist || ''}`, token, 1);
          if (matches[0]?.spotifyUri) uris.push(matches[0].spotifyUri);
        }
      }

      if (uris.length === 0) {
        const noUrisErr = new Error('Could not resolve Spotify track URIs for these songs.');
        noUrisErr.statusCode = 400;
        throw noUrisErr;
      }

      const created = await createAndPopulateSpotifyPlaylist(token, spotifyUserId, {
        name,
        description,
        trackUris: uris,
        isPublic
      });
      invalidateUserPlaylistCache({ userId: ctx.user?.id, guestId: ctx.guestId });
      return created;
    });

    res.status(201).json({ success: true, playlist: result });
  } catch (err) {
    const status = err.response?.status || err.statusCode || 500;
    const apiErr = err.response?.data?.error?.message || err.message || 'Failed to save playlist to Spotify.';
    res.status(status).json({ success: false, code: err.code, error: apiErr });
  }
});

// ============================================================================
// UNIVERSAL SEARCH & AI MOOD RECOMMENDATIONS (Preserved)
// ============================================================================

app.get('/api/search', async (req, res) => {
  const { q } = req.query;
  if (!q || !q.trim()) return res.json({ results: [] });

  try {
    const results = await searchUniversalMusicCatalog(q.trim(), 40);
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: 'Search failed' });
  }
});

app.post('/api/playlist', async (req, res) => {
  const { mood, shuffle } = req.body || {};
  if (!mood || typeof mood !== 'string') {
    return res.status(400).json({ error: 'Mood query is required' });
  }

  try {
    const aiResult = await analyzeMoodAndRecommend(mood.trim(), { shuffle: !!shuffle });
    const spotifyUrl = `https://open.spotify.com/search/${encodeURIComponent(aiResult.spotifySearchQuery || mood)}`;

    res.json({
      mood: mood.trim(),
      detectedMood: aiResult.detectedMood || null,
      vibeTitle: aiResult.vibeTitle,
      vibeDescription: aiResult.vibeDescription,
      emoji: aiResult.emoji,
      genre: aiResult.genre,
      energy: aiResult.energy,
      colorTheme: aiResult.colorTheme,
      playlistEmbedId: aiResult.playlistEmbedId || '37i9dQZF1DX0XUfTFmZeZw',
      spotifyUrl,
      tracks: aiResult.tracks || [],
    });
  } catch (err) {
    console.error('Error handling /api/playlist:', err);
    res.status(500).json({ error: 'Could not generate mood playlist. Please try again.' });
  }
});

app.post('/api/more-tracks', async (req, res) => {
  const { mood, existingTitles } = req.body || {};
  if (!mood) {
    return res.status(400).json({ error: 'Mood is required' });
  }

  try {
    const newTracks = await getMoreTracks(mood, existingTitles || []);
    res.json({ tracks: newTracks });
  } catch (err) {
    console.error('Error handling /api/more-tracks:', err);
    res.status(500).json({ error: 'Failed to load more tracks' });
  }
});

// SPA Fallback with explicit 404 guards for missing /api or /assets files
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/assets/')) {
    return res.status(404).send('Not Found');
  }
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(distPath, 'index.html'));
});

const PORT = process.env.PORT || 4000;
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 AuraBeat Server listening on http://0.0.0.0:${PORT} (Local, Mobile & Cloud)`);
  });
}

module.exports = app;
