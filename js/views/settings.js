import { esc } from '../core/util.js';
import { downloadJson, loadChars, saveChars, normalizeChars } from '../core/storage.js';
import { loadData, getSourcePreference, setSourcePreference, SOURCE_LIVE, SOURCE_SNAPSHOT } from '../core/data-source.js';
import { getTheme, setTheme } from '../core/theme.js';
import { G, normGarage, saveGarage } from '../modules/autoshop/store.js';
import { R, normRobots, saveRobots } from '../modules/robots/store.js';
import { B as brokerStore, normBroker, saveBroker } from '../modules/broker/store.js';
import {
  GIST_FILE, backupFingerprint, clearGistConfig, createGistBackup, decideSync,
  gistConfigured, loadGistConfig, parseGistId, readGistBackup, saveGistConfig, updateGistBackup,
} from '../core/gist-sync.js';

const THEMES = [['auto', 'Как в системе'], ['light', 'Светлая'], ['dark', 'Тёмная']];
let FLASH = ''; // сообщение после перерисовки (например, об успешной загрузке бэкапа)
let SYNC_FLASH = ''; // отдельное сообщение панели синхронизации
let SYNC_BUSY = false;

export function render(ctx) {
  const d = ctx.data;
  const flash = FLASH;
  FLASH = '';
  const source = getSourcePreference() || d.sourceMode || SOURCE_SNAPSHOT;
  const live = source === SOURCE_LIVE;
  return `<section class="panel"><h2>Все данные</h2>
      <div class="btns"><button data-a="export-all">Выгрузить все данные в .json</button><button data-a="import-all">Загрузить все данные из .json</button>
        <input type="file" accept="application/json,.json" data-backup-file hidden></div>
      <p class="meta">Полная выгрузка пользовательских данных: персонажи, транспорт Кочевника, роботы Техника, предложение посредника и тема оформления. Загрузка заменяет текущих персонажей, транспорт, роботов, предложение посредника и тему содержимым файла. Загрузка и сброс персонажа — на вкладке «Персонаж».</p>
      <p id="msg" class="meta">${esc(flash)}</p></section>
    ${syncPanel()}
    <section class="panel"><h2>Оформление</h2><div class="btns">${THEMES.map(([v, t]) => `<button data-theme="${v}" class="${getTheme() === v ? 'on' : ''}">${t}</button>`).join('')}</div></section>
    <section class="panel"><h2>Источник базы</h2>
      <p class="meta">Сейчас: ${esc(d.source)} · версия: ${esc(String(d.version).slice(0, 19))} · предметов ${d.items.length}, карт ${d.cards.length}</p>
      <div class="source-modes">
        <button data-source-mode="${SOURCE_SNAPSHOT}" class="${live ? '' : 'on'}">Снимок</button>
        <button data-source-mode="${SOURCE_LIVE}" class="${live ? 'on' : ''}">Автообновление</button>
        <button data-a="reload-db">Обновить базу</button>
      </div>
      <p class="meta">Снимок автоматически обновляется раз в сутки: стабильно, но данные не обновляются в реальном времени. Автообновление подгружает данные напрямую из СУБД: Всегда актуальные данные, но могут быть задержки, если с СУБД будут какие-то проблемы. В случае если СУБД недоступна: переключается на режим "Снимок"</p>
      ${d.sourceFallback ? `<p class="meta bad">Не удалось обновить базу: ${esc(d.sourceError || 'нет связи')}. Показаны сохранённые данные.</p>` : ''}</section>
    <section class="panel system"><h2>Системные</h2>
      <p class="meta">Полная очистка локальных данных сайта: персонажи, гараж, роботы, предложение посредника, тема, кэш базы и service worker. После этого страница перезагрузится.</p>
      <div class="btns"><button class="danger" data-a="reset-cache">Сбросить кэш сайта</button></div></section>`;
}

// Собирает полный бэкап из текущего состояния. ctx.char важнее хранилища:
// в нём может быть ещё не сохранённое изменение.
export function buildBackup(ctx) {
  const chars = loadChars();
  const activeEntry = chars.list.find((e) => e.id === chars.active);
  if (activeEntry) activeEntry.char = ctx.char;
  else chars.list.push({ id: chars.active, char: ctx.char });
  return {
    v: 3, kind: 'infusion-backup', exportedAt: new Date().toISOString(),
    char: ctx.char, chars, garage: G, robots: R, broker: brokerStore, theme: getTheme(),
  };
}

