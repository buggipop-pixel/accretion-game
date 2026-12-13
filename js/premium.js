// ═══════════════════════════════════════════════════════════════
//  PREMIUM.JS — Магазин, Сундуки, Премиум-Щит
// ═══════════════════════════════════════════════════════════════

// ─── API: сервер на Render ──────────────────────────────────────
const API_BASE = 'https://accretion-api-proxy.buggipop.workers.dev';

function getPremiumInitData() {
  const tg = window.Telegram && window.Telegram.WebApp;
  return (tg && tg.initData) ? tg.initData : '';
}

async function premiumApiPost(path, payload, timeoutMs) {
  const opts = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
  // ★ Тот же failover, что и у облачных сейвов: если *.workers.dev блокируется
  // у игрока, покупка/клейм должны уйти на запасной адрес.
  let req = (typeof window.cloudFetch === 'function')
    ? window.cloudFetch(path, opts)
    : fetch(API_BASE + path, opts);
  // ★ Жёсткий таймаут для создания счёта: когда прокси отдаёт 502/429,
  // cloudFetch может перебирать адреса десятки секунд — кнопка «умирает».
  if (timeoutMs > 0) {
    req.catch(function () { /* поздний reject не должен всплывать */ });
    req = Promise.race([req, new Promise(function (_, reject) {
      setTimeout(function () {
        const err = new Error('timeout');
        err.status = 0;
        err.timeout = true;
        reject(err);
      }, timeoutMs);
    })]);
  }
  const res = await req;
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    // ★ status нужен наверх: claimPurchase отличает 404/410 (покупки нет)
    // от сети/5xx (можно повторить).
    const err = new Error((data && data.error) ? data.error : ('HTTP ' + res.status));
    err.status = res.status;
    throw err;
  }
  return data;
}

// ★ Кнопка на время сетевого запроса: игрок сразу видит, что клик принят,
//   даже если сервер отвечает медленно (сейчас прокси часто 502/429).
function beginPurchase(ev, label) {
  const btn = ev && ev.currentTarget;
  if (!btn) return null;
  if (btn.dataset && btn.dataset.buyBusy === '1') return null;
  if (btn.dataset) {
    btn.dataset.buyBusy = '1';
    btn.dataset.buyLabel = btn.textContent;
  }
  btn.disabled = true;
  btn.textContent = label || '⏳ Подождите…';
  return btn;
}
function endPurchase(btn) {
  if (!btn || !btn.dataset) return;
  btn.dataset.buyBusy = '';
  btn.disabled = false;
  if (btn.dataset.buyLabel) btn.textContent = btn.dataset.buyLabel;
}

// Запрос реальной ссылки на оплату у сервера (bot.createInvoiceLink)
async function getInvoiceLink(product) {
  const initData = getPremiumInitData();
  if (!initData) return null;
  try {
    // ★ 8 секунд: дольше держать кнопку в «загрузке» бессмысленно.
    const r = await premiumApiPost('/api/create-invoice', { initData: initData, product: product }, 8000);
    return (r && r.invoiceLink) ? r.invoiceLink : null;
  } catch (e) {
    console.warn('[premium] create-invoice failed:', e.message);
    return null;
  }
}

// Подтверждение выдачи покупки на сервере. Награду выдаёт ТОЛЬКО сервер:
// 404/410/409 = «покупки нет / уже выдана / истекла», и начислять лут
// локально нельзя — именно так сундук получали бесплатно.
// Сеть и 5xx повторяем: оплата могла пройти, а ответ потеряться.
function claimPurchase(product, attemptsLeft) {
  const initData = getPremiumInitData();
  if (!initData) return Promise.reject(new Error('Нет initData Telegram'));

  const left = Number.isFinite(attemptsLeft) ? attemptsLeft : 2;

  return premiumApiPost('/api/claim', { initData: initData, product: product })
    .catch(function(e) {
      const status = Number(e && e.status) || 0;
      const retryable = !status || status >= 500;
      if (left > 0 && retryable) {
        return new Promise(function(resolve) { setTimeout(resolve, 1500); })
          .then(function() { return claimPurchase(product, left - 1); });
      }
      throw e;
    })
    .then(function(r) {
      // ★ Право на платный щит выдаёт сервер. Применяем его абсолютную метку,
      // чтобы покупка переживала переустановку и не зависела от сейва.
      if (r && r.entitlement && r.entitlement.shieldUntil) {
        const until = Number(r.entitlement.shieldUntil) || 0;
        if (until > (S.shieldUntil || 0)) {
          S.shieldUntil = until;
          if (typeof saveGame === 'function') saveGame();
          if (typeof updateUI === 'function') updateUI();
        }
      }
      return r;
    });
}
window.API_BASE = API_BASE;
function openPremiumShop() {
  const card = document.getElementById('modalCard');
  if (!card) return;

  const shieldActive = S.shieldUntil && S.shieldUntil > Date.now();
  const shieldLeft = shieldActive ? Math.ceil((S.shieldUntil - Date.now()) / 3600000) : 0;
  
  const boostActive = S.boosters && S.boosters.incomeUntil > Date.now();
  const boostLeft = boostActive ? Math.ceil((S.boosters.incomeUntil - Date.now()) / 3600000) : 0;
  const boosterCost = (typeof boosterPriceMetals === 'function') ? boosterPriceMetals() : PREMIUM_CFG.booster.costMetals;
  const todayIdx = (typeof serverDayIndex === 'function') ? serverDayIndex() : Math.floor(Date.now() / 86400000);
  const boughtBoosterToday = Number(S.boosterDay) === todayIdx;

  card.innerHTML = `
    <div class="modal-title">⚙ Магазин</div>
    <div class="modal-sub">Металлы: ${fmt(S.metalAmount || 0)} ⚙</div>

    <div class="info-box">
      <div class="row-stat">
        <span>🎁 Космический сундук</span>
        <span>Гарантированный Прайм-объект</span>
      </div>
      <button class="stars-btn" style="margin-top:8px; background:linear-gradient(135deg,#ffcc00,#ff9900); color:#000;" 
        onclick="buyPrimeChest(event)">
        ⭐ Открыть за ${CHEST_CFG.costStars} Stars
      </button>
    </div>

    <div class="info-box">
      <div class="row-stat">
        <span>🎒 Инвентарь сундуков</span>
        <span>${chestInventoryCount() ? (chestInventoryCount() + ' неоткрытых') : 'пусто'}</span>
      </div>
      <div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">Сундуки, выданные поддержкой или через админку: открываются когда удобно.</div>
      <button class="pour-btn" style="width:100%;margin-top:8px;" onclick="openChestInventory()">
        🎒 Открыть инвентарь${chestInventoryCount() ? ' (' + chestInventoryCount() + ')' : ''}
      </button>
    </div>

    <div class="info-box">
      <div class="row-stat">
        <span>🚀 Бустер Дохода (×${PREMIUM_CFG.booster.incomeMult})</span>
        <span>${boostActive ? 'Активен ' + boostLeft + 'ч' : PREMIUM_CFG.booster.hours + ' часа'}</span>
      </div>
      <div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">1 покупка в день за металл · цена = 0.5 часа добычи</div>
      <button class="pour-btn" style="width:100%;margin-top:8px;"
        onclick="buyIncomeBooster(event)" ${boughtBoosterToday ? 'disabled' : ((S.metalAmount || 0) >= boosterCost ? '' : 'disabled')}>
        ${boughtBoosterToday ? 'Куплено сегодня' : ((S.metalAmount || 0) >= boosterCost ? 'Купить за ' + fmt(boosterCost) + ' ⚙' : 'Нужно ' + fmt(boosterCost) + ' ⚙')}
      </button>
      <button class="stars-btn" style="margin-top:8px; background:linear-gradient(135deg,#ffcc00,#ff9900); color:#000;" onclick="buyBoosterWithStars(event)">
        ⭐ Ещё один за 75 Stars
      </button>
    </div>

    <div class="info-box">
      <div class="row-stat">
        <span>⭐ Премиум Щит (24ч)</span>
        <span>100% защита от вторжений и негативных событий</span>
      </div>
      <div class="modal-sub" style="margin-top:6px;color:#8b7fd4;">Альтернатива обороне: не требует уровней и флота.</div>
      <button class="stars-btn" style="margin-top:8px; background:linear-gradient(135deg,#ffb347,#ffcc00); color:#1a0f35;" onclick="buyPremiumShield(event)">
        ⭐ Купить за ${CHEST_CFG.shieldStars} Stars
      </button>
    </div>

    <button class="pour-btn" style="width:100%;margin-top:10px;background:rgba(255,94,94,0.2);border-color:rgba(255,94,94,0.5);color:#ff8a8a;"
      onclick="document.getElementById('modal').classList.remove('show');">
      ✕ Закрыть
    </button>
  `;
  document.getElementById('modal').classList.add('show');
}

