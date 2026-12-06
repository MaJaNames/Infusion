// Перестановка вкладок перетаскиванием.
// Мышью можно тянуть за любую часть вкладки, касанием — только за ручку
// .tab-grip: так горизонтальная прокрутка полосы вкладок на телефоне
// продолжает работать. После броска вызывается onCommit(ids) с новым порядком.
//
// pointermove/pointerup слушаем на document, а не на самой вкладке: при быстром
// движении мышью курсор уходит с вкладки раньше, чем наберётся порог, и события
// до элемента уже не доходят. Захват указателя (setPointerCapture) не используем:
// он переадресует click и ломает обычное переключение вкладок.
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

  const ids = () => Array.from(parent.querySelectorAll(selector)).map(idOf).filter(Boolean);
  const onHandle = (el, target) => {
    const grip = target?.closest?.(handle);
    return !!grip && el.contains(grip);
  };

  // Клик, который браузер шлёт после перетаскивания, не должен переключать
  // вкладку. Слушатель разовый: если клика не будет, он снимется по таймеру.
  const swallowNextClick = () => {
    let timer = 0;
    const off = () => {
      document.removeEventListener('click', swallow, true);
      if (timer) clearTimeout(timer);
    };
    const swallow = (event) => {
      off();
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    };
    timer = setTimeout(off, 400);
    document.addEventListener('click', swallow, true);
  };

  const finish = (cancelled = false) => {
    const d = drag;
    if (!d) return;
    drag = null;
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onCancel, true);
    d.el.classList.remove('tab-dragging');
    parent.classList.remove('tabs-dragging');
    if (!d.started) return;
    if (cancelled) {
      const byId = new Map(tabs.map((tab) => [idOf(tab), tab]));
      for (const id of d.order) {
        const tab = byId.get(id);
        if (tab) parent.insertBefore(tab, tail && tail.parentNode === parent ? tail : null);
      }
      return;
    }
    swallowNextClick();
    onCommit(ids());
  };

  const onMove = (event) => {
    const d = drag;
    if (!d || event.pointerId !== d.pointerId) return;
    if (!d.started) {
      if (Math.abs(event.clientX - d.x) + Math.abs(event.clientY - d.y) < 6) return;
      d.started = true;
      d.el.classList.add('tab-dragging');
      parent.classList.add('tabs-dragging');
    }
    if (event.cancelable) event.preventDefault();
    const under = document.elementFromPoint?.(event.clientX, event.clientY)?.closest?.(selector);
    if (!under || under === d.el || under.parentElement !== parent) return;
    const rect = under.getBoundingClientRect();
    parent.insertBefore(d.el, event.clientX > rect.left + rect.width / 2 ? under.nextSibling : under);
  };
  const onUp = (event) => { if (drag && event.pointerId === drag.pointerId) finish(); };
  const onCancel = (event) => { if (drag && event.pointerId === drag.pointerId) finish(true); };

  for (const el of tabs) {
    el.classList.add('tab-reorderable');
    el.onpointerdown = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      // На сенсорном экране тянем только за ручку, иначе ломается прокрутка.
      if (event.pointerType !== 'mouse' && !onHandle(el, event.target)) return;
      if (event.target?.closest?.('.x, [data-no-drag]')) return;
      // Прошлое перетаскивание могло потеряться (кнопку отпустили за окном).
      if (drag) finish(true);
      drag = {
        el, pointerId: event.pointerId,
        x: event.clientX, y: event.clientY,
        started: false, order: ids(),
      };
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onUp, true);
      document.addEventListener('pointercancel', onCancel, true);
    };
  }
}
