export type SourceType = 'm3u-file' | 'm3u-url' | 'm3u-text' | 'xtream' | 'test-streams';
export type MediaKind = 'live' | 'movie' | 'series';

export interface Channel {
  id: string;
  sourceId: string;
  num: number;
  name: string;
  group: string;
  logo?: string;
  url: string;
  tvgId?: string;
  isHls: boolean;
  isTs: boolean;
  kind?: MediaKind;
  containerExt?: string;
  rating?: string;
  year?: string;
  plot?: string;
  durationSec?: number;
  seriesId?: string;
  season?: number;
  episodeNum?: number;
}

export interface SeriesItem {
  id: string;
  sourceId: string;
  seriesId: string;
  name: string;
  group: string;
  cover?: string;
  plot?: string;
  rating?: string;
  releaseDate?: string;
  cast?: string;
  genre?: string;
  /** Pre-populated episodes for M3U playlists; loaded on demand for Xtream. */
  episodes?: Channel[];
}

export interface XtreamAccountInfo {
  status: string;
  expDate: string | null;
  activeCons: number;
  maxConnections: number;
  isTrial: boolean;
}

export interface PlaylistSource {
  id: string;
  name: string;
  type: SourceType;
  channelCount: number;
  groupCount: number;
  movieCount?: number;
  seriesCount?: number;
  updatedAt: number;
  /** Original remote URL for m3u-url sources (used for refresh). */
  url?: string;
  /** Xtream credentials stored locally in IndexedDB on this device only. */
  xtream?: {
    serverUrl: string;
    username: string;
    password: string;
    outputFormat: 'm3u8' | 'ts';
    account?: XtreamAccountInfo;
  };
  useCorsProxy?: boolean;
}

export type BufferProfile = 'intel-smooth' | 'fast-zap' | 'stability-max';
export type ResolutionCap = 'auto' | '480' | '720' | '1080';
export type DecoderMode = 'hlsjs' | 'native';
export type AspectMode = 'contain' | 'cover';
export type AppView = 'live' | 'movies' | 'series' | 'sources' | 'tuning';

export interface PlayerSettings {
  bufferProfile: BufferProfile;
  resolutionCap: ResolutionCap;
  decoderMode: DecoderMode;
  aspectMode: AspectMode;
  autoReconnect: boolean;
  convertTsToM3u8: boolean;
  disableLogos: boolean;
  useWebWorker: boolean;
  corsProxyUrl: string;
  volume: number;
  muted: boolean;
  autoHideControls: boolean;
  showLiveMetrics: boolean;
  hideAdultContent: boolean;
  hiddenKeywords: string;
  hiddenGroups: string[];
  favoriteGroups: string[];
  remoteRequireApproval: boolean;
  remoteRelayUrl: string;
  remoteAllowWatchOnPhone: boolean;
}

export interface GroupSummary {
  name: string;
  kind: MediaKind;
  count: number;
}

export interface PlaybackStats {
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'reconnecting' | 'error';
  width: number;
  height: number;
  bufferSeconds: number;
  bandwidthMbps: number;
  droppedFrames: number;
  engine: 'hls.js' | 'mpegts.js' | 'native' | 'none';
  latencyMode: string;
  errorMessage: string | null;
  reconnectAttempt: number;
  isLive: boolean;
  currentTime: number;
  duration: number;
  levels: Array<{ index: number; height: number; bitrate: number }>;
  activeLevel: number;
  autoLevel: boolean;
}
