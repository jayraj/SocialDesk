import { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const DISMISS_KEY = 'socialdesk_pwa_banner_dismissed_at';
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function wasRecentlyDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

interface PWAInstallButtonProps {
  variant?: 'compact' | 'menu-row';
  onActionDone?: () => void;
}

export function PWAInstallButton({
  variant = 'compact',
  onActionDone,
}: PWAInstallButtonProps) {
  const { isInstalled, isInstallable, isIOS, hasNativePrompt, install } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);

  if (isInstalled || !isInstallable) return null;

  const handleInstallClick = async () => {
    if (hasNativePrompt) {
      await install();
      onActionDone?.();
      return;
    }
    if (isIOS) {
      setShowIOSModal(true);
    }
  };

  return (
    <>
      {variant === 'menu-row' ? (
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="w-full min-h-[42px] px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition-colors flex items-center justify-between cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <Smartphone className="w-4 h-4 text-[#2563EB]" />
            <span>Install Mobile App</span>
          </span>
          <span className="text-[11px] font-semibold text-[#2563EB]">
            {hasNativePrompt ? 'Install' : 'How to'}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>Install App</span>
        </button>
      )}

      {showIOSModal && (
        <IOSInstallGuideModal
          onClose={() => {
            setShowIOSModal(false);
            onActionDone?.();
          }}
        />
      )}
    </>
  );
}

export function MobileInstallPromptBanner() {
  const { isInstalled, isInstallable, isIOS, hasNativePrompt, install } = usePWAInstall();
  const [dismissed, setDismissed] = useState<boolean>(wasRecentlyDismissed);
  const [showIOSModal, setShowIOSModal] = useState(false);

  if (isInstalled || !isInstallable || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  };

  const handleTrigger = async () => {
    if (hasNativePrompt) {
      await install();
      return;
    }
    if (isIOS) {
      setShowIOSModal(true);
    }
  };

  return (
    <>
      <div className="lg:hidden mb-2.5 px-3 py-2.5 rounded-xl bg-white border border-[#DBEAFE] flex items-center justify-between gap-2.5 shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#0F172A] text-white flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#0F172A] truncate">
              Install SocialDesk on your phone
            </div>
            <div className="text-[11px] text-[#64748B] truncate">
              Full-screen inbox &amp; instant DM alerts
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void handleTrigger()}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors whitespace-nowrap cursor-pointer"
          >
            Install
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install app banner"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showIOSModal && <IOSInstallGuideModal onClose={() => setShowIOSModal(false)} />}
    </>
  );
}

function IOSInstallGuideModal({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Install SocialDesk AI on iPhone or iPad"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl p-5 shadow-xl space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-[#0F172A]">
              Add SocialDesk to Home Screen
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Launch full-screen with Safari PWA support &amp; iOS alerts
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close instructions"
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 inline-flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F8FAFC]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="text-xs text-[#334155] space-y-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3.5">
          <li className="flex items-start gap-2">
            <span className="font-mono font-semibold text-[#2563EB]">1.</span>
            <span>
              Tap the Safari <Share className="inline w-3.5 h-3.5 text-[#2563EB] mx-0.5" />{' '}
              <strong>Share</strong> button at the bottom of your screen.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-mono font-semibold text-[#2563EB]">2.</span>
            <span>
              Scroll down and tap <strong>Add to Home Screen</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-mono font-semibold text-[#2563EB]">3.</span>
            <span>
              Open <strong>SocialDesk</strong> from your home screen and turn on Push Alerts.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>
  );
}
