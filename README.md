# Desk Machines

Local-multiplayer miniature racing on a school desk (see `GAME_SPEC.md`). **M6** delivered the game modes, the **M7** feel pass
landed its audio system (§11) — every engine note, bonk, thud and fanfare is live — its tuning pass, its 4-player stress test and its
perf pass (§15/§16), and the **M8** dynamic props pass made part of the stationery move: loose pens roll when they are hit, the ruler
seesaw tips under a car standing on it, the paper aeroplane is flung rather than collided with, and a car arriving at a pen rail fast
enough rides up onto it instead of clipping it (§8.7, §8.5). A setup screen
assigns the four slots (WASD, arrows, gamepads hot-plugged by pressing a button, bots fill whatever nobody claims) — and it opens on
the **solo line-up**: one human on WASD against three bots at 40 % pace, which is the heat most people play first. The grid
counts `3…2…1…GO` before the heat starts, and the pause menu and results table bracket every race. Lap goal and desk mode are
per-heat options, a **pace slider** opens at 40 % of the 2.00 m/s car (0.80 m/s) and runs the heat at anything down to a tenth of it, and **SAFE DESK** rescues edge
overshoots instead of dropping cars off the table (§7.6). Heat results — finish
order, walkover, `DNF (time)` at the cap — stand in a results table with RACE AGAIN / CHANGE PLAYERS. Underneath is the M5 desk:
cars shove each other with the shove bonus, teeter on the table edge before falling off, and are eliminated when their
out-of-view clock runs out; trailing humans get a visible catch-up assist. The M4 desk is still there too — a four-lane
serpentine defined by stationery, surfaces with real grip, and ramps that launch jumps.

## Run

```
npm install
npm run dev      # dev server on http://localhost:5180
npm run build    # typecheck + production build into dist/
npm run preview  # serve the production build
npm test         # sim unit tests (Vitest)
npm run typecheck
npm run lab -- tools/track-report.ts    # circuit length, sharpest corners, where the gates sit
npm run lab -- tools/heat-report.ts     # a full heat, bare desk vs furnished desk
npm run lab -- tools/combat-report.ts   # the M5 rules measured: shoves, edge falls, grace expiry, assist
npm run lab -- tools/modes-report.ts    # the M6 modes measured: lethal vs safe desk, the time cap, the walkover, a soak
npm run lab -- tools/kerb-report.ts     # where the chevron kerbs sit: lanes, props, desk edge
npm run lab -- tools/camera-report.ts   # where the frame sits during a heat: desk coverage, void, target range, lead on frame
npm run lab -- tools/tuning-report.ts   # the M7 tuning grid: pace dial × lap goal on the live camera, the §5.5 recovery scenario, the assist ceiling
npm run lab -- tools/stress-report.ts   # the M7 4-player stress pass: human-simulator heats at 16:9 / 4:3 / 21:9, on both desks
npm run lab -- tools/perf-report.ts     # the M7 perf pass: per-frame sim cost, driver and rig cost, allocation per step
npm run lab -- tools/dynamic-report.ts  # the M8 dynamic prop pass: what the loose stationery does in real heats, and the §8.7 rules measured directly
```

`npm run lab -- tools/<name>.ts` runs a TypeScript tool against the real sim (Node type-stripping plus a tiny
resolver, `tools/lab-loader.mjs`). The `tools/*.ts` files are measurement harnesses, not part of the game bundle.

`http://localhost:5180/?autodemo=1` fills all four slots with bots — each its own seeded pace and line — which is how the race
is watched and screenshotted without hands on keys.

## Controls

| Action | P1 | P2 | Gamepad (P3 / P4) |
|---|---|---|---|
| Accelerate | `W` | `↑` | right trigger, `A` |
| Brake / reverse | `S` | `↓` | left trigger, `B` |
| Steer | `A` `D` | `←` `→` | left stick, D-pad |
| Start the race (setup screen) | `Enter` or the `RACE` button | | press any button on the pad to claim its slot |
| Toggle telemetry | `H` | | |
| Restart the heat | `R` | | |
| Pause / resume (menu: Resume / Restart / Back to setup) | `Esc` | | |

Four slots always exist (§3.1), and the setup screen opens on the solo line-up: P1 takes the WASD half and **P2/P3/P4 start as bots**.
A second player claims P2 with the arrow half, a third the `I J K L` half, and gamepads hot-plug by pressing any button on the pad during
setup or the countdown. Whatever nobody claims is driven by a bot. A pad unplugged mid-race hands its car to a bot for the rest of the heat.

The game pauses automatically when the window is resized, blurred, or hidden — this is deliberate, because the
fixed camera frame is what makes off-screen elimination fair (§5.1).

## What exists

