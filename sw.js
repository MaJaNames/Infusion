// Свежий интерфейс после деплоя: сначала сеть, кэш — только запасной вариант.
// При установке дополнительно скачиваем весь «шелл»: четыре страницы, стили,
// скрипты и снимок базы. После одного онлайн-захода сайт работает без сети.
const CACHE = 'infusion-shell-v2';
const MANIFEST = './offline-manifest.json';
const FALLBACK = [
  './', './index.html', './404.html', './css/app.css', './js/main.js', './data/data.json',
  './MobMaker/', './MobMaker/index.html',
  './SQLGenerator/', './SQLGenerator/index.html',
  './RelationshipView/', './RelationshipView/index.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await precacheShell();
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function precacheShell() {
  let list = FALLBACK;
  try {
    const response = await fetch(MANIFEST, { cache: 'no-store' });
    if (response.ok) {
      const generated = await response.json();
      if (Array.isArray(generated) && generated.length) list = generated;
    }
  } catch { /* локальная разработка без манифеста */ }

  const cache = await caches.open(CACHE);
  // По 8 файлов за раз: не заваливаем сеть и не переполняем память.
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map(async (url) => {
      try {
        const target = new URL(url, self.registration.scope);
        const response = await fetch(new Request(target, { cache: 'no-store' }));
        if (response.ok && response.type === 'basic') await cache.put(target, response.clone());
      } catch { /* один файл не должен срывать установку */ }
    }));
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      // no-store обходит 10-минутный кэш GitHub Pages и кэш браузера.
      const response = await fetch(request, { cache: 'no-store' });
      if (response.ok && response.status === 200 && !response.redirected && response.type === 'basic' && !request.headers.has('range')) {
        try {
          const cache = await caches.open(CACHE);
          await cache.put(request, response.clone());
        } catch { /* кэш может быть недоступен или переполнен */ }
      }
      return response;
    } catch (error) {
      const cached = await caches.match(request);
      if (cached) return cached;
      // Неизвестная страница офлайн: показываем главную, а не браузерную ошибку.
      if (request.mode === 'navigate') {
        const shell = await caches.match(new URL('./index.html', self.registration.scope));
        if (shell) return shell;
      }
      throw error;
    }
  })());
});
