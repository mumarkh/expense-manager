// Offline support: cache the app shell, serve it cache-first, refresh in the background.
const CACHE = 'expense-manager-v58';
const ASSETS = ['./', 'index.html', 'styles.css', 'recurring.js', 'backup.js', 'before.js', 'zakat.js', 'cards.js', 'borrow.js', 'lock.js', 'drive-backup.js', 'search.js', 'returns.js', 'budgets.js', 'advisor.js', 'advisor-plan.js', 'advisor-savings.js', 'advisor-settings.js', 'app.js', 'statement.js', 'statement-pdf.js', 'report-pdf.js', 'statement-mail.js', 'google/monthly-statement.gs', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(cached => {
    const fresh = fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => cached);
    return cached || fresh;
  }));
});