```
index.html                  canvas + HUD overlay (title, standings, telemetry, race-over panel, frame contract)
src/config.ts               every tunable value (GAME_SPEC §14)
src/main.ts                 boot, fixed-timestep loop, camera, HUD wiring, the `setup → countdown → racing → results` phase machine, ?autodemo, dev handle `__desk` (sim read-out + `start(...)` to launch a heat, `park(x, z, deg)` for screenshots)
src/sim/types.ts            car / intent / gate types
src/sim/car.ts              arcade car dynamics, hit stun, sliding, assist multipliers
src/sim/desk.ts             desk boundary rules: bumper containment ('walls' test mode), SAFE DESK containment with the rescue rule (§7.6), scrape vs impact; 'lethal' defers to fall.ts
src/sim/collision.ts        shared oriented-box SAT + car↔car impulse resolution with the shove bonus (§8.5)
src/sim/track.ts            circuit legs (lines + arcs), arc-length samples, checkpoint gates, lap progress, grid spots
src/sim/props.ts            the stationery line-up, surfaces and grip, ramps and jumps, car↔prop collisions, vertical resolution, and the §8.7 dynamic props (loose pens, the seesaw, the plane) and their live poses
src/sim/fall.ts             support test, teetering, falling and fall elimination (§8.6)
src/sim/assist.ts           catch-up assist target, hysteresis bands, ramp timing (§5.5)
src/sim/racing.ts           gate crossings, checkpoint-gated laps, finishing, walkover, time cap
src/sim/elimination.ts      leadership with hysteresis, standings order, metre and second gaps, out-of-view freeze on leader change
src/sim/visibility.ts       in-frame test, out-of-view timer, elimination at the grace limit (§5.4)
src/sim/driverAssist.ts     centreline driver used by the auto demo and the M6 bots, plus bot frame-keeping (§9)
src/sim/bots.ts             the M6 bot driver (§9): persona line/pace, gap respect, avoidance, ram brake, aggression, shove guard, anti-edge rule, stuck recovery
src/sim/events.ts           the per-step event record: hits, jumps, landings, rescues, laps, finishes, outs (§11)
src/sim/state.ts            sim state, one fixed step, lap helpers
src/sim/rng.ts              seeded rng
src/render/                 renderer + frame contract, camera rig, desk, circuit tape + gate tape, kerb chevrons, car + position chips, props, desk fx, off-frame arrows, textures, scene
src/input/keyboard.ts       keyboard halves A (WASD) / B (arrows) / C (IJKL) with input smoothing
src/input/gamepads.ts       Gamepad API polling, standard mapping + digital fallbacks, press-a-button claiming, hot-plug and pad-lost reporting (§3.2)
src/input/slots.ts          the heat's line-up: four slot definitions, pad claims, bot swap on a dropped pad (§3.1)
src/audio/audio.ts          the M7 audio pass (§11): WebAudio engines per car, slide noise, synthesised cues, master volume + mute
src/ui/setup.ts             setup screen: slot cards, pad claiming, lap goal, pace slider, desk mode chips, sound/volume, RACE (§12)
src/ui/countdown.ts         the grid countdown 3…2…1…GO as wall-clock state (§2)
src/ui/hud.ts               DOM standings, telemetry, MISSED GATE / WRONG WAY, countdown numerals, pause menu, results panel
tests/                      car + track + props + dynamicProps + visibility + racing + kerbs + collision + fall + assist + camera + countdown + safeDesk + bots + gamepad + slots + simEvents + pace + stress unit tests
tools/track-report.ts       circuit geometry report used while tuning the loop
tools/circuit-lab.ts        measures a candidate circuit before it is committed to `track.ts`
tools/layout-check.ts       does the stationery fit the road: off-desk props, props in the lane, props in a gate line
tools/kerb-report.ts        where the chevron kerbs land: clusters per corner, and how close each one comes to a lane or the desk edge
tools/lanes-report.ts       the lap as an arc map: where every metre of it sits, which is what props and gates are authored against
tools/camera-report.ts      where the frame sits during a driven heat: desk coverage, void, target range, per-car time on frame, lead car off-frame time
tools/heat-report.ts        a whole heat, bare desk vs furnished desk, driven by the real sim, with combat counters
tools/combat-report.ts      the M5 rules measured: shove thresholds, an edge shove kill, grace expiry, assist ramps, a demo heat on the lethal desk
tools/modes-report.ts       the M6 modes measured: lethal vs safe desk (bot heat and a flat-out stress heat), the time cap, the walkover, a five-heat-per-mode soak
tools/debug-drive.ts        one-car trace with prop contacts, teeters and eliminations named, for when a corner goes wrong
tools/keysim-harness.js     keyboard autopilot for the browser: drives a car through the real key path and logs gates/laps
```

`tools/keysim-harness.js` exists because the auto demo uses the bot driver, not the keyboard. Load it in the page
console (`fetch('/tools/keysim-harness.js').then(r => r.text()).then(eval)`, then
`keysim.start({ car: 0, seconds: 40 })`) to check that a car steered by hand can clear the checkpoints it is meant
to pass through.

## Deliberate placeholders (removed at the milestone that owns them)

- **Props are furniture, not machines.** Everything on the desk is static geometry with a surface and a collision
  box (§7.4–§7.5). Rollers, seesaws, squash-soft props and knock-down pencils (§8.7) are not implemented yet; `soft`
  props already absorb rather than bounce.
- **The two shortcuts are lines, not separate roads** — see the shortcut note under *Circuit* below.
- **No title screen yet.** The M7 audio pass (§11, §12), the §10 render polish (sparks, ghost trail, arrow timer ring, livery
  decals), the tuning pass, the 4-player stress test and the perf pass (§15/§16) have all landed. The title screen is the one
  remaining M7 placeholder.

*Removed in M6:* the hardcoded race structure (the setup screen picks the line-up, 1 / 4 / 8 laps and the desk mode;
the countdown, pause menu and results table bracket every heat), the "bots are pace-followers, not racers" placeholder
(`src/sim/bots.ts` runs the §9 awareness/aggression rules), and the SAFE DESK placeholder (`edgeMode 'safe'` is a live
setup-screen mode with the rescue rule, §7.6).

*Removed in M5:* the bumper-rail placeholder (`edgeMode 'walls'` is now only the containment test harness — the game
runs `edgeMode 'lethal'` by default) and the "off-frame does not eliminate yet" placeholder.

## Camera contract

Orthographic, pitch fixed at 52°, yaw locked to the desk, fixed zoom. Visible region is held constant at
1.80 × 1.02 m (clamped 1.70–2.10 m wide, max 1.24 m tall), so the camera pans but never rotates or zooms.
A window narrower than ~1.4:1 cannot satisfy both limits; the height cap wins and the HUD shows
`⚠ frame clamped by window aspect` so the frame is never silently off-contract.

