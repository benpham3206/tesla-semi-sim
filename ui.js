// Career UI: the mission board and brief, the in-drive HUD, pause, results, and the saved run in progress.
// It talks to missions.js only through its public API and owns every screen outside the cab. index.html keeps
// input, the fixed-step loop and the renderer, and hands this module four hooks:
//   drive(run, fresh)  drive run.s from now on; fresh means a new run rather than a resumed one
//   park()             stop driving: pause, results or the board
//   show(run)          put run.s behind the board as its backdrop
//   cue(beat)          sound and haptics for a beat (coupled, impact, objective, section, reward, warning, star,
//                      complete, fail)

const CAREER_KEY = 'semi.career.v1', RUN_KEY = 'semi.run.v1', SETTINGS_KEY = 'semi.settings.v1', HINTS_KEY = 'semi.hints.v1';
const MI = 1609.344, FT = 0.3048, LB = 0.45359237, MPH = 0.44704, KMH = 1 / 3.6;
const SAVE_EVERY = 5;           // seconds of driving between snapshots
const RESULTS_AFTER = 700;      // ms between the run ending and the results card, so the orbit cut lands first
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Phosphor Icons 2.1.1, fill weight. MIT License, Copyright (c) 2023 Phosphor Icons.
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without restriction, including without limitation
// the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
// to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above
// copyright notice and this permission notice shall be included in all copies or substantial portions of the
// Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
// LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
// SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
// OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
// DEALINGS IN THE SOFTWARE.
const ICONS = {
  star: 'M234.29,114.85l-45,38.83L203,211.75a16.4,16.4,0,0,1-24.5,17.82L128,198.49,77.47,229.57A16.4,16.4,0,0,1,53,211.75l13.76-58.07-45-38.83A16.46,16.46,0,0,1,31.08,86l59-4.76,22.76-55.08a16.36,16.36,0,0,1,30.27,0l22.75,55.08,59,4.76a16.46,16.46,0,0,1,9.37,28.86Z',
  lock: 'M208,80H176V56a48,48,0,0,0-96,0V80H48A16,16,0,0,0,32,96V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V96A16,16,0,0,0,208,80ZM96,56a32,32,0,0,1,64,0V80H96Z',
  pause: 'M216,48V208a16,16,0,0,1-16,16H160a16,16,0,0,1-16-16V48a16,16,0,0,1,16-16h40A16,16,0,0,1,216,48ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Z',
  nav: 'M248,121.58a15.76,15.76,0,0,1-11.29,15l-.2.06-78,21.84-21.84,78-.06.2a15.77,15.77,0,0,1-15,11.29h-.3a15.77,15.77,0,0,1-15.07-10.67L41,61.41a1,1,0,0,1-.05-.16A16,16,0,0,1,61.25,40.9l.16.05,175.92,65.26A15.78,15.78,0,0,1,248,121.58Z',
  camera: 'M208,56H180.28L166.65,35.56A8,8,0,0,0,160,32H96a8,8,0,0,0-6.65,3.56L75.71,56H48A24,24,0,0,0,24,80V192a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V80A24,24,0,0,0,208,56Zm-44,76a36,36,0,1,1-36-36A36,36,0,0,1,164,132Z',
  sound: 'M160,32.25V223.69a8.29,8.29,0,0,1-3.91,7.18,8,8,0,0,1-9-.56l-65.57-51A4,4,0,0,1,80,176.16V79.84a4,4,0,0,1,1.55-3.15l65.57-51a8,8,0,0,1,10,.16A8.27,8.27,0,0,1,160,32.25ZM60,80H32A16,16,0,0,0,16,96v64a16,16,0,0,0,16,16H60a4,4,0,0,0,4-4V84A4,4,0,0,0,60,80Zm126.77,20.84a8,8,0,0,0-.72,11.3,24,24,0,0,1,0,31.72,8,8,0,1,0,12,10.58,40,40,0,0,0,0-52.88A8,8,0,0,0,186.74,100.84Zm40.89-26.17a8,8,0,1,0-11.92,10.66,64,64,0,0,1,0,85.34,8,8,0,1,0,11.92,10.66,80,80,0,0,0,0-106.66Z',
  mute: 'M213.92,210.62a8,8,0,1,1-11.84,10.76L160,175.09v48.6a8.29,8.29,0,0,1-3.91,7.18,8,8,0,0,1-9-.56l-65.55-51A4,4,0,0,1,80,176.18V87.09L42.08,45.38A8,8,0,1,1,53.92,34.62Zm-27.21-55.46a8,8,0,0,0,11.29-.7,40,40,0,0,0,0-52.88,8,8,0,1,0-12,10.57,24,24,0,0,1,0,31.72A8,8,0,0,0,186.71,155.16Zm40.92-80.49a8,8,0,1,0-11.92,10.66,64,64,0,0,1,0,85.34,8,8,0,1,0,11.92,10.66,80,80,0,0,0,0-106.66ZM153,119.87a4,4,0,0,0,7-2.7V32.25a8.27,8.27,0,0,0-2.88-6.4,8,8,0,0,0-10-.16L103.83,59.33a4,4,0,0,0-.5,5.85ZM60,80H32A16,16,0,0,0,16,96v64a16,16,0,0,0,16,16H60a4,4,0,0,0,4-4V84A4,4,0,0,0,60,80Z',
  warning: 'M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM120,104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm8,88a12,12,0,1,1,12-12A12,12,0,0,1,128,192Z',
};
const icon = (name, cls = '') => `<svg class="ui-icon${cls}" viewBox="0 0 256 256" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

// ---------- Words: every player-facing string, in one table ----------
// index.html names its strings with data-t (text) and data-t-label (aria-label); ui.js fills them at boot. Mission
// titles, briefs and objectives come from missions.js, which words speeds in mph; `localText` shows them in the player's
// units. cab.js and audio.js take their words from `T.cab` and `T.sound*` and their numbers from `fmt`.
export const T = {
  disclaimer: 'Fan-made. Not affiliated with or endorsed by Tesla, Inc.',
  // Board and brief
  career: 'Career', missions: 'Missions', credits: 'Credits', settings: 'Settings', close: 'Close',
  careerSub: (deliveries, stars, of) => `${count(deliveries, 'delivery', 'deliveries')} · ${stars} of ${of} stars`,
  tipKeys: 'WASD or arrows to drive, R gear, C camera, P pause, M sound, F fullscreen', tipHome: 'Add to Home Screen to play fullscreen',
  inProgress: 'In progress', fresh: 'New', inProgressAt: time => `In progress · ${time}`, missionN: n => `Mission ${n}`,
  cargo: 'Cargo', distance: 'Distance', par: 'Par', pay: 'Pay', noCargo: 'None', bobtail: 'Bobtail',
  unlockAfter: title => `Deliver ${title} to unlock`, endsRun: title => `Starting ends your run of ${title}`,
  drive: 'Drive', resume: 'Resume', startOver: 'Start over', starsOf: n => `${n} of 3 stars`,
  // Pause and results
  paused: 'Paused', results: 'Results', restart: 'Restart', delivered: 'Delivered', failed: 'Mission failed',
  failedDefault: 'The run ended before the delivery.', retry: 'Retry', nextMission: 'Next mission', score: 'Score', newBest: 'New best',
  // Drive HUD
  battery: 'Battery', batteryLow: 'Low', batteryWarn: pct => `Battery ${pct}% · find a charger`,
  coupled: 'Coupled', dropped: 'Trailer dropped', jackknife: 'Jackknife · straighten the steering', collision: 'Collision',
  elapsed: 'Elapsed', parLabel: (label, par) => `${label} · par ${par}`, nearPar: 'near par', overPar: 'over par',
  rollover: 'Rollover risk · slow down', swing: 'Trailer swinging out · ease off', couple: 'Couple', uncouple: 'Uncouple',
  changeCamera: 'Change camera', cameraIs: view => `Camera: ${T.views[view]}`, sound: 'Cab sound', pause: 'Pause',
  views: { Chase: 'Chase', Cab: 'Cab', Top: 'Top' }, cameraToast: view => `${T.views[view]} camera`,
  reverseCamera: 'Reverse uses the top camera', stopToShift: 'Stop before changing gear',
  // Touch controls
  steerPad: 'Steer', steering: 'Steering', brake: 'Brake', go: 'Go', accelerator: 'Accelerator', gearToggle: 'Toggle drive or reverse',
  // First-run tips, worded for the input the player is using
  tip: 'Tip',
  hints: {
    go: touch => touch ? 'Hold Go to drive' : 'Hold W or Up to drive',
    brake: touch => touch ? 'Press Brake to slow down' : 'Hold S or Space to brake',
    regen: touch => touch ? 'Lift off Go: regen slows the truck and charges the battery' : 'Let go of W: regen slows the truck and charges the battery',
    camera: touch => touch ? 'Tap the camera button to change view' : 'Press C to change view',
    reverse: touch => touch ? 'Stopped: tap D to shift to R and back up' : 'Stopped: press R to shift to reverse',
  },
  // Settings sheet: a legend per setting, then a label per choice
  set: {
    units: 'Speed', units_mph: 'mph', units_kmh: 'km/h',
    steer: 'Steering', steer_low: 'Gentle', steer_normal: 'Normal', steer_high: 'Quick',
    pedals: 'Pedals', pedals_left: 'Brake, Go', pedals_right: 'Go, Brake',
    camera: 'Start camera', camera_Chase: 'Chase', camera_Cab: 'Cab', camera_Top: 'Top',
  },
  units: { mph: 'mph', kmh: 'km/h', ft: 'ft', mi: 'mi', m: 'm', km: 'km', lb: 'lb', kg: 'kg', 'kWh/mi': 'kWh/mi', 'kWh/km': 'kWh/km' },
  // Cab screens (cab.js) and sound toasts (audio.js)
  cab: { continue: 'Continue', noRoute: 'No route', toGo: d => `${d} to go`, supply: 'Supply', latch: 'Latch', locked: 'Locked', unlatched: 'Unlatched',
    lightTest: 'Light Test', brakeTest: 'Brake Test', slide: 'Slide', hillHold: 'Hill Hold', active: 'Active', inactive: 'Inactive',
    suspension: 'Suspension', standard: 'Standard', slipStart: 'Slip Start', disabled: 'Disabled', off: 'Off', tires: 'Tires', axles: 'Axles',
    steer: 'Steer', frontDrive: 'Front Drive', rearDrive: 'Rear Drive', trailer: 'Trailer', ago: m => m < 1 ? 'just now' : `${m} min ago`, speedLimit: 'Speed limit', profile: 'Profile' },
  soundOn: 'Sound on', soundOff: 'Sound off', soundUnavailable: 'Sound unavailable', goodMark: 'Good',
  // Other screens
  rotateTitle: 'Rotate your phone', rotateText: 'Semi Sim plays in landscape.', noWebGL: 'This browser cannot start WebGL, which the 3D view needs.',
  creditsMapHead: 'Map and elevation',
  creditsMap: 'Roads, buildings and places © OpenStreetMap contributors, Open Database Licence (ODbL 1.0). Elevation: USGS data (public domain) via Mapzen Terrarium tiles.',
  creditsSoftwareHead: 'Software', creditsSoftware: 'Three.js © 2010-2025 three.js authors, MIT license.',
  creditsSoundHead: 'Sound', creditsSound: 'Recordings from Freesound, trimmed, mixed to mono and normalized. Motor sounds are synthesized.',
  creditsFile: 'File', creditsAuthor: 'Author', creditsLicence: 'License', creditsChanged: "klankbeeld's recordings are CC BY 4.0 and were changed as above.",
  creditsInspirationHead: 'Inspiration',
  creditsInspiration: "Zanegler's validation pass video; MotorTrend, TFLEV, Tesla Owners Silicon Valley and Kyle Conner for the cab, the yard and the desert. Reference only: none of their footage or sound ships.",
};

// ---------- Settings: parsed at the storage boundary, saved on every change ----------
const CHOICES = { units: ['mph', 'kmh'], steer: ['low', 'normal', 'high'], pedals: ['left', 'right'], camera: ['Chase', 'Cab', 'Top'] };
// mph where road signs read mph (the US, the UK, Liberia, Myanmar), km/h everywhere else.
const localUnits = () => /^en$|-(US|GB|LR|MM)\b/i.test(navigator.language || 'en-US') ? 'mph' : 'kmh';
export const settings = (() => {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(SETTINGS_KEY)); } catch {}
  const out = { units: localUnits(), steer: 'normal', pedals: 'left', camera: 'Cab' };
  for (const [k, values] of Object.entries(CHOICES)) if (values.includes(raw?.[k])) out[k] = raw[k];
  return out;
})();
const metric = () => settings.units === 'kmh';

// ---------- Formats ----------
const clock = sec => { const t = Math.max(0, Math.round(sec)); return `${t / 60 | 0}:${String(t % 60).padStart(2, '0')}`; };
const stopwatch = sec => sec < 60 ? `${sec.toFixed(1)} s` : `${sec / 60 | 0}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
const money = n => `$${Math.round(n).toLocaleString('en-US')}`;
const weight = kg => metric() ? `${(Math.round(kg / 100) * 100).toLocaleString('en-US')} ${T.units.kg}`
  : `${(Math.round(kg / LB / 100) * 100).toLocaleString('en-US')} ${T.units.lb}`;
