const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');

const PROJECT_DIR = path.resolve(__dirname, '../..');

test('Lyrics sync fix: LRC [offset:+/-ms] follows official LRC spec (positive shifts earlier, negative later)', () => {
  const { parseLrc } = require('../lyricsService');

  // Positive [offset:+1500] means display lyrics 1.5s EARLIER (subtract 1.5s)
  const earlier = parseLrc('[offset:+1500]\n[00:10.00] First line\n[00:15.50] Second line');
  const firstEarlier = earlier.find(l => l.text === 'First line');
  const secondEarlier = earlier.find(l => l.text === 'Second line');
  assert.equal(firstEarlier.time, 8.5);
  assert.equal(secondEarlier.time, 14.0);

  // Negative [offset:-1200] means display lyrics 1.2s LATER (add 1.2s)
  const later = parseLrc('[offset:-1200]\n[00:05.00] Delayed line');
  const delayed = later.find(l => l.text === 'Delayed line');
  assert.equal(delayed.time, 6.2);

  // Clamped safely at >= 0 when positive offset exceeds timestamp
  const clamped = parseLrc('[offset:+5000]\n[00:02.00] Start line');
  assert.equal(clamped[0].time, 0);

  // Enhanced word-level tags also honor the corrected offset sign
  const enh = parseLrc('[offset:+500]\n[00:10.00]<00:10.00>Hello <00:10.80>world');
  const enhLine = enh.find(l => !l.isInstrumental);
  assert.equal(enhLine.time, 9.5);
  assert.deepEqual(enhLine.words, [
    { time: 9.5, text: 'Hello' },
    { time: 10.3, text: 'world' }
  ]);
});

test('Lyrics sync fix: preserves alternate intro-timing cuts within 5s & prefers studio-close duration', async (t) => {
  const { scoreCandidate, getSynchronizedLyrics, clearLyricsCache } = require('../lyricsService');
  const sampleLines = (startSec, text) =>
    Array.from({ length: 8 }, (_, i) => {
      const total = startSec + i * 5;
      const mm = String(Math.floor(total / 60)).padStart(2, '0');
      const ss = String(total % 60).padStart(2, '0');
      return `[${mm}:${ss}.00] ${text} ${i}`;
    }).join('\n');

  // Duration-cut scoring prefers studio-exact match (<= 3s) over 18s-shifted video cut
  const exactScore = scoreCandidate(
    { trackName: 'Blinding Lights', artistName: 'The Weeknd', duration: 200, syncedLyrics: sampleLines(13, 'Yeah') },
    'Blinding Lights',
    'The Weeknd',
    200,
    '',
    'english'
  );
  const shiftedScore = scoreCandidate(
    { trackName: 'Blinding Lights', artistName: 'The Weeknd', duration: 218, syncedLyrics: sampleLines(31, 'Yeah') },
    'Blinding Lights',
    'The Weeknd',
    200,
    '',
    'english'
  );
  assert.ok(exactScore > shiftedScore + 80, `Expected exact cut (${exactScore}) to strongly beat 18s-shifted cut (${shiftedScore})`);

  // Alternate intro-offset cuts within 5s (218s intro 18s vs 219s intro 2s) must BOTH remain selectable
  clearLyricsCache();
  const origAdapter = axios.defaults.adapter;
  const resolvedOrig = typeof origAdapter === 'function' ? origAdapter : axios.getAdapter(origAdapter);
  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '');
    if (url.startsWith('https://lrclib.net/api/get')) {
      return { data: null, status: 404, statusText: 'Not Found', headers: {}, config };
    }
    if (url.startsWith('https://lrclib.net/api/search')) {
      return {
        data: [
          {
            id: 1001,
            trackName: 'Ra Ra Test',
            artistName: 'Test Singer',
            albumName: 'Test Album',
            duration: 218,
            syncedLyrics: sampleLines(18, 'ಗದ ಗದ ರಕ್ಕಮ್ಮ')
          },
          {
            id: 1002,
            trackName: 'Ra Ra Test',
            artistName: 'Test Singer',
            albumName: 'Test Album',
            duration: 219,
            syncedLyrics: sampleLines(2, 'ಗದ ಗದ ರಕ್ಕಮ್ಮ')
          }
        ],
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    }
    return resolvedOrig(config);
  };
  t.after(() => {
    axios.defaults.adapter = origAdapter;
    clearLyricsCache();
  });

  const res = await getSynchronizedLyrics({
    title: 'Ra Ra Test',
    artist: 'Test Singer',
    duration: 218,
    language: 'kannada'
  });
  assert.equal(res.found, true);
  assert.equal(res.synced, true);
  assert.equal(res.variants.length, 1, 'Alternate intro-offset cut within 5s must NOT be collapsed');
  assert.ok(res.variants[0].label.includes('intro'), 'Variant label should surface intro timing difference');
});