**What the frame is held on** (`camera.mode`, §5.2): `centroid` — the average centrepoint of the cars *still racing*,
biased along the pack's travel (back bias behind, lookahead ahead of that travel), and then **adjusted so the frame actually
holds the cars it is aimed at, and centres the ones it holds, and never lets the lead car out**: if every live car can be inside the frame at once it takes the point
nearest that anchor which does it; if the pack is wider than the frame (two cars on opposite lanes of the serpentine are 2–3 m apart
against a 1.81 m frame) only the framings that **hold the lead car** — the live car with the highest track progress — compete, and inside
that set they score as *holds the most cars → centres the cars it holds → moves least*. Holding the lead is a constraint, not a
preference (being in the lead is worth a guaranteed place on screen), but the car count still outranks the centring term, so the lead is
*on* frame rather than in the middle of it and the trailers keep their half of it. While the frame has the lead car out, or has drifted more
than `camera.centreTolerance` (0.30 m) off the pack centre, the follow runs `camera.emptyFrameUrgency` (3×) faster so it catches the pack
instead of lagging behind it.

**Centring the desk is not part of the contract.** At the start line the two are geometrically incompatible — the grid is 0.25 m from the desk's left edge
(x = −1.55 against the edge at −1.80) while the frame is 1.7–1.9 m across — so the frame stays centred on the cars and the void at the left frame edge is accepted
(0.57 m at 16:9; both cars sit at screen fraction ±0.10 of the frame).

**The cars are the rule, the desk edge is not** (`camera.frameOnDesk: false`): the frame follows the pack even when that means
part of it hangs past a desk edge into the void. The desk-bound variant is kept for comparison (`camera.frameOnDesk = true`,
optionally with `camera.deskVoidAllow` metres of overhang) — it is what removed the black band in the first playtest fix, and what
then held the frame in the middle of a pack too wide to frame in the second. The M5 leader-follow rule is the other switch
(`camera.mode = 'leader'`).

Four playtests, four findings, and one fairness rule, all measured headlessly with `npm run lab -- tools/camera-report.ts` (2 cars, 16:9, at the
game's own interleaving — the rig ticks once per 60 Hz presentation frame and the sim substeps against that frozen frame, which is what
`main.ts` does; stepping the rig per 1/120 s substep instead hides the follow lag):

| framing | frame filled by desk | frames with **no** car on frame | car 0 / car 1 on frame | target off the pack centre (mean / worst) |
|---|---|---|---|---|
| centroid, pack aim + centring + **lead held wholly, with forward buffer (live)** | 80 % | **0 %** | **100 %** / 72.2 % | 0.34 / 1.23 m |
| centroid, pack aim + centring, lead *not* held (the previous live rule) | 80 % | 0 % | 99.2 % / 74.6 % | 0.31 / 1.21 m |
| centroid, pack aim + centring, desk limit on | 100 % | 0 % | 100 % / 72.9 % | 0.40 / 1.20 m |
| centroid, pack aim, no centring term | 85 % | 0.16 % | 90.4 % / 83.7 % | — |
| centroid, bare (no pack aim), desk limit on | 100 % | 10.8 % | 69.8 % / 81.7 % | — |
| leader, back bias, desk limit on (the M5 rule) | 100 % | 0 % | 100 % / 65.8 % | 0.45 / 0.83 m |

- **The black band** came from the leader rule: on the left link (x = −1.55, desk edge −1.80) the target lands near x = −1.75, so a
  1.81 m frame reached x = −2.8 and a metre of void filled the left of the screen at every start and every start/finish pass.
  Framing the pack instead of the leader removes it for free.
- **Both cars out while both were on the track** came from the centroid itself: two cars 2.8 m apart average to the empty desk
  between them, and the frame sat there 10.8 % of the heat. The pack aim is the fix.
- **The desk limit was the last thing fighting the aim** — it pinned the target at the desk edge when the aim wanted to follow the
  pack past it — so it is off (`camera.frameOnDesk: false`). It costs 20 % of the heat having some void at a frame edge, and buys
  a frame that is never pinned away from the cars. Void beside the desk is now expected at the desk ends and while the follow
  catches up with a spreading pack.
- **"Not centred" was the aim parking the held car against the frame edge**: the cheapest legal target for a car holds it just inside
  the frame, so the car you can see sits at the edge and the empty half of the frame is on the other side. Aiming at the *centre* of
  the cars it holds (and urging the follow back whenever it drifts more than `centreTolerance` off the pack centre) put the frame back on
  the pack: 99 % of car 0's live time on frame, and in the browser the target sat 0.08–0.19 m from the cars' average centrepoint at every sample.
- **The lead was the one car the frame could drop**: a too-wide pack was scored by *how many cars it held*, so three cars clustered on
  one side of the serpentine beat one car on the other, and the frame sat on the trailers with the leader out of vision — the advantage of
  leading gone, and the leader eligible for an `out of view` out for being in front. Holding the lead car is now a hard constraint on the aim,
  with the car count still above the centring term so a trailer is kept with it rather than traded for a better-centred leader. Measured:
  the lead car is on frame **100 %** of its live time (0.00 % off frame over four 4-car bot heats, ~5 000 frames each), and the trailer's
  own frame time is unchanged within a third of a percent. `tools/camera-report.ts` prints the lead's off-frame time for every case.
