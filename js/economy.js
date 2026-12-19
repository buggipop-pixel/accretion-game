// ═══════════════════════════════════════════════════════════════
//  ECONOMY.JS — формулы дохода, стоимости, офлайн-прогресс
// ═══════════════════════════════════════════════════════════════

// ─── Множители ──────────────────────────────────────────────────
function econCfg() {
  return (typeof ECONOMY_CFG !== 'undefined' && ECONOMY_CFG) ? ECONOMY_CFG : {};
}
function starMult() { return S.starType ? STAR_TYPES[S.starType].rateMult : 1; }
function systemTypeMult() { return S.systemType ? SYSTEM_TYPES[S.systemType].rateMult : 1; }
// ★ Оставлено для клика. В доходе пыли больше НЕ участвует: раньше он заменял
//   доход неактивных систем (×N), теперь каждая система считается напрямую.
function systemMult() {
  return 1 + Math.max(0, S.systems - 1) * (CFG.systemIncomeMultPerSystem || 1.0);
}
function gammaMult() { return Date.now() < S.gammaDebuff ? 0.4 : 1; }
function galaxyMult() { return S.galaxyMultiplier || 1; }

// Множители конкретной системы (своя звезда + свой тип).
function systemStarMult(starType) {
  return (STAR_TYPES[starType] && Number(STAR_TYPES[starType].rateMult)) || 1;
}
function systemTypeMultOf(systemType) {
  return (SYSTEM_TYPES[systemType] && Number(SYSTEM_TYPES[systemType].rateMult)) || 1;
}

// ═══════════════════════════════════════════════════════════════
//  ★ ЕДИНЫЙ ОБХОД ВСЕХ СИСТЕМ ИГРОКА
//  Раньше доход считался только по активной системе (S.planets),
//  а владение N системами учитывалось плоским множителем systemMult().
//  Теперь каждая система игрока даёт доход сама за себя.
// ═══════════════════════════════════════════════════════════════
// callback(idx, planets, starType, systemType, incomeBonus, primeData, damaged, isActive)
function forEachOwnedSystem(cb) {
  if (!S) return;
  const activeIdx = Number(S.activeSystemIdx) || 0;

  // Активная система: источник истины — поля S.*
  cb(activeIdx,
     Array.isArray(S.planets) ? S.planets : [],
     S.starType || 'G',
     S.systemType || 'single',
     Number(S.systemIncomeBonus) || 0,
     S.primeSystem || null,
     !!(S.activeSystemDamagedUntil && S.activeSystemDamagedUntil > Date.now()),
     true);

  const list = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  const now = Date.now();
  for (let i = 0; i < list.length; i++) {
    if (i === activeIdx) continue;          // активную уже обошли
    const sys = list[i];
    if (!sys || typeof sys !== 'object') continue;
    const pd = (typeof primeDataOfSystem === 'function')
      ? primeDataOfSystem(sys)
      : (sys.primeData || sys.primeSystem || null);
    cb(i,
       Array.isArray(sys.planets) ? sys.planets : [],
       sys.starType || 'G',
       sys.systemType || 'single',
       Number(sys.incomeBonus) || 0,
       pd,
       !!(sys.damagedUntil && sys.damagedUntil > now),
       false);
  }
}
window.forEachOwnedSystem = forEachOwnedSystem;

// Всего планет во всех системах (для фоллбеков).
function totalPlanetCount() {
  let n = 0;
  forEachOwnedSystem(function(idx, planets) { n += planets.length; });
  return n;
}
window.totalPlanetCount = totalPlanetCount;

// ─── Прайм-бонусы: складываются со ВСЕХ прайм-систем ────────────
// Чтобы 12 прайм-систем не давали ×12 дохода, сумма проходит через
// затухание (primeBonusWeight) и жёсткий потолок (primeBonusCap).
function primeBonusMult(kind) {
  const cfg = econCfg();
  const weight = isFinite(Number(cfg.primeBonusWeight)) ? Number(cfg.primeBonusWeight) : 0.40;
  const cap = isFinite(Number(cfg.primeBonusCap)) ? Number(cfg.primeBonusCap) : 1.50;
  let raw = 0;

  function addBonus(b) {
    if (!b) return;
    raw += Number(b.allMult) || 0;
    if (kind === 'energy') raw += Number(b.energyMult) || 0;
    else raw += Number(b.dustMult) || 0;
  }

  if (S.primeSystem) addBonus(S.primeSystem.bonus);
  const list = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  const activeIdx = Number(S.activeSystemIdx) || 0;
  for (let i = 0; i < list.length; i++) {
    if (i === activeIdx && S.primeSystem) continue;
    const sys = list[i];
    if (!sys) continue;
    const pd = (typeof primeDataOfSystem === 'function')
      ? primeDataOfSystem(sys)
      : (sys.primeData || sys.primeSystem || null);
    if (pd) addBonus(pd.bonus);
  }
  const mult = 1 + Math.min(cap, raw * weight);
  // Дебаф Прайма после провала босса: бонус режется вдвое на 1 час.
  if (S.primeDebuffUntil && Date.now() < S.primeDebuffUntil) {
    return 1 + (mult - 1) * 0.5;
  }
  return mult;
}
window.primeBonusMult = primeBonusMult;

// ─── Доход одной планеты (без системных/глобальных множителей) ──
function planetBaseRate(p) {
  const pt = PLANET_TYPES[p.type];
  let base = pt ? Number(pt.rate) || 0 : 0;
  if (!isFinite(base)) base = 0;

  if (typeof safronovAccretion === 'function') base *= (1 + safronovAccretion(p) * 10);
  if (p.mass > 1 && isFinite(p.mass)) base *= (1 + Math.log(p.mass) * 0.35);

  if (typeof tempAt === 'function') {
    const rAe = (p.orbitR || 100) / PHYS.refRadius;
    base *= 0.8 + Math.min(1, tempAt(rAe) / 400) * 0.4;
  }

  return isFinite(base) ? base : 0;
}
window.planetBaseRate = planetBaseRate;

// ─── Учитываем ли планету в доходе ──────────────────────────────
// ★ Флаг `forming` снимается только у АКТИВНОЙ системы (updatePlanets),
//   поэтому в остальных системах планета могла «застрять» в статусе
//   формирования навсегда. Если formUntil уже прошёл — планета работает.
function isPlanetProducing(p, now) {
  if (!p) return false;
  now = now || Date.now();
  if (p.forming && (Number(p.formUntil) || 0) > now) return false;
  if (p.disabledUntil && p.disabledUntil > now) return false;
  if (typeof isPlanetInvaded === 'function' && isPlanetInvaded(p)) return false;
  return true;
}
window.isPlanetProducing = isPlanetProducing;
// ★ Кэш доходов в пределах одного синхронного тика (кадр игры / updateUI).
//   На империи в 7500 планет каждый расчёт дохода — полный обход всех систем
//   (~0.6 мс). Раньше цикл звал dustPerSec/metalsPerSec/energyPerSec/civPerSec
//   по несколько раз за кадр, а updateUI — ещё 10–15 раз: телефон тратил
//   больше половины кадра на пересчёт одних и тех же чисел.
//   withRateCache() включает кэш только внутри переданной функции и всегда
//   снимает его (в т.ч. при исключении), поэтому обычные вызовы и тесты
//   продолжают видеть свежие значения.
let _rateCache = null;
function withRateCache(fn) {
  const prev = _rateCache;
  _rateCache = Object.create(null);
  try { return fn(); } finally { _rateCache = prev; }
}
function cachedRate(name, compute) {
  if (!_rateCache) return compute();
  if (!(name in _rateCache)) _rateCache[name] = compute();
  return _rateCache[name];
}
window.withRateCache = withRateCache;
function hasRateCache() { return !!_rateCache; }
window.hasRateCache = hasRateCache;

// ★ Кэш на несколько кадров (для игрового цикла): доходы меняются медленно,
//   а обход 7500 планет стоит ~0.7 мс. Пересчитываем не чаще ~3 раз в секунду,
//   а не 60–165. Тесты и обычные вызовы (без withLoopRateCache) видят свежие
//   значения, поэтому поведение вне цикла не меняется.
let _loopRateCache = null;
function withLoopRateCache(fn, ttlMs) {
  const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const ttl = (Number(ttlMs) > 0) ? Number(ttlMs) : 350;
  if (!_loopRateCache || now - _loopRateCache.at > ttl) {
    _loopRateCache = { at: now, values: Object.create(null) };
  }
  const prev = _rateCache;
  _rateCache = _loopRateCache.values;
  try { return fn(); } finally { _rateCache = prev; }
}
window.withLoopRateCache = withLoopRateCache;

// ─── Доход от планет ВСЕХ систем игрока ─────────────────────────
function planetRate() {
  return cachedRate('planet', planetRateImpl);
}
function planetRateImpl() {
  let sum = 0;
  const now = Date.now();
  forEachOwnedSystem(function(idx, planets, starType, systemType, incomeBonus, primeData, damaged) {
    if (damaged) return;                       // система выведена из строя вторжением
    let local = 0;
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      if (!isPlanetProducing(p, now)) continue;
      if (!isFinite(p.baseOrbitR)) continue;
      local += planetBaseRate(p);
    }
    if (local === 0) return;

    sum += local * systemStarMult(starType) * systemTypeMultOf(systemType) * (1 + incomeBonus);
  });
  return isFinite(sum) ? sum : 0;
}

// ─── Штраф к доходу после вторжения («оккупация») ───────────────
function invasionDebuffMult() {
  if (!S.invasionDebuff) return 1;
  const d = S.invasionDebuff;
  if (!d.until || Date.now() >= d.until) return 1;
  const pct = Math.max(0, Math.min(INVASION_CFG.debuffStackCap || 0.8, Number(d.pct) || 0));
  return 1 - pct;
}
window.invasionDebuffMult = invasionDebuffMult;

// ─── Бустер дохода: ×N ко ВСЕМ валютам ──────────────────────────
// ★ Раньше boostMult применялся только к пыли: игрок платил металлы
//   за «×2 пыли», а энергия/цив/металлы не ускорялись. Теперь один
//   хелпер для всех четырёх доходов (и клиент, и серверный gameCore).
function boosterIncomeMult(now) {
  const cfg = (typeof PREMIUM_CFG !== 'undefined' && PREMIUM_CFG && PREMIUM_CFG.booster) || {};
  const mult = Number(cfg.incomeMult);
  const safeMult = (isFinite(mult) && mult > 0) ? mult : 1;
  const until = Number(S && S.boosters && S.boosters.incomeUntil) || 0;
  return until > (now || Date.now()) ? safeMult : 1;
}
window.boosterIncomeMult = boosterIncomeMult;

// ─── Металлы (доход в секунду от лава-планет ВСЕХ систем) ───────
function metalsPerSec() {
  return cachedRate('metals', metalsPerSecImpl);
}
function metalsPerSecImpl() {
  let sum = 0;
  let hasLava = false;
  const now = Date.now();

  forEachOwnedSystem(function(idx, planets, starType, systemType, incomeBonus, primeData, damaged) {
    if (damaged) return;
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      if (!isPlanetProducing(p, now)) continue;
      const pt = PLANET_TYPES[p.type];
      if (pt && pt.bonus && pt.bonus.type === 'metals') {
        hasLava = true;
        sum += Number(pt.bonus.metalsPerSec) || 0;
      }
    }
  });

  // ★ Цив даёт пассивный бонус ко всей добыче (как и раньше).
  if (hasLava && S.civLevel > 100) {
    sum *= 1 + Math.floor(S.civLevel / 1000) * 0.1;
  }
  // ★ Оккупация после вторжения режет и металлы.
  sum *= invasionDebuffMult();
  // ★ Бустер ускоряет и металлы — иначе он невыгоден по определению.
  sum *= boosterIncomeMult();
  return isFinite(sum) ? sum : 0;
}

