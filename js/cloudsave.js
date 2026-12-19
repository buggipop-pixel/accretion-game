// ═══════════════════════════════════════════════════════════════
//  CLOUDSAVE.JS — Облачные сохранения (Render + Telegram initData)
//
//  Принципы:
//   1. Облако — единственный источник правды. Время и версию сейва
//      выдаёт СЕРВЕР (saved_at / version). Часы телефона, ПК и планшета
//      не сравниваются между собой — именно это раньше заставляло
//      устройства затирать прогресс друг друга.
//   2. Без Telegram облако полностью отключено: ни загрузки, ни
//      сохранения, ни «фантомных» сейвов из обычного браузера.
//   3. При старте, если на сервере есть сейв, он применяется всегда.
// ═══════════════════════════════════════════════════════════════

// Адреса сервера. ★ Это список, а не один адрес: у части игроков домен
// *.workers.dev блокируется провайдером (Safari отвечает «Load failed»),
// хотя GitHub Pages и Render открываются. Клиент пробует адреса по
// очереди и запоминает рабочий.
// ★ Можно перенастроить БЕЗ правки кода:
//   localStorage.setItem('accretion_cloud_api', 'https://api.ваш-домен.ru')
//   или window.__CLOUD_API__ = '...' перед загрузкой.
const CLOUD_API_CANDIDATES = (function () {
  const list = [];
  function add(url) {
    const s = String(url || '').trim().replace(/\/+$/, '');
    if (s && list.indexOf(s) === -1) list.push(s);
  }
  try {
    if (window.__CLOUD_API__) add(window.__CLOUD_API__);
    const saved = localStorage.getItem('accretion_cloud_api');
    if (saved) add(saved);
    const working = localStorage.getItem('accretion_cloud_api_ok');
    if (working) add(working);
    // ★ Можно задать дополнительные адреса без правки кода (порядок — приоритет).
    if (Array.isArray(window.__CLOUD_API_CANDIDATES__)) {
      for (let i = 0; i < window.__CLOUD_API_CANDIDATES__.length; i++) add(window.__CLOUD_API_CANDIDATES__[i]);
    }
  } catch (e) { /* localStorage недоступен */ }
  add('https://accretion-api-proxy.buggipop.workers.dev');
  add('https://accretion-game.onrender.com');
  return list;
})();

let CLOUD_API = CLOUD_API_CANDIDATES[0];
window.CLOUD_API = CLOUD_API;
window.__cloudApiBase = CLOUD_API;

function cloudRememberApi(url) {
  if (!url || CLOUD_API_CANDIDATES.indexOf(url) === -1) return;
  if (CLOUD_API === url) return;
  CLOUD_API = url;
  window.CLOUD_API = url;
  window.__cloudApiBase = url;
  try { localStorage.setItem('accretion_cloud_api_ok', url); } catch (e) { /* ignore */ }
  try { console.log('[CloudSave] активный API:', url); } catch (e) { /* ignore */ }
}

const CLOUD_REQUEST_TIMEOUT_MS = 20000;

// ★ Единая точка запросов к API: перебираем адреса, пока один не ответит.
// Переключаемся только на сетевой ошибке/таймауте (status 0), а не на
// HTTP-ошибке: 401/409/429 должен увидеть вызывающий код.
async function cloudFetch(path, options) {
  let lastErr = null;
  for (let i = 0; i < CLOUD_API_CANDIDATES.length; i++) {
    const base = CLOUD_API_CANDIDATES[i];
    let timer = null;
    try {
      let opts = options || {};
      if (!opts.signal && typeof AbortController === 'function') {
        const ctrl = new AbortController();
        opts = Object.assign({}, opts, { signal: ctrl.signal });
        timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, CLOUD_REQUEST_TIMEOUT_MS);
      }
      const res = await fetch(base + path, opts);
      // 502/503/504 от прокси — это «до сервера не доехали». Пробуем следующий
      // адрес; остальные HTTP-коды (401/409/429/500) отдаём вызывающему.
      if ((res.status === 502 || res.status === 503 || res.status === 504) &&
          i < CLOUD_API_CANDIDATES.length - 1) {
        lastErr = new Error('HTTP ' + res.status + ' от ' + base);
        try { console.warn('[CloudSave] ' + base + ' → HTTP ' + res.status + ', пробуем следующий адрес'); } catch (e2) { /* ignore */ }
        continue;
      }
      cloudRememberApi(base);
      return res;
    } catch (e) {
      lastErr = e;
      try { console.warn('[CloudSave] ' + base + ' недоступен:', (e && e.message) || e); } catch (e2) { /* ignore */ }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr || new Error('network error');
}
window.cloudFetch = cloudFetch;

try { console.log('[CloudSave] API base:', CLOUD_API); } catch (e) { /* ignore */ }

// ═══════════════════════════════════════════════════════════════
//  ГЛАВНЫЙ ВЫКЛЮЧАТЕЛЬ ОБЛАКА
//  По умолчанию облако ВКЛЮЧЕНО: сейв, присутствие, отчёты о
//  кликах/наградах и пуши работают. Отключить можно без правки кода:
//    window.__CLOUD_ENABLED__ = false  (до загрузки cloudsave.js)
//    localStorage.setItem('accretion_cloud_enabled', '0')
//  При выключенном облаке локальный сейв (state.js) продолжает работать —
//  игра остаётся полностью проходимой офлайн.
// ═══════════════════════════════════════════════════════════════
const CLOUD_ENABLED = (function () {
  try {
    if (typeof window !== 'undefined') {
      // ★ Явный рантайм-выключатель важнее localStorage: им пользуются тесты.
      if (window.__CLOUD_ENABLED__ === false) return false;
      if (window.__CLOUD_ENABLED__ === true) return true;
    }
    // ★ '0' — осознанный opt-out. Любое другое (или пусто) — облако включено.
    if (localStorage.getItem('accretion_cloud_enabled') === '0') return false;
  } catch (e) { /* localStorage недоступен */ }
  return true;
})();

// Автосинхронизация при старте и автосохранение в облако
const CLOUD_AUTOSYNC = true;
// ★ Квота Upstash: каждый save = чтение старого сейва + запись нового
//   (десятки-сотни КБ, после сжатия — в разы меньше). 45 секунд —
//   компромисс: ~80 сохранений в час, что вдвое ниже серверного
//   лимита 300/час, и при этом прогресс почти не теряется.
const CLOUD_AUTOSAVE_MS = 45 * 1000;
// Сервер принимает не чаще 1 save / 5 c и не больше 300 в час.
// 15 c — максимум 240 сохранений в час, поэтому 429 не появляется.
const CLOUD_SAVE_MIN_INTERVAL_MS = 15000;
const CLOUD_SYNC_FLAG = 'accretion_cloud_synced';
const CLOUD_RESET_FLAG = 'accretion_reset_pending';
const CLOUD_VER_KEY = 'accretion_cloud_version';
const CLOUD_BACKUP_KEY = 'accretion_local_backup';
// ★ После «Сброса» облако нельзя восстанавливать, пока чистый сейв не уйдёт
// на сервер. Флаг живёт в sessionStorage и переживает location.reload().
const CLOUD_RESET_SKIP_KEY = 'accretion_reset_skip_cloud';
// ★ Есть локальные изменения, которые ещё не подтверждены сервером.
// Если save вернул 400/500/сеть, при следующем старте НЕ перетираем
// этот прогресс старым облаком, а сначала пробуем отправить его.
const CLOUD_DIRTY_KEY = 'accretion_cloud_dirty';
// Сколько запросов сохранения сейчас в полёте (чтобы опрос не принял
// свой же сейв за чужой и чтобы saveGame() не ушёл в рекурсию).
let _cloudSaveInFlight = 0;
// true только на время внутреннего saveGame() внутри cloudSaveGame(),
// чтобы он не запускал бесконечную цепочку ретраев.
let _cloudSaveInternal = false;

// ★ Версия облачного сейва — общий монотонный счётчик сервера.
function getCloudVersion() {
  try { return Number(localStorage.getItem(CLOUD_VER_KEY)) || 0; } catch (e) { return 0; }
}
function setCloudVersion(v) {
  try { localStorage.setItem(CLOUD_VER_KEY, String(Number(v) || 0)); } catch (e) { /* ignore */ }
}

function markCloudDirty() {
  try {
    // В обычном браузере облака нет — не создаём «грязный» флаг.
    if (!hasTelegramLaunchContext()) return;
    // ★ localStorage может быть переполнен именно из-за большого сейва.
    //   Тогда флаг dirty не записался бы — и следующий старт мог применить
    //   старое облако. Дублируем в sessionStorage (отдельная квота).
    try { localStorage.setItem(CLOUD_DIRTY_KEY, '1'); } catch (e) { /* ignore */ }
    try { sessionStorage.setItem(CLOUD_DIRTY_KEY, '1'); } catch (e) { /* ignore */ }
  } catch (e) { /* ignore */ }
}

function clearCloudDirty() {
  try { localStorage.removeItem(CLOUD_DIRTY_KEY); } catch (e) { /* ignore */ }
  try { sessionStorage.removeItem(CLOUD_DIRTY_KEY); } catch (e) { /* ignore */ }
}

function isCloudDirty() {
  try { if (localStorage.getItem(CLOUD_DIRTY_KEY) === '1') return true; } catch (e) { /* ignore */ }
  try { if (sessionStorage.getItem(CLOUD_DIRTY_KEY) === '1') return true; } catch (e) { /* ignore */ }
  return false;
}


// ─── Вспомогательные функции ────────────────────────────────────
function getSaveKey() {
  try {
    return SAVE_KEY; // из state.js
  } catch (e) {
    return 'accretion_v17'; // запасной ключ, если state.js ещё не загружен
  }
}

// ★ Мы внутри Telegram, даже если SDK ещё не успел загрузиться?
// Telegram добавляет tgWebAppData в hash — это надёжный признак мини-приложения.
function hasTelegramLaunchContext() {
  try {
    // initData уже есть — мы точно в Telegram.
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) return true;
    const loc = window.location || {};
    const haystack = String(loc.hash || '') + '&' + String(loc.search || '');
    return haystack.indexOf('tgWebAppData') !== -1;
  } catch (e) {
    return false;
  }
}

// SDK может быть загружен и в обычном браузере — сам по себе он не доказывает,
// что игра открыта внутри Telegram.
function hasTelegramSdk() {
  try {
    return !!(window.Telegram && window.Telegram.WebApp);
  } catch (e) {
    return false;
  }
}

// ★ Запасной путь: если CDN с Telegram SDK не загрузился (например, блокировка),
// initData можно достать прямо из URL мини-приложения. Подпись всё равно
// проверяет сервер, поэтому подменить её нельзя.
function getInitDataFromUrl() {
  try {
    const loc = window.location || {};
    const sources = [String(loc.hash || ''), String(loc.search || '')];
    for (let i = 0; i < sources.length; i++) {
      let s = sources[i];
      if (s.charAt(0) === '#' || s.charAt(0) === '?') s = s.slice(1);
      const parts = s.split('&');
      for (let j = 0; j < parts.length; j++) {
        const eq = parts[j].indexOf('=');
        if (eq === -1) continue;
        if (parts[j].slice(0, eq) !== 'tgWebAppData') continue;
        return decodeURIComponent(parts[j].slice(eq + 1));
      }
    }
  } catch (e) { /* ignore */ }
  return '';
}

function getTgInitData() {
  try {
    const tg = window.Telegram;
    if (tg && tg.WebApp && tg.WebApp.initData) {
      return String(tg.WebApp.initData);
    }
  } catch (e) { /* ignore */ }

  // SDK мог быть заблокирован — пробуем данные из URL.
  return getInitDataFromUrl();
}

function isTelegramEnvironment() {
  return hasTelegramLaunchContext() && !!getTgInitData();
}

function isCloudAvailable() {
  // ★ Облако выключено (лимит Upstash исчерпан) — все сетевые пути
  //   сохранения/присутствия сами становятся no-op, локальный сейв живёт.
  if (!CLOUD_ENABLED) return false;
  return isTelegramEnvironment();
}

// Ждём, пока Telegram внедрит initData (обычно 100–500 мс, но бывает дольше).
function waitForTgInitData(timeoutMs) {
  const limit = typeof timeoutMs === 'number' ? timeoutMs : 2000;
  return new Promise(function(resolve) {
    const started = Date.now();
    (function poll() {
      const data = getTgInitData();
      if (data) return resolve(data);
      if (Date.now() - started >= limit) return resolve('');
      setTimeout(poll, 200);
    })();
  });
}

// Показываем уведомление один раз, чтобы main.js + load не дублировали тосты.
function showCloudNotice(key, title, message) {
  try {
    if (window[key]) return;
    window[key] = true;
  } catch (e) { /* ignore */ }
  if (typeof toast === 'function') toast(title, message);
}

// ★ Сброс аккаунта администратором. Сервер отдаёт пустое облако с reset:true
// и не принимает сейв, пока клиент не подтвердит, что стёр локальный прогресс.
// Иначе старый локальный сейв «воскресил» бы удалённый аккаунт.
function wipeLocalProgress() {
  try {
    localStorage.removeItem(getSaveKey());
    localStorage.removeItem(CLOUD_VER_KEY);
    localStorage.removeItem(CLOUD_BACKUP_KEY);
    localStorage.removeItem(CLOUD_DIRTY_KEY);
    localStorage.removeItem(REWARD_BASELINE_KEY);
  } catch (e) { /* ignore */ }
}

async function ackAccountReset(initData) {
  try {
    const res = await cloudFetch('/api/reset-ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData }),
    });
    if (!res.ok) return false;
    const json = await res.json().catch(function() { return null; });
    return !!(json && json.ok);
  } catch (e) {
    console.warn('[cloudsave] reset-ack failed:', e.message);
    return false;
  }
}

// Чистим локальный прогресс, подтверждаем сброс на сервере и начинаем заново.
async function applyAccountReset(initData) {
  const acked = await ackAccountReset(initData);
  window.__resetHandled = true;

  wipeLocalProgress();
  showCloudNotice('__accountResetShown', '♻️ Аккаунт сброшен',
    'Администратор удалил прогресс. Начинаем новую игру.');

  // resetGame() чистит сейв, сбрасывает состояние и перезагружает страницу.
  try {
    if (typeof resetGame === 'function') {
      resetGame();
      return acked;
    }
  } catch (e) { /* ignore */ }

  try { window.location.reload(); } catch (e) { /* ignore */ }
  return acked;
}
// ★ Сброс прогресса в процессе? (флаг живёт в памяти и переживает перезагрузку в localStorage)
// Активный сброс прямо сейчас (до перезагрузки): любые сохранения блокируем.
function isResettingNow() {
  try {
    if (window.isResetting) return true;
    if (typeof S !== 'undefined' && S && S.isResetting) return true;
    if (window.S && window.S.isResetting) return true;
  } catch (e) { /* ignore */ }
  return false;
}

// После перезагрузки остаётся метка «нужно залить чистый сейв»: пока она
// есть, облако нельзя применять (иначе старый прогресс вернётся), но сам
// чистый сейв отправлять можно и нужно.
function hasPendingProgressReset() {
  try {
    return localStorage.getItem(CLOUD_RESET_FLAG) === '1';
  } catch (e) {
    return false;
  }
}

