// Traffic: semis, box trucks, pickups and cars on the map's public roads, around the player. Each vehicle keeps its
// lane, follows the one ahead (and the player) with the Intelligent Driver Model, and carries on into the next road
// at a road's end. Vehicles appear and leave out past 350 m, so the road near the player is always busy and never
// pops. Their outlines go into the sim world's `movers`, so the player can hit them.
// Sim (x, y) maps to Three (x, elevation, y). Local +X is forward.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const STEP = 3, LANE = 3.65, MPH = 0.44704;
const NEAR = 350, FAR = 1300, LEAVE = 1500;   // m from the player: spawn band, and where a vehicle leaves
const LOOK = 90;                               // m ahead each driver watches
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Vehicle kinds. Lengths from the rear axle (or the drive tandem's centre): front ahead, rear behind. Trailers hang
// from the fifth wheel `hitch` ahead of that axle. IDM: a (m/s^2), b (m/s^2), gap time T (s), standstill gap s0 (m).
const KINDS = {
  sleeper: { front: 5.7, rear: 1.9, width: 2.55, trailer: true, hitch: 0.3, a: 0.5, b: 1.8, T: 2.2, s0: 6, pace: 0.95, weight: 30 },
  semi: { front: 6.1, rear: 1.2, width: 2.6, trailer: true, hitch: 0.3, a: 0.8, b: 1.8, T: 2.2, s0: 6, pace: 0.97, weight: 10 },
  boxTruck: { front: 5.4, rear: 3.2, width: 2.5, trailer: false, a: 0.7, b: 1.8, T: 2.0, s0: 5, pace: 0.95, weight: 12 },
  pickup: { front: 3.95, rear: 1.75, width: 2.0, trailer: false, a: 1.6, b: 2.5, T: 1.5, s0: 3, pace: 1.04, weight: 26 },
  sedan: { front: 3.6, rear: 1.15, width: 1.85, trailer: false, a: 1.8, b: 2.5, T: 1.4, s0: 3, pace: 1.06, weight: 22 },
};
const TRAILER = { kingpin: 1.0, axle: 12.5, length: 16.2, width: 2.6 };   // 53 ft van: kingpin 1 m behind its nose
const PAINT = {
  sleeper: ['#a5221c', '#1f3f7a', '#f2f2ee', '#16181b', '#5d6a73', '#c9a227', '#2f5b3a'],
  semi: ['#f3f4f2'],
  boxTruck: ['#f2f2ee', '#e8e6df', '#2b4f8a'],
  pickup: ['#f2f2ee', '#1d1f22', '#7c8288', '#7a1f1c', '#2c3f5c', '#b5b0a5'],
  sedan: ['#e9e9e6', '#25272a', '#8c9196', '#5a1d1d', '#30466a', '#a9a59b'],
};
const TRAILER_PAINT = ['#f2f2ee', '#e9e8e2', '#dfe1e3', '#f2f2ee', '#c9ccd0'];

// ---------- Models: a painted part (instance colour) and a fixed part (vertex colours) per kind ----------
function part(list, w, h, d, x, y, z, color) {   // box: w along X (forward), h up, d across; base at y; no colour: painted
  const g = new T.BoxGeometry(w, h, d).translate(x, y + h / 2, z).toNonIndexed();
  const c = new T.Color(color || '#ffffff'), n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new T.BufferAttribute(col, 3)); g.deleteAttribute('uv');
  list.push(g);
}
function wheel(list, x, z, r = 0.52, w = 0.3) {
  const g = new T.CylinderGeometry(r, r, w, 14).rotateX(Math.PI / 2).translate(x, r, z).toNonIndexed();
  const n = g.attributes.position.count, col = new Float32Array(n * 3).fill(0.06);
  g.setAttribute('color', new T.BufferAttribute(col, 3)); g.deleteAttribute('uv');
  list.push(g);
}
const DARK = '#16181b', GLASS = '#0e141a', CHROME = '#b9bcbf', LAMP = '#f4f1e6', TAIL = '#7a0f12';
function axles(fixed, xs, width, dual) {
  for (const x of xs) for (const side of [-1, 1]) wheel(fixed, x, side * (width / 2 - (dual ? 0.3 : 0.18)), dual ? 0.52 : 0.38, dual ? 0.6 : 0.26);
}
const MODELS = {
  sleeper(paint, fixed) {   // conventional long-nose tractor with a sleeper box
    part(fixed, 7.4, 0.5, 1.1, 1.85, 0.55, 0, DARK);                  // frame rails
    part(paint, 1.9, 1.15, 2.2, 4.55, 1.05, 0, 0);                    // hood
    part(fixed, 0.25, 1.0, 1.2, 5.55, 1.05, 0, CHROME);               // grille
    part(fixed, 0.3, 0.35, 2.45, 5.6, 0.7, 0, CHROME);                // bumper
    part(paint, 1.9, 1.9, 2.45, 2.65, 1.05, 0, 0);                    // cab
    part(fixed, 0.06, 0.85, 2.2, 3.62, 2.05, 0, GLASS);               // windscreen
    for (const s of [-1, 1]) part(fixed, 0.9, 0.7, 0.04, 2.9, 2.1, s * 1.24, GLASS);
    part(paint, 1.6, 2.35, 2.45, 0.9, 1.05, 0, 0);                    // sleeper
    part(paint, 1.2, 0.5, 2.3, 2.4, 2.95, 0, 0);                      // roof fairing
    for (const s of [-1, 1]) part(fixed, 0.15, 2.3, 0.15, 1.9, 1.0, s * 1.15, CHROME);   // stacks
    part(fixed, 1.0, 0.1, 1.0, -0.3, 1.1, 0, '#8c9094');              // fifth wheel
    for (const s of [-1, 1]) part(fixed, 0.04, 0.18, 0.3, 5.75, 1.15, s * 0.85, LAMP);
    axles(fixed, [4.95], 2.45, false); axles(fixed, [0.65, -0.65], 2.5, true);
  },
  semi(paint, fixed) {   // a cab-forward electric semi, the same family as the player's
    part(fixed, 6.8, 0.5, 1.2, 2.3, 0.5, 0, DARK);
    part(paint, 3.5, 2.6, 2.55, 4.35, 0.6, 0, 0);                     // cab
    part(paint, 2.6, 1.4, 2.5, 4.0, 3.2, 0, 0);                       // roof fairing
    part(fixed, 0.06, 1.3, 2.3, 6.12, 2.0, 0, GLASS);                 // wraparound windscreen
    part(fixed, 0.06, 0.08, 2.4, 6.13, 1.3, 0, LAMP);                 // light bar
    part(fixed, 0.3, 0.45, 2.5, 6.0, 0.4, 0, DARK);
    part(fixed, 1.0, 0.1, 1.0, -0.3, 1.1, 0, '#8c9094');
    axles(fixed, [4.9], 2.5, false); axles(fixed, [0.7, -0.7], 2.5, true);
  },
  boxTruck(paint, fixed) {   // cabover with a straight box
    part(fixed, 8.4, 0.45, 1.1, 1.1, 0.55, 0, DARK);
    part(paint, 1.9, 2.0, 2.35, 4.45, 0.85, 0, 0);                    // cab
    part(fixed, 0.06, 0.9, 2.1, 5.42, 1.85, 0, GLASS);
    part(fixed, 0.25, 0.3, 2.4, 5.45, 0.55, 0, CHROME);
    part(fixed, 6.1, 2.55, 2.5, 0.25, 1.05, 0, '#ecebe6');   // the box stays white
    part(fixed, 0.05, 0.12, 2.4, -3.22, 1.2, 0, TAIL);
    axles(fixed, [4.4], 2.35, false); axles(fixed, [0], 2.45, true);
  },
  pickup(paint, fixed) {
    part(paint, 5.6, 0.75, 2.0, 1.1, 0.5, 0, 0);                      // body
    part(paint, 1.8, 0.7, 1.9, 1.15, 1.25, 0, 0);                     // cab
    part(fixed, 0.06, 0.55, 1.7, 2.1, 1.3, 0, GLASS);
    for (const s of [-1, 1]) part(fixed, 1.4, 0.45, 0.04, 1.15, 1.35, s * 0.96, GLASS);
    part(fixed, 0.2, 0.25, 2.0, 3.9, 0.45, 0, CHROME);
    part(fixed, 0.04, 0.12, 1.8, -1.78, 0.95, 0, TAIL);
    axles(fixed, [3.4, 0], 2.0, false);
  },
  sedan(paint, fixed) {
    part(paint, 4.7, 0.65, 1.85, 1.22, 0.32, 0, 0);
    part(paint, 2.4, 0.5, 1.7, 1.0, 0.97, 0, 0);
    part(fixed, 0.06, 0.42, 1.55, 2.24, 1.0, 0, GLASS);
    part(fixed, 0.06, 0.4, 1.55, -0.24, 1.0, 0, GLASS);
    for (const s of [-1, 1]) part(fixed, 2.0, 0.38, 0.04, 1.0, 1.02, s * 0.86, GLASS);
    part(fixed, 0.04, 0.1, 1.7, -1.17, 0.78, 0, TAIL);
    axles(fixed, [2.8, 0], 1.85, false);
  },
  trailer(paint, fixed) {   // origin at the kingpin
    const mid = TRAILER.kingpin - TRAILER.length / 2;
    part(paint, TRAILER.length, 2.85, TRAILER.width, mid, 1.25, 0, 0);
    part(fixed, 3.2, 0.5, 1.4, -TRAILER.axle, 0.75, 0, DARK);
    for (const s of [-1, 1]) part(fixed, 0.15, 1.25, 0.15, -2.8, 0, s * 0.95, DARK);   // landing gear
    part(fixed, 0.05, 0.22, 2.3, mid - TRAILER.length / 2 - 0.03, 1.35, 0, TAIL);
    part(fixed, TRAILER.length - 4, 0.25, 0.05, mid + 0.5, 1.0, 1.31, '#d9d9d4');      // side skirts
    part(fixed, TRAILER.length - 4, 0.25, 0.05, mid + 0.5, 1.0, -1.31, '#d9d9d4');
    axles(fixed, [-TRAILER.axle + 0.65, -TRAILER.axle - 0.65], TRAILER.width, true);
  },
};

