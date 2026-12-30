// client/src/components/DiscoveryHome.jsx
// Premium JOYSON VIBES home discovery experience — dark navy, cyan, electric blue & purple.
// Zero fabricated popularity counts, zero fake activity, zero heavy external images.
import React, { memo } from "react";
import {
  Sparkles,
  Play,
  Heart,
  Clock,
  Globe2,
  Shuffle,
  Search,
  Headphones,
  Compass,
  Sun,
  CloudRain,
  Wind,
  Zap,
  Brain,
  Music,
  Feather,
  Flame,
  History
} from "lucide-react";
import BrandLogo from "./BrandLogo.jsx";
import { getTimeGreeting } from "../utils/userLibrary.js";

export const MOOD_CARDS = [
  {
    id: "happy",
    title: "Happy",
    description: "Bright upbeat pop & feel-good rhythms",
    query: "happy upbeat feel good songs",
    gradient: "from-cyan-500/30 via-sky-600/20 to-[#0e1629]",
    border: "border-cyan-400/25 hover:border-cyan-300/60",
    accent: "text-cyan-300",
    iconKey: "sun",
    waveColor: "#22d3ee"
  },
  {
    id: "sad",
    title: "Sad",
    description: "Soulful ballads & reflective melodies",
    query: "emotional sad soulful ballads",
    gradient: "from-blue-600/30 via-indigo-700/20 to-[#0e1629]",
    border: "border-blue-400/25 hover:border-blue-300/60",
    accent: "text-blue-300",
    iconKey: "rain",
    waveColor: "#60a5fa"
  },
  {
    id: "romantic",
    title: "Romantic",
    description: "Warm love songs & timeless duets",
    query: "romantic love melodies",
    gradient: "from-fuchsia-500/28 via-rose-600/18 to-[#0e1629]",
    border: "border-fuchsia-400/25 hover:border-fuchsia-300/60",
    accent: "text-fuchsia-300",
    iconKey: "heart",
    waveColor: "#e879f9"
  },
  {
    id: "chill",
    title: "Chill",
    description: "Mellow lofi beats & laid-back grooves",
    query: "chill lofi beats relaxed vibe",
    gradient: "from-teal-500/28 via-cyan-700/18 to-[#0e1629]",
    border: "border-teal-400/25 hover:border-teal-300/60",
    accent: "text-teal-300",
    iconKey: "wind",
    waveColor: "#2dd4bf"
  },
  {
    id: "energetic",
    title: "Energetic",
    description: "High-voltage anthems to power you up",
    query: "high energy workout hype anthems",
    gradient: "from-sky-500/30 via-blue-600/22 to-[#0e1629]",
    border: "border-sky-400/25 hover:border-sky-300/60",
    accent: "text-sky-300",
    iconKey: "zap",
    waveColor: "#38bdf8"
  },
  {
    id: "focus",
    title: "Focus",
    description: "Calm instrumental flow for deep work",
    query: "deep focus study coding instrumental beats",
    gradient: "from-indigo-500/30 via-blue-700/20 to-[#0e1629]",
    border: "border-indigo-400/25 hover:border-indigo-300/60",
    accent: "text-indigo-300",
    iconKey: "brain",
    waveColor: "#818cf8"
  },
  {
    id: "party",
    title: "Party",
    description: "Dance-floor bangers & club energy",
    query: "high energy party dance club hits",
    gradient: "from-violet-500/32 via-purple-700/22 to-[#0e1629]",
    border: "border-violet-400/25 hover:border-violet-300/60",
    accent: "text-violet-300",
    iconKey: "flame",
    waveColor: "#a78bfa"
  },
  {
    id: "devotional",
    title: "Devotional",
    description: "Peaceful hymns, bhajans & spiritual calm",
    query: "devotional peaceful hymns bhajans spiritual",
    gradient: "from-amber-500/22 via-indigo-700/20 to-[#0e1629]",
    border: "border-amber-300/25 hover:border-amber-300/55",
    accent: "text-amber-200",
    iconKey: "music",
    waveColor: "#fcd34d"
  },
  {
    id: "relaxing",
    title: "Relaxing",
    description: "Soft acoustic peace to unwind",
    query: "calm relaxing acoustic peaceful songs",
    gradient: "from-emerald-500/24 via-cyan-700/18 to-[#0e1629]",
    border: "border-emerald-400/25 hover:border-emerald-300/55",
    accent: "text-emerald-300",
    iconKey: "feather",
    waveColor: "#6ee7b7"
  }
];

