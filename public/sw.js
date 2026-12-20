const CACHE_NAME = 'vhdl-studio-offline-v4';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        await cache.addAll(['./', './index.html', './manifest.webmanifest']);
        const res = await fetch('./index.html');
        if (res.ok) {
          const html = await res.text();
          const assetMatches = html.match(/(?:\.?\/)?assets\/[^"'\s)]+/g) || [];
          const normalized = [
            ...new Set(
              assetMatches.map((m) =>
                m.startsWith('./') ? m : m.startsWith('/') ? `.${m}` : `./${m}`
              )
            ),
          ];
          if (normalized.length > 0) {
            await cache.addAll(normalized).catch(() => {});
          }
        }
      } catch {
        // Ignore precache failures when offline during install
      }
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;

  // Cache-first for Vite content-hashed assets
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return response;
          })
      )
    );
    return;
  }

  // Network-first with short timeout for navigation / app shell
  event.respondWith(
    fetchWithTimeout(req, 3000)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return (await caches.match('./index.html')) || Response.error();
        }
        return Response.error();
      })
  );
});