// ---------- Lanes ----------
// Every non-ramp public road, resampled every STEP metres. A one-way road has its painted lanes; a two-way road has
// one lane each way. Yard roads stay clear for the player's missions.
function lanes(MAP, roadClass) {
  const out = [];
  for (const r of MAP.roads) {
    const cls = roadClass(r);
    if (cls.yard || /ramp/i.test(r.name) || !(r.speed > 0)) continue;
    const pts = r.pts, cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const len = cum.at(-1); if (len < 150) continue;
    const n = Math.ceil(len / STEP) + 1, x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
    for (let k = 0, i = 0; k < n; k++) {
      const s = Math.min(len, k * STEP);
      while (i < pts.length - 2 && cum[i + 1] < s) i++;
      const t = (s - cum[i]) / (cum[i + 1] - cum[i] || 1);
      x[k] = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t; y[k] = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
      z[k] = pts[i][2] + (pts[i + 1][2] - pts[i][2]) * t;
    }
    const road = { id: r.id, len, n, x, y, z, speed: r.speed };
    const h = r.width / 2;
    if (cls.oneWay) {   // same layout as world.js paints: lanes counted from the yellow left edge
      const count = Math.max(1, Math.min(3, Math.floor((r.width - 1) / LANE))), inner = clamp((r.width - count * LANE) / 3, 0.3, 1.2);
      for (let i = 0; i < count; i++) out.push({ road, dir: 1, off: h - inner - (i + 0.5) * LANE, right: i === count - 1, vehicles: [] });
    } else {
      out.push({ road, dir: 1, off: -Math.min(LANE / 2, h / 2), right: true, vehicles: [] });
      out.push({ road, dir: -1, off: -Math.min(LANE / 2, h / 2), right: true, vehicles: [] });
    }
  }
  // Where a lane ends, the lane it flows into: a lane whose start is within 20 m, heading within 45 degrees.
  const ends = l => { const k = l.dir > 0 ? l.road.n - 1 : 0, j = l.dir > 0 ? k - 1 : 1; return [l.road.x[k], l.road.y[k], Math.atan2(l.road.y[k] - l.road.y[j], l.road.x[k] - l.road.x[j])]; };
  const starts = l => { const k = l.dir > 0 ? 0 : l.road.n - 1, j = l.dir > 0 ? 1 : k - 1; return [l.road.x[k], l.road.y[k], Math.atan2(l.road.y[j] - l.road.y[k], l.road.x[j] - l.road.x[k])]; };
  for (const a of out) {
    const [ex, ey, eh] = ends(a);
    let best = null, bd = 20;
    for (const b of out) {
      if (b.road === a.road) continue;
      const [sx, sy, sh] = starts(b), d = Math.hypot(sx - ex, sy - ey), turn = Math.abs(Math.atan2(Math.sin(sh - eh), Math.cos(sh - eh)));
      if (turn < Math.PI / 4 && d + Math.abs(b.off - a.off) * 2 < bd) { bd = d + Math.abs(b.off - a.off) * 2; best = b; }
    }
    a.next = best;
  }
  return out;
}

