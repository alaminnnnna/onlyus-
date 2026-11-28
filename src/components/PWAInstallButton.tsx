import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E9E6E1] bg-white px-3 py-1.5 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-[#26252B] dark:bg-[#1E1D22] dark:text-[#FAF9F7]'
            : 'inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#161413] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#2C2825] dark:bg-[#E1566E] dark:text-[#0A0A0C] dark:hover:bg-[#EC6C82]'
        }
      >
        <Download className="h-4 w-4" />
        <span>Install app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E9E6E1] bg-white px-3 py-1.5 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-[#26252B] dark:bg-[#1E1D22] dark:text-[#FAF9F7]'
              : 'inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-4 py-2 text-sm font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-[#26252B] dark:bg-[#1E1D22] dark:text-[#FAF9F7]'
          }
        >
          <Download className="h-4 w-4" />
          <span>Install on iPhone</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install OnlyUs on iPhone"
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#E9E6E1] bg-white p-6 shadow-xl dark:border-[#26252B] dark:bg-[#141417]">
              <h3 className="text-base font-semibold text-[#161413] dark:text-[#FAF9F7]">
                Add OnlyUs to Home Screen
              </h3>
              <ol className="mt-3 space-y-2 text-sm text-[#66615C] dark:text-[#A19B95]">
                <li>1. Tap the Share button in Safari.</li>
                <li>2. Scroll down and tap Add to Home Screen.</li>
                <li>3. Open OnlyUs from your home screen for the full app experience.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-[#161413] py-2 text-sm font-medium text-white dark:bg-[#E1566E] dark:text-[#0A0A0C]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
