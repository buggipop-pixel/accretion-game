// ═══════════════════════════════════════════════════════════════
//  FRAUD-ALERTS.JS — оповещения админки без отката прогресса.
//
//  Смысл: сервер больше не обрезает ресурсы и не откатывает покупки.
//  Если баланс/возможности выглядят подозрительно, сервер только
//  пишет структурированное оповещение: что случилось, на сколько,
//  каким способом это можно было получить и какие числа это доказали.
//
//  Модуль чистый: без Redis, Express и игровых модулей.
// ═══════════════════════════════════════════════════════════════

export const FRAUD_ALERT_HISTORY_LIMIT = 50;
// Одинаковые находки в пределах минуты не плодим: сохраняем один alert
// с count и свежими числами, иначе автосейв заспамит админку.
export const FRAUD_ALERT_DEDUPE_MS = 60 * 1000;

const SEVERITIES = ['low', 'medium', 'high'];

function text(value, fallback) {
  const s = String(value == null ? '' : value).trim();
  return s || String(fallback || '');
}

function number(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : (Number.isFinite(Number(fallback)) ? Number(fallback) : 0);
}
// Единицы и подписи ресурсов: те же значки, что в HUD игры.
// Нужны, чтобы оповещение читалось без документации: «4.2 млн ✦/ч».
export const FRAUD_UNITS = {
  dust: '✦',
  dustTotal: '✦',
  energy: '⚡',
  metalAmount: '⚙',
  civLevel: 'ур.',
  capability: '⚙',
};

const RESOURCE_LABELS = {
  dust: 'пыль',
  dustTotal: 'всего добыто пыли',
  energy: 'энергия',
  metalAmount: 'металлы',
  civLevel: 'уровень цивилизации',
  capability: 'стоимость планет/систем',
};

