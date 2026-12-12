// KeylessChat service worker: app shell cached, network-first for CDN/modules.
const VERSION = "keylesschat-v1";
const SHELL = [
  "./",
  "./index.html",
  "./css/styles.css",
  "./js/app.js",
  "./js/chat.js",
  "./js/core.js",
  "./js/markdown.js",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/favicon.svg",
  "./offline.html",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never cache model/gateway API traffic.
  if (/ai-gateway\.kilo\.ai|blockrun\.ai|open-meteo\.com|geocoding-api\.open-meteo\.com/.test(url.host)) {
    return; // let the network handle it
  }

  // Same-origin app shell: cache-first, refresh in background.
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.match(req).then((hit) => {
        const net = fetch(req)
          .then((res) => {
            if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
            return res;
          })
          .catch(() => hit);
        return hit || net;
      })
    );
    return;
  }

  // Cross-origin (CDN modules, highlight.js): network-first, fall back to cache.
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req))
  );
});