const speedIn = mps => mps / (metric() ? KMH : MPH);
// Missions word speeds as "10 mph"; show them as km/h when the player chose metric.
const localText = text => metric() && text ? text.replace(/(\d+(?:\.\d+)?) mph/g, (_, n) => `${Math.round(n * 1.609344)} ${T.units.kmh}`) : text;
const count = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
// A live distance in steps coarse enough to roll: 10 ft close in, 50 ft to a tenth of a mile, then tenths of a mile;
// metric: 5 m close in, 25 m to a kilometre, then tenths of a kilometre.
function distance(m) {
  const u = T.units;
  if (metric()) {
    if (m < 1000) { const step = m < 100 ? 5 : 25; return `${Math.max(5, Math.round(m / step) * step).toLocaleString('en-US')} ${u.m}`; }
    return m < 10000 ? `${(m / 1000).toFixed(1)} ${u.km}` : `${Math.round(m / 1000)} ${u.km}`;
  }
  if (m < 0.1 * MI) {
    const ft = m / FT, step = ft < 200 ? 10 : 50;
    return `${Math.max(10, Math.round(ft / step) * step).toLocaleString('en-US')} ${u.ft}`;
  }
  return m < 10 * MI ? `${(m / MI).toFixed(1)} ${u.mi}` : `${Math.round(m / MI)} ${u.mi}`;
}
// Values missions.js reports in US units, shown in the player's units.
const TO_METRIC = { mph: [1.609344, 'kmh'], mi: [1.609344, 'km'], ft: [FT, 'm'], lb: [LB, 'kg'], 'kWh/mi': [1 / 1.609344, 'kWh/km'] };
function valueText(value, unit) {
  if (value == null || value === '') return '';
  const c = metric() && typeof value === 'number' && TO_METRIC[unit];
  if (c) { value *= c[0]; unit = T.units[c[1]]; }
  const n = typeof value === 'number' ? value : NaN;
  const text = Number.isNaN(n) ? String(value)
    : Number.isInteger(n) ? n.toLocaleString('en-US') : Math.abs(n) < 10 ? String(+n.toFixed(2)) : Math.abs(n) < 100 ? n.toFixed(1) : Math.round(n).toLocaleString('en-US');
  return unit ? `${text}${unit === '%' ? '' : ' '}${unit}` : text;
}

