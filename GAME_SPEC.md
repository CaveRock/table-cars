# Desk Machines — Game Spec v1

Working title: **Desk Machines** (placeholder).

A local-multiplayer miniature racing game: 1–4 tiny cars race a looping circuit laid out on a school
table covered in stationery. The view is a fixed angled 3/4 (isometric-ish) camera that **always
centres on the current leader at a fixed zoom** — the leader is always safe, and anyone who drops too
far behind falls off the edge of the screen and is out of the race. Falling off the table is also out.

**Implementation status**: M0, M1 and M2 complete and verified in Chromium — desk diorama, fixed 3/4 camera and
frame contract, two keyboard players, a measured circuit with lap progress, leader-follow camera with
hysteresis, standings with metre gaps, and the out-of-view timer running (elimination itself is M5). See
`README.md` for the current placeholders and how to run it.

---

## 1. Locked decisions

| Area | Decision |
|---|---|
| Stack | **Three.js** (WebGL) + TypeScript + Vite. Custom arcade physics, no physics engine |
| View | **Angled 3/4 / isometric view**, **fixed world-aligned**: the camera pans, it never rotates |
| Zoom | **Fixed zoom, tightest fit.** No zoom-out to rescue trailing players |
| Art | **Clean flat vector shapes** from primitives + generated canvas textures. No sprite art |
| Race | **4 laps** on one map (≈ 60 s), checkpoint-gated, live position HUD |
| Track span | **Kept at ~4 screens of track** (15.5 m loop over a desk that shows ~1 screen at a time) |
| Off-screen | **Grace timer + warning** (3.0 s) **plus a catch-up assist** for trailing human cars |
| Elimination | **Permanent for the whole race** (off-screen *and* off-table). Rematch to play again |
| Cars | **Identical handling**, differentiated only by colour/livery + floating marker |
| Controls | **Throttle + brake/reverse + steer.** No handbrake, no jump button |
| Props | **Ramps/jumps with real arcs + dynamic props** (pens roll, erasers bump, book stacks are walls) |
| Combat | **Arcade momentum + solid car-vs-car collisions** — shoving is core. No weapons/power-ups |
| Modes | Local only: 2 keyboard players + up to 4 gamepads, empty slots fillable with **bots (1 difficulty)** |
| UI/audio | Minimal loop: player setup → countdown → race HUD → results. Synthesised SFX, no music |
| Desk edges | Lethal by default, with a **`SAFE DESK` setup toggle** that rescues off-table cars (§7.6) |
| Shortcuts | **Both kept**: book-bridge jump + pen rail chute |
| HUD transparency | **No minimap of the loop** — the world stays 1:1 with what the frame shows |
| Spectator camera | **Leader-only, always.** Eliminated players get no camera control |
| Title | **Desk Machines** |
| Maps | **One map** (Classroom Table), data schema already generic enough for more; no level-select UI |
| Solo mode | **Bot races only** (1–2 humans + bots). No time trial in v1 |

---

## 2. Core loop

1. **Setup screen** — four player slots. Attach a gamepad (press any button on it), claim a keyboard
   half (WASD or arrows), or fill a slot with a bot. Choose 1 / 4 / 8 laps (4 ≈ 60 s). Press Race.
2. **Grid + countdown** — four cars lined up at the start line, camera framed on the pack. 3…2…1…GO.
   Throttle is ignored until GO (cars may rev visually).
3. **Race** — camera switches to leader-follow at fixed zoom. Standings show position, lap, gap to
   leader. Cars shove each other, use ramps to jump gaps, take shortcuts, and try to stay on screen.
4. **Elimination** — a car that stays out of frame past its grace timer, or leaves the desk, is out for
   the rest of the race: it becomes a greyed spectator in the standings with a reason label.
5. **Finish** — first car to complete the lap count wins. Everyone else keeps racing until they finish
   or are eliminated. The race ends when all live cars have finished or only one live car remains.
6. **Results table** — finishing positions, laps completed, gaps, best lap, elimination reasons.
   Rematch (same setup) or change players.

---

## 3. Players and input

### 3.1 Slots
Four slots, P1–P4, always the same player colours:

| Slot | Colour | Default source |
|---|---|---|
| P1 | Red | Keyboard A (`W A S D`) |
| P2 | Blue | Keyboard B (`↑ ← ↓ →`) |
| P3 | Green | Gamepad 1 (or bot) |
| P4 | Yellow | Gamepad 2 (or bot) |

- Up to **2 keyboard players at once** (A + B halves), plus **up to 2 additional gamepad players**, or
  any mix; a gamepad player may also use `I J K L` as a fallback keyboard half.
- Any slot left unclaimed can be filled with a bot. 1 human + 3 bots is the default solo setup.
- All four cars exist in one shared view. **No split-screen.**

### 3.2 Input model
Everything downstream consumes a per-car intent, never raw devices:

```ts
interface Intent { throttle: number; brake: number; steer: number } // all 0..1, steer -1..1
```

| Control | Keyboard A | Keyboard B | Gamepad (standard mapping) |
|---|---|---|---|
| Throttle | `W` | `↑` | right trigger (analogue), `A` fallback |
| Brake / reverse | `S` | `↓` | left trigger (analogue), `B` fallback |
| Steer | `A` `D` | `←` `→` | left stick X (analogue), D-pad fallback |

- Keyboard input is digital but smoothed: attack 0.12 s to full, release 0.08 s, so keyboard cars are
  competitive with analogue pads (see tunables).
- Gamepads: poll `navigator.getGamepads()` each frame, listen for `gamepadconnected` /
  `gamepaddisconnected`. Hot-plug supported: a pad joining mid-race is inert until the next race; a pad
  dropped mid-race hands the car to a bot for the remainder (HUD flags `pad lost → bot`).
- `Esc` pauses (Resume / Restart / Quit to setup). `R` restarts the race.
- No touch/mobile support in v1. Desktop keyboard + gamepads only.

---

## 4. Units and world scale

All simulation is in **metres**, and the desk is treated as real furniture scaled down to toy cars.

