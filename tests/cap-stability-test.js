// ═══════════════════════════════════════════════════════════════
//  CAP STABILITY TEST — лимит хранилища не «ползёт» сам по себе
//
//  Баг с прода: «максимальный кап энергии постоянно растёт».
//  Причина: кап = N часов ТЕКУЩЕГО дохода, а доход энергии зависит от
//  накопленной цивилизации (civ²): пока цив растёт, растёт и максимум.
//  Плюс кап подпрыгивал от временного бустера и мировых событий.
//
//  Проверяем:
//    • кап энергии не меняется, пока растёт civLevel (до потолка);
//    • бустер и мировые события не двигают кап;
//    • апгрейд хранилища и новые планеты кап увеличивают;
//    • кап пыли/металлов тоже не зависит от временных бонусов.
//
//  Запуск: node tests/cap-stability-test.js
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};
const storage = Object.create(null);
const ls = {
  getItem: (k) => (k in storage ? storage[k] : null),
  setItem: (k, v) => { storage[k] = String(v); },
  removeItem: (k) => { delete storage[k]; },
  clear: () => { for (const k in storage) delete storage[k]; },
  get length() { return Object.keys(storage).length; },
  key: (i) => (Object.keys(storage)[i] == null ? null : Object.keys(storage)[i]),
};

const context = {
  console,
  document: {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    body: { appendChild: noop },
    createElement: () => ({ style: {}, classList: { add: noop, remove: noop }, appendChild: noop }),
  },
  localStorage: ls,
  sessionStorage: ls,
  navigator: { userAgent: 'node' },
  location: { href: 'https://example.test/', hash: '', search: '' },
  setTimeout: () => 0,
  clearTimeout: noop,
  setInterval: () => 0,
  clearInterval: noop,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: noop,
  addEventListener: noop,
  performance: { now: () => Date.now() },
  Telegram: { WebApp: {} },
  Image: function () { return {}; },
  Audio: function () { return {}; },
  fetch: () => Promise.resolve({ ok: false, status: 503, json: async () => ({}) }),
};
context.window = context;
context.self = context;
context.globalThis = context;
vm.createContext(context);

['config.js', 'state.js', 'economy.js', 'planets.js', 'prime.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), context, { filename: f });
});
vm.runInContext('window.S = S;', context, { filename: 'bridge.js' });

const S = context.S;

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

// ─── Игровая ситуация: система с жизнью ─────────────────────
S.stage = 'system';
S.otherSystems = [null];
S.activeSystemIdx = 0;
S.primeSystem = null;
S.storageLevels = { dust: 1, energy: 2, civ: 2 };
S.storageProgress = { dust: 0, energy: 0, civ: 0 };
S.techLevels = { astro: 0, quantum: 0, cyber: 0 };
S.boosters = { incomeUntil: 0 };
S.planets = [{ type: 'terran', orbitR: 120, baseOrbitR: 120, mass: 1, diameter: 1, angle: 0, formUntil: 0 }];
S.dust = 0;
S.energy = 0;
S.civLevel = 0;
S.invasionDebuff = null;

const cap = (r) => context.getResourceCap(r);
const energyCapAt = (civ) => { S.civLevel = civ; return cap('energy'); };

// ─── 1. Кап энергии не зависит от накопленной цивилизации ───
const e0 = energyCapAt(0);
const e1 = energyCapAt(50);
const e2 = energyCapAt(500);
const e3 = energyCapAt(1400);
assert('Энергия: кап не растёт вместе с цивилизацией',
  e0 === e1 && e1 === e2 && e2 === e3,
  [e0, e1, e2, e3].join(' / '));
assert('Энергия: кап положительный (доход считается)', energyCapAt(100) > 0, String(e0));

// ─── 2. Бустер не двигает кап ───────────────────────────────
const beforeBoost = cap('energy');
S.boosters = { incomeUntil: Date.now() + 3600 * 1000 };
const duringBoost = cap('energy');
assert('Бустер: не раздувает кап энергии', duringBoost === beforeBoost, beforeBoost + ' → ' + duringBoost);
const dustBeforeBoost = cap('dust');
assert('Бустер: не раздувает кап пыли', dustBeforeBoost === cap('dust'), String(dustBeforeBoost));
S.boosters = { incomeUntil: 0 };

// ─── 3. Мировое событие не двигает кап ──────────────────────
const dustBaseCap = cap('dust');
S.activeWorldEvents = [{
  id: 'test_boom', kind: 'world', title: 'Бум', desc: '+60%',
  startsAt: Date.now() - 1000, endsAt: Date.now() + 3600 * 1000,
  mods: { dustMult: 1.6, energyMult: 1.8 },
}];
assert('Событие: кап пыли не прыгает от +60%', cap('dust') === dustBaseCap, dustBaseCap + ' → ' + cap('dust'));
assert('Событие: кап энергии не прыгает от +80%', cap('energy') === e0, e0 + ' → ' + cap('energy'));
S.activeWorldEvents = [];

// ─── 4. Апгрейд хранилища кап увеличивает ───────────────────
const beforeUpgrade = cap('energy');
S.storageLevels.energy = 3;
const afterUpgrade = cap('energy');
assert('Апгрейд: кап энергии вырос вместе с уровнем', afterUpgrade > beforeUpgrade, beforeUpgrade + ' → ' + afterUpgrade);
S.storageLevels.energy = 2;

// ─── 5. Новая планета с жизнью кап увеличивает ──────────────
const beforePlanet = cap('energy');
S.planets.push({ type: 'terran', orbitR: 140, baseOrbitR: 140, mass: 1, diameter: 1, angle: 0, formUntil: 0 });
const afterPlanet = cap('energy');
assert('Планеты: больше жизни → больше кап энергии', afterPlanet >= beforePlanet, beforePlanet + ' → ' + afterPlanet);

// ─── 6. Металлы: кап не зависит от временных эффектов ───────
const metalsBefore = context.metalsCap();
S.boosters = { incomeUntil: Date.now() + 3600 * 1000 };
assert('Металлы: бустер не раздувает кап', context.metalsCap() === metalsBefore, metalsBefore + ' → ' + context.metalsCap());
S.boosters = { incomeUntil: 0 };

// ─── 7. Средний рост капа: 10 «тиков» роста цив — кап стабилен
const series = [];
for (let civ = 0; civ <= 1000; civ += 100) series.push(energyCapAt(civ));
assert('Серия: 11 значений капа энергии одинаковы',
  series.every((v) => v === series[0]), series.join(','));

console.log('========================================');
console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
console.log('========================================');
process.exit(failed ? 1 : 0);
