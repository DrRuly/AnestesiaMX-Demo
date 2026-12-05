'use strict';

// Service worker del demo publicado en la web (v2.74). Lo escribe
// tools/build-anestesia.js con --web, junto al demo, con su lista de archivos.
// Sirve para instalar el demo en el teléfono o en la computadora y para
// abrirlo sin conexión.
// - Primero pide a la red, para que al publicar una versión nueva llegue al
//   recargar; sin conexión, usa la copia guardada.
// - La música no se baja al instalar: se guarda la primera vez que suena,
//   como en la aplicación completa (service-worker.js).

const CACHE = "haecs-demo:2.81:1796437672820";
const CORE = ["HAECS.html","index.html","manifest.webmanifest","iconos/icon-192.png","iconos/icon-512.png"];
const scope = self.registration.scope;
const url = (file) => new URL(file, scope).href;
const savingMusic = new Set();

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(CORE.map((file) => new Request(url(file), { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('haecs-demo:') && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

// Una pista guardada se entrega por partes, como la pide el reproductor
async function fromSaved(saved, request) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') || '');
  if (!range) return saved;
  const audio = await saved.blob();
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), audio.size - 1) : audio.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${audio.size}` } });
  return new Response(audio.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${audio.size}`,
  } });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const target = new URL(request.url);
    if (/\/musica\/[^/]+\.mp3$/.test(target.pathname)) {
      const saved = await cache.match(target.href);
      if (saved) return fromSaved(saved, request);
      const network = await fetch(request);
      // El reproductor del iPhone pide la pista por pedazos y no toca una
      // respuesta entera (200) a una petición de rango: se guarda y se
      // entrega el pedazo
      if (request.headers.has('Range') && network.status === 200) {
        await cache.put(target.href, network.clone());
        return fromSaved(network, request);
      }
      if (!savingMusic.has(target.href)) {
        savingMusic.add(target.href);
        event.waitUntil(fetch(target.href, { cache: 'no-cache' })
          .then((full) => (full.ok && full.status === 200 ? cache.put(target.href, full) : null))
          .catch(() => null)
          .finally(() => savingMusic.delete(target.href)));
      }
      return network;
    }
    target.search = '';
    const key = target.href === scope ? url('index.html') : target.href;
    try {
      const response = await fetch(target.href, { cache: 'no-cache' });
      if (response.ok && !response.redirected) {
        await cache.put(key, response.clone());
        return response;
      }
      const kept = await cache.match(key);
      return kept || response;
    } catch (error) {
      const kept = await cache.match(key);
      if (kept) return kept;
      throw error;
    }
  })());
});
