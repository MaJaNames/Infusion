// node tests/subsites.test.mjs — общая тема и чистые расчёты подсайтов без браузера.
// MobMaker и SQLGenerator — классические скрипты, поэтому грузим их в vm с минимальными
// заглушками DOM: тестируются реальные функции, а не их копии в тесте.
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

let fail = 0;
const check = (name, ok, info = '') => {
  if (!ok) fail++;
  console.log(`${ok ? 'ok ' : 'ОШИБКА'} ${name} ${info}`);
};
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const near = (actual, expected) => Math.abs(Number(actual) - expected) < 1e-9;

function storageStub() {
  const map = new Map();
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
    clear() { map.clear(); },
  };
}

/* ---------- 1. Общая тема ---------- */

const globalListeners = {};
const docListeners = {};
globalThis.localStorage = storageStub();
globalThis.addEventListener = (type, fn) => { (globalListeners[type] ||= []).push(fn); };
let systemDark = true;
const mediaListeners = [];
globalThis.matchMedia = () => ({
  get matches() { return systemDark; },
  addEventListener(type, fn) { if (type === 'change') mediaListeners.push(fn); },
});
globalThis.document = {
  documentElement: { dataset: {}, style: {} },
  readyState: 'complete',
  getElementById() { return null; },
  addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
  removeEventListener(type, fn) {
    if (docListeners[type]) docListeners[type] = docListeners[type].filter((item) => item !== fn);
  },
  dispatchEvent(event) { (docListeners[event.type] || []).forEach((fn) => fn(event)); return true; },
};

const theme = await import('../js/core/theme-sync.js');
const root = document.documentElement;

check('тема: по умолчанию «как в системе»', theme.getTheme() === 'auto' && root.dataset.theme === 'dark');
theme.setTheme('light');
check('тема: явная светлая', root.dataset.theme === 'light' && localStorage.getItem('infusion.theme') === 'light');
theme.setTheme('auto');
check('тема: auto снова следует системе', root.dataset.theme === 'dark');
systemDark = false;
mediaListeners.forEach((fn) => fn());
check('тема: смена системной темы без перезагрузки', root.dataset.theme === 'light');
localStorage.setItem('infusion.theme', 'dark');
(globalListeners.storage || []).forEach((fn) => fn({ key: 'infusion.theme' }));
check('тема: синхронизация между вкладками', root.dataset.theme === 'dark');

const button = {
  innerHTML: '', title: '', attrs: {}, clicks: 0,
  addEventListener(type, fn) { if (type === 'click') this.click = fn; },
  removeEventListener(type) { if (type === 'click') delete this.click; },
  setAttribute(key, value) { this.attrs[key] = value; },
};
theme.bindThemeButton(button, { sun: '<sun>', moon: '<moon>' });
check('тема: кнопка показывает иконку текущей темы', button.innerHTML === '<sun>' && button.title === 'Светлая тема');
button.click();
check('тема: кнопка переключает тему', root.dataset.theme === 'light' && button.innerHTML === '<moon>'
  && button.attrs['aria-label'] === 'Включить тёмную тему');

/* ---------- 2. MobMaker ---------- */

const mobSandbox = {
  console, Math, JSON, Date, Number, String, Array, Object, Boolean, RegExp, Set, Map,
  parseInt, parseFloat, isFinite, isNaN, setTimeout, clearTimeout,
  localStorage: storageStub(),
  document: { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } },
};
mobSandbox.window = mobSandbox;
const mobCtx = vm.createContext(mobSandbox);
vm.runInContext(read('../MobMaker/balance.js'), mobCtx, { filename: 'MobMaker/balance.js' });
const mobScript = read('../MobMaker/script.js').replace(/\ninit\(\);\s*$/, '\n');
vm.runInContext(mobScript, mobCtx, { filename: 'MobMaker/script.js' });
const m = (code) => vm.runInContext(code, mobCtx);

check('MobMaker: баланс и скрипт загрузились', m('BAL === BALANCE && typeof calculateAttackCost === "function"'));
check('MobMaker: пять budgets тиров', m('Object.keys(BUDGETS.tiers).length') === 5);
check('MobMaker: предпочтительной группы эффектов нет дублей',
  m('new Set(EFFECT_GROUPS.flatMap(g => g.items.map(i => i.name))).size === EFFECT_GROUPS.reduce((n, g) => n + g.items.length, 0)'));