function isResetInProgress() {
  return isResettingNow() || hasPendingProgressReset();
}

// ★ Локальный сейв может быть в компактном формате (sp=2, state.js).
// Перед любым использованием в облачной логике разворачиваем его.
function unpackLocalSavePayload(data) {
  try {
    return (typeof unpackSavePayload === 'function') ? unpackSavePayload(data) : data;
  } catch (e) {
    return data;
  }
}

function readLocalSave() {
  try {
    const raw = localStorage.getItem(getSaveKey());
    return raw ? unpackLocalSavePayload(JSON.parse(raw)) : null;
  } catch (e) {
    return null;
  }
}

// ★ Жёсткий потолок локального сейва. Система в формате sp=3 — ~120
// символов, т.е. 4 млн — это запас на экстремальную галактику и защита
// от «раздутого» сейва, который точно не влезет в квоту iOS WebView.
const CLOUD_LOCAL_SAVE_MAX_CHARS = 4 * 1024 * 1024;

function writeLocalSave(data) {
  // ★ Единая точка записи: state.js умеет освобождать квоту по приоритетам
  //   (логи → кэши → чужие ключи), а этот модуль пишет через него же,
  //   чтобы две копии одной логики не расходились.
  if (typeof writeLocalSavePayload === 'function') {
    const res = writeLocalSavePayload(data);
    if (res && res.ok) {
      if (res.attempt > 0) {
        console.warn('[cloudsave] сейв записан после освобождения места (' + res.bytes + ' символов)');
      }
      return true;
    }
    console.warn('[cloudsave] не удалось записать локальный сейв (' +
      ((res && res.bytes) || 0) + ' символов):', res && res.error);
    return false;
  }

  // Запасной путь, если state.js по какой-то причине не загрузился.
  let text;
  try {
    const packed = (typeof packSavePayload === 'function') ? packSavePayload(data) : data;
    text = JSON.stringify(packed);
  } catch (e) {
    return false;
  }
  if (text.length > CLOUD_LOCAL_SAVE_MAX_CHARS) {
    console.warn('[cloudsave] сейв больше потолка localStorage: ' +
      text.length + ' > ' + CLOUD_LOCAL_SAVE_MAX_CHARS + ' символов');
  }
  try {
    localStorage.setItem(getSaveKey(), text);
    return true;
  } catch (e) {
    try { localStorage.removeItem(CLOUD_BACKUP_KEY); } catch (e2) { /* ignore */ }
    try {
      localStorage.setItem(getSaveKey(), text);
      return true;
    } catch (e3) {
      console.warn('[cloudsave] не удалось записать локальный сейв (' +
        text.length + ' символов):', (e3 && e3.message) || e3);
      return false;
    }
  }
}

function localSavedAt() {
  const local = readLocalSave();
  return (local && typeof local.lastTick === 'number') ? local.lastTick : 0;
}

// ★ Смещение часов устройства относительно сервера (мс). Обновляется
//   по каждому успешному save: сервер возвращает своё saved_at, и мы
//   запоминаем разницу. Нужно, чтобы сравнивать «когда игрок сделал
//   действие» (часы клиента) с «когда сервер записал сейв» (его часы).
const CLOUD_OFFSET_KEY = 'accretion_server_offset';

function serverClockOffset() {
  try {
    const v = Number(localStorage.getItem(CLOUD_OFFSET_KEY));
    return isFinite(v) ? v : 0;
  } catch (e) { return 0; }
}

function noteServerClock(savedAt) {
  const t = Number(savedAt);
  if (!isFinite(t) || t <= 0) return;
  try { localStorage.setItem(CLOUD_OFFSET_KEY, String(Math.round(t - Date.now()))); } catch (e) { /* ignore */ }
}

// Когда (по серверным часам) был последний локальный сейв.
// 0 — старый сейв без метки: решает консервативная эвристика.
function localSaveServerTime(data) {
  const d = data || readLocalSave();
  const at = Number(d && d.savedAtLocal) || 0;
  if (!at) return 0;
  return at + serverClockOffset();
}

// Версия сейва, которую вернул сервер (0 — если её нет)
function cloudVersionFrom(json) {
  return (json && typeof json.version === 'number') ? json.version : 0;
}

// Битый/пустой облачный сейв не должен затирать прогресс
function isValidCloudSave(data) {
  return !!data && typeof data === 'object' && !!data.stage && !!data.lastTick;
}

// ★ Порядок фаз нужен только для одной защиты: если серверная версия
// не выросла, а локальный прогресс заметно выше облачного, значит локальный
// сейв не успел уйти на сервер (например, save падал с 400). Не откатываем его.
const CLOUD_STAGE_ORDER = ['cloud', 'condense', 'protostar', 'firstPlanet', 'system', 'galaxy'];

function cloudStageRank(stage) {
  const idx = CLOUD_STAGE_ORDER.indexOf(String(stage || ''));
  return idx < 0 ? 0 : idx;
}

function localProgressIsAhead(local, cloud) {
  if (!local || !cloud) return false;

  // Вспышка — раньше стадии: после неё stage законно сбрасывается назад,
  // а prestigeLevel/galaxies только растут.
  const localPrestige = Number(local.prestigeLevel) || 0;
  const cloudPrestige = Number(cloud.prestigeLevel) || 0;
  if (localPrestige !== cloudPrestige) return localPrestige > cloudPrestige;

  const localGalaxies = Number(local.galaxies) || 0;
  const cloudGalaxies = Number(cloud.galaxies) || 0;
  if (localGalaxies !== cloudGalaxies) return localGalaxies > cloudGalaxies;

  const localStage = cloudStageRank(local.stage);
  const cloudStage = cloudStageRank(cloud.stage);
  if (localStage !== cloudStage) return localStage > cloudStage;

  // Дальше — только монотонно растущие счётчики: их облако не может
  // «уменьшить» без Вспышки.
  const localSystems = Number(local.totalSystemsCreated) || 0;
  const cloudSystems = Number(cloud.totalSystemsCreated) || 0;
  if (localSystems !== cloudSystems) return localSystems > cloudSystems;

  if (Array.isArray(local.planets) && Array.isArray(cloud.planets) &&
      local.planets.length !== cloud.planets.length) {
    return local.planets.length > cloud.planets.length;
  }
  if (Array.isArray(local.otherSystems) && Array.isArray(cloud.otherSystems) &&
      local.otherSystems.length !== cloud.otherSystems.length) {
    return local.otherSystems.length > cloud.otherSystems.length;
  }

  // dustTotal — накопленная пыль, её нельзя «потратить». Небольшой запас
  // покрывает серверный тик, но не даёт выбросить реально бо́льший прогресс:
  // раньше требовалось «в 2 раза + 1 млн», из-за чего откаты выживали.
  const localTotal = Number(local.dustTotal) || 0;
  const cloudTotal = Number(cloud.dustTotal) || 0;
  if (localTotal > cloudTotal) {
    const slack = Math.max(1000, cloudTotal * 0.01);
    return localTotal > cloudTotal + slack;
  }
  return false;
}

// ★ Локальная Вспышка не может «откатиться» облаком: prestigeLevel/galaxies
//   только растут, а stage после Вспышки законно сбрасывается назад, поэтому
//   обычное сравнение стадий здесь дало бы ложное «облако впереди».
function localPrestigeIsAhead(local, cloud) {
  if (!local || !cloud) return false;
  return (Number(local.prestigeLevel) || 0) > (Number(cloud.prestigeLevel) || 0) ||
         (Number(local.galaxies) || 0) > (Number(cloud.galaxies) || 0);
}

// Общий арбитр: локальный сейв нельзя выбрасывать, если он впереди по
// Вспышке/галактикам или по накопленному прогрессу.
function localIsAhead(local, cloud) {
  return localPrestigeIsAhead(local, cloud) || localProgressIsAhead(local, cloud);
}

// Страховка: перед заменой локального сейва облачным сохраняем предыдущий
function backupLocalSave() {
  try {
    const prev = localStorage.getItem(getSaveKey());
    if (!prev) return;

    // ★ Любой крупный сейв НЕ дублируем в бэкап. При 3000+ систем основная
    //   запись — ~0.8 млн символов; вторая такая же копия вместе с логами
    //   упирается в квоту WebView, и игра пишет «не хватает памяти».
    //   Прогресс защищён первичным сейвом и облаком.
    if (prev.length > 250000) {
      try { localStorage.removeItem(CLOUD_BACKUP_KEY); } catch (e) { /* ignore */ }
      return;
    }
    const existing = localStorage.getItem(CLOUD_BACKUP_KEY);
    // ★ Не затираем хороший бэкап более слабым сейвом: иначе после
    // нескольких запусков единственная копия старого прогресса исчезнет.
    if (existing) {
      try {
        const prevData = JSON.parse(prev);
        const oldData = JSON.parse(existing);
        if (oldData && !localProgressIsAhead(prevData, oldData)) return;
      } catch (e) { /* битый бэкап — заменяем */ }
    }

    localStorage.setItem(CLOUD_BACKUP_KEY, prev);
  } catch (e) { /* нет места — не критично */ }
}

// Сейв из облака — тоже недоверенные данные (его мог записать
// подменённый клиент). Чистим опасные ключи и ограничиваем глубину.
const CLOUD_BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeCloudSave(value, depth) {
  const d = depth || 0;
  if (d > 12) return null;
  if (value === null) return null;

  const t = typeof value;
  if (t === 'number') return isFinite(value) ? value : 0;
  if (t === 'string' || t === 'boolean') return value;
  if (t !== 'object') return null;

  if (Array.isArray(value)) {
    const arr = [];
    const n = Math.min(value.length, 5000);
    for (let i = 0; i < n; i++) arr.push(sanitizeCloudSave(value[i], d + 1));
    return arr;
  }

  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (CLOUD_BAD_KEYS.has(k)) continue;
    out[k] = sanitizeCloudSave(value[k], d + 1);
  }
  return out;
}

function applyCloudSaveAuthoritative(cloudData, force) {
  // ★ Последний барьер: никакое облако не может затереть локальный прогресс,
  //   у которого ещё не было успешного save. Это главная защита от откатов
  //   только что сделанного действия (флот/металлы/пыль/планеты).
  if (!force && typeof isCloudDirty === 'function' && isCloudDirty()) {
    console.warn('[CloudSave] облако не применяю: есть несинхронизированный локальный прогресс');
    return false;
  }
  const safe = sanitizeCloudSave(cloudData);
  backupLocalSave();
  return applyCloudSaveToRuntime(safe || cloudData);
}

// ★ Ежедневка не должна откатываться облаком назад.
// Симптом: на телефоне забрали «день 3», через пару минут ПК со старым сейвом
// показал «день 2» и разрешил забрать его снова. Держим более поздний
// lastClaimedDay, при равенстве — более длинную серию.
function mergeDailyRewardMonotonic(cloudData) {
  try {
    if (!cloudData || typeof cloudData !== 'object') return cloudData;
    const local = (typeof S !== 'undefined' && S) ? S.dailyReward : null;
    if (!local || typeof local !== 'object') return cloudData;
    const dayIdx = (ts) => (typeof serverDayIndex === 'function')
      ? serverDayIndex(ts)
      : Math.floor((Number(ts) || 0) / 86400000);
    const localDay = Number(local.lastClaimedDay) || (Number(local.lastClaimed) > 0 ? dayIdx(local.lastClaimed) : 0);
    const cloudRw = (cloudData.dailyReward && typeof cloudData.dailyReward === 'object') ? cloudData.dailyReward : {};
    const cloudDay = Number(cloudRw.lastClaimedDay) || (Number(cloudRw.lastClaimed) > 0 ? dayIdx(cloudRw.lastClaimed) : 0);
    const localStreak = Math.max(0, Math.min(6, Number(local.day) || 0));
    const cloudStreak = Math.max(0, Math.min(6, Number(cloudRw.day) || 0));
    const keepLocal = localDay > cloudDay || (localDay === cloudDay && localStreak > cloudStreak);
    if (keepLocal) {
      cloudData.dailyReward = {
        day: localStreak,
        lastClaimed: Math.max(Number(local.lastClaimed) || 0, Number(cloudRw.lastClaimed) || 0),
        lastClaimedDay: localDay || cloudDay || 0,
      };
    } else if (cloudRw.lastClaimedDay === undefined && cloudDay > 0) {
      // Старый сейв без lastClaimedDay — фиксируем день, чтобы после загрузки не выдать повторно.
      cloudData.dailyReward = Object.assign({}, cloudRw, { lastClaimedDay: cloudDay });
    }
  } catch (e) { /* синхронизацию не ломаем */ }
  return cloudData;
}

// ═══════════════════════════════════════════════════════════════
//  СЛИЯНИЕ «ПРИОБРЕТЁННОГО» ПРОГРЕССА ПРИ ЗАГРУЗКЕ ОБЛАКА
//
//  Облачный сейв может быть старше локального: он сохранён на другом
//  устройстве или автосейвом ДО покупки. Заменять им локальный сейв
//  целиком нельзя — у игрока «откатывались» купленный флот, автоборона,
//  бустер, системы и настройки.
//
//  mergeOwnedProgress(local, cloud) возвращает копию облачного сейва,
//  в которой необратимые приобретения не уменьшаются:
//    • флот по типам, уровни и срок автобороны, срок бустера;
//    • трофеи, части/сборки Прайма, достижения (achievements/unlockedAch);
//    • techLevels, storageLevels, systems/totalSystemsCreated;
//    • планеты и otherSystems — если локально их больше;
//    • settings (звук/яркость) — выбор игрока на этом устройстве.
//  Остальные поля (ресурсы, таймеры, события, позиции) берутся из
//  облака: сервер остаётся источником правды по «живому миру».
//
//  Античит при этом НЕ ослабляется: слияние касается только владений,
//  ресурсы по-прежнему сверяет сервер (reconcileWallet), а щит/бустер в
//  режиме серверного кошелька — серверные права (entitlement). Поэтому
//  локальный бустер там не принимается: он мог быть нарисован клиентом.
// ═══════════════════════════════════════════════════════════════

function ownedNum(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function ownedNumberMax(a, b) {
  const x = Number(a);
  const y = Number(b);
  const nx = Number.isFinite(x) ? x : 0;
  const ny = Number.isFinite(y) ? y : 0;
  return nx > ny ? nx : ny;
}

// Пофайловое слияние объектов-счётчиков ({interceptor, cruiser, ...}).
function ownedCountersMax(localObj, cloudObj) {
  const out = {};
  const add = function (obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (CLOUD_BAD_KEYS.has(k)) continue;
      out[k] = ownedNumberMax(out[k], obj[k]);
    }
  };
  add(cloudObj);
  add(localObj);
  return out;
}

