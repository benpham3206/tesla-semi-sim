// Tesla Semi style cab interior: a low-poly 3D cab, a steering wheel, and two live canvas screens.
// Local frame is the tractor body: +X forward, +Y up, +Z to the driver's right, origin at the rear axle on the ground.
// The eye sits 0.5 m behind the front axle on the centreline, 2.6 m above the road (research: dynamics-params.md).
// No brand text or logos anywhere: the real wheel's badge is deliberately left off.
//
// buildCab(T, { params, map }) -> { group, mirrors, screens, spin, wheel(angle), eye, update(s, dt, nav) }
//   group   interior meshes, add to the tractor body and show only in the cab view (3 draws)
//   mirrors exterior mirror heads, always visible (1 draw)
//   nav     { route: [[x,y],...] | null, target: [x,y] | null, man: { d, dir } | null, rem: metres | null } read at <= 15 Hz;
//           man and rem come from ui.js, the one source the objective pill also reads, so the two never disagree
// Screens redraw only when a shown value changes, and at most every 66 ms.

const W = 512, H = 384, MIN_GAP = 0.066;
const MPH = 0.44704, MI = 1609.344, FT = 0.3048;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function buildCab(T, { params: P, map }) {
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

  // Screens, as in the 2026 cab photos: two equal near-4:3 screens, about 16 in, toed in to the eye.
  // The left one stands on the dash top on a short neck. The right one sits lower and further out on a pod
  // that rises from the right console, with the physical truck controls under it: hazard, trailer air supply, parking brake.
  const SW = 0.36, SH = SW * H / W, up = new T.Vector3(0, 1, 0);
  const screens = [[-0.5, DASH + 0.03 + SH / 2], [0.6, DASH - 0.02 + SH / 2]].map(([z, y]) => {
    const pos = new T.Vector3(5.28, y, z);
    const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, pos, up));
    const back = new T.Vector3(0, 0, -1).applyQuaternion(q), down = new T.Vector3(0, -1, 0).applyQuaternion(q);
    it.boxM(SW + 0.025, SH + 0.025, 0.03, new T.Matrix4().compose(pos.clone().addScaledVector(back, 0.02), q, new T.Vector3(1, 1, 1)), BEZEL);
    if (z < 0) it.box(0.12, 0.05, 0.16, pos.x + 0.04, DASH + 0.025, z, DARK);                           // neck on the dash top
    else {
      const panel = pos.clone().addScaledVector(down, SH / 2 + 0.06).addScaledVector(back, 0.01);
      it.boxM(0.24, 0.1, 0.05, new T.Matrix4().compose(panel, q, new T.Vector3(1, 1, 1)), DARK);          // control panel under the screen
      [['#1c1e21', -0.075], ['#c4262b', 0], ['#e2b22a', 0.075]].forEach(([c, u]) =>                      // hazard, air supply, parking brake
        it.boxM(0.05, 0.05, 0.02, new T.Matrix4().compose(panel.clone().addScaledVector(new T.Vector3(1, 0, 0).applyQuaternion(q), u).addScaledVector(back, -0.03), q, new T.Vector3(1, 1, 1)), c));
      it.box(0.5, DASH - 1.2, 0.34, 5.18, (DASH + 1.2) / 2 - 0.08, 0.66, DARK);                             // pod rising from the console
    }
    return { pos: pos.addScaledVector(back, -0.001), q };
  });
  // Right console beside the seat: cup holders and storage, low and dark.
  it.box(1.1, 0.5, 0.32, 4.45, 1.4, 0.62, DARK);
  it.box(0.9, 0.02, 0.26, 4.4, 1.66, 0.62, '#0b0c0e');

  const group = new T.Group();
  group.add(new T.Mesh(merge(it.parts), matte));

  const screenMeshes = [];
  const screenOf = (i, canvas) => {
    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
    const m = new T.Mesh(new T.PlaneGeometry(SW, SH), new T.MeshBasicMaterial({ map: tex, toneMapped: false }));
    m.position.copy(screens[i].pos); m.quaternion.copy(screens[i].q);
    group.add(m); screenMeshes.push(m);
    return tex;
  };
  const mkCanvas = () => Object.assign(document.createElement('canvas'), { width: W, height: H });
  const cL = mkCanvas(), cR = mkCanvas();
  const texL = screenOf(0, cL), texR = screenOf(1, cR);
  for (const c of [cL, cR]) c.addEventListener('contextrestored', repaint);

  // Wheel: round Model 3/Y style, horizontal spokes, a lower spoke, no badge. Spins about its own normal (+Z here).
  const wt = mk(), wheelParts = wt.parts;
  const R = 0.23;
  wheelParts.push({ geo: new T.TorusGeometry(R, 0.022, 8, 28), color: '#101113', m: new T.Matrix4() });
  wt.box(2 * R - 0.02, 0.05, 0.03, 0, 0.0, 0, '#17181b');           // horizontal spokes
  wt.box(0.14, 0.14, 0.05, 0, 0.0, 0.01, '#101113');                  // hub
  wt.box(0.05, R, 0.03, 0, -R / 2, 0, '#17181b');                     // lower spoke
  for (const x of [-0.14, 0.14]) wt.box(0.035, 0.035, 0.035, x, 0.045, 0.025, '#2a2d32');   // scroll-wheel buttons
  const wheelMesh = new T.Mesh(merge(wheelParts), matte);
  const spin = new T.Group(); spin.add(wheelMesh);
  const mount = new T.Group();
  mount.position.set(4.97, 2.2, 0);
  mount.rotation.order = 'ZYX'; mount.rotation.y = -Math.PI / 2; mount.rotation.z = -0.38;   // face the driver, top leaning away
  mount.add(spin); group.add(mount);

  // Exterior mirror heads: big, dark, on arms at the windshield corners. Always visible.
  const mm = mk();
  for (const s of [-1, 1]) { mm.box(0.18, 0.78, 0.26, 5.7, 2.9, s * 1.5, '#17191c'); mm.box(0.06, 0.06, 0.3, 5.7, 2.6, s * 1.35, '#17191c'); }
  const mirrors = new T.Mesh(merge(mm.parts), matte);

  // ---------- Left screen: driving display ----------
  const L = cL.getContext('2d');
  const lKey = { v: '' };
  function drawLeft(s) {
    const mph = Math.round(Math.abs(s.v) / MPH), pct = s.batteryKWh / P.batteryKWh * 100;
    const kw = s.power / 1000, art = s.coupled ? wrap(s.psi - s.th) : 0;
    const regen = clamp(-s.power / P.regenPower, 0, 1), drive = clamp(s.power / P.peakPower, 0, 1), brake = clamp(s.brakeTractor || 0, 0, 1);
    const braking = brake > 0.05;
    const key = [mph, s.gear < 0 ? 'R' : 'D', pct.toFixed(0), (regen * 40) | 0, (drive * 40) | 0, (brake * 20) | 0, (art * 120) | 0, s.coupled ? 1 : 0].join('|');
    if (key === lKey.v) return false;
    lKey.v = key;
    const g = L; g.clearRect(0, 0, W, H);
    g.fillStyle = '#0b0d10'; g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';
    // gear selector row
    g.font = '600 26px system-ui, sans-serif'; g.textAlign = 'center';
    [['R', s.gear < 0], ['N', false], ['D', s.gear >= 0]].forEach(([l, on], i) => {
      g.fillStyle = on ? (l === 'R' ? '#e82127' : '#f2f4f7') : '#3b424b'; g.fillText(l, 40 + i * 42, 52);
    });
    // speed
    g.textAlign = 'center'; g.fillStyle = '#f2f4f7'; g.font = '600 150px system-ui, sans-serif';
    g.fillText(String(mph), 150, 230);
    g.fillStyle = '#8b94a0'; g.font = '500 26px system-ui, sans-serif'; g.fillText('mph', 150, 268);
    // rig, top-down, heading up, built from the real proportions; trailer swings by the articulation angle
    const sc = 11.2, cx = 420, top = 36, front = P.tractorFront, rear = front - P.tractorLength;
    const px = x => top + (front - x) * sc;                     // body x (forward) -> canvas y
    const tw = P.width * sc;
    g.save(); g.translate(cx, 0);
    const tyre = (x, z, w) => { g.fillStyle = '#3a4048'; g.fillRect(z * sc - 3, px(x) - w * sc / 2, 6, w * sc); };
    // trailer, rotated about the fifth wheel
    g.save(); g.translate(0, px(P.hitchOffset)); g.rotate(art);
    g.fillStyle = s.coupled ? '#aeb5be' : 'rgba(174,181,190,.22)';
    g.fillRect(-tw / 2, -P.kingpinToFront * sc * 0.4, tw, (P.trailerLength + P.kingpinToFront * 0.4) * sc);
    g.fillStyle = '#7d858f'; g.fillRect(-tw / 2 + 4, 6, tw - 8, 3);
    g.fillStyle = braking ? '#ff3b3b' : '#6b2326'; g.fillRect(-tw / 2 + 4, (P.trailerLength - 0.7) * sc, tw - 8, 5);
    for (const dx of [-0.65, 0.65]) for (const z of [-1, 1]) { g.fillStyle = '#3a4048'; g.fillRect(z * (tw / 2) - (z > 0 ? 1 : 5), (P.kingpinToAxle + dx) * sc - 8, 6, 16); }
    g.restore();
    // tractor
    g.fillStyle = '#eef0f3'; g.beginPath(); g.roundRect(-tw / 2, px(front), tw, P.tractorLength * sc, 7); g.fill();
    g.fillStyle = '#10151b'; g.fillRect(-tw / 2 + 5, px(front - 1.3), tw - 10, 12);     // windshield
    tyre(P.wheelbase, -P.width / 2 + 0.05, 1.0); tyre(P.wheelbase, P.width / 2 - 0.05, 1.0);
    for (const dx of [-0.7, 0.7]) { tyre(dx, -P.width / 2 + 0.05, 1.0); tyre(dx, P.width / 2 - 0.05, 1.0); }
    g.restore();
    // battery and power
    const by = 318, bw = 250;
    g.fillStyle = '#1b2026'; g.beginPath(); g.roundRect(24, by, bw, 20, 6); g.fill();
    g.fillStyle = pct < 15 ? '#e82127' : pct < 30 ? '#f2a93b' : '#3ddc84';
    g.beginPath(); g.roundRect(24, by, Math.max(8, bw * pct / 100), 20, 6); g.fill();
    g.fillStyle = '#f2f4f7'; g.font = '600 22px system-ui, sans-serif'; g.textAlign = 'left'; g.fillText(pct.toFixed(0) + '%', 24, by - 8);
    g.fillStyle = '#8b94a0'; g.font = '500 18px system-ui, sans-serif'; g.textAlign = 'right';
    g.fillText(brake > 0.05 ? 'BRAKE' : regen > 0.02 ? 'REGEN' : 'POWER', 24 + bw, by - 8);
    const mid = 24 + bw / 2, ph = 8, py = by + 34;     // bipolar power bar: regen left, drive right
    g.fillStyle = '#1b2026'; g.fillRect(24, py, bw, ph);
    g.fillStyle = '#3ddc84'; g.fillRect(mid - regen * bw / 2, py, regen * bw / 2, ph);
    g.fillStyle = '#f2f4f7'; g.fillRect(mid, py, drive * bw / 2, ph);
    g.fillStyle = '#f2a93b'; g.fillRect(24, py + 12, bw * brake, 5);
    g.fillStyle = '#566069'; g.fillRect(mid - 1, py - 3, 2, ph + 6);
    return true;
  }

  // ---------- Right screen: navigation map, heading up ----------
  const N = cR.getContext('2d');
  const nKey = { v: '' };
  let zoom = 0.5, navDirty = '';
  const bb = r => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const p of r) { a = Math.min(a, p[0]); c = Math.max(c, p[0]); b = Math.min(b, p[1]); d = Math.max(d, p[1]); } return [a, b, c, d]; };
  const roads = (map?.roads || []).map(r => ({ pts: r.pts, w: r.width || 7, box: bb(r.pts) }));
  const blds = (map?.buildings || []).filter(b => b.poly).map(b => ({ poly: b.poly, box: bb(b.poly) }));
  // The same steps as the HUD's distance (ui.js miles), so the pill and this screen read alike.
  const dist = d => {
    if (d < 0.1 * MI) { const ft = d / FT, step = ft < 200 ? 10 : 50; return `${Math.max(10, Math.round(ft / step) * step).toLocaleString('en-US')} ft`; }
    return d < 10 * MI ? `${(d / MI).toFixed(1)} mi` : `${Math.round(d / MI)} mi`;
  };

  // Draws text on one line, cut with an ellipsis to fit maxW.
  const fit = (g, text, x, y, maxW) => {
    let s = text;
    while (s.length > 1 && g.measureText(s).width > maxW) s = s.slice(0, -2).trimEnd() + '…';
    g.fillText(s, x, y);
  };

  function drawRight(s, nav, dt) {
    const target = clamp(0.62 - Math.abs(s.v) * 0.016, 0.28, 0.62);
    zoom += (target - zoom) * clamp(dt * 1.5, 0, 1);
    const z = Math.round(zoom * 200) / 200;
    const route = nav?.route?.length ? nav.route : null, tgt = nav?.target || null;
    const man = nav?.man || null;
    const rem = nav?.rem ?? (tgt ? Math.hypot(tgt[0] - s.x, tgt[1] - s.y) : 0);
    const key = [(s.x * 0.5) | 0, (s.y * 0.5) | 0, (s.th * 60) | 0, z, route ? route.length : 0, route ? Math.round(route[route.length - 1][0]) : 0,
      tgt ? tgt[0] | 0 : '', man ? (man.d / 10) | 0 : '', (rem / 10) | 0].join('|');
    if (key === nKey.v) return false;
    nKey.v = key;
    const g = N, fx = Math.cos(s.th), fy = Math.sin(s.th), rx = -fy, ry = fx, cx = W / 2, cy = H * 0.68;
    const X = (x, y) => cx + z * ((x - s.x) * rx + (y - s.y) * ry), Y = (x, y) => cy - z * ((x - s.x) * fx + (y - s.y) * fy);
    const reach = Math.hypot(cx, cy) / z + 60, x0 = s.x - reach, x1 = s.x + reach, y0 = s.y - reach, y1 = s.y + reach;
    const vis = b => b[2] >= x0 && b[0] <= x1 && b[3] >= y0 && b[1] <= y1;
    g.fillStyle = '#1b2027'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#242a32';
    for (const b of blds) if (vis(b.box)) { g.beginPath(); b.poly.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p[0], p[1]), Y(p[0], p[1]))); g.closePath(); g.fill(); }
    g.lineCap = g.lineJoin = 'round';
    const stroke = (pts, w, style) => {
      g.strokeStyle = style; g.lineWidth = w; g.beginPath();
      pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p[0], p[1]), Y(p[0], p[1]))); g.stroke();
    };
    for (const r of roads) if (vis(r.box)) stroke(r.pts, Math.max(2, r.w * z * 1.3), r.w >= 10 ? '#8d95a0' : '#5a626c');
    if (route) { stroke([[s.x, s.y], ...route], Math.max(7, 9 * z * 1.6), '#2f6fe0'); stroke([[s.x, s.y], ...route], 4, '#6db0ff'); }
    if (tgt) {
      let tx = X(tgt[0], tgt[1]), ty = Y(tgt[0], tgt[1]);
      const inside = tx > 20 && tx < W - 20 && ty > 70 && ty < H - 60;
      tx = clamp(tx, 24, W - 24); ty = clamp(ty, 76, H - 64);
      g.fillStyle = '#3ddc84'; g.beginPath(); g.arc(tx, ty, inside ? 11 : 8, 0, 7); g.fill();
      g.strokeStyle = '#0b0d10'; g.lineWidth = 3; g.stroke();
    }
    // the rig: white chevron at the fixed anchor
    g.fillStyle = '#f2f4f7'; g.strokeStyle = '#0b0d10'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(cx, cy - 20); g.lineTo(cx + 14, cy + 14); g.lineTo(cx, cy + 6); g.lineTo(cx - 14, cy + 14); g.closePath(); g.stroke(); g.fill();
    // top banner: next manoeuvre and its distance
    g.fillStyle = 'rgba(11,13,16,.92)'; g.fillRect(0, 0, W, 64);
    g.fillStyle = '#f2f4f7'; g.textBaseline = 'middle'; g.textAlign = 'left';
    if (man) {
      g.save(); g.translate(40, 32); g.strokeStyle = '#f2f4f7'; g.lineWidth = 7; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(0, 20); g.lineTo(0, -4); g.lineTo(man.dir * 20, -4); g.stroke();
      g.beginPath(); g.moveTo(man.dir * 20, -18); g.lineTo(man.dir * 34, -4); g.lineTo(man.dir * 20, 10); g.closePath(); g.fill(); g.restore();
      g.font = '600 36px system-ui, sans-serif'; fit(g, dist(man.d), 92, 33, W - 92 - 20);
    } else {
      g.font = '600 30px system-ui, sans-serif'; fit(g, route || tgt ? 'Continue' : 'No route', 24, 33, W - 48);
    }
    // bottom bar: distance left on the route; the objective's words stay on the HUD
    g.fillStyle = 'rgba(11,13,16,.92)'; g.fillRect(0, H - 52, W, 52);
    g.fillStyle = '#f2f4f7'; g.font = '500 24px system-ui, sans-serif'; g.textAlign = 'left';
    if (tgt || route) fit(g, `${dist(rem)} to go`, 20, H - 26, W - 40);
    return true;
  }

  let lastDraw = -1, clock = 0;
  // Draw both screens on the next update: after a lost WebGL context, or a 2D canvas the browser cleared.
  function repaint() { lKey.v = nKey.v = ''; lastDraw = -1; }
  return {
    group, mirrors, eye, screens: screenMeshes, spin,   // screens and spin are read by tests/cockpit.test.js
    wheel(angle) { spin.rotation.z = -angle; },
    // Call once per frame while the cab is on screen. nav is read at <= 15 Hz.
    update(s, dt, nav) {
      clock += dt;
      if (clock - lastDraw < MIN_GAP) return;
      const gap = clock - lastDraw; lastDraw = clock;
      if (drawLeft(s)) texL.needsUpdate = true;
      if (drawRight(s, nav, Math.min(gap, 0.25))) texR.needsUpdate = true;
    },
    restore: repaint,
    dispose() { for (const o of [group, mirrors, spin]) o.traverse?.(m => { m.geometry?.dispose(); m.material?.map?.dispose(); }); },
  };
}