| Quantity | Value | Note |
|---|---|---|
| Desk surface | 3.60 m × 2.50 m | x ∈ [-1.80, 1.80], z ∈ [-1.25, 1.25] |
| Desk surface height | y = 0 | floor at y = −0.75 m |
| Car | 0.11 L × 0.07 W × 0.05 H | toy scale (~1:35 of a real car) |
| Racing surface width | ≥ 0.34 m | narrowest legal section |
| Track centreline loop | ≈ 15.5 m | serpentine, uses the whole desk |
| Car top speed | 2.00 m/s | pack pace ≈ 1.05 m/s average → **1 lap ≈ 15 s**, 4 laps ≈ 60 s |
| Camera pitch | 52° above the desk plane | angled 3/4 view |

---

## 5. Camera and framing (the heart of the design)

The camera is the primary game mechanic, so its rules are precise.

### 5.1 Setup
- **Orthographic camera** (no perspective foreshortening) at a **constant** pitch of 52° and a constant
  yaw of 0° relative to the desk. The camera **translates only**. It never yaws, banks, or rotates.
- **Fixed ortho frame** (screen-space world units): 1.80 m wide × 1.02 m tall. Because of the 52° pitch,
  that frame covers a desk footprint of **1.80 m across × ~1.27 m of depth** — roughly a quarter of the
  desk. So the whole track never fits on screen at once: about 2 frames wide × 2 frames deep.
- **Aspect handling**: the vertical extent stays 1.02 m; width = 1.02 × aspect ratio, clamped to
  [1.70, 2.10] m. Below 16:9, widen the height instead and clamp to 1.24 m. Off-screen fairness depends
  on this frame, so it is a **fixed contract**, not a responsive-layout decision.
- **Very narrow windows** (below roughly 1.4:1) cannot satisfy both the minimum width and the maximum
  height: the height cap wins, the visible region shrinks, and the HUD flags **`⚠ frame clamped by window
  aspect`** so a player knows the framing is off-contract. 16:9 or wider is the intended play shape.
- No zoom changes, ever, during a race.

### 5.2 Follow rule
- **Leader** = the live car with the highest track progress (§7.1). This is progress along the track,
  *not* screen position.
- Camera target = `leader.pos + backBias + lookahead` where
  - `backBias` = 0.20 m behind the leader along its heading — the frame extends further behind the
    leader than in front of it, so the elimination zone is behind, not under the leader's wheels.
  - `lookahead` = `clamp(leader.velocity × 0.35 s, 0, 0.25 m)`, smoothed.
- Target smoothing: critically damped lerp, ω ≈ 7 /s. Camera never teleports (except at the grid and on
  race restart).
- **Leader hysteresis**: the camera only retargets to a new leader once that car leads by > 0.12 m for
  > 0.4 s. This prevents camera thrash when two cars trade the lead in a corner.
- **At the grid** (before GO) the camera centres on the pack centroid, framed so all four cars are
  comfortably inside. Leader-follow activates on GO with a 0.5 s ease-in.
- Airborne leaders: the camera target uses the car's **ground-projected position** (x, z only). Jumping
  must never shift the frame and knock a trailing player off-screen.
- Small camera **shake/lean** is allowed as a screen-space post offset for landings and big hits, but the
  off-screen test always uses the *true* target, never the shaken one.

### 5.3 What "off screen" means
A car is out of frame when **its full bounding quad projects outside the ortho frame** (not just its
centre). Tests use the car's four body corners in camera NDC space, plus a 0.02 m forgiveness margin so a
mirror clipping the frame edge is not fatal.

Because the frame is 1.02 m tall on screen and the back bias adds 0.20 m, a trailing car is out of frame
once it is roughly **0.70–0.75 m (about 6–7 car lengths) behind the leader** along the receding axis. That
gap, plus the 3 s grace, is the tension of the game: you must stay close enough to the leader to survive.

### 5.4 Out-of-view grace timer
Per live car, `oov ∈ [0, 3.0]`:

- In frame: `oov -= 2.0 /s` (recovery is twice as fast as the drain).
- Out of frame: `oov += 1.0 /s`.
- `oov > 0.15 s` → **warning**: edge arrow in the car's colour at the frame edge, HUD chip flashes, a
  rising warning tone plays.
- `oov ≥ 3.0 s` → **eliminated**, reason `OUT OF VIEW`.
- The timer is **paused for all live cars** for 0.3 s whenever (a) the leader changes, (b) the leader
  becomes airborne, or (c) a car is eliminated. This prevents cascading unfair outs.
- A player who is out of frame at the exact moment they cross the finish line finishes normally.
- Out-of-view does **not** apply during countdown or while paused.

### 5.5 Catch-up assist (trailing humans)
Purpose: the fixed-zoom rule punishes falling behind, so a trailing human gets a small, **visible** boost
that helps them use their 3 s of grace to get back on screen instead of letting the gap snowball.

- Applies **only to human-controlled live cars**. Bots keep their own frame-keeping behaviour (§9) and get
  no physics assist.
- **Trigger**: the car is out of frame (`oov > 0`) **or** more than `assistGap = 0.55 m` behind the leader.
- **Strength**: `assist = clamp((gapBehind − 0.55) / 0.90, 0, 1)`, plus 0.5 while out of frame, clamped to
  1. Ramps in over 0.4 s and out over 0.6 s so it never flickers corner-to-corner.
- **Effects at full assist**: `topSpeed × 1.15`, `accel × 1.12`, `baseGrip × 1.10`. Steering authority is
  unchanged (the car stays predictable) and it grants no collision or off-table immunity.
- Capped at +15 % speed, never active for the leader or for a car that has finished, and never active if
  the car is within 0.45 m of the leader (hysteresis band so it switches off cleanly on catch-up).
- **Made visible**: the standings chip shows `ASSIST` in the car's colour and the car draws a faint
  slipstream streak. This is a stated, legible assist, not hidden rubber-banding.
