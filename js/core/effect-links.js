// Ссылки на эффекты внутри описаний предметов, карт и деталей.
// Работаем с обычным текстом: сначала находим названия эффектов и их синонимы,
// затем экранируем остальные куски, чтобы не ломать разметку.
// Здесь же — индекс упоминаний: какие эффекты встречаются в каждом предмете и карте.
import { esc } from './util.js';
import { hashRoute } from './links.js';

const cache = new WeakMap();
const mentionCache = new WeakMap();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMPTY = Object.freeze({ itemEffects: new Map(), cardEffects: new Map(), byEffect: new Map() });

// Ключ эффекта в адресах и фильтрах: effect-0x0001, как у пермалинка справочника.
export const effectKey = (effect) => `effect-${effect.id}`;

function indexEffects(d) {
  if (!d || !Array.isArray(d.effects) || !d.effects.length) return null;
  const cached = cache.get(d);
  if (cached) return cached;
  const map = new Map();
  for (const effect of d.effects) {
    for (const raw of [effect.name, ...(effect.aliases || [])]) {
      const label = String(raw || '').trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (!map.has(key)) map.set(key, effect);
    }
  }
  const labels = [...map.keys()].sort((a, b) => b.length - a.length);
  const re = labels.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${labels.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    : null;
  const index = { map, re };
  cache.set(d, index);
  return index;
}

// Все совпадения по порядку (повторы тоже нужны для ссылок в тексте).
function effectMatches(text, index) {
  const value = text == null ? '' : String(text);
  const out = [];
  if (!index?.re) return out;
  for (const match of value.matchAll(index.re)) {
    const effect = index.map.get(match[0].toLowerCase());
    if (effect) out.push({ effect, text: match[0], at: match.index });
  }
  return out;
}

// Уникальные эффекты текста в порядке первого упоминания.
function uniqueEffects(text, index) {
  const seen = new Set();
  const out = [];
  for (const hit of effectMatches(text, index)) {
    if (seen.has(hit.effect.id)) continue;
    seen.add(hit.effect.id);
    out.push(hit.effect);
  }
  return out;
}

// У карт эффекты перечислены явно (иногда со значениями: «Слепота 1 АКТ»),
// плюс название может встретиться в механике.
function cardEffectList(cd, index) {
  const seen = new Set();
  const out = [];
  const add = (text) => {
    for (const effect of uniqueEffects(text, index)) {
      if (seen.has(effect.id)) continue;
      seen.add(effect.id);
      out.push(effect);
    }
  };
  for (const label of cd.effects || []) add(label);
  add(cd.mechanics);
  return out;
}

export function effectLinks(text, d) {
  const value = text == null ? '' : String(text);
  const index = indexEffects(d);
  if (!index?.re) return esc(value);
  let out = '';
  let last = 0;
  for (const hit of effectMatches(value, index)) {
    out += esc(value.slice(last, hit.at));
    const route = hashRoute('rules', effectKey(hit.effect));
    out += `<a class="effect-link" href="${esc(route)}" title="Эффект: ${esc(hit.effect.name)}">${esc(hit.text)}</a>`;
    last = hit.at + hit.text.length;
  }
  out += esc(value.slice(last));
  return out;
}

// Индекс упоминаний: прямые (запись → эффекты) и обратные (эффект → записи).
// Считается один раз на объект базы; без таблицы effects остаётся пустым.
export function effectMentions(d) {
  if (!d || typeof d !== 'object') return EMPTY;
  const cached = mentionCache.get(d);
  if (cached) return cached;
  const index = indexEffects(d);
  const byEffect = new Map();
  for (const effect of d.effects || []) byEffect.set(effect.id, { effect, items: [], cards: [] });
  const itemEffects = new Map();
  const cardEffects = new Map();
  const collect = (rows, kind, map) => {
    for (const row of rows || []) {
      const list = kind === 'items' ? uniqueEffects(row.description, index) : cardEffectList(row, index);
      if (!list.length) continue;
      map.set(row.id, list);
      for (const effect of list) {
        byEffect.get(effect.id)?.[kind].push({ id: row.id, name: row.name, rarity: row.rarity });
      }
    }
  };
  collect(d.items, 'items', itemEffects);
  collect(d.cards, 'cards', cardEffects);
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'ru');
  for (const record of byEffect.values()) {
    record.items.sort(byName);
    record.cards.sort(byName);
  }
  const result = { itemEffects, cardEffects, byEffect };
  mentionCache.set(d, result);
  return result;
}

// Короткие чипы эффектов для свёрнутой строки: 1–2 названия плюс «+N».
export function effectChips(effects, max = 2) {
  const list = Array.isArray(effects) ? effects : [];
  if (!list.length) return '';
  const shown = list.slice(0, Math.max(0, max));
  const rest = list.length - shown.length;
  return `<span class="row-eff">${shown.map((effect) => `<a class="chip effect-chip" href="${esc(hashRoute('rules', effectKey(effect)))}" title="Эффект: ${esc(effect.name)}">${esc(effect.name)}</a>`).join('')}${rest > 0 ? `<span class="chip eff-more" title="Ещё эффектов: ${rest}">+${rest}</span>` : ''}</span>`;
}
