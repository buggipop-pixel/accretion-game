// ═══════════════════════════════════════════════════════════════
//  STARS-BALANCE.JS — разбор ответа getMyStarBalance.
//
//  ★ Причина бага «баланс бота всегда 0»: Bot API возвращает
//  StarAmount { amount, nanostar_amount }, а админка читала
//  несуществующее поле `balance` → Number(undefined) → 0.
//
//  Модуль чистый: без fetch и Express.
// ═══════════════════════════════════════════════════════════════

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Человеческая строка для StarAmount: целые звёзды + дробная часть.
 * Telegram хранит дробную часть в нанозвёздах (1e-9).
 */
export function formatStarBalance(amount, nanostarAmount) {
  const whole = num(amount);
  const nanos = num(nanostarAmount);
  const total = whole + nanos / 1e9;
  if (!nanos) return String(whole);
  return Number.isInteger(total) ? String(total) : total.toFixed(2);
}

/**
 * Нормализует result из getMyStarBalance.
 * Терпит старый/обёрнутый формат с полем balance, чтобы деплой не ломался,
 * но приоритет — официальные amount/nanostar_amount.
 *
 * @param {object} result — result из ответа Bot API
 * @returns {{amount:number, nanostarAmount:number, total:number, display:string}}
 */
export function parseStarBalance(result) {
  const src = (result && typeof result === 'object') ? result : {};
  const hasAmount = src.amount != null && Number.isFinite(Number(src.amount));
  const amount = Math.trunc(hasAmount ? Number(src.amount) : num(src.balance));
  const nanostarAmount = Math.trunc(num(src.nanostar_amount));
  const total = amount + nanostarAmount / 1e9;
  return {
    amount: amount,
    nanostarAmount: nanostarAmount,
    total: total,
    display: formatStarBalance(amount, nanostarAmount),
  };
}

/** Сумма одной транзакции в звёздах (для таблицы админки). */
export function starTransactionAmount(tx) {
  const src = (tx && typeof tx === 'object') ? tx : {};
  return Math.trunc(num(src.amount));
}
