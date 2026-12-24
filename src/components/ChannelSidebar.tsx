import { useMemo } from 'react';
import { Search, X, Plus, Tv, Star, SlidersHorizontal } from 'lucide-react';
import { Channel, PlaylistSource } from '../types/iptv';
import { VirtualChannelList } from './VirtualChannelList';

export type SidebarScope = 'all' | 'favorites' | 'recent';

interface ChannelSidebarProps {
  sources: PlaylistSource[];
  activeSourceId: string | null;
  channels: Channel[];
  filteredChannels: Channel[];
  categories: string[];
  selectedCategory: string;
  scope: SidebarScope;
  searchQuery: string;
  activeChannelId: string | null;
  favoriteSet: Set<string>;
  favoriteGroupSet: Set<string>;
  disableLogos: boolean;
  loadingChannels: boolean;
  onSelectSource: (sourceId: string) => void;
  onChangeScope: (scope: SidebarScope) => void;
  onSelectCategory: (category: string) => void;
  onSearchChange: (q: string) => void;
  onSelectChannel: (channel: Channel) => void;
  onToggleFavorite: (channelId: string) => void;
  onToggleFavoriteGroup: (group: string) => void;
  onOpenSources: () => void;
  onOpenGroupManager: () => void;
}

export function ChannelSidebar({
  sources,
  activeSourceId,
  channels,
  filteredChannels,
  categories,
  selectedCategory,
  scope,
  searchQuery,
  activeChannelId,
  favoriteSet,
  favoriteGroupSet,
  disableLogos,
  loadingChannels,
  onSelectSource,
  onChangeScope,
  onSelectCategory,
  onSearchChange,
  onSelectChannel,
  onToggleFavorite,
  onToggleFavoriteGroup,
  onOpenSources,
  onOpenGroupManager,
}: ChannelSidebarProps) {
  const activeSource = useMemo(
    () => sources.find((s) => s.id === activeSourceId) || null,
    [sources, activeSourceId]
  );

  return (
    <aside className="w-full lg:w-[370px] xl:w-[390px] shrink-0 h-[46vh] lg:h-full bg-[#111317] border-t lg:border-t-0 lg:border-l border-[#20242d] flex flex-col min-h-0">
      {/* Source Picker & Count */}
      <div className="px-3 pt-3 pb-2 flex items-center gap-2 border-b border-[#1c2028]">
        {sources.length > 0 ? (
          <select
            value={activeSourceId || ''}
            onChange={(e) => onSelectSource(e.target.value)}
            aria-label="Active playlist"
            className="flex-1 min-w-0 h-11 px-3 rounded-lg bg-[#181b21] border border-[#272c36] text-sm font-medium text-[#f4f5f7] truncate cursor-pointer"
          >
            {sources.map((src) => (
              <option key={src.id} value={src.id}>
                {src.name} ({src.channelCount})
              </option>
            ))}
          </select>
        ) : (
          <div className="flex-1 h-11 px-3 flex items-center text-sm font-medium text-[#9ca3af]">
            No playlist loaded
          </div>
        )}
        <button
          type="button"
          onClick={onOpenSources}
          title="Add or manage playlists"
          aria-label="Add or manage playlists"
          className="h-11 w-11 shrink-0 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#272c36] text-[#f4f5f7] flex items-center justify-center cursor-pointer transition-colors duration-100"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Search & Scope Filter */}
      <div className="px-3 pt-2.5 pb-2 space-y-2 border-b border-[#1c2028]">
        <div className="relative">
          <Search className="h-4 w-4 text-[#6b7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="channel-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search channels..."
            className="w-full h-11 pl-9 pr-9 rounded-lg bg-[#0d0f13] border border-[#232730] text-sm text-[#f4f5f7] placeholder:text-[#6b7280]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="h-9 w-9 rounded-md absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Scope Segmented Buttons */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-[#0b0d11] rounded-lg border border-[#1c2028]">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'favorites', label: 'Favorites' },
              { id: 'recent', label: 'Recent' },
            ] as Array<{ id: SidebarScope; label: string }>
          ).map((tab) => {
            const active = scope === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeScope(tab.id)}
                className={`h-9 rounded-md text-xs font-medium transition-colors duration-100 cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#222631] text-white'
                    : 'text-[#8e95a3] hover:text-[#e5e7eb]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Horizontal Category Filter Strip */}
        {scope === 'all' && categories.length > 1 && (
          <div className="flex items-center gap-1.5">
            <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                const isFavGroup = cat !== 'All Groups' && favoriteGroupSet.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSelectCategory(cat)}
                    className={`h-9 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-100 cursor-pointer border inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#e31937] border-[#e31937] text-white'
                        : 'bg-[#161920] border-[#232730] text-[#b4bac6] hover:bg-[#1f232b] hover:text-white'
                    }`}
                  >
                    {isFavGroup && (
                      <Star
                        className={`h-3 w-3 shrink-0 ${active ? 'text-white' : 'text-[#f59e0b]'}`}
                        fill="currentColor"
                      />
                    )}
                    <span>{cat}</span>
                  </button>
                );
              })}
            </div>
            {selectedCategory !== 'All Groups' && (
              <button
                type="button"
                onClick={() => onToggleFavoriteGroup(selectedCategory)}
                aria-label={
                  favoriteGroupSet.has(selectedCategory)
                    ? `Unfavorite ${selectedCategory} group`
                    : `Favorite ${selectedCategory} group`
                }
                title={
                  favoriteGroupSet.has(selectedCategory)
                    ? 'Remove group from favorites'
                    : 'Pin group to favorites'
                }
                className={`h-9 w-9 shrink-0 rounded-md border flex items-center justify-center cursor-pointer transition-colors duration-100 ${
                  favoriteGroupSet.has(selectedCategory)
                    ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#fbbf24]'
                    : 'bg-[#161920] border-[#232730] text-[#9ca3af] hover:text-white'
                }`}
              >
                <Star
                  className="h-3.5 w-3.5"
                  fill={favoriteGroupSet.has(selectedCategory) ? 'currentColor' : 'none'}
                />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Count Line (Unboxed metadata + Manage Groups action) */}
      <div className="px-3.5 py-1.5 text-[11px] font-mono tabular-nums text-[#7f8796] flex items-center justify-between border-b border-[#181b22]">
        <span>
          {filteredChannels.length.toLocaleString()} channel{filteredChannels.length === 1 ? '' : 's'}
          {activeSource ? ` · ${activeSource.type === 'xtream' ? 'Xtream' : activeSource.type === 'test-streams' ? 'Benchmark' : 'M3U'}` : ''}
        </span>
        {channels.length > 0 && (
          <button
            type="button"
            onClick={onOpenGroupManager}
            className="font-sans text-[11px] font-medium text-[#b4bac6] hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3 w-3" />
            Groups
          </button>
        )}
      </div>

      {/* Virtualized List Body */}
      {loadingChannels ? (
        <div className="flex-1 flex items-center justify-center p-6 text-sm text-[#9ca3af]">
          Loading channel list...
        </div>
      ) : filteredChannels.length > 0 ? (
        <VirtualChannelList
          channels={filteredChannels}
          activeChannelId={activeChannelId}
          favoriteSet={favoriteSet}
          disableLogos={disableLogos}
          onSelectChannel={onSelectChannel}
          onToggleFavorite={onToggleFavorite}
        />
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="h-11 w-11 rounded-lg bg-[#181b21] border border-[#232730] flex items-center justify-center text-[#6b7280] mb-3">
            <Tv className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[#e5e7eb]">
            {channels.length === 0
              ? 'Your channel list is empty'
              : scope === 'favorites'
                ? 'No favorite channels yet'
                : scope === 'recent'
                  ? 'No recently watched channels'
                  : 'No channels match your filter'}
          </p>
          <p className="text-xs text-[#7f8796] mt-1 max-w-[240px]">
            {channels.length === 0
              ? 'Add an M3U playlist or Xtream Codes account to watch live TV.'
              : scope === 'favorites'
                ? 'Tap the star icon on any channel to pin it here.'
                : 'Try clearing your search or choosing another category.'}
          </p>
          {channels.length === 0 && (
            <button
              type="button"
              onClick={onOpenSources}
              className="mt-4 h-10 px-4 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-xs font-semibold cursor-pointer"
            >
              Add Playlist
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
