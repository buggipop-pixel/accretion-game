// ═══════════════════════════════════════════════════════════════
//  INVASIONS.JS — Вторжения на системы и планеты
// ═══════════════════════════════════════════════════════════════

function isPlanetInvaded(planet) {
  if (!S.invasions) return false;
  for (let i = 0; i < S.invasions.length; i++) {
    if (S.invasions[i].targetType === 'planet' && S.invasions[i].planetSeed === planet.seed) return true;
  }
  return false;
}
window.isPlanetInvaded = isPlanetInvaded;

function hasActiveInvasions() {
  return S.invasions && S.invasions.length > 0;
}
window.hasActiveInvasions = hasActiveInvasions;

// ─── ФЛОТ КАК АВТООБОРОНА ───────────────────────────────────────
// Корабли из Верфи больше не сбивают врагов «сами по себе»: автообороной
// управляет только активированный флот. Активировать его можно, лишь
// когда активна Автоборона уровня FLEET_CFG.activationDefenseLevel (5).

function fleetShipTotal() {
  let total = 0;
  if (!S.fleet) return 0;
  for (const key in FLEET_CFG.ships) {
    total += Math.max(0, Math.floor(Number(S.fleet[key]) || 0));
  }
  return total;
}

function fleetDps() {
  let dps = 0;
  if (!S.fleet) return 0;
  for (const key in FLEET_CFG.ships) {
    const cfg = FLEET_CFG.ships[key];
    const count = Math.max(0, Number(S.fleet[key]) || 0);
    dps += count * (Number(cfg.damage) || 0) * (Number(cfg.fireRate) || 0);
  }
  return dps;
}

function fleetDefenseLevelReq() {
  return 0; // флоту больше не нужна Автоборона определённого уровня
}

// ★ Флот всегда готов, если в Верфи есть хотя бы один корабль.
//   Раньше требовалась активная Автоборона ур.5 — игрок покупал флот,
//   но он «спал». Теперь купленные корабли работают всегда.
function fleetDefenseReady(now) {
  return fleetShipTotal() > 0;
}

function isFleetActive(now) {
  return fleetShipTotal() > 0;
}

// Наносит накопленный урон флота кораблям вторжения. HP врагов хранится
// в сейве вместе с кораблями; для старых сейвов HP проставляется лениво.
function applyFleetAutoDefense(inv, dt) {
  let destroyed = 0;
  const dps = fleetDps();
  if (!(dps > 0) || !Array.isArray(inv.ships)) return 0;
  if (!Array.isArray(inv.fleetShots)) inv.fleetShots = [];
  const fallbackHp = Math.max(1, Number(FLEET_CFG.invaderShipHp) || 100);
  inv.fleetDmgAcc = (Number(inv.fleetDmgAcc) || 0) + dps * dt;
  for (let s = 0; s < inv.ships.length && inv.fleetDmgAcc > 0; s++) {
    const ship = inv.ships[s];
    if (ship.destroyed) continue;
    // ★ ФИКС «воскрешения» кораблей: раньше при hp <= 0 HP восстанавливался
    //   до максимума (для старых сейвов), и уже убитые корабли оживали
    //   после перезахода/раскрытия системы. Восстанавливаем ТОЛЬКО если
    //   HP вообще не число (легаси-сейв), а нулевой HP = уничтоженный корабль.
    const shipMax = Math.max(1, Number(ship.maxHp) || fallbackHp);
    if (typeof ship.hp !== 'number' || !isFinite(ship.hp)) { ship.hp = shipMax; }
    if (ship.hp <= 0) { ship.hp = 0; ship.destroyed = true; continue; }
    const hit = Math.min(inv.fleetDmgAcc, ship.hp);
    ship.hp -= hit;
    inv.fleetDmgAcc -= hit;
    if (ship.hp <= 0) {
      ship.hp = 0;
      ship.destroyed = true;
      destroyed++;
      // ★ Флот тоже приносит награду за сбитый корабль (доля — bountyIncome.fleetKillShare).
      if (typeof grantFleetKillReward === 'function') grantFleetKillReward(inv, ship);
    }
  }

  // Визуализация: ~12 трассеров в секунду, пока флот ведёт огонь.
  inv.fleetShotAcc = (Number(inv.fleetShotAcc) || 0) + dt;
  if (inv.fleetShotAcc >= 0.08) {
    inv.fleetShotAcc -= 0.08;
    const aliveIdx = [];
    for (let s = 0; s < inv.ships.length; s++) if (!inv.ships[s].destroyed) aliveIdx.push(s);
    if (aliveIdx.length > 0) {
      const targetIdx = aliveIdx[Math.floor(Math.random() * aliveIdx.length)];
      inv.fleetShots.push({ startAt: Date.now(), targetIdx: targetIdx });
    }
  }
  if (!inv.fleetEngaged) {
    inv.fleetEngaged = true;
    if (inv.notified && typeof toast === 'function') {
      toast('🚀 Флот в бой', 'Автооборона ур.' + activeDefenseLevel());
    }
    if (typeof notifyFleetEvent === 'function') {
      notifyFleetEvent('Флот вступил в бой', [
        '🚀 Кораблей в строю: ' + fleetShipTotal(),
        '🎯 Цель: ' + (inv.planetName || inv.systemName || 'система'),
        '⚔️ Сложность: ' + (Number(inv.difficulty) || 1) + '/3',
      ], 'fleet_engage:' + inv.id);
    }
  }
  return destroyed;
}

window.fleetShipTotal = fleetShipTotal;
window.fleetDps = fleetDps;
window.fleetDefenseLevelReq = fleetDefenseLevelReq;
window.fleetDefenseReady = fleetDefenseReady;
window.isFleetActive = isFleetActive;

// ─── Выбор сложности ────────────────────────────────────────────
function rollInvasionTier() {
  const tiers = INVASION_CFG.tiers;
  const r = Math.random();
  let acc = 0;
  for (const key in tiers) {
    acc += tiers[key].weight;
    if (r < acc) return key;
  }
  return 'scout';
}

// ★ Насколько сильнее эскадра на текущей стадии игрока.
//   HP/урон врагов умножены на логарифм размера империи и металлов флота:
//   иначе на 7500 планет один клик сносит эскадру и вторжение перестаёт
//   быть угрозой.
function invasionThreatScale() {
  const cfg = (INVASION_CFG && INVASION_CFG.scale) || {};
  const maxMult = Math.max(1, Number(cfg.maxMult) || 4.5);
  let planets = 0;
  try {
    planets = (typeof totalPlanetCount === 'function') ? Math.max(0, Number(totalPlanetCount()) || 0) : 0;
  } catch (e) { planets = 0; }
  let fleetMetals = 0;
  try {
    fleetMetals = (typeof fleetMetalValue === 'function') ? Math.max(0, Number(fleetMetalValue()) || 0) : 0;
  } catch (e) { fleetMetals = 0; }
  const planetsPart = Math.log10(1 + planets) * (Number(cfg.planetsMult) || 0.6);
  const div = Math.max(1, Number(cfg.fleetValueDiv) || 10000);
  const fleetPart = Math.log10(1 + fleetMetals / div) * (Number(cfg.fleetMult) || 0.35);
  const mult = 1 + planetsPart + fleetPart;
  return Math.max(1, Math.min(maxMult, mult));
}
window.invasionThreatScale = invasionThreatScale;
// ─── Создание кораблей ──────────────────────────────────────────
// ★ Доход игрока в час по ресурсу — база для масштабирования баунти.
//   Раньше баунти зависело только от силы эскадры (кап ×4.5), поэтому на
//   большой империи награда за корабль была на порядки меньше его цены.
function invasionIncomePerHour(kind) {
  try {
    if (kind === 'dust' && typeof dustPerSec === 'function') return Math.max(0, Number(dustPerSec()) || 0) * 3600;
    if (kind === 'metals' && typeof metalsPerSec === 'function') return Math.max(0, Number(metalsPerSec()) || 0) * 3600;
    if (kind === 'energy' && typeof energyPerSec === 'function') return Math.max(0, Number(energyPerSec()) || 0) * 3600;
    if (kind === 'civ' && typeof civPerSec === 'function') return Math.max(0, Number(civPerSec()) || 0) * 3600;
  } catch (e) { /* в тестах экономики может не быть */ }
  return 0;
}
window.invasionIncomePerHour = invasionIncomePerHour;

// ★ Награда за корабль = max(базовое баунти, доля ЧАСОВОГО дохода игрока).
//   Руководство: INVASION_CFG.bountyIncome.hoursByType / kindMult.
function invasionBountyAmounts(typeKey, bounty, shipPower, diffScale, threatScale) {
  const cfg = (INVASION_CFG && INVASION_CFG.bountyIncome) || {};
  const hoursMap = cfg.hoursByType || {};
  const kindMult = cfg.kindMult || {};
  const maxHours = Math.max(0, Number(cfg.maxHours) || 0);
  const hours = Math.min(maxHours, Math.max(0, Number(hoursMap[typeKey]) || 0));
  const legacy = Math.max(0, Number(shipPower) || 0) * Math.max(0, Number(diffScale) || 0) * Math.max(1, Number(threatScale) || 1);
  const out = {};
  const kinds = ['metals', 'dust', 'energy', 'civ'];
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const base = (Number(bounty[kind]) || 0) * legacy;
    const mult = Math.max(0, Number(kindMult[kind]) || 0);
    const income = invasionIncomePerHour(kind) * hours * mult;
    out[kind] = Math.max(base, income);
  }
  return out;
}
window.invasionBountyAmounts = invasionBountyAmounts;

function makeShips(count, opts) {
  opts = opts || {};
  const cfg = INVASION_CFG || {};
  const types = cfg.shipTypes || {};
  const tierKey = opts.tierKey || 'raid';
  const tier = (cfg.tiers && cfg.tiers[tierKey]) || {};
  const difficulty = Math.max(1, Math.min(3, Number(opts.difficulty || tier.difficulty) || 1));
  const pool = (Array.isArray(tier.shipTypes) && tier.shipTypes.length)
    ? tier.shipTypes
    : Object.keys(types);
  const pMin = Number(tier.powerMin) || 0.6;
  const pMax = Number(tier.powerMax) || 1.2;
  const fleetPower = (Number(opts.power) > 0)
    ? Number(opts.power)
    : (pMin + Math.random() * Math.max(0, pMax - pMin));
  const n = Math.max(0, Math.floor(Number(count) || 0));
  // ★ Эскадра масштабируется от размера империи (см. invasionThreatScale).
  const threatScale = invasionThreatScale();
  const dmgScale = Math.sqrt(threatScale);
  const ships = [];
  for (let i = 0; i < n; i++) {
    const typeKey = pool[Math.floor(Math.random() * pool.length)] || 'fighter';
    const type = types[typeKey] || {};
    // У каждого корабля своя случайная мощность ±25% от силы эскадры.
    const shipPower = fleetPower * (0.75 + Math.random() * 0.5);
    const diffScale = 1 + (difficulty - 1) * 0.25;
    const maxHp = Math.max(1, Math.round((Number(type.hp) || 45) * shipPower * diffScale * threatScale));
    const rawBounty = type.bounty || {};
    const amounts = invasionBountyAmounts(typeKey, rawBounty, shipPower, diffScale, threatScale);
    ships.push({
      type: typeKey,
      name: type.name || typeKey,
      color: type.color || '#ff5e5e',
      size: Number(type.size) || 1,
      power: Math.round(shipPower * 100) / 100,
      damage: Math.max(0, (Number(type.damage) || 2) * shipPower * dmgScale),
      bounty: {
        metals: Math.round(amounts.metals),
        dust: Math.round(amounts.dust),
        energy: Math.round(amounts.energy),
        civ: Math.round(amounts.civ * 1000) / 1000,
      },
      angle: (n > 0 ? (i / n) * Math.PI * 2 : 0) + Math.random() * 0.5,
      dist: 1.2 + Math.random() * 0.6,
      speed: (Number(type.speed) || 1) * (0.8 + Math.random() * 0.4),
      hp: maxHp,
      maxHp: maxHp,
      destroyed: false,
    });
  }
  return ships;
}

