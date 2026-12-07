// ═══════════════════════════════════════════════════════════════
//  INVASION-BALANCE TEST — целевые проверки ребаланса вторжений.
//
//  Что закрепляем:
//    1. Дредноут игрока реально убивает корабли вторжения (а не «грызёт»
//       один корабль минутами).
//    2. Вражеский огонь не сносит дредноут за считанные секунды:
//       небольшой флот переживает бой и побеждает.
//    3. Одиночный дредноут не должен в одиночку разбирать тяжёлое
//       вторжение — угроза сохраняется.
//    4. Награда за убитый корабль масштабируется от дохода игрока,
//       а не упирается в фиксированные 50K пыли.
//    5. Убитые корабли не «воскресают» при повторной обработке
//       автообороны (hp = 0 остаётся hp = 0).
//
//  Запуск: node tests/invasion-balance-test.js
// ═══════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};

function createGame() {
  const context = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Set,
    isFinite,
    setTimeout,
    clearTimeout,
    __dustPerSec: 0,
    __metalsPerSec: 0,
    __energyPerSec: 0,
    __civPerSec: 0,
  };
  context.window = context;
  context.self = context;
  context.globalThis = context;
  context.toast = noop;
  context.addEvent = noop;
  context.notifyFleetEvent = noop;
  context.dustPerSec = () => context.__dustPerSec;
  context.metalsPerSec = () => context.__metalsPerSec;
  context.energyPerSec = () => context.__energyPerSec;
  context.civPerSec = () => context.__civPerSec;
  vm.createContext(context);

  const files = ['config.js', 'invasions.js'];
  files.forEach((f) => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
    vm.runInContext(code, context, { filename: f });
  });
  return context;
}

function prepare(game, fleet) {
  const S = game.S = {
    stage: 'system',
    systems: 1,
    activeSystemIdx: 0,
    primeSystem: false,
    planets: [],
    otherSystems: [],
    fleet: { dreadnought: fleet },
    invasions: [],
    fleetActive: true,
    lastInvasionCheck: Date.now(),
    stats: {},
    dust: 1e9,
    energy: 1e9,
    civLevel: 1000,
    metalAmount: 1e9,
    zoom: 1,
    totalSystemsCreated: 1,
  };
  game.totalPlanetCount = () => 0;
  game.fleetMetalValue = () => Math.max(0, fleet) * game.FLEET_CFG.ships.dreadnought.costMetals;
  return S;
}

function makeInvasion(game, opts) {
  const now = Date.now();
  const ships = game.makeShips(opts.count, {
    tierKey: opts.tierKey || 'siege',
    power: opts.power || 1.8,
    difficulty: opts.difficulty || 3,
  });
  let hp = 0;
  ships.forEach((s) => { hp += s.hp; });
  return {
    id: 'balance-' + Math.random().toString(36).slice(2),
    tierKey: opts.tierKey || 'siege',
    difficulty: opts.difficulty || 3,
    targetType: 'system',
    systemIdx: 0,
    ships: ships,
    shipsTotal: ships.length,
    fleetShots: [],
    spawnedAt: now,
    robberyEndsAt: now + 45 * 60 * 1000,
    destructionEndsAt: now + 60 * 60 * 1000,
    hp: 200,
    maxHp: 200,
    totalShipHp: hp,
    stolen: 0, drainedEnergy: 0, drainedCiv: 0, stolenMetals: 0,
    defenseBroken: false,
    notified: false,
  };
}

function simulate(game, S, inv, seconds, step) {
  S.invasions = [inv];
  const dt = step || 1;
  let elapsed = 0;
  while (elapsed < seconds && S.invasions.length > 0) {
    game.tickInvasions(dt);
    elapsed += dt;
  }
  return {
    elapsed,
    defeated: S.invasions.length === 0,
    fleetLeft: Math.max(0, Number(S.fleet.dreadnought) || 0),
  };
}

function aliveEnemies(inv) {
  let n = 0;
  inv.ships.forEach((s) => { if (!s.destroyed) n++; });
  return n;
}

