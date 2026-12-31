// server/spotify.js
const axios = require('axios');
require('dotenv').config();

let cachedToken = null;
let tokenExpiresAt = 0;

const SPOTIFY_SCOPES = [
  'user-read-private',
  'user-read-email',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'user-library-modify',
  'streaming',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-modify-public',
  'playlist-modify-private'
].join(' ');

function formatDurationMs(durationMs) {
  if (!durationMs || isNaN(durationMs) || durationMs <= 0) return null;
  const mins = Math.floor(durationMs / 60000);
  const secs = Math.floor((durationMs % 60000) / 1000);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function mapSpotifyTrackObject(t, fallbackArtwork, fallbackAlbumName = 'Spotify') {
  if (!t || !t.name) return null;
  const durationMs = t.duration_ms || 0;
  const artistNames = (t.artists || []).map(a => a.name).filter(Boolean).join(', ') || 'Unknown Artist';
  const artwork = t.album?.images?.[0]?.url || fallbackArtwork || 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600';
  const isLocal = Boolean(t.is_local);
  const isPlayable = t.is_playable !== false && !isLocal && Boolean(t.id);
  const trackUri = t.uri || (t.id ? `spotify:track:${t.id}` : null);

  return {
    id: t.id || null,
    uri: trackUri,
    spotifyUri: trackUri,
    title: t.name,
    artist: artistNames,
    album: t.album?.name || fallbackAlbumName,
    duration: durationMs > 0 ? formatDurationMs(durationMs) : null,
    durationMs: durationMs > 0 ? durationMs : null,
    durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
    durationKnown: durationMs > 0,
    streamCount: isLocal ? 'Local File' : 'Spotify Official',
    popularity: t.popularity || 85,
    reason: isLocal ? 'Local Spotify File' : 'Official Spotify Track',
    artworkUrl: artwork,
    previewUrl: t.preview_url || null,
    spotifyUrl: t.external_urls?.spotify || (t.id ? `https://open.spotify.com/track/${t.id}` : null),
    youtubeUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(t.name + ' ' + artistNames)}`,
    candidateVideoIds: [],
    youtubeVideoId: null,
    isSpotify: true,
    isLocal,
    isPlayable,
    unavailable: !isPlayable,
    explicit: Boolean(t.explicit),
    restrictionReason: t.restrictions?.reason || null
  };
}

/**
 * Execute an authenticated Spotify Web API request while respecting 429 Retry-After headers
 */
async function spotifyApiRequest(config, retries = 1) {
  try {
    return await axios(config);
  } catch (err) {
    const status = err.response?.status;
    if (status === 429) {
      const retryHeader = err.response?.headers?.['retry-after'];
      const retrySec = Number(retryHeader) || 3;
      if (retries > 0 && retrySec > 0 && retrySec <= 5) {
        await new Promise(resolve => setTimeout(resolve, retrySec * 1000));
        return spotifyApiRequest(config, retries - 1);
      }
      const rateErr = new Error(`Spotify rate limit reached. Please retry after ${retrySec}s.`);
      rateErr.statusCode = 429;
      rateErr.retryAfter = retrySec;
      rateErr.code = 'SPOTIFY_RATE_LIMITED';
      throw rateErr;
    }
    throw err;
  }
}

/**
 * Obtain or return cached Spotify client credentials access token.
 */
async function getAccessToken() {
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt - 60000) {
    return cachedToken;
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    console.warn('Spotify Client ID or Secret missing in .env');
    return null;
  }

  try {
    const authString = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const response = await axios.post(
      'https://accounts.spotify.com/api/token',
      'grant_type=client_credentials',
      {
        headers: {
          Authorization: `Basic ${authString}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        timeout: 5000,
      }
    );

    cachedToken = response.data.access_token;
    tokenExpiresAt = now + (response.data.expires_in || 3600) * 1000;
    return cachedToken;
  } catch (err) {
    console.error('Failed to obtain Spotify token:', err.response?.data || err.message);
    return null;
  }
}

const spotifyPlaylistCache = new Map();
const MAX_SPOTIFY_CACHE_ENTRIES = 100;
const SPOTIFY_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

function getCachedSpotifyPlaylist(playlistId) {
  const entry = spotifyPlaylistCache.get(playlistId);
  if (!entry) return null;
  if (!entry.expiresAt || entry.expiresAt <= Date.now()) {
    spotifyPlaylistCache.delete(playlistId);
    return null;
  }
  return entry.value;
}

