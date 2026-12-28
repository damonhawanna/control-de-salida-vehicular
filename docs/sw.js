/* Service Worker PWA · solo cachea recursos estáticos del cascarón;
   las peticiones a Supabase y al mapa siempre van a la red. */
const CACHE = "ugel-churcampa-pases-v2";
const SHELL = [
  "./", "./index.html", "./demo.html", "./style.css?v=20261228b",
  "./supabase-config.js?v=20261228b", "./app-supabase.js?v=20261228b", "./manifest.json",
  "./logo-ugel.png", "./logo-ugel-sm.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase / CDN / mapas: siempre red
  event.respondWith(
    fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});
