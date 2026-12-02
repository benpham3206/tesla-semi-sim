'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { mkdtemp, writeFile, rm, readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { extname, join, resolve, sep } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

// ES modules do not load from file://, so the local check serves the repository the way a static host would.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
async function serve(root) {
  const server = createServer(async (req, res) => {
    const file = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    try {
      if (!file.startsWith(root + sep)) throw new Error('outside root');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function main() {
  const binary = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
  assert(binary, 'Install Chrome or set CHROME_BIN to run the cockpit check.');
  assert.equal(typeof WebSocket, 'function', 'The cockpit check needs Node 22 or newer.');
  const output = await mkdtemp(join(tmpdir(), 'semi-cockpit-'));
  const profile = join(output, 'profile');
  const chrome = spawn(binary, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--mute-audio', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let socket, server;
  try {
    const port = await new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(new Error('Chrome did not start within 15 seconds.')), 15000);
      let text = '';
      chrome.once('error', error => { clearTimeout(timer); reject(error); });
      chrome.stderr.on('data', chunk => {
        text += chunk;
        const match = text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);
        if (match) { clearTimeout(timer); accept(match[1]); }
      });
    });
    const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then(r => r.json());
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, 'open');
    let sequence = 0;
    const pending = new Map(), errors = [], network = [];
    socket.addEventListener('message', event => {
      const data = JSON.parse(event.data);
      if (data.id) {
        const request = pending.get(data.id);
        if (!request) return;
        pending.delete(data.id); clearTimeout(request.timer);
        if (data.error) request.reject(new Error(JSON.stringify(data.error)));
        else request.accept(data.result);
      } else if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.text);
      else if (data.method === 'Network.requestWillBeSent') network.push(data.params.request.url);
    });
    function call(method, params = {}) {
      return new Promise((accept, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
        pending.set(id, { accept, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    async function js(expression) {
      const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    async function until(expression) {
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        if (await js(expression)) return;
        await delay(80);
      }
      assert.fail(`Condition did not become true: ${expression}`);
    }
    const size = (width, height) => call('Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: false });
    async function shot(name) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
    }
    const key = (type, value) => call('Input.dispatchKeyEvent', { type, key: value, code: `Key${value.toUpperCase()}` });
    async function tap(id) {
      const point = await js(`(() => {
        const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }

    await call('Runtime.enable');
    await call('Network.enable');
    await call('Page.enable');
    await size(844, 390);
    await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    server = process.argv[2] ? null : await serve(resolve(__dirname, '..'));
    const gameUrl = process.argv[2] || `http://127.0.0.1:${server.address().port}/`;
    await call('Page.navigate', { url: gameUrl });
    await until("typeof s !== 'undefined' && s !== null && typeof renderer !== 'undefined'");
    // The cab screens are WebGL planes: project their corners to CSS pixels.
    await js(`window.screenRects = () => cabInt.screens.map(m => {
      const { width: w, height: h } = m.geometry.parameters, V = m.position.constructor;
      m.updateWorldMatrix(true, false);
      const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => m.localToWorld(new V(x, y, 0)).project(cam));
      const xs = pts.map(p => (p.x + 1) / 2 * innerWidth), ys = pts.map(p => (1 - p.y) / 2 * innerHeight);
      return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    })`);
    await until("ui.screen === 'board' && $('go').getBoundingClientRect().width > 0");
    const shown = await js("document.body.innerText.split('Fan-made. Not affiliated with or endorsed by Tesla, Inc.').join('')");
    assert(!/tesla/i.test(shown), 'The game must not show Tesla text beyond the disclaimer.');
    await js("$('creditsOpen').click()");
    await until("$('credits').open && /OpenStreetMap/.test($('credits').innerText) && /klankbeeld/.test($('credits').innerText)");
    await js("$('creditsClose').click()");
    await until("!$('credits').open");
    await key('keyDown', 'w');
    await key('keyUp', 'w');
    assert(await js('audio.ctx === null'), 'Sound must not initialize before Start shift.');
    await tap('go');
    await until("running && lastView === 'Cab' && audio.ctx?.state === 'running'");
    // Observe the native stream after the mute gain, independent of Chrome's muted output.
    await js(`window.audioRms = (() => {
      const meter = audio.ctx.createAnalyser(), samples = new Float32Array(meter.fftSize);
      audio.master.connect(meter);
      return () => {
        meter.getFloatTimeDomainData(samples);
        return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      };
    })()`);
    await until('audioRms() > .0005');
    await shot('cockpit-844');
    assert.equal(await js('lastView'), 'Cab', 'A new shift must start in the inside POV.');
    assert.equal(await js("ui.screen"), 'drive', 'Drive starts the mission.');
    assert(await js('cabInt.group.visible && cabInt.screens.length === 2'), 'Cab has two screens.');
    // The board starts the real first mission: the rig spawns on its start slot, the HUD shows the objective,
    // the cab nav reads the mission route, and the parked Semis world.js draws are the ones that collide.
    assert(await js(`(() => { const sl = GameMap.slots.find(x => x.id === 'validation-start');
      return Math.hypot(s.x - sl.x, s.y - sl.y) < 2; })()`), 'Mission 1 spawns at its start slot.');
    await until(`(() => { const n = navFeed(), o = $('obj').textContent;
      return n.route?.length > 1 && n.target && n.dest && o.includes(n.dest.slice(0, 12)); })()`);
    assert(await js(`world.obstacles === Missions.world(GameMap).parked && world.obstacles.length > 0`),
      'Parked Semis must be drawn from the collision world.');

    // A right turn turns the wheel clockwise as the driver sees it: negative about the normal facing the driver.
    await key('keyDown', 'd');
    await until('input.steer > 0.15 && cabInt.spin.rotation.z < -0.05');
    await key('keyUp', 'd');
    await key('keyDown', 'w');
    await until('s.v > 4 && s.power > 0');
    await key('keyUp', 'w');
    await until('s.power < -1000');
    await shot('regen-844');
    await key('keyDown', 's');
    await until('Math.abs(s.v) < 0.05');
    await key('keyUp', 's');

    await key('keyDown', 'm');
    await key('keyUp', 'm');
    await until(`$('snd').getAttribute('aria-pressed') === 'false' && audioRms() < .00005`);
    await tap('snd');
    await until(`$('snd').getAttribute('aria-pressed') === 'true' && audioRms() > .0005`);
    await js(`Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));`);
    await until('!audio.audible && audioRms() < .00005');
    await js('audio.ctx.suspend()');
    await js(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));`);
    await until("audio.ctx.state === 'running' && audioRms() > .0005");
    await js('audio.ctx.close()');
    await tap('cam');
    await until("audio.ctx.state === 'running' && audio.audible && lastView === 'Top'");
    await tap('cam');
    await tap('cam');
    await until("lastView === 'Cab'");

    await js("document.getElementById('gear').click()");
    await until("s.gear < 0 && lastView === 'Top'");
    assert(await js('!cabInt.group.visible'), 'The cab must not cover the reverse docking view.');
    await shot('reverse-top');
    await js("document.getElementById('gear').click()");
    await until("s.gear > 0 && lastView === 'Cab'");
    for (const view of ['Top', 'Chase', 'Cab']) {
      await js("document.getElementById('cam').click()");
      await until(`lastView === '${view}'`);
    }
    await js("document.getElementById('cam').focus()");
    await key('keyDown', 'w');
    assert(await js("keys.has('w')"), 'A focused camera button must not block driving keys.');
    await key('keyUp', 'w');
    await js('document.activeElement.blur()');
    await key('keyDown', 'p');
    await key('keyUp', 'p');
    await until("ui.screen === 'pause' && !running");
    await js("$('resume').click()");
    await until("ui.screen === 'drive' && running && lastView === 'Cab'");
    assert(await js(`(() => { dispatchEvent(new Event('pagehide'));
      const r = Missions.restore(localStorage.getItem('semi.run.v1'), GameMap);
      return Missions.result(r).id === 'validation' && Math.hypot(r.s.x - s.x, r.s.y - s.y) < 1; })()`),
      'Leaving the page saves the run in progress where it stands.');

    const pads = await js(`['steer', 'accel'].map((id, i) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return {id: i + 1, x: r.left + r.width * (i ? .5 : .72), y: r.top + r.height * .3};
    })`);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pads[0]] });
    const heldSteer = await js('touch.steer');
    const stray = await js(`(() => {
      const r = document.getElementById('steer').getBoundingClientRect();
      return {id: 4, x: r.left + 12, y: r.top + r.height / 2};
    })()`);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pads[0], stray] });
    assert.equal(await js('touch.steer'), heldSteer, 'A second finger must not take over a held pad.');
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [stray] });
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pads });
    await until('input.steer > .2 && input.throttle > .5');
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pads[1]] });
    await until('input.steer > .2 && input.throttle === 0');
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await until('touch.steer === null && input.steer === 0');
    await key('keyDown', 's');
    await until('Math.abs(s.v) < .05');
    await key('keyUp', 's');

    for (const [width, height] of [[667, 375], [780, 360], [915, 412], [1024, 768], [1180, 820], [1440, 900]]) {
      await size(width, height);
      await delay(160);
      const fits = await js(`[...screenRects(), ...['steer', 'brake', 'accel', 'gear'].map(id => $(id).getBoundingClientRect())].every(r =>
        r.right - r.left >= 44 && r.bottom - r.top >= 44 && r.left >= -1 && r.top >= -1 &&
          r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1)`);
      assert(fits, `Screens and controls must fit at ${width}×${height}: ${JSON.stringify(await js(`[...screenRects(), ...["steer", "brake", "accel", "gear"].map(id => $(id).getBoundingClientRect())].map(r => [r.left, r.top, r.right, r.bottom].map(Math.round))`))}`);
      const separate = await js(`screenRects().every(a => {
        return ['steer', 'brake', 'accel', 'gear'].every(id => {
          const b = document.getElementById(id).getBoundingClientRect();
          return a.right + 8 <= b.left || a.left >= b.right + 8 || a.bottom + 8 <= b.top || a.top >= b.bottom + 8;   // no near-tangents
        });
      })`);
      assert(separate, `Touch controls must stay at least 8 px clear of an instrument screen at ${width}×${height}.`);
      await shot(`cockpit-${width}`);
    }
    await size(844, 390);
    const held = await js(`(() => {
      const r = document.getElementById('accel').getBoundingClientRect();
      return {id: 3, x: r.left + r.width / 2, y: r.top + r.height / 3};
    })()`);
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [held] });
    await until('input.throttle > .5');
    await size(390, 844);
    await until("getComputedStyle(document.getElementById('rotate')).display !== 'none'");
    const time = await js('s.time');
    await delay(200);
    assert.equal(await js('s.time'), time, 'The mission pauses in portrait.');
    assert.equal(await js('input.throttle'), 0, 'Rotation must release a held accelerator.');
    assert(await js('!audio.audible'), 'Rotation must silence the cab.');
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await shot('portrait');
    assert.deepEqual(errors, [], 'The browser must not throw.');
    assert(!network.some(url => /^https?:/.test(url) && new URL(url).origin !== new URL(gameUrl).origin),
      'The game must not load external resources.');
    console.log('PASS: career board, credits, no Tesla text, inside POV, WebGL cab screens and wheel sign, pause, lift-off regen, sound activation/mute/recovery, driving, reverse, two-thumb input, phone/tablet layouts, portrait pause/input release, no external assets.');
    console.log(`Screenshots: ${output}`);
  } finally {
    socket?.close();
    server?.close();
    if (chrome.exitCode === null) {
      chrome.kill('SIGTERM');
      await Promise.race([once(chrome, 'exit'), delay(3000)]);
      if (chrome.exitCode === null) { chrome.kill('SIGKILL'); await once(chrome, 'exit'); }
    }
    await rm(profile, { recursive: true, force: true });
    console.log(`Browser evidence: ${output}`);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
