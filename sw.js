// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed Offline-First Service Worker (instant Cache-First app shell; zero hang when WAN is unplugged) */
const CACHE_NAME = "feed-shell-v250";
const CRITICAL_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./data.js",
  "./card-engine.js",
  "./i18n.js",
  "./social.js",
  "./qr.js",
  "./p2p.js",
  "./sheet.js",
  "./map-lens.js",
  "./app.js",
  "./personal-os.js",
  "./manifest.webmanifest",
];
const OPTIONAL_SHELL_ASSETS = [
  "./icon.svg",
  "./icon-180.png",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
];

async function fetchWithTimeout(req, timeoutMs = 10000) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetch(req, ctrl ? { signal: ctrl.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function cacheAssetWithRetry(cache, asset, { timeoutMs = 12000, retries = 1 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(new Request(asset, { cache: "reload" }), timeoutMs);
      if (res && res.ok) {
        await cache.put(asset, res);
        return true;
      }
      lastErr = new Error(`HTTP ${res ? res.status : 0} for ${asset}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to cache ${asset}`);
}

async function cacheInBatches(cache, assets, { concurrency = 4, required = true } = {}) {
  for (let i = 0; i < assets.length; i += concurrency) {
    const batch = assets.slice(i, i + concurrency);
    if (required) {
      await Promise.all(batch.map((asset) => cacheAssetWithRetry(cache, asset, { timeoutMs: 12000, retries: 1 })));
    } else {
      await Promise.all(
        batch.map((asset) =>
          cacheAssetWithRetry(cache, asset, { timeoutMs: 8000, retries: 0 }).catch(() => {})
        )
      );
    }
  }
}

self.addEventListener("install", (event) => {
  // Atomic install: NEVER activate or evict the working previous cache if style.css/app.js/index.html failed!
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cacheInBatches(cache, CRITICAL_SHELL_ASSETS, { concurrency: 4, required: true });
        await cacheInBatches(cache, OPTIONAL_SHELL_ASSETS, { concurrency: 4, required: false });
        await self.skipWaiting();
      })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

async function matchShellNavigation(cache) {
  return (await cache.match("./index.html")) || (await cache.match("./"));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/s/")) return;
  if (url.pathname.startsWith("/l/")) return;
  if (url.pathname.startsWith("/p/")) return;
  if (url.pathname.startsWith("/t/")) return;
  if (url.pathname.startsWith("/e/")) return;
  if (url.pathname === "/explore" || url.pathname === "/explore/") return;
  if (url.pathname === "/robots.txt" || url.pathname === "/sitemap.xml" || url.pathname === "/feed.xml") return;
  if (url.pathname === "/seo.css" || url.pathname === "/seo-bridge.js") return;
  // Never intercept sw.js itself so online updates are always discovered cleanly!
  if (url.pathname.endsWith("/sw.js")) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // 1. Instant Cache-First for HTML navigation (incl. /#p2p=FEED1:... & /?lang=...) -> 0 ms hang even with WAN unplugged!
      if (req.mode === "navigate") {
        const cachedNav = await matchShellNavigation(cache);
        if (cachedNav) return cachedNav;
        try {
          const netRes = await fetchWithTimeout(req, 8000);
          if (netRes && netRes.ok) {
            cache.put("./index.html", netRes.clone()).catch(() => {});
          }
          return netRes;
        } catch {
          return (await matchShellNavigation(cache)) || (await caches.match("./index.html")) || Response.error();
        }
      }

      // 2. Instant Cache-First for versioned static shell assets (app.js, p2p.js, style.css, icons)
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;

      // 3. Cache miss -> resilient network fetch + cache populate (fallback to any cached copy before failing)
      try {
        const netRes = await fetchWithTimeout(req, 10000);
        if (netRes && netRes.ok) {
          cache.put(req, netRes.clone()).catch(() => {});
        }
        return netRes;
      } catch {
        const anyCached = await caches.match(req, { ignoreSearch: true });
        return anyCached || Response.error();
      }
    })()
  );
});
