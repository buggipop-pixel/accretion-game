// ═══════════════════════════════════════════════════════════════
//  CHEST GIFT TEST — выдачи админа/поддержки не теряются при сверке
//  Проверяем:
//    • сундук из облака попадает в локальный сейв даже при dirty-пуше;
//    • «открыт» сильнее «не открыт» и не воскресает;
//    • щиты/бустер/флот подтягиваются по максимуму;
//    • автоборона: свежая сторона побеждает целиком;
//    • локальный прогресс (пыль/системы) не откатывается.
//
//  Запуск: node tests/chest-gift-test.js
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
const mockDocument = {
  getElementById: () => makeElement(),
  querySelector: () => makeElement(),
  querySelectorAll: () => [],
  getElementsByClassName: () => [],
  addEventListener: noop, removeEventListener: noop,
  createElement: () => makeElement(),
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
context.setTimeout = () => 0;
context.clearTimeout = noop;
context.setInterval = () => 0;
context.clearInterval = noop;
context.requestAnimationFrame = () => 0;
context.cancelAnimationFrame = noop;
context.navigator = { userAgent: 'node', language: 'ru', platform: 'node' };
context.location = { href: 'https://example.test/', hash: '', search: '', hostname: 'example.test', protocol: 'https:' };
context.performance = { now: () => Date.now() };
context.fetch = () => Promise.resolve({ ok: false, status: 503, json: async () => ({}) });
context.XMLHttpRequest = function XMLHttpRequest() { return { open: noop, send: noop, setRequestHeader: noop, addEventListener: noop }; };
context.Telegram = { WebApp: {} };
context.Audio = function Audio() { return { play: noop, pause: noop, currentTime: 0, volume: 1, loop: false, src: '' }; };
context.Image = function Image() { const img = makeElement(); img.src = ''; img.complete = true; return img; };
context.toast = noop;
context.updateUI = noop;
context.playSFX = noop;
context.addEvent = noop;
vm.createContext(context);

const files = ['config.js', 'state.js', 'economy.js', 'planets.js', 'prime.js', 'invasions.js', 'cloudsave.js'];
for (const f of files) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), context, { filename: f });
}
vm.runInContext('window.S = S;', context, { filename: 'bridge.js' });

const S = context.S;
const mergeGifts = context.mergeCloudGiftsIntoLocal;
const mergeChests = context.mergeChestInventory;

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' → ' + extra : '')); failed++; }
}

// ─── 1. Сундук из облака попадает в локальный сейв ─────────────
S.stage = 'galaxy';
S.dust = 123456;
S.systems = 7;
S.chestInventory = [];
const chest = { id: 'chest-1', rewardKey: 'blackHole', source: 'admin', grantedAt: 1000, opened: false };
const changed = mergeGifts({ chestInventory: [chest], shieldUntil: 5000 });
assert('Выдача: сундук из облака попал в локальный сейв',
  Array.isArray(S.chestInventory) && S.chestInventory.length === 1 &&
  S.chestInventory[0].id === 'chest-1', JSON.stringify(S.chestInventory));
assert('Выдача: возвращено число изменённых полей', changed >= 2, String(changed));
assert('Выдача: локальный прогресс не откатился', S.dust === 123456 && S.systems === 7,
  S.dust + ' / ' + S.systems);
assert('Выдача: щит подтянулся', S.shieldUntil === 5000, String(S.shieldUntil));

// ─── 2. Повторное слияние идемпотентно ────────────────────────
const again = mergeGifts({ chestInventory: [chest], shieldUntil: 5000 });
assert('Выдача: повторный merge ничего не дублирует',
  again === 0 && S.chestInventory.length === 1, String(again) + ' / ' + S.chestInventory.length);

// ─── 3. «Открыт» сильнее «не открыт» ──────────────────────────
S.chestInventory = [Object.assign({}, chest, { opened: true, openedAt: 2000 })];
const reopened = mergeChests(S.chestInventory, [chest]);
assert('Сундуки: открытый не воскресает неоткрытым',
  reopened.length === 1 && reopened[0].opened === true, JSON.stringify(reopened));
const mergedTwo = mergeChests([chest], [Object.assign({}, chest, { opened: true, openedAt: 2000 })]);
assert('Сундуки: отметка открытия переносится из облака',
  mergedTwo.length === 1 && mergedTwo[0].opened === true, JSON.stringify(mergedTwo));

// ─── 4. Бустер и флот по максимуму ───────────────────────────
S.boosters = { incomeUntil: 1000 };
S.fleet = { dreadnought: 1 };
mergeGifts({ boosters: { incomeUntil: 9000 }, fleet: { dreadnought: 3 } });
assert('Выдача: бустер берётся по максимуму', S.boosters.incomeUntil === 9000, String(S.boosters.incomeUntil));
assert('Выдача: флот берётся по максимуму', S.fleet.dreadnought === 3, JSON.stringify(S.fleet));

// ─── 5. Автоборона: свежая сторона побеждает ──────────────────
S.nightConfig = { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 };
S.nightDefenseLevel = 0;
S.nightDefenseExpiresAt = 0;
S.defenseStateAt = 9000; // локальный ВЫКЛ только что
S.defensePaidMetal = 0;
S.defenseTermSource = '';
const staleCloud = {
  nightDefenseLevel: 4,
  nightDefenseExpiresAt: Date.now() + 3600 * 1000,
  defensePaidMetal: 700,
  defenseTermSource: 'purchase',
  defenseStateAt: 8000, // старее
};
mergeGifts(staleCloud);
assert('Выдача: старое облако не включает выключенную оборону',
  S.nightDefenseLevel === 0 && S.nightDefenseExpiresAt === 0,
  S.nightDefenseLevel + ' / ' + S.nightDefenseExpiresAt);

const freshCloud = Object.assign({}, staleCloud, { defenseStateAt: 10000 });
mergeGifts(freshCloud);
assert('Выдача: свежая покупка обороны из облака применяется',
  S.nightDefenseLevel === 4 && S.nightDefenseExpiresAt > 0,
  S.nightDefenseLevel + ' / ' + S.nightDefenseExpiresAt);

// ─── 6. Сундуки переживают save/load ─────────────────────────
S.chestInventory = [chest];
context.saveGame({ skipCloud: true });
S.chestInventory = [];
context.loadGame();
assert('Сейв: сундук восстановлен из локального хранилища',
  Array.isArray(S.chestInventory) && S.chestInventory.length === 1 &&
  S.chestInventory[0].rewardKey === 'blackHole', JSON.stringify(S.chestInventory));

console.log('========================================');
console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
console.log('========================================');
process.exit(failed ? 1 : 0);
