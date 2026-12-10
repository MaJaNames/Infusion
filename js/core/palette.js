// Единый поиск по сайту (Ctrl/Cmd+K): база, персонаж и утилиты в одной палитре.
// Модуль не трогает DOM при импорте — в тестах доступны чистые paletteEntries/searchPalette.
import { esc, label } from './util.js';
import { fuzzyFilter } from './fuzzy.js';
import { rulesRows } from './rules-rows.js';
import { itemSearchText, cardSearchText, ruleSearchText } from './search-text.js';

const MAX_RESULTS = 40;
const DESC_LIMIT = 640;

const COMMANDS = [
  { title: 'База: предметы', sub: '#db/items', route: '#db/items', command: true },
  { title: 'База: карты', sub: '#db/cards', route: '#db/cards', command: true },
  { title: 'База: детали Кочевника', sub: '#db/parts', route: '#db/parts', command: true },
  { title: 'База: справочник', sub: '#db/rules', route: '#db/rules', command: true },
  { title: 'Персонаж: карточка', sub: '#char', route: '#char', command: true },
  { title: 'Персонаж: хранилище', sub: '#char/pockets', route: '#char/pockets', command: true },
  { title: 'Персонаж: экипировка', sub: '#char/equipment', route: '#char/equipment', command: true },
  { title: 'Персонаж: импланты', sub: '#char/implants', route: '#char/implants', command: true, need: (c, d) => !!d?.raceMap?.get(c?.race)?.implants_allowed },
  { title: 'Персонаж: репозиторий', sub: '#char/repository', route: '#char/repository', command: true, need: (c, d) => d?.raceMap?.get(c?.race)?.name === 'Новуссит' },
  { title: 'Персонаж: способности Зверя', sub: '#char/beasts', route: '#char/beasts', command: true, need: (c, d) => d?.raceMap?.get(c?.race)?.name === 'Хуманиец' && c?.class === 'Зверь' },
  { title: 'Персонаж: маневры', sub: '#char/maneuvers', route: '#char/maneuvers', command: true, need: (c) => c?.class === 'Соло' },
  { title: 'Персонаж: снаряжение', sub: '#char/stats', route: '#char/stats', command: true },
  { title: 'Утилиты: автомастерская', sub: '#util/nomad', route: '#util/nomad', command: true },
  { title: 'Утилиты: мастерская техники', sub: '#util/robots', route: '#util/robots', command: true },
  { title: 'Утилиты: калькулятор', sub: '#util/calc', route: '#util/calc', command: true },
  { title: 'Утилиты: посредник', sub: '#util/broker', route: '#util/broker', command: true },
  { title: 'Настройки', sub: '#settings', route: '#settings', command: true },
];

const entriesCache = new WeakMap();

const clip = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, DESC_LIMIT);

// Записи базы: предметы, карты и строки справочника (навыки, способности, маневры, звери…).
export function paletteEntries(d) {
  if (!d) return [];
  const cached = entriesCache.get(d);
  if (cached) return cached;
  const list = [];
  for (const it of d.items || []) {
    list.push({
      title: label(it),
      sub: [it.rarity, it.category].filter(Boolean).join(' · '),
      kind: 'Предмет',
      route: `#db/items/${encodeURIComponent(String(it.id))}`,
      search: clip(itemSearchText(it)),
    });
  }
  for (const cd of d.cards || []) {
    list.push({
      title: label(cd),
      sub: [cd.rarity, cd.school].filter(Boolean).join(' · '),
      kind: 'Карта',
      route: `#db/cards/${encodeURIComponent(String(cd.id))}`,
      search: clip(cardSearchText(cd)),
    });
  }
  for (const row of rulesRows(d)) {
    list.push({
      title: row.name,
      sub: [row.type, row.sub].filter(Boolean).join(' · '),
      kind: row.type || 'Справочник',
      route: `#db/rules/${encodeURIComponent(String(row.id))}`,
      alias: row.aliases?.length ? row.aliases.join(' ') : '',
      search: clip(ruleSearchText(row)),
    });
  }
  entriesCache.set(d, list);
  return list;
}

// Команды перехода, доступные текущему персонажу: недоступный раздел не предлагаем.
export function paletteCommands(c, d) {
  return COMMANDS.filter((cmd) => !cmd.need || cmd.need(c, d));
}

const textOf = (entry) => [
  { text: entry.title, weight: 1 },
  { text: entry.alias || '', weight: 0.9 },
  { text: entry.sub || '', weight: 0.6 },
  { text: entry.search || '', weight: 0.3 },
];

export function searchPalette(d, query, c) {
  const commands = paletteCommands(c, d);
  const q = String(query || '').trim();
  if (!q) return commands;
  const all = [...commands, ...paletteEntries(d)];
  const { rows, scores } = fuzzyFilter(all, q, textOf);
  rows.sort((a, b) => {
    const byScore = ((scores.get(b) || 0) + (b.command ? 0.04 : 0)) - ((scores.get(a) || 0) + (a.command ? 0.04 : 0));
    return byScore || String(a.title).localeCompare(String(b.title), 'ru');
  });
  return rows.slice(0, MAX_RESULTS);
}

// Ctrl/Cmd+K перехватывают некоторые браузеры (открывают свой поиск), поэтому
// палитра слушает и Ctrl/Cmd+Shift+K: оба сочетания делают одно и то же.
export const paletteHotkey = (e) => {
  if (!(e?.ctrlKey || e?.metaKey)) return false;
  return String(e?.key || '').toLowerCase() === 'k';
};