// ─── ГЕНЕРАЦИЯ ИДЕАЛЬНОЙ СИСТЕМЫ ДЛЯ ПРАЙМА ─────────────────────
function generatePerfectPrimeSystem(primeData) {
  // Идеальная звезда для жизни
  let starType = 'G'; 
  let systemType = 'single';
  let planets = [];
  
  // ★ Строгий пул планет: 2 Лавы, 2 Земли, 2 Газа, 2 Льда
  // Расставлены от центра к краю (по орбитам 0-7)
  const perfectPlanets = [
    'lava',       // Орбита 0
    'lava',       // Орбита 1
    'superEarth', // Орбита 2
    'superEarth', // Орбита 3
    'gasGiant',   // Орбита 4
    'gasGiant',   // Орбита 5
    'iceGiant',   // Орбита 6
    'iceGiant'    // Орбита 7
  ];
  
  for (let i = 0; i < 8; i++) {
    const type = perfectPlanets[i];
    const orbitR = getOrbitR(i);
    
    planets.push({
      type: type, 
      angle: Math.random() * Math.PI * 2, 
      speed: 0.2 / Math.pow(orbitR / 90, 1.5),
      baseOrbitR: orbitR, 
      orbitR: orbitR, 
      driftPhase: Math.random() * Math.PI * 2,
      rotation: Math.random() * Math.PI * 2, 
      seed: Math.random() * 1e6,
      forming: false, 
      formUntil: 0, 
      mass: planetMass(type), 
      diameter: planetDiameter(type),
      moons: [], 
      precession: 0, 
      trueAnomaly: 0,
    });
  }
  
  const sys = {
    name: generateSystemName(),
    starType: starType, 
    systemType: systemType, 
    planets: planets,
    isPrime: true, 
    primeData: primeData,
  };
  
  return sys;
}

// ─── СУНДУКИ И РУЛЕТКА ──────────────────────────────────────────
// ─── СУНДУКИ ────────────────────────────────────────────────────
async function buyPrimeChest(ev) {
  const tg = window.Telegram && window.Telegram.WebApp;
  
  // Если мы в Телеграме и у нас есть метод openInvoice
  if (tg && typeof tg.openInvoice === 'function') {
    const btn = beginPurchase(ev, '⏳ Создаю счёт…');
    const invoiceLink = await getInvoiceLink('chest');
    if (!invoiceLink) {
      endPurchase(btn);
      toast('Магазин недоступен', 'Сервер оплаты не отвечает. Попробуйте позже');
      return;
    }
    
    tg.openInvoice(invoiceLink, function(status) {
      endPurchase(btn);
      if (status === 'paid') {
        toast('✅ Оплата прошла', 'Сундук открывается...');
        // ★ Награду выбирает сервер; локального fallback больше нет — он был дырой.
        claimPurchase('chest').then(function(r) {
          if (!r || !r.reward) {
            // Покупка оплачена, но сервер не назвал лут. Никакого локального
            // fallback: иначе сундук открывается бесплатно.
            toast('Награда не подтверждена', 'Напиши в поддержку — покупка не потеряется.');
            return;
          }
          startChestRoulette(r.reward);
        }).catch(function(e) {
          console.warn('[premium] chest claim failed:', e && e.message);
          toast('Оплата не подтверждена', 'Нет связи с сервером. Попробуй позже.');
        });
      } else if (status === 'cancelled') {
        toast('Оплата отменена', 'Вы не были списаны');
      } else {
        toast('Ошибка оплаты', 'Попробуйте позже');
      }
    });
    return;
  }

  // Заглушка ТОЛЬКО для локальной отладки: window.__DEV_SHOP = true.
  // Иначе игра, открытая просто в браузере, выдавала бы платный лут бесплатно.
  if (window.__DEV_SHOP === true) {
    startChestRoulette();
  } else {
    toast('Покупки только в Telegram', 'Открой игру через Telegram');
  }
}

// ─── ПРЕМИУМ ЩИТ ────────────────────────────────────────────────
async function buyPremiumShield(ev) {
  const tg = window.Telegram && window.Telegram.WebApp;
  
  if (tg && typeof tg.openInvoice === 'function') {
    const btn = beginPurchase(ev, '⏳ Создаю счёт…');
    const invoiceLink = await getInvoiceLink('shield');
    if (!invoiceLink) {
      endPurchase(btn);
      toast('Магазин недоступен', 'Сервер оплаты не отвечает. Попробуйте позже');
      return;
    }
    
    tg.openInvoice(invoiceLink, function(status) {
      endPurchase(btn);
      if (status === 'paid') {
        // ★ Награду выдаёт сервер: без подтверждённого права щит не включаем.
        claimPurchase('shield').then(function(r) {
          const until = r && r.entitlement && Number(r.entitlement.shieldUntil);
          if (!until) {
            toast('Награда не подтверждена', 'Напиши в поддержку — покупка не потеряется.');
            return;
          }
          activatePremiumShieldReward(until);
          toast('✅ Оплата прошла', 'Щит активирован!');
        }).catch(function(e) {
          console.warn('[premium] shield claim failed:', e && e.message);
          toast('Оплата не подтверждена', 'Нет связи с сервером. Попробуй позже.');
        });
      } else if (status === 'cancelled') {
        toast('Оплата отменена', '');
      }
    });
    return;
  }

  // Заглушка ТОЛЬКО для локальной отладки: window.__DEV_SHOP = true.
  if (window.__DEV_SHOP === true) {
    activatePremiumShieldReward();
  } else {
    toast('Покупки только в Telegram', 'Открой игру через Telegram');
  }
}

function activatePremiumShieldReward(untilMs) {
  // Абсолютную метку присылает сервер; локальный fallback — только для дев-режима.
  const until = Number(untilMs) || (Date.now() + 24 * 3600 * 1000);
  if (!S.shieldUntil || S.shieldUntil < until) S.shieldUntil = until;
  if (!S.activeTrophyEffects) S.activeTrophyEffects = [];
  S.activeTrophyEffects.push({ type: 'shield', value: 24, expiresAt: until });
  
  saveGame(); 
  updateUI(); 
  document.getElementById('modal').classList.remove('show');
}

