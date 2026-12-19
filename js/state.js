// ═══════════════════════════════════════════════════════════════
//  STATE.JS — Центральное состояние игры и сохранение
// ═══════════════════════════════════════════════════════════════

const S = {
  // ─── Фазы и прогресс ───
  stage: 'cloud',
  tutorialStep: 0, // Обучалка: 0 — выключена, 1-5 — шаги
  tutorialDone: false, // Прошёл ли игрок обучение (не показываем повторно)
  // ★ Новое поэтапное обучение (js/tutorial.js): прогресс по шагам.
  //   done — карта пройденных шагов, off — пауза, isNew — первый запуск.
  tut: { v: 2, done: {}, off: false, isNew: false, migrated: 0 },
  activeEvent: null, // legacy: старые глобальные события (мигрируют при загрузке)
  lastEventAt: 0, // legacy
  lastRandomEvent: 0, // legacy
  activeRandomEvent: null, // текущее интерактивное событие (босс/тапы/выбор)
  activeWorldEvents: [], // активные daily/weekly модификаторы
  lastDailyEventDay: 0, // индекс дня последнего ежедневного события
  lastWeeklyEventWeek: 0, // индекс недели последнего еженедельного события
  weeklyEventPlan: null, // { week, dayOffset, eventId }
  worldTickAt: 0, // ★ серверный «живой мир»: до какого момента время уже прожито
  worldAttackAccumSec: 0, // ★ накопленное время до следующей волны вторжений
  phaseProgress: { cloud: 0, condense: 0, protostar: 0 },
  lastIgnitionQuality: 0.5,
  protostarHeat: 0,
  assemblyCooldownUntil: 0, // Защита от спама сборки планет
  evolutionPopupSuspended: false,
  // ─── Ресурсы ───
  dust: 0, dustTotal: 0,
  energy: 0, civLevel: 0,
  metalAmount: 0,
  fleet: { dreadnought: 0 }, // Верфь: купленные корабли (только дредноуты)
  fleetActive: false, // Флот включён в бой (нужна активная Автоборона ур.5)
  storageLevels: { dust: 1, energy: 1, civ: 1 },
  storageProgress: { dust: 0, energy: 0, civ: 0 },
  boosters: { incomeUntil: 0 }, // Временный бустер x2
  boosterDay: 0, // индекс дня последней покупки бустера за металл
  // ★ Инвентарь сундуков: выданные через админку/поддержку сундуки,
  //   которые игрок открывает сам. Элемент:
  //   { id, rewardKey, source: 'admin'|'purchase', grantedAt, opened, openedAt? }
  //   rewardKey фиксируется в момент выдачи, а награда применяется
  //   только при открытии (см. js/premium.js → openInventoryChest).
  chestInventory: [],
  // ─── Ежедневные награды ───
  // ★ lastClaimedDay — номер ЕДИНОГО игрового дня (serverDayIndex), в который
  //   забрали награду. Именно он решает «можно ли забрать»: rolling 24 часа
  //   от локального Date.now() рассинхронизировал устройства и позволял
  //   забирать несколько дней подряд. lastClaimed оставлен для совместимости.
  dailyReward: { day: 0, lastClaimed: 0, lastClaimedDay: 0 },
  firstNightShieldUsed: false,
  // ─── Звезда и Системы ───
  starType: null, 
  systemType: null,
  systemName: 'Родная',  playerName: '',
  planets: [],
  otherSystems: [],
  activeSystemIdx: 0,
  // ★ Время, до которого текущая система выведена из строя вторжением.
  //   Без отдельного поля урон исчезал при входе в повреждённую систему.
  activeSystemDamagedUntil: 0,
  systems: 1,
  totalSystemsCreated: 1,
  systemIncomeBonus: 0,
  systemShopProgress: { dust: 0, energy: 0, civ: 0 },
  // ★ Сколько систем выбрано ползунком в магазине (1..N по пыли).
  systemShopBatch: 1,
  // ★ Снимок цен покупки системы: фиксируется на время покупки, чтобы
  //   вливание цивилизации не меняло цену энергии посреди прогресса.
  systemShopCost: null,
  // ★ Монотонный индекс цены системы: не сбрасывается престижем, чтобы
  //   после Вспышки цена новой системы не откатывалась к ранним значениям.
  systemCostFloor: 0,
  
  // ─── Прайм-система ───
  primeSystem: null,
  primeLastHealedAt: 0,
  primeDebuffUntil: 0,  // до этого времени доход Прайм-системы −50%
  primeCandidates: [],

  // ─── Ночной режим и защита ───
  nightConfig: { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 },
  nightDefenseLevel: 0,
  nightDefenseExpiresAt: 0,
  // ★ Метка оплаты текущего срока обороны: с неё считается возврат 70%
  //   при ручном ВЫКЛ. defenseStateAt — «кто свежее» для сверки с облаком.
  defensePaidMetal: 0,
  defenseTermSource: '',
  defenseStateAt: 0,
  shieldUntil: 0,
  // ★ Щит Активной обороны: только против ВТОРЖЕНИЙ (премиум-щит выше
  //   закрывает и вторжения, и мировые события).
  defenseShieldUntil: 0,
  // ★ Серия отбитий: защита платит лутом, серия даёт бесплатный щит.
  defenseStreak: 0,
  defenseStreakBest: 0,
  defenseStreakLastAt: 0,
  // ★ Пороги серии (3/6/9) — РАЗОВЫЕ награды: повторно щит не выдают.
  defenseMilestones: {},
  offlineAttacksDone: 0,
  trophyContracts: [],
  activeTrophyEffects: [],

  // ─── Камера ───
  panX: 0, panY: 0, zoom: 1.0, rotation: 0,
  viewMode: 'normal', tiltX: 0, tiltY: 0,

  // ─── Вторжения ───
  invasions: [], lastInvasionCheck: 0,
  explosions: [],
  // ─── Престиж ───
  prestigeLevel: 0,
  // ★ Устаревшие поля догоняющих Вспышек: всегда 0, нужны только для
  //   чтения старых сейвов (миграция в loadGame).
  prestigeCatchupMilestone: 0,
  prestigeCatchupCount: 0,
  // ★ Сид раскладки галактики: новый после каждой Вспышки.
  galaxySeed: 1,
  // ★ Требование-пол после последней Вспышки: следующий престиж не может
  //   требовать меньше, чем империя была на момент Вспышки (с запасом).
  prestigeRequirementFloor: 0,
  galaxies: 1,
  galaxyForm: 'spiral',
  galaxyMultiplier: 1,
  achievements: [],
  // ─── LOD галактики и Сингулярности ───
  galaxyZoomLevel: 4,
  galaxyFocus: null,
  galaxyManualLod: false,
  singularities: 0,
  cosmicTrail: null,

  // ─── Достижения и Ежедневки ───
  unlockedAch: {},
  primeParts: 0,   // куски Прайм-системы за достижения (5 = 1 система)
  primeCrafts: 0,  // сколько Прайм-систем собрано за достижения (макс 2)
  stats: { comets: 0, expeditions: 0, invasionsDefeated: 0, clicks: 0, planets: 0, dailyClaims: 0 },
  dailyProgress: {},
  dailyClaimed: {},
  dailyBonusClaimed: false,
  dailyDayIndex: 0,
  lastDailyReset: 0,
  // ★ Уничтожение планет за игровые сутки (потолок 30% империи).
  planetLossDay: 0,
  planetLossCount: 0,
  dailyQuests: null,   // план ежедневных заданий на день (цели от стадии)
  dailyQuestsDay: 0,

  // ─── Вспомогательные таймеры ───
  lastTick: Date.now(),
  eventTimer: 0, collisionTimer: 0,
  gammaDebuff: 0, gasDensity: 1,
  activeMinigame: null,

  // ─── Лор и Журнал ───
  seenLore: [],
  seenMinigame: {},
  eventLog: [],
  eventLogUnread: 0,

  // ─── Античит и Сессия ───
  anticheat: { flags: 0, reasons: [], ts: 0, prestiges: [] },
  sessionStart: Date.now(),

  // ─── Настройки и Визуал ───
  settings: { brightness: 1.0, sound: true, pushEnabled: true },
  vis: { collapse: 0, macroMergeAnims: {} },
};

const SAVE_KEY = 'accretion_v17';
let isResetting = false;

