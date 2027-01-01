# Tuning notes

Changes to `src/config.ts` values, with the reason (GAME_SPEC §16). Newest milestone section first.

## Solo defaults: one human, three bots, 40 % pace (`car.paceDefault`, `src/input/slots.ts`, `src/ui/setup.ts`)

**No sim value moved.** These are the two things a player meets before pressing RACE, and both were tuned for the heat most people actually
play: alone, against bots.

| knob / default | value | why |
|---|---|---|
| shipped line-up (`M6_DEFAULT_SLOTS`, `defaultSetupState`) | P1 keyboard A, P2/P3/P4 **bot** | the previous default claimed P2 for the arrow half, so a solo player started a 4-car heat with an empty seat nobody had chosen, and the second car sat on the keyboard nobody was using. Three bot slots are also where a second and third player land: the cycle now hands out `arrows` and then `IJKL` when a slot is clicked, which the previous line-up had already locked up |
| `car.paceDefault` | 0.5 → **0.4** (0.80 m/s) | the dial is the setup screen's only handling control, and at 50 % a first-time solo player is driving a 1.00 m/s car through 2.94 m hairpins against three bots that run their own seeded pace. 40 % is the same handling at a lower ceiling with the full §14 car still a drag away |

**Measured.** The 40 % cell was not in the tuning grid before (the grid runs `1.0, car.paceDefault, 0.25, car.paceMin`), so `tools/tuning-report.ts`
was re-run: 40 % × 4 laps finishes 83.1 s, 4/4 finished, 0 falls, 0 camera outs, best lap 20.16 s — the same clean shape as the 50 % cell it replaces
(67.4 s) with more room in it. The 100 %, 25 % and 10 % cells are unchanged (41.5 / 128.6 / 297.3 s), as are `heat-report` 36.87 / 36.94 s and
`modes-report` 41.87 s / 4 finished / 0 falls / 0 outs, which measure at their own stated pace rather than at the default. `tests/pace.test.ts` and
`tests/slots.test.ts` now assert the new defaults, including that a pad claims P2 rather than P3 in the solo line-up and never touches a keyboard half.

## M8 dynamic props: the §8.7 line-up, and a pen rail you can ride up onto (`props.*`, `src/sim/props.ts`, `src/sim/state.ts`)

**No existing prop, car or collision value moved.** Every new number below is a new knob for a kind that did not exist before, so the
full-pace regression set is unchanged: `tools/heat-report.ts` 36.87 s bare / 36.94 s furnished, `tools/modes-report.ts` 41.87 s / 4 finished /
0 falls / 0 camera outs on both desks, `tools/tuning-report.ts` 100 % × 4 laps 41.5 s / 10.09 s best lap. (The furnished heat reads 36.94 s rather
than the 36.92 s the first M8 measurement recorded: damping a flung pencil pile's spin changes where it ends up, which moves one car's route by a
single 1/120 step. Nothing else in the regression set moved.)

| knob | value | why |
|---|---|---|
| `props.rollerFriction` | 0.35 m/s² | the spec's own figure (§8.7). A struck pen rolls for a visible moment rather than snapping to a stop |
| `props.rollerSpeedKeep` | 0.9 | §8.7's "costs the car 10 % speed". Measured as written: the pen *gives way*, it does not reflect — an earlier version that applied the ordinary restitution bounce took a 1.55 m/s car down to 0.17 m/s, which is a wall, not a pen |
| `props.rollerImpulseGain` / `rollerSpinGain` | 0.55 / 3.5 | how much of the closing speed the pen picks up as travel and as yaw. 0.55 puts the pen away at roughly a third of the car, far enough to be seen moving, near enough to still be a hazard |
| `props.rollerSpinMatch` | 6 1/s | "angularVel must match contact velocity": the pen's spin relaxes toward `speed / radius`. Without it a square hit left 8 rad/s of spin on a pen standing still, and a rolling one looked like it was sliding |
| `props.rollerYawDamp` | 3 1/s | a glancing hit's heading drift dies within about a second, so a pen ends up rolling along its own length |
| `props.respawnTime` | 5 s | §8.7's figure. The map must not degrade over a long heat: measured off-desk at 0.43 s after a hit, back at the authored spot 5.01 s later with no velocity |
| `props.seesawMaxTilt` / `seesawReturnTime` | 6° / 0.4 s | §8.7's figures. The spring is critically damped (`ω = 2 / returnTime`), so it settles rather than rocking; measured tilt in real heats is 0.67° at 50 % and 1.70° at 25 % — well inside the clamp, which is the point: it rocks enough to change the height a car stands on, not enough to flip one off |
| `props.seesawCarTorque` | 1.6 | how hard a grounded car standing off the pivot drives that end down. 1.6 tips to about a third of the clamp under one car, which is enough for the tilt to be a height a car notices (0.013 m across the plank) without flipping a car off the ruler |
| `props.debrisFriction` | 6 m/s² | paper drags harder than a pen. Tuned down from 1.2 → 3 → 6 because at the low values the pencil pile ended every heat several metres from where it was authored |
| `props.debrisFling` | 0.2 | a fling catches the prop up to the car's own speed and no further (the code refuses to push a prop already going as fast as the car). 0.8 flung the plane faster than the car that hit it, which reads as a catapult |
| `props.debrisLift` / `debrisGravity` | 0.25 / 1.6 m/s² | the plane has to actually fly. At the car's gravity of 6.5 a 0.04 × speed hop was gone in one step; paper falling at 1.6 m/s² gives a flicked plane a visible ~0.4 s of air |
| `props.debrisFlint` / `debrisYawDamp` / `debrisMaxYaw` | 2.5 / 4 1/s / 6 rad/s | a plane's tumble was undamped: whatever twist a pass left on it stayed on it, so a plane flicked early in a heat wound up and kept spinning for the rest of it, which reads as a wheel rather than paper. The twist now scales the sideways component of the pass (a straight-through hit sends it flat), drags out at 4 1/s, and is clamped at 6 rad/s — about a turn per second at the peak, and gone within a second of landing. Measured peak tumble in real heats: 6.0 rad/s in a 100 % heat, 3.2 rad/s for the plane in a 50 % heat |
| `props.railMountSpeed` | 1.5 m/s | §8.5's "cars can mount a pen rail if fast", set above the chute line's real closing speeds (1.0-1.3 m/s), so the shortcut keeps the behaviour it was tuned around and only a car arriving too fast pays with a kerb |
| `props.railMountLift` / `railMountRide` | 0.35 / 0.02 m | the kerb's vertical speed, and how far below a rail's 26 mm top face counts as standing on it rather than hitting it. `railMountRide` has to sit under the rail height — 0.05 (`props.clearance`) would have made every grounded car immune to rails |

