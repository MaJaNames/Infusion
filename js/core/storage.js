import { blankRO, blankROStatus } from '../character/rules.js';
import { padIds } from './ids.js';

const KEY = 'infusion.char'; // прежний одиночный ключ: читаем старые карточки, пишем активную
const CHARS_KEY = 'infusion.chars'; // все персонажи: {v, active, list:[{id, char}]}
const DEFAULT_CHAR_ID = 'default';
// v:1 — карточки до перехода на четырёхзначные ID и явных миграций; v:2 — текущая схема.
export const CHAR_VERSION = 2;
export const CHARS_VERSION = 1;
const versionOk = (v) => v === 1 || v === CHAR_VERSION;

export const blankChar = () => ({
  v: CHAR_VERSION, name: '', player: '', race: '0x0002', rank: 1, class: 'Соло', trait: null, essence: null, specialization: null,
  stats: { strength: 5, dexterity: 5, intelligence: 5, will: 5, charisma: 5, perception: 5, technique: 5, luck: 5, constitution: 5 },
  skills: [], abilities: [], pockets: [], equipment: [], implants: [], repository: [], beasts: [], beastPath: null, storage: null, notes: '', clinicImplants: [],
  transport: null, ro: blankRO(), roStatus: blankROStatus(), robots: [],
  statsWeapon: null, statsToggles: { sources: {}, effects: {} },
  overrides: { freePoints: null, hpMax: null, kronosMax: null, shards: {} },
});
// Старые карточки могли не иметь новых полей — дополняем их при загрузке.
// Ссылки на базу приводим к каноническому ID: карточки, коды сборки и выгрузки
// могли быть сделаны до перехода на четырёхзначные номера.
export const normChar = (raw) => {
  const c = padIds(raw);
  const b = blankChar();
  return {
    ...b, ...c, v: CHAR_VERSION,
    stats: { ...b.stats, ...(c?.stats || {}) },
    ro: { ...b.ro, ...(c?.ro || {}) },
    roStatus: { ...b.roStatus, ...(c?.roStatus || {}) },
    robots: Array.isArray(c?.robots) ? c.robots : b.robots,
    statsToggles: {
      sources: { ...(c?.statsToggles?.sources || {}) },
      effects: { ...(c?.statsToggles?.effects || {}) },
    },
    overrides: { ...b.overrides, ...(c?.overrides || {}), shards: { ...b.overrides.shards, ...(c?.overrides?.shards || {}) } },
  };
};
// Идентификатор вкладки персонажа. crypto.randomUUID доступен только в
// защищённом контексте, поэтому оставляем запасной вариант.
const newCharId = () => {
  try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID(); } catch { /* нет crypto */ }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
};

const blankChars = () => ({ v: CHARS_VERSION, active: DEFAULT_CHAR_ID, list: [{ id: DEFAULT_CHAR_ID, char: blankChar() }] });

// Сырое хранилище без нормализации: при каждом сохранении не нужно гонять
// padIds по всем персонажам, достаточно активного.
function readChars() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHARS_KEY));
    if (raw && Array.isArray(raw.list)) {
      const seen = new Set();
      const list = [];
      raw.list.forEach((e, i) => {
        const id = typeof e?.id === 'string' && e.id ? e.id : `char-${i}`;
        if (seen.has(id)) return;
        seen.add(id);
        list.push({ id, char: e?.char && typeof e.char === 'object' ? e.char : blankChar() });
      });
      if (list.length) {
        const active = list.some((e) => e.id === raw.active) ? raw.active : list[0].id;
        return { v: CHARS_VERSION, active, list };
      }
    }
  } catch { /* нет хранилища или битый JSON */ }
  // Миграция: раньше карточка лежала одной записью в infusion.char.
  let char = blankChar();
  try {
    const old = JSON.parse(localStorage.getItem(KEY));
    if (old && typeof old === 'object') char = old;
  } catch { /* старой карточки нет */ }
  return { v: CHARS_VERSION, active: DEFAULT_CHAR_ID, list: [{ id: DEFAULT_CHAR_ID, char }] };
}

// Приводит произвольный набор (например, из резервной копии) к хранилищу.
export function normalizeChars(raw) {
  const src = raw && Array.isArray(raw.list) ? raw.list : [];
  const seen = new Set();
  const list = [];
  for (const e of src) {
    const char = e?.char && typeof e.char === 'object'
      ? e.char
      : (e && typeof e === 'object' && !('char' in e) ? e : null);
    if (!char) continue;
    let id = typeof e?.id === 'string' && e.id ? e.id : newCharId();
    if (seen.has(id)) id = newCharId();
    seen.add(id);
    list.push({ id, char: normChar(char) });
  }
  if (!list.length) return blankChars();
  const active = list.some((e) => e.id === raw?.active) ? raw.active : list[0].id;
  return { v: CHARS_VERSION, active, list };
}

