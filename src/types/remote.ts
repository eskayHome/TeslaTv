import { AppView, MediaKind, PlaybackStats } from './iptv';

export type ActiveTransport = 'relay' | 'p2p';
export type RemoteConnectionStatus =
  | 'idle'
  | 'connecting-relay'
  | 'connecting-p2p'
  | 'waiting-approval'
  | 'ready'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type RemoteTab = 'remote' | 'live' | 'movies' | 'series' | 'groups';

export interface RemoteCatalogItem {
  id: string;
  num: number;
  name: string;
  group: string;
  logo?: string;
  kind: MediaKind;
  isFavorite: boolean;
  year?: string;
  rating?: string;
  season?: number;
  episodeNum?: number;
  durationSec?: number;
}

export interface RemoteGroupItem {
  name: string;
  kind: MediaKind;
  count: number;
  isFavorite: boolean;
  isHidden: boolean;
  isKeywordHidden: boolean;
}

export interface RemotePlaybackSnapshot {
  activeView: AppView;
  mediaKind: MediaKind | 'none';
  itemId: string | null;
  num: number | null;
  title: string;
  group: string;
  logo?: string;
  isPlaying: boolean;
  playbackState: PlaybackStats['state'];
  isMuted: boolean;
  volume: number;
  currentTime: number;
  duration: number;
  isLive: boolean;
  isTheater: boolean;
  isFavorite: boolean;
  sourceName: string;
  counts: {
    live: number;
    movies: number;
    series: number;
  };
  activeGroupFilter: string;
  disableLogos: boolean;
  allowWatchOnPhone: boolean;
  updatedAt: number;
}

export interface RemoteClientInfo {
  clientId: string;
  deviceLabel: string;
  connectedAt: number;
  transport: ActiveTransport;
}

export interface PendingPairRequest {
  requestId: string;
  clientId: string;
  deviceLabel: string;
  requestedAt: number;
  transport: ActiveTransport;
}

export type RemoteCatalogScope = 'all' | 'favorites' | 'recent';

export interface CatalogQueryPayload {
  requestId: string;
  kind: MediaKind;
  scope?: RemoteCatalogScope;
  group?: string;
  search?: string;
  offset: number;
  limit: number;
}

export interface GroupsQueryPayload {
  requestId: string;
  kind: 'all' | MediaKind;
  search?: string;
  offset: number;
  limit: number;
}

export type RemoteCommand =
  | { commandId: string; type: 'playback:toggle' }
  | { commandId: string; type: 'playback:play' }
  | { commandId: string; type: 'playback:pause' }
  | { commandId: string; type: 'playback:seek'; seconds: number }
  | { commandId: string; type: 'playback:skip'; deltaSeconds: number }
  | { commandId: string; type: 'volume:set'; volume: number }
  | { commandId: string; type: 'volume:mute'; muted?: boolean }
  | { commandId: string; type: 'channel:prev' }
  | { commandId: string; type: 'channel:next' }
  | { commandId: string; type: 'ui:theater'; enabled?: boolean }
  | { commandId: string; type: 'ui:back' }
  | {
      commandId: string;
      type: 'item:play';
      kind: MediaKind;
      itemId: string;
      group?: string;
      scope?: RemoteCatalogScope;
      search?: string;
      startTimeSec?: number;
    }
  | {
      commandId: string;
      type: 'episode:play';
      seriesId: string;
      episodeId: string;
      startTimeSec?: number;
    }
  | {
      commandId: string;
      type: 'favorite:toggle';
      target: 'item' | 'group';
      id: string;
    }
  | {
      commandId: string;
      type: 'group:visibility';
      group: string;
      hidden?: boolean;
    };

export type RemoteCommandPayload = RemoteCommand extends infer T
  ? T extends RemoteCommand
    ? Omit<T, 'commandId'>
    : never
  : never;

export type ClientToHostMessage =
  | {
      type: 'pair:request';
      clientId: string;
      code: string;
      deviceLabel: string;
      sessionToken?: string;
    }
  | {
      type: 'state:request';
      sessionToken: string;
    }
  | {
      type: 'command';
      sessionToken: string;
      command: RemoteCommand;
    }
  | {
      type: 'catalog:query';
      sessionToken: string;
      payload: CatalogQueryPayload;
    }
  | {
      type: 'groups:query';
      sessionToken: string;
      payload: GroupsQueryPayload;
    }
  | {
      type: 'series:episodes';
      sessionToken: string;
      requestId: string;
      seriesId: string;
    }
  | {
      type: 'stream:request';
      sessionToken: string;
      requestId: string;
      kind: MediaKind;
      itemId: string;
      seriesId?: string;
      stopHost?: boolean;
    }
  | {
      type: 'pair:bye';
      sessionToken?: string;
    };

export type HostToClientMessage =
  | {
      type: 'pair:pending';
      requestId: string;
    }
  | {
      type: 'pair:approved';
      sessionToken: string;
      snapshot: RemotePlaybackSnapshot;
    }
  | {
      type: 'pair:rejected';
      reason: 'invalid-code' | 'expired-code' | 'denied' | 'revoked';
      message: string;
    }
  | {
      type: 'state:snapshot';
      snapshot: RemotePlaybackSnapshot;
    }
  | {
      type: 'catalog:result';
      requestId: string;
      kind: MediaKind;
      items: RemoteCatalogItem[];
      total: number;
      groups: string[];
      offset: number;
    }
  | {
      type: 'groups:result';
      requestId: string;
      items: RemoteGroupItem[];
      total: number;
      favoriteCount: number;
      hiddenCount: number;
      offset: number;
    }
  | {
      type: 'series:episodes:result';
      requestId: string;
      seriesId: string;
      seriesName: string;
      seasons: number[];
      episodes: RemoteCatalogItem[];
      error?: string;
    }
  | {
      type: 'command:ack';
      commandId: string;
      ok: boolean;
      error?: string;
    }
  | {
      type: 'host:bye';
      reason: 'closed' | 'disconnected' | 'rotated';
    }
  | {
      type: 'stream:grant';
      requestId: string;
      stream: PhoneStreamGrant;
    }
  | {
      type: 'stream:denied';
      requestId: string;
      message: string;
    }
  | {
      type: 'stream:revoked';
      reason: string;
    };

export interface PhoneStreamGrant {
  itemId: string;
  seriesId?: string;
  kind: MediaKind;
  num: number;
  name: string;
  group: string;
  logo?: string;
  url: string;
  isHls: boolean;
  isTs: boolean;
  corsProxyUrl?: string;
  convertTsToM3u8: boolean;
  startTimeSec: number;
  disableLogos: boolean;
}
