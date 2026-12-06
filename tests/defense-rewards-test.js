// ═══════════════════════════════════════════════════════════════
//  DEFENSE REWARDS TEST — реворк «Активной обороны»:
//  за отбитие платят трофеи, серия отбитий даёт щит, крупная
//  потеря сама выдаёт щит-передышку, а HUD видит срок атаки.
//  Запуск: node tests/defense-rewards-test.js
// ═══════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};

function makeElement() {
  return {
    style: {}, dataset: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    innerHTML: '', textContent: '', value: '', children: [],
    appendChild: noop, removeChild: noop, remove: noop,
    setAttribute: noop, getAttribute: () => null,
    addEventListener: noop, removeEventListener: noop,
    querySelector: () => makeElement(), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }),
    focus: noop, blur: noop, play: noop, pause: noop,
  };
}

function createGame() {
  const storage = Object.create(null);
  const localStorageMock = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
    clear: () => { for (const k in storage) delete storage[k]; },
  };
  const documentMock = {
    getElementById: () => makeElement(),
    querySelector: () => makeElement(),
    querySelectorAll: () => [],
    getElementsByClassName: () => [],
    createElement: () => makeElement(),
    addEventListener: noop, removeEventListener: noop,
    body: makeElement(), documentElement: makeElement(),
    visibilityState: 'visible', hidden: false, cookie: '',
  };
  const context = { console, document: documentMock, localStorage: localStorageMock, sessionStorage: localStorageMock };
  context.window = context;
  context.self = context;
  context.globalThis = context;
  context.top = context;
  context.parent = context;
  Object.assign(context, {
    addEventListener: noop, removeEventListener: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop,
    setInterval: () => 0, clearInterval: noop,
    performance: { now: () => Date.now() },
    location: { href: 'http://localhost/', origin: 'http://localhost', reload: noop, assign: noop, replace: noop },
    alert: noop, confirm: () => false, prompt: () => '',
    Audio: function () { return { play: noop, pause: noop, currentTime: 0, volume: 1, loop: false, src: '' }; },
    Image: function () { const i = makeElement(); i.src = ''; i.width = 0; i.height = 0; i.complete = true; return i; },
    toast: noop, updateUI: noop, playSFX: noop, addEvent: noop, saveGame: noop,
    setTimeout, clearTimeout, Date, Math, JSON, Set, Array, Object, Number, String,
  });
  vm.createContext(context);

  ['config.js', 'state.js', 'economy.js', 'planets.js', 'prime.js', 'invasions.js'].forEach((f) => {
    const code = fs.readFileSync(path.join(__dirname, '../js', f), 'utf8');
    vm.runInContext(code, context, { filename: f });
  });
  return context;
}