// Pose on a lane at distance s from its start: [x, y, heading].
function pose(lane, s) {
  const r = lane.road, u = clamp(lane.dir > 0 ? s : r.len - s, 0, r.len), f = u / STEP;
  const k = Math.min(r.n - 2, Math.floor(f)), t = f - k;
  const x = r.x[k] + (r.x[k + 1] - r.x[k]) * t, y = r.y[k] + (r.y[k + 1] - r.y[k]) * t;
  const a = Math.max(0, k - 2), b = Math.min(r.n - 1, k + 3);
  let tx = r.x[b] - r.x[a], ty = r.y[b] - r.y[a]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
  const nx = ty, ny = -tx;   // left of the road's own direction
  const ox = x + nx * lane.off * lane.dir, oy = y + ny * lane.off * lane.dir;
  return [ox, oy, lane.dir > 0 ? Math.atan2(ty, tx) : Math.atan2(-ty, -tx), r.z[k] + (r.z[k + 1] - r.z[k]) * t];
}

// createTraffic(scene, MAP, ground, roadClass, { count, maxGrade }) -> { update(dt, player), reset(), movers, count }.
// player: { x, y, th, v, shapes: [[x, y]...][] } (the rig's outlines, from sim.js).
export function createTraffic(scene, MAP, ground, roadClass, { count = 24, seed = 7, maxGrade = 0.08 } = {}) {
  let rs = seed >>> 0 || 1;
  const rand = () => { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return (rs >>> 0) / 4294967296; };
  const pick = list => list[Math.floor(rand() * list.length)];
  const L = lanes(MAP, roadClass);

  // One instanced mesh per kind and part: painted (instance colour), fixed (vertex colour), and the box truck's box.
  const paintMat = new T.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.1, vertexColors: true });
  const fixedMat = new T.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55, metalness: 0.2, vertexColors: true });
  const meshes = {};
  assemble(meshes, scene, paintMat, fixedMat, count);

  const cars = [];   // { kind, lane, s, v, v0, paint, trailerPaint, alive }
  const weights = Object.entries(KINDS).map(([k, d]) => [k, d.weight]), total = weights.reduce((a, w) => a + w[1], 0);
  const rollKind = () => { let r = rand() * total; for (const [k, w] of weights) if ((r -= w) < 0) return k; return 'sedan'; };
  const color = new T.Color(), dummy = new T.Object3D(); dummy.rotation.order = 'YZX';
  const movers = [];

  // Lanes passing within 250 m of the player, refreshed each second: most vehicles spawn on these, so the road the
  // player is on stays busy while the rest of the map gets a few.
  let near = [], nearClock = 0;
  function refreshNear(px, py) {
    near = L.filter(l => { const r = l.road; for (let k = 0; k < r.n; k += 8) if (Math.hypot(r.x[k] - px, r.y[k] - py) < 250) return true; return false; });
  }
  function trySpawn(px, py) {
    for (let tries = 0; tries < 12; tries++) {
      const pool = near.length && rand() < 0.8 ? near : L;
      const lane = pool[Math.floor(rand() * pool.length)], s = rand() * lane.road.len, [x, y] = pose(lane, s), d = Math.hypot(x - px, y - py);
      if (d < NEAR || d > FAR) continue;
      const kind = rollKind(), K = KINDS[kind];
      if ((kind === 'sleeper' || kind === 'semi' || kind === 'boxTruck') && !lane.right && rand() < 0.8) continue;   // trucks keep right
      if (lane.vehicles.some(c => Math.abs(c.s - s) < 70)) continue;
      const v0 = lane.road.speed * K.pace * (0.95 + rand() * 0.08);
      const c = { kind, K, lane, s, v: v0, v0, paint: pick(PAINT[kind]), trailerPaint: pick(TRAILER_PAINT) };
      lane.vehicles.push(c); cars.push(c);
      return;
    }
  }
  function leave(c) { c.lane.vehicles.splice(c.lane.vehicles.indexOf(c), 1); cars.splice(cars.indexOf(c), 1); }

  // Gap ahead along the lane to the nearest vehicle or player outline, and the speed of what is there.
  function ahead(c, x, y, h, player) {
    let gap = Infinity, lead = 0;
    const front = c.s + c.K.front;
    for (const o of c.lane.vehicles) {
      if (o === c || o.s <= c.s) continue;
      const g = o.s - o.K.rear - (o.K.trailer ? TRAILER.axle + 2 : 0) - front;
      if (g < gap) { gap = g; lead = o.v; }
    }
    if (c.lane.next && gap === Infinity) {   // across a road join
      for (const o of c.lane.next.vehicles) {
        const g = c.lane.road.len - front + o.s - o.K.rear - (o.K.trailer ? TRAILER.axle + 2 : 0);
        if (g < gap) { gap = g; lead = o.v; }
      }
    }
    if (player) {
      // Points every metre or so along each edge of the player's outlines, so a trailer across the lane counts even
      // when all four of its corners are outside it.
      const fx = Math.cos(h), fy = Math.sin(h);
      for (const sh of player.shapes) for (let i = 0; i < sh.length; i++) {
        const [ax, ay] = sh[i], [bx, by] = sh[(i + 1) % sh.length], n = Math.ceil(Math.hypot(bx - ax, by - ay));
        for (let k = 0; k < n; k++) {
          const dx = ax + (bx - ax) * k / n - x, dy = ay + (by - ay) * k / n - y, along = dx * fx + dy * fy, lat = -dx * fy + dy * fx;
          if (along > 0 && along < LOOK && Math.abs(lat) < c.K.width / 2 + 0.6) {
            const g = along - c.K.front;
            if (g < gap) { gap = g; lead = Math.max(0, player.v * Math.cos(player.th - h)); }
          }
        }
      }
    }
    return [gap, lead];
  }

  function update(dt, player) {
    if (dt <= 0) return;
    dt = Math.min(dt, 0.1);
    const px = player.x, py = player.y;
    if ((nearClock -= dt) <= 0) { nearClock = 1; refreshNear(px, py); }
    while (cars.length < count) { const n = cars.length; trySpawn(px, py); if (cars.length === n) break; }
    movers.length = 0;
    const counts = {};
    for (const c of cars.slice()) {
      const [x, y, h] = pose(c.lane, c.s);
      if (Math.hypot(x - px, y - py) > LEAVE) { leave(c); continue; }
      // Intelligent Driver Model: free-road acceleration toward v0, braking for the gap ahead.
      const [gap, lead] = ahead(c, x, y, h, player), K = c.K;
      const sStar = K.s0 + Math.max(0, c.v * K.T + c.v * (c.v - lead) / (2 * Math.sqrt(K.a * K.b)));
      const acc = K.a * (1 - (c.v / c.v0) ** 4 - (gap < Infinity ? (sStar / Math.max(gap, 0.1)) ** 2 : 0));
      c.v = clamp(c.v + clamp(acc, -8, K.a) * dt, 0, c.v0 * 1.1);
      c.s += c.v * dt;
      if (c.s > c.lane.road.len) {
        const next = c.lane.next;
        if (!next || Math.hypot(x - px, y - py) > NEAR && rand() < 0.3) { leave(c); continue; }
        c.s -= c.lane.road.len; c.lane.vehicles.splice(c.lane.vehicles.indexOf(c), 1); c.lane = next; next.vehicles.push(c);
      }
      draw(c, counts, h);
    }
    show(counts);
  }
  function show(counts) {
    for (const name in meshes) {
      const m = meshes[name], n = counts[name] || 0;
      for (const part of [m.paint, m.fixed]) if (part) { part.count = n; part.instanceMatrix.needsUpdate = true; if (part.instanceColor) part.instanceColor.needsUpdate = true; }
    }
  }

  // Sets a body on the road on three contacts and writes its instances. ref is its lane's road height, so where roads
  // overlap (an interchange) the body stays on its own road. Where two roads meet at different heights, a contact can
  // still land on the other one, so the lean is capped at the steepest grade the dynamics allow.
  const lean = (dz, d) => Math.atan(clamp(dz / d, -maxGrade, maxGrade));
  function setOn(name, x, y, heading, len, counts, paint, ref) {
    const c = Math.cos(heading), n = Math.sin(heading), m = meshes[name], i = counts[name] = (counts[name] || 0);
    const e = ground.heightAt(x, y, ref), w = 1.1;
    const left = ground.heightAt(x - n * w, y + c * w, ref), right = ground.heightAt(x + n * w, y - c * w, ref);
    dummy.position.set(x, (left + right) / 2, y);
    dummy.rotation.set(lean(right - left, 2 * w), -heading, lean(ground.heightAt(x + c * len, y + n * len, ref) - e, len));
    dummy.updateMatrix();
    m.paint.setMatrixAt(i, dummy.matrix); m.fixed.setMatrixAt(i, dummy.matrix);
    m.paint.setColorAt(i, color.set(paint));
    counts[name] = i + 1;
  }
  function outline(x, y, heading, front, rear, width) {
    const c = Math.cos(heading), n = Math.sin(heading), h = width / 2;
    movers.push([[front, h], [-rear, h], [-rear, -h], [front, -h]].map(([a, b]) => [x + a * c - b * n, y + a * n + b * c]));
  }
  function draw(c, counts, h) {
    const [x, y, , z] = pose(c.lane, c.s), K = c.K;
    setOn(c.kind, x, y, h, 4, counts, c.paint, z);
    outline(x, y, h, K.front, K.rear, K.width);
    if (!K.trailer) return;
    // The trailer hangs from the fifth wheel and its tandem follows the lane behind: the heading points from a lane
    // point one axle-length back to the hitch, which tracks a curve the way a real trailer cuts it.
    const hx = x + Math.cos(h) * K.hitch, hy = y + Math.sin(h) * K.hitch, [bx, by] = pose(c.lane, Math.max(0, c.s + K.hitch - TRAILER.axle));
    const th = Math.atan2(hy - by, hx - bx);
    setOn('trailer', hx, hy, th, -TRAILER.axle, counts, c.trailerPaint, z);
    outline(hx - Math.cos(th) * (TRAILER.length / 2 - TRAILER.kingpin), hy - Math.sin(th) * (TRAILER.length / 2 - TRAILER.kingpin), th, TRAILER.length / 2, TRAILER.length / 2, TRAILER.width);
  }

  // A new run starts with an empty road: no car left over from the last run's place.
  function reset() { for (const c of cars.slice()) leave(c); movers.length = 0; show({}); }
  return { update, reset, movers, get count() { return cars.length; } };
}

// Builds every kind's instanced meshes once: the painted body takes a colour per instance, the rest its own.
function assemble(meshes, scene, paintMat, fixedMat, cap) {
  for (const name of [...Object.keys(KINDS), 'trailer']) {
    const paint = [], fixed = [];
    MODELS[name](paint, fixed);
    const mk = (list, material, colored) => {
      const m = new T.InstancedMesh(mergeGeometries(list), material, cap);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage); m.count = 0; m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      if (colored) m.setColorAt(0, new T.Color('#ffffff'));
      scene.add(m); return m;
    };
    meshes[name] = { paint: mk(paint, paintMat, true), fixed: mk(fixed, fixedMat, false) };
  }
}
