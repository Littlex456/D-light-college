import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, BellRing, CheckCheck, Loader2, Settings, X } from 'lucide-react';
import { useAsyncLock } from './PortalUi';
import { useAuth } from '../context/AuthContext';

export interface PortalNotificationItem {
  id: number;
  title: string;
  message: string;
  recipientRole: string;
  isRead: boolean;
  createdAt: string;
}

interface PushConfigResponse {
  vapidConfigured: boolean;
  vapidPublicKey: string | null;
  activeDeviceCount: number;
  categories: Array<{ id: string; label: string }>;
  selectedCategories: string[];
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function NotificationBell() {
  const { apiFetch, token, user } = useAuth();
  const isDirectorReadOnly = user?.role === 'director';
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'inbox' | 'push'>('inbox');
  const [items, setItems] = useState<PortalNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selected, setSelected] = useState<PortalNotificationItem | null>(null);

  // Push Notification Settings State
  const [pushConfig, setPushConfig] = useState<PushConfigResponse | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    'assignments',
    'deadlines',
    'results',
    'announcements',
    'timetable',
    'reminders',
  ]);
  const { isBusy, runWithLock } = useAsyncLock();
  const pushBusy = isBusy('push_enable') || isBusy('push_disable');
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );

  const pushApiSupported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const loadNotifications = useCallback(async () => {
    if (!token || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    try {
      const data = await apiFetch<{ items: PortalNotificationItem[]; unreadCount: number }>(
        '/api/portal/notifications'
      );
      setItems(data.items || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // ignore transient poll failures
    }
  }, [apiFetch, token]);

  const loadPushConfig = useCallback(async () => {
    if (!token || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    try {
      const cfg = await apiFetch<PushConfigResponse>('/api/portal/push/config');
      setPushConfig(cfg);
      if (Array.isArray(cfg.selectedCategories) && cfg.selectedCategories.length > 0) {
        setSelectedCategories(cfg.selectedCategories);
      }
      if ('Notification' in window) {
        setBrowserPermission(Notification.permission);
      }
    } catch {
      // ignore
    }
  }, [apiFetch, token]);

  useEffect(() => {
    loadNotifications();
    const timer = setInterval(loadNotifications, 45000);
    return () => clearInterval(timer);
  }, [loadNotifications]);

  async function handleSelect(item: PortalNotificationItem) {
    setSelected(item);
    if (!item.isRead && !isDirectorReadOnly) {
      try {
        await apiFetch(`/api/portal/notifications/${item.id}/read`, { method: 'POST' });
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
  }

  async function handleMarkAllRead() {
    if (isDirectorReadOnly) return;
    await runWithLock('mark_all_read', async () => {
      try {
        await apiFetch('/api/portal/notifications/read-all', { method: 'POST' });
        setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
        setUnreadCount(0);
      } catch {
        // ignore
      }
    });
  }

  async function handleEnablePush() {
    setPushMessage(null);
    if (!pushApiSupported) {
      setPushMessage('Push notifications are not supported on this browser or device.');
      return;
    }

    await runWithLock('push_enable', async () => {
      try {
        const permission = await Notification.requestPermission();
        setBrowserPermission(permission);
        if (permission !== 'granted') {
          setPushMessage('Notification permission was not granted.');
          return;
        }

        if (!pushConfig?.vapidConfigured || !pushConfig.vapidPublicKey) {
          setPushMessage(
            'Browser permission granted. Server Web Push delivery keys (VAPID) can be configured in production environment settings.'
          );
          return;
        }

        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        const subscription =
          existing ??
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(pushConfig.vapidPublicKey),
          }));

        const json = subscription.toJSON();
        await apiFetch('/api/portal/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            endpoint: json.endpoint,
            keys: json.keys,
            categories: selectedCategories,
          }),
        });
        await loadPushConfig();
        setPushMessage('Device subscribed for selected portal alerts.');
      } catch (err: unknown) {
        setPushMessage(
          err instanceof Error ? err.message : 'Unable to register browser push alerts.'
        );
      }
    });
  }

  async function handleDisablePush() {
    setPushMessage(null);
    await runWithLock('push_disable', async () => {
      try {
        let endpoint: string | undefined;
        if (pushApiSupported) {
          const registration = await navigator.serviceWorker.ready;
          const sub = await registration.pushManager.getSubscription();
          if (sub) {
            endpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
          }
        }
        await apiFetch('/api/portal/push/subscribe', {
          method: 'DELETE',
          body: JSON.stringify({ endpoint }),
        });
        await loadPushConfig();
        setPushMessage('Browser push alerts disabled for this device.');
      } catch (err: unknown) {
        setPushMessage(err instanceof Error ? err.message : 'Unable to disable push alerts.');
      }
    });
  }

  async function handleToggleCategory(catId: string) {
    const next = selectedCategories.includes(catId)
      ? selectedCategories.filter((c) => c !== catId)
      : [...selectedCategories, catId];
    setSelectedCategories(next);
    if (pushConfig && pushConfig.activeDeviceCount > 0) {
      try {
        await apiFetch('/api/portal/push/preferences', {
          method: 'PUT',
          body: JSON.stringify({ categories: next }),
        });
      } catch {
        // ignore transient save errors
      }
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            void loadNotifications();
            void loadPushConfig();
          }
        }}
        aria-label="Open notifications"
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-md border border-[#E4DFD5] bg-[#FAF7F0] hover:bg-[#EFEAE0] text-[#0F213E] cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#B58D3D] text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-[#E4DFD5] rounded-lg shadow-xl z-40 overflow-hidden">
          <div className="px-4 py-3 bg-[#0F213E] text-[#FAF7F0] flex items-center justify-between gap-2">
            <div>
              <p className="font-serif text-sm font-semibold">
                {viewMode === 'inbox' ? 'Notifications' : 'Push Alert Settings'}
              </p>
              <p className="text-[11px] text-[#D6B46B]">
                {viewMode === 'inbox'
                  ? `${unreadCount} unread`
                  : `${pushConfig?.activeDeviceCount ?? 0} active device(s)`}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {viewMode === 'inbox' && unreadCount > 0 && !isDirectorReadOnly && (
                <button
                  type="button"
                  disabled={isBusy('mark_all_read')}
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[#FAF7F0] disabled:opacity-60 cursor-pointer"
                >
                  {isBusy('mark_all_read') ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CheckCheck className="w-3 h-3" />
                  )}
                  <span>{isBusy('mark_all_read') ? 'Saving...' : 'Mark all read'}</span>
                </button>
              )}
              {!isDirectorReadOnly && (
                <button
                  type="button"
                  onClick={() => {
                    const nextMode = viewMode === 'inbox' ? 'push' : 'inbox';
                    setViewMode(nextMode);
                    setSelected(null);
                    if (nextMode === 'push') void loadPushConfig();
                  }}
                  aria-label={viewMode === 'inbox' ? 'Push notification settings' : 'Back to notifications'}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[#FAF7F0] cursor-pointer"
                >
                  <Settings className="w-3 h-3" />
                  <span>{viewMode === 'inbox' ? 'Alerts' : 'Inbox'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="p-1 text-[#FAF7F0]/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {viewMode === 'push' ? (
            <div className="p-4 space-y-3 text-xs text-[#334155]">
              {!pushApiSupported ? (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900">
                  Browser push notifications are not supported on this device or browser mode. On
                  iPhone/iPad, install the app to your Home Screen first (iOS 16.4+).
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md px-3 py-2">
                    <span>
                      Permission:{' '}
                      <strong className="capitalize text-[#0F213E]">{browserPermission}</strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={pushBusy}
                        onClick={handleEnablePush}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F213E] hover:bg-[#19335D] text-[#FAF7F0] font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy('push_enable') ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <BellRing className="w-3 h-3" />
                        )}
                        <span>{isBusy('push_enable') ? 'Enabling...' : 'Enable'}</span>
                      </button>
                      {(pushConfig?.activeDeviceCount ?? 0) > 0 && (
                        <button
                          type="button"
                          disabled={pushBusy}
                          onClick={handleDisablePush}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#CBD5E1] text-[#0F213E] hover:bg-white disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy('push_disable') ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <BellOff className="w-3 h-3" />
                          )}
                          <span>{isBusy('push_disable') ? 'Disabling...' : 'Off'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="font-semibold text-[#0F213E]">Alert categories</p>
                    <div className="grid grid-cols-1 gap-1.5">
                      {(pushConfig?.categories ?? [
                        { id: 'assignments', label: 'New assignments' },
                        { id: 'deadlines', label: 'Upcoming deadlines' },
                        { id: 'results', label: 'Published results' },
                        { id: 'announcements', label: 'School announcements' },
                        { id: 'timetable', label: 'Timetable changes' },
                        { id: 'reminders', label: 'Important school reminders' },
                      ]).map((cat) => (
                        <label
                          key={cat.id}
                          className="flex items-center gap-2 px-2.5 py-1.5 rounded border border-[#EFEAE0] hover:bg-[#FAF7F0] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedCategories.includes(cat.id)}
                            onChange={() => void handleToggleCategory(cat.id)}
                            className="rounded border-[#CBD5E1] text-[#0F213E]"
                          />
                          <span>{cat.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {pushMessage && (
                <p className="text-[11px] bg-[#FAF7F0] border border-[#E4DFD5] rounded px-2.5 py-2 text-[#0F213E]">
                  {pushMessage}
                </p>
              )}
            </div>
          ) : selected ? (
            <div className="p-4 space-y-3">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-xs font-semibold text-[#8A651D] hover:underline cursor-pointer"
              >
                ← Back to all notifications
              </button>
              <div>
                <h4 className="font-semibold text-sm text-[#0F213E]">{selected.title}</h4>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {new Date(selected.createdAt).toLocaleString()}
                </p>
              </div>
              <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-line">
                {selected.message}
              </p>
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-[#EFEAE0]">
              {items.length === 0 ? (
                <p className="p-5 text-xs text-center text-[#64748B]">No notifications yet.</p>
              ) : (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item)}
                    className={`w-full text-left px-4 py-3 hover:bg-[#FAF7F0] transition-colors cursor-pointer ${
                      !item.isRead ? 'bg-[#FAF7F0]/70' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-xs ${
                          !item.isRead ? 'font-bold text-[#0F213E]' : 'font-medium text-[#334155]'
                        }`}
                      >
                        {item.title}
                      </p>
                      {!item.isRead && (
                        <span className="w-2 h-2 rounded-full bg-[#B58D3D] shrink-0 mt-1" />
                      )}
                    </div>
                    <p className="text-xs text-[#64748B] line-clamp-2 mt-0.5">{item.message}</p>
                    <p className="text-[10px] text-[#94A3B8] mt-1">
                      {new Date(item.createdAt).toLocaleDateString()}
                    </p>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