function startChestRoulette(forcedKey, onDone) {
  // 1. Определяем победителя
  const loot = CHEST_CFG.lootTable;
  let selectedKey = null;

  // ★ Ключ от сервера (оплата подтверждена, лут выбран им) — приоритет.
  // Клиент принимает только ключи из легальной таблицы лута.
  if (typeof forcedKey === 'string' && loot.some(function(item) { return item.key === forcedKey; })) {
    selectedKey = forcedKey;
  }

  if (!selectedKey) {
    // Только дев-режим (__DEV_SHOP) или кривой forcedKey — обычная покупка сюда не доходит
    const totalWeight = loot.reduce((sum, item) => sum + item.weight, 0);
    let roll = Math.random() * totalWeight;
    selectedKey = loot[0].key;

    for (let i = 0; i < loot.length; i++) {
      roll -= loot[i].weight;
      if (roll <= 0) { selectedKey = loot[i].key; break; }
    }
  }

  const winningPrime = createPrimeSystem(selectedKey);

  // 2. Создаем HTML рулетки
  const overlay = document.createElement('div');
  overlay.className = 'chest-roulette-overlay';
  overlay.innerHTML = `
    <div class="roulette-window">
      <div class="roulette-pointer"></div>
      <div class="roulette-strip" id="rouletteStrip"></div>
    </div>
  `;
  document.body.appendChild(overlay);

  const strip = document.getElementById('rouletteStrip');
  
  // 3. Заполняем ленту (используем canvas для анимации)
  const allPrimes = Object.keys(PRIME_OBJECTS);
  const itemsPerLoop = allPrimes.length;
  const loops = 3; // Количество полных кругов
  const totalItems = itemsPerLoop * loops + 3; // +3 для плавного выезда
  
  let html = '';
  const canvasKeys = [];
  for (let i = 0; i < totalItems; i++) {
    let itemKey = (i === totalItems - 3) ? selectedKey : allPrimes[i % itemsPerLoop];
    const obj = PRIME_OBJECTS[itemKey];
    
    html += `
      <div class="roulette-item">
        <canvas class="roulette-canvas" data-key="${itemKey}" width="50" height="50"></canvas>
        <div class="roulette-item-name">${obj.name}</div>
      </div>
    `;
    canvasKeys.push(itemKey);
  }
  strip.innerHTML = html;

  // Запускаем анимацию отрисовки иконок внутри рулетки
  let rouletteActive = true;
  function animateRoulette(time) {
    if (!rouletteActive) return;
    const cxs = overlay.querySelectorAll('.roulette-canvas');
    const t = time / 1000;
    for (let c of cxs) {
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      drawPrimeIcon(ctx, c.width/2, c.height/2, c.dataset.key, t, 10);
    }
    requestAnimationFrame(animateRoulette);
  }
  requestAnimationFrame(animateRoulette);

  // 4. Анимация прокрутки
  const itemWidth = 80; // px (из CSS)
  const targetIndex = totalItems - 3;
  const windowCenter = 200; // Примерная половина ширины окна (max-width 400)
  const translateX = -(targetIndex * itemWidth) + windowCenter - (itemWidth / 2);
  
  setTimeout(() => {
    strip.style.transform = `translateX(${translateX}px)`;
  }, 100);

  // 5. Завершение
  setTimeout(() => {
    rouletteActive = false;
    overlay.remove();
    showChestResult(winningPrime);
    // ★ Колбэк для инвентаря: награда уже применена showChestResult,
    //   можно гасить запись сундука. Без колбэка обычная покупка.
    if (typeof onDone === 'function') {
      try { onDone(selectedKey); } catch (e) { console.warn('[chest] onDone:', e && e.message); }
    }
  }, 4200);
}

function showChestResult(prime, opts) {
  const free = !!(opts && opts.free);
  let isUpgrade = false;
  let upgradeText = '';
  let oldPrimeKey = prime.objectKey;
  let newPrimeKey = null;
  let targetSysIdx = -1;

  // Ищем дубль ТОЛЬКО среди уже существующих Прайм-объектов
  if (S.primeSystem && S.primeSystem.objectKey === prime.objectKey) {
    targetSysIdx = S.activeSystemIdx;
  } else {
    for (let i = 1; i < S.otherSystems.length; i++) {
      const sys = S.otherSystems[i];
      if (sys && sys.primeData && sys.primeData.objectKey === prime.objectKey) {
        targetSysIdx = i;
        break;
      }
    }
  }

  if (targetSysIdx !== -1) {
    // ★ Единая цепочка улучшений (js/prime.js): сундук с дублем повышает
    //   объект так же, как слияние дублей при вспышке сверхновой.
    newPrimeKey = (typeof primeMergeUpgrade === 'function')
      ? primeMergeUpgrade(prime.objectKey)
      : null;
    
    if (newPrimeKey) {
      const nextObj = PRIME_OBJECTS[newPrimeKey];
      const updatedData = { 
        ...prime, 
        objectKey: newPrimeKey, 
        objectName: nextObj.name, 
        objectIcon: nextObj.icon, 
        bonus: nextObj.bonus, 
        absorbRadius: nextObj.absorbRadius 
      };
      // ★ Оплаченный сундук: объект помечается премиальным и после Вспышки
      //   становится родной системой (js/prestige.js).
      if (!free) updatedData.premium = true;
      
      // Обновляем в зависимости от того, где нашли
      if (targetSysIdx === S.activeSystemIdx) {
        S.primeSystem = updatedData;
      } else {
        S.otherSystems[targetSysIdx].primeData = updatedData;
      }
      
      isUpgrade = true;
      upgradeText = 'Слияние: ' + PRIME_OBJECTS[oldPrimeKey].name + ' → ' + nextObj.name;
    }
  }

  if (!isUpgrade) {
    // ★ Скидка вместо бесплатной системы: игрок платит 50% стоимости системы
    // пылью. Сервер субсидирует вторую половину (chestCapabilityValue).
    const sysCost = (typeof systemCost === 'function') ? systemCost(S.systems || 1) : 0;
    const pay = Math.floor(sysCost * 0.5);
    if (pay > 0 && !free) S.dust = Math.max(0, (S.dust || 0) - pay);
    const newSys = generatePerfectPrimeSystem(prime);
    if (!free && newSys) {
      newSys.premium = true;
      newSys.primeData = Object.assign({}, newSys.primeData, { premium: true });
    }
    if (S.otherSystems.length === 0 || S.otherSystems[0] === undefined) S.otherSystems[0] = null;
    S.otherSystems.push(newSys);
    S.systems++;
    const prevTotalSystems = (S.totalSystemsCreated || 1);
    S.totalSystemsCreated = prevTotalSystems + 1;
    if (typeof checkGalaxyMergeThresholds === 'function') {
      checkGalaxyMergeThresholds(prevTotalSystems, S.totalSystemsCreated);
    }
    if (typeof bumpSystemCostFloor === 'function') bumpSystemCostFloor();
  }

  // ★ Сразу схлопываем дубли Прайм-объектов: раньше это делалось только
  //   при загрузке или Вспышке, и одинаковые "Пульсары"/"Линзы" копились
  //   в сейве и в админке (сундук с дублем создавал ещё одну систему).
  if (typeof mergeDuplicatePrimesInSave === 'function') {
    try {
      const collapsed = mergeDuplicatePrimesInSave(S);
      if (collapsed > 0) console.log('[prime] схлопнуто дублей Прайма:', collapsed);
    } catch (e) { console.warn('[prime] merge failed:', e && e.message); }
  }

  saveGame();

  // ★ Подтверждение выдачи: явно говорим, ЧТО получено и ЧТО оно даёт.
  //   Текст эффекта строится из bonus (js/prime.js) — врать не может.
  const resultKey = (isUpgrade && newPrimeKey) ? newPrimeKey : prime.objectKey;
  const resultObj = PRIME_OBJECTS[resultKey] || {};
  const effectLines = (typeof primeEffectLines === 'function') ? primeEffectLines(resultKey) : [];
  const effectHtml = effectLines.length
    ? '<div class="modal-sub" style="margin-top:10px; color:#b9a8ff; line-height:1.55; text-align:left;">' +
        effectLines.map(function (l) { return '• ' + l; }).join('<br>') + '</div>'
    : '';
  const mergeNote = isUpgrade
    ? '<div class="modal-sub" style="margin-top:6px; color:#8b7fd4;">Два одинаковых объекта слились в один — ранг выше.</div>'
    : '<div class="modal-sub" style="margin-top:6px; color:#7ee0a8;">Объект уже в вашей коллекции Прайма.</div>';
  const stackNote = '<div class="modal-sub" style="margin-top:6px; color:#8b7fd4;">Бонусы всех Прайм-объектов складываются с затуханием — в сумме не больше +150% к доходу.</div>';

  const card = document.getElementById('modalCard');
  card.innerHTML = `
    <div class="modal-title">🎁 ${isUpgrade ? 'Слияние Прайм-объектов' : 'Получен Прайм-объект'}</div>
    <div class="info-box" style="text-align:center; padding:20px; position:relative;">
      <canvas id="chestCanvas" style="width:200px; height:200px; margin:0 auto;"></canvas>
      <div class="choice-name" style="color:#ffcc55; font-size:22px; margin-top:10px;" id="chestTitle">${resultObj.name || prime.objectName}</div>
      <div class="choice-desc" style="margin-top:4px;" id="chestDesc">${isUpgrade ? upgradeText : (prime.name || '')}</div>
      ${effectHtml}
      ${mergeNote}
      ${stackNote}
      ${(!free && !isUpgrade) ? '<div class="modal-sub" style="margin-top:6px; color:#7ee0a8;">После Вспышки эта система станет родной</div>' : ''}
    </div>
    <button class="stars-btn" onclick="document.getElementById('modal').classList.remove('show'); updateUI();">✅ Принять</button>
  `;
  document.getElementById('modal').classList.add('show');

  const canvas = document.getElementById('chestCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  
  const startTime = performance.now();
  let animActive = true;

  function drawAnim(time) {
    if (!animActive) return;
    const t = (time - startTime) / 1000;
    const w = 200, h = 200;
    
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== w * dpr) {
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.scale(dpr, dpr);
    }

    ctx.clearRect(0, 0, w, h);
    
    if (!isUpgrade) {
      ctx.save(); ctx.translate(w/2, h/2); ctx.scale(1.2, 1.2);
      drawPrimeMain(ctx, 0, 0, 1, t, prime.objectKey);
      ctx.restore();
    } else {
      if (t < 2.0) {
        const progress = Math.min(1, t / 2.0);
        const ease = 1 - Math.pow(1 - progress, 3);
        const offset = 60 * (1 - ease);
        
        ctx.save(); ctx.translate(w/2 - offset, h/2); ctx.scale(0.8, 0.8);
        drawPrimeMain(ctx, 0, 0, 1, t, oldPrimeKey);
        ctx.restore();
        
        ctx.save(); ctx.translate(w/2 + offset, h/2); ctx.scale(0.8, 0.8);
        drawPrimeMain(ctx, 0, 0, 1, t, oldPrimeKey);
        ctx.restore();
        
        if (progress === 1) {
           ctx.fillStyle = `rgba(255,255,255,${Math.sin(t*10)*0.5+0.5})`;
           ctx.fillRect(0, 0, w, h);
        }
            } else {
        const scale = 1 + Math.sin((t-2) * 2) * 0.1;
        ctx.save(); ctx.translate(w/2, h/2); ctx.scale(1.2 * scale, 1.2 * scale);
        drawPrimeMain(ctx, 0, 0, 1, t, newPrimeKey);
        ctx.restore();
      }
    }
    requestAnimationFrame(drawAnim);
  }
  requestAnimationFrame(drawAnim);
  if (typeof playSFX === 'function') playSFX('ui_levelup');
}

