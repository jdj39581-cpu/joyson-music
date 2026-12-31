// server/userStore.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const SESSION_COOKIE = 'aurabeat_sid';
const GUEST_COOKIE = 'aurabeat_guest';
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function backupCorruptStoreFile(storePath) {
  try {
    if (!fs.existsSync(storePath)) return null;
    const backupPath = `${storePath}.corrupt.${Date.now()}.bak`;
    fs.copyFileSync(storePath, backupPath);
    try { fs.chmodSync(backupPath, 0o600); } catch {}
    return backupPath;
  } catch (backupErr) {
    console.error('Failed to back up corrupted user store file:', backupErr.message);
    return null;
  }
}

let storeCorrupted = false;

function buildStoreTempPath(storePath) {
  return `${storePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
}

function loadStoreFromPath(storePath = STORE_PATH) {
  ensureDataDir();
  if (!fs.existsSync(storePath)) {
    const initial = {
      meta: { sessionSecret: crypto.randomBytes(32).toString('hex') },
      users: {},
      guestSessions: {}
    };
    if (storePath === STORE_PATH) {
      saveStore(initial);
    }
    return initial;
  }
  try {
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('User store root must be a JSON object.');
    }
    if (!parsed.meta) parsed.meta = { sessionSecret: crypto.randomBytes(32).toString('hex') };
    if (!parsed.meta.sessionSecret) parsed.meta.sessionSecret = crypto.randomBytes(32).toString('hex');
    if (!parsed.users || typeof parsed.users !== 'object' || Array.isArray(parsed.users)) parsed.users = {};
    if (!parsed.guestSessions || typeof parsed.guestSessions !== 'object' || Array.isArray(parsed.guestSessions)) parsed.guestSessions = {};
    if (storePath === STORE_PATH) storeCorrupted = false;
    return parsed;
  } catch (err) {
    const backupPath = backupCorruptStoreFile(storePath);
    if (storePath === STORE_PATH) {
      storeCorrupted = true;
    }
    console.error(
      `User store corruption detected (${err.name}).` +
      (backupPath ? ` Preserved backup at ${path.basename(backupPath)}.` : ' Backup could not be written.') +
      ' Refusing automatic overwrites until recovery is addressed.'
    );
    return {
      meta: { sessionSecret: crypto.randomBytes(32).toString('hex') },
      users: {},
      guestSessions: {},
      _corrupted: true,
      _backupPath: backupPath
    };
  }
}

function loadStore() {
  return loadStoreFromPath(STORE_PATH);
}

function saveStoreToPath(store, storePath = STORE_PATH, options = {}) {
  const isCorruptLocked = options.corruptLocked !== undefined
    ? Boolean(options.corruptLocked)
    : (storePath === STORE_PATH && storeCorrupted);
  if (isCorruptLocked) {
    const err = new Error('User store is locked after corruption detection to prevent overwriting the original file. Restore or move the corrupt store.json first.');
    err.statusCode = 503;
    err.code = 'STORE_RECOVERY_REQUIRED';
    throw err;
  }
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = buildStoreTempPath(storePath);
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
  try { fs.chmodSync(storePath, 0o600); } catch {}
  return tmpPath;
}

function saveStore(store) {
  return saveStoreToPath(store, STORE_PATH);
}

let storeCache = loadStore();

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  if (!storeCache.meta?.sessionSecret) {
    storeCache.meta = { ...(storeCache.meta || {}), sessionSecret: crypto.randomBytes(32).toString('hex') };
    saveStore(storeCache);
  }
  return storeCache.meta.sessionSecret;
}

function getTokenEncryptionKey() {
  const raw =
    (process.env.TOKEN_ENCRYPTION_KEY && process.env.TOKEN_ENCRYPTION_KEY.trim()) ||
    (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim());
  if (raw) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  if (!storeCache.meta?.encryptionKey) {
    storeCache.meta = { ...(storeCache.meta || {}), encryptionKey: crypto.randomBytes(32).toString('hex') };
    saveStore(storeCache);
  }
  return crypto.createHash('sha256').update(storeCache.meta.encryptionKey).digest();
}

function encryptToken(plaintext) {
  if (!plaintext) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getTokenEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptToken(stored) {
  if (!stored || typeof stored !== 'string') return null;
  if (!stored.startsWith('enc:v1:')) {
    // Backward compatibility with legacy plaintext records before encryption upgrade
    return stored;
  }
  try {
    const [, , ivHex, tagHex, dataHex] = stored.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getTokenEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch (err) {
    console.warn('Spotify token decryption failed (key rotation or corrupted token):', err.message);
    return null;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function signToken(payloadObj) {
  const payload = {
    ...payloadObj,
    exp: Date.now() + SESSION_MAX_AGE_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (decoded.exp && Date.now() > decoded.exp) return null;
    return decoded;
  } catch (e) {
    return null;
  }
}

function parseCookies(req) {
  const header = req?.headers?.cookie;
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach(part => {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) return;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch (e) {
      cookies[key] = val;
    }
  });
  return cookies;
}

function isRequestHttps(req) {
  if (!req) return false;
  if (req.secure) return true;
  const fwd = req.headers?.['x-forwarded-proto'];
  if (typeof fwd === 'string' && fwd.split(',')[0].trim() === 'https') return true;
  return false;
}

function setCookie(res, name, value, req, maxAgeMs = SESSION_MAX_AGE_MS) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`
  ];
  if (isRequestHttps(req)) {
    parts.push('Secure');
  }
  const existing = res.getHeader('Set-Cookie');
  const nextCookie = parts.join('; ');
  if (!existing) {
    res.setHeader('Set-Cookie', nextCookie);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, nextCookie]);
  } else {
    res.setHeader('Set-Cookie', [existing, nextCookie]);
  }
}

