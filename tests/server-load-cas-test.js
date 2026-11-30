// ═══════════════════════════════════════════════════════════════
//  Регресс-тест: POST /api/load не должен выдавать фантомную версию.
//
//  Баг: живой тик в /api/load бампал payload.version/saved_at и отдавал
//  их клиенту, даже если CAS-запись в Upstash провалилась (403/квота).
//  Клиент запоминал несуществующую версию, следующий /api/save получал
//  409 и откатывал прогресс. Тест поднимает настоящий server.js против
//  in-process мока Upstash REST и проверяет:
//    A) запись запрещена (403), чтение работает → /api/load = 503,
//       версия в Redis не изменилась;
//    B) запись разрешена → /api/load = 200, version = persisted+1;
//    C) GET /get/* = 403 → /api/load = 503, а не {ok:true,data:null};
//    D) GET /get/* = 403 → /api/save = 503 (а не «сейва нет»).
// ═══════════════════════════════════════════════════════════════
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'test-bot-token';
const USER = { id: 424242, first_name: 'Tester' };

let passed = 0;
let failed = 0;
function assert(name, cond, extra) {
  if (cond) { console.log('✅ ' + name); passed++; }
  else { console.error('❌ ' + name + (extra ? ' — ' + extra : '')); failed++; }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function makeInitData(authDate) {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDate));
  params.set('query_id', 'AAHserverLoadTest');
  params.set('user', JSON.stringify(USER));
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

function versionOfRaw(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed.version === 'number') ? parsed.version : null;
  } catch (e) {
    return null;
  }
}

// ─── Мок Upstash REST ──────────────────────────────────────────
function createMockRedis() {
  const store = new Map();
  const state = { blockWrites: false, blockReads: false };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://mock');
    const send = (obj, status) => {
      res.statusCode = status || 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(obj));
    };

    if (req.method === 'GET' && url.pathname.startsWith('/get/')) {
      if (state.blockReads) { send({ error: 'ERR max requests limit exceeded' }, 403); return; }
      const key = decodeURIComponent(url.pathname.slice('/get/'.length));
      send({ result: store.has(key) ? store.get(key) : null });
      return;
    }
    if (req.method === 'GET' && url.pathname.startsWith('/del/')) {
      if (state.blockWrites) { send({ error: 'ERR max requests limit exceeded' }, 403); return; }
      const key = decodeURIComponent(url.pathname.slice('/del/'.length));
      const n = store.delete(key) ? 1 : 0;
      send({ result: n });
      return;
    }
    if (req.method === 'POST') {
      if (state.blockWrites) { send({ error: 'ERR max requests limit exceeded' }, 403); return; }
      let cmd;
      try { cmd = JSON.parse(body); } catch (e) { send({ error: 'bad json' }); return; }
      const name = String(cmd[0] || '').toUpperCase();

      if (name === 'SET') {
        const key = cmd[1];
        const value = cmd[2];
        const flags = cmd.slice(3).map(String);
        const nxIdx = flags.indexOf('NX');
        if (nxIdx !== -1 && store.has(key)) { send({ result: null }); return; }
        store.set(key, value);
        send({ result: 'OK' });
        return;
      }
      if (name === 'GET') { send({ result: store.has(cmd[1]) ? store.get(cmd[1]) : null }); return; }
      if (name === 'DEL') { send({ result: store.delete(cmd[1]) ? 1 : 0 }); return; }
      if (name === 'INCR') {
        const n = (Number(store.get(cmd[1])) || 0) + 1;
        store.set(cmd[1], String(n));
        send({ result: n });
        return;
      }
      if (name === 'INCRBY') {
        const n = (Number(store.get(cmd[1])) || 0) + Number(cmd[2]);
        store.set(cmd[1], String(n));
        send({ result: n });
        return;
      }
      if (name === 'EXPIRE') { send({ result: 1 }); return; }
      if (name === 'PING') { send({ result: 'PONG' }); return; }
      if (name === 'SCAN') { send({ result: ['0', []] }); return; }
      if (name === 'EVAL') {
        // Наш CAS-скрипт: EVAL <script> 1 <key> <expectedVersion> <stored>
        const key = cmd[3];
        const expected = Number(cmd[4]);
        const stored = cmd[5];
        const current = store.has(key) ? store.get(key) : null;
        let curVersion = 0;
        if (current != null) {
          try {
            const decoded = JSON.parse(current);
            if (decoded && typeof decoded.version === 'number') curVersion = decoded.version;
          } catch (e) { /* как Lua: не JSON → 0 */ }
        }
        if (curVersion !== expected) {
          send({ result: [0, String(curVersion), current == null ? '' : current] });
          return;
        }
        store.set(key, stored);
        send({ result: [1, String(curVersion + 1)] });
        return;
      }
      send({ error: 'unknown command ' + name });
      return;
    }
    send({ error: 'bad request' }, 400);
  });
  return { server, store, state };
}

function httpJson(url, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      timeout: timeoutMs || 15000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* not json */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('request timeout')); });
    req.on('error', reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}

function httpGet(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'GET', timeout: timeoutMs || 2000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { req.destroy(new Error('request timeout')); });
    req.on('error', reject);
    req.end();
  });
}