check('MobMaker: порог кривой не штрафуется', m('calcCurvedCost(10, 1.5, 10)') === 15);
check('MobMaker: квадратичный штраф только на превышении', m('calcCurvedCost(60, 1.5, 50)') === 94);
check('MobMaker: множители повторяемости', near(m('avhCostFactor(2)'), 1.8) && near(m('odCostFactor(2)'), 1.45));
check('MobMaker: цена дистанции ближней атаки', m('attackDistanceCost({type:"Ближняя",distMin:0,distMax:2})') === 600);
check('MobMaker: цена дистанции дальней атаки', m('attackDistanceCost({type:"Дальняя",distMin:0,distMax:5})') === 650);
check('MobMaker: стоимость новой атаки конечна', m('Number.isFinite(calculateAttackStatCost(createAttack())) && calculateAttackStatCost(createAttack()) > 0'));
check('MobMaker: разбор параметров оружия', m('parseWeaponStats("Параметры: АТК 53; ТЧН 15; АВХ 2; Дальность 12 ОП").atk') === 53
  && m('parseWeaponStats("Параметры: АТК 53; ТЧН 15; АВХ 2; Дальность 12 ОП").tchn') === 15
  && m('parseWeaponStats("Параметры: АТК 53; ТЧН 15; АВХ 2; Дальность 12 ОП").avh') === 2);
check('MobMaker: разбор эффектов оружия',
  m('["Кровотечение","Шок"].every(n => !!parseWeaponEffects("Эффекты: Кровотечение 30 ВЕР 60; Шок 25 ВЕР")[n])'));
check('MobMaker: нормализация снаряжения ограничивает количество', m('normalizeGear({weapons:[{id:"0x1",name:"X",cost:-5,qty:1000}]}).weapons[0].qty') === 99);
check('MobMaker: нечёткий поиск находит опечатку', m('fuzzyTextScore("перчатка", "Перчатки") > 0'));
check('MobMaker: цена резиста не ниже минимума',
  m('getBaseResistCost100({baseCost:50,step:25,defN:25,defAkt:2}) >= IMMUNITY_BALANCE.baseResistMinCost100'));

/* ---------- 3. SQLGenerator ---------- */

const sqlApp = read('../SQLGenerator/app.js');
const sqlCss = read('../SQLGenerator/style.css');
const sqlSandbox = {
  console, Math, JSON, Date, Number, String, Array, Object, Boolean, RegExp, Set, Map,
  parseInt, parseFloat, isFinite, isNaN, setTimeout, clearTimeout,
  URL, URLSearchParams, AbortController, fetch() {},
  localStorage: storageStub(),
  document: {
    addEventListener() {}, getElementById() { return null; }, querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return { style: {}, dataset: {}, setAttribute() {}, remove() {} }; },
    body: { appendChild() {}, removeChild() {} },
  },
};
sqlSandbox.window = sqlSandbox;
const sqlCtx = vm.createContext(sqlSandbox);
vm.runInContext(sqlApp, sqlCtx, { filename: 'SQLGenerator/app.js' });
const sg = sqlSandbox.InfusionSqlTest;
check('SQLGenerator: тестовые точки входа доступны', !!sg);

