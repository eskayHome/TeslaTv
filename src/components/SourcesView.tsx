import { useState, useRef, type DragEvent, type ChangeEvent, type FormEvent } from 'react';
import {
  Upload,
  Link2,
  KeyRound,
  RefreshCw,
  Trash2,
  Check,
  PlayCircle,
  AlertCircle,
  FileText,
  Pencil,
  X,
} from 'lucide-react';
import { PlaylistSource, Channel, PlayerSettings, SeriesItem } from '../types/iptv';
import { parseM3uPlaylist } from '../lib/m3uParser';
import { fetchXtreamPlaylist, normalizeXtreamServer } from '../lib/xtreamClient';
import { applyCorsProxy, sanitizeHttpUrl } from '../lib/settings';

type ImportTab = 'file' | 'url' | 'xtream';

interface SourcesViewProps {
  sources: PlaylistSource[];
  activeSourceId: string | null;
  settings: PlayerSettings;
  onAddOrUpdateSource: (
    source: PlaylistSource,
    channels: Channel[],
    movies: Channel[],
    series: SeriesItem[],
    selectAfter?: boolean
  ) => Promise<void>;
  onUpdateSource: (source: PlaylistSource, reloadAfter?: boolean) => Promise<void>;
  onSelectSource: (sourceId: string) => void;
  onRefreshSource: (source: PlaylistSource) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onLoadTestStreams: () => Promise<void>;
}