// Объединение массивов: локальные элементы идут первыми, ключ задаёт
// вызывающий. Так покупки/достижения с обоих устройств не теряются.
function ownedArrayUnion(localArr, cloudArr, keyFn) {
  const out = [];
  const seen = Object.create(null);
  const add = function (list) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      let key;
      try { key = keyFn(item, i); } catch (e) { key = null; }
      if (key === undefined || key === null || key === '') key = 'i:' + i;
      key = String(key);
      if (seen[key]) continue;
      seen[key] = true;
      out.push(item);
    }
  };
  add(localArr);
  add(cloudArr);
  return out;
}

// ★ Инвентарь сундуков: объединение по id, где «открыт» сильнее.
//   Без этого открытый на телефоне сундук возвращался из облака и его
//   можно было открыть второй раз (дубль Прайм-системы).
//   Открытые записи не удаляем — только помечаем opened:true.
function mergeChestInventory(localArr, cloudArr) {
  const out = [];
  const seen = Object.create(null);
  const add = function (list, isLocal) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '');
      if (!id) continue;
      const prev = seen[id];
      if (!prev) {
        const copy = {
          id: id,
          rewardKey: String(item.rewardKey || ''),
          source: String(item.source || 'admin'),
          grantedAt: ownedNum(item.grantedAt),
          opened: !!item.opened,
          openedAt: ownedNum(item.openedAt),
        };
        seen[id] = copy;
        out.push(copy);
      } else {
        // «Открыт» побеждает в любую сторону; дата открытия — более ранняя/поздняя?
        // Берём самую раннюю ненулевую, чтобы отметка не «переезжала».
        if (item.opened) prev.opened = true;
        const at = ownedNum(item.openedAt);
        if (at > 0 && (!prev.openedAt || at < prev.openedAt)) prev.openedAt = at;
        if (!prev.rewardKey && item.rewardKey) prev.rewardKey = String(item.rewardKey);
      }
    }
  };
  add(localArr, true);
  add(cloudArr, false);
  return out;
}

// ★ Список Прайм-объектов в живом S (активный + остальные системы).
//   Нужен, чтобы отличить «выдали новый объект» от «просто открыли сейв».
function collectPrimeKeysSnapshot() {
  const keys = [];
  if (typeof S === 'undefined' || !S) return keys;
  const push = function (data) {
    const key = data && data.objectKey ? String(data.objectKey) : null;
    if (key) keys.push(key);
  };
  push(S.primeSystem);
  const list = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  for (let i = 0; i < list.length; i++) {
    const sys = list[i];
    if (!sys) continue;
    if (i === (Number(S.activeSystemIdx) || 0) && S.primeSystem) continue;
    push(typeof primeDataOfSystem === 'function' ? primeDataOfSystem(sys) : (sys.primeData || sys.primeSystem));
  }
  return keys;
}

// ★ Только чтение облачного сейва: не применяет его и не трогает версию.
//   Нужно перед пушем dirty-сейва — забрать выдачи админа/поддержки.
async function fetchCloudSaveRaw() {
  if (!CLOUD_ENABLED) return null;
  const initData = getTgInitData();
  if (!initData) return null;
  try {
    const r = await cloudApi('/api/load', { initData });
    return (r && r.data) ? r.data : null;
  } catch (e) {
    console.warn('[cloudsave] raw load failed:', e && e.message);
    return null;
  }
}

// ★ Переносит в локальный S то, что выдано игроку не им самим (сундуки,
//   щиты, бустер, флот, автоборона). Без этого следующий push затёр бы
//   подарок админа в облаке: игрок так и не увидел бы сундук в инвентаре.
//   Возвращает количество полей, которые реально изменились.
function mergeCloudGiftsIntoLocal(cloudData) {
  if (!cloudData || typeof cloudData !== 'object' || typeof S === 'undefined' || !S) return 0;
  let changed = 0;

  if (Array.isArray(cloudData.chestInventory)) {
    const before = JSON.stringify(Array.isArray(S.chestInventory) ? S.chestInventory : []);
    S.chestInventory = mergeChestInventory(S.chestInventory, cloudData.chestInventory);
    if (JSON.stringify(S.chestInventory) !== before) changed++;
  }

  const maxInto = function (field) {
    const v = Number(cloudData[field]) || 0;
    if (v > (Number(S[field]) || 0)) { S[field] = v; changed++; }
  };
  maxInto('shieldUntil');
  maxInto('defenseShieldUntil');

  const cloudBoost = Number(cloudData.boosters && cloudData.boosters.incomeUntil) || 0;
  if (cloudBoost > (Number(S.boosters && S.boosters.incomeUntil) || 0)) {
    if (!S.boosters) S.boosters = { incomeUntil: 0 };
    S.boosters.incomeUntil = cloudBoost;
    changed++;
  }

  if (cloudData.fleet && typeof cloudData.fleet === 'object') {
    const merged = ownedCountersMax(S.fleet || {}, cloudData.fleet);
    if (JSON.stringify(merged) !== JSON.stringify(S.fleet || {})) {
      S.fleet = merged;
      changed++;
    }
  }

  // Автоборона: спорит только тот, у кого свежее метка состояния.
  const cAt = Number(cloudData.defenseStateAt) || 0;
  const lAt = Number(S.defenseStateAt) || 0;
  if (cAt > lAt) {
    S.nightDefenseLevel = ownedNum(cloudData.nightDefenseLevel);
    S.nightDefenseExpiresAt = ownedNum(cloudData.nightDefenseExpiresAt);
    S.defensePaidMetal = ownedNum(cloudData.defensePaidMetal);
    S.defenseTermSource = String(cloudData.defenseTermSource || '');
    S.defenseStateAt = cAt;
    if (!S.nightConfig) S.nightConfig = { mode: 'balanced', cometHours: 0, expeditionPercent: 0 };
    S.nightConfig.defenseEnabled = true;
    changed++;
  }

  return changed;
}

function mergeOwnedProgress(local, cloud) {
  if (!cloud || typeof cloud !== 'object') return cloud;
  if (!local || typeof local !== 'object') return cloud;

  try {
    const out = Object.assign({}, cloud);

    // ★ Граница Вспышки: облако уже на следующем уровне престижа.
    //   Вспышка ЗАКОННО уменьшает systems/totalSystemsCreated/planets/fleet,
    //   поэтому на устаревшем устройстве эти числа «больше» — и max()/
    //   длина массива воскрешали бы уничтоженный прогресс (телефон показывал
    //   старые данные и заново заливал их в облако).
    const prestigeBoundary =
      (Number(cloud.prestigeLevel) || 0) > (Number(local.prestigeLevel) || 0) ||
      (Number(cloud.galaxies) || 0) > (Number(local.galaxies) || 0);

    // 1. Счётчики, которые не могут уменьшиться: берём максимум.
    //    Для флота это осознанный компромисс: потеря покупки при сверке
    //    гораздо хуже, чем «вернувшиеся» из облака корабли, погибшие
    //    между автосейвами.
    const maxFields = [
      'nightDefenseLevel', 'nightDefenseExpiresAt',
      'primeParts', 'primeCrafts',
      'systems', 'totalSystemsCreated', 'systemCostFloor',
      'boosterDay', 'prestigeLevel', 'galaxies',
    ];
    // ★ Оплаченные/заработанные щиты не должны откатываться старым облаком.
    //   Вспышка их не сжигает (prestige.js их сохраняет), поэтому max берём
    //   даже на границе престижа.
    out.shieldUntil = ownedNumberMax(local.shieldUntil, cloud.shieldUntil);
    out.defenseShieldUntil = ownedNumberMax(local.defenseShieldUntil, cloud.defenseShieldUntil);

    for (let i = 0; i < maxFields.length; i++) {
      const f = maxFields[i];
      if (prestigeBoundary) continue; // сброшенное Вспышкой берём из облака
      const lv = local[f];
      const cv = cloud[f];
      if (lv === undefined && cv === undefined) continue;
      // Массивы (совместимость со старыми/тестовыми сейвами) числом не
      // сливаем — их длину обрабатывает пункт 5.
      if (Array.isArray(lv) || Array.isArray(cv)) continue;
      out[f] = ownedNumberMax(lv, cv);
    }

    // ★ Автоборона: у покупки и у ручного «ВЫКЛ» есть метка defenseStateAt.
    //   Без этого max() воскрешал бы выключенную оборону из облака —
    //   игрок получал бы 70% возврата и сохранял активный срок (эксплойт).
    //   Свежая сторона побеждает ЦЕЛИКОМ, включая нулевой срок.
    if (!prestigeBoundary) {
      const lAt = Number(local.defenseStateAt) || 0;
      const cAt = Number(cloud.defenseStateAt) || 0;
      if (lAt > cAt) {
        out.nightDefenseLevel = ownedNum(local.nightDefenseLevel);
        out.nightDefenseExpiresAt = ownedNum(local.nightDefenseExpiresAt);
        out.defensePaidMetal = ownedNum(local.defensePaidMetal);
        out.defenseTermSource = String(local.defenseTermSource || '');
        out.defenseStateAt = lAt;
      } else if (cAt > lAt) {
        out.nightDefenseLevel = ownedNum(cloud.nightDefenseLevel);
        out.nightDefenseExpiresAt = ownedNum(cloud.nightDefenseExpiresAt);
        out.defensePaidMetal = ownedNum(cloud.defensePaidMetal);
        out.defenseTermSource = String(cloud.defenseTermSource || '');
        out.defenseStateAt = cAt;
      }
    }

    // 2. Словари уровней/кораблей: максимум по каждому ключу.
    const counterFields = ['fleet', 'storageLevels', 'techLevels'];
    for (let i = 0; i < counterFields.length; i++) {
      const f = counterFields[i];
      if (prestigeBoundary && f === 'fleet') continue; // флот сброшен Вспышкой
      if (local[f] === undefined && cloud[f] === undefined) continue;
      out[f] = ownedCountersMax(local[f], cloud[f]);
    }

    // 2b. Инвентарь сундуков — оплаченные/выданные администратором предметы.
    //      Объединяем даже на границе Вспышки: престиж их не сжигает.
    if (local.chestInventory !== undefined || cloud.chestInventory !== undefined) {
      out.chestInventory = mergeChestInventory(local.chestInventory, cloud.chestInventory);
    }

    // 2c. Частично вложенное в улучшении хранилища и в магазине систем —
    //      терять нельзя. Раньше storageProgress/systemShopProgress не
    //      сливались: после перезахода облако возвращало «вложения в ноль»,
    //      и игрок видел, что улучшение хранилища откатилось. Уровни уже
    //      слиты выше, поэтому для progress берём сторону с большим уровнем,
    //      а при равных — максимум вложенного.
    if (local.storageProgress !== undefined || cloud.storageProgress !== undefined) {
      const lvL = (local.storageLevels && typeof local.storageLevels === 'object') ? local.storageLevels : {};
      const lvC = (cloud.storageLevels && typeof cloud.storageLevels === 'object') ? cloud.storageLevels : {};
      const lp = (local.storageProgress && typeof local.storageProgress === 'object') ? local.storageProgress : {};
      const cp = (cloud.storageProgress && typeof cloud.storageProgress === 'object') ? cloud.storageProgress : {};
      const merged = {};
      const keys = ['dust', 'energy', 'civ'];
      for (let i = 0; i < keys.length; i++) {
        const res = keys[i];
        const ll = Number(lvL[res]) || 1;
        const cl = Number(lvC[res]) || 1;
        merged[res] = (ll > cl) ? ownedNum(lp[res])
          : (cl > ll ? ownedNum(cp[res]) : ownedNumberMax(lp[res], cp[res]));
      }
      out.storageProgress = merged;
    }
    if (local.systemShopProgress !== undefined || cloud.systemShopProgress !== undefined) {
      out.systemShopProgress = ownedCountersMax(local.systemShopProgress, cloud.systemShopProgress);
    }

    // 3. Бустер. В режиме серверного кошелька единственный источник —
    //    серверное право (entitlement, см. overlayBoosterEntitlement в
    //    server.js): локальное значение может быть нарисовано, поэтому
    //    облако не перебиваем. Вне этого режима бустер покупается
    //    локально — сохраняем более поздний срок.
    if (local.boosters || cloud.boosters) {
      const lb = (local.boosters && typeof local.boosters === 'object') ? local.boosters : {};
      const cb = (cloud.boosters && typeof cloud.boosters === 'object') ? cloud.boosters : {};
      const merged = prestigeBoundary ? Object.assign({}, cb) : Object.assign({}, cb, lb);
      merged.incomeUntil = prestigeBoundary
        ? ownedNum(cb.incomeUntil)
        : ((typeof window !== 'undefined' && window.__serverWallet === true)
          ? ownedNum(cb.incomeUntil)
          : ownedNumberMax(lb.incomeUntil, cb.incomeUntil));
      out.boosters = merged;
    }

    // 4. Достижения и трофеи — объединение, а не замена.
    if (!prestigeBoundary) {
      out.achievements = ownedArrayUnion(local.achievements, cloud.achievements,
        function (v) { return v; });
    }
    if (!prestigeBoundary) {
      out.trophyContracts = ownedArrayUnion(local.trophyContracts, cloud.trophyContracts,
        function (c) { return (c && (c.id || (c.type + '|' + c.value + '|' + c.createdAt))) || ''; });
      out.activeTrophyEffects = ownedArrayUnion(local.activeTrophyEffects, cloud.activeTrophyEffects,
        function (e) { return (e && (e.type + '|' + e.value + '|' + e.expiresAt)) || ''; });
    }
    if (local.unlockedAch || cloud.unlockedAch) {
      out.unlockedAch = Object.assign({}, cloud.unlockedAch || {}, local.unlockedAch || {});
    }

    // 5. Купленные системы/планеты не исчезают: если локально их больше,
    //    оставляем локальный набор.
    if (!prestigeBoundary &&
        Array.isArray(local.planets) && Array.isArray(cloud.planets) &&
        local.planets.length > cloud.planets.length) {
      out.planets = local.planets;
    }
    if (!prestigeBoundary &&
        Array.isArray(local.otherSystems) && Array.isArray(cloud.otherSystems) &&
        local.otherSystems.length > cloud.otherSystems.length) {
      out.otherSystems = local.otherSystems;
    }

    // 6. Настройки устройства: локальные звук/яркость приоритетнее
    //    облачных (общий аккаунт не должен включать звук, который
    //    игрок выключил здесь).
    if (local.settings && typeof local.settings === 'object') {
      const cloudSettings = (cloud.settings && typeof cloud.settings === 'object') ? cloud.settings : {};
      out.settings = Object.assign({}, cloudSettings, local.settings);
    }
    // 6б. Накопленный прогресс не откатывается, даже если облако принято:
    //     dustTotal нельзя потратить, а фазы проходятся только вперёд.
    if (!prestigeBoundary) {
      const localDustTotal = Number(local.dustTotal) || 0;
      const cloudDustTotal = Number(cloud.dustTotal) || 0;
      if (localDustTotal > cloudDustTotal) out.dustTotal = local.dustTotal;
      if (local.phaseProgress && typeof local.phaseProgress === 'object') {
        const cloudPhase = (cloud.phaseProgress && typeof cloud.phaseProgress === 'object')
          ? cloud.phaseProgress : {};
        const mergedPhase = Object.assign({}, cloudPhase);
        Object.keys(local.phaseProgress).forEach(function(k) {
          const lv = Number(local.phaseProgress[k]) || 0;
          const cv = Number(cloudPhase[k]) || 0;
          if (lv > cv) mergedPhase[k] = lv;
        });
        out.phaseProgress = mergedPhase;
      }
    }

    // 7. Стадия не откатывается назад (например, локально уже галактика,
    //    а устаревшее облако ещё система).
    const localStageRank = cloudStageRank(local.stage);
    const cloudStageRankNow = cloudStageRank(cloud.stage);
    if (!prestigeBoundary && localStageRank > cloudStageRankNow) out.stage = local.stage;

    return out;
  } catch (e) {
    console.warn('[CloudSave] слияние прогресса не удалось, применяем облако:', e);
    return cloud;
  }
}