if (sg) {
  check('SQLGenerator: экранирование кавычек в строке', sg.sqlQuote("O'Brien") === "'O''Brien'");
  check('SQLGenerator: экранирование идентификатора', sg.sqlIdent('a"b') === '"a""b"');
  check('SQLGenerator: стабильный JSON', sg.stableJson({ b: 1, a: [2, { d: 4, c: 3 }] }) === '{"a":[2,{"c":3,"d":4}],"b":1}');
  check('SQLGenerator: канонизация чисел и массивов',
    sg.editorCanonical('5', 'int') === '5' && sg.editorCanonical('', 'int') === ''
    && sg.editorCanonical(['a', 'b'], 'text[]') === '["a","b"]');
  check('SQLGenerator: канонизация jsonb', sg.editorCanonical({ a: 1 }, 'jsonb') === '{"a":1}');
  check('SQLGenerator: SQL-литералы', sg.sqlLiteral(null, 'text') === 'NULL' && sg.sqlLiteral(true, 'bool') === 'true'
    && sg.sqlLiteral([], 'text[]') === 'array[]::text[]' && sg.sqlLiteral("O'Brien", 'text') === "'O''Brien'");
  check('SQLGenerator: jsonb-литерал', sg.sqlLiteral({ a: 1 }, 'jsonb') === '\'{"a":1}\'::jsonb');
  check('SQLGenerator: подпись записи', sg.editorRowIdentity({ name: 'X' }, { pk: 'id' }) === 'X'
    && sg.editorRowIdentity({ id: '0x1' }, { pk: 'id' }) === '0x1');
  check('SQLGenerator: нечёткий поиск по названию',
    sg.fuzzyFilter([{ name: 'Перчатки', id: 1 }, { name: 'Шлем', id: 2 }], 'перчатка', (row) => row.name).rows.length === 1);
  check('SQLGenerator: все таблицы редактора описаны',
    Object.keys(sg.EDIT_TABLES).length === 15
    && ['items', 'cards', 'subclasses', 'maneuvers', 'implant_combos'].every((key) => key in sg.EDIT_TABLES)
    && Object.values(sg.EDIT_TABLES).every((meta) => !!meta.pk && Array.isArray(meta.columns)));

  const discordCard = `[ME] Массовое лечение III  [Л]
Параметры: 2 КД
Тип урона:
Дальность: 0-9
Срабатывание: Концентрация
Эффекты: Без урона
Испытание:
Механикус: Все дружественные цели, в пределах выбранных смежных четырех ОП дистанций, восстанавливают d100 ОЗ/ХП в начале каждого своего хода. Бросок медикуса.
Доступность: Медикус
Усиление: Да
Сущность: Хроно

Сотворение: Базис
Школа: Медикус
Редкость: :orange_circle: Легендарный
Купить: :tali:6480
Продать: :tali:324`;
  const [importedCard] = sg.parseDiscordCards(discordCard);
  check('SQLGenerator: импорт карты из Discord',
    importedCard.tag === 'ME' && importedCard.name === 'Массовое лечение III'
    && importedCard.rarity === 'Легендарный' && importedCard.classes.join() === 'Медикус'
    && importedCard.activation.join() === 'Сосредоточение' && importedCard.effects.join() === 'Без Урона'
    && importedCard.params === '2 КД' && importedCard.distance === '0-9'
    && importedCard.damage_type === null && importedCard.test === null
    && importedCard.essence === 'Хроно' && importedCard.creation === 'Базис'
    && importedCard.school === 'Медикус' && importedCard.price_tali === 6480
    && importedCard.kronos === 0 && importedCard.consumable === false);

  const discordConsumable = `[TR] Амплидин [О]
Параметры: 5 АТК d5 АТК
Тип урона:
Дальность: Любая
Срабатывание: Моментально
Эффекты:
Механикус:
Доступность: Трансгрессор
Усиление: Нет
Расходуется
Сотворение: Модификатор
Школа: Трансгрессия
Редкость: Обычная
Купить: :tali:30
Продать: :tali:2`;
  const [importedConsumable] = sg.parseDiscordCards(discordConsumable);
  check('SQLGenerator: импорт расходуемой карты',
    importedConsumable.name === 'Амплидин' && importedConsumable.rarity === 'Обычный'
    && importedConsumable.activation.join() === 'Мгновенно'
    && importedConsumable.effects.length === 0 && importedConsumable.amplify.length === 0
    && importedConsumable.consumable === true && importedConsumable.price_tali === 30
    && importedConsumable.classes.join() === 'Трансгрессор' && importedConsumable.creation === 'Модификатор');

  const discordIconic = `[ME] Тест [Л]
Дальность: 0
Срабатывание: Мгновенно
Эффекты: Без урона
Доступность: Медикус
Сущность: Хроно
Сотворение: Базис
Школа: Медикус
Редкость: Легендарная К
Купить: :tali:100
Продать: :tali:5`;
  const [importedIconic] = sg.parseDiscordCards(discordIconic);
  check('SQLGenerator: культовая карта по суффиксу К',
    importedIconic.rarity === 'Легендарный' && importedIconic.iconic === true);

  const discordItem = `:Synapsis:[Bs] Кроно-Демпферный Узел [Э]
Эффекты: Пассивный

Уникальный эффект: Очищает кров от радиации и аномальных частиц. Снижает любой получаемый пассивный урон от нахождения в К-зоне на 50%. ИГНОР Увядание.
Редкость: :purple_circle: Эпический К
Купить: :cronocredits:0
Продать: :cronocredits:0`;
  const [importedItem] = sg.parseDiscordItems(discordItem, { categoryByTag: { Bs: 'Имплант' } });
  check('SQLGenerator: импорт предмета из Discord',
    importedItem.tag === 'Bs' && importedItem.name === 'Кроно-Демпферный Узел'
    && importedItem.description === 'Эффекты: Пассивный\n\nУникальный эффект: Очищает кров от радиации и аномальных частиц. Снижает любой получаемый пассивный урон от нахождения в К-зоне на 50%. ИГНОР Увядание.'
    && importedItem.rarity === 'Эпический' && importedItem.iconic === true
    && importedItem.organization === 'Синопсис' && importedItem.cost === 0
    && importedItem.sell_price === null && importedItem.category === 'Имплант');

  const twoCards = sg.parseDiscordCards(`${discordConsumable}\n\n${discordConsumable.replace('Амплидин', 'Амплидин II')}`);
  check('SQLGenerator: несколько карт в одной вставке',
    twoCards.length === 2 && twoCards[1].name === 'Амплидин II');

  check('SQLGenerator: категория обязательна при INSERT предмета',
    sg.EDIT_TABLES.items.required.includes('category'));

  const unknownItem = `:Nope:[Zz] Странная штука [Р]
Описание без цены.
Редкость: Редкий`;
  const [importedUnknown] = sg.parseDiscordItems(unknownItem, { categoryByTag: { Bs: 'Имплант' } });
  check('SQLGenerator: неизвестный тег предмета оставляет категорию пустой',
    importedUnknown.category === '' && importedUnknown.rarity === 'Редкий'
    && importedUnknown.warnings.some((warning) => warning.includes('Категория'))
    && importedUnknown.warnings.some((warning) => warning.includes('Цена'))
    && importedUnknown.warnings.some((warning) => warning.includes('организац')));

  const looseItem = `Странная шапка [Zz]
Эффекты: Пассивный

Уникальный эффект: Что-то полезное.
Редкость: Редкий
Купить: :cronocredits:100
Продать: :cronocredits:5`;
  const itemDraft = sg.draftDiscordImport(looseItem, 'items', { categoryByTag: {} });
  check('SQLGenerator: черновик предмета без распознанной шапки',
    itemDraft.tag === '' && itemDraft.name === '' && itemDraft.category === ''
    && itemDraft.rarity === 'Редкий' && itemDraft.cost === 100
    && itemDraft.description === 'Эффекты: Пассивный\n\nУникальный эффект: Что-то полезное.'
    && itemDraft.warnings.some((warning) => warning.includes('Заголовок не распознан')));

  const looseCard = `Странная шапка [Л]
Параметры: 1 АТК
Дальность: 0
Срабатывание: Мгновенно
Доступность: Медикус
Сотворение: Базис
Школа: Медикус
Редкость: Легендарная
Купить: :tali:100
Продать: :tali:5`;
  const cardDraft = sg.draftDiscordImport(looseCard, 'cards');
  check('SQLGenerator: черновик карты без распознанной шапки',
    cardDraft.tag === '' && cardDraft.name === ''
    && cardDraft.params === '1 АТК' && cardDraft.classes.join() === 'Медикус'
    && cardDraft.rarity === 'Легендарный' && cardDraft.price_tali === 100
    && cardDraft.warnings.some((warning) => warning.includes('Заголовок не распознан')));
}

