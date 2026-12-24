export type SourceType = 'm3u-file' | 'm3u-url' | 'm3u-text' | 'xtream' | 'test-streams';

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
export type AppView = 'live' | 'sources' | 'tuning';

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
}

export interface PlaybackStats {
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'reconnecting' | 'error';
  width: number;
  height: number;
  bufferSeconds: number;
  bandwidthMbps: number;
  droppedFrames: number;
  engine: 'hls.js' | 'native' | 'none';
  latencyMode: string;
  errorMessage: string | null;
  reconnectAttempt: number;
  isLive: boolean;
  levels: Array<{ index: number; height: number; bitrate: number }>;
  activeLevel: number;
  autoLevel: boolean;
}
