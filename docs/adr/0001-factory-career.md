# ADR 0001: A mission career built around the Tesla Semi factory

Status: accepted, 2026-11-28. Owner request: "study the Tesla Semi factory and make the game revolve around that… taking it out of the factory, delivering first truck to customer, loading/unloading. Max mission time 15–20 minutes. Fun to play like a trucking simulator."

## Decision

The game becomes a short-session trucking career set on a compressed map of Giga Nevada, the Tahoe-Reno Industrial Center (TRIC) and I-80 west toward Sparks. Each mission is a sequence of steps over one shared map. Progress is saved on the device.

## Why this shape

- Trucking sims are fun because of five things: a vehicle with weight, a skill to master (reversing a trailer into a door), a sense of place, light stakes (time, cargo, energy), and progress. Phones add a sixth: a session must survive a phone call.
- The real place gives the sense of place. Every mission comes from real Semi operations: new trucks leaving the line, the campus Megacharger, the Giga Nevada battery-pack shuttle, TRIC warehouse drop-and-hook and live unloads, and customer handovers (first deliveries at Giga Nevada in 2022; volume handovers on 24 September 2026). Research notes: `STATUS.md` references.
- **Real scale, near destinations.** Nothing is compressed. Distances, grades and building footprints are the real ones, because a compressed map stops being the place it claims to be. The 15–20 minute cap is met by choosing near destinations instead: every mission warehouse is a real one inside TRIC, not in Sparks. Measured round trips are 7–21 minutes (see `STATUS.md`). Sparks is 25 km of I-80 away and does not fit, so the customer sits at the Patrick interchange, 9 km west.
- **Fiction.** Customer companies are fictional. Real customer brands imply endorsement. Real places and roads stay, because they give the game its sense of place and are public geography.

## Map contract

The map lives in `map.js`, a classic script like `sim.js`, so Node checks and the browser share one definition. It is data first. The physics, missions and renderer all derive from it.

`map.js` is generated, not written: `node tools/build-map.mjs` rebuilds it from OpenStreetMap geometry and USGS elevation, caching its downloads under `tools/.cache`. Change the generator, never the output. The file carries the attribution the licences require.

- Units are metres. x points east and y points south, the same convention as `sim.js`. Heading is in radians from +x.
- Elevation is z, in metres above the Semi Factory pad, which `map.js` records as 1409.4 m above sea level.
  - Road vertices carry their surface z. Paved areas and buildings carry a flat z.
  - `terrain` is a height sample every 32 m over `bounds`, stored as base64 Int16 decimetres and read through `MAP.heightAt(x, y)`, the one height function physics and the renderer share. It is blended into road and apron surfaces within 70 m, so the ground meets them.
- `roads` are polylines `{ id, name, width, speed, pts: [[x, y, z]...] }`. A divided road is one entry per carriageway, with `-wb`, `-eb`, `-nb` or `-sb` for the direction of travel. Ramps are short roads that overlap the roads they join.
- `paved` areas are flat aprons and lots. `buildings` are real footprint polygons with an estimated height.
- `docks` are trailer-rear targets. Their heading is the way the rig faces when docked.
- `slots` are parking, charging, scale, start, stop and turnaround stops, each with a kind.
- `features` are course furniture: `bumps` strips across a road, `barrels` as point obstacles.
- `sites` name the destinations the missions and the GPS use.
- **The layout is no longer a guess.** OpenStreetMap way 1494498034 and satellite imagery put the Semi Factory about 1 km north-north-west of the main Gigafactory building, not south of it. Its dock doors face north onto the truck court, and the generator derives docks and aprons from that real footprint.

## Missions (v1)

Most missions unlock in order. Each has a par time, pay, and a star rating built from time, cargo condition, collisions, energy and precision.

| # | Mission | Steps | Measured time (real scale) |
| --- | --- | --- | --- |
| 1 | End of line | Drive a new truck from the line to its slot in the outbound rows | 6.9 min |
| 2 | Validation pass | Bobtail circuit from Zanegler's footage: NVH bump strips, U-turn at the barrels, stop box in the staff car park, 0–60 on the Milan Drive straight, park | 14.0 min |
| 3 | Top-up | Start low, charge at a campus Megacharger (time-compressed), park in the outbound rows | 11.6 min |
| 4 | Cells next door | Couple at the Gigafactory docks, haul to a Semi Factory dock door, unload, drop | 15.3 min |
| 5 | Drop and hook | Loaded trailer to the Milan Drive warehouse, drop, hook an empty, return | 11.5 min |
| 6 | First truck | Customer-livery Semi on I-80 to Clark Ridge Beverage Co. at the Patrick interchange, stop on the handover mark | 17.1 min |
| 7 | Live unload | At the Milan Drive warehouse: back into the assigned door, unload, sign, leave | 14.5 min |
| 8 | Beverage run | Full load via the USA Parkway weighbridge to Clark Ridge's door; docking allowance trimmed to stay under 20 min | about 19.5 min |
| 9 | Grade validation | Loaded climb up USA Parkway, turning 6 km in, and back; inspired by reported loaded grade testing near Giga Nevada | 18.6 min |

Times come from `tools/build-map.mjs` route measurement (posted limits, grade-limited speed at 500 kW, junction allowance, manoeuvre minutes). The Waltham Way warehouse (12.6 km round trip) and the full summit run (21.7 min) exceed the cap and stay out of v1.

Loading and unloading change the trailer's cargo mass. The truck then really drives heavier or lighter.

## Consequences

- `GOAL.md` replaces the single route with this career. It drops "a large open map" from the non-goals, because the map is now about 11 km × 3.5 km.
- **Physics cost.** World queries (collisions, on-road, elevation) need a spatial index, so each physics step costs the same anywhere on the map.
- **Rendering cost.** The renderer streams the map by area. Terrain, roads and props are merged per area within a draw-call budget, and a horizon skyline stays fixed.
- **Saving.** A mission in progress is saved every few seconds and when the page is hidden, so it can resume after a phone call.
- **Not decided yet.** Ambient highway traffic stays out of scope for now. Revisit it after v1 is playable: an empty highway is the most likely "not alive" complaint.

## Revisit when

- Satellite imagery or an official site plan shows the Semi factory's real position or the grade up to the plateau.
- Players report that a mission is too long or too empty, through timing data or owner feedback.
