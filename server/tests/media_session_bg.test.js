const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_DIR = path.resolve(__dirname, '../..');

test('Media Session & background hygiene: no silent oscillator, idempotent play/pause, fresh refs & positionState', () => {
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');

  // 1. Ineffective subsonic silent oscillator removed completely
  assert.ok(!playerSrc.includes('BackgroundAudioKeepAlive'), 'Silent oscillator class must be removed');
  assert.ok(!playerSrc.includes('backgroundAudioKeepAlive'), 'No stray backgroundAudioKeepAlive calls may remain');
  assert.ok(!playerSrc.includes('osc.frequency.value = 15'), '15Hz keep-alive oscillator must be removed');

  // 2. Explicit idempotent play/pause handlers backed by fresh refs (never togglePlay!)
  assert.ok(playerSrc.includes('const pausePlayback = () =>'));
  assert.ok(playerSrc.includes('const resumePlayback = () =>'));
  assert.ok(playerSrc.includes('safeSet("play", () => resumePlaybackRef.current?.())'));
  assert.ok(playerSrc.includes('safeSet("pause", () => pausePlaybackRef.current?.())'));
  assert.ok(playerSrc.includes('safeSet("previoustrack", () => handlePrevTrackRef.current?.())'));
  assert.ok(playerSrc.includes('safeSet("nexttrack", () => handleNextTrackRef.current?.())'));
  assert.ok(playerSrc.includes('safeSet("seekto",'));
  assert.ok(playerSrc.includes('safeSet("seekforward",'));
  assert.ok(playerSrc.includes('safeSet("seekbackward",'));
  assert.ok(!playerSrc.includes('setActionHandler("play", () => togglePlay())'));
  assert.ok(!playerSrc.includes('setActionHandler("pause", () => togglePlay())'));

  // 3. Throttled setPositionState clamped safely to duration
  assert.ok(playerSrc.includes('navigator.mediaSession.setPositionState({'));
  assert.ok(playerSrc.includes('Math.max(0, Math.min(duration,'));
  assert.ok(playerSrc.includes('lastMediaPositionPushRef'));

  // 4. Correct JOYSON VIBES metadata & local app icon fallback
  assert.ok(playerSrc.includes('album: vibeTitle || "JOYSON VIBES"'));
  assert.ok(!playerSrc.includes('vibeTitle || "AuraBeat Spotify"'));
  assert.ok(playerSrc.includes('/icon-512.png'));
  assert.ok(playerSrc.includes('/icon-192.png'));
});

test('Resume-on-return sync & honest mobile YouTube background notice (never claims screen-off YouTube playback)', () => {
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');

  // 1. Visibility change checks real YouTube & HTML5 audio playback state on return
  assert.ok(playerSrc.includes("if (document.visibilityState !== 'visible') return;"));
  assert.ok(playerSrc.includes('const actuallyPlaying = ytState === 1;'));
  assert.ok(playerSrc.includes('const actuallyPlaying = !audioRef.current.paused && !audioRef.current.ended;'));

  // 2. Honest mobile background notice for embedded YouTube & honest Wake Lock copy
  assert.ok(playerSrc.includes('Embedded YouTube pauses when the screen locks or you switch apps.'));
  assert.ok(!playerSrc.includes('Guarantees phone lock-screen and minimized laptop background playback'));
  assert.ok(!playerSrc.includes('Keeps music playing continuously'));
  assert.ok(playerSrc.includes('keeps screen on while JOYSON VIBES is open.'));
  assert.ok(playerSrc.includes('title="Keep screen awake while listening"'));

  // 3. Existing core features preserved
  assert.ok(playerSrc.includes('publicApiFetch(`/api/candidate-videos?'));
  assert.ok(playerSrc.includes('publicApiFetch("/api/more-tracks"'));
  assert.ok(playerSrc.includes('<LyricsTheater'));
  assert.ok(playerSrc.includes('pendingSeekRef'));
});
