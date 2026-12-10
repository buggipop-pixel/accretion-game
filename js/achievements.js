// ═══════════════════════════════════════════════════════════════
//  ACHIEVEMENTS.JS — Достижения и Ежедневные задания
// ═══════════════════════════════════════════════════════════════

// ★ Достижения — долгие цели, а не «первые 5 минут». За каждое —
//   1 кусок Прайм-системы. 5 кусков = 1 система, всего 10 ачивок = 2 системы.
const ACHIEVEMENTS = [
  // ★ progress() — чтобы игрок видел, СКОЛЬКО осталось, а не «???».
  //   Скрытых достижений больше нет: непонятная цель = забытая цель.
  { id: 'ach_systems_10',  name: 'Экспансия',        desc: 'Основано 10 систем',            progress: () => [S.systems, 10],  check: () => S.systems >= 10 },
  { id: 'ach_systems_50',  name: 'Империя',         desc: 'Основано 50 систем',            progress: () => [S.systems, 50],  check: () => S.systems >= 50 },
  { id: 'ach_systems_150', name: 'Галактический дом', desc: 'Основано 150 систем',          progress: () => [S.systems, 150], check: () => S.systems >= 150 },
  { id: 'ach_prestige_1',  name: 'Первая сверхновая', desc: 'Соверши 1-й престиж',          progress: () => [S.prestigeLevel, 1], check: () => S.prestigeLevel >= 1 },
  { id: 'ach_prestige_3',  name: 'Ветеран вспышек',  desc: 'Соверши 3-й престиж',           progress: () => [S.prestigeLevel, 3], check: () => S.prestigeLevel >= 3 },
  { id: 'ach_dust_1e12',   name: 'Пылевой магнат',   desc: 'Добудь 1 трлн пыли всего',      progress: () => [S.dustTotal, 1e12], check: () => S.dustTotal >= 1e12 },
  { id: 'ach_defend_25',   name: 'Щит галактики',    desc: 'Отбей 25 вторжений',            progress: () => [(S.stats && S.stats.invasionsDefeated) || 0, 25], check: () => (S.stats && S.stats.invasionsDefeated >= 25) },
  { id: 'ach_defend_100',  name: 'Несокрушимый',     desc: 'Отбей 100 вторжений',           progress: () => [(S.stats && S.stats.invasionsDefeated) || 0, 100], check: () => (S.stats && S.stats.invasionsDefeated >= 100) },
  { id: 'ach_missions_50', name: 'Космический волк', desc: 'Заверши 50 миссий (кометы/экспедиции)', progress: () => [((S.stats?.comets || 0) + (S.stats?.expeditions || 0)), 50], check: () => ((S.stats?.comets || 0) + (S.stats?.expeditions || 0) >= 50) },
  { id: 'ach_planets_300', name: 'Архитектор миров', desc: '300 планет в империи',          progress: () => [(typeof totalPlanetCount === 'function' ? totalPlanetCount() : 0), 300], check: () => (typeof totalPlanetCount === 'function' ? totalPlanetCount() : 0) >= 300 },
];

// Сколько всего кусков можно получить и сколько нужно на систему.
const PRIME_PART_TOTAL = 10;
const PRIME_PART_PER_SYSTEM = 5;
const PRIME_MAX_CRAFTS = 2;

// ★ Журнал выдач бустера. Сервер по нему отличает игровую награду
//   (ежедневка) от подмены сейва и показывает источник в админке.
const BOOSTER_JOURNAL_MAX = 20;
function noteBoosterGrant(source, hours) {
  if (!S.boosters) S.boosters = { incomeUntil: 0 };
  const list = Array.isArray(S.boosters.journal) ? S.boosters.journal : [];
  list.push({
    src: String(source || 'unknown'),
    at: Date.now(),
    hours: Math.max(0, Number(hours) || 0),
  });
  S.boosters.journal = list.slice(-BOOSTER_JOURNAL_MAX);
  return S.boosters.journal;
}
if (typeof window !== 'undefined') window.noteBoosterGrant = noteBoosterGrant;

