// ═══════════════════════════════════════════════════════════════
//  PRIME MERGE TEST — слияние дублирующихся Прайм-систем
//  Проверяем:
//    • слияние по всей лестнице редкости (не только ЧД/кротовые норы);
//    • явные ветки (кротовые норы) не ломаются;
//    • цепочки (3 ЧД → Массивная + ЧД) и потолок (primeBH);
//    • mergeDuplicatePrimesInSave чистит сейв и переносит индексы.
//
//  Запуск: node tests/prime-merge-test.js
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};
const context = {
  console,
  document: {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    body: { appendChild: noop },
  },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  navigator: { userAgent: 'node' },
  location: { href: 'https://example.test/' },
  setTimeout: () => 0,
  clearTimeout: noop,
  setInterval: () => 0,
  clearInterval: noop,
  requestAnimationFrame: () => 0,
  addEventListener: noop,
  performance: { now: () => Date.now() },
  Telegram: { WebApp: {} },
};
context.window = context;
context.self = context;
context.globalThis = context;
vm.createContext(context);

['config.js', 'state.js', 'prime.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), context, { filename: f });
});
vm.runInContext('window.S = S;', context, { filename: 'bridge.js' });

const S = context.S;
const upgrade = context.primeMergeUpgrade;
const mergeList = context.mergeDuplicatePrimeSystems;
const mergeSave = context.mergeDuplicatePrimesInSave;

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

function sysWith(key, idx) {
  return {
    name: 'Sys' + idx,
    starType: 'G',
    systemType: 'single',
    planets: [],
    isPrime: true,
    primeData: { objectKey: key, objectName: key, bonus: {}, absorbRadius: 100 },
  };
}

// ─── 1. Лестница редкости ────────────────────────────────────
assert('Лестница: пульсар → магнетар', upgrade('pulsar') === 'magnetar', String(upgrade('pulsar')));
assert('Лестница: гравилинза → тёмная материя', upgrade('gravLens') === 'darkMatter', String(upgrade('gravLens')));
assert('Лестница: кварковый войд → гравилинза', upgrade('quarkVoid') === 'gravLens', String(upgrade('quarkVoid')));
assert('Лестница: квазар → чёрная дыра', upgrade('quasar') === 'blackHole', String(upgrade('quasar')));
assert('Ветка: кротовая нора 2 → гигантская (не пульсар)', upgrade('wormhole2') === 'wormhole3', String(upgrade('wormhole2')));
assert('Ветка: ЧД → массивная ЧД', upgrade('blackHole') === 'massiveBH', String(upgrade('blackHole')));
assert('Потолок: из primordial ЧД повышать некуда', upgrade('primeBH') === null, String(upgrade('primeBH')));

// ─── 2. Слияние списка ───────────────────────────────────────
const pulsars = mergeList([sysWith('pulsar', 1), sysWith('pulsar', 2), sysWith('pulsar', 3)]);
assert('Слияние: три пульсара → магнетар + пульсар',
  pulsars.length === 2 &&
  pulsars[0].primeData.objectKey === 'magnetar' &&
  pulsars[1].primeData.objectKey === 'pulsar',
  pulsars.map((s) => s.primeData.objectKey).join(','));

const lenses = mergeList([sysWith('gravLens', 1), sysWith('gravLens', 2)]);
assert('Слияние: две гравилинзы → тёмная материя',
  lenses.length === 1 && lenses[0].primeData.objectKey === 'darkMatter',
  lenses.map((s) => s.primeData.objectKey).join(','));

const voids = mergeList([sysWith('quarkVoid', 1), sysWith('quarkVoid', 2)]);
assert('Слияние: два кварковых войда → гравилинза',
  voids.length === 1 && voids[0].primeData.objectKey === 'gravLens',
  voids.map((s) => s.primeData.objectKey).join(','));

const holes = mergeList([sysWith('blackHole', 1), sysWith('blackHole', 2), sysWith('blackHole', 3)]);
assert('Слияние: три ЧД цепочкой (2→Массивная, остаётся ЧД)',
  holes.length === 2, holes.map((s) => s.primeData.objectKey).join(','));

const top = mergeList([sysWith('primeBH', 1), sysWith('primeBH', 2)]);
assert('Слияние: два топ-объекта схлопываются в один',
  top.length === 1 && top[0].primeData.objectKey === 'primeBH',
  String(top.length));
assert('Слияние: у топ-объекта вырос радиус (след слияния)',
  (top[0].primeData.absorbRadius || 0) >= 100 && (top[0].primeData.mergedCount || 0) === 2,
  JSON.stringify(top[0].primeData));

// ─── 3. Сейв: чистка дублей и перенос индексов ───────────────
S.otherSystems = [
  null,
  sysWith('pulsar', 1),
  sysWith('pulsar', 2),
  sysWith('quarkVoid', 3),
  sysWith('quarkVoid', 4),
  { name: 'обычная', starType: 'G', systemType: 'single', planets: [] },
];
S.activeSystemIdx = 5;
S.invasions = [{ systemIdx: 4 }];
const removed = mergeSave(S);
assert('Сейв: дубли удалены', removed === 2, String(removed));
assert('Сейв: осталось 4 системы', S.otherSystems.length === 4, String(S.otherSystems.length));
assert('Сейв: активная система не потерялась',
  S.activeSystemIdx === 3 && S.otherSystems[S.activeSystemIdx].name === 'обычная',
  S.activeSystemIdx + ' / ' + (S.otherSystems[S.activeSystemIdx] || {}).name);
assert('Сейв: цель вторжения переиндексирована',
  Array.isArray(S.invasions) && S.invasions[0].systemIdx === 2,
  JSON.stringify(S.invasions));

// ─── 4. Активного Прайма не трогаем ─────────────────────────
S.otherSystems = [sysWith('pulsar', 1), sysWith('pulsar', 2)];
S.activeSystemIdx = 0;
S.invasions = [];
assert('Сейв: активная система исключена из слияния (0 удалённых)',
  mergeSave(S) === 0 && S.otherSystems.length === 2,
  String(S.otherSystems.length));

console.log('========================================');
console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
console.log('========================================');
process.exit(failed ? 1 : 0);
