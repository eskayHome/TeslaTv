import type Peer from 'peerjs';
import type { DataConnection } from 'peerjs';
import type {
  ActiveTransport,
  ClientToHostMessage,
  HostToClientMessage,
} from '../types/remote';

export const PAIRING_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const REMOTE_CLIENT_STORAGE_KEY = 'cabintv_remote_client_v1';

export interface RemoteClientPrefs {
  clientId: string;
  deviceLabel: string;
  relayUrl: string;
  lastSessionToken?: string;
  lastCode?: string;
}

/** Cryptographically secure 6-digit numeric pairing code. */
export function generatePairingCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1_000_000).padStart(6, '0');
}

/** Cryptographically secure hex token for session tokens, command IDs, and request IDs. */
export function generateToken(byteLength = 12): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/** Fast deterministic hash mixing code into a collision-resistant room/peer ID. */
function mixCodeHex(code: string, salt: string): string {
  const input = `${salt}:${code.trim()}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function deriveRoomId(code: string): string {
  return `ttv_${mixCodeHex(code, 'teslatv-room-v1')}`;
}

export function deriveHostPeerId(code: string): string {
  return `teslatv-h-${mixCodeHex(code, 'teslatv-peer-v1')}`;
}

/**
 * Converts a user's Cloudflare Worker URL (e.g. https://my-proxy.workers.dev/?url=)
 * into the WebSocket relay endpoint (wss://my-proxy.workers.dev/remote-ws).
 */
export function normalizeRelayWsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const protocol =
      parsed.protocol === 'ws:' || parsed.protocol === 'wss:'
        ? parsed.protocol
        : parsed.protocol === 'http:'
          ? 'ws:'
          : parsed.protocol === 'https:'
            ? 'wss:'
            : null;
    if (!protocol) return null;
    return `${protocol}//${parsed.host}/remote-ws`;
  } catch {
    return null;
  }
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Mobile Browser';
  const ua = navigator.userAgent || '';
  let os = 'Device';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Macintosh/i.test(ua)) os = 'Mac';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/CriOS|Chrome/i.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';
  return `${os} · ${browser}`;
}

export function loadRemoteClientPrefs(): RemoteClientPrefs {
  try {
    const raw = localStorage.getItem(REMOTE_CLIENT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RemoteClientPrefs>;
      return {
        clientId: typeof parsed.clientId === 'string' && parsed.clientId ? parsed.clientId : generateToken(8),
        deviceLabel: typeof parsed.deviceLabel === 'string' && parsed.deviceLabel ? parsed.deviceLabel : detectDeviceLabel(),
        relayUrl: typeof parsed.relayUrl === 'string' ? parsed.relayUrl : '',
        lastSessionToken: typeof parsed.lastSessionToken === 'string' ? parsed.lastSessionToken : undefined,
        lastCode: typeof parsed.lastCode === 'string' ? parsed.lastCode : undefined,
      };
    }
  } catch {
    // Ignore storage errors
  }
  const fresh: RemoteClientPrefs = {
    clientId: generateToken(8),
    deviceLabel: detectDeviceLabel(),
    relayUrl: '',
  };
  saveRemoteClientPrefs(fresh);
  return fresh;
}

