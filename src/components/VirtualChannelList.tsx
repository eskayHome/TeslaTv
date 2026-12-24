import { useRef, useState, useEffect, useCallback, memo } from 'react';
import { Star } from 'lucide-react';
import { Channel } from '../types/iptv';
import { ChannelLogo } from './ChannelLogo';

const ROW_HEIGHT = 60;
const OVERSCAN = 5;

interface VirtualChannelListProps {
  channels: Channel[];
  activeChannelId: string | null;
  favoriteSet: Set<string>;
  disableLogos: boolean;
  onSelectChannel: (channel: Channel) => void;
  onToggleFavorite: (channelId: string) => void;
}

export const VirtualChannelList = memo(function VirtualChannelList({
  channels,
  activeChannelId,
  favoriteSet,
  disableLogos,
  onSelectChannel,
  onToggleFavorite,
}: VirtualChannelListProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 600);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Scroll active channel into view cleanly if user jumps with Next/Prev
  useEffect(() => {
    if (!activeChannelId || !containerRef.current) return;
    const idx = channels.findIndex((c) => c.id === activeChannelId);
    if (idx === -1) return;
    const el = containerRef.current;
    const itemTop = idx * ROW_HEIGHT;
    const itemBottom = itemTop + ROW_HEIGHT;
    if (itemTop < el.scrollTop) {
      el.scrollTop = Math.max(0, itemTop - ROW_HEIGHT);
    } else if (itemBottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = itemBottom - el.clientHeight + ROW_HEIGHT;
    }
  }, [activeChannelId, channels]);

  const handleScroll = useCallback(() => {
    if (containerRef.current) {
      setScrollTop(containerRef.current.scrollTop);
    }
  }, []);

  const totalHeight = channels.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    channels.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const visible = channels.slice(startIndex, endIndex);

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto overflow-x-hidden relative"
      role="listbox"
      aria-label="Live Channels"
    >
      <div style={{ height: totalHeight, position: 'relative', width: '100%' }}>
        {visible.map((channel, i) => {
          const index = startIndex + i;
          const isActive = channel.id === activeChannelId;
          const isFav = favoriteSet.has(channel.id);
          return (
            <div
              key={channel.id}
              style={{
                position: 'absolute',
                top: index * ROW_HEIGHT,
                left: 0,
                right: 0,
                height: ROW_HEIGHT,
              }}
              className={`flex items-center gap-3 px-3 border-b border-[#1c2028] transition-colors duration-100 ${
                isActive ? 'bg-[#1c1f27]' : 'hover:bg-[#14171d]'
              }`}
            >
              <button
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => onSelectChannel(channel)}
                className="flex-1 min-w-0 h-full flex items-center gap-3 text-left cursor-pointer"
              >
                <span
                  className={`font-mono text-[11px] tabular-nums w-8 shrink-0 text-right ${
                    isActive ? 'text-[#e31937] font-semibold' : 'text-[#6b7280]'
                  }`}
                >
                  {channel.num}
                </span>
                <ChannelLogo
                  name={channel.name}
                  src={channel.logo}
                  disabled={disableLogos}
                  active={isActive}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-sm truncate leading-tight ${
                      isActive ? 'text-white font-semibold' : 'text-[#e5e7eb] font-medium'
                    }`}
                  >
                    {channel.name}
                  </div>
                  <div className="flex items-center gap-1.5 text-[12px] text-[#7f8796] truncate mt-0.5">
                    <span className="truncate">{channel.group}</span>
                    {isActive && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#e31937] font-medium shrink-0">Playing</span>
                      </>
                    )}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onToggleFavorite(channel.id)}
                aria-label={isFav ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`}
                className={`h-11 w-11 shrink-0 rounded-lg flex items-center justify-center transition-colors duration-100 cursor-pointer ${
                  isFav
                    ? 'text-[#f59e0b] hover:bg-[#1f232b]'
                    : 'text-[#6b7280] hover:text-[#e5e7eb] hover:bg-[#1f232b]'
                }`}
              >
                <Star className="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
});