function validateBackup(raw) {
  if (!raw || typeof raw !== 'object' || raw.kind !== 'infusion-backup') throw new Error('это не резервная копия Инфузии');
  if (raw.v !== undefined && raw.v !== 1 && raw.v !== 2 && raw.v !== 3) throw new Error('неизвестная версия резервной копии');
  const hasChars = raw.chars && Array.isArray(raw.chars.list) && raw.chars.list.some((e) => e && e.char);
  if (!raw.char && !hasChars) throw new Error('в резервной копии нет персонажей');
  if (!raw.garage || !raw.robots) throw new Error('в резервной копии не хватает данных');
  return { hasChars };
}

function parseBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('файл не похож на JSON'); }
  validateBackup(raw);
  return raw;
}

// Заменяет персонажей, транспорт, роботов и тему данными бэкапа. Возвращает
// описание загруженного или null, если пользователь отменил подтверждение.
export function applyBackup(raw, ctx, { source = 'файла' } = {}) {
  const { hasChars } = validateBackup(raw);
  const ok = typeof confirm !== 'function' || confirm(`Заменить текущих персонажей, транспорт, роботов и тему данными из ${source}?`);
  if (!ok) return null;

  // Новые копии хранят все вкладки; старые — одну карточку в char.
  const store = normalizeChars(hasChars ? raw.chars : { active: 'default', list: [{ id: 'default', char: raw.char }] });
  saveChars(store);
  const active = store.list.find((e) => e.id === store.active) || store.list[0];
  ctx.char = active.char;

  Object.assign(G, normGarage(raw.garage));
  saveGarage(G);

  Object.assign(R, normRobots(raw.robots));
  saveRobots(R);

  if (raw.broker) {
    Object.assign(brokerStore, normBroker(raw.broker));
    saveBroker();
  }

  if (raw.theme) setTheme(raw.theme);
  FLASH = `Данные загружены из ${source}: ${active.char.name || 'персонаж без имени'}${store.list.length > 1 ? ` (персонажей: ${store.list.length})` : ''}.`;
  return { name: active.char.name || '', count: store.list.length };
}

// Загрузка полной резервной копии из файла.
function restoreBackup(text, ctx) {
  applyBackup(parseBackup(text), ctx, { source: 'файла' });
  ctx.rerender();
}

const fmtSyncTime = (iso) => {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
};

const fmtBytes = (bytes) => (bytes < 1024 ? `${bytes} Б` : `${Math.round(bytes / 1024)} КБ`);

function gistUrl(cfg) {
  if (!cfg?.gistId) return '';
  return cfg.owner
    ? `https://gist.github.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.gistId)}`
    : '';
}

