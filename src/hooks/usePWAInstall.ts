import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let cachedPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<(ev: BeforeInstallPromptEvent | null) => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    cachedPrompt = event as BeforeInstallPromptEvent;
    for (const listener of promptListeners) {
      listener(cachedPrompt);
    }
  });
  window.addEventListener('appinstalled', () => {
    cachedPrompt = null;
    for (const listener of promptListeners) {
      listener(null);
    }
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectIOS(): { isIOS: boolean; isIOSSafari: boolean } {
  if (typeof window === 'undefined') return { isIOS: false, isIOSSafari: false };
  const ua = window.navigator.userAgent || '';
  const platform = window.navigator.platform || '';
  const maxTouchPoints = window.navigator.maxTouchPoints || 0;

  const isIOSDevice =
    /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isOtherIOSBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  const isIOSSafari = isIOSDevice && /Safari/i.test(ua) && !isOtherIOSBrowser;

  return { isIOS: isIOSDevice, isIOSSafari };
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    cachedPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [{ isIOS, isIOSSafari }] = useState(() => detectIOS());

  useEffect(() => {
    setIsInstalled(detectStandalone());

    const handlePromptChange = (ev: BeforeInstallPromptEvent | null) => {
      setDeferredPrompt(ev);
    };
    promptListeners.add(handlePromptChange);

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = () => {
      setIsInstalled(detectStandalone());
    };
    mediaQuery.addEventListener?.('change', handleDisplayChange);

    const handleInstalled = () => {
      cachedPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    };
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      promptListeners.delete(handlePromptChange);
      mediaQuery.removeEventListener?.('change', handleDisplayChange);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    const promptEvent = deferredPrompt ?? cachedPrompt;
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    cachedPrompt = null;
    setDeferredPrompt(null);
    if (outcome === 'accepted') {
      setIsInstalled(true);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !isInstalled && Boolean(deferredPrompt),
    isInstalled,
    isIOS: !isInstalled && isIOS,
    isIOSSafari,
    install,
  };
}