// ═══════════════════════════════════════════════════════════════
//  СБРОС ЗНАЧЕНИЙ (используется при престиже и перезапуске)
// ═══════════════════════════════════════════════════════════════
function resetStateValues() {
  S.dailyReward = { day: 0, lastClaimed: 0, lastClaimedDay: 0 };
  S.firstNightShieldUsed = false;
  S.stage = 'cloud';
  S.activeEvent = null;
  S.lastEventAt = 0;
  S.lastRandomEvent = 0;
  S.activeRandomEvent = null;
  S.activeWorldEvents = [];
  S.lastDailyEventDay = 0;
  S.lastWeeklyEventWeek = 0;
  S.weeklyEventPlan = null;
  S.worldTickAt = 0;
  S.worldAttackAccumSec = 0;
  S.phaseProgress = { cloud: 0, condense: 0, protostar: 0 };
  S.lastIgnitionQuality = 0.5;
  S.protostarHeat = 0;
  S.assemblyCooldownUntil = 0;
  S.evolutionPopupSuspended = false;
  S.dust = 0; S.dustTotal = 0;
  S.energy = 0; S.civLevel = 0; S.metalAmount = 0;
  S.fleet = { dreadnought: 0 };
  S.fleetActive = false;
  S.storageLevels = { dust: 1, energy: 1, civ: 1 };
  S.storageProgress = { dust: 0, energy: 0, civ: 0 };
  S.boosters = { incomeUntil: 0 };
  S.invasionDebuff = { pct: 0, until: 0 };
  S.invasionWaveApplied = null;

  S.starType = null; S.systemType = null;
  S.planets = [];
  S.systemName = 'Родная';
  S.otherSystems = []; S.activeSystemIdx = 0; S.activeSystemDamagedUntil = 0;
  S.systems = 1; S.totalSystemsCreated = 1;
  S.systemIncomeBonus = 0;
  S.systemShopProgress = { dust: 0, energy: 0, civ: 0 };
  S.systemShopBatch = 1;
  S.systemShopCost = null;
  S.systemCostFloor = 0;
  
  S.primeSystem = null;
  S.primeLastHealedAt = 0;
  S.primeDebuffUntil = 0;
  S.primeCandidates = [];

  S.nightConfig = { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 };
  S.nightDefenseLevel = 0;
  S.nightDefenseExpiresAt = 0;
  S.defensePaidMetal = 0;
  S.defenseTermSource = '';
  S.defenseStateAt = 0;
  S.shieldUntil = 0;
  S.defenseShieldUntil = 0;
  S.offlineAttacksDone = 0;
  S.trophyContracts = [];
  S.activeTrophyEffects = [];

  S.panX = 0; S.panY = 0; S.zoom = 1.0; S.rotation = 0;
  S.viewMode = 'normal'; S.tiltX = 0; S.tiltY = 0;

  S.invasions = []; S.lastInvasionCheck = 0;
  S.explosions = [];
  S.prestigeLevel = 0; S.galaxies = 1; S.galaxyForm = 'spiral';
  S.galaxySeed = Math.floor(Math.random() * 1e9) + 1;
  S.prestigeCatchupMilestone = 0; S.prestigeCatchupCount = 0;
  S.galaxyMultiplier = 1; S.achievements = [];
  S.galaxyZoomLevel = 4; S.galaxyFocus = null; S.galaxyManualLod = false; S.singularities = 0; S.cosmicTrail = null;

  S.unlockedAch = {};
  S.primeParts = 0;
  S.primeCrafts = 0;
  S.stats = { comets: 0, expeditions: 0, invasionsDefeated: 0, clicks: 0, planets: 0, dailyClaims: 0 };
  S.dailyProgress = {};
  S.dailyClaimed = {};
  S.dailyBonusClaimed = false;
  S.dailyDayIndex = 0;
  S.lastDailyReset = 0;
  S.dailyQuests = null;
  S.planetLossDay = 0;
  S.planetLossCount = 0;
  S.dailyQuestsDay = 0;

  S.seenLore = [];
  S.seenMinigame = {};
  S.eventLog = [];
  S.eventLogUnread = 0;

  S.anticheat = { flags: 0, reasons: [], ts: 0, prestiges: [] };
  S.sessionStart = Date.now();

  S.lastTick = Date.now();
  S.eventTimer = 0; S.collisionTimer = 0; S.gammaDebuff = 0;
  S.gasDensity = 1;
  // ★ Полный сброс прогресса сжигает и инвентарь сундуков. Вспышка
  //   сверхновой его НЕ сбрасывает: это предметы за донат (см. prestige.js).
  S.chestInventory = [];
  S.activeMinigame = null;
  S.settings = { brightness: 1.0, sound: true, pushEnabled: true };
  S.vis = { collapse: 0, macroMergeAnims: {} };

  // Синхронизация с missions.js
  if (typeof MISS !== 'undefined') {
    MISS.comets = []; MISS.expeditions = [];
    MISS.lastCometAt = 0; MISS.lastExpeditionAt = 0;
  }
}

// ★ Нормализация инвентаря сундуков при загрузке сейва.
//   Причины: старые сейвы без поля, ручная правка админкой, повреждённый
//   HTML localStorage. Ключ награды обязан быть из PRIME_OBJECTS, а
//   открытые записи сохраняем как «архив»: по ним облачная сверка
//   отличает уже открытый сундук от нового и не даёт дубль награды.
const CHEST_INVENTORY_LIMIT = 100;
const CHEST_SOURCES = { admin: 1, purchase: 1, support: 1 };

function normalizeChestInventory(list) {
  if (!Array.isArray(list)) return [];
  const known = (typeof PRIME_OBJECTS !== 'undefined' && PRIME_OBJECTS) ? PRIME_OBJECTS : null;
  const seen = Object.create(null);
  const out = [];
  for (let i = 0; i < list.length && out.length < CHEST_INVENTORY_LIMIT; i++) {
    const e = list[i];
    if (!e || typeof e !== 'object') continue;
    const rewardKey = String(e.rewardKey || '');
    if (known && !known[rewardKey]) continue;
    if (!known && !rewardKey) continue;
    let id = String(e.id || '');
    if (!id || id.length > 64) id = 'ch_' + (Number(e.grantedAt) || Date.now()) + '_' + i;
    if (seen[id]) id = id + '_' + i;
    seen[id] = 1;
    let openedAt = Number(e.openedAt);
    if (!isFinite(openedAt) || openedAt < 0) openedAt = 0;
    let grantedAt = Number(e.grantedAt);
    if (!isFinite(grantedAt) || grantedAt < 0) grantedAt = Date.now();
    const source = String(e.source || 'admin');
    out.push({
      id: id,
      rewardKey: rewardKey,
      source: CHEST_SOURCES[source] ? source : 'admin',
      grantedAt: grantedAt,
      opened: !!e.opened,
      openedAt: openedAt,
    });
  }
  return out;
}
window.normalizeChestInventory = normalizeChestInventory;

// ═══════════════════════════════════════════════════════════════
//  ПРАЙМ-СИСТЕМЫ: ИДЕНТИФИКАЦИЯ И ЗАЩИТА
//
//  Прайм-система определяется по флагу isPrime ИЛИ по наличию primeData.
//  Это лечит старые сейвы, где флаг мог не сохраниться, и даёт единый
//  способ проверки для престижа, вторжений и UI.
// ═══════════════════════════════════════════════════════════════
function primeDataOfSystem(sys) {
  if (!sys) return null;
  return sys.primeData || sys.primeSystem || null;
}

function isPrimeSystemData(sys) {
  if (!sys) return false;
  return !!(sys.isPrime || primeDataOfSystem(sys));
}

// Прайм-система по индексу otherSystems. Для активной системы источник
// истины — S.primeSystem (данные в otherSystems могут быть ещё не синхронизированы).
function isPrimeSystemAt(idx) {
  const list = (S && Array.isArray(S.otherSystems)) ? S.otherSystems : [];
  if (idx === S.activeSystemIdx) return !!(S.primeSystem || isPrimeSystemData(list[idx]));
  return isPrimeSystemData(list[idx]);
}

// Лучший бонус кротовой норы среди ВСЕХ прайм-систем (для престижа).
function bestPrimeWormholePct() {
  const pcts = { wormhole: 0.2, wormhole2: 0.3, wormhole3: 0.5 };
  let best = 0;
  function consider(data) {
    if (!data) return;
    const pct = pcts[data.objectKey] || 0;
    if (pct > best) best = pct;
  }
  if (S && S.primeSystem) consider(S.primeSystem);
  const list = (S && Array.isArray(S.otherSystems)) ? S.otherSystems : [];
  for (let i = 0; i < list.length; i++) {
    const sys = list[i];
    if (!sys) continue;
    if (i === S.activeSystemIdx && S.primeSystem) continue; // уже учли выше
    consider(primeDataOfSystem(sys));
  }
  return best;
}

// Помечает систему как Прайм, не теряя остальные поля.
function markPrimeSystem(sys, data) {
  if (!sys) return sys;
  sys.isPrime = true;
  if (data) sys.primeData = data;
  return sys;
}

window.primeDataOfSystem = primeDataOfSystem;
window.isPrimeSystemData = isPrimeSystemData;
window.isPrimeSystemAt = isPrimeSystemAt;
window.bestPrimeWormholePct = bestPrimeWormholePct;
window.markPrimeSystem = markPrimeSystem;

// ─── Щит: единая проверка для вторжений, событий и UI ──────────
function isShieldActive(now) {
  const t = Number(now);
  const ts = (isFinite(t) && t > 0) ? t : Date.now();
  return !!(S && Number(S.shieldUntil) > ts);
}
window.isShieldActive = isShieldActive;

// ★ Щит обороны: действует ТОЛЬКО против вторжений, события мира его
//   не видят — их закрывает только премиум-щит за звёзды.
function isDefenseShieldActive(now) {
  const t = Number(now);
  const ts = (isFinite(t) && t > 0) ? t : Date.now();
  return !!(S && Number(S.defenseShieldUntil) > ts);
}
window.isDefenseShieldActive = isDefenseShieldActive;