**Where the new props stand was re-tuned on what the camera actually shows.** Measured over a 66 s 4-bot heat under the live rig (1.81 × 1.02 m frame): the
seesaw is on frame 30 % of the heat, the plane and the pencil case 10 % each, the loose pens 7 % and 13 %. Two attempts to make the pens more visible were
rejected on measurement — at `(-1.44, 0.16)` and `(-1.46, -0.2)` they still passed the §7.5 centreline guard (0.11 m and 0.09 m off the lane) but took 15-19
prop hits in a heat, drove one pen 8.48 m across the desk, and put a bot out of frame; the shipped `(-1.6, -1.02)` / `(1.6, -0.55)` pair is 0.25 m off the lane,
registers 0-2 hits, and leaves every heat 4/4 finished. The seesaw moved from `(0.02, 0.47)` to `(0.02, 0.55)`, out from under the pencil pile it was half
sitting on, and its `size[2]` went 0.01 → 0.022 so the drawn 10 mm ruler on its pencil fulcrum and the height the sim reports are the same object.

**One measured consequence of putting a new object on the desk.** The seesaw is a `surface` (grip 1.15) at the near lip of the jump gap, off the
bots' line but on the line a wide car uses, so the 50 % tuning cells moved by 0.2 s — 67.6 → 67.4 s, best lap unchanged at 16.42 s. The 100 %, 25 % and
10 % cells are unchanged. The loose pens went into the runoff pockets outside hairpins B and C, where the blockers' centreline guard already has
room for them, so a clean heat registers 0 hits on them; they only matter to a car that missed a corner, which is what they are for.

**Rejected on measurement.** Mounting a rail while requiring the car to be *grounded* re-collided with the same rail on the next substep and got
pushed back out of it: a 1.85 m/s car came out at 0.27 m/s going backwards. The mount had to become sticky — allowed while airborne, and then
skipped entirely once the rail is the thing supporting the car — before a fast car carried through at 1.56 m/s.

## M7 tuning pass: the heat's clock follows the pace dial, and the bot line stops aiming into stationery (`bots.aimClearProx`, `bots.aimClearSpeed`, `src/sim/{visibility,state,racing,driverAssist,bots}.ts`)

**No car, grip or collision value moved.** This pass tunes what the *time structures around* the car do, and the bot's line. The
full-pace regression set is bit-identical afterwards: `tools/heat-report.ts` still 36.87 s / 8 jumps / 1 car hit, and
`tools/modes-report.ts` still reads 41.87 s, 4 finished, 0 falls, 0 camera outs, 4 car hits on both desks.

**The pace dial scaled the car; it now scales the heat's clocks too** (§12 × §5.4 × §6.2). The out-of-view drain and recovery tick at
`speedScale ×` their §14 rates, the field freeze spans `visibility.pauseOnEvent / speedScale` of wall time, and the race cap is
`race.timeCap / speedScale`. At 100 % every one of these is the §14 number unchanged. The reason is the cap: §6.2's 120 s bounds
**the §14 car's** race, so a dial that slows the car without scaling the cap silently changes the heat's *length in laps* — the
grid below measured 25 % × 4 laps and both 10 % rows finishing 3 cars and DNF-ing one purely because the absolute cap arrived
first. With the cap on the dial, every cell finishes 4/4. The HUD's mode strip prints the heat's cap (`cap 240s` at 50 %), because
a heat that runs past 120 s must not read as a bug.

**New `bots.aimClearProx` 0.45 and `bots.aimClearSpeed` 0.6** (§9). `followTrackIntent` chases an aim point, and a pursuit line aims
*through* whatever sits at it. The bot's rival-avoidance line-shift can put a pen rail end-cap or a book-stack corner exactly on that
point, and the bot then grinds the throttle against it — the pin the §9 stuck recovery exists for. The aim is now moved to the other
side of the centreline (or to the centreline itself if both sides are blocked) when the blocking `solid`/`rail` is within
`aimClearProx` of the car **and** the car is below `aimClearSpeed`. The two gates are the whole tuning: the pin is a walking-pace event,
measured at ~0.2 m/s at the low dials, while a full-pace heat's normal line passes within centimetres of the same rails at 3 m/s, where
the contact is a rail deflection the car carries through (`props.railSpeedKeep`, §8.5) and rerouting only costs the bot time it then
spends out of frame. Swept on the four heats the pass cares about (4-bot lethal, live `CameraRig`, 16:9):

| aim rule | seed 42 @ 100 % | seed 1337 @ 100 % | 1337 @ 50 % | 1337 @ 25 % |
| --- | --- | --- | --- | --- |
| off | 2/4, **2 camera outs** | 3/4, 1 out | 4/4 | 4/4 |
| unconditional | 2/4, 2 outs | 4/4 | 3/4, 1 out | 4/4 |
| prox 0.45, speed 0.6 **(shipped)** | **4/4, 0 outs** | **4/4, 0 outs** | **4/4, 0 outs** | **4/4, 0 outs** |

**The stuck reverse is steered, and escalates** (`src/sim/bots.ts`). It used to reverse straight back along the axis the car was pinned
on, which drove the bot straight back into the same pocket the moment its pursuit line resumed: the seed-1337 50 % heat oscillated —
reverse out, re-drive the line, pin again — for the whole heat, and the car went out on the out-of-view clock while pinned at 0.02 m/s,
violating §9's "bots can only be eliminated by falling off the table" at the *shipped default dial*. The reverse now aims the car's
nose away from a centreline sample ~0.6 m behind `car.trackIndex`, so reversing walks the car back onto the road it came in on
(steering authority inverts with the reverse, so the steer command is the negated pursuit of that heading), and `BotProfile.stuckEpisodes`
extends the reverse by ×2 then ×3 on repeats, because a bot that has unstuck and pinned again is in a pocket its line keeps finding.