function clearCookie(res, name, req) {
  setCookie(res, name, '', req, 0);
}

function getDefaultPreferences() {
  return {
    preferredLanguage: null,
    eqPreset: 'flat',
    eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    autoShowLyrics: true,
    volume: 0.85,
    crossfadeDuration: 0,
    moodHistory: [],
    customPlaylists: []
  };
}

function normalizePhone(phone) {
  if (!phone) return null;
  const cleaned = String(phone).trim().replace(/[\s\-().]/g, '');
  return cleaned.length >= 7 ? cleaned : null;
}

function createUser({ name, email = null, phone = null, password = null, authProvider = 'local', googleSub = null, avatarUrl = null }) {
  const normEmail = email ? String(email).trim().toLowerCase() : null;
  const normPhone = normalizePhone(phone);

  if (!normEmail && !normPhone) {
    throw new Error('A valid email address or phone number is required.');
  }
  if (normEmail && Object.values(storeCache.users).some(u => u.email === normEmail)) {
    throw new Error('An account with this email already exists.');
  }
  if (normPhone && Object.values(storeCache.users).some(u => u.phone && u.phone === normPhone)) {
    throw new Error('An account with this phone number already exists.');
  }

  const id = 'usr_' + crypto.randomUUID();
  const fallbackName = normEmail ? normEmail.split('@')[0] : (normPhone || 'AuraBeat User');
  const user = {
    id,
    name: String(name || fallbackName).trim(),
    email: normEmail,
    phone: normPhone,
    avatarUrl: avatarUrl || null,
    authProvider, // 'local' | 'phone' | 'google' | 'local+google' — strictly separate from Spotify
    googleSub: googleSub || null,
    passwordHash: password ? hashPassword(password) : null,
    preferences: getDefaultPreferences(),
    spotify: null, // Explicitly empty until user connects Spotify OAuth separately
    createdAt: new Date().toISOString()
  };

  storeCache.users[id] = user;
  saveStore(storeCache);
  return user;
}

function findUserByEmail(email) {
  const normEmail = String(email || '').trim().toLowerCase();
  if (!normEmail) return null;
  return Object.values(storeCache.users).find(u => u.email === normEmail) || null;
}

function findUserByPhone(phone) {
  const normPhone = normalizePhone(phone);
  if (!normPhone) return null;
  return Object.values(storeCache.users).find(u => u.phone === normPhone) || null;
}

function findUserByIdentifier(identifier) {
  if (!identifier) return null;
  const trimmed = String(identifier).trim();
  if (trimmed.includes('@')) {
    return findUserByEmail(trimmed);
  }
  return findUserByPhone(trimmed) || findUserByEmail(trimmed);
}

function findUserById(userId) {
  if (!userId) return null;
  return storeCache.users[userId] || null;
}

