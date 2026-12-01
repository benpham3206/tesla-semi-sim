// The world's look: sky, sun, haze, desert ground, roads and paint, concrete aprons, buildings, docks, chargers, parked
// trucks, course furniture, rail, river, scrub, rocks and trees, and the PBR materials the player's rig shares. It is
// built from map.js at real scale and streamed around the camera. index.html keeps input, the sim loop, cameras, HUD,
// audio and the player's rig.
// Sim (x, y) maps to Three (x, elevation, y): +x east, +z south, +y up. sim.js is a classic script; it defines Sim.
import * as T from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- Light ----------
// Late afternoon at Giga Nevada: the sun stands 22° up in the west-south-west. The northbound climb is side-lit from
// the left and shadows run long to the east-north-east.
const SUN_ELEVATION = 22 * DEG, SUN_BEARING = 247.5 * DEG;
const SUN_DIR = new T.Vector3(Math.sin(SUN_BEARING) * Math.cos(SUN_ELEVATION), Math.sin(SUN_ELEVATION),
  -Math.cos(SUN_BEARING) * Math.cos(SUN_ELEVATION));
const SHADOW_RUN_X = -SUN_DIR.x / SUN_DIR.y, SHADOW_RUN_Z = -SUN_DIR.z / SUN_DIR.y;   // ground offset per metre of height
// The sun outshines the sky about 3:1 on open ground, as on a clear day; the sky light (Preetham units) fills the shade.
const SUN_COLOR = new T.Color(1, 0.86, 0.68), SUN_INTENSITY = 9.5, ENV_INTENSITY = 0.95;
// ACES with this exposure puts sunlit asphalt near mid-grey and shoulders a white cab facing the sun under clipping.
const EXPOSURE = 1;
// Preetham sky (three/addons Sky): dry, clear high-desert air. Its blue is pale, so the visible sky is graded to a
// deeper blue and drawn darker than the light it gives, as a polariser would: ACES greys a bright blue, and this keeps
// the sky blue above a ground exposed for mid-grey asphalt. The light is graded the other way, to keep shade a cool
// grey as a camera balanced for daylight sees it, not cyan.
const SKY = { turbidity: 2, rayleigh: 0.8, mieCoefficient: 0.003, mieDirectionalG: 0.8 };
const SKY_SATURATION = 1.6, SKY_BACKGROUND = 0.4, LIGHT_SATURATION = 0.55;
const SKY_CUBE = 256, ENV_CUBE = 64;
const DESERT_ALBEDO = new T.Color(0.36, 0.27, 0.18);   // linear; the ground that warms the underside of everything
// Haze grows with distance along the view ray: clear around the truck, most of the way to the sky at the skyline.
const FOG_NEAR = 40, FOG_FAR = 20000;

// Sun shadows cover only the player's rig: a tight box that rides with it keeps them crisp on a 1024 map. Static
// shapes get exact ground shadows baked into one overlay mesh instead, tinted like sky-lit shade.
const SHADOW_DISTANCE = 150, SHADOW_MARGIN = 2, SHADOW_STEP = 4, SHADOW_MIN_HALF = 14;
const SHADE_TINT = new T.Color(0.012, 0.03, 0.06), SHADE_OPACITY = 0.4;

// ---------- Layout ----------
const ROAD_TILE = 12, DASH = 3;            // m: the centre line runs 3 m dashes every 12 m; the road texture repeats with it
const CENTRE_LINE = 0.075, EDGE_LINE = 0.1, EDGE_INSET = 0.5;   // m half-widths; edge lines sit 0.5 m inside the asphalt
const SHOULDER = 1.6;                      // m of gravel beyond the asphalt edge; the sim counts its first metre as road
const CONCRETE_TILE = 18, SLABS = 4;       // m: 4 x 4 slabs of 4.5 m per texture tile
const DESERT_TILE = 16;                    // m
// The map is streamed in CHUNK-metre squares on a GRID-metre ground mesh (the elevation data is 32 m): those within NEAR chunks of the camera are
// drawn, those within PREFETCH are built ahead, a few milliseconds a frame, and those past KEEP are freed.
const CHUNK = 512, GRID = 16, NEAR = 1, PREFETCH = 2, KEEP = 3, JOB_MS = 4;
const FAR_CELL = 128, FAR_REACH = 7000, VIEW_FAR = 20000;   // m: the coarse ground past the chunks, out to the foothills
const ROAD_STEP = 3, RIBBON_STRIDE = 3, NOMINAL_HALF = 5.75, LANE = 3.65, LINE = 0.15;   // m; the asphalt texture is painted for NOMINAL_HALF
const VEG_CELL = 16, VEG_CLEAR = 4;   // m: one scrub, rock or tree candidate per cell, none within VEG_CLEAR of anything built

const PALETTE = {
  wall: '#e9e7e2', roof: '#a9aaa8', skylight: '#d3d8d6', stripe: '#c51f28', plinth: '#8d8b86', door: '#b9bcbf', seal: '#202224',
  post: '#9da2a6', lamp: '#5a0d10', line: '#e6e4dc', green: '#3ddc84',
};

// Shared PBR materials. index.html uses paint, trim and glass for the player's rig. Glossy paint is a smooth
// MeshStandardMaterial: a clearcoat would add a shader program and a second specular layer for little visible gain.
const MATERIALS = {
  paint: new T.MeshStandardMaterial({ color: '#f3f4f2', roughness: 0.22 }),
  trim: new T.MeshStandardMaterial({ color: '#1b1e22', roughness: 0.72 }),
  glass: new T.MeshStandardMaterial({ color: '#0c1116', roughness: 0.05, metalness: 0.15 }),
};

// ---------- Noise ----------
function xorshift(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}
function hash2(ix, iy) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x, y, octaves) {   // 0..1
  let sum = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < octaves; o++, amp *= 0.5) { sum += amp * valueNoise(x, y); norm += amp; x = x * 2.03 + 17.1; y = y * 2.03 - 9.4; }
  return sum / norm;
}
// Tileable value-noise octaves on an n x n grid, 0..1. Textures read it at an eighth of their size: it carries only
// the slow mottling, under the per-pixel grain.
function tileNoise(n, cells, octaves, rand) {
  const out = new Float32Array(n * n), i0 = new Int32Array(n), i1 = new Int32Array(n), w = new Float32Array(n);
  let amp = 1, norm = 0;
  for (let o = 0, c = cells; o < octaves; o++, c *= 2, amp *= 0.5) {
    const lat = new Float32Array(c * c);
    for (let i = 0; i < lat.length; i++) lat[i] = rand();
    for (let i = 0; i < n; i++) { const g = i * c / n, k = g | 0, f = g - k; i0[i] = k; i1[i] = (k + 1) % c; w[i] = f * f * (3 - 2 * f); }
    for (let y = 0; y < n; y++) {
      const r0 = i0[y] * c, r1 = i1[y] * c, wy = w[y];
      for (let x = 0; x < n; x++) {
        const a = lat[r0 + i0[x]], b = lat[r0 + i1[x]], cc = lat[r1 + i0[x]], d = lat[r1 + i1[x]];
        const top = a + (b - a) * w[x];
        out[y * n + x] += amp * (top + (cc + (d - cc) * w[x] - top) * wy);
      }
    }
    norm += amp;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

// ---------- Procedural textures ----------
// Each is one canvas: a per-pixel pass for tone and grain, then a few batched strokes. Sizes follow the device tier.
// There are no bump maps (three more texture reads per pixel over most of the screen); stones and pebbles carry
// their relief in the albedo.
// The pixel passes keep the boot short: an inline xorshift per pixel, its low 16 bits for rare stones and its high 16
// for grain, and one 32-bit store per pixel (opaque alpha, then blue, green, red: little-endian RGBA, as every current
// browser lays out ImageData). The packing is written out in each loop because V8 did not inline a helper there.
function canvasTexture(size, pixels, strokes) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(size, size);
  pixels(new Uint32Array(img.data.buffer));
  ctx.putImageData(img, 0, 0);
  strokes?.(ctx);
  return canvas;
}

// Road surface from the centre line out across the gravel shoulder (u: 0..half + SHOULDER), ROAD_TILE along:
// weathered asphalt with exposed aggregate, darker tyre tracks and an oil line in each lane, worn paint, sealed cracks,
// dust blown onto the edge, then gravel that fades into the desert dirt.
function asphalt(size, rand, half, paint = true) {
  const n = size >> 3, mottle = tileNoise(n, 6, 3, rand), wear = tileNoise(n, 12, 2, rand);
  const across = (half + SHOULDER) / size, along = ROAD_TILE / size, laneCentre = (half - EDGE_INSET) / 2, edgeAt = half - EDGE_INSET;
  const track = new Float32Array(size), oil = new Float32Array(size), yellow = new Float32Array(size),
    white = new Float32Array(size), dust = new Float32Array(size), gravel = new Float32Array(size), dirt = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const m = (x + 0.5) * across, lane = Math.abs(m - laneCentre);
    track[x] = Math.exp(-(((lane - 0.95) / 0.32) ** 2));        // both wheel paths, 1.9 m apart
    oil[x] = 0.07 * Math.exp(-((lane / 0.4) ** 2));
    yellow[x] = !paint ? 0 : clamp((CENTRE_LINE - m) / across + 0.5, 0, 1);  // antialiased paint coverage
    white[x] = !paint ? 0 : clamp((EDGE_LINE - Math.abs(m - edgeAt)) / across + 0.5, 0, 1);
    dust[x] = smoothstep(half - 0.45, half, m) * 0.7;
    gravel[x] = clamp((m - half) / across + 0.5, 0, 1);
    dirt[x] = smoothstep(half + SHOULDER - 0.7, half + SHOULDER, m);
  }
  let s = rand() * 4294967295 >>> 0 || 1;
  return canvasTexture(size, (px) => {
    for (let y = 0, i = 0; y < size; y++) {
      const v = (y + 0.5) * along, dash = clamp(Math.min(v, DASH - v) / along + 0.5, 0, 1), row = (y >> 3) * n;
      for (let x = 0; x < size; x++, i++) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        const u = s & 0xffff, g = (s >>> 16) * 1.52587890625e-5, k = row + (x >> 3), w = wear[k], stone = u > 62587, pit = u < 2949;
        const tone = (0.9 + 0.2 * mottle[k]) * (stone ? 1.55 : pit ? 0.6 : 0.9 + 0.2 * g) * (1 - track[x] * (0.08 + 0.1 * w) - oil[x] * w);
        let r = 80 * tone, gr = 78 * tone, b = 74 * tone;
        const p = yellow[x] * dash, q = white[x];
        if (p + q > 0) {   // paint wears through over the stones and where the wear field is high
          const cover = (p + q) * (stone || pit ? 0.4 : 0.75 + 0.25 * w), lift = 0.94 + 0.12 * g;
          r += ((p > 0 ? 214 : 228) * lift - r) * cover; gr += ((p > 0 ? 168 : 227) * lift - gr) * cover; b += ((p > 0 ? 58 : 218) * lift - b) * cover;
        }
        const d = dust[x] * (0.55 + 0.45 * mottle[k]);
        if (d > 0) { const t = 0.85 + 0.3 * g; r += (172 * t - r) * d; gr += (150 * t - gr) * d; b += (118 * t - b) * d; }
        if (gravel[x] > 0) {   // shoulder gravel, then dirt matching the desert ground at the outer edge
          const t = (stone ? 1.35 : pit ? 0.7 : 0.88 + 0.24 * g) * (0.9 + 0.2 * mottle[k]), e = dirt[x];
          const gr0 = (128 + 34 * e) * t, gg0 = (117 + 22 * e) * t, gb0 = (101 + 6 * e) * t, a = gravel[x];
          r += (gr0 - r) * a; gr += (gg0 - gr) * a; b += (gb0 - b) * a;
        }
        px[i] = 0xff000000 | (b > 255 ? 255 : b) << 16 | (gr > 255 ? 255 : gr) << 8 | (r > 255 ? 255 : r);
      }
    }
  }, (ctx) => {
    // Sealed cracks: a transverse one part-way across the lane, and one along the outer wheel path that leaves both
    // tile ends at the same place so it continues into the next tile.
    ctx.strokeStyle = 'rgba(28, 27, 25, 0.8)'; ctx.lineWidth = Math.max(1, size / 512); ctx.lineJoin = 'round';
    ctx.beginPath();
    const lane = (half - EDGE_INSET) / (half + SHOULDER) * size;   // pixels from the centre line to the edge line
    crack(ctx, rand, lane * 0.12, size * 0.63, lane * 0.82, size * 0.61, 14);
    crack(ctx, rand, lane * 0.86, 0, lane * 0.86, size, 22);
    ctx.stroke();
  });
}
function crack(ctx, rand, x0, y0, x1, y1, steps) {
  ctx.moveTo(x0, y0);
  for (let i = 1; i < steps; i++) {
    const t = i / steps, j = (rand() - 0.5) * 0.012 * ctx.canvas.width;
    ctx.lineTo(x0 + (x1 - x0) * t + (y1 - y0 ? j : 0), y0 + (y1 - y0) * t + (x1 - x0 ? j : 0));
  }
  ctx.lineTo(x1, y1);
}

