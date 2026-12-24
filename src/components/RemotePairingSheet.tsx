import { useEffect, useState } from 'react';
import {
  X,
  RefreshCw,
  Copy,
  Check,
  Smartphone,
  ShieldCheck,
  Unplug,
  Wifi,
  AlertCircle,
} from 'lucide-react';
import {
  ActiveTransport,
  PendingPairRequest,
  RemoteClientInfo,
} from '../types/remote';
import { buildRemoteShareUrl, PAIRING_CODE_TTL_MS } from '../lib/remoteTransport';

interface RemotePairingSheetProps {
  open: boolean;
  code: string;
  expiresAt: number;
  requireApproval: boolean;
  allowWatchOnPhone: boolean;
  relayUrl: string;
  phase: 'idle' | 'connecting-relay' | 'connecting-p2p' | 'ready' | 'error';
  transport: ActiveTransport | null;
  statusNote?: string;
  pendingRequests: PendingPairRequest[];
  connectedClients: RemoteClientInfo[];
  onClose: () => void;
  onRotateCode: () => void;
  onToggleApproval: (next: boolean) => void;
  onToggleAllowWatchOnPhone: (next: boolean) => void;
  onApproveRequest: (requestId: string) => void;
  onDenyRequest: (requestId: string) => void;
  onDisconnectAll: () => void;
  onDisconnectClient: (clientId: string) => void;
}