Measured after (`tools/tuning-report.ts`, 4-bot lethal heats on the live rig, seed 1337): 100 % × 4 laps 41.5 s / best lap 10.09 s;
50 % × 4 laps 67.6 s / 16.42 s, 4/4 finished, 0 falls, 0 camera outs (was: one bot pinned from t ≈ 12 s, out at 23.7 s);
25 % × 4 laps 128.6 s and 10 % × 4 laps 297.3 s, both 4/4 inside their dial-scaled caps. The §5.5 recovery scenario is unchanged at
100 % — a 2 s hesitation at full pace puts a human 5.45 m behind and out of frame in 4.12 s — which is the intended design tension,
not a defect: the assist ceiling (+15 % of the heat's top speed, §5.5) measures 1.097 against a 1.15 ceiling, so the assist is doing
what it claims and the grace is what ends the heat.

**Guards** (`tests/pace.test.ts`, `tests/bots.test.ts`, 177 → 184 tests): the grace budget follows the dial; the field freeze spans
wall time at the dial; a 25 % 4-lap heat finishes only *because* the cap followed the dial; and the shipped 50 % dial's seed-1337
4-bot heat finishes 4/4 with 0 falls and 0 camera outs.

## M7 4-player stress pass (`tools/stress-report.ts`, `tests/stress.test.ts`)

Four cars driven by a seeded **human simulator** — a clean pursuit line pushed at 0.94-0.99 of the corner-speed limit, with a
0.5-1.5 s mistake (throttle off, steering pulled to one side) every 5-12 s — under the live rig with `main.ts`'s interleaving. At the
shipped 50 % dial on the lethal desk: **57.0 s heat, 4/4 finished, 0 falls, 0 camera outs, 0 % of frames with nobody on screen, 0 %
of frames with the lead car off frame**, worst out-of-view clock 0.37 s against a 3 s budget, worst pack spread 1.81 m, 23 car hits.
Clamped frames cost framing, not cars: 4:3 (`1.65 × 1.24 m`) put 6 % of one car's race out of frame and 21:9 (`2.10 × 0.90 m`) 0 %,
both finishing 4/4 with 0 outs. The hot-rod dial is where people actually get eliminated: 100 % with mistakes runs 41.2 s, 3 finished,
1 fell on the lethal desk, and on the safe desk 3 finished with **1 camera out** at the assist ceiling already pegged at 1.0 — the §5.4
grace, not the assist, is the thing that decides those heats.

`tests/stress.test.ts` holds the headless invariants a 60 s four-car soak must never break: no live car ever overlaps blocking
stationery (`separate(carBox(car), propBox(prop))` reports zero depth after the step that resolved it), car-car shoving separates
within a step, no car position or speed goes non-finite, and no car leaves the heat with more than one elimination reason.

## M7 perf pass (`tools/perf-report.ts`, `src/sim/state.ts` scratch buffers, `__desk.loop()`)

**The sim is not the budget.** Headless, at the widest line-up, one 60 Hz frame's worth of work (4 bots' intents, the rig, two
`stepSim` substeps) costs **0.050 ms of the 16.67 ms frame — 0.3 %**, against 0.027 ms for 2 cars; the drivers alone are 0.003 ms and
the rig 0.002 ms. A whole 4-car 4-lap heat at 50 % simulates in 0.16 s of wall time for 67.9 s of race: ~420× real time. The renderer
is what spends the frame, and in Chromium with 4 bots the harness reports **`rafHz` 165, `renderSkip` 3, `presentedFps` 55** — the §8.1
cap's documented behaviour on a 165 Hz display (`ceil(165 / 60 − slack) = 3` ticks) — with **73 draw calls and 3 604 triangles** per
presented frame, 129 geometries and 27 textures resident.

**One low-risk allocation change**: `stepSim`'s three per-step snapshots (`was`, `before`, `hardContact`) are module-scratch `Map`s
cleared at the top of each step rather than allocated by it, with their per-car entries rewritten in place. `stepSim` is not reentrant
— one call per substep, from `main.ts` and from the lab harnesses — so nothing outlives a step. With `--expose-gc` the heap growth
across 12 000 4-car frames is **0.17 MB**, i.e. effectively flat; the measured race is bit-identical (41.87 s heat, 36.87 s heat-report
row unchanged).

`__desk.loop()` now reports what one draw costs: `drawCalls`, `triangles`, `geometries`, `textures` from `renderer.info`, plus
`simStepsLastFrame`, alongside the existing `rafHz` / `presentedFps` / `renderSkip`.


## M7 audio pass: the cue set and its levels (`audio.*`, `src/audio/audio.ts`)

**New `audio` block** (§14). The §11 audio set lands: a WebAudio-only cue list — per-car engine oscillator pair (pitch
follows speed, panned slightly L→R by slot, all four sitting low in the mix), a band-passed noise loop whose gain reads how
hard the pack is sliding, and synthesised cues for collisions (thud scaled by closing speed, with a low punch on a shove),
stationery hits voiced per kind (wall thud, dull paper absorb, rail tick, eraser spring), the jump launch/landing pair, the
SAFE DESK rescue bonk, the fall whoosh-and-clatter, the deflating elimination tone, the rising two-tone out-of-view warning,
countdown beeps + GO, lap chime and finish fanfare. Levels are tuning knobs, so they live in `config.ts`:
`audio.masterVolume` 0.7 (what the setup screen's volume slider drives), `engineIdleHz` 55 / `engineHzAtTopSpeed` 190 (the
pitch range a car walks through from standstill to flat out), `engineGain` 0.055 and `slideGain` 0.12 (fractions of master —
four engines plus slide noise must never mask the impact cues), and `warnIntervalFrom/To` 0.55/0.16 s (the §5.4 warning
beep cadence from the warn threshold to a full drain).

The sim side of the split is `state.events` (`src/sim/events.ts`): one step's worth of hits, jumps, landings, rescues,
laps, finishes and eliminations, cleared and refilled by `stepSim`. The audio layer is the only consumer that *needs* it —
diffing car state per frame in `main.ts` would re-derive the same facts worse — but it is a general record: labs and tests
ignore it, and `tests/simEvents.test.ts` guards the record itself (a shove carries its closing speed and shove flag, a jump
pairs its launch with its landing, lethal edges end in an `eliminated · fell` where SAFE edges end in a `rescue`, a bot heat
records its credited laps and finishing order, and the sequence is deterministic for identical inputs).
The 168 → 177 test pass confirms the plumbing changes nothing about the race itself: `tools/heat-report.ts` still reads
36.9 s / 8 jumps / 1 car hit.

## The pace dial now opens at 50 % (`car.paceDefault`, `src/ui/setup.ts`)

**New `car.paceDefault: 0.5`** (§12/§14). After the slow-pace playtests it was clear 50 % is where the game should *start*:
the setup screen's pace slider opens on the half car (1.00 m/s), and the §14 car stays one drag up at the slider's top.
The sim-level default (`createSim` with no pace option) is deliberately **unchanged at 1**, so every lab report and unit
harness keeps running the §14 car unless it asks otherwise; `__desk.start()` likewise stays explicit. Only
`defaultSetupState()` moved — which is what a player pressing `RACE` gets. `tests/pace.test.ts` now guards both halves
of that split.

