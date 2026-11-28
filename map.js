// Map of Giga Nevada, the Tahoe-Reno Industrial Center and I-80 toward Sparks: data only, shared by physics,
// missions and rendering. See docs/adr/0001-factory-career.md for the contract and the compression choices.
// Units: metres. x east, y south (sim.js convention). z is elevation above the Clark interchange (I-80 exit 32).
// Compression versus the real place: I-80 2.5x, TRIC 1.5x, the factory campus about 1:1.
(function (root) {
  'use strict';

  const MPH = 0.44704;
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const CAMPUS_Z = 75, WALTHAM_Z = 15, SPARKS_Z = 50;
  const N = -Math.PI / 2, S = Math.PI / 2, E = 0, W = Math.PI;   // headings

  // I-80 falls about 47 m from Sparks to Clark (~0.2% real, ~0.6% compressed): z = -0.006 x on the highway.
  const i80z = x => -0.006 * x;

  const MAP = {
    version: 1,
    bounds: [-7900, -900, 3300, 2700],   // drivable limit; terrain and skyline extend beyond for the view

    roads: [
      { id: 'i80', name: 'I-80', width: 26, speed: 65 * MPH, pts: [
        [-7800, 0], [-6900, -60], [-6200, -120], [-5400, -60], [-4800, 0], [-4100, 70], [-3500, 90], [-2900, 40],
        [-2560, 0], [-1800, -70], [-1200, -100], [-500, -40], [0, 0], [600, 30], [1200, 40], [3300, 60],
      ].map(([x, y]) => [x, y, i80z(x)]) },

      // Exit 32, USA Parkway (SR 439), climbing about 3-4% from the river to the plateau.
      { id: 'exit32', name: 'Exit 32 ramp', width: 12, speed: 35 * MPH, pts: [[-420, -24, 2.5], [-200, 10, 1.2], [40, 50, 0.4], [120, 90, 1]] },
      { id: 'usa-pkwy', name: 'USA Parkway', width: 20, speed: 55 * MPH, pts: [[120, 90, 1], [250, 600, 18], [450, 1200, 42], [520, 1500, 52]] },
      { id: 'electric-ave', name: 'Electric Avenue', width: 14, speed: 35 * MPH, pts: [[520, 1500, 52], [1200, 1650, 66], [1700, 1750, 74], [1850, 1760, CAMPUS_Z]] },

      // Campus ring: west, inner (between the main building and the Semi factory), south (test straight), east.
      { id: 'campus-west', name: 'Campus West', width: 14, speed: 15 * MPH, pts: [[1850, 1753, CAMPUS_Z], [1850, 2430, CAMPUS_Z]] },
      { id: 'campus-inner', name: 'Battery Way', width: 14, speed: 15 * MPH, pts: [[1850, 1885, CAMPUS_Z], [2750, 1885, CAMPUS_Z]] },
      { id: 'campus-south', name: 'Test Straight', width: 14, speed: 40 * MPH, pts: [[1850, 2430, CAMPUS_Z], [2750, 2430, CAMPUS_Z]] },
      { id: 'campus-east', name: 'Campus East', width: 14, speed: 15 * MPH, pts: [[2750, 1885, CAMPUS_Z], [2750, 2430, CAMPUS_Z]] },

      // Exit 28, Patrick: ramp approached westbound, then Waltham Way south to the TRIC warehouse.
      { id: 'exit28', name: 'Exit 28 ramp', width: 12, speed: 35 * MPH, pts: [[-2150, -45, 12.9], [-2380, 20, 11], [-2540, 80, 6], [-2560, 110, 6]] },
      { id: 'waltham-way', name: 'Waltham Way', width: 14, speed: 35 * MPH, pts: [[-2560, 110, 6], [-2540, 300, 10.5], [-2520, 570, WALTHAM_Z]] },

      // Westbound weigh station near milepost 24.5 (real), a pull-through lane on the north side.
      // An island separates it from the highway; both ends overlap the westbound lanes.
      { id: 'scale-lane', name: 'Weigh station', width: 10, speed: 15 * MPH, pts: [
        [-4400, 28], [-4600, -25], [-4950, -30], [-5250, -48]].map(([x, y]) => [x, y, i80z(x)]) },

      // Exit 21, Vista Boulevard, to the fictional customer distribution centre in east Sparks.
      { id: 'exit21', name: 'Exit 21 ramp', width: 12, speed: 35 * MPH, pts: [[-6650, -70, i80z(-6650)], [-6900, 10, 42], [-7060, 80, 45], [-7080, 110, 45.5]] },
      { id: 'vista-blvd', name: 'Vista Boulevard', width: 16, speed: 35 * MPH, pts: [[-7080, 110, 45.5], [-7060, 400, 48], [-7040, 730, SPARKS_Z]] },
    ],

    // Ramps are simplified to at-grade junctions: no overpasses, and a ramp may cross the opposite lanes in plan.

    // Flat aprons, lots and yards at their own z.
    paved: [
      { id: 'main-apron', poly: box(1950, 1800, 2420, 1878), z: CAMPUS_Z },
      { id: 'eol-apron', poly: box(1857, 1960, 2000, 2210), z: CAMPUS_Z },
      { id: 'semi-apron', poly: box(2340, 1892, 2660, 1960), z: CAMPUS_Z },
      { id: 'outbound-lot', poly: box(2000, 2220, 2743, 2423), z: CAMPUS_Z },
      { id: 'waltham-yard', poly: box(-2960, 560, -2290, 650), z: WALTHAM_Z },
      { id: 'waltham-drop', poly: box(-2960, 650, -2810, 900), z: WALTHAM_Z },
      { id: 'sparks-apron', poly: box(-7430, 722, -6890, 820), z: SPARKS_Z },
    ],

    // Boxes in plan with height h above their base z. ASSUMPTION: the Semi factory stands south of the main
    // building; public sources do not say which side (ADR 0001). The end-of-line bay is the gap between the three
    // Semi factory boxes, open to the west.
    buildings: [
      { id: 'gigafactory', name: 'Gigafactory Nevada', kind: 'factory', rect: [1950, 1450, 3050, 1800], h: 32, z: CAMPUS_Z },
      { id: 'semi-n', name: 'Semi Factory', kind: 'factory', rect: [2000, 1960, 2650, 2065], h: 24, z: CAMPUS_Z },
      { id: 'semi-s', name: 'Semi Factory', kind: 'factory', rect: [2000, 2105, 2650, 2210], h: 24, z: CAMPUS_Z },
      { id: 'semi-line', name: 'Semi Factory', kind: 'factory', rect: [2032, 2065, 2650, 2105], h: 24, z: CAMPUS_Z },
      { id: 'guard', name: 'Gate house', kind: 'kiosk', rect: [1780, 1772, 1792, 1782], h: 4, z: 74 },
      { id: 'mega-cabinets', name: 'Megacharger cabinets', kind: 'charger', rect: [2652, 2232, 2662, 2330], h: 3, z: CAMPUS_Z },
      { id: 'waltham', name: 'Waltham Way Logistics', kind: 'warehouse', rect: [-2800, 650, -2300, 900], h: 14, z: WALTHAM_Z },
      { id: 'sparks-dc', name: 'High Desert Beverage Co.', kind: 'warehouse', rect: [-7400, 820, -6950, 1050], h: 13, z: SPARKS_Z },
    ],

    // Trailer-rear targets at dock doors; heading is the way the rig faces when docked (away from the door).
    docks: [
      ...[2100, 2140, 2180, 2220, 2260].map((x, i) => ({ id: `giga-${i + 1}`, site: 'gigafactory', x, y: 1800, heading: S })),
      ...[2400, 2440, 2480, 2520].map((x, i) => ({ id: `semi-${i + 1}`, site: 'semi-factory', x, y: 1960, heading: N })),
      ...[-2700, -2660, -2620, -2580, -2540, -2500, -2460, -2420].map((x, i) => ({ id: `waltham-${i + 1}`, site: 'waltham', x, y: 650, heading: N })),
      ...[-7350, -7310, -7270, -7230, -7190, -7150].map((x, i) => ({ id: `sparks-${i + 1}`, site: 'sparks-dc', x, y: 820, heading: N })),
    ].map(d => ({ tolPos: 0.8, tolAngle: 6 * Math.PI / 180, ...d })),

    // Stops: x, y is the tractor rear-axle centre target (sim.js state x, y) with the heading to face.
    slots: [
      { id: 'eol-start', kind: 'spawn', x: 2022, y: 2085, heading: W },
      ...[2080, 2120, 2160, 2200, 2240, 2280].map((x, i) => ({ id: `outbound-${i + 1}`, kind: 'park', x, y: 2290, heading: N })),
      ...[2250, 2280, 2310].map((y, i) => ({ id: `mega-${i + 1}`, kind: 'charge', x: 2630, y, heading: E })),
      { id: 'test-box', kind: 'stop', x: 2500, y: 2430, heading: E },
      { id: 'scale', kind: 'scale', x: -4800, y: -29, heading: W },
      { id: 'handover', kind: 'stage', x: -6930, y: 770, heading: N },
      ...[-2930, -2890, -2850].map((x, i) => ({ id: `waltham-drop-${i + 1}`, kind: 'drop', x, y: 760, heading: N })),
    ].map(s => ({ tolPos: 1.5, tolAngle: 8 * Math.PI / 180, ...s })),

    sites: [
      { id: 'campus', name: 'Giga Nevada campus', gate: [1786, 1760], area: box(1840, 1440, 3060, 2440) },
      { id: 'gigafactory', name: 'Gigafactory docks', gate: [2180, 1885], area: box(1950, 1800, 2420, 1878) },
      { id: 'semi-factory', name: 'Semi Factory docks', gate: [2480, 1885], area: box(2340, 1892, 2660, 1960) },
      { id: 'waltham', name: 'Waltham Way Logistics', gate: [-2520, 570], area: box(-2960, 560, -2290, 900) },
      { id: 'sparks-dc', name: 'High Desert Beverage Co.', gate: [-7040, 730], area: box(-7430, 722, -6890, 1050) },
      { id: 'scale', name: 'I-80 weigh station', gate: [-4600, -25], area: box(-5000, -40, -4600, -20) },
    ],

    // Scenery the GPS and renderer use; not collidable. The river and the Union Pacific line run north of I-80.
    river: [[-7900, -190], [-6200, -230], [-4800, -130], [-3000, -60], [-2000, -170], [-500, -120], [600, -80], [3300, -60]],
    railway: [[-7900, -120], [-6200, -170], [-4800, -75], [-3000, -20], [-2000, -120], [-500, -80], [600, -45], [3300, -30]],
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = MAP;
  else root.GameMap = MAP;
})(this);