// Случайное число кораблей/сила эскадры по сложности.
function rollInvasionShips(tierKey) {
  const tier = (INVASION_CFG.tiers && INVASION_CFG.tiers[tierKey]) || {};
  const min = Math.max(1, Math.floor(Number(tier.shipsMin) || Number(INVASION_CFG.shipsBase) || 1));
  const max = Math.max(min, Math.floor(Number(tier.shipsMax) || Number(INVASION_CFG.shipsMax) || min));
  const count = min + Math.floor(Math.random() * (max - min + 1));
  return { count: count, ships: makeShips(count, { tierKey: tierKey }) };
}

// Урон ручного клика по кораблю вторжения.
function invasionClickDamage() {
  const cfg = (INVASION_CFG && INVASION_CFG.manual) || {};
  const defLvl = (typeof activeDefenseLevel === 'function') ? activeDefenseLevel() : 0;
  const dps = (typeof fleetDps === 'function') ? fleetDps() : 0;
  const raw = (Number(cfg.clickDamageBase) || 22)
    + defLvl * (Number(cfg.clickDamagePerDefenseLevel) || 14)
    + dps * (Number(cfg.clickDamagePerFleetDps) || 0.35);
  return Math.max(1, Math.min(Number(cfg.clickDamageMax) || 260, Math.round(raw)));
}
window.invasionClickDamage = invasionClickDamage;

// ─── Запуск вторжения ───────────────────────────────────────────
function spawnInvasion() {
  const now = Date.now();
  // Премиум-щит: пока активен, вторжения не создаются вообще.
  // ★ Премиум-щит и щит обороны останавливают вторжения; события мира
  //   закрывает только премиум-щит (см. isShieldActive).
  if ((typeof isShieldActive === 'function') ? isShieldActive(now) : (S.shieldUntil && S.shieldUntil > now)) return;
  if (typeof isDefenseShieldActive === 'function' && isDefenseShieldActive(now)) return;
  // ★ Потолок одновременных эскадр: атаки чаще, но не бесконечный конвейер.
  const maxActive = Math.max(1, Number(INVASION_CFG.maxActive) || 3);
  if (Array.isArray(S.invasions) && S.invasions.length >= maxActive) return;
  const tierKey = rollInvasionTier();
  const tier = INVASION_CFG.tiers[tierKey];

  // ★ Определяем цель: если систем > 1 или мы в галактике — бьем по системе
  if (S.stage === 'galaxy' || S.systems > 1) {
    // ★ Прайм-системы неприступны: вторжение выбирает только обычные системы
    const availableSystems = [];
    if (!isPrimeSystemAt(0)) availableSystems.push(0);
    for (let i = 1; i < S.otherSystems.length; i++) {
      if (S.otherSystems[i] && !isPrimeSystemAt(i)) availableSystems.push(i);
    }
    if (availableSystems.length === 0) {
      // Все системы — Прайм: атаковать некого.
      return;
    }
    
    const targetIdx = availableSystems[Math.floor(Math.random() * availableSystems.length)];
    const isActive = (targetIdx === S.activeSystemIdx && S.stage === 'system');
    const sysName = targetIdx === 0 ? 'Родная' : S.otherSystems[targetIdx].name;

    const rolled = rollInvasionShips(tierKey);
    const inv = {
      id: Math.random().toString(36).slice(2),
      tierKey: tierKey,
      difficulty: Math.max(1, Math.min(3, Number(tier.difficulty) || 1)),
      targetType: 'system',
      systemIdx: targetIdx,
      systemName: sysName,
      ships: rolled.ships,
      shipsTotal: rolled.count,
      fleetShots: [],
      spawnedAt: now,
      robberyEndsAt: now + INVASION_CFG.robberyDuration,
      destructionEndsAt: now + INVASION_CFG.totalDuration,
      hp: 200,
      maxHp: 200,
      stolen: 0,
      drainedEnergy: 0,
      drainedCiv: 0,
      stolenMetals: 0,
      defenseBroken: false,
      notified: true,
    };
    S.invasions.push(inv);

    // ★ Подробное уведомление в Telegram: сложность, состав, прочность.
    if (typeof notifyInvasionStart === 'function') notifyInvasionStart(inv);
    // ★ Журнал событий ведём всегда, включая галактическую стадию:
    // иначе атака на другую систему не видна в игре.
    if (typeof addEvent === 'function') {
      addEvent('invasion_spawn', tier.label + ': атакована система «' + sysName + '»', { meta: { systemIdx: targetIdx, tierKey: tierKey, tierLabel: tier.label, difficulty: inv.difficulty, ships: rolled.count, systemName: sysName, robberyMinutes: Math.round(INVASION_CFG.robberyDuration / 60000), destructionMinutes: Math.round(INVASION_CFG.destructionDuration / 60000), source: 'live' } });
    }
    // Тост не дублируем, только если игрок уже смотрит на атакованную систему.
    if (!isActive) {
      toast('⚔️ Вторжение!', 'Атакована система «' + sysName + '»');
      if (typeof playSFX === 'function') playSFX('invasion');
    }
    return;
  }

  // ★ Если система всего одна — бьём СРАЗУ ПО НЕСКОЛЬКИМ планетам (tier.targets)
  // Прайм-система не может быть целью вторжения вообще.
  if (S.primeSystem) return;
  const active = S.planets.filter(function(p) { return !p.forming && !isPlanetInvaded(p) && !(p.disabledUntil > now); });
  if (active.length === 0) return;

  const wantTargets = Math.max(1, Math.min(tier.targets || 1, active.length));
  const waveId = 'w' + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const victimNames = [];
  const victimSeeds = [];
  let firstWaveInv = null;
  let waveShipsTotal = 0;   // ★ все корабли волны, а не только первой цели
  let waveHpTotal = 0;

  for (let t = 0; t < wantTargets; t++) {
    const idx = Math.floor(Math.random() * active.length);
    const victim = active.splice(idx, 1)[0];
    if (!victim) break;
    victimNames.push(PLANET_TYPES[victim.type].name);
    victimSeeds.push(victim.seed);

    const rolledP = rollInvasionShips(tierKey);
    const pinv = {
      id: Math.random().toString(36).slice(2),
      waveId: waveId,
      tierKey: tierKey,
      difficulty: Math.max(1, Math.min(3, Number(tier.difficulty) || 1)),
      targetType: 'planet',
      systemIdx: S.activeSystemIdx,
      planetSeed: victim.seed,
      planetName: PLANET_TYPES[victim.type].name,
      ships: rolledP.ships,
      shipsTotal: rolledP.count,
      fleetShots: [],
      spawnedAt: now,
      robberyEndsAt: now + INVASION_CFG.robberyDuration,
      destructionEndsAt: now + INVASION_CFG.totalDuration,
      hp: INVASION_CFG.planetMaxHP,
      maxHp: INVASION_CFG.planetMaxHP,
      stolen: 0,
      drainedEnergy: 0,
      drainedCiv: 0,
      stolenMetals: 0,
      defenseBroken: false,
      notified: true,
    };
    S.invasions.push(pinv);
    waveShipsTotal += rolledP.ships.length;
    for (let ws = 0; ws < rolledP.ships.length; ws++) waveHpTotal += Math.max(0, Number(rolledP.ships[ws].hp) || 0);
    if (!firstWaveInv) firstWaveInv = pinv;
  }
  if (wantTargets === 0) return;
  // ★ Одно уведомление о старте на всю волну (раньше — по одному на планету).
  //   ★ Плюс общий счёт кораблей волны: раньше в пуш попадала только
  //   первая цель, и после открытия системы «внезапно» было больше кораблей.
  if (firstWaveInv && typeof notifyInvasionStart === 'function') {
    const extra = [];
    if (wantTargets > 1) extra.push('🪐 Цели волны: ' + victimNames.join(', '));
    extra.push('🛸 Всего кораблей в волне: ' + waveShipsTotal + ' · ' + Math.round(waveHpTotal) + ' HP');
    notifyInvasionStart(firstWaveInv, extra);
  }

  toast('⚔️ ' + tier.label + '!', wantTargets > 1 ? ('Атаковано планет: ' + wantTargets) : (victimNames[0] + ' атакована'));
  if (typeof playSFX === 'function') playSFX('invasion');
  if (typeof addEvent === 'function') addEvent('invasion_spawn', tier.label + ': ' + victimNames.join(', '), { meta: { systemIdx: S.activeSystemIdx, planetSeed: victimSeeds[0], tierKey: tierKey, tierLabel: tier.label, difficulty: Math.max(1, Math.min(3, Number(tier.difficulty) || 1)), planetNames: victimNames.join(', '), source: 'live' } });
}

// ─── Урон второго порядка: оккупация, уничтожение и простой планет ──

// ★ План уничтожения планет для прорвавшейся эскадры.
//   Уровень запустения (офлайн) добавляет шанс и количество.
function invasionDestructionPlan(tier, level) {
  // ★ Считает economy.js: там же живёт разброс по системам
  //   (destroyPlanetsAcrossEmpire). Без него — не разрушаем.
  if (typeof invasionDestroySettings === 'function') return invasionDestroySettings(tier, level);
  return null;
}

// ★ В какой системе лежит планета (-1 = не найдена).
function findPlanetSystemIdx(planet) {
  if (!planet) return -1;
  if (Array.isArray(S.planets) && S.planets.indexOf(planet) >= 0) return S.activeSystemIdx;
  if (Array.isArray(S.otherSystems)) {
    for (let i = 0; i < S.otherSystems.length; i++) {
      const sys = S.otherSystems[i];
      if (sys && Array.isArray(sys.planets) && sys.planets.indexOf(planet) >= 0) return i;
    }
  }
  return -1;
}
window.findPlanetSystemIdx = findPlanetSystemIdx;