// ─── Доход в секунду (Абсолютная защита от NaN) ───
function dustPerSec() {
  return cachedRate('dust', dustPerSecImpl);
}
function dustPerSecImpl() {
  const st = STAGES[S.stage];
  if (!st) return 0;
  if (S.stage === 'cloud' || S.stage === 'condense' || S.stage === 'protostar') return 0;

  // ★ Бонусы всех прайм-систем (с затуханием), а не только активной.
  const primeMultiplier = primeBonusMult('dust');
  const boostMult = boosterIncomeMult();

  const base = Number(st.baseRate) || 0;
  const pRate = Number(planetRate()) || 0;
  const gMult = Number(gammaMult()) || 1;
  const galMult = Number(galaxyMult()) || 1;
  const techMult = Number(1 + (S.techLevels?.astro || 0) * 0.15) || 1;

  let achMult = 1;
  if (typeof achIncomeMult === 'function') achMult = Number(achIncomeMult()) || 1;

  let finalRate = (base + pRate) * gMult * galMult * primeMultiplier * boostMult * techMult * achMult;
  finalRate *= invasionDebuffMult();   // ★ штраф после вторжения (до −80%)
  if (typeof eventMult === 'function') finalRate *= eventMult('dust');
  return (isFinite(finalRate) && !isNaN(finalRate)) ? Math.max(0, finalRate) : 0;
}

function clickGain() {
  const st = STAGES[S.stage];
  if (!st) return 0;
  let finalRate = Number(st.clickRate || 0) * starMult() * systemTypeMult() * systemMult() * gammaMult() * galaxyMult() * (typeof achIncomeMult === 'function' ? achIncomeMult() : 1) * invasionDebuffMult();
  if (typeof eventMult === 'function') finalRate *= eventMult('click');
  return isFinite(finalRate) ? finalRate : 0;
}

// ─── Кап металлов: нельзя копить «в стол» ───────────────────────
// ★ Раньше это был единственный кап, не учитывающий доход: 750×2^(ур.-1),
//   т.е. максимум 48 000 и «стена» при любом прогрессе. Теперь, как у
//   пыли/энергии/цив: не меньше N часов текущего дохода.
function metalsCap() {
  const cfg = (typeof METALS_CFG !== 'undefined') ? METALS_CFG : {};
  const lvl = Math.max(1, Math.min(7, Number((S.storageLevels || {})[cfg.capStorage || 'energy']) || 1));
  const flat = (cfg.capBase || 750) * Math.pow(cfg.capGrowth || 2, lvl - 1);

  const econ = econCfg();
  const hoursRaw = Number(econ.metalsCapHours);
  const hours = (isFinite(hoursRaw) && hoursRaw > 0) ? hoursRaw : 2;

  const cap = Math.max(flat, metalsRateForCap() * 3600 * hours);
  return isFinite(cap) ? Math.floor(cap) : flat;
}
window.metalsCap = metalsCap;

// ═══════════════════════════════════════════════════════════════
//  ★ ДИНАМИЧЕСКИЕ ЦЕНЫ
//  Цена = max(базовая, доход/час × часы). Так цена всегда означает
//  «столько-то часов добычи», и ресурсы приходится распределять:
//  оборона ↔ флот ↔ экспедиции ↔ колонии.
// ═══════════════════════════════════════════════════════════════
function priceFromIncome(base, incomePerSec, hours) {
  const b = Math.max(0, Number(base) || 0);
  const inc = Math.max(0, Number(incomePerSec) || 0);
  const h = Math.max(0, Number(hours) || 0);
  const price = Math.max(b, inc * 3600 * h);
  return isFinite(price) ? Math.ceil(price) : Math.ceil(b);
}
window.priceFromIncome = priceFromIncome;

function metalPrice(base, hours) { return priceFromIncome(base, metalsPerSec(), hours); }
function energyPrice(base, hours) { return priceFromIncome(base, energyPerSec(), hours); }
function civPrice(base, hours) { return priceFromIncome(base, civPerSec(), hours); }
window.metalPrice = metalPrice;
window.energyPrice = energyPrice;
window.civPrice = civPrice;

function priceHours(key) {
  const t = econCfg().priceHours || {};
  if (key === 'defense') return Array.isArray(t.defense) ? t.defense : [];
  if (key === 'fleet') return t.fleet || {};
  const v = Number(t[key]);
  return isFinite(v) && v >= 0 ? v : 0;
}
window.priceHoursFor = priceHours;
// ─── Автоборона: базовая цена × системы + динамика по доходу ────
// ★ Ребаланс (item 7): уровни 4–5 дороже, а КАЖДАЯ покупка/продление
//   обороны в течение одних игровых суток повышает цену на
//   INVASION_CFG.defenseRenewalStepPct (потолок — defenseRenewalCapMult).
//   «Сидеть вечно на максимуме» невыгодно: эффект ограничен +10%/ур.,
//   а цена растёт геометрически от количества покупок за день.
//
//   Состояние lazy-инициализируется прямо в S и зеркалируется в S.stats
//   (saveGame() в state.js сохраняет только whitelist полей, поэтому
//   без зеркала перезаход обнулял бы счётчик):
//     S.defenseBuysDay     — номер игрового дня (serverDayIndex)
//     S.defenseBuysCount   — сколько раз оборона куплена за этот день
//     S.defenseBuysLastEnd — последняя замеченная метка окончания оплаты
//   Покупка автодетектится по изменению S.nightDefenseExpiresAt: ui.js
//   уже выставляет её при активации, поэтому отдельный вызов не нужен.
//   Явный API defenseNotePurchase() оставлен для будущей интеграции.
function defenseDayIndex() {
  if (typeof serverDayIndex === 'function') {
    try {
      const v = Number(serverDayIndex());
      if (isFinite(v)) return v;
    } catch (e) { /* fallback ниже */ }
  }
  return Math.floor(Date.now() / 86400000);
}

// ★ Состояние храним и в S.defenseBuys*, и в S.stats.*: saveGame()
//   в state.js сохраняет только явный whitelist полей (S.stats входит),
//   поэтому топ-левел-поля сами по себе переживают перезаход только
//   как зеркало. Лениво мигрируем старое/новое состояние.
function defenseStateMirror() {
  if (!S.stats || typeof S.stats !== 'object') S.stats = {};
  return S.stats;
}

function persistDefenseBuyState() {
  const st = defenseStateMirror();
  st.defenseBuysDay = Number(S.defenseBuysDay) || 0;
  st.defenseBuysCount = Number(S.defenseBuysCount) || 0;
  st.defenseBuysLastEnd = Number(S.defenseBuysLastEnd) || 0;
}

function ensureDefenseBuyState() {
  if (typeof S === 'undefined' || !S) return 0;
  const st = defenseStateMirror();
  const today = defenseDayIndex();

  let day = Number(S.defenseBuysDay);
  if (!isFinite(day)) day = Number(st.defenseBuysDay);
  let count = Number(S.defenseBuysCount);
  if (!isFinite(count) || count < 0) count = Number(st.defenseBuysCount);
  let lastEnd = Number(S.defenseBuysLastEnd);
  if (!isFinite(lastEnd)) lastEnd = Number(st.defenseBuysLastEnd);
  if (!isFinite(lastEnd) || lastEnd < 0) lastEnd = 0;

  if (!isFinite(day) || day !== today) {
    day = today;
    count = 0;
    // Текущая (уже оплаченная вчера) активация не должна сразу
    // считаться «новой покупкой» нового дня.
    lastEnd = Number(S.nightDefenseExpiresAt) || 0;
  }

  S.defenseBuysDay = day;
  S.defenseBuysCount = (isFinite(count) && count > 0) ? Math.floor(count) : 0;
  S.defenseBuysLastEnd = lastEnd;
  persistDefenseBuyState();
  return S.defenseBuysCount;
}

// Если S.nightDefenseExpiresAt стал больше последнего замеченного —
// это оплаченная активация. Считаем её один раз на уникальную метку.
function syncDefensePurchase() {
  ensureDefenseBuyState();
  const end = Number(S.nightDefenseExpiresAt) || 0;
  const last = Number(S.defenseBuysLastEnd) || 0;
  if (end > Date.now() && end > last) {
    S.defenseBuysLastEnd = end;
    S.defenseBuysCount = (Number(S.defenseBuysCount) || 0) + 1;
    persistDefenseBuyState();
  }
  return S.defenseBuysCount;
}

// Явный хук для ui.js (если клиент начнёт вызывать его сам), чтобы
// не ждать автодетекта. Идемпотентен по одной и той же метке окончания.
function defenseNotePurchase() {
  ensureDefenseBuyState();
  const end = Number(S.nightDefenseExpiresAt) || 0;
  if (end > (Number(S.defenseBuysLastEnd) || 0)) {
    S.defenseBuysLastEnd = end;
    S.defenseBuysCount = (Number(S.defenseBuysCount) || 0) + 1;
    persistDefenseBuyState();
  }
  return S.defenseBuysCount;
}
window.defenseNotePurchase = defenseNotePurchase;

// Множитель цены повторной активации: 1 + шаг × покупки (с потолком).
function defenseRenewalMult(level) {
  const prevCount = Number(S.defenseBuysCount) || 0;
  syncDefensePurchase();
  const count = Number(S.defenseBuysCount) || 0;
  // Первый вызов цены для ТОГО ЖЕ уровня, который только что оплачен,
  // возвращает цену уже списанной покупки; остальные уровни сразу видят
  // новую цену. Так ui.js не показывает только что оплаченному уровню
  // цену, которую он не списывал.
  const justPaidLevel = (count > prevCount) &&
    Number(level) === Number(S.nightDefenseLevel);
  const effectiveCount = justPaidLevel ? prevCount : count;
  const cfg = (typeof INVASION_CFG !== 'undefined') ? INVASION_CFG : {};
  const stepRaw = Number(cfg.defenseRenewalStepPct);
  const capRaw = Number(cfg.defenseRenewalCapMult);
  const step = (isFinite(stepRaw) && stepRaw >= 0) ? stepRaw : 0.35;
  const cap = (isFinite(capRaw) && capRaw > 1) ? capRaw : 3.0;
  return Math.min(cap, 1 + effectiveCount * step);
}
window.defenseRenewalMult = defenseRenewalMult;

// Сколько часов держится уровень (пер-уровневые длительности в конфиге).
function defenseActivationHours(level) {
  const cfg = (typeof INVASION_CFG !== 'undefined') ? INVASION_CFG : {};
  const lvl = Math.max(0, Math.min(5, Math.round(Number(level) || 0)));
  const byLvl = Array.isArray(cfg.defenseHoursByLevel) ? cfg.defenseHoursByLevel : null;
  if (byLvl) {
    const h = Number(byLvl[lvl]);
    if (isFinite(h) && h > 0) return h;
  }
  const h = Number(cfg.defenseHours);
  return (isFinite(h) && h > 0) ? h : 10;
}
window.defenseActivationHours = defenseActivationHours;

