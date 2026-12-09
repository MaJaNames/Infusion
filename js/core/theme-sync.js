// Единая тема для сайта и подсайтов (MobMaker, SQLGenerator, RelationshipView).
// Один ключ localStorage, один атрибут <html data-theme>, синхронизация между вкладками.
// Модуль сам применяет тему при загрузке, поэтому подсайтам достаточно импортировать его.

const KEY = 'infusion.theme';
const EVENT = 'infusion:themechange';
let watching = false;

export function getTheme() {
  try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; }
}

function prefersDark() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

function isDark(theme) {
  return theme === 'dark' || (theme === 'auto' && prefersDark());
}

export function applyTheme(theme = getTheme()) {
  const dark = isDark(theme);
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.colorScheme = dark ? 'dark' : 'light';
  // Цвет адресной строки на мобильных следует за фоном выбранной темы.
  try {
    const meta = document.querySelector('meta[name="theme-color"]');
    const bg = typeof getComputedStyle === 'function' ? getComputedStyle(root).getPropertyValue('--bg').trim() : '';
    if (meta && bg) meta.setAttribute('content', bg);
  } catch { /* без DOM или CSS мета не критична */ }
  document.dispatchEvent(new CustomEvent(EVENT, { detail: { theme, dark } }));
  return dark;
}

export function setTheme(theme) {
  const next = theme === 'dark' || theme === 'light' ? theme : 'auto';
  try { localStorage.setItem(KEY, next); } catch { /* приватный режим */ }
  applyTheme(next);
}

// В режиме «как в системе» тема меняется сразу, без перезагрузки страницы.
export function watchSystemTheme() {
  if (watching || typeof matchMedia !== 'function') return;
  watching = true;
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if (getTheme() === 'auto') applyTheme('auto');
    });
  } catch { /* браузер не поддерживает медиа-запросы */ }
}

// Кнопка переключения темы на подсайте. Иконки — обычный HTML (SVG или символ).
// Возвращает функцию для снятия обработчиков.
export function bindThemeButton(button, icons = {}) {
  if (!button) return () => {};
  const update = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    if (icons.sun && icons.moon) button.innerHTML = dark ? icons.sun : icons.moon;
    else button.textContent = dark ? '☀' : '☾';
    button.title = dark ? 'Светлая тема' : 'Тёмная тема';
    button.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
  };
  const click = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  button.addEventListener('click', click);
  document.addEventListener(EVENT, update);
  update();
  return () => {
    button.removeEventListener('click', click);
    document.removeEventListener(EVENT, update);
  };
}

// Тема, выбранная в другой вкладке, должна примениться и здесь.
if (typeof addEventListener === 'function') {
  addEventListener('storage', (event) => { if (event.key === KEY) applyTheme(); });
}

// В браузере тема применяется сразу; в Node (тесты) DOM отсутствует.
if (typeof document !== 'undefined') {
  applyTheme();
  watchSystemTheme();
}
