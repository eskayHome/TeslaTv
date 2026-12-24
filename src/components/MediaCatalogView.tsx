import { useMemo, useState, useEffect } from 'react';
import {
  Search,
  X,
  Star,
  Play,
  ArrowLeft,
  Film,
  Tv,
  Plus,
  AlertCircle,
} from 'lucide-react';
import { Channel, PlaylistSource, SeriesItem } from '../types/iptv';
import { fetchXtreamSeriesEpisodes } from '../lib/xtreamClient';

const PAGE_SIZE = 48;

function PosterTile({
  title,
  src,
  disabled,
}: {
  title: string;
  src?: string;
  disabled: boolean;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImg = Boolean(src && !disabled && !failed);
  const initials = title
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'TV';

  return (
    <div className="aspect-[2/3] w-full rounded-lg overflow-hidden bg-[#161920] border border-[#232730] flex items-center justify-center relative">
      {showImg ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="font-mono text-lg font-medium text-[#6b7280] select-none tracking-wide">
          {initials}
        </span>
      )}
    </div>
  );
}

interface MoviesViewProps {
  movies: Channel[];
  activeSource: PlaylistSource | null;
  favoriteSet: Set<string>;
  disableLogos: boolean;
  onPlayMovie: (movie: Channel, pool: Channel[]) => void;
  onToggleFavorite: (id: string) => void;
  onOpenSources: () => void;
}

