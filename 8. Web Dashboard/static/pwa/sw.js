/* Finance Commission app (PWA), 2026-12-07.
 *
 * Installable only -- nothing on the dashboard is cached for reuse. Every
 * page and every figure comes from the server each time (commission data is
 * private and changes all day, and the pages already send no-store), so an
 * installed app never shows stale numbers. The one thing kept is a small
 * "You're offline" page, shown when a page cannot be reached at all.
 */
const OFFLINE_CACHE = "commission-offline-v1";
const OFFLINE_URL = "/static/pwa/offline.html";

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches.open(OFFLINE_CACHE)
            .then((cache) => cache.addAll([OFFLINE_URL, "/static/pwa/icon-192.png"]))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== OFFLINE_CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// Only page loads are watched; data, scripts and downloads go straight to the
// network as if there were no service worker.
self.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.mode !== "navigate" || req.method !== "GET") return;
    event.respondWith(
        fetch(req).catch(() => caches.match(OFFLINE_URL))
    );
});
