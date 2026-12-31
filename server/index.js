// server/index.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const axios = require('axios');
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');

const {
  analyzeMoodAndRecommend,
  getMoreTracks,
  getMoreTracksPage,
  getCandidateVideoIds,
  invalidateCachedVideoId,
  getYouTubeQuotaStatus,
  fetchRealTrackAudio,
  fetchTrackLyrics,
  searchUniversalMusicCatalog
} = require('./moodService');

const {
  getAccessToken,
  importSpotifyPlaylist,
  searchSpotifyTracks,
  searchSpotifyCatalog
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
  toSafeUser
} = require('./userStore');

const INDEPENDENT_SPOTIFY_STATUS = {
  connected: false,
  spotifyAccountId: null,
  profile: null,
  hasPremium: false,
  mode: 'independent',
  oauthEnabled: false
};

const DEFAULT_PRODUCTION_ORIGIN = 'https://joyson-music.onrender.com';

function normalizeOrigin(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch (e) {
    return null;
  }
}

function isLoopbackUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(urlStr.trim());
}

function getAllowedOrigins() {
  const allowed = new Set([DEFAULT_PRODUCTION_ORIGIN]);
  const envList = (process.env.ALLOWED_ORIGINS || '').split(',');
  for (const item of envList) {
    const origin = normalizeOrigin(item);
    if (origin) allowed.add(origin);
  }
  return allowed;
}

function isAllowedOrigin(origin) {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (process.env.NODE_ENV !== 'production' && isLoopbackUrl(normalized)) return true;
  return getAllowedOrigins().has(normalized);
}

function isTrustedProxyRequest(req) {
  const expected = (process.env.PROXY_SECRET || '').trim();
  if (!expected) return false;
  const provided = typeof req?.headers?.['x-proxy-secret'] === 'string'
    ? req.headers['x-proxy-secret'].trim()
    : '';
  if (!provided) return false;
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  const providedHash = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expectedHash, providedHash);
}

function getClientIp(req) {
  if (isTrustedProxyRequest(req)) {
    const forwardedIp = typeof req?.headers?.['x-client-ip'] === 'string'
      ? req.headers['x-client-ip'].trim()
      : '';
    if (/^[0-9a-fA-F:.]{3,45}$/.test(forwardedIp)) {
      return forwardedIp;
    }
  }
  return req.ip || 'unknown';
}

const app = express();
app.set('trust proxy', 1);
app.use(cors({
  origin: (origin, callback) => {
    // Allow non-CORS / same-origin / server-to-server requests without an Origin header
    if (!origin) return callback(null, true);
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true
}));
app.use(bodyParser.json({ limit: '2mb' }));

// Lightweight sliding-window rate limiter with per-entry TTL pruning (never wipes active IPs globally)
function createRateLimiter({ windowMs = 60 * 1000, max = 90, skipPaths = [], maxEntries = 2000, bypassInTest = true }) {
  const hits = new Map();
  return (req, res, next) => {
    if ((bypassInTest && process.env.NODE_ENV === 'test') || skipPaths.includes(req.path)) return next();
    const now = Date.now();
    const key = getClientIp(req);
    if (!hits.has(key) && hits.size >= maxEntries) {
      for (const [k, v] of hits.entries()) {
        if (now > v.resetAt) hits.delete(k);
      }
      while (hits.size >= maxEntries) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey === undefined) break;
        hits.delete(oldestKey);
      }
    }
    let entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
    }
    entry.count++;
    hits.delete(key);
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
app.use('/api/search', createRateLimiter({ windowMs: 60 * 1000, max: 90 }));
app.use('/api/playlist', createRateLimiter({ windowMs: 60 * 1000, max: 60 }));
app.use('/api/more-tracks', createRateLimiter({ windowMs: 60 * 1000, max: 60 }));
app.use('/api/track-audio', createRateLimiter({ windowMs: 60 * 1000, max: 120 }));

// Static assets & React dist serving
const distPath = path.join(__dirname, '../client/dist');
app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true }));
app.use(express.static(distPath));

// Spotify OAuth/Premium account linking removed: AuraBeat operates independently.
// Public Spotify playlist metadata import remains available via official oEmbed / public embed.