// ★ В режиме серверного кошелька игровая награда должна попасть в
//   серверное право, иначе следующий /api/save обрежет её как подделку.
function syncBoosterGrantToServer(source, hours) {
  if (typeof window === 'undefined' || !window.__serverWallet) return;
  if (typeof premiumApiPost !== 'function' || typeof getPremiumInitData !== 'function') return;
  let initData = null;
  try { initData = getPremiumInitData(); } catch (e) { initData = null; }
  if (!initData) return;
  premiumApiPost('/api/booster-grant', { initData: initData, source: source, hours: hours })
    .then(function(r) {
      if (!r || !r.incomeUntil) return;
      if (!S.boosters) S.boosters = { incomeUntil: 0 };
      S.boosters.incomeUntil = Math.max(Number(S.boosters.incomeUntil) || 0, Number(r.incomeUntil) || 0);
      if (typeof saveGame === 'function') saveGame();
    })
    .catch(function() { /* офлайн — награда останется локальной */ });
}
if (typeof window !== 'undefined') window.syncBoosterGrantToServer = syncBoosterGrantToServer;

// ★ Старые сейвы: достижения уже были открыты, но куски за них не
//   начислялись (пул кусков появился позже). Восстанавливаем прогресс:
//   заработано = открытые достижения, потрачено = собранные системы.
function unlockedAchCount() {
  const map = (S.unlockedAch && typeof S.unlockedAch === 'object') ? S.unlockedAch : {};
  let n = 0;
  for (let i = 0; i < ACHIEVEMENTS.length; i++) if (map[ACHIEVEMENTS[i].id]) n++;
  return n;
}

function syncPrimePartsFromAchievements() {
  const unlocked = Math.min(PRIME_PART_TOTAL, unlockedAchCount());
  const crafts = Math.max(0, Math.floor(Number(S.primeCrafts) || 0));
  const expected = Math.max(0, unlocked - crafts * PRIME_PART_PER_SYSTEM);
  const current = Math.max(0, Number(S.primeParts) || 0);
  if (expected <= current) return false;
  S.primeParts = Math.min(PRIME_PART_TOTAL, expected);
  if (typeof toast === 'function') {
    toast('🧩 Куски Прайма восстановлены', '+' + (S.primeParts - current) + ' за уже открытые достижения');
  }
  if (typeof saveGame === 'function') saveGame();
  return true;
}
function checkAchievements() {
  // ★ Сначала восстанавливаем куски за уже открытые достижения.
  syncPrimePartsFromAchievements();
  if (!S.unlockedAch) S.unlockedAch = {};
  let earnedAny = false;

  for (let i = 0; i < ACHIEVEMENTS.length; i++) {
    const a = ACHIEVEMENTS[i];
    if (!S.unlockedAch[a.id] && a.check()) {
      S.unlockedAch[a.id] = true;
      S.primeParts = Math.min(PRIME_PART_TOTAL, (Number(S.primeParts) || 0) + 1);
      toast('🏆 Достижение: ' + a.name, '🧩 Кусков Прайма: ' + S.primeParts + '/' + PRIME_PART_TOTAL);
      if (typeof addEvent === 'function') {
        addEvent('milestone', '🏆 «' + a.name + '» · кусок Прайма ' + S.primeParts + '/' + PRIME_PART_TOTAL);
      }
      earnedAny = true;
    }
  }
  if (earnedAny) {
    saveGame();
    if (document.getElementById('achModal').classList.contains('show')) {
      renderAchievements();
    }
  }
}

