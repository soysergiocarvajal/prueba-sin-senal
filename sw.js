// Guarda la página en el celular para que abra sin señal.
const VERSION = "prueba-sin-senal-v4";
const ESPERA_RED_MS = 4000; // con señal débil, a los 4 s se usa la copia guardada
const ARCHIVOS = ["./", "index.html", "app.js", "manifest.webmanifest", "icono-192.png", "icono-512.png", "mapa2.html", "calles_prueba.json"];

self.addEventListener("install", (evento) => {
  // "reload": pide los archivos al servidor, no la copia vieja del navegador
  const pedidos = ARCHIVOS.map((a) => new Request(a, { cache: "reload" }));
  evento.waitUntil(caches.open(VERSION).then((c) => c.addAll(pedidos)).then(() => self.skipWaiting()));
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
  evento.respondWith(responder(evento));
});

// Primero la versión nueva del servidor; si no hay señal o tarda, la copia guardada.
async function responder(evento) {
  const guardado = await caches.match(evento.request, { ignoreSearch: true });
  const red = fetch(evento.request.url, { cache: "no-cache" }).then(async (respuesta) => {
    if (respuesta.ok) await (await caches.open(VERSION)).put(evento.request, respuesta.clone());
    return respuesta;
  });
  if (!guardado) return red;
  evento.waitUntil(red.catch(() => {}));
  const espera = new Promise((ok) => setTimeout(() => ok(guardado), ESPERA_RED_MS));
  return Promise.race([red.then((r) => (r.ok ? r : guardado)).catch(() => guardado), espera]);
}
