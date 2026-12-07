(function () {
// CACHE ENGINE
const CACHE_KEY = 'infusion_sql_generator_cache_v1';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
// Нечёткий поиск: копия js/core/fuzzy.js, чтобы страница оставалась автономной.
const sgFuzzy = (function () {
// Нечёткий поиск без внешних зависимостей: точное слово, начало слова, подстрока,
// подпоследовательность, опечатки (включая перестановки), раскладка (EN↔RU),
// склеенные/разорванные пробелами слова и учёт порядка слов. Работает офлайн и на GitHub Pages.
const norm = (s) => String(s ?? '').toLowerCase().replace(/ё/g, 'е');
const words = (s) => norm(s).split(/[^a-zа-я0-9]+/).filter(Boolean);

// Карта раскладки QWERTY ↔ ЙЦУКЕН для запросов, набранных не в той раскладке.
const EN_KEYS = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const RU_KEYS = 'ейцукенгшщзхъфывапролджэячсмитьбю';
const EN_TO_RU = Object.create(null);
const RU_TO_EN = Object.create(null);
for (let i = 0; i < EN_KEYS.length; i++) {
  EN_TO_RU[EN_KEYS[i]] = RU_KEYS[i];
  if (RU_KEYS[i] !== 'е' || EN_KEYS[i] === 't') RU_TO_EN[RU_KEYS[i]] = EN_KEYS[i];
}

function switchLayout(s) {
  let hasEn = false;
  let hasRu = false;
  for (const ch of s) {
    if (ch >= 'a' && ch <= 'z') hasEn = true;
    else if (ch >= 'а' && ch <= 'я') hasRu = true;
  }
  if (hasEn === hasRu) return s;
  const map = hasEn ? EN_TO_RU : RU_TO_EN;
  let out = '';
  for (const ch of s) out += map[ch] ?? ch;
  return out;
}

// Расстояние Дамерау — Левенштейна (OSA): соседняя перестановка («режми» → «режим») = 1 правка.
function distance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, prev2[j - 2] + 1);
      }
      row[j] = d;
    }
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

// Лучшее плотное совпадение подпоследовательности (ищет самое компактное окно в слове).
function bestSubseqDensity(q, w) {
  let best = 0;
  for (let s = 0; s < w.length; s++) {
    if (w[s] !== q[0]) continue;
    let qi = 1;
    let end = s;
    for (let i = s + 1; i < w.length && qi < q.length; i++) {
      if (w[i] === q[qi]) {
        end = i;
        qi++;
      }
    }
    if (qi === q.length) {
      const density = q.length / (end - s + 1);
      if (density > best) best = density;
      if (best === 1) break;
    }
  }
  return best;
}

// Насколько одно слово похоже на токен запроса. 0 — не похоже.
function wordScore(q, w) {
  if (!q || !w) return 0;
  if (w === q) return 1;
  if (w.startsWith(q)) return 0.94 - Math.min(0.12, (w.length - q.length) * 0.008);
  const at = w.indexOf(q);
  if (at >= 0) return 0.84 - Math.min(0.18, at * 0.015 + (w.length - q.length) * 0.004);

  // Подпоследовательность: «ржм» найдёт «режим», но только при плотном совпадении.
  if (q.length >= 3) {
    const density = bestSubseqDensity(q, w);
    const minDensity = q.length === 3 ? 0.6 : 0.72;
    if (density >= minDensity) return 0.5 + density * 0.18;
  }

  // Опечатка: «перчатко» → «перчатка», «режми» → «режим». Сравниваем слова близкой длины.
  if (q.length >= 4) {
    const max = q.length >= 8 ? 2 : 1;
    if (Math.abs(w.length - q.length) <= max) {
      const d = distance(q, w);
      if (d <= max) return Math.max(0.45, 0.78 - d * 0.14);
    }
  }
  return 0;
}

function scoreTokens(tokens, list, normText, normQuery) {
  if (!tokens.length || !list.length) return 0;

  let total = 0;
  const matchedIdx = [];

  for (const token of tokens) {
    let best = 0;
    let bestIdx = -1;

    for (let i = 0; i < list.length; i++) {
      const s = wordScore(token, list[i]);
      if (s > best) {
        best = s;
        bestIdx = i;
      }
      if (best === 1) break;
    }

    // Склеенное слово в запросе: «ремперчатка» → «рем перчатка».
    if (best < 0.85 && token.length >= 5) {
      for (let i = 0; i < list.length - 1; i++) {
        const joined = list[i] + list[i + 1];
        const s = wordScore(token, joined) * 0.92;
        if (s > best) {
          best = s;
          bestIdx = i;
        }
      }
    }

    if (!best) {
      // Случайный пробел в запросе: «пер чатка» / «ре жми» → «перчатка» / «режим».
      if (tokens.length >= 2) {
        const merged = tokens.join('');
        if (merged.length >= 4) {
          let mergedBest = 0;
          for (const w of list) {
            const s = wordScore(merged, w) * 0.9;
            if (s > mergedBest) mergedBest = s;
          }
          return mergedBest;
        }
      }
      return 0;
    }

    total += best;
    matchedIdx.push(bestIdx);
  }

  const avg = total / tokens.length;
  if (tokens.length === 1) return avg;

  // Бонус за точный порядок и близость слов (для многословных запросов).
  if (normText && normQuery && normText.includes(normQuery)) {
    return Math.min(1, avg * 0.95 + 0.05);
  }

  let inOrder = 0;
  let close = 0;
  for (let i = 1; i < matchedIdx.length; i++) {
    const gap = matchedIdx[i] - matchedIdx[i - 1];
    if (gap > 0) inOrder++;
    if (gap > 0 && gap <= 2) close++;
  }
  const pairs = tokens.length - 1;
  const orderFactor = (inOrder / pairs) * 0.6 + (close / pairs) * 0.4;
  return avg * (0.92 + 0.08 * orderFactor);
}

// 0 — запрос не найден; 1 — точное совпадение. Все слова запроса должны найтись.
function fuzzyScore(query, text) {
  const q = norm(query).trim();
  if (!q) return 1;
  const normText = norm(text);
  const list = words(normText);
  if (!list.length) return 0;

  const tokens = words(q);
  let score = scoreTokens(tokens, list, normText, q);

  // Если не нашлось (или слабо) — пробуем переключить раскладку (EN↔RU).
  const switched = switchLayout(q);
  if (switched !== q) {
    const altTokens = words(switched);
    const altScore = scoreTokens(altTokens, list, normText, switched) * 0.96;
    if (altScore > score) score = altScore;
  }

  return score;
}

// Оценка по массиву полей с весами: [{ text, weight }, ...] или строке.
function scoreEntry(q, qSwitched, entry) {
  if (typeof entry === 'string' || entry == null) {
    const normText = norm(entry);
    const list = words(normText);
    if (!list.length) return 0;
    let s = scoreTokens(words(q), list, normText, q);
    if (qSwitched !== q) {
      const alt = scoreTokens(words(qSwitched), list, normText, qSwitched) * 0.96;
      if (alt > s) s = alt;
    }
    return s;
  }

  let best = 0;
  let maxWeight = 1;
  for (const part of entry) {
    const text = Array.isArray(part) ? part[0] : part?.text;
    const weight = (Array.isArray(part) ? part[1] : part?.weight) ?? 1;
    if (weight > maxWeight) maxWeight = weight;
    const s = fuzzyScore(q, text) * weight;
    if (s > best) best = s;
  }
  return maxWeight > 0 ? Math.min(1, best / maxWeight) : best;
}

// Удобный фильтр для массивов: возвращает строки с оценкой и сортирует по точности.
// textOf(row) может возвращать строку или массив полей [{ text, weight }, ...].
function fuzzyFilter(rows, query, textOf) {
  const q = norm(query).trim();
  if (!q) return { rows: [...rows], scores: null };
  const qSwitched = switchLayout(q);
  const scores = new Map();
  const out = [];
  for (const row of rows) {
    const s = scoreEntry(q, qSwitched, textOf(row));
    if (s > 0) {
      out.push(row);
      scores.set(row, s);
    }
  }
  out.sort((a, b) => scores.get(b) - scores.get(a));
  return { rows: out, scores };
}
  return { fuzzyScore, fuzzyFilter };
})();


// ===== DATABASE EDITOR =====
// Публичный ключ Supabase даёт только чтение — этого достаточно, чтобы
// загрузить записи и собрать UPDATE, который потом выполняется в SQL Editor.
const SUPABASE_REST = "https://awsotgciwopymcornpyg.supabase.co/rest/v1";
const SUPABASE_KEY = "sb_publishable_wEyPdxTM_po23ZZqnoIZ5Q_USO6ZwqN";
// PostgREST отдаёт не больше 1000 строк за запрос, поэтому таблица читается
// страницами. Каждая попытка ограничена таймаутом, временные сбои (сеть,
// 5xx, 429) повторяются с нарастающей паузой.
const SUPABASE_PAGE_SIZE = 1000;
const SUPABASE_MAX_PAGES = 50;
const SUPABASE_ATTEMPTS = 3;
const SUPABASE_TIMEOUT_MS = 10000;
const SUPABASE_RETRY_BASE_MS = 700;

const EDIT_LABELS = {
  id: "ID", tag: "Тег", name: "Название", description: "Описание",
  cost: "Стоимость", category: "Категория", rarity: "Редкость",
  iconic: "Культовый", organization: "Организация",
  sell_price: "Цена продажи", issue: "Пометка об ошибке", props: "Свойства (JSON)",
  classes: "Классы (text[])", school: "Школа", essence: "Сущность",
  params: "Параметры", damage_type: "Тип урона", distance: "Дистанция",
  activation: "Срабатывание (text[])", effects: "Эффекты (text[])",
  test: "Испытание", mechanics: "Механика", amplify: "Усиление (text[])",
  consumable: "Расходуемая", kronos: "Кронос", price_tali: "Цена в тали",
  creation: "Сотворение", stat: "Характеристика", tier: "Тир",
  kind: "Тип (ability/mutation)", class_requirement: "Требование класса",
  group_name: "Группа", full_name: "Полное имя", has_kronos: "Есть Кронос",
  implants_allowed: "Импланты разрешены", level: "Уровень",
  hp_base: "Базовое ОЗ", kronos_max: "Макс. Кронос", grp: "Группа слота",
  max_count: "Макс. количество", uses: "Использование (JSON)", ich: "ИЧ",
  note: "Примечание", key: "Ключ", specialization: "Специализация",
  style_rules: "Правила стиля", subclass_id: "ID подкласса",
  ability_id: "ID способности"
};

