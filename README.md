# Tesla Semi Sim

Tesla Semi Sim is a landscape 3D phone game, played in the browser, where you couple a trailer, drive a short route, manage speed and battery, and reverse into a loading dock.

**Play:** https://tesla-semi-sim.vercel.app

![A white electric semi drives down a desert road in the chase view.](assets/brand/readme/hero.gif)

| Career board | Cab view | Chase view |
| --- | --- | --- |
| ![Career board with the first mission brief.](assets/brand/readme/career.png) | ![Inside the cab with the speed and map screens.](assets/brand/readme/cab.png) | ![The chase camera behind the trailer.](assets/brand/readme/chase.png) |

Fan-made. Not affiliated with or endorsed by Tesla, Inc. Names appear as plain text only.

## Run

Run `python3 -m http.server` and browse to `http://localhost:8000`. The game is an ES module, so opening `index.html` straight from disk does not work. Add `?debug=1` to show frame time, pixel ratio, draw calls and triangles.

On a phone, hold it in landscape. Use Share → Add to Home Screen to launch it fullscreen with its own icon.

New shifts start in the Cab view. The centered wheel follows steering. The left screen shows live instruments; the right shows the route. Reverse switches to the top-down docking view.

Sound starts when you tap **Start shift**. Use **SND** or **M** to turn it on or off. Lift off the accelerator while moving to hear regenerative braking. In Cab view, the left screen shows **REGEN**. Sound goes quiet in portrait or when you switch apps. If sound is on but does not return, tap **CAM** or a pedal.

## Host on Vercel

The Vercel project is `tesla-semi-sim`. `vercel.json` runs `scripts/project/build` and serves `dist/`. The build copies only the game assets, so project instructions and tests are not public web files. No package install or framework is required. Run `make build` to check the package locally. The deployed game installs a service worker, so it launches from the home screen without network, and `vercel.json` sets a strict Content-Security-Policy. If you edit the import map in `index.html`, the build prints the new hash to put in `vercel.json`.

## Brand assets

`assets/brand/` holds the app icons (180, 192 and 512 px plus a maskable 512), iOS launch images, and the 1200 x 630 share image. All come from renders of the game scene; none contains a logo. `assets/brand/readme/` holds the README media and is left out of the build. The images were captured in headless Chromium with SwiftShader, so the speeds in the hero clip reflect its slow frames, not real driving.

## Controls

| Input | Action |
| --- | --- |
| Touch | Steer with the left pad; press BRAKE and GO with the right thumb; tap D/R to change gear, CAM for camera, SND for sound. |
| Left/right arrows or A/D | Steer. |
| Up arrow or W | Accelerate. |
| Down arrow or S | Brake. |
| R | Toggle between drive and reverse. |
| C | Cycle the Chase, Cab and Top cameras. Reverse always uses the top-down docking view. |
| M | Toggle sound. |
| P or Esc | Pause. Switching to another window also pauses. |
| F | Toggle fullscreen. |

## Verify

Run `make verify && make test`. `make test` includes `node tests/missions.test.js`, which drives all 9 missions and takes about 3 minutes.

For the cockpit, touch, and sound checks, run `node tests/cockpit.test.js` with Node 22 or newer and Chrome installed. Set `CHROME_BIN` if Chrome is in a custom location. Pass a site URL as the first argument to check a hosted build instead. The check opens an isolated headless browser and saves screenshots in a temporary folder. It checks phone and tablet layouts and the browser audio signal. It does not check speakers, frame rate, or touch feel on real devices.

For runtime cost, run `node tools/perf-probe.mjs` with Playwright installed. Add `--dist` to probe the built package. It plays a scripted shift under iPhone, iPad, Galaxy and desktop profiles and reports frame time, draw calls, triangles, heap, pixel ratio, startup time and bytes per camera view. It flags more than 120 draws, more than 250k triangles, or a desktop p95 frame over 16.7 ms. Headless Chromium draws with SwiftShader on the CPU, so treat the counts as reliable and the timings as a same-machine regression signal, not a device benchmark. `tools/perf-baseline.json` holds the first recorded run.

Read `GOAL.md`, `ARCHITECTURE.md`, `STATUS.md`, and `AGENTS.md` for project context and working rules.
