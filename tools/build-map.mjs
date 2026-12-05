#!/usr/bin/env node
// Builds map.js from real data: OpenStreetMap geometry and a USGS-derived elevation model.
//
//   node tools/build-map.mjs            # writes ../map.js, using tools/.cache
//   node tools/build-map.mjs --quiet    # same, without the progress log
//
// Downloads are cached under tools/.cache (gitignored), so a rerun is fast and offline. Delete that
// folder to prove the build end to end. Behind an HTTP proxy the script re-execs itself with
// NODE_USE_ENV_PROXY=1, because Node's fetch ignores HTTPS_PROXY otherwise.
//
// Sources
//   Roads, buildings, river, railway: OpenStreetMap, api.openstreetmap.org /api/0.6/map, ODbL.
//   Elevation: Mapzen Terrarium tiles (USGS 3DEP and SRTM), zoom 14, about 7 m per sample.
//
// Everything hand-placed in PLACES below was read off public satellite imagery; the imagery itself is
// never copied into the game. Each entry says what it was read from.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

if (process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
  });
  process.exit(r.status ?? 1);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = resolve(HERE, '.cache');
const OUT = resolve(HERE, '..', 'map.js');
const QUIET = process.argv.includes('--quiet');
const log = (...a) => { if (!QUIET) console.log(...a); };

// ---------------------------------------------------------------- configuration

// The Semi Factory is the origin: it is the subject of the game and the hub of every mission, so the
// most-played ground has the smallest coordinates and the least projection error.
const ORIGIN = { lat: 39.54625, lon: -119.44532 };

// Selection box. South reaches the USA Parkway summit, west the Patrick interchange (I-80 exit 28) and
// a run of highway beyond it, east a little past the campus so I-80, the river and the railway recede.
const BOX = { south: 39.5050, west: -119.5880, north: 39.5730, east: -119.4250 };

// api.openstreetmap.org caps a single /map call, so the box is fetched as a grid of smaller ones.
const OSM_STEP = 0.02;

const MPH = 0.44704;

// Named routes. `match` picks the OSM ways; the ways are then chained into through polylines, which for
// a divided road yields one chain per carriageway, suffixed with the direction of travel.
const ROUTES = [
  { id: 'i80', name: 'I-80', match: t => t.highway === 'motorway', smooth: 400, maxGrade: 0.035 },
  { id: 'i80-ramp', name: 'I-80 ramp', match: t => t.highway === 'motorway_link', smooth: 130, maxGrade: 0.06, split: true },
  { id: 'usa-pkwy', name: 'USA Parkway', match: t => t.name === 'USA Parkway', smooth: 220, maxGrade: 0.06 },
  { id: 'usa-pkwy-ramp', name: 'USA Parkway ramp', match: t => t.highway === 'trunk_link', smooth: 90, maxGrade: 0.07, split: true },
  { id: 'electric-ave', name: 'Electric Avenue', match: t => t.name === 'Electric Avenue', smooth: 170, maxGrade: 0.06 },
  { id: 'waltham-way', name: 'Waltham Way', match: t => t.name === 'Waltham Way', smooth: 200, maxGrade: 0.06 },
  { id: 'milan-dr', name: 'Milan Drive', match: t => t.name === 'Milan Drive', smooth: 130, maxGrade: 0.07 },
  { id: 'venice-way', name: 'Venice Way', match: t => t.name === 'Venice Way', smooth: 130, maxGrade: 0.07 },
  { id: 'denmark-dr', name: 'Denmark Drive', match: t => t.name === 'Denmark Drive', smooth: 130, maxGrade: 0.07 },
  { id: 'peru-dr', name: 'Peru Drive', match: t => t.name === 'Peru Drive', smooth: 130, maxGrade: 0.07 },
  { id: 'pittsburgh-ave', name: 'Pittsburgh Avenue', match: t => t.name === 'Pittsburgh Avenue', smooth: 130, maxGrade: 0.07 },
  { id: 'sydney-dr', name: 'Sydney Drive', match: t => t.name === 'Sydney Drive', smooth: 130, maxGrade: 0.07 },
  { id: 'clark-station-rd', name: 'Clark Station Road', match: t => t.name === 'Clark Station Road', smooth: 130, maxGrade: 0.08 },
  // Unnamed public roads and yard roads, only where a mission takes the player: the campus, the two
  // mission warehouses and the truck stop. Roads elsewhere in TRIC are scenery nobody drives, so they go.
  {
    id: 'local', name: 'Local road', smooth: 110, maxGrade: 0.08, split: true, minLength: 110,
    match: t => t.highway === 'unclassified' || t.highway === 'residential' || t.highway === 'tertiary',
    near: 'MISSION_AREAS',
  },
  {
    id: 'yard', name: 'Yard road', smooth: 70, maxGrade: 0.09, split: true, minLength: 140,
    match: (t, w) => t.highway === 'service' && t.service !== 'parking_aisle' && t.service !== 'driveway' && !w.tags.area,
    near: 'MISSION_AREAS',
  },
];

// Where the player actually drives off the named routes: lat, lon, radius in metres.
const MISSION_AREAS = [
  [39.5425, -119.4425, 1800],     // Giga Nevada campus, both factories
  [39.55151, -119.49454, 700],    // the warehouse on Waltham Way
  [39.55027, -119.55609, 1000],   // the customer's warehouse at the Patrick interchange
  [39.55905, -119.49065, 450],    // the truck stop on USA Parkway and its weighbridge
];
for (const r of ROUTES) if (r.near === 'MISSION_AREAS') r.near = MISSION_AREAS;

// Buildings. Everything over MIN_BUILDING_AREA inside the box is kept as a real footprint; these entries
// add the kind, height and, for Tesla's own buildings, the name. Heights are estimates read from building
// type and shadow length in imagery, not published figures.
//
// Only Tesla is named, because this is the factory's game. Every other real business keeps a generic
// label: the game should not put a company's name on a building or imply it endorses anything.
const MIN_BUILDING_AREA = 3500;
const GENERIC = { factory: 'Factory', warehouse: 'Warehouse', other: 'Building' };
const NAMED = {
  422015619: { id: 'gigafactory', name: 'Gigafactory Nevada', kind: 'factory', h: 25 },
  1494498034: { id: 'semi-factory', name: 'Tesla Semi Factory', kind: 'factory', h: 21 },
  505184466: { id: 'lfp-factory', name: 'Tesla LFP cell factory', kind: 'factory', h: 14 },
  827867730: { id: 'tesla-milan', name: 'Tesla, Milan Drive', kind: 'factory', h: 14 },
  1116775105: { id: 'wh-milan-1', kind: 'warehouse', h: 13 },
  366256936: { id: 'wh-milan-2', kind: 'warehouse', h: 13 },
  434788356: { id: 'dc-usa-pkwy', kind: 'warehouse', h: 13 },
  373758234: { id: 'dc-venice-way', kind: 'warehouse', h: 13 },
  373757020: { id: 'wh-waltham-way', name: 'Warehouse, Waltham Way', kind: 'warehouse', h: 13 },
  // Fictional customer on a real building: the riverside warehouse at the Patrick interchange. A real
  // brand here would imply an endorsement (ADR 0001).
  1494498037: { id: 'customer-dc', name: 'Clark Ridge Beverage Co.', kind: 'warehouse', h: 13 },
};

