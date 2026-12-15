// NetTune Service-Worker: App-Shell offline faehig, Assets cache-first,
// API network-first mit Cache-Fallback. Audio-Streams werden nie gecacht.
const CACHE = "nettune-v3";
const SHELL = ["/", "/index.html", "/manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Audio-Streaming und Recording-Downloads: nie abfangen
  if (url.pathname.startsWith("/api/stream") || url.pathname.startsWith("/api/record")) return;

  // API: erst Netzwerk, bei Fehler gecachte Antwort
  if (url.pathname.startsWith("/api/")) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((m) => m || Response.json({ error: "offline" }, { status: 503 })))
    );
    return;
  }

  // Navigation: erst Netzwerk, Fallback auf gecachte Shell
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }

  // Statische Assets (hash-basiert): cache-first
  // HTML-Antworten (SPA-Fallback bei unbekannten Pfaden) nie als Asset cachen
  e.respondWith(
    caches.match(req).then(
      (m) =>
        m ||
        fetch(req).then((res) => {
          const ct = res.headers.get("content-type") || "";
          if (res.ok && !ct.includes("text/html")) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});