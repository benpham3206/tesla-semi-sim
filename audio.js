// Sound for the Semi. Two layers meet here:
// - licensed road, wind, air and coupling recordings (assets/audio, credits in CREDITS.md), looped with
//   Web Audio loopStart/loopEnd so they never click; and
// - the three electric motors, synthesized from the vehicle model because no recording can track wheel speed.
// The graph is built against any BaseAudioContext, so tools can render the same mix offline.
//
// Small-speaker rule (iPhone, iPad and MacBook speakers barely move air below 150-300 Hz): the cab's
// low road rumble is re-voiced. A soft clipper adds its harmonics in 150-700 Hz, so the ear still hears the bass.

const KMH = 3.6;
const TOP = 29;                 // m/s, where wind reaches full level (about 65 mph)
const BASE = 'assets/audio/';
// Motor rotation per km/h. Orders of shaft rotation, with the 31-tooth gear mesh strongest (from the owner's clips).
const MOTORS = [{ hz: 1.34 }, { hz: 2.06, fade: [55, 70] }];  // cruise motor; torque motors decouple above ~65 km/h
const ORDERS = { 3: -6, 6: -10, 18: -14, 31: 0, 54: -18, 62: -26 };
const DETUNE = [-9, 2, 12];     // cents: three motors at slightly different loads beat against each other
const GLIDE = 0.07;             // s, time constant for every continuously driven parameter
const VIEW_TAU = 0.4 / 3;       // s, a camera crossfade is 95% done in 0.4 s
const TRIM = 0.62;              // pre-master gain, set from offline renders to land near -16 LUFS
const LOOPS = ['int_road_50kmh', 'int_road_90kmh', 'int_road_coarse', 'int_gravel', 'int_wind',
  'ext_truck_roadside', 'ext_gravel', 'ext_wind'];
const SHOTS = ['air_brake_release', 'air_parkbrake_set', 'mech_coupling_clunk', 'mech_dock_thud',
  'mech_bump_thump_int', 'ext_joint_thump'];