// Справочники для полей-списков: значение можно выбрать или ввести своё.
// К списку автоматически добавляются значения, уже встречающиеся в таблице.
const ITEM_CATEGORIES = [
  "Расходник", "Техник", "Аксессуар", "Имплант", "Кочевник",
  "Особое", "Контейнер", "Оружие", "Одежда", "Экзо-Синты",
  "Недвижимость", "Скрипт", "Транспорт", "Артефакт", "Граната", "Рокер", "Обвес"
];
const ITEM_RARITIES = [
  "Обычный", "Необычный", "Редкий", "Эпический", "Легендарный", "Культовый", "ГРА"
];
const ITEM_ORGANIZATIONS = [
  "Общедоступно", "Создание", "Ацуши", "Хиллз", "Чёрный Рынок",
  "Неизвестно", "Именной", "Гончие", "Икс-Экшен", "Синопсис", "ГРА"
];
const CARD_RARITIES = ["Обычный", "Необычный", "Редкий", "Эпический", "Легендарный"];
const CARD_TAGS = [
  { value: "TR", label: "TR — Трансгрессия" },
  { value: "IN", label: "IN — Инкарнация" },
  { value: "AV", label: "AV — Авангард" },
  { value: "NE", label: "NE — Нейромантия" },
  { value: "ME", label: "ME — Медикус" }
];
const CARD_SCHOOLS = ["Трансгрессия", "Инкарнация", "Авангард", "Нейромантия", "Медикус", "Общие"];
const NULL_CHOICE = { value: "NULL", label: "— нет (NULL) —" };
const CARD_ESSENCES = [
  NULL_CHOICE, "Кроно", "Термо", "Кеми", "Крио", "Аква",
  "Электро", "Пси", "Хроно", "Радио", "Физик"
];
const CARD_DAMAGE_TYPES = [
  NULL_CHOICE, "Кронотический", "Термический", "Криотический", "Химический",
  "Кинетический", "Электрический", "Радиоактивный", "Гидравлический",
  "Псионический", "Хронотопический", "Психический"
];
const CARD_CREATIONS = ["Базис", "Модификатор"];
const SKILL_STATS = [
  { value: "strength", label: "strength — Сила" },
  { value: "dexterity", label: "dexterity — Ловкость" },
  { value: "perception", label: "perception — Восприятие" },
  { value: "technique", label: "technique — Техника" },
  { value: "intelligence", label: "intelligence — Интеллект" },
  { value: "charisma", label: "charisma — Харизма" }
];
const ABILITY_KINDS = [
  { value: "ability", label: "ability — способность" },
  { value: "mutation", label: "mutation — мутация" }
];
const MANEUVER_KINDS = [
  { value: "subclass", label: "subclass — подклассовый" },
  { value: "common", label: "common — общий маневр" },
  { value: "rule", label: "rule — общее правило" }
];
const CLASS_NAMES = [
  "Авангард", "Гейтбрейкер", "Зверь", "Кочевник", "Мед-семблер",
  "Медикус", "Нейромант", "Рокер", "Самурай", "Свой", "Соло", "Техник", "Трансгрессор"
];
const BEAST_GROUPS = ["Хищник", "Сокрытие", "Изменение", "Общие"];
const SLOT_GROUPS = [
  { value: "gear", label: "gear — снаряжение" },
  { value: "implant", label: "implant — имплант" }
];

// Колонки для UPDATE и INSERT. PK и updated_at в UPDATE не редактируются.
// insertPk — PK задаётся вручную (нет default); required — обязательные поля;
// defaults — стартовые значения новой записи.
const EDIT_TABLES = {
  items: {
    label: "Предметы", pk: "id", order: "id", wide: ["description", "issue"],
    columns: ["tag", "name", "description", "cost", "category", "rarity", "iconic", "organization", "sell_price", "issue", "props"],
    types: { cost: "int", sell_price: "int", iconic: "bool", props: "jsonb" },
    choices: { category: ITEM_CATEGORIES, rarity: ITEM_RARITIES, organization: ITEM_ORGANIZATIONS },
    insertPk: false, required: ["name", "category"],
    defaults: { cost: 0, category: "Расходник", rarity: "Обычный", iconic: false, organization: "Общедоступно", props: {} }
  },
  cards: {
    label: "Карты / базисы", pk: "id", order: "id", wide: ["params", "mechanics"],
    columns: ["tag", "name", "rarity", "classes", "school", "essence", "params", "damage_type", "distance", "activation", "effects", "test", "mechanics", "amplify", "consumable", "kronos", "price_tali", "creation", "iconic", "props"],
    types: { classes: "text[]", activation: "text[]", effects: "text[]", amplify: "text[]", consumable: "bool", iconic: "bool", kronos: "int", price_tali: "int", props: "jsonb" },
    choices: {
      tag: CARD_TAGS, rarity: CARD_RARITIES, school: CARD_SCHOOLS,
      essence: CARD_ESSENCES, damage_type: CARD_DAMAGE_TYPES, creation: CARD_CREATIONS
    },
    insertPk: false, required: ["name"],
    defaults: {
      rarity: "Обычный", classes: ["Общие"], school: "Трансгрессия", essence: "NULL",
      damage_type: "NULL", activation: [], effects: [], amplify: ["Нет"],
      consumable: false, kronos: 0, price_tali: 0, creation: "Базис", iconic: false, props: {}
    }
  },
  skills: {
    label: "Навыки", pk: "id", order: "id", wide: ["description"],
    columns: ["name", "stat", "tier", "rarity", "description"],
    types: { tier: "int" },
    choices: { stat: SKILL_STATS, rarity: CARD_RARITIES },
    insertPk: false, required: ["name", "stat"],
    defaults: { tier: 1, rarity: "Обычный" }
  },
  abilities: {
    label: "Способности и мутации", pk: "id", order: "id", wide: ["description"],
    columns: ["name", "kind", "class_requirement", "description"],
    types: {},
    choices: { kind: ABILITY_KINDS, class_requirement: CLASS_NAMES },
    insertPk: false, required: ["name", "kind"],
    defaults: { kind: "ability" }
  },
  subclasses: {
    label: "Подклассы", pk: "id", order: "id", wide: ["specialization", "style_rules"],
    columns: ["name", "specialization", "style_rules"],
    types: {},
    insertPk: false, required: ["name"],
    defaults: { specialization: "", style_rules: "" }
  },
  maneuvers: {
    label: "Маневры", pk: "id", order: "id", wide: ["description"],
    columns: ["name", "description", "cost", "subclass_id", "ability_id", "kind"],
    types: { cost: "int" },
    choices: { kind: MANEUVER_KINDS },
    insertPk: false, required: ["name"],
    nullEmpty: ["subclass_id", "ability_id"],
    defaults: { description: "", cost: 1, kind: "subclass" }
  },
  beasts: {
    label: "Способности зверя", pk: "id", order: "id", wide: ["description"],
    columns: ["group_name", "name", "rarity", "description"],
    types: {},
    choices: { group_name: BEAST_GROUPS, rarity: CARD_RARITIES },
    insertPk: false, required: ["name"],
    defaults: { rarity: "Обычный" }
  },
  traits: {
    label: "Черты", pk: "id", order: "id", wide: ["description"],
    columns: ["name", "description"],
    types: {},
    insertPk: false, required: ["name"],
    defaults: {}
  },
  essences: {
    label: "Сущности", pk: "id", order: "id", wide: ["description"],
    columns: ["name", "full_name", "description"],
    types: {},
    insertPk: false, required: ["name"],
    defaults: {}
  },
  races: {
    label: "Расы", pk: "id", order: "id", wide: ["description"],
    columns: ["name", "has_kronos", "implants_allowed", "description"],
    types: { has_kronos: "bool", implants_allowed: "bool" },
    insertPk: false, required: ["name"],
    defaults: { has_kronos: false, implants_allowed: false }
  },
  classes: {
    label: "Классы", pk: "name", order: "name", wide: [],
    columns: ["name"], types: {},
    insertPk: true, required: []
  },
  stats: {
    label: "Характеристики", pk: "key", order: "key", wide: [],
    columns: ["name", "max"], types: { max: "int" },
    insertPk: true, required: ["name"],
    defaults: { max: 10 }
  },
  ranks: {
    label: "Ранги", pk: "level", order: "level", wide: [],
    columns: ["name", "hp_base", "kronos_max"],
    types: { level: "int", hp_base: "int", kronos_max: "int" },
    insertPk: true, required: ["name"],
    defaults: { hp_base: 0, kronos_max: 0 }
  },
  slots: {
    label: "Слоты", pk: "tag", order: "tag", wide: [],
    columns: ["grp", "max_count"], types: { max_count: "int" },
    choices: { grp: SLOT_GROUPS },
    insertPk: true, required: ["grp"],
    defaults: { grp: "gear", max_count: 1 }
  },
  implant_combos: {
    label: "Комбинации имплантов", pk: "name", order: "name", wide: ["note"],
    columns: ["uses", "ich", "note"],
    types: { uses: "jsonb", ich: "numeric" },
    insertPk: true, required: [],
    defaults: { uses: {}, ich: 0 }
  }
};

// STATE
// Database editor state
const EDITOR_PAGE_SIZE = 100;
const EDITOR_CACHE_TTL_MS = 5 * 60 * 1000; // загруженные таблицы живут в памяти 5 минут
let editorSource = 'supabase';
let editorTable = 'items';
let editorRows = [];
let editorSelectedIndex = -1;
let editorMode = 'update';  // 'update' | 'insert'
let editorSearch = '';
let editorPage = 1;
let editorEditingInsertUid = '';  // uid INSERT из пакета, если он открыт на правку
let editorSql = '';
let editorCache = {};       // `${source}:${table}` -> { rows, at }
let editorSnapshotPromise = null;
let editorLoadToken = 0;
let editorLoadAbort = null; // AbortController текущей загрузки таблицы
let editorBatch = [];       // [{ uid, kind, table, tableLabel, pk, pkValue, pkLiteral, label, sets, values, changed }]
let editorDynamicTables = {}; // таблицы, которых нет в EDIT_TABLES: метаданные выводятся из снимка
let editorTablesCheckedAt = 0; // когда список таблиц в последний раз сверялся со снимком

// UTILS
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function saveCache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      timestamp: Date.now(),
      editorBatch
    }));
  } catch (e) {
    console.warn("Could not save cache", e);
  }
}

function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Date.now() - (parsed.timestamp || 0) < CACHE_TTL_MS) {
        if (Array.isArray(parsed.editorBatch)) {
          editorBatch = parsed.editorBatch
            .filter((entry) => entry && entry.table && entry.pk && (Array.isArray(entry.sets) || entry.kind === 'insert' || entry.kind === 'delete'))
            .map(normalizeEditorBatchEntry)
            .filter((entry) => (entry.kind === 'insert'
              ? entry.insertColumns.length > 0
              : entry.kind === 'delete' ? true : entry.sets.length > 0));
        }
      } else {
        localStorage.removeItem(CACHE_KEY);
      }
    }
  } catch (e) {
    console.warn("Could not load cache", e);
  }
}

// ===== DATABASE EDITOR HELPERS =====
// Список таблиц не захардкожен: известные описаны в EDIT_TABLES, а новые,
// появившиеся в базе, выводятся из первой записи снимка data.json.
const EDITOR_SKIP_TABLES = new Set(['meta']);
const EXTRA_TABLE_LABELS = { subclasses: 'Подклассы', maneuvers: 'Маневры' };

function editorTableMeta(key) {
  return EDIT_TABLES[key] || editorDynamicTables[key] || null;
}

const editorMeta = () => editorTableMeta(editorTable) || EDIT_TABLES.items;

// Первичный ключ таблицы без описания: сначала привычные варианты, потом
// первая колонка. Этого достаточно для UPDATE/INSERT.
function inferEditorPk(props) {
  for (const key of ['id', 'key', 'name', 'tag', 'level']) {
    if (props.includes(key)) return key;
  }
  return props[0] || 'id';
}

// Метаданные таблицы по одной записи: колонки, типы значений и PK.
// Новые таблицы и колонки подхватываются автоматически.
function inferEditorTableMeta(tableKey, sample) {
  const props = sample && typeof sample === 'object' ? Object.keys(sample) : [];
  const pk = inferEditorPk(props);
  const types = {};
  for (const col of props) {
    const value = sample[col];
    if (typeof value === 'boolean') types[col] = 'bool';
    else if (typeof value === 'number') types[col] = Number.isInteger(value) ? 'int' : 'numeric';
    else if (Array.isArray(value)) types[col] = 'text[]';
    else if (value && typeof value === 'object') types[col] = 'jsonb';
  }
  return {
    label: EXTRA_TABLE_LABELS[tableKey] || tableKey,
    pk,
    order: pk,
    columns: props.filter((col) => col !== pk),
    types,
    wide: props.filter((col) => ['description', 'issue', 'note', 'params', 'mechanics'].includes(col)),
    insertPk: pk !== 'id',
    required: props.includes('name') ? ['name'] : [],
    nullEmpty: props.filter((col) => col !== pk && col.endsWith('_id')),
    defaults: {}
  };
}

