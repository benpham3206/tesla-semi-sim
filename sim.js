// Tesla Semi simulation core: pure, no DOM, fixed-timestep. SI units.
// Coordinates: x east, y south (canvas convention), heading in radians from +x.
// Body frames: f = (cos h, sin h) points forward, l = (-sin h, cos h) points across, toward increasing heading.
(function (root) {
  'use strict';

  const G = 9.81, RHO = 1.2, MPH = 0.44704;

  // Published by Tesla (tesla.com/semi, CARB executive order A-374-0095): 82,000 lb max GCW, 0-60 mph ~20 s at GCW,
  // < 2 kWh/mi, 10,430 kg Long Range curb, 822 kWh usable, 800 kW peak. Every "est." is an estimate. "est. H/M/L"
  // values come from the dynamics research note at that confidence; a bare "est." states its own reasoning.
  // tests/sim.test.js holds the published targets.
  const PARAMS = {
    // Mass and geometry. The state's x, y is the drive-tandem centre, called the rear axle.
    tractorMass: 10430,      // published: kg, Long Range curb (23,000 lb)
    trailerMass: 7000,       // est.: kg, empty 53 ft dry van
    wheelbase: 4.9,          // est. L: m, steer axle to drive-tandem centre
    tractorLength: 7.3, tractorFront: 6.1, width: 2.6, // front bumper 6.1 m ahead of rear axle
    hitchOffset: -0.3,       // est. L: fifth wheel 0.3 m ahead of rear axle
    trailerLength: 16.2,     // 53 ft
    kingpinToFront: 1.0,
    kingpinToAxle: 12.5,     // kingpin to trailer-tandem centre
    tractorCG: 2.24,         // est. L: m ahead of the rear axle, from a 10.5k steer / 12.5k lb drive bobtail split
    trailerCG: 8.0,          // est.: m behind the kingpin, empty; axles and suspension sit at the rear
    cargoCG: 7.1,            // est.: m behind the kingpin, the middle of the cargo box (evenly spread load)
    //   At 82,000 lb these put the trailer CG 7.3 m behind the kingpin (research L: 7.4) and give 12.0k steer,
    //   35.4k drive and 34.6k lb trailer axle loads (research M: 12k / ~35k / ~35k).
    tractorCGHeight: 1.0,    // est. L: m, the pack sits low between the frame rails
    trailerCGHeight: 1.4,    // est. L/M: m, empty van
    cargoCGHeight: 2.35,     // est.: m, puts the loaded trailer at the research's 2.1 m (L/M)
    fifthWheelHeight: 1.2,   // est.: m, typical 46-50 in
    tractorYawInertia: 42000, // est. M: kg m^2 about the tractor CG (k ~ 2.0 m)
    //   The trailer's yaw inertia uses the box formula m (L^2 + W^2) / 12 (research M, +-30%).

    // Tyres. Each axle group (steer, drive tandem, trailer tandem) is one equivalent axle at its centre.
    steerTyres: 2, driveTyres: 8, trailerTyres: 8,
    corneringCoeff: 8.6,     // est. M: cornering stiffness per tyre per N of load, /rad (0.15/deg, FHWA-RD-89-227)
    tyreRefLoad: 25e3,       // N per tyre at which corneringCoeff holds; gives 4.5e5 steer and 1.4e6 N/rad per
    //   loaded tandem (research M: 4.3e5, 1.2-2.1e6)
    loadSensitivity: 0.8,    // est. M: stiffness grows more slowly than load (research); the exponent is assumed
    mu: 0.8,                 // est. M: peak friction, truck tyres on dry asphalt
    muOffRoad: 0.45,         // est.: dirt and grass
    crr: 0.0055,             // est. low-rolling-resistance tires on asphalt
    crrOffRoad: 0.03,

    // Drivetrain and battery
    peakPower: 800e3,        // published: W at the wheels, three motors
    maxDriveForce: 70e3,     // est. N, motor torque limit at the wheels at low speed
    motorTau: 0.1,           // est. L: s, motor torque response, drive and regen
    regenPower: 450e3,       // est. L: W at the wheels; holds 45-55 mph down a 6% grade at 82,000 lb
    regenDecel: 0.15 * G,    // est.: m/s^2, comfort cap on regen deceleration at low speed
    liftRegen: 1,            // lifting off asks for all the regen available: one-pedal driving, the main brake
    regenFullSOC: 0.9,       // est. L: regen tapers to zero between 90% and 100% charge
    startSOC: 0.9,           // missions start at 90% charge, so lift-off regen is at full strength from the start
    reverseSpeed: 2.5,       // m/s cap in reverse (~5.6 mph)
    efficiency: 0.9,         // est. battery-to-wheel
    auxPower: 3e3,           // est. W, HVAC + electronics
    batteryKWh: 822,         // published: usable, Long Range
    cdA: 3.6,                // est. m^2, tractor + trailer
    cdATractor: 2.4,         // est. m^2, bobtail

    // Service brakes: force = chamber pressure (0..1 of full application) x axle capacity, capped by ABS.
    // Brake-by-wire (EBS deceleration control): the pedal asks for a deceleration, so it feels the same at any
    // load until the brakes or the tyres run out. Regen stands in for the drive axle's friction share, so no
    // axle is over-braked, and, being the fast actuator, it trims the total while the chambers fill and exhaust.
    pedalDecel: G,           // m/s^2 asked at full pedal: more than the tyres give, so full pedal is full braking
    pedalCurve: 2,           // est.: progressive pedal, decel ~ pedal^2, so half pedal asks a gentle 0.25 g
    brakeSteer: 50e3,        // est.: N; steer brakes grew to meet the FMVSS 121 250 ft rule (2009)
    brakeDrive: 72e3,        // est.: N
    brakeTrailer: 72e3,      // est.: N; all three give 194 kN = 0.53 g at 82,000 lb (research M: 0.5-0.6 g)
    absSlip: 0.9,            // est.: ABS (FMVSS 121) holds each axle at 90% of its grip, leaving 44% to corner
    tractionSlip: 0.9,       // est.: traction control trims motor torque to 90% of the drive tandem's grip, as ABS
    //   does for braking; Class 8 stability systems include it, and it keeps power-on exits on dirt from stepping out
    tractorBrakeDelay: 0.1, tractorBrakeTau: 0.15, // est. L: s; brake-by-wire valves at the tractor axles
    trailerBrakeDelay: 0.3, trailerBrakeTau: 0.25, // est. L: s; pneumatic signal down the trailer line
    brakeRelease: 2,         // est. L: chambers exhaust about twice as slowly as they fill

    // Steering and stability
    maxSteer: 0.78,          // est. L/M: rad at road wheels, bobtail; 5 turns lock to lock at ~20:1
    maxSteerCoupled: 0.36,   // keeps the steady full-lock articulation (~75 deg) under jackknifeAngle; see step()
    steerRate: 0.9,          // rad/s at the road wheels
    halfTrack: 0.915,        // est.: m, half the 72 in dual-tyre track
    rollCompliance: 0.75,    // est.: suspension and tyre roll cut the rigid threshold (half track / CG height),
    //   set so the loaded van gives 0.75 * 0.915 / 2.1 = 0.33 g (research M: UMTRI, FHWA); empty 0.49 g, bobtail 0.69 g.
    escTarget: 0.75,         // est.: stability control (FMVSS 136) steers for at most 75% of the rollover threshold
    //   or of the grip braking leaves, whichever is lower; the margin covers transients such as tuck-in.
    rscOnset: 0.9,           // est.: and cuts torque and brakes beyond 90%; cargo shifts there too
    rscBrake: 0.3,           // est.: stability braking at full intervention, of full application (~0.16 g loaded)
    cargoSlide: 2.8,         // est.: m/s^2 (0.29 g); pallets start to slide on a wood floor (wood on wood, mu 0.3-0.5)
    jackknifeAngle: 1.4,     // rad articulation limit
    kinematicSpeed: 2.5,     // m/s: below this the tyres roll without slip (parking, coupling, docking)
    dynamicSpeed: 5,         // m/s: above this the tyre-force model alone moves the rig

    // Speed bumps (game feel, est.): each strip an axle crosses sets s.bump to speed / bumpFullSpeed (at least 0.2),
    // decaying with bumpDecay; the bump surface adds bumpDrag * speed to rolling resistance (0.007 at 10 mph,
    // 0.02 at 30). Above bumpSafe of full excitation (15 mph) each strip costs up to bumpDamage of the cargo.
    bumpFullSpeed: 20 * MPH, bumpDecay: 0.3, bumpDrag: 0.0015, bumpSafe: 0.75, bumpDamage: 0.01,
  };

  // Integration substeps per step() while the tyre-force model is active. At 60 Hz that is 240 Hz, which,
  // with the 1 m/s slip-speed floor, keeps the stiff low-speed tyre modes stable at any speed.
  const SUBSTEPS = 4;

  const LOADS = {
    empty: { label: 'Empty trailer', cargo: 0 },
    half: { label: 'Half load', cargo: 10000 },
    full: { label: 'Full 82,000 lb', cargo: 82000 * 0.45359237 - PARAMS.tractorMass - PARAMS.trailerMass },
  };

  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

  const WORLD = {
    bounds: [-100, -1100, 1150, 200],
    roads: [{ width: 14, pts: [[110, 40], [420, 40], [520, -60], [520, -800], [620, -900], [890, -900]] }],
    paved: [box(0, 0, 130, 90), box(880, -1000, 1060, -820)],
    boxes: [
      box(0, -12, 130, 0), box(0, 90, 130, 100), box(-12, -12, 0, 100),        // depot fences
      box(130, -12, 140, 30), box(130, 50, 140, 100),                            // depot east fence, gate y 30..50
      box(10, 62, 40, 86), box(84, 70, 116, 86),                                 // depot buildings
      box(36, 6, 52.2, 8.6), box(36, 12, 52.2, 14.6),                            // parked trailers
      box(870, -1012, 1070, -985), box(870, -820, 1070, -810),                   // dock building, yard south fence
      box(870, -985, 880, -910), box(870, -890, 880, -820),                      // west fence, gate y -910..-890
      box(1060, -985, 1070, -820),                                               // east fence
      box(958.7, -985, 961.3, -968.8), box(998.7, -985, 1001.3, -968.8),         // trailers at neighbour bays
    ],
    bays: [960, 980, 1000],
    dock: { x: 980, y: -985, heading: Math.PI / 2, tolPos: 0.8, tolAngle: 6 * Math.PI / 180 },
    yard: box(880, -985, 1060, -820),
    gate: [880, -900],
    climb: { y0: -250, y1: -550, rise: 12 }, // 4% grade climbing northbound
  };

  // ---------- World queries ----------
  // A world is either the legacy shape above (paved: [poly], climb, yard, dock) or world v2 built by
  // Missions.world(map): paved {poly, z}, road vertices [x, y, z], convex obstacle boxes, and optional bumps
  // [{id, x, y, heading, length, width, count}], barrels [{id, x, y, r}] and a terrain heightfield
  // {x0, y0, cell, nx, ny, z: row-major}. Every query goes through a uniform grid built once per world object,
  // so a step costs the same anywhere on a large map.

  const MAX_GRADE = 0.08;
  const CELL = 64;      // m, grid cell
  const REACH = 12;     // m beyond a road or paved edge over which its z fades into the terrain
  const INDEX = new WeakMap();
  const kinds = () => ({ segs: [], paved: [], boxes: [], bumps: [], barrels: [] });
  const aabb = poly => poly.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)],
    [Infinity, Infinity, -Infinity, -Infinity]);

  function index(world) {
    let ix = INDEX.get(world);
    if (!ix) INDEX.set(world, ix = buildIndex(world));
    return ix;
  }

  function buildIndex(world) {
    const cells = new Map(), big = kinds();
    const add = (kind, item, [x0, y0, x1, y1], pad) => {
      const i0 = Math.floor((x0 - pad) / CELL), i1 = Math.floor((x1 + pad) / CELL);
      const j0 = Math.floor((y0 - pad) / CELL), j1 = Math.floor((y1 + pad) / CELL);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { big[kind].push(item); return; }  // test worlds' endless pads
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          let c = cells.get(i * 65536 + j);
          if (!c) cells.set(i * 65536 + j, c = kinds());
          c[kind].push(item);
        }
      }
    };
    let hasZ = false;
    for (const road of world.roads) {
      for (let i = 0; i + 1 < road.pts.length; i++) {
        const p = road.pts[i], q = road.pts[i + 1], dx = q[0] - p[0], dy = q[1] - p[1];
        const g = { road, x0: p[0], y0: p[1], z0: p[2], z1: q[2], dx, dy, len2: dx * dx + dy * dy || 1e-9,
          half: road.width / 2, hasZ: p.length > 2 && q.length > 2 };
        hasZ = hasZ || g.hasZ;
        add('segs', g, aabb([p, q]), g.half + REACH);
      }
    }
    for (const p of world.paved) {
      const poly = Array.isArray(p) ? p : p.poly, z = Array.isArray(p) || typeof p.z !== 'number' ? null : p.z;
      hasZ = hasZ || z !== null;
      add('paved', { poly, z }, aabb(poly), REACH);
    }
    // overlap() is a separating-axis test, exact only for convex shapes. Real footprints are often concave (an
    // L-shaped factory, a warehouse with nubs), and their hull would cover the yard road in the notch, so a
    // concave box goes in as the triangles of its ear-clipping.
    for (const box of world.boxes) for (const poly of convexParts(box)) add('boxes', { poly, stamp: 0 }, aabb(poly), 0);
    for (const b of world.bumps || []) {
      const count = Math.max(1, b.count || 1);
      const zone = { id: b.id, x: b.x, y: b.y, ux: Math.cos(b.heading), uy: Math.sin(b.heading),
        halfLen: b.length / 2, halfWid: b.width / 2, count, spacing: b.length / count };
      add('bumps', zone, aabb(rect(b.x, b.y, b.heading, b.length, b.width)), 30);  // reached from any axle
    }
    for (const b of world.barrels || []) add('barrels', b, [b.x, b.y, b.x, b.y], 30);
    // Big items join every cell, and a point in an empty cell sees only them.
    if (Object.values(big).some(list => list.length)) {
      for (const c of cells.values()) for (const k in big) c[k].push(...big[k]);
    }
    return {
      at: (x, y) => cells.get(Math.floor(x / CELL) * 65536 + Math.floor(y / CELL)) || big,
      cellsIn: ([x0, y0, x1, y1]) => {
        const out = [];
        for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
          for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) out.push(cells.get(i * 65536 + j) || big);
        }
        return out;
      },
      stamp: 0, hasZ, terrain: undefined,
    };
  }

  // Point in polygon (any simple polygon), and distance from a point to a polygon's boundary.
  function inPoly(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function segDist(x, y, ax, ay, dx, dy, len2) {
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  }
  function polyDist(poly, x, y) {
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const dx = poly[i][0] - poly[j][0], dy = poly[i][1] - poly[j][1];
      d = Math.min(d, segDist(x, y, poly[j][0], poly[j][1], dx, dy, dx * dx + dy * dy || 1e-9));
    }
    return d;
  }
  const fade = e => { const u = e / REACH; return (1 - u) * (1 - u) * (1 + 2 * u); };  // 1 at the edge, 0 at REACH

  // Terrain off the roads: the heightfield, else the legacy climb (flat, linear climb, plateau; depends on y
  // only), else a smooth fill from the road and paved heights, built once.
  function terrain(world, ix, x, y) {
    if (ix.terrain === undefined) ix.terrain = heightfield(world.terrain) || (world.climb || !ix.hasZ ? null : fill(world));
    if (ix.terrain) return bilinear(ix.terrain, x, y);
    const c = world.climb;
    return c ? c.rise * clamp((y - c.y0) / (c.y1 - c.y0), 0, 1) : 0;
  }

  function heightfield(t) {
    if (!t) return null;
    const z = t.z || t.heights || t.data, flat = z && Array.isArray(z[0]) ? z.flat() : z;
    const nx = t.nx ?? t.cols, ny = t.ny ?? t.rows, cell = t.cell ?? t.step, [x0, y0] = t.origin || [t.x0, t.y0];
    return flat && nx >= 2 && ny >= 2 && cell > 0 && flat.length >= nx * ny && Number.isFinite(x0 + y0)
      ? { x0, y0, cell, nx, ny, z: flat } : null;
  }

  function bilinear(h, x, y) {
    const fx = clamp((x - h.x0) / h.cell, 0, h.nx - 1), fy = clamp((y - h.y0) / h.cell, 0, h.ny - 1);
    const i = Math.min(h.nx - 2, Math.floor(fx)), j = Math.min(h.ny - 2, Math.floor(fy)), u = fx - i, v = fy - j;
    const k = j * h.nx + i, z = h.z;
    return (z[k] * (1 - u) + z[k + 1] * u) * (1 - v) + (z[k + h.nx] * (1 - u) + z[k + h.nx + 1] * u) * v;
  }

  // Terrain for maps without a heightfield: smoothly weighted averages of the road heights (sampled every 40 m)
  // and paved corners, on a 50 m grid over 300 m, tending to a 250 m grid over 2.5 km, then to their mean.
  // Elevation uses it only away from roads and paved areas.
  function fill(world) {
    const pts = [];
    for (const r of world.roads) {
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const p = r.pts[i], q = r.pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 40));
        if (p.length < 3 || q.length < 3) continue;
        for (let k = 0; k < n; k++) pts.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n, p[2] + (q[2] - p[2]) * k / n]);
      }
    }
    for (const p of world.paved) if (!Array.isArray(p) && typeof p.z === 'number') for (const [x, y] of p.poly) pts.push([x, y, p.z]);
    const mean = pts.reduce((a, p) => a + p[2], 0) / pts.length, [bx0, by0, bx1, by1] = world.bounds, pad = 1000;
    const grid = (G, R, under, c) => {
      const bins = new Map(), key = (i, j) => i * 65536 + j;
      for (const p of pts) {
        const k = key(Math.floor(p[0] / R), Math.floor(p[1] / R));
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(p);
      }
      const x0 = bx0 - pad, y0 = by0 - pad, nx = Math.ceil((bx1 - bx0 + 2 * pad) / G) + 1, ny = Math.ceil((by1 - by0 + 2 * pad) / G) + 1;
      const z = new Float64Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = x0 + i * G, y = y0 + j * G, bi = Math.floor(x / R), bj = Math.floor(y / R);
          let ws = c, zs = c * (under ? bilinear(under, x, y) : mean);
          for (let a = bi - 1; a <= bi + 1; a++) {
            for (let b = bj - 1; b <= bj + 1; b++) {
              for (const p of bins.get(key(a, b)) || []) {
                const d2 = ((p[0] - x) ** 2 + (p[1] - y) ** 2) / (R * R);
                if (d2 < 1) { const w = (1 - d2) * (1 - d2); ws += w; zs += w * p[2]; }
              }
            }
          }
          z[j * nx + i] = zs / ws;
        }
      }
      return { x0, y0, cell: G, nx, ny, z };
    };
    return grid(50, 300, grid(250, 2500, null, 0.01), 0.05);
  }

  // Elevation (m): roads and paved areas carry their own z and fade into the terrain within REACH of their
  // edges. Each road counts once, by its nearest segment, so its grade stays exact along the carriageway.
  // Where surfaces overlap (a ramp leaving the road it joins, a road through a lot) the nearer centreline
  // dominates, within a few metres, so a diverging ramp does not drag the highway's height with it.
  const NEAR = [];
  function elevation(world, x, y) {
    const ix = index(world), c = ix.at(x, y);
    let reach = 0, ws = 0, zs = 0;
    const add = (d, e, z) => {
      const base = e <= 0 ? 1 : fade(e), w = base * Math.exp(-d / 8);
      reach = Math.max(reach, base); ws += w; zs += w * z;
    };
    for (const p of c.paved) {
      if (p.z === null) continue;
      const e = inPoly(p.poly, x, y) ? 0 : polyDist(p.poly, x, y);
      if (e < REACH) add(e, e, p.z);
    }
    NEAR.length = 0;
    for (const g of c.segs) {
      if (!g.hasZ) continue;
      const t = clamp(((x - g.x0) * g.dx + (y - g.y0) * g.dy) / g.len2, 0, 1);
      const d = Math.hypot(x - g.x0 - t * g.dx, y - g.y0 - t * g.dy);
      if (d - g.half >= REACH) continue;
      const z = g.z0 + t * (g.z1 - g.z0), k = NEAR.indexOf(g.road);
      if (k < 0) NEAR.push(g.road, d, g.half, z);
      else if (d < NEAR[k + 1]) { NEAR[k + 1] = d; NEAR[k + 3] = z; }
    }
    for (let k = 0; k < NEAR.length; k += 4) add(NEAR[k + 1], NEAR[k + 1] - NEAR[k + 2], NEAR[k + 3]);
    if (reach >= 1) return zs / ws;
    return reach * (ws > 0 ? zs / ws : 0) + (1 - reach) * terrain(world, ix, x, y);
  }

  // Grade as [dz/dx, dz/dy], by central differences over 3 m, on the world's own ground when it has one (missions.js
  // gives the drawn ground), else on elevation(). ref is the rig's height, so where drivable surfaces overlap the
  // grade is the one of the surface the rig is on, as index.html draws it.
  function gradient(world, x, y, ref) {
    const h = 1.5, z = world.elevation ? (px, py) => world.elevation(px, py, ref) : (px, py) => elevation(world, px, py);
    const gx = (z(x + h, y) - z(x - h, y)) / (2 * h);
    const gy = (z(x, y + h) - z(x, y - h)) / (2 * h);
    // Surveyed roads and pads meet at seams where the blend is steeper than any real road (up to 50% in the
    // generated map). Cap the slope the dynamics see at 8%, above any grade on this map's real roads, so a seam never stalls a reversing truck.
    const k = Math.min(1, MAX_GRADE / (Math.hypot(gx, gy) || 1));
    return [gx * k, gy * k];
  }

  function inBumps(b, x, y) {
    const dx = x - b.x, dy = y - b.y;
    return Math.abs(dx * b.ux + dy * b.uy) <= b.halfLen && Math.abs(dy * b.ux - dx * b.uy) <= b.halfWid;
  }

  // 'bumps' | 'paved' | 'road' | 'offroad'. A road counts 1 m past its edge, as a shoulder.
  function surface(world, x, y) {
    const c = index(world).at(x, y);
    for (const b of c.bumps) if (inBumps(b, x, y)) return 'bumps';
    for (const p of c.paved) if (inPoly(p.poly, x, y)) return 'paved';
    for (const g of c.segs) if (segDist(x, y, g.x0, g.y0, g.dx, g.dy, g.len2) <= g.half + 1) return 'road';
    return 'offroad';
  }

  // The road whose carriageway (plus the shoulder) holds the point, nearest centreline first, or null.
  function roadAt(world, x, y) {
    let best = null, bd = Infinity;
    for (const g of index(world).at(x, y).segs) {
      const d = segDist(x, y, g.x0, g.y0, g.dx, g.dy, g.len2);
      if (d <= g.half + 1 && d < bd) { bd = d; best = g.road; }
    }
    return best;
  }

  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  // A polygon as convex pieces: itself when convex, else ear-clipped triangles.
  function convexParts(poly) {
    const n = poly.length;
    let area = 0;
    for (let i = 0; i < n; i++) area += poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1];
    const sign = Math.sign(area);
    if (n <= 3 || poly.every((p, i) => cross(p, poly[(i + 1) % n], poly[(i + 2) % n]) * sign >= 0)) return [poly];
    const ring = poly.slice(), out = [];
    const inTri = (p, a, b, c) => cross(a, b, p) * sign > 0 && cross(b, c, p) * sign > 0 && cross(c, a, p) * sign > 0;
    while (ring.length > 3) {
      let cut = false;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
        if (cross(a, b, c) * sign <= 0) continue;                      // reflex or flat corner
        if (ring.some(p => p !== a && p !== b && p !== c && inTri(p, a, b, c))) continue;
        out.push([a, b, c]); ring.splice(i, 1); cut = true; break;
      }
      if (!cut) { ring.splice(ring.findIndex((b, i) => cross(ring[(i + ring.length - 1) % ring.length], b, ring[(i + 1) % ring.length]) * sign <= 0), 1); }
    }
    out.push(ring);
    return out;
  }

  // Whether a convex polygon overlaps any obstacle box, or with `moving`, any vehicle in traffic.
  function blocked(world, poly, moving = true) {
    const ix = index(world), stamp = ++ix.stamp;
    for (const c of ix.cellsIn(aabb(poly))) {
      for (const box of c.boxes) {
        if (box.stamp === stamp) continue;
        box.stamp = stamp;
        if (overlap(poly, box.poly)) return true;
      }
    }
    // Moving traffic: convex outlines the browser refreshes every frame. Node runs have none.
    if (moving) for (const m of world.movers || []) if (overlap(poly, m)) return true;
    return false;
  }

  function createState(loadKey = 'full', opts = {}) {
    const P = PARAMS;
    const s = {
      load: loadKey, cargoMass: LOADS[loadKey].cargo,
      x: 75.3, y: 40, th: 0, psi: 0, v: 0, delta: 0, gear: 1,
      vy: 0, yawRate: 0, trailerYawRate: 0,              // rear-axle lateral velocity (m/s, along l), yaw rates (rad/s)
      drive: 0, regen: 0,                                // motor force at the wheels (N): drive along f, regen against motion
      brakeTractor: 0, brakeTrailer: 0, brakeLine: [],   // chamber pressure (0..1) and the air line's recent commands
      coupled: false, kx: 60, ky: 40, kpsi: 0,          // legacy: the one parked trailer's kingpin + heading
      trailers: null, trailerId: null, released: null,   // parked trailers [{id, x, y (kingpin), psi, cargoKg}]; the towed
      //                                                    one; the one just dropped, until the fifth wheel leaves it
      batteryKWh: P.batteryKWh * P.startSOC, energyKWh: 0, distance: 0, time: 0,
      collisions: 0, cargoCondition: 1, accel: 0, latAccel: 0, rollRisk: 0, power: 0, offRoad: false,
      surface: 'road', bump: 0, knocked: [],             // bump: vertical excitation 0..1; knocked: barrel ids
      phase: 'couple', score: 0, events: [],
    };
    Object.assign(s, opts);
    if (s.coupled) { s.phase = 'deliver'; s.psi = opts.psi ?? s.th; s.trailerId = s.trailerId || 'trailer'; }
    if (!s.trailers) s.trailers = s.coupled ? [] : [{ id: 'trailer', x: s.kx, y: s.ky, psi: s.kpsi, cargoKg: s.cargoMass }];
    return s;
  }

  const mass = s => PARAMS.tractorMass + (s.coupled ? PARAMS.trailerMass + s.cargoMass : 0);

  // Mass properties: the tractor, and a trailer made of the empty van plus evenly spread cargo. Lengths in m.
  function bodies(s) {
    const P = PARAMS, m2 = s.coupled ? P.trailerMass + s.cargoMass : 0;
    const mix = (van, cargo) => m2 ? (P.trailerMass * van + s.cargoMass * cargo) / m2 : 0;
    const h2 = mix(P.trailerCGHeight, P.cargoCGHeight);
    return {
      m1: P.tractorMass, a1: P.tractorCG, h1: P.tractorCGHeight, I1: P.tractorYawInertia,
      m2, e2: mix(P.trailerCG, P.cargoCG), h2, I2: m2 * (P.trailerLength ** 2 + P.width ** 2) / 12,
      // Static rollover threshold, m/s^2, of the unit with the higher CG: the trailer when coupled.
      roll: P.rollCompliance * P.halfTrack / (m2 ? h2 : P.tractorCGHeight) * G,
    };
  }

  function hitch(s) {
    const c = PARAMS.hitchOffset;
    return [s.x - c * Math.cos(s.th), s.y - c * Math.sin(s.th)];
  }

  function rect(cx, cy, h, len, w) {
    const c = Math.cos(h), sn = Math.sin(h), l = len / 2, ww = w / 2;
    return [[l, ww], [l, -ww], [-l, -ww], [-l, ww]].map(([a, b]) => [cx + a * c - b * sn, cy + a * sn + b * c]);
  }

  function tractorShape(s, cabOnly) {
    const P = PARAMS, len = cabOnly ? 4.5 : P.tractorLength, front = P.tractorFront;
    const off = front - len / 2;
    return rect(s.x + off * Math.cos(s.th), s.y + off * Math.sin(s.th), s.th, len, P.width);
  }

  // A trailer's footprint from its kingpin and heading.
  function trailerBox(kx, ky, h) {
    const P = PARAMS, off = P.kingpinToFront - P.trailerLength / 2;
    return rect(kx + off * Math.cos(h), ky + off * Math.sin(h), h, P.trailerLength, P.width);
  }
  function trailerShape(s) {
    return s.coupled ? trailerBox(...hitch(s), s.psi) : trailerBox(s.kx, s.ky, s.kpsi);
  }

  function trailerRear(s) {
    const P = PARAMS, [kx, ky] = hitch(s), d = P.trailerLength - P.kingpinToFront;
    return [kx - d * Math.cos(s.psi), ky - d * Math.sin(s.psi)];
  }

  function overlap(a, b) {
    for (const poly of [a, b]) {
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length], nx = q[1] - p[1], ny = p[0] - q[0];
        let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
        for (const [x, y] of a) { const d = x * nx + y * ny; amin = Math.min(amin, d); amax = Math.max(amax, d); }
        for (const [x, y] of b) { const d = x * nx + y * ny; bmin = Math.min(bmin, d); bmax = Math.max(bmax, d); }
        if (amax < bmin || bmax < amin) return false;
      }
    }
    return true;
  }

  function collides(s, world) {
    const tractor = tractorShape(s, false);
    const shapes = s.coupled ? [tractor, trailerShape(s)] : [tractor];
    const [x0, y0, x1, y1] = world.bounds;
    for (const sh of shapes) {
      if (sh.some(([x, y]) => x < x0 || x > x1 || y < y0 || y > y1)) return true;
      if (blocked(world, sh)) return true;
    }
    // A parked trailer: the tractor frame slides under it, so only the cab can hit it; a towed trailer hits whole.
    const cab = tractorShape(s, true), reach = PARAMS.trailerLength + PARAMS.tractorLength + 10;
    for (const t of s.trailers) {
      if (Math.abs(t.x - s.x) > reach || Math.abs(t.y - s.y) > reach) continue;
      const parked = trailerBox(t.x, t.y, t.psi);
      if (overlap(cab, parked) || (s.coupled && overlap(shapes[1], parked))) return true;
    }
    return false;
  }

  // Couples to a parked trailer whose kingpin is at the fifth wheel and whose heading matches the tractor's.
  // The trailer just dropped (s.released) couples again only by action: the jaws stay open until the fifth
  // wheel has left its kingpin.
  function couple(s, explicit) {
    const [hx, hy] = hitch(s);
    const i = s.trailers.findIndex(t => (explicit || t.id !== s.released) &&
      Math.hypot(hx - t.x, hy - t.y) < 0.8 && Math.abs(wrap(s.th - t.psi)) < 0.2);
    if (s.coupled || i < 0) return;
    const [t] = s.trailers.splice(i, 1);
    s.coupled = true; s.trailerId = t.id; s.cargoMass = t.cargoKg; s.psi = t.psi;
    s.v = s.vy = s.yawRate = s.trailerYawRate = 0;
    if (s.phase === 'couple') s.phase = 'deliver';
    s.events.push('coupled');
  }

  // Driver actions: a gear change or uncoupling needs the rig nearly stopped; the dropped trailer stays put on
  // its spring brakes. Coupling by action accepts a slow creep in either gear.
  function act(s, a) {
    const speed = Math.abs(s.v);
    if ((a.gear === 1 || a.gear === -1) && speed < 0.5) s.gear = a.gear;
    if (a.couple && speed < 1) couple(s, true);
    if (a.uncouple && s.coupled && speed < 0.2) {
      const [kx, ky] = hitch(s);
      s.trailers.push({ id: s.trailerId, x: kx, y: ky, psi: s.psi, cargoKg: s.cargoMass });
      s.released = s.trailerId;
      s.coupled = false; s.trailerId = null; s.cargoMass = 0; s.trailerYawRate = 0; s.brakeTrailer = 0;
      s.events.push('uncoupled');
    }
  }

  // The rig's axles (front, drive, trailer) as points.
  function axles(x, y, th, psi, coupled) {
    const P = PARAMS, c = P.hitchOffset, kx = x - c * Math.cos(th), ky = y - c * Math.sin(th);
    const out = [x + P.wheelbase * Math.cos(th), y + P.wheelbase * Math.sin(th), x, y];
    if (coupled) out.push(kx - P.kingpinToAxle * Math.cos(psi), ky - P.kingpinToAxle * Math.sin(psi));
    return out;
  }

  // Each axle crossing a bump strip excites the body (s.bump, decaying) and costs speed through the bumps
  // surface's rolling resistance in step(). Crossing fast enough to jolt the load damages cargo.
  function bumps(s, prev, world, dt, speed) {
    const P = PARAMS;
    s.bump *= Math.exp(-dt / P.bumpDecay);
    const zones = index(world).at(s.x, s.y).bumps;
    if (!zones.length) return;
    const a = axles(prev.x, prev.y, prev.th, prev.psi, s.coupled), b = axles(s.x, s.y, s.th, s.psi, s.coupled);
    let hits = 0;
    for (const z of zones) {
      for (let i = 0; i < b.length; i += 2) {
        const dx = b[i] - z.x, dy = b[i + 1] - z.y;
        if (Math.abs(dy * z.ux - dx * z.uy) > z.halfWid) continue;
        const a0 = (a[i] - z.x) * z.ux + (a[i + 1] - z.y) * z.uy, a1 = dx * z.ux + dy * z.uy;
        // Strips sit at -halfLen + spacing (k + 1/2), k = 0..count-1; count those passed this step.
        const k0 = Math.max(0, Math.floor((Math.min(a0, a1) + z.halfLen) / z.spacing - 0.5) + 1);
        const k1 = Math.min(z.count - 1, Math.floor((Math.max(a0, a1) + z.halfLen) / z.spacing - 0.5));
        hits += Math.max(0, k1 - k0 + 1);
      }
    }
    if (!hits) return;
    const amp = clamp(speed / P.bumpFullSpeed, 0.2, 1);
    s.bump = Math.max(s.bump, amp);
    s.events.push('bump');
    if (s.coupled && s.cargoMass > 0 && amp > P.bumpSafe) {
      s.cargoCondition = Math.max(0, s.cargoCondition - P.bumpDamage * hits * (amp - P.bumpSafe) / (1 - P.bumpSafe));
    }
  }

  // Barrels are light: touching one knocks it over (s.knocked) without stopping the rig.
  function barrels(s, world) {
    const near = index(world).at(s.x, s.y).barrels;
    if (!near.length) return;
    const shapes = s.coupled ? [tractorShape(s, false), trailerShape(s)] : [tractorShape(s, false)];
    for (const b of near) {
      if (s.knocked.includes(b.id) || !shapes.some(sh => inPoly(sh, b.x, b.y) || polyDist(sh, b.x, b.y) < b.r)) continue;
      s.knocked.push(b.id);
      s.events.push('barrel');
    }
  }

  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  // ---------- Forces ----------

  // Axle normal loads [steer, drive, trailer] in N, from each body's pitch balance. aEff is the forward
  // acceleration plus g times the uphill grade; both move load rearward. The fifth wheel carries the trailer's
  // nose and pushes or pulls at its height. trailerBrake (N) acts at the ground and unloads the trailer tandem.
  function axleLoads(B, aEff, sgn, trailerBrake, absGrip) {
    const P = PARAMS, h5 = P.fifthWheelHeight;
    let Nt = 0, K = 0, Kx = 0;
    if (B.m2) {
      const N0 = B.m2 * (B.e2 * G + (B.h2 - h5) * aEff) / P.kingpinToAxle;
      const Xt = -sgn * Math.min(trailerBrake, absGrip * N0);   // trailer tyre force, + forward
      Nt = N0 + h5 * Xt / P.kingpinToAxle;
      K = B.m2 * G - Nt;             // fifth-wheel load, down on the tractor
      Kx = B.m2 * aEff - Xt;         // fifth-wheel force on the trailer, + forward
    }
    const Nf = (B.m1 * (B.a1 * G - B.h1 * aEff) - P.hitchOffset * K - h5 * Kx) / P.wheelbase;
    return [Math.max(0, Nf), Math.max(0, B.m1 * G + K - Nf), Math.max(0, Nt)];
  }

  // Cornering stiffness (N/rad) of an axle group carrying N over n tyres; degressive in load.
  function cornering(N, n) {
    const P = PARAMS;
    return n * P.corneringCoeff * P.tyreRefLoad * Math.pow(N / (n * P.tyreRefLoad), P.loadSensitivity);
  }

  // Fiala brush tyre: lateral force (N) for slip tanA, cornering stiffness C and available grip Fmax.
  // Linear at small slip, then saturates smoothly; the tyre slides at full Fmax beyond tanA = 3 Fmax / C.
  function fiala(C, Fmax, tanA) {
    if (Fmax <= 0) return 0;
    const k = 1 - Math.min(1, C * Math.abs(tanA) / (3 * Fmax));
    return -Math.sign(tanA) * Fmax * (1 - k * k * k);
  }

  // Friction circle: the lateral grip an axle has left while it transmits Fx.
  const lateralGrip = (grip, Fx) => Math.sqrt(Math.max(0, grip * grip - Fx * Fx));
  // tan(slip angle). The 1 m/s floor keeps the tyre damping, C / (m vx), integrable at SUBSTEPS near standstill.
  const slip = (vy, vx) => vy / Math.max(Math.abs(vx), 1);

  // Every force on the rig at this instant. Longitudinal tyre forces act along each wheel (+ forward), lateral
  // ones across it. Returns the lumped forces the kinematic model uses and, when the tyre-force model is
  // active, the generalized forces Q on (v, vy, yawRate, trailerYawRate): Q[2] is the yaw moment about the
  // rear axle (trailer forces reach it through the hitch), Q[3] the trailer's moment about the kingpin.
  function forces(s, B, env) {
    const P = PARAMS, L = P.wheelbase, hh = -P.hitchOffset, L2 = P.kingpinToAxle;
    const u = s.v, w = s.vy, r = s.yawRate, r2 = s.trailerYawRate, mu = env.mu, absGrip = P.absSlip * mu;
    const sgn = u > 0 ? 1 : u < 0 ? -1 : env.dir;           // the way the wheels roll, or are about to
    const c1 = Math.cos(s.th), s1 = Math.sin(s.th), grade = env.gx * c1 + env.gy * s1;

    const [Nf, Nr, Nt] = axleLoads(B, s.accel + G * grade, sgn, B.m2 ? s.brakeTrailer * P.brakeTrailer : 0, absGrip);
    const bf = Math.min(s.brakeTractor * P.brakeSteer, absGrip * Nf);
    const br = Math.min(Math.max(s.brakeTractor * P.brakeDrive, s.regen), absGrip * Nr); // regen replaces friction
    const bt = B.m2 ? Math.min(s.brakeTrailer * P.brakeTrailer, absGrip * Nt) : 0;
    const drive = clamp(s.drive, -P.tractionSlip * mu * Nr, P.tractionSlip * mu * Nr);   // traction control
    const Fxf = -sgn * (bf + env.crr * Nf);
    const Fxr = clamp(drive - sgn * (br + env.crr * Nr), -mu * Nr, mu * Nr);
    const Fxt = -sgn * (bt + env.crr * Nt);
    const F = {
      drive, regen: Math.min(s.regen, br), fResist: bf + br + bt + env.crr * (Nf + Nr + Nt),
      fAir: 0.5 * RHO * env.cdA * u * Math.abs(u), fGrade: (B.m1 + B.m2) * G * grade, Q: null,
    };
    if (env.beta >= 1) return F;

    // Lateral tyre forces from the slip of each axle's contact patch, within the grip the circle leaves.
    const cd = Math.cos(s.delta), sd = Math.sin(s.delta);
    const phi = s.th - s.psi, cp = B.m2 ? Math.cos(phi) : 1, sp = B.m2 ? Math.sin(phi) : 0;
    const vyFront = w + L * r, vyHitch = w + hh * r;
    const Fyf = fiala(cornering(Nf, P.steerTyres), lateralGrip(mu * Nf, Fxf), slip(vyFront * cd - u * sd, u * cd + vyFront * sd));
    const Fyr = fiala(cornering(Nr, P.driveTyres), lateralGrip(mu * Nr, Fxr), slip(w, u));
    const Fyt = B.m2 ? fiala(cornering(Nt, P.trailerTyres), lateralGrip(mu * Nt, Fxt),
      slip(u * sp + vyHitch * cp - L2 * r2, u * cp - vyHitch * sp)) : 0;

    // Into the tractor frame (x along f, y along l). Gravity acts down the slope at each body's CG.
    const Xf = Fxf * cd - Fyf * sd, Yf = Fxf * sd + Fyf * cd;
    const Xt = Fxt * cp + Fyt * sp, Yt = Fyt * cp - Fxt * sp;
    const across = -env.gx * s1 + env.gy * c1;              // slope across the tractor
    const g1y = -B.m1 * G * across, g2y = -B.m2 * G * across;
    const g2l = -B.m2 * G * (-env.gx * Math.sin(s.psi) + env.gy * Math.cos(s.psi)); // across the trailer
    F.Q = [
      Xf + Fxr + Xt - F.fAir - F.fGrade,
      Yf + Fyr + Yt + g1y + g2y,
      L * Yf + B.a1 * g1y + hh * (Yt + g2y),
      -L2 * Fyt - B.e2 * g2l,
    ];
    return F;
  }

  // ---------- Integration ----------

  const MM = new Float64Array(16), NU = new Float64Array(4);

  // Solves M x = b for a symmetric positive-definite 4x4 M (row-major); overwrites both, returns b.
  function solve4(M, b) {
    for (let k = 0; k < 4; k++) {
      for (let i = k + 1; i < 4; i++) {
        const f = M[i * 4 + k] / M[k * 4 + k];
        for (let j = k; j < 4; j++) M[i * 4 + j] -= f * M[k * 4 + j];
        b[i] -= f * b[k];
      }
    }
    for (let i = 3; i >= 0; i--) {
      let sum = b[i];
      for (let j = i + 1; j < 4; j++) sum -= M[i * 4 + j] * b[j];
      b[i] = sum / M[i * 4 + i];
    }
    return b;
  }

  // Equations of motion of tractor and trailer pinned at the fifth wheel (Kane's method, so the hitch force
  // drops out): M(phi) d/dt[v, vy, yawRate, trailerYawRate] = Q - c, where c holds the centripetal and
  // Coriolis terms. v and vy are the rear axle's velocity in the tractor frame. Returns the derivatives.
  function accelerations(s, B, Q) {
    const hh = -PARAMS.hitchOffset, { m1, m2, a1, e2 } = B;
    const u = s.v, w = s.vy, r = s.yawRate, r2 = s.trailerYawRate;
    const phi = s.th - s.psi, cp = m2 ? Math.cos(phi) : 1, sp = m2 ? Math.sin(phi) : 0;
    const M = MM, swing = m2 * e2 * r2 * r2, hitchAx = -w * r - hh * r * r;  // hitch acceleration along f, less dv/dt
    M[0] = m1 + m2; M[1] = 0; M[2] = 0; M[3] = -m2 * e2 * sp;
    M[5] = m1 + m2; M[6] = m1 * a1 + m2 * hh; M[7] = -m2 * e2 * cp;
    M[10] = B.I1 + m1 * a1 * a1 + m2 * hh * hh; M[11] = -m2 * e2 * hh * cp;
    M[15] = m2 ? B.I2 + m2 * e2 * e2 : 1;                     // bobtail: a dummy row keeps trailerYawRate at rest
    M[4] = M[1]; M[8] = M[2]; M[9] = M[6]; M[12] = M[3]; M[13] = M[7]; M[14] = M[11];
    NU[0] = Q[0] - m1 * (-w * r - a1 * r * r) - m2 * hitchAx - swing * cp;
    NU[1] = Q[1] - (m1 + m2) * u * r + swing * sp;
    NU[2] = Q[2] - m1 * a1 * u * r - m2 * hh * u * r + hh * swing * sp;
    NU[3] = Q[3] + m2 * e2 * (hitchAx * sp + u * r * cp);
    return solve4(M, NU);
  }

  // One substep of length h. Forces first, then semi-implicit Euler: new velocities, then positions with
  // them. Below dynamicSpeed the result blends toward the no-slip kinematic model, by env.beta (1 = kinematic).
  // Returns battery power (W).
  function integrate(s, B, env, h) {
    const P = PARAMS, beta = env.beta, m = B.m1 + B.m2, u0 = s.v, w0 = s.vy;
    const F = forces(s, B, env);

    // Kinematic model: lumped longitudinal balance. Brakes and rolling resistance cannot reverse the motion.
    let uKin = u0;
    if (beta > 0) {
      uKin = u0 + (F.drive - F.fAir - F.fGrade) / m * h;
      const dv = F.fResist / m * h;
      if (Math.abs(uKin) <= dv && Math.abs(F.drive - F.fGrade) <= F.fResist) uKin = 0; // static hold
      else uKin -= Math.sign(uKin || F.drive - F.fGrade) * dv;
    }
    let uDyn = u0, wDyn = 0, rDyn = 0, r2Dyn = 0, axDyn = 0, latDyn = 0;
    if (beta < 1) {
      const a = accelerations(s, B, F.Q);
      uDyn = u0 + a[0] * h; wDyn = w0 + a[1] * h; rDyn = s.yawRate + a[2] * h; r2Dyn = s.trailerYawRate + a[3] * h;
      axDyn = a[0] - w0 * s.yawRate; latDyn = a[1] + u0 * s.yawRate; // rear-axle acceleration, body frame
    }

    const u = beta * uKin + (1 - beta) * uDyn, vm = (u0 + u) / 2;
    const w = (1 - beta) * wDyn;                           // kinematic: the drive tandem does not slide
    const rKin = vm * Math.tan(s.delta) / P.wheelbase, r = beta * rKin + (1 - beta) * rDyn;
    const c = Math.cos(s.th), sn = Math.sin(s.th);
    s.x += (vm * c - w * sn) * h;
    s.y += (vm * sn + w * c) * h;
    s.th = wrap(s.th + r * h);
    if (s.coupled) {
      // Kinematic: the trailer tandem does not slide, so it swings toward the hitch's path.
      const phi = s.th - s.psi, r2Kin = (vm * Math.sin(phi) + (w - P.hitchOffset * r) * Math.cos(phi)) / P.kingpinToAxle;
      s.trailerYawRate = beta * r2Kin + (1 - beta) * r2Dyn;
      s.psi = wrap(s.psi + s.trailerYawRate * h);
    }
    // What an accelerometer at the rear axle reads. The kinematic-model blend itself is not a force.
    s.accel = beta * (uKin - u0) / h + (1 - beta) * axDyn;
    s.latAccel = beta * vm * rKin + (1 - beta) * latDyn;
    s.v = u; s.vy = w; s.yawRate = r;
    s.distance += Math.abs(vm) * h;

    // Energy: motoring draws mech/eta, regen returns mech*eta.
    const mech = F.drive * vm - F.regen * Math.abs(vm);
    return (mech >= 0 ? mech / P.efficiency : mech * P.efficiency) + P.auxPower;
  }

  // Air-line dead time: the command issued at or before time t (0 before any). line is [t0, c0, t1, c1, ...].
  function delayed(line, t) {
    let c = 0;
    for (let i = 0; i < line.length && line[i] <= t + 1e-9; i += 2) c = line[i + 1];
    return c;
  }

  // Brake chamber pressure follows its delayed command as a first-order lag; it exhausts more slowly.
  function airLag(p, target, tau, dt) {
    return p + (target - p) * (1 - Math.exp(-dt / (target < p ? tau * PARAMS.brakeRelease : tau)));
  }

  // input: { steer: -1..1, throttle: 0..1, brake: 0..1, actions?: { gear?: 1 | -1, couple?, uncouple? } }.
  // A caller may also set s.gear itself while stopped.
  function step(s, input, dt, world = WORLD) {
    if (input.actions) act(s, input.actions);
    const P = PARAMS, B = bodies(s), m = B.m1 + B.m2, dir = s.gear, v0 = s.v, speed = Math.abs(v0);
    // Roll stability control: past rscOnset of the rollover threshold it cuts torque and brakes.
    const rsc = clamp((s.rollRisk - P.rscOnset) / (1 - P.rscOnset), 0, 1);
    const steer = clamp(input.steer || 0, -1, 1);
    const throttle = s.batteryKWh > 0 ? clamp(input.throttle || 0, 0, 1) * (1 - rsc) : 0;
    const brake = clamp(input.brake || 0, 0, 1);

    // Steering: rate-limited, and capped so steady lateral acceleration stays under escTarget of the rollover
    // threshold or of the grip left beside the current braking or drive. Coupled, the cap also bounds
    // articulation: at the bobtail's 0.78 rad the hitch would circle inside the 12.5 m kingpin-to-axle
    // distance and the trailer would fold without limit.
    s.surface = surface(world, s.x, s.y);
    s.offRoad = s.surface === 'offroad';
    const mu = s.offRoad ? P.muOffRoad : P.mu, grip = Math.sqrt(Math.max(0, (mu * G) ** 2 - s.accel ** 2));
    const lim = Math.min(s.coupled ? P.maxSteerCoupled : P.maxSteer,
      Math.atan(P.escTarget * Math.min(B.roll, grip) * P.wheelbase / Math.max(v0 * v0 + s.vy * s.vy, 1e-6)));
    s.delta += clamp(steer * lim - s.delta, -P.steerRate * dt, P.steerRate * dt);
    s.delta = clamp(s.delta, -lim, lim);

    // The pedals ask for a retarding force (N): lift-off asks for regen, the brake pedal for a deceleration.
    const charge = clamp((1 - s.batteryKWh / P.batteryKWh) / (1 - P.regenFullSOC), 0, 1); // regen taper near full
    const regenAvail = Math.min(P.regenDecel * m, P.regenPower / Math.max(speed, 1)) * charge;
    const capacity = P.brakeSteer + P.brakeDrive + (s.coupled ? P.brakeTrailer : 0);
    const want = Math.max(throttle === 0 ? P.liftRegen * regenAvail : 0, brake ** P.pedalCurve * P.pedalDecel * m);

    // Air brakes: the friction share plus stability braking, as a fraction of full application, reaches the
    // tractor chambers after tractorBrakeDelay and the trailer's after trailerBrakeDelay. Regen covers the
    // drive axle's share first; regen beyond that share lowers the other axles' pressure instead.
    const friction = regenAvail <= want * P.brakeDrive / capacity ? want / capacity
      : Math.max(0, want - regenAvail) / (capacity - P.brakeDrive);
    const line = s.brakeLine;
    line.push(s.time, Math.min(1, friction + rsc * P.rscBrake));
    while (line.length > 2 && line[2] <= s.time - P.trailerBrakeDelay + 1e-9) line.splice(0, 2);
    s.brakeTractor = airLag(s.brakeTractor, delayed(line, s.time - P.tractorBrakeDelay), P.tractorBrakeTau, dt);
    s.brakeTrailer = airLag(s.brakeTrailer, delayed(line, s.time - P.trailerBrakeDelay), P.trailerBrakeTau, dt);

    // Motor: drive force along the gear, or regen against the motion; both follow a first-order torque lag.
    // Regen fills whatever the steer and trailer chambers do not yet supply (forces() lets it replace the
    // drive axle's friction).
    const reverseCap = dir < 0 ? Math.max(0, 1 - speed / P.reverseSpeed) : 1;
    const driveTarget = dir * throttle * reverseCap * Math.min(P.maxDriveForce, P.peakPower / Math.max(speed, 1));
    const chambers = s.brakeTractor * P.brakeSteer + (s.coupled ? s.brakeTrailer * P.brakeTrailer : 0);
    const regenTarget = clamp(want - chambers, 0, regenAvail);
    const kMotor = 1 - Math.exp(-dt / P.motorTau);
    s.drive += (driveTarget - s.drive) * kMotor;
    s.regen += (regenTarget - s.regen) * kMotor;

    if (world.elevation) s.z = world.elevation(s.x, s.y, s.z);   // undefined at a new state: the surface nearest the ground
    const [gx, gy] = gradient(world, s.x, s.y, s.z);
    // The tyre-force model takes over with the rear axle's speed, sideways included, so a sliding rig stays dynamic.
    const blend = clamp((Math.hypot(v0, s.vy) - P.kinematicSpeed) / (P.dynamicSpeed - P.kinematicSpeed), 0, 1);
    const env = {
      dir, gx, gy, mu, crr: s.offRoad ? P.crrOffRoad : s.surface === 'bumps' ? P.crr + P.bumpDrag * speed : P.crr,
      cdA: s.coupled ? P.cdA : P.cdATractor, beta: 1 - blend * blend * (3 - 2 * blend),  // smoothstep
    };

    const prev = { x: s.x, y: s.y, th: s.th, psi: s.psi };
    const n = env.beta < 1 ? SUBSTEPS : 1;
    let power = 0, ax = 0, lat = 0;
    for (let i = 0; i < n; i++) { power += integrate(s, B, env, dt / n) / n; ax += s.accel / n; lat += s.latAccel / n; }
    s.accel = ax;
    s.latAccel = lat;
    s.rollRisk = Math.min(1, Math.abs(lat) / B.roll);
    s.power = power;
    s.energyKWh += power * dt / 3.6e6;
    s.batteryKWh = clamp(s.batteryKWh - power * dt / 3.6e6, 0, P.batteryKWh);
    s.time += dt;

    // Only cargo can be damaged: an empty trailer has nothing to break.
    const carrying = s.coupled && s.cargoMass > 0;
    const jackknife = s.coupled && Math.abs(wrap(s.th - s.psi)) > P.jackknifeAngle;
    if (jackknife || collides(s, world)) {
      // The rig stops where it last stood clear, and the motor lets go: pressing on would only pin it against
      // the obstacle, while backing off in the other gear stays free.
      Object.assign(s, prev);
      s.drive = 0;
      if (speed > 0.5) {
        s.collisions++;
        s.cargoCondition = Math.max(0, s.cargoCondition - (carrying ? 0.02 + 0.01 * speed : 0));
        s.events.push(jackknife ? 'jackknife' : 'collision');
      }
      s.v = s.vy = s.yawRate = s.trailerYawRate = 0; s.accel = s.latAccel = s.rollRisk = 0;
      return s;
    }
    bumps(s, prev, world, dt, speed);
    barrels(s, world);

    // Harsh driving damages cargo: braking or launching hard enough to slide it, or cornering where stability
    // control steps in.
    if (carrying && (Math.abs(s.accel) > P.cargoSlide || s.rollRisk > P.rscOnset)) {
      s.cargoCondition = Math.max(0, s.cargoCondition - 0.05 * dt);
    }

    if (s.released) {
      const t = s.trailers.find(x => x.id === s.released), [hx, hy] = hitch(s);
      if (!t || Math.hypot(hx - t.x, hy - t.y) > 2) s.released = null;
    }
    if (!s.coupled && s.gear < 0 && speed < 3) couple(s, false);
    if (s.phase === 'deliver' && world.yard && inPoly(world.yard, s.x, s.y)) { s.phase = 'dock'; s.events.push('yard'); }
    if (s.phase === 'dock' && world.dock && Math.abs(s.v) < 0.05) {
      const d = world.dock, [rx, ry] = trailerRear(s);
      if (Math.abs(rx - d.x) < d.tolPos && Math.abs(ry - d.y) < 1.5 && Math.abs(wrap(s.psi - d.heading)) < d.tolAngle) {
        s.phase = 'done';
        s.score = Math.round(Math.max(0, 1000 - 50 * s.collisions - 500 * (1 - s.cargoCondition)
          - Math.max(0, s.time - 240) - 2 * s.energyKWh));
        s.events.push('docked');
      }
    }
    return s;
  }

  const api = {
    PARAMS, LOADS, WORLD, MPH, MAX_GRADE, createState, step, hitch, tractorShape, trailerShape, trailerBox, trailerRear, mass,
    elevation, gradient, surface, roadAt, blocked,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sim = api;
})(this);