// Broom-finished concrete slabs with sawn joints, a tint per slab, oil drips and scuffed tyre arcs.
function concrete(size, rand) {
  const n = size >> 3, mottle = tileNoise(n, 5, 3, rand), slab = size / SLABS, tint = new Float32Array(SLABS * SLABS);
  for (let i = 0; i < tint.length; i++) tint[i] = 0.95 + 0.1 * rand();
  const joint = new Float32Array(size), cell = new Int32Array(size), broom = new Float32Array(size);
  for (let i = 0, b = 0.5; i < size; i++) {
    joint[i] = clamp(1.3 - Math.abs(((i + 0.5) % slab) - 0.5), 0, 1);
    cell[i] = Math.floor(i / slab);
    b = clamp(b + (rand() - 0.5) * 0.35, 0, 1); broom[i] = 0.975 + 0.05 * b;   // faint ridges across the pour
  }
  let s = rand() * 4294967295 >>> 0 || 1;
  return canvasTexture(size, (px) => {
    for (let y = 0, i = 0; y < size; y++) {
      const jy = joint[y], row = cell[y] * SLABS, by = broom[y], m = (y >> 3) * n;
      for (let x = 0; x < size; x++, i++) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        const g = (s >>> 16) * 1.52587890625e-5;
        const tone = tint[row + cell[x]] * (0.94 + 0.12 * mottle[m + (x >> 3)]) * by * (0.96 + 0.08 * g) * (1 - 0.45 * Math.max(joint[x], jy));
        px[i] = 0xff000000 | 170 * tone << 16 | 179 * tone << 8 | 184 * tone;   // tone stays under 1.2: no channel passes 255
      }
    }
  }, (ctx) => {
    for (let i = 0; i < 5; i++) {   // oil drips where trucks stand
      const x = rand() * size, y = rand() * size, r = size * (0.015 + 0.03 * rand());
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(40, 36, 30, ${0.12 + 0.12 * rand()})`); g.addColorStop(1, 'rgba(40, 36, 30, 0)');
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    ctx.lineWidth = size * 0.012; ctx.strokeStyle = 'rgba(30, 28, 26, 0.06)';
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const x = rand() * size, y = rand() * size, r = size * (0.3 + 0.4 * rand()), a = rand() * 6.3;
      ctx.moveTo(x + r * Math.cos(a), y + r * Math.sin(a)); ctx.arc(x, y, r, a, a + 0.5 + rand() * 0.6);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(60, 56, 50, 0.5)'; ctx.lineWidth = Math.max(1, size / 700);
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {   // corner cracks
      const x = Math.round(rand() * SLABS) * slab, y = Math.round(rand() * SLABS) * slab;
      crack(ctx, rand, x, y, x + (rand() - 0.5) * size * 0.2, y + (rand() - 0.5) * size * 0.2, 8);
    }
    ctx.stroke();
  });
}

// High-desert ground: tan and grey-brown dirt with grit, patches of dark gravel, low grey-green scrub and straw, and
// scattered pebbles. It stays even at the tile scale so its repeat does not show; the terrain's vertex colours carry
// the large patches.
function desert(size, rand) {
  const n = size >> 3, mottle = tileNoise(n, 4, 3, rand), hue = tileNoise(n, 3, 2, rand), gravel = tileNoise(n, 14, 2, rand);
  // Dirt colour and the dark-gravel share per coarse cell, so the pixel pass only adds grain and scrub.
  const baseR = new Float32Array(n * n), baseG = new Float32Array(n * n), baseB = new Float32Array(n * n), dark = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) {
    const h = hue[k], d = dark[k] = smoothstep(0.5, 0.8, gravel[k]), t = (0.94 + 0.12 * mottle[k]) * (1 - 0.09 * d);
    baseR[k] = (166 - 22 * h) * t; baseG[k] = (141 - 8 * h - 4 * d) * t; baseB[k] = (110 + 6 * h + 2 * d) * t;
  }
  // Scrub cover, stamped as soft clumps on a quarter-size grid that wraps at the tile edges, read back bilinearly.
  const q = size >> 2, sage = new Float32Array(q * q), straw = new Float32Array(q * q);
  for (let i = 0; i < 40; i++) {
    const field = rand() < 0.65 ? sage : straw, cx = rand() * q, cy = rand() * q, r = (0.15 + 0.35 * rand()) * q / 16 * 1.2;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / r, k = ((y + q) % q) * q + (x + q) % q;
        if (d < 1) field[k] = Math.max(field[k], (1 - d * d) * (0.6 + 0.4 * rand()));
      }
    }
  }
  // Bilinear lookup: column indices and weights once, then each row blended vertically before the pixel pass.
  const c0 = new Int32Array(size), c1 = new Int32Array(size), cw = new Float32Array(size), rowSage = new Float32Array(q), rowStraw = new Float32Array(q);
  for (let x = 0; x < size; x++) { const f = (x + 0.5) / 4 - 0.5, fl = Math.floor(f); c0[x] = (fl + q) % q; c1[x] = (c0[x] + 1) % q; cw[x] = f - fl; }
  let s = rand() * 4294967295 >>> 0 || 1;
  return canvasTexture(size, (px) => {
    for (let y = 0, i = 0; y < size; y++) {
      const row = (y >> 3) * n, a = c0[y] * q, b = c1[y] * q, wy = cw[y];
      for (let x = 0; x < q; x++) {
        rowSage[x] = sage[a + x] + (sage[b + x] - sage[a + x]) * wy; rowStraw[x] = straw[a + x] + (straw[b + x] - straw[a + x]) * wy;
      }
      for (let x = 0; x < size; x++, i++) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        const u = s & 0xffff, g = (s >>> 16) * 1.52587890625e-5, k = row + (x >> 3), x0 = c0[x], x1 = c1[x], wx = cw[x];
        const sg = rowSage[x0] + (rowSage[x1] - rowSage[x0]) * wx, st = rowStraw[x0] + (rowStraw[x1] - rowStraw[x0]) * wx;
        const tone = u > 63570 - 2500 * dark[k] ? 1.25 : u < 3932 ? 0.72 : 0.88 + 0.24 * g;   // stones, more on dark gravel
        let r = baseR[k] * tone, gr = baseG[k] * tone, bl = baseB[k] * tone;
        if (sg + st > 0) {   // speckled, so clumps read as twigs and leaves
          const leaf = sg * (0.55 + 0.45 * g), dry = st * (0.5 + 0.5 * g);
          r += (92 * tone - r) * leaf; gr += (96 * tone - gr) * leaf; bl += (76 * tone - bl) * leaf;
          r += (150 * tone - r) * dry; gr += (126 * tone - gr) * dry; bl += (84 * tone - bl) * dry;
        }
        px[i] = 0xff000000 | (bl > 255 ? 255 : bl) << 16 | (gr > 255 ? 255 : gr) << 8 | (r > 255 ? 255 : r);
      }
    }
  }, (ctx) => {
    // Pebbles, each over its own shadow; one path per colour keeps this to a few fills.
    const colours = ['#8b8580', '#9a6a4c', '#cfc6b6', '#5f564e', '#a98f72'], count = size * size / 1100, k = size / 680;
    const pebbles = Array.from({ length: count }, () => [rand() * size, rand() * size, (0.7 + 2.6 * rand() * rand()) * k]);
    const fill = (style, list, dx) => {
      ctx.fillStyle = style; ctx.beginPath();
      for (const [x, y, r] of list) { ctx.moveTo(x + dx * r + r, y + dx * r); ctx.ellipse(x + dx * r, y + dx * r, r, r * 0.8, 0, 0, 6.3); }
      ctx.fill();
    };
    fill('rgba(40, 30, 20, 0.35)', pebbles, 0.35);
    colours.forEach((c, i) => fill(c, pebbles.filter((_, j) => j % colours.length === i), 0));
  });
}

// Soft blob for scrub shadows; the rest of the shadow overlay samples its solid centre.
function blob() {
  const s = 64, data = new Uint8Array(s * s * 4);
  for (let y = 0, i = 0; y < s; y++) {
    for (let x = 0; x < s; x++, i += 4) {
      const r = Math.sqrt(((x + 0.5) / s - 0.5) ** 2 + ((y + 0.5) / s - 0.5) ** 2) * 2;
      data[i] = data[i + 1] = data[i + 2] = 255 * smoothstep(1, 0.35, r); data[i + 3] = 255;
    }
  }
  const t = new T.DataTexture(data, s, s);
  t.needsUpdate = true; t.magFilter = t.minFilter = T.LinearFilter;
  return t;
}

// ---------- Sky ----------
// Preetham sky radiance for one direction, as three/addons/objects/Sky.js computes it, without the sun's disc. The
// fog colour and the desert bounce light come from it, so no GPU readback is needed. Keep in step with Sky.js.
function skyRadiance(d, out, saturation) {
  const { turbidity, rayleigh, mieCoefficient: mie, mieDirectionalG: g } = SKY;
  const sunE = 1000 * Math.max(0, 1 - Math.exp(-(1.6110731556870734 - Math.acos(clamp(SUN_DIR.y, -1, 1))) / 1.5));
  const betaR = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5].map(k => k * rayleigh);
  const betaM = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14].map(k => 0.434 * 0.2 * turbidity * 10e-18 * k * mie);
  const zenith = Math.acos(Math.max(0, d.y));
  const inverse = 1 / (Math.cos(zenith) + 0.15 * Math.pow(93.885 - zenith / DEG, -1.253));
  const cosTheta = d.dot(SUN_DIR);
  const rPhase = 3 / (16 * Math.PI) * (1 + (cosTheta * 0.5 + 0.5) ** 2);
  const mPhase = 1 / (4 * Math.PI) * (1 - g * g) / Math.pow(1 - 2 * g * cosTheta + g * g, 1.5);
  const low = clamp(Math.pow(1 - SUN_DIR.y, 5), 0, 1);
  const c = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const fex = Math.exp(-(betaR[i] * 8.4e3 + betaM[i] * 1.25e3) * inverse);
    const scatter = sunE * (betaR[i] * rPhase + betaM[i] * mPhase) / (betaR[i] + betaM[i]);
    const lin = Math.pow(scatter * (1 - fex), 1.5) * (1 + (Math.sqrt(scatter * fex) - 1) * low);
    c[i] = Math.pow((lin + 0.1 * fex) * 0.04 + [0, 0.0003, 0.00075][i], 1 / 2.4);
  }
  const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], grade = v => Math.max(0, luma + (v - luma) * saturation);
  return out.setRGB(grade(c[0]), grade(c[1]), grade(c[2]), T.LinearSRGBColorSpace);
}
// Three's ACESFilmicToneMapping, for a colour mixed in after tone mapping (fog).
function acesFilmic(color, exposure) {
  const k = exposure / 0.6, r = color.r * k, g = color.g * k, b = color.b * k;
  const fit = v => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const ir = fit(0.59719 * r + 0.35458 * g + 0.04823 * b), ig = fit(0.076 * r + 0.90834 * g + 0.01566 * b),
    ib = fit(0.0284 * r + 0.13383 * g + 0.83777 * b);
  return color.setRGB(clamp(1.60475 * ir - 0.53108 * ig - 0.07367 * ib, 0, 1), clamp(-0.10208 * ir + 1.10813 * ig - 0.00605 * ib, 0, 1),
    clamp(-0.00327 * ir - 0.07276 * ig + 1.07602 * ib, 0, 1), T.LinearSRGBColorSpace);
}

// Renders the sky once into a cube for the background, and once more, over warm desert ground, into a small cube
// prefiltered as the image-based light. Sets the background, environment and fog.
function bakeSky(scene, renderer) {
  // Half-float keeps the sky's range and smooth gradients; rendering to it needs one of these extensions.
  const type = renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float')
    ? T.HalfFloatType : T.UnsignedByteType;
  const sky = new Sky(), skyScene = new T.Scene();
  sky.scale.setScalar(900);
  for (const [name, value] of Object.entries(SKY)) sky.material.uniforms[name].value = value;
  sky.material.uniforms.sunPosition.value.copy(SUN_DIR);
  // The saturation grade, on this instance's shader only; the add-on file stays as published.
  const grade = saturation => {
    sky.material.fragmentShader = Sky.SkyShader.fragmentShader.replace('gl_FragColor = vec4( retColor, 1.0 );',
      `float luma = dot( retColor, vec3( 0.2126, 0.7152, 0.0722 ) );
      gl_FragColor = vec4( max( vec3( 0.0 ), mix( vec3( luma ), retColor, ${saturation.toFixed(3)} ) ), 1.0 );`);
    sky.material.needsUpdate = true;
  };
  grade(SKY_SATURATION);
  skyScene.add(sky);
  const background = new T.WebGLCubeRenderTarget(SKY_CUBE, { type, generateMipmaps: false });
  new T.CubeCamera(1, 1000, background).update(renderer, skyScene);

  // The horizon, averaged all round: the colour distant land fades into.
  const horizon = new T.Color(0, 0, 0), sample = new T.Color(), dir = new T.Vector3();
  for (let i = 0; i < 16; i++) horizon.add(skyRadiance(dir.set(Math.cos(i * Math.PI / 8), 0.02, Math.sin(i * Math.PI / 8)), sample, SKY_SATURATION));
  horizon.multiplyScalar(1 / 16);

  const bounce = DESERT_ALBEDO.clone().multiply(SUN_COLOR.clone().multiplyScalar(SUN_INTENSITY * SUN_DIR.y / Math.PI)
    .add(horizon.clone().multiplyScalar(0.6 * ENV_INTENSITY)));
  const ground = new T.Mesh(new T.CircleGeometry(440, 48).rotateX(-Math.PI / 2).translate(0, -3, 0),
    new T.MeshBasicMaterial({ color: bounce }));
  skyScene.add(ground);
  grade(LIGHT_SATURATION);
  const envCube = new T.WebGLCubeRenderTarget(ENV_CUBE, { type });
  new T.CubeCamera(1, 1000, envCube).update(renderer, skyScene);
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromCubemap(envCube.texture).texture;
  scene.environmentIntensity = ENV_INTENSITY;
  scene.background = background.texture;
  scene.backgroundIntensity = SKY_BACKGROUND;
  pmrem.dispose(); envCube.dispose();
  for (const o of [sky, ground]) { o.geometry.dispose(); o.material.dispose(); }

  scene.fog = new T.Fog(acesFilmic(horizon.multiplyScalar(SKY_BACKGROUND), EXPOSURE), FOG_NEAR, FOG_FAR);
  // Haze by distance along the view ray rather than view depth, so it does not shift as the camera turns.
  T.ShaderChunk.fog_vertex = T.ShaderChunk.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = length( mvPosition.xyz );');
}

// ---------- Geometry helpers ----------
function mesh(pos, idx, material, { uv, color } = {}) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  if (color) g.setAttribute('color', new T.Float32BufferAttribute(color, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return new T.Mesh(g, material);
}
// Quads wound to face up, for a grid of `cols` vertices per row with +x across the row and +z from row to row.
function gridIndex(cols, rows, skip) {
  const idx = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      if (skip?.(i, j)) continue;
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return idx;
}
// Triangle (a, b, c) of a vertex list, wound so its face points along the hint (three axes). The generic way to
// keep winding right for walls, roofs and ground pieces however a polygon was drawn.
function pushTri(idx, pos, a, b, c, hx, hy, hz) {
  const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
  const ux = pos[b * 3] - ax, uy = pos[b * 3 + 1] - ay, uz = pos[b * 3 + 2] - az;
  const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
  const d = (uy * vz - uz * vy) * hx + (uz * vx - ux * vz) * hy + (ux * vy - uy * vx) * hz;
  if (d >= 0) idx.push(a, b, c); else idx.push(a, c, b);
}

// Vertex-coloured geometry collected from faces, boxes and cylinders, then built as one indexed mesh. Positions are
// three axes: (sim x, elevation, sim y).
class Batch {
  constructor() { this.pos = []; this.col = []; this.uv = []; this.idx = []; }
  get size() { return this.pos.length / 3; }
  v(x, e, y, c, u = 0, w = 0) { this.pos.push(x, e, y); this.col.push(c.r, c.g, c.b); this.uv.push(u, w); return this.pos.length / 3 - 1; }
  // Convex polygon of three-axis points, fan-triangulated, facing the hint.
  face(pts, c, hx, hy, hz) {
    const b = this.size;
    for (const p of pts) this.v(p[0], p[1], p[2], c);
    for (let i = 1; i < pts.length - 1; i++) pushTri(this.idx, this.pos, b, b + i, b + i + 1, hx, hy, hz);
  }
  // Box standing on elevation e: `along` metres in the heading's direction, `across` across it, h tall.
  box(x, y, e, along, across, h, heading, c, top = c) {
    const fx = Math.cos(heading) / 2, fy = Math.sin(heading) / 2, p = [];
    for (const [a, s] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push([x + a * along * fx - s * across * fy, y + a * along * fy + s * across * fx]);
    this.face(p.map(q => [q[0], e + h, q[1]]), top, 0, 1, 0);
    for (let i = 0; i < 4; i++) {
      const q = p[i], r = p[(i + 1) % 4], mx = (q[0] + r[0]) / 2 - x, my = (q[1] + r[1]) / 2 - y;
      this.face([[q[0], e, q[1]], [r[0], e, r[1]], [r[0], e + h, r[1]], [q[0], e + h, q[1]]], c, mx, 0, my);
    }
  }
  // Closed cylinder from point o (three axes) along unit axis a, n sides.
  cylinder(ox, oy, oz, ax, ay, az, r, len, n, c, cap = c) {
    const [px, py, pz] = Math.abs(ay) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let ux = ay * pz - az * py, uy = az * px - ax * pz, uz = ax * py - ay * px;
    const l = Math.hypot(ux, uy, uz); ux /= l; uy /= l; uz /= l;
    const wx = ay * uz - az * uy, wy = az * ux - ax * uz, wz = ax * uy - ay * ux, ring = [];
    for (let i = 0; i < n; i++) {
      const t = i / n * Math.PI * 2, cs = Math.cos(t) * r, sn = Math.sin(t) * r;
      ring.push([ux * cs + wx * sn, uy * cs + wy * sn, uz * cs + wz * sn]);
    }
    for (let i = 0; i < n; i++) {
      const p = ring[i], q = ring[(i + 1) % n];
      this.face([[ox + p[0], oy + p[1], oz + p[2]], [ox + q[0], oy + q[1], oz + q[2]],
        [ox + q[0] + ax * len, oy + q[1] + ay * len, oz + q[2] + az * len], [ox + p[0] + ax * len, oy + p[1] + ay * len, oz + p[2] + az * len]],
      c, p[0] + q[0], p[1] + q[1], p[2] + q[2]);
    }
    this.face(ring.map(p => [ox + p[0] + ax * len, oy + p[1] + ay * len, oz + p[2] + az * len]), cap, ax, ay, az);
    this.face(ring.map(p => [ox + p[0], oy + p[1], oz + p[2]]), cap, -ax, -ay, -az);
  }
  build(material, normals = true) {
    if (!this.idx.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    if (normals) g.computeVertexNormals();
    const m = new T.Mesh(g, material);
    m.receiveShadow = true;
    return m;
  }
}

// A merged index split into parts by chunk. exclude(active) leaves out the parts of the chunks drawn in detail, so
// the coarse far layer never overlaps them. It rewrites one preallocated index, only when the active set changes.
class Banded {
  constructor(mesh, groups) {
    let n = 0;
    for (const a of groups.values()) n += a.length;
    const all = new Uint32Array(n), parts = [];
    let o = 0;
    for (const [k, a] of groups) { all.set(a, o); parts.push([k, all.subarray(o, o + a.length)]); o += a.length; }
    this.parts = parts; this.mesh = mesh;
    this.index = new T.BufferAttribute(all.slice(), 1);
    mesh.geometry.setIndex(this.index); mesh.geometry.computeVertexNormals();
  }
  exclude(active) {
    const a = this.index.array;
    let o = 0;
    for (const [k, p] of this.parts) if (!active.has(k)) { a.set(p, o); o += p.length; }
    this.mesh.geometry.setDrawRange(0, o); this.index.needsUpdate = true;
  }
}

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
const signedArea = p => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0) / 2;

// Soil patches at 60-300 m: pale caliche, ochre, and darker varnished gravel. Multiplies the desert texture.
function soil(x, y, out, k) {
  const pale = smoothstep(0.55, 0.75, fbm(x / 260 + 40, y / 260, 3)), b = fbm(x / 90 - 30, y / 90, 3);
  const ochre = smoothstep(0.5, 0.72, b) * 0.8, dark = smoothstep(0.45, 0.25, b) * 0.8;
  out[k] = (1 + 0.14 * pale) * (1 + 0.06 * ochre) * (1 - 0.26 * dark);
  out[k + 1] = (1 + 0.1 * pale) * (1 - 0.1 * ochre) * (1 - 0.27 * dark);
  out[k + 2] = (1 + 0.04 * pale) * (1 - 0.25 * ochre) * (1 - 0.28 * dark);
}

// ---------- World ----------
// Real scale, streamed. map.js is the one definition: MAP.heightAt is the ground; roads carry their own z, aprons and
// buildings a flat z. Around the camera the map is built in CHUNK-metre squares on a GRID-metre ground mesh, each
// merged into five draws (ground, asphalt, paint, props, shade) and built a few milliseconds per frame. Past them one
// coarse ground and one road mesh carry the view out to the foothills and a skyline ring. Structures (buildings,
// docks, chargers, parked trucks, course furniture, rail, river) are few enough to merge once for the whole map.
// tier: { touch, shadow } from index.html; start: [x, y] whose chunk is built before the first frame. Returns the
// shared materials, follow(tractor, trailer) for the sun's shadow box, update(cameraPosition) once per frame,
// heightAt(x, y) for the drivable surface, `far` for the camera's far plane, and `obstacles` (parked trucks).
export function buildWorld(scene, renderer, tier, MAP = globalThis.GameMap, start = [0, 0]) {
  const t0 = performance.now();
  const P = globalThis.Sim.PARAMS;
  const texSize = tier.touch ? 512 : 1024, anisotropy = Math.min(tier.touch ? 2 : 8, renderer.capabilities.getMaxAnisotropy());

  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.type = tier.touch ? T.PCFShadowMap : T.PCFSoftShadowMap;

  // Textures are most of the boot's CPU cost, so the first frames use flat stand-ins of the same average colour and
  // the real ones are painted in idle time after the first frame. Swapping one map for another keeps the shader.
  const texture = canvas => {
    const t = new T.CanvasTexture(canvas);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = anisotropy; t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const flat = colour => { const c = document.createElement('canvas'); c.width = c.height = 4; const x = c.getContext('2d'); x.fillStyle = colour; x.fillRect(0, 0, 4, 4); return texture(c); };
  const rand = xorshift(20260528);
  const terrainMat = new T.MeshStandardMaterial({ map: flat('#a68d6e'), vertexColors: true, roughness: 0.96 });
  const roadMat = new T.MeshStandardMaterial({ map: flat('#4b4945'), vertexColors: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const concreteMat = new T.MeshStandardMaterial({ map: flat('#a6a199'), vertexColors: true, roughness: 0.84, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const pending = [
    [[roadMat], () => asphalt(texSize, rand, NOMINAL_HALF, false)],
    [[concreteMat], () => concrete(texSize, rand)],
    [[terrainMat], () => desert(texSize, rand)],
  ];
  const idle = globalThis.requestIdleCallback ? f => requestIdleCallback(f, { timeout: 400 }) : f => setTimeout(f, 40);
  function paintNext() {
    const job = pending.shift();
    if (!job) return;
    const t = performance.now(), tex = texture(job[1]()), old = job[0][0].map;
    for (const m of job[0]) m.map = tex;
    renderer.initTexture(tex); old.dispose();
    performance.measure('world:texture', { start: t, detail: { size: texSize } });
    idle(paintNext);
  }
  const blobTex = blob();
  const markMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const propMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
  const waterMat = new T.MeshStandardMaterial({ color: '#34504f', roughness: 0.12, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const shadeMat = new T.MeshBasicMaterial({ color: SHADE_TINT, alphaMap: blobTex, transparent: true, opacity: SHADE_OPACITY,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });

  const t1 = performance.now();
  bakeSky(scene, renderer);
  performance.measure('world:sky', { start: t1 });
  const t2 = performance.now();

  // ---- Sun ----
  const sun = new T.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(tier.shadow);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const [bx0, by0, bx1, by1] = MAP.bounds;
  const NCX = Math.ceil((bx1 - bx0) / CHUNK), NCY = Math.ceil((by1 - by0) / CHUNK);
  const chunkOf = (x, y) => {
    const i = Math.floor((x - bx0) / CHUNK), j = Math.floor((y - by0) / CHUNK);
    return i < 0 || j < 0 || i >= NCX || j >= NCY ? -1 : j * NCX + i;
  };
  const C = hex => new T.Color(hex);
  const COL = {
    wall: C(PALETTE.wall), roof: C(PALETTE.roof), stripe: C(PALETTE.stripe), plinth: C(PALETTE.plinth), door: C(PALETTE.door),
    seal: C(PALETTE.seal), post: C(PALETTE.post), white: C('#dcdad2'), yellow: C('#d8a93c'), black: C('#1d1e20'), orange: C('#e0571b'),
    steel: C('#55585b'), rail: C('#3c3631'), ballast: C('#8a8278'), trim: C('#1b1e22'), panel: C('#c7c2b6'), dark: C('#2b2d30'),
  };

  // ---- Grading: the ground meets every road, apron, building, the railway and the river ----
  // Each is a constraint with a flat reach and a blend beyond it, applied in priority order (river, buildings, rail,
  // aprons, roads), so the last and most important one wins where they meet. A 64 m grid indexes them.
  const CELL = 64, cells = new Map(), cellKey = (x, y) => (Math.floor((x - bx0) / CELL) + 512) * 4096 + Math.floor((y - by0) / CELL) + 512;
  function constrain(c, x0, y0, x1, y1) {
    const r = c.flat + c.blend;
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
  const NONE = { lift: NaN, river: false };
  MAP.river.forEach((p, i, a) => { if (a[i + 1]) segment(p, a[i + 1], riverZ[i], riverZ[i + 1], { ...NONE, river: true, flat: 6, blend: 16, sink: -1.6, edge: 0 }); });
  for (const b of MAP.buildings) area(b.poly, b.z, { ...NONE, flat: 8, blend: 18, sink: -0.1, edge: 0 });
  MAP.railway.forEach((p, i, a) => { if (a[i + 1]) segment(p, a[i + 1], railZ[i], railZ[i + 1], { ...NONE, flat: 3.5, blend: 16, sink: -0.1, edge: 2.5 }); });
  for (const p of MAP.paved) area(p.poly, p.z, { lift: 0.03, river: false, flat: 8, blend: 24, sink: -0.06, edge: 0 });
  const classes = MAP.roads.map(roadClass);
  MAP.roads.forEach((r, ri) => r.pts.forEach((p, i, a) => {
    if (a[i + 1]) segment(p, a[i + 1], p[2], a[i + 1][2], { lift: classes[ri].bias, river: false, flat: r.width / 2 + SHOULDER + 10, blend: 30, sink: -0.12, edge: r.width / 2 + 1 });
  }));

  // Ground height (graded), the drivable surface, clearance to anything built or drivable, and distance to the river
  // centre line at (x, y). Allocation-free: the rig calls it every frame through heightAt.
  const G = { h: 0, surf: 0, clear: 0, river: 0 };
  function sample(x, y) {
    const raw = MAP.heightAt(x, y);
    let h = raw, surf = NaN, best = Infinity, clear = Infinity, river = Infinity;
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
      // Where drivable surfaces overlap (junctions, an overpass), the one nearest the natural ground is the one here.
      if (c.lift === c.lift && d <= c.edge && Math.abs(z - raw) < best) { best = Math.abs(z - raw); surf = z + c.lift; }
      if (d < c.flat + c.blend) h += (z + c.sink - h) * (d <= c.flat ? 1 : 1 - smoothstep(c.flat, c.flat + c.blend, d));
    }
    G.h = h; G.surf = surf === surf ? surf : h; G.clear = clear; G.river = river;
    return G;
  }
  const heightAt = (x, y) => sample(x, y).surf;

  // ---- Roads: resampled every ROAD_STEP metres along each carriageway; quads are filed by chunk ----
  const roads = MAP.roads.map((r, ri) => {
    const pts = r.pts, cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const len = cum.at(-1), n = Math.max(2, Math.ceil(len / ROAD_STEP) + 1), x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
    for (let k = 0, i = 0; k < n; k++) {
      const s = Math.min(len, k * ROAD_STEP);
      while (i < pts.length - 2 && cum[i + 1] < s) i++;
      const t = (s - cum[i]) / (cum[i + 1] - cum[i] || 1);
      x[k] = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t; y[k] = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t; z[k] = pts[i][2] + (pts[i + 1][2] - pts[i][2]) * t;
    }
    // Left normals, averaged over 18 m so corners round off.
    const nx = new Float32Array(n), ny = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 3), b = Math.min(n - 1, k + 3), dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1;
      nx[k] = dy / l; ny[k] = -dx / l;
    }
    return { r, cls: classes[ri], lines: roadLines(r, classes[ri]), n, x, y, z, nx, ny, half: r.width / 2 };
  });
  const roadQuads = new Map();   // chunk -> [road, k, road, k, ...]
  const onApron = (x, y) => MAP.paved.some(p => polyDistance(p.poly, x, y) === 0);
  roads.forEach((rd, ri) => {
    for (let k = 0; k < rd.n - 1; k++) {
      const mx = (rd.x[k] + rd.x[k + 1]) / 2, my = (rd.y[k] + rd.y[k + 1]) / 2, key = chunkOf(mx, my);
      if (key < 0 || rd.cls.yard && onApron(mx, my)) continue;   // yard roads stop at the concrete
      if (!roadQuads.has(key)) roadQuads.set(key, []);
      roadQuads.get(key).push(ri, k);
    }
  });

  // ---- Far ground: the whole map at FAR_CELL, growing to foothills past its edges; the skyline starts here ----
  const farTerrain = (() => {
    const axis = (lo, hi) => {
      const a = [];
      for (let v = lo; v <= hi + 0.01; v += FAR_CELL) a.push(v);
      for (let s = FAR_CELL, v = lo; v > lo - FAR_REACH;) { s *= 1.25; a.unshift(v -= s); }
      for (let s = FAR_CELL, v = a.at(-1); v < hi + FAR_REACH;) { s *= 1.25; a.push(v += s); }
      return a;
    };
    const xs = axis(bx0, bx1), ys = axis(by0, by1), nx = xs.length, count = nx * ys.length;
    const pos = new Float32Array(count * 3), uv = new Float32Array(count * 2), color = new Float32Array(count * 3);
    for (let j = 0, k = 0; j < ys.length; j++) for (let i = 0; i < nx; i++, k++) {
      const x = xs[i], y = ys[j], out = Math.hypot(Math.max(bx0 - x, 0, x - bx1), Math.max(by0 - y, 0, y - by1));
      const h = MAP.heightAt(x, y) + 420 * smoothstep(300, 5500, out) * (fbm(x / 1700, y / 1700, 4) * 1.6 - 0.4);
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = y; uv[k * 2] = x / DESERT_TILE; uv[k * 2 + 1] = y / DESERT_TILE;
      soil(x, y, color, k * 3);
    }
    const groups = new Map();
    for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const key = chunkOf((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2), a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a, c, b, b, c, d);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2)); g.setAttribute('color', new T.BufferAttribute(color, 3));
    const m = new T.Mesh(g, terrainMat);
    m.receiveShadow = true; m.renderOrder = 1; m.frustumCulled = false;
    scene.add(m);
    return new Banded(m, groups);
  })();

  // ---- Far roads: plain asphalt strips over each original segment, lifted so the coarse ground does not bury them ----
  const farRoads = (() => {
    const pos = [], uv = [], color = [], groups = new Map();
    for (const { r, cls } of roads) {
      if (cls.yard) continue;
      const h = r.width / 2;
      r.pts.forEach((p, i, a) => {
        const q = a[i + 1]; if (!q) return;
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.ceil(L / 32), ux = (q[1] - p[1]) / L * h, uy = -(q[0] - p[0]) / L * h;
        for (let s = 0; s < n; s++) {
          const t0 = s / n, t1 = (s + 1) / n, b = pos.length / 3;
          for (const t of [t0, t1]) for (const side of [1, -1]) {
            pos.push(p[0] + (q[0] - p[0]) * t + ux * side, p[2] + (q[2] - p[2]) * t + 0.35, p[1] + (q[1] - p[1]) * t + uy * side);
            uv.push(0.35, 0); color.push(0.92, 0.92, 0.92);
          }
          const key = chunkOf(p[0] + (q[0] - p[0]) * (t0 + t1) / 2, p[1] + (q[1] - p[1]) * (t0 + t1) / 2), idx = [];
          pushTri(idx, pos, b, b + 1, b + 2, 0, 1, 0); pushTri(idx, pos, b + 1, b + 3, b + 2, 0, 1, 0);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(...idx);
        }
      });
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(color, 3));
    const m = new T.Mesh(g, roadMat);
    m.frustumCulled = false;
    scene.add(m);
    return new Banded(m, groups);
  })();

  // ---- Structures, merged for the whole map ----
  const structures = new Batch(), glass = new Batch(), paint = new Batch(), marks = new Batch(), shade = { pos: [], uv: [], idx: [] };
  function castShade(corners, h0, h1, ground) {   // exact shadow of a prism on flat ground: the hull of its ends cast along the sun
    const pts = [];
    for (const [x, y] of corners) for (const h of [h0, h1]) pts.push([x + SHADOW_RUN_X * h, y + SHADOW_RUN_Z * h]);
    const hull = convexHull(pts), base = shade.pos.length / 3;
    for (const [x, y] of hull) { shade.pos.push(x, ground + 0.05, y); shade.uv.push(0.5, 0.5); }
    for (let i = 1; i < hull.length - 1; i++) pushTri(shade.idx, shade.pos, base, base + i, base + i + 1, 0, 1, 0);
  }
  // A flat painted rectangle centred at (x, y), lying on the surface.
  const paintRect = (x, y, along, across, heading, c) => {
    const fx = Math.cos(heading) / 2, fy = Math.sin(heading) / 2, e = heightAt(x, y) + 0.02;
    marks.face([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, s]) => [x + a * along * fx - s * across * fy, e, y + a * along * fy + s * across * fx]), c, 0, 1, 0);
  };
  const dir = h => [Math.cos(h), Math.sin(h)], left = h => [Math.sin(h), -Math.cos(h)];

  // Buildings: real footprints extruded. Tesla's factories are white with the red band and a ribbon of windows;
  // TRIC warehouses are tilt-up concrete in a few tones, with rows of dock doors along their two longest walls.
  for (const b of MAP.buildings) {
    const p = b.poly, s = Math.sign(signedArea(p)) || 1, tesla = b.kind === 'factory', z = b.z, H = b.h;
    const tone = 0.92 + 0.12 * hash2(p.length, Math.round(p[0][0])), wall = tesla ? COL.wall : COL.panel.clone().multiplyScalar(tone);
    const edges = p.map((q, i) => { const r = p[(i + 1) % p.length], L = Math.hypot(r[0] - q[0], r[1] - q[1]); return { q, r, L, nx: s * (r[1] - q[1]) / L, ny: -s * (r[0] - q[0]) / L }; });
    const doorWalls = new Set(tesla ? [] : edges.slice().sort((a, c) => c.L - a.L).slice(0, 2));
    for (const ed of edges) {
      const { q, r, L, nx, ny } = ed, band = (o, e0, e1, c, set = structures, inset = 0) => {
        const ix = (r[0] - q[0]) / L * inset, iy = (r[1] - q[1]) / L * inset;
        set.face([[q[0] + ix + nx * o, z + e0, q[1] + iy + ny * o], [r[0] - ix + nx * o, z + e0, r[1] - iy + ny * o],
          [r[0] - ix + nx * o, z + e1, r[1] - iy + ny * o], [q[0] + ix + nx * o, z + e1, q[1] + iy + ny * o]], c, nx, 0, ny);
      };
      band(0, -4, H, wall);
      band(0.03, -0.2, 0.6, COL.plinth);
      band(0.05, H - (tesla ? 2.3 : 0.7), H - (tesla ? 1.4 : 0.35), tesla ? COL.stripe : COL.plinth);
      if (tesla && L > 20) band(0.06, 3, 4.4, COL.dark, glass, 2);
      if (doorWalls.has(ed)) for (let t = 6; t < L - 6; t += 4.6) {
        const ox = q[0] + (r[0] - q[0]) * t / L, oy = q[1] + (r[1] - q[1]) * t / L, ux = (r[0] - q[0]) / L * 1.5, uy = (r[1] - q[1]) / L * 1.5;
        structures.face([[ox - ux + nx * 0.04, z + 1.2, oy - uy + ny * 0.04], [ox + ux + nx * 0.04, z + 1.2, oy + uy + ny * 0.04],
          [ox + ux + nx * 0.04, z + 4, oy + uy + ny * 0.04], [ox - ux + nx * 0.04, z + 4, oy - uy + ny * 0.04]], COL.door, nx, 0, ny);
      }
    }
    const base = structures.size;
    for (const q of p) structures.v(q[0], z + H, q[1], COL.roof);
    for (const [a, c, d] of T.ShapeUtils.triangulateShape(p.map(q => new T.Vector2(q[0], q[1])), [])) pushTri(structures.idx, structures.pos, base + a, base + c, base + d, 0, 1, 0);
    // Its shadow, as the hull of the footprint's convex parts is close enough for these boxy footprints.
    castShade(p, 0, H, z);
  }

  // Dock doors at the mission docks: seal, door, bumpers, and guide lines out across the court.
  for (const d of MAP.docks) {
    const [fx, fy] = dir(d.heading), [lx, ly] = left(d.heading), x = d.x - fx * 0.35, y = d.y - fy * 0.35, e = heightAt(d.x, d.y);
    structures.box(x, y, e + 0.8, 0.3, 3.7, 3.6, d.heading, COL.seal);
    structures.box(x + fx * 0.1, y + fy * 0.1, e + 1.1, 0.3, 3.1, 3.1, d.heading, COL.door);
    for (const side of [-1, 1]) structures.box(x + fx * 0.3 + lx * side * 1.3, y + fy * 0.3 + ly * side * 1.3, e + 0.9, 0.25, 0.35, 0.45, d.heading, COL.black);
    for (const side of [-1, 1]) paintRect(d.x + fx * 9 + lx * side * 2.2, d.y + fy * 9 + ly * side * 2.2, 18, 0.12, d.heading, COL.white);
  }

  // Slots: stall lines for parking and charging, a yellow box for stops, a start line, the weighbridge plate.
  for (const sl of MAP.slots) {
    const [fx, fy] = dir(sl.heading), [lx, ly] = left(sl.heading), cx = sl.x + fx, cy = sl.y + fy;
    if (sl.kind === 'park' || sl.kind === 'charge') for (const side of [-1, 1]) paintRect(cx + lx * side * 1.95, cy + ly * side * 1.95, 14, 0.12, sl.heading, COL.white);
    if (sl.kind === 'stop') {
      for (const side of [-1, 1]) paintRect(cx + lx * side * 2.2, cy + ly * side * 2.2, 14, 0.2, sl.heading, COL.yellow);
      for (const end of [-1, 1]) paintRect(cx + fx * end * 7, cy + fy * end * 7, 0.2, 4.6, sl.heading, COL.yellow);
    }
    if (sl.kind === 'start') paintRect(sl.x + fx * (P.tractorFront + 0.3), sl.y + fy * (P.tractorFront + 0.3), 0.3, 3.6, sl.heading, COL.white);
    if (sl.kind === 'scale') structures.box(cx, cy, heightAt(cx, cy) - 0.02, 24, 3.4, 0.07, sl.heading, COL.steel);
    // A Megacharger cabinet on the driver's side, ahead of the rear axle, between two bollards.
    if (sl.kind === 'charge') {
      const x = sl.x + fx * 2 + lx * 2.7, y = sl.y + fy * 2 + ly * 2.7, e = heightAt(x, y);
      paint.box(x, y, e, 0.8, 0.7, 2.3, sl.heading, COL.white);
      structures.box(x - lx * 0.36, y - ly * 0.36, e + 1.2, 0.5, 0.04, 0.7, sl.heading, COL.black);
      structures.box(x, y, e + 2.3, 0.84, 0.74, 0.12, sl.heading, COL.black);
      for (const end of [-1, 1]) structures.cylinder(x + fx * end * 1.1, e, y + fy * end * 1.1, 0, 1, 0, 0.11, 1, 8, COL.post);
      castShade([[x - 0.4, y - 0.4], [x + 0.4, y - 0.4], [x + 0.4, y + 0.4], [x - 0.4, y + 0.4]], 0, 2.4, e);
    }
  }

  // Course furniture: NVH bump strips (yellow and black ribs across the road) and the U-turn barrels.
  for (const f of MAP.features) {
    const [fx, fy] = dir(f.heading), [lx, ly] = left(f.heading);
    if (f.kind === 'bumps') {
      const ribs = 4, strips = Math.round(f.width);
      for (let k = 0; k < ribs; k++) for (let c = 0; c < strips; c++) {
        const a = (k + 0.5) / ribs * f.length - f.length / 2, o = (c + 0.5) / strips * f.width - f.width / 2, x = f.x + fx * a + lx * o, y = f.y + fy * a + ly * o;
        structures.box(x, y, heightAt(x, y) - 0.01, 0.32, f.width / strips, 0.06, f.heading, c % 2 ? COL.black : COL.yellow);
      }
    }
    if (f.kind === 'barrels') for (const [x, y] of f.at) {
      const e = heightAt(x, y), r = f.r ?? 0.4;
      [[0, 0.3, COL.orange], [0.3, 0.15, COL.white], [0.45, 0.2, COL.orange], [0.65, 0.15, COL.white], [0.8, 0.2, COL.orange]]
        .forEach(([e0, h, c]) => structures.cylinder(x, e + e0, y, 0, 1, 0, r, h, 12, c));
      castShade([[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]], 0, 1, e);
    }
  }

  // Outbound rows: new Semis parked either side of each outbound slot, 4.2 m apart, inside the outbound area.
  const obstacles = [];
  {
    const site = MAP.sites.find(s => s.id === 'outbound'), parks = MAP.slots.filter(s => s.kind === 'park' && site?.area && polyDistance(site.area, s.x, s.y) === 0);
    for (const sl of parks) for (let k = -3; k <= 3; k++) {
      const [lx, ly] = left(sl.heading), x = sl.x + lx * k * 4.2, y = sl.y + ly * k * 4.2;
      if (!k || polyDistance(site.area, x, y) > 0) continue;
      if (parks.some(o => Math.hypot(o.x - x, o.y - y) < 4) || obstacles.some(o => Math.hypot(o.x - x, o.y - y) < 4)) continue;
      obstacles.push({ x, y, heading: sl.heading, front: P.tractorFront, rear: P.tractorLength - P.tractorFront, width: P.width });
    }
    for (const o of obstacles) parkedSemi(o.x, o.y, o.heading);
  }
  // A new tractor like the player's (index.html), rear axle at (x, y): chassis, cab profile, glass and six wheels.
  function parkedSemi(x, y, heading) {
    const e = heightAt(x, y), c = Math.cos(heading), s = Math.sin(heading), W = P.width / 2, F = P.tractorFront;
    const at = (a, b, h) => [x + a * c - b * s, e + h, y + a * s + b * c];
    structures.box(x + c * (F - P.tractorLength + 3.2) / 2, y + s * (F - P.tractorLength + 3.2) / 2, e + 0.55, P.tractorLength - 2.9, 1.3, 0.5, heading, COL.trim);
    const prof = [[2.6, 0.45], [F, 0.45], [F, 1.5], [F - 0.6, 2.3], [F - 1.5, 3.9], [2.6, 3.95]];
    for (const side of [-1, 1]) paint.face(prof.map(([a, h]) => at(a, side * W, h)), COL.white, -s * side, 0, c * side);
    prof.forEach(([a, h], i) => {
      const [a2, h2] = prof[(i + 1) % prof.length], na = h2 - h, nh = -(a2 - a);   // outward in the profile plane
      const set = i === 3 ? glass : paint, o = i === 3 ? 0.02 : 0;
      set.face([at(a + na * o, -W, h + nh * o), at(a2 + na * o, -W, h2 + nh * o), at(a2 + na * o, W, h2 + nh * o), at(a + na * o, W, h + nh * o)],
        COL.white, c * na, nh, s * na);
    });
    for (const side of [-1, 1]) glass.face([at(3, side * (W + 0.02), 2.35), at(4.5, side * (W + 0.02), 2.35), at(4.5, side * (W + 0.02), 3.15), at(3, side * (W + 0.02), 3.15)], COL.dark, -s * side, 0, c * side);
    for (const [a, w] of [[P.wheelbase, 0.35], [0.7, 0.6], [-0.7, 0.6]]) for (const side of [-1, 1]) {
      const [px, py, pz] = at(a, side * (W - w), 0.52);
      structures.cylinder(px, py, pz, s * side, 0, -c * side, 0.52, w, 10, COL.trim);
    }
    castShade([[F, -W], [F, W], [-P.tractorLength + F, W], [-P.tractorLength + F, -W]].map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]), 0.45, 3.95, e);
  }

  // Railway: a ballast bank with two rails, following its grade.
  MAP.railway.forEach((p, i, a) => {
    const q = a[i + 1]; if (!q) return;
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.ceil(L / 60), ux = (q[1] - p[1]) / L, uy = -(q[0] - p[0]) / L;
    for (let k = 0; k < n; k++) {
      const pt = t => [p[0] + (q[0] - p[0]) * t, railZ[i] + (railZ[i + 1] - railZ[i]) * t, p[1] + (q[1] - p[1]) * t];
      const A = pt(k / n), B = pt((k + 1) / n), off = (P0, o, h) => [P0[0] + ux * o, P0[1] + h, P0[2] + uy * o];
      for (const [o0, o1, h0, h1] of [[-3.4, -1.6, -0.2, 0.35], [-1.6, 1.6, 0.35, 0.35], [1.6, 3.4, 0.35, -0.2]])
        structures.face([off(A, o0, h0), off(A, o1, h1), off(B, o1, h1), off(B, o0, h0)], COL.ballast, 0, 1, 0);
      for (const o of [-0.72, 0.72]) for (const [o0, o1] of [[o - 0.04, o + 0.04]])
        structures.face([off(A, o0, 0.5), off(A, o1, 0.5), off(B, o1, 0.5), off(B, o0, 0.5)], COL.rail, 0, 1, 0);
    }
  });

  // Aprons: flat concrete, subdivided so a slow tone drift hides the slab texture's repeat.
  const aprons = new Batch();
  for (const ap of MAP.paved) {
    const [p0, p1, p2, p3] = ap.poly, nu = Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 12), nv = Math.ceil(Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) / 12), b = aprons.size, tone = new T.Color();
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, ax = p0[0] + (p1[0] - p0[0]) * u, ay = p0[1] + (p1[1] - p0[1]) * u, bx = p3[0] + (p2[0] - p3[0]) * u, by = p3[1] + (p2[1] - p3[1]) * u;
      const x = ax + (bx - ax) * v, y = ay + (by - ay) * v, t = 0.9 + 0.18 * fbm(x / 30, y / 30, 2);
      aprons.v(x, ap.z + 0.03, y, tone.setRGB(t, t, t * 0.98), x / CONCRETE_TILE, y / CONCRETE_TILE);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = b + j * (nu + 1) + i, c = a + nu + 1;
      pushTri(aprons.idx, aprons.pos, a, a + 1, c, 0, 1, 0); pushTri(aprons.idx, aprons.pos, a + 1, c + 1, c, 0, 1, 0);
    }
  }

  // River: water a little below its banks, over the graded channel.
  const water = new Batch();
  {
    const w = new T.Color(1, 1, 1), pts = MAP.river;
    let prev = -1;
    pts.forEach((p, i) => {
      if (!pts[i + 1]) return;
      const q = pts[i + 1], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.ceil(L / 15);
      const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 2)];
      for (let k = 0; k <= n; k++) {
        if (k === 0 && prev >= 0) continue;
        const t = k / n, x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t, z = riverZ[i] + (riverZ[i + 1] - riverZ[i]) * t - 0.5;
        const tx = (q[0] - a[0]) * (1 - t) + (c[0] - p[0]) * t, ty = (q[1] - a[1]) * (1 - t) + (c[1] - p[1]) * t, l = Math.hypot(tx, ty);
        const b = water.size;
        water.v(x + ty / l * 10, z, y - tx / l * 10, w); water.v(x - ty / l * 10, z, y + tx / l * 10, w);
        if (prev >= 0) { pushTri(water.idx, water.pos, prev, prev + 1, b, 0, 1, 0); pushTri(water.idx, water.pos, prev + 1, b + 1, b, 0, 1, 0); }
        prev = b;
      }
    });
  }

  const shadeMesh = mesh(shade.pos, shade.idx, shadeMat, { uv: shade.uv });
  shadeMesh.renderOrder = -1;   // before other transparent surfaces, right over the ground
  for (const m of [structures.build(propMat), glass.build(MATERIALS.glass), paint.build(MATERIALS.paint), marks.build(markMat),
    aprons.build(concreteMat), water.build(waterMat), shadeMesh]) if (m) scene.add(m);

  // ---- Skyline: rugged brown ranges all round, past the foothills. They follow the camera. ----
  {
    const pos = [], color = [], idx = [], c = new T.Color();
    const tones = ['#977653', '#755a41', '#56473b'].map(h => new T.Color(h));
    function range(radius, lowest, highest, segments, seed) {
      const freqs = [2, 3, 5, 7, 11, 17, 26, 39, 58], phase = freqs.map(() => rand() * 6.3), rows = [0, 0.25, 0.45, 0.6, 0.72, 0.82, 0.9, 0.96, 1];
      // Ridged sum of whole-number frequencies: periodic all round, sharp crests, rounded valleys.
      const ridge = a => { let s = 0, n = 0; freqs.forEach((k, i) => { const w = k ** -0.85; s += w * (1 - Math.abs(Math.sin(k * a / 2 + phase[i]))); n += w; }); return s / n; };
      const first = pos.length / 3, base = -0.9 * highest;
      for (let i = 0; i <= segments; i++) {
        const a = i / segments * Math.PI * 2, top = lowest + (highest - lowest) * ridge(a) ** 1.6, gully = 0.82 + 0.3 * fbm(i * 0.31, seed, 2);
        for (const f of rows) {
          const bump = f > 0 && f < 1 ? hash2(i, seed * 7 + f * 100) - 0.5 : 0;
          const y = base + (top - base) * (f + bump * 0.06), r = radius - (1 - f) * (top - base) * 1.6 + bump * 0.05 * radius;
          pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
          c.copy(tones[0]).lerp(tones[1], smoothstep(0.35, 0.75, f)).lerp(tones[2], smoothstep(0.75, 1, f) * 0.8)
            .multiplyScalar(gully * (0.72 + 0.45 * hash2(i * 3 + 1, seed + f * 50)));
          color.push(c.r, c.g, c.b);
        }
      }
      for (let i = 0; i < segments; i++) for (let j = 0; j < rows.length - 1; j++) {
        const a = first + i * rows.length + j, b = a + rows.length;
        idx.push(a, b, a + 1, b, b + 1, a + 1);   // faces the centre
      }
    }
    range(12500, 150, 700, 360, 3);
    range(15500, 300, 1100, 240, 9);
    const ring = mesh(pos, idx, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), { color });
    ring.frustumCulled = false; ring.renderOrder = 2;   // behind everything but the sky
    ring.onBeforeRender = (r, s, camera) => ring.matrixWorld.setPosition(camera.position.x, 0, camera.position.z);
    scene.add(ring);
  }

  // ---- Chunks: the detailed map near the camera ----
  const bush = (() => {   // a low, lumpy clump, darker underneath; non-indexed so each copy is a straight transform
    const g = new T.IcosahedronGeometry(0.62, 0), p = g.attributes.position, nrm = g.attributes.normal, v = new T.Vector3(), occ = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const lump = 0.72 + 0.5 * hash2(Math.round(v.x * 100), Math.round(v.y * 100) * 7 + Math.round(v.z * 100));
      v.multiplyScalar(lump).setY(v.y * 0.8 + 0.42);
      p.setXYZ(i, v.x, v.y, v.z);
      v.y -= 0.25; v.normalize(); nrm.setXYZ(i, v.x, v.y, v.z);
      occ[i] = 0.5 + 0.5 * smoothstep(0, 0.75, p.getY(i));
    }
    return { pos: p.array, nrm: nrm.array, occ };
  })();
  const rockShape = (() => { const g = new T.IcosahedronGeometry(1, 0); return { pos: g.attributes.position.array, nrm: g.attributes.normal.array, occ: new Float32Array(g.attributes.position.count).fill(1) }; })();
  const canopy = (() => {   // a cottonwood crown: a lumpy sphere, darker inside and underneath
    const g = new T.IcosahedronGeometry(1, 1), p = g.attributes.position, nrm = g.attributes.normal, v = new T.Vector3(), occ = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      v.multiplyScalar(0.8 + 0.35 * hash2(Math.round(v.x * 50) + 3, Math.round(v.y * 50) * 5 + Math.round(v.z * 50))).setY(v.y * 0.8);
      p.setXYZ(i, v.x, v.y, v.z);
      occ[i] = 0.55 + 0.45 * smoothstep(-0.8, 0.8, v.y);
      v.normalize(); nrm.setXYZ(i, v.x, v.y, v.z);
    }
    return { pos: p.array, nrm: nrm.array, occ };
  })();
  const trunk = (() => { const g = new T.CylinderGeometry(0.22, 0.4, 1, 6, 1, true).translate(0, 0.5, 0).toNonIndexed(); return { pos: g.attributes.position.array, nrm: g.attributes.normal.array, occ: new Float32Array(g.attributes.position.count).fill(1) }; })();
  const sage = ['#6f7760', '#646b55', '#7b806a', '#8a8558', '#6b5f4c'].map(C), stone = ['#6e5d4c', '#7f6f5e', '#57493d', '#8a7560'].map(C);
  const leaf = ['#6c7a3c', '#7d8842', '#5f6d35'].map(C), bark = C('#5d5246');
  const runLen = Math.hypot(SHADOW_RUN_X, SHADOW_RUN_Z), sux = SHADOW_RUN_X / runLen, suy = SHADOW_RUN_Z / runLen;

  const chunks = new Map(), active = new Set(), queue = [];
  let job = null, jobKey = -1, ci = NaN, cj = NaN, texturesStarted = false, built = 0, buildMs = 0;

  // Builds one chunk, yielding between rows and batches so a frame spends at most JOB_MS on it.
  function* chunkJob(key) {
    const i0 = key % NCX, j0 = (key - i0) / NCX, x0 = bx0 + i0 * CHUNK, y0 = by0 + j0 * CHUNK, n = CHUNK / GRID + 1, group = new T.Group();
    // Ground: heights on an (n + 2)^2 grid so normals come from neighbours, even across the chunk's edge.
    const hs = new Float32Array((n + 2) * (n + 2)), count = n * n + 4 * n;
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), uv = new Float32Array(count * 2), col = new Float32Array(count * 3);
    for (let j = -1; j <= n; j++) {
      for (let i = -1; i <= n; i++) hs[(j + 1) * (n + 2) + i + 1] = sample(x0 + i * GRID, y0 + j * GRID).h;
      if (j % 8 === 7) yield;
    }
    for (let j = 0, k = 0; j < n; j++) {
      for (let i = 0; i < n; i++, k++) {
        const x = x0 + i * GRID, y = y0 + j * GRID, c = (j + 1) * (n + 2) + i + 1;
        const dx = hs[c + 1] - hs[c - 1], dy = hs[c + n + 2] - hs[c - n - 2], l = Math.hypot(dx, 2 * GRID, dy);
        pos[k * 3] = x; pos[k * 3 + 1] = hs[c]; pos[k * 3 + 2] = y; nrm[k * 3] = -dx / l; nrm[k * 3 + 1] = 2 * GRID / l; nrm[k * 3 + 2] = -dy / l;
        uv[k * 2] = x / DESERT_TILE; uv[k * 2 + 1] = y / DESERT_TILE;
        soil(x, y, col, k * 3);
      }
      if (j % 16 === 15) yield;
    }
    // A skirt hangs 4 m below each edge, so the seam with a coarser neighbour never shows the sky.
    const idx = gridIndex(n, n), edge = [];
    for (let i = 0; i < n; i++) edge.push(i, (n - 1) * n + i, i * n, i * n + n - 1);
    edge.forEach((v, e) => {
      const k = n * n + e;
      pos.set([pos[v * 3], pos[v * 3 + 1] - 4, pos[v * 3 + 2]], k * 3); nrm.set(nrm.subarray(v * 3, v * 3 + 3), k * 3);
      uv.set(uv.subarray(v * 2, v * 2 + 2), k * 2); col.set(col.subarray(v * 3, v * 3 + 3), k * 3);
    });
    for (let s = 0; s < 4; s++) for (let i = 0; i < n - 1; i++) {
      const a = edge[i * 4 + s], b = edge[(i + 1) * 4 + s], a2 = n * n + i * 4 + s, b2 = n * n + (i + 1) * 4 + s;
      idx.push(a, b, a2, b, b2, a2, a, a2, b, b, a2, b2);   // both windings: a few triangles, no culling question
    }
    const ground = new T.BufferGeometry();
    ground.setAttribute('position', new T.BufferAttribute(pos, 3)); ground.setAttribute('normal', new T.BufferAttribute(nrm, 3));
    ground.setAttribute('uv', new T.BufferAttribute(uv, 2)); ground.setAttribute('color', new T.BufferAttribute(col, 3)); ground.setIndex(idx);
    const gm = new T.Mesh(ground, terrainMat);
    gm.receiveShadow = true; gm.renderOrder = 1;   // after nearer opaque surfaces, so depth testing skips ground under roads
    group.add(gm);
    yield;

    // Asphalt and its paint: five vertices across (gravel, edge, centre, edge, gravel) at each end of each quad.
    const quads = roadQuads.get(key);
    if (quads) {
      const asphalt = new Batch(), lines = new Batch(), eU = NOMINAL_HALF / (NOMINAL_HALF + SHOULDER), tone = new T.Color();
      for (let q = 0; q < quads.length; q += 2) {
        const rd = roads[quads[q]], k = quads[q + 1], h = rd.half, b = asphalt.size, bias = rd.cls.bias;
        // The asphalt takes every RIBBON_STRIDE-th quad (9 m); the paint keeps the 3 m steps its dashes need.
        if (k % RIBBON_STRIDE === 0) for (const s of [k, Math.min(rd.n - 1, k + RIBBON_STRIDE)]) {
          const t = 0.9 + 0.2 * fbm(s * ROAD_STEP / 45, 3.7 + quads[q] * 0.37, 3);
          tone.setRGB(t, t, t);
          for (const [o, u] of [[h + SHOULDER, 1], [h, eU], [0, 0], [-h, eU], [-h - SHOULDER, 1]])
            asphalt.v(rd.x[s] + rd.nx[s] * o, rd.z[s] + bias - (Math.abs(o) > h ? 0.02 : 0), rd.y[s] + rd.ny[s] * o, tone, u, s * ROAD_STEP / ROAD_TILE);
        }
        if (k % RIBBON_STRIDE === 0) for (let a = 0; a < 4; a++) {
          pushTri(asphalt.idx, asphalt.pos, b + a, b + a + 1, b + 5 + a, 0, 1, 0);
          pushTri(asphalt.idx, asphalt.pos, b + a + 1, b + 6 + a, b + 5 + a, 0, 1, 0);
        }
        for (const [o, w, c, dashed] of rd.lines) {
          if (dashed && k % 4) continue;
          const lb = lines.size;
          for (const s of [k, k + 1]) for (const side of [-1, 1]) {
            const oo = o + side * w / 2;
            lines.v(rd.x[s] + rd.nx[s] * oo, rd.z[s] + bias + 0.015, rd.y[s] + rd.ny[s] * oo, c);
          }
          pushTri(lines.idx, lines.pos, lb, lb + 1, lb + 2, 0, 1, 0); pushTri(lines.idx, lines.pos, lb + 1, lb + 3, lb + 2, 0, 1, 0);
        }
        if (q % 400 === 398) yield;
      }
      const am = asphalt.build(roadMat), lm = lines.build(markMat);
      if (am) group.add(am);
      if (lm) group.add(lm);
      yield;
    }

    // Props: sagebrush and rabbitbrush (denser away from roads), rocks, and cottonwoods along the river. Merged, with
    // soft shadow blobs stretched away from the sun.
    const prop = { pos: [], nrm: [], col: [] }, blobs = { pos: [], uv: [], idx: [] }, rnd = xorshift(key * 7919 + 17);
    const place = (shape, x, y, e, sx, sy, sz, turn, c) => {
      const cs = Math.cos(turn), sn = Math.sin(turn), p = shape.pos, nr = shape.nrm;
      for (let v = 0; v < p.length; v += 3) {
        const lx = p[v] * sx, ly = p[v + 1] * sy, lz = p[v + 2] * sz, o = shape.occ[v / 3];
        prop.pos.push(x + lx * cs - lz * sn, e + ly, y + lx * sn + lz * cs);
        prop.nrm.push(nr[v] * cs - nr[v + 2] * sn, nr[v + 1], nr[v] * sn + nr[v + 2] * cs);
        prop.col.push(c.r * o, c.g * o, c.b * o);
      }
    };
    const blob = (x, y, r, h) => {
      const run = h * runLen, half = r * 0.95 + run * 0.45, cx = x + sux * run * 0.45, cy = y + suy * run * 0.45, base = blobs.pos.length / 3;
      for (const [a, b, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [-1, 1, 0, 1], [1, 1, 1, 1]]) {
        const sx = cx + sux * a * half - suy * b * r * 0.9, sy = cy + suy * a * half + sux * b * r * 0.9;
        blobs.pos.push(sx, sample(sx, sy).h + 0.06, sy); blobs.uv.push(u, v);
      }
      pushTri(blobs.idx, blobs.pos, base, base + 1, base + 2, 0, 1, 0); pushTri(blobs.idx, blobs.pos, base + 1, base + 3, base + 2, 0, 1, 0);
    };
    for (let y = y0, row = 0; y < y0 + CHUNK; y += VEG_CELL, row++) {
      for (let x = x0; x < x0 + CHUNK; x += VEG_CELL) {
        const px = x + rnd() * VEG_CELL, py = y + rnd() * VEG_CELL, g = sample(px, py), c = g.clear, river = g.river, e = g.h, roll = rnd();
        if (c < VEG_CLEAR || river < 11) continue;
        if (river < 36 && c > 8 && roll < 0.18) {   // cottonwoods on the banks
          const h = 9 + 7 * rnd(), r = h * (0.3 + 0.08 * rnd()), turn = rnd() * 6.3;
          place(trunk, px, py, e - 0.3, 1, h * 0.55, 1, turn, bark);
          place(canopy, px, py, e + h * 0.62, r, r * 0.85, r, turn, leaf[Math.floor(rnd() * leaf.length)]);
          blob(px, py, r * 0.8, h);
        } else if (roll < (0.08 + 0.4 * smoothstep(VEG_CLEAR, 140, c) + (river < 60 ? 0.12 : 0)) * smoothstep(0.3, 0.62, fbm(px / 90, py / 90, 2))) {
          const r = 0.55 + 0.75 * rnd(), h = r * (0.7 + 0.45 * rnd());
          place(bush, px, py, e - 0.12 * h, r, h, r * (0.8 + 0.4 * rnd()), rnd() * 6.3, sage[Math.floor(rnd() * sage.length)]);
          blob(px, py, r, h * 0.88);
        } else if (c >= VEG_CLEAR + 1 && rnd() < 0.05 + 0.1 * smoothstep(40, 250, c)) {
          const r = 0.25 + 1.1 * rnd() ** 3 * (0.5 + smoothstep(30, 200, c));
          place(rockShape, px, py, e - 0.35 * r * 0.6, r, r * (0.45 + 0.3 * rnd()), r, rnd() * 6.3, stone[Math.floor(rnd() * stone.length)]);
        }
      }
      if (row % 6 === 5) yield;
    }
    if (prop.pos.length) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(prop.pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(prop.nrm, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(prop.col, 3));
      const m = new T.Mesh(g, propMat);
      m.receiveShadow = true; group.add(m);
    }
    if (blobs.idx.length) { const m = mesh(blobs.pos, blobs.idx, shadeMat, { uv: blobs.uv }); m.renderOrder = -1; group.add(m); }
    group.visible = false;
    scene.add(group);
    return group;
  }

  function runJob(budgetMs) {
    const t = performance.now();
    while (job) {
      const r = job.next();
      if (r.done) {
        chunks.set(jobKey, r.value); built++; job = null;
        buildMs += performance.now() - t;
        refresh();
        break;
      }
      if (performance.now() - t > budgetMs) { buildMs += performance.now() - t; return; }
    }
  }
  function startNext() {
    while (!job && queue.length) {
      const k = queue.shift();
      if (!chunks.has(k)) { job = chunkJob(k); jobKey = k; }
    }
  }
  // Chunks within NEAR of the camera's chunk are drawn in detail; those within PREFETCH are built ahead; past KEEP
  // they are freed.
  function plan() {
    queue.length = 0;
    for (let r = 0; r <= PREFETCH; r++) for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || i < 0 || j < 0 || i >= NCX || j >= NCY) continue;
      const k = j * NCX + i;
      if (!chunks.has(k) && k !== jobKey) queue.push(k);
    }
    for (const [k, g] of chunks) {
      const i = k % NCX, j = (k - i) / NCX;
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) > KEEP) {
        scene.remove(g); g.traverse(o => o.geometry?.dispose()); chunks.delete(k);
      }
    }
    refresh();
  }
  function refresh() {
    let changed = false;
    for (const [k, g] of chunks) {
      const i = k % NCX, j = (k - i) / NCX, on = Math.max(Math.abs(i - ci), Math.abs(j - cj)) <= NEAR;
      g.visible = on;
      if (on !== active.has(k)) { changed = true; if (on) active.add(k); else active.delete(k); }
    }
    for (const k of active) if (!chunks.has(k)) { active.delete(k); changed = true; }
    if (changed) { farTerrain.exclude(active); farRoads.exclude(active); }
  }
  // budgetMs: how long this frame may spend building; a probe passes Infinity to settle the streaming at once.
  function update(p, budgetMs = JOB_MS) {
    if (!texturesStarted) { texturesStarted = true; idle(paintNext); }
    const i = Math.floor((p.x - bx0) / CHUNK), j = Math.floor((p.z - by0) / CHUNK);
    if (i !== ci || j !== cj) { ci = i; cj = j; plan(); }
    for (;;) { startNext(); if (!job) break; runJob(budgetMs); if (budgetMs !== Infinity) break; }
  }

  // The start chunk is built now, so the first frame already stands on detailed ground; its neighbours stream in over
  // the next frames, behind the start sheet.
  ci = Math.floor((start[0] - bx0) / CHUNK); cj = Math.floor((start[1] - by0) / CHUNK);
  plan(); startNext(); runJob(Infinity);
  performance.measure('world:build', { start: t2, detail: { shadowType: renderer.shadowMap.type, shadowMap: tier.shadow, chunks: built, chunkMs: buildMs } });

  // ---- Sun shadow box on the rig ----
  const box = new T.Box3(), centre = new T.Vector3(), size = new T.Vector3(), cam = sun.shadow.camera;
  const lightX = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), SUN_DIR).normalize(), lightY = new T.Vector3().crossVectors(SUN_DIR, lightX);
  // Covers both objects (the tractor and its trailer, coupled or not). The box grows in steps and its centre snaps to
  // whole shadow texels, so shadow edges hold still as the rig moves. Allocation-free: it runs every frame.
  function follow(a, b) {
    box.setFromObject(a).expandByObject(b).getCenter(centre);
    const half = Math.max(SHADOW_MIN_HALF, Math.ceil((box.getSize(size).length() / 2 + SHADOW_MARGIN) / SHADOW_STEP) * SHADOW_STEP);
    if (cam.right !== half) {
      cam.left = cam.bottom = -half; cam.right = cam.top = half;
      cam.near = SHADOW_DISTANCE - half - 10; cam.far = SHADOW_DISTANCE + half + 10;
      cam.updateProjectionMatrix();
    }
    const texel = 2 * half / tier.shadow, u = centre.dot(lightX), v = centre.dot(lightY);
    centre.addScaledVector(lightX, Math.round(u / texel) * texel - u).addScaledVector(lightY, Math.round(v / texel) * texel - v);
    sun.target.position.copy(centre);
    sun.position.copy(centre).addScaledVector(SUN_DIR, SHADOW_DISTANCE);
  }
  return { materials: MATERIALS, follow, update, heightAt, far: VIEW_FAR, obstacles, stats: () => ({ chunks: chunks.size, active: active.size, built, buildMs, queued: queue.length + (job ? 1 : 0) }) };
}

// Road class: one-way carriageways (ids ending -eb, -wb, -nb, -sb, ...) and ramps get lane paint; the surface bias
// layers overlapping ribbons (highway over ramp over street over yard road) so junctions do not flicker.
function roadClass(r) {
  const ramp = /ramp/i.test(r.name), divided = /-(n|s|e|w|nw|ne|sw|se)b(-\d+)?$/.test(r.id), yard = r.name === 'Yard road';
  const highway = !ramp && (r.name === 'I-80' || r.name === 'USA Parkway');
  return { ramp, yard, oneWay: ramp || divided, bias: highway ? 0.09 : ramp ? 0.075 : yard ? 0.045 : 0.06 };
}
// Painted lines as [offset left of centre, width, colour, dashed]. One-way: a yellow left edge, white right edge and
// dashed white lanes (3 m dashes every 12 m). Two-way streets: a double yellow centre and white edges. Yard roads: none.
const LINE_WHITE = new T.Color('#dcdad2'), LINE_YELLOW = new T.Color('#d8a93c');
function roadLines(r, cls) {
  const h = r.width / 2, out = [];
  if (cls.yard) return out;
  if (cls.oneWay) {
    const lanes = Math.max(1, Math.min(3, Math.floor((r.width - 1) / LANE))), inner = clamp((r.width - lanes * LANE) / 3, 0.3, 1.2), l = h - inner;
    out.push([l, LINE, LINE_YELLOW, false], [l - lanes * LANE, LINE, LINE_WHITE, false]);
    for (let k = 1; k < lanes; k++) out.push([l - k * LANE, LINE, LINE_WHITE, true]);
  } else if (r.width >= 7) {
    out.push([0.15, 0.12, LINE_YELLOW, false], [-0.15, 0.12, LINE_YELLOW, false], [h - 0.3, LINE, LINE_WHITE, false], [-(h - 0.3), LINE, LINE_WHITE, false]);
  }
  return out;
}

// Andrew's monotone chain: convex hull of [[x, y]] points.
function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length > 1 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length > 1 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
