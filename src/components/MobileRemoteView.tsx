import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  ArrowLeft,
  Star,
  Search,
  Tv,
  Film,
  Clapperboard,
  SlidersHorizontal,
  Gamepad2,
  LogOut,
  RotateCcw,
  RotateCw,
  Eye,
  EyeOff,
  X,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Loader2,
  Smartphone,
} from 'lucide-react';
import { MediaKind } from '../types/iptv';
import {
  ActiveTransport,
  ClientToHostMessage,
  HostToClientMessage,
  PhoneStreamGrant,
  RemoteCatalogItem,
  RemoteCatalogScope,
  RemoteCommand,
  RemoteCommandPayload,
  RemoteConnectionStatus,
  RemoteGroupItem,
  RemotePlaybackSnapshot,
  RemoteTab,
} from '../types/remote';
import {
  ClientTransportController,
  createClientTransport,
  generateToken,
  loadRemoteClientPrefs,
  saveRemoteClientPrefs,
} from '../lib/remoteTransport';
import { ChannelLogo } from './ChannelLogo';
import { MobilePhonePlayer } from './MobilePhonePlayer';

interface MobileRemoteViewProps {
  initialCode: string;
  initialRelayUrl: string;
  onExitRemoteMode: () => void;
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

function tapHaptic() {
  try {
    navigator.vibrate?.(8);
  } catch {
    // Ignore unsupported vibration API
  }
}

export function MobileRemoteView({
  initialCode,
  initialRelayUrl,
  onExitRemoteMode,
}: MobileRemoteViewProps) {
  const prefsRef = useRef(loadRemoteClientPrefs());
  const transportRef = useRef<ClientTransportController | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const activeCodeRef = useRef<string>('');
  const reconnectTimerRef = useRef<number | null>(null);
  const manualDisconnectRef = useRef(false);

  const [code, setCode] = useState(initialCode || prefsRef.current.lastCode || '');
  const [relayUrl, setRelayUrl] = useState(initialRelayUrl || prefsRef.current.relayUrl || '');
  const [relayOpen, setRelayOpen] = useState(false);

  const [status, setStatus] = useState<RemoteConnectionStatus>('idle');
  const [transport, setTransport] = useState<ActiveTransport | null>(null);
  const [statusNote, setStatusNote] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [snapshot, setSnapshot] = useState<RemotePlaybackSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<RemoteTab>('remote');
  const [phoneStream, setPhoneStream] = useState<PhoneStreamGrant | null>(null);
  const [requestingStream, setRequestingStream] = useState(false);
  const streamReqIdRef = useRef('');

  // Local optimistic volume scrubber state
  const [draggingSeek, setDraggingSeek] = useState<number | null>(null);
  const [draggingVol, setDraggingVol] = useState<number | null>(null);

  // Live catalog state
  const [liveScope, setLiveScope] = useState<RemoteCatalogScope>('all');
  const [liveGroup, setLiveGroup] = useState<string>('All Groups');
  const [liveSearch, setLiveSearch] = useState('');
  const [liveItems, setLiveItems] = useState<RemoteCatalogItem[]>([]);
  const [liveGroups, setLiveGroups] = useState<string[]>([]);
  const [liveTotal, setLiveTotal] = useState(0);
  const [liveLoading, setLiveLoading] = useState(false);
  const liveReqIdRef = useRef('');

  // Movies catalog state
  const [movieScope, setMovieScope] = useState<RemoteCatalogScope>('all');
  const [movieGroup, setMovieGroup] = useState<string>('All Groups');
  const [movieSearch, setMovieSearch] = useState('');
  const [movieItems, setMovieItems] = useState<RemoteCatalogItem[]>([]);
  const [movieGroups, setMovieGroups] = useState<string[]>([]);
  const [movieTotal, setMovieTotal] = useState(0);
  const [movieLoading, setMovieLoading] = useState(false);
  const movieReqIdRef = useRef('');

  // Series catalog state
  const [seriesGroup, setSeriesGroup] = useState<string>('All Groups');
  const [seriesSearch, setSeriesSearch] = useState('');
  const [seriesItems, setSeriesItems] = useState<RemoteCatalogItem[]>([]);
  const [seriesGroups, setSeriesGroups] = useState<string[]>([]);
  const [seriesTotal, setSeriesTotal] = useState(0);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const seriesReqIdRef = useRef('');

  // Selected series bottom sheet
  const [selectedSeries, setSelectedSeries] = useState<{
    id: string;
    name: string;
    seasons: number[];
    episodes: RemoteCatalogItem[];
    loading: boolean;
    error?: string;
    activeSeason: number;
  } | null>(null);
  const epReqIdRef = useRef('');

  // Groups manager state
  const [groupScope, setGroupScope] = useState<'all' | MediaKind>('all');
  const [groupSearch, setGroupSearch] = useState('');
  const [groupItems, setGroupItems] = useState<RemoteGroupItem[]>([]);
  const [groupTotal, setGroupTotal] = useState(0);
  const [groupFavCount, setGroupFavCount] = useState(0);
  const [groupHiddenCount, setGroupHiddenCount] = useState(0);
  const [groupLoading, setGroupLoading] = useState(false);
  const groupReqIdRef = useRef('');

  const [toast, setToast] = useState<string | null>(null);
  const autoConnectRanRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const sendMessage = useCallback((msg: ClientToHostMessage): boolean => {
    const t = transportRef.current;
    if (!t) return false;
    return t.send(msg);
  }, []);

  const sendCommand = useCallback(
    (cmd: RemoteCommandPayload) => {
      const token = sessionTokenRef.current;
      if (!token) return;
      tapHaptic();
      const full = { ...cmd, commandId: generateToken(6) } as RemoteCommand;
      sendMessage({ type: 'command', sessionToken: token, command: full });
    },
    [sendMessage]
  );

  const queryCatalog = useCallback(
    (
      kind: MediaKind,
      opts: {
        scope?: RemoteCatalogScope;
        group?: string;
        search?: string;
        offset?: number;
        limit?: number;
      } = {}
    ) => {
      const token = sessionTokenRef.current;
      if (!token) return;
      const reqId = generateToken(5);
      const offset = opts.offset ?? 0;
      const limit = opts.limit ?? (kind === 'live' ? 60 : 40);
      if (kind === 'live') {
        liveReqIdRef.current = reqId;
        setLiveLoading(true);
      } else if (kind === 'movie') {
        movieReqIdRef.current = reqId;
        setMovieLoading(true);
      } else {
        seriesReqIdRef.current = reqId;
        setSeriesLoading(true);
      }
      sendMessage({
        type: 'catalog:query',
        sessionToken: token,
        payload: {
          requestId: reqId,
          kind,
          scope: opts.scope,
          group: opts.group,
          search: opts.search,
          offset,
          limit,
        },
      });
    },
    [sendMessage]
  );

  const queryGroups = useCallback(
    (opts: { kind?: 'all' | MediaKind; search?: string; offset?: number; limit?: number } = {}) => {
      const token = sessionTokenRef.current;
      if (!token) return;
      const reqId = generateToken(5);
      groupReqIdRef.current = reqId;
      setGroupLoading(true);
      sendMessage({
        type: 'groups:query',
        sessionToken: token,
        payload: {
          requestId: reqId,
          kind: opts.kind ?? groupScope,
          search: opts.search ?? groupSearch,
          offset: opts.offset ?? 0,
          limit: opts.limit ?? 80,
        },
      });
    },
    [sendMessage, groupScope, groupSearch]
  );

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const connectToHost = useCallback(
    (targetCode: string, targetRelay: string, existingToken?: string) => {
      const cleanCode = targetCode.replace(/\D/g, '').slice(0, 6);
      if (cleanCode.length !== 6) {
        setErrorMsg('Enter the 6-digit security code shown on the browser player.');
        return;
      }

      manualDisconnectRef.current = false;
      clearReconnectTimer();
      transportRef.current?.destroy();
      transportRef.current = null;

      activeCodeRef.current = cleanCode;
      setErrorMsg(null);
      setStatusNote('');
      setStatus(targetRelay.trim() ? 'connecting-relay' : 'connecting-p2p');

      const prefs = prefsRef.current;
      prefs.relayUrl = targetRelay.trim();
      prefs.lastCode = cleanCode;
      saveRemoteClientPrefs(prefs);

      const ctrl = createClientTransport({
        code: cleanCode,
        clientId: prefs.clientId,
        relayUrl: targetRelay.trim(),
        onStatus: (st) => {
          setTransport(st.transport);
          if (st.note) setStatusNote(st.note);

          if (st.phase === 'connecting-relay') {
            setStatus('connecting-relay');
          } else if (st.phase === 'connecting-p2p') {
            setStatus('connecting-p2p');
          } else if (st.phase === 'open') {
            ctrl.send({
              type: 'pair:request',
              clientId: prefs.clientId,
              code: cleanCode,
              deviceLabel: prefs.deviceLabel,
              sessionToken: existingToken || sessionTokenRef.current || undefined,
            });
          } else if (st.phase === 'closed') {
            if (manualDisconnectRef.current) {
              setStatus('idle');
              return;
            }
            if (sessionTokenRef.current) {
              setStatus('reconnecting');
              setStatusNote('Connection dropped — reconnecting…');
              reconnectTimerRef.current = window.setTimeout(() => {
                connectToHost(activeCodeRef.current, relayUrl, sessionTokenRef.current || undefined);
              }, 2200);
            } else {
              setStatus('error');
              setErrorMsg('Connection closed before pairing completed.');
            }
          } else if (st.phase === 'error') {
            if (sessionTokenRef.current && !manualDisconnectRef.current) {
              setStatus('reconnecting');
              setStatusNote(st.note || 'Retrying connection…');
              reconnectTimerRef.current = window.setTimeout(() => {
                connectToHost(activeCodeRef.current, relayUrl, sessionTokenRef.current || undefined);
              }, 3500);
            } else {
              setStatus('error');
              setErrorMsg(st.note || 'Could not connect to the browser player.');
            }
          }
        },
        onMessage: (msg: HostToClientMessage) => {
          if (msg.type === 'pair:pending') {
            setStatus('waiting-approval');
            setStatusNote('Check the browser screen and tap Allow.');
            return;
          }
          if (msg.type === 'pair:approved') {
            sessionTokenRef.current = msg.sessionToken;
            const p = prefsRef.current;
            p.lastSessionToken = msg.sessionToken;
            p.lastCode = cleanCode;
            saveRemoteClientPrefs(p);
            setSnapshot(msg.snapshot);
            setStatus('connected');
            setStatusNote('');
            setErrorMsg(null);
            return;
          }
          if (msg.type === 'pair:rejected') {
            sessionTokenRef.current = null;
            const p = prefsRef.current;
            delete p.lastSessionToken;
            saveRemoteClientPrefs(p);
            manualDisconnectRef.current = true;
            transportRef.current?.destroy();
            transportRef.current = null;
            setStatus('error');
            setErrorMsg(msg.message);
            return;
          }
          if (msg.type === 'state:snapshot') {
            setSnapshot(msg.snapshot);
            return;
          }
          if (msg.type === 'catalog:result') {
            if (msg.kind === 'live' && msg.requestId === liveReqIdRef.current) {
              setLiveItems((prev) => (msg.offset > 0 ? [...prev, ...msg.items] : msg.items));
              setLiveTotal(msg.total);
              if (msg.groups.length > 0) setLiveGroups(msg.groups);
              setLiveLoading(false);
            } else if (msg.kind === 'movie' && msg.requestId === movieReqIdRef.current) {
              setMovieItems((prev) => (msg.offset > 0 ? [...prev, ...msg.items] : msg.items));
              setMovieTotal(msg.total);
              if (msg.groups.length > 0) setMovieGroups(msg.groups);
              setMovieLoading(false);
            } else if (msg.kind === 'series' && msg.requestId === seriesReqIdRef.current) {
              setSeriesItems((prev) => (msg.offset > 0 ? [...prev, ...msg.items] : msg.items));
              setSeriesTotal(msg.total);
              if (msg.groups.length > 0) setSeriesGroups(msg.groups);
              setSeriesLoading(false);
            }
            return;
          }
          if (msg.type === 'groups:result' && msg.requestId === groupReqIdRef.current) {
            setGroupItems((prev) => (msg.offset > 0 ? [...prev, ...msg.items] : msg.items));
            setGroupTotal(msg.total);
            setGroupFavCount(msg.favoriteCount);
            setGroupHiddenCount(msg.hiddenCount);
            setGroupLoading(false);
            return;
          }
          if (msg.type === 'series:episodes:result' && msg.requestId === epReqIdRef.current) {
            setSelectedSeries((prev) => {
              if (!prev || prev.id !== msg.seriesId) return prev;
              return {
                ...prev,
                seasons: msg.seasons,
                episodes: msg.episodes,
                activeSeason: msg.seasons[0] || 1,
                loading: false,
                error: msg.error,
              };
            });
            return;
          }
          if (msg.type === 'stream:grant' && msg.requestId === streamReqIdRef.current) {
            setRequestingStream(false);
            setPhoneStream(msg.stream);
            return;
          }
          if (msg.type === 'stream:denied' && msg.requestId === streamReqIdRef.current) {
            setRequestingStream(false);
            showToast(msg.message);
            return;
          }
          if (msg.type === 'stream:revoked') {
            setRequestingStream(false);
            setPhoneStream(null);
            showToast(msg.reason);
            return;
          }
          if (msg.type === 'host:bye') {
            manualDisconnectRef.current = true;
            sessionTokenRef.current = null;
            const p = prefsRef.current;
            delete p.lastSessionToken;
            saveRemoteClientPrefs(p);
            transportRef.current?.destroy();
            transportRef.current = null;
            setStatus('idle');
            setSnapshot(null);
            setSelectedSeries(null);
            setPhoneStream(null);
            setRequestingStream(false);
            setErrorMsg(
              msg.reason === 'rotated'
                ? 'Security code was rotated on the browser. Enter the new code to reconnect.'
                : 'Disconnected by the browser player.'
            );
          }
        },
      });
      transportRef.current = ctrl;
    },
    [clearReconnectTimer, relayUrl]
  );

  // Auto-connect once when opened via QR link with a 6-digit code
  useEffect(() => {
    if (autoConnectRanRef.current) return;
    if (initialCode && initialCode.length === 6) {
      autoConnectRanRef.current = true;
      const savedToken =
        prefsRef.current.lastCode === initialCode ? prefsRef.current.lastSessionToken : undefined;
      connectToHost(initialCode, initialRelayUrl || prefsRef.current.relayUrl, savedToken);
    }
  }, [initialCode, initialRelayUrl, connectToHost]);

  useEffect(() => {
    return () => {
      manualDisconnectRef.current = true;
      clearReconnectTimer();
      transportRef.current?.destroy();
    };
  }, [clearReconnectTimer]);

  // Fetch catalog lists when switching tabs or changing filters (debounced)
  useEffect(() => {
    if (status !== 'connected' || activeTab !== 'live') return;
    const id = window.setTimeout(() => {
      queryCatalog('live', {
        scope: liveScope,
        group: liveGroup,
        search: liveSearch,
        offset: 0,
        limit: 60,
      });
    }, 180);
    return () => window.clearTimeout(id);
  }, [status, activeTab, liveScope, liveGroup, liveSearch, queryCatalog]);

  useEffect(() => {
    if (status !== 'connected' || activeTab !== 'movies') return;
    const id = window.setTimeout(() => {
      queryCatalog('movie', {
        scope: movieScope,
        group: movieGroup,
        search: movieSearch,
        offset: 0,
        limit: 40,
      });
    }, 180);
    return () => window.clearTimeout(id);
  }, [status, activeTab, movieScope, movieGroup, movieSearch, queryCatalog]);

  useEffect(() => {
    if (status !== 'connected' || activeTab !== 'series') return;
    const id = window.setTimeout(() => {
      queryCatalog('series', {
        group: seriesGroup,
        search: seriesSearch,
        offset: 0,
        limit: 40,
      });
    }, 180);
    return () => window.clearTimeout(id);
  }, [status, activeTab, seriesGroup, seriesSearch, queryCatalog]);

  useEffect(() => {
    if (status !== 'connected' || activeTab !== 'groups') return;
    const id = window.setTimeout(() => {
      queryGroups({ kind: groupScope, search: groupSearch, offset: 0, limit: 80 });
    }, 180);
    return () => window.clearTimeout(id);
  }, [status, activeTab, groupScope, groupSearch, queryGroups]);

  const handleDisconnect = () => {
    manualDisconnectRef.current = true;
    clearReconnectTimer();
    if (sessionTokenRef.current) {
      sendMessage({ type: 'pair:bye', sessionToken: sessionTokenRef.current });
    }
    sessionTokenRef.current = null;
    const p = prefsRef.current;
    delete p.lastSessionToken;
    saveRemoteClientPrefs(p);
    transportRef.current?.destroy();
    transportRef.current = null;
    setStatus('idle');
    setSnapshot(null);
    setSelectedSeries(null);
    setErrorMsg(null);
  };

  const handleOpenSeries = (item: RemoteCatalogItem) => {
    const token = sessionTokenRef.current;
    if (!token) return;
    const reqId = generateToken(5);
    epReqIdRef.current = reqId;
    setSelectedSeries({
      id: item.id,
      name: item.name,
      seasons: [],
      episodes: [],
      loading: true,
      activeSeason: 1,
    });
    sendMessage({
      type: 'series:episodes',
      sessionToken: token,
      requestId: reqId,
      seriesId: item.id,
    });
  };

  const isConnecting =
    status === 'connecting-relay' ||
    status === 'connecting-p2p' ||
    status === 'waiting-approval';

  // --- CONNECT SCREEN ---
  if (status !== 'connected' && status !== 'reconnecting') {
    const digits = Array.from({ length: 6 }, (_, i) => code[i] || '');
    return (
      <div className="min-h-dvh w-full bg-[#090a0c] text-[#f4f5f7] flex flex-col">
        <header className="h-13 shrink-0 px-4 border-b border-[#20242d] flex items-center justify-between bg-[#0d0f13]">
          <div className="flex items-center gap-2">
            <span className="text-base font-bold tracking-tight text-white">TeslaTV</span>
            <span className="text-xs font-medium text-[#8e95a3]">Remote</span>
          </div>
          <button
            type="button"
            onClick={onExitRemoteMode}
            className="min-h-[44px] px-3 text-xs font-medium text-[#9ca3af] hover:text-white cursor-pointer"
          >
            Open Player
          </button>
        </header>

        <main className="flex-1 flex flex-col justify-center px-5 py-8 max-w-md w-full mx-auto">
          <div className="text-center mb-8">
            <div className="h-14 w-14 mx-auto rounded-2xl bg-[#e31937]/15 text-[#e31937] flex items-center justify-center mb-4">
              <Gamepad2 className="h-7 w-7" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">
              Connect to TeslaTV
            </h1>
            <p className="mt-2 text-sm text-[#9ca3af] leading-relaxed">
              Enter the 6-digit security code displayed inside the Remote menu on your browser player.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              connectToHost(code, relayUrl);
            }}
            className="space-y-5"
          >
            {/* Tactile 6-digit input slots backed by a real accessible numeric input */}
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(next);
                  setErrorMsg(null);
                }}
                aria-label="6-digit security code"
                className="absolute inset-0 w-full h-full opacity-0 cursor-text z-10"
                disabled={isConnecting}
              />
              <div className="grid grid-cols-6 gap-2.5">
                {digits.map((d, idx) => {
                  const focused = code.length === idx || (code.length === 6 && idx === 5);
                  return (
                    <div
                      key={idx}
                      className={`h-16 rounded-2xl bg-[#111317] border flex items-center justify-center font-mono text-2xl font-bold tabular-nums transition-colors ${
                        focused
                          ? 'border-[#e31937] text-white'
                          : d
                            ? 'border-[#343a47] text-white'
                            : 'border-[#20242d] text-[#4b5563]'
                      }`}
                    >
                      {d || '·'}
                    </div>
                  );
                })}
              </div>
            </div>

            {status === 'waiting-approval' && (
              <div className="p-4 rounded-2xl bg-[#1a1410] border border-[#f59e0b]/50 flex items-center gap-3 text-sm text-[#fcd34d]">
                <Loader2 className="h-5 w-5 animate-spin shrink-0" />
                <span>Waiting for you to tap <strong>Allow</strong> on the player screen…</span>
              </div>
            )}

            {(status === 'connecting-relay' || status === 'connecting-p2p') && (
              <div className="p-4 rounded-2xl bg-[#111317] border border-[#252a34] flex items-center gap-3 text-sm text-[#d1d5db]">
                <Loader2 className="h-5 w-5 animate-spin text-[#e31937] shrink-0" />
                <div className="min-w-0">
                  <div>
                    {status === 'connecting-relay'
                      ? 'Connecting via relay…'
                      : 'Connecting direct P2P…'}
                  </div>
                  {statusNote && (
                    <div className="text-xs text-[#8e95a3] mt-0.5 truncate">{statusNote}</div>
                  )}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-4 rounded-2xl bg-[#1c1416] border border-[#e31937]/45 flex items-start gap-2.5 text-sm text-[#fecdd3]">
                <AlertCircle className="h-5 w-5 text-[#e31937] shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isConnecting || code.length !== 6}
              className="w-full h-14 rounded-2xl bg-[#e31937] hover:bg-[#c8142f] disabled:bg-[#232730] disabled:text-[#6b7280] text-white text-base font-semibold active:scale-[0.98] transition-transform cursor-pointer"
            >
              {isConnecting ? 'Connecting…' : 'Connect Remote'}
            </button>

            {/* Optional Relay URL override */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setRelayOpen((v) => !v)}
                className="w-full min-h-[44px] flex items-center justify-center gap-1.5 text-xs font-medium text-[#8e95a3] hover:text-white cursor-pointer"
              >
                <span>Relay Settings (optional)</span>
                {relayOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
              {relayOpen && (
                <div className="mt-2 p-4 rounded-2xl bg-[#111317] border border-[#20242d] space-y-2">
                  <label className="block text-xs text-[#9ca3af]">
                    Cloudflare Worker URL (filled automatically when scanning QR code)
                  </label>
                  <input
                    type="url"
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                    placeholder="https://your-worker.workers.dev"
                    className="w-full h-11 px-3 rounded-xl bg-[#090a0c] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
                  />
                </div>
              )}
            </div>
          </form>
        </main>
      </div>
    );
  }

  // --- ACTIVE MOBILE REMOTE INTERFACE ---
  const currentVol = draggingVol !== null ? draggingVol : snapshot?.volume ?? 0.9;
  const currentSeek = draggingSeek !== null ? draggingSeek : snapshot?.currentTime ?? 0;
  const isPlaying = snapshot?.isPlaying ?? false;
  const isVod = Boolean(snapshot && snapshot.itemId && !snapshot.isLive && snapshot.duration > 0);
  const disableLogos = snapshot?.disableLogos ?? false;

  const tabs: Array<{ id: RemoteTab; label: string; icon: typeof Gamepad2 }> = [
    { id: 'remote', label: 'Remote', icon: Gamepad2 },
    { id: 'live', label: 'Live', icon: Tv },
    { id: 'movies', label: 'Movies', icon: Film },
    { id: 'series', label: 'Series', icon: Clapperboard },
    { id: 'groups', label: 'Groups', icon: SlidersHorizontal },
  ];

  const handleToggleItemFav = (id: string) => {
    sendCommand({ type: 'favorite:toggle', target: 'item', id });
    setLiveItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, isFavorite: !it.isFavorite } : it))
    );
    setMovieItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, isFavorite: !it.isFavorite } : it))
    );
    if (snapshot?.itemId === id) {
      setSnapshot((prev) => (prev ? { ...prev, isFavorite: !prev.isFavorite } : prev));
    }
  };

  const handleToggleGroupFav = (groupName: string) => {
    sendCommand({ type: 'favorite:toggle', target: 'group', id: groupName });
    setGroupItems((prev) =>
      prev.map((g) => (g.name === groupName ? { ...g, isFavorite: !g.isFavorite } : g))
    );
  };

  const handleToggleGroupHidden = (groupName: string, currentlyHidden: boolean) => {
    sendCommand({ type: 'group:visibility', group: groupName, hidden: !currentlyHidden });
    setGroupItems((prev) =>
      prev.map((g) => (g.name === groupName ? { ...g, isHidden: !currentlyHidden } : g))
    );
  };

  return (
    <div className="min-h-dvh w-full bg-[#090a0c] text-[#f4f5f7] flex flex-col">
      {/* Compact Sticky Header (52px — keeps aggregate sticky chrome under 15% of viewport) */}
      <header className="sticky top-0 z-30 h-[52px] shrink-0 px-3.5 bg-[#0d0f13] border-b border-[#20242d] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
              status === 'reconnecting' ? 'bg-[#fbbf24] animate-pulse' : 'bg-[#10b981]'
            }`}
          />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">
              {snapshot?.sourceName || 'TeslaTV Remote'}
            </div>
          </div>
          <span className="text-[11px] font-mono text-[#8e95a3] shrink-0">
            {status === 'reconnecting'
              ? 'Reconnecting'
              : transport === 'relay'
                ? 'Relay'
                : 'P2P'}
          </span>
        </div>
        <button
          type="button"
          onClick={handleDisconnect}
          aria-label="Disconnect remote"
          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#9ca3af] hover:text-white active:bg-[#1a1e26] cursor-pointer shrink-0"
        >
          <LogOut className="h-5 w-5" />
        </button>
      </header>

      {/* Main Scrollable Content Area */}
      <main className="flex-1 overflow-y-auto pb-[88px] max-w-3xl w-full mx-auto">
        {activeTab === 'remote' && (
          <div className="px-4 py-5 flex flex-col gap-5 min-h-[calc(100dvh-136px)] justify-between">
            {/* Now Playing Card */}
            <div className="p-5 rounded-3xl bg-[#111317] border border-[#20242d]">
              <div className="flex items-center gap-4">
                <ChannelLogo
                  name={snapshot?.title || 'TeslaTV'}
                  src={snapshot?.logo}
                  disabled={disableLogos}
                  active={Boolean(snapshot?.itemId)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs font-mono text-[#9ca3af]">
                    {snapshot?.itemId ? (
                      <>
                        {snapshot.isLive && (
                          <span className="inline-flex items-center gap-1.5 text-white font-sans font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#e31937]" />
                            Live
                          </span>
                        )}
                        {!snapshot.isLive && (
                          <span className="font-sans text-[#d1d5db] capitalize">
                            {snapshot.mediaKind}
                          </span>
                        )}
                        {snapshot.num !== null && <span>#{snapshot.num}</span>}
                      </>
                    ) : (
                      <span className="font-sans">Idle</span>
                    )}
                  </div>
                  <h1 className="text-lg font-semibold text-white truncate mt-0.5">
                    {snapshot?.title || 'Nothing playing'}
                  </h1>
                  <p className="text-xs text-[#8e95a3] truncate mt-0.5">
                    {snapshot?.group || 'Pick a channel, movie, or series below.'}
                  </p>
                </div>
                {snapshot?.itemId && (
                  <button
                    type="button"
                    onClick={() => handleToggleItemFav(snapshot.itemId!)}
                    aria-label="Toggle favorite"
                    className={`min-h-[48px] min-w-[48px] rounded-2xl border flex items-center justify-center cursor-pointer shrink-0 active:scale-[0.96] transition-transform ${
                      snapshot.isFavorite
                        ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#fbbf24]'
                        : 'bg-[#181b21] border-[#272c36] text-[#9ca3af]'
                    }`}
                  >
                    <Star
                      className="h-5 w-5"
                      fill={snapshot.isFavorite ? 'currentColor' : 'none'}
                    />
                  </button>
                )}
              </div>

              {/* Opt-in Watch on Phone CTA */}
              {snapshot?.itemId && (
                <div className="mt-4">
                  {snapshot.allowWatchOnPhone ? (
                    <button
                      type="button"
                      disabled={requestingStream}
                      onClick={() => {
                        const token = sessionTokenRef.current;
                        if (!token || !snapshot.itemId) return;
                        tapHaptic();
                        const reqId = generateToken(5);
                        streamReqIdRef.current = reqId;
                        setRequestingStream(true);
                        sendMessage({
                          type: 'stream:request',
                          sessionToken: token,
                          requestId: reqId,
                          kind: snapshot.mediaKind === 'none' ? 'live' : snapshot.mediaKind,
                          itemId: snapshot.itemId,
                          stopHost: true,
                        });
                      }}
                      className="w-full h-12 rounded-2xl bg-[#1a1d25] hover:bg-[#232732] border border-[#e31937]/60 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-60"
                    >
                      {requestingStream ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#e31937]" />
                      ) : (
                        <Smartphone className="h-4 w-4 text-[#e31937]" />
                      )}
                      {requestingStream ? 'Starting on phone…' : 'Watch on Phone'}
                    </button>
                  ) : (
                    <div className="text-[11px] text-[#7f8796] text-center py-1">
                      Enable <span className="text-[#c7ccd4] font-medium">Allow Watch on Phone</span> in the player&apos;s Remote menu to stream here.
                    </div>
                  )}
                </div>
              )}

              {/* VOD Seek Scrubber */}
              {isVod && snapshot && (
                <div className="mt-5 pt-4 border-t border-[#1e222b] space-y-2.5">
                  <input
                    type="range"
                    min={0}
                    max={snapshot.duration}
                    step={1}
                    value={Math.min(currentSeek, snapshot.duration)}
                    onChange={(e) => setDraggingSeek(Number(e.target.value))}
                    onMouseUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      sendCommand({ type: 'playback:seek', seconds: val });
                      setDraggingSeek(null);
                    }}
                    onTouchEnd={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      sendCommand({ type: 'playback:seek', seconds: val });
                      setDraggingSeek(null);
                    }}
                    aria-label="Seek position"
                    className="cabin-slider w-full"
                  />
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#9ca3af]">
                    <span>{formatTime(currentSeek)}</span>
                    <span>{formatTime(snapshot.duration)}</span>
                  </div>
                </div>
              )}

              {/* Library Counters */}
              {snapshot && (
                <div className="mt-4 pt-4 border-t border-[#1e222b] grid grid-cols-3 gap-2 text-center">
                  <button
                    type="button"
                    onClick={() => setActiveTab('live')}
                    className="py-2 rounded-xl bg-[#0b0d11] active:bg-[#1a1e26] cursor-pointer"
                  >
                    <div className="font-mono text-base font-semibold tabular-nums text-white">
                      {snapshot.counts.live.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-[#8e95a3]">Live</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('movies')}
                    className="py-2 rounded-xl bg-[#0b0d11] active:bg-[#1a1e26] cursor-pointer"
                  >
                    <div className="font-mono text-base font-semibold tabular-nums text-white">
                      {snapshot.counts.movies.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-[#8e95a3]">Movies</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('series')}
                    className="py-2 rounded-xl bg-[#0b0d11] active:bg-[#1a1e26] cursor-pointer"
                  >
                    <div className="font-mono text-base font-semibold tabular-nums text-white">
                      {snapshot.counts.series.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-[#8e95a3]">Series</div>
                  </button>
                </div>
              )}
            </div>

            {/* Natural Thumb-Zone Transport Deck */}
            <div className="space-y-4">
              {/* Skip ±10s for VOD */}
              {isVod && (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => sendCommand({ type: 'playback:skip', deltaSeconds: -10 })}
                    className="h-12 rounded-2xl bg-[#111317] border border-[#232730] text-sm font-mono font-medium text-white inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" />
                    -10s
                  </button>
                  <button
                    type="button"
                    onClick={() => sendCommand({ type: 'playback:skip', deltaSeconds: 10 })}
                    className="h-12 rounded-2xl bg-[#111317] border border-[#232730] text-sm font-mono font-medium text-white inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    +10s
                    <RotateCw className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Primary Play / Prev / Next Cluster */}
              <div className="flex items-center justify-center gap-5 py-1">
                <button
                  type="button"
                  onClick={() => sendCommand({ type: 'channel:prev' })}
                  aria-label="Previous"
                  className="h-16 w-16 rounded-2xl bg-[#111317] border border-[#272c36] text-white flex items-center justify-center active:scale-[0.96] transition-transform cursor-pointer"
                >
                  <SkipBack className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSnapshot((prev) => (prev ? { ...prev, isPlaying: !prev.isPlaying } : prev));
                    sendCommand({ type: 'playback:toggle' });
                  }}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="h-20 w-20 rounded-3xl bg-[#e31937] hover:bg-[#c8142f] text-white flex items-center justify-center active:scale-[0.96] transition-transform cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="h-8 w-8" />
                  ) : (
                    <Play className="h-8 w-8 ml-1" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand({ type: 'channel:next' })}
                  aria-label="Next"
                  className="h-16 w-16 rounded-2xl bg-[#111317] border border-[#272c36] text-white flex items-center justify-center active:scale-[0.96] transition-transform cursor-pointer"
                >
                  <SkipForward className="h-6 w-6" />
                </button>
              </div>

              {/* Volume Control Card */}
              <div className="px-4 py-3 rounded-2xl bg-[#111317] border border-[#20242d] flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !(snapshot?.isMuted ?? false);
                    setSnapshot((prev) => (prev ? { ...prev, isMuted: nextMuted } : prev));
                    sendCommand({ type: 'volume:mute', muted: nextMuted });
                  }}
                  aria-label={snapshot?.isMuted ? 'Unmute' : 'Mute'}
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-[#181b21] text-[#f4f5f7] flex items-center justify-center cursor-pointer shrink-0"
                >
                  {snapshot?.isMuted || currentVol === 0 ? (
                    <VolumeX className="h-5 w-5 text-[#e31937]" />
                  ) : (
                    <Volume2 className="h-5 w-5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={snapshot?.isMuted ? 0 : currentVol}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setDraggingVol(val);
                  }}
                  onMouseUp={(e) => {
                    const val = Number((e.target as HTMLInputElement).value);
                    setDraggingVol(null);
                    setSnapshot((prev) =>
                      prev ? { ...prev, volume: val, isMuted: val === 0 } : prev
                    );
                    sendCommand({ type: 'volume:set', volume: val });
                  }}
                  onTouchEnd={(e) => {
                    const val = Number((e.target as HTMLInputElement).value);
                    setDraggingVol(null);
                    setSnapshot((prev) =>
                      prev ? { ...prev, volume: val, isMuted: val === 0 } : prev
                    );
                    sendCommand({ type: 'volume:set', volume: val });
                  }}
                  aria-label="Volume"
                  className="cabin-slider flex-1"
                />
                <span className="font-mono text-xs tabular-nums text-[#c7ccd4] w-9 text-right shrink-0">
                  {snapshot?.isMuted ? '0%' : `${Math.round(currentVol * 100)}%`}
                </span>
              </div>

              {/* Secondary Quick Actions */}
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => sendCommand({ type: 'ui:back' })}
                  className="h-12 rounded-2xl bg-[#111317] border border-[#20242d] text-xs font-medium text-[#e5e7eb] inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !(snapshot?.isTheater ?? false);
                    setSnapshot((prev) => (prev ? { ...prev, isTheater: next } : prev));
                    sendCommand({ type: 'ui:theater', enabled: next });
                  }}
                  className={`h-12 rounded-2xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer ${
                    snapshot?.isTheater
                      ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                      : 'bg-[#111317] border-[#20242d] text-[#e5e7eb]'
                  }`}
                >
                  {snapshot?.isTheater ? (
                    <Minimize className="h-4 w-4" />
                  ) : (
                    <Maximize className="h-4 w-4" />
                  )}
                  Theater
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('live')}
                  className="h-12 rounded-2xl bg-[#111317] border border-[#20242d] text-xs font-medium text-[#e5e7eb] inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <Search className="h-4 w-4" />
                  Search
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'live' && (
          <div className="p-3.5 space-y-3">
            <div className="relative">
              <Search className="h-4 w-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={liveSearch}
                onChange={(e) => setLiveSearch(e.target.value)}
                placeholder="Search live channels..."
                className="w-full h-12 pl-10 pr-10 rounded-2xl bg-[#111317] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
              />
              {liveSearch && (
                <button
                  type="button"
                  onClick={() => setLiveSearch('')}
                  aria-label="Clear search"
                  className="min-h-[44px] min-w-[44px] absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#111317] border border-[#20242d]">
              {(['all', 'favorites', 'recent'] as RemoteCatalogScope[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setLiveScope(s)}
                  className={`h-10 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                    liveScope === s ? 'bg-[#232730] text-white' : 'text-[#8e95a3]'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            {liveScope === 'all' && liveGroups.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {liveGroups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setLiveGroup(g)}
                    className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      liveGroup === g
                        ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                        : 'bg-[#111317] border-[#20242d] text-[#9ca3af]'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}

            <div className="bg-[#111317] border border-[#20242d] rounded-2xl overflow-hidden divide-y divide-[#1c2028]">
              {liveLoading && liveItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#8e95a3]">Loading channels…</div>
              ) : liveItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#8e95a3]">
                  No channels match this view.
                </div>
              ) : (
                liveItems.map((ch) => {
                  const active = snapshot?.itemId === ch.id;
                  return (
                    <div
                      key={ch.id}
                      className={`min-h-[60px] px-3 py-2 flex items-center gap-3 ${
                        active ? 'bg-[#e31937]/12' : 'active:bg-[#191d25]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          sendCommand({
                            type: 'item:play',
                            kind: 'live',
                            itemId: ch.id,
                            scope: liveScope,
                            group: liveGroup,
                            search: liveSearch,
                          });
                          showToast(`Playing ${ch.name}`);
                        }}
                        className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer py-1"
                      >
                        <ChannelLogo
                          name={ch.name}
                          src={ch.logo}
                          disabled={disableLogos}
                          active={active}
                        />
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-sm font-medium truncate ${
                              active ? 'text-[#fda4af]' : 'text-white'
                            }`}
                          >
                            {ch.name}
                          </div>
                          <div className="text-xs text-[#8e95a3] font-mono tabular-nums truncate">
                            {ch.num} · <span className="font-sans">{ch.group}</span>
                          </div>
                        </div>
                      </button>
                      {snapshot?.allowWatchOnPhone && (
                        <button
                          type="button"
                          onClick={() => {
                            const token = sessionTokenRef.current;
                            if (!token) return;
                            tapHaptic();
                            const reqId = generateToken(5);
                            streamReqIdRef.current = reqId;
                            setRequestingStream(true);
                            sendMessage({
                              type: 'stream:request',
                              sessionToken: token,
                              requestId: reqId,
                              kind: 'live',
                              itemId: ch.id,
                              stopHost: true,
                            });
                          }}
                          aria-label={`Watch ${ch.name} on phone`}
                          title="Watch on Phone"
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#c7ccd4] active:bg-[#1a1e26] cursor-pointer shrink-0"
                        >
                          <Smartphone className="h-4 w-4 text-[#e31937]" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleItemFav(ch.id)}
                        aria-label={ch.isFavorite ? 'Remove favorite' : 'Add favorite'}
                        className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center cursor-pointer shrink-0 ${
                          ch.isFavorite ? 'text-[#fbbf24]' : 'text-[#6b7280]'
                        }`}
                      >
                        <Star
                          className="h-4 w-4"
                          fill={ch.isFavorite ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {liveItems.length < liveTotal && (
              <button
                type="button"
                disabled={liveLoading}
                onClick={() =>
                  queryCatalog('live', {
                    scope: liveScope,
                    group: liveGroup,
                    search: liveSearch,
                    offset: liveItems.length,
                    limit: 60,
                  })
                }
                className="w-full h-12 rounded-2xl bg-[#161920] border border-[#2a2f3a] text-sm font-medium text-white cursor-pointer"
              >
                {liveLoading
                  ? 'Loading…'
                  : `Load More (${(liveTotal - liveItems.length).toLocaleString()} left)`}
              </button>
            )}
          </div>
        )}

        {activeTab === 'movies' && (
          <div className="p-3.5 space-y-3">
            <div className="relative">
              <Search className="h-4 w-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={movieSearch}
                onChange={(e) => setMovieSearch(e.target.value)}
                placeholder="Search movies..."
                className="w-full h-12 pl-10 pr-10 rounded-2xl bg-[#111317] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
              />
              {movieSearch && (
                <button
                  type="button"
                  onClick={() => setMovieSearch('')}
                  aria-label="Clear search"
                  className="min-h-[44px] min-w-[44px] absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#111317] border border-[#20242d] shrink-0">
                {(['all', 'favorites'] as RemoteCatalogScope[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setMovieScope(s)}
                    className={`h-9 px-3 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                      movieScope === s ? 'bg-[#232730] text-white' : 'text-[#8e95a3]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              {movieGroups.length > 1 && (
                <select
                  value={movieGroup}
                  onChange={(e) => setMovieGroup(e.target.value)}
                  className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-[#111317] border border-[#20242d] text-xs text-white"
                >
                  {movieGroups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {movieLoading && movieItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#8e95a3]">Loading movies…</div>
            ) : movieItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#8e95a3]">No movies found.</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {movieItems.map((mv) => (
                  <div
                    key={mv.id}
                    className="rounded-2xl bg-[#111317] border border-[#20242d] overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        sendCommand({
                          type: 'item:play',
                          kind: 'movie',
                          itemId: mv.id,
                          scope: movieScope,
                          group: movieGroup,
                          search: movieSearch,
                        });
                        showToast(`Playing ${mv.name}`);
                        setActiveTab('remote');
                      }}
                      className="flex-1 text-left cursor-pointer active:opacity-80"
                    >
                      <div className="aspect-[2/3] bg-[#0b0d11] relative overflow-hidden flex items-center justify-center">
                        {!disableLogos && mv.logo ? (
                          <img
                            src={mv.logo}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Film className="h-8 w-8 text-[#343a47]" />
                        )}
                      </div>
                      <div className="p-2.5">
                        <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                          {mv.name}
                        </div>
                        <div className="text-[11px] text-[#8e95a3] mt-1 truncate">
                          {mv.year ? `${mv.year} · ` : ''}
                          {mv.group}
                        </div>
                      </div>
                    </button>
                    <div className="border-t border-[#1c2028] flex items-center divide-x divide-[#1c2028]">
                      {snapshot?.allowWatchOnPhone && (
                        <button
                          type="button"
                          onClick={() => {
                            const token = sessionTokenRef.current;
                            if (!token) return;
                            tapHaptic();
                            const reqId = generateToken(5);
                            streamReqIdRef.current = reqId;
                            setRequestingStream(true);
                            sendMessage({
                              type: 'stream:request',
                              sessionToken: token,
                              requestId: reqId,
                              kind: 'movie',
                              itemId: mv.id,
                              stopHost: true,
                            });
                          }}
                          className="flex-1 h-10 flex items-center justify-center gap-1.5 text-xs font-medium text-[#fecdd3] cursor-pointer active:bg-[#1a1e26]"
                        >
                          <Smartphone className="h-3.5 w-3.5 text-[#e31937]" />
                          <span>Phone</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleItemFav(mv.id)}
                        className={`flex-1 h-10 flex items-center justify-center gap-1.5 text-xs cursor-pointer ${
                          mv.isFavorite ? 'text-[#fbbf24]' : 'text-[#8e95a3]'
                        }`}
                      >
                        <Star className="h-3.5 w-3.5" fill={mv.isFavorite ? 'currentColor' : 'none'} />
                        <span>{mv.isFavorite ? 'Saved' : 'Fav'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {movieItems.length < movieTotal && (
              <button
                type="button"
                disabled={movieLoading}
                onClick={() =>
                  queryCatalog('movie', {
                    scope: movieScope,
                    group: movieGroup,
                    search: movieSearch,
                    offset: movieItems.length,
                    limit: 40,
                  })
                }
                className="w-full h-12 rounded-2xl bg-[#161920] border border-[#2a2f3a] text-sm font-medium text-white cursor-pointer"
              >
                {movieLoading
                  ? 'Loading…'
                  : `Load More (${(movieTotal - movieItems.length).toLocaleString()} left)`}
              </button>
            )}
          </div>
        )}

        {activeTab === 'series' && (
          <div className="p-3.5 space-y-3">
            <div className="relative">
              <Search className="h-4 w-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={seriesSearch}
                onChange={(e) => setSeriesSearch(e.target.value)}
                placeholder="Search TV series..."
                className="w-full h-12 pl-10 pr-10 rounded-2xl bg-[#111317] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
              />
              {seriesSearch && (
                <button
                  type="button"
                  onClick={() => setSeriesSearch('')}
                  aria-label="Clear search"
                  className="min-h-[44px] min-w-[44px] absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {seriesGroups.length > 1 && (
              <select
                value={seriesGroup}
                onChange={(e) => setSeriesGroup(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-[#111317] border border-[#20242d] text-xs text-white"
              >
                {seriesGroups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            )}

            {seriesLoading && seriesItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#8e95a3]">Loading series…</div>
            ) : seriesItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#8e95a3]">No series found.</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {seriesItems.map((sr) => (
                  <button
                    key={sr.id}
                    type="button"
                    onClick={() => handleOpenSeries(sr)}
                    className="rounded-2xl bg-[#111317] border border-[#20242d] overflow-hidden text-left cursor-pointer active:scale-[0.98] transition-transform"
                  >
                    <div className="aspect-[2/3] bg-[#0b0d11] overflow-hidden flex items-center justify-center">
                      {!disableLogos && sr.logo ? (
                        <img
                          src={sr.logo}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Clapperboard className="h-8 w-8 text-[#343a47]" />
                      )}
                    </div>
                    <div className="p-2.5">
                      <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                        {sr.name}
                      </div>
                      <div className="text-[11px] text-[#8e95a3] mt-1 truncate">{sr.group}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {seriesItems.length < seriesTotal && (
              <button
                type="button"
                disabled={seriesLoading}
                onClick={() =>
                  queryCatalog('series', {
                    group: seriesGroup,
                    search: seriesSearch,
                    offset: seriesItems.length,
                    limit: 40,
                  })
                }
                className="w-full h-12 rounded-2xl bg-[#161920] border border-[#2a2f3a] text-sm font-medium text-white cursor-pointer"
              >
                {seriesLoading
                  ? 'Loading…'
                  : `Load More (${(seriesTotal - seriesItems.length).toLocaleString()} left)`}
              </button>
            )}
          </div>
        )}

        {activeTab === 'groups' && (
          <div className="p-3.5 space-y-3">
            <div className="relative">
              <Search className="h-4 w-4 text-[#6b7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={groupSearch}
                onChange={(e) => setGroupSearch(e.target.value)}
                placeholder="Search groups..."
                className="w-full h-12 pl-10 pr-10 rounded-2xl bg-[#111317] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
              />
              {groupSearch && (
                <button
                  type="button"
                  onClick={() => setGroupSearch('')}
                  aria-label="Clear search"
                  className="min-h-[44px] min-w-[44px] absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#111317] border border-[#20242d]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'live', label: 'Live' },
                  { id: 'movie', label: 'Movies' },
                  { id: 'series', label: 'Series' },
                ] as Array<{ id: 'all' | MediaKind; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGroupScope(tab.id)}
                  className={`h-10 rounded-lg text-xs font-medium cursor-pointer ${
                    groupScope === tab.id ? 'bg-[#232730] text-white' : 'text-[#8e95a3]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="text-xs font-mono tabular-nums text-[#8e95a3] px-1">
              {groupTotal.toLocaleString()} groups · {groupFavCount} favorited · {groupHiddenCount}{' '}
              hidden
            </div>

            <div className="bg-[#111317] border border-[#20242d] rounded-2xl overflow-hidden divide-y divide-[#1c2028]">
              {groupLoading && groupItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#8e95a3]">Loading groups…</div>
              ) : groupItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#8e95a3]">No groups match.</div>
              ) : (
                groupItems.map((g) => {
                  const isHidden = g.isHidden || g.isKeywordHidden;
                  return (
                    <div
                      key={`${g.kind}:${g.name}`}
                      className={`min-h-[58px] px-3.5 py-2 flex items-center justify-between gap-2.5 ${
                        isHidden ? 'bg-[#0c0e12]' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-sm font-medium truncate ${
                            isHidden ? 'text-[#6b7280] line-through' : 'text-white'
                          }`}
                        >
                          {g.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#8e95a3] mt-0.5">
                          <span className="font-sans capitalize">{g.kind}</span> ·{' '}
                          {g.count.toLocaleString()}
                          {g.isKeywordHidden && (
                            <span className="font-sans text-[#fbbf24]"> · Keyword hidden</span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleGroupFav(g.name)}
                        aria-label={g.isFavorite ? 'Unfavorite group' : 'Favorite group'}
                        className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center cursor-pointer shrink-0 ${
                          g.isFavorite
                            ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#fbbf24]'
                            : 'bg-[#181b21] border-[#252a34] text-[#8e95a3]'
                        }`}
                      >
                        <Star className="h-4 w-4" fill={g.isFavorite ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        disabled={g.isKeywordHidden && !g.isHidden}
                        onClick={() => handleToggleGroupHidden(g.name, g.isHidden)}
                        className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50 ${
                          isHidden
                            ? 'bg-[#1c1416] border-[#e31937]/40 text-[#fda4af]'
                            : 'bg-[#181b21] border-[#252a34] text-[#e5e7eb]'
                        }`}
                      >
                        {isHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        {isHidden ? 'Hidden' : 'Shown'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {groupItems.length < groupTotal && (
              <button
                type="button"
                disabled={groupLoading}
                onClick={() =>
                  queryGroups({
                    kind: groupScope,
                    search: groupSearch,
                    offset: groupItems.length,
                    limit: 80,
                  })
                }
                className="w-full h-12 rounded-2xl bg-[#161920] border border-[#2a2f3a] text-sm font-medium text-white cursor-pointer"
              >
                {groupLoading
                  ? 'Loading…'
                  : `Load More (${(groupTotal - groupItems.length).toLocaleString()} left)`}
              </button>
            )}
          </div>
        )}
      </main>

      {/* Series Season & Episode Bottom Sheet */}
      {selectedSeries && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          onClick={() => setSelectedSeries(null)}
        >
          <div
            className="w-full max-w-xl max-h-[82dvh] bg-[#111317] border-t border-[#2a2f3a] rounded-t-3xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-[#343a47] rounded-full mx-auto my-2.5 shrink-0" />
            <div className="px-4 pb-3 border-b border-[#1c2028] flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-white truncate">{selectedSeries.name}</h2>
              <button
                type="button"
                onClick={() => setSelectedSeries(null)}
                aria-label="Close episodes"
                className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#9ca3af] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {selectedSeries.loading ? (
              <div className="p-10 text-center text-sm text-[#9ca3af] flex flex-col items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-[#e31937]" />
                <span>Loading episodes from player…</span>
              </div>
            ) : selectedSeries.error ? (
              <div className="p-8 text-center text-sm text-[#fecdd3]">{selectedSeries.error}</div>
            ) : (
              <>
                {selectedSeries.seasons.length > 1 && (
                  <div className="px-4 py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar border-b border-[#1c2028] shrink-0">
                    {selectedSeries.seasons.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() =>
                          setSelectedSeries((prev) => (prev ? { ...prev, activeSeason: s } : prev))
                        }
                        className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-mono font-medium shrink-0 cursor-pointer ${
                          selectedSeries.activeSeason === s
                            ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                            : 'bg-[#0d0f13] border-[#232730] text-[#9ca3af]'
                        }`}
                      >
                        Season {s}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex-1 overflow-y-auto divide-y divide-[#1c2028]">
                  {selectedSeries.episodes
                    .filter(
                      (ep) =>
                        selectedSeries.seasons.length <= 1 ||
                        (ep.season || 1) === selectedSeries.activeSeason
                    )
                    .map((ep) => (
                      <div
                        key={ep.id}
                        className="w-full min-h-[60px] px-4 py-2 flex items-center gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            sendCommand({
                              type: 'episode:play',
                              seriesId: selectedSeries.id,
                              episodeId: ep.id,
                            });
                            showToast(`Playing ${ep.name}`);
                            setSelectedSeries(null);
                            setActiveTab('remote');
                          }}
                          className="flex-1 min-w-0 flex items-center gap-3 text-left py-1 active:bg-[#1a1e26] rounded-lg cursor-pointer"
                        >
                          <span className="font-mono text-xs tabular-nums text-[#8e95a3] w-8 shrink-0">
                            E{ep.episodeNum || ep.num}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-white truncate">{ep.name}</div>
                            {ep.durationSec && ep.durationSec > 0 && (
                              <div className="text-[11px] font-mono text-[#8e95a3]">
                                {Math.round(ep.durationSec / 60)} min
                              </div>
                            )}
                          </div>
                          <Play className="h-4 w-4 text-[#e31937] shrink-0" />
                        </button>
                        {snapshot?.allowWatchOnPhone && (
                          <button
                            type="button"
                            onClick={() => {
                              const token = sessionTokenRef.current;
                              if (!token) return;
                              tapHaptic();
                              const reqId = generateToken(5);
                              streamReqIdRef.current = reqId;
                              setRequestingStream(true);
                              sendMessage({
                                type: 'stream:request',
                                sessionToken: token,
                                requestId: reqId,
                                kind: 'series',
                                itemId: ep.id,
                                seriesId: selectedSeries.id,
                                stopHost: true,
                              });
                              setSelectedSeries(null);
                            }}
                            aria-label={`Watch ${ep.name} on phone`}
                            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#181b21] border border-[#2a2f3a] flex items-center justify-center text-[#e31937] shrink-0 cursor-pointer"
                          >
                            <Smartphone className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Fullscreen Watch on Phone Video Player */}
      {phoneStream && (
        <MobilePhonePlayer
          stream={phoneStream}
          onSendToCar={(currentTimeSec) => {
            if (phoneStream.kind === 'series' && phoneStream.seriesId) {
              sendCommand({
                type: 'episode:play',
                seriesId: phoneStream.seriesId,
                episodeId: phoneStream.itemId,
                startTimeSec: currentTimeSec,
              });
            } else {
              sendCommand({
                type: 'item:play',
                kind: phoneStream.kind,
                itemId: phoneStream.itemId,
                startTimeSec: currentTimeSec,
              });
            }
            setPhoneStream(null);
            setActiveTab('remote');
            showToast('Sent back to car screen');
          }}
          onClose={() => setPhoneStream(null)}
        />
      )}

      {/* Subtle Toast */}
      {toast && (
        <div className="pointer-events-none fixed bottom-22 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-xl bg-[#1c2028] border border-[#343a47] text-xs font-medium text-white whitespace-nowrap">
          {toast}
        </div>
      )}

      {/* Bottom Thumb-Zone Tab Bar (64px + safe area) */}
      <nav
        aria-label="Remote navigation"
        className="fixed bottom-0 left-0 right-0 z-30 bg-[#0d0f13] border-t border-[#20242d] grid grid-cols-5 h-16 pb-[env(safe-area-inset-bottom)]"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                tapHaptic();
                setActiveTab(tab.id);
              }}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                active ? 'text-[#e31937]' : 'text-[#8e95a3]'
              }`}
            >
              <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.2 : 1.8} />
              <span className="text-[11px] font-medium tracking-tight leading-none">
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