## The lead car is guaranteed on frame (playtest fix, `src/render/cameraRig.ts`, `camera.leadHoldMargin`)

**New `camera.leadHoldMargin: 0.05 m`** (§14). A slow-pace playtest saw the human lead car sit out of the viewport while
leading. Three gaps in the lead-hold rule, all visible only once measured with the game's own loop interleaving (rig ticks
once per ~60 Hz frame, the sim substeps against the frame frozen at the top of the tick — `tools/camera-report.ts` now uses
that timing too; stepping the rig per 1/120 s substep, as it used to, hid the lag entirely):

1. **The presented target could lag out of the lead's hold band.** `aimAxis` may place the *aim* at the very edge of the
   lead's band (the cheapest framing that holds it), and the damped follow chases that aim with lag — at exactly the frames
   where the lead was against the frame edge. The hold is now enforced on the target the rig *presents*: after the follow,
   the target is clamped into the lead's band with 0.05 m of slack, so neither the follow lag nor the sim reading the frame
   one tick late can put the lead over the edge.
2. **The hold band ignored car height.** The band used the ground quad while `carIsInFrame` projects with the height term
   `(y − desk)·cos(pitch)` — an airborne lead (or one on the 12 mm ruler bridge) slipped out of a frame the rig believed it
   held, and `holdsLeadCar` (the urgency trigger) believed it too. The band is now the exact mirror of `carIsInFrame`: same
   corners, same margin, same projection.
3. **The hold dropped the car at the finish line.** `aimAtPack`/`holdsLeadCar` held only `state === 'live'` cars, so when the
   leader took the flag while trailers kept racing (§6.2 keeps them racing for their own positions), the camera followed the
   pack and the car leading the race — the one the perk belongs to — went off frame for the rest of the heat. The held set is
   now every car not eliminated, and the front car is the top of the standings, finished included.

`main.ts` also moves the rig *before* the sim substeps, so the out-of-view rule tests against the frame being presented
rather than the previous tick's.

Not a change to the elimination rules: the out-of-view clock still applies to every live car (§5.4). What changed is that
the camera can no longer *create* the situation where the lead is the one car draining. Measured
(`tools/camera-report.ts`, now at 60 Hz interleaving): lead car off frame 0 % in every framing, worst trailer oov 3.00 s
with 1 offscreen out per heat — the rule still outs trailers, never the leader. New guards in `tests/camera.test.ts`: every
frame of a moving heat judged on the frozen frame, the finished leader still held while a chaser races, and an airborne lead
held by its projected quad.

**Follow-up (same playtest): "held" had become "a toe in the frame".** A car 2 cm past the frame edge was still counted as
held, which reads as the lead being partly off screen. The hold band is now an explicit **containment** band — the whole
projected quad inside the frame — and for the lead car it contains the quad *plus `camera.leadForwardBuffer` 0.11 m*
(one car length, `2 × desk.carHalfLength`) of desk ahead of its nose: the lead perk is being fully visible with a car
length of road to see into. The strict band is imposed only on the lead (aim, urgency, and the presented-target clamp);
the lenient overlap test (`carIsInFrame`, out only when the whole quad is off screen) stays exactly where the game's
fairness needs it — the trailer-side elimination of §5.3. The camera report now measures the lead by containment + buffer:
still 0 % off frame in every framing; the trade is a few points of trailer frame time (car 1 77.6 % → 72.2 %), the aim
spending a little more of the frame on the road in front of the leader. Guarded by the `leadHeld` helper in
`tests/camera.test.ts` (whole quad + buffer points inside the frustum on the frozen frame, every tick of a moving heat).

## Pace dial on the setup screen (`car.paceMin`, `src/ui/setup.ts`, `src/sim/car.ts`)

**New `car.paceMin: 0.1`** (§14). The setup screen gained a slider whose **top end is the §14 car** — 100 % is
`car.topSpeed` 2.00 m/s unchanged, so no default heat or existing measurement moves — and whose bottom end is a tenth of it,
0.20 m/s: a walk, which is as slow as the desk can be run and still be a race (a lap takes ~70 s). At the time this section was written a 4-lap heat
at 10 % leaned on the absolute 120 s cap and did not finish; the M7 tuning pass above scales the cap with the dial, so the same heat
now runs 297 s and finishes 4/4.
The option travels as a heat option (`RaceOptions.speedScale` → `sim.speedScale`, clamped to `[car.paceMin, 1]` so the UI
cannot invent a faster car), the same route the lap goal and desk mode take.

**What scales, and why those four**: `stepCar(…, pace)` multiplies `topSpeed`, `accel`, `brakeForce` and `maxReverse` by the
dial. Scaling the cap alone would leave a car with full throttle and full brakes trying to reach a speed it is capped under —
it would spend every corner exit pinned at the ceiling, which reads as a duller car rather than a gentler one. Scaling the
four together makes a 50 % heat the same car driven more gently: the grip ceiling, the slip threshold, the steering authority
and `maxYawRate` are untouched, so the hairpins stay drivable at the same relative throttle and the drive *lines* are the same
lines. `car.maxLateralAccel` deliberately does not move: at half pace no corner on the desk is grip-limited any more than it was.

**Driver layer follows the heat, not the §14 car**: `cornerSpeedAt` / `cornerSpeedAhead` / `followTrackIntent` / `botIntent`
take the heat's top speed (`heatTopSpeed(sim)`), so bots brake for corners against the ceiling they actually run under, and the
braking horizon scales with the scaled brake force. Without this a bot in a 50 % heat still aims at 2.00 m/s through the far
straight and brakes far too late.

**Left absolute on purpose**: `collision.shoveSpeed` 1.20 m/s (§8.5) and the catch-up assist (§5.5) are not scaled. A slow heat
therefore shoves less — a rival closed at under 1.2 m/s is leaned on rather than thrown — which is the right side of the
trade for the players the dial exists for. Assist still multiplies the heat ceiling (+15 % of it), never the §14 one.