// ★ Нерф откатов: сервер больше не присылает обязательный clamped-патч.
// Если старый сервер всё же прислал clamped, клиент НЕ применяет его:
// ресурсы и прогресс остаются локальными, а расхождение уходит в админку.


// ★ Применение серверного сейва ВНУТРИ cloudSaveGame(). loadGame() может
// вызвать checkAchievements() → saveGame(), и без этого флага мы бы
// запланировали ещё один save из самого процесса save.
function applyCloudSaveInternal(cloudData, force) {
  const prev = _cloudSaveInternal;
  _cloudSaveInternal = true;
  try {
    return applyCloudSaveAuthoritative(cloudData, force);
  } finally {
    _cloudSaveInternal = prev;
  }
}

// ─── Сетевой слой ───────────────────────────────────────────────
async function cloudApi(path, payload) {
  const res = await cloudFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    const msg = (data && data.error) ? data.error : ('HTTP ' + res.status);
    const err = new Error(msg);
    err.status = res.status;
    if (data && data.code) err.code = data.code;
    throw err;
  }
  return data;
}

// ─── keepalive: лимит 64 KiB и ретрай без keepalive ─────────────
// Chrome / Telegram WebView отклоняют keepalive-запрос с телом больше
// 64 KiB МГНОВЕННО: fetch реджектится TypeError, в Network видно
// status 0 / size 0. Поэтому большие сейвы шлём обычным fetch, а если
// keepalive всё-таки упал на сети — один раз повторяем без него.
const CLOUD_KEEPALIVE_MAX_BYTES = 60 * 1024; // запас до лимита 64 KiB

function utf8ByteLength(str) {
  const s = String(str == null ? '' : str);
  try {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(s).length;
  } catch (e) { /* ниже фолбэк */ }
  // Фолбэк: UTF-16 code unit в UTF-8 занимает не больше 3 байт.
  return s.length * 3;
}

function canUseKeepalive(bodyBytes) {
  return bodyBytes > 0 && bodyBytes <= CLOUD_KEEPALIVE_MAX_BYTES;
}

async function postCloudSave(body, keepalive) {
  const bytes = utf8ByteLength(body);
  function request(withKeepalive) {
    const opts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      keepalive: !!withKeepalive,
    };
    // ★ keepalive — ровно один раз и только на активный адрес: если WebView
    // отклонил слишком большое тело, повторять его на запасных адресах нет смысла.
    // Повтор без keepalive уже пользуется failover-ом cloudFetch.
    if (withKeepalive) return fetch(CLOUD_API + '/api/save', opts);
    return cloudFetch('/api/save', opts);
  }
  try {
    const res = await request(keepalive);
    console.log('[CloudSave] POST /api/save', { bytes: bytes, keepalive: !!keepalive, status: res.status });
    return res;
  } catch (e) {
    console.warn('[CloudSave] POST /api/save failed',
      { bytes: bytes, keepalive: !!keepalive, error: (e && e.message) || String(e) });
    if (!keepalive) throw e;
    // keepalive не должен ломать сохранение — один повтор обычным fetch.
    console.warn('[CloudSave] повтор POST /api/save без keepalive');
    const res = await request(false);
    console.log('[CloudSave] POST /api/save (retry)', { bytes: bytes, keepalive: false, status: res.status });
    return res;
  }
}

// ─── Сохранить в облако ─────────────────────────────────────────
async function cloudSaveGame(options) {
  if (!CLOUD_ENABLED) return { ok: false, error: 'cloud-disabled' };
  if (isResettingNow()) return { ok: false, error: 'resetting' }; // ★ не сохраняем во время сброса
  const initData = getTgInitData();
  if (!initData) return { ok: false, error: 'not-telegram' };
  // Параллельные сохранения не нужны: сервер всё равно ответит 409/429.
  if (_cloudSaveInFlight > 0) return { ok: false, error: 'in-flight' };

  // ★ keepalive ТОЛЬКО при явном запросе (beforeunload / закрытие вкладки).
  // Обычное автосохранение идёт без keepalive, чтобы не падать на лимите 64 KiB.
  const wantKeepalive = !!(options && options.keepalive === true);
  _cloudSaveInFlight++;
  try {
    // ★ saveGame() сам вызовет autoSaveToCloud(true); защита от рекурсии —
    // проверка _cloudSaveInFlight в autoSaveToCloud().
    _cloudSaveInternal = true;
    let localOk = true;
    try {
      if (typeof saveGame === 'function') localOk = saveGame();
    } finally {
      _cloudSaveInternal = false;
    }
    // ★ Ревизия, которую фактически отправляем. Если за время запроса
    //   игрок успел сделать ещё действие, __saveRev вырастет, и успех/409
    //   НЕ должны считать локальный прогресс синхронизированным.
    const sentRev = (typeof window !== 'undefined' && Number(window.__saveRev)) || 0;
    // ★ Если локальная запись упала (квота localStorage), не отправляем
    //   старый снимок из localStorage как «текущий»: ниже возьмём живой
    //   снимок S (window.__lastSaveSnapshot), чтобы прогресс не потерялся
    //   совсем — ни локально, ни в облаке.

    // ★ В режиме кошелька сначала сообщаем серверу о «прочем» доходе.
    if (window.__serverWallet) {
      try { await reportRewards(); } catch (e) { /* отчёт не критичен */ }
    }

    let saveData = readLocalSave();
    // ★ Если локальная запись упала (квота), шлём живой снимок S, а не
    //   старый сейв из localStorage: облако остаётся единственной копией.
    if (localOk === false) {
      const live = (typeof window !== 'undefined' && window.__lastSaveSnapshot) || null;
      if (live && typeof live === 'object') {
        saveData = live;
        console.warn('[CloudSave] локальный сейв не записался — отправляем живой снимок S');
      } else {
        return { ok: false, error: 'local-save-failed' };
      }
    }
    if (!saveData) return { ok: false, error: 'no-save' };

    const baseVersion = getCloudVersion();
    // ★ Тело собираем ОДИН раз: размер нужен, чтобы решить про keepalive.
    const body = JSON.stringify({
      initData, saveData, baseVersion,
      reset: hasPendingProgressReset(),
    });
    const bodyBytes = utf8ByteLength(body);
    const keepalive = wantKeepalive && canUseKeepalive(bodyBytes);
    if (wantKeepalive && !keepalive) {
      console.log('[CloudSave] сейв большой (' + bodyBytes + ' B > ' +
        CLOUD_KEEPALIVE_MAX_BYTES + ' B): keepalive выключен');
    }
    const response = await postCloudSave(body, keepalive);
    // ★ КОНФЛИКТ: на сервере уже новее (играли с другого устройства).
    if (response.status === 409) {
      const conflict = await response.json().catch(function() { return null; });
      const cloud = conflict && conflict.data;
      if (conflict && conflict.authoritative) window.__serverWallet = true;

      const serverVersion = cloudVersionFrom(conflict);
      // ★ Версию двигаем только вместе с фактическим применением/ретраем.
      //   Иначе pollCloudVersion навсегда пропустит это облако.
      // ★ Мы только что сбросили прогресс: старый облачный сейв применять
      //   нельзя ни при каком раскладе — берём серверную версию как базу
      //   и досылаем чистый сейв (сервер примет его с reset:true).
      if (hasPendingProgressReset()) {
        console.warn('[Save] 409 во время сброса — перезаписываем облако чистым сейвом v' + serverVersion);
        setCloudVersion(serverVersion);
        markCloudDirty();
        scheduleCloudRetry(CLOUD_SAVE_MIN_INTERVAL_MS);
        return { ok: false, conflict: 'reset-override', version: serverVersion };
      }

      // ★ Аудит «оплаченных возможностей» больше не откатывает прогресс:
      // планеты/системы и кошелёк остаются у игрока. Просто досылаем сейв.
      if (conflict && conflict.reason === 'capability') {
        console.warn('[Save] 409: capability — досылаем свой сейв v' + serverVersion);
        setCloudVersion(serverVersion);
        scheduleCloudRetry(CLOUD_SAVE_MIN_INTERVAL_MS);
        return { ok: false, conflict: 'capability', version: serverVersion };
      }

      // ★ Потерянный ответ: наша же запись дошла до сервера, а ответ
      // потерялся. Локальный прогресс впереди облака — не откатываем его,
      // а берём серверную версию как базу и досылаем свой сейв.
      // ★ Арбитр конфликта — локальное действие + фактический прогресс.
      //   Раньше здесь решала эвристика по стадии/пыли/dustTotal. Покупка
      //   флота или металлов её не увеличивала, поэтому свежий локальный
      //   сейв считался «старым», и облако откатывало только что сделанное
      //   действие. Теперь облако побеждает только если (а) сервер записал
      //   ПОЗЖЕ нашего действия (с запасом 5 с) И (б) прогресс в облаке
      //   действительно больше (иначе это cron дотянул старый сейв).
      const localNow = readLocalSave();
      const revNow = (typeof window !== 'undefined' && Number(window.__saveRev)) || 0;
      const newActionDuringFlight = revNow !== sentRev;
      const localClock = localSaveServerTime(localNow);
      const cloudClock = Number(conflict && conflict.saved_at) || 0;
      const hasClock = localClock > 0 && cloudClock > 0;
      const cloudAhead = isValidCloudSave(cloud) && localIsAhead(cloud, localNow);
      const cloudNewer = hasClock
        ? (cloudClock > localClock + 5000 && cloudAhead)
        : !(isValidCloudSave(cloud) && localIsAhead(localNow, cloud));
      const keepLocal = newActionDuringFlight || !cloudNewer;

      if (keepLocal && isValidCloudSave(cloud)) {
        console.warn('[Save] 409: локальный прогресс новее облака — не откатываем, досылаем (база v' + serverVersion + ')' +
          (newActionDuringFlight ? ', было новое действие во время запроса' : ''));
        setCloudVersion(serverVersion);
        markCloudDirty();
        scheduleCloudRetry(CLOUD_SAVE_MIN_INTERVAL_MS);
        return { ok: false, conflict: 'local-ahead', version: serverVersion };
      }
      // ★ Локальная запись провалилась (квота) — сравнивать не с чем:
      //   сохраняем локальный прогресс и досылаем его, а не теряем действие.
      if (keepLocal && !isValidCloudSave(cloud)) {
        setCloudVersion(serverVersion);
        markCloudDirty();
        scheduleCloudRetry(CLOUD_SAVE_MIN_INTERVAL_MS);
        return { ok: false, conflict: 'local-kept', version: serverVersion };
      }

      // Сервер главнее: принимаем его сейв и не перезаписываем чужой прогресс.
      if (isValidCloudSave(cloud)) {
        clearCloudDirty(); // решение принято: облако действительно новее
        applyCloudSaveInternal(cloud, true);
        setCloudVersion(serverVersion);
        clearCloudDirty(); // приняли серверную версию — локальные изменения больше не висят
        console.warn('[Save] 409: облако новее — применено v' + serverVersion);
        return { ok: false, conflict: 'cloud-newer', saved_at: conflict.saved_at, version: serverVersion };
      }

      console.warn('[Save] 409: конфликт не разрешён (v' + serverVersion + ')');
      return { ok: false, conflict: 'unresolved', version: serverVersion };
    }

    if (response.status === 401) {
      console.warn('[CloudSave] Сервер отклонил initData (401). Сохранение отключено.');
      return { ok: false, error: 'unauthorized', status: 401 };
    }

    // ★ Аккаунт сброшен администратором: пока не подтверждён сброс, сейв не
    // принимается (иначе старый локальный прогресс вернул бы аккаунт).
    if (response.status === 410) {
      const resetData = await response.json().catch(function() { return null; });
      if (resetData && resetData.code === 'account_reset') {
        console.warn('[CloudSave] save rejected: нужен сброс аккаунта');
        if (window.__resetHandled !== true) {
          // Админ удалил аккаунт, пока игрок был в игре — сбрасываемся.
          await applyAccountReset(initData);
        } else {
          // Локальный прогресс уже очищен — просто подтверждаем сброс.
          await ackAccountReset(initData);
          scheduleCloudRetry(1500);
        }
        return { ok: false, error: 'account-reset', status: 410 };
      }
    }

    // ★ 429 — не ошибка данных, а лимит частоты. Не пугаем игрока тостом,
    // просто повторим отправку позже.
    if (response.status === 429) {
      let errData = null;
      try { errData = await response.json(); } catch (e) { errData = null; }
      const msg = (errData && errData.error) ? errData.error : 'Too frequent';
      const retryAfter = /hour/i.test(msg) ? 60000 : CLOUD_SAVE_MIN_INTERVAL_MS;
      console.warn('[CloudSave] save throttled:', msg, 'retry in', retryAfter, 'ms');
      return { ok: false, error: 'rate-limited', status: 429, retryAfter: retryAfter };
    }

    // ★ Любой не-2xx — это НЕ успешное сохранение. Раньше 400/500
    // попадали в ветку success и клиент думал, что сейв ушёл.
    if (!response.ok) {
      let errData = null;
      try { errData = await response.json(); } catch (e) { errData = null; }
      const errMsg = (errData && errData.error) ? errData.error : ('HTTP ' + response.status);
      console.warn('[CloudSave] save rejected:', response.status, errMsg);
      // 5xx — временный сбой сервера/хостинга: не пугаем игрока, повторяем тихо.
      const transient = response.status >= 500 && response.status <= 599;
      return { ok: false, error: errMsg, status: response.status, network: transient };
    }

    const r = await response.json();
    if (r && r.authoritative) window.__serverWallet = true;

    // ★ Сервер сверяет баланс только для аудита и больше не откатывает
    // ресурсы. Старый clamped-ответ игнорируем: покупки и прогресс живут.
    if (r && r.clamped) {
      console.warn('[CloudSave] сервер прислал clamped, но баланс не откатываем:', r.clamped.join(','));
    }

    if (r && typeof r.version === 'number') setCloudVersion(r.version);
    // ★ Запоминаем смещение часов по серверному saved_at: следующий конфликт
    //   решается по реальному времени, а не по эвристике.
    noteServerClock(r && r.saved_at);
    // ★ Снимаем dirty только если за время запроса НЕ появилось новых
    //   действий. Иначе следующий poll/старт увидел бы «всё синхронизировано»
    //   и мог применить это же облако поверх свежего действия.
    const revAfter = (typeof window !== 'undefined' && Number(window.__saveRev)) || 0;
    if (revAfter === sentRev) {
      clearCloudDirty(); // сервер подтвердил именно эту ревизию
    } else {
      console.warn('[Save] облако подтвердило v' + ((r && r.version) || '?') +
        ', но локально уже есть новое действие — досылаем позже');
      markCloudDirty();
      scheduleCloudRetry(1000);
    }
    _cloudNetworkFailStreak = 0; // успешная запись — ретраи больше не нужны
    // Чистый сейв после сброса успешно записан — снова разрешаем синхронизацию.
    try { sessionStorage.removeItem(CLOUD_RESET_SKIP_KEY); } catch (e) { /* ignore */ }
    // Чистый сейв дошёл до сервера — метка сброса больше не нужна.
    try { localStorage.removeItem(CLOUD_RESET_FLAG); } catch (e) { /* ignore */ }
    console.log('[Save] облако: сохранено v' + ((r && r.version) || '?') +
      ', bytes=' + bodyBytes + ', keepalive=' + keepalive);
    return { ok: true, saved_at: r && r.saved_at, clamped: r && r.clamped };
  } catch (e) {
    const isNetwork = !e || typeof e.status !== 'number';
    const status = isNetwork ? 0 : e.status;
    console.warn('[cloudSave] save failed:', (e && e.message) || String(e),
      '| status:', status, '| network:', isNetwork);
    if (isNetwork) {
      // Прогресс не ушёл в облако — dirty-флаг обязан остаться, чтобы
      // autoSaveToCloud() повторил отправку позже.
      try { markCloudDirty(); } catch (markErr) { /* ignore */ }
    }
    return { ok: false, error: (e && e.message) || 'network error', status: status, network: isNetwork };
  } finally {
    _cloudSaveInFlight--;
  }
}

