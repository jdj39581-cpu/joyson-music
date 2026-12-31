const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_DIR = path.resolve(__dirname, '../..');

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('Stage B #1: Wake Lock lifecycle does not self-cancel on activation and reacquires via ref', () => {
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');

  // Must NOT re-run cleanup/releaseWakeLock when wakeLockActive flips to true
  assert.ok(!playerSrc.includes('  }, [wakeLockActive]);'));
  assert.ok(playerSrc.includes('wakeLockActiveRef.current = wakeLockActive;'));
  assert.ok(playerSrc.includes('if (wakeLockSentinelRef.current && !wakeLockSentinelRef.current.released)'));
  assert.ok(playerSrc.includes('if (wakeLockSentinelRef.current === sentinel)'));
  assert.ok(playerSrc.includes('if (actuallyPlaying && wakeLockActiveRef.current)'));
  assert.ok(playerSrc.includes('releaseWakeLock();'));
  assert.ok(playerSrc.includes('keeps screen on while JOYSON VIBES is open.'));
});

test('Stage B #2: My Music rapid track-switching race is guarded by playRequestIdRef and ignores AbortError', () => {
  const myMusicSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/MyMusic.jsx'), 'utf8');

  assert.ok(myMusicSrc.includes('const playRequestIdRef = useRef(0);'));
  const bumps = myMusicSrc.match(/(\+\+playRequestIdRef\.current|playRequestIdRef\.current\s*\+=\s*1)/g) || [];
  assert.ok(bumps.length >= 5, 'playRequestIdRef must invalidate on play, resume, pause, remove, and clear');
  assert.ok(myMusicSrc.includes('if (!isMountedRef.current || reqId !== playRequestIdRef.current) return;'));
  assert.ok(myMusicSrc.includes('if (err?.name === "AbortError") return;'));
});

test('Stage B #3: Player keyboard shortcuts isolate My Music, modifiers & controls, and pause cancels async playback', () => {
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');

  assert.ok(playerSrc.includes("if (activeTabRef.current === 'local') return;"));
  assert.ok(playerSrc.includes('if (e.ctrlKey || e.metaKey || e.altKey) return;'));
  assert.ok(playerSrc.includes("['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(activeEl.tagName)"));
  assert.ok(playerSrc.includes('activeEl.isContentEditable'));
  assert.ok(playerSrc.includes('togglePlayRef.current?.()'));
  assert.ok(playerSrc.includes('toggleMuteRef.current?.()'));
  assert.ok(!playerSrc.includes('}, [isPlaying, currentTime, currentTrackIndex, isMuted, activePlaybackEngine]);'));

  // Cross-tab online/local race protection
  assert.ok(playerSrc.includes('activePlayRequestIdRef.current += 1;\n    clearPendingYtLoad();') ||
    playerSrc.includes('activePlayRequestIdRef.current += 1;\r\n    clearPendingYtLoad();'));
  const manualFn = playerSrc.slice(playerSrc.indexOf('const handlePlayManualYouTubeUrl'));
  assert.ok(manualFn.slice(0, 600).includes('onClaimMediaSession()'));
});

test('Stage B #4: LyricsTheater fullscreen uses document.body portal with 100dvh z-[100] and hides YouTube iframe compositing', () => {
  const theaterSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/LyricsTheater.jsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');

  assert.ok(theaterSrc.includes('import { createPortal } from "react-dom";'));
  assert.ok(theaterSrc.includes('createPortal('));
  assert.ok(theaterSrc.includes('fixed inset-0 h-[100dvh] z-[100]'));
  assert.ok(theaterSrc.includes('document.body'));
  assert.ok(playerSrc.includes('isLyricsFullscreen ? "invisible pointer-events-none" : ""'));
});

test('Stage B #5: Safe localStorage parsing recovers cleanly from corrupted JSON and non-array shapes', async () => {
  const libUrl = pathToFileURL(path.join(PROJECT_DIR, 'client/src/utils/userLibrary.js')).href;
  const {
    loadLikedSongsSafe,
    loadMoodHistorySafe,
    loadUserPlaylistsSafe,
    LIKED_SONGS_KEY,
    MOOD_HISTORY_KEY,
    USER_PLAYLISTS_KEY
  } = await import(libUrl);

  // Corrupted JSON never throws
  const broken = createMemoryStorage({
    [LIKED_SONGS_KEY]: '{broken',
    [MOOD_HISTORY_KEY]: 'not-json',
    [USER_PLAYLISTS_KEY]: '[1,2,'
  });
  assert.deepEqual(loadLikedSongsSafe(broken), []);
  assert.deepEqual(loadMoodHistorySafe(broken), []);
  assert.deepEqual(loadUserPlaylistsSafe(broken), []);

  // Non-array JSON objects/strings return []
  const wrongShape = createMemoryStorage({
    [LIKED_SONGS_KEY]: JSON.stringify({ oops: true }),
    [MOOD_HISTORY_KEY]: JSON.stringify('hello'),
    [USER_PLAYLISTS_KEY]: JSON.stringify(42)
  });
  assert.deepEqual(loadLikedSongsSafe(wrongShape), []);
  assert.deepEqual(loadMoodHistorySafe(wrongShape), []);
  assert.deepEqual(loadUserPlaylistsSafe(wrongShape), []);

  // Valid entries preserved while malformed entries filtered out
  const mixed = createMemoryStorage({
    [MOOD_HISTORY_KEY]: JSON.stringify(['Kannada', '', 123, 'Hindi', 'a', 'b', 'c', 'd', 'e', 'f', 'extra']),
    [USER_PLAYLISTS_KEY]: JSON.stringify([
      null,
      { title: '   ' },
      { id: 'p1', title: 'Roadtrip', tracks: [{ title: 'Sanam Re', artist: 'Mithoon' }, { nope: true }, null] },
      { id: 'p2', title: 'No Tracks', tracks: 'corrupt' }
    ])
  });
  assert.deepEqual(loadMoodHistorySafe(mixed), ['Kannada', 'Hindi', 'a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(loadUserPlaylistsSafe(mixed), [
    { id: 'p1', title: 'Roadtrip', tracks: [{ title: 'Sanam Re', artist: 'Mithoon' }] },
    { id: 'p2', title: 'No Tracks', tracks: [] }
  ]);

  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(appSrc.includes('loadUserPlaylistsSafe()'));
  assert.ok(appSrc.includes('loadMoodHistorySafe()'));
  assert.ok(playerSrc.includes('loadLikedSongsSafe()'));
});

test('Stage B #6: Search and playlist fetches abort stale requests and ignore AbortError', () => {
  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');

  assert.ok(appSrc.includes('const searchRequestIdRef = useRef(0);'));
  assert.ok(appSrc.includes('const playlistAbortRef = useRef(null);'));
  assert.ok(appSrc.includes('const playlistRequestIdRef = useRef(0);'));
  assert.ok(appSrc.includes('if (playlistAbortRef.current) playlistAbortRef.current.abort();'));
  assert.ok(appSrc.includes('if (reqId !== searchRequestIdRef.current || controller.signal.aborted) return;'));
  assert.ok(appSrc.includes('if (reqId !== playlistRequestIdRef.current || controller.signal.aborted) return;'));
  assert.ok(appSrc.includes('if (e?.name === "AbortError" || reqId !== playlistRequestIdRef.current || controller.signal.aborted) return;'));
});
