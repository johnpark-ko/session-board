// 지휘판 PWA 서비스 워커 — 폰 홈 화면 설치·빠른 열기용. 자료(/api)·시안·문서는 늘 서버에서(저장 안 함).
// VERSION 은 빌드할 때 vite.config.js 가 바꿔 넣는다(바뀌면 옛 저장분을 지움).
const VERSION = '1797096869305';
const CACHE = 'command-' + VERSION;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { credentials: 'include' })))).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('command-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
const LIVE = /\/(api|mockup|doc|proj-icon)\//;
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || LIVE.test(url.pathname)) return;
  if (req.mode === 'navigate') { // 화면: 늘 새로 받고, 끊겼을 때만 저장분
    e.respondWith(fetch(req.url, { cache: 'no-store', credentials: 'include' }).then((r) => { if (r.ok && req.destination === 'document') caches.open(CACHE).then((c) => c.put('./index.html', r.clone())); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  if (url.pathname.includes('/assets/')) { // 이름에 지문이 붙은 파일: 저장분 먼저
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp)); } return r; })));
  }
});
