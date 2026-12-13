// ═══════════════════════════════════════════════════════════════
//  SAVE COMPACT TEST — компактный локальный сейв (sp=2)
//  Проверяем:
//    • купленные системы переживают сохранение/загрузку;
//    • объём сейва падает хотя бы в 2 раза (квота iOS WebView);
//    • при переполнении места жертвуются бэкап и логи, а сейв пишется;
//    • старый (полный) формат сейва читается без изменений.
//
//  Запуск: node tests/save-compact-test.js
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const noop = () => {};

// localStorage с эмуляцией квоты (как в iOS WebView: лимит в символах).
const storage = Object.create(null);
const QUOTA = { maxChars: Infinity };
function storageChars() {
  let n = 0;
  for (const k in storage) n += k.length + String(storage[k]).length;
  return n;
}
const localStorageMock = {
  getItem: (key) => (key in storage ? storage[key] : null),
  setItem: (key, value) => {
    const next = storageChars() - (String(key).length + String(storage[key] || '').length)
      + String(key).length + String(value).length;
    if (next > QUOTA.maxChars) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    storage[key] = String(value);
  },
  removeItem: (key) => { delete storage[key]; },
  clear: () => { for (const k in storage) delete storage[k]; },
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
context.dispatchEvent = noop;
context.performance = { now: () => Date.now() };
context.requestAnimationFrame = () => 0;
context.cancelAnimationFrame = noop;
context.setTimeout = () => 0;
context.clearTimeout = noop;
context.setInterval = () => 0;
context.clearInterval = noop;
context.fetch = () => Promise.reject(new Error('network disabled in test'));
context.navigator = { userAgent: 'node-save-test', language: 'ru-RU', languages: ['ru-RU'] };
context.location = { href: 'http://localhost/', origin: 'http://localhost', reload: noop, assign: noop, replace: noop };
context.alert = noop;
context.confirm = () => false;
context.prompt = () => '';
context.Audio = function Audio() { return { play: noop, pause: noop, currentTime: 0, volume: 1, loop: false, src: '' }; };
context.Image = function Image() { const img = makeElement(); img.src = ''; img.complete = true; return img; };
context.toast = noop;
context.updateUI = noop;
context.playSFX = noop;
context.addEvent = noop;
context.showModal = noop;
context.hideModal = noop;

vm.createContext(context);

const files = ['config.js', 'state.js', 'economy.js', 'planets.js', 'prime.js', 'invasions.js', 'premium.js', 'cloudsave.js', 'prestige.js', 'random-events.js', 'notifications.js', 'fleet.js'];
for (const f of files) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), context, { filename: f });
}
vm.runInContext('window.S = S; window.saveGame = saveGame; window.loadGame = loadGame; window.PLANET_TYPES = PLANET_TYPES;', context, { filename: 'bridge.js' });

const S = context.S;
const saveGame = context.saveGame;
const loadGame = context.loadGame;
const generateRandomSystem = context.generateRandomSystem;
const PLANET_TYPES = context.PLANET_TYPES;

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

// ─── Готовим «галактику» на 2000 систем ─────────────────────────
S.stage = 'galaxy';
S.playerName = 'Buggipop';
S.dust = 5.6e15;
S.systems = 2000;
S.totalSystemsCreated = 2000;
S.otherSystems = [];
for (let i = 0; i < 2000; i++) S.otherSystems.push(generateRandomSystem({ isColony: i % 3 === 0 }));
S.planets = generateRandomSystem({ isColony: true }).planets;

const fullRaw = JSON.stringify(stripEmptyForSave({
  stage: S.stage, otherSystems: S.otherSystems, planets: S.planets,
}));
function stripEmptyForSave(p) { return p; } // для оценки «как было»

assert('Сейв пишется', saveGame() === true);
const rawStored = storage['accretion_v17'];
assert('Сейв лежит в localStorage', !!rawStored);
const stored = JSON.parse(rawStored);
assert('Формат помечен sp=3', stored.sp === 3, String(stored.sp));
assert('Системы пишутся массивами (sp=3)', Array.isArray(stored.otherSystems[1]), String(stored.otherSystems[1] && stored.otherSystems[1].constructor && stored.otherSystems[1].constructor.name));
assert('Объём сейва меньше исходного минимум в 4 раза',
  rawStored.length * 4 < fullRaw.length,
  'full=' + fullRaw.length + ' stored=' + rawStored.length + ' (×' + (fullRaw.length / rawStored.length).toFixed(2) + ')');
