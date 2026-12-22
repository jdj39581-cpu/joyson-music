// src/components/AccountModal.jsx
import React, { useState } from "react";
import {
  X,
  User,
  Mail,
  Lock,
  LogIn,
  UserPlus,
  LogOut,
  Check,
  AlertCircle,
  Loader2,
  Sliders,
  Mic2,
  Globe2,
  Sparkles,
  ExternalLink
} from "lucide-react";

function GoogleIcon({ className = "w-4 h-4" }) {
  return (
    <svg className={className} viewBox="0 0 24 24">
      <path fill="#EA4335" d="M12 5c1.617 0 3.07.556 4.213 1.648l3.158-3.158C17.46 1.71 14.97 0.75 12 0.75 7.45 0.75 3.516 3.358 1.594 7.152l3.675 2.852C6.135 7.18 8.832 5 12 5z" />
      <path fill="#4285F4" d="M23.25 12.273c0-.818-.073-1.605-.21-2.364H12v4.477h6.322c-.272 1.468-1.1 2.712-2.345 3.545l3.64 2.823c2.13-1.964 3.633-4.855 3.633-8.481z" />
      <path fill="#FBBC05" d="M5.269 14.004A6.974 6.974 0 0 1 4.9 12c0-.695.125-1.368.369-2.004L1.594 7.144A11.24 11.24 0 0 0 .75 12c0 1.773.425 3.45 1.184 4.856l3.335-2.852z" />
      <path fill="#34A853" d="M12 23.25c3.038 0 5.588-1.007 7.45-2.727l-3.64-2.823c-1.007.675-2.297 1.073-3.81 1.073-3.168 0-5.865-2.18-6.731-5.004l-3.335 2.852C3.856 20.642 7.64 23.25 12 23.25z" />
    </svg>
  );
}

const LANGUAGES = ["Kannada", "Hindi", "Konkani", "Telugu", "Malayalam", "Tamil", "Punjabi", "English"];