// ─── ИНВЕНТАРЬ СУНДУКОВ ──────────────────────────────────────
// ★ Сундуки за донат и выданные через админку/поддержку теперь НЕ
//   открываются мгновенно: администратор кладёт запись в
//   S.chestInventory, а игрок открывает её сам. Награда (rewardKey)
//   фиксируется при выдаче, чтобы админ/сервер решал лут, а не клиент.
//   Открытые записи НЕ удаляем, а помечаем opened:true — облачная
//   сверка видит «этот уже открыт» и не воскрешает его.
const _chestOpening = Object.create(null);

function chestInventoryList() {
  if (!Array.isArray(S.chestInventory)) S.chestInventory = [];
  return S.chestInventory;
}

function unopenedChests() {
  return chestInventoryList().filter(function (c) { return c && !c.opened; });
}

function chestInventoryCount() {
  return unopenedChests().length;
}

function _chestEsc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
  });
}

function _chestSourceLabel(src) {
  if (src === 'purchase') return 'покупка';
  if (src === 'support') return 'поддержка';
  return 'админка';
}

function _chestDate(ts) {
  const n = Number(ts);
  if (!isFinite(n) || n <= 0) return '';
  try { return new Date(n).toLocaleDateString('ru-RU'); } catch (e) { return ''; }
}

function openInventoryChest(id) {
  const entry = chestInventoryList().filter(function (c) {
    return c && c.id === id && !c.opened;
  })[0];
  if (!entry || _chestOpening[id]) return;
  if (typeof PRIME_OBJECTS !== 'undefined' && !PRIME_OBJECTS[entry.rewardKey]) {
    if (typeof toast === 'function') toast('Сундук повреждён', 'Награда не найдена — напиши в поддержку');
    return;
  }
  _chestOpening[id] = true;
  const modal = document.getElementById('modal');
  if (modal) modal.classList.remove('show');
  startChestRoulette(entry.rewardKey, function () {
    entry.opened = true;
    entry.openedAt = Date.now();
    delete _chestOpening[id];
    if (typeof saveGame === 'function') saveGame();
    if (typeof updateUI === 'function') updateUI();
    // ★ Не открываем инвентарь поверх экрана награды: сначала игрок
    //   смотрит, что выпало, и уже потом возвращается за остальными.
  });
}

function openChestInventory() {
  const card = document.getElementById('modalCard');
  const modal = document.getElementById('modal');
  if (!card || !modal) return;
  const items = unopenedChests();
  let rows = '';
  if (!items.length) {
    rows = '<div class="info-box" style="text-align:center;padding:18px 10px;">'
      + '<div class="modal-sub">Пока пусто. Сундуки появятся здесь, когда их выдадут через поддержку или админку.</div>'
      + '</div>';
  } else {
    rows = items.map(function (c) {
      return '<div class="info-box">'
        + '<div class="row-stat">'
        + '<span>🎁 Космический сундук</span>'
        + '<span>' + _chestEsc(_chestSourceLabel(c.source)) + ' · ' + _chestEsc(_chestDate(c.grantedAt)) + '</span>'
        + '</div>'
        + '<div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">Гарантированный Прайм-объект. Награда откроется после прокрутки.</div>'
        + '<button class="stars-btn" style="margin-top:8px;background:linear-gradient(135deg,#ffcc00,#ff9900);color:#000;" data-chest-open="' + _chestEsc(c.id) + '">Открыть</button>'
        + '</div>';
    }).join('');
  }
  card.innerHTML = '<div class="modal-title">🎒 Инвентарь сундуков</div>'
    + '<div class="modal-sub">Неоткрытых: ' + items.length + '</div>'
    + rows
    + '<button class="pour-btn" style="width:100%;margin-top:10px;" data-chest-back="1">← В магазин</button>';
  modal.classList.add('show');
  const openBtns = card.querySelectorAll('[data-chest-open]');
  for (let i = 0; i < openBtns.length; i++) {
    (function (btn) {
      btn.addEventListener('click', function () { openInventoryChest(btn.getAttribute('data-chest-open')); });
    })(openBtns[i]);
  }
  const back = card.querySelector('[data-chest-back]');
  if (back) back.addEventListener('click', function () { openPremiumShop(); });
}

let _chestNotifyShown = false;

// ★ Чип в HUD: выданный через поддержку/админку сундук не должен теряться
//   в глубине магазина. Показываем только когда есть неоткрытые, чтобы не
//   засорять док. Сравниваем с прошлым значением: updateUI зовётся часто.
let _chestChipSig = null;
function syncChestChip() {
  const el = document.getElementById('chestChip');
  if (!el) return;
  const n = chestInventoryCount();
  const sig = n > 0 ? String(n) : '';
  if (sig === _chestChipSig) return;
  _chestChipSig = sig;
  if (!n) {
    el.style.display = 'none';
    return;
  }
  el.textContent = '🎒 ' + n;
  el.title = n === 1 ? 'Сундук в инвентаре — открыть' : 'Неоткрытых сундуков: ' + n;
  el.style.display = '';
}

function maybeNotifyChestInventory() {
  syncChestChip();
  if (_chestNotifyShown) return;
  const n = chestInventoryCount();
  if (!n) return;
  _chestNotifyShown = true;
  if (typeof toast === 'function') {
    toast('🎁 Сундук в инвентаре', n === 1
      ? 'Открой его: 🎒 в доке или ⚙ → «Сундуки»'
      : 'Неоткрытых сундуков: ' + n + '. 🎒 в доке или ⚙ → «Сундуки»');
  }
}