export function MoviesCatalogView({
  movies,
  activeSource,
  favoriteSet,
  disableLogos,
  onPlayMovie,
  onToggleFavorite,
  onOpenSources,
}: MoviesViewProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All Genres');
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setSelectedCategory('All Genres');
    setSearch('');
    setVisibleCount(PAGE_SIZE);
  }, [activeSource?.id]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < movies.length; i++) set.add(movies[i].group);
    return ['All Genres', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [movies]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movies.filter((m) => {
      if (onlyFavs && !favoriteSet.has(m.id)) return false;
      if (selectedCategory !== 'All Genres' && m.group !== selectedCategory) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.group.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [movies, search, selectedCategory, onlyFavs, favoriteSet]);

  const visible = filtered.slice(0, visibleCount);

  return (
    <div className="flex-1 overflow-y-auto bg-[#090a0c]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#20242d]">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Movies</h1>
            <p className="text-xs sm:text-sm text-[#9ca3af] mt-1 font-mono tabular-nums">
              {filtered.length.toLocaleString()} title{filtered.length === 1 ? '' : 's'}
              {activeSource ? ` · ${activeSource.name}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-72">
              <Search className="h-4 w-4 text-[#6b7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                placeholder="Search movies..."
                className="w-full h-11 pl-9 pr-9 rounded-lg bg-[#111317] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="h-9 w-9 absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOnlyFavs((v) => !v)}
              className={`h-11 px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                onlyFavs
                  ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#fbbf24]'
                  : 'bg-[#111317] border-[#252a34] text-[#c7ccd4] hover:text-white'
              }`}
            >
              <Star className="h-4 w-4" fill={onlyFavs ? 'currentColor' : 'none'} />
              <span className="hidden sm:inline">Favorites</span>
            </button>
          </div>
        </div>

        {/* Category filter bar */}
        {categories.length > 1 && (
          <div className="mt-4 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {categories.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`h-10 px-3.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border transition-colors duration-100 ${
                    active
                      ? 'bg-[#e31937] border-[#e31937] text-white'
                      : 'bg-[#111317] border-[#232730] text-[#b4bac6] hover:text-white hover:bg-[#1a1e26]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        )}

        {movies.length === 0 ? (
          <div className="py-20 text-center">
            <div className="h-12 w-12 mx-auto rounded-lg bg-[#14171d] border border-[#232730] flex items-center justify-center text-[#6b7280] mb-4">
              <Film className="h-5 w-5" />
            </div>
            <h2 className="text-base font-semibold text-white">No movies in this playlist</h2>
            <p className="text-sm text-[#8e95a3] mt-1 max-w-md mx-auto">
              Connect an Xtream Codes account with VOD enabled, or upload an M3U playlist containing movie links.
            </p>
            <button
              type="button"
              onClick={onOpenSources}
              className="mt-5 h-11 px-5 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Manage Playlists
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-20 text-center text-sm text-[#9ca3af]">
            No movies match your current search or filter.
          </div>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {visible.map((movie) => {
                const isFav = favoriteSet.has(movie.id);
                return (
                  <div key={movie.id} className="group flex flex-col">
                    <button
                      type="button"
                      onClick={() => onPlayMovie(movie, filtered)}
                      className="text-left cursor-pointer"
                    >
                      <PosterTile title={movie.name} src={movie.logo} disabled={disableLogos} />
                      <div className="mt-2 text-sm font-medium text-[#e5e7eb] group-hover:text-white truncate">
                        {movie.name}
                      </div>
                    </button>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[#7f8796]">
                      <span className="truncate">
                        {movie.year ? `${movie.year} · ` : ''}
                        {movie.rating ? `★ ${movie.rating} · ` : ''}
                        {movie.group}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(movie.id)}
                        aria-label={isFav ? `Remove ${movie.name} from favorites` : `Favorite ${movie.name}`}
                        className={`h-8 w-8 shrink-0 -mr-1.5 rounded flex items-center justify-center cursor-pointer ${
                          isFav ? 'text-[#f59e0b]' : 'text-[#6b7280] hover:text-white'
                        }`}
                      >
                        <Star className="h-3.5 w-3.5" fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {filtered.length > visibleCount && (
              <div className="mt-8 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                  className="h-12 px-6 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-sm font-medium text-white cursor-pointer"
                >
                  Load More ({(filtered.length - visibleCount).toLocaleString()} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface SeriesViewProps {
  seriesList: SeriesItem[];
  activeSource: PlaylistSource | null;
  corsProxyUrl: string;
  disableLogos: boolean;
  onPlayEpisode: (episode: Channel, seasonPool: Channel[]) => void;
  onOpenSources: () => void;
}

export function SeriesCatalogView({
  seriesList,
  activeSource,
  corsProxyUrl,
  disableLogos,
  onPlayEpisode,
  onOpenSources,
}: SeriesViewProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All Genres');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [openSeries, setOpenSeries] = useState<SeriesItem | null>(null);
  const [episodes, setEpisodes] = useState<Channel[]>([]);
  const [loadingEps, setLoadingEps] = useState(false);
  const [epError, setEpError] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);

  useEffect(() => {
    setSelectedCategory('All Genres');
    setSearch('');
    setVisibleCount(PAGE_SIZE);
    setOpenSeries(null);
    setEpisodes([]);
  }, [activeSource?.id]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < seriesList.length; i++) set.add(seriesList[i].group);
    return ['All Genres', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [seriesList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return seriesList.filter((s) => {
      if (selectedCategory !== 'All Genres' && s.group !== selectedCategory) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.group.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [seriesList, search, selectedCategory]);

  const handleOpenShow = async (show: SeriesItem) => {
    setOpenSeries(show);
    setEpError(null);
    if (show.episodes && show.episodes.length > 0) {
      setEpisodes(show.episodes);
      const firstSeason = Math.min(...show.episodes.map((e) => e.season || 1));
      setSelectedSeason(firstSeason);
      return;
    }
    if (!activeSource || !activeSource.xtream) {
      setEpisodes([]);
      setEpError('No episode list available for this series.');
      return;
    }
    setLoadingEps(true);
    setEpisodes([]);
    try {
      const loaded = await fetchXtreamSeriesEpisodes(
        activeSource,
        show,
        activeSource.useCorsProxy ? corsProxyUrl : undefined
      );
      setEpisodes(loaded);
      if (loaded.length > 0) {
        const firstSeason = Math.min(...loaded.map((e) => e.season || 1));
        setSelectedSeason(firstSeason);
      } else {
        setEpError('This series currently has no playable episodes.');
      }
    } catch (err) {
      setEpError(
        err instanceof Error ? err.message : 'Unable to fetch episodes. Check your connection or CORS proxy.'
      );
    } finally {
      setLoadingEps(false);
    }
  };

  const seasons = useMemo(() => {
    const set = new Set<number>();
    for (const ep of episodes) set.add(ep.season || 1);
    return Array.from(set).sort((a, b) => a - b);
  }, [episodes]);

  const seasonEpisodes = useMemo(
    () =>
      episodes
        .filter((e) => (e.season || 1) === selectedSeason)
        .sort((a, b) => (a.episodeNum || a.num) - (b.episodeNum || b.num)),
    [episodes, selectedSeason]
  );

  // Series Detail / Episode Picker view
  if (openSeries) {
    return (
      <div className="flex-1 overflow-y-auto bg-[#090a0c]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <button
            type="button"
            onClick={() => setOpenSeries(null)}
            className="h-11 px-4 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-sm font-medium text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Series
          </button>

          <div className="mt-6 flex flex-col sm:flex-row gap-6 pb-6 border-b border-[#20242d]">
            <div className="w-36 sm:w-44 shrink-0">
              <PosterTile title={openSeries.name} src={openSeries.cover} disabled={disableLogos} />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                {openSeries.name}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9ca3af]">
                <span>{openSeries.group}</span>
                {openSeries.releaseDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{openSeries.releaseDate.slice(0, 4)}</span>
                  </>
                )}
                {openSeries.rating && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>★ {openSeries.rating}</span>
                  </>
                )}
                {openSeries.genre && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{openSeries.genre}</span>
                  </>
                )}
              </div>
              {openSeries.plot && (
                <p className="mt-3 text-sm text-[#c7ccd4] leading-relaxed max-w-2xl">
                  {openSeries.plot}
                </p>
              )}
              {openSeries.cast && (
                <p className="mt-2 text-xs text-[#7f8796]">Cast: {openSeries.cast}</p>
              )}
            </div>
          </div>

          {loadingEps ? (
            <div className="py-12 text-center text-sm text-[#9ca3af]">
              Loading seasons and episodes...
            </div>
          ) : epError ? (
            <div className="mt-6 p-4 rounded-lg bg-[#e31937]/10 border border-[#e31937]/35 text-sm text-[#fecdd3] flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 text-[#e31937] shrink-0" />
              <span>{epError}</span>
            </div>
          ) : (
            <div className="mt-5">
              {seasons.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2 mb-3">
                  {seasons.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSelectedSeason(s)}
                      className={`h-10 px-4 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                        selectedSeason === s
                          ? 'bg-[#e31937] border-[#e31937] text-white'
                          : 'bg-[#111317] border-[#232730] text-[#b4bac6] hover:text-white'
                      }`}
                    >
                      Season {s}
                    </button>
                  ))}
                </div>
              )}

              <div className="divide-y divide-[#1c2028] border border-[#20242d] rounded-xl overflow-hidden bg-[#111317]">
                {seasonEpisodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => onPlayEpisode(ep, episodes)}
                    className="w-full px-4 py-3.5 flex items-center gap-4 text-left hover:bg-[#181c24] transition-colors duration-100 cursor-pointer"
                  >
                    <span className="font-mono text-xs tabular-nums text-[#7f8796] w-10 shrink-0">
                      E{String(ep.episodeNum || ep.num).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">{ep.name}</div>
                      {ep.plot && (
                        <div className="text-xs text-[#8e95a3] truncate mt-0.5">{ep.plot}</div>
                      )}
                    </div>
                    <span className="h-10 w-10 shrink-0 rounded-lg bg-[#1c2028] text-white flex items-center justify-center">
                      <Play className="h-4 w-4 ml-0.5" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const visible = filtered.slice(0, visibleCount);

  return (
    <div className="flex-1 overflow-y-auto bg-[#090a0c]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#20242d]">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">TV Series</h1>
            <p className="text-xs sm:text-sm text-[#9ca3af] mt-1 font-mono tabular-nums">
              {filtered.length.toLocaleString()} show{filtered.length === 1 ? '' : 's'}
              {activeSource ? ` · ${activeSource.name}` : ''}
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-[#6b7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              placeholder="Search TV series..."
              className="w-full h-11 pl-9 pr-9 rounded-lg bg-[#111317] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="h-9 w-9 absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#9ca3af] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {categories.length > 1 && (
          <div className="mt-4 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {categories.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`h-10 px-3.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border transition-colors duration-100 ${
                    active
                      ? 'bg-[#e31937] border-[#e31937] text-white'
                      : 'bg-[#111317] border-[#232730] text-[#b4bac6] hover:text-white hover:bg-[#1a1e26]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        )}

        {seriesList.length === 0 ? (
          <div className="py-20 text-center">
            <div className="h-12 w-12 mx-auto rounded-lg bg-[#14171d] border border-[#232730] flex items-center justify-center text-[#6b7280] mb-4">
              <Tv className="h-5 w-5" />
            </div>
            <h2 className="text-base font-semibold text-white">No TV series in this playlist</h2>
            <p className="text-sm text-[#8e95a3] mt-1 max-w-md mx-auto">
              Connect an Xtream Codes account with Series enabled, or upload an M3U playlist containing episode entries (e.g. S01E01).
            </p>
            <button
              type="button"
              onClick={onOpenSources}
              className="mt-5 h-11 px-5 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Manage Playlists
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-20 text-center text-sm text-[#9ca3af]">
            No TV series match your current search or filter.
          </div>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {visible.map((show) => (
                <button
                  key={show.id}
                  type="button"
                  onClick={() => void handleOpenShow(show)}
                  className="group text-left cursor-pointer"
                >
                  <PosterTile title={show.name} src={show.cover} disabled={disableLogos} />
                  <div className="mt-2 text-sm font-medium text-[#e5e7eb] group-hover:text-white truncate">
                    {show.name}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#7f8796] truncate">
                    {show.rating ? `★ ${show.rating} · ` : ''}
                    {show.episodes && show.episodes.length > 0
                      ? `${show.episodes.length} ep · `
                      : ''}
                    {show.group}
                  </div>
                </button>
              ))}
            </div>

            {filtered.length > visibleCount && (
              <div className="mt-8 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                  className="h-12 px-6 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-sm font-medium text-white cursor-pointer"
                >
                  Load More ({(filtered.length - visibleCount).toLocaleString()} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