- Practical effect: at full assist a trailing car closes on the leader by roughly **0.25–0.35 m/s**, so the
  ~0.7 m that puts a car out of frame is recoverable in ~2 s — enough to survive, not enough to win.

---

## 6. Elimination and finishing

### 6.1 Elimination
A live car becomes `out` when:

1. its grace timer reaches 3.0 s (**OUT OF VIEW**), or
2. it loses all support on the desk and falls past y = −0.30 m (**FELL OFF TABLE**).

Elimination is **permanent for the race**. The eliminated car is frozen, faded to 35 % opacity, removed
from collisions, and greyed in the standings with its reason and the lap/time it went out. A chalk-dust
puff plays. Nothing respawns.

An eliminated player keeps watching on the same screen. The camera stays **leader-only with no spectator
control** — no cycling, no panning, no zoom — so the framing rules never fork into a second mode. Their
standings row remains visible with lap, time-out, and reason.

In **SAFE DESK** mode (§7.6) the `FELL OFF TABLE` path is replaced by the rescue rule, so off-screen is the
only way to be eliminated.

### 6.2 Order and finishing
- Finishing positions are assigned in order of finishing; eliminated cars are placed after all finishers,
  ordered by `progress` at the moment of elimination (then by time out).
- The race ends when: a car completes the required laps **and** every remaining live car has either
  finished or been eliminated, or only one live car is left (that car is declared the winner even if it
  has not completed all laps).
- If the leader is eliminated, leadership moves instantly to the highest-progress live car; the camera
  retargets over ~0.5 s with the pause in §5.4.
- **Race time cap (`race.timeCap = 120 s`)**: if the race is still running at 120 s, remaining live cars
  are scored by current progress and labelled `DNF (time)`. This keeps heats near the 60 s target even if
  cars get stuck teetering on an edge.
- Results table: position, player + colour chip, laps completed, total time or time-out, gap to winner,
  best lap, elimination reason.

---

## 7. The map: "Classroom Table"

One map in v1: a wooden school table with a serpentine circuit made out of stationery. Everything is
data-driven so the layout can be retuned without touching code.

### 7.1 Track representation
- The track is a **closed centrelinespline** (Catmull-Rom through ~34 authored points) with a per-point
  width. `track.ts` holds the points.
- **Track progress** `p = lapIndex × trackLength + arcLength(car)` where `arcLength` is the nearest
  point on the spline, measured from the start/finish line. This single scalar drives: leader selection,
  standings, gaps, bot waypoints, and camera targeting.
- **Checkpoints**: 4 gates (tape lines across the road) that must be crossed in order. A lap only counts
  if CP1→CP2→CP3→CP4→finish were all crossed in order. Missing a gate flashes a red CP chip and
  `MISSED GATE`; the lap does not count until the gate is crossed in the correct direction. Driving
  backwards through a gate does not count and shows `WRONG WAY`.
- Track length ≈ 15.5 m; each of the 4 sectors ≈ 3.5–4.5 m.
- **Measured in M2** (`tools/track-report.ts`): the current loop is **9.67 m** with a sharpest corner of
  4.1 m⁻¹ (1.26 m/s flat out, against a 2.00 m/s top speed). A circuit that stays drivable on a 3.6 × 2.5 m
  desk without hairpins tops out near 10 m, so the §7.1 length has to come from the interior work in M4 — props
  and the two shortcuts — or from more laps. Tightening corners is not an option: at ~5 m⁻¹ the car can no
  longer clear a corner above walking speed.

### 7.2 Desk layout (schematic)

```
                        far edge (z = -1.25)  ───────────── open drop ─────────────
        ┌──────────────────────────────────────────────────────────────────────────────┐
        │   [stapler]                CP3 ─┄┄┄┄┄                [book stack ▮▮]         │
        │        ╲            ╭──────────────────╮                     ╱               │
        │         ╲      ╭────╯   FAR STRAIGHT   ╲____   hairpin     ╱                │
        │  [pens]  ╲____─╯  (notebook road)        ╲_______________─╯                 │
  open  │               CP2 ┄┄┄┄┄┄┄                                    [tape dispenser]│ open
  drop  │        ▲ book-bridge ramp 0.25 m long, 18°  ═══ ruler bridge ═══            │ drop
  (x=-1.8)│      │ shortcut A: jumps the pen gap, 0.5 m landing zone    0.09 m wide   │ (x=+1.8)
        │   [notebook stack ▮]      ╲                                    / [eraser block]│
        │                            ╲   PEN RAIL CHUTE (shortcut B)    /              │
        │        [pencil sharpener]   ╲_______________________________╱   [ink spill]  │
        │                 CP1 ┄┄┄┄┄┄┄                 ╲                               │
        │   ═══════ START / FINISH ═══════       eraser chicane  ╲___                 │
        └──────────────────────────────────────────────────────────────────────────────┘
                        near edge (z = +1.25)  ───────────── open drop ─────────────
   camera looks from the near-left corner: near edge = bottom of screen, far edge = top.
```

The whole desk perimeter is an **open drop**: overextending a corner sends a car off the table. The only
protective features are props (book stacks, tape dispenser, eraser blocks) placed at three corners as
"shoulders", deliberately leaving the fast corners lethal.

### 7.3 Zones

| # | Zone | What it is | Purpose |
|---|---|---|---|
| 1 | **Grid & Near Straight** | 1.4 m straight along the near edge, start/finish tape at x ≈ −0.90 | Clean start, first shoving opportunity |
| 2 | **Eraser Chicane** | 3 rubber-eraser blocks forming an S over the straight | Slows the pack into Turn 1, springy bumps |
| 3 | **Stapler Corner** | 90° right-hander, stapler as an inside wall | Corner exit speed decides the lead |
| 4 | **Pen Rail Chute** (shortcut B) | Two parallel pens form a 0.30 m wide fast lane, 1.1 m long | High-risk shortcut; sides are bare desk, one mistake = off table |
| 5 | **Book Bridge & Jump Gap** (shortcut A) | Notebook ramp launches a 0.45 m gap over scattered pencils, landing on a ruler | The map's signature jump; skipping it costs ~2 m of distance |
| 6 | **Ruler Bridge** | 0.75 m steel ruler laid flat, 0.24 m wide, 5 mm above the desk, rails | Fast narrow lane; cars can clip a rail and be deflected |
| 7 | **Far Straight** | 1.6 m straight along the far edge, CP3 mid-way | Where trailing cars fall out of frame |
| 8 | **Hairpin** | 180° turn around a book stack at the far-right corner | Overtake point + highest off-table risk |
| 9 | **Ink Spill** | 0.4 m low-grip puddle on the racing line entering the near corner | Punishes throttle-out-of-corner |

