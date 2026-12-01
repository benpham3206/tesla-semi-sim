#!/usr/bin/env node
// Scripted driver for every mission: pure pursuit along Missions.route with speed control, Dubins paths to
// line up, and reverse controllers for docking and coupling. Runs in Node, prints a table, and exits non-zero
// unless every mission completes within 20 sim minutes.
// Usage: node tools/mission-bot.mjs [--check] [--trace] [mission-id ...]
//   --check also proves determinism and snapshot/restore: a second run from a mid-mission snapshot, fed the
//   same inputs, must end in the identical snapshot.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Sim = require('../sim.js'), Missions = require('../missions.js'), MAP = require('../map.js');
const P = Sim.PARAMS, MPH = Sim.MPH, DT = 1 / 60, G = 9.81, CAP_MIN = 20, TRACE = process.argv.includes('--trace');
const W = Missions.world(MAP);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const ahead = (o, d, l = 0) => [o[0] + d * Math.cos(o[2]) - l * Math.sin(o[2]), o[1] + d * Math.sin(o[2]) + l * Math.cos(o[2])];
const local = (o, p) => {   // [along, right] of p in pose o = [x, y, heading]
  const dx = p[0] - o[0], dy = p[1] - o[1], c = Math.cos(o[2]), s = Math.sin(o[2]);
  return [dx * c + dy * s, -dx * s + dy * c];
};
const trailerAxle = s => { const [hx, hy] = Sim.hitch(s); return [hx - P.kingpinToAxle * Math.cos(s.psi), hy - P.kingpinToAxle * Math.sin(s.psi)]; };

// ---------- Paths ----------

function resample(pts, step = 2) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = dist(a, b);
    for (let d = step; d < L; d += step) out.push([a[0] + (b[0] - a[0]) * d / L, a[1] + (b[1] - a[1]) * d / L]);
    out.push(b);
  }
  return out;
}

// Nearest point on a polyline: {i, t, d, s (arc length)}.
function nearest(pts, p) {
  let best = { i: 0, t: 0, d: Infinity, s: 0 }, acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
    const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2, 0, 1), L = Math.sqrt(L2);
    const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    if (d < best.d) best = { i, t, d, s: acc + t * L };
    acc += L;
  }
  return best;
}

function length(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]); return L; }

// The point `s` metres along a polyline (clamped to its end).
function at(pts, s) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = dist(pts[i], pts[i + 1]);
    if (s <= L) return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * s / L, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * s / L];
    s -= L;
  }
  return pts[pts.length - 1];
}