// Recorded cues name a file; synthesized cues are a pitch sweep on noise or a bell partial.
const CUES = {
  shift: { noise: [980, 360], len: 0.07, level: 0.18 },
  impact: { noise: [530, 130], len: 0.24, level: 0.5 },
  hiss: { noise: [3600, 2400], len: 0.35, level: 0.05 },
  air: { file: 'air_brake_release', level: 0.9, noise: [2050, 710], len: 0.21 },
  park: { file: 'air_parkbrake_set', level: 0.8, noise: [2400, 900], len: 0.3 },
  coupled: { file: 'mech_coupling_clunk', level: 1, noise: [920, 175], len: 0.24, buzz: 40 },
  uncoupled: { file: 'air_parkbrake_set', level: 0.8, noise: [2400, 900], len: 0.3 },
  dock: { file: 'mech_dock_thud', level: 0.7, noise: [400, 120], len: 0.2, buzz: 25 },
  bump: { file: 'mech_bump_thump_int', out: 'ext_joint_thump', level: 0.8, noise: [300, 90], len: 0.15 },
  section: { bell: [784, 1175], len: 0.5, level: 0.12 },
  star1: { bell: [880], len: 0.45, level: 0.13, buzz: 20 },
  star2: { bell: [1109], len: 0.45, level: 0.13, buzz: 20 },
  star3: { bell: [1319, 1760], len: 0.7, level: 0.14, buzz: [20, 40, 30] },
  pay: { bell: [2637], len: 0.06, level: 0.06 },
  reverse: { bell: [1000], len: 0.22, level: 0.05 },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let decoded = null;   // one fetch and decode per page; AudioBuffers are reusable across contexts
export function loadBuffers(ctx, base = BASE) {
  return decoded ??= Promise.all([...LOOPS, ...SHOTS].map(name =>
    fetch(base + name + '.m4a').then(r => r.arrayBuffer()).then(data => ctx.decodeAudioData(data))
      .then(buffer => [name, buffer], () => [name, null])))
    .then(async pairs => {
      const loops = await fetch(base + 'loops.json').then(r => r.json()).catch(() => ({}));
      return { buffers: Object.fromEntries(pairs), loops };
    });
}

// The mix graph. set() schedules every parameter at an explicit time, so it serves live play and offline renders.
export function buildEngine(c, P) {
  const node = (make, props, ...to) => {
    const n = make.call(c);
    for (const [k, v] of Object.entries(props)) if (n[k] instanceof AudioParam) n[k].value = v; else n[k] = v;
    for (const t of to) n.connect(t);
    return n;
  };
  const gain = (v, ...to) => node(c.createGain, { gain: v }, ...to);
  const filter = (type, frequency, Q, ...to) => node(c.createBiquadFilter, { type, frequency, Q }, ...to);

  // Master: trim -> compressor -> limiter -> master (mute) -> out. The cockpit check taps master.
  const master = gain(0, c.destination);
  const limiter = node(c.createDynamicsCompressor, { threshold: -2, knee: 0, ratio: 20, attack: 0.001, release: 0.08 }, master);
  const comp = node(c.createDynamicsCompressor, { threshold: -14, knee: 10, ratio: 4, attack: 0.004, release: 0.25 }, limiter);
  const trim = gain(TRIM, comp);
  const inMix = gain(0.47, trim), outMix = gain(0, trim), sfx = gain(1, trim);

  // Inside: cab glass rolls off the top; a gentle 300 Hz lift and the exciter carry the rumble to small speakers.
  const inSub = filter('lowshelf', 110, 0, inMix); inSub.gain.value = -4;   // keep a modest sub layer for headphones
  const inBus = filter('peaking', 450, 0.8, inSub); inBus.gain.value = 4;
  const exciterOut = gain(0.8, inBus);
  const exciterBand = filter('bandpass', 520, 0.7, exciterOut);
  const shaper = node(c.createWaveShaper, { curve: softClip(), oversample: '2x' }, exciterBand);
  const exciterDrive = gain(6, shaper);
  const exciterIn = filter('lowpass', 200, 0.7, exciterDrive);
  const inRoad = gain(1, inBus, exciterIn);
  // Outside: brighter tyre roar, distance low-pass, full whine.
  const outDist = filter('lowpass', 9000, 0.5, outMix);
  // The roadside recording is bass-heavy; the measured outside pass carries most energy in 250-2000 Hz.
  const outShelf = filter('lowshelf', 200, 0, outDist); outShelf.gain.value = -6;
  const outBus = filter('peaking', 550, 0.7, outShelf); outBus.gain.value = 6;

  // Motors: one PeriodicWave carries every order, so each voice is a single oscillator.
  const top = Math.max(...Object.keys(ORDERS)) + 1, real = new Float32Array(top), imag = new Float32Array(top);
  for (const [n, db] of Object.entries(ORDERS)) imag[n] = 10 ** (db / 20);
  const wave = c.createPeriodicWave(real, imag);
  const whine = gain(1);
  const whineIn = gain(0.02, filter('lowpass', 2500, 0.7, inBus));   // about 18 dB under the cab's road bed
  const regenTilt = filter('highshelf', 2500, 0, outBus);
  // Outside, the orders above ~1.6 kHz read as harsh on laptop speakers (the owner heard it as treble-forward), so a
  // gentle low-pass keeps the whine's pitch and takes its edge off.
  const whineSoft = filter('lowpass', 1600, 0.5, regenTilt);
  const whineOut = gain(0.12, whineSoft);
  whine.connect(whineIn); whine.connect(whineOut);
  const motors = MOTORS.map(m => {
    const level = gain(0, whine);
    const voices = DETUNE.map(cents => {
      const o = node(c.createOscillator, { detune: cents }, level);
      o.setPeriodicWave(wave); o.frequency.value = 1; o.start();
      return o;
    });
    return { ...m, level, voices };
  });

  // Noise floor (cabin HVAC, outside air): always present, so the mix is never dead silent before files decode.
  const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), ch = noise.getChannelData(0);
  for (let i = 0, b = 0; i < ch.length; i++) ch[i] = b = 0.97 * b + 0.03 * (2 * Math.random() - 1) * 8;
  const hvac = node(c.createBufferSource, { buffer: noise, loop: true }, filter('bandpass', 700, 0.6, gain(0.03, inBus), gain(0.02, outBus)));
  hvac.start();

  const beds = {};   // name -> {src, level}, filled by attach()
  const bedTarget = { int_road_50kmh: inRoad, int_road_90kmh: inRoad, int_road_coarse: inRoad, int_gravel: inRoad,
    int_wind: null, ext_truck_roadside: null, ext_gravel: null, ext_wind: null };
  const windIn = filter('lowpass', 600, 0.6, inBus), windOut = filter('lowpass', 900, 0.6, outBus);
  Object.assign(bedTarget, { int_wind: windIn, ext_truck_roadside: outBus, ext_gravel: outBus, ext_wind: windOut });
  let files = {};

  const engine = {
    master, sfx, noise, files,
    attach({ buffers, loops }) {
      files = engine.files = buffers;
      for (const name of LOOPS) {
        const buffer = buffers[name];
        if (!buffer || beds[name]) continue;
        const meta = loops[name] || {}, level = gain(0, bedTarget[name]);
        const src = node(c.createBufferSource, { buffer, loop: true }, level);
        if (meta.loopEndSample) { src.loopStart = meta.loopStartSample / meta.sampleRate; src.loopEnd = meta.loopEndSample / meta.sampleRate; }
        src.start(0, (src.loopStart || 0) + Math.random() * 2);   // random phase: no two shifts start alike
        beds[name] = { src, level };
      }
    },
    // state: sim.js state; command: pedals; view: camera name; t: context time; cam: {dist m, vr m/s toward camera}
    set(state, command, view, t, cam) {
      const aim = (param, value, tau = GLIDE) => param.setTargetAtTime(value, t, tau);
      const v = Math.abs(state.v), kmh = v * KMH, moving = clamp(v / 1.5, 0, 1);
      const inside = view === 'Cab';
      aim(inMix.gain, inside ? 0.47 : 0, VIEW_TAU);
      aim(outMix.gain, inside ? 0 : 1.95, VIEW_TAU);
      // Outside: distance and Doppler from the camera. Inside the listener rides with the motors.
      const dist = inside ? 0 : cam?.dist ?? (view === 'Top' ? 30 : 14);
      const doppler = inside ? 1 : 343 / (343 - clamp(cam?.vr ?? 0, -60, 60));
      aim(outDist.frequency, 12000 / (1 + dist / 25));
      const near = 14 / Math.max(dist, 8);

      // Motors: torque (drive or regen) sets the level; a coasting motor still sings softly.
      const force = Math.max(0, state.drive || 0) + Math.max(0, state.regen || 0);
      const load = Math.sqrt(clamp(force / (P.maxDriveForce || 70e3), 0, 1));
      const regen = (state.regen || 0) > (state.drive || 0) ? load : 0;
      for (const m of motors) {
        const f = Math.max(m.hz * kmh, 0.5) * doppler;
        for (const o of m.voices) aim(o.frequency, f, 0.04);
        const fade = m.fade ? clamp((m.fade[1] - kmh) / (m.fade[1] - m.fade[0]), 0, 1) : 1;
        aim(m.level.gain, moving * fade * (0.08 + 0.32 * load) * clamp(kmh / 12, 0.25, 1));
      }
      aim(regenTilt.gain, 2 * regen);
      aim(whineOut.gain, 0.12 * Math.min(near, 1.5));

      // Road: two speed recordings crossfade, each pitched toward its true speed; the surface picks the texture.
      const surface = state.offRoad ? 'gravel' : state.surface === 'concrete' || state.surface === 'paved' ? 'coarse' : 'asphalt';
      const roll = clamp(kmh / 70, 0, 1.4) ** 0.8 * moving, hi = clamp((kmh - 50) / 40, 0, 1);
      const bed = (name, level, rate) => { const b = beds[name]; if (!b) return; aim(b.level.gain, level); if (rate) aim(b.src.playbackRate, rate); };
      const smooth = surface === 'asphalt' ? 1 : surface === 'coarse' ? 0.45 : 0.2;
      bed('int_road_50kmh', roll * smooth * (1 - hi), clamp(kmh / 50, 0.7, 1.25));
      bed('int_road_90kmh', roll * smooth * hi, clamp(kmh / 90, 0.7, 1.2));
      bed('int_road_coarse', roll * (surface === 'coarse' ? 0.9 : 0), clamp(kmh / 60, 0.7, 1.25));
      bed('int_gravel', roll * (surface === 'gravel' ? 1.1 : 0), clamp(kmh / 40, 0.7, 1.3));
      bed('ext_truck_roadside', roll * near * (surface === 'gravel' ? 0.5 : 0.9), clamp(kmh / 80, 0.6, 1.3) * doppler);
      bed('ext_gravel', roll * near * (surface === 'gravel' ? 1 : 0), clamp(kmh / 40, 0.7, 1.3) * doppler);
      const wind = (v / TOP) ** 2;
      bed('int_wind', 0.5 * wind, 0.8 + 0.4 * clamp(v / TOP, 0, 1));
      bed('ext_wind', 0.7 * wind * near, 0.8 + 0.4 * clamp(v / TOP, 0, 1));
      aim(windIn.frequency, 500 + 2500 * clamp(v / TOP, 0, 1.2));
      aim(windOut.frequency, 800 + 5000 * clamp(v / TOP, 0, 1.2));
    },
    // One-shot at time t: a recording when decoded, else its synthesized stand-in.
    shot(kind, t, view) {
      const cue = CUES[kind];
      if (!cue) return;
      const buffer = files[view !== 'Cab' && cue.out || cue.file];
      const amp = gain(0, sfx), parts = [amp];
      if (buffer) {
        const src = node(c.createBufferSource, { buffer }, amp);
        amp.gain.setValueAtTime(cue.level, t);
        src.start(t); parts.push(src);
        src.onended = () => parts.forEach(n => n.disconnect());
        return;
      }
      if (cue.bell) {
        cue.bell.forEach((hz, i) => {
          const o = node(c.createOscillator, { type: 'sine', frequency: hz }, amp);
          o.start(t + i * 0.09); o.stop(t + cue.len + i * 0.09); parts.push(o);
          if (i === cue.bell.length - 1) o.onended = () => parts.forEach(n => n.disconnect());
        });
        amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(cue.level, t + 0.005);
        amp.gain.setTargetAtTime(0, t + 0.02, cue.len / 4);
        return;
      }
      const band = filter('bandpass', cue.noise[0], 1.15, amp), src = node(c.createBufferSource, { buffer: noise }, band);
      band.frequency.setValueAtTime(cue.noise[0], t); band.frequency.exponentialRampToValueAtTime(cue.noise[1], t + cue.len);
      amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(cue.level, t + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.001, t + cue.len);
      src.start(t, Math.random() * 1.5, cue.len);
      src.onended = () => { src.disconnect(); band.disconnect(); amp.disconnect(); };
    },
  };
  return engine;
}

