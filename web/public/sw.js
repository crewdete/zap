/*
 * Zap Pro Connect — Service Worker (Phase 05). docs/NOTIFICATION_SYSTEM.md § 5–6.
 * Push and notification clicks only: no fetch handler, so nothing (and certainly no
 * authenticated API response) is ever cached. Standard sound/vibration (no customisation).
 */
'use strict';

const OCCURRENCE_URL =
  /^\/(occurrences|feedback)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Only in-app occurrence and feedback links are followed; anything else opens the app home. */
function safeUrl(value) {
  return typeof value === 'string' && OCCURRENCE_URL.test(value) ? value : '/';
}

function text(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = text(data.title, 80) || 'Zap Pro Connect';
  const options = {
    body: text(data.body, 200),
    icon: '/icon.svg',
    badge: '/icon.svg',
    data: { url: safeUrl(data.url), notificationId: text(data.notificationId, 64) },
  };
  const tag = text(data.tag, 64);
  if (tag) options.tag = tag;
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        let target = client;
        if ('navigate' in client) {
          try {
            target = (await client.navigate(url)) || client;
          } catch {
            target = client;
          }
        }
        if ('focus' in target) return target.focus();
        return undefined;
      }
      return self.clients.openWindow(url);
    })(),
  );
});

// The browser replaced the subscription: open app windows re-register it with the server.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windows) =>
        windows.forEach((w) => w.postMessage({ type: 'push-subscription-change' })),
      ),
  );
});
