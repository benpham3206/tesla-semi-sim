# Plan to completion

Goal: `GOAL.md`. Design: `docs/adr/0001-factory-career.md`. Owner priorities, in order: game feel and replayability, then near-realism, then every device fast and smooth. UI follows the Stageshow principles (restraint, one focal object, motion with a cause, values that roll). Work follows the pstack worker rules and `AGENTS.md`.

## Done when

- [ ] Every mission plays start to finish by touch and keyboard. A scripted driver completes each one within 20 minutes of sim time (`tests/missions.test.js`).
- [ ] The map is generated at real scale from OpenStreetMap and USGS elevation by `tools/build-map.mjs`, with ODbL attribution in the game. Overlay images line up with satellite imagery.
- [ ] Every view stays at or under 120 draw calls and 250k triangles. Desktop and phone-emulated runs hold 60 fps at their pixel-ratio caps. The owner's iPhone holds 60 fps with `?debug=1`.
- [ ] `make verify check test build`, `node tests/cockpit.test.js` and the built `dist/` all pass.
- [ ] A fresh-eye UI review against the Stageshow checklist finds nothing material. `README.md`, `ARCHITECTURE.md` and `STATUS.md` describe reality.

## Units, in landing order

| # | Unit | Files | Depends on | Proof |
|---|---|---|---|---|
| 1 | Desert world look: sky, PBR, textures, shadows | `world.js`, `index.html` render section | — | Screenshots, draw budget, browser check |
| 2 | Real-scale map from OSM and DEM | `tools/build-map.mjs`, `map.js` | — | Overlay images, route time table |
| 3 | Sim world v2 and mission engine: terrain, spatial index, bumps and barrels, several trailers, couple and drop, cargo mass, routing, missions, scoring, save and resume | `sim.js`, `missions.js` | 2 (contract only) | Node checks, mission bot |
| 4 | Career UI: board, brief, objective HUD, section readouts, results, pause, save and resume | `ui.js`, wiring in `index.html` | 3 (API contract) | Browser screenshots, Stageshow review |
| 5 | 3D cab and camera feel: cab per references, live screens, nav map, spring chase camera, head motion | `cab.js`, wiring in `index.html` | 3 (route API) | Screenshots, frame budget |
| 6 | Audio pass: bus and compressor, surfaces, bumps, air, coupling, rewards, haptics | `audio.js`, wiring in `index.html` | — | Browser audio check |
| 7 | Streamed real-scale world: terrain chunks, roads, footprints, embankments, outbound rows, Megacharger, river, rail, skyline | `world.js` | 1, 2 | Draw budget along every route |
| 8 | Integration: merge 3–7, update the browser check for the career flow, add the mission bot | all | 3–7 | Full verify |
| 9 | Feel hillclimb: steering response, camera, pedal curves, reward beats, mission pacing | as found | 8 | Before/after numbers, owner play |
| 10 | Docs, attribution, real-device checklist, PR ready | docs | 9 | Owner iPhone run |

Units 3–6 run in parallel, each in its own git worktree (workflow wave 3). Unit 7 starts when units 1 and 2 land.

## Missions (v1)

1. Validation pass: a bobtail fresh off the line runs the 0–60, stop, U-turn and speed-bump circuit, from Zanegler's footage.
2. End of line to the outbound rows.
3. Megacharger top-up.
4. Cells next door: a campus trailer move with an unload.
5. Grade validation: loaded up USA Parkway to the summit and back.
6. Drop and hook at a TRIC warehouse.
7. First truck to the customer.
8. Live unload at a TRIC warehouse.
9. The longest real-scale delivery that fits the 20-minute cap.

The map worker sets destinations from measured route times.

## Release bar: what a Tesla product team would ship

The quality bar is an official Tesla release. The game must still never present itself as one. It carries the credit "Fan-made. Not affiliated with or endorsed by Tesla, Inc." and uses no Tesla logos; names appear as plain text only.

- [x] **Accessibility.** WCAG AA contrast over the scene. `prefers-reduced-motion` respected everywhere. Status colours safe for colour-blind players and paired with a shape or word. Every sound cue has a visual equivalent. Steering sensitivity, pedal layout and camera are adjustable.
- [x] **Units and language.** mph or km/h (mph by default in the US). All strings live in one table (`T` in `ui.js`). The cab screens, mission text and audio toasts read units and words from it; mission text stays in mph in `missions.js` and `ui.js` converts it for display.
- [x] **First run.** A guided first mission teaches the pedals, regen, reversing and the camera in under 60 seconds. Hints retire once the player shows the skill.
- [ ] **Robust state.** (`tools/robust-probe.mjs`)
  - [x] Saves are versioned with migrations.
  - [x] A corrupt save is detected and recovered without crashing.
  - [x] A lost WebGL context restores, also mid-mission: the sim kept running and the mission completed.
  - [ ] Audio recovers after interruptions such as calls, Siri or another app. Passes in Chrome; iOS needs the owner's check.
- [ ] **Performance.**
  - [x] 120 Hz ProMotion paced correctly (simulated 120 Hz vsync; owner to confirm on a ProMotion device).
  - [ ] First interactive frame under 3 s on a mid phone over 4G, measured. Measured 3.1-3.4 s (Fast 4G) and 5.5-5.9 s (Slow 4G) at 4x CPU in SwiftShader on a loaded machine.
  - [ ] No thermal throttling over a 20-minute mission on an iPhone (owner check).
  - [x] Memory stable over a full career run: all nine missions back to back through the page, bot-driven (`tools/robust-probe.mjs --only career`). Heap 17.8 MB after mission 1 and 19.0 after mission 9 (one 21.7 spike after mission 7, gone by mission 8); textures and programs flat at 9.
- [x] **Offline install.** A service worker caches the game so it launches from the home screen without network. Proven in headless Chrome on `dist/`; not on iOS Safari.
- [ ] **Device matrix.** iPhone, iPad, MacBook (Safari and Chrome) and Galaxy S24: touch, audio, frame time and layout signed off by the owner.
- [x] **Security.** A strict Content-Security-Policy and security headers in `vercel.json`. No third-party requests at runtime. Served headers match `vercel.json`; 0 violations and 0 off-origin requests in a driven mission; a control inline script and cross-origin fetch were blocked.
- [ ] **Credits and licences.** An in-game screen and `CREDITS.md` with OpenStreetMap (ODbL), elevation data, Three.js (MIT), each audio texture's licence and author, and the reference creators credited for inspiration.
- [ ] **Accuracy.** `docs/fact-check.md` lists every real-world claim the game makes (specs, factory layout, procedures, grades, distances) with source and confidence.
- [x] **Release assets.** Splash screen, app icons, Open Graph share image, a README hero GIF and screenshots, and a changelog.

## Not in v1

Ambient traffic, night and weather. Revisit after unit 9, with owner feedback.
