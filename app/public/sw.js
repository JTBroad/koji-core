// Service worker: makes the app installable and shows push notifications. No caching: the app is
// live and behind a login, so an offline copy would only be stale.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {}); // network as usual

self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || 'Koji', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/badge.png', // Android draws this one in the status bar, so it is white on transparent
    tag: d.item || 'koji', // a newer notification with the same tag replaces the old one
    vibrate: [100, 60, 100],
    actions: d.item ? [{ action: 'done', title: 'Done' }] : [],
    data: { url: d.url || '/', item: d.item },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (e.action === 'done' && e.notification.data?.item) {
    e.waitUntil(fetch('/api/inbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'change', slug: e.notification.data.item, status: 'done' }) }));
    return;
  }
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
    const open = tabs.find((t) => t.url.startsWith(self.location.origin));
    return open ? open.navigate(url).then((c) => c.focus()) : self.clients.openWindow(url);
  }));
});
