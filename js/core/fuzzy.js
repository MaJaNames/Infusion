// Нечёткий поиск без внешних зависимостей: точное слово, начало слова, подстрока,
// подпоследовательность, опечатки (включая перестановки), раскладка (EN↔RU),
// склеенные/разорванные пробелами слова и учёт порядка слов. Работает офлайн и на GitHub Pages.
// Плюс логические операторы: И/AND/&, ИЛИ/OR/|, НЕ/NOT/! и префикс «-», фразы в кавычках, скобки.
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

// ===== Логические операторы =====
// &, &&, +, «И», «AND» — все термины (по умолчанию между словами тоже И);
// |, ||, «ИЛИ», «OR» — любой из терминов; !, «НЕ», «NOT», префикс «-» — исключение;
// «фраза в кавычках» — точная подстрока; скобки задают порядок.
const WORD_OPS = { and: 'and', 'и': 'and', or: 'or', 'или': 'or', not: 'not', 'не': 'not' };
const TERM_BREAK = /[\s()&|!+"«»“”]/;

function tokenizeQuery(query) {
  const src = String(query ?? '');
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(' || ch === ')') { out.push({ t: ch }); i++; continue; }
    if (ch === '&') { out.push({ t: 'and' }); i += src[i + 1] === '&' ? 2 : 1; continue; }
    if (ch === '|') { out.push({ t: 'or' }); i += src[i + 1] === '|' ? 2 : 1; continue; }
    if (ch === '+') { out.push({ t: 'and' }); i++; continue; }
    if (ch === '!') { out.push({ t: 'not' }); i++; continue; }
    if (ch === '-') {
      const prev = i > 0 ? src[i - 1] : '';
      const next = src[i + 1] || '';
      // Минус в начале токена — исключение, внутри слова («рем-перчатка») — дефис.
      if (next && !/\s/.test(next) && (!prev || /[\s(&|!+-]/.test(prev))) {
        out.push({ t: 'not' });
        i++;
        continue;
      }
    }
    if (ch === '"' || ch === '«' || ch === '“') {
      const close = ch === '"' ? '"' : ch === '«' ? '»' : '”';
      let j = src.indexOf(close, i + 1);
      if (j < 0) j = src.length;
      out.push({ t: 'term', raw: src.slice(i + 1, j), phrase: true });
      i = j < src.length ? j + 1 : j;
      continue;
    }
    let j = i;
    while (j < src.length && !TERM_BREAK.test(src[j])) j++;
    if (j === i) j++; // страховка от зацикливания на одиночном спецсимволе
    const raw = src.slice(i, j);
    const op = WORD_OPS[norm(raw)];
    if (op) out.push({ t: op });
    else out.push({ t: 'term', raw });
    i = j;
  }
  return out;
}

function termNode(tok) {
  const raw = String(tok.raw ?? '');
  const q = norm(raw).trim();
  return { type: 'term', raw, q, tokens: words(q), phrase: !!tok.phrase };
}

// Разбор запроса в дерево: NOT > AND (в т.ч. неявный) > OR.
export function parseQuery(query) {
  const tokens = tokenizeQuery(query);
  let pos = 0;
  const peek = () => tokens[pos];
  const startsOperand = (tok) => !!tok && (tok.t === 'term' || tok.t === 'not' || tok.t === '(');

  function parseOr() {
    const items = [parseAnd()].filter(Boolean);
    while (peek()?.t === 'or') {
      pos++;
      const rhs = parseAnd();
      if (rhs) items.push(rhs);
    }
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { type: 'or', children: items };
  }
  function parseAnd() {
    const items = [];
    const first = parseUnary();
    if (first) items.push(first);
    while (true) {
      const tok = peek();
      if (!tok) break;
      if (tok.t === 'and') {
        pos++;
        const rhs = parseUnary();
        if (rhs) items.push(rhs);
        continue;
      }
      if (startsOperand(tok)) {
        const rhs = parseUnary();
        if (rhs) items.push(rhs);
        continue;
      }
      break;
    }
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { type: 'and', children: items };
  }
  function parseUnary() {
    if (peek()?.t === 'not') {
      pos++;
      const inner = parseUnary();
      return inner ? { type: 'not', child: inner } : null;
    }
    return parsePrimary();
  }
  function parsePrimary() {
    const tok = peek();
    if (!tok) return null;
    if (tok.t === 'term') { pos++; return termNode(tok); }
    if (tok.t === '(') {
      pos++;
      const inner = parseOr();
      if (peek()?.t === ')') pos++;
      return inner;
    }
    pos++; // лишний оператор пропускаем: «& плазма» = «плазма»
    return null;
  }

  return parseOr();
}

// Оценка одного термина по нормализованному тексту и его словам.
function termScore(node, list, normText) {
  if (!node.tokens.length) return 0;
  const switched = switchLayout(node.q);
  // Фраза в кавычках требует точного вхождения (с учётом раскладки).
  if (node.phrase && node.q) {
    const exact = normText.includes(node.q) || (switched !== node.q && normText.includes(switched));
    if (!exact) return 0;
  }
  let score = scoreTokens(node.tokens, list, normText, node.q);
  // Если не нашлось (или слабо) — пробуем переключить раскладку (EN↔RU).
  if (switched !== node.q) {
    const altTokens = words(switched);
    if (altTokens.length) {
      const altScore = scoreTokens(altTokens, list, normText, switched) * 0.96;
      if (altScore > score) score = altScore;
    }
  }
  return score;
}

function evalQuery(node, list, normText) {
  if (!node) return 0;
  if (node.type === 'term') return termScore(node, list, normText);
  if (node.type === 'not') return evalQuery(node.child, list, normText) > 0 ? 0 : 1;
  if (node.type === 'or') {
    let best = 0;
    for (const child of node.children) {
      const s = evalQuery(child, list, normText);
      if (s > best) best = s;
    }
    return best;
  }
  if (node.type === 'and') {
    let total = 0;
    for (const child of node.children) {
      const s = evalQuery(child, list, normText);
      if (!(s > 0)) return 0;
      total += s;
    }
    return total / node.children.length;
  }
  return 0;
}

// 0 — запрос не найден; 1 — точное совпадение. Учитывает логические операторы.
export function fuzzyScore(query, text) {
  const raw = String(query ?? '').trim();
  if (!raw) return 1;
  const node = parseQuery(raw);
  const normText = norm(text);
  const list = words(normText);
  if (!list.length) return 0;
  return evalQuery(node, list, normText);
}

// Оценка по массиву полей с весами: [{ text, weight }, ...] или строке.
function hasNot(node) {
  if (!node) return false;
  if (node.type === 'not') return true;
  if (node.type === 'and' || node.type === 'or') return node.children.some(hasNot);
  return false;
}

function scoreEntry(node, entry) {
  if (typeof entry === 'string' || entry == null) {
    const normText = norm(entry);
    const list = words(normText);
    if (!list.length) return 0;
    return evalQuery(node, list, normText);
  }

  // Исключение должно проверяться по всем полям сразу, иначе пустое поле
  // («search» без описания) даёт ложное «термина нет» и строка не исключается.
  if (hasNot(node)) {
    const text = entry.map((part) => (Array.isArray(part) ? part[0] : part?.text) ?? '').join(' ');
    return scoreEntry(node, text);
  }

  let best = 0;
  let maxWeight = 1;
  for (const part of entry) {
    const text = Array.isArray(part) ? part[0] : part?.text;
    const weight = (Array.isArray(part) ? part[1] : part?.weight) ?? 1;
    if (weight > maxWeight) maxWeight = weight;
    const s = scoreEntry(node, text) * weight;
    if (s > best) best = s;
  }
  return maxWeight > 0 ? Math.min(1, best / maxWeight) : best;
}

// Удобный фильтр для массивов: возвращает строки с оценкой и сортирует по точности.
// textOf(row) может возвращать строку или массив полей [{ text, weight }, ...].
export function fuzzyFilter(rows, query, textOf) {
  const raw = String(query ?? '').trim();
  if (!raw) return { rows: [...rows], scores: null };
  const node = parseQuery(raw);
  const scores = new Map();
  const out = [];
  for (const row of rows) {
    const s = node ? scoreEntry(node, textOf(row)) : 0;
    if (s > 0) {
      out.push(row);
      scores.set(row, s);
    }
  }
  out.sort((a, b) => scores.get(b) - scores.get(a));
  return { rows: out, scores };
}