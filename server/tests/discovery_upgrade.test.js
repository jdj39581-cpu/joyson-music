const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_DIR = path.resolve(__dirname, '../..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('JOYSON VIBES discovery upgrade: userLibrary personalisation, bounds & Unicode dedup', async () => {
  const libUrl = pathToFileURL(path.join(PROJECT_DIR, 'client/src/utils/userLibrary.js')).href;
  const {
    loadLikedSongsSafe,
    loadRecentlyPlayed,
    recordRecentlyPlayed,
    normalizeLibraryTrackKey,
    getTimeGreeting,
    MAX_RECENTLY_PLAYED,
    LIKED_SONGS_KEY,
    RECENTLY_PLAYED_KEY
  } = await import(libUrl);

  const storage = createMemoryStorage();

  // Greeting helper across day segments
  assert.equal(getTimeGreeting(new Date('2026-01-01T09:00:00')), 'Good morning');
  assert.equal(getTimeGreeting(new Date('2026-01-01T14:00:00')), 'Good afternoon');
  assert.equal(getTimeGreeting(new Date('2026-01-01T19:00:00')), 'Good evening');
  assert.equal(getTimeGreeting(new Date('2026-01-01T23:00:00')), 'Late night vibes');

  // Unicode-safe key keeps distinct Indic titles distinct
  assert.notEqual(normalizeLibraryTrackKey('ಮನೆ', 'A'), normalizeLibraryTrackKey('ಮನ', 'A'));

  // Recently played records real listens, deduplicates & stays bounded to 20
  let recent = [];
  for (let i = 1; i <= 25; i++) {
    recent = recordRecentlyPlayed({ title: `Track ${i}`, artist: 'Artist' }, recent, storage);
  }
  assert.equal(recent.length, MAX_RECENTLY_PLAYED);
  assert.equal(recent[0].title, 'Track 25');

  // Re-playing an older track moves it to the front without duplicating
  recent = recordRecentlyPlayed({ title: 'Track 10', artist: 'Artist' }, recent, storage);
  assert.equal(recent.length, MAX_RECENTLY_PLAYED);
  assert.equal(recent[0].title, 'Track 10');
  assert.equal(recent.filter(t => t.title === 'Track 10').length, 1);

  const reloaded = loadRecentlyPlayed(storage);
  assert.equal(reloaded.length, MAX_RECENTLY_PLAYED);
  assert.equal(reloaded[0].title, 'Track 10');

  // Invalid / malformed JSON falls back safely to empty array
  storage.setItem(RECENTLY_PLAYED_KEY, '{broken');
  assert.deepEqual(loadRecentlyPlayed(storage), []);

  // Liked songs loader filters empty/invalid entries without deleting valid user records
  storage.setItem(LIKED_SONGS_KEY, JSON.stringify([{ title: 'Sanam Re', artist: 'Mithoon' }, { title: '' }, null]));
  assert.equal(loadLikedSongsSafe(storage).length, 1);
  assert.equal(loadLikedSongsSafe(storage)[0].title, 'Sanam Re');
});

test('JOYSON VIBES discovery upgrade: all 9 moods, honest data, skeleton, a11y & preserved contracts', () => {
  const discoverySrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/DiscoveryHome.jsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/styles/index.css'), 'utf8');

  // All 9 requested mood cards exist
  for (const mood of ['Happy', 'Sad', 'Romantic', 'Chill', 'Energetic', 'Focus', 'Party', 'Devotional', 'Relaxing']) {
    assert.ok(discoverySrc.includes(`title: "${mood}"`), `Missing mood card: ${mood}`);
  }

  // No hardcoded fake track counts in SPOTIFY_PLAYLISTS
  assert.ok(!/count:\s*"\d+\s+tracks"/.test(appSrc), 'Curated collection metadata must not show fabricated track counts');

  // Skeleton + shimmer respects reduced motion
  assert.ok(discoverySrc.includes('export function PlaylistSkeleton()'));
  assert.ok(cssSrc.includes('.jv-shimmer'));
  assert.ok(cssSrc.includes('@media (prefers-reduced-motion: reduce)'));

  // Preserved critical contracts: publicApiFetch, StartupSplash, BrandLogo, pagination, YouTube & lyrics
  assert.ok(appSrc.includes('publicApiFetch("/api/health"'));
  assert.ok(appSrc.includes('publicApiFetch("/api/spotify/import"'));
  assert.ok(appSrc.includes('<StartupSplash />'));
  assert.ok(appSrc.includes('<BrandLogo'));
  assert.ok(appSrc.includes('<DiscoveryHome'));
  assert.ok(playerSrc.includes('publicApiFetch(`/api/candidate-videos?'));
  assert.ok(playerSrc.includes('publicApiFetch("/api/more-tracks"'));
  assert.ok(playerSrc.includes('onTrackPlayed'));
  assert.ok(playerSrc.includes('onLikedChange'));
  assert.ok(playerSrc.includes('playExternalTrack'));
  assert.ok(playerSrc.includes('min-h-[44px]'));
});