// Aprons, docks, stops and named places. Positions are either derived from a real building face (so they
// stay glued to the footprint) or read off satellite imagery, noted per entry.
const PLACES = {
  // { building, bearingDeg } picks the footprint face whose outward normal is nearest that bearing.
  aprons: [
    { id: 'semi-dock-court', face: ['semi-factory', 0], depth: 42 },      // north face: dock court, trailers backed in
    { id: 'semi-west-apron', face: ['semi-factory', 270], depth: 26 },
    { id: 'giga-dock-yard', face: ['gigafactory', 90], depth: 34 },       // east face: service yard, trailers at the wall
    { id: 'giga-west-apron', face: ['gigafactory', 270], depth: 22 },
    // The warehouse next door on Milan Drive, which serves the campus; its docks face west.
    { id: 'milan-truck-court', face: ['wh-milan-1', 270], depth: 50 },
    { id: 'waltham-truck-court', face: ['wh-waltham-way', 45], depth: 55 },
    // Paved bench, not a building face: the rank the outbound rows stand on. The yard as a whole is
    // terraced, stepping about 16 m up from west to east, so only this bench is flat.
    { id: 'outbound-bench', rect: [184, 375, 212, 525] },
    // The customer's dock canopies run along its two long faces. The south-east one has the trailer
    // yard beside it, so that is the live-unload court; the north-west one, hard against the Truckee
    // River, takes the drop trailers.
    { id: 'customer-court', face: ['customer-dc', 146], depth: 55 },
    { id: 'customer-drop', face: ['customer-dc', 326], depth: 32 },
  ],
  // Dock rows: n doors along a face, spaced `gap` metres, centred on the face.
  docks: [
    { site: 'gigafactory', face: ['gigafactory', 90], n: 6, gap: 15 },
    { site: 'semi-factory', face: ['semi-factory', 0], n: 6, gap: 15 },
    { site: 'wh-milan', face: ['wh-milan-1', 270], n: 8, gap: 14 },
    { site: 'wh-waltham', face: ['wh-waltham-way', 45], n: 8, gap: 14 },
    { site: 'customer-dc', face: ['customer-dc', 146], n: 8, gap: 14 },
  ],
  // Stops in local metres (x east, y south) from imagery, or in lat/lon where a real feature fixes them.
  // `snap` pulls the point onto the nearest road centreline and takes that road's heading, so a stop that
  // belongs on a road stays on it even if the position was eyeballed. `headingDeg` is the game heading,
  // degrees from +x turning towards +y, so 0 is east, 90 south and -90 north; `bearingDeg` above is a
  // compass bearing instead, because it names a side of a building.
  slots: [
    // The outbound rows: a bay in the truck yard between the Semi Factory and the Gigafactory, where
    // imagery shows rank after rank of trailers and tractors standing between the yard aisles.
    { id: 'outbound', kind: 'park', row: [[196, 408], [196, 492]], n: 6, headingDeg: 0 },
    // New Semis parked on the rest of the bench: ranks 4.2 m apart across it, noses east like the mission rows.
    // Missions never use them. Rigs leave the mission rows turning right (south), so a spare stall keeps 12 m
    // from every mission slot, 17 m on that side: the mission bot hit parked Semis any nearer.
    { id: 'spare', kind: 'spare', lot: 'outbound-bench', rowOf: 'outbound', ranks: [-9, 0, 9], pitch: 4.2, inset: 3, clear: 12, clearExit: 17 },
    // Validation pass, read off the Zanegler October 2026 flight over the Semi Factory and matched to the
    // perimeter road, the dock court and the staff car park in imagery. The course itself is newer than
    // the imagery, so the bump strips and barrels are placed where the video puts them relative to those.
    { id: 'validation-start', kind: 'spawn', xy: [-100, -278], snap: 45, reverse: true },
    { id: 'uturn', kind: 'turn', xy: [329, 150], snap: 45, reverse: true },
    { id: 'stop-box', kind: 'stop', xy: [67, 141], headingDeg: 90 },
    // The 0-60 run and the stop: the straight on the fill north of the factory, which is Milan Drive.
    { id: 'zero-sixty-start', kind: 'start', xy: [-330, -347], snap: 45 },
    { id: 'zero-sixty-end', kind: 'stop', xy: [160, -341], snap: 45 },
    { id: 'eol-start', kind: 'spawn', xy: [-250, -60], snap: 70 },
    // Two Megacharger areas are mapped on the campus: four charge points at the south end of the main
    // building, and a charging area beside the Semi Factory. Both are in.
    // The mapped points stand about 6 m apart in an east-west row, so the stalls run side by side, noses
    // south away from the building; nose to tail they would overlap.
    { id: 'mega-south', kind: 'charge', fromNodes: 'megacharger', headingDeg: 90 },
    { id: 'mega-semi', kind: 'charge', fromArea: 'megacharger', n: 4 },
    // The graded pull-out on the north side of the USA Parkway summit, the nearest thing the real road
    // offers to a turnaround on the loaded grade run.
    { id: 'summit-turn', kind: 'turn', xy: [-581, 3769], snap: 70, reverse: true },
    // The handover mark at Clark Ridge: in the live-unload court, clear of the dock row, parallel to the wall.
    // `along` is the fraction of the face from its first corner, `out` the metres out from the wall.
    { id: 'handover', kind: 'stop', face: ['customer-dc', 146], along: 0.88, out: 26 },
    // The weighbridge at the truck stop on USA Parkway: a real scale on the route.
    { id: 'scale', kind: 'scale', ll: [39.55911, -119.49053], headingDeg: -90 },
  ],
  // Named destinations for the missions and the GPS.
  sites: [
    { id: 'campus', name: 'Giga Nevada campus', at: ['building', 'gigafactory'] },
    { id: 'semi-factory', name: 'Semi Factory docks', at: ['apron', 'semi-dock-court'] },
    { id: 'gigafactory', name: 'Gigafactory docks', at: ['apron', 'giga-dock-yard'] },
    { id: 'megacharger', name: 'Campus Megacharger', at: ['slot', 'mega-south-1'] },
    { id: 'megacharger-semi', name: 'Semi Factory Megacharger', at: ['slot', 'mega-semi-1'] },
    { id: 'outbound', name: 'Outbound rows', at: ['apron', 'outbound-bench'] },
    { id: 'wh-milan', name: 'Warehouse, Milan Drive', at: ['apron', 'milan-truck-court'] },
    { id: 'wh-waltham', name: 'Warehouse, Waltham Way', at: ['apron', 'waltham-truck-court'] },
    { id: 'customer-dc', name: 'Clark Ridge Beverage Co.', at: ['apron', 'customer-court'] },
    { id: 'scale', name: 'Weigh station, USA Parkway', at: ['slot', 'scale'] },
    { id: 'validation', name: 'Validation course', at: ['slot', 'uturn'] },
    // The high point of USA Parkway south of the campus. The grade mission is inspired by reported
    // loaded grade testing of the Semi near Giga Nevada; this is not a claim about any particular road.
    { id: 'summit', name: 'USA Parkway summit', at: ['highest', /^usa-pkwy-[nsew]/] },
  ],
  // Course furniture. A bump strip is a band across the road; barrels are point obstacles.
  features: [
    { id: 'nvh-bump-1', kind: 'bumps', xy: [329, 40], snap: 45, width: 9, length: 2.4 },
    { id: 'nvh-bump-2', kind: 'bumps', xy: [329, 95], snap: 45, width: 9, length: 2.4 },
    { id: 'uturn-barrels', kind: 'barrels', xy: [329, 176], snap: 45, width: 8, n: 7, r: 0.4 },
  ],
};

// Terrain heightfield: one sample every TERRAIN_CELL metres over the drivable bounds, blended into road
// and apron surfaces within TERRAIN_BLEND metres so the ground meets them.
const TERRAIN_CELL = 32;
const TERRAIN_BLEND = 70;

const DEM_ZOOM = 14;
const SIMPLIFY_XY = 1.5;      // metres: Douglas-Peucker tolerance in plan
const SIMPLIFY_Z = 0.25;      // metres: and on the elevation profile
const SAMPLE_STEP = 12;       // metres between elevation samples along a road

// ---------------------------------------------------------------- downloads

mkdirSync(CACHE, { recursive: true });
let downloaded = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function cached(url, ext) {
  const file = `${CACHE}/${createHash('sha1').update(url).digest('hex').slice(0, 16)}.${ext}`;
  if (existsSync(file)) return readFileSync(file);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'tesla-semi-sim map build (one-off)' } });
    if (res.ok) {
      const body = Buffer.from(await res.arrayBuffer());
      writeFileSync(file, body);
      downloaded++;
      return body;
    }
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    if (attempt >= 3 || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
      throw new Error(`HTTP ${res.status} for ${url}\n${detail}`);
    }
    await sleep(2000 * (attempt + 1));
  }
}

// ---------------------------------------------------------------- OpenStreetMap

const osm = { nodes: new Map(), ways: new Map() };

// api.openstreetmap.org writes one element per line, so a line reader is enough and keeps this file small.
function parseOsm(text) {
  const attr = (s, k) => { const m = s.match(new RegExp(` ${k}="([^"]*)"`)); return m ? m[1] : undefined; };
  const unescape = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  let cur = null, kind = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimStart();
    if (line.startsWith('<node ')) {
      const id = attr(line, 'id');
      const node = { id, lat: +attr(line, 'lat'), lon: +attr(line, 'lon'), tags: {} };
      osm.nodes.set(id, node);
      cur = line.endsWith('/>') ? null : node; kind = 'node';
    } else if (line.startsWith('<way ')) {
      const id = attr(line, 'id');
      cur = { id, nodes: [], tags: {} };                 // tiles overlap; the last copy wins, never appends
      osm.ways.set(id, cur); kind = 'way';
      if (line.endsWith('/>')) cur = null;
    } else if (line.startsWith('<relation ')) { cur = null; kind = null; }
    else if (!cur) continue;
    else if (line.startsWith('<nd ') && kind === 'way') cur.nodes.push(attr(line, 'ref'));
    else if (line.startsWith('<tag ')) cur.tags[attr(line, 'k')] = unescape(attr(line, 'v'));
    else if (line.startsWith('</')) { cur = null; kind = null; }
  }
}

