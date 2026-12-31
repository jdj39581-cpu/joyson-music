// src/components/LyricsTheater.jsx
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Mic2,
  Maximize2,
  Minimize2,
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Volume2,
  VolumeX,
  Sparkles,
  AlertCircle,
  Clock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Languages,
  Flag
} from "lucide-react";

function formatTime(seconds) {
  if (isNaN(seconds) || seconds === null || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export default function LyricsTheater({
  track,
  lyricsState, // { loading, found, synced, source, trackName, artistName, lyrics, variants, plainLines, message }
  currentTime,
  duration,
  isPlaying,
  playbackSource, // 'youtube' | 'audio' | 'unavailable'
  syncOffset = 0,
  onSyncOffsetChange,
  onSelectVariant,
  activeVariantIndex = -1,
  onSeekToTime,
  onTogglePlay,
  onPrevTrack,
  onNextTrack,
  onToggleShuffle,
  onToggleRepeat,
  isShuffle,
  isRepeat,
  volume,
  isMuted,
  onVolumeChange,
  onToggleMute,
  isExpanded,
  onToggleExpand,
  isFullscreen,
  onToggleFullscreen,
  onClose,
  onReportIncorrectLyrics = null,
  onSelectLyricsLanguage = null,
  selectedLyricsLanguage = null,
  seekRevision = 0
}) {
  const containerRef = useRef(null);
  const fullscreenContainerRef = useRef(null);
  const activeLineRef = useRef(null);
  const fullscreenActiveLineRef = useRef(null);
  const [userScrollingPaused, setUserScrollingPaused] = useState(false);
  const [showReportMenu, setShowReportMenu] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const manualScrollTimerRef = useRef(null);
  const lastCenteredSeekRef = useRef(seekRevision);

  useEffect(() => {
    setShowReportMenu(false);
    setReportSubmitted(false);
  }, [track?.title, track?.artist]);

  const adjustedTime = Math.max(0, (currentTime || 0) + (syncOffset || 0));
  const lines = lyricsState?.lyrics || [];
  const plainLines = lyricsState?.plainLines || [];
  const isSynced = Boolean(lyricsState?.synced && lines.length > 0);
  const hasGenuineWordTiming = Boolean(
    isSynced &&
    (lyricsState?.timingPrecision === "word" ||
      lines.some(l => !l.isInstrumental && Array.isArray(l.words) && l.words.length >= 2))
  );
  const timingModeLabel = hasGenuineWordTiming ? "Word-synced" : "Line-synced";
  const lyricsDurationSec = typeof lyricsState?.duration === "number" && lyricsState.duration > 20 ? lyricsState.duration : null;
  const mediaDurationSec = typeof duration === "number" && duration > 20 ? duration : null;
  const durationDiffSec = isSynced && mediaDurationSec && lyricsDurationSec
    ? Math.abs(mediaDurationSec - lyricsDurationSec)
    : 0;
  const showDurationMismatchNotice = Boolean(
    playbackSource === "youtube" && durationDiffSec > 6
  );
  const openingPreviewLines = isSynced
    ? lines.filter(l => !l.isInstrumental).slice(0, 4).map(l => l.text)
    : plainLines.slice(0, 4);

  // Compute exact active lyric line for current playback position (-1 before first timestamp!)
  const activeLyricIndex = (() => {
    if (!isSynced) return -1;
    if (adjustedTime < lines[0].time) return -1;
    let active = 0;
    for (let i = 0; i < lines.length; i++) {
      if (adjustedTime >= lines[i].time) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  })();

  // Center the active lyric line cleanly whenever activeLyricIndex, expansion, or track changes
  const centerActiveLine = (container, lineEl, behavior = "smooth") => {
    if (!container || !lineEl) return;
    const cRect = container.getBoundingClientRect();
    const lRect = lineEl.getBoundingClientRect();
    const delta = (lRect.top - cRect.top) - (container.clientHeight / 2) + (lRect.height / 2);
    const targetTop = Math.max(0, container.scrollTop + delta);
    container.scrollTo({ top: targetTop, behavior });
  };

  useEffect(() => {
    const isSeekJump = seekRevision !== lastCenteredSeekRef.current;
    if (isSeekJump) {
      lastCenteredSeekRef.current = seekRevision;
    }
    if (userScrollingPaused && !isSeekJump) return;
    if (activeLyricIndex === -1) return;

    const behavior = isSeekJump ? "auto" : "smooth";
    if (isFullscreen && fullscreenContainerRef.current && fullscreenActiveLineRef.current) {
      centerActiveLine(fullscreenContainerRef.current, fullscreenActiveLineRef.current, behavior);
    } else if (isExpanded && containerRef.current && activeLineRef.current) {
      centerActiveLine(containerRef.current, activeLineRef.current, behavior);
    }
  }, [activeLyricIndex, isExpanded, isFullscreen, isPlaying, syncOffset, userScrollingPaused, track?.title, seekRevision]);

  // Immediately re-enable auto-center when user seeks via scrubber bar or changes track
  useEffect(() => {
    setUserScrollingPaused(false);
  }, [track?.title, track?.artist, seekRevision]);

  const handleManualWheelOrTouch = () => {
    setUserScrollingPaused(true);
    if (manualScrollTimerRef.current) clearTimeout(manualScrollTimerRef.current);
    manualScrollTimerRef.current = setTimeout(() => {
      setUserScrollingPaused(false);
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (manualScrollTimerRef.current) clearTimeout(manualScrollTimerRef.current);
    };
  }, []);

  if (!track) return null;

  const artworkUrl =
    track.artworkUrl ||
    (track.youtubeVideoId ? `https://i.ytimg.com/vi/${track.youtubeVideoId}/hqdefault.jpg` : null) ||
    "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80";

  const renderLyricsBody = (scrollRef, lineRef, largeMode = false) => {
    if (lyricsState?.loading) {
      return (
        <div className="h-full flex flex-col items-center justify-center py-12 gap-3 text-cyan-200/80">
          <div className="w-9 h-9 rounded-full border-2 border-cyan-400/20 border-t-cyan-400 animate-spin shadow-[0_0_20px_rgba(34,211,238,0.4)]" />
          <p className="text-xs sm:text-sm font-semibold tracking-wide">
            Fetching synchronized lyrics...
          </p>
        </div>
      );
    }

    if (isSynced) {
      const isShortPreview = playbackSource === "audio" && (!duration || duration <= 35);
      return (
        <div
          ref={scrollRef}
          onWheel={handleManualWheelOrTouch}
          onTouchMove={handleManualWheelOrTouch}
          className={`relative h-full overflow-y-auto scrollbar-thin ${
            largeMode ? "px-6 sm:px-14 md:px-20 py-28 space-y-6" : "px-4 sm:px-8 py-16 space-y-3"
          }`}
        >
          {isShortPreview && (
            <div className="mb-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-400/25 text-cyan-200 text-[11px] font-semibold">
              <Clock className="w-3.5 h-3.5" />
              <span>30s preview playing — full-song timestamps shown</span>
            </div>
          )}
          {showDurationMismatchNotice && (
            <div className="mb-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[11px] font-semibold">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
              <span>
                Timing may differ from this video cut (video {formatTime(mediaDurationSec)} vs lyrics {formatTime(lyricsDurationSec)}) — adjust -/+ sync offset if needed
              </span>
            </div>
          )}
          {lines.map((line, idx) => {
            const isActive = idx === activeLyricIndex;
            const isPast = idx < activeLyricIndex;
            const isNext = idx === activeLyricIndex + 1;

            return (
              <div
                key={`${idx}-${line.time}`}
                ref={isActive ? lineRef : null}
                onClick={() => {
                  setUserScrollingPaused(false);
                  if (onSeekToTime) onSeekToTime(Math.max(0, line.time - (syncOffset || 0)));
                }}
                style={
                  isActive
                    ? {
                        textShadow:
                          "0 0 28px rgba(34, 211, 238, 0.85), 0 0 14px rgba(56, 189, 248, 0.75), 0 2px 6px rgba(0, 0, 0, 0.65)"
                      }
                    : undefined
                }
                className={`group cursor-pointer rounded-2xl transition-all duration-300 ease-out flex items-baseline justify-between gap-4 ${
                  largeMode ? "px-4 py-2" : "px-3.5 py-2"
                } ${
                  isActive
                    ? largeMode
                      ? "text-[#9ef8ff] font-extrabold text-2xl sm:text-3xl md:text-[42px] leading-snug scale-[1.02] origin-left bg-cyan-500/10 border border-cyan-400/20 shadow-[0_0_35px_rgba(34,211,238,0.16)]"
                      : "text-[#9ef8ff] font-extrabold text-base sm:text-xl leading-snug scale-[1.015] origin-left bg-cyan-500/15 border border-cyan-400/25 shadow-[0_0_24px_rgba(34,211,238,0.18)]"
                    : isPast
                      ? largeMode
                        ? "text-slate-400/35 hover:text-cyan-200/75 font-semibold text-lg sm:text-2xl leading-snug"
                        : "text-slate-400/40 hover:text-cyan-200/75 font-medium text-xs sm:text-sm"
                      : isNext
                        ? largeMode
                          ? "text-slate-200/70 hover:text-cyan-200 font-bold text-xl sm:text-3xl leading-snug"
                          : "text-slate-200/75 hover:text-cyan-200 font-semibold text-sm sm:text-base"
                        : largeMode
                          ? "text-slate-300/45 hover:text-cyan-200/85 font-semibold text-lg sm:text-2xl leading-snug"
                          : "text-slate-300/50 hover:text-cyan-200/85 font-medium text-xs sm:text-sm"
                }`}
              >
                <span className={line.isInstrumental ? "tracking-widest text-cyan-300/80 animate-pulse" : ""}>
                  {isActive && Array.isArray(line.words) && line.words.length >= 2 ? (
                    line.words.map((w, wi) => {
                      const nextWordTime = wi < line.words.length - 1 ? line.words[wi + 1].time : Infinity;
                      const isWordActive = adjustedTime >= w.time && adjustedTime < nextWordTime;
                      const isWordPast = adjustedTime >= nextWordTime;
                      return (
                        <span
                          key={`${idx}-w-${wi}`}
                          className={`transition-colors duration-100 ${
                            isWordActive
                              ? "text-[#ffffff] drop-shadow-[0_0_16px_rgba(34,211,238,0.95)]"
                              : isWordPast
                                ? "text-[#9ef8ff]"
                                : "text-slate-300/65"
                          }`}
                        >
                          {w.text}{wi < line.words.length - 1 ? " " : ""}
                        </span>
                      );
                    })
                  ) : (
                    line.text
                  )}
                </span>
                <span
                  className={`text-[10px] font-mono flex-shrink-0 transition-opacity ${
                    isActive ? "text-cyan-300 opacity-90" : "text-slate-500 opacity-0 group-hover:opacity-80"
                  }`}
                >
                  {formatTime(line.time)}
                </span>
              </div>
            );
          })}
        </div>
      );
    }

    // Plain Unsynchronized Lyrics (community-submitted)
    if (lyricsState?.found && lyricsState?.plainLines?.length > 0) {
      return (
        <div
          ref={scrollRef}
          className={`h-full overflow-y-auto scrollbar-thin ${largeMode ? "px-8 sm:px-20 py-12" : "px-5 py-6"} space-y-2.5`}
        >
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[11px] font-semibold mb-3">
            <Clock className="w-3.5 h-3.5" />
            <span>{lyricsState.message || "Plain lyrics available (not synchronized)"}</span>
          </div>
          {lyricsState.plainLines.map((line, i) => (
            <p key={i} className={`${largeMode ? "text-lg sm:text-2xl" : "text-sm"} text-slate-200/90 leading-relaxed font-medium`}>
              {line}
            </p>
          ))}
        </div>
      );
    }

    // Honest Unavailable State (never AI fabricated!)
    return (
      <div className="h-full flex flex-col items-center justify-center py-12 px-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-cyan-500/20 flex items-center justify-center text-cyan-400/70">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1 max-w-md">
          <h4 className="text-sm sm:text-base font-bold text-white">
            {lyricsState?.ambiguityDetected
              ? "Multiple versions found; language confirmation required"
              : lyricsState?.instrumental
                ? "Instrumental Track"
                : "Lyrics unavailable"}
          </h4>
          <p className="text-xs text-slate-400 leading-relaxed">
            {lyricsState?.message || "Synchronized lyrics could not be found for this track."}
          </p>
          {lyricsState?.ambiguityDetected && onSelectLyricsLanguage && (
            <div className="pt-3 flex flex-wrap items-center justify-center gap-2">
              {(Array.isArray(lyricsState.availableLanguages) && lyricsState.availableLanguages.length > 0
                ? lyricsState.availableLanguages
                : [
                    { language: "hindi", label: "Hindi (Devanagari)" },
                    { language: "english", label: "English / Romanized" },
                    { language: "kannada", label: "Kannada" },
                    { language: "tamil", label: "Tamil" },
                    { language: "telugu", label: "Telugu" },
                    { language: "malayalam", label: "Malayalam" }
                  ]
              ).map(opt => (
                <button
                  key={opt.language}
                  type="button"
                  onClick={() => onSelectLyricsLanguage(opt.language)}
                  className="px-3 py-1.5 rounded-full bg-cyan-500/20 hover:bg-cyan-400 hover:text-slate-950 border border-cyan-400/40 text-cyan-100 text-xs font-bold transition-all"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* =====================================================================
          DOCKED / AUTOMATIC REAL-TIME SYNCHRONIZED LYRICS THEATER CARD
          ===================================================================== */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#060914] via-[#0b1326] to-[#060b16] border border-cyan-500/25 shadow-[0_0_40px_rgba(6,182,212,0.12)] transition-all duration-300">
        {/* Ambient blurred album backdrop */}
        <div
          className="absolute inset-0 opacity-20 blur-3xl scale-125 pointer-events-none"
          style={{ backgroundImage: `url(${artworkUrl})`, backgroundSize: "cover", backgroundPosition: "center" }}
        />
        <div className="absolute -top-24 -left-24 w-72 h-72 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-72 h-72 bg-blue-600/15 rounded-full blur-3xl pointer-events-none" />

        {/* Lyrics Header Bar */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-white/10 bg-black/25 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 flex items-center justify-center shadow-[0_0_16px_rgba(34,211,238,0.5)] flex-shrink-0">
              <Mic2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-extrabold text-white truncate max-w-[180px] sm:max-w-xs">
                  {track.title}
                </span>
                {lyricsState?.loading ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 font-bold">
                    Fetching synchronized lyrics...
                  </span>
                ) : isSynced ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-bold flex items-center gap-1 shadow-[0_0_12px_rgba(34,211,238,0.25)]">
                    <CheckCircle2 className="w-3 h-3 text-cyan-300" />
                    <span>{timingModeLabel} • {lyricsState.source || "LRCLIB"} (community)</span>
                  </span>
                ) : lyricsState?.instrumental ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-400/30 font-bold">
                    Instrumental • {lyricsState.source || "LRCLIB"}
                  </span>
                ) : lyricsState?.found ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30 font-bold">
                    Plain lyrics (not synchronized) • {lyricsState.source || "LRCLIB"}
                  </span>
                ) : lyricsState?.ambiguityDetected ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30 font-bold">
                    Language confirmation needed
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300 font-bold">
                    Lyrics unavailable
                  </span>
                )}
                {selectedLyricsLanguage && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-200 border border-blue-400/30 font-bold capitalize">
                    Language: {selectedLyricsLanguage}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-cyan-200/70 truncate">
                {track.artist}
                {isSynced && activeLyricIndex >= 0 && lines[activeLyricIndex] && !isExpanded && (
                  <span className="ml-2 text-cyan-300 font-semibold">
                    — {lines[activeLyricIndex].text}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {/* Script / Timing Variant Toggle if LRCLIB provided alternate cut */}
            {lyricsState?.variants?.length > 0 && isExpanded && (
              <button
                type="button"
                onClick={() => {
                  const nextIdx = (activeVariantIndex + 1) >= lyricsState.variants.length ? -1 : activeVariantIndex + 1;
                  if (onSelectVariant) onSelectVariant(nextIdx);
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-cyan-500/20 text-[11px] font-bold text-cyan-200 border border-cyan-400/20 flex items-center gap-1 transition-all"
                title="Switch lyrics script or cut"
              >
                <Languages className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {activeVariantIndex === -1 ? "Alt Script/Cut" : "Primary"}
                </span>
              </button>
            )}

            {/* Fine Timing Offset Adjustment (-0.5s / +0.5s) — available on mobile & desktop */}
            {isSynced && isExpanded && onSyncOffsetChange && (
              <div className="flex items-center gap-0.5 sm:gap-1 bg-black/40 border border-white/10 rounded-lg px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                <button
                  type="button"
                  aria-label="Delay lyrics by 0.5 seconds"
                  onClick={() => onSyncOffsetChange(Number((syncOffset - 0.5).toFixed(1)))}
                  className="px-1.5 py-1 hover:text-cyan-300 font-bold cursor-pointer"
                  title="Delay/rewind lyrics sync by 0.5s"
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  aria-label="Reset lyrics sync offset"
                  onClick={() => onSyncOffsetChange(0)}
                  className="px-1 py-1 text-cyan-300 cursor-pointer"
                  title="Click to reset offset"
                >
                  {syncOffset === 0 ? "0.0s" : `${syncOffset > 0 ? "+" : ""}${syncOffset}s`}
                </button>
                <button
                  type="button"
                  aria-label="Advance lyrics by 0.5 seconds"
                  onClick={() => onSyncOffsetChange(Number((syncOffset + 0.5).toFixed(1)))}
                  className="px-1.5 py-1 hover:text-cyan-300 font-bold cursor-pointer"
                  title="Advance lyrics sync by 0.5s"
                >
                  +0.5s
                </button>
              </div>
            )}

            {userScrollingPaused && isExpanded && isSynced && (
              <button
                type="button"
                onClick={() => {
                  setUserScrollingPaused(false);
                  centerActiveLine(containerRef.current, activeLineRef.current, "smooth");
                }}
                className="px-2.5 py-1 rounded-lg bg-cyan-500 text-slate-950 text-[11px] font-extrabold shadow"
              >
                Re-center
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullscreen}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500/25 to-blue-600/25 hover:from-cyan-500/40 hover:to-blue-600/40 text-cyan-200 border border-cyan-400/35 text-xs font-bold flex items-center gap-1.5 transition-all"
              title="Open Fullscreen Complete Synchronized Lyrics"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Show Lyrics</span>
            </button>

            <button
              type="button"
              onClick={onToggleExpand}
              className="p-1.5 text-slate-300 hover:text-white bg-white/10 hover:bg-white/20 rounded-xl transition-all"
              title={isExpanded ? "Collapse Lyrics" : "Expand Lyrics"}
            >
              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {onReportIncorrectLyrics && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowReportMenu(prev => !prev)}
                  className={`px-2 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1 transition-all ${
                    reportSubmitted
                      ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/35"
                      : "bg-white/5 hover:bg-rose-500/15 text-slate-300 hover:text-rose-200 border-white/10"
                  }`}
                  title="Report incorrect or mismatched lyrics"
                >
                  <Flag className="w-3 h-3" />
                  <span className="hidden md:inline">{reportSubmitted ? "Reported" : "Report"}</span>
                </button>
                {showReportMenu && (
                  <div className="absolute right-0 mt-1.5 w-48 rounded-xl bg-[#0b1222] border border-cyan-500/30 shadow-2xl p-1.5 z-40 space-y-0.5 text-left">
                    <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Report incorrect lyrics
                    </p>
                    {[
                      { id: "wrong_song", label: "Wrong song" },
                      { id: "wrong_language", label: "Wrong language / script" },
                      { id: "wrong_version", label: "Wrong version (live/remix)" },
                      { id: "out_of_sync", label: "Out of sync" },
                      { id: "missing_lyrics", label: "Missing lyrics" },
                      { id: "other", label: "Other issue" }
                    ].map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={async () => {
                          setShowReportMenu(false);
                          await onReportIncorrectLyrics(opt.id);
                          setReportSubmitted(true);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-200 hover:bg-cyan-500/20 hover:text-white transition-colors"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-white bg-white/5 hover:bg-white/15 rounded-xl transition-all"
                title="Hide Lyrics Panel"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Compact Lyrics Preview Card (Spotify-inspired, AuraBeat dark/neon identity) */}
        {!isExpanded && (
          <div className="relative z-10 px-4 sm:px-6 py-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-widest text-cyan-300">
                Lyrics Preview
              </h3>
              <button
                type="button"
                onClick={onToggleFullscreen}
                className="px-3 py-1 rounded-full bg-cyan-500/20 hover:bg-cyan-400 hover:text-slate-950 border border-cyan-400/35 text-cyan-100 text-[11px] font-bold transition-all"
              >
                Show Lyrics
              </button>
            </div>
            {lyricsState?.loading ? (
              <p className="text-xs text-cyan-200/75">Fetching synchronized lyrics...</p>
            ) : openingPreviewLines.length > 0 ? (
              <div className="space-y-1.5">
                {openingPreviewLines.map((txt, idx) => (
                  <p
                    key={idx}
                    className={`text-sm sm:text-base leading-snug font-semibold ${
                      idx === 0 ? "text-cyan-100" : "text-slate-300/80"
                    }`}
                  >
                    {txt}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                {lyricsState?.ambiguityDetected
                  ? "Multiple versions found; click expand to choose your preferred language."
                  : lyricsState?.instrumental
                    ? "Instrumental track."
                    : lyricsState?.message || "Lyrics unavailable for this track."}
              </p>
            )}
          </div>
        )}

        {/* Scrollable Complete Synchronized Lyrics Stage */}
        {isExpanded && (
          <div className="relative z-10">
            <div className="px-4 sm:px-6 pt-3 pb-1 flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-widest text-cyan-300/85">
                Lyrics Preview • {isSynced ? `${lines.filter(l => !l.isInstrumental).length} synced lines` : plainLines.length > 0 ? `${plainLines.length} lines (not synchronized)` : "Status"}
              </span>
            </div>
            <div className="h-72 sm:h-80">
              {renderLyricsBody(containerRef, activeLineRef, false)}
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          IMMERSIVE FULLSCREEN GLOWING CYAN/BLUE LYRICS THEATER (Reference Photo!)
          ===================================================================== */}
      {isFullscreen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 h-[100dvh] z-[100] bg-[#050914] text-white flex flex-col justify-between overflow-hidden animate-in fade-in duration-300">
          {/* Atmospheric blurred artwork glow background matching TV screenshot */}
          <div
            className="absolute inset-0 opacity-30 blur-xl md:blur-3xl scale-110 md:scale-125 pointer-events-none transition-opacity duration-700"
            style={{ backgroundImage: `url(${artworkUrl})`, backgroundSize: "cover", backgroundPosition: "center" }}
          />
          <div className="absolute inset-0 bg-gradient-to-br from-[#071127]/85 via-[#070b18]/80 to-[#03050c]/95 pointer-events-none" />
          <div className="absolute top-1/4 left-1/4 w-[420px] h-[420px] md:w-[560px] md:h-[560px] aura-glow-orb-cyan rounded-full pointer-events-none" />
          <div className="absolute bottom-1/4 right-1/4 w-[420px] h-[420px] md:w-[560px] md:h-[560px] aura-glow-orb-blue rounded-full pointer-events-none" />

          {/* Top Bar */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-10 pt-4 sm:pt-5 pb-3 border-b border-white/10">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full bg-cyan-500/20 border border-cyan-400/35 text-cyan-200 text-[11px] sm:text-xs font-bold shadow-[0_0_16px_rgba(34,211,238,0.25)] whitespace-nowrap max-w-full truncate">
                <Sparkles className="w-3.5 h-3.5 text-cyan-300 flex-shrink-0" />
                <span className="truncate">
                  {isSynced
                    ? `${timingModeLabel} • ${
                        playbackSource === "youtube"
                          ? "YouTube Full Player"
                          : playbackSource === "audio"
                            ? `Preview only — ${duration && duration <= 35 ? `${Math.round(duration)}s` : "15/30s"} (iTunes)`
                            : "AuraBeat Audio"
                      }`
                    : lyricsState?.found && plainLines.length > 0
                      ? "Plain Lyrics (not synchronized)"
                      : "AuraBeat Lyrics Stage"}
                </span>
              </span>
              {lyricsState?.variants?.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = (activeVariantIndex + 1) >= lyricsState.variants.length ? -1 : activeVariantIndex + 1;
                    if (onSelectVariant) onSelectVariant(nextIdx);
                  }}
                  className="px-2.5 sm:px-3 py-1 rounded-full bg-white/10 hover:bg-cyan-500/25 text-[11px] sm:text-xs font-bold text-cyan-200 border border-white/15 flex items-center gap-1.5 transition-all whitespace-nowrap"
                >
                  <Languages className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{activeVariantIndex === -1 ? "Switch Script" : "Default Script"}</span>
                </button>
              )}
              {isSynced && onSyncOffsetChange && (
                <div className="flex items-center gap-1 bg-white/5 border border-white/10 rounded-full px-2 py-1 text-[11px] sm:text-xs font-mono text-slate-300 whitespace-nowrap flex-shrink-0">
                  <button
                    type="button"
                    aria-label="Delay lyrics by 0.5 seconds"
                    onClick={() => onSyncOffsetChange(Number((syncOffset - 0.5).toFixed(1)))}
                    className="px-1.5 py-0.5 hover:text-cyan-300 font-bold cursor-pointer"
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    aria-label="Reset lyrics sync offset"
                    onClick={() => onSyncOffsetChange(0)}
                    className="text-cyan-300 cursor-pointer px-1"
                  >
                    {syncOffset === 0 ? "Sync 0.0s" : `${syncOffset > 0 ? "+" : ""}${syncOffset}s`}
                  </button>
                  <button
                    type="button"
                    aria-label="Advance lyrics by 0.5 seconds"
                    onClick={() => onSyncOffsetChange(Number((syncOffset + 0.5).toFixed(1)))}
                    className="px-1.5 py-0.5 hover:text-cyan-300 font-bold cursor-pointer"
                  >
                    +0.5s
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleFullscreen}
              className="px-3 sm:px-4 py-1.5 sm:py-2 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center gap-1.5 sm:gap-2 text-xs font-bold transition-all whitespace-nowrap flex-shrink-0"
            >
              <Minimize2 className="w-4 h-4 text-cyan-300 flex-shrink-0" />
              <span className="hidden sm:inline">Exit Fullscreen (Esc)</span>
              <span className="sm:hidden">Exit</span>
            </button>
          </div>

          {/* Center Massive Lyrics Display */}
          <div className="relative z-10 flex-1 min-h-0 max-w-5xl w-full mx-auto">
            {renderLyricsBody(fullscreenContainerRef, fullscreenActiveLineRef, true)}
          </div>

          {/* Bottom Bar: Bottom-Left Artwork + Track Info (matching photo!) + Playback Controls */}
          <div className="relative z-10 px-5 sm:px-10 py-5 bg-gradient-to-t from-black/85 via-black/60 to-transparent border-t border-white/10">
            <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
              {/* Left: Album Art + Song Title + Artist (Matches User TV Reference!) */}
              <div className="flex items-center gap-4 w-full md:w-1/3 min-w-0">
                <img
                  src={artworkUrl}
                  alt={track.title}
                  className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl object-cover shadow-[0_0_25px_rgba(34,211,238,0.3)] border border-cyan-400/25 flex-shrink-0"
                />
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-xl font-black text-white truncate drop-shadow">{track.title}</h2>
                  <p className="text-xs sm:text-sm text-cyan-200/80 font-medium truncate">{track.artist}</p>
                </div>
              </div>

              {/* Center: Scrubber + Play Controls */}
              <div className="w-full md:w-1/2 max-w-xl space-y-2">
                <div className="flex items-center gap-3 text-xs font-mono text-slate-300">
                  <span className="w-10 text-right">{formatTime(currentTime)}</span>
                  <input
                    type="range"
                    min="0"
                    max={duration && duration > 0 ? duration : 0}
                    step="0.5"
                    value={duration && duration > 0 ? Math.min(currentTime, duration) : 0}
                    disabled={!duration || duration <= 0}
                    onChange={(e) => onSeekToTime && onSeekToTime(parseFloat(e.target.value))}
                    className="w-full h-1.5 bg-white/15 accent-cyan-400 rounded-full cursor-pointer"
                  />
                  <span className="w-10">{duration && duration > 0 ? formatTime(duration) : "—"}</span>
                </div>

                <div className="flex items-center justify-center gap-5">
                  <button
                    onClick={onToggleShuffle}
                    className={`p-1.5 transition-colors ${isShuffle ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
                    title="Shuffle"
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>
                  <button onClick={onPrevTrack} className="p-2 text-white hover:text-cyan-300 transition-colors" title="Previous">
                    <SkipBack className="w-6 h-6 fill-current" />
                  </button>
                  <button
                    onClick={onTogglePlay}
                    className="w-12 h-12 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 flex items-center justify-center shadow-[0_0_24px_rgba(34,211,238,0.6)] hover:scale-105 active:scale-95 transition-all"
                    title={isPlaying ? "Pause" : "Play"}
                  >
                    {isPlaying ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current ml-0.5" />}
                  </button>
                  <button onClick={onNextTrack} className="p-2 text-white hover:text-cyan-300 transition-colors" title="Next">
                    <SkipForward className="w-6 h-6 fill-current" />
                  </button>
                  <button
                    onClick={onToggleRepeat}
                    className={`p-1.5 transition-colors ${isRepeat ? "text-cyan-300" : "text-slate-400 hover:text-white"}`}
                    title="Repeat"
                  >
                    <Repeat className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Right: Volume */}
              <div className="hidden md:flex items-center justify-end gap-2 w-1/4">
                <button onClick={onToggleMute} className="text-slate-300 hover:text-cyan-300">
                  {isMuted || volume === 0 ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={isMuted ? 0 : volume}
                  onChange={onVolumeChange}
                  className="w-24 h-1 bg-white/20 accent-cyan-400 rounded-full cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