// ─── Ежедневные задания ───────────────────────────────────────
// ★ ЦЕЛИ АДАПТИВНЫЕ. Раньше было «100K пыли / 50 кликов / 3 планеты»
//   на любой стадии: на империи из 7500 планет пыль закрывалась за тик,
//   а «3 планеты» вообще нельзя было собрать — в системе максимум 8 планет,
//   и она быстро заполняется. Теперь цель считается от дохода и размера
//   империи, а у каждого задания СВОЯ награда: бустер, корабль, щит.

// Бонус за все задания дня — в минутах дохода (растёт вместе с империей).
const DAILY_FULL_BONUS = { metalsMinutes: 30, dustMinutes: 15, energyMinutes: 10 };

function dailyIncomeRates() {
  return {
    metals: (typeof metalsPerSec === 'function') ? Math.max(0, metalsPerSec()) : 0,
    dust: (typeof dustPerSec === 'function') ? Math.max(0, dustPerSec()) : 0,
    energy: (typeof energyPerSec === 'function') ? Math.max(0, energyPerSec()) : 0,
  };
}

// fmt живёт в ui.js, а серверный sandbox (lib/game-core.js) его не грузит.
function dailyFmt(n) {
  const v = Number(n);
  if (!isFinite(v)) return '0';
  return (typeof fmt === 'function') ? fmt(v) : String(Math.floor(v));
}

// Сколько планет у игрока во всех системах (без обращения к приватным полям).
function dailyPlanetTotal() {
  if (typeof totalPlanetCount === 'function') {
    try {
      const n = Number(totalPlanetCount());
      if (isFinite(n) && n >= 0) return n;
    } catch (e) { /* fallback ниже */ }
  }
  let total = Array.isArray(S.planets) ? S.planets.length : 0;
  if (Array.isArray(S.otherSystems)) {
    for (let i = 0; i < S.otherSystems.length; i++) {
      const sys = S.otherSystems[i];
      if (sys && Array.isArray(sys.planets)) total += sys.planets.length;
    }
  }
  return total;
}

// Округление цели вверх до 2 значащих цифр: 123456 -> 130000.
function dailyTargetRound(value) {
  const v = Math.max(1, Math.ceil(Number(value) || 1));
  const pow = Math.pow(10, Math.max(0, Math.floor(Math.log10(v)) - 1));
  return Math.ceil(v / pow) * pow;
}

function buildDailyQuests() {
  const rates = dailyIncomeRates();
  const planets = dailyPlanetTotal();
  const systems = Math.max(1, Number(S.systems) || 1);
  const boostMult = (typeof PREMIUM_CFG !== 'undefined' && PREMIUM_CFG.booster && Number(PREMIUM_CFG.booster.incomeMult)) || 2;

  // Пыль: ~15 минут твоей добычи. Минимум 20K — чтобы на старте было ощутимо.
  const dustTarget = dailyTargetRound(Math.max(20000, rates.dust * 60 * 15));

  // Клики: ручная работа, растёт логарифмически от размера империи (40..90).
  const clickTarget = Math.max(40, Math.min(90,
    40 + Math.floor(Math.log10(Math.max(10, planets)) * 12)));

  // Вторжения: на большой империи просим отбить две атаки.
  const invasionTarget = (systems >= 50 || planets >= 200) ? 2 : 1;

  return [
    {
      id: 'd_dust',
      name: 'Собери ' + dailyFmt(dustTarget) + ' пыли',
      desc: 'Цель = ~15 минут твоей добычи',
      target: dustTarget,
      reward: { type: 'booster', hours: 1 },
      rewardLabel: '⚡ Бустер ×' + boostMult + ' на 1 ч',
    },
    {
      id: 'd_click',
      name: 'Сделай ' + clickTarget + ' кликов',
      desc: 'Клик по космосу засчитывается',
      target: clickTarget,
      reward: { type: 'ship', shipKey: 'dreadnought', count: 1 },
      rewardLabel: '🚀 Дредноут ×1',
    },
    {
      id: 'd_invasion',
      name: 'Отбей ' + invasionTarget + (invasionTarget === 1 ? ' вторжение' : ' вторжения'),
      desc: 'Сбей эскадру или отпугни обороной',
      target: invasionTarget,
      reward: { type: 'shield', hours: 4 },
      rewardLabel: '🛡 Щит обороны 4 ч',
    },
  ];
}