async function fetchOsm() {
  const boxes = [];
  for (let lat = BOX.south; lat < BOX.north - 1e-9; lat += OSM_STEP) {
    for (let lon = BOX.west; lon < BOX.east - 1e-9; lon += OSM_STEP) {
      boxes.push([lat, lon, Math.min(BOX.north, lat + OSM_STEP), Math.min(BOX.east, lon + OSM_STEP)]);
    }
  }
  log(`OpenStreetMap: ${boxes.length} tiles`);
  for (const [s, w, n, e] of boxes) {
    const url = 'https://api.openstreetmap.org/api/0.6/map?bbox='
      + `${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`;
    parseOsm((await cached(url, 'osm')).toString('utf8'));
  }
  log(`  ${osm.nodes.size} nodes, ${osm.ways.size} ways`);
}

// ---------------------------------------------------------------- projection

// Web Mercator scaled to true ground scale at the origin's latitude: conformal, so angles and shapes
// hold, and the same frame as the imagery tiles the result is checked against. Scale drifts by about
// 0.06% at the far corners of this box, under 3 m across the map.
const R = 6378137, DEG = Math.PI / 180;
const mercator = (lat, lon) => [R * lon * DEG, R * Math.log(Math.tan(Math.PI / 4 + lat * DEG / 2))];
const K = Math.cos(ORIGIN.lat * DEG);
const [MX0, MY0] = mercator(ORIGIN.lat, ORIGIN.lon);
const project = (lat, lon) => {
  const [mx, my] = mercator(lat, lon);
  return [(mx - MX0) * K, -(my - MY0) * K];     // x east, y south
};

// ---------------------------------------------------------------- elevation

const TILE = 256;
const demTiles = new Map();
const lonTile = lon => (lon + 180) / 360 * (1 << DEM_ZOOM);
const latTile = lat => {
  const s = Math.sin(lat * DEG);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * (1 << DEM_ZOOM);
};

// Terrarium tiles are plain 8-bit RGB PNGs, so a small reader beats a dependency.
function decodePng(buf) {
  let p = 8, w = 0, h = 0, channels = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), tag = buf.toString('latin1', p + 4, p + 8), body = p + 8;
    if (tag === 'IHDR') {
      w = buf.readUInt32BE(body); h = buf.readUInt32BE(body + 4);
      const depth = buf[body + 8], colour = buf[body + 9], interlace = buf[body + 12];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace) {
        throw new Error(`unexpected PNG: depth ${depth}, colour type ${colour}, interlace ${interlace}`);
      }
      channels = colour === 2 ? 3 : 4;
    } else if (tag === 'IDAT') idat.push(buf.subarray(body, body + len));
    else if (tag === 'IEND') break;
    p = body + len + 4;
  }
  const stride = w * channels, raw = inflateSync(Buffer.concat(idat)), out = Buffer.alloc(stride * h);
  for (let y = 0, q = 0; y < h; y++) {
    const filter = raw[q++], row = y * stride, prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[row + x - channels] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = x >= channels && y > 0 ? out[prev + x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const guess = a + b - c;
        const da = Math.abs(guess - a), db = Math.abs(guess - b), dc = Math.abs(guess - c);
        add = da <= db && da <= dc ? a : db <= dc ? b : c;
      }
      out[row + x] = (raw[q + x] + add) & 255;
    }
    q += stride;
  }
  return { w, h, channels, data: out };
}

async function fetchDem() {
  const x0 = Math.floor(lonTile(BOX.west)), x1 = Math.floor(lonTile(BOX.east));
  const y0 = Math.floor(latTile(BOX.north)), y1 = Math.floor(latTile(BOX.south));
  log(`Elevation: ${(x1 - x0 + 1) * (y1 - y0 + 1)} Terrarium tiles at zoom ${DEM_ZOOM}`);
  for (let tx = x0; tx <= x1; tx++) {
    for (let ty = y0; ty <= y1; ty++) {
      const png = decodePng(await cached(
        `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${DEM_ZOOM}/${tx}/${ty}.png`, 'png'));
      const metres = new Float32Array(TILE * TILE);
      for (let i = 0; i < metres.length; i++) {
        const o = i * png.channels;
        metres[i] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768;
      }
      demTiles.set(`${tx}/${ty}`, metres);
    }
  }
}

// Bilinear elevation in metres above sea level.
function demAt(lat, lon) {
  const fx = lonTile(lon) * TILE - 0.5, fy = latTile(lat) * TILE - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy;
  const at = (px, py) => {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    const t = demTiles.get(`${tx}/${ty}`);
    if (!t) return null;
    return t[(py - ty * TILE) * TILE + (px - tx * TILE)];
  };
  const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
  if (a == null || b == null || c == null || d == null) return a ?? b ?? c ?? d ?? 0;
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

let Z_DATUM = 0;                                        // sea-level height of the origin
const demXY = (x, y) => demAt(...unproject(x, y)) - Z_DATUM;
function unproject(x, y) {
  const mx = x / K + MX0, my = -y / K + MY0;
  return [(2 * Math.atan(Math.exp(my / R)) - Math.PI / 2) / DEG, mx / R / DEG];
}

// ---------------------------------------------------------------- geometry

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = (v, dp = 1) => +v.toFixed(dp);

function pathLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

// Douglas-Peucker over the first two components, returning the indices it keeps.
function simplifyIndices(pts, tol) {
  const keep = new Set([0, pts.length - 1]);
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    if (j <= i + 1) continue;
    const [ax, ay] = pts[i], [bx, by] = pts[j];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    let worst = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((pts[k][0] - ax) * dy - (pts[k][1] - ay) * dx) / len;
      if (d > worst) { worst = d; at = k; }
    }
    if (worst > tol) { keep.add(at); stack.push([i, at], [at, j]); }
  }
  return keep;
}

// Even spacing along a polyline, keeping the ends and every vertex `keep` names; spacing restarts there.
function resample(pts, step, keep = () => false) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = dist(pts[i - 1], pts[i]);
    for (let t = step - carry; t < seg; t += step) {
      const f = t / seg;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]);
    }
    carry = (carry + seg) % step;
    if (i < pts.length - 1 && keep(pts[i])) { out.push(pts[i]); carry = 0; }
  }
  out.push(pts.at(-1));
  return out;
}

// Keep only the part of a polyline inside the box, cutting on the boundary.
function clipToBox(pts, box) {
  const inside = p => p[0] >= box.x0 && p[0] <= box.x1 && p[1] >= box.y0 && p[1] <= box.y1;
  const cut = (a, b) => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2, p = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m];
      if (inside(p)) lo = m; else hi = m;
    }
    return [a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo];
  };
  const runs = [];
  let run = null;
  for (let i = 0; i < pts.length; i++) {
    if (inside(pts[i])) {
      if (!run) { run = []; if (i > 0) run.push(cut(pts[i], pts[i - 1])); }
      run.push(pts[i]);
    } else if (run) {
      run.push(cut(pts[i - 1], pts[i]));
      runs.push(run); run = null;
    }
  }
  if (run) runs.push(run);
  return runs.filter(r => r.length > 1 && pathLength(r) > 25);
}

function polygonArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return Math.abs(a) / 2;
}

const centroid = poly => [
  poly.reduce((s, p) => s + p[0], 0) / poly.length,
  poly.reduce((s, p) => s + p[1], 0) / poly.length,
];

// ---------------------------------------------------------------- placement invariant

// The rig's plan footprint (metres, sim.js PARAMS): a docked trailer's rear to the tractor's front bumper,
// and a parked tractor from its rear overhang to its bumper, about its rear axle.
const RIG = { width: 2.6, docked: 21.6, tractorBack: 1.2, tractorFront: 6.1, trailerBehind: 15.5 };
const DOCK_APRON = 30;      // metres of clear ground beyond a docked rig's bumper to pull out and line up
const CLEAR = 0.4;          // metres of side clearance a footprint keeps from walls and from other footprints