// Short-lived CSRF OAuth state stores for Google Login (10 min TTL)
const pendingGoogleStates = new Map();
const pendingGoogleLinks = new Map();

function prunePendingStates(map) {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [k, v] of map.entries()) {
    if (!v || v.createdAt < cutoff) map.delete(k);
  }
}

function getBaseUrl(req) {
  // 1. Trust forwarded host/proto ONLY from our authenticated Cloudflare Pages proxy AND only if allowlisted.
  if (isTrustedProxyRequest(req)) {
    const fwdHost = typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
    const fwdProto = typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : 'https';
    if (fwdHost && (fwdProto === 'https' || fwdProto === 'http')) {
      const proxyOrigin = normalizeOrigin(`${fwdProto}://${fwdHost}`);
      if (proxyOrigin && isAllowedOrigin(proxyOrigin)) {
        return proxyOrigin;
      }
    }
  }

  // 2. Check Origin / Referer strictly against ALLOWED_ORIGINS (plus loopback for local dev).
  const originHeader = req.headers['origin'];
  if (originHeader) {
    const normalized = normalizeOrigin(originHeader);
    if (normalized && isAllowedOrigin(normalized)) {
      return normalized;
    }
  }

  const referer = req.headers['referer'];
  if (referer) {
    const normalized = normalizeOrigin(referer);
    if (normalized && isAllowedOrigin(normalized)) {
      return normalized;
    }
  }

  // 3. Check Host header strictly against ALLOWED_ORIGINS (plus loopback).
  const host = req.get('host') || '';
  const protoHeader = req.headers['x-forwarded-proto'];
  const protocol = protoHeader
    ? String(protoHeader).split(',')[0].trim()
    : ((host.includes('localhost') || host.includes('127.0.0.1')) ? 'http' : (req.protocol || 'https'));
  const hostOrigin = normalizeOrigin(`${protocol}://${host}`);
  if (hostOrigin && isAllowedOrigin(hostOrigin)) {
    return hostOrigin;
  }

  return DEFAULT_PRODUCTION_ORIGIN;
}

function resolveAllowedReturnUrl(req) {
  const referer = req.headers['referer'];
  if (referer) {
    try {
      const parsed = new URL(referer);
      if (isAllowedOrigin(parsed.origin)) {
        const cleanPath = (parsed.pathname || '/').replace(/^\/+/, '/');
        return `${parsed.origin}${cleanPath}`;
      }
    } catch (e) {}
  }
  return `${getBaseUrl(req)}/`;
}

function resolveGoogleRedirectUri(req) {
  const baseUrl = getBaseUrl(req);
  const isLocal = isLoopbackUrl(baseUrl);
  const envUri = process.env.GOOGLE_REDIRECT_URI?.trim() || '';

  if (!isLocal) {
    // Proxied request from an explicitly allowlisted frontend origin (e.g. Cloudflare Pages):
    // keep the Google callback on that same origin so SameSite=Lax cookies stay first-party.
    if (isTrustedProxyRequest(req) && isAllowedOrigin(baseUrl)) {
      return `${baseUrl}/api/auth/google/callback`;
    }
    if (envUri && !isLoopbackUrl(envUri)) {
      const envOrigin = normalizeOrigin(envUri);
      if (envOrigin && isAllowedOrigin(envOrigin)) {
        return envUri;
      }
      console.warn(`Ignoring non-allowlisted GOOGLE_REDIRECT_URI origin (${envOrigin || 'invalid'}).`);
    }
    if (envUri && isLoopbackUrl(envUri)) {
      console.warn(`Ignoring loopback GOOGLE_REDIRECT_URI (${envUri}) on non-local host (${baseUrl}).`);
    }
    return `${baseUrl}/api/auth/google/callback`;
  }

  return `${baseUrl}/api/auth/google/callback`;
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

  res.json({
    authenticated: Boolean(sessionCtx.user),
    user: toSafeUser(sessionCtx.user),
    spotify: { connected: false, spotifyAccountId: null, profile: null, hasPremium: false, mode: 'independent', oauthEnabled: false },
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
      spotify: { ...INDEPENDENT_SPOTIFY_STATUS }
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
    spotify: { ...INDEPENDENT_SPOTIFY_STATUS }
  });
});

