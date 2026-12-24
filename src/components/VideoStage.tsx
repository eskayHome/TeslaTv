import { useEffect, useRef, useState, useCallback, MutableRefObject } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCw,
  PanelRightClose,
  PanelRightOpen,
  Monitor,
  Star,
  Plus,
  PlayCircle,
  AlertTriangle,
  SlidersHorizontal,
  ArrowLeft,
  RotateCcw,
} from 'lucide-react';
import { Channel, PlaybackStats, PlayerSettings } from '../types/iptv';
import {
  BUFFER_PROFILES,
  applyCorsProxy,
  isMixedContentUrl,
  loadResumePosition,
  rewriteTsToM3u8,
  saveResumePosition,
} from '../lib/settings';
import idleStageImg from '../assets/images/player_idle_stage_1798123846435.jpg';

export interface VideoStageHandle {
  togglePlayPause: () => void;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  skipBy: (deltaSeconds: number) => void;
}

interface VideoStageProps {
  channel: Channel | null;
  hasAnySources: boolean;
  settings: PlayerSettings;
  isFavorite: boolean;
  sidebarOpen: boolean;
  theaterMode: boolean;
  onPrevChannel: () => void;
  onNextChannel: () => void;
  onToggleFavorite: () => void;
  onToggleSidebar: () => void;
  onToggleTheater: () => void;
  onBackToMain: () => void;
  onOpenSources: () => void;
  onLoadTestStreams: () => void;
  onUpdateSettings: (patch: Partial<PlayerSettings>) => void;
  controlRef?: MutableRefObject<VideoStageHandle | null>;
  pendingSeekRef?: MutableRefObject<{ itemId: string; seconds: number } | null>;
  onStatsChange?: (stats: PlaybackStats) => void;
}

const INITIAL_STATS: PlaybackStats = {
  state: 'idle',
  width: 0,
  height: 0,
  bufferSeconds: 0,
  bandwidthMbps: 0,
  droppedFrames: 0,
  engine: 'none',
  latencyMode: '',
  errorMessage: null,
  reconnectAttempt: 0,
  isLive: true,
  currentTime: 0,
  duration: 0,
  levels: [],
  activeLevel: -1,
  autoLevel: true,
};

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getBufferedAhead(video: HTMLVideoElement): number {
  try {
    const ct = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= ct + 0.5 && video.buffered.end(i) >= ct) {
        return Math.max(0, video.buffered.end(i) - ct);
      }
    }
    if (video.buffered.length > 0) {
      return Math.max(0, video.buffered.end(video.buffered.length - 1) - ct);
    }
  } catch {
    return 0;
  }
  return 0;
}

function getDroppedFrames(video: HTMLVideoElement): number {
  try {
    if (typeof video.getVideoPlaybackQuality === 'function') {
      return video.getVideoPlaybackQuality().droppedVideoFrames || 0;
    }
  } catch {
    // Ignore
  }
  return 0;
}