function editorTableKeys() {
  const known = Object.keys(EDIT_TABLES);
  const extra = Object.keys(editorDynamicTables)
    .filter((key) => !EDIT_TABLES[key])
    .sort((a, b) => editorTableLabel(a).localeCompare(editorTableLabel(b), 'ru'));
  if (editorTable && !known.includes(editorTable) && !extra.includes(editorTable)) extra.push(editorTable);
  return [...known, ...extra];
}

function editorTableLabel(key) {
  const meta = editorTableMeta(key);
  return meta ? meta.label : (EXTRA_TABLE_LABELS[key] || key);
}

// Перестраивает селект таблиц, сохраняя выбранную таблицу.
function renderEditorTableSelect() {
  const select = document.getElementById('editor-table');
  if (!select) return;
  const keys = editorTableKeys();
  select.innerHTML = keys
    .map((key) => `<option value="${escapeHtml(key)}">${escapeHtml(editorTableLabel(key))}</option>`)
    .join('');
  if (!keys.includes(editorTable)) editorTable = keys[0] || editorTable;
  select.value = editorTable;
}

// Узнаёт таблицу по снимку, если её ещё нет в списке (например, запись из
// пакета открыли сразу после загрузки страницы).
async function ensureEditorTableMeta(tableKey) {
  if (editorTableMeta(tableKey)) return editorTableMeta(tableKey);
  try {
    const data = await fetchEditorSnapshotData();
    if (Array.isArray(data[tableKey])) {
      editorDynamicTables[tableKey] = inferEditorTableMeta(tableKey, data[tableKey][0] || null);
      renderEditorTableSelect();
      return editorDynamicTables[tableKey];
    }
  } catch (err) {
    console.warn('Не удалось определить таблицу', tableKey, err);
  }
  return null;
}

// Обновляет описание динамической таблицы по реальным строкам: так новые
// колонки в базе тоже подхватываются без правки кода.
function syncEditorDynamicMeta(tableKey, rows) {
  if (EDIT_TABLES[tableKey]) return;
  const sample = rows && rows[0];
  if (!sample) return;
  const next = inferEditorTableMeta(tableKey, sample);
  if (!editorDynamicTables[tableKey] || JSON.stringify(editorDynamicTables[tableKey]) !== JSON.stringify(next)) {
    editorDynamicTables[tableKey] = next;
  }
}

// Сверяет список таблиц со снимком базы: новые таблицы появляются в селекте
// сами, исчезнувшие — убираются. Известные описания из EDIT_TABLES остаются.
async function refreshEditorTableList(force) {
  if (!force && Date.now() - editorTablesCheckedAt < EDITOR_CACHE_TTL_MS) return;
  try {
    const data = await fetchEditorSnapshotData(force);
    let changed = false;
    for (const [key, rows] of Object.entries(data)) {
      if (key === 'version' || !Array.isArray(rows) || EDITOR_SKIP_TABLES.has(key) || EDIT_TABLES[key]) continue;
      const next = inferEditorTableMeta(key, rows[0] || null);
      if (!editorDynamicTables[key] || JSON.stringify(editorDynamicTables[key]) !== JSON.stringify(next)) {
        editorDynamicTables[key] = next;
        changed = true;
      }
    }
    for (const key of Object.keys(editorDynamicTables)) {
      if (!Array.isArray(data[key])) {
        delete editorDynamicTables[key];
        changed = true;
      }
    }
    editorTablesCheckedAt = Date.now();
    if (changed) renderEditorTableSelect();
  } catch (err) {
    // Без снимка остаются известные таблицы из EDIT_TABLES.
    console.warn('Не удалось обновить список таблиц', err);
  }
}

function editorSetStatus(message, isError) {
  const el = document.getElementById('editor-status');
  if (!el) return;
  el.textContent = message || '';
  el.classList.toggle('error', !!isError);
}

function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function stableJson(value) {
  if (value === null || typeof value !== 'object') {
    const json = JSON.stringify(value);
    return json === undefined ? 'null' : json;
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
}

// Значение для поля формы.
function editorDisplay(value, type) {
  if (type === 'bool') return !!value;
  if (type === 'jsonb') return value == null ? '' : JSON.stringify(value, null, 2);
  if (type === 'text[]') return Array.isArray(value) ? value.join('\n') : value == null ? '' : String(value);
  return value == null ? '' : String(value);
}

// Канонический вид для сравнения «было / стало».
function editorCanonical(value, type) {
  if (type === 'text[]') return JSON.stringify(Array.isArray(value) ? value.map(String) : []);
  if (type === 'jsonb') return value == null ? 'null' : stableJson(value);
  if (type === 'bool') return value ? 'true' : 'false';
  if (type === 'int' || type === 'numeric') {
    if (value == null || value === '') return '';
    const n = Number(value);
    return Number.isFinite(n) ? String(n) : String(value);
  }
  if (value == null) return '';
  return String(value);
}

function readEditorValue(el, type) {
  if (type === 'bool') return !!el.checked;
  const raw = el.value;
  if (type === 'text' && el.dataset && el.dataset.editorNullEmpty && raw.trim() === '') return null;
  if (type === 'text[]') {
    return raw.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  }
  if (type === 'jsonb') {
    const text = raw.trim();
    if (!text || text === 'NULL') return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('некорректный JSON');
    }
  }
  if (type === 'int' || type === 'numeric') {
    const text = raw.trim();
    if (!text || text === 'NULL') return null;
    if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error('ожидается число');
    return text;
  }
  return raw === 'NULL' ? null : raw;
}

function sqlLiteral(value, type) {
  if (type === 'text[]') {
    const list = Array.isArray(value) ? value : [];
    return list.length ? `array[${list.map(sqlQuote).join(', ')}]` : 'array[]::text[]';
  }
  if (type === 'jsonb') {
    return value == null ? 'NULL' : `${sqlQuote(JSON.stringify(value))}::jsonb`;
  }
  if (value == null) return 'NULL';
  if (type === 'bool') return value ? 'true' : 'false';
  if (type === 'int' || type === 'numeric') {
    const text = String(value).trim();
    return /^-?\d+(\.\d+)?$/.test(text) ? text : sqlQuote(text);
  }
  return sqlQuote(String(value));
}

function editorRowIdentity(row, meta) {
  for (const key of ['name', 'key', 'tag', 'level']) {
    if (row[key] != null && String(row[key]).trim() !== '') return String(row[key]);
  }
  return String(row[meta.pk] ?? '—');
}

function editorRecordsLabel(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} запись`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} записи`;
  return `${count} записей`;
}

function editorFormColumns(meta, mode) {
  if (mode !== 'insert') return meta.columns;
  const columns = [...meta.columns];
  if (meta.insertPk) {
    if (!columns.includes(meta.pk)) columns.unshift(meta.pk);
  } else if (meta.pk === 'id') {
    columns.unshift('id');
  }
  return columns;
}

function editorNewRow(meta) {
  const row = {};
  for (const col of editorFormColumns(meta, 'insert')) {
    const type = meta.types[col] || 'text';
    if (meta.defaults && Object.prototype.hasOwnProperty.call(meta.defaults, col)) {
      row[col] = meta.defaults[col];
    } else if (type === 'bool') row[col] = false;
    else if (type === 'text[]') row[col] = [];
    else if (type === 'jsonb') row[col] = {};
    else row[col] = '';
  }
  return row;
}

function editorRequiredFields(meta) {
  const fields = new Set(meta.required || []);
  if (meta.insertPk) fields.add(meta.pk);
  return fields;
}

// Список значений поля: базовый справочник + значения из загруженных записей.
// Так в списке сразу видны новые категории, уже добавленные в базу.
function editorChoiceEntries(col, meta) {
  const base = meta.choices && meta.choices[col];
  if (!base) return null;
  const out = [];
  const seen = new Set();
  const add = (entry) => {
    const value = typeof entry === 'string' ? entry : String(entry.value);
    if (seen.has(value)) return;
    seen.add(value);
    const label = typeof entry === 'string' || !entry.label ? value : String(entry.label);
    out.push({ value, label });
  };
  base.forEach(add);
  const extras = new Set();
  for (const row of editorRows) {
    const raw = row[col];
    if (raw == null) continue;
    const value = String(raw);
    if (value === '' || seen.has(value)) continue;
    extras.add(value);
  }
  [...extras].sort((a, b) => a.localeCompare(b, 'ru')).forEach((value) => add(value));
  return out;
}

// Select со значениями справочника и пунктом «своё значение».
function editorComboHtml(col, value, labelHtml) {
  const entries = editorChoiceEntries(col, editorMeta());
  const text = value == null ? '' : String(value);
  const known = entries.some((entry) => entry.value === text);
  const custom = text !== '' && !known;
  const options = entries
    .map((entry) => `<option value="${escapeHtml(entry.value)}"${!custom && entry.value === text ? ' selected' : ''}>${escapeHtml(entry.label)}</option>`)
    .join('');
  return `<div class="form-group">
    <div class="form-label-row"><label>${labelHtml}</label><span class="editor-field-hint">можно своё</span></div>
    <div class="editor-combo">
      <select data-editor-combo="${escapeHtml(col)}">
        <option value=""${!custom && text === '' ? ' selected' : ''}>— выберите —</option>
        ${options}
        <option value="__custom__"${custom ? ' selected' : ''}>✎ Своё значение…</option>
      </select>
      <input type="text" data-editor-custom="${escapeHtml(col)}" value="${escapeHtml(custom ? text : '')}" placeholder="Своё значение"${custom ? '' : ' hidden'} />
    </div>
  </div>`;
}

function editorFieldHtml(col, row, meta, mode) {
  const type = meta.types[col] || 'text';
  let label = EDIT_LABELS[col] || col;
  if (mode === 'insert' && col === meta.pk) {
    label = meta.insertPk ? `${label} · PK` : `${label} (пусто = авто)`;
  }
  const required = mode === 'insert' && editorRequiredFields(meta).has(col);
  const labelHtml = `${escapeHtml(label)}${required ? ' <span class="required-star">*</span>' : ''}`;
  const value = row[col];
  const wide = (meta.wide || []).includes(col) || type === 'text[]' || type === 'jsonb';
  const span = wide ? ' col-span-full' : '';
  const hints = {
    'text[]': 'по одному значению на строку',
    jsonb: 'JSON; пусто = NULL',
    int: 'число; пусто = NULL',
    numeric: 'число; пусто = NULL'
  };
  const hint = hints[type]
    ? `<span class="editor-field-hint">${hints[type]}</span>`
    : ((meta.nullEmpty || []).includes(col) ? '<span class="editor-field-hint">пусто = NULL</span>' : '');
  const nullEmpty = (meta.nullEmpty || []).includes(col) ? ' data-editor-null-empty="1"' : '';

  if (meta.choices && meta.choices[col]) {
    return editorComboHtml(col, value, labelHtml);
  }

  if (type === 'bool') {
    return `<div class="form-group${span}">
      <div class="form-label-row"><label>${labelHtml}</label>${hint}</div>
      <label class="editor-check"><input type="checkbox" data-editor-field="${escapeHtml(col)}"${value ? ' checked' : ''}> включено</label>
    </div>`;
  }

  const display = editorDisplay(value, type);
  if (wide || type === 'jsonb' || type === 'text[]') {
    const rows = type === 'jsonb' ? 5 : 3;
    return `<div class="form-group${span}">
      <div class="form-label-row"><label>${labelHtml}</label>${hint}</div>
      <textarea data-editor-field="${escapeHtml(col)}" rows="${rows}" spellcheck="false">${escapeHtml(display)}</textarea>
    </div>`;
  }

  const numeric = type === 'int' || type === 'numeric' ? ' inputmode="numeric"' : '';
  return `<div class="form-group${span}">
    <div class="form-label-row"><label>${labelHtml}</label>${hint}</div>
    <input type="text" data-editor-field="${escapeHtml(col)}" value="${escapeHtml(display)}"${numeric}${nullEmpty} />
  </div>`;
}