// Odd and even harmonics from a lightly asymmetric soft clip: the ear rebuilds the missing fundamental.
function softClip() {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; curve[i] = Math.tanh(2.5 * x) * 0.8 + 0.2 * x * x; }
  return curve;
}

// The live player. env: {canPlay(): boolean, button: element, toast(text, ms), params: Sim.PARAMS, words: ui.js T}.
export function createAudio(env) {
  const audio = {
    ctx: null, master: null, engine: null, on: true, audible: false, nextMix: 0, reverseSince: null, nextImpact: 0,
    brakeHeld: false, braking: false, bumped: false, view: 'Cab',
    get canPlay() { return this.on && env.canPlay(); },
    unlock() {
      if (!this.canPlay) return;
      if (!this.ctx || this.ctx.state === 'closed') {
        this.quiet();
        this.nextImpact = 0;
        try {
          const Context = window.AudioContext || window.webkitAudioContext;
          if (!Context) return this.unavailable();
          const c = this.ctx = new Context({ latencyHint: 'interactive' });
          const engine = this.engine = buildEngine(c, env.params);
          this.master = engine.master;
          // iOS unlocks output only for a sound started inside the gesture.
          const tick = c.createBufferSource(); tick.buffer = c.createBuffer(1, 1, c.sampleRate); tick.connect(c.destination); tick.start();
          loadBuffers(c).then(files => { if (this.ctx === c) engine.attach(files); });
          // A call, Siri or another app suspends or interrupts the context. Fade out, then ask for it back.
          c.onstatechange = () => { if (this.ctx === c && c.state !== 'running') { this.quiet(); this.resume(); } };
        } catch { return this.unavailable(); }
      }
      this.resume();
    },
    // Safe to call often: it asks only while the page is visible and the context is held, at most once a second.
    // Browsers that refuse without a gesture get asked again by the next tap or key (index.html).
    nextResume: 0,
    resume(force = true) {
      const c = this.ctx, now = performance.now();
      if (!this.canPlay || document.hidden || !(c?.state === 'suspended' || c?.state === 'interrupted')) return;
      if (!force && now < this.nextResume) return;
      this.nextResume = now + 1000;
      c.resume().catch(() => {});
    },
    unavailable() {
      if (this.ctx) this.ctx.close().catch(() => {});
      this.ctx = null;
      this.on = false;
      const button = env.button;
      button.disabled = true; button.setAttribute('aria-pressed', 'false');
      env.toast(env.words.soundUnavailable, 1200);
    },
    toggle() {
      const button = env.button;
      if (button.disabled) return;
      this.on = !this.on;
      button.setAttribute('aria-pressed', String(this.on));
      if (this.on) this.unlock(); else this.quiet();
      if (!button.disabled) env.toast(this.on ? env.words.soundOn : env.words.soundOff, 900);
    },
    quiet() {
      this.brakeHeld = this.braking = false;
      this.reverseSince = null;
      if (!this.audible) return;
      this.audible = false;
      const c = this.ctx;
      if (c.state === 'running') this.master.gain.setTargetAtTime(0, c.currentTime, 0.014);
      else if (c.state !== 'closed') this.master.gain.setValueAtTime(0, c.currentTime);
    },
    // Named cues for the game and ui.js: shift, impact, hiss, air, park, coupled, uncoupled, dock, bump,
    // section, star1, star2, star3, pay.
    cue(kind) {
      const c = this.ctx, spec = CUES[kind];
      if (!spec || !this.audible || !this.canPlay || c?.state !== 'running') return;
      const now = c.currentTime;
      if (kind === 'impact') {
        if (now < this.nextImpact) return;
        this.nextImpact = now + 0.26;
      }
      this.engine.shot(kind, now, this.view);
      if (spec.buzz) navigator.vibrate?.(spec.buzz);
    },
    update(state, command, view, cam) {
      const c = this.ctx;
      if (!this.canPlay || c?.state !== 'running') { this.resume(false); return this.quiet(); }
      const now = c.currentTime;
      if (!this.audible) {
        this.audible = true; this.nextMix = now;
        this.master.gain.setTargetAtTime(1, now, 0.035);
      }
      if (now < this.nextMix) return;
      this.nextMix = now + 0.03;
      this.view = view;
      this.engine.set(state, command, view, now, cam);
      const speed = Math.abs(state.v);
      // Reverse alarm: the sweep cue, pulsed.
      if (state.gear < 0) this.reverseSince ??= now - 0.95; else this.reverseSince = null;
      if (this.reverseSince !== null && now - this.reverseSince >= 0.95) { this.reverseSince = now; this.engine.shot('reverse', now, view); }
      // Air: a hiss when the pedal goes down hard, the release 'pssht' when it comes up at a stop.
      const hard = command.brake > 0.4;
      if (hard && !this.braking && speed > 1) this.cue('hiss');
      this.braking = hard;
      if (this.brakeHeld && command.brake <= 0.15) this.cue('air');
      this.brakeHeld = speed < 0.45 && command.brake > 0.25;
      const bump = (state.bump || 0) > 0;
      if (bump && !this.bumped) this.cue('bump');
      this.bumped = bump;
    },
  };
  return audio;
}
