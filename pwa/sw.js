var CACHE_NAME = 'control-caja-pwa-v1';
var SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function() {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.map(function(key) {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function(event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var reqUrl;
  try {
    reqUrl = new URL(req.url);
  } catch (e) {
    return;
  }

  // Solo cachear recursos del mismo origen (shell PWA), dejar pasar Apps Script directo
  if (reqUrl.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req).then(function(networkRes) {
      if (networkRes && networkRes.status === 200) {
        var copy = networkRes.clone();
        caches.open(CACHE_NAME).then(function(cache) {
          cache.put(req, copy);
        });
      }
      return networkRes;
    }).catch(function() {
      return caches.match(req).then(function(cached) {
        return cached || caches.match('./index.html');
      });
    })
  );
});
