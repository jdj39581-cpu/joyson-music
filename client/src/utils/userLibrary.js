// client/src/utils/userLibrary.js
// Lightweight, honest localStorage helpers for JOYSON VIBES personalisation.
// Reuses existing AuraBeat storage keys without altering or deleting user data.

export const LIKED_SONGS_KEY = "aurabeat_liked_songs";
export const MOOD_HISTORY_KEY = "aurabeat_mood_history";
export const USER_PLAYLISTS_KEY = "aurabeat_user_playlists";
export const RECENTLY_PLAYED_KEY = "aurabeat_recently_played";
export const MAX_RECENTLY_PLAYED = 20;

export function normalizeLibraryTrackKey(title, artist = "") {
  const norm = (str) =>
    String(str || "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/\([^)]*\)/g, " ")
      .replace(/\[[^\]]*\]/g, " ")
      .match(/[\p{L}\p{M}\p{N}]/gu)?.join("") || "";
  const t = norm(title);
  const a = norm(artist);
  return t ? `${t}|${a}` : "";
}

function readJsonArray(key, storage) {
  try {
    const target = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return [];
    const raw = target.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadLikedSongsSafe(storage) {
  return readJsonArray(LIKED_SONGS_KEY, storage).filter((t) => t && typeof t.title === "string" && t.title.trim());
}

export function loadMoodHistorySafe(storage) {
  return readJsonArray(MOOD_HISTORY_KEY, storage)
    .filter((item) => typeof item === "string" && item.trim())
    .slice(0, 8);
}

export function loadUserPlaylistsSafe(storage) {
  return readJsonArray(USER_PLAYLISTS_KEY, storage)
    .filter((pl) => pl && typeof pl === "object" && !Array.isArray(pl) && typeof pl.title === "string" && pl.title.trim())
    .map((pl) => ({
      ...pl,
      tracks: Array.isArray(pl.tracks)
        ? pl.tracks.filter((t) => t && typeof t === "object" && typeof t.title === "string" && t.title.trim())
        : []
    }));
}

export function loadRecentlyPlayed(storage) {
  return readJsonArray(RECENTLY_PLAYED_KEY, storage)
    .filter((t) => t && typeof t.title === "string" && t.title.trim())
    .slice(0, MAX_RECENTLY_PLAYED);
}

export function recordRecentlyPlayed(track, existing = [], storage) {
  if (!track || typeof track.title !== "string" || !track.title.trim()) {
    return Array.isArray(existing) ? existing : [];
  }
  const key = normalizeLibraryTrackKey(track.title, track.artist);
  if (!key) return Array.isArray(existing) ? existing : [];

  const compact = {
    id: track.id || undefined,
    title: track.title.trim(),
    artist: track.artist || "",
    album: track.album || "",
    artworkUrl: track.artworkUrl || "",
    duration: track.duration || null,
    durationSeconds: track.durationSeconds || null,
    durationMs: track.durationMs || null,
    youtubeVideoId: track.youtubeVideoId || undefined,
    candidateVideoIds: Array.isArray(track.candidateVideoIds) ? track.candidateVideoIds.slice(0, 4) : undefined,
    previewUrl: track.previewUrl || undefined,
    language: track.language || undefined,
    playedAt: Date.now()
  };

  const filtered = (Array.isArray(existing) ? existing : []).filter(
    (item) => normalizeLibraryTrackKey(item?.title, item?.artist) !== key
  );
  const updated = [compact, ...filtered].slice(0, MAX_RECENTLY_PLAYED);

  try {
    const target = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (target) {
      target.setItem(RECENTLY_PLAYED_KEY, JSON.stringify(updated));
    }
  } catch {
    // Ignore storage quota errors on low-end devices
  }
  return updated;
}

export function getTimeGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  if (hour < 21) return "Good evening";
  return "Late night vibes";
}