function syncPanel() {
  const cfg = loadGistConfig();
  const configured = gistConfigured(cfg);
  const flash = SYNC_FLASH;
  SYNC_FLASH = '';
  const url = gistUrl(cfg);
  const last = configured ? fmtSyncTime(cfg.lastSync) : '';
  const place = configured
    ? `<p class="meta">Подключено: ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(`${cfg.owner}/${cfg.gistId}`)}</a>` : esc(cfg.gistId)}${last ? ` · последняя синхронизация: ${esc(last)}` : ' · синхронизация ещё не запускалась'}.</p>`
    : '<p class="meta">Синхронизация не настроена: данные хранятся только в этом браузере.</p>';
  return `<section class="panel" id="sync-panel"><h2>Синхронизация</h2>
      <p class="meta">Копия всех данных в вашем GitHub Gist: персонажи, транспорт, роботы, посредник и тема. Данные хранятся только в вашем аккаунте GitHub, токен — только в этом браузере. Secret gist не приватный: кто знает ссылку, увидит содержимое.</p>
      <div class="sync-fields">
        <label>Токен GitHub
          <input type="password" data-sync="token" autocomplete="off" spellcheck="false" placeholder="${configured ? 'Токен сохранён — введите новый, чтобы заменить' : 'ghp_… или github_pat_…'}">
        </label>
        <label>ID или ссылка на гист
          <input data-sync="gist" autocomplete="off" spellcheck="false" placeholder="необязательно при создании" value="${esc(cfg.gistId)}">
        </label>
      </div>
      <div class="btns">
        <button data-a="gist-create">${configured ? 'Создать новый гист' : 'Создать гист'}</button>
        <button data-a="gist-connect">Подключить по ID</button>
        ${configured ? '<button data-a="gist-sync">Синхронизировать</button><button data-a="gist-push">Отправить в гист</button><button data-a="gist-pull">Забрать из гиста</button><button class="danger" data-a="gist-disconnect">Отключить</button>' : ''}
      </div>
      ${place}
      <p id="sync-msg" class="meta">${esc(flash)}</p>
      <details><summary>Как получить токен</summary>
        <p class="meta"><a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=Infusion" target="_blank" rel="noopener">Создать токен с правом gist</a> или вручную: GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token; достаточно галочки <code>gist</code>. Токен показывается один раз — сохраните его в надёжном месте. Fine-grained token тоже подойдёт, если у него есть доступ к Gists.</p>
      </details></section>`;
}

async function pushBackup(cfg, token, ctx) {
  const backup = buildBackup(ctx);
  const content = JSON.stringify(backup, null, 2);
  const fingerprint = backupFingerprint(backup);
  const res = await updateGistBackup({ token, gistId: cfg.gistId, content, filename: cfg.filename || GIST_FILE });
  saveGistConfig({
    ...cfg, token, owner: res.owner || cfg.owner, filename: res.filename,
    baseLocal: fingerprint, baseRemote: fingerprint, lastSync: new Date().toISOString(),
  });
  return { size: fmtBytes(content.length) };
}

function pullBackup(raw, remoteFp, cfg, ctx) {
  const applied = applyBackup(raw, ctx, { source: 'гиста' });
  if (!applied) return false;
  saveGistConfig({
    ...cfg, baseLocal: backupFingerprint(buildBackup(ctx)),
    baseRemote: remoteFp, lastSync: new Date().toISOString(),
  });
  ctx.rerender();
  return true;
}

// Переключение источника и принудительное обновление базы.
async function switchSource(mode, root, ctx, msg) {
  setSourcePreference(mode);
  ctx.sourceChanged?.();
  const label = mode === SOURCE_LIVE ? 'Supabase' : 'снимок data.json';
  msg(`Загружаем базу: ${label}…`);
  root.querySelectorAll?.('[data-source-mode], [data-a="reload-db"]').forEach((btn) => { btn.disabled = true; });
  try {
    const data = await loadData({ source: mode, force: true });
    // При сбое подробности уже видны в панели источника, отдельное сообщение не нужно.
    FLASH = data.sourceFallback ? '' : `База загружена: ${data.source}.`;
    if (ctx.setData) ctx.setData(data);
    else { ctx.data = data; ctx.rerender(); }
  } catch (e) {
    FLASH = `Не удалось загрузить базу: ${e.message}`;
    ctx.rerender();
  }
}

export function bind(root, ctx) {
  const msg = (t) => { const el = root.querySelector?.('#msg'); if (el) el.textContent = t; };
  const syncMsg = (t, bad = false) => {
    const el = root.querySelector?.('#sync-msg');
    if (!el) return;
    el.textContent = t;
    el.classList.toggle('bad', !!bad);
  };
  const field = (name) => root.querySelector?.(`[data-sync="${name}"]`)?.value?.trim() || '';
  const done = (message) => { SYNC_FLASH = message; ctx.rerender(); };

  root.onclick = async (e) => {
    // Тема хранится в data-theme на <html>, поэтому ищем именно кнопку выбора темы.
    const th = e.target.closest('button[data-theme]'), a = e.target.closest('[data-a]')?.dataset.a;
    const mode = e.target.closest('[data-source-mode]')?.dataset.sourceMode;
    if (th) { setTheme(th.dataset.theme); ctx.rerender(); return; }
    if (mode) { await switchSource(mode === SOURCE_LIVE ? SOURCE_LIVE : SOURCE_SNAPSHOT, root, ctx, msg); return; }
    if (a === 'reload-db') { await switchSource(getSourcePreference() || SOURCE_SNAPSHOT, root, ctx, msg); return; }
    if (a === 'export-all') {
      downloadJson(buildBackup(ctx), 'infusion-backup.json');
      msg('Все данные выгружены.');
      return;
    }
    if (a === 'import-all') {
      root.querySelector?.('[data-backup-file]')?.click();
      return;
    }
    if (a === 'reset-cache' && (typeof confirm !== 'function' || confirm('Очистить весь кэш сайта: персонажей, гараж, роботов, предложение посредника, тему и базу? Страница перезагрузится.'))) {
      try { localStorage.clear(); } catch { /* память браузера недоступна */ }
      try {
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        }
      } catch { /* Cache API недоступен */ }
      location.reload();
      return;
    }

    // ===== Синхронизация через GitHub Gist =====
    if (!a || !a.startsWith('gist-')) return;
    if (SYNC_BUSY) return;
    const cfg = loadGistConfig();

    if (a === 'gist-disconnect') {
      const ok = typeof confirm !== 'function' || confirm('Отключить синхронизацию и удалить токен из этого браузера? Данные на GitHub останутся.');
      if (!ok) return;
      clearGistConfig();
      done('Синхронизация отключена, токен удалён.');
      return;
    }

    const token = field('token') || cfg.token;
    if (!token) { syncMsg('Вставьте токен GitHub с правом gist.', true); return; }

    if (a === 'gist-create') {
      SYNC_BUSY = true;
      syncMsg('Создаём гист…');
      try {
        const backup = buildBackup(ctx);
        const content = JSON.stringify(backup, null, 2);
        const fingerprint = backupFingerprint(backup);
        const res = await createGistBackup({ token, content, filename: cfg.filename || GIST_FILE });
        saveGistConfig({
          token, gistId: res.gistId, owner: res.owner, filename: res.filename,
          baseLocal: fingerprint, baseRemote: fingerprint, lastSync: new Date().toISOString(),
        });
        done(`Гист создан: ${res.owner ? `${res.owner}/` : ''}${res.gistId}.`);
      } catch (err) {
        syncMsg(`Не удалось создать гист: ${err.message}`, true);
      } finally {
        SYNC_BUSY = false;
      }
      return;
    }

    if (a === 'gist-connect') {
      const gistId = parseGistId(field('gist') || cfg.gistId);
      if (!gistId) { syncMsg('Укажите ID или ссылку на гист.', true); return; }
      SYNC_BUSY = true;
      syncMsg('Подключаем гист…');
      try {
        const remote = await readGistBackup({ token, gistId, filename: cfg.filename || GIST_FILE });
        const raw = parseBackup(remote.content);
        const local = buildBackup(ctx);
        saveGistConfig({
          token, gistId: remote.gistId, owner: remote.owner || cfg.owner, filename: remote.filename,
          baseLocal: backupFingerprint(local), baseRemote: backupFingerprint(raw), lastSync: '',
        });
        done('Гист подключён. Нажмите «Синхронизировать» или выберите «Забрать»/«Отправить».');
      } catch (err) {
        syncMsg(`Не удалось подключить гист: ${err.message}`, true);
      } finally {
        SYNC_BUSY = false;
      }
      return;
    }

    if (!gistConfigured(cfg)) { syncMsg('Сначала создайте гист или подключите существующий.', true); return; }
    SYNC_BUSY = true;
    try {
      if (a === 'gist-push') {
        const res = await pushBackup(cfg, token, ctx);
        done(`Отправлено в гист: ${res.size}.`);
        return;
      }
      const remote = await readGistBackup({ token, gistId: cfg.gistId, filename: cfg.filename || GIST_FILE });
      const raw = parseBackup(remote.content);
      const remoteFp = backupFingerprint(raw);
      const current = { ...cfg, token, owner: remote.owner || cfg.owner, filename: remote.filename };

      if (a === 'gist-pull') {
        if (!pullBackup(raw, remoteFp, current, ctx)) syncMsg('Загрузка отменена — данные не изменены.');
        return;
      }

      const localFp = backupFingerprint(buildBackup(ctx));
      const decision = decideSync({
        localFp, remoteFp, baseLocalFp: cfg.baseLocal, baseRemoteFp: cfg.baseRemote,
      });
      if (decision === 'none') {
        saveGistConfig({ ...current, lastSync: new Date().toISOString() });
        done('Уже синхронизировано.');
      } else if (decision === 'push') {
        const res = await pushBackup(current, token, ctx);
        done(`Отправлено в гист: ${res.size}.`);
      } else if (decision === 'pull') {
        if (!pullBackup(raw, remoteFp, current, ctx)) syncMsg('Загрузка отменена — данные не изменены.');
      } else {
        syncMsg('Данные в гисте и в браузере различаются. «Забрать из гиста» заменит локальные, «Отправить в гист» — данные в гисте. Сначала сохраните нужное вручную.');
      }
    } catch (err) {
      syncMsg(`Синхронизация не удалась: ${err.message}`, true);
    } finally {
      SYNC_BUSY = false;
    }
  };
  root.onchange = async (e) => {
    if (e.target.dataset.backupFile === undefined) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      restoreBackup(await file.text(), ctx);
    } catch (err) {
      msg(`Не удалось загрузить файл: ${err.message}`);
    }
  };
}