// ★ Убрать планету из системы. Используется и офлайн-ударом, и живьём.
//   Возвращает true, если планета была удалена.
function removePlanetFromSystem(systemIdx, planet, reason) {
  if (!planet) return false;
  const idx = (typeof systemIdx === 'number' && isFinite(systemIdx)) ? systemIdx : S.activeSystemIdx;
  let arr = null;
  if (idx === S.activeSystemIdx) {
    arr = S.planets;
  } else {
    const sys = (Array.isArray(S.otherSystems)) ? S.otherSystems[idx] : null;
    arr = (sys && Array.isArray(sys.planets)) ? sys.planets : null;
  }
  if (!Array.isArray(arr)) return false;
  const at = arr.indexOf(planet);
  if (at < 0) return false;
  arr.splice(at, 1);
  if (!S.stats) S.stats = {};
  S.stats.planetsLost = (Number(S.stats.planetsLost) || 0) + 1;
  return true;
}

function planetNameOf(p) {
  const pt = (p && typeof PLANET_TYPES !== 'undefined') ? PLANET_TYPES[p.type] : null;
  return (pt && pt.name) || 'Планета';
}

// ★ Уничтожает часть планет атакованной системы (сначала ту, что бьют).
//   Возвращает число уничтожённых планет.
function applyInvasionDestruction(inv, planets, victim, systemIdx, level) {
  if (!inv) return 0;
  const tier = (INVASION_CFG.tiers && INVASION_CFG.tiers[inv.tierKey]) || INVASION_CFG.tiers.raid;
  const plan = invasionDestructionPlan(tier, level);
  if (!plan) return 0;
  if (!(Math.random() < plan.chance)) return 0;
  // ★ Масштаб от империи: сначала бьём атакованную систему, остаток
  //   разносим по другим — иначе на тысячах систем урон незаметен.
  const destroyed = (typeof destroyPlanetsAcrossEmpire === 'function')
    ? destroyPlanetsAcrossEmpire(plan.count, { systemIdx: systemIdx, planet: victim, level: level })
    : [];
  if (destroyed.length === 0) return 0;

  const systemsHit = new Set(destroyed.map(function (d) { return d.systemIdx; })).size;
  const totalNow = (typeof totalPlanetCount === 'function') ? Math.max(0, Number(totalPlanetCount()) || 0) : 0;
  const totalBefore = totalNow + destroyed.length;
  const pct = totalBefore > 0 ? (destroyed.length / totalBefore) * 100 : 0;
  const pctLabel = pct >= 10 ? String(Math.round(pct)) : pct.toFixed(1);
  inv.destroyedPlanets = (Number(inv.destroyedPlanets) || 0) + destroyed.length;
  inv.destroyedSystems = (Number(inv.destroyedSystems) || 0) + systemsHit;
  inv.destroyedShare = Math.max(Number(inv.destroyedShare) || 0, pct);
  if (typeof addEvent === 'function') {
    addEvent('invasion_destroy', 'Уничтожено планет: ' + destroyed.length + ' (' + pctLabel + '% империи) в ' + systemsHit + ' системах', { meta: {
      systemIdx: systemIdx, tierKey: inv.tierKey, difficulty: Number(inv.difficulty) || 1,
      planetsDestroyed: destroyed.length, systemsHit: systemsHit, sharePct: Math.round(pct * 100) / 100, source: 'live',
    } });
  }
  if (inv.notified && typeof toast === 'function') {
    toast('💀 Планеты уничтожены', destroyed.length + ' шт. (' + pctLabel + '% империи) · систем: ' + systemsHit);
  }
  inv.destroyedPct = pctLabel;
  return destroyed.length;
}

function applyInvasionAftermath(inv, victim) {
  // ★ Прайм-система не получает урона от вторжений
  if (inv && typeof inv.systemIdx === 'number' && typeof isPrimeSystemAt === 'function' && isPrimeSystemAt(inv.systemIdx)) return;
  const tier = INVASION_CFG.tiers[inv.tierKey] || INVASION_CFG.tiers.raid;
  const now = Date.now();

  // 1) штраф к доходу — один раз на волну
  if (!inv.waveId || S.invasionWaveApplied !== inv.waveId) {
    S.invasionWaveApplied = inv.waveId || ('solo' + now);
    const pct = tier.debuffPct || 0;
    const durH = tier.debuffHours || 0;
    if (pct > 0 && durH > 0) {
      const cur = (S.invasionDebuff && S.invasionDebuff.until > now) ? (Number(S.invasionDebuff.pct) || 0) : 0;
      S.invasionDebuff = {
        pct: Math.min(INVASION_CFG.debuffStackCap || 0.6, cur + pct),
        until: Math.max((S.invasionDebuff && S.invasionDebuff.until) || 0, now + durH * 3600 * 1000),
      };
      inv.debuffPct = Math.max(Number(inv.debuffPct) || 0, pct);
      inv.debuffHours = Math.max(Number(inv.debuffHours) || 0, durH);
      if (typeof toast === 'function') toast('⚠️ Оккупация', 'Доход −' + Math.round(pct * 100) + '% на ' + durH.toFixed(1) + ' ч');
    }
  }

  // 2) планеты: часть может быть УНИЧТОЖЕНА, остальные простаивают
  const targetIdx = (typeof inv.systemIdx === 'number') ? inv.systemIdx : S.activeSystemIdx;
  // ★ Прайм-система неуязвима, даже если вторжение пришло по старому сейву.
  if (typeof isPrimeSystemAt === 'function' && isPrimeSystemAt(targetIdx)) return;
  const targetSys = (targetIdx !== S.activeSystemIdx && S.otherSystems) ? S.otherSystems[targetIdx] : null;
  // ★ Не роняем урон на активную систему, если цель почему-то исчезла.
  if (targetIdx !== S.activeSystemIdx && (!targetSys || !Array.isArray(targetSys.planets))) return;
  // Урон идёт по планетам ИМЕННО той системы, которую атаковали, а не по активной.
  const targetPlanets = (targetSys && Array.isArray(targetSys.planets)) ? targetSys.planets : (S.planets || []);

  const direct = victim || targetPlanets.find(function(p) { return p.seed === inv.planetSeed; });
  // ★ Сначала разрушение: прорвавшееся вторжение стирает планеты, а не только
  //   выключает их. minPlanetsLeft в конфиге не даёт системе остаться пустой.
  applyInvasionDestruction(inv, targetPlanets, direct, targetIdx, Number(inv.neglectLevel) || 0);

  const victims = [];
  if (direct && targetPlanets.indexOf(direct) >= 0) victims.push(direct);
  if (!direct && targetPlanets.length > 1) {
    const pool = targetPlanets.filter(function(p) { return !p.forming && !(p.disabledUntil > now); });
    const need = Math.min(tier.disablePlanets || 1, pool.length - 1);
    for (let i = 0; i < need; i++) {
      const idx = Math.floor(Math.random() * pool.length);
      victims.push(pool.splice(idx, 1)[0]);
    }
  }
  const dur = (tier.disableHours || 2) * 3600 * 1000;
  let disabledCount = 0;
  for (const p of victims) {
    if (!p) continue;
    if (targetPlanets.length <= 1) break;  // последнюю планету не выключаем
    p.disabledUntil = now + dur; disabledCount++;
  }
  inv.disabledPlanets = Math.max(Number(inv.disabledPlanets) || 0, disabledCount);
}

window.applyInvasionAftermath = applyInvasionAftermath;

// Живое ограбление: каждое успешное вторжение тянет ВСЕ ресурсы —
// пыль, ⚡, 🧬 и ⚙ — пропорционально theftMin и длительности грабежа.
function applyLiveRobbery(inv, tier, dt, divisor) {
  if (!(dt > 0)) return;
  const durSec = Math.max(1, (INVASION_CFG.robberyDuration || 45 * 60 * 1000) / 1000);
  const share = Math.min(1, dt / durSec);
  const minutes = (tier.theftMin || 0) / Math.max(1, divisor || 1);
  const steal = (available, ratePerSec) => {
    const total = Math.max(0, Number(ratePerSec) || 0) * minutes * 60;
    return Math.min(Math.max(0, Number(available) || 0), total * share);
  };

  const d = steal(S.dust, dustPerSec());
  if (d > 0) { S.dust -= d; inv.stolen = (inv.stolen || 0) + d; }
  const e = steal(S.energy, energyPerSec());
  if (e > 0) { S.energy -= e; inv.drainedEnergy = (inv.drainedEnergy || 0) + e; }
  const c = steal(S.civLevel, civPerSec());
  if (c > 0) { S.civLevel -= c; inv.drainedCiv = (inv.drainedCiv || 0) + c; }
  const m = steal(S.metalAmount, metalsPerSec());
  if (m > 0) { S.metalAmount -= m; inv.stolenMetals = (inv.stolenMetals || 0) + m; }
}

// ─── Награда за ручное уничтожение корабля ────────────────────────
// Игрок, который сам сбивает вражеские корабли, получает ресурсы —
// это и есть «хороший буст» за активную игру вместо ожидания флота.
// ★ Единый расчёт награды за сбитый корабль.
//   opts.share — доля баунти (флот сбивает за меньшую долю, чем ручной клик);
//   opts.countKill — засчитывать ли убийство в счётчик игрока.
function grantKillReward(inv, ship, opts) {
  opts = opts || {};
  const share = (opts.share === undefined || opts.share === null) ? 1 : Math.max(0, Number(opts.share) || 0);
  if (share <= 0) return { metals: 0, dust: 0, energy: 0, civ: 0 };
  const b = (ship && ship.bounty) || {};
  const manual = (INVASION_CFG && INVASION_CFG.manual) || {};
  const mult = Number(manual.rewardMult) || 1;
  const diffMult = (manual.difficultyBonus && manual.difficultyBonus[inv.difficulty]) || 1;
  const k = mult * diffMult * share;
  const metals = Math.round((Number(b.metals) || 0) * k);
  const dust = Math.round((Number(b.dust) || 0) * k);
  const energy = Math.round((Number(b.energy) || 0) * k);
  const civ = (Number(b.civ) || 0) * k;
  if (metals) S.metalAmount = (Number(S.metalAmount) || 0) + metals;
  if (dust) { S.dust = (Number(S.dust) || 0) + dust; S.dustTotal = (Number(S.dustTotal) || 0) + dust; }
  if (energy) S.energy = (Number(S.energy) || 0) + energy;
  if (civ) S.civLevel = (Number(S.civLevel) || 0) + civ;
  inv.bountyMetals = (Number(inv.bountyMetals) || 0) + metals;
  inv.bountyDust = (Number(inv.bountyDust) || 0) + dust;
  inv.bountyEnergy = (Number(inv.bountyEnergy) || 0) + energy;
  inv.bountyCiv = (Number(inv.bountyCiv) || 0) + civ;
  if (opts.countKill !== false) inv.shipsKilledByPlayer = (Number(inv.shipsKilledByPlayer) || 0) + 1;
  return { metals: metals, dust: dust, energy: energy, civ: civ };
}

