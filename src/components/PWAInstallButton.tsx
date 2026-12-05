import { useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'navbar' | 'mobile-menu' | 'portal' | 'footer';
  onAction?: () => void;
}

export function PWAInstallButton({ variant = 'navbar', onAction }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isIOSSafari, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Never show when already installed or when neither native install nor iOS guide applies
  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  async function handleInstallClick() {
    if (isInstallable) {
      await install();
      onAction?.();
      return;
    }
    if (isIOS) {
      setShowIOSGuide(true);
    }
  }

  const label = isInstallable ? 'Install App' : 'Install on iOS';

  const buttonClassName = (() => {
    switch (variant) {
      case 'mobile-menu':
        return 'flex items-center justify-center gap-2 w-full min-h-[44px] px-5 py-3 text-sm font-semibold text-[#0F213E] bg-[#FAF7F0] border border-[#B58D3D] hover:bg-[#EFEAE0] rounded-md transition-colors cursor-pointer';
      case 'portal':
        return 'inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-[#0F213E] bg-[#FAF7F0] hover:bg-[#EFEAE0] border border-[#B58D3D]/60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer';
      case 'footer':
        return 'inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-xs font-semibold text-[#0F213E] bg-[#D6B46B] hover:bg-[#E3C685] rounded-md transition-colors cursor-pointer';
      case 'navbar':
      default:
        return 'hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-2 text-xs font-semibold text-[#0F213E] bg-[#FAF7F0] hover:bg-[#EFEAE0] border border-[#B58D3D]/70 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer';
    }
  })();

  return (
    <>
      <button type="button" onClick={handleInstallClick} className={buttonClassName}>
        {isInstallable ? (
          <Download className="w-3.5 h-3.5 text-[#8A651D]" />
        ) : (
          <Smartphone className="w-3.5 h-3.5 text-[#8A651D]" />
        )}
        <span>{label}</span>
      </button>

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-heading"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0B182E]/75 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-[#E4DFD5] p-6 shadow-2xl space-y-4 text-[#0F213E]">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                  iPhone &amp; iPad Installation
                </p>
                <h2 id="ios-install-heading" className="font-serif text-xl font-semibold">
                  Add Dlight to Home Screen
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close installation instructions"
                className="p-2 rounded-md text-[#64748B] hover:text-[#0F213E] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!isIOSSafari && (
              <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-md px-3 py-2">
                Open this website in <strong>Safari</strong> on your iPhone or iPad to add the
                app icon to your Home Screen.
              </p>
            )}

            <ol className="space-y-3 text-sm text-[#334155]">
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#0F213E] text-[#FAF7F0] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  Tap the <Share className="inline w-4 h-4 text-[#0F213E] mx-0.5 align-text-bottom" />{' '}
                  <strong>Share</strong> button in Safari&apos;s toolbar.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#0F213E] text-[#FAF7F0] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  Scroll down and tap{' '}
                  <PlusSquare className="inline w-4 h-4 text-[#0F213E] mx-0.5 align-text-bottom" />{' '}
                  <strong>Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#0F213E] text-[#FAF7F0] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  Confirm the name <strong>Dlight</strong> and tap <strong>Add</strong>. The app will
                  launch full-screen from your Home Screen.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => {
                setShowIOSGuide(false);
                onAction?.();
              }}
              className="w-full min-h-[44px] rounded-lg bg-[#0F213E] hover:bg-[#19335D] text-[#FAF7F0] text-sm font-semibold transition-colors cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
}
