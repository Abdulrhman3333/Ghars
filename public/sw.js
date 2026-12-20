const CACHE_PREFIX = "ghars-pwa";
const CACHE_NAME = `${CACHE_PREFIX}-v4`;
const FONT_CACHE_NAME = `${CACHE_PREFIX}-fonts-v1`;
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll([OFFLINE_URL, "/manifest.webmanifest", "/icons/icon.svg"]),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith(CACHE_PREFIX) &&
                key !== CACHE_NAME &&
                key !== FONT_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Cache QCF v2 font files permanently for fast offline/repeat Mushaf loads
  if (
    url.hostname === "verses.quran.foundation" &&
    url.pathname.endsWith(".woff2")
  ) {
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          cache.put(request, response.clone());
        }
        return response;
      }),
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Never persist authenticated HTML, API responses or React Server Components.
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }
  if (![OFFLINE_URL, "/manifest.webmanifest", "/icons/icon.svg"].includes(url.pathname)
      || url.search) return;
  event.respondWith(caches.open(CACHE_NAME).then(async cache =>
    (await cache.match(request)) || fetch(request)
  ));
});
