import React, { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const INSTALL_DISMISSED_KEY = 'jtf:install-banner-dismissed';

export const MobileAppBanner: React.FC<{ portalLabel?: string }> = ({ portalLabel = 'JTF Team Portal' }) => {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIosInstallable, setIsIosInstallable] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(INSTALL_DISMISSED_KEY) === 'true';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    if (isIos && !isStandalone) {
      setIsIosInstallable(true);
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const result = await installPrompt.userChoice;
    if (result.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleDismiss = () => {
    setDismissed(true);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(INSTALL_DISMISSED_KEY, 'true');
    }
  };

  const showInstall = !dismissed && (Boolean(installPrompt) || isIosInstallable);

  if (isOnline && !showInstall) return null;

  return (
    <div className="w-full">
      {!isOnline && (
        <div
          role="status"
          className="bg-red-50 border-b border-red-200 text-red-800 px-4 py-1.5 text-xs font-semibold text-center"
        >
          You&apos;re offline — changes can&apos;t be saved until you reconnect.
        </div>
      )}

      {showInstall && (
        <div className="bg-blue-50 border-b border-blue-200 text-blue-900 px-4 py-1.5 text-xs flex items-center justify-between gap-2 flex-wrap">
          <span>
            {installPrompt
              ? `Install ${portalLabel} on your phone for full-screen app mode.`
              : `Tip: Tap Share → "Add to Home Screen" to use ${portalLabel} like an app.`}
          </span>
          <div className="flex items-center gap-2">
            {installPrompt && (
              <button
                type="button"
                onClick={() => void handleInstall()}
                className="bg-blue-600 text-white rounded px-2.5 py-1 text-[11px] font-bold hover:bg-blue-700"
              >
                Install App
              </button>
            )}
            <button
              type="button"
              onClick={handleDismiss}
              className="text-blue-800 border border-blue-300 rounded px-2 py-0.5 text-[11px] font-semibold hover:bg-blue-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
