import { Channel, PlaylistSource, SeriesItem } from '../types/iptv';

const DB_NAME = 'cabintv_storage_v1';
const DB_VERSION = 2;
const STORE_SOURCES = 'sources';
const STORE_CHANNELS = 'channels';
const STORE_MOVIES = 'movies';
const STORE_SERIES = 'series';

// Lightweight in-memory fallback if IndexedDB is blocked in strict browsing modes
const memSources = new Map<string, PlaylistSource>();
const memChannels = new Map<string, Channel[]>();
const memMovies = new Map<string, Channel[]>();
const memSeries = new Map<string, SeriesItem[]>();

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
        if (!db.objectStoreNames.contains(STORE_MOVIES)) {
          db.createObjectStore(STORE_MOVIES, { keyPath: 'sourceId' });
        }
        if (!db.objectStoreNames.contains(STORE_SERIES)) {
          db.createObjectStore(STORE_SERIES, { keyPath: 'sourceId' });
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

export async function saveSourceLibrary(
  source: PlaylistSource,
  channels: Channel[],
  movies: Channel[] = [],
  series: SeriesItem[] = []
): Promise<void> {
  const db = await openDb();
  if (!db) {
    memSources.set(source.id, source);
    memChannels.set(source.id, channels);
    memMovies.set(source.id, movies);
    memSeries.set(source.id, series);
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [STORE_SOURCES, STORE_CHANNELS, STORE_MOVIES, STORE_SERIES],
      'readwrite'
    );
    tx.objectStore(STORE_SOURCES).put(source);
    tx.objectStore(STORE_CHANNELS).put({ sourceId: source.id, channels });
    tx.objectStore(STORE_MOVIES).put({ sourceId: source.id, items: movies });
    tx.objectStore(STORE_SERIES).put({ sourceId: source.id, items: series });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save playlist locally.'));
  });
}

export async function getChannelsForSource(sourceId: string): Promise<Channel[]> {
  const db = await openDb();
  if (!db) return memChannels.get(sourceId) || [];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_CHANNELS, 'readonly');
    const req = tx.objectStore(STORE_CHANNELS).get(sourceId);
    req.onsuccess = () => {
      const record = req.result as { sourceId: string; channels: Channel[] } | undefined;
      resolve(record?.channels || []);
    };
    req.onerror = () => resolve([]);
  });
}

export async function getMoviesForSource(sourceId: string): Promise<Channel[]> {
  const db = await openDb();
  if (!db) return memMovies.get(sourceId) || [];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_MOVIES, 'readonly');
    const req = tx.objectStore(STORE_MOVIES).get(sourceId);
    req.onsuccess = () => {
      const record = req.result as { sourceId: string; items: Channel[] } | undefined;
      resolve(record?.items || []);
    };
    req.onerror = () => resolve([]);
  });
}

export async function getSeriesForSource(sourceId: string): Promise<SeriesItem[]> {
  const db = await openDb();
  if (!db) return memSeries.get(sourceId) || [];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SERIES, 'readonly');
    const req = tx.objectStore(STORE_SERIES).get(sourceId);
    req.onsuccess = () => {
      const record = req.result as { sourceId: string; items: SeriesItem[] } | undefined;
      resolve(record?.items || []);
    };
    req.onerror = () => resolve([]);
  });
}

export async function deleteSource(sourceId: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    memSources.delete(sourceId);
    memChannels.delete(sourceId);
    memMovies.delete(sourceId);
    memSeries.delete(sourceId);
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(
      [STORE_SOURCES, STORE_CHANNELS, STORE_MOVIES, STORE_SERIES],
      'readwrite'
    );
    tx.objectStore(STORE_SOURCES).delete(sourceId);
    tx.objectStore(STORE_CHANNELS).delete(sourceId);
    tx.objectStore(STORE_MOVIES).delete(sourceId);
    tx.objectStore(STORE_SERIES).delete(sourceId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function saveSourceMetadata(source: PlaylistSource): Promise<void> {
  const db = await openDb();
  if (!db) {
    memSources.set(source.id, source);
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SOURCES, 'readwrite');
    tx.objectStore(STORE_SOURCES).put(source);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to update playlist.'));
  });
}