function setCachedSpotifyPlaylist(playlistId, value) {
  if (spotifyPlaylistCache.size >= MAX_SPOTIFY_CACHE_ENTRIES) {
    const oldestKey = spotifyPlaylistCache.keys().next().value;
    spotifyPlaylistCache.delete(oldestKey);
  }
  spotifyPlaylistCache.set(playlistId, {
    value,
    expiresAt: Date.now() + SPOTIFY_CACHE_TTL_MS
  });
}

function clearSpotifyPlaylistCache() {
  spotifyPlaylistCache.clear();
}

const ALLOWED_SPOTIFY_REDIRECT_HOSTS = new Set([
  'spotify.link',
  'spoti.fi',
  'open.spotify.com'
]);

function validateAllowedSpotifyUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_SPOTIFY_REDIRECT_HOSTS.has(host)) return null;
  return parsed;
}

/**
 * Safely resolve Spotify shortlinks (spotify.link / spoti.fi) by validating every redirect hop
 * against an exact Spotify hostname allowlist to prevent SSRF.
 */
async function resolveSpotifyShortlink(rawUrl, options = {}) {
  const httpClient = options.httpClient || axios;
  const maxHops = 5;
  let current = validateAllowedSpotifyUrl(rawUrl);
  if (!current) {
    throw new Error('Disallowed Spotify short link host.');
  }

  for (let hop = 0; hop < maxHops; hop++) {
    if (current.hostname.toLowerCase() === 'open.spotify.com') {
      return current.toString();
    }
    const res = await httpClient.head(current.toString(), {
      maxRedirects: 0,
      timeout: 5000,
      validateStatus: (status) => status >= 200 && status < 400
    });
    const location = res?.headers?.location || res?.headers?.Location;
    if (!location) {
      return res?.request?.res?.responseUrl && validateAllowedSpotifyUrl(res.request.res.responseUrl)
        ? res.request.res.responseUrl
        : current.toString();
    }
    let nextUrl;
    try {
      nextUrl = new URL(String(location), current.toString());
    } catch {
      throw new Error('Invalid redirect URL from Spotify short link.');
    }
    const validated = validateAllowedSpotifyUrl(nextUrl.toString());
    if (!validated) {
      throw new Error('Blocked unsafe redirect from Spotify short link.');
    }
    current = validated;
  }

  throw new Error('Too many redirects while resolving Spotify short link.');
}

/**
 * Validate and extract a Spotify playlist ID from a URL, URI, shortlink, or bare ID.
 * Rejects non-Spotify URLs and non-playlist Spotify links (tracks/albums/etc.).
 */