export function saveRemoteClientPrefs(prefs: RemoteClientPrefs): void {
  try {
    localStorage.setItem(REMOTE_CLIENT_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

export function buildRemoteShareUrl(code: string, relayUrl?: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('remote', '1');
  url.searchParams.set('code', code);
  const cleanRelay = (relayUrl || '').trim();
  if (cleanRelay) {
    url.searchParams.set('relay', cleanRelay);
  }
  return url.toString();
}

export function parseRemoteParamsFromUrl(): {
  isRemote: boolean;
  code: string;
  relay: string;
} {
  if (typeof window === 'undefined') {
    return { isRemote: false, code: '', relay: '' };
  }
  const params = new URLSearchParams(window.location.search);
  const isRemote = params.get('remote') === '1' || window.location.hash.startsWith('#/remote');
  const rawCode = params.get('code') || '';
  const code = rawCode.replace(/\D/g, '').slice(0, 6);
  const relay = params.get('relay') || '';
  return { isRemote, code, relay };
}

interface RelayEnvelope {
  _from?: string;
  _to?: string;
  _sys?: 'host_offline' | 'peer_left';
  body?: unknown;
}

export interface HostTransportController {
  readonly transport: ActiveTransport | null;
  sendTo: (connKey: string, message: HostToClientMessage) => void;
  broadcast: (message: HostToClientMessage, connKeys?: string[]) => void;
  closeClient: (connKey: string) => void;
  destroy: () => void;
}

export interface CreateHostTransportOptions {
  code: string;
  relayUrl: string;
  onStatus: (status: {
    phase: 'connecting-relay' | 'connecting-p2p' | 'ready' | 'error';
    transport: ActiveTransport | null;
    note?: string;
  }) => void;
  onMessage: (connKey: string, msg: ClientToHostMessage, transport: ActiveTransport) => void;
  onClientDisconnect: (connKey: string) => void;
}

export function createHostTransport(options: CreateHostTransportOptions): HostTransportController {
  let destroyed = false;
  let activeTransport: ActiveTransport | null = null;
  let ws: WebSocket | null = null;
  let wsTimer: number | null = null;
  let wsPingTimer: number | null = null;
  let peer: Peer | null = null;
  const peerConns = new Map<string, DataConnection>();
  const relayClientIds = new Set<string>();

  const clearWsTimers = () => {
    if (wsTimer !== null) {
      window.clearTimeout(wsTimer);
      wsTimer = null;
    }
    if (wsPingTimer !== null) {
      window.clearInterval(wsPingTimer);
      wsPingTimer = null;
    }
  };

  const startPeerFallback = async (reason?: string) => {
    if (destroyed) return;
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }
    clearWsTimers();
    options.onStatus({
      phase: 'connecting-p2p',
      transport: null,
      note: reason,
    });
    try {
      const mod = await import('peerjs');
      if (destroyed) return;
      const PeerCtor = mod.default || mod.Peer;
      const hostPeerId = deriveHostPeerId(options.code);
      const nextPeer = new PeerCtor(hostPeerId, {
        debug: 0,
        secure: true,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      peer = nextPeer;

      nextPeer.on('open', () => {
        if (destroyed) return;
        activeTransport = 'p2p';
        options.onStatus({
          phase: 'ready',
          transport: 'p2p',
          note: reason,
        });
      });

      nextPeer.on('connection', (conn: DataConnection) => {
        if (destroyed) {
          conn.close();
          return;
        }
        const key = `p2p:${conn.peer}:${conn.connectionId || generateToken(4)}`;
        peerConns.set(key, conn);

        conn.on('data', (raw: unknown) => {
          if (destroyed) return;
          if (raw && typeof raw === 'object' && 'type' in raw) {
            options.onMessage(key, raw as ClientToHostMessage, 'p2p');
          } else if (typeof raw === 'string') {
            try {
              const parsed = JSON.parse(raw) as ClientToHostMessage;
              if (parsed && typeof parsed.type === 'string') {
                options.onMessage(key, parsed, 'p2p');
              }
            } catch {
              // Ignore malformed JSON
            }
          }
        });

        const handleClose = () => {
          if (peerConns.delete(key)) {
            options.onClientDisconnect(key);
          }
        };
        conn.on('close', handleClose);
        conn.on('error', handleClose);
      });

      nextPeer.on('error', (err: { type?: string; message?: string }) => {
        if (destroyed) return;
        if (err?.type === 'unavailable-id') {
          options.onStatus({
            phase: 'error',
            transport: null,
            note: 'This code is already in use. Tap New Code to generate a fresh one.',
          });
          return;
        }
        options.onStatus({
          phase: 'error',
          transport: null,
          note: err?.message || 'Could not start remote listener.',
        });
      });
    } catch {
      if (destroyed) return;
      options.onStatus({
        phase: 'error',
        transport: null,
        note: 'Unable to load direct P2P module.',
      });
    }
  };

  const wsEndpoint = normalizeRelayWsUrl(options.relayUrl);
  if (wsEndpoint) {
    options.onStatus({ phase: 'connecting-relay', transport: null });
    const roomId = deriveRoomId(options.code);
    const fullUrl = `${wsEndpoint}?room=${encodeURIComponent(roomId)}&role=host`;
    let settled = false;

    try {
      const socket = new WebSocket(fullUrl);
      ws = socket;

      wsTimer = window.setTimeout(() => {
        if (settled || destroyed) return;
        settled = true;
        try {
          socket.close();
        } catch {
          // Ignore
        }
        void startPeerFallback('Relay timed out — using direct P2P');
      }, 4500);

      socket.onopen = () => {
        if (destroyed) return;
        settled = true;
        clearWsTimers();
        activeTransport = 'relay';
        options.onStatus({ phase: 'ready', transport: 'relay' });
        wsPingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            try {
              socket.send(JSON.stringify({ _sys: 'ping' }));
            } catch {
              // Ignore
            }
          }
        }, 25000);
      };

      socket.onmessage = (evt) => {
        if (destroyed || typeof evt.data !== 'string') return;
        try {
          const env = JSON.parse(evt.data) as RelayEnvelope;
          if (env._sys === 'peer_left' && env._from) {
            const key = `relay:${env._from}`;
            relayClientIds.delete(key);
            options.onClientDisconnect(key);
            return;
          }
          if (env._from && env.body && typeof env.body === 'object' && 'type' in env.body) {
            const key = `relay:${env._from}`;
            relayClientIds.add(key);
            options.onMessage(key, env.body as ClientToHostMessage, 'relay');
          }
        } catch {
          // Ignore malformed relay frame
        }
      };

      socket.onerror = () => {
        if (destroyed || settled) return;
        settled = true;
        clearWsTimers();
        void startPeerFallback('Relay unavailable — using direct P2P');
      };

      socket.onclose = () => {
        if (destroyed) return;
        clearWsTimers();
        if (!settled) {
          settled = true;
          void startPeerFallback('Relay closed — using direct P2P');
        }
      };
    } catch {
      void startPeerFallback('Relay failed — using direct P2P');
    }
  } else {
    void startPeerFallback();
  }

  const sendTo = (connKey: string, message: HostToClientMessage) => {
    if (destroyed) return;
    if (connKey.startsWith('p2p:')) {
      const conn = peerConns.get(connKey);
      if (conn && conn.open) {
        try {
          conn.send(message);
        } catch {
          // Ignore send failure on closing socket
        }
      }
      return;
    }
    if (connKey.startsWith('relay:') && ws && ws.readyState === WebSocket.OPEN) {
      const targetId = connKey.slice('relay:'.length);
      try {
        ws.send(JSON.stringify({ _to: targetId, body: message }));
      } catch {
        // Ignore
      }
    }
  };

  const broadcast = (message: HostToClientMessage, connKeys?: string[]) => {
    const targets =
      connKeys || [...Array.from(peerConns.keys()), ...Array.from(relayClientIds)];
    for (let i = 0; i < targets.length; i++) {
      sendTo(targets[i], message);
    }
  };

  const closeClient = (connKey: string) => {
    if (connKey.startsWith('p2p:')) {
      const conn = peerConns.get(connKey);
      if (conn) {
        peerConns.delete(connKey);
        try {
          conn.close();
        } catch {
          // Ignore
        }
      }
    } else {
      relayClientIds.delete(connKey);
    }
  };

  const destroy = () => {
    destroyed = true;
    clearWsTimers();
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }
    peerConns.forEach((conn) => {
      try {
        conn.close();
      } catch {
        // Ignore
      }
    });
    peerConns.clear();
    relayClientIds.clear();
    if (peer) {
      try {
        peer.destroy();
      } catch {
        // Ignore
      }
      peer = null;
    }
    activeTransport = null;
  };

  return {
    get transport() {
      return activeTransport;
    },
    sendTo,
    broadcast,
    closeClient,
    destroy,
  };
}