### 7.4 Props

| Prop | Kind | Physics behaviour |
|---|---|---|
| Notebook / exercise book | `ramp` | Drivable ramp, angle 12–25°. Launch arc from the top edge if speed > 1.1 m/s. Sides are bare desk |
| Book stack (3–6 books) | `solid` | Full-height wall (0.06–0.14 m). Cars bounce; cars on a nearby ramp collide with it |
| Notebook road | `surface` | Elevated paper surface, grip +15 %, height 0.008 m (small step up/down at the ends) |
| Ruler (flat bridge) | `surface` + `rail` | Narrow elevated road, grip +25 %, low rails that deflect rather than stop |
| Ruler (leaned) | `ramp` | 18–30° launch ramp onto a bridge or across a gap |
| Ruler seesaw | `dynamic` | Ruler balanced on a pencil: driving onto one end tips it (limited ±6°), can drop a car onto the desk below the gap |
| Pen / pencil | `roller` | Cylinder Ø0.011 × 0.15 m. Hit → it gains velocity + spin, rolls, bounces off solids, leaves the table and respawns in 5 s |
| Pen rail (plugged pens) | `solid` low | 0.02 m wall: bumps a car's wheels (steering kick), does not stop it. Cars can mount it if fast |
| Stapler / tape dispenser / sharpener | `solid` | Solid obstacles, restitution 0.35; tape dispenser has an arch cars can drive under (vis only) |
| Rubber eraser block | `bumper` + `grip pad` | Springy (restitution 0.6, gives a shove boost), top face grip +35 %, and a 2 mm wobble when driven over |
| Chalk block / whiteboard pen | `surface` | Low-grip patch (grip −45 %) that scrubs the rear end out |
| Ink / water spill | `surface` | Low-grip patch (grip −55 %), spray particles, cars slide |
| Crumpled paper, pencil case | `soft` | Deformable-looking soft obstacle: restitution 0.15, absorbs 40 % of impact speed, can be pushed a little |
| Paper aeroplane | `debris` | Light, flies when hit; decorative chaos only, never blocks the road |

### 7.5 Prop data format

```ts
interface PropDef {
  id: string;
  kind: 'ramp' | 'solid' | 'roller' | 'surface' | 'bumper' | 'soft' | 'debris' | 'rail';
  pos: [number, number];            // desk-space x,z
  rot: number;                      // yaw radians
  size: [number, number, number];   // L × W × H metres
  height?: number;                  // surface top height above desk
  angle?: number;                   // ramp angle (radians)
  gripMul?: number;                 // surface grip multiplier
  restitution?: number;             // collision bounciness
  dynamic?: boolean;                // movable (rollers, seesaws)
  shortcut?: boolean;
}
```

### 7.6 Safe Desk mode

A setup-screen switch, `DESK EDGES: LETHAL / SAFE` (default **LETHAL**), so new or younger players can
learn the track without the perimeter ending their race.

- In **SAFE** mode three authored `safeWall` props — the hairpin outer edge, the pen-rail chute exit, and
  the far straight's outer edge — are treated as solid bumper walls (restitution 0.45).
- Any car that would leave the desk instead gets a **rescue**: it is nudged back inside the desk edge,
  loses 20 % of its speed, and gets 0.4 s of reduced grip plus a `RESCUED` flash and a bonk sound. Rescues
  are unlimited but always cost time, so a careless driver still loses ground.
- **Off-screen elimination is unchanged** in SAFE mode. Being out of frame for 3 s is always fatal, so the
  core tension of the game is identical in both modes; SAFE only removes the falling-off-the-table axis.
- Ramps and jumps stay live in SAFE mode; overshooting a jump is rescued the same way.
- The HUD header and the results table show a `SAFE DESK` tag so a safe-desk result is never mistaken for a
  lethal-desk one. Bots use the same driving parameters in both modes.

---

## 8. Simulation model

No third-party physics engine: a hand-rolled arcade model keeps car behaviour predictable, tunable, and
cheap, and makes "shove a rival off a ramp" exactly controllable.

### 8.1 Time and determinism
- **Fixed timestep 1/120 s** with an accumulator; max 5 catch-up steps per rendered frame (spiral guard).
  Rendering is uncapped/RAF, simulation is fixed.
- All sim code is pure: `step(state, intents, dt) → state`. Rendering and HUD read state only.
- **Seeded RNG** (mulberry32, one seed per race) for bot noise, prop jitter, and particles, so a race is
  reproducible for debugging and for physics unit tests.

### 8.2 Car state

```ts
interface Car {
  id: number; pos: Vec2; heading: number;
  vLong: number; vLat: number;      // velocity in the car's own frame
  yawRate: number;
  y: number; vy: number; grounded: boolean; airTime: number;
  surface: SurfaceSample;           // grip mul, height, bump phase
  state: 'live' | 'finished' | 'out'; outReason?: 'offscreen' | 'fell';
  oov: number; progress: number; lap: number; cpIndex: number;
}
```

### 8.3 Car dynamics (per 1/120 s step)
1. **Longitudinal**: `vLong += (throttle × accel − brake × brakeForce × sign(vLong) − drag × vLong) × dt`.
   Clamped to `[−maxReverse, topSpeed]`, `maxReverse = 0.6 m/s`.
