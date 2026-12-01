// Mission engine: a career of short trucking missions over map.js, stepped on sim.js. Pure: no DOM, storage or
// wall-clock. Classic script: window.Missions in the browser, module.exports in Node. Loads after map.js and sim.js.
//
// A mission is data: a start (pose, charge, trailers) and a list of steps. Each step names a kind from KINDS,
// the table that holds all step behaviour; every finished step is a scored section. A run is plain JSON (run.s
// is the sim state), so a snapshot is JSON.stringify and restore is JSON.parse plus a check.
(function (root) {
  'use strict';

  const Sim = typeof module !== 'undefined' && module.exports ? require('./sim.js') : root.Sim;
  const P = Sim.PARAMS, MPH = Sim.MPH, LB = 0.45359237, FULL = Sim.LOADS.full.cargo, MILE = 1609.344;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
  const box = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const ahead = (p, d, l = 0) => [p.x + d * Math.cos(p.heading) - l * Math.sin(p.heading), p.y + d * Math.sin(p.heading) + l * Math.cos(p.heading)];

  // ---------- Missions ----------
  // References: 'slot:id', 'dock:id', 'site:id', 'feature:id'; {road, at (m, negative from the end), dir, lat};
  // {at: reference, ahead, lat} offsets one along its heading. Repoint ids here when the map changes.
  const BAL = FULL;   // ballast that makes 82,000 lb gross
  const MISSIONS = [
    {
      id: 'validation', title: 'Validation pass', cargo: { label: 'Bobtail', kg: 0 }, estMin: 13, parSec: 770, pay: 450,
      brief: 'Shake down a new Semi: NVH bumps, a barrel U-turn, a stop box and a 0–60 run.',
      refKWhPerMi: 1.4, start: { at: 'slot:validation-start' },
      steps: [
        { kind: 'bumps', id: 'bumps-out', features: ['nvh-bump-1', 'nvh-bump-2'], dir: -1, capMph: 10, text: 'NVH bumps: 10 mph max' },
        { kind: 'uturn', id: 'uturn', at: 'slot:uturn', barrels: 'uturn-barrels', text: 'U-turn inside the barrels' },
        { kind: 'bumps', id: 'bumps-back', features: ['nvh-bump-1', 'nvh-bump-2'], dir: 1, capMph: 10, text: 'Back over the bumps' },
        { kind: 'stopbox', id: 'stop-box', at: 'slot:stop-box', text: 'Stop in the box' },
        { kind: 'sprint', id: 'zero-sixty', mph: 60, from: 'slot:zero-sixty-start', to: 'slot:zero-sixty-end',
          grades: [12, 15, 20], text: 'Floor it: 0–60 mph' },
        { kind: 'park', id: 'park', at: 'slot:outbound-1', text: 'Park in the validated row' },
      ],
    },
    {
      id: 'end-of-line', title: 'End of line', cargo: { label: 'Bobtail', kg: 0 }, estMin: 4, parSec: 250, pay: 250,
      brief: 'Drive a brand-new Semi out of the end-of-line bay and park it in the outbound rows.',
      refKWhPerMi: 1.4, start: { at: 'slot:eol-start' },
      steps: [
        { kind: 'drive', id: 'bay', to: { at: 'slot:eol-start', ahead: 120 }, radius: 10, label: 'Bay exit', text: 'Ease out of the bay' },
        { kind: 'park', id: 'park', at: 'slot:outbound-3', text: 'Park in outbound row 3' },
      ],
    },
    {
      id: 'top-up', title: 'Megacharger top-up', cargo: { label: 'Bobtail', kg: 0 }, estMin: 6, parSec: 340, pay: 300,
      brief: 'Back from a road test at 25%: charge to 80% at a Megacharger, then park.',
      refKWhPerMi: 1.4, start: { at: 'slot:zero-sixty-end', soc: 0.25 },
      steps: [
        { kind: 'park', id: 'stall', at: 'slot:mega-semi-2', label: 'Stall', text: 'Pull into Megacharger 2' },
        { kind: 'charge', id: 'charge', to: 0.8, sec: 45, text: 'Charging to 80%' },
        { kind: 'park', id: 'park', at: 'slot:outbound-5', text: 'Park in outbound row 5' },
      ],
    },
    {
      id: 'cells', title: 'Cells next door', cargo: { label: 'Battery cells', kg: 15000 }, estMin: 9, parSec: 520, pay: 600,
      brief: 'Hook a trailer of cells at the Gigafactory, back it into the Semi factory, unload and drop it.',
      refKWhPerMi: 2.4,
      start: { at: { at: 'dock:gigafactory-3', ahead: 55 }, trailers: [{ id: 'cells', dock: 'gigafactory-3', cargoKg: 15000 }] },
      steps: [
        { kind: 'couple', id: 'hook', trailer: 'cells', text: 'Back under the cells trailer' },
        { kind: 'dock', id: 'dock', at: 'dock:semi-factory-2', text: 'Back into Semi door 2' },
        { kind: 'wait', id: 'unload', sec: 40, cargoTo: 0, clockMin: 35, label: 'Unload', text: 'Unloading cell racks' },
        { kind: 'uncouple', id: 'drop', text: 'Drop the trailer' },
        { kind: 'drive', id: 'clear', to: { at: 'dock:semi-factory-2', ahead: 30 }, radius: 8, label: 'Pull clear', text: 'Pull clear of the door' },
      ],
    },
    {
      id: 'grade', title: 'Grade validation', cargo: { label: 'Ballast blocks', kg: BAL }, estMin: 10, parSec: 600, pay: 700,
      brief: 'At 82,000 lb, climb USA Parkway at speed, then come back down the other carriageway on regen.',
      refKWhPerMi: 2.2,
      start: { at: { road: 'usa-pkwy-seb', at: 2300, dir: 1, lat: 3 }, coupled: { id: 'ballast', cargoKg: BAL } },
      steps: [
        { kind: 'timed', id: 'climb', to: { road: 'usa-pkwy-seb', at: -40, dir: 1 }, radius: 30, measure: 'avgMph', grades: [35, 30, 24],
          label: 'Loaded climb', text: 'Climb USA Parkway at speed' },
        { kind: 'timed', id: 'descent', to: { road: 'usa-pkwy-nwb', at: -2000, dir: 1 }, radius: 30, measure: 'regenKWh', grades: [6, 4, 2],
          label: 'Regen descent', text: 'Come down on regen' },
        { kind: 'stopbox', id: 'finish', at: { road: 'usa-pkwy-nwb', at: -1950, dir: 1, lat: 3 }, len: 8, text: 'Stop at the foot' },
      ],
    },
    {
      id: 'drop-hook', title: 'Drop and hook', cargo: { label: 'Powerwall units', kg: 16000 }, estMin: 15, parSec: 910, pay: 1100,
      brief: 'Haul a loaded trailer to the Milan Drive warehouse, drop it at a door, hook an empty and bring it home.',
      refKWhPerMi: 2.0,
      start: { at: 'slot:outbound-2', coupled: { id: 'tric-load', cargoKg: 16000 },
        trailers: [{ id: 'tric-empty', dock: 'wh-milan-6', cargoKg: 0 }] },
      steps: [
        { kind: 'dock', id: 'drop-door', at: 'dock:wh-milan-2', text: 'Back into door 2' },
        { kind: 'uncouple', id: 'drop', text: 'Drop the loaded trailer' },
        { kind: 'couple', id: 'hook', trailer: 'tric-empty', text: 'Hook the empty at door 6' },
        { kind: 'drive', id: 'home', to: 'site:outbound', radius: 40, label: 'Return', text: 'Bring it home' },
      ],
    },
    {
      id: 'first-truck', title: 'First truck to the customer', cargo: { label: 'Customer Semi', kg: 0 }, estMin: 18, parSec: 1090, pay: 900,
      brief: 'Deliver a customer-livery Semi to Clark Ridge Beverage and stop on the handover mark.',
      refKWhPerMi: 1.2, start: { at: 'slot:outbound-6' },
      steps: [
        { kind: 'drive', id: 'campus', to: { road: 'usa-pkwy-nwb', at: -40, dir: 1 }, radius: 40, label: 'USA Parkway', text: 'Take USA Parkway to I-80' },
        { kind: 'timed', id: 'highway', to: { road: 'i80-wb', at: -3000, dir: 1 }, radius: 40, measure: 'kWhPerMi', grades: [1.3, 1.6, 2.0],
          label: 'Highway', text: 'Cruise I-80 westbound' },
        { kind: 'drive', id: 'sparks', to: 'site:customer-dc', radius: 60, label: 'Clark Ridge', text: 'Drive to Clark Ridge Beverage' },
        { kind: 'park', id: 'handover', at: 'slot:handover', label: 'Handover', text: 'Stop on the handover mark' },
      ],
    },
    {
      id: 'live-unload', title: 'Live unload', cargo: { label: 'Battery packs', kg: 18000 }, estMin: 13, parSec: 770, pay: 800,
      brief: 'Check in at Waltham Way, back into the assigned door, wait for the unload, sign and leave.',
      refKWhPerMi: 2.6,
      start: { at: 'slot:outbound-4', coupled: { id: 'packs', cargoKg: 18000 } },
      steps: [
        { kind: 'hold', id: 'gate', at: 'site:wh-waltham', radius: 25, sec: 4, label: 'Gate', text: 'Check in at the gate' },
        { kind: 'dock', id: 'door', at: 'dock:wh-waltham-3', text: 'Back into door 3' },
        { kind: 'wait', id: 'unload', sec: 45, cargoTo: 0, clockMin: 45, label: 'Unload', text: 'Live unload: 22 pallets' },
        { kind: 'wait', id: 'sign', sec: 4, label: 'Paperwork', text: 'Signing the bill of lading' },
        { kind: 'drive', id: 'leave', to: { at: 'dock:wh-waltham-3', ahead: 60 }, radius: 20, label: 'Depart', text: 'Pull out of the court' },
      ],
    },
    {
      id: 'longest-run', title: 'The long haul', cargo: { label: 'Canned beverages', kg: BAL }, estMin: 19, parSec: 1160, pay: 1400,
      brief: 'A full 82,000 lb load from Giga Nevada to Clark Ridge Beverage, over the scale, to door 3.',
      refKWhPerMi: 2.0,
      start: { at: 'slot:outbound-5', coupled: { id: 'bev', cargoKg: BAL } },
      steps: [
        { kind: 'hold', id: 'scale', at: 'slot:scale', radius: 12, sec: 4, reading: 'gross', label: 'Scale', text: 'Stop on the weigh station scale' },
        { kind: 'dock', id: 'door', at: 'dock:customer-dc-3', text: 'Back into door 3' },
        { kind: 'wait', id: 'unload', sec: 40, cargoTo: 0, clockMin: 40, label: 'Unload', text: 'Unloading beverages' },
      ],
    },
  ];
  const DEFS = Object.fromEntries(MISSIONS.map(m => [m.id, m]));
  const loadClass = kg => !kg ? 'bobtail' : kg > 0.6 * FULL ? 'full' : kg > 0.25 * FULL ? 'half' : 'empty';
  const LIST = MISSIONS.map((m, i) => ({
    id: m.id, n: i + 1, title: m.title, brief: m.brief, cargo: m.cargo,
    load: m.start.coupled || m.start.trailers ? loadClass(m.cargo.kg) || 'empty' : 'bobtail',
    estMin: m.estMin, parSec: m.parSec, pay: m.pay, unlockAfter: i ? MISSIONS[i - 1].id : null,
  }));

  // ---------- World ----------
  const WORLDS = new WeakMap();
  function world(map) {
    let w = WORLDS.get(map);
    if (!w) WORLDS.set(map, w = buildWorld(map));
    return w;
  }

  // map.terrain holds Int16 decimetres; sim.js reads a heightfield in metres.
  function heights(map) {
    const t = map.terrain;
    return t && t.data ? { x0: t.x0, y0: t.y0, cell: t.cell, nx: t.nx, ny: t.ny, z: Float32Array.from(t.data, v => v / 10) } : t || null;
  }

  function buildWorld(map) {
    const w = {
      map, bounds: map.bounds, roads: map.roads,
      paved: map.paved.map(p => ({ id: p.id, poly: p.poly, z: p.z })),
      boxes: map.buildings.map(b => b.poly || box(b.rect)),
      terrain: heights(map), features: [], bumps: [], barrels: [], nav: null,
      ids: {},
    };
    for (const kind of ['slots', 'docks', 'sites', 'roads']) w.ids[kind] = new Map((map[kind] || []).map(o => [o.id, o]));
    w.features = (map.features || []).map(f => feature(w, f)).filter(Boolean);
    w.ids.features = new Map(w.features.map(f => [f.id, f]));
    for (const f of w.features) {
      if (f.kind === 'bumps') w.bumps.push(f);
      else f.pts.forEach(([x, y], i) => w.barrels.push({ id: `${f.id}:${i}`, x, y, r: f.r }));
    }
    w.parked = parkedSemis(map);   // world.js draws these; they collide like buildings
    for (const o of w.parked) {
      const c = Math.cos(o.heading), n = Math.sin(o.heading), h = o.width / 2;
      w.boxes.push([[o.front, h], [-o.rear, h], [-o.rear, -h], [o.front, -h]].map(([a, b]) => [o.x + a * c - b * n, o.y + a * n + b * c]));
    }
    w.elevation = (x, y) => Sim.elevation(w, x, y);
    w.surface = (x, y) => Sim.surface(w, x, y);
    w.roadAt = (x, y) => Sim.roadAt(w, x, y);
    return w;
  }

  // New Semis parked either side of each outbound park slot, 4.2 m apart, inside the outbound area. They live in the
  // collision world, not only in the renderer, so Node checks drive the same yard the player sees. None stands
  // close to a slot: missions start and park in every slot, and the mission bot hit neighbours at 4.2, 8.4 and
  // 12.6 m on the turn out. Rigs leave the row to their right, towards the yard exit, so that side needs the wider berth.
  function parkedSemis(map) {
    const site = (map.sites || []).find(s => s.id === 'outbound'), out = [];
    if (!site || !site.area) return out;
    const inside = (x, y) => {
      let k = false;
      for (let i = 0, j = site.area.length - 1; i < site.area.length; j = i++) {
        const [xi, yi] = site.area[i], [xj, yj] = site.area[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) k = !k;
      }
      return k;
    };
    const parks = map.slots.filter(s => s.kind === 'park' && inside(s.x, s.y));
    for (const sl of parks) for (let k = -3; k <= 3; k++) {
      const x = sl.x + Math.sin(sl.heading) * k * 4.2, y = sl.y - Math.cos(sl.heading) * k * 4.2;
      if (!k || !inside(x, y)) continue;
      const berth = o => Math.hypot(o.x - x, o.y - y) < ((x - o.x) * -Math.sin(o.heading) + (y - o.y) * Math.cos(o.heading) > 0 ? 17 : 12);
      if (parks.some(berth) || out.some(o => Math.hypot(o.x - x, o.y - y) < 4)) continue;
      out.push({ x, y, heading: sl.heading, front: P.tractorFront, rear: P.tractorLength - P.tractorFront, width: P.width });
    }
    return out;
  }

  // Normalizes a map or course feature: bumps {id, kind, x, y, heading, length, width, count}, barrels
  // {id, kind, pts: [[x, y]], r, frame?, bay?}. Unknown shapes are skipped.
  function feature(w, f) {
    const road = f.road && w.ids.roads.get(f.road);
    if (f.kind === 'bumps') {
      if (Number.isFinite(f.x) && Number.isFinite(f.heading)) {
        return { id: f.id, kind: 'bumps', x: f.x, y: f.y, heading: f.heading, length: f.length || 30, width: f.width || 14, count: f.count || 4 };
      }
      if (f.pts && f.pts.length >= 2) {
        const [a, b] = f.pts;
        return { id: f.id, kind: 'bumps', x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, heading: Math.atan2(b[1] - a[1], b[0] - a[0]),
          length: dist(a[0], a[1], b[0], b[1]), width: f.width || 14, count: f.count || 4 };
      }
      if (road) {
        const mid = roadPose(road, (f.from + f.to) / 2, 1, 0);
        return { id: f.id, kind: 'bumps', x: mid.x, y: mid.y, heading: mid.heading, length: Math.abs(f.to - f.from), width: f.width || road.width, count: f.count || 4 };
      }
    }
    if (f.kind === 'barrels') {
      if (road && f.local) {
        const o = roadPose(road, f.at, 1, 0);
        return { id: f.id, kind: 'barrels', r: f.r || 0.35, frame: o, bay: f.bay || null, pts: f.local.map(([a, l]) => ahead(o, a, l)) };
      }
      const pts = f.pts || f.at;
      if (pts) return { id: f.id, kind: 'barrels', r: f.r || 0.35, frame: null, bay: null, pts: pts.map(p => [p[0], p[1]]) };
    }
    return null;
  }

  // A pose on a road: `at` metres from its start (negative: from its end), facing along it (dir 1) or against
  // it (-1), `lat` metres to the right of that direction.
  function roadPose(road, at, dir = 1, lat = 0) {
    const pts = road.pts;
    let total = 0;
    for (let i = 0; i + 1 < pts.length; i++) total += dist(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    let d = clamp(at < 0 ? total + at : at, 0, total);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], L = dist(x0, y0, x1, y1);
      if (d <= L || i + 2 === pts.length) {
        const t = L ? clamp(d / L, 0, 1) : 0, h = Math.atan2(y1 - y0, x1 - x0) + (dir < 0 ? Math.PI : 0);
        const p = { x: x0 + t * (x1 - x0), y: y0 + t * (y1 - y0), heading: wrap(h) };
        const [x, y] = ahead(p, 0, lat);
        return { x, y, heading: p.heading };
      }
      d -= L;
    }
    return { x: pts[0][0], y: pts[0][1], heading: 0 };
  }

  // Resolves a mission reference to {x, y, heading, tolPos, tolAngle, area?}. Throws on an unknown id.
  function pose(w, ref) {
    if (typeof ref === 'string') {
      const [kind, id] = ref.split(':'), o = w.ids[kind + 's'] && w.ids[kind + 's'].get(id);
      if (!o) throw new Error(`map has no ${ref}`);
      if (kind === 'site') return { x: o.gate[0], y: o.gate[1], heading: null, area: o.area };
      if (kind === 'feature') return { x: o.x ?? o.pts[0][0], y: o.y ?? o.pts[0][1], heading: o.heading ?? null };
      return { x: o.x, y: o.y, heading: o.heading, tolPos: o.tolPos ?? 1.5, tolAngle: o.tolAngle ?? 8 * Math.PI / 180 };
    }
    if (ref.road) {
      const road = w.ids.roads.get(ref.road);
      if (!road) throw new Error(`map has no road ${ref.road}`);
      return roadPose(road, ref.at, ref.dir, ref.lat);
    }
    if (ref.at) {
      const p = pose(w, ref.at), [x, y] = ahead(p, ref.ahead || 0, ref.lat || 0);
      return { ...p, x, y };
    }
    return { heading: null, tolPos: 1.5, tolAngle: 8 * Math.PI / 180, ...ref };
  }

  // Parked trailer from a dock (rear at the door) or a slot (as a tractor parked there would leave it).
  function placeTrailer(w, t) {
    const p = pose(w, t.dock ? 'dock:' + t.dock : 'slot:' + t.slot);
    const d = t.dock ? P.trailerLength - P.kingpinToFront : -P.hitchOffset, [x, y] = ahead(p, d);
    return { id: t.id, x, y, psi: p.heading, cargoKg: t.cargoKg || 0 };
  }

  // ---------- Road planner ----------
  // A graph of road vertices, T-junctions (a road end on another road) and paved areas (rooms whose doors are
  // their centre, road contacts and shared edges), searched by time at each road's limit. Built once per world.
  const ROOM_SPEED = 5;

  function segPoint(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-9), 0, 1);
    return { t, x: ax + t * dx, y: ay + t * dy, d: dist(x, y, ax + t * dx, ay + t * dy) };
  }

  // Whether a rig can drive the straight line a-b: clear of buildings and barrels, and on a road or paved area
  // except for `offroad` metres at its ends.
  function lineClear(w, a, b, offroad = 0) {
    const L = dist(a[0], a[1], b[0], b[1]);
    if (L < 0.5) return offroad > 0 || Sim.surface(w, a[0], a[1]) !== 'offroad';
    const h = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(h), s = Math.sin(h), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const half = L / 2, hw = 1.6;
    if (Sim.blocked(w, [[mx + half * c - hw * s, my + half * s + hw * c], [mx + half * c + hw * s, my + half * s - hw * c],
      [mx - half * c + hw * s, my - half * s - hw * c], [mx - half * c - hw * s, my - half * s + hw * c]])) return false;
    if (w.barrels.some(r => segPoint(r.x, r.y, a[0], a[1], b[0], b[1]).d < hw + r.r + 1)) return false;
    for (let d = offroad; d <= L - offroad; d += 4) {
      if (Sim.surface(w, a[0] + c * d, a[1] + s * d) === 'offroad') return false;
    }
    return true;
  }

  function nav(w) {
    if (w.nav) return w.nav;
    const nodes = [], adj = [], keys = new Map(), edges = [];
    const node = (x, y) => {
      const k = `${Math.round(x * 2)},${Math.round(y * 2)}`;
      if (!keys.has(k)) { keys.set(k, nodes.length); nodes.push([x, y]); adj.push([]); }
      return keys.get(k);
    };
    const link = (a, b, cost) => { if (a !== b) { adj[a].push(b, cost); adj[b].push(a, cost); } };
    const arc = (a, b, cost) => { if (a !== b) adj[a].push(b, cost); };
    const oneWayNode = new Map();   // node -> unit direction of travel on its one-way road
    const roads = w.roads.filter(r => r.pts.length >= 2), splits = roads.map(r => r.pts.slice(1).map(() => []));
    const junctions = [];
    // T-junctions: a road's end on another road's carriageway.
    roads.forEach((r, ri) => {
      for (const end of [r.pts[0], r.pts[r.pts.length - 1]]) {
        roads.forEach((q, qi) => {
          if (qi === ri) return;
          for (let j = 0; j + 1 < q.pts.length; j++) {
            const p = segPoint(end[0], end[1], q.pts[j][0], q.pts[j][1], q.pts[j + 1][0], q.pts[j + 1][1]);
            if (p.d <= q.width / 2 + 2) { splits[qi][j].push(p.t); junctions.push([end, [p.x, p.y]]); }
          }
        });
      }
    });
    // Rooms: paved areas. Doors are road contacts (nearest point of the road to the room's centre), the centre,
    // and the middle of the overlap with a neighbouring room.
    const rooms = w.paved.map(p => {
      const [x0, y0, x1, y1] = p.poly.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
      const cx = p.poly.reduce((a, q) => a + q[0], 0) / p.poly.length, cy = p.poly.reduce((a, q) => a + q[1], 0) / p.poly.length;
      return { p, bb: [x0, y0, x1, y1], c: [cx, cy], doors: [] };
    });
    for (const room of rooms) {
      roads.forEach((r, ri) => {
        for (let j = 0; j + 1 < r.pts.length; j++) {
          const q = segPoint(room.c[0], room.c[1], r.pts[j][0], r.pts[j][1], r.pts[j + 1][0], r.pts[j + 1][1]);
          const [x0, y0, x1, y1] = room.bb, m = r.width / 2 + 1;
          if (q.x >= x0 - m && q.x <= x1 + m && q.y >= y0 - m && q.y <= y1 + m) { splits[ri][j].push(q.t); room.doors.push([q.x, q.y]); }
        }
      });
    }
    // Road chains with their splits in order.
    roads.forEach((r, ri) => {
      const speed = Math.max(r.speed || 10, 3);
      let prev = null;
      for (let j = 0; j + 1 < r.pts.length; j++) {
        const [ax, ay] = r.pts[j], [bx, by] = r.pts[j + 1];
        const ts = [0, ...splits[ri][j].sort((a, b) => a - b), 1];
        for (const t of ts) {
          const id = node(ax + t * (bx - ax), ay + t * (by - ay));
          if (prev !== null && prev !== id) {
            const [px, py] = nodes[prev], [qx, qy] = nodes[id];
            // A road closed by barrels (the U-turn bay) is not a way through.
            // A one-way carriageway is an arc in its direction of travel.
            if (!w.barrels.some(r => segPoint(r.x, r.y, px, py, qx, qy).d < r.r + 2.5)) {
              (r.oneway ? arc : link)(prev, id, dist(px, py, qx, qy) / speed);
              edges.push({ a: prev, b: id, speed, oneway: !!r.oneway });
            }
            if (r.oneway) {
              const L = dist(px, py, qx, qy) || 1, d = [(qx - px) / L, (qy - py) / L];
              if (!oneWayNode.has(prev)) oneWayNode.set(prev, d);
              oneWayNode.set(id, d);
            }
          }
          prev = id;
        }
      }
    });
    for (const [a, b] of junctions) link(node(a[0], a[1]), node(b[0], b[1]), dist(a[0], a[1], b[0], b[1]) / ROOM_SPEED);
    rooms.forEach((room, i) => {
      if (Sim.surface(w, room.c[0], room.c[1]) !== 'offroad') room.doors.push(room.c);
      for (let j = i + 1; j < rooms.length; j++) {
        const a = room.bb, b = rooms[j].bb;
        const x0 = Math.max(a[0], b[0]) - 1, y0 = Math.max(a[1], b[1]) - 1, x1 = Math.min(a[2], b[2]) + 1, y1 = Math.min(a[3], b[3]) + 1;
        if (x0 <= x1 && y0 <= y1) { const d = [(x0 + x1) / 2, (y0 + y1) / 2]; room.doors.push(d); rooms[j].doors.push(d); }
      }
    });
    for (const room of rooms) {
      const ids = room.doors.map(d => node(d[0], d[1]));
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const a = nodes[ids[i]], b = nodes[ids[j]];
          if (lineClear(w, a, b)) link(ids[i], ids[j], dist(a[0], a[1], b[0], b[1]) / ROOM_SPEED);
        }
      }
    }
    bridge(w, nodes, adj);
    deadEnds(w, nodes, adj, oneWayNode);
    return (w.nav = { nodes, adj, edges, rooms });
  }

  // OSM leaves small gaps between the ends of yard roads. Join each fragment of the graph to the nearest node of
  // another fragment within GAP metres, over open ground, so the planner sees one network.
  const GAP = 45;
  function bridge(w, nodes, adj) {
    const n = nodes.length, comp = new Array(n).fill(-1);
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (comp[i] >= 0) continue;
      const stack = [i];
      comp[i] = count;
      while (stack.length) {
        const l = adj[stack.pop()];
        for (let k = 0; k < l.length; k += 2) if (comp[l[k]] < 0) { comp[l[k]] = count; stack.push(l[k]); }
      }
      count++;
    }
    const pairs = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (comp[i] === comp[j]) continue;
        const dx = nodes[i][0] - nodes[j][0];
        if (Math.abs(dx) > GAP) continue;
        const d = Math.hypot(dx, nodes[i][1] - nodes[j][1]);
        if (d <= GAP) pairs.push([d, i, j]);
      }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    const parent = Array.from({ length: count }, (_, i) => i);
    const find = c => parent[c] === c ? c : (parent[c] = find(parent[c]));
    for (const [d, i, j] of pairs) {
      const a = find(comp[i]), b = find(comp[j]);
      if (a === b || !lineClear(w, nodes[i], nodes[j], d)) continue;
      parent[a] = b;
      adj[i].push(j, d / ROOM_SPEED); adj[j].push(i, d / ROOM_SPEED);
    }
  }

  // A road that stops short of another is an OSM gap, not a wall: open yard paving or the rest of an
  // interchange joins them. bridge() only joins separate fragments, and a far-off loop can already connect the
  // two, which sent rigs on kilometre detours, while the arcs of one-way ramps left whole interchanges with no
  // way through. So each dead end joins the nearest node within GAP over clear ground: a two-way end both ways
  // (a stub: travel on any one-way road it meets still follows that road's arcs); a one-way end on to, and a
  // one-way start in from, a node whose traffic runs the same way (never the opposite carriageway, which would
  // invent a U-turn).
  function deadEnds(w, nodes, adj, oneWayNode) {
    const indeg = new Array(nodes.length).fill(0);
    adj.forEach(l => { for (let k = 0; k < l.length; k += 2) indeg[l[k]]++; });
    const links = [];
    for (let i = 0; i < nodes.length; i++) {
      const di = oneWayNode.get(i), out = adj[i].length / 2;
      const mode = di ? (out === 0 ? 'out' : indeg[i] === 0 ? 'in' : null) : out <= 1 ? 'both' : null;
      if (!mode) continue;
      const [x, y] = nodes[i], near = [];
      // Nodes the end already reaches within three hops along its own road are not a gap.
      const close = new Set([i]);
      for (let k = 0, frontier = [i]; k < 3; k++) {
        frontier = frontier.flatMap(u => adj[u].filter((v, m) => m % 2 === 0 && !close.has(v)));
        frontier.forEach(v => close.add(v));
      }
      for (let j = 0; j < nodes.length; j++) {
        if (close.has(j) || Math.abs(nodes[j][0] - x) > GAP) continue;
        const d = Math.hypot(nodes[j][0] - x, nodes[j][1] - y), dj = oneWayNode.get(j);
        if (d > GAP) continue;
        if (mode !== 'both' && dj && di[0] * dj[0] + di[1] * dj[1] < 0.5) continue;
        near.push([d, j]);
      }
      near.sort((a, b) => a[0] - b[0]);
      const hit = near.find(([d, j]) => lineClear(w, nodes[i], nodes[j], d));
      if (hit) links.push([mode, i, hit[1], hit[0] / ROOM_SPEED]);
    }
    for (const [mode, i, j, c] of links) {
      if (mode !== 'in') adj[i].push(j, c);
      if (mode !== 'out') adj[j].push(i, c);
    }
  }

  // Ways onto the graph from a point: projections onto nearby road edges and doors of the room it stands in,
  // each with a clear straight line. Returns [[node or {edge, x, y}, cost]].
  function attach(w, g, p, offroad) {
    const near = [];
    for (const e of g.edges) {
      const a = g.nodes[e.a], b = g.nodes[e.b], q = segPoint(p[0], p[1], a[0], a[1], b[0], b[1]);
      if (q.d < 400) near.push({ e, q });
    }
    near.sort((u, v) => u.q.d - v.q.d);
    const out = [];
    for (const { e, q } of near) {
      if (out.length >= 6) break;
      if (lineClear(w, p, [q.x, q.y], offroad)) out.push([{ e, x: q.x, y: q.y }, q.d / ROOM_SPEED]);
    }
    for (const room of g.rooms) {
      const [x0, y0, x1, y1] = room.bb;
      if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) continue;
      for (const d of room.doors) {
        const id = g.nodes.findIndex(n => n[0] === d[0] && n[1] === d[1]);
        if (id >= 0 && lineClear(w, p, d, offroad)) out.push([id, dist(p[0], p[1], d[0], d[1]) / ROOM_SPEED]);
      }
    }
    return out;
  }

  // The drivable polyline from a to b: a straight line when it is clear and short, else the fastest way over
  // the graph. [] when there is none.
  function path(w, a, b) {
    const L = dist(a[0], a[1], b[0], b[1]);
    if (L < 300 && lineClear(w, a, b, 25)) return [a, b];
    const g = nav(w), n = g.nodes.length, S = n, T = n + 1;
    const extra = new Map(), pos = new Map([[S, a], [T, b]]);
    let next = n + 2;
    const arc = (u, v, c) => { if (!extra.has(u)) extra.set(u, []); extra.get(u).push(v, c); };
    const add = (u, v, c) => { arc(u, v, c); arc(v, u, c); };
    const onEdge = new Map();
    // Hooks stay on roads and paved areas where they can. Failing that, the rig may stand anywhere, and a
    // target may lie up to 25 m off the pavement (a staging point on the dirt).
    for (const [end, p, off] of [[S, a, Infinity], [T, b, 250]]) {
      const hooks = attach(w, g, p, 0), edges = hooks.some(([h]) => typeof h !== 'number');
      for (const [hook, cost] of edges ? hooks : hooks.concat(attach(w, g, p, off))) {
        if (typeof hook === 'number') { add(end, hook, cost); continue; }
        const id = next++, { e } = hook, na = g.nodes[e.a], nb = g.nodes[e.b];
        pos.set(id, [hook.x, hook.y]);
        add(end, id, cost);
        // On a one-way edge a hook is entered from e.a and left towards e.b only.
        const da = dist(hook.x, hook.y, na[0], na[1]);
        if (e.oneway) { arc(e.a, id, da / e.speed); arc(id, e.b, dist(hook.x, hook.y, nb[0], nb[1]) / e.speed); }
        else { add(id, e.a, da / e.speed); add(id, e.b, dist(hook.x, hook.y, nb[0], nb[1]) / e.speed); }
        for (const [other, oe] of onEdge) {
          if (oe !== e) continue;
          const [ox, oy] = pos.get(other), c = dist(hook.x, hook.y, ox, oy) / e.speed;
          if (!e.oneway) add(id, other, c);
          else if (da < dist(ox, oy, na[0], na[1])) arc(id, other, c);
          else arc(other, id, c);
        }
        onEdge.set(id, e);
      }
    }
    // Dijkstra with a binary heap of [cost, node].
    const cost = new Map([[S, 0]]), from = new Map(), heap = [[0, S]];
    const push = item => {
      heap.push(item);
      for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [c, u] = pop();
      if (u === T) break;
      if (c > cost.get(u)) continue;
      const lists = [u < n ? g.adj[u] : null, extra.get(u)];
      for (const list of lists) {
        if (!list) continue;
        for (let i = 0; i < list.length; i += 2) {
          const v = list[i], nc = c + list[i + 1];
          if (nc < (cost.has(v) ? cost.get(v) : Infinity)) { cost.set(v, nc); from.set(v, u); push([nc, v]); }
        }
      }
    }
    if (!from.has(T)) return lineClear(w, a, b) ? [a, b] : [];
    const out = [];
    for (let u = T; u !== undefined; u = from.get(u)) out.push(u < n ? g.nodes[u] : pos.get(u));
    out.reverse();
    return out.filter((p, i) => !i || dist(p[0], p[1], out[i - 1][0], out[i - 1][1]) > 0.5);
  }

  // ---------- Step kinds ----------
  // Each kind: begin(run, step, w) -> st (JSON scratch); tick(run, step, st, w, dt, out) -> null, or the section
  // result {value, unit, verdict?, precision?} when the step is done; goals(run, st) -> the points the route
  // passes after the road; detail(run, st) -> objective detail; progress, timer optional.
  const VERDICTS = { great: 1, good: 0.8, ok: 0.5, miss: 0.2 };
  const ORDER = ['great', 'good', 'ok', 'miss'];
  const grade = (v, [a, b, c], lowerBetter = true) => lowerBetter
    ? (v <= a ? 'great' : v <= b ? 'good' : v <= c ? 'ok' : 'miss')
    : (v >= a ? 'great' : v >= b ? 'good' : v >= c ? 'ok' : 'miss');
  const worse = (a, b) => ORDER[Math.max(ORDER.indexOf(a), ORDER.indexOf(b))];
  const stopped = s => Math.abs(s.v) < 0.1;
  const front = s => [s.x + P.tractorFront * Math.cos(s.th), s.y + P.tractorFront * Math.sin(s.th)];
  const local = (o, x, y) => {   // [along, right] of a point in a pose's frame
    const dx = x - o.x, dy = y - o.y, c = Math.cos(o.heading), sn = Math.sin(o.heading);
    return [dx * c + dy * sn, -dx * sn + dy * c];
  };
  const m1 = x => Math.round(x * 10) / 10, m2 = x => Math.round(x * 100) / 100;
  const pt = o => [o.x, o.y];

  // Where a rig lines up before reversing to a target on axis u: across the first road it meets going out
  // from the target (so it turns onto the axis from that road), else 50 m out.
  function stage(w, o, min = 30) {
    let onRoad = false;
    for (let d = min; d <= 140; d += 2) {
      const [x, y] = ahead(o, d), road = Sim.roadAt(w, x, y);
      if (road) onRoad = true;
      else if (onRoad) return ahead(o, d + 14);
    }
    return ahead(o, Math.max(min, 50));
  }

  const KINDS = {
    drive: {
      label: 'Drive',
      begin: (run, step, w) => ({ to: pose(w, step.to) }),
      tick(run, step, st) {
        const s = run.s, to = st.to, inArea = to.area && inBox(to.area, s.x, s.y);
        return inArea || dist(s.x, s.y, to.x, to.y) <= (step.radius || 20) ? { value: m1(s.time - st.t0), unit: 's' } : null;
      },
      goals: (run, st) => [pt(st.to)],
    },

    park: {
      label: 'Park',
      begin(run, step, w) {
        const to = pose(w, step.at), rev = !!step.reverse && run.s.coupled;
        return { to, reverse: rev, approach: rev ? stage(w, to, 35) : ahead(to, -25) };
      },
      tick(run, step, st) {
        const s = run.s, to = st.to;
        if (!stopped(s)) return null;
        const e = dist(s.x, s.y, to.x, to.y), a = Math.abs(wrap(s.th - to.heading));
        const trailerOk = !s.coupled || Math.abs(wrap(s.psi - to.heading)) <= to.tolAngle;
        if (e > to.tolPos || a > to.tolAngle || !trailerOk) return null;
        const precision = m2(e + 2 * Math.sin(a));
        return { value: precision, unit: 'm', precision, verdict: grade(precision, [0.35, 0.75, to.tolPos + 0.5]) };
      },
      goals: (run, st) => [st.approach, pt(st.to)],
      detail(run, st) {
        const s = run.s, d = dist(s.x, s.y, st.to.x, st.to.y);
        return d < 25 ? `${m1(d)} m · ${Math.round(Math.abs(wrap(s.th - st.to.heading)) * 180 / Math.PI)}° off` : null;
      },
    },

    dock: {
      label: 'Dock',
      begin(run, step, w) {
        const door = pose(w, step.at);
        return { door, approach: stage(w, door, 35) };
      },
      tick(run, step, st) {
        const s = run.s, door = st.door;
        if (!s.coupled || !stopped(s)) return null;
        const [rx, ry] = Sim.trailerRear(s), [gap, lat] = local(door, rx, ry), ang = Math.abs(wrap(s.psi - door.heading));
        if (Math.abs(lat) > door.tolPos || gap < -0.5 || gap > 1.5 || ang > door.tolAngle) return null;
        const precision = m2(Math.hypot(lat, Math.max(0, gap - 0.3)) + 4 * Math.sin(ang));
        return { value: precision, unit: 'm', precision, verdict: grade(precision, [0.25, 0.5, door.tolPos + 0.3]) };
      },
      goals: (run, st) => [st.approach, pt(st.door)],
      detail(run, st) {
        const s = run.s;
        if (!s.coupled) return null;
        const [rx, ry] = Sim.trailerRear(s), [gap, lat] = local(st.door, rx, ry);
        return gap < 40 ? `${m1(Math.max(0, gap))} m to the door · ${m1(Math.abs(lat))} m ${lat > 0 ? 'right' : 'left'}` : 'Pull up, then back in';
      },
    },

    couple: {
      label: 'Couple',
      begin(run, step) {
        const t = run.s.trailers.find(x => x.id === step.trailer);
        if (!t) throw new Error(`no parked trailer ${step.trailer}`);
        const k = { x: t.x, y: t.y, heading: t.psi };
        return { k, approach: ahead(k, 14) };
      },
      tick: (run, step, st) => run.s.coupled && run.s.trailerId === step.trailer ? { value: m1(run.s.time - st.t0), unit: 's' } : null,
      goals: (run, st) => [st.approach, pt(st.k)],
      detail(run, st) {
        const s = run.s, [hx, hy] = Sim.hitch(s), d = dist(hx, hy, st.k.x, st.k.y);
        return d < 30 ? `${m1(d)} m to the kingpin${s.gear > 0 ? ' · shift to R' : ''}` : null;
      },
    },

    uncouple: {
      label: 'Drop',
      begin: () => ({}),
      tick: run => run.s.coupled ? null : { value: null, unit: '' },
      goals: () => [],
      detail: run => stopped(run.s) ? 'Uncouple now' : 'Stop the truck',
    },

    wait: {
      label: 'Wait',
      begin: (run, step) => ({ p: 0, c0: run.s.cargoMass, c1: step.cargoTo ?? run.s.cargoMass }),
      tick(run, step, st, w, dt, out) {
        const s = run.s;
        if (Math.abs(s.v) < 0.2) st.p = Math.min(1, st.p + dt / step.sec);
        else warn(run, out, 'hold', 'Hold still: work in progress');
        if (s.coupled) s.cargoMass = st.c0 + (st.c1 - st.c0) * st.p;
        if (st.p < 1) return null;
        const moved = Math.abs(st.c1 - st.c0);
        return moved ? { value: Math.round(moved / LB / 10) * 10, unit: 'lb' } : { value: null, unit: '' };
      },
      goals: () => [],
      progress: (run, st) => st.p,
      timer: (run, st, step) => ({ label: step.label || 'Wait', sec: Math.ceil(step.sec * (1 - st.p)), limitSec: step.sec }),
      detail: (run, st, step) => step.clockMin ? `${Math.round(step.clockMin * st.p)} of ${step.clockMin} min` : null,
    },

    charge: {
      label: 'Charge',
      begin: (run, step) => ({ p: 0, k0: run.s.batteryKWh, k1: Math.max(run.s.batteryKWh, step.to * P.batteryKWh) }),
      tick(run, step, st, w, dt, out) {
        const s = run.s;
        if (Math.abs(s.v) < 0.2) st.p = Math.min(1, st.p + dt / step.sec);
        else warn(run, out, 'hold', 'Stay plugged in');
        s.batteryKWh = Math.max(s.batteryKWh, st.k0 + (st.k1 - st.k0) * st.p);
        return st.p < 1 ? null : { value: Math.round(st.k1 - st.k0), unit: 'kWh' };
      },
      goals: () => [],
      progress: (run, st) => st.p,
      timer: (run, st, step) => ({ label: 'Charging', sec: Math.ceil(step.sec * (1 - st.p)), limitSec: step.sec }),
      detail: run => `${Math.round(run.s.batteryKWh / P.batteryKWh * 100)}% charged`,
    },

    hold: {
      label: 'Stop',
      begin: (run, step, w) => ({ at: pose(w, step.at), p: 0 }),
      tick(run, step, st, w, dt) {
        const s = run.s, here = dist(s.x, s.y, st.at.x, st.at.y) <= step.radius;
        st.p = here && Math.abs(s.v) < 0.2 ? Math.min(1, st.p + dt / step.sec) : 0;
        if (st.p < 1) return null;
        if (step.reading !== 'gross') return { value: m1(s.time - st.t0), unit: 's' };
        const lb = Math.round(Sim.mass(s) / LB / 10) * 10;
        return { value: lb, unit: 'lb', verdict: lb <= 82000 ? 'great' : 'miss' };
      },
      goals: (run, st) => [pt(st.at)],
      progress: (run, st) => st.p || null,
    },

    bumps: {
      label: 'NVH bumps',
      begin(run, step, w) {
        const fs = step.features.map(id => { const f = w.ids.features.get(id); if (!f) throw new Error(`no feature ${id}`); return f; });
        const u = [Math.cos(fs[0].heading), Math.sin(fs[0].heading)];
        const span = fs.map(f => (f.x - fs[0].x) * u[0] + (f.y - fs[0].y) * u[1]);
        const lo = Math.min(...fs.map((f, i) => span[i] - f.length / 2)), hi = Math.max(...fs.map((f, i) => span[i] + f.length / 2));
        const mid = (lo + hi) / 2, half = (hi - lo) / 2;
        const o = { x: fs[0].x + mid * u[0], y: fs[0].y + mid * u[1], heading: wrap(fs[0].heading + (step.dir < 0 ? Math.PI : 0)) };
        const wide = Math.max(...fs.map(f => f.width)) / 2;
        return { o, half, wide, max: 0, inside: false, entry: ahead(o, -half - 30), exit: ahead(o, half + 25) };
      },
      tick(run, step, st, w, dt, out) {
        const s = run.s, [fx, fy] = front(s), last = s.coupled ? Sim.trailerRear(s) : [s.x, s.y];
        const [aFront, lat] = local(st.o, fx, fy), [aLast] = local(st.o, last[0], last[1]);
        if (aFront > -st.half && aLast < st.half && Math.abs(lat) < st.wide + 3) {
          st.inside = true;
          st.max = Math.max(st.max, Math.abs(s.v));
          if (Math.abs(s.v) > (step.capMph + 1) * MPH) warn(run, out, 'bumps', `Too fast: ${step.capMph} mph max`);
        }
        if (!st.inside || aLast < st.half + 1) return null;
        const mph = m1(st.max / MPH);
        return { value: mph, unit: 'mph', verdict: grade(mph, [step.capMph, step.capMph + 3, step.capMph + 8]) };
      },
      goals: (run, st) => st.inside ? [st.exit] : [st.entry, st.exit],
      detail: (run, st, step) => st.inside ? `${m1(Math.abs(run.s.v) / MPH)} mph · max ${step.capMph}` : null,
    },

    uturn: {
      label: 'U-turn',
      begin(run, step, w) {
        const o = pose(w, step.at), f = w.ids.features.get(step.barrels);
        if (!f) throw new Error(`no feature ${step.barrels}`);
        // The suggested line: in along the road, a half circle of radius R on the open side, back out parallel.
        const R = 15, line = [[-40, 0], [0, 0]];
        for (let k = 1; k <= 12; k++) { const t = Math.PI * k / 12; line.push([R * Math.sin(t), -R + R * Math.cos(t)]); }
        line.push([-30, -2 * R]);
        return { o, k0: run.s.knocked.length, inside: false, k: 0, line: line.map(([a, l]) => ahead(o, a, l)) };
      },
      tick(run, step, st) {
        const s = run.s, [a, l] = local(st.o, s.x, s.y);
        // Progress along the suggested line: a point is passed once the rig is near it or beyond it.
        while (st.k < st.line.length - 1) {
          const [px, py] = st.line[st.k], [qx, qy] = st.line[st.k + 1];
          if (dist(s.x, s.y, px, py) > 8 && (s.x - px) * (qx - px) + (s.y - py) * (qy - py) < 0) break;
          st.k++;
        }
        if (Math.abs(a) < 30 && Math.abs(l) < 40) st.inside = true;
        if (!st.inside || a > 0 || Math.cos(s.th - st.o.heading) > -0.5 || Math.abs(l) < 15) return null;
        const n = s.knocked.length - st.k0;
        return { value: n, unit: n === 1 ? 'barrel' : 'barrels', verdict: grade(n, [0, 1, 3]) };
      },
      goals: (run, st) => st.line.slice(st.k),
      detail: (run, st) => `${run.s.knocked.length - st.k0} barrels touched`,
    },

    stopbox: {
      label: 'Stop box',
      begin(run, step, w) {
        const box = pose(w, step.at);
        return { box, len: step.len || 6, moved: false, approach: ahead(box, -40) };
      },
      tick(run, step, st) {
        const s = run.s, [a] = local(st.box, s.x, s.y);
        if (Math.abs(s.v) > 1) st.moved = true;
        if (!st.moved || !stopped(s) || a < -st.len / 2 - 8) return null;
        const precision = m2(Math.abs(a));
        return { value: precision, unit: 'm', precision, verdict: grade(precision, [0.5, 1.5, st.len / 2]) };
      },
      goals: (run, st) => [st.approach, pt(st.box)],
      detail(run, st) {
        const [a] = local(st.box, run.s.x, run.s.y);
        return Math.abs(a) < 60 ? (a < 0 ? `${m1(-a)} m to the line` : `${m1(a)} m past`) : null;
      },
    },

    sprint: {
      label: '0–60 mph',
      begin: (run, step, w) => ({ t: null, ready: false, from: pose(w, step.from), end: pose(w, step.to) }),
      tick(run, step, st) {
        const s = run.s;
        if (st.t === null) {
          const at = dist(s.x, s.y, st.from.x, st.from.y) < 12 && Math.abs(wrap(s.th - st.from.heading)) < 0.35;
          if (st.ready && s.v > 0.3) st.t = s.time;
          st.ready = at && Math.abs(s.v) < 0.3;
          return null;
        }
        if (s.v < step.mph * MPH) return null;
        const sec = m2(s.time - st.t);
        return { value: sec, unit: 's', verdict: grade(sec, step.grades || [8, 10, 13]) };
      },
      goals: (run, st) => st.t === null ? [ahead(st.from, -30), pt(st.from)] : [pt(st.end)],
      timer: (run, st, step) => st.t === null ? null : { label: step.label || '0–60', sec: m1(run.s.time - st.t) },
      detail: (run, st) => st.t === null ? (st.ready ? 'Floor it' : 'Stop on the start line') : `${Math.round(Math.max(0, run.s.v) / MPH)} mph`,
    },

    timed: {
      label: 'Section',
      begin: (run, step, w) => ({ to: pose(w, step.to), e0: run.s.energyKWh, d0: run.s.distance, r0: run.regenKWh }),
      tick(run, step, st) {
        const s = run.s;
        if (dist(s.x, s.y, st.to.x, st.to.y) > (step.radius || 20)) return null;
        const sec = s.time - st.t0, miles = (s.distance - st.d0) / MILE;
        const value = step.measure === 'avgMph' ? m1(miles / (sec / 3600))
          : step.measure === 'regenKWh' ? m1(run.regenKWh - st.r0)
            : m2((s.energyKWh - st.e0) / Math.max(miles, 0.01));
        const unit = { avgMph: 'mph', regenKWh: 'kWh', kWhPerMi: 'kWh/mi' }[step.measure];
        return { value, unit, verdict: grade(value, step.grades, step.measure === 'kWhPerMi') };
      },
      goals: (run, st) => [pt(st.to)],
      detail(run, st, step) {
        const s = run.s;
        if (step.measure === 'regenKWh') return `${m1(run.regenKWh - st.r0)} kWh back`;
        const sec = s.time - st.t0, miles = (s.distance - st.d0) / MILE;
        if (step.measure === 'avgMph') return sec > 2 ? `avg ${Math.round(miles / (sec / 3600))} mph` : null;
        return miles > 0.05 ? `${m2((s.energyKWh - st.e0) / miles)} kWh/mi` : null;
      },
    },
  };

  function inBox(area, x, y) {
    const [[x0, y0], , [x1, y1]] = area;
    return x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
  }

  // ---------- Runs ----------
  const RUNS = new WeakMap(), ROUTES = new WeakMap();
  let lastWorld = null;
  const worldOf = run => RUNS.get(run) || lastWorld;
  const defOf = run => DEFS[run.id];

  const SIM_TEXT = { coupled: 'Coupled', uncoupled: 'Trailer dropped', collision: 'Collision', jackknife: 'Jackknife',
    barrel: 'Barrel down', bump: '', yard: 'Yard', docked: 'Docked' };

  function create(id, map) {
    const def = DEFS[id];
    if (!def) throw new Error(`unknown mission ${id}`);
    const w = world(map), at = pose(w, def.start.at), c = def.start.coupled;
    const opts = {
      x: at.x, y: at.y, th: at.heading, gear: 1, coupled: false, cargoMass: 0,
      trailers: (def.start.trailers || []).map(t => placeTrailer(w, t)),
      batteryKWh: P.batteryKWh * (def.start.soc ?? P.startSOC),
    };
    if (c) Object.assign(opts, { coupled: true, psi: at.heading, trailerId: c.id, cargoMass: c.cargoKg });
    const run = {
      v: 1, id, step: 0, st: {}, sections: [], precision: [], regenKWh: 0, warn: {}, carried: !!(c && c.cargoKg),
      done: false, failed: false, failText: null, queue: [], s: Sim.createState('empty', opts),
    };
    RUNS.set(run, lastWorld = w);
    begin(run, w, run.queue);
    return run;
  }

  function begin(run, w, out) {
    const step = defOf(run).steps[run.step];
    run.st = { t0: run.s.time, hits: 0, ...KINDS[step.kind].begin(run, step, w) };
    out.push({ type: 'objective', id: step.id, text: step.text });
  }

  function warn(run, out, id, text) {
    if (run.s.time - (run.warn[id] ?? -1e9) < 8) return;
    run.warn[id] = run.s.time;
    out.push({ type: 'warning', id, text });
  }

  const WARNINGS = [
    { id: 'speed', text: 'Over the speed limit', test: (s, w) => { const r = Sim.roadAt(w, s.x, s.y); return !!(r && r.speed && s.v > r.speed + 8 * MPH); } },
    { id: 'offroad', text: 'Off the road', test: s => s.offRoad && Math.abs(s.v) > 2 },
    { id: 'roll', text: 'Rollover risk: ease off', test: s => s.rollRisk > 0.85 },
    { id: 'battery', text: 'Battery low', test: s => s.batteryKWh < 0.08 * P.batteryKWh },
  ];
  const FAILS = [
    { id: 'battery', text: 'Battery empty', test: run => run.s.batteryKWh <= 0 && stopped(run.s) },
    { id: 'cargo', text: 'Cargo ruined', test: run => run.carried && run.s.cargoCondition < 0.4 },
    { id: 'time', text: 'Out of hours', test: run => run.s.time > 3 * defOf(run).parSec },
  ];

  function update(run, input, dt) {
    const out = run.queue.splice(0);
    if (run.done || run.failed) return out;
    const w = worldOf(run), s = run.s;
    Sim.step(s, input, dt, w);
    if (s.power < 0) run.regenKWh += -s.power * dt / 3.6e6;
    for (const e of s.events.splice(0)) {
      if (e === 'collision' || e === 'jackknife') run.st.hits++;
      out.push({ type: 'sim', id: e, text: SIM_TEXT[e] ?? e });
    }
    if (s.coupled && s.cargoMass > 0) run.carried = true;
    const def = defOf(run), step = def.steps[run.step], res = KINDS[step.kind].tick(run, step, run.st, w, dt, out);
    if (res) {
      const verdict = worse(res.verdict || 'great', run.st.hits ? grade(run.st.hits, [0, 1, 2]) : 'great');
      const points = Math.round(VERDICTS[verdict] * 200 / def.steps.length);
      run.sections.push({ id: step.id, label: step.label || KINDS[step.kind].label, value: res.value, unit: res.unit, verdict, frac: VERDICTS[verdict] });
      if (res.precision !== undefined) run.precision.push(res.precision);
      out.push({ type: 'section', id: step.id, text: step.label || KINDS[step.kind].label, value: res.value, unit: res.unit, verdict });
      out.push({ type: 'reward', id: step.id, text: { great: 'Perfect', good: 'Nice', ok: 'Done', miss: 'Rough' }[verdict], value: points, unit: 'pts' });
      if (++run.step < def.steps.length) begin(run, w, out);
      else {
        run.done = true;
        const r = result(run);
        out.push({ type: 'complete', id: run.id, text: `${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)} ${def.title}`, value: r.score, unit: 'pts' });
        return out;
      }
    }
    for (const f of FAILS) {
      if (!f.test(run)) continue;
      run.failed = true; run.failText = f.text;
      out.push({ type: 'fail', id: f.id, text: f.text });
      return out;
    }
    for (const x of WARNINGS) if (x.test(s, w)) warn(run, out, x.id, x.text);
    return out;
  }

  function step(run) {
    if (run.done || run.failed) return null;
    const step = defOf(run).steps[run.step];
    return { kind: step.kind, id: step.id, text: step.text, index: run.step, count: defOf(run).steps.length, ...run.st };
  }

  function goals(run) {
    if (run.done || run.failed) return [];
    const step = defOf(run).steps[run.step];
    return KINDS[step.kind].goals(run, run.st, step);
  }

  // The road polyline from the rig to the current target, re-planned when the target changes or the rig
  // strays more than 30 m from it. [] when there is no target.
  function route(run) {
    const wps = goals(run), s = run.s;
    if (!wps.length) return [];
    const key = `${run.step}:${Math.round(wps[0][0])},${Math.round(wps[0][1])}:${wps.length}`;
    let c = ROUTES.get(run);
    const off = c && c.key === key ? stray(c, s) : Infinity;
    if (off > 30) {
      const head = path(worldOf(run), [s.x, s.y], wps[0]);
      c = { key, pts: (head.length ? head : [[s.x, s.y], wps[0]]).concat(wps.slice(1)), i: 0 };
      ROUTES.set(run, c);
    }
    return [[s.x, s.y], ...c.pts.slice(c.i + 1)];
  }

  // Advances the cached route past the segments the rig has finished; returns the rig's distance from it.
  function stray(c, s) {
    let best = Infinity, bi = c.i;
    for (let i = c.i; i + 1 < c.pts.length && i < c.i + 8; i++) {
      const q = segPoint(s.x, s.y, c.pts[i][0], c.pts[i][1], c.pts[i + 1][0], c.pts[i + 1][1]);
      if (q.d < best) { best = q.d; bi = q.t >= 1 ? i + 1 : i; }
    }
    c.i = Math.min(bi, c.pts.length - 1);
    return best;
  }

  function objective(run) {
    const def = defOf(run);
    if (run.done) return { text: 'Mission complete', detail: def.title, target: null, distanceM: null, progress: 1, timer: null, kind: 'complete' };
    if (run.failed) return { text: run.failText, detail: def.title, target: null, distanceM: null, progress: null, timer: null, kind: 'fail' };
    const step = def.steps[run.step], k = KINDS[step.kind], wps = goals(run), r = wps.length ? route(run) : [];
    const target = wps.length ? wps[wps.length - 1] : null;
    let distanceM = null;
    if (r.length) { distanceM = 0; for (let i = 1; i < r.length; i++) distanceM += dist(r[i - 1][0], r[i - 1][1], r[i][0], r[i][1]); }
    return {
      text: step.text.slice(0, 40), detail: k.detail ? k.detail(run, run.st, step) : null,
      target, distanceM: distanceM === null ? null : Math.round(distanceM),
      progress: k.progress ? k.progress(run, run.st, step) : null,
      timer: (k.timer && k.timer(run, run.st, step)) || { label: 'Par', sec: Math.floor(run.s.time), limitSec: def.parSec },
      kind: step.kind, index: run.step, count: def.steps.length,
    };
  }

  // Score out of 1000: time against par 300, safety 200, cargo 200, energy 100, sections 200.
  function result(run) {
    const def = defOf(run), s = run.s, miles = s.distance / MILE;
    const kWhPerMi = miles > 0.05 ? m2(s.energyKWh / miles) : null;
    const cargo = run.carried ? s.cargoCondition : 1;
    const precisionM = run.precision.length ? m2(run.precision.reduce((a, b) => a + b, 0) / run.precision.length) : null;
    const secFrac = run.sections.length ? run.sections.reduce((a, x) => a + x.frac, 0) / def.steps.length : 0;
    const parts = {
      time: 300 * clamp(2 - s.time / def.parSec, 0, 1),
      safety: 200 * Math.max(0, 1 - s.collisions / 3),
      cargo: 200 * cargo,
      energy: kWhPerMi === null ? 100 : 100 * clamp(2 - kWhPerMi / def.refKWhPerMi, 0, 1),
      sections: 200 * secFrac,
    };
    const score = run.done ? Math.round(Object.values(parts).reduce((a, b) => a + b, 0)) : 0;
    const stars = !run.done ? 0 : score >= 850 && s.collisions === 0 ? 3 : score >= 650 ? 2 : 1;
    const best = run.sections.slice().sort((a, b) => b.frac - a.frac)[0];
    const highlights = [{ label: 'Time', value: Math.round(s.time), unit: 's', good: s.time <= def.parSec }];
    if (best && best.value !== null) highlights.push({ label: best.label, value: best.value, unit: best.unit, good: best.frac >= 0.8 });
    highlights.push(run.carried ? { label: 'Cargo', value: Math.round(cargo * 100), unit: '%', good: cargo >= 0.95 }
      : { label: 'Energy', value: kWhPerMi, unit: 'kWh/mi', good: kWhPerMi !== null && kWhPerMi <= def.refKWhPerMi });
    highlights.push(s.collisions ? { label: 'Collisions', value: s.collisions, unit: '', good: false }
      : precisionM !== null ? { label: 'Precision', value: precisionM, unit: 'm', good: precisionM <= 0.5 }
        : { label: 'Collisions', value: 0, unit: '', good: true });
    return {
      id: run.id, done: run.done, failed: run.failed, timeSec: m1(s.time), parSec: def.parSec,
      energyKWh: m2(s.energyKWh), kWhPerMi, collisions: s.collisions, cargo: m2(cargo), precisionM,
      score, stars, pay: Math.round(def.pay * [0, 0.6, 0.8, 1][stars]), highlights: highlights.slice(0, 4),
      sections: run.sections.map(({ id, label, value, unit, verdict }) => ({ id, label, value, unit, verdict })),
    };
  }

  const snapshot = run => JSON.stringify(run);
  function restore(str, map) {
    const run = JSON.parse(str);
    if (!run || run.v !== 1 || !DEFS[run.id] || !run.s || !Array.isArray(run.s.trailers) || !DEFS[run.id].steps[run.step] && !run.done) {
      throw new Error('not a mission snapshot');
    }
    RUNS.set(run, lastWorld = world(map));
    return run;
  }

  const api = { LIST, create, update, objective, route, result, snapshot, restore, world, step, path, KINDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Missions = api;
})(this);