function defenseActivationCost(level) {
  const lvl = Math.max(0, Math.min(5, Math.round(Number(level) || 0)));
  if (lvl === 0) return 0;

  const cfg = (typeof INVASION_CFG !== 'undefined') ? INVASION_CFG : {};
  const systemsExtra = Math.max(0, (S.systems || 1) - 1);
  const base = (Number((cfg.defenseCost || [])[lvl]) || 0) *
               (1 + systemsExtra * (Number(cfg.defenseCostMultiplierPerSystem) || 0));

  const hoursArr = priceHours('defense');
  const raw = metalPrice(base, Number(hoursArr[lvl]) || 0);
  const mult = defenseRenewalMult(lvl);
  return Math.ceil(raw * mult);
}
window.defenseActivationCost = defenseActivationCost;

// ★ Ручной ВЫКЛ автобороны: возврат 70% уплаченного металла.
//   Возвращаем только с ОПЛАЧЕННОГО срока. Трофейную/наградную оборону
//   не монетизируем — иначе «ВКЛ → ВЫКЛ» печатал бы металл из воздуха.
//   Старые сейвы без метки оплаты оцениваем по цене уровня.
function defenseCancelRefundPct() {
  const cfg = (typeof INVASION_CFG !== 'undefined') ? INVASION_CFG : {};
  const v = Number(cfg.defenseCancelRefundPct);
  return (isFinite(v) && v > 0 && v <= 1) ? v : 0.7;
}
function defenseCancelRefund(paidMetal, level, source) {
  const src = String(source || '');
  if (src && src !== 'purchase') return 0;
  const lvl = Math.max(0, Math.min(5, Math.round(Number(level) || 0)));
  let base = Math.max(0, Number(paidMetal) || 0);
  if (!(base > 0)) {
    base = (typeof defenseActivationCost === 'function')
      ? Math.max(0, Number(defenseActivationCost(lvl)) || 0)
      : 0;
  }
  if (!(base > 0)) return 0;
  return Math.floor(base * defenseCancelRefundPct());
}
window.defenseCancelRefundPct = defenseCancelRefundPct;
window.defenseCancelRefund = defenseCancelRefund;

// ─── Верфь: цена одного корабля ────────────────────────────────
function fleetShipPrice(key) {
  const ships = (typeof FLEET_CFG !== 'undefined' && FLEET_CFG.ships) ? FLEET_CFG.ships : {};
  const ship = ships[key];
  if (!ship) return 0;
  const hoursMap = priceHours('fleet') || {};
  return metalPrice(ship.costMetals, Number(hoursMap[key]) || 0);
}
window.fleetShipPrice = fleetShipPrice;

// ─── Содержание активного флота ─────────────────────────────────
// ★ Флот больше не бесплатен: пока он включён, металл уходит постоянно.
//   Вес: у дредноута 8 (единственный корабль Верфи).
const FLEET_POWER = { dreadnought: 8 };

function fleetUpkeepShare(forceActive) {
  if (!forceActive && (typeof isFleetActive !== 'function' || !isFleetActive())) return 0;

  const cfg = econCfg();
  let power = 0;
  const fleet = S.fleet || {};
  for (const key in FLEET_POWER) {
    power += Math.max(0, Number(fleet[key]) || 0) * FLEET_POWER[key];
  }
  if (power <= 0) return 0;

  const perRaw = Number(cfg.fleetUpkeepPerPower);
  const capRaw = Number(cfg.fleetUpkeepCap);
  const per = (isFinite(perRaw) && perRaw >= 0) ? perRaw : 0.015;
  const cap = (isFinite(capRaw) && capRaw > 0) ? capRaw : 0.60;

  return Math.min(cap, power * per);
}
window.fleetUpkeepShare = fleetUpkeepShare;

function fleetUpkeepPerSec() {
  return metalsPerSec() * fleetUpkeepShare();
}
window.fleetUpkeepPerSec = fleetUpkeepPerSec;

// Списание содержания за dt. Возвращает фактически списанное.
// Если металла не хватает — флот уходит в резерв (это и есть «стратегия»).
function payFleetUpkeep(dt) {
  const perSec = fleetUpkeepPerSec();
  if (!(perSec > 0) || !(dt > 0)) return 0;

  const due = perSec * dt;
  const have = Math.max(0, Number(S.metalAmount) || 0);

  if (have >= due) {
    S.metalAmount = have - due;
    return due;
  }

  S.metalAmount = 0;
  // ★ Флот больше не уходит в резерв из-за нехватки металла:
  //   купленные корабли работают всегда. Просто уведомляем об этом.
  if (!window.__fleetUpkeepWarned || Date.now() - window.__fleetUpkeepWarned > 10 * 60 * 1000) {
    window.__fleetUpkeepWarned = Date.now();
    if (typeof toast === 'function') toast('Флот на голодном пайке', 'Металла на содержание нет — флот продолжает службу');
    if (typeof notifyFleetEvent === 'function') {
      notifyFleetEvent('Флоту не хватает металла', [
        '⚙ Металл на содержание закончился.',
        '🚀 Корабли продолжают службу (флот не отключается).',
      ], 'fleet_upkeep:' + Math.floor(Date.now() / (10 * 60 * 1000)));
    }
  }
  return have;
  return have;
}
window.payFleetUpkeep = payFleetUpkeep;

// ─── Цивилизация: подсчет обитаемых планет (во ВСЕХ системах) ───
function civPlanetCount() {
  let n = 0;
  const now = Date.now();
  forEachOwnedSystem(function(idx, planets, starType, systemType, incomeBonus, primeData, damaged) {
    if (damaged) return;
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      // ★ Убрана проверка на STAR_TYPES.civ, чтобы планеты на любых звездах давали жизнь
      if (!isPlanetProducing(p, now)) continue;
      const pt = PLANET_TYPES[p.type];
      if (pt && pt.civ) n++;
    }
  });
  return n;
}
window.civPlanetCount = civPlanetCount;

// ─── Рост цивилизации (по ВСЕМ системам) ────────────────────────
function civPerSec() {
  return cachedRate('civ', civPerSecImpl);
}
function civPerSecImpl() {
  const techMult = 1 + ((S.techLevels?.cyber || 0) * 0.20);
  const now = Date.now();
  let total = 0;

  forEachOwnedSystem(function(idx, planets, starType, systemType, incomeBonus, primeData, damaged) {
    if (damaged) return;

    const typeCfg = SYSTEM_TYPES[systemType] || SYSTEM_TYPES.single;
    let mult = Number(typeCfg.civPassiveMult) || 1;
    let c = 0;

    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      if (!isPlanetProducing(p, now)) continue;
      const pt = PLANET_TYPES[p.type];
      if (!pt) continue;
      if (pt.civ) c++;
      if (pt.bonus && pt.bonus.type === 'civ') mult *= (pt.bonus.civMult || 1);
    }

    if (c === 0) return;
    total += CFG.civGrowthPerPlanet * c * mult * techMult;
  });

  // ★ Фоллбек: если планет с жизнью нет, даем минимальный рост для восстановления
  if (total === 0) return 0.005 * techMult;

  let finalRate = total;
  if (typeof eventMult === 'function') finalRate *= eventMult('civ');
  // ★ Оккупация после вторжения бьёт по ВСЕМ доходам, а не только по пыли.
  finalRate *= invasionDebuffMult();
  // ★ Бустер дохода действует на ВСЕ валюты, включая цивилизацию.
  finalRate *= boosterIncomeMult();
  return isFinite(finalRate) ? finalRate : 0;
}

// ─── Доход энергии (по ВСЕМ системам) ───────────────────────────
function energyPerSec() {
  return cachedRate('energy', energyPerSecImpl);
}
function energyPerSecImpl() {
  const c = civPlanetCount();

  if (c === 0) return 0;

  const levels = S.storageLevels || { energy: 1 };
  // ★ Энергобонусы всех прайм-систем (с затуханием), а не только активной.
  const primeMultiplier = primeBonusMult('energy');

  const base = Math.max(0, Number(S.civLevel) || 0);
  const techMult = Number(1 + (S.techLevels?.quantum || 0) * 0.20) || 1;
  const lvlMult = Math.pow(1.5, (Number(levels.energy) || 1) - 1);

  // ★ Плавная кривая без обрыва на civ<4: base²/(base+3) —
  //   при civ=4 даёт 2.29 (было 0.5), при civ=100 — 97 (как раньше 48.5×2),
  //   при civ=0 — 0. Залив цивилизации в магазин больше не выключает энергию.
  const civCurve = (base * base) / (base + 3);
  let finalRate = civCurve * c * 0.5 * lvlMult * techMult * primeMultiplier;
  if (typeof eventMult === 'function') finalRate *= eventMult('energy');
  finalRate *= invasionDebuffMult();
  // ★ Бустер дохода: энергия ускоряется так же, как пыль.
  finalRate *= boosterIncomeMult();
  return (isFinite(finalRate) && !isNaN(finalRate)) ? Math.max(0, finalRate) : 0;
}
window.energyPerSec = energyPerSec;

// ─── Стоимости (Динамический баланс) ────────────────────────────
function planetCost(n) {
  // ★ абсолютная цена: НЕ зависит от дохода. Иначе множители (престиж, системы,
  // звезда) не ускоряют игру: цена и доход сокращаются в дроби.
  const base = CFG.planetBaseCost || 4470000;
  const exp  = CFG.planetCostExp || 2.0;
  return Math.floor(base * Math.pow((n || 0) + 1, exp));
}

function systemCost(n) {
  // ★ абсолютная цена по номеру системы: base * k^exp (k = n+1)
  const base = CFG.systemBaseCost || 90000000;
  const exp  = CFG.systemCostExp || 1.5;
  const min  = CFG.systemCostMin  || 1e6;
  const cost = base * Math.pow((n || 0) + 1, exp);
  const discount = 1 - (S.techLevels?.eng || 0) * 0.05;
  return Math.max(min, Math.floor(cost * discount));
}

// ★ Индекс цены следующей системы = максимум из текущего числа систем
// и «пола» (S.systemCostFloor). Пол не даёт цене откатываться внутри
// галактики, но после Вспышки пересчитывается от выживших систем
// (см. prestige.js): иначе цена остаётся «пиковой» при упавшем доходе.
function nextSystemCostIndex() {
  const owned = Math.max(1, Number(S.systems) || 1);
  const floor = Math.max(0, Number(S.systemCostFloor) || 0);
  return Math.max(owned - 1, floor);
}
window.nextSystemCostIndex = nextSystemCostIndex;

// Зафиксировать текущее число систем как новую нижнюю границу цены.
function syncSystemCostFloor() {
  if (typeof S === 'undefined' || !S) return 0;
  const idx = Math.max(0, (Number(S.systems) || 1) - 1, Number(S.systemCostFloor) || 0);
  S.systemCostFloor = idx;
  return idx;
}
window.syncSystemCostFloor = syncSystemCostFloor;

// ★ Вызывается после основания системы: индекс цены всегда делает шаг вперёд.
// После престижа S.systems падает, но floor продолжает расти с каждой покупкой.
function bumpSystemCostFloor() {
  if (typeof S === 'undefined' || !S) return 0;
  const systemsIdx = Math.max(0, (Number(S.systems) || 1) - 1);
  const prev = Math.max(0, Number(S.systemCostFloor) || 0);
  S.systemCostFloor = Math.max(prev + 1, systemsIdx);
  return S.systemCostFloor;
}
window.bumpSystemCostFloor = bumpSystemCostFloor;
window.syncSystemCostFloor = syncSystemCostFloor;
// ─── Цель текущей фазы ──────────────────────────────────────────
function currentGoal() {
  const st = STAGES[S.stage];
  if (!st) return null;
  if (S.stage === 'cloud' || S.stage === 'condense') return st.goal;
  if (S.stage === 'protostar') return null;
  if (S.stage === 'firstPlanet') return planetCost(0);
  if (S.stage === 'system') {
    if (S.planets.length >= 8) return null;
    return planetCost(S.planets.length);
  }
  if (S.stage === 'galaxy') {
    if (typeof systemShopCosts === 'function') return systemShopCosts().dust;
    return systemCost(S.systems - 1);
  }
  return null;
}

