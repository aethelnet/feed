// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed Offline-First Service Worker (instant Cache-First app shell; zero hang when WAN is unplugged) */
const CACHE_NAME = "feed-shell-v162-dev5";
const SHELL_ASSETS = [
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
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-180.png",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          SHELL_ASSETS.map((asset) =>
            fetch(new Request(asset, { cache: "reload" }))
              .then((res) => {
                if (res && res.ok) return cache.put(asset, res);
              })
              .catch(() => {})
          )
        )
      )
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

async function fetchWithTimeout(req, timeoutMs = 2500) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetch(req, ctrl ? { signal: ctrl.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function matchShellNavigation(cache) {
  return (await cache.match("./index.html")) || (await cache.match("./"));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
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
          const netRes = await fetchWithTimeout(req, 3000);
          if (netRes && netRes.ok) {
            cache.put("./index.html", netRes.clone()).catch(() => {});
          }
          return netRes;
        } catch {
          return (await matchShellNavigation(cache)) || Response.error();
        }
      }

      // 2. Instant Cache-First for versioned static shell assets (app.js, p2p.js, style.css, icons)
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;

      // 3. Cache miss -> short-timeout network fetch + cache populate
      try {
        const netRes = await fetchWithTimeout(req, 3500);
        if (netRes && netRes.ok) {
          cache.put(req, netRes.clone()).catch(() => {});
        }
        return netRes;
      } catch {
        return Response.error();
      }
    })()
  );
});