app.post('/api/auth/logout', (req, res) => {
  clearUserSessionCookie(res, req);
  res.json({ success: true });
});

const MAX_GOOGLE_LINK_ATTEMPTS = 5;

app.patch('/api/auth/preferences', (req, res) => {
  const sessionCtx = getSessionContext(req, res, false);
  if (!sessionCtx.user) {
    return res.status(401).json({ error: 'Sign in required to save cloud account preferences.' });
  }

  try {
    const updatedPrefs = updateUserPreferences(sessionCtx.user.id, req.body);
    res.json({ preferences: updatedPrefs });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message || 'Invalid preferences payload.' });
  }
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
    return res.redirect(`${returnUrl}/?google_error=${encodeURIComponent('Google Sign-In is temporarily unavailable. Please sign in with email or password instead.')}`);
  }

  prunePendingStates(pendingGoogleStates);
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = resolveGoogleRedirectUri(req);
  const returnUrl = resolveAllowedReturnUrl(req);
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

  const returnUrl = (savedState?.returnUrl && isAllowedOrigin(savedState.returnUrl))
    ? savedState.returnUrl
    : `${getBaseUrl(req)}/`;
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
        attempts: 0,
        createdAt: Date.now()
      });
      // Use URL fragment (#) so the link token is never sent in HTTP requests, server logs, or Referer headers
      return res.redirect(
        `${cleanReturn}#google_link_token=${encodeURIComponent(linkToken)}&google_link_email=${encodeURIComponent(authResult.email)}`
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
    return res.status(503).json({ error: 'Google Sign-In is temporarily unavailable. Please try again later.' });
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
        attempts: 0,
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
      spotify: { ...INDEPENDENT_SPOTIFY_STATUS }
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
    pending.attempts = (pending.attempts || 0) + 1;
    if (pending.attempts >= MAX_GOOGLE_LINK_ATTEMPTS) {
      pendingGoogleLinks.delete(linkToken);
      return res.status(429).json({
        error: 'Too many incorrect password attempts. Please click Continue with Google again.',
        code: 'GOOGLE_LINK_LOCKED'
      });
    }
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
      spotify: { ...INDEPENDENT_SPOTIFY_STATUS }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to link Google account.' });
  }
});

// ============================================================================
// REAL-TIME SYNCHRONIZED LYRICS (LRCLIB - Authentic LRC Timestamps, Zero Fake AI)
// ============================================================================

app.use('/api/lyrics', createRateLimiter({ windowMs: 60 * 1000, max: 120 }));

// Bounded, strictly sanitized lyrics-accuracy report log (gitignored under server/data/)
const LYRICS_REPORTS_PATH = path.join(__dirname, 'data', 'lyrics_reports.jsonl');
const MAX_LYRICS_REPORTS_MEMORY = 200;
const MAX_LYRICS_REPORTS_FILE_BYTES = 256 * 1024;
const lyricsReportsBuffer = [];
const ALLOWED_REPORT_REASONS = new Set(['wrong_song', 'wrong_language', 'wrong_version', 'out_of_sync', 'missing_lyrics', 'other']);

function safeStr(val, maxLen = 200) {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/[\r\n\t]+/g, ' ').trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