// Награда за ручное уничтожение: полный баунти ×difficultyBonus.
function grantManualKillReward(inv, ship) {
  return grantKillReward(inv, ship, { share: 1, countKill: true });
}
window.grantManualKillReward = grantManualKillReward;

// Награда за корабль, сбитый флотом: доля баунти, без зачёта «ручного» килла.
function grantFleetKillReward(inv, ship) {
  const cfg = (INVASION_CFG && INVASION_CFG.bountyIncome) || {};
  const share = Math.max(0, Math.min(1, Number(cfg.fleetKillShare) || 0));
  return grantKillReward(inv, ship, { share: share, countKill: false });
}
window.grantFleetKillReward = grantFleetKillReward;

// ─── Вражеский огонь по флоту ──────────────────────────────────────
// Пока эскадра жива, она повреждает корабли игрока. Потерянные корабли
// списываются из S.fleet и сопровождаются уведомлением.
function applyEnemyFireToFleet(inv, dt) {
  const cfg = (INVASION_CFG && INVASION_CFG.enemyFire) || {};
  if (!(dt > 0) || !Array.isArray(inv.ships) || !S.fleet) return 0;
  let alive = 0, dps = 0;
  for (let i = 0; i < inv.ships.length; i++) {
    const ship = inv.ships[i];
    if (!ship || ship.destroyed) continue;
    alive++;
    dps += Math.max(0, Number(ship.damage) || 0);
  }
  if (alive === 0) return 0;
  // ★ Потолок вражеского огня тоже растёт с империей: иначе на большом флоте
  //   эскадра не успевает нанести урон и вторжение снова становится безобидным.
  const fireScale = invasionThreatScale();
  const dmgPerSec = Math.min((Number(cfg.capDamagePerSec) || 6) * fireScale,
    dps * (Number(cfg.perShipDamagePerSec) || 0.9));
  inv.enemyDmgAcc = (Number(inv.enemyDmgAcc) || 0) + dmgPerSec * dt;
  let lost = 0;
  const order = ['interceptor', 'cruiser', 'dreadnought'];
  while (inv.enemyDmgAcc > 0) {
    let key = null;
    for (let i = 0; i < order.length; i++) {
      if ((Number(S.fleet[order[i]]) || 0) > 0) { key = order[i]; break; }
    }
    if (!key) { inv.enemyDmgAcc = 0; break; }
    const hp = Math.max(1, Number(FLEET_CFG.ships[key].hp) || 20);
    if (inv.enemyDmgAcc >= hp) {
      inv.enemyDmgAcc -= hp;
      S.fleet[key] = Math.max(0, (Number(S.fleet[key]) || 0) - 1);
      lost++;
    } else break;
  }
  if (lost > 0) {
    if (!S.stats) S.stats = {};
    S.stats.fleetLost = (Number(S.stats.fleetLost) || 0) + lost;
    // ★ Сколько кораблей флота потеряно именно в этом бою — попадает
    //   в итоговый отчёт о вторжении (журнал и Telegram).
    inv.fleetLost = (Number(inv.fleetLost) || 0) + lost;
    if (typeof toast === 'function') toast('💥 Флот несёт потери', 'Уничтожено кораблей: ' + lost);
    if (typeof addEvent === 'function') {
      const fleetMeta = { fleetLost: lost, tierKey: inv.tierKey, difficulty: Number(inv.difficulty) || 1, source: 'live' };
      if (typeof inv.systemIdx === 'number') fleetMeta.systemIdx = inv.systemIdx;
      if (inv.planetName) fleetMeta.planetName = inv.planetName;
      addEvent('fleet_loss', 'в бою уничтожено кораблей флота: ' + lost, { meta: fleetMeta });
    }
    if (typeof notifyFleetEvent === 'function') {
      notifyFleetEvent('Флот несёт потери', [
        '💥 Уничтожено кораблей: ' + lost,
        '🎯 Вторжение: ' + (inv.planetName || inv.systemName || 'система'),
        '⚔️ Сложность: ' + (Number(inv.difficulty) || 1) + '/3',
      ], 'fleet_loss:' + inv.id + ':' + (S.stats.fleetLost || 0));
    }
    if (fleetShipTotal() <= 0) {
      S.fleetActive = false;
      if (typeof notifyFleetEvent === 'function') notifyFleetEvent('Флот уничтожен', ['Все корабли потеряны в бою.'], 'fleet_dead:' + inv.id);
    }
  }
  return lost;
}
window.applyEnemyFireToFleet = applyEnemyFireToFleet;

// ══════════════════════════════════════════════════════════════
//  РЕВОРК ОБОРОНЫ: НАГРАДЫ ЗА ОТБИТИЕ И СЕРИЯ
//  Раньше оборона только СПАСАЛА от потери — её легко было забыть.
//  Теперь защита платит лутом, серия отбитий даёт щит, а крупная
//  потеря сама выдаёт передышку (щит как награда, а не товар).
// ══════════════════════════════════════════════════════════════

function invTierOf(inv) {
  const key = (inv && inv.tierKey) || 'raid';
  return (INVASION_CFG.tiers && INVASION_CFG.tiers[key]) || INVASION_CFG.tiers.raid || {};
}

// Валюта начисляется через потолок хранилища, чтобы лут не ломал баланс.
function addMetalsSafe(amount) {
  const add = Math.max(0, Number(amount) || 0);
  if (!(add > 0)) return 0;
  const cur = Math.max(0, Number(S.metalAmount) || 0);
  const cap = (typeof metalsCap === 'function') ? Number(metalsCap()) : Infinity;
  const limit = Number.isFinite(cap) && cap > 0 ? Math.max(cur, cap) : cur + add;
  const next = Math.min(cur + add, limit);
  S.metalAmount = next;
  return Math.max(0, next - cur);
}

function defenseStreakValue() {
  return Math.max(0, Math.floor(Number(S.defenseStreak) || 0));
}

// Выдаёт бесплатный щит на порогах серии (3/6/9 отбитий).
function grantStreakShield(now) {
  const cfg = (INVASION_CFG && INVASION_CFG.streak) || {};
  const hours = Math.max(0, Number((cfg.milestones || {})[defenseStreakValue()]) || 0);
  if (!(hours > 0)) return 0;
  // ★ Пороги серии — РАЗОВАЯ награда за всю галактику. Иначе «дойти до 9»
  //   можно по кругу и бесплатный щит начнёт заменять платный премиум-щит.
  if (!S.defenseMilestones || typeof S.defenseMilestones !== 'object') S.defenseMilestones = {};
  if (S.defenseMilestones[defenseStreakValue()]) return 0;
  S.defenseMilestones[defenseStreakValue()] = true;
  // ★ Щит серии пишется в defenseShieldUntil — он закрывает ТОЛЬКО вторжения.
  const before = Number(S.defenseShieldUntil) || 0;
  const until = Math.max(before, now + hours * 3600 * 1000);
  S.defenseShieldUntil = until;
  const extended = until > before;
  if (typeof toast === 'function') {
    toast('🔥 Серия отбитий ' + defenseStreakValue(),
      extended ? ('🛡 Щит обороны на ' + hours + ' ч (только вторжения)') : '🛡 Щит обороны уже активен — остаток сохранён');
  }
  if (typeof addEvent === 'function') {
    addEvent('defense_active', 'Серия отбитий ' + defenseStreakValue() + ' — ' +
      (extended ? ('щит обороны на ' + hours + ' ч (только вторжения)') : 'щит обороны уже активен, остаток сохранён'), {
      meta: { source: 'live', defenseStreak: defenseStreakValue(), shieldHours: hours, shieldExtended: extended, shieldScope: 'invasions' }
    });
  }
  return extended ? hours : 0;
}

// Лут за отбитие: доля от того, что налёт мог унести. Для отбоя
// до высадки налета нет — платим фиксированные минуты добычи.
function grantRepelLoot(inv, now) {
  const cfg = (INVASION_CFG && INVASION_CFG.repelLoot) || {};
  let metals = 0;
  let dust = 0;
  if (inv) {
    const tier = invTierOf(inv);
    const share = Math.max(0, Math.min(1, Number(cfg.share) || 0));
    const minutes = Math.max(0, Number(tier.theftMin) || 0);
    metals = (typeof metalsPerSec === 'function' ? metalsPerSec() : 0) * minutes * 60 * share;
    dust = (typeof dustPerSec === 'function' ? dustPerSec() : 0) * minutes * 60 * share;
  } else {
    const mm = Math.max(0, Number(cfg.metalsMinutes) || 0);
    const dm = Math.max(0, Number(cfg.dustMinutes) || 0);
    metals = (typeof metalsPerSec === 'function' ? metalsPerSec() : 0) * mm * 60;
    dust = (typeof dustPerSec === 'function' ? dustPerSec() : 0) * dm * 60;
  }
  const gotMetals = addMetalsSafe(metals);
  const gotDust = Math.max(0, Math.floor(dust));
  if (gotDust > 0) {
    S.dust = Math.max(0, Number(S.dust) || 0) + gotDust;
    S.dustTotal = Math.max(0, Number(S.dustTotal) || 0) + gotDust;
  }
  if (!S.stats) S.stats = {};
  S.stats.repelLootMetals = Math.max(0, Number(S.stats.repelLootMetals) || 0) + gotMetals;
  S.stats.repelLootDust = Math.max(0, Number(S.stats.repelLootDust) || 0) + gotDust;
  if ((gotMetals > 0 || gotDust > 0) && typeof toast === 'function') {
    const f = (typeof fmt === 'function') ? fmt : function (n) { return String(Math.floor(n)); };
    toast('💰 Трофеи за отбитие', '+' + f(gotMetals) + ' ⚙' + (gotDust > 0 ? ' · +' + f(gotDust) + ' ✦' : ''));
  }
  return { metals: gotMetals, dust: gotDust };
}

function bumpDefenseStreak(now) {
  S.defenseStreak = defenseStreakValue() + 1;
  S.defenseStreakLastAt = now;
  S.defenseStreakBest = Math.max(Math.floor(Number(S.defenseStreakBest) || 0), S.defenseStreak);
  grantStreakShield(now);
  return S.defenseStreak;
}

// Один пропуск не должен сжигать длинную серию: в пределах grace
// серия уменьшается на 1, иначе сбрасывается полностью.
function breakDefenseStreak(now) {
  if (defenseStreakValue() <= 0) return 0;
  const cfg = (INVASION_CFG && INVASION_CFG.streak) || {};
  const grace = Math.max(0, Number(cfg.graceMs) || 0);
  const last = Math.max(0, Number(S.defenseStreakLastAt) || 0);
  S.defenseStreak = (grace > 0 && last > 0 && now - last <= grace)
    ? Math.max(0, defenseStreakValue() - 1)
    : 0;
  return S.defenseStreak;
}

