const SHELL_CACHE = "duo-hub-shell-v5";
const SNAPSHOT_CACHE = "duo-hub-snapshot-v1";
const IMAGE_CACHE = "duo-hub-images-v1";
const SHELL_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => ![SHELL_CACHE, SNAPSHOT_CACHE, IMAGE_CACHE].includes(key))
          .map((key) => caches.delete(key)),
      ),
    ).then(() => self.clients.claim()),
  );
});

function isSnapshotRequest(url) {
  return url.pathname === "/snapshot.json";
}

function isImageRequest(url) {
  return url.pathname.startsWith("/img/");
}

async function networkFirstSnapshot(request) {
  const cache = await caches.open(SNAPSHOT_CACHE);
  try {
    const response = await fetch(request);
    const contentType = response.headers.get("content-type") || "";
    if (response.ok && contentType.includes("application/json")) {
      await cache.put("/snapshot.json", response.clone());
    }
    return response;
  } catch (error) {
    const cached = await cache.match("/snapshot.json");
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirstImage(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  const fetched = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || fetched;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (isSnapshotRequest(url)) {
    event.respondWith(networkFirstSnapshot(request));
    return;
  }
  if (isImageRequest(url)) {
    event.respondWith(cacheFirstImage(request));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/index.html").then((cached) => cached || caches.match("/"))),
    );
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});
