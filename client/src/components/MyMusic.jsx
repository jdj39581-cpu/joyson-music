// client/src/components/MyMusic.jsx
// Separate "My Music" personal local audio player for JOYSON VIBES.
// - Session-only: selected files never leave the user's device and are never uploaded.
// - Native HTML5 <audio> supports Android background & screen-off playback where browser/OS permits.
// - Coordinates single Media Session ownership with Player.jsx so only one audio source plays at a time.

import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  FolderOpen,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Trash2,
  HardDrive,
  AlertCircle,
  Music,
  Volume2,
  VolumeX
} from "lucide-react";
import {
  AUDIO_FILE_ACCEPT,
  isSupportedAudioFile,
  getFileFormatLabel,
  formatLocalDuration,
  readLocalAudioMetadata,
  createObjectUrlRegistry
} from "../utils/localMusic.js";

function createLocalTrackId() {
  return `local_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function MyMusic({
  visible = false,
  mediaSessionOwner = "online",
  pauseSignal = 0,
  onClaimMediaSession = null,
  onPlaybackStateChange = null
}) {
  const [tracks, setTracks] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const fileInputRef = useRef(null);
  const audioRef = useRef(null);
  const urlRegistryRef = useRef(null);
  if (!urlRegistryRef.current) {
    urlRegistryRef.current = createObjectUrlRegistry();
  }

  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const mediaSessionOwnerRef = useRef(mediaSessionOwner);
  mediaSessionOwnerRef.current = mediaSessionOwner;
  const isDraggingSeekRef = useRef(false);
  const lastMediaPosPushRef = useRef(0);
  const lastPauseSignalRef = useRef(pauseSignal);
  const playRequestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const resumeRef = useRef(null);
  const pauseRef = useRef(null);
  const nextRef = useRef(null);
  const prevRef = useRef(null);
  const seekToRef = useRef(null);
  const skipSecondsRef = useRef(null);

  const currentTrack = currentIndex >= 0 && currentIndex < tracks.length ? tracks[currentIndex] : null;

  // Report current local track state to App shell (for optional mini indicator across tabs)
  useEffect(() => {
    onPlaybackStateChange?.({
      hasTrack: Boolean(currentTrack),
      title: currentTrack?.title || "",
      artist: currentTrack?.artist || "",
      isPlaying
    });
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, isPlaying, onPlaybackStateChange]);

  const stopAudioElementSafely = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // Ignore teardown errors
    }
  }, []);

  // Cleanup all object URLs & audio element on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopAudioElementSafely();
      urlRegistryRef.current?.revokeAll();
    };
  }, [stopAudioElementSafely]);

  const pausePlayback = useCallback(() => {
    playRequestIdRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
      } catch {
        // Ignore
      }
    }
    setIsPlaying(false);
    if (mediaSessionOwnerRef.current === "local" && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = "paused";
      } catch {
        // Ignore
      }
    }
  }, []);

  // Pause immediately when online player claims audio ownership
  useEffect(() => {
    if (pauseSignal !== lastPauseSignalRef.current) {
      lastPauseSignalRef.current = pauseSignal;
      pausePlayback();
    }
  }, [pauseSignal, pausePlayback]);

  const playTrackAtIndex = useCallback(
    async (index) => {
      const list = tracksRef.current;
      if (index < 0 || index >= list.length) return;
      const track = list[index];
      const audio = audioRef.current;
      if (!track || !audio) return;

      const reqId = ++playRequestIdRef.current;
      onClaimMediaSession?.();
      setErrorMsg("");
      setCurrentIndex(index);
      setCurrentTime(0);
      setDuration(0);

      const url = urlRegistryRef.current?.create(track.id, track.file);
      if (!url) {
        if (reqId !== playRequestIdRef.current) return;
        setIsPlaying(false);
        setErrorMsg(`Could not load "${track.title}". Please re-select the file.`);
        return;
      }

      if (audio.src !== url) {
        audio.src = url;
      }
      audio.currentTime = 0;
      audio.volume = isMuted ? 0 : volume;

      try {
        await audio.play();
        if (!isMountedRef.current || reqId !== playRequestIdRef.current) return;
        setIsPlaying(true);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration);
        }
        if ("mediaSession" in navigator) {
          try {
            navigator.mediaSession.playbackState = "playing";
          } catch {
            // Ignore
          }
        }
      } catch (err) {
        if (!isMountedRef.current || reqId !== playRequestIdRef.current) return;
        if (err?.name === "AbortError") return;
        setIsPlaying(false);
        setErrorMsg(
          `This browser could not play "${track.title}" (${track.format}). Try MP3, M4A, AAC, WAV, or OGG.`
        );
      }
    },
    [isMuted, volume, onClaimMediaSession]
  );

  const resumePlayback = useCallback(async () => {
    const list = tracksRef.current;
    if (list.length === 0) return;
    const audio = audioRef.current;
    const idx = currentIndexRef.current;

    if (idx < 0 || idx >= list.length || !audio || !audio.getAttribute("src")) {
      await playTrackAtIndex(idx >= 0 && idx < list.length ? idx : 0);
      return;
    }

    const reqId = ++playRequestIdRef.current;
    onClaimMediaSession?.();
    setErrorMsg("");
    try {
      await audio.play();
      if (!isMountedRef.current || reqId !== playRequestIdRef.current) return;
      setIsPlaying(true);
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch {
          // Ignore
        }
      }
    } catch (err) {
      if (!isMountedRef.current || reqId !== playRequestIdRef.current) return;
      if (err?.name === "AbortError") return;
      await playTrackAtIndex(idx);
    }
  }, [onClaimMediaSession, playTrackAtIndex]);

  const handleNext = useCallback(() => {
    const list = tracksRef.current;
    if (list.length === 0) return;
    const nextIdx = (currentIndexRef.current + 1) % list.length;
    playTrackAtIndex(nextIdx);
  }, [playTrackAtIndex]);

  const handlePrev = useCallback(() => {
    const list = tracksRef.current;
    const audio = audioRef.current;
    if (list.length === 0) return;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const prevIdx = currentIndexRef.current <= 0 ? list.length - 1 : currentIndexRef.current - 1;
    playTrackAtIndex(prevIdx);
  }, [playTrackAtIndex]);

  const seekToTime = useCallback((target) => {
    const audio = audioRef.current;
    const raw = Number(target);
    if (!audio || !Number.isFinite(raw)) return;
    const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationRef.current;
    const clamped = maxDur > 0 ? Math.max(0, Math.min(maxDur, raw)) : Math.max(0, raw);
    try {
      audio.currentTime = clamped;
      setCurrentTime(clamped);
    } catch {
      // Ignore seek errors before metadata is loaded
    }
  }, []);

  const skipSeconds = useCallback(
    (delta) => {
      const audio = audioRef.current;
      const base = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      seekToTime(base + Number(delta || 0));
    },
    [seekToTime]
  );

  resumeRef.current = resumePlayback;
  pauseRef.current = pausePlayback;
  nextRef.current = handleNext;
  prevRef.current = handlePrev;
  seekToRef.current = seekToTime;
  skipSecondsRef.current = skipSeconds;

  // Keep volume in sync on HTML5 audio element
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  // Sync actual playback state & position when returning to foreground on Android
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (mediaSessionOwnerRef.current !== "local") return;
      const audio = audioRef.current;
      if (!audio || !audio.getAttribute("src")) return;
      const actuallyPlaying = !audio.paused && !audio.ended;
      setIsPlaying(actuallyPlaying);
      if (Number.isFinite(audio.currentTime)) setCurrentTime(audio.currentTime);
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = actuallyPlaying ? "playing" : "paused";
        } catch {
          // Ignore
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  // Register Media Session action handlers when My Music owns playback
  useEffect(() => {
    if (mediaSessionOwner !== "local" || !("mediaSession" in navigator)) return;
    const safeSet = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Unsupported action on this browser
      }
    };

    safeSet("play", () => resumeRef.current?.());
    safeSet("pause", () => pauseRef.current?.());
    safeSet("previoustrack", () => prevRef.current?.());
    safeSet("nexttrack", () => nextRef.current?.());
    safeSet("seekto", (details) => {
      if (details && typeof details.seekTime === "number" && Number.isFinite(details.seekTime)) {
        seekToRef.current?.(details.seekTime);
      }
    });
    safeSet("seekforward", (details) => skipSecondsRef.current?.(details?.seekOffset || 10));
    safeSet("seekbackward", (details) => skipSecondsRef.current?.(-(details?.seekOffset || 10)));

    return () => {
      if (mediaSessionOwnerRef.current === "local") {
        for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto", "seekforward", "seekbackward"]) {
          safeSet(action, null);
        }
      }
    };
  }, [mediaSessionOwner]);

  // Update Media Session metadata when My Music owns playback
  useEffect(() => {
    if (mediaSessionOwner !== "local" || !("mediaSession" in navigator) || !currentTrack) return;
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist || "Local Audio",
        album: currentTrack.album || "My Music • Local Audio",
        artwork: [
          { src: `${origin}/icon-512.png`, sizes: "512x512", type: "image/png" },
          { src: `${origin}/icon-192.png`, sizes: "192x192", type: "image/png" }
        ]
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    } catch {
      // Ignore
    }
  }, [mediaSessionOwner, currentTrack?.id, currentTrack?.title, currentTrack?.artist, currentTrack?.album, isPlaying]);

  // Throttled Media Session positionState updates for lock-screen seek bar
  useEffect(() => {
    if (
      mediaSessionOwner !== "local" ||
      !("mediaSession" in navigator) ||
      typeof navigator.mediaSession.setPositionState !== "function"
    ) {
      return;
    }
    if (!currentTrack || !Number.isFinite(duration) || duration <= 0) return;
    const now = Date.now();
    if (isPlaying && now - lastMediaPosPushRef.current < 1000) return;
    lastMediaPosPushRef.current = now;
    try {
      const safePos = Math.max(0, Math.min(duration, Number.isFinite(currentTime) ? currentTime : 0));
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: safePos
      });
    } catch {
      // Ignore
    }
  }, [mediaSessionOwner, currentTrack?.id, currentTime, duration, isPlaying]);

  const handleFilesSelected = async (event) => {
    const fileList = Array.from(event.target.files || []);
    event.target.value = ""; // Allow re-selecting the same file later
    if (fileList.length === 0) return;

    setErrorMsg("");
    const acceptedFiles = fileList.filter(isSupportedAudioFile);
    const skippedCount = fileList.length - acceptedFiles.length;

    if (acceptedFiles.length === 0) {
      setErrorMsg("No supported audio files selected. Choose MP3, M4A, AAC, OGG, Opus, WAV, FLAC, or WebM files.");
      return;
    }

    const probeAudio = audioRef.current || document.createElement("audio");
    const newEntries = [];
    for (const file of acceptedFiles) {
      const meta = await readLocalAudioMetadata(file);
      const id = createLocalTrackId();
      const canPlay = file.type && typeof probeAudio.canPlayType === "function" ? probeAudio.canPlayType(file.type) : "maybe";
      // Create blob URL once per added track; safely revoked on remove/clear/unmount
      urlRegistryRef.current?.create(id, file);
      newEntries.push({
        id,
        file,
        title: meta.title || file.name,
        artist: meta.artist || "",
        album: meta.album || "",
        format: getFileFormatLabel(file),
        sizeBytes: Number(file.size) || 0,
        possiblyUnsupported: canPlay === ""
      });
    }

    if (!isMountedRef.current) {
      for (const entry of newEntries) {
        urlRegistryRef.current?.revoke(entry.id);
      }
      return;
    }

    setTracks((prev) => {
      const next = [...prev, ...newEntries];
      if (currentIndexRef.current < 0 && next.length > 0) {
        setCurrentIndex(0);
      }
      return next;
    });

    if (skippedCount > 0) {
      setNotice(`Added ${newEntries.length} local track${newEntries.length === 1 ? "" : "s"} (${skippedCount} unsupported file${skippedCount === 1 ? "" : "s"} skipped).`);
    } else {
      setNotice(`Added ${newEntries.length} local track${newEntries.length === 1 ? "" : "s"} to this session.`);
    }
  };

  const handleRemoveTrack = (idToRemove, idxToRemove) => {
    const isRemovingActive = idxToRemove === currentIndexRef.current;
    const prevIdx = currentIndexRef.current;

    if (isRemovingActive) {
      playRequestIdRef.current += 1;
      stopAudioElementSafely();
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
    }

    urlRegistryRef.current?.revoke(idToRemove);

    setTracks((prev) => {
      const updated = prev.filter((t) => t.id !== idToRemove);
      if (updated.length === 0) {
        setCurrentIndex(-1);
      } else if (isRemovingActive) {
        setCurrentIndex(Math.min(idxToRemove, updated.length - 1));
      } else if (idxToRemove < prevIdx) {
        setCurrentIndex(prevIdx - 1);
      }
      return updated;
    });
  };

  const handleClearAll = () => {
    playRequestIdRef.current += 1;
    stopAudioElementSafely();
    urlRegistryRef.current?.revokeAll();
    setTracks([]);
    setCurrentIndex(-1);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setErrorMsg("");
    setNotice("Cleared all local tracks and released device memory.");
  };

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  return (
    <section
      aria-label="My Music personal local audio player"
      className={visible ? "space-y-5 pb-28 md:pb-24 animate-in fade-in duration-200" : "hidden"}
    >
      {/* Hidden native HTML5 audio element kept mounted across tab switches for continuous playback */}
      <audio
        ref={audioRef}
        preload="metadata"
        playsInline
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
          }
        }}
        onDurationChange={() => {
          const audio = audioRef.current;
          if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
          }
        }}
        onTimeUpdate={() => {
          if (isDraggingSeekRef.current) return;
          const audio = audioRef.current;
          if (audio && Number.isFinite(audio.currentTime)) {
            setCurrentTime(audio.currentTime);
          }
        }}
        onPlay={() => {
          if (mediaSessionOwnerRef.current === "local") {
            setIsPlaying(true);
          }
        }}
        onPause={() => {
          setIsPlaying(false);
        }}
        onEnded={() => {
          if (tracksRef.current.length > 1) {
            handleNext();
          } else {
            setIsPlaying(false);
            setCurrentTime(0);
          }
        }}
        onError={() => {
          if (!audioRef.current?.getAttribute("src")) return;
          setIsPlaying(false);
          setErrorMsg(
            `Playback failed for "${tracksRef.current[currentIndexRef.current]?.title || "this file"}". Your browser may not support this codec.`
          );
        }}
      />

      {/* Hidden multi-file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept={AUDIO_FILE_ACCEPT}
        multiple
        onChange={handleFilesSelected}
        className="hidden"
        aria-label="Select local audio files"
      />

      {/* Header & Honest Local Label */}
      <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-[#0f1830] via-[#0d1424] to-[#11152c] border border-cyan-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-extrabold uppercase tracking-wider text-cyan-300">
            <HardDrive className="w-3 h-3" />
            <span>Personal Local Music • On Device Only</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-white">My Music</h2>
          <p className="text-xs text-slate-300 max-w-xl">
            Play your own audio files directly with native HTML5 Audio. Files stay strictly on your device and are{" "}
            <span className="text-cyan-300 font-semibold">never uploaded</span> to any server.
            Supports background and lock-screen playback where your browser and battery settings permit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={openFilePicker}
            className="min-h-[44px] px-4 py-2 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 text-slate-950 font-extrabold text-xs flex items-center gap-2 shadow-lg transition-all cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            <span>{tracks.length > 0 ? "Add Audio Files" : "Select Audio Files"}</span>
          </button>

          {tracks.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="min-h-[44px] px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-rose-500/20 border border-white/15 hover:border-rose-400/40 text-slate-200 hover:text-rose-200 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>
          )}
        </div>
      </div>

      {/* Notices & Errors */}
      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {notice && !errorMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-cyan-950/40 border border-cyan-500/25 text-cyan-200 text-xs">
          {notice}
        </div>
      )}

      {/* Local Transport & Seek Card */}
      {currentTrack && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#0d1424] border border-cyan-500/20 space-y-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-cyan-500/25 to-blue-600/25 border border-cyan-400/30 flex items-center justify-center flex-shrink-0">
              <Music className="w-5 h-5 text-cyan-300" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm sm:text-base font-extrabold text-white truncate">
                  {currentTrack.title}
                </p>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 font-bold">
                  Local HTML5 • {currentTrack.format}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate mt-0.5">
                {currentTrack.artist || "Local Audio"}
                {currentTrack.album ? ` • ${currentTrack.album}` : ""}
              </p>
            </div>
          </div>

          {/* Seek Slider */}
          <div className="space-y-1.5">
            <input
              type="range"
              aria-label="Seek local audio"
              min={0}
              max={duration > 0 ? duration : 0}
              step={0.1}
              value={duration > 0 ? Math.min(currentTime, duration) : 0}
              disabled={!duration || duration <= 0}
              onMouseDown={() => {
                isDraggingSeekRef.current = true;
              }}
              onTouchStart={() => {
                isDraggingSeekRef.current = true;
              }}
              onChange={(e) => {
                const nextTime = Number(e.target.value);
                setCurrentTime(nextTime);
              }}
              onMouseUp={(e) => {
                isDraggingSeekRef.current = false;
                seekToTime(Number(e.target.value));
              }}
              onTouchEnd={(e) => {
                isDraggingSeekRef.current = false;
                seekToTime(Number(e.target.value));
              }}
              onKeyUp={(e) => {
                seekToTime(Number(e.target.value));
              }}
              className="w-full accent-cyan-400 cursor-pointer h-2 rounded-lg bg-slate-800"
            />
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>{formatLocalDuration(currentTime)}</span>
              <span>{duration > 0 ? formatLocalDuration(duration) : "--:--"}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Previous local track"
                className="min-w-[44px] min-h-[44px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => (isPlaying ? pausePlayback() : resumePlayback())}
                aria-label={isPlaying ? "Pause local track" : "Play local track"}
                className="min-w-[48px] min-h-[48px] rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 flex items-center justify-center text-slate-950 shadow-lg transition-all cursor-pointer"
              >
                {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
              </button>

              <button
                type="button"
                onClick={handleNext}
                aria-label="Next local track"
                className="min-w-[44px] min-h-[44px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsMuted((prev) => !prev)}
                aria-label={isMuted ? "Unmute local audio" : "Mute local audio"}
                className="min-w-[40px] min-h-[40px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-slate-200 cursor-pointer"
              >
                {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                aria-label="Local audio volume"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  if (v > 0 && isMuted) setIsMuted(false);
                }}
                className="w-20 sm:w-24 accent-cyan-400 cursor-pointer"
              />
            </div>
          </div>
        </div>
      )}

      {/* Track List or Empty State */}
      {tracks.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#0d1424]/70 border border-dashed border-cyan-500/25 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-400/25 flex items-center justify-center">
            <HardDrive className="w-6 h-6 text-cyan-300" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold text-white">No local audio files added yet</p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Select MP3, M4A, AAC, OGG, Opus, WAV, FLAC, or WebM files from your phone or computer.
              Files remain available only for this session and clear automatically when you close or reload the page.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Session Queue ({tracks.length})
            </h3>
            <span className="text-[11px] text-slate-500">Session only • Never uploaded</span>
          </div>

          <ul className="space-y-2">
            {tracks.map((track, idx) => {
              const isActive = idx === currentIndex;
              return (
                <li
                  key={track.id}
                  className={`flex items-center gap-3 p-2.5 sm:p-3 rounded-xl border transition-colors ${
                    isActive
                      ? "bg-cyan-500/12 border-cyan-400/40"
                      : "bg-[#0d1424] border-white/[0.06] hover:border-cyan-500/25"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (isActive && isPlaying) {
                        pausePlayback();
                      } else if (isActive) {
                        resumePlayback();
                      } else {
                        playTrackAtIndex(idx);
                      }
                    }}
                    aria-label={isActive && isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                    className={`min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center flex-shrink-0 cursor-pointer transition-colors ${
                      isActive
                        ? "bg-cyan-400 text-slate-950"
                        : "bg-white/[0.06] text-cyan-300 hover:bg-white/[0.12]"
                    }`}
                  >
                    {isActive && isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => playTrackAtIndex(idx)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className={`text-xs sm:text-sm font-bold truncate ${isActive ? "text-cyan-200" : "text-white"}`}>
                        {track.title}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300 font-semibold flex-shrink-0">
                        {track.format}
                      </span>
                      {track.possiblyUnsupported && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 font-semibold flex-shrink-0">
                          Codec may vary
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {track.artist || "Local Audio"}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRemoveTrack(track.id, idx)}
                    aria-label={`Remove ${track.title}`}
                    className="min-w-[40px] min-h-[40px] rounded-lg bg-transparent hover:bg-rose-500/15 text-slate-400 hover:text-rose-300 flex items-center justify-center flex-shrink-0 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