// Доля потерянного склада: считаем по самому пострадавшему ресурсу.
function lostStorageShare(inv) {
  const share = function (cur, lost) {
    const l = Math.max(0, Number(lost) || 0);
    const pre = Math.max(0, Number(cur) || 0) + l;
    return pre > 0 ? l / pre : 0;
  };
  return Math.max(
    share(S.dust, inv && inv.stolen),
    share(S.energy, inv && inv.drainedEnergy),
    share(S.civLevel, inv && inv.drainedCiv),
    share(S.metalAmount, inv && inv.stolenMetals)
  );
}

// «Щит-передышка»: если налёт всё же сорвал ≥30% склада, даём 6 ч
// защиты. Это награда за потерю, а не ещё один товар в магазине.
function grantLossShield(inv, now) {
  const cfg = (INVASION_CFG && INVASION_CFG.lossShield) || {};
  const hours = Math.max(0, Number(cfg.hours) || 0);
  if (!(hours > 0)) return 0;
  // ★ Не перекрываем ни премиум-щит, ни уже активный щит обороны.
  if ((Number(S.shieldUntil) || 0) > now) return 0;
  if ((Number(S.defenseShieldUntil) || 0) > now) return 0;
  const need = Math.max(0, Number(cfg.thresholdShare) || 0);
  if (lostStorageShare(inv) < need) return 0;
  S.defenseShieldUntil = now + hours * 3600 * 1000;
  if (typeof toast === 'function') toast('🛡 Щит-передышка', 'Потеряли склад — защита от вторжений на ' + hours + ' ч');
  if (typeof addEvent === 'function') {
    addEvent('defense_active', 'Крупная потеря — выдан щит обороны на ' + hours + ' ч (только вторжения)', {
      meta: { source: 'live', shieldHours: hours, shieldScope: 'invasions' }
    });
  }
  return hours;
}

// Ближайшее время до следующей попытки вторжения (минимум интервала).
// HUD использует это, чтобы показать угрозу заранее.
function nextInvasionEtaMs(now) {
  now = Number(now) || Date.now();
  if (S.stage !== 'system' && S.stage !== 'galaxy') return 0;
  if (hasActiveInvasions()) return 0;
  const last = Number(S.lastInvasionCheck) || 0;
  if (!last) return 0;
  const min = Math.max(0, Number(INVASION_CFG.intervalMin) || 0);
  return Math.max(0, min - Math.max(0, now - last));
}
window.nextInvasionEtaMs = nextInvasionEtaMs;
window.grantRepelLoot = grantRepelLoot;
window.bumpDefenseStreak = bumpDefenseStreak;
// ─── Тик вторжений ──────────────────────────────────────────────
// ★ Единая точка завершения вторжения: и Telegram-пуш, и запись в журнал.
//   Раньше журнал получал только «атакована система» (invasion_spawn),
//   а итог — отбито/прорвалось и потери — видел только Telegram.
// ★ Трофейный контракт за отбитие тяжёлой волны.
//   Шанс берётся из INVASION_CFG.trophyDrop (по сложности); по умолчанию
//   для тяжёлой волны — как «безумный» режим обороны (50%).
function invasionTrophyChance(inv) {
  const cfg = (INVASION_CFG && INVASION_CFG.trophyDrop) || {};
  if (cfg.enabled === false) return 0;
  const diff = Math.max(1, Math.min(3, Number(inv && inv.difficulty) || 1));
  const raw = (cfg.chanceByDifficulty || {})[diff];
  let chance = Number(raw);
  if (!isFinite(chance)) {
    chance = 0;
    if (cfg.useInsaneFallback && typeof TROPHY_CFG !== 'undefined') {
      chance = Number((TROPHY_CFG.dropChanceByMode || {}).insane) || 0;
    }
  }
  return Math.max(0, Math.min(1, chance));
}
window.invasionTrophyChance = invasionTrophyChance;

function invasionTrophyLabel(contract) {
  if (!contract) return '🎫 Трофейный контракт';
  if (contract.type === 'shield') return '🎫 Щит на ' + contract.value + ' ч';
  if (contract.type === 'defense_level') return '🎫 Автоборона ур.' + contract.value + ' на 12 ч';
  if (contract.type === 'system_free') return '🎫 Бесплатное основание системы';
  if (contract.type === 'system_discount') return '🎫 Скидка ' + Math.round(Number(contract.value) * 100) + '% на систему';
  if (contract.type === 'defense_discount') return '🎫 Скидка ' + Math.round(Number(contract.value) * 100) + '% на оборону';
  return '🎫 Трофейный контракт';
}

function maybeDropInvasionTrophy(inv) {
  if (!inv || inv.trophyDrop) return null;
  const chance = invasionTrophyChance(inv);
  if (!(chance > 0) || Math.random() >= chance) return null;
  if (typeof generateTrophy !== 'function' || typeof grantTrophy !== 'function') return null;
  const contract = generateTrophy();
  if (!contract) return null;
  inv.trophyDrop = contract;
  inv.trophyLabel = invasionTrophyLabel(contract);
  grantTrophy(contract);
  if (typeof toast === 'function') toast('🏆 Трофей за отбитие', inv.trophyLabel);
  return contract;
}
window.maybeDropInvasionTrophy = maybeDropInvasionTrophy;

function reportInvasionEnd(inv, outcome) {
  if (!inv) return;
  const now = Date.now();
  // ★ Реворк: награды за отбитие/серию и щит за крупную потерю
  //   начисляются ДО журнального guard-а, иначе без addEvent они терялись бы.
  if (outcome === 'defeated') {
    grantRepelLoot(inv, now);
    bumpDefenseStreak(now);
    // ★ Тяжёлая волна может выбросить трофейный контракт (как в insane-режиме).
    maybeDropInvasionTrophy(inv);
  } else if (outcome === 'breached') {
    breakDefenseStreak(now);
    grantLossShield(inv, now);
  }
  // ★ Ежедневка «отбей вторжение»: засчитываем реальное отбитие.
  if (outcome === 'defeated' && typeof trackDaily === 'function') trackDaily('d_invasion', 1);
  if (typeof notifyInvasionEnd === 'function') notifyInvasionEnd(inv, outcome);
  if (typeof addEvent !== 'function') return;
  const short = (typeof invasionOutcomeShort === 'function')
    ? invasionOutcomeShort(inv, outcome)
    : (outcome === 'breached' ? 'вторжение прорвалось' : 'эскадра уничтожена');
  const meta = {
    source: 'live',
    tierKey: inv.tierKey,
    difficulty: Number(inv.difficulty) || 1,
    outcome: outcome,
  };
  if (typeof inv.systemIdx === 'number') meta.systemIdx = inv.systemIdx;
  if (inv.planetName) meta.planetName = inv.planetName;
  if (Number(inv.fleetLost) > 0) meta.fleetLost = Number(inv.fleetLost);
  if (Number(inv.stolen) > 0) meta.lostDust = Math.floor(inv.stolen);
  if (Number(inv.drainedEnergy) > 0) meta.lostEnergy = Math.floor(inv.drainedEnergy);
  if (Number(inv.drainedCiv) > 0) meta.lostCiv = Math.floor(inv.drainedCiv * 100) / 100;
  if (Number(inv.stolenMetals) > 0) meta.lostMetals = Math.floor(inv.stolenMetals);
  if (Number(inv.disabledPlanets) > 0) meta.planetsDisabled = Number(inv.disabledPlanets);
  if (Number(inv.destroyedPlanets) > 0) meta.planetsDestroyed = Number(inv.destroyedPlanets);
  if (Number(inv.destroyedSystems) > 0) meta.systemsHit = Number(inv.destroyedSystems);
  if (Number(inv.destroyedShare) > 0) meta.destroyedSharePct = Math.round(Number(inv.destroyedShare) * 100) / 100;
  if (inv.trophyDrop) {
    meta.trophy = inv.trophyDrop.type;
    meta.trophyRarity = inv.trophyDrop.rarity;
  }
  const shortText = inv.trophyDrop ? (short + ' · ' + inv.trophyLabel) : short;
  addEvent('invasion_end', shortText, { meta: meta });
}

