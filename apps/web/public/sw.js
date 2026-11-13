// Barakah Suite service worker. It does two small things and nothing risky:
//  1. If a page cannot be fetched because there is no connection, show a friendly offline page instead of the browser's error.
//  2. Keep the app's own static files (scripts, styles, fonts, icons) so the app opens faster and an open page keeps working.
// It never stores pages, API answers or anything about a person or a business: money data is never served from a stale copy.
const VERSION = 'v2'; // bumped so visitors drop the old cached icons
const STATIC = `static-${VERSION}`;
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC)
      .then((c) => c.add(OFFLINE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== STATIC).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const isStatic = (url) =>
  url.pathname.startsWith('/_next/static/') || /\.(?:woff2?|ttf|png|svg|ico)$/.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // the API and everything else is never touched

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
  }
});