export default function AccountModal({
  isOpen,
  onClose,
  user,
  spotifyStatus,
  googleOAuthEnabled,
  googleFullOAuthEnabled,
  googleRedirectUri,
  googleAuthError = null,
  googleLinkPending = null,
  onClearGooglePending = null,
  onAuthSuccess,
  onLogout,
  onUpdatePreferences,
  onOpenSpotifyModal,
  onDisconnectSpotify = null
}) {
  const [mode, setMode] = useState("login"); // "login" | "signup"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [linkPassword, setLinkPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showGoogleConfigInfo, setShowGoogleConfigInfo] = useState(false);

  if (!isOpen) return null;

  const displayedError = error || googleAuthError;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    if (onClearGooglePending) onClearGooglePending();
    setLoading(true);

    try {
      const endpoint = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const body = mode === "signup" ? { name, email, password } : { email, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Authentication failed.");
      }
      onAuthSuccess(data);
      setPassword("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmGoogleLink = async (e) => {
    e.preventDefault();
    if (loading || !googleLinkPending?.linkToken || !linkPassword) return;
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/google/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          linkToken: googleLinkPending.linkToken,
          password: linkPassword
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to verify password for account linking.");
      }
      setLinkPassword("");
      if (onClearGooglePending) onClearGooglePending();
      onAuthSuccess(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLoginClick = () => {
    if (googleFullOAuthEnabled) {
      window.location.href = "/api/auth/google/login";
    } else {
      setShowGoogleConfigInfo(prev => !prev);
    }
  };

  const prefs = user?.preferences || {};

  return (
    <div className="fixed inset-0 z-[65] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-[#0d1424] border border-cyan-500/25 rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto scrollbar-thin shadow-[0_0_50px_rgba(6,182,212,0.2)] space-y-5 relative text-white">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 flex items-center justify-center font-black shadow-[0_0_16px_rgba(34,211,238,0.45)]">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">
                {user ? "My Account & Preferences" : "Sign In or Create Account"}
              </h3>
              <p className="text-[11px] text-cyan-200/70">
                Save preferences, mood history & Spotify session
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white bg-white/10 hover:bg-white/20 rounded-xl transition-all"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {user ? (
          <div className="space-y-4">
            {/* Profile Card */}
            <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt={user.name} className="w-12 h-12 rounded-full object-cover border border-cyan-400" />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 font-black text-lg flex items-center justify-center flex-shrink-0">
                    {user.name?.[0]?.toUpperCase() || "A"}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">{user.name}</p>
                  <p className="text-xs text-slate-400 truncate">{user.email || user.phone || ""}</p>
                  <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 border border-cyan-400/30 font-bold uppercase">
                    {user.authProvider === "google"
                      ? "Google Sign-In"
                      : user.authProvider === "local+google"
                        ? "Email + Google"
                        : user.authProvider === "phone"
                          ? "Phone Account"
                          : "Email Account"}
                  </span>
                </div>
              </div>

              <button
                onClick={onLogout}
                className="px-3 py-1.5 bg-white/10 hover:bg-rose-950/60 hover:text-rose-200 border border-white/10 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all flex-shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>

            {/* Separate Spotify Connection Card inside My Account */}
            <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#1ed760]" />
                  <span>Spotify Account Link (Separate)</span>
                </p>
                {spotifyStatus?.connected ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#1ed760]/15 text-[#1ed760] font-bold border border-[#1ed760]/30">
                    Connected
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300 font-bold">
                    Not Linked
                  </span>
                )}
              </div>

              {spotifyStatus?.connected && spotifyStatus.profile ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    {spotifyStatus.profile.avatarUrl ? (
                      <img src={spotifyStatus.profile.avatarUrl} alt="" className="w-9 h-9 rounded-full object-cover border border-[#1ed760]" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[#1ed760] text-slate-950 font-extrabold text-xs flex items-center justify-center">
                        {spotifyStatus.profile.displayName?.[0]?.toUpperCase() || "S"}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">
                        {spotifyStatus.profile.displayName || "Spotify User"}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        ID: {spotifyStatus.spotifyAccountId || spotifyStatus.profile.id} • {spotifyStatus.hasPremium ? "Premium" : "Free"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSpotifyModal();
                      }}
                      className="px-3 py-1.5 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] text-black font-extrabold text-xs transition-all"
                    >
                      Manage Spotify
                    </button>
                    {onDisconnectSpotify && (
                      <button
                        type="button"
                        onClick={onDisconnectSpotify}
                        className="px-3 py-1.5 rounded-full bg-red-950/60 hover:bg-red-900 border border-red-800 text-red-200 font-bold text-xs transition-all"
                      >
                        Disconnect Spotify
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Google Sign-In only logs you into AuraBeat. Connect your Spotify account separately to view playlists, saved tracks, and supported playback.
                  </p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const isLocal = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
                        window.location.href = isLocal
                          ? `/api/spotify/login?redirect_uri=${encodeURIComponent(`${window.location.origin}/api/spotify/callback`)}`
                          : "/api/spotify/login";
                      }}
                      className="px-4 py-2 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] text-black font-extrabold text-xs transition-all"
                    >
                      Connect Your Spotify Account
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSpotifyModal();
                      }}
                      className="px-3 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white font-bold text-xs transition-all"
                    >
                      Setup &amp; Import
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Saved Preferences */}
            <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5" />
                <span>Saved Preferences</span>
              </h4>

              <label className="flex items-center justify-between gap-3 cursor-pointer p-2 rounded-xl hover:bg-white/5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Mic2 className="w-4 h-4 text-cyan-400" />
                  <span>Auto-show Real-Time Lyrics when track plays</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.autoShowLyrics !== false}
                  onChange={(e) => onUpdatePreferences({ autoShowLyrics: e.target.checked })}
                  className="accent-cyan-400 w-4 h-4 rounded cursor-pointer"
                />
              </label>

              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Globe2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Default Language Preference</span>
                </label>
                <select
                  value={prefs.preferredLanguage || ""}
                  onChange={(e) => onUpdatePreferences({ preferredLanguage: e.target.value || null })}
                  className="w-full px-3 py-2 bg-[#070b14] border border-white/15 rounded-xl text-xs text-white focus:outline-none focus:border-cyan-400"
                >
                  <option value="">Auto / All Languages</option>
                  {LANGUAGES.map(l => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        ) : googleLinkPending ? (
          <form onSubmit={handleConfirmGoogleLink} className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-cyan-950/40 border border-cyan-500/30 space-y-2 text-xs">
              <p className="font-bold text-cyan-200 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-cyan-300 flex-shrink-0" />
                <span>Verify Ownership to Link Google</span>
              </p>
              <p className="text-slate-300 leading-relaxed">
                An AuraBeat password account already exists for <b className="text-white">{googleLinkPending.email}</b>. Enter your existing AuraBeat password to verify ownership before linking Google Sign-In.
              </p>
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-300">Existing AuraBeat Password</label>
              <div className="relative mt-1">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="password"
                  required
                  autoFocus
                  value={linkPassword}
                  onChange={(e) => setLinkPassword(e.target.value)}
                  placeholder="Enter your AuraBeat password"
                  className="w-full pl-9 pr-3 py-2 bg-[#070b14] border border-white/15 focus:border-cyan-400 rounded-xl text-xs text-white focus:outline-none"
                />
              </div>
            </div>

            {displayedError && (
              <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-700/50 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
                <span>{displayedError}</span>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setLinkPassword("");
                  setError(null);
                  if (onClearGooglePending) onClearGooglePending();
                }}
                className="flex-1 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-bold text-slate-200 transition-all"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || !linkPassword}
                className="flex-1 py-2.5 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Verify &amp; Link</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            {/* Primary Google Sign-In Section */}
            <div className="p-3.5 rounded-2xl bg-white/5 border border-cyan-500/25 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-cyan-300">
                  Primary AuraBeat Login
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-400/30 font-bold">
                  Recommended
                </span>
              </div>
              <button
                type="button"
                onClick={handleGoogleLoginClick}
                className="w-full py-2.5 px-4 bg-white hover:bg-slate-100 text-slate-900 font-bold text-xs rounded-full flex items-center justify-center gap-2.5 shadow transition-all"
              >
                <GoogleIcon className="w-4 h-4" />
                <span>Continue with Google</span>
              </button>
              <p className="text-[10px] text-slate-400 text-center leading-relaxed">
                New Google users are registered automatically. Connect your Spotify account separately inside AuraBeat.
              </p>

              {showGoogleConfigInfo && !googleFullOAuthEnabled && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-200 space-y-1.5">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    <span>Google OAuth Not Configured Yet</span>
                  </p>
                  <p className="text-amber-100/80 leading-relaxed">
                    Add <code className="text-cyan-300">GOOGLE_CLIENT_ID</code> and <code className="text-cyan-300">GOOGLE_CLIENT_SECRET</code> to your server <code className="text-cyan-300">.env</code> and register this redirect URI in Google Cloud Console:
                  </p>
                  <code className="block bg-black/50 p-1.5 rounded text-[10px] text-cyan-300 font-mono break-all select-all">
                    {googleRedirectUri || "http://127.0.0.1:4000/api/auth/google/callback"}
                  </code>
                </div>
              )}
            </div>

            {/* Divider */}
            <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider text-slate-400">
              <div className="flex-1 h-px bg-white/10" />
              <span>Or Email / Password</span>
              <div className="flex-1 h-px bg-white/10" />
            </div>

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-black/40 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => { setMode("login"); setError(null); }}
                className={`py-2 rounded-lg text-xs font-bold transition-all ${
                  mode === "login" ? "bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow" : "text-slate-400 hover:text-white"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode("signup"); setError(null); }}
                className={`py-2 rounded-lg text-xs font-bold transition-all ${
                  mode === "signup" ? "bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow" : "text-slate-400 hover:text-white"
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              {mode === "signup" && (
                <div>
                  <label className="text-[11px] font-bold text-slate-300">Display Name</label>
                  <div className="relative mt-1">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      className="w-full pl-9 pr-3 py-2 bg-[#070b14] border border-white/15 focus:border-cyan-400 rounded-xl text-xs text-white focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-300">Email Address</label>
                <div className="relative mt-1">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2 bg-[#070b14] border border-white/15 focus:border-cyan-400 rounded-xl text-xs text-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-300">Password</label>
                <div className="relative mt-1">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-9 pr-3 py-2 bg-[#070b14] border border-white/15 focus:border-cyan-400 rounded-xl text-xs text-white focus:outline-none"
                  />
                </div>
              </div>

              {displayedError && (
                <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-700/50 text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
                  <span>{displayedError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-full bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(34,211,238,0.35)] transition-all"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : mode === "signup" ? (
                  <UserPlus className="w-4 h-4" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{loading ? "Please wait..." : mode === "signup" ? "Create AuraBeat Account" : "Sign In"}</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
