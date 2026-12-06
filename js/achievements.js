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

// ─── Ежедневные задания (3 штуки в день) ───────────────────────
// ★ Награда ежедневок теперь в МИНУТАХ ДОХОДА, а не в фиксированных
//   металлах: 50 ⚙ бессмысленны и на старте, и в империи на 2000 систем.
const DAILY_QUESTS = [
  { id: 'd_dust', name: 'Собери 100K пыли', desc: 'За сегодня', target: 100000, metalsMinutes: 12, dustMinutes: 6 },
  { id: 'd_click', name: 'Сделай 50 кликов', desc: 'За сегодня', target: 50, metalsMinutes: 8, dustMinutes: 4 },
  { id: 'd_planet', name: 'Собери 3 планеты', desc: 'За сегодня', target: 3, metalsMinutes: 16, dustMinutes: 8 },
];

// Бонус за все 3 задания дня — тоже в минутах дохода.
const DAILY_FULL_BONUS = { metalsMinutes: 30, dustMinutes: 15, energyMinutes: 10 };

function dailyIncomeRates() {
  return {
    metals: (typeof metalsPerSec === 'function') ? Math.max(0, metalsPerSec()) : 0,
    dust: (typeof dustPerSec === 'function') ? Math.max(0, dustPerSec()) : 0,
    energy: (typeof energyPerSec === 'function') ? Math.max(0, energyPerSec()) : 0,
  };
}

// Награда растёт вместе с империей: никогда не обесценивается.
// ★ Имя НЕ dailyRewardFor: в config.js уже есть глобальная dailyRewardFor(day,
//   rates, systems) для модалки «Ежедневные награды». Два одинаковых имени в
//   classic-скриптах перетирали друг друга, и модалка показывала undefined.
function dailyQuestRewardFor(q) {
  const rate = dailyIncomeRates();
  return {
    metals: Math.max(500, Math.floor(rate.metals * 60 * (Number(q.metalsMinutes) || 0))),
    dust: Math.max(2000, Math.floor(rate.dust * 60 * (Number(q.dustMinutes) || 0))),
    energy: Math.max(500, Math.floor(rate.energy * 60 * (Number(q.energyMinutes) || 0))),
  };
}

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
    S.dailyProgress = { d_dust: 0, d_click: 0, d_planet: 0 };
    S.dailyClaimed = {};
    S.dailyBonusClaimed = false;
    saveGame();
  }
}

function trackDaily(type, amount) {
  if (!S.dailyProgress) S.dailyProgress = { d_dust: 0, d_click: 0, d_planet: 0 };
  if (S.dailyProgress[type] !== undefined) {
    S.dailyProgress[type] += amount;
  }
}

function claimDaily(id) {
  const q = DAILY_QUESTS.find(function(q) { return q.id === id; });
  if (!q) return;
  if (!S.dailyClaimed) S.dailyClaimed = {};
  if (S.dailyClaimed[id]) return;
  
  const progress = (S.dailyProgress && S.dailyProgress[id]) || 0;
  if (progress >= q.target) {
    S.dailyClaimed[id] = true;
    // ★ Награда в минутах дохода — полезна на любом этапе игры.
    const rew = grantDailyReward(dailyQuestRewardFor(q));
    const f = (typeof fmt === 'function') ? fmt : function (n) { return String(Math.floor(n)); };
    toast('🎁 Награда получена', '+' + f(rew.metals) + ' ⚙ · +' + f(rew.dust) + ' ✦ · +' + f(rew.energy) + ' ⚡');
    // Бонус за все три задания дня.
    const doneCount = DAILY_QUESTS.filter(function (x) { return S.dailyClaimed[x.id]; }).length;
    if (doneCount >= DAILY_QUESTS.length && !S.dailyBonusClaimed) {
      S.dailyBonusClaimed = true;
      const bonus = grantDailyReward({
        metals: Math.max(1500, Math.floor(dailyIncomeRates().metals * 60 * DAILY_FULL_BONUS.metalsMinutes)),
        dust: Math.max(5000, Math.floor(dailyIncomeRates().dust * 60 * DAILY_FULL_BONUS.dustMinutes)),
        energy: Math.max(1000, Math.floor(dailyIncomeRates().energy * 60 * DAILY_FULL_BONUS.energyMinutes)),
      });
      toast('🏅 Все задания дня', '+' + f(bonus.metals) + ' ⚙ · +' + f(bonus.dust) + ' ✦ · +' + f(bonus.energy) + ' ⚡');
    }
    saveGame();
    renderAchievements();
  }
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
  for (let i = 0; i < DAILY_QUESTS.length; i++) {
    const q = DAILY_QUESTS[i];
    const prog = (S.dailyProgress && S.dailyProgress[q.id]) || 0;
    const isClaimed = S.dailyClaimed && S.dailyClaimed[q.id];
    const isReady = prog >= q.target;
    // ★ Показываем реальную награду в минутах дохода — она растёт с империей.
    const qRew = (typeof dailyQuestRewardFor === 'function') ? dailyQuestRewardFor(q) : { metals: 0, dust: 0 };
    const rwLabel = '⚙' + (q.metalsMinutes || 0) + 'м ✦' + (q.dustMinutes || 0) + 'м';
    const rwFull = (typeof fmt === 'function')
      ? fmt(qRew.metals) + ' ⚙ · ' + fmt(qRew.dust) + ' ✦'
      : rwLabel;
    
    html += '<div class="ach-item">';
    html += '<div class="ach-info"><div class="ach-name">' + q.name + '</div>';
    html += '<div class="ach-desc">Награда: ' + rwFull + '</div>';
    html += '<div class="ach-prog">' + Math.min(prog, q.target) + ' / ' + q.target + '</div></div>';
    if (isClaimed) {
      html += '<button class="ach-btn claimed" disabled>✓</button>';
    } else if (isReady) {
      html += '<button class="ach-btn ready" onclick="claimDaily(\'' + q.id + '\')">Забрать ' + rwLabel + '</button>';
    } else {
      html += '<button class="ach-btn" disabled>' + rwLabel + '</button>';
    }
    html += '</div>';
  }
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
window.openAchievements = openAchievements;