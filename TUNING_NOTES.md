# Tuning notes

Changes to `src/config.ts` values, with the reason (GAME_SPEC §16). Newest milestone section first.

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