// ═══════════════════════════════════════════════════════════════
//  ПЕРЕКЛЮЧЕНИЕ СИСТЕМ (с сохранением Прайм-объектов)
// ═══════════════════════════════════════════════════════════════
function switchToSystem(idx) {
  if (idx === S.activeSystemIdx) return false;
  if (idx < 0) return false;

  // ★ Пока формируется РОДНАЯ система, другие системы не открываем: все
  //   квесты и цели привязаны к родной, даже если игрок уже получил Прайм.
  const FORMATION_STAGES = { cloud: 1, condense: 1, protostar: 1, firstPlanet: 1 };
  // Во время Вспышки стадия на миг возвращается к 'cloud' — не мешаем престижу.
  const prestigeAnim = !!(window.__prestigeInProgress || (S.vis && S.vis.prestigeAnim));
  if (idx !== 0 && !prestigeAnim && FORMATION_STAGES[S.stage]) {
    if (typeof toast === 'function') {
      toast('Сначала родная система', 'Квесты идут в родной системе — переключение откроется на фазе «Система»');
    }
    return false;
  }

  const currentData = {
    name: S.systemName,
    starType: S.starType,
    systemType: S.systemType,
    planets: S.planets || [],
    incomeBonus: S.systemIncomeBonus || 0,
    isPrime: !!S.primeSystem,
    primeData: S.primeSystem || null,
    damagedUntil: Number(S.activeSystemDamagedUntil) || 0
  };

  // Возврат на родную
  if (idx === 0) {
    const home = S.otherSystems[0];
    if (!home) return false;
    if (S.activeSystemIdx > 0) S.otherSystems[S.activeSystemIdx] = currentData;
    S.otherSystems[0] = null;
    S.systemName = home.name;
    S.starType = home.starType;
    S.systemType = home.systemType;
    S.planets = home.planets;
    S.systemIncomeBonus = home.incomeBonus || 0;
    S.primeSystem = home.isPrime ? home.primeData : null;
    if (S.primeSystem && typeof primeEffectText === 'function' && typeof toast === 'function') {
      const homeEffect = primeEffectText(S.primeSystem.objectKey);
      if (homeEffect) toast('👑 ' + (S.primeSystem.objectName || 'Прайм-объект'), homeEffect);
    }
    S.activeSystemDamagedUntil = Number(home.damagedUntil) || 0;
    S.activeSystemIdx = 0;
    S.panX = 0; S.panY = 0; S.zoom = 1; S.rotation = 0; S.tiltX = 0; S.tiltY = 0;
    if (typeof updateSystemSwitcher === 'function') updateSystemSwitcher();
    if (typeof updateUI === 'function') updateUI();
    return true;
  }

  // Переход на другую
  const target = S.otherSystems[idx];
  if (!target) return false;

  if (S.activeSystemIdx === 0) S.otherSystems[0] = currentData;
  else S.otherSystems[S.activeSystemIdx] = currentData;

  S.systemName = target.name;
  S.starType = target.starType;
  S.systemType = target.systemType;
  S.planets = target.planets || [];
  S.systemIncomeBonus = target.incomeBonus || 0;
  S.primeSystem = target.isPrime ? target.primeData : null;
  S.activeSystemDamagedUntil = Number(target.damagedUntil) || 0;
  S.activeSystemIdx = idx;
  // ★ При переходе в Прайм-систему напоминаем, что даёт её объект:
  //   раньше бонус было никак не узнать из игры.
  if (S.primeSystem && typeof primeEffectText === 'function' && typeof toast === 'function') {
    const effect = primeEffectText(S.primeSystem.objectKey);
    if (effect) toast('👑 ' + (S.primeSystem.objectName || 'Прайм-объект'), effect);
  }
  S.panX = 0; S.panY = 0; S.zoom = 1; S.rotation = 0; S.tiltX = 0; S.tiltY = 0;
  if (typeof updateSystemSwitcher === 'function') updateSystemSwitcher();
  if (typeof updateUI === 'function') updateUI();
  return true;
}

// ═══════════════════════════════════════════════════════════════
//  СОХРАНЕНИЕ И ЗАГРУЗКА
// ═══════════════════════════════════════════════════════════════
// ★ Оптимизация сейва: убираем пустые массивы/null/пустые объекты,
// чтобы гигантские галактики (тысячи планет) не раздували localStorage.
// Все поля имеют фолбэки в loadGame(), поэтому удаление безопасно.
function stripEmptyForSave(data) {
  const out = {};
  for (const key in data) {
    const v = data[key];
    if (v === null || v === undefined) continue;
    // ★ Пустые массивы НЕ вырезаем. Иначе после Вспышки в сейве нет
    // planets/otherSystems/invasions, а loadGame() делает Object.assign(S, data)
    // и отсутствующий ключ не очищает старые массивы — на телефоне
    // «воскресали» уничтоженные Вспышкой системы и планеты.
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
    out[key] = v;
  }
  return out;
}
// ═══════════════════════════════════════════════════════════════
//  КОМПАКТНАЯ УПАКОВКА СЕЙВА (sp = 2)
//
//  iOS/Telegram WebView считает квоту localStorage в UTF-16:
//  ~5 МБ = ~2.5 млн символов. JSON галактики на 2000+ систем весил
//  ~1.4 КБ на систему (95% — визуальные поля планет) и упирался
//  в квоту: покупки систем «не сохранялись». Здесь планеты пишутся
//  массивами с короткими числами, поэтому объём падает в ~3.5 раза.
//
//  Совместимость: сейвы без sp читаются как есть (старый формат).
//  speed пересчитывается из baseOrbitR, mass/diameter — из типа
//  планеты, поэтому геймплей и внешний вид не меняются.
// ═══════════════════════════════════════════════════════════════
const SAVE_SYS_PACK = 3;
const PACKED_PLANET_TYPES = ['rocky', 'superEarth', 'iceGiant', 'gasGiant', 'lava'];
// ★ sp=3: система тоже пишется массивом, а не объектом с длинными именами
//   полей. На галактике в 10 000 систем имена ключей стоили ~450 тыс.
//   символов квоты iOS WebView — теперь их нет вообще.
const PACKED_STAR_TYPES = ['M', 'K', 'G', 'A', 'B'];
const PACKED_SYSTEM_TYPES = ['single', 'binary', 'trinary'];
const PACKED_PLANET_KEYS = [
  'type', 'angle', 'speed', 'baseOrbitR', 'orbitR', 'driftPhase',
  'rotation', 'seed', 'forming', 'formUntil', 'mass', 'diameter',
  'moons', 'precession', 'trueAnomaly'
];
const PACKED_SYSTEM_KEYS = ['name', 'starType', 'systemType', 'planets', 'pl'];

// ★ Квота WebView считается в символах, поэтому длинные хвосты чисел
//   ("1.022926" → "1.02") стоят очень дорого: на планете их пять, на
//   10 000 систем — сотни тысяч символов. Для углов, поворотов и радиусов
//   двух знаков после запятой визуально не отличить, seed — целое число.
function saveNum(v, digits) {
  const n = Number(v);
  if (!isFinite(n)) return 0;
  const k = Math.pow(10, digits);
  return Math.round(n * k) / k;
}
function saveOrbit(v) { return saveNum(v, 2); }
function saveAngle(v) { return saveNum(v, 2); }
function saveSeed(v) { return saveNum(v, 0); }

function packedPlanetMass(type) {
  return (typeof planetMass === 'function') ? planetMass(type) : 1;
}

function packedPlanetDiameter(type) {
  return (typeof planetDiameter === 'function') ? planetDiameter(type) : 1;
}

// Планета → [typeIdx, baseOrbitR, angle, driftPhase, rotation, seed, extra?]
function packPlanetForSave(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return p;
  const typeIdx = PACKED_PLANET_TYPES.indexOf(p.type);
  const baseOrbit = saveOrbit(p.baseOrbitR);
  const out = [
    typeIdx >= 0 ? typeIdx : String(p.type || 'rocky'),
    baseOrbit,
    saveAngle(p.angle),
    saveAngle(p.driftPhase),
    saveAngle(p.rotation),
    saveSeed(p.seed)
  ];
  const extra = {};
  if (p.forming) {
    extra.f = 1;
    if (p.formUntil) extra.fu = Math.round(Number(p.formUntil) || 0);
  }
  if (Array.isArray(p.moons) && p.moons.length) extra.m = p.moons;
  if (Number(p.precession)) extra.p = saveAngle(p.precession);
  if (Number(p.trueAnomaly)) extra.ta = saveAngle(p.trueAnomaly);
  if (Number(p.orbitR) && saveOrbit(p.orbitR) !== baseOrbit) extra.o = saveOrbit(p.orbitR);
  if (Number(p.mass) && Number(p.mass) !== packedPlanetMass(p.type)) extra.mass = saveAngle(p.mass);
  if (Number(p.diameter) && Number(p.diameter) !== packedPlanetDiameter(p.type)) extra.di = saveAngle(p.diameter);
  // Неизвестные поля не теряем (их могут добавлять будущие фичи).
  for (const k in p) {
    if (PACKED_PLANET_KEYS.indexOf(k) >= 0) continue;
    extra[k] = p[k];
  }
  if (Object.keys(extra).length) out.push(extra);
  return out;
}

function packedOrbitSpeed(orbitR) {
  const r = Number(orbitR) || 90;
  return 0.2 / Math.pow(r / 90, 1.5);
}

function unpackPlanetFromSave(p) {
  if (!Array.isArray(p)) return p;
  const type = (typeof p[0] === 'number')
    ? (PACKED_PLANET_TYPES[p[0]] || 'rocky')
    : String(p[0] || 'rocky');
  const baseOrbitR = Number(p[1]) || 0;
  const extra = (p[6] && typeof p[6] === 'object') ? p[6] : null;
  const planet = {
    type: type,
    angle: Number(p[2]) || 0,
    speed: packedOrbitSpeed(baseOrbitR),
    baseOrbitR: baseOrbitR,
    orbitR: baseOrbitR,
    driftPhase: Number(p[3]) || 0,
    rotation: Number(p[4]) || 0,
    seed: Number(p[5]) || 0,
    forming: false,
    formUntil: 0,
    mass: packedPlanetMass(type),
    diameter: packedPlanetDiameter(type),
    moons: [],
    precession: 0,
    trueAnomaly: 0
  };
  if (extra) {
    if (extra.f) planet.forming = true;
    if (extra.fu) planet.formUntil = Number(extra.fu) || 0;
    if (Array.isArray(extra.m)) planet.moons = extra.m;
    if (extra.p) planet.precession = Number(extra.p) || 0;
    if (extra.ta) planet.trueAnomaly = Number(extra.ta) || 0;
    if (extra.o) planet.orbitR = Number(extra.o) || baseOrbitR;
    if (extra.mass) planet.mass = Number(extra.mass) || planet.mass;
    if (extra.di) planet.diameter = Number(extra.di) || planet.diameter;
    for (const k in extra) {
      if (k === 'f' || k === 'fu' || k === 'm' || k === 'p' || k === 'ta' || k === 'o' || k === 'mass' || k === 'di') continue;
      planet[k] = extra[k];
    }
  }
  return planet;
}

