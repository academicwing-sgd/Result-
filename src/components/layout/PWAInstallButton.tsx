import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header-dark' | 'header-light' | 'drawer';
}

export function PWAInstallButton({ variant = 'header-light' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  const buttonClass =
    variant === 'header-dark'
      ? 'min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition-colors whitespace-nowrap shrink-0'
      : variant === 'drawer'
        ? 'w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25 transition-colors'
        : 'min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F294A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap shrink-0';

  if (isInstallable) {
    return (
      <button type="button" onClick={install} className={buttonClass} aria-label="Install Web App">
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowIOSGuide(true)}
        className={buttonClass}
        aria-label="Install App on iPhone or iPad"
      >
        <Share className="h-3.5 w-3.5 shrink-0" />
        <span>Install App</span>
      </button>

      {showIOSGuide ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-6 shadow-xl text-slate-900">
            <div className="flex items-start justify-between gap-3">
              <h3 id="ios-install-title" className="text-base font-semibold text-[#0F294A]">
                Install HED Sargodha App
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="min-h-[36px] min-w-[36px] -mr-1 -mt-1 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close instructions"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="mt-3 space-y-2 text-sm text-slate-600 list-decimal list-inside">
              <li>
                Tap the <strong>Share</strong> icon in your Safari toolbar.
              </li>
              <li>
                Scroll down and select <strong>Add to Home Screen</strong>.
              </li>
              <li>
                Tap <strong>Add</strong> to launch directly like a native app.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-lg bg-[#0F294A] text-sm font-semibold text-white hover:bg-[#1a3d6b]"
            >
              Got It
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
