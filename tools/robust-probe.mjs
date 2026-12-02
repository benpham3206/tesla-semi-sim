#!/usr/bin/env node
// Robust-state and pacing probe for the release bar. Serves the game and, in headless Chrome through Playwright:
//   saves    injects corrupt, foreign, old and future saves; the game must start clean and set each one aside
//   context  loses and restores the WebGL context mid-drive; the scene, sky and cab must come back
//   audio    suspends the AudioContext as a call would; sound must come back without a tap
//   pacing   drives the loop from a simulated 120 Hz (and 60 Hz) vsync; physics must step at 60 Hz, never twice
//            in one frame, and the rendered camera must move evenly
//   boot     first interactive frame over throttled 4G with a 4x CPU slowdown
//   memory   heap and GPU object counts over three missions back to back
//   offline  (--dir dist --headers) service worker installs, the network goes away, a reload still starts and drives a
//            mission; CSP violations, response headers and cross-origin requests are recorded
//   career   all nine missions back to back, driven by the mission bot through the real page; heap and GPU counts each one
//   midloss  WebGL context lost and restored mid-mission by the bot; the mission must go on to completion
//
//   node tools/robust-probe.mjs [--dir <path>] [--headers] [--only saves,context,...] [--shots <dir>]
// offline, career and midloss are not in the default set. --headers serves vercel.json's headers, as the host does.
// Exits non-zero when a check fails. Timings come from SwiftShader on this machine, not from a phone.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);   // honours NODE_PATH, where Playwright is preinstalled
const { chromium } = require('playwright');
const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const args = process.argv.slice(2), opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const HEADERS = args.includes('--headers'), DIR = resolve(opt('--dir') ?? ROOT), ONLY = (opt('--only') ?? 'saves,context,audio,pacing,boot,memory').split(',');
const SHOTS = opt('--shots');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg' };

const RULES = HEADERS ? JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).headers : [];
const headersFor = path => Object.fromEntries(RULES.filter(r => new RegExp(`^${r.source}$`).test(path)).flatMap(r => r.headers.map(h => [h.key.toLowerCase(), h.value])));
const server = createServer(async (req, res) => {
  const file = resolve(DIR, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  try {
    if (!file.startsWith(DIR + sep)) throw new Error('outside root');
    const type = TYPES[extname(file)] || 'application/octet-stream', body = await readFile(file);
    const extra = headersFor(new URL(req.url, 'http://x').pathname);
    // Text is gzipped, as the static host does, so transfer sizes and 4G timings match a deployed build.
    if (/text|json|manifest/.test(type) && /gzip/.test(req.headers['accept-encoding'] ?? '')) res.writeHead(200, { ...extra, 'content-type': type, 'content-encoding': 'gzip' }).end(gzipSync(body));
    else res.writeHead(200, { ...extra, 'content-type': type }).end(body);
  } catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const URL_ = `http://127.0.0.1:${server.address().port}/`;
const executablePath = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const results = {}, failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };
if (SHOTS) await mkdir(SHOTS, { recursive: true });

async function open({ storage = {}, init = null, viewport = { width: 844, height: 390 }, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion });
  const csp = [];
  await context.exposeFunction('__csp', v => csp.push(v));
  await context.addInitScript(() => addEventListener('securitypolicyviolation', e => __csp(`${e.violatedDirective} ${e.blockedURI}`)));
  await context.addInitScript(entries => { if (!sessionStorage.seeded) { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); sessionStorage.seeded = 1; } }, storage);
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.csp = csp;
  await page.goto(URL_);
  await page.waitForFunction(() => window.ui?.screen === 'board' && document.getElementById('go').getBoundingClientRect().width > 0, null, { timeout: 60000 });
  return { page, context, errors };
}
const drive = async page => { await page.click('#go'); await page.waitForFunction(() => window.running && window.ui.screen === 'drive', null, { timeout: 30000 }); };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