// Dubins shortest paths (Shkel and Lumelsky), radius R, from pose q0 to q1 ([x, y, heading]); L turns raise
// the heading. Returns every valid word as {len, pts} sampled every 1 m.
const mod2pi = a => a - 2 * Math.PI * Math.floor(a / (2 * Math.PI));
function dubins(q0, q1, R) {
  const dx = q1[0] - q0[0], dy = q1[1] - q0[1], d = Math.hypot(dx, dy) / R, th = Math.atan2(dy, dx);
  const a = mod2pi(q0[2] - th), b = mod2pi(q1[2] - th), sa = Math.sin(a), sb = Math.sin(b), ca = Math.cos(a), cb = Math.cos(b), cab = Math.cos(a - b);
  const words = [];
  let p2 = 2 + d * d - 2 * cab + 2 * d * (sa - sb);
  if (p2 >= 0) { const t1 = Math.atan2(cb - ca, d + sa - sb); words.push(['LSL', mod2pi(-a + t1), Math.sqrt(p2), mod2pi(b - t1)]); }
  p2 = 2 + d * d - 2 * cab + 2 * d * (sb - sa);
  if (p2 >= 0) { const t1 = Math.atan2(ca - cb, d - sa + sb); words.push(['RSR', mod2pi(a - t1), Math.sqrt(p2), mod2pi(-b + t1)]); }
  p2 = -2 + d * d + 2 * cab + 2 * d * (sa + sb);
  if (p2 >= 0) { const p = Math.sqrt(p2), t2 = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p); words.push(['LSR', mod2pi(-a + t2), p, mod2pi(-b + t2)]); }
  p2 = d * d - 2 + 2 * cab - 2 * d * (sa + sb);
  if (p2 >= 0) { const p = Math.sqrt(p2), t2 = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p); words.push(['RSL', mod2pi(a - t2), p, mod2pi(b - t2)]); }
  let tmp = (6 - d * d + 2 * cab + 2 * d * (sa - sb)) / 8;
  if (Math.abs(tmp) <= 1) { const p = mod2pi(2 * Math.PI - Math.acos(tmp)), t = mod2pi(a - Math.atan2(ca - cb, d - sa + sb) + p / 2); words.push(['RLR', t, p, mod2pi(a - b - t + p)]); }
  tmp = (6 - d * d + 2 * cab + 2 * d * (sb - sa)) / 8;
  if (Math.abs(tmp) <= 1) { const p = mod2pi(2 * Math.PI - Math.acos(tmp)), t = mod2pi(-a - Math.atan2(ca - cb, d + sa - sb) + p / 2); words.push(['LRL', t, p, mod2pi(b - a - t + p)]); }
  return words.map(([word, ...segs]) => {
    const pts = [[q0[0], q0[1]]];
    let [x, y, h] = q0;
    segs.forEach((len, k) => {
      const turn = word[k] === 'L' ? 1 : word[k] === 'R' ? -1 : 0, n = Math.max(1, Math.ceil(len * R));
      for (let i = 0; i < n; i++) {
        const ds = len * R / n;
        if (turn) { const h2 = h + turn * ds / R; x += turn * R * (Math.sin(h2) - Math.sin(h)); y -= turn * R * (Math.cos(h2) - Math.cos(h)); h = h2; }
        else { x += ds * Math.cos(h); y += ds * Math.sin(h); }
        pts.push([x, y, h]);
      }
    });
    const err = Math.hypot(x - q1[0], y - q1[1]) + Math.abs(wrap(h - q1[2]));
    return { word, len: (segs[0] + segs[1] + segs[2]) * R, pts, err };
  }).filter(p => p.err < 0.2);
}

// Whether the rig can drive a sampled path forward: tractor (and trailer, swung kinematically) clear of
// buildings, parked trailers and barrels, inside the map.
function pathClear(s, pts) {
  const [bx0, by0, bx1, by1] = W.bounds;
  let psi = s.psi;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i], th = Math.atan2(y - pts[i - 1][1], x - pts[i - 1][0]), ds = dist(pts[i - 1], pts[i]);
    psi += Math.sin(wrap(th - psi)) * ds / P.kingpinToAxle;
    if (i % 2) continue;
    const st = { x, y, th, psi, coupled: s.coupled };
    const shapes = [Sim.tractorShape(st, false)];
    if (s.coupled) shapes.push(Sim.trailerShape(st));
    for (const sh of shapes) {
      if (sh.some(([px, py]) => px < bx0 || px > bx1 || py < by0 || py > by1) || Sim.blocked(W, sh)) return false;
      if (W.barrels.some(b => !s.knocked.includes(b.id) && Math.abs(b.x - x) < 30 && Math.abs(b.y - y) < 30 && inside(sh, b.x, b.y, 1.0))) return false;
    }
    const cab = Sim.tractorShape(st, true);
    for (const t of s.trailers) if (Math.abs(t.x - x) < 40 && Math.abs(t.y - y) < 40 && overlaps(cab, Sim.trailerBox(t.x, t.y, t.psi), 0.5)) return false;
  }
  return true;
}
// Convex polygon tests with a margin, for planning only.
function inside(poly, x, y, m) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], nx = b[1] - a[1], ny = a[0] - b[0], L = Math.hypot(nx, ny);
    if (((x - a[0]) * nx + (y - a[1]) * ny) / L > m) return false;
  }
  return true;
}
function overlaps(p, q, m) { return p.some(([x, y]) => inside(q, x, y, m)) || q.some(([x, y]) => inside(p, x, y, m)); }

// The shortest clear Dubins path from the rig to pose q, trying wider turns too; null if none.
function plan(s, q, R0) {
  const q0 = [s.x, s.y, s.th];
  for (const R of [R0, R0 * 1.4, R0 * 2]) {
    const ok = dubins(q0, q, R).sort((a, b) => a.len - b.len).find(p => pathClear(s, p.pts));
    if (ok) return ok.pts.map(p => [p[0], p[1]]);
  }
  return null;
}

// ---------- Control ----------

