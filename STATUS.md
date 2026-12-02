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

## Integration (2026-12-01)

World, cab, audio, career UI, offline/CSP and the logic stream (`missions.js`, `sim.js` world v2) are merged and wired. The board starts real missions at their start slots. The HUD, cab nav, results, saves and audio cues read the `missions.js` contract. The mission bot is now `tests/missions.test.js` and runs in `make test`.

Defect found at integration: the browser added parked Semis to the collision world, but the bot drove without them. With them, missions 6, 8 and 9 crashed 4 s after the start and never finished, and mission 7 hit a neighbour. Each outbound slot had a parked Semi 4.2 m away. Rigs leave the row turning right, and a Semi left 12.6 m away on that side was still hit. `missions.js` now places the parked Semis in `Missions.world`, keeping clear of every slot (12 m, 17 m on the exit side). `world.js` draws that list. The outbound bench is 40 m longer at each end and carries 18 spare stalls (`kind: 'spare'`, generated in `tools/build-map.mjs`, none used by a mission); `missions.js` parks a Semi on each.

### What remains

- The middle of the outbound bench, where the mission rows stand, is still empty of parked Semis: rigs sweep it.
- Release bar in `docs/plan.md`: real devices, iOS Safari offline, frame time on hardware, and the audio pass to the owner's bar.
- Nobody has played a whole mission by hand in the browser. Only the bot has completed them, in Node.

### Drive feel (plan unit 9, first pass, 2026-12-01)

A reviewer saw mission 1 stay at 0 mph with W held. Through the real page (board, Go, keys or the Go pedal, 844×390 and 1280×720, fresh and resumed runs, source and built `dist/`) the rig moved on the first frame every time. One input-loss path was real: a key pressed and released between two frames never reached the sim, which a long frame (shader compile, chunk streaming) turns into a lost press. Keys now latch for one frame. The input and camera mapping in `index.html` was then tuned against the cohesion baseline; `sim.js` `PARAMS` are unchanged.

| Metric | Before | After |
| --- | --- | --- |
| Press and release inside one frame | Lost | Throttle 1 for a frame; rig moves |
| Key steer to 90%, parked / 60 mph | 0.37 / 0.37 s | 0.28 / 0.90 s |
| Key steer release to 10% | 0.33 s | 0.13 s (self-centres) |
| Steer after a 0.1 s key tap at 60 mph | 0.25 | 0.02 |
| Touch pad steer at 5% / 25% / 50% travel | 0.05 / 0.25 / 0.50 | 0 / 0.11 / 0.31 (dead zone and expo, full at the edge) |
| Brake key, first frame / 0.25 s | 1 / 1 | 0.55 / 0.76 (tap slows, hold stops hard) |
| Chase FOV jump on a 4° speed step | 4° in one frame | eased, 0.4 s time constant |
| Chase yaw lag | uncapped | capped at 0.3 rad |
| Cab head yaw into a full-lock turn | none | 0.075 rad; 0 with reduced motion |

### Cockpit UI pass (2026-12-01)

The HUD and cab nav read one next-manoeuvre and route-remaining value (`ui.js`), so the pill and cab screen agree. The section timer is a row in the objective card. Camera, sound and pause are 22 px icon buttons; Brake, Go and Steer keep one size in every view. Results drop empty or repeated highlights and lead with pay. The board scales at 1440×900 and shows 6 rows at 420 px height. Merged with the drive-feel and map/mission streams without conflicts; `tests/cockpit.test.js` needed no change. Not checked: very long nav text, real touch devices, reduced motion on the new UI.

### Next bottleneck

Play every mission by hand on the bar devices and tune fairness: par times, docking tolerances and warnings.

### Player-facing release bar (2026-12-01)

- **First run.** Contextual tips in the HUD, one at a time, worded for touch or keys: pedals, regen, camera, reverse. Each retires once the player shows the skill and is saved (`semi.hints.v1`). A scripted run learned all four in 26 s; after a reload none returned.
- **Settings sheet** (board footer and pause): speed units (default from locale, mph in the US and UK), steering sensitivity, pedal order and start camera, saved in `semi.settings.v1`.
- **Strings.** Every string in `ui.js` and `index.html` lives in the `T` table in `ui.js`; markup names them with `data-t`.
- **Accessibility.** Contrast measured over rendered desert frames (chase and top) for every visible text element: minimum 4.72:1, no failures, after Tesla red moved to #e31b22 for white text and the dim grey rose to #848c97. Reduced motion stops every CSS animation. Battery and par states add a word to the colour.
- Open: `cab.js`, `missions.js` and `audio.js` still show mph and their own strings. The metric distance counter once showed a stale `005 m` mid-roll in a screenshot.

