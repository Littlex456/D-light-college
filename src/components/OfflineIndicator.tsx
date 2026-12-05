import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { applyPwaUpdate, subscribeToPwaUpdate } from '../lib/pwa-register';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    return subscribeToPwaUpdate(setUpdateReady);
  }, []);

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="bg-amber-950 text-amber-50 border-b border-amber-700 px-4 py-2.5 text-xs sm:text-sm"
      >
        <div className="max-w-7xl mx-auto flex items-center justify-center gap-2.5 text-center">
          <WifiOff className="w-4 h-4 text-amber-300 shrink-0" />
          <span>
            <strong>Offline Mode:</strong> Cached public pages remain viewable. Login, attendance,
            fees, and submissions require an internet connection and are not saved offline.
          </span>
        </div>
      </div>
    );
  }

  if (updateReady) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="bg-[#0F213E] text-[#FAF7F0] border-b border-[#B58D3D]/50 px-4 py-2 text-xs sm:text-sm"
      >
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-3">
          <span>A newer version of D&apos;Light College is ready.</span>
          <button
            type="button"
            onClick={() => {
              void applyPwaUpdate();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#B58D3D] hover:bg-[#C69C47] text-[#0F213E] font-semibold text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Update App</span>
          </button>
        </div>
      </div>
    );
  }

  return null;
}