function currentDailyDayIndex() {
  return (typeof serverDayIndex === 'function')
    ? serverDayIndex(Date.now())
    : Math.floor(Date.now() / 86400000);
}

// План дня хранится в сейве, чтобы цели не «прыгали» между входами.
function ensureDailyQuests() {
  const dayIdx = currentDailyDayIndex();
  const list = S.dailyQuests;
  const broken = !Array.isArray(list) || list.length === 0 ||
    Number(S.dailyQuestsDay) !== dayIdx ||
    list.some(function (q) {
      return !q || typeof q.id !== 'string' || !(Number(q.target) > 0) ||
        !q.reward || typeof q.reward.type !== 'string';
    });
  if (broken) {
    S.dailyQuests = buildDailyQuests();
    S.dailyQuestsDay = dayIdx;
  }
  if (!S.dailyProgress || typeof S.dailyProgress !== 'object') S.dailyProgress = {};
  for (let i = 0; i < S.dailyQuests.length; i++) {
    const id = S.dailyQuests[i].id;
    if (typeof S.dailyProgress[id] !== 'number' || !isFinite(S.dailyProgress[id])) S.dailyProgress[id] = 0;
  }
  return S.dailyQuests;
}

function getDailyQuests() {
  return ensureDailyQuests();
}

// Ресурсная награда (бонус за все задания дня).
function grantDailyReward(rew) {
  const capRaw = (typeof metalsCap === 'function') ? Number(metalsCap()) : Infinity;
  const curMetals = Math.max(0, Number(S.metalAmount) || 0);
  const metalsCapNow = Number.isFinite(capRaw) && capRaw > 0 ? Math.max(curMetals, capRaw) : Infinity;
  S.metalAmount = Math.min(curMetals + (Number(rew.metals) || 0), metalsCapNow);
  const d = Math.max(0, Math.floor(Number(rew.dust) || 0));
  if (d > 0) { S.dust = Math.max(0, Number(S.dust) || 0) + d; S.dustTotal = Math.max(0, Number(S.dustTotal) || 0) + d; }
  S.energy = Math.max(0, Number(S.energy) || 0) + Math.max(0, Math.floor(Number(rew.energy) || 0));
  return rew;
}

// ★ Награда по типу задания: бустер дохода / корабль / щит обороны.
function grantDailyQuestReward(q) {
  const r = (q && q.reward) || {};
  const now = Date.now();

  if (r.type === 'booster') {
    const hours = Math.max(0.1, Number(r.hours) || 1);
    if (!S.boosters) S.boosters = { incomeUntil: 0 };
    const base = Math.max(now, Number(S.boosters.incomeUntil) || 0);
    S.boosters.incomeUntil = base + hours * 3600 * 1000;
    noteBoosterGrant('daily', hours);
    syncBoosterGrantToServer('daily', hours);
    const mult = (typeof PREMIUM_CFG !== 'undefined' && PREMIUM_CFG.booster && Number(PREMIUM_CFG.booster.incomeMult)) || 2;
    return '⚡ Бустер дохода ×' + mult + ' на ' + hours + ' ч';
  }

  if (r.type === 'ship') {
    const ships = (typeof FLEET_CFG !== 'undefined' && FLEET_CFG.ships) ? FLEET_CFG.ships : {};
    const key = ships[r.shipKey] ? r.shipKey : (ships.dreadnought ? 'dreadnought' : Object.keys(ships)[0]);
    if (!key) return '🚀 Корабль (Верфь ещё недоступна)';
    const count = Math.max(1, Math.floor(Number(r.count) || 1));
    if (!S.fleet) S.fleet = {};
    S.fleet[key] = Math.max(0, Number(S.fleet[key]) || 0) + count;
    S.fleetActive = true;
    return '🚀 ' + (ships[key].name || 'Корабль') + ' ×' + count;
  }

  if (r.type === 'shield') {
    const hours = Math.max(0.5, Number(r.hours) || 4);
    const base = Math.max(now, Number(S.defenseShieldUntil) || 0);
    S.defenseShieldUntil = base + hours * 3600 * 1000;
    return '🛡 Щит обороны на ' + hours + ' ч';
  }

  return '🎁 Награда';
}

