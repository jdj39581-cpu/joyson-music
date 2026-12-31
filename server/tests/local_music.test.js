const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_DIR = path.resolve(__dirname, '../..');

function buildId3v23Buffer(frames) {
  const frameChunks = [];
  for (const [id, text, encoding = 3] of frames) {
    const idBytes = Buffer.from(id, 'ascii');
    const textBytes =
      encoding === 3 ? Buffer.from(text, 'utf8') : Buffer.from(text, 'latin1');
    const payload = Buffer.concat([Buffer.from([encoding]), textBytes]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(payload.length, 0);
    frameChunks.push(idBytes, size, Buffer.from([0, 0]), payload);
  }
  const body = Buffer.concat(frameChunks);
  const tagSize = body.length;
  const header = Buffer.from([
    0x49, 0x44, 0x33, // "ID3"
    0x03, 0x00, // v2.3
    0x00, // flags
    (tagSize >> 21) & 0x7f,
    (tagSize >> 14) & 0x7f,
    (tagSize >> 7) & 0x7f,
    tagSize & 0x7f
  ]);
  const full = Buffer.concat([header, body]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

function buildMp4AtomBuffer(atoms) {
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write('ftypM4A ', 4, 'ascii');

  const chunks = [ftyp];
  for (const [codeBytes, text] of atoms) {
    const textBuf = Buffer.from(text, 'utf8');
    const dataBoxLen = 16 + textBuf.length;
    const dataBox = Buffer.alloc(16);
    dataBox.writeUInt32BE(dataBoxLen, 0);
    dataBox.write('data', 4, 'ascii');
    dataBox.writeUInt32BE(1, 8); // UTF-8 flag
    dataBox.writeUInt32BE(0, 12);

    const atomLen = 8 + dataBoxLen;
    const atomHeader = Buffer.alloc(4);
    atomHeader.writeUInt32BE(atomLen, 0);
    chunks.push(atomHeader, Buffer.from(codeBytes), dataBox, textBuf);
  }

  const full = Buffer.concat(chunks);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

test('My Music helpers: formats, Unicode filename parsing, ID3v2 & MP4 tag reading', async () => {
  const modUrl = pathToFileURL(path.join(PROJECT_DIR, 'client/src/utils/localMusic.js')).href;
  const {
    isSupportedAudioFile,
    getFileFormatLabel,
    parseFilenameMetadata,
    parseAudioTagsFromBuffer,
    readLocalAudioMetadata,
    formatLocalDuration
  } = await import(modUrl);

  // Format acceptance
  assert.equal(isSupportedAudioFile({ name: 'song.mp3', type: 'audio/mpeg' }), true);
  assert.equal(isSupportedAudioFile({ name: 'track.m4a', type: '' }), true);
  assert.equal(isSupportedAudioFile({ name: 'voice.opus', type: '' }), true);
  assert.equal(isSupportedAudioFile({ name: 'master.flac', type: 'audio/flac' }), true);
  assert.equal(isSupportedAudioFile({ name: 'notes.pdf', type: 'application/pdf' }), false);
  assert.equal(isSupportedAudioFile({ name: 'photo.jpg', type: 'image/jpeg' }), false);
  assert.equal(getFileFormatLabel({ name: 'demo.m4a', type: 'audio/mp4' }), 'M4A');
  assert.equal(formatLocalDuration(125.9), '2:05');
  assert.equal(formatLocalDuration(-5), '0:00');

  // Filename fallback (English, track prefix, Unicode Indic)
  assert.deepEqual(parseFilenameMetadata('Arijit Singh - Tum Hi Ho.mp3'), {
    title: 'Tum Hi Ho',
    artist: 'Arijit Singh',
    album: ''
  });
  assert.deepEqual(parseFilenameMetadata('01 - Coastal Baila.m4a'), {
    title: 'Coastal Baila',
    artist: '',
    album: ''
  });
  assert.deepEqual(parseFilenameMetadata('ರಾಜಕುಮಾರ_ಥೀಮ್.mp3'), {
    title: 'ರಾಜಕುಮಾರ ಥೀಮ್',
    artist: '',
    album: ''
  });

  // ID3v2.3 UTF-8 metadata (including Unicode)
  const id3Buf = buildId3v23Buffer([
    ['TIT2', 'Sanam Re'],
    ['TPE1', 'Mithoon, Arijit Singh'],
    ['TALB', 'Sanam Re OST']
  ]);
  assert.deepEqual(parseAudioTagsFromBuffer(id3Buf), {
    title: 'Sanam Re',
    artist: 'Mithoon, Arijit Singh',
    album: 'Sanam Re OST'
  });

  // ID3v2.3 Latin-1 metadata
  const latinBuf = buildId3v23Buffer([
    ['TIT2', 'Ocean Breeze', 0],
    ['TPE1', 'Local Band', 0]
  ]);
  assert.deepEqual(parseAudioTagsFromBuffer(latinBuf), {
    title: 'Ocean Breeze',
    artist: 'Local Band',
    album: ''
  });

  // MP4 / M4A iTunes metadata atoms
  const mp4Buf = buildMp4AtomBuffer([
    [[0xa9, 0x6e, 0x61, 0x6d], 'Night Drive'],
    [[0xa9, 0x41, 0x52, 0x54], 'Indie Artist'],
    [[0xa9, 0x61, 0x6c, 0x62], 'Home Sessions']
  ]);
  assert.deepEqual(parseAudioTagsFromBuffer(mp4Buf), {
    title: 'Night Drive',
    artist: 'Indie Artist',
    album: 'Home Sessions'
  });

  // File slice integration falls back cleanly when tags are missing
  const fakeNoTagFile = {
    name: 'Artist Name - Demo Track.wav',
    size: 44,
    slice: () => ({
      arrayBuffer: async () => new Uint8Array(44).buffer
    })
  };
  assert.deepEqual(await readLocalAudioMetadata(fakeNoTagFile), {
    title: 'Demo Track',
    artist: 'Artist Name',
    album: ''
  });
});

test('My Music ObjectUrlRegistry: reuse, single revoke, revokeAll and zero leaks', async () => {
  const modUrl = pathToFileURL(path.join(PROJECT_DIR, 'client/src/utils/localMusic.js')).href;
  const { createObjectUrlRegistry } = await import(modUrl);

  let next = 1;
  const created = [];
  const revoked = [];
  const mockUrlApi = {
    createObjectURL: () => {
      const u = `blob:mock/${next++}`;
      created.push(u);
      return u;
    },
    revokeObjectURL: (u) => {
      revoked.push(u);
    }
  };

  const reg = createObjectUrlRegistry(mockUrlApi);
  const url1 = reg.create('t1', { name: 'a.mp3' });
  const url1Again = reg.create('t1', { name: 'a.mp3' });
  const url2 = reg.create('t2', { name: 'b.wav' });
  const url3 = reg.create('t3', { name: 'c.m4a' });

  assert.equal(url1, url1Again, 'Existing URL must be reused instead of leaking a duplicate');
  assert.equal(created.length, 3);
  assert.equal(reg.size(), 3);
  assert.equal(reg.get('t2'), url2);

  // Single track revoke
  assert.equal(reg.revoke('t2'), true);
  assert.equal(reg.revoke('t2'), false);
  assert.equal(reg.get('t2'), null);
  assert.deepEqual(revoked, [url2]);
  assert.equal(reg.size(), 2);

  // Clear all / unmount revoke
  assert.equal(reg.revokeAll(), 2);
  assert.equal(reg.size(), 0);
  assert.deepEqual(revoked, [url2, url1, url3]);
});

test('My Music contracts: no server uploads, session-only, honest label, mutual Media Session exclusion', () => {
  const helperSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/utils/localMusic.js'), 'utf8');
  const myMusicSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/MyMusic.jsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/App.jsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(PROJECT_DIR, 'client/src/components/Player.jsx'), 'utf8');

  // Strict privacy: zero upload/network/persistence APIs in My Music
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'FormData', 'axios', 'localStorage', 'indexedDB', 'sessionStorage']) {
    assert.ok(!helperSrc.includes(forbidden), `localMusic.js must not use ${forbidden}`);
    assert.ok(!myMusicSrc.includes(forbidden), `MyMusic.jsx must not use ${forbidden}`);
  }

  // Honest personal local audio labeling & multi-file picker
  assert.ok(myMusicSrc.includes('Personal Local Music • On Device Only'));
  assert.ok(myMusicSrc.includes('never uploaded'));
  assert.ok(myMusicSrc.includes('multiple'));
  assert.ok(myMusicSrc.includes('navigator.mediaSession.setActionHandler'));
  assert.ok(myMusicSrc.includes('navigator.mediaSession.setPositionState'));
  assert.ok(myMusicSrc.includes('urlRegistryRef.current?.revokeAll()'));
  assert.ok(myMusicSrc.includes('urlRegistryRef.current?.revoke(idToRemove)'));

  // Persistent mounting & single audio source coordination in App.jsx
  assert.ok(appSrc.includes('<MyMusic'));
  assert.ok(appSrc.includes('mediaSessionOwner'));
  assert.ok(appSrc.includes('pauseOnlineSignal'));
  assert.ok(appSrc.includes('pauseLocalSignal'));
  assert.ok(appSrc.includes('My Music'));

  // Player.jsx preserves Spotify local-track guard and respects mediaSessionOwner
  assert.ok(playerSrc.includes('if (track.unavailable || track.isLocal)'));
  assert.ok(playerSrc.includes("mediaSessionOwner !== 'online'"));
  assert.ok(playerSrc.includes('onClaimMediaSession'));
});