// ★ «Стабильный» доход — ТОЛЬКО для расчёта лимитов хранилища.
//   Раньше кап считался как N часов ТЕКУЩЕГО дохода, а доход энергии
//   зависит от накопленной цивилизации (civ²): пока цив растёт, максимум
//   энергии ползёт вверх каждую секунду. Плюс кап подпрыгивал от
//   временных бустеров/событий. Итог — «максимальный кап постоянно растёт».
//   Здесь те же величины, но: civ берётся по ПОТОЛКУ уровня хранилища,
//   без бустера, мировых событий и штрафов за вторжение.
function civCapValue() {
  const lvl = Math.max(1, Math.min(7, Number((S.storageLevels || {}).civ) || 1));
  const hours = STORAGE_CFG.getDustCapHours(lvl);
  const flat = STORAGE_CFG.getCivFlatCap(lvl);
  const rate = (typeof civPerSec === 'function' ? civPerSec() : 0) * 3600 * hours;
  const cap = Math.max(flat, isFinite(rate) ? rate : 0);
  return isFinite(cap) ? cap : flat;
}

function dustRateForCap() {
  const st = STAGES[S.stage];
  if (!st) return 0;
  if (S.stage === 'cloud' || S.stage === 'condense' || S.stage === 'protostar') return 0;
  const base = Number(st.baseRate) || 0;
  const pRate = Number(planetRate()) || 0;
  const gMult = Number(gammaMult()) || 1;
  const galMult = Number(galaxyMult()) || 1;
  const techMult = Number(1 + ((S.techLevels && S.techLevels.astro) || 0) * 0.15) || 1;
  const primeMultiplier = (typeof primeBonusMult === 'function') ? primeBonusMult('dust') : 1;
  const rate = (base + pRate) * gMult * galMult * primeMultiplier * techMult;
  return isFinite(rate) ? Math.max(0, rate) : 0;
}

function energyRateForCap() {
  const c = (typeof civPlanetCount === 'function') ? civPlanetCount() : 0;
  if (c === 0) return 0;
  const levels = S.storageLevels || { energy: 1 };
  const base = civCapValue();
  const techMult = Number(1 + ((S.techLevels && S.techLevels.quantum) || 0) * 0.20) || 1;
  const lvlMult = Math.pow(1.5, (Number(levels.energy) || 1) - 1);
  const civCurve = (base * base) / (base + 3);
  const primeMultiplier = (typeof primeBonusMult === 'function') ? primeBonusMult('energy') : 1;
  const rate = civCurve * c * 0.5 * lvlMult * techMult * primeMultiplier;
  return isFinite(rate) ? Math.max(0, rate) : 0;
}

function metalsRateForCap() {
  let sum = 0;
  const now = Date.now();
  const civBase = civCapValue();
  let hasLava = false;
  forEachOwnedSystem(function (idx, planets, starType, systemType, incomeBonus, primeData, damaged) {
    if (damaged) return;
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      if (!isPlanetProducing(p, now)) continue;
      const pt = PLANET_TYPES[p.type];
      if (pt && pt.bonus && pt.bonus.type === 'metals') {
        hasLava = true;
        sum += Number(pt.bonus.metalsPerSec) || 0;
      }
    }
  });
  if (hasLava && civBase > 100) sum *= 1 + Math.floor(civBase / 1000) * 0.1;
  return isFinite(sum) ? Math.max(0, sum) : 0;
}

// ─── Кап хранилища (Абсолютная защита от NaN) ───
function getResourceCap(res) {
  const levels = S.storageLevels || { dust: 1, energy: 1, civ: 1 };
  
  const getLevel = (key) => {
    const l = parseInt(levels[key]);
    return (isFinite(l) && l >= 1) ? Math.min(l, 7) : 1;
  };

  if (res === 'dust') {
    const lvl = getLevel('dust');
    const hours = STORAGE_CFG.getDustCapHours(lvl);
    const flat = STORAGE_CFG.getDustFlatCap(lvl);
    const rateCap = dustRateForCap() * 3600 * hours;
    let cap = Math.max(flat, rateCap);
    return isFinite(cap) ? Math.floor(cap) : 50000;
  }
  if (res === 'energy') {
    const lvl = getLevel('energy');
    const hours = STORAGE_CFG.getDustCapHours(lvl);
    const flat = STORAGE_CFG.getEnergyFlatCap(lvl);
    const rateCap = energyRateForCap() * 3600 * hours;
    let cap = Math.max(flat, rateCap);
    return isFinite(cap) ? Math.floor(cap) : 10000;
  }
  if (res === 'civ') {
    const lvl = getLevel('civ');
    const hours = STORAGE_CFG.getDustCapHours(lvl);
    const flat = STORAGE_CFG.getCivFlatCap(lvl);
    const rateCap = civPerSec() * 3600 * hours;
    let cap = Math.max(flat, rateCap);
    return isFinite(cap) ? Math.floor(cap) : 1000;
  }
  if (res === 'metals') return metalsCap();
  return 1000;
}

// ★ Цена апгрейда хранилища — часы дохода СВОЕГО ресурса, растущие с уровнем.
//   Эволюция формулы:
//   1) flatCap(level) × share — до 9× капа, на 6→7 ~540 часов добычи (слишком дорого);
//   2) 4 часа дохода с полом 100k — дешёво в начале: все 6 уровней стоили
//      одинаково, а каждый уровень давал +8…12 часов капа. Игрок выкупал
//      ветку «почти бесплатно», особенно при нулевом/низком доходе;
//   3) сейчас: часы дорожают с уровнем (4 + 2×уровень, всего 54 ч за ветку
//      против ~64 ч прироста капа) + пол растёт вдвое за уровень.
//   ★ Каждая ветка платится СВОИМ ресурсом (пыль/энергия/цивилизация),
//     а не только пылью — это обещают лор и подсказки игры.
function storageUpgradeCost(res, level) {
  const def = (typeof STORAGE_CFG !== 'undefined' && STORAGE_CFG) ? STORAGE_CFG : {};
  const maxLvl = (Number(def.maxLevel) || 7);
  const lvl = Math.max(1, Math.min(maxLvl - 1, Math.floor(Number(level) || 1)));
  const hours = (Number(def.upgradeHours) || 4) + (Number(def.upgradeHoursStep) || 2) * (lvl - 1);
  // Доход именно того ресурса, которым платим.
  let rate = 0;
  if (res === 'energy') rate = (typeof energyPerSec === 'function') ? energyPerSec() : 0;
  else if (res === 'civ') rate = (typeof civPerSec === 'function') ? civPerSec() : 0;
  else rate = dustPerSec();
  const income = Math.max(0, Number(rate) || 0);
  const byIncome = income * 3600 * hours;
  const floorBase = res === 'energy'
    ? (Number(def.upgradeFloorEnergy) || 25000)
    : (res === 'civ' ? (Number(def.upgradeFloorCiv) || 125) : (Number(def.upgradeFloor) || 100000));
  const floorGrowth = Number(def.upgradeFloorGrowth) || 2;
  const floor = floorBase * Math.pow(floorGrowth, lvl - 1);
  const cost = Math.max(floor, byIncome);
  return isFinite(cost) ? Math.ceil(cost) : Math.ceil(floor);
}
window.storageUpgradeCost = storageUpgradeCost;

function handleCanvasClick(x, y) {
  if (typeof playSFX === 'function') playSFX('ui_click');
  const dustCap = getResourceCap('dust');
  if (S.dust < dustCap) {
    const gain = clickGain();
    const actualGain = Math.min(dustCap - S.dust, gain);
    S.dust += actualGain;
    S.dustTotal += actualGain;
  }
  if (typeof trackDaily === 'function') trackDaily('d_click', 1);
  if (!S.stats) S.stats = {};
  S.stats.clicks = (S.stats.clicks || 0) + 1;

  // ★ В режиме серверного кошелька сообщаем о клике (батчами, раз в 3 с).
  // Доход всё равно считает сервер своей формулой clickGain().
  if (typeof reportClickToServer === 'function') reportClickToServer(1);
}


function tickCiv(dt) {
  const perSec = civPerSec();
  if (perSec === 0) return;
  const civCap = getResourceCap('civ');
  if (S.civLevel < civCap) {
    S.civLevel = Math.min(civCap, S.civLevel + perSec * dt);
  }
}

