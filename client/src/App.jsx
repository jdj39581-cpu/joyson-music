// src/App.jsx
import React, { useState, useEffect, useRef } from "react";
import Player from "./components/Player.jsx";
import AccountModal from "./components/AccountModal.jsx";
import { 
  Home, 
  Search, 
  Library, 
  Plus, 
  Heart, 
  Sparkles, 
  AlertCircle, 
  RefreshCw, 
  Smartphone, 
  QrCode, 
  X, 
  Copy, 
  Check, 
  ShieldCheck, 
  ChevronLeft, 
  ChevronRight, 
  Mic, 
  Flame,
  Globe2,
  Headphones,
  Music,
  FolderPlus,
  Play,
  Loader2,
  User,
  Shuffle
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

const HISTORY_KEY = "aurabeat_mood_history";
const PLAYLISTS_KEY = "aurabeat_user_playlists";

const AI_MOOD_PRESETS = [
  { label: "Deep Focus", emoji: "💻", text: "late night coding focus chill beats" },
  { label: "Workout Beast", emoji: "🔥", text: "high energy gym workout hype" },
  { label: "Cozy Lofi", emoji: "☕", text: "rainy afternoon coffee shop lofi beats" },
  { label: "Party Dance", emoji: "💃", text: "high energy party dance hits" },
  { label: "Night Drive", emoji: "🚗", text: "synthwave midnight drive songs" },
  { label: "Zen Peace", emoji: "🧘", text: "calm acoustic meditation and relaxation" },
  { label: "Feel Good", emoji: "☀️", text: "sunny happy vibes upbeat pop euphoria" },
  { label: "Romantic Feel", emoji: "❤️", text: "heartwarming romantic melodious songs" },
];

const SPOTIFY_PLAYLISTS = [
  { id: "kannada", title: "Kannada Superhits", desc: "Sandalwood Mass DJ Mix", emoji: "🟡", query: "Kannada", color: "from-amber-600 to-red-700", count: "30 tracks" },
  { id: "hindi", title: "Bollywood Party Hits", desc: "Top Hindi Club Remixes", emoji: "🇮🇳", query: "Hindi", spotifyId: "37i9dQZF1DX0XUfTFmNBRM", color: "from-orange-600 to-rose-700", count: "50 tracks" },
  { id: "konkani", title: "Konkani Coastal Baila", desc: "Goan & Mangalore Classics", emoji: "🌴", query: "Konkani", color: "from-emerald-600 to-teal-700", count: "20 tracks" },
  { id: "telugu", title: "Telugu Blockbusters", desc: "Tollywood High-Bass Mass", emoji: "🕺", query: "Telugu", color: "from-purple-600 to-pink-700", count: "18 tracks" },
  { id: "malayalam", title: "Malayalam Viral Beats", desc: "Mollywood Party Anthems", emoji: "🥥", query: "Malayalam", color: "from-teal-600 to-emerald-700", count: "14 tracks" },
  { id: "tamil", title: "Tamil Mass Kuthu", desc: "Kollywood Dance Bangers", emoji: "✨", query: "Tamil", color: "from-orange-600 to-red-700", count: "15 tracks" },
  { id: "punjabi", title: "Punjabi Trap Hits", desc: "Urban Punjabi Hip-Hop DJ", emoji: "👳", query: "Punjabi", color: "from-rose-600 to-amber-700", count: "15 tracks" },
  { id: "english", title: "Global Top 50", desc: "Official Billboard Top 50", emoji: "🇺🇸", query: "English", spotifyId: "37i9dQZEVXbMDoHDwVN2tF", color: "from-blue-600 to-indigo-700", count: "50 tracks" }
];

const SPOTIFY_BROWSE_TILES = [
  { title: "Today's Top Hits", query: "Top Hits 2024", spotifyId: "37i9dQZF1DXcBWIGoYBM5M", color: "from-emerald-600 to-teal-800", emoji: "🔥" },
  { title: "Global Top 50", query: "Global Top 50", spotifyId: "37i9dQZEVXbMDoHDwVN2tF", color: "from-blue-600 to-indigo-800", emoji: "🇺🇸" },
  { title: "Bollywood Butter", query: "Hindi", spotifyId: "37i9dQZF1DX0XUfTFmNBRM", color: "from-orange-600 to-rose-700", emoji: "🇮🇳" },
  { title: "Chill Hits", query: "Lo-Fi Chill Beats", spotifyId: "37i9dQZF1DX4WYpdgoIcn6", color: "from-indigo-600 to-purple-800", emoji: "🌙" },
  { title: "Viral 50 Worldwide", query: "Viral Hits Worldwide", color: "from-violet-600 to-purple-800", emoji: "🚀" },
  { title: "Kannada Mass & DJ", query: "Kannada", color: "from-amber-600 to-red-700", emoji: "🟡" },
  { title: "Konkani Coastal Baila", query: "Konkani", color: "from-teal-600 to-cyan-800", emoji: "🌴" },
  { title: "Tollywood Blockbusters", query: "Telugu", color: "from-purple-600 to-pink-700", emoji: "🕺" },
  { title: "Mollywood Chill & Beats", query: "Malayalam", color: "from-emerald-700 to-green-900", emoji: "🥥" },
  { title: "Kollywood Kuthu & Melody", query: "Tamil", color: "from-red-600 to-orange-700", emoji: "✨" },
  { title: "Punjabi Trap & Pop", query: "Punjabi", color: "from-pink-600 to-rose-700", emoji: "👳" },
  { title: "Lo-Fi Beats & Relax", query: "Lo-Fi Chill Beats", color: "from-indigo-600 to-purple-800", emoji: "🌙" },
  { title: "Phonk & Night Drive", query: "Phonk Drift", color: "from-zinc-700 to-neutral-900", emoji: "🏎️" },
  { title: "K-Pop ON! Worldwide", query: "K-Pop BTS Blackpink", color: "from-fuchsia-600 to-pink-700", emoji: "🇰🇷" },
  { title: "Latin Fiesta & Reggaeton", query: "Latin Reggaeton", color: "from-amber-600 to-orange-800", emoji: "💃" },
  { title: "Hip Hop & Rap Classics", query: "Hip Hop Rap", color: "from-slate-700 to-zinc-900", emoji: "🎧" },
  { title: "EDM Festival Club Mix", query: "EDM Club Party Dance", color: "from-cyan-600 to-blue-800", emoji: "⚡" },
  { title: "Rock & Heavy Power", query: "Rock Legends", color: "from-rose-800 to-red-950", emoji: "🎸" },
  { title: "Romantic Melodies", query: "Romantic Love Songs", color: "from-rose-600 to-red-800", emoji: "❤️" },
  { title: "All-Time Classics 80s 90s", query: "80s 90s Golden Hits", color: "from-amber-700 to-yellow-800", emoji: "⭐" },
  { title: "Workout & Gym Motivation", query: "Workout Motivation Beast", color: "from-orange-700 to-red-900", emoji: "💪" },
  { title: "Anime & Gaming Soundtracks", query: "Anime Gaming OST", color: "from-purple-700 to-indigo-900", emoji: "🎮" },
  { title: "Acoustic & Unplugged", query: "Acoustic Unplugged Coffee", color: "from-stone-600 to-amber-900", emoji: "🌾" }
];

const LANGUAGES = [
  { label: "Kannada", emoji: "🟡" },
  { label: "Hindi", emoji: "🇮🇳" },
  { label: "Konkani", emoji: "🌴" },
  { label: "Telugu", emoji: "🕺" },
  { label: "Malayalam", emoji: "🥥" },
  { label: "Tamil", emoji: "✨" },
  { label: "Punjabi", emoji: "👳" },
  { label: "English", emoji: "🇺🇸" }
];

function SpotifyIcon({ className = "w-4 h-4" }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.503 17.308c-.215.353-.674.464-1.027.249-2.812-1.718-6.353-2.107-10.523-1.155-.403.092-.803-.16-.895-.563-.092-.403.16-.803.563-.895 4.571-1.044 8.487-.601 11.633 1.337.353.215.464.674.249 1.027zm1.468-3.264c-.27.44-.847.579-1.287.31-3.218-1.977-8.125-2.55-11.933-1.393-.496.15-1.024-.134-1.174-.63-.15-.496.134-1.024.63-1.174 4.354-1.321 9.775-.681 13.454 1.58.44.27.579.847.31 1.287zm.127-3.397C15.244 8.354 8.903 8.14 5.234 9.254c-.59.18-1.218-.158-1.398-.748-.18-.59.158-1.218.748-1.398 4.225-1.283 11.233-1.036 15.688 1.608.53.315.705 1.004.39 1.534-.315.53-1.004.705-1.534.39z"/>
    </svg>
  );
}

