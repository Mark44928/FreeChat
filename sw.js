// FreeChat service worker.
// Code (JS/CSS/HTML) is network-first so deployments take effect immediately;
// the cache is the offline fallback. Media/icons stay cache-first.
const VERSION = "freechat-v81";
const MODELS_DEV_CACHE = "freechat-modelsdev-v1";
const SHELL = [
  "./",
  "./index.html",
  "./css/styles.css",
  "./js/app.js",
  "./js/chat.js",
  "./js/core.js",
  "./js/github-mcp.js",
  "./js/idb.js",
  "./js/markdown.js",
  "./js/mcp.js",
  "./js/timed-themes.js",
  "./js/wolfram-mcp.js",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/apple-touch-icon.png",
  "./offline.html",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      // no-store bypass: a poisoned HTTP cache must not refill the shell
      // with a stale (possibly crashing) module during install.
      await Promise.all(
        SHELL.map(async (url) => {
          const res = await fetch(url, { cache: "no-store" });
          if (res && res.ok) await cache.put(url, res);
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // Only prune OUR caches: sibling PWAs on the same origin share
            // the Cache Storage namespace.
            .filter((k) => k.startsWith("freechat-") && k !== VERSION && k !== MODELS_DEV_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // models.dev catalog (cross-origin, ~7 MB): serve cached copy first,
  // refresh in background. App also caches a slim index; this avoids
  // refetching the full payload on every cold load.
  if (url.hostname === "models.dev" && url.pathname.includes("api.json")) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(MODELS_DEV_CACHE);
        const hit = await cache.match(req);
        const network = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => null);
        if (hit) return hit; // stale-while-revalidate: refresh already queued
        const res = await network;
        if (res) return res;
        throw new Error("models.dev offline and not cached");
      })()
    );
    return;
  }

  // Never cache gateway/tool traffic. Same-origin only gets the offline
  // shell; every other host (gateways, CDNs) passes through.
  if (url.origin !== location.origin) {
    return;
  }

  const isCode = /\.(js|css|html|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/");

  e.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      if (isCode) {
        // Network-first for code (JS/CSS/HTML/manifest + directory
        // navigations): deploys apply immediately; the cache is the
        // offline fallback. VERSION bumps purge stale shells.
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
      }
      // Cache-first with background revalidate for static assets (icons
      // etc): serve instantly, refresh in the background for next load.
      const hit = await cache.match(req);
      if (hit) {
        fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()).catch(() => {}); }).catch(() => {});
        return hit;
      }
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch {
        const hit2 = await cache.match(req);
        if (hit2) return hit2;
        if (req.mode === "navigate") {
          const offline = await cache.match("./offline.html");
          if (offline) return offline;
        }
        throw new Error("offline and not cached");
      }
    })()
  );
});