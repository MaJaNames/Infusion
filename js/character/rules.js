import { canonId } from '../core/ids.js';

// Жёсткие константы правил. Это не хранимые данные, поэтому они живут в коде,
// а не в таблице formulas базы Supabase.
export const RULES = Object.freeze({
  pointsBudget: 56,
  hpPerConstitution: 25,
  sellPriceRate: 0.05,
  skillLimitPerRank: 4,
  pocketLimit: 20,
  taliToCredits: 10,
  // Стоимость установки импланта в клинике по редкости. В продажу не входит.
  clinicCost: Object.freeze({
    'Обычный': 300, 'Необычный': 450, 'Редкий': 1500,
    'Эпический': 3000, 'Легендарный': 5000, 'Культовый': 5000,
  }),
});

// Стоимость навыка в щепках и проверка доступности по характеристике.
export const shardCost = (tier, level) => (tier - 4) * level;
export const skillAvailable = (stat, tier) => stat >= tier;

// Ограничения классов по расе. Ключ — ID расы из data.json.
// only — разрешённый список, except — запрещённые классы (остальные доступны).
export const CLASS_RESTRICTIONS = Object.freeze({
  '0x0001': Object.freeze({ only: Object.freeze(['Трансгрессор', 'Авангард', 'Медикус', 'Нейромант', 'Свой']) }), // Новуссит
  '0x0002': Object.freeze({ except: Object.freeze(['Трансгрессор', 'Авангард', 'Медикус', 'Нейромант', 'Зверь']) }), // Поляриец
  '0x0003': Object.freeze({ only: Object.freeze(['Кочевник', 'Зверь', 'Рокер']) }), // Хуманиец
});

// Раса приходит из карточки и из старых выгрузок: сравниваем в каноническом виде.
export function classAllowed(raceId, name) {
  const rule = CLASS_RESTRICTIONS[canonId(raceId)];
  if (!rule) return true;
  return rule.only ? rule.only.includes(name) : !rule.except.includes(name);
}

export const allowedClasses = (raceId, classes) => classes.filter((x) => classAllowed(raceId, x.name));

// РО (репутация организаций) персонажа: отдельное число от -100 до 100 для каждой фракции.
// Особые пороги — ±15, ±35 и ±60: на них меняется ранг от -3 до 3.
export const RO_FACTIONS = Object.freeze(['ГРА', 'Ацуши', 'Икс-Экшен', 'Хиллз', 'Гончие', 'Чёрный Рынок']);
export const RO_VALUES = Object.freeze([-60, -35, -15, 0, 15, 35, 60]);
export const RO_MIN = -100;
export const RO_MAX = 100;
export const RO_STATUS = Object.freeze({ none: '', association: 'association', membership: 'membership' });
export const RO_STATUS_LABEL = Object.freeze({ association: 'Ассоциация', membership: 'Членство' });
export const blankRO = () => Object.fromEntries(RO_FACTIONS.map((f) => [f, 0]));
export const blankROStatus = () => Object.fromEntries(RO_FACTIONS.map((f) => [f, RO_STATUS.none]));

// Ранг организации: -3…3. Границы совпадают с особыми значениями РО.
export const roRank = (value) => {
  const v = Math.max(RO_MIN, Math.min(RO_MAX, Number(value) || 0));
  if (v >= 60) return 3;
  if (v >= 35) return 2;
  if (v >= 15) return 1;
  if (v <= -60) return -3;
  if (v <= -35) return -2;
  if (v <= -15) return -1;
  return 0;
};
export const roRankText = (rank) => (rank > 0 ? `${rank}` : String(rank));

// Ассоциация доступна всем, кроме ГРА; членство — всем, кроме Чёрного Рынка,
// и только при РО 60 и выше. Одновременно можно выбрать только одно.
export const roStatusAllowed = (faction, status, value, userRelations = []) => {
  const bypassFactions = ['Хиллз', 'Гончие'];

  // Block if the user already has any existing association or membership
  if (userRelations.length > 0) {
    return false;
  }

  if (status === RO_STATUS.association) {
    return faction !== 'ГРА';
  }
  
  if (status === RO_STATUS.membership) {
    return faction !== 'Чёрный Рынок' && (Number(value) >= 60 || bypassFactions.includes(faction));
  }
  
  return true;
};
export const normalizeROStatus = (faction, status, value) =>
  (roStatusAllowed(faction, status, value) ? status : RO_STATUS.none);

// Лимит БМЕТов: РО фракции Ацуши, но не меньше одного.
export const bmetLimit = (ro) => {
  const value = Number(ro?.['Ацуши']) || 0;

  if (value >= 60) return 3;
  if (value >= 35) return 2;
  return 1;
};

