import { BufferProfile, PlayerSettings } from '../types/iptv';

const SETTINGS_KEY = 'cabintv_settings_v1';
const FAVORITES_KEY = 'cabintv_favorites_v1';
const RECENTS_KEY = 'cabintv_recents_v1';
const LAST_SOURCE_KEY = 'cabintv_last_source_v1';
const LAST_CHANNEL_KEY = 'cabintv_last_channel_v1';

export const DEFAULT_SETTINGS: PlayerSettings = {
  bufferProfile: 'intel-smooth',
  resolutionCap: '720',
  decoderMode: 'hlsjs',
  aspectMode: 'contain',
  autoReconnect: true,
  convertTsToM3u8: false,
  disableLogos: false,
  useWebWorker: true,
  corsProxyUrl: '',
  volume: 0.9,
  muted: false,
  autoHideControls: false,
  showLiveMetrics: true,
  hideAdultContent: true,
  hiddenKeywords: '',
  hiddenGroups: [],
  favoriteGroups: [],
  remoteRequireApproval: true,
  remoteRelayUrl: '',
  remoteAllowWatchOnPhone: false,
};

export interface ProfileSpec {
  id: BufferProfile;
  label: string;
  summary: string;
  targetBufferSec: number;
  maxBufferSec: number;
  maxBufferBytes: number;
  backBufferSec: number;
  manifestRetries: number;
  fragRetries: number;
  fragTimeoutMs: number;
  manifestTimeoutMs: number;
  liveSyncDurationCount: number;
  abrDefaultBps: number;
}

export const BUFFER_PROFILES: Record<BufferProfile, ProfileSpec> = {
  'intel-smooth': {
    id: 'intel-smooth',
    label: 'Intel Smooth',
    summary: 'Balanced 30s buffer with FPS-drop guard tuned for Tesla MCU2 Intel Atom.',
    targetBufferSec: 30,
    maxBufferSec: 60,
    maxBufferBytes: 40 * 1000 * 1000,
    backBufferSec: 10,
    manifestRetries: 4,
    fragRetries: 6,
    fragTimeoutMs: 18000,
    manifestTimeoutMs: 14000,
    liveSyncDurationCount: 4,
    abrDefaultBps: 2_200_000,
  },
  'fast-zap': {
    id: 'fast-zap',
    label: 'Fast Zap',
    summary: 'Smaller 12s buffer for quicker channel switching on strong Wi-Fi or 5G.',
    targetBufferSec: 12,
    maxBufferSec: 24,
    maxBufferBytes: 20 * 1000 * 1000,
    backBufferSec: 5,
    manifestRetries: 3,
    fragRetries: 4,
    fragTimeoutMs: 12000,
    manifestTimeoutMs: 10000,
    liveSyncDurationCount: 3,
    abrDefaultBps: 3_000_000,
  },
  'stability-max': {
    id: 'stability-max',
    label: 'Stability Max',
    summary: 'Deep 60s buffer with aggressive retry recovery for variable LTE signal.',
    targetBufferSec: 60,
    maxBufferSec: 120,
    maxBufferBytes: 60 * 1000 * 1000,
    backBufferSec: 15,
    manifestRetries: 6,
    fragRetries: 10,
    fragTimeoutMs: 25000,
    manifestTimeoutMs: 20000,
    liveSyncDurationCount: 6,
    abrDefaultBps: 1_500_000,
  },
};

export function loadSettings(): PlayerSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PlayerSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: PlayerSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in private/restricted browser modes
  }
}

export function loadStringList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveStringList(key: string, values: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // Ignore quota errors
  }
}

export function loadFavorites(): string[] {
  return loadStringList(FAVORITES_KEY);
}

export function saveFavorites(ids: string[]): void {
  saveStringList(FAVORITES_KEY, ids);
}

export function loadRecents(): string[] {
  return loadStringList(RECENTS_KEY);
}

export function saveRecents(ids: string[]): void {
  saveStringList(RECENTS_KEY, ids.slice(0, 40));
}

