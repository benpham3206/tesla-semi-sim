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

  // Elevation depends on y only: flat, linear climb, plateau.
  function gradient(world, x, y) {
    const c = world.climb;
    if (!c) return [0, 0];
    return y < c.y0 && y > c.y1 ? [0, c.rise / (c.y1 - c.y0)] : [0, 0];
  }
  function elevation(world, x, y) {
    const c = world.climb;
    if (!c) return 0;
    return c.rise * Math.min(1, Math.max(0, (y - c.y0) / (c.y1 - c.y0)));
  }

  function createState(loadKey = 'full', opts = {}) {
    const P = PARAMS;
    const s = {
      load: loadKey, cargoMass: LOADS[loadKey].cargo,
      x: 75.3, y: 40, th: 0, psi: 0, v: 0, delta: 0, gear: 1,
      vy: 0, yawRate: 0, trailerYawRate: 0,              // rear-axle lateral velocity (m/s, along l), yaw rates (rad/s)
      drive: 0, regen: 0,                                // motor force at the wheels (N): drive along f, regen against motion
      brakeTractor: 0, brakeTrailer: 0, brakeLine: [],   // chamber pressure (0..1) and the air line's recent commands
      coupled: false, kx: 60, ky: 40, kpsi: 0,          // parked trailer kingpin + heading
      batteryKWh: P.batteryKWh * P.startSOC, energyKWh: 0, distance: 0, time: 0,
      collisions: 0, cargoCondition: 1, accel: 0, latAccel: 0, rollRisk: 0, power: 0, offRoad: false,
      phase: 'couple', score: 0, events: [],
    };
    Object.assign(s, opts);
    if (s.coupled) { s.phase = 'deliver'; s.psi = opts.psi ?? s.th; }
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

  function trailerShape(s) {
    const P = PARAMS;
    const [kx, ky] = s.coupled ? hitch(s) : [s.kx, s.ky];
    const h = s.coupled ? s.psi : s.kpsi;
    const off = P.kingpinToFront - P.trailerLength / 2;
    return rect(kx + off * Math.cos(h), ky + off * Math.sin(h), h, P.trailerLength, P.width);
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

  function inside(poly, x, y) {
    return x >= poly[0][0] && x <= poly[2][0] && y >= poly[0][1] && y <= poly[2][1];
  }

  function onRoad(world, x, y) {
    if (world.paved.some(p => inside(p, x, y))) return true;
    return world.roads.some(r => r.pts.some((p, i) => {
      const q = r.pts[i + 1];
      if (!q) return false;
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy) <= r.width / 2 + 1;
    }));
  }

  function collides(s, world) {
    const tractor = tractorShape(s, false);
    const shapes = s.coupled ? [tractor, trailerShape(s)] : [tractor];
    const [x0, y0, x1, y1] = world.bounds;
    for (const sh of shapes) {
      if (sh.some(([x, y]) => x < x0 || x > x1 || y < y0 || y > y1)) return true;
      if (world.boxes.some(b => overlap(sh, b))) return true;
    }
    // Uncoupled: the tractor frame slides under the trailer; only the cab can hit it.
    return !s.coupled && overlap(tractorShape(s, true), trailerShape(s));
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

  // input: { steer: -1..1, throttle: 0..1, brake: 0..1 }; s.gear (1 | -1) is set by the caller when stopped.
  function step(s, input, dt, world = WORLD) {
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
    s.offRoad = !onRoad(world, s.x, s.y);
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

    const [gx, gy] = gradient(world, s.x, s.y);
    // The tyre-force model takes over with the rear axle's speed, sideways included, so a sliding rig stays dynamic.
    const blend = clamp((Math.hypot(v0, s.vy) - P.kinematicSpeed) / (P.dynamicSpeed - P.kinematicSpeed), 0, 1);
    const env = {
      dir, gx, gy, mu, crr: s.offRoad ? P.crrOffRoad : P.crr,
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

    const jackknife = s.coupled && Math.abs(wrap(s.th - s.psi)) > P.jackknifeAngle;
    if (jackknife || collides(s, world)) {
      Object.assign(s, prev);
      if (speed > 0.5) {
        s.collisions++;
        s.cargoCondition = Math.max(0, s.cargoCondition - (s.coupled ? 0.02 + 0.01 * speed : 0));
        s.events.push(jackknife ? 'jackknife' : 'collision');
      }
      s.v = s.vy = s.yawRate = s.trailerYawRate = 0; s.accel = s.latAccel = s.rollRisk = 0;
      return s;
    }

    // Harsh driving damages cargo: braking or launching hard enough to slide it, or cornering where stability
    // control steps in.
    if (s.coupled && (Math.abs(s.accel) > P.cargoSlide || s.rollRisk > P.rscOnset)) {
      s.cargoCondition = Math.max(0, s.cargoCondition - 0.05 * dt);
    }

    if (s.phase === 'couple' && s.gear < 0 && speed < 3) {
      const [hx, hy] = hitch(s);
      if (Math.hypot(hx - s.kx, hy - s.ky) < 0.8 && Math.abs(wrap(s.th - s.kpsi)) < 0.2) {
        s.coupled = true; s.psi = s.kpsi; s.v = s.vy = s.yawRate = s.trailerYawRate = 0;
        s.phase = 'deliver'; s.events.push('coupled');
      }
    }
    if (s.phase === 'deliver' && inside(world.yard, s.x, s.y)) { s.phase = 'dock'; s.events.push('yard'); }
    if (s.phase === 'dock' && Math.abs(s.v) < 0.05) {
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

  const api = { PARAMS, LOADS, WORLD, MPH, createState, step, hitch, tractorShape, trailerShape, trailerRear, elevation, mass };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sim = api;
})(this);