// Требования РО для покупки предметов у организаций. 0 — покупка без репутации.
// ГРА предметы не продаёт, поэтому требования для неё нет.
// У корпораций есть отдельное качество «Л+»: в базе редкость «Легендарный»,
// но в описании стоит пометка «Качество Л+» — для неё свой порог 60 РО.
export const ITEM_RO_TABLES = Object.freeze({
  // Банды: Хиллз и Гончие.
  gang: Object.freeze({ 'Обычный': 0, 'Необычный': 0, 'Редкий': 15, 'Эпический': 35, 'Легендарный': 60 }),
  // Корпорации: Ацуши и Икс-Экшен. «Л+» выше обычного «Легендарного».
  corp: Object.freeze({ 'Обычный': 0, 'Необычный': 0, 'Редкий': 0, 'Эпический': 15, 'Легендарный': 35, 'Л+': 60 }),
  // Чёрный Рынок: как у банд, но без вступления.
  market: Object.freeze({ 'Обычный': 0, 'Необычный': 0, 'Редкий': 15, 'Эпический': 35, 'Легендарный': 60 }),
});
export const ITEM_ORGANIZATION_KIND = Object.freeze({
  'Хиллз': 'gang', 'Гончие': 'gang',
  'Ацуши': 'corp', 'Икс-Экшен': 'corp',
  'Чёрный Рынок': 'market',
});
const LEGEND_PLUS_RE = /качеств\S*\s*л\s*\+/i;
export const isLegendPlus = (it) => LEGEND_PLUS_RE.test(String(it?.description || ''));
// Исключения из общих таблиц: наборы плазмы продаёт Чёрный Рынок, но их пороги
// свои — Обычный и Редкий без репутации, Легендарный требует 35 РО (не 60).
export const isPlasmaItem = (it) => /^комплект\s+.*плазм/i.test(String(it?.name || ''));
const ITEM_RO_EXCEPTIONS = Object.freeze([
  Object.freeze({
    match: isPlasmaItem,
    table: Object.freeze({ 'Обычный': 0, 'Редкий': 0, 'Легендарный': 35 }),
  }),
]);
// Возвращает порог РО или null, если покупка предмета не ограничена репутацией.
export function itemRoRequirement(it) {
  for (const ex of ITEM_RO_EXCEPTIONS) {
    if (!ex.match(it)) continue;
    const special = ex.table[it?.rarity];
    return Number.isFinite(special) ? special : null;
  }
  const kind = ITEM_ORGANIZATION_KIND[it?.organization];
  if (!kind) return null;
  const rarity = kind === 'corp' && it?.rarity === 'Легендарный' && isLegendPlus(it) ? 'Л+' : it?.rarity;
  const value = ITEM_RO_TABLES[kind]?.[rarity];
  return Number.isFinite(value) ? value : null;
}

// Слоты способностей Зверя по уровню ранга. Более высокий слот может занимать
// способность более низкой редкости: Л — О/Р/Л, Р — О/Р, О — только О.
export const BEAST_SLOTS = Object.freeze({
  1: Object.freeze({ 'Обычный': 2, 'Редкий': 0, 'Легендарный': 0 }),
  2: Object.freeze({ 'Обычный': 3, 'Редкий': 0, 'Легендарный': 0 }),
  3: Object.freeze({ 'Обычный': 3, 'Редкий': 1, 'Легендарный': 0 }),
  4: Object.freeze({ 'Обычный': 3, 'Редкий': 2, 'Легендарный': 0 }),
  5: Object.freeze({ 'Обычный': 4, 'Редкий': 3, 'Легендарный': 0 }),
  6: Object.freeze({ 'Обычный': 4, 'Редкий': 4, 'Легендарный': 1 }),
  7: Object.freeze({ 'Обычный': 4, 'Редкий': 4, 'Легендарный': 2 }),
  8: Object.freeze({ 'Обычный': 4, 'Редкий': 4, 'Легендарный': 3 }),
  9: Object.freeze({ 'Обычный': 4, 'Редкий': 4, 'Легендарный': 4 }),
  10: Object.freeze({ 'Обычный': 4, 'Редкий': 4, 'Легендарный': 4 }),
});
export const BEAST_RARITIES = Object.freeze(['Обычный', 'Редкий', 'Легендарный']);
export const BEAST_EXTRA_L_ABILITY = 'Я Особенный';

// Импланты, которые открывают управление роботами.
export const ROBOT_IMPLANTS = Object.freeze({
  // D.P.L РобоСофт, Атсуши продвинутый, Догмат Единства, Перераспределитель энерго-ядра.
  prism: Object.freeze(['0x0189', '0x01ac', '0x01ad', '0x0271']),
  bmet: Object.freeze(['0x01ac']), // Атсуши продвинутый робософт
  skeleton: Object.freeze(['0x01ad']), // Догмат Единства
});
// «Перераспределитель энерго-ядра»: +20 АТК и +10 ТЧН получает SAT (робот), а не персонаж.
export const CORE_IMPLANT = Object.freeze({ id: '0x0271', name: 'Перераспределитель энерго-ядра' });
export const CORE_IMPLANT_ATK = 20;
export const CORE_IMPLANT_TCHN = 10;

