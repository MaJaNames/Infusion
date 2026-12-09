// Свежий интерфейс после деплоя: сначала сеть, кэш — только запасной вариант.
// При установке дополнительно скачиваем весь «шелл»: четыре страницы, стили,
// скрипты и снимок базы. После одного онлайн-захода сайт работает без сети.
// Кэш считается просроченным, если не было ни одного успешного онлайн-захода
// дольше недели: тогда он удаляется и при следующей сети скачивается заново.
const CACHE = 'infusion-shell-v3';
const MANIFEST = './offline-manifest.json';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STAMP = new URL('__lastOnline', self.registration.scope);
const FALLBACK = [
  './', './index.html', './404.html', './css/app.css', './js/main.js', './data/data.json',
  './manifest.webmanifest', './assets/icons/icon-192.png', './assets/icons/icon-512.png', './assets/icons/icon-maskable-512.png',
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

// Отметка времени последнего успешного обращения к сети живёт в том же кэше.
async function markOnline(cache) {
  await cache.put(STAMP, new Response(String(Date.now())));
}

async function lastOnline(cache) {
  const marker = await cache.match(STAMP);
  if (!marker) return 0;
  const value = Number(await marker.text());
  return Number.isFinite(value) ? value : 0;
}

let warmPromise = null;
let lastWarm = 0;
function warmShell() {
  // Не чаще раза в минуту: офлайн-заходы не должны каждую секунду долбить сеть.
  if (Date.now() - lastWarm < 60_000) return Promise.resolve();
  lastWarm = Date.now();
  if (!warmPromise) warmPromise = precacheShell().finally(() => { warmPromise = null; });
  return warmPromise;
}

async function invalidateIfExpired() {
  const cache = await caches.open(CACHE);
  const last = await lastOnline(cache);
  const expired = !!last && Date.now() - last > TTL_MS;
  if (expired) await caches.delete(CACHE);
  // После простоя (или если кэш уже пуст) сразу докачиваем весь шелл, если есть сеть.
  if (expired || !last) await warmShell();
  return expired;
}

// Точное совпадение важнее: подсайт должен открываться сам, а не главной страницей.
async function matchShell(request) {
  const target = request && request.url ? request.url : String(request);
  const cached = await caches.match(target);
  if (cached) return cached;
  const url = new URL(target, self.registration.scope);
  if (url.pathname.endsWith('/')) return caches.match(new URL('index.html', url));
  return null;
}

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
  let cached = 0;
  // По 8 файлов за раз: не заваливаем сеть и не переполняем память.
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map(async (url) => {
      try {
        const target = new URL(url, self.registration.scope);
        const response = await fetch(new Request(target, { cache: 'no-store' }));
        if (response.ok && response.type === 'basic') {
          await cache.put(target, response.clone());
          cached++;
        }
      } catch { /* один файл не должен срывать установку */ }
    }));
  }
  // Отметку ставим только если что-то реально скачалось: офлайн не должен выглядеть онлайном.
  if (cached) await markOnline(cache);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    await invalidateIfExpired();
    try {
      // no-store обходит 10-минутный кэш GitHub Pages и кэш браузера.
      const response = await fetch(request, { cache: 'no-store' });
      if (response.ok && response.type === 'basic' && !request.headers.has('range')) {
        try {
          const cache = await caches.open(CACHE);
          await cache.put(request, response.clone());
          await markOnline(cache);
        } catch { /* кэш может быть недоступен или переполнен */ }
      }
      return response;
    } catch (error) {
      const cached = await matchShell(request);
      if (cached) return cached;
      // Неизвестная страница офлайн: показываем главную, а не браузерную ошибку.
      if (request.mode === 'navigate') {
        const shell = await matchShell(new URL('./index.html', self.registration.scope));
        if (shell) return shell;
      }
      throw error;
    }
  })());
});
