// Guarda la página en el celular para que abra sin señal.
const VERSION = "prueba-sin-senal-v1";
const ARCHIVOS = ["./", "index.html", "app.js", "manifest.webmanifest", "icono-192.png", "icono-512.png"];

self.addEventListener("install", (evento) => {
  evento.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  if (evento.request.method !== "GET") return;
  const mismoSitio = new URL(evento.request.url).origin === self.location.origin;
  if (!mismoSitio) return; // lo de otros sitios (Supabase) no se guarda
  evento.respondWith(
    caches.match(evento.request, { ignoreSearch: true }).then((guardado) => {
      const red = fetch(evento.request)
        .then((respuesta) => {
          if (respuesta.ok) {
            const copia = respuesta.clone();
            caches.open(VERSION).then((c) => c.put(evento.request, copia));
          }
          return respuesta;
        })
        .catch(() => guardado);
      return guardado || red;
    })
  );
});