function tickInvasions(dt) {
  if (!S.invasions) S.invasions = [];
  const now = Date.now();

  // ★ Флот работает всегда, пока в Верфи есть корабли. Никаких «отводов»
  //   по истечении Автобороны больше нет (см. isFleetActive).
  if (S.fleetActive !== true && fleetShipTotal() > 0) S.fleetActive = true;

  if (S.activeTrophyEffects) {
    S.activeTrophyEffects = S.activeTrophyEffects.filter(e => !e.expiresAt || e.expiresAt > now);
  }

  // Спавн новых атак
  if (S.stage === 'system' || S.stage === 'galaxy') {
    if (!S.lastInvasionCheck) S.lastInvasionCheck = now;
    const since = now - S.lastInvasionCheck;
    const interval = INVASION_CFG.intervalMin + Math.random() * (INVASION_CFG.intervalMax - INVASION_CFG.intervalMin);
    if (since >= interval) {
      S.lastInvasionCheck = now;
      // ★ Сначала проверяем шанс отбития (уровни + флот, кап 80%, щит 100%).
      const repel = (typeof invasionRepelChance === 'function') ? invasionRepelChance(now) : 0;
      if (Math.random() < repel) {
        const repelPct = Math.round(repel * 100);
        if (repel < 1 && typeof toast === 'function') {
          toast('🛡 Вторжение отбито', 'Шанс отбития ' + repelPct + '%');
        }
        // ★ Показываем вклад Автобороны, чтобы бонус уровня был виден.
        const defLvl = (typeof activeDefenseLevel === 'function') ? activeDefenseLevel(now) : (S.nightDefenseLevel || 0);
        const defPct = Math.round(defLvl * (Number(INVASION_CFG.repelDefensePerLevel) || 0.10) * 100);
        const fleetPct = (typeof fleetRepelChance === 'function') ? Math.round(fleetRepelChance(now) * 100) : 0;
        // ★ Награды за отбитие: трофейный лут + серия + зачёт ачивки.
        const loot = grantRepelLoot(null, now);
        bumpDefenseStreak(now);
        if (!S.stats) S.stats = {};
        S.stats.invasionsDefeated = (S.stats.invasionsDefeated || 0) + 1;
        if (typeof trackDaily === 'function') trackDaily('d_invasion', 1);
        if (typeof addEvent === 'function') addEvent('invasion_repelled', 'Атака отбита до высадки: Автоборона ур.' + defLvl + ' (+' + defPct + '%), флот (+' + fleetPct + '%), итого ' + repelPct + '% · потерь нет · трофеи +' + Math.floor(loot.metals) + ' ⚙', { meta: { systemIdx: S.activeSystemIdx, defenseLevel: defLvl, defensePct: defPct, fleetPct: fleetPct, repelPercent: repelPct, defenseStreak: defenseStreakValue(), lootMetals: Math.floor(loot.metals), lootDust: Math.floor(loot.dust), systemName: S.systemName || 'Родная' } });
      } else if (Math.random() < INVASION_CFG.chance) {
        spawnInvasion();
      }
    }
  }

  // ★ АВТОВОССТАНОВЛЕНИЕ ПРАЙМ-СИСТЕМЫ
  if (S.primeSystem && S.planets.length < 8 && !hasActiveInvasions()) {
    if (!S.primeLastHealedAt) S.primeLastHealedAt = now;
    if (now - S.primeLastHealedAt > 30 * 60 * 1000) { // 30 минут
      S.primeLastHealedAt = now;
      S.planets = [];
      for (let i = 0; i < 8; i++) {
        const orbitR = getOrbitR(i);
        const allowed = getAllowedTypesAtOrbit('G', i); // Для Прайма всегда G
        if (allowed.length > 0) {
          const type = allowed[0];
          S.planets.push({
            type: type, angle: Math.random() * Math.PI * 2, speed: 0.2 / Math.pow(orbitR / 90, 1.5),
            baseOrbitR: orbitR, orbitR: orbitR, driftPhase: Math.random() * Math.PI * 2,
            rotation: Math.random() * Math.PI * 2, seed: Math.random() * 1e6,
            forming: false, formUntil: 0, mass: planetMass(type), diameter: planetDiameter(type),
            moons: [], precession: 0, trueAnomaly: 0,
          });
        }
      }
      if (typeof toast === 'function') toast('🌟 Прайм-система восстановлена', 'Идеальное состояние');
    }
  } else if (S.planets.length >= 8) {
    S.primeLastHealedAt = now;
  }

  for (let i = S.invasions.length - 1; i >= 0; i--) {
    const inv = S.invasions[i];
    const tier = INVASION_CFG.tiers[inv.tierKey] || INVASION_CFG.tiers.raid;

    // ★ Прайм-системы нельзя ограбить/уничтожить вторжением.
    const invSysIdx = (typeof inv.systemIdx === 'number') ? inv.systemIdx : -1;
    if (invSysIdx >= 0 && typeof isPrimeSystemAt === 'function' && isPrimeSystemAt(invSysIdx)) {
      if (inv.notified) toast('🛡️ Прайм-система неприступна', 'Вторжение отступило');
      S.invasions.splice(i, 1);
      continue;
    }
    // ★ Автооборона: флот доступен всегда, пока есть корабли.
    if (isFleetActive(now) && inv.ships && (typeof fleetEngaged !== 'function' || fleetEngaged(inv))) {
      const destroyedByFleet = applyFleetAutoDefense(inv, dt);
      let fleetAlive = 0;
      for (let s = 0; s < inv.ships.length; s++) if (!inv.ships[s].destroyed) fleetAlive++;
      if (fleetAlive === 0) {
        if (destroyedByFleet > 0 && inv.notified) toast('✓ Отбито', 'Флот уничтожил вражескую эскадру');
        if (!S.stats) S.stats = {};
        S.stats.invasionsDefeated = (S.stats.invasionsDefeated || 0) + 1;
        reportInvasionEnd(inv, 'defeated');
        S.invasions.splice(i, 1);
        continue;
      }
      // ★ Враг отвечает огнём по кораблям игрока.
      applyEnemyFireToFleet(inv, dt);
    }
    // ─── Очистка устаревших трассеров флота ───
    if (Array.isArray(inv.fleetShots) && inv.fleetShots.length > 0) {
      const shotLife = Math.max(1, Number(FLEET_CFG.shotLifetimeMs) || 350);
      inv.fleetShots = inv.fleetShots.filter(function (sh) { return now - sh.startAt < shotLife; });
    }

    // ─── Вторжение на СИСТЕМУ ───
    if (inv.targetType === 'system') {
      let aliveShips = 0;
      for (let s = 0; s < inv.ships.length; s++) if (!inv.ships[s].destroyed) aliveShips++;

      if (aliveShips === 0) {
        if (inv.notified) toast('✓ Вторжение отбито', 'Система спасена');
        if (!S.stats) S.stats = {};
        S.stats.invasionsDefeated = (S.stats.invasionsDefeated || 0) + 1;
        reportInvasionEnd(inv, 'defeated');
        S.invasions.splice(i, 1);
        continue;
      }

      if (now < inv.robberyEndsAt) {
        // ★ Один рейд по системе больше не делит кражу на targets:
        //   система — полноценная цель, иначе поздняя игра не чувствует урона.
        applyLiveRobbery(inv, tier, dt, 1);
      }

      const robbingDone = now >= inv.robberyEndsAt || (S.dust <= 0 && S.energy <= 0 && S.civLevel <= 0 && S.metalAmount <= 0);
      
      // ★ ФИКС: Разрушение только если живы корабли
      if (robbingDone && aliveShips > 0) {
        const hpDrain = inv.maxHp / (INVASION_CFG.destructionDuration / 1000);
        inv.hp -= hpDrain * dt;
        if (inv.hp <= 0 || now >= inv.destructionEndsAt) {
          applyInvasionAftermath(inv);
          inv.systemsDamaged = Math.max(1, Number(inv.systemsDamaged) || 0);
          if (inv.notified) {
            const destroyedNow = Number(inv.destroyedPlanets) || 0;
            toast(destroyedNow > 0 ? '💀 Система разорена' : '⚠️ Система повреждена',
              destroyedNow > 0
                ? ('Уничтожено планет: ' + destroyedNow + (inv.destroyedPct ? ' (' + inv.destroyedPct + '%)' : '') + ' · систем: ' + (Number(inv.destroyedSystems) || 0) + ' · доход снижен')
                : 'Доход снижен, часть планет простаивает');
          }
          reportInvasionEnd(inv, 'breached');
          S.invasions.splice(i, 1);
          continue;
        }
      }

      for (let s = 0; s < inv.ships.length; s++) {
        if (!inv.ships[s].destroyed) inv.ships[s].angle += inv.ships[s].speed * dt;
      }
      continue;
    }

    // ─── Вторжение на ПЛАНЕТУ ───
    let victim = null;
    for (let j = 0; j < S.planets.length; j++) {
      if (S.planets[j].seed === inv.planetSeed) { victim = S.planets[j]; break; }
    }
    if (!victim) { S.invasions.splice(i, 1); continue; }

    let aliveShips = 0;
    for (let s = 0; s < inv.ships.length; s++) if (!inv.ships[s].destroyed) aliveShips++;
    if (aliveShips === 0) {
      toast('✓ Вторжение отбито', PLANET_TYPES[victim.type].name + ' свободна');
      if (!S.stats) S.stats = {};
      S.stats.invasionsDefeated = (S.stats.invasionsDefeated || 0) + 1;
      reportInvasionEnd(inv, 'defeated');
      S.invasions.splice(i, 1);
      continue;
    }

    if (now < inv.robberyEndsAt) {
      applyLiveRobbery(inv, tier, dt, 1);
    }

    const robbingDone = now >= inv.robberyEndsAt || (S.dust <= 0 && S.energy <= 0 && S.civLevel <= 0 && S.metalAmount <= 0);
    if (robbingDone && aliveShips > 0) {
      if (inv.hp <= 0 || now >= inv.destructionEndsAt) {
        applyInvasionAftermath(inv, victim);
        reportInvasionEnd(inv, 'breached');
        S.invasions.splice(i, 1);
        continue;
      }
    }
    for (let s = 0; s < inv.ships.length; s++) {
      if (!inv.ships[s].destroyed) inv.ships[s].angle += inv.ships[s].speed * dt;
    }
  }
}

// ★ Уничтожение планеты вторжением. Удаляет её из системы (раньше только
//   выключала доход на 2 ч). Активную систему игрок может отстроить заново.
function destroyPlanetByInvasion(victim, systemIdx) {
  if (!victim) return false;
  const idx = (typeof systemIdx === 'number' && isFinite(systemIdx))
    ? systemIdx
    : ((typeof findPlanetSystemIdx === 'function') ? findPlanetSystemIdx(victim) : S.activeSystemIdx);
  const name = planetNameOf(victim);
  const removed = removePlanetFromSystem(idx, victim, 'invasion');
  if (!removed) return false;
  if (typeof toast === 'function') toast('💀 Планета уничтожена', name + ' · вторжение прорвалось');
  if (typeof addEvent === 'function') {
    addEvent('invasion_destroy', name + ' уничтожена', { meta: {
      systemIdx: idx, planetSeed: victim.seed, planetName: name, planetType: victim.type,
      planetsDestroyed: 1, source: 'live',
    } });
  }
  return true;
}

// ─── Клик по кораблю ────────────────────────────────────────────
// ★ Экранная позиция корабля. В галактике корабли вращаются вокруг
//   системы в экранных пикселях (орбита не масштабируется зумом),
//   поэтому попадание считается по тем же координатам, что и рисуются.
function invShipScreenPos(inv, ship, z) {
  if (!inv || !ship) return null;
  if (inv.targetType === 'system') {
    let cxPos, cyPos, shipOrbitWorld;
    if (S.stage === 'galaxy') {
      if (typeof galaxySystemPos !== 'function') return null;
      const gPos = galaxySystemPos(inv.systemIdx, S.totalSystemsCreated, performance.now() / 1000);
      if (!gPos || !isFinite(gPos.x) || !isFinite(gPos.y)) return null;
      cxPos = gPos.x; cyPos = gPos.y; shipOrbitWorld = 40;
    } else if (S.stage === 'system' && inv.systemIdx === S.activeSystemIdx) {
      if (typeof worldToScreen !== 'function') return null;
      const cp = worldToScreen(0, 0);
      if (!cp) return null;
      cxPos = cp.x; cyPos = cp.y; shipOrbitWorld = 120 * z;
    } else {
      return null;
    }
    return {
      x: cxPos + Math.cos(ship.angle) * shipOrbitWorld * ship.dist,
      y: cyPos + Math.sin(ship.angle) * shipOrbitWorld * ship.dist * 0.5
    };
  }
  if (inv.targetType === 'planet' && inv.planetSeed) {
    if (S.stage === 'galaxy') {
      // ★ ФИКС: вторжения на планеты больше не «прячутся» в галактике.
      //   Раньше они не рисовались и не были кликабельны, а при открытии
      //   системы внезапно появлялись — выглядело как «корабли размножаются».
      //   Теперь они привязаны к позиции своей системы на карте галактики.
      if (typeof galaxySystemPos !== 'function') return null;
      const gPos = galaxySystemPos(Math.max(0, Number(inv.systemIdx) || 0), S.totalSystemsCreated, performance.now() / 1000);
      if (!gPos || !isFinite(gPos.x) || !isFinite(gPos.y)) return null;
      const galaxyOrbit = 40;
      return {
        x: gPos.x + Math.cos(ship.angle) * galaxyOrbit * ship.dist,
        y: gPos.y + Math.sin(ship.angle) * galaxyOrbit * ship.dist * 0.5
      };
    }
    if (typeof worldToScreen !== 'function' || typeof getPlanetWorldPos !== 'function') return null;
    const planets = Array.isArray(S.planets) ? S.planets : [];
    let victim = null;
    for (let j = 0; j < planets.length; j++) {
      if (planets[j].seed === inv.planetSeed) { victim = planets[j]; break; }
    }
    if (!victim) return null;
    const pos = getPlanetWorldPos(victim, performance.now() / 1000);
    const shipOrbitWorld = victim.diameter * 25;
    return worldToScreen(
      pos.x + Math.cos(ship.angle) * shipOrbitWorld * ship.dist,
      pos.y + Math.sin(ship.angle) * shipOrbitWorld * ship.dist * 0.5
    );
  }
  return null;
}