// A rectangle from `back` to `front` metres along heading h through (x, y), `w` wide.
function band(x, y, h, back, front, w) {
  const c = Math.cos(h), s = Math.sin(h), hw = w / 2;
  return [[back, -hw], [front, -hw], [front, hw], [back, hw]].map(([a, l]) => [x + a * c - l * s, y + a * s + l * c]);
}
function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
function segmentsCross(p, q, a, b) {
  const o = (u, v, w) => Math.sign((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]));
  return o(p, q, a) !== o(p, q, b) && o(a, b, p) !== o(a, b, q);
}
// Exact for any two simple polygons, concave included.
function polysOverlap(a, b) {
  for (let i = 0; i < a.length; i++) {
    for (let k = 0; k < b.length; k++) {
      if (segmentsCross(a[i], a[(i + 1) % a.length], b[k], b[(k + 1) % b.length])) return true;
    }
  }
  return pointInPoly(a[0], b) || pointInPoly(b[0], a);
}

// Every dock and slot must be reachable and must not start a mission inside something: a docked rig, its
// pull-out apron and every parked rig stand clear of all buildings and of each other. Fails the build.
function checkPlacements(buildings, docks, slots) {
  const items = [];
  for (const d of docks) {
    items.push({ id: d.id, poly: band(d.x, d.y, d.heading, 0, RIG.docked, RIG.width + 2 * CLEAR) });
    items.push({ id: `${d.id} apron`, apron: true,
      poly: band(d.x, d.y, d.heading, RIG.docked, RIG.docked + DOCK_APRON, RIG.width + 2 * CLEAR) });
  }
  for (const sl of slots) {
    const back = sl.kind === 'park' ? RIG.trailerBehind : sl.kind === 'spare' ? RIG.tractorBack + 1.5 : RIG.tractorBack;
    items.push({ id: sl.id, poly: band(sl.x, sl.y, sl.heading, -back, RIG.tractorFront, RIG.width + 2 * CLEAR) });
  }
  const faults = [];
  for (const it of items) {
    for (const b of buildings) if (polysOverlap(it.poly, b.poly)) faults.push(`${it.id} overlaps building ${b.id}`);
  }
  // Rigs may not overlap one another; an apron is shared ground, so only the rigs themselves count there.
  const rigs = items.filter(it => !it.apron);
  for (let i = 0; i < rigs.length; i++) {
    for (let k = i + 1; k < rigs.length; k++) {
      if (polysOverlap(rigs[i].poly, rigs[k].poly)) faults.push(`${rigs[i].id} overlaps ${rigs[k].id}`);
    }
  }
  if (faults.length) throw new Error(`placement check failed:\n  ${faults.join('\n  ')}`);
  log(`Placements: ${docks.length} docks and ${slots.length} slots clear of buildings and of each other`);
}

// ---------------------------------------------------------------- road assembly

// Chain ways into through routes. A one-way way keeps its direction, so a divided road comes out as one
// chain per carriageway, in the direction traffic runs. At a junction the straightest continuation wins.
function chainWays(ways) {
  const oneWay = w => w.tags.oneway === 'yes' || w.tags.oneway === '-1';
  const against = w => w.tags.oneway === '-1';                       // traffic runs against the node order
  const pointAt = id => { const n = osm.nodes.get(id); return n ? project(n.lat, n.lon) : null; };
  const nodesOf = e => (e.flip ? [...e.way.nodes].reverse() : e.way.nodes);

  // Every way as it may be travelled: forwards always, backwards too unless it is one-way.
  const used = new Set();
  const uses = [];
  for (const w of ways) {
    if (!against(w)) uses.push({ way: w, flip: false });
    if (!oneWay(w) || against(w)) uses.push({ way: w, flip: true });
  }
  const startingAt = new Map(), endingAt = new Map();
  for (const e of uses) {
    const ids = nodesOf(e);
    (startingAt.get(ids[0]) || startingAt.set(ids[0], []).get(ids[0])).push(e);
    (endingAt.get(ids.at(-1)) || endingAt.set(ids.at(-1), []).get(ids.at(-1))).push(e);
  }

  const heading = (ids, atEnd) => {
    const a = pointAt(atEnd ? ids.at(-1) : ids[0]);
    const b = pointAt(atEnd ? ids.at(-2) : ids[1]);
    if (!a || !b) return [1, 0];
    const dx = a[0] - b[0], dy = a[1] - b[1], len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];                       // points out of the chain
  };
  // Pick the candidate that carries on straightest: `out` points away from the chain at the join, and
  // the candidate leaves that same node in the direction away from whichever of its ends joined.
  const straightest = (options, out, joinAtCandidateEnd) => {
    let best = null, bestDot = 0.35;
    for (const e of options) {
      if (used.has(e.way.id)) continue;
      const away = heading(nodesOf(e), joinAtCandidateEnd);
      const dot = out[0] * -away[0] + out[1] * -away[1];
      if (dot > bestDot) { bestDot = dot; best = e; }
    }
    return best;
  };

  const chains = [];
  for (const seed of [...ways].sort((a, b) => b.nodes.length - a.nodes.length)) {
    if (used.has(seed.id)) continue;
    used.add(seed.id);
    let ids = against(seed) ? [...seed.nodes].reverse() : [...seed.nodes], widest = seed, oneway = oneWay(seed);
    for (;;) {                                         // extend along the direction of travel
      const next = straightest(startingAt.get(ids.at(-1)) || [], heading(ids, true), false);
      if (!next) break;
      used.add(next.way.id);
      oneway = oneway && oneWay(next.way);
      ids = ids.concat(nodesOf(next).slice(1));
      if (next.way.nodes.length > widest.nodes.length) widest = next.way;
    }
    for (;;) {                                         // and back the other way from the seed
      const prev = straightest(endingAt.get(ids[0]) || [], heading(ids, false), true);
      if (!prev) break;
      used.add(prev.way.id);
      oneway = oneway && oneWay(prev.way);
      ids = nodesOf(prev).slice(0, -1).concat(ids);
      if (prev.way.nodes.length > widest.nodes.length) widest = prev.way;
    }
    chains.push({ ids, tags: widest.tags, oneway });
  }
  return chains.map(c => ({ ...c, pts: c.ids.map(pointAt).filter(Boolean) })).filter(c => c.pts.length > 1);
}

// Which way a carriageway runs, to eight points, from where it starts to where it ends.
const COMPASS = ['nb', 'neb', 'eb', 'seb', 'sb', 'swb', 'wb', 'nwb'];
function bearingLabel(pts) {
  const dx = pts.at(-1)[0] - pts[0][0], dy = pts.at(-1)[1] - pts[0][1];
  const octant = Math.round(Math.atan2(dx, -dy) / (Math.PI / 4));    // 0 = north, clockwise
  return COMPASS[(octant + 8) % 8];
}

function laneWidth(tags) {
  const lanes = +tags.lanes || (tags.highway === 'motorway' || tags.highway === 'trunk' ? 2 : 2);
  const shoulder = tags.highway === 'motorway' ? 4.2 : tags.highway === 'trunk' ? 3 : 1.4;
  return Math.round((lanes * 3.66 + shoulder) * 10) / 10;
}

const CLASS_SPEED = { motorway: 65, motorway_link: 35, trunk: 55, trunk_link: 30, tertiary: 45, unclassified: 35, service: 15 };
function speedOf(tags) {
  const m = /^(\d+)\s*mph$/.exec(tags.maxspeed || '');
  return (m ? +m[1] : CLASS_SPEED[tags.highway] ?? 30) * MPH;
}

const keyOf = p => `${p[0]},${p[1]}`;

