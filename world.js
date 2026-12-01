// The world's look: sky, sun, haze, desert terrain, road and paint, concrete yards, buildings, fences, parked
// trailers, scrub and rocks, and the PBR materials the player's rig shares. It is built once from Sim.WORLD, so the
// world keeps one definition. index.html keeps input, the sim loop, cameras, HUD, audio and the player's rig.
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
const FOG_NEAR = 40, FOG_FAR = 6000;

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
const FLAT_REACH = 25, RELIEF_RAMP = 110;  // m: ground keeps the sim's elevation near roads, yards and structures
const TERRAIN_STEP = 14, TERRAIN_REACH = 1700, PLAY_MARGIN = 60;
const BUILDING_HEIGHT = 9, BERM_HEIGHT = 1.6, FENCE_HEIGHT = 2.2, POST_SPACING = 3;
const VEG_REACH = 260, VEG_CELL = 11, VEG_CHUNK = 420, VEG_CLEAR = 4;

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
function asphalt(size, rand, half) {
  const n = size >> 3, mottle = tileNoise(n, 6, 3, rand), wear = tileNoise(n, 12, 2, rand);
  const across = (half + SHOULDER) / size, along = ROAD_TILE / size, laneCentre = (half - EDGE_INSET) / 2, edgeAt = half - EDGE_INSET;
  const track = new Float32Array(size), oil = new Float32Array(size), yellow = new Float32Array(size),
    white = new Float32Array(size), dust = new Float32Array(size), gravel = new Float32Array(size), dirt = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const m = (x + 0.5) * across, lane = Math.abs(m - laneCentre);
    track[x] = Math.exp(-(((lane - 0.95) / 0.32) ** 2));        // both wheel paths, 1.9 m apart
    oil[x] = 0.07 * Math.exp(-((lane / 0.4) ** 2));
    yellow[x] = clamp((CENTRE_LINE - m) / across + 0.5, 0, 1);  // antialiased paint coverage
    white[x] = clamp((EDGE_LINE - Math.abs(m - edgeAt)) / across + 0.5, 0, 1);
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
// Collects transformed parts, then merges them into one draw per material.
class Parts {
  constructor() { this.list = []; }
  add(g, matrix, color) {
    g.applyMatrix4(matrix);
    if (color) {
      const c = new T.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.toArray(a, i * 3);
      g.setAttribute('color', new T.BufferAttribute(a, 3));
    }
    this.list.push(g);
    return g;
  }
  box(w, h, d, x, y, z, color) { return this.add(new T.BoxGeometry(w, h, d), new T.Matrix4().makeTranslation(x, y + h / 2, z), color); }
  build(material) {
    const m = new T.Mesh(mergeGeometries(this.list), material);
    for (const p of this.list) p.dispose();
    m.receiveShadow = true;
    return m;
  }
}

// ---------- World ----------
// tier: { touch, shadow } from index.html. Returns the shared materials and follow(tractor, trailer), which keeps the
// sun's shadow box on the player's rig each frame.
export function buildWorld(scene, renderer, tier) {
  const t0 = performance.now();
  const { WORLD, PARAMS: P } = globalThis.Sim, elev = (x, y) => Sim.elevation(WORLD, x, y);
  const rand = xorshift(20260528);
  const texSize = tier.touch ? 512 : 1024, anisotropy = Math.min(tier.touch ? 2 : 8, renderer.capabilities.getMaxAnisotropy());

  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.type = tier.touch ? T.PCFShadowMap : T.PCFSoftShadowMap;

  // Textures first: they are most of the boot's CPU cost.
  const road = WORLD.roads[0], roadHalf = road.width / 2;
  const tex = canvas => {
    const t = new T.CanvasTexture(canvas);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = anisotropy; t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const asphaltTex = tex(asphalt(texSize, rand, roadHalf)), concreteTex = tex(concrete(texSize, rand)), desertTex = tex(desert(texSize, rand));
  const blobTex = blob();
  // Boot cost, as User Timing entries ('world:*'): performance.getEntriesByType('measure') reads them; nothing is shown.
  performance.measure('world:textures', { start: t0, detail: { size: texSize, anisotropy } });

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

  // ---- Clearance: metres from (x, y) to the nearest road edge, yard or structure; 0 on them ----
  const segs = [], rects = [];
  for (const r of WORLD.roads) r.pts.forEach((p, i, a) => { if (a[i + 1]) segs.push(p[0], p[1], a[i + 1][0], a[i + 1][1], r.width / 2); });
  for (const r of [...WORLD.paved, ...WORLD.boxes]) rects.push(r[0][0], r[0][1], r[2][0], r[2][1]);
  let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;   // extent of everything drivable or built
  for (let i = 0; i < rects.length; i += 4) { ex0 = Math.min(ex0, rects[i]); ey0 = Math.min(ey0, rects[i + 1]); ex1 = Math.max(ex1, rects[i + 2]); ey1 = Math.max(ey1, rects[i + 3]); }
  for (let i = 0; i < segs.length; i += 5) { ex0 = Math.min(ex0, segs[i], segs[i + 2]); ey0 = Math.min(ey0, segs[i + 1], segs[i + 3]); ex1 = Math.max(ex1, segs[i], segs[i + 2]); ey1 = Math.max(ey1, segs[i + 1], segs[i + 3]); }
  function clearance(x, y, beyond = Infinity) {
    // Far outside everything, the distance to the extent is enough.
    const out = Math.sqrt(Math.max(ex0 - x, 0, x - ex1) ** 2 + Math.max(ey0 - y, 0, y - ey1) ** 2);
    if (out > beyond) return out;
    let d2 = Infinity;
    for (let i = 0; i < rects.length; i += 4) {
      const dx = Math.max(rects[i] - x, 0, x - rects[i + 2]), dy = Math.max(rects[i + 1] - y, 0, y - rects[i + 3]);
      d2 = Math.min(d2, dx * dx + dy * dy);
    }
    let d = Math.sqrt(d2);
    for (let i = 0; i < segs.length; i += 5) {
      const x0 = segs[i], y0 = segs[i + 1], dx = segs[i + 2] - x0, dy = segs[i + 3] - y0;
      const t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy), 0, 1), px = x - x0 - t * dx, py = y - y0 - t * dy;
      d = Math.min(d, Math.sqrt(px * px + py * py) - segs[i + 4]);
    }
    return Math.max(0, d);
  }

  // ---- Terrain: the sim's grade near anything drivable, rolling desert beyond, foothills past the bounds ----
  const [bx0, by0, bx1, by1] = WORLD.bounds;
  function axis(lo, hi, breaks) {
    const a = [];
    for (let v = lo - PLAY_MARGIN; v <= hi + PLAY_MARGIN; v += TERRAIN_STEP) a.push(v);
    for (let s = TERRAIN_STEP, v = a[0]; v > lo - TERRAIN_REACH; s *= 1.16) a.unshift(v -= s);
    for (let s = TERRAIN_STEP, v = a.at(-1); v < hi + TERRAIN_REACH; s *= 1.16) a.push(v += s);
    // Exact lines at the grade breaks, so the ground bends where the road does.
    return [...new Set([...a, ...breaks])].sort((p, q) => p - q);
  }
  const xs = axis(bx0, bx1, []), ys = axis(by0, by1, WORLD.climb ? [WORLD.climb.y0, WORLD.climb.y1] : []);
  const heights = new Float32Array(xs.length * ys.length);
  const terrainMat = new T.MeshStandardMaterial({ map: desertTex, vertexColors: true, roughness: 0.96 });
  {
    const count = xs.length * ys.length, pos = new Float32Array(count * 3), uv = new Float32Array(count * 2), color = new Float32Array(count * 3);
    const ramp = FLAT_REACH + RELIEF_RAMP;
    for (let j = 0, k = 0; j < ys.length; j++) {
      for (let i = 0; i < xs.length; i++, k++) {
        const x = xs[i], y = ys[j];
        const outside = Math.sqrt(Math.max(bx0 - x, 0, x - bx1) ** 2 + Math.max(by0 - y, 0, y - by1) ** 2);
        const amp = 3 + 70 * smoothstep(80, 1100, outside);
        const h = elev(x, y) + amp * (fbm(x / 420, y / 420, 4) * 2 - 0.75) * smoothstep(FLAT_REACH, ramp, clearance(x, y, ramp));
        heights[k] = h; pos.set([x, h, y], k * 3); uv.set([x / DESERT_TILE, y / DESERT_TILE], k * 2);
        // Soil patches at 60-300 m: pale caliche, ochre, and darker varnished gravel.
        const pale = smoothstep(0.55, 0.75, fbm(x / 260 + 40, y / 260, 3)), b = fbm(x / 90 - 30, y / 90, 3);
        const ochre = smoothstep(0.5, 0.72, b) * 0.8, dark = smoothstep(0.45, 0.25, b) * 0.8;
        color.set([(1 + 0.14 * pale) * (1 + 0.06 * ochre) * (1 - 0.26 * dark), (1 + 0.1 * pale) * (1 - 0.1 * ochre) * (1 - 0.27 * dark),
          (1 + 0.04 * pale) * (1 - 0.25 * ochre) * (1 - 0.28 * dark)], k * 3);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    g.setAttribute('color', new T.BufferAttribute(color, 3));
    g.setIndex(gridIndex(xs.length, ys.length)); g.computeVertexNormals();
    const ground = new T.Mesh(g, terrainMat);
    // Drawn after the nearer opaque surfaces, so depth testing skips the ground hidden under roads, yards and the rig.
    ground.receiveShadow = true; ground.renderOrder = 1;
    scene.add(ground);
  }
  // Ground height exactly as the terrain mesh interpolates it, for anything set on it.
  const find = (a, v) => { let lo = 0, hi = a.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= v) lo = m; else hi = m - 1; } return lo; };
  function groundAt(x, y) {
    const i = find(xs, x), j = find(ys, y), fx = (x - xs[i]) / (xs[i + 1] - xs[i]), fy = (y - ys[j]) / (ys[j + 1] - ys[j]);
    const n = xs.length, ha = heights[j * n + i], hb = heights[j * n + i + 1], hc = heights[(j + 1) * n + i], hd = heights[(j + 1) * n + i + 1];
    return fx + fy <= 1 ? ha + (hb - ha) * fx + (hc - ha) * fy : hd + (hc - hd) * (1 - fx) + (hb - hd) * (1 - fy);
  }

  // ---- Road: centreline every 2 m so it hugs the grade breaks; normals averaged over 32 m to round the corners ----
  const path = [];
  road.pts.forEach((p, i, a) => {
    const q = a[i + 1]; if (!q) return;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let d = 0; d < len; d += 2) path.push([p[0] + (q[0] - p[0]) * d / len, p[1] + (q[1] - p[1]) * d / len]);
  });
  path.push([...road.pts.at(-1)]);
  path.forEach((p, i, a) => {
    const [ax, ay] = a[Math.max(0, i - 8)], [qx, qy] = a[Math.min(a.length - 1, i + 8)], l = Math.hypot(qx - ax, qy - ay);
    p.push((qy - ay) / l, (ax - qx) / l);
  });
  {
    // The asphalt stops at the concrete: keep samples off the yards, plus one inside so the two surfaces meet.
    const inPaved = (x, y) => WORLD.paved.some(r => x >= r[0][0] && x <= r[2][0] && y >= r[0][1] && y <= r[2][1]);
    const keep = path.filter((p, i, a) => !inPaved(p[0], p[1]) || (a[i - 1] && !inPaved(...a[i - 1])) || (a[i + 1] && !inPaved(...a[i + 1])));
    const pos = [], uv = [], color = [];
    let dist = 0;
    keep.forEach(([x, y, nx, ny], i) => {
      if (i) dist += Math.hypot(x - keep[i - 1][0], y - keep[i - 1][1]);
      // Older and newer stretches every few tens of metres break up the texture's repeat.
      const tone = 0.9 + 0.2 * fbm(dist / 45, 3.7, 3);
      for (const o of [-roadHalf - SHOULDER, 0, roadHalf + SHOULDER]) {
        const px = x + nx * o, py = y + ny * o;
        pos.push(px, elev(px, py) + 0.03, py); uv.push(Math.abs(o) / (roadHalf + SHOULDER), dist / ROAD_TILE); color.push(tone, tone, tone);
      }
    });
    // Rows that would bridge a gap (where the road crosses a yard) are skipped.
    const idx = gridIndex(3, keep.length, (i, j) => Math.hypot(keep[j + 1][0] - keep[j][0], keep[j + 1][1] - keep[j][1]) > 3);
    const m = mesh(pos, idx, new T.MeshStandardMaterial({ map: asphaltTex, vertexColors: true,
      roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { uv, color });
    m.receiveShadow = true;
    scene.add(m);
  }

  // ---- Concrete yards, with slow tone drift so the slab tiling does not repeat visibly ----
  {
    const pos = [], uv = [], color = [], idx = [];
    for (const r of WORLD.paved) {
      const [x0, y0] = r[0], [x1, y1] = r[2], nx = Math.ceil((x1 - x0) / 10) + 1, ny = Math.ceil((y1 - y0) / 10) + 1, base = pos.length / 3;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = x0 + (x1 - x0) * i / (nx - 1), y = y0 + (y1 - y0) * j / (ny - 1), tone = 0.9 + 0.18 * fbm(x / 30, y / 30, 2);
          pos.push(x, elev(x, y) + 0.02, y); uv.push(x / CONCRETE_TILE, y / CONCRETE_TILE); color.push(tone, tone, tone * 0.98);
        }
      }
      for (const k of gridIndex(nx, ny)) idx.push(base + k);
    }
    const m = mesh(pos, idx, new T.MeshStandardMaterial({ map: concreteTex, vertexColors: true,
      roughness: 0.84, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), { uv, color });
    m.receiveShadow = true;
    scene.add(m);
  }

  // ---- Structures: buildings, berms with fences, parked trailers, dock doors and bay markings ----
  const structures = new Parts(), glass = new Parts(), paint = new Parts(), trim = new Parts(), berms = new Parts(), markings = new Parts();
  const fencePanels = [], shade = { pos: [], uv: [], idx: [] };
  // Adds a triangle to the shadow overlay wound to face up.
  function shadeTri(a, b, c) {
    const p = shade.pos, ux = p[b * 3] - p[a * 3], uz = p[b * 3 + 2] - p[a * 3 + 2], vx = p[c * 3] - p[a * 3], vz = p[c * 3 + 2] - p[a * 3 + 2];
    shade.idx.push(a, ...(uz * vx - ux * vz > 0 ? [b, c] : [c, b]));
  }
  // Exact shadow of a prism standing from h0 to h1 over a footprint on flat ground: the hull of its two ends cast
  // along the sun, laid just above the ground. It samples the blob's solid centre.
  function castShade(corners, h0, h1, ground) {
    const pts = [];
    for (const [x, y] of corners) for (const h of [h0, h1]) pts.push([x + SHADOW_RUN_X * h, y + SHADOW_RUN_Z * h]);
    const hull = convexHull(pts), base = shade.pos.length / 3;
    for (const [x, y] of hull) { shade.pos.push(x, ground + 0.04, y); shade.uv.push(0.5, 0.5); }
    for (let i = 1; i < hull.length - 1; i++) shadeTri(base, base + i, base + i + 1);
  }
  const corners = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

  // White industrial buildings with a red band, a plinth, a ribbon of windows and roll-up doors on the long sides.
  function building(x0, y0, x1, y1) {
    const w = x1 - x0, d = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, e = elev(cx, cy), H = BUILDING_HEIGHT;
    const body = structures.box(w, H, d, cx, e, cy, PALETTE.wall), roof = new T.Color(PALETTE.roof);
    for (let i = 0; i < body.attributes.color.count; i++) if (body.attributes.normal.getY(i) > 0.5) roof.toArray(body.attributes.color.array, i * 3);
    structures.box(w + 0.06, 0.9, d + 0.06, cx, e + H - 2.3, cy, PALETTE.stripe);
    structures.box(w + 0.04, 0.6, d + 0.04, cx, e, cy, PALETTE.plinth);
    // Along the two long faces: window panels and doors, a few centimetres proud of the wall.
    const alongX = w >= d, len = alongX ? w : d;
    const at = (s, side) => alongX ? [cx + s, cy + side * (d / 2 + 0.04)] : [cx + side * (w / 2 + 0.04), cy + s];
    for (const side of [-1, 1]) {
      for (let s = -len / 2 + 4.6; s < len / 2 - 2.4; s += 4.2) {
        const [gx, gy] = at(s, side);
        glass.box(alongX ? 3.2 : 0.04, 1.3, alongX ? 0.04 : 3.2, gx, e + 3.4, gy);
      }
      for (const s of [-len * 0.28, len * 0.18]) {
        const [gx, gy] = at(s, side);
        structures.box(alongX ? 4.2 : 0.05, 4.4, alongX ? 0.05 : 4.2, gx, e, gy, PALETTE.door);
      }
    }
    castShade(corners(x0, y0, x1, y1), 0, H, e);
    // The roof, which fills the top-down docking view: a parapet, milky skylight strips and a few air handlers.
    const across = alongX ? d : w, top = e + H;
    for (const side of [-1, 1]) {
      structures.box(alongX ? w : 0.3, 0.6, alongX ? 0.3 : d, alongX ? cx : cx + side * (w / 2 - 0.15), top, alongX ? cy + side * (d / 2 - 0.15) : cy, PALETTE.wall);
      structures.box(alongX ? 0.3 : w, 0.6, alongX ? d : 0.3, alongX ? cx + side * (w / 2 - 0.15) : cx, top, alongX ? cy : cy + side * (d / 2 - 0.15), PALETTE.wall);
    }
    for (let s = -len / 2 + 6; s < len / 2 - 4; s += 7.5) {
      structures.box(alongX ? 1.4 : across * 0.6, 0.25, alongX ? across * 0.6 : 1.4, alongX ? cx + s : cx, top, alongX ? cy : cy + s, PALETTE.skylight);
    }
    for (let k = 0, units = Math.max(2, Math.round(len / 35)); k < units; k++) {
      const s = (k + 0.5) / units * len - len / 2 + 3.7, o = across * 0.3 * (k % 2 ? 1 : -1);
      const [ux, uy] = alongX ? [cx + s, cy + o] : [cx + o, cy + s];
      structures.box(2.6, 1.5, 1.8, ux, top, uy, PALETTE.door);
      castShade(corners(ux - 1.3, uy - 0.9, ux + 1.3, uy + 0.9), 0, 1.5, top);
    }
  }
  // Fence lines are deep collision boxes; each becomes a low gravel berm across its footprint with a chain-link
  // fence along its crest, so the truck stops where the berm starts.
  function berm(x0, y0, x1, y1) {
    const w = x1 - x0, d = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, e = elev(cx, cy);
    const inset = Math.min(1.8, 0.3 * Math.min(w, d));
    const g = new T.BoxGeometry(w, BERM_HEIGHT, d), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) { p.setX(i, p.getX(i) - Math.sign(p.getX(i)) * inset); p.setZ(i, p.getZ(i) - Math.sign(p.getZ(i)) * inset); }
    }
    g.translate(cx, e + BERM_HEIGHT / 2 - 0.05, cy).computeVertexNormals();
    const uvs = g.attributes.uv, colors = new Float32Array(p.count * 3).fill(0.9);
    for (let i = 0; i < p.count; i++) uvs.setXY(i, p.getX(i) / DESERT_TILE, p.getZ(i) / DESERT_TILE);
    g.setAttribute('color', new T.BufferAttribute(colors, 3));
    berms.list.push(g);
    const alongX = w >= d, len = alongX ? w : d, top = e + BERM_HEIGHT - 0.05, posts = Math.max(1, Math.round((len - 0.6) / POST_SPACING));
    for (let k = 0; k <= posts; k++) {
      const s = -len / 2 + 0.3 + (len - 0.6) * k / posts;
      structures.box(0.07, FENCE_HEIGHT, 0.07, alongX ? cx + s : cx, top, alongX ? cy : cy + s, PALETTE.post);
    }
    structures.box(alongX ? len - 0.6 : 0.05, 0.05, alongX ? 0.05 : len - 0.6, cx, top + FENCE_HEIGHT - 0.05, cy, PALETTE.post);
    fencePanels.push([alongX ? x0 + 0.3 : cx, alongX ? cy : y0 + 0.3, alongX ? x1 - 0.3 : cx, alongX ? cy : y1 - 0.3, top]);
    castShade(corners(x0 + inset, y0 + inset, x1 - inset, y1 - inset), 0, BERM_HEIGHT, e);
  }
  // A parked dry van like the player's (index.html makeTrailer), kingpin at (x, y), merged into the static draws.
  function parkedTrailer(x, y, heading) {
    const e = elev(x, y), m = new T.Matrix4().makeRotationY(-heading).setPosition(x, e, y), L = P.trailerLength, mid = P.kingpinToFront - L / 2;
    const part = (set, geo, lx, ly, lz, color) => set.add(geo, new T.Matrix4().makeTranslation(lx, ly, lz).premultiply(m), color);
    part(paint, new T.BoxGeometry(L, 2.9, P.width), mid, 1.25 + 1.45, 0);
    part(trim, new T.BoxGeometry(3, 0.5, 1.3), -P.kingpinToAxle, 1, 0);
    for (const ax of [-0.65, 0.65]) for (const side of [-1, 1]) {
      part(trim, new T.CylinderGeometry(0.52, 0.52, 0.6, 16).rotateX(Math.PI / 2), ax - P.kingpinToAxle, 0.52, side * (P.width / 2 - 0.3));
    }
    for (const z of [-0.9, 0.9]) part(trim, new T.BoxGeometry(0.15, 1.25, 0.15), -2.8, 0.625, z);
    part(structures, new T.BoxGeometry(0.06, 0.25, 2.2), mid - L / 2, 1.475, 0, PALETTE.lamp);
    const c = Math.cos(heading), s = Math.sin(heading), front = P.kingpinToFront, back = front - L, hw = P.width / 2;
    castShade([[front, -hw], [front, hw], [back, hw], [back, -hw]].map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]), 1.25, 4.15, e);
  }
  for (const r of WORLD.boxes) {
    const [x0, y0] = r[0], [x1, y1] = r[2], w = x1 - x0, d = y1 - y0;
    if (Math.abs(Math.max(w, d) - P.trailerLength) < 0.1) {   // parked trailers, nose away from the dock
      if (w > d) parkedTrailer(x1 - P.kingpinToFront, (y0 + y1) / 2, 0);
      else parkedTrailer((x0 + x1) / 2, y1 - P.kingpinToFront, Math.PI / 2);
    } else if (Math.min(w, d) <= 12) berm(x0, y0, x1, y1);
    else building(x0, y0, x1, y1);
  }
  // Dock bays: the target bay is green (door and floor); every bay has white guide lines, a black seal and bumpers.
  for (const bx of WORLD.bays) {
    const d = WORLD.dock, e = elev(bx, d.y), target = bx === d.x;
    structures.box(3.6, 3.4, 0.25, bx, e + 1, d.y + 0.02, PALETTE.seal);
    structures.box(3.2, 3, 0.3, bx, e + 1.2, d.y + 0.05, target ? PALETTE.green : PALETTE.door);
    for (const side of [-1, 1]) structures.box(0.35, 0.45, 0.25, bx + side * 1.3, e + 1.05, d.y + 0.25, PALETTE.seal);
    if (target) markings.box(4.4, 0.01, 18, bx, e + 0.03, d.y + 9, PALETTE.green);
    for (const side of [-1, 1]) markings.box(0.12, 0.01, 18, bx + side * 2.3, e + 0.03, d.y + 9, PALETTE.line);
  }
  scene.add(structures.build(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 })), glass.build(MATERIALS.glass), berms.build(terrainMat));
  if (paint.list.length) scene.add(paint.build(MATERIALS.paint), trim.build(MATERIALS.trim));
  if (markings.list.length) scene.add(markings.build(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.6,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })));
  if (fencePanels.length) {
    // Chain-link reads as a faint grey veil at these distances. Each panel faces both ways as two quads. Unlit, like
    // the shadow overlay, so the two share one shader program.
    const pos = [], uv = [], idx = [];
    for (const [x0, y0, x1, y1, h] of fencePanels) {
      const b = pos.length / 3;
      pos.push(x0, h, y0, x1, h, y1, x0, h + FENCE_HEIGHT - 0.05, y0, x1, h + FENCE_HEIGHT - 0.05, y1); uv.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
      idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3, b, b + 2, b + 1, b + 2, b + 3, b + 1);
    }
    scene.add(mesh(pos, idx, new T.MeshBasicMaterial({ color: '#6f7377', alphaMap: blobTex, transparent: true, opacity: 0.3, depthWrite: false }), { uv }));
  }

  // ---- Scrub and rocks: sparse sagebrush and rabbitbrush, denser away from the road, none on anything drivable ----
  let bushCount = 0, rockCount = 0;
  {
    // A low, lumpy clump: each corner of an icosahedron pushed in or out, darker underneath, with normals from its
    // middle so the canopy shades softly rather than in facets. Instances turn and stretch it, so one shape is enough.
    const bush = new T.IcosahedronGeometry(0.62, 0), p = bush.attributes.position, nrm = bush.attributes.normal, v = new T.Vector3();
    const occlusion = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const lump = 0.72 + 0.5 * hash2(Math.round(v.x * 100), Math.round(v.y * 100) * 7 + Math.round(v.z * 100));
      v.multiplyScalar(lump).setY(v.y * 0.8 + 0.42);
      p.setXYZ(i, v.x, v.y, v.z);
      v.y -= 0.25; v.normalize(); nrm.setXYZ(i, v.x, v.y, v.z);
      occlusion.fill(0.5 + 0.5 * smoothstep(0, 0.75, p.getY(i)), i * 3, i * 3 + 3);   // darker underneath
    }
    bush.setAttribute('color', new T.BufferAttribute(occlusion, 3));
    const rock = new T.IcosahedronGeometry(1, 0);
    rock.setAttribute('color', new T.BufferAttribute(new Float32Array(rock.attributes.position.count * 3).fill(1), 3));
    const bushMat = new T.MeshStandardMaterial({ roughness: 0.95, vertexColors: true }), rockMat = new T.MeshStandardMaterial({ roughness: 0.88, vertexColors: true });
    const sage = ['#6f7760', '#646b55', '#7b806a', '#8a8558', '#6b5f4c'].map(c => new T.Color(c));
    const stone = ['#6e5d4c', '#7f6f5e', '#57493d', '#8a7560'].map(c => new T.Color(c));   // desert varnish
    const chunks = new Map(), rocks = [];
    for (let y = ey0 - VEG_REACH; y < ey1 + VEG_REACH; y += VEG_CELL) {
      for (let x = ex0 - VEG_REACH; x < ex1 + VEG_REACH; x += VEG_CELL) {
        const px = x + rand() * VEG_CELL, py = y + rand() * VEG_CELL, c = clearance(px, py, VEG_REACH);
        if (c < VEG_CLEAR || c > VEG_REACH) continue;
        if (rand() < (0.12 + 0.6 * smoothstep(VEG_CLEAR, 140, c)) * smoothstep(0.28, 0.62, fbm(px / 90, py / 90, 2))) {
          const key = `${Math.floor(px / VEG_CHUNK)},${Math.floor(py / VEG_CHUNK)}`;
          if (!chunks.has(key)) chunks.set(key, []);
          const r = 0.55 + 0.75 * rand(), h = r * (0.7 + 0.45 * rand());
          chunks.get(key).push([px, py, r, h, rand() * 6.3, sage[Math.floor(rand() * sage.length)]]);
        }
        const rx = x + rand() * VEG_CELL, ry = y + rand() * VEG_CELL, rc = clearance(rx, ry, VEG_REACH);
        if (rc >= VEG_CLEAR + 1 && rand() < 0.04 + 0.08 * smoothstep(40, 250, rc)) {
          const r = 0.25 + 1.1 * rand() ** 3 * (0.5 + smoothstep(30, 200, rc));
          rocks.push([rx, ry, r, r * (0.45 + 0.3 * rand()), rand() * 6.3, stone[Math.floor(rand() * stone.length)]]);
        }
      }
    }
    // A soft ellipse stretched away from the sun, draped on the terrain.
    const runLen = Math.hypot(SHADOW_RUN_X, SHADOW_RUN_Z), ux = SHADOW_RUN_X / runLen, uy = SHADOW_RUN_Z / runLen;
    function blobShade(x, y, r, h) {
      const run = h * runLen, half = r * 0.95 + run * 0.45, cx = x + ux * run * 0.45, cy = y + uy * run * 0.45, base = shade.pos.length / 3;
      for (const [a, b, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [-1, 1, 0, 1], [1, 1, 1, 1]]) {
        const sx = cx + ux * a * half - uy * b * r * 0.9, sy = cy + uy * a * half + ux * b * r * 0.9;
        shade.pos.push(sx, groundAt(sx, sy) + 0.05, sy); shade.uv.push(u, v);
      }
      shadeTri(base, base + 1, base + 2); shadeTri(base + 1, base + 3, base + 2);
    }
    const m = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), at = new T.Vector3(), scale = new T.Vector3();
    const plant = (geometry, material, list, sink) => {
      const im = new T.InstancedMesh(geometry, material, list.length);
      list.forEach(([x, y, r, h, turn, color], i) => {
        im.setMatrixAt(i, m.compose(at.set(x, groundAt(x, y) - sink * h, y), q.setFromAxisAngle(up, turn), scale.set(r, h, r * (0.8 + 0.4 * ((i * 0.618) % 1)))));
        im.setColorAt(i, color);
        blobShade(x, y, r, h * (1 - sink));
      });
      im.computeBoundingSphere();
      scene.add(im);
    };
    for (const list of chunks.values()) { plant(bush, bushMat, list, 0.12); bushCount += list.length; }
    plant(rock, rockMat, rocks, 0.35); rockCount = rocks.length;
  }

  // ---- Static shadows: one alpha overlay tinted like sky-lit shade. Fog acts on it, so far shadows fade with the haze ----
  {
    const m = mesh(shade.pos, shade.idx, new T.MeshBasicMaterial({ color: SHADE_TINT, alphaMap: blobTex, transparent: true,
      opacity: SHADE_OPACITY, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), { uv: shade.uv });
    m.renderOrder = -1;   // before other transparent surfaces, right over the ground
    scene.add(m);
  }

  // ---- Skyline: rugged brown ranges all round. They are far enough to sit still as the truck moves, so the rings
  // follow the camera and stay inside its far plane: a nearer line of foothills and the paler main range behind. ----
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
          // Each slope vertex pushed in or out and up or down a little, so the shading shows spurs and gullies.
          const bump = f > 0 && f < 1 ? hash2(i, seed * 7 + f * 100) - 0.5 : 0;
          const y = base + (top - base) * (f + bump * 0.06), r = radius - (1 - f) * (top - base) * 1.6 + bump * 0.05 * radius;
          pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
          // Mottled by scrub and rock outcrops, darker up the gullies.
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
    range(1450, 25, 165, 480, 3);
    range(2300, 70, 330, 300, 9);
    const ring = mesh(pos, idx, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), { color });
    ring.frustumCulled = false; ring.renderOrder = 2;   // behind everything but the sky
    ring.onBeforeRender = (r, s, camera) => ring.matrixWorld.setPosition(camera.position.x, 0, camera.position.z);
    scene.add(ring);
  }

  // Upload the textures now rather than in the first frame.
  for (const t of [asphaltTex, concreteTex, desertTex, blobTex]) renderer.initTexture(t);
  performance.measure('world:build', { start: t2, detail: { shadowType: renderer.shadowMap.type, shadowMap: tier.shadow,
    terrain: xs.length * ys.length, bushes: bushCount, rocks: rockCount } });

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
  return { materials: MATERIALS, follow };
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
