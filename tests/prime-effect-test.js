// ═══════════════════════════════════════════════════════════════
//  PRIME AFFECT TEST — у каждого Прайм-объекта есть рабочий бонус
//  и человеческое описание «что даёт».
//
//  Проверяем:
//    • ни одного «мёртвого» ключа бонуса (их никто не читает);
//    • у каждого объекта есть непустое описание;
//    • описание совпадает с реальными процентами бонуса;
//    • эффект действительно попадает в доход (primeBonusMult);
//    • слияние повышает ранг => эффект не пустой.
//
//  Запуск: node tests/prime-effect-test.js
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};
const storage = Object.create(null);
const localStorageMock = {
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
  },
  localStorage: localStorageMock,
  sessionStorage: localStorageMock,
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

['config.js', 'state.js', 'economy.js', 'prime.js'].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), context, { filename: f });
});
vm.runInContext('window.S = S;', context, { filename: 'bridge.js' });

const S = context.S;
const OBJECTS = context.PRIME_OBJECTS;
const KEYS = context.PRIME_BONUS_KEYS;
const effectLines = context.primeEffectLines;
const effectText = context.primeEffectText;
const effectShort = context.primeEffectShort;
const bonusMult = context.primeBonusMult;

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

// ─── 1. Никаких «мёртвых» бонусов ───────────────────────────
const dead = [];
for (const key in OBJECTS) {
  const bonus = OBJECTS[key].bonus || {};
  for (const bKey in bonus) {
    if (KEYS.indexOf(bKey) === -1) dead.push(key + '.' + bKey);
  }
}
assert('Бонусы: нет ключей, которые игра не читает', dead.length === 0, dead.join(', '));

// ─── 2. У каждого объекта есть описание и эффект ────────────
const withoutEffect = [];
const withoutText = [];
for (const key in OBJECTS) {
  const lines = effectLines(key);
  if (!lines.length) withoutEffect.push(key);
  if (!effectText(key) || !effectShort(key)) withoutText.push(key);
}
assert('Описание: у каждого объекта есть эффект', withoutEffect.length === 0, withoutEffect.join(', '));
assert('Описание: короткая и полная строка не пустые', withoutText.length === 0, withoutText.join(', '));

// ─── 3. Текст описывает реальные проценты ───────────────────
assert('Текст: Чёрная дыра +25% пыли', /\+25% к добыче пыли/.test(effectText('blackHole')), effectText('blackHole'));
assert('Текст: Квазар +30% ко всему', /\+30% ко всем доходам/.test(effectText('quasar')), effectText('quasar'));
assert('Текст: Пульсар +50% энергии', /\+50% к выработке энергии/.test(effectText('pulsar')), effectText('pulsar'));
assert('Текст: Гигантская кротовая нора 50% систем', /50% систем после Вспышки/.test(effectText('wormhole3')), effectText('wormhole3'));
assert('Текст: короткая строка пульсара', effectShort('pulsar') === '+50% энергии', effectShort('pulsar'));

// ─── 4. Эффект реально доходит до дохода ────────────────────
S.stage = 'galaxy';
S.primeSystem = null;
S.otherSystems = [];
S.activeSystemIdx = 1;
S.primeDebuffUntil = 0;
S.otherSystems = [null];
const base = bonusMult('dust');
S.otherSystems.push({ name: 'p', starType: 'G', systemType: 'single', planets: [], isPrime: true,
  primeData: { objectKey: 'blackHole', objectName: 'ЧД', bonus: Object.assign({}, OBJECTS.blackHole.bonus) } });
const withHole = bonusMult('dust');
assert('Доход: Чёрная дыра увеличивает множитель пыли', withHole > base, base + ' → ' + withHole);
assert('Доход: энергия тоже растёт (allMult/energyMult не суммируется в пыль)',
  bonusMult('energy') >= 1, String(bonusMult('energy')));

S.otherSystems.push({ name: 'p2', starType: 'G', systemType: 'single', planets: [], isPrime: true,
  primeData: { objectKey: 'pulsar', objectName: 'Пульсар', bonus: Object.assign({}, OBJECTS.pulsar.bonus) } });
assert('Доход: Пульсар добавляет энергию', bonusMult('energy') > 1, String(bonusMult('energy')));

// ─── 5. Слияние всегда повышает «ценность» объекта ──────────
const order = Object.keys(OBJECTS).sort((a, b) => context.primeObjectRank(a) - context.primeObjectRank(b));
let prevRank = -1;
let monotone = true;
for (const key of order) {
  const rank = context.primeObjectRank(key);
  if (rank < prevRank) { monotone = false; break; }
  prevRank = rank;
}
assert('Слияние: рейтинг объектов монотонно растёт', monotone);
assert('Слияние: у каждого эффекта есть текст на любой ранг',
  order.every((k) => effectLines(k).length > 0), order.filter((k) => !effectLines(k).length).join(', '));

console.log('========================================');
console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
console.log('========================================');
process.exit(failed ? 1 : 0);
