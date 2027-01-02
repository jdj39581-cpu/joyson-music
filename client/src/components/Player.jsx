// src/components/Player.jsx
import React, { useState, useEffect, useRef, useMemo, useCallback, memo } from "react";
import { loadLikedSongsSafe } from "../utils/userLibrary.js";
import { resolveTrackAudioWithFallback, fetchMoreTracksWithFallback } from "../utils/itunesClient.js";
import { 
  Play, 
  Pause, 
  ExternalLink, 
  Music, 
  Radio, 
  Zap, 
  Share2, 
  Check, 
  Sparkles, 
  Disc3, 
  SkipForward, 
  SkipBack, 
  Volume2, 
  VolumeX, 
  Repeat, 
  Heart, 
  Mic2, 
  RadioTower, 
  CloudRain, 
  Timer, 
  Sliders, 
  Camera, 
  X, 
  Waves, 
  Flame, 
  Coffee, 
  RotateCw, 
  TrendingUp, 
  Flame as FireIcon, 
  RotateCcw, 
  Maximize2, 
  Minimize2, 
  Gauge, 
  Search, 
  Loader2,
  ListMusic,
  Plus,
  Trash2,
  Activity,
  Layers,
  Shuffle,
  ChevronUp,
  ChevronDown,
  Smartphone,
  MoreHorizontal,
  FolderPlus,
  BookmarkPlus,
  AlertCircle
} from "lucide-react";
import LyricsTheater from "./LyricsTheater.jsx";
import { publicApiFetch } from "../utils/apiClient.js";

function parseDurationToSeconds(durationStr, durationSeconds, durationMs) {
  if (typeof durationSeconds === "number" && durationSeconds > 5) return durationSeconds;
  if (typeof durationMs === "number" && durationMs > 5000) return Math.round(durationMs / 1000);
  if (typeof durationStr === "string" && durationStr.includes(":")) {
    const parts = durationStr.split(":").map(Number);
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return Math.max(1, parts[0] * 60 + parts[1]);
    }
  }
  return null;
}

function normalizeTrackTitleKey(str) {
  const base = String(str || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ");
  return (base.match(/[\p{L}\p{M}\p{N}]/gu) || []).join("");
}

// Per-browser YouTube video ID cache (Render Free tier loses server disk/RAM on restarts!)
// Bounded to 300 tracks, 30-day TTL, evicted automatically on YouTube IFrame error.
const LOCAL_YT_CACHE_KEY = "aurabeat_yt_video_cache_v1";
const LOCAL_YT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LOCAL_YT_CACHE = 300;
const YT_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function buildLocalYtCacheKey(title, artist = "") {
  const cleanTitle = String(title || "")
    .toLowerCase()
    .replace(/\(from\s+["']?[^)"']+["']?\)/gi, " ")
    .replace(/\[(official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer|mv)[^\]]*\]/gi, " ")
    .replace(/\((official|lyric|lyrics|audio|video|hd|4k|full song|music video|visualizer|mv|feat\.|ft\.)[^)]*\)/gi, " ")
    .replace(/[^a-z0-9\s\u0900-\u0D7F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const primaryArtist = String(artist || "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\/|\bx\b/i)[0]
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0D7F]/g, "")
    .trim();
  return cleanTitle ? `${cleanTitle}::${primaryArtist}` : "";
}

function readLocalYtCacheMap() {
  try {
    const raw = localStorage.getItem(LOCAL_YT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function writeLocalYtCacheMap(map) {
  try {
    const entries = Object.entries(map || {});
    if (entries.length > MAX_LOCAL_YT_CACHE) {
      entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
      map = Object.fromEntries(entries.slice(0, MAX_LOCAL_YT_CACHE));
    }
    localStorage.setItem(LOCAL_YT_CACHE_KEY, JSON.stringify(map));
  } catch (e) {}
}

function getLocalCachedVideoIds(title, artist = "") {
  const key = buildLocalYtCacheKey(title, artist);
  if (!key) return [];
  const map = readLocalYtCacheMap();
  const entry = map[key];
  if (!entry || !Array.isArray(entry.videoIds) || entry.expiresAt <= Date.now()) {
    return [];
  }
  return entry.videoIds.filter(id => YT_VIDEO_ID_RE.test(String(id || "")));
}

function saveLocalCachedVideoIds(title, artist = "", videoIds = []) {
  const key = buildLocalYtCacheKey(title, artist);
  const cleanIds = [...new Set((videoIds || []).filter(id => YT_VIDEO_ID_RE.test(String(id || ""))))].slice(0, 4);
  if (!key || cleanIds.length === 0) return;
  const map = readLocalYtCacheMap();
  const now = Date.now();
  map[key] = { videoIds: cleanIds, updatedAt: now, expiresAt: now + LOCAL_YT_CACHE_TTL_MS };
  writeLocalYtCacheMap(map);
}

function evictLocalCachedVideoId(title, artist = "", badVideoId = "") {
  const key = buildLocalYtCacheKey(title, artist);
  if (!key || !YT_VIDEO_ID_RE.test(String(badVideoId || ""))) return;
  const map = readLocalYtCacheMap();
  const entry = map[key];
  if (!entry || !Array.isArray(entry.videoIds)) return;
  const next = entry.videoIds.filter(id => id !== badVideoId);
  if (next.length > 0) {
    map[key] = { ...entry, videoIds: next, updatedAt: Date.now() };
  } else {
    delete map[key];
  }
  writeLocalYtCacheMap(map);
}

// Clean Spotify & YouTube SVG Icons
function SpotifyIcon({ className = "w-4 h-4" }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.503 17.308c-.215.353-.674.464-1.027.249-2.812-1.718-6.353-2.107-10.523-1.155-.403.092-.803-.16-.895-.563-.092-.403.16-.803.563-.895 4.571-1.044 8.487-.601 11.633 1.337.353.215.464.674.249 1.027zm1.468-3.264c-.27.44-.847.579-1.287.31-3.218-1.977-8.125-2.55-11.933-1.393-.496.15-1.024-.134-1.174-.63-.15-.496.134-1.024.63-1.174 4.354-1.321 9.775-.681 13.454 1.58.44.27.579.847.31 1.287zm.127-3.397C15.244 8.354 8.903 8.14 5.234 9.254c-.59.18-1.218-.158-1.398-.748-.18-.59.158-1.218.748-1.398 4.225-1.283 11.233-1.036 15.688 1.608.53.315.705 1.004.39 1.534-.315.53-1.004.705-1.534.39z"/>
    </svg>
  );
}

function YouTubeIcon({ className = "w-4 h-4" }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
    </svg>
  );
}

// Fisher-Yates array shuffle for instant zero-lag mix randomization
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Web Audio API Ambient Sound Synthesizer
class AmbientSoundGenerator {
  constructor() {
    this.ctx = null;
    this.nodes = {};
  }

  init() {
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setSound(type, volume) {
    this.init();
    if (!this.nodes[type]) {
      if (volume <= 0) return;
      const bufferSize = 2 * this.ctx.sampleRate;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }

      const whiteNoise = this.ctx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;
      whiteNoise.loop = true;

      const filter = this.ctx.createBiquadFilter();
      if (type === 'rain') {
        filter.type = 'lowpass';
        filter.frequency.value = 800;
      } else if (type === 'waves') {
        filter.type = 'bandpass';
        filter.frequency.value = 400;
        filter.Q.value = 1.0;
      } else if (type === 'fire') {
        filter.type = 'highpass';
        filter.frequency.value = 1200;
      } else {
        filter.type = 'lowpass';
        filter.frequency.value = 1500;
      }

      const gainNode = this.ctx.createGain();
      gainNode.gain.value = volume * 0.15;

      whiteNoise.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.ctx.destination);
      whiteNoise.start(0);

      this.nodes[type] = { source: whiteNoise, gain: gainNode };
    } else {
      this.nodes[type].gain.gain.setValueAtTime(volume * 0.15, this.ctx.currentTime);
    }
  }

  stopAll() {
    Object.keys(this.nodes).forEach(key => {
      try {
        this.nodes[key].source.stop();
        this.nodes[key].source.disconnect();
      } catch (e) {}
    });
    this.nodes = {};
  }
}

const ambientSynth = new AmbientSoundGenerator();

const SPEED_OPTIONS = [
  { label: "0.85x", val: 0.85, name: "Slowed & Reverb 🌙" },
  { label: "1.0x", val: 1.0, name: "Original Normal 🎵" },
  { label: "1.25x", val: 1.25, name: "Workout Hype 🔥" },
  { label: "1.5x", val: 1.5, name: "Speed Up ⚡" },
];

const SOUND_MODES = [
  { id: "studio", name: "Studio HD", icon: "🎧" },
  { id: "bass", name: "Bass Boost", icon: "🔊" },
  { id: "spatial", name: "8D Spatial", icon: "🌌" },
  { id: "vocal", name: "Vocal Clarity", icon: "🎙️" }
];

const CATEGORIES = [
  { id: "all", label: "✨ All Songs" },
  { id: "mass", label: "🔥 Mass & Dance" },
  { id: "romantic", label: "❤️ Romantic Melodies" },
  { id: "chill", label: "🎧 Chill & Lo-Fi" },
  { id: "classics", label: "⭐ All-Time Hits" }
];

const EQ_PRESETS = [
  { id: "flat", name: "Flat / Studio 🎧", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "bass", name: "Extreme Bass Boost 🔊", gains: [9, 8, 7, 4, 1, 0, 0, 1, 3, 4] },
  { id: "vocal", name: "Vocal Clarity 🎙️", gains: [-2, -1, 0, 3, 6, 7, 5, 3, 1, -1] },
  { id: "edm", name: "Club EDM ⚡", gains: [7, 6, 3, 0, 1, 4, 6, 7, 8, 7] },
  { id: "lofi", name: "Lo-Fi Warmth 🌙", gains: [5, 5, 4, 2, 1, 0, -2, -4, -6, -8] },
  { id: "pop", name: "Pop Sparkle ✨", gains: [2, 3, 3, 1, 0, 2, 4, 6, 7, 8] },
  { id: "rock", name: "Rock Power 🎸", gains: [6, 5, 4, 1, -1, 0, 3, 5, 7, 8] },
  { id: "acoustic", name: "Acoustic / Folk 🌾", gains: [3, 3, 2, 2, 3, 4, 4, 4, 3, 2] }
];

const EQ_FREQUENCIES = ["32Hz", "64Hz", "125Hz", "250Hz", "500Hz", "1kHz", "2kHz", "4kHz", "8kHz", "16kHz"];

function EqualizerModal({ isOpen, onClose, eqGains, onGainChange, onSelectPreset, currentPreset }) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in zoom-in-95 duration-200">
      <div className="bg-[#181818] border border-[#282828] rounded-3xl p-5 sm:p-7 max-w-xl w-full shadow-2xl space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[#282828]">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-[#1ed760]" />
            <h3 className="text-base font-extrabold text-white">Pro 10-Band Graphic Equalizer</h3>
          </div>
          <button onClick={onClose} className="p-1.5 text-[#b3b3b3] hover:text-white bg-[#282828] rounded-xl transition-all">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preset Chips */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#b3b3b3]">Audio Presets:</div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {EQ_PRESETS.map((preset) => (
              <button
                key={preset.id}
                onClick={() => onSelectPreset(preset)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                  currentPreset === preset.id
                    ? "bg-[#1ed760] text-black border-[#1ed760] shadow-md shadow-[#1ed760]/20"
                    : "bg-[#121212] text-[#b3b3b3] border-[#282828] hover:text-white hover:border-[#3e3e3e]"
                }`}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        {/* 10-Band Graphic Equalizer Vertical Sliders */}
        <div className="bg-[#121212] p-4 rounded-2xl border border-[#282828]">
          <div className="grid grid-cols-10 gap-1 sm:gap-2 items-end h-44 sm:h-48 pt-2 pb-1">
            {EQ_FREQUENCIES.map((freq, idx) => {
              const gain = eqGains[idx] || 0;
              return (
                <div key={idx} className="flex flex-col items-center justify-between h-full gap-1.5">
                  <span className={`text-[10px] font-mono font-bold ${gain > 0 ? "text-[#1ed760]" : gain < 0 ? "text-rose-400" : "text-[#b3b3b3]"}`}>
                    {gain > 0 ? `+${gain}` : gain}
                  </span>
                  
                  {/* Interactive Slider Track */}
                  <div className="relative flex-1 flex flex-col justify-center items-center w-full my-1">
                    <input
                      type="range"
                      min="-12"
                      max="12"
                      step="1"
                      value={gain}
                      onChange={(e) => onGainChange(idx, parseInt(e.target.value, 10))}
                      className="accent-[#1ed760] cursor-pointer w-20 sm:w-24 -rotate-90 origin-center bg-[#282828] rounded-lg appearance-none h-2"
                    />
                  </div>
                  
                  <span className="text-[8px] sm:text-[10px] font-mono text-[#b3b3b3] tracking-tighter truncate text-center w-full">
                    {freq}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-1 text-xs">
          <span className="text-[11px] text-[#1ed760] font-mono font-bold flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-[#1ed760]" />
            ±12 dB Master Sound Control
          </span>
          <button
            onClick={() => onSelectPreset(EQ_PRESETS[0])}
            className="px-3.5 py-1.5 bg-[#282828] hover:bg-[#333333] text-[#b3b3b3] hover:text-white rounded-xl font-bold transition-all border border-[#3e3e3e]"
          >
            Reset to Flat
          </button>
        </div>
      </div>
    </div>
  );
}

const TrackRow = memo(function TrackRow({
  track,
  idx,
  isThisSelected,
  isRowPlaying,
  isLiked,
  vibeTitle,
  onPlay,
  onAddToQueue,
  onAddToPlaylist,
  onToggleLike
}) {
  const isUnavailable = Boolean(track.unavailable || track.isLocal);

  return (
    <div
      onClick={() => onPlay(track)}
      className={`group flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 rounded-xl transition-colors ${
        isUnavailable
          ? "opacity-50 cursor-not-allowed"
          : isThisSelected
            ? "bg-cyan-500/15 border border-cyan-400/30 shadow-[0_0_18px_rgba(34,211,238,0.12)] cursor-pointer"
            : "hover:bg-white/5 border border-transparent cursor-pointer"
      }`}
    >
      {/* # Column */}
      <div className="w-5 sm:w-7 flex items-center justify-center font-mono text-xs flex-shrink-0">
        {isRowPlaying ? (
          <span className="flex items-end gap-0.5 h-3">
            <span className="w-1 bg-cyan-400 h-full animate-bounce" />
            <span className="w-1 bg-cyan-400 h-2/3 animate-bounce [animation-delay:0.2s]" />
            <span className="w-1 bg-cyan-400 h-full animate-bounce [animation-delay:0.4s]" />
          </span>
        ) : (
          <span className={`group-hover:hidden ${isThisSelected ? "text-cyan-300 font-bold" : "text-slate-400"}`}>
            {idx + 1}
          </span>
        )}
        <Play className={`w-3.5 h-3.5 fill-current hidden group-hover:block ${isThisSelected ? "text-cyan-300" : "text-white"}`} />
      </div>

      {/* Title & Artist & Artwork Column */}
      <div className="flex-1 flex items-center gap-2.5 sm:gap-3 min-w-0">
        <img
          src={track.artworkUrl || (track.youtubeVideoId ? `https://i.ytimg.com/vi/${track.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=100&auto=format&fit=crop&q=80`)}
          alt={track.title}
          className="w-10 h-10 rounded-lg object-cover flex-shrink-0 bg-[#182032]"
          loading="lazy"
          decoding="async"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = `https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=100&auto=format&fit=crop&q=80`;
          }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className={`text-sm font-semibold truncate ${isThisSelected ? "text-cyan-300" : "text-white group-hover:underline"}`}>
              {track.title}
            </p>
            {track.explicit && (
              <span className="text-[9px] px-1 py-0.2 rounded bg-white/15 text-slate-200 font-extrabold flex-shrink-0" title="Explicit">
                E
              </span>
            )}
            {isUnavailable && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300 flex-shrink-0" title={track.restrictionReason || "Unavailable"}>
                {track.isLocal ? "Local" : track.restrictionReason ? `Restricted (${track.restrictionReason})` : "Unavailable"}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 truncate mt-0.5">
            {track.artist}{track.spotifyUri ? ` • ${track.id || track.spotifyUri}` : ""}
          </p>
        </div>
      </div>

      {/* Album / Vibe Column (Large screens) */}
      <div className="hidden lg:block w-[24%] text-xs text-slate-400 truncate flex-shrink-0">
        {track.album || track.genre || vibeTitle}
      </div>

      {/* Duration Column */}
      <div className="w-10 sm:w-12 text-right font-mono text-[11px] sm:text-xs text-slate-400 flex-shrink-0 tabular-nums">
        {track.duration || "—"}
      </div>

      {/* Action Icons Column */}
      <div className="w-[60px] sm:w-[92px] flex items-center justify-end gap-0.5 sm:gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
        <button
          onClick={() => onAddToQueue(track)}
          className="hidden sm:inline-flex p-1.5 text-slate-400 hover:text-cyan-300 rounded transition-colors"
          title="Add to Queue"
        >
          <ListMusic className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => onAddToPlaylist(track)}
          className="p-1.5 text-slate-400 hover:text-white rounded transition-colors"
          title="Add to Playlist"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          onClick={() => onToggleLike(track)}
          className={`p-1.5 rounded transition-colors ${isLiked ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
          title={isLiked ? "Unlike" : "Like"}
        >
          <Heart className={`w-4 h-4 ${isLiked ? "fill-cyan-400 text-cyan-400" : ""}`} />
        </button>
      </div>
    </div>
  );
});

function BeatsVisualizerModal({ isOpen, onClose, isPlaying, track, colorTheme }) {
  const canvasRef = useRef(null);
  const animFrameRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const prefersReducedMotion = typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let centerY = 0;
    let topGradient = null;
    let mirrorGradient = null;

    // Cache gradients once per resize instead of allocating 2 new gradients per bar per frame
    const setupSizeAndGradients = () => {
      width = canvas.width = Math.max(1, canvas.offsetWidth);
      height = canvas.height = Math.max(1, canvas.offsetHeight);
      centerY = height / 2;

      topGradient = ctx.createLinearGradient(0, centerY, 0, centerY - height * 0.45);
      topGradient.addColorStop(0, '#1ed760');
      topGradient.addColorStop(0.6, '#06b6d4');
      topGradient.addColorStop(1, '#a855f7');

      mirrorGradient = ctx.createLinearGradient(0, centerY, 0, centerY + height * 0.3);
      mirrorGradient.addColorStop(0, 'rgba(30, 215, 96, 0.4)');
      mirrorGradient.addColorStop(1, 'rgba(6, 182, 212, 0.0)');
    };

    setupSizeAndGradients();
    window.addEventListener('resize', setupSizeAndGradients);

    const numBars = 40;
    const bars = Array.from({ length: numBars }, (_, i) => ({
      height: Math.random() * 60 + 20,
      targetHeight: Math.random() * 60 + 20,
      speed: 0.08 + Math.random() * 0.08,
      hue: (i / numBars) * 120 + 140,
    }));

    const particles = Array.from({ length: 24 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      size: Math.random() * 3 + 1,
      speedY: -(Math.random() * 1.5 + 0.5),
      speedX: (Math.random() - 0.5) * 1,
      alpha: Math.random() * 0.7 + 0.3
    }));

    const drawFrame = () => {
      ctx.fillStyle = 'rgba(10, 10, 10, 0.28)';
      ctx.fillRect(0, 0, width, height);

      // Draw floating beat particles (no per-particle shadowBlur for smooth mobile GPU FPS)
      for (let pIdx = 0; pIdx < particles.length; pIdx++) {
        const p = particles[pIdx];
        p.y += isPlaying ? p.speedY * 1.8 : p.speedY * 0.5;
        p.x += p.speedX;
        if (p.y < 0) {
          p.y = height;
          p.x = Math.random() * width;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(30, 215, 96, ${p.alpha})`;
        ctx.fill();
      }

      // Draw mirrored spectrum bars using cached gradients (zero shadowBlur software pass)
      const barWidth = (width / numBars) * 0.75;
      const gap = (width / numBars) * 0.25;

      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        if (isPlaying && !prefersReducedMotion) {
          if (Math.abs(bar.height - bar.targetHeight) < 4) {
            bar.targetHeight = Math.random() * (height * 0.42) + 15;
          }
          bar.height += (bar.targetHeight - bar.height) * bar.speed;
        } else if (!isPlaying) {
          bar.height += (10 - bar.height) * 0.1;
        }

        const x = i * (barWidth + gap) + gap / 2;
        const currentH = bar.height;

        ctx.fillStyle = topGradient;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, centerY - currentH, barWidth, currentH, [4, 4, 0, 0]);
        } else {
          ctx.rect(x, centerY - currentH, barWidth, currentH);
        }
        ctx.fill();

        ctx.fillStyle = mirrorGradient;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, centerY, barWidth, currentH * 0.6, [0, 0, 4, 4]);
        } else {
          ctx.rect(x, centerY, barWidth, currentH * 0.6);
        }
        ctx.fill();
      }
    };

    const render = () => {
      if (document.hidden) {
        animFrameRef.current = null;
        return;
      }
      drawFrame();
      if (!prefersReducedMotion) {
        animFrameRef.current = requestAnimationFrame(render);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (animFrameRef.current) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }
      } else if (!prefersReducedMotion && !animFrameRef.current) {
        render();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    render();

    return () => {
      window.removeEventListener('resize', setupSizeAndGradients);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isOpen, isPlaying]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#121212]/95 backdrop-blur-xl flex flex-col items-center justify-between p-4 sm:p-8 animate-in fade-in duration-300">
      <div className="w-full flex items-center justify-between z-20">
        <div className="flex items-center gap-2">
          <Activity className="w-5 h-5 text-[#1ed760] animate-pulse" />
          <span className="text-sm font-extrabold uppercase tracking-widest text-[#1ed760]">
            Spotify 3D Beats Spectrum Visualizer
          </span>
        </div>
        <button
          onClick={onClose}
          className="p-2.5 bg-[#282828] hover:bg-[#3e3e3e] text-white rounded-2xl border border-white/10 transition-all flex items-center gap-1.5 text-xs font-bold"
        >
          <X className="w-4 h-4" />
          <span>Close</span>
        </button>
      </div>

      <div className="relative w-full max-w-4xl h-80 sm:h-96 my-auto rounded-3xl overflow-hidden border border-[#1ed760]/30 bg-black shadow-2xl flex items-center justify-center">
        <canvas ref={canvasRef} className="w-full h-full block" />
        
        <div className="absolute top-4 left-4 flex items-center gap-3 bg-[#181818]/90 backdrop-blur-md px-4 py-2 rounded-2xl border border-white/10 pointer-events-none">
          {track?.artworkUrl && (
            <img src={track.artworkUrl} alt={track.title} className="w-10 h-10 rounded-xl object-cover" />
          )}
          <div>
            <div className="text-xs font-extrabold text-white truncate max-w-xs">{track?.title}</div>
            <div className="text-[11px] text-[#1ed760] truncate max-w-xs">{track?.artist}</div>
          </div>
        </div>

        {!isPlaying && (
          <div className="absolute inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center pointer-events-none">
            <span className="px-4 py-2 bg-[#181818]/90 text-[#1ed760] border border-[#1ed760]/40 rounded-full text-xs font-bold uppercase tracking-wider animate-pulse">
              Press Play to Activate Visualizer Frequency
            </span>
          </div>
        )}
      </div>

      <div className="text-xs text-[#b3b3b3] font-mono text-center">
        ⚡ AuraBeat Neon Real-time Harmonic FFT Analysis • 60 FPS
      </div>
    </div>
  );
}

