const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const { getSynchronizedLyrics, clearLyricsCache } = require('../lyricsService');
const app = require('../index');

const PROJECT_DIR = path.resolve(__dirname, '../..');

function makeSynced8(prefix) {
  return Array.from({ length: 8 }, (_, i) => `[00:${String(10 + i * 4).padStart(2, '0')}.00] ${prefix} line ${i + 1}`).join('\n');
}

test('Lyrics lifecycle: synced, plain, missing, 429/503/network failure, backend timeout, abort & stale-response protection', async (t) => {
  const origAdapter = axios.defaults.adapter;
  const resolvedOrigAdapter = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  clearLyricsCache();

  let mode = 'synced';
  let requestCounter = 0;

  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (!url.startsWith('https://lrclib.net/api/')) {
      return resolvedOrigAdapter(config);
    }
    requestCounter++;

    if (mode === 'network_error') {
      throw new Error('ECONNRESET');
    }
    if (mode === 'http_429') {
      const err = new Error('Too Many Requests');
      err.response = { status: 429, data: { error: 'rate_limit' } };
      throw err;
    }
    if (mode === 'http_503') {
      const err = new Error('Service Unavailable');
      err.response = { status: 503, data: { error: 'down' } };
      throw err;
    }
    if (url.includes('/api/get')) {
      const err = new Error('Not found');
      err.response = { status: 404, data: {} };
      throw err;
    }
    if (mode === 'synced') {
      return {
        data: [{
          id: 22080212,
          trackName: 'Make Some Noise For The Desi Boyz',
          artistName: 'Pritam, KK, Bob',
          albumName: 'Desi Boyz',
          duration: 245,
          syncedLyrics: makeSynced8('Desi Boyz')
        }],
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    if (mode === 'plain') {
      return {
        data: [{
          id: 901,
          trackName: 'Plain Song',
          artistName: 'Plain Artist',
          duration: 200,
          plainLyrics: 'First line plain\nSecond line plain\nThird line plain\nFourth line plain'
        }],
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    return { data: [], status: 200, statusText: 'OK', headers: {}, config };
  };

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    axios.defaults.adapter = origAdapter;
    clearLyricsCache();
    await new Promise(resolve => server.close(resolve));
  });

  // 1. Successful synchronized lyrics (exact Desi Boyz reproduction case)
  mode = 'synced';
  const r1 = await fetch(`${baseUrl}/api/lyrics?title=${encodeURIComponent('Make Some Noise For The Desi Boyz')}&artist=${encodeURIComponent('Pritam, KK, Bob')}&duration=245`);
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.found, true);
  assert.equal(j1.synced, true);
  assert.equal(j1.source, 'LRCLIB');
  assert.ok(j1.lyrics.length >= 8);

  // 2. Plain lyrics response
  clearLyricsCache();
  mode = 'plain';
  const r2 = await fetch(`${baseUrl}/api/lyrics?title=Plain%20Song&artist=Plain%20Artist&duration=200`);
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.found, true);
  assert.equal(j2.synced, false);
  assert.ok(j2.plainLines.length === 4);

  // 3. No lyrics found
  clearLyricsCache();
  mode = 'empty';
  const r3 = await fetch(`${baseUrl}/api/lyrics?title=MissingSong&artist=MissingArtist`);
  assert.equal(r3.status, 200);
  const j3 = await r3.json();
  assert.equal(j3.found, false);
  assert.equal(j3.synced, false);
  assert.ok(j3.message.toLowerCase().includes('unavailable'));

  // 4, 5, 6. Network failure, HTTP 429, and HTTP 503 all resolve cleanly (never hang) and are NOT cached
  for (const errMode of ['network_error', 'http_429', 'http_503']) {
    clearLyricsCache();
    requestCounter = 0;
    mode = errMode;
    const resErr = await fetch(`${baseUrl}/api/lyrics?title=ErrSong&artist=ErrArtist`);
    assert.equal(resErr.status, 200);
    const jErr = await resErr.json();
    assert.equal(jErr.found, false);
    assert.equal(jErr.synced, false);
    assert.ok(requestCounter <= 6, `Retries must be bounded for ${errMode} (saw ${requestCounter})`);

    // Confirm transient error was NOT cached
    const beforeRetry = requestCounter;
    mode = 'synced';
    await getSynchronizedLyrics({ title: 'ErrSong', artist: 'ErrArtist' });
    assert.ok(requestCounter > beforeRetry, `${errMode} must not be cached as permanent miss`);
  }

  // 7, 8, 9. Simulate Player.jsx request-lifecycle guard:
  // - Re-render on same key (e.g. isPlaying flips false->true or duration ticks 245.0->245.2) MUST NOT abort in-flight request
  // - Track change aborts previous request cleanly
  // - Stale response from previous request cannot overwrite newer track
  // - Client timeout always clears loading: false
  const createController = () => {
    let reqId = 0;
    let inFlightKey = '';
    let loadedKey = '';
    let activeAbort = null;
    let state = { loading: false, trackName: null, message: null };
    let abortedCount = 0;

    const trigger = (key, executor, timeoutMs = 150) => {
      if (loadedKey === key || inFlightKey === key) return 'skipped';
      if (activeAbort) {
        activeAbort.abort();
        abortedCount++;
      }
      const myId = ++reqId;
      const ctrl = new AbortController();
      let timedOut = false;
      activeAbort = ctrl;
      inFlightKey = key;
      loadedKey = '';
      state = { loading: true, trackName: null, message: null };

      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);

      const promise = executor(ctrl.signal)
        .then(data => {
          if (myId !== reqId) return 'stale_ignored';
          clearTimeout(timer);
          inFlightKey = '';
          loadedKey = key;
          activeAbort = null;
          state = { loading: false, trackName: data.trackName, message: data.message || null };
          return 'loaded';
        })
        .catch(err => {
          if (myId !== reqId) return 'stale_rejected';
          clearTimeout(timer);
          inFlightKey = '';
          loadedKey = '';
          activeAbort = null;
          state = {
            loading: false,
            trackName: null,
            message: timedOut ? 'Lyrics request timed out.' : (err.message || 'Lyrics unavailable.')
          };
          return 'error';
        });

      return { promise, ctrl };
    };

    return {
      trigger,
      getState: () => state,
      getAbortedCount: () => abortedCount
    };
  };

  // Same key triggered twice while in flight (simulates isPlaying flip during fetch!)
  const mgr = createController();
  let resolveA;
  const run1 = mgr.trigger('DesiBoyz::25', () => new Promise(r => { resolveA = r; }), 500);
  const run2 = mgr.trigger('DesiBoyz::25', () => new Promise(() => {}), 500);
  assert.equal(run2, 'skipped');
  assert.equal(mgr.getAbortedCount(), 0, 'Same-key re-render must NOT abort active request');
  resolveA({ trackName: 'Make Some Noise For The Desi Boyz' });
  await run1.promise;
  assert.equal(mgr.getState().loading, false);
  assert.equal(mgr.getState().trackName, 'Make Some Noise For The Desi Boyz');

  // Track change aborts A and ignores stale A resolution when B wins
  let resolveOld;
  const oldRun = mgr.trigger('OldTrack::20', () => new Promise(r => { resolveOld = r; }), 500);
  const newRun = mgr.trigger('NewTrack::22', () => Promise.resolve({ trackName: 'NewTrack' }), 500);
  assert.equal(mgr.getAbortedCount(), 1, 'Track change must abort old request');
  await newRun.promise;
  resolveOld({ trackName: 'OldTrack' });
  const staleOutcome = await oldRun.promise;
  assert.equal(staleOutcome, 'stale_ignored');
  assert.equal(mgr.getState().loading, false);
  assert.equal(mgr.getState().trackName, 'NewTrack');

  // Client timeout clears loading state
  const timeoutRun = mgr.trigger('SlowTrack::30', (signal) => new Promise((_, rej) => {
    signal.addEventListener('abort', () => rej(new Error('Aborted')));
  }), 50);
  await timeoutRun.promise;
  assert.equal(mgr.getState().loading, false);
  assert.equal(mgr.getState().message, 'Lyrics request timed out.');

  // 10. Static verification that Player.jsx implements the non-self-aborting lifecycle + timeout + res.ok check
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  assert.ok(playerSrc.includes('inFlightLyricsKeyRef'));
  assert.ok(playerSrc.includes('loadedLyricsKeyRef'));
  assert.ok(playerSrc.includes('activeLyricsRequestIdRef'));
  assert.ok(playerSrc.includes('if (loadedLyricsKeyRef.current === key || inFlightLyricsKeyRef.current === key)'));
  assert.ok(playerSrc.includes('12000'));
  assert.ok(playerSrc.includes('if (!res.ok)'));
  assert.ok(playerSrc.includes('Lyrics request timed out.'));
});