export default function App() {
  const [playlist, setPlaylist] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [lastMood, setLastMood] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedLang, setSelectedLang] = useState(null);
  const [selectedSidebarId, setSelectedSidebarId] = useState("kannada");
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [mobileUrl, setMobileUrl] = useState("http://192.168.1.105:5173");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [activeTab, setActiveTab] = useState("home"); // "home" | "search" | "library"
  const [isListening, setIsListening] = useState(false);

  // User Custom Playlists State
  const [userPlaylists, setUserPlaylists] = useState(() => {
    try {
      const saved = localStorage.getItem(PLAYLISTS_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  const [showCreatePlaylistModal, setShowCreatePlaylistModal] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [newPlaylistDesc, setNewPlaylistDesc] = useState("");

  // AuraBeat User Account & Preferences State (Independent from Spotify!)
  const [user, setUser] = useState(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [googleFullOAuthEnabled, setGoogleFullOAuthEnabled] = useState(false);
  const [googleRedirectUri, setGoogleRedirectUri] = useState("");
  const [googleAuthError, setGoogleAuthError] = useState(null);
  const [googleLinkPending, setGoogleLinkPending] = useState(null);
  const [autoShowLyrics, setAutoShowLyrics] = useState(true);
  const [moodInputText, setMoodInputText] = useState("");

  // Independent Spotify OAuth Connection & Playlists State (Stored securely on server)
  const [spotifyStatus, setSpotifyStatus] = useState({ connected: false, profile: null, hasPremium: false });
  const [spotifyUserPlaylists, setSpotifyUserPlaylists] = useState([]);
  const [spotifySavedAlbums, setSpotifySavedAlbums] = useState([]);
  const [showSpotifyModal, setShowSpotifyModal] = useState(false);
  const [spotifyImportUrl, setSpotifyImportUrl] = useState("");
  const [importingSpotify, setImportingSpotify] = useState(false);
  const [spotifyImportError, setSpotifyImportError] = useState(null);
  const [spotifySyncError, setSpotifySyncError] = useState(null);
  const [syncingSpotify, setSyncingSpotify] = useState(false);
  const [copiedRedirectUri, setCopiedRedirectUri] = useState(false);

  const fetchSpotifyPlaylists = async (forceRefresh = false) => {
    setSyncingSpotify(true);
    setSpotifySyncError(null);
    try {
      const url = forceRefresh ? "/api/spotify/user-playlists?refresh=1" : "/api/spotify/user-playlists";
      const [plRes, albRes] = await Promise.all([
        fetch(url, { credentials: "include" }),
        fetch("/api/spotify/saved-albums", { credentials: "include" }).catch(() => null)
      ]);
      const data = await plRes.json().catch(() => ({}));
      if (!plRes.ok) {
        if (plRes.status === 401 && data.code === "SPOTIFY_TOKEN_EXPIRED") {
          setSpotifyStatus({ connected: false, profile: null, hasPremium: false });
          setSpotifyUserPlaylists([]);
          setSpotifySavedAlbums([]);
        }
        setSpotifySyncError(data.error || "Could not load Spotify playlists.");
        return;
      }
      setSpotifyUserPlaylists(data.playlists || []);
      if (albRes && albRes.ok) {
        const albData = await albRes.json().catch(() => ({}));
        setSpotifySavedAlbums(albData.albums || []);
      }
    } catch (err) {
      setSpotifySyncError("Network error while syncing Spotify playlists.");
    } finally {
      setSyncingSpotify(false);
    }
  };

  const refreshAuthAndSpotifySession = async () => {
    try {
      const res = await fetch("/api/auth/me", { credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setUser(data.user || null);
      setGoogleOAuthEnabled(Boolean(data.googleOAuthEnabled));
      setGoogleFullOAuthEnabled(Boolean(data.googleFullOAuthEnabled));
      setGoogleRedirectUri(data.googleRedirectUri || "");

      if (data.user?.preferences) {
        if (typeof data.user.preferences.autoShowLyrics === "boolean") {
          setAutoShowLyrics(data.user.preferences.autoShowLyrics);
        }
        if (data.user.preferences.preferredLanguage && !selectedLang) {
          setSelectedLang(data.user.preferences.preferredLanguage);
        }
        if (Array.isArray(data.user.preferences.moodHistory) && data.user.preferences.moodHistory.length > 0) {
          setHistory(data.user.preferences.moodHistory);
        }
      }

      const sp = data.spotify || { connected: false, profile: null, hasPremium: false };
      setSpotifyStatus(sp);
      if (sp.connected) {
        await fetchSpotifyPlaylists(false);
      } else {
        setSpotifyUserPlaylists([]);
        setSpotifySavedAlbums([]);
      }
    } catch (err) {}
  };

  // Load initial user session + handle OAuth redirect hashes/errors
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const spErr = params.get("spotify_error");
    const gErr = params.get("google_error");
    const gLinkToken = params.get("google_link_token");
    const gLinkEmail = params.get("google_link_email");
    if (spErr) {
      setSpotifySyncError(spErr);
      setShowSpotifyModal(true);
    }
    if (gErr) {
      setGoogleAuthError(gErr);
      setShowAccountModal(true);
    }
    if (gLinkToken && gLinkEmail) {
      setGoogleLinkPending({ linkToken: gLinkToken, email: gLinkEmail });
      setShowAccountModal(true);
    }

    const hash = window.location.hash;
    const justConnectedSpotify = hash.includes("spotify_connected=1");
    const justSignedInGoogle = hash.includes("google_signed_in=1");

    if (spErr || gErr || gLinkToken || justConnectedSpotify || justSignedInGoogle) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (justConnectedSpotify) {
      setActiveTab("library");
    }
    if (justSignedInGoogle) {
      setActiveTab("home");
    }

    refreshAuthAndSpotifySession();
  }, []);

  const handleAuthSuccess = async () => {
    await refreshAuthAndSpotifySession();
    setShowAccountModal(false);
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    setUser(null);
    await refreshAuthAndSpotifySession();
    setShowAccountModal(false);
  };

  const handleUpdatePreferences = async (patch) => {
    if (typeof patch.autoShowLyrics === "boolean") {
      setAutoShowLyrics(patch.autoShowLyrics);
    }
    if (!user) return;
    try {
      const res = await fetch("/api/auth/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(patch)
      });
      if (res.ok) {
        const data = await res.json();
        setUser(prev => (prev ? { ...prev, preferences: data.preferences } : prev));
      }
    } catch (e) {}
  };

  const handleSelectSpotifyPlaylistObj = async (spPlaylist) => {
    if (!spPlaylist) return;
    setSelectedSidebarId(spPlaylist.id);
    setLoading(true);
    setError(null);
    setActiveTab("home");

    try {
      const endpoint = spPlaylist.isSavedTracks
        ? "/api/spotify/saved-tracks"
        : `/api/spotify/playlist/${spPlaylist.spotifyPlaylistId || spPlaylist.id.replace("spotify_", "")}`;
      const res = await fetch(endpoint, { credentials: "include" });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to load Spotify playlist songs.");
      }
      const data = await res.json();
      if (data.playlist) {
        setPlaylist({
          mood: data.playlist.title,
          vibeTitle: data.playlist.title,
          vibeDescription: data.playlist.description || "Personal Spotify Playlist",
          emoji: data.playlist.emoji || "🟢",
          genre: "Official Spotify Hits",
          energy: `${data.playlist.tracks?.length || 0} Real Tracks`,
          colorTheme: ["#06b6d4", "#1ed760"],
          artworkUrl: data.playlist.artworkUrl || spPlaylist.artworkUrl,
          owner: data.playlist.owner || spPlaylist.owner,
          spotifyUrl: data.playlist.spotifyUrl || spPlaylist.spotifyUrl,
          tracks: data.playlist.tracks || [],
          isSpotify: true,
          id: data.playlist.id
        });
      }
    } catch (err) {
      setError(err.message || "Could not load Spotify playlist.");
    } finally {
      setLoading(false);
    }
  };

  const handleSavePlaylistToSpotify = async ({ name, description, tracks }) => {
    try {
      const res = await fetch("/api/spotify/playlists/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name, description, tracks })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || "Spotify rejected playlist save." };
      }
      await fetchSpotifyPlaylists();
      return data;
    } catch (err) {
      return { success: false, error: "Network error saving playlist to Spotify." };
    }
  };

  const handleImportSpotifyPlaylist = async (e, overrideUrl) => {
    e?.preventDefault();
    const targetUrl = (overrideUrl || spotifyImportUrl).trim();
    if (!targetUrl || importingSpotify) return;

    setImportingSpotify(true);
    setSpotifyImportError(null);

    try {
      const res = await fetch("/api/spotify/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ url: targetUrl })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to import Spotify playlist.");
      }

      const data = await res.json();
      if (data.playlist) {
        const updated = [data.playlist, ...userPlaylists.filter(p => p.id !== data.playlist.id)];
        saveUserPlaylists(updated);
        setSpotifyImportUrl("");
        setShowSpotifyModal(false);
        handleSelectCustomPlaylist(data.playlist);
      }
    } catch (err) {
      setSpotifyImportError(err.message || "Could not import playlist. Check the URL and try again.");
    } finally {
      setImportingSpotify(false);
    }
  };

  const handleDisconnectSpotify = async () => {
    try {
      await fetch("/api/spotify/disconnect", { method: "POST", credentials: "include" });
    } catch (e) {}
    setSpotifyStatus({ connected: false, profile: null, hasPremium: false });
    setSpotifyUserPlaylists([]);
    setSpotifySavedAlbums([]);
    setSpotifySyncError(null);
    setShowSpotifyModal(false);
  };

  // Universal Live Search + Spotify Catalog Search State
  const [searchResults, setSearchResults] = useState([]);
  const [spotifyCatalogResults, setSpotifyCatalogResults] = useState({ tracks: [], artists: [], albums: [] });
  const [searching, setSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const searchContainerRef = useRef(null);

  // Debounced Universal Search across YouTube, Spotify & 100M+ global catalog
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || q.length < 2) {
      setSearchResults([]);
      setSpotifyCatalogResults({ tracks: [], artists: [], albums: [] });
      setSearching(false);
      setShowSearchDropdown(false);
      return;
    }

    setSearching(true);
    setShowSearchDropdown(true);

    const timer = setTimeout(() => {
      Promise.all([
        fetch(`/api/search?q=${encodeURIComponent(q)}`).then(r => r.json()).catch(() => ({ results: [] })),
        fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`, { credentials: "include" }).then(r => r.ok ? r.json() : { tracks: [], artists: [], albums: [] }).catch(() => ({ tracks: [], artists: [], albums: [] }))
      ])
        .then(([uni, spCat]) => {
          setSearchResults(uni.results || []);
          setSpotifyCatalogResults({
            tracks: spCat.tracks || [],
            artists: spCat.artists || [],
            albums: spCat.albums || []
          });
        })
        .finally(() => setSearching(false));
    }, 280);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Click outside listener to dismiss live search dropdown
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target)) {
        setShowSearchDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSelectSearchResultSong = (track) => {
    const others = searchResults.filter(t => (t.title || '').toLowerCase() !== (track.title || '').toLowerCase());
    setPlaylist({
      mood: track.title,
      vibeTitle: track.title,
      vibeDescription: `Worldwide track by ${track.artist} • 100% Free & Ad-Free`,
      emoji: "🎵✨",
      genre: "Worldwide Master Stream",
      energy: "98% High Energy",
      colorTheme: ["#1ed760", "#121212"],
      spotifyUrl: track.spotifyUrl || `https://open.spotify.com/search/${encodeURIComponent(track.title + ' ' + track.artist)}`,
      tracks: [track, ...others]
    });
    setShowSearchDropdown(false);
    setActiveTab("home");
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem(HISTORY_KEY);
      if (saved) setHistory(JSON.parse(saved));
    } catch (e) {}

    fetch("/api/network-info")
      .then(res => res.json())
      .then(data => {
        if (data.mobileUrl) setMobileUrl(data.mobileUrl);
      })
      .catch(() => {});

    // Initial default load
    handleMoodSubmit("Kannada", false);
  }, []);

  const saveToHistory = (moodText) => {
    try {
      const updated = [moodText, ...history.filter(m => m.toLowerCase() !== moodText.toLowerCase())].slice(0, 8);
      setHistory(updated);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
      if (user) {
        handleUpdatePreferences({ moodHistory: updated });
      }
    } catch (e) {}
  };

  const saveUserPlaylists = (updated) => {
    setUserPlaylists(updated);
    try {
      localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(updated));
    } catch (e) {}
  };

  const handleCreatePlaylist = (e) => {
    e?.preventDefault();
    const title = newPlaylistTitle.trim() || `My Playlist #${userPlaylists.length + 1}`;
    const newPl = {
      id: `custom_${Date.now()}`,
      title,
      description: newPlaylistDesc.trim() || "Created on AuraBeat Spotify",
      emoji: "🎵",
      color: "from-cyan-600 to-slate-900",
      tracks: []
    };
    const updated = [newPl, ...userPlaylists];
    saveUserPlaylists(updated);
    setNewPlaylistTitle("");
    setNewPlaylistDesc("");
    setShowCreatePlaylistModal(false);
    handleSelectCustomPlaylist(newPl);
  };

  const handleSelectCustomPlaylist = (customPl) => {
    if (customPl.isSpotify || customPl.spotifyPlaylistId) {
      return handleSelectSpotifyPlaylistObj(customPl);
    }
    setSelectedSidebarId(customPl.id);
    setActiveTab("home");
    setPlaylist({
      mood: customPl.title,
      vibeTitle: customPl.title,
      vibeDescription: customPl.description || "Your custom playlist",
      emoji: customPl.emoji || "🎵",
      genre: "Custom Playlist",
      energy: `${customPl.tracks?.length || 0} songs`,
      colorTheme: ["#06b6d4", "#121212"],
      artworkUrl: customPl.artworkUrl,
      spotifyUrl: customPl.spotifyUrl || `https://open.spotify.com/search/${encodeURIComponent(customPl.title)}`,
      tracks: customPl.tracks || []
    });
  };

  const handleSelectSpotifyOfficialPlaylist = async (spotifyId, defaultTitle) => {
    setSelectedSidebarId(`spotify_${spotifyId}`);
    setLoading(true);
    setError(null);
    setActiveTab("home");

    try {
      const res = await fetch(`/api/spotify/playlist/${spotifyId}`, { credentials: "include" });
      if (!res.ok) {
        throw new Error("Failed to load Spotify playlist");
      }
      const data = await res.json();
      if (data.playlist) {
        setPlaylist({
          mood: data.playlist.title,
          vibeTitle: data.playlist.title,
          vibeDescription: data.playlist.description || "Official Spotify Playlist",
          emoji: "🟢",
          genre: "Official Spotify Hits",
          energy: `${data.playlist.tracks?.length || 0} Real Tracks`,
          colorTheme: ["#06b6d4", "#1ed760"],
          artworkUrl: data.playlist.artworkUrl,
          owner: data.playlist.owner,
          spotifyUrl: data.playlist.spotifyUrl || `https://open.spotify.com/playlist/${spotifyId}`,
          tracks: data.playlist.tracks || [],
          isSpotify: true,
          id: data.playlist.id
        });
      }
    } catch (e) {
      handleMoodSubmit(defaultTitle || "Top Hits");
    } finally {
      setLoading(false);
    }
  };

  const handleAddTrackToPlaylist = (playlistId, track) => {
    let targetTitle = "Playlist";
    const updated = userPlaylists.map(pl => {
      if (pl.id === playlistId) {
        targetTitle = pl.title;
        const exists = pl.tracks.some(t => t.title.toLowerCase() === track.title.toLowerCase());
        if (exists) return pl;
        return { ...pl, tracks: [track, ...pl.tracks] };
      }
      return pl;
    });
    saveUserPlaylists(updated);
    if (selectedSidebarId === playlistId) {
      setPlaylist(prev => prev ? { ...prev, tracks: [track, ...(prev.tracks || []).filter(t => t.title.toLowerCase() !== track.title.toLowerCase())] } : prev);
    }
  };

  const handleMoodSubmit = async (mood, shouldSaveHistory = true) => {
    setLoading(true);
    setError(null);
    setLastMood(mood);
    setActiveTab("home");

    try {
      const response = await fetch("/api/playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mood }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to fetch playlist");
      }

      const data = await response.json();
      setPlaylist(data);
      if (shouldSaveHistory) {
        saveToHistory(mood);
      }
    } catch (e) {
      setError(e.message || "Could not generate playlist. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleSearchSubmit = (e) => {
    e?.preventDefault();
    if (!searchQuery.trim() || loading) return;
    const finalQuery = selectedLang && !searchQuery.toLowerCase().includes(selectedLang.toLowerCase())
      ? `${searchQuery.trim()} in ${selectedLang}`
      : searchQuery.trim();
    handleMoodSubmit(finalQuery);
  };

  const handleLanguageSelect = (langLabel) => {
    if (selectedLang === langLabel) {
      setSelectedLang(null);
      handleMoodSubmit("Top Hits");
    } else {
      setSelectedLang(langLabel);
      setSearchQuery("");
      handleMoodSubmit(langLabel);
    }
  };

  const handleVoiceSearch = () => {
    if (!("SpeechRecognition" in window) && !("webkitSpeechRecognition" in window)) {
      alert("Speech recognition is not supported in this browser. Please type your query.");
      return;
    }

    try {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      const recognizer = new SpeechRecognition();
      recognizer.lang = "en-US";
      recognizer.interimResults = false;

      recognizer.onstart = () => setIsListening(true);
      recognizer.onend = () => setIsListening(false);
      recognizer.onerror = () => setIsListening(false);

      recognizer.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        setSearchQuery(transcript);
        setIsListening(false);
        if (transcript.trim()) {
          handleMoodSubmit(transcript.trim());
        }
      };

      recognizer.start();
    } catch (err) {
      setIsListening(false);
    }
  };

  const handleCopyMobileUrl = () => {
    navigator.clipboard.writeText(mobileUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <div className="h-screen w-full max-w-full bg-[#060914] text-white flex flex-col overflow-hidden font-sans selection:bg-cyan-400 selection:text-slate-950">
      {/* Create Playlist Modal */}
      {showCreatePlaylistModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-[#282828] border border-[#3e3e3e] rounded-2xl p-6 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#3e3e3e]">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <FolderPlus className="w-5 h-5 text-[#1ed760]" />
                <span>Create New Playlist</span>
              </h3>
              <button onClick={() => setShowCreatePlaylistModal(false)} className="text-[#b3b3b3] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePlaylist} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#b3b3b3]">Playlist Name</label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={newPlaylistTitle}
                  onChange={(e) => setNewPlaylistTitle(e.target.value)}
                  placeholder={`My Playlist #${userPlaylists.length + 1}`}
                  className="w-full mt-1 px-3 py-2 bg-[#181818] border border-[#3e3e3e] rounded-lg text-sm text-white focus:outline-none focus:border-[#1ed760]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#b3b3b3]">Description (optional)</label>
                <input
                  type="text"
                  value={newPlaylistDesc}
                  onChange={(e) => setNewPlaylistDesc(e.target.value)}
                  placeholder="Give your playlist a vibe description..."
                  className="w-full mt-1 px-3 py-2 bg-[#181818] border border-[#3e3e3e] rounded-lg text-sm text-white focus:outline-none focus:border-[#1ed760]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePlaylistModal(false)}
                  className="px-4 py-2 rounded-full text-xs font-bold text-[#b3b3b3] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-full text-xs font-bold bg-[#1ed760] text-black hover:scale-105 transition-all shadow-md"
                >
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AuraBeat Account Modal (Email/Password + Optional Google Sign-In, Independent of Spotify) */}
      <AccountModal
        isOpen={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        user={user}
        spotifyStatus={spotifyStatus}
        googleOAuthEnabled={googleOAuthEnabled}
        googleFullOAuthEnabled={googleFullOAuthEnabled}
        googleRedirectUri={googleRedirectUri}
        googleAuthError={googleAuthError}
        googleLinkPending={googleLinkPending}
        onClearGooglePending={() => {
          setGoogleAuthError(null);
          setGoogleLinkPending(null);
        }}
        onAuthSuccess={handleAuthSuccess}
        onLogout={handleLogout}
        onUpdatePreferences={handleUpdatePreferences}
        onDisconnectSpotify={handleDisconnectSpotify}
        onOpenSpotifyModal={() => {
          setShowAccountModal(false);
          setShowSpotifyModal(true);
        }}
      />

      {/* Connect Spotify Account & Import Playlist Modal */}
      {showSpotifyModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-[#181818] border border-[#282828] rounded-3xl p-5 sm:p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto scrollbar-thin shadow-2xl space-y-4 relative">
            <div className="flex items-center justify-between pb-3 border-b border-[#282828]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#1ed760] text-black flex items-center justify-center shadow-lg shadow-[#1ed760]/20 flex-shrink-0">
                  <SpotifyIcon className="w-4 h-4 fill-black" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Spotify Account & Playlists</h3>
                  <p className="text-[11px] text-[#b3b3b3]">Connect your account or import any Spotify playlist</p>
                </div>
              </div>
              <button 
                onClick={() => setShowSpotifyModal(false)} 
                className="p-1.5 text-[#b3b3b3] hover:text-white bg-[#242424] hover:bg-[#2e2e2e] rounded-xl transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* SECTION 1: Direct Spotify Playlist URL Importer (Instant & Works 100% Without Any Dashboard Setup) */}
            <div className="p-4 bg-[#242424] rounded-2xl border border-[#1ed760]/30 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#1ed760]" />
                  <span>Instant Playlist Import (Zero Setup)</span>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#1ed760]/20 text-[#1ed760] font-bold border border-[#1ed760]/30">
                  100% Free
                </span>
              </div>
              <p className="text-[11px] text-[#b3b3b3]">
                Paste any Spotify playlist link below to import all songs, artwork, and lyrics instantly into AuraBeat:
              </p>

              <form onSubmit={handleImportSpotifyPlaylist} className="space-y-3">
                <input
                  type="text"
                  value={spotifyImportUrl}
                  onChange={(e) => setSpotifyImportUrl(e.target.value)}
                  placeholder="https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"
                  className="w-full px-3.5 py-2.5 bg-[#181818] border border-[#3e3e3e] focus:border-[#1ed760] rounded-xl text-xs text-white placeholder-[#757575] focus:outline-none transition-all"
                />

                {spotifyImportError && (
                  <p className="text-xs text-red-400 bg-red-950/50 p-2 rounded-lg border border-red-900/50">
                    {spotifyImportError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={importingSpotify || !spotifyImportUrl.trim()}
                  className="w-full py-2.5 px-4 bg-[#1ed760] hover:bg-[#1fdf64] disabled:opacity-50 text-black font-extrabold rounded-full text-xs flex items-center justify-center gap-2 shadow-md hover:scale-[1.01] active:scale-95 transition-all"
                >
                  {importingSpotify ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-black" />
                      <span>Importing Spotify Tracks & Artwork...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 text-black stroke-[3]" />
                      <span>Import Playlist to Library</span>
                    </>
                  )}
                </button>
              </form>

              {/* Quick 1-Click Popular Spotify Playlist Pills */}
              <div className="pt-2 border-t border-white/5 space-y-1.5">
                <span className="text-[10px] font-bold text-[#888] uppercase tracking-wider">Or try 1-click popular playlists:</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { name: "🔥 Today's Top Hits", url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" },
                    { name: "🌍 Global Top 50", url: "https://open.spotify.com/playlist/37i9dQZEVXbMDoHDwVN2tF" },
                    { name: "🇮🇳 Bollywood Hits", url: "https://open.spotify.com/playlist/37i9dQZF1DX0XUfTFmNBRM" },
                    { name: "🟡 Kannada Mass", url: "https://open.spotify.com/playlist/37i9dQZF1DX6Thddij2336" }
                  ].map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={importingSpotify}
                      onClick={() => {
                        setSpotifyImportUrl(preset.url);
                        handleImportSpotifyPlaylist(null, preset.url);
                      }}
                      className="px-2.5 py-1 bg-[#181818] hover:bg-[#282828] border border-white/10 hover:border-[#1ed760]/50 rounded-full text-[11px] font-bold text-white transition-all disabled:opacity-50"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* SECTION 2: Official Spotify Account OAuth Connection */}
            <div className="p-4 bg-[#161c2e] rounded-2xl border border-cyan-500/20 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white uppercase tracking-wider">Official Spotify Account Login</span>
                {spotifyStatus.connected ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 font-bold border border-cyan-400/30 flex items-center gap-1">
                    <Check className="w-3 h-3" /> Connected
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-[#b3b3b3] font-bold">
                    OAuth 2.0
                  </span>
                )}
              </div>

              {spotifySyncError && (
                <div className="p-2.5 bg-red-950/60 border border-red-800/70 rounded-xl text-xs text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                  <span>{spotifySyncError}</span>
                </div>
              )}

              {spotifyStatus.connected && spotifyStatus.profile ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    {spotifyStatus.profile.avatarUrl ? (
                      <img src={spotifyStatus.profile.avatarUrl} alt={spotifyStatus.profile.displayName} className="w-12 h-12 rounded-full object-cover border border-cyan-400" />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 font-extrabold text-base flex items-center justify-center">
                        {spotifyStatus.profile.displayName?.[0]?.toUpperCase() || "S"}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-white truncate">{spotifyStatus.profile.displayName || "Spotify User"}</p>
                      <p className="text-xs text-[#b3b3b3] truncate">
                        {spotifyStatus.profile.email || (spotifyStatus.profile.followers ? `${spotifyStatus.profile.followers} followers` : "Spotify Account")} •{" "}
                        <span className={spotifyStatus.hasPremium ? "text-cyan-300 font-bold" : "text-amber-300 font-semibold"}>
                          {(spotifyStatus.profile.product || "free").toUpperCase()}
                        </span>
                      </p>
                    </div>
                  </div>

                  {!spotifyStatus.hasPremium && (
                    <p className="text-[11px] text-amber-200/90 bg-amber-950/40 border border-amber-500/20 rounded-xl p-2.5">
                      Spotify Free account connected: all your real Spotify playlists & saved tracks are loaded, and full playback streams smoothly through the AuraBeat Audio Engine with synced lyrics (Spotify Web Playback SDK requires Spotify Premium).
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    <button
                      type="button"
                      disabled={syncingSpotify}
                      onClick={() => fetchSpotifyPlaylists(true)}
                      className="px-3 py-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-cyan-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingSpotify ? "animate-spin" : ""}`} />
                      <span>{syncingSpotify ? "Refreshing..." : `Refresh Playlists (${spotifyUserPlaylists.length})`}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnectSpotify}
                      className="px-3 py-1.5 bg-red-950/60 hover:bg-red-900 border border-red-800 text-red-300 rounded-lg text-xs font-bold transition-all"
                    >
                      Disconnect Spotify
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-[#b3b3b3] leading-relaxed">
                    Securely authorize your Spotify account using official OAuth 2.0 (tokens are stored securely on the server with automatic refresh).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const isLocal = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
                      window.location.href = isLocal
                        ? `/api/spotify/login?redirect_uri=${encodeURIComponent(`${window.location.origin}/api/spotify/callback`)}`
                        : "/api/spotify/login";
                    }}
                    className="w-full py-2.5 px-4 bg-gradient-to-r from-[#1ed760] to-cyan-400 hover:brightness-110 text-slate-950 font-extrabold rounded-full text-xs flex items-center justify-center gap-2 shadow-lg hover:scale-[1.01] active:scale-95 transition-all"
                  >
                    <SpotifyIcon className="w-4 h-4 fill-slate-950" />
                    <span>Connect Official Spotify Account</span>
                  </button>

                  {/* Callback URI setup helper */}
                  <div className="p-3 bg-[#0f1422] rounded-xl border border-amber-500/30 text-left space-y-2">
                    <div className="flex items-center gap-1.5 text-amber-400 font-bold text-xs">
                      <AlertCircle className="w-4 h-4 flex-shrink-0" />
                      <span>Spotify Developer Dashboard Checklist</span>
                    </div>
                    <p className="text-[11px] text-[#b3b3b3] leading-normal">
                      1. Add this exact Callback URL in <b>Spotify Developer Dashboard &gt; App Settings &gt; Redirect URIs</b>:
                    </p>
                    <div className="flex items-center gap-1.5 bg-black p-2 rounded-lg border border-white/10">
                      <code className="text-[11px] text-cyan-300 font-mono flex-1 truncate select-all">
                        {typeof window !== "undefined" ? `${window.location.origin}/api/spotify/callback` : "http://127.0.0.1:4000/api/spotify/callback"}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${window.location.origin}/api/spotify/callback`;
                          navigator.clipboard.writeText(url);
                          setCopiedRedirectUri(true);
                          setTimeout(() => setCopiedRedirectUri(false), 2000);
                        }}
                        className="px-2.5 py-1 bg-[#282828] hover:bg-[#333] text-white rounded-md text-[10px] font-bold flex items-center gap-1 flex-shrink-0"
                      >
                        {copiedRedirectUri ? <Check className="w-3 h-3 text-cyan-300" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedRedirectUri ? "Copied" : "Copy URI"}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-[#9aa8c7] leading-normal">
                      2. If your app is in <b>Development Mode</b>, add your Spotify email under <b>Settings &gt; User Management</b> so Spotify permits reading your playlists.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="text-[11px] text-[#b3b3b3] text-center">
              All imported songs stream 100% free with continuous background playback on lock-screen and minimized laptops.
            </div>
          </div>
        </div>
      )}

      {/* Mobile QR Modal */}
      {showMobileModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-[#181818] border border-[#282828] rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4 text-center relative">
            <button
              onClick={() => setShowMobileModal(false)}
              className="absolute top-4 right-4 p-2 text-[#b3b3b3] hover:text-white bg-[#282828] rounded-xl transition-all"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-[#1ed760]/20 text-[#1ed760] flex items-center justify-center mx-auto">
              <Smartphone className="w-6 h-6" />
            </div>

            <div>
              <h3 className="text-lg font-bold text-white">Open on Your Phone 📱</h3>
              <p className="text-xs text-[#b3b3b3] mt-1">
                Make sure your phone is connected to the <b>same Wi-Fi</b> network!
              </p>
            </div>

            <div className="p-4 bg-white rounded-2xl inline-block mx-auto shadow-inner">
              <QRCodeSVG value={mobileUrl} size={170} level="M" />
            </div>

            <div className="flex items-center gap-2 bg-[#121212] p-2.5 rounded-xl border border-[#282828] text-left">
              <span className="text-xs text-[#1ed760] font-mono flex-1 truncate">{mobileUrl}</span>
              <button
                onClick={handleCopyMobileUrl}
                className="p-1.5 bg-[#282828] hover:bg-[#333333] text-white rounded-lg text-xs flex items-center gap-1"
                title="Copy URL"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-[#1ed760]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>

            <p className="text-[11px] text-[#b3b3b3]">
              Plays smoothly in background even when your phone screen is off!
            </p>
          </div>
        </div>
      )}

      {/* Main Shell Layout (Left Sidebar + Center Viewport) */}
      <div className="flex-1 flex gap-2 p-2 min-h-0 min-w-0 w-full max-w-full overflow-hidden">
        {/* Left Navigation & Library Sidebar (Desktop) */}
        <aside className="w-64 sm:w-72 lg:w-80 bg-[#0b101d] rounded-xl flex flex-col p-3 gap-3 flex-shrink-0 hidden md:flex border border-cyan-500/15">
          {/* Top Brand & Navigation Card */}
          <div className="bg-[#111829]/80 rounded-xl p-3 space-y-3 border border-white/5">
            {/* AuraBeat Brand Logo */}
            <div className="flex items-center gap-2.5 px-2 py-1">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center text-slate-950 shadow-lg shadow-cyan-500/30 flex-shrink-0">
                <Headphones className="w-4 h-4 fill-current stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-base font-extrabold text-white tracking-tight">AuraBeat</span>
                  <span className="text-[9px] px-1.5 py-0.2 rounded-md bg-cyan-500/20 text-cyan-300 font-bold uppercase tracking-wider">
                    SYNC
                  </span>
                </div>
                <div className="text-[10px] text-[#b3b3b3] font-medium flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-cyan-400" />
                  <span>Live Lyrics • AI Mood • Spotify</span>
                </div>
              </div>
            </div>

            {/* Nav Links */}
            <nav className="space-y-1 pt-1">
              <button
                onClick={() => {
                  setActiveTab("home");
                  handleMoodSubmit("Trending Top Hits");
                }}
                className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === "home" ? "text-white bg-[#282828]" : "text-[#b3b3b3] hover:text-white hover:bg-[#282828]/50"
                }`}
              >
                <Home className="w-4 h-4 text-[#1ed760]" />
                <span>Home</span>
              </button>

              <button
                onClick={() => {
                  setActiveTab("search");
                  const searchInput = document.getElementById("spotify-search-input");
                  if (searchInput) searchInput.focus();
                }}
                className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === "search" ? "text-white bg-[#282828]" : "text-[#b3b3b3] hover:text-white hover:bg-[#282828]/50"
                }`}
              >
                <Search className="w-4 h-4 text-[#b3b3b3]" />
                <span>Search Any Song</span>
              </button>

              <button
                onClick={() => setActiveTab("library")}
                className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === "library" ? "text-white bg-[#282828]" : "text-[#b3b3b3] hover:text-white hover:bg-[#282828]/50"
                }`}
              >
                <Library className="w-4 h-4 text-[#1ed760]" />
                <span>Your Library</span>
              </button>
            </nav>
          </div>

          {/* "Your Library" Card */}
          <div className="flex-1 bg-[#181818]/50 rounded-xl p-3 flex flex-col min-h-0 overflow-hidden border border-[#282828]/30">
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#282828]/60">
              <div 
                onClick={() => setActiveTab("library")}
                className="flex items-center gap-2 text-xs font-bold text-[#b3b3b3] hover:text-white transition-colors cursor-pointer"
              >
                <Library className="w-4 h-4 text-[#1ed760]" />
                <span>Playlists</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setShowSpotifyModal(true)}
                  className="p-1.5 text-[#1ed760] hover:text-white hover:bg-[#282828] rounded-lg transition-all flex items-center gap-1 text-[11px] font-bold"
                  title="Connect Spotify Account or Import Playlist"
                >
                  <SpotifyIcon className="w-3.5 h-3.5 fill-[#1ed760]" />
                  <span>Spotify</span>
                </button>
                <button
                  onClick={() => setShowCreatePlaylistModal(true)}
                  className="p-1.5 text-[#b3b3b3] hover:text-white hover:bg-[#282828] rounded-lg transition-all flex items-center gap-1 text-[11px] font-bold"
                  title="Create New Playlist"
                >
                  <Plus className="w-4 h-4 text-[#1ed760]" />
                  <span>New</span>
                </button>
              </div>
            </div>

            {/* Scrollable Playlists List */}
            <div className="flex-1 overflow-y-auto space-y-1 pr-1 scrollbar-thin">
              {/* Liked Songs Playlist Item */}
              <div
                onClick={() => {
                  const savedPl = spotifyUserPlaylists.find((p) => p.isSavedTracks);
                  if (spotifyStatus.connected && savedPl) {
                    handleSelectSpotifyPlaylistObj(savedPl);
                    return;
                  }
                  setSelectedSidebarId("liked");
                  setActiveTab("home");
                  setTimeout(() => {
                    const likedBtn = document.getElementById("spotify-liked-filter-btn");
                    if (likedBtn) likedBtn.click();
                  }, 50);
                }}
                className={`flex items-center gap-3 p-2 rounded-xl cursor-pointer transition-all ${
                  selectedSidebarId === "liked" || selectedSidebarId === "spotify_liked_tracks" ? "bg-[#1a243a]" : "hover:bg-[#1a243a]/60"
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-blue-600 to-cyan-500 flex items-center justify-center text-white flex-shrink-0 shadow-md">
                  <Heart className="w-5 h-5 fill-current" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-white truncate">
                    {spotifyStatus.connected ? "Liked Songs & Saved" : "Liked Songs"}
                  </div>
                  <div className="text-[11px] text-[#b3b3b3] flex items-center gap-1 truncate">
                    <span className="text-cyan-300">📌 Pinned</span> • Auto-saved
                  </div>
                </div>
              </div>

              {/* Connected Personal Spotify Playlists */}
              {spotifyStatus.connected && spotifyUserPlaylists.filter((p) => !p.isSavedTracks).map((pl) => (
                <div
                  key={pl.id}
                  onClick={() => handleSelectSpotifyPlaylistObj(pl)}
                  className={`flex items-center gap-3 p-2 rounded-xl cursor-pointer transition-all group ${
                    selectedSidebarId === pl.id ? "bg-[#1a243a] border-l-4 border-cyan-400" : "hover:bg-[#1a243a]/60"
                  }`}
                >
                  {pl.artworkUrl ? (
                    <img src={pl.artworkUrl} alt={pl.title} className="w-10 h-10 rounded-lg object-cover flex-shrink-0 shadow-md bg-[#111829]" />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-[#1ed760] to-cyan-600 flex items-center justify-center text-slate-950 font-bold flex-shrink-0 shadow-md">
                      <SpotifyIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`text-xs font-bold truncate ${selectedSidebarId === pl.id ? "text-cyan-300" : "text-white group-hover:text-cyan-300"}`}>
                      {pl.title}
                    </div>
                    <div className="text-[11px] text-[#b3b3b3] truncate">
                      Spotify • {pl.trackCount || pl.tracks?.length || 0} songs
                    </div>
                  </div>
                </div>
              ))}

              {/* User Custom Created Playlists */}
              {userPlaylists.map((pl) => (
                <div
                  key={pl.id}
                  onClick={() => handleSelectCustomPlaylist(pl)}
                  className={`flex items-center gap-3 p-2 rounded-xl cursor-pointer transition-all group ${
                    selectedSidebarId === pl.id ? "bg-[#282828] border-l-4 border-[#1ed760]" : "hover:bg-[#282828]/60"
                  }`}
                >
                  <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-emerald-600 to-teal-800 flex items-center justify-center text-white font-bold flex-shrink-0 shadow-md">
                    {pl.emoji || "🎵"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={`text-xs font-bold truncate ${selectedSidebarId === pl.id ? "text-[#1ed760]" : "text-white group-hover:text-[#1ed760]"}`}>
                      {pl.title}
                    </div>
                    <div className="text-[11px] text-[#b3b3b3] truncate">
                      Playlist • {pl.tracks?.length || 0} songs
                    </div>
                  </div>
                </div>
              ))}

              {/* 8 Regional Curated Playlists */}
              {SPOTIFY_PLAYLISTS.map((pl) => {
                const isSelected = selectedSidebarId === pl.id || (lastMood.toLowerCase().includes(pl.query.toLowerCase()));
                return (
                  <div
                    key={pl.id}
                    onClick={() => {
                      setSelectedSidebarId(pl.id);
                      if (pl.spotifyId) {
                        handleSelectSpotifyOfficialPlaylist(pl.spotifyId, pl.title);
                      } else {
                        setSelectedLang(pl.query);
                        handleMoodSubmit(pl.query);
                      }
                    }}
                    className={`flex items-center gap-3 p-2 rounded-xl cursor-pointer transition-all group ${
                      isSelected ? "bg-[#282828] border-l-4 border-[#1ed760]" : "hover:bg-[#282828]/60"
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${pl.color} flex items-center justify-center text-lg flex-shrink-0 shadow-md font-bold`}>
                      {pl.emoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className={`text-xs font-bold truncate ${isSelected ? "text-[#1ed760]" : "text-white group-hover:text-[#1ed760]"}`}>
                        {pl.title}
                      </div>
                      <div className="text-[11px] text-[#b3b3b3] truncate">
                        {pl.desc} • {pl.count}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Central Main Viewport */}
        <main className="flex-1 min-w-0 bg-[#0b101d] rounded-xl flex flex-col min-h-0 overflow-hidden relative border border-cyan-500/15">
          {/* Top Sticky Navigation Header Bar */}
          <header className="h-16 px-3 sm:px-6 flex items-center justify-between z-30 bg-[#0b101d]/95 backdrop-blur-md border-b border-white/10 flex-shrink-0 gap-2 sm:gap-3">
            {/* Left: Back / Forward history arrows */}
            <div className="hidden sm:flex items-center gap-1.5 flex-shrink-0">
              <button 
                onClick={() => window.history.back()} 
                className="w-8 h-8 rounded-full bg-black/60 hover:bg-black text-[#b3b3b3] hover:text-white flex items-center justify-center transition-all"
                title="Go Back"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button 
                onClick={() => window.history.forward()} 
                className="w-8 h-8 rounded-full bg-black/60 hover:bg-black text-[#b3b3b3] hover:text-white flex items-center justify-center transition-all hidden md:flex"
                title="Go Forward"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            {/* Center: Pill Search Bar */}
            <div ref={searchContainerRef} className="flex-1 min-w-0 max-w-md relative">
              <form onSubmit={handleSearchSubmit} className="relative w-full min-w-0 flex items-center">
                <Search className="w-4 h-4 text-[#b3b3b3] absolute left-3 sm:left-3.5 pointer-events-none" />
                <input
                  id="spotify-search-input"
                  type="text"
                  value={searchQuery}
                  onFocus={() => { if (searchResults.length > 0) setShowSearchDropdown(true); }}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search songs worldwide..."
                  className="w-full min-w-0 pl-9 pr-14 sm:pl-10 sm:pr-20 py-2 bg-[#161e31] hover:bg-[#1c263f] focus:bg-[#1c263f] border border-transparent focus:border-cyan-400/30 rounded-full text-xs sm:text-sm text-white placeholder-[#757575] focus:outline-none transition-all"
                />
                
                {/* Voice Mic & Clear Buttons */}
                <div className="absolute right-2 flex items-center gap-1">
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => { setSearchQuery(""); setSearchResults([]); setShowSearchDropdown(false); }}
                      className="p-1 text-[#b3b3b3] hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleVoiceSearch}
                    className={`p-1.5 rounded-full transition-all ${isListening ? "bg-rose-500 text-white animate-pulse" : "text-[#b3b3b3] hover:text-white hover:bg-[#333333]"}`}
                    title="Search by Voice"
                  >
                    <Mic className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>

              {/* Floating Instant Universal Search Results Dropdown */}
              {showSearchDropdown && (
                <div className="absolute top-full left-0 right-0 mt-2 bg-[#282828] border border-white/10 rounded-2xl shadow-2xl p-2 z-50 max-h-96 overflow-y-auto scrollbar-thin animate-in fade-in duration-150">
                  {searching ? (
                    <div className="py-4 text-center text-xs text-[#b3b3b3] flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-[#1ed760]" />
                      <span>Searching all songs on YouTube & Spotify worldwide...</span>
                    </div>
                  ) : searchResults.length === 0 ? (
                    <div className="py-3 text-center text-xs text-[#b3b3b3]">
                      Press Enter to search live on YouTube and Spotify
                    </div>
                  ) : (
                    <>
                      <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#b3b3b3] flex items-center justify-between">
                        <span>Worldwide Instant Results</span>
                        <span className="text-[#1ed760] font-mono">{searchResults.length} songs</span>
                      </div>
                      <div className="space-y-1">
                        {searchResults.slice(0, 7).map((track, idx) => (
                          <div
                            key={idx}
                            onClick={() => handleSelectSearchResultSong(track)}
                            className="flex items-center justify-between gap-3 p-2 rounded-xl hover:bg-[#383838] cursor-pointer transition-colors group"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <img 
                                src={track.artworkUrl || (track.youtubeVideoId ? `https://i.ytimg.com/vi/${track.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=100`)} 
                                alt={track.title}
                                className="w-10 h-10 rounded object-cover flex-shrink-0 bg-[#181818]"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-white truncate group-hover:text-[#1ed760]">{track.title}</p>
                                <p className="text-[11px] text-[#b3b3b3] truncate">{track.artist}</p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              <span className="text-[10px] font-mono text-[#b3b3b3]">{track.duration}</span>
                              <div className="w-8 h-8 rounded-full bg-[#1ed760] text-black flex items-center justify-center shadow opacity-0 group-hover:opacity-100 transition-opacity">
                                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div 
                        onClick={handleSearchSubmit}
                        className="mt-2 pt-2 border-t border-white/10 px-3 py-1.5 text-center text-xs text-[#1ed760] hover:underline cursor-pointer font-bold flex items-center justify-center gap-1.5"
                      >
                        <span>Open full worldwide playlist for "{searchQuery}"</span>
                        <span>→</span>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Right: Language Quick Filter Chips + Phone Connect */}
            <div className="flex items-center gap-2 flex-shrink-0">
              {/* Quick Language Chips */}
              <div className="hidden xl:flex items-center gap-1">
                {LANGUAGES.slice(0, 5).map((l, i) => (
                  <button
                    key={i}
                    onClick={() => handleLanguageSelect(l.label)}
                    className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all ${
                      selectedLang === l.label
                        ? "bg-[#1ed760] text-black shadow-md shadow-[#1ed760]/20"
                        : "bg-[#242424] text-[#b3b3b3] hover:text-white hover:bg-[#2a2a2a]"
                    }`}
                  >
                    <span>{l.emoji} {l.label}</span>
                  </button>
                ))}
              </div>

              {/* Mobile QR Button (desktop/tablet header; mobile bottom nav already includes it) */}
              <button
                onClick={() => setShowMobileModal(true)}
                className="hidden sm:flex px-3 py-1.5 bg-[#161e31] hover:bg-[#1e2942] rounded-full text-xs font-bold text-white items-center gap-1.5 transition-all border border-white/10"
                title="Scan QR to open on your phone"
              >
                <QrCode className="w-3.5 h-3.5 text-cyan-300" />
                <span className="hidden md:inline">Phone App</span>
              </button>

              {/* AuraBeat Account Sign-In / Profile Pill */}
              <button
                onClick={() => setShowAccountModal(true)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-bold transition-all border ${
                  user
                    ? "bg-[#161e31] hover:bg-[#1e2942] border-cyan-400/40 text-white"
                    : "bg-[#161e31] hover:bg-[#1e2942] border-white/10 text-slate-200"
                }`}
                title={user ? `Signed in as ${user.name}` : "Sign In or Create AuraBeat Account"}
              >
                {user?.avatarUrl ? (
                  <img src={user.avatarUrl} alt="" className="w-4 h-4 rounded-full object-cover" />
                ) : (
                  <User className="w-3.5 h-3.5 text-cyan-300" />
                )}
                <span className="hidden md:inline truncate max-w-[90px]">
                  {user ? user.name : "Sign In"}
                </span>
              </button>

              {/* Spotify Account Pill / Connect Button */}
              {spotifyStatus.connected && spotifyStatus.profile ? (
                <button
                  onClick={() => setShowSpotifyModal(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-[#161e31] hover:bg-[#1e2942] border border-[#1ed760]/50 rounded-full transition-all group shadow-md"
                  title={`Spotify Connected: ${spotifyStatus.profile.displayName || 'User'}`}
                >
                  {spotifyStatus.profile.avatarUrl ? (
                    <img src={spotifyStatus.profile.avatarUrl} alt="" className="w-5 h-5 rounded-full object-cover" />
                  ) : (
                    <div className="w-5 h-5 rounded-full bg-[#1ed760] text-black font-bold text-[10px] flex items-center justify-center">
                      {spotifyStatus.profile.displayName?.[0]?.toUpperCase() || "S"}
                    </div>
                  )}
                  <span className="text-xs font-bold text-white truncate max-w-[80px] hidden sm:inline">
                    {spotifyStatus.profile.displayName || "Spotify"}
                  </span>
                  <SpotifyIcon className="w-3.5 h-3.5 text-[#1ed760]" />
                </button>
              ) : (
                <button
                  onClick={() => setShowSpotifyModal(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#1ed760] to-cyan-400 hover:brightness-110 text-slate-950 font-bold text-xs transition-all shadow-md hover:scale-105"
                  title="Connect Spotify Account or Import Playlists"
                >
                  <SpotifyIcon className="w-3.5 h-3.5 fill-slate-950" />
                  <span className="hidden sm:inline">Connect Spotify</span>
                </button>
              )}
            </div>
          </header>

          {/* Main Scrollable Viewport */}
          <div className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden px-3 sm:px-6 lg:px-8 py-4 space-y-6 scrollbar-thin">
            {/* Quick Language Switch Row for Mobile / Tablet */}
            <div className="flex xl:hidden items-center gap-1.5 w-full max-w-full min-w-0 overflow-x-auto pb-1 scrollbar-none">
              <span className="flex items-center gap-1 text-[#b3b3b3] font-bold text-xs px-1 flex-shrink-0">
                <Globe2 className="w-3.5 h-3.5 text-[#1ed760]" />
                <span>Languages:</span>
              </span>
              {LANGUAGES.map((l, i) => (
                <button
                  key={i}
                  onClick={() => handleLanguageSelect(l.label)}
                  className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1 flex-shrink-0 ${
                    selectedLang === l.label
                      ? "bg-[#1ed760] text-black shadow-md shadow-[#1ed760]/20"
                      : "bg-[#242424] text-[#b3b3b3] hover:text-white hover:bg-[#2a2a2a]"
                  }`}
                >
                  <span>{l.emoji}</span>
                  <span>{l.label}</span>
                </button>
              ))}
            </div>

            {/* TAB 1: SEARCH / BROWSE CATEGORIES (When activeTab === "search") */}
            {activeTab === "search" && (
              <div className="space-y-6 animate-in fade-in duration-200">
                {searchQuery.trim() ? (
                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xl sm:text-2xl font-black text-white">
                        Search Results for "{searchQuery}"
                      </h2>
                      <span className="text-xs text-[#1ed760] font-mono font-bold">
                        {searchResults.length} songs found worldwide
                      </span>
                    </div>

                    {searching ? (
                      <div className="py-16 text-center text-xs text-[#b3b3b3] flex flex-col items-center justify-center gap-3">
                        <Loader2 className="w-6 h-6 animate-spin text-[#1ed760]" />
                        <span>Searching YouTube & Spotify across all worldwide songs...</span>
                      </div>
                    ) : searchResults.length > 0 ? (
                      <div className="space-y-6">
                        {/* Top Result + Songs Preview */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                          {/* Top Result Card */}
                          <div className="lg:col-span-5 bg-[#181818] hover:bg-[#282828] p-5 rounded-2xl border border-white/5 transition-all group relative flex flex-col justify-between">
                            <div>
                              <p className="text-xs font-bold text-[#b3b3b3] uppercase tracking-wider mb-3">Top Result</p>
                              <img 
                                src={searchResults[0].artworkUrl || (searchResults[0].youtubeVideoId ? `https://i.ytimg.com/vi/${searchResults[0].youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=300`)} 
                                alt={searchResults[0].title}
                                className="w-28 h-28 rounded-xl object-cover shadow-xl bg-[#282828] mb-4"
                              />
                              <h3 className="text-2xl font-black text-white truncate group-hover:text-[#1ed760] transition-colors">
                                {searchResults[0].title}
                              </h3>
                              <p className="text-sm text-[#b3b3b3] truncate mt-1">
                                {searchResults[0].artist} • <span className="text-white/60 font-semibold uppercase text-xs">Song</span>
                              </p>
                            </div>
                            <div className="pt-4 flex items-center justify-between">
                              <span className="text-xs font-mono text-[#b3b3b3]">{searchResults[0].duration}</span>
                              <button
                                onClick={() => handleSelectSearchResultSong(searchResults[0])}
                                className="w-12 h-12 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] text-black flex items-center justify-center shadow-xl hover:scale-105 active:scale-95 transition-all"
                                title="Play Track"
                              >
                                <Play className="w-6 h-6 fill-current ml-0.5" />
                              </button>
                            </div>
                          </div>

                          {/* Top 4 Songs List */}
                          <div className="lg:col-span-7 space-y-1.5">
                            <p className="text-xs font-bold text-[#b3b3b3] uppercase tracking-wider mb-2">Songs</p>
                            {searchResults.slice(0, 4).map((track, idx) => (
                              <div
                                key={idx}
                                onClick={() => handleSelectSearchResultSong(track)}
                                className="flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#282828] cursor-pointer transition-colors group"
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <img 
                                    src={track.artworkUrl || (track.youtubeVideoId ? `https://i.ytimg.com/vi/${track.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=100`)} 
                                    alt={track.title}
                                    className="w-11 h-11 rounded-lg object-cover flex-shrink-0 bg-[#282828]"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <p className="text-sm font-bold text-white truncate group-hover:text-[#1ed760]">{track.title}</p>
                                    <p className="text-xs text-[#b3b3b3] truncate">{track.artist}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3 flex-shrink-0">
                                  <span className="text-xs font-mono text-[#b3b3b3]">{track.duration}</span>
                                  <div className="w-8 h-8 rounded-full bg-[#1ed760] text-black flex items-center justify-center shadow opacity-0 group-hover:opacity-100 transition-opacity">
                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* All Matching Tracks Grid */}
                        <div className="space-y-3 pt-4 border-t border-white/5">
                          <h3 className="text-base font-bold text-white">All Matching Tracks ({searchResults.length})</h3>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                            {searchResults.map((track, idx) => (
                              <div
                                key={idx}
                                onClick={() => handleSelectSearchResultSong(track)}
                                className="p-3 bg-[#181818] hover:bg-[#282828] rounded-xl cursor-pointer transition-all flex flex-col justify-between group border border-transparent hover:border-white/10"
                              >
                                <div className="relative w-full aspect-square rounded-lg overflow-hidden mb-2.5 bg-[#282828]">
                                  <img 
                                    src={track.artworkUrl || (track.youtubeVideoId ? `https://i.ytimg.com/vi/${track.youtubeVideoId}/hqdefault.jpg` : `https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=200`)} 
                                    alt={track.title}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                  />
                                  <div className="absolute right-2 bottom-2 w-9 h-9 rounded-full bg-[#1ed760] text-black flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 transition-opacity transform translate-y-2 group-hover:translate-y-0 duration-200">
                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                  </div>
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-white truncate group-hover:text-[#1ed760]">{track.title}</p>
                                  <p className="text-[11px] text-[#b3b3b3] truncate mt-0.5">{track.artist}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                        {/* Real Spotify Catalog Matches (Artists & Albums) */}
                        {(spotifyCatalogResults.artists.length > 0 || spotifyCatalogResults.albums.length > 0) && (
                          <div className="space-y-4 pt-4 border-t border-white/10">
                            {spotifyCatalogResults.artists.length > 0 && (
                              <div className="space-y-2">
                                <h3 className="text-sm font-bold text-cyan-200 uppercase tracking-wider">Spotify Artists</h3>
                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                                  {spotifyCatalogResults.artists.slice(0, 6).map((art) => (
                                    <a
                                      key={art.id}
                                      href={art.spotifyUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="p-2.5 bg-[#121a2d] hover:bg-[#1a2540] border border-white/5 hover:border-cyan-400/40 rounded-xl transition-all group block"
                                    >
                                      {art.artworkUrl ? (
                                        <img src={art.artworkUrl} alt={art.name} className="w-full aspect-square rounded-full object-cover mb-2 bg-[#0b101d]" />
                                      ) : (
                                        <div className="w-full aspect-square rounded-full bg-cyan-500/20 flex items-center justify-center mb-2 text-lg">🎤</div>
                                      )}
                                      <p className="text-xs font-bold text-white truncate group-hover:text-cyan-300">{art.name}</p>
                                      <p className="text-[10px] text-slate-400 truncate">Artist • Open Spotify ↗</p>
                                    </a>
                                  ))}
                                </div>
                              </div>
                            )}

                            {spotifyCatalogResults.albums.length > 0 && (
                              <div className="space-y-2">
                                <h3 className="text-sm font-bold text-cyan-200 uppercase tracking-wider">Spotify Albums</h3>
                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                                  {spotifyCatalogResults.albums.slice(0, 6).map((alb) => (
                                    <a
                                      key={alb.id}
                                      href={alb.spotifyUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="p-2.5 bg-[#121a2d] hover:bg-[#1a2540] border border-white/5 hover:border-cyan-400/40 rounded-xl transition-all group block"
                                    >
                                      {alb.artworkUrl ? (
                                        <img src={alb.artworkUrl} alt={alb.name} className="w-full aspect-square rounded-lg object-cover mb-2 bg-[#0b101d]" />
                                      ) : (
                                        <div className="w-full aspect-square rounded-lg bg-cyan-500/20 flex items-center justify-center mb-2 text-lg">💿</div>
                                      )}
                                      <p className="text-xs font-bold text-white truncate group-hover:text-cyan-300">{alb.name}</p>
                                      <p className="text-[10px] text-slate-400 truncate">{alb.artist} • {alb.totalTracks || 0} tracks ↗</p>
                                    </a>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="py-16 text-center text-sm text-[#b3b3b3] space-y-3">
                        <p>No instant results found. Press Enter to search YouTube and Spotify worldwide!</p>
                        <button
                          onClick={handleSearchSubmit}
                          className="px-5 py-2 bg-[#1ed760] text-black rounded-full font-bold text-xs"
                        >
                          Search Universal Catalog for "{searchQuery}"
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <h2 className="text-xl sm:text-2xl font-black text-white">Browse All Music in the World</h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                      {SPOTIFY_BROWSE_TILES.map((tile, i) => (
                        <div
                          key={i}
                          onClick={() => {
                            if (tile.spotifyId) {
                              handleSelectSpotifyOfficialPlaylist(tile.spotifyId, tile.title);
                            } else {
                              handleMoodSubmit(tile.query);
                            }
                          }}
                          className={`relative h-28 sm:h-36 rounded-2xl p-4 bg-gradient-to-br ${tile.color} cursor-pointer hover:scale-[1.02] active:scale-95 transition-all shadow-lg overflow-hidden flex flex-col justify-between group`}
                        >
                          <h3 className="text-sm sm:text-base font-extrabold text-white leading-tight">
                            {tile.title}
                          </h3>
                          <span className="text-3xl sm:text-4xl self-end transform group-hover:rotate-12 group-hover:scale-110 transition-transform">
                            {tile.emoji}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: YOUR LIBRARY VIEW (When activeTab === "library") */}
            {activeTab === "library" && (
              <div className="space-y-5 animate-in fade-in duration-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl sm:text-2xl font-black text-white">Your Music Library</h2>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => setShowSpotifyModal(true)}
                      className="px-4 py-2 bg-[#161e31] hover:bg-[#1e2942] border border-cyan-400/40 text-cyan-300 rounded-full font-bold text-xs flex items-center gap-1.5 shadow-md hover:scale-105 transition-all"
                    >
                      <SpotifyIcon className="w-3.5 h-3.5 fill-[#1ed760]" />
                      <span>{spotifyStatus.connected ? "Spotify Connected" : "Import / Connect Spotify"}</span>
                    </button>
                    <button
                      onClick={() => setShowCreatePlaylistModal(true)}
                      className="px-4 py-2 bg-gradient-to-r from-[#1ed760] to-cyan-400 text-slate-950 rounded-full font-bold text-xs flex items-center gap-1.5 shadow-md hover:scale-105 transition-all"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Create Playlist</span>
                    </button>
                  </div>
                </div>

                {/* Connected Personal Spotify Account Playlists Section */}
                {spotifyStatus.connected && (
                  <div className="p-4 rounded-2xl bg-[#101829] border border-cyan-500/20 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SpotifyIcon className="w-4 h-4 text-[#1ed760]" />
                        <h3 className="text-sm font-extrabold text-white">
                          Your Spotify Playlists ({spotifyUserPlaylists.length})
                        </h3>
                      </div>
                      <button
                        type="button"
                        disabled={syncingSpotify}
                        onClick={() => fetchSpotifyPlaylists(true)}
                        className="px-3 py-1 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-cyan-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingSpotify ? "animate-spin" : ""}`} />
                        <span>{syncingSpotify ? "Syncing..." : "Refresh"}</span>
                      </button>
                    </div>

                    {spotifyUserPlaylists.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                        {spotifyUserPlaylists.map((sp) => (
                          <div
                            key={sp.id}
                            onClick={() => handleSelectSpotifyPlaylistObj(sp)}
                            className="p-3 rounded-xl bg-[#161f33] hover:bg-[#1e2a45] border border-white/5 hover:border-cyan-400/40 cursor-pointer transition-all group"
                          >
                            {sp.artworkUrl ? (
                              <img src={sp.artworkUrl} alt={sp.title} className="w-full aspect-square rounded-lg object-cover mb-2.5 shadow-md bg-[#0b101d]" />
                            ) : (
                              <div className="w-full aspect-square rounded-lg bg-gradient-to-br from-[#1ed760]/70 to-cyan-600 flex items-center justify-center mb-2.5 text-2xl">
                                {sp.emoji || "🎧"}
                              </div>
                            )}
                            <h4 className="text-xs font-bold text-white truncate group-hover:text-cyan-300">{sp.title}</h4>
                            <p className="text-[11px] text-[#b3b3b3] truncate mt-0.5">
                              {sp.owner || "Spotify"} • {sp.trackCount || sp.tracks?.length || 0} songs
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#b3b3b3]">
                        {syncingSpotify ? "Loading your Spotify playlists..." : (spotifySyncError || "No accessible playlists found yet on this Spotify account.")}
                      </p>
                    )}

                    {spotifySavedAlbums.length > 0 && (
                      <div className="pt-3 border-t border-white/10 space-y-2.5">
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-cyan-200">
                          Saved Spotify Albums ({spotifySavedAlbums.length})
                        </h4>
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                          {spotifySavedAlbums.slice(0, 12).map((alb) => (
                            <a
                              key={alb.id}
                              href={alb.spotifyUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="p-2.5 rounded-xl bg-[#161f33] hover:bg-[#1e2a45] border border-white/5 hover:border-cyan-400/40 transition-all group block"
                            >
                              {alb.artworkUrl ? (
                                <img src={alb.artworkUrl} alt={alb.name} className="w-full aspect-square rounded-lg object-cover mb-2 bg-[#0b101d]" />
                              ) : (
                                <div className="w-full aspect-square rounded-lg bg-cyan-600/20 flex items-center justify-center mb-2 text-lg">💿</div>
                              )}
                              <p className="text-xs font-bold text-white truncate group-hover:text-cyan-300">{alb.name}</p>
                              <p className="text-[10px] text-[#b3b3b3] truncate">{alb.artist} • Open ↗</p>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                  {/* Liked Songs Big Card */}
                  <div
                    onClick={() => {
                      const savedPl = spotifyUserPlaylists.find((p) => p.isSavedTracks);
                      if (spotifyStatus.connected && savedPl) {
                        handleSelectSpotifyPlaylistObj(savedPl);
                        return;
                      }
                      setActiveTab("home");
                      setTimeout(() => {
                        const likedBtn = document.getElementById("spotify-liked-filter-btn");
                        if (likedBtn) likedBtn.click();
                      }, 50);
                    }}
                    className="col-span-2 p-5 rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white flex flex-col justify-end cursor-pointer hover:scale-[1.01] transition-transform shadow-xl min-h-[140px]"
                  >
                    <Heart className="w-8 h-8 fill-white mb-2" />
                    <h3 className="text-lg font-black">{spotifyStatus.connected ? "Spotify Liked & Saved" : "Liked Songs"}</h3>
                    <p className="text-xs text-white/85">Auto-saved favorite songs</p>
                  </div>

                  {/* User Created Playlists */}
                  {userPlaylists.map((pl) => (
                    <div
                      key={pl.id}
                      onClick={() => handleSelectCustomPlaylist(pl)}
                      className="p-4 rounded-2xl bg-[#181818] hover:bg-[#282828] border border-[#282828] cursor-pointer transition-all flex flex-col justify-between group"
                    >
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-800 flex items-center justify-center text-xl mb-3 shadow-md">
                        {pl.emoji || "🎵"}
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white truncate group-hover:text-[#1ed760]">
                          {pl.title}
                        </h4>
                        <p className="text-xs text-[#b3b3b3] truncate mt-0.5">
                          {pl.tracks?.length || 0} songs
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* AI Mood Studio Bar on Home */}
            {activeTab === "home" && (
              <div className="w-full max-w-full p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-[#0e1629] via-[#101c33] to-[#0d172a] border border-cyan-500/20 shadow-lg space-y-2.5 overflow-hidden">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (moodInputText.trim() && !loading) {
                      handleMoodSubmit(moodInputText.trim());
                    }
                  }}
                  className="flex flex-col sm:flex-row sm:items-center gap-2"
                >
                  <div className="flex items-center gap-2 flex-1 min-w-0 w-full bg-[#080d1a] border border-cyan-500/25 focus-within:border-cyan-400 rounded-xl px-3 py-2">
                    <Sparkles className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                    <input
                      type="text"
                      value={moodInputText}
                      onChange={(e) => setMoodInputText(e.target.value)}
                      placeholder="Describe your mood (e.g. lonely in the rain)..."
                      className="w-full min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0 justify-end">
                    <button
                      type="submit"
                      disabled={loading || !moodInputText.trim()}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 disabled:opacity-50 text-slate-950 font-extrabold text-xs transition-all shadow-md"
                    >
                      Mix Vibe
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        const pick = AI_MOOD_PRESETS[Math.floor(Math.random() * AI_MOOD_PRESETS.length)];
                        setMoodInputText(pick.text);
                        handleMoodSubmit(pick.text);
                      }}
                      className="px-3 py-2 rounded-xl bg-[#162038] hover:bg-[#1e2c4a] border border-white/10 text-cyan-200 font-bold text-xs flex items-center gap-1.5 transition-all"
                      title="Surprise AI Mood"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Surprise</span>
                    </button>
                  </div>
                </form>

                <div className="flex items-center gap-1.5 w-full max-w-full min-w-0 overflow-x-auto pb-0.5 scrollbar-none">
                  {AI_MOOD_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setMoodInputText(preset.text);
                        handleMoodSubmit(preset.text);
                      }}
                      className="px-2.5 py-1 rounded-full bg-[#131c31] hover:bg-cyan-500/20 border border-white/10 hover:border-cyan-400/40 text-[11px] font-semibold text-slate-200 whitespace-nowrap flex items-center gap-1 transition-all flex-shrink-0"
                    >
                      <span>{preset.emoji}</span>
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Loading State for Home */}
            {loading && activeTab === "home" && (
              <div className="w-full py-20 flex flex-col items-center justify-center space-y-4 bg-[#101729]/70 rounded-3xl border border-cyan-500/20">
                <div className="w-12 h-12 rounded-full border-4 border-cyan-400/20 border-t-cyan-400 animate-spin" />
                <div className="text-center space-y-1">
                  <h3 className="text-base sm:text-lg font-bold text-white">Loading Your Music & Synced Lyrics…</h3>
                  <p className="text-xs text-[#b3b3b3]">Curating tracks with verified timestamped LRC lyrics...</p>
                </div>
              </div>
            )}

            {/* Error Banner */}
            {error && !loading && (
              <div className="w-full p-4 bg-rose-950/60 border border-rose-800 rounded-2xl flex items-center justify-between gap-4 text-rose-300 text-xs sm:text-sm">
                <div className="flex items-center gap-3">
                  <AlertCircle className="w-5 h-5 text-rose-400 flex-shrink-0" />
                  <span>{error}</span>
                </div>
                {lastMood && (
                  <button
                    onClick={() => handleMoodSubmit(lastMood)}
                    className="px-3.5 py-1.5 bg-rose-900 hover:bg-rose-800 text-white rounded-xl text-xs font-bold flex items-center gap-1 transition-all"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            {/* Persistent Player Component (Never unmounts across Home, Search, or Library!) */}
            {playlist && (
              <Player 
                playlist={playlist} 
                userPlaylists={userPlaylists}
                spotifyStatus={spotifyStatus}
                spotifyUserPlaylists={spotifyUserPlaylists}
                spotifySyncError={spotifySyncError}
                syncingSpotify={syncingSpotify}
                onRefreshSpotifyPlaylists={() => fetchSpotifyPlaylists(true)}
                onSelectSpotifyPlaylist={handleSelectSpotifyPlaylistObj}
                onOpenSpotifyModal={() => setShowSpotifyModal(true)}
                onSavePlaylistToSpotify={handleSavePlaylistToSpotify}
                autoShowLyrics={autoShowLyrics}
                onRefreshPlaylist={handleMoodSubmit}
                onSelectLanguage={handleLanguageSelect}
                onAddTrackToPlaylist={handleAddTrackToPlaylist}
                onCreatePlaylist={() => setShowCreatePlaylistModal(true)}
                activeTab={activeTab}
              />
            )}
          </div>

          {/* Mobile Bottom Navigation Bar (Hidden on Desktop) */}
          <nav className="md:hidden h-16 bg-[#121212]/95 backdrop-blur-lg border-t border-[#282828] flex items-center justify-around z-30 flex-shrink-0 px-2">
            <button
              onClick={() => setActiveTab("home")}
              className={`flex flex-col items-center gap-1 ${activeTab === "home" ? "text-[#1ed760]" : "text-[#b3b3b3]"}`}
            >
              <Home className="w-5 h-5" />
              <span className="text-[10px] font-bold">Home</span>
            </button>
            <button
              onClick={() => {
                setActiveTab("search");
                const searchInput = document.getElementById("spotify-search-input");
                if (searchInput) searchInput.focus();
              }}
              className={`flex flex-col items-center gap-1 ${activeTab === "search" ? "text-[#1ed760]" : "text-[#b3b3b3]"}`}
            >
              <Search className="w-5 h-5" />
              <span className="text-[10px] font-bold">Search</span>
            </button>
            <button
              onClick={() => setActiveTab("library")}
              className={`flex flex-col items-center gap-1 ${activeTab === "library" ? "text-[#1ed760]" : "text-[#b3b3b3]"}`}
            >
              <Library className="w-5 h-5" />
              <span className="text-[10px] font-bold">Your Library</span>
            </button>
            <button
              onClick={() => setShowMobileModal(true)}
              className="flex flex-col items-center gap-1 text-[#b3b3b3]"
            >
              <QrCode className="w-5 h-5 text-[#1ed760]" />
              <span className="text-[10px] font-bold">Phone App</span>
            </button>
          </nav>
        </main>
      </div>
    </div>
  );
}