// ═══════════════════════════════════════════════════════════════
//  ЖИВОЙ ПРОГРЕСС
//  (раньше назывался «офлайн»: мир идёт и без игрока, без отдельного режима)
// ═══════════════════════════════════════════════════════════════
function applyOfflineProgress(fromTick, nowOverride, opts) {
  const now = (typeof nowOverride === 'number' && isFinite(nowOverride)) ? nowOverride : Date.now();
  // ★ fromTick позволяет зафиксировать время отсутствия ДО ежедневного сброса
  //   и проверки достижений: они могут вызвать saveGame(), но lastTick уже снят.
  const baseTick = (typeof fromTick === 'number' && isFinite(fromTick)) ? fromTick : S.lastTick;
  // ★ Не больше 30 суток: зеркально cap на сервере (previewOfflineInvasions).
  //   Битый/очень старый lastTick не должен считаться «вечным отсутствием».
  const elapsedSec = Math.max(0, Math.min(30 * 24 * 3600, (now - baseTick) / 1000));
  if (elapsedSec < 30) {
    // ★ Даже короткий пропуск «съедаем»: иначе loop будет пытаться
    //   досчитать его каждый кадр и начислять доход задним числом.
    S.lastTick = now;
    return null;
  }

  const levels = S.storageLevels || { dust: 1, energy: 1, civ: 1 };
  const out = {
    seconds: Math.floor(elapsedSec),
    dustEarned: 0, energyEarned: 0, civEarned: 0, metalsEarned: 0,
    cometEarned: 0, expEarned: 0, nightEnded: false,
    invasionAttacks: 0, invasionDefended: 0, invasionLost: 0,
    invasionDrainE: 0, invasionDrainC: 0, invasionLostDust: 0, invasionLostMetals: 0,
    invasionSystemsDamaged: 0, invasionPlanetsDestroyed: 0, neglectLevel: 0, awayHours: 0,
    shieldProtected: false,
    fleetUpkeep: 0, fleetDeactivated: false,
  };

  processOfflineMissions(out);

  const dustCapSec = STORAGE_CFG.getDustCapHours(levels.dust) * 3600;
  const dustCappedSec = Math.min(elapsedSec, dustCapSec);
  const dRate = dustPerSec();
  const dEarned = Math.floor(dRate * dustCappedSec * CFG.offlineEfficiency);
  if (dEarned > 0) {
    const dustCap = getResourceCap('dust');
    const available = dustCap - S.dust;
    if (available > 0) {
      const actual = Math.min(dEarned, available);
      S.dust += actual;
      S.dustTotal += actual;
      out.dustEarned = actual;
    }
  }

  const eRate = energyPerSec();
  if (eRate > 0) {
    const energyCapSec = STORAGE_CFG.getDustCapHours(levels.energy) * 3600;
    const energyCappedSec = Math.min(elapsedSec, energyCapSec);
    const eEarned = Math.floor(eRate * energyCappedSec * CFG.offlineEfficiency);
    if (eEarned > 0) {
      const energyCap = getResourceCap('energy');
      const availableE = energyCap - S.energy;
      if (availableE > 0) {
        const actual = Math.min(eEarned, availableE);
        S.energy += actual;
        out.energyEarned = actual;
      }
    }
  }

  const cRate = civPerSec();
  if (cRate > 0) {
    const civCapSec = STORAGE_CFG.getDustCapHours(levels.civ) * 3600;
    const civCappedSec = Math.min(elapsedSec, civCapSec);
    const cEarned = cRate * civCappedSec * CFG.offlineEfficiency;
    if (cEarned > 0) {
      const civCap = getResourceCap('civ');
      const availableC = civCap - S.civLevel;
      if (availableC > 0) {
        const actual = Math.min(cEarned, availableC);
        S.civLevel += actual;
        out.civEarned = Math.floor(actual);
      }
    }
  }

  // ★ Металлы тоже капаются офлайн (раньше офлайн их не начислял вовсе).
  const mRate = metalsPerSec();
  if (mRate > 0) {
    const econ = econCfg();
    const capHRaw = Number(econ.metalsCapHours);
    const capHours = (isFinite(capHRaw) && capHRaw > 0) ? capHRaw : 2;
    const mCappedSec = Math.min(elapsedSec, capHours * 3600);
    const mEarned = Math.floor(mRate * mCappedSec * CFG.offlineEfficiency);
    if (mEarned > 0) {
      const mCap = metalsCap();
      const availableM = mCap - (S.metalAmount || 0);
      if (availableM > 0) {
        const actualM = Math.min(mEarned, availableM);
        S.metalAmount = (S.metalAmount || 0) + actualM;
        out.metalsEarned = Math.floor(actualM);
      }
    }
  }

  // ★ Содержание флота за офлайн: списывается, но НЕ выключает флот.
  //   Окно — как у капа металлов (metalsCapHours), чтобы сумма была оплачиваемой:
  //   иначе ночная оборона умирала бы от нехватки металла без ведома игрока.
  const upkeepPerSec = (typeof fleetUpkeepPerSec === 'function') ? fleetUpkeepPerSec() : 0;
  if (upkeepPerSec > 0) {
    const econ = econCfg();
    const capHRaw = Number(econ.metalsCapHours);
    const capHours = (isFinite(capHRaw) && capHRaw > 0) ? capHRaw : 2;
    const due = Math.floor(upkeepPerSec * Math.min(elapsedSec, capHours * 3600));
    if (due > 0) {
      const have = Math.max(0, S.metalAmount || 0);
      const paid = Math.min(have, due);
      S.metalAmount = have - paid;
      out.fleetUpkeep = Math.floor(paid);
    }
  }

  // ★ Живой мир: атаки копятся по реальному времени и срабатывают по
  //   тому же интервалу (offlineAttackInterval = 3 ч), что и раньше.
  //   Короткий серверный тик (5 мин) больше не «съедает» окно атаки:
  //   остаток хранится в worldAttackAccumSec до следующего тика.
  // opts.skipInvasions — серверный live-цикл сам ведёт активные эскадры
  // (js/invasions.js: tickInvasions), поэтому пакетную офлайн-волну не дублируем.
  if (!(opts && opts.skipInvasions) && (S.stage === 'system' || S.stage === 'galaxy')) {
    const attackIntervalSec = Math.max(60,
      (Number(INVASION_CFG.offlineAttackInterval) || 3 * 3600 * 1000) / 1000);
    const accum = Math.max(0, Number(S.worldAttackAccumSec) || 0) + elapsedSec;
    if (accum >= attackIntervalSec) {
      const windows = Math.floor(accum / attackIntervalSec);
      const attackSec = windows * attackIntervalSec;
      S.worldAttackAccumSec = accum - attackSec;
      simulateOfflineInvasions(attackSec, out);
    } else {
      S.worldAttackAccumSec = accum;
    }
  }

  // Ночные миссии завершились — сбрасываем их бюджет. Сама оборона
  // живёт свой срок (10 ч) и не обнуляется при возвращении игрока.
  if (out.nightEnded) {
    if (S.nightConfig) {
      S.nightConfig.cometHours = 0;
      S.nightConfig.expeditionPercent = 0;
    }
  }

  // ★ Отмечаем время, до которого прогресс уже досчитан. Без этого
  //   возврат в открытую вкладку/пробуждение ПК запускал бы офлайн-расчёт
  //   повторно, а обычный автосейв «съедал» бы всё время отсутствия.
  S.lastTick = now;

  if (out.dustEarned > 0 || out.energyEarned > 0 || out.civEarned > 0 || out.metalsEarned > 0 ||
      out.fleetUpkeep > 0 ||
      out.invasionAttacks > 0 || out.invasionLost > 0 || out.invasionSystemsDamaged > 0 ||
      out.cometEarned > 0 || out.expEarned > 0 || out.nightEnded) {
    return out;
  }
  return null;
}

function processOfflineMissions(out) {
  if (typeof MISS === 'undefined') return;
  const now = Date.now();

  for (let i = MISS.comets.length - 1; i >= 0; i--) {
    const c = MISS.comets[i];
    const elapsedMs = now - c.startAt;
    let complete = false, reward = 0;

    if (c.isNight) {
      // ★ Ночная миссия завершается только по реальному времени полёта.
      //   Раньше частичная награда после 60 с «съедала» ночной бюджет
      //   при любом возврате на вкладку.
      if (elapsedMs >= c.flightTime) {
        out.nightEnded = true;
        complete = true; reward = c.fail ? 0 : c.reward;
      }
    } else {
      if (elapsedMs >= c.flightTime) {
        complete = true; reward = c.fail ? 0 : c.reward;
      }
    }

    if (complete) {
      if (reward > 0) {
        S.dust += reward; S.dustTotal += reward;
        out.cometEarned = (out.cometEarned || 0) + reward;
      }
      MISS.comets.splice(i, 1);
    }
  }

  for (let i = MISS.expeditions.length - 1; i >= 0; i--) {
    const e = MISS.expeditions[i];
    const elapsedMs = now - e.startAt;
    let complete = false, reward = 0;

    if (e.isNight) {
      // ★ См. кометы: не закрываем ночь раньше фактического прилёта.
      if (elapsedMs >= e.flightTime) {
        out.nightEnded = true;
        complete = true; reward = e.fail ? 0 : e.reward;
      }
    } else {
      if (elapsedMs >= e.flightTime) {
        complete = true; reward = e.fail ? 0 : e.reward;
      }
    }

    if (complete) {
      if (reward > 0) {
        S.dust += reward; S.dustTotal += reward;
        out.expEarned = (out.expEarned || 0) + reward;
        if (e.hasColony && typeof offerColony === 'function') {
          setTimeout(offerColony, 1000);
        }
      }
      MISS.expeditions.splice(i, 1);
    }
  }
}

// ═══════════════════════════════════════════════════════════════
//  АВТООБОРОНА: ЭФФЕКТИВНЫЙ УРОВЕНЬ И БОНУСЫ
//  Учитывает платную активацию (24 ч) и трофейные «бесплатные уровни».
//  Выключенный тумблер автообороны обнуляет уровень.
// ═══════════════════════════════════════════════════════════════
function activeDefenseLevel(now) {
  now = now || Date.now();
  if (!S.nightConfig || S.nightConfig.defenseEnabled !== true) return 0;
  let lvl = 0;
  if ((S.nightDefenseExpiresAt || 0) > now) {
    lvl = Math.max(lvl, Math.floor(Number(S.nightDefenseLevel) || 0));
  }
  if (Array.isArray(S.activeTrophyEffects)) {
    for (let i = 0; i < S.activeTrophyEffects.length; i++) {
      const e = S.activeTrophyEffects[i];
      if (e && e.type === 'defense_level' && (e.expiresAt || 0) > now) {
        lvl = Math.max(lvl, Math.floor(Number(e.value) || 0));
      }
    }
  }
  return Math.min(5, Math.max(0, lvl));
}

// Стоимость текущего флота в металлах — «вложения» для бонуса отбития.
function fleetMetalValue() {
  let total = 0;
  if (!S.fleet) return 0;
  for (const key in FLEET_CFG.ships) {
    const cfg = FLEET_CFG.ships[key];
    total += Math.max(0, Number(S.fleet[key]) || 0) * (Number(cfg.costMetals) || 0);
  }
  return total;
}

// Вклад уровней обороны: 10% за уровень (0..50%).
function defenseRepelChance(now) {
  const lvl = activeDefenseLevel(now);
  return lvl * (Number(INVASION_CFG.repelDefensePerLevel) || 0.10);
}

// Вклад флота: +1 п.п. за каждые 500 ⚙ стоимости флота, не более +30 п.п.
// Считается только когда флот активирован (для этого нужна оборона ур.5).
function fleetRepelChance(now) {
  if (typeof isFleetActive !== 'function' || !isFleetActive(now)) return 0;
  const perPct = Number(INVASION_CFG.repelFleetMetalsPerPercent) || 500;
  const cap = Number(INVASION_CFG.repelFleetCap) || 0.30;
  return Math.min(cap, fleetMetalValue() / perPct / 100);
}

// Итоговый шанс отбить вторжение (доля 0..1).
// Уровни + флот не более 80%; премиум-щит даёт гарантированные 100%.
// Итоговый шанс отбить вторжение (доля 0..1).
// Уровни + флот не более 80%; премиум-щит даёт гарантированные 100%
// и на вторжения, и на события; щит обороны — только 100% на вторжения.
function invasionRepelChance(now) {
  now = now || Date.now();
  if ((typeof isShieldActive === 'function') ? isShieldActive(now) : (S.shieldUntil && S.shieldUntil > now)) return 1;
  if (typeof isDefenseShieldActive === 'function' && isDefenseShieldActive(now)) return 1;
  const totalCap = Number(INVASION_CFG.repelTotalCap) || 0.80;
  const base = Math.min(totalCap, defenseRepelChance(now) + fleetRepelChance(now));
  return Math.max(0, Math.min(1, base - calcExpeditionPenalty()));
}

// Штраф к обороне от ночной экспедиции (доля).
function calcExpeditionPenalty() {
  const pct = (S.nightConfig && Number(S.nightConfig.expeditionPercent)) || 0;
  const max = Number(NIGHT_CFG.expeditionDefensePenaltyMax) || 0.30;
  return (pct / 100) * max;
}

window.activeDefenseLevel = activeDefenseLevel;
window.fleetMetalValue = fleetMetalValue;
window.defenseRepelChance = defenseRepelChance;
window.fleetRepelChance = fleetRepelChance;
window.invasionRepelChance = invasionRepelChance;
window.calcExpeditionPenalty = calcExpeditionPenalty;

// ★ Уровень запустения галактики: 0 при коротком отсутствии, 1..5 при долгом.
// Порог и шаг вынесены в INVASION_CFG.neglect, чтобы баланс правился в одном месте.
function invasionNeglectLevel(hours) {
  const n = (INVASION_CFG && INVASION_CFG.neglect) || {};
  const th = isFinite(Number(n.thresholdHours)) ? Number(n.thresholdHours) : 72;
  const step = (isFinite(Number(n.hoursPerLevel)) && Number(n.hoursPerLevel) > 0) ? Number(n.hoursPerLevel) : 24;
  const cap = isFinite(Number(n.maxLevel)) ? Math.max(0, Math.floor(Number(n.maxLevel))) : 5;
  if (!(hours > th)) return 0;
  return Math.min(cap, 1 + Math.floor((hours - th) / step));
}
window.invasionNeglectLevel = invasionNeglectLevel;

function isPrimeTargetIdx(idx) {
  if (typeof isPrimeSystemAt === 'function') return isPrimeSystemAt(idx);
  if (idx === S.activeSystemIdx) return !!S.primeSystem;
  return false;
}