// Sample the DEM along a road, smooth it, then cap the grade, so the surface is drivable and the grades
// stay near the real ones instead of following every bump in a 7 m elevation model. `keep` names vertices
// that must be samples; `pinOf` gives the height a sample must have, or null. Each pin's offset from the
// smoothed profile fades to nothing over the smoothing length, or by the next pin, and the grade cap never
// moves a pin.
function roadProfile(pts, { smooth, maxGrade }, keep, pinOf = () => null) {
  const dense = resample(pts, SAMPLE_STEP, keep);
  const z = dense.map(p => demXY(p[0], p[1]));
  const span = Math.max(1, Math.round(smooth / SAMPLE_STEP));
  // Past either end the window reads the DEM straight on, along the chord of the last smoothing length. A
  // window cut off at the end would lean into the road and lift or sink its end, so two roads that meet
  // there would each end at a different height.
  const last = dense.length - 1;
  const beyond = (k) => {
    const [a, b, d] = k < 0 ? [dense[0], dense[Math.min(last, span)], -k] : [dense[last], dense[Math.max(0, last - span)], k - last];
    const len = dist(a, b) || 1;
    return demXY(a[0] + (a[0] - b[0]) / len * d * SAMPLE_STEP, a[1] + (a[1] - b[1]) / len * d * SAMPLE_STEP);
  };
  const smoothed = z.map((_, i) => {
    let sum = 0, n = 0;
    for (let k = i - span; k <= i + span; k++) {
      const weight = 1 - Math.abs(k - i) / (span + 1);
      sum += (k < 0 || k > last ? beyond(k) : z[k]) * weight; n += weight;
    }
    return sum / n;
  });

  const pin = dense.map(pinOf);
  const s = [0];
  for (let i = 1; i < dense.length; i++) s[i] = s[i - 1] + dist(dense[i - 1], dense[i]);
  const before = [], after = [];                       // nearest pin at or before, at or after each sample
  for (let i = 0, prev = -1; i < dense.length; i++) { if (pin[i] != null) prev = i; before[i] = prev; }
  for (let i = dense.length - 1, next = -1; i >= 0; i--) { if (pin[i] != null) next = i; after[i] = next; }
  const offset = smoothed.map((v, i) => (pin[i] == null ? 0 : pin[i] - v));
  for (let i = 0; i < dense.length; i++) {
    if (pin[i] != null) { smoothed[i] = pin[i]; continue; }
    const a = before[i], b = after[i];
    const reach = Math.min(smooth, a >= 0 && b >= 0 ? s[b] - s[a] : Infinity);
    if (a >= 0) smoothed[i] += offset[a] * Math.max(0, 1 - (s[i] - s[a]) / reach);
    if (b >= 0) smoothed[i] += offset[b] * Math.max(0, 1 - (s[b] - s[i]) / reach);
  }

  // Clamp grade both ways until it settles. A pass can break a grade beside a pin it may not move, so a
  // pinned road can need more passes than the three a free one does.
  for (let pass = 0, moved = Infinity; pass < 200 && moved > 1e-6; pass++) {
    moved = 0;
    const clamp = (i, j) => {
      if (pin[i] != null) return;
      const limit = dist(dense[i], dense[j]) * maxGrade;
      const v = Math.min(smoothed[j] + limit, Math.max(smoothed[j] - limit, smoothed[i]));
      moved = Math.max(moved, Math.abs(v - smoothed[i]));
      smoothed[i] = v;
    };
    for (let i = 1; i < smoothed.length; i++) clamp(i, i - 1);
    for (let i = smoothed.length - 2; i >= 0; i--) clamp(i, i + 1);
  }
  return dense.map((p, i) => [p[0], p[1], smoothed[i]]);
}

// Roads that share a point meet there at one height. A sample on an apron takes the apron's height, because
// a yard road crossing one is the apron. A node shared by two or more roads starts at the height the major
// road has there, as the profile with only the aprons held gives it: the road with the longest smoothing,
// the mean where several tie. A ramp meets its highway, a yard road its street. Two held points on one road
// can then be closer than its grade cap allows, as where a road crosses both carriageways of a divided
// highway, so the shared nodes are relaxed until every road can reach each held point from the last. Every
// road is then profiled again with all of those points held.
function profileRoads(roads, paved) {
  const roadsAt = new Map();
  roads.forEach((r, n) => { for (const p of r.raw) (roadsAt.get(keyOf(p)) || roadsAt.set(keyOf(p), new Set()).get(keyOf(p))).add(n); });
  const shared = p => roadsAt.get(keyOf(p))?.size > 1;
  const apronZ = p => paved.find(a => pointInPoly(p, a.poly))?.z ?? null;

  const major = new Map();                             // key -> { smooth, heights } of the major road(s)
  for (const r of roads) {
    for (const p of roadProfile(r.raw, r.route, shared, apronZ)) {
      if (!shared(p)) continue;
      const m = major.get(keyOf(p));
      if (!m || r.route.smooth > m.smooth) major.set(keyOf(p), { smooth: r.route.smooth, heights: [p[2]] });
      else if (r.route.smooth === m.smooth) m.heights.push(p[2]);
    }
  }
  const node = new Map([...major].map(([k, m]) => [k, m.heights.reduce((a, b) => a + b) / m.heights.length]));

  // Each road's held points in order: a shared node, which may move, or an apron sample, which may not.
  const chains = roads.map(r => {
    const dense = resample(r.raw, SAMPLE_STEP, shared), held = [];
    let s = 0;
    dense.forEach((p, i) => {
      if (i) s += dist(dense[i - 1], p);
      const z = apronZ(p);
      if (z != null) held.push({ s, z });
      else if (shared(p)) held.push({ s, key: keyOf(p) });
    });
    return { grade: r.route.maxGrade, held };
  });
  const zOf = h => h.key ? node.get(h.key) : h.z;
  for (let pass = 0, worst = Infinity; pass < 500 && worst > 1e-4; pass++) {
    worst = 0;
    for (const { grade, held } of chains) {
      for (let i = 1; i < held.length; i++) {
        const a = held[i - 1], b = held[i], d = zOf(b) - zOf(a);
        const excess = Math.abs(d) - (b.s - a.s) * grade;
        if (excess <= 0 || (!a.key && !b.key)) continue;
        worst = Math.max(worst, excess);
        const share = a.key && b.key ? excess / 2 : excess, toward = Math.sign(d);
        if (a.key) node.set(a.key, node.get(a.key) + toward * share);
        if (b.key) node.set(b.key, node.get(b.key) - toward * share);
      }
    }
  }

  const pinOf = p => apronZ(p) ?? node.get(keyOf(p)) ?? null;
  for (const r of roads) {
    r.pts = simplify3(roadProfile(r.raw, r.route, shared, pinOf), shared)
      .map(p => [round(p[0]), round(p[1]), round(p[2], 2)]);
    delete r.raw; delete r.route;
  }
}

function simplify3(pts, keepPoint = () => false) {
  const keep = simplifyIndices(pts, SIMPLIFY_XY);
  pts.forEach((p, i) => { if (keepPoint(p)) keep.add(i); });
  let s = 0;
  const profile = pts.map((p, i) => {
    if (i) s += dist(pts[i - 1], p);
    return [s, p[2]];
  });
  for (const i of simplifyIndices(profile, SIMPLIFY_Z)) keep.add(i);
  return [...keep].sort((a, b) => a - b).map(i => pts[i]);
}

// ---------------------------------------------------------------- build