2. **Steering**: `yawTarget = steer × maxYawRate × speedFactor` where
   `speedFactor = clamp(|vLong| / 0.8, 0, 1)` and the sign flips when reversing (steering is ineffective
   at a standstill, as in the original game). `yawRate` approaches `yawTarget` at 12 /s so the car has
   weight and a short counter-steer feel. `heading += yawRate × dt`.
3. **Lateral grip**: after the heading change, velocity is re-expressed in the new car frame (the heading
   rotated, the momentum did not — that difference *is* the slip); `vLat` is damped toward zero at
   `gripRate = baseGrip × surface.gripMul`. Excess `vLat` beyond
   `maxSlip = 0.30 × |vLong| × surface.gripMul` becomes **slide**: the car drifts, yaw is nudged by
   `slideAssist × vLat`, and slide particles/scrub marks appear. Corner speed is therefore
   `v_max = √(maxLateralAccel / curvature)` — bots use the same formula. The **total** speed magnitude is
   capped at `topSpeed`, not just the forward component, so a slide can never be used to go faster.
4. **Vertical**: `y` follows `surface.height(x,z)` while grounded. Airborne: `vy -= gravity × dt`,
   `y += vy × dt`; on landing, `grounded = true`, `vy = −vy × 0.25` if the landing speed is high (small
   bounce), and grip is reduced to 65 % for 0.25 s (landing wobble).
5. **Bump surfaces**: eraser blocks add `y += 0.002 × sin(phase)` and a matching tiny grip flutter.

