import { Link, useNavigate } from 'react-router-dom';
import { RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflinePage() {
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();

  function handleRetry() {
    if (navigator.onLine) {
      navigate('/');
    } else {
      window.location.reload();
    }
  }

  return (
    <section className="py-16 sm:py-24 px-4 sm:px-6 lg:px-8 max-w-xl mx-auto">
      <div className="bg-white border border-[#E4DFD5] rounded-xl p-6 sm:p-10 text-center space-y-5 shadow-xs">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
          <WifiOff className="w-4 h-4 text-amber-700" />
          <span>{isOnline ? 'Connection Restored' : 'No Internet Connection'}</span>
        </div>

        <h1 className="font-serif text-3xl font-semibold text-[#0F213E]">
          {isOnline ? 'You Are Back Online' : 'You Are Currently Offline'}
        </h1>

        <p className="text-sm text-[#475569] leading-relaxed">
          {isOnline
            ? "Your device is connected again. Continue to D'Light College home or your school portal."
            : 'Previously loaded public pages remain accessible, while all portal accounts, admissions, and live school updates require connectivity.'}
        </p>

        <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-lg p-4 text-left text-xs text-[#334155] space-y-1.5">
          <p className="font-semibold text-[#0F213E] flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-[#8A651D]" />
            <span>Sensitive Portal &amp; Transaction Protection</span>
          </p>
          <p>
            Student records, examination results, fee balances, attendance check-ins, and
            submissions are never cached offline or queued automatically.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2 justify-center">
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{isOnline ? 'Continue to Home' : 'Retry Connection'}</span>
          </button>
          <Link
            to="/"
            className="inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 text-sm font-semibold text-[#0F213E] bg-white border border-[#CBD5E1] hover:bg-[#FAF7F0] rounded-md transition-colors"
          >
            Public Website Home
          </Link>
        </div>
      </div>
    </section>
  );
}
