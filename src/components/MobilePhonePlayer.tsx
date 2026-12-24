import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Tv,
  X,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { PhoneStreamGrant } from '../types/remote';
import { applyCorsProxy, isMixedContentUrl, rewriteTsToM3u8 } from '../lib/settings';

interface MobilePhonePlayerProps {
  stream: PhoneStreamGrant;
  onSendToCar: (currentTimeSec: number) => void;
  onClose: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MobilePhonePlayer({
  stream,
  onSendToCar,
  onClose,
}: MobilePhonePlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<{
    destroy: () => void;
    unload?: () => void;
    detachMediaElement?: () => void;
    pause?: () => void;
  } | null>(null);
  const initialSeekDoneRef = useRef<string | null>(null);

  const [state, setState] = useState<'loading' | 'playing' | 'paused' | 'buffering' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(stream.startTimeSec || 0);
  const [duration, setDuration] = useState(0);
  const [seekingVal, setSeekingVal] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const destroyEngines = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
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

  const rawProxiedUrl = stream.corsProxyUrl
    ? applyCorsProxy(stream.url, stream.corsProxyUrl)
    : stream.url;

  const resolvedUrl = (() => {
    let u = stream.url;
    if (stream.convertTsToM3u8 && stream.isTs) {
      u = rewriteTsToM3u8(u);
    }
    if (stream.corsProxyUrl) {
      u = applyCorsProxy(u, stream.corsProxyUrl);
    }
    return u;
  })();

  useEffect(() => {
    let cancelled = false;
    const video = videoRef.current;
    destroyEngines();
    setState('loading');
    setErrorMsg(null);
    setDuration(0);

    if (!video) return;

    const mixedWarning = isMixedContentUrl(resolvedUrl);
    const isLikelyHls =
      resolvedUrl.toLowerCase().includes('.m3u8') ||
      resolvedUrl.toLowerCase().includes('output=m3u8') ||
      resolvedUrl.toLowerCase().includes('type=m3u8');

    const tryPlay = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          setState((prev) => (prev === 'loading' ? 'paused' : prev));
        });
      }
    };

    let fellBackMpegts = false;

    const startMpegts = async (targetUrl: string) => {
      destroyEngines();
      try {
        const mod = await import('mpegts.js');
        if (cancelled) return;
        const mpegts = mod.default || mod;
        if (!mpegts.getFeatureList().mseLivePlayback) {
          setState('error');
          setErrorMsg('Your phone browser cannot play raw MPEG-TS streams. Try switching to HLS (.m3u8) or a different channel.');
          return;
        }
        const player = mpegts.createPlayer(
          { type: 'mpegts', isLive: true, url: targetUrl, cors: true },
          {
            enableWorker: false,
            enableStashBuffer: true,
            stashInitialSize: 512 * 1024,
            autoCleanupSourceBuffer: true,
            lazyLoad: false,
          }
        );
        mpegtsRef.current = player;
        player.on(mpegts.Events.ERROR, () => {
          if (cancelled) return;
          setState('error');
          setErrorMsg(
            isMixedContentUrl(targetUrl)
              ? 'Blocked insecure HTTP stream on HTTPS page. Enable your Cloudflare Worker proxy on the host player.'
              : 'Could not load this live stream on your phone.'
          );
        });
        player.attachMediaElement(video);
        player.load();
        tryPlay();
      } catch {
        if (cancelled) return;
        setState('error');
        setErrorMsg('Unable to start live stream decoder on this device.');
      }
    };

    const canNativeHls =
      isLikelyHls &&
      Boolean(video.canPlayType('application/vnd.apple.mpegurl')) &&
      !/Android/i.test(navigator.userAgent);

    if (stream.isTs && !stream.convertTsToM3u8) {
      void startMpegts(rawProxiedUrl);
    } else if (isLikelyHls && Hls.isSupported() && !canNativeHls) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 20,
        maxMaxBufferLength: 45,
        capLevelToPlayerSize: true,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        tryPlay();
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          tryPlay();
          return;
        }
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          stream.isTs &&
          stream.convertTsToM3u8 &&
          !fellBackMpegts
        ) {
          fellBackMpegts = true;
          void startMpegts(rawProxiedUrl);
          return;
        }
        setState('error');
        setErrorMsg(
          mixedWarning
            ? 'Blocked insecure HTTP stream on HTTPS page. Configure your Cloudflare Worker proxy on the player.'
            : 'Stream failed to load on your phone. Check signal or tap Retry.'
        );
      });

      hls.loadSource(resolvedUrl);
      hls.attachMedia(video);
    } else {
      video.src = resolvedUrl;
      video.load();
      tryPlay();
    }

    const onPlaying = () => {
      setState('playing');
      setErrorMsg(null);
    };
    const onPause = () => {
      setState((prev) => (prev === 'error' ? prev : 'paused'));
    };
    const onWaiting = () => {
      setState((prev) => (prev === 'error' ? prev : 'buffering'));
    };
    const onError = () => {
      if (hlsRef.current || mpegtsRef.current) return;
      setState('error');
      setErrorMsg(
        mixedWarning
          ? 'Blocked insecure HTTP stream on HTTPS page. Configure your Cloudflare Worker proxy on the player.'
          : 'Could not play this video format on your phone browser.'
      );
    };
    const onLoadedMetadata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      setDuration(dur);
      if (
        (stream.kind === 'movie' || stream.kind === 'series') &&
        stream.startTimeSec > 5 &&
        initialSeekDoneRef.current !== stream.itemId &&
        dur > stream.startTimeSec + 2
      ) {
        initialSeekDoneRef.current = stream.itemId;
        try {
          video.currentTime = stream.startTimeSec;
          setCurrentTime(stream.startTimeSec);
        } catch {
          // Ignore seek failure
        }
      }
    };
    const onTimeUpdate = () => {
      if (Number.isFinite(video.currentTime)) setCurrentTime(video.currentTime);
      if (Number.isFinite(video.duration)) setDuration(video.duration);
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('error', onError);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('timeupdate', onTimeUpdate);

    return () => {
      cancelled = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('error', onError);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('timeupdate', onTimeUpdate);
      destroyEngines();
    };
  }, [stream.itemId, resolvedUrl, rawProxiedUrl, reloadNonce, destroyEngines, stream.isTs, stream.convertTsToM3u8, stream.kind, stream.startTimeSec]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    const next = !muted;
    setMuted(next);
    if (v) v.muted = next;
  };

  const skip = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
    const next = Math.max(0, Math.min(maxDur, v.currentTime + delta));
    v.currentTime = next;
    setCurrentTime(next);
  };

  const toggleFs = () => {
    const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    const el = containerRef.current;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        v?.webkitEnterFullscreen?.();
      });
    } else if (v?.webkitEnterFullscreen) {
      v.webkitEnterFullscreen();
    }
  };

  const isVod = (stream.kind === 'movie' || stream.kind === 'series') && duration > 0;
  const shownTime = seekingVal !== null ? seekingVal : currentTime;

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-[#050608] text-[#f4f5f7] flex flex-col"
    >
      {/* Top Bar */}
      <div className="h-[52px] shrink-0 px-3 bg-[#0d0f13] border-b border-[#20242d] flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-white truncate">{stream.name}</div>
          <div className="text-[11px] text-[#8e95a3] truncate">
            Playing on phone · Bluetooth car audio supported
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            const t = Math.floor(videoRef.current?.currentTime || currentTime || 0);
            destroyEngines();
            onSendToCar(t);
          }}
          className="h-10 px-3 rounded-xl bg-[#e31937] hover:bg-[#c8142f] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Tv className="h-3.5 w-3.5" />
          Send to Car
        </button>
        <button
          type="button"
          onClick={() => {
            destroyEngines();
            onClose();
          }}
          aria-label="Close phone player"
          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#9ca3af] hover:text-white cursor-pointer shrink-0"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Video Surface */}
      <div className="flex-1 min-h-0 relative bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          playsInline
          autoPlay
          muted={muted}
          onClick={togglePlay}
          className="w-full h-full object-contain"
        />

        {(state === 'loading' || state === 'buffering') && (
          <div className="pointer-events-none absolute top-4 left-4 px-3.5 py-2 rounded-xl bg-[#0d0f13]/90 border border-[#2a2f3a] text-xs text-white flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-[#e31937] border-t-transparent animate-spin" />
            {state === 'loading' ? 'Connecting stream…' : 'Buffering…'}
          </div>
        )}

        {state === 'error' && (
          <div className="absolute inset-0 bg-[#090a0c]/92 flex items-center justify-center p-5">
            <div className="max-w-sm w-full bg-[#111317] border border-[#2a2f3a] rounded-2xl p-5 text-center space-y-3">
              <div className="h-11 w-11 mx-auto rounded-xl bg-[#e31937]/15 text-[#e31937] flex items-center justify-center">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="text-sm font-semibold text-white">Playback failed on phone</div>
              <p className="text-xs text-[#a6adbb] leading-relaxed">{errorMsg}</p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="h-11 px-4 rounded-xl bg-[#e31937] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => {
                    destroyEngines();
                    onSendToCar(Math.floor(currentTime || 0));
                  }}
                  className="h-11 px-4 rounded-xl bg-[#181b21] border border-[#2a2f3a] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Tv className="h-4 w-4" />
                  Send to Car
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="shrink-0 bg-[#0d0f13] border-t border-[#20242d] px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] space-y-3">
        {isVod && (
          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] tabular-nums text-[#c7ccd4] w-11 text-right">
              {formatTime(shownTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration}
              step={1}
              value={Math.min(shownTime, duration)}
              onChange={(e) => setSeekingVal(Number(e.target.value))}
              onMouseUp={(e) => {
                const target = Number((e.target as HTMLInputElement).value);
                if (videoRef.current) videoRef.current.currentTime = target;
                setCurrentTime(target);
                setSeekingVal(null);
              }}
              onTouchEnd={(e) => {
                const target = Number((e.target as HTMLInputElement).value);
                if (videoRef.current) videoRef.current.currentTime = target;
                setCurrentTime(target);
                setSeekingVal(null);
              }}
              className="cabin-slider flex-1"
            />
            <span className="font-mono text-[11px] tabular-nums text-[#8e95a3] w-11">
              {formatTime(duration)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="min-h-[48px] min-w-[48px] rounded-2xl bg-[#181b21] border border-[#252a34] text-white flex items-center justify-center cursor-pointer"
          >
            {muted ? <VolumeX className="h-5 w-5 text-[#e31937]" /> : <Volume2 className="h-5 w-5" />}
          </button>

          <div className="flex items-center gap-3">
            {isVod && (
              <button
                type="button"
                onClick={() => skip(-10)}
                aria-label="Back 10 seconds"
                className="min-h-[48px] px-3 rounded-2xl bg-[#181b21] border border-[#252a34] text-xs font-mono text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                10
              </button>
            )}
            <button
              type="button"
              onClick={togglePlay}
              aria-label={state === 'playing' ? 'Pause' : 'Play'}
              className="h-14 w-16 rounded-2xl bg-[#e31937] text-white flex items-center justify-center cursor-pointer active:scale-[0.96] transition-transform"
            >
              {state === 'playing' ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6 ml-0.5" />}
            </button>
            {isVod && (
              <button
                type="button"
                onClick={() => skip(10)}
                aria-label="Forward 10 seconds"
                className="min-h-[48px] px-3 rounded-2xl bg-[#181b21] border border-[#252a34] text-xs font-mono text-white inline-flex items-center gap-1 cursor-pointer"
              >
                10
                <RotateCw className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={toggleFs}
            aria-label="Toggle fullscreen"
            className="min-h-[48px] min-w-[48px] rounded-2xl bg-[#181b21] border border-[#252a34] text-white flex items-center justify-center cursor-pointer"
          >
            {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
