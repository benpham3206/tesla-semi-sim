#!/usr/bin/env node
// Runtime cost probe: serves the game, plays a scripted shift under several device profiles in headless
// Chromium, and reports frame time, draw calls, triangles, heap, pixel ratio, startup and bytes per camera view.
//
//   node tools/perf-probe.mjs [--dist | --dir <path>] [--seconds 5] [--out <file.json>] [--profiles iphone,desktop]
//
// It is a regression detector, not a device benchmark. See NOTES below, which are also printed and saved.
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { extname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);   // CommonJS resolution honours NODE_PATH, where Playwright is preinstalled
const { chromium, devices } = require('playwright');

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const BUDGET = { draws: 120, triangles: 250_000, desktopP95: 16.7 };
// cpu is a CDP main-thread slowdown. It is a proxy for a slower phone CPU, not a model of any device.
const PROFILES = {
  iphone: { label: 'iPhone 15 landscape', device: 'iPhone 15 landscape', cpu: 4 },
  ipad: { label: 'iPad Pro 11 landscape', device: 'iPad Pro 11 landscape', cpu: 1 },
  galaxy: { label: 'Galaxy S24 landscape', device: 'Galaxy S24 landscape', cpu: 4 },
  desktop: { label: 'Desktop 1440x900', device: null, cpu: 1, desktop: true },
};
const NOTES = [
  'Headless Chromium renders WebGL with SwiftShader, a CPU rasterizer in the GPU process. Its frame times say nothing about Apple, Adreno or Mali GPUs: fill rate, tiling, bandwidth, thermal throttling and driver costs are all different.',
  'Frame ms is the requestAnimationFrame interval, so it cannot go below the 16.7 ms headless vsync. JS ms is time spent inside rAF callbacks on the main thread; it is the finer regression signal.',
  'When JS ms is far below frame ms and long tasks fill the window, the main thread is waiting on SwiftShader raster, so frame ms tracks drawing-buffer pixels more than game code.',
  'CPU throttling slows only the page main thread. SwiftShader raster in the GPU process is not throttled, so throttled profiles show JS cost growth, not phone GPU cost.',
  'Draw calls, triangles, pixel ratio, heap and bytes are device-independent counts. Treat those as trustworthy; treat timings as relative to the same machine and baseline.',
  'Draws and triangles are the worst frame in each window. They depend on where the truck is, and the game caps a frame step at 250 ms, so slow profiles drive less far and see a different part of the route.',
  'Bytes come from a local uncompressed server. A static host that compresses responses sends fewer bytes.',
];

function parseArgs(argv) {
  const opts = { dir: ROOT, seconds: 5, out: join(tmpdir(), 'tesla-semi-perf-probe.json'), profiles: Object.keys(PROFILES) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--dist') opts.dir = join(ROOT, 'dist');
    else if (a === '--dir') opts.dir = resolve(next());
    else if (a === '--seconds') opts.seconds = Number(next());
    else if (a === '--out') opts.out = resolve(next());
    else if (a === '--profiles') opts.profiles = next().split(',');
    else throw new Error(`Unknown argument ${a}. Usage: node tools/perf-probe.mjs [--dist | --dir <path>] [--seconds N] [--out file.json] [--profiles ${Object.keys(PROFILES)}]`);
  }
  if (!existsSync(join(opts.dir, 'index.html'))) throw new Error(`No index.html in ${opts.dir}. For --dist, run scripts/run-hook.sh build first.`);
  if (!(opts.seconds > 0)) throw new Error('--seconds must be a positive number');
  for (const p of opts.profiles) if (!PROFILES[p]) throw new Error(`Unknown profile ${p}; choose from ${Object.keys(PROFILES)}`);
  return opts;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css', '.wasm': 'application/wasm' };
function serve(dir) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = resolve(dir, '.' + (path.endsWith('/') ? path + 'index.html' : path));
    if (file !== dir && !file.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server)));
}