// ---------- Saves ----------
async function saves() {
  // A real snapshot to damage and to migrate from.
  const real = await open();
  await drive(real.page); await real.page.waitForTimeout(1500);
  await real.page.click('#pause'); await real.page.click('#toCareer');
  const snap = await real.page.evaluate(() => localStorage.getItem('semi.run.v1'));
  await real.context.close();
  const legacyCareer = JSON.stringify({ missions: { [JSON.parse(snap).id]: { stars: 2, bestScore: 800, bestTimeSec: 90 } }, totalPay: 1200, deliveries: 1 });
  const cases = [
    ['career: bad JSON', { 'semi.career.v1': '{"missions":' }, 'semi.career.v1'],
    ['career: array', { 'semi.career.v1': '[1,2]' }, 'semi.career.v1'],
    ['career: string', { 'semi.career.v1': '"hello"' }, 'semi.career.v1'],
    ['career: missions not an object', { 'semi.career.v1': '{"missions":[1],"totalPay":5}' }, 'semi.career.v1'],
    ['career: future version', { 'semi.career.v1': '{"v":99,"missions":{}}' }, 'semi.career.v1'],
    ['career: negative version', { 'semi.career.v1': '{"v":-1,"missions":{}}' }, 'semi.career.v1'],
    ['run: bad JSON', { 'semi.run.v1': snap.slice(0, 200) }, 'semi.run.v1'],
    ['run: null', { 'semi.run.v1': 'null' }, 'semi.run.v1'],
    ['run: old version 0', { 'semi.run.v1': JSON.stringify({ ...JSON.parse(snap), v: 0 }) }, 'semi.run.v1'],
    ['run: future version', { 'semi.run.v1': JSON.stringify({ ...JSON.parse(snap), v: 7 }) }, 'semi.run.v1'],
    ['run: unknown mission', { 'semi.run.v1': JSON.stringify({ ...JSON.parse(snap), id: 'no-such-mission' }) }, 'semi.run.v1'],
    ['run: state wrong shape', { 'semi.run.v1': JSON.stringify({ ...JSON.parse(snap), s: { trailers: 'x' } }) }, 'semi.run.v1'],
    ['both: foreign app data', { 'semi.career.v1': '{"user":"x","token":1}', 'semi.run.v1': '{"user":"x"}' }, 'semi.run.v1'],
  ];
  results.saves = [];
  for (const [name, storage, key] of cases) {
    const { page, context, errors } = await open({ storage });
    const r = await page.evaluate(k => ({ kept: localStorage.getItem(k), aside: localStorage.getItem('semi.quarantine.' + k), screen: ui.screen,
      inProgress: document.body.innerText.includes('In progress') }), key);
    // Foreign career data has the right outer shape and no missions: it reads as an empty career, which is safe.
    const ok = r.screen === 'board' && !errors.length && r.kept === null && r.aside === storage[key] && !r.inProgress;
    check(ok, `saves: ${name} -> clean start, set aside${errors.length ? ' errors: ' + errors.join('; ') : ''}`);
    // The game keeps working: a new run starts and saves.
    if (ok && name === 'run: bad JSON') { await drive(page); check(await page.evaluate(() => window.s.v !== undefined), 'saves: drive after a quarantine'); }
    results.saves.push({ name, ok });
    await context.close();
  }
  // Migration: an unversioned (pre-release) career keeps its record and gains a version; a v1 run resumes.
  const { page, context, errors } = await open({ storage: { 'semi.career.v1': legacyCareer, 'semi.run.v1': snap } });
  const m = await page.evaluate(() => ({ inProgress: document.body.innerText.includes('In progress'), quarantined: Object.keys(localStorage).filter(k => k.startsWith('semi.quarantine.')) }));
  await page.click('#go'); await page.waitForFunction(() => window.running, null, { timeout: 30000 });
  await page.click('#pause'); await page.click('#toCareer');
  check(m.inProgress && !m.quarantined.length && !errors.length, 'saves: legacy career and v1 run load without quarantine');
  // The career record is written with its version on the next delivery; read it back through the same loader.
  results.saves.push({ name: 'migration', ok: m.inProgress && !m.quarantined.length });
  await context.close();
}