/* ---------- 4. Подключение темы на страницах ---------- */

check('тема: подсайты используют общий модуль',
  ['../MobMaker/theme.js', '../SQLGenerator/theme.js', '../RelationshipView/index.html', '../RelationshipView/app.js']
    .every((path) => read(path).includes('theme-sync.js')));
check('тема: основной сайт реэкспортирует общий модуль', read('../js/core/theme.js').includes("from './theme-sync.js'"));
check('тема: кнопка есть на всех подсайтах',
  ['../MobMaker/index.html', '../SQLGenerator/index.html', '../RelationshipView/index.html']
    .every((path) => read(path).includes('id="theme-btn"')));
check('тема: светлый вариант оформления описан',
  read('../MobMaker/style.css').includes('[data-theme="light"]')
  && sqlCss.includes('[data-theme="light"]'));
check('тема: RelationshipView не дублирует ключ', !read('../RelationshipView/app.js').includes('THEME_KEY'));

// Разметка остаётся разметкой: стили и скрипты живут в отдельных файлах.
const noInlineCode = (path) => {
  const html = read(path);
  return !/<style[\s>]/i.test(html) && !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html);
};
check('структура: CSS и JS вынесены из HTML',
  ['../index.html', '../MobMaker/index.html', '../SQLGenerator/index.html', '../RelationshipView/index.html']
    .every(noInlineCode));