// Steering input for a wanted road-wheel angle, against the limit sim.js applies at this speed.
function steerFor(s, delta) {
  const m2 = s.coupled ? P.trailerMass + s.cargoMass : 0;
  const h = m2 ? (P.trailerMass * P.trailerCGHeight + s.cargoMass * P.cargoCGHeight) / m2 : P.tractorCGHeight;
  const roll = P.rollCompliance * P.halfTrack / h * G, v2 = s.v * s.v + s.vy * s.vy;
  const lim = Math.min(s.coupled ? P.maxSteerCoupled : P.maxSteer, Math.atan(P.escTarget * Math.min(roll, P.mu * G) * P.wheelbase / Math.max(v2, 1e-6)));
  return clamp(delta / lim, -1, 1);
}

// Pedals for a target speed along the current gear: drive by a force model, ease off by alternating coast and
// lift-off regen (regen is all or nothing on lift-off), brake beyond what regen gives.
function pedals(bot, s, vt) {
  const m = Sim.mass(s), dir = s.gear, v = s.v * dir;
  const [gx, gy] = Sim.gradient(W, s.x, s.y), grade = (gx * Math.cos(s.th) + gy * Math.sin(s.th)) * dir;
  const cdA = s.coupled ? P.cdA : P.cdATractor, crr = s.offRoad ? P.crrOffRoad : P.crr;
  const resist = m * G * (crr + grade) + 0.6 * cdA * v * v;
  const aCmd = clamp(0.9 * (vt - v), -3.5, s.coupled ? 0.9 : 1.6);
  const F = m * aCmd + resist;
  const motor = Math.min(P.maxDriveForce, P.peakPower / Math.max(Math.abs(v), 1)) * (dir < 0 ? Math.max(0.05, 1 - Math.abs(v) / P.reverseSpeed) : 1);
  if (F >= 0) return { throttle: clamp(F / motor, 0.002, 1), brake: 0 };
  const soc = s.batteryKWh / P.batteryKWh, taper = clamp((1 - soc) / (1 - P.regenFullSOC), 0, 1);
  const regen = Math.min(P.regenDecel * m, P.regenPower / Math.max(Math.abs(v), 1)) * taper;
  if (-F <= regen && vt > 0.05) {
    bot.sd += -F / regen;
    if (bot.sd >= 1) { bot.sd -= 1; return { throttle: 0, brake: 0 }; }
    return { throttle: 0.002, brake: 0 };
  }
  return { throttle: 0, brake: vt <= 0.05 && Math.abs(v) < 0.3 ? 1 : clamp(Math.sqrt(Math.max(0, -F - regen) / (m * G)), 0, 1) };
}

// Pure pursuit on a polyline: steering toward the point `look` metres ahead of the nearest point.
// A target well behind gets full lock toward its side (sin alpha alone would steer straight at one behind).
function pursue(s, pts, look) {
  const near = nearest(pts, [s.x, s.y]), target = at(pts, near.s + look);
  const alpha = wrap(Math.atan2(target[1] - s.y, target[0] - s.x) - s.th), Ld = Math.max(dist([s.x, s.y], target), 1);
  const steer = Math.abs(alpha) > 1.2 ? (alpha < 0 ? -1 : 1) : steerFor(s, Math.atan(2 * P.wheelbase * Math.sin(alpha) / Ld));
  return { steer, near, alpha, remain: length(pts) - near.s };
}

// Speed the path allows: curvature over the next few hundred metres with room to brake, and the road's limit.
function pathSpeed(s, pts, near, vmax, stopAtEnd) {
  const aLat = s.coupled ? 1.4 : 2.4, aDec = s.coupled ? 0.9 : 1.3, total = length(pts);
  let v = vmax;
  for (let d = 0; d < 250; d += 6) {
    const p0 = at(pts, near.s + d - 12), p1 = at(pts, near.s + d), p2 = at(pts, near.s + d + 12);
    const h0 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), h1 = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
    const k = Math.abs(wrap(h1 - h0)) / Math.max(dist(p0, p2), 1);
    if (k > 1e-4) v = Math.min(v, Math.sqrt(Math.max(1.5, Math.sqrt(aLat / k)) ** 2 + 2 * aDec * d));
    if (near.s + d > total) break;
  }
  if (stopAtEnd) v = Math.min(v, Math.sqrt(2 * aDec * 0.6 * Math.max(0, total - near.s - 0.3)));
  const road = Sim.roadAt(W, s.x, s.y);
  return Math.min(v, (road && road.speed ? road.speed : 15 * MPH) + 7 * MPH);   // a driver in a hurry, inside the 8 mph warning margin
}