export function loadLastSourceId(): string | null {
  try {
    return localStorage.getItem(LAST_SOURCE_KEY);
  } catch {
    return null;
  }
}

export function saveLastSourceId(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_SOURCE_KEY, id);
    else localStorage.removeItem(LAST_SOURCE_KEY);
  } catch {
    // Ignore
  }
}

export function loadLastChannelId(): string | null {
  try {
    return localStorage.getItem(LAST_CHANNEL_KEY);
  } catch {
    return null;
  }
}

export function saveLastChannelId(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_CHANNEL_KEY, id);
    else localStorage.removeItem(LAST_CHANNEL_KEY);
  } catch {
    // Ignore
  }
}

const PROGRESS_KEY = 'cabintv_progress_v1';

export function loadResumePosition(itemId: string): number {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const val = map[itemId];
    return typeof val === 'number' && Number.isFinite(val) && val > 10 ? val : 0;
  } catch {
    return 0;
  }
}

export function saveResumePosition(itemId: string, currentTime: number, duration: number): void {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return;
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    if (currentTime > 10 && currentTime < duration * 0.95) {
      map[itemId] = Math.floor(currentTime);
    } else if (currentTime >= duration * 0.95) {
      delete map[itemId];
    }
    // Keep last 200 items max to avoid localStorage bloat
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const k of keys.slice(0, keys.length - 200)) delete map[k];
    }
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Attempts to convert common Xtream /live/ MPEG-TS stream URLs to HLS (.m3u8)
 * so Chromium MSE / hls.js can play them natively with low CPU overhead.
 */
export function rewriteTsToM3u8(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8')) return url;
  // Pattern: https://host/live/user/pass/12345.ts or .../user/pass/12345
  if (/\.ts(\?.*)?$/i.test(url)) {
    return url.replace(/\.ts(\?.*)?$/i, '.m3u8$1');
  }
  return url;
}

export function applyCorsProxy(url: string, proxyPrefix: string): string {
  const cleanPrefix = proxyPrefix.trim();
  if (!cleanPrefix) return url;
  if (url.startsWith(cleanPrefix)) return url;
  if (cleanPrefix.includes('{url}')) {
    return cleanPrefix.replace('{url}', encodeURIComponent(url));
  }
  if (cleanPrefix.includes('?url=') || cleanPrefix.includes('&url=')) {
    return `${cleanPrefix}${encodeURIComponent(url)}`;
  }
  if (cleanPrefix.endsWith('=')) {
    return `${cleanPrefix}${encodeURIComponent(url)}`;
  }
  const base = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;
  return `${base}?url=${encodeURIComponent(url)}`;
}

export function isMixedContentUrl(url: string): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'https:' && /^http:\/\//i.test(url.trim());
}

const ADULT_WORD_RE =
  /\b(adult|adults|porn|porno|erotic|erotica|nsfw|sex|sexy|hentai|playboy|brazzers|hustler|penthouse|dorcel|redlight|vivid|bangbros|naughty|fetish|x-rated|xrated|onlyfans|camgirls?|private\s*tv|blue\s*hustler)\b/i;

const ADULT_MARKER_RE =
  /(?:^|[\s|:\-\[\(\/])(?:18\s*\+|21\s*\+|xxx|for\s+adults)(?:$|[\s|:\-\]\)\/])/i;

export function isAdultEntry(name: string, group: string): boolean {
  return (
    ADULT_WORD_RE.test(group) ||
    ADULT_MARKER_RE.test(group) ||
    ADULT_WORD_RE.test(name) ||
    ADULT_MARKER_RE.test(name)
  );
}

export function parseHiddenKeywords(raw: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const parts = raw.split(',');
  for (let i = 0; i < parts.length; i++) {
    const clean = parts[i].trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function matchesHiddenKeyword(
  keywords: string[],
  name: string,
  group: string
): boolean {
  if (keywords.length === 0) return false;
  const gLower = group.toLowerCase();
  const nLower = name.toLowerCase();
  for (let i = 0; i < keywords.length; i++) {
    const kw = keywords[i];
    if (gLower.includes(kw) || nLower.includes(kw)) return true;
  }
  return false;
}