// Офлайн: SW должен заранее положить в кэш все четыре страницы, базу и ассеты.
const swSource = read('../sw.js');
const pagesSource = read('../index.html');
check('офлайн: service worker кэширует весь шелл',
  swSource.includes("CACHE = 'infusion-shell-v3'") && swSource.includes('precacheShell()')
  && swSource.includes('offline-manifest.json') && swSource.includes("request.mode === 'navigate'"));
check('офлайн: в шелл входят манифест и иконки PWA',
  swSource.includes('manifest.webmanifest') && swSource.includes('icon-maskable-512.png')
  && swSource.includes('icon-192.png') && swSource.includes('icon-512.png'));
check('офлайн: недельный таймаут и точный матчинг подсайтов',
  swSource.includes('TTL_MS = 7 * 24 * 60 * 60 * 1000') && swSource.includes('invalidateIfExpired()')
  && swSource.includes('async function matchShell') && swSource.includes('markOnline(cache)'));
check('офлайн: сборка пишет манифест',
  read('../tools/build-pages.mjs').includes("writeFile(join(OUT, 'offline-manifest.json')"));
check('офлайн: все страницы регистрируют SW',
  ['../MobMaker/index.html', '../SQLGenerator/index.html', '../RelationshipView/index.html']
    .every((path) => read(path).includes('sw-register.js') && read(path).includes('data-sw="../sw.js"'))
  && pagesSource.includes('js/core/sw-register.js'));
check('офлайн: html2canvas лежит локально',
  read('../MobMaker/index.html').includes('vendor/html2canvas.min.js')
  && !read('../MobMaker/index.html').includes('cdnjs.cloudflare.com'));

// Ярлык на телефоне: каждой странице нужен свой манифест, иначе Android ставит
// скриншот страницы вместо иконки. Иконки общие — PNG, собранные из paw.svg.
check('ярлык: манифесты подсайтов описывают старт, экран и иконки',
  ['../MobMaker/manifest.webmanifest', '../SQLGenerator/manifest.webmanifest', '../RelationshipView/manifest.webmanifest']
    .every((path) => {
      const m = JSON.parse(read(path));
      return m.start_url === './' && m.scope === './' && m.display === 'standalone'
        && m.icons.some((x) => x.sizes === '192x192') && m.icons.some((x) => x.sizes === '512x512')
        && m.icons.some((x) => x.purpose === 'maskable');
    }));
check('ярлык: иконки манифестов существуют',
  ['../manifest.webmanifest', '../MobMaker/manifest.webmanifest',
    '../SQLGenerator/manifest.webmanifest', '../RelationshipView/manifest.webmanifest']
    .every((path) => {
      const base = new URL(path, import.meta.url);
      return JSON.parse(read(path)).icons.every((x) => existsSync(new URL(x.src, base)));
    }));
check('ярлык: apple-touch-icon и манифест подключены на всех страницах',
  ['../index.html', '../MobMaker/index.html', '../SQLGenerator/index.html', '../RelationshipView/index.html']
    .every((path) => read(path).includes('apple-touch-icon.png') && read(path).includes('rel="manifest"')));
check('иконки: растровые webp в страницах больше не используются',
  ['../index.html', '../MobMaker/index.html', '../SQLGenerator/index.html', '../RelationshipView/index.html']
    .every((path) => !read(path).includes('.webp')));