// Все обычные (не Прайм) системы, по которым может ударить офлайн-вторжение.
function offlineTargetSystems() {
  const list = [];
  const active = Number(S.activeSystemIdx) || 0;
  if (!isPrimeTargetIdx(active)) list.push(active);
  const systems = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  for (let i = 0; i < systems.length; i++) {
    if (i === active) continue;
    const sys = systems[i];
    if (!sys || !Array.isArray(sys.planets) || sys.planets.length === 0) continue;
    if (isPrimeTargetIdx(i)) continue;
    list.push(i);
  }
  return list;
}

function pickOfflineInvasionTarget() {
  const list = offlineTargetSystems();
  if (!list.length) return -1;
  return list[Math.floor(Math.random() * list.length)];
}

// ★ Короткие числа для TG-отчёта: 52.5Б вместо 52496952136.
function invasionShortNum(value) {
  const n = Math.max(0, Number(value) || 0);
  if (typeof notifyFmt === 'function') return notifyFmt(n);
  if (typeof fmt === 'function') return fmt(n);
  return String(Math.floor(n));
}

// Название системы по индексу — для отчёта по каждой волне.
function offlineSystemName(idx) {
  const active = Number(S.activeSystemIdx) || 0;
  if (idx === active) return S.systemName || 'Родная';
  const list = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  const sys = list[idx];
  return (sys && sys.name) || 'Колония';
}

