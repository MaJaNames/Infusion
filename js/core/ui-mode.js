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
})();