async function parseSpotifyPlaylistId(playlistIdOrUrl, options = {}) {
  let raw = String(playlistIdOrUrl || '').trim();
  if (!raw) {
    const err = new Error('Please paste a public Spotify playlist URL.');
    err.statusCode = 400;
    err.code = 'INVALID_SPOTIFY_URL';
    throw err;
  }

  // Only resolve known Spotify shortlinks with strict per-hop host allowlist
  if (/^https?:\/\/(spotify\.link|spoti\.fi)\//i.test(raw)) {
    try {
      raw = await resolveSpotifyShortlink(raw, options);
    } catch (e) {
      const err = new Error('Could not resolve Spotify short link. Please paste the full open.spotify.com/playlist/... URL.');
      err.statusCode = 400;
      err.code = 'INVALID_SPOTIFY_URL';
      throw err;
    }
  }

  // Accept official open.spotify.com/playlist/<id> URLs (with optional intl prefix or query params)
  const urlMatch = raw.match(/^https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?playlist\/([a-zA-Z0-9]{15,32})(?:[/?#]|$)/i);
  if (urlMatch) return urlMatch[1];

  // Accept spotify:playlist:<id> URI
  const uriMatch = raw.match(/^spotify:playlist:([a-zA-Z0-9]{15,32})$/i);
  if (uriMatch) return uriMatch[1];

  // Accept bare Spotify playlist ID (15-32 alphanumeric chars)
  if (/^[a-zA-Z0-9]{15,32}$/.test(raw)) return raw;

  const err = new Error('Invalid Spotify playlist URL. Use a link like https://open.spotify.com/playlist/...');
  err.statusCode = 400;
  err.code = 'INVALID_SPOTIFY_URL';
  throw err;
}

/**
 * Public playlist importer using Spotify's official oEmbed endpoint and public embed metadata.
 * Works without Spotify Premium or OAuth login. Never fabricates tracks if retrieval fails.
 */
async function importSpotifyPlaylist(playlistIdOrUrl) {
  const playlistId = await parseSpotifyPlaylistId(playlistIdOrUrl);

  const cached = getCachedSpotifyPlaylist(playlistId);
  if (cached) {
    return cached;
  }

  const canonicalUrl = `https://open.spotify.com/playlist/${playlistId}`;
  const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;

  // Fetch official Spotify oEmbed metadata in parallel with public embed player payload (with 429 Retry-After handling)
  const [oembedRes, embedRes] = await Promise.allSettled([
    spotifyApiRequest({
      method: 'get',
      url: `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`,
      timeout: 6000
    }),
    spotifyApiRequest({
      method: 'get',
      url: embedUrl,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 7000
    })
  ]);

  if (
    embedRes.status === 'rejected' &&
    embedRes.reason?.code === 'SPOTIFY_RATE_LIMITED'
  ) {
    throw embedRes.reason;
  }
  if (
    oembedRes.status === 'rejected' &&
    oembedRes.reason?.code === 'SPOTIFY_RATE_LIMITED' &&
    embedRes.status === 'rejected'
  ) {
    throw oembedRes.reason;
  }

  const oembed = oembedRes.status === 'fulfilled' ? oembedRes.value?.data : null;
  let entity = null;

  if (embedRes.status === 'fulfilled' && typeof embedRes.value?.data === 'string') {
    const html = embedRes.value.data;
    const tag = '<script id="__NEXT_DATA__" type="application/json">';
    const idx = html.indexOf(tag);
    if (idx !== -1) {
      const after = html.slice(idx + tag.length);
      const end = after.indexOf('</script>');
      if (end !== -1) {
        try {
          const data = JSON.parse(after.slice(0, end));
          entity = data.props?.pageProps?.state?.data?.entity || null;
        } catch (e) {}
      }
    }
  }

  if (!entity && !oembed) {
    const err = new Error('Could not retrieve this Spotify playlist. Make sure it is a Public playlist and try again.');
    err.statusCode = 422;
    err.code = 'SPOTIFY_PLAYLIST_UNAVAILABLE';
    throw err;
  }

  const images = entity?.visualIdentity?.image || [];
  const coverImage =
    oembed?.thumbnail_url ||
    (images.length > 0 ? (images[images.length - 1]?.url || images[0]?.url) : null) ||
    'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600';

  const rawTrackList = entity?.trackList || [];
  const title = entity?.name || oembed?.title || 'Spotify Playlist';

  // Only enrich the first 15 tracks with iTunes artwork in parallel (for speed); ALL tracks are preserved below.
  const resolvedArtworks = new Array(rawTrackList.length).fill(coverImage);
  const topTracks = rawTrackList.slice(0, 15);

  await Promise.allSettled(
    topTracks.map(async (t, i) => {
      try {
        const cleanTitle = (t.title || '').split('(')[0].split('-')[0].trim();
        const cleanArtist = (t.subtitle || '').split(',')[0].split('&')[0].trim();
        if (!cleanTitle) return;
        const itunesRes = await axios.get(
          `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTitle + ' ' + cleanArtist)}&entity=song&limit=1`,
          { timeout: 900 }
        );
        const item = itunesRes.data?.results?.[0];
        if (item && item.artworkUrl100) {
          resolvedArtworks[i] = item.artworkUrl100
            .replace('100x100bb.jpg', '600x600bb.jpg')
            .replace('100x100bb', '600x600bb');
        }
      } catch (e) {}
    })
  );

  const tracks = rawTrackList.map((t, i) => {
    const durationMs = t.duration || 0;
    const trackId = t.uri ? t.uri.replace('spotify:track:', '') : '';
    const uri = t.uri || (trackId ? `spotify:track:${trackId}` : null);
    return {
      id: trackId || null,
      uri,
      spotifyUri: uri,
      title: t.title,
      artist: t.subtitle,
      album: title,
      duration: durationMs > 0 ? formatDurationMs(durationMs) : null,
      durationMs: durationMs > 0 ? durationMs : null,
      durationSeconds: durationMs > 0 ? Math.round(durationMs / 1000) : null,
      durationKnown: durationMs > 0,
      streamCount: 'Spotify Public',
      popularity: 98 - (i % 20),
      reason: 'Imported from Public Spotify Playlist',
      artworkUrl: resolvedArtworks[i] || coverImage,
      previewUrl: t.audioPreview?.url || null,
      spotifyUrl: trackId ? `https://open.spotify.com/track/${trackId}` : canonicalUrl,
      youtubeUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent((t.title || '') + ' ' + (t.subtitle || ''))}`,
      candidateVideoIds: [],
      youtubeVideoId: null,
      isSpotify: true,
      isPlayable: t.isPlayable !== false,
      unavailable: t.isPlayable === false
    };
  });

  // Count exact unique vs duplicate tracks WITHOUT dropping any imported playlist entry
  const uniqueKeys = new Set();
  for (const t of tracks) {
    const key = t.id || t.uri || `${(t.title || '').toLowerCase()}::${(t.artist || '').toLowerCase()}`;
    uniqueKeys.add(key);
  }
  const uniqueTrackCount = uniqueKeys.size;
  const duplicateCount = tracks.length - uniqueTrackCount;
  const unavailableCount = tracks.filter(t => t.unavailable || t.isPlayable === false).length;
  const unknownDurationCount = tracks.filter(t => !t.durationKnown).length;

  // Detect real source total count from public metadata (never fabricate or scrape private APIs)
  let sourceTrackCount = null;
  const entityTotalCandidates = [
    entity?.total,
    entity?.trackCount,
    entity?.tracksCount,
    entity?.tracks?.total,
    entity?.stats?.trackCount
  ];
  for (const c of entityTotalCandidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c >= tracks.length) {
      sourceTrackCount = c;
      break;
    }
  }

  // Spotify's public embed caps trackList at 100 tracks; read public Open Graph meta description to check real total count
  if (sourceTrackCount === null && tracks.length >= 100) {
    try {
      const pageRes = await axios.get(canonicalUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AuraBeatBot/1.0)'
        },
        timeout: 4000
      });
      if (typeof pageRes?.data === 'string') {
        const metaMatch = pageRes.data.match(/(?:property=["']og:description["']|name=["']description["'])[^>]*content=["']([^"']+)["']/i);
        const desc = metaMatch?.[1] || '';
        const countMatch = desc.match(/(\d[\d,]*)\s+(?:songs?|tracks?|items?)\b/i);
        if (countMatch) {
          const parsedTotal = parseInt(countMatch[1].replace(/,/g, ''), 10);
          if (Number.isFinite(parsedTotal) && parsedTotal >= tracks.length) {
            sourceTrackCount = parsedTotal;
          }
        }
      }
    } catch (e) {}
  }

  const isTruncated = Boolean(
    (sourceTrackCount !== null && sourceTrackCount > tracks.length) ||
    (sourceTrackCount === null && tracks.length >= 100)
  );
  const partial = tracks.length === 0 || isTruncated;

  let notice = null;
  if (tracks.length === 0) {
    notice = 'Playlist title and artwork were loaded via official Spotify oEmbed, but Spotify did not expose individual tracks for this link.';
  } else if (sourceTrackCount !== null && sourceTrackCount > tracks.length) {
    notice = `Imported ${tracks.length} of ${sourceTrackCount} tracks. Spotify's public embed limits unauthenticated playlists to the first 100 tracks without full Spotify API access.`;
  } else if (isTruncated) {
    notice = `Imported ${tracks.length} tracks. Spotify's public embed may limit public playlists to 100 tracks without full Spotify API access.`;
  }

  const unknownTrackCount = sourceTrackCount !== null && sourceTrackCount > tracks.length
    ? sourceTrackCount - tracks.length
    : null;

  const playlistResult = {
    id: `spotify_${playlistId}`,
    spotifyPlaylistId: playlistId,
    title,
    description: entity?.description || (tracks.length === 0
      ? 'Metadata retrieved via official Spotify oEmbed. Tracklist is currently restricted or unavailable without full Spotify API access.'
      : isTruncated
        ? `Public Spotify playlist (${sourceTrackCount ? `${tracks.length} of ${sourceTrackCount}` : `${tracks.length}`} tracks exposed by Spotify's public embed).`
        : 'Public Spotify Playlist imported without Spotify Premium'),
    emoji: '🟢',
    color: 'from-[#1ed760] to-slate-900',
    artworkUrl: coverImage,
    spotifyUrl: canonicalUrl,
    embedUrl: oembed?.iframe_url || embedUrl,
    trackCount: tracks.length,
    tracksCount: tracks.length,
    importedCount: tracks.length,
    uniqueTrackCount,
    duplicateCount,
    unavailableCount,
    unknownDurationCount,
    unknownTrackCount,
    sourceTrackCount,
    isTruncated,
    tracks,
    source: tracks.length === 0 ? 'spotify_oembed' : 'spotify_public_embed',
    partial,
    notice,
    isSpotify: true
  };

  if (tracks.length > 0 && !isTruncated) {
    setCachedSpotifyPlaylist(playlistId, playlistResult);
  }
  return playlistResult;
}

/**
 * Generate Spotify OAuth 2.0 Authorization URL
 * Uses Confidential Code Flow when client secret exists on server, or PKCE if configured without secret.
 */
function getSpotifyAuthUrl(redirectUri, state, codeChallenge = null) {
  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!clientId) {
    throw new Error('SPOTIFY_CLIENT_ID is not configured on the server');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SPOTIFY_SCOPES,
    state,
    show_dialog: 'true'
  });

  if (codeChallenge && !clientSecret) {
    params.set('code_challenge_method', 'S256');
    params.set('code_challenge', codeChallenge);
  }

  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

/**
 * Exchange Authorization Code for User Access + Refresh Tokens
 */
async function handleSpotifyCallback(code, redirectUri, codeVerifier = null) {
  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!clientId) {
    throw new Error('SPOTIFY_CLIENT_ID is missing in server environment.');
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri
  });

  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };

  if (clientSecret) {
    const authString = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    headers.Authorization = `Basic ${authString}`;
  } else if (codeVerifier) {
    body.set('client_id', clientId);
    body.set('code_verifier', codeVerifier);
  } else {
    throw new Error('SPOTIFY_CLIENT_SECRET is missing and no PKCE code verifier is present.');
  }

  const res = await axios.post('https://accounts.spotify.com/api/token', body.toString(), {
    headers,
    timeout: 8000
  });

  return res.data;
}

