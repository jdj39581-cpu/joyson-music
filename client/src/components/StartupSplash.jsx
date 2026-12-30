import React, { useEffect, useState, useCallback } from "react";
import BrandLogo from "./BrandLogo.jsx";

const SPLASH_SESSION_KEY = "joyson_vibes_splash_shown";

function hasShownSplashThisSession() {
  try {
    return sessionStorage.getItem(SPLASH_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function markSplashShownThisSession() {
  try {
    sessionStorage.setItem(SPLASH_SESSION_KEY, "1");
  } catch {
    // Ignore storage errors in private/restricted browsers
  }
}

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

/**
 * Lightweight ~2.0s GPU-composited startup splash overlay.
 * - Plays once per fresh tab/app launch (sessionStorage guard).
 * - Never delays API initialization (renders above the already-mounted App).
 * - No autoplay music, no heavy libraries, respects prefers-reduced-motion.
 */
export default function StartupSplash() {
  const [phase, setPhase] = useState(() => (hasShownSplashThisSession() ? "done" : "active"));

  const dismiss = useCallback(() => {
    setPhase((prev) => (prev === "done" ? prev : "exiting"));
  }, []);

  useEffect(() => {
    if (phase === "done") return;

    markSplashShownThisSession();
    const reduced = prefersReducedMotion();

    // Respect reduced motion: show brief static frame then unmount immediately
    if (reduced) {
      const doneTimer = setTimeout(() => setPhase("done"), 350);
      return () => clearTimeout(doneTimer);
    }

    const exitTimer = setTimeout(() => {
      setPhase("exiting");
    }, 1680);

    const doneTimer = setTimeout(() => {
      setPhase("done");
    }, 2120);

    return () => {
      clearTimeout(exitTimer);
      clearTimeout(doneTimer);
    };
  }, []); // Run strictly once on initial app launch

  useEffect(() => {
    if (phase !== "exiting") return;
    const t = setTimeout(() => setPhase("done"), 460);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === "done") return null;

  const isExiting = phase === "exiting";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="JOYSON VIBES — Feel every mood. Live every beat."
      onClick={dismiss}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#050814] select-none overflow-hidden cursor-pointer transition-[opacity,transform] duration-[420ms] ease-out will-change-[opacity,transform] ${
        isExiting ? "opacity-0 scale-[1.03] pointer-events-none" : "opacity-100 scale-100"
      }`}
    >
      {/* Lightweight GPU-friendly radial glow backdrop (no heavy CSS blur filters) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-[360px] h-[360px] sm:w-[480px] sm:h-[480px] rounded-full aura-glow-orb-cyan jv-splash-orb"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 w-[360px] h-[360px] sm:w-[480px] sm:h-[480px] rounded-full aura-glow-orb-blue jv-splash-orb-delayed"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[320px] h-[320px] sm:w-[440px] sm:h-[440px] rounded-full jv-splash-halo"
      />

      {/* Main animated emblem + brand reveal */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        <div className="jv-splash-logo relative">
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-[28px] bg-cyan-400/20 scale-110 jv-splash-ring"
          />
          <BrandLogo size={116} animated className="relative drop-shadow-[0_12px_32px_rgba(34,211,238,0.28)]" />
        </div>

        <h1 className="jv-splash-title mt-6 text-3xl sm:text-4xl font-extrabold tracking-[0.18em] text-white uppercase">
          <span className="bg-gradient-to-r from-cyan-200 via-sky-300 to-violet-300 bg-clip-text text-transparent jv-neon-text">
            JOYSON VIBES
          </span>
        </h1>

        <p className="jv-splash-tagline mt-2.5 text-xs sm:text-sm font-medium tracking-[0.12em] text-slate-300/90">
          Feel every mood. Live every beat.
        </p>

        {/* Minimal thin electric sweep accent under tagline */}
        <div
          aria-hidden="true"
          className="jv-splash-line mt-4 h-[2px] w-32 rounded-full bg-gradient-to-r from-transparent via-cyan-400 to-violet-400"
        />
      </div>
    </div>
  );
}
