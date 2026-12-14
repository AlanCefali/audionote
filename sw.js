/* AudioNote service worker: lets the app open without a connection.
   - The app's own files: fetched fresh when online (so updates arrive), cached copy when offline.
   - Libraries and fonts from CDNs: cached after first use.
   - Speech model files are cached by the speech library itself. */
const SHELL_CACHE = 'audionote-shell-v3';
const CDN_CACHE = 'audionote-cdn-v1';
const SHELL = [
  './', 'index.html', 'css/app.css',
  'js/db.js', 'js/waveform.js', 'js/transcriber.js', 'js/app.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
const CDN_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

// Web hosts like GitHub Pages can't send these headers. Adding them here lets the speech
// model use several processor cores ("cross-origin isolation"), which is much faster.
function isolate(res) {
  if (!res || res.type === 'opaque' || res.type === 'error') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('audionote-') && k !== SHELL_CACHE && k !== CDN_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, copy)); }
          return isolate(res);
        })
        .catch(async () => {
          const hit = await caches.match(req, { ignoreSearch: true });
          if (hit) return isolate(hit);
          if (req.mode === 'navigate') return isolate(await caches.match('index.html'));
          return Response.error();
        })
    );
    return;
  }

  // Large WebAssembly files are cached by the speech library; don't store them twice.
  if (CDN_HOSTS.includes(url.hostname) && !url.pathname.endsWith('.wasm')) {
    e.respondWith(
      caches.open(CDN_CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      })
    );
  }
});