// Forward along pts at up to vmax; stops at the end if asked.
function forward(bot, s, pts, vmax, stopAtEnd) {
  if (s.gear < 0) return shift(bot, s, 1);
  const look = clamp(0.8 * Math.abs(s.v) + (s.coupled ? 7 : 5), 5, 30);
  const { steer, near, alpha } = pursue(s, pts, look), turning = Math.abs(alpha) > 0.7 ? 3 : Infinity;
  return { steer, ...pedals(bot, s, Math.min(turning, pathSpeed(s, pts, near, vmax, stopAtEnd))) };
}

function shift(bot, s, gear) {
  if (Math.abs(s.v) > 0.3) return { steer: 0, throttle: 0, brake: 0.6 };
  return { steer: 0, throttle: 0, brake: 1, actions: { gear } };
}

const hold = () => ({ steer: 0, throttle: 0, brake: 1 });

// Backs the trailer along axis o = [x, y, heading the rig faces], aiming its rear at the axis origin.
// Cascade: lateral offset sets the trailer heading, that sets the articulation, that sets the steering.
function reverseTrailer(bot, s, o, remain) {
  if (s.gear > 0) return shift(bot, s, -1);
  const [, lat] = local(o, trailerAxle(s));
  const psiWant = o[2] + clamp(Math.atan(0.12 * lat), -0.5, 0.5);
  const phi = wrap(s.th - s.psi), phiWant = clamp(-2.2 * wrap(psiWant - s.psi), -0.55, 0.55);
  const delta = Math.atan(P.wheelbase / P.kingpinToAxle * Math.sin(phi)) - 1.4 * (phiWant - phi);
  const vt = remain < 0.05 ? 0 : clamp(0.35 + 0.25 * remain, 0.35, 1.6);
  return { steer: steerFor(s, delta), ...pedals(bot, s, vt) };
}

// Backs the bobtail's fifth wheel along axis o toward its origin (the kingpin).
function reverseTractor(bot, s, o, remain) {
  if (s.gear > 0) return shift(bot, s, -1);
  const [, lat] = local(o, Sim.hitch(s));
  const thWant = o[2] + clamp(Math.atan(0.5 * lat), -0.6, 0.6);
  const r = 1.5 * wrap(thWant - s.th), v = Math.min(-0.3, s.v);
  const delta = Math.atan(r * P.wheelbase / v);
  const vt = clamp(0.25 + 0.2 * remain, 0.25, 1.2);
  return { steer: steerFor(s, delta), ...pedals(bot, s, vt) };
}

// ---------- Maneuvers per step kind ----------