function editorFilteredRows() {
  const meta = editorMeta();
  const indexed = editorRows.map((row, index) => ({ row, index }));
  const q = editorSearch.trim();
  if (!q) return indexed;
  const keys = [meta.pk, 'id', 'name', 'tag', 'key', 'level', 'group_name', 'full_name'];
  return indexed
    .map((entry) => ({
      ...entry,
      score: sgFuzzy.fuzzyScore(q, keys.map((key) => entry.row[key]).filter((value) => value != null).join(' ')),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
}

// Пагинация списка: страницы по EDITOR_PAGE_SIZE записей.
function renderEditorPager(total, pages, start, shownCount) {
  const pager = document.getElementById('editor-pager');
  if (!pager) return;
  if (pages <= 1) {
    pager.classList.add('hidden');
    pager.innerHTML = '';
    return;
  }
  pager.classList.remove('hidden');
  pager.innerHTML = `<button type="button" class="editor-pager-btn" data-editor-page="prev"${editorPage <= 1 ? ' disabled' : ''}>‹ Назад</button>
    <span class="editor-pager-info">Стр. ${editorPage} из ${pages} · записи ${start + 1}–${start + shownCount} из ${total}</span>
    <button type="button" class="editor-pager-btn" data-editor-page="next"${editorPage >= pages ? ' disabled' : ''}>Вперёд ›</button>`;
}

function renderEditorList() {
  const meta = editorMeta();
  const list = document.getElementById('editor-list');
  const count = document.getElementById('editor-count');
  if (!list) return;

  const rows = editorFilteredRows();
  count.textContent = editorSearch.trim() ? `${rows.length} / ${editorRows.length}` : String(editorRows.length);

  const pages = Math.max(1, Math.ceil(rows.length / EDITOR_PAGE_SIZE));
  if (editorPage > pages) editorPage = pages;
  if (editorPage < 1) editorPage = 1;

  if (!editorRows.length) {
    list.innerHTML = '<div class="editor-row-empty">Записи не загружены.</div>';
    renderEditorPager(0, 1, 0, 0);
    return;
  }
  if (!rows.length) {
    list.innerHTML = '<div class="editor-row-empty">Ничего не найдено.</div>';
    renderEditorPager(0, 1, 0, 0);
    return;
  }

  const start = (editorPage - 1) * EDITOR_PAGE_SIZE;
  const shown = rows.slice(start, start + EDITOR_PAGE_SIZE);
  list.innerHTML = shown.map(({ row, index }) => `<button type="button" class="editor-row${index === editorSelectedIndex ? ' active' : ''}" data-editor-index="${index}">
      <span class="editor-row-name"><span class="editor-row-no" title="Порядковый номер в таблице">#${index + 1}</span>${escapeHtml(editorRowIdentity(row, meta))}</span>
      <span class="editor-row-id">${escapeHtml(String(row[meta.pk] ?? ''))}</span>
    </button>`).join('');
  renderEditorPager(rows.length, pages, start, shown.length);
}

function renderEditorForm() {
  renderEditorImport();
  const meta = editorMeta();
  const empty = document.getElementById('editor-form-empty');
  const form = document.getElementById('editor-form');
  const fields = document.getElementById('editor-fields');
  const title = document.getElementById('editor-record-title');
  const where = document.getElementById('editor-record-where');
  const pk = document.getElementById('editor-pk');
  const submitText = document.getElementById('btn-editor-submit-text');
  const resetText = document.getElementById('btn-editor-reset-text');
  const deleteBtn = document.getElementById('btn-editor-delete');
  const duplicateBtn = document.getElementById('btn-editor-duplicate');
  const isInsert = editorMode === 'insert';
  const row = isInsert ? editorNewRow(meta) : editorRows[editorSelectedIndex];

  submitText.textContent = isInsert ? 'Сгенерировать INSERT' : 'Сгенерировать UPDATE';
  resetText.textContent = isInsert ? 'Отмена' : 'Сбросить изменения';
  if (deleteBtn) deleteBtn.classList.toggle('hidden', isInsert);
  if (duplicateBtn) duplicateBtn.classList.toggle('hidden', isInsert);

  if (!row) {
    form.classList.add('hidden');
    empty.classList.remove('hidden');
    empty.textContent = editorRows.length ? 'Выберите запись в списке слева или создайте новую.' : 'Загрузите записи или создайте новую.';
    renderEditorBatch();
    return;
  }

  empty.classList.add('hidden');
  form.classList.remove('hidden');
  if (isInsert) {
    title.textContent = 'Новая запись';
    where.textContent = `${editorTable} · INSERT`;
    pk.textContent = meta.insertPk
      ? `PK ${meta.pk}: укажите вручную`
      : `PK ${meta.pk}: генерируется БД (можно задать вручную)`;
  } else {
    title.textContent = editorRowIdentity(row, meta);
    where.textContent = `${editorTable} · WHERE ${meta.pk} = ${String(row[meta.pk] ?? '')}`;
    pk.textContent = `${EDIT_LABELS[meta.pk] || meta.pk}: ${String(row[meta.pk] ?? '')}`;
  }
  fields.innerHTML = editorFormColumns(meta, editorMode)
    .map((col) => editorFieldHtml(col, row, meta, editorMode))
    .join('');
  renderEditorBatch();
}

function selectEditorRow(index) {
  editorMode = 'update';
  editorEditingInsertUid = '';
  editorSelectedIndex = Number.isInteger(index) ? index : -1;
  if (editorSelectedIndex >= 0) {
    editorPage = Math.floor(editorSelectedIndex / EDITOR_PAGE_SIZE) + 1;
  }
  hideEditorSql();
  editorSetStatus('');
  renderEditorList();
  renderEditorForm();
}

function startEditorInsert() {
  editorMode = 'insert';
  editorEditingInsertUid = '';
  editorSelectedIndex = -1;
  hideEditorSql();
  editorSetStatus(`Новая запись в таблице «${editorMeta().label}». Заполните поля и сгенерируйте INSERT.`);
  renderEditorList();
  renderEditorForm();
}

function hideEditorSql() {
  editorSql = '';
  const output = document.getElementById('container-editor-sql');
  const area = document.getElementById('sql-output-editor');
  if (output) output.classList.add('hidden');
  if (area) area.value = '';
}

function showEditorSql(sql, title) {
  editorSql = sql;
  document.getElementById('sql-output-editor').value = sql;
  document.getElementById('editor-sql-title').textContent = title || 'Сгенерированный UPDATE';
  document.getElementById('container-editor-sql').classList.remove('hidden');
}

// Элемент формы для поля: select списка, его «своё значение» или обычный input.
function editorFieldElement(col) {
  const combo = document.querySelector(`[data-editor-combo="${col}"]`);
  if (combo) {
    if (combo.value === '__custom__') {
      return document.querySelector(`[data-editor-custom="${col}"]`) || combo;
    }
    return combo;
  }
  return document.querySelector(`[data-editor-field="${col}"]`);
}

// Показывает поле «своё значение», когда в списке выбран этот пункт.
function toggleEditorCombo(select, focus) {
  const input = document.querySelector(`[data-editor-custom="${select.dataset.editorCombo}"]`);
  if (!input) return;
  const custom = select.value === '__custom__';
  input.hidden = !custom;
  if (custom && focus) input.focus();
}

// Проставляет значение поля, включая поля-списки.
function setEditorFieldValue(col, value) {
  const combo = document.querySelector(`[data-editor-combo="${col}"]`);
  if (combo) {
    const text = value == null ? '' : String(value);
    const input = document.querySelector(`[data-editor-custom="${col}"]`);
    const known = [...combo.options].some((option) => option.value === text && option.value !== '__custom__');
    combo.value = known || text === '' ? text : '__custom__';
    if (input) {
      input.hidden = combo.value !== '__custom__';
      input.value = combo.value === '__custom__' ? text : '';
    }
    return;
  }
  const el = document.querySelector(`[data-editor-field="${col}"]`);
  if (!el) return;
  if (el.type === 'checkbox') el.checked = !!value;
  else el.value = value == null ? '' : value;
}

// ===== ИМПОРТ ИЗ DISCORD =====
// Бот отдаёт карту/предмет как текст: заголовок [TAG] Название [Р] и строки
// «Ключ: значение». Парсер заполняет те же поля, что и форма, и возвращает
// предупреждения — их видно в панели импорта, а не в консоли.
const IMPORT_RARITY_ABBR = { 'О': 'Обычный', 'Н': 'Необычный', 'Р': 'Редкий', 'Э': 'Эпический', 'Л': 'Легендарный' };
const IMPORT_RARITY_WORDS = {
  'обычный': 'Обычный', 'обычная': 'Обычный', 'обычное': 'Обычный',
  'необычный': 'Необычный', 'необычная': 'Необычный', 'необычное': 'Необычный',
  'редкий': 'Редкий', 'редкая': 'Редкий', 'редкое': 'Редкий',
  'эпический': 'Эпический', 'эпическая': 'Эпический', 'эпическое': 'Эпический',
  'легендарный': 'Легендарный', 'легендарная': 'Легендарный', 'легендарное': 'Легендарный',
  'культовый': 'Культовый', 'культовая': 'Культовый', 'культовое': 'Культовый'
};
const IMPORT_ACTIVATION = {
  'моментально': 'Мгновенно', 'мгновенно': 'Мгновенно',
  'концентрация': 'Сосредоточение', 'сосредоточение': 'Сосредоточение'
};
const IMPORT_EFFECTS = {
  'без урона': 'Без Урона',
  'быстрый': 'Быстрый', 'быстрая': 'Быстрый', 'быстрое': 'Быстрый',
  'пассивный': 'Пассивный', 'пассивная': 'Пассивный', 'пассивное': 'Пассивный',
  'нелетальный': 'Нелетальный', 'нелетальная': 'Нелетальный', 'нелетальное': 'Нелетальный',
  'статусный': 'Статусный', 'статусная': 'Статусный', 'статусное': 'Статусный',
  'шок': 'Шок'
};
const IMPORT_AMPLIFY = {
  'нет': '', 'да': 'Да', 'атк': 'АТК', 'авх': 'АВХ',
  'каскад': 'Каскад', 'резонирование': 'Резонирование'
};
const IMPORT_ORG_BY_EMOJI = {
  synapsis: 'Синопсис', atsushi: 'Ацуши', hills: 'Хиллз', hounds: 'Гончие',
  blackmarket: 'Чёрный Рынок', 'black-market': 'Чёрный Рынок', black_market: 'Чёрный Рынок',
  xaction: 'Икс-Экшен', 'x-action': 'Икс-Экшен', x_action: 'Икс-Экшен',
  gra: 'ГРА', creation: 'Создание', unknown: 'Неизвестно', named: 'Именной'
};
const IMPORT_TAG_SCHOOL = {
  TR: 'Трансгрессия', IN: 'Инкарнация', AV: 'Авангард', NE: 'Нейромантия', ME: 'Медикус'
};
const IMPORT_CARD_KEYS = {
  'Параметры': 'params',
  'Тип урона': 'damage_type',
  'Дальность': 'distance',
  'Срабатывание': 'activation',
  'Эффекты': 'effects',
  'Испытание': 'test',
  'Механика': 'mechanics',
  'Механикус': 'mechanics',
  'Доступность': 'classes',
  'Усиление': 'amplify',
  'Сущность': 'essence',
  'Сотворение': 'creation',
  'Школа': 'school',
  'Редкость': 'rarity',
  'Купить': 'price_tali',
  'Продать': 'sell',
  'Кронос': 'kronos'
};
const IMPORT_TITLE_RE = /^\s*((?::[A-Za-z0-9_+-]+:)*)\s*\[([^\]]+)\]\s+(.+?)\s+\[([А-ЯЁ])\]\s*$/u;

const importNormalize = (value) => String(value ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
const importStripEmoji = (value) => String(value ?? '').replace(/:[A-Za-z0-9_+-]+:/g, '').trim();
const importNumber = (value) => {
  const match = String(value ?? '').match(/-?\d+/);
  return match ? Number(match[0]) : null;
};
const importCurrency = (value) => {
  const text = String(value ?? '');
  if (/:tali:/i.test(text)) return 'tali';
  if (/:cronocredits:/i.test(text)) return 'credits';
  return '';
};
const importList = (value, aliases) => {
  const text = String(value ?? '').trim();
  if (!text) return [];
  return text.split(/[;,]/).map((item) => item.trim()).filter(Boolean)
    .map((item) => {
      const key = importNormalize(item);
      return aliases && Object.prototype.hasOwnProperty.call(aliases, key) ? aliases[key] : item;
    })
    .filter((item) => item !== '');
};

function importRarity(value, abbr) {
  let text = importStripEmoji(value);
  const iconic = /(^|\s)к\.?$/i.test(text);
  text = text.replace(/(^|\s)к\.?$/i, '').trim();
  const key = importNormalize(text);
  const rarity = IMPORT_RARITY_WORDS[key] || IMPORT_RARITY_ABBR[String(abbr || '').toUpperCase()] || text;
  return { rarity, iconic };
}

function splitImportBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(IMPORT_TITLE_RE);
    if (match) {
      current = { prefix: match[1] || '', tag: match[2].trim(), name: match[3].trim(), abbr: match[4], lines: [] };
      blocks.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return blocks;
}

// Если шапка не распознана, всё равно даём черновик: тег, название (и категория
// у предмета) остаются пустыми — их вписывают руками, остальное разбираем по
// строкам. Первую строку-шапку выбрасываем, чтобы она не попала в описание.
function importDraftBlock(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length && /\[[^\]]+\]/.test(lines[0]) && !lines[0].includes(':')) lines.shift();
  return { prefix: '', tag: '', name: '', abbr: '', lines };
}

function parseDiscordCardBlock(block) {
  const warnings = [];
  const raw = {};
  let lastKey = '';
  let consumable = false;
  let iconicMarker = false;

  for (const line of block.lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (lastKey === 'mechanics' && raw[lastKey]) raw[lastKey] += '\n';
      continue;
    }
    if (/^расходует(ся|мая)$/i.test(trimmed) || /^расходуемая\s*:\s*(да|true|1)$/i.test(trimmed)) {
      consumable = true;
      lastKey = '';
      continue;
    }
    if (/^не\s+расходует(ся|мая)$/i.test(trimmed)) {
      consumable = false;
      lastKey = '';
      continue;
    }
    if (/^культов(ая|ый|ое)$/i.test(trimmed) || /^культовая\s*:\s*(да|true|1)$/i.test(trimmed)) {
      iconicMarker = true;
      lastKey = '';
      continue;
    }
    const match = trimmed.match(/^([^:]+):\s*(.*)$/);
    const key = match ? IMPORT_CARD_KEYS[match[1].trim()] : '';
    if (key) {
      lastKey = key;
      raw[key] = match[2].trim();
    } else if (lastKey) {
      raw[lastKey] = raw[lastKey] ? `${raw[lastKey]}\n${trimmed}` : trimmed;
    } else {
      warnings.push(`Неизвестная строка: «${trimmed}».`);
    }
  }

  const rarity = importRarity(raw.rarity, block.abbr);
  const tag = block.tag.toUpperCase();
  const school = raw.school || IMPORT_TAG_SCHOOL[tag] || '';
  const classes = importList(raw.classes);
  const activation = importList(raw.activation, IMPORT_ACTIVATION);
  const effects = importList(raw.effects, IMPORT_EFFECTS);
  const amplify = importList(raw.amplify, IMPORT_AMPLIFY);
  let priceTali = importNumber(raw.price_tali) ?? 0;
  const priceCurrency = importCurrency(raw.price_tali);
  if (priceCurrency === 'credits') {
    priceTali = Math.round(priceTali / 10);
    warnings.push('Цена была в кредитах — пересчитана в тали (/10).');
  }
  const sell = importNumber(raw.sell);
  if (sell != null && sell !== Math.round(priceTali * 0.05)) {
    warnings.push(`«Продать: ${sell}» не совпадает с 5% от цены (${Math.round(priceTali * 0.05)}).`);
  }
  if (!raw.rarity) {
    warnings.push(block.abbr
      ? `Редкость не найдена — взята из заголовка [${block.abbr}].`
      : 'Редкость не найдена — оставлен «Обычный».');
  }
  if (!raw.school) {
    warnings.push(IMPORT_TAG_SCHOOL[tag]
      ? 'Школа не найдена — подставлена по тегу.'
      : 'Школа не найдена — выберите вручную.');
  }
  if (!classes.length) warnings.push('Доступность (классы) не найдена — выберите вручную.');
  if (!raw.creation) warnings.push('Сотворение не найдено — оставлен «Базис».');
  if (!raw.price_tali) warnings.push('Цена не найдена — оставлен 0.');
  if (raw.kronos == null) warnings.push('Кронос в копировании не пишется — заполните вручную.');

  return {
    kind: 'cards',
    tag,
    name: block.name,
    rarity: rarity.rarity,
    classes,
    school,
    essence: raw.essence || null,
    params: raw.params || '',
    damage_type: raw.damage_type || null,
    distance: raw.distance || null,
    activation,
    effects,
    test: raw.test || null,
    mechanics: (raw.mechanics || '').trim(),
    amplify,
    consumable,
    kronos: importNumber(raw.kronos) ?? 0,
    price_tali: priceTali,
    creation: raw.creation || 'Базис',
    iconic: rarity.iconic || iconicMarker,
    props: {},
    warnings
  };
}

