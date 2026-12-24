import { useState, useMemo } from 'react';
import { RotateCcw, Copy, Check, Star, Eye, EyeOff, Search, X } from 'lucide-react';
import {
  BufferProfile,
  DecoderMode,
  GroupSummary,
  MediaKind,
  PlayerSettings,
  ResolutionCap,
} from '../types/iptv';
import { BUFFER_PROFILES, DEFAULT_SETTINGS, parseHiddenKeywords } from '../lib/settings';
import { WORKER_RELAY_SNIPPET } from '../lib/remoteTransport';

interface TuningViewProps {
  settings: PlayerSettings;
  groups: GroupSummary[];
  onUpdateSettings: (patch: Partial<PlayerSettings>) => void;
  onToggleFavoriteGroup: (group: string) => void;
  onToggleHiddenGroup: (group: string) => void;
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      className="w-full py-4 px-4 sm:px-5 flex items-center justify-between gap-4 text-left hover:bg-[#15181f] transition-colors duration-100 cursor-pointer"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-[#f4f5f7]">{title}</div>
        <div className="text-xs text-[#8e95a3] mt-0.5 leading-relaxed">{description}</div>
      </div>
      <span
        className={`h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors duration-150 flex items-center ${
          checked ? 'bg-[#e31937]' : 'bg-[#2a2f3a]'
        }`}
      >
        <span
          className={`h-6 w-6 rounded-full bg-white transition-transform duration-150 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}

export function TuningView({
  settings,
  groups,
  onUpdateSettings,
  onToggleFavoriteGroup,
  onToggleHiddenGroup,
}: TuningViewProps) {
  const [copiedWorker, setCopiedWorker] = useState(false);
  const [groupScope, setGroupScope] = useState<'all' | MediaKind>('all');
  const [groupSearch, setGroupSearch] = useState('');
  const [groupLimit, setGroupLimit] = useState(100);

  const handleCopyWorker = () => {
    navigator.clipboard?.writeText(WORKER_RELAY_SNIPPET).then(() => {
      setCopiedWorker(true);
      window.setTimeout(() => setCopiedWorker(false), 2000);
    }).catch(() => {});
  };

  const keywordList = useMemo(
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

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    const list = groups.filter((g) => {
      if (groupScope !== 'all' && g.kind !== groupScope) return false;
      if (q && !g.name.toLowerCase().includes(q)) return false;
      return true;
    });
    // Sort: favorite groups first, then alphabetical
    return [...list].sort((a, b) => {
      const aFav = favoriteGroupSet.has(a.name) ? 0 : 1;
      const bFav = favoriteGroupSet.has(b.name) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      const cmp = a.name.localeCompare(b.name);
      return cmp !== 0 ? cmp : a.kind.localeCompare(b.kind);
    });
  }, [groups, groupScope, groupSearch, favoriteGroupSet]);

  const keywordHiddenCount = useMemo(() => {
    if (keywordList.length === 0) return 0;
    return groups.filter((g) => {
      const lower = g.name.toLowerCase();
      return keywordList.some((kw) => lower.includes(kw));
    }).length;
  }, [groups, keywordList]);

  const handleHideFiltered = () => {
    const merged = new Set(settings.hiddenGroups);
    for (const g of filteredGroups) merged.add(g.name);
    onUpdateSettings({ hiddenGroups: Array.from(merged) });
  };

  const handleShowAllHidden = () => {
    onUpdateSettings({ hiddenGroups: [] });
  };

  const profiles: BufferProfile[] = ['intel-smooth', 'fast-zap', 'stability-max'];
  const caps: Array<{ id: ResolutionCap; label: string; hint: string }> = [
    { id: 'auto', label: 'Auto', hint: 'Match screen' },
    { id: '480', label: '480p max', hint: 'Lowest CPU' },
    { id: '720', label: '720p max', hint: 'MCU2 sweet spot' },
    { id: '1080', label: '1080p max', hint: 'Full HD' },
  ];

  const decoders: Array<{ id: DecoderMode; label: string; hint: string }> = [
    { id: 'hlsjs', label: 'HLS.js Worker', hint: 'Recommended for Tesla Chromium' },
    { id: 'native', label: 'Native Video', hint: 'Direct browser playback' },
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-[#090a0c]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-[#20242d]">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Performance Tuning</h1>
            <p className="text-sm text-[#9ca3af] mt-1">
              Calibrated for smooth decoding and minimal buffering on Tesla Intel Atom (MCU2) Chromium.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateSettings(DEFAULT_SETTINGS)}
            className="h-11 px-4 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-sm font-medium text-[#d1d5db] inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Defaults
          </button>
        </div>

        {/* Buffer Profiles */}
        <section>
          <h2 className="text-sm font-semibold text-white mb-3">Buffer Profile</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {profiles.map((id) => {
              const p = BUFFER_PROFILES[id];
              const active = settings.bufferProfile === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onUpdateSettings({ bufferProfile: id })}
                  className={`p-4 rounded-xl border text-left transition-colors duration-100 cursor-pointer flex flex-col justify-between ${
                    active
                      ? 'bg-[#e31937]/12 border-[#e31937]'
                      : 'bg-[#111317] border-[#20242d] hover:border-[#343a47]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">{p.label}</span>
                      {active && (
                        <span className="text-[11px] font-medium text-[#e31937]">Active</span>
                      )}
                    </div>
                    <p className="text-xs text-[#9ca3af] mt-1.5 leading-relaxed">{p.summary}</p>
                  </div>
                  <div className="mt-4 pt-3 border-t border-[#222630] font-mono text-[11px] tabular-nums text-[#c7ccd4]">
                    {p.targetBufferSec}s target · {p.maxBufferSec}s max · {p.fragRetries} retries
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Resolution Cap & Decoder */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div>
            <h2 className="text-sm font-semibold text-white mb-3">Resolution Cap</h2>
            <div className="grid grid-cols-2 gap-2">
              {caps.map((cap) => {
                const active = settings.resolutionCap === cap.id;
                return (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => onUpdateSettings({ resolutionCap: cap.id })}
                    className={`h-14 px-3.5 rounded-lg border text-left cursor-pointer transition-colors duration-100 ${
                      active
                        ? 'bg-[#e31937]/12 border-[#e31937]'
                        : 'bg-[#111317] border-[#20242d] hover:border-[#343a47]'
                    }`}
                  >
                    <div className="text-sm font-medium text-white font-mono">{cap.label}</div>
                    <div className="text-[11px] text-[#8e95a3] mt-0.5">{cap.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold text-white mb-3">Playback Engine</h2>
            <div className="space-y-2">
              {decoders.map((dec) => {
                const active = settings.decoderMode === dec.id;
                return (
                  <button
                    key={dec.id}
                    type="button"
                    onClick={() => onUpdateSettings({ decoderMode: dec.id })}
                    className={`w-full h-14 px-4 rounded-lg border text-left cursor-pointer transition-colors duration-100 ${
                      active
                        ? 'bg-[#e31937]/12 border-[#e31937]'
                        : 'bg-[#111317] border-[#20242d] hover:border-[#343a47]'
                    }`}
                  >
                    <div className="text-sm font-medium text-white">{dec.label}</div>
                    <div className="text-[11px] text-[#8e95a3] mt-0.5">{dec.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Toggle Switches */}
        <section className="bg-[#111317] border border-[#20242d] rounded-xl overflow-hidden divide-y divide-[#1c2028]">
          <ToggleRow
            title="Web Worker Demuxing"
            description="Moves HLS packet parsing onto a background thread to prevent UI stutter on Intel Atom."
            checked={settings.useWebWorker}
            onChange={(v) => onUpdateSettings({ useWebWorker: v })}
          />
          <ToggleRow
            title="Try Converting .ts to .m3u8"
            description="Leave off to play raw MPEG-TS live streams directly with built-in mpegts.js. Turn on only if your provider supports HLS rewrite."
            checked={settings.convertTsToM3u8}
            onChange={(v) => onUpdateSettings({ convertTsToM3u8: v })}
          />
          <ToggleRow
            title="Auto-Reconnect on Stall"
            description="Automatically retries dropped streams with backoff during LTE handoffs."
            checked={settings.autoReconnect}
            onChange={(v) => onUpdateSettings({ autoReconnect: v })}
          />
          <ToggleRow
            title="Disable Channel Logos"
            description="Uses crisp text monograms to save RAM and cut failed image requests on large lists."
            checked={settings.disableLogos}
            onChange={(v) => onUpdateSettings({ disableLogos: v })}
          />
          <ToggleRow
            title="Show Live Metrics"
            description="Displays real resolution, buffer seconds, and bitrate beneath the active channel."
            checked={settings.showLiveMetrics}
            onChange={(v) => onUpdateSettings({ showLiveMetrics: v })}
          />
          <ToggleRow
            title="Auto-Hide Control Bar"
            description="Fades the bottom strip after 4 seconds of active playback until tapped."
            checked={settings.autoHideControls}
            onChange={(v) => onUpdateSettings({ autoHideControls: v })}
          />
          <ToggleRow
            title="Hide Adult Content (Live TV)"
            description="Filters out 18+, XXX, and adult-labeled channels and categories from Live TV, Favorites, and Recents."
            checked={settings.hideAdultContent}
            onChange={(v) => onUpdateSettings({ hideAdultContent: v })}
          />
        </section>

        {/* Keyword Filtering & Touch-Friendly Group Manager */}
        <section className="space-y-4">
          <div className="bg-[#111317] border border-[#20242d] rounded-xl p-5">
            <h2 className="text-sm font-semibold text-white">Hide by Keywords</h2>
            <p className="text-xs text-[#9ca3af] mt-1 leading-relaxed">
              Enter a comma-separated list of words to hide matching groups and titles across Live TV, Movies, and Series (case-insensitive, e.g. <span className="font-mono text-[#d1d5db]">tamil, telugu, france</span>).
            </p>
            <div className="mt-3 flex items-center gap-2">
              <input
                type="text"
                value={settings.hiddenKeywords}
                onChange={(e) => onUpdateSettings({ hiddenKeywords: e.target.value })}
                placeholder="tamil, telugu, adult, sports 2"
                className="flex-1 min-w-0 h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
              />
              {settings.hiddenKeywords && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ hiddenKeywords: '' })}
                  className="h-11 px-4 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-xs font-medium text-[#d1d5db] cursor-pointer whitespace-nowrap"
                >
                  Clear
                </button>
              )}
            </div>
            {keywordList.length > 0 && (
              <div className="mt-2.5 text-xs text-[#9ca3af] font-mono tabular-nums">
                {keywordList.length} keyword{keywordList.length === 1 ? '' : 's'} active
                {groups.length > 0 ? ` · hides ${keywordHiddenCount} group${keywordHiddenCount === 1 ? '' : 's'}` : ''}
              </div>
            )}
          </div>

          <div id="group-manager" className="bg-[#111317] border border-[#20242d] rounded-xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[#1c2028] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">Manage Groups</h2>
                  <p className="text-xs text-[#9ca3af] mt-0.5 font-mono tabular-nums">
                    {groups.length.toLocaleString()} total · {settings.favoriteGroups.length} favorited · {settings.hiddenGroups.length} hidden
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {settings.hiddenGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={handleShowAllHidden}
                      className="h-10 px-3 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-xs font-medium text-[#e5e7eb] cursor-pointer whitespace-nowrap"
                    >
                      Show All
                    </button>
                  )}
                  {groupSearch.trim() && filteredGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={handleHideFiltered}
                      className="h-10 px-3 rounded-lg bg-[#e31937]/15 hover:bg-[#e31937]/25 border border-[#e31937]/40 text-xs font-medium text-[#fecdd3] cursor-pointer whitespace-nowrap"
                    >
                      Hide {filteredGroups.length} Matches
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-[#6b7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={groupSearch}
                    onChange={(e) => {
                      setGroupSearch(e.target.value);
                      setGroupLimit(100);
                    }}
                    placeholder="Find a group (e.g. Sports, Tamil, News)..."
                    className="w-full h-11 pl-9 pr-9 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
                  />
                  {groupSearch && (
                    <button
                      type="button"
                      onClick={() => setGroupSearch('')}
                      aria-label="Clear group search"
                      className="h-9 w-9 absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#0b0d11] rounded-lg border border-[#1c2028] shrink-0">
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
                      onClick={() => {
                        setGroupScope(tab.id);
                        setGroupLimit(100);
                      }}
                      className={`h-9 px-3 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                        groupScope === tab.id ? 'bg-[#222631] text-white' : 'text-[#8e95a3] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {groups.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#8e95a3]">
                Load a playlist in Sources to manage its groups here.
              </div>
            ) : filteredGroups.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#8e95a3]">
                No groups match your search.
              </div>
            ) : (
              <div className="max-h-[420px] overflow-y-auto divide-y divide-[#1c2028]">
                {filteredGroups.slice(0, groupLimit).map((g) => {
                  const isFav = favoriteGroupSet.has(g.name);
                  const isManuallyHidden = hiddenGroupSet.has(g.name);
                  const gLower = g.name.toLowerCase();
                  const isKeywordHidden =
                    keywordList.length > 0 && keywordList.some((kw) => gLower.includes(kw));
                  const isHidden = isManuallyHidden || isKeywordHidden;
                  const kindLabel = g.kind === 'movie' ? 'Movies' : g.kind === 'series' ? 'Series' : 'Live';

                  return (
                    <div
                      key={`${g.kind}:${g.name}`}
                      className={`min-h-[56px] px-4 py-2 flex items-center justify-between gap-3 ${
                        isHidden ? 'bg-[#0c0e12]' : 'hover:bg-[#15181f]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-sm font-medium truncate ${
                            isHidden ? 'text-[#6b7280] line-through' : 'text-[#f4f5f7]'
                          }`}
                        >
                          {g.name}
                        </div>
                        <div className="text-[11px] text-[#7f8796] font-mono tabular-nums flex items-center gap-1.5 mt-0.5">
                          <span className="font-sans">{kindLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{g.count.toLocaleString()}</span>
                          {isKeywordHidden && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans text-[#f59e0b]">Keyword hidden</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleFavoriteGroup(g.name)}
                          aria-label={isFav ? `Unfavorite ${g.name}` : `Favorite ${g.name}`}
                          className={`h-11 w-11 rounded-lg border flex items-center justify-center cursor-pointer transition-colors duration-100 ${
                            isFav
                              ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#fbbf24]'
                              : 'bg-[#161920] border-[#232730] text-[#8e95a3] hover:text-white'
                          }`}
                        >
                          <Star className="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} />
                        </button>

                        <button
                          type="button"
                          onClick={() => onToggleHiddenGroup(g.name)}
                          disabled={isKeywordHidden && !isManuallyHidden}
                          className={`h-11 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-100 whitespace-nowrap disabled:opacity-60 ${
                            isHidden
                              ? 'bg-[#1c1416] border-[#e31937]/40 text-[#fda4af] hover:bg-[#2a171b]'
                              : 'bg-[#161920] border-[#272c36] text-[#e5e7eb] hover:bg-[#222631]'
                          }`}
                        >
                          {isHidden ? (
                            <>
                              <EyeOff className="h-4 w-4" />
                              <span>Hidden</span>
                            </>
                          ) : (
                            <>
                              <Eye className="h-4 w-4" />
                              <span>Shown</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredGroups.length > groupLimit && (
                  <div className="p-3 text-center">
                    <button
                      type="button"
                      onClick={() => setGroupLimit((n) => n + 100)}
                      className="h-10 px-4 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-xs font-medium text-white cursor-pointer"
                    >
                      Show More ({filteredGroups.length - groupLimit} remaining)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Optional CORS Proxy */}
        <section className="bg-[#111317] border border-[#20242d] rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Optional CORS / HTTPS Proxy Prefix</h2>
          <p className="text-xs text-[#9ca3af] mt-1 leading-relaxed">
            When hosted on GitHub Pages (HTTPS), browsers block mixed HTTP streams or servers without CORS headers. Leave blank to connect directly, or paste your own proxy URL prefix (supports <span className="font-mono text-[#d1d5db]">{'{url}'}</span> placeholder).
          </p>
          <input
            type="url"
            value={settings.corsProxyUrl}
            onChange={(e) => onUpdateSettings({ corsProxyUrl: e.target.value })}
            placeholder="https://your-worker.yourname.workers.dev/?url="
            className="mt-3 w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
          />

          <details className="mt-3 group">
            <summary className="text-xs font-medium text-[#c7ccd4] hover:text-white cursor-pointer select-none py-1">
              Need a free proxy + Mobile Remote relay? Copy Cloudflare Worker setup
            </summary>
            <div className="mt-2 pt-3 border-t border-[#1c2028] space-y-3">
              <p className="text-xs text-[#9ca3af] leading-relaxed">
                1. Open Cloudflare Workers (free tier) and deploy the code below. 2. For CORS proxying, paste your Worker URL above (e.g. <span className="font-mono text-[#d1d5db]">https://my-proxy.workers.dev/?url=</span>). 3. To enable the LTE/5G Mobile Remote WebSocket relay on the same Worker, add a Durable Object binding named <span className="font-mono text-[#d1d5db]">REMOTE_ROOMS</span> pointing to class <span className="font-mono text-[#d1d5db]">RemoteRoom</span>. If you skip step 3, Mobile Remote automatically falls back to direct P2P.
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCopyWorker}
                  className="h-9 px-3 rounded-md bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-xs font-medium text-[#f4f5f7] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedWorker ? <Check className="h-3.5 w-3.5 text-[#10b981]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedWorker ? 'Copied' : 'Copy Worker Code'}
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-[#0b0d11] border border-[#20242d] text-[11px] font-mono text-[#cbd5e1] overflow-x-auto max-h-60">
                {WORKER_RELAY_SNIPPET}
              </pre>
            </div>
          </details>
        </section>

        {/* Optional Mobile Remote Relay URL override */}
        <section className="bg-[#111317] border border-[#20242d] rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Mobile Remote Relay URL (Optional)</h2>
          <p className="text-xs text-[#9ca3af] mt-1 leading-relaxed">
            Leave blank to reuse your CORS proxy Worker above (or connect directly via WebRTC P2P). Set a dedicated Worker URL here if you host your <span className="font-mono text-[#d1d5db]">/remote-ws</span> relay separately.
          </p>
          <input
            type="url"
            value={settings.remoteRelayUrl}
            onChange={(e) => onUpdateSettings({ remoteRelayUrl: e.target.value })}
            placeholder="https://your-relay.yourname.workers.dev"
            className="mt-3 w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
          />
        </section>

        {/* Keyboard Controls */}
        <section className="pt-2 pb-6">
          <h2 className="text-sm font-semibold text-white mb-3">Keyboard Shortcuts</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-2 text-xs text-[#9ca3af]">
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Next / Prev Channel</span>
              <span className="font-mono text-[#e5e7eb]">↓ / ↑</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Play / Pause</span>
              <span className="font-mono text-[#e5e7eb]">Space</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Mute</span>
              <span className="font-mono text-[#e5e7eb]">M</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Theater Mode</span>
              <span className="font-mono text-[#e5e7eb]">F</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Channel Drawer</span>
              <span className="font-mono text-[#e5e7eb]">S</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Search Channels</span>
              <span className="font-mono text-[#e5e7eb]">/</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