// Пишет набор в localStorage и зеркалит активного в старый ключ: так данные
// прочитает и закешированная старая версия приложения.
export function saveChars(store) {
  try {
    const list = Array.isArray(store?.list) && store.list.length ? store.list : blankChars().list;
    const active = list.some((e) => e.id === store?.active) ? store.active : list[0].id;
    const out = { v: CHARS_VERSION, active, list: list.map((e) => ({ id: e.id, char: e.char })) };
    localStorage.setItem(CHARS_KEY, JSON.stringify(out));
    const cur = out.list.find((e) => e.id === active);
    if (cur) localStorage.setItem(KEY, JSON.stringify(cur.char));
    return out;
  } catch { return null; }
}

export const loadChars = () => normalizeChars(readChars());

export const loadChar = () => {
  const st = readChars();
  const entry = st.list.find((e) => e.id === st.active) || st.list[0];
  return normChar(entry?.char);
};

export const saveChar = (c) => {
  try {
    const st = readChars();
    let entry = st.list.find((e) => e.id === st.active);
    if (!entry) { entry = { id: st.active, char: c }; st.list.push(entry); }
    entry.char = c;
    saveChars(st);
  } catch { /* память браузера недоступна */ }
};

// Список для вкладок: имя берём из карточки, активную помечаем.
export function charEntries() {
  const st = readChars();
  return st.list.map((e) => ({ id: e.id, name: String(e.char?.name || '').trim(), active: e.id === st.active }));
}

export const activeCharId = () => readChars().active;

export function selectChar(id) {
  const st = readChars();
  const entry = st.list.find((e) => e.id === id);
  if (!entry) return null;
  st.active = id;
  entry.char = normChar(entry.char);
  saveChars(st);
  return entry.char;
}

export function addChar(raw) {
  const st = readChars();
  const char = normChar(raw);
  const id = newCharId();
  st.list.push({ id, char });
  st.active = id;
  saveChars(st);
  return char;
}

export function removeChar(id) {
  const st = readChars();
  const wasActive = st.active === id;
  st.list = st.list.filter((e) => e.id !== id);
  if (!st.list.length) st.list.push({ id: DEFAULT_CHAR_ID, char: blankChar() });
  if (wasActive || !st.list.some((e) => e.id === st.active)) st.active = st.list[0].id;
  const entry = st.list.find((e) => e.id === st.active) || st.list[0];
  entry.char = normChar(entry.char);
  saveChars(st);
  return { char: entry.char, wasActive, activeId: st.active };
}

// Новый порядок вкладок: известные ID идут в переданном порядке, остальные —
// следом. Активная карточка при перестановке не меняется.
export function reorderChars(ids) {
  const st = readChars();
  const byId = new Map(st.list.map((e) => [e.id, e]));
  const list = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const entry = byId.get(id);
    if (entry) { list.push(entry); byId.delete(id); }
  }
  for (const entry of st.list) if (byId.has(entry.id)) list.push(entry);
  if (!list.length) return null;
  st.list = list;
  saveChars(st);
  return st;
}

export function downloadJson(payload, filename) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function exportChar(c) {
  downloadJson(c, `${c.name || 'character'}.json`);
}
export async function importChar(file) {
  const c = JSON.parse(await file.text());
  if (!versionOk(c?.v) || !c.stats) throw new Error('Это не карточка персонажа Инфузии');
  return normChar(c);
}

// Код сборки — base64url от JSON карточки. Удобно пересылать строкой в чате.
export const CHAR_CODE_PREFIX = 'INF1.';
export function charToCode(c) {
  const bytes = new TextEncoder().encode(JSON.stringify(c));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return CHAR_CODE_PREFIX + base64;
}
export function codeToChar(code) {
  let raw = String(code ?? '').trim().replace(/\s+/g, '');
  if (!raw) throw new Error('Вставьте код сборки');
  if (raw.startsWith(CHAR_CODE_PREFIX)) raw = raw.slice(CHAR_CODE_PREFIX.length);
  raw = raw.replace(/-/g, '+').replace(/_/g, '/');
  while (raw.length % 4) raw += '=';
  let json;
  try {
    const binary = atob(raw);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    json = new TextDecoder().decode(bytes);
  } catch {
    throw new Error('Код сборки повреждён');
  }
  let c;
  try { c = JSON.parse(json); } catch { throw new Error('Код сборки повреждён'); }
  if (!versionOk(c?.v) || !c.stats) throw new Error('Это не код персонажа Инфузии');
  return normChar(c);
}
