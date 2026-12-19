// ═══════════════════════════════════════════════════════════════
//  GAME-CORE.JS — headless-запуск игровых формул на сервере.
//
//  Серверу нужен доход в секунду и лимиты ресурсов, чтобы самому
//  считать офлайн-прогресс, а не верить клиенту. Тащить формулы
//  копипастой нельзя: при любом ребалансе сервер разойдётся с игрой.
//  Поэтому мы загружаем те же самые js/*.js в vm-контекст без DOM
//  (ровно как tests/smoke-test.js) и вызываем настоящие функции.
//
//  Модуль ничего не знает про Express и Redis. Если файлы игры
//  недоступны — createGameCore() бросает ошибку, сервер работает
//  без серверного начисления (деградация, а не падение).
// ═══════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '../js');

// Порядок важен: economy.js и invasions.js используют константы из config.js
const FILES = ['config.js', 'physics.js', 'state.js', 'economy.js', 'invasions.js', 'missions.js', 'random-events.js'];

function noop() {}

function makeElement() {
  const el = {
    style: {}, dataset: {}, innerHTML: '', textContent: '', value: '',
    children: [], width: 0, height: 0,
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    appendChild: noop, removeChild: noop, remove: noop,
    setAttribute: noop, getAttribute: () => null,
    addEventListener: noop, removeEventListener: noop,
    querySelector: () => makeElement(), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
    getContext: () => null,
  };
  return el;
}

function makeDomStub() {
  return {
    getElementById: () => makeElement(),
    querySelector: () => makeElement(),
    querySelectorAll: () => [],
    getElementsByClassName: () => [],
    createElement: () => makeElement(),
    addEventListener: noop,
    removeEventListener: noop,
    body: makeElement(),
    documentElement: makeElement(),
    visibilityState: 'visible',
    cookie: '',
  };
}

function makeStorageStub() {
  return {
    getItem: () => null,
    setItem: noop,
    removeItem: noop,
    clear: noop,
  };
}

/**
 * Загружает игровые скрипты в изолированный vm-контекст.
 * @returns {{
 *   setState: (save:object)=>void,
 *   rates: ()=>{dust:number,energy:number,civ:number},
 *   resourceCap: (res:string)=>number,
 *   accrueOffline: (save:object, elapsedSec:number)=>{data:object,earned:object},
 *   config: {offlineEfficiency:number}
 * }}
 */
