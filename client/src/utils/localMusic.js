// client/src/utils/localMusic.js
// Pure client-side helpers for JOYSON VIBES "My Music" local audio player.
// Strictly session-only, zero dependencies, zero network/upload calls.

export const SUPPORTED_AUDIO_EXTENSIONS = [
  "mp3",
  "m4a",
  "aac",
  "ogg",
  "oga",
  "opus",
  "wav",
  "flac",
  "webm"
];

export const AUDIO_FILE_ACCEPT =
  "audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.webm";

export const MAX_TAG_READ_BYTES = 262144; // 256 KB header slice keeps memory usage minimal

export function getFileExtension(name = "") {
  const clean = String(name || "").trim();
  const dot = clean.lastIndexOf(".");
  if (dot <= 0 || dot === clean.length - 1) return "";
  return clean.slice(dot + 1).toLowerCase();
}

export function isSupportedAudioFile(file) {
  if (!file || typeof file.name !== "string") return false;
  const type = String(file.type || "").toLowerCase();
  if (type.startsWith("audio/")) return true;
  const ext = getFileExtension(file.name);
  return SUPPORTED_AUDIO_EXTENSIONS.includes(ext);
}

export function getFileFormatLabel(file) {
  const ext = getFileExtension(file?.name || "");
  if (ext) return ext.toUpperCase();
  const type = String(file?.type || "").toLowerCase();
  if (type.startsWith("audio/")) {
    return type.slice(6).split(";")[0].replace(/^x-/, "").toUpperCase() || "AUDIO";
  }
  return "AUDIO";
}

export function formatLocalDuration(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return "0:00";
  const mins = Math.floor(n / 60);
  const secs = Math.floor(n % 60);
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

/**
 * Fallback metadata parser from filename.
 * Supports Unicode names (Kannada, Hindi, Tamil, Telugu, Malayalam, Konkani, English).
 */
export function parseFilenameMetadata(filename = "") {
  const raw = String(filename || "").trim();
  const withoutExt = raw.replace(/\.[^./\\]+$/, "").trim();
  const cleaned = withoutExt.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return { title: "Untitled Audio", artist: "", album: "" };
  }

  const dashParts = cleaned.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    const first = dashParts[0].trim();
    const rest = dashParts.slice(1).join(" - ").trim();
    // Handle common "01 - Song Title" track-number prefixes
    if (/^\d{1,3}$/.test(first) && rest) {
      return { title: rest, artist: "", album: "" };
    }
    if (first && rest) {
      return { title: rest, artist: first, album: "" };
    }
  }

  return { title: cleaned, artist: "", album: "" };
}

function decodeLatin1(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function decodeTextByEncoding(bytes, encodingByte) {
  if (!bytes || bytes.length === 0) return "";
  try {
    if (encodingByte === 3 && typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8").decode(bytes);
    }
    if (encodingByte === 1 && bytes.length >= 2 && typeof TextDecoder !== "undefined") {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder("utf-16le").decode(bytes.subarray(2));
      }
      if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder("utf-16be").decode(bytes.subarray(2));
      }
    }
    if (encodingByte === 2 && typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-16be").decode(bytes);
    }
  } catch {
    // Fall through to Latin-1
  }
  return decodeLatin1(bytes);
}

