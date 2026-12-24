import { useState } from 'react';
import { RotateCcw, Copy, Check } from 'lucide-react';
import {
  BufferProfile,
  DecoderMode,
  PlayerSettings,
  ResolutionCap,
} from '../types/iptv';
import { BUFFER_PROFILES, DEFAULT_SETTINGS } from '../lib/settings';

const WORKER_SNIPPET = `export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Range, Content-Type",
        },
      });
    }
    const reqUrl = new URL(request.url);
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

interface TuningViewProps {
  settings: PlayerSettings;
  onUpdateSettings: (patch: Partial<PlayerSettings>) => void;
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      className="w-full py-4 px-4 sm:px-5 flex items-center justify-between gap-4 text-left hover:bg-[#15181f] transition-colors duration-100 cursor-pointer"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-[#f4f5f7]">{title}</div>
        <div className="text-xs text-[#8e95a3] mt-0.5 leading-relaxed">{description}</div>
      </div>
      <span
        className={`h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors duration-150 flex items-center ${
          checked ? 'bg-[#e31937]' : 'bg-[#2a2f3a]'
        }`}
      >
        <span
          className={`h-6 w-6 rounded-full bg-white transition-transform duration-150 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}

export function TuningView({ settings, onUpdateSettings }: TuningViewProps) {
  const [copiedWorker, setCopiedWorker] = useState(false);

  const handleCopyWorker = () => {
    navigator.clipboard?.writeText(WORKER_SNIPPET).then(() => {
      setCopiedWorker(true);
      window.setTimeout(() => setCopiedWorker(false), 2000);
    }).catch(() => {});
  };

  const profiles: BufferProfile[] = ['intel-smooth', 'fast-zap', 'stability-max'];
  const caps: Array<{ id: ResolutionCap; label: string; hint: string }> = [
    { id: 'auto', label: 'Auto', hint: 'Match screen' },
    { id: '480', label: '480p max', hint: 'Lowest CPU' },
    { id: '720', label: '720p max', hint: 'MCU2 sweet spot' },
    { id: '1080', label: '1080p max', hint: 'Full HD' },
  ];

  const decoders: Array<{ id: DecoderMode; label: string; hint: string }> = [
    { id: 'hlsjs', label: 'HLS.js Worker', hint: 'Recommended for Tesla Chromium' },
    { id: 'native', label: 'Native Video', hint: 'Direct browser playback' },
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-[#090a0c]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-[#20242d]">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Performance Tuning</h1>
            <p className="text-sm text-[#9ca3af] mt-1">
              Calibrated for smooth decoding and minimal buffering on Tesla Intel Atom (MCU2) Chromium.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateSettings(DEFAULT_SETTINGS)}
            className="h-11 px-4 rounded-lg bg-[#161920] hover:bg-[#222631] border border-[#2a2f3a] text-sm font-medium text-[#d1d5db] inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Defaults
          </button>
        </div>

        {/* Buffer Profiles */}
        <section>
          <h2 className="text-sm font-semibold text-white mb-3">Buffer Profile</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {profiles.map((id) => {
              const p = BUFFER_PROFILES[id];
              const active = settings.bufferProfile === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onUpdateSettings({ bufferProfile: id })}
                  className={`p-4 rounded-xl border text-left transition-colors duration-100 cursor-pointer flex flex-col justify-between ${
                    active
                      ? 'bg-[#e31937]/12 border-[#e31937]'
                      : 'bg-[#111317] border-[#20242d] hover:border-[#343a47]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">{p.label}</span>
                      {active && (
                        <span className="text-[11px] font-medium text-[#e31937]">Active</span>
                      )}
                    </div>
                    <p className="text-xs text-[#9ca3af] mt-1.5 leading-relaxed">{p.summary}</p>
                  </div>
                  <div className="mt-4 pt-3 border-t border-[#222630] font-mono text-[11px] tabular-nums text-[#c7ccd4]">
                    {p.targetBufferSec}s target · {p.maxBufferSec}s max · {p.fragRetries} retries
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Resolution Cap & Decoder */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div>
            <h2 className="text-sm font-semibold text-white mb-3">Resolution Cap</h2>
            <div className="grid grid-cols-2 gap-2">
              {caps.map((cap) => {
                const active = settings.resolutionCap === cap.id;
                return (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => onUpdateSettings({ resolutionCap: cap.id })}
                    className={`h-14 px-3.5 rounded-lg border text-left cursor-pointer transition-colors duration-100 ${
                      active
                        ? 'bg-[#e31937]/12 border-[#e31937]'
                        : 'bg-[#111317] border-[#20242d] hover:border-[#343a47]'
                    }`}
                  >
                    <div className="text-sm font-medium text-white font-mono">{cap.label}</div>
                    <div className="text-[11px] text-[#8e95a3] mt-0.5">{cap.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold text-white mb-3">Playback Engine</h2>
            <div className="space-y-2">
              {decoders.map((dec) => {
                const active = settings.decoderMode === dec.id;
                return (
                  <button
                    key={dec.id}
                    type="button"
                    onClick={() => onUpdateSettings({ decoderMode: dec.id })}
                    className={`w-full h-14 px-4 rounded-lg border text-left cursor-pointer transition-colors duration-100 ${
                      active
                        ? 'bg-[#e31937]/12 border-[#e31937]'
                        : 'bg-[#111317] border-[#20242d] hover:border-[#343a47]'
                    }`}
                  >
                    <div className="text-sm font-medium text-white">{dec.label}</div>
                    <div className="text-[11px] text-[#8e95a3] mt-0.5">{dec.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Toggle Switches */}
        <section className="bg-[#111317] border border-[#20242d] rounded-xl overflow-hidden divide-y divide-[#1c2028]">
          <ToggleRow
            title="Web Worker Demuxing"
            description="Moves HLS packet parsing onto a background thread to prevent UI stutter on Intel Atom."
            checked={settings.useWebWorker}
            onChange={(v) => onUpdateSettings({ useWebWorker: v })}
          />
          <ToggleRow
            title="Try Converting .ts to .m3u8"
            description="Leave off to play raw MPEG-TS live streams directly with built-in mpegts.js. Turn on only if your provider supports HLS rewrite."
            checked={settings.convertTsToM3u8}
            onChange={(v) => onUpdateSettings({ convertTsToM3u8: v })}
          />
          <ToggleRow
            title="Auto-Reconnect on Stall"
            description="Automatically retries dropped streams with backoff during LTE handoffs."
            checked={settings.autoReconnect}
            onChange={(v) => onUpdateSettings({ autoReconnect: v })}
          />
          <ToggleRow
            title="Disable Channel Logos"
            description="Uses crisp text monograms to save RAM and cut failed image requests on large lists."
            checked={settings.disableLogos}
            onChange={(v) => onUpdateSettings({ disableLogos: v })}
          />
          <ToggleRow
            title="Show Live Metrics"
            description="Displays real resolution, buffer seconds, and bitrate beneath the active channel."
            checked={settings.showLiveMetrics}
            onChange={(v) => onUpdateSettings({ showLiveMetrics: v })}
          />
          <ToggleRow
            title="Auto-Hide Control Bar"
            description="Fades the bottom strip after 4 seconds of active playback until tapped."
            checked={settings.autoHideControls}
            onChange={(v) => onUpdateSettings({ autoHideControls: v })}
          />
          <ToggleRow
            title="Hide Adult Content (Live TV)"
            description="Filters out 18+, XXX, and adult-labeled channels and categories from Live TV, Favorites, and Recents."
            checked={settings.hideAdultContent}
            onChange={(v) => onUpdateSettings({ hideAdultContent: v })}
          />
        </section>

        {/* Optional CORS Proxy */}
        <section className="bg-[#111317] border border-[#20242d] rounded-xl p-5">
          <h2 className="text-sm font-semibold text-white">Optional CORS / HTTPS Proxy Prefix</h2>
          <p className="text-xs text-[#9ca3af] mt-1 leading-relaxed">
            When hosted on GitHub Pages (HTTPS), browsers block mixed HTTP streams or servers without CORS headers. Leave blank to connect directly, or paste your own proxy URL prefix (supports <span className="font-mono text-[#d1d5db]">{'{url}'}</span> placeholder).
          </p>
          <input
            type="url"
            value={settings.corsProxyUrl}
            onChange={(e) => onUpdateSettings({ corsProxyUrl: e.target.value })}
            placeholder="https://your-worker.yourname.workers.dev/?url="
            className="mt-3 w-full h-11 px-3.5 rounded-lg bg-[#0b0d11] border border-[#252a34] text-sm font-mono text-white placeholder:text-[#6b7280]"
          />

          <details className="mt-3 group">
            <summary className="text-xs font-medium text-[#c7ccd4] hover:text-white cursor-pointer select-none py-1">
              Need a free proxy? Copy Cloudflare Worker setup
            </summary>
            <div className="mt-2 pt-3 border-t border-[#1c2028] space-y-3">
              <p className="text-xs text-[#9ca3af] leading-relaxed">
                1. Open Cloudflare Workers (free tier) and create a Worker. 2. Paste the code below and deploy. 3. Paste your Worker URL above (for example <span className="font-mono text-[#d1d5db]">https://my-proxy.workers.dev/?url=</span>). It proxies both Xtream API calls and HLS <span className="font-mono text-[#d1d5db]">.m3u8</span> streams with CORS headers.
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCopyWorker}
                  className="h-9 px-3 rounded-md bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-xs font-medium text-[#f4f5f7] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedWorker ? <Check className="h-3.5 w-3.5 text-[#10b981]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedWorker ? 'Copied' : 'Copy Worker Code'}
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-[#0b0d11] border border-[#20242d] text-[11px] font-mono text-[#cbd5e1] overflow-x-auto max-h-60">
                {WORKER_SNIPPET}
              </pre>
            </div>
          </details>
        </section>

        {/* Keyboard Controls */}
        <section className="pt-2 pb-6">
          <h2 className="text-sm font-semibold text-white mb-3">Keyboard Shortcuts</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-2 text-xs text-[#9ca3af]">
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Next / Prev Channel</span>
              <span className="font-mono text-[#e5e7eb]">↓ / ↑</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Play / Pause</span>
              <span className="font-mono text-[#e5e7eb]">Space</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Mute</span>
              <span className="font-mono text-[#e5e7eb]">M</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Theater Mode</span>
              <span className="font-mono text-[#e5e7eb]">F</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Channel Drawer</span>
              <span className="font-mono text-[#e5e7eb]">S</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-[#1c2028]">
              <span>Search Channels</span>
              <span className="font-mono text-[#e5e7eb]">/</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