export function createGameCore() {
  const sandbox = {
    console: { log: noop, warn: noop, error: noop, info: noop },
    document: makeDomStub(),
    localStorage: makeStorageStub(),
    sessionStorage: makeStorageStub(),
    performance: { now: () => Date.now() },
    navigator: { userAgent: 'node-game-core', language: 'ru-RU' },
    location: { href: 'http://localhost/', origin: 'http://localhost', reload: noop },
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    fetch: () => Promise.reject(new Error('no network in game-core')),
    alert: noop, confirm: () => false, prompt: () => '',
    addEventListener: noop, removeEventListener: noop, dispatchEvent: noop,
    Audio: function Audio() { return { play: noop, pause: noop, volume: 1, loop: false, currentTime: 0, src: '' }; },
    Image: function Image() { return makeElement(); },
    // ★ Headless-тик вторжений (js/invasions.js: tickInvasions) зовёт
    //   UI/уведомления/журнал без проверки typeof — в песочнице это noop,
    //   а addEvent складывает события в буфер, чтобы сервер записал их в сейв.
    toast: noop,
    playSFX: noop,
    trackDaily: noop,
    notifyInvasionStart: noop,
    notifyInvasionEnd: noop,
    notifyFleetEvent: noop,
    notifyEvent: noop,
    __gameEvents: [],
    addEvent: function(type, text, opts) {
      try {
        if (Array.isArray(sandbox.__gameEvents)) {
          sandbox.__gameEvents.push({ type: String(type || ''), text: String(text || ''), opts: opts || null });
        }
      } catch (e) { /* ignore */ }
    },
    __gameClockNow: null,
  };
  // window обязан быть тем же объектом, что и глобальный контекст:
  // игра вешает публичное API на window.
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;
  sandbox.parent = sandbox;

  vm.createContext(sandbox);
  // Виртуальные часы для серверного тика: код игры использует Date.now()
  // (спавн/окончание вторжений), а worldTick знает точное «сейчас».
  vm.runInContext(
    'var __realDateNow = Date.now; Date.now = function () { return (typeof __gameClockNow === "number" && isFinite(__gameClockNow)) ? __gameClockNow : __realDateNow(); };',
    sandbox,
    { filename: 'game-core-clock.js' }
  );

  for (const file of FILES) {
    const code = fs.readFileSync(path.join(GAME_DIR, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }

  // const-биндинги не попадают в глобальный объект, поэтому забираем
  // их отдельным скриптом в том же контексте (как в smoke-тесте).
  const api = vm.runInContext(
    `({
      STAGES: STAGES,
      CFG: CFG,
      STORAGE_CFG: STORAGE_CFG,
      getResourceCap: getResourceCap,
      dustPerSec: dustPerSec,
      energyPerSec: energyPerSec,
      civPerSec: civPerSec,
      metalsPerSec: metalsPerSec,
      planetRate: planetRate,
      CHEST_CFG: CHEST_CFG,
      PREMIUM_CFG: PREMIUM_CFG,
      clickGain: clickGain,
      planetCost: planetCost,
      systemCost: systemCost,
      INVASION_CFG: INVASION_CFG,
      // ★ Сервер сам разыгрывает офлайн-волны настоящими функциями игры:
      //   simulateOfflineInvasions() из economy.js и rollInvasionShips() из
      //   invasions.js. Так уведомление и реальные потери не расходятся.
      simulateOfflineInvasions: function(elapsedSec, out) {
        simulateOfflineInvasions(Number(elapsedSec) || 0, out);
      },
      rollInvasionShips: function(tierKey) { return rollInvasionShips(tierKey); },
      // ★ Живой мир: тот же сейв, но время идёт без клиента.
      applyOfflineProgress: function(fromTick, nowOverride, opts) {
        return applyOfflineProgress(
          (typeof fromTick === 'number' && isFinite(fromTick)) ? fromTick : undefined,
          (typeof nowOverride === 'number' && isFinite(nowOverride)) ? nowOverride : undefined,
          opts
        );
      },
      tickInvasions: function(dt) { tickInvasions(Number(dt) || 0); },
      reTickWorld: function(now) { return reTickWorld(Number(now) || Date.now()); },
      reEventById: function(id) { return reEventById(id); },
      reFireDaily: function(cfg) { return reFireDaily(cfg); },
      S: S
    })`,
    sandbox,
    { filename: 'game-core-bridge.js' }
  );

  const baseState = JSON.parse(JSON.stringify(api.S));
  const state = api.S;

  function setState(save) {
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, JSON.parse(JSON.stringify(baseState)));
    for (const key of Object.keys(save || {})) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
      state[key] = save[key];
    }
  }

  /**
   * Прогоняет офлайн-вторжения настоящей игровой логикой (js/economy.js
   * simulateOfflineInvasions) и возвращает изменённый сейв и отчёт по волнам.
   * Входной сейв не мутируется: сервер сначала читает, что произошло, и только
   * потом решает, сохранять ли результат в Redis.
   *
   * @param {object} save — облачный сейв
   * @param {number} elapsedSec — сколько секунд игрок отсутствовал
   * @returns {{data:object, out:object}|null}
   */
  function applyOfflineInvasions(save, elapsedSec) {
    try {
      const updated = JSON.parse(JSON.stringify(save));
      setState(updated);
      const out = {};
      api.simulateOfflineInvasions(elapsedSec, out);
      return {
        data: JSON.parse(JSON.stringify(state)),
        out: JSON.parse(JSON.stringify(out)),
      };
    } catch (e) {
      return null;
    }
  }

  /** Эскадра вторжения — ровно как в живом спавне (invasions.js:rollInvasionShips). */
  function rollInvasionShips(tierKey) {
    try {
      return JSON.parse(JSON.stringify(api.rollInvasionShips(String(tierKey || 'scout'))));
    } catch (e) {
      return { count: 0, ships: [] };
    }
  }

  function rates() {
    return {
      dust: Number(api.dustPerSec()) || 0,
      energy: Number(api.energyPerSec()) || 0,
      civ: Number(api.civPerSec()) || 0,
      metals: Number(api.metalsPerSec()) || 0,
    };
  }

  function resourceCap(res) {
    const cap = Number(api.getResourceCap(res));
    return isFinite(cap) ? cap : 0;
  }

  function storageCapHours(res, levels) {
    const lv = (levels || {})[res] || 1;
    const hours = Number(api.STORAGE_CFG.getDustCapHours(lv));
    return isFinite(hours) && hours > 0 ? hours : 0;
  }

  /**
   * Повторяет блок начисления из economy.js:applyOfflineProgress(),
   * но только ресурсы (пыль/энергия/цив). Миссии и вторжения остаются
   * на клиенте: это геймплей, а не валюта.
   * Входной сейв не мутируется.
   */
  function accrueOffline(save, elapsedSec) {
    const updated = JSON.parse(JSON.stringify(save));
    setState(updated);

    const eff = Number(api.CFG.offlineEfficiency) || 0;
    const levels = updated.storageLevels || { dust: 1, energy: 1, civ: 1 };
    const earned = { dust: 0, energy: 0, civ: 0, metals: 0 };
    const seconds = Math.max(0, Number(elapsedSec) || 0);

    const r = rates();

    // Пыль (с накоплением dustTotal, как в игре)
    if (r.dust > 0) {
      const cappedSec = Math.min(seconds, storageCapHours('dust', levels) * 3600);
      const want = Math.floor(r.dust * cappedSec * eff);
      if (want > 0) {
        const available = resourceCap('dust') - Number(updated.dust);
        if (available > 0) {
          const actual = Math.min(want, available);
          updated.dust = Number(updated.dust) + actual;
          updated.dustTotal = (Number(updated.dustTotal) || 0) + actual;
          earned.dust = actual;
        }
      }
    }

    // Энергия
    if (r.energy > 0) {
      const cappedSec = Math.min(seconds, storageCapHours('energy', levels) * 3600);
      const want = Math.floor(r.energy * cappedSec * eff);
      if (want > 0) {
        const available = resourceCap('energy') - Number(updated.energy);
        if (available > 0) {
          const actual = Math.min(want, available);
          updated.energy = Number(updated.energy) + actual;
          earned.energy = actual;
        }
      }
    }

    // Цивилизация (дробная, без floor — как в игре)
    if (r.civ > 0) {
      const cappedSec = Math.min(seconds, storageCapHours('civ', levels) * 3600);
      const want = r.civ * cappedSec * eff;
      if (want > 0) {
        const available = resourceCap('civ') - Number(updated.civLevel);
        if (available > 0) {
          const actual = Math.min(want, available);
          updated.civLevel = Number(updated.civLevel) + actual;
          earned.civ = Math.floor(actual);
        }
      }
    }

    // Металлы (кап metalsCap() уже включает часы, секунды не режем отдельно)
    if (r.metals > 0) {
      const available = resourceCap('metals') - Number(updated.metalAmount);
      if (available > 0) {
        const want = Math.floor(r.metals * seconds * eff);
        const actual = Math.min(want, available);
        updated.metalAmount = Number(updated.metalAmount) + actual;
        earned.metals = actual;
      }
    }

    return { data: updated, earned };
  }

  /**
   * Предпросмотр офлайн-вторжений по серверному времени. Нужен только для
   * уведомлений («пока вас не было, вас атаковали»), игровые потери всё
   * равно считает клиент при возвращении.
   */
  function previewOfflineInvasions(save, elapsedSec) {
    try {
      const updated = JSON.parse(JSON.stringify(save));
      setState(updated);
      const cfg = api.INVASION_CFG || {};
      const now = Date.now();
      const totalMs = Math.max(0, (Number(elapsedSec) || 0) * 1000);
      if (totalMs < 30 * 1000) return { skipped: true, reason: 'too_short' };
      if (!(state.stage === 'system' || state.stage === 'galaxy')) return { skipped: true, reason: 'stage' };

      const startMs = now - totalMs;
      const shieldUntil = Math.max(0, Number(state.shieldUntil) || 0);
      const protectedMs = Math.max(0, Math.min(now, shieldUntil) - startMs);
      const unprotectedMs = totalMs - Math.min(totalMs, protectedMs);
      if (unprotectedMs < 30 * 1000) return { skipped: true, reason: 'shield' };

      const hours = unprotectedMs / 3600000;
      const n = cfg.neglect || {};
      const level = (typeof sandbox.invasionNeglectLevel === 'function')
        ? Number(sandbox.invasionNeglectLevel(hours)) || 0 : 0;
      const intervalH = Math.max(0.25, (Number(cfg.offlineAttackInterval) || 3 * 3600 * 1000) / 3600000);
      let attacks = Math.floor(hours / intervalH);
      if (level > 0) attacks += level * Math.max(0, Number(n.attacksPerLevel) || 0);
      const maxAttacks = Math.max(0, Number(n.maxAttacks) || Number(cfg.offlineAttackMax) || 5);
      attacks = Math.min(maxAttacks, attacks);
      if (attacks <= 0) return { skipped: true, reason: 'no_attacks' };

      // ★ Расписание волн тем же способом, что и в клиенте
      //   (js/economy.js simulateOfflineInvasions): сервер по нему решает,
      //   когда присылать «Вторжение!», пока игрок офлайн.
      const attackWindowStartMs = startMs + Math.min(totalMs, protectedMs);
      const attackStepMs = unprotectedMs / attacks;

      // Максимальная сложность, которая может выпасть: чем выше запустение,
      // тем чаще тяжёлые волны. Точный бросок остаётся за клиентом.
      const tiers = cfg.tiers || {};
      let maxDifficulty = 1;
      for (const key of Object.keys(tiers)) {
        maxDifficulty = Math.max(maxDifficulty, Number(tiers[key].difficulty) || 1);
      }

      return {
        attacks: attacks,
        neglectLevel: level,
        awayHours: Math.round(hours * 100) / 100,
        shieldProtected: protectedMs > 0,
        maxDifficulty: maxDifficulty,
        lossCapShare: Math.min(
          Number(n.lossCapShareMax) || 0.8,
          (Number(cfg.nightLossCapShare) || 0.4) + level * (Number(n.lossCapSharePerLevel) || 0)
        ),
        attackWindowStartMs: Math.round(attackWindowStartMs),
        attackStepMs: Math.round(attackStepMs),
      };
    } catch (e) {
      return null;
    }
  }
  /**
   * Сколько часов осталось до запустения галактики и какой уровень уже активен.
   * Порог берётся из INVASION_CFG.neglect — тех же данных, что читает клиент,
   * чтобы предупреждение срабатывало ровно за столько же часов до штрафа.
   * @param {number} hours — часы отсутствия БЕЗ учёта щита
   */
  function neglectStatus(hours) {
    try {
      const cfg = (api.INVASION_CFG && api.INVASION_CFG.neglect) || {};
      const thresholdHours = Number(cfg.thresholdHours) || 72;
      const h = Math.max(0, Number(hours) || 0);
      const level = (typeof sandbox.invasionNeglectLevel === 'function')
        ? Number(sandbox.invasionNeglectLevel(h)) || 0
        : 0;
      return {
        level: level,
        thresholdHours: thresholdHours,
        hoursToNeglect: level > 0 ? 0 : Math.max(0, thresholdHours - h),
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * ★ ЖИВОЙ МИР: один серверный тик без клиента.
   * Прогоняет реальное время сейва (доход, миссии, накопленные волны
   * вторжений) и бросает дневное/недельное событие — независимо от
   * того, открыта ли игра. Входной сейв не мутируется.
   *
   * @param {object} save — облачный сейв
   * @param {{now?:number, fromMs?:number}} opts
   * @returns {{data:object, out:object, world:{daily:object|null, weekly:object|null, missed:object|null}, elapsedSec:number}|null}
   */
  function worldTick(save, opts) {
    try {
      const o = opts || {};
      const now = (Number(o.now) > 0) ? Number(o.now) : Date.now();
      const updated = JSON.parse(JSON.stringify(save || {}));
      setState(updated);

      // Миссии живут отдельным объектом MISS: синхронизируем его с сейвом.
      if (sandbox.MISS && typeof sandbox.MISS === 'object') {
        sandbox.MISS.comets = Array.isArray(updated.missComets) ? updated.missComets : [];
        sandbox.MISS.expeditions = Array.isArray(updated.missExpeditions) ? updated.missExpeditions : [];
        sandbox.MISS.lastCometAt = Number(updated.missLastCometAt) || 0;
        sandbox.MISS.lastExpeditionAt = Number(updated.missLastExpeditionAt) || 0;
      }

      let fromMs = Number(o.fromMs) || Number(updated.worldTickAt) || Number(updated.lastTick) || now;
      if (!isFinite(fromMs) || fromMs <= 0) fromMs = now;
      fromMs = Math.min(now, Math.max(now - 30 * 24 * 3600 * 1000, fromMs));
      const elapsedSec = Math.max(0, (now - fromMs) / 1000);

      // ★ Живой мир: без skipEvents вторжения идут настоящим live-циклом
      //   (js/invasions.js: tickInvasions) — они появляются и завершаются
      //   в реальном времени, а не «пачкой» при входе игрока.
      const liveInvasions = o.skipEvents !== true && typeof api.tickInvasions === 'function';
      const prevClock = sandbox.__gameClockNow;
      sandbox.__gameClockNow = now;
      let out = {};
      let prevInvasions = [];
      let liveSpawned = [];
      let liveEnded = [];
      let liveEvents = [];
      try {
        if (elapsedSec >= 30 && typeof api.applyOfflineProgress === 'function') {
          // В live-режиме старую «офлайн-волну» не разыгрываем: иначе атаки
          // удвоятся (она применяет урон сразу, а live-цикл ведёт эскадры).
          const res = api.applyOfflineProgress(fromMs, now, { skipInvasions: liveInvasions });
          if (res) out = JSON.parse(JSON.stringify(res));
        } else {
          updated.lastTick = now;
        }

        if (liveInvasions) {
          try {
            prevInvasions = JSON.parse(JSON.stringify(Array.isArray(state.invasions) ? state.invasions : []));
          } catch (e) { prevInvasions = []; }
          const beforeIds = {};
          for (let i = 0; i < prevInvasions.length; i++) beforeIds[prevInvasions[i].id] = true;
          sandbox.__gameEvents = [];
          api.tickInvasions(elapsedSec);
          const afterInv = Array.isArray(state.invasions) ? state.invasions : [];
          const afterIds = {};
          for (let i = 0; i < afterInv.length; i++) {
            afterIds[afterInv[i].id] = true;
            if (!beforeIds[afterInv[i].id]) liveSpawned.push(JSON.parse(JSON.stringify(afterInv[i])));
          }
          for (let i = 0; i < prevInvasions.length; i++) {
            if (!afterIds[prevInvasions[i].id]) liveEnded.push(prevInvasions[i]);
          }
          try { liveEvents = JSON.parse(JSON.stringify(sandbox.__gameEvents || [])); } catch (e) { liveEvents = []; }
          sandbox.__gameEvents = [];
        }
      } finally {
        sandbox.__gameClockNow = prevClock;
      }

      if (liveSpawned.length) out.liveInvasionSpawns = liveSpawned;
      if (liveEnded.length) out.liveInvasionEnds = liveEnded;
      if (liveEvents.length) out.liveEvents = liveEvents;

      if (sandbox.MISS && typeof sandbox.MISS === 'object') {
        state.missComets = Array.isArray(sandbox.MISS.comets) ? sandbox.MISS.comets : [];
        state.missExpeditions = Array.isArray(sandbox.MISS.expeditions) ? sandbox.MISS.expeditions : [];
        state.missLastCometAt = Number(sandbox.MISS.lastCometAt) || 0;
        state.missLastExpeditionAt = Number(sandbox.MISS.lastExpeditionAt) || 0;
      }

      // skipEvents — тик без броска событий (например, /api/save:
      // события разыгрывает cron/load, чтобы не дублировать пуши).
      const world = (o.skipEvents === true)
        ? { daily: null, weekly: null, missed: null }
        : ((typeof api.reTickWorld === 'function')
          ? api.reTickWorld(now)
          : { daily: null, weekly: null, missed: null });

      state.worldTickAt = now;
      state.lastTick = now;

      const clone = function(v) { return v ? JSON.parse(JSON.stringify(v)) : null; };
      return {
        data: JSON.parse(JSON.stringify(state)),
        out: out,
        world: {
          daily: clone(world && world.daily),
          weekly: clone(world && world.weekly),
          missed: clone(world && world.missed),
        },
        elapsedSec: Math.floor(elapsedSec),
      };
    } catch (e) {
      if (typeof console !== 'undefined' && console.warn) console.warn('[worldTick]', e && e.message);
      return null;
    }
  }
  // Ручной запуск события по id (админка/тесты): применяет настоящие
  // эффекты через те же функции, что и клиент.
  function fireWorldEvent(save, id) {
    try {
      const updated = JSON.parse(JSON.stringify(save || {}));
      setState(updated);
      const cfg = api.reEventById(String(id || ''));
      if (!cfg) return null;
      api.reFireDaily(cfg);
      return {
        data: JSON.parse(JSON.stringify(state)),
        event: JSON.parse(JSON.stringify(cfg)),
      };
    } catch (e) {
      return null;
    }
  }

  return {
    setState,
    rates,
    resourceCap,
    storageCapHours,
    neglectStatus,
    // ★ Номинал ежедневной награды: та же формула, что в ui.js (config.js:
    //   dailyRewardFor). Нужна серверу, чтобы проверить день и номинал самому,
    //   а не верить клиенту.
    dailyReward: function(day) {
      try {
        const r = rates();
        const fn = (typeof sandbox.dailyRewardFor === 'function') ? sandbox.dailyRewardFor : null;
        if (!fn) return null;
        const out = fn(day, r, state.systems);
        return out ? JSON.parse(JSON.stringify(out)) : null;
      } catch (e) {
        return null;
      }
    },
    // Параметры вторжений: сервер должен строить объект ровно по тем же
    // длительностям/HP, что и клиент (js/config.js: INVASION_CFG).
    invasionConfig: function() {
      try {
        const c = api.INVASION_CFG || {};
        const tiers = {};
        const src = c.tiers || {};
        for (const key of Object.keys(src)) {
          tiers[key] = {
            label: String(src[key].label || key),
            weight: Number(src[key].weight) || 0,
            difficulty: Math.max(1, Math.min(3, Number(src[key].difficulty) || 1)),
          };
        }
        return {
          shipsBase: Number(c.shipsBase) || 3,
          shipsMax: Number(c.shipsMax) || 5,
          robberyDuration: Number(c.robberyDuration) || 45 * 60 * 1000,
          destructionDuration: Number(c.destructionDuration) || 15 * 60 * 1000,
          totalDuration: Number(c.totalDuration) || 60 * 60 * 1000,
          planetMaxHP: Number(c.planetMaxHP) || 100,
          // ★ Интервал офлайн-волн и потолок атак — чтобы сервер сам решал,
          //   когда применять новую волну и слать обычное «Вторжение!».
          offlineAttackInterval: Number(c.offlineAttackInterval) || 3 * 3600 * 1000,
          offlineAttackMax: Number(c.offlineAttackMax) || 5,
          tiers: tiers,
        };
      } catch (e) {
        return null;
      }
    },
    // Доход за один клик при текущем состоянии игры
    chestLoot: function() {
      try { return JSON.parse(JSON.stringify(api.CHEST_CFG.lootTable || [])); }
      catch (e) { return []; }
    },
    // Доход за один клик при текущем состоянии игры
    clickGain: function() { return Number(api.clickGain()) || 0; },
    // Стоимость планет и систем по игровым ценам
    planetCost: function(n) { return Number(api.planetCost(n)) || 0; },
    systemCost: function(n) { return Number(api.systemCost(n)) || 0; },
    // Суммарная цена `count` орбит — так же, как её считает capability()
    planetCostSum: function(count) {
      const n = Math.max(0, Math.floor(Number(count) || 0));
      let total = 0;
      for (let i = 0; i < n; i++) total += Number(api.planetCost(i)) || 0;
      return Number.isFinite(total) ? total : 0;
    },
    // Параметры платного бустера дохода (из PREMIUM_CFG)
    boosterConfig: function() {
      const b = (api.PREMIUM_CFG && api.PREMIUM_CFG.booster) || {};
      return {
        costMetals: Number(b.costMetals) || 0,
        hours: Number(b.hours) || 0,
        incomeMult: Number(b.incomeMult) || 1,
      };
    },
    // Стоимость текущих «возможностей» (все планеты + все системы) в пыли
    capability: function() {
      try {
        let total = 0;
        const planets = Array.isArray(api.S.planets) ? api.S.planets : [];
        for (let i = 0; i < planets.length; i++) total += Number(api.planetCost(i)) || 0;

        const systems = Array.isArray(api.S.otherSystems) ? api.S.otherSystems : [];
        for (let s = 0; s < systems.length; s++) {
          const list = systems[s] && Array.isArray(systems[s].planets) ? systems[s].planets : [];
          for (let i = 0; i < list.length; i++) total += Number(api.planetCost(i)) || 0;
        }

        const count = Math.max(0, Number(api.S.systems) || 0);
        for (let i = 0; i < count; i++) total += Number(api.systemCost(i)) || 0;

        return Number.isFinite(total) ? total : 0;
      } catch (e) {
        return 0;
      }
    },
    // Все три лимита сразу (для кошелька)
    caps: function() {
      return {
        dust: resourceCap('dust'),
        energy: resourceCap('energy'),
        civ: resourceCap('civ'),
        metals: resourceCap('metals'),
      };
    },
    worldTick,
    fireWorldEvent,
    accrueOffline,
    previewOfflineInvasions,
    applyOfflineInvasions,
    rollInvasionShips,
    config: { offlineEfficiency: Number(api.CFG.offlineEfficiency) || 0 },
  };
}