// What the cab screens read: speed and distances in the player's units, from the same code as the HUD.
export const fmt = { speed: mps => Math.round(speedIn(Math.abs(mps))), speedUnit: () => T.units[settings.units], distance, metric };

// ---------- Motion: numbers roll by digit, words roll in place (Stageshow Count and Roll) ----------
// Each digit column is a window over a strip of three decades, so a digit passing 9 rolls on into 0. Columns are keyed
// from the right, so a value that gains a digit keeps its other digits in place. Changed digits roll last digit first;
// unchanged ones hold still. A new column rolls up from 0, which makes a total count up from nothing.
const STRIP = '012345678901234567890123456789';
const isDigit = ch => ch >= '0' && ch <= '9';
const span = (className, text) => Object.assign(document.createElement('span'), { className, textContent: text });
function counter(el, { duration = 700, stagger = 45, settle = false } = {}) {
  let text = null, value = 0, shape = null, cols = [], homing = 0;
  el.classList.add('ui-count');
  const put = (col, at, ms, delay) => {
    col.at = at;
    col.strip.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.3, 0.75, 0.1, 1) ${delay}ms` : 'none';
    col.strip.style.transform = `translateY(${-at}em)`;
  };
  return function set(next, nextValue = parseFloat(next.replace(/[^\d.-]/g, '')) || 0, instant = false) {
    if (next === text) return;
    const quick = instant || text === null || reduced.matches || !el.isConnected;
    const unit = /^(.*\d)(\s*)([^\d\s.,:]+)$/.exec(next), head = unit ? unit[1] : next;
    const digits = [...head].filter(isDigit).reverse().map(Number);   // by column from the right
    const nextShape = head.replace(/\d/g, '0') + (unit ? unit[2] + unit[3] : '');
    const born = new Set();
    if (nextShape !== shape) {   // only a change of shape rebuilds; a plain change of digits keeps every node
      const nodes = [];
      let c = digits.length;
      for (const ch of head) {
        if (!isDigit(ch)) { nodes.push(span('ui-count-char', ch)); continue; }
        if (!cols[--c]) {
          const box = span('ui-count-digit', ''), strip = span('ui-count-strip', STRIP);
          box.append(strip); cols[c] = { box, strip, d: 0, at: 10 }; born.add(c);
        }
        nodes.push(cols[c].box);
      }
      cols.length = digits.length;
      if (unit) nodes.push(span(`ui-count-unit${unit[2] ? ' spaced' : ''}`, unit[3]));
      el.replaceChildren(...nodes);
      shape = nextShape;
      // Re-inserted strips lose their transitions: pin each where it is, new ones at 0, and commit that first.
      cols.forEach((col, k) => put(col, born.has(k) && !quick && !settle ? 10 : col.at, 0, 0));
      void el.offsetWidth;
    }
    el.setAttribute('aria-label', next);
    const up = nextValue >= value;
    digits.forEach((d, c) => {
      const col = cols[c];
      if (quick) put(col, 10 + d, 0, 0);
      else if (born.has(c)) put(col, 10 + d, settle ? 0 : duration, c * stagger);   // settle: a new column never shows a leading 0
      else if (d !== col.d) {
        const turn = from => up ? from + (d - col.d + 10) % 10 : from - (col.d - d + 10) % 10;
        if (turn(col.at) < 0 || turn(col.at) > 29) { put(col, 10 + col.d, 0, 0); void col.strip.offsetWidth; }
        put(col, turn(col.at), duration, c * stagger);
      }
      col.d = d;
    });
    text = next; value = nextValue;
    // Once every digit has landed, move the strips back to the middle decade: the same figures, no visible change.
    clearTimeout(homing);
    if (!quick) homing = setTimeout(() => cols.forEach(col => put(col, 10 + col.d, 0, 0)), duration + stagger * cols.length + 60);
  };
}

// A status word or sentence that changes rolls in place: the old line rises out as the new one rises in, and the
// box eases to the new width, so whatever follows moves with it. Never two spans crossfading. `wrap` is for a
// paragraph: it keeps its width and wraps, and the box reserves its lines in CSS so the card does not resize.
function roller(el, { wrap = false } = {}) {
  let text = null, current = null, done = 0;
  el.classList.add('ui-roll');
  if (wrap) el.classList.add('wrap');
  return function set(next) {
    if (next === text) return;
    const item = span('ui-roll-item', next);
    const quick = text === null || reduced.matches || !el.offsetParent;
    text = next;
    clearTimeout(done);
    if (quick) { item.classList.add('still'); el.replaceChildren(item); current = item; el.style.width = ''; return; }
    const from = el.getBoundingClientRect().width;
    current.setAttribute('data-out', '');
    el.append(item); current = item;
    if (!wrap) {
      el.style.width = `${from}px`;
      const to = item.getBoundingClientRect().width;
      void el.offsetWidth;
      el.style.width = `${to}px`;
    }
    done = setTimeout(() => { for (const n of [...el.children]) if (n !== current) n.remove(); el.style.width = ''; }, 460);
  };
}

// Writes to the DOM only when a value changes, so the 60 Hz HUD does not restyle what stayed the same.
function writer() {
  const last = new Map();
  return (el, key, value, apply) => {
    const k = `${el.id}:${key}`;
    if (last.get(k) === value) return;
    last.set(k, value);
    apply(value);
  };
}

// ---------- Saves: versioned, migrated and parsed at the storage boundary, trusted inside ----------
// A save that cannot be read is moved aside under QUARANTINE + key, never overwritten, and the game starts clean.
// A save from a newer build is set aside the same way rather than downgraded, so going back a version loses nothing.
const CAREER_V = 1;
const QUARANTINE = 'semi.quarantine.';
// CAREER_MIGRATE[n] turns a version-n record into version n + 1. Version 0 is the unversioned record of the
// pre-release builds: the same fields, without `v`.
const CAREER_MIGRATE = { 0: raw => ({ ...raw, v: 1 }) };
// RUN_MIGRATE[n] does the same for a run snapshot, whose version missions.js stamps as run.v. Version 1 is the first.
const RUN_MIGRATE = {};
const RUN_V = 1;
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {} };
function quarantine(key, text, why) {
  console.warn(`Save ${key} set aside (${why}); starting clean. The original is in ${QUARANTINE + key}.`);
  store(QUARANTINE + key, text);
  store(key, null);
}
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
// Runs each step from `from` up to `to`; throws when a step is missing (an unknown or future version).
function migrate(raw, steps, from, to) {
  if (!Number.isInteger(from) || from < 0 || from > to) throw new Error(`version ${from} is not one this build reads`);
  for (let n = from; n < to; n++) {
    if (!steps[n]) throw new Error(`no migration from version ${n}`);
    raw = steps[n](raw);
  }
  return raw;
}

function loadCareer() {
  const text = read(CAREER_KEY), blank = { v: CAREER_V, missions: {}, totalPay: 0, deliveries: 0 };
  if (!text) return blank;
  let raw;
  try {
    raw = JSON.parse(text);
    if (!isRecord(raw) || raw.missions !== undefined && !isRecord(raw.missions)) throw new Error('not a career record');
    raw = migrate(raw, CAREER_MIGRATE, raw.v ?? 0, CAREER_V);
  } catch (e) { quarantine(CAREER_KEY, text, e.message); return blank; }
  // Field by field: a damaged entry is dropped or clamped, and the rest of the record survives.
  const num = (v, fallback) => Number.isFinite(v) ? v : fallback;
  const missions = {};
  for (const [id, r] of Object.entries(raw.missions ?? {})) {
    if (!isRecord(r)) continue;
    missions[id] = { stars: clamp(Math.round(num(r.stars, 0)), 0, 3), bestScore: num(r.bestScore, 0), bestTimeSec: num(r.bestTimeSec, 0) };
  }
  return { v: CAREER_V, missions, totalPay: Math.max(0, num(raw.totalPay, 0)), deliveries: Math.max(0, Math.round(num(raw.deliveries, 0))) };
}

// The run in progress, as missions.js restores it, or null. Anything unreadable is quarantined.
function loadRun(Missions, map, known) {
  const text = read(RUN_KEY);
  if (!text) return null;
  try {
    let raw = JSON.parse(text);
    if (!isRecord(raw)) throw new Error('not a run snapshot');
    raw = migrate(raw, RUN_MIGRATE, raw.v, RUN_V);
    const r = Missions.restore(JSON.stringify(raw), map), res = Missions.result(r);
    if (!known(res.id)) throw new Error(`unknown mission ${res.id}`);
    if (res.done || res.failed) { store(RUN_KEY, null); return null; }   // a finished run is stale, not corrupt
    return { run: r, id: res.id };
  } catch (e) { quarantine(RUN_KEY, text, e.message); return null; }
}

// The posted limit where the rig is, as the roadside signs show it: the limit of the nearest road, none on ramps or off-road.
function speedLimits(map) {
  const CELL = 200, grid = new Map(), key = (i, j) => i * 100003 + j;
  for (const road of map?.roads ?? []) {
    if (!(road.speed > 0) || !(road.pts?.length > 1) || /ramp/i.test(road.name)) continue;   // ramps post advisories, not limits
    const reach = (road.width || 12) / 2 + 3;
    for (let k = 1; k < road.pts.length; k++) {
      const [ax, ay] = road.pts[k - 1], [bx, by] = road.pts[k], seg = { ax, ay, bx, by, reach, speed: road.speed };
      for (let i = Math.floor((Math.min(ax, bx) - reach) / CELL); i <= Math.floor((Math.max(ax, bx) + reach) / CELL); i++)
        for (let j = Math.floor((Math.min(ay, by) - reach) / CELL); j <= Math.floor((Math.max(ay, by) + reach) / CELL); j++) {
          const list = grid.get(key(i, j)); if (list) list.push(seg); else grid.set(key(i, j), [seg]);
        }
    }
  }
  return (x, y) => {   // the limit of the road whose centreline is nearest, or null off every road
    let best = Infinity, limit = null;
    for (const g of grid.get(key(Math.floor(x / CELL), Math.floor(y / CELL))) ?? []) {
      const dx = g.bx - g.ax, dy = g.by - g.ay, t = clamp(((x - g.ax) * dx + (y - g.ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const d = Math.hypot(g.ax + dx * t - x, g.ay + dy * t - y);
      if (d < g.reach && d < best) { best = d; limit = g.speed; }
    }
    return limit;
  };
}

// The first meaningful turn on the route from the rig: { d, dir } with dir -1 left, 1 right, or null. The one source
// of "what next" for the objective pill and the cab nav screen.
function manoeuvre(route) {
  if (route.length < 3) return null;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  let d = 0, acc = 0, start = 0, prev = Math.atan2(route[1][1] - route[0][1], route[1][0] - route[0][0]);
  for (let i = 1; i < route.length - 1; i++) {
    const sl = Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]); d += sl;
    const a = Math.atan2(route[i + 1][1] - route[i][1], route[i + 1][0] - route[i][0]);
    if (sl < 1) continue;
    const da = wrap(a - prev); prev = a;
    if (acc === 0) start = d;
    acc += da;
    if (Math.abs(acc) > 0.5) return { d: start, dir: acc > 0 ? 1 : -1 };
    if (d - start > 60) acc = 0;
  }
  return null;
}
const routeLength = route => route.reduce((a, p, i) => i ? a + Math.hypot(p[0] - route[i - 1][0], p[1] - route[i - 1][1]) : a, 0);

// The point `ahead` metres further along the route from where the rig is, so the arrow follows the road.
function lookahead(route, x, y, ahead) {
  if (route.length < 2) return route[0] ?? null;
  let best = Infinity, bi = 0, bt = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const [ax, ay] = route[i], [bx, by] = route[i + 1], dx = bx - ax, dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = (ax + dx * t - x) ** 2 + (ay + dy * t - y) ** 2;
    if (d < best) { best = d; bi = i; bt = t; }
  }
  let px = route[bi][0] + (route[bi + 1][0] - route[bi][0]) * bt, py = route[bi][1] + (route[bi + 1][1] - route[bi][1]) * bt, left = ahead;
  for (let i = bi + 1; i < route.length; i++) {
    const [qx, qy] = route[i], seg = Math.hypot(qx - px, qy - py);
    if (seg >= left) return [px + (qx - px) * left / seg, py + (qy - py) * left / seg];
    left -= seg; px = qx; py = qy;
  }
  return route[route.length - 1];
}

export function createUI({ Missions, Sim, map, drive, park, show, cue }) {
  const LIST = Missions.LIST, byId = new Map(LIST.map(m => [m.id, m]));
  const career = loadCareer(), limitAt = speedLimits(map), put = writer();
  const done = id => !!career.missions[id];
  const unlocked = m => !m.unlockAfter || done(m.unlockAfter);
  const el = Object.fromEntries(['hud', 'spd', 'batt', 'battPct', 'arrow', 'obj', 'pause', 'board', 'missionList', 'careerPay',
    'careerSub', 'brief', 'briefEyebrow', 'briefTitle', 'briefText', 'factCargo', 'factWeight', 'factDist', 'factDistWrap',
    'factPar', 'factPay', 'briefNote', 'go', 'goLabel', 'discard', 'pauseTitle', 'pauseTime', 'resume', 'restart',
    'toCareer', 'results', 'resStatus', 'resTitle', 'resReason', 'resStars', 'resScore', 'resBest', 'resPay',
    'resHighlights', 'resMain', 'resAlt', 'ui-speed', 'ui-limit', 'ui-limit-value', 'ui-obj', 'ui-dist', 'ui-detail',
    'ui-progress', 'ui-act', 'ui-section', 'ui-section-label', 'ui-section-value', 'ui-section-bar', 'ui-warn',
    'ui-warn-icon', 'ui-warn-text', 'ui-hint', 'ui-hint-text', 'battLow', 'spdUnit', 'settingsBody'].map(id => [id, $(id)]));

  let screen = 'board', selected = null, run = null, runId = null, previewed = null, saved = restoreSaved();
  let pendingAction = null, fresh = new Set();
  const pending = [], later = [];

  // ---------- Screens: board, drive, pause, ending (the beat before results), results ----------
  function setScreen(next) { screen = next; document.body.dataset.ui = next; }

  // ---------- Saved run ----------
  function restoreSaved() { return loadRun(Missions, map, id => byId.has(id)); }
  const save = () => { if (run && (screen === 'drive' || screen === 'pause')) store(RUN_KEY, Missions.snapshot(run)); };
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  // ---------- Board and brief ----------
  const highlight = el.missionList.querySelector('.ui-list-sel'), rows = new Map();
  const careerPay = counter(el.careerPay);
  const brief = {
    eyebrow: roller(el.briefEyebrow), title: roller(el.briefTitle), text: roller(el.briefText, { wrap: true }),
    cargo: roller(el.factCargo), weight: roller(el.factWeight), dist: counter(el.factDist, { settle: true }),
    par: counter(el.factPar), pay: counter(el.factPay), go: roller(el.goLabel),
  };

  function drawBoard() {
    const stars = Object.values(career.missions).reduce((n, r) => n + r.stars, 0);
    careerPay(money(career.totalPay), career.totalPay);
    el.careerSub.textContent = T.careerSub(career.deliveries, stars, LIST.length * 3);
    rows.clear();
    el.missionList.replaceChildren(highlight, ...LIST.map((m, i) => {
      const rec = career.missions[m.id], open = unlocked(m), b = document.createElement('button');
      b.className = 'ui-mission'; b.type = 'button'; b.style.setProperty('--i', i);
      b.dataset.state = !open ? 'locked' : rec ? 'done' : 'open';
      b.setAttribute('role', 'option');
      const mark = span('ui-mark', '');
      if (!open) mark.innerHTML = icon('lock');
      else if (saved?.id === m.id || fresh.has(m.id)) { mark.className = 'ui-tag'; mark.textContent = saved?.id === m.id ? T.inProgress : T.fresh; }
      else { mark.innerHTML = [0, 1, 2].map(k => `<span class="ui-star${k < (rec?.stars ?? 0) ? ' on' : ''}">${icon('star')}</span>`).join(''); mark.setAttribute('aria-label', T.starsOf(rec?.stars ?? 0)); }
      b.append(span('ui-n', String(m.n)), span('ui-t', m.title), span('ui-best', rec ? clock(rec.bestTimeSec) : ''), mark);
      b.onclick = () => select(m.id);
      rows.set(m.id, b);
      return b;
    }));
  }

  // The board's focal mission: a run in progress, else the first unlocked mission not yet delivered, else the first
  // with stars still to earn.
  const focusId = () => saved?.id ?? (LIST.find(m => unlocked(m) && !done(m.id)) ?? LIST.find(m => career.missions[m.id]?.stars < 3) ?? LIST[0]).id;

  function select(id, instant = false) {
    const m = byId.get(id), changed = id !== selected, row = rows.get(id);
    selected = id;
    for (const [rid, r] of rows) r.setAttribute('aria-selected', String(rid === id));
    // One raised surface follows the selection, so it travels between rows rather than blinking from one to the next.
    highlight.style.transition = instant || reduced.matches ? 'none' : '';
    highlight.style.transform = `translateY(${row.offsetTop}px)`;
    highlight.style.height = `${row.offsetHeight}px`;
    if (changed) {   // scroll the list only; scrollIntoView can also move the fixed page on iOS
      const list = el.missionList, top = row.offsetTop - 8, bottom = row.offsetTop + row.offsetHeight + 8;
      const to = top < list.scrollTop ? top : bottom > list.scrollTop + list.clientHeight ? bottom - list.clientHeight : null;
      if (to !== null) list.scrollTo({ top: to, behavior: instant || reduced.matches ? 'auto' : 'smooth' });
    }
    drawBrief(m, instant);
    if (changed || !previewed) { previewed = saved?.id === id ? saved.run : Missions.create(id, map); show(previewed); }
  }

  function drawBrief(m, instant) {
    const open = unlocked(m), resume = saved?.id === m.id, before = m.unlockAfter && byId.get(m.unlockAfter);
    brief.eyebrow(resume ? T.inProgressAt(clock(saved.run.s.time)) : T.missionN(m.n));
    brief.title(m.title);
    brief.text(m.brief);
    brief.cargo(m.cargo.kg > 0 ? m.cargo.label : T.noCargo);
    brief.weight(m.cargo.kg > 0 ? weight(m.cargo.kg) : T.bobtail);
    // Missions.LIST carries no distance; the fact shows only for a mission that adds distanceM.
    el.factDistWrap.hidden = !(m.distanceM > 0);
    if (m.distanceM > 0) brief.dist(distance(m.distanceM), m.distanceM, instant);
    brief.par(clock(m.parSec), m.parSec, instant);
    brief.pay(money(m.pay), m.pay, instant);
    const note = !open ? T.unlockAfter(before.title) : saved && !resume ? T.endsRun(byId.get(saved.id).title) : '';
    el.briefNote.textContent = note; el.briefNote.hidden = !note;
    el.brief.dataset.locked = String(!open);
    el.go.hidden = !open;
    brief.go(resume ? T.resume : T.drive);
    el.discard.hidden = !resume;
    el.go.parentElement.hidden = el.go.hidden && el.discard.hidden;
  }

  function openBoard(focus = focusId()) {
    clearLater();
    setScreen('board');
    drawBoard();
    previewed = null; selected = null;
    el.board.classList.remove('ui-enter');
    if (!reduced.matches) { void el.board.offsetWidth; el.board.classList.add('ui-enter'); }
    select(focus, true);
  }

  function begin(id) {   // a fresh run of mission id
    if (saved) { saved = null; store(RUN_KEY, null); }
    fresh.delete(id);
    run = Missions.create(id, map); runId = id;
    enterDrive(true);
  }
  function enterDrive(isFresh) {
    clearLater();
    document.activeElement?.blur?.();   // a focused button would swallow Space and Enter while driving
    resetHud();
    setScreen('drive');
    drive(run, isFresh);
    if (isFresh) save();
  }

  el.go.addEventListener('click', () => {
    const m = byId.get(selected);
    if (!m || !unlocked(m)) return;
    if (saved?.id === m.id) { run = saved.run; runId = saved.id; saved = null; enterDrive(false); }
    else begin(m.id);
  });
  el.discard.addEventListener('click', () => {
    const id = saved.id;
    saved = null; store(RUN_KEY, null);
    drawBoard(); selected = null; previewed = null;
    select(id);
  });

  // ---------- Pause ----------
  const pauseClock = counter(el.pauseTime);
  function pause() {
    if (screen === 'drive') {
      park(); save();
      el.pauseTitle.textContent = byId.get(runId).title;
      pauseClock(clock(run.s.time), run.s.time, true);
      setScreen('pause');
    } else if (screen === 'pause') enterDrive(false);
  }
  el.pause.addEventListener('click', pause);
  el.resume.addEventListener('click', () => { if (screen === 'pause') enterDrive(false); });
  el.restart.addEventListener('click', () => begin(runId));
  el.toCareer.addEventListener('click', () => {   // the run stays saved, and waits on the board as its focal card
    save(); saved = { run, id: runId }; run = null;
    openBoard(saved.id);
  });

  // ---------- Results ----------
  const resScore = counter(el.resScore, { duration: 900, stagger: 70 }), resPay = counter(el.resPay, { duration: 900, stagger: 70 });
  let resultsMain = null, resultsAlt = null;
  function clearLater() { later.splice(0).forEach(clearTimeout); el.results.classList.remove('ui-play'); }

  function finish(failText) {
    if (screen !== 'drive') return;
    park();
    setScreen('ending');
    const r = Missions.result(run), m = byId.get(r.id), before = new Set(LIST.filter(unlocked).map(x => x.id));
    const prevBest = career.missions[r.id]?.bestScore ?? 0;
    store(RUN_KEY, null);
    if (r.done) {
      const rec = career.missions[r.id];
      career.missions[r.id] = {
        stars: Math.max(rec?.stars ?? 0, r.stars), bestScore: Math.max(rec?.bestScore ?? 0, r.score),
        bestTimeSec: rec ? Math.min(rec.bestTimeSec, r.timeSec) : r.timeSec,
      };
      career.totalPay += r.pay; career.deliveries += 1;
      store(CAREER_KEY, JSON.stringify(career));
    }
    fresh = new Set(LIST.filter(x => unlocked(x) && !before.has(x.id)).map(x => x.id));
    cue(r.done ? 'complete' : 'fail');
    later.push(setTimeout(() => showResults(r, m, r.done && prevBest > 0 && r.score > prevBest, failText), RESULTS_AFTER));
  }

  function showResults(r, m, newBest, failText) {
    el.resStatus.textContent = r.done ? T.delivered : T.failed;
    el.results.dataset.done = String(r.done);
    el.resTitle.textContent = m.title;
    el.resReason.textContent = failText || T.failedDefault;
    const stars = [...el.resStars.children];
    stars.forEach((s, i) => { s.classList.toggle('on', i < r.stars); s.removeAttribute('data-land'); });
    el.resStars.setAttribute('aria-label', T.starsOf(r.stars));
    el.resBest.hidden = !newBest;
    const seen = new Set();   // a stat with no value, or one the card already shows, is a blank or a repeat
    const highlights = (r.highlights ?? []).filter(h => h.value != null && h.value !== '' && !seen.has(`${h.unit}:${h.value}`) && seen.add(`${h.unit}:${h.value}`));
    el.resHighlights.replaceChildren(...highlights.slice(0, 4).map((h, i) => {
      const li = document.createElement('li');
      if (h.good) li.dataset.good = '';   // green is never alone: a check mark and a word say it too
      li.style.setProperty('--i', i);
      const value = span('ui-hl-value', highlightText(h));
      if (h.good) value.prepend(Object.assign(span('ui-hl-mark', '✓ '), { title: T.goodMark }));
      li.append(span('ui-hl-label', localText(h.label)), value);
      return li;
    }));
    resultsMain = r.done ? () => openBoard() : () => begin(r.id);
    resultsAlt = r.done ? () => begin(r.id) : () => openBoard(r.id);
    el.resMain.textContent = !r.done ? T.retry : fresh.size ? T.nextMission : T.career;
    el.resAlt.textContent = r.done ? T.retry : T.career;
    const still = reduced.matches;
    resScore('0', 0, true); resPay('+$0', 0, true);
    setScreen('results');
    el.results.classList.remove('ui-play');
    if (!still) { void el.results.offsetWidth; el.results.classList.add('ui-play'); }
    // The story: the card arrives, the stars land one by one, then score and pay roll up. Reduced motion shows the
    // poster frame at once. Retry and Next answer from the first frame.
    const at = (ms, fn) => still ? fn() : later.push(setTimeout(fn, ms));
    stars.forEach((s, i) => { if (i < r.stars) at(420 + i * 340, () => { s.setAttribute('data-land', ''); cue('star', i + 1); }); });
    const after = 420 + Math.max(1, r.stars) * 340;
    at(after, () => resScore(Math.round(r.score).toLocaleString('en-US'), r.score, still));
    at(after + 160, () => { resPay(`+${money(r.pay)}`, r.pay, still); if (r.pay > 0) cue('pay'); });
  }
  el.resMain.addEventListener('click', () => resultsMain?.());
  el.resAlt.addEventListener('click', () => resultsAlt?.());

  // ---------- In-drive HUD ----------
  const hud = {};
  const objText = roller(el.obj), objDist = counter(el['ui-dist'], { settle: true }), battPct = counter(el.battPct);
  const sectionLabel = roller(el['ui-section-label']), sectionValue = counter(el['ui-section-value'], { duration: 500, stagger: 40 });
  const warnText = roller(el['ui-warn-text']), hintText = roller(el['ui-hint-text']);
  // HUD pieces arrive from just above (CSS) and leave the same way before they are hidden.
  const leaving = new Map();
  const show1 = (node, on) => put(node, 'hidden', !on, hide => {
    clearTimeout(leaving.get(node));
    node.removeAttribute('data-leaving');
    if (!hide || reduced.matches || node.hidden) { node.hidden = hide; return; }
    node.setAttribute('data-leaving', '');
    leaving.set(node, setTimeout(() => { node.hidden = true; node.removeAttribute('data-leaving'); }, 180));
  });
  const data = (node, key, value) => put(node, key, value, v => { node.dataset[key] = v; });

  function resetHud() {
    Object.assign(hud, {
      t: 0, poll: 0, routePoll: 0, limitPoll: 0, limit: null, route: [], target: null, aim: null, text: null, detailUntil: 0,
      timer: null, beat: null, eventWarn: null, battWarn: null, swingFor: 0, swingOff: 0, swing: 0,
      stoppedFor: 0, action: null, saveClock: 0, battery: -1, man: null, rem: null,
    });
    for (const id of ['ui-section', 'ui-warn', 'ui-act', 'ui-hint']) show1(el[id], false);
    data(el['ui-obj'], 'detail', 'false');
    data(el.hud, 'progress', 'false');
  }

  function step(input, dt) {
    if (screen !== 'drive') return;
    const command = pendingAction ? { ...input, actions: pendingAction } : input;
    pendingAction = null;
    const events = Missions.update(run, command, dt);
    if (events?.length) pending.push(...events);
    watch(input, dt);
  }

  // ---------- First run: one tip at a time, from what the player is doing ----------
  // Each tip retires for good, saved on the device, once the player shows the skill, whether or not it was showing.
  const learned = new Set();
  try { for (const k of JSON.parse(localStorage.getItem(HINTS_KEY)) ?? []) if (typeof k === 'string') learned.add(k); } catch {}
  const coach = { go: false, brake: false, coast: 0, still: 0 };
  let touchy = matchMedia('(pointer: coarse)').matches;
  addEventListener('pointerdown', e => { touchy = e.pointerType !== 'mouse'; }, true);
  addEventListener('keydown', () => { touchy = false; }, true);
  function learn(skill) {
    if (learned.has(skill)) return;
    learned.add(skill);
    store(HINTS_KEY, JSON.stringify([...learned]));
  }
  function watch(input, dt) {
    const s = run.s, v = Math.abs(s.v);
    if (input.throttle > 0.3 && v > 1) coach.go = true;
    if (input.brake > 0.3 && v > 1) coach.brake = true;
    if (coach.go && coach.brake) learn('pedals');
    coach.coast = v > 3 && !input.throttle && !input.brake ? coach.coast + dt : 0;
    if (coach.coast > 1.2) learn('regen');
    coach.still = v < 0.3 ? coach.still + dt : 0;
    if (s.gear < 0 && v > 0.5) learn('reverse');
  }
  // The first tip not yet learned whose moment has come: pedals, then regen while rolling, the camera, then reverse
  // once stopped. Nothing for the first second, while the objective arrives.
  function hint() {
    if (hud.t < 1) return null;
    const H = T.hints, v = Math.abs(run.s.v);
    if (!learned.has('pedals')) return coach.go ? H.brake(touchy) : H.go(touchy);
    if (!learned.has('regen') && v > 3) return H.regen(touchy);
    if (!learned.has('camera')) return H.camera(touchy);
    if (!learned.has('reverse') && coach.still > 0.5) return H.reverse(touchy);
    return null;
  }

  function handle(e) {
    if (e.type === 'objective') { hud.poll = 0; cue('objective'); }
    else if (e.type === 'section' || e.type === 'reward') {
      hud.beat = { text: localText(e.text), value: valueText(e.value, e.unit), num: +e.value || 0, tone: e.type, until: hud.t + 3 };
      cue(e.type, e);
    } else if (e.type === 'warning') { hud.eventWarn = { text: localText(e.text), tone: 'warn', until: hud.t + 3 }; cue('warning'); }
    else if (e.type === 'fail') finish(localText(e.text));
    else if (e.type === 'complete') finish(null);
    else if (e.type === 'sim') {
      if (e.id === 'coupled') { hud.beat = { text: e.text || T.coupled, value: '', num: 0, tone: 'reward', until: hud.t + 2.5 }; cue('coupled'); }
      else if (e.id === 'uncoupled') { hud.beat = { text: e.text || T.dropped, value: '', num: 0, tone: 'reward', until: hud.t + 2.5 }; cue('uncoupled'); }
      else if (e.id === 'collision' || e.id === 'jackknife') {
        hud.eventWarn = { text: e.text || (e.id === 'jackknife' ? T.jackknife : T.collision), tone: 'danger', until: hud.t + 2.5 };
        cue('impact');
      }
    }
  }

  function frame(dt, upAng) {
    if (screen !== 'drive' || !run) return;
    for (const e of pending.splice(0)) { handle(e); if (screen !== 'drive') { pending.length = 0; return; } }
    const s = run.s;
    hud.t += dt;
    if ((hud.saveClock += dt) >= SAVE_EVERY) { hud.saveClock = 0; save(); }

    // Speed is a gauge, so it changes at once; the battery percentage rolls.
    put(el.spd, 'text', Math.round(speedIn(Math.abs(s.v))), v => { el.spd.textContent = v; });
    const pct = clamp(s.batteryKWh / Sim.PARAMS.batteryKWh * 100, 0, 100), whole = Math.round(pct);
    put(el.batt, 'fill', Math.round(pct * 4), () => { el.batt.style.transform = `scaleX(${pct / 100})`; });
    if (whole !== hud.battery) {
      if (hud.battery > whole && (whole === 15 || whole === 5))
        hud.battWarn = { text: T.batteryWarn(whole), tone: whole === 5 ? 'danger' : 'warn', until: hud.t + 4 };
      hud.battery = whole;
      battPct(`${whole}%`, whole);
      data(el['ui-speed'], 'battery', whole <= 5 ? 'danger' : whole <= 15 ? 'warn' : '');
      el.battLow.hidden = whole > 15;   // the amber or red also reads as a word
    }

    // The posted limit beside the speed, as the last sign read: rounded the way signs are, in the driver's units.
    if ((hud.limitPoll -= dt) <= 0) {
      hud.limitPoll = 0.25;
      const limit = limitAt(s.x, s.y);
      hud.limit = limit === null ? null : metric() ? Math.round(limit / KMH / 10) * 10 : Math.round(limit / MPH / 5) * 5;
      show1(el['ui-limit'], limit !== null);
      if (limit !== null) put(el['ui-limit-value'], 'text', hud.limit, v => { el['ui-limit-value'].textContent = v; });
    }

    // The objective, its distance, progress and live section timer, polled at 10 Hz; the route at 2 Hz.
    if ((hud.routePoll -= dt) <= 0) { hud.routePoll = 0.5; hud.route = Missions.route(run) ?? []; }
    if ((hud.poll -= dt) <= 0) {
      hud.poll = 0.1;
      const o = Missions.objective(run);
      hud.target = o.target;
      const path = hud.route.length ? [[s.x, s.y], ...hud.route] : null;
      hud.man = path && manoeuvre(path); hud.rem = path ? routeLength(path) : null;
      const ahead = hud.man?.d ?? hud.rem ?? o.distanceM;
      if (o.text !== hud.text) { hud.text = o.text; objText(localText(o.text)); hud.detailUntil = hud.t + 6; }
      const detail = o.detail && hud.t < hud.detailUntil ? localText(o.detail) : '';
      put(el['ui-detail'], 'text', detail, v => { if (v) el['ui-detail'].textContent = v; });
      data(el['ui-obj'], 'detail', String(!!detail));
      show1(el['ui-dist'], ahead != null);
      if (ahead != null) objDist(distance(ahead), ahead);
      data(el.hud, 'progress', String(o.progress != null));
      if (o.progress != null) put(el['ui-progress'], 'p', Math.round(o.progress * 200), () => { el['ui-progress'].style.transform = `scaleX(${clamp(o.progress, 0, 1)})`; });
      hud.timer = o.timer;
      hud.action = o.action ?? hitchAction(s);
      hud.aim = lookahead(hud.route, s.x, s.y, 45) ?? hud.target;
    }
    show1(el.arrow, !!hud.aim);
    if (hud.aim) el.arrow.style.transform = `rotate(${Math.atan2(hud.aim[1] - s.y, hud.aim[0] - s.x) - upAng}rad)`;

    // Section readout: a result beat holds over the live timer; otherwise the timer runs while its section does.
    const beat = hud.beat && hud.t < hud.beat.until ? hud.beat : null, timer = hud.timer, section = el['ui-section'];
    show1(section, !!(beat || timer));
    if (beat) {
      data(section, 'tone', beat.tone); data(section, 'bar', 'false');
      sectionLabel(beat.text); sectionValue(beat.value, beat.num);
    } else if (timer) {
      const f = timer.limitSec > 0 ? timer.sec / timer.limitSec : null;
      data(section, 'tone', f > 1 ? 'over' : f > 0.85 ? 'near' : '');
      data(section, 'bar', String(f != null));
      // near and over par read as words as well as amber and red
      const label = timer.limitSec > 0 ? T.parLabel(/^par$/i.test(timer.label) ? T.elapsed : timer.label, clock(timer.limitSec)) : timer.label;
      sectionLabel(f > 1 ? `${label} · ${T.overPar}` : f > 0.85 ? `${label} · ${T.nearPar}` : label); sectionValue(stopwatch(timer.sec), timer.sec, true);
      if (f != null) put(el['ui-section-bar'], 'f', Math.round(f * 200), () => { el['ui-section-bar'].style.transform = `scaleX(${clamp(f, 0, 1)})`; });
    }

    // Warnings, one at a time and only while they matter: an event, then the trailer swinging out, then battery.
    const speed = Math.abs(s.v);
    if (s.coupled && s.rollRisk > 0.55) { hud.swingFor += dt; hud.swingOff = 0; }
    else { hud.swingOff += dt; if (s.rollRisk < 0.4 || !s.coupled) hud.swingFor = 0; }
    if (hud.swingFor > 0.15) hud.swing = s.rollRisk > 0.8 ? 2 : Math.max(hud.swing, 1);
    else if (hud.swingOff > 0.6) hud.swing = 0;
    const live = w => w && hud.t < w.until ? w : null;
    const swing = hud.swing ? { text: hud.swing === 2 ? T.rollover : T.swing, tone: hud.swing === 2 ? 'danger' : 'warn' } : null;
    const warn = live(hud.eventWarn) ?? swing ?? live(hud.battWarn);
    show1(el['ui-warn'], !!warn);
    if (warn) { data(el['ui-warn'], 'tone', warn.tone); warnText(warn.text); }

    const tip = hint();
    show1(el['ui-hint'], !!tip);
    if (tip) hintText(tip);


    // Couple or uncouple, offered once the rig has stood still for a moment.
    hud.stoppedFor = speed < 0.2 ? hud.stoppedFor + dt : 0;
    const act = hud.stoppedFor > 0.6 ? hud.action : null;
    show1(el['ui-act'], !!act);
    if (act) put(el['ui-act'], 'text', act, v => { el['ui-act'].textContent = v === 'couple' ? T.couple : T.uncouple; });
  }

  // The fifth-wheel action that fits the rig now: a mission that hauls a trailer offers Couple after backing up and
  // Uncouple while parked with one. An objective can name the action itself with an optional `action` field.
  function hitchAction(s) {
    if (byId.get(runId)?.load === 'bobtail') return null;
    return s.coupled ? 'uncouple' : s.gear < 0 ? 'couple' : null;
  }
  function hitch(kind = run?.s.coupled ? 'uncouple' : 'couple') {
    if (screen === 'drive') pendingAction = { [kind]: true };
  }
  el['ui-act'].addEventListener('click', () => hitch(hud.action));

  // ---------- Keyboard entry points and boot ----------
  addEventListener('keydown', e => {   // up and down move the board's selection; index.html routes Enter, P and U
    if (screen !== 'board' || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.target.closest?.('dialog')) return;
    const i = LIST.findIndex(m => m.id === selected) + (e.key === 'ArrowUp' ? -1 : 1);
    if (LIST[i]) select(LIST[i].id);
  });
  function primary() {
    if (screen === 'board') el.go.click();
    else if (screen === 'pause') enterDrive(false);
    else if (screen === 'results') resultsMain?.();
  }

  // ---------- Settings sheet: one row of choices per setting; every change applies and saves at once ----------
  function applySettings() {
    document.body.dataset.pedals = settings.pedals;
    el.spdUnit.textContent = T.units[settings.units];
    if (screen === 'board' && selected) drawBrief(byId.get(selected), false);
  }
  el.settingsBody.replaceChildren(...Object.entries(CHOICES).map(([key, values]) => {
    const group = document.createElement('fieldset'), row = span('ui-seg', '');
    group.className = 'ui-set';
    group.append(Object.assign(document.createElement('legend'), { textContent: T.set[key] }), row);
    for (const value of values) {
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: `set-${key}`, value, checked: settings[key] === value });
      input.addEventListener('change', () => { settings[key] = value; store(SETTINGS_KEY, JSON.stringify(settings)); applySettings(); });
      const label = document.createElement('label');
      label.append(input, span('', T.set[`${key}_${value}`]));
      row.append(label);
    }
    return group;
  }));

  for (const node of document.querySelectorAll('[data-t]')) node.textContent = T[node.dataset.t];
  for (const node of document.querySelectorAll('[data-t-label]')) node.setAttribute('aria-label', T[node.dataset.tLabel]);
  el.pause.innerHTML = icon('pause');
  $('cam').innerHTML = icon('camera');
  $('snd').innerHTML = icon('sound', ' on') + icon('mute', ' off');
  el.arrow.innerHTML = icon('nav');
  el['ui-warn-icon'].innerHTML = icon('warning');
  el.resStars.innerHTML = [0, 1, 2].map(() => `<span class="ui-star">${icon('star')}${icon('star')}</span>`).join('');
  resetHud();
  openBoard();
  applySettings();

  return {
    step, frame, primary, pause, hitch, learn,
    target: () => screen === 'drive' ? hud.target : null,
    nav: () => screen === 'drive' ? { route: hud.route, target: hud.target, dest: hud.text || '', man: hud.man, rem: hud.rem, limit: hud.limit } : null,
    fatal(message) { brief.text(message); el.go.hidden = true; el.briefNote.hidden = true; },
    get screen() { return screen; },
  };
}

// Highlights arrive as {label, value, unit, good}; seconds read better as a clock.
const highlightText = h => h.unit === 's' && h.value >= 60 ? clock(h.value) : valueText(h.value, h.unit);
