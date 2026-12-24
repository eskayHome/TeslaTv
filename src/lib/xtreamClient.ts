import { Channel, XtreamAccountInfo } from '../types/iptv';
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
  direct_source?: string;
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
  // Keep origin + optional base path, drop trailing slash
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export interface XtreamFetchResult {
  channels: Channel[];
  account: XtreamAccountInfo;
  serverUrl: string;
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

  params.onStatus?.('Loading channel categories...');
  const [catRes, streamRes] = await Promise.all([
    fetch(wrap(`${baseApi}&action=get_live_categories`)),
    fetch(wrap(`${baseApi}&action=get_live_streams`)),
  ]);

  if (!streamRes.ok) {
    throw new Error(`Failed to fetch live streams (HTTP ${streamRes.status}).`);
  }

  const categoryMap = new Map<string, string>();
  if (catRes.ok) {
    const categories = (await catRes.json()) as XtreamCategory[];
    if (Array.isArray(categories)) {
      for (const cat of categories) {
        if (cat && cat.category_id) {
          categoryMap.set(String(cat.category_id), cat.category_name || 'General');
        }
      }
    }
  }

  params.onStatus?.('Indexing live channels...');
  const rawStreams = (await streamRes.json()) as XtreamLiveStream[];
  if (!Array.isArray(rawStreams) || rawStreams.length === 0) {
    throw new Error('No live channels were returned by this Xtream account.');
  }

  const ext = params.outputFormat === 'ts' ? 'ts' : 'm3u8';
  const encodedUser = encodeURIComponent(username);
  const encodedPass = encodeURIComponent(password);

  const channels: Channel[] = [];
  for (let i = 0; i < rawStreams.length; i++) {
    const item = rawStreams[i];
    if (!item || item.stream_id === undefined || item.stream_id === null) continue;
    const streamUrl = `${serverUrl}/live/${encodedUser}/${encodedPass}/${item.stream_id}.${ext}`;
    const group = (item.category_id && categoryMap.get(String(item.category_id))) || 'General';
    const logo = item.stream_icon && /^https?:\/\//i.test(item.stream_icon) ? item.stream_icon : undefined;

    channels.push({
      id: `${params.sourceId}:xt_${item.stream_id}`,
      sourceId: params.sourceId,
      num: item.num && item.num > 0 ? item.num : i + 1,
      name: (item.name || `Channel ${i + 1}`).trim(),
      group,
      logo,
      url: streamUrl,
      tvgId: item.epg_channel_id || undefined,
      isHls: ext === 'm3u8',
      isTs: ext === 'ts',
    });
  }

  return { channels, account, serverUrl };
}