function safeNum(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

app.get('/api/lyrics', async (req, res) => {
  const { title, artist, album, duration, language } = req.query;
  if (!title) return res.status(400).json({ error: 'Title is required' });

  try {
    const result = await fetchTrackLyrics(title, artist || '', album || '', duration || null, language || '');
    res.json(result);
  } catch (err) {
    console.error('Lyrics fetch error:', err.message);
    res.status(500).json({
      found: false,
      synced: false,
      lyrics: [],
      variants: [],
      plainLines: [],
      message: 'Failed to load lyrics from provider.',
      diagnostics: {
        query: {
          title: safeStr(title, 200),
          artist: safeStr(artist, 200),
          album: safeStr(album, 200),
          duration: safeNum(duration),
          language: safeStr(language, 40)
        },
        provider: 'LRCLIB',
        searchQueries: [],
        selectedResult: null,
        cacheStatus: 'bypass',
        ambiguityDetected: false
      }
    });
  }
});

// Sanitized "Report incorrect lyrics" endpoint — never accepts passwords, tokens, cookies, emails, or secrets
app.post('/api/lyrics/report', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const title = safeStr(body.title, 200);
  if (!title) {
    return res.status(400).json({ error: 'Track title is required to report lyrics.' });
  }

  const rawSelected = body.selectedResult && typeof body.selectedResult === 'object' ? body.selectedResult : null;
  const rawQueries = Array.isArray(body.searchQueries)
    ? body.searchQueries.slice(0, 6).map(q => safeStr(q, 180)).filter(Boolean)
    : (body.searchQuery ? [safeStr(body.searchQuery, 180)].filter(Boolean) : []);

  const rawReason = safeStr(body.reason, 40) || 'other';
  const reason = ALLOWED_REPORT_REASONS.has(rawReason) ? rawReason : 'other';

  const report = {
    id: crypto.randomUUID(),
    reportedAt: new Date().toISOString(),
    reason,
    title,
    artist: safeStr(body.artist, 200),
    album: safeStr(body.album, 200),
    duration: safeNum(body.duration),
    language: safeStr(body.language, 40),
    lyricsProvider: safeStr(body.lyricsProvider, 60),
    searchQuery: rawQueries,
    selectedResult: rawSelected
      ? {
          id: safeStr(rawSelected.id, 60),
          trackName: safeStr(rawSelected.trackName, 200),
          artistName: safeStr(rawSelected.artistName, 200),
          albumName: safeStr(rawSelected.albumName, 200),
          duration: safeNum(rawSelected.duration),
          detectedScript: safeStr(rawSelected.detectedScript, 30),
          confidence: safeNum(rawSelected.confidence)
        }
      : null,
    cacheStatus: ['hit', 'miss', 'bypass'].includes(body.cacheStatus) ? body.cacheStatus : 'unknown'
  };

  if (lyricsReportsBuffer.length >= MAX_LYRICS_REPORTS_MEMORY) {
    lyricsReportsBuffer.shift();
  }
  lyricsReportsBuffer.push(report);

  if (process.env.NODE_ENV !== 'test') {
    try {
      const dir = path.dirname(LYRICS_REPORTS_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(LYRICS_REPORTS_PATH) && fs.statSync(LYRICS_REPORTS_PATH).size >= MAX_LYRICS_REPORTS_FILE_BYTES) {
        const lines = fs.readFileSync(LYRICS_REPORTS_PATH, 'utf8').trim().split('\n').slice(-100);
        fs.writeFileSync(LYRICS_REPORTS_PATH, lines.join('\n') + '\n', 'utf8');
      }
      fs.appendFileSync(LYRICS_REPORTS_PATH, JSON.stringify(report) + '\n', 'utf8');
    } catch (e) {
      console.warn('Could not persist lyrics report:', e.message);
    }
  }

  res.status(201).json({ success: true, reportId: report.id });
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

app.get('/api/youtube/config', (req, res) => {
  const enabled = Boolean(process.env.YOUTUBE_API_KEY?.trim());
  const quota = getYouTubeQuotaStatus();
  res.json({
    enabled,
    provider: 'youtube_data_api_v3',
    quotaExceeded: quota.quotaExceeded,
    dailyQuotaExceeded: quota.dailyQuotaExceeded,
    rateLimited: quota.rateLimited,
    reason: quota.reason,
    resetAt: quota.resetAt,
    retryAfterSeconds: quota.retryAfterSeconds,
    cachedTracksCount: quota.cachedTracksCount,
    message: !enabled
      ? 'YOUTUBE_API_KEY is not configured. Paste a YouTube URL or use available preview audio.'
      : quota.dailyQuotaExceeded
        ? 'YouTube Data API daily quota exceeded until midnight Pacific Time. Cached songs continue playing in full.'
        : quota.rateLimited
          ? 'YouTube Data API is temporarily rate-limited. Retrying automatically shortly.'
          : 'Official YouTube Data API v3 search enabled.'
  });
});

app.use('/api/candidate-videos', createRateLimiter({ windowMs: 60 * 1000, max: 90 }));

app.get('/api/candidate-videos', async (req, res) => {
  const { title, artist } = req.query;
  if (!title) return res.status(400).json({ error: 'Title is required' });

  try {
    const result = await getCandidateVideoIds(title, artist || '');
    if (Array.isArray(result)) {
      return res.json({
        videoIds: result,
        videoId: result[0] || null,
        available: result.length > 0,
        quotaExceeded: false,
        dailyQuotaExceeded: false,
        rateLimited: false,
        reason: result.length > 0 ? null : 'NO_EMBEDDABLE_RESULTS',
        message: null
      });
    }
    res.json({
      videoIds: result.videoIds || [],
      videoId: result.videoId || null,
      available: Boolean(result.available),
      cached: Boolean(result.cached),
      quotaExceeded: Boolean(result.quotaExceeded),
      dailyQuotaExceeded: Boolean(result.dailyQuotaExceeded),
      rateLimited: Boolean(result.rateLimited),
      resetAt: result.resetAt || null,
      retryAfterSeconds: result.retryAfterSeconds || 0,
      candidatesFound: typeof result.candidatesFound === 'number' ? result.candidatesFound : (result.videoIds?.length || 0),
      verifiedCount: typeof result.verifiedCount === 'number' ? result.verifiedCount : (result.videoIds?.length || 0),
      rejectedCount: typeof result.rejectedCount === 'number' ? result.rejectedCount : 0,
      cacheStatus: result.cacheStatus || (result.cached ? 'hit' : 'miss'),
      validationResult: result.validationResult || (result.available ? 'verified' : 'unknown'),
      reason: result.reason || null,
      message: result.message || null
    });
  } catch (err) {
    res.status(500).json({
      error: 'Could not look up official YouTube videos.',
      videoIds: [],
      videoId: null,
      available: false,
      quotaExceeded: false,
      dailyQuotaExceeded: false,
      rateLimited: false,
      reason: 'YOUTUBE_API_ERROR',
      message: 'YouTube Data API search failed.'
    });
  }
});

// Evict a cached YouTube video ID when the official IFrame player reports it deleted/private/unembeddable
app.post('/api/candidate-videos/invalidate', createRateLimiter({ windowMs: 60 * 1000, max: 10 }), (req, res) => {
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return res.status(403).json({ error: 'Forbidden origin.', code: 'ORIGIN_NOT_ALLOWED' });
  }
  const { title, artist, videoId } = req.body || {};
  const cleanTitle = safeStr(title, 200);
  const cleanArtist = safeStr(artist, 200) || '';
  const cleanId = safeStr(videoId, 20) || '';

  if (!cleanTitle || !/^[a-zA-Z0-9_-]{11}$/.test(cleanId)) {
    return res.status(400).json({ error: 'Valid track title and 11-character YouTube videoId are required.' });
  }

  const outcome = invalidateCachedVideoId(cleanTitle, cleanArtist, cleanId);
  res.json({
    success: true,
    evicted: outcome.evicted === true,
    remainingVideoIds: outcome.remainingVideoIds
  });
});

// ============================================================================
// SPOTIFY PUBLIC PLAYLIST IMPORT (Independent — No OAuth / No Premium Required)
// ============================================================================

const spotifyRemovedHandler = (req, res) => {
  res.status(410).json({
    error: 'Spotify account linking and Premium playback have been removed. AuraBeat works independently with public playlist import.',
    code: 'SPOTIFY_OAUTH_REMOVED',
    oauthEnabled: false,
    premiumRequired: false
  });
};

app.get('/api/spotify/config', (req, res) => {
  res.json({
    mode: 'public_import_only',
    oauthEnabled: false,
    premiumRequired: false,
    configured: false,
    message: 'AuraBeat works independently of Spotify Premium. Public Spotify playlist links can be imported without logging in.'
  });
});

// Explicitly return 410 Gone JSON for removed legacy OAuth / linking / Premium routes
app.get('/api/spotify/login', spotifyRemovedHandler);
app.get('/api/spotify/callback', spotifyRemovedHandler);
app.get('/callback', spotifyRemovedHandler);
app.post('/api/spotify/disconnect', spotifyRemovedHandler);
app.get('/api/spotify/token', spotifyRemovedHandler);
app.get('/api/spotify/user-playlists', spotifyRemovedHandler);
app.get('/api/spotify/saved-tracks', spotifyRemovedHandler);
app.get('/api/spotify/saved-albums', spotifyRemovedHandler);
app.post('/api/spotify/playlists/:id/items', spotifyRemovedHandler);
app.put('/api/spotify/saved-tracks', spotifyRemovedHandler);
app.get('/api/spotify/devices', spotifyRemovedHandler);
app.put('/api/spotify/transfer', spotifyRemovedHandler);
app.put('/api/spotify/play', spotifyRemovedHandler);
app.post('/api/spotify/playlists/save', spotifyRemovedHandler);

// Search catalog: uses Spotify client-credentials search if available, otherwise universal catalog
app.get('/api/spotify/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ tracks: [], artists: [], albums: [], source: 'universal' });

  try {
    const token = await getAccessToken();
    if (token) {
      const results = await searchSpotifyCatalog(q, token, 12);
      return res.json({ ...results, source: 'spotify' });
    }
  } catch (err) {
    console.warn('Spotify catalog search unavailable, using universal catalog:', err.response?.status || err.message);
  }

  try {
    const universal = await searchUniversalMusicCatalog(q, 20);
    res.json({ tracks: universal || [], artists: [], albums: [], source: 'universal' });
  } catch (err) {
    res.status(500).json({ error: 'Search failed. Please try again.' });
  }
});