window.chestInventoryCount = chestInventoryCount;
window.unopenedChests = unopenedChests;
window.openChestInventory = openChestInventory;
window.openInventoryChest = openInventoryChest;
window.maybeNotifyChestInventory = maybeNotifyChestInventory;
window.syncChestChip = syncChestChip;

// ★ Цена бустера — полчаса текущей металлодобычи (не константа).
// priceHours из конфига, чтобы баланс правился в одном месте.
function boosterPriceMetals() {
  const base = Number(PREMIUM_CFG.booster.costMetals) || 600;
  const priceHours = Number(PREMIUM_CFG.booster.priceHours) || 0.5;
  const dynamic = Math.floor((typeof metalsPerSec === 'function' ? metalsPerSec() : 0) * priceHours * 3600);
  return Math.max(base, dynamic);
}
window.boosterPriceMetals = boosterPriceMetals;

async function buyIncomeBooster(ev) {
  const cost = boosterPriceMetals();
  const todayIdx = (typeof serverDayIndex === 'function') ? serverDayIndex() : Math.floor(Date.now() / 86400000);
  if (Number(S.boosterDay) === todayIdx) {
    if (typeof toast === 'function') toast('Бустер уже куплен сегодня', 'Завтра будет доступен снова или купите за Stars');
    return;
  }
  if ((S.metalAmount || 0) < cost) {
    // ★ Раньше здесь был тихий return — кнопка казалась «мёртвой».
    if (typeof toast === 'function') {
      toast('Не хватает металлов', 'Нужно ' + fmt(cost) + ' ⚙, есть ' + fmt(S.metalAmount || 0) + ' ⚙');
    }
    return;
  }
  const btn = beginPurchase(ev, '⏳ Покупаю…');

  // ★ В режиме серверного кошелька покупку оформляет сервер:
  // металлы списываются из облачного сейва, метку бустера ставит он же.
  if (window.__serverWallet) {
    const initData = (typeof getPremiumInitData === 'function') ? getPremiumInitData() : null;
    if (!initData) {
      endPurchase(btn);
      if (typeof toast === 'function') toast('Нет связи', 'Покупка доступна только из Telegram');
      return;
    }
    try {
      if (typeof cloudSaveGame === 'function') await cloudSaveGame();
      const r = await premiumApiPost('/api/buy-booster', { initData: initData, cost: cost });
      // ★ Сервер поднял version при покупке: без обновления локальной версии
      //   следующий /api/save получил бы 409 и облако откатило бы прогресс.
      if (r && typeof r.version === 'number' && typeof setCloudVersion === 'function') {
        setCloudVersion(r.version);
      }
      if (r && r.authoritative && r.data) {
        S.metalAmount = Number(r.data.metalAmount) || 0;
        S.boosters = Object.assign({}, S.boosters || {}, { incomeUntil: Number(r.incomeUntil) || 0 });
        if (typeof noteBoosterGrant === 'function') noteBoosterGrant('purchase', PREMIUM_CFG.booster.hours);
        S.boosterDay = todayIdx;
        if (typeof saveGame === 'function') saveGame();
        if (typeof updateUI === 'function') updateUI();
        if (typeof toast === 'function') {
          toast('🚀 Бустер активирован', 'Доход ×' + PREMIUM_CFG.booster.incomeMult + ' на ' + PREMIUM_CFG.booster.hours + ' ч');
        }
        endPurchase(btn);
        openPremiumShop();
        return;
      }
      if (r && r.error === 'Not enough metals') {
        endPurchase(btn);
        if (typeof toast === 'function') toast('Недостаточно металлов', '');
        return;
      }
      if (!r || r.authoritative !== false) {
        endPurchase(btn);
        if (typeof toast === 'function') toast('Ошибка покупки', (r && r.error) || 'Попробуйте позже');
        return;
      }
      // authoritative === false — сервер не в режиме кошелька, ниже локальная покупка
    } catch (e) {
      console.warn('[premium] buy-booster failed:', e.message);
      endPurchase(btn);
      if (typeof toast === 'function') toast('Нет связи', 'Покупка недоступна офлайн');
      return;
    }
  }

  // Локальная покупка (флаг выключен)
  if ((S.metalAmount || 0) < cost) {
    endPurchase(btn);
    if (typeof toast === 'function') toast('Не хватает металлов', 'Нужно ' + fmt(cost) + ' ⚙');
    return;
  }
  S.metalAmount -= cost;
  if (!S.boosters) S.boosters = {};
  S.boosters.incomeUntil = Math.max(S.boosters.incomeUntil || 0, Date.now()) + PREMIUM_CFG.booster.hours * 3600 * 1000;
  if (typeof noteBoosterGrant === 'function') noteBoosterGrant('purchase_local', PREMIUM_CFG.booster.hours);
  S.boosterDay = todayIdx;
  toast('🚀 Бустер активирован', 'Доход ×' + PREMIUM_CFG.booster.incomeMult + ' на ' + PREMIUM_CFG.booster.hours + ' ч');
  endPurchase(btn);
  saveGame(); updateUI(); openPremiumShop();
}
window.openPremiumShop = openPremiumShop;
window.buyPrimeChest = buyPrimeChest;
window.buyPremiumShield = buyPremiumShield;
window.buyIncomeBooster = buyIncomeBooster;

// ★ Дополнительный бустер за Stars (сверх дневного лимита).
async function buyBoosterWithStars(ev) {
  const tg = window.Telegram && window.Telegram.WebApp;
  if (!tg || typeof tg.openInvoice !== 'function') {
    if (typeof toast === 'function') toast('Покупки только в Telegram', 'Открой игру через Telegram');
    return;
  }
  const btn = beginPurchase(ev, '⏳ Создаю счёт…');
  const invoiceLink = await getInvoiceLink('booster');
  if (!invoiceLink) {
    endPurchase(btn);
    if (typeof toast === 'function') toast('Магазин недоступен', 'Сервер оплаты не отвечает. Попробуйте позже');
    return;
  }
  tg.openInvoice(invoiceLink, function(status) {
    endPurchase(btn);
    if (status !== 'paid') {
      if (status === 'cancelled' && typeof toast === 'function') toast('Оплата отменена', '');
      return;
    }
    claimPurchase('booster').then(function(r) {
      const until = r && r.entitlement && Number(r.entitlement.boosterUntil);
      if (!until) {
        if (typeof toast === 'function') toast('Награда не подтверждена', 'Напиши в поддержку — покупка не потеряется.');
        return;
      }
      if (!S.boosters) S.boosters = {};
      S.boosters.incomeUntil = Math.max(Number(S.boosters.incomeUntil) || 0, until);
      if (typeof saveGame === 'function') saveGame();
      if (typeof updateUI === 'function') updateUI();
      if (typeof toast === 'function') toast('🚀 Бустер активирован', 'Оплачено Stars');
      openPremiumShop();
    }).catch(function() {
      if (typeof toast === 'function') toast('Оплата не подтверждена', 'Нет связи с сервером. Попробуй позже.');
    });
  });
}
window.buyBoosterWithStars = buyBoosterWithStars;

