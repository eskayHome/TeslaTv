import { useState, useEffect, useMemo, useCallback } from 'react';
import { Plus } from 'lucide-react';
import {
  AppView,
  Channel,
  PlayerSettings,
  PlaylistSource,
} from './types/iptv';
import {
  getAllSources,
  getChannelsForSource,
  saveSourceWithChannels,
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
} from './lib/settings';
import { buildPublicTestStreams, parseM3uPlaylist } from './lib/m3uParser';
import { fetchXtreamPlaylist } from './lib/xtreamClient';
import { VideoStage } from './components/VideoStage';
import { ChannelSidebar, SidebarScope } from './components/ChannelSidebar';
import { SourcesView } from './components/SourcesView';
import { TuningView } from './components/TuningView';

export default function App() {
  const [view, setView] = useState<AppView>('live');
  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings());
  const [sources, setSources] = useState<PlaylistSource[]>([]);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);

  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [recents, setRecents] = useState<string[]>(() => loadRecents());

  const [scope, setScope] = useState<SidebarScope>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('All Groups');
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);

  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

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
        const list = await getChannelsForSource(chosen.id);
        if (cancelled) return;
        setChannels(list);
        const lastCh = loadLastChannelId();
        if (lastCh && list.some((c) => c.id === lastCh)) {
          setActiveChannelId(lastCh);
        }
      }
      setLoadingChannels(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<PlayerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSelectSource = useCallback(async (sourceId: string) => {
    setLoadingChannels(true);
    setActiveSourceId(sourceId);
    saveLastSourceId(sourceId);
    setSelectedCategory('All Groups');
    setSearchQuery('');
    const list = await getChannelsForSource(sourceId);
    setChannels(list);
    setLoadingChannels(false);
    setView('live');
  }, []);

  const handleAddOrUpdateSource = useCallback(
    async (source: PlaylistSource, newChannels: Channel[], selectAfter = true) => {
      await saveSourceWithChannels(source, newChannels);
      setSources((prev) => {
        const rest = prev.filter((s) => s.id !== source.id);
        return [source, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
      });
      if (selectAfter) {
        setActiveSourceId(source.id);
        saveLastSourceId(source.id);
        setChannels(newChannels);
        setSelectedCategory('All Groups');
        setSearchQuery('');
        setScope('all');
        setActiveChannelId(newChannels[0]?.id || null);
        if (newChannels[0]?.id) {
          saveLastChannelId(newChannels[0].id);
        }
        setView('live');
      }
      showToast(`Loaded ${newChannels.length.toLocaleString()} channels from ${source.name}`);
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
        if (!res.ok) {
          throw new Error(`Refresh failed (HTTP ${res.status}).`);
        }
        const text = await res.text();
        const parsed = parseM3uPlaylist(text, source.id);
        if (parsed.channels.length === 0) {
          throw new Error('Refreshed playlist contained no valid streams.');
        }
        const updated: PlaylistSource = {
          ...source,
          channelCount: parsed.channels.length,
          groupCount: parsed.groups.length,
          updatedAt: Date.now(),
        };
        await handleAddOrUpdateSource(updated, parsed.channels, source.id === activeSourceId);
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
          groupCount: groupSet.size,
          updatedAt: Date.now(),
          xtream: { ...source.xtream, account: result.account },
        };
        await handleAddOrUpdateSource(updated, result.channels, source.id === activeSourceId);
      }
    },
    [activeSourceId, handleAddOrUpdateSource, settings.corsProxyUrl]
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
          setActiveChannelId(null);
          saveLastChannelId(null);
        }
      }
      showToast('Playlist removed');
    },
    [sources, activeSourceId, handleSelectSource, showToast]
  );

  const handleLoadTestStreams = useCallback(async () => {
    const id = 'public_hls_benchmark';
    const testChannels = buildPublicTestStreams(id);
    const source: PlaylistSource = {
      id,
      name: 'Public HLS Test Streams',
      type: 'test-streams',
      channelCount: testChannels.length,
      groupCount: 2,
      updatedAt: Date.now(),
    };
    await handleAddOrUpdateSource(source, testChannels, true);
  }, [handleAddOrUpdateSource]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const handleToggleFavorite = useCallback((channelId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(channelId)
        ? prev.filter((id) => id !== channelId)
        : [channelId, ...prev];
      saveFavorites(next);
      return next;
    });
  }, []);

  const handleSelectChannel = useCallback((channel: Channel) => {
    setActiveChannelId(channel.id);
    saveLastChannelId(channel.id);
    setRecents((prev) => {
      const next = [channel.id, ...prev.filter((id) => id !== channel.id)].slice(0, 40);
      saveRecents(next);
      return next;
    });
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < channels.length; i++) {
      set.add(channels[i].group);
    }
    return ['All Groups', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [channels]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list: Channel[] = channels;

    if (scope === 'favorites') {
      list = channels.filter((c) => favoriteSet.has(c.id));
    } else if (scope === 'recent') {
      const byId = new Map<string, Channel>();
      for (let i = 0; i < channels.length; i++) byId.set(channels[i].id, channels[i]);
      list = recents.map((id) => byId.get(id)).filter((c): c is Channel => Boolean(c));
    } else if (selectedCategory !== 'All Groups') {
      list = channels.filter((c) => c.group === selectedCategory);
    }

    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        String(c.num).includes(q)
    );
  }, [channels, scope, selectedCategory, searchQuery, favoriteSet, recents]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || null,
    [channels, activeChannelId]
  );

  const stepChannel = useCallback(
    (delta: 1 | -1) => {
      const pool = filteredChannels.length > 0 ? filteredChannels : channels;
      if (pool.length === 0) return;
      const idx = pool.findIndex((c) => c.id === activeChannelId);
      const nextIdx =
        idx === -1
          ? 0
          : (idx + delta + pool.length) % pool.length;
      handleSelectChannel(pool[nextIdx]);
    },
    [filteredChannels, channels, activeChannelId, handleSelectChannel]
  );

  // Global keyboard shortcuts (disabled while typing inside form inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepChannel(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepChannel(-1);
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
  }, [stepChannel, handleUpdateSettings, settings.muted, theaterMode]);

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'live', label: 'Live' },
    { id: 'sources', label: 'Sources' },
    { id: 'tuning', label: 'Tuning' },
  ];

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-[#090a0c] text-[#f4f5f7]">
      {/* 3-Zone Top Bar Contract (hidden in Theater Mode) */}
      {!theaterMode && (
        <header className="h-14 shrink-0 px-4 sm:px-6 bg-[#0d0f13] border-b border-[#20242d] flex items-center justify-between gap-6">
          {/* Zone 1: Single-line display wordmark */}
          <button
            type="button"
            onClick={() => setView('live')}
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            TeslaTV
          </button>

          {/* Zone 2: Clean single-line text nav tabs */}
          <nav className="flex items-center gap-5 sm:gap-7 h-full" aria-label="Primary">
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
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

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setView('sources')}
              className="h-9 px-3.5 sm:px-4 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-100"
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
              channel={activeChannel}
              hasAnySources={sources.length > 0}
              settings={settings}
              isFavorite={activeChannel ? favoriteSet.has(activeChannel.id) : false}
              sidebarOpen={sidebarOpen && !theaterMode}
              theaterMode={theaterMode}
              onPrevChannel={() => stepChannel(-1)}
              onNextChannel={() => stepChannel(1)}
              onToggleFavorite={() => {
                if (activeChannel) handleToggleFavorite(activeChannel.id);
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
              onOpenSources={() => setView('sources')}
              onLoadTestStreams={() => void handleLoadTestStreams()}
              onUpdateSettings={handleUpdateSettings}
            />
            {sidebarOpen && !theaterMode && (
              <ChannelSidebar
                sources={sources}
                activeSourceId={activeSourceId}
                channels={channels}
                filteredChannels={filteredChannels}
                categories={categories}
                selectedCategory={selectedCategory}
                scope={scope}
                searchQuery={searchQuery}
                activeChannelId={activeChannelId}
                favoriteSet={favoriteSet}
                disableLogos={settings.disableLogos}
                loadingChannels={loadingChannels}
                onSelectSource={(id) => void handleSelectSource(id)}
                onChangeScope={setScope}
                onSelectCategory={setSelectedCategory}
                onSearchChange={setSearchQuery}
                onSelectChannel={handleSelectChannel}
                onToggleFavorite={handleToggleFavorite}
                onOpenSources={() => setView('sources')}
              />
            )}
          </>
        )}

        {view === 'sources' && (
          <SourcesView
            sources={sources}
            activeSourceId={activeSourceId}
            settings={settings}
            onAddOrUpdateSource={handleAddOrUpdateSource}
            onSelectSource={(id) => void handleSelectSource(id)}
            onRefreshSource={handleRefreshSource}
            onDeleteSource={handleDeleteSource}
            onLoadTestStreams={handleLoadTestStreams}
          />
        )}

        {view === 'tuning' && (
          <TuningView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}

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
