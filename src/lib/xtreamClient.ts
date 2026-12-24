import { Channel, PlaylistSource, SeriesItem, XtreamAccountInfo } from '../types/iptv';
import { applyCorsProxy } from './settings';

interface XtreamAuthResponse {
  user_info?: {
    auth?: number;
    status?: string;
    exp_date?: string | null;
    active_cons?: string | number;
    max_connections?: string | number;
    is_trial?: string | number;
  };
}

interface XtreamCategory {
  category_id: string;
  category_name: string;
}

interface XtreamLiveStream {
  num?: number;
  name?: string;
  stream_id: number | string;
  stream_icon?: string;
  epg_channel_id?: string;
  category_id?: string;
}

interface XtreamVodStream {
  num?: number;
  name?: string;
  stream_id: number | string;
  stream_icon?: string;
  rating?: string | number;
  container_extension?: string;
  category_id?: string;
  added?: string;
  year?: string;
}

interface XtreamSeriesRaw {
  num?: number;
  name?: string;
  series_id: number | string;
  cover?: string;
  plot?: string;
  cast?: string;
  genre?: string;
  releaseDate?: string;
  rating?: string | number;
  category_id?: string;
}

interface XtreamSeriesInfoResponse {
  episodes?: Record<
    string,
    Array<{
      id: string | number;
      episode_num?: number | string;
      title?: string;
      container_extension?: string;
      info?: {
        plot?: string;
        duration_secs?: number;
        movie_image?: string;
      };
      season?: number | string;
    }>
  >;
}

export function normalizeXtreamServer(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  const parsed = new URL(clean);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must start with http:// or https://');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export interface XtreamFetchResult {
  channels: Channel[];
  movies: Channel[];
  series: SeriesItem[];
  account: XtreamAccountInfo;
  serverUrl: string;
}