function offlineWaveClock(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

// Компактные потери одной офлайн-волны: ресурсы и планеты в простое.
function offlineWaveLossParts(w) {
  const parts = [];
  if ((Number(w.dust) || 0) > 0) parts.push('✦ ' + invasionShortNum(w.dust));
  if ((Number(w.energy) || 0) > 0) parts.push('⚡ ' + invasionShortNum(w.energy));
  if ((Number(w.civ) || 0) > 0) parts.push('🧬 ' + invasionShortNum(w.civ));
  if ((Number(w.metals) || 0) > 0) parts.push('⚙ ' + invasionShortNum(w.metals));
  if ((Number(w.disabled) || 0) > 0) parts.push('🪐 ' + Number(w.disabled));
  if ((Number(w.destroyed) || 0) > 0) {
    const share = Number(w.destroyedShare) > 0 ? ' ' + (Number(w.destroyedShare) >= 10 ? Math.round(Number(w.destroyedShare)) : Number(w.destroyedShare).toFixed(1)) + '%' : '';
    parts.push('💀 ' + Number(w.destroyed) + share + (Number(w.destroyedSystems) > 0 ? ' (' + Number(w.destroyedSystems) + ' сист.)' : ''));
  }
  if ((Number(w.fleetLost) || 0) > 0) parts.push('🚀 −' + Number(w.fleetLost));
  return parts;
}

// Строка Telegram-отчёта по одной атаке.
function offlineWaveReportLine(w) {
  const when = offlineWaveClock(w.ts);
  const tier = w.tierLabel ? ' (' + w.tierLabel + ')' : '';
  if (w.outcome === 'repelled') return '• ' + when + ' · отбита до высадки' + tier + ' · потерь нет';
  const parts = offlineWaveLossParts(w);
  const name = offlineSystemName(w.systemIdx);
  return '• ' + when + ' · «' + name + '» прорвалась' + tier +
    (parts.length ? ': ' + parts.join(', ') : ' · потерь нет');
}


// ★ Офлайн-бой флота: каждая прорвавшаяся волна может уничтожить 1–2
//   корабля (чаще — самые дешёвые). Раньше флот в офлайне вообще не терялся.
function applyOfflineFleetLoss(tier) {
  if (!S.fleet) return 0;
  if (typeof fleetShipTotal === 'function' && fleetShipTotal() <= 0) return 0;
  const diff = Math.max(1, Math.min(3, Number(tier && tier.difficulty) || 1));
  let losses = 0;
  if (Math.random() < 0.18 + 0.10 * diff) losses = 1;
  if (diff >= 3 && Math.random() < 0.20) losses += 1;
  const order = ['interceptor', 'cruiser', 'dreadnought'];
  let destroyed = 0;
  for (let l = 0; l < losses; l++) {
    let key = null;
    for (let i = 0; i < order.length; i++) {
      if ((Number(S.fleet[order[i]]) || 0) > 0) { key = order[i]; break; }
    }
    if (!key) break;
    S.fleet[key] = Math.max(0, (Number(S.fleet[key]) || 0) - 1);
    destroyed++;
  }
  if (destroyed > 0) {
    if (!S.stats) S.stats = {};
    S.stats.fleetLost = (Number(S.stats.fleetLost) || 0) + destroyed;
    if (typeof notifyFleetEvent === 'function') {
      notifyFleetEvent('Флот нёс потери без вас', [
        '💥 Уничтожено кораблей: ' + destroyed,
        '⚔️ Волна: сложность ' + diff + '/3',
      ], 'offline_fleet:' + Date.now());
    }
  }
  return destroyed;
}

function simulateOfflineInvasions(elapsedSec, out) {
  const cfg = INVASION_CFG;
  const n = (cfg && cfg.neglect) || {};
  const now = Date.now();
  const totalMs = Math.max(0, Number(elapsedSec) * 1000);
  if (totalMs <= 0) return;

  // ★ Щит защищает ровно то время, которое покрывает. Раньше щит,
  //   действовавший хотя бы минуту из всей ночи, отменял ВСЕ атаки.
  const startMs = now - totalMs;
  // ★ Офлайн-симуляция считает ТОЛЬКО вторжения, поэтому здесь годится
  //   и премиум-щит, и щит обороны; события для них не считаются.
  const shieldUntil = Math.max(
    Math.max(0, Number(S.shieldUntil) || 0),
    Math.max(0, Number(S.defenseShieldUntil) || 0)
  );
  const protectedMs = Math.max(0, Math.min(now, shieldUntil) - startMs);
  out.shieldProtected = protectedMs > 0;
  out.defenseShieldProtected = Math.max(0, Number(S.defenseShieldUntil) || 0) > startMs;
  const unprotectedMs = totalMs - Math.min(totalMs, protectedMs);
  if (unprotectedMs < 30 * 1000) { out.invasionAttacks = 0; return; }

  const hours = unprotectedMs / 3600000;
  out.awayHours = Math.round(hours * 100) / 100;
  const level = invasionNeglectLevel(hours);
  out.neglectLevel = level;

  // ★ Чем дольше отсутствие, тем больше волн. Потолок — maxAttacks.
  const intervalH = Math.max(0.25, (Number(cfg.offlineAttackInterval) || 3 * 3600 * 1000) / 3600000);
  let attacks = Math.floor(hours / intervalH);
  if (level > 0) attacks += level * Math.max(0, Number(n.attacksPerLevel) || 0);
  const maxAttacks = Math.max(0, Number(n.maxAttacks) || Number(cfg.offlineAttackMax) || 5);
  attacks = Math.min(maxAttacks, attacks);
  if (attacks <= 0) return;

  const baseShare = Number(cfg.nightLossCapShare) || 0.4;
  const capShare = Math.min(
    Number(n.lossCapShareMax) || 0.8,
    baseShare + level * (Number(n.lossCapSharePerLevel) || 0)
  );
  const caps = {
    dust: (S.dust || 0) * capShare,
    energy: (S.energy || 0) * capShare,
    civ: (S.civLevel || 0) * capShare,
    metals: (S.metalAmount || 0) * capShare,
  };
  // ★ Оборону проверяем на момент каждой волны, а не на момент возврата:
  //   если Автоборона истекла в середине ночи, ранние атаки она ещё отбивала.
  const attackWindowStart = startMs + Math.min(totalMs, protectedMs);
  const attackStepMs = unprotectedMs / attacks;
  let defended = 0, executed = 0, lostDust = 0, lostE = 0, lostC = 0, lostM = 0, disabled = 0, lostFleet = 0, destroyed = 0;
  // ★ Для отчёта: сколько процентов империи снесли вторжения за отсутствие.
  const planetsAtStart = (typeof totalPlanetCount === 'function') ? Math.max(0, Number(totalPlanetCount()) || 0) : 0;
  // ★ Журнал по каждой волне: что за атака, куда, чем кончилась и сколько унесла.
  const waves = [];

  for (let i = 0; i < attacks; i++) {
    const tierKey = rollInvasionTier();
    const tier = cfg.tiers[tierKey] || cfg.tiers.raid || {};
    const attackTime = attackWindowStart + (i + 0.5) * attackStepMs;
    const repel = invasionRepelChance(attackTime);
    if (Math.random() < repel) {
      defended++; executed++;
      waves.push({ ts: attackTime, tierKey: tierKey, tierLabel: tier.label || tierKey, difficulty: Number(tier.difficulty) || 1, outcome: 'repelled', systemIdx: -1 });
      continue;
    }
    const targetIdx = pickOfflineInvasionTarget();
    if (targetIdx < 0) break; // одни Прайм-системы — бить некого
    executed++;
    // ★ Штраф и простой считаем от ВРЕМЕНИ АТАКИ, а не от возвращения в игру:
    //   иначе все волны за ночь «срабатывали» в момент входа и штраф к доходу
    //   висел ещё N часов уже во время активной игры.
    const hit = applyInvasionHit(tierKey, caps, targetIdx, { neglectLevel: level, at: attackTime });
    lostDust += hit.dust; lostE += hit.energy; lostC += hit.civ; lostM += hit.metals;
    disabled += hit.disabled;
    destroyed += Number(hit.destroyed) || 0;
    const fleetLost = applyOfflineFleetLoss(tier);
    lostFleet += fleetLost;
    waves.push({
      ts: attackTime, tierKey: tierKey, tierLabel: hit.tierLabel || tier.label || tierKey,
      difficulty: hit.difficulty || Number(tier.difficulty) || 1, outcome: 'breached',
      systemIdx: targetIdx, dust: hit.dust, energy: hit.energy, civ: hit.civ,
      metals: hit.metals, disabled: hit.disabled, destroyed: hit.destroyed,
      destroyedSystems: hit.destroyedSystems, destroyedShare: hit.destroyedShare, fleetLost: fleetLost,
    });
    caps.dust = Math.max(0, caps.dust - hit.dust);
    caps.energy = Math.max(0, caps.energy - hit.energy);
    caps.civ = Math.max(0, caps.civ - hit.civ);
    caps.metals = Math.max(0, caps.metals - hit.metals);
  }

  // ★ С уровня запустения 2 (≈4 суток) целые системы выпадают из экономики.
  let systemsDamaged = 0;
  if (level >= (Number(n.systemDamageFromLevel) || 2)) {
    const count = Math.min(6, Math.max(1, Math.ceil(level * (Number(n.systemsDamagedPerLevel) || 1))));
    // ★ Системы тоже выводим из строя от времени последней волны, а не от входа.
    const lastWaveAt = attackWindowStart + (attacks - 0.5) * attackStepMs;
    systemsDamaged = applySystemLosses(count, { neglectLevel: level, at: lastWaveAt });
  }

  out.invasionAttacks = executed;
  out.invasionDefended = defended;
  out.invasionLost = disabled;
  out.invasionSystemsDamaged = systemsDamaged;
  out.invasionDrainE = Math.floor(lostE);
  out.invasionDrainC = Math.floor(lostC);
  out.invasionLostDust = Math.floor(lostDust);
  out.invasionLostMetals = Math.floor(lostM);
  out.invasionFleetLost = lostFleet;
  out.invasionWaves = waves;
  out.invasionPlanetsDestroyed = destroyed;
  out.invasionPlanetsShare = planetsAtStart > 0
    ? Math.round((destroyed / planetsAtStart) * 10000) / 100
    : 0;

  // ★ Подробный отчёт в Telegram после возвращения в игру.
  if (executed > 0 && typeof notifyEvent === 'function') {
    const lines = [
      '⏳ Отсутствие: ' + out.awayHours + ' ч',
      '⚔️ Атак: ' + executed + ' · отбито: ' + defended,
      '💸 Потери: ✦ ' + invasionShortNum(lostDust) + ', ⚡ ' + invasionShortNum(lostE) + ', 🧬 ' + (lostC >= 1000 ? invasionShortNum(lostC) : (Math.round(lostC * 100) / 100)) + ', ⚙ ' + invasionShortNum(lostM),
      '🪐 Планет в простое: ' + disabled +
        (destroyed > 0 ? ' · уничтожено: ' + destroyed + ' (' + out.invasionPlanetsShare + '% империи)' : '') +
        (systemsDamaged > 0 ? ' · систем: ' + systemsDamaged : ''),
    ];
    if (lostFleet > 0) lines.push('🚀 Потеряно кораблей флота: ' + lostFleet);
    if (level > 0) lines.push('☠️ Запустение: ур.' + level);
    if (out.shieldProtected) lines.push('🛡 Щит покрыл часть отсутствия.');
    // ★ Разбивка по каждой атаке: система, итог и потери именно этой волны.
    if (waves.length) {
      lines.push('── по атакам ──');
      for (let w = 0; w < waves.length; w++) lines.push(offlineWaveReportLine(waves[w]));
    }
    const reportOpts = { key: 'offline_inv:' + Math.floor(Date.now() / 60000), immediate: true, ignoreCooldown: true };
    if (window.__deferOfflineNotify === true) {
      // ★ Облачная синхронизация ещё не ответила — отчёт мог быть посчитан
      // по устаревшему локальному lastTick (второе устройство). Отправим его
      // только если облако не применилось (см. finishCloudStart в main.js).
      window.__deferredOfflineReport = { title: 'Отчёт о вторжениях за время отсутствия', lines: lines, opts: reportOpts };
    } else {
      notifyEvent('invasion_end', 'Отчёт о вторжениях за время отсутствия', lines, reportOpts);
    }
  }

  // ★ Каждая офлайн-волна — отдельная запись в журнале с результатом и потерями.
  if (waves.length && typeof addEvent === 'function') {
    for (let w = 0; w < waves.length; w++) {
      const wave = waves[w];
      const meta = { source: 'offline', tierKey: wave.tierKey, difficulty: wave.difficulty || 1, outcome: wave.outcome };
      if (wave.systemIdx >= 0) meta.systemIdx = wave.systemIdx;
      if ((Number(wave.dust) || 0) > 0) meta.lostDust = Math.floor(wave.dust);
      if ((Number(wave.energy) || 0) > 0) meta.lostEnergy = Math.floor(wave.energy);
      if ((Number(wave.civ) || 0) > 0) meta.lostCiv = Math.floor(wave.civ * 100) / 100;
      if ((Number(wave.metals) || 0) > 0) meta.lostMetals = Math.floor(wave.metals);
      if ((Number(wave.disabled) || 0) > 0) meta.planetsDisabled = Number(wave.disabled);
      if ((Number(wave.destroyed) || 0) > 0) {
        meta.planetsDestroyed = Number(wave.destroyed);
        if (Number(wave.destroyedSystems) > 0) meta.systemsHit = Number(wave.destroyedSystems);
      }
      if ((Number(wave.fleetLost) || 0) > 0) meta.fleetLost = Number(wave.fleetLost);
      let text;
      if (wave.outcome === 'repelled') {
        text = 'вторжение «' + wave.tierLabel + '» отбито до высадки · потерь нет';
      } else {
        const parts = offlineWaveLossParts(wave);
        text = 'вторжение «' + wave.tierLabel + '» прорвалось · ' +
          (parts.length ? 'украдено: ' + parts.join(', ') : 'потерь ресурсов нет');
      }
      addEvent('invasion_end', text, { meta: meta });
    }
  }

  if ((disabled > 0 || destroyed > 0) && typeof addEvent === 'function') {
    addEvent('invasion_destroy', 'Вторжения: ' + disabled + ' планет(ы) в простое, ' + destroyed + ' уничтожено', { meta: { count: disabled, planetsDestroyed: destroyed, source: 'offline' } });
  }
  if (level > 0 && executed > 0 && typeof addEvent === 'function') {
    addEvent('galaxy_neglect',
      'Галактика в запустении ур.' + level + ': ' + executed + ' атак, ' +
      'повреждено систем: ' + systemsDamaged + ', планет: ' + disabled,
      { meta: { neglectLevel: level, awayHours: out.awayHours, attacks: executed, defended: defended, lostDust: Math.floor(lostDust), lostEnergy: Math.floor(lostE), lostCiv: Math.floor(lostC), lostMetals: Math.floor(lostM), systemsDamaged: systemsDamaged, planetsDisabled: disabled, shieldProtected: !!out.shieldProtected } });
  }
}

// ★ Досылает отложенный отчёт об офлайн-вторжениях, когда стало ясно, что
// облачный сейв не применился (иначе сервер уже посчитал офлайн сам).
window.__flushDeferredOfflineNotify = function () {
  const report = window.__deferredOfflineReport;
  window.__deferredOfflineReport = null;
  if (report && typeof notifyEvent === 'function') {
    notifyEvent('invasion_end', report.title, report.lines, report.opts);
  }
};

// ★ Сколько планет уничтожает прорвавшееся вторжение НА ЭТОЙ СТАДИИ.
//   Малые империи теряют 1–3 планеты (это ощутимо), огромные —
//   долю от всех планет: на 7500 планет потеря трёх ничего не значит.
function invasionDestroySettings(tier, level) {
  const cfg = (INVASION_CFG && INVASION_CFG.planetDestroy) || {};
  if (!cfg || cfg.enabled === false) return null;
  const diff = Math.max(1, Math.min(3, Number(tier && tier.difficulty) || 1));
  const lvl = Math.max(0, Number(level) || 0);
  const baseChance = Number(cfg.chanceByDifficulty && cfg.chanceByDifficulty[diff]) || 0;
  const chance = Math.min(Number(cfg.chanceMax) || 0.95,
    baseChance + lvl * (Number(cfg.chancePerNeglectLevel) || 0));
  const minLeft = Math.max(0, Number(cfg.minPlanetsLeft) || 0);
  const total = (typeof totalPlanetCount === 'function')
    ? Math.max(0, Number(totalPlanetCount()) || 0)
    : 0;
  const baseCount = (Number(cfg.planetsByDifficulty && cfg.planetsByDifficulty[diff]) || 1)
    + lvl * (Number(cfg.extraPerNeglectLevel) || 0);
  // ★ Доля от империи за один прорыв, но не больше perBreachCapShare.
  const share = Math.min(Number(cfg.perBreachCapShare) || 0.04,
    (Number(cfg.shareByDifficulty && cfg.shareByDifficulty[diff]) || 0)
    + lvl * (Number(cfg.sharePerNeglectLevel) || 0));
  // До 20 планет работает только базовый пол: там каждая планета на счету.
  // Дальше включается доля от империи — иначе на тысячах систем урон незаметен.
  const scaled = total >= 20 ? Math.ceil(total * share) : 0;
  const count = Math.min(Number(cfg.maxPlanetsPerHit) || 5000, baseCount + scaled);
  return { chance: chance, count: count, minLeft: minLeft, total: total, share: share };
}

// Все системы, где можно уничтожать планеты (кроме Прайм).
function invasionDestroySystems() {
  const list = [];
  const active = Number(S.activeSystemIdx) || 0;
  if (Array.isArray(S.planets)) list.push({ idx: active, planets: S.planets, sys: null });
  const others = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  for (let i = 0; i < others.length; i++) {
    if (i === active) continue;
    const sys = others[i];
    if (sys && Array.isArray(sys.planets)) list.push({ idx: i, planets: sys.planets, sys: sys });
  }
  return list.filter(function (s) {
    if (!Array.isArray(s.planets)) return false;
    // Прайм-системы неприкосновенны. Флаги проверяем и напрямую:
    // в серверном sandbox prime.js может быть не загружен.
    if (s.sys && (s.sys.isPrime === true || s.sys.primeData || s.sys.primeSystem)) return false;
    if (!s.sys && S.primeSystem) return false;
    if (typeof isPrimeTargetIdx === 'function' && isPrimeTargetIdx(s.idx)) return false;
    return true;
  });
}

// ★ Уничтожает count планет по ВСЕЙ империи: сначала в атакованной системе,
//   потом равномерно по остальным. Ни одна система не опускается ниже minLeft.
//   Возвращает список { planet, systemIdx }.
function destroyPlanetsAcrossEmpire(count, opts) {
  opts = opts || {};
  const cfg = (INVASION_CFG && INVASION_CFG.planetDestroy) || {};
  const minLeft = Math.max(0, Number(cfg.minPlanetsLeft) || 0);
  let budget = Math.max(0, Math.floor(Number(count) || 0));
  if (budget <= 0) return [];

  // ★ Суточный потолок: обычно 10% империи, до 30% при запустении.
  //   Иначе серия из десятков волн стирала бы империю в ноль.
  const now = Date.now();
  const dayIdx = (typeof serverDayIndex === 'function')
    ? serverDayIndex(now)
    : Math.floor(now / 86400000);
  if (Number(S.planetLossDay) !== dayIdx) {
    S.planetLossDay = dayIdx;
    S.planetLossCount = 0;
  }
  const total = (typeof totalPlanetCount === 'function')
    ? Math.max(0, Number(totalPlanetCount()) || 0)
    : 0;
  const lvl = Math.max(0, Number(opts.level) || 0);
  const capBase = Math.max(0, Number(cfg.dailyCapShareBase) || 0.10);
  const capPerLvl = Math.max(0, Number(cfg.dailyCapSharePerNeglectLevel) || 0.04);
  const capMax = Math.max(capBase, Number(cfg.dailyCapShareMax) || 0.30);
  const dailyCapShare = Math.min(1, Math.min(capMax, capBase + lvl * capPerLvl));
  // Для крошечных империй не получается «10%» — но хотя бы одна планета.
  const dailyCap = Math.max(1, Math.ceil(total * dailyCapShare));
  budget = Math.min(budget, Math.max(0, dailyCap - (Number(S.planetLossCount) || 0)));
  if (budget <= 0) return [];

  const systems = invasionDestroySystems().filter(function (s) {
    return s.planets.length > minLeft;
  });
  const destroyed = [];
  const preferIdx = Number(opts.systemIdx);
  const prefer = systems.find(function (s) { return s.idx === preferIdx; });

  const takeFrom = function (sys) {
    if (!sys || sys.planets.length <= minLeft) return false;
    const pool = sys.planets.filter(function (p) { return p && !p.forming; });
    if (!pool.length) return false;
    const planet = pool[Math.floor(Math.random() * pool.length)];
    const at = sys.planets.indexOf(planet);
    if (at < 0) return false;
    sys.planets.splice(at, 1);
    destroyed.push({ planet: planet, systemIdx: sys.idx });
    budget--;
    return true;
  };

  // Планета, по которой пришёлся удар, — первой.
  if (opts.planet && prefer) {
    const at = prefer.planets.indexOf(opts.planet);
    if (at >= 0 && prefer.planets.length - 1 >= minLeft) {
      destroyed.push({ planet: prefer.planets.splice(at, 1)[0], systemIdx: prefer.idx });
      budget--;
    }
  }
  // ★ Атакованную систему не стираем целиком: на большой империи в ней
  //   должна остаться жизнь, а остальной урон идёт по другим системам.
  //   Если же разносить некуда (одна система) — добиваем её.
  let preferQuota = 0;
  if (prefer) {
    let otherCapacity = 0;
    for (let i = 0; i < systems.length; i++) {
      const s = systems[i];
      if (s === prefer) continue;
      otherCapacity += Math.max(0, s.planets.length - minLeft);
    }
    const preferCapacity = Math.max(0, prefer.planets.length - minLeft);
    preferQuota = Math.min(preferCapacity,
      Math.max(0, budget - otherCapacity),
      Math.max(1, Math.ceil(budget * 0.25)));
  }
  while (budget > 0 && preferQuota > 0 && prefer && prefer.planets.length > minLeft) {
    if (!takeFrom(prefer)) break;
    preferQuota--;
  }
  // Остаток — по всей империи. Пул систем поддерживаем и сокращаем на месте,
  // чтобы уничтожение тысяч планет не было O(планеты × системы).
  const spread = systems.filter(function (s) {
    return s !== prefer && s.planets.length > minLeft;
  });
  while (budget > 0 && spread.length > 0) {
    const i = Math.floor(Math.random() * spread.length);
    const sys = spread[i];
    if (!takeFrom(sys)) {
      spread[i] = spread[spread.length - 1];
      spread.pop();
      continue;
    }
    if (sys.planets.length <= minLeft) {
      spread[i] = spread[spread.length - 1];
      spread.pop();
    }
  }
  // Если осталось место только в атакованной системе — добиваем её.
  while (budget > 0 && prefer && prefer.planets.length > minLeft) {
    if (!takeFrom(prefer)) break;
  }

  if (destroyed.length > 0) {
    S.planetLossCount = (Number(S.planetLossCount) || 0) + destroyed.length;
    if (!S.stats) S.stats = {};
    S.stats.planetsLost = (Number(S.stats.planetsLost) || 0) + destroyed.length;
  }
  return destroyed;
}
window.invasionDestroySettings = invasionDestroySettings;
window.destroyPlanetsAcrossEmpire = destroyPlanetsAcrossEmpire;

// ★ Наносит урон одного удачного вторжения. Возвращает фактический урон.
// targetIdx — по какой системе бьёт; opts.neglectLevel усиливает удар.
// targetIdx — по какой системе бьёт; opts.neglectLevel усиливает удар.
function applyInvasionHit(tierKey, caps, targetIdx, opts) {
  opts = opts || {};
  const cfg = INVASION_CFG;
  const n = (cfg && cfg.neglect) || {};
  const tier = cfg.tiers[tierKey] || cfg.tiers.raid;
  const out = { dust: 0, energy: 0, civ: 0, metals: 0, disabled: 0, destroyed: 0, difficulty: Math.max(1, Math.min(3, Number(tier.difficulty) || 1)), tierLabel: tier.label || tierKey };
  const level = Math.max(0, Number(opts.neglectLevel) || 0);
  const target = (typeof targetIdx === 'number' && isFinite(targetIdx))
    ? targetIdx
    : (Number(S.activeSystemIdx) || 0);

  // ★ Прайм-система неприкосновенна. Проверяем ИМЕННО цель, а не активную
  //   систему: иначе Прайм на экране защищал вообще все колонии игрока.
  if (isPrimeTargetIdx(target)) return out;

  // ★ opts.at — момент самой атаки (для офлайн-волн). По умолчанию сейчас:
  //   штраф и простой не должны начинаться с момента возвращения в игру.
  const now = Number(opts.at) || Date.now();
  let minutes = Math.max(0, Number(tier.theftMin) || 0);
  if (level > 0) {
    minutes = Math.min(
      Number(n.theftMinutesCap) || 180,
      minutes + level * (Number(n.theftMinutesPerLevel) || 0)
    );
  }
  const capD = caps ? Math.max(0, caps.dust) : Infinity;
  const capEn = caps ? Math.max(0, caps.energy) : Infinity;
  const capCi = caps ? Math.max(0, caps.civ) : Infinity;
  const capMe = caps ? Math.max(0, caps.metals) : Infinity;

  // 1) кража «минут экономики» из каждого пула
  const stealD = Math.min(S.dust || 0, capD, dustPerSec() * minutes * 60);
  if (stealD > 0) { S.dust -= stealD; out.dust = stealD; }
  const eps = energyPerSec();
  if (eps > 0) {
    const stealE = Math.min(S.energy || 0, capEn, eps * minutes * 60);
    if (stealE > 0) { S.energy -= stealE; out.energy = stealE; }
  }
  const cps = civPerSec();
  if (cps > 0) {
    const stealC = Math.min(S.civLevel || 0, capCi, cps * minutes * 60);
    if (stealC > 0) { S.civLevel -= stealC; out.civ = stealC; }
  }
  const mps = metalsPerSec();
  if (mps > 0) {
    const stealM = Math.min(S.metalAmount || 0, capMe, mps * minutes * 60);
    if (stealM > 0) { S.metalAmount -= stealM; out.metals = stealM; }
  }

  // 2) «оккупация»: штраф к доходу на N часов (стек до debuffStackCap)
  const pct = (Number(tier.debuffPct) || 0) + level * (Number(n.debuffPctPerLevel) || 0);
  const durH = Math.min(
    Number(n.debuffHoursMax) || 12,
    (Number(tier.debuffHours) || 0) + level * (Number(n.debuffHoursPerLevel) || 0)
  );
  if (pct > 0 && durH > 0) {
    const cur = (S.invasionDebuff && S.invasionDebuff.until > now) ? Number(S.invasionDebuff.pct) || 0 : 0;
    S.invasionDebuff = {
      pct: Math.min(cfg.debuffStackCap || 0.8, cur + pct),
      until: Math.max((S.invasionDebuff && S.invasionDebuff.until) || 0, now + durH * 3600 * 1000),
    };
  }

  // 3) планеты ИМЕННО атакованной системы: часть уничтожается, остальные простаивают
  const activeIdx = Number(S.activeSystemIdx) || 0;
  let planets;
  if (target === activeIdx) {
    planets = S.planets || [];
  } else {
    const targetSys = (Array.isArray(S.otherSystems)) ? S.otherSystems[target] : null;
    // ★ Не роняем урон на активную систему, если цель почему-то исчезла.
    if (!targetSys || !Array.isArray(targetSys.planets)) return out;
    planets = targetSys.planets;
  }

  // ★ ВТОРЖЕНИЕ УНИЧТОЖАЕТ ПЛАНЕТЫ С МАСШТАБОМ ОТ ИМПЕРИИ.
  //   На стадии планет — 1–3 штуки (ощутимо), на тысячах систем —
  //   доля от всех планет, разнесённая по разным системам.
  const destroyPlan = invasionDestroySettings(tier, level);
  if (destroyPlan && Math.random() < destroyPlan.chance) {
    const doomed = destroyPlanetsAcrossEmpire(destroyPlan.count, { systemIdx: target, level: level });
    if (doomed.length > 0) {
      const totalNow = (typeof totalPlanetCount === 'function') ? Math.max(0, Number(totalPlanetCount()) || 0) : 0;
      const totalBefore = totalNow + doomed.length;
      const sharePct = totalBefore > 0 ? (doomed.length / totalBefore) * 100 : 0;
      out.destroyed = doomed.length;
      out.destroyedSystems = new Set(doomed.map(function (d) { return d.systemIdx; })).size;
      out.destroyedShare = Math.round(sharePct * 100) / 100;
      if (typeof addEvent === 'function') {
        const pctLabel = sharePct >= 10 ? String(Math.round(sharePct)) : sharePct.toFixed(1);
        addEvent('invasion_destroy',
          'Вторжение уничтожило планет: ' + doomed.length + ' (' + pctLabel + '% империи) в ' + out.destroyedSystems + ' системах',
          { meta: { systemIdx: target, tierKey: tierKey, planetsDestroyed: doomed.length, systemsHit: out.destroyedSystems, sharePct: out.destroyedShare, source: 'offline' } });
      }
    }
  }

  const alive = planets.filter(function(p) { return p && !p.forming && !(p.disabledUntil > now); });
  const want = (Number(tier.disablePlanets) || 0) + level * (Number(n.planetDisablePerLevel) || 0);
  const canDisable = Math.max(0, Math.min(want, planets.length - 1));
  const disableHours = Math.min(24, (Number(tier.disableHours) || 2) + level * 2);
  for (let i = 0; i < canDisable && alive.length > 0; i++) {
    const idx = Math.floor(Math.random() * alive.length);
    const victim = alive.splice(idx, 1)[0];
    victim.disabledUntil = now + disableHours * 3600 * 1000;
    out.disabled++;
  }
  return out;
}
window.applyInvasionHit = applyInvasionHit;

// ★ Системы не удаляются: вторжение выводит их из строя на время.
// opts.neglectLevel задаёт длительность простоя; старый вызов applySystemLosses(n)
// продолжает работать и даёт базовые 2 часа.
function applySystemLosses(count, opts) {
  opts = opts || {};
  const n = (INVASION_CFG && INVASION_CFG.neglect) || {};
  const level = Math.max(0, Number(opts.neglectLevel) || 0);
  const hours = Math.min(
    Number(n.systemDamageHoursMax) || 24,
    (Number(n.systemDamageHoursBase) || 2) + level * (Number(n.systemDamageHoursPerLevel) || 0)
  );
  // ★ opts.at — время атаки; при отсутствии аргумента — текущий момент.
  const now = Number(opts.at) || Date.now();
  const until = now + hours * 3600 * 1000;
  const active = Number(S.activeSystemIdx) || 0;
  const list = Array.isArray(S.otherSystems) ? S.otherSystems : [];
  let damaged = 0;
  for (let i = 0; i < list.length && damaged < count; i++) {
    if (i === active) continue;
    const sys = list[i];
    if (!sys || !Array.isArray(sys.planets) || sys.planets.length === 0) continue;
    if (sys.damagedUntil > now) continue;
    // ★ Прайм-системы не повреждаются вторжениями
    if (typeof isPrimeSystemData === 'function' && isPrimeSystemData(sys)) continue;
    sys.damagedUntil = until;
    damaged++;
  }
  if (damaged > 0 && typeof addEvent === 'function') {
    addEvent('invasion_destroy', 'Вторжения повредили ' + damaged + ' систем(ы) на ' + hours + ' ч', { meta: { count: damaged, hours: hours, source: 'offline' } });
  }
  return damaged;
}
window.applySystemLosses = applySystemLosses;

// ─── Экспорт ────────────────────────────────────────────────────
window.starMult = starMult;
window.systemTypeMult = systemTypeMult;
window.systemMult = systemMult;
window.gammaMult = gammaMult;
window.galaxyMult = galaxyMult;
window.planetRate = planetRate;
window.metalsPerSec = metalsPerSec;
window.dustPerSec = dustPerSec;
window.clickGain = clickGain;
window.civPlanetCount = civPlanetCount;
window.energyPerSec = energyPerSec;
window.planetCost = planetCost;
window.systemCost = systemCost;
window.nextSystemCostIndex = nextSystemCostIndex;
window.syncSystemCostFloor = syncSystemCostFloor;
window.bumpSystemCostFloor = bumpSystemCostFloor;
window.currentGoal = currentGoal;
window.applyOfflineProgress = applyOfflineProgress;
window.handleCanvasClick = handleCanvasClick;
window.tickCiv = tickCiv;
window.getResourceCap = getResourceCap;