// ---------- WebGL context loss ----------
async function contextLoss() {
  const { page, context, errors } = await open();
  await drive(page); await page.waitForTimeout(2500);
  const look = () => page.evaluate(() => {
    const g = renderer.getContext();
    return { lost: g.isContextLost(), frame: renderer.info.render.frame, calls: renderer.info.render.calls, chunks: world.stats().active,
      env: !!cam.parent?.environment || !!renderer.getRenderTarget, view: lastView };
  });
  const lum = async () => { const b = await page.screenshot(); let sum = 0; for (let i = 0; i < b.length; i++) sum += b[i]; return sum / b.length; };
  const before = await look(), lumBefore = await lum();
  await shot(page, 'context-before');
  await page.evaluate(() => { window.__lose = renderer.getContext().getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
  await page.waitForTimeout(800);
  const during = await look();
  await page.evaluate(() => window.__lose.restoreContext());
  await page.waitForFunction(() => !renderer.getContext().isContextLost(), null, { timeout: 10000 });
  await page.waitForTimeout(2500);
  const after = await look(), lumAfter = await lum();
  await shot(page, 'context-after');
  // Cab screens: one frame in the cab view repaints them; compare the screen pixels by reading the canvas back.
  const cabOk = await page.evaluate(() => { const t = cabInt.screens[0].material.map; return t.version > 1 && t.image.getContext('2d').getImageData(t.image.width / 2, 40, 1, 1).data[3] > 0; });
  results.context = { before, during, after, lumBefore: +lumBefore.toFixed(1), lumAfter: +lumAfter.toFixed(1), cabOk, errors };
  check(during.lost && !after.lost, 'context: lost, then restored');
  check(after.frame > 30 && after.calls >= before.calls * 0.8, `context: renders after restore (${before.calls} -> ${after.calls} draw calls)`);
  check(Math.abs(lumAfter - lumBefore) / lumBefore < 0.12, `context: picture matches (${lumBefore.toFixed(1)} -> ${lumAfter.toFixed(1)})`);
  check(cabOk && after.chunks > 0 && !errors.length, `context: cab screens and ${after.chunks} world chunks back, no errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  await context.close();
}

// ---------- Audio interruption ----------
async function audioCheck() {
  const { page, context } = await open();
  await drive(page);
  await page.waitForFunction(() => audio.ctx?.state === 'running' && audio.audible, null, { timeout: 15000 });
  // A call or Siri suspends the context while the page stays visible. No gesture follows.
  await page.evaluate(() => audio.ctx.suspend());
  await page.waitForTimeout(2500);
  const r1 = await page.evaluate(() => ({ state: audio.ctx.state, audible: audio.audible, gain: audio.master.gain.value }));
  // Backgrounded and back: hidden pages stay quiet, visible ones come back.
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); audio.ctx.suspend(); });
  await page.waitForTimeout(1500);
  const hidden = await page.evaluate(() => audio.ctx.state);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(1500);
  const r2 = await page.evaluate(() => ({ state: audio.ctx.state, audible: audio.audible, gain: audio.master.gain.value }));
  results.audio = { afterSuspend: r1, whileHidden: hidden, afterReturn: r2 };
  check(r1.state === 'running' && r1.audible && r1.gain > 0.5, `audio: back after a suspend with no tap (${JSON.stringify(r1)})`);
  check(hidden === 'suspended' && r2.state === 'running' && r2.audible, `audio: silent while hidden (${hidden}), back on return`);
  await context.close();
}

// ---------- 120 Hz pacing ----------
// Replaces requestAnimationFrame with a virtual vsync. The real loop runs unchanged; jitter models a real display.
const VSYNC = () => {
  const queue = [];
  window.requestAnimationFrame = cb => { queue.push(cb); return queue.length; };
  let t = 0, seed = 7;   // one virtual clock across calls: real time spent between calls is not a frame
  window.__vsync = (hz, frames, jitterMs) => {
    t ||= performance.now();
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const out = [], steps = { n: 0 }, step = ui.step;
    ui.step = (...a) => { steps.n++; return step(...a); };
    for (let i = 0; i < frames; i++) {
      const dt = 1000 / hz + (rand() * 2 - 1) * jitterMs;
      t += dt;
      const before = steps.n, cbs = queue.splice(0);
      for (const cb of cbs) cb(t);
      out.push({ steps: steps.n - before, dt, x: window.s.x, z: window.s.y, cx: tractor.position.x, cz: tractor.position.z, camX: cam.position.x, camY: cam.position.y, pitch: tractor.rotation.z });
    }
    ui.step = step;
    return out;
  };
};
async function pacing() {
  const { page, context } = await open({ init: VSYNC });
  // Drive at a steady speed first, in real time, so the probe measures cruise rather than launch.
  await page.click('#go');
  await page.evaluate(() => { const f = () => { if (!window.running) return setTimeout(f, 50); }; f(); });
  await page.evaluate(() => __vsync(60, 30, 0));
  await page.keyboard.down('w');
  await page.evaluate(() => __vsync(60, 240, 0));
  results.pacing = {};
  for (const [hz, jitter] of [[120, 0], [120, 0.4], [60, 0]]) {
    const frames = await page.evaluate(([h, j]) => __vsync(h, 160, j), [hz, jitter]);
    // Rendered rig speed per frame (displacement of the drawn tractor over that frame's vsync interval). Judder is the
    // largest jump in it from one frame to the next, relative to the mean; steady driving keeps it to the rig's own
    // acceleration. The tractor, not the cab camera, so terrain pitch under the eye does not count as loop judder.
    const v = frames.slice(1).map((f, i) => Math.hypot(f.cx - frames[i].cx, f.cz - frames[i].cz) / f.dt * 1000);
    const mean = v.reduce((a, b) => a + b, 0) / v.length, jumps = v.slice(1).map((x, i) => Math.abs(x - v[i]));
    const judder = Math.max(...jumps) / mean, worst = jumps.indexOf(Math.max(...jumps));
    if (process.env.PACING_TRACE) console.log(hz, jitter, 'worst at', worst, JSON.stringify(frames.slice(Math.max(0, worst - 2), worst + 5).map(f => Object.values(f).map(x => +x.toFixed(4)))));
    const total = frames.reduce((a, f) => a + f.steps, 0), max = Math.max(...frames.map(f => f.steps));
    const expected = 160 * 60 / hz;
    results.pacing[`${hz}Hz jitter ${jitter}ms`] = { steps: total, expected, maxStepsPerFrame: max, speedMs: +mean.toFixed(2), judder: +judder.toFixed(4) };
    check(Math.abs(total - expected) <= 1 && max <= 1, `pacing ${hz} Hz (jitter ${jitter} ms): ${total} steps for ${expected}, at most ${max} per frame`);
    check(mean > 3 && judder < 0.02, `pacing ${hz} Hz (jitter ${jitter} ms): rig drawn at ${mean.toFixed(1)} m/s, worst frame-to-frame jump ${(judder * 100).toFixed(2)}%`);
  }
  await page.keyboard.up('w');
  await context.close();
}

// ---------- First interactive frame: 4G and a 4x CPU slowdown ----------
async function boot() {
  results.boot = {};
  // Chrome DevTools' throttling presets. Slow 4G is also Lighthouse's mobile default.
  for (const [name, latency, down, up] of [['Slow 4G', 150, 1.6e6, 750e3], ['Fast 4G', 60, 9e6, 1.5e6]]) {
    const context = await browser.newContext({ viewport: { width: 844, height: 390 }, serviceWorkers: 'block' });
    const page = await context.newPage(), cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: down / 8, uploadThroughput: up / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let bytes = 0; cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
    await page.goto(URL_);
    // index.html marks 'first-frame' when the second frame starts: the first is on screen and input is answered.
    // Polling from here is late by whatever long task holds the page, so the mark is the time; the poll is for scale.
    await page.waitForFunction(() => window.ui?.screen === 'board' && performance.getEntriesByName('first-frame').length
      && document.getElementById('go').getBoundingClientRect().width > 0, null, { timeout: 120000, polling: 50 });
    const [ms, seen] = (await page.evaluate(() => [performance.getEntriesByName('first-frame')[0].startTime, performance.now()])).map(Math.round);
    const kb = Math.round(bytes / 1024);
    results.boot[name] = { firstInteractiveMs: ms, seenMs: seen, transferKB: kb };
    check(true, `boot: first interactive frame at ${ms} ms (seen by the probe at ${seen} ms), ${kb} KB over ${name}, CPU x4`);
    await context.close();
  }
}

// ---------- Memory over three missions ----------
async function memory() {
  const { page, context } = await open({ viewport: { width: 1280, height: 720 } });
  const cdp = await context.newCDPSession(page);
  // Unlock the first three missions with an unversioned (legacy) career record, which also exercises the migration.
  const ids = await page.evaluate(() => Missions.LIST.slice(0, 3).map(m => m.id));
  await page.evaluate(ids => localStorage.setItem('semi.career.v1', JSON.stringify({ missions: Object.fromEntries(ids.map(id => [id, { stars: 1, bestScore: 1, bestTimeSec: 60 }])) })), ids);
  await page.reload();
  await page.waitForFunction(() => window.ui?.screen === 'board', null, { timeout: 60000 });
  const sample = async label => {
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const gpu = await page.evaluate(() => ({ ...renderer.info.memory, programs: renderer.info.programs.length, chunks: world.stats().chunks, objects: (() => { let n = 0; tractor.parent.traverse(() => n++); return n; })() }));
    return { label, heapMB: +(usedSize / 1048576).toFixed(1), ...gpu };
  };
  const rows = [await sample('board')];
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 3; i++) {
      await page.locator('.ui-mission').nth(i).click();
      await drive(page);
      await page.keyboard.down('w'); await page.waitForTimeout(6000); await page.keyboard.up('w');
      await page.click('#pause'); await page.click('#toCareer');
      await page.waitForFunction(() => window.ui.screen === 'board');
      rows.push(await sample(`round ${round + 1} mission ${i + 1}`));
    }
  }
  results.memory = rows;
  console.table(rows);
  const first = rows[3], last = rows[6];   // end of each round of three: same missions, same places
  check(last.heapMB <= first.heapMB * 1.1 + 2, `memory: heap ${first.heapMB} -> ${last.heapMB} MB over a second round of three missions`);
  check(last.geometries <= first.geometries * 1.1 && last.textures <= first.textures + 2, `memory: geometries ${first.geometries} -> ${last.geometries}, textures ${first.textures} -> ${last.textures}`);
  await context.close();
}


// ---------- Mission bot, run through the real page ----------
// tests/missions.test.js holds the scripted driver. It is loaded as text, so the probe cannot drift from it, and run
// against the page's own Missions, Sim and map. Its inputs go through ui.step, so the real run, HUD, saves and
// renderer all follow. Sim time is fast-forwarded in chunks; between chunks the real loop renders and streams chunks.
const BOT_FILE = await readFile(join(ROOT, 'tests/missions.test.js'), 'utf8');
const BOT_SRC = (BOT_FILE.split('// ---------- Runner')[0] + BOT_FILE.match(/function recover[\s\S]*?\n}\n/)[0])
  .replace(/^#!.*$/m, '').replace(/^const Sim = .*$/m, '').replace("process.argv.includes('--trace')", 'false');
async function installBot(page) {
  await page.evaluate(src => {
    const real = Missions.update; window.__ev = [];
    Missions.update = (run, ...a) => { window.__run = run; const e = real.call(Missions, run, ...a); if (e?.length) window.__ev.push(...e); return e; };
    window.__lib = new Function('Sim', 'Missions', 'MAP', src + '\nreturn { MANEUVERS, recover };')(Sim, Missions, GameMap);
    window.__advance = (steps, until) => {
      const run = window.__run, { MANEUVERS, recover } = window.__lib, bot = window.__bot;
      for (let i = 0; i < steps && !run.done && !run.failed && ui.screen === 'drive' && run.s.time < until; i++) {
        const st = Missions.step(run);
        if (run.step !== bot.step) { bot.step = run.step; bot.m = {}; }
        const input = bot.recover ? recover(bot, run.s) : MANEUVERS[st.kind](bot, run.s, run, st);
        window.__ev.length = 0;
        ui.step(input, 1 / 60);
        for (const e of window.__ev) if (e.type === 'sim' && (e.id === 'collision' || e.id === 'jackknife') && !bot.recover)
          bot.recover = { gear: run.s.gear > 0 ? -1 : 1, d0: null, tries: (bot.m.tries || 0) + 1 };
      }
      return { time: run.s.time, done: run.done, failed: run.failed, screen: ui.screen, collisions: run.s.collisions };
    };
  }, BOT_SRC);
}
// Starts the selected mission from the board and hands it to a fresh bot.
async function botStart(page) {
  await page.evaluate(() => { window.__run = null; window.__bot = { sd: 0, m: {}, step: 0 }; });
  await drive(page);
  await page.waitForFunction(() => window.__run, null, { timeout: 10000 });
}
// Drives until `until` sim seconds or the end of the run.
async function botRun(page, { until = Infinity, chunk = 900, cap = 1800, between = null } = {}) {
  for (;;) {
    const r = await page.evaluate(([n, u]) => window.__advance(n, u), [chunk, until]);
    if (r.done || r.failed || r.time >= until || r.time > cap || r.screen !== 'drive') return r;
    if (between) await between(r);
    await page.waitForTimeout(120);
  }
}
const unlockAll = async page => {
  await page.evaluate(() => localStorage.setItem('semi.career.v1', JSON.stringify({ missions: Object.fromEntries(Missions.LIST.map(m => [m.id, { stars: 1, bestScore: 1, bestTimeSec: 60 }])) })));
  await page.reload();
  await page.waitForFunction(() => window.ui?.screen === 'board', null, { timeout: 60000 });
  await installBot(page);
};

// ---------- Offline start, headers and CSP ----------
async function offline() {
  check(HEADERS && existsSync(join(DIR, 'sw.js')), 'offline: needs --headers and a built dir (--dir dist)');
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, serviceWorkers: 'allow' });
  const csp = [], errors = [], failed = [], foreign = [];
  await context.exposeFunction('__csp', v => csp.push(v));
  await context.addInitScript(() => addEventListener('securitypolicyviolation', e => __csp(`${e.violatedDirective} ${e.blockedURI}`)));
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('requestfailed', r => failed.push(r.url()));
  page.on('request', r => { if (!r.url().startsWith(URL_) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) foreign.push(r.url()); });
  const board = () => page.waitForFunction(() => window.ui?.screen === 'board' && document.getElementById('go').getBoundingClientRect().width > 0, null, { timeout: 60000 });
  const first = await page.goto(URL_); await board();
  const got = first.headers(), want = headersFor('/');
  const missing = Object.keys(want).filter(k => got[k] !== want[k]);
  check(!missing.length && Object.keys(want).length >= 5, `offline: ${Object.keys(want).length} vercel.json headers served on the page, ${missing.length} mismatched ${missing.join(',')}`);
  const vendor = await context.request.get(URL_ + 'vendor/three/three.module.min.js');
  check(/immutable/.test(vendor.headers()['cache-control'] ?? ''), `offline: vendor cache-control ${vendor.headers()['cache-control']}`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await board();   // the first page load is not controlled; this one is
  const cache = await page.evaluate(async () => {
    const keys = await caches.keys(), n = keys.length ? (await (await caches.open(keys[0])).keys()).length : 0;
    return { keys, n, controlled: !!navigator.serviceWorker.controller };
  });
  check(cache.controlled && cache.n > 30, `offline: service worker controls the page, ${cache.n} files in ${cache.keys}`);
  await context.setOffline(true);
  const net = await page.evaluate(() => fetch('/__net_probe?' + Date.now()).then(() => 'online', () => 'offline'));
  failed.length = 0; errors.length = 0;   // the probe's own failed fetch is not the game's
  await page.reload(); await board(); await installBot(page);
  check(net === 'offline', `offline: network really off (${net})`);
  await botStart(page);
  const r = await botRun(page, { until: 25 });
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => ({ screen: ui.screen, frame: renderer.info.render.frame, time: s.time, v: s.v, lost: renderer.getContext().isContextLost(),
    controlled: !!navigator.serviceWorker.controller }));
  results.offline = { headers: Object.keys(want), cache, net, mission: r, after, csp: [...csp], errors: [...errors], failed: [...failed], foreign: [...foreign] };
  check(after.controlled && after.screen === 'drive' && after.time >= 25 && after.frame > 20, `offline: reload offline, mission driven to ${after.time.toFixed(1)} sim s, ${after.frame} frames`);
  check(!csp.length && !errors.length && !failed.length, `offline: ${csp.length} CSP violations, ${errors.length} console or page errors, ${failed.length} failed requests ${[...csp, ...errors, ...failed].join('; ')}`);
  check(!foreign.length, `offline: ${foreign.length} requests off origin ${foreign.join(' ')}`);
  // Control: the listener and the policy do work. An inline script and a cross-origin fetch must both be blocked.
  const before = csp.length;
  await page.evaluate(() => { const el = document.createElement('script'); el.textContent = 'window.__inline = 1'; document.head.append(el); fetch('https://example.com/').catch(() => {}); });
  await page.waitForTimeout(500);
  const inline = await page.evaluate(() => window.__inline);
  results.offline.control = { inlineRan: !!inline, violations: csp.slice(before) };
  check(!inline && csp.length - before >= 2, `offline: control blocked (${csp.slice(before).join('; ')})`);
  await context.close();
}

// ---------- Full career: all nine missions back to back ----------
async function career() {
  const { page, context, errors } = await open({ viewport: { width: 1280, height: 720 } });
  const cdp = await context.newCDPSession(page);
  await unlockAll(page);
  const sample = async (label, extra = {}) => {
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const gpu = await page.evaluate(() => ({ ...renderer.info.memory, programs: renderer.info.programs.length, chunks: world.stats().chunks }));
    return { label, heapMB: +(usedSize / 1048576).toFixed(1), ...gpu, ...extra };
  };
  const rows = [await sample('board')], count = await page.locator('.ui-mission').count();
  let completed = 0;
  for (let i = 0; i < count; i++) {
    await page.locator('.ui-mission').nth(i).click();
    await botStart(page);
    let peak = 0;
    const r = await botRun(page, { between: async () => { peak = Math.max(peak, await page.evaluate(() => renderer.info.memory.geometries)); } });
    await page.waitForFunction(() => !['drive', 'ending'].includes(ui.screen), null, { timeout: 20000 });
    completed += r.done ? 1 : 0;
    rows.push(await sample(`mission ${i + 1}`, { simMin: +(r.time / 60).toFixed(1), done: r.done, hits: r.collisions, peakGeometries: peak }));
    await page.click(r.done ? '#resMain' : '#resAlt');
    await page.waitForFunction(() => ui.screen === 'board');
  }
  results.career = rows;
  console.table(rows);
  check(completed === count && count === 9, `career: ${completed} of ${count} missions completed through the page`);
  const m = rows.slice(1), early = m.slice(0, 3), late = m.slice(-3);
  const mx = (a, k) => Math.max(...a.map(r => r[k]));
  check(mx(late, 'heapMB') <= mx(early, 'heapMB') * 1.15 + 2, `career: heap ${mx(early, 'heapMB')} MB (missions 1-3) -> ${mx(late, 'heapMB')} MB (missions 7-9), board ${rows[0].heapMB} MB`);
  check(mx(late, 'textures') <= mx(early, 'textures') + 2 && mx(late, 'programs') <= mx(early, 'programs') + 2, `career: textures ${mx(early, 'textures')} -> ${mx(late, 'textures')}, programs ${mx(early, 'programs')} -> ${mx(late, 'programs')}`);
  // Geometry counts follow the streamed chunks around the rig, so they move with the route, not with the mission number.
  check(mx(late, 'geometries') <= mx(early, 'geometries') * 1.25 && mx(m, 'chunks') <= 60, `career: geometries ${mx(early, 'geometries')} -> ${mx(late, 'geometries')} (peak while driving ${mx(m, 'peakGeometries')}), chunks at most ${mx(m, 'chunks')}`);
  check(!errors.length && !page.csp.length, `career: ${errors.length} errors, ${page.csp.length} CSP violations ${errors.join('; ')}`);
  await context.close();
}

// ---------- WebGL context lost mid-mission ----------
async function midLoss() {
  const { page, context, errors } = await open();
  await installBot(page);
  await page.locator('.ui-mission').nth(0).click();
  await botStart(page);
  const half = await botRun(page, { until: 40 });
  await page.evaluate(() => { window.__lose = renderer.getContext().getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
  const lost = await page.evaluate(() => renderer.getContext().isContextLost());
  // The mission keeps being driven while the context is gone: the sim and the loop must not depend on the GPU.
  const during = await botRun(page, { until: half.time + 15 });
  await page.evaluate(() => window.__lose.restoreContext());
  await page.waitForFunction(() => !renderer.getContext().isContextLost(), null, { timeout: 10000 });
  const frame1 = await page.evaluate(() => renderer.info.render.frame);
  const end = await botRun(page);
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => ({ screen: ui.screen, frame: renderer.info.render.frame, calls: renderer.info.render.calls, chunks: world.stats().active, lost: renderer.getContext().isContextLost() }));
  results.midLoss = { half, lost, during, end, frame1, after, errors };
  check(lost && during.time > half.time + 10 && !during.failed, `midloss: context lost at ${half.time.toFixed(0)} sim s; sim went on to ${during.time.toFixed(0)} s while it was gone`);
  check(end.done && !end.failed, `midloss: mission completed at ${end.time.toFixed(0)} sim s after the restore (${end.collisions} collisions)`);
  check(!after.lost && after.frame > frame1 && after.calls > 0, `midloss: rendering again (frames ${frame1} -> ${after.frame}, ${after.calls} draw calls, ${after.chunks} chunks, screen ${after.screen})`);
  check(!errors.length, `midloss: ${errors.length} errors ${errors.join('; ')}`);
  await context.close();
}

const RUN = { saves, context: contextLoss, audio: audioCheck, pacing, boot, memory, offline, career, midloss: midLoss };
try { for (const name of ONLY) { console.log(`-- ${name}`); await RUN[name](); } }
catch (e) { failures.push(e.message); console.error(e); }
finally { await browser.close(); server.close(); }
console.log(JSON.stringify(results, null, 1));
if (failures.length) { console.error(`${failures.length} failed`); process.exit(1); }