export interface ClientTransportController {
  readonly transport: ActiveTransport | null;
  send: (message: ClientToHostMessage) => boolean;
  destroy: () => void;
}

export interface CreateClientTransportOptions {
  code: string;
  clientId: string;
  relayUrl: string;
  onStatus: (status: {
    phase: 'connecting-relay' | 'connecting-p2p' | 'open' | 'closed' | 'error';
    transport: ActiveTransport | null;
    note?: string;
  }) => void;
  onMessage: (msg: HostToClientMessage) => void;
}

export function createClientTransport(
  options: CreateClientTransportOptions
): ClientTransportController {
  let destroyed = false;
  let activeTransport: ActiveTransport | null = null;
  let ws: WebSocket | null = null;
  let wsTimer: number | null = null;
  let wsPingTimer: number | null = null;
  let peer: Peer | null = null;
  let conn: DataConnection | null = null;
  let peerTimer: number | null = null;

  const clearTimers = () => {
    if (wsTimer !== null) {
      window.clearTimeout(wsTimer);
      wsTimer = null;
    }
    if (wsPingTimer !== null) {
      window.clearInterval(wsPingTimer);
      wsPingTimer = null;
    }
    if (peerTimer !== null) {
      window.clearTimeout(peerTimer);
      peerTimer = null;
    }
  };

  const startPeerFallback = async (reason?: string) => {
    if (destroyed) return;
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }
    clearTimers();
    options.onStatus({
      phase: 'connecting-p2p',
      transport: null,
      note: reason,
    });

    try {
      const mod = await import('peerjs');
      if (destroyed) return;
      const PeerCtor = mod.default || mod.Peer;
      const nextPeer = new PeerCtor({
        debug: 0,
        secure: true,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      peer = nextPeer;
      let opened = false;

      peerTimer = window.setTimeout(() => {
        if (!opened && !destroyed) {
          options.onStatus({
            phase: 'error',
            transport: null,
            note: 'Could not reach the browser player. Verify the 6-digit code and keep the Remote dialog open on screen.',
          });
        }
      }, 12000);

      nextPeer.on('open', () => {
        if (destroyed) return;
        const targetId = deriveHostPeerId(options.code);
        const dc = nextPeer.connect(targetId, { reliable: true, serialization: 'json' });
        conn = dc;

        dc.on('open', () => {
          if (destroyed) return;
          opened = true;
          clearTimers();
          activeTransport = 'p2p';
          options.onStatus({ phase: 'open', transport: 'p2p', note: reason });
        });

        dc.on('data', (raw: unknown) => {
          if (destroyed) return;
          if (raw && typeof raw === 'object' && 'type' in raw) {
            options.onMessage(raw as HostToClientMessage);
          } else if (typeof raw === 'string') {
            try {
              const parsed = JSON.parse(raw) as HostToClientMessage;
              if (parsed && typeof parsed.type === 'string') {
                options.onMessage(parsed);
              }
            } catch {
              // Ignore
            }
          }
        });

        dc.on('close', () => {
          if (destroyed) return;
          clearTimers();
          activeTransport = null;
          options.onStatus({ phase: 'closed', transport: null });
        });

        dc.on('error', () => {
          if (destroyed || opened) return;
          clearTimers();
          options.onStatus({
            phase: 'error',
            transport: null,
            note: 'Direct connection failed. If on cellular LTE/5G, configure your Cloudflare Worker relay in Tuning.',
          });
        });
      });

      nextPeer.on('error', (err: { type?: string }) => {
        if (destroyed || opened) return;
        clearTimers();
        if (err?.type === 'peer-unavailable') {
          options.onStatus({
            phase: 'error',
            transport: null,
            note: 'No active player found for this code. Check the code and ensure Remote is open on the browser.',
          });
        } else {
          options.onStatus({
            phase: 'error',
            transport: null,
            note: 'Direct peer connection unavailable. Check your internet connection or use the Cloudflare Relay.',
          });
        }
      });
    } catch {
      if (destroyed) return;
      options.onStatus({
        phase: 'error',
        transport: null,
        note: 'Unable to load direct connection library.',
      });
    }
  };

  const wsEndpoint = normalizeRelayWsUrl(options.relayUrl);
  if (wsEndpoint) {
    options.onStatus({ phase: 'connecting-relay', transport: null });
    const roomId = deriveRoomId(options.code);
    const fullUrl = `${wsEndpoint}?room=${encodeURIComponent(roomId)}&role=client&cid=${encodeURIComponent(options.clientId)}`;
    let settled = false;

    try {
      const socket = new WebSocket(fullUrl);
      ws = socket;

      wsTimer = window.setTimeout(() => {
        if (settled || destroyed) return;
        settled = true;
        try {
          socket.close();
        } catch {
          // Ignore
        }
        void startPeerFallback('Relay unreachable — trying direct P2P');
      }, 4500);

      socket.onopen = () => {
        if (destroyed) return;
        settled = true;
        clearTimers();
        activeTransport = 'relay';
        options.onStatus({ phase: 'open', transport: 'relay' });
        wsPingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            try {
              socket.send(JSON.stringify({ _sys: 'ping' }));
            } catch {
              // Ignore
            }
          }
        }, 25000);
      };

      socket.onmessage = (evt) => {
        if (destroyed || typeof evt.data !== 'string') return;
        try {
          const env = JSON.parse(evt.data) as RelayEnvelope;
          if (env._sys === 'host_offline') {
            settled = true;
            clearTimers();
            void startPeerFallback('Host not on relay — trying direct P2P');
            return;
          }
          if (env.body && typeof env.body === 'object' && 'type' in env.body) {
            options.onMessage(env.body as HostToClientMessage);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      socket.onerror = () => {
        if (destroyed || settled) return;
        settled = true;
        clearTimers();
        void startPeerFallback('Relay unavailable — trying direct P2P');
      };

      socket.onclose = () => {
        if (destroyed) return;
        clearTimers();
        if (!settled) {
          settled = true;
          void startPeerFallback('Relay unavailable — trying direct P2P');
        } else {
          activeTransport = null;
          options.onStatus({ phase: 'closed', transport: null });
        }
      };
    } catch {
      void startPeerFallback('Relay error — trying direct P2P');
    }
  } else {
    void startPeerFallback();
  }

  const send = (message: ClientToHostMessage): boolean => {
    if (destroyed) return false;
    if (activeTransport === 'relay' && ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ _from: options.clientId, body: message }));
        return true;
      } catch {
        return false;
      }
    }
    if (activeTransport === 'p2p' && conn && conn.open) {
      try {
        conn.send(message);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const destroy = () => {
    destroyed = true;
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }
    if (conn) {
      try {
        conn.close();
      } catch {
        // Ignore
      }
      conn = null;
    }
    if (peer) {
      try {
        peer.destroy();
      } catch {
        // Ignore
      }
      peer = null;
    }
    activeTransport = null;
  };

  return {
    get transport() {
      return activeTransport;
    },
    send,
    destroy,
  };
}