// ═══════════════════════════════════════════════════════════════
//  ХРАНИЛИЩЕ МЕТАЛЛА (магазин за металлы + витрина трофеев)
// ═══════════════════════════════════════════════════════════════
// ★ Экран открывается тапом по ячейке «МЕТАЛЛЫ» в нижнем доке
// (делегирование клика — js/ui.js, initUI). Здесь только сборка HTML:
// покупки идут через существующие функции флота/бустера/обороны.
function openMetalVault() {
  const card = document.getElementById('modalCard');
  const modal = document.getElementById('modal');
  if (!card || !modal) return;
  if (typeof playSFX === 'function') playSFX('ui_click');

  const f = (typeof fmt === 'function') ? fmt : function(n) { return String(Math.floor(Number(n) || 0)); };
  const now = Date.now();

  // Остаток срока в человеческом виде (бустер, оборона, трофеи).
  function left(expiresAt) {
    const ms = Number(expiresAt) - now;
    if (!(ms > 0)) return 'истёк';
    const totalMin = Math.ceil(ms / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h > 0) return h + ' ч' + (m > 0 ? ' ' + m + ' мин' : '');
    return m + ' мин';
  }

  const metals = Number(S.metalAmount) || 0;
  const cap = (typeof getResourceCap === 'function') ? (Number(getResourceCap('metals')) || 0) : 0;
  const ev = (typeof eventMult === 'function') ? eventMult('metals') : 1;
  const gross = (typeof metalsPerSec === 'function') ? metalsPerSec() * ev * 3600 : 0;
  const upkeep = (typeof fleetUpkeepPerSec === 'function') ? fleetUpkeepPerSec() * ev * 3600 : 0;
  const net = Math.max(0, gross - upkeep);
  const capText = cap > 0 ? f(cap) + ' ⚙' : 'без лимита';

  let html = `<div class="modal-title">⚙ Хранилище металла</div>
    <div class="modal-sub">Металлы: ${f(metals)} ⚙ · Доход: +${f(net)} ⚙/ч · Лимит: ${capText}</div>`;

  // ─── Верфь: быстрый список кораблей (покупка — существующий buyShip) ───
  const totalShips = (typeof fleetShipTotal === 'function') ? fleetShipTotal() : 0;
  const dps = (typeof fleetDps === 'function') ? fleetDps() : 0;
  html += `<div class="info-box">
    <div class="row-stat"><span>🚀 Верфь</span><span>Кораблей: ${totalShips} · ${dps.toFixed(1)} урона/с</span></div>
    <div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">Корабли тратят ⚙ металлы, ⚡ энергию и 🧬 цивилизацию, флот сразу встаёт на службу.</div>`;

  for (const key in FLEET_CFG.ships) {
    const ship = FLEET_CFG.ships[key];
    const count = shipCount(key);
    const shipPrice = (typeof fleetShipPrice === 'function') ? fleetShipPrice(key) : ship.costMetals;
    const canAfford = metals >= shipPrice && (S.energy || 0) >= ship.costEnergy && (S.civLevel || 0) >= ship.costCiv;
    html += `<div class="row-stat" style="margin-top:8px;font-size:11px;">
        <span>${ship.name} <span style="opacity:0.7;">(есть: ${count})</span></span>
        <span>${f(shipPrice)} ⚙ · ${f(ship.costEnergy)} ⚡ · ${ship.costCiv} 🧬</span>
      </div>
      <button class="pour-btn" style="width:100%;margin-top:4px;" onclick="buyShip('${key}', 1)" ${canAfford ? '' : 'disabled'}>Купить 1</button>`;
  }

  html += `<button class="pour-btn" style="width:100%;margin-top:8px;" onclick="openShipyard()">🚀 Открыть Верфь</button></div>`;

  // ─── Бустер дохода ───
  const boostUntil = Number(S.boosters && S.boosters.incomeUntil) || 0;
  const boostActive = boostUntil > now;
  const boostCost = (typeof boosterPriceMetals === 'function') ? boosterPriceMetals() : (Number(PREMIUM_CFG.booster.costMetals) || 600);
  const todayIdx = (typeof serverDayIndex === 'function') ? serverDayIndex() : Math.floor(now / 86400000);
  const boughtToday = Number(S.boosterDay) === todayIdx;
  const canBuyBoost = !boughtToday && metals >= boostCost;
  let boostLabel = 'Купить за ' + f(boostCost) + ' ⚙';
  if (boughtToday) boostLabel = 'Куплено сегодня';
  else if (metals < boostCost) boostLabel = 'Нужно ' + f(boostCost) + ' ⚙';
  const priceHours = Number(PREMIUM_CFG.booster.priceHours) || 0.5;
  html += `<div class="info-box">
    <div class="row-stat"><span>🚀 Бустер дохода (×${PREMIUM_CFG.booster.incomeMult})</span><span>${boostActive ? 'Активен ' + left(boostUntil) : (boughtToday ? 'куплен сегодня' : 'не активен')}</span></div>
    <div class="row-stat" style="font-size:11px;opacity:0.85;"><span>Цена: ${f(boostCost)} ⚙</span><span>≈ ${priceHours} ч добычи</span></div>
    <div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">Ускоряет все доходы на ${PREMIUM_CFG.booster.hours} ч. Одна покупка за металлы в день.</div>
    <button class="pour-btn" style="width:100%;margin-top:8px;" onclick="buyIncomeBooster(event)" ${canBuyBoost ? '' : 'disabled'}>${boostLabel}</button>
  </div>`;

  // ─── Активная оборона ───
  const defPaidActive = (Number(S.nightDefenseExpiresAt) || 0) > now;
  const defLvl = (typeof activeDefenseLevel === 'function') ? activeDefenseLevel(now) : (defPaidActive ? (S.nightDefenseLevel || 0) : 0);
  const defHoursFor = function(lvl) {
    return (typeof defenseActivationHours === 'function')
      ? defenseActivationHours(lvl)
      : ((typeof INVASION_CFG !== 'undefined' && Number(INVASION_CFG.defenseHours)) || 10);
  };
  // ★ Часы обороны пер-уровневые (economy.js): ур.1–3 держатся дольше, ур.4 — 8 ч, ур.5 — 6 ч.
  const defHoursLow = defHoursFor(1);
  const defHours4 = defHoursFor(4);
  const defHours5 = defHoursFor(5);
  const defCost5 = (typeof defenseActivationCost === 'function') ? defenseActivationCost(5) : 0;
  const renewMult = (typeof defenseRenewalMult === 'function') ? defenseRenewalMult() : 1;
  const renewCap = ((typeof INVASION_CFG !== 'undefined' && Number(INVASION_CFG.defenseRenewalCapMult)) || 3);
  const repelPct = (typeof INVASION_CFG !== 'undefined' && Number(INVASION_CFG.repelDefensePerLevel))
    ? Math.round(Number(INVASION_CFG.repelDefensePerLevel) * 100) : 10;
  html += `<div class="info-box">
    <div class="row-stat"><span>🛡 Активная оборона</span><span>${defLvl > 0 ? 'Ур. ' + defLvl + (defPaidActive ? ' · ' + left(S.nightDefenseExpiresAt) : ' · трофей') : 'выключена'}</span></div>
    <div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">Часы по уровню: ур.1–3 — ${defHoursLow} ч, ур.4 — ${defHours4} ч, ур.5 — ${defHours5} ч. +${repelPct}% к отбитию за уровень (макс +50%).</div>
    <div class="row-stat" style="font-size:11px;opacity:0.85;"><span>Цена ур.5 сейчас</span><span>${f(defCost5)} ⚙</span></div>
    <div class="row-stat" style="font-size:10px;color:${renewMult > 1.001 ? '#ffb347' : '#8b7fd4'};"><span>Повторная активация</span><span>×${renewMult.toFixed(2)} к цене · дорожает с каждой покупкой за сутки, потолок ×${renewCap}</span></div>
    <button class="pour-btn" style="width:100%;margin-top:8px;" onclick="openNightMode()">🛡 Настроить оборону</button>
  </div>`;

  // ─── Витрина: куски Прайма + трофеи ───
  const parts = Number(S.primeParts) || 0;
  const partTotal = (typeof PRIME_PART_TOTAL !== 'undefined') ? PRIME_PART_TOTAL : 10;
  const perSystem = (typeof PRIME_PART_PER_SYSTEM !== 'undefined') ? PRIME_PART_PER_SYSTEM : 5;
  const crafts = Number(S.primeCrafts) || 0;
  const maxCrafts = (typeof PRIME_MAX_CRAFTS !== 'undefined') ? PRIME_MAX_CRAFTS : 2;
  const canCraft = parts >= perSystem && crafts < maxCrafts;

  html += `<div class="info-box">
    <div class="row-stat"><span>🏆 Витрина</span><span>Прайм и трофеи</span></div>
    <div class="row-stat" style="font-size:11px;opacity:0.85;"><span>🧩 Куски Прайма</span><span>${parts} / ${partTotal}</span></div>
    <div class="row-stat" style="font-size:11px;opacity:0.85;"><span>Собрано систем</span><span>${crafts} / ${maxCrafts}</span></div>
    <div class="modal-sub" style="margin-top:4px;color:#8b7fd4;">Каждые ${perSystem} кусков — Прайм-система из того же пула, что и сундук.</div>
    <button class="ach-btn ${canCraft ? 'ready' : ''}" style="width:100%;margin-top:8px;" onclick="craftPrimeFromParts()" ${canCraft ? '' : 'disabled'}>${crafts >= maxCrafts ? 'Прайм собран' : 'Собрать за 🧩' + perSystem + ' (есть ' + parts + ')'}</button>
  </div>`;

  const contracts = Array.isArray(S.trophyContracts) ? S.trophyContracts : [];
  const effects = (Array.isArray(S.activeTrophyEffects) ? S.activeTrophyEffects : [])
    .filter(function(e) { return e && (!e.expiresAt || Number(e.expiresAt) > now); });
  const trophyNames = {
    system_discount: '🎫 Скидка на систему',
    system_free: '🎫 Бесплатная система',
    shield: '🎫 Щит',
    defense_discount: '🎫 Скидка на оборону',
    defense_level: '🎫 Автооборона'
  };
  html += `<div class="info-box">
    <div class="row-stat"><span>🎫 Трофеи</span><span>${contracts.length + effects.length > 0 ? (contracts.length + effects.length) + ' шт.' : 'пусто'}</span></div>`;
  if (contracts.length + effects.length === 0) {
    html += `<div style="font-size:11px;color:#8b7fd4;margin-top:6px;">Пока нет трофеев — выпадают за активную оборону во вторжениях.</div>`;
  } else {
    for (let i = 0; i < effects.length; i++) {
      const eff = effects[i];
      const label = eff.type === 'shield'
        ? '🛡 Щит'
        : (eff.type === 'defense_level' ? '🛡 Автооборона Ур.' + eff.value : '🎫 ' + (trophyNames[eff.type] || eff.type));
      html += `<div class="ach-item" style="border-left:3px solid #7ee0a8;margin-top:6px;">
        <div class="ach-info">
          <div class="ach-name" style="color:#7ee0a8;">${label}</div>
          <div class="ach-desc">Активно ещё ${left(eff.expiresAt)}</div>
        </div>
      </div>`;
    }
    for (let i = 0; i < contracts.length; i++) {
      const t = contracts[i];
      let desc = '';
      if (t.type === 'system_discount') desc = Math.round(Number(t.value) * 100) + '% к цене системы';
      else if (t.type === 'system_free') desc = 'Основание системы бесплатно';
      else if (t.type === 'shield') desc = 'Щит на ' + t.value + ' ч';
      else if (t.type === 'defense_discount') desc = Math.round(Number(t.value) * 100) + '% на апгрейд обороны';
      else if (t.type === 'defense_level') desc = 'Автооборона Ур.' + t.value + ' на 12 ч';
      const color = t.rarity === 'epic' ? '#ffd700' : (t.rarity === 'rare' ? '#b9a8ff' : '#e8e2ff');
      html += `<div class="ach-item" style="border-left:3px solid ${color};margin-top:6px;">
        <div class="ach-info">
          <div class="ach-name" style="color:${color};">${trophyNames[t.type] || t.type}</div>
          <div class="ach-desc">${desc}</div>
        </div>
        <div style="font-size:9px;color:#8b7fd4;text-transform:uppercase;">${t.rarity || 'common'}</div>
      </div>`;
    }
    html += `<div style="font-size:10px;color:#8b7fd4;margin-top:6px;">Скидки-контракты копятся и тратятся в магазине.</div>`;
  }
  html += `</div>`;

  html += `<button class="pour-btn" style="width:100%;margin-top:10px;background:rgba(255,94,94,0.2);border-color:rgba(255,94,94,0.5);color:#ff8a8a;"
      onclick="document.getElementById('modal').classList.remove('show');">✕ Закрыть</button>`;

  card.innerHTML = html;
  modal.classList.add('show');
}
window.openMetalVault = openMetalVault;