/**
 * Refresh User Access Token using Refresh Token
 */
async function refreshUserAccessToken(refreshToken) {
  if (!refreshToken) throw new Error('Missing Spotify refresh token');
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken
  });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };

  if (clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  } else {
    body.set('client_id', clientId);
  }

  const res = await axios.post('https://accounts.spotify.com/api/token', body.toString(), {
    headers,
    timeout: 7000
  });

  return res.data;
}

/**
 * Fetch Current User's Spotify Profile
 */
async function getUserSpotifyProfile(userAccessToken) {
  const res = await axios.get('https://api.spotify.com/v1/me', {
    headers: { Authorization: `Bearer ${userAccessToken}` },
    timeout: 6000,
  });

  const u = res.data;
  const avatarUrl = u.images?.[0]?.url || null;
  return {
    id: u.id,
    displayName: u.display_name || u.id,
    display_name: u.display_name || u.id,
    email: u.email || null,
    avatarUrl,
    images: u.images || (avatarUrl ? [{ url: avatarUrl }] : []),
    spotifyUrl: u.external_urls?.spotify || `https://open.spotify.com/user/${u.id}`,
    followers: u.followers?.total || 0,
    product: u.product || 'free',
    country: u.country || null
  };
}

/**
 * Fetch ALL Current User's Personal & Followed Spotify Playlists (Paginated)
 */