// Runs in the page before any game script. Wraps requestAnimationFrame so every frame records its timestamp,
// main-thread callback time, camera view and renderer counts, without changing what the game does.
function instrument() {
  const probe = window.__probe = { frames: [], longTasks: [], firstInteractive: null };
  const findRenderer = () => { try { return window.renderer ?? (typeof renderer !== 'undefined' ? renderer : null); } catch { return null; } };
  const startVisible = () => [...document.querySelectorAll('#go, [data-start]')].some(el => el.checkVisibility?.() ?? el.offsetParent);
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(ts => {
    const t0 = performance.now();
    try { cb(ts); } finally {
      const work = performance.now() - t0, r = findRenderer(), last = probe.frames.at(-1);
      if (last && last.ts === ts) last.work += work;
      else probe.frames.push({ ts, work, view: document.body?.dataset.view || '',
        calls: r?.info.render.calls ?? null, triangles: r?.info.render.triangles ?? null, pr: r?.getPixelRatio?.() ?? null,
        buffer: r ? `${r.domElement.width}x${r.domElement.height}` : null });
      if (probe.firstInteractive === null && r?.info.render.frame > 0 && startVisible()) probe.firstInteractive = ts;
    }
  });
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) probe.longTasks.push({ start: e.startTime, duration: e.duration }); })
      .observe({ type: 'longtask', buffered: true });
  } catch {}
}

const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)] : null;
const round = (x, d = 1) => x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d;
const max = xs => { const v = xs.filter(x => x !== null); return v.length ? Math.max(...v) : null; };

// One scripted driving cycle: accelerate, steer both ways while moving, then brake. Repeats until the window ends.
const PATTERN = [[0, 'down', 'ArrowUp'], [500, 'down', 'ArrowLeft'], [1500, 'up', 'ArrowLeft'], [1500, 'down', 'ArrowRight'],
  [2500, 'up', 'ArrowRight'], [2500, 'up', 'ArrowUp'], [2500, 'down', 'ArrowDown'], [3500, 'up', 'ArrowDown']];
const CYCLE_MS = 4000;
async function drive(page, ms) {
  const t0 = Date.now();
  for (let cycle = 0; cycle * CYCLE_MS < ms; cycle++) {
    for (const [at, dir, key] of PATTERN) {
      const due = cycle * CYCLE_MS + at;
      if (due >= ms) break;
      await delay(Math.max(0, t0 + due - Date.now()));
      await page.keyboard[dir](key);
    }
  }
  await delay(Math.max(0, t0 + ms - Date.now()));
  for (const key of ['ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown']) await page.keyboard.up(key);
}

async function startShift(page) {
  for (const selector of ['#go', '[data-start]']) {
    const el = page.locator(selector).filter({ visible: true }).first();
    if (await el.count()) { await el.click(); return selector; }
  }
  throw new Error('No visible start control (#go or [data-start]) found');
}

async function probeProfile(browser, url, key, seconds) {
  const prof = PROFILES[key];
  const { defaultBrowserType, ...device } = prof.device ? devices[prof.device] : {};
  const context = await browser.newContext(prof.device ? device : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(instrument);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: prof.cpu });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__probe.firstInteractive !== null, null, { timeout: 60_000 });

  const load = await page.evaluate(() => {
    const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
    const canvas = document.querySelector('canvas');   // the same context type returns the game's own context
    const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl'), ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return { firstInteractiveMs: window.__probe.firstInteractive, transferBytes: entries.reduce((n, e) => n + (e.transferSize || 0), 0),
      requests: entries.length, gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) ?? 'no WebGL' };
  });
  const startedWith = await startShift(page);
  await page.waitForFunction(() => document.body.dataset.view && document.body.dataset.view !== 'orbit', null, { timeout: 10_000 })
    .catch(() => {});

  // Measure each camera view, pressing C until a view repeats, so views added later are covered too.
  const windows = [], seen = new Set();
  for (let i = 0; i < 8; i++) {
    const view = await page.evaluate(() => document.body.dataset.view || '');
    if (seen.has(view)) break;
    seen.add(view);
    const start = await page.evaluate(() => performance.now());
    await drive(page, seconds * 1000);
    const end = await page.evaluate(() => performance.now());
    const heap = await cdp.send('Runtime.getHeapUsage');
    windows.push({ view, start, end, heapMB: heap.usedSize / 2 ** 20 });
    await page.keyboard.press('c');
    await page.waitForFunction(v => document.body.dataset.view !== v, view, { timeout: 3000 }).catch(() => {});
  }

  const { frames, longTasks } = await page.evaluate(() => window.__probe);
  await context.close();
  const views = windows.map(w => {
    const idx = frames.map((f, i) => i).filter(i => i > 0 && frames[i].ts >= w.start && frames[i].ts <= w.end);
    const deltas = idx.map(i => frames[i].ts - frames[i - 1].ts).sort((a, b) => a - b);
    const work = idx.map(i => frames[i].work).sort((a, b) => a - b);
    const tasks = longTasks.filter(t => t.start >= w.start && t.start <= w.end);
    const fr = idx.map(i => frames[i]);
    const row = { view: w.view, frames: idx.length,
      frameMs: { median: round(pct(deltas, 50)), p95: round(pct(deltas, 95)), p99: round(pct(deltas, 99)) },
      jsMs: { median: round(pct(work, 50), 2), p95: round(pct(work, 95), 2) },
      longTasks: { count: tasks.length, totalMs: round(tasks.reduce((n, t) => n + t.duration, 0), 0) },
      draws: max(fr.map(f => f.calls)), triangles: max(fr.map(f => f.triangles)), pixelRatio: fr.at(-1)?.pr ?? null, buffer: fr.at(-1)?.buffer ?? null, heapMB: round(w.heapMB) };
    row.breaches = [
      row.draws > BUDGET.draws && `draws ${row.draws} > ${BUDGET.draws}`,
      row.triangles > BUDGET.triangles && `triangles ${row.triangles} > ${BUDGET.triangles}`,
      prof.desktop && row.frameMs.p95 > BUDGET.desktopP95 && `p95 ${row.frameMs.p95} ms > ${BUDGET.desktopP95} ms`,
      row.draws === null && 'renderer not readable',
    ].filter(Boolean);
    return row;
  });
  return { profile: prof.label, cpuThrottle: prof.cpu, startedWith, ...load, firstInteractiveMs: round(load.firstInteractiveMs, 0), errors, views };
}