function checkDailyReset() {
  const now = Date.now();
  const lastReset = S.lastDailyReset || 0;
  // ★ Ежедневки сбрасываются по единому серверному дню (04:00 МСК),
  //   а не «через 24 часа от последнего входа».
  const dayIdx = (typeof serverDayIndex === 'function') ? serverDayIndex(now) : Math.floor(now / 86400000);
  const newDay = Number(S.dailyDayIndex) !== dayIdx;
  if (newDay || lastReset === 0) {
    S.lastDailyReset = now;
    S.dailyDayIndex = dayIdx;
    S.dailyProgress = {};
    S.dailyClaimed = {};
    S.dailyBonusClaimed = false;
    // ★ Новый день — новые цели под текущую стадию игрока.
    S.dailyQuests = buildDailyQuests();
    S.dailyQuestsDay = dayIdx;
    saveGame();
  } else {
    ensureDailyQuests();
  }
}

function trackDaily(type, amount) {
  if (!type) return;
  const add = Number(amount);
  if (!(add > 0)) return;
  if (!S.dailyProgress || typeof S.dailyProgress !== 'object') S.dailyProgress = {};
  if (typeof S.dailyProgress[type] !== 'number' || !isFinite(S.dailyProgress[type])) S.dailyProgress[type] = 0;
  S.dailyProgress[type] += add;
}

function claimDaily(id) {
  const quests = getDailyQuests();
  const q = quests.find(function (x) { return x.id === id; });
  if (!q) return false;
  if (!S.dailyClaimed) S.dailyClaimed = {};
  if (S.dailyClaimed[id]) return false;

  const progress = (S.dailyProgress && S.dailyProgress[id]) || 0;
  if (!(progress >= q.target)) return false;

  S.dailyClaimed[id] = true;
  const rewardText = grantDailyQuestReward(q);
  if (typeof toast === 'function') toast('🎁 Награда получена', rewardText);
  if (!S.stats) S.stats = {};
  S.stats.dailyClaims = (Number(S.stats.dailyClaims) || 0) + 1;

  // Бонус за все задания дня — ресурсы в минутах дохода.
  const doneCount = quests.filter(function (x) { return S.dailyClaimed[x.id]; }).length;
  if (doneCount >= quests.length && !S.dailyBonusClaimed) {
    S.dailyBonusClaimed = true;
    const rates = dailyIncomeRates();
    const bonus = grantDailyReward({
      metals: Math.max(1500, Math.floor(rates.metals * 60 * DAILY_FULL_BONUS.metalsMinutes)),
      dust: Math.max(5000, Math.floor(rates.dust * 60 * DAILY_FULL_BONUS.dustMinutes)),
      energy: Math.max(1000, Math.floor(rates.energy * 60 * DAILY_FULL_BONUS.energyMinutes)),
    });
    if (typeof toast === 'function') {
      toast('🏅 Все задания дня', '+' + dailyFmt(bonus.metals) + ' ⚙ · +' + dailyFmt(bonus.dust) + ' ✦ · +' + dailyFmt(bonus.energy) + ' ⚡');
    }
  }

  saveGame();
  renderAchievements();
  return true;
}

// ─── UI Модалки ─────────────────────────────────────────────────
function openAchievements() {
  const modal = document.getElementById('achModal');
  if (!modal) return;
  modal.classList.add('show');
  renderAchievements();
}