// Короткий формат больших чисел для человеческой фразы: 4 200 000 → «4.2 млн».
export function formatAmount(value) {
  const n = Math.abs(number(value, 0));
  const sign = number(value, 0) < 0 ? '-' : '';
  if (n >= 1e9) return sign + (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + ' млрд';
  if (n >= 1e6) return sign + (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + ' млн';
  if (n >= 1e3) return sign + (n / 1e3).toFixed(1).replace(/\.0$/, '') + ' тыс.';
  return sign + String(Math.round(n));
}

// Окно времени по-русски: «45 с», «12 мин», «1.5 ч».
export function formatWindow(ms) {
  const n = Math.max(0, number(ms, 0));
  if (n < 60 * 1000) return Math.max(1, Math.round(n / 1000)) + ' с';
  if (n < 3600 * 1000) return Math.round(n / 60000) + ' мин';
  return (n / 3600000).toFixed(1).replace(/\.0$/, '') + ' ч';
}

/**
 * Собирает числовые доказательства «ожидаемо vs фактически».
 * Возвращает ровно те поля, которые потом рендерит админка:
 * {expectedPerHour, actualGain, windowMs, ratio, field, label, unit}.
 */
export function gainEvidence(input) {
  const src = input && typeof input === 'object' ? input : {};
  const field = text(src.field, 'dust');
  const label = text(src.label, RESOURCE_LABELS[field] || field);
  const unit = text(src.unit, FRAUD_UNITS[field] || '');
  const windowMs = Math.max(0, number(src.windowMs, 0));
  const expectedPerHour = Math.max(0, number(src.expectedPerHour, 0));
  const actualGain = Math.max(0, number(src.actualGain, 0));
  // За окно можно было получить только rate × часы. Окно меньше часа
  // не даёт права на «часовой» доход — именно на этом ловятся накрутки.
  const allowedForWindow = src.allowedForWindow != null
    ? Math.max(0, number(src.allowedForWindow, 0))
    : expectedPerHour * (windowMs / 3600000);
  const delta = Math.max(0, actualGain - allowedForWindow);
  const ratio = allowedForWindow > 0 ? actualGain / allowedForWindow : (actualGain > 0 ? Infinity : 0);
  return {
    field,
    label,
    unit,
    windowMs,
    windowText: windowMs > 0 ? formatWindow(windowMs) : 'неизвестное время',
    expectedPerHour,
    actualGain,
    allowedForWindow,
    delta,
    ratio: Number.isFinite(ratio) ? Math.round(ratio * 100) / 100 : null,
    legitimate: text(src.legitimate, 'обычный доход в игре: пассивка, клики, миссии и награды'),
  };
}

// Человеческая фраза ровно в нужном формате:
// «За 1 ч игрок мог получить максимум 4.2 млн ✦ (доход 4.2 млн ✦/ч),
//  а получил 412 млн ✦ — в 98× больше возможного».
export function describeGain(input) {
  const ev = gainEvidence(input);
  const unit = ev.unit ? ' ' + ev.unit : '';
  const expected = formatAmount(ev.allowedForWindow);
  const rate = formatAmount(ev.expectedPerHour);
  const actual = formatAmount(ev.actualGain);

  if (ev.expectedPerHour <= 0 && ev.allowedForWindow <= 0) {
    return `За ${ev.windowText} легального дохода «${ev.label}» не было вовсе, ` +
      `а в сейве появилось ${actual}${unit}. Легальный источник: ${ev.legitimate}.`;
  }
  if (ev.ratio != null && ev.ratio <= 1.05) {
    return `За ${ev.windowText} игрок мог получить максимум ${expected}${unit} ` +
      `(доход ${rate}${unit}/ч), а получил ${actual}${unit} — в пределах допустимого.`;
  }
  const ratioText = ev.ratio != null && ev.ratio !== Infinity
    ? 'в ' + ev.ratio + '× больше возможного'
    : 'при нулевом допустимом доходе';
  return `За ${ev.windowText} игрок мог получить максимум ${expected}${unit} ` +
    `(доход ${rate}${unit}/ч), а получил ${actual}${unit} — ${ratioText}.`;
}

// Досчитываем производные поля evidence, чтобы старые записи и ручные
// createFraudAlert(...) получали одинаковый набор чисел для админки.
function normalizeEvidence(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const ev = Object.assign({}, raw);
  if (ev.expectedPerHour != null || ev.actualGain != null) {
    const q = gainEvidence(ev);
    if (ev.windowMs == null && q.windowMs > 0) ev.windowMs = q.windowMs;
    if (ev.ratio == null && q.ratio != null) ev.ratio = q.ratio;
    if (ev.delta == null && q.delta > 0) ev.delta = q.delta;
    if (ev.field == null) ev.field = q.field;
    if (ev.label == null) ev.label = q.label;
    if (ev.unit == null) ev.unit = q.unit;
    if (ev.allowedForWindow == null && q.allowedForWindow > 0) ev.allowedForWindow = q.allowedForWindow;
  }
  return ev;
}

// Обратная совместимость: старые записи без чисел не должны выглядеть
// «пугающе непонятно». Пишем, что именно проверялось и как это получить легально.
function legacyReason(code, field) {
  const legend = {
    phantom_capability:
      'Старая запись без чисел: сервер тогда не сохранял стоимость до/после, только флаг. ' +
      'Сейв содержал больше планет/систем, чем подтверждали траты и бюджет.',
    shield_forged:
      'Старая запись без чисел: в сейве shieldUntil был дальше серверного права/игрового лимита.',
    booster_forged:
      'Старая запись без чисел: в сейве boosters.incomeUntil был дальше серверного права.',
    wallet_clamp:
      'Старая запись без чисел: сервер сравнивал баланс до/после и сохранил только имя поля. ' +
      'Баланс принят без отката, поэтому суммы в запись не попали.',
    jump:
      'Старая запись без чисел: ресурс вырос на порядки за один интервал сохранения, ' +
      'но конкретные значения тогда не сохранялись.',
    last_tick_rewind:
      'Старая запись без чисел: lastTick в сейве ушёл назад относительно прошлого сохранения.',
    last_tick_clamped:
      'Старая запись без чисел: lastTick приходил далеко из будущего и был ограничен сервером.',
  };
  const base = legend[code] || 'Старая запись без чисел: сработала серверная проверка сейва.';
  return base + (field ? ' Поле: ' + field + '.' : '');
}

function fieldsKey(fields) {
  return (Array.isArray(fields) ? fields : [])
    .map(function(f) { return String(f && f.field ? f.field : ''); })
    .filter(Boolean)
    .sort()
    .join(',');
}

/** Нормализует одно оповещение в стабильный формат для admin.html. */
export function createFraudAlert(input) {
  const src = input && typeof input === 'object' ? input : {};
  const at = number(src.at, Date.now()) || Date.now();
  const code = text(src.code, 'suspicious');
  const severity = SEVERITIES.indexOf(src.severity) >= 0 ? src.severity : 'medium';
  return {
    id: text(src.id, code + ':' + at),
    at,
    code,
    severity,
    title: text(src.title, 'Подозрительная активность'),
    reason: text(src.reason, 'Сервер заметил расхождение, но не стал откатывать прогресс.'),
    method: text(src.method, 'Неизвестно — проверьте сохранённый сейв и историю действий.'),
    fields: Array.isArray(src.fields) ? src.fields.filter(Boolean) : [],
    // ★ Даже старые/ручные записи получают досчитанные ratio/delta/окно,
    //   чтобы админка показывала цифры, а не сырой JSON.
    evidence: normalizeEvidence(src.evidence),
    count: Math.max(1, Math.floor(number(src.count, 1))),
  };
}

// ★ Старые записи (только флаг без чисел) переводим в тот же читаемый формат.
// Честно говорим, что сумм нет, но описываем поле, величину и легальный источник.
function legacyAlert(flag, at) {
  const name = text(flag, 'suspicious');
  const parts = name.split(':');
  const code = parts[0];
  const field = parts[1] ? String(parts[1]) : '';
  const info = {
    phantom_capability: {
      title: '🏗 Неоплаченный прирост возможностей (старая запись без чисел)',
      method: 'Сейв содержал больше планет/систем, чем оплачено. Легально: основание систем за пыль/энергию/цив и покупки в магазине. Возможная подмена: правка localStorage/облачного сейва или дубликат планет.',
    },
    shield_forged: {
      title: '🛡 Подозрительный щит (старая запись без чисел)',
      method: 'shieldUntil был дальше серверного права. Легально: покупка щита за звёзды/металлы или игровой ежедневный щит. Возможная подмена: правка shieldUntil в localStorage.',
    },
    booster_forged: {
      title: '⚡ Подозрительный бустер (старая запись без чисел)',
      method: 'boosters.incomeUntil был дальше серверного права. Легально: покупка бустера (одно серверное право на игрока). Возможная подмена: правка boosters.incomeUntil.',
    },
    wallet_clamp: {
      title: '💰 Расхождение баланса (старая запись без чисел)',
      method: 'Легально баланс растёт только от пассивного дохода, кликов, миссий/наград и покупок; сверх допуска он не начисляется. Возможная подмена: правка localStorage/облачного сейва или повторное начисление награды.',
    },
    jump: {
      title: '📈 Резкий скачок ресурсов (старая запись без чисел)',
      method: 'Легально ресурс за интервал сохранения растёт не больше чем на доход × время. Возможные способы: накрутка наград, подмена сейва или баг клиента.',
    },
    last_tick_rewind: {
      title: '⏪ Откат игрового времени (старая запись без чисел)',
      method: 'lastTick ушёл назад. Легально время только растёт; возможна подмена часов устройства или сейва.',
    },
    last_tick_clamped: {
      title: '⏩ Слишком далёкое будущее lastTick (старая запись без чисел)',
      method: 'lastTick пришёл далеко из будущего. Легально время только растёт от текущего момента; проверьте часы устройства.',
    },
  };
  const details = info[code] || {
    title: '⚠️ ' + name + ' (старая запись без чисел)',
    method: 'Сработала серверная проверка сейва. Проверьте сейв и историю сохранений игрока.',
  };
  return createFraudAlert({
    id: code + ':' + at,
    at,
    code,
    severity: 'medium',
    title: details.title,
    reason: legacyReason(code, field),
    method: details.method,
    fields: field ? [{ field: field, label: RESOURCE_LABELS[field] || field, legacy: true }] : [],
    evidence: {
      legacy: true,
      legacyFlag: name,
      field: field || null,
      label: field ? (RESOURCE_LABELS[field] || field) : null,
      unit: FRAUD_UNITS[field] || '',
      expectedPerHour: null,
      actualGain: null,
      windowMs: null,
      ratio: null,
      note: 'В старой записи числа не сохранялись — здесь только поле и способ получения.',
    },
  });
}

/** Достаёт историю оповещений из записи save_flag, включая старый формат. */
export function alertsFromRecord(record) {
  const src = record && typeof record === 'object' ? record : {};
  const at = number(src.at, 0) || Date.now();
  if (Array.isArray(src.alerts) && src.alerts.length) {
    return src.alerts
      .map(createFraudAlert)
      .sort(function(a, b) { return b.at - a.at; });
  }
  const flags = Array.isArray(src.flags) ? src.flags : [];
  return flags.map(function(flag) { return legacyAlert(flag, at); })
    .sort(function(a, b) { return b.at - a.at; });
}

/**
 * Добавляет оповещения к записи save_flag.
 * Возвращает новую запись { flags, at, alerts }.
 */
export function mergeFraudAlerts(prev, incoming, now) {
  const base = prev && typeof prev === 'object' ? prev : {};
  const at = number(now, Date.now()) || Date.now();
  const history = alertsFromRecord(base).slice().sort(function(a, b) { return a.at - b.at; });
  const flags = new Set(Array.isArray(base.flags) ? base.flags.map(String) : []);

  const list = (Array.isArray(incoming) ? incoming : [incoming])
    .filter(function(a) { return a && typeof a === 'object'; })
    .map(function(a) { return createFraudAlert(a); });

  for (const alert of list) {
    flags.add(alert.code);
    const last = history[history.length - 1];
    const same = last &&
      last.code === alert.code &&
      fieldsKey(last.fields) === fieldsKey(alert.fields) &&
      Math.abs(alert.at - last.at) <= FRAUD_ALERT_DEDUPE_MS;
    if (same) {
      last.count = Math.max(1, Number(last.count) || 1) + 1;
      last.at = Math.max(last.at, alert.at);
      last.reason = alert.reason;
      last.method = alert.method;
      last.evidence = alert.evidence;
      last.severity = alert.severity;
    } else {
      history.push(alert);
    }
  }

  return {
    flags: Array.from(flags),
    at,
    alerts: history
      .sort(function(a, b) { return a.at - b.at; })
      .slice(-FRAUD_ALERT_HISTORY_LIMIT),
  };
}

/** Короткая сводка для списка игроков/бейджа админки. */
export function summarizeFraudAlerts(record) {
  const alerts = alertsFromRecord(record);
  return {
    count: alerts.length,
    lastAt: alerts.length ? alerts[0].at : 0,
    flags: alerts.map(function(a) { return a.code; }),
  };
}