function parseDiscordItemBlock(block, hints = {}) {
  const warnings = [];
  const lines = block.lines;
  const rarityIndex = lines.findIndex((line) => /^Редкость\s*:/i.test(line.trim()));
  const descriptionLines = (rarityIndex >= 0 ? lines.slice(0, rarityIndex) : lines).slice();
  while (descriptionLines.length && !descriptionLines[0].trim()) descriptionLines.shift();
  while (descriptionLines.length && !descriptionLines[descriptionLines.length - 1].trim()) descriptionLines.pop();
  const description = descriptionLines.join('\n').replace(/\s+$/, '');
  const tail = {};
  for (const line of (rarityIndex >= 0 ? lines.slice(rarityIndex) : [])) {
    const match = line.trim().match(/^([^:]+):\s*(.*)$/);
    if (match) tail[match[1].trim()] = match[2].trim();
  }
  const rarity = importRarity(tail['Редкость'], block.abbr);
  const prefixNames = (block.prefix.match(/:([A-Za-z0-9_+-]+):/g) || [])
    .map((item) => importNormalize(item.replace(/:/g, '')));
  const knownPrefix = prefixNames.find((item) => IMPORT_ORG_BY_EMOJI[item]);
  const organization = knownPrefix ? IMPORT_ORG_BY_EMOJI[knownPrefix] : 'Общедоступно';
  if (prefixNames.length && !knownPrefix) {
    warnings.push(`Неизвестная организация в префиксе ${block.prefix} — оставлено «Общедоступно».`);
  }
  let cost = importNumber(tail['Купить']) ?? 0;
  const currency = importCurrency(tail['Купить']);
  if (currency === 'tali') {
    cost *= 10;
    warnings.push('Цена была в тали — пересчитана в кредиты (×10).');
  }
  const sell = importNumber(tail['Продать']);
  let sellPrice = null;
  if (sell != null && sell !== Math.round(cost * 0.05)) {
    sellPrice = sell;
    warnings.push(`«Продать: ${sell}» не совпадает с 5% от цены (${Math.round(cost * 0.05)}) — сохранено явно.`);
  }
  const category = (hints.categoryByTag && hints.categoryByTag[block.tag]) || '';
  const ambiguous = (hints.ambiguousByTag && hints.ambiguousByTag[block.tag]) || [];
  if (ambiguous.length > 1) {
    warnings.push(`Тег ${block.tag} встречается в категориях: ${ambiguous.join(', ')} — проверьте категорию.`);
  }
  if (!category) {
    warnings.push(block.tag
      ? `Категория для тега ${block.tag} не найдена — выберите вручную.`
      : 'Категория не найдена — выберите вручную.');
  }
  if (!tail['Редкость']) {
    warnings.push(block.abbr
      ? `Редкость не найдена — взята из заголовка [${block.abbr}].`
      : 'Редкость не найдена — оставлен «Обычный».');
  }
  if (!tail['Купить']) warnings.push('Цена не найдена — оставлен 0.');

  return {
    kind: 'items',
    tag: block.tag,
    name: block.name,
    description,
    cost,
    category,
    rarity: rarity.rarity,
    iconic: rarity.iconic || rarity.rarity === 'Культовый',
    organization,
    sell_price: sellPrice,
    issue: null,
    props: {},
    warnings
  };
}

function parseDiscordCards(text) {
  return splitImportBlocks(text).map(parseDiscordCardBlock);
}

function parseDiscordItems(text, hints = {}) {
  return splitImportBlocks(text).map((block) => parseDiscordItemBlock(block, hints));
}

// Черновик, когда шапку не удалось разобрать: тег, название (и категория
// у предмета) пустые, остальные строки разбираются как обычно.
function draftDiscordImport(text, kind, hints = {}) {
  const block = importDraftBlock(text);
  const row = kind === 'cards'
    ? parseDiscordCardBlock(block)
    : parseDiscordItemBlock(block, hints);
  row.tag = '';
  row.name = '';
  if (kind === 'items') row.category = '';
  row.rarity = row.rarity || 'Обычный';
  const missing = kind === 'items' ? 'тег, название и категорию' : 'тег и название';
  row.warnings = [`Заголовок не распознан — заполните ${missing} вручную.`, ...(row.warnings || [])];
  return row;
}

function renderEditorImport() {
  const panel = document.getElementById('editor-import');
  if (!panel) return;
  const labels = { cards: 'Карты', items: 'Предметы' };
  const supported = editorTable === 'cards' || editorTable === 'items';
  panel.classList.toggle('hidden', !supported);
  if (!supported) return;
  const title = document.getElementById('editor-import-title');
  if (title) title.textContent = `Импорт из Discord · ${labels[editorTable]}`;
  const textarea = document.getElementById('editor-import-text');
  if (textarea) {
    textarea.placeholder = editorTable === 'cards'
      ? '[ME] Название [Л]\nПараметры: ...\n...\nРедкость: :orange_circle: Легендарный\nКупить: :tali:6480\nПродать: :tali:324'
      : ':Synapsis:[Bs] Название [Э]\nЭффекты: ...\n\nУникальный эффект: ...\nРедкость: :purple_circle: Эпический К\nКупить: :cronocredits:0\nПродать: :cronocredits:0';
  }
}

function editorImportSetStatus(message, isError) {
  const el = document.getElementById('editor-import-status');
  if (!el) return;
  el.textContent = message || '';
  el.classList.toggle('error', !!isError);
}

function renderEditorImportWarnings(warnings) {
  const el = document.getElementById('editor-import-warnings');
  if (!el) return;
  const list = Array.isArray(warnings) ? warnings : [];
  el.innerHTML = list.length
    ? `<ul>${list.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`
    : '';
}

function editorImportWarnings(parsed) {
  return parsed.flatMap((item) => {
    const prefix = String(item.name || '').trim();
    return (item.warnings || []).map((warning) => (prefix ? `${prefix}: ${warning}` : warning));
  });
}

function resetEditorImport() {
  const textarea = document.getElementById('editor-import-text');
  if (textarea) textarea.value = '';
  renderEditorImportWarnings([]);
  editorImportSetStatus('');
}