function makeSourceId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function SourcesView({
  sources,
  activeSourceId,
  settings,
  onAddOrUpdateSource,
  onUpdateSource,
  onSelectSource,
  onRefreshSource,
  onDeleteSource,
  onLoadTestStreams,
}: SourcesViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<ImportTab>('file');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  // Inline edit state for saved playlists
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editServer, setEditServer] = useState('');
  const [editUser, setEditUser] = useState('');
  const [editPass, setEditPass] = useState('');
  const [editFormat, setEditFormat] = useState<'m3u8' | 'ts'>('m3u8');
  const [editUseProxy, setEditUseProxy] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // M3U File / Paste state
  const [fileNameLabel, setFileNameLabel] = useState('');

  // M3U URL / Raw text state
  const [urlName, setUrlName] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [rawText, setRawText] = useState('');
  const [useProxyForM3u, setUseProxyForM3u] = useState(Boolean(settings.corsProxyUrl.trim()));

  // Xtream Codes state
  const [xtName, setXtName] = useState('');
  const [xtServer, setXtServer] = useState('');
  const [xtUser, setXtUser] = useState('');
  const [xtPass, setXtPass] = useState('');
  const [xtFormat, setXtFormat] = useState<'m3u8' | 'ts'>('m3u8');
  const [xtUseProxy, setXtUseProxy] = useState(Boolean(settings.corsProxyUrl.trim()));

  const resetFeedback = () => {
    setErrorMsg(null);
    setStatusMsg(null);
  };

  const ingestM3uContent = async (
    text: string,
    sourceMeta: Omit<PlaylistSource, 'channelCount' | 'groupCount' | 'updatedAt'>
  ) => {
    setStatusMsg('Parsing channels locally...');
    // Yield one frame so status updates cleanly on Intel Atom
    await new Promise((r) => window.setTimeout(r, 16));
    const parsed = parseM3uPlaylist(text, sourceMeta.id);
    if (
      parsed.channels.length === 0 &&
      parsed.movies.length === 0 &&
      parsed.series.length === 0
    ) {
      throw new Error('No playable HTTP/HTTPS stream URLs were found in this playlist.');
    }
    const source: PlaylistSource = {
      ...sourceMeta,
      channelCount: parsed.channels.length,
      movieCount: parsed.movies.length,
      seriesCount: parsed.series.length,
      groupCount: parsed.groups.length,
      updatedAt: Date.now(),
    };
    await onAddOrUpdateSource(source, parsed.channels, parsed.movies, parsed.series, true);
  };

  const handleFileObject = async (file: File) => {
    resetFeedback();
    setBusy(true);
    setStatusMsg(`Reading ${file.name}...`);
    try {
      const text = await file.text();
      const baseName = fileNameLabel.trim() || file.name.replace(/\.(m3u8?|txt)$/i, '');
      await ingestM3uContent(text, {
        id: makeSourceId('file'),
        name: baseName || 'Uploaded Playlist',
        type: 'm3u-file',
      });
      setFileNameLabel('');
      setStatusMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read playlist file.');
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFileObject(file);
    }
    e.target.value = '';
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileObject(file);
    }
  };

  const handleM3uUrlSubmit = async (e: FormEvent) => {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const trimmedUrl = m3uUrl.trim();
      const trimmedRaw = rawText.trim();

      if (trimmedUrl) {
        const valid = sanitizeHttpUrl(trimmedUrl);
        if (!valid) {
          throw new Error('Enter a valid http:// or https:// playlist URL.');
        }
        const fetchTarget =
          useProxyForM3u && settings.corsProxyUrl.trim()
            ? applyCorsProxy(valid, settings.corsProxyUrl.trim())
            : valid;

        setStatusMsg('Downloading playlist...');
        const res = await fetch(fetchTarget);
        if (!res.ok) {
          throw new Error(`Playlist request returned HTTP ${res.status}.`);
        }
        const text = await res.text();
        await ingestM3uContent(text, {
          id: makeSourceId('url'),
          name: urlName.trim() || new URL(valid).hostname,
          type: 'm3u-url',
          url: valid,
          useCorsProxy: useProxyForM3u,
        });
        setM3uUrl('');
        setUrlName('');
        setStatusMsg(null);
      } else if (trimmedRaw) {
        await ingestM3uContent(trimmedRaw, {
          id: makeSourceId('text'),
          name: urlName.trim() || 'Pasted Playlist',
          type: 'm3u-text',
        });
        setRawText('');
        setUrlName('');
        setStatusMsg(null);
      } else {
        throw new Error('Enter an M3U URL or paste playlist text below.');
      }
    } catch (err) {
      const message =
        err instanceof TypeError
          ? 'Could not fetch URL due to browser CORS or mixed HTTP/HTTPS blocking. Download the .m3u file and upload it, or configure a CORS proxy in Tuning.'
          : err instanceof Error
            ? err.message
            : 'Unable to load playlist.';
      setErrorMsg(message);
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const handleXtreamSubmit = async (e: FormEvent) => {
    e.preventDefault();
    resetFeedback();
    setBusy(true);
    try {
      const id = makeSourceId('xt');
      const result = await fetchXtreamPlaylist({
        serverUrl: xtServer,
        username: xtUser,
        password: xtPass,
        outputFormat: xtFormat,
        sourceId: id,
        corsProxyUrl: xtUseProxy ? settings.corsProxyUrl : undefined,
        onStatus: setStatusMsg,
      });

      const groupSet = new Set(result.channels.map((c) => c.group));
      const source: PlaylistSource = {
        id,
        name: xtName.trim() || new URL(result.serverUrl).hostname,
        type: 'xtream',
        channelCount: result.channels.length,
        movieCount: result.movies.length,
        seriesCount: result.series.length,
        groupCount: groupSet.size,
        updatedAt: Date.now(),
        useCorsProxy: xtUseProxy,
        xtream: {
          serverUrl: result.serverUrl,
          username: xtUser.trim(),
          password: xtPass.trim(),
          outputFormat: xtFormat,
          account: result.account,
        },
      };

      await onAddOrUpdateSource(source, result.channels, result.movies, result.series, true);
      setXtName('');
      setXtServer('');
      setXtUser('');
      setXtPass('');
      setStatusMsg(null);
    } catch (err) {
      const message =
        err instanceof TypeError
          ? 'Connection blocked by CORS or mixed HTTP/HTTPS policy. Use an HTTPS Xtream endpoint or configure a CORS proxy in Tuning.'
          : err instanceof Error
            ? err.message
            : 'Failed to connect Xtream Codes server.';
      setErrorMsg(message);
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshClick = async (src: PlaylistSource) => {
    resetFeedback();
    setRefreshingId(src.id);
    try {
      await onRefreshSource(src);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to refresh playlist.');
    } finally {
      setRefreshingId(null);
    }
  };

  const startEditing = (src: PlaylistSource) => {
    setEditingId(src.id);
    setEditError(null);
    setEditName(src.name);
    setEditUrl(src.url || '');
    setEditServer(src.xtream?.serverUrl || '');
    setEditUser(src.xtream?.username || '');
    setEditPass(src.xtream?.password || '');
    setEditFormat(src.xtream?.outputFormat || 'm3u8');
    setEditUseProxy(Boolean(src.useCorsProxy));
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = async (src: PlaylistSource, reloadAfter: boolean) => {
    setEditError(null);
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError('Enter a playlist name.');
      return;
    }

    let updated: PlaylistSource = {
      ...src,
      name: trimmedName,
      updatedAt: Date.now(),
    };

    if (src.type === 'm3u-url') {
      const validUrl = sanitizeHttpUrl(editUrl);
      if (!validUrl) {
        setEditError('Enter a valid http:// or https:// playlist URL.');
        return;
      }
      updated = { ...updated, url: validUrl, useCorsProxy: editUseProxy };
    } else if (src.type === 'xtream' && src.xtream) {
      let normalizedServer: string;
      try {
        normalizedServer = normalizeXtreamServer(editServer);
      } catch (err) {
        setEditError(err instanceof Error ? err.message : 'Invalid Xtream server URL.');
        return;
      }
      const user = editUser.trim();
      const pass = editPass.trim();
      if (!user || !pass) {
        setEditError('Enter both username and password.');
        return;
      }
      updated = {
        ...updated,
        useCorsProxy: editUseProxy,
        xtream: {
          ...src.xtream,
          serverUrl: normalizedServer,
          username: user,
          password: pass,
          outputFormat: editFormat,
        },
      };
    }

    setEditSaving(true);
    try {
      await onUpdateSource(updated, reloadAfter);
      setEditingId(null);
      setEditError(null);
    } catch (err) {
      setEditError(
        err instanceof TypeError
          ? 'Connection blocked by CORS or mixed HTTP/HTTPS policy. Enable the proxy or check the URL.'
          : err instanceof Error
            ? err.message
            : 'Failed to save changes.'
      );
    } finally {
      setEditSaving(false);
    }
  };

  const sourceTypeLabel = (src: PlaylistSource) => {
    switch (src.type) {
      case 'xtream':
        return `Xtream (${src.xtream?.outputFormat.toUpperCase() || 'M3U8'})`;
      case 'm3u-url':
        return 'M3U URL';
      case 'm3u-file':
        return 'Local M3U';
      case 'm3u-text':
        return 'Pasted M3U';
      case 'test-streams':
        return 'Benchmark HLS';
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#090a0c]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-[#20242d]">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Playlists & Sources</h1>
            <p className="text-sm text-[#9ca3af] mt-1">
              Stored locally in your browser with IndexedDB. Nothing is sent to an external backend.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onLoadTestStreams()}
            className="h-11 px-4 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-sm font-medium text-[#f4f5f7] inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <PlayCircle className="h-4 w-4 text-[#e31937]" />
            Load Test Streams
          </button>
        </div>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Uploader & Importer */}
          <section className="lg:col-span-7 bg-[#111317] border border-[#20242d] rounded-xl p-5 sm:p-6">
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#0b0d11] rounded-lg border border-[#1c2028] mb-5">
              {(
                [
                  { id: 'file', label: 'M3U File', icon: Upload },
                  { id: 'url', label: 'URL / Paste', icon: Link2 },
                  { id: 'xtream', label: 'Xtream Codes', icon: KeyRound },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      resetFeedback();
                    }}
                    className={`h-11 px-2 rounded-md text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors duration-100 cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#222631] text-white'
                        : 'text-[#9ca3af] hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {errorMsg && (
              <div className="mb-4 p-3.5 rounded-lg bg-[#e31937]/10 border border-[#e31937]/35 text-sm text-[#fecdd3] flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#e31937]" />
                <span>{errorMsg}</span>
              </div>
            )}

            {statusMsg && (
              <div className="mb-4 p-3.5 rounded-lg bg-[#181b21] border border-[#2a2f3a] text-sm text-[#e5e7eb] flex items-center gap-2.5">
                <span className="h-3 w-3 rounded-full border-2 border-[#e31937] border-t-transparent animate-spin shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}

            {/* Tab 1: Local M3U File Upload */}
            {tab === 'file' && (
              <div className="space-y-4">
                <div>
                  <label htmlFor="m3u-file-name" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                    Display name (optional)
                  </label>
                  <input
                    id="m3u-file-name"
                    type="text"
                    value={fileNameLabel}
                    onChange={(e) => setFileNameLabel(e.target.value)}
                    placeholder="e.g. Living Room TV"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
                  />
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`border border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors duration-100 ${
                    dragging
                      ? 'border-[#e31937] bg-[#e31937]/10'
                      : 'border-[#2f3542] bg-[#0b0d11] hover:border-[#4b5563]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl"
                    onChange={onFileInputChange}
                    className="hidden"
                  />
                  <div className="h-12 w-12 mx-auto rounded-lg bg-[#181b21] border border-[#272c36] flex items-center justify-center text-[#d1d5db] mb-3">
                    <FileText className="h-5 w-5" />
                  </div>
                  <p className="text-sm font-semibold text-white">
                    Choose or drop an .m3u / .m3u8 file
                  </p>
                  <p className="text-xs text-[#7f8796] mt-1.5">
                    Handles 20,000+ channels offline. Parsed inside the browser without uploading.
                  </p>
                  <div className="mt-4">
                    <span className="inline-flex h-11 px-5 rounded-lg bg-[#e31937] text-white text-sm font-semibold items-center gap-2">
                      <Upload className="h-4 w-4" />
                      {busy ? 'Importing...' : 'Select File'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 2: M3U URL / Raw Text */}
            {tab === 'url' && (
              <form onSubmit={handleM3uUrlSubmit} className="space-y-4">
                <div>
                  <label htmlFor="m3u-url-name" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                    Playlist name (optional)
                  </label>
                  <input
                    id="m3u-url-name"
                    type="text"
                    value={urlName}
                    onChange={(e) => setUrlName(e.target.value)}
                    placeholder="e.g. Regional Channels"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
                  />
                </div>

                <div>
                  <label htmlFor="m3u-url-input" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                    M3U / M3U8 playlist URL
                  </label>
                  <input
                    id="m3u-url-input"
                    type="url"
                    value={m3uUrl}
                    onChange={(e) => setM3uUrl(e.target.value)}
                    placeholder="https://example.com/playlist.m3u8"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
                  />
                </div>

                <div>
                  <label htmlFor="m3u-raw-input" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                    Or paste raw M3U entries
                  </label>
                  <textarea
                    id="m3u-raw-input"
                    rows={4}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder={'#EXTM3U\n#EXTINF:-1 group-title="News",Sample Channel\nhttps://example.com/live/stream.m3u8'}
                    className="w-full p-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-xs font-mono text-white placeholder:text-[#6b7280] resize-y"
                  />
                </div>

                {settings.corsProxyUrl.trim() && (
                  <label className="flex items-center gap-2.5 text-sm text-[#c7ccd4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useProxyForM3u}
                      onChange={(e) => setUseProxyForM3u(e.target.checked)}
                      className="h-4 w-4 accent-[#e31937]"
                    />
                    <span>Fetch using configured CORS proxy</span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="h-12 px-6 rounded-lg bg-[#e31937] hover:bg-[#c8142f] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Link2 className="h-4 w-4" />
                  {busy ? 'Importing...' : 'Import Playlist'}
                </button>
              </form>
            )}

            {/* Tab 3: Xtream Codes */}
            {tab === 'xtream' && (
              <form onSubmit={handleXtreamSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="xt-name" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                      Account label (optional)
                    </label>
                    <input
                      id="xt-name"
                      type="text"
                      value={xtName}
                      onChange={(e) => setXtName(e.target.value)}
                      placeholder="e.g. Primary IPTV"
                      className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm text-white placeholder:text-[#6b7280]"
                    />
                  </div>
                  <div>
                    <label htmlFor="xt-server" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                      Server URL
                    </label>
                    <input
                      id="xt-server"
                      type="text"
                      required
                      value={xtServer}
                      onChange={(e) => setXtServer(e.target.value)}
                      placeholder="https://provider.example:8443"
                      className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="xt-user" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                      Username
                    </label>
                    <input
                      id="xt-user"
                      type="text"
                      required
                      autoComplete="off"
                      value={xtUser}
                      onChange={(e) => setXtUser(e.target.value)}
                      placeholder="Username"
                      className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
                    />
                  </div>
                  <div>
                    <label htmlFor="xt-pass" className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                      Password
                    </label>
                    <input
                      id="xt-pass"
                      type="password"
                      required
                      autoComplete="off"
                      value={xtPass}
                      onChange={(e) => setXtPass(e.target.value)}
                      placeholder="Password"
                      className="w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                    Stream output format
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setXtFormat('m3u8')}
                      className={`h-11 px-3 rounded-lg border text-xs sm:text-sm font-medium cursor-pointer transition-colors duration-100 ${
                        xtFormat === 'm3u8'
                          ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                          : 'bg-[#0b0d11] border-[#252a34] text-[#9ca3af] hover:text-white'
                      }`}
                    >
                      HLS (.m3u8) — Recommended
                    </button>
                    <button
                      type="button"
                      onClick={() => setXtFormat('ts')}
                      className={`h-11 px-3 rounded-lg border text-xs sm:text-sm font-medium cursor-pointer transition-colors duration-100 ${
                        xtFormat === 'ts'
                          ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                          : 'bg-[#0b0d11] border-[#252a34] text-[#9ca3af] hover:text-white'
                      }`}
                    >
                      MPEG-TS (.ts)
                    </button>
                  </div>
                </div>

                {settings.corsProxyUrl.trim() && (
                  <label className="flex items-center gap-2.5 text-sm text-[#c7ccd4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={xtUseProxy}
                      onChange={(e) => setXtUseProxy(e.target.checked)}
                      className="h-4 w-4 accent-[#e31937]"
                    />
                    <span>Route API requests through CORS proxy</span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="h-12 px-6 rounded-lg bg-[#e31937] hover:bg-[#c8142f] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4" />
                  {busy ? 'Connecting...' : 'Connect Account'}
                </button>
              </form>
            )}
          </section>

          {/* Right: Saved Playlists */}
          <section className="lg:col-span-5 space-y-4">
            <div className="bg-[#111317] border border-[#20242d] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#1c2028] flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Saved Playlists</h2>
                <span className="font-mono text-xs tabular-nums text-[#7f8796]">
                  {sources.length}
                </span>
              </div>

              {sources.length === 0 ? (
                <div className="p-6 text-center">
                  <p className="text-sm text-[#c7ccd4] font-medium">No saved playlists yet</p>
                  <p className="text-xs text-[#7f8796] mt-1">
                    Import an M3U file, URL, or Xtream login on the left to get started.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#1c2028]">
                  {sources.map((src) => {
                    const isActive = src.id === activeSourceId;
                    const canRefresh = src.type === 'm3u-url' || src.type === 'xtream';
                    const isEditing = editingId === src.id;
                    return (
                      <div
                        key={src.id}
                        className={`p-4 transition-colors duration-100 ${
                          isActive ? 'bg-[#171a22]' : 'hover:bg-[#14171d]'
                        }`}
                      >
                        {isEditing ? (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white">Edit Playlist</span>
                              <button
                                type="button"
                                onClick={cancelEditing}
                                aria-label="Cancel editing"
                                className="h-8 w-8 rounded-md text-[#9ca3af] hover:text-white hover:bg-[#232730] flex items-center justify-center cursor-pointer"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>

                            {editError && (
                              <div className="p-2.5 rounded-lg bg-[#e31937]/10 border border-[#e31937]/35 text-xs text-[#fecdd3]">
                                {editError}
                              </div>
                            )}

                            <div>
                              <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                                Playlist name
                              </label>
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="w-full h-10 px-3 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm text-white"
                              />
                            </div>

                            {src.type === 'm3u-url' && (
                              <>
                                <div>
                                  <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                                    Playlist URL
                                  </label>
                                  <input
                                    type="url"
                                    value={editUrl}
                                    onChange={(e) => setEditUrl(e.target.value)}
                                    className="w-full h-10 px-3 rounded-lg bg-[#0b0d11] border border-[#252a34] text-xs font-mono text-white"
                                  />
                                </div>
                                <label className="flex items-center gap-2 text-xs text-[#c7ccd4] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editUseProxy}
                                    onChange={(e) => setEditUseProxy(e.target.checked)}
                                    className="h-4 w-4 accent-[#e31937]"
                                  />
                                  <span>Use CORS proxy from Tuning</span>
                                </label>
                              </>
                            )}

                            {src.type === 'xtream' && (
                              <>
                                <div>
                                  <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                                    Server URL
                                  </label>
                                  <input
                                    type="text"
                                    value={editServer}
                                    onChange={(e) => setEditServer(e.target.value)}
                                    className="w-full h-10 px-3 rounded-lg bg-[#0b0d11] border border-[#252a34] text-xs font-mono text-white"
                                  />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                                      Username
                                    </label>
                                    <input
                                      type="text"
                                      value={editUser}
                                      onChange={(e) => setEditUser(e.target.value)}
                                      className="w-full h-10 px-3 rounded-lg bg-[#0b0d11] border border-[#252a34] text-xs font-mono text-white"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                                      Password
                                    </label>
                                    <input
                                      type="password"
                                      value={editPass}
                                      onChange={(e) => setEditPass(e.target.value)}
                                      className="w-full h-10 px-3 rounded-lg bg-[#0b0d11] border border-[#252a34] text-xs font-mono text-white"
                                    />
                                  </div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditFormat('m3u8')}
                                    className={`h-9 rounded-md border text-xs font-medium cursor-pointer ${
                                      editFormat === 'm3u8'
                                        ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                                        : 'bg-[#0b0d11] border-[#252a34] text-[#9ca3af]'
                                    }`}
                                  >
                                    HLS (.m3u8)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditFormat('ts')}
                                    className={`h-9 rounded-md border text-xs font-medium cursor-pointer ${
                                      editFormat === 'ts'
                                        ? 'bg-[#e31937]/15 border-[#e31937] text-white'
                                        : 'bg-[#0b0d11] border-[#252a34] text-[#9ca3af]'
                                    }`}
                                  >
                                    MPEG-TS (.ts)
                                  </button>
                                </div>
                                <label className="flex items-center gap-2 text-xs text-[#c7ccd4] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editUseProxy}
                                    onChange={(e) => setEditUseProxy(e.target.checked)}
                                    className="h-4 w-4 accent-[#e31937]"
                                  />
                                  <span>Use CORS proxy from Tuning</span>
                                </label>
                              </>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={editSaving}
                                onClick={() => void handleSaveEdit(src, false)}
                                className="h-9 px-3.5 rounded-md bg-[#222631] hover:bg-[#2c3140] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                              >
                                {editSaving ? 'Saving...' : 'Save'}
                              </button>
                              {canRefresh && (
                                <button
                                  type="button"
                                  disabled={editSaving}
                                  onClick={() => void handleSaveEdit(src, true)}
                                  className="h-9 px-3.5 rounded-md bg-[#e31937] hover:bg-[#c8142f] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {editSaving ? 'Reloading...' : 'Save & Reload'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={editSaving}
                                onClick={cancelEditing}
                                className="h-9 px-3 rounded-md text-xs text-[#9ca3af] hover:text-white cursor-pointer ml-auto"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-semibold text-white truncate">
                                  {src.name}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9ca3af] font-mono tabular-nums">
                                  <span className="font-sans">{sourceTypeLabel(src)}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{src.channelCount.toLocaleString()} live</span>
                                  {(src.movieCount || 0) > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{(src.movieCount || 0).toLocaleString()} movies</span>
                                    </>
                                  )}
                                  {(src.seriesCount || 0) > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{(src.seriesCount || 0).toLocaleString()} series</span>
                                    </>
                                  )}
                                </div>
                                {src.xtream?.account && (
                                  <div className="mt-1 text-xs text-[#7f8796] flex flex-wrap items-center gap-x-2">
                                    <span>Status: {src.xtream.account.status}</span>
                                    {src.xtream.account.expDate && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>Exp {src.xtream.account.expDate}</span>
                                      </>
                                    )}
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">
                                      {src.xtream.account.activeCons}/{src.xtream.account.maxConnections} conn
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="mt-3 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onSelectSource(src.id)}
                                className={`h-9 px-3.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-100 ${
                                  isActive
                                    ? 'bg-[#e31937] text-white'
                                    : 'bg-[#1d212b] hover:bg-[#272c38] text-[#e5e7eb]'
                                }`}
                              >
                                {isActive && <Check className="h-3.5 w-3.5" />}
                                {isActive ? 'Open Live' : 'Use Playlist'}
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditing(src)}
                                aria-label={`Edit ${src.name}`}
                                title="Edit playlist"
                                className="h-9 w-9 rounded-md bg-[#181b21] hover:bg-[#242934] border border-[#272c36] text-[#c7ccd4] flex items-center justify-center cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              {canRefresh && (
                                <button
                                  type="button"
                                  onClick={() => void handleRefreshClick(src)}
                                  disabled={refreshingId === src.id}
                                  aria-label={`Refresh ${src.name}`}
                                  title="Refresh playlist"
                                  className="h-9 w-9 rounded-md bg-[#181b21] hover:bg-[#242934] border border-[#272c36] text-[#c7ccd4] flex items-center justify-center cursor-pointer disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${refreshingId === src.id ? 'animate-spin' : ''}`}
                                  />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void onDeleteSource(src.id)}
                                aria-label={`Delete ${src.name}`}
                                title="Delete playlist"
                                className="h-9 w-9 rounded-md bg-[#181b21] hover:bg-[#e31937]/20 border border-[#272c36] hover:border-[#e31937]/40 text-[#9ca3af] hover:text-[#fda4af] flex items-center justify-center cursor-pointer ml-auto"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Concise GitHub Pages HTTPS/CORS note */}
            <div className="bg-[#111317] border border-[#20242d] rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white">GitHub Pages & Tesla tips</h3>
              <ul className="mt-2.5 space-y-2 text-xs text-[#9ca3af] leading-relaxed">
                <li>GitHub Pages serves over HTTPS, so Tesla Chromium blocks plain <span className="font-mono text-[#d1d5db]">http://</span> streams unless routed through an HTTPS proxy.</li>
                <li>For best smoothness on Intel Atom, pick <span className="text-[#e5e7eb] font-medium">HLS (.m3u8)</span> output on Xtream servers instead of raw <span className="font-mono text-[#d1d5db]">.ts</span>.</li>
                <li>If a provider blocks CORS on API/playlist fetch, download the <span className="font-mono text-[#d1d5db]">.m3u</span> file once and upload it locally above.</li>
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