// ★ Радиус попадания не должен схлопываться до пикселя при сильном
//   отдалении галактики: 20px * zoom при зуме 0.04 — это 0.8px.
function invasionHitRadius(ship, z) {
  const base = Math.max(INVASION_CFG.hitRadius * (Number(z) || 1), 26);
  return base + 6 * (Number(ship && ship.size) || 1);
}

function tryHitInvasionShip(screenX, screenY) {
  if (!S.invasions || S.invasions.length === 0) return false;
  const z = S.zoom || 1;

  for (let i = S.invasions.length - 1; i >= 0; i--) {
    const inv = S.invasions[i];
    for (let si = inv.ships.length - 1; si >= 0; si--) {
      const ship = inv.ships[si];
      if (ship.destroyed) continue;
      const p = invShipScreenPos(inv, ship, z);
      if (!p) continue;
      if (Math.hypot(p.x - screenX, p.y - screenY) < invasionHitRadius(ship, z)) {
        const hitDmg = invasionClickDamage();
        ship.hp = Math.max(0, (Number(ship.hp) || 0) - hitDmg);
        if (ship.hp <= 0) {
          ship.destroyed = true;
          S.explosions.push({ x: p.x, y: p.y, type: 'destroy', startAt: Date.now(), endAt: Date.now() + 500, size: 18 });
          const reward = grantManualKillReward(inv, ship);
          if (typeof toast === 'function') toast('🏆 Корабль уничтожен', '+' + Math.round(reward.metals) + '⚙ +' + Math.round(reward.dust) + '✦');
        } else {
          S.explosions.push({ x: p.x, y: p.y, type: 'hit', startAt: Date.now(), endAt: Date.now() + 250, size: 10 });
        }
        return true;
      }
    }
  }
  return false;
}

// ★ Промах рядом с кораблём вторжения — это всё ещё попытка выстрела,
//   а не тап по галактике. Иначе камера уезжает/разворачивает группу
//   систем вместе с целью, и попасть становится невозможно.
function invasionTapGrace(screenX, screenY) {
  if (!S.invasions || S.invasions.length === 0) return false;
  const z = S.zoom || 1;
  for (let i = S.invasions.length - 1; i >= 0; i--) {
    const inv = S.invasions[i];
    for (let si = 0; si < inv.ships.length; si++) {
      const ship = inv.ships[si];
      if (ship.destroyed) continue;
      const p = invShipScreenPos(inv, ship, z);
      if (!p) continue;
      if (Math.hypot(p.x - screenX, p.y - screenY) < invasionHitRadius(ship, z) + 12) return true;
    }
  }
  return false;
}

// ─── Отрисовка ──────────────────────────────────────────────────
// Трассеры флота: короткие зелёные лазеры по вражеским кораблям.
function drawFleetShots(ctx, inv, z, shipScreenPos) {
  if (!inv.fleetShots || inv.fleetShots.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = '#7ee0a8';
  const zz = Math.max(0.8, Number(z) || 1);
  ctx.lineWidth = Math.max(1, 2 * zz);
  for (let i = 0; i < inv.fleetShots.length; i++) {
    const shot = inv.fleetShots[i];
    const ship = inv.ships && inv.ships[shot.targetIdx];
    if (!ship || ship.destroyed) continue;
    const p = shipScreenPos(ship);
    if (!p) continue;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + 30 * zz);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.restore();
}

// Корабль вторжения: форма/цвет/размер зависят от типа, поверх — HP-бар.
function invShipRgba(hex, a) {
  const h = String(hex || '#ff5e5e').replace('#', '');
  let r = 255, g = 94, b = 94;
  if (h.length === 3) {
    r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16);
  } else if (h.length >= 6) {
    const n = parseInt(h.slice(0, 6), 16);
    if (isFinite(n)) { r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255; }
  }
  return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
}