test('Lyrics sync fix: YouTube candidate ranking prefers Official Audio / Topic / Lyrical without touching cache', () => {
  const { scoreYouTubeAudioMatch, rankYouTubeCandidatesForSync } = require('../moodService');

  const candidates = [
    {
      id: 'mv1',
      snippet: { title: 'Hit Song Official Music Video | Full Video Song', channelTitle: 'BigLabel' },
      contentDetails: { duration: 'PT4M23S' } // 263s (longer acting intro)
    },
    {
      id: 'teaser1',
      snippet: { title: 'Hit Song Official Teaser Trailer', channelTitle: 'BigLabel' },
      contentDetails: { duration: 'PT1M10S' }
    },
    {
      id: 'lyric1',
      snippet: { title: 'Hit Song (Lyrical Video)', channelTitle: 'BigLabel' },
      contentDetails: { duration: 'PT3M24S' } // 204s
    },
    {
      id: 'topic1',
      snippet: { title: 'Hit Song', channelTitle: 'Artist Name - Topic' },
      contentDetails: { duration: 'PT3M20S' } // 200s (studio exact)
    }
  ];

  const ranked = rankYouTubeCandidatesForSync(candidates, 200);
  assert.equal(ranked[0].id, 'topic1', 'Topic / studio audio cut should rank #1');
  assert.equal(ranked[1].id, 'lyric1', 'Lyrical cut should beat music video with intro');
  assert.equal(ranked[2].id, 'mv1');
  assert.equal(ranked[3].id, 'teaser1', 'Teaser/trailer must rank last');
  assert.ok(scoreYouTubeAudioMatch(candidates[3], 200) > scoreYouTubeAudioMatch(candidates[0], 200));
});

test('Lyrics sync fix: Player clock hardening, offset preservation & LyricsTheater snap-scroll/mobile UI', () => {
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');
  const theaterSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/LyricsTheater.jsx'), 'utf8');
  const moodSrc = fs.readFileSync(path.join(PROJECT_DIR, 'server/moodService.js'), 'utf8');

  // 1. Seek snap-back guard & paused/buffering native YouTube scrub sync
  assert.ok(playerSrc.includes('pendingSeekRef.current = { target: clamped, expiresAt: Date.now() + 700 }'));
  assert.ok(playerSrc.includes('state === 1 || state === 2 || state === 3'));

  // 2. Manual sync offset preserved on same-track duration refinement
  assert.ok(playerSrc.includes('lastLyricsTrackIdentityRef'));
  assert.ok(playerSrc.includes('if (!isSameTrackDurationRefinement)'));

  // 3. Report uses effectiveLyricsLanguage
  assert.ok(playerSrc.includes('language: effectiveLyricsLanguage || activeTrack.language || ""'));

  // 4. LyricsTheater: snap-scroll on seekRevision, no redundant double scroll-smooth, >6s notice, mobile offset controls
  assert.ok(theaterSrc.includes('durationDiffSec > 6'));
  assert.ok(theaterSrc.includes('const behavior = isSeekJump ? "auto" : "smooth"'));
  assert.ok(theaterSrc.includes('lastCenteredSeekRef'));
  assert.ok(!theaterSrc.includes('scrollbar-thin scroll-smooth'));
  assert.ok(theaterSrc.includes('aria-label="Delay lyrics by 0.5 seconds"'));
  assert.ok(theaterSrc.includes('aria-label="Advance lyrics by 0.5 seconds"'));
  assert.ok(!theaterSrc.includes('hidden sm:flex items-center gap-1 bg-black/40'));
  assert.ok(!theaterSrc.includes('hidden md:flex items-center gap-1.5 bg-white/5'));

  // 5. YouTube videos.list adds snippet in same 1-unit call (zero extra quota!)
  assert.ok(moodSrc.includes("part: 'status,contentDetails,snippet'"));
});