// Категория предмета по тегу: в снимке тег часто однозначен (Bs → Имплант),
// но у Cn/A/S бывает несколько категорий. Тогда подставляем частую и предупреждаем.
function itemCategoryHints() {
  const categoryByTag = {};
  const ambiguousByTag = {};
  const seen = {};
  for (const row of editorRows) {
    if (!row || !row.tag || !row.category) continue;
    (seen[row.tag] ||= {});
    seen[row.tag][row.category] = (seen[row.tag][row.category] || 0) + 1;
  }
  for (const [tag, categories] of Object.entries(seen)) {
    const sorted = Object.entries(categories).sort((a, b) => b[1] - a[1]);
    categoryByTag[tag] = sorted[0][0];
    if (sorted.length > 1) ambiguousByTag[tag] = sorted.map(([category]) => category);
  }
  return { categoryByTag, ambiguousByTag };
}

function parseEditorImport() {
  const textarea = document.getElementById('editor-import-text');
  const text = textarea ? textarea.value : '';
  if (!text.trim()) {
    editorImportSetStatus('Вставьте текст карты или предмета из Discord.', true);
    return [];
  }
  if (editorTable === 'cards') {
    const parsed = parseDiscordCards(text);
    if (!parsed.length) return [draftDiscordImport(text, 'cards')];
    return parsed;
  }
  if (editorTable === 'items') {
    const parsed = parseDiscordItems(text, itemCategoryHints());
    if (!parsed.length) return [draftDiscordImport(text, 'items', itemCategoryHints())];
    return parsed;
  }
  editorImportSetStatus('Импорт доступен только для карт и предметов.', true);
  return [];
}

function applyParsedEditorRow(row) {
  const meta = editorMeta();
  for (const col of editorFormColumns(meta, 'insert')) {
    if (col === meta.pk) continue;
    if (!(col in row)) continue;
    const type = meta.types[col] || 'text';
    let value = row[col];
    if (type === 'text[]') value = Array.isArray(value) ? value.join('\n') : '';
    else if (type === 'jsonb') value = value == null ? '' : JSON.stringify(value, null, 2);
    else if (type === 'bool') value = !!value;
    else if (type === 'int' || type === 'numeric') value = value == null ? '' : String(value);
    else value = value == null ? 'NULL' : String(value);
    setEditorFieldValue(col, value);
  }
}

function applyEditorImportToForm() {
  const parsed = parseEditorImport();
  if (!parsed.length) return;
  const first = parsed[0];
  startEditorInsert();
  applyParsedEditorRow(first);
  renderEditorImportWarnings(first.warnings || []);
  const extra = parsed.length > 1
    ? ` Распознано ${parsed.length} записей: в форму попала первая; остальные — кнопкой «Всё в пакет».`
    : '';
  const head = first.name
    ? `Распознано: «${first.name}».`
    : `Заголовок не распознан — заполните ${first.kind === 'items' ? 'тег, название и категорию' : 'тег и название'} вручную.`;
  editorImportSetStatus(`${head} Проверьте поля.${extra}`, false);
}

function buildParsedInsertResult(row) {
  const meta = editorMeta();
  const values = {};
  const rawValues = {};
  for (const col of editorFormColumns(meta, 'insert')) {
    if (col === meta.pk) continue;
    if (!(col in row)) continue;
    const type = meta.types[col] || 'text';
    let value = row[col];
    if (type === 'text[]') value = Array.isArray(value) ? value : [];
    else if (type === 'jsonb') value = value == null ? {} : value;
    else if (type === 'bool') value = !!value;
    else if (type === 'int' || type === 'numeric') value = value == null ? null : value;
    if (col === 'category' && value === '') continue;
    values[col] = value;
    rawValues[col] = type === 'bool'
      ? !!value
      : value == null
        ? (type === 'text' ? 'NULL' : '')
        : editorDisplay(value, type);
  }
  return {
    meta,
    columns: Object.keys(values),
    values,
    rawValues,
    sql: '',
    label: row.name || 'Новая запись'
  };
}

function addEditorImportToBatch() {
  const parsed = parseEditorImport();
  if (!parsed.length) return;
  const missingName = parsed.filter((item) => !String(item.name || '').trim());
  const missingCategory = parsed.filter((item) => item.kind === 'items' && !item.category);
  if (missingName.length || missingCategory.length) {
    const missing = [...new Set([...missingName, ...missingCategory])];
    renderEditorImportWarnings(editorImportWarnings(missing));
    const fields = [];
    if (missingName.length) fields.push('название');
    if (missingCategory.length) fields.push('категорию');
    editorImportSetStatus(`Не добавлено: заполните ${fields.join(' и ')}. Разберите в форму и впишите вручную.`, true);
    return;
  }
  let added = 0;
  for (const item of parsed) {
    const result = buildParsedInsertResult(item);
    if (!result.columns.length) continue;
    editorBatch.push(buildEditorInsertEntry(result));
    added++;
  }
  if (!added) {
    editorImportSetStatus('Нечего добавлять: не удалось собрать поля.', true);
    return;
  }
  saveCache();
  hideEditorSql();
  renderEditorBatch();
  renderEditorImportWarnings(editorImportWarnings(parsed));
  editorImportSetStatus(`В пакет добавлено: ${added}.${editorTable === 'cards' ? ' Кронос в пакете равен 0 — откройте запись и заполните.' : ''}`, false);
}

function duplicateEditorRow() {
  const row = editorRows[editorSelectedIndex];
  if (!row) {
    editorSetStatus('Сначала выберите запись.', true);
    return;
  }
  const label = editorRowIdentity(row, editorMeta());
  startEditorInsert();
  applyParsedEditorRow(row);
  editorSetStatus(`Копия «${label}». Измените название и редкость, затем сгенерируйте INSERT.`);
}

// Собирает изменённые поля выбранной записи: SQL-фрагменты и значения формы.
function collectEditorChanges() {
  const meta = editorMeta();
  const row = editorRows[editorSelectedIndex];
  if (!row) return { error: 'Сначала выберите запись.' };

  const sets = [];
  const changed = [];
  const values = {};
  for (const col of meta.columns) {
    const el = editorFieldElement(col);
    if (!el) continue;
    const type = meta.types[col] || 'text';
    let value;
    try {
      value = readEditorValue(el, type);
    } catch (err) {
      return { error: `Поле «${EDIT_LABELS[col] || col}»: ${err.message}` };
    }
    if (editorCanonical(value, type) !== editorCanonical(row[col], type)) {
      sets.push({ col, sql: sqlLiteral(value, type) });
      changed.push(col);
      values[col] = type === 'bool' ? !!el.checked : el.value;
    }
  }
  return { meta, row, sets, changed, values };
}

// Собирает все поля новой записи для INSERT.
function collectEditorInsert() {
  const meta = editorMeta();
  const columns = editorFormColumns(meta, 'insert');
  const required = editorRequiredFields(meta);
  const values = {};
  const rawValues = {};
  const missing = [];

  for (const col of columns) {
    const el = editorFieldElement(col);
    if (!el) continue;
    const type = meta.types[col] || 'text';
    const label = EDIT_LABELS[col] || col;
    let value;
    try {
      value = readEditorValue(el, type);
    } catch (err) {
      return { error: `Поле «${label}»: ${err.message}` };
    }

    const optionalPk = col === meta.pk && !meta.insertPk;
    if (optionalPk && String(el.value).trim() === '') continue;

    if (required.has(col)) {
      const empty = value == null
        || (typeof value === 'string' && value.trim() === '')
        || (Array.isArray(value) && value.length === 0);
      if (empty) {
        missing.push(label);
        continue;
      }
    }

    values[col] = value;
    rawValues[col] = type === 'bool' ? !!el.checked : el.value;
  }

  if (missing.length) return { error: `Заполните обязательные поля: ${missing.join(', ')}.` };
  const cols = Object.keys(values);
  if (!cols.length) return { error: 'Нет данных для INSERT.' };

  const sql = `insert into ${editorTable} (${cols.map(sqlIdent).join(', ')})\nvalues (${cols.map((col) => sqlLiteral(values[col], meta.types[col] || 'text')).join(', ')});`;
  const label = values.name || values.full_name || values.key || values.tag || values.level || values[meta.pk] || 'Новая запись';
  return { meta, columns: cols, values, rawValues, sql, label: String(label) };
}

function normalizeEditorBatchEntry(entry) {
  const tableMeta = editorTableMeta(entry.table);
  if (entry.kind === 'insert') {
    const insertColumns = Array.isArray(entry.insertColumns) ? entry.insertColumns.filter((col) => typeof col === 'string') : [];
    const insertValues = entry.insertValues && typeof entry.insertValues === 'object' ? entry.insertValues : {};
    return {
      ...entry,
      kind: 'insert',
      sets: [],
      insertColumns,
      insertValues,
      changed: insertColumns,
      values: entry.values && typeof entry.values === 'object' ? entry.values : {},
      pkValue: '',
      tableLabel: entry.tableLabel || (tableMeta ? tableMeta.label : entry.table),
      label: entry.label || 'Новая запись'
    };
  }

  const sets = Array.isArray(entry.sets) ? entry.sets.filter((set) => set && set.col && typeof set.sql === 'string') : [];
  const kind = entry.kind === 'delete' ? 'delete' : 'update';
  const pkValue = entry.pkValue != null ? String(entry.pkValue) : '';
  return {
    ...entry,
    kind,
    sets: kind === 'delete' ? [] : sets,
    changed: kind === 'delete' ? [] : sets.map((set) => set.col),
    values: entry.values && typeof entry.values === 'object' ? entry.values : {},
    pkValue,
    tableLabel: entry.tableLabel || (tableMeta ? tableMeta.label : entry.table),
    label: entry.label || pkValue || entry.pk,
    pkLiteral: entry.pkLiteral || sqlLiteral(pkValue, 'text')
  };
}

function buildEditorBatchEntry(result) {
  const pkValue = result.row[result.meta.pk];
  return {
    uid: `${editorTable}:${String(pkValue)}`,
    kind: 'update',
    table: editorTable,
    tableLabel: result.meta.label,
    pk: result.meta.pk,
    pkValue: String(pkValue ?? ''),
    pkLiteral: typeof pkValue === 'number' ? String(pkValue) : sqlLiteral(pkValue, 'text'),
    label: editorRowIdentity(result.row, result.meta),
    sets: result.sets,
    values: result.values,
    changed: result.changed
  };
}

