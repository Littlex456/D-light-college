/* Push notification & offline safety handler loaded by the generated Workbox Service Worker */

self.addEventListener('activate', function (event) {
  var legacyCaches = ['dlight-public-site-data', 'dlight-public-media'];
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (key) {
            return legacyCaches.indexOf(key) !== -1;
          })
          .map(function (key) {
            return caches.delete(key);
          })
      );
    })
  );
});

self.addEventListener('push', function (event) {
  if (!event.data) return;

  var payload = {};
  try {
    payload = event.data.json();
  } catch (_err) {
    payload = { title: "D'Light College", body: event.data.text() };
  }

  var title = typeof payload.title === 'string' && payload.title ? payload.title : "D'Light College";
  var body =
    typeof payload.body === 'string' && payload.body
      ? payload.body
      : 'You have a new school portal update.';
  var targetUrl =
    typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/portal';

  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: typeof payload.tag === 'string' ? payload.tag : 'dlight-portal-notice',
      data: { url: targetUrl, category: payload.category || 'general' },
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/portal';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client.url.indexOf(targetUrl) !== -1 && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