// Система → [name, starIdx, systemTypeIdx, planets[], extra?]
function packSystemForSave(sys) {
  if (!sys || typeof sys !== 'object' || Array.isArray(sys)) return sys;
  const starIdx = PACKED_STAR_TYPES.indexOf(sys.starType);
  const typeIdx = PACKED_SYSTEM_TYPES.indexOf(sys.systemType);
  const out = [
    String(sys.name || ''),
    starIdx >= 0 ? starIdx : String(sys.starType || ''),
    typeIdx >= 0 ? typeIdx : String(sys.systemType || ''),
    Array.isArray(sys.planets) ? sys.planets.map(packPlanetForSave) : []
  ];
  const extra = {};
  for (const k in sys) {
    if (PACKED_SYSTEM_KEYS.indexOf(k) >= 0) continue;
    extra[k] = sys[k];
  }
  if (Object.keys(extra).length) out[4] = extra;
  return out;
}

// Обратная совместимость: массив (sp>=3), объект с pl (sp=2),
// полноценный объект (самый старый формат).
function unpackSystemFromSave(s) {
  if (!s || typeof s !== 'object') return s;
  if (Array.isArray(s)) {
    const starType = (typeof s[1] === 'number')
      ? (PACKED_STAR_TYPES[s[1]] || 'M')
      : String(s[1] || 'M');
    const systemType = (typeof s[2] === 'number')
      ? (PACKED_SYSTEM_TYPES[s[2]] || 'single')
      : String(s[2] || 'single');
    const sys = {
      name: String(s[0] || ''),
      starType: starType,
      systemType: systemType,
      planets: Array.isArray(s[3]) ? s[3].map(unpackPlanetFromSave) : []
    };
    const extra = (s[4] && typeof s[4] === 'object') ? s[4] : null;
    if (extra) {
      for (const k in extra) sys[k] = extra[k];
    }
    return sys;
  }
  if (!Object.prototype.hasOwnProperty.call(s, 'pl')) return s;
  const copy = {};
  for (const k in s) {
    if (k === 'pl') continue;
    copy[k] = s[k];
  }
  copy.planets = Array.isArray(s.pl) ? s.pl.map(unpackPlanetFromSave) : [];
  return copy;
}

function packSavePayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const out = {};
  for (const k in payload) out[k] = payload[k];
  out.sp = SAVE_SYS_PACK;
  if (Array.isArray(payload.otherSystems)) out.otherSystems = payload.otherSystems.map(packSystemForSave);
  if (Array.isArray(payload.planets)) out.planets = payload.planets.map(packPlanetForSave);
  return out;
}

function unpackSavePayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const sp = Number(payload.sp) || 0;
  // sp < 2 — самый старый формат (полные объекты), его читаем как есть.
  if (sp < 2) return payload;
  if (Array.isArray(payload.otherSystems)) payload.otherSystems = payload.otherSystems.map(unpackSystemFromSave);
  if (Array.isArray(payload.planets)) payload.planets = payload.planets.map(unpackPlanetFromSave);
  delete payload.sp;
  return payload;
}

// ★ Локальное хранилище — единственная копия прогресса, когда облако
//   недоступно (а оно регулярно недоступно на телефоне). Поэтому при
//   QuotaExceeded мы не сдаёмся, а освобождаем место по приоритетам:
//     • диагностика и кэши — не прогресс;
//     • старые/чужие ключи этого же origin — только если без этого никак.
//   Прогресс игрока важнее любой диагностики.
const SAVE_DISPOSABLE_KEYS = [
  'accretion_local_backup',
  'accretion_debug_log_prev_v1',
  'accretion_debug_log_v1',
  'accretion_leaderboard_cache',
  'accretion_reward_baseline',
  'accretion_cloud_api_ok'
];

// Полный обзор квоты: сколько занято и какие ключи самые тяжёлые.
// Нужен и для освобождения места, и для диагностики в логе.
function localStorageUsageSnapshot() {
  try {
    if (!localStorage || typeof localStorage.length !== 'number' || typeof localStorage.key !== 'function') {
      return null;
    }
    let total = 0;
    const rows = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k == null) continue;
      const v = localStorage.getItem(k);
      const size = String(k).length + (v == null ? 0 : String(v).length);
      total += size;
      rows.push({ key: String(k), size: size });
    }
    rows.sort(function (a, b) { return b.size - a.size; });
    return { total: total, rows: rows };
  } catch (e) {
    return null;
  }
}

function removeStorageKeys(keys) {
  let freed = 0;
  for (let i = 0; i < keys.length; i++) {
    try {
      const v = localStorage.getItem(keys[i]);
      localStorage.removeItem(keys[i]);
      if (v != null) freed += String(v).length + String(keys[i]).length;
    } catch (e) { /* ignore */ }
  }
  return freed;
}

// Освобождает место под сейв. Режим:
//   'own' — кроме сейва удаляем только ключи accretion_* (наши кэши/логи);
//   'all' — крайний случай: всё, кроме сейва, от самого тяжёлого.
// Сам сейв не трогаем никогда: он атомарно заменится только при успешном
// setItem, поэтому неудачная попытка прогресс не портит.
function freeStorageForSave(mode) {
  let freed = removeStorageKeys(SAVE_DISPOSABLE_KEYS);
  const snap = localStorageUsageSnapshot();
  if (!snap) return freed;
  const doomed = [];
  for (let i = 0; i < snap.rows.length; i++) {
    const r = snap.rows[i];
    if (r.key === SAVE_KEY) continue;
    if (mode !== 'all' && r.key.indexOf('accretion_') !== 0) continue;
    doomed.push(r.key);
  }
  freed += removeStorageKeys(doomed);
  return freed;
}

function writeLocalSavePayload(packedPayload) {
  let text;
  try { text = JSON.stringify(packedPayload); }
  catch (e) { return { ok: false, error: e, bytes: 0 }; }

  // ★ Крупный сейв сразу освобождаем от логов и бэкапа: их совокупный вес
  //   (до ~300 тыс. символов) — ровно тот запас, которого не хватает квоте.
  if (text.length > 400000) {
    removeStorageKeys(SAVE_DISPOSABLE_KEYS);
  }

  const attempts = [
    null, // как есть
    SAVE_DISPOSABLE_KEYS, // диагностика, бэкап, кэш лидерборда
    'own', // плюс все прочие accretion_* ключи
    'all' // плюс вообще всё, кроме сейва
  ];
  let lastErr = null;
  for (let a = 0; a < attempts.length; a++) {
    const step = attempts[a];
    if (step === 'own' || step === 'all') {
      freeStorageForSave(step);
    } else if (step) {
      removeStorageKeys(step);
    }
    try {
      localStorage.setItem(SAVE_KEY, text);
      return { ok: true, attempt: a, bytes: text.length };
    } catch (e) { lastErr = e; }
  }

  // ★ Не смогли — пишем в лог реальные цифры, чтобы причина была видна
  //   в «Настройки → Логи», а не только слово «квота».
  try {
    const snap = localStorageUsageSnapshot();
    if (snap) {
      const top = snap.rows.slice(0, 6).map(function (r) {
        return r.key + '=' + Math.round(r.size / 1024) + 'КБ';
      }).join(', ');
      console.error('[Save] квота: занято ' + Math.round(snap.total / 1024) + 'КБ, ' +
        'сейв ' + Math.round(text.length / 1024) + 'КБ, ключи: ' + top);
    } else {
      console.error('[Save] квота: сейв ' + Math.round(text.length / 1024) + 'КБ, размер хранилища неизвестен');
    }
  } catch (e) { /* ignore */ }

  return { ok: false, error: lastErr, bytes: text.length };
}

