import { Channel, PlaylistSource } from '../types/iptv';

const DB_NAME = 'cabintv_storage_v1';
const DB_VERSION = 1;
const STORE_SOURCES = 'sources';
const STORE_CHANNELS = 'channels';

// Lightweight in-memory fallback if IndexedDB is blocked in strict browsing modes
const memSources = new Map<string, PlaylistSource>();
const memChannels = new Map<string, Channel[]>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SOURCES)) {
          db.createObjectStore(STORE_SOURCES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_CHANNELS)) {
          db.createObjectStore(STORE_CHANNELS, { keyPath: 'sourceId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function getAllSources(): Promise<PlaylistSource[]> {
  const db = await openDb();
  if (!db) {
    return Array.from(memSources.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SOURCES, 'readonly');
    const store = tx.objectStore(STORE_SOURCES);
    const req = store.getAll();
    req.onsuccess = () => {
      const list = (req.result as PlaylistSource[]) || [];
      resolve(list.sort((a, b) => b.updatedAt - a.updatedAt));
    };
    req.onerror = () => resolve([]);
  });
}

export async function saveSourceWithChannels(
  source: PlaylistSource,
  channels: Channel[]
): Promise<void> {
  const db = await openDb();
  if (!db) {
    memSources.set(source.id, source);
    memChannels.set(source.id, channels);
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_SOURCES, STORE_CHANNELS], 'readwrite');
    tx.objectStore(STORE_SOURCES).put(source);
    tx.objectStore(STORE_CHANNELS).put({ sourceId: source.id, channels });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save playlist locally.'));
  });
}

export async function getChannelsForSource(sourceId: string): Promise<Channel[]> {
  const db = await openDb();
  if (!db) {
    return memChannels.get(sourceId) || [];
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_CHANNELS, 'readonly');
    const store = tx.objectStore(STORE_CHANNELS);
    const req = store.get(sourceId);
    req.onsuccess = () => {
      const record = req.result as { sourceId: string; channels: Channel[] } | undefined;
      resolve(record?.channels || []);
    };
    req.onerror = () => resolve([]);
  });
}

export async function deleteSource(sourceId: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    memSources.delete(sourceId);
    memChannels.delete(sourceId);
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction([STORE_SOURCES, STORE_CHANNELS], 'readwrite');
    tx.objectStore(STORE_SOURCES).delete(sourceId);
    tx.objectStore(STORE_CHANNELS).delete(sourceId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}