- **The lead still went out at slow pace, through three gaps the aim rule left open**: the *presented* target lagged out of the lead's hold band
  (the aim can sit on the band's edge, the damped follow chases it with lag, and the sim reads the frame frozen at the top of the tick — the lab hid this by
  stepping the rig per 1/120 s while `main.ts` moves it once per 60 Hz frame); the band ignored car height, so an airborne lead slipped out of a frame the rig
  believed it held; and the hold dropped the car at the finish line, so a leader who took the flag while trailers kept racing (§6.2) watched the rest of the heat
  from off frame. The hold is now enforced on the presented target (clamped into the lead's band with `camera.leadHoldMargin` 0.05 m of slack), the band is computed
  from the car's *projected* quad including its height term, the held set is every car not eliminated, and the front car is the top of the standings,
  **finished included** — the perk follows the leader past the line. And the hold is **containment, not a toe in the frame**: the lead perk is being *fully* visible
  with `camera.leadForwardBuffer` — one car length — of desk ahead of the nose also inside the frame. The lenient overlap test stays exactly where the fairness of the
  game needs it, on the trailer side: §5.3 elimination still outs a car only when its whole quad is off screen. Measured at the game's own interleaving, with the report
  now judging the lead by containment + buffer: the lead is off frame **0 %** in every framing, while a trailer still drains to one `offscreen` out per heat — the rule
  outs trailers, never the leader.
- **At the start line, centring the cars and centring the desk are not the same point, and the spec centres the cars.** The grid sits 0.25 m from the desk's left edge
  (x = −1.55 against the edge at −1.80) and the frame is 1.7–1.9 m across, so a frame centred on the grid shows 0.57 m of void at the left frame edge; centring the
  desk instead would push the cars to −0.73 / −0.53 of the frame width, which is the worse failure. `tools/camera-report.ts` prints the grid case: target exactly on
  the pack centrepoint (aim off-centre 0.00 m), both cars at screen fraction ±0.10, and that 0.57 m of void accepted.

Dev builds can check the framing directly: `__desk.camera()` returns the current target, the live cars' average centrepoint and the frame size.

One caveat found the hard way: the canvas's CSS box must equal the window (`setSize(w, h)` with Three's `updateStyle` on). With the CSS size unset the canvas
displays at its device-pixel buffer size — 1924 × 1242 in a 1283 × 828 window at dpr 1.5 — and the layout crops a third of the frame off the right, which looks
exactly like an off-centre camera.

Elimination rules are unchanged: the out-of-view test still runs against the live camera frame (§5.3), so what the fixed zoom
punishes is a car that strays far from the *middle* of the pack. With the lead constraint on the aim *and* the presented target, the car in front is the one the
frame guarantees, so in practice it is a trailer that runs out of vision — and the grace timer still applies to every live car, leader included,
so a leader caught by a clamped or aspect-shrunk frame (§5.1) drains its clock like anyone else. What the camera can no longer do is *create*
the drain for the car it promised to hold.

The camera keeps its own hysteresis leader; the standings are ordered by lap progress. Those can be different cars,
and the HUD gaps, the catch-up assist and bot frame-keeping are all still measured against the leader (§5.2, §5.5, §6.2, §9).

## Circuit (measured, M4)

`npm run lab -- tools/track-report.ts` and `tools/lanes-report.ts` are the source of these numbers, not the spec's
estimate:

- lap **13.21 m**, 265 samples at 5 cm spacing, inside a 3.6 × 2.5 m desk. It is a four-lane serpentine: the lanes run
  at z = −1.05 / −0.37 / +0.31 / +0.99 and double back through three 180° hairpins of radius 0.34 m at the desk ends.
  Doubling back, not sharper corners, is what gets the lap length out of this desk.
- sharpest corner **2.94 m⁻¹** (the hairpins), which the grip limit makes **1.49 m/s** flat out against a 2.00 m/s top
  speed. Holding that line also needs 4.4 rad/s of yaw rate, which is what `car.maxYawRate` is set to: below it the car
  understeers straight into the desk edge.
- the four checkpoint gates sit at **s = 2.65 / 5.30 / 7.90 / 10.55 m**, one on each lane, all on road curved **< 1.2
  m⁻¹** — never in a hairpin, so driving a corner well cannot lose a lap.
- a driven heat (`tools/heat-report.ts`, autopilot bots with frame-keeping, 2 cars): **4 laps in 36.9 s**, best lap
  **8.91 s** bare desk, **8.92 s** furnished — 0 falls, 0 off-screen outs, 1 bot↔bot contact and 8 jumps on the
  furnished desk. The furniture costs a clean lap about nothing; it costs a mistake a lap.

**Shortcut finding.** The desk has one interior band left, 0.26–0.5 m wide, and every pair of adjacent lanes runs in
*opposite* directions. A branch road between them therefore has to reverse the car — which is the hairpin it was meant
to skip — and a 0.45 m jump (the range the §14 ramp tunables give at 1.8 m/s) cannot span the 1.07 m of a hairpin.
Both §7.3 shortcuts are therefore built as **lines through the interior straight** rather than as extra roads: the
book-bridge jump and the pen-rail chute, each a faster and riskier way through the same sector. The alternative is
widening the lane gap from 0.68 m to ~0.78 m, which makes hairpin B a 0.39 m radius and frees a band wide enough for a
second road; that is a map change, so it is an open question (§19.2) rather than something M4 slipped in.

## Verified (Chromium, dev server)

- Render presentation capped at 60 fps (`render.maxFps`, §8.1): exactly 60 fps on 60/120 Hz displays, 48 on 144 Hz
  and 55 on the 165 Hz capture browser — 60 is not a whole division of those refresh rates. The sim, camera follow
  and input smoothing still tick on every RAF frame, so the 1/120 s sim stepping and the out-of-view rules are
  unaffected. No console errors, in manual and auto-demo runs.
- Acceleration clamps at 2.00 m/s; hard steering at speed produces measurable lateral slip (`SLIDING`), which
  then scrubs speed and aligns the car back onto its velocity.
- Brake comes to a stop then reverses, clamped at 0.60 m/s; no steering authority at a standstill.
- Desk containment holds under the `'walls'` test mode (the harness kept when M5 made the game edges lethal): a car
  driven into an edge never leaves the desk, and it bounces rather than being stopped dead. A slow run along an edge is
  a **scrape** (no bounce, no stun); only real closing speed bounces and stuns (§8.5).
