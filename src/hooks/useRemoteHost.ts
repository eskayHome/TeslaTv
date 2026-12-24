import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppView,
  Channel,
  GroupSummary,
  PlaybackStats,
  PlayerSettings,
  PlaylistSource,
  SeriesItem,
} from '../types/iptv';
import {
  ActiveTransport,
  ClientToHostMessage,
  HostToClientMessage,
  PendingPairRequest,
  RemoteCatalogItem,
  RemoteClientInfo,
  RemoteCommand,
  RemoteGroupItem,
  RemotePlaybackSnapshot,
} from '../types/remote';
import {
  createHostTransport,
  generatePairingCode,
  generateToken,
  HostTransportController,
  PAIRING_CODE_TTL_MS,
} from '../lib/remoteTransport';
import { fetchXtreamSeriesEpisodes } from '../lib/xtreamClient';
import { parseHiddenKeywords } from '../lib/settings';

interface AuthorizedClientRecord extends RemoteClientInfo {
  connKey: string;
  sessionToken: string;
}

interface PendingPairRecord extends PendingPairRequest {
  connKey: string;
}

export interface RemoteHostActions {
  onCommand: (cmd: RemoteCommand, episodeCache: Map<string, Channel[]>) => boolean;
}

export interface UseRemoteHostOptions {
  enabled: boolean;
  activeView: AppView;
  activeItem: Channel | null;
  activeSource: PlaylistSource | null;
  settings: PlayerSettings;
  theaterMode: boolean;
  playbackStats: PlaybackStats | null;
  selectedCategory: string;
  visibleLiveChannels: Channel[];
  visibleMovies: Channel[];
  visibleSeries: SeriesItem[];
  allGroupSummaries: GroupSummary[];
  favoriteSet: Set<string>;
  favoriteGroupSet: Set<string>;
  hiddenGroupSet: Set<string>;
  recents: string[];
  onExecuteCommand: (cmd: RemoteCommand, episodeCache: Map<string, Channel[]>) => void;
  onStopHostPlayback: () => void;
  onNotify?: (msg: string) => void;
}

function sanitizeChannel(
  ch: Channel,
  favoriteSet: Set<string>,
  disableLogos: boolean
): RemoteCatalogItem {
  return {
    id: ch.id,
    num: ch.num,
    name: ch.name,
    group: ch.group,
    logo: disableLogos ? undefined : ch.logo,
    kind: ch.kind || 'live',
    isFavorite: favoriteSet.has(ch.id),
    year: ch.year,
    rating: ch.rating,
    season: ch.season,
    episodeNum: ch.episodeNum,
    durationSec: ch.durationSec,
  };
}

function sanitizeSeries(
  sr: SeriesItem,
  favoriteSet: Set<string>,
  disableLogos: boolean
): RemoteCatalogItem {
  return {
    id: sr.id,
    num: 0,
    name: sr.name,
    group: sr.group,
    logo: disableLogos ? undefined : sr.cover,
    kind: 'series',
    isFavorite: favoriteSet.has(sr.id),
    year: sr.releaseDate ? sr.releaseDate.slice(0, 4) : undefined,
    rating: sr.rating,
  };
}

