# Status

## Current goal

A short-session trucking career around the Tesla Semi factory at Giga Nevada, on a real-scale map, held to an official-release quality bar (`GOAL.md`, `docs/adr/0001-factory-career.md`, `docs/plan.md`). The owner's priorities, in order: game feel and replayability, then near-realism, then speed on every device. The bar devices are iPhone, iPad and Mac (Galaxy S24 too). UI follows the Stageshow principles, and work follows the pstack worker rules.

## Checkpoint (2026-11-28, owner usage limit)

Work paused at the owner's request. Everything finished is on `claude/tender-gauss-7mpaoy` (draft PR #5), and unfinished streams are on pushed backup branches.

### Landed on the main branch

| Unit | Commit | Notes |
| --- | --- | --- |
| ES modules, Three.js 0.172, adaptive resolution, warm-up, `?debug=1` | 0c36916 | |
| Dynamic tractor–trailer model: tyres, air-brake lag, regen, ABS, traction control, stability control | 4b122aa | Calibration unchanged; sourced parameters |
| Career ADR, plan, release bar | 912cb1b, 29f6244, 183b389 | |
| Fact-check of every real-world claim | 610e9ae | `docs/fact-check.md` |
| Performance probe | 81f43a0 | `tools/perf-probe.mjs`; baseline timings came from a busy machine |
| Desert sky, PBR light, generated textures, rig shadows | d956e40 | On the old small map; boot time over target (software rendering) |
| Licensed audio textures (16 files, 584 KB) | 34dc652 | `assets/audio/CREDITS.md`, `loops.json` |
| Real-scale map from OSM and USGS elevation | this commit | `node tools/build-map.mjs` (deterministic); 14 × 7.6 km; mission times measured in the ADR |

### On backup branches, not yet merged

| Branch | State | Next step |
| --- | --- | --- |
| `claude/tender-gauss-7mpaoy-career-ui` | Career board, brief, HUD, pause, results, saved runs. Built, then fixed after review. | Merge at integration. Codes against the missions contract in the wave-3 workflow script. |
| `claude/tender-gauss-7mpaoy-logic-wip` | `sim.js` world v2 (spatial index, several trailers, bumps and barrels) committed; `missions.js` and the mission bot are work in progress. | Finish `missions.js` against the real-scale `map.js` ids (ADR mission table), then the bot must complete every mission in 20 sim minutes or less. |
| `claude/tender-gauss-7mpaoy-offline-csp` | Service worker, strict CSP and security headers, build that moves inline scripts out. Verified offline and with zero CSP violations. | Merge after `index.html` settles. Keep the 5-line registration block. Rebuild the import-map hash if it changes. |

### Not started or lost at the pause

- **3D cab and camera stream:** no commits. Restart from the wave-3 workflow brief (`cab` stream).
- **Audio stream:** no commits. Restart, now with `assets/audio/` and the reference analysis below.
- **Streamed real-scale world (plan unit 7):** waits for `world.js` (landed) and the real map (landed). Ready to start.

### Resume recipe

1. Re-run the wave-3 workflow for the `logic`, `cab` and `audio` streams only, against current `main`. The career UI is done.
2. Start the streamed real-scale world (`world.js` on `map.js` `heightAt` and footprints). Defer texture generation past the first frame to fix boot time.
3. Integrate:
   - Merge the UI, logic, cab, audio and offline-csp branches.
   - Remove the `TESLA` text from the cab wheel.
   - Add the in-game "Fan-made. Not affiliated with or endorsed by Tesla, Inc." credit.
   - Ship `map.js` and `assets/` in the build.
   - The lead updates `tests/cockpit.test.js` for the career flow and promotes the mission bot to `tests/missions.test.js`.
4. Audio pass to the owner's bar:
   - Hybrid three-motor whine and gear mesh from the vehicle model, plus the recorded textures.
   - Inside and outside mixes crossfaded by camera.
   - Re-voiced for small speakers.
   - Render clips for the owner to judge on iPhone, iPad and Mac.
5. Release-bar checklist in `docs/plan.md`, then the owner's device sign-off.

## Evidence

| Check | Result |
| --- | --- |
| `make verify check test` | Pass |
| `node tests/sim.test.js` | Pass: 0–60 mph in 21.1 s; 1.70 kWh/mi; loaded 50–0 mph in 55 m |
| `node tests/cockpit.test.js` | Pass after integration of world, cab, audio, career UI and offline/CSP, with the logic branch's `missions.js` and `sim.js` served alongside (not yet merged) |
| `tools/perf-probe.mjs` (built `dist/`) | Worst 48 draws, 107k triangles across 4 profiles and 3 views; budgets 120 and 250k |
| Map alignment | 11 overlays against satellite imagery, checked by eye |
| Offline install and CSP | Built `dist/` with the `vercel.json` headers: `node tests/cockpit.test.js` passes under the CSP (integration, with logic-branch `missions.js`/`sim.js` served alongside). Offline reload not re-checked after integration; not checked on iOS Safari |
| Real devices | Not yet checked |

## References

- Validation mission: Zanegler, "Brand-New Tesla Semi Validation Pass" (https://youtu.be/SlwEIBttqyU), October 2026: 0–60, stop, U-turn, NVH speed bumps.
- Cab: the owner's four Shorts (q63DECWFRmA, -k2XQtwjdEM, zdnhqyzvv8I, eD2yZEHlzJ4) and the 2026 cab reports in `docs/fact-check.md`.
- Sound, from the owner's clips (analysis only, never shipped):
  - Inside the cab, 85% of the energy sits below 250 Hz, with a faint whine at 1.5–3.4 kHz rising under acceleration.
  - Outside is centred near 700 Hz, with whine ridges at 2–3.3 kHz.
  - Phones need the inside mix re-voiced above 150–250 Hz.
- Physics sources: `docs/fact-check.md` and the `sim.js` `PARAMS` comments.