function saveGame(opts) {
  if (isResetting) return false;
  // ★ Между подтверждением Вспышки и применением keep (1.5 с) S — гибрид:
  //   stage уже galaxy, но systems/planets ещё старые. Не сохраняем его.
  if (typeof window !== 'undefined' && window.__prestigeInProgress === true) return false;
  // ★ Номер локальной ревизии. Растёт на КАЖДОМ сохранении и переживает
  //   только текущую сессию. По нему cloudsave.js понимает, успел ли игрок
  //   сделать новое действие, пока предыдущий save летел на сервер: если
  //   успел — ответ 409/успех не имеет права очищать dirty и затирать его.
  if (typeof window !== 'undefined') {
    window.__saveRev = (Number(window.__saveRev) || 0) + 1;
  }
  let ok = true;
  let data = null;
  let payload = null;
  try {
    // ★ lastTick — «сердце» офлайн-прогресса. Его двигает ТОЛЬКО игровой цикл
    //   (и applyOfflineProgress). Сохранение не должно стирать время отсутствия:
    //   иначе автосейв в свёрнутой вкладке «съедал» всю ночь.
    if (typeof S.tutorialStep !== 'number') S.tutorialStep = 0;
    data = {
      // Фаза и прогресс
      stage: S.stage, phaseProgress: S.phaseProgress, playerName: S.playerName || '',
      tutorialStep: S.tutorialStep, tutorialDone: !!S.tutorialDone,
      tut: S.tut,
      lastIgnitionQuality: S.lastIgnitionQuality, assemblyCooldownUntil: S.assemblyCooldownUntil,
      evolutionPopupSuspended: S.evolutionPopupSuspended || false,
      // Ресурсы
      dust: S.dust, dustTotal: S.dustTotal,
      energy: S.energy, civLevel: S.civLevel, metalAmount: S.metalAmount,
      fleet: S.fleet, fleetActive: S.fleetActive,
      storageLevels: S.storageLevels, storageProgress: S.storageProgress,
      boosters: S.boosters, boosterDay: S.boosterDay,
      dailyReward: S.dailyReward,
      firstNightShieldUsed: S.firstNightShieldUsed,
      // Звезда и Системы
      starType: S.starType, systemType: S.systemType,
      planets: S.planets, systemName: S.systemName,
      otherSystems: S.otherSystems, activeSystemIdx: S.activeSystemIdx,
      activeSystemDamagedUntil: S.activeSystemDamagedUntil || 0,
      systems: S.systems, totalSystemsCreated: S.totalSystemsCreated,
      systemIncomeBonus: S.systemIncomeBonus, systemShopProgress: S.systemShopProgress,
      systemShopCost: S.systemShopCost,
      systemCostFloor: S.systemCostFloor,
      primeSystem: S.primeSystem, primeCandidates: S.primeCandidates,
      primeLastHealedAt: S.primeLastHealedAt, primeDebuffUntil: S.primeDebuffUntil,
      primeParts: S.primeParts, primeCrafts: S.primeCrafts,

      // Ночной режим и защита
      nightConfig: S.nightConfig, nightDefenseLevel: S.nightDefenseLevel,
      nightDefenseExpiresAt: S.nightDefenseExpiresAt, shieldUntil: S.shieldUntil,
      defensePaidMetal: S.defensePaidMetal || 0,
      defenseTermSource: S.defenseTermSource || '',
      defenseStateAt: S.defenseStateAt || 0,
      defenseShieldUntil: S.defenseShieldUntil,
      defenseStreak: S.defenseStreak, defenseStreakBest: S.defenseStreakBest,
      defenseStreakLastAt: S.defenseStreakLastAt,
      defenseMilestones: S.defenseMilestones,
      offlineAttacksDone: S.offlineAttacksDone, trophyContracts: S.trophyContracts,
      activeTrophyEffects: S.activeTrophyEffects,

      // Камера
      panX: S.panX, panY: S.panY, zoom: S.zoom, rotation: S.rotation,
      viewMode: S.viewMode, tiltX: S.tiltX, tiltY: S.tiltY,
      
      // Вторжения
      invasions: S.invasions, lastInvasionCheck: S.lastInvasionCheck,
      invasionDebuff: S.invasionDebuff || null,
      saveVersion: S.saveVersion || 0,
      // ★ Клиентское время последнего локального изменения. Серверный сейв
      //   новее только если его saved_at больше этого времени (с поправкой
      //   на смещение часов). Используется для арбитража конфликтов.
      savedAtLocal: Date.now(),
      activeEvent: S.activeEvent,
      lastEventAt: S.lastEventAt,
      lastRandomEvent: S.lastRandomEvent,
      activeRandomEvent: S.activeRandomEvent,
      activeWorldEvents: S.activeWorldEvents,
      lastDailyEventDay: S.lastDailyEventDay,
      lastWeeklyEventWeek: S.lastWeeklyEventWeek,
      weeklyEventPlan: S.weeklyEventPlan,
      
      // Престиж и ачивки
      prestigeLevel: S.prestigeLevel, galaxies: S.galaxies,
      // ★ Устаревшие поля догоняющих Вспышек: пишем 0 для совместимости.
      prestigeCatchupMilestone: 0,
      prestigeCatchupCount: 0,
      prestigeRequirementFloor: S.prestigeRequirementFloor || 0,
      galaxyForm: S.galaxyForm, galaxyMultiplier: S.galaxyMultiplier,
      galaxySeed: S.galaxySeed || 1,
      achievements: S.achievements, unlockedAch: S.unlockedAch,
      galaxyZoomLevel: S.galaxyZoomLevel,
      singularities: S.singularities,
      cosmicTrail: S.cosmicTrail,
      stats: S.stats, dailyProgress: S.dailyProgress, dailyClaimed: S.dailyClaimed, dailyBonusClaimed: S.dailyBonusClaimed, lastDailyReset: S.lastDailyReset,
      dailyDayIndex: S.dailyDayIndex,
      // ★ План ежедневок на день: цели считаются от стадии и не должны
      //   пересчитываться между входами.
      dailyQuests: S.dailyQuests || null,
      dailyQuestsDay: S.dailyQuestsDay || 0,
      // ★ Сколько планет вторжения уничтожили за текущие игровые сутки.
      planetLossDay: S.planetLossDay || 0,
      planetLossCount: S.planetLossCount || 0,
      
      // Лор и Журнал
      seenLore: S.seenLore, seenMinigame: S.seenMinigame,
      eventLog: S.eventLog, eventLogUnread: S.eventLogUnread,
      
      // Античит и настройки
      anticheat: S.anticheat, sessionStart: S.sessionStart,
      settings: S.settings, lastTick: S.lastTick, gasDensity: S.gasDensity,
      chestInventory: S.chestInventory || [],
      worldTickAt: S.worldTickAt || 0, worldAttackAccumSec: S.worldAttackAccumSec || 0,

      // MISS из missions.js
      missComets: (typeof MISS !== 'undefined') ? MISS.comets : [],
      missExpeditions: (typeof MISS !== 'undefined') ? MISS.expeditions : [],
      missLastCometAt: (typeof MISS !== 'undefined') ? MISS.lastCometAt : 0,
      missLastExpeditionAt: (typeof MISS !== 'undefined') ? MISS.lastExpeditionAt : 0,
    };
    payload = stripEmptyForSave(data);
    // ★ Снимок живого состояния: если localStorage переполнен (iOS WebView,
    //   галактика на тысячи систем), облако всё равно получит свежий S.
    if (typeof window !== 'undefined') window.__lastSaveSnapshot = payload;
    // ★ Пишем компактную версию (sp=3): планеты и системы — массивами,
    //   числа с коротким хвостом. Галактика на 10 000 систем занимает
    //   ~1.2 млн символов вместо ~2.5 млн и влезает в квоту iOS WebView.
    const writeRes = writeLocalSavePayload(packSavePayload(payload));
    if (!writeRes.ok) {
      ok = false;
      console.error('[Save] локальный сейв НЕ записан (квота localStorage):', writeRes.error);
      if (typeof toast === 'function' &&
          (!window.__saveQuotaToastAt || Date.now() - window.__saveQuotaToastAt > 300000)) {
        window.__saveQuotaToastAt = Date.now();
        toast('⚠️ Прогресс не сохраняется', 'Сейв не влезает в память приложения. Закройте и заново откройте игру — новый формат сейва компактнее и запишется.');
      }
    } else if (writeRes.attempt > 0) {
      console.warn('[Save] сейв записан после освобождения места (попытка ' + writeRes.attempt + '), ' + writeRes.bytes + ' символов');
    }
  } catch (e) {
    ok = false;
    console.error('[Save] ошибка сборки сейва:', e);
  }

  // ★ Локальные изменения ещё не подтверждены сервером. Если save упадёт,
  // при следующем старте не позволим старому облаку их перетереть.
  if (typeof markCloudDirty === 'function') markCloudDirty();
  // ★ Любое действие, вызвавшее saveGame(), сразу уходит и в облако.
  // skipCloud — для путей закрытия страницы, где облако отправляется
  // отдельным keepalive-запросом уже после локальной записи.
  if (!(opts && opts.skipCloud) && typeof autoSaveToCloud === 'function') autoSaveToCloud(true);
  return ok;
}