// Reverse into an axis o = [x, y, heading the rig faces at the end]: follow the route to the mission's staging
// point (across the access road from the target), line up on the axis there with a Dubins path and a straight
// pull-up, then back in; pull up farther and retry if the line is lost.
function lineUpAndBack(bot, s, run, o, opts) {
  const m = bot.m;
  if (!m.phase) m.phase = 'go';
  if (m.phase === 'go') {
    const r = Missions.route(run);
    if (dist([s.x, s.y], opts.stage) > 70 && r.length > 2) return forward(bot, s, resample(r.slice(0, -1)), 30, false);
    m.phase = 'plan';
  }
  if (m.phase === 'plan') {
    if (Math.abs(s.v) > 0.2 || s.gear < 0) return s.gear < 0 ? shift(bot, s, 1) : { steer: 0, ...pedals(bot, s, 0) };
    // The staging point projected onto the axis, so the pull-up runs along it. The pull-up stops short of
    // whatever stands across the court, and the line-up tries a few staging distances before giving up.
    const out0 = Math.max(local(o, opts.stage)[0], opts.min), want = opts.pull + 12 * (m.tries || 0);
    const ghost = { psi: o[2], coupled: s.coupled, trailers: s.trailers, knocked: s.knocked };
    // How far out along the axis the ground is clear: the staging point may lie across the access road, and
    // whatever stands beyond it caps the pull-up.
    let clear = 30;
    while (clear < 200 && pathClear(ghost, resample([ahead(o, 22), ahead(o, clear + 5)], 1))) clear += 5;
    const top = Math.max(opts.min * 0.75, Math.min(out0, clear - 12));
    let best = null;
    for (const out of [top, top - 10, top + 10, top - 20, top + 20]) {
      if (out < opts.min * 0.75 || out > clear - 12) continue;
      const pull = Math.min(want, clear - out);
      const q = ahead(o, out), path = plan(s, [q[0], q[1], o[2]], opts.R);
      if (path) { best = path.concat([ahead(o, out + pull)]); break; }
      if (!best) best = [[s.x, s.y], q, ahead(o, out + pull)];
    }
    m.path = resample(best || [[s.x, s.y], ahead(o, out0), ahead(o, out0 + want)], 1);
    m.phase = 'stage';
  }
  if (m.phase === 'stage') {
    const { steer, remain } = pursue(s, m.path, s.coupled ? 6 : 4);
    if (remain > 0.5) return { steer, ...pedals(bot, s, Math.min(s.coupled ? 3.5 : 3, Math.sqrt(2 * 0.5 * remain) + 0.2)) };
    if (Math.abs(s.v) > 0.05) return { steer, ...pedals(bot, s, 0) };
    m.phase = 'back';
  }
  if (m.phase === 'back') {
    const remain = opts.remain(s);
    const [, lat] = local(o, opts.point(s));
    const lost = remain < 25 && Math.abs(lat) > 2.5 || Math.abs(wrap(s.th - s.psi)) > 0.9;
    if (lost && (m.tries || 0) < 4) { m.tries = (m.tries || 0) + 1; m.phase = 'plan'; return shift(bot, s, 1); }
    return s.coupled && opts.trailer ? reverseTrailer(bot, s, o, remain) : reverseTractor(bot, s, o, remain);
  }
  return hold();
}

// Drive forward onto pose o: follow the route to near the approach point, then a Dubins path to 32 m short
// of o on its axis and straight in, stopping with the rear axle on o.
function pullInto(bot, s, run, o, approach) {
  if (s.gear < 0) return shift(bot, s, 1);
  if (!bot.m.path) {
    const r = Missions.route(run);
    if (dist([s.x, s.y], approach) > 60 && r.length > 2) return forward(bot, s, resample(r.slice(0, -1)), 30, false);
    if (Math.abs(s.v) > 3) return { steer: 0, ...pedals(bot, s, 2.5) };
    const back = ahead(o, -32), path = plan(s, [back[0], back[1], o[2]], s.coupled ? 20 : 9);
    bot.m.path = resample((path || [[s.x, s.y], back]).concat([[o[0], o[1]]]), 1);
  }
  const { steer, remain } = pursue(s, bot.m.path, 4);
  const [a] = local(o, [s.x, s.y]);
  return { steer, ...pedals(bot, s, a > -0.15 ? 0 : Math.min(3, Math.sqrt(2 * 0.5 * Math.max(0, -a - 0.1)) + 0.1, remain + 0.3)) };
}

