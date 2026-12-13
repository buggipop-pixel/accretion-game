// ═══════════════════════════════════════════════════════════════
//  DEBUG-LOG.JS — локальный диагностический лог игры.
//
//  Зачем: на телефоне (Telegram WebView) нельзя открыть консоль,
//  поэтому пишем полный лог сюда:
//    • все console.log/warn/error;
//    • необработанные ошибки и promise-отклонения;
//    • ВСЕ сетевые запросы (URL, метод, код ответа, тело при ошибке);
//    • окружение (версия Telegram, стадия игры, состояние синка).
//
//  Лог живёт в localStorage и переживает перезагрузку. При новом
//  входе прошлая сессия сохраняется отдельно (accretion_debug_log_prev_v1),
//  так что причину «сломалось после перезапуска» тоже видно.
//
//  Доступ в игре: Настройки → 📄 Логи и диагностика.
//  Из консоли: getGameLog() / copyGameLog() / downloadGameLog().
// ═══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  if (window.__debugLogInstalled) return;
  window.__debugLogInstalled = true;

  const LOG_KEY = 'accretion_debug_log_v1';
  const PREV_KEY = 'accretion_debug_log_prev_v1';
  // ★ На телефоне два лога по 300 КБ отнимали ~0.6 млн символов у квоты
  //   localStorage — при огромной галактике этого хватало, чтобы запись
  //   сейва не проходила. 96 КБ на сессию достаточно для диагностики.
  const MAX_CHARS = 96 * 1024;
  const SESSION_MAX_LINES = 2000;

  const buf = [];
  let dirty = false;
  let persistTimer = null;
  let _startedAt = Date.now();

  function iso() { try { return new Date().toISOString(); } catch (e) { return String(Date.now()); } }

  function safeStr(a) {
    try {
      if (a instanceof Error) return (a.stack || a.message || String(a));
      if (typeof a === 'object' && a !== null) {
        const s = JSON.stringify(a);
        return s.length > 2000 ? s.slice(0, 2000) + '…' : s;
      }
      const s = String(a);
      return s.length > 2000 ? s.slice(0, 2000) + '…' : s;
    } catch (e) { return '[unserializable]'; }
  }

  function push(level, args) {
    let msg;
    try { msg = Array.prototype.map.call(args, safeStr).join(' '); }
    catch (e) { msg = '[log error]'; }
    buf.push(iso() + ' [' + level + '] ' + msg);
    if (buf.length > SESSION_MAX_LINES) buf.splice(0, buf.length - SESSION_MAX_LINES);
    dirty = true;
    schedulePersist();
  }

  function schedulePersist() {
    if (persistTimer) return;
    persistTimer = setTimeout(function () { persistTimer = null; persist(); }, 1500);
  }

  function persist() {
    if (!dirty) return;
    dirty = false;
    try {
      let text = buf.join('\n');
      if (text.length > MAX_CHARS) text = '…[обрезано начало]…\n' + text.slice(text.length - MAX_CHARS);
      localStorage.setItem(LOG_KEY, text);
    } catch (e) { /* квота/недоступно — не мешаем игре */ }
  }

  // ── 0. Ротация: прошлую сессию сохраняем отдельно ─────────────
  try {
    const existing = localStorage.getItem(LOG_KEY);
    if (existing) localStorage.setItem(PREV_KEY, existing);
  } catch (e) { /* ignore */ }

  // ── 1. Перехват console ──────────────────────────────────────
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (lvl) {
    const orig = (console[lvl] && console[lvl].bind(console)) || function () {};
    console[lvl] = function () {
      try { push(lvl, arguments); } catch (e) { /* ignore */ }
      return orig.apply(null, arguments);
    };
  });

  // ── 2. Глобальные ошибки ─────────────────────────────────────
  window.addEventListener('error', function (e) {
    push('uncaught', [
      (e && e.message) || 'error',
      '@', (e && e.filename) || '?', ':', (e && e.lineno) || '?', ':', (e && e.colno) || '?'
    ]);
  });
  window.addEventListener('unhandledrejection', function (e) {
    const r = e && e.reason;
    push('unhandledrejection', [r && (r.stack || r.message) || String(r)]);
  });

  // ── 3. Перехват fetch (все запросы к серверу) ────────────────
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const url = (typeof input === 'string') ? input : ((input && input.url) || '');
      const method = String(((init && init.method) || (input && input.method) || 'GET')).toUpperCase();
      const t0 = Date.now();
      const p = origFetch(input, init);
      p.then(function (res) {
        const dt = Date.now() - t0;
        // тело читаем только для важных/ошибочных ответов и всегда обрезаем
        const wantBody = !res.ok || /\/api\/(save|load|action|reward|claim|buy-booster|reset-ack|notify|leaderboard)/.test(url);
        if (wantBody) {
          try {
            res.clone().text().then(function (txt) {
              push('net', [method, url, '→', res.status, dt + 'ms', String(txt || '').slice(0, 400)]);
            }).catch(function () {
              push('net', [method, url, '→', res.status, dt + 'ms', '[body unreadable]']);
            });
          } catch (e) {
            push('net', [method, url, '→', res.status, dt + 'ms']);
          }
        } else {
          push('net', [method, url, '→', res.status, dt + 'ms']);
        }
      }, function (err) {
        push('net', [method, url, '→ ERROR', (err && err.message) || String(err), (Date.now() - t0) + 'ms']);
      });
      return p;
    };
  }

  // ── 4. Сохранение при уходе/скрытии ──────────────────────────
  window.addEventListener('pagehide', persist);
  window.addEventListener('beforeunload', persist);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') persist();
  });
  setInterval(function () { if (dirty) persist(); }, 5000);

  // ── 5. Окружение ─────────────────────────────────────────────
  try {
    const tg = window.Telegram && window.Telegram.WebApp;
    push('env', [
      'ua=' + navigator.userAgent,
      'tg=' + (tg ? (tg.version || '?') : 'no'),
      'platform=' + (tg ? (tg.platform || '?') : '?'),
      'href=' + String(location.href).slice(0, 200),
      'ver=' + (typeof GAME_VERSION === 'string' ? GAME_VERSION + ' (' + GAME_BUILD + ')' : '?')
    ]);
  } catch (e) { /* ignore */ }

  // ── 5б. Снимок состояния сейва ──────────────────────────────
  // Вызывается из cloudsave/main в ключевые моменты (старт, закрытие,
  // ошибка), чтобы в логе было видно, какая копия и где лежит.
  function logSaveState(tag) {
    const parts = [];
    try {
      const key = (typeof getSaveKey === 'function') ? getSaveKey() : 'accretion_v17';
      let raw = null;
      try { raw = localStorage.getItem(key); } catch (e) { /* ignore */ }
      parts.push('local_bytes=' + (raw ? raw.length : 0));
      if (typeof S !== 'undefined' && S) {
        parts.push('stage=' + String(S.stage || '?'));
        parts.push('dust=' + Math.floor(Number(S.dust) || 0));
        parts.push('systems=' + (Number(S.totalSystemsCreated) || 0));
        parts.push('lastTick_age=' + Math.max(0, Math.round((Date.now() - (Number(S.lastTick) || 0)) / 1000)) + 's');
      }
      parts.push('dirty=' + ((typeof isCloudDirty === 'function') ? isCloudDirty() : '?'));
      parts.push('cloud_ver=' + ((typeof getCloudVersion === 'function') ? getCloudVersion() : '?'));
      parts.push('telegram=' + ((typeof isCloudAvailable === 'function') ? isCloudAvailable() : '?'));
      parts.push('backup=' + ((typeof getLocalBackupInfo === 'function' && getLocalBackupInfo()) ? 'yes' : 'no'));
    } catch (e) {
      parts.push('snapshot_error=' + ((e && e.message) || e));
    }
    push('save', [[String(tag || 'state')].concat(parts).join(' ')]);
  }

  // ── 6. Публичный API ─────────────────────────────────────────
  // ★ initData/hash — это подпись сессии Telegram: по ней можно выдать
  //   себя за игрока. Файл лога уходит в чат разработчику, поэтому такие
  //   значения вырезаем ещё до экспорта.
  function redactSensitive(text) {
    return String(text)
      .replace(/(tgWebAppData=)[^&\s)]+/gi, '$1<скрыто>')
      .replace(/(initData=)[^&\s)]+/gi, '$1<скрыто>')
      .replace(/("initData"\s*:\s*")[^"]+(")/gi, '$1<скрыто>$2')
      .replace(/([?&]hash=)[A-Za-z0-9_-]+/gi, '$1<скрыто>');
  }

  function getCombinedLog() {
    persist();
    let cur = '';
    let prev = '';
    try { cur = localStorage.getItem(LOG_KEY) || ''; } catch (e) { cur = ''; }
    try { prev = localStorage.getItem(PREV_KEY) || ''; } catch (e) { prev = ''; }
    if (!cur) cur = buf.join('\n');
    const header = 'Accretion — диагностический лог\n' +
      'Версия: ' + ((typeof GAME_VERSION === 'string') ? GAME_VERSION + ' (' + GAME_BUILD + ')' : '?') + '\n' +
      'Собран: ' + iso() + '\n' +
      'Сейв в хранилище: ' + (function () {
        try { return (localStorage.getItem((typeof getSaveKey === 'function') ? getSaveKey() : 'accretion_v17') || '').length + ' символов'; }
        catch (e) { return '?'; }
      })() + '\n';
    return redactSensitive(header +
      '\n===== ТЕКУЩАЯ СЕССИЯ =====\n' + cur +
      '\n\n===== ПРЕДЫДУЩАЯ СЕССИЯ =====\n' + (prev || '(нет)'));
  }

  function logFileName() {
    return 'accretion-log-' + iso().replace(/[:.]/g, '-') + '.txt';
  }

  function copyLog() {
    const text = getCombinedLog();
    function done() { if (typeof toast === 'function') toast('📋 Логи скопированы', 'Вставьте в чат или заметки'); }
    function fallback() {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
        done();
      } catch (e) {
        if (typeof toast === 'function') toast('⚠️ Не удалось скопировать', 'Нажмите «Файл»');
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else { fallback(); }
  }

  // ★ На iPhone/Telegram WebView ссылка «download» ничего не сохраняет:
  //   загрузки там просто нет. Единственный реальный способ получить .txt
  //   — системное меню «Поделиться» (файл можно отправить в чат или
  //   сохранить в «Файлы»). Порядок: файл → текст → скачивание → буфер.
  function isAppleWebView() {
    try {
      const ua = String(navigator.userAgent || '');
      return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    } catch (e) { return false; }
  }

  function makeLogFile(text) {
    try {
      if (typeof File !== 'function') return null;
      return new File([text], logFileName(), { type: 'text/plain' });
    } catch (e) { return null; }
  }

  function shareLog() {
    const text = getCombinedLog();
    // 1) Системное меню с готовым .txt — то, что нужно на телефоне.
    try {
      const file = makeLogFile(text);
      if (file && navigator.canShare && navigator.canShare({ files: [file] }) &&
          typeof navigator.share === 'function') {
        navigator.share({ files: [file], title: 'Логи Accretion', text: 'Логи Accretion' })
          .then(function () {
            if (typeof toast === 'function') toast('📤 Лог отправлен', 'Файл .txt ушёл в выбранное приложение');
          })
          .catch(function () { /* отменил — не ошибка */ });
        return true;
      }
    } catch (e) { /* ниже попробуем другие способы */ }

    // 2) Меню «Поделиться» хотя бы с текстом (старые iOS).
    try {
      if (typeof navigator.share === 'function') {
        navigator.share({ title: 'Логи Accretion', text: text })
          .then(function () {
            if (typeof toast === 'function') toast('📤 Текст лога отправлен', 'Файл можно сохранить на устройстве вручную');
          })
          .catch(function () { downloadLog(); });
        return true;
      }
    } catch (e) { /* ниже скачивание */ }

    // 3) Скачивание (Android/десктоп) — и если оно не сработало, копирование.
    downloadLog();
    return false;
  }

  function downloadLog(silent) {
    const text = getCombinedLog();
    try {
      const blob = new Blob([text], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = logFileName();
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 5000);
      if (!silent && typeof toast === 'function') {
        toast('💾 Файл лога', isAppleWebView()
          ? 'Если файл не появился — нажмите «Поделиться»'
          : 'Скачивание запущено');
      }
      return true;
    } catch (e) {
      if (!silent) copyLog();
      return false;
    }
  }

  function openDebugLog() {
    const modal = document.getElementById('debugLogModal');
    const pre = document.getElementById('debugLogText');
    if (!modal || !pre) { copyLog(); return; }
    pre.value = getCombinedLog();
    modal.classList.add('show');
    try { pre.scrollTop = pre.scrollHeight; } catch (e) {}
  }

  window.getGameLog = getCombinedLog;
  window.copyGameLog = copyLog;
  window.downloadGameLog = downloadLog;
  window.shareGameLog = shareLog;
  window.openDebugLog = openDebugLog;
  window.logSaveState = logSaveState;
  window.__debugLog = { push: push, persist: persist, get: getCombinedLog, saveState: logSaveState, share: shareLog };
})();
