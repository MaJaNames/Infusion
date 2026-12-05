// Общая навигация между четырьмя страницами сайта. Каждая страница ставит
// <div id="site-nav"></div> в шапке; модуль сам подставляет ссылки и подсвечивает текущую.
// Оформление берёт цвета из переменных конкретного подсайта (см. css/site-nav.css).

const ITEMS = [
  { key: 'main', label: 'Инфузия', path: '' },
  { key: 'mob', label: 'Мобы', path: 'MobMaker/' },
  { key: 'sql', label: 'SQL', path: 'SQLGenerator/' },
  { key: 'rel', label: 'Связи', path: 'RelationshipView/' },
];

export function siteNavBase(pathname = location.pathname) {
  return /\/(MobMaker|SQLGenerator|RelationshipView)\//.test(pathname) ? '../' : './';
}

export function renderSiteNav(root = document.getElementById('site-nav')) {
  if (!root) return;
  const base = siteNavBase();
  const current = ITEMS.find((item) => item.path && location.pathname.includes(`/${item.path}`)) || ITEMS[0];
  root.className = 'site-nav';
  root.innerHTML = ITEMS.map((item) => `<a href="${base}${item.path}"${item.key === current.key ? ' aria-current="page"' : ''}>${item.label}</a>`).join('');
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => renderSiteNav());
  else renderSiteNav();
}