// ★ Единая точка автосохранения в облако для игровых модулей.
// force=true — сохраняем немедленно (критичные действия: покупки, сборка планет).
let _autoCloudLastAt = 0;
let _autoCloudRetryTimer = null;
let _autoCloudRetryAt = 0;

function scheduleCloudRetry(delayMs) {
  const delay = Math.max(500, Math.floor(Number(delayMs) || CLOUD_SAVE_MIN_INTERVAL_MS));
  const due = Date.now() + delay;
  // ★ Более ранний запрос важнее: после Вспышки нельзя ждать 60-секундный
  //   сетевой ретрай, поставленный раньше.
  if (_autoCloudRetryTimer && _autoCloudRetryAt <= due) return;
  if (_autoCloudRetryTimer) clearTimeout(_autoCloudRetryTimer);
  _autoCloudRetryAt = due;
  _autoCloudRetryTimer = setTimeout(function() {
    _autoCloudRetryTimer = null;
    _autoCloudRetryAt = 0;
    autoSaveToCloud(true);
  }, delay);
  // В Node-тестах таймер не должен держать процесс живым.
  if (_autoCloudRetryTimer && typeof _autoCloudRetryTimer.unref === 'function') {
    _autoCloudRetryTimer.unref();
  }
}

// ★ Сетевые ошибки повторяем ограниченное число раз с нарастающей паузой,
// чтобы не зациклить ретраи и не заспамить сервер.
let _cloudNetworkFailStreak = 0;
let _cloudPushFailStreak = 0;
const CLOUD_MAX_NETWORK_RETRIES = 5;

function scheduleNetworkRetry() {
  _cloudNetworkFailStreak++;
  if (_cloudNetworkFailStreak > CLOUD_MAX_NETWORK_RETRIES) {
    console.warn('[CloudSave] сеть недоступна: ретраи приостановлены до следующего действия');
    return;
  }
  const delay = Math.min(60000,
    CLOUD_SAVE_MIN_INTERVAL_MS * Math.pow(2, _cloudNetworkFailStreak - 1));
  console.log('[CloudSave] повтор сохранения через', delay, 'мс (попытка', _cloudNetworkFailStreak + ')');
  scheduleCloudRetry(delay);
}

function autoSaveToCloud(force, useKeepalive, opts) {
  try {
    if (isResettingNow()) return false;
    // Вне Telegram ничего не сохраняем — никаких 401 и «фантомных» сейвов.
    if (!isCloudAvailable()) return false;
    // ★ До завершения первой синхронизации не пушим: иначе самый первый
    //   saveGame() заливает устаревший локальный сейв поверх облачного
    //   (и телефон потом показывает старые данные).
    if (window.__cloudStartSettled === false) return false;

    // ★ Защита от рекурсии: cloudSaveGame() вызывает saveGame(), а saveGame()
    // снова зовёт autoSaveToCloud(true). Внутренний вызов не должен планировать
    // ретрай, иначе получится бесконечное сохранение раз в 12 секунд.
    if (_cloudSaveInFlight > 0) {
      // На закрытии страницы таймер уже не сработает — не планируем его.
      if (!_cloudSaveInternal && force && !(opts && opts.immediate)) scheduleCloudRetry(1000);
      return false;
    }

    const now = Date.now();
    const minGap = (opts && opts.immediate)
      ? 0
      : (force ? CLOUD_SAVE_MIN_INTERVAL_MS : 20000);
    if (now - _autoCloudLastAt < minGap) {
      // Действие важное, но сервер ещё в лимите — отправим последнее состояние позже.
      if (force) scheduleCloudRetry(minGap - (now - _autoCloudLastAt) + 100);
      return false;
    }
    _autoCloudLastAt = now;

    // ★ keepalive только при закрытии вкладки (beforeunload). Обычный автосейв — без него.
    const p = cloudSaveGame({ keepalive: !!useKeepalive });
    if (p && typeof p.then === 'function') {
      p.then(function(res) {
        if (!res) return;
        if (res.ok) {
          _cloudNetworkFailStreak = 0; // успех — счётчик ретраев сброшен
          return;
        }
        if (res.status === 429) {
          scheduleCloudRetry(res.retryAfter || CLOUD_SAVE_MIN_INTERVAL_MS);
        } else if (res.status === 0 || res.network === true) {
          // Сеть / отказ keepalive: прогресс остаётся локально, повторим.
          scheduleNetworkRetry();
        }
      }).catch(function() { /* сеть недоступна */ });
    }
    return true;
  } catch (e) {
    console.warn('[CloudSave] autoSaveToCloud error:', e);
    return false;
  }
}

// ─── Загрузить из облака (ручная/внутренняя загрузка) ───────────
async function cloudLoadGame(force) {
  if (!CLOUD_ENABLED) return { ok: false, error: 'cloud-disabled' };
  const initData = getTgInitData();
  if (!initData) return { ok: false, error: 'not-telegram' };

  try {
    const r = await cloudApi('/api/load', { initData });
    if (!r || !r.data) return { ok: false, error: 'no-cloud-save' };

    const serverVersion = cloudVersionFrom(r);
    if (!force && serverVersion > 0 && serverVersion <= getCloudVersion()) {
      setCloudVersion(serverVersion);
      return { ok: false, error: 'local-newer', saved_at: r.saved_at };
    }

    if (r.authoritative === true) window.__serverWallet = true;
    // ★ Сначала применяем. Если есть несинхронизированное действие —
    //   облако не трогает прогресс, и версию двигать нельзя.
    const applied = applyCloudSaveAuthoritative(r.data, force === true);
    if (!applied) return { ok: false, error: 'local-dirty', saved_at: r.saved_at };
    setCloudVersion(serverVersion);
    return { ok: true, saved_at: r.saved_at, applied: true };
  } catch (e) {
    if (e && e.status === 410 && e.code === 'account_reset') {
      console.warn('[cloudsave] аккаунт сброшен администратором — начинаем заново');
      await applyAccountReset(initData);
      return { ok: false, error: 'account-reset', status: 410 };
    }
    console.warn('[cloudsave] load failed:', e.message);
    return { ok: false, error: e.message, status: e.status };
  }
}

// ─── Синхронизация при старте ───────────────────────────────────
async function cloudSync() {
  if (isResetInProgress()) return { ok: false, error: 'resetting' };
  if (!CLOUD_AUTOSYNC || !isCloudAvailable()) return { ok: false, error: 'unavailable' };

  try {
    if (sessionStorage.getItem(CLOUD_SYNC_FLAG)) return { ok: false, error: 'already-synced' };
    sessionStorage.setItem(CLOUD_SYNC_FLAG, '1');
  } catch (e) { /* sessionStorage может быть недоступен */ }

  return cloudLoadGame(false);
}

// ★ Облако ЯВНО впереди локального «грязного» сейва?
//   Тогда локальный сейв — это устаревшее устройство (например, ПК со старой
//   галактикой), и отправлять его нельзя: он затрёт телефон. Читаем облако
//   через peek (без живого тика и без записи) и сравниваем прогресс.
//   ★ Сравниваем только в одну сторону (облако → локальный): «локальный не
//   впереди» мало, потому что локальная пыль/действия могут быть больше при
//   равном dustTotal, и такой прогресс терять нельзя.
async function cloudClearlyAhead(initData) {
  if (!initData) return false;
  try {
    const res = await cloudFetch('/api/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: initData, peek: true })
    });
    if (!res || !res.ok) return false;
    const json = await res.json().catch(function () { return null; });
    const cloud = json && json.data;
    if (!cloud || typeof cloud !== 'object') return false;
    const local = readLocalSave();
    if (!local) return false;
    // ★ Только эвристика по фактическому прогрессу (стадия/системы/
    //   планеты/престиж/dustTotal). Время записи серверного сейва здесь НЕ
    //   решает: сервер мог «прожить» мир уже после нашего действия (cron
    //   дотянул старый сейв), и по времени облако выглядело бы новее —
    //   действие игрока пропадало. Если локальный прогресс не меньше
    //   облачного, dirty-сейв досылается, а не затирается.
    return localIsAhead(cloud, local);
  } catch (e) {
    console.warn('[Sync] сверка с облаком перед отправкой dirty не удалась:', (e && e.message) || e);
    return false;
  }
}

// ★ Применяет облачный сейв к уже запущенной игре БЕЗ location.reload():
// в Telegram WebApp перезагрузка может блокироваться, и данные «теряются».
function applyCloudSaveToRuntime(cloudData) {
  if (!cloudData || typeof cloudData !== 'object') return false;

  // ★ Снимок Прайм-объектов ДО применения: выдачи админки/облака раньше
  //   приходили молча — теперь по ним показывается подтверждение.
  const primesBefore = collectPrimeKeysSnapshot();
  const hadLocalSave = !!readLocalSave();
  // ★ Сначала сливаем с локальным сейвом «приобретённое» (флот, автоборона,
  //   бустер, системы, настройки): устаревшее облако не должно откатывать
  //   покупки. Локальным источником берём живую S, а без неё — сохранённый сейв.
  const mergeLocal = (typeof S !== 'undefined' && S && typeof S === 'object')
    ? S : readLocalSave();
  if (mergeLocal && mergeLocal !== cloudData) {
    cloudData = mergeOwnedProgress(mergeLocal, cloudData);
  }
  // ★ Облако со старого устройства не должно откатывать уже забранную сегодня награду.
  cloudData = mergeDailyRewardMonotonic(cloudData);
  // 1. Фиксируем сейв локально, чтобы loadGame() прочитал именно его
  writeLocalSave(cloudData);

  // 2. Применяем штатным путём: loadGame() делает Object.assign(S, data)
  //    и всю валидацию (MISS, планеты, фазы, vis.collapse и т.д.).
  //    ★ Передаём данные напрямую: при переполненной квоте localStorage
  //    запись выше могла не пройти, и loadGame() прочитал бы старый сейв.
  try {
    if (typeof loadGame === 'function') loadGame(cloudData);
    else Object.assign(S, cloudData);
  } catch (e) {
    console.warn('[CloudSave] loadGame упал, применяем сейв напрямую:', e);
    try { Object.assign(S, cloudData); } catch (e2) { return false; }
  }
  // ★ Уведомляем о НОВЫХ Прайм-объектах из облака (админка/поддержка).
  //   На чистой установке не спамим: там всё в первый раз — и так видно.
  try {
    const primesAfter = collectPrimeKeysSnapshot();
    const fresh = primesAfter.filter(function (k) { return primesBefore.indexOf(k) === -1; });
    if (hadLocalSave && fresh.length) {
      if (fresh.length <= 5 && typeof queuePrimeAward === 'function') {
        queuePrimeAward(fresh);
      } else if (typeof toast === 'function') {
        toast('👑 Новые Прайм-объекты', 'Из облака получено: ' + fresh.length);
      }
    }
  } catch (e) { /* не критично */ }

  // ★ Локальный выбор звука сильнее облачного: облачный settings.sound=true
  //   не должен включать звук, который игрок выключил на этом устройстве.
  //   applySoundPref() определён в js/audio.js (item 5).
  if (typeof applySoundPref === 'function') applySoundPref();
  // 3. Обновляем интерфейс и визуал под новые данные
  try {
    S.activeMinigame = null;
    // ★ Мы только что приняли состояние от сервера: локальный офлайн-расчёт
    // от этой точки не нужен (иначе уехавшие часы доначислили бы доход повторно).
    S.lastTick = Date.now();
    resetRewardBaseline();
    if (typeof resize === 'function') resize();
    if (typeof initParticles === 'function') initParticles();
    if (typeof updateUI === 'function') updateUI();
    if (typeof updateSystemSwitcher === 'function') updateSystemSwitcher();
    if (typeof checkAchievements === 'function') checkAchievements();
    // ★ Сервер мог запустить интерактивное событие, пока игрок отсутствовал:
    //   показываем его заново (с актуальным таймером) уже после применения
    //   серверного состояния. Гейт по id: повторные применения того же сейва
    //   (опрос версии, второе устройство) не должны спамить брифингом.
    const nextEventId = (S && S.activeRandomEvent && S.activeRandomEvent.id)
      ? String(S.activeRandomEvent.id) : null;
    if (nextEventId !== window.__lastCloudEventId) {
      window.__lastCloudEventId = nextEventId;
      if (nextEventId && typeof restoreRandomEvent === 'function') restoreRandomEvent();
    }
  } catch (e) {
    console.warn('[CloudSave] ошибка обновления UI после применения сейва:', e);
  }
  return true;
}

