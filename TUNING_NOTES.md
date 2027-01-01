# Tuning notes

Changes to `src/config.ts` values, with the reason (GAME_SPEC §16). Newest milestone section first.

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