**The bot stuck threshold moves with the dial** (`src/sim/bots.ts`): the §9 anti-stuck rule fires at "under 0.15 m/s for
`bots.stuckTime`", which is an absolute speed. At 10 % pace a bot's *normal* speed is ~0.18 m/s and its corner speed lower still, so
every bot in a slow heat read itself as pinned against a prop and reversed for half of every second — measured as a 90 s 2-bot heat
crawling backwards to progress −1.0 m with a fall. The threshold is now `0.15 × (heat top speed / car.topSpeed)`, unchanged at
100 % pace, and the same heat runs a clean lap.

Measured (`tests/pace.test.ts`, 10 cases): half pace reaches 1.00 m/s flat out, the build-up at any moment is ~half the
full-pace speed, reverse caps at 0.30 m/s, assisted half pace tops out at 1.15 m/s, a 20 s 2-bot heat at 50 % never
exceeds 1.00 m/s while still driving, and a 90 s 2-bot heat at the 10 % floor reaches 0.174 m/s, completes a full 13.2 m lap
through the hairpins and records 0 falls. In Chromium the mode strip reads `4 laps · 4 gates · cap 120s · pace 50 % (1.00 m/s)`
and the telemetry peaks at 0.80 m/s through Turn 1.

## Camera framing fix — the lead car is always on frame (`src/render/cameraRig.ts`)

**No `config.ts` value changed**: this is the aim rule, not a tunable. The pack centroid is still what the frame is held on, but
`aimAxis` now treats **holding the lead car** (the live car with the highest track progress) as a hard constraint rather than one
preference among others. Candidate framings that leave the lead out are dropped outright, and the score order went from
*most cars held → front of the pack held → centred → moves least* to **lead held → most cars held → centred → moves least**.
Kept the same preference for staying where the frame already is, so a pack too wide for the frame still commits to one side
instead of flickering and being averaged back into the empty middle.

Why: with the centroid rule alone, a pack the frame cannot hold was scored by **how many cars it held**. Three cars clustered on one
side of the serpentine beat one car on the other, so the frame could sit on the trailers and put the leader out of vision — which
removes the whole advantage of leading and lets the leader be eliminated by `out of view` (§5.4) for being in front.

Why it is not leader-follow: the car-count term stays **above** the centring term. A framing that holds the lead *and* a trailer,
with the lead off-centre, beats a framing that holds the lead alone dead centre, so the trailing cars keep their half of the frame.
The lead is guaranteed a place in the frame, not the middle of it. The new lead/other hold-band intersection candidates are what make
that possible: without them the only lead-holding framings left are the lead's own centre and its band edge, both of which drop a
trailer the frame could have held.

Also `CameraRig.holdsLeadCar` (was `holdsAnyLiveCar`): the `emptyFrameUrgency` kick now fires whenever the frame has the **lead** out,
not only when it holds nobody, so the follow recovers the lead instead of idling.

Measured (`tools/camera-report.ts`, 2-car heat, 16:9, live rule): lead car **100 %** of its live time on frame (was 99.2 %), trailer
74.3 % (was 74.6 %) — the trailers are not measurably worse off; `no car on frame` stays 0 %; target off the pack centre stays
mean 0.31 m / worst 1.21 m. A 4-car bot heat on three seeds shows **0 frames with the lead off frame** out of ~5 000 per heat.
Guarded by four new cases in `tests/camera.test.ts`: a 3-trailers-vs-1-leader pack holds the leader; a lead-and-trailer framing
beats a lead-centred-alone framing and lands nearer the two cars' midpoint than the lead; the rig urges back to a lead it has
lost; and the lead is still held with `camera.frameOnDesk` on. `camera.mode 'leader'` (the M5 rule) is untouched.

## M6 — game modes

**New `race.countdownTime: 3` / `race.goFlash: 0.7`** (§2). Wall-clock in the app state machine (`src/ui/countdown.ts`), not sim
state: the sim is not stepped at all during the countdown, which is the whole implementation of "throttle is ignored until GO"
and "the out-of-view clock cannot run on the grid". 3 s is the count a kid can read; 0.7 s of `GO` overlaps the racing start so
there is no dead moment between "countdown over" and "race started" — the heat is already running under the flash. Tests pin the
`3,2,1,GO` sequence, the hand-over, and the reset between heats.

**New `rescue` section** (§7.6, §8.6): `speedMul 0.8`, `gripMul 0.7`, `gripTime 0.4` are the spec's "loses 20 % of its speed,
0.4 s of reduced grip". `inset 0.06` re-projects a rescued car clear inside the edge it crossed — car half-length is 0.055, so
anything smaller lands the car still touching the edge and the next step rescues it again, flashing `RESCUED` in a chain. The
one decision the spec text left open: the rescue *penalty* fires only above `desk.minContactSpeed` (0.35 m/s closing), the same
§8.5 hit-vs-scrape split desk edges already use — otherwise a car merely running along an edge would be rescued every single
step it leaned on it. Measured (`tests/safeDesk.test.ts`, `tools/modes-report.ts`): a hard crossing costs speed and grip with no
stun; a slow lean on the edge is a silent clamp; a bot heats record **0 rescues in ten minutes per mode**, so the rule measures
driver carelessness, nothing else.

**Why SAFE is containment, not three `safeWall` props** (§7.6, implementation note): the spec sketched three authored bumper
props at the known danger spots. Implementing rescue on `sim.edgeMode` instead (`src/sim/desk.ts`) keeps the §8.5 per-edge rules
in one place and contains the whole perimeter — a three-wall desk is still lethal where the walls are not, and the whole point of
the mode is "no sector of the desk ends your race".

**New `bots` section** (§9):
- `paceScale 0.92`, `lineOffset 0.05`, `speedNoise 0.03`, `aggression 0.35`, `cornerCurvature 1.5` — the §9 spec numbers;
  `cornerCurvature 1.5` is what makes "in a corner" measurable: the hairpins sit at 2.94 m⁻¹, the straights below 0.1.
- `avoidGap 0.16` / `avoidRange 0.45` / `gapRespect 0.25` — wider than the spec's 0.09 m avoidance bubble on purpose: two cars
  0.07 m wide need ~0.2 m of lateral room to pass, and avoidance that first fires 0.09 m from contact is a steering request
  too late to matter on a hairpin approach.
- `ramBrakeClosing 0.3` — added after the avoidance unit test caught a bot *gently ramming* a rival stopped dead on its line: it
  scaled its pace target and still arrived at 1.35 m/s, because pace scaling changes the target speed, not the momentum already
  built up. Now a blocking rival inside `gapRespect` with over 0.3 m/s of closing gets a hard brake while the steering keeps
  threading around it; the test requires the pass with **0 contacts**.