export function useRemoteHost(options: UseRemoteHostOptions) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [code, setCode] = useState<string>(() => generatePairingCode());
  const [expiresAt, setExpiresAt] = useState<number>(() => Date.now() + PAIRING_CODE_TTL_MS);
  const [phase, setPhase] = useState<'idle' | 'connecting-relay' | 'connecting-p2p' | 'ready' | 'error'>('idle');
  const [transport, setTransport] = useState<ActiveTransport | null>(null);
  const [statusNote, setStatusNote] = useState<string | undefined>(undefined);
  const [pendingRequests, setPendingRequests] = useState<PendingPairRequest[]>([]);
  const [connectedClients, setConnectedClients] = useState<RemoteClientInfo[]>([]);
  const [rotateNonce, setRotateNonce] = useState(0);

  const transportRef = useRef<HostTransportController | null>(null);
  const authorizedRef = useRef<Map<string, AuthorizedClientRecord>>(new Map());
  const pendingRef = useRef<Map<string, PendingPairRecord>>(new Map());
  const seenCmdIdsRef = useRef<string[]>([]);
  const episodeCacheRef = useRef<Map<string, Channel[]>>(new Map());

  // Always-fresh ref to latest app state so transport callbacks never go stale
  const latestRef = useRef(options);
  latestRef.current = options;

  const codeRef = useRef(code);
  codeRef.current = code;
  const expiresRef = useRef(expiresAt);
  expiresRef.current = expiresAt;

  const effectiveRelayUrl =
    options.settings.remoteRelayUrl.trim() || options.settings.corsProxyUrl.trim();

  const buildSnapshot = useCallback((): RemotePlaybackSnapshot => {
    const o = latestRef.current;
    const stats = o.playbackStats;
    const item = o.activeItem;
    const mediaKind = item ? item.kind || 'live' : 'none';
    const isPlaying = stats ? stats.state === 'playing' : false;
    const isLive = stats ? stats.isLive : mediaKind === 'live';

    return {
      activeView: o.activeView,
      mediaKind,
      itemId: item ? item.id : null,
      num: item ? item.num : null,
      title: item ? item.name : '',
      group: item ? item.group : '',
      logo: o.settings.disableLogos ? undefined : item?.logo,
      isPlaying,
      playbackState: stats ? stats.state : 'idle',
      isMuted: o.settings.muted,
      volume: o.settings.volume,
      currentTime: stats ? stats.currentTime : 0,
      duration: stats ? stats.duration : 0,
      isLive,
      isTheater: o.theaterMode,
      isFavorite: item ? o.favoriteSet.has(item.id) : false,
      sourceName: o.activeSource?.name || 'TeslaTV',
      counts: {
        live: o.visibleLiveChannels.length,
        movies: o.visibleMovies.length,
        series: o.visibleSeries.length,
      },
      activeGroupFilter: o.selectedCategory,
      disableLogos: o.settings.disableLogos,
      allowWatchOnPhone: o.settings.remoteAllowWatchOnPhone,
      updatedAt: Date.now(),
    };
  }, []);

  const syncConnectedList = useCallback(() => {
    const list: RemoteClientInfo[] = [];
    authorizedRef.current.forEach((rec) => {
      list.push({
        clientId: rec.clientId,
        deviceLabel: rec.deviceLabel,
        connectedAt: rec.connectedAt,
        transport: rec.transport,
      });
    });
    setConnectedClients(list);
  }, []);

  const syncPendingList = useCallback(() => {
    const list: PendingPairRequest[] = [];
    pendingRef.current.forEach((rec) => {
      list.push({
        requestId: rec.requestId,
        clientId: rec.clientId,
        deviceLabel: rec.deviceLabel,
        requestedAt: rec.requestedAt,
        transport: rec.transport,
      });
    });
    setPendingRequests(list);
  }, []);

  const findAuthorizedByToken = useCallback((token: string): AuthorizedClientRecord | null => {
    if (!token) return null;
    for (const rec of authorizedRef.current.values()) {
      if (rec.sessionToken === token) return rec;
    }
    return null;
  }, []);

  const sendTo = useCallback((connKey: string, msg: HostToClientMessage) => {
    transportRef.current?.sendTo(connKey, msg);
  }, []);

  const broadcastSnapshot = useCallback(() => {
    if (authorizedRef.current.size === 0) return;
    const snap = buildSnapshot();
    const connKeys: string[] = [];
    authorizedRef.current.forEach((r) => connKeys.push(r.connKey));
    transportRef.current?.broadcast({ type: 'state:snapshot', snapshot: snap }, connKeys);
  }, [buildSnapshot]);

  const handleIncomingMessage = useCallback(
    (connKey: string, msg: ClientToHostMessage, viaTransport: ActiveTransport) => {
      const o = latestRef.current;

      if (msg.type === 'pair:request') {
        const cleanCode = String(msg.code || '').replace(/\D/g, '');
        // Allow seamless reconnect if client presents a still-valid session token
        if (msg.sessionToken) {
          const existing = findAuthorizedByToken(msg.sessionToken);
          if (existing && existing.clientId === msg.clientId) {
            existing.connKey = connKey;
            existing.transport = viaTransport;
            syncConnectedList();
            sendTo(connKey, {
              type: 'pair:approved',
              sessionToken: existing.sessionToken,
              snapshot: buildSnapshot(),
            });
            return;
          }
        }

        if (cleanCode !== codeRef.current) {
          sendTo(connKey, {
            type: 'pair:rejected',
            reason: 'invalid-code',
            message: 'Incorrect security code. Check the 6 digits on the player screen.',
          });
          return;
        }

        if (Date.now() > expiresRef.current) {
          sendTo(connKey, {
            type: 'pair:rejected',
            reason: 'expired-code',
            message: 'Security code expired. Tap New Code on the player screen and try again.',
          });
          return;
        }

        const safeLabel = (msg.deviceLabel || 'Phone Remote').slice(0, 40);

        if (o.settings.remoteRequireApproval) {
          const requestId = generateToken(6);
          pendingRef.current.set(requestId, {
            requestId,
            clientId: msg.clientId.slice(0, 32),
            deviceLabel: safeLabel,
            requestedAt: Date.now(),
            transport: viaTransport,
            connKey,
          });
          syncPendingList();
          sendTo(connKey, { type: 'pair:pending', requestId });
          return;
        }

        // Instant connect when approval toggle is turned off
        const sessionToken = generateToken(16);
        authorizedRef.current.set(msg.clientId, {
          clientId: msg.clientId.slice(0, 32),
          deviceLabel: safeLabel,
          connectedAt: Date.now(),
          transport: viaTransport,
          connKey,
          sessionToken,
        });
        syncConnectedList();
        sendTo(connKey, {
          type: 'pair:approved',
          sessionToken,
          snapshot: buildSnapshot(),
        });
        o.onNotify?.(`${safeLabel} connected`);
        return;
      }

      if (msg.type === 'pair:bye') {
        if (msg.sessionToken) {
          const rec = findAuthorizedByToken(msg.sessionToken);
          if (rec) {
            authorizedRef.current.delete(rec.clientId);
            syncConnectedList();
          }
        }
        return;
      }

      // All remaining messages require a valid session token
      const authed = findAuthorizedByToken(msg.sessionToken);
      if (!authed) {
        sendTo(connKey, {
          type: 'pair:rejected',
          reason: 'revoked',
          message: 'Session ended. Enter the current security code to reconnect.',
        });
        return;
      }
      authed.connKey = connKey;

      if (msg.type === 'state:request') {
        sendTo(connKey, { type: 'state:snapshot', snapshot: buildSnapshot() });
        return;
      }

      if (msg.type === 'command') {
        const cmdId = msg.command?.commandId;
        if (!cmdId || seenCmdIdsRef.current.includes(cmdId)) {
          sendTo(connKey, { type: 'command:ack', commandId: cmdId || '', ok: true });
          return;
        }
        seenCmdIdsRef.current.push(cmdId);
        if (seenCmdIdsRef.current.length > 200) {
          seenCmdIdsRef.current.shift();
        }
        o.onExecuteCommand(msg.command, episodeCacheRef.current);
        sendTo(connKey, { type: 'command:ack', commandId: cmdId, ok: true });
        return;
      }

      if (msg.type === 'catalog:query') {
        const { requestId, kind, scope = 'all', group = 'All Groups', search = '', offset, limit } = msg.payload;
        const safeOffset = Math.max(0, offset || 0);
        const safeLimit = Math.max(1, Math.min(100, limit || 40));
        const q = search.trim().toLowerCase();

        if (kind === 'live') {
          let list = o.visibleLiveChannels;
          if (scope === 'favorites') {
            list = list.filter((c) => o.favoriteSet.has(c.id));
          } else if (scope === 'recent') {
            const byId = new Map<string, Channel>();
            for (let i = 0; i < list.length; i++) byId.set(list[i].id, list[i]);
            list = o.recents.map((id) => byId.get(id)).filter((c): c is Channel => Boolean(c));
          } else if (group && group !== 'All Groups') {
            list = list.filter((c) => c.group === group);
          }
          if (q) {
            list = list.filter(
              (c) =>
                c.name.toLowerCase().includes(q) ||
                c.group.toLowerCase().includes(q) ||
                String(c.num).includes(q)
            );
          }
          const groupSet = new Set<string>();
          for (let i = 0; i < o.visibleLiveChannels.length; i++) {
            groupSet.add(o.visibleLiveChannels[i].group);
          }
          const sortedGroups = Array.from(groupSet).sort((a, b) => {
            const af = o.favoriteGroupSet.has(a) ? 0 : 1;
            const bf = o.favoriteGroupSet.has(b) ? 0 : 1;
            return af !== bf ? af - bf : a.localeCompare(b);
          });
          const slice = list
            .slice(safeOffset, safeOffset + safeLimit)
            .map((c) => sanitizeChannel(c, o.favoriteSet, o.settings.disableLogos));
          sendTo(connKey, {
            type: 'catalog:result',
            requestId,
            kind,
            items: slice,
            total: list.length,
            groups: safeOffset === 0 ? ['All Groups', ...sortedGroups.slice(0, 120)] : [],
            offset: safeOffset,
          });
          return;
        }

        if (kind === 'movie') {
          let list = o.visibleMovies;
          if (scope === 'favorites') {
            list = list.filter((m) => o.favoriteSet.has(m.id));
          } else if (group && group !== 'All Groups') {
            list = list.filter((m) => m.group === group);
          }
          if (q) {
            list = list.filter(
              (m) => m.name.toLowerCase().includes(q) || m.group.toLowerCase().includes(q)
            );
          }
          const groupSet = new Set<string>();
          for (let i = 0; i < o.visibleMovies.length; i++) groupSet.add(o.visibleMovies[i].group);
          const sortedGroups = Array.from(groupSet).sort((a, b) => {
            const af = o.favoriteGroupSet.has(a) ? 0 : 1;
            const bf = o.favoriteGroupSet.has(b) ? 0 : 1;
            return af !== bf ? af - bf : a.localeCompare(b);
          });
          const slice = list
            .slice(safeOffset, safeOffset + safeLimit)
            .map((m) => sanitizeChannel(m, o.favoriteSet, o.settings.disableLogos));
          sendTo(connKey, {
            type: 'catalog:result',
            requestId,
            kind,
            items: slice,
            total: list.length,
            groups: safeOffset === 0 ? ['All Groups', ...sortedGroups.slice(0, 120)] : [],
            offset: safeOffset,
          });
          return;
        }

        // Series catalog
        let list = o.visibleSeries;
        if (group && group !== 'All Groups') {
          list = list.filter((s) => s.group === group);
        }
        if (q) {
          list = list.filter(
            (s) => s.name.toLowerCase().includes(q) || s.group.toLowerCase().includes(q)
          );
        }
        const groupSet = new Set<string>();
        for (let i = 0; i < o.visibleSeries.length; i++) groupSet.add(o.visibleSeries[i].group);
        const sortedGroups = Array.from(groupSet).sort((a, b) => {
          const af = o.favoriteGroupSet.has(a) ? 0 : 1;
          const bf = o.favoriteGroupSet.has(b) ? 0 : 1;
          return af !== bf ? af - bf : a.localeCompare(b);
        });
        const slice = list
          .slice(safeOffset, safeOffset + safeLimit)
          .map((s) => sanitizeSeries(s, o.favoriteSet, o.settings.disableLogos));
        sendTo(connKey, {
          type: 'catalog:result',
          requestId,
          kind,
          items: slice,
          total: list.length,
          groups: safeOffset === 0 ? ['All Groups', ...sortedGroups.slice(0, 120)] : [],
          offset: safeOffset,
        });
        return;
      }

      if (msg.type === 'groups:query') {
        const { requestId, kind, search = '', offset, limit } = msg.payload;
        const safeOffset = Math.max(0, offset || 0);
        const safeLimit = Math.max(1, Math.min(120, limit || 80));
        const q = search.trim().toLowerCase();
        const kwList = parseHiddenKeywords(o.settings.hiddenKeywords);

        const filtered = o.allGroupSummaries
          .filter((g) => {
            if (kind !== 'all' && g.kind !== kind) return false;
            if (q && !g.name.toLowerCase().includes(q)) return false;
            return true;
          })
          .sort((a, b) => {
            const af = o.favoriteGroupSet.has(a.name) ? 0 : 1;
            const bf = o.favoriteGroupSet.has(b.name) ? 0 : 1;
            if (af !== bf) return af - bf;
            const cmp = a.name.localeCompare(b.name);
            return cmp !== 0 ? cmp : a.kind.localeCompare(b.kind);
          });

        const slice: RemoteGroupItem[] = filtered
          .slice(safeOffset, safeOffset + safeLimit)
          .map((g) => {
            const lower = g.name.toLowerCase();
            return {
              name: g.name,
              kind: g.kind,
              count: g.count,
              isFavorite: o.favoriteGroupSet.has(g.name),
              isHidden: o.hiddenGroupSet.has(g.name),
              isKeywordHidden: kwList.length > 0 && kwList.some((kw) => lower.includes(kw)),
            };
          });

        sendTo(connKey, {
          type: 'groups:result',
          requestId,
          items: slice,
          total: filtered.length,
          favoriteCount: o.settings.favoriteGroups.length,
          hiddenCount: o.settings.hiddenGroups.length,
          offset: safeOffset,
        });
        return;
      }

      if (msg.type === 'series:episodes') {
        const sr = o.visibleSeries.find((s) => s.id === msg.seriesId);
        if (!sr) {
          sendTo(connKey, {
            type: 'series:episodes:result',
            requestId: msg.requestId,
            seriesId: msg.seriesId,
            seriesName: 'Series',
            seasons: [],
            episodes: [],
            error: 'Series not found on player.',
          });
          return;
        }
        (async () => {
          try {
            let eps = sr.episodes && sr.episodes.length > 0 ? sr.episodes : episodeCacheRef.current.get(sr.id);
            if (!eps || eps.length === 0) {
              if (!o.activeSource) throw new Error('No active playlist.');
              const proxy = o.activeSource.useCorsProxy ? o.settings.corsProxyUrl : undefined;
              eps = await fetchXtreamSeriesEpisodes(o.activeSource, sr, proxy);
            }
            episodeCacheRef.current.set(sr.id, eps);
            const seasonSet = new Set<number>();
            eps.forEach((ep) => seasonSet.add(ep.season || 1));
            const seasons = Array.from(seasonSet).sort((a, b) => a - b);
            sendTo(connKey, {
              type: 'series:episodes:result',
              requestId: msg.requestId,
              seriesId: sr.id,
              seriesName: sr.name,
              seasons,
              episodes: eps.map((ep) => sanitizeChannel(ep, o.favoriteSet, o.settings.disableLogos)),
            });
          } catch (err) {
            sendTo(connKey, {
              type: 'series:episodes:result',
              requestId: msg.requestId,
              seriesId: sr.id,
              seriesName: sr.name,
              seasons: [],
              episodes: [],
              error: err instanceof Error ? err.message : 'Unable to load episodes.',
            });
          }
        })();
        return;
      }

      if (msg.type === 'stream:request') {
        if (!o.settings.remoteAllowWatchOnPhone) {
          sendTo(connKey, {
            type: 'stream:denied',
            requestId: msg.requestId,
            message: 'Watch on Phone is turned off. Enable it in the Remote menu on the player screen.',
          });
          return;
        }

        let target: Channel | undefined;
        if (o.activeItem && o.activeItem.id === msg.itemId) {
          target = o.activeItem;
        }
        if (!target && msg.kind === 'live') {
          target = o.visibleLiveChannels.find((c) => c.id === msg.itemId);
        }
        if (!target && msg.kind === 'movie') {
          target = o.visibleMovies.find((m) => m.id === msg.itemId);
        }
        if (!target && msg.seriesId) {
          const cached = episodeCacheRef.current.get(msg.seriesId);
          target = cached?.find((e) => e.id === msg.itemId);
          if (!target) {
            const sr = o.visibleSeries.find((s) => s.id === msg.seriesId);
            target = sr?.episodes?.find((e) => e.id === msg.itemId);
          }
        }
        if (!target) {
          // Fallback scan across cached series episodes
          for (const eps of episodeCacheRef.current.values()) {
            const found = eps.find((e) => e.id === msg.itemId);
            if (found) {
              target = found;
              break;
            }
          }
        }

        if (!target || !target.url) {
          sendTo(connKey, {
            type: 'stream:denied',
            requestId: msg.requestId,
            message: 'Could not locate that stream on the player.',
          });
          return;
        }

        const isCurrentVod =
          o.activeItem?.id === target.id &&
          (target.kind === 'movie' || target.kind === 'series') &&
          o.playbackStats &&
          !o.playbackStats.isLive &&
          o.playbackStats.currentTime > 3;

        const startTimeSec = isCurrentVod && o.playbackStats ? Math.floor(o.playbackStats.currentTime) : 0;

        if (msg.stopHost !== false && o.activeItem) {
          o.onStopHostPlayback();
        }

        const corsProxyUrl =
          o.activeSource?.useCorsProxy && o.settings.corsProxyUrl.trim()
            ? o.settings.corsProxyUrl.trim()
            : undefined;

        sendTo(connKey, {
          type: 'stream:grant',
          requestId: msg.requestId,
          stream: {
            itemId: target.id,
            seriesId: msg.seriesId || target.seriesId,
            kind: target.kind || msg.kind,
            num: target.num,
            name: target.name,
            group: target.group,
            logo: o.settings.disableLogos ? undefined : target.logo,
            url: target.url,
            isHls: target.isHls,
            isTs: target.isTs,
            corsProxyUrl,
            convertTsToM3u8: o.settings.convertTsToM3u8,
            startTimeSec,
            disableLogos: o.settings.disableLogos,
          },
        });
        o.onNotify?.(`Playing "${target.name}" on ${authed.deviceLabel}`);
      }
    },
    [buildSnapshot, findAuthorizedByToken, sendTo, syncConnectedList, syncPendingList]
  );

  const handleClientDisconnect = useCallback(
    (connKey: string) => {
      // Remove any pending request tied to this socket
      let pendingChanged = false;
      pendingRef.current.forEach((rec, reqId) => {
        if (rec.connKey === connKey) {
          pendingRef.current.delete(reqId);
          pendingChanged = true;
        }
      });
      if (pendingChanged) syncPendingList();
    },
    [syncPendingList]
  );

  const shouldListen = options.enabled && (sheetOpen || connectedClients.length > 0 || pendingRequests.length > 0);

  // Spin up or tear down hybrid host transport
  useEffect(() => {
    if (!shouldListen) {
      if (transportRef.current) {
        transportRef.current.destroy();
        transportRef.current = null;
      }
      setPhase('idle');
      setTransport(null);
      return;
    }

    const ctrl = createHostTransport({
      code,
      relayUrl: effectiveRelayUrl,
      onStatus: (st) => {
        setPhase(st.phase);
        setTransport(st.transport);
        setStatusNote(st.note);
      },
      onMessage: handleIncomingMessage,
      onClientDisconnect: handleClientDisconnect,
    });
    transportRef.current = ctrl;

    return () => {
      ctrl.destroy();
      if (transportRef.current === ctrl) transportRef.current = null;
    };
    // Intentionally keyed on code/relay/shouldListen/rotateNonce so listener stays steady while playing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldListen, code, effectiveRelayUrl, rotateNonce]);

  // Auto-rotate expired pairing code only when no phone is actively paired
  useEffect(() => {
    if (!sheetOpen) return;
    const id = window.setInterval(() => {
      if (Date.now() > expiresRef.current && authorizedRef.current.size === 0) {
        pendingRef.current.clear();
        syncPendingList();
        setCode(generatePairingCode());
        setExpiresAt(Date.now() + PAIRING_CODE_TTL_MS);
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [sheetOpen, syncPendingList]);

  // Broadcast discrete snapshot changes immediately
  useEffect(() => {
    if (authorizedRef.current.size === 0) return;
    broadcastSnapshot();
  }, [
    options.activeView,
    options.activeItem?.id,
    options.playbackStats?.state,
    options.playbackStats?.duration,
    options.settings.muted,
    options.settings.volume,
    options.settings.disableLogos,
    options.settings.remoteAllowWatchOnPhone,
    options.theaterMode,
    options.favoriteSet,
    options.visibleLiveChannels.length,
    options.visibleMovies.length,
    options.visibleSeries.length,
    broadcastSnapshot,
  ]);

  // Immediately revoke any active phone stream when Watch on Phone is toggled off
  const prevAllowWatchRef = useRef(options.settings.remoteAllowWatchOnPhone);
  useEffect(() => {
    const prev = prevAllowWatchRef.current;
    prevAllowWatchRef.current = options.settings.remoteAllowWatchOnPhone;
    if (prev && !options.settings.remoteAllowWatchOnPhone && authorizedRef.current.size > 0) {
      transportRef.current?.broadcast({
        type: 'stream:revoked',
        reason: 'Watch on Phone was turned off on the player screen.',
      });
    }
  }, [options.settings.remoteAllowWatchOnPhone]);

  // Gentle 1s tick broadcast for VOD seek position while a phone is connected
  useEffect(() => {
    if (connectedClients.length === 0) return;
    const isVodPlaying =
      options.activeItem &&
      (options.activeItem.kind === 'movie' || options.activeItem.kind === 'series') &&
      options.playbackStats?.state === 'playing';
    if (!isVodPlaying) return;
    const id = window.setInterval(() => broadcastSnapshot(), 1000);
    return () => window.clearInterval(id);
  }, [connectedClients.length, options.activeItem, options.playbackStats?.state, broadcastSnapshot]);

  const rotateCode = useCallback(() => {
    // Inform existing devices cleanly before switching room ID
    if (authorizedRef.current.size > 0) {
      transportRef.current?.broadcast({ type: 'host:bye', reason: 'rotated' });
      authorizedRef.current.clear();
      syncConnectedList();
    }
    pendingRef.current.clear();
    syncPendingList();
    setCode(generatePairingCode());
    setExpiresAt(Date.now() + PAIRING_CODE_TTL_MS);
    setRotateNonce((n) => n + 1);
  }, [syncConnectedList, syncPendingList]);

  const approveRequest = useCallback(
    (requestId: string) => {
      const req = pendingRef.current.get(requestId);
      if (!req) return;
      pendingRef.current.delete(requestId);
      syncPendingList();

      const sessionToken = generateToken(16);
      authorizedRef.current.set(req.clientId, {
        clientId: req.clientId,
        deviceLabel: req.deviceLabel,
        connectedAt: Date.now(),
        transport: req.transport,
        connKey: req.connKey,
        sessionToken,
      });
      syncConnectedList();
      sendTo(req.connKey, {
        type: 'pair:approved',
        sessionToken,
        snapshot: buildSnapshot(),
      });
      latestRef.current.onNotify?.(`${req.deviceLabel} connected`);
    },
    [buildSnapshot, sendTo, syncConnectedList, syncPendingList]
  );

  const denyRequest = useCallback(
    (requestId: string) => {
      const req = pendingRef.current.get(requestId);
      if (!req) return;
      pendingRef.current.delete(requestId);
      syncPendingList();
      sendTo(req.connKey, {
        type: 'pair:rejected',
        reason: 'denied',
        message: 'Pairing request was denied on the player screen.',
      });
    },
    [sendTo, syncPendingList]
  );

  const disconnectAll = useCallback(() => {
    transportRef.current?.broadcast({ type: 'host:bye', reason: 'disconnected' });
    authorizedRef.current.forEach((rec) => {
      transportRef.current?.closeClient(rec.connKey);
    });
    authorizedRef.current.clear();
    pendingRef.current.clear();
    syncConnectedList();
    syncPendingList();
    setCode(generatePairingCode());
    setExpiresAt(Date.now() + PAIRING_CODE_TTL_MS);
    latestRef.current.onNotify?.('All remote devices disconnected');
  }, [syncConnectedList, syncPendingList]);

  const disconnectClient = useCallback(
    (clientId: string) => {
      const rec = authorizedRef.current.get(clientId);
      if (!rec) return;
      sendTo(rec.connKey, { type: 'host:bye', reason: 'disconnected' });
      transportRef.current?.closeClient(rec.connKey);
      authorizedRef.current.delete(clientId);
      syncConnectedList();
    },
    [sendTo, syncConnectedList]
  );

  return {
    sheetOpen,
    setSheetOpen,
    code,
    expiresAt,
    phase,
    transport,
    statusNote,
    relayUrl: effectiveRelayUrl,
    pendingRequests,
    connectedClients,
    rotateCode,
    approveRequest,
    denyRequest,
    disconnectAll,
    disconnectClient,
  };
}
