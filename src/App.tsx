import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Plus, Smartphone } from 'lucide-react';
import {
  AppView,
  Channel,
  GroupSummary,
  PlaybackStats,
  PlayerSettings,
  PlaylistSource,
  SeriesItem,
} from './types/iptv';
import { RemoteCommand } from './types/remote';
import {
  getAllSources,
  getChannelsForSource,
  getMoviesForSource,
  getSeriesForSource,
  saveSourceLibrary,
  saveSourceMetadata,
  deleteSource as deleteSourceDb,
} from './lib/db';
import {
  loadSettings,
  saveSettings,
  loadFavorites,
  saveFavorites,
  loadRecents,
  saveRecents,
  loadLastSourceId,
  saveLastSourceId,
  loadLastChannelId,
  saveLastChannelId,
  applyCorsProxy,
  isAdultEntry,
  parseHiddenKeywords,
  matchesHiddenKeyword,
} from './lib/settings';
import { buildPublicTestStreams, parseM3uPlaylist } from './lib/m3uParser';
import { fetchXtreamPlaylist } from './lib/xtreamClient';
import { parseRemoteParamsFromUrl } from './lib/remoteTransport';
import { useRemoteHost } from './hooks/useRemoteHost';
import { VideoStage, VideoStageHandle } from './components/VideoStage';
import { ChannelSidebar, SidebarScope } from './components/ChannelSidebar';
import { MoviesCatalogView, SeriesCatalogView } from './components/MediaCatalogView';
import { SourcesView } from './components/SourcesView';
import { TuningView } from './components/TuningView';
import { RemotePairingSheet } from './components/RemotePairingSheet';
import { RemoteApprovalBanner } from './components/RemoteApprovalBanner';
import { MobileRemoteView } from './components/MobileRemoteView';

export default function App() {
  const [remoteParams, setRemoteParams] = useState(() => parseRemoteParamsFromUrl());

  if (remoteParams.isRemote) {
    return (
      <MobileRemoteView
        initialCode={remoteParams.code}
        initialRelayUrl={remoteParams.relay}
        onExitRemoteMode={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('remote');
          url.searchParams.delete('code');
          url.searchParams.delete('relay');
          if (url.hash.startsWith('#/remote')) url.hash = '';
          window.history.replaceState(null, '', url.toString());
          setRemoteParams({ isRemote: false, code: '', relay: '' });
        }}
      />
    );
  }

  return <HostApp />;
}