function formatRemaining(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function RemotePairingSheet({
  open,
  code,
  expiresAt,
  requireApproval,
  allowWatchOnPhone,
  relayUrl,
  phase,
  transport,
  statusNote,
  pendingRequests,
  connectedClients,
  onClose,
  onRotateCode,
  onToggleApproval,
  onToggleAllowWatchOnPhone,
  onApproveRequest,
  onDenyRequest,
  onDisconnectAll,
  onDisconnectClient,
}: RemotePairingSheetProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const shareUrl = buildRemoteShareUrl(code, relayUrl);

  // Tick countdown every second while open
  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  // Lazy-load local SVG QR generator so zero external server sees the code
  useEffect(() => {
    if (!open || !code) return;
    let cancelled = false;
    (async () => {
      try {
        const QRCode = await import('qrcode');
        const svg = await QRCode.toString(shareUrl, {
          type: 'svg',
          margin: 1,
          width: 176,
          color: {
            dark: '#090a0c',
            light: '#f4f5f7',
          },
          errorCorrectionLevel: 'M',
        });
        if (!cancelled) setQrSvg(svg);
      } catch {
        if (!cancelled) setQrSvg('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, code, shareUrl]);

  if (!open) return null;

  const remainingMs = Math.max(0, expiresAt - nowMs);
  const pct = Math.max(0, Math.min(100, (remainingMs / PAIRING_CODE_TTL_MS) * 100));

  const handleCopyLink = () => {
    navigator.clipboard
      ?.writeText(shareUrl)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  };

  const statusLabel =
    phase === 'connecting-relay'
      ? 'Connecting relay…'
      : phase === 'connecting-p2p'
        ? 'Starting direct P2P…'
        : phase === 'error'
          ? 'Connection issue'
          : transport === 'relay'
            ? 'Relay WSS ready'
            : transport === 'p2p'
              ? 'Direct P2P ready'
              : 'Ready';

  const statusColor =
    phase === 'error'
      ? 'text-[#fca5a5]'
      : phase === 'ready'
        ? 'text-[#34d399]'
        : 'text-[#fbbf24]';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050608]/88 flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Pair Mobile Remote"
    >
      <div className="w-full max-w-2xl bg-[#111317] border border-[#262b36] rounded-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 bg-[#0d0f13] border-b border-[#20242d] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-lg bg-[#e31937]/15 text-[#e31937] flex items-center justify-center shrink-0">
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white truncate">Phone Remote Control</h2>
              <div className="flex items-center gap-2 text-xs mt-0.5">
                <Wifi className={`h-3.5 w-3.5 shrink-0 ${statusColor}`} />
                <span className={`font-medium ${statusColor}`}>{statusLabel}</span>
                {statusNote && (
                  <span className="text-[#8e95a3] truncate">· {statusNote}</span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close remote dialog"
            className="h-11 w-11 rounded-lg bg-[#181b21] hover:bg-[#232730] text-[#d1d5db] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-5 max-h-[82dvh] overflow-y-auto">
          {/* Pending approval requests */}
          {pendingRequests.length > 0 && (
            <div className="space-y-2">
              {pendingRequests.map((req) => (
                <div
                  key={req.requestId}
                  className="p-3.5 rounded-xl bg-[#1a1410] border border-[#f59e0b]/50 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {req.deviceLabel} wants to connect
                    </div>
                    <div className="text-xs text-[#fcd34d] mt-0.5 font-mono">
                      Via {req.transport === 'relay' ? 'Relay WSS' : 'Direct P2P'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onDenyRequest(req.requestId)}
                      className="h-11 px-4 rounded-lg bg-[#1f232c] hover:bg-[#2a303c] border border-[#343a47] text-sm font-medium text-[#e5e7eb] cursor-pointer"
                    >
                      Deny
                    </button>
                    <button
                      type="button"
                      onClick={() => onApproveRequest(req.requestId)}
                      className="h-11 px-5 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-sm font-semibold text-white cursor-pointer"
                    >
                      Allow
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Error hint */}
          {phase === 'error' && statusNote && (
            <div className="p-3.5 rounded-xl bg-[#1c1416] border border-[#e31937]/40 flex items-start gap-2.5 text-xs text-[#fecdd3]">
              <AlertCircle className="h-4 w-4 text-[#e31937] shrink-0 mt-0.5" />
              <span>{statusNote}</span>
            </div>
          )}

          {/* Pairing Grid: QR + 6-Digit Code */}
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-5 items-center">
            {/* Local Inline SVG QR */}
            <div className="mx-auto sm:mx-0 p-2.5 rounded-xl bg-[#f4f5f7] w-[196px] h-[196px] flex items-center justify-center shrink-0">
              {qrSvg ? (
                <div
                  className="w-[176px] h-[176px] [&>svg]:w-full [&>svg]:h-full"
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              ) : (
                <span className="text-xs font-medium text-[#374151]">Generating QR…</span>
              )}
            </div>

            {/* Code & Controls */}
            <div className="space-y-4 min-w-0">
              <div>
                <div className="text-xs font-medium text-[#9ca3af] uppercase tracking-wider">
                  Security Code
                </div>
                <div className="mt-2 font-mono tabular-nums text-4xl sm:text-[42px] font-bold tracking-[0.22em] text-white bg-[#0b0d11] border border-[#252a34] rounded-xl px-4 py-3.5 text-center select-all">
                  {code.slice(0, 3)} {code.slice(3, 6)}
                </div>
                <div className="mt-2.5 flex items-center justify-between text-xs font-mono tabular-nums text-[#8e95a3]">
                  <span>Rotates automatically</span>
                  <span>Expires in {formatRemaining(remainingMs)}</span>
                </div>
                <div className="mt-1.5 h-1 rounded-full bg-[#1e222b] overflow-hidden">
                  <div
                    className="h-full bg-[#e31937] transition-[width] duration-1000 linear"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onRotateCode}
                  className="h-11 px-4 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-sm font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" />
                  New Code
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="h-11 px-4 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-sm font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-[#10b981]" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
              </div>
            </div>
          </div>

          <p className="text-xs text-[#8e95a3] leading-relaxed">
            Scan with your phone camera or open the copied link. Playlist passwords stay strictly on this screen—your phone only sees channel names and playback controls.
          </p>

          {/* Require approval toggle */}
          <button
            type="button"
            onClick={() => onToggleApproval(!requireApproval)}
            role="switch"
            aria-checked={requireApproval}
            className="w-full p-4 rounded-xl bg-[#0d0f13] border border-[#20242d] hover:border-[#303645] flex items-center justify-between gap-4 text-left cursor-pointer"
          >
            <div className="flex items-start gap-3 min-w-0">
              <ShieldCheck className="h-5 w-5 text-[#e31937] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-white">Require on-screen approval</div>
                <div className="text-xs text-[#8e95a3] mt-0.5">
                  Ask Allow or Deny here before any new phone gains control.
                </div>
              </div>
            </div>
            <span
              className={`h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors duration-150 flex items-center ${
                requireApproval ? 'bg-[#e31937]' : 'bg-[#2a2f3a]'
              }`}
            >
              <span
                className={`h-6 w-6 rounded-full bg-white transition-transform duration-150 ${
                  requireApproval ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          {/* Opt-in Watch on Phone toggle */}
          <button
            type="button"
            onClick={() => onToggleAllowWatchOnPhone(!allowWatchOnPhone)}
            role="switch"
            aria-checked={allowWatchOnPhone}
            className="w-full p-4 rounded-xl bg-[#0d0f13] border border-[#20242d] hover:border-[#303645] flex items-center justify-between gap-4 text-left cursor-pointer"
          >
            <div className="flex items-start gap-3 min-w-0">
              <Smartphone className="h-5 w-5 text-[#e31937] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-white">Allow Watch on Phone</div>
                <div className="text-xs text-[#8e95a3] mt-0.5">
                  Lets an approved passenger phone play the active stream directly (auto-pauses this screen). Pair the phone via Bluetooth for car audio.
                </div>
              </div>
            </div>
            <span
              className={`h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors duration-150 flex items-center ${
                allowWatchOnPhone ? 'bg-[#e31937]' : 'bg-[#2a2f3a]'
              }`}
            >
              <span
                className={`h-6 w-6 rounded-full bg-white transition-transform duration-150 ${
                  allowWatchOnPhone ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          {/* Connected Devices */}
          <div className="pt-2 border-t border-[#1e222b]">
            <div className="flex items-center justify-between gap-3 mb-2.5">
              <div className="text-xs font-semibold text-[#c7ccd4] uppercase tracking-wider">
                Connected Devices ({connectedClients.length})
              </div>
              {connectedClients.length > 0 && (
                <button
                  type="button"
                  onClick={onDisconnectAll}
                  className="h-9 px-3 rounded-lg bg-[#1c1416] hover:bg-[#2a171b] border border-[#e31937]/40 text-xs font-medium text-[#fecdd3] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect All
                </button>
              )}
            </div>

            {connectedClients.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#0d0f13] border border-[#1c2028] text-xs text-[#8e95a3] text-center">
                No phones connected yet. Keep this session open while your phone pairs.
              </div>
            ) : (
              <div className="space-y-2">
                {connectedClients.map((client) => (
                  <div
                    key={client.clientId}
                    className="px-4 py-3 rounded-xl bg-[#0d0f13] border border-[#20242d] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#10b981] shrink-0" />
                        {client.deviceLabel}
                      </div>
                      <div className="text-[11px] font-mono text-[#8e95a3] mt-0.5">
                        {client.transport === 'relay' ? 'Relay WSS' : 'Direct P2P'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDisconnectClient(client.clientId)}
                      className="h-10 px-3 rounded-lg bg-[#181b21] hover:bg-[#232730] border border-[#2a2f3a] text-xs font-medium text-[#d1d5db] cursor-pointer whitespace-nowrap"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