async function waitForServer(base, child, logs) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('server exited early:\n' + logs.join(''));
    try {
      const r = await httpGet(base + '/', 2000);
      if (r.status === 200) return;
    } catch (e) { /* ещё не поднялся */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not become ready in time:\n' + logs.join(''));
}

(async () => {
  const { encodeSaveValue } = await import('../lib/save-codec.js');

  console.log('========================================');
  console.log('🧪 ТЕСТЫ /api/load: фантомная версия и сбои Redis');
  console.log('========================================');

  const mock = createMockRedis();
  const mockPort = await getFreePort();
  const appPort = await getFreePort();
  const mockBase = 'http://127.0.0.1:' + mockPort;
  const appBase = 'http://127.0.0.1:' + appPort;
  const cloudKey = 'cloudsave:' + USER.id;

  // Сейв с «протухшим» якорем, чтобы живой тик в /api/load был meaningful.
  const old = Date.now() - 60 * 60 * 1000;
  const seededData = {
    stage: 'system',
    lastTick: old,
    worldTickAt: old,
    dust: 100, dustTotal: 100, energy: 10, civLevel: 1, metalAmount: 0,
    systems: 1,
  };
  const seededPayload = { data: seededData, saved_at: old, user_id: USER.id, version: 5 };
  mock.store.set(cloudKey, await encodeSaveValue(JSON.stringify(seededPayload)));

  await new Promise((resolve) => mock.server.listen(mockPort, '127.0.0.1', resolve));

  const logs = [];
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      BOT_TOKEN: TOKEN,
      UPSTASH_REDIS_REST_URL: mockBase,
      UPSTASH_REDIS_REST_TOKEN: 'x',
      PORT: String(appPort),
      ADMIN_TOKEN: 'x',
      WEBHOOK_SECRET: 'x',
      PUSH_CRON_SECRET: 'x',
      SERVER_AUTHORITATIVE: '0',
      PUSH_SCAN_MIN_INTERVAL_MS: '0',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push(String(d)));

  const cleanup = () => {
    try { child.kill(); } catch (e) { /* ignore */ }
    try { mock.server.close(); } catch (e) { /* ignore */ }
  };

  try {
    await waitForServer(appBase, child, logs);
    const initData = makeInitData(Math.floor(Date.now() / 1000));
    const initData2 = makeInitData(Math.floor(Date.now() / 1000));

    // ── A. Запись запрещена, чтение работает ────────────────────
    mock.state.blockWrites = true;
    const rawBefore = mock.store.get(cloudKey);
    const beforeVersion = versionOfRaw(rawBefore);
    const a = await httpJson(appBase + '/api/load', { initData });
    mock.state.blockWrites = false;
    const rawAfter = mock.store.get(cloudKey);
    const afterVersion = versionOfRaw(rawAfter);

    assert('A: /api/load при запрете записи вернул 503', a.status === 503);
    assert('A: тело ответа — {ok:false}', a.json && a.json.ok === false,
      'получено: ' + JSON.stringify(a.json));
    assert('A: версия в Redis не изменилась', beforeVersion === afterVersion && afterVersion === 5,
      'до=' + beforeVersion + ' после=' + afterVersion);
    assert('A: клиенту не отдана фантомная версия',
      !(a.json && typeof a.json.version === 'number' && a.json.version > 5),
      'version=' + (a.json && a.json.version));

    // ── B. Запись разрешена — штатное поведение не сломано ──────
    const b = await httpJson(appBase + '/api/load', { initData: initData2 });
    const storedAfterB = versionOfRaw(mock.store.get(cloudKey));
    assert('B: /api/load вернул 200', b.status === 200);
    assert('B: ответ ok:true', b.json && b.json.ok === true);
    assert('B: version = persisted+1 (6)', b.json && b.json.version === 6,
      'version=' + (b.json && b.json.version));
    assert('B: новая версия реально записана в Redis', storedAfterB === 6,
      'в Redis=' + storedAfterB);

    // ── C. GET /get/* запрещён — не выдаём «облако пусто» ───────
    mock.state.blockReads = true;
    const c = await httpJson(appBase + '/api/load', { initData: makeInitData(Math.floor(Date.now() / 1000)) });
    assert('C: /api/load при сбое чтения вернул 503', c.status === 503);
    assert('C: ответ не притворяется пустым облаком',
      !(c.status === 200 && c.json && c.json.ok === true && c.json.data === null),
      'status=' + c.status);

    // ── D. GET /get/* запрещён — /api/save тоже 503 ─────────────
    const d = await httpJson(appBase + '/api/save', {
      initData: makeInitData(Math.floor(Date.now() / 1000)),
      saveData: {
        stage: 'system', lastTick: Date.now(), dust: 100, dustTotal: 100,
        energy: 10, civLevel: 1, metalAmount: 0, systems: 1,
      },
      baseVersion: 0,
    });
    mock.state.blockReads = false;
    assert('D: /api/save при сбое чтения вернул 503', d.status === 503);
  } catch (e) {
    console.error('❌ Исключение в тесте: ' + (e && e.message));
    if (logs.length) console.error('─── лог сервера (хвост) ───\n' + logs.join('').slice(-3000));
    failed++;
  } finally {
    cleanup();
  }

  console.log('========================================');
  console.log('ИТОГО: Пройдено ' + passed + ', Провалено ' + failed);
  console.log('========================================');
  process.exit(failed ? 1 : 0);
})();
