// Electric semi cab interior: a low-poly 3D cab, a steering wheel, and two live screens.
// Local frame is the tractor body: +X forward, +Y up, +Z to the driver's right, origin at the rear axle on the ground.
// The eye sits 0.5 m behind the front axle on the centreline, 2.6 m above the road (research: dynamics-params.md).
// No brand text or logos anywhere: the real wheel's badge is deliberately left off.
//
// buildCab(T, { params, words, fmt }) -> { group, mirrors, screens, spin, wheel(angle), eye, update(s, dt, nav),
//   renderViews(renderer, scene, showExterior) }
//   group   interior meshes, add to the tractor body and show only in the cab view (6 draws)
//   mirrors exterior mirror heads, always visible (1 draw)
//   nav     { route, target, man: { d, dir } | null, rem: metres | null, limit: posted limit in the player's units | null },
//           read at <= 15 Hz;
//           man and rem come from ui.js, the one source the objective pill also reads, so the two never disagree
//   words   the cab strings (ui.js T.cab); fmt  { speed(mps), speedUnit(), distance(m), metric() } in the player's units, also from ui.js
// Screens redraw only when a shown value changes, and at most every 66 ms. renderViews draws the right screen's three
// camera views at the same pace, one per frame; call it before the main render every frame the cab is on screen.