let passed = 0;
let failed = 0;
function assert(name, condition, extra) {
  if (condition) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' — ' + extra : '')); failed++; }
}

// 1. Один корабль вторжения убивается за разумное время.
(function () {
  const g = createGame();
  const S = prepare(g, 2);
  const inv = makeInvasion(g, { count: 1, power: 1.5, difficulty: 2 });
  const one = inv.ships[0];
  const ttk = one.hp / g.fleetDps();
  assert('TTK: один вражеский корабль убивается флотом из 2 дредноутов за < 45 с',
    ttk > 0 && ttk < 45, 'ttk=' + Math.round(ttk) + 'с, hp=' + Math.round(one.hp));
})();

// 2. Флот из 6 дредноутов уверенно отбивает тяжёлое вторжение.
(function () {
  const g = createGame();
  const S = prepare(g, 6);
  const inv = makeInvasion(g, { count: 7, power: 1.8, difficulty: 3 });
  const before = S.fleet.dreadnought;
  const res = simulate(g, S, inv, 180, 1);
  assert('Бой: 6 дредноутов отбивают тяжёлое вторжение', res.defeated, 'врагов осталось=' + aliveEnemies(inv));
  assert('Бой: потери флота приемлемы (≤ 2 из 6)', before - res.fleetLeft <= 2, 'потеряно=' + (before - res.fleetLeft));
  assert('Бой: вражеский флот полностью уничтожен', aliveEnemies(inv) === 0);
})();

// 3. Одного дредноута недостаточно для тяжёлого вторжения — угроза остаётся.
(function () {
  const g = createGame();
  const S = prepare(g, 1);
  const inv = makeInvasion(g, { count: 7, power: 1.8, difficulty: 3 });
  const res = simulate(g, S, inv, 60, 1);
  assert('Угроза: 1 дредноут не отбивает тяжёлое вторжение в одиночку',
    !res.defeated || res.fleetLeft === 0, 'defeated=' + res.defeated + ', fleetLeft=' + res.fleetLeft);
})();

// 4. Награда масштабируется от дохода игрока.
(function () {
  const g = createGame();
  const S = prepare(g, 4);
  g.__dustPerSec = 100000;      // крупная империя: 360M пыли в час
  g.__metalsPerSec = 20000;
  const inv = makeInvasion(g, { count: 9, power: 1.8, difficulty: 3 });

  // Награда за конкретный дредноут: ожидаем долю часового дохода.
  const baseBounty = g.INVASION_CFG.shipTypes.dread.bounty;
  const amounts = g.invasionBountyAmounts('dread', baseBounty, 1.8, 1.5, 1.2);
  const expectedDust = g.__dustPerSec * 3600 * Number(g.INVASION_CFG.bountyIncome.hoursByType.dread);
  assert('Награда: пыль за дредноут масштабируется от дохода', amounts.dust >= expectedDust * 0.95,
    'bounty=' + Math.round(amounts.dust) + ', expected≈' + Math.round(expectedDust));
  assert('Награда: металлы и энергия за дредноут тоже масштабируются', amounts.metals > 0 && amounts.energy > 0,
    JSON.stringify(amounts));

  // Суммарная награда за тяжёлую эскадру — это уже не 50K пыли.
  let totalDust = 0;
  inv.ships.forEach((s) => { totalDust += Number(s.bounty.dust) || 0; });
  assert('Награда: суммарная пыль за эскадру > 0.2 часа дохода', totalDust > g.__dustPerSec * 3600 * 0.2,
    'total=' + Math.round(totalDust) + ' (за час ' + Math.round(g.__dustPerSec * 3600) + ')');
})();

