/* SocialDesk AI Service Worker Web Push & Notification Click Handlers */

function sanitizeInternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed;
}

self.addEventListener('push', function (event) {
  let payload = {
    title: 'SocialDesk AI',
    body: 'New customer activity needs attention.',
    url: '/',
    tag: 'socialdesk-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title:
            typeof parsed.title === 'string' && parsed.title.trim()
              ? parsed.title.trim().slice(0, 100)
              : payload.title,
          body:
            typeof parsed.body === 'string' && parsed.body.trim()
              ? parsed.body.trim().slice(0, 220)
              : payload.body,
          url: sanitizeInternalUrl(parsed.url),
          tag:
            typeof parsed.tag === 'string' && parsed.tag.trim()
              ? parsed.tag.trim().slice(0, 80)
              : payload.tag,
        };
      }
    } catch {
      const textBody = event.data.text();
      if (textBody) {
        payload.body = textBody.slice(0, 220);
      }
    }
  }

  const options = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag,
    renotify: true,
    data: {
      url: payload.url,
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const targetUrl = sanitizeInternalUrl(
    event.notification && event.notification.data ? event.notification.data.url : '/'
  );

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (windowClients) {
        for (let i = 0; i < windowClients.length; i += 1) {
          const client = windowClients[i];
          if ('focus' in client) {
            client.postMessage({
              type: 'SOCIALDESK_NOTIFICATION_CLICK',
              url: targetUrl,
            });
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
