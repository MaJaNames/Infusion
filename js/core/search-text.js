// Единый поисковый текст записей: название, описание и ВСЕ параметры.
// Используется базой, палитрой, подбором персонажа, посредником и мастерскими,
// чтобы поиск «КШ 10» или «дальность 8» находил карты и детали, а не только описание.
import { KIND_LABEL, STAT_LABEL } from '../modules/autoshop/parts.js';

const joinList = (v) => (Array.isArray(v) ? v.join(' ') : (v ?? ''));

// Плоское представление props: и ключи, и значения должны находиться поиском.
function flatten(value, out) {
  if (value == null || value === '') return;
  if (Array.isArray(value)) { for (const v of value) flatten(v, out); return; }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { out.push(k); flatten(v, out); }
    return;
  }
  out.push(String(value));
}

export function propsText(props) {
  const out = [];
  flatten(props, out);
  return out.join(' ');
}

export function itemSearchText(it) {
  if (!it) return '';
  return [
    it.name, it.tag, it.rarity, it.category, it.organization,
    it.iconic ? 'культовый' : '',
    it.cost != null ? `цена ${it.cost}` : '',
    it.sell_price != null ? `продажа ${it.sell_price}` : '',
    it.id, propsText(it.props),
    it.description,
  ].filter((x) => x !== '' && x != null).join(' ');
}

export function cardSearchText(cd) {
  if (!cd) return '';
  const distance = cd.distance ? `дальность ${cd.distance} дистанция ${cd.distance}` : '';
  return [
    cd.name, cd.tag, cd.rarity, cd.school, cd.essence, joinList(cd.classes),
    cd.id, propsText(cd.props),
    cd.params ? `параметры ${cd.params}` : '',
    cd.damage_type ? `тип урона ${cd.damage_type}` : '',
    distance,
    cd.activation?.length ? `срабатывание ${joinList(cd.activation)}` : '',
    cd.effects?.length ? `эффекты ${joinList(cd.effects)}` : '',
    cd.test ? `испытание ${cd.test}` : '',
    cd.amplify?.length ? `усиление ${joinList(cd.amplify)}` : '',
    cd.creation ? `сотворение ${cd.creation}` : '',
    cd.consumable ? 'расходуемая' : '',
    cd.kronos ? `кронос ${cd.kronos}` : '',
    cd.price_tali ? `тали ${cd.price_tali}` : '',
    cd.iconic ? 'культовый' : '',
    cd.mechanics,
  ].filter(Boolean).join(' ');
}

export function partSearchText(p) {
  if (!p) return '';
  const s = p.stats || {};
  const stats = Object.entries(STAT_LABEL)
    .filter(([k]) => s[k] && !(k === 'kc' && s[k] === 1))
    .map(([k, name]) => `${name} ${s[k]}`);
  const drone = p.drone ? [
    'дрон',
    p.drone.hp ? `ОЗ ${p.drone.hp}` : '',
    p.drone.defP ? `ДЕФ(П) ${p.drone.defP}` : '',
    p.drone.op ? `ОП ${p.drone.op}` : '',
  ] : [];
  return [
    itemSearchText(p.item),
    KIND_LABEL[s.kind], s.kind, s.unique,
    s.speedFloor ? `speedFloor ${s.speedFloor}` : '',
    s.wheelReq,
    s.range && s.range !== '0' ? `дистанция ${s.range}` : '',
    ...stats, ...drone,
  ].filter(Boolean).join(' ');
}

export function ruleSearchText(r) {
  if (!r) return '';
  return [r.name, r.sortName, r.aliases?.length ? joinList(r.aliases) : '', r.description, r.detail, r.group, r.sub, r.type, r.rarity, r.dbId]
    .filter(Boolean).join(' ');
}