let passed = 0;
let failed = 0;
function assert(name, condition, extra) {
  if (condition) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

function planet(seed) {
  return { type: 'lava', baseOrbitR: 100 + (seed || 0) * 20, orbitR: 100 + (seed || 0) * 20, mass: 1, diameter: 1, forming: false, seed: seed || 1, civLevel: 0 };
}

function prepare(g) {
  const S = g.S;
  S.stage = 'system';
  S.systems = 1;
  S.activeSystemIdx = 0;
  S.otherSystems = [];
  S.planets = [planet(1), planet(2)];
  S.dust = 0; S.energy = 0; S.civLevel = 0; S.metalAmount = 0;
  S.dustTotal = 0;
  S.metalAmount = 0;
  S.stats = { comets: 0, expeditions: 0, invasionsDefeated: 0, clicks: 0, planets: 0, dailyClaims: 0 };
  S.invasions = [];
  S.lastInvasionCheck = Date.now();
  S.shieldUntil = 0;
  S.defenseShieldUntil = 0;
  S.defenseStreak = 0;
  S.defenseStreakBest = 0;
  S.defenseStreakLastAt = 0;
  S.nightConfig = { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 };
  S.nightDefenseLevel = 0;
  S.nightDefenseExpiresAt = 0;
  S.activeTrophyEffects = [];
  return S;
}

function makeInvasion(extra) {
  return Object.assign({
    id: 'inv-' + Math.random().toString(36).slice(2),
    tierKey: 'raid',
    difficulty: 2,
    targetType: 'system',
    systemIdx: 0,
    ships: [{ destroyed: true, hp: 0 }],
    spawnedAt: Date.now(),
    robberyEndsAt: Date.now() + 45 * 60 * 1000,
    destructionEndsAt: Date.now() + 60 * 60 * 1000,
    hp: 200, maxHp: 200,
    stolen: 0, drainedEnergy: 0, drainedCiv: 0, stolenMetals: 0,
    defenseBroken: false, notified: false,
  }, extra || {});
}

// 1. За отбитие платят трофеи и растёт серия.
(function () {
  const g = createGame();
  const S = prepare(g);
  const inv = makeInvasion();
  g.reportInvasionEnd(inv, 'defeated');
  assert('Отбитие: начислены трофеи в металле', S.stats.repelLootMetals > 0, 'metals=' + S.stats.repelLootMetals);
  assert('Отбитие: начислены трофеи в пыли', S.stats.repelLootDust >= 0);
  assert('Отбитие: серия отбитий = 1', S.defenseStreak === 1, 'streak=' + S.defenseStreak);
  assert('Отбитие: лучшая серия записана', S.defenseStreakBest === 1);
})();

// 2. Серия 3/6/9 выдаёт бесплатный щит.
(function () {
  const g = createGame();
  const S = prepare(g);
  S.defenseStreak = 2;
  S.defenseStreakLastAt = Date.now();
  g.reportInvasionEnd(makeInvasion(), 'defeated');
  assert('Серия 3: щит обороны выдан', S.defenseStreak === 3 && S.defenseShieldUntil > Date.now(), 'until=' + S.defenseShieldUntil);
  assert('Серия 3: премиум-поле не трогается', S.shieldUntil === 0, 'premium=' + S.shieldUntil);
  const hours = Math.round((S.defenseShieldUntil - Date.now()) / 3600000);
  assert('Серия 3: щит примерно на 6 ч', hours >= 5 && hours <= 6, 'hours=' + hours);
})();

// 3. Один провал в пределах grace уменьшает серию, а не сжигает её.
(function () {
  const g = createGame();
  const S = prepare(g);
  S.defenseStreak = 5;
  S.defenseStreakLastAt = Date.now() - 3600 * 1000;
  g.reportInvasionEnd(makeInvasion({ stolen: 1 }), 'breached');
  assert('Провал: серия уменьшилась на 1 (5 → 4)', S.defenseStreak === 4, 'streak=' + S.defenseStreak);
})();

// 4. Крупная потеря (≥30% склада) сама выдаёт щит-передышку.
(function () {
  const g = createGame();
  const S = prepare(g);
  S.dust = 100;           // осталось после налёта
  S.metalAmount = 100;
  const inv = makeInvasion({ stolen: 900, stolenMetals: 900 }); // было 1000, украли 900 = 90%
  g.reportInvasionEnd(inv, 'breached');
  const hours = Math.round((S.defenseShieldUntil - Date.now()) / 3600000);
  assert('Крупная потеря: выдан щит обороны', S.defenseShieldUntil > Date.now(), 'until=' + S.defenseShieldUntil);
  assert('Крупная потеря: премиум-поле не трогается', S.shieldUntil === 0);
  assert('Крупная потеря: щит на ~6 ч', hours >= 5 && hours <= 6, 'hours=' + hours);
})();

// 5. Малая потеря щит не выдаёт.
(function () {
  const g = createGame();
  const S = prepare(g);
  S.dust = 950;
  const inv = makeInvasion({ stolen: 50 }); // 5% склада
  g.reportInvasionEnd(inv, 'breached');
  assert('Малая потеря: щит не выдаётся', S.defenseShieldUntil === 0, 'until=' + S.defenseShieldUntil);
})();

// 6. HUD видит срок следующей атаки.
(function () {
  const g = createGame();
  const S = prepare(g);
  S.lastInvasionCheck = Date.now() - 10 * 60 * 1000;
  const eta = g.nextInvasionEtaMs(Date.now());
  const min = g.INVASION_CFG.intervalMin;
  assert('ETA: следующая атака не раньше минимума', eta > 0 && eta <= min, 'eta=' + eta + ' min=' + min);
  S.invasions = [makeInvasion()];
  assert('ETA: во время боя срок не показывается', g.nextInvasionEtaMs(Date.now()) === 0);
})();
// 7. Щит серии пишется в отдельное поле и не трогает премиум-щит.
(function () {
  const g = createGame();
  const S = prepare(g);
  const premiumUntil = Date.now() + 24 * 3600 * 1000;
  S.shieldUntil = premiumUntil;
  S.defenseStreak = 2;
  S.defenseStreakLastAt = Date.now();
  g.reportInvasionEnd(makeInvasion(), 'defeated');
  assert('Премиум-щит: серия его не укорачивает', S.shieldUntil === premiumUntil, 'until=' + S.shieldUntil);
  assert('Премиум-щит: щит серии выдан в своё поле', S.defenseShieldUntil > Date.now(), 'defUntil=' + S.defenseShieldUntil);
  assert('Премиум-щит: серия всё равно засчитана', S.defenseStreak === 3);
})();

// 8. Щит-передышка не трогает премиум-щит и не создаётся при активном щите.
(function () {
  const g = createGame();
  const S = prepare(g);
  const premiumUntil = Date.now() + 12 * 3600 * 1000;
  S.shieldUntil = premiumUntil;
  S.dust = 100;
  const inv = makeInvasion({ stolen: 900, stolenMetals: 900 }); // потеря 90%
  g.reportInvasionEnd(inv, 'breached');
  assert('Премиум-щит: передышка не перезаписывает оплаченный срок', S.shieldUntil === premiumUntil, 'until=' + S.shieldUntil);
  assert('Премиум-щит: щит обороны не дублируется поверх', S.defenseShieldUntil === 0);
  assert('Премиум-щит: всё ещё даёт 100% отбития', Math.abs(g.invasionRepelChance(Date.now()) - 1) < 1e-9);
})();

// 8б. РАЗДЕЛЕНИЕ: щит обороны НЕ защищает от мировых событий.
(function () {
  const g = createGame();
  const S = prepare(g);
  S.defenseShieldUntil = Date.now() + 6 * 3600 * 1000;
  assert('Щит обороны: isShieldActive = false (события не защищены)', g.isShieldActive() === false);
  assert('Щит обороны: isDefenseShieldActive = true', g.isDefenseShieldActive() === true);
  assert('Щит обороны: вторжения отбиваются на 100%', Math.abs(g.invasionRepelChance(Date.now()) - 1) < 1e-9);
  S.defenseShieldUntil = 0;
  S.shieldUntil = Date.now() + 6 * 3600 * 1000;
  assert('Премиум-щит: isShieldActive = true (события защищены)', g.isShieldActive() === true);
  assert('Премиум-щит: и вторжения на 100%', Math.abs(g.invasionRepelChance(Date.now()) - 1) < 1e-9);
})();

// 9. Верфь: остался только дредноут, старые корабли конвертируются по цене.
(function () {
  const g = createGame();
  // config.js объявляет FLEET_CFG лексически — достаём его через тот же vm-контекст.
  const fleet = vm.runInContext('FLEET_CFG', g);
  assert('Верфь: единственный корабль — дредноут', Object.keys(fleet.ships).length === 1 && !!fleet.ships.dreadnought);
  assert('Верфь: есть правила конвертации старых кораблей',
    fleet.legacyValue.interceptor === 500 && fleet.legacyValue.cruiser === 2000 && fleet.legacyValue.unit === 8000);
})();

console.log('----------------------------------------');
console.log((failed === 0 ? '✅' : '❌') + ' ПРОЙДЕНО: ' + passed + ' · ПРОВАЛЕНО: ' + failed);
process.exit(failed === 0 ? 0 : 1);
