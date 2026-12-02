# Goal

## Objective

Build a landscape 3D phone game, played in the browser, that feels like a short-session trucking simulator built around the Tesla Semi factory at Giga Nevada. Missions come from real Semi operations: drive new trucks off the line, road-test and charge them, haul freight between the campus, Tahoe-Reno Industrial Center warehouses and Sparks, couple and drop trailers, back into dock doors, and deliver a first truck to a customer. The truck should look and drive as close to the real one as a phone allows. See `docs/adr/0001-factory-career.md`.

## Success conditions

- `index.html` runs from any static host with no build step. The only dependency is Three.js, vendored as its ES module build and loaded through an import map. It needs Safari 16.4+ or Chrome 89+.
- The sim is playable by touch in landscape; portrait asks the player to rotate the phone. It can be added to the home screen and then launches fullscreen. The left thumb steers, the right controls acceleration and braking, D/R selects a gear, and reverse switches to a top-down docking view. Keyboard controls work on desktop.
- Physics uses a fixed 60 Hz timestep independent of frame rate.
- `tests/sim.test.js` checks 0–60 mph in 17–24 seconds at 82,000 lb GCW and about 1.4–2.0 kWh/mi at 55 mph on flat ground at full load. Tesla's 2026 specifications give 1.7 kWh/mi; the 20-second 0–60 mph figure comes from Tesla's earlier Semi page (see `docs/fact-check.md`).
- A heavier load stops in a longer distance, the trailer cuts inside the tractor in a turn, and climbing costs more power.
- Every mission takes at most 15–20 minutes for a competent player. A mission in progress survives the app being backgrounded or reloaded.
- The career has missions that unlock in order. Loading and unloading change the trailer's cargo mass, and the truck then drives heavier or lighter.

## Inputs

Touch and keyboard controls.

## Outputs

A rendered simulation and, per mission, a result with time against par, energy use, kWh/mi, collisions, cargo condition, precision, pay, score and a star rating. Career progress and best results are saved on the device.

## Constraints

The simulation must hold the display's refresh rate on current phones, tablets and desktops: device-tier pixel-ratio caps and adaptive resolution trade sharpness for frame rate before frames drop. Tesla does not publish a full vehicle model, so unknown parameters are explicit estimates in `sim.js` `PARAMS`.

## Non-goals

Accounts, multiplayer, and app-store packaging. Ambient traffic is out of scope until v1 of the career is playable; revisit then (ADR 0001).
