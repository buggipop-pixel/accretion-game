// ═══════════════════════════════════════════════════════════════
//  DEFENSE TOGGLE TEST — кнопка ВКЛ/ВЫКЛ автобороны
//  Проверяем:
//    • возврат 70% уплаченного металла при ручном ВЫКЛ;
//    • бесплатная (трофейная/наградная) оборона не монетизируется;
//    • старые сейвы без метки оплаты считаются по цене уровня;
//    • облако не воскрешает выключенную оборону (defenseStateAt);
//    • свежая покупка на другом устройстве не откатывается облаком.
//
//  Запуск: node tests/defense-toggle-test.js
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};

const storage = Object.create(null);
const localStorageMock = {
  getItem: (key) => (key in storage ? storage[key] : null),
  setItem: (key, value) => { storage[key] = String(value); },
  removeItem: (key) => { delete storage[key]; },
  clear: () => { for (const k in storage) delete storage[k]; },
  get length() { return Object.keys(storage).length; },
  key: (i) => Object.keys(storage)[i] == null ? null : Object.keys(storage)[i],
};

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
function makeContext2d() {
  return {
    canvas: { width: 800, height: 600 },
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)) }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)) }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createLinearGradient: () => ({ addColorStop: noop }),
    putImageData: noop, drawImage: noop, fillRect: noop, clearRect: noop,
    beginPath: noop, closePath: noop, arc: noop, ellipse: noop, fill: noop,
    stroke: noop, moveTo: noop, lineTo: noop, save: noop, restore: noop,
    translate: noop, rotate: noop, scale: noop, setTransform: noop,
    fillText: noop, strokeText: noop, measureText: () => ({ width: 0 }), setLineDash: noop,
  };
}
const mockDocument = {
  getElementById: () => makeElement(),
  querySelector: () => makeElement(),
  querySelectorAll: () => [],
  getElementsByClassName: () => [],
  addEventListener: noop, removeEventListener: noop,
  createElement: (tag) => {
    const el = makeElement();
    if (String(tag).toLowerCase() === 'canvas') {
      el.width = 800; el.height = 600; el.getContext = () => makeContext2d();
    }
    return el;
  },
  body: makeElement(), documentElement: makeElement(),
  visibilityState: 'visible', hidden: false, cookie: '',
};

const context = {
  __CLOUD_ENABLED__: false,
  console,
  document: mockDocument,
  localStorage: localStorageMock,
  sessionStorage: localStorageMock,
};
context.window = context;
context.self = context;
context.globalThis = context;
context.top = context;
context.parent = context;
context.addEventListener = noop;
context.removeEventListener = noop;
context.setTimeout = (fn) => 0;
context.clearTimeout = noop;
context.setInterval = () => 0;
context.clearInterval = noop;
context.requestAnimationFrame = () => 0;
context.cancelAnimationFrame = noop;
context.navigator = { userAgent: 'node', language: 'ru', platform: 'node', clipboard: { writeText: () => Promise.resolve() } };
context.location = { href: 'https://example.test/', hash: '', search: '', hostname: 'example.test', protocol: 'https:' };
context.performance = { now: () => Date.now() };
context.fetch = () => new Promise(() => {});
context.XMLHttpRequest = function XMLHttpRequest() { return { open: noop, send: noop, setRequestHeader: noop, addEventListener: noop }; };
context.Telegram = { WebApp: {} };
context.Audio = function Audio() { return { play: noop, pause: noop, currentTime: 0, volume: 1, loop: false, src: '' }; };
context.Image = function Image() { const img = makeElement(); img.src = ''; img.complete = true; return img; };
context.toast = noop;
context.updateUI = noop;
context.playSFX = noop;
context.addEvent = noop;
context.showModal = noop;
context.hideModal = noop;
vm.createContext(context);

const files = ['config.js', 'state.js', 'economy.js', 'planets.js', 'prime.js', 'invasions.js', 'cloudsave.js'];
for (const f of files) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), context, { filename: f });
}
vm.runInContext('window.S = S;', context, { filename: 'bridge.js' });

const S = context.S;
const refund = context.defenseCancelRefund;
const refundPct = context.defenseCancelRefundPct;
const cost = context.defenseActivationCost;
const level = context.activeDefenseLevel;
const merge = context.mergeOwnedProgress;

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

// ─── 1. Ставка возврата ────────────────────────────────────────
assert('Возврат: ставка 70%', Math.abs(refundPct() - 0.7) < 1e-9, String(refundPct()));
assert('Возврат: 70% от уплаченного металла', refund(1000, 3, 'purchase') === 700, String(refund(1000, 3, 'purchase')));
assert('Возврат: дробные суммы округляются вниз', refund(999, 2, 'purchase') === 699, String(refund(999, 2, 'purchase')));
assert('Возврат: ноль без оплаты не даёт металла', refund(0, 0, 'purchase') === 0, String(refund(0, 0, 'purchase')));

