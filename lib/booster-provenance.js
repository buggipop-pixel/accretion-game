// ═══════════════════════════════════════════════════════════════
//  BOOSTER-PROVENANCE.JS — откуда взялся срок бустера.
//
//  Проблема: клиент умеет выдавать бустер за игровые заслуги
//  (ежедневное задание — 1 час). Раньше сервер об этом не знал и
//  считал любую метку дальше оплаченного права подделкой: честный
//  игрок получал high-алерт «бустер дольше оплаченного права»,
//  а награда тут же обрезалась.
//
//  Здесь — только диагностика: по журналу выдач из сейва и по
//  серверному праву решаем, похоже ли расхождение на игровую
//  награду, которую сервер не успел учесть, или на подмену сейва.
//  Никакого Redis/Express — модуль чистый и тестируемый.
// ═══════════════════════════════════════════════════════════════

// Сколько записей журнала храним и принимаем от клиента.
export const BOOSTER_JOURNAL_LIMIT = 20;

// Расхождение часов/сети: законная метка может быть на пару минут
// дальше права, это не повод для алерта.
export const BOOSTER_CLOCK_SLACK_MS = 2 * 60 * 1000;

// Максимальная «неподтверждённая» игровая выдача, которую ещё можно
// объяснить локальной наградой (ежедневка — 1 ч, запас на две).
export const BOOSTER_UNBACKED_MAX_MS = 2 * 60 * 60 * 1000;

// Журнал считаем свежим, если выдача была не раньше этого окна.
export const BOOSTER_JOURNAL_FRESH_MS = 6 * 60 * 60 * 1000;

// Источники, которые игра выдаёт сама (без оплаты). Сервер обязан
// знать их все: иначе честная награда выглядит подделкой.
export const BOOSTER_SOURCE_LABELS = {
  daily: 'ежедневное задание',
  daily_reward: 'награда за все ежедневки',
  mission: 'миссия',
  event: 'случайное событие',
  achievement: 'достижение',
  purchase: 'покупка за металлы',
  purchase_local: 'локальная покупка (офлайн)',
  admin: 'выдача администратора',
  starter: 'стартовая выдача',
};

const SOURCE_RE = /^[a-z][a-z0-9_]{0,31}$/;

function number(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : (Number.isFinite(Number(fallback)) ? Number(fallback) : 0);
}

/** Человеческая подпись источника; неизвестный показываем как есть. */
export function boosterSourceLabel(source) {
  const key = String(source || '').trim();
  if (!key) return 'неизвестно';
  return BOOSTER_SOURCE_LABELS[key] || key;
}

/** Короткий формат длительности: «45 с», «12 мин», «1.5 ч». */
export function formatBoosterSpan(ms) {
  const n = Math.max(0, number(ms, 0));
  if (n < 60 * 1000) return Math.max(1, Math.round(n / 1000)) + ' с';
  if (n < 3600 * 1000) return Math.round(n / 60000) + ' мин';
  return (n / 3600000).toFixed(1).replace(/\.0$/, '') + ' ч';
}

/**
 * Клиентский журнал выдач бустера — это данные чужой машины.
 * Оставляем только безопасную форму: {src, at, hours}, не больше
 * BOOSTER_JOURNAL_LIMIT записей. Используется ТОЛЬКО для диагностики,
 * никогда — для выдачи права.
 *
 * @param {unknown} raw
 * @returns {Array<{src:string, at:number, hours:number}>}
 */
export function sanitizeBoosterJournal(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const src = String(item.src || '').trim().toLowerCase();
    if (!SOURCE_RE.test(src)) continue;
    const at = number(item.at, 0);
    const hours = number(item.hours, 0);
    if (!(at > 0) || !(hours > 0) || hours > 24 * 30) continue;
    out.push({ src: src, at: at, hours: hours });
  }
  return out.slice(-BOOSTER_JOURNAL_LIMIT);
}

/**
 * Сводка по журналу: последняя выдача, сколько часов выдано недавно.
 */
export function summarizeBoosterJournal(journal, now) {
  const list = sanitizeBoosterJournal(journal);
  const nowMs = number(now, Date.now());
  const fresh = list.filter(function(entry) {
    return entry.at <= nowMs + BOOSTER_CLOCK_SLACK_MS &&
      (nowMs - entry.at) <= BOOSTER_JOURNAL_FRESH_MS;
  });
  const recentHours = fresh.reduce(function(sum, entry) { return sum + entry.hours; }, 0);
  return {
    total: list.length,
    freshCount: fresh.length,
    freshHours: Math.round(recentHours * 100) / 100,
    latest: fresh.length ? fresh[fresh.length - 1] : null,
    sources: fresh.map(function(entry) { return entry.src; }),
  };
}