// ★ Точка входа синхронизации при старте (вызывается из main.js start()).
// Логика серверная и жёсткая: если в облаке есть сейв — применяем его всегда.
async function syncCloudOnStart() {
  // ★ Облако выключено: ни одного запроса, играем на локальном сейве.
  //   Флаг для main.js сбрасываем — значит «серверный сейв не применён».
  window.__cloudSaveAppliedOnStart = false;
  if (!CLOUD_ENABLED) {
    console.log('[Sync] облако отключено (CLOUD_ENABLED=false) — прогресс только локально.');
    return false;
  }
  if (window.isResetting) return false;
  // ★ Флаг для main.js: применили ли серверный сейв на старте. Если да —
  // офлайн уже посчитан сервером, и локальный расчёт нужен только как fallback.
  window.__cloudSaveAppliedOnStart = false;

  // Сброс прогресса: гасим возможное восстановление облака и убираем
  // временный флаг, иначе он навсегда заблокирует синхронизацию.
  if (isResetInProgress()) {
    // ★ Метку сброса НЕ снимаем до успешной записи чистого сейва: иначе
    //   закрытие игры до первой синхронизации вернуло бы старый прогресс.
    // ★ Не даём второму вызову (main.js + load) сразу вернуть старый сейв.
    try { sessionStorage.setItem(CLOUD_RESET_SKIP_KEY, '1'); } catch (e) { /* ignore */ }
    try { sessionStorage.setItem(CLOUD_SYNC_FLAG, '1'); } catch (e) { /* ignore */ }
    console.log('[Sync] После сброса облачный сейв не восстанавливаем — сначала уйдёт чистый.');
    return false;
  }

  // ★ Сброс уже был обработан: не тянем старое облако, пока новый сейв
  // не уйдёт на сервер (cloudSaveGame() снимет этот флаг после успеха).
  try {
    if (sessionStorage.getItem(CLOUD_RESET_SKIP_KEY) === '1') {
      console.log('[Sync] Ожидаем загрузку чистого сейва после сброса.');
      return false;
    }
  } catch (e) { /* sessionStorage недоступен */ }

  // Защита от двойного запуска (main.js + событие load) — ставим ДО ожидания,
  // иначе два вызова могут одновременно ждать initData и дублировать тосты.
  if (syncCloudOnStart._running) return false;
  syncCloudOnStart._running = true;

  try {
    // ★ Внутри Telegram SDK может быть ещё не готов, но tgWebAppData уже в URL.
    const launchedFromTelegram = hasTelegramLaunchContext();
    const sdkLoaded = hasTelegramSdk();
    let initData = getTgInitData();

    // Если SDK загружен, но initData пуст — даём Telegram время его внедрить.
    if (!initData && (launchedFromTelegram || sdkLoaded)) {
      console.log('[Sync] initData пуст. Ждём инициализации Telegram SDK...');
      initData = await waitForTgInitData(launchedFromTelegram ? 2000 : 1200);
    }

    if (!initData) {
      console.warn('[Sync] Нет initData — синхронизация пропущена. Играем локально.');
      return false;
    }

    // ★ Защита от потери прогресса: если предыдущий save не дошёл до сервера
    // (400/500/сеть), сначала отправляем локальный сейв, а не грузим старое облако.
    if (isCloudDirty()) {
      if (!readLocalSave()) {
        clearCloudDirty();
      } else if (await cloudClearlyAhead(initData)) {
        // ★ Локальный dirty-сейв старее облака: не отправляем его,
        //   иначе устаревшее устройство откатит прогресс телефона.
        //   Снимаем dirty и идём штатным путём загрузки — ниже облако применится.
        console.log('[Sync] В облаке прогресс больше локального — применяем облако, dirty снимаем.');
        clearCloudDirty();
      } else {
        // ★ Есть несохранённый локальный прогресс — сначала отправляем ЕГО.
        //   Раньше здесь сверялась только версия облака: если сервер успел
        //   поднять version (пассивный тик, другое устройство, а при упавшей
        //   записи — «фантомная» версия из /api/load), локальный прогресс
        //   молча заменялся старым облаком и dirty снимался — игрок
        //   «откатывался» на каждом входе. Арбитр теперь — ответ сервера:
        //   успешный save или 409 с актуальным сейвом.
        console.log('[Sync] Есть несохранённый локальный прогресс — сначала отправляем его в облако.');
        // ★ Перед пушем забираем из облака «подарки» (сундуки, щиты,
        //   бустер, флот, автоборона). Раньше dirty-сейв затирал их
        //   в облаке — игрок так и не видел выданный сундук.
        try {
          const cloudGifts = await fetchCloudSaveRaw();
          if (cloudGifts && mergeCloudGiftsIntoLocal(cloudGifts) > 0) {
            if (typeof saveGame === 'function') saveGame({ skipCloud: true });
            if (typeof updateUI === 'function') updateUI();
            console.log('[Sync] Из облака перенесены выдачи (сундуки/щиты/бустер).');
          }
        } catch (e) {
          console.warn('[Sync] не удалось забрать выдачи из облака:', e && e.message);
        }
        const pushed = await cloudSaveGame();
        if (pushed && pushed.ok) {
          _cloudPushFailStreak = 0;
          console.log('[Save] локальный прогресс отправлен в облако');
          return true;
        }
        if (pushed && pushed.conflict === 'cloud-newer') return true;
        if (pushed && (pushed.status === 429 || pushed.error === 'in-flight')) {
          // Это не потеря данных: локальный сейв остался, повторим позже без пугающего тоста.
          console.warn('[Sync] save отложен (лимит/в полёте), повторяем позже.');
          scheduleCloudRetry((pushed && pushed.retryAfter) || 1500);
          return false;
        }
        if (pushed && (pushed.network === true || pushed.status === 0 || (pushed.status >= 500 && pushed.status <= 599))) {
          // Сеть/сервер недоступен: локальный сейв остаётся, повторяем.
          _cloudPushFailStreak = (_cloudPushFailStreak || 0) + 1;
          console.warn('[Sync] сохранение отложено (попытка ' + _cloudPushFailStreak + ', статус ' + (pushed.status || 0) + ').');
          scheduleNetworkRetry();
          return false;
        }
        if (pushed && pushed.status === 401) {
          // Может протухнуть initData при очень долгой сессии — играем локально.
          console.warn('[Sync] 401: прогресс остаётся на устройстве.');
          return false;
        }
        // 400/403/409-«unresolved» и прочие отказы: сервер НЕ принял
        // локальный сейв. Облако не применяем — иначе откатим прогресс.
        console.warn('[Sync] save не принят (' +
          ((pushed && (pushed.status || pushed.error)) || '?') + ') — локальный прогресс оставляем.');
        return false;
      }
    }

    console.log('[Sync] initData получен, длина:', initData.length);
    console.log('[Sync] Запрос облачного сейва...');
    // ★ До 3 попыток: Render на free tier просыпается/отвечает медленно,
    //   мобильная сеть даёт короткие обрывы. Раньше один сбой сразу
    //   показывал «Сервер Render недоступен».
    let res = null;
    let lastLoadErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        res = await cloudFetch('/api/load', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: initData }),
        });
        break;
      } catch (loadErr) {
        lastLoadErr = loadErr;
        console.warn('[Sync] Загрузка не удалась (попытка ' + attempt + '/3):', loadErr);
        if (attempt < 3) await new Promise(function (r) { setTimeout(r, attempt * 2000); });
      }
    }
    if (!res) throw lastLoadErr || new Error('load failed');

    if (res.status === 401) {
      console.warn('[Sync] Сервер отклонил initData (401). Играем локально.');
      return false;
    }

    const json = await res.json();

    // ★ Аккаунт сброшен администратором: стираем локальный прогресс,
    // подтверждаем сброс и начинаем новую игру.
    if (json && json.reset === true) {
      console.log('[Sync] Сервер сообщил о сбросе аккаунта — очищаем локальный прогресс.');
      await applyAccountReset(initData);
      return false;
    }

    // Облако пустое: играем локально, сейв уйдёт при следующем сохранении.
    if (!json || !json.ok || !json.data) {
      console.log('[Sync] В облаке пусто. Играем локально, отправим сейв позже.');
      return false;
    }

    const cloudData = json.data;
    if (!cloudData || typeof cloudData !== 'object') {
      console.warn('[Sync] Облачный сейв повреждён, применяем локальный.');
      return false;
    }

    // ★ Время и версию выдал сервер — это единственный критерий.
    const cloudTime = json.saved_at || 0;
    console.log('[Sync] Облачный сейв получен. Время сервера:', cloudTime);
    console.log('[Sync] Данные в облаке:', cloudData.stage, cloudData.playerName);

    const localData = readLocalSave();
    const knownVersion = getCloudVersion();
    const serverVersion = cloudVersionFrom(json);

    // ★ Локальная Вспышка не может быть «старее» облака: prestigeLevel/galaxies
    //   только растут. Если локально они выше — облако отстаёт (его version
    //   мог поднять пассивный тик), и терять этот прогресс нельзя.
    const localPrestigeNow = Number(localData && localData.prestigeLevel) || 0;
    const cloudPrestigeNow = Number(cloudData.prestigeLevel) || 0;
    const localGalaxiesNow = Number(localData && localData.galaxies) || 0;
    const cloudGalaxiesNow = Number(cloudData.galaxies) || 0;
    if (localData && (localPrestigeNow > cloudPrestigeNow || localGalaxiesNow > cloudGalaxiesNow)) {
      console.log('[Sync] Локальная Вспышка новее облака — отправляем локальный прогресс.');
      setCloudVersion(serverVersion); // база для CAS
      const pushedLocal = await cloudSaveGame();
      if (pushedLocal && pushedLocal.ok) {
        return true;
      }
      if (pushedLocal && pushedLocal.conflict === 'cloud-newer') return true;
      if (pushedLocal && (pushedLocal.network === true || pushedLocal.status === 0)) scheduleNetworkRetry();
      console.warn('[Sync] Локальный прогресс отправить не удалось — облако не применяем.');
      return false;
    }

    // вперёд, но версия сервера та же. Не откатываем игрока — отправляем локальный.
    if (serverVersion > 0 && serverVersion === knownVersion &&
        localData && localProgressIsAhead(localData, cloudData)) {
      console.log('[Sync] Локальный прогресс выше облачного при той же версии — сохраняем локальный.');
      const pushed = await cloudSaveGame();
      if (pushed && pushed.ok) {
        return true;
      }
      if (pushed && pushed.conflict === 'cloud-newer') return true;
      if (pushed && (pushed.network === true || pushed.status === 0)) {
        scheduleNetworkRetry();
      }
      console.warn('[Sync] Локальный прогресс отправить не удалось — облако не применяем.');
      return false;
    }

    if (json.authoritative === true) window.__serverWallet = true;
    if (typeof json.version === 'number') setCloudVersion(json.version);

    // ★ ГЛАВНОЕ: всегда применяем облачный сейв, если он есть.
    // Мы доверяем серверу: если играли на телефоне и сохранились, сервер
    // обновил saved_at/version — ПК просто берёт этот сейв.
    window.__cloudSaveAppliedOnStart = true;
    // ★ Страховка: сохраняем прошлый локальный сейв перед заменой облачным.
    // Если у игрока были дни игры без сети, прогресс можно вернуть из бэкапа.
    backupLocalSave();
    // ★ Не пишем облако поверх локального сейва напрямую: сначала сливаем
    //   «приобретённое» (флот/автоборона/бустер/системы/настройки), иначе
    //   устаревшее облако откатывает покупки. Внутри applyCloudSaveToRuntime
    //   слияние тоже есть, но здесь оно нужно раньше — сейв вот-вот
    //   перезапишется облачным и локальная копия исчезнет.
    const localSnapshot = (typeof S !== 'undefined' && S && typeof S === 'object')
      ? S : localData;
    const mergedCloud = mergeOwnedProgress(localSnapshot, cloudData);
    // ★ Не роняем всю синхронизацию из-за квоты localStorage:
    //   writeLocalSave() внутри с try/catch.
    writeLocalSave(mergedCloud);

    if (typeof applyCloudSaveToRuntime === 'function') {
      applyCloudSaveToRuntime(mergedCloud);
    } else {
      Object.assign(S, mergedCloud);
      if (typeof applySoundPref === 'function') applySoundPref();
      if (typeof updateUI === 'function') updateUI();
    }

    // ★ Приняли серверную версию — старый локальный dirty больше не актуален.
    clearCloudDirty();
    console.log('[Save] облако применено при старте v' + (Number(json.version) || 0));
    if (typeof window.logSaveState === 'function') window.logSaveState('boot-cloud');
    return true;
  } catch (e) {
    // ★ Ошибка остаётся только в консоли/логах: игрок не должен знать,
    //   что облако временно недоступно — игра продолжается на устройстве.
    console.warn('[CloudSave] Ошибка синхронизации:', e);
    if (typeof window.logSaveState === 'function') window.logSaveState('sync-error');
  } finally {
    syncCloudOnStart._running = false;
  }
  return false;
}

// ─── Автосохранение в облако ────────────────────────────────────
let cloudAutosaveTimer = null;

function startCloudAutosave(intervalMs) {
  if (cloudAutosaveTimer) return cloudAutosaveTimer;
  // ★ Вне Telegram таймер не нужен — иначе только спам ошибок.
  if (!isCloudAvailable()) return null;
  const period = intervalMs || CLOUD_AUTOSAVE_MS;
  cloudAutosaveTimer = setInterval(function() {
    // ★ Через autoSaveToCloud: он соблюдает интервал и не выводит
    //   часовую квоту сервера (300 save/час) за счёт минутного таймера.
    if (isCloudAvailable() && document.visibilityState === 'visible') autoSaveToCloud(false);
  }, period);
  return cloudAutosaveTimer;
}

function stopCloudAutosave() {
  if (cloudAutosaveTimer) clearInterval(cloudAutosaveTimer);
  cloudAutosaveTimer = null;
}

// ★ Включает автосохранение при сворачивании/закрытии (идемпотентно)
function initCloudSave() {
  if (!CLOUD_ENABLED) return false; // облако выключено — локальный автосейв уже работает
  if (isResettingNow()) return false;
  try {
    if (window.__cloudSaveInited) {
      if (CLOUD_AUTOSAVE_MS > 0) startCloudAutosave();
      return true;
    }
    window.__cloudSaveInited = true;
  } catch (e) { /* ignore */ }
  if (CLOUD_AUTOSAVE_MS > 0) startCloudAutosave();
  return true;
}

// ─── Отчёты о кликах серверу (режим серверного кошелька) ────────
let _clickBuffer = 0;
let _clickTimer = null;
let _clickFlushBusy = false;

function flushClicks() {
  _clickTimer = null;
  if (!CLOUD_ENABLED) { _clickBuffer = 0; return; } // облако выключено — не копим мусор
  if (_clickFlushBusy) return;

  const clicks = _clickBuffer;
  if (clicks <= 0) return;

  const initData = getTgInitData();
  if (!initData) return;

  _clickBuffer = 0;
  _clickFlushBusy = true;

  cloudApi('/api/action', { initData: initData, clicks: clicks })
    .then(function(r) {
      if (r && r.authoritative) window.__serverWallet = true;
    })
    .catch(function() {
      // Сеть недоступна — вернём клики в буфер, отправим позже
      _clickBuffer += clicks;
    })
    .then(function() { _clickFlushBusy = false; });
}

function reportClickToServer(n) {
  if (!window.__serverWallet) return;
  _clickBuffer += Math.max(1, Math.floor(Number(n) || 1));
  if (_clickTimer) return;
  _clickTimer = setTimeout(flushClicks, 3000);
}
window.reportClickToServer = reportClickToServer;

// ─── Отчёты о «прочем» доходе (миссии, кометы, частицы, ежедневные) ──
const REWARD_BASELINE_KEY = 'accretion_reward_baseline';

