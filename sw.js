/* 오프라인에서도 앱이 열리도록 파일을 기기에 보관한다.
   · 보관해 둔 파일을 먼저 즉시 보여 주고(신호가 약해도 기다리지 않음), 연결돼 있으면 뒤에서 새 버전을 받아 둔다.
     → 앱을 고쳐 올린 뒤에는 한 번 더 열어야 새 버전이 보인다.
   · 점검 데이터와 사진은 여기가 아니라 IndexedDB 에 저장된다. */
const CACHE = 'store-check-v3';
const FILES = ['./', 'index.html', 'style.css', 'data.js', 'core.js', 'charts.js', 'sample.js', 'app.js',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') { const idx = await cache.match('index.html'); if (idx) return idx; }
    return new Response('오프라인입니다', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  })());
});
