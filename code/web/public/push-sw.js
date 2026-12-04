/* Web Push handlers, imported into the generated (Workbox) service worker. */
/* global self, URL, fetch */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'TravelSteps';
  const options = {
    body: data.body || '',
    tag: data.tag,
    icon: '/pwa-192.png',
    badge: '/badge-96.png',
    // Day reminder: buttons where the browser has them (others just open `url`).
    actions: Array.isArray(data.actions) ? data.actions : undefined,
    data: { url: data.url || '/', writeUrl: data.writeUrl, restDay: data.restDay },
  };
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((list) => list.forEach((c) => c.postMessage({ type: 'push' }))),
    ]),
  );
});

function openApp(path) {
  const url = new URL(path || '/', self.location.origin);
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const client of list) {
      if (new URL(client.url).origin === url.origin && 'focus' in client) {
        return client.focus().then((c) => (c && 'navigate' in c ? c.navigate(url.href) : undefined));
      }
    }
    return self.clients.openWindow(url.href);
  });
}

/** "Het was een rustdag" straight from the notification; falls back to the notification page. */
function markRestDay(rest) {
  return fetch(`/api/travels/${encodeURIComponent(rest.travelId)}/rest-days/${encodeURIComponent(rest.day)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'TravelSteps' },
  }).then(
    (res) => (res.ok ? undefined : openApp('/meldingen')),
    () => openApp('/meldingen'),
  );
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  if (event.action === 'rest' && data.restDay) {
    event.waitUntil(markRestDay(data.restDay));
  } else if (event.action === 'write' && data.writeUrl) {
    event.waitUntil(openApp(data.writeUrl));
  } else {
    event.waitUntil(openApp(data.url));
  }
});