const MANEUVERS = {
  drive: (bot, s, run) => forward(bot, s, resample(Missions.route(run)), 30, false),
  timed: (bot, s, run) => forward(bot, s, resample(Missions.route(run)), 30, false),
  hold: (bot, s, run) => { const r = Missions.route(run); return r.length > 1 && length(r) > 1 ? forward(bot, s, resample(r), 30, true) : hold(); },
  wait: () => hold(),
  charge: () => hold(),
  uncouple: (bot, s) => Math.abs(s.v) > 0.05 ? { steer: 0, ...pedals(bot, s, 0) } : { ...hold(), actions: { uncouple: true } },
  bumps(bot, s, run, st) {
    const cap = 9 * MPH, [a] = local([st.o.x, st.o.y, st.o.heading], [s.x + P.tractorFront * Math.cos(s.th), s.y + P.tractorFront * Math.sin(s.th)]);
    const vmax = st.inside ? cap : Math.sqrt(cap * cap + 2 * 0.8 * Math.max(0, -(a + st.half) - 4));
    return forward(bot, s, resample(Missions.route(run)), vmax, false);
  },
  uturn: (bot, s, run) => forward(bot, s, resample(Missions.route(run)), 3.2, false),
  sprint(bot, s, run, st) {
    if (st.t === null && !st.ready) return pullInto(bot, s, run, [st.from.x, st.from.y, st.from.heading], ahead([st.from.x, st.from.y, st.from.heading], -30));
    const r = resample(Missions.route(run));
    const { steer } = pursue(s, r, clamp(0.8 * s.v + 8, 8, 30));
    return st.t === null && Math.abs(s.v) > 0.3 ? { steer, ...pedals(bot, s, 0) } : { steer, throttle: 1, brake: 0 };
  },
  stopbox(bot, s, run, st) {
    const r = Missions.route(run), o = [st.box.x, st.box.y, st.box.heading], [a] = local(o, [s.x, s.y]);
    const pts = resample(r.length > 1 ? r : [[s.x, s.y], ahead(o, 5)]);
    const look = clamp(0.8 * Math.abs(s.v) + 6, 5, 30), { steer, near } = pursue(s, pts, look);
    const vt = a > -0.2 ? 0 : Math.min(pathSpeed(s, pts, near, 30, false), Math.sqrt(2 * 1.0 * Math.max(0, -a - 0.2)));
    return { steer, ...pedals(bot, s, vt) };
  },
  park(bot, s, run, st) {
    const o = [st.to.x, st.to.y, st.to.heading];
    if (st.reverse) {
      const rear = ahead(o, -P.hitchOffset - (P.trailerLength - P.kingpinToFront));
      return lineUpAndBack(bot, s, run, [rear[0], rear[1], o[2]], {
        stage: st.approach, min: 40, pull: 30, R: 20, trailer: true, point: trailerAxle, remain: s2 => Math.max(0, local(o, [s2.x, s2.y])[0] - 0.05) });
    }
    return pullInto(bot, s, run, o, st.approach);
  },
  dock(bot, s, run, st) {
    const o = [st.door.x, st.door.y, st.door.heading];
    return lineUpAndBack(bot, s, run, o, {
      stage: st.approach, min: 40, pull: 35, R: 20, trailer: true, point: trailerAxle, remain: s2 => { const r = Sim.trailerRear(s2); return Math.max(0, local(o, r)[0] - 1.0); } });
  },
  couple(bot, s, run, st) {
    const o = [st.k.x, st.k.y, st.k.heading];
    return lineUpAndBack(bot, s, run, o, {
      stage: st.approach, min: 10, pull: 8, R: 9, trailer: false, point: s2 => Sim.hitch(s2), remain: s2 => Math.max(0, local(o, Sim.hitch(s2))[0]) });
  },
};

// ---------- Runner ----------

function drive(id, { snapshotAt = null, inputs = null } = {}) {
  let run = Missions.create(id, MAP);
  const bot = { sd: 0, m: {}, step: 0 }, log = [], notes = [];
  let frames = 0, us = 0, lastStep = 0, lastProgress = 0, mark = [run.s.x, run.s.y];
  while (!run.done && !run.failed && run.s.time < 60 * CAP_MIN * 1.5) {
    if (snapshotAt !== null && frames === snapshotAt) run = Missions.restore(Missions.snapshot(run), MAP);
    const st = Missions.step(run);
    if (run.step !== bot.step) { bot.step = run.step; bot.m = {}; }
    const input = inputs ? inputs[frames] : bot.recover ? recover(bot, run.s) : MANEUVERS[st.kind](bot, run.s, run, st);
    if (!inputs) log.push(input);
    const t0 = process.hrtime.bigint();
    const events = Missions.update(run, input, DT);
    us += Number(process.hrtime.bigint() - t0) / 1e3;
    frames++;
    for (const e of events) {
      if (e.type === 'section') notes.push(`${e.text} ${e.value ?? ''}${e.unit ? ' ' + e.unit : ''} ${e.verdict}`);
      if (e.type === 'sim' && (e.id === 'collision' || e.id === 'jackknife' || e.id === 'barrel')) notes.push(`${e.id} @${Math.round(run.s.time)}s ${st.kind}`);
      // A collision is a penalty, not the end: back off the way the rig came, then start the manoeuvre afresh.
      if (!inputs && e.type === 'sim' && (e.id === 'collision' || e.id === 'jackknife') && !bot.recover) {
        bot.recover = { gear: run.s.gear > 0 ? -1 : 1, d0: null, tries: (bot.m.tries || 0) + 1 };
      }
      if (e.type === 'fail') notes.push(`FAIL ${e.text}`);
      if (TRACE && e.type !== 'sim' || TRACE && e.id !== 'bump') trace(run, st, `${e.type} ${e.id} ${e.text ?? ''} ${e.value ?? ''}`);
    }
    if (TRACE && frames % 120 === 0) trace(run, st, bot.m.phase || '');
    // Watchdog: three sim minutes in one step without moving 30 m means the bot is stuck.
    if (run.step !== lastStep || dist(mark, [run.s.x, run.s.y]) > 30) { lastStep = run.step; lastProgress = run.s.time; mark = [run.s.x, run.s.y]; }
    if (run.s.time - lastProgress > 180) { const g = Sim.gradient(W, run.s.x, run.s.y), last = log[log.length - 1] || {};
      notes.push(`stuck in ${st.kind} ${st.id} grade ${(Math.hypot(g[0], g[1]) * 100).toFixed(0)}% throttle ${(last.throttle ?? 0).toFixed(2)} brake ${(last.brake ?? 0).toFixed(2)} drive ${run.s.drive} offRoad ${run.s.offRoad} hits ${run.s.collisions}`); break; }
  }
  return { run, notes, frames, us: us / frames, log };
}

