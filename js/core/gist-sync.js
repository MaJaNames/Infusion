// Синхронизация через GitHub Gist: один JSON-файл в личном (secret) гисте.
// Модуль не трогает DOM при импорте, поэтому чистые функции можно проверять в Node.
// Токен и id гиста лежат в localStorage и никогда не попадают в разметку.

const KEY = 'infusion.gist';
const API = 'https://api.github.com';
export const GIST_FILE = 'infusion-backup.json';

const text = (value) => String(value ?? '').trim();

export function blankGistConfig() {
  return {
    token: '', gistId: '', owner: '', filename: GIST_FILE,
    baseLocal: '', baseRemote: '', lastSync: '',
  };
}

export function normGistConfig(raw) {
  const out = blankGistConfig();
  if (!raw || typeof raw !== 'object') return out;
  out.token = text(raw.token);
  out.gistId = text(raw.gistId);
  out.owner = text(raw.owner);
  out.filename = text(raw.filename) || GIST_FILE;
  out.baseLocal = text(raw.baseLocal);
  out.baseRemote = text(raw.baseRemote);
  out.lastSync = text(raw.lastSync);
  return out;
}

export function loadGistConfig() {
  try { return normGistConfig(JSON.parse(localStorage.getItem(KEY) || 'null')); }
  catch { return blankGistConfig(); }
}

export function saveGistConfig(config) {
  try { localStorage.setItem(KEY, JSON.stringify(normGistConfig(config))); }
  catch { /* приватный режим или переполнение — синхронизация просто не запомнится */ }
}

export function clearGistConfig() {
  try { localStorage.removeItem(KEY); }
  catch { /* память браузера недоступна */ }
}

export const gistConfigured = (config) => !!(config?.token && config?.gistId);

// Слепок данных без служебного exportedAt: по нему понимаем, менялись ли данные.
// Хэш короткий, чтобы не дублировать весь бэкап в localStorage.
function payloadOf(backup) {
  if (!backup || typeof backup !== 'object') return '';
  const chars = backup.chars && Array.isArray(backup.chars.list)
    ? backup.chars
    : backup.char
      ? { active: 'default', list: [{ id: 'default', char: backup.char }] }
      : null;
  return JSON.stringify([chars, backup.garage || null, backup.robots || null, backup.broker || null, backup.theme || null]);
}

function hash(value) {
  const source = String(value);
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca6b);
  }
  return `${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}${source.length.toString(16)}`;
}

export function backupFingerprint(backup) {
  if (typeof backup === 'string') {
    try { return hash(payloadOf(JSON.parse(backup))); }
    catch { return hash(backup); }
  }
  return hash(payloadOf(backup));
}

// Что делать при синхронизации. null в base* — конфиг ещё не синхронизировался.
// Если базы нет, но локальные и удалённые данные различаются, это конфликт:
// молча затирать чужую копию нельзя.
export function decideSync({ localFp, remoteFp, baseLocalFp, baseRemoteFp }) {
  if (localFp === remoteFp) return 'none';
  const localChanged = !!baseLocalFp && localFp !== baseLocalFp;
  const remoteChanged = !!baseRemoteFp && remoteFp !== baseRemoteFp;
  // Обе стороны на своей базе, но отпечатки всё равно различаются: например,
  // после «Забрать» локальные данные нормализованы и выглядят иначе, чем файл
  // в гисте. Ничего не менялось — синхронизировать нечего.
  if (!localChanged && !remoteChanged && baseLocalFp && baseRemoteFp) return 'none';
  if (localChanged && !remoteChanged) return 'push';
  if (!localChanged && remoteChanged) return 'pull';
  return 'conflict';
}

// Принимает id, ссылку на гист или ссылку API.
export function parseGistId(input) {
  const raw = text(input);
  if (!raw) return '';
  if (raw.includes('://') || raw.includes('/')) {
    const parts = raw.split(/[?#]/)[0].split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  }
  return raw;
}

async function request(path, { token, method = 'GET', body } = {}, fetchImpl = fetch) {
  if (typeof fetchImpl !== 'function' || !token) throw new Error('Нет доступа к GitHub.');
  let res;
  try {
    res = await fetchImpl(`${API}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('Нет связи с GitHub. Проверьте интернет.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* тело может быть пустым */ }
  if (!res.ok) {
    if (res.status === 401) throw new Error('GitHub не принял токен. Проверьте, что у него есть право gist.');
    if (res.status === 404) throw new Error('Гист не найден или у токена нет к нему доступа.');
    if (res.status === 403) throw new Error(data?.message || 'GitHub ограничил запросы. Попробуйте позже.');
    throw new Error(data?.message || `GitHub ответил ошибкой ${res.status}.`);
  }
  return data;
}

export async function fetchGitHubUser({ token, fetchImpl } = {}) {
  const user = await request('/user', { token }, fetchImpl);
  return { login: user?.login || '' };
}

export async function createGistBackup({ token, content, filename = GIST_FILE, fetchImpl } = {}) {
  const gist = await request('/gists', {
    token,
    method: 'POST',
    body: {
      description: 'Инфузия — резервная копия',
      public: false,
      files: { [filename]: { content } },
    },
  }, fetchImpl);
  return {
    gistId: gist.id, owner: gist.owner?.login || '',
    filename, content, updatedAt: gist.updated_at || '',
  };
}

export async function readGistBackup({ token, gistId, filename = GIST_FILE, fetchImpl } = {}) {
  const gist = await request(`/gists/${encodeURIComponent(gistId)}`, { token }, fetchImpl);
  const files = gist.files || {};
  const file = files[filename] || Object.values(files)[0];
  if (!file) throw new Error('В гисте нет файла с резервной копией.');
  if (file.truncated) throw new Error('Файл в гисте слишком большой для чтения через API.');
  if (typeof file.content !== 'string') throw new Error('Не удалось прочитать файл резервной копии.');
  return {
    gistId: gist.id, owner: gist.owner?.login || '',
    filename: file.filename || filename, content: file.content,
    updatedAt: gist.updated_at || '',
  };
}

export async function updateGistBackup({ token, gistId, content, filename = GIST_FILE, fetchImpl } = {}) {
  const gist = await request(`/gists/${encodeURIComponent(gistId)}`, {
    token,
    method: 'PATCH',
    body: { files: { [filename]: { content } } },
  }, fetchImpl);
  return {
    gistId: gist.id, owner: gist.owner?.login || '',
    filename, content, updatedAt: gist.updated_at || '',
  };
}
