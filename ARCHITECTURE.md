# Architecture

## System flow

```text
Touch or keyboard input → command {steer, throttle, brake, gear} → sim.js step
→ state → index.html Three.js scene and HUD, interpolated between fixed steps
```

Each `sim.js` step runs a dynamic tractor–semitrailer model: two bodies pinned at an off-axle hitch, per-axle normal loads with longitudinal load transfer, load-sensitive tyre cornering stiffness saturating at the grip left beside braking or drive, aero, rolling and grade. `forces()` computes every force, `accelerations()` holds the equations of motion and `integrate()` advances the state at 240 Hz (four fixed substeps per 60 Hz step). Below 2.5 m/s the rig follows the kinematic model, so parking, coupling and docking stay exact; it blends to the tyre model by 5 m/s. Actuators sit in `step()`: brake-by-wire air brakes with dead time and lag (the trailer slower than the tractor), ABS, traction control, near-instant regen that tapers near full charge, and stability control that limits steering below the rollover or grip limit. Battery use, collision handling and mission logic follow. Every parameter in `PARAMS` is labelled published or estimated with its confidence.

## Components

- `sim.js` is pure and has no DOM access. It runs in Node and in the browser as a classic script, and exports through `module.exports` when available.
- `index.html` handles input, the Three.js scene and cameras, the HUD, and the saved best scores. It builds the scene once from `Sim.WORLD`, so the world has one definition. Its game script is an ES module. Frame pacing lives there too: a device tier read once at boot sets the pixel-ratio cap and shadow-map size, adaptive resolution sheds and restores pixel ratio against the measured refresh, and every shader compiles before the first frame. `?debug=1` shows frame time, pixel ratio, draw calls and triangles.
- `audio.js` owns sound. Licensed road, wind, air and coupling recordings in `assets/audio/` loop with Web Audio `loopStart`/`loopEnd`; the three motors are synthesized from wheel speed and torque. The cab and outside mixes crossfade by camera, and the cab rumble is re-voiced into 150-700 Hz for phone and laptop speakers. `buildEngine` works on any `BaseAudioContext`, so the mix can be rendered offline and measured.
- `vendor/three/` holds the Three.js 0.172.0 ES module build (`three.module.min.js` imports `three.core.min.js`) and its license. An import map in `index.html` names it `three`, so the game needs no bundler or CDN. 0.172 matches the cohesion reference, `TriMPham98/iron-man-flight-simulator`. Add-ons go in `vendor/three/addons/` only when a feature needs one.
- `manifest.webmanifest` and `icon.png` make the game installable to a phone home screen.
- `sw.js` makes the installed game launch offline. The build stamps it with every shipped file and a content hash, so each deploy installs a fresh cache and deletes the old one. Unbuilt, it caches nothing, so a local server never serves stale files. `index.html` registers it on HTTPS and localhost only.
- `tests/sim.test.js` uses Node assert for calibration and behavior contracts.
- `tests/cockpit.test.js` serves the repository over local HTTP, or checks a hosted URL, and drives touch, driving and audio in an isolated Chrome process. `vercel.json` runs `scripts/project/build` to package only the game assets in `dist/`.
- `scripts/project/build` copies the page, every root `*.js` module, `vendor/three/` and `assets/` when present. `build.mjs` then moves inline scripts and styles in `dist/index.html` into files, so the Content-Security-Policy in `vercel.json` needs no `'unsafe-inline'`. The import map must stay inline; the build fails until its hash in `script-src` matches. `vendor/` is served immutable for a year, so a Three.js upgrade must change the vendor path; the service worker precaches past the HTTP cache either way.

## Invariant

Physics never reads the DOM or frame time.

## Decisions

- The owner approved dropping open-from-disk in favour of ES modules, so add-ons such as the glTF loader are available without a bundler. ES modules do not load from `file://`; use a static server locally.
