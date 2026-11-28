# ADR 0001: A mission career built around the Tesla Semi factory

Status: accepted, 2026-11-28. Owner request: "study the Tesla Semi factory and make the game revolve around that… taking it out of the factory, delivering first truck to customer, loading/unloading. Max mission time 15–20 minutes. Fun to play like a trucking simulator."

## Decision

The game becomes a short-session trucking career set on a compressed map of Giga Nevada, the Tahoe-Reno Industrial Center (TRIC) and I-80 west toward Sparks. Each mission is a sequence of steps over one shared map. Progress is saved on the device.

## Why this shape

- Trucking sims are fun because of five things: a vehicle with weight, a skill to master (reversing a trailer into a door), a sense of place, light stakes (time, cargo, energy), and progress. Phones add a sixth: a session must survive a phone call.
- The real place gives the sense of place. Every mission comes from real Semi operations: new trucks leaving the line, the campus Megacharger, the Giga Nevada battery-pack shuttle, TRIC warehouse drop-and-hook and live unloads, and customer handovers (first deliveries at Giga Nevada in 2022; volume handovers on 24 September 2026). Research notes: `STATUS.md` references.
- **Compression.** I-80 is compressed 2.5× and TRIC 1.5×. The campus stays at about real scale. At real scale the factory-to-Sparks run alone is 17–22 minutes before docking. Compressed, the longest mission is about 13–18 minutes with docking. That meets the 15–20 minute cap and keeps highway stretches from dragging.
- **Fiction.** Customer companies are fictional. Real customer brands imply endorsement. Real places and roads stay, because they give the game its sense of place and are public geography.

## Map contract

The map lives in `map.js`, a classic script like `sim.js`, so Node checks and the browser share one definition. It is data first. The physics, missions and renderer all derive from it.

- Units are metres. x points east and y points south, the same convention as `sim.js`. Heading is in radians from +x.
- Elevation is z, in metres above the Clark interchange (I-80 exit 32).
  - Road vertices carry their surface z. Paved areas and buildings carry a flat z.
  - Terrain off the roads is a deterministic function that meets every road and paved edge exactly.
- `roads` are polylines `{ id, name, width, speed, pts: [[x, y, z]...] }`. Ramps are short roads that overlap the roads they join.
- `paved` areas are flat aprons and lots. `buildings` are boxes; openings, such as the end-of-line bay, are separate boxes around a gap.
- `docks` are trailer-rear targets. Their heading is the way the rig faces when docked.
- `slots` are parking, charging, scale and handover stops, each with a kind.
- `sites` name the destinations the missions and the GPS use.
- **Decision about the unknown layout.** Public sources do not say which side of the main Gigafactory the Semi factory stands on. The map puts it south of the main building, and this is labelled as an assumption in the data.

## Missions (v1)

Most missions unlock in order. Each has a par time, pay, and a star rating built from time, cargo condition, collisions, energy and precision.

| # | Mission | Steps | Expected time |
| --- | --- | --- | --- |
| 1 | End of line | Drive a new truck out of the end-of-line bay to its slot in the outbound rows | 4–6 min |
| 2 | Road test | Reach 40 mph on the campus test straight, stop in the box on regen and brakes, return | 5–7 min |
| 3 | Top-up | Start at 25%, park at a Megacharger stall, charge to 80% (time-compressed), park in the outbound rows | 5–7 min |
| 4 | Cells next door | Couple at the main building's docks, haul to the Semi factory's dock door, unload, drop the trailer | 7–10 min |
| 5 | Drop and hook | Haul a loaded trailer down USA Parkway and I-80 to the Waltham Way warehouse, drop it, hook an empty one, return | 12–16 min |
| 6 | First truck | Drive a customer-livery Semi to the customer's Sparks distribution centre and stop on the handover mark | 12–15 min |
| 7 | Live unload | At Waltham Way: check in at the gate, back into the assigned door, unload, sign, leave | 10–14 min |
| 8 | Sparks beverage run | Full load from the campus to the Sparks distribution centre's door. Stop on the westbound weigh-station scale on the way | 15–20 min |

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
