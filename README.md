# Desk Machines

Local-multiplayer miniature racing on a school desk (see `GAME_SPEC.md`). Currently at **M2**: two players on
one keyboard, a circuit with measured lap progress, a camera that follows the leader at fixed zoom, and live
standings that show who is behind and who is off frame.

## Run

```
npm install
npm run dev      # dev server on http://localhost:5180
npm run build    # typecheck + production build into dist/
npm run preview  # serve the production build
npm test         # sim unit tests (Vitest)
npm run typecheck
node --experimental-strip-types tools/track-report.ts   # circuit length, sharpest corners, corner speeds
```

`http://localhost:5180/?autodemo=1` drives both cars from the centreline, which is how the race is watched and
screenshotted without hands on keys.

## Controls (M2)

| Action | P1 | P2 |
|---|---|---|
| Accelerate | `W` | `↑` |
| Brake / reverse | `S` | `↓` |
| Steer | `A` `D` | `←` `→` |
| Toggle telemetry | `H` | |
| Restart | `R` | |
| Pause / resume | `Esc` | |

Two players share one keyboard: P1 gets the WASD half, P2 the arrow half (§3.2). Gamepads arrive in **M4**.

The game pauses automatically when the window is resized, blurred, or hidden — this is deliberate, because the
fixed camera frame is what makes off-screen elimination fair (§5.1).

## What exists

```
index.html                  canvas + HUD overlay (title, standings, telemetry, frame contract)
src/config.ts               every tunable value (GAME_SPEC §14)
src/main.ts                 boot, fixed-timestep loop, camera, HUD wiring, ?autodemo
src/sim/types.ts            car / intent / contact types
src/sim/car.ts              arcade car dynamics, hit stun, sliding
src/sim/desk.ts             desk containment: bumper walls, scrape vs impact
src/sim/track.ts            circuit centreline, arc-length samples, lap progress, grid spots
src/sim/elimination.ts      leadership with hysteresis, standings, gaps
src/sim/visibility.ts       in-frame test, out-of-view timer (no elimination yet)
src/sim/driverAssist.ts     centreline driver used by the auto demo and the M6 bots
src/sim/state.ts            sim state, one fixed step, lap helpers
src/sim/rng.ts              seeded rng
src/render/                 renderer + frame contract, camera rig, desk, circuit tape, car, textures, scene
src/input/keyboard.ts       keyboard halves A (WASD) / B (arrows) / C (IJKL) with input smoothing
src/input/slots.ts          which half feeds which car (M2_SLOTS)
src/ui/hud.ts               DOM standings + telemetry panels
tests/                      car + track + visibility unit tests
tools/track-report.ts       circuit geometry report used while tuning the loop
```

## Deliberate M2 placeholders (removed at the milestone that owns them)

- **Desk edges are solid bumper rails**, and the sim runs with `CFG.desk.edgeMode = 'walls'`. Teetering,
  falling, and off-table elimination arrive in **M5** (§8.6). The rails are drawn translucent so it is obvious
  they are temporary.
- **Being off frame does not eliminate yet.** `sim/visibility.ts` runs the timer and the HUD shows the drain
  bar; the elimination itself lands in **M5** (§5.4).
- **Laps are counted from progress alone.** Checkpoint gates arrive in **M3** (§7.2).
- **The circuit is a taped guideline**, drawn as two masking-tape strips plus a checked start line. M4 replaces
  parts of it with the stationery props that really define the corners (§7.3–§7.5).
- No catch-up assist, gamepads, bots, props, race restart flow, or title screen yet (M3–M7).

## Camera contract

Orthographic, pitch fixed at 52°, yaw locked to the desk, fixed zoom. Visible region is held constant at
1.80 × 1.02 m (clamped 1.70–2.10 m wide, max 1.24 m tall), so the camera pans but never rotates or zooms.
A window narrower than ~1.4:1 cannot satisfy both limits; the height cap wins and the HUD shows
`⚠ frame clamped by window aspect` so the frame is never silently off-contract.

## Circuit (measured, M2)

`tools/track-report.ts` is the source of these numbers, not the spec's estimate:

- lap **9.67 m**, 193 samples at 5 cm spacing, centreline extent 1.56 × 1.05 m inside a 1.80 × 1.25 m desk;
- sharpest corner **4.1 m⁻¹**, which the grip limit makes **1.26 m/s** flat out against a 2.00 m/s top speed, so
  corners need braking and straights do not;
- the desk is **3.9 camera frames** of area, which is what "about four screens of track" means in practice.

Finding for M4: a circuit on this desk that stays drivable (no hairpins) tops out near 10 m, well short of the
§7.1 target of 15.5 m. The fix is the interior — props and the two shortcuts must add the length, and if they
do not, the race length should come from more laps rather than from corners the car cannot take.

## Verified (Chromium, dev server)

- 60+ fps render (32 fps in the capture browser), fixed 1/120 s sim stepping 3–4 steps per frame, no console
  errors, in manual and auto-demo runs.
- Acceleration clamps at 2.00 m/s; hard steering at speed produces measurable lateral slip (`SLIDING`), which
  then scrubs speed and aligns the car back onto its velocity.
- Brake comes to a stop then reverses, clamped at 0.60 m/s; no steering authority at a standstill.
- The car can never leave the desk (support corners clamped). A slow run along an edge is a **scrape** (no
  bounce, no stun); only real closing speed bounces and stuns (§8.5).
- Both keyboard slots drive their own car from the grid; standings show one leader and a metre gap for the rest.
- Auto demo completes lap after lap on the taped line with 0 desk hits, and lap counting survives the wrap
  through the start line.
- The camera retargets only after a challenger has clearly led (§5.2); a car a whole frame behind reads
  `off frame` with the drain bar.
- Sim is deterministic for identical inputs (unit test).

The production build warns that the bundle is over 500 kB — that is Three.js; not worth splitting at this size.
