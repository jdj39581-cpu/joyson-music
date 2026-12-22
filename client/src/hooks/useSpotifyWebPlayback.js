// src/hooks/useSpotifyWebPlayback.js
import { useEffect, useRef, useState, useCallback } from "react";

export default function useSpotifyWebPlayback({
  enabled,
  hasPremium,
  initialVolume = 0.85,
  onTrackEnded,
  onSdkError
}) {
  const playerRef = useRef(null);
  const [deviceId, setDeviceId] = useState(null);
  const [isReady, setIsReady] = useState(false);
  const [sdkError, setSdkError] = useState(null);
  const [sdkPlaybackState, setSdkPlaybackState] = useState({
    paused: true,
    positionMs: 0,
    durationMs: 0,
    timestamp: 0,
    trackUri: null
  });

  const prevStateRef = useRef({ paused: true, positionMs: 0, trackUri: null });
  const volumeRef = useRef(initialVolume);
  volumeRef.current = initialVolume;

  useEffect(() => {
    if (!enabled || !hasPremium) {
      if (playerRef.current) {
        try { playerRef.current.disconnect(); } catch (e) {}
        playerRef.current = null;
      }
      setDeviceId(null);
      setIsReady(false);
      return;
    }

    let cancelled = false;

    const initPlayer = () => {
      if (cancelled || !window.Spotify || playerRef.current) return;

      const player = new window.Spotify.Player({
        name: "AuraBeat Web Player",
        getOAuthToken: async (cb) => {
          try {
            const res = await fetch("/api/spotify/token", { credentials: "include" });
            if (res.ok) {
              const data = await res.json();
              if (data.accessToken) cb(data.accessToken);
            }
          } catch (e) {}
        },
        volume: volumeRef.current
      });

      player.addListener("ready", ({ device_id }) => {
        if (cancelled) return;
        setDeviceId(device_id);
        setIsReady(true);
        setSdkError(null);
      });

      player.addListener("not_ready", () => {
        if (cancelled) return;
        setIsReady(false);
      });

      player.addListener("initialization_error", ({ message }) => {
        if (cancelled) return;
        setSdkError(message);
        if (onSdkError) onSdkError(message);
      });

      player.addListener("authentication_error", ({ message }) => {
        if (cancelled) return;
        setSdkError(message);
        if (onSdkError) onSdkError(message);
      });

      player.addListener("account_error", ({ message }) => {
        if (cancelled) return;
        setSdkError(message || "Spotify Premium is required for direct Web Playback SDK streaming.");
        setIsReady(false);
        if (onSdkError) onSdkError(message);
      });

      player.addListener("player_state_changed", (state) => {
        if (cancelled || !state) return;
        const trackUri = state.track_window?.current_track?.uri || null;
        const pos = state.position || 0;
        const dur = state.duration || 0;
        const paused = Boolean(state.paused);

        // Detect natural track end (was playing near end, now paused at 0)
        const prev = prevStateRef.current;
        if (!prev.paused && paused && pos === 0 && prev.positionMs > 1000 && trackUri === prev.trackUri) {
          if (onTrackEnded) onTrackEnded();
        }
        prevStateRef.current = { paused, positionMs: pos, trackUri };

        setSdkPlaybackState({
          paused,
          positionMs: pos,
          durationMs: dur,
          timestamp: performance.now(),
          trackUri
        });
      });

      player.connect();
      playerRef.current = player;
    };

    if (window.Spotify) {
      initPlayer();
    } else {
      const prevCallback = window.onSpotifyWebPlaybackSDKReady;
      window.onSpotifyWebPlaybackSDKReady = () => {
        if (typeof prevCallback === "function") prevCallback();
        initPlayer();
      };

      if (!document.getElementById("spotify-web-playback-sdk")) {
        const script = document.createElement("script");
        script.id = "spotify-web-playback-sdk";
        script.src = "https://sdk.scdn.co/spotify-player.js";
        script.async = true;
        document.body.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (playerRef.current) {
        try { playerRef.current.disconnect(); } catch (e) {}
        playerRef.current = null;
      }
    };
  }, [enabled, hasPremium]);

  const playUris = useCallback(async (uris, positionMs = 0) => {
    if (!deviceId || !uris || uris.length === 0) return false;
    try {
      const res = await fetch("/api/spotify/play", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ deviceId, uris, positionMs })
      });
      return res.ok;
    } catch (e) {
      return false;
    }
  }, [deviceId]);

  const pause = useCallback(async () => {
    if (playerRef.current) {
      try { await playerRef.current.pause(); } catch (e) {}
    }
  }, []);

  const resume = useCallback(async () => {
    if (playerRef.current) {
      try { await playerRef.current.resume(); } catch (e) {}
    }
  }, []);

  const seek = useCallback(async (positionMs) => {
    if (playerRef.current) {
      try { await playerRef.current.seek(Math.max(0, Math.round(positionMs))); } catch (e) {}
    }
  }, []);

  const setVolume = useCallback(async (vol) => {
    if (playerRef.current) {
      try { await playerRef.current.setVolume(Math.max(0, Math.min(1, vol))); } catch (e) {}
    }
  }, []);

  return {
    player: playerRef.current,
    deviceId,
    isReady,
    sdkError,
    sdkPlaybackState,
    playUris,
    pause,
    resume,
    seek,
    setVolume
  };
}