function loadGame(localDataOverride) {
  try {
    let data;
    if (localDataOverride && typeof localDataOverride === 'object') {
      // ★ Применяем облако из памяти, не перечитывая localStorage:
      //   при переполненной квоте запись могла не пройти.
      data = localDataOverride;
    } else {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      data = JSON.parse(raw);
    }
    // ★ Разворачиваем компактный формат (sp=2 и sp=3) обратно в объекты.
    //   Дальше по коду системы и планеты — обычные объекты, как раньше.
    if (data && typeof data === 'object') data = unpackSavePayload(data);
    Object.assign(S, data);

    // ★ Санити lastTick: битые часы / старый сейв / восстановление бэкапа
    //   не должны давать «отсутствие» на дни вперёд. Кривые значения — к now,
    //   а любые старше 30 суток считаем как 30 суток (сервер делает так же).
    {
      const nowTs = Date.now();
      const rawTick = Number(S.lastTick);
      const maxAwayMs = 30 * 24 * 3600 * 1000;
      if (!isFinite(rawTick) || rawTick <= 0 || rawTick > nowTs) S.lastTick = nowTs;
      else if (nowTs - rawTick > maxAwayMs) S.lastTick = nowTs - maxAwayMs;
    }

    // ─── 1. Восстановление базовых полей и защита от undefined ───
    if (!S.phaseProgress) S.phaseProgress = { cloud: 0, condense: 0, protostar: 0 };
    if (typeof S.tutorialStep !== 'number' || !isFinite(S.tutorialStep) || S.tutorialStep < 0 || S.tutorialStep > 5) S.tutorialStep = 0;
    S.tutorialStep = Math.floor(S.tutorialStep);
    if (typeof S.tutorialDone !== 'boolean') S.tutorialDone = false;
    if (!S.tut || typeof S.tut !== 'object' || Array.isArray(S.tut)) {
      S.tut = { v: 2, done: {}, off: false, isNew: false, migrated: 0 };
    }
    if (!S.tut.done || typeof S.tut.done !== 'object' || Array.isArray(S.tut.done)) S.tut.done = {};
    if (typeof S.tut.off !== 'boolean') S.tut.off = false;
    if (typeof S.tut.isNew !== 'boolean') S.tut.isNew = false;
    if (typeof S.tut.migrated !== 'number') S.tut.migrated = 0;
    if (typeof S.tut.v !== 'number') S.tut.v = 0;
    S.activeMinigame = null;
    if (typeof S.phaseProgress.cloud !== 'number') S.phaseProgress.cloud = 0;
    if (typeof S.phaseProgress.condense !== 'number') S.phaseProgress.condense = 0;
    if (typeof S.phaseProgress.protostar !== 'number') S.phaseProgress.protostar = 0;
    if (typeof S.lastIgnitionQuality !== 'number') S.lastIgnitionQuality = 0.5;
    if (typeof S.protostarHeat !== 'number') S.protostarHeat = 0;
    if (typeof S.assemblyCooldownUntil !== 'number') S.assemblyCooldownUntil = 0;
    if (typeof S.evolutionPopupSuspended !== 'boolean') S.evolutionPopupSuspended = false;
    if (typeof S.metalAmount !== 'number') S.metalAmount = 0;
    if (!S.invasionDebuff || typeof S.invasionDebuff !== 'object') S.invasionDebuff = { pct: 0, until: 0 };
    if (typeof S.saveVersion !== 'number') S.saveVersion = 0;
    if (!S.fleet || typeof S.fleet !== 'object' || Array.isArray(S.fleet)) {
      S.fleet = { dreadnought: 0 };
    }
    // ★ Верфь выпускает только дредноуты. Корабли старых сейвов
    //   (перехватчики/крейсеры) пересчитываем в дредноуты по вложенным
    //   металлам — покупки игрока не пропадают.
    const legacyFleet = S.fleet;
    S.fleet = { dreadnought: 0 };
    for (const shipKey in FLEET_CFG.ships) {
      const n = Number(legacyFleet[shipKey]);
      S.fleet[shipKey] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    const legacyCfg = (FLEET_CFG && FLEET_CFG.legacyValue) || {};
    const legacyValue =
      Math.max(0, Number(legacyFleet.interceptor) || 0) * Math.max(0, Number(legacyCfg.interceptor) || 0) +
      Math.max(0, Number(legacyFleet.cruiser) || 0) * Math.max(0, Number(legacyCfg.cruiser) || 0);
    const legacyUnit = Math.max(0, Number(legacyCfg.unit) || 0);
    if (legacyValue > 0 && legacyUnit > 0) {
      S.fleet.dreadnought = (Number(S.fleet.dreadnought) || 0) + Math.max(1, Math.round(legacyValue / legacyUnit));
    }
    if (typeof S.fleetActive !== 'boolean') S.fleetActive = false;
    if (!S.dailyReward || typeof S.dailyReward !== 'object') S.dailyReward = { day: 0, lastClaimed: 0, lastClaimedDay: 0 };
    if (typeof S.dailyReward.day !== 'number') S.dailyReward.day = 0;
    S.dailyReward.day = Math.max(0, Math.min(6, Math.floor(S.dailyReward.day) || 0));
    if (typeof S.dailyReward.lastClaimed !== 'number') S.dailyReward.lastClaimed = 0;
    // ★ Старые сейвы не знают lastClaimedDay — выводим его из timestamp,
    //   чтобы после обновления не выдать награду повторно.
    if (typeof S.dailyReward.lastClaimedDay !== 'number') {
      const lastTs = Number(S.dailyReward.lastClaimed) || 0;
      S.dailyReward.lastClaimedDay = (lastTs > 0 && typeof serverDayIndex === 'function')
        ? serverDayIndex(lastTs)
        : 0;
    }
    if (typeof S.firstNightShieldUsed !== 'boolean') S.firstNightShieldUsed = false;
    if (!S.otherSystems) S.otherSystems = [];
    if (typeof S.activeSystemIdx !== 'number') S.activeSystemIdx = 0;
    if (typeof S.activeSystemDamagedUntil !== 'number') S.activeSystemDamagedUntil = 0;
    if (typeof S.rotation !== 'number') S.rotation = 0;
    if (typeof S.gasDensity !== 'number') S.gasDensity = 1;
    if (!S.systemName) S.systemName = 'Родная';
    if (typeof S.playerName !== 'string') S.playerName = '';
    if (!S.storageLevels) S.storageLevels = { dust: 1, energy: 1, civ: 1 };
    if (!S.storageProgress) S.storageProgress = { dust: 0, energy: 0, civ: 0 };
    // ★ Старые цены были ниже: вложенное могло превышать текущую стоимость.
    //   Без потолка «осталось вложить» уходило в минус (−42 993 387 ⚡).
    try {
      ['dust', 'energy', 'civ'].forEach(function (res) {
        const lvl = Math.max(1, Number(S.storageLevels[res]) || 1);
        const cost = (typeof storageUpgradeCost === 'function') ? storageUpgradeCost(res, lvl) : 0;
        const poured = Number(S.storageProgress[res]) || 0;
        if (cost > 0 && poured > cost) S.storageProgress[res] = cost;
        if (!isFinite(S.storageProgress[res]) || S.storageProgress[res] < 0) S.storageProgress[res] = 0;
      });
    } catch (e) { /* не критично */ }
    if (!S.boosters) S.boosters = { incomeUntil: 0 };
    S.chestInventory = normalizeChestInventory(S.chestInventory);
    // ─── 2. Вторжения ───
    if (!Array.isArray(S.invasions)) S.invasions = [];
    if (typeof S.lastEventAt !== 'number') S.lastEventAt = 0;
    if (typeof S.lastRandomEvent !== 'number' || !isFinite(S.lastRandomEvent)) S.lastRandomEvent = 0;
    if (!S.activeEvent || typeof S.activeEvent !== 'object') S.activeEvent = null;
    if (!S.activeRandomEvent || typeof S.activeRandomEvent !== 'object' || !S.activeRandomEvent.id) S.activeRandomEvent = null;
    if (!Array.isArray(S.activeWorldEvents)) S.activeWorldEvents = [];
    else S.activeWorldEvents = S.activeWorldEvents.filter(function(e) {
      return e && typeof e === 'object' && typeof e.id === 'string' && typeof e.endsAt === 'number' && isFinite(e.endsAt);
    });
    if (typeof S.lastDailyEventDay !== 'number' || !isFinite(S.lastDailyEventDay)) S.lastDailyEventDay = 0;
    if (typeof S.lastWeeklyEventWeek !== 'number' || !isFinite(S.lastWeeklyEventWeek)) S.lastWeeklyEventWeek = 0;
    if (S.weeklyEventPlan && (typeof S.weeklyEventPlan !== 'object' || typeof S.weeklyEventPlan.week !== 'number')) S.weeklyEventPlan = null;
    if (typeof S.worldTickAt !== 'number' || !isFinite(S.worldTickAt) || S.worldTickAt < 0) S.worldTickAt = 0;
    if (typeof S.worldAttackAccumSec !== 'number' || !isFinite(S.worldAttackAccumSec) || S.worldAttackAccumSec < 0) S.worldAttackAccumSec = 0;
    // ★ Миграция старых глобальных событий в единую систему случайных событий.
    if (S.activeEvent && typeof S.activeEvent.endsAt === 'number' && S.activeEvent.endsAt > Date.now()) {
      const legacyMap = { comet_halley: 'lucky_star', solar_flare: 'energy_leak', space_storm: 'golden_hour', income: 'golden_hour' };
      const newId = legacyMap[S.activeEvent.id];
      if (newId) S.activeWorldEvents.push({ id: newId, tier: 'daily', startedAt: Date.now(), endsAt: S.activeEvent.endsAt });
    }
    S.activeEvent = null;
    S.lastEventAt = 0;
    S.lastRandomEvent = 0;
    if (typeof S.lastInvasionCheck !== 'number') S.lastInvasionCheck = 0;

    // ─── 3. Престиж ───
    if (typeof S.prestigeLevel !== 'number') S.prestigeLevel = 0;
    // ★ Догоняющих Вспышек больше нет: одна Вспышка — один уровень лестницы.
    //   Старые сейвы, где уровень был надут догоняющими, приводим к лестнице:
    //   вычитаем их из уровня и обнуляем поля (иначе порог прыгнул бы вперёд).
    const _catchupsLegacy = Math.max(0, Math.floor(Number(S.prestigeCatchupCount) || 0));
    if (_catchupsLegacy > 0) {
      S.prestigeLevel = Math.max(0, Math.floor(Number(S.prestigeLevel) || 0) - _catchupsLegacy);
    }
    S.prestigeCatchupCount = 0;
    S.prestigeCatchupMilestone = 0;
    // ★ Требование-пол после Вспышки (0 — не задавалось, старые сейвы).
    if (typeof S.prestigeRequirementFloor !== 'number' || !isFinite(S.prestigeRequirementFloor) || S.prestigeRequirementFloor < 0) {
      S.prestigeRequirementFloor = 0;
    } else {
      S.prestigeRequirementFloor = Math.ceil(S.prestigeRequirementFloor);
    }
    // ★ Номер галактики должен совпадать с лестницей престижа: «Галактика N»
    //   соответствует prestigeLevel = N - 1. Миграция догоняющих Вспышек
    //   уменьшала prestigeLevel, но не galaxies — из-за этого шапка показывала
    //   «Галактика 23» при реальном уровне 19. Лечим и уже мигрированные сейвы.
    const _expectedGalaxies = Math.max(1, Math.floor(Number(S.prestigeLevel) || 0) + 1);
    if (typeof S.galaxies !== 'number' || !isFinite(S.galaxies) || S.galaxies < 1) {
      S.galaxies = _expectedGalaxies;
    } else {
      S.galaxies = Math.min(Math.floor(S.galaxies), _expectedGalaxies);
    }
    // ★ Валидируем форму мира: неизвестное значение (старый/битый сейв)
    //   откатываем к спирали, чтобы раскладка и подписи не расходились.
    if (!S.galaxyForm || typeof S.galaxyForm !== 'string') S.galaxyForm = 'spiral';
    {
      const knownForms = (typeof GALAXY_FORMS !== 'undefined' && Array.isArray(GALAXY_FORMS))
        ? GALAXY_FORMS : ['spiral', 'elliptical', 'irregular', 'ring'];
      if (knownForms.indexOf(S.galaxyForm) === -1) S.galaxyForm = 'spiral';
    }
    // ★ Сид раскладки: старые сейвы без него получают случайный однажды.
    if (typeof S.galaxySeed !== 'number' || !isFinite(S.galaxySeed) || S.galaxySeed <= 0) {
      S.galaxySeed = Math.floor(Math.random() * 1e9) + 1;
    }
    if (typeof S.galaxyMultiplier !== 'number') S.galaxyMultiplier = 1;
    // ★ Кривая множителя престижа — единый источник истины.
    //   Старые сейвы приводим к ней в обе стороны: поднимаем сейвы со
    //   старой ×1.3 до актуальной ×1.6 и срезаем завышенные (старое ×2),
    //   иначе доход не соответствует требованиям вспышек.
    if (typeof prestigeMultiplierFor === 'function') {
      const targetMult = prestigeMultiplierFor(S.prestigeLevel || 0);
      if (!isFinite(S.galaxyMultiplier) || Math.abs(S.galaxyMultiplier - targetMult) > 1e-6) {
        S.galaxyMultiplier = targetMult;
      }
    }
    if (!Array.isArray(S.achievements)) S.achievements = [];

    // ─── 3b. LOD, Сингулярности и космический след ───
    if (typeof S.singularities !== 'number' || !isFinite(S.singularities) || S.singularities < 0) S.singularities = 0;
    S.singularities = Math.floor(S.singularities);
    const savedLod = (data && typeof data.galaxyZoomLevel === 'number' && isFinite(data.galaxyZoomLevel))
      ? data.galaxyZoomLevel : null;
    const autoLod = (typeof galaxyLodForTotal === 'function')
      ? galaxyLodForTotal(S.totalSystemsCreated || 1) : 4;
    S.galaxyZoomLevel = (savedLod === null)
      ? autoLod
      : Math.min(autoLod, Math.max(0, Math.floor(savedLod)));
    S.galaxyFocus = null;
    S.galaxyManualLod = false;
    if (!S.vis || typeof S.vis !== 'object') S.vis = { collapse: 0, macroMergeAnims: {} };
    if (!S.vis.macroMergeAnims || typeof S.vis.macroMergeAnims !== 'object') S.vis.macroMergeAnims = {};
    if (S.cosmicTrail && (typeof S.cosmicTrail !== 'object' ||
        typeof S.cosmicTrail.x !== 'number' || typeof S.cosmicTrail.y !== 'number' ||
        typeof S.cosmicTrail.start !== 'number')) {
      S.cosmicTrail = null;
    }
    // ─── 4. Достижения и Ежедневки ───
    if (!S.unlockedAch || typeof S.unlockedAch !== 'object' || Array.isArray(S.unlockedAch)) S.unlockedAch = {};
    if (typeof S.primeParts !== 'number' || !isFinite(S.primeParts) || S.primeParts < 0) S.primeParts = 0;
    S.primeParts = Math.floor(S.primeParts);
    if (typeof S.primeDebuffUntil !== 'number' || !isFinite(S.primeDebuffUntil) || S.primeDebuffUntil < 0) S.primeDebuffUntil = 0;
    if (typeof S.primeCrafts !== 'number' || !isFinite(S.primeCrafts) || S.primeCrafts < 0) S.primeCrafts = 0;
    S.primeCrafts = Math.min(2, Math.floor(S.primeCrafts));
    if (!S.stats || typeof S.stats !== 'object' || Array.isArray(S.stats)) S.stats = {};
    if (typeof S.stats.comets !== 'number') S.stats.comets = 0;
    if (typeof S.stats.expeditions !== 'number') S.stats.expeditions = 0;
    if (typeof S.stats.invasionsDefeated !== 'number') S.stats.invasionsDefeated = 0;
    if (typeof S.stats.clicks !== 'number') S.stats.clicks = 0;
    if (typeof S.stats.planets !== 'number') S.stats.planets = 0;
    if (typeof S.stats.dailyClaims !== 'number') S.stats.dailyClaims = 0;
    if (!S.dailyProgress || typeof S.dailyProgress !== 'object') S.dailyProgress = {};
    if (!S.dailyClaimed || typeof S.dailyClaimed !== 'object') S.dailyClaimed = {};
    if (typeof S.dailyBonusClaimed !== 'boolean') S.dailyBonusClaimed = false;
    if (typeof S.lastDailyReset !== 'number') S.lastDailyReset = 0;
    if (typeof S.dailyDayIndex !== 'number') S.dailyDayIndex = 0;
    // ★ План ежедневок: при загрузке проверяем форму, готовый план
    //   проверит achievements.js (ensureDailyQuests) и пересоберёт при старой версии.
    if (!Array.isArray(S.dailyQuests)) S.dailyQuests = null;
    if (typeof S.dailyQuestsDay !== 'number') S.dailyQuestsDay = 0;
    // ★ Счётчик уничтоженных вторжениями планет за игровые сутки.
    if (typeof S.planetLossDay !== 'number') S.planetLossDay = 0;
    if (typeof S.planetLossCount !== 'number' || !isFinite(S.planetLossCount) || S.planetLossCount < 0) S.planetLossCount = 0;
    if (typeof S.boosterDay !== 'number') S.boosterDay = 0;

    // ─── 5. Лор, Журнал и Мини-игры ───
    if (!Array.isArray(S.seenLore)) S.seenLore = [];
    if (!Array.isArray(S.eventLog)) S.eventLog = [];
    if (typeof S.eventLogUnread !== 'number') S.eventLogUnread = 0;
    if (!S.seenMinigame || typeof S.seenMinigame !== 'object') S.seenMinigame = {};

    // ─── 6. Античит и Прайм ───
    if (!S.anticheat) S.anticheat = { flags: 0, reasons: [], ts: 0, prestiges: [] };
    if (!Array.isArray(S.primeCandidates)) S.primeCandidates = [];
    if (!S.primeSystem) S.primeSystem = null;
    if (typeof S.primeLastHealedAt !== 'number') S.primeLastHealedAt = 0;
    // ★ Лечим старые сейвы: Прайм мог сохраниться без флага isPrime
    // (или наоборот — флаг без данных). Обе стороны нормализуем.
    if (Array.isArray(S.otherSystems)) {
      for (let i = 0; i < S.otherSystems.length; i++) {
        const sys = S.otherSystems[i];
        if (!sys || typeof sys !== 'object') continue;
        if (sys.primeData || sys.isPrime) {
          sys.isPrime = true;
          if (!sys.primeData) {
            sys.primeData = {
              objectKey: 'blackHole',
              objectName: 'Чёрная дыра',
              objectIcon: 'blackHole',
              bonus: { dustMult: 0.25 },
              absorbRadius: 150
            };
          }
        }
      }
    }
    // Родная система тоже может быть Праймом (например, после админ-выдачи).
    if (S.primeSystem && typeof S.primeSystem === 'object') {
      if (!S.primeSystem.objectKey) S.primeSystem.objectKey = 'blackHole';
      if (!S.primeSystem.objectName) S.primeSystem.objectName = 'Чёрная дыра';
      if (!S.primeSystem.bonus) S.primeSystem.bonus = { dustMult: 0.25 };
    }

    // ★ Слияние дублей Прайм-объектов вернулось: два одинаковых объекта
    // складываются в один более редкий. Старые сейвы, накопленные без
    // слияния, чинятся сразу при загрузке; активную систему не трогаем —
    // её Прайм живёт в S.primeSystem и сольётся при вспышке.
    if (typeof mergeDuplicatePrimesInSave === 'function') {
      mergeDuplicatePrimesInSave(S);
    }

    // ─── 7. Ночной режим и защита ───
    if (!S.nightConfig || typeof S.nightConfig !== 'object') {
      S.nightConfig = { mode: 'balanced', defenseEnabled: true, cometHours: 0, expeditionPercent: 0 };
    }
    if (typeof S.nightConfig.mode !== 'string') S.nightConfig.mode = 'balanced';
    // ★ ВКЛ/ВЫКЛ вернулся: выбор игрока уважаем (false — ручной стоп),
    //   но мусор/старые сейвы без флага считаем «включено».
    if (S.nightConfig.defenseEnabled !== true && S.nightConfig.defenseEnabled !== false) {
      S.nightConfig.defenseEnabled = true;
    }
    // ★ Оплаченный срок не может быть «выключен» флагом: иначе игрок терял бы
    //   оплаченную оборону из-за старого/битого поля в сейве.
    if ((Number(S.nightDefenseExpiresAt) || 0) > Date.now() && (Number(S.nightDefenseLevel) || 0) > 0) {
      S.nightConfig.defenseEnabled = true;
    }
    if (typeof S.defensePaidMetal !== 'number' || !isFinite(S.defensePaidMetal) || S.defensePaidMetal < 0) {
      S.defensePaidMetal = 0;
    }
    if (typeof S.defenseTermSource !== 'string') S.defenseTermSource = '';
    if (typeof S.defenseStateAt !== 'number' || !isFinite(S.defenseStateAt) || S.defenseStateAt < 0) {
      S.defenseStateAt = 0;
    }
    if (typeof S.nightConfig.cometHours !== 'number') S.nightConfig.cometHours = 0;
    if (typeof S.nightConfig.expeditionPercent !== 'number') S.nightConfig.expeditionPercent = 0;
    if (typeof S.nightDefenseLevel !== 'number') S.nightDefenseLevel = 0;
    if (typeof S.nightDefenseExpiresAt !== 'number') S.nightDefenseExpiresAt = 0;
    if (typeof S.shieldUntil !== 'number') S.shieldUntil = 0;
    if (typeof S.defenseShieldUntil !== 'number') S.defenseShieldUntil = 0;
    if (typeof S.defenseStreak !== 'number') S.defenseStreak = 0;
    if (typeof S.defenseStreakBest !== 'number') S.defenseStreakBest = 0;
    if (typeof S.defenseStreakLastAt !== 'number') S.defenseStreakLastAt = 0;
    if (!S.defenseMilestones || typeof S.defenseMilestones !== 'object' || Array.isArray(S.defenseMilestones)) S.defenseMilestones = {};
    if (typeof S.offlineAttacksDone !== 'number') S.offlineAttacksDone = 0;
    if (!Array.isArray(S.trophyContracts)) S.trophyContracts = [];
    if (!Array.isArray(S.activeTrophyEffects)) S.activeTrophyEffects = [];

    // ─── 8. Камера и Настройки ───
    if (typeof S.viewMode !== 'string') S.viewMode = 'normal';
    if (typeof S.tiltX !== 'number') S.tiltX = 0;
    if (typeof S.tiltY !== 'number') S.tiltY = 0;
    if (typeof S.sessionStart !== 'number') S.sessionStart = Date.now();
    if (!S.settings) S.settings = { brightness: 1.0, sound: true };
    if (typeof S.settings.brightness !== 'number') S.settings.brightness = 1.0;
    if (typeof S.settings.sound !== 'boolean') S.settings.sound = true;
    if (typeof S.settings.pushEnabled !== 'boolean') S.settings.pushEnabled = true;

    // ─── 9. Магазин систем ───
    if (typeof S.systemIncomeBonus !== 'number') S.systemIncomeBonus = 0;
    if (!S.systemShopProgress) S.systemShopProgress = { dust: 0, energy: 0, civ: 0 };
    if (typeof S.systemShopProgress.dust !== 'number') S.systemShopProgress.dust = 0;
    if (typeof S.systemShopProgress.energy !== 'number') S.systemShopProgress.energy = 0;
    if (typeof S.systemShopProgress.civ !== 'number') S.systemShopProgress.civ = 0;
    if (typeof S.systemShopBatch !== 'number' || !isFinite(S.systemShopBatch)) S.systemShopBatch = 1;
    // ★ Снимок цен покупки системы: валидный объект с тремя неотрицательными
    //   числами, иначе сбрасываем (миграция старых сейвов).
    const shopCostSnap = S.systemShopCost;
    if (shopCostSnap && typeof shopCostSnap === 'object' &&
        Number.isFinite(Number(shopCostSnap.dust)) && Number(shopCostSnap.dust) >= 0 &&
        Number.isFinite(Number(shopCostSnap.energy)) && Number(shopCostSnap.energy) >= 0 &&
        Number.isFinite(Number(shopCostSnap.civ)) && Number(shopCostSnap.civ) >= 0) {
      S.systemShopCost = {
        dust: Math.floor(Number(shopCostSnap.dust)),
        energy: Math.floor(Number(shopCostSnap.energy)),
        civ: Math.floor(Number(shopCostSnap.civ)),
      };
    } else {
      S.systemShopCost = null;
    }
    // ★ Миграция старых сейвов: поднимаем индекс цены до текущего размера
    //   империи. После престижа prestige.js пересчитывает его от выживших.
    S.systemCostFloor = Math.max(
      0,
      Number.isFinite(Number(S.systemCostFloor)) ? Math.floor(Number(S.systemCostFloor)) : 0,
      (Number(S.systems) || 1) - 1,
      (Number(S.totalSystemsCreated) || 1) - 1
    );

    if (S.activeSystemIdx > 0 && S.otherSystems[S.activeSystemIdx] && typeof S.otherSystems[S.activeSystemIdx].incomeBonus === 'number') {
      S.systemIncomeBonus = S.otherSystems[S.activeSystemIdx].incomeBonus;
    }

    // ─── 10. MISS из missions.js ───
    if (typeof MISS !== 'undefined') {
      MISS.comets = Array.isArray(data.missComets) ? data.missComets : [];
      MISS.expeditions = Array.isArray(data.missExpeditions) ? data.missExpeditions : [];
      MISS.lastCometAt = typeof data.missLastCometAt === 'number' ? data.missLastCometAt : 0;
      MISS.lastExpeditionAt = typeof data.missLastExpeditionAt === 'number' ? data.missLastExpeditionAt : 0;
    }

    // ─── 11. Восстановление планет (от битых данных) ───
    if (S.planets) {
      S.planets = S.planets.filter(p => p && typeof p === 'object' && isFinite(p.baseOrbitR));
      
      for (let i = 0; i < S.planets.length; i++) {
        const p = S.planets[i];
        if (!isFinite(p.baseOrbitR) || p.baseOrbitR <= 0) p.baseOrbitR = p.orbitR || 100;
        if (!isFinite(p.orbitR) || p.orbitR <= 0) p.orbitR = p.baseOrbitR;

        // Миграция старых сейвов на новые орбиты
        if (p.baseOrbitR < getOrbitR(0)) {
          let bestOrbit = p.baseOrbitR;
          let minDiff = Infinity;
          for (let j = 0; j < 8; j++) {
            const oR = getOrbitR(j);
            const diff = Math.abs(p.baseOrbitR - oR);
            if (diff < minDiff) { minDiff = diff; bestOrbit = oR; }
          }
          p.baseOrbitR = bestOrbit;
          p.orbitR = bestOrbit;
        }

        if (typeof p.forming !== 'boolean') p.forming = false;
        if (!isFinite(p.mass) || p.mass <= 0) p.mass = 1.0;
        if (!isFinite(p.diameter) || p.diameter <= 0) p.diameter = 1.0;
        if (!isFinite(p.angle) || p.angle === 0) p.angle = Math.random() * Math.PI * 2;
        if (!isFinite(p.speed) || p.speed <= 0) p.speed = 0.2 / Math.pow((p.baseOrbitR || 100) / 90, 1.5);
        if (!p.moons) p.moons = [];
        if (!isFinite(p.precession)) p.precession = 0;
        if (!isFinite(p.trueAnomaly)) p.trueAnomaly = p.angle || 0;
      }
    }

    // ─── 12. Автокоррекция фазы (защита от залипания) ───
    // В ранних фазах звезды быть не должно — чистим залипший starType из старых сейвов,
    // иначе включится панорамирование и тапы/драг перестанут работать
    if ((S.stage === 'cloud' || S.stage === 'condense' || S.stage === 'protostar') && (S.dustTotal || 0) < 10000) {
      S.starType = null;
    }
    if (S.stage === 'firstPlanet' && S.planets && S.planets.length > 0) {
      S.stage = 'system';
    }
    if (S.stage === 'system' && S.prestigeLevel > 0) {
      S.stage = 'galaxy';
    }
    if (S.stage === 'galaxy') {
      S.activeMinigame = null;
    }

    S.vis.collapse = S.starType ? 1 : (S.stage === 'condense' ? 0.3 : 0);
    // ★ Постоянная настройка звука важнее значения из сейва/облака.
    if (typeof applySoundPref === 'function') applySoundPref();
  } catch (e) { console.warn('load error', e); }
}

// ═══════════════════════════════════════════════════════════════
//  ЭКСПОРТ
// ═══════════════════════════════════════════════════════════════
function resetGame() {
  isResetting = true;
  // ★ Синхронные флаги для cloudsave.js (защита от восстановления облачного сейва)
  try {
    window.isResetting = true;
    if (typeof S === 'object' && S) S.isResetting = true;
  } catch (e) { /* ignore */ }
  // ★ Метка переживает location.reload(), чтобы syncCloudOnStart() не вернул старый сейв
  try { localStorage.setItem('accretion_reset_pending', '1'); } catch (e) { /* ignore */ }
  // ★ Чистый сейв обязан уйти в облако даже если игрок сразу закроет игру.
  if (typeof markCloudDirty === 'function') markCloudDirty();
  localStorage.removeItem(SAVE_KEY);
  resetStateValues();
  setTimeout(function() { location.reload(); }, 50);
}

window.S = S;
window.saveGame = saveGame;
window.loadGame = loadGame;
window.resetGame = resetGame;
window.switchToSystem = switchToSystem;