// Backs off about 4 m in the other gear after a collision, then hands back with a fresh manoeuvre.
function recover(bot, s) {
  const r = bot.recover;
  if (s.gear !== r.gear) return shift(bot, s, r.gear);
  if (!r.d0) r.d0 = [s.x, s.y];
  if (dist(r.d0, [s.x, s.y]) < 4) return { steer: 0, ...pedals(bot, s, 1) };
  if (Math.abs(s.v) > 0.05) return { steer: 0, ...pedals(bot, s, 0) };
  bot.m = { tries: r.tries };
  bot.recover = null;
  return hold();
}

function trace(run, st, what) {
  const s = run.s, f = n => n.toFixed(1);
  console.log(`  t=${f(s.time)} ${st.kind}/${st.id} x=${f(s.x)} y=${f(s.y)} th=${Math.round(s.th * 57.3)} psi=${Math.round(s.psi * 57.3)} v=${f(s.v)} gear=${s.gear} ${what}`);
}

const args = process.argv.slice(2), check = args.includes('--check'), ids = args.filter(a => !a.startsWith('--'));
const list = Missions.LIST.filter(m => !ids.length || ids.includes(m.id));
const rows = [];
let ok = true, longest = 0, usSum = 0, frameSum = 0;
for (const m of list) {
  const { run, notes, frames, us, log } = drive(m.id);
  const r = Missions.result(run), min = run.s.time / 60;
  let same = '';
  if (check) {
    const a = drive(m.id, { inputs: log }), b = drive(m.id, { inputs: log, snapshotAt: Math.floor(frames / 2) });
    const ref = Missions.snapshot(run);
    same = Missions.snapshot(a.run) === ref && Missions.snapshot(b.run) === ref ? 'yes' : 'NO';
    if (same !== 'yes') ok = false;
  }
  ok = ok && run.done && min <= CAP_MIN;
  longest = Math.max(longest, min);
  usSum += us * frames; frameSum += frames;
  rows.push([m.n, m.id, run.done ? 'yes' : 'NO', min.toFixed(1), `${(m.parSec / 60).toFixed(1)}`, r.stars, r.score, us.toFixed(1), same, notes.join('; ')]);
}
const head = ['#', 'mission', 'done', 'sim min', 'par min', 'stars', 'score', 'us/update', ...(check ? ['replay=='] : []), 'notes'];
const table = [head, ...rows.map(r => check ? r : r.filter((_, i) => i !== 8))];
const widths = head.map((_, i) => Math.max(...table.map(r => String(r[i]).length)));
for (const r of table) console.log(r.map((c, i) => i === r.length - 1 ? c : String(c).padEnd(widths[i])).join('  '));
console.log(`longest ${longest.toFixed(1)} sim min (cap ${CAP_MIN}); mean ${(usSum / frameSum).toFixed(1)} us per Missions.update over ${frameSum} updates`);
console.log(ok ? 'mission bot: PASS' : 'mission bot: FAIL');
process.exitCode = ok ? 0 : 1;