async function getUserSpotifyPlaylists(userAccessToken) {
  const allPlaylists = [];
  let nextUrl = 'https://api.spotify.com/v1/me/playlists?limit=50';
  let page = 0;

  while (nextUrl && page < 20) {
    page++;
    const res = await axios.get(nextUrl, {
      headers: { Authorization: `Bearer ${userAccessToken}` },
      timeout: 7000,
    });

    const items = res.data.items || [];
    for (const p of items) {
      if (!p || !p.id) continue;
      const totalCount = p.items?.total ?? p.tracks?.total ?? 0;
      allPlaylists.push({
        id: `spotify_${p.id}`,
        spotifyPlaylistId: p.id,
        spotifyUri: p.uri || `spotify:playlist:${p.id}`,
        title: p.name || 'Untitled Playlist',
        description: p.description || 'Spotify Personal Playlist',
        owner: p.owner?.display_name || p.owner?.id || 'Spotify User',
        isPublic: p.public !== false,
        collaborative: Boolean(p.collaborative),
        emoji: '🟢',
        color: 'from-[#1ed760] to-cyan-900',
        artworkUrl: p.images?.[0]?.url || 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=400',
        trackCount: totalCount,
        tracksCount: totalCount,
        spotifyUrl: p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`,
        isSpotify: true
      });
    }
    nextUrl = res.data.next;
  }

  return allPlaylists;
}

/**
 * Fetch Current User's Saved / Liked Tracks directly from Spotify
 */
async function getUserSavedTracks(userAccessToken, maxPages = 4) {
  const tracks = [];
  let nextUrl = 'https://api.spotify.com/v1/me/tracks?limit=50';
  let page = 0;

  while (nextUrl && page < maxPages) {
    page++;
    const res = await axios.get(nextUrl, {
      headers: { Authorization: `Bearer ${userAccessToken}` },
      timeout: 7000
    });
    const items = res.data.items || [];
    for (const entry of items) {
      const rawTrack = entry?.item || entry?.track || (entry?.name ? entry : null);
      const mapped = mapSpotifyTrackObject(rawTrack, null, 'Liked Songs');
      if (mapped) tracks.push(mapped);
    }
    nextUrl = res.data.next;
  }

  return {
    id: 'spotify_liked_songs',
    spotifyPlaylistId: 'liked_songs',
    title: 'Liked Songs (Spotify)',
    description: 'Your saved tracks synced directly from your connected Spotify library',
    emoji: '💚',
    color: 'from-[#450af5] to-cyan-700',
    artworkUrl: tracks[0]?.artworkUrl || 'https://misc.scdn.co/liked-songs/liked-songs-640.png',
    trackCount: tracks.length,
    tracksCount: tracks.length,
    tracks,
    isSpotify: true,
    isSavedTracks: true
  };
}

/**
 * Fetch Spotify Playlist using User Access Token (Official API with Full Pagination) or Embed Fallback
 */
async function getSpotifyPlaylist(playlistIdOrUrl, userAccessToken = null) {
  let playlistId = (playlistIdOrUrl || '').trim();
  if (/^https?:\/\/(spotify\.link|spoti\.fi)\//i.test(playlistId)) {
    try {
      playlistId = await resolveSpotifyShortlink(playlistId);
    } catch (e) {
      const err = new Error('Could not resolve Spotify short link safely. Please paste the full https://open.spotify.com/playlist/... URL.');
      err.statusCode = 400;
      err.code = 'INVALID_SPOTIFY_URL';
      throw err;
    }
  }

  const match = playlistId.match(/playlist[\/:]([a-zA-Z0-9]+)/);
  if (match) {
    playlistId = match[1];
  }

  if (userAccessToken) {
    const detailsRes = await axios.get(
      `https://api.spotify.com/v1/playlists/${playlistId}`,
      {
        headers: { Authorization: `Bearer ${userAccessToken}` },
        timeout: 7000
      }
    );
    const playlistDetails = detailsRes.data;
    const playlistArtwork = playlistDetails?.images?.[0]?.url || 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600';
    const playlistName = playlistDetails?.name || 'Spotify Playlist';

    const allTracks = [];
    // Spotify Feb 2026 Web API uses /playlists/{id}/items; fallback to legacy /tracks if needed
    let nextUrl = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=100`;
    let pageCount = 0;

    const extractMappedFromPage = (itemsList) => {
      for (const entry of (itemsList || [])) {
        const rawObj = entry?.item || entry?.track || (entry?.name ? entry : null);
        if (!rawObj) continue;
        const mapped = mapSpotifyTrackObject(rawObj, playlistArtwork, playlistName);
        if (mapped) allTracks.push(mapped);
      }
    };

    try {
      while (nextUrl && pageCount < 25) {
        pageCount++;
        const itemsRes = await axios.get(nextUrl, {
          headers: { Authorization: `Bearer ${userAccessToken}` },
          timeout: 8000
        });
        extractMappedFromPage(itemsRes.data.items);
        nextUrl = itemsRes.data.next;
      }
    } catch (itemsErr) {
      const status = itemsErr.response?.status;
      // Legacy /tracks endpoint fallback if /items is unsupported on an older app/version
      if (allTracks.length === 0 && (status === 404 || status === 400 || status === 405)) {
        nextUrl = `https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=100`;
        pageCount = 0;
        while (nextUrl && pageCount < 25) {
          pageCount++;
          const tracksRes = await axios.get(nextUrl, {
            headers: { Authorization: `Bearer ${userAccessToken}` },
            timeout: 8000
          });
          extractMappedFromPage(tracksRes.data.items);
          nextUrl = tracksRes.data.next;
        }
      } else if (allTracks.length === 0) {
        // Check if embedded items or tracks already came inside detailsRes
        const embedded = playlistDetails?.items?.items || playlistDetails?.tracks?.items;
        if (Array.isArray(embedded) && embedded.length > 0) {
          extractMappedFromPage(embedded);
        } else if (playlistDetails?.public !== false) {
          // Public playlist fallback if Dev Mode /items endpoint returned 403 for followed/editorial playlist
          try {
            const pub = await importSpotifyPlaylist(playlistId);
            if (pub?.tracks?.length > 0) {
              return { ...pub, title: playlistName, artworkUrl: playlistArtwork };
            }
          } catch (e) {}
        }
        if (allTracks.length === 0) {
          throw itemsErr;
        }
      }
    }

    return {
      id: `spotify_${playlistId}`,
      spotifyPlaylistId: playlistId,
      spotifyUri: playlistDetails?.uri || `spotify:playlist:${playlistId}`,
      title: playlistName,
      description: playlistDetails?.description || 'Official Spotify Playlist',
      owner: playlistDetails?.owner?.display_name || playlistDetails?.owner?.id || 'Spotify User',
      emoji: '🟢',
      color: 'from-[#1ed760] to-cyan-900',
      artworkUrl: playlistArtwork,
      trackCount: allTracks.length,
      tracksCount: allTracks.length,
      spotifyUrl: playlistDetails?.external_urls?.spotify || `https://open.spotify.com/playlist/${playlistId}`,
      tracks: allTracks,
      isSpotify: true
    };
  }

  return await importSpotifyPlaylist(playlistId);
}

/**
 * Search official Spotify catalog using User Token or App Token
 */
async function searchSpotifyTracks(query, accessToken, limit = 10) {
  if (!query || !accessToken) return [];
  try {
    const res = await spotifyApiRequest({
      method: 'get',
      url: 'https://api.spotify.com/v1/search',
      params: { q: query, type: 'track', limit },
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 5000
    });
    const items = res.data?.tracks?.items || [];
    return items.map(t => mapSpotifyTrackObject(t, null, 'Spotify')).filter(Boolean);
  } catch (e) {
    return [];
  }
}

/**
 * Search real Spotify Tracks, Artists, and Albums cleanly
 */
async function searchSpotifyCatalog(query, accessToken, limit = 12) {
  if (!query || !accessToken) return { tracks: [], artists: [], albums: [] };
  const res = await spotifyApiRequest({
    method: 'get',
    url: 'https://api.spotify.com/v1/search',
    params: { q: query, type: 'track,artist,album', limit },
    headers: { Authorization: `Bearer ${accessToken}` },
    timeout: 6000
  });

  const tracks = (res.data?.tracks?.items || [])
    .map(t => mapSpotifyTrackObject(t, null, 'Spotify'))
    .filter(Boolean);

  const artists = (res.data?.artists?.items || []).map(a => ({
    id: a.id,
    name: a.name,
    artworkUrl: a.images?.[0]?.url || null,
    followers: a.followers?.total || 0,
    genres: (a.genres || []).slice(0, 3),
    spotifyUrl: a.external_urls?.spotify || `https://open.spotify.com/artist/${a.id}`
  }));

  const albums = (res.data?.albums?.items || []).map(al => ({
    id: al.id,
    name: al.name,
    artist: (al.artists || []).map(x => x.name).filter(Boolean).join(', ') || 'Unknown Artist',
    artworkUrl: al.images?.[0]?.url || null,
    releaseDate: al.release_date || null,
    totalTracks: al.total_tracks || 0,
    spotifyUrl: al.external_urls?.spotify || `https://open.spotify.com/album/${al.id}`
  }));

  return { tracks, artists, albums };
}

/**
 * Retrieve User's Saved Albums from Spotify Library
 */
async function getUserSavedAlbums(userAccessToken, maxPages = 2) {
  const albums = [];
  let nextUrl = 'https://api.spotify.com/v1/me/albums?limit=50';
  let page = 0;

  while (nextUrl && page < maxPages) {
    page++;
    const res = await spotifyApiRequest({
      method: 'get',
      url: nextUrl,
      headers: { Authorization: `Bearer ${userAccessToken}` },
      timeout: 7000
    });
    for (const entry of (res.data?.items || [])) {
      const al = entry?.album;
      if (!al || !al.id) continue;
      albums.push({
        id: al.id,
        name: al.name,
        artist: (al.artists || []).map(a => a.name).filter(Boolean).join(', ') || 'Unknown Artist',
        artworkUrl: al.images?.[0]?.url || null,
        releaseDate: al.release_date || null,
        totalTracks: al.total_tracks || al.tracks?.total || 0,
        spotifyUrl: al.external_urls?.spotify || `https://open.spotify.com/album/${al.id}`
      });
    }
    nextUrl = res.data?.next;
  }

  return albums;
}

/**
 * Add Track URIs to an Existing User-Owned Spotify Playlist
 */
async function addTracksToSpotifyPlaylist(userAccessToken, playlistId, trackUris = []) {
  const validUris = (trackUris || []).filter(u => typeof u === 'string' && u.startsWith('spotify:track:'));
  if (validUris.length === 0) throw new Error('At least one valid Spotify track URI is required.');
  const headers = { Authorization: `Bearer ${userAccessToken}`, 'Content-Type': 'application/json' };

  for (let i = 0; i < validUris.length; i += 100) {
    const batch = validUris.slice(i, i + 100);
    try {
      await spotifyApiRequest({
        method: 'post',
        url: `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/items`,
        data: { uris: batch },
        headers,
        timeout: 7000
      });
    } catch (err) {
      const st = err.response?.status;
      if (st === 404 || st === 405 || st === 400) {
        await spotifyApiRequest({
          method: 'post',
          url: `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks`,
          data: { uris: batch },
          headers,
          timeout: 7000
        });
      } else {
        throw err;
      }
    }
  }
  return { addedCount: validUris.length };
}

/**
 * Save Track IDs/URIs into the User's Spotify Liked Library when permitted
 */
async function saveSpotifyTracksForUser(userAccessToken, trackIds = []) {
  const cleanIds = (trackIds || [])
    .map(id => String(id || '').replace('spotify:track:', '').trim())
    .filter(Boolean)
    .slice(0, 50);
  if (cleanIds.length === 0) throw new Error('Valid Spotify track ID is required.');

  const headers = { Authorization: `Bearer ${userAccessToken}`, 'Content-Type': 'application/json' };
  const uris = cleanIds.map(id => `spotify:track:${id}`);

  try {
    await spotifyApiRequest({
      method: 'put',
      url: 'https://api.spotify.com/v1/me/library',
      params: { uris: uris.join(',') },
      headers,
      timeout: 7000
    });
    return { savedCount: cleanIds.length };
  } catch (err) {
    const st = err.response?.status;
    if (st === 404 || st === 405 || st === 400) {
      await spotifyApiRequest({
        method: 'put',
        url: 'https://api.spotify.com/v1/me/tracks',
        data: { ids: cleanIds },
        headers,
        timeout: 7000
      });
      return { savedCount: cleanIds.length };
    }
    throw err;
  }
}

/**
 * Fetch Active Spotify Connect Playback Devices
 */
async function getUserSpotifyDevices(userAccessToken) {
  const res = await spotifyApiRequest({
    method: 'get',
    url: 'https://api.spotify.com/v1/me/player/devices',
    headers: { Authorization: `Bearer ${userAccessToken}` },
    timeout: 6000
  });
  return res.data?.devices || [];
}

/**
 * Transfer Playback to a Selected Spotify Connect Device
 */
async function transferSpotifyPlayback(userAccessToken, deviceId, play = true) {
  if (!deviceId) throw new Error('Spotify deviceId is required.');
  await spotifyApiRequest({
    method: 'put',
    url: 'https://api.spotify.com/v1/me/player',
    data: { device_ids: [deviceId], play: Boolean(play) },
    headers: { Authorization: `Bearer ${userAccessToken}`, 'Content-Type': 'application/json' },
    timeout: 6000
  });
  return { success: true };
}

/**
 * Create a playlist in the user's actual Spotify account & add tracks (Honest API operation)
 */
async function createAndPopulateSpotifyPlaylist(userAccessToken, spotifyUserId, { name, description = '', trackUris = [], isPublic = false }) {
  const payload = {
    name: name || 'AuraBeat AI Mood Mix',
    description: description || 'Created with AuraBeat AI Mood Player',
    public: Boolean(isPublic)
  };
  const headers = {
    Authorization: `Bearer ${userAccessToken}`,
    'Content-Type': 'application/json'
  };

  let createRes;
  try {
    createRes = await spotifyApiRequest({
      method: 'post',
      url: 'https://api.spotify.com/v1/me/playlists',
      data: payload,
      headers,
      timeout: 7000
    });
  } catch (err) {
    const st = err.response?.status;
    if (st === 404 || st === 405 || st === 400) {
      createRes = await spotifyApiRequest({
        method: 'post',
        url: `https://api.spotify.com/v1/users/${encodeURIComponent(spotifyUserId)}/playlists`,
        data: payload,
        headers,
        timeout: 7000
      });
    } else {
      throw err;
    }
  }

  const created = createRes.data;
  const validUris = (trackUris || []).filter(u => typeof u === 'string' && u.startsWith('spotify:track:'));

  // Add items in batches of 100 (/items for 2026 API with /tracks fallback)
  if (validUris.length > 0) {
    await addTracksToSpotifyPlaylist(userAccessToken, created.id, validUris);
  }

  return {
    id: created.id,
    title: created.name,
    spotifyUrl: created.external_urls?.spotify || `https://open.spotify.com/playlist/${created.id}`,
    addedCount: validUris.length
  };
}

module.exports = {
  SPOTIFY_SCOPES,
  parseSpotifyPlaylistId,
  resolveSpotifyShortlink,
  getAccessToken,
  importSpotifyPlaylist,
  clearSpotifyPlaylistCache,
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
  createAndPopulateSpotifyPlaylist
};