/**
 * Upgraded Cloudflare Worker + Durable Object script that powers BOTH:
 * 1) The existing CORS / HTTPS IPTV stream proxy (/?url=...)
 * 2) The /remote-ws WebSocket room relay for LTE/5G phone-to-car pairing.
 */
export const WORKER_RELAY_SNIPPET = `export class RemoteRoom {
  constructor(state) {
    this.state = state;
    this.host = null;
    this.clients = new Map();
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const url = new URL(request.url);
    const role = url.searchParams.get("role");
    const cid = (url.searchParams.get("cid") || "").slice(0, 32);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    if (role === "host") {
      if (this.host) {
        try { this.host.close(1000, "replaced"); } catch {}
      }
      this.host = server;
      server.addEventListener("message", (evt) => {
        if (typeof evt.data !== "string" || evt.data.length > 131072) return;
        try {
          const env = JSON.parse(evt.data);
          if (env._sys === "ping") return;
          if (env._to) {
            const target = this.clients.get(env._to);
            if (target && target.readyState === 1) {
              target.send(JSON.stringify({ body: env.body }));
            }
          }
        } catch {}
      });
      const onClose = () => {
        if (this.host === server) this.host = null;
      };
      server.addEventListener("close", onClose);
      server.addEventListener("error", onClose);
    } else if (role === "client" && cid) {
      if (!this.host || this.host.readyState !== 1) {
        server.send(JSON.stringify({ _sys: "host_offline" }));
        server.close(1000, "host_offline");
        return new Response(null, { status: 101, webSocket: client });
      }
      const prev = this.clients.get(cid);
      if (prev) {
        try { prev.close(1000, "replaced"); } catch {}
      }
      this.clients.set(cid, server);
      server.addEventListener("message", (evt) => {
        if (typeof evt.data !== "string" || evt.data.length > 131072) return;
        try {
          const env = JSON.parse(evt.data);
          if (env._sys === "ping") return;
          if (this.host && this.host.readyState === 1) {
            this.host.send(JSON.stringify({ _from: cid, body: env.body }));
          }
        } catch {}
      });
      const onClose = () => {
        if (this.clients.get(cid) === server) {
          this.clients.delete(cid);
          if (this.host && this.host.readyState === 1) {
            try { this.host.send(JSON.stringify({ _sys: "peer_left", _from: cid })); } catch {}
          }
        }
      };
      server.addEventListener("close", onClose);
      server.addEventListener("error", onClose);
    } else {
      server.close(1008, "invalid_role");
    }

    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const reqUrl = new URL(request.url);

    // 1. Mobile Remote WebSocket room relay (requires REMOTE_ROOMS Durable Object binding)
    if (reqUrl.pathname === "/remote-ws") {
      if (!env.REMOTE_ROOMS) {
        return new Response("REMOTE_ROOMS Durable Object binding not configured", { status: 501 });
      }
      const room = reqUrl.searchParams.get("room") || "";
      if (!/^[a-zA-Z0-9_-]{8,48}$/.test(room)) {
        return new Response("Invalid room id", { status: 400 });
      }
      const id = env.REMOTE_ROOMS.idFromName(room);
      return env.REMOTE_ROOMS.get(id).fetch(request);
    }

    // 2. Existing CORS & HLS proxy for IPTV streams (/?url=...)
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Range, Content-Type",
        },
      });
    }
    const target = reqUrl.searchParams.get("url");
    if (!target || !/^https?:\\/\\//i.test(target)) {
      return new Response("Missing valid url parameter", { status: 400 });
    }
    const headers = new Headers();
    const range = request.headers.get("Range");
    if (range) headers.set("Range", range);
    const upstream = await fetch(target, { headers, redirect: "follow" });
    const contentType = upstream.headers.get("Content-Type") || "";
    const outHeaders = new Headers();
    outHeaders.set("Access-Control-Allow-Origin", "*");
    outHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range");
    if (contentType) outHeaders.set("Content-Type", contentType);
    const rangeResp = upstream.headers.get("Content-Range");
    if (rangeResp) outHeaders.set("Content-Range", rangeResp);
    const len = upstream.headers.get("Content-Length");
    if (len) outHeaders.set("Content-Length", len);

    const isM3u8 = target.toLowerCase().includes(".m3u8") || contentType.includes("mpegurl");
    if (isM3u8) {
      const base = upstream.url || target;
      const origin = reqUrl.origin + "/?url=";
      const text = await upstream.text();
      const rewritten = text
        .split(/\\r?\\n/)
        .map((line) => {
          const t = line.trim();
          if (!t || t.startsWith("#")) return line;
          const abs = new URL(t, base).href;
          return origin + encodeURIComponent(abs);
        })
        .join("\\n");
      outHeaders.delete("Content-Length");
      return new Response(rewritten, { status: upstream.status, headers: outHeaders });
    }
    return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
  },
};`;
