// ═══════════════════════════════════════════════════════════════
//  Тесты мягкого аудита кошелька и оповещений админки.
//
//  Контракт: сервер НЕ откатывает ресурсы и покупки. Подозрительный
//  прирост только описывается (причина, способ, доказательства) и
//  уходит в админку.
// ═══════════════════════════════════════════════════════════════
let passed = 0;
let failed = 0;

function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else {
    console.error('❌ ' + name + (extra !== undefined ? ' → ' + extra : ''));
    failed++;
  }
}

(async () => {
  const { auditWallet } = await import('../lib/wallet.js');
  const {
    createFraudAlert, mergeFraudAlerts, alertsFromRecord, summarizeFraudAlerts,
    FRAUD_ALERT_HISTORY_LIMIT, describeGain, gainEvidence, formatAmount,
  } = await import('../lib/fraud-alerts.js');

  console.log('========================================');
  console.log('🧪 ТЕСТЫ ОПОВЕЩЕНИЙ АНТИЧИТА');
  console.log('========================================');

  // ── 1. Крупный прирост принимается, но попадает в findings ──
  {
    const wallet = { dust: 1000, dustTotal: 5000, energy: 100, civLevel: 5, metalAmount: 0 };
    const save = { dust: 1e9, dustTotal: 1e9, energy: 100, civLevel: 5, metalAmount: 0 };
    const res = auditWallet(wallet, save, { dust: 100, energy: 10, civ: 1, metals: 1 });

    assert('Аудит не возвращает clamped', res.clamped === undefined);
    assert('Сейв получает клиентский баланс без обрезки', res.data.dust === 1e9, res.data.dust);
    assert('Кошелёк принимает клиентский баланс', wallet.dust === 1e9, wallet.dust);
    assert('Крупный прирост отмечен finding-ом',
      res.findings.some((f) => f.code === 'wallet_unearned_gain' && f.field === 'dust' && f.extra > 0));
    assert('dustTotal тоже проверяется',
      res.findings.some((f) => f.code === 'wallet_unearned_gain' && f.field === 'dustTotal'));
  }

  // ── 2. Честная трата не считается нарушением ───────────────
  {
    const wallet = { dust: 5000000, dustTotal: 5000000, energy: 100, civLevel: 5, metalAmount: 0 };
    const save = { dust: 100000, dustTotal: 5000000, energy: 100, civLevel: 5, metalAmount: 0 };
    const res = auditWallet(wallet, save, { dust: 100, energy: 10, civ: 1, metals: 1 });

    assert('Трата принимается без findings', res.findings.length === 0, JSON.stringify(res.findings));
    assert('Трата видна в spent', res.spent.indexOf('dust') >= 0);
    assert('Баланс после покупки сохранён', res.data.dust === 100000 && wallet.dust === 100000);
  }

  // ── 3. Некорректное значение не ломает сейв ─────────────────
  {
    const wallet = { dust: 1000, dustTotal: 5000, energy: 100, civLevel: 5, metalAmount: 0 };
    const res = auditWallet(wallet, { dust: -50, dustTotal: -1, energy: 100, civLevel: 5, metalAmount: 0 }, {});
    assert('Отрицательная пыль санитизируется в 0', res.data.dust === 0, res.data.dust);
    assert('Отрицательный dustTotal санитизируется в 0', res.data.dustTotal === 0, res.data.dustTotal);
    assert('Некорректные значения дают findings',
      res.findings.filter((f) => f.code === 'wallet_invalid_value').length >= 2);
  }

  // ── 4. История оповещений и дедупликация ────────────────────
  {
    const first = mergeFraudAlerts(null, createFraudAlert({
      code: 'wallet_unearned_gain', at: 1000000, title: 'Прирост',
      reason: 'причина', method: 'способ', fields: [{ field: 'dust' }],
    }), 1000000);
    assert('Первое оповещение записано', first.alerts.length === 1 && first.flags.indexOf('wallet_unearned_gain') >= 0);

    const second = mergeFraudAlerts(first, createFraudAlert({
      code: 'wallet_unearned_gain', at: 1030000, title: 'Прирост',
      reason: 'новая причина', method: 'новый способ', fields: [{ field: 'dust' }],
    }), 1030000);
    assert('Повтор в пределах минуты не плодит запись',
      second.alerts.length === 1 && second.alerts[0].count === 2, JSON.stringify(second.alerts));
    assert('Свежая причина сохраняется', second.alerts[0].reason === 'новая причина');

    const third = mergeFraudAlerts(second, createFraudAlert({
      code: 'wallet_unearned_gain', at: 1200000, title: 'Прирост',
      reason: 'позже', method: 'позже', fields: [{ field: 'dust' }],
    }), 1200000);
    assert('Повтор позже минуты — новая запись', third.alerts.length === 2, third.alerts.length);
  }

  // ── 5. Старые save_flag читаются как оповещения ─────────────
  {
    const legacy = alertsFromRecord({ flags: ['phantom_capability', 'jump:dust'], at: 123456 });
    assert('Старые флаги превращаются в alert-ы', legacy.length === 2);
    assert('У старого флага есть причина и способ',
      !!legacy[0].reason && !!legacy[0].method && legacy[0].title.indexOf('прирост') >= 0);
    const summary = summarizeFraudAlerts({ flags: ['phantom_capability'] });
    assert('Сводка считает флаги', summary.count === 1 && summary.flags[0] === 'phantom_capability');
  }

  // ── 6. История не растёт бесконечно ─────────────────────────
  {
    let rec = null;
    for (let i = 0; i < FRAUD_ALERT_HISTORY_LIMIT + 10; i++) {
      rec = mergeFraudAlerts(rec, createFraudAlert({
        code: 'jump:dust', at: 1000000 + i * 120000, title: 'Скачок',
        reason: 'r', method: 'm', fields: [{ field: 'dust' }],
      }), 1000000 + i * 120000);
    }
    assert('История ограничена лимитом', rec.alerts.length === FRAUD_ALERT_HISTORY_LIMIT, rec.alerts.length);
  }
  // ── 5б. Новые оповещения — с числами и понятной фразой ──────
  {
    // Пример из жалобы: мог заработать 4.2 млн/ч, а «заработал» 412 млн.
    const input = {
      field: 'dust', expectedPerHour: 4200000, actualGain: 412000000,
      windowMs: 3600000, legitimate: 'пассивный доход',
    };
    const text = describeGain(input);
    assert('Фраза содержит «мог получить»', text.indexOf('мог получить максимум') >= 0, text);
    assert('Фраза содержит обе суммы в млн', text.indexOf('4.2 млн') >= 0 && text.indexOf('412 млн') >= 0, text);
    assert('Фраза содержит доход в час', text.indexOf('4.2 млн ✦/ч') >= 0, text);
    assert('Фраза содержит кратность', /в 98\.\d+× больше/.test(text), text);

    const q = gainEvidence(input);
    assert('evidence: поле и подпись', q.field === 'dust' && q.label === 'пыль');
    assert('evidence: expectedPerHour', q.expectedPerHour === 4200000);
    assert('evidence: actualGain', q.actualGain === 412000000);
    assert('evidence: окно в мс', q.windowMs === 3600000);
    assert('evidence: ratio > 90', q.ratio > 90, String(q.ratio));
    assert('evidence: delta = превышение', q.delta === 412000000 - 4200000);

    assert('formatAmount: млн', formatAmount(4200000) === '4.2 млн');
    assert('formatAmount: тыс.', formatAmount(42000) === '42 тыс.');

    // createFraudAlert досчитывает ratio/delta для ручных/старых записей.
    const normalized = createFraudAlert({
      code: 'wallet_unearned_gain',
      evidence: { expectedPerHour: 100, actualGain: 500, windowMs: 3600000, field: 'dust' },
    });
    assert('Нормализация evidence: ratio', normalized.evidence.ratio === 5, String(normalized.evidence.ratio));
    assert('Нормализация evidence: delta', normalized.evidence.delta === 400);
    assert('Нормализация evidence: label', normalized.evidence.label === 'пыль');
  }

  // ── 5в. Старый wallet_clamp больше не «чёрный ящик» ─────────
  {
    const old = alertsFromRecord({ flags: ['wallet_clamp:civLevel'], at: 5000 });
    assert('wallet_clamp: запись создана', old.length === 1);
    assert('wallet_clamp: причина объясняет отсутствие чисел',
      old[0].reason.indexOf('Старая запись без чисел') >= 0, old[0].reason);
    assert('wallet_clamp: причина без старой формулировки',
      old[0].reason.indexOf('Старое оповещение о расхождении баланса') === -1);
    assert('wallet_clamp: поле civLevel сохранено',
      old[0].fields.length === 1 && old[0].fields[0].field === 'civLevel');
    assert('wallet_clamp: evidence помечен как legacy',
      old[0].evidence.legacy === true && old[0].evidence.legacyFlag === 'wallet_clamp:civLevel');
    assert('wallet_clamp: способ описывает легальный источник',
      old[0].method.indexOf('Легально') >= 0, old[0].method);
  }
  console.log('========================================');
  console.log(`ИТОГО: Пройдено ${passed}, Провалено ${failed}`);
  if (failed > 0) process.exitCode = 1;
})();
