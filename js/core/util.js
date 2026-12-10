import { canonId, legacyId } from './ids.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const num = (n) => Number(n || 0).toLocaleString('ru-RU');
export const RC = { 'Обычный': 'c', 'Необычный': 'u', 'Редкий': 'r', 'Эпический': 'e', 'Легендарный': 'l', 'Культовый': 'k' };
export const RARITIES = Object.keys(RC);
export const label = (it) => `${it.tag ? `[${it.tag}] ` : ''}${it.name}`;
// Короткая метка для выпадающих списков: [Тег] Название [Р] и * у культовых (кроме редкости «Культовый»). Без ID.
export const RARITY_SHORT = Object.freeze({ 'Обычный': 'О', 'Необычный': 'Н', 'Редкий': 'Р', 'Эпический': 'Э', 'Легендарный': 'Л', 'Культовый': 'К' });
export const optLabel = (it) => `${label(it)}${it.rarity ? ` [${RARITY_SHORT[it.rarity] || String(it.rarity).slice(0, 1)}]` : ''}${it.iconic && it.rarity !== 'Культовый' ? '*' : ''}`;
export const uniq = (rows, key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
export const ICONS = Object.freeze({ tali: 'assets/icons/tali.webp', credits: 'assets/icons/croncred.webp' });
// Цена с иконкой валюты: тали — карты, кредиты — предметы и суммы.
export const money = (value, kind = 'credits') => {
  const tali = kind === 'tali', src = tali ? ICONS.tali : ICONS.credits, name = tali ? 'тали' : 'кредиты';
  return `<span class="money"><img src="${src}" alt="${name}" title="${name}" loading="lazy"><span class="money-num">${num(value)}</span></span>`;
};
export const opts = (rows, sel, text = (r) => r.name, val = (r) => r.id) =>
  rows.map((r) => `<option value="${esc(val(r))}"${String(val(r)) === String(sel) ? ' selected' : ''}>${esc(text(r))}</option>`).join('');
// Копирование в буфер обмена с запасным вариантом для старых браузеров.
export async function copyText(text) {
  const value = String(text ?? '');
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return true; } catch { /* нет доступа к буферу */ }
  }
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* копирование недоступно */ }
  area.remove();
  return ok;
}
export const set = (obj, path, value) => { const k = path.split('.'), last = k.pop(); k.reduce((a, x) => a[x], obj)[last] = value; };
export const fieldValue = (el) => (el.type === 'number' || el.dataset.n ? (el.value === '' ? null : Number(el.value)) : el.value === '' && el.tagName === 'SELECT' ? null : el.value);

const map = (rows, key = 'id') => new Map(rows.map((r) => [r[key], r]));
// Справочники приходят из Supabase или снимка: ID приводим к канону один раз здесь.
// Тогда шаблоны, ссылки и сравнения с константами работают с одним видом записи.
const canonRows = (rows = []) => rows.map((r) => (typeof r?.id === 'string' ? { ...r, id: canonId(r.id) } : r));
// В Map кладём и прежний трёхзначный ключ: старые карточки и ссылки продолжат находить запись.
const idMap = (rows) => {
  const m = new Map();
  for (const r of rows) {
    m.set(r.id, r);
    const old = legacyId(r.id);
    if (old) m.set(old, r);
  }
  return m;
};
export function indexData(d) {
  const items = canonRows(d.items), cards = canonRows(d.cards), skills = canonRows(d.skills), abilities = canonRows(d.abilities);
  const beasts = canonRows(d.beasts), traits = canonRows(d.traits), essences = canonRows(d.essences), races = canonRows(d.races);
  const subclasses = canonRows(d.subclasses), maneuvers = canonRows(d.maneuvers), effects = canonRows(d.effects);
  return { ...d, items, cards, skills, abilities, beasts, traits, essences, races, subclasses, maneuvers, effects,
    itemMap: idMap(items), cardMap: idMap(cards), skillMap: idMap(skills), abilityMap: idMap(abilities), traitMap: idMap(traits),
    essenceMap: idMap(essences), raceMap: idMap(races), subclassMap: idMap(subclasses), maneuverMap: idMap(maneuvers), effectMap: idMap(effects),
    rankMap: map(d.ranks, 'level'), statMap: map(d.stats, 'key') };
}