// ===== DOM-палитра =====
// installPalette вызывается один раз из main.js; в Node модуль остаётся без DOM.
export function installPalette({ getData, getChar, navigate }) {
  let panel = null;
  let backdrop = null;
  let input = null;
  let list = null;
  let previousFocus = null;
  const state = { open: false, q: '', index: 0, rows: [] };

  const setActive = (index, scroll = true) => {
    if (!state.rows.length) { state.index = 0; return; }
    state.index = Math.max(0, Math.min(state.rows.length - 1, index));
    const nodes = list.querySelectorAll('[data-palette-index]');
    nodes.forEach((node, i) => {
      const on = i === state.index;
      node.classList.toggle('on', on);
      node.setAttribute('aria-selected', String(on));
    });
    if (scroll) nodes[state.index]?.scrollIntoView?.({ block: 'nearest' });
  };

  const rowHtml = (entry, i) => `<button type="button" class="palette-row${i === state.index ? ' on' : ''}" data-palette-index="${i}" role="option" aria-selected="${i === state.index}">
    <span class="palette-kind${entry.command ? ' nav' : ''}">${esc(entry.kind || 'Перейти')}</span>
    <span class="palette-text"><b>${esc(entry.title)}</b>${entry.sub ? `<small>${esc(entry.sub)}</small>` : ''}</span>
  </button>`;

  const render = () => {
    if (!panel) return;
    state.rows = searchPalette(getData(), state.q, getChar());
    if (!state.rows.length) {
      list.innerHTML = `<p class="palette-empty">Ничего не найдено. Попробуйте название предмета, карты, навыка или раздела.</p>`;
      return;
    }
    const index = Math.min(state.index, state.rows.length - 1);
    state.index = index;
    list.innerHTML = state.rows.map(rowHtml).join('');
  };

  const choose = (entry) => {
    if (!entry) return;
    close();
    navigate?.(entry.route);
  };

  const keydown = (e) => {
    if (!state.open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(state.index + 1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(state.index - 1); return; }
    if (e.key === 'Enter') { e.preventDefault(); choose(state.rows[state.index]); return; }
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab' && panel) {
      // Фокус не должен уходить в страницу из модальной палитры.
      const nodes = [...panel.querySelectorAll('button, input')].filter((x) => !x.disabled);
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };

  function open() {
    if (state.open || !getData()) return;
    ensure();
    state.open = true;
    state.q = '';
    state.index = 0;
    input.value = '';
    render();
    panel.hidden = false;
    backdrop.hidden = false;
    document.body.classList.add('palette-open');
    previousFocus = document.activeElement;
    input.focus();
    input.select?.();
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    panel.hidden = true;
    backdrop.hidden = true;
    document.body.classList.remove('palette-open');
    const back = previousFocus;
    previousFocus = null;
    if (back && typeof back.focus === 'function') back.focus();
  }

  function ensure() {
    if (panel) return;
    backdrop = document.createElement('div');
    backdrop.className = 'palette-backdrop';
    backdrop.hidden = true;
    backdrop.dataset.paletteClose = '';
    panel = document.createElement('section');
    panel.className = 'palette';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'Поиск по сайту');
    panel.innerHTML = `<div class="palette-head">
        <input class="palette-q" type="search" placeholder="Поиск по базе, параметрам и утилитам…" title="Слова ищутся по названию, описанию и всем параметрам. Операторы: И/AND/&, ИЛИ/OR/|, НЕ/NOT/!, фраза в кавычках, скобки." autocomplete="off" aria-label="Поиск по сайту">
        <button type="button" class="x" data-palette-close title="Закрыть" aria-label="Закрыть">✕</button>
      </div>
      <div class="palette-list" data-palette-list role="listbox" aria-label="Результаты поиска"></div>
      <div class="palette-foot"><span>↑↓ — выбор · Enter — открыть · Esc — закрыть</span><span class="palette-hint" title="Ctrl+K тоже работает, но некоторые браузеры перехватывают его для своего поиска.">Ctrl+Shift+K</span></div>`;
    input = panel.querySelector('.palette-q');
    list = panel.querySelector('[data-palette-list]');
    input.addEventListener('input', () => { state.q = input.value; state.index = 0; render(); });
    panel.addEventListener('keydown', keydown);
    panel.addEventListener('click', (e) => {
      if (e.target.closest('[data-palette-close]')) { close(); return; }
      const row = e.target.closest('[data-palette-index]');
      if (row) choose(state.rows[Number(row.dataset.paletteIndex)] ?? null);
    });
    // mousemove, а не mouseover: панель открывается под курсором, и mouseover
    // сразу перебивал бы первый результат ещё до движения мыши.
    list.addEventListener('mousemove', (e) => {
      const row = e.target.closest('[data-palette-index]');
      if (row && Number(row.dataset.paletteIndex) !== state.index) setActive(Number(row.dataset.paletteIndex), false);
    });
    backdrop.addEventListener('click', close);
    document.body.append(backdrop, panel);
  }

  addEventListener('keydown', (e) => {
    if (paletteHotkey(e)) {
      e.preventDefault();
      if (state.open) close();
      else open();
      return;
    }
    if (e.key === 'Escape' && state.open) {
      e.preventDefault();
      close();
    }
  });

  return {
    open,
    close,
    toggle: () => (state.open ? close() : open()),
    isOpen: () => state.open,
  };
}
