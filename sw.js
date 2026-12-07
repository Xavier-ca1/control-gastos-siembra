const CACHE_NAME = 'gastos-siembra-v5';
const APP_SHELL_URLS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './js/config.js',
  './js/ui-helpers.js',
  './js/sync.js',
  './js/operations.js',
  './js/views.js',
  './js/main.js'
];

const EXTERNAL_CDN_URLS = [
  'https://cdn.tailwindcss.com',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(APP_SHELL_URLS);

      await Promise.allSettled(
        EXTERNAL_CDN_URLS.map(async (url) => {
          try {
            const response = await fetch(url, { mode: 'no-cors' });
            if (response) {
              await cache.put(url, response);
            }
          } catch {
            // Ignorar si no hay conexión durante la instalación del SW
          }
        })
      );

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Nunca cachear llamadas a la API de Supabase en el SW; la app maneja la caché y cola en localStorage
  if (url.hostname.endsWith('.supabase.co')) {
    return;
  }

  // Navegación HTML: Network-first con fallback a caché offline
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put('./index.html', networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cached = await caches.match('./index.html');
          return cached || caches.match('./');
        }
      })()
    );
    return;
  }

  // Recursos estáticos y CDNs: Cache-first con actualización en segundo plano
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreVary: true });

      const networkPromise = fetch(request)
        .then((response) => {
          if (response && (response.ok || response.type === 'opaque')) {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const networkResponse = await networkPromise;
      if (networkResponse) return networkResponse;

      return new Response('', { status: 504, statusText: 'Offline' });
    })()
  );
});