async function build() {
  await fetchOsm();
  await fetchDem();
  Z_DATUM = demAt(ORIGIN.lat, ORIGIN.lon);
  log(`Origin ${ORIGIN.lat}, ${ORIGIN.lon} at ${Z_DATUM.toFixed(1)} m above sea level`);

  const inBox = n => n && n.lat >= BOX.south && n.lat <= BOX.north && n.lon >= BOX.west && n.lon <= BOX.east;
  const wayNodes = w => w.nodes.map(id => osm.nodes.get(id));
  const wayInBox = w => wayNodes(w).some(inBox);

  // ---- roads
  const roads = [];
  const extent = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = pts => { for (const p of pts) {
    extent.x0 = Math.min(extent.x0, p[0]); extent.x1 = Math.max(extent.x1, p[0]);
    extent.y0 = Math.min(extent.y0, p[1]); extent.y1 = Math.max(extent.y1, p[1]);
  } };

  const claimed = new Set();
  for (const route of ROUTES) {
    const nearAny = w => !route.near || route.near.some(([lat, lon, radius]) => {
      const [cx, cy] = project(lat, lon);
      return wayNodes(w).some(n => n && Math.hypot(...project(n.lat, n.lon).map((v, i) => v - [cx, cy][i])) < radius);
    });
    const ways = [...osm.ways.values()].filter(w =>
      w.tags.highway && !claimed.has(w.id) && w.nodes.length > 1 && wayInBox(w)
      && route.match(w.tags, w) && nearAny(w));
    for (const w of ways) claimed.add(w.id);
    if (!ways.length) { log(`  ${route.id}: no ways`); continue; }

    // Chain each posted speed and width separately, so a road that changes limit or lane count becomes
    // one entry per stretch, each carrying what OpenStreetMap records for it.
    const byClass = new Map();
    for (const w of ways) {
      const k = `${speedOf(w.tags)}/${laneWidth(w.tags)}`;
      (byClass.get(k) || byClass.set(k, []).get(k)).push(w);
    }
    const pieces = route.split
      ? ways.map(w => {
        const pts = wayNodes(w).filter(Boolean).map(n => project(n.lat, n.lon));
        return { tags: w.tags, oneway: w.tags.oneway === 'yes' || w.tags.oneway === '-1', pts: w.tags.oneway === '-1' ? pts.reverse() : pts };
      })
      : [...byClass.values()].flatMap(chainWays);

    const built = [];
    for (const piece of pieces) {
      // Split routes drop short stubs; a chained route keeps every link, because dropping the connector
      // between two speed limits would cut the road in half.
      const shortest = route.split ? (route.minLength || 60) : 15;
      for (const run of clipToBox(piece.pts, extentBox())) {
        if (pathLength(run) < shortest) continue;
        built.push({ pts: run, tags: piece.tags, oneway: piece.oneway });
      }
    }
    built.sort((a, b) => pathLength(b.pts) - pathLength(a.pts));
    const taken = new Map();
    built.forEach((b, i) => {
      const stem = route.split ? `${route.id}-${i + 1}`
        : built.length > 1 ? `${route.id}-${bearingLabel(b.pts)}` : route.id;
      const seen = (taken.get(stem) || 0) + 1;
      taken.set(stem, seen);
      roads.push({
        id: seen === 1 ? stem : `${stem}-${seen}`, name: route.name,
        width: laneWidth(b.tags), speed: speedOf(b.tags), oneway: !!b.oneway,
        raw: b.pts, route,                             // profiled once the aprons exist
      });
    });
    log(`  ${route.id}: ${built.length} road${built.length === 1 ? '' : 's'}, `
      + `${Math.round(built.reduce((s, b) => s + pathLength(b.pts), 0))} m`);
  }

  // ---- buildings
  const buildings = [];
  const byOsmId = new Map();
  for (const w of osm.ways.values()) {
    if (!w.tags.building || w.nodes.length < 4 || !wayInBox(w)) continue;
    const ring = wayNodes(w).filter(Boolean).map(n => project(n.lat, n.lon));
    if (ring.length < 4) continue;
    if (dist(ring[0], ring.at(-1)) < 0.5) ring.pop();
    const area = polygonArea(ring);
    const named = NAMED[w.id];
    if (area < MIN_BUILDING_AREA && !named) continue;
    // Simplify the ring as an open chain: its two ends are neighbours, so the closing edge survives.
    const keep = simplifyIndices(ring, 1.0);
    const poly = ring.filter((_, i) => keep.has(i));
    if (poly.length < 3) continue;
    const [cx, cy] = centroid(poly);
    const kind = named?.kind || (w.tags.building === 'industrial' ? 'factory' : 'warehouse');
    const b = {
      id: named?.id || `b${w.id}`,
      name: named?.name || GENERIC[kind] || GENERIC.other,   // never the real occupier's name
      kind,
      h: named?.h ?? (+w.tags.height || (+w.tags['building:levels'] || 1) * 6 + 5),
      z: round(padHeight(poly), 2),
      poly: poly.map(p => [round(p[0]), round(p[1])]),
    };
    b.area = area; b.centre = [cx, cy];
    buildings.push(b);
    byOsmId.set(w.id, b);
    grow(poly);
  }
  buildings.sort((a, b) => b.area - a.area);
  log(`Buildings: ${buildings.length} footprints`);

  const byId = new Map(buildings.map(b => [b.id, b]));

  // ---- aprons and docks from real building faces
  const faceOf = (buildingId, bearingDeg) => {
    const b = byId.get(buildingId);
    if (!b) throw new Error(`no building ${buildingId}`);
    const want = [Math.sin(bearingDeg * DEG), -Math.cos(bearingDeg * DEG)];    // bearing 0 = north = -y
    let best = null;
    for (let i = 0; i < b.poly.length; i++) {
      const a = b.poly[i], c = b.poly[(i + 1) % b.poly.length];
      const dx = c[0] - a[0], dy = c[1] - a[1], len = Math.hypot(dx, dy);
      if (len < 15) continue;
      let nx = dy / len, ny = -dx / len;                                       // one of the two normals
      const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      if ((mid[0] + nx - b.centre[0]) ** 2 + (mid[1] + ny - b.centre[1]) ** 2
        < (mid[0] - b.centre[0]) ** 2 + (mid[1] - b.centre[1]) ** 2) { nx = -nx; ny = -ny; }
      const score = (nx * want[0] + ny * want[1]) * Math.min(len, 400);
      if (!best || score > best.score) best = { score, a, c, nx, ny, len, mid, building: b };
    }
    if (!best) throw new Error(`no usable face on ${buildingId}`);
    return best;
  };

  const paved = [];
  for (const spec of PLACES.aprons) {
    if (spec.rect) {
      const [ax, ay, bx, by] = spec.rect;
      const poly = [[ax, ay], [bx, ay], [bx, by], [ax, by]];
      paved.push({ id: spec.id, z: round(padHeight(poly), 2), poly });
      continue;
    }
    const f = faceOf(...spec.face);
    const out = [f.nx * spec.depth, f.ny * spec.depth];
    paved.push({
      id: spec.id,
      z: f.building.z,
      poly: [f.a, f.c, [f.c[0] + out[0], f.c[1] + out[1]], [f.a[0] + out[0], f.a[1] + out[1]]]
        .map(p => [round(p[0]), round(p[1])]),
    });
  }

  // ---- road heights, now that the aprons they cross exist
  profileRoads(roads, paved);
  for (const r of roads) grow(r.pts);

  const docks = [];
  for (const spec of PLACES.docks) {
    const f = faceOf(...spec.face);
    const ux = (f.c[0] - f.a[0]) / f.len, uy = (f.c[1] - f.a[1]) / f.len;
    const span = (spec.n - 1) * spec.gap;
    for (let i = 0; i < spec.n; i++) {
      const t = (f.len - span) / 2 + i * spec.gap;
      docks.push({
        id: `${spec.site}-${i + 1}`, site: spec.site,
        x: round(f.a[0] + ux * t + f.nx * 0.6), y: round(f.a[1] + uy * t + f.ny * 0.6),
        heading: round(Math.atan2(f.ny, f.nx), 4),
      });
    }
  }

  // Pull a hand-placed point onto the nearest road centreline and take that road's direction, so a stop
  // read off imagery lands on the road rather than beside it.
  const place = (spec) => {
    const start = spec.ll ? project(...spec.ll) : spec.xy;
    const fallback = spec.headingDeg == null ? 0 : spec.headingDeg * DEG;
    if (!spec.snap) return [start[0], start[1], fallback];
    let best = null;
    for (const r of roads) {
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i];
        const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((start[0] - a[0]) * dx + (start[1] - a[1]) * dy) / len2));
        const px = a[0] + dx * t, py = a[1] + dy * t;
        const d = Math.hypot(px - start[0], py - start[1]);
        if (!best || d < best.d) best = { d, px, py, heading: Math.atan2(dy, dx) };
      }
    }
    if (!best || best.d > spec.snap) throw new Error(`${spec.id}: no road within ${spec.snap} m`);
    return [best.px, best.py, best.heading + (spec.reverse ? Math.PI : 0)];
  };

  // ---- slots
  const megachargers = [...osm.nodes.values()]
    .filter(n => n.tags && /Megacharger/i.test(n.tags.name || '') && n.tags.man_made === 'charge_point')
    .map(n => project(n.lat, n.lon)).sort((a, b) => a[0] - b[0]);

  // The mapped charging area beside the Semi Factory: stalls spread along its long axis.
  const chargingArea = [...osm.ways.values()].find(w =>
    w.tags.amenity === 'charging_station' && /Megacharger/i.test(w.tags.name || '') && w.nodes.length > 3);

  const slots = [];
  for (const spec of PLACES.slots) {
    if (spec.lot) continue;   // spare stalls, placed below once the mission slots exist
    if (spec.fromArea === 'megacharger') {
      if (!chargingArea) throw new Error('no mapped Megacharger area');
      const ring = chargingArea.nodes.map(id => osm.nodes.get(id)).filter(Boolean).map(n => project(n.lat, n.lon));
      let far = [ring[0], ring[1]];
      for (const a of ring) for (const b of ring) if (dist(a, b) > dist(...far)) far = [a, b];
      const [a, b] = far;
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;    // nose across the row
      for (let i = 0; i < spec.n; i++) {
        const f = (i + 0.5) / spec.n;
        slots.push({
          id: `${spec.id}-${i + 1}`, kind: spec.kind,
          x: round(a[0] + (b[0] - a[0]) * f), y: round(a[1] + (b[1] - a[1]) * f), heading: round(heading, 4),
        });
      }
      continue;
    }
    if (spec.fromNodes === 'megacharger') {
      const heading = round(spec.headingDeg * DEG, 4);
      megachargers.forEach(([x, y], i) => slots.push({
        id: `${spec.id}-${i + 1}`, kind: spec.kind, x: round(x), y: round(y), heading,
      }));
      continue;
    }
    if (spec.row) {
      const [a, b] = spec.row, heading = round(spec.headingDeg * DEG, 4);
      for (let i = 0; i < spec.n; i++) {
        const f = spec.n === 1 ? 0 : i / (spec.n - 1);
        slots.push({
          id: `${spec.id}-${i + 1}`, kind: spec.kind,
          x: round(a[0] + (b[0] - a[0]) * f), y: round(a[1] + (b[1] - a[1]) * f), heading,
        });
      }
      continue;
    }
    if (spec.face) {
      const f = faceOf(...spec.face), t = spec.along * f.len;
      const x = f.a[0] + (f.c[0] - f.a[0]) / f.len * t + f.nx * spec.out, y = f.a[1] + (f.c[1] - f.a[1]) / f.len * t + f.ny * spec.out;
      slots.push({ id: spec.id, kind: spec.kind, x: round(x), y: round(y), heading: round(Math.atan2(f.c[1] - f.a[1], f.c[0] - f.a[0]), 4) });
      continue;
    }
    const [x, y, heading] = place(spec);
    slots.push({ id: spec.id, kind: spec.kind, x: round(x), y: round(y), heading: round(heading, 4) });
  }

  // Spare stalls: the bench's own rectangle, minus everything a mission rig sweeps through.
  for (const spec of PLACES.slots.filter(sp => sp.lot)) {
    const [x0, y0, x1, y1] = PLACES.aprons.find(a => a.id === spec.lot).rect;
    const park = slots.filter(sl => sl.kind === 'park' && sl.id.startsWith(spec.rowOf + '-'));
    const keep = (x, y) => park.every(o => {
      const south = (y - o.y) * Math.cos(o.heading) - (x - o.x) * Math.sin(o.heading) > 0;   // the exit side
      return Math.hypot(x - o.x, y - o.y) >= (south ? spec.clearExit : spec.clear);
    });
    let n = 0;
    for (const dx of spec.ranks) for (let y = y0 + spec.inset; y <= y1 - spec.inset; y += spec.pitch) {
      const x = park[0].x + dx;
      if (x + RIG.tractorFront > x1 - 1 || !keep(x, y)) continue;
      slots.push({ id: `${spec.id}-${++n}`, kind: spec.kind, x: round(x), y: round(y), heading: park[0].heading });
    }
  }

  checkPlacements(buildings, docks, slots);

  // ---- features
  const features = PLACES.features.map(spec => {
    const [x, y, heading] = place(spec);
    const base = { id: spec.id, kind: spec.kind, x: round(x), y: round(y), heading: round(heading, 4) };
    if (spec.kind === 'barrels') {
      const n = spec.n, step = spec.width / Math.max(1, n - 1);
      return { ...base, r: spec.r, at: Array.from({ length: n }, (_, i) => {
        const t = -spec.width / 2 + i * step;
        return [round(x - Math.sin(heading) * t), round(y + Math.cos(heading) * t)];
      }) };
    }
    return { ...base, width: spec.width, length: spec.length };
  });

  // ---- sites
  const slotById = new Map(slots.map(s => [s.id, s]));
  const pavedById = new Map(paved.map(p => [p.id, p]));
  const sites = PLACES.sites.map(spec => {
    const [what, key] = spec.at;
    let gate, area;
    if (what === 'building') { const b = byId.get(key); gate = b.centre; area = b.poly; }
    else if (what === 'apron') { const p = pavedById.get(key); gate = centroid(p.poly); area = p.poly; }
    else if (what === 'slot') { const s = slotById.get(key); gate = [s.x, s.y]; }
    else if (what === 'highest') {
      const match = key instanceof RegExp ? r => key.test(r.id) : r => r.id === key;
      const pts = roads.filter(match).flatMap(r => r.pts);
      gate = pts.reduce((a, b) => (b[2] > a[2] ? b : a)).slice(0, 2);
    }
    const out = { id: spec.id, name: spec.name, gate: [round(gate[0]), round(gate[1])] };
    if (area) out.area = area;
    return out;
  });

  // ---- river and railway
  const line = (match) => {
    const ways = [...osm.ways.values()].filter(w => w.nodes.length > 1 && wayInBox(w) && match(w.tags));
    const runs = [];
    for (const chain of chainWays(ways)) for (const run of clipToBox(chain.pts, extentBox())) runs.push(run);
    if (!runs.length) return [];
    runs.sort((a, b) => pathLength(b) - pathLength(a));
    const keep = simplifyIndices(runs[0], 2.5);
    return runs[0].filter((_, i) => keep.has(i)).map(p => [round(p[0]), round(p[1])]);
  };
  const river = line(t => t.waterway === 'river' && t.name === 'Truckee River');
  const railway = line(t => t.railway === 'rail' && /Nevada Subdivision/.test(t.name || ''));
  grow(river); grow(railway);

  // ---- terrain
  const bounds = [
    Math.floor(extent.x0 / TERRAIN_CELL) * TERRAIN_CELL, Math.floor(extent.y0 / TERRAIN_CELL) * TERRAIN_CELL,
    Math.ceil(extent.x1 / TERRAIN_CELL) * TERRAIN_CELL, Math.ceil(extent.y1 / TERRAIN_CELL) * TERRAIN_CELL,
  ];
  const terrain = buildTerrain(bounds, roads, paved, buildings);

  return { roads, paved, buildings, docks, slots, sites, features, river, railway, bounds, terrain };

  function extentBox() {
    const pad = 0;
    const [sw, nw] = [project(BOX.south, BOX.west), project(BOX.north, BOX.east)];
    return { x0: sw[0] - pad, y0: nw[1] - pad, x1: nw[0] + pad, y1: sw[1] + pad };
  }

  // A building or apron stands on a level pad: the median of the model under its footprint, which ignores
  // the cut and fill at the edges.
  function padHeight(poly) {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    const samples = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 20) {
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += 20) samples.push(demXY(x, y));
    }
    if (!samples.length) samples.push(demXY(...centroid(poly)));
    samples.sort((a, b) => a - b);
    return samples[samples.length >> 1];
  }
}

