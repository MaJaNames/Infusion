// Режим интерфейса до первой отрисовки: узкий экран или сенсорное устройство (в т.ч. телефон в ландшафте).
(() => {
  const root = document.documentElement, coarse = matchMedia('(pointer: coarse)');
  const update = () => {
    const touch = (navigator.maxTouchPoints || 0) > 0 || coarse.matches;
    root.dataset.ui = innerWidth <= 700 || (touch && innerWidth <= 1024) ? 'mobile' : 'desktop';
  };
  update();
  addEventListener('resize', update, { passive: true });
  addEventListener('orientationchange', update);
  coarse.addEventListener?.('change', update);

  // Липкая шапка меняет высоту (перенос пунктов меню, safe-area на телефоне),
  // поэтому липкую навигацию персонажа привязываем к её реальной высоте.
  const trackHeader = () => {
    const header = document.querySelector('header');
    if (!header) return;
    const apply = () => root.style.setProperty('--header-h', `${header.getBoundingClientRect().height}px`);
    apply();
    if (typeof ResizeObserver === 'function') new ResizeObserver(apply).observe(header);
    else addEventListener('resize', apply, { passive: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', trackHeader, { once: true });
  else trackHeader();
})();
