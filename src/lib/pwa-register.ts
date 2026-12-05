import { registerSW } from 'virtual:pwa-register';

type UpdateListener = (updateAvailable: boolean) => void;

let updateReady = false;
let triggerUpdate: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<UpdateListener>();

function notifyListeners() {
  for (const listener of listeners) {
    listener(updateReady);
  }
}

export function initPwaServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  triggerUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateReady = true;
      notifyListeners();
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // Poll hourly for new deployments so installed standalone apps update smoothly
      window.setInterval(() => {
        if (navigator.onLine) {
          void registration.update().catch(() => {});
        }
      }, 60 * 60 * 1000);
    },
    onRegisterError(error) {
      console.warn('Service worker registration skipped or unavailable:', error);
    },
  });
}

export function subscribeToPwaUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  listener(updateReady);
  return () => {
    listeners.delete(listener);
  };
}

export async function applyPwaUpdate() {
  if (triggerUpdate) {
    await triggerUpdate(true);
  } else {
    window.location.reload();
  }
}
