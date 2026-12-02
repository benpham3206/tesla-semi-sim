// The ground: one height for physics, rendering and every placed object. world.js draws exactly this surface,
// missions.js hands it to sim.js for grades, and index.html sets the rigs on it.
// Classic script: window.Ground in the browser, module.exports in Node. Loads after map.js.
//
// Grading: the natural terrain (MAP.heightAt) is cut and filled to meet every road, apron, building, the railway
// and the river. Each is a constraint with a flat reach and a blend beyond it, applied in priority order (river,
// buildings, rail, aprons, roads), so the last and most important one wins where they meet.
//
// The ground is drawn as triangles on a GRID-metre mesh, so ground() reads the same triangles, not the smooth
// grading between their corners. Any corner within one triangle of a drivable surface is held under the nearest
// one, so no triangle that spans a road or apron can rise through it. riverZ and railZ are the graded levels along
// MAP.river and MAP.railway.
(function (root) {
  'use strict';

  const GRID = 16;          // m between ground mesh vertices; world.js chunks are a whole number of these
  const SHOULDER = 1.6;     // m of gravel beyond the asphalt edge; the sim counts its first metre as road
  const REACH = GRID * Math.SQRT2;   // the longest edge of a mesh triangle
  const CELL = 64;          // m: the constraint index

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  function polyDistance(p, x, y) {   // 0 inside the polygon, else metres to its edge
    let inside = false, d2 = Infinity;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
      const dx = xj - xi, dy = yj - yi, t = clamp(((x - xi) * dx + (y - yi) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const ex = x - xi - t * dx, ey = y - yi - t * dy;
      d2 = Math.min(d2, ex * ex + ey * ey);
    }
    return inside ? 0 : Math.sqrt(d2);
  }

  // Road class: one-way carriageways (ids ending -eb, -wb, -nb, -sb, ...) and ramps get lane paint; the surface bias
  // layers overlapping ribbons (highway over ramp over street over yard road) so junctions do not flicker.
  function roadClass(r) {
    const ramp = /ramp/i.test(r.name), divided = /-(n|s|e|w|nw|ne|sw|se)b(-\d+)?$/.test(r.id), yard = r.name === 'Yard road';
    const highway = !ramp && (r.name === 'I-80' || r.name === 'USA Parkway');
    return { ramp, yard, oneWay: ramp || divided, bias: highway ? 0.09 : ramp ? 0.075 : yard ? 0.045 : 0.06 };
  }

  function build(MAP) {
    const [bx0, by0] = MAP.bounds;
    const cells = new Map(), cellKey = (x, y) => (Math.floor((x - bx0) / CELL) + 512) * 4096 + Math.floor((y - by0) / CELL) + 512;
    function constrain(c, x0, y0, x1, y1) {
      const r = Math.max(c.flat + c.blend, c.lift === c.lift ? c.edge + REACH : 0);
      for (let x = x0 - r; x < x1 + r + CELL; x += CELL) for (let y = y0 - r; y < y1 + r + CELL; y += CELL) {
        const k = cellKey(Math.min(x, x1 + r), Math.min(y, y1 + r));
        if (!cells.has(k)) cells.set(k, []);
        const list = cells.get(k); if (list.at(-1) !== c) list.push(c);
      }
    }
    function segment(p, q, zp, zq, o) {
      const c = { x0: p[0], y0: p[1], z0: zp, dx: q[0] - p[0], dy: q[1] - p[1], dz: zq - zp, poly: null, ...o };
      c.len2 = c.dx * c.dx + c.dy * c.dy || 1;
      constrain(c, Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]));
    }
    function area(poly, z, o) {
      const c = { poly, z, ...o };
      constrain(c, Math.min(...poly.map(p => p[0])), Math.min(...poly.map(p => p[1])), Math.max(...poly.map(p => p[0])), Math.max(...poly.map(p => p[1])));
    }
    // The river runs downhill: its level is the running minimum of the ground along it, in whichever direction keeps
    // it closer to the ground.
    const riverZ = (() => {
      const h = MAP.river.map(p => MAP.heightAt(p[0], p[1])), down = h.slice(), up = h.slice();
      for (let i = 1; i < h.length; i++) down[i] = Math.min(down[i - 1], h[i]);
      for (let i = h.length - 2; i >= 0; i--) up[i] = Math.min(up[i + 1], h[i]);
      const sum = a => a.reduce((s, v) => s + v, 0);
      return sum(down) > sum(up) ? down : up;
    })();
    const railZ = MAP.railway.map(p => MAP.heightAt(p[0], p[1]));
    const NONE = { lift: NaN, river: false };   // lift is NaN for anything not drivable
    MAP.river.forEach((p, i, a) => { if (a[i + 1]) segment(p, a[i + 1], riverZ[i], riverZ[i + 1], { ...NONE, river: true, flat: 6, blend: 16, sink: -1.6, edge: 0 }); });
    for (const b of MAP.buildings) area(b.poly, b.z, { ...NONE, flat: 8, blend: 18, sink: -0.1, edge: 0 });
    MAP.railway.forEach((p, i, a) => { if (a[i + 1]) segment(p, a[i + 1], railZ[i], railZ[i + 1], { ...NONE, flat: 3.5, blend: 16, sink: -0.1, edge: 2.5 }); });
    for (const p of MAP.paved) area(p.poly, p.z, { lift: 0.03, river: false, flat: 8, blend: 24, sink: -0.06, edge: 0 });
    MAP.roads.forEach(r => {
      const bias = roadClass(r).bias;
      r.pts.forEach((p, i, a) => {
        if (a[i + 1]) segment(p, a[i + 1], p[2], a[i + 1][2], { lift: bias, river: false, flat: r.width / 2 + SHOULDER + 10, blend: 30, sink: -0.12, edge: r.width / 2 + 1 });
      });
    });

    // Graded ground h, the drivable surface (NaN off it), clearance to anything built or drivable, and distance to the
    // river centre line at (x, y). Where drivable surfaces overlap (a junction, an overpass, a yard road over an
    // apron), the one nearest ref is the one here; a wheel passes its last height, so it stays on the surface it is on.
    // Without ref, the one nearest the natural ground. Allocation-free: callers read the returned object before the
    // next call.
    const G = { h: 0, surf: 0, clear: 0, river: 0 };
    function sample(x, y, ref) {
      const raw = MAP.heightAt(x, y), aim = ref === undefined ? raw : ref;
      let h = raw, surf = NaN, best = Infinity, clear = Infinity, river = Infinity, nearD = Infinity, nearZ = 0;
      const list = cells.get(cellKey(x, y));
      if (list) for (let n = 0; n < list.length; n++) {
        const c = list[n];
        let d, z;
        if (c.poly) { d = polyDistance(c.poly, x, y); z = c.z; }
        else {
          const t = clamp(((x - c.x0) * c.dx + (y - c.y0) * c.dy) / c.len2, 0, 1), ex = x - c.x0 - t * c.dx, ey = y - c.y0 - t * c.dy;
          d = Math.sqrt(ex * ex + ey * ey); z = c.z0 + c.dz * t;
        }
        if (c.river) river = Math.min(river, d); else clear = Math.min(clear, d - c.edge);
        if (c.lift === c.lift) {
          if (d <= c.edge && Math.abs(z - aim) < best) { best = Math.abs(z - aim); surf = z + c.lift; }
          if (d - c.edge < nearD) { nearD = d - c.edge; nearZ = z + c.sink; }
        }
        if (d < c.flat + c.blend) h += (z + c.sink - h) * (d <= c.flat ? 1 : 1 - smoothstep(c.flat, c.flat + c.blend, d));
      }
      G.h = nearD <= SHOULDER + REACH ? Math.min(h, nearZ) : h; G.surf = surf; G.clear = clear; G.river = river;
      return G;
    }

    // The ground mesh's own triangles at (x, y). world.js splits each GRID cell from its (i + 1, j) corner to its
    // (i, j + 1) corner, so this does too.
    function ground(x, y) {
      const fx = (x - bx0) / GRID, fy = (y - by0) / GRID, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      const x0 = bx0 + i * GRID, y0 = by0 + j * GRID;
      const b = sample(x0 + GRID, y0).h, c = sample(x0, y0 + GRID).h;
      if (u + v <= 1) { const a = sample(x0, y0).h; return a + (b - a) * u + (c - a) * v; }
      const d = sample(x0 + GRID, y0 + GRID).h;
      return d + (c - d) * (1 - u) + (b - d) * (1 - v);
    }

    // What a wheel stands on: the drawn road or apron where there is one, else the drawn ground. ref: see sample().
    function heightAt(x, y, ref) {
      const s = sample(x, y, ref).surf;
      return s === s ? s : ground(x, y);
    }

    return { sample, ground, heightAt, riverZ, railZ };
  }

  const api = { build, roadClass, polyDistance, GRID, SHOULDER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ground = api;
})(this);