// Fetch Public Spotify Playlist metadata & embed tracks by ID (no OAuth required)
app.get('/api/spotify/playlist/:id', async (req, res) => {
  const { id } = req.params;
  if (!id || !id.trim()) {
    return res.status(400).json({ error: 'Spotify playlist ID is required.', code: 'INVALID_SPOTIFY_URL' });
  }

  try {
    const playlist = await importSpotifyPlaylist(id.trim());
    res.json({ playlist });
  } catch (err) {
    console.warn('Public Spotify playlist fetch error:', err.message);
    res.status(err.statusCode || 422).json({
      error: err.message || 'Could not retrieve this public Spotify playlist.',
      code: err.code || 'SPOTIFY_PLAYLIST_UNAVAILABLE'
    });
  }
});

// Import ANY Public Spotify Playlist URL (strict validation, no OAuth required, zero fake tracks)
app.post('/api/spotify/import', async (req, res) => {
  const { url } = req.body || {};
  if (!url || !String(url).trim()) {
    return res.status(400).json({ error: 'Please paste a public Spotify playlist URL.', code: 'INVALID_SPOTIFY_URL' });
  }

  try {
    const playlist = await importSpotifyPlaylist(String(url).trim());
    res.json({ playlist });
  } catch (err) {
    console.warn('Public Spotify import error:', err.message);
    res.status(err.statusCode || 422).json({
      error: err.message || 'Could not import this Spotify playlist. Make sure it is a valid Public playlist URL.',
      code: err.code || 'SPOTIFY_PLAYLIST_UNAVAILABLE'
    });
  }
});

