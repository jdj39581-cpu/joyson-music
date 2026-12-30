import React, { useId } from "react";

/**
 * Original JOYSON VIBES brand mark: glowing cyan headphones surrounding a
 * 5-bar electric-blue/purple audio equalizer on a dark navy rounded tile.
 * Zero external image requests; GPU-friendly vector gradients.
 */
export default function BrandLogo({
  size = 38,
  animated = false,
  className = "",
  title = "JOYSON VIBES"
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const bgGrad = `${uid}-bg`;
  const rimGrad = `${uid}-rim`;
  const phoneGrad = `${uid}-phone`;
  const glowCyan = `${uid}-gc`;
  const glowPurple = `${uid}-gp`;
  const bar1Grad = `${uid}-b1`;
  const bar2Grad = `${uid}-b2`;
  const bar3Grad = `${uid}-b3`;
  const bar4Grad = `${uid}-b4`;
  const bar5Grad = `${uid}-b5`;
  const pulseGrad = `${uid}-pulse`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role="img"
      aria-label={title}
      className={`select-none flex-shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bgGrad} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#101a33" />
          <stop offset="55%" stopColor="#080e1f" />
          <stop offset="100%" stopColor="#050814" />
        </linearGradient>

        <linearGradient id={rimGrad} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.55" />
          <stop offset="55%" stopColor="#3b82f6" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.5" />
        </linearGradient>

        <radialGradient id={glowCyan} cx="38%" cy="46%" r="48%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.32" />
          <stop offset="55%" stopColor="#0ea5e9" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
        </radialGradient>

        <radialGradient id={glowPurple} cx="68%" cy="62%" r="46%">
          <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.28" />
          <stop offset="60%" stopColor="#3b82f6" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={phoneGrad} x1="15%" y1="20%" x2="88%" y2="82%">
          <stop offset="0%" stopColor="#67e8f9" />
          <stop offset="38%" stopColor="#22d3ee" />
          <stop offset="72%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#8b5cf6" />
        </linearGradient>

        <linearGradient id={bar1Grad} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#0284c7" />
          <stop offset="100%" stopColor="#67e8f9" />
        </linearGradient>
        <linearGradient id={bar2Grad} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#2563eb" />
          <stop offset="55%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#a5f3fc" />
        </linearGradient>
        <linearGradient id={bar3Grad} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#7c3aed" />
          <stop offset="48%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#cffafe" />
        </linearGradient>
        <linearGradient id={bar4Grad} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#6d28d9" />
          <stop offset="55%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#67e8f9" />
        </linearGradient>
        <linearGradient id={bar5Grad} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#5b21b6" />
          <stop offset="100%" stopColor="#a78bfa" />
        </linearGradient>

        <linearGradient id={pulseGrad} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="35%" stopColor="#22d3ee" stopOpacity="0.65" />
          <stop offset="65%" stopColor="#3b82f6" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Dark navy rounded tile */}
      <rect x="4" y="4" width="92" height="92" rx="24" fill={`url(#${bgGrad})`} stroke={`url(#${rimGrad})`} strokeWidth="1.8" />

      {/* Subtle dual-tone ambient glow inside tile */}
      <rect x="5" y="5" width="90" height="90" rx="23" fill={`url(#${glowCyan})`} />
      <rect x="5" y="5" width="90" height="90" rx="23" fill={`url(#${glowPurple})`} />

      {/* Soft halo behind headphone arch */}
      <path
        d="M21.5 55 C21.5 22.5, 78.5 22.5, 78.5 55"
        fill="none"
        stroke={`url(#${phoneGrad})`}
        strokeWidth="12"
        strokeLinecap="round"
        opacity="0.18"
      />

      {/* Sculpted glowing headphone arch */}
      <path
        d="M21.5 55 C21.5 22.5, 78.5 22.5, 78.5 55"
        fill="none"
        stroke={`url(#${phoneGrad})`}
        strokeWidth="6.4"
        strokeLinecap="round"
      />

      {/* Crisp inner specular highlight along headband */}
      <path
        d="M27.5 39.5 C36 27, 64 27, 72.5 39.5"
        fill="none"
        stroke="#e0f2fe"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.58"
      />

      {/* Left earcup + cushion */}
      <rect x="14.5" y="48.5" width="12.5" height="26.5" rx="6.25" fill={`url(#${phoneGrad})`} opacity="0.22" />
      <rect x="16" y="50" width="9.8" height="23.5" rx="4.9" fill={`url(#${phoneGrad})`} />
      <rect x="24.2" y="53.5" width="4.4" height="16.5" rx="2.2" fill="#0b152a" stroke="#67e8f9" strokeWidth="0.9" strokeOpacity="0.65" />

      {/* Right earcup + cushion */}
      <rect x="73" y="48.5" width="12.5" height="26.5" rx="6.25" fill={`url(#${phoneGrad})`} opacity="0.22" />
      <rect x="74.2" y="50" width="9.8" height="23.5" rx="4.9" fill={`url(#${phoneGrad})`} />
      <rect x="71.4" y="53.5" width="4.4" height="16.5" rx="2.2" fill="#0b152a" stroke="#a78bfa" strokeWidth="0.9" strokeOpacity="0.65" />

      {/* 5-bar stylized audio equalizer */}
      <g className={animated ? "jv-eq-group" : ""}>
        <rect
          x="34.5" y="50.5" width="4.2" height="15" rx="2.1"
          fill={`url(#${bar1Grad})`}
          className={animated ? "jv-eq-bar jv-eq-bar-1" : ""}
        />
        <rect
          x="41.2" y="44" width="4.2" height="28" rx="2.1"
          fill={`url(#${bar2Grad})`}
          className={animated ? "jv-eq-bar jv-eq-bar-2" : ""}
        />
        <rect
          x="47.9" y="39.5" width="4.2" height="37" rx="2.1"
          fill={`url(#${bar3Grad})`}
          className={animated ? "jv-eq-bar jv-eq-bar-3" : ""}
        />
        <rect
          x="54.6" y="44.5" width="4.2" height="27" rx="2.1"
          fill={`url(#${bar4Grad})`}
          className={animated ? "jv-eq-bar jv-eq-bar-4" : ""}
        />
        <rect
          x="61.3" y="51" width="4.2" height="14" rx="2.1"
          fill={`url(#${bar5Grad})`}
          className={animated ? "jv-eq-bar jv-eq-bar-5" : ""}
        />
      </g>

      {/* Subtle acoustic pulse arc grounding the mark */}
      <path
        d="M32 82 Q50 87 68 82"
        fill="none"
        stroke={`url(#${pulseGrad})`}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