// ═══════════════════════════════════════════════════════════════
//  ВЕРФЬ (ФЛОТ)
// ═══════════════════════════════════════════════════════════════
function shipCount(key) {
  return (S.fleet && Number(S.fleet[key])) || 0;
}

function openShipyard() {
  const card = document.getElementById('modalCard');
  const modal = document.getElementById('modal');
  if (!card || !modal) return;
  if (typeof playSFX === 'function') playSFX('ui_click');

  let html = `<div class="modal-title">🚀 Верфь</div>
    <div class="modal-sub">Металлы: ${fmt(S.metalAmount || 0)} ⚙</div>`;

  // ★ Статус флота: активировать его можно только при активной Автобороне ур.5.
  const totalShips = (typeof fleetShipTotal === 'function') ? fleetShipTotal() : 0;
  const dps = (typeof fleetDps === 'function') ? fleetDps() : 0;
  const fleetValue = (typeof fleetMetalValue === 'function') ? fleetMetalValue() : 0;
  const fleetBonusPct = (typeof fleetRepelChance === 'function') ? fleetRepelChance() * 100 : 0;
  const fleetPotentialPct = Math.min(30, Math.round(fleetValue / 500));
  const reqLvl = (typeof fleetDefenseLevelReq === 'function') ? fleetDefenseLevelReq() : 5;
  const fleetReady = (typeof fleetDefenseReady === 'function') ? fleetDefenseReady() : false;
  const fleetActive = (typeof isFleetActive === 'function') ? isFleetActive() : false;
  const paidActive = (S.nightDefenseExpiresAt || 0) > Date.now();
  const paidLvl = paidActive ? (S.nightDefenseLevel || 0) : 0;
  const defLvl = (typeof activeDefenseLevel === 'function') ? activeDefenseLevel() : (paidActive ? (S.nightDefenseLevel || 0) : 0);
  const defActive = defLvl > 0;
  const defLeftH = paidActive ? Math.max(0, Math.ceil((S.nightDefenseExpiresAt - Date.now()) / 3600000)) : 0;

  let fleetHint = '';
  if (totalShips <= 0) fleetHint = 'Купите хотя бы один корабль — флот начнёт службу сразу.';

  const fleetState = fleetActive
    ? '<span style="color:#7ee0a8">В БОЮ</span>'
    : '<span style="color:#7ee0a8">НА СЛУЖБЕ</span>';
  const canToggleFleet = fleetActive || (fleetReady && totalShips > 0);
  const upkeepSharePotential = (typeof fleetUpkeepShare === 'function') ? fleetUpkeepShare(true) : 0;
  const upkeepPerSecNow = (typeof fleetUpkeepPerSec === 'function') ? fleetUpkeepPerSec() : 0;

  html += `<div class="info-box" style="border-color:${fleetActive ? 'rgba(46,170,119,0.6)' : 'rgba(139,127,212,0.4)'};">
    <div class="row-stat"><span>🚀 Флот</span>${fleetState}</div>
    <div class="row-stat" style="font-size:11px;opacity:0.85;">
      <span>Кораблей: ${totalShips}</span>
      <span>Урон: ${dps.toFixed(1)}/с</span>
    </div>
    <div class="row-stat" style="font-size:10px;color:#8b7fd4;">
      <span>Сила флота: ${fmt(fleetValue)} ⚙</span>
      <span>${fleetActive ? '+' + Math.round(fleetBonusPct) : '+' + fleetPotentialPct}% к отбитию (макс +30%)</span>
    </div>
    <div class="row-stat" style="font-size:10px;color:${upkeepPerSecNow > 0 ? '#ffb347' : '#8b7fd4'};">
      <span>Содержание: ${upkeepPerSecNow > 0 ? fmt(upkeepPerSecNow * 3600) + ' ⚙/ч' : '—'}</span>
      <span>${upkeepSharePotential > 0 ? Math.round(upkeepSharePotential * 100) + '% металлодобычи' : 'бесплатно'}</span>
    </div>
    <div class="row-stat" style="font-size:10px;color:#8b7fd4;">
      <span>Автоборона: ${defActive ? (defLvl > paidLvl ? 'ур.' + defLvl + ' · трофей' : 'ур.' + defLvl + ' · ' + defLeftH + ' ч') : 'выключена'}</span>
      <span>флот работает всегда</span>
    </div>
    ${fleetHint ? `<div style="font-size:10px;color:#ffb347;margin-top:4px;">${fleetHint}</div>` : ''}
    <div style="font-size:10px;color:#7ee0a8;margin-top:6px;">✓ Флот на службе постоянно — активация не требуется</div>
  </div>`;

  for (const key in FLEET_CFG.ships) {
    const ship = FLEET_CFG.ships[key];
    const count = shipCount(key);
    const shipPrice = (typeof fleetShipPrice === 'function') ? fleetShipPrice(key) : ship.costMetals;
    const canAfford = (S.metalAmount || 0) >= shipPrice && (S.energy || 0) >= ship.costEnergy && (S.civLevel || 0) >= ship.costCiv;
    const canAffordFive = (S.metalAmount || 0) >= shipPrice * 5 && (S.energy || 0) >= ship.costEnergy * 5 && (S.civLevel || 0) >= ship.costCiv * 5;
    html += `<div class="info-box">
      <div class="row-stat"><span>${ship.name} (есть: ${count})</span><span>${fmt(shipPrice)} ⚙ · ${fmt(ship.costEnergy)} ⚡ · ${ship.costCiv} 🧬</span></div>
      <div class="row-stat" style="opacity:0.7;font-size:11px;">
        <span>Урон ${ship.damage} · HP ${ship.hp} · ${ship.fireRate} выстр./с</span>
      </div>
      <div class="pour-btn-group">
        <button class="pour-btn" onclick="buyShip('${key}', 1)" ${canAfford ? '' : 'disabled'}>Купить 1</button>
        <button class="pour-btn" onclick="buyShip('${key}', 5)" ${canAffordFive ? '' : 'disabled'}>Купить 5</button>
      </div>
    </div>`;
  }

  html += `<button class="pour-btn" style="width:100%;margin-top:10px;background:rgba(255,94,94,0.2);border-color:rgba(255,94,94,0.5);color:#ff8a8a;"
      onclick="document.getElementById('modal').classList.remove('show');">✕ Закрыть</button>`;

  card.innerHTML = html;
  modal.classList.add('show');
}