function renderAchievements() {
  const body = document.getElementById('achBody');
  if (!body) return;
  syncPrimePartsFromAchievements();

  let html = '<div class="modal-title">🏆 Достижения и Задания</div>';
  html += '<button class="pour-btn" style="width:100%; margin:8px 0 4px;" onclick="openLeaderboard()">🏆 Топ игроков</button>';

  // --- Куски Прайма ---
  const parts = Number(S.primeParts) || 0;
  const crafts = Number(S.primeCrafts) || 0;
  const canCraft = parts >= PRIME_PART_PER_SYSTEM && crafts < PRIME_MAX_CRAFTS;
  html += '<div class="ach-section"><div class="ach-sec-title">🧩 Куски Прайма</div>';
  html += '<div class="ach-item"><div class="ach-info">' +
    '<div class="ach-name">' + parts + ' / ' + PRIME_PART_TOTAL + ' кусков</div>' +
    '<div class="ach-desc">Собрано систем: ' + crafts + ' / ' + PRIME_MAX_CRAFTS +
    ' · 5 кусков = 1 Прайм-система</div></div>';
  if (crafts >= PRIME_MAX_CRAFTS) {
    html += '<button class="ach-btn claimed" disabled>МАКС</button>';
  } else if (canCraft) {
    html += '<button class="ach-btn ready" onclick="craftPrimeFromParts()">Собрать 🧩5</button>';
  } else {
    html += '<button class="ach-btn" disabled>🧩' + PRIME_PART_PER_SYSTEM + '</button>';
  }
  html += '</div>';
  // Серия отбитий: защита теперь платит, и это видно игроку.
  const streakNow = Math.max(0, Math.floor(Number(S.defenseStreak) || 0));
  const streakBest = Math.max(streakNow, Math.floor(Number(S.defenseStreakBest) || 0));
  // ★ Пороги серии 3/6/9 — разовые: показываем ближайший неполученный.
  const claimedMarks = (S.defenseMilestones && typeof S.defenseMilestones === 'object') ? S.defenseMilestones : {};
  const nextMilestone = [3, 6, 9].find(function (v) { return !claimedMarks[v] && v > streakNow; }) || 0;
  html += '<div class="row-stat" style="font-size:10px;color:#8b7fd4;margin-top:4px;">' +
    '<span>🔥 Серия отбитий: ' + streakNow + ' (лучшая ' + streakBest + ')</span>' +
    '<span>' + (nextMilestone ? 'до щита ещё ' + (nextMilestone - streakNow) + ' отб.' : 'щиты серии получены') + '</span></div>';
  html += '</div>';
  
  // --- Ежедневные ---
  html += '<div class="ach-section"><div class="ach-sec-title">📅 Ежедневные</div>';
  // ★ План дня собирается под текущую стадию: меньше дохода — меньшие цели.
  const dailyQuests = getDailyQuests();
  for (let i = 0; i < dailyQuests.length; i++) {
    const q = dailyQuests[i];
    const prog = (S.dailyProgress && S.dailyProgress[q.id]) || 0;
    const isClaimed = S.dailyClaimed && S.dailyClaimed[q.id];
    const isReady = prog >= q.target;
    const rwLabel = q.rewardLabel || '🎁 Награда';
    const curLabel = dailyFmt(Math.min(prog, q.target));
    const targetLabel = dailyFmt(q.target);

    html += '<div class="ach-item">';
    html += '<div class="ach-info"><div class="ach-name">' + q.name + '</div>';
    html += '<div class="ach-desc">' + (q.desc || 'За сегодня') + '</div>';
    html += '<div class="ach-desc">Награда: ' + rwLabel + '</div>';
    html += '<div class="ach-prog">' + curLabel + ' / ' + targetLabel + '</div></div>';
    if (isClaimed) {
      html += '<button class="ach-btn claimed" disabled>✓</button>';
    } else if (isReady) {
      html += '<button class="ach-btn ready" onclick="claimDaily(\'' + q.id + '\')">Забрать</button>';
    } else {
      html += '<button class="ach-btn" disabled>🎯</button>';
    }
    html += '</div>';
  }
  html += '<div class="ach-desc" style="font-size:9px;margin-top:2px;">Цели подстраиваются под твою стадию — каждый день заново.</div>';
  html += '</div>';

  // --- Достижения ---
  html += '<div class="ach-section"><div class="ach-sec-title">🏆 Достижения</div>';
  for (let i = 0; i < ACHIEVEMENTS.length; i++) {
    const a = ACHIEVEMENTS[i];
    const unlocked = S.unlockedAch && S.unlockedAch[a.id];
    html += '<div class="ach-item ' + (unlocked ? 'unlocked' : '') + '">';
    // ★ Больше никаких «???»: цель, прогресс и награда видны всегда.
    let pr = null;
    try { pr = (typeof a.progress === 'function') ? a.progress() : null; } catch (e) { pr = null; }
    const cur = pr ? Math.max(0, Number(pr[0]) || 0) : 0;
    const max = pr ? Math.max(1, Number(pr[1]) || 1) : 1;
    const pct = Math.max(0, Math.min(100, Math.round((cur / max) * 100)));
    const curLabel = (typeof fmt === 'function') ? fmt(cur) : String(Math.floor(cur));
    const maxLabel = (typeof fmt === 'function') ? fmt(max) : String(Math.floor(max));
    html += '<div class="ach-info"><div class="ach-name">' + a.name + '</div>';
    html += '<div class="ach-desc">' + a.desc + '</div>';
    html += '<div class="ach-prog">' + (unlocked ? 'готово' : curLabel + ' / ' + maxLabel + ' · ' + pct + '%') + '</div></div>';
    html += '<div class="ach-reward">' + (unlocked ? '✓' : '🧩') + '</div>';
    html += '</div>';
  }
  html += '</div>';
  body.innerHTML = html;
}

