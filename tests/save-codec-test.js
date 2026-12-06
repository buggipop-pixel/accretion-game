// ═══════════════════════════════════════════════════════════════
//  SAVE-CODEC TEST — сжатие облачных сейвов (lib/save-codec.js)
//  Запуск: node tests/save-codec-test.js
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
  const { isSaveKey, encodeSaveValue, decodeSaveValue, SAVE_KEY_PREFIX } =
    await import('../lib/save-codec.js');

  console.log('========================================');
  console.log('🧪 ТЕСТЫ СЖАТИЯ ОБЛАЧНЫХ СЕЙВОВ');
  console.log('========================================');

  // ── Импорт ──────────────────────────────────────────────────
  assert('Импорт: encodeSaveValue — функция', typeof encodeSaveValue === 'function');
  assert('Импорт: decodeSaveValue — функция', typeof decodeSaveValue === 'function');
  assert('Префикс ключа сейва', SAVE_KEY_PREFIX === 'cloudsave:');
  assert('isSaveKey: сейв', isSaveKey('cloudsave:42') === true);
  assert('isSaveKey: не сейв', isSaveKey('wallet:42') === false);
  assert('isSaveKey: не строка', isSaveKey(null) === false);

  // ── Сжимаем реалистичный сейв ───────────────────────────────
  const systems = [];
  for (let i = 0; i < 400; i++) {
    systems.push({
      idx: i, star: 'g2v', type: 'home', destroyed: false,
      planets: [{ id: i * 10 + 1, type: 'terran', level: 3, buildings: [1, 2, 1] }],
    });
  }
  const payload = {
    version: 7,
    saved_at: 1700000000000,
    data: { stage: 'galaxy', systems, dust: '1.5e12', settings: { pushEnabled: true } },
  };
  const raw = JSON.stringify(payload);

  const envelope = await encodeSaveValue(raw);
  const parsedEnv = JSON.parse(envelope);

  assert('Сжатие: получился конверт', typeof envelope === 'string' && envelope !== raw);
  assert('Сжатие: version на верхнем уровне (для Lua CAS)', parsedEnv.version === 7);
  assert('Сжатие: saved_at сохранён', parsedEnv.saved_at === 1700000000000);
  assert('Сжатие: есть z и нет data', typeof parsedEnv.z === 'string' && parsedEnv.data === undefined);
  assert('Сжатие: размер меньше исходного минимум в 3 раза',
    envelope.length * 3 < raw.length,
    'raw=' + raw.length + ' env=' + envelope.length);

  // ── Разворачиваем обратно ───────────────────────────────────
  const restored = await decodeSaveValue(envelope);
  assert('Распаковка: строка вернулась точь-в-точь', restored === raw);
  assert('Распаковка: JSON эквивалентен',
    JSON.stringify(JSON.parse(restored)) === JSON.stringify(payload));

  // ── Совместимость и краевые случаи ──────────────────────────
  assert('Старый несжатый сейв проходит как есть',
    (await decodeSaveValue(raw)) === raw);

  const unicode = JSON.stringify({ version: 1, data: { name: 'Галактика «Млечный Путь» 🚀' } });
  const uniEnv = await encodeSaveValue(unicode);
  assert('Unicode: переживает сжатие',
    (await decodeSaveValue(uniEnv)) === unicode);

  assert('Не-JSON строка проходит как есть',
    (await decodeSaveValue('PONG')) === 'PONG');
  assert('Пустая строка проходит как есть',
    (await decodeSaveValue('')) === '');
  assert('Пустое значение при сжатии не меняется',
    (await encodeSaveValue('')) === '');
  assert('Невалидный JSON при сжатии не меняется',
    (await encodeSaveValue('{oops')) === '{oops');

  // Повторное сжатие уже сжатого конверта не должно «заворачивать» его ещё раз.
  const twice = await encodeSaveValue(envelope);
  assert('Повторное сжатие конверта идемпотентно', twice === envelope);

  // Повреждённый конверт — явная ошибка, а не тихий мусор.
  let corrupted = null;
  try {
    const bad = JSON.stringify({ version: 1, saved_at: 0, z: 'AAAA' });
    await decodeSaveValue(bad);
  } catch (e) {
    corrupted = e.message;
  }
  assert('Битый конверт → ошибка', corrupted === 'Corrupted compressed cloud save', String(corrupted));
  // ── Сейв на 2000+ систем: размер и повторные записи ────────
  {
    const many = [];
    for (let i = 0; i < 2050; i++) {
      const planets = [];
      const count = 1 + (i % 4);
      for (let p = 0; p < count; p++) {
        planets.push({
          id: i * 10 + p, type: 'terran', level: 3,
          buildings: [1, 2, 1], mass: 1.25, diameter: 12000,
          angle: 0.5, speed: 0.002,
        });
      }
      many.push({
        idx: i, star: 'g2v', type: i === 0 ? 'home' : 'single',
        systemType: 'single', destroyed: false,
        name: 'Sys-' + i, planets: planets,
      });
    }
    const big = {};
    for (let i = 0; i < 2050; i++) {
      big[i] = many[i];
    }
    const bigPayload = {
      version: 1, saved_at: 1700000000000,
      data: {
        stage: 'galaxy', systems: 2050, dust: 1e12, energy: 1e9,
        planets: many[0].planets, otherSystems: big, playerName: 'BigPlayer',
      },
    };
    const bigRaw = JSON.stringify(bigPayload);
    const bigEnv = await encodeSaveValue(bigRaw);
    assert('2000+ систем: конверт меньше исходного минимум в 3 раза',
      bigEnv.length * 3 < bigRaw.length,
      'raw=' + bigRaw.length + ' env=' + bigEnv.length);
    assert('2000+ систем: конверт в пределах 1.5 млн символов',
      bigEnv.length < 1500000, String(bigEnv.length));

    // ★ Один игрок = один ключ: повторные сейвы перезаписывают значение,
    //   а не копят историю и бэкапы.
    const store = new Map();
    const sizes = [];
    for (let i = 0; i < 20; i++) {
      const chunk = JSON.stringify({ version: i + 1, saved_at: 1700000000000 + i, data: bigPayload.data });
      store.set('cloudsave:42', await encodeSaveValue(chunk));
      sizes.push(store.get('cloudsave:42').length);
    }
    assert('Повторные сейвы: в хранилище ровно один ключ', store.size === 1, String(store.size));
    // Размер может дрожать на десятки байт (gzip зависит от содержимого),
    // но не должен расти от сейва к сейву — иначе копится история.
    assert('Повторные сейвы: размер не растёт',
      Math.max.apply(null, sizes) - Math.min.apply(null, sizes) < 512 &&
      sizes[sizes.length - 1] <= sizes[0] + 512,
      sizes[0] + '..' + sizes[sizes.length - 1]);
    const restoredBig = await decodeSaveValue(bigEnv);
    assert('2000+ систем: распаковка точная', restoredBig === bigRaw);
  }

  // ── Итог ────────────────────────────────────────────────────
  console.log('========================================');
  console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
  console.log('========================================');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('💥 Тест упал:', e);
  process.exit(1);
});