const MOOD_ICONS = {
  sun: Sun,
  rain: CloudRain,
  heart: Heart,
  wind: Wind,
  zap: Zap,
  brain: Brain,
  flame: Flame,
  music: Music,
  feather: Feather
};

const FALLBACK_ART =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='%230891b2'/><stop offset='100%' stop-color='%234f46e5'/></linearGradient></defs><rect width='100' height='100' rx='14' fill='url(%23g)'/><text x='50' y='62' text-anchor='middle' font-size='44' fill='white'>%E2%99%AA</text></svg>";

export function PlaylistSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading playlist tracks"
      className="w-full p-4 sm:p-6 rounded-3xl bg-[#0d1527]/80 border border-cyan-500/15 space-y-5"
    >
      <div className="flex items-center gap-4">
        <div className="w-20 h-20 sm:w-28 sm:h-28 rounded-2xl bg-white/[0.06] jv-shimmer flex-shrink-0" />
        <div className="flex-1 min-w-0 space-y-2.5">
          <div className="h-3 w-24 rounded-full bg-white/[0.06] jv-shimmer" />
          <div className="h-6 sm:h-8 w-2/3 max-w-xs rounded-xl bg-white/[0.08] jv-shimmer" />
          <div className="h-3 w-1/2 max-w-sm rounded-full bg-white/[0.05] jv-shimmer" />
        </div>
      </div>
      <div className="space-y-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.03]">
            <div className="w-10 h-10 rounded-lg bg-white/[0.06] jv-shimmer flex-shrink-0" />
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="h-3.5 w-1/2 rounded bg-white/[0.07] jv-shimmer" />
              <div className="h-2.5 w-1/3 rounded bg-white/[0.04] jv-shimmer" />
            </div>
            <div className="w-10 h-3 rounded bg-white/[0.05] jv-shimmer flex-shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

const CompactTrackCard = memo(function CompactTrackCard({ track, onPlay }) {
  return (
    <button
      type="button"
      onClick={() => onPlay(track)}
      className="group w-36 sm:w-40 flex-shrink-0 text-left p-2.5 rounded-2xl bg-[#0e1629]/85 hover:bg-[#15203b] border border-white/[0.06] hover:border-cyan-400/35 transition-all duration-200 focus-visible:outline-cyan-400"
    >
      <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-[#162038] mb-2">
        <img
          src={
            track.artworkUrl ||
            (track.youtubeVideoId ? `https://i.ytimg.com/vi/${track.youtubeVideoId}/hqdefault.jpg` : FALLBACK_ART)
          }
          alt={track.title}
          loading="lazy"
          decoding="async"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = FALLBACK_ART;
          }}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
        />
        <span
          aria-hidden="true"
          className="absolute right-2 bottom-2 w-8 h-8 rounded-full bg-gradient-to-br from-cyan-400 to-blue-500 text-slate-950 flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all duration-200"
        >
          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
        </span>
      </div>
      <p className="text-xs font-bold text-white truncate group-hover:text-cyan-300 transition-colors">
        {track.title}
      </p>
      <p className="text-[11px] text-slate-400 truncate mt-0.5">
        {track.artist || "Unknown Artist"}
      </p>
    </button>
  );
});