export default function Player({ 
  playlist, 
  onRefreshPlaylist, 
  userPlaylists = [], 
  onOpenImportModal = null,
  autoShowLyrics = true,
  onSelectLanguage, 
  onAddTrackToPlaylist, 
  onCreatePlaylist,
  activeTab = "home",
  onTrackPlayed = null,
  onLikedChange = null,
  playExternalTrack = null,
  mediaSessionOwner = "online",
  pauseSignal = 0,
  onClaimMediaSession = null
}) {
  const { 
    mood,
    detectedMood,
    vibeTitle = "Spotify Mix", 
    vibeDescription = "Top curated tracks for you", 
    emoji = "🎵", 
    genre, 
    energy, 
    colorTheme = ["#06b6d4", "#121212"], 
    spotifyUrl, 
    tracks: initialTracks = [] 
  } = playlist || {};

  const [tracks, setTracks] = useState(initialTracks);
  const [currentTrack, setCurrentTrack] = useState(initialTracks[0] || null);
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() =>
    parseDurationToSeconds(initialTracks[0]?.duration, initialTracks[0]?.durationSeconds, initialTracks[0]?.durationMs)
  );
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isRepeat, setIsRepeat] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [activePlaybackEngine, setActivePlaybackEngine] = useState("audio"); // 'youtube' | 'audio' | 'unavailable'
  const [playbackStatusMessage, setPlaybackStatusMessage] = useState("");
  const [showPlaybackDiagnostics, setShowPlaybackDiagnostics] = useState(false);
  const [playbackDiagnostics, setPlaybackDiagnostics] = useState({
    title: "",
    artist: "",
    selectedSource: "none",
    candidatesFound: 0,
    verifiedCount: 0,
    rejectedCount: 0,
    validationResult: "idle",
    ytErrorCode: null,
    cacheStatus: "none",
    fallbackReason: null,
    actualDurationSeconds: null
  });
  const [manualYoutubeUrl, setManualYoutubeUrl] = useState("");
  const [selectedLyricsLanguage, setSelectedLyricsLanguage] = useState(null);
  const [copied, setCopied] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [autoLoadingMore, setAutoLoadingMore] = useState(false);
  const [hasMoreTracks, setHasMoreTracks] = useState(true);
  const [moreTracksError, setMoreTracksError] = useState("");
  const [pauseAutoLoadMore, setPauseAutoLoadMore] = useState(false);
  const moreTracksPageRef = useRef(0);
  const inFlightMoreTracksRef = useRef(false);
  const moreTracksCooldownUntilRef = useRef(0);
  const playlistEpochRef = useRef(0);

  // Audio Mode & Speed
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [soundModeIndex, setSoundModeIndex] = useState(0);
  const [isCinemaMode, setIsCinemaMode] = useState(false);

  // Liked Songs
  const [likedSongs, setLikedSongs] = useState(() => loadLikedSongsSafe());
  const [showLikedOnly, setShowLikedOnly] = useState(false);

  // Real-Time Synchronized Lyrics State
  const [showLyrics, setShowLyrics] = useState(true);
  const [lyricsExpanded, setLyricsExpanded] = useState(true);
  const [isLyricsFullscreen, setIsLyricsFullscreen] = useState(false);
  const [lyricsState, setLyricsState] = useState({
    loading: false,
    found: false,
    synced: false,
    source: null,
    lyrics: [],
    variants: [],
    plainLines: [],
    message: null
  });
  const [activeVariantIndex, setActiveVariantIndex] = useState(-1);
  const [lyricsSyncOffset, setLyricsSyncOffset] = useState(0);
  const [seekRevision, setSeekRevision] = useState(0);
  const pendingSeekRef = useRef(null); // { target, expiresAt } prevents stale pre-seek getCurrentTime() snap-back
  const lastLyricsTrackIdentityRef = useRef("");

  // AI DJ
  const [isAiDjActive, setIsAiDjActive] = useState(false);
  const [isDjSpeaking, setIsDjSpeaking] = useState(false);

  // Ambience
  const [showAmbientModal, setShowAmbientModal] = useState(false);
  const [ambientVolumes, setAmbientVolumes] = useState({ rain: 0, waves: 0, fire: 0, coffee: 0 });

  // Sleep Timer
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState(0);
  const [sleepTimerSecondsLeft, setSleepTimerSecondsLeft] = useState(0);

  // Story Card
  const [showStoryModal, setShowStoryModal] = useState(false);

  // Filter Categories, Queue & 3D Visualizer
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [queue, setQueue] = useState([]);
  const [showQueueModal, setShowQueueModal] = useState(false);
  const [showVisualizer, setShowVisualizer] = useState(false);
  const [toastMsg, setToastMsg] = useState("");

  // Equalizer & Gapless Crossfade
  const [showEqModal, setShowEqModal] = useState(false);
  const [eqGains, setEqGains] = useState([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const [selectedEqPreset, setSelectedEqPreset] = useState("flat");
  const [crossfadeDuration, setCrossfadeDuration] = useState(0);

  // "Add to Playlist" Dialog State
  const [trackForPlaylistModal, setTrackForPlaylistModal] = useState(null);

  // Mobile Fullscreen Now-Playing Drawer State
  const [showMobileNowPlaying, setShowMobileNowPlaying] = useState(false);

  // Mobile Screen Wake Lock API State ("Keep Phone Playing / Screen Awake")
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockActiveRef = useRef(false);
  wakeLockActiveRef.current = wakeLockActive;
  const wakeLockSentinelRef = useRef(null);
  const isMountedRef = useRef(true);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const togglePlayRef = useRef(null);
  const toggleMuteRef = useRef(null);

  const audioRef = useRef(null);
  const ytPlayerRef = useRef(null);
  const sleepTimerRef = useRef(null);
  const syncIntervalRef = useRef(null);
  const isDraggingScrubberRef = useRef(false);
  const isFirstMountRef = useRef(true);
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;
  const activeEngineRef = useRef(activePlaybackEngine);
  activeEngineRef.current = activePlaybackEngine;
  const mediaSessionOwnerRef = useRef(mediaSessionOwner);
  mediaSessionOwnerRef.current = mediaSessionOwner;
  const lastExternalPauseSignalRef = useRef(pauseSignal);
  const handleNextTrackRef = useRef(null);
  const handlePrevTrackRef = useRef(null);
  const handleSeekToTimeRef = useRef(null);
  const handleSkipSecondsRef = useRef(null);
  const resumePlaybackRef = useRef(null);
  const pausePlaybackRef = useRef(null);
  const lastMediaPositionPushRef = useRef(0);
  const playHtml5AudioRef = useRef(null);
  const showToastRef = useRef(null);
  const currentYtVideoIdRef = useRef(null);
  const currentYtPlayReqIdRef = useRef(0);
  const currentAudioPlayReqIdRef = useRef(0);
  const activeYtCandidatesRef = useRef([]);
  const activePlayRequestIdRef = useRef(0);
  const failedYtVideoIdsRef = useRef(new Set());
  const pendingYtLoadRef = useRef(null);
  const pendingYtTimerRef = useRef(null);
  const ytReadyRef = useRef(false);
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  // Screen Wake Lock API Request / Release (guarded against unmount & self-cancellation)
  const requestWakeLock = async () => {
    if (!('wakeLock' in navigator) || !isMountedRef.current) return false;
    try {
      if (wakeLockSentinelRef.current && !wakeLockSentinelRef.current.released) {
        setWakeLockActive(true);
        return true;
      }
      const sentinel = await navigator.wakeLock.request('screen');
      if (!isMountedRef.current) {
        try { await sentinel.release(); } catch (e) {}
        return false;
      }
      wakeLockSentinelRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener('release', () => {
        if (wakeLockSentinelRef.current === sentinel) {
          wakeLockSentinelRef.current = null;
          if (isMountedRef.current) {
            setWakeLockActive(false);
          }
        }
      });
      return true;
    } catch (err) {
      if (isMountedRef.current) setWakeLockActive(false);
      return false;
    }
  };

  const releaseWakeLock = async () => {
    const sentinel = wakeLockSentinelRef.current;
    wakeLockSentinelRef.current = null;
    if (sentinel) {
      try {
        if (!sentinel.released) await sentinel.release();
      } catch (e) {}
    }
    if (isMountedRef.current) setWakeLockActive(false);
  };

  const toggleWakeLock = async () => {
    if (wakeLockActiveRef.current) {
      await releaseWakeLock();
      showToast("Screen Awake: OFF (default system sleep).");
    } else {
      const acquired = await requestWakeLock();
      showToast(
        acquired
          ? "Screen Awake: ON — keeps screen on while JOYSON VIBES is open."
          : "Screen Awake unavailable on this browser or power mode."
      );
    }
  };

  // Sync actual playback state & reacquire Wake Lock cleanly when returning to foreground
  // Cleanup runs ONLY on unmount so toggling wakeLockActive ON never releases itself!
  useEffect(() => {
    isMountedRef.current = true;
    const handleVisibilityChange = async () => {
      if (document.visibilityState !== 'visible') return;

      try {
        if (activeEngineRef.current === 'youtube' && ytPlayerRef.current && typeof ytPlayerRef.current.getPlayerState === 'function') {
          const ytState = ytPlayerRef.current.getPlayerState();
          const ytTime = ytPlayerRef.current.getCurrentTime();
          const ytDur = ytPlayerRef.current.getDuration();
          const actuallyPlaying = ytState === 1;
          setIsPlaying(actuallyPlaying);
          if (typeof ytTime === 'number' && !isNaN(ytTime) && ytTime >= 0) {
            lastReportedTimeRef.current = ytTime;
            setCurrentTime(ytTime);
          }
          if (typeof ytDur === 'number' && ytDur > 10) {
            lastReportedDurationRef.current = ytDur;
            setDuration(ytDur);
          }
          if (mediaSessionOwnerRef.current === 'online' && 'mediaSession' in navigator) {
            navigator.mediaSession.playbackState = actuallyPlaying ? 'playing' : 'paused';
          }
          if (actuallyPlaying && wakeLockActiveRef.current) {
            await requestWakeLock();
          }
          return;
        }

        if (activeEngineRef.current === 'audio' && audioRef.current) {
          const actuallyPlaying = !audioRef.current.paused && !audioRef.current.ended;
          setIsPlaying(actuallyPlaying);
          if (typeof audioRef.current.currentTime === 'number' && !isNaN(audioRef.current.currentTime)) {
            lastReportedTimeRef.current = audioRef.current.currentTime;
            setCurrentTime(audioRef.current.currentTime);
          }
          if (mediaSessionOwnerRef.current === 'online' && 'mediaSession' in navigator) {
            navigator.mediaSession.playbackState = actuallyPlaying ? 'playing' : 'paused';
          }
          if (actuallyPlaying && wakeLockActiveRef.current) {
            await requestWakeLock();
          }
        }
      } catch (e) {}
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      releaseWakeLock();
    };
  }, []);

  // Load YouTube IFrame API for fallback Full-Length Audio Playback
  useEffect(() => {
    if (!window.YT) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      const firstScriptTag = document.getElementsByTagName('script')[0];
      if (firstScriptTag && firstScriptTag.parentNode) {
        firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
      } else {
        document.head.appendChild(tag);
      }

      window.onYouTubeIframeAPIReady = () => {
        initYtPlayer();
      };
    } else {
      initYtPlayer();
    }

    return () => {
      if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
      if (pendingYtTimerRef.current) clearTimeout(pendingYtTimerRef.current);
    };
  }, []);

  const clearPendingYtLoad = () => {
    pendingYtLoadRef.current = null;
    if (pendingYtTimerRef.current) {
      clearTimeout(pendingYtTimerRef.current);
      pendingYtTimerRef.current = null;
    }
  };

  const recordFailedVideoId = (videoId, track) => {
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return;
    if (failedYtVideoIdsRef.current.size >= 200) {
      failedYtVideoIdsRef.current.clear();
    }
    failedYtVideoIdsRef.current.add(videoId);
    if (track?.title) {
      evictLocalCachedVideoId(track.title, track.artist || '', videoId);
      fetch('/api/candidate-videos/invalidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: track.title, artist: track.artist || '', videoId })
      }).catch(() => {});
    }
  };

  const isCurrentAudioEvent = () =>
    activeEngineRef.current === 'audio' &&
    currentAudioPlayReqIdRef.current === activePlayRequestIdRef.current;

  const tryLoadUntriedYouTubeCandidate = (candidates, excludeId, track, reqId, reasonLabel = "") => {
    if (!ytPlayerRef.current || typeof ytPlayerRef.current.loadVideoById !== 'function') {
      return false;
    }
    const maxAttempts = Array.isArray(candidates) ? candidates.length : 0;
    for (let i = 0; i < maxAttempts; i++) {
      const nextCandidate = candidates.find(id => id && id !== excludeId && !failedYtVideoIdsRef.current.has(id));
      if (!nextCandidate) return false;
      currentYtVideoIdRef.current = nextCandidate;
      currentYtPlayReqIdRef.current = reqId;
      setPlaybackStatusMessage(reasonLabel ? `${reasonLabel} Trying alternate official YouTube video...` : "Trying alternate official YouTube video...");
      setCurrentTrack(prev => (trackMatchesRef(prev, track) ? { ...prev, youtubeVideoId: nextCandidate } : prev));
      try {
        setActivePlaybackEngine('youtube');
        ytPlayerRef.current.loadVideoById(nextCandidate);
        ytPlayerRef.current.playVideo();
        return true;
      } catch (err) {
        // Mark synchronously failing candidate as failed and continue rotating without looping
        recordFailedVideoId(nextCandidate, track);
      }
    }
    return false;
  };

  const updateDiagnostics = (patch) => {
    setPlaybackDiagnostics(prev => ({ ...prev, ...patch }));
  };

  const initYtPlayer = () => {
    if (window.YT && window.YT.Player && !ytPlayerRef.current) {
      try {
        ytPlayerRef.current = new window.YT.Player('official-youtube-player', {
          height: '200',
          width: '100%',
          playerVars: {
            autoplay: 0,
            controls: 1,
            playsinline: 1,
            rel: 0,
            origin: typeof window !== 'undefined' ? window.location.origin : undefined
          },
          events: {
            onReady: (e) => {
              ytReadyRef.current = true;
              e.target.setVolume(isMutedRef.current ? 0 : volumeRef.current * 100);
              const pending = pendingYtLoadRef.current;
              if (pending && pending.videoId && pending.playReqId === activePlayRequestIdRef.current) {
                clearPendingYtLoad();
                try {
                  currentYtVideoIdRef.current = pending.videoId;
                  currentYtPlayReqIdRef.current = pending.playReqId;
                  activeYtCandidatesRef.current = pending.candidateVideoIds || [pending.videoId];
                  setActivePlaybackEngine('youtube');
                  setPlaybackStatusMessage("Loading full-length YouTube video...");
                  updateDiagnostics({
                    selectedSource: 'youtube_iframe',
                    ytErrorCode: null,
                    fallbackReason: null
                  });
                  e.target.loadVideoById(pending.videoId);
                  e.target.playVideo();
                  if (playbackSpeedRef.current !== 1.0 && typeof e.target.setPlaybackRate === 'function') {
                    e.target.setPlaybackRate(playbackSpeedRef.current);
                  }
                } catch (err) {
                  if (pending.playReqId === activePlayRequestIdRef.current && playHtml5AudioRef.current) {
                    updateDiagnostics({ fallbackReason: 'YouTube loadVideoById threw an exception' });
                    playHtml5AudioRef.current(pending.track, "YouTube player failed to load this video.", pending.playReqId);
                  }
                }
              }
            },
            onStateChange: (event) => {
              if (activeEngineRef.current !== 'youtube') return;
              if (currentYtPlayReqIdRef.current !== activePlayRequestIdRef.current) return;
              if (event.data === window.YT.PlayerState.PLAYING) {
                setIsPlaying(true);
                setPlaybackStatusMessage("");
                const fullDuration = ytPlayerRef.current?.getDuration();
                if (fullDuration && fullDuration > 10) {
                  setDuration(fullDuration);
                  updateDiagnostics({
                    selectedSource: 'youtube_iframe',
                    actualDurationSeconds: Math.round(fullDuration),
                    ytErrorCode: null
                  });
                } else {
                  updateDiagnostics({ selectedSource: 'youtube_iframe', ytErrorCode: null });
                }
              } else if (event.data === window.YT.PlayerState.PAUSED) {
                setIsPlaying(false);
              } else if (event.data === window.YT.PlayerState.ENDED) {
                if (handleNextTrackRef.current) handleNextTrackRef.current();
              }
            },
            onError: (event) => {
              // Ignore stale errors from a previous track or non-YouTube engine
              if (activeEngineRef.current !== 'youtube') return;
              if (currentYtPlayReqIdRef.current !== activePlayRequestIdRef.current) return;

              clearPendingYtLoad();
              const ytErrorCode = event?.data ?? null;
              const failedId = currentYtVideoIdRef.current;
              const fallbackTrack = currentTrackRef.current;
              const reqId = currentYtPlayReqIdRef.current;

              if (failedId) {
                recordFailedVideoId(failedId, fallbackTrack);
              }

              // Rotate deterministically through remaining untried candidates (handles sync throws & prevents infinite loops!)
              const candidates = Array.isArray(activeYtCandidatesRef.current) && activeYtCandidatesRef.current.length > 0
                ? activeYtCandidatesRef.current
                : (Array.isArray(fallbackTrack?.candidateVideoIds) ? fallbackTrack.candidateVideoIds : []);
              const rotated = tryLoadUntriedYouTubeCandidate(
                candidates,
                failedId,
                fallbackTrack,
                reqId,
                `YouTube error ${ytErrorCode ?? ''}.`.trim()
              );
              if (rotated) {
                updateDiagnostics({
                  ytErrorCode,
                  validationResult: `error_${ytErrorCode ?? 'unknown'}_rotating`,
                  selectedSource: 'youtube_iframe'
                });
                return;
              }

              const reason = `All YouTube candidates failed (last IFrame error code: ${ytErrorCode ?? 'unknown'})`;
              updateDiagnostics({
                ytErrorCode,
                validationResult: `error_${ytErrorCode ?? 'unknown'}`,
                fallbackReason: reason
              });
              const msg = `YouTube video could not be embedded (error ${ytErrorCode ?? 'unknown'}). Falling back to short iTunes preview...`;
              setPlaybackStatusMessage(msg);
              if (fallbackTrack && playHtml5AudioRef.current) {
                playHtml5AudioRef.current(fallbackTrack, reason, reqId);
              } else {
                setIsPlaying(false);
                if (showToastRef.current) {
                  showToastRef.current("YouTube playback failed and no audio preview is available.");
                }
              }
            }
          }
        });
      } catch (e) {}
    }
  };

  // High-precision 80ms media-clock time sync across YouTube Engine and HTML5 Audio
  // Reads directly from the media engine clock so playback speed changes stay drift-free!
  // Skips hidden tabs / My Music playback and throttles paused/buffering polls to 500ms.
  const lastReportedTimeRef = useRef(-1);
  const lastReportedDurationRef = useRef(-1);
  const lastIdlePollRef = useRef(0);
  useEffect(() => {
    syncIntervalRef.current = setInterval(() => {
      if (document.hidden || isDraggingScrubberRef.current || mediaSessionOwnerRef.current === 'local') return;

      // 1. YouTube Official Embed Engine
      if (activeEngineRef.current === 'youtube' && ytPlayerRef.current && typeof ytPlayerRef.current.getPlayerState === 'function') {
        try {
          const state = ytPlayerRef.current.getPlayerState();
          // Poll on PLAYING (1) at 80ms; throttle PAUSED (2) / BUFFERING (3) to 500ms unless a seek is pending
          if (state === 1 || state === 2 || state === 3) {
            const pending = pendingSeekRef.current;
            if (state !== 1 && !pending) {
              const now = Date.now();
              if (now - lastIdlePollRef.current < 500) return;
              lastIdlePollRef.current = now;
            }
            const time = ytPlayerRef.current.getCurrentTime();
            if (typeof time === 'number' && !isNaN(time)) {
              if (pending) {
                if (Math.abs(time - pending.target) < 1.0 || Date.now() >= pending.expiresAt) {
                  pendingSeekRef.current = null;
                } else {
                  // Ignore stale pre-seek timestamp reported while YouTube buffers the seek target
                  return;
                }
              }
              const minDelta = state === 1 ? 0.04 : 0.25;
              if (Math.abs(time - lastReportedTimeRef.current) >= minDelta) {
                lastReportedTimeRef.current = time;
                setCurrentTime(time);
              }
            }
            if (state === 1) {
              const fullDur = ytPlayerRef.current.getDuration();
              if (fullDur && fullDur > 10 && Math.abs(fullDur - lastReportedDurationRef.current) >= 0.25) {
                lastReportedDurationRef.current = fullDur;
                setDuration(fullDur);
              }
            }
          }
        } catch (e) {}
        return;
      }

      // 2. HTML5 Audio Engine
      if (activeEngineRef.current === 'audio' && audioRef.current && !audioRef.current.paused) {
        if (typeof audioRef.current.currentTime === 'number' && !isNaN(audioRef.current.currentTime)) {
          const t = audioRef.current.currentTime;
          if (Math.abs(t - lastReportedTimeRef.current) >= 0.04) {
            lastReportedTimeRef.current = t;
            setCurrentTime(t);
          }
        }
        if (audioRef.current.duration && !isNaN(audioRef.current.duration)) {
          const d = audioRef.current.duration;
          if (Math.abs(d - lastReportedDurationRef.current) >= 0.25) {
            lastReportedDurationRef.current = d;
            setDuration(d);
          }
        }
      }
    }, 80);

    return () => {
      if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
      if (pendingYtTimerRef.current) clearTimeout(pendingYtTimerRef.current);
    };
  }, []);

  // Global Keyboard Shortcuts (isolated from My Music, modifier keys & editable/interactive elements)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (activeTabRef.current === 'local') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(activeEl.tagName) || activeEl.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayRef.current?.();
      } else if (e.key === 'j' || e.key === 'J' || e.code === 'ArrowLeft') {
        handleSkipSecondsRef.current?.(-10);
      } else if (e.key === 'l' || e.key === 'L' || e.code === 'ArrowRight') {
        handleSkipSecondsRef.current?.(10);
      } else if (e.key === 'n' || e.key === 'N') {
        handleNextTrackRef.current?.();
      } else if (e.key === 'p' || e.key === 'P') {
        handlePrevTrackRef.current?.();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMuteRef.current?.();
      } else if (e.key === 'f' || e.key === 'F') {
        setIsLyricsFullscreen(prev => !prev);
      } else if (e.code === 'Escape') {
        setIsLyricsFullscreen(false);
        setIsCinemaMode(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    // Preserve EVERY imported Spotify track (including intentional duplicates).
    // For generated/custom playlists, avoid dropping legitimate remixes or distinct versions.
    const isSpotifyPl = Boolean(playlist?.isSpotify || playlist?.id?.startsWith('spotify_'));
    let nextTracks;
    if (isSpotifyPl) {
      nextTracks = (initialTracks || []).filter(t => t && t.title);
    } else {
      const seen = new Set();
      nextTracks = (initialTracks || []).filter((t, idx) => {
        if (!t || !t.title) return false;
        const k = `${(t.title || '').toLowerCase()}_${(t.artist || '').toLowerCase()}_${t.uri || t.id || idx}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }

    setTracks(nextTracks);
    playlistEpochRef.current += 1;
    moreTracksPageRef.current = 0;
    inFlightMoreTracksRef.current = false;
    moreTracksCooldownUntilRef.current = 0;
    setHasMoreTracks(true);
    setMoreTracksError("");
    setPauseAutoLoadMore(false);
    setAutoLoadingMore(false);
    const firstTrack = nextTracks[0] || null;
    setCurrentTrack(firstTrack);
    setCurrentTrackIndex(0);
    setCurrentTime(0);
    setDuration(parseDurationToSeconds(firstTrack?.duration, firstTrack?.durationSeconds, firstTrack?.durationMs));

    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      setIsPlaying(false);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current.load();
      }
      if (ytPlayerRef.current && typeof ytPlayerRef.current.stopVideo === 'function') {
        try { ytPlayerRef.current.stopVideo(); } catch (e) {}
      }
    } else if (nextTracks.length > 0) {
      const firstPlayable = nextTracks.find(t => !t.unavailable) || nextTracks[0];
      playTrack(firstPlayable);
    }
  }, [playlist, initialTracks]);

  // Memoized track filtering so 80ms currentTime updates do not re-filter 100+ tracks
  const displayedList = useMemo(() => {
    const baseList = showLikedOnly ? likedSongs : tracks;
    const filteredByCategory = baseList.filter(track => {
      if (selectedCategory === "all") return true;
      const cat = (track.category || "").toLowerCase();
      const title = (track.title || "").toLowerCase();
      if (selectedCategory === "mass") {
        return cat === "mass" || cat === "workout" || cat === "dance" || title.includes("mass") || title.includes("dance") || title.includes("beat") || title.includes("dj");
      }
      if (selectedCategory === "romantic") {
        return cat === "romantic" || cat === "love" || title.includes("love") || title.includes("prema") || title.includes("pyar") || title.includes("ishq") || title.includes("dil");
      }
      if (selectedCategory === "chill") {
        return cat === "chill" || cat === "lofi" || cat === "acoustic" || title.includes("chill") || title.includes("unplugged") || title.includes("acoustic");
      }
      if (selectedCategory === "classics") {
        return cat === "classics" || cat === "retro" || (track.streamCount && (track.streamCount.includes("M") || track.streamCount.includes("B")));
      }
      return true;
    });

    const q = filterQuery.trim().toLowerCase();
    return q
      ? filteredByCategory.filter(t =>
          (t.title || "").toLowerCase().includes(q) ||
          (t.artist || "").toLowerCase().includes(q)
        )
      : filteredByCategory;
  }, [showLikedOnly, likedSongs, tracks, selectedCategory, filterQuery]);

  const likedTitleSet = useMemo(() => {
    const s = new Set();
    for (const t of likedSongs) {
      if (t?.title) s.add(t.title.toLowerCase());
    }
    return s;
  }, [likedSongs]);

  const handleOpenPlaylistModal = useCallback((track) => {
    setTrackForPlaylistModal(track);
  }, []);

  // Stable callbacks for React.memo(TrackRow) so 80ms currentTime ticks skip re-rendering 100+ rows
  const playTrackRef = useRef(null);
  const addToQueueRef = useRef(null);
  const toggleLikeRef = useRef(null);
  const stableOnPlay = useCallback((t) => playTrackRef.current?.(t), []);
  const stableOnAddToQueue = useCallback((t) => addToQueueRef.current?.(t), []);
  const stableOnToggleLike = useCallback((t) => toggleLikeRef.current?.(t), []);

  const activeTrack = currentTrack || displayedList[0] || tracks[0] || null;

  // MediaSession Metadata & Fresh Ref-Backed Lock-Screen Controls
  useEffect(() => {
    if (mediaSessionOwner !== 'online' || !('mediaSession' in navigator) || !activeTrack) return;
    try {
      const hasArtwork = Boolean(activeTrack.artworkUrl);
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const artworkList = hasArtwork
        ? [
            { src: activeTrack.artworkUrl, sizes: "512x512", type: "image/jpeg" },
            { src: activeTrack.artworkUrl, sizes: "256x256", type: "image/jpeg" }
          ]
        : [
            { src: `${origin}/icon-512.png`, sizes: "512x512", type: "image/png" },
            { src: `${origin}/icon-192.png`, sizes: "192x192", type: "image/png" }
          ];

      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: activeTrack.title,
        artist: activeTrack.artist || "Unknown Artist",
        album: vibeTitle || "JOYSON VIBES",
        artwork: artworkList
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    } catch (e) {}
  }, [mediaSessionOwner, activeTrack?.title, activeTrack?.artist, activeTrack?.artworkUrl, isPlaying, vibeTitle]);

  // Register MediaSession action handlers once via always-fresh refs (prevents stale closures & play/pause flip bugs)
  useEffect(() => {
    if (mediaSessionOwner !== 'online' || !('mediaSession' in navigator)) return;
    const safeSet = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (e) {}
    };
    safeSet("play", () => resumePlaybackRef.current?.());
    safeSet("pause", () => pausePlaybackRef.current?.());
    safeSet("previoustrack", () => handlePrevTrackRef.current?.());
    safeSet("nexttrack", () => handleNextTrackRef.current?.());
    safeSet("seekto", (details) => {
      if (details && typeof details.seekTime === "number" && Number.isFinite(details.seekTime)) {
        handleSeekToTimeRef.current?.(details.seekTime);
      }
    });
    safeSet("seekforward", (details) => handleSkipSecondsRef.current?.(details?.seekOffset || 10));
    safeSet("seekbackward", (details) => handleSkipSecondsRef.current?.(-(details?.seekOffset || 10)));

    return () => {
      if (mediaSessionOwnerRef.current === 'online') {
        for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto", "seekforward", "seekbackward"]) {
          safeSet(action, null);
        }
      }
    };
  }, [mediaSessionOwner]);

  // Throttled MediaSession position state for accurate lock-screen seek bars
  useEffect(() => {
    if (mediaSessionOwner !== 'online' || !('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!activeTrack || !duration || duration <= 0 || !Number.isFinite(duration)) return;
    const now = Date.now();
    if (isPlaying && now - lastMediaPositionPushRef.current < 1000) return;
    lastMediaPositionPushRef.current = now;
    try {
      const safePos = Math.max(0, Math.min(duration, Number.isFinite(currentTime) ? currentTime : 0));
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1,
        position: safePos
      });
    } catch (e) {}
  }, [mediaSessionOwner, activeTrack?.title, currentTime, duration, playbackSpeed, isPlaying, seekRevision]);

  // Save liked songs to localStorage
  const toggleLike = (track) => {
    if (!track) return;
    setLikedSongs(prev => {
      const exists = prev.some(t => t.title.toLowerCase() === track.title.toLowerCase());
      let updated;
      if (exists) {
        updated = prev.filter(t => t.title.toLowerCase() !== track.title.toLowerCase());
      } else {
        updated = [...prev, track];
      }
      try {
        localStorage.setItem("aurabeat_liked_songs", JSON.stringify(updated));
      } catch (e) {}
      if (typeof onLikedChange === "function") {
        onLikedChange(updated);
      }
      return updated;
    });
  };

  const isCurrentLiked = activeTrack ? likedSongs.some(t => t.title.toLowerCase() === activeTrack.title.toLowerCase()) : false;

  // AI Voice DJ Announcer
  const speakDjIntro = (track) => {
    if (!isAiDjActive || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();

    const intros = [
      `Up next on Joyson Music Spotify, here's ${track.title} by ${track.artist}! Enjoy the vibe.`,
      `You're tuned into AuraBeat. Let's vibe with ${track.title}!`,
      `Here comes the #1 hit for your mood, ${track.title} by ${track.artist}. Enjoy!`,
      `Spinning full track, ${track.title}. Let the music take over!`
    ];
    const text = intros[Math.floor(Math.random() * intros.length)];
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.05;
    utterance.pitch = 1.0;

    setIsDjSpeaking(true);
    utterance.onend = () => setIsDjSpeaking(false);
    utterance.onerror = () => setIsDjSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  // Automatically fetch Real-Time Synchronized Lyrics (LRCLIB LRC) whenever track identity changes
  const activeLyricsRequestIdRef = useRef(0);
  const activeLyricsAbortRef = useRef(null);
  const activeLyricsTimeoutRef = useRef(null);
  const inFlightLyricsKeyRef = useRef("");
  const loadedLyricsKeyRef = useRef("");
  const trackMatchesRef = (candidate, target) => {
    if (!candidate || !target) return false;
    if (target.uri && candidate.uri) return candidate.uri === target.uri;
    if (target.id && candidate.id) return candidate.id === target.id;
    return (
      (candidate.title || "").toLowerCase() === (target.title || "").toLowerCase() &&
      (candidate.artist || "").toLowerCase() === (target.artist || "").toLowerCase()
    );
  };

  // Abort any in-flight lyrics request only when Player unmounts (never on isPlaying/duration ticks)
  useEffect(() => {
    return () => {
      if (activeLyricsTimeoutRef.current) clearTimeout(activeLyricsTimeoutRef.current);
      if (activeLyricsAbortRef.current) activeLyricsAbortRef.current.abort();
    };
  }, []);

  // Reset explicit user lyrics-language choice whenever switching to a different song
  useEffect(() => {
    setSelectedLyricsLanguage(null);
  }, [activeTrack?.title, activeTrack?.artist]);

  const effectiveLyricsLanguage = selectedLyricsLanguage || activeTrack?.language || "";

  useEffect(() => {
    if (!activeTrack?.title) {
      if (activeLyricsTimeoutRef.current) clearTimeout(activeLyricsTimeoutRef.current);
      if (activeLyricsAbortRef.current) activeLyricsAbortRef.current.abort();
      activeLyricsRequestIdRef.current += 1;
      inFlightLyricsKeyRef.current = "";
      loadedLyricsKeyRef.current = "";
      setLyricsState({ loading: false, found: false, synced: false, source: null, lyrics: [], variants: [], plainLines: [], message: null, diagnostics: null });
      return;
    }

    const explicitKnown = activeTrack.durationKnown === true ||
      (typeof activeTrack.durationSeconds === "number" && activeTrack.durationSeconds > 5) ||
      (typeof activeTrack.durationMs === "number" && activeTrack.durationMs > 5000);
    const hasReliableStringDur = activeTrack.durationKnown !== false &&
      typeof activeTrack.duration === "string" &&
      /^\d{1,2}:\d{2}$/.test(activeTrack.duration.trim());
    // Never treat a 30s iTunes preview length as the full track duration
    const playerLearnedDur = isPlaying && duration && (activePlaybackEngine === "youtube" ? duration > 15 : duration > 45)
      ? Math.round(duration)
      : null;
    const durSec = (explicitKnown || hasReliableStringDur)
      ? parseDurationToSeconds(activeTrack.duration, activeTrack.durationSeconds, activeTrack.durationMs)
      : playerLearnedDur;
    const key = `${activeTrack.title}::${activeTrack.artist || ""}::${activeTrack.album || ""}::${effectiveLyricsLanguage}::${durSec ? Math.round(durSec / 10) : "any"}`;

    // Already loaded OR already fetching this exact track key: do NOT abort or restart it!
    if (loadedLyricsKeyRef.current === key || inFlightLyricsKeyRef.current === key) {
      return;
    }

    // Track key genuinely changed: cancel the previous track's request and start a fresh one
    if (activeLyricsTimeoutRef.current) clearTimeout(activeLyricsTimeoutRef.current);
    if (activeLyricsAbortRef.current) activeLyricsAbortRef.current.abort();

    const reqId = ++activeLyricsRequestIdRef.current;
    const controller = new AbortController();
    let timedOut = false;
    activeLyricsAbortRef.current = controller;
    inFlightLyricsKeyRef.current = key;
    loadedLyricsKeyRef.current = "";

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12000);
    activeLyricsTimeoutRef.current = timeoutId;

    const trackIdentity = `${activeTrack.title}::${activeTrack.artist || ""}::${effectiveLyricsLanguage}`;
    const isSameTrackDurationRefinement = lastLyricsTrackIdentityRef.current === trackIdentity;
    lastLyricsTrackIdentityRef.current = trackIdentity;

    setActiveVariantIndex(-1);
    if (!isSameTrackDurationRefinement) {
      setLyricsSyncOffset(0);
      setLyricsState(prev => ({ ...prev, loading: true, found: false, synced: false, lyrics: [], plainLines: [], variants: [], message: null }));
    }

    const params = new URLSearchParams({
      title: activeTrack.title,
      artist: activeTrack.artist || "",
      album: activeTrack.album || ""
    });
    if (effectiveLyricsLanguage) params.set("language", String(effectiveLyricsLanguage));
    if (durSec) params.set("duration", String(durSec));

    publicApiFetch(`/api/lyrics?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(res.status === 429 ? "Lyrics provider rate limit reached. Please retry shortly." : `Lyrics request failed (HTTP ${res.status}).`);
        }
        const data = await res.json();
        if (!data || typeof data !== "object") {
          throw new Error("Unexpected lyrics response format.");
        }
        return data;
      })
      .then((data) => {
        if (reqId !== activeLyricsRequestIdRef.current) return;
        clearTimeout(timeoutId);
        activeLyricsTimeoutRef.current = null;
        activeLyricsAbortRef.current = null;
        inFlightLyricsKeyRef.current = "";
        loadedLyricsKeyRef.current = key;
        setLyricsState({
          loading: false,
          found: Boolean(data.found),
          synced: Boolean(data.synced),
          timingPrecision: data.timingPrecision || (data.synced ? 'line' : 'none'),
          instrumental: Boolean(data.instrumental),
          ambiguityDetected: Boolean(data.ambiguityDetected),
          availableLanguages: Array.isArray(data.availableLanguages) ? data.availableLanguages : [],
          availableScripts: Array.isArray(data.availableScripts) ? data.availableScripts : [],
          source: data.source || null,
          trackName: data.trackName || activeTrack.title,
          artistName: data.artistName || activeTrack.artist,
          duration: data.duration || null,
          lyrics: Array.isArray(data.lyrics) ? data.lyrics : [],
          variants: Array.isArray(data.variants) ? data.variants : [],
          plainLines: Array.isArray(data.plainLines) ? data.plainLines : [],
          message: data.message || null,
          diagnostics: data.diagnostics || null,
          primaryLyrics: Array.isArray(data.lyrics) ? data.lyrics : []
        });
      })
      .catch((err) => {
        if (reqId !== activeLyricsRequestIdRef.current) return;
        clearTimeout(timeoutId);
        activeLyricsTimeoutRef.current = null;
        activeLyricsAbortRef.current = null;
        inFlightLyricsKeyRef.current = "";
        loadedLyricsKeyRef.current = "";
        setLyricsState({
          loading: false,
          found: false,
          synced: false,
          instrumental: false,
          ambiguityDetected: false,
          source: null,
          lyrics: [],
          variants: [],
          plainLines: [],
          message: timedOut
            ? "Lyrics request timed out. Please try again."
            : (err?.message && err?.name !== "AbortError"
                ? err.message
                : "Lyrics unavailable right now. Please try again."),
          diagnostics: null
        });
      });
  }, [activeTrack?.title, activeTrack?.artist, activeTrack?.album, effectiveLyricsLanguage, activeTrack?.duration, activeTrack?.durationKnown, isPlaying, duration, activePlaybackEngine]);

  const handleSelectLyricsLanguage = (lang) => {
    loadedLyricsKeyRef.current = "";
    inFlightLyricsKeyRef.current = "";
    setSelectedLyricsLanguage(lang);
  };

  const handleReportIncorrectLyrics = async (reason = "other") => {
    if (!activeTrack?.title) return;
    const diag = lyricsState?.diagnostics || {};
    const payload = {
      reason,
      title: activeTrack.title,
      artist: activeTrack.artist || "",
      album: activeTrack.album || "",
      duration: diag.query?.duration ?? (duration && duration > 10 ? Math.round(duration) : null),
      language: effectiveLyricsLanguage || activeTrack.language || "",
      lyricsProvider: diag.provider || lyricsState?.source || "LRCLIB",
      searchQueries: diag.searchQueries || [],
      selectedResult: diag.selectedResult || null,
      cacheStatus: diag.cacheStatus || "unknown"
    };
    try {
      const res = await fetch("/api/lyrics/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        showToast("Thanks! Incorrect lyrics report recorded for diagnostics.");
      } else {
        showToast("Could not submit lyrics report right now.");
      }
    } catch (e) {
      showToast("Network error while submitting lyrics report.");
    }
  };

  const handleSelectLyricVariant = (variantIdx) => {
    setActiveVariantIndex(variantIdx);
    setLyricsState(prev => {
      if (variantIdx === -1 && prev.primaryLyrics) {
        return { ...prev, lyrics: prev.primaryLyrics };
      }
      const chosen = prev.variants?.[variantIdx];
      if (chosen?.lyrics) {
        return { ...prev, lyrics: chosen.lyrics };
      }
      return prev;
    });
  };

  const handleSeekToTime = (time) => {
    const rawTime = Number(time);
    if (!Number.isFinite(rawTime)) return;
    const clamped = duration && duration > 0 ? Math.max(0, Math.min(duration, rawTime)) : Math.max(0, rawTime);
    pendingSeekRef.current = { target: clamped, expiresAt: Date.now() + 700 };
    lastReportedTimeRef.current = clamped;
    setCurrentTime(clamped);
    setSeekRevision(prev => prev + 1);
    if (activeEngineRef.current === 'youtube' && ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
      try { ytPlayerRef.current.seekTo(clamped, true); } catch (e) {}
    } else if (activeEngineRef.current === 'audio' && audioRef.current) {
      try { audioRef.current.currentTime = clamped; } catch (e) {}
    }
  };

  // Sleep Timer Countdown Interval
  useEffect(() => {
    if (sleepTimerMinutes > 0) {
      setSleepTimerSecondsLeft(sleepTimerMinutes * 60);
      if (sleepTimerRef.current) clearInterval(sleepTimerRef.current);

      sleepTimerRef.current = setInterval(() => {
        setSleepTimerSecondsLeft(prev => {
          if (prev <= 1) {
            clearInterval(sleepTimerRef.current);
            if (audioRef.current) audioRef.current.pause();
            if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === 'function') {
              try { ytPlayerRef.current.pauseVideo(); } catch (e) {}
            }
            setIsPlaying(false);
            setSleepTimerMinutes(0);
            ambientSynth.stopAll();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (sleepTimerRef.current) clearInterval(sleepTimerRef.current);
      setSleepTimerSecondsLeft(0);
    }

    return () => {
      if (sleepTimerRef.current) clearInterval(sleepTimerRef.current);
    };
  }, [sleepTimerMinutes]);

  // Unified Independent Playback Function (Official YouTube IFrame Embed -> iTunes Preview Fallback)
  // Deterministic request-ID cancellation ensures async lookups can NEVER overwrite a newer selected track.
  const playTrack = async (track) => {
    if (!track) return;
    const playReqId = ++activePlayRequestIdRef.current;
    clearPendingYtLoad();

    if (track.unavailable || track.isLocal) {
      setIsPlaying(false);
      setDuration(null);
      setActivePlaybackEngine('unavailable');
      setPlaybackStatusMessage(`"${track.title}" is local or unavailable for streaming.`);
      setPlaybackDiagnostics({
        title: track.title || "",
        artist: track.artist || "",
        selectedSource: "unavailable",
        candidatesFound: 0,
        verifiedCount: 0,
        rejectedCount: 0,
        validationResult: "local_or_unavailable",
        ytErrorCode: null,
        cacheStatus: "none",
        fallbackReason: "Track is local or marked unavailable",
        actualDurationSeconds: null
      });
      showToast(`"${track.title}" is local or unavailable for streaming.`);
      return;
    }

    pendingSeekRef.current = null;
    lastReportedTimeRef.current = -1;
    if (typeof onClaimMediaSession === "function") {
      onClaimMediaSession();
    }
    setCurrentTrack(track);
    setCurrentTime(0);
    setIsPlaying(false);
    if (typeof onTrackPlayed === "function") {
      onTrackPlayed(track);
    }
    setPlaybackStatusMessage("Finding full-length official YouTube video...");
    setDuration(null); // Never display a fabricated 3:30 duration before the actual playback source reports its length!
    setPlaybackDiagnostics({
      title: track.title || "",
      artist: track.artist || "",
      selectedSource: "loading",
      candidatesFound: 0,
      verifiedCount: 0,
      rejectedCount: 0,
      validationResult: "resolving",
      ytErrorCode: null,
      cacheStatus: "none",
      fallbackReason: null,
      actualDurationSeconds: null
    });

    // Automatically show synchronized lyrics when a song starts playing
    if (autoShowLyrics) {
      setShowLyrics(true);
      setLyricsExpanded(true);
    }

    // Stop all engines cleanly before starting the new track
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === 'function') {
      try { ytPlayerRef.current.pauseVideo(); } catch (e) {}
    }

    if (isAiDjActive) {
      speakDjIntro(track);
    }

    // Auto-resolve 600x600 HD album artwork DP if missing (non-blocking, guarded by track match)
    resolveTrackAudioWithFallback(track.title, track.artist || "")
      .then(data => {
        if (playReqId !== activePlayRequestIdRef.current) return;
        if (data?.artworkUrl && (!track.artworkUrl || track.artworkUrl.includes('unsplash') || track.artworkUrl.includes('placeholder'))) {
          setCurrentTrack(prev => (trackMatchesRef(prev, track)) ? { ...prev, artworkUrl: data.artworkUrl } : prev);
          setTracks(prev => prev.map(t => (trackMatchesRef(t, track)) ? { ...t, artworkUrl: data.artworkUrl } : t));
        }
      })
      .catch(() => {});

    // Attempt 1: Official YouTube Data API v3 Embed Lookup (check per-browser localStorage cache first — survives Render Free restarts!)
    const localCached = getLocalCachedVideoIds(track.title, track.artist || "");
    const rawCandidates = [
      ...(track.youtubeVideoId ? [track.youtubeVideoId] : []),
      ...(Array.isArray(track.candidateVideoIds) ? track.candidateVideoIds : []),
      ...localCached
    ].filter((id, idx, arr) => id && arr.indexOf(id) === idx && !failedYtVideoIdsRef.current.has(id));
    const cameFromLocal = !(track.youtubeVideoId || (Array.isArray(track.candidateVideoIds) && track.candidateVideoIds.length > 0)) && localCached.length > 0;
    let videoId = rawCandidates[0] || null;
    let resolvedCandidates = rawCandidates;
    let ytUnavailableMsg = "";
    let diagPatch = {
      candidatesFound: rawCandidates.length,
      verifiedCount: rawCandidates.length,
      rejectedCount: 0,
      cacheStatus: rawCandidates.length > 0 ? (cameFromLocal ? "local_hit" : "hit") : "miss",
      validationResult: rawCandidates.length > 0 ? "cached_valid" : "pending"
    };

    if (!videoId) {
      try {
        const res = await publicApiFetch(`/api/candidate-videos?title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(track.artist || "")}`);
        if (playReqId !== activePlayRequestIdRef.current) return; // Superseded by newer song selection!
        if (res.ok) {
          const data = await res.json();
          const apiCandidates = Array.isArray(data.videoIds) && data.videoIds.length > 0
            ? data.videoIds
            : (data.videoId ? [data.videoId] : []);
          const usable = apiCandidates.filter(id => id && !failedYtVideoIdsRef.current.has(id));
          diagPatch = {
            candidatesFound: typeof data.candidatesFound === "number" ? data.candidatesFound : apiCandidates.length,
            verifiedCount: typeof data.verifiedCount === "number" ? data.verifiedCount : usable.length,
            rejectedCount: typeof data.rejectedCount === "number" ? data.rejectedCount : 0,
            cacheStatus: data.cacheStatus || (data.cached ? "hit" : "miss"),
            validationResult: data.validationResult || (usable.length > 0 ? "verified" : "no_results")
          };
          if (usable.length > 0) {
            videoId = usable[0];
            resolvedCandidates = usable;
            saveLocalCachedVideoIds(track.title, track.artist || "", usable);
            setTracks(prev => prev.map(t => (trackMatchesRef(t, track)) ? { ...t, youtubeVideoId: videoId, candidateVideoIds: usable } : t));
            setCurrentTrack(prev => (trackMatchesRef(prev, track)) ? { ...prev, youtubeVideoId: videoId, candidateVideoIds: usable } : prev);
          } else {
            ytUnavailableMsg = data.message || "No playable YouTube candidates found for this track.";
          }
        } else {
          ytUnavailableMsg = `YouTube candidate lookup failed (HTTP ${res.status}).`;
          diagPatch.validationResult = `http_${res.status}`;
        }
      } catch (e) {
        if (playReqId !== activePlayRequestIdRef.current) return;
        ytUnavailableMsg = "YouTube lookup could not be reached. Trying iTunes preview audio...";
        diagPatch.validationResult = "network_error";
      }
    }

    if (playReqId !== activePlayRequestIdRef.current) return;
    updateDiagnostics(diagPatch);

    if (videoId) {
      activeYtCandidatesRef.current = resolvedCandidates;
      if (ytPlayerRef.current && ytReadyRef.current && typeof ytPlayerRef.current.loadVideoById === 'function') {
        try {
          currentYtVideoIdRef.current = videoId;
          currentYtPlayReqIdRef.current = playReqId;
          setActivePlaybackEngine('youtube');
          setPlaybackStatusMessage("Loading full-length YouTube video...");
          updateDiagnostics({ selectedSource: 'youtube_iframe', fallbackReason: null });
          if (resolvedCandidates.length > 0) {
            setCurrentTrack(prev => (trackMatchesRef(prev, track)) ? { ...prev, youtubeVideoId: videoId, candidateVideoIds: resolvedCandidates } : prev);
          }
          ytPlayerRef.current.loadVideoById(videoId);
          ytPlayerRef.current.playVideo();
          if (playbackSpeed !== 1.0 && typeof ytPlayerRef.current.setPlaybackRate === 'function') {
            ytPlayerRef.current.setPlaybackRate(playbackSpeed);
          }
          if (!wakeLockSentinelRef.current && 'wakeLock' in navigator) {
            requestWakeLock();
          }
          return;
        } catch (e) {
          recordFailedVideoId(videoId, track);
          const rotated = tryLoadUntriedYouTubeCandidate(resolvedCandidates, videoId, track, playReqId, "Initial YouTube video failed.");
          if (rotated) {
            updateDiagnostics({
              selectedSource: 'youtube_iframe',
              validationResult: 'sync_throw_rotating',
              fallbackReason: null
            });
            return;
          }
          ytUnavailableMsg = "YouTube player failed to load available videos. Trying iTunes preview audio...";
          updateDiagnostics({ fallbackReason: ytUnavailableMsg });
        }
      } else {
        // IFrame API script is still initializing — wait up to 4s instead of silently downgrading to a 30s preview!
        pendingYtLoadRef.current = { videoId, track, playReqId, candidateVideoIds: resolvedCandidates };
        setActivePlaybackEngine('youtube');
        setPlaybackStatusMessage("Waiting for official YouTube player...");
        updateDiagnostics({ selectedSource: 'youtube_iframe', fallbackReason: null });
        pendingYtTimerRef.current = setTimeout(() => {
          if (pendingYtLoadRef.current && pendingYtLoadRef.current.playReqId === activePlayRequestIdRef.current) {
            const reason = "Official YouTube player did not initialize within 4s (possibly blocked by browser/network).";
            clearPendingYtLoad();
            updateDiagnostics({ fallbackReason: reason, validationResult: "iframe_init_timeout" });
            if (playHtml5AudioRef.current) {
              playHtml5AudioRef.current(track, reason, playReqId);
            }
          }
        }, 4000);
        return;
      }
    }

    const finalReason = ytUnavailableMsg || "No full-length YouTube source available.";
    updateDiagnostics({ fallbackReason: finalReason });
    setPlaybackStatusMessage(finalReason);
    await playHtml5Audio(track, finalReason, playReqId);
  };

  const parseYouTubeVideoId = (input) => {
    const raw = String(input || "").trim();
    if (!raw) return null;
    if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
    try {
      const u = new URL(raw);
      const host = u.hostname.replace(/^www\./i, "").toLowerCase();
      if (host === "youtu.be") {
        const seg = u.pathname.replace(/^\//, "").split("/")[0];
        return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
      }
      if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
        const v = u.searchParams.get("v");
        if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
        const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
        if (m) return m[1];
      }
    } catch (e) {}
    return null;
  };

  const handlePlayManualYouTubeUrl = (e) => {
    e?.preventDefault();
    const videoId = parseYouTubeVideoId(manualYoutubeUrl);
    if (!videoId) {
      showToast("Please paste a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).");
      return;
    }
    const playReqId = ++activePlayRequestIdRef.current;
    if (typeof onClaimMediaSession === "function") {
      onClaimMediaSession();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    clearPendingYtLoad();
    failedYtVideoIdsRef.current.delete(videoId);
    currentYtVideoIdRef.current = videoId;
    currentYtPlayReqIdRef.current = playReqId;
    activeYtCandidatesRef.current = [videoId];
    setActivePlaybackEngine("youtube");
    setPlaybackStatusMessage("Loading full-length YouTube video...");
    setCurrentTime(0);
    setDuration(null);
    updateDiagnostics({
      title: activeTrack?.title || "Manual YouTube URL",
      artist: activeTrack?.artist || "",
      selectedSource: "youtube_iframe",
      candidatesFound: 1,
      verifiedCount: 1,
      rejectedCount: 0,
      validationResult: "manual_url",
      ytErrorCode: null,
      cacheStatus: "manual",
      fallbackReason: null,
      actualDurationSeconds: null
    });
    if (activeTrack) {
      saveLocalCachedVideoIds(activeTrack.title, activeTrack.artist || "", [videoId]);
      const updated = {
        ...activeTrack,
        youtubeVideoId: videoId,
        candidateVideoIds: [videoId],
        youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`
      };
      setCurrentTrack(updated);
      setTracks(prev => prev.map(t => (trackMatchesRef(t, activeTrack) ? updated : t)));
    }
    if (!ytPlayerRef.current || !ytReadyRef.current || typeof ytPlayerRef.current.loadVideoById !== "function") {
      pendingYtLoadRef.current = { videoId, track: activeTrack, playReqId, candidateVideoIds: [videoId] };
      setManualYoutubeUrl("");
      showToast("Queued manual YouTube video while official player initializes.");
      return;
    }
    try {
      ytPlayerRef.current.loadVideoById(videoId);
      ytPlayerRef.current.playVideo();
      setManualYoutubeUrl("");
      showToast("Playing full video via official YouTube Player.");
    } catch (err) {
      showToast("Could not load that YouTube video in the embedded player.");
    }
  };

  const playHtml5Audio = async (track, fallbackReason = "", playReqId = activePlayRequestIdRef.current) => {
    if (playReqId !== activePlayRequestIdRef.current) return;
    if (!track) {
      setActivePlaybackEngine('unavailable');
      setIsPlaying(false);
      setDuration(null);
      return;
    }

    let audioUrl = track.previewUrl;
    if (!audioUrl) {
      try {
        const data = await resolveTrackAudioWithFallback(track.title, track.artist || "");
        if (playReqId !== activePlayRequestIdRef.current) return;
        audioUrl = data?.previewUrl || null;
      } catch (e) {
        if (playReqId !== activePlayRequestIdRef.current) return;
      }
    }

    if (playReqId !== activePlayRequestIdRef.current) return;

    if (audioRef.current && audioUrl) {
      currentAudioPlayReqIdRef.current = playReqId;
      setActivePlaybackEngine('audio');
      // Never show the full-song duration (e.g. 3:30 / 4:04) while playing a 30s iTunes preview!
      setDuration(null);
      audioRef.current.src = audioUrl;
      audioRef.current.currentTime = 0;
      audioRef.current.volume = isMuted ? 0 : volume;
      audioRef.current.playbackRate = playbackSpeed;
      try {
        await audioRef.current.play();
        if (playReqId !== activePlayRequestIdRef.current) {
          audioRef.current.pause();
          return;
        }
        setIsPlaying(true);
        const realPreviewDur = (audioRef.current.duration && !isNaN(audioRef.current.duration))
          ? Math.round(audioRef.current.duration)
          : null;
        if (realPreviewDur) setDuration(realPreviewDur);
        updateDiagnostics({
          selectedSource: 'itunes_preview',
          fallbackReason: fallbackReason || 'No full-length YouTube video available',
          actualDurationSeconds: realPreviewDur
        });
        const previewNote = "Preview only — 15/30 seconds (iTunes). Use 'Open full song on YouTube' or paste a YouTube URL for full playback.";
        setPlaybackStatusMessage(fallbackReason ? `${fallbackReason} ${previewNote}` : previewNote);
        if (!wakeLockSentinelRef.current && 'wakeLock' in navigator) {
          requestWakeLock();
        }
      } catch (err) {
        if (playReqId !== activePlayRequestIdRef.current) return;
        setActivePlaybackEngine('unavailable');
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(null);
        const msg = `Could not play preview for "${track.title}". Open full song on YouTube or paste a YouTube URL.`;
        updateDiagnostics({
          selectedSource: 'unavailable',
          fallbackReason: msg,
          actualDurationSeconds: null
        });
        setPlaybackStatusMessage(msg);
        showToast(msg);
      }
    } else {
      setActivePlaybackEngine('unavailable');
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(null);
      const msg = fallbackReason
        ? `${fallbackReason} No preview audio was found for "${track.title}".`
        : `Playback unavailable for "${track.title}". Open full song on YouTube or paste a YouTube URL.`;
      updateDiagnostics({
        selectedSource: 'unavailable',
        fallbackReason: msg,
        actualDurationSeconds: null
      });
      setPlaybackStatusMessage(msg);
      showToast(msg);
    }
  };
  playHtml5AudioRef.current = playHtml5Audio;

  const pausePlayback = () => {
    // Cancel any in-flight track lookup or pending YouTube init timer so online audio never starts over My Music
    activePlayRequestIdRef.current += 1;
    clearPendingYtLoad();
    if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === 'function') {
      try { ytPlayerRef.current.pauseVideo(); } catch (e) {}
    }
    if (audioRef.current) audioRef.current.pause();
    setIsPlaying(false);
    if (mediaSessionOwnerRef.current === 'online' && 'mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {}
    }
  };

  useEffect(() => {
    if (pauseSignal !== lastExternalPauseSignalRef.current) {
      lastExternalPauseSignalRef.current = pauseSignal;
      pausePlayback();
    }
  }, [pauseSignal]);

  const resumePlayback = () => {
    if (typeof onClaimMediaSession === "function") {
      onClaimMediaSession();
    }
    if (autoShowLyrics) setShowLyrics(true);
    if (activePlaybackEngine === 'youtube' && ytPlayerRef.current && typeof ytPlayerRef.current.playVideo === 'function') {
      try {
        ytPlayerRef.current.playVideo();
        setIsPlaying(true);
        if (mediaSessionOwnerRef.current === 'online' && 'mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {}
        }
      } catch (e) {
        playTrack(activeTrack);
      }
    } else if (activePlaybackEngine === 'audio' && audioRef.current && audioRef.current.src) {
      audioRef.current.play().then(() => {
        setIsPlaying(true);
        if (mediaSessionOwnerRef.current === 'online' && 'mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {}
        }
      }).catch(() => playTrack(activeTrack));
    } else {
      playTrack(activeTrack);
    }
  };

  const togglePlay = async () => {
    if (isPlaying) {
      pausePlayback();
    } else {
      resumePlayback();
    }
  };
  resumePlaybackRef.current = resumePlayback;
  pausePlaybackRef.current = pausePlayback;

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 3200);
  };
  showToastRef.current = showToast;

  const handleGainChange = (bandIndex, val) => {
    setEqGains(prev => {
      const next = [...prev];
      next[bandIndex] = val;
      return next;
    });
    setSelectedEqPreset("custom");
  };

  const handleSelectPreset = (preset) => {
    setSelectedEqPreset(preset.id);
    setEqGains([...preset.gains]);
    showToast(`🎚️ Equalizer: ${preset.name}`);
  };

  const handleCycleCrossfade = () => {
    const nextVal = crossfadeDuration === 0 ? 3 : crossfadeDuration === 3 ? 6 : 0;
    setCrossfadeDuration(nextVal);
    showToast(nextVal === 0 ? "Smart DJ Crossfade: OFF" : `🔀 Smart DJ Crossfade: ${nextVal}s smooth mix active!`);
  };

  const addToQueue = (track, e) => {
    if (e) e.stopPropagation();
    setQueue(prev => [...prev, track]);
    showToast(`Added "${track.title}" to Up Next queue! 🎶`);
  };

  const removeFromQueue = (index) => {
    setQueue(prev => prev.filter((_, i) => i !== index));
  };

  const clearQueue = () => {
    setQueue([]);
    showToast("Queue cleared!");
  };

  const playQueueTrack = (index) => {
    const trackToPlay = queue[index];
    if (!trackToPlay) return;
    setQueue(prev => prev.filter((_, i) => i !== index));
    playTrack(trackToPlay);
  };

  const handleShuffle = () => {
    setIsShuffle(prev => !prev);
    setTracks(prev => {
      let shuffled = shuffleArray(prev);
      if (shuffled.length > 1 && prev.length > 0 && (shuffled[0].title || '').toLowerCase() === (prev[0].title || '').toLowerCase()) {
        const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
        [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
      }
      if (shuffled.length > 0) {
        setCurrentTrack(shuffled[0]);
        if (isPlaying) {
          playTrack(shuffled[0]);
        }
      }
      showToast(`🔀 Mix Shuffled! ${shuffled[0]?.title || ''}`);
      return shuffled;
    });
  };

  const loadMoreSongs = async (isManual = false) => {
    if (inFlightMoreTracksRef.current || autoLoadingMore) return;
    if (!hasMoreTracks) return;
    if (!isManual && (pauseAutoLoadMore || moreTracksError || Date.now() < moreTracksCooldownUntilRef.current)) {
      return;
    }
    // Strict isolation: Never inject foreign or random songs into an authentic Spotify or custom playlist
    if (playlist?.isSpotify || playlist?.id?.startsWith('spotify_') || genre === "Official Spotify Hits" || genre === "Spotify Playlist") {
      return;
    }

    const requestEpoch = playlistEpochRef.current;
    const requestPage = moreTracksPageRef.current;
    inFlightMoreTracksRef.current = true;
    setAutoLoadingMore(true);
    setMoreTracksError("");

    try {
      const existingTitles = tracks.map(t => t.title);
      const outcome = await fetchMoreTracksWithFallback(mood || vibeTitle, existingTitles, requestPage, {
        serverFallback: (payload) =>
          publicApiFetch("/api/more-tracks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          })
      });

      if (requestEpoch !== playlistEpochRef.current) return;

      if (!outcome.ok) {
        moreTracksCooldownUntilRef.current = Date.now() + 4000;
        setMoreTracksError(
          outcome.status === 429
            ? "Too many requests right now. Please wait a moment and retry."
            : "Could not load more tracks right now."
        );
        return;
      }

      const data = outcome.data || {};
      if (requestEpoch !== playlistEpochRef.current) return;

      const incomingTracks = Array.isArray(data.tracks) ? data.tracks : [];
      const backendHasMore =
        typeof data.hasMore === "boolean" ? data.hasMore : !data.sourceExhausted;
      const nextPage =
        typeof data.nextPage === "number" ? data.nextPage : requestPage + 1;

      moreTracksPageRef.current = nextPage;
      setHasMoreTracks(backendHasMore);

      const snapshotKeys = new Set(tracks.map(t => normalizeTrackTitleKey(t.title)).filter(Boolean));
      const newCountEstimate = incomingTracks.filter(t => {
        const k = normalizeTrackTitleKey(t.title);
        if (!k || snapshotKeys.has(k)) return false;
        snapshotKeys.add(k);
        return true;
      }).length;

      if (incomingTracks.length > 0) {
        setTracks(prev => {
          const existingKeys = new Set(prev.map(t => normalizeTrackTitleKey(t.title)).filter(Boolean));
          const genuinelyNew = incomingTracks.filter(t => {
            const k = normalizeTrackTitleKey(t.title);
            if (!k || existingKeys.has(k)) return false;
            existingKeys.add(k);
            return true;
          });
          if (genuinelyNew.length > 0) {
            return [...prev, ...genuinelyNew];
          }
          return prev;
        });
      }

      // Pause automatic scroll-triggered requests if a query yielded no new tracks,
      // while keeping hasMoreTracks true so the user can manually advance through remaining queries.
      if (newCountEstimate === 0 && backendHasMore) {
        setPauseAutoLoadMore(true);
      } else if (newCountEstimate > 0) {
        setPauseAutoLoadMore(false);
      }
    } catch (e) {
      if (requestEpoch !== playlistEpochRef.current) return;
      console.warn("Failed to load more tracks:", e);
      moreTracksCooldownUntilRef.current = Date.now() + 4000;
      setMoreTracksError("Network issue while loading more tracks. Tap Retry to try again.");
    } finally {
      if (requestEpoch === playlistEpochRef.current) {
        inFlightMoreTracksRef.current = false;
        setAutoLoadingMore(false);
      }
    }
  };

  const lastExternalNonceRef = useRef(0);
  useEffect(() => {
    if (playExternalTrack && playExternalTrack.track && playExternalTrack.nonce && playExternalTrack.nonce !== lastExternalNonceRef.current) {
      lastExternalNonceRef.current = playExternalTrack.nonce;
      playTrack(playExternalTrack.track);
    }
  }, [playExternalTrack]);

  const handleNextTrack = () => {
    if (isRepeat) {
      handleSeekToTime(0);
      if (!isPlaying) togglePlay();
      return;
    }
    if (queue.length > 0) {
      const nextTrack = queue[0];
      setQueue(prev => prev.slice(1));
      playTrack(nextTrack);
      return;
    }
    const currentList = (showLikedOnly ? likedSongs : displayedList).filter(t => !t.unavailable);
    if (currentList.length === 0) return;

    if (isShuffle && currentList.length > 1) {
      const candidates = currentList.filter(t => t.title.toLowerCase() !== (activeTrack?.title || '').toLowerCase());
      const randomNext = candidates[Math.floor(Math.random() * candidates.length)] || currentList[0];
      playTrack(randomNext);
      return;
    }

    const currentIdx = currentList.findIndex(t => t.title.toLowerCase() === (activeTrack?.title || '').toLowerCase());
    if (currentIdx !== -1 && currentIdx < currentList.length - 1) {
      playTrack(currentList[currentIdx + 1]);
    } else {
      playTrack(currentList[0]);
    }
  };
  handleNextTrackRef.current = handleNextTrack;

  const handlePrevTrack = () => {
    if (currentTime > 4) {
      handleSeekToTime(0);
      return;
    }
    const currentList = (showLikedOnly ? likedSongs : displayedList).filter(t => !t.unavailable);
    if (currentList.length === 0) return;
    const currentIdx = currentList.findIndex(t => t.title.toLowerCase() === (activeTrack?.title || '').toLowerCase());
    if (currentIdx > 0) {
      playTrack(currentList[currentIdx - 1]);
    } else {
      playTrack(currentList[currentList.length - 1]);
    }
  };

  const handleSeek = (e) => {
    const time = parseFloat(e.target.value);
    handleSeekToTime(time);
  };

  const handleSkipSeconds = (delta) => {
    if (!duration || duration <= 0) return;
    const target = Math.max(0, Math.min(duration - 1, currentTime + delta));
    handleSeekToTime(target);
  };
  handlePrevTrackRef.current = handlePrevTrack;
  handleSeekToTimeRef.current = handleSeekToTime;
  handleSkipSecondsRef.current = handleSkipSeconds;

  const handleSpeedCycle = () => {
    const currentIndex = SPEED_OPTIONS.findIndex(s => s.val === playbackSpeed);
    const nextIndex = (currentIndex + 1) % SPEED_OPTIONS.length;
    const nextSpeed = SPEED_OPTIONS[nextIndex].val;
    setPlaybackSpeed(nextSpeed);

    if (ytPlayerRef.current && typeof ytPlayerRef.current.setPlaybackRate === 'function') {
      try { ytPlayerRef.current.setPlaybackRate(nextSpeed); } catch (e) {}
    }
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
    showToast(`Speed: ${nextSpeed}x`);
  };

  const handleSoundModeCycle = () => {
    setSoundModeIndex((prev) => (prev + 1) % SOUND_MODES.length);
  };

  const handleVolumeChange = (e) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (ytPlayerRef.current && typeof ytPlayerRef.current.setVolume === 'function') {
      try { ytPlayerRef.current.setVolume(val * 100); } catch (e) {}
    }
    if (audioRef.current) {
      audioRef.current.volume = val;
    }
    setIsMuted(val === 0);
  };

  const toggleMute = () => {
    if (isMuted) {
      const targetVol = volume || 0.85;
      if (ytPlayerRef.current && typeof ytPlayerRef.current.unMute === 'function') {
        try { ytPlayerRef.current.unMute(); ytPlayerRef.current.setVolume(targetVol * 100); } catch (e) {}
      }
      if (audioRef.current) audioRef.current.volume = targetVol;
      setIsMuted(false);
    } else {
      if (ytPlayerRef.current && typeof ytPlayerRef.current.mute === 'function') {
        try { ytPlayerRef.current.mute(); } catch (e) {}
      }
      if (audioRef.current) audioRef.current.volume = 0;
      setIsMuted(true);
    }
  };

  const handleAmbientChange = (type, val) => {
    setAmbientVolumes(prev => ({ ...prev, [type]: val }));
    ambientSynth.setSound(type, val);
  };

  const handleCopyLink = () => {
    const text = `Listen to "${vibeTitle}" on Joyson Music Spotify! 🎵 ${spotifyUrl || window.location.href}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    showToast("Link copied to clipboard!");
    setTimeout(() => setCopied(false), 2500);
  };

  const handleRefreshAll = () => {
    setIsRefreshing(true);
    setTracks(prev => {
      let shuffled = shuffleArray(prev);
      if (shuffled.length > 1 && prev.length > 0 && (shuffled[0].title || '').toLowerCase() === (prev[0].title || '').toLowerCase()) {
        const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
        [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
      }
      if (shuffled.length > 0) {
        setCurrentTrack(shuffled[0]);
        if (isPlaying) {
          playTrack(shuffled[0]);
        }
      }
      showToast(`✨ Fresh Mix! Playing: ${shuffled[0]?.title || 'Shuffled Song'}`);
      return shuffled;
    });

    publicApiFetch("/api/playlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mood: mood || vibeTitle, shuffle: true }),
    })
    .then(res => (res.ok ? res.json() : null))
    .then(data => {
      if (data && data.tracks && data.tracks.length > 0) {
        setTracks(prev => {
          const newSet = new Set(data.tracks.map(t => (t.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')));
          const nonDupes = prev.filter(t => !newSet.has((t.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')));
          return [...data.tracks, ...nonDupes];
        });
      }
    })
    .catch(() => {})
    .finally(() => setIsRefreshing(false));
  };

  const formatTime = (seconds) => {
    if (isNaN(seconds) || seconds === null || seconds < 0) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  const currentSoundMode = SOUND_MODES[soundModeIndex];

  // Spotify Greeting
  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  };

  const SPOTIFY_QUICK_CARDS = [
    { title: "Liked Songs", desc: "Your Favorites", emoji: "❤️", query: "liked", color: "from-[#450af5] to-[#8e8ee5]", isLiked: true },
    { title: "Kannada Superhits", desc: "Sandalwood DJ Mix", emoji: "🟡", query: "Kannada", color: "from-amber-600 to-red-700" },
    { title: "Bollywood Party Hits", desc: "Top Hindi Club Remixes", emoji: "🇮🇳", query: "Hindi", color: "from-orange-600 to-rose-700" },
    { title: "Konkani Coastal Baila", desc: "Goan & Mangalore Classics", emoji: "🌴", query: "Konkani", color: "from-emerald-600 to-teal-700" },
    { title: "Telugu Blockbusters", desc: "Tollywood High-Bass Mass", emoji: "🕺", query: "Telugu", color: "from-purple-600 to-pink-700" },
    { title: "Global Billboard 50", desc: "Worldwide Synthwave & Pop", emoji: "🇺🇸", query: "English", color: "from-blue-600 to-indigo-700" }
  ];

  playTrackRef.current = playTrack;
  addToQueueRef.current = addToQueue;
  toggleLikeRef.current = toggleLike;
  togglePlayRef.current = togglePlay;
  toggleMuteRef.current = toggleMute;

  return (
    <div className="w-full min-w-0 overflow-x-hidden space-y-6 pb-28 md:pb-24 font-sans text-white select-none">
      {/* Official Visible YouTube Embedded Player (>= 200x200px, unobstructed, controls & branding preserved) */}
      <section
        aria-label="Official YouTube Embedded Player"
        className="p-3 sm:p-4 rounded-2xl bg-[#0d1424] border border-cyan-500/20 flex flex-col sm:flex-row items-center sm:items-stretch gap-3 sm:gap-4"
      >
        <div
          id="official-youtube-player-wrap"
          className={`w-full min-w-[200px] min-h-[200px] sm:w-[356px] h-[200px] rounded-xl overflow-hidden bg-black flex-shrink-0 border border-white/10 ${
            isLyricsFullscreen ? "invisible pointer-events-none" : ""
          }`}
        >
          <div id="official-youtube-player" className="w-full h-full min-w-[200px] min-h-[200px]" />
        </div>
        <div className="flex-1 min-w-0 w-full flex flex-col justify-between gap-2 text-left">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-cyan-300">
                <YouTubeIcon className="w-4 h-4 text-rose-500" />
                <span>Official YouTube Player</span>
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                activePlaybackEngine === "youtube"
                  ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/30"
                  : activePlaybackEngine === "audio"
                    ? "bg-amber-500/20 text-amber-200 border border-amber-400/30"
                    : "bg-rose-500/20 text-rose-200 border border-rose-400/30"
              }`}>
                {activePlaybackEngine === "youtube"
                  ? "Full-length: YouTube Embed"
                  : activePlaybackEngine === "audio"
                    ? `Preview only — ${duration && duration <= 35 ? `${Math.round(duration)}s` : "15/30 seconds"}`
                    : "Playback unavailable"}
              </span>
            </div>
            <p className="text-sm font-bold text-white truncate">
              {activeTrack?.title || "Select a track to play"}
            </p>
            <p className="text-xs text-slate-400 truncate">
              {activeTrack?.artist || "AuraBeat Player"}
            </p>
            {activePlaybackEngine === "youtube" && (
              <p className="md:hidden mt-1.5 text-[11px] leading-snug text-slate-400">
                Embedded YouTube pauses when the screen locks or you switch apps. Use <span className="text-cyan-300 font-semibold">Awake</span> to keep the screen on while listening.
              </p>
            )}
            {playbackStatusMessage && !(activePlaybackEngine === "youtube" && /quota/i.test(playbackStatusMessage)) && (
              <div className="mt-2 p-2 rounded-lg bg-amber-950/50 border border-amber-500/30 text-[11px] text-amber-100 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                <span>{playbackStatusMessage}</span>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <form onSubmit={handlePlayManualYouTubeUrl} className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
              <input
                type="text"
                value={manualYoutubeUrl}
                onChange={(e) => setManualYoutubeUrl(e.target.value)}
                placeholder="Paste YouTube video URL to play full song..."
                className="flex-1 min-w-[160px] px-3 py-1.5 rounded-full bg-[#070b14] border border-white/15 focus:border-cyan-400 text-[11px] text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!manualYoutubeUrl.trim()}
                className="px-3 py-1.5 rounded-full bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-extrabold text-[11px] flex-shrink-0 transition-all"
              >
                Play URL
              </button>
            </form>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={activeTrack?.youtubeUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(`${activeTrack?.title || ""} ${activeTrack?.artist || ""}`.trim())}`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white inline-flex items-center gap-1.5 transition-all"
              >
                <ExternalLink className="w-3 h-3 text-rose-400" />
                <span>Open full song on YouTube</span>
              </a>
              {activeTrack?.appleMusicUrl && (
                <a
                  href={activeTrack.appleMusicUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white inline-flex items-center gap-1.5 transition-all"
                >
                  <ExternalLink className="w-3 h-3 text-cyan-300" />
                  <span>Apple Music</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowPlaybackDiagnostics(v => !v)}
                className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-[11px] font-semibold text-slate-300 transition-all"
              >
                {showPlaybackDiagnostics ? "Hide Diagnostics" : "Playback Diagnostics"}
              </button>
            </div>
            {showPlaybackDiagnostics && (
              <div className="p-2.5 rounded-lg bg-[#070b14] border border-cyan-500/20 text-[10px] font-mono text-slate-300 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1">
                <div><span className="text-slate-500">Source:</span> {playbackDiagnostics.selectedSource}</div>
                <div><span className="text-slate-500">Cache:</span> {playbackDiagnostics.cacheStatus}</div>
                <div><span className="text-slate-500">Candidates:</span> {playbackDiagnostics.candidatesFound} ({playbackDiagnostics.verifiedCount} valid / {playbackDiagnostics.rejectedCount} rejected)</div>
                <div><span className="text-slate-500">Validation:</span> {playbackDiagnostics.validationResult}</div>
                <div><span className="text-slate-500">YT Error:</span> {playbackDiagnostics.ytErrorCode ?? "none"}</div>
                <div><span className="text-slate-500">Duration:</span> {playbackDiagnostics.actualDurationSeconds ? `${playbackDiagnostics.actualDurationSeconds}s` : "unknown"}</div>
                {playbackDiagnostics.fallbackReason && (
                  <div className="col-span-2 sm:col-span-3 text-amber-300 break-words">
                    <span className="text-slate-500">Fallback:</span> {playbackDiagnostics.fallbackReason}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <audio
        ref={audioRef}
        preload="auto"
        playsInline
        onLoadedMetadata={() => {
          if (!isCurrentAudioEvent()) return;
          if (audioRef.current?.duration && !isNaN(audioRef.current.duration)) {
            setDuration(audioRef.current.duration);
            updateDiagnostics({ actualDurationSeconds: Math.round(audioRef.current.duration) });
          }
        }}
        onDurationChange={() => {
          if (!isCurrentAudioEvent()) return;
          if (audioRef.current?.duration && !isNaN(audioRef.current.duration)) {
            setDuration(audioRef.current.duration);
            updateDiagnostics({ actualDurationSeconds: Math.round(audioRef.current.duration) });
          }
        }}
        onTimeUpdate={() => {
          if (!isCurrentAudioEvent()) return;
          if (!isDraggingScrubberRef.current && audioRef.current) {
            const t = audioRef.current.currentTime;
            if (typeof t === "number" && !isNaN(t) && Math.abs(t - lastReportedTimeRef.current) >= 0.04) {
              lastReportedTimeRef.current = t;
              setCurrentTime(t);
            }
            const d = audioRef.current.duration;
            if (d && !isNaN(d) && Math.abs(d - lastReportedDurationRef.current) >= 0.25) {
              lastReportedDurationRef.current = d;
              setDuration(d);
            }
          }
        }}
        onPlay={() => {
          if (!isCurrentAudioEvent()) return;
          setIsPlaying(true);
        }}
        onPause={() => {
          if (!isCurrentAudioEvent()) return;
          setIsPlaying(false);
        }}
        onEnded={() => {
          if (!isCurrentAudioEvent()) return;
          handleNextTrack();
        }}
        onError={() => {
          if (!isCurrentAudioEvent()) return;
          if (!audioRef.current?.getAttribute('src')) return;
          const failedTrack = currentTrackRef.current;
          setIsPlaying(false);
          setCurrentTime(0);
          const msg = `Audio preview could not be loaded for "${failedTrack?.title || "this track"}".`;
          setPlaybackStatusMessage(msg);
          if (showToastRef.current) showToastRef.current(msg);
        }}
      />

      {/* Upper Playlist Content (Visible when activeTab === "home") */}
      <div className={activeTab === "home" ? "space-y-6" : "hidden"}>
        {/* Honest Partial Import Notice if public Spotify playlist returned metadata without tracks */}
        {playlist?.partial && playlist?.notice && (
          <div className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-500/30 text-amber-100 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Limited Public Playlist Metadata</p>
              <p className="text-amber-200/90 leading-relaxed">{playlist.notice}</p>
            </div>
          </div>
        )}

        {/* Independent Music Player + Public Playlist Import Prompt */}
        {onOpenImportModal && (
          <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-[#0a192f] via-[#0c1324] to-[#08101c] border border-cyan-500/30 shadow-[0_0_30px_rgba(6,182,212,0.12)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#1ed760] to-cyan-400 text-slate-950 flex items-center justify-center shadow-lg flex-shrink-0">
                <SpotifyIcon className="w-6 h-6 fill-slate-950" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-white">No Spotify Premium Needed</h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Play music independently with AI mood mixes &amp; synced lyrics — or paste any public Spotify playlist link.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenImportModal}
              className="px-5 py-2.5 rounded-full bg-gradient-to-r from-[#1ed760] to-cyan-400 hover:brightness-110 text-slate-950 font-extrabold text-xs flex items-center gap-2 shadow-lg hover:scale-105 transition-all flex-shrink-0"
            >
              <SpotifyIcon className="w-4 h-4 fill-slate-950" />
              <span>Import Public Playlist</span>
            </button>
          </div>
        )}

        {/* Spotify Top Greeting & 6 Quick-Access Cards */}
      <div className="space-y-3">
        <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
          {getGreeting()}
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
          {SPOTIFY_QUICK_CARDS.map((card, idx) => (
            <div
              key={idx}
              onClick={() => {
                if (card.isLiked) {
                  setShowLikedOnly(true);
                } else if (onRefreshPlaylist) {
                  setShowLikedOnly(false);
                  onRefreshPlaylist(card.query);
                }
              }}
              className="group relative min-w-0 flex items-center bg-[#141b2d]/80 hover:bg-[#1c263f] rounded-xl overflow-hidden transition-all duration-200 cursor-pointer shadow-md hover:shadow-[0_0_20px_rgba(34,211,238,0.15)] border border-white/5 hover:border-cyan-400/35"
            >
              <div className={`w-11 h-11 sm:w-16 sm:h-16 bg-gradient-to-br ${card.color} flex items-center justify-center text-lg sm:text-2xl flex-shrink-0 font-bold shadow-inner`}>
                {card.emoji}
              </div>
              <div className="flex-1 px-2.5 sm:px-3 min-w-0">
                <p className="text-xs sm:text-sm font-bold text-white truncate group-hover:text-cyan-300 transition-colors">
                  {card.title}
                </p>
                <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                  {card.desc}
                </p>
              </div>
              <div className="hidden sm:block mr-3 opacity-0 group-hover:opacity-100 transition-all duration-200 transform translate-y-1 group-hover:translate-y-0 flex-shrink-0">
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 flex items-center justify-center shadow-lg hover:scale-105">
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Automatic Real-Time Synchronized Lyrics Theater */}
      {showLyrics && activeTrack && (
        <LyricsTheater
          track={activeTrack}
          lyricsState={lyricsState}
          currentTime={currentTime}
          duration={duration}
          isPlaying={isPlaying}
          playbackSource={activePlaybackEngine}
          syncOffset={lyricsSyncOffset}
          onSyncOffsetChange={setLyricsSyncOffset}
          onSelectVariant={handleSelectLyricVariant}
          activeVariantIndex={activeVariantIndex}
          onSeekToTime={handleSeekToTime}
          onTogglePlay={togglePlay}
          onPrevTrack={handlePrevTrack}
          onNextTrack={handleNextTrack}
          onToggleShuffle={handleShuffle}
          onToggleRepeat={() => setIsRepeat(r => !r)}
          isShuffle={isShuffle}
          isRepeat={isRepeat}
          volume={volume}
          isMuted={isMuted}
          onVolumeChange={handleVolumeChange}
          onToggleMute={toggleMute}
          isExpanded={lyricsExpanded}
          onToggleExpand={() => setLyricsExpanded(prev => !prev)}
          isFullscreen={isLyricsFullscreen}
          onToggleFullscreen={() => setIsLyricsFullscreen(prev => !prev)}
          onClose={() => setShowLyrics(false)}
          onReportIncorrectLyrics={handleReportIncorrectLyrics}
          onSelectLyricsLanguage={handleSelectLyricsLanguage}
          selectedLyricsLanguage={selectedLyricsLanguage}
          seekRevision={seekRevision}
        />
      )}

      {/* Playlist Header Banner (Glowing Cyan & Blue Accent) */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0e172a] via-[#0c1322] to-[#080c16] p-5 sm:p-8 border border-cyan-500/20 shadow-[0_0_40px_rgba(6,182,212,0.1)] flex flex-col md:flex-row items-center md:items-end gap-6 sm:gap-8">
        {/* Cover Art */}
        <div className="relative w-44 h-44 sm:w-56 sm:h-56 rounded-xl overflow-hidden shadow-[0_0_30px_rgba(34,211,238,0.2)] flex-shrink-0 bg-[#141b2d] border border-cyan-400/25 group">
          <img 
            src={playlist?.artworkUrl || activeTrack?.artworkUrl || (activeTrack?.youtubeVideoId ? `https://i.ytimg.com/vi/${activeTrack.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80`)} 
            alt={vibeTitle}
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = `https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80`;
            }}
          />
          <div className="absolute top-3 left-3 px-2.5 py-0.5 bg-black/70 backdrop-blur-md rounded-full text-[10px] font-bold text-cyan-200 border border-cyan-400/30 flex items-center gap-1">
            <span>{emoji}</span>
            <span>{playlist?.isSpotify ? "SPOTIFY" : "AI MOOD MIX"}</span>
          </div>
        </div>

        {/* Playlist Metadata */}
        <div className="flex-1 w-full space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-widest text-cyan-300/80">
              {playlist?.isSpotify ? "SPOTIFY PLAYLIST" : detectedMood ? `AI DETECTED MOOD • ${detectedMood}` : "AI CURATED PLAYLIST"}
            </span>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
              Live Synced Lyrics Ready
            </span>
          </div>

          <h1 className="text-2xl sm:text-4xl md:text-5xl font-black text-white tracking-tight leading-tight line-clamp-2">
            {vibeTitle}
          </h1>

          <p className="text-xs sm:text-sm text-slate-300 line-clamp-2 max-w-2xl font-medium">
            {vibeDescription}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-300 pt-1">
            <span className="font-bold text-white flex items-center gap-1.5">
              <SpotifyIcon className="w-4 h-4 text-[#1ed760]" />
              {playlist?.owner || "AuraBeat Player"}
            </span>
            <span>•</span>
            <span className="font-semibold text-cyan-200">
              {playlist?.isSpotify ? (
                playlist?.sourceTrackCount && playlist.sourceTrackCount > tracks.length
                  ? `${tracks.length} imported of ${playlist.sourceTrackCount} total`
                  : `${tracks.length} imported`
              ) : (
                `${tracks.length} songs`
              )}
              {(selectedCategory !== "all" || showLikedOnly || filterQuery.trim()) && (
                <span className="text-slate-300 font-normal"> • {displayedList.length} shown</span>
              )}
              {playlist?.duplicateCount > 0 && (
                <span className="text-slate-400 font-normal"> ({playlist.duplicateCount} dup)</span>
              )}
            </span>
            <span>•</span>
            <span className="text-[#1ed760] font-semibold">{energy || "High Bitrate Audio"}</span>
            {spotifyUrl && (
              <a
                href={spotifyUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white transition-all"
              >
                <ExternalLink className="w-3 h-3 text-[#1ed760]" />
                <span>Open in Spotify</span>
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Action Bar: Play, Shuffle, Like, Lyrics Toggle, Tools */}
      <div className="flex flex-wrap items-center justify-between gap-4 py-2 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-3 sm:gap-5">
          {/* Play/Pause Button */}
          <button
            onClick={togglePlay}
            className="w-14 h-14 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 text-slate-950 flex items-center justify-center shadow-[0_0_28px_rgba(34,211,238,0.5)] hover:scale-105 active:scale-95 transition-all"
            title={isPlaying ? "Pause Playlist" : "Play Playlist"}
          >
            {isPlaying ? (
              <Pause className="w-6 h-6 fill-current" />
            ) : (
              <Play className="w-6 h-6 fill-current ml-0.5" />
            )}
          </button>

          {/* Shuffle Toggle */}
          <button
            onClick={handleShuffle}
            className={`p-2 transition-colors ${isShuffle ? "text-cyan-300" : "text-slate-400 hover:text-cyan-300"}`}
            title="Shuffle Playlist"
          >
            <Shuffle className="w-6 h-6" />
          </button>

          {/* Like Current Track */}
          <button
            onClick={() => toggleLike(activeTrack)}
            className={`p-2 transition-colors ${isCurrentLiked ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
            title={isCurrentLiked ? "Remove from Liked Songs" : "Save to Liked Songs"}
          >
            <Heart className={`w-6 h-6 ${isCurrentLiked ? "fill-cyan-400 text-cyan-400" : ""}`} />
          </button>

          {/* Add Track to Playlist */}
          <button
            onClick={() => setTrackForPlaylistModal(activeTrack)}
            className="p-2 text-slate-400 hover:text-white transition-colors"
            title="Add Track to Custom Playlist"
          >
            <Plus className="w-6 h-6" />
          </button>

          {/* Toggle Live Lyrics Theater */}
          <button
            onClick={() => {
              if (!showLyrics) {
                setShowLyrics(true);
                setLyricsExpanded(true);
              } else {
                setIsLyricsFullscreen(true);
              }
            }}
            className={`px-3.5 py-2 rounded-full text-xs font-extrabold flex items-center gap-1.5 border transition-all ${
              showLyrics
                ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/40 shadow-[0_0_15px_rgba(34,211,238,0.2)]"
                : "bg-white/5 text-slate-300 border-white/10 hover:border-cyan-400/30"
            }`}
            title="Open Fullscreen Synchronized Lyrics"
          >
            <Mic2 className="w-4 h-4 text-cyan-300" />
            <span>Live Lyrics</span>
          </button>

          {/* Fresh Mix / Refresh */}
          <button
            onClick={handleRefreshAll}
            disabled={isRefreshing}
            className="p-2 text-slate-400 hover:text-cyan-300 transition-colors disabled:opacity-50"
            title="Fresh Mix Shuffle"
          >
            <RotateCw className={`w-5 h-5 ${isRefreshing ? "animate-spin" : ""}`} />
          </button>

          {/* Mobile Screen Wake Lock status toggle */}
          <button
            onClick={toggleWakeLock}
            className={`p-2 rounded-lg flex items-center gap-1.5 text-xs font-bold transition-all border ${
              wakeLockActive
                ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/40"
                : "text-slate-400 hover:text-white border-transparent hover:border-white/10"
            }`}
            title="Keep screen awake while listening"
          >
            <Smartphone className={`w-5 h-5 ${wakeLockActive ? "animate-pulse" : ""}`} />
            <span className="hidden lg:inline">{wakeLockActive ? "Screen Awake ON" : "Awake"}</span>
          </button>
        </div>

        {/* Right Tools: EQ, Visualizer, Cinema, Ambience */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowVisualizer(true)}
            className="px-3 py-1.5 bg-[#161e2e] hover:bg-[#1e2942] text-slate-300 hover:text-white rounded-full text-xs font-bold transition-all flex items-center gap-1.5 border border-white/10"
            title="3D Spectrum Beats Visualizer"
          >
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Visualizer</span>
          </button>

          <button
            onClick={() => setShowEqModal(true)}
            className="px-3 py-1.5 bg-[#161e2e] hover:bg-[#1e2942] text-slate-300 hover:text-white rounded-full text-xs font-bold transition-all flex items-center gap-1.5 border border-white/10"
            title="Pro 10-Band Equalizer"
          >
            <Sliders className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">EQ</span>
          </button>

          <button
            onClick={() => setIsCinemaMode(true)}
            className="px-3 py-1.5 bg-[#161e2e] hover:bg-[#1e2942] text-slate-300 hover:text-white rounded-full text-xs font-bold transition-all flex items-center gap-1.5 border border-white/10"
            title="Fullscreen Artwork Mode"
          >
            <Maximize2 className="w-3.5 h-3.5 text-cyan-300" />
            <span className="hidden sm:inline">Cinema</span>
          </button>

          <button
            onClick={() => setShowAmbientModal(true)}
            className="px-3 py-1.5 bg-[#161e2e] hover:bg-[#1e2942] text-slate-300 hover:text-white rounded-full text-xs font-bold transition-all flex items-center gap-1.5 border border-white/10"
          >
            <CloudRain className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Ambience</span>
          </button>
        </div>
      </div>

      {/* Playlist Search Bar & Category Filter Chips */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
        {/* Category Chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={!showLikedOnly && selectedCategory === cat.id}
              onClick={() => {
                setShowLikedOnly(false);
                setSelectedCategory(cat.id);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all border ${
                !showLikedOnly && selectedCategory === cat.id
                  ? "bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 border-transparent shadow-[0_0_14px_rgba(34,211,238,0.3)]"
                  : "bg-[#161e2e] text-slate-300 border-white/5 hover:text-white hover:bg-[#1e2942]"
              }`}
            >
              {cat.label}
            </button>
          ))}
          {/* Favorites only filter (with fixed id for sidebar/library link) */}
          <button
            id="spotify-liked-filter-btn"
            type="button"
            aria-pressed={showLikedOnly}
            onClick={() => {
              setShowLikedOnly((prev) => {
                const next = !prev;
                if (next) setSelectedCategory("all");
                return next;
              });
            }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all border ${
              showLikedOnly
                ? "bg-cyan-400 text-slate-950 border-cyan-300 shadow"
                : "bg-[#161e2e] text-slate-300 border-white/5 hover:text-white"
            }`}
          >
            ❤️ Liked ({likedSongs.length})
          </button>
        </div>

        {/* Filter Input */}
        <div className="relative w-full sm:w-64 flex-shrink-0">
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Search in playlist..."
            className="w-full pl-9 pr-4 py-1.5 bg-[#161e2e] hover:bg-[#1e2942] focus:bg-[#1e2942] border border-white/10 focus:border-cyan-400/50 rounded-full text-xs text-white placeholder-slate-400 focus:outline-none transition-all"
          />
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
          {filterQuery && (
            <button
              onClick={() => setFilterQuery("")}
              className="absolute right-3 top-2 text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Authentic Song Table */}
      <div className="w-full">
        {/* Table Header */}
        <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-400 border-b border-white/10">
          <div className="w-5 sm:w-7 text-center flex-shrink-0">#</div>
          <div className="flex-1 min-w-0">Title</div>
          <div className="hidden lg:block w-[24%] flex-shrink-0">Album / Vibe</div>
          <div className="w-10 sm:w-12 text-right flex-shrink-0">Time</div>
          <div className="w-[60px] sm:w-[92px] text-right flex-shrink-0">Action</div>
        </div>

        {/* Table Rows */}
        {displayedList.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-400 space-y-4">
            <p>
              {showLikedOnly 
                ? "No liked songs yet! Click the ❤️ heart icon on any track to save it here."
                : filterQuery
                  ? `No songs found matching "${filterQuery}" in this playlist.`
                  : "No tracks available in this playlist."}
            </p>
            {filterQuery && onRefreshPlaylist && (
              <button
                onClick={() => onRefreshPlaylist(filterQuery)}
                className="px-6 py-2.5 bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 font-extrabold text-xs rounded-full shadow-xl hover:scale-105 active:scale-95 transition-all inline-flex items-center gap-2"
              >
                <Search className="w-4 h-4" />
                <span>Search worldwide catalog for "{filterQuery}" 🌐</span>
              </button>
            )}
          </div>
        ) : (
          <div 
            onScroll={(e) => {
              const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
              if (
                scrollTop + clientHeight >= scrollHeight - 350 && 
                !autoLoadingMore && 
                hasMoreTracks &&
                !pauseAutoLoadMore &&
                !moreTracksError &&
                Date.now() >= moreTracksCooldownUntilRef.current &&
                !showLikedOnly && 
                !filterQuery &&
                !playlist?.isSpotify && 
                !playlist?.id?.startsWith('spotify_') && 
                genre !== "Official Spotify Hits" &&
                genre !== "Spotify Playlist"
              ) {
                loadMoreSongs(false);
              }
            }}
            className="space-y-0.5 max-h-[680px] overflow-y-auto scrollbar-thin pt-1 pb-36 md:pb-6 scroll-mb-36 md:scroll-mb-6"
          >
            {displayedList.map((track, idx) => {
              const titleLower = (track.title || "").toLowerCase();
              const isThisSelected = Boolean(activeTrack && activeTrack.title.toLowerCase() === titleLower);
              const isLiked = likedTitleSet.has(titleLower);

              return (
                <TrackRow
                  key={`${track.id || track.title}-${idx}`}
                  track={track}
                  idx={idx}
                  isThisSelected={isThisSelected}
                  isRowPlaying={isThisSelected && isPlaying}
                  isLiked={isLiked}
                  vibeTitle={vibeTitle}
                  onPlay={stableOnPlay}
                  onAddToQueue={stableOnAddToQueue}
                  onAddToPlaylist={handleOpenPlaylistModal}
                  onToggleLike={stableOnToggleLike}
                />
              );
            })}

            {!showLikedOnly && !filterQuery && !playlist?.isSpotify && !playlist?.id?.startsWith('spotify_') && genre !== "Official Spotify Hits" && genre !== "Spotify Playlist" && (
              <>
                {autoLoadingMore ? (
                  <div className="py-4 text-center text-xs text-cyan-300 font-bold flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading more tracks...</span>
                  </div>
                ) : moreTracksError ? (
                  <div className="py-4 text-center text-xs text-amber-300 flex flex-col items-center gap-2">
                    <span>{moreTracksError}</span>
                    <button
                      type="button"
                      onClick={() => loadMoreSongs(true)}
                      className="min-h-[44px] px-5 py-2.5 inline-flex items-center justify-center rounded-full bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-xs text-cyan-200 font-semibold transition-colors cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                ) : hasMoreTracks ? (
                  <div className="py-3 text-center">
                    <button
                      type="button"
                      onClick={() => loadMoreSongs(true)}
                      className="min-h-[44px] px-5 py-2.5 inline-flex items-center justify-center rounded-full bg-white/5 hover:bg-cyan-500/20 border border-cyan-500/30 text-xs text-cyan-200 font-semibold transition-colors cursor-pointer"
                    >
                      Load more tracks
                    </button>
                  </div>
                ) : tracks.length > 0 ? (
                  <div className="py-3 text-center text-[11px] text-slate-400">
                    Showing all {tracks.length} discovered tracks from available free catalogs.
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>
      </div>

      {/* =========================================================================
          FIXED BOTTOM PLAYER BAR (DESKTOP) — Cyan/Blue Glowing Theme
          ========================================================================= */}
      {activeTrack && (
        <div className="hidden md:flex fixed bottom-0 left-0 right-0 h-20 bg-[#0b101d]/95 backdrop-blur-md border-t border-cyan-500/20 z-50 px-4 items-center justify-between shadow-[0_-8px_30px_rgba(0,0,0,0.6)]">
          {/* Left Column: Artwork + Title + Artist + Like + Add */}
          <div className="flex items-center gap-3 w-1/4 min-w-[210px]">
            <img 
              onClick={() => {
                setShowLyrics(true);
                setIsLyricsFullscreen(true);
              }}
              src={activeTrack.artworkUrl || (activeTrack.youtubeVideoId ? `https://i.ytimg.com/vi/${activeTrack.youtubeVideoId}/hqdefault.jpg` : "")} 
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='%2306b6d4'/><stop offset='100%' stop-color='%231d4ed8'/></linearGradient></defs><rect width='100' height='100' rx='14' fill='url(%23g)'/><text x='50' y='62' text-anchor='middle' font-size='44' fill='white'>♪</text></svg>";
              }}
              alt={activeTrack.title}
              className="w-14 h-14 rounded-lg object-cover shadow-[0_0_16px_rgba(34,211,238,0.2)] bg-[#141b2d] border border-white/10 cursor-pointer hover:scale-105 transition-transform"
              title="Open Glowing Lyrics Stage"
            />
            <div className="min-w-0 flex-1">
              <p
                onClick={() => {
                  setShowLyrics(true);
                  setIsLyricsFullscreen(true);
                }}
                className="text-sm font-bold text-white truncate hover:text-cyan-300 cursor-pointer transition-colors"
              >
                {activeTrack.title}
              </p>
              <p className="text-xs text-slate-400 truncate">
                {activeTrack.artist}
              </p>
            </div>
            <button
              onClick={() => toggleLike(activeTrack)}
              className={`p-1.5 transition-colors ${isCurrentLiked ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
              title="Save to Liked Songs"
            >
              <Heart className={`w-4 h-4 ${isCurrentLiked ? "fill-cyan-400 text-cyan-400" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="Add current song to playlist"
              onClick={() => setTrackForPlaylistModal(activeTrack)}
              className="p-1.5 text-slate-400 hover:text-white transition-colors"
              title="Add to Playlist"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Center Column: Player Controls + Scrubber Bar */}
          <div className="flex flex-col items-center justify-center w-2/4 max-w-xl gap-1">
            <div className="flex items-center gap-4">
              <button
                type="button"
                aria-label="Toggle shuffle"
                aria-pressed={isShuffle}
                onClick={handleShuffle}
                className={`p-1.5 transition-colors ${isShuffle ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
                title="Shuffle"
              >
                <Shuffle className="w-4 h-4" />
              </button>

              <button
                type="button"
                aria-label="Previous track"
                onClick={handlePrevTrack}
                className="p-1.5 text-slate-300 hover:text-white transition-colors"
                title="Previous"
              >
                <SkipBack className="w-5 h-5 fill-current" />
              </button>

              <button
                type="button"
                aria-label={isPlaying ? "Pause playback" : "Start playback"}
                onClick={togglePlay}
                className="w-9 h-9 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 flex items-center justify-center hover:scale-105 active:scale-95 transition-transform shadow-[0_0_20px_rgba(34,211,238,0.45)]"
                title={isPlaying ? "Pause" : "Play"}
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                aria-label="Next track"
                onClick={handleNextTrack}
                className="p-1.5 text-slate-300 hover:text-white transition-colors"
                title="Next"
              >
                <SkipForward className="w-5 h-5 fill-current" />
              </button>

              <button
                type="button"
                aria-label="Toggle repeat"
                aria-pressed={isRepeat}
                onClick={() => setIsRepeat(!isRepeat)}
                className={`p-1.5 transition-colors ${isRepeat ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
                title="Repeat"
              >
                <Repeat className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2.5 w-full text-[11px] font-mono text-slate-400">
              <span className="w-10 text-right text-cyan-200">{formatTime(currentTime)}</span>
              <input
                type="range"
                aria-label="Seek playback position"
                min="0"
                max={duration && duration > 0 ? duration : 0}
                step="0.5"
                value={duration && duration > 0 ? Math.min(currentTime, duration) : 0}
                disabled={!duration || duration <= 0}
                onMouseDown={() => { isDraggingScrubberRef.current = true; }}
                onTouchStart={() => { isDraggingScrubberRef.current = true; }}
                onMouseUp={() => { isDraggingScrubberRef.current = false; }}
                onTouchEnd={() => { isDraggingScrubberRef.current = false; }}
                onChange={handleSeek}
                className="w-full h-1.5 bg-white/15 hover:bg-cyan-400/40 accent-cyan-400 rounded-full appearance-none cursor-pointer transition-colors"
              />
              <span className="w-10">{duration && duration > 0 ? formatTime(duration) : "—"}</span>
            </div>
          </div>

          {/* Right Column: Live Lyrics, Queue, Speed, WakeLock, Volume */}
          <div className="flex items-center justify-end gap-2.5 w-1/4 min-w-[210px]">
            <button
              type="button"
              aria-label="Open synchronized lyrics"
              onClick={() => {
                if (!showLyrics) {
                  setShowLyrics(true);
                  setLyricsExpanded(true);
                } else {
                  setIsLyricsFullscreen(prev => !prev);
                }
              }}
              className={`px-2 py-1 rounded-lg flex items-center gap-1 text-xs font-bold transition-colors ${
                showLyrics ? "bg-cyan-500/20 text-cyan-300 border border-cyan-400/30" : "text-slate-400 hover:text-white"
              }`}
              title="Real-Time Synchronized Lyrics (F)"
            >
              <Mic2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Lyrics</span>
            </button>

            <button
              type="button"
              aria-label="Open playback queue"
              onClick={() => setShowQueueModal(true)}
              className="p-1.5 text-slate-400 hover:text-white transition-colors"
              title="Queue"
            >
              <ListMusic className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label={`Change playback speed, currently ${playbackSpeed}x`}
              onClick={handleSpeedCycle}
              className="px-2 py-0.5 rounded text-[11px] font-bold text-slate-300 hover:text-white bg-white/10 transition-colors"
              title="Playback Speed"
            >
              {playbackSpeed}x
            </button>

            <button
              type="button"
              aria-label="Toggle keep screen awake"
              aria-pressed={wakeLockActive}
              onClick={toggleWakeLock}
              className={`p-1.5 rounded transition-colors ${wakeLockActive ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
              title="Keep Screen Awake (Continuous Play)"
            >
              <Smartphone className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={isMuted || volume === 0 ? "Unmute audio" : "Mute audio"}
                onClick={toggleMute}
                className="text-slate-300 hover:text-white"
              >
                {isMuted || volume === 0 ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                aria-label="Volume"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                className="w-20 h-1 bg-white/20 accent-cyan-400 rounded-full cursor-pointer"
              />
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MOBILE MINI-PLAYER BAR (Sits directly above bottom nav bar)
          ========================================================================= */}
      {activeTrack && (
        <div 
          onClick={() => setShowMobileNowPlaying(true)}
          className="md:hidden fixed bottom-16 left-2 right-2 h-14 bg-[#10182b]/95 backdrop-blur-sm border border-cyan-500/25 rounded-xl z-40 px-3 flex items-center justify-between shadow-2xl cursor-pointer"
        >
          <div className="absolute top-0 left-0 right-0 h-0.5 bg-white/10 rounded-t-xl overflow-hidden">
            <div 
              className="h-full bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 transition-[width] duration-150 ease-linear"
              style={{ width: `${duration && duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%` }} 
            />
          </div>

          <div className="flex items-center gap-3 min-w-0 flex-1">
            <img 
              src={activeTrack.artworkUrl || (activeTrack.youtubeVideoId ? `https://i.ytimg.com/vi/${activeTrack.youtubeVideoId}/hqdefault.jpg` : "")} 
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='%2306b6d4'/><stop offset='100%' stop-color='%231d4ed8'/></linearGradient></defs><rect width='100' height='100' rx='14' fill='url(%23g)'/><text x='50' y='62' text-anchor='middle' font-size='44' fill='white'>♪</text></svg>";
              }}
              alt={activeTrack.title}
              className="w-10 h-10 rounded-lg object-cover flex-shrink-0 bg-[#181818]"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white truncate">{activeTrack.title}</p>
              <p className="text-[11px] text-cyan-200/70 truncate">
                {activeTrack.artist}
                {activePlaybackEngine === "audio" && (
                  <span className="text-amber-300 font-semibold"> • Preview only ({duration && duration <= 35 ? `${Math.round(duration)}s` : "15/30s"})</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0" onClick={e => e.stopPropagation()}>
            <button
              onClick={() => {
                setShowLyrics(true);
                setIsLyricsFullscreen(true);
              }}
              className="p-2 text-cyan-300"
              title="Fullscreen Synced Lyrics"
            >
              <Mic2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => toggleLike(activeTrack)}
              className={`p-2 ${isCurrentLiked ? "text-cyan-300" : "text-slate-400"}`}
            >
              <Heart className={`w-5 h-5 ${isCurrentLiked ? "fill-cyan-400 text-cyan-400" : ""}`} />
            </button>
            <button
              onClick={togglePlay}
              className="p-2 text-white hover:scale-105"
            >
              {isPlaying ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current" />}
            </button>
          </div>
        </div>
      )}

      {/* =========================================================================
          MOBILE FULL-SCREEN NOW-PLAYING DRAWER / VIEW
          ========================================================================= */}
      {showMobileNowPlaying && activeTrack && (
        <div className="md:hidden fixed inset-0 z-50 bg-gradient-to-b from-[#101c33] via-[#090e1a] to-[#050811] p-6 flex flex-col justify-between overflow-y-auto animate-in slide-in-from-bottom duration-300">
          <div className="flex items-center justify-between pb-4">
            <button 
              onClick={() => setShowMobileNowPlaying(false)}
              className="p-2 text-white hover:bg-white/10 rounded-full"
            >
              <ChevronDown className="w-6 h-6" />
            </button>

            <div className="text-center">
              <p className="text-[10px] font-bold uppercase tracking-widest text-cyan-300/80">PLAYING NOW</p>
              <p className="text-xs font-bold text-white truncate max-w-[200px]">{vibeTitle}</p>
            </div>

            <button 
              onClick={() => setTrackForPlaylistModal(activeTrack)}
              className="p-2 text-white hover:bg-white/10 rounded-full"
            >
              <Plus className="w-6 h-6" />
            </button>
          </div>

          <div className="my-auto py-4 flex flex-col items-center">
            <div className="w-72 h-72 sm:w-80 sm:h-80 rounded-2xl overflow-hidden shadow-[0_0_40px_rgba(34,211,238,0.22)] bg-[#141b2d] border border-cyan-400/25">
              <img 
                src={activeTrack.artworkUrl || (activeTrack.youtubeVideoId ? `https://i.ytimg.com/vi/${activeTrack.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600`)} 
                alt={activeTrack.title}
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0 flex-1 pr-3">
                <h3 className="text-xl font-bold text-white truncate">{activeTrack.title}</h3>
                <p className="text-sm text-cyan-200/75 truncate">{activeTrack.artist}</p>
                <p className="text-[11px] mt-1 font-semibold">
                  {activePlaybackEngine === "youtube" ? (
                    <span className="text-emerald-300">Full-length YouTube playback</span>
                  ) : activePlaybackEngine === "audio" ? (
                    <span className="text-amber-300">Preview only — {duration && duration <= 35 ? `${Math.round(duration)}s` : "15/30 seconds"} (iTunes)</span>
                  ) : (
                    <span className="text-rose-300">Playback unavailable — open full song on YouTube</span>
                  )}
                </p>
              </div>
              <button
                onClick={() => toggleLike(activeTrack)}
                className={`p-2 ${isCurrentLiked ? "text-cyan-300" : "text-slate-400"}`}
              >
                <Heart className={`w-7 h-7 ${isCurrentLiked ? "fill-cyan-400 text-cyan-400" : ""}`} />
              </button>
            </div>

            <div className="space-y-1">
              <input 
                type="range"
                min="0"
                max={duration && duration > 0 ? duration : 0}
                step="0.5"
                value={duration && duration > 0 ? Math.min(currentTime, duration) : 0}
                disabled={!duration || duration <= 0}
                onChange={handleSeek}
                className="w-full h-1.5 bg-white/20 accent-cyan-400 rounded-full cursor-pointer"
              />
              <div className="flex justify-between text-[11px] font-mono text-slate-400">
                <span>{formatTime(currentTime)}</span>
                <span>{duration && duration > 0 ? formatTime(duration) : "—"}</span>
              </div>
            </div>

            <div className="flex items-center justify-between px-2 pt-2">
              <button onClick={handleShuffle} className={`p-2 ${isShuffle ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}>
                <Shuffle className="w-6 h-6" />
              </button>

              <button onClick={handlePrevTrack} className="p-2 text-white">
                <SkipBack className="w-8 h-8 fill-current" />
              </button>

              <button 
                onClick={togglePlay}
                className="w-16 h-16 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 flex items-center justify-center shadow-[0_0_24px_rgba(34,211,238,0.5)] active:scale-95"
              >
                {isPlaying ? <Pause className="w-8 h-8 fill-current" /> : <Play className="w-8 h-8 fill-current ml-1" />}
              </button>

              <button onClick={handleNextTrack} className="p-2 text-white">
                <SkipForward className="w-8 h-8 fill-current" />
              </button>

              <button 
                onClick={() => setIsRepeat(!isRepeat)} 
                className={`p-2 ${isRepeat ? "text-cyan-300" : "text-slate-400"}`}
              >
                <Repeat className="w-6 h-6" />
              </button>
            </div>

            <div className="flex items-center justify-around pt-4 border-t border-white/10 text-xs">
              <button 
                onClick={() => {
                  setShowMobileNowPlaying(false);
                  setShowLyrics(true);
                  setIsLyricsFullscreen(true);
                }}
                className="flex flex-col items-center gap-1 text-cyan-300 font-bold"
              >
                <Mic2 className="w-5 h-5 text-cyan-300" />
                <span>Synced Lyrics</span>
              </button>

              <button 
                onClick={toggleWakeLock}
                className={`flex flex-col items-center gap-1 ${wakeLockActive ? "text-[#1ed760]" : "text-[#b3b3b3]"}`}
              >
                <Smartphone className="w-5 h-5" />
                <span>{wakeLockActive ? "Awake: ON" : "Awake: OFF"}</span>
              </button>

              <button 
                onClick={handleSpeedCycle}
                className="flex flex-col items-center gap-1 text-[#b3b3b3]"
              >
                <Gauge className="w-5 h-5" />
                <span>{playbackSpeed}x</span>
              </button>

              <button 
                onClick={() => {
                  setShowMobileNowPlaying(false);
                  setShowQueueModal(true);
                }}
                className="flex flex-col items-center gap-1 text-[#b3b3b3]"
              >
                <ListMusic className="w-5 h-5" />
                <span>Queue</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          "ADD TO PLAYLIST" MODAL
          ========================================================================= */}
      {trackForPlaylistModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#181818] border border-[#282828] rounded-2xl p-6 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#282828]">
              <div>
                <h3 className="text-base font-bold text-white">Add to Playlist</h3>
                <p className="text-xs text-[#b3b3b3] truncate max-w-[220px]">{trackForPlaylistModal.title}</p>
              </div>
              <button 
                onClick={() => setTrackForPlaylistModal(null)}
                className="p-1.5 text-[#b3b3b3] hover:text-white bg-[#282828] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Create new playlist button */}
            <button
              onClick={() => {
                setTrackForPlaylistModal(null);
                if (onCreatePlaylist) onCreatePlaylist();
              }}
              className="w-full py-2.5 px-3 bg-[#242424] hover:bg-[#2e2e2e] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 border border-white/10 transition-colors"
            >
              <FolderPlus className="w-4 h-4 text-[#1ed760]" />
              <span>+ Create New Playlist</span>
            </button>

            {/* Existing User Playlists */}
            <div className="space-y-1.5 max-h-60 overflow-y-auto scrollbar-thin">
              {userPlaylists.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#b3b3b3]">
                  No custom playlists created yet. Click "+ Create New Playlist" to start your library!
                </div>
              ) : (
                userPlaylists.map((pl) => (
                  <button
                    key={pl.id}
                    onClick={() => {
                      if (onAddTrackToPlaylist) {
                        onAddTrackToPlaylist(pl.id, trackForPlaylistModal);
                        showToast(`Added to "${pl.title}"! 🎵`);
                      }
                      setTrackForPlaylistModal(null);
                    }}
                    className="w-full p-2.5 text-left rounded-xl bg-[#121212] hover:bg-[#242424] text-white flex items-center justify-between gap-3 border border-transparent hover:border-white/10 transition-all"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-lg">{pl.emoji || "🎵"}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{pl.title}</p>
                        <p className="text-[10px] text-[#b3b3b3]">{pl.tracks?.length || 0} songs</p>
                      </div>
                    </div>
                    <Plus className="w-4 h-4 text-[#1ed760] flex-shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Up Next Queue Modal */}
      {showQueueModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#181818] border border-[#282828] rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[#282828]">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <ListMusic className="w-5 h-5 text-[#1ed760]" />
                <span>Up Next Queue ({queue.length})</span>
              </h3>
              <div className="flex items-center gap-2">
                {queue.length > 0 && (
                  <button
                    onClick={clearQueue}
                    className="px-2.5 py-1 text-[#b3b3b3] hover:text-rose-400 hover:bg-[#282828] rounded-xl text-xs flex items-center gap-1 font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                )}
                <button onClick={() => setShowQueueModal(false)} className="text-[#b3b3b3] hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {queue.length === 0 ? (
              <div className="py-12 text-center text-[#b3b3b3] text-xs">
                Your queue is empty! Click the <b>+</b> button on any track to queue it.
              </div>
            ) : (
              <div className="space-y-2 overflow-y-auto pr-1 flex-1 scrollbar-thin">
                {queue.map((track, qIdx) => (
                  <div
                    key={qIdx}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#121212] border border-[#282828]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="text-xs font-mono font-bold text-[#1ed760] w-5">#{qIdx + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white truncate">{track.title}</div>
                        <div className="text-[11px] text-[#b3b3b3] truncate">{track.artist}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        onClick={() => playQueueTrack(qIdx)}
                        className="px-2.5 py-1 bg-[#1ed760] text-black rounded-lg text-xs font-bold"
                      >
                        Play
                      </button>
                      <button
                        onClick={() => removeFromQueue(qIdx)}
                        className="p-1.5 text-[#b3b3b3] hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Ambient Soundscapes Mixer Modal */}
      {showAmbientModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#181818] border border-[#282828] rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#282828]">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <CloudRain className="w-5 h-5 text-cyan-400" />
                <span>Ambient Sound Mixer</span>
              </h3>
              <button onClick={() => setShowAmbientModal(false)} className="text-[#b3b3b3] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              {[
                { key: 'rain', label: 'Rain', color: 'text-cyan-400', icon: CloudRain },
                { key: 'waves', label: 'Ocean Waves', color: 'text-blue-400', icon: Waves },
                { key: 'fire', label: 'Campfire', color: 'text-amber-400', icon: Flame },
                { key: 'coffee', label: 'Cafe Chatter', color: 'text-orange-400', icon: Coffee }
              ].map(({ key, label, color, icon: IconComponent }) => (
                <div key={key} className="flex items-center justify-between gap-3 bg-[#121212] p-3 rounded-xl border border-[#282828]">
                  <div className={`flex items-center gap-2 text-xs font-semibold ${color} w-28`}>
                    <IconComponent className="w-4 h-4" />
                    <span>{label}</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={ambientVolumes[key]}
                    onChange={(e) => handleAmbientChange(key, parseFloat(e.target.value))}
                    className="flex-1 accent-[#1ed760] cursor-pointer"
                  />
                </div>
              ))}
            </div>
            <button
              onClick={() => {
                setAmbientVolumes({ rain: 0, waves: 0, fire: 0, coffee: 0 });
                ambientSynth.stopAll();
              }}
              className="w-full py-2.5 bg-[#282828] hover:bg-[#333333] text-[#b3b3b3] rounded-xl text-xs font-bold transition-all"
            >
              Turn Off All Ambience
            </button>
          </div>
        </div>
      )}

      {/* 3D Visualizer Modal */}
      <BeatsVisualizerModal
        isOpen={showVisualizer}
        onClose={() => setShowVisualizer(false)}
        isPlaying={isPlaying}
        track={activeTrack}
        colorTheme={colorTheme}
      />

      {/* Graphic Equalizer Modal */}
      <EqualizerModal
        isOpen={showEqModal}
        onClose={() => setShowEqModal(false)}
        eqGains={eqGains}
        onGainChange={handleGainChange}
        onSelectPreset={handleSelectPreset}
        currentPreset={selectedEqPreset}
      />

      {/* Fullscreen Cinema Mode */}
      {isCinemaMode && activeTrack && (
        <div className="fixed inset-0 z-50 bg-[#121212]/98 backdrop-blur-2xl flex flex-col items-center justify-between p-6 sm:p-12 text-white animate-in fade-in duration-300">
          <div className="w-full flex items-center justify-between">
            <span className="text-sm font-bold text-[#1ed760]">AuraBeat Spotify Cinema Mode</span>
            <button
              onClick={() => setIsCinemaMode(false)}
              className="p-2.5 bg-[#282828] text-white rounded-xl border border-white/10 flex items-center gap-1.5 text-xs font-bold"
            >
              <Minimize2 className="w-4 h-4" />
              <span>Exit (Esc / F)</span>
            </button>
          </div>

          <div className="relative flex flex-col items-center my-auto space-y-6 text-center">
            <div className={`w-72 h-72 sm:w-96 sm:h-96 rounded-full overflow-hidden shadow-2xl border-4 border-[#282828] transition-transform duration-700 ${isPlaying ? "scale-105 ring-4 ring-[#1ed760]/50" : ""}`}>
              <img 
                src={activeTrack.artworkUrl || (activeTrack.youtubeVideoId ? `https://i.ytimg.com/vi/${activeTrack.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600`)} 
                alt={activeTrack.title}
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <h2 className="text-2xl sm:text-4xl font-black text-white">{activeTrack.title}</h2>
              <p className="text-base text-[#b3b3b3] mt-1">{activeTrack.artist}</p>
            </div>
          </div>

          <div className="w-full max-w-2xl space-y-4">
            <input 
              type="range"
              min="0"
              max={duration && duration > 0 ? duration : 0}
              step="0.5"
              value={duration && duration > 0 ? Math.min(currentTime, duration) : 0}
              disabled={!duration || duration <= 0}
              onChange={handleSeek}
              className="w-full h-2 bg-[#282828] accent-[#1ed760] rounded-full cursor-pointer"
            />
            <div className="flex items-center justify-center gap-6">
              <button onClick={handlePrevTrack} className="p-3 bg-[#282828] text-white rounded-full">
                <SkipBack className="w-6 h-6 fill-current" />
              </button>
              <button onClick={togglePlay} className="p-5 bg-[#1ed760] text-black rounded-full shadow-2xl">
                {isPlaying ? <Pause className="w-8 h-8 fill-current" /> : <Play className="w-8 h-8 fill-current ml-1" />}
              </button>
              <button onClick={handleNextTrack} className="p-3 bg-[#282828] text-white rounded-full">
                <SkipForward className="w-6 h-6 fill-current" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-24 right-6 z-50 bg-[#181818] border border-[#1ed760]/60 text-white px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-bold animate-in fade-in slide-in-from-bottom duration-200">
          <Sparkles className="w-4 h-4 text-[#1ed760]" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