const MIN_GAP = 0.066;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function buildCab(T, { params: P, words: W_, fmt }) {
  const eye = new T.Vector3(P.wheelbase - 0.5, 2.6, 0);

  // ---------- Geometry merged into one vertex-coloured mesh per group ----------
  const merge = parts => {
    const pos = [], nor = [], col = [], c = new T.Color();
    for (const { geo, color, m } of parts) {
      const g = geo.toNonIndexed(); g.applyMatrix4(m);
      c.set(color);
      const p = g.attributes.position.array, n = g.attributes.normal.array;
      for (let i = 0; i < p.length; i += 3) { pos.push(p[i], p[i + 1], p[i + 2]); nor.push(n[i], n[i + 1], n[i + 2]); col.push(c.r, c.g, c.b); }
      g.dispose();
    }
    const out = new T.BufferGeometry();
    out.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
    out.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    return out;
  };
  const mk = () => { const parts = []; return { parts,
    box(w, h, d, x, y, z, color, rz = 0, ry = 0) {
      const m = new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(0, ry, rz)), new T.Vector3(1, 1, 1));
      parts.push({ geo: new T.BoxGeometry(w, h, d), color, m });
    },
    boxM(w, h, d, m, color) { parts.push({ geo: new T.BoxGeometry(w, h, d), color, m }); } }; };
  const matte = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });

  const LIGHT = '#b9bbbd', LIGHT2 = '#7d8084', DARK = '#2b2e32', TRIM = '#1e2023', PILLAR = '#6d7175', BEZEL = '#040506';
  const it = mk();
  // Dash: long, flat, near-black, running the full cab width under the windshield. Its top is the shelf the screens stand on.
  const DASH = 2.33;
  it.box(0.62, DASH - 1.6, 2.44, 5.43, (DASH + 1.6) / 2, 0, DARK);
  it.box(0.2, 0.55, 2.44, 5.7, 1.6, 0, TRIM);                       // lower cowl
  it.box(0.62, 0.03, 2.44, 5.43, DASH + 0.015, 0, '#1d2024');        // soft-touch top pad
  it.box(2.6, 0.06, 2.4, 4.3, 1.1, 0, '#08080a');                    // rubber floor mat
  // A-pillars, thick, dark and swept back, with a light upper wall and headliner behind them.
  for (const z of [-1.1, 1.1]) it.box(0.22, 1.9, 0.24, 5.05, 2.95, z, PILLAR, 0.44);
  it.box(0.3, 0.5, 2.5, 4.55, 3.75, 0, LIGHT);                       // header
  it.box(2.3, 0.06, 2.5, 3.45, 3.85, 0, LIGHT);                      // headliner
  for (const z of [-1.28, 1.28]) it.box(2.0, 1.55, 0.06, 3.55, 2.9, z, LIGHT2);   // upper door and wall trim
  for (const z of [-1.27, 1.27]) it.box(2.4, 0.85, 0.08, 4.3, 1.55, z, TRIM);     // lower door trim
  // Overhead console strip: camera pod, lights, split magnetic visors.
  it.box(0.34, 0.14, 1.0, 4.95, 3.0, 0, LIGHT);
  it.box(0.1, 0.14, 0.16, 5.08, 2.9, 0, '#0b0c0e');
  for (const z of [-0.3, 0.3]) it.box(0.05, 0.02, 0.1, 5.1, 2.925, z, '#f4f0e6');
  for (const z of [-0.78, 0.78]) it.box(0.05, 0.3, 0.55, 4.9, 3.5, z, LIGHT2, -0.35);
  // Centre seat, behind the eye.
  it.box(0.22, 1.1, 0.62, 3.9, 1.95, 0, '#1b1d21', 0.12);
  it.box(0.14, 0.3, 0.3, 3.86, 2.62, 0, '#1b1d21', 0.12);
  it.box(0.6, 0.16, 0.62, 4.3, 1.32, 0, '#1b1d21');
  // Steering column, two stalks, and the physical truck controls: hazard, trailer air supply, parking brake.
  it.box(0.4, 0.14, 0.14, 5.1, 1.98, 0, '#0b0c0e', -0.4);
  for (const [z, y] of [[-0.22, 2.17], [0.22, 2.08]]) it.box(0.03, 0.03, 0.18, 4.93, y, z, '#0b0c0e');

  // Screens, as in owners' cab videos: two flat landscape tablets about 1.6:1 on short stalks, one each side of the
  // wheel, toed in to the eye and leaned back. The right one is about a fifth wider. Under it, on its own housing: a
  // hazard key and the two push-pull air knobs of every air-braked truck, the red parking brake and the yellow
  // trailer air supply.
  const ASPECT = 1.6, up = new T.Vector3(0, 1, 0), knobs = [];
  const SIZES = [[0.36, 640], [0.43, 768]];   // [width in m, canvas px]; height follows from ASPECT
  const screens = [[5.28, -0.5], [5.22, 0.52]].map(([x, z], i) => {
    const SW = SIZES[i][0], SH = SW / ASPECT;
    const pos = new T.Vector3(x, DASH + 0.05 + (i ? 0.08 : 0) + SH / 2, z);   // the right one stands taller, over its control housing
    const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, pos, up));
    q.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.1));   // leaned back a little more than the eye line
    const back = new T.Vector3(0, 0, -1).applyQuaternion(q), side = new T.Vector3(1, 0, 0).applyQuaternion(q);
    it.boxM(SW + 0.016, SH + 0.018, 0.022, new T.Matrix4().compose(pos.clone().addScaledVector(back, 0.013), q, new T.Vector3(1, 1, 1)), BEZEL);
    it.box(0.08, 0.06, 0.1, pos.x + 0.06, DASH + 0.03, z, TRIM);                                               // stalk on the dash top
    if (i === 1) {
      // Control housing under the right screen: hazard key, red round knob, yellow diamond knob, lit from behind.
      const panel = pos.clone().addScaledVector(new T.Vector3(0, -1, 0).applyQuaternion(q), SH / 2 + 0.042).addScaledVector(back, 0.03);
      it.boxM(0.2, 0.06, 0.05, new T.Matrix4().compose(panel, q, new T.Vector3(1, 1, 1)), '#141518');
      const at = u => panel.clone().addScaledVector(side, u).addScaledVector(back, -0.03);
      it.boxM(0.034, 0.034, 0.012, new T.Matrix4().compose(at(-0.06), q, new T.Vector3(1, 1, 1)), '#0c0d0f');      // hazard key
      knobs.push([at(0), q, '#c8262d', 'round'], [at(0.06), q, '#e6bf2e', 'diamond']);
      it.box(0.4, DASH - 1.2, 0.34, 5.46, (DASH + 1.2) / 2 - 0.08, 0.58, DARK);                             // pod rising from the console
    }
    return { pos: pos.addScaledVector(back, -0.001), q, w: SW, h: SH, px: SIZES[i][1] };
  });
  // Right console beside the seat: cup holders and storage, low and dark.
  it.box(1.1, 0.5, 0.32, 4.45, 1.4, 0.62, DARK);
  it.box(0.9, 0.02, 0.26, 4.4, 1.66, 0.62, '#0b0c0e');
  // The knobs: a short shaft and a cap facing the driver, a round red one and a yellow diamond.
  for (const [p, q, color, shape] of knobs) {
    const fwd = new T.Vector3(0, 0, 1).applyQuaternion(q);
    const m = new T.Matrix4().compose(p.clone().addScaledVector(fwd, 0.012), q.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2)), new T.Vector3(1, 1, 1));
    it.parts.push({ geo: new T.CylinderGeometry(0.008, 0.008, 0.024, 8), color: '#2a2b2e', m });
    const cap = shape === 'round' ? new T.CylinderGeometry(0.019, 0.019, 0.016, 20) : new T.CylinderGeometry(0.024, 0.024, 0.016, 4);
    const mc = new T.Matrix4().compose(p.clone().addScaledVector(fwd, 0.03), q.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2)), new T.Vector3(1, 1, 1));
    it.parts.push({ geo: cap, color, m: mc });
  }

  const group = new T.Group();
  group.add(new T.Mesh(merge(it.parts), matte));

  // Each screen is a canvas on a plane. The right one also shows three live cameras on planes just behind its canvas,
  // which leaves them clear.
  const screenMeshes = [];
  const screenOf = (i, canvas, transparent) => {
    const sc = screens[i], tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
    const m = new T.Mesh(new T.PlaneGeometry(sc.w, sc.h), new T.MeshBasicMaterial({ map: tex, toneMapped: false, transparent }));
    m.position.copy(sc.pos); m.quaternion.copy(sc.q);
    group.add(m); screenMeshes.push(m);
    return tex;
  };
  const mkCanvas = i => Object.assign(document.createElement('canvas'), { width: screens[i].px, height: Math.round(screens[i].px / ASPECT) });
  const cL = mkCanvas(0), cR = mkCanvas(1);
  const texL = screenOf(0, cL, false), texR = screenOf(1, cR, true);
  for (const c of [cL, cR]) c.addEventListener('contextrestored', repaint);

  // Wheel: round with a flattened bottom, two side spokes and a V-shaped lower spoke, a large blank hub, one round
  // button on each side spoke. Spins about its own normal (+Z here).
  const wt = mk(), wheelParts = wt.parts, R = 0.21, RIM = '#1c1d20', SPOKE = '#222428';
  {
    const ring = new T.Shape(), hole = new T.Path(), flat = -R * 0.84, inner = R - 0.034;
    const outline = (path, r, f) => {
      const a0 = Math.asin(f / r);   // where the flat chord meets the circle, below the centre
      path.absarc(0, 0, r, a0, Math.PI - a0, false);   // anticlockwise, over the top
    };
    outline(ring, R, flat); ring.closePath();
    outline(hole, inner, flat + 0.034); hole.closePath(); ring.holes.push(hole);
    wheelParts.push({ geo: new T.ExtrudeGeometry(ring, { depth: 0.04, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2, curveSegments: 32 }).translate(0, 0, -0.02), color: RIM, m: new T.Matrix4() });
  }
  for (const s of [-1, 1]) wt.box(R - 0.09, 0.05, 0.03, s * (R + 0.06) / 2, 0.01, 0, SPOKE);                    // side spokes
  for (const s of [-1, 1]) wt.box(0.035, R * 0.75, 0.03, s * 0.03, -R * 0.45, 0, SPOKE, s * 0.32);             // lower V
  wheelParts.push({ geo: new T.CylinderGeometry(0.075, 0.08, 0.05, 28), color: '#1e1f22', m: new T.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0, 0.012) });   // hub, blank
  for (const x of [-0.15, 0.15]) wheelParts.push({ geo: new T.CylinderGeometry(0.014, 0.014, 0.012, 16), color: '#4a4d52', m: new T.Matrix4().makeRotationX(Math.PI / 2).setPosition(x, 0.01, 0.022) });
  const wheelMesh = new T.Mesh(merge(wheelParts), matte);
  const spin = new T.Group(); spin.add(wheelMesh);
  const mount = new T.Group();
  mount.position.set(5.0, 2.18, 0);
  mount.rotation.order = 'ZYX'; mount.rotation.y = -Math.PI / 2; mount.rotation.z = -0.38;   // face the driver, top leaning away
  mount.add(spin); group.add(mount);

  // Exterior mirror heads: big, dark, on arms at the windshield corners. Always visible.
  const mm = mk();
  for (const s of [-1, 1]) { mm.box(0.18, 0.78, 0.26, 5.7, 2.9, s * 1.5, '#17191c'); mm.box(0.06, 0.06, 0.3, 5.7, 2.6, s * 1.35, '#17191c'); }
  const mirrors = new T.Mesh(merge(mm.parts), matte);

  // ---------- Theme: the light daylight theme of the real trucks ----------
  const C = { bg: '#ededf0', tile: '#e1e0e4', sel: '#5f5e63', ink: '#1f1e23', label: '#85838a', blue: '#1f5fd6', track: '#cfcdd2',
    green: '#19b05e', red: '#d9343b', rule: '#d2d0d5', dark: '#121416' };
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const font = (g, w, px) => { g.font = `${w} ${px}px ${FONT}`; };
  const rrect = (g, x, y, w, h, r, fill) => { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };

  // Air system: two tanks (primary and secondary) charged by the compressor between its cut-in and cut-out pressures.
  // Each brake application vents a little air.
  const CUT_IN = 105, CUT_OUT = 125;   // psi
  const air = { p: 121, s: 120, pumping: false, lastBrake: 0 };
  function airStep(s, dt) {
    const brake = clamp(s.brakeTractor || 0, 0, 1), rise = Math.max(0, brake - air.lastBrake);
    air.lastBrake = brake;
    air.p -= rise * 4; air.s -= rise * 3.5;                             // a full application costs about 4 psi
    if (Math.min(air.p, air.s) < CUT_IN) air.pumping = true;
    if (air.pumping) { air.p = Math.min(CUT_OUT, air.p + dt * 2.5); air.s = Math.min(CUT_OUT, air.s + dt * 2.4); if (air.s >= CUT_OUT - 0.5) air.pumping = false; }
  }

  // Static axle loads in lb, as the suspension's load sensors report them: the tractor balanced on its axles with the
  // trailer's nose on the fifth wheel.
  const LB = 0.45359237;
  function axleLoads(s) {
    const m2 = s.coupled ? P.trailerMass + s.cargoMass : 0;
    const e2 = m2 ? (P.trailerMass * P.trailerCG + s.cargoMass * P.cargoCG) / m2 : 0;
    const king = m2 * (1 - e2 / P.kingpinToAxle);                     // kg on the fifth wheel
    const steer = (P.tractorMass * P.tractorCG - P.hitchOffset * king) / P.wheelbase;
    const drive = P.tractorMass + king - steer;
    return [steer, drive / 2, drive / 2, m2 - king].map(kg => Math.round(kg / LB / 5) * 5);
  }

  // ---------- Left screen: the truck page ----------
  // Icon rail | status column (air supply ring and tank bars, then control tiles, wipers, tyres) | a top-down render of
  // the tractor | gear, battery, a large speed, turn arrows and the posted limit.
  const L = cL.getContext('2d'), LW = cL.width, LH = cL.height;
  const lKey = { v: '' };
  let clockMin = 0;
  function drawLeft(s, nav) {
    const spd = fmt.speed(s.v), pct = Math.round(s.batteryKWh / P.batteryKWh * 100), gear = s.gear < 0 ? 'R' : 'D';
    const braking = (s.brakeTractor || 0) > 0.05, held = braking && Math.abs(s.v) < 0.05;
    // Supply is the compressor's side, ahead of the tank protection valves. The real trucks show it at 163 to 171 psi
    // while the tanks read about 120, so it is drawn at that observed ratio, not at the tanks' cut-out.
    const loads = axleLoads(s), supply = Math.round(Math.max(air.p, air.s) * 1.36);
    const key = [spd, gear, pct, Math.round(air.p), Math.round(air.s), supply, s.coupled ? 1 : 0, held ? 1 : 0, nav?.limit ?? '', loads.join(), Math.floor(clockMin), fmt.speedUnit()].join('|');
    if (key === lKey.v) return false;
    lKey.v = key;
    const g = L;
    g.fillStyle = C.bg; g.fillRect(0, 0, LW, LH);
    g.textBaseline = 'alphabetic';

    // Icon rail: lights, low beam, wipers, a vehicle, the cruise limit, all thin grey line icons.
    g.strokeStyle = C.label; g.fillStyle = C.label; g.lineWidth = 2; g.lineCap = g.lineJoin = 'round';
    const rail = 20, icons = [
      () => { g.beginPath(); g.arc(rail, 0, 7, -Math.PI / 2, Math.PI / 2); g.closePath(); g.stroke(); for (const d of [-5, 0, 5]) { g.beginPath(); g.moveTo(rail - 11, d); g.lineTo(rail - 15, d + 2); g.stroke(); } },
      () => { font(g, 700, 11); g.textAlign = 'center'; g.fillText('LO', rail, 4); },
      () => { g.beginPath(); g.arc(rail, 6, 10, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); g.beginPath(); g.moveTo(rail, 6); g.lineTo(rail + 5, -3); g.stroke(); },
      () => { g.strokeRect(rail - 6, -8, 12, 16); g.beginPath(); g.moveTo(rail - 6, -3); g.lineTo(rail + 6, -3); g.stroke(); },
      () => { font(g, 600, 14); g.textAlign = 'center'; g.fillText(nav?.limit ?? '', rail, 5); },
      () => { g.beginPath(); g.moveTo(rail - 6, -4); g.lineTo(rail, 2); g.lineTo(rail + 6, -4); g.moveTo(rail - 6, 2); g.lineTo(rail, 8); g.lineTo(rail + 6, 2); g.stroke(); },
    ];
    icons.forEach((f, i) => { g.save(); g.translate(0, 44 + i * 58); f(); g.restore(); });
    g.fillStyle = C.rule; g.fillRect(40, 0, 1, LH);

    // Air: the supply ring, then the primary and secondary tank bars on a 0 to 150 psi scale.
    const rx = 82, ry = 40, rr = 26;
    g.lineWidth = 5; g.lineCap = 'round';
    g.strokeStyle = C.track; g.beginPath(); g.arc(rx, ry, rr, Math.PI * 0.75, Math.PI * 2.25); g.stroke();
    g.strokeStyle = C.blue; g.beginPath(); g.arc(rx, ry, rr, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * clamp(supply / 200, 0, 1))); g.stroke();
    g.fillStyle = C.ink; g.textAlign = 'center'; font(g, 600, 15); g.fillText(String(supply), rx, ry + 3);
    g.fillStyle = C.label; font(g, 400, 8); g.fillText(W_.supply, rx, ry + 14);
    const bx = 128, bw = 170;
    [['P', air.p, 22], ['S', air.s, 52]].forEach(([n, v, y]) => {
      g.fillStyle = C.label; font(g, 600, 10); g.textAlign = 'left'; g.fillText(n, bx - 14, y + 4);
      rrect(g, bx, y, bw, 5, 2.5, C.track); rrect(g, bx, y, bw * clamp(v / 150, 0, 1), 5, 2.5, C.blue);
      g.fillStyle = C.ink; font(g, 600, 10); g.textAlign = 'right'; g.fillText(`${Math.round(v)} psi`, bx + bw + 4 + 40, y + 6);
    });
    g.fillStyle = C.label; font(g, 400, 8); g.textAlign = 'center';
    for (const t of [0, 60, 100, 150]) g.fillText(String(t), bx + bw * t / 150, 42);
    if (held) {   // the brakes holding a stopped truck: the red brake light beside the bars
      g.strokeStyle = C.red; g.lineWidth = 2; g.beginPath(); g.arc(bx + bw + 58, 38, 8, 0, 7); g.stroke();
      g.fillStyle = C.red; font(g, 700, 9); g.fillText('P', bx + bw + 58, 41);
    }

    // Control tiles, two columns.
    const tx = 52, colW = 128, gap = 8, tileH = 44;
    const tile = (col, row, label, value, tone, h = tileH) => {
      const x = tx + col * (colW + gap), y = 84 + row * (tileH + 6);
      rrect(g, x, y, colW, h, 8, C.tile);
      g.textAlign = 'left'; g.fillStyle = C.label; font(g, 400, 10); g.fillText(label, x + 10, y + 16);
      g.fillStyle = tone || C.ink; font(g, 600, 15); g.fillText(value, x + 10, y + 36);
    };
    tile(0, 0, W_.latch, s.coupled ? W_.locked : W_.unlatched, s.coupled ? C.green : null);
    {   // light test | brake test: two buttons in one tile
      const x = tx + colW + gap, y = 84;
      rrect(g, x, y, colW, tileH, 8, C.tile);
      g.fillStyle = C.rule; g.fillRect(x + colW / 2, y + 8, 1, tileH - 16);
      g.fillStyle = C.ink; font(g, 500, 10); g.textAlign = 'center';
      g.fillText(W_.lightTest, x + colW / 4, y + 26); g.fillText(W_.brakeTest, x + colW * 3 / 4, y + 26);
    }
    tile(0, 1, W_.slide, W_.locked, C.green);
    tile(1, 1, W_.hillHold, held ? W_.active : W_.inactive, held ? C.green : null);
    tile(0, 2, W_.suspension, W_.standard);
    tile(1, 2, W_.slipStart, W_.disabled, C.green);

    // Wipers: a segmented control, off selected (it never rains here).
    {
      const y = 238, x = tx, w = colW * 2 + gap, segs = [W_.off, 'I', 'II', 'III', 'IIII'], sw = (w - 34) / segs.length;
      rrect(g, x, y, w, 28, 8, C.tile);
      g.strokeStyle = C.label; g.lineWidth = 1.6; g.beginPath(); g.arc(x + 17, y + 20, 9, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
      g.beginPath(); g.moveTo(x + 17, y + 20); g.lineTo(x + 21, y + 12); g.stroke();
      segs.forEach((t, i) => {
        const sx = x + 34 + i * sw;
        if (i === 0) rrect(g, sx + 2, y + 3, sw - 4, 22, 6, C.sel);
        g.fillStyle = i === 0 ? '#fff' : C.ink; font(g, i === 0 ? 600 : 500, 10); g.textAlign = 'center'; g.fillText(t, sx + sw / 2, y + 18);
      });
    }

    // Tyres and axles: pressures per axle side, and the load on each axle.
    {
      const x = tx, y = 274, w = colW * 2 + gap, h = LH - y - 12;
      rrect(g, x, y, w, h, 8, C.tile);
      g.textAlign = 'left'; g.fillStyle = C.ink; font(g, 600, 11); g.fillText(W_.tires, x + 10, y + 17);
      g.fillStyle = C.label; font(g, 400, 9); g.fillText('psi', x + 50, y + 17);
      g.textAlign = 'right'; g.fillText(W_.axles + ' (lb)', x + w - 10, y + 17);
      const rows = [[W_.steer, 120, 121, loads[0]], [W_.frontDrive, 112, 111, loads[1]], [W_.rearDrive, 111, 112, loads[2]]];
      if (s.coupled) rows.push([W_.trailer, 105, 106, loads[3]]);
      const rh = (h - 26) / rows.length;
      rows.forEach(([name, l, r, lb], i) => {
        const ry = y + 26 + rh * i + rh * 0.62;
        g.textAlign = 'left'; g.fillStyle = C.label; font(g, 400, 9); g.fillText(name, x + 10, ry);
        g.fillStyle = C.ink; font(g, 600, 10); g.textAlign = 'right';
        g.fillText(String(l), x + 112, ry); g.fillText(String(r), x + 146, ry);
        g.fillText(lb.toLocaleString('en-US'), x + w - 10, ry);
      });
      g.fillStyle = C.label; font(g, 400, 8); g.textAlign = 'left'; g.fillText(W_.ago(Math.floor(clockMin) % 5), x + 74, y + 17);
    }

    // The tractor from above: white cab, dark chassis and eight drive tyres, with round lock and light buttons on the roof.
    {
      const cx = 420, top = 70, sc = 25, len = P.tractorLength, wid = P.width * sc;
      const yOf = xb => top + (P.tractorFront - xb) * sc;
      g.fillStyle = '#2a2b2f'; g.fillRect(cx - wid * 0.22, yOf(P.tractorFront - 1), wid * 0.44, (len - 1) * sc);      // frame rails
      g.fillStyle = '#9fa1a6'; g.beginPath(); g.arc(cx, yOf(-P.hitchOffset), wid * 0.2, 0, 7); g.fill();                  // fifth wheel
      g.fillStyle = '#17181b';
      const tyre = (xb, sgn) => g.fillRect(cx + sgn * wid / 2 - (sgn > 0 ? 9 : 0), yOf(xb) - 0.5 * sc, 9, sc);
      for (const sgn of [-1, 1]) { tyre(P.wheelbase, sgn); tyre(0.7, sgn); tyre(-0.7, sgn); }
      const cabTop = yOf(P.tractorFront), cabBot = yOf(2.6);
      const grad = g.createLinearGradient(cx - wid / 2, 0, cx + wid / 2, 0);
      grad.addColorStop(0, '#d9dadd'); grad.addColorStop(0.5, '#ffffff'); grad.addColorStop(1, '#d9dadd');
      g.fillStyle = grad; g.beginPath(); g.roundRect(cx - wid / 2 + 4, cabTop, wid - 8, cabBot - cabTop, [26, 26, 8, 8]); g.fill();
      g.strokeStyle = '#bdbec3'; g.lineWidth = 1; g.stroke();
      g.fillStyle = '#2c3138'; g.beginPath(); g.roundRect(cx - wid / 2 + 12, cabTop + 16, wid - 24, 22, [14, 14, 3, 3]); g.fill();   // windshield
      for (const [dx, glyph] of [[-14, 'lock'], [14, 'light']]) {
        const bx2 = cx + dx, by2 = cabTop + 66;
        g.fillStyle = '#ffffff'; g.beginPath(); g.arc(bx2, by2, 10, 0, 7); g.fill(); g.strokeStyle = C.rule; g.stroke();
        g.strokeStyle = C.ink; g.lineWidth = 1.5; g.beginPath();
        if (glyph === 'lock') { g.rect(bx2 - 4, by2 - 1, 8, 6); g.moveTo(bx2 - 2.5, by2 - 1); g.arc(bx2, by2 - 2, 2.5, Math.PI, 0); }
        else { g.arc(bx2, by2, 3, 0, 7); }
        g.stroke();
      }
    }

    // Gear strip and battery, top right; the speed below, very large and light; turn arrows; the posted limit.
    {
      const x0 = 504, cx = 572;
      font(g, 600, 14); g.textAlign = 'center';
      ['P', 'R', 'N', 'D'].forEach((l, i) => { g.fillStyle = l === gear ? (l === 'R' ? C.red : C.ink) : '#b4b2b9'; g.fillText(l, x0 + i * 15, 26); });
      g.strokeStyle = C.ink; g.lineWidth = 1.3; g.strokeRect(x0 + 62, 16, 18, 10); g.fillStyle = C.ink; g.fillRect(x0 + 80, 19, 2, 4);
      g.fillStyle = pct <= 15 ? C.red : C.ink; g.fillRect(x0 + 64, 18, 14 * pct / 100, 6);
      font(g, 500, 12); g.textAlign = 'left'; g.fillStyle = C.ink; g.fillText(`${pct}%`, x0 + 88, 26);
      g.fillStyle = C.ink; font(g, 300, 72); g.textAlign = 'center'; g.fillText(String(spd), cx, 140);
      g.fillStyle = C.label; font(g, 500, 11); g.fillText(fmt.speedUnit().toUpperCase(), cx, 160);
      g.strokeStyle = '#a9a7ae'; g.lineWidth = 1.6; g.lineJoin = 'round';
      for (const sgn of [-1, 1]) {
        const ax = cx + sgn * 28, ay = 190;
        g.beginPath(); g.moveTo(ax + sgn * 9, ay); g.lineTo(ax, ay - 8); g.lineTo(ax, ay - 4); g.lineTo(ax - sgn * 8, ay - 4);
        g.lineTo(ax - sgn * 8, ay + 4); g.lineTo(ax, ay + 4); g.lineTo(ax, ay + 8); g.closePath(); g.stroke();
      }
      if (nav?.limit != null) {   // the R2-1 sign, as on the roadside
        const w = 34, h = 44, sx = cx - w / 2, sy = 214;
        rrect(g, sx, sy, w, h, 4, '#ffffff'); g.strokeStyle = '#111'; g.lineWidth = 1.5; g.beginPath(); g.roundRect(sx + 2.5, sy + 2.5, w - 5, h - 5, 3); g.stroke();
        g.fillStyle = '#111'; font(g, 700, 6.5); g.fillText('SPEED', cx, sy + 12); g.fillText('LIMIT', cx, sy + 19);
        font(g, 700, 17); g.fillText(String(nav.limit), cx, sy + 37);
      }
    }
    return true;
  }

  // ---------- Right screen: live cameras, status row and the next turn ----------
  // The real truck shows its camera mosaic while driving: two mirror cameras stacked on the left and a large view
  // back over the fifth wheel. The game adds one card, the next turn, so the route stays readable without a map.
  const N = cR.getContext('2d'), RW = cR.width, RH = cR.height, COL = Math.round(RW * 0.3), GAP = 3;
  const views = [   // [x, y, w, h] in canvas px; camera position and target in the tractor's frame; mirror-image or not
    { rect: [0, 0, COL, (RH - GAP) / 2], pos: [5.72, 2.95, -1.56], at: [-14, 1.4, -2.7], fov: 34, flip: true },
    { rect: [0, (RH + GAP) / 2, COL, (RH - GAP) / 2], pos: [5.72, 2.95, 1.56], at: [-14, 1.4, 2.7], fov: 34, flip: true },
    { rect: [COL + GAP, 0, RW - COL - GAP, RH], pos: [2.45, 3.75, 0], at: [-3.5, 0.6, 0], fov: 74, flip: false },
  ];
  const sr = screens[1], camPlanes = [];
  for (const v of views) {
    const [x, y, w, h] = v.rect, px = 1.4;   // render targets at 1.4 canvas px each, enough for a 0.4 m screen
    v.target = new T.WebGLRenderTarget(Math.round(w / px), Math.round(h / px), { type: T.HalfFloatType, samples: 0 });
    v.cam = new T.PerspectiveCamera(v.fov, w / h, 0.1, 900);
    v.cam.position.set(...v.pos); v.cam.lookAt(new T.Vector3(...v.at));
    if (v.flip) { v.target.texture.repeat.x = -1; v.target.texture.offset.x = 1; v.target.texture.wrapS = T.RepeatWrapping; }
    const m = new T.Mesh(new T.PlaneGeometry(w / RW * sr.w, h / RH * sr.h), new T.MeshBasicMaterial({ map: v.target.texture }));
    m.position.copy(sr.pos).add(new T.Vector3((x + w / 2) / RW * sr.w - sr.w / 2, sr.h / 2 - (y + h / 2) / RH * sr.h, -0.0006).applyQuaternion(sr.q));
    m.quaternion.copy(sr.q); group.add(m); camPlanes.push(m);
  }
  const rig = new T.Group(); group.add(rig);   // the cameras ride the cab, so their world pose follows the truck
  for (const v of views) rig.add(v.cam);

  const nKey = { v: '' };
  const fit = (g, text, x, y, maxW) => {   // one line, cut with an ellipsis to fit maxW
    let s = text;
    while (s.length > 1 && g.measureText(s).width > maxW) s = s.slice(0, -2).trimEnd() + '…';
    g.fillText(s, x, y);
  };
  function drawRight(s, nav) {
    const tgt = nav?.target || null, route = nav?.route?.length ? nav.route : null, man = nav?.man || null;
    const rem = nav?.rem ?? (tgt ? Math.hypot(tgt[0] - s.x, tgt[1] - s.y) : 0);
    const now = new Date(), time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
    const key = [time, man ? man.dir : '', man ? (man.d / 10) | 0 : '', (rem / 10) | 0, route || tgt ? 1 : 0, fmt.speedUnit()].join('|');
    if (key === nKey.v) return false;
    nKey.v = key;
    const g = N;
    g.clearRect(0, 0, RW, RH);
    g.fillStyle = C.dark; g.fillRect(COL, 0, GAP, RH); g.fillRect(0, (RH - GAP) / 2, COL, GAP);   // the seams between cameras
    // Status row: lock, time, outside temperature, driver profile, on a dark translucent strip.
    g.fillStyle = 'rgba(18, 20, 24, .55)'; g.fillRect(0, 0, RW, 26);
    g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff'; g.lineWidth = 1.5; g.textBaseline = 'middle'; font(g, 500, 13); g.textAlign = 'left';
    const lx = RW / 2 - 120;
    g.strokeRect(lx, 11, 9, 7); g.beginPath(); g.arc(lx + 4.5, 10, 3, Math.PI, 0); g.stroke();
    g.fillText(time, lx + 18, 14);
    const hot = fmt.metric() ? '30°C' : '86°F', tx = lx + 92;
    g.beginPath(); g.arc(tx, 13, 4, 0, 7); g.fill();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(tx + Math.cos(a) * 6, 13 + Math.sin(a) * 6); g.lineTo(tx + Math.cos(a) * 8, 13 + Math.sin(a) * 8); g.stroke(); }
    g.fillText(hot, tx + 13, 14);
    const px = tx + 74; g.beginPath(); g.arc(px, 10, 3.5, 0, 7); g.fill(); g.beginPath(); g.arc(px, 20, 6, Math.PI, 0); g.fill();
    g.fillText(W_.profile, px + 12, 14);
    // The next turn, as a card over the big view.
    if (route || tgt) {
      const cx = COL + GAP + 14, cy = 40, cw = 250, ch = 70;
      g.fillStyle = 'rgba(30, 35, 44, .9)'; g.beginPath(); g.roundRect(cx, cy, cw, ch, 10); g.fill();
      g.fillStyle = '#e6e7e3';
      if (man) {
        g.save(); g.translate(cx + 32, cy + 36); g.strokeStyle = '#e6e7e3'; g.lineWidth = 5; g.lineCap = g.lineJoin = 'round';
        g.beginPath(); g.moveTo(0, 16); g.lineTo(0, -2); g.lineTo(man.dir * 14, -2); g.stroke();
        g.beginPath(); g.moveTo(man.dir * 14, -12); g.lineTo(man.dir * 24, -2); g.lineTo(man.dir * 14, 8); g.closePath(); g.fill(); g.restore();
        font(g, 600, 26); g.textAlign = 'left'; fit(g, fmt.distance(man.d), cx + 66, cy + 28, cw - 80);
      } else { font(g, 600, 22); g.textAlign = 'left'; fit(g, W_.continue, cx + 16, cy + 28, cw - 32); }
      g.fillStyle = '#8e9595'; font(g, 400, 13); fit(g, W_.toGo(fmt.distance(rem)), man ? cx + 66 : cx + 16, cy + 54, cw - 80);
    }
    return true;
  }

  // The camera views render at the screen's pace, only while the cab is on screen: one view per frame, so a frame
  // pays for one extra scene pass, never three. They take turns, so a slow frame rate still updates every view.
  // The cab interior is swapped for the white exterior meanwhile, so the mirrors see the cab's flank and no camera
  // sees its own screen.
  let viewsDue = 0, next = 0;
  function renderViews(renderer, scene, showExterior) {
    if (!viewsDue) return;
    viewsDue--;
    const v = views[next]; next = (next + 1) % views.length;
    const prevTarget = renderer.getRenderTarget(), autoShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;   // the main view's shadow maps are current; three more passes would only cost
    group.visible = false; showExterior(true);
    rig.updateWorldMatrix(true, true);
    renderer.setRenderTarget(v.target); renderer.render(scene, v.cam);
    renderer.setRenderTarget(prevTarget); renderer.shadowMap.autoUpdate = autoShadow;
    group.visible = true; showExterior(false);
  }

  let lastDraw = -1, clock = 0;
  // Draw both screens on the next update: after a lost WebGL context, or a 2D canvas the browser cleared.
  function repaint() { lKey.v = nKey.v = ''; lastDraw = -1; }
  return {
    group, mirrors, eye, screens: screenMeshes, spin,   // screens and spin are read by tests/cockpit.test.js
    wheel(angle) { spin.rotation.z = -angle; },
    // Call once per frame while the cab is on screen. nav is read at <= 15 Hz.
    update(s, dt, nav) {
      clock += dt; clockMin += dt / 60;
      airStep(s, dt);
      if (clock - lastDraw < MIN_GAP) return;
      lastDraw = clock; viewsDue = views.length;
      if (drawLeft(s, nav)) texL.needsUpdate = true;
      if (drawRight(s, nav)) texR.needsUpdate = true;
    },
    renderViews,
    restore: repaint,
    dispose() {
      for (const o of [group, mirrors, spin]) o.traverse?.(m => { m.geometry?.dispose(); m.material?.map?.dispose(); });
      for (const v of views) v.target.dispose();
    },
  };
}