assert('При 2000 систем сейв влезает в 1.5 млн символов', rawStored.length < 1500000, String(rawStored.length));
// ─── Повторные сейвы не раздувают хранилище ──────────────────
// ★ Один игрок = один ключ сейва: повторная запись перезаписывает его,
//   а не добавляет версии/бэкапы.
const keysAfterFirstSave = Object.keys(storage).length;
const charsAfterFirstSave = storageChars();
saveGame();
saveGame();
saveGame();
assert('Повторные сейвы: число ключей не растёт',
  Object.keys(storage).length === keysAfterFirstSave,
  keysAfterFirstSave + ' → ' + Object.keys(storage).length);
assert('Повторные сейвы: объём localStorage не растёт',
  storageChars() <= charsAfterFirstSave + 64,
  charsAfterFirstSave + ' → ' + storageChars());
assert('Повторные сейвы: сейв на месте после перезаписи',
  !!storage['accretion_v17'] && JSON.parse(storage['accretion_v17']).otherSystems.length === 2000);

// ─── Загрузка: системы и планеты восстановлены ─────────────────
S.otherSystems = [];
S.planets = [];
loadGame();
assert('После загрузки все 2000 систем на месте', S.otherSystems.length === 2000, String(S.otherSystems.length));
const sys0 = S.otherSystems[0];
assert('У системы есть планеты', Array.isArray(sys0.planets) && sys0.planets.length > 0);
const pl0 = sys0.planets[0];
assert('Планета: тип восстановлен', !!PLANET_TYPES[pl0.type], String(pl0.type));
assert('Планета: скорость орбиты восстановлена', pl0.speed > 0, String(pl0.speed));
assert('Планета: масса и диаметр восстановлены',
  typeof pl0.mass === 'number' && pl0.mass > 0 && typeof pl0.diameter === 'number' && pl0.diameter > 0);
assert('Планета: угол орбиты не потерян', pl0.angle >= 0 && pl0.angle <= Math.PI * 2 + 0.001, String(pl0.angle));
assert('Активная система: планеты восстановлены', S.planets.length > 0 && !!PLANET_TYPES[S.planets[0].type]);

// ─── Переполнение квоты: жертвуем бэкап/логи, но сейв пишем ─────
storage['accretion_local_backup'] = 'x'.repeat(400000);
storage['accretion_debug_log_v1'] = 'y'.repeat(300000);
storage['accretion_debug_log_prev_v1'] = 'z'.repeat(300000);
const baseSize = storage['accretion_v17'].length;
QUOTA.maxChars = baseSize + 100000; // места хватает только на сам сейв
S.otherSystems.push(generateRandomSystem({ isColony: false }));
S.systems = 2001;
S.totalSystemsCreated = 2001;
const okUnderQuota = saveGame();
QUOTA.maxChars = Infinity;
assert('При переполнении сейв всё равно записан', okUnderQuota === true);
assert('Ради сейва освобождены бэкап и логи',
  storage['accretion_local_backup'] === undefined && storage['accretion_debug_log_v1'] === undefined);
const afterQuota = JSON.parse(storage['accretion_v17']);
assert('Новая (2001-я) система попала в сейв', afterQuota.otherSystems.length === 2001, String(afterQuota.otherSystems.length));

// ─── Старый формат (без sp) читается как есть ──────────────────
storage['accretion_v17'] = JSON.stringify({
  stage: 'galaxy', systems: 3, totalSystemsCreated: 3, dust: 100,
  otherSystems: [{ name: 'Legacy', starType: 'G', systemType: 'single', planets: generateRandomSystem({}).planets }],
  planets: [],
});
S.otherSystems = [];
loadGame();
assert('Старый формат сейва читается', S.otherSystems.length === 1 && S.otherSystems[0].planets.length > 0);
assert('Старый формат: планеты остались объектами', !Array.isArray(S.otherSystems[0].planets[0]));

console.log('========================================');
console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
console.log('========================================');
process.exit(failed ? 1 : 0);