// 5. Убитый корабль не воскресает при повторной автообороне.
(function () {
  const g = createGame();
  const S = prepare(g, 3);
  const inv = makeInvasion(g, { count: 2, power: 1.2, difficulty: 1 });
  const ship = inv.ships[0];
  ship.hp = 0;
  ship.destroyed = true;
  const hpBefore = ship.hp;
  g.applyFleetAutoDefense(inv, 1);
  assert('Фикс: убитый корабль остаётся уничтоженным', ship.destroyed === true && ship.hp === hpBefore,
    'hp=' + ship.hp + ', destroyed=' + ship.destroyed);
})();

// 6. Легаси-корабль без HP получает maxHp, а не 100 HP-заглушку.
(function () {
  const g = createGame();
  const S = prepare(g, 3);
  const inv = makeInvasion(g, { count: 1, power: 1.2, difficulty: 1 });
  const ship = inv.ships[0];
  delete ship.hp;
  g.applyFleetAutoDefense(inv, 0.01);
  assert('Легаси: HP восстановлен из maxHp', ship.hp > 0 && ship.hp <= ship.maxHp, 'hp=' + ship.hp + ', maxHp=' + ship.maxHp);
})();

// 7. Ручной клик по цельному дредноуту не требует десятков нажатий.
(function () {
  const g = createGame();
  const S = prepare(g, 3);   // с флотом клик бьёт сильнее (вклад DPS флота)
  const inv = makeInvasion(g, { count: 1, power: 1.5, difficulty: 2 });
  const ship = inv.ships[0];
  const clicks = Math.ceil(ship.hp / g.invasionClickDamage());
  assert('Клик: вражеский корабль убивается адекватным числом кликов (< 20)', clicks > 0 && clicks < 20,
    'clicks=' + clicks);
})();
// 8. Флот тоже приносит награду за сбитые корабли (доля баунти).
(function () {
  const g = createGame();
  const S = prepare(g, 3);
  g.__dustPerSec = 100000;
  const inv = makeInvasion(g, { count: 2, power: 1.2, difficulty: 1 });
  inv.ships[0].hp = 1;   // гарантированно добьём одним тиком
  const dustBefore = S.dust;
  g.applyFleetAutoDefense(inv, 1);
  assert('Флот: награда за сбитый корабль начислена', S.dust > dustBefore,
    'было=' + Math.round(dustBefore) + ', стало=' + Math.round(S.dust));
  assert('Флот: ручной счётчик убийств не растёт', !inv.shipsKilledByPlayer);
})();
// 9. Тяжёлые волны выбрасывают трофейные контракты с шансом insane-режима.
(function () {
  const g = createGame();
  const S = prepare(g, 3);
  assert('Трофей: тяжёлая волна — шанс 50% (insane)', Math.abs(g.invasionTrophyChance({ difficulty: 3 }) - 0.5) < 1e-9);
  assert('Трофей: средняя волна — без трофея', g.invasionTrophyChance({ difficulty: 2 }) === 0);
  assert('Трофей: лёгкая волна — без трофея', g.invasionTrophyChance({ difficulty: 1 }) === 0);

  // Гарантируем выпадение и подменяем генератор/выдачу трофеев.
  let granted = null;
  g.generateTrophy = () => ({ id: 't1', type: 'shield', rarity: 'rare', value: 4, createdAt: Date.now() });
  g.grantTrophy = (c) => { granted = c; };
  const origRandom = Math.random;
  Math.random = () => 0;
  const inv = { id: 'trophy-test', difficulty: 3 };
  let contract = null;
  try { contract = g.maybeDropInvasionTrophy(inv); }
  finally { Math.random = origRandom; }
  assert('Трофей: контракт выпал', !!contract && contract.type === 'shield', JSON.stringify(contract));
  assert('Трофей: контракт выдан игроку', granted && granted.id === 't1');
  assert('Трофей: подпись сохранена для отчёта', typeof inv.trophyLabel === 'string' && inv.trophyLabel.includes('Щит'), inv.trophyLabel);
  assert('Трофей: повторно не выпадает', g.maybeDropInvasionTrophy(inv) === null);
})();

console.log('========================================');
console.log(`ИТОГО: Пройдено ${passed}, Провалено ${failed}`);
process.exit(failed > 0 ? 1 : 0);