// Навигация между страницами: один модуль и общий CSS на всех четырёх.
const navPages = ['../index.html', '../MobMaker/index.html', '../SQLGenerator/index.html', '../RelationshipView/index.html'];
check('навигация: подключена на всех страницах', navPages.every((path) => {
  const html = read(path);
  return html.includes('id="site-nav"') && html.includes('site-nav.css') && html.includes('site-nav.js');
}));
globalThis.location = { pathname: '/Infusion/MobMaker/' };
const siteNav = await import('../js/core/site-nav.js');
const navRoot = { className: '', innerHTML: '' };
siteNav.renderSiteNav(navRoot);
check('навигация: подсайт ссылается на соседние через ../',
  navRoot.className === 'site-nav' && navRoot.innerHTML.includes('href="../"')
  && navRoot.innerHTML.includes('href="../SQLGenerator/"') && navRoot.innerHTML.includes('href="../RelationshipView/"')
  && navRoot.innerHTML.includes('aria-current="page"'));
globalThis.location = { pathname: '/Infusion/' };
siteNav.renderSiteNav(navRoot);
check('навигация: главная ссылается через ./',
  navRoot.innerHTML.includes('href="./MobMaker/"') && !navRoot.innerHTML.includes('href="../"'));
check('навигация: блок стоит в конце шапки и прижат вправо',
  read('../css/site-nav.css').includes('margin-left: auto')
  && read('../index.html').indexOf('id="site-nav"') > read('../index.html').indexOf('id="save-state"'));

// Таймаут кэша проверяем на самом sw.js, а не на его описании.
const swEntries = new Map();
const cacheKey = (request) => new URL(request && request.url ? request.url : String(request), 'https://example.test/Infusion/').href;
const swCache = {
  async match(request) { return swEntries.get(cacheKey(request)); },
  async put(request, response) { swEntries.set(cacheKey(request), response); },
  async keys() { return [...swEntries.keys()]; },
};
const swSandbox = {
  console, URL, Date, Math, JSON, Promise, setTimeout,
  fetch: async () => { throw new Error('offline'); },
  Request: class { constructor(url) { this.url = String(url); } },
  Response: class {
    constructor(body) { this.body = String(body); }
    text() { return Promise.resolve(this.body); }
    clone() { return new this.constructor(this.body); }
  },
  caches: {
    async open() { return swCache; },
    async match(request) { return swCache.match(request); },
    async delete() { swEntries.clear(); return true; },
    async keys() { return ['infusion-shell-v2']; },
  },
  self: {
    addEventListener() {},
    registration: { scope: 'https://example.test/Infusion/' },
    location: { origin: 'https://example.test' },
    skipWaiting() {},
    clients: { claim() {} },
  },
};
const swCtx = vm.createContext(swSandbox);
vm.runInContext(swSource, swCtx, { filename: 'sw.js' });
const sw = (code) => vm.runInContext(code, swCtx);
const swLast = await sw('(async () => lastOnline(await caches.open(CACHE)))()');
check('офлайн: без отметки кэш не инвалидируется', swLast === 0 && await sw('(async () => invalidateIfExpired())()') === false);
await sw('(async () => markOnline(await caches.open(CACHE)))()');
const swNow = await sw('(async () => lastOnline(await caches.open(CACHE)))()');
check('офлайн: каждый онлайн-заход обновляет отметку', swNow > 0 && Date.now() - swNow < 2000);
await sw('(async () => { const c = await caches.open(CACHE); await c.put(STAMP, new Response(String(Date.now() - 8 * 24 * 60 * 60 * 1000))); })()');
check('офлайн: после недели простоя кэш инвалидируется', await sw('(async () => invalidateIfExpired())()') === true);
check('офлайн: просроченный кэш очищен', (await sw('(async () => (await caches.open(CACHE)).keys())()')).length === 0);
await sw(`(async () => {
  const c = await caches.open(CACHE);
  await c.put(new URL('./MobMaker/', self.registration.scope), new Response('mob'));
  await c.put(new URL('./index.html', self.registration.scope), new Response('root'));
})()`);
check('офлайн: подсайт отдаётся сам, а не главной страницей',
  await sw("(async () => { const r = await matchShell(new URL('./MobMaker/', self.registration.scope)); return r && r.text(); })()") === 'mob');

if (fail) {
  console.error(`\nПровалено проверок: ${fail}`);
  process.exitCode = 1;
} else {
  console.log('\nВсе проверки подсайтов пройдены.');
}
