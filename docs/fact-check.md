# Fact check: real-world claims in Tesla Semi Sim

This file lists every real-world claim the game makes, or will make under `docs/plan.md`. Each claim has the value, a source, a confidence and how the game uses it. The bar is an official Tesla release.

Checked on 28 November 2026 against commit `183b389`. "Committed map" means `map.js` at that commit: the compressed v1 map from ADR 0001. "Real-scale map" means `tools/build-map.mjs`, unit 2 of the plan. It is still in progress and not committed at `183b389`.

## How to read this

Confidence:

- **H**: a primary source (Tesla, a regulator, the law), or two independent reliable reports that agree.
- **M**: one reliable secondary source, OpenStreetMap (OSM), elevation data, or what a video shows.
- **L**: an estimate, an inference, or a single forum or social post.

Status: **OK** means the game matches the source. **Differs** means the game contradicts the best evidence. **Est.** means the value is an estimate with no direct source.

Evidence limits:

- tesla.com, electrek.co, electrive.com and ccjdigital.com could not be fetched from this session. Spec claims rest on search excerpts of trade press quoting Tesla's spec sheet. Before release, a person should read [tesla.com/semi](https://www.tesla.com/semi) and [Tesla's Semi charging page](https://www.tesla.com/support/charging/semi-charging) directly.
- Map facts come from the OSM extract and elevation tiles cached by `tools/build-map.mjs`, plus one satellite overlay checked by eye.
- The validation pass comes from 65 frames and the description of the video. Its audio was not reviewed.

## Not affiliated

Tesla Semi Sim is fan-made. It is not affiliated with, sponsored by or endorsed by Tesla, Inc. It uses no Tesla logos. Tesla and Semi appear as plain text only, to name the truck the game is about. Customer companies in the game are fictional.

Open points against this rule:

- The cab's steering-wheel hub draws the word `TESLA` in spaced capitals (`index.html`, the wheel SVG). It is plain text, but it sits where the real truck carries its logo. Consider removing it.
- The game does not yet show the "Fan-made. Not affiliated with or endorsed by Tesla, Inc." credit. The plan's release bar requires it.

## Contradictions to fix

These are the findings most likely to change the game.

| # | Claim in the game | Best evidence | Fix |
|---|---|---|---|
| 1 | The Semi factory stands south of the main Gigafactory (ADR 0001, committed map) | OSM maps the "Tesla Semi Factory" about 860 m north and 470 m west of the main building's centre. The satellite overlay matches. ([OSM way 1494498034](https://www.openstreetmap.org/way/1494498034)) | The real-scale map already uses OSM. Update ADR 0001's assumption. |
| 2 | The main Gigafactory is 1,100 m east-west by 350 m: about 4.1M sq ft | OSM footprint is 2.0M sq ft, about 307 m east-west by 925 m north-south. Reports say a 1.9M sq ft footprint. ([OSM way 422015619](https://www.openstreetmap.org/way/422015619), [Wikipedia](https://en.wikipedia.org/wiki/Gigafactory_Nevada)) | The real-scale map uses the OSM footprint. |
| 3 | USA Parkway is 55 mph and climbs 3–4% | OSM tags most segments 45 mph, some 35, one 55. Elevation data gives grades up to the builder's 6% cap. ([OSM](https://www.openstreetmap.org/), [Mapzen Terrarium tiles](https://github.com/tilezen/joerd)) | Take speed per segment from OSM. Do not cap grades below the real ones without saying so. |
| 4 | The campus sits 75 m above the Clark interchange | Elevation data puts the Semi factory about 111 m, and the main building about 130 m, above exit 32 | The real-scale map uses the elevation data. |
| 5 | The campus Megacharger has 3 stalls east of the outbound lot | OSM shows 4 Megacharger stalls at the south end of the main building, and a second Megacharger area beside the Semi factory. Four stalls were reported in 2021–2022. ([OSM node 11842514466](https://www.openstreetmap.org/node/11842514466), [OSM way 1537226073](https://www.openstreetmap.org/way/1537226073), [Electrek](https://electrek.co/2021/10/12/tesla-deploying-first-megacharger-charge-tesla-semi-electric-truck/), [Drive Tesla Canada](https://driveteslacanada.ca/semi/tesla-megacharger-installation-giga-nevada-wraps-up-construction)) | The real-scale map uses the 4 OSM stalls. |
| 6 | `GOAL.md` says Tesla publishes "under 2 kWh/mi" | Tesla's February 2026 spec sheet says 1.7 kWh/mi for both trims. "Under 2" is the older wording. | Update `GOAL.md`. The sim already gives 1.70. |
| 7 | Simulated range | 822 kWh at the sim's 1.70 kWh/mi gives about 484 mi. Tesla claims 500 mi. | Acceptable. Say "up to 500 mi" only as Tesla's claim. |

## Truck specifications

| Claim | Value | Source | Conf. | Status | How the game uses it |
|---|---|---|---|---|---|
| Trims | Standard Range and Long Range | [Electrek, final specs, Feb 2026](https://electrek.co/2026/02/09/tesla-reveals-final-semi-specs-with-two-trims-ahead-of-customer-deliveries/), [Overdrive](https://www.overdriveonline.com/battery-electric/article/15816649/tesla-semi-final-specs-range-power-fast-charging) | H | OK | The sim models Long Range only |
| Range | 325 mi (SR), 500 mi (LR), at 82,000 lb | Same | H | OK | Not shown. The sim gives about 484 mi |
| Max gross combination weight | 82,000 lb (37,195 kg) | Same. The extra 2,000 lb over 80,000 comes from [23 USC 127(s)](https://www.law.cornell.edu/uscode/text/23/127), confirmed by [FHWA](https://ops.fhwa.dot.gov/freight/pol_plng_finance/policy/fastact/tswprovisions2019) | H | OK | "Full 82,000 lb" load in `sim.js` `LOADS` |
| Curb weight | Under 20,000 lb (SR), 23,000 lb (LR) | [Electrek, Feb 2026](https://electrek.co/2026/02/09/tesla-reveals-final-semi-specs-with-two-trims-ahead-of-customer-deliveries/), [Teslarati](https://www.teslarati.com/tesla-reveals-major-info-semi-heads-toward-mass-production/) | H | OK | `tractorMass` 10,430 kg (23,000 lb) |
| Energy use | 1.7 kWh/mi | Same | H | OK | `tests/sim.test.js` checks 1.4–2.0 at 55 mph, full load. Result: 1.70 |
| Usable battery | 822 kWh (LR), 548 kWh (SR) | CARB Executive Order A-374-0095, signed 15 April 2026, via [Electrek](https://electrek.co/2026/05/08/tesla-semi-battery-size-822-kwh-548-kwh-carb-official/) and [InsideEVs](https://insideevs.com/news/795266/tesla-semi-official-battery-capacity/) | H | OK | `batteryKWh` 822 |
| Peak drive power | 800 kW (LR). CARB lists 525 kW for SR | Same, plus [electrive](https://www.electrive.com/2026/02/10/tesla-semi-officially-boasts-800-kw-power-output/). Outlets disagree on whether 800 kW also applies to SR. | H for LR | OK | `peakPower` 800 kW |
| Drivetrain | Three motors on the drive tandem | [Overdrive](https://www.overdriveonline.com/battery-electric/article/15816649/tesla-semi-final-specs-range-power-fast-charging) | H | OK | Sound uses three detuned motor voices |
| One drive axle disconnects at cruise | Reported | [Electrek, Jay Leno episode](https://electrek.co/2026/03/23/tesla-semi-jay-leno-garage-new-details-production-specs/). Not reconfirmed in this check. | M | Not modelled | None |
| 0–60 mph at full weight | About 20 s | Tesla's own page: "Fully loaded, 37k kg GCW, 0–60 mph 20 seconds" ([tesla.com en_GB reserve page](https://tesla.com/en_GB/semi/reserve)). Not repeated in 2026 spec-sheet reports. | M | OK | `tests/sim.test.js` checks 17–24 s. Result: 21.1 s |
| 0–60 mph empty (bobtail) | 5 s was claimed at the 2017 unveil | [Fox News, 2022](https://www.foxnews.com/auto/first-tesla-semis-delivered-tech-mystery.amp) | L | Not checked | The planned validation-pass mission runs a bobtail 0–60. The sim's bobtail time is untested. Do not quote a figure. |
| Speed up a 5% grade | "Motorway speed limit," fully loaded | [tesla.com en_GB reserve page](https://tesla.com/en_GB/semi/reserve) | M | Not checked | Grade missions. Worth a sim check. |
| Electric steering assist, physical column | Cybertruck-derived electric assist, no steer-by-wire | [Electrek, Leno episode](https://electrek.co/2026/03/23/tesla-semi-jay-leno-garage-new-details-production-specs/) | M | OK | Steering model |
| Turning circle | Standard Range is "comparable to a Model 3 or Model Y" | [InsideEVs](https://insideevs.com/news/790849/jay-leno-drives-tesla-semi/) | M | Est. | `maxSteer` 0.78 rad (45°) on a Long Range wheelbase. The sim gives a 13.0 m tractor radius. |

## Charging

| Claim | Value | Source | Conf. | Status | How the game uses it |
|---|---|---|---|---|---|
| Megacharger peak power | Up to 1.2 MW per truck, over MCS 3.2 | [Tesla Semi charging support page](https://www.tesla.com/support/charging/semi-charging) (search excerpt), [Overdrive](https://www.overdriveonline.com/battery-electric/article/15816649/tesla-semi-final-specs-range-power-fast-charging) | H | Planned | Top-up mission charge rate |
| Charge speed | Up to 60% in 30 minutes. Depends on charge level, temperature and a second truck sharing the cabinet. | Same | H | Planned | Mission 3 charges 25% to 80%, time-compressed. 55% of 822 kWh in about 27 minutes fits the claim. |
| Older charge claim | 70% in 30 minutes | Earlier Tesla claim, noted as superseded in [Overdrive](https://www.overdriveonline.com/battery-electric/article/15816649/tesla-semi-final-specs-range-power-fast-charging) | H that it was claimed | Superseded | Do not use |
| One cabinet serves two posts | Shared cabinet | [Electrek, May 2026](https://electrek.co/2026/05/01/tesla-semi-charging-business-megacharger-basecharger-pricing/) via research note | M | Planned | Charging rate could drop when a second stall is busy. Not modelled. |
| Giga Nevada campus Megacharger | 4 stalls, first seen October 2021, finished 2022 | [Electrek](https://electrek.co/2021/10/12/tesla-deploying-first-megacharger-charge-tesla-semi-electric-truck/), [Drive Tesla Canada](https://driveteslacanada.ca/semi/tesla-megacharger-installation-giga-nevada-wraps-up-construction), OSM nodes at the main building's south end | H | Differs (committed map), OK (real-scale map) | Campus Megacharger slots |
| Power of the campus stalls | Unknown. A 2026 report says first-generation (MC1) units topped out at 750 kW. A 2022 drone-footage report said the Nevada site reaches 1.5 MW. | Search excerpts only; [electrive, July 2026](https://electrive.com/2026/07/22/tesla-opens-first-public-1-2-mw-megacharger-for-semi-in-california) for MC1. The 1.5 MW report's outlet was not pinned. | L | Est. | If the game shows a kW figure at this site, label it an estimate or use 1.2 MW as "up to." |
| Second campus Megacharger beside the Semi factory | An OSM area tagged "Megacharger" | [OSM way 1537226073](https://www.openstreetmap.org/way/1537226073) | M | Not used | Possible extra charging stop |
| Regen stops near full charge | Regen tapers to zero between about 90% and 100% | Forum report only ([TMC](https://teslamotorsclub.com/tmc/threads/tesla-semi-is-ill-conceived.102405/post-2430747)). Tesla cars behave this way. | L | Est. | `regenFullSOC` 0.9. Missions start at 90% so lift-off regen works at once. |

## Dynamics estimates

Tesla publishes no vehicle model. `sim.js` marks every value below as an estimate. The game should not present them as Tesla data.

| Claim | Game value | Source | Conf. | How the game uses it |
|---|---|---|---|---|
| Wheelbase, steer axle to drive-tandem centre | 4.9 m | Unpublished. Long Range has a longer wheelbase than Standard Range. | L | Geometry, turning |
| Bobtail axle split | About 10.5k lb steer, 12.5k lb drive | No source | L | `tractorCG` 2.24 m |
| Axle loads at 82,000 lb | 12.0k / 35.4k / 34.6k lb | Federal 12k / 34k / 34k plus the EV allowance ([23 USC 127](https://www.law.cornell.edu/uscode/text/23/127)) | M | Tyre loads |
| Tyre cornering stiffness | 0.15 per degree per unit load | [FHWA-RD-89-227](https://rosap.ntl.bts.gov/view/dot/933/dot_933_DS1.pdf) | M | `corneringCoeff` |
| Dry peak friction | 0.8 | [NHTSA TP-121V-05](https://www.nhtsa.gov/sites/nhtsa.gov/files/documents/tp-121v-05_tag.pdf), truck tyre literature | M | `mu` |
| Tractor yaw inertia | 42,000 kg·m² | [Vehicle System Dynamics, 2023](https://www.tandfonline.com/doi/pdf/10.1080/00423114.2023.2276767), [MDPI](https://www.mdpi.com/2075-1702/10/8/716) | M | `tractorYawInertia` |
| Centre-of-gravity heights | 1.0 m tractor, 1.4 m empty van, 2.1 m loaded | [Trucknews](https://www.trucknews.com/health-safety/the-science-behind-truck-rollovers-and-how-to-prevent-them/1003200255) for the van. None for the Semi. | L | Rollover |
| Rollover threshold, loaded van | 0.33 g | [UMTRI](https://comt.ca/english/programs/trucking/Stability/UMTRI%20Rollover%20of%20Heavy%20Commercial%20Vehicles%201999.pdf), [FHWA](https://www.fhwa.dot.gov/policy/otps/truck/wusr/fig07_2desc.cfm) | M | `rollCompliance` |
| Air-brake timing limits | Tractor chamber to 60 psi in 0.45 s or less; release in 0.55 s or less | [49 CFR 571.121](https://www.law.cornell.edu/cfr/text/49/571.121) | H | Upper bound for the brake lag |
| Brake lag in the game | Tractor 0.10 s + 0.15 s; trailer 0.30 s + 0.25 s | Inside the legal limits. The values themselves are estimates. | L | Brake model |
| Loaded tractor stop from 60 mph | 250 ft or less at GVWR (since the 2009 rule) | [74 FR 37122](https://www.govinfo.gov/link/fr/74/37152), [NHTSA](https://www.nhtsa.gov/document/121stoppingdistancefrpdf) | H | Brake sizing. The sim stops a full rig from 50 mph in 55 m, which scales to about 260 ft from 60 mph with lag. |
| Regen power at the wheels | 450 kW | Unpublished. Sized to hold 45–55 mph down a 6% grade at full weight, which matches a fleet report ([Covenant](https://www.covenantlogistics.com/insights/covenant-logistics-puts-the-tesla-semi-to-the-test-on-one-of-americas-toughest-grades)) | L | `regenPower` |
| Lift-off regen is the main brake | Drivers rarely touch the brake pedal | [FreightWaves](https://www.freightwaves.com/news/everything-i-got-right-and-wrong-about-the-tesla-semi-after-finally-driving-one) | M | One-pedal driving, `liftRegen` 1 |
| Steering ratio | 5 turns lock to lock, so about 20:1 | Turns: [TeslaNorth, citing MotorTrend](https://teslanorth.com/2026/10/06/veteran-trucker-tesla-semi/). Ratio: inferred. | M / L | `maxSteer`, steering rate |
| Driver eye point | Centred, about 2.6 m high | AASHTO truck eye height 2.33 m ([FHWA](https://www.fhwa.dot.gov/programadmin/y2kgb.cfm)). Semi seat sits further forward than in diesels ([Overdrive](https://www.overdriveonline.com/equipment/video/15821332/tesla-semi-walkaround-video-shows-panoramic-cab-design)) | L | Cab camera |
| Empty 53 ft dry van | 7,000 kg, 16.2 m | Common industry figure | M | `trailerMass`, `trailerLength` |

## Factory and campus

| Claim | Value | Source | Conf. | Status | How the game uses it |
|---|---|---|---|---|---|
| Location | Tahoe-Reno Industrial Center (TRIC), Storey County, Nevada | [Wikipedia](https://en.wikipedia.org/wiki/Gigafactory_Nevada) | H | OK | Setting |
| Address | 1 Electric Avenue, Sparks, NV | OSM tags on the main building, [NDEP permit](https://ndep.nv.gov/uploads/documents/ap3692-4630-directors-review.pdf). OSM gives ZIP 89437; the research note gives 89434. | M | Not shown | None. Do not show a ZIP code. |
| Main Gigafactory footprint | About 1.9M sq ft (2018). OSM outline 2.0M sq ft. | [Las Vegas Review-Journal photo caption, 2018](https://www.reviewjournal.com/business/teslas-nevada-gigafactory-ahead-of-economic-impact-expectations-1543280/attachment/the-tesla-gigafactory-east-of-reno-nev-seen-on-tuesday-dec-4-2018-employs-more-than-7000-employees-the-gigafactory-currently-sits-on-a-1-9-million-square-foot-footprint-and-boosts-5-5-mi-2/), [OSM way 422015619](https://www.openstreetmap.org/way/422015619) | H | Differs (committed map) | Building box |
| Main Gigafactory floor area | 5.3–5.5M sq ft across floors; sources differ | [Wikipedia](https://en.wikipedia.org/wiki/Gigafactory_Nevada), [Electrek](https://electrek.co/2022/10/03/tesla-expand-gigafactory-nevada/) | M | Not shown | None |
| Semi factory size | About 1.7M sq ft. The OSM outline measures 1.69M sq ft. | [Autoblog](https://www.autoblog.com/news/tesla-finally-starts-semi-production-nine-years-after-reveal), [OSM way 1494498034](https://www.openstreetmap.org/way/1494498034) | H | OK (committed boxes total 1.74M sq ft) | Building boxes |
| Semi factory position | North-west of the main building, across a campus road | OSM outline, checked against satellite imagery | M | Differs (committed map) | Campus layout |
| Building heights | 21–32 m | Read from shadows in imagery. Not published. | L | Est. | Rendering only |
| First truck off the high-volume line | 29 April 2026 | [Electrek](https://electrek.co/2026/04/29/tesla-semi-first-truck-high-volume-production-line/) | H | Not shown | Story text |
| Factory launch and volume handovers | 24 September 2026 "Semi Rollout" event at Giga Nevada. About a dozen customers took trucks or documents. | [Electrek](https://electrek.co/2026/09/25/tesla-semi-volume-production-launch-nevada-factory/), [electrive](https://www.electrive.com/2026/09/25/tesla-begins-series-deliveries-of-the-semi/) | H | Planned | "First truck" mission theme |
| First production delivery | 1 December 2022, at Giga Nevada, to PepsiCo, from the pilot line | [CBS News](https://www.cbsnews.com/news/tesla-electric-semis-delivered-to-pepsico-nevada-factory), [TechCrunch](https://techcrunch.com/2022/12/01/tesla-reveals-long-awaited-semi-truck-and-begins-first-deliveries) | H | Planned | Story text. Name no real customer in play. |
| Capacity | Designed for 50,000 a year. Installed capacity 25,000 a year (Q3 2026). Output undisclosed. | [FreightWaves](https://www.freightwaves.com/news/tesla-semi-enters-volume-production-as-2027-rollout-approaches), [TeslaNorth](https://teslanorth.com/2026/10/21/tesla-q3-2026-deck-6-things/) | H | Not shown | Say "designed for" if the game quotes 50,000 |
| Outbound rows of new trucks | New Semis stand in rows beside the factory | [EVwire](https://evwire.com/p/55-tesla-semi-nevada-factory-production-ramp), Zanegler video frames | M | OK | Mission 2 parking rows |
| End-of-line bay facing west | Not documented | None | L | Est. | Mission start point. Label as invented. |
| Campus test straight at 40 mph | Not documented. The Zanegler course is a perimeter loop, not a straight. | None | L | Est. | Committed map's test straight |
| Campus speed limit 15 mph | Not documented | None | L | Est. | Committed map campus roads |
| Battery-pack shuttle to Fremont | Semis haul packs daily. Over 20,000 packs by March 2024. Under 300 mi. | [Teslarati](https://www.teslarati.com/tesla-semi-shipped-over-20k-battery-packs-from-giga-nevada) | H | Planned | "Cells next door" and haul missions |

## Roads, exits and speed limits

| Claim | Value | Source | Conf. | Status | How the game uses it |
|---|---|---|---|---|---|
| Nevada exit numbers | Equal the milepost | [AARoads](https://www.aaroads.com/guides/i-080-nv/) | H | OK | Distances |
| Exit 32 | USA Parkway (SR 439), at Clark | OSM junction ref 32, [AARoads](https://www.aaroads.com/guides/i-080-nv/) | H | OK | Campus access |
| Exit 28 | Patrick | OSM junction ref 28 | H | OK | Warehouse and customer access |
| Exits 23, 22, 21 | Mustang, Lockwood, Vista Boulevard | OSM junction refs | H | OK | Committed map uses exit 21 for the customer |
| I-80 speed limit | 65 mph from Mustang (exit 23) to Orchard (exit 38), since spring 2023. Was 70. | [NDOT via 2 News](https://www.2news.com/news/speed-limits-to-be-lowered-on-section-of-i-80-east-of-sparks/article_0c95f512-ce7a-11ed-a1c5-5b54902186ab.html), [Fallon Post](https://www.thefallonpost.org/article/4993,speed-limits-to-be-lowered-on-section-of-i-80-east-of-sparks), OSM | H | OK | `i80` speed 65 mph |
| I-80 limit west of Mustang (exits 21–23) | 65 mph in OSM nearby; not confirmed for that stretch | OSM | M | Probably OK | Committed map only |
| Separate truck limit on Nevada interstates | None | [FHWA table](https://ops.fhwa.dot.gov/freight/freight_analysis/nat_freight_stats/docs/13factsfigures/table3_16.htm), dated | M | OK | Same limit for the Semi |
| USA Parkway limit | Mostly 45 mph, some 35, one 55 mph section | OSM `maxspeed` tags on SR 439 | M | Differs (committed 55) | Road speed |
| Electric Avenue limit | 35–50 mph by segment | OSM | M | Committed 35 is in range | Road speed |
| Waltham Way | A real TRIC road. It runs along the south side of I-80 between exits 32 and 28. Warehouses sit on it. | OSM, [Cushman & Wakefield listing, 3300 Waltham Way](https://www.cushmanwakefield.com/en/united-states/properties/for-lease/warehousedistribution/nv/mccarran/3300-waltham-way/s120738499-279008-l) | H | OK | Warehouse missions |
| Westbound I-80 weigh station near milepost 24.5 | A state scale, "Sparks (Fernley)" | [Coops Are Open](https://coopsareopen.com/nevada-truck-scale-555.html) | M | Committed map only | Scale stop on the Sparks run |
| CAT Scale at the ONE9 Travel Center, USA Parkway | A private certified scale, CAT site 3446 | [OSM node 12094860353](https://www.openstreetmap.org/node/12094860353), [CAT Scale locator](https://catscale.com/cat-scale-locator/?single=3446) | M | Real-scale map | Scale stop |
| Patrick on-ramp is short and backs up | Tesla and Storey County agreed to extend it | [Fernley Reporter](https://www.fernleyreporter.com/article/5606,storey-county-tesla-partner-to-extend-i-80-patrick-on-ramp) | M | Not used | Possible merge mission |
| Electric Avenue meets USA Parkway at a signal | Opposite East Britain Drive | [Fernley Reporter](https://www.fernleyreporter.com/article/5115,storey-county-approves-contract-with-ndot-for-traffic-signals-on-usa-parkway) | M | Not modelled | Junction |
| River and railway | The Truckee River and the Union Pacific line run beside I-80 | [Wikipedia, Clark](https://en.wikipedia.org/wiki/Clark,_Nevada), OSM | H | OK | Scenery |

## Elevation, grades and distances

| Claim | Value | Source | Conf. | Status | How the game uses it |
|---|---|---|---|---|---|
| Clark interchange elevation | 4,259 ft (1,298 m). Elevation data gives 1,298.2 m at exit 32. | [Wikipedia, Clark](https://en.wikipedia.org/wiki/Clark,_Nevada), Mapzen Terrarium tiles (USGS 3DEP and SRTM) | H | OK | Committed map's zero |
| Campus height above exit 32 | About 111 m at the Semi factory, about 130 m at the main building | Elevation data | M | Differs (committed 75 m) | Climb to the campus |
| Grade up to the campus | Up to about 6% on USA Parkway, Electric Avenue and Milan Drive. The builder caps grades at 6%, so steeper sections may exist. | Elevation data | M | Differs (committed 3–4%) | Grade missions, power draw |
| USA Parkway summit | About 1,560 m, south of the campus | Elevation data | M | Real-scale map | "Grade validation" mission end point |
| I-80 grade near Clark | About 0.2% on average: effectively flat | Elevation data, [Wikipedia](https://en.wikipedia.org/wiki/Clark,_Nevada) | H | OK | Highway profile |
| I-80 falls 47 m from Sparks to Clark | Sparks city elevation 4,413 ft minus 4,259 ft | Wikipedia city elevations. Not measured on the road. | M | OK in direction | Committed map highway profile |
| Distance, exit 32 to exit 28 | About 4 mi | Mileposts | H | OK | Committed map compresses it 2.5× |
| Distance, exit 32 to exit 21 | About 11 mi | Mileposts | H | OK | Committed map compresses it 2.5× |
| Compression | I-80 2.5×, TRIC 1.5×, campus about 1:1 (committed). None in the real-scale map. | ADR 0001, `tools/build-map.mjs` | n/a | Design choice | Say in the credits that distances are compressed, if they still are at release |

## Validation pass (Zanegler video)

Source: "Brand-New Tesla Semi Validation Pass," Zanegler Tesla Semi Advocate, uploaded 21 October 2026, 5 min 17 s ([youtu.be/SlwEIBttqyU](https://youtu.be/SlwEIBttqyU)). It is drone footage. Its description reads: "A fun look at how Tesla validates fresh-baked semis. 0-60, stop, u-turn, NVH (speed bumps) and more."

This is a fan's description of what he filmed. Tesla has not published its end-of-line procedure.

| Claim | What the evidence shows | Conf. | How the game uses it |
|---|---|---|---|
| New trucks are driven as bobtails, without a trailer | Every course frame shows a bare tractor | H (seen) | Mission 1 uses a bobtail |
| Trucks leave from rows of new Semis in a yard | Seen in the opening frames | H (seen) | Mission start |
| The course follows a fenced perimeter lane beside a rock embankment | Seen in many frames | H (seen) | Course route |
| Bump strips on the lane test noise and vibration (NVH) | Textured strips across the lane are seen. "NVH (speed bumps)" is in the description. | H (seen) | `nvh-bump` features |
| A barrel island with a stop sign where trucks turn | Seen: yellow drums, a stop sign and a tight turn | H (seen) | `uturn-barrels` and turn slot |
| A U-turn | The description says so. A turn in a large car park is seen. | M | U-turn slot |
| A stop test | The description says so. No braking test is clearly visible in the frames. | M | `stop-box` slot |
| A 0–60 mph run | The description says so. The aerial footage shows no speed. One speed sign is unreadable. | M that it happens, L for its speed | `zero-sixty` slots |
| Where the 0–60 run happens | Not shown. The real-scale map places it on the Milan Drive straight north of the Semi factory. | L | Slot placement |
| The order of the steps | Not shown clearly | L | Mission script |
| The course is at the Semi factory | Frames match the factory's perimeter road and car park in imagery. The course is newer than the imagery. | M | Location |

## Operations and missions

| Claim | Value | Source | Conf. | Status | How the game uses it |
|---|---|---|---|---|---|
| Tesla runs loaded grade tests | Seen on Donner Pass (2019, 2023) and the Grapevine (Covenant, 2026) | [CBS Sacramento](https://www.cbsnews.com/amp/sacramento/news/tesla-semi-load-testing-donner-summit), [Overdrive](https://www.overdriveonline.com/channel-19/article/15543031/tesla-semi-passes-diesel-trucks-on-donner-pass-steep-grades), [Covenant](https://www.covenantlogistics.com/insights/covenant-logistics-puts-the-tesla-semi-to-the-test-on-one-of-americas-toughest-grades) | H | n/a | Grade feel |
| Tesla runs loaded grade passes at the USA Parkway summit | Stated in a `tools/build-map.mjs` comment | No source found | L | Unsupported | Plan mission 5 ends there. Reword as fiction or find evidence. |
| Downhill speed hold on regen | A loaded Semi held speed down a 6% grade | [Covenant](https://www.covenantlogistics.com/insights/covenant-logistics-puts-the-tesla-semi-to-the-test-on-one-of-americas-toughest-grades) | M | OK | Regen tuning |
| Dock practice | Check in, back into the door, live unload 2–4 h or drop-and-hook 15–45 min, seal, sign, leave | [DataDocks](https://datadocks.com/posts/drop-trailer-vs-live-unload) | M | OK (generic) | Missions 6–8, time-compressed |
| Customer handover on a mark | Ceremony handovers happened in 2022 and 2026. Stopping "on a mark" is game design. | Factory section sources | M | Fiction on fact | Mission "First truck" |

## Cab and controls

Sources are the owner's reference Shorts and press reports. Frames are reference only and never shipped.

| Claim | Value | Source | Conf. | How the game uses it |
|---|---|---|---|---|
| Centre driving seat | Yes | [FreightWaves](https://www.freightwaves.com/news/tesla-semi-drives-like-a-dream-a-veteran-truckers-honest-review), [Not a Tesla App](https://www.notateslaapp.com/news/3762/first-look-inside-the-new-tesla-semi-10-cameras-2-screens-and-more), Shorts | H | Cab camera |
| Two touchscreens flanking the wheel | Yes. About 15 in (2017) or 16 in (production reports). | [Not a Tesla App](https://www.notateslaapp.com/news/4169/tesla-semis-dual-screen-user-interface-how-it-differs), [InsideEVs](https://insideevs.com/news/629802/tesla-semi-interior-explained-tesla-engineer/) | H for two screens, M for size | Cab screens |
| Round wheel with two stalks | Yes | Tesla Owners Silicon Valley Short ([zdnhqyzvv8I](https://www.youtube.com/shorts/zdnhqyzvv8I)) | M | Cab model |
| Physical hazard, trailer-air and parking-brake controls | Red triangle, red octagon, yellow diamond, left of the wheel | Same Short | M | Cab model |
| About 10 cameras; camera views on the right screen when reversing | Yes | [Not a Tesla App](https://www.notateslaapp.com/news/3762/first-look-inside-the-new-tesla-semi-10-cameras-2-screens-and-more) | M | Reverse view |
| Hard-mounted cab, quiet ride, acoustic glass | Yes | [FreightWaves](https://www.freightwaves.com/news/everything-i-got-right-and-wrong-about-the-tesla-semi-after-finally-driving-one) | M | Low cab sway, filtered outside sound |
| Cab trim colours and layout | Light grey upper, near-black dash | Reference Shorts | M | Cab look |

## Sound

The game synthesizes all sound. It ships no recordings. The values below come from owner-supplied clips. The clips' provenance and recording conditions are unknown.

| Claim | Value | Source | Conf. | How the game uses it |
|---|---|---|---|---|
| Inside the cab, most energy is below 250 Hz | 85% | Measured from one clip | M | Cab mix |
| A whine at 1.5–3.4 kHz stands over the rumble | Peaks 9–27 dB above the noise floor | Measured | M | Whine layer |
| Motor pole pairs, gear ratio and gear teeth | 3 pole pairs, about 15:1, about 20 teeth | Inferred to fit the measured tones. Tesla has not published them. | L | Pitch per mph |
| Three motors beat against each other | Detune 0.3–0.8% | Inferred | L | Three voices |

## Names, brands and places

| Item | Status | Conf. | Note |
|---|---|---|---|
| Tesla, Semi, Megacharger | Real trademarks, used as plain text to name the subject | H | Keep to plain text. See "Not affiliated." |
| PepsiCo, DHL, US Foods and other customers | Real. Not used in play. | H | ADR 0001 keeps customers fictional |
| High Desert Beverage Co. | No Nevada company of that name found | M | Near names exist: High Desert Distributing (Reyes Beverage Group, California) and High Desert Brewing (New Mexico). The real-scale map puts this name on a real, unnamed warehouse at the Patrick interchange. |
| Waltham Way Logistics | Fictional company named after a real road | L | Not checked against business registries |
| Wal-Mart, PetSmart, Novo Logistics, ONE9, CAT Scale | Real names taken from OSM building and amenity tags in the real-scale map | H | Shown as places, not customers. Decide whether showing them is acceptable, or drop the names. |
| OpenStreetMap data | ODbL licence | H | Credit "© OpenStreetMap contributors" in the game, as the plan requires |

## Weakest evidence

1. **Loaded grade passes at the USA Parkway summit.** No source. Tesla's known load tests are on Donner Pass and the Grapevine.
2. **The validation pass's 0–60 run and stop.** Only the video description supports them. The footage shows no speed. Where and in what order they happen is inferred.
3. **Campus Megacharger power.** Unknown for the 2021 stalls. Reports range from about 750 kW to 1.5 MW.
4. **Regen power and the charge-level taper.** 450 kW is sized to one fleet anecdote. The taper comes from a forum post.
5. **Chassis geometry.** Wheelbase, bobtail axle split and centre-of-gravity heights are unpublished. They shape turning, braking and rollover.

Campus speed limits and the end-of-line bay are also invented, but they are labelled as game design.
