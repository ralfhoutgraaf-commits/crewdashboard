/*
 * Service worker van de webapp. Sjabloon: tools/build-web.js vult bij elke build de
 * cachenaam (met contenthash) en de lijst met bestanden in en schrijft dist/sw.js.
 *
 * - Bij installeren gaat alles in de cache: daarna werkt de app volledig offline.
 * - Cache eerst voor alle app-bestanden.
 * - Een nieuwe versie wacht. Pas als de gebruiker op "Vernieuwen" tikt (shim.js stuurt
 *   dan NU_ACTIVEREN) neemt hij het over. Nooit vanzelf: midden in een race herladen is rampzalig.
 */
'use strict';

const CACHE = "crewdashboard-27bb6f7cb6ad";
const BESTANDEN = [
  "app.js",
  "d3.min.js",
  "dashboard.html",
  "data/bakken.json",
  "data/producten.json",
  "data/schema.json",
  "icons/apple-touch-icon-180.png",
  "icons/favicon-32.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "index.html",
  "manifest.webmanifest",
  "shim.js",
  "vendor/barcode-detector.js",
  "vendor/zxing_reader.wasm"
];
const PREFIX = 'crewdashboard-';

self.addEventListener('install', (e) => {
  /* cache: 'reload' haalt alles vers op, langs de HTTP-cache van de browser heen. */
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BESTANDEN.map((f) => new Request(f, {cache: 'reload'})))));
  /* Geen skipWaiting hier: de nieuwe versie wacht op de gebruiker. */
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((namen) => Promise.all(namen.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'NU_ACTIVEREN') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(antwoord(req));
});

async function antwoord(req) {
  const cache = await caches.open(CACHE);
  const navigatie = req.mode === 'navigate';
  /* ignoreVary: sommige hosts sturen Vary-headers mee; die mogen een treffer niet blokkeren. */
  const raak = await cache.match(req, {ignoreSearch: navigatie, ignoreVary: true});
  if (raak) return raak;
  /* De map van de app zelf (./, ook ./?bron=...) opent de shell index.html. */
  if (navigatie && new URL(req.url).pathname === new URL(self.registration.scope).pathname) {
    const shell = await cache.match('index.html', {ignoreVary: true});
    if (shell) return shell;
  }
  return fetch(req);
}