function table(results) {
  const head = ['profile', 'cpu', 'view', 'frames', 'frame med/p95/p99 ms', 'js med/p95 ms', 'long tasks', 'max draws', 'max tris', 'px ratio', 'buffer px', 'heap MB', 'breaches'];
  const rows = results.flatMap(r => r.views.map(v => [r.profile, r.cpuThrottle + 'x', v.view, v.frames,
    `${v.frameMs.median}/${v.frameMs.p95}/${v.frameMs.p99}`, `${v.jsMs.median}/${v.jsMs.p95}`,
    `${v.longTasks.count} (${v.longTasks.totalMs} ms)`, v.draws, v.triangles, v.pixelRatio, v.buffer, v.heapMB, v.breaches.join('; ') || 'ok']));
  const width = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = r => r.map((c, i) => String(c).padEnd(width[i])).join('  ').trimEnd();
  const load = results.map(r => `${r.profile}: first interactive frame ${r.firstInteractiveMs} ms, ${(r.transferBytes / 1024).toFixed(0)} KiB in ${r.requests} requests, started with ${r.startedWith}${r.errors.length ? `, page errors: ${r.errors.join(' | ')}` : ''}`);
  return [line(head), ...rows.map(line), '', ...load].join('\n');
}

let opts;
try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
const server = await serve(opts.dir);
const url = `http://127.0.0.1:${server.address().port}/index.html?debug=1`;
const loadBefore = loadavg()[0];
const browser = await chromium.launch();   // no tracing, video or screenshots are started, so none of them cost CPU
try {
  const results = [];
  for (const key of opts.profiles) {
    process.stderr.write(`probing ${PROFILES[key].label}...\n`);
    results.push(await probeProfile(browser, url, key, opts.seconds));
  }
  // SwiftShader rasterizes on the CPU, so other load on the machine inflates every timing. Record it with the numbers.
  // Only the load before launch decides the warning: the probe's own Chromium keeps two or three cores busy.
  const host = { cpus: availableParallelism(), load1Before: round(loadBefore, 2), load1After: round(loadavg()[0], 2) };
  const busy = host.load1Before > host.cpus * 0.75;
  const report = { date: new Date().toISOString(), served: relative(ROOT, opts.dir) || '.', secondsPerView: opts.seconds, chromium: browser.version(),
    gpu: results[0]?.gpu, host, timingsTrustworthy: !busy, budget: BUDGET, notes: NOTES, results };
  await writeFile(opts.out, JSON.stringify(report, null, 2) + '\n');
  console.log(`${table(results)}\n\nRenderer: ${report.gpu}, Chromium ${report.chromium}. Budgets: ${BUDGET.draws} draws, ${BUDGET.triangles} triangles, desktop p95 ${BUDGET.desktopP95} ms.`);
  console.log(`Host: ${host.cpus} CPUs, 1-minute load ${host.load1Before} before and ${host.load1After} after.${busy
    ? ' WARNING: the machine was busy, so timings are inflated by contention. Compare counts only, or rerun on an idle machine.' : ''}`);
  console.log(NOTES.map(n => `- ${n}`).join('\n'));
  console.log(`\nJSON: ${opts.out}`);
} finally {
  await browser.close();
  server.close();
}
