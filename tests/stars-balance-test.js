// ═══════════════════════════════════════════════════════════════
//  Тесты lib/stars-balance.js — баланс Stars бота.
// ═══════════════════════════════════════════════════════════════
let passed = 0;
let failed = 0;

function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else {
    console.error('❌ ' + name + (extra ? ' → ' + extra : ''));
    failed++;
  }
}

(async () => {
  const {
    parseStarBalance,
    formatStarBalance,
    starTransactionAmount,
  } = await import('../lib/stars-balance.js');

  console.log('========================================');
  console.log('🧪 ТЕСТЫ БАЛАНСА TELEGRAM STARS');

  // ── Официальный StarAmount ─────────────────────────────────
  const paid = parseStarBalance({ amount: 200 });
  assert('getMyStarBalance: amount=200 читается как 200', paid.amount === 200 && paid.total === 200);
  assert('Старое поле balance больше не даёт ноль', paid.display === '200');

  const oldShape = parseStarBalance({ balance: 350 });
  assert('Совместимость: обёртка с balance', oldShape.amount === 350);

  const empty = parseStarBalance({});
  assert('Пустой result → 0', empty.amount === 0 && empty.total === 0);

  const broken = parseStarBalance(null);
  assert('null result → 0', broken.amount === 0 && broken.display === '0');

  const negative = parseStarBalance({ amount: -75 });
  assert('Отрицательный баланс (возвраты/траты) сохраняется', negative.amount === -75);

  // ── Нанозвёзды ─────────────────────────────────────────────
  assert('nanostar_amount: 0.5 звезды',
    parseStarBalance({ amount: 10, nanostar_amount: 500000000 }).total === 10.5);
  assert('fractional отображается с двумя знаками',
    formatStarBalance(10, 250000000) === '10.25');
  assert('nanostar без amount даёт 0 целых',
    parseStarBalance({ nanostar_amount: 500000000 }).total === 0.5);
  assert('Мусор в nanostar_amount → 0',
    parseStarBalance({ amount: 3, nanostar_amount: 'x' }).total === 3);

  // ── Транзакции ─────────────────────────────────────────────
  assert('Сумма транзакции +200', starTransactionAmount({ amount: 200 }) === 200);
  assert('Сумма транзакции -75', starTransactionAmount({ amount: -75 }) === -75);
  assert('Без amount транзакция = 0', starTransactionAmount({}) === 0);
  assert('null транзакция = 0', starTransactionAmount(null) === 0);

  console.log('========================================');
  console.log(`ИТОГО: Пройдено ${passed}, Провалено ${failed}`);
  if (failed > 0) process.exitCode = 1;
})();