// Best-effort Spotify metadata lookup (optional app token only; never blocks playback)
app.post('/api/spotify/resolve-tracks', async (req, res) => {
  const { tracks } = req.body || {};
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return res.json({ resolved: [] });
  }

  try {
    const token = await getAccessToken();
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
  const { mood, existingTitles, page } = req.body || {};
  if (!mood) {
    return res.status(400).json({ error: 'Mood is required' });
  }

  try {
    const result = await getMoreTracksPage(mood, existingTitles || [], page);
    res.json({
      tracks: result.tracks,
      hasMore: result.hasMore,
      nextPage: result.nextPage,
      sourceExhausted: result.sourceExhausted,
      totalQueries: result.totalQueries
    });
  } catch (err) {
    console.error('Error handling /api/more-tracks:', err);
    res.status(500).json({ error: 'Failed to load more tracks' });
  }
});

// Proper JSON 404 handler for all unknown /api/* routes (any HTTP method)
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.', code: 'API_NOT_FOUND' });
});

// SPA Fallback with explicit 404 guards for missing /assets files
app.get('*', (req, res) => {
  if (req.path.startsWith('/assets/')) {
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

app._securityHelpers = {
  isAllowedOrigin,
  isTrustedProxyRequest,
  getClientIp,
  resolveGoogleRedirectUri,
  resolveAllowedReturnUrl,
  pendingGoogleLinks,
  createRateLimiter
};

module.exports = app;