## Robust state and pacing (2026-12-01)

`node tools/robust-probe.mjs [--dir dist] [--only saves,context,audio,pacing,boot,memory]` proves each item in headless Chrome (SwiftShader) and exits non-zero on a failure.

- **Saves.** The career record now carries `v: 1`; an unversioned pre-release record migrates to it. The run snapshot keeps the `v` that `missions.js` stamps, with a migration table in `ui.js` (empty: v1 is the first). A save that fails to parse, has the wrong shape, an unknown mission, or an unknown or future version moves to `semi.quarantine.<key>`, and the game starts clean. A future version is set aside, not downgraded. Thirteen injected cases pass, plus a legacy career with a v1 run that resumes.
- **WebGL context loss.** On `webglcontextrestored`, `world.restore()` bakes the sky and image-based light again, and `cabInt.restore()` repaints both screens. three.js re-uploads the geometry, chunks and canvas textures itself. After `loseContext` and `restoreContext` mid-drive: same draw calls (37), mean luminance 127.3 then 126.7, 9 chunks, cab screens drawn, no errors.
- **Audio.** `audio.resume()` now runs on state changes, every frame while the context is held (throttled to once a second), on `pageshow`, `focus`, and any tap or key. It stays off while the page is hidden. With the context suspended and no gesture, sound came back with gain 1. It stays suspended while hidden and comes back on return. iOS `interrupted` was not run on a device.
- **Pacing.** The loop was already right, so it is unchanged. Under a simulated vsync with jitter 0 / 0.4 ms at 120 Hz and 0 ms at 60 Hz, there were 79–81 steps per 80 expected (160/160 at 60 Hz) and never two in one frame. The drawn rig's worst frame-to-frame speed change was 0.36%, 0.24% and 0.16%. The cab camera once hopped about 0.1 m in one 120 Hz run; the drawn tractor did not. That points to terrain pitch under the eye, not the loop. Not confirmed.
- **First interactive frame** (built `dist/`, gzipped, 4x CPU, SwiftShader). The probe now reads a `first-frame` mark that `index.html` sets when the second frame starts; polling from the probe ran 1-3 s late behind long tasks, and it still prints that time for scale. Same session, same load (load average about 7.7 on 4 cores, so all numbers run high), two runs each:

  | | Fast 4G (60 ms, 9 Mbps) | Slow 4G (150 ms, 1.6 Mbps) | Transfer |
  |---|---|---|---|
  | Before (19346ae) | 3.90, 4.01 s | 6.26, 6.35 s | 519 KB |
  | After | 3.37, 3.11 s | 5.52, 5.88 s | 438 KB |

  Changes: the whole module graph is `modulepreload`ed (the import map moved into `<head>` ahead of it), so the network is done by about 0.56 s instead of 0.84 s; `map.js` terrain is packed as signed-byte residuals by `tools/build-map.mjs` (212 to 131 KB gzipped, lossless, checked by a round trip at generation); the board is built while the GPU compiles shaders. Where the rest goes (trace, Fast 4G): module evaluation about 1.15 s (world build 0.5-0.65 s with the sky bake 0.18 s, board 0.16-0.23 s), then the first frame about 1.2 s, of which 0.24 s is script and the rest SwiftShader drawing and compiling 9 programs on the CPU (this Chrome has no `KHR_parallel_shader_compile`). Audio is not fetched before the first frame. Texture painting already waits for idle time. Vercel compresses text responses itself; not checked against a deployment.
- **Memory**, after forced GC at the board, across two rounds of missions 1–3 (6 s of driving each):
  - Heap: 15.1 MB at boot, 17.5 MB after round 1, 17.7 MB after round 2.
  - Geometries 111, textures 9, programs 9 and chunks 33 after each round.

### Next bottleneck

Boot time: 3.1-3.4 s against 3 s on Fast 4G under heavy machine load; the remainder is mostly software-GPU frame cost, so a quiet-machine run or a real phone over 4G should decide whether more cutting is needed. Then a full career run and an iOS interruption on the owner's devices.

## Release integration (2026-12-01)

Player-facing, robust-state and brand streams are merged. `make verify check test build` and `node tests/cockpit.test.js` pass; `dist/` (44 files precached) served offline logged zero console or CSP errors at 844x390 touch and 1440x900 across board, first-run tip, settings, cab HUD, results and credits.