- Both keyboard slots drive their own car from the grid; standings show one leader and a metre and second gap for
  the rest.
- **A heat runs to a finish**: 4 laps × 4 gates in the auto demo ends at 29.8 s with a winner, a 0.7 s gap to
  second, and best laps of 7.3 s / 7.5 s; the sim stops stepping and the results panel stands until `R`.
- **Gates are clearable by hand**: the keyboard harness steered a car round two laps on the taped line, crediting
  gate 1 → 2 → 3 → 4 in order on both laps, clean throughout, with 0 desk hits, and the gate counter resetting at
  the start/finish line.
- Gates are wide enough that the fastest line — the outside of a corner, clamped against the desk edge — still
  counts, and a car that cuts across the interior of the desk loses the lap with a `MISSED GATE` flag rather than
  being punished (unit tests cover both, plus the two crossing bugs: a car parked exactly on a gate line, and the
  infinite extension of a gate line on the far side of the desk).
- The camera retargets only after a challenger has clearly led (§5.2); a car a whole frame behind reads
  `OFF FRAME` with the drain bar.
- Sim is deterministic for identical inputs (unit test, and one that replays a struck loose pen step by step). 195 unit tests pass.

### M4 — stationery, surfaces, jumps (measured headlessly with `tools/heat-report.ts`, seen in Chromium)

- **The furnished desk is drivable end to end**: 2 cars, 4 laps, 4 gates, **0 desk contacts, 0 prop hits** for a car
  that never leaves the racing line, and **8 jumps** — one launched off the book ramp per lap, landing downrange on the
  ruler bridge.
- **Furniture costs a clean lap ~0.1 %**, and costs a mistake a lot: the guard in `tests/props.test.ts` is that every
  blocking prop keeps a car's width clear of the centreline everywhere on the lap, stands fully on the desk, is out of
  every gate line, and leaves the grid empty.
- **Surfaces change the car** (§8.3): desk 1.00, notebook 1.15, ruler 1.25, ink 0.45. The same corner attempt on ink
  turns 25 % less of its velocity and slides more — understeer, measured in `tests/props.test.ts`.
- **Jumps behave as jumps** (§8.4): above `props.launchThreshold` a car leaves the ramp lip airborne and lands past it;
  below the threshold it drives over the ramp; side-on into a ramp it does not launch. Airborne clearance is what lets
  a jump clear the pencil pile while a book stack still stops a car that never left the desk.
- **Contacts split into hits and scrapes** (§8.5) the same way desk edges do: a book stack stops, bounces and stuns;
  leaning on it at 0.14 m/s scrapes without stun; a pen rail keeps 94 % of the speed and flicks the nose with yaw,
  a wall keeps nothing and flickers nothing; a crumpled paper ball absorbs nearly all of it.
- **HUD telemetry** reads `standing notebook-road / ruler-bridge / ink-spill`, the car's height in cm, `AIRBORNE`, and
  counts `stationery hits` and `jumps` per heat.
- Chromium: no console errors. Every prop cluster was photographed from the fixed 3/4 view (`__desk.park(x, z, deg)`
  parks the cars and snaps the camera there in dev builds, so a screenshot shows the corner it claims to show): notebook
  road and ink spill, book stack at hairpin A, book ramp and pencil pile, ruler bridge with a plugged pen along each
  side, the eraser chicane, stapler and tape dispenser on their hairpin chords. Each reads as the object it is. The
  surface read-out in the telemetry matches the simulated surface under the car (`standing ink-spill`, 0 cm;
  `standing ruler-bridge`, 1.2 cm), and the game pauses itself while the tab is hidden — which is why a browser heat is
  measured headlessly instead.

- **M4 polish pass** (Chromium, plus the guards named in brackets): what a heat leaves on the desk, and what the desk says back.
  - **Kerb chevrons** (`src/render/kerbMesh.ts`, 23 red/white chevrons in 11 runs, printed by `tools/kerb-report.ts`,
    guarded by 5 tests in `tests/kerbs.test.ts`): every one outside the arc it kerbs, none nearer than 0.275 m to a lane
    centreline, none inside a prop, all on the desk, the outermost 0.115 m short of the desk edge.
  - **Prop outlines and drag wear** on the boxy stationery, and the ink spill redrawn as a soft-edged puddle from three
    overlapping gradient quads. The generated gradients are dithered: an undithered radial gradient stretched over half a
    metre bands into concentric rings, which read as a stain pattern rather than as ink or shadow.
  - **Car position chips** (`src/render/carMesh.ts`): a camera-facing livery chip carrying the standings number, depth-tested
    off so a car behind the book stack still identifies itself, dimmed for a car that is out.
  - **Desk feedback** (`src/render/fx.ts`): scrub marks laid along a slide wherever `car.sliding` is non-zero, a puff on
    landing, a smaller one on impact. Fixed pools, driven only by car state, and nothing in the layer feeds back into the sim.
  - **Off-frame warning** (`src/render/frameMarkers.ts`, `index.html`): a pulsing arrow pinned to the frame edge pointing at
    each missing car in that car's livery, plus a red vignette on the frame edges that grows with the worst live car's
    out-of-view clock (0.47 of full at 1.75 s of the 3 s grace, measured in the page).
  - **The red CP chip** (§7.1, §12): the standings carry a strip of gate chips per car — filled once crossed, outlined while
    owed, red for the gate this lap skipped — backed by `car.missedGates`, which the sim fills with the gate that was
    actually skipped (`tests/racing.test.ts`).
- The production build warns that the bundle is over 500 kB — that is Three.js; not worth splitting at this size.

### M5 — combat + elimination (measured headlessly with `tools/combat-report.ts` and `tools/heat-report.ts`)