/**
 * Классифицирует заявленный клиентом срок бустера относительно
 * серверного права.
 *
 * Возвращает:
 *  flagged        — стоит ли писать алерт;
 *  code/severity  — booster_unbacked_grant (medium) либо booster_forged (high);
 *  allowedUntil   — право + допустимое расхождение часов;
 *  excessMs       — насколько заявка больше допустимого;
 *  source         — источник из журнала клиента (если есть);
 *  reason/method  — готовые тексты для админки.
 *
 * @param {{clientUntil?:number, entitlementUntil?:number, now?:number, journal?:unknown}} input
 */
export function classifyBoosterClaim(input) {
  const src = input && typeof input === 'object' ? input : {};
  const nowMs = number(src.now, Date.now());
  const until = Math.max(0, number(src.clientUntil, 0));
  const right = Math.max(0, number(src.entitlementUntil, 0));
  // Нижняя граница честного срока: оплаченное право или «сейчас»,
  // плюс допуск на расхождение часов. Игровые выдачи в это не входят —
  // они либо проводятся через /api/booster-grant, либо дают разрыв
  // не больше игрового лимита (см. BOOSTER_UNBACKED_MAX_MS).
  const floor = Math.max(right, nowMs);
  const allowedUntil = floor + BOOSTER_CLOCK_SLACK_MS;
  const excessMs = Math.max(0, until - allowedUntil);
  const journal = summarizeBoosterJournal(src.journal, nowMs);
  const claimedSpan = Math.max(0, until - nowMs);

  const base = {
    flagged: false,
    code: null,
    severity: 'low',
    allowedUntil: allowedUntil,
    excessMs: 0,
    pendingHours: 0,
    explained: false,
    source: journal.latest ? journal.latest.src : '',
    sourceLabel: journal.latest ? boosterSourceLabel(journal.latest.src) : '',
    journal: journal,
  };

  // Истёкшая/нулевая метка или заявка в пределах права + часовой запас.
  if (until <= 0 || excessMs <= 0) return base;

  base.flagged = true;
  base.excessMs = excessMs;
  base.pendingHours = journal.freshHours;

  // ★ Разрыв до двух часов объясним игровой выдачей (ежедневка 1 ч,
  //   запас на гонку/офлайн). Это повод присмотреться, но НЕ high:
  //   иначе каждая ежедневка выглядит как взлом.
  if (excessMs <= BOOSTER_UNBACKED_MAX_MS + BOOSTER_CLOCK_SLACK_MS) {
    base.code = 'booster_unbacked_grant';
    base.severity = 'medium';
    if (journal.latest) {
      base.explained = true;
      base.reason =
        `boosters.incomeUntil = ${new Date(until).toISOString()} — на ` +
        `${formatBoosterSpan(excessMs)} дольше серверного права ` +
        `(${new Date(right).toISOString()}). В журнале клиента свежая выдача ` +
        `«${boosterSourceLabel(journal.latest.src)}» на ` +
        `${formatBoosterSpan(journal.latest.hours * 3600000)} — это игровая ` +
        `награда, которую сервер не учёл, а не обязательно подделка.`;
      base.method =
        'Бустер выдан игровой механикой на клиенте и не попал в серверное право ' +
        '(офлайн-клейм, старый клиент или гонка перед сохранением). ' +
        'Проверьте, что клиент отправляет награду на /api/booster-grant.';
    } else {
      base.reason =
        `boosters.incomeUntil = ${new Date(until).toISOString()} — на ` +
        `${formatBoosterSpan(excessMs)} дольше серверного права ` +
        `(${new Date(right).toISOString()}). Журнала выдач нет (старый клиент, ` +
        `очищенный сейв или ручная правка) — размер разрыва всё ещё укладывается ` +
        `в игровую награду.`;
      base.method =
        'Срок похож на игровую награду, но подтвердить её нечем: ' +
        'в сейве нет журнала /api/booster-grant. Не доказательство взлома; ' +
        'если повторится с большим сроком — считайте подделкой.';
    }
    base.note =
      'Срок бустера сверх серверного права, но в пределах игровой выдачи. ' +
      `Осталось по сейву ${formatBoosterSpan(claimedSpan)}.`;
  } else {
    base.code = 'booster_forged';
    base.severity = 'high';
    const journalText = journal.latest
      ? `Последняя игровая выдача в журнале — «${boosterSourceLabel(journal.latest.src)}», ` +
        `${formatBoosterSpan(nowMs - journal.latest.at)} назад; она не покрывает разрыв.`
      : 'В журнале клиента нет игровых выдач.';
    base.reason =
      `boosters.incomeUntil = ${new Date(until).toISOString()} — на ` +
      `${formatBoosterSpan(excessMs)} дольше серверного права ` +
      `(${new Date(right).toISOString()}). ${journalText}`;
    base.method =
      'Такой разрыв нельзя объяснить покупкой или игровой наградой. ' +
      'Возможные способы: правка boosters.incomeUntil в localStorage, ' +
      'подмена облачного сейва, повторная выдача или самописный клиент.';
    base.note = 'Срок бустера не подтверждён ни правом, ни журналом выдач.';
  }

  return base;
}
