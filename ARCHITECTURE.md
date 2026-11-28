# Architecture

## System flow

```text
Touch or keyboard input → command {steer, throttle, brake, gear} → sim.js step
→ state → index.html Three.js scene and HUD, interpolated between fixed steps
```

Each `sim.js` step applies the longitudinal force model `m a = F_drive − F_brake − F_roll − F_air − m g sinθ`, battery use and regeneration, a kinematic tractor–trailer model with an off-axle hitch, collision handling, and mission logic.

## Components

- `sim.js` is pure and has no DOM access. It runs in Node and in the browser as a classic script, and exports through `module.exports` when available.
- `index.html` handles input, the Three.js scene and cameras, the HUD, audio, and the saved best scores. It builds the scene once from `Sim.WORLD`, so the world has one definition. Its game script is an ES module. Frame pacing lives there too: a device tier read once at boot sets the pixel-ratio cap and shadow-map size, adaptive resolution sheds and restores pixel ratio against the measured refresh, and every shader compiles before the first frame. `?debug=1` shows frame time, pixel ratio, draw calls and triangles.
- `vendor/three/` holds the Three.js 0.172.0 ES module build (`three.module.min.js` imports `three.core.min.js`) and its license. An import map in `index.html` names it `three`, so the game needs no bundler or CDN. 0.172 matches the cohesion reference, `TriMPham98/iron-man-flight-simulator`. Add-ons go in `vendor/three/addons/` only when a feature needs one.
- `manifest.webmanifest` and `icon.png` make the game installable to a phone home screen.
- `tests/sim.test.js` uses Node assert for calibration and behavior contracts.
- `tests/cockpit.test.js` serves the repository over local HTTP, or checks a hosted URL, and drives touch, driving and audio in an isolated Chrome process. `vercel.json` runs `scripts/project/build` to package only the game assets in `dist/`.

## Invariant

Physics never reads the DOM or frame time.

## Decisions

- The owner approved dropping open-from-disk in favour of ES modules, so add-ons such as the glTF loader are available without a bundler. ES modules do not load from `file://`; use a static server locally.
