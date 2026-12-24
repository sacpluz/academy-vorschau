// Geschützte Vorschau: Auf dem Server liegen nur verschlüsselte Dateien. Dieser Dienst entschlüsselt sie im Browser,
// nachdem auf der Anmeldeseite das richtige Passwort eingegeben wurde. Übernimmt auch public/sw.js (Kurse ohne Netz).
const BASE = new URL('./', self.location.href).pathname;
let index;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => { if (e.data === 'neu') { index = undefined; e.ports[0]?.postMessage('ok'); } });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  const path = decodeURIComponent(url.pathname.slice(BASE.length));
  if (path === 'sw.js' || path === 'tresor.json' || path.startsWith('d/')) return;
  e.respondWith(answer(e.request, path));
});
const key = () => new Promise((ok) => {
  const open = indexedDB.open('vorschau', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('k');
  open.onerror = () => ok(undefined);
  open.onsuccess = () => { const r = open.result.transaction('k').objectStore('k').get(BASE); r.onsuccess = () => { open.result.close(); ok(r.result); }; r.onerror = () => ok(undefined); };
});
const unlock = async (k, buf) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, k, buf.slice(12));
async function load(k) {
  const { index: list } = await (await fetch(`${BASE}tresor.json`, { cache: 'no-cache' })).json();
  index = JSON.parse(new TextDecoder().decode(await unlock(k, Uint8Array.from(atob(list), (c) => c.charCodeAt(0)))));
}
async function answer(req, path) {
  const k = await key();
  if (!k) return fetch(req);
  try {
    // Beim Seitenaufruf den aktuellen Stand holen, damit eine neue Veröffentlichung sofort ankommt.
    if (!index || req.mode === 'navigate') await load(k);
  } catch (error) {
    // Falsches oder geändertes Passwort: Anmeldeseite. Kein Netz: gespeicherter Kurs.
    if (error?.name === 'OperationError') return fetch(req);
    if (!index) return saved(req, error);
  }
  let name = path === '' || path.endsWith('/') ? `${path}index.html` : path;
  if (!index[name] && index[`${name}/index.html`]) return Response.redirect(`${BASE}${name}/${new URL(req.url).search}`);
  const status = index[name] ? 200 : 404;
  if (!index[name]) name = '404.html';
  try {
    const raw = await fetch(`${BASE}d/${index[name].f}`);
    if (!raw.ok) throw new Error(`Status ${raw.status}`);
    return part(req, await unlock(k, new Uint8Array(await raw.arrayBuffer())), index[name].t, status);
  } catch (error) { return saved(req, error); }
}
async function saved(req, error) {
  const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
  if (!hit) throw error;
  return part(req, await hit.arrayBuffer(), hit.headers.get('Content-Type') ?? '', 200);
}
/** Videos und Ton werden in Teilen abgerufen. */
function part(req, body, type, status) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? ''), headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (!range || status !== 200) return new Response(body, { status, headers });
  const from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : body.byteLength - 1, body.byteLength - 1);
  return new Response(body.slice(from, to + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${from}-${to}/${body.byteLength}` } });
}
