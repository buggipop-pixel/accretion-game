// ═══════════════════════════════════════════════════════════════
//  Тесты lib/booster-provenance.js — откуда взялся срок бустера.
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
    sanitizeBoosterJournal,
    summarizeBoosterJournal,
    classifyBoosterClaim,
    boosterSourceLabel,
    formatBoosterSpan,
    BOOSTER_CLOCK_SLACK_MS,
    BOOSTER_UNBACKED_MAX_MS,
    BOOSTER_JOURNAL_LIMIT,
  } = await import('../lib/booster-provenance.js');

  console.log('========================================');
  console.log('🧪 ТЕСТЫ ИСТОЧНИКА БУСТЕРА');

  const now = 1700000000000;
  const HOUR = 3600 * 1000;

  // ── Санитайзер клиентского журнала ─────────────────────────
  const dirty = [
    { src: 'daily', at: now - 5 * 60 * 1000, hours: 1 },
    { src: 'DAILY', at: now - 6 * 60 * 1000, hours: 0.5 },
    { src: 'x'.repeat(40), at: now, hours: 1 },
    { src: 'bad source!', at: now, hours: 1 },
    { src: 'event', at: 'nope', hours: 1 },
    { src: 'event', at: now, hours: -5 },
    { src: 'event', at: now, hours: 999 },
    null,
    'str',
  ];
  const clean = sanitizeBoosterJournal(dirty);
  assert('Санитайзер оставляет только валидные записи', clean.length === 2, JSON.stringify(clean));
  assert('Источник приводится к нижнему регистру', clean[0].src === 'daily' && clean[1].src === 'daily');
  assert('Не-массив → пустой журнал', sanitizeBoosterJournal(null).length === 0);

  const many = [];
  for (let i = 0; i < 40; i++) many.push({ src: 'daily', at: now - i * 1000, hours: 1 });
  assert('Журнал ограничен ' + BOOSTER_JOURNAL_LIMIT + ' записями',
    sanitizeBoosterJournal(many).length === BOOSTER_JOURNAL_LIMIT);

  const summary = summarizeBoosterJournal(dirty, now);
  assert('Сводка считает свежие часы', summary.freshHours === 1.5, JSON.stringify(summary));
  assert('Сводка отдаёт последнюю свежую выдачу', summary.latest && summary.latest.src === 'daily');

  const stale = summarizeBoosterJournal([{ src: 'daily', at: now - 24 * HOUR, hours: 1 }], now);
  assert('Старая запись не считается свежей', stale.freshCount === 0 && stale.latest === null);

  // ── Подписи и формат ───────────────────────────────────────
  assert('Подпись источника «daily»', boosterSourceLabel('daily') === 'ежедневное задание');
  assert('Неизвестный источник показывается как есть', boosterSourceLabel('custom_thing') === 'custom_thing');
  assert('Пустой источник — «неизвестно»', boosterSourceLabel('') === 'неизвестно');
  assert('Формат 45 секунд', formatBoosterSpan(45 * 1000) === '45 с');
  assert('Формат 12 минут', formatBoosterSpan(12 * 60 * 1000) === '12 мин');
  assert('Формат 1.5 часа', formatBoosterSpan(1.5 * HOUR) === '1.5 ч');

  // ── Классификация ──────────────────────────────────────────
  const inPast = classifyBoosterClaim({ clientUntil: now - HOUR, entitlementUntil: 0, now: now });
  assert('Истёкшая метка не подозрительна', inPast.flagged === false);

  const withinSlack = classifyBoosterClaim({
    clientUntil: now + BOOSTER_CLOCK_SLACK_MS, entitlementUntil: 0, now: now,
  });
  assert('Расхождение часов в пределах допуска не подозрительно', withinSlack.flagged === false);

  const noJournal = classifyBoosterClaim({
    clientUntil: now + HOUR, entitlementUntil: 0, now: now,
  });
  assert('Без журнала разрыв в 1 час = medium', noJournal.code === 'booster_unbacked_grant' && noJournal.severity === 'medium');
  assert('Без журнала источник неизвестен', noJournal.source === '' && noJournal.explained === false);

  const noJournalFar = classifyBoosterClaim({
    clientUntil: now + 30 * 24 * HOUR, entitlementUntil: 0, now: now,
  });
  assert('Без журнала далёкий срок = high', noJournalFar.code === 'booster_forged' && noJournalFar.severity === 'high');

  const dailyJournal = [{ src: 'daily', at: now - 5 * 60 * 1000, hours: 1 }];
  const withDaily = classifyBoosterClaim({
    clientUntil: now + HOUR, entitlementUntil: 0, now: now, journal: dailyJournal,
  });
  assert('Ежедневка объясняет +1 час (medium)', withDaily.flagged === true && withDaily.code === 'booster_unbacked_grant');
  assert('У explainable алерта severity = medium', withDaily.severity === 'medium');
  assert('В источнике указана ежедневка', withDaily.source === 'daily' && withDaily.sourceLabel === 'ежедневное задание');
  assert('В причине есть подпись источника', /ежедневное задание/.test(withDaily.reason), withDaily.reason);

  const paidActive = classifyBoosterClaim({
    clientUntil: now + 2 * HOUR, entitlementUntil: now + 2 * HOUR, now: now,
  });
  assert('Метка в пределах оплаченного права не подозрительна', paidActive.flagged === false);

  const screenshotCase = classifyBoosterClaim({
    clientUntil: now + 1000,
    entitlementUntil: now - 17 * 24 * HOUR,
    now: now,
    journal: dailyJournal,
  });
  assert('Кейс из админки: бустер, истекающий через секунду, не подозрителен',
    screenshotCase.flagged === false, screenshotCase.code);

  const expiredRightLongClaim = classifyBoosterClaim({
    clientUntil: now + 3 * HOUR,
    entitlementUntil: now - 17 * 24 * HOUR,
    now: now,
  });
  assert('Истёкшее право + заявка на 3 часа = high', expiredRightLongClaim.code === 'booster_forged');

  const farFuture = classifyBoosterClaim({
    clientUntil: now + 30 * 24 * HOUR,
    entitlementUntil: 0,
    now: now,
    journal: dailyJournal,
  });
  assert('Месяц бустера не объяснить одной ежедневкой',
    farFuture.code === 'booster_forged' && farFuture.severity === 'high');

  const tooManyHours = classifyBoosterClaim({
    clientUntil: now + BOOSTER_UNBACKED_MAX_MS + HOUR,
    entitlementUntil: 0,
    now: now,
    journal: dailyJournal,
  });
  assert('Разрыв больше неподтверждённого лимита — high', tooManyHours.code === 'booster_forged');

  const forgedJournalHours = classifyBoosterClaim({
    clientUntil: now + BOOSTER_UNBACKED_MAX_MS,
    entitlementUntil: 0,
    now: now,
    journal: [
      { src: 'daily', at: now - 60 * 1000, hours: 2 },
      { src: 'event', at: now - 2 * 60 * 1000, hours: 2 },
    ],
  });
  assert('Журнал не делает medium-разрыв high', forgedJournalHours.code === 'booster_unbacked_grant');

  const threeHours = classifyBoosterClaim({
    clientUntil: now + 3 * HOUR,
    entitlementUntil: 0,
    now: now,
    journal: dailyJournal,
  });
  assert('Разрыв в 3 часа при любом журнале = high', threeHours.code === 'booster_forged');

  assert('Метка в прошлом не даёт excess', classifyBoosterClaim({
    clientUntil: now - 10 * HOUR, entitlementUntil: now + 2 * HOUR, now: now,
  }).excessMs === 0);

  console.log('========================================');
  console.log(`ИТОГО: Пройдено ${passed}, Провалено ${failed}`);
  if (failed > 0) process.exitCode = 1;
})();