function resolveGoogleAuth({ googleSub, email, emailVerified = false, name, avatarUrl }) {
  const normSub = googleSub ? String(googleSub).trim() : '';
  const normEmail = email ? String(email).trim().toLowerCase() : '';
  const isVerified = emailVerified === true || emailVerified === 'true';

  if (!normSub || !normEmail) {
    const err = new Error('Google profile is missing required subject ID or verified email.');
    err.statusCode = 401;
    throw err;
  }
  if (!isVerified) {
    const err = new Error('Your Google account email must be verified before signing in.');
    err.statusCode = 401;
    throw err;
  }

  // 1. Existing Google account matched by immutable Google subject ID
  const bySub = Object.values(storeCache.users).find(u => u.googleSub === normSub);
  if (bySub) {
    let changed = false;
    if (name && bySub.name !== String(name).trim()) {
      bySub.name = String(name).trim();
      changed = true;
    }
    if (avatarUrl && bySub.avatarUrl !== avatarUrl) {
      bySub.avatarUrl = avatarUrl;
      changed = true;
    }
    if (changed) saveStore(storeCache);
    return { status: 'authenticated', user: bySub, isNewUser: false };
  }

  // 2. Check if another account already uses this email
  const byEmail = findUserByEmail(normEmail);
  if (byEmail) {
    // Existing email/password (or phone) account MUST verify ownership before linking Google
    if (byEmail.passwordHash) {
      return {
        status: 'link_required',
        userId: byEmail.id,
        email: byEmail.email,
        existingAuthProvider: byEmail.authProvider || 'local'
      };
    }

    // Legacy Google-only record missing sub (unlikely, safe because no passwordHash exists)
    byEmail.googleSub = normSub;
    if (name) byEmail.name = byEmail.name || String(name).trim();
    if (avatarUrl && !byEmail.avatarUrl) byEmail.avatarUrl = avatarUrl;
    saveStore(storeCache);
    return { status: 'authenticated', user: byEmail, isNewUser: false };
  }

  // 3. Brand new Google user -> automatically register a new AuraBeat account
  const newUser = createUser({
    name,
    email: normEmail,
    authProvider: 'google',
    googleSub: normSub,
    avatarUrl
  });
  return { status: 'authenticated', user: newUser, isNewUser: true };
}

function linkGoogleToVerifiedUser(userId, { googleSub, name, avatarUrl }) {
  const user = findUserById(userId);
  if (!user) throw new Error('Account no longer exists.');
  if (user.googleSub && user.googleSub !== googleSub) {
    throw new Error('This account is already linked to a different Google profile.');
  }
  user.googleSub = googleSub;
  user.authProvider = user.passwordHash ? 'local+google' : 'google';
  if (name && !user.name) user.name = String(name).trim();
  if (avatarUrl && !user.avatarUrl) user.avatarUrl = avatarUrl;
  saveStore(storeCache);
  return user;
}

const MAX_PREFERENCES_BYTES = 32 * 1024;
const ALLOWED_PREFERENCE_KEYS = new Set([
  'preferredLanguage',
  'eqPreset',
  'eqGains',
  'autoShowLyrics',
  'volume',
  'crossfadeDuration',
  'moodHistory',
  'customPlaylists'
]);

function sanitizePreferencesPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    const err = new Error('Preferences payload must be a JSON object.');
    err.statusCode = 400;
    throw err;
  }

  const sanitized = {};
  for (const key of Object.keys(patch)) {
    if (!ALLOWED_PREFERENCE_KEYS.has(key)) continue;
    const val = patch[key];

    if (key === 'preferredLanguage') {
      if (val === null || val === '') {
        sanitized.preferredLanguage = null;
      } else if (typeof val === 'string') {
        sanitized.preferredLanguage = val.trim().slice(0, 40) || null;
      }
    } else if (key === 'eqPreset') {
      if (typeof val === 'string') {
        sanitized.eqPreset = val.trim().slice(0, 32) || 'flat';
      }
    } else if (key === 'eqGains') {
      if (Array.isArray(val) && val.length === 10 && val.every(n => typeof n === 'number' && Number.isFinite(n))) {
        sanitized.eqGains = val.map(n => Math.max(-12, Math.min(12, n)));
      }
    } else if (key === 'autoShowLyrics') {
      if (typeof val === 'boolean') {
        sanitized.autoShowLyrics = val;
      }
    } else if (key === 'volume') {
      if (typeof val === 'number' && Number.isFinite(val)) {
        sanitized.volume = Math.max(0, Math.min(1, val));
      }
    } else if (key === 'crossfadeDuration') {
      if (typeof val === 'number' && Number.isFinite(val)) {
        sanitized.crossfadeDuration = Math.max(0, Math.min(12, Math.round(val)));
      }
    } else if (key === 'moodHistory') {
      if (Array.isArray(val)) {
        sanitized.moodHistory = val
          .filter(item => typeof item === 'string' && item.trim())
          .slice(0, 30)
          .map(item => item.trim().slice(0, 120));
      }
    } else if (key === 'customPlaylists') {
      if (Array.isArray(val)) {
        sanitized.customPlaylists = val.slice(0, 20).filter(pl => pl && typeof pl === 'object' && !Array.isArray(pl)).map(pl => ({
          id: typeof pl.id === 'string' ? pl.id.slice(0, 80) : '',
          title: typeof pl.title === 'string' ? pl.title.trim().slice(0, 100) : '',
          description: typeof pl.description === 'string' ? pl.description.trim().slice(0, 240) : '',
          emoji: typeof pl.emoji === 'string' ? pl.emoji.slice(0, 8) : '🎵',
          tracks: Array.isArray(pl.tracks)
            ? pl.tracks.slice(0, 100).filter(t => t && typeof t === 'object' && typeof t.title === 'string').map(t => ({
                title: t.title.trim().slice(0, 200),
                artist: typeof t.artist === 'string' ? t.artist.trim().slice(0, 200) : '',
                album: typeof t.album === 'string' ? t.album.trim().slice(0, 200) : ''
              }))
            : []
        }));
      }
    }
  }

  return sanitized;
}