- **Shoving is a tactic** (§8.5): a 1.8 m/s rear-ending throws a parked car out at **1.94 m/s** — faster than the
  pusher arrived — while the pusher follows through at 0.59 m/s; the bonus lands on the shoved car only. The same
  contact at 1.0 m/s is a plain restitution bounce (0.68 / 0.33), and below 0.35 m/s a rival is only leaned on:
  separated, closing killed, nobody stunned, no counter ticked. The contact normal is the axis the cars are *closing
  on*, so a head-on squeeze resolves head-on instead of sliding off the nose sideways — recorded in `TUNING_NOTES.md`.
- **Shoving someone off the table works end to end** (§8.5 × §8.6): a flat-out shove at a car parked on the east edge
  eliminates it **0.42 s** after the contact (`FELL OFF TABLE`); the wreck snaps to the floor at y = −0.75, visible as
  the reason it went out.
- **The support test is the edge rule** (§8.6): six samples; 1–2 left means *teetering* at half grip (a sideways bleed
  at the edge keeps measurably more speed than the same bleed fully supported — `tests/fall.test.ts`) and tips out on
  one real contact or on continued outward motion above 0.35 m/s; 0 means falling under momentum, gravity and a tumble,
  eliminated at y = −0.30. A jump that flies past the edge lands on nothing: `resolveVertical` finds no ground under a
  car with no sample on the desk.
- **The out-of-view clock bites** (§5.4): a car parked off frame is eliminated at **3.30 s** (3.0 s grace plus the
  opening leader-change freeze) with reason `out of view`; a car back in frame in time keeps racing, and a finished car
  is immune. Eliminations, leader changes and an airborne leader freeze every live clock for 0.3 s.
- **Catch-up assist is live and bounded** (§5.5): engages past a 0.55 m gap (or off frame, +0.5), ramps in 0.4 s / out
  0.6 s, releases inside 0.45 m; full assist takes top speed 2.00 → **2.30 m/s** (+15.0 % measured) and never touches
  steering authority (identical yaw build-up tested). In a scripted 12 s heat a trailing assisted car rides a widening
  gap up to peak assist 1.00 and still finishes. The leader, bots and finished cars are never assisted; bots get the
  driver-layer frame-keeping instead (`assist.frameKeep` 1.12 / 0.80 pace caps, §9).
- **The lethal desk costs a clean line nothing**: a 4-lap bot heat on the furnished desk finishes **2/2 with 0 falls,
  0 off-screen outs** and 1 bot↔bot contact; the `tests/props.test.ts` guard now watches falls and car hits alongside
  prop hits, and the containment unit tests run against `'walls'` mode on purpose.
- **Screen treatment** (§6.1, §10, §12): eliminated cars grey to 35 % opacity with a chalk puff at the last desk spot,
  no blob shadow or position chip below the desk plane; standings carry `OUT · fell off table / out of view` rows and
  the livery-coloured `ASSIST` chip; telemetry flags `TEETERING` and counts `car hits` and `falls` per heat.
- M5 verification is headless — 123 unit tests plus the two lab reports above. In the browser, run
  `http://localhost:5180/?autodemo=1`: the demo bots now keep themselves on frame, and a manual car can be driven off
  an edge, shoved, or down to an assist to see each path live.

### M7 (in progress) — audio pass (verified in Chromium, event record unit-tested)

- **The §11 cue set is live**: four panned engine voices whose pitch follows speed, a slide-noise loop reading the pack's
  worst `sliding`, thuds scaled by closing speed (with the low punch that says *shove*), stationery voiced per kind, the jump
  chirp and touchdown thud, the SAFE DESK rescue bonk, the fall whoosh-and-clatter, the deflating out tone, countdown beeps
  + `GO`, the rising two-tone out-of-view warning repeating faster as the clock drains, the lap chime and the finish fanfare.