// Height samples over the drivable bounds, pulled into the road and apron surfaces nearby so the ground
// meets them. Surfaces are rasterised into a nearest-surface buffer first, which keeps this linear.
function buildTerrain(bounds, roads, paved, buildings) {
  const [x0, y0, x1, y1] = bounds;
  const nx = Math.round((x1 - x0) / TERRAIN_CELL) + 1, ny = Math.round((y1 - y0) / TERRAIN_CELL) + 1;
  const surfaceZ = new Float32Array(nx * ny).fill(NaN);
  const surfaceD = new Float32Array(nx * ny).fill(Infinity);

  const stamp = (x, y, z, reach) => {
    const i0 = Math.max(0, Math.ceil((x - reach - x0) / TERRAIN_CELL));
    const i1 = Math.min(nx - 1, Math.floor((x + reach - x0) / TERRAIN_CELL));
    const j0 = Math.max(0, Math.ceil((y - reach - y0) / TERRAIN_CELL));
    const j1 = Math.min(ny - 1, Math.floor((y + reach - y0) / TERRAIN_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(x0 + i * TERRAIN_CELL - x, y0 + j * TERRAIN_CELL - y);
        if (d > reach) continue;
        const k = j * nx + i;
        if (d < surfaceD[k]) { surfaceD[k] = d; surfaceZ[k] = z; }
      }
    }
  };

  for (const r of roads) {
    const reach = TERRAIN_BLEND + r.width / 2;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], len = dist(a, b), steps = Math.max(1, Math.ceil(len / 10));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        stamp(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, reach);
      }
    }
  }
  for (const flat of [...paved, ...buildings]) {
    const xs = flat.poly.map(p => p[0]), ys = flat.poly.map(p => p[1]);
    for (let x = Math.min(...xs); x <= Math.max(...xs) + 10; x += 10) {
      for (let y = Math.min(...ys); y <= Math.max(...ys) + 10; y += 10) stamp(x, y, flat.z, TERRAIN_BLEND);
    }
  }

  const data = new Int16Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const ground = demXY(x0 + i * TERRAIN_CELL, y0 + j * TERRAIN_CELL);
      let z = ground;
      if (Number.isFinite(surfaceZ[k])) {
        const t = Math.min(1, surfaceD[k] / TERRAIN_BLEND);
        const w = 1 - t * t * (3 - 2 * t);                 // 1 on the surface, 0 at the blend radius
        z = ground + (surfaceZ[k] - ground) * w;
      }
      data[k] = Math.max(-32768, Math.min(32767, Math.round(z * 10)));
    }
  }
  return { x0, y0, cell: TERRAIN_CELL, nx, ny, data };
}

