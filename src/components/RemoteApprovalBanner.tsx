import { Smartphone } from 'lucide-react';
import { PendingPairRequest } from '../types/remote';

interface RemoteApprovalBannerProps {
  request: PendingPairRequest;
  onApprove: (requestId: string) => void;
  onDeny: (requestId: string) => void;
}

export function RemoteApprovalBanner({
  request,
  onApprove,
  onDeny,
}: RemoteApprovalBannerProps) {
  return (
    <div
      role="alertdialog"
      aria-label="Phone pairing request"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-24px)] max-w-md bg-[#14171d] border border-[#f59e0b]/60 rounded-xl p-3.5 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-10 w-10 rounded-lg bg-[#f59e0b]/15 text-[#fbbf24] flex items-center justify-center shrink-0">
          <Smartphone className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white truncate">
            {request.deviceLabel}
          </div>
          <div className="text-xs text-[#fcd34d] truncate">
            Pair request ({request.transport === 'relay' ? 'Relay' : 'Direct P2P'})
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onDeny(request.requestId)}
          className="h-11 px-3.5 rounded-lg bg-[#1e222b] hover:bg-[#2a303c] border border-[#343a47] text-xs font-medium text-[#e5e7eb] cursor-pointer"
        >
          Deny
        </button>
        <button
          type="button"
          onClick={() => onApprove(request.requestId)}
          className="h-11 px-4 rounded-lg bg-[#e31937] hover:bg-[#c8142f] text-xs font-semibold text-white cursor-pointer"
        >
          Allow
        </button>
      </div>
    </div>
  );
}