- `stuckTime 0.9` / `offFrameStuckTime 0.4` / `reverseTime 0.55` — found in the seed-42 four-bot heat: a bot launched off the
  book ramp, landed against the end cap of a pen rail, and ground the throttle into it at 0.04 m/s for the rest of the heat
  while the pack-centred camera slid it past the grace limit — exactly the §9 failure the anti-camera exception exists to
  prevent. A bot under 0.15 m/s for 0.9 s now reverses straight out for 0.55 s (brake at a standstill is reverse, clamped at
  0.6 m/s ≈ 0.33 m backed off the obstacle), and it does so after only 0.4 s once it is **off frame**: frame-keeping is a pace
  rule, and a pace rule cannot do anything to a parked car. Measured effect on the soak (five 12-lap heats per mode): off-screen
  bot outs 6 → 4, and the remaining four all happened while a bot was *moving* after combative contacts — which frame-keeping
  does cover.
- No assist, ever: `botIntent` scales its own pace target only (`frameKeepScale`, `speedScale`), never touches `assist.*`, so a
  bot can never become unbeatable (§9). Guarded by `tests/bots.test.ts`.

**§6.2's last-live-car rule written down precisely** (`src/sim/racing.ts`): the M5 code ended a heat whenever *exactly one car
was live and something was resolved*, which auto-finished the last runner the moment the winner crossed the line — a 2-car heat
could never run to the end, and positions were invented rather than earned. The implemented rule: a **walkover** fires only when
nobody has finished yet and at least one car has been eliminated; if the winner is already over the line, the remaining runners
keep racing until they finish, go out, or the cap scores them (§2.5). Each ending — walkover, keep-racing, DNF — is its own unit
test.

**`gamepad.steerDeadzone: 0.15`** (§3.2): a resting left stick — and the slow drift worn pads develop — reads as zero below this.
Triggers and the digital fallbacks are taken raw; analogue triggers are already continuous, and the keyboard attack/release
smoothing exists to make *keyboards* competitive with pads, not to smooth pads.

## Wheel steer fix — the front axle was negated once too few (`render/carMesh.ts`)

The car turned the right way but the front wheels pointed opposite the key. Cause is a frame-convention mismatch, not
input wiring: the mesh's forward is local −z while the sim heading convention is `forward = (sin h, −cos h)`, so the car
group rotates `-car.heading` — but the axle took the raw `steerVisual × visualSteerAngle` *inside* that negated group,
which steers the wheels to the opposite side. `frontAxle.rotation.y` now carries the same negation: pressing `D` angles
the wheels toward world +x — screen right — the side the car is turning. The input itself was already correct
(`car.steerVisual = intent.steer` keeps the real-car behaviour: the front wheels point where the wheel is turned, even
in reverse). Verified in the page against the live module: with `steerVisual = ±1` the wheel forward projects ±0.435
(= sin 0.45) onto the car's right axis at several headings, and a synthetic-`D` drive turns the car and the wheels the
same way.

## Presentation cap — `render.maxFps: 60` (§8.1, §14)

Locked the frame rate maximum at 60 fps. The cap gates **only `renderer.render`** in the RAF loop: the fixed-timestep
sim, keyboard smoothing (`bus.pollAll(dt)` inside the step loop, `dt = 1/120`), the camera follow and the fx layer keep
ticking on every RAF tick as before. That shape is not an optimisation, it is a fairness decision — the out-of-view test
is run against the live camera target (`stepSim` receives `cameraFrame`, §5.3), and the rig's damped follow is driven by
the loop tick, so throttling the *whole* loop would quantise the elimination zone to the presentation rate and make it
depend on the player's monitor. With the draw-only gate the sim, input feel and camera rules are exactly what they were
before the cap; only how often a frame reaches the GPU changed.

The RAF rate is measured (smoothed, clamped to 20–400 Hz) and the frame is presented every ⌈RAF rate ÷ 60⌉ ticks, which
is judder-free: exactly 60 fps on 60 Hz and 120 Hz displays. 60 is not a whole division of 144 or 165 Hz, so on those
displays a strict ≤ 60 cap presents 48 / 55 fps — the previous README claim of "165 fps in the capture browser"
becomes 55 there. The telemetry `fps` read-out now reports frames actually presented, not the RAF tick rate, and
`__desk.loop()` exposes the measured RAF rate and the chosen skip for checking the cap in the page. The skip counts a
whole RAF tick with a small slack (`ceil(rafHz / maxFps − 0.05)`): a 60 Hz display routinely measures a hair over 60,
and a bare `ceil` would then halve it to 30.

## Playtest fix 6 — the canvas was bigger than the window, so the viewport looked off-centre (`render/renderer.ts`)

Fix 5 explained the grid but did not match what the screenshots showed: the cars measured at screen fraction ±0.11 of the frame yet sat visibly right of the
screen centre. The cause is in the renderer, not the camera rules — `renderer.setSize(width, height, false)` left the canvas's CSS size unset, so the element
displayed at its **buffer** size (window × devicePixelRatio). On the 1.5× display used for playtesting that is a 1924 × 1242 canvas in a 1283 × 828 window: the
layout crops a third of the frame off the right and shows the frame's left edge instead, which is exactly the void band beside the desk. Every framing rule was
therefore being measured through a cropped window.

`setSize(width, height)` now keeps Three's `updateStyle` on, so the canvas CSS box matches the layout and the buffer stays at device resolution. Verified in the
page: canvas CSS 1283 × 828 with buffer 1924 × 1242 at dpr 1.5, and the desk's left edge now lands 385 px in — the 0.51 m of void the grid case predicts at
755 px/m, not a cropped third of the frame.

## Playtest fix 5 — the start line centres the cars; desk centring was never part of the spec

The screenshots after fix 4 still read as "not centred", and measuring the grid in the page explained why: the target **was** exactly the pack centrepoint
(target = pack = (−1.463, 0.772), both cars at screen fraction ±0.16). The scene looked off-centre because of geometry, not a bad aim — the grid sits 0.25 m from
the desk's left edge (x = −1.55, edge −1.80) and the frame is 1.7–1.9 m across, so centring the cars necessarily shows ~0.6 m of void on the left, and centring
the desk necessarily puts the cars off-centre. No fixed zoom resolves it: the cars are 0.11 m apart on a 3.6 m desk.