Remaining release-bar items: first interactive frame (3.1-3.4 s on Fast 4G against 3 s, see Robust state); owner device checks (iOS audio interruption, 20-minute thermal run, 120 Hz ProMotion, device matrix). Offline, Security and the full-career memory run are proven below. Next bottleneck: boot time, measured on a quiet machine or a phone.

Units and strings: `cab.js` and `audio.js` now take words and units from `ui.js` (`T.cab`, `T.sound*`, `fmt`); `ui.js` converts mph in mission text, and kWh/mi, for km/h players. Results highlights marked good carry a check mark. Distance counters no longer roll in a leading 0 (the "005 m" frame). Metric mode not viewed in a browser.

## Evidence

| Check | Result |
| --- | --- |
| `make verify check test build` | Pass. `test` runs `tests/sim.test.js` and `tests/missions.test.js`; `build` precaches 36 files |
| `node tests/sim.test.js` | Pass: 0–60 mph in 21.1 s; 1.70 kWh/mi; loaded 50–0 mph in 55 m |
| `node tests/missions.test.js` | Pass. All 9 missions complete with 3 stars and no collisions, the same times as before the parked Semis joined the collision world. Longest is 17.2 sim min (cap 20). Every run replays identically, both straight through and from a mid-mission snapshot. About 15 µs per `Missions.update`, 2 min 40 s wall time |
| `node tests/cockpit.test.js` | Pass on the merged branch. It now also checks: mission 1 spawns on its start slot; the HUD objective and the cab nav route come from the run; the drawn parked Semis are the colliding ones; pagehide saves the run where it stands |
| Perf along mission routes (built `dist/`, 844×390, SwiftShader) | 80 points sampled every 75 sim s from the bot's driven paths in all 9 missions, each in Cab, Top and Chase. Worst: 60 draws and 139k triangles (budgets 120 and 250k). Frame time not measured |
| Missions 1 and 6 played through the UI (built `dist/`) | Board, mission row and Go, then scripted keys for about 8 s. The rig spawned on its slot (mission 6 coupled). The HUD and cab nav showed the objective and route. Collisions: 0. `semi.run.v1` restored to the same mission |
| Offline and CSP (`robust-probe.mjs --dir dist --headers --only offline`) | The probe serves `dist/` with the `vercel.json` headers; all 5 reached the page and the vendor file was `immutable`. The service worker took control with 44 files cached. With the network off (a fetch failed), a reload started mission 1 and the bot drove it 25 sim s. 0 CSP violations, 0 console errors, 0 failed or off-origin requests. Control: an injected inline script and a fetch to example.com were both blocked and reported. Not checked on iOS Safari |
| Full career memory (`--only career`, `dist/`, 1280x720, forced GC per mission) | All 9 missions completed back to back through the page, 0 collisions, 0 errors. Heap 14.0 MB at the board, 17.8 after mission 1, 18.1 to 18.9 after missions 2 to 6, one spike of 21.7 after mission 7, then 18.9 and 19.0: it came back down, so no growth. Textures 9 and programs 9 throughout. Geometries 86 to 120 and chunks 18 to 36, set by the route. The bot's inputs go through `ui.step`; sim time is fast-forwarded, so thermal and frame time are not measured |
| WebGL loss mid-mission (`--only midloss`) | Context lost at 40 sim s, the bot drove 15 more sim s with it gone, then it was restored; mission 1 completed (0 collisions), rendering resumed (41 draw calls, 9 chunks), 0 errors |
| Map alignment | 11 overlays against satellite imagery, checked by eye |
| `node tools/robust-probe.mjs` | Pass: saves, context loss, audio, pacing and memory on source; boot on `dist/`. Numbers in Robust state and pacing above. `offline`, `career` and `midloss` run on `dist/` with `--headers` (see rows above) |
| Real devices | Not yet checked |

## References

- Validation mission: Zanegler, "Brand-New Tesla Semi Validation Pass" (https://youtu.be/SlwEIBttqyU), October 2026: 0–60, stop, U-turn, NVH speed bumps.
- Cab: the owner's four Shorts (q63DECWFRmA, -k2XQtwjdEM, zdnhqyzvv8I, eD2yZEHlzJ4) and the 2026 cab reports in `docs/fact-check.md`.
- Sound, from the owner's clips (analysis only, never shipped):
  - Inside the cab, 85% of the energy sits below 250 Hz, with a faint whine at 1.5–3.4 kHz rising under acceleration.
  - Outside is centred near 700 Hz, with whine ridges at 2–3.3 kHz.
  - Phones need the inside mix re-voiced above 150–250 Hz.
- Physics sources: `docs/fact-check.md` and the `sim.js` `PARAMS` comments.
