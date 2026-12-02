# Architecture

## System flow

```text
Touch or keyboard input → command {steer, throttle, brake, gear} → sim.js step
→ state → index.html Three.js scene and HUD, interpolated between fixed steps
```

Each `sim.js` step runs a dynamic tractor–semitrailer model: two bodies pinned at an off-axle hitch, per-axle normal loads with longitudinal load transfer, load-sensitive tyre cornering stiffness saturating at the grip left beside braking or drive, aero, rolling and grade. `forces()` computes every force, `accelerations()` holds the equations of motion and `integrate()` advances the state at 240 Hz (four fixed substeps per 60 Hz step). Below 2.5 m/s the rig follows the kinematic model, so parking, coupling and docking stay exact; it blends to the tyre model by 5 m/s. Actuators sit in `step()`: brake-by-wire air brakes with dead time and lag (the trailer slower than the tractor), ABS, traction control, near-instant regen that tapers near full charge, and stability control that limits steering below the rollover or grip limit. Battery use, collision handling and mission logic follow. Every parameter in `PARAMS` is labelled published or estimated with its confidence.

## Components

- `sim.js` is pure and has no DOM access. It runs in Node and in the browser as a classic script, and exports through `module.exports` when available.
- `index.html` is the bootstrap: input, the fixed 60 Hz loop, the Three.js renderer, the exterior rig and the cameras. Small delimited wiring blocks connect the ES modules below. It loads `map.js`, `ground.js`, `sim.js` and `missions.js` as classic scripts. Runs step against `Missions.world(map)`.
- `ui.js` owns the career: board and brief, in-drive HUD, pause, results, the saved run (`semi.run.v1`) and career progress (`semi.career.v1`). It drives each run only through the `missions.js` contract and feeds the cab nav screen, the beacon and the audio cues. The board footer carries the fan-made disclaimer and opens the Credits dialog, whose content mirrors `CREDITS.md`.
- `cab.js` builds the WebGL cab interior: merged low-poly shell, A-pillars, mirror heads, a wheel and two canvas-textured screens (driving display and heading-up nav map). No brand text or logos.
- `ground.js` is the one ground. It grades the terrain to meet roads, aprons, buildings, rail and the river, and `heightAt` returns exactly what is drawn: the road or apron, else the ground mesh's own triangle. `world.js` draws it, `missions.js` hands it to the physics for grades, and `index.html` and `traffic.js` stand vehicles on it.
- `traffic.js` runs semis, box trucks, pickups and cars on the public roads near the player. Each keeps its lane and follows the vehicle or rig ahead with the Intelligent Driver Model. Vehicles spawn and leave 350 to 1500 m away. Their outlines go into `Missions.world(map).movers` each frame, so the rig can hit them; Node runs have no traffic.
- `world.js` streams the real-scale `map.js` world in 512 m chunks around the camera, with a coarse far ground, road and skyline, with Nevada speed limit signs (MUTCD R2-1) along each road, and exposes `heightAt`, `far` and `obstacles`. It draws the parked Semis that `Missions.world(map).parked` places, so what the player sees is what collides.
- `missions.js` holds the mission table, the step machine and the collision world (`Missions.world(map)`: buildings, parked Semis, bumps, barrels). It is pure, so `tests/missions.test.js` drives every mission in Node against the same world the browser steps.
- `audio.js` owns sound. Licensed road, wind, air and coupling recordings in `assets/audio/` loop with Web Audio `loopStart`/`loopEnd`; the three motors are synthesized from wheel speed and torque. The cab and outside mixes crossfade by camera, and the cab rumble is re-voiced into 150-700 Hz for phone and laptop speakers. `buildEngine` works on any `BaseAudioContext`, so the mix can be rendered offline and measured.
- `vendor/three/` holds the Three.js 0.172.0 ES module build (`three.module.min.js` imports `three.core.min.js`) and its license. An import map in `index.html` names it `three`, so the game needs no bundler or CDN. 0.172 matches the cohesion reference, `TriMPham98/iron-man-flight-simulator`. Add-ons go in `vendor/three/addons/` only when a feature needs one.
- `manifest.webmanifest` and the icons in `assets/brand/` make the game installable to a phone home screen.
- `sw.js` makes the installed game launch offline. The build stamps it with every shipped file and a content hash, so each deploy installs a fresh cache and deletes the old one. Unbuilt, it caches nothing, so a local server never serves stale files. `index.html` registers it on HTTPS and localhost only.
- `tests/sim.test.js` uses Node assert for calibration and behavior contracts.
- `tests/missions.test.js` is a scripted driver (pure pursuit, Dubins line-ups, reverse docking). It fails unless all 9 missions complete, the longest takes at most 20 sim minutes, and each run replays identically straight through and from a mid-mission snapshot. Its times set par (ADR 0001).
- `tests/cockpit.test.js` serves the repository over local HTTP, or checks a hosted URL, and drives touch, driving and audio in an isolated Chrome process. `vercel.json` runs `scripts/project/build` to package only the game assets in `dist/`.
- `scripts/project/build` copies the page, every root `*.js` module, `vendor/three/` and `assets/` when present. `build.mjs` then moves inline scripts and styles in `dist/index.html` into files, so the Content-Security-Policy in `vercel.json` needs no `'unsafe-inline'`. The import map must stay inline; the build fails until its hash in `script-src` matches. `vendor/` is served immutable for a year, so a Three.js upgrade must change the vendor path; the service worker precaches past the HTTP cache either way.

## Invariant

Physics never reads the DOM or frame time.

## Decisions

- The owner approved dropping open-from-disk in favour of ES modules, so add-ons such as the glTF loader are available without a bundler. ES modules do not load from `file://`; use a static server locally.