function cleanTagString(value) {
  return String(value || "")
    .replace(/\u0000+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function readSynchsafeInt(bytes, offset) {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUint32BE(bytes, offset) {
  return (
    ((bytes[offset] << 24) >>> 0) +
    ((bytes[offset + 1] << 16) >>> 0) +
    ((bytes[offset + 2] << 8) >>> 0) +
    (bytes[offset + 3] >>> 0)
  );
}

function parseId3v2Tags(bytes) {
  if (bytes.length < 10) return null;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null; // "ID3"

  const version = bytes[3];
  if (version < 2 || version > 4) return null;

  const flags = bytes[5];
  const tagSize = readSynchsafeInt(bytes, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);
  let pos = 10;

  // Skip extended header if present (v2.3 / v2.4)
  if ((flags & 0x40) !== 0 && version >= 3 && pos + 4 <= tagEnd) {
    const extSize = version === 4 ? readSynchsafeInt(bytes, pos) : readUint32BE(bytes, pos);
    pos += version === 4 ? extSize : extSize + 4;
  }

  let title = "";
  let artist = "";
  let album = "";

  if (version === 2) {
    while (pos + 6 <= tagEnd) {
      const frameId = decodeLatin1(bytes.subarray(pos, pos + 3));
      if (!/^[A-Z0-9]{3}$/.test(frameId)) break;
      const frameSize = (bytes[pos + 3] << 16) | (bytes[pos + 4] << 8) | bytes[pos + 5];
      pos += 6;
      if (frameSize <= 0 || pos + frameSize > tagEnd) break;
      if (frameId === "TT2" || frameId === "TP1" || frameId === "TAL") {
        const encoding = bytes[pos];
        const text = cleanTagString(decodeTextByEncoding(bytes.subarray(pos + 1, pos + frameSize), encoding));
        if (frameId === "TT2" && !title) title = text;
        if (frameId === "TP1" && !artist) artist = text;
        if (frameId === "TAL" && !album) album = text;
      }
      pos += frameSize;
      if (title && artist && album) break;
    }
  } else {
    while (pos + 10 <= tagEnd) {
      const frameId = decodeLatin1(bytes.subarray(pos, pos + 4));
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      const frameSize = version === 4 ? readSynchsafeInt(bytes, pos + 4) : readUint32BE(bytes, pos + 4);
      pos += 10;
      if (frameSize <= 0 || pos + frameSize > tagEnd) break;
      if (frameId === "TIT2" || frameId === "TPE1" || frameId === "TALB") {
        const encoding = bytes[pos];
        const text = cleanTagString(decodeTextByEncoding(bytes.subarray(pos + 1, pos + frameSize), encoding));
        if (frameId === "TIT2" && !title) title = text;
        if (frameId === "TPE1" && !artist) artist = text;
        if (frameId === "TALB" && !album) album = text;
      }
      pos += frameSize;
      if (title && artist && album) break;
    }
  }

  return { title, artist, album };
}

function findAsciiPattern(bytes, patternBytes, start = 0, end = bytes.length) {
  const limit = Math.min(end, bytes.length) - patternBytes.length;
  for (let i = Math.max(0, start); i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < patternBytes.length; j++) {
      if (bytes[i + j] !== patternBytes[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function parseMp4ItunesAtomText(bytes, atomBytes) {
  let cursor = 0;
  while (cursor < bytes.length - 16) {
    const idx = findAsciiPattern(bytes, atomBytes, cursor, bytes.length);
    if (idx < 0) return "";
    if (idx + 16 <= bytes.length) {
      const dataIdx = idx + 8; // atom len(4) + name(4) -> "data" box usually starts at idx+4
      const dataTag = decodeLatin1(bytes.subarray(dataIdx, dataIdx + 4));
      if (dataTag === "data" && dataIdx + 12 <= bytes.length) {
        const boxSize = readUint32BE(bytes, idx + 4);
        const textStart = dataIdx + 12;
        const textEnd = Math.min(bytes.length, idx + 4 + boxSize);
        if (boxSize > 16 && textStart < textEnd) {
          try {
            const text =
              typeof TextDecoder !== "undefined"
                ? new TextDecoder("utf-8").decode(bytes.subarray(textStart, textEnd))
                : decodeLatin1(bytes.subarray(textStart, textEnd));
            return cleanTagString(text);
          } catch {
            return cleanTagString(decodeLatin1(bytes.subarray(textStart, textEnd)));
          }
        }
      }
    }
    cursor = idx + 4;
  }
  return "";
}

function parseMp4Tags(bytes) {
  if (bytes.length < 12) return null;
  const ftyp = decodeLatin1(bytes.subarray(4, 8));
  if (ftyp !== "ftyp") return null;

  const title = parseMp4ItunesAtomText(bytes, [0xa9, 0x6e, 0x61, 0x6d]); // ©nam
  const artist = parseMp4ItunesAtomText(bytes, [0xa9, 0x41, 0x52, 0x54]); // ©ART
  const album = parseMp4ItunesAtomText(bytes, [0xa9, 0x61, 0x6c, 0x62]); // ©alb
  return { title, artist, album };
}

/**
 * Extracts title, artist, and album from an audio file header buffer.
 * Supports ID3v2.2/2.3/2.4 (MP3) and basic MP4/M4A iTunes metadata atoms.
 */
export function parseAudioTagsFromBuffer(arrayBuffer) {
  if (!arrayBuffer || !(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 10) {
    return { title: "", artist: "", album: "" };
  }
  const bytes = new Uint8Array(arrayBuffer);
  const id3 = parseId3v2Tags(bytes);
  if (id3 && (id3.title || id3.artist || id3.album)) return id3;
  const mp4 = parseMp4Tags(bytes);
  if (mp4 && (mp4.title || mp4.artist || mp4.album)) return mp4;
  return { title: "", artist: "", album: "" };
}

/**
 * Reads lightweight metadata from the first 256 KB of a local File without uploading.
 */
export async function readLocalAudioMetadata(file) {
  const fallback = parseFilenameMetadata(file?.name || "");
  if (!file || typeof file.slice !== "function") return fallback;
  try {
    const slice = file.slice(0, Math.min(file.size || MAX_TAG_READ_BYTES, MAX_TAG_READ_BYTES));
    if (typeof slice.arrayBuffer !== "function") return fallback;
    const buffer = await slice.arrayBuffer();
    const tags = parseAudioTagsFromBuffer(buffer);
    return {
      title: tags.title || fallback.title,
      artist: tags.artist || fallback.artist,
      album: tags.album || fallback.album
    };
  } catch {
    return fallback;
  }
}

/**
 * Deterministic object-URL registry to prevent leaks or premature revocation.
 */
export function createObjectUrlRegistry(urlApi = typeof URL !== "undefined" ? URL : null) {
  const urls = new Map();

  return {
    create(id, file) {
      if (!id || !file || !urlApi || typeof urlApi.createObjectURL !== "function") {
        return null;
      }
      if (urls.has(id)) return urls.get(id);
      const url = urlApi.createObjectURL(file);
      urls.set(id, url);
      return url;
    },
    get(id) {
      return urls.get(id) || null;
    },
    has(id) {
      return urls.has(id);
    },
    revoke(id) {
      const url = urls.get(id);
      if (!url) return false;
      urls.delete(id);
      if (urlApi && typeof urlApi.revokeObjectURL === "function") {
        urlApi.revokeObjectURL(url);
      }
      return true;
    },
    revokeAll() {
      let count = 0;
      for (const [id, url] of urls.entries()) {
        urls.delete(id);
        if (urlApi && typeof urlApi.revokeObjectURL === "function") {
          urlApi.revokeObjectURL(url);
        }
        count += 1;
      }
      return count;
    },
    size() {
      return urls.size;
    }
  };
}
