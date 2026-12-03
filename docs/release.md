# Release definition: Tesla Semi Sim 1.0

This file says what "ready for release" means. A release is ready only when every item below is checked and has evidence. `docs/plan.md` keeps the build plan and the release bar. This file adds the polish bar and the owner's sign-off. If the two disagree, this file wins.

Owner decisions are marked **Decision**. An agent does not make them.

## The release

- Version 1.0.0, tagged on `main`, with a `CHANGELOG.md` entry.
- Served from one public HTTPS URL (Vercel) that installs to the home screen and plays offline.
- **Decision:** the public name and URL. "Tesla Semi Sim" uses a trademark as the title. The fan-made credit is on the board and in Credits, but the name is still the owner's risk.
- **Decision:** the day to make the URL public. Publishing is a one-way door.

## How polished: the bar

The bar is an official Tesla product release, as `docs/plan.md` says. In practice, a stranger opens the link on an iPhone and plays a mission to the end without one moment that looks unfinished, feels wrong, or needs an explanation.

### Feel

- Every mission plays to the end by touch on an iPhone and by keyboard on a Mac. The owner played each one by hand. A scripted driver also completes each one, with 3 stars and 0 collisions (`tests/missions.test.js`).
- The rig never floats, sinks, jumps or snags: no step at a junction, a ramp or an apron edge, and no wheel off the drawn surface. Roads meet at one height (PR #8).
- Steering, pedals and the camera respond on the first frame and feel the same at 60 Hz and 120 Hz.
- Par times are fair: a competent first-time player gets 2 stars, and 3 stars needs a clean, quick run.
- Docking and coupling tolerances are strict enough to matter, and the guide makes them learnable in under 3 tries.

### Look

- The cab matches the target look in `~/Reference/tesla-semi-mockups/cab-screens-v3.png`. The owner judges it.
- Every view (cab, chase, top) at 844×390, 1180×820 and 1440×900 has no clipped text, no overlap, no unstyled state and no placeholder.
- A fresh-eye Stageshow review of the board, brief, HUD, pause, results, settings and credits finds nothing material.
- The world reads as Giga Nevada and TRIC: buildings, aprons, parked Semis and road furniture in their real places. No empty middle on the outbound bench.

### Sound

- The audio pass meets the owner's bar: three-motor whine, cab and outside mixes, re-voiced for phone speakers. The owner signs it off on iPhone, iPad and Mac.
- Sound comes back after a call, Siri or a switch to another app, on iOS.

### Speed

- 60 fps steady on the owner's iPhone in every view, and 120 Hz paced on ProMotion. `?debug=1` shows it.
- First interactive frame under 3 s on a mid phone over 4G, measured on a real phone.
- No thermal throttling over a 20-minute mission on an iPhone.
- Memory stays flat over a full career (already proven in headless Chrome).

### Trust

- Saves survive reload, backgrounding, a corrupt record and a version change (already proven).
- Strict CSP, no third-party requests at runtime (already proven).
- Credits and licences complete in game and in `CREDITS.md`. Every real-world claim is in `docs/fact-check.md` with a source.
- No Tesla logos. Names in plain text only.

## Checks that must pass

| Check | Command or method |
| --- | --- |
| Repository, unit, mission and build | `make verify check test build` |
| Cockpit in Chrome | `node tests/cockpit.test.js` |
| Robust state, offline, career memory | `node tools/robust-probe.mjs` and `--dir dist --headers` |
| Device matrix | Owner: iPhone, iPad, MacBook (Safari, Chrome), Galaxy S24. Touch, audio, frame time, layout |
| Hand play | Owner: all 9 missions, by touch |

## Not in 1.0

Accounts, multiplayer, app-store packaging, more missions, weather, night.