const DiscoveryHome = memo(function DiscoveryHome({
  user,
  moodInputText,
  setMoodInputText,
  loading,
  lastMood,
  selectedLang,
  languages,
  history,
  recentlyPlayed,
  likedSongs,
  userPlaylistsCount,
  curatedCollections,
  onMoodSubmit,
  onLanguageSelect,
  onOpenSearch,
  onPlayTrack,
  onOpenLibrary,
  onSelectCollection
}) {
  const greeting = getTimeGreeting();
  const firstName = user?.name ? user.name.trim().split(/\s+/)[0] : null;

  const scrollToMoods = () => {
    const el = document.getElementById("jv-explore-moods");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-6 w-full max-w-full min-w-0">
      {/* HERO / WELCOME SECTION */}
      <section
        aria-label="Welcome to JOYSON VIBES"
        className="relative overflow-hidden rounded-3xl border border-cyan-500/20 bg-gradient-to-br from-[#0e1933] via-[#0a1226] to-[#111230] p-5 sm:p-7 shadow-[0_14px_40px_rgba(0,0,0,0.45)]"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full aura-glow-orb-cyan" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 left-8 w-64 h-64 rounded-full aura-glow-orb-blue" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.05] border border-cyan-400/25 text-[11px] font-semibold text-cyan-200">
              <BrandLogo size={18} />
              <span>JOYSON VIBES</span>
              <span className="text-slate-500">•</span>
              <span className="text-slate-300">{greeting}{firstName ? `, ${firstName}` : ""}</span>
            </div>

            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-white leading-tight">
              Feel every mood.{" "}
              <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-300 bg-clip-text text-transparent">
                Live every beat.
              </span>
            </h1>

            <p className="text-xs sm:text-sm text-slate-300/90 max-w-xl leading-relaxed">
              Discover regional and global music by mood, explore 8+ languages, sing along with synchronized lyrics, and save your favourites — all free with no Spotify Premium required.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={scrollToMoods}
                className="min-h-[42px] px-5 py-2 rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-blue-500 hover:brightness-110 active:scale-[0.98] text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 shadow-[0_8px_24px_rgba(34,211,238,0.28)] transition-all cursor-pointer"
              >
                <Compass className="w-4 h-4" />
                <span>Explore Moods</span>
              </button>

              <button
                type="button"
                onClick={onOpenSearch}
                className="min-h-[42px] px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/15 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-2 transition-all cursor-pointer"
              >
                <Search className="w-4 h-4 text-cyan-300" />
                <span>Search Music</span>
              </button>
            </div>
          </div>

          {/* Honest personal library quick-stats (strictly real local counts) */}
          <div className="flex flex-row lg:flex-col gap-2 sm:gap-2.5 flex-wrap lg:min-w-[168px]">
            <button
              type="button"
              onClick={onOpenLibrary}
              className="flex-1 lg:flex-none px-3.5 py-2.5 rounded-2xl bg-[#070d1d]/80 hover:bg-[#101a33] border border-white/[0.07] hover:border-cyan-400/30 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <Heart className="w-3 h-3 text-cyan-300" />
                <span>Favourites</span>
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">{likedSongs.length}</div>
            </button>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="flex-1 lg:flex-none px-3.5 py-2.5 rounded-2xl bg-[#070d1d]/80 hover:bg-[#101a33] border border-white/[0.07] hover:border-violet-400/30 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <Headphones className="w-3 h-3 text-violet-300" />
                <span>Playlists</span>
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">{userPlaylistsCount}</div>
            </button>
            <div className="flex-1 lg:flex-none px-3.5 py-2.5 rounded-2xl bg-[#070d1d]/80 border border-white/[0.07] text-left">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <Clock className="w-3 h-3 text-sky-300" />
                <span>Recent Plays</span>
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">{recentlyPlayed.length}</div>
            </div>
          </div>
        </div>

        {/* Integrated AI Mood Studio Prompt */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (moodInputText.trim() && !loading) {
              onMoodSubmit(moodInputText.trim());
            }
          }}
          className="relative z-10 mt-5 flex flex-col sm:flex-row sm:items-center gap-2"
        >
          <div className="flex items-center gap-2.5 flex-1 min-w-0 bg-[#050914]/90 border border-cyan-500/25 focus-within:border-cyan-400/70 rounded-2xl px-3.5 py-2.5 transition-colors">
            <Sparkles className="w-4 h-4 text-cyan-400 flex-shrink-0" />
            <input
              type="text"
              aria-label="Describe your mood to generate a playlist"
              value={moodInputText}
              onChange={(e) => setMoodInputText(e.target.value)}
              placeholder="Describe how you feel (e.g. rainy evening acoustic drive)..."
              className="w-full min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2 justify-end flex-shrink-0">
            <button
              type="submit"
              disabled={loading || !moodInputText.trim()}
              className="min-h-[42px] px-5 py-2 rounded-2xl bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 disabled:opacity-45 text-slate-950 font-extrabold text-xs transition-all cursor-pointer"
            >
              Mix Vibe
            </button>
            <button
              type="button"
              disabled={loading}
              aria-label="Surprise me with a random mood"
              onClick={() => {
                const pick = MOOD_CARDS[Math.floor(Math.random() * MOOD_CARDS.length)];
                setMoodInputText(pick.query);
                onMoodSubmit(pick.query);
              }}
              className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-cyan-200 font-bold text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Surprise</span>
            </button>
          </div>
        </form>
      </section>

      {/* RECENTLY SELECTED MOODS (strictly real history) */}
      {history.length > 0 && (
        <section aria-label="Recently selected moods" className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
            <History className="w-3.5 h-3.5 text-cyan-300" />
            <span>Recently Selected Moods</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {history.slice(0, 8).map((item, idx) => (
              <button
                key={`${item}-${idx}`}
                type="button"
                disabled={loading}
                onClick={() => {
                  setMoodInputText(item);
                  onMoodSubmit(item, false);
                }}
                className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#0e1629] hover:bg-[#162340] border border-white/[0.08] hover:border-cyan-400/40 text-xs font-semibold text-slate-200 whitespace-nowrap flex-shrink-0 transition-colors cursor-pointer"
              >
                {item}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* EXPLORE MOODS (All 9 Visual Cards) */}
      <section id="jv-explore-moods" aria-label="Explore moods" className="space-y-3 scroll-mt-4">
        <div className="flex items-center justify-between px-1">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">Explore Moods</h2>
            <p className="text-xs text-slate-400">Pick a vibe to curate your next listening session</p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
          {MOOD_CARDS.map((card) => {
            const Icon = MOOD_ICONS[card.iconKey] || Music;
            const isActive = lastMood.toLowerCase() === card.query.toLowerCase();
            return (
              <button
                key={card.id}
                type="button"
                disabled={loading}
                onClick={() => {
                  setMoodInputText(card.query);
                  onMoodSubmit(card.query);
                }}
                className={`group relative overflow-hidden rounded-2xl p-3.5 sm:p-4 text-left bg-gradient-to-br ${card.gradient} border ${
                  isActive ? "border-cyan-300 ring-1 ring-cyan-300/40" : card.border
                } shadow-md hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 min-h-[104px] sm:min-h-[116px] flex flex-col justify-between cursor-pointer disabled:opacity-60`}
              >
                {/* Lightweight geometric soundwave artwork (zero external image cost) */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 120 40"
                  className="pointer-events-none absolute -bottom-1 right-0 w-24 sm:w-28 h-10 opacity-25 group-hover:opacity-45 transition-opacity"
                >
                  <path
                    d="M0 32 Q20 8, 40 24 T80 18 T120 26 L120 40 L0 40 Z"
                    fill={card.waveColor}
                  />
                </svg>

                <div className="relative z-10 flex items-center justify-between">
                  <div className={`w-8 h-8 rounded-xl bg-black/30 border border-white/10 flex items-center justify-center ${card.accent}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <span
                    aria-hidden="true"
                    className="w-7 h-7 rounded-full bg-white/10 group-hover:bg-cyan-400 text-white group-hover:text-slate-950 flex items-center justify-center transition-colors"
                  >
                    <Play className="w-3 h-3 fill-current ml-0.5" />
                  </span>
                </div>

                <div className="relative z-10 mt-2.5">
                  <h3 className="text-sm sm:text-base font-extrabold text-white leading-tight">
                    {card.title}
                  </h3>
                  <p className="text-[11px] text-slate-300/90 mt-0.5 line-clamp-2 leading-snug">
                    {card.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* LANGUAGE DISCOVERY */}
      <section aria-label="Language discovery" className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-cyan-300" />
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">Discover by Language</h2>
          </div>
          <span className="text-[11px] text-slate-400 hidden sm:inline">Paginated free catalog discovery</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {languages.map((lang) => {
            const active = selectedLang === lang.label;
            return (
              <button
                key={lang.label}
                type="button"
                disabled={loading}
                onClick={() => onLanguageSelect(lang.label)}
                className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 transition-all cursor-pointer active:scale-[0.98] ${
                  active
                    ? "bg-gradient-to-r from-cyan-500/25 to-blue-600/25 border-cyan-300/70 text-white shadow-[0_0_20px_rgba(34,211,238,0.18)]"
                    : "bg-[#0d1528] hover:bg-[#14203b] border-white/[0.07] hover:border-cyan-400/35 text-slate-200"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-base leading-none flex-shrink-0">{lang.emoji}</span>
                  <span className="text-xs sm:text-sm font-bold truncate">{lang.label}</span>
                </span>
                <Play className={`w-3.5 h-3.5 flex-shrink-0 ${active ? "text-cyan-300 fill-current" : "text-slate-500"}`} />
              </button>
            );
          })}
        </div>
      </section>

      {/* RECENTLY PLAYED (strictly real user plays) */}
      {recentlyPlayed.length > 0 && (
        <section aria-label="Recently played songs" className="space-y-3">
          <div className="flex items-center gap-2 px-1">
            <Clock className="w-4 h-4 text-sky-300" />
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">Recently Played</h2>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1.5 scrollbar-none">
            {recentlyPlayed.map((track, idx) => (
              <CompactTrackCard
                key={`${track.id || track.title}-${idx}`}
                track={track}
                onPlay={onPlayTrack}
              />
            ))}
          </div>
        </section>
      )}

      {/* PERSONAL FAVOURITES (strictly real liked songs) */}
      <section aria-label="Personal favourites" className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Heart className="w-4 h-4 text-cyan-300 fill-cyan-400/30" />
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">Your Favourites</h2>
          </div>
          {likedSongs.length > 0 && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="text-xs font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
            >
              View all ({likedSongs.length})
            </button>
          )}
        </div>

        {likedSongs.length > 0 ? (
          <div className="flex gap-3 overflow-x-auto pb-1.5 scrollbar-none">
            {likedSongs.slice(0, 12).map((track, idx) => (
              <CompactTrackCard
                key={`${track.id || track.title}-fav-${idx}`}
                track={track}
                onPlay={onPlayTrack}
              />
            ))}
          </div>
        ) : (
          <div className="p-4 rounded-2xl bg-[#0c1426]/80 border border-dashed border-white/10 text-xs text-slate-400 flex items-center gap-3">
            <Heart className="w-4 h-4 text-cyan-400/70 flex-shrink-0" />
            <span>Tap the heart icon on any song to save it to your personal favourites.</span>
          </div>
        )}
      </section>

      {/* CURATED REGIONAL & GLOBAL COLLECTIONS (honest, no fake numbers) */}
      <section aria-label="Curated collections" className="space-y-3">
        <div className="px-1">
          <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">Curated Collections</h2>
          <p className="text-xs text-slate-400">Hand-picked regional &amp; global starting points</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          {curatedCollections.map((col) => (
            <button
              key={col.id}
              type="button"
              onClick={() => onSelectCollection(col)}
              className="group p-3 rounded-2xl bg-[#0d1528] hover:bg-[#14203b] border border-white/[0.07] hover:border-cyan-400/35 text-left transition-all cursor-pointer active:scale-[0.98]"
            >
              <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${col.color} flex items-center justify-center text-lg shadow-md mb-2.5 group-hover:scale-105 transition-transform`}>
                {col.emoji}
              </div>
              <h3 className="text-xs sm:text-sm font-bold text-white truncate group-hover:text-cyan-300 transition-colors">
                {col.title}
              </h3>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">{col.desc}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
});

export default DiscoveryHome;