// Корабль вторжения: у каждого типа свой силуэт, свечение, сопла и HP-бар.
function drawInvaderShip(ctx, ship, z) {
  // ★ Если зум галактики ушёл далеко вниз, корабль всё равно должен
  //   оставаться видимой и кликабельной целью.
  const s = Math.max(0.6, Number(ship.size) || 1) * Math.max(0.75, Number(z) || 1);
  const type = ship.type || 'fighter';
  const base = ship.color || '#ff5e5e';
  const t = (typeof performance !== 'undefined' && performance.now) ? performance.now() / 1000 : Date.now() / 1000;
  const pulse = 0.72 + 0.28 * Math.sin(t * 6 + (Number(ship.angle) || 0));

  ctx.save();

  // Двигательный след
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const plumeLen = (type === 'dread' ? 16 : type === 'frigate' ? 13 : type === 'corvette' ? 11 : 9) * s;
  const trail = ctx.createLinearGradient(-plumeLen, 0, -2 * s, 0);
  trail.addColorStop(0, invShipRgba(base, 0));
  trail.addColorStop(0.55, invShipRgba(base, 0.30 * pulse));
  trail.addColorStop(1, invShipRgba(base, 0.8 * pulse));
  ctx.fillStyle = trail;
  ctx.beginPath();
  ctx.moveTo(-2 * s, -2.6 * s);
  ctx.lineTo(-plumeLen, 0);
  ctx.lineTo(-2 * s, 2.6 * s);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Ореол
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 13 * s);
  halo.addColorStop(0, invShipRgba(base, 0.40 * pulse));
  halo.addColorStop(0.55, invShipRgba(base, 0.12));
  halo.addColorStop(1, invShipRgba(base, 0));
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(0, 0, 13 * s, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // Крылья / стабилизаторы (рисуем под корпусом)
  ctx.fillStyle = invShipRgba(base, 0.55);
  ctx.strokeStyle = invShipRgba(base, 0.85);
  ctx.lineWidth = Math.max(0.7, 0.7 * z);
  for (let dir = -1; dir <= 1; dir += 2) {
    ctx.beginPath();
    if (type === 'dread') {
      ctx.moveTo(2 * s, dir * 5.5 * s);
      ctx.lineTo(-4 * s, dir * 9.5 * s);
      ctx.lineTo(-8 * s, dir * 8.0 * s);
      ctx.lineTo(-6 * s, dir * 5.0 * s);
    } else if (type === 'frigate') {
      ctx.moveTo(2 * s, dir * 4.5 * s);
      ctx.lineTo(-2 * s, dir * 7.6 * s);
      ctx.lineTo(-6.5 * s, dir * 6.2 * s);
      ctx.lineTo(-4.5 * s, dir * 4.0 * s);
    } else if (type === 'corvette') {
      ctx.moveTo(1.8 * s, dir * 4.0 * s);
      ctx.lineTo(-1.5 * s, dir * 6.6 * s);
      ctx.lineTo(-5 * s, dir * 5.3 * s);
      ctx.lineTo(-3.5 * s, dir * 3.6 * s);
    } else {
      ctx.moveTo(1.8 * s, dir * 3.2 * s);
      ctx.lineTo(-1.0 * s, dir * 5.0 * s);
      ctx.lineTo(-4 * s, dir * 4.0 * s);
      ctx.lineTo(-2.8 * s, dir * 2.8 * s);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Корпус: силуэт зависит от типа
  ctx.beginPath();
  if (type === 'dread') {
    ctx.moveTo(10 * s, 0);
    ctx.lineTo(6 * s, -3.4 * s); ctx.lineTo(4.2 * s, -6.4 * s); ctx.lineTo(-7.4 * s, -6.2 * s);
    ctx.lineTo(-9 * s, -3 * s); ctx.lineTo(-9.4 * s, 0);
    ctx.lineTo(-9 * s, 3 * s); ctx.lineTo(-7.4 * s, 6.2 * s); ctx.lineTo(4.2 * s, 6.4 * s); ctx.lineTo(6 * s, 3.4 * s);
  } else if (type === 'frigate') {
    ctx.moveTo(9 * s, 0);
    ctx.lineTo(5 * s, -2.8 * s); ctx.lineTo(0, -5.2 * s); ctx.lineTo(-7.2 * s, -4.4 * s);
    ctx.lineTo(-8.4 * s, 0); ctx.lineTo(-7.2 * s, 4.4 * s); ctx.lineTo(0, 5.2 * s); ctx.lineTo(5 * s, 2.8 * s);
  } else if (type === 'corvette') {
    ctx.moveTo(8 * s, 0);
    ctx.lineTo(3.4 * s, -4.2 * s); ctx.lineTo(-5 * s, -4.8 * s); ctx.lineTo(-6.4 * s, 0);
    ctx.lineTo(-5 * s, 4.8 * s); ctx.lineTo(3.4 * s, 4.2 * s);
  } else {
    ctx.moveTo(8.4 * s, 0);
    ctx.lineTo(2.6 * s, -3.6 * s); ctx.lineTo(-4.6 * s, -2.6 * s); ctx.lineTo(-5.6 * s, 0);
    ctx.lineTo(-4.6 * s, 2.6 * s); ctx.lineTo(2.6 * s, 3.6 * s);
  }
  ctx.closePath();

  const hull = ctx.createLinearGradient(-8 * s, -6 * s, 9 * s, 5 * s);
  hull.addColorStop(0, invShipRgba(base, 0.55));
  hull.addColorStop(0.45, invShipRgba(base, 0.98));
  hull.addColorStop(1, '#ffffff');
  ctx.fillStyle = hull;
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, 0.95 * z);
  ctx.strokeStyle = invShipRgba(base, 0.95);
  ctx.stroke();

  // Осевая линия корпуса
  ctx.strokeStyle = 'rgba(18, 8, 32, 0.55)';
  ctx.lineWidth = Math.max(0.6, 0.7 * z);
  ctx.beginPath(); ctx.moveTo(6 * s, 0); ctx.lineTo(-5 * s, 0); ctx.stroke();

  // Кабина и панель
  ctx.fillStyle = 'rgba(12, 8, 30, 0.55)';
  ctx.beginPath(); ctx.ellipse(-0.5 * s, 0, 1.9 * s, (type === 'dread' ? 1.7 : 1.05) * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath(); ctx.ellipse(2.4 * s, 0, 1.5 * s, 1.0 * s, 0, 0, Math.PI * 2); ctx.fill();

  // Сопла с пульсирующим свечением
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const nozzles = type === 'dread' ? [-3.2, 0, 3.2] : (type === 'frigate' ? [-2.2, 2.2] : [-1.5, 1.5]);
  const nozzleX = type === 'dread' ? -7.6 * s : -5.6 * s;
  for (let n = 0; n < nozzles.length; n++) {
    const ny = nozzles[n] * s;
    const nr = (type === 'dread' ? 1.5 : 1.0) * s * pulse;
    const ng = ctx.createRadialGradient(nozzleX, ny, 0, nozzleX, ny, nr * 2.2);
    ng.addColorStop(0, 'rgba(255,255,255,0.95)');
    ng.addColorStop(0.4, invShipRgba(base, 0.85));
    ng.addColorStop(1, invShipRgba(base, 0));
    ctx.fillStyle = ng;
    ctx.beginPath(); ctx.arc(nozzleX, ny, nr * 2.2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // HP-бар
  if (ship.maxHp > 0 && ship.hp < ship.maxHp) {
    const w = 18 * s, h = Math.max(1.5, 2 * z);
    const ratio = Math.max(0, Math.min(1, ship.hp / ship.maxHp));
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(-w / 2, -11 * s, w, h);
    ctx.fillStyle = ratio > 0.5 ? '#7ee0a8' : (ratio > 0.25 ? '#ffb347' : '#ff4040');
    ctx.fillRect(-w / 2, -11 * s, w * ratio, h);
  }
  ctx.restore();
}
window.drawInvaderShip = drawInvaderShip;

function drawInvasions(ctx, time) {
  if (!S.invasions || S.invasions.length === 0) return;
  const now = Date.now();
  const z = S.zoom || 1;
  // ★ Минимальный экранный масштаб: при сильном отдалении галактики
  //   (много систем, зум ~0.04) корабли и полоски раньше сжимались
  //   в невидимую точку — по ним физически нельзя было попасть.
  const zShip = Math.max(z, 0.95);
  const zUi = Math.max(z, 0.70);

  for (let i = 0; i < S.invasions.length; i++) {
    const inv = S.invasions[i];
    const tier = INVASION_CFG.tiers[inv.tierKey] || INVASION_CFG.tiers.raid;

    if (inv.targetType === 'system') {
      let cxPos, cyPos, shipOrbitWorld;

      if (S.stage === 'galaxy') {
        const gPos = galaxySystemPos(inv.systemIdx, S.totalSystemsCreated, time);
        cxPos = gPos.x; cyPos = gPos.y; shipOrbitWorld = 40;
      } else if (S.stage === 'system' && inv.systemIdx === S.activeSystemIdx) {
        const cp = worldToScreen(0, 0);
        cxPos = cp.x; cyPos = cp.y; shipOrbitWorld = 120 * z;
      } else {
        continue; // Игрок не видит эту систему
      }

      const pulse = 1 + 0.15 * Math.sin(time * 4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const auraR = (S.stage === 'galaxy' ? 50 : 80) * zUi;
      const aura = ctx.createRadialGradient(cxPos, cyPos, 0, cxPos, cyPos, auraR * pulse);
      aura.addColorStop(0, 'rgba(255, 40, 40, 0.4)');
      aura.addColorStop(0.6, 'rgba(255, 40, 40, 0.15)');
      aura.addColorStop(1, 'rgba(255, 40, 40, 0)');
      ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(cxPos, cyPos, auraR * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      for (let si = 0; si < inv.ships.length; si++) {
        const ship = inv.ships[si];
        if (ship.destroyed) continue;
        const wx = cxPos + Math.cos(ship.angle) * shipOrbitWorld * ship.dist;
        const wy = cyPos + Math.sin(ship.angle) * shipOrbitWorld * ship.dist * 0.5;

        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(ship.angle + Math.PI / 2);
        drawInvaderShip(ctx, ship, zShip);
        ctx.restore();
      }

      drawFleetShots(ctx, inv, zShip, function (ship) {
        return {
          x: cxPos + Math.cos(ship.angle) * shipOrbitWorld * ship.dist,
          y: cyPos + Math.sin(ship.angle) * shipOrbitWorld * ship.dist * 0.5,
        };
      });

      const elapsed = now - inv.spawnedAt, total = INVASION_CFG.totalDuration;
      const remainMs = Math.max(0, total - elapsed);
      const mm = String(Math.floor(remainMs / 60000)).padStart(2, '0'), ss = String(Math.floor((remainMs % 60000) / 1000)).padStart(2, '0');
      const barW = 70 * zUi, barH = 4 * zUi;
      const barX = cxPos - barW / 2, barY = cyPos - (S.stage === 'galaxy' ? Math.max(34, 40 * z) : 160 * zUi);

      ctx.save();
      ctx.fillStyle = 'rgba(15, 5, 5, 0.85)'; ctx.fillRect(barX - 2, barY - 26 * zUi, barW + 4, 36 * zUi);
      ctx.strokeStyle = 'rgba(255, 60, 60, 0.6)'; ctx.strokeRect(barX - 2, barY - 26 * zUi, barW + 4, 36 * zUi);
      ctx.fillStyle = '#ffd0d0'; ctx.font = 'bold ' + Math.max(9, Math.round(7 * zUi)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      
      let sysName = inv.systemIdx === 0 ? 'Родная' : (S.otherSystems[inv.systemIdx] ? S.otherSystems[inv.systemIdx].name : 'Неизвестно');
      ctx.fillText('⚔ ' + sysName, cxPos, barY - 19 * zUi);
      ctx.fillStyle = '#ff3030'; ctx.fillRect(barX, barY - 10 * zUi, barW * (elapsed / total), barH);
      ctx.fillText('УНИЧТОЖЕНИЕ ' + mm + ':' + ss, cxPos, barY - 4 * zUi);
      ctx.restore();
      continue;
    }

    if (inv.targetType === 'planet' && inv.planetSeed) {
      // ★ ФИКС: вторжения на планеты видны и в галактике — рисуются вокруг
      //   своей системы, а не исчезают до открытия системы (из-за этого
      //   казалось, что после зума кораблей «стало больше»).
      let origin = null;
      let orbitWorld = 0;
      let project = null;
      let victim = null;
      if (S.stage === 'galaxy') {
        if (typeof galaxySystemPos !== 'function') continue;
        const gPos = galaxySystemPos(Math.max(0, Number(inv.systemIdx) || 0), S.totalSystemsCreated, time);
        if (!gPos || !isFinite(gPos.x) || !isFinite(gPos.y)) continue;
        origin = { x: gPos.x, y: gPos.y };
        orbitWorld = 40;
        project = function (x, y) { return { x: x, y: y }; };
      } else {
        for (let j = 0; j < S.planets.length; j++) {
          if (S.planets[j].seed === inv.planetSeed) { victim = S.planets[j]; break; }
        }
        if (!victim) continue;
        origin = getPlanetWorldPos(victim, (typeof performance !== 'undefined' && performance.now) ? performance.now() / 1000 : Date.now() / 1000);
        orbitWorld = victim.diameter * 25;
        project = worldToScreen;
      }
      const sp = project(origin.x, origin.y);
      const pulse = 1 + 0.15 * Math.sin(time * 4);

      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const aura = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, 45 * zUi * pulse);
      aura.addColorStop(0, 'rgba(255, 40, 40, 0.35)'); aura.addColorStop(0.6, 'rgba(255, 40, 40, 0.15)'); aura.addColorStop(1, 'rgba(255, 40, 40, 0)');
      ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(sp.x, sp.y, 45 * zUi * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      for (let si = 0; si < inv.ships.length; si++) {
        const ship = inv.ships[si];
        if (ship.destroyed) continue;
        const wx = origin.x + Math.cos(ship.angle) * orbitWorld * ship.dist;
        const wy = origin.y + Math.sin(ship.angle) * orbitWorld * ship.dist * 0.5;
        const ssp = project(wx, wy);
        ctx.save(); ctx.translate(ssp.x, ssp.y); ctx.rotate(ship.angle + Math.PI / 2);
        drawInvaderShip(ctx, ship, zShip);
        ctx.restore();
      }

      drawFleetShots(ctx, inv, zShip, function (ship) {
        return project(
          origin.x + Math.cos(ship.angle) * orbitWorld * ship.dist,
          origin.y + Math.sin(ship.angle) * orbitWorld * ship.dist * 0.5
        );
      });

      const elapsed = now - inv.spawnedAt, total = INVASION_CFG.totalDuration;
      const remainMs = Math.max(0, total - elapsed);
      const mm = String(Math.floor(remainMs / 60000)).padStart(2, '0'), ss = String(Math.floor((remainMs % 60000) / 1000)).padStart(2, '0');
      const barW = 70 * zUi, barH = 4 * zUi;
      const barX = sp.x - barW / 2, barY = sp.y - Math.max(34, 40 * zUi);
      const planetLabel = victim ? PLANET_TYPES[victim.type].name : (inv.systemName || inv.planetName || 'Система');

      ctx.save();
      ctx.fillStyle = 'rgba(15, 5, 5, 0.85)'; ctx.fillRect(barX - 2, barY - 26 * zUi, barW + 4, 36 * zUi);
      ctx.strokeStyle = 'rgba(255, 60, 60, 0.6)'; ctx.strokeRect(barX - 2, barY - 26 * zUi, barW + 4, 36 * zUi);
      ctx.fillStyle = '#ffd0d0'; ctx.font = 'bold ' + Math.max(9, Math.round(7 * zUi)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('⚔ ' + planetLabel, sp.x, barY - 19 * zUi);

      const isDestroying = elapsed >= INVASION_CFG.robberyDuration;
      const phaseLabel = isDestroying ? '💀 УНИЧТОЖЕНИЕ' : '💰 ГРАБЁЖ';
      const phaseColor = isDestroying ? '#ff3030' : '#ff9944';
      ctx.fillStyle = phaseColor; ctx.fillRect(barX, barY - 10 * zUi, barW * (elapsed / total), barH);
      ctx.fillText(phaseLabel + ' · ' + mm + ':' + ss, sp.x, barY - 4 * zUi);
      ctx.restore();
    }
  }
}

window.spawnInvasion = spawnInvasion;
window.tickInvasions = tickInvasions;
window.drawInvasions = drawInvasions;
window.tryHitInvasionShip = tryHitInvasionShip;
window.invShipScreenPos = invShipScreenPos;
window.invasionHitRadius = invasionHitRadius;
window.invasionTapGrace = invasionTapGrace;
window.destroyPlanetByInvasion = destroyPlanetByInvasion;