function readRewardBaseline() {
  try {
    const raw = localStorage.getItem(REWARD_BASELINE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function writeRewardBaseline(pending) {
  try {
    // ★ Излишек, который сервер не зачёл (крупная разовая награда),
    // не прощаем: сдвигаем точку отчёта назад, чтобы дослать его
    // следующим отчётом, а не потерять.
    const p = pending || {};
    const dust = (Number(S && S.dust) || 0) - Math.max(0, Number(p.dust) || 0);
    const energy = (Number(S && S.energy) || 0) - Math.max(0, Number(p.energy) || 0);
    const civ = (Number(S && S.civLevel) || 0) - Math.max(0, Number(p.civ) || 0);
    const metals = (Number(S && S.metalAmount) || 0) - Math.max(0, Number(p.metals) || 0);
    localStorage.setItem(REWARD_BASELINE_KEY, JSON.stringify({
      dust: Math.max(0, dust),
      energy: Math.max(0, energy),
      civ: Math.max(0, civ),
      metals: Math.max(0, metals),
      at: Date.now(),
    }));
  } catch (e) { /* ignore */ }
}

function resetRewardBaseline() {
  if (!window.__serverWallet) return;
  writeRewardBaseline();
}

async function reportRewards() {
  if (!CLOUD_ENABLED) return null;
  if (!window.__serverWallet) return null;
  const initData = getTgInitData();
  if (!initData || typeof S === 'undefined' || !S) return null;

  const base = readRewardBaseline();
  if (!base || !base.at) { writeRewardBaseline(); return null; }
  // ★ Старая точка отчёта без металлов: сбрасываем базовую линию, иначе
  //   первый же отчёт пришлёт весь накопленный металл как «награду».
  if (!Number.isFinite(Number(base.metals))) { writeRewardBaseline(); return null; }

  const now = Date.now();
  const seconds = Math.min(3600, Math.max(0, (now - Number(base.at)) / 1000));
  if (seconds < 1) return null;

  const passive = { dust: 0, energy: 0, civ: 0, metals: 0 };
  try {
    if (typeof dustPerSec === 'function') passive.dust = dustPerSec() * seconds;
    if (typeof energyPerSec === 'function') passive.energy = energyPerSec() * seconds;
    if (typeof civPerSec === 'function') passive.civ = civPerSec() * seconds;
    if (typeof metalsPerSec === 'function') passive.metals = metalsPerSec() * seconds;
  } catch (e) { /* ignore */ }

  const report = {
    dust: Math.max(0, (Number(S.dust) || 0) - (Number(base.dust) || 0) - passive.dust),
    energy: Math.max(0, (Number(S.energy) || 0) - (Number(base.energy) || 0) - passive.energy),
    civ: Math.max(0, (Number(S.civLevel) || 0) - (Number(base.civ) || 0) - passive.civ),
    metals: Math.max(0, (Number(S.metalAmount) || 0) - (Number(base.metals) || 0) - passive.metals),
    seconds: Math.round(seconds),
  };

  if (!(report.dust > 0 || report.energy > 0 || report.civ > 0 || report.metals > 0)) {
    writeRewardBaseline();
    return null;
  }

  try {
    const r = await cloudApi('/api/reward', { initData: initData, report: report });
    const credited = (r && r.credited) || null;
    // Точку двигаем только после успешного отчёта и только на зачтённую часть.
    writeRewardBaseline({
      dust: Math.max(0, report.dust - (Number(credited && credited.dust) || 0)),
      energy: Math.max(0, report.energy - (Number(credited && credited.energy) || 0)),
      civ: Math.max(0, report.civ - (Number(credited && credited.civ) || 0)),
      metals: Math.max(0, report.metals - (Number(credited && credited.metals) || 0)),
    });
    return r;
  } catch (e) {
    return null; // точка не сдвинута — повторим в следующий раз
  }
}
window.reportRewards = reportRewards;
window.resetRewardBaseline = resetRewardBaseline;

// ═══════════════════════════════════════════════════════════════════
//  ПРИСУТСТВИЕ: ОНЛАЙН / ОФЛАЙН
//  Одна точка правды «игрок реально в игре?». Её используют пуши,
//  индикатор в «Настройках» и любая другая логика.
//
//  Онлайн = страница видима И окно в фокусе И игрок действовал
//  не дольше PRESENCE_CFG.idleOfflineMs (10 минут).
//  Одного document.visibilityState мало: в Telegram Desktop мини-апп
//  живёт отдельным окном, и когда игрок уходит в чат (или просто
//  перекрывает игру другим окном), visibilityState остаётся 'visible',
//  хотя игра уже не в фокусе — из-за этого вторжения начинались без
//  единого TG-оповещения.
// ═══════════════════════════════════════════════════════════════════
const PRESENCE_CFG = {
  idleOfflineMs: 10 * 60 * 1000,   // 10 минут без действий — офлайн
  loopStaleMs: 2 * 60 * 1000,      // игровой цикл не тикает — вкладка заморожена
  activityThrottleMs: 1000,        // метку активности обновляем не чаще раза в секунду
  tickMs: 15 * 1000,               // как часто пересчитываем статус сами
  // ★ Пуш глушим только если игрок реально здесь: онлайн И действие
  //   не позже этого окна. Одного фокуса мало — окно может быть
  //   в фокусе, а игрок уже отошёл.
  pushQuietMs: 2 * 60 * 1000,
};

const PRESENCE_REASON_LABELS = {
  active: 'в игре',
  hidden: 'окно скрыто',
  blur: 'окно без фокуса',
  idle: 'нет действий',
  'loop-stale': 'игра на паузе',
};

const PRESENCE_STATE = {
  lastActivityAt: Date.now(),
  focused: true,
  focusKnown: false,
  online: true,
  reason: 'active',
  changedAt: Date.now(),
  listeners: [],
};

function presenceMarkActivity() {
  const now = Date.now();
  if (now - PRESENCE_STATE.lastActivityAt < PRESENCE_CFG.activityThrottleMs) return;
  PRESENCE_STATE.lastActivityAt = now;
}

function _presenceReadVisible() {
  try {
    if (typeof document !== 'undefined' && document && document.visibilityState) {
      return document.visibilityState === 'visible';
    }
  } catch (e) { /* ignore */ }
  return true;
}

function _presenceWindowHasFocus() {
  // Если браузер присылал focus/blur — верим им: это надёжнее hasFocus()
  // в WebView, где фокус иногда «залипает».
  if (PRESENCE_STATE.focusKnown) return PRESENCE_STATE.focused;
  try {
    if (typeof document !== 'undefined' && document && typeof document.hasFocus === 'function') {
      return !!document.hasFocus();
    }
  } catch (e) { /* ignore */ }
  return true;
}

// ★ В WebView события focus/blur иногда теряются: игрок вернулся — focus
//   не пришёл, или ушёл в чат — blur не пришёл. Раз в тик сверяемся с
//   реальными visibilityState/hasFocus() и починяем залипший статус.
function _presenceReconcileFocus() {
  try {
    if (typeof document === 'undefined' || !document) return;
    if (!_presenceReadVisible()) {
      PRESENCE_STATE.focused = false;
      PRESENCE_STATE.focusKnown = true;
      return;
    }
    if (typeof document.hasFocus !== 'function') return;
    const real = !!document.hasFocus();
    if (real !== PRESENCE_STATE.focused) {
      PRESENCE_STATE.focused = real;
      PRESENCE_STATE.focusKnown = true;
    }
  } catch (e) { /* ignore */ }
}

function _presenceSnapshot(now, online, reason) {
  return {
    online: online,
    status: online ? 'online' : 'offline',
    reason: reason,
    label: online ? 'Онлайн' : ('Офлайн · ' + (PRESENCE_REASON_LABELS[reason] || reason)),
    lastActivityAt: PRESENCE_STATE.lastActivityAt,
    idleMs: Math.max(0, now - PRESENCE_STATE.lastActivityAt),
    changedAt: PRESENCE_STATE.changedAt,
  };
}

function _presenceNotify(snapshot) {
  const list = PRESENCE_STATE.listeners.slice();
  for (let i = 0; i < list.length; i++) {
    try { list[i](snapshot); } catch (e) { /* ignore */ }
  }
}

// Пересчитывает статус и возвращает снимок.
// now можно передать явно (тесты), по умолчанию — Date.now().
function playerPresence(now) {
  now = Number(now) || Date.now();

  let reason = 'active';
  if (!_presenceReadVisible()) reason = 'hidden';
  else if (!_presenceWindowHasFocus()) reason = 'blur';
  else if (now - PRESENCE_STATE.lastActivityAt >= PRESENCE_CFG.idleOfflineMs) reason = 'idle';
  else if (typeof S !== 'undefined' && S && Number(S.lastTick) > 0
    && now - Number(S.lastTick) > PRESENCE_CFG.loopStaleMs) reason = 'loop-stale';

  const online = reason === 'active';
  const changed = (online !== PRESENCE_STATE.online) || (reason !== PRESENCE_STATE.reason);
  if (changed) {
    PRESENCE_STATE.online = online;
    PRESENCE_STATE.reason = reason;
    PRESENCE_STATE.changedAt = now;
  }

  const snapshot = _presenceSnapshot(now, online, reason);
  if (changed) _presenceNotify(snapshot);
  return snapshot;
}

function onPresenceChange(fn) {
  if (typeof fn !== 'function') return function () {};
  PRESENCE_STATE.listeners.push(fn);
  return function () {
    const i = PRESENCE_STATE.listeners.indexOf(fn);
    if (i !== -1) PRESENCE_STATE.listeners.splice(i, 1);
  };
}

// ─── Отчёт о присутствии для админки ────────────────────────────
// ★ Статус — внутренняя информация: в интерфейсе игры его нет,
//   админка показывает его рядом с ником игрока.
//   Шлём при смене статуса (сразу), «живой» пинг раз в минуту и
//   при уходе со страницы (через смену видимости/фокуса).
const PRESENCE_REPORT_MIN_MS = 60 * 1000;

let _presenceReportAt = 0;
let _presenceReported = null;

async function reportPresence(force) {
  if (!CLOUD_ENABLED) return false;
  const initData = getTgInitData();
  if (!initData) return false; // Вне Telegram админке нечего показывать

  const st = playerPresence();
  const now = Date.now();
  const changed = !_presenceReported ||
    _presenceReported.status !== st.status ||
    _presenceReported.reason !== st.reason;
  // ★ «Офлайн» повторяем только при смене статуса: частые офлайн-пинги
  //   обновляли at и сервер считал, что игрок только что ушёл (а он ушёл 3 ч назад).
  if (!force && !changed && st.status === 'offline') return false;
  if (!force && !changed && now - _presenceReportAt < PRESENCE_REPORT_MIN_MS) return false;

  _presenceReportAt = now;
  _presenceReported = { status: st.status, reason: st.reason };

  try {
    const res = await cloudFetch('/api/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData: initData,
        status: st.status,
        reason: st.reason,
        idleSec: Math.round((Number(st.idleMs) || 0) / 1000),
        // ★ Когда статус изменился в последний раз: по нему сервер понимает,
        //   с какого момента игрок реально отсутствует.
        changedAt: Number(st.changedAt) || 0,
      }),
      keepalive: true,
    });
    // ★ cloudFetch НЕ бросает на 401/429/500 — проверяем сами, иначе
    //   «не дошло» считалось успехом и статус замирал.
    if (!res || !res.ok) {
      _presenceReported = null;
      return false;
    }
    return true;
  } catch (e) {
    // Не дошло — повторим на следующем тике или смене статуса.
    _presenceReported = null;
    return false;
  }
}
window.reportPresence = reportPresence;

// Слушатели вешаем один раз при загрузке: активность — любые действия
// игрока (мышь/тач/клавиатура/колесо), фокус — реальная видимость окна.
(function installPresenceTracking() {
  try {
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      const activityEvents = ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'wheel', 'pointermove', 'mousemove'];
      for (let i = 0; i < activityEvents.length; i++) {
        window.addEventListener(activityEvents[i], presenceMarkActivity, { passive: true });
      }
      window.addEventListener('focus', function () {
        PRESENCE_STATE.focused = true;
        PRESENCE_STATE.focusKnown = true;
        presenceMarkActivity();
        playerPresence();
      });
      window.addEventListener('blur', function () {
        PRESENCE_STATE.focused = false;
        PRESENCE_STATE.focusKnown = true;
        playerPresence();
      });
    }
  } catch (e) { /* ignore */ }
  try {
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', function () {
        _presenceReconcileFocus();
        playerPresence();
      });
    }
  } catch (e) { /* ignore */ }
  // ★ Страница закрывается/уходит в bfcache: сразу сообщаем «офлайн»,
  //   иначе админка видит «онлайн» ещё несколько минут (или «нет данных»).
  try {
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', function () {
        // ★ Без явного reportPresence: смена статуса сама разошлёт отчёт
        //   через onPresenceChange (иначе два POST подряд).
        PRESENCE_STATE.focused = false;
        PRESENCE_STATE.focusKnown = true;
        playerPresence();
      });
    }
  } catch (e) { /* ignore */ }
  // ★ Возврат из bfcache (pageshow) или вкладка снова видима: WebView мог
  //   не прислать focus — сверяемся с реальностью и сразу отчитываемся.
  try {
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', function () {
        _presenceReconcileFocus();
        presenceMarkActivity(); // вернулся — считаем активным, а не «idle»
        playerPresence();
        reportPresence(true);
      });
    }
  } catch (e) { /* ignore */ }
  try {
    if (typeof setInterval === 'function') {
      setInterval(function () {
        _presenceReconcileFocus();
        playerPresence();
        reportPresence(false);
      }, PRESENCE_CFG.tickMs);
    }
  } catch (e) { /* ignore */ }
})();
// ★ Пуш не отправляем только когда игрок «здесь и сейчас»: статус online
//   И последнее действие не позже pushQuietMs. Раньше хватало одного
//   фокуса — окно в фокусе, игрок отошёл на 3 минуты, пуш терялся.
function isPlayerOnlineForPush() {
  const st = playerPresence();
  if (!st.online) return false;
  return (Number(st.idleMs) || 0) < PRESENCE_CFG.pushQuietMs;
}

window.playerPresence = playerPresence;
window.onPresenceChange = onPresenceChange;
window.isPlayerOnlineForPush = isPlayerOnlineForPush;
window.PlayerPresence = {
  status: function () { return playerPresence().status; },
  isOnline: function () { return playerPresence().online; },
  reason: function () { return playerPresence().reason; },
  label: function () { return playerPresence().label; },
  state: function () { return playerPresence(); },
  onChange: onPresenceChange,
  markActivity: presenceMarkActivity,
  idleLimitMs: PRESENCE_CFG.idleOfflineMs,
};
window.__markPushActivity = presenceMarkActivity; // старое имя для тестов

// Смена статуса — сразу сообщаем серверу, не ждём тика.
onPresenceChange(function () { reportPresence(true); });

// Не чаще одного пуша о вторжении/итогах, пока игрок в игре.
const ONLINE_INVASION_PUSH_MIN_MS = 10 * 60 * 1000;
let _lastOnlineInvasionPushAt = 0;
let _lastOnlineReportPushAt = 0;
let _noSubscriptionWarned = false;

