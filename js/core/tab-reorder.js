// Перестановка вкладок перетаскиванием.
// Мышью можно тянуть за любую часть вкладки, касанием — только за ручку
// .tab-grip: так горизонтальная прокрутка полосы вкладок на телефоне
// продолжает работать. После броска вызывается onCommit(ids) с новым порядком.
export function enableTabReorder(root, {
  selector = '[data-tab-id]',
  idOf = (el) => el.dataset.tabId,
  handle = '.tab-grip',
  onCommit,
} = {}) {
  if (typeof root?.querySelectorAll !== 'function' || typeof onCommit !== 'function') return;
  const tabs = Array.from(root.querySelectorAll(selector)).filter((el) => idOf(el));
  if (tabs.length < 2) return;
  const parent = tabs[0].parentElement;
  if (!parent) return;
  // Узел после полосы вкладок (например, кнопка «＋»): к нему возвращаем
  // исходный порядок при отмене перетаскивания.
  const tail = tabs[tabs.length - 1].nextSibling;
  let drag = null;

  const onHandle = (el, target) => {
    const grip = target?.closest?.(handle);
    return !!grip && el.contains(grip);
  };

  const finish = (el, cancel = false) => {
    if (!drag || drag.el !== el) return;
    const started = drag.started;
    el.classList.remove('tab-dragging');
    parent.classList.remove('tabs-dragging');
    if (started && cancel) {
      const byId = new Map(tabs.map((tab) => [idOf(tab), tab]));
      for (const id of drag.order) {
        const tab = byId.get(id);
        if (tab) parent.insertBefore(tab, tail && tail.parentNode === parent ? tail : null);
      }
    } else if (started) {
      const ids = Array.from(parent.querySelectorAll(selector)).map(idOf).filter(Boolean);
      // Клик, который браузер шлёт после pointerup, не должен переключать вкладку.
      const swallow = (event) => { event.preventDefault(); event.stopPropagation(); };
      root.addEventListener('click', swallow, true);
      setTimeout(() => root.removeEventListener('click', swallow, true), 0);
      onCommit(ids);
    }
    drag = null;
  };

  for (const el of tabs) {
    el.classList.add('tab-reorderable');
    el.onpointerdown = (event) => {
      if (drag) return;
      if (event.button !== undefined && event.button !== 0) return;
      // На сенсорном экране тянем только за ручку, иначе ломается прокрутка.
      if (event.pointerType !== 'mouse' && !onHandle(el, event.target)) return;
      if (event.target?.closest?.('.x, [data-no-drag]')) return;
      drag = {
        el, pointerId: event.pointerId,
        x: event.clientX, y: event.clientY,
        started: false,
        order: Array.from(parent.querySelectorAll(selector)).map(idOf).filter(Boolean),
      };
    };
    el.onpointermove = (event) => {
      if (!drag || drag.el !== el || drag.pointerId !== event.pointerId) return;
      if (!drag.started) {
        if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 8) return;
        drag.started = true;
        el.classList.add('tab-dragging');
        parent.classList.add('tabs-dragging');
        try { el.setPointerCapture?.(event.pointerId); } catch { /* захват недоступен */ }
      }
      if (event.cancelable) event.preventDefault();
      const under = document.elementFromPoint?.(event.clientX, event.clientY)?.closest?.(selector);
      if (!under || under === el || under.parentElement !== parent) return;
      const rect = under.getBoundingClientRect();
      const after = event.clientX > rect.left + rect.width / 2;
      parent.insertBefore(el, after ? under.nextSibling : under);
    };
    el.onpointerup = () => finish(el);
    el.onpointercancel = () => finish(el, true);
  }
}