function buildEditorInsertEntry(result) {
  return {
    uid: `insert:${editorTable}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    kind: 'insert',
    table: editorTable,
    tableLabel: result.meta.label,
    pk: result.meta.pk,
    pkValue: '',
    pkLiteral: '',
    label: result.label,
    sets: [],
    insertColumns: result.columns,
    insertValues: result.values,
    values: result.rawValues,
    changed: result.columns
  };
}

function buildEditorDeleteEntry(row, meta) {
  const pkValue = row[meta.pk];
  return {
    uid: `${editorTable}:${String(pkValue)}`,
    kind: 'delete',
    table: editorTable,
    tableLabel: meta.label,
    pk: meta.pk,
    pkValue: String(pkValue ?? ''),
    pkLiteral: typeof pkValue === 'number' ? String(pkValue) : sqlLiteral(pkValue, 'text'),
    label: editorRowIdentity(row, meta),
    sets: [],
    values: {},
    changed: []
  };
}

function editorBatchStatement(entry) {
  if (entry.kind === 'insert') {
    const tableMeta = editorTableMeta(entry.table);
    const tableTypes = (tableMeta && tableMeta.types) || {};
    const cols = entry.insertColumns.map(sqlIdent).join(', ');
    const vals = entry.insertColumns
      .map((col) => sqlLiteral(entry.insertValues[col], tableTypes[col] || 'text'))
      .join(', ');
    return `insert into ${entry.table} (${cols})\nvalues (${vals});`;
  }
  if (entry.kind === 'delete') {
    return `delete from ${entry.table}\nwhere ${sqlIdent(entry.pk)} = ${entry.pkLiteral};`;
  }
  const sets = entry.sets.map((set) => `  ${sqlIdent(set.col)} = ${set.sql}`).join(',\n');
  return `update ${entry.table} set\n${sets}\nwhere ${sqlIdent(entry.pk)} = ${entry.pkLiteral};`;
}

function currentEditorUid() {
  const row = editorRows[editorSelectedIndex];
  if (!row) return '';
  return `${editorTable}:${String(row[editorMeta().pk])}`;
}

function renderEditorBatch() {
  const has = editorBatch.length > 0;
  const btnGen = document.getElementById('btn-editor-generate-batch');
  const btnClr = document.getElementById('btn-editor-clear-batch');
  const badge = document.getElementById('badge-editor-batch');
  const container = document.getElementById('container-editor-batch');
  const list = document.getElementById('list-editor-batch');
  if (!btnGen || !btnClr || !badge || !container || !list) return;

  badge.textContent = `📦 В пакете: ${editorRecordsLabel(editorBatch.length)}`;
  btnGen.disabled = !has;
  btnClr.disabled = !has;
  container.classList.toggle('hidden', !has);

  if (!has) {
    list.innerHTML = '';
    return;
  }

  const activeUid = currentEditorUid();
  list.innerHTML = editorBatch.map((entry, index) => {
    const isInsert = entry.kind === 'insert';
    const isDelete = entry.kind === 'delete';
    const fields = isDelete ? 'удаление записи' : entry.changed.map((col) => EDIT_LABELS[col] || col).join(', ');
    const editing = entry.uid === activeUid;
    const where = isInsert ? 'новая запись' : `${entry.pk} = ${entry.pkValue}`;
    const tag = isInsert
      ? '<span class="tag-insert">INSERT</span>'
      : isDelete
        ? '<span class="tag-delete">DELETE</span>'
        : '<span class="tag-update">UPDATE</span>';
    return `<div class="batch-item-card${editing ? ' editing' : ''}" data-editor-batch-open="${index}" role="button" tabindex="0">
        <div class="card-info">
          <div class="card-title">
            <span>${escapeHtml(entry.label)}</span>
            ${tag}
            ${editing ? '<span class="tag-editing">Открыта</span>' : ''}
          </div>
          <div class="card-sub"><span>${escapeHtml(entry.tableLabel)}</span> • <span>${escapeHtml(where)}</span></div>
          <div class="card-mono-tag">${escapeHtml(fields)}</div>
        </div>
        <button type="button" class="btn-remove-item" data-editor-batch-remove="${index}" title="Удалить из пакета">
          <svg class="icon-svg" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>`;
  }).join('');
}

function generateEditorUpdate() {
  const result = collectEditorChanges();
  if (result.error) {
    editorSetStatus(result.error, true);
    return;
  }
  if (!result.sets.length) {
    hideEditorSql();
    editorSetStatus('Нет изменений: все поля совпадают с загруженной записью.');
    return;
  }

  const entry = buildEditorBatchEntry(result);
  const sql = `-- ${entry.tableLabel}: ${entry.label}\n-- Изменённых полей: ${result.changed.length}\n${editorBatchStatement(entry)}\n`;
  showEditorSql(sql, 'Сгенерированный UPDATE');
  editorSetStatus(`Готово: изменённых полей — ${result.changed.length}. UPDATE ниже.`);
  document.getElementById('container-editor-sql').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function generateEditorInsert() {
  const result = collectEditorInsert();
  if (result.error) {
    editorSetStatus(result.error, true);
    return;
  }

  const entry = buildEditorInsertEntry(result);
  const sql = `-- ${entry.tableLabel}: новая запись\n-- Колонок: ${result.columns.length}\n${editorBatchStatement(entry)}\n`;
  showEditorSql(sql, 'Сгенерированный INSERT');
  editorSetStatus(`Готово: INSERT в «${entry.tableLabel}».`);
  document.getElementById('container-editor-sql').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function generateEditorSql() {
  if (editorMode === 'insert') generateEditorInsert();
  else generateEditorUpdate();
}

function addEditorToBatch() {
  if (editorMode === 'insert') {
    const result = collectEditorInsert();
    if (result.error) {
      editorSetStatus(result.error, true);
      return;
    }
    const entry = buildEditorInsertEntry(result);
    const existing = editorEditingInsertUid
      ? editorBatch.findIndex((item) => item.uid === editorEditingInsertUid)
      : -1;
    const replaced = existing >= 0;
    if (replaced) {
      entry.uid = editorEditingInsertUid;
      editorBatch[existing] = entry;
    } else {
      editorBatch.push(entry);
    }
    saveCache();
    hideEditorSql();
    renderEditorBatch();
    editorSetStatus(replaced
      ? `Обновлено в пакете: INSERT «${entry.label}». Всего: ${editorRecordsLabel(editorBatch.length)}.`
      : `Добавлено в пакет: INSERT «${entry.label}». Всего: ${editorRecordsLabel(editorBatch.length)}. Значения сохранены — измените название и добавьте следующую запись.`);
    return;
  }

  const result = collectEditorChanges();
  if (result.error) {
    editorSetStatus(result.error, true);
    return;
  }
  if (!result.sets.length) {
    editorSetStatus('Нет изменений: нечего добавлять в пакет.');
    return;
  }

  const entry = buildEditorBatchEntry(result);
  const existing = editorBatch.findIndex((item) => item.uid === entry.uid);
  const replaced = existing >= 0;
  if (replaced) editorBatch[existing] = entry;
  else editorBatch.push(entry);

  saveCache();
  hideEditorSql();
  renderEditorBatch();
  editorSetStatus(`${replaced ? 'Обновлено в пакете' : 'Добавлено в пакет'}: «${entry.label}». Всего: ${editorRecordsLabel(editorBatch.length)}.`);
}

// Добавляет DELETE выбранной записи. Повторное действие по той же записи
// заменяет прошлую запись пакета (UPDATE или DELETE).
function addEditorToBatchDelete() {
  const meta = editorMeta();
  const row = editorRows[editorSelectedIndex];
  if (!row) {
    editorSetStatus('Сначала выберите запись.', true);
    return;
  }

  const entry = buildEditorDeleteEntry(row, meta);
  const existing = editorBatch.findIndex((item) => item.uid === entry.uid);
  const replaced = existing >= 0;
  if (replaced) editorBatch[existing] = entry;
  else editorBatch.push(entry);

  saveCache();
  hideEditorSql();
  renderEditorBatch();
  editorSetStatus(`${replaced ? 'Обновлено в пакете' : 'Добавлено в пакет'}: DELETE «${entry.label}». Всего: ${editorRecordsLabel(editorBatch.length)}.`);
}

function removeEditorBatchItem(index) {
  if (!Number.isInteger(index) || !editorBatch[index]) return;
  const [removed] = editorBatch.splice(index, 1);
  saveCache();
  hideEditorSql();
  renderEditorBatch();
  editorSetStatus(`Удалено из пакета: «${removed.label}». Осталось: ${editorRecordsLabel(editorBatch.length)}.`);
}

function clearEditorBatch() {
  editorBatch = [];
  saveCache();
  hideEditorSql();
  renderEditorBatch();
  editorSetStatus('Пакет очищен.');
}

function generateEditorBatchSql() {
  if (!editorBatch.length) {
    hideEditorSql();
    editorSetStatus('Пакет пуст: сначала добавьте записи.', true);
    return;
  }
  const statements = editorBatch.map((entry, index) => `-- ${index + 1}. ${entry.tableLabel}: ${entry.label}\n${editorBatchStatement(entry)}`);
  const sql = `begin;\n\n${statements.join('\n\n')}\n\ncommit;\n`;
  showEditorSql(sql, `Пакетный SQL · ${editorRecordsLabel(editorBatch.length)}`);
  editorSetStatus(`Пакетный SQL: ${editorRecordsLabel(editorBatch.length)} в одной транзакции.`);
  document.getElementById('container-editor-sql').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function openEditorBatchItem(index) {
  const entry = editorBatch[index];
  if (!entry) return;

  editorSearch = '';
  const search = document.getElementById('editor-search');
  if (search) search.value = '';

  if (editorTable !== entry.table || (!editorRows.length && entry.kind !== 'insert')) {
    await ensureEditorTableMeta(entry.table);
    editorTable = entry.table;
    renderEditorTableSelect();
    await loadEditorTable();
  }

  if (entry.kind === 'insert') {
    startEditorInsert();
    editorEditingInsertUid = entry.uid;
    for (const [col, value] of Object.entries(entry.values || {})) {
      setEditorFieldValue(col, value);
    }
    editorSetStatus(`Открыта запись из пакета: INSERT «${entry.label}». Повторное добавление обновит её.`);
    return;
  }

  const meta = editorMeta();
  const rowIndex = editorRows.findIndex((row) => `${editorTable}:${String(row[meta.pk])}` === entry.uid);
  if (rowIndex < 0) {
    editorSetStatus('Запись из пакета не найдена в загруженной таблице.', true);
    return;
  }

  if (entry.kind === 'delete') {
    selectEditorRow(rowIndex);
    editorSetStatus(`Запись из пакета: DELETE «${entry.label}». «Добавить в пакет» заменит удаление на UPDATE.`);
    return;
  }

  selectEditorRow(rowIndex);
  for (const [col, value] of Object.entries(entry.values || {})) {
    setEditorFieldValue(col, value);
  }
  editorSetStatus(`Открыта запись из пакета: «${entry.label}». Изменённых полей — ${entry.changed.length}.`);
}

function editorSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function editorAbortError() {
  const err = new Error('загрузка отменена');
  err.name = 'AbortError';
  return err;
}

function supabaseRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function supabaseRetryAfterMs(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function supabaseRetryDelay(attempt, err) {
  if (err && err.retryAfterMs) return Math.min(err.retryAfterMs, 10000);
  const base = SUPABASE_RETRY_BASE_MS * 2 ** (attempt - 1);
  return Math.round(base + Math.random() * base * 0.5);
}

// Одна попытка запроса с таймаутом и поддержкой внешней отмены.
async function supabaseRequestOnce(url, outerSignal) {
  const controller = new AbortController();
  const abortFromOuter = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) throw editorAbortError();
    outerSignal.addEventListener('abort', abortFromOuter, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), SUPABASE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    if (!res.ok) {
      const err = new Error(`Supabase ${res.status} ${res.statusText || ''}`.trim());
      err.status = res.status;
      err.retryable = supabaseRetryableStatus(res.status);
      err.retryAfterMs = supabaseRetryAfterMs(res.headers.get('Retry-After'));
      throw err;
    }
    let data;
    try {
      data = await res.json();
    } catch (parseErr) {
      if (outerSignal && outerSignal.aborted) throw editorAbortError();
      const err = new Error('ответ Supabase оборван или повреждён');
      err.retryable = true;
      throw err;
    }
    if (!Array.isArray(data)) {
      const err = new Error('неожиданный ответ Supabase');
      err.retryable = true;
      throw err;
    }
    return data;
  } catch (err) {
    if (outerSignal && outerSignal.aborted) throw editorAbortError();
    if (controller.signal.aborted) {
      const timeoutErr = new Error(`Supabase не ответил за ${Math.round(SUPABASE_TIMEOUT_MS / 1000)} с`);
      timeoutErr.retryable = true;
      throw timeoutErr;
    }
    if (err && err.name === 'TypeError') {
      const netErr = new Error(`нет связи с Supabase (${err.message})`);
      netErr.retryable = true;
      netErr.cause = err;
      throw netErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', abortFromOuter);
  }
}

// Запрос с повторами: сеть, таймауты, 408/425/429 и 5xx считаются
// временными. Остальные 4xx (например, неверный ключ) не повторяются.
async function supabaseRequest(url, signal, onRetry) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error('браузер в офлайн-режиме');
    offlineErr.retryable = false;
    throw offlineErr;
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= SUPABASE_ATTEMPTS; attempt += 1) {
    if (signal && signal.aborted) throw editorAbortError();
    try {
      return await supabaseRequestOnce(url, signal);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      lastErr = err;
      if ((err && err.retryable === false) || attempt >= SUPABASE_ATTEMPTS) break;
      const delay = supabaseRetryDelay(attempt, err);
      if (onRetry) onRetry({ attempt, attempts: SUPABASE_ATTEMPTS, delay, error: err });
      await editorSleep(delay);
    }
  }
  throw lastErr;
}

// Читает таблицу целиком: PostgREST ограничивает ответ 1000 строками,
// поэтому страницы запрашиваются по offset, пока не кончится таблица.
async function fetchEditorSupabase(meta, tableKey, options = {}) {
  const signal = options.signal;
  const onRetry = options.onRetry;
  const rows = [];
  for (let page = 0; page < SUPABASE_MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      select: '*',
      order: `${meta.order}.asc`,
      limit: String(SUPABASE_PAGE_SIZE),
      offset: String(page * SUPABASE_PAGE_SIZE)
    });
    const chunk = await supabaseRequest(
      `${SUPABASE_REST}/${tableKey}?${query.toString()}`,
      signal,
      onRetry
    );
    rows.push(...chunk);
    if (chunk.length < SUPABASE_PAGE_SIZE) return rows;
  }
  throw new Error('Supabase не отдал таблицу целиком (слишком много страниц)');
}

// Снимок data.json целиком: он же служит списком таблиц. force перечитывает
// файл (например, при возврате на вкладку), иначе используется одна загрузка.
function fetchEditorSnapshotData(force) {
  if (force) editorSnapshotPromise = null;
  if (!editorSnapshotPromise) {
    editorSnapshotPromise = fetch('../data/data.json', { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`data.json ${res.status} ${res.statusText}`);
        return res.json();
      })
      .catch((err) => {
        editorSnapshotPromise = null;
        throw err;
      });
  }
  return editorSnapshotPromise;
}

async function fetchEditorSnapshot(tableKey) {
  const data = await fetchEditorSnapshotData();
  const rows = data[tableKey];
  if (!Array.isArray(rows)) throw new Error(`в data.json нет таблицы ${tableKey}`);
  return rows.slice();
}

// Статус после загрузки таблицы: в режиме новой записи напоминаем про INSERT.
function editorLoadStatus(text, isError) {
  const hint = editorMode === 'insert'
    ? ` Новая запись в «${editorMeta().label}»: заполните поля и сгенерируйте INSERT.`
    : '';
  editorSetStatus(text + hint, isError);
}

async function loadEditorTable(options = {}) {
  const source = editorSource;
  const tableKey = editorTable;
  let meta = editorTableMeta(tableKey);
  if (!meta) meta = await ensureEditorTableMeta(tableKey);
  if (!meta) {
    editorRows = [];
    editorSelectedIndex = -1;
    renderEditorList();
    renderEditorForm();
    editorSetStatus(`Неизвестная таблица: ${tableKey}.`, true);
    return;
  }
  const force = !!options.force;
  const cacheKey = `${source}:${tableKey}`;
  const cached = editorCache[cacheKey];
  const loadBtn = document.getElementById('btn-editor-load');
  const token = ++editorLoadToken;
  editorPage = 1;

  // Новая загрузка отменяет предыдущую, чтобы ответы не обгоняли друг друга.
  if (editorLoadAbort) {
    editorLoadAbort.abort();
    editorLoadAbort = null;
  }

  if (!force && cached && Date.now() - (cached.at || 0) < EDITOR_CACHE_TTL_MS) {
    loadBtn.disabled = false;
    editorRows = cached.rows;
    syncEditorDynamicMeta(tableKey, editorRows);
    editorSelectedIndex = -1;
    renderEditorList();
    renderEditorForm();
    editorLoadStatus(`Из кэша: ${editorRecordsLabel(editorRows.length)} (${meta.label}).`);
    return;
  }

  const controller = new AbortController();
  editorLoadAbort = controller;
  loadBtn.disabled = true;
  editorSetStatus(`Загрузка «${meta.label}»...`);
  editorRows = [];
  editorSelectedIndex = -1;
  renderEditorList();
  renderEditorForm();
  try {
    const rows = source === 'supabase'
      ? await fetchEditorSupabase(meta, tableKey, {
          signal: controller.signal,
          onRetry: ({ attempt, attempts, delay, error }) => {
            if (token !== editorLoadToken) return;
            editorSetStatus(
              `Supabase не ответил (${error.message}). Повтор ${attempt + 1}/${attempts} через ${(delay / 1000).toFixed(1)} с...`
            );
          }
        })
      : await fetchEditorSnapshot(tableKey);
    if (token !== editorLoadToken) return;
    editorRows = rows;
    syncEditorDynamicMeta(tableKey, rows);
    editorCache[cacheKey] = { rows, at: Date.now() };
    editorSelectedIndex = -1;
    renderEditorList();
    renderEditorForm();
    const srcLabel = source === 'supabase' ? 'Supabase' : 'data.json';
    editorLoadStatus(`${srcLabel}: ${editorRecordsLabel(rows.length)} (${meta.label}).`);
  } catch (err) {
    if (token !== editorLoadToken) return;
    if (err && err.name === 'AbortError') return;
    if (source === 'supabase') {
      // Supabase временно недоступен: показываем снимок, но источник
      // оставляем онлайн — следующая загрузка снова попробует Supabase.
      delete editorCache[cacheKey];
      try {
        const rows = await fetchEditorSnapshot(tableKey);
        if (token !== editorLoadToken) return;
        editorRows = rows;
        syncEditorDynamicMeta(tableKey, rows);
        editorCache[`snapshot:${tableKey}`] = { rows, at: Date.now() };
        editorSelectedIndex = -1;
        renderEditorList();
        renderEditorForm();
        editorLoadStatus(`Supabase недоступен (${err.message}). Показан снимок data.json: ${editorRecordsLabel(rows.length)}. Нажмите «Загрузить», чтобы повторить.`, true);
      } catch (fallbackErr) {
        if (token !== editorLoadToken) return;
        editorRows = [];
        editorSelectedIndex = -1;
        renderEditorList();
        renderEditorForm();
        editorLoadStatus(`Supabase: ${err.message}. data.json: ${fallbackErr.message}`, true);
      }
    } else {
      editorRows = [];
      editorSelectedIndex = -1;
      renderEditorList();
      renderEditorForm();
      editorLoadStatus(`Не удалось загрузить data.json: ${err.message}`, true);
    }
  } finally {
    if (token === editorLoadToken) {
      loadBtn.disabled = false;
      if (editorLoadAbort === controller) editorLoadAbort = null;
    }
  }
}

// COPY HELPER
function handleCopy(text, textSpanId) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand("copy");
    const label = document.getElementById(textSpanId);
    const oldText = label.textContent;
    label.textContent = "Скопировано!";
    setTimeout(() => label.textContent = oldText, 2000);
  } catch (err) {
    console.error("Failed to copy", err);
  }
  document.body.removeChild(textarea);
}

// Чистые функции выставляются для tests/subsites.test.mjs (проверка SQL без браузера).
if (typeof globalThis !== 'undefined') {
  globalThis.InfusionSqlTest = {
    sqlQuote, sqlIdent, stableJson, editorCanonical, editorDisplay,
    sqlLiteral, editorRowIdentity, fuzzyFilter: sgFuzzy.fuzzyFilter, EDIT_TABLES,
    splitImportBlocks, parseDiscordCards, parseDiscordItems, importRarity,
    draftDiscordImport,
  };
}

// INITIAL DOM INITIALIZATION
document.addEventListener('DOMContentLoaded', () => {
  loadCache();

  // ===== DATABASE EDITOR LISTENERS =====
  const editorTableSelect = document.getElementById('editor-table');
  renderEditorTableSelect();

  editorTableSelect.addEventListener('change', () => {
    editorTable = editorTableSelect.value;
    editorSelectedIndex = -1;
    editorEditingInsertUid = '';
    editorPage = 1;
    editorSearch = '';
    document.getElementById('editor-search').value = '';
    resetEditorImport();
    hideEditorSql();
    loadEditorTable();
  });

  document.getElementById('editor-source').addEventListener('change', (e) => {
    editorSource = e.target.value;
    editorSelectedIndex = -1;
    editorEditingInsertUid = '';
    editorPage = 1;
    hideEditorSql();
    refreshEditorTableList();
    loadEditorTable();
  });

  document.getElementById('btn-editor-load').addEventListener('click', () => {
    refreshEditorTableList();
    loadEditorTable({ force: true });
  });
  document.getElementById('btn-editor-new').addEventListener('click', startEditorInsert);

  // Возврат на вкладку: список таблиц пересверяется со снимком (не чаще
  // раза в 5 минут), чтобы новые таблицы появлялись без перезагрузки.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - editorTablesCheckedAt < EDITOR_CACHE_TTL_MS) return;
    refreshEditorTableList(true);
  });

  document.getElementById('editor-search').addEventListener('input', (e) => {
    editorSearch = e.target.value;
    editorPage = 1;
    renderEditorList();
  });

  document.getElementById('editor-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-editor-index]');
    if (!btn) return;
    selectEditorRow(Number(btn.dataset.editorIndex));
  });

  document.getElementById('editor-pager').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-editor-page]');
    if (!btn || btn.disabled) return;
    editorPage += btn.dataset.editorPage === 'next' ? 1 : -1;
    renderEditorList();
    document.getElementById('editor-list').scrollTop = 0;
  });

  document.getElementById('editor-form').addEventListener('submit', (e) => {
    e.preventDefault();
    generateEditorSql();
  });

  document.getElementById('editor-fields').addEventListener('change', (e) => {
    const select = e.target.closest('[data-editor-combo]');
    if (select) toggleEditorCombo(select, select.value === '__custom__');
  });

  document.getElementById('btn-editor-add-batch').addEventListener('click', addEditorToBatch);
  document.getElementById('btn-editor-duplicate').addEventListener('click', duplicateEditorRow);
  document.getElementById('btn-editor-import-parse').addEventListener('click', applyEditorImportToForm);
  document.getElementById('btn-editor-import-batch').addEventListener('click', addEditorImportToBatch);
  document.getElementById('btn-editor-import-clear').addEventListener('click', resetEditorImport);
  document.getElementById('btn-editor-generate-batch').addEventListener('click', generateEditorBatchSql);
  document.getElementById('btn-editor-clear-batch').addEventListener('click', clearEditorBatch);

  document.getElementById('list-editor-batch').addEventListener('click', (e) => {
    const remove = e.target.closest('[data-editor-batch-remove]');
    if (remove) {
      e.stopPropagation();
      removeEditorBatchItem(Number(remove.dataset.editorBatchRemove));
      return;
    }
    const open = e.target.closest('[data-editor-batch-open]');
    if (open) openEditorBatchItem(Number(open.dataset.editorBatchOpen));
  });

  document.getElementById('list-editor-batch').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const open = e.target.closest('[data-editor-batch-open]');
    if (!open) return;
    e.preventDefault();
    openEditorBatchItem(Number(open.dataset.editorBatchOpen));
  });

  document.getElementById('btn-editor-reset').addEventListener('click', () => {
    hideEditorSql();
    if (editorMode === 'insert') {
      editorMode = 'update';
      editorEditingInsertUid = '';
      editorSelectedIndex = -1;
      renderEditorList();
      renderEditorForm();
      editorSetStatus('Создание новой записи отменено.');
      return;
    }
    renderEditorForm();
    editorSetStatus('Изменения сброшены.');
  });

  document.getElementById('btn-editor-delete').addEventListener('click', addEditorToBatchDelete);

  document.getElementById('btn-editor-copy').addEventListener('click', () => {
    handleCopy(editorSql, 'txt-editor-copy');
  });

  // Initial rendering: редактор открыт сразу, записи подгружаются,
  // список таблиц сверяется со снимком.
  renderEditorBatch();
  renderEditorList();
  renderEditorForm();
  refreshEditorTableList();
  loadEditorTable();
});
    })();