// Один раз за сессию: без /start у бота пуши уйти не могут.
function _notifyWarnNoSubscription() {
  if (_noSubscriptionWarned) return;
  _noSubscriptionWarned = true;
  try {
    if (typeof toast === 'function') {
      toast('🔔 Оповещения не подключены', 'Откройте чат с ботом Accretion и отправьте /start — иначе уведомления не приходят.');
    }
  } catch (e) { /* ignore */ }
}
// Возвращает:
//   true  — сервер принял пуш (даже если подписки нет — повторять нечего);
//   false — сеть/сервер подвели, вызов стоит повторить;
//   null  — отправлять не нужно (нет initData, пуши выключены, игрок в игре).
async function sendPushNotification(message, type) {
  if (!CLOUD_ENABLED) return null;
  const initData = getTgInitData();
  if (!initData) return null; // Вне Telegram пуши недоступны
  if (typeof S !== 'undefined' && S && S.settings && S.settings.pushEnabled === false) return null;
  // ★ Атака — критичное событие: её пушим даже в активной игре, но не чаще
  //   раза в 10 минут. Иначе игрок, увлечённый кликами, не узнаёт о вторжении,
  //   которое случилось в другой системе (жалоба «о нападении не приходит»).
  if (isPlayerOnlineForPush()) {
    // ★ Атака и итоговый отчёт об офлайн-вторжениях — критичные события:
    //   их пушим даже в активной игре (отчёт генерируется ровно в момент
    //   возвращения, когда игрок online — раньше он терялся).
    if (type !== 'invasion' && type !== 'invasion_end') return null;
    const now = Date.now();
    const lastAt = (type === 'invasion') ? _lastOnlineInvasionPushAt : _lastOnlineReportPushAt;
    if (now - lastAt < ONLINE_INVASION_PUSH_MIN_MS) return null;
    if (type === 'invasion') _lastOnlineInvasionPushAt = now;
    else _lastOnlineReportPushAt = now;
  }
  if (typeof message !== 'string' || !message.trim()) return null;

  // ★ Тело пуша маленькое — шлём с keepalive: запрос доживёт, даже если
  //   игрок закрывает мини-апп или уходит в чат сразу после события.
  const body = JSON.stringify({ initData, type: type || 'info', message: message });
  const opts = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body,
    keepalive: true,
  };
  let res = null;
  try {
    res = await cloudFetch('/api/notify', opts);
  } catch (e) {
    // keepalive могли отклонить WebView/лимит — один повтор обычным fetch.
    try {
      res = await cloudFetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
      });
    } catch (e2) {
      return false; // сеть недоступна — пусть очередь повторит
    }
  }

  if (!res) return false;
  if (!res.ok) return false; // 401/429/5xx — повторяемо

  // ★ Сервер сказал, что подписки бота нет — предупредим игрока один раз.
  //   Повторять бессмысленно: сначала нужно /start у бота.
  try {
    const data = (typeof res.clone === 'function')
      ? await res.clone().json()
      : await res.json();
    if (data && data.subscribed === false) _notifyWarnNoSubscription();
  } catch (e) { /* не JSON — ignore */ }
  return true;
}
window.sendPushNotification = sendPushNotification;

// ★ Аварийное восстановление: перед применением облака мы сохраняли
// предыдущий локальный сейв. Если облако оказалось старым — вернуть его.
function getLocalBackupInfo() {
  try {
    const raw = localStorage.getItem(CLOUD_BACKUP_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    return d && typeof d === 'object'
      ? { stage: d.stage, playerName: d.playerName, dust: d.dust, lastTick: d.lastTick }
      : null;
  } catch (e) {
    return null;
  }
}

function restoreLocalBackup() {
  let data = null;
  try {
    const raw = localStorage.getItem(CLOUD_BACKUP_KEY);
    if (!raw) return false;
    data = unpackLocalSavePayload(JSON.parse(raw));
  } catch (e) {
    return false;
  }
  if (!data || typeof data !== 'object') return false;

  console.log('[CloudSave] Восстанавливаем локальный бэкап:', data.stage, data.playerName);
  if (typeof applyCloudSaveToRuntime === 'function') applyCloudSaveToRuntime(data);
  else writeLocalSave(data);

  markCloudDirty();
  if (typeof autoSaveToCloud === 'function') autoSaveToCloud(true);
  return true;
}

window.getLocalBackupInfo = getLocalBackupInfo;
window.restoreLocalBackup = restoreLocalBackup;

// ─── Экспорт ────────────────────────────────────────────────────
window.CLOUD_API = CLOUD_API;
window.cloudSaveGame = cloudSaveGame;
window.cloudLoadGame = cloudLoadGame;
window.cloudSync = cloudSync;
window.syncCloudOnStart = syncCloudOnStart;
window.applyCloudSaveToRuntime = applyCloudSaveToRuntime;
// ★ Для тестов и отладки: слияние приобретённого прогресса при загрузке облака.
window.mergeOwnedProgress = mergeOwnedProgress;
window.initCloudSave = initCloudSave;
window.isCloudAvailable = isCloudAvailable;
window.isProgressResetPending = hasPendingProgressReset;
window.startCloudAutosave = startCloudAutosave;
window.stopCloudAutosave = stopCloudAutosave;
window.autoSaveToCloud = autoSaveToCloud;

// Запуск: сначала подтягиваем облачный сейв, затем автосейв
window.addEventListener('load', function() {
  // ★ Задержка: SDK Telegram должен успеть создать window.Telegram.WebApp
  setTimeout(function() {
    syncCloudOnStart().catch(function() {});
  }, 1000);
  if (CLOUD_AUTOSAVE_MS > 0) startCloudAutosave();
});

// ─── Автосохранение при сворачивании/закрытии ───
// ★ Раньше здесь вызывался autoSaveToCloud(true), который режет отправку
//   по 12.5-секундному debounce и НЕ ставит keepalive. В Telegram WebView
//   обычный fetch при закрытии убивается — свежая Вспышка не уезжала в облако.
let _lastHideFlushAt = 0;
function flushCloudOnHide() {
  try {
    // ★ Локально пишем ВСЕГДА и САМОЙ ПЕРВОЙ: WebView/вкладку могут убить
    //   в любую миллисекунду, а облачный save в полёте длится до 20-40 с.
    //   Раньше ранние return ниже теряли последние секунды прогресса.
    if (typeof saveGame === 'function') saveGame({ skipCloud: true });
    if (!isCloudAvailable()) return false;
    if (isResettingNow()) return false;
    // До первой синхронизации не пушим устаревший локальный сейв.
    if (window.__cloudStartSettled === false) return false;
    if (_cloudSaveInFlight > 0) return false; // уже летит свежее состояние
    if (Date.now() - _lastHideFlushAt < 1500) return false;
    _lastHideFlushAt = Date.now();
    if (!isCloudDirty()) {
      console.debug('[Save] закрытие: локальный сейв записан, отправлять в облако нечего');
      return false;
    }
    console.log('[Save] закрытие: keepalive-пуш в облако');
    if (typeof window.logSaveState === 'function') window.logSaveState('hide');
    const p = cloudSaveGame({ keepalive: true });
    if (p && typeof p.then === 'function') p.catch(function() { /* сеть */ });
    _autoCloudLastAt = Date.now();
    return true;
  } catch (e) {
    return false;
  }
}
window.flushCloudOnHide = flushCloudOnHide;

document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'hidden') flushCloudOnHide();
});
window.addEventListener('pagehide', function() { flushCloudOnHide(); });
window.addEventListener('beforeunload', function() { flushCloudOnHide(); });

// ═══════════════════════════════════════════════════════════════
//  ЖИВАЯ ПРОВЕРКА ОБЛАКА (второе устройство, раз в 30 секунд)
//  Сервер — источник правды: если его версия больше локальной,
//  сразу применяем серверный сейв (без диалогов и «а может, моё?»).
// ═══════════════════════════════════════════════════════════════
let _cloudPollBusy = false;

async function pollCloudVersion() {
  if (_cloudPollBusy) return false;
  // Проверяем только если игрок в Telegram и вкладка активна
  if (document.visibilityState !== 'visible') return false;
  if (isResetInProgress()) return false;
  // После сброса не тянем старое облако, пока чистый сейв не ушёл на сервер.
  try {
    if (sessionStorage.getItem(CLOUD_RESET_SKIP_KEY) === '1') return false;
  } catch (e) { /* sessionStorage недоступен */ }
  if (!isCloudAvailable()) return false;
  // Не применяем сейв посреди активной мини-игры
  if (typeof S !== 'undefined' && S && S.activeMinigame) return false;
  // Своё сохранение ещё летит на сервер — его версия пока не подтверждена
  if (_cloudSaveInFlight > 0) return false;
  // ★ Есть неподтверждённый локальный прогресс (например, только что
  //   сделанная Вспышка ещё в отложке) — не затираем его облаком.
  if (isCloudDirty()) {
    autoSaveToCloud(true);
    return false;
  }
  // Не перебиваем уже открытое окно (эволюция, магазин и т.п.)
  try {
    const openModal = document.getElementById('modal');
    if (openModal && openModal.classList.contains('show')) return false;
  } catch (e) { /* DOM недоступен */ }

  const initData = getTgInitData();
  if (!initData) return false;

  _cloudPollBusy = true;
  try {
    const res = await cloudFetch('/api/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, peek: true })
    });
    const json = await res.json();
    if (!json || !json.ok || !isValidCloudSave(json.data)) return false;

    const serverVersion = cloudVersionFrom(json);
    const knownVersion = getCloudVersion();

    // Облако не ушло вперёд — на этом устройстве всё актуально
    if (serverVersion <= knownVersion) return false;

    console.log('[Sync] Обнаружено обновление с другого устройства! v' + serverVersion);

    if (json.authoritative === true) window.__serverWallet = true;
    // ★ То же на опросе: локальная Вспышка выше облачной — досылаем свой сейв,
    //   а не откатываем игрока к более старой галактике.
    const pollLocalPrestige = (typeof S !== 'undefined' && S) ? (Number(S.prestigeLevel) || 0) : 0;
    const pollCloudPrestige = Number(json.data.prestigeLevel) || 0;
    const pollLocalGalaxies = (typeof S !== 'undefined' && S) ? (Number(S.galaxies) || 0) : 0;
    const pollCloudGalaxies = Number(json.data.galaxies) || 0;
    if (pollLocalPrestige > pollCloudPrestige || pollLocalGalaxies > pollCloudGalaxies) {
      console.log('[Sync] Опрос: локальная Вспышка новее — досылаем локальный сейв.');
      setCloudVersion(serverVersion);
      autoSaveToCloud(true);
      return false;
    }

    const applied = applyCloudSaveAuthoritative(json.data);
    if (applied) {
      setCloudVersion(serverVersion);
      console.log('[Save] опрос: применено обновление с другого устройства v' + serverVersion);
    }
    return applied !== false;
  } catch (e) {
    return false;
  } finally {
    _cloudPollBusy = false;
  }
}

// ═══════════════════════════════════════════════════════════════
//  ЖИВОЙ ТИК ПРИ ВОЗВРАЩЕНИИ В ИГРУ
//  Свёрнутый мини-апп / вкладка не тикает локально, а обычный poll
//  (/api/load с peek:true) только читает версию и НЕ двигает мир.
//  Поэтому после отсутствия просим сервер прожить это время (load без
//  peek) и применяем свежий сейв. Если сервер недоступен (настоящий
//  офлайн) — возвращаем offline:true, и main.js досчитывает локально.
// ═══════════════════════════════════════════════════════════════
let _liveReturnBusy = false;

async function syncLiveWorldOnReturn() {
  if (_liveReturnBusy) return { ok: false, busy: true };
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return { ok: false, hidden: true };
  }
  if (isResetInProgress()) return { ok: false, skipped: true };
  if (!isCloudAvailable()) return { ok: false, offline: true };
  if (typeof S !== 'undefined' && S && S.activeMinigame) return { ok: false, skipped: true };
  if (_cloudSaveInFlight > 0) return { ok: false, busy: true };
  // ★ Неподтверждённый локальный прогресс не затираем: сначала отправим его.
  if (isCloudDirty()) {
    autoSaveToCloud(true);
    return { ok: false, dirty: true };
  }
  const initData = getTgInitData();
  if (!initData) return { ok: false, offline: true };
  // Открытые модалки (эволюция, магазин) не перебиваем.
  try {
    const openModal = document.getElementById('modal');
    if (openModal && openModal.classList.contains('show')) return { ok: false, skipped: true };
  } catch (e) { /* DOM недоступен */ }

  _liveReturnBusy = true;
  let returnTimer = null;
  try {
    // ★ Свой короткий таймаут: в настоящем офлайне игрок не должен
    //   ждать стандартные 20 с на каждый адрес API, пока включится fallback.
    const reqOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Без peek: сервер должен тикнуть мир и сохранить результат.
      body: JSON.stringify({ initData: initData }),
    };
    if (typeof AbortController === 'function') {
      const ctrl = new AbortController();
      reqOpts.signal = ctrl.signal;
      returnTimer = setTimeout(function () {
        try { ctrl.abort(); } catch (e) { /* ignore */ }
      }, 6000);
    }
    const res = await cloudFetch('/api/load', reqOpts);
    const json = await res.json().catch(function () { return null; });
    if (!res.ok || !json || !json.ok) return { ok: false, server: true, status: res.status };
    if (json.reset) return { ok: false, skipped: true };
    if (!isValidCloudSave(json.data)) return { ok: false, server: true };

    const serverVersion = cloudVersionFrom(json);
    if (serverVersion <= getCloudVersion()) {
      // Сервер не двигался — время уже учтено на этом устройстве.
      return { ok: true, applied: false, version: serverVersion };
    }

    if (json.authoritative === true) window.__serverWallet = true;
    const applied = applyCloudSaveAuthoritative(json.data);
    if (applied) setCloudVersion(serverVersion);
    return { ok: true, applied: !!applied, version: serverVersion };
  } catch (e) {
    console.warn('[Sync] живой тик при возврате не удался:', (e && e.message) || e);
    return { ok: false, offline: true };
  } finally {
    if (returnTimer) clearTimeout(returnTimer);
    _liveReturnBusy = false;
  }
}
window.syncLiveWorldOnReturn = syncLiveWorldOnReturn;

// ★ 30-секундный poll читал ПОЛНЫЙ сейв из Upstash каждые полминуты —
//   это главный пожиратель трафика (сотни МБ в сутки на игрока).
//   Синхронизация с другого устройства остаётся, но раз в 3 минуты.
setInterval(function() {
  // ★ Свёрнутая вкладка не опрашивает сервер вовсе: при возврате
  //   poll всё равно сработает по visibilitychange.
  if (document.visibilityState !== 'visible') return;
  pollCloudVersion().catch(function() { /* сеть недоступна */ });
}, 180000);

// Вернулись в игру (переключили вкладку / свернули-развернули Telegram) —
// сразу проверяем, не поиграли ли на другом устройстве.
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible') {
    pollCloudVersion().catch(function() { /* сеть недоступна */ });
  }
});

window.pollCloudVersion = pollCloudVersion;