### 8.4 Ramps and jumps
- Ramps are authored as height fields; `surfaceHeight(x,z)` is resolved from the prop list (topmost
  surface under the car's support quad wins).
- Crossing a ramp's **top edge** with `|vLong| > launchThreshold (1.1 m/s)` launches the car with
  `vy = |vLong| × sin(rampAngle) × launchGain (1.3)`; `gravity = 6.5 m/s²` (deliberately gamey, so hops
  of ~0.3–0.6 m are clearly readable in the 3/4 view).
- While airborne, the car ignores props below `clearance = 0.05 m` (rolls over pencils without spinning
  out) but **does** collide with tall solids (book stacks) and rails.
- Landing on a solid edge or the desk with a sideways velocity skids the car (temporary low grip), which
  is a key way jumps become risky.

### 8.5 Collisions
- Shapes: cars and solid props are **oriented rectangles** (SAT test, minimum translation vector);
  rollers and round props are circles; the desk is a big rectangle with a hole-free polygon test.
- Response: impulse along the MTV. Equal masses for cars (`restitution 0.35`), so both cars separate;
  a car hitting a static solid takes the full reflection. Contact **speed above 1.2 m/s** applies a shove
  bonus (`shoveMul 1.6`) along the hit direction — this is what makes tailing a rival into a corner or a
  desk edge a legitimate tactic.
- Contact points feed the support test (§8.6) so a car balanced on a ramp lip can be tipped out.
- Max 4 contacts resolved per step, iterated twice. Cars never overlap; a car shoved into a wall is
  pushed out and loses 20 % speed.
- Collision effects per hit: velocity kick, screen-space shake (visual only), thud SFX scaled by impulse,
  spark/chalk particles, 0.4 s "hit stun" that briefly halves steering authority (prevents infinite
  ping-pong).
- **Impact vs scrape (implemented in M2).** Only a contact with real closing speed
  (`desk.minContactSpeed` 0.35 m/s) bounces, loses speed and triggers hit stun. Running *along* an edge is a
  scrape: position clamped, normal velocity killed, no bounce, no stun. Without this split a car holding a line
  against a rail sits in permanent hit stun, and the contact counter becomes meaningless.

### 8.6 Falling off the table
- Support test: sample 6 points (4 wheel contacts + front/rear centre). If **0** points are over the desk
  *and* over the current surface, the car becomes `falling`: no grip, no steering, `vy` from gravity, and
  it tumbles (`yawRate += tumbleSpin`) as it drops.
- If exactly **1–2** points remain, the car enters `teetering`: grip halved, a warning rattle SFX plays,
  and one more contact (from a rival or a wheel scrub) tips it out. This makes desk edges an active
  combat zone instead of a binary wall.
- At `y < −0.30` the car is eliminated (`FELL OFF TABLE`) and lands on the floor visually (it stays visible
  below the desk as a faded wreck — the reason is legible to the player).
- In **SAFE DESK** mode the support test instead triggers `rescue()`: the car is re-projected onto the desk
  0.06 m inside the edge, `vLong × 0.8`, `gripMul × 0.7` for 0.4 s, no vertical drop. The state `rescued`
  is separate from `teetering` and never eliminates a car.

### 8.7 Dynamic props
- Rollers (pens/pencils) carry `vel`, `angularVel`, and are driven by friction: `angularVel` must match
  contact velocity, so they roll realistically after being struck. Car contact applies an impulse at the
  contact offset (so a glancing hit spins the pen) and costs the car 10 % speed.
- Rollers bounce off solids (restitution 0.4), slow at 0.35 m/s² friction, fall off the desk, and respawn
  at their authored spot after 5 s so the map never degrades over a long race.
- Seesaw rulers rotate about their pivot, clamped to ±6°, with a 0.4 s damped return. Cars standing on a
  seesaw inherit its surface height, so a tipping ruler can drop a car into the jump gap.

---

## 9. Bots

Bots exist so the game is playable solo and so camera/elimination rules can be tested with 4 cars.

- **One difficulty** ("Standard"), tuned to complete a lap in ~15 s without using shortcuts, which puts the
  pack pace at the 60 s / 4-lap target.
- **Driving**: centreline follower with 0.18 m lookahead; target speed = `min(topSpeed × 0.92,
  √(maxLateralAccel / curvature))`, braking 0.35 m before a corner, seeded noise (±0.05 m racing-line
  offset, ±3 % speed) so bots do not drive identical lines.
- **Awareness**: steers away from any car within 0.09 m of its planned path, choosing the side with more
  room, and eases off throttle if it is about to be shoved at a corner exit.
- **Aggression 0.35**: in corners it biases toward the leader's flank and will bump a car that is
  teetering near an edge. Bots never deliberately accelerate into an open desk edge.
- **Anti-camera rule (deliberate exception)**: bots adjust their speed to stay inside the frame — a bot
  that drops out of frame eases back rather than being eliminated. So bots can only be eliminated by
  **falling off the table**. Human-vs-bot races therefore stay about shoving, not waiting for a bot to
  drive out of shot. Human-vs-human races have no such protection.
- Bots do **not** receive the catch-up assist from §5.5. Their frame-keeping easing is their equivalent,
  and it caps their target speed rather than adding grip/speed, so a bot can never become unbeatable.
- Bots are slotted into any unclaimed slot. Slot order P1 → P4 fills from the lowest free slot.

---

## 10. Visual direction

Flat, crisp, miniature-diorama look. Everything is built from primitives and generated canvas textures —
no imported sprite art, so the entire visual pass is code.

- **Renderer**: Three.js `WebGLRenderer` (WebGL2), orthographic camera, no post-processing.
- **Lighting**: one directional light + hemisphere fill, matte Lambert-style materials. **Fake blob
  shadows** (dark rounded quads on the desk under each car and prop) instead of shadow maps — cheap, and
  the shadow's offset/scale doubles as the jump-height cue.
- **Desk**: warm wood plane with a procedurally generated grain texture, a dark chamfer along all four
  edges plus a thin hazard stripe, and a dark void below the desk so falling reads unambiguously.
- **Track markings**: matte tape strips (slightly raised, 2–3 mm) along the racing line, dashed centre
  line, solid CP gate lines with number decals, chevron kerbs at the hairpin, red/white start/finish tape.
- **Props**: extruded flat shapes, 2–3 flat colour tones each, thin darker outlines for readability at toy
  scale. Books get simple cover rectangles and page edges; rulers get etched scale marks; pens get caps.
- **Cars**: boxy body, 4 cylinder wheels, a cabin/roof block, and a driver blob. 4 liveries = 4 colours
  plus a simple decal (stripe, dot, chequer, number) generated on a small canvas texture.
- **Identification**: above each car floats a flat colour marker + position number billboard, always
  camera-facing and always drawn on top — essential at this scale and in the 3/4 view where cars can be
  partly hidden behind props.
- **Feedback**: slide scrub marks and chalk particles, impact sparks, jump dust puffs, a fading "out"
  ghost trail, and a warning stripe vignette in a car's colour when that car's out-of-view timer is high.
- **Off-frame indicators**: a chunky arrow pinned to the inside edge of the frame at the missing car's
  projected direction, plus a shrinking timer ring on the arrow.

## 11. Audio

Small WebAudio-only set, synthesised (no asset pipeline):

| Cue | Sound |
|---|---|
| Engine per car | pitch/timbre-following speed oscillator, mixed low, 4 cars panned slightly L→R by slot |
| Collision | short filtered thud, volume + low-end scaled by impulse |
| Off-table fall | descending whoosh + a distant plastic clatter |
| Out-of-view warning | rising two-tone beep, faster as the timer runs out |
| Elimination | a deflating tone |
| Countdown / GO | 3 beeps + a brighter GO tone |
| Lap / finish | chime, fanfare for the winner |
| Slide | filtered noise loop, gain follows slide magnitude |

Volume master + mute in the setup screen. No music in v1.

## 12. UI and HUD

HUD is a **DOM overlay** on top of the canvas (crisp text, easy layout), with the WebGL canvas filling the
window.

**Setup screen**: title, four slot cards (colour, current source: `Keyboard A` / `Keyboard B` / `Pad 1` /
`Bot` / `Empty — press a button on a pad`), lap-count selector (1 / 4 / 8; 4 is the ~60 s default), desk-edge
toggle (`LETHAL` / `SAFE DESK`, §7.6), sound on/off, `RACE` button.
Keyboard conflict guard: both halves can't be the same key set; `I J K L` is offered as a third option.

**In-race HUD**
- Top-left **standings list**, live-updated: `P1 ● 2nd  Lap 2/4  +0.6s` — greyed with `OUT OF VIEW` or
  `FELL OFF TABLE` when eliminated, and with an `ASSIST` tag (§5.5) while catch-up assist is active.
- Per-live-car **out-of-view bars** beneath each standings row: fills red as the timer drains, flashes
  from 0.15 s.
- Bottom-centre **lap progress bar** for each local human (one bar each), showing fraction of lap and the
  next CP.
- **No minimap and no track overview.** The HUD never plots where the other cars sit on the loop; the only
  cross-player information is the standings gaps and out-of-view bars. What is off-frame stays off-frame.
- Header strip: lap count, desk mode (`LETHAL` / `SAFE DESK`), race time.
- Centre: countdown numerals; `MISSED GATE` / `WRONG WAY` flashes; final-lap indicator (`FINAL LAP`) for
  every live car.
- Top-right: race time, lap count, `Esc` pause hint.

**Pause**: Resume / Restart race / Back to setup.

**Results table**: positions, gaps, laps, best lap, out reasons, and `RACE AGAIN` / `CHANGE PLAYERS`.

---

## 13. Technical architecture

Static browser app. No server, no accounts, no online play.

```
index.html
src/
  main.ts                 boot, renderer, loop, state machine wiring
  config.ts               ALL tunables (§14) in one file
  sim/
    state.ts              RaceState, Car, PropState, step(), pure
    car.ts                longitudinal/lateral/steering/vertical dynamics
    collision.ts          SAT, MTV, impulse resolution, shove bonus
    surfaces.ts           surfaceHeight(x,z), grip sampling, ramps
    props.ts              rollers, seesaws, respawn, prop ↔ car contacts
    fall.ts               support test, teetering, falling, elimination
    track.ts              spline, arc-length, progress, checkpoints, laps
    elimination.ts        out-of-view timers, leader selection, standings
    bots.ts               waypoints, curvature speed, avoidance, aggression
    rng.ts                seeded mulberry32
  render/
    renderer.ts           WebGL renderer, ortho camera, resize/frame contract
    cameraRig.ts          follow rule, back bias, lookahead, hysteresis, shake
    deskMesh.ts           desk, edge chamfer, void
    trackMesh.ts          tape, kerbs, CP gates, start/finish
    propMesh.ts           props from PropDef
    carMesh.ts            car bodies, liveries, floating markers
    shadows.ts            blob shadows
    fx.ts                 particles, scrub marks, ghosts, off-frame arrows
    textures.ts           canvas-generated wood grain, decals, liveries
  input/
    keyboard.ts           two keyboard halves + IJKL
    gamepads.ts           Gamepad API polling, hot-plug, mapping
    slots.ts              slot ↔ source assignment, bot filling
  ui/
    setup.ts  hud.ts  pause.ts  results.ts   (DOM overlay)
  audio/
    audio.ts              WebAudio engine, SFX cues
tests/
  car.test.ts  collision.test.ts  track.test.ts  elimination.test.ts  fall.test.ts
```

**State machine**: `boot → setup → grid(countdown) → racing → (paused) → finishing → results → setup`.
`racing` is the only state that runs `sim.step`.

**Frame contract**: on resize, recompute the ortho frustum per §5.1. Off-screen tests use the frustum, so
window resizing mid-race changes fairness — resizing during a race is blocked by the pause overlay
(`Esc` → the game pauses on window resize/blur).

## 14. Tunables (starting values, all in `config.ts`)

| Key | Value | Meaning |
|---|---|---|
| `physics.dt` | 1/120 | fixed step |
| `car.topSpeed` | 2.00 m/s | forward limit |
| `car.accel` | 3.20 m/s² | throttle |
| `car.brake` | 5.00 m/s² | braking |
| `car.maxReverse` | 0.60 m/s | reverse cap |
| `car.maxYawRate` | 2.60 rad/s | steering authority at 0.8 m/s |
| `car.yawResponse` | 12 /s | how fast yaw reaches target |
| `car.baseGrip` | 6.5 /s | lateral velocity damping |
| `car.maxLateralAccel` | 6.5 m/s² | corner speed limit (used by bots too) |
| `car.slipRatio` | 0.30 | slide threshold vs speed |
| `car.drag` | 0.55 /s | coast-down |
| `car.hitStun` | 0.40 s | steering authority reduction after a hit |
| `desk.edgeMode` | `walls` | M2 placeholder bumpers; `lethal` lands in M5, `safe` is SAFE DESK in M6 |
| `desk.edgeRestitution` | 0.35 | bounce off a desk edge |
| `desk.edgeSpeedKeep` | 0.80 | speed kept after an edge impact |
| `desk.minContactSpeed` | 0.35 m/s | below this an edge contact is a scrape, not an impact (§8.5) |
| `desk.gridClearance` | 0.02 m | extra clearance so a car parked on the grid is fully on the desk |
| `collision.restitutionCar` | 0.35 | car↔car bounciness |
| `collision.shoveSpeed` | 1.20 m/s | threshold for the shove bonus |
| `collision.shoveMul` | 1.60 | momentum multiplier above the threshold |
| `jump.gravity` | 6.5 m/s² | gamey gravity |
| `jump.launchThreshold` | 1.10 m/s | minimum speed to leave a ramp |
| `jump.launchGain` | 1.30 | vertical launch multiplier |
| `jump.airborneClearance` | 0.05 m | prop height ignored while airborne |
| `fall.eliminateY` | −0.30 m | elimination height |
| `oov.grace` | 3.00 s | out-of-view budget |
| `oov.drain` | 1.00 /s | drain while out of frame |
| `oov.recover` | 2.00 /s | recovery while in frame |
| `oov.warnAt` | 0.15 s | warning threshold |
| `oov.pauseOnEvent` | 0.30 s | timer freeze on leader change/airborne/elimination |
| `camera.frameW/frameH` | 1.80 / 1.02 m | fixed ortho frame |
| `camera.pitch` | 52° | view angle |
| `camera.backBias` | 0.20 m | extra room behind the leader |
| `camera.lookahead` | 0.35 s, max 0.25 m | lead-of-the-leader |
| `camera.followOmega` | 7 /s | target smoothing |
| `camera.leaderHysteresis` | 0.12 m for 0.4 s | anti-thrash |
| `desk.safeEdges` | false | `SAFE DESK` mode when true (§7.6) |
| `rescue.speedMul` | 0.80 | speed kept after a desk-edge rescue |
| `rescue.gripMul` | 0.70 | grip multiplier for 0.4 s after a rescue |
| `laps.default` | 4 | 1 / 4 / 8 selectable (4 ≈ 60 s at the 15.5 m target; ≈ 40 s on the 9.7 m M2 loop) |
| `race.timeCap` | 120 s | beyond this, live cars are scored `DNF (time)` |
| `assist.gap` | 0.55 m | gap behind the leader that starts the assist |
| `assist.ramp` | 0.90 m | gap at which the assist reaches full strength |
| `assist.speedMul` | 1.15 | top-speed multiplier at full assist |
| `assist.accelMul` | 1.12 | throttle multiplier at full assist |
| `assist.gripMul` | 1.10 | grip multiplier at full assist |
| `assist.offFrameBonus` | +0.5 | assist strength added while out of frame |
| `assist.releaseBand` | 0.45 m | assist switches off inside this gap |
| `keyboard.attack/release` | 0.12 / 0.08 s | digital input smoothing |
| `bot.lapTarget` | 15 s | tuning target |
| `bot.aggression` | 0.35 | bump bias |

## 15. Milestones (each one is playable)

| # | Milestone | Done when | Status |
|---|---|---|---|
| **M0** | Scaffold | Vite + TS + Three.js, desk plane, fixed 3/4 ortho camera, 60 fps, resize contract in place | ✅ verified |
| **M1** | One drivable car | Keyboard A drives with momentum, slides visibly, stays on the desk; telemetry overlay | ✅ verified |
| **M2** | Two keyboard players + leader camera | WASD vs arrows, camera follows the progress leader with back bias and hysteresis | ✅ verified — delivered early: centreline, arc-length progress, standings with gaps, and the out-of-view timer (no elimination yet) all run in M2 |
| **M3** | Track logic | 4 checkpoints, checkpoint-gated laps, race length (laps × time cap), standings with time gaps | next |
| **M4** | Map props | Book ramps + jumps, ruler bridge, pen rails, eraser bumps, ink spill, solid obstacles — and the interior work that lengthens the lap from 9.7 m towards 15.5 m (§7.1) | |
| **M5** | Combat + elimination | Car↔car shoving with shove bonus, teeter/fall-off-table, out-of-view grace + arrows, catch-up assist, elimination in standings | |
| **M6** | Game modes | Gamepad slots + hot-plug, bot slots, setup/pause/results screens, countdown, lap + desk-mode options, race-end rules and time cap | |
| **M7** | Feel pass | Audio, blob shadows, particles, liveries/markers, full tuning pass, 4-player stress test, perf pass | |

## 16. Verification

- **Unit tests** (Vitest) on pure sim: arc-length progress monotonicity; checkpoint/lap counting including
  reversed traversal; SAT collision separation (no overlaps after resolution); out-of-view timer drain/
  recover/pause; support test at desk edges; ramp launch height vs speed; **catch-up assist activation
  band (on past 0.55 m, off inside 0.45 m, never for the leader)**; **safe-desk rescue keeps every car on
  the desk over a 10-minute lethal-vs-safe soak**.
- **Determinism test**: same seed + same scripted intents → identical final state after 15 s.
- **Headless soak**: run 60 s of sim with 4 bots, assert no NaN, no car left inside a solid, at most 1
  elimination reason per car.
- **Manual checks**: 4 humans at 1080p and 1280×720; both keyboard halves simultaneously; two gamepads
  hot-plugged mid-race; a leader change while the leader is airborne (no trailing car should be outed).
- Tuning sessions recorded in `TUNING_NOTES.md` (changes to `config.ts` values, with the reason).

## 17. Known risks and how the design hedges them

| Risk | Hedge |
|---|---|
| Fixed-zoom off-screen feels harsh | Back bias + 6–7 car-length gap + 3 s grace + double-speed recovery + timer pauses on leader change + catch-up assist (§5.5); all tunable from `config.ts` |
| Catch-up assist masks driving skill or makes comebacks too strong | Assist capped at +15 % speed, requires a > 0.55 m deficit, is visibly tagged (`ASSIST`), switches off inside 0.45 m, and is disabled for the leader. Tune `assist.*` if comebacks dominate results telemetry |
| Fixed zoom makes a 4-car pack hard to read | Floating colour markers + position numbers, standings gaps, blob shadows, per-car HUD bars |
| Off-screen elimination favours whoever leads (they can never be outed) | Intended, but tracked: elimination-reason telemetry (how many outs are `offscreen` vs `fell`) to judge whether the map's pacing needs a longer back straight or a wider frame |
| Camera pivot changes could unfairly out trailing cars | Hysteresis + ground-projected target + 0.3 s global timer freeze |
| 3/4 view hides cars behind props | Marker billboards always on top; props authored ≤ 0.14 m tall in racing sectors |
| Gamepad quirks (mapping names differ across browsers, polling needs interaction) | Standard-mapping fallback + D-pad/`A`/`B` digital fallback + explicit press-a-button attach flow; tested on Chrome/Firefox/Edge/Safari |
| Custom physics drift is hard to tune | Fixed timestep + seeded sim + pure functions + unit tests + a debug overlay exposing `vLong/vLat/slide/oov/progress` |
| The desk is too small for the §7.1 lap length (measured in M2: 9.67 m, and drivability caps a hairpin-free loop near 10 m) | Race length is a product of laps, not lap distance: `laps.default` is a switch (§14). M4 gets first crack at the interior with props and the two shortcuts; if the lap is still ~10 m after M4, raise the lap count rather than sharpen corners past ~4.5 m⁻¹ |

## 18. Out of scope for v1

Online/networked play, touch/mobile controls, additional maps or a level-select screen, map editor,
split-screen, weapons or power-ups, car/livery selection, save data, spectator camera controls, a solo time
trial or ghosts, HUD minimap/track overview, replays, accessibility remapping beyond the three fixed key
sets, multiple camera angles, music.

## 19. Decision log and open questions

### 19.1 Decided
| Question | Decision |
|---|---|
| Track span | **Keep ~4 screens of track**: 15.5 m loop, desk shows ~1 screen at a time |
| Trailing human help | **Catch-up assist** (§5.5): capped +15 % speed / +12 % throttle / +10 % grip, only past a 0.55 m deficit, visibly tagged |
| Race length | **≈ 60 s**: 4 laps default (1 / 4 / 8 selectable), 120 s hard cap |
| Lethal desk edges | Lethal by default, plus a **`SAFE DESK` setup toggle** that rescues off-table cars (§7.6) |
| Shortcuts | **Both**: book-bridge jump + pen rail chute |
| HUD transparency | **No minimap / track overview**; the world stays 1:1 with the frame |
| Spectator camera | **Leader-only, always**; eliminated players get no camera control |
| Title | **Desk Machines** |
| Maps | **One map**, data schema kept generic; no level-select UI |
| Solo mode | **Bot races only**; no time trial in v1 |
| Everything in §1 | Locked |

### 19.2 Remaining questions (non-blocking; each is a switch, not a rework)
1. Player labels: fixed `P1–P4`, or editable names on the setup/results screens?
2. False starts: punish revving before GO, or keep it purely cosmetic?
3. Should bots ever be allowed to use shortcuts (a future harder difficulty), or never?
4. Control remapping: three fixed key sets only, or a real remap screen?
5. Colour-blind safety: red/blue/green/yellow is risky for deuteranopia — rely on the shape + number
   markers, or add a palette swap?
6. Accessibility: an "auto-throttle" mode where players only steer?
7. Quitting mid-race: confirm it simply discards the result (no meta to save), or show a partial results
   table?