function HostApp() {
  const [view, setView] = useState<AppView>('live');
  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings());
  const [sources, setSources] = useState<PlaylistSource[]>([]);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);

  const [channels, setChannels] = useState<Channel[]>([]);
  const [movies, setMovies] = useState<Channel[]>([]);
  const [seriesList, setSeriesList] = useState<SeriesItem[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);

  /** Currently playing item (can be Live TV channel, Movie, or Series Episode). */
  const [activeItem, setActiveItem] = useState<Channel | null>(null);
  /** Queue used by Prev / Next buttons when watching a Movie or Series Episode. */
  const [activeVodQueue, setActiveVodQueue] = useState<Channel[]>([]);
  /** Where the Back button returns to after stopping a Movie or Series Episode. */
  const [returnView, setReturnView] = useState<AppView>('live');

  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [recents, setRecents] = useState<string[]>(() => loadRecents());

  const [scope, setScope] = useState<SidebarScope>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('All Groups');
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const videoControlRef = useRef<VideoStageHandle | null>(null);
  const pendingSeekRef = useRef<{ itemId: string; seconds: number } | null>(null);
  const [playbackStats, setPlaybackStats] = useState<PlaybackStats | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const loadSourceData = useCallback(async (sourceId: string) => {
    const [liveList, movieList, seriesData] = await Promise.all([
      getChannelsForSource(sourceId),
      getMoviesForSource(sourceId),
      getSeriesForSource(sourceId),
    ]);
    return { liveList, movieList, seriesData };
  }, []);

  // Initial load from IndexedDB
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const savedSources = await getAllSources();
      if (cancelled) return;
      setSources(savedSources);

      if (savedSources.length > 0) {
        const lastSrc = loadLastSourceId();
        const chosen = savedSources.find((s) => s.id === lastSrc) || savedSources[0];
        setActiveSourceId(chosen.id);
        const { liveList, movieList, seriesData } = await loadSourceData(chosen.id);
        if (cancelled) return;
        setChannels(liveList);
        setMovies(movieList);
        setSeriesList(seriesData);

        const lastCh = loadLastChannelId();
        if (lastCh) {
          const foundLive = liveList.find((c) => c.id === lastCh);
          const foundMovie = !foundLive ? movieList.find((m) => m.id === lastCh) : undefined;
          if (foundLive) {
            setActiveItem(foundLive);
          } else if (foundMovie) {
            setActiveItem(foundMovie);
            setActiveVodQueue(movieList);
          }
        }
      }
      setLoadingChannels(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSourceData]);

  const activeSource = useMemo(
    () => sources.find((s) => s.id === activeSourceId) || null,
    [sources, activeSourceId]
  );

  const handleUpdateSettings = useCallback((patch: Partial<PlayerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSelectSource = useCallback(
    async (sourceId: string) => {
      setLoadingChannels(true);
      setActiveSourceId(sourceId);
      saveLastSourceId(sourceId);
      setSelectedCategory('All Groups');
      setSearchQuery('');
      const { liveList, movieList, seriesData } = await loadSourceData(sourceId);
      setChannels(liveList);
      setMovies(movieList);
      setSeriesList(seriesData);
      setLoadingChannels(false);
      setView(liveList.length > 0 ? 'live' : movieList.length > 0 ? 'movies' : 'series');
    },
    [loadSourceData]
  );

  const handleAddOrUpdateSource = useCallback(
    async (
      source: PlaylistSource,
      newChannels: Channel[],
      newMovies: Channel[],
      newSeries: SeriesItem[],
      selectAfter = true
    ) => {
      await saveSourceLibrary(source, newChannels, newMovies, newSeries);
      setSources((prev) => {
        const rest = prev.filter((s) => s.id !== source.id);
        return [source, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
      });
      if (selectAfter) {
        setActiveSourceId(source.id);
        saveLastSourceId(source.id);
        setChannels(newChannels);
        setMovies(newMovies);
        setSeriesList(newSeries);
        setSelectedCategory('All Groups');
        setSearchQuery('');
        setScope('all');
        if (newChannels.length > 0) {
          setActiveItem(newChannels[0]);
          setActiveVodQueue([]);
          setReturnView('live');
          saveLastChannelId(newChannels[0].id);
          setView('live');
        } else if (newMovies.length > 0) {
          setActiveItem(null);
          setActiveVodQueue([]);
          setView('movies');
        } else {
          setActiveItem(null);
          setActiveVodQueue([]);
          setView('series');
        }
      }
      const parts: string[] = [];
      if (newChannels.length > 0) parts.push(`${newChannels.length.toLocaleString()} live`);
      if (newMovies.length > 0) parts.push(`${newMovies.length.toLocaleString()} movies`);
      if (newSeries.length > 0) parts.push(`${newSeries.length.toLocaleString()} series`);
      showToast(`Loaded ${parts.join(' · ')} from ${source.name}`);
    },
    [showToast]
  );

  const handleRefreshSource = useCallback(
    async (source: PlaylistSource) => {
      if (source.type === 'm3u-url' && source.url) {
        const target =
          source.useCorsProxy && settings.corsProxyUrl.trim()
            ? applyCorsProxy(source.url, settings.corsProxyUrl.trim())
            : source.url;
        const res = await fetch(target);
        if (!res.ok) throw new Error(`Refresh failed (HTTP ${res.status}).`);
        const text = await res.text();
        const parsed = parseM3uPlaylist(text, source.id);
        if (
          parsed.channels.length === 0 &&
          parsed.movies.length === 0 &&
          parsed.series.length === 0
        ) {
          throw new Error('Refreshed playlist contained no valid streams.');
        }
        const updated: PlaylistSource = {
          ...source,
          channelCount: parsed.channels.length,
          movieCount: parsed.movies.length,
          seriesCount: parsed.series.length,
          groupCount: parsed.groups.length,
          updatedAt: Date.now(),
        };
        await handleAddOrUpdateSource(
          updated,
          parsed.channels,
          parsed.movies,
          parsed.series,
          source.id === activeSourceId
        );
      } else if (source.type === 'xtream' && source.xtream) {
        const result = await fetchXtreamPlaylist({
          serverUrl: source.xtream.serverUrl,
          username: source.xtream.username,
          password: source.xtream.password,
          outputFormat: source.xtream.outputFormat,
          sourceId: source.id,
          corsProxyUrl: source.useCorsProxy ? settings.corsProxyUrl : undefined,
        });
        const groupSet = new Set(result.channels.map((c) => c.group));
        const updated: PlaylistSource = {
          ...source,
          channelCount: result.channels.length,
          movieCount: result.movies.length,
          seriesCount: result.series.length,
          groupCount: groupSet.size,
          updatedAt: Date.now(),
          xtream: { ...source.xtream, account: result.account },
        };
        await handleAddOrUpdateSource(
          updated,
          result.channels,
          result.movies,
          result.series,
          source.id === activeSourceId
        );
      }
    },
    [activeSourceId, handleAddOrUpdateSource, settings.corsProxyUrl]
  );

  const handleUpdateSource = useCallback(
    async (updated: PlaylistSource, reloadAfter = false) => {
      if (reloadAfter && (updated.type === 'm3u-url' || updated.type === 'xtream')) {
        await handleRefreshSource(updated);
        return;
      }
      await saveSourceMetadata(updated);
      setSources((prev) =>
        prev
          .map((s) => (s.id === updated.id ? updated : s))
          .sort((a, b) => b.updatedAt - a.updatedAt)
      );
      showToast(`Saved ${updated.name}`);
    },
    [handleRefreshSource, showToast]
  );

  const handleDeleteSource = useCallback(
    async (sourceId: string) => {
      await deleteSourceDb(sourceId);
      const remaining = sources.filter((s) => s.id !== sourceId);
      setSources(remaining);
      if (activeSourceId === sourceId) {
        if (remaining.length > 0) {
          await handleSelectSource(remaining[0].id);
        } else {
          setActiveSourceId(null);
          saveLastSourceId(null);
          setChannels([]);
          setMovies([]);
          setSeriesList([]);
          setActiveItem(null);
          setActiveVodQueue([]);
          saveLastChannelId(null);
        }
      }
      showToast('Playlist removed');
    },
    [sources, activeSourceId, handleSelectSource, showToast]
  );

  const handleLoadTestStreams = useCallback(async () => {
    const id = 'public_hls_benchmark';
    const { channels: testLive, movies: testMovies } = buildPublicTestStreams(id);
    const source: PlaylistSource = {
      id,
      name: 'Public HLS Test Streams',
      type: 'test-streams',
      channelCount: testLive.length,
      movieCount: testMovies.length,
      seriesCount: 0,
      groupCount: 1,
      updatedAt: Date.now(),
    };
    await handleAddOrUpdateSource(source, testLive, testMovies, [], true);
  }, [handleAddOrUpdateSource]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const handleToggleFavorite = useCallback((itemId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(itemId)
        ? prev.filter((id) => id !== itemId)
        : [itemId, ...prev];
      saveFavorites(next);
      return next;
    });
  }, []);

  const handleSelectLiveChannel = useCallback((channel: Channel) => {
    setActiveItem(channel);
    setActiveVodQueue([]);
    setReturnView('live');
    saveLastChannelId(channel.id);
    setRecents((prev) => {
      const next = [channel.id, ...prev.filter((id) => id !== channel.id)].slice(0, 40);
      saveRecents(next);
      return next;
    });
  }, []);

  const handlePlayVod = useCallback((item: Channel, pool: Channel[], fromView: AppView) => {
    setActiveItem(item);
    setActiveVodQueue(pool);
    setReturnView(fromView);
    setSidebarOpen(false);
    saveLastChannelId(item.id);
    setView('live');
  }, []);

  const hiddenKeywordList = useMemo(
    () => parseHiddenKeywords(settings.hiddenKeywords),
    [settings.hiddenKeywords]
  );

  const hiddenGroupSet = useMemo(
    () => new Set(settings.hiddenGroups),
    [settings.hiddenGroups]
  );

  const favoriteGroupSet = useMemo(
    () => new Set(settings.favoriteGroups),
    [settings.favoriteGroups]
  );

  const handleToggleFavoriteGroup = useCallback(
    (group: string) => {
      setSettings((prev) => {
        const exists = prev.favoriteGroups.includes(group);
        const nextFavGroups = exists
          ? prev.favoriteGroups.filter((g) => g !== group)
          : [group, ...prev.favoriteGroups];
        const next = { ...prev, favoriteGroups: nextFavGroups };
        saveSettings(next);
        return next;
      });
    },
    []
  );

  const handleToggleHiddenGroup = useCallback(
    (group: string) => {
      setSettings((prev) => {
        const exists = prev.hiddenGroups.includes(group);
        const nextHiddenGroups = exists
          ? prev.hiddenGroups.filter((g) => g !== group)
          : [...prev.hiddenGroups, group];
        const next = { ...prev, hiddenGroups: nextHiddenGroups };
        saveSettings(next);
        return next;
      });
    },
    []
  );

  const allGroupSummaries = useMemo<GroupSummary[]>(() => {
    const out: GroupSummary[] = [];
    const tally = (items: Array<{ group: string; name: string }>, kind: 'live' | 'movie' | 'series') => {
      const counts = new Map<string, number>();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (kind === 'live' && settings.hideAdultContent && isAdultEntry(item.name, item.group)) {
          continue;
        }
        counts.set(item.group, (counts.get(item.group) || 0) + 1);
      }
      counts.forEach((count, name) => {
        out.push({ name, kind, count });
      });
    };
    tally(channels, 'live');
    tally(movies, 'movie');
    tally(seriesList, 'series');
    return out;
  }, [channels, movies, seriesList, settings.hideAdultContent]);

  const visibleLiveChannels = useMemo(() => {
    return channels.filter((c) => {
      if (settings.hideAdultContent && isAdultEntry(c.name, c.group)) return false;
      if (hiddenGroupSet.has(c.group)) return false;
      if (matchesHiddenKeyword(hiddenKeywordList, c.name, c.group)) return false;
      return true;
    });
  }, [channels, settings.hideAdultContent, hiddenGroupSet, hiddenKeywordList]);

  const visibleMovies = useMemo(() => {
    return movies.filter((m) => {
      if (hiddenGroupSet.has(m.group)) return false;
      if (matchesHiddenKeyword(hiddenKeywordList, m.name, m.group)) return false;
      return true;
    });
  }, [movies, hiddenGroupSet, hiddenKeywordList]);

  const visibleSeries = useMemo(() => {
    return seriesList.filter((s) => {
      if (hiddenGroupSet.has(s.group)) return false;
      if (matchesHiddenKeyword(hiddenKeywordList, s.name, s.group)) return false;
      return true;
    });
  }, [seriesList, hiddenGroupSet, hiddenKeywordList]);

  // If hiding adult/groups/keywords hides the currently playing live channel, stop it immediately
  useEffect(() => {
    if (
      activeItem &&
      activeItem.kind !== 'movie' &&
      activeItem.kind !== 'series' &&
      ((settings.hideAdultContent && isAdultEntry(activeItem.name, activeItem.group)) ||
        hiddenGroupSet.has(activeItem.group) ||
        matchesHiddenKeyword(hiddenKeywordList, activeItem.name, activeItem.group))
    ) {
      setActiveItem(null);
      saveLastChannelId(null);
    }
  }, [settings.hideAdultContent, hiddenGroupSet, hiddenKeywordList, activeItem]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < visibleLiveChannels.length; i++) set.add(visibleLiveChannels[i].group);
    const sorted = Array.from(set).sort((a, b) => {
      const aFav = favoriteGroupSet.has(a) ? 0 : 1;
      const bFav = favoriteGroupSet.has(b) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      return a.localeCompare(b);
    });
    return ['All Groups', ...sorted];
  }, [visibleLiveChannels, favoriteGroupSet]);

  // Reset selectedCategory if it was hidden by the adult filter
  useEffect(() => {
    if (selectedCategory !== 'All Groups' && !categories.includes(selectedCategory)) {
      setSelectedCategory('All Groups');
    }
  }, [categories, selectedCategory]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list: Channel[] = visibleLiveChannels;

    if (scope === 'favorites') {
      list = visibleLiveChannels.filter((c) => favoriteSet.has(c.id));
    } else if (scope === 'recent') {
      const byId = new Map<string, Channel>();
      for (let i = 0; i < visibleLiveChannels.length; i++) {
        byId.set(visibleLiveChannels[i].id, visibleLiveChannels[i]);
      }
      list = recents.map((id) => byId.get(id)).filter((c): c is Channel => Boolean(c));
    } else if (selectedCategory !== 'All Groups') {
      list = visibleLiveChannels.filter((c) => c.group === selectedCategory);
    }

    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        String(c.num).includes(q)
    );
  }, [visibleLiveChannels, scope, selectedCategory, searchQuery, favoriteSet, recents]);

  const stepItem = useCallback(
    (delta: 1 | -1) => {
      const isVodPlaying = activeItem?.kind === 'movie' || activeItem?.kind === 'series';
      const pool = isVodPlaying && activeVodQueue.length > 0
        ? activeVodQueue
        : filteredChannels.length > 0
          ? filteredChannels
          : visibleLiveChannels;
      if (pool.length === 0) return;
      const idx = pool.findIndex((c) => c.id === activeItem?.id);
      const nextIdx = idx === -1 ? 0 : (idx + delta + pool.length) % pool.length;
      const nextItem = pool[nextIdx];
      if (isVodPlaying) {
        setActiveItem(nextItem);
        saveLastChannelId(nextItem.id);
      } else {
        handleSelectLiveChannel(nextItem);
      }
    },
    [activeItem, activeVodQueue, filteredChannels, visibleLiveChannels, handleSelectLiveChannel]
  );

  // Global keyboard shortcuts (disabled while typing inside form inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepItem(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepItem(-1);
      } else if (e.key === 'm' || e.key === 'M') {
        handleUpdateSettings({ muted: !settings.muted });
      } else if (e.key === 'f' || e.key === 'F') {
        setTheaterMode((v) => !v);
      } else if (e.key === 's' || e.key === 'S') {
        setSidebarOpen((v) => !v);
      } else if (e.key === '/') {
        e.preventDefault();
        setView('live');
        setSidebarOpen(true);
        window.setTimeout(() => {
          document.getElementById('channel-search-input')?.focus();
        }, 50);
      } else if (e.key === 'Escape' && theaterMode) {
        setTheaterMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepItem, handleUpdateSettings, settings.muted, theaterMode]);

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'live', label: 'Live' },
    { id: 'movies', label: 'Movies' },
    { id: 'series', label: 'Series' },
    { id: 'sources', label: 'Sources' },
    { id: 'tuning', label: 'Tuning' },
  ];

  const isVodActive = activeItem?.kind === 'movie' || activeItem?.kind === 'series';

  const handleBackAction = useCallback(() => {
    if (theaterMode) {
      setTheaterMode(false);
      setSidebarOpen(!isVodActive);
    } else if (isVodActive) {
      setActiveItem(null);
      saveLastChannelId(null);
      setSidebarOpen(true);
      setView(returnView === 'movies' || returnView === 'series' ? returnView : 'live');
    } else {
      setActiveItem(null);
      saveLastChannelId(null);
    }
  }, [theaterMode, isVodActive, returnView]);

  const handleRemoteCommand = useCallback(
    (cmd: RemoteCommand, episodeCache: Map<string, Channel[]>) => {
      switch (cmd.type) {
        case 'playback:toggle':
          videoControlRef.current?.togglePlayPause();
          break;
        case 'playback:play':
          videoControlRef.current?.play();
          break;
        case 'playback:pause':
          videoControlRef.current?.pause();
          break;
        case 'playback:seek':
          videoControlRef.current?.seekTo(cmd.seconds);
          break;
        case 'playback:skip':
          videoControlRef.current?.skipBy(cmd.deltaSeconds);
          break;
        case 'volume:set': {
          const nextVol = Math.max(0, Math.min(1, cmd.volume));
          handleUpdateSettings({ volume: nextVol, muted: nextVol === 0 });
          break;
        }
        case 'volume:mute':
          handleUpdateSettings({
            muted: typeof cmd.muted === 'boolean' ? cmd.muted : !settings.muted,
          });
          break;
        case 'channel:prev':
          stepItem(-1);
          break;
        case 'channel:next':
          stepItem(1);
          break;
        case 'ui:theater':
          setTheaterMode((prev) => (typeof cmd.enabled === 'boolean' ? cmd.enabled : !prev));
          break;
        case 'ui:back':
          handleBackAction();
          break;
        case 'favorite:toggle':
          if (cmd.target === 'group') {
            handleToggleFavoriteGroup(cmd.id);
          } else {
            handleToggleFavorite(cmd.id);
          }
          break;
        case 'group:visibility':
          if (typeof cmd.hidden === 'boolean') {
            setSettings((prev) => {
              const has = prev.hiddenGroups.includes(cmd.group);
              if (cmd.hidden && has) return prev;
              if (!cmd.hidden && !has) return prev;
              const nextHidden = cmd.hidden
                ? [...prev.hiddenGroups, cmd.group]
                : prev.hiddenGroups.filter((g) => g !== cmd.group);
              const next = { ...prev, hiddenGroups: nextHidden };
              saveSettings(next);
              return next;
            });
          } else {
            handleToggleHiddenGroup(cmd.group);
          }
          break;
        case 'item:play': {
          if (cmd.kind === 'live') {
            const target = visibleLiveChannels.find((c) => c.id === cmd.itemId);
            if (target) {
              if (cmd.scope) setScope(cmd.scope);
              if (cmd.group) setSelectedCategory(cmd.group);
              handleSelectLiveChannel(target);
              setView('live');
            }
          } else if (cmd.kind === 'movie') {
            const pool =
              cmd.group && cmd.group !== 'All Groups'
                ? visibleMovies.filter((m) => m.group === cmd.group)
                : visibleMovies;
            const target =
              pool.find((m) => m.id === cmd.itemId) ||
              visibleMovies.find((m) => m.id === cmd.itemId);
            if (target) {
              if (cmd.startTimeSec && cmd.startTimeSec > 2) {
                pendingSeekRef.current = { itemId: target.id, seconds: cmd.startTimeSec };
              }
              handlePlayVod(target, pool.length > 0 ? pool : visibleMovies, 'movies');
            }
          }
          break;
        }
        case 'episode:play': {
          const sr = visibleSeries.find((s) => s.id === cmd.seriesId);
          const eps = episodeCache.get(cmd.seriesId) || sr?.episodes || [];
          const ep = eps.find((e) => e.id === cmd.episodeId);
          if (ep) {
            if (cmd.startTimeSec && cmd.startTimeSec > 2) {
              pendingSeekRef.current = { itemId: ep.id, seconds: cmd.startTimeSec };
            }
            handlePlayVod(ep, eps, 'series');
          }
          break;
        }
      }
    },
    [
      handleUpdateSettings,
      settings.muted,
      stepItem,
      handleBackAction,
      handleToggleFavoriteGroup,
      handleToggleFavorite,
      handleToggleHiddenGroup,
      visibleLiveChannels,
      visibleMovies,
      visibleSeries,
      handleSelectLiveChannel,
      handlePlayVod,
    ]
  );

  const remote = useRemoteHost({
    enabled: true,
    activeView: view,
    activeItem,
    activeSource,
    settings,
    theaterMode,
    playbackStats,
    selectedCategory,
    visibleLiveChannels,
    visibleMovies,
    visibleSeries,
    allGroupSummaries,
    favoriteSet,
    favoriteGroupSet,
    hiddenGroupSet,
    recents,
    onExecuteCommand: handleRemoteCommand,
    onStopHostPlayback: () => {
      setActiveItem(null);
    },
    onNotify: showToast,
  });

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-[#090a0c] text-[#f4f5f7]">
      {/* 3-Zone Top Bar Contract (hidden in Theater Mode) */}
      {!theaterMode && (
        <header className="h-14 shrink-0 px-3 sm:px-6 bg-[#0d0f13] border-b border-[#20242d] flex items-center justify-between gap-4 sm:gap-6">
          {/* Zone 1: Single-line display wordmark */}
          <button
            type="button"
            onClick={() => setView('live')}
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            TeslaTV
          </button>

          {/* Zone 2: Clean single-line text nav tabs */}
          <nav
            className="flex items-center gap-4 sm:gap-6 h-full overflow-x-auto no-scrollbar"
            aria-label="Primary"
          >
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'live' && !isVodActive) {
                      setSidebarOpen(true);
                    }
                    setView(item.id);
                  }}
                  className={`h-full relative px-1 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-100 ${
                    active ? 'text-white' : 'text-[#9ca3af] hover:text-white'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#e31937]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Remote & primary Add Playlist action */}
          <div className="shrink-0 flex items-center gap-2">
            <button
              type="button"
              onClick={() => remote.setSheetOpen(true)}
              aria-label="Open mobile remote pairing"
              title="Phone Remote"
              className="h-9 px-2.5 sm:px-3 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-[#e5e7eb] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-100 relative"
            >
              <Smartphone className="h-4 w-4" />
              <span className="hidden md:inline">Remote</span>
              {remote.connectedClients.length > 0 && (
                <span className="h-2 w-2 rounded-full bg-[#10b981] shrink-0" />
              )}
              {remote.pendingRequests.length > 0 && remote.connectedClients.length === 0 && (
                <span className="h-2 w-2 rounded-full bg-[#f59e0b] shrink-0" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('sources')}
              className="h-9 px-3 sm:px-4 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-100"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Add Playlist</span>
              <span className="sm:hidden">Add</span>
            </button>
          </div>
        </header>
      )}

      {/* Main Workspace */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
        {view === 'live' && (
          <>
            <VideoStage
              channel={activeItem}
              hasAnySources={sources.length > 0}
              settings={settings}
              isFavorite={activeItem ? favoriteSet.has(activeItem.id) : false}
              sidebarOpen={sidebarOpen && !theaterMode}
              theaterMode={theaterMode}
              onPrevChannel={() => stepItem(-1)}
              onNextChannel={() => stepItem(1)}
              onToggleFavorite={() => {
                if (activeItem) handleToggleFavorite(activeItem.id);
              }}
              onToggleSidebar={() => {
                if (theaterMode) {
                  setTheaterMode(false);
                  setSidebarOpen(true);
                } else {
                  setSidebarOpen((v) => !v);
                }
              }}
              onToggleTheater={() => setTheaterMode((v) => !v)}
              onBackToMain={handleBackAction}
              onOpenSources={() => setView('sources')}
              onLoadTestStreams={() => void handleLoadTestStreams()}
              onUpdateSettings={handleUpdateSettings}
              controlRef={videoControlRef}
              pendingSeekRef={pendingSeekRef}
              onStatsChange={setPlaybackStats}
            />
            {sidebarOpen && !theaterMode && (
              <ChannelSidebar
                sources={sources}
                activeSourceId={activeSourceId}
                channels={visibleLiveChannels}
                filteredChannels={filteredChannels}
                categories={categories}
                selectedCategory={selectedCategory}
                scope={scope}
                searchQuery={searchQuery}
                activeChannelId={activeItem?.id || null}
                favoriteSet={favoriteSet}
                favoriteGroupSet={favoriteGroupSet}
                disableLogos={settings.disableLogos}
                loadingChannels={loadingChannels}
                onSelectSource={(id) => void handleSelectSource(id)}
                onChangeScope={setScope}
                onSelectCategory={setSelectedCategory}
                onSearchChange={setSearchQuery}
                onSelectChannel={handleSelectLiveChannel}
                onToggleFavorite={handleToggleFavorite}
                onToggleFavoriteGroup={handleToggleFavoriteGroup}
                onOpenSources={() => setView('sources')}
                onOpenGroupManager={() => {
                  setView('tuning');
                  window.setTimeout(() => {
                    document.getElementById('group-manager')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 80);
                }}
              />
            )}
          </>
        )}

        {view === 'movies' && (
          <MoviesCatalogView
            movies={visibleMovies}
            activeSource={activeSource}
            favoriteSet={favoriteSet}
            disableLogos={settings.disableLogos}
            onPlayMovie={(movie, pool) => handlePlayVod(movie, pool, 'movies')}
            onToggleFavorite={handleToggleFavorite}
            onOpenSources={() => setView('sources')}
          />
        )}

        {view === 'series' && (
          <SeriesCatalogView
            seriesList={visibleSeries}
            activeSource={activeSource}
            corsProxyUrl={settings.corsProxyUrl}
            disableLogos={settings.disableLogos}
            onPlayEpisode={(ep, pool) => handlePlayVod(ep, pool, 'series')}
            onOpenSources={() => setView('sources')}
          />
        )}

        {view === 'sources' && (
          <SourcesView
            sources={sources}
            activeSourceId={activeSourceId}
            settings={settings}
            onAddOrUpdateSource={handleAddOrUpdateSource}
            onUpdateSource={handleUpdateSource}
            onSelectSource={(id) => void handleSelectSource(id)}
            onRefreshSource={handleRefreshSource}
            onDeleteSource={handleDeleteSource}
            onLoadTestStreams={handleLoadTestStreams}
          />
        )}

        {view === 'tuning' && (
          <TuningView
            settings={settings}
            groups={allGroupSummaries}
            onUpdateSettings={handleUpdateSettings}
            onToggleFavoriteGroup={handleToggleFavoriteGroup}
            onToggleHiddenGroup={handleToggleHiddenGroup}
          />
        )}

        {/* Non-blocking approval prompt when pairing sheet is closed */}
        {!remote.sheetOpen && remote.pendingRequests.length > 0 && (
          <RemoteApprovalBanner
            request={remote.pendingRequests[0]}
            onApprove={remote.approveRequest}
            onDeny={remote.denyRequest}
          />
        )}

        {/* Host QR / Security Code Pairing Sheet */}
        <RemotePairingSheet
          open={remote.sheetOpen}
          code={remote.code}
          expiresAt={remote.expiresAt}
          requireApproval={settings.remoteRequireApproval}
          allowWatchOnPhone={settings.remoteAllowWatchOnPhone}
          relayUrl={remote.relayUrl}
          phase={remote.phase}
          transport={remote.transport}
          statusNote={remote.statusNote}
          pendingRequests={remote.pendingRequests}
          connectedClients={remote.connectedClients}
          onClose={() => remote.setSheetOpen(false)}
          onRotateCode={remote.rotateCode}
          onToggleApproval={(next) => handleUpdateSettings({ remoteRequireApproval: next })}
          onToggleAllowWatchOnPhone={(next) =>
            handleUpdateSettings({ remoteAllowWatchOnPhone: next })
          }
          onApproveRequest={remote.approveRequest}
          onDenyRequest={remote.denyRequest}
          onDisconnectAll={remote.disconnectAll}
          onDisconnectClient={remote.disconnectClient}
        />

        {/* Lightweight flat notification toast */}
        {toast && (
          <div className="pointer-events-none fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-[#1c2028] border border-[#343a47] text-sm font-medium text-white whitespace-nowrap">
            {toast}
          </div>
        )}
      </main>
    </div>
  );
}