function buyShip(key, amount) {
  const ship = FLEET_CFG.ships[key];
  if (!ship) return;
  const count = Math.max(1, Math.floor(Number(amount) || 1));
  // ★ Динамическая цена: чем выше металлодобыча — тем дороже корабль.
  const unitMetal = (typeof fleetShipPrice === 'function') ? fleetShipPrice(key) : ship.costMetals;
  const costMetals = unitMetal * count;
  const costEnergy = ship.costEnergy * count;
  const costCiv = ship.costCiv * count;
  if ((S.metalAmount || 0) < costMetals || (S.energy || 0) < costEnergy || (S.civLevel || 0) < costCiv) {
    if (typeof toast === 'function') {
      toast('Не хватает ресурсов', `Нужно ${fmt(costMetals)} ⚙ · ${fmt(costEnergy)} ⚡ · ${costCiv} 🧬`);
    }
    return;
  }

  S.metalAmount -= costMetals;
  S.energy -= costEnergy;
  S.civLevel -= costCiv;
  if (!S.fleet) S.fleet = { dreadnought: 0 };
  S.fleet[key] = shipCount(key) + count;
  // ★ Купленный флот сразу на службе.
  S.fleetActive = true;

  if (typeof saveGame === 'function') saveGame();
  if (typeof updateUI === 'function') updateUI();
  if (typeof toast === 'function') toast('🚀 Верфь', `${ship.name} ×${count} в строю`);
  if (typeof notifyFleetEvent === 'function') {
    notifyFleetEvent('Куплены корабли', [
      '🛸 ' + ship.name + ' ×' + count,
      '🚀 Всего в строю: ' + fleetShipTotal(),
      '✓ Флот сразу на службе',
    ], 'fleet_buy:' + key + ':' + Date.now());
  }
  openShipyard();
}
window.openShipyard = openShipyard;
function toggleFleet(returnTo) {
  // ★ Флот больше не отключается: купленные корабли всегда на службе.
  S.fleetActive = fleetShipTotal() > 0;
  if (typeof saveGame === 'function') saveGame();
  if (typeof updateUI === 'function') updateUI();
  if (fleetShipTotal() <= 0) {
    if (typeof toast === 'function') toast('🚀 Флот пуст', 'Купите корабли на Верфи');
  } else if (typeof toast === 'function') {
    toast('🚀 Флот на службе', 'Корабли всегда отбивают вторжения');
  }
  if (returnTo === 'night' && typeof openNightMode === 'function') openNightMode();
  else openShipyard();
}
window.buyShip = buyShip;
window.toggleFleet = toggleFleet;
// ─── ПОДТВЕРЖДЕНИЕ ВЫДАЧИ ПРАЙМА ────────────────────────────────
// "Тихие" источники (админка, облако, перенос сейва) раньше давали объект
// без единого слова. Теперь показываем такое же честное подтверждение,
// как у сундука: что получено и что оно даёт.
let _primeAwardQueue = [];
let _primeAwardShowing = false;

function primeAwardQueueSize() {
  return _primeAwardQueue.length;
}

function queuePrimeAward(keys) {
  if (!Array.isArray(keys) || !keys.length) return 0;
  const valid = keys.filter(function (k) {
    return typeof k === 'string' && PRIME_OBJECTS && PRIME_OBJECTS[k];
  });
  if (!valid.length) return 0;
  _primeAwardQueue = _primeAwardQueue.concat(valid);
  flushPrimeAwardQueue();
  return valid.length;
}
window.queuePrimeAward = queuePrimeAward;

function flushPrimeAwardQueue() {
  if (_primeAwardShowing || !_primeAwardQueue.length) return false;
  const modal = document.getElementById('modal');
  const card = document.getElementById('modalCard');
  // Не перебиваем открытое окно: покажем, когда игрок закроет его.
  if (!modal || !card || modal.classList.contains('show')) return false;

  const key = _primeAwardQueue.shift();
  const obj = PRIME_OBJECTS[key];
  const lines = (typeof primeEffectLines === 'function') ? primeEffectLines(key) : [];
  const effectHtml = lines.length
    ? lines.map(function (l) { return '• ' + l; }).join('<br>')
    : '• Бонус к доходу';

  _primeAwardShowing = true;
  card.innerHTML = `
    <div class="modal-title">👑 Получен Прайм-объект</div>
    <div class="info-box" style="text-align:center; padding:18px;">
      <div class="choice-name" style="color:#ffcc55; font-size:22px;">${obj.name}</div>
      <div class="modal-sub" style="margin-top:4px; color:#8b7fd4;">Выдан поддержкой — уже в вашей коллекции</div>
      <div class="modal-sub" style="margin-top:10px; color:#b9a8ff; line-height:1.55; text-align:left;">${effectHtml}</div>
      <div class="modal-sub" style="margin-top:6px; color:#8b7fd4;">Бонусы всех Прайм-объектов складываются с затуханием — в сумме не больше +150% к доходу.</div>
    </div>
    <button class="stars-btn" id="primeAwardAccept">✅ Принять</button>
  `;
  modal.classList.add('show');

  const btn = document.getElementById('primeAwardAccept');
  function close() {
    modal.classList.remove('show');
    _primeAwardShowing = false;
    if (typeof updateUI === 'function') updateUI();
    // Следующая выдача, если была пачка.
    if (_primeAwardQueue.length) setTimeout(flushPrimeAwardQueue, 120);
  }
  if (btn) btn.addEventListener('click', close);
  return true;
}
window.flushPrimeAwardQueue = flushPrimeAwardQueue;

// Подсказка в списке систем: «Система · +50% энергии».
function primeSystemSubtitle(sys) {
  if (!sys) return '';
  const pd = (typeof primeDataOfSystem === 'function') ? primeDataOfSystem(sys) : (sys.primeData || null);
  const key = pd && pd.objectKey;
  if (!key) return '';
  const short = (typeof primeEffectShort === 'function') ? primeEffectShort(key) : '';
  const name = pd.objectName || (PRIME_OBJECTS[key] && PRIME_OBJECTS[key].name) || '';
  return short ? (name + ' · ' + short) : name;
}
window.primeSystemSubtitle = primeSystemSubtitle;