function updateUserPreferences(userId, patch) {
  const user = storeCache.users[userId];
  if (!user) return null;
  const sanitizedPatch = sanitizePreferencesPatch(patch);
  const nextPrefs = {
    ...getDefaultPreferences(),
    ...(user.preferences || {}),
    ...sanitizedPatch
  };
  if (Buffer.byteLength(JSON.stringify(nextPrefs), 'utf8') > MAX_PREFERENCES_BYTES) {
    const err = new Error('Preferences payload exceeds maximum allowed size.');
    err.statusCode = 400;
    throw err;
  }
  user.preferences = nextPrefs;
  saveStore(storeCache);
  return user.preferences;
}

function getSessionContext(req, res, createGuestIfMissing = false) {
  const cookies = parseCookies(req);
  let user = null;

  if (cookies[SESSION_COOKIE]) {
    const decoded = verifyToken(cookies[SESSION_COOKIE]);
    if (decoded?.uid) {
      user = findUserById(decoded.uid);
    }
  }

  let guestId = null;
  if (cookies[GUEST_COOKIE]) {
    const decodedGuest = verifyToken(cookies[GUEST_COOKIE]);
    if (decodedGuest?.gid) {
      guestId = decodedGuest.gid;
    }
  }

  if (!user && !guestId && createGuestIfMissing && res) {
    guestId = 'gst_' + crypto.randomUUID();
    const guestToken = signToken({ gid: guestId });
    setCookie(res, GUEST_COOKIE, guestToken, req);
  }

  return { user, guestId };
}

function issueUserSessionCookie(res, user, req) {
  const token = signToken({ uid: user.id });
  setCookie(res, SESSION_COOKIE, token, req);
}

function issueGuestSessionCookie(res, guestId, req) {
  if (!guestId || !res) return;
  const token = signToken({ gid: guestId });
  setCookie(res, GUEST_COOKIE, token, req);
}

function clearUserSessionCookie(res, req) {
  clearCookie(res, SESSION_COOKIE, req);
}

function hydrateSpotifyConnection(stored) {
  if (!stored || !stored.connected) return null;
  const accessToken = decryptToken(stored.accessTokenEnc || stored.accessToken);
  const refreshToken = decryptToken(stored.refreshTokenEnc || stored.refreshToken);
  if (!accessToken) return null;
  return {
    connected: true,
    spotifyAccountId: stored.spotifyAccountId || stored.profile?.id || null,
    accessToken,
    refreshToken,
    expiresAt: stored.expiresAt || null,
    scope: stored.scope || '',
    profile: stored.profile || null,
    connectedAt: stored.connectedAt || stored.updatedAt || null,
    updatedAt: stored.updatedAt || null
  };
}

function getSpotifyConnection({ userId, guestId }) {
  if (userId && storeCache.users[userId]) {
    return hydrateSpotifyConnection(storeCache.users[userId].spotify);
  }
  if (guestId && storeCache.guestSessions[guestId]) {
    return hydrateSpotifyConnection(storeCache.guestSessions[guestId].spotify);
  }
  return null;
}

function setSpotifyConnection({ userId, guestId }, spotifyData) {
  const spotifyAccountId = spotifyData.profile?.id || spotifyData.spotifyAccountId || null;

  // Prevent silently linking the same Spotify account ID to a different AuraBeat user account
  if (userId && spotifyAccountId) {
    const conflictingUser = Object.values(storeCache.users).find(
      u => u.id !== userId && u.spotify?.connected && (u.spotify.spotifyAccountId === spotifyAccountId || u.spotify.profile?.id === spotifyAccountId)
    );
    if (conflictingUser) {
      const err = new Error('This Spotify account is already linked to another AuraBeat user. Disconnect it there first.');
      err.statusCode = 409;
      err.code = 'SPOTIFY_ACCOUNT_ALREADY_LINKED';
      throw err;
    }
  }

  const nowIso = new Date().toISOString();

  if (userId && storeCache.users[userId]) {
    const existing = storeCache.users[userId].spotify;
    const prevRefresh = decryptToken(existing?.refreshTokenEnc || existing?.refreshToken);
    const effectiveRefresh = spotifyData.refreshToken || prevRefresh || null;
    const storedRecord = {
      connected: true,
      spotifyAccountId,
      accessTokenEnc: encryptToken(spotifyData.accessToken),
      refreshTokenEnc: encryptToken(effectiveRefresh),
      expiresAt: spotifyData.expiresAt || (Date.now() + 3600 * 1000),
      scope: spotifyData.scope || '',
      profile: spotifyData.profile || null,
      connectedAt: existing?.connectedAt || nowIso,
      updatedAt: nowIso
    };
    storeCache.users[userId].spotify = storedRecord;
    saveStore(storeCache);
    return hydrateSpotifyConnection(storedRecord);
  }

  if (guestId) {
    const existing = storeCache.guestSessions[guestId]?.spotify;
    const prevRefresh = decryptToken(existing?.refreshTokenEnc || existing?.refreshToken);
    const effectiveRefresh = spotifyData.refreshToken || prevRefresh || null;
    const storedRecord = {
      connected: true,
      spotifyAccountId,
      accessTokenEnc: encryptToken(spotifyData.accessToken),
      refreshTokenEnc: encryptToken(effectiveRefresh),
      expiresAt: spotifyData.expiresAt || (Date.now() + 3600 * 1000),
      scope: spotifyData.scope || '',
      profile: spotifyData.profile || null,
      connectedAt: existing?.connectedAt || nowIso,
      updatedAt: nowIso
    };
    storeCache.guestSessions[guestId] = {
      spotify: storedRecord,
      updatedAt: nowIso
    };
    saveStore(storeCache);
    return hydrateSpotifyConnection(storedRecord);
  }

  return null;
}

function clearSpotifyConnection({ userId, guestId }) {
  let cleared = false;
  if (userId && storeCache.users[userId] && storeCache.users[userId].spotify) {
    storeCache.users[userId].spotify = null;
    cleared = true;
  }
  if (guestId && storeCache.guestSessions[guestId]) {
    storeCache.guestSessions[guestId].spotify = null;
    cleared = true;
  }
  if (cleared) saveStore(storeCache);
  return cleared;
}

function toSafeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email || null,
    phone: user.phone || null,
    avatarUrl: user.avatarUrl || null,
    authProvider: user.authProvider || 'local',
    preferences: { ...getDefaultPreferences(), ...(user.preferences || {}) },
    createdAt: user.createdAt
  };
}

function toSafeSpotify(spotify) {
  if (!spotify || !spotify.connected || (!spotify.accessToken && !spotify.accessTokenEnc)) {
    return { connected: false, spotifyAccountId: null, profile: null, hasPremium: false };
  }
  const product = (spotify.profile?.product || '').toLowerCase();
  return {
    connected: true,
    spotifyAccountId: spotify.spotifyAccountId || spotify.profile?.id || null,
    profile: spotify.profile || null,
    hasPremium: product === 'premium',
    expiresAt: spotify.expiresAt || null,
    scope: spotify.scope || '',
    connectedAt: spotify.connectedAt || null,
    updatedAt: spotify.updatedAt || null
  };
}

module.exports = {
  hashPassword,
  verifyPassword,
  createUser,
  findUserByEmail,
  findUserByPhone,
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
  toSafeSpotify,
  getDefaultPreferences,
  sanitizePreferencesPatch,
  loadStoreFromPath,
  saveStoreToPath,
  buildStoreTempPath
};