I first tried to buy the choice with a knob, `camera.deskBalance` (blend the aim from the pack centre toward the nearest target that keeps the frame off the void;
spent only inside the band that holds every live car). It worked mechanically — desk coverage 80 % → 88 %, grid void 0.57 → 0.28 m at 0.5, visibility unchanged — and
it was **removed** for a spec reason rather than a measurement one: nothing in §5.1–§5.5 says the desk should look centred. Adding a rule that trades the one
framing the spec does specify (sit on the cars) against a cosmetic preference was the wrong shape of fix, and a shipped value of 0 made the knob dead code.

So the shipped rule is the plain one, and the void is accepted. Measured at the grid (`tools/camera-report.ts`, 16:9, the tool's own grid case): target = pack
centre, aim off-centre **0.00 m**, cars at screen fraction **±0.10**, **0.57 m** of void at the left frame edge. Centring the desk instead would have put the cars
at −0.73 / −0.53, i.e. most of the way to the frame edge — the failure fix 4 was written to remove.

Heat numbers with the fix-4 aim and no desk limit (unchanged by this section): nobody-home **0 %**, car 0 / car 1 on frame **99.2 % / 74.6 %**, target off the pack
centre mean 0.31 m / worst 1.21 m, desk filling 80 % of the frame with the worst frame 60 % void.

## Playtest fix 4 — aim at the centre of the cars it holds, not the nearest legal point

**Centring term in `aimAxis` (`render/cameraRig.ts`)** — no new tunable. A playtest screenshot showed the camera "not centred": a car jammed into the
right edge of the frame with the whole left half of the frame empty. Cause: when the pack cannot all fit, the candidate chosen was `near(anchor, band)` — the
cheapest legal target that holds a car — and the cheapest legal target for a car is the edge of its hold band, which puts that car **just inside the frame**,
i.e. against the frame edge. Candidates now include each car's own centre and every pair midpoint, and equal-hold candidates are scored by how well they centre
the cars they hold. Score order is now: cars held → front of the pack held → centred on the held cars → distance already travelled (commitment, from fix 2).
`tools/camera-report.ts` grew the number for this: distance from the target to the live cars' average centrepoint.

**New `camera.centreTolerance: 0.3`** (§5.2): the `emptyFrameUrgency` boost (3× follow) now also fires when the frame has drifted more than 0.3 m from the pack
centrepoint, not only when it holds nobody. At ω = 7 /s a 1.6 m/s pack outruns the follow and the camera reads as pointed at the wrong place; the urgency closes
that gap while leaving the smoothing rule (§5.2, "never teleports") intact.

Measured (`tools/camera-report.ts`, 2 cars, 16:9, no bot frame-keeping): frames with nobody on frame 0.16 % → **0 %**; car 0 / car 1 on frame 90.4 % / 83.7 % →
**99.2 % / 74.6 %**; target-to-pack-centre mean **0.31 m**, worst 1.21 m (the worst is the moment a 2.5 m split forces the frame onto one car — with a 1.92 m frame
there is no target that centres both). Browser sample: 0.08–0.19 m off-centre at every sample with both cars on frame. The trailer's visibility dropping from 83.7 % to
74.6 % is the deliberate half of this trade: centring the held car means the one it cannot hold is properly out, arrow and drain bar, rather than half-in at the edge.

**Dev handle** `__desk.camera()`: returns the live target, the live cars' average centrepoint and the frame size, so framing can be checked in the page instead of
inferred from a screenshot.

## Playtest fix 3 — the desk-edge limit is off (`camera.frameOnDesk: false`)

**New `camera.frameOnDesk` (default `false`)** (§5.1, §5.2). Playtesting after fix 2 showed the same symptom surviving: the frame parked at
a desk edge with the cars outside it. Cause: the clamp and the pack aim disagree, and the clamp was winning. When the aim wants the target at
x = 1.3 to hold a pack running hairpin A and the limit says 0.895, the frame stops at the edge and the cars carry on out of it.

The rule is now explicitly **the cars, not the desk**: `aimAtPack` gets unbounded axis limits, so the pack hold works on its own and the frame
may hang over an edge into the void. `frameOnDesk = true` (with optional `deskVoidAllow` metres of overhang) keeps the desk-bound variant for
A/B, and `deskLimit` is the single place the two behaviours differ.

Measured (`tools/camera-report.ts`, 2 cars, 16:9, no bot frame-keeping): frames with nobody on frame stays **0.16 %**, car 0 / car 1 on frame
**90.4 % / 83.7 %** — identical to the clamped variant, which is the point: the clamp was not buying visibility, it was only refusing to show void.
What it costs is desk coverage 100 % → **85 %** of the heat (worst frame 47 % void), i.e. void beside the desk is now normal at the desk ends and
while the follow catches a spreading pack. Accepted: a frame pinned away from the cars is worse than an edge of void.

## Playtest fix 2 — the centroid must hold the pack (post-M5)

**`aimAtPack` (`render/cameraRig.ts`)** — no new tunable. A second playtest put **both** cars out of vision at the top-right while
both were still on the track. Cause: the centroid is not a safe answer on a serpentine. Two cars on opposite lanes are 2–3 m apart
against a 1.81 m frame (measured pack spread 2.8–3.0 m), so their average is the empty desk between them and the frame sits there with
nobody in it — 10.8 % of a 2-car heat. The anchor (centroid + travel bias) is now adjusted per axis: take the nearest point that holds
every live car's whole quad inside the frame if such a point exists on the desk; otherwise shift the least distance that holds the most
cars.

**Commitment, not centroid-nearest:** the first version of that rule picked whichever side of the too-wide pack was nearest the centroid,
which alternated as the pack moved, and the critically damped follow averaged the two valid framings back into the gap — the same bug,
measured as `nobodyHome` still 15 %. Candidates are now scored by (cars held, holds the front of the pack, distance from **where the frame
already is**), so it commits to one side and only leaves it when that side genuinely holds more.

**New `camera.emptyFrameUrgency: 3`** (§5.2): while the frame holds no live car the follow runs at 21 /s instead of 7 /s. The pack changes
shape faster than ω = 7 can cross the desk, so the transit itself was reading as both cars out. Result (`tools/camera-report.ts`, 2 cars,
16:9, centreline drive with no bot frame-keeping — the human case): frames with nobody on frame **10.8 % → 0.16 %**; car 0 / car 1 on frame
69.8 % / 81.7 % → **90.5 % / 83.7 %**; the desk still fills 100 % of the frame. For comparison the M5 leader rule holds car 0 100 % and car 1
65.8 %, i.e. the new framing trades ~15 % of the trailer's visibility for not ever showing an empty desk.

**`tools/camera-report.ts` grew** the numbers that made this visible: `% of frames with no live car on frame`, max pack spread, and the worst
single frame printed with car positions, on-frame flags and the target it chose.

## Playtest fix — camera framing (post-M5, before M6)

**New `camera.mode: 'centroid'`** (§5.2). Playtesting showed a black band filling the left of the screen. Cause: the
left link runs at x = −1.55 against the desk edge at −1.80, and the §5.2 target `leader − backBias·heading` lands near
x = −1.75 there, so with the 1.81 m frame its left edge reached x = −2.8 — about a metre of void beside the desk, at the
grid and at every start/finish pass. The frame is now held on the average centrepoint of the cars still racing (finished
cars and wrecks excluded: a wreck sits on the floor where it fell and would pull the camera off the desk for the rest of the
heat), biased along the pack's *average velocity* rather than a heading, because the cars point different ways. Same
`backBias` / `lookahead` numbers as the leader rule, so a moving pack is framed where it is going. `camera.mode 'leader'`
keeps the M5 rule for A/B.

**New `camera.deskVoidAllow: 0`** (§5.1): the frame footprint on the desk is `w` across × `h / sin(pitch)` deep, so the
target's x is kept inside `desk.halfX − w/2` and its z inside `desk.halfZ − h/(2 sin pitch)`. Measured on a 2-car bot heat
at 16:9 (`tools/camera-report.ts`): the clamped centroid shows the desk **100 %** of the heat, 0 % worst void; the
unclamped centroid 78 % / 47 %; the unclamped M5 leader rule 74 % / 54 % (target x range −1.70 … +1.50, so the frame was
hanging off both desk ends). `deskVoidAllow 1` reproduces the old framing if a designer wants the void back as edge margin.

**What did not change:** the out-of-view test itself (§5.3 — still the car's four corners against the live frame), the
grace/drain/recover values, the leader hysteresis and the field freeze, the assist trigger (§5.5 is still gap-to-leader) and
bot frame-keeping (§9). Consequence worth knowing before M6 tuning: with the camera on the pack centre the elimination zone
moves with it, so a leader who runs clear of the pack can be the one that goes out of frame. If that reads wrong in play,
the switch is `camera.mode 'leader'`, not a physics change.

## M5 — combat + elimination

**`desk.edgeMode: 'walls'` → `'lethal'`.** The M2 bumper placeholder retires; the spec default goes live (§8.6).
`'walls'` stays implemented as the containment *test harness* — the §8.5 impact/scrape rules stay unit-tested against a
desk that cannot kill (`tests/car.test.ts` calls `resolveDeskEdges(car, t, 'walls')` explicitly). `deskMesh.ts` already
hides the bumper rails when the mode is not `'walls'`, so the translucent rails disappeared with the flip.

**New `collision` section** (§8.5): `restitutionCar 0.35`, `shoveSpeed 1.2`, `shoveMul 1.6`, `maxPairsPerStep 4` —
straight from the §14 spec values. Measured against (`tools/combat-report.ts`): 1.8 m/s shove → victim exits 1.944 m/s,
pusher follows at 0.585; 1.0 m/s → 0.675/0.325 plain bounce; 0.2 m/s → both settle to 0.1, no stun.

**Resolver correction (bug, not tuning):** the first `resolveCarContacts` used the pure minimum-translation SAT push for
car↔car. Two cars closing head-on with a *cheaper sideways way out* resolved sideways — the shove slid the victim off
the nose instead of throwing it downroad, and telemetry missed the hit. Fix: pick each axis's own cheapest way out, then
choose the axis the cars are **closing on** (max closing; cheapest untangle when nothing closes). Documented in §8.5.
It also changed the demo heat: at the old demo pace the hairpin-B squeeze now registers as 1–4 legitimate bot↔bot hits
instead of silently sliding apart.

**New `fall` section** (§8.6): `eliminateY −0.30` (spec), plus `teeterMaxSupport 2`, `teeterGripMul 0.5`,
`tumbleSpin 3.2`. The 6-sample support test counts 4 wheel corners **and both axle centres** — 4-vs-2 support boundary
matters: a car 1 cm past an edge axis-aligned has 2 samples (teeters), not 4. `teeterGripMul 0.5` is the spec's "grip
halved"; measured effect: a 0.3 m/s sideways bleed survives ~8 % more speed over 4 steps on the edge than fully
supported (`tests/fall.test.ts`), enough to feel loose without being ice. `tumbleSpin 3.2` was set by feel target
"reads as a lost machine": a fall from desk height to `eliminateY` takes ~0.42 s and turns the car ~0.29 rad — visible
tumble, still legible which way it went.

**`resolveVertical` void rule** (no tunable): a grounded or falling car with *no support sample on the desk* has no
ground at all (previous behaviour caught everything at desk height on an invisible plane). This is what makes jumps
that clear an edge fall instead of landing, and the M4 `props.test` heat guard confirmed no racing-line car triggers it.

**New `assist` section** (§5.5): spec values (`gap 0.55`, `ramp 0.9`, `releaseBand 0.45`, `speedMul 1.15`,
`accelMul 1.12`, `gripMul 1.10`, `offFrameBonus 0.5`, `rampInTime 0.4`, `rampOutTime 0.6`). Measured: top speed
2.00 → 2.30 (+15.0 %), engage at 0.55 m, peak 1.00 one ramp-width behind, scripted trailing car recovers and finishes
(`tools/combat-report.ts`).

**New `assist.frameKeep` sub-tunables** (`behindMul 1.12`, `aheadMul 0.80`): bot anti-camera easing (§9), driver layer
only. Found while re-tuning the heat guards: with lethal edges live, an un-paced autopilot heat either squeezes through
the hairpins into itself (carHits 2–4) or trails so far that the *camera frame itself* outs the trailing car
(`offscreen` at t≈40 s in `tests/props.test.ts`). Frame-keeping plus a 6 % pace spread (`1.0 / 0.94`) makes a furnished
heat fully clean — 0 hits, 0 prop hits, 0 falls, 2/2 finish — which is what the props guard needs to measure the map
rather than combat. `1.0 / 0.96` (the auto-demo spread) keeps a light 1-contact demo shove, deliberately left in the
demo: watching one bot shove another is M5 content, not noise.

**Why the heat guards changed shape:** `sim.contacts` stopped counting anything under `'lethal'` (the desk layer defers
to `fall.ts`), so "the centreline never touches an edge" is now guarded as `fellOff === 0`, and the props heat follows
`leaderOf(sim)` for the camera target — parking the frame on car 0 while car 1 leads is what produced the spurious
off-screen out.
