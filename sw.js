// FreeChat service worker.
// Code (JS/CSS/HTML) is network-first so deployments take effect immediately;
// the cache is the offline fallback. Media/icons stay cache-first.
const VERSION = "freechat-v6";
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
    caches
      .open(VERSION)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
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

  // Never cache model/gateway/tool traffic. Same-origin only gets the
  // offline shell; every other host (gateways, CDNs) passes through.
  if (url.origin !== location.origin) {
    return;
  }

  const isCode = /\.(js|css|html|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/");

  // Network-first for code and documents, cache-first for static assets.
  e.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      if (!isCode) {
        const hit = await cache.match(req);
        if (hit) return hit;
      }
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch {
        const hit = await cache.match(req);
        if (hit) return hit;
        if (req.mode === "navigate") {
          const offline = await cache.match("./offline.html");
          if (offline) return offline;
        }
        throw new Error("offline and not cached");
      }
    })()
  );
});