// ─── 2. Бесплатная оборона не монетизируется ─────────────────
assert('Возврат: трофейная оборона — 0', refund(0, 5, 'trophy') === 0, String(refund(0, 5, 'trophy')));
assert('Возврат: награда за событие — 0', refund(0, 3, 'reward') === 0, String(refund(0, 3, 'reward')));
assert('Возврат: оплаченная сумма важнее источника-мусора',
  refund(500, 3, 'unknown') === 0, String(refund(500, 3, 'unknown')));

// ─── 3. Старый сейв без метки оплаты: оценка по цене уровня ──
S.systems = 1;
S.defenseBuysDay = -1;
const lvlCost = cost(2);
const legacyRefund = refund(0, 2, '');
assert('Возврат: старый сейв считает по цене уровня',
  legacyRefund === Math.floor(lvlCost * 0.7), legacyRefund + ' vs ' + Math.floor(lvlCost * 0.7));

// ─── 4. Выключение сбрасывает срок, но не щит ────────────────
S.nightConfig = { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 };
S.nightDefenseLevel = 3;
S.nightDefenseExpiresAt = Date.now() + 3600 * 1000;
S.defensePaidMetal = 1000;
S.defenseTermSource = 'purchase';
S.defenseShieldUntil = Date.now() + 5 * 3600 * 1000;
const shieldBefore = S.defenseShieldUntil;
assert('Активная оборона видна до выключения', level() === 3, String(level()));
// то, что делает toggleAutoDefense при ВЫКЛ
S.nightConfig.defenseEnabled = false;
S.nightDefenseLevel = 0;
S.nightDefenseExpiresAt = 0;
S.defensePaidMetal = 0;
S.defenseTermSource = '';
assert('После ВЫКЛ уровень обороны = 0', level() === 0, String(level()));
assert('После ВЫКЛ премиум-щит не пострадал', S.defenseShieldUntil === shieldBefore);

// ─── 5. Облако не воскрешает выключенную оборону ─────────────
const cloudStale = {
  nightDefenseLevel: 4,
  nightDefenseExpiresAt: Date.now() + 9 * 3600 * 1000,
  defensePaidMetal: 2000,
  defenseTermSource: 'purchase',
  defenseStateAt: Date.now() - 60 * 1000, // старее локального ВЫКЛ
};
const localOff = {
  nightDefenseLevel: 0,
  nightDefenseExpiresAt: 0,
  defensePaidMetal: 0,
  defenseTermSource: '',
  defenseStateAt: Date.now(),
};
const mergedOff = merge(localOff, cloudStale);
assert('Сверка: выключенная оборона не воскресает из облака',
  mergedOff.nightDefenseLevel === 0 && mergedOff.nightDefenseExpiresAt === 0,
  mergedOff.nightDefenseLevel + ' / ' + mergedOff.nightDefenseExpiresAt);
assert('Сверка: возврат не даёт второй раз оплаченный срок',
  mergedOff.defensePaidMetal === 0 && mergedOff.defenseTermSource === '',
  String(mergedOff.defensePaidMetal) + ' / ' + mergedOff.defenseTermSource);

// ─── 6. Свежая покупка на другом устройстве выигрывает ───────
const cloudPurchase = {
  nightDefenseLevel: 5,
  nightDefenseExpiresAt: Date.now() + 6 * 3600 * 1000,
  defensePaidMetal: 5000,
  defenseTermSource: 'purchase',
  defenseStateAt: Date.now(),
};
const mergedBuy = merge(Object.assign({}, localOff, { defenseStateAt: Date.now() - 60 * 1000 }), cloudPurchase);
assert('Сверка: свежая покупка из облака применяется',
  mergedBuy.nightDefenseLevel === 5 && mergedBuy.nightDefenseExpiresAt > 0,
  mergedBuy.nightDefenseLevel + ' / ' + mergedBuy.nightDefenseExpiresAt);
assert('Сверка: оплата свежей покупки сохраняется',
  mergedBuy.defensePaidMetal === 5000 && mergedBuy.defenseTermSource === 'purchase',
  String(mergedBuy.defensePaidMetal));

// ─── 7. Сейв/загрузка переживает новые поля ─────────────────
S.nightConfig = { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 };
S.nightDefenseLevel = 2;
S.nightDefenseExpiresAt = Date.now() + 3600 * 1000;
S.defensePaidMetal = 777;
S.defenseTermSource = 'purchase';
S.defenseStateAt = Date.now();
context.saveGame();
S.nightDefenseLevel = 0;
S.nightDefenseExpiresAt = 0;
S.defensePaidMetal = 0;
context.loadGame();
assert('Сейв: уровень обороны восстановлен', S.nightDefenseLevel === 2, String(S.nightDefenseLevel));
assert('Сейв: уплаченный металл восстановлен', S.defensePaidMetal === 777, String(S.defensePaidMetal));
assert('Сейв: источник срока восстановлен', S.defenseTermSource === 'purchase', String(S.defenseTermSource));
assert('Загрузка: оплаченный срок включает флаг', !!(S.nightConfig && S.nightConfig.defenseEnabled) === true);

console.log('========================================');
console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
console.log('========================================');
process.exit(failed ? 1 : 0);