async function safeJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchXtreamPlaylist(params: {
  serverUrl: string;
  username: string;
  password: string;
  outputFormat: 'm3u8' | 'ts';
  sourceId: string;
  corsProxyUrl?: string;
  onStatus?: (msg: string) => void;
}): Promise<XtreamFetchResult> {
  const serverUrl = normalizeXtreamServer(params.serverUrl);
  const username = params.username.trim();
  const password = params.password.trim();

  if (!username || !password) {
    throw new Error('Enter both your Xtream username and password.');
  }

  const baseApi = `${serverUrl}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
  const wrap = (url: string) => (params.corsProxyUrl ? applyCorsProxy(url, params.corsProxyUrl) : url);

  params.onStatus?.('Verifying Xtream account...');
  const authRes = await fetch(wrap(baseApi));
  if (!authRes.ok) {
    throw new Error(`Server returned HTTP ${authRes.status}. Check the URL or CORS proxy setting.`);
  }
  const authData = (await authRes.json()) as XtreamAuthResponse;
  const userInfo = authData?.user_info;

  if (!userInfo || userInfo.auth === 0) {
    throw new Error('Authentication failed. Verify your Xtream username and password.');
  }

  const expTimestamp = userInfo.exp_date ? Number(userInfo.exp_date) : null;
  const expDate =
    expTimestamp && Number.isFinite(expTimestamp) && expTimestamp > 0
      ? new Date(expTimestamp * 1000).toLocaleDateString()
      : null;

  const account: XtreamAccountInfo = {
    status: userInfo.status || 'Active',
    expDate,
    activeCons: Number(userInfo.active_cons ?? 0) || 0,
    maxConnections: Number(userInfo.max_connections ?? 1) || 1,
    isTrial: String(userInfo.is_trial) === '1',
  };

  params.onStatus?.('Loading Live TV, Movies & Series catalogs...');
  const [
    liveCats,
    liveStreams,
    vodCats,
    vodStreams,
    seriesCats,
    seriesList,
  ] = await Promise.all([
    safeJson<XtreamCategory[]>(wrap(`${baseApi}&action=get_live_categories`)),
    safeJson<XtreamLiveStream[]>(wrap(`${baseApi}&action=get_live_streams`)),
    safeJson<XtreamCategory[]>(wrap(`${baseApi}&action=get_vod_categories`)),
    safeJson<XtreamVodStream[]>(wrap(`${baseApi}&action=get_vod_streams`)),
    safeJson<XtreamCategory[]>(wrap(`${baseApi}&action=get_series_categories`)),
    safeJson<XtreamSeriesRaw[]>(wrap(`${baseApi}&action=get_series`)),
  ]);

  const toMap = (cats: XtreamCategory[] | null) => {
    const map = new Map<string, string>();
    if (Array.isArray(cats)) {
      for (const c of cats) {
        if (c && c.category_id) map.set(String(c.category_id), c.category_name || 'General');
      }
    }
    return map;
  };

  const liveCatMap = toMap(liveCats);
  const vodCatMap = toMap(vodCats);
  const seriesCatMap = toMap(seriesCats);

  const ext = params.outputFormat === 'ts' ? 'ts' : 'm3u8';
  const encodedUser = encodeURIComponent(username);
  const encodedPass = encodeURIComponent(password);

  params.onStatus?.('Indexing library locally...');

  // Live TV channels
  const channels: Channel[] = [];
  if (Array.isArray(liveStreams)) {
    for (let i = 0; i < liveStreams.length; i++) {
      const item = liveStreams[i];
      if (!item || item.stream_id === undefined || item.stream_id === null) continue;
      channels.push({
        id: `${params.sourceId}:xt_${item.stream_id}`,
        sourceId: params.sourceId,
        num: item.num && item.num > 0 ? item.num : i + 1,
        name: (item.name || `Channel ${i + 1}`).trim(),
        group: (item.category_id && liveCatMap.get(String(item.category_id))) || 'General',
        logo: item.stream_icon && /^https?:\/\//i.test(item.stream_icon) ? item.stream_icon : undefined,
        url: `${serverUrl}/live/${encodedUser}/${encodedPass}/${item.stream_id}.${ext}`,
        tvgId: item.epg_channel_id || undefined,
        isHls: ext === 'm3u8',
        isTs: ext === 'ts',
        kind: 'live',
      });
    }
  }

  // Movies (VOD)
  const movies: Channel[] = [];
  if (Array.isArray(vodStreams)) {
    for (let i = 0; i < vodStreams.length; i++) {
      const item = vodStreams[i];
      if (!item || item.stream_id === undefined || item.stream_id === null) continue;
      const cExt = (item.container_extension || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const ratingStr =
        item.rating !== undefined && item.rating !== null && String(item.rating).trim() !== '' && String(item.rating) !== '0'
          ? String(item.rating).trim()
          : undefined;
      movies.push({
        id: `${params.sourceId}:mv_${item.stream_id}`,
        sourceId: params.sourceId,
        num: i + 1,
        name: (item.name || `Movie ${i + 1}`).trim(),
        group: (item.category_id && vodCatMap.get(String(item.category_id))) || 'Movies',
        logo: item.stream_icon && /^https?:\/\//i.test(item.stream_icon) ? item.stream_icon : undefined,
        url: `${serverUrl}/movie/${encodedUser}/${encodedPass}/${item.stream_id}.${cExt}`,
        isHls: cExt === 'm3u8',
        isTs: cExt === 'ts',
        kind: 'movie',
        containerExt: cExt,
        rating: ratingStr,
        year: item.year ? String(item.year).slice(0, 4) : undefined,
      });
    }
  }

  // TV Series (metadata only; episodes fetched on demand when opened)
  const series: SeriesItem[] = [];
  if (Array.isArray(seriesList)) {
    for (let i = 0; i < seriesList.length; i++) {
      const item = seriesList[i];
      if (!item || item.series_id === undefined || item.series_id === null) continue;
      const ratingStr =
        item.rating !== undefined && item.rating !== null && String(item.rating).trim() !== '' && String(item.rating) !== '0'
          ? String(item.rating).trim()
          : undefined;
      series.push({
        id: `${params.sourceId}:sr_${item.series_id}`,
        sourceId: params.sourceId,
        seriesId: String(item.series_id),
        name: (item.name || `Series ${i + 1}`).trim(),
        group: (item.category_id && seriesCatMap.get(String(item.category_id))) || 'Series',
        cover: item.cover && /^https?:\/\//i.test(item.cover) ? item.cover : undefined,
        plot: item.plot || undefined,
        rating: ratingStr,
        releaseDate: item.releaseDate || undefined,
        cast: item.cast || undefined,
        genre: item.genre || undefined,
      });
    }
  }

  if (channels.length === 0 && movies.length === 0 && series.length === 0) {
    throw new Error('No Live TV, Movies, or Series were returned by this Xtream account.');
  }

  return { channels, movies, series, account, serverUrl };
}

/**
 * Fetches seasons & episodes on demand when a user selects a TV series.
 */
export async function fetchXtreamSeriesEpisodes(
  source: PlaylistSource,
  series: SeriesItem,
  corsProxyUrl?: string
): Promise<Channel[]> {
  if (!source.xtream) {
    return series.episodes || [];
  }
  const { serverUrl, username, password } = source.xtream;
  const encodedUser = encodeURIComponent(username);
  const encodedPass = encodeURIComponent(password);
  const apiUrl = `${serverUrl}/player_api.php?username=${encodedUser}&password=${encodedPass}&action=get_series_info&series_id=${encodeURIComponent(series.seriesId)}`;
  const target = corsProxyUrl ? applyCorsProxy(apiUrl, corsProxyUrl) : apiUrl;

  const res = await fetch(target);
  if (!res.ok) {
    throw new Error(`Could not load episodes (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as XtreamSeriesInfoResponse;
  const episodesBySeason = data?.episodes || {};
  const result: Channel[] = [];

  const seasonKeys = Object.keys(episodesBySeason).sort((a, b) => Number(a) - Number(b));
  for (const sKey of seasonKeys) {
    const epList = episodesBySeason[sKey];
    if (!Array.isArray(epList)) continue;
    for (const ep of epList) {
      if (!ep || ep.id === undefined || ep.id === null) continue;
      const cExt = (ep.container_extension || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const seasonNum = Number(ep.season ?? sKey) || 1;
      const epNum = Number(ep.episode_num) || result.length + 1;
      const epTitle = ep.title ? ep.title.trim() : `${series.name} S${String(seasonNum).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`;
      result.push({
        id: `${source.id}:ep_${ep.id}`,
        sourceId: source.id,
        num: epNum,
        name: epTitle,
        group: series.name,
        logo:
          ep.info?.movie_image && /^https?:\/\//i.test(ep.info.movie_image)
            ? ep.info.movie_image
            : series.cover,
        url: `${serverUrl}/series/${encodedUser}/${encodedPass}/${ep.id}.${cExt}`,
        isHls: cExt === 'm3u8',
        isTs: cExt === 'ts',
        kind: 'series',
        containerExt: cExt,
        plot: ep.info?.plot || undefined,
        durationSec: ep.info?.duration_secs || undefined,
        seriesId: series.seriesId,
        season: seasonNum,
        episodeNum: epNum,
      });
    }
  }

  return result;
}