// ---------------------------------------------------------------- output

// Terrain packing. predict() is the plane through the left, upper and upper-left samples; edges use the one
// neighbour they have. unpackTerrain is written into map.js as source, so it uses only what map.js may use.
function predict(d, i, nx) {
  const x = i % nx;
  return !x ? (i >= nx ? d[i - nx] : 0) : i < nx ? d[i - 1] : d[i - 1] + d[i - nx] - d[i - nx - 1];
}
function unpackTerrain(bytes, n, nx) {
  const d = new Int16Array(n);
  for (let i = 0, k = 0; i < n; i++) {
    const v = bytes[k++], x = i % nx;
    if (v === 128) { d[i] = bytes[k] | bytes[k + 1] << 8; k += 2; continue; }
    d[i] = (!x ? (i >= nx ? d[i - nx] : 0) : i < nx ? d[i - 1] : d[i - 1] + d[i - nx] - d[i - nx - 1]) + (v << 24 >> 24);
  }
  return d;
}

const j = v => JSON.stringify(v);

function emit(map, meta) {
  const road = r => `      { id: ${j(r.id)}, name: ${j(r.name)}, width: ${r.width}, speed: ${r.speed.toFixed(3)},${r.oneway ? ' oneway: true,' : ''}`
    + `\n        pts: ${j(r.pts)} },`;
  const building = b => `      { id: ${j(b.id)}, name: ${j(b.name)}, kind: ${j(b.kind)}, h: ${b.h}, z: ${b.z},`
    + `\n        poly: ${j(b.poly)} },`;
  // Each sample is stored as its difference from the plane through its left, upper and upper-left neighbours. The
  // ground is smooth, so almost every difference fits one signed byte, and the text gzips to about half the size of
  // the raw Int16 grid; it is the largest part of the first download. Byte 0x80 escapes to the raw Int16 sample.
  const { data, nx } = map.terrain, packed = [];
  for (let i = 0; i < data.length; i++) {
    const r = data[i] - predict(data, i, nx);
    if (r > -128 && r < 128) packed.push(r & 255); else packed.push(128, data[i] & 255, (data[i] >> 8) & 255);
  }
  const terrainB64 = Buffer.from(packed).toString('base64');
  // Round trip here, so a change to either side of the code fails the build rather than the ground.
  const unpacked = unpackTerrain(Buffer.from(terrainB64, 'base64'), data.length, nx);
  if (unpacked.some((v, i) => v !== data[i])) throw new Error('terrain packing does not round-trip');

  return `// Giga Nevada, the Tahoe-Reno Industrial Center and I-80 at real scale: data only, shared by physics,
// missions and rendering. See docs/adr/0001-factory-career.md for the contract.
//
// GENERATED by tools/build-map.mjs on ${meta.date}. Do not edit by hand; change the generator and rerun
//   node tools/build-map.mjs
//
// Map data (c) OpenStreetMap contributors, ODbL; elevation: USGS via Mapzen Terrarium tiles.
//
// Units are metres. x points east and y points south, the sim.js convention; heading is radians from +x,
// so north is -pi/2. Nothing is compressed: distances are the real ones. z is height above the Semi
// Factory pad, which stands ${meta.datum.toFixed(1)} m above sea level at ${ORIGIN.lat}, ${ORIGIN.lon}.
// Positions come from a Web Mercator projection about that origin, scaled to true ground scale there.
(function (root) {
  'use strict';

  // Terrain between the roads: Int16 decimetres above the z datum on an (nx * ny) grid, row 0 at y0 and column 0
  // at x0, spaced \`cell\` metres, packed as signed-byte residuals (see unpackTerrain). MAP.heightAt(x, y) reads it.
  const TERRAIN = ${j(terrainB64)};

  const MAP = {
    version: 2,
    generated: ${j(meta.date)},
    origin: { lat: ${ORIGIN.lat}, lon: ${ORIGIN.lon}, seaLevel: ${round(meta.datum, 1)} },
    bounds: ${j(map.bounds)},

    // Polylines of [x, y, z] along the centreline. width is the paved width; speed is the posted limit
    // in m/s. A divided road is one entry per carriageway, suffixed with the direction of travel; oneway: true
    // means traffic runs only from the first point to the last.
    roads: [
${map.roads.map(road).join('\n')}
    ],

    // Flat aprons, yards and truck courts, each at the pad height of the building it serves.
    paved: [
${map.paved.map(p => `      { id: ${j(p.id)}, z: ${p.z}, poly: ${j(p.poly)} },`).join('\n')}
    ],

    // Real OpenStreetMap footprints. Heights are estimates, not published figures.
    buildings: [
${map.buildings.map(building).join('\n')}
    ],

    // Trailer-rear targets at dock doors. heading is the way the rig faces when docked, away from the door.
    docks: ${j(map.docks)}
      .map(function (d) { return Object.assign({ tolPos: 0.8, tolAngle: 0.105 }, d); }),

    // Parking, charging, scale, start and stop targets for the tractor's rear-axle centre.
    slots: ${j(map.slots)}
      .map(function (s) { return Object.assign({ tolPos: 1.5, tolAngle: 0.14 }, s); }),

    // Course furniture: 'bumps' is a band across the road, width across by length along; 'barrels' are
    // point obstacles of radius r at each position in \`at\`.
    features: ${j(map.features)},

    // Named destinations for the missions and the GPS.
    sites: ${j(map.sites)},

    // Scenery the renderer and the GPS draw; not collidable.
    river: ${j(map.river)},
    railway: ${j(map.railway)},

    terrain: { x0: ${map.terrain.x0}, y0: ${map.terrain.y0}, cell: ${map.terrain.cell}, nx: ${map.terrain.nx}, ny: ${map.terrain.ny}, data: null },
  };

  const bytes = typeof Buffer !== 'undefined' ? Uint8Array.from(Buffer.from(TERRAIN, 'base64'))
    : Uint8Array.from(atob(TERRAIN), function (c) { return c.charCodeAt(0); });
  // Each byte is the sample's difference from left + up - upper-left; byte 0x80 escapes to a raw little-endian Int16.
  MAP.terrain.data = (${unpackTerrain.toString().replace(/\n/g, '\n  ')})(bytes, MAP.terrain.nx * MAP.terrain.ny, MAP.terrain.nx);

  // Ground height at any point, bilinear between samples and clamped at the edge of the field.
  MAP.heightAt = function (x, y) {
    const t = MAP.terrain;
    const fx = Math.min(t.nx - 1.001, Math.max(0, (x - t.x0) / t.cell));
    const fy = Math.min(t.ny - 1.001, Math.max(0, (y - t.y0) / t.cell));
    const i = Math.floor(fx), jy = Math.floor(fy), u = fx - i, v = fy - jy;
    const a = t.data[jy * t.nx + i], b = t.data[jy * t.nx + i + 1];
    const c = t.data[(jy + 1) * t.nx + i], d = t.data[(jy + 1) * t.nx + i + 1];
    return (a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v) / 10;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = MAP;
  else root.GameMap = MAP;
})(this);
`;
}

// ---------------------------------------------------------------- main

const started = Date.now();
const map = await build();
const text = emit(map, { date: new Date().toISOString().slice(0, 10), datum: Z_DATUM });
writeFileSync(OUT, text);
log(`\nmap.js: ${(text.length / 1024).toFixed(0)} KB, ${map.roads.length} roads, ${map.buildings.length} buildings, `
  + `${map.docks.length} docks, ${map.slots.length} slots, terrain ${map.terrain.nx}x${map.terrain.ny}`);
log(`${downloaded} downloads, ${((Date.now() - started) / 1000).toFixed(1)} s`);