export function VideoStage({
  channel,
  hasAnySources,
  settings,
  isFavorite,
  sidebarOpen,
  theaterMode,
  onPrevChannel,
  onNextChannel,
  onToggleFavorite,
  onToggleSidebar,
  onToggleTheater,
  onBackToMain,
  onOpenSources,
  onLoadTestStreams,
  onUpdateSettings,
  controlRef,
  pendingSeekRef,
  onStatsChange,
}: VideoStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<{ destroy: () => void; unload?: () => void; detachMediaElement?: () => void; pause?: () => void } | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectCountRef = useRef(0);
  const stallTimerRef = useRef<number | null>(null);

  const [stats, setStats] = useState<PlaybackStats>(INITIAL_STATS);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<number | null>(null);
  const resumedIdRef = useRef<string | null>(null);
  const lastSavedSecRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, []);

  const destroyMpegts = useCallback(() => {
    const p = mpegtsRef.current;
    if (p) {
      mpegtsRef.current = null;
      try {
        p.pause?.();
        p.unload?.();
        p.detachMediaElement?.();
        p.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
  }, []);

  // Resolve effective stream URL (optional .ts -> .m3u8 and optional CORS proxy)
  const rawProxiedUrl = channel
    ? settings.corsProxyUrl.trim()
      ? applyCorsProxy(channel.url, settings.corsProxyUrl.trim())
      : channel.url
    : null;

  const resolvedUrl = channel
    ? (() => {
        let u = channel.url;
        if (settings.convertTsToM3u8 && channel.isTs) {
          u = rewriteTsToM3u8(u);
        }
        if (settings.corsProxyUrl.trim()) {
          u = applyCorsProxy(u, settings.corsProxyUrl.trim());
        }
        return u;
      })()
    : null;

  // Keep video volume & mute synced with settings
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.max(0, Math.min(1, settings.volume));
    v.muted = settings.muted;
  }, [settings.volume, settings.muted]);

  // Core playback lifecycle
  useEffect(() => {
    let effectCancelled = false;
    const video = videoRef.current;
    clearTimers();
    destroyHls();
    destroyMpegts();
    reconnectCountRef.current = 0;
    setQualityMenuOpen(false);

    if (!channel || !resolvedUrl || !video) {
      if (video) {
        video.removeAttribute('src');
        video.load();
      }
      setStats(INITIAL_STATS);
      return;
    }

    const profile = BUFFER_PROFILES[settings.bufferProfile];
    const mixedContentWarning = isMixedContentUrl(resolvedUrl);

    setStats({
      ...INITIAL_STATS,
      state: 'loading',
      latencyMode: profile.label,
      errorMessage: null,
    });

    const isLikelyHls =
      resolvedUrl.toLowerCase().includes('.m3u8') ||
      resolvedUrl.toLowerCase().includes('output=m3u8') ||
      resolvedUrl.toLowerCase().includes('type=m3u8');

    const scheduleReconnect = (reason: string) => {
      if (!settings.autoReconnect || reconnectCountRef.current >= 5) {
        setStats((prev) => ({
          ...prev,
          state: 'error',
          errorMessage: reason,
        }));
        return;
      }
      const attempt = reconnectCountRef.current + 1;
      reconnectCountRef.current = attempt;
      const delayMs = Math.min(8000, 1200 * attempt);
      setStats((prev) => ({
        ...prev,
        state: 'reconnecting',
        reconnectAttempt: attempt,
        errorMessage: null,
      }));
      reconnectTimerRef.current = window.setTimeout(() => {
        if (hlsRef.current) {
          hlsRef.current.startLoad();
          video.play().catch(() => {});
        } else {
          setReloadNonce((n) => n + 1);
        }
      }, delayMs);
    };

    const tryAutoPlay = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setStats((prev) => (prev.state === 'loading' ? { ...prev, state: 'paused' } : prev));
        });
      }
    };

    let fellBackToMpegts = false;

    const startMpegtsPlayer = async (targetUrl: string) => {
      destroyHls();
      destroyMpegts();
      try {
        const mod = await import('mpegts.js');
        if (effectCancelled) return;
        const mpegts = mod.default || mod;
        if (!mpegts.getFeatureList().mseLivePlayback) {
          setStats((prev) => ({
            ...prev,
            state: 'error',
            errorMessage: 'This browser does not support MSE live MPEG-TS playback. Try an HLS (.m3u8) stream.',
          }));
          return;
        }

        const stashBytes =
          settings.bufferProfile === 'fast-zap'
            ? 256 * 1024
            : settings.bufferProfile === 'stability-max'
              ? 1024 * 1024
              : 512 * 1024;

        const maxBackSec =
          settings.bufferProfile === 'fast-zap'
            ? 8
            : settings.bufferProfile === 'stability-max'
              ? 25
              : 15;

        const player = mpegts.createPlayer(
          {
            type: 'mpegts',
            isLive: true,
            url: targetUrl,
            cors: true,
          },
          {
            enableWorker: false,
            enableStashBuffer: true,
            stashInitialSize: stashBytes,
            liveBufferLatencyChasing: settings.bufferProfile === 'fast-zap',
            liveBufferLatencyMaxLatency: 4,
            liveBufferLatencyMinRemain: 1.5,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: maxBackSec,
            autoCleanupMinBackwardDuration: Math.max(4, Math.floor(maxBackSec / 2)),
            lazyLoad: false,
          }
        );

        mpegtsRef.current = player;
        setStats((prev) => ({ ...prev, engine: 'mpegts.js', state: 'loading', errorMessage: null }));

        player.on(mpegts.Events.ERROR, (errorType: string, errorDetail: string) => {
          if (effectCancelled) return;
          destroyMpegts();
          const baseHint = isMixedContentUrl(targetUrl)
            ? 'Blocked insecure HTTP .ts stream on HTTPS page. Enable your HTTPS Cloudflare Worker proxy in Tuning.'
            : `MPEG-TS stream error (${errorDetail || errorType}). Ensure your Cloudflare Worker proxy allows streaming and the channel is online.`;
          scheduleReconnect(baseHint);
        });

        player.attachMediaElement(video);
        player.load();
        tryAutoPlay();
      } catch (err) {
        if (effectCancelled) return;
        setStats((prev) => ({
          ...prev,
          state: 'error',
          errorMessage: err instanceof Error ? err.message : 'Unable to start MPEG-TS player.',
        }));
      }
    };

    // Play raw MPEG-TS directly via mpegts.js when .ts URL is not rewritten to .m3u8
    const shouldPlayDirectTs = channel.isTs && !settings.convertTsToM3u8;

    // Use hls.js when enabled and supported
    const useHlsJs = settings.decoderMode === 'hlsjs' && Hls.isSupported() && isLikelyHls;

    if (shouldPlayDirectTs) {
      void startMpegtsPlayer(rawProxiedUrl || resolvedUrl);
    } else if (useHlsJs) {
      const hls = new Hls({
        enableWorker: settings.useWebWorker,
        lowLatencyMode: false,
        maxBufferLength: profile.targetBufferSec,
        maxMaxBufferLength: profile.maxBufferSec,
        maxBufferSize: profile.maxBufferBytes,
        backBufferLength: profile.backBufferSec,
        liveSyncDurationCount: profile.liveSyncDurationCount,
        liveMaxLatencyDurationCount: profile.liveSyncDurationCount + 6,
        capLevelToPlayerSize: true,
        capLevelOnFPSDrop: true,
        startLevel: -1,
        abrEwmaDefaultEstimate: profile.abrDefaultBps,
        manifestLoadingMaxRetry: profile.manifestRetries,
        manifestLoadingTimeOut: profile.manifestTimeoutMs,
        fragLoadingMaxRetry: profile.fragRetries,
        fragLoadingTimeOut: profile.fragTimeoutMs,
        levelLoadingMaxRetry: profile.manifestRetries,
        levelLoadingTimeOut: profile.manifestTimeoutMs,
        progressive: false,
        enableSoftwareAES: true,
      });

      hlsRef.current = hls;
      setStats((prev) => ({ ...prev, engine: 'hls.js' }));

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        const levels = (data.levels || []).map((lvl, idx) => ({
          index: idx,
          height: lvl.height || 0,
          bitrate: lvl.bitrate || 0,
        }));

        // Apply resolution cap for Intel Atom smoothness
        if (settings.resolutionCap !== 'auto' && levels.length > 0) {
          const maxH = Number(settings.resolutionCap);
          let bestIdx = -1;
          for (let i = 0; i < levels.length; i++) {
            if (levels[i].height > 0 && levels[i].height <= maxH) {
              bestIdx = i;
            }
          }
          hls.autoLevelCapping = bestIdx >= 0 ? bestIdx : 0;
        } else {
          hls.autoLevelCapping = -1;
        }

        setStats((prev) => ({
          ...prev,
          levels,
          autoLevel: hls.autoLevelEnabled,
          activeLevel: hls.currentLevel,
        }));
        tryAutoPlay();
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        setStats((prev) => ({
          ...prev,
          activeLevel: data.level,
          autoLevel: hls.autoLevelEnabled,
        }));
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        reconnectCountRef.current = 0;
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          tryAutoPlay();
          return;
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // If .ts -> .m3u8 rewrite failed, auto-fallback to raw .ts via mpegts.js
          if (channel.isTs && settings.convertTsToM3u8 && !fellBackToMpegts && rawProxiedUrl) {
            fellBackToMpegts = true;
            void startMpegtsPlayer(rawProxiedUrl);
            return;
          }
          const hint = mixedContentWarning
            ? 'Blocked insecure HTTP stream on HTTPS page. Use an HTTPS playlist or configure a CORS/HTTPS proxy in Tuning.'
            : 'Network or CORS error loading stream. Verify playlist URL, provider availability, or CORS proxy in Tuning.';
          scheduleReconnect(hint);
          return;
        }

        destroyHls();
        setStats((prev) => ({
          ...prev,
          state: 'error',
          errorMessage: mixedContentWarning
            ? 'HTTP stream blocked on HTTPS host. Add a proxy in Tuning or use HTTPS streams.'
            : 'Unable to decode this stream format in the browser.',
        }));
      });

      hls.loadSource(resolvedUrl);
      hls.attachMedia(video);
    } else {
      // Native fallback (MP4, WebM, Safari HLS, or explicit native mode)
      setStats((prev) => ({ ...prev, engine: 'native' }));
      video.src = resolvedUrl;
      video.load();
      tryAutoPlay();
    }

    const onPlaying = () => {
      if (stallTimerRef.current !== null) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      reconnectCountRef.current = 0;
      setStats((prev) => ({
        ...prev,
        state: 'playing',
        errorMessage: null,
        reconnectAttempt: 0,
      }));
    };

    const onPause = () => {
      setStats((prev) => (prev.state === 'error' || prev.state === 'reconnecting' ? prev : { ...prev, state: 'paused' }));
    };

    const onWaiting = () => {
      setStats((prev) => (prev.state === 'error' || prev.state === 'reconnecting' ? prev : { ...prev, state: 'buffering' }));
      if (settings.autoReconnect && stallTimerRef.current === null) {
        stallTimerRef.current = window.setTimeout(() => {
          stallTimerRef.current = null;
          if (hlsRef.current) {
            hlsRef.current.startLoad();
          }
        }, 10000);
      }
    };

    const onError = () => {
      if (hlsRef.current || mpegtsRef.current) return; // Handled by engine listener
      const msg = mixedContentWarning
        ? 'Blocked insecure HTTP stream on HTTPS page. Use HTTPS streams or add a proxy in Tuning.'
        : 'Stream failed to play. It may be offline, CORS-blocked, or using an unsupported codec.';
      setStats((prev) => ({ ...prev, state: 'error', errorMessage: msg }));
    };

    const onLoadedMetadata = () => {
      const isVodItem = channel.kind === 'movie' || channel.kind === 'series';
      if (pendingSeekRef?.current && pendingSeekRef.current.itemId === channel.id) {
        const targetSec = pendingSeekRef.current.seconds;
        pendingSeekRef.current = null;
        resumedIdRef.current = channel.id;
        if (targetSec > 2 && Number.isFinite(video.duration) && targetSec < video.duration * 0.98) {
          try {
            video.currentTime = targetSec;
          } catch {
            // Ignore seek failure before buffer ready
          }
          return;
        }
      }
      if (isVodItem && resumedIdRef.current !== channel.id && Number.isFinite(video.duration) && video.duration > 30) {
        resumedIdRef.current = channel.id;
        const saved = loadResumePosition(channel.id);
        if (saved > 10 && saved < video.duration * 0.95) {
          try {
            video.currentTime = saved;
          } catch {
            // Ignore seek failure before buffer ready
          }
        }
      }
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('error', onError);
    video.addEventListener('loadedmetadata', onLoadedMetadata);

    // Gentle 1s telemetry poll (zero overhead on Intel Atom)
    const statsInterval = window.setInterval(() => {
      const hls = hlsRef.current;
      const bufSec = getBufferedAhead(video);
      const bwMbps = hls && hls.bandwidthEstimate ? hls.bandwidthEstimate / 1_000_000 : 0;
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      const ct = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const isLive = dur === 0 && channel.kind !== 'movie' && channel.kind !== 'series';

      if (!isLive && dur > 0 && Math.abs(ct - lastSavedSecRef.current) >= 5) {
        lastSavedSecRef.current = ct;
        saveResumePosition(channel.id, ct, dur);
      }

      setStats((prev) => ({
        ...prev,
        width: video.videoWidth || prev.width,
        height: video.videoHeight || prev.height,
        bufferSeconds: bufSec,
        bandwidthMbps: bwMbps,
        droppedFrames: getDroppedFrames(video),
        isLive,
        currentTime: ct,
        duration: dur,
      }));
    }, 1000);

    return () => {
      effectCancelled = true;
      window.clearInterval(statsInterval);
      clearTimers();
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('error', onError);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      destroyHls();
      destroyMpegts();
    };
  }, [
    channel?.id,
    resolvedUrl,
    rawProxiedUrl,
    reloadNonce,
    settings.bufferProfile,
    settings.decoderMode,
    settings.useWebWorker,
    settings.autoReconnect,
    settings.convertTsToM3u8,
    settings.resolutionCap,
    clearTimers,
    destroyHls,
    destroyMpegts,
  ]);

  // Live update resolution cap if changed while playing
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || !hls.levels || hls.levels.length === 0) return;
    if (settings.resolutionCap === 'auto') {
      hls.autoLevelCapping = -1;
      return;
    }
    const maxH = Number(settings.resolutionCap);
    let bestIdx = -1;
    for (let i = 0; i < hls.levels.length; i++) {
      const h = hls.levels[i].height || 0;
      if (h > 0 && h <= maxH) bestIdx = i;
    }
    hls.autoLevelCapping = bestIdx >= 0 ? bestIdx : 0;
  }, [settings.resolutionCap]);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Optional auto-hide controls in theater/fullscreen
  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (settings.autoHideControls && channel && stats.state === 'playing') {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
        setQualityMenuOpen(false);
      }, 4000);
    }
  }, [settings.autoHideControls, channel, stats.state]);

  useEffect(() => {
    if (!settings.autoHideControls) {
      setControlsVisible(true);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    }
  }, [settings.autoHideControls]);

  const togglePlayPause = useCallback(() => {
    const v = videoRef.current;
    if (!v || !channel) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [channel]);

  useEffect(() => {
    if (!controlRef) return;
    controlRef.current = {
      togglePlayPause,
      play: () => {
        const v = videoRef.current;
        if (v && channel) v.play().catch(() => {});
      },
      pause: () => {
        const v = videoRef.current;
        if (v) v.pause();
      },
      seekTo: (seconds: number) => {
        const v = videoRef.current;
        if (!v || !Number.isFinite(seconds)) return;
        const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : seconds;
        const target = Math.max(0, Math.min(maxDur, seconds));
        try {
          v.currentTime = target;
          setStats((prev) => ({ ...prev, currentTime: target }));
        } catch {
          // Ignore seek errors before metadata is loaded
        }
      },
      skipBy: (deltaSeconds: number) => {
        const v = videoRef.current;
        if (!v || !Number.isFinite(deltaSeconds)) return;
        const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
        const target = Math.max(0, Math.min(maxDur, v.currentTime + deltaSeconds));
        try {
          v.currentTime = target;
          setStats((prev) => ({ ...prev, currentTime: target }));
        } catch {
          // Ignore
        }
      },
    };
    return () => {
      controlRef.current = null;
    };
  }, [controlRef, togglePlayPause, channel]);

  useEffect(() => {
    onStatsChange?.(stats);
  }, [stats, onStatsChange]);

  const toggleFullscreen = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        // Tesla MCU2 fallback: toggle theater mode when browser restricts fullscreen
        onToggleTheater();
      });
    } else {
      onToggleTheater();
    }
  }, [onToggleTheater]);

  const selectQualityLevel = useCallback((levelIndex: number) => {
    const hls = hlsRef.current;
    if (!hls) return;
    if (levelIndex === -1) {
      hls.currentLevel = -1;
      setStats((prev) => ({ ...prev, autoLevel: true }));
    } else {
      hls.currentLevel = levelIndex;
      setStats((prev) => ({ ...prev, autoLevel: false, activeLevel: levelIndex }));
    }
    setQualityMenuOpen(false);
  }, []);

  const handleBackClick = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      if (theaterMode) onBackToMain();
      return;
    }
    onBackToMain();
  }, [theaterMode, onBackToMain]);

  const isPlaying = stats.state === 'playing';
  const showVideoElement = Boolean(channel);

  return (
    <div
      ref={stageRef}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      className="flex-1 min-w-0 flex flex-col bg-[#000000] relative select-none"
    >
      {/* Video Plane — kept completely clean of CSS blur/shadows for direct hardware compositing */}
      <div className="flex-1 min-h-0 relative bg-[#000000] flex items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          autoPlay
          preload="auto"
          onClick={togglePlayPause}
          className={`w-full h-full ${
            settings.aspectMode === 'cover' ? 'object-cover' : 'object-contain'
          } ${showVideoElement ? 'block' : 'hidden'}`}
        />

        {/* Idle Stage Backdrop (unmounts completely while video plays) */}
        {!channel && (
          <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
            <img
              src={idleStageImg}
              alt=""
              className="absolute inset-0 w-full h-full object-cover opacity-75"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090a0c] via-[#090a0c]/55 to-[#090a0c]/30" />
            <div className="relative z-10 max-w-lg px-6 text-center">
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white [text-wrap:balance]">
                {hasAnySources ? 'Select a channel to begin' : 'Live TV tuned for Tesla Intel'}
              </h1>
              <p className="mt-3 text-sm sm:text-[15px] text-[#c7ccd4] leading-relaxed">
                {hasAnySources
                  ? 'Tap any channel in the list or use Prev and Next controls below to switch streams.'
                  : 'Upload an M3U playlist, paste a link, or connect Xtream Codes. Everything stays private inside your browser.'}
              </p>
              {!hasAnySources && (
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={onOpenSources}
                    className="h-12 px-6 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-4 w-4" />
                    Add Playlist
                  </button>
                  <button
                    type="button"
                    onClick={onLoadTestStreams}
                    className="h-12 px-6 rounded-lg bg-[#181b21] hover:bg-[#232730] text-[#f4f5f7] border border-[#2f3542] text-sm font-medium inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <PlayCircle className="h-4 w-4" />
                    Load Test Streams
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Clear Back button in Theater / Fullscreen mode */}
        {(theaterMode || isFullscreen) && (
          <button
            type="button"
            onClick={handleBackClick}
            className={`absolute top-4 left-4 z-20 h-11 px-4 rounded-lg bg-[#0b0d11]/90 hover:bg-[#1a1e26] border border-[#2a2f3a] text-sm font-medium text-white inline-flex items-center gap-2 cursor-pointer transition-opacity duration-150 ${
              controlsVisible || !channel ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        )}

        {/* Minimal Loading / Buffering / Reconnecting Overlay */}
        {channel && (stats.state === 'loading' || stats.state === 'buffering' || stats.state === 'reconnecting') && (
          <div
            className={`pointer-events-none absolute left-4 bg-[#0b0d11]/90 border border-[#2a2f3a] rounded-lg px-3.5 py-2 flex items-center gap-2.5 text-sm text-[#f4f5f7] ${
              theaterMode || isFullscreen ? 'top-18' : 'top-4'
            }`}
          >
            <span className="h-2.5 w-2.5 rounded-full border-2 border-[#e31937] border-t-transparent animate-spin" />
            <span>
              {stats.state === 'reconnecting'
                ? `Reconnecting (attempt ${stats.reconnectAttempt}/5)`
                : stats.state === 'loading'
                  ? 'Connecting stream'
                  : 'Buffering'}
            </span>
          </div>
        )}

        {/* Actionable Error Banner */}
        {channel && stats.state === 'error' && (
          <div className="absolute inset-0 bg-[#090a0c]/92 flex items-center justify-center p-6">
            <div className="max-w-md w-full bg-[#111317] border border-[#2b303c] rounded-xl p-6 text-center">
              <div className="h-11 w-11 mx-auto rounded-lg bg-[#e31937]/15 text-[#e31937] flex items-center justify-center mb-4">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <h2 className="text-base font-semibold text-white">Playback interrupted</h2>
              <p className="mt-2 text-sm text-[#a6adbb] leading-relaxed">
                {stats.errorMessage || 'Could not load this stream.'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="h-11 px-5 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <RotateCw className="h-4 w-4" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={onNextChannel}
                  className="h-11 px-5 rounded-lg bg-[#1c2028] hover:bg-[#262b36] text-[#f4f5f7] border border-[#2f3542] text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <SkipForward className="h-4 w-4" />
                  Next Channel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Flat Hardware-Friendly Control Strip (always cleanly separated below video) */}
      <div
        className={`bg-[#0e1014] border-t border-[#20242d] px-3 sm:px-4 py-2.5 transition-opacity duration-150 ${
          controlsVisible || !channel ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* VOD Seek Bar (Movies & TV Episodes) */}
        {channel && !stats.isLive && stats.duration > 0 && (
          <div className="mb-2.5 flex items-center gap-3">
            <span className="font-mono text-[11px] tabular-nums text-[#c7ccd4] w-12 text-right shrink-0">
              {formatTime(stats.currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={stats.duration}
              step={1}
              value={Math.min(stats.currentTime, stats.duration)}
              onChange={(e) => {
                const target = Number(e.target.value);
                const v = videoRef.current;
                if (v) {
                  v.currentTime = target;
                  setStats((prev) => ({ ...prev, currentTime: target }));
                }
              }}
              aria-label="Seek timeline"
              className="cabin-slider flex-1"
            />
            <span className="font-mono text-[11px] tabular-nums text-[#8e95a3] w-12 shrink-0">
              {formatTime(stats.duration)}
            </span>
          </div>
        )}

        <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
          {/* Left: Back & Transport Buttons (touch-safe targets) */}
          <div className="flex items-center gap-1.5 shrink-0">
            {(channel || theaterMode || isFullscreen) && (
              <button
                type="button"
                onClick={handleBackClick}
                aria-label={theaterMode || isFullscreen ? 'Exit fullscreen' : 'Back to main screen'}
                title={theaterMode || isFullscreen ? 'Exit fullscreen' : 'Back to main screen'}
                className="h-11 px-3 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-[#f4f5f7] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-100 whitespace-nowrap"
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Back</span>
              </button>
            )}
            <button
              type="button"
              onClick={onPrevChannel}
              disabled={!hasAnySources}
              aria-label="Previous channel"
              className="h-11 w-11 rounded-lg bg-[#161920] hover:bg-[#21252f] disabled:opacity-40 text-[#f4f5f7] flex items-center justify-center cursor-pointer transition-colors duration-100"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            {channel && !stats.isLive && stats.duration > 0 && (
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (v) v.currentTime = Math.max(0, v.currentTime - 10);
                }}
                aria-label="Back 10 seconds"
                title="Back 10 seconds"
                className="h-11 px-2 rounded-lg bg-[#161920] hover:bg-[#21252f] text-[#f4f5f7] text-[11px] font-mono tabular-nums inline-flex items-center gap-0.5 cursor-pointer transition-colors duration-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                10
              </button>
            )}
            <button
              type="button"
              onClick={togglePlayPause}
              disabled={!channel}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="h-11 w-12 rounded-lg bg-[#e31937] hover:bg-[#c8142f] disabled:bg-[#232730] disabled:text-[#6b7280] text-white flex items-center justify-center cursor-pointer transition-colors duration-100"
            >
              {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
            </button>
            {channel && !stats.isLive && stats.duration > 0 && (
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (v && Number.isFinite(v.duration)) {
                    v.currentTime = Math.min(v.duration, v.currentTime + 10);
                  }
                }}
                aria-label="Forward 10 seconds"
                title="Forward 10 seconds"
                className="h-11 px-2 rounded-lg bg-[#161920] hover:bg-[#21252f] text-[#f4f5f7] text-[11px] font-mono tabular-nums inline-flex items-center gap-0.5 cursor-pointer transition-colors duration-100"
              >
                10
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onNextChannel}
              disabled={!hasAnySources}
              aria-label="Next channel"
              className="h-11 w-11 rounded-lg bg-[#161920] hover:bg-[#21252f] disabled:opacity-40 text-[#f4f5f7] flex items-center justify-center cursor-pointer transition-colors duration-100"
            >
              <SkipForward className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onUpdateSettings({ muted: !settings.muted })}
              aria-label={settings.muted ? 'Unmute' : 'Mute'}
              className="h-11 w-11 rounded-lg hover:bg-[#1b1f27] text-[#d1d5db] flex items-center justify-center cursor-pointer transition-colors duration-100"
            >
              {settings.muted || settings.volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.muted ? 0 : settings.volume}
              onChange={(e) => {
                const nextVol = Number(e.target.value);
                onUpdateSettings({ volume: nextVol, muted: nextVol === 0 });
              }}
              aria-label="Volume"
              className="cabin-slider hidden sm:block w-20"
            />
          </div>

          {/* Center: Now Playing Channel & Real Live Metrics (Zero-Pill) */}
          <div className="min-w-0 flex-1 order-3 lg:order-2 w-full lg:w-auto px-1">
            {channel ? (
              <div className="flex items-center gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-xs text-[#7f8796] tabular-nums shrink-0">
                      {channel.num}
                    </span>
                    <span className="text-sm font-semibold text-white truncate">
                      {channel.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#9ca3af] font-mono tabular-nums truncate mt-0.5">
                    {stats.state === 'playing' && stats.isLive && (
                      <>
                        <span className="inline-flex items-center gap-1.5 text-[#f4f5f7] font-sans font-medium">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#e31937]" />
                          Live
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="font-sans truncate">{channel.group}</span>
                    {settings.showLiveMetrics && stats.height > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{stats.height}p</span>
                      </>
                    )}
                    {settings.showLiveMetrics && stats.bufferSeconds > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{stats.bufferSeconds.toFixed(0)}s buf</span>
                      </>
                    )}
                    {settings.showLiveMetrics && stats.bandwidthMbps > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{stats.bandwidthMbps.toFixed(1)} Mbps</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-[#7f8796] truncate">
                {BUFFER_PROFILES[settings.bufferProfile].label} profile ready
                {settings.resolutionCap !== 'auto' ? ` · ${settings.resolutionCap}p cap` : ''}
              </div>
            )}
          </div>

          {/* Right: Quality, Aspect, Favorite, Reload, Sidebar, Fullscreen */}
          <div className="flex items-center gap-1 order-2 lg:order-3 shrink-0 relative">
            {channel && (
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove favorite' : 'Add favorite'}
                className={`h-11 w-11 rounded-lg flex items-center justify-center cursor-pointer transition-colors duration-100 ${
                  isFavorite
                    ? 'text-[#f59e0b] hover:bg-[#1b1f27]'
                    : 'text-[#9ca3af] hover:text-white hover:bg-[#1b1f27]'
                }`}
              >
                <Star className="h-4 w-4" fill={isFavorite ? 'currentColor' : 'none'} />
              </button>
            )}

            {channel && stats.levels.length > 1 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setQualityMenuOpen((v) => !v)}
                  aria-label="Stream quality"
                  className="h-11 px-2.5 rounded-lg hover:bg-[#1b1f27] text-[#d1d5db] text-xs font-mono tabular-nums inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>
                    {stats.autoLevel
                      ? 'Auto'
                      : stats.levels[stats.activeLevel]?.height
                        ? `${stats.levels[stats.activeLevel].height}p`
                        : 'Set'}
                  </span>
                </button>
                {qualityMenuOpen && (
                  <div className="absolute right-0 bottom-12 z-30 min-w-[140px] bg-[#14171d] border border-[#2a2f3a] rounded-lg p-1">
                    <button
                      type="button"
                      onClick={() => selectQualityLevel(-1)}
                      className={`w-full text-left px-3 py-2 text-xs rounded-md cursor-pointer ${
                        stats.autoLevel ? 'bg-[#e31937] text-white font-medium' : 'text-[#d1d5db] hover:bg-[#20242d]'
                      }`}
                    >
                      Auto ({settings.resolutionCap === 'auto' ? 'All' : `≤${settings.resolutionCap}p`})
                    </button>
                    {stats.levels.map((lvl) => (
                      <button
                        key={lvl.index}
                        type="button"
                        onClick={() => selectQualityLevel(lvl.index)}
                        className={`w-full text-left px-3 py-2 text-xs font-mono tabular-nums rounded-md cursor-pointer flex items-center justify-between gap-3 ${
                          !stats.autoLevel && stats.activeLevel === lvl.index
                            ? 'bg-[#e31937] text-white font-medium'
                            : 'text-[#d1d5db] hover:bg-[#20242d]'
                        }`}
                      >
                        <span>{lvl.height ? `${lvl.height}p` : `L${lvl.index + 1}`}</span>
                        <span className="opacity-70">{(lvl.bitrate / 1_000_000).toFixed(1)}M</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  aspectMode: settings.aspectMode === 'contain' ? 'cover' : 'contain',
                })
              }
              title={settings.aspectMode === 'contain' ? 'Switch to fill frame' : 'Switch to fit frame'}
              aria-label="Toggle aspect ratio"
              className="h-11 px-2.5 rounded-lg hover:bg-[#1b1f27] text-[#d1d5db] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Monitor className="h-4 w-4" />
              <span className="hidden sm:inline">
                {settings.aspectMode === 'contain' ? 'Fit' : 'Fill'}
              </span>
            </button>

            {channel && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                title="Reload stream"
                aria-label="Reload stream"
                className="h-11 w-11 rounded-lg hover:bg-[#1b1f27] text-[#d1d5db] flex items-center justify-center cursor-pointer"
              >
                <RotateCw className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleSidebar}
              title={sidebarOpen ? 'Hide channel list' : 'Show channel list'}
              aria-label={sidebarOpen ? 'Hide channel list' : 'Show channel list'}
              className="h-11 w-11 rounded-lg hover:bg-[#1b1f27] text-[#d1d5db] flex items-center justify-center cursor-pointer"
            >
              {sidebarOpen ? (
                <PanelRightClose className="h-4 w-4" />
              ) : (
                <PanelRightOpen className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen || theaterMode ? 'Exit theater fullscreen' : 'Theater fullscreen'}
              aria-label="Toggle fullscreen"
              className="h-11 w-11 rounded-lg hover:bg-[#1b1f27] text-[#d1d5db] flex items-center justify-center cursor-pointer"
            >
              {isFullscreen || theaterMode ? (
                <Minimize className="h-4 w-4" />
              ) : (
                <Maximize className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