- **The §10 feedback polish is in too**: impact *sparks* thrown off every hit (additive camera-facing sprites from a fixed
  pool, sized by the car's speed, on top of the existing puff), the fading `out` **ghost trail** — livery-tinted car silhouettes
  laid along the eliminated car's last metres, thinnest where it lost the race, the **draining timer ring** around the off-frame
  arrow (a full circle is a clean clock; it unwinds clockwise with the §5.4 grace), and the four **livery decals** (§10): P1
  stripe, P2 dots, P3 chequer, P4 carries its slot number, on a flat quad over each car's top and greyed out with the car.
- **The sim's per-step event record** (`src/sim/events.ts`, `state.events`) carries those facts out of `stepSim` without the sim
  knowing audio exists; `tests/simEvents.test.ts` (6 tests) guards the shove's speed + flag, the launch/landing pair,
  `eliminated · fell` on lethal vs `rescue` on SAFE, a bot heat's credited laps and finishing order, and determinism of the record.
  177 unit tests pass; `tools/heat-report.ts` is unchanged (36.9 s, 8 jumps, 1 car hit).
- Chromium: `__desk.audio()` reads the context closed until the first gesture, open after it (autoplay policy — the engine
  wakes on the first click or keypress); the setup screen's sound chip toggles the master mute live and disables the volume
  slider while muted; no console errors in manual or auto-demo runs.

### M7 (in progress) — tuning, 4-player stress and perf passes (measured with `tools/{tuning,stress,perf}-report.ts`)

- **The pace dial now scales the heat's clocks, not only the car** (§12 × §5.4 × §6.2): the out-of-view drain and recovery tick at
  `speedScale ×` their rates, the field freeze spans `pauseOnEvent / speedScale`, and the cap is `race.timeCap / speedScale` — the cap
  bounds *the §14 car's* race, so the lap goal stays reachable at every dial. The HUD prints the heat's own cap (`cap 240s` at 50 %).
  100 % is bit-identical everywhere: `heat-report` 36.87 s, `modes-report` 41.87 s / 4 finished / 0 outs.
- **The bot line stops aiming into stationery** (`bots.aimClearProx` 0.45, `bots.aimClearSpeed` 0.6): `followTrackIntent` moves a
  blocked aim point across the centreline, but only for the walking-pace case — a full-pace rail contact is a deflection the car carries.
  The **stuck reverse is steered** back onto the lane the bot came from and runs longer on repeats. The tuning grid (`tools/tuning-report.ts`)
  runs 12 pace × lap cells at 4 bots: every cell now finishes 4/4 with 0 falls and 0 camera outs, 100 % × 4 laps in 41.5 s with a 10.09 s
  best lap, 50 % × 4 laps in 67.6 s / 16.42 s (the §9 15 s target), 25 % × 4 laps in 128.6 s and 10 % × 4 laps in 297.3 s inside their scaled caps.
- **Four players, headlessly** (`tools/stress-report.ts`, `tests/stress.test.ts`): four cars driven by a seeded human simulator — flat out
  with a 0.5-1.5 s mistake every 5-12 s — under the live rig. At the shipped 50 % dial: 57.0 s heat, 4/4 finished, **0 falls, 0 camera outs,
  0 % of frames with nobody on frame, 0 % with the lead car off frame**, worst out-of-view clock 0.37 s against the 3 s budget. Clamped aspects
  cost framing rather than cars (4:3 puts 6 % of one car's race off frame, 21:9 none, both 4/4 finished). The soak guards the invariants:
  no car inside blocking stationery, shoving separates within a step, no non-finite state, one elimination reason per car.
- **The sim is nowhere near the frame budget** (`tools/perf-report.ts`): one 60 Hz frame at the widest line-up — four drivers, the rig, two
  `stepSim` substeps — costs **0.050 ms of 16.67 ms**, and a whole 4-lap heat simulates in 0.16 s of wall time (420× real time). `stepSim`'s
  three per-step snapshots are now reused scratch rather than allocated, which flattens the heap to **0.17 MB across 12 000 4-car frames**
  (`--expose-gc`) with every measured race bit-identical. In Chromium `__desk.loop()` reports `rafHz` 165, `renderSkip` 3, `presentedFps` 55
  (the §8.1 cap on a 165 Hz display) with **73 draw calls, 3 604 triangles, 129 geometries, 27 textures** per presented frame.
- 184 unit tests pass.

### M8 — dynamic props (`tools/dynamic-report.ts`, 19 guards in `tests/dynamicProps.test.ts`)

- **Loose pens are struck, not stood against** (§8.7). A `roller` takes the hit's impulse at the offset it landed on — a square hit shoves
  it, a hit near its end spins it — and it *gives way* rather than reflecting the car, so the whole cost of the hit is `props.rollerSpeedKeep`
  0.9 of the car's speed, the spec's 10 %. Measured directly: a 1.6 m/s car exits the contact at 1.49 m/s with the pen away at 0.46 m/s and
  spinning at 104 rad/s; desk friction at 0.35 m/s² stops it 0.30 s later, and its spin is held against `contact velocity / radius` so a pen
  that is *rolling* looks like it is rolling.
- **A pen that leaves the desk is not missing from the map.** Past an edge it is `gone` — parked out of reach, not collidable, not drawn —
  and it is back at its authored pose 5.01 s later with no velocity. In the measured contact it went off 0.43 s after being struck.
- **The seesaw's tilt is a height** (`ruler-seesaw`, at the near lip of the jump gap, clear of the pencils it jumps over). Grounded cars standing
  off its pivot drive a critically damped tilt clamped to ±6°, returned flat in 0.4 s, and `surfaceHeightAt` reads that tilt, so the end that went
  down is lower than the end that went up. Measured: 0.67° of tilt in a 50 % heat, 1.70° in a 25 % heat, and the same heat's line never needs the rescue rule.
  It is drawn as what it is — a 10 mm ruler balanced on a pencil, 22 mm over the desk — because a 10 mm plank lying flat in the gap read as part of the
  pencil pile it sat half on top of.
- **Where they stand is a visibility decision, not a free one.** Measured over a 66 s 4-bot heat with the live rig (1.81 × 1.02 m frame): the seesaw is on
  frame for 30 % of the heat, the paper aeroplane and the pencil case for 10 % each, the loose pens 7 % and 13 %. The two legal spots for a *blocking* prop
  in that half of the desk are the corners, and a pen moved 0.3 m closer to the lane — still inside the §7.5 centreline guard — took 19 hits in a heat, ate
  8.48 m of travel out of one pen and put a bot out of frame. Runoff pockets are where a pen belongs; they are seen when a car ends up in one.
- **The paper aeroplane and the pencil pile never stop a car** (§8.7): `debris` is flung in its own phase rather than resolved as a contact,
  a fling only catches the prop up to the car's own speed, and paper falls at 1.6 m/s² instead of 6.5 so a flicked plane actually flies. In a
  4-lap heat the plane travels 4.4 m and the pile 1.8 m with **0 prop hits**; a car driving through the plane ends the run at the same speed as
  the same coast on a bare desk (unit guard).
- **A flung plane tumbles, then stops tumbling.** Its twist comes only from the sideways part of the pass (`props.debrisFlint` 2.5 — driving straight
  through it sends it flat), it is clamped to `props.debrisMaxYaw` 6 rad/s and drags out at `props.debrisYawDamp` 4 1/s. Before this there was no drag on
  a `debris` spin at all, so a plane flicked early in a heat kept winding up for the rest of it: paper behaving like a wheel. Measured: the drawn plane's
  rotation moves less than 0.02 rad in the last half-second after a fling (unit guard).
- **Fast cars mount a pen rail** (§8.5): above `props.railMountSpeed` 1.5 m/s of closing speed a rail contact is a kerb — the car keeps
  `railSpeedKeep`, gains `railMountLift × closing` of vertical speed, is not pushed out, and is then *supported* by the rail rather than walled by
  it until it steps off the far end. Below the threshold it is the M4 clip, unchanged, which is what the chute line is tuned around (1.0-1.3 m/s).
- **Nothing moved the full-pace measurements**: `heat-report` 36.87 s bare / 36.94 s furnished, `modes-report` 41.87 s / 4 finished / 0 falls /
  0 off-screen outs on both desks, `tuning-report` 100 % × 4 laps 41.5 s with a 10.09 s best lap. Only the 50 % cells shifted, by 0.2 s (67.6 → 67.4 s, best
  lap 16.42 s unchanged), where the seesaw is on the line a wide car uses — see `TUNING_NOTES.md`.
- **Solo is the default now.** The setup screen opens on one human (P1 · WASD) with P2/P3/P4 bot-filled, and the pace slider opens at
  `car.paceDefault` 0.4 — 0.80 m/s. `tools/tuning-report.ts` runs the dial off that default, so the grid's middle cell is 40 % now:
  83.1 s for 4 laps, 4/4 finished, 0 falls, 0 camera outs, 20.16 s best lap. The other cells are untouched (41.5 / 128.6 / 297.3 s).
- **The drawn desk got heavier, a little.** In Chromium `__desk.loop()` now reports 96 draw calls and 3 812 triangles per presented frame
  (from 73 and 3 604), with `rafHz` 165 / `renderSkip` 3 / `presentedFps` 55 unchanged — the three new models are a handful of primitives each.
- 195 unit tests pass (19 files).

### M6 — game modes (measured headlessly with `tools/modes-report.ts`, flow verified in Chromium)

- **The flow** (§2): boot → setup screen → `RACE` (or `Enter`) → grid countdown `3…2…1…GO` (3 s count + 0.7 s of GO, under
  which the heat is already running). The setup screen's **pace slider** (`10 … 100 %` of `car.topSpeed`, opening at `car.paceDefault` = 50 %) is a heat
  option like laps and desk mode: `__desk.start({ speedScale: 0.5 })` and the slider both run the heat with top speed, throttle,
  braking and reverse at half, and the mode strip reads `pace 50 % (1.00 m/s)`. The countdown is wall-clock in the state machine and the sim is not stepped during it,
  so throttle is ignored until GO and no out-of-view clock can run. `Esc` opens the clickable pause menu mid-race
  (Resume / Restart / Back to setup); blur / tab-hide / window-resize pause **only while racing**, and a decided heat stops
  stepping until the results panel's `RACE AGAIN` / `CHANGE PLAYERS` (or `R`) moves on. The setup panel covers the whole window
  over the canvas, so `startRace` hides it before the countdown starts — verified in Chromium (`display: none` for the whole
  `countdown` and `racing` phases), which is the fix for it sitting over the heat it had just launched.
- **Slots and hot-plug** (§3.1, §3.2): four fixed slots, slot index = car id. Default line-up P1 WASD, P2 arrows, P3/P4
  bot-filled. Pressing any button on an unclaimed pad claims the lowest open slot — live on the setup screen and through the
  countdown, closed at GO; a pad that joins mid-race is inert, and a pad unplugged mid-race hands its car to a bot labelled
  `pad lost → bot`. A pad-less pad slot drives with `I J K L` as fallback; clicking a slot cycles sources with a keyboard
  conflict guard. Mapping measured in `tests/gamepad.test.ts`: triggers → throttle/brake, left stick X → steer (0.15 deadzone),
  `A`/`B`/D-pad digital fallbacks.
- **Bots hold their line** (§9): a clean 4-bot heat on the furnished lethal desk (seed 1337, 4 laps) finishes **4/4 in 41.9 s,
  0 falls, 0 off-screen outs**, 4 bot↔bot contacts — and the same heat on a SAFE desk is *identical*: the bots never trigger the
  rescue rule, which exists for human mistakes. Ten-minute-per-mode soak (five 12-lap heats per desk, 596 s of sim time each):
  **0 falls, 0 rescues, 190 laps** on both modes, 16 bot↔bot contacts, and 4 camera outs per mode — all in the marathon heats
  after combative pile-ups, where the 3 s grace expired while a knocked-about bot was still sliding (§5.4 applies to bots too;
  a pinned bot now unsticks in 0.4 s once it is off frame, which cut these outs from 6 to 4).
- **LETHAL vs SAFE DESK** (§7.6 × §8.6): the flat-out stress heat — four cars, throttle pinned, only the steering line — tells
  the modes apart. On **lethal**, 3 of 4 cars are dropped off the hairpins within **8.1 s** and the heat is decided by walkover;
  on **SAFE**, **0 falls and 420 rescues**, and the heat runs the full 120 s cap — every overshoot costs 20 % of speed and
  0.4 s of reduced grip, nothing leaves the table. Unit-tested edges: a hard crossing rescues (cost, no stun); a slow lean on
  an edge is a **clamp with no penalty**; an airborne overshoot is dragged back over the desk and lands with the cost; and
  out-of-view elimination stays exactly as fatal in SAFE mode as in lethal.
- **Race-end rules** (§6.2): the 12-lap heats on either desk score the cars still running as **DNF (time)** at the 120 s cap;
  a field collapsed to one runner (scripted falls at t = 25) declares that runner the winner by **walkover at 25.0 s**; and a
  car that already finished does **not** end the other runners' heat — they keep racing for their own positions (each case a
  separate unit test).
- **Countdown and line-up unit tests**: `3…2…1…GO` in order, the hand-over to racing, reset between heats; the M6 default
  line-up, the slot cycle guard, and a pad claim that never steals a keyboard half.