// ★ Сборка Прайм-системы из 5 кусков. Тот же пул, что и у сундука.
function craftPrimeFromParts() {
  const parts = Number(S.primeParts) || 0;
  const crafts = Number(S.primeCrafts) || 0;
  if (crafts >= PRIME_MAX_CRAFTS) { toast('Прайм уже собран', 'Максимум ' + PRIME_MAX_CRAFTS + ' систем за достижения'); return false; }
  if (parts < PRIME_PART_PER_SYSTEM) { toast('Мало кусков', 'Нужно ' + PRIME_PART_PER_SYSTEM + ', есть ' + parts); return false; }
  if (typeof CHEST_CFG === 'undefined' || !Array.isArray(CHEST_CFG.lootTable)) return false;

  const loot = CHEST_CFG.lootTable;
  const total = loot.reduce(function(sum, item) { return sum + (Number(item.weight) || 0); }, 0);
  let roll = Math.random() * total;
  let key = loot[0].key;
  for (let i = 0; i < loot.length; i++) {
    roll -= Number(loot[i].weight) || 0;
    if (roll <= 0) { key = loot[i].key; break; }
  }
  const prime = (typeof createPrimeSystem === 'function') ? createPrimeSystem(key) : null;
  if (!prime) return false;

  S.primeParts = parts - PRIME_PART_PER_SYSTEM;
  S.primeCrafts = crafts + 1;
  saveGame();
  if (typeof showChestResult === 'function') showChestResult(prime, { free: true });
  renderAchievements();
  return true;
}


window.checkAchievements = checkAchievements;
window.craftPrimeFromParts = craftPrimeFromParts;
window.checkDailyReset = checkDailyReset;
window.trackDaily = trackDaily;
window.claimDaily = claimDaily;
window.getDailyQuests = getDailyQuests;
window.buildDailyQuests = buildDailyQuests;
window.openAchievements = openAchievements;