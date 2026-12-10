// Ссылки на эффекты внутри описаний предметов, карт и деталей.
// Работаем с обычным текстом: сначала находим названия эффектов и их синонимы,
// затем экранируем остальные куски, чтобы не ломать разметку.
import { esc } from './util.js';
import { hashRoute } from './links.js';

const cache = new WeakMap();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

export function effectLinks(text, d) {
  const value = text == null ? '' : String(text);
  const index = indexEffects(d);
  if (!index?.re) return esc(value);
  let out = '';
  let last = 0;
  for (const match of value.matchAll(index.re)) {
    const effect = index.map.get(match[0].toLowerCase());
    if (!effect) continue;
    out += esc(value.slice(last, match.index));
    const route = hashRoute('rules', `effect-${effect.id}`);
    out += `<a class="effect-link" href="${esc(route)}" title="Эффект: ${esc(effect.name)}">${esc(match[0])}</a>`;
    last = match.index + match[0].length;
  }
  out += esc(value.slice(last));
  return out;
}
