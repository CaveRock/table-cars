# Desk Machines — Game Spec v1

Working title: **Desk Machines** (placeholder).

A local-multiplayer miniature racing game: 1–4 tiny cars race a looping circuit laid out on a school
table covered in stationery. The view is a fixed angled 3/4 (isometric-ish) camera that **always
centres on the current leader at a fixed zoom** — the leader is always safe, and anyone who drops too
far behind falls off the edge of the screen and is out of the race. Falling off the table is also out.

**Implementation status**: M0-M7 complete, M8 (dynamic props) delivered the §8.7 line-up — loose pens as `roller`s, the ruler
seesaw, the paper aeroplane — and fast cars mounting a pen rail (§8.5)
(§15/§16) — desk diorama, fixed 3/4 camera and frame contract, two keyboard players, a
measured circuit with lap progress, leader-follow camera with hysteresis, standings with metre gaps, the stationery
line-up with surfaces and jumps (M4), and since M5 real combat: car↔car shoving with the shove bonus, teetering and
falling off the table, out-of-view elimination with the field freeze, the catch-up assist, and eliminated cars scored in
the standings. See `README.md` for the current placeholders and how to run it.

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
| Shortcuts | **Both kept**: book-bridge jump + pen rail chute — on this serpentine they are the two fast *lines* through the interior straight, not separate roads (§7.2) |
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

**Implemented in M6** (`src/main.ts` state machine, `src/ui/setup.ts`, `src/ui/countdown.ts`). The app boots into the setup
screen; slots claim pads live while it stands (press any button on a pad). The countdown is wall-clock inside the state
machine and is *not* sim state: the sim is never stepped during it, which is what "throttle is ignored until GO" and "the
out-of-view clock does not run during the countdown" (§5.4) both reduce to. `GO` stays on screen for `race.goFlash` while
the heat runs under it. `setup → countdown → racing → results`, with the pause menu (§13) as an overlay of `racing` only. Each screen
owns the screen only while its phase stands: `SetupScreen.hide()` runs on every heat start (`main.ts` `startRace`), so the setup panel — which
covers the whole window and sits over the canvas — is gone before the countdown numerals appear and never obscures the heat it just started.

---

## 3. Players and input

### 3.1 Slots
Four slots, P1–P4, always the same player colours:

| Slot | Colour | Default source |
|---|---|---|
| P1 | Red | Keyboard A (`W A S D`) |
| P2 | Blue | Bot (a second player claims it with Keyboard B `↑ ← ↓ →`) |
| P3 | Green | Gamepad 1 (or bot) |
| P4 | Yellow | Gamepad 2 (or bot) |

- Up to **2 keyboard players at once** (A + B halves), plus **up to 2 additional gamepad players**, or
  any mix; a gamepad player may also use `I J K L` as a fallback keyboard half.
- Any slot left unclaimed can be filled with a bot. 1 human + 3 bots is the default solo setup.
- All four cars exist in one shared view. **No split-screen.**

**Implemented in M6** (`src/input/slots.ts`, `src/ui/setup.ts`): four fixed slots, slot index = car id. The default line-up is
P1 keyboard A (WASD) and **P2/P3/P4 bot-filled** — the solo setup above, so a heat is full the moment RACE is pressed — until
something claims those slots, which is the
"Gamepad 1 (or bot)" row above read the other way round: a bot drives whatever nobody claims. Pressing any button on an
unclaimed pad claims the lowest open slot, live on the setup screen and during the countdown. Clicking a slot cycles its
source, with a conflict guard that never hands the same keyboard half to two slots; the `I J K L` fallback half rides the
first pad slot while that slot has no pad and no other slot has claimed keyboard C.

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

**Implemented in M6** (`src/input/gamepads.ts`): the standard mapping is read through the analogue axes — right/left triggers for
throttle/brake, left stick X for steer with a 0.15 deadzone — falling back to `A`, `B` and the D-pad when analogue reads are
absent. Hot-plug is polling-based: the manager reads `navigator.getGamepads()` on every frame and watches for pads appearing,
vanishing, or being pressed, so no `gamepadconnected` listener is needed at all. Claims are open during setup and countdown and
close at GO: a pad that joins mid-race stays inert until the next heat, and a pad dropped mid-race swaps its slot to a bot
(`pad lost → bot` in the standings) that drives the car for the rest of the heat.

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

**As implemented (`camera.mode`, live since the M5 playtest).** The frame is now held on the **pack centroid**: the
average ground position of the cars *still racing* (finished and eliminated cars are excluded — a wreck sits on the floor
where it fell and would drag the camera off the desk for the rest of the heat), biased along the pack's **average
velocity** rather than a heading, since the cars point different ways: `backBias` behind that travel, `lookahead` ahead of
it. That centroid is an **anchor**, then three things act on it (`render/cameraRig.ts` `aimAtPack`):

1. **The cars are the rule, not the desk** (`camera.frameOnDesk: false`, live): the target is whatever holds the pack, and it may
   hang over a desk edge to do it. The frame footprint is still `w` across the desk and `h / sin(pitch)` deep along it, and the limit is
   still implemented — `camera.frameOnDesk = true` pulls the target back inside `desk.halfX − w/2` and `desk.halfZ − h/(2 sin pitch)`,
   which is the comparison mode (§15 playtest notes) rather than the shipped framing.
2. **Hold the pack, hold the lead, and centre what it holds**: for each live car, the band of targets that puts that car's whole quad inside the frame is computed
   (the same corners and forgiveness margin `carIsInFrame` uses, §5.3). If the intersection of those bands is reachable,
   take the point in it nearest the anchor. If it is not — two cars on opposite lanes of the serpentine are 2–3 m apart
   against a 1.81 m frame, so their average *is* the empty desk between them — only the framings that **hold the lead car** (the live car
   with the highest track progress, §5.2) compete, and inside that set the score runs **holds the most cars, then centres the cars it holds,
   then moves least** (candidates: the anchor, each car's hold band, each car's own centre, every pair midpoint, and the overlap of the lead's band with
   every other car's). Holding the lead is a **constraint**, not a preference: being in the lead is worth a guaranteed place in the frame, and the
   leader can no longer be outed by the camera for being in front of everybody. It is *not* leader-follow — the car count sits above the centring term,
   so a framing that holds the lead *and* a trailer, with the lead off-centre, beats a framing that holds the lead alone dead centre. The lead is
   guaranteed a place in the frame, not the middle of it, which is what keeps the trailing cars from being handicapped.
   Two further details matter, both found in playtests: taking the *nearest legal point* parks the held car **against the frame edge**, which is
   exactly what reads as "the camera is off to one side", and re-picking whichever side is nearest the centroid each step flips the aim side to side,
   which the damped follow averages straight back into the gap.
3. **Urgency while off-centre**: while the frame does not hold the lead car, or has drifted more than `camera.centreTolerance` (0.3 m) from the pack's
   centrepoint, the follow runs at `followOmega × emptyFrameUrgency` (7 × 3 /s). A pack strung out across the serpentine changes shape faster than
   ω = 7 /s crosses the desk, and a camera lagging that badly looks like a camera pointed at the wrong place.
4. **The hold is enforced on the presented target, not just on the aim** (playtest fix, `CameraRig.enforceLeadHold`): after the damped follow, the target is
   clamped back into the lead car's band with `camera.leadHoldMargin` (0.05 m) of slack. The follow lags the aim it seeks, and the out-of-view rule reads the frame
   the tick it steps in — at framings where the aim sits on the edge of the lead's band, that lag was enough to spill the lead car over the frame edge. The clamp makes
   the lead's place on screen an invariant of the frame the player sees. The band is a **containment** band — the car's whole quad inside the frame — computed on the same projection `carIsInFrame` uses (§5.3): same corners, same margin, and the
   same height projection — an airborne lead (or one standing on the ruler bridge) reads *higher* on screen, so a band computed from the ground quad can hold a car the
   frame has already lost. For the lead car the band is stricter still: the frame must contain the quad *plus `camera.leadForwardBuffer` (0.11 m — one car length) of desk ahead of its nose* — being in the lead is worth being fully visible with a car length of road to see into, not a toe in the frame, and the lenient overlap test stays exactly where the fairness of the game needs it, on the trailer-side elimination test of §5.3. The held set is every car not eliminated and the front car is the **top of the standings, finished included**: the perk belongs to the car
   leading the race, so when the leader takes the flag while the trailers keep racing for their own positions (§6.2), the camera follows the leader off the line instead
   of dropping them. `main.ts` runs the rig before the sim substeps, so the sim's out-of-view test always runs against the frame being presented.

The centroid is still the objective; the hold, the lead constraint and the urgency only ever pull it as far as holding the cars requires. **Centring the desk is not part of
the contract.** Where the two cannot both be satisfied — the grid sits 0.25 m from the desk's left edge (x = −1.55 against the edge at −1.80) while the
frame is 1.7–1.9 m across, so a frame centred on the grid necessarily shows ~0.6 m of void on the left — the frame stays centred on the cars and the void
is accepted (`tools/camera-report.ts` grid case: target = pack centre exactly, both cars at screen fraction ±0.10, 0.57 m of void at the left frame edge).

Why: on the left link (x = −1.55 against the desk edge at −1.80) the leader + back-bias target landed near x = −1.75, so
the frame reached x = −2.8 and up to **54 % of the screen was void beside the desk** at every start and every
start/finish pass (`tools/camera-report.ts`, 2-car bot heat at 16:9):

| framing | frame on the desk | worst frame | target x range |
|---|---|---|---|
| centroid, clamped (`camera.mode 'centroid'`, live) | **100 %** | 0 % void | −0.90 … +0.89 m |
| centroid, clamp off (`deskVoidAllow 1`) | 78 % | 47 % void | −1.65 … +1.49 m |
| leader, clamp off (the M5 framing) | 74 % | 54 % void | −1.70 … +1.50 m |

`camera.mode = 'leader'` keeps the original rule reachable for A/B testing. The leader is still what the standings gaps,
the catch-up assist (§5.5) and bot frame-keeping (§9) are measured against, and the hysteresis leader still drives the
field freeze (§5.4a); only *what the frame is aimed at* changed. Guarded by `tests/camera.test.ts`.

### 5.3 What "off screen" means
A car is out of frame when **its full bounding quad projects outside the ortho frame** (not just its
centre). Tests use the car's four body corners in camera NDC space, plus a 0.02 m forgiveness margin so a
mirror clipping the frame edge is not fatal.

Because the frame is 1.02 m tall on screen and the back bias adds 0.20 m, a trailing car is out of frame
once it is roughly **0.70–0.75 m (about 6–7 car lengths) behind the leader** along the receding axis. That
gap, plus the 3 s grace, is the tension of the game: you must stay close enough to the leader to survive.

**Under the centroid framing (§5.2) the same test measures a different thing:** the frame is centred on the pack, so a car
goes out when it strays ~0.7–0.75 m from the *middle of the pack* along the receding axis. The lead constraint is what keeps
that from catching the leader: the frame is never aimed at a framing that leaves the front of the pack out of it, so in practice the
car that gets outed is a trailer that has strayed from the pack, not the car at the front of it (`tools/camera-report.ts` reports
the lead's off-frame time, and a 2-car heat at 16:9 spends 0 % of it with the lead off frame). The margin, the drain/recover rates and
the grace are unchanged; the elimination zone moved with the camera, which is the intended trade for keeping the desk on screen, and
§5.4 still applies to every live car — a leader caught by a clamped, aspect-shrunk frame (§5.1) drains its clock like anyone else.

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

Implemented in M4 (the warning half of the rule): the frame-edge arrow in the missing car's colour, the red vignette on
the frame edges, and the standings' `OFF FRAME` drain bar that flashes from 0.15 s. The elimination itself landed in
**M5**: `sim/visibility.ts` eliminates at `oov ≥ grace` with reason `offscreen`, and the 0.3 s field freeze now runs on
leader changes (`sim/elimination.ts`), an airborne leader and every elimination (`sim/state.ts`). The warning tone lands
in **M7**.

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

**Implemented in M5** (`src/sim/assist.ts` for the target, hysteresis and ramps; applied in `stepCar`). Measured
(`tools/combat-report.ts`): full assist takes top speed 2.00 → **2.30 m/s** (+15.0 %); the assist engages at the 0.55 m
gap, holds its strength between 0.45 and 0.55 m instead of flickering, ramps in over 0.4 s and out over 0.6 s, and a
scripted trailing car climbs from 0 to peak 1.00 assist while a gap opens to 1.4 m — and still finishes the heat. The
standings `ASSIST` chip and the slipstream streak are in (`ui/hud.ts`, `render/carMesh.ts`). Bots get the driver-layer
equivalent instead: `assist.frameKeep` eases an off-frame bot's *pace target* (§9), never sim dynamics.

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
  cars get stuck teetering on an edge. The cap bounds *the §14 car's* race, so a heat run at the §12 pace dial gets
  `race.timeCap / speedScale`: a 25 % dial is capped at 480 s, and the lap goal stays reachable at every setting (M7 tuning pass).
- Results table: position, player + colour chip, laps completed, total time or time-out, gap to winner,
  best lap, elimination reason.

**Implemented in M6** (`src/sim/racing.ts` `updateRaceState`, `src/ui/hud.ts`). One clarification found while writing the rule down:
the "only one live car is left" clause is a *walkover* only when nobody has finished yet — the last runner is then declared the
winner and the heat ends. If the winner is already over the line, the remaining runners **keep racing** until they finish, are
eliminated, or the time cap scores them: the heat is decided, but their positions are still earned (§2.5). The results table
carries `FINISHED n · walkover`, `OUT · fell off table / out of view`, and `DNF (time)`, with the `SAFE DESK` tag on safe-desk heats.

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
- **How M3 implements it** (`src/sim/racing.ts`, `Track.gates` in `src/sim/track.ts`):
  - A crossing is the car's step segment intersecting the **gate segment between its ends**, not its infinite
    extension, combined with a per-car per-gate side memory. Both are needed: on a closed loop a car crosses a
    gate line's extension on the far side of the desk constantly, and side memory alone reports those as crossings.
    A car parked exactly on a line does not re-trigger it every step.
  - Gates are laid out evenly and then **slid onto the straightest road nearby** (≤ 0.5 m of search, judged over
    0.45 m of arc). A gate stretched across the outside of a corner, or across a chicane apex, is one the fast line
    through that corner drives around — losing a lap for driving a corner well is a bug a player cannot see. Gate
    curvature is 0.05–2.05 m⁻¹ while the corners themselves reach 4.1 m⁻¹.
  - Each gate line is **clamped flush to the desk edge** wherever the lane runs beside one, so a gate can never be
    driven around. With `race.gateHalfSpan = 0.45` the line reaches the outside wall, and the only way to skip a
    checkpoint is to cut across the interior of the desk.
  - The grid sits behind the start/finish line, so crossing it the first time **arms** lap 1 instead of completing it.
  - A cut lap is void, not punished: progress keeps counting, the gates owed are remembered, and the HUD flags
    `MISSED GATE` (`WRONG WAY` for a backwards crossing, which otherwise does nothing).
- Track length target ≈ 15.5 m; each of the 4 sectors ≈ 3.5–4.5 m.
- **Measured in M4** (`npm run lab -- tools/track-report.ts`): the serpentine lap is **13.21 m**, its sharpest corner
  2.94 m⁻¹ (1.49 m/s flat out against a 2.00 m/s top speed), and the four gates sit on road curved < 1.2 m⁻¹.
  Doubling back through 180° hairpins is what bought the extra 3.5 m over the M2 loop, not sharper corners: tightening
  past ~4.5 m⁻¹ leaves a corner the car cannot take above walking speed. §7.2 records why the last 2 m did not come
  from a shortcut road, and `race.laps` (§14) is the switch that covers the gap.

### 7.2 Desk layout (as built in M4)

Four lanes run the length of the desk and double back at the ends: a serpentine, because doubling back is the only way
to fit a ~13 m lap on a 3.6 × 2.5 m desk without a corner sharper than ~3 m⁻¹ (see the §7.1 measurement and §17).

| z | Lane | Travel | Joined by |
|---|---|---|---|
| −1.05 | 1 · far straight: notebook road, then the ink spill | east | Turn 1 (r 0.57) → hairpin A (r 0.34) |
| −0.37 | 2 · interior straight | west | hairpin A → hairpin B (r 0.34) |
| +0.31 | 3 · interior straight: book-bridge jump, ruler bridge, pen rails | east | hairpin B → hairpin C (r 0.34) |
| +0.99 | 4 · near straight: eraser chicane | west | hairpin C → Turn 6 (r 0.5) |
| x −1.55 | left link: start/finish line with the grid behind it | toward the far edge | Turn 6 → Turn 1 |

```
                     far edge z = −1.25  ───────── open drop ─────────
  ┌──────────────────────────────────────────────────────────────────┐
  │ start ▓▓▓ ─► lane 1 (notebook, ink) ────────►  ╭──╮             │
  │   ▲ CP0                                  CP1 ┄┄╯  ╲ hairpin A   │  apex x +1.36,
  │   │                                            [book stack]     │  book stack on the chord
  │ Turn 1 (r 0.57)         lane 2 ◄──── CP2 ┄┄┄╰──╯               │
  │   │        hairpin B ╮ apex x −0.96, stapler on the chord      │
  │   ╰── lane 3 ─ CP3 ┄┄[ ramp ⤢ pencils ═ ruler + pen rails ]─╮  │
  │                                        lane 4 ◄──[erasers]╯ ╰─╯  │  hairpin C apex x +1.36,
  │ Turn 6 (r 0.5) ◄──────────────────────── CP4 ┄┄ [tape dispenser] │  tape dispenser on the chord
  └──────────────────────────────────────────────────────────────────┘
                     near edge z = +1.25  ───────── open drop ─────────
```

The whole desk perimeter is an **open drop**: overextending a corner sends a car off the table (live since M5 —
`edgeMode 'lethal'`, §8.6; bumper rails until then). Camera looks from the near-left corner: near edge = bottom of screen, far edge = top. The only protective
features are props — the book stack, the stapler and the tape dispenser, each sitting on the
**chord** its hairpin bulges off. That is what makes a hairpin cuttable-but-not-free: the legal line clears them by
~0.15 m at the apex, and only a car that cuts across the mouth of the hairpin hits them.

**Shortcuts.** Both §7.3 shortcuts exist and both are lines through lane 3 rather than separate roads. The desk leaves
one interior band, 0.26–0.5 m wide, and every pair of adjacent lanes runs in *opposite* directions, so a branch road
between them has to perform the 180° reversal it was meant to skip; and at 1.8 m/s the §14 ramp tunables give a jump
~0.55 m of range, which cannot span the 1.07 m of a hairpin. Widening the lane gap from 0.68 m to ~0.78 m (making
hairpin B r 0.39) is the change that would free enough room for a second road — an open question (§19.2), not an M4
decision.

### 7.3 Zones

| # | Zone | What it is | Purpose |
|---|---|---|---|
| 1 | **Grid & left link** | 0.97 m straight against the left edge, start/finish band at z = +0.49, grid parked behind it | Clean start, first shoving opportunity |
| 2 | **Turn 1** | 90° right-hander of radius 0.57 m into the far straight | The lap's easiest corner: the entry sets up lane 1 |
| 3 | **Far straight** (lane 1, 1.9 m) | Notebook road (grip +15 %, 8 mm step up), then the ink spill (grip −55 %) near its end | CP1. Flat out, then a commitment test: the spill arrives where the corner has just been taken wide open |
| 4 | **Hairpin A** (r 0.34 m) | 180° around the desk's far-right corner, apex x = +1.36, book stack on its chord | The lap's sharpest corner, and the shortcut that is not free: cut the chord and you hit the books |
| 5 | **Interior straight west** (lane 2, 1.6 m) | Bare desk, CP2 at its east end | Where a hairpin exit is paid for, and where a car that ran wide comes back |
| 6 | **Hairpin B** (r 0.34 m) | 180° at the desk's left middle, apex x = −0.96, stapler on its chord | The only *left* turn on the lap; a paper ball waits in the dead pocket outside it |
| 7 | **Book Bridge & Jump Gap** (lane 3, west end) | Book ramp (24°) launches a 0.5 m gap over a pencil pile, landing on the ruler bridge | Shortcut A: the line that skips the slow bit. Below `props.launchThreshold` it is a bump, above it a jump |
| 8 | **Pen Rail Chute** (lane 3, 1.06 m) | Steel ruler laid flat (grip +25 %, 12 mm high) with a plugged pen along each side | Shortcut B: the fast, narrow line into hairpin C. Clipping a pen keeps 94 % of the speed and flicks the nose |
| 9 | **Hairpin C** (r 0.34 m) | 180° at the desk's right middle, apex x = +1.36, tape dispenser on its chord | Overtake point. Entry speed comes from the chute, so it punishes a missed line |
| 10 | **Eraser chicane** (lane 4) | Three rubber eraser blocks alternating sides of the centreline, before Turn 6 | Springs the pack apart, springy bumps, grip +35 % on the blocks |
| 11 | **Turn 6** (r 0.5 m) | 90° right-hander back onto the left link | Last corner, and the one a cut across the near-left corner would skip (not built — see §7.2 shortcuts) |

### 7.4 Props

| Prop | Kind | Physics behaviour |
|---|---|---|
| Notebook / exercise book | `ramp` | Drivable ramp, angle 12–25°. Launch arc from the top edge if speed > 1.1 m/s. Sides are bare desk |
| Book stack (3–6 books) | `solid` | Full-height wall (0.06–0.14 m). Cars bounce; cars on a nearby ramp collide with it |
| Notebook road | `surface` | Elevated paper surface, grip +15 %, height 0.008 m (small step up/down at the ends) |
| Ruler (flat bridge) | `surface` + `rail` | Narrow elevated road, grip +25 %, low rails that deflect rather than stop |
| Ruler (leaned) | `ramp` | 18–30° launch ramp onto a bridge or across a gap |
| Ruler seesaw | `seesaw` | Ruler balanced on a pencil: driving onto one end tips it (limited ±6°), can drop a car onto the desk below the gap |
| Pen / pencil | `roller` | Cylinder Ø0.011 × 0.15 m. Hit → it gains velocity + spin, rolls, bounces off solids, leaves the table and respawns in 5 s |
| Pen rail (plugged pens) | `solid` low | 0.02 m wall: bumps a car's wheels (steering kick), does not stop it. Cars can mount it if fast |
| Stapler / tape dispenser / sharpener | `solid` | Solid obstacles, restitution 0.35; tape dispenser has an arch cars can drive under (vis only) |
| Rubber eraser block | `bumper` + `grip pad` | Springy (restitution 0.6, gives a shove boost), top face grip +35 %, and a 2 mm wobble when driven over |
| Chalk block / whiteboard pen | `surface` | Low-grip patch (grip −45 %) that scrubs the rear end out |
| Ink / water spill | `surface` | Low-grip patch (grip −55 %), spray particles, cars slide |
| Crumpled paper, pencil case | `soft` | Deformable-looking soft obstacle: restitution 0.15, absorbs 40 % of impact speed, can be pushed a little |
| Paper aeroplane | `debris` | Light, flies when hit; decorative chaos only, never blocks the road |

**Built in M4** (line-up in §7.5.1): notebook ramp, book stacks, notebook road, ruler bridge + pen rails, stapler, tape
dispenser, eraser blocks, ink spill, paper ball / pencil case. **Built in M8**: the §8.7 dynamic line-up — two loose pens as
`roller`s, the ruler seesaw, and the paper aeroplane as `debris` — and "cars can mount a pen rail if fast", which is now a
speed threshold on the same contact (§8.5).

### 7.5 Prop data format (as implemented in `src/sim/props.ts`)

```ts
type PropKind = 'solid' | 'ramp' | 'surface' | 'bumper' | 'rail' | 'soft' | 'debris' | 'roller' | 'seesaw';

interface PropDef {
  id: string;
  kind: PropKind;                  // what the physics does with it
  model: 'bookStack' | 'stapler' | 'tapeDispenser' | 'notebook' | 'ruler' | 'eraser'
       | 'inkSpill' | 'penRail' | 'ramp' | 'pencilPile' | 'paperBall' | 'pencilCase'
        | 'loosePen' | 'seesawRuler' | 'paperPlane';  // what the render layer builds
  pos: [number, number];           // desk-space x,z
  rot: number;                     // yaw radians, sim heading convention: forward = (sin h, −cos h)
  size: [number, number, number];  // L along the prop's own forward axis × W across it × H above the desk
  gripMul?: number;                // surface grip multiplier while a car stands on it (§8.3)
  restitution?: number;            // overrides the per-kind default (§8.5)
  angle?: number;                  // ramp slope radians; its lip stands L·tan(angle) above the desk
}
```

Two changes from the first draft of this section. A prop's **top face is `size[2]`** (a ramp's is a function of where on
it you stand), so there is no separate `height`. And `model` is separate from `kind`: the physics cares that a thing is
a `soft` obstacle, the renderer cares that it is a crumpled paper ball. `shortcut` is gone, because on this map a shortcut is a
*line* through a sector rather than a different prop (§7.2). The moving stationery of §8.7 arrived in **M8** as the two kinds
`roller` and `seesaw` (`debris` was already here, and it is the paper aeroplane's kind).

`PropDef` above is the authored line-up, which never changes. The live pose of the dynamic kinds is `SimState.propMotions`: one
`PropMotion` per dynamic prop — `x/z/rot/y`, `vx/vy/vz`, `yawRate`, `spin` (a roller's roll about its own axis), `tilt` (a
seesaw's rock about its pivot) and `gone`/`respawnAt` while it waits to come back. Collision, grip and surface height all read
the live pose, so the physics and the drawn desk are never out of step.

Defaults, so a prop can be authored as one line: restitution by kind — solid 0.35, ramp 0.2, bumper 0.55, rail 0.2
(a rail you clip scrubs speed and kicks the nose, it does not throw you back into the road), soft 0.15, roller 0.4 (§8.7),
surface, debris and seesaw 0.

### 7.5.1 The Classroom Table line-up

| id | kind | size (L×W×H m) | where it stands | what it does |
|---|---|---|---|---|
| `books-far` | solid | 0.30 × 0.24 × 0.13 | chord of hairpin A | the wall the hairpin turns around; cuts pay for it |
| `stapler` | solid | 0.26 × 0.19 × 0.075 | chord of hairpin B | same, on the lap's only left turn |
| `tape-dispenser` | solid | 0.26 × 0.22 × 0.09 | chord of hairpin C | same |
| `notebook-road` | surface | 1.08 × 0.34 × 0.008 | lane 1 west half | grip 1.15, an 8 mm step up and down |
| `ink-spill` | surface | 0.40 × 0.30 × 0 | lane 1 east end, on the racing line | grip 0.45: understeer, weaker throttle, weaker brakes |
| `book-ramp` | ramp | 0.30 × 0.42, 24° | lane 3 west end | launches above 1.1 m/s along its slope |
| `pencil-pile` | debris | 0.33 × 0.18 | in the gap the jump is meant to clear | never blocks the road |
| `ruler-bridge` | surface | 0.85 × 0.42 × 0.012 | lane 3 | grip 1.25, and the landing strip for the jump |
| `ruler-rail-far/near` | rail | 0.62 × 0.02 × 0.026 | the bridge's east half, along each edge | keeps 94 % of speed, `railKick` 1.9 rad/s of yaw |
| `eraser-1..3` | bumper | 0.14 × 0.11 × 0.022 | lane 4, alternating sides of the centreline | restitution 0.55, grip 1.35 on top |
| `paper-ball` | soft | 0.20 × 0.20 × 0.06 | dead pocket outside hairpin B | absorbs the hit; where a corner gone wrong ends up |
| `pencil-case` | soft | 0.24 × 0.12 × 0.045 | dead pocket outside hairpin C | same |
| `loose-pen-b` | roller | 0.15 × 0.02 × 0.014 | south-west corner of the desk, outside hairpin A | §8.7: struck it rolls, glancing hits spin it, off the desk it respawns after 5 s |
| `loose-pencil-c` | roller | 0.17 × 0.02 × 0.014 | runoff on the east straight, outside hairpin B | same |
| `ruler-seesaw` | seesaw | 0.26 × 0.24 × 0.022 | at the near lip of the jump gap, clear of the pencils it jumps over | grip 1.15; a car standing off its pivot tips it ±6°, and the tilt is the height that car stands on |
| `paper-plane` | debris | 0.16 × 0.12 × 0.004 | runoff on the west straight | never blocks the road; a car that touches it sends it flying (§8.7) |

The layout rules, all guarded by `tests/props.test.ts` and printed by `tools/layout-check.ts`: every blocking prop
keeps a car's width clear of the centreline everywhere on the lap, stands fully on the desk, is out of every gate
line, and leaves the grid empty. Blocking props stand on hairpin chords; runoff stands in the dead pockets; only
surfaces stand on the lane.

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

**Implemented in M6** (`src/sim/desk.ts`, per-heat `sim.edgeMode` chosen on the setup screen). Rather than three authored
`safeWall` props, SAFE mode contains the whole desk edge — containment is a property of the mode, so the same §8.5 hit-vs-scrape
split applies: a crossing with real closing speed triggers the **rescue** (`rescue.speedMul` 0.80 speed kept, `rescue.gripMul` 0.70
for `rescue.gripTime` 0.4 s, re-projected `rescue.inset` 0.06 m inside the edge, `RESCUED` flash), while a car merely leaning on
an edge is clamped with no penalty, so an edge-runner is not punished every step. A jump that flies past the edge is dragged back
over the desk (`rescueOffDeskAirborne`) and lands with the same cost. Off-screen elimination is unchanged, `SAFE DESK` appears in
the mode strip and the results headline, and a rescue is a cost, never a stun: steering authority is untouched.

---

## 8. Simulation model

No third-party physics engine: a hand-rolled arcade model keeps car behaviour predictable, tunable, and
cheap, and makes "shove a rival off a ramp" exactly controllable.

### 8.1 Time and determinism
- **Fixed timestep 1/120 s** with an accumulator; max 5 catch-up steps per rendered frame (spiral guard).
  The RAF loop ticks at the display's refresh rate and **simulation is fixed** to 1/120 s regardless.
  **Presentation is capped at 60 fps** (`render.maxFps`, §14): sim stepping, keyboard smoothing, the camera
  follow and fx run on *every* RAF tick — so the out-of-view rule (§5.3) and input feel never depend on the
  monitor — and `renderer.render` runs once every ⌈RAF rate ÷ 60⌉ ticks. Exactly 60 fps on 60 Hz and 120 Hz
  displays; 60 is not a whole division of 144 or 165 Hz, so there the cap presents 48 / 55 fps, evenly spaced.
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

*As implemented in `src/sim/car.ts`, with one correction found while measuring the M4 hairpins.*
1. **Longitudinal**: `vLong += (throttle × accel − brake × brakeForce × sign(vLong) − drag × vLong) × dt`.
   Clamped to `[−maxReverse, topSpeed]`, `maxReverse = 0.6 m/s`.
   The setup screen's pace dial (§12) scales `topSpeed`, `accel`, `brakeForce` and `maxReverse` by the same fraction —
   grip, slip, steering authority and the corner-speed ceiling are untouched, so a slower heat is the same car driven more
   gently, and every corner on the desk stays drivable at the same relative throttle.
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

**Measured corrections (M4, `src/sim/car.ts`).** Corner speed is `v_max = min(√(maxLateralAccel × r), maxYawRate × r)`:
grip is not the only limit. A 0.34 m hairpin's grip-limited line is 1.49 m/s, and holding that line needs 4.4 rad/s of
yaw rate — which is why `car.maxYawRate` is 4.4 and `yawResponse` 14 rather than the 2.6 / 12 this section originally
implied. Under that ceiling a car does not scrape the inside of a hairpin, it understeers straight into the desk edge.
Landing numbers are `props.landingBounce` 0.3 above `props.landingBounceSpeed` 1.2 m/s, and grip × `props.landingGripMul`
0.6 for `props.landingGripTime` 0.5 s. A grounded car that runs off a ledge taller than `props.stepDownHeight` (0.03 m)
falls rather than snapping down: an 8 mm notebook page is a step, a 13 cm book stack is a cliff. Item 5 is not
implemented; eraser blocks are flat with a grip pad.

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

**As implemented (M4, `src/sim/props.ts`).** A ramp's height is a function of where on it the car stands
(`ramp.pos`, `ramp.size[0]`, `ramp.angle`), so driving up one is a climb and its lip is `L × tan(angle)`. Launch is
tested on the *crossing* — the car's step segment must pass outward through the lip along the ramp, which is why
driving into a ramp side-on is not a jump. At 1.8 m/s down the 24° book ramp the measured flight is 0.55 m, landing on
the ruler bridge past the pencil pile. Airborne the car keeps `props.airTraction` 0.15 of its grip and `props.airSteering`
0.3 of its steering — enough to save a jump, not enough to steer in the air — and it clears any prop whose top is
`props.clearance` (0.05 m) below it, which is how a jump flies over pencils while a book stack still stops it.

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

**Mounting a pen rail (implemented in M8).** A rail is two contacts, not one. Under `props.railMountSpeed` (1.5 m/s of closing
speed) it is the M4 clip above: pushed out of the pen's footprint, `railSpeedKeep`, `railKick`. Above it the same contact is a kerb
the car rides up onto: `railMountLift × closing` of vertical speed, no push-out, and `resolveVertical` lands the car on the rail's own
top face and steps it down off the far end. While the car is standing on the rail (`railMountRide` 0.02 m of the top face, or supported
by it) the rail stops being a wall at all, which is what lets it cross rather than hop. The chute line is tuned at 1.0-1.3 m/s of
closing speed, so the shortcut stays a clip line and the mount is what a car that arrives too fast pays with.

**Car against stationery (implemented in M4).** Same split, applied to props (`resolvePropContacts`): a book stack
stops, bounces and stuns; leaning on it at 0.14 m/s scrapes with no stun; a crumpled paper ball absorbs nearly all of
it (restitution 0.15, keep 0.75); a **rail** is the opposite of a wall — `props.railSpeedKeep` 0.94 of the speed is left
intact and `props.railKick` 1.9 rad/s is added to yaw rate on the side the clip landed on, so clipping a pen flicks the
nose off the line rather than stopping the car. Shapes are oriented rectangles resolved by SAT, iterated twice per step
so a car pushed out of one prop and into another ends up outside both.

One correction worth recording, because it was a real bug rather than a tuning choice: the push distance along a
separating axis is the smaller of the *two ways out* (`car.max − prop.min` back, or `prop.max − car.min` onward), not
the length of the overlap interval. Measuring the overlap looks the same when two boxes partially overlap and is wrong
when one sits wholly inside the other's span on an axis — the push comes out too short to separate them, and a fully
contained box looks cheapest to escape *sideways*, so a car driving into the face of a book stack was slid out along its
length instead of bounced back off it.

**Car against car (implemented in M5, `src/sim/collision.ts`).** Equal masses, impulse along the contact normal,
restitution `collision.restitutionCar` 0.35, `collision.maxPairsPerStep` 4 pairs per step iterated twice. The contact
normal is *the way out the cars are closing on* — a head-on squeeze resolves head-on instead of sliding off each other's
noses sideways, and when nothing is closing the cheapest untangle takes over. Measured (`tools/combat-report.ts`): a
1.8 m/s shove into a parked car throws it out at **1.94 m/s** while the pusher follows through at 0.59 m/s (the shove
bonus lands on the shoved car only — that asymmetry is the tactic); the same contact at 1.0 m/s is a plain bounce
(0.68 / 0.33 m/s); below `desk.minContactSpeed` 0.35 m/s a rival is only leaned on — separated, closing velocity killed,
nobody stunned. A shove aimed at an edge works end to end: contact at 0.20 s, the victim carried past the support line,
eliminated 0.42 s later (`FELL OFF TABLE`).

Still not implemented: the visual/audio contact effects (M6–M7).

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

**Implemented in M5** (`src/sim/fall.ts`, live under `edgeMode 'lethal'`). The 6-sample support test (4 wheel corners +
both axle centres) decides grounded / teetering / falling: at 1–2 samples the car teeters and drives at
`fall.teeterGripMul` 0.5 grip, and tips out on one real contact — a rival's shove or a prop bounce — or on continued
outward motion above `desk.minContactSpeed`; at 0 samples it falls with its momentum untouched (no grip, no steering)
under `props.gravity` while a `fall.tumbleSpin` 3.2 rad/s² tumble builds. Past `fall.eliminateY` −0.30 m the car is
eliminated (`FELL OFF TABLE`), its wreck snapped onto `desk.floorY` −0.75 m so the reason stays visible, and every
elimination freezes the whole field's out-of-view clocks for 0.3 s (§5.4). `resolveVertical` closes the corresponding
loophole: a car with no support sample on the desk has no ground under it, so a jump that flies past the edge drops into
the void instead of landing on an invisible plane. The `rescue()` rule above stays with SAFE DESK in **M6**; the warning
rattle SFX lands with the audio pass in **M7**.

### 8.7 Dynamic props
- Rollers (pens/pencils) carry `vel`, `angularVel`, and are driven by friction: `angularVel` must match
  contact velocity, so they roll realistically after being struck. Car contact applies an impulse at the
  contact offset (so a glancing hit spins the pen) and costs the car 10 % speed.
- Rollers bounce off solids (restitution 0.4), slow at 0.35 m/s² friction, fall off the desk, and respawn
  at their authored spot after 5 s so the map never degrades over a long race.
- Seesaw rulers rotate about their pivot, clamped to ±6°, with a 0.4 s damped return. Cars standing on a
  seesaw inherit its surface height, so a tipping ruler can drop a car into the jump gap.

**As implemented (M8).** `stepPropMotions` integrates every dynamic prop one step, before anything is resolved against it: friction
bleeds a roller at `props.rollerFriction` 0.35 m/s², its `spin` relaxes toward `contact velocity / radius` at `props.rollerSpinMatch`
(which is what "angularVel must match contact velocity" means in practice), and a heading left by a glancing hit decays at
`props.rollerYawDamp`. The impulse arrives with the contact from `resolvePropContacts` — a roller *gives way* rather than reflecting the
car, so the whole cost of the hit is `props.rollerSpeedKeep` 0.9 — and it is applied at the offset it landed on, so a hit near the end of
a pen spins it and a square one shoves it. Past a desk edge a dynamic prop is `gone`: parked out of reach, not drawn, and reset to its
authored pose `props.respawnTime` 5 s later, so the map never degrades. The seesaw's `tilt` is clamped to ±`props.seesawMaxTilt` 6° and
returned flat by a critically damped spring over `props.seesawReturnTime` 0.4 s, driven by grounded cars standing off its pivot;
`surfaceHeightAt` reads the tilt, so the height a car stands on is the ruler's face. `debris` (the aeroplane, the pencil pile) is flung
rather than collided — it never blocks, the fling only catches the prop up to the car's own speed, and paper falls at
`props.debrisGravity` 1.6 m/s² rather than the car's 6.5. A flung prop's *tumble* is drag-only: nothing rolls it along, so the twist a pass
leaves on it is the sideways component of that pass (`props.debrisFlint` 2.5 — driving straight through a plane sends it flat), it is clamped to
`props.debrisMaxYaw` 6 rad/s, and it drags out at `props.debrisYawDamp` 4 1/s, so a plane flicked early in a heat stops turning within about a
second rather than winding up like a wheel for the rest of it. Measured in `tools/dynamic-report.ts`.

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

**Implemented in M5** as the driver layer's first slice (`src/sim/driverAssist.ts` `frameKeepScale`, tunables
`assist.frameKeep.behindMul` 1.12 / `aheadMul` 0.80): an off-frame bot multiplies its own pace *target* — up when it is
behind the car the camera is following, down when it has run ahead of the frame — and the sim dynamics are untouched.

**Implemented in M6** (`src/sim/bots.ts`): `botIntent` runs `followTrackIntent` (the §9 driver, its aim point scaled by the radius
of the tightest corner ahead rather than a fixed 0.18 m) with the persona's seeded line offset and pace noise, plus the awareness
rules grown on top: gap respect (a rival within `bots.gapRespect` scales the pace target down), a brake rather than a ram when it
is closing on a blocking rival (`bots.ramBrakeClosing`), passing on the side that clears the rival (`bots.avoidGap`), the aggression
dice (`bots.aggression` 0.35 of the bots shadow a rival's inside flank in corners — curvature above `bots.cornerCurvature` — and
lean into a car already teetering), the corner-exit shove guard (`bots.shoveWatch`), the anti-edge rule (a bot brakes and turns
inward rather than accelerating into an open desk edge — which is what makes *falling off the table* the way a bot can leave a
heat), and a stuck recovery (pinned at a standstill for `bots.stuckTime`, it reverses out for `bots.reverseTime` rather than
grinding a prop forever, since a parked bot is the one thing that lets the camera leave it behind). All of it is driver layer:
bots scale their own pace target and steering only, never touch `assist.*` or sim dynamics. Measured in `tools/modes-report.ts`:
a clean 4-bot heat on the furnished lethal desk finishes 4/4 with 0 falls and 0 off-screen outs, and a five-heat-per-mode soak
(≈10 min of sim time per mode) ends with 0 falls on a lethal desk and 0 rescues on a safe one — the bots drive the line, and the
rescue rule exists for human mistakes.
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

**Built as of M4**: the desk (grain, chamfer, hazard stripe, void below), the taped racing line, dashed checkpoint
tapes, the chequer start/finish band, chevron kerbs laid in the runoff outside every corner tighter than 0.5 m, the car
models and liveries with camera-facing livery chips carrying each car's standings position, and the whole stationery
line-up built from primitives with ink outlines, drag wear and blob shadows (§7.5.1) — including a ramp you can see is
a ramp, a ruler with etched marks, and ink that reads as a puddle rather than as a boulder. The feedback layer is in
too: scrub marks laid along a slide, landing and impact puffs, an out-of-view vignette on the frame edges, and a
pulsing arrow pinned to the frame edge pointing at each car that is off frame.
**Built in M7**: the impact *sparks* (additive camera-facing sprites thrown off every hit, sized by the car's speed, over
the puff), the fading "out" **ghost trail** (livery-tinted silhouettes laid along the eliminated car's last metres of its
line — sampled while it was racing, faded out in 1.6 s), the **shrinking timer ring** around the off-frame arrow (a full
circle is a clean §5.4 clock, unwinding clockwise from the top as it drains, rebuilt only when the arc moves ≥ 15°), and the
four per-car **livery decals** (P1 stripe, P2 dots, P3 chequer, P4 the slot number) on a flat quad over each car's top, greyed
out with the car when it goes out (§6.1). The only §10 item left open is the title screen.

**Kerbs are guarded like geometry, not like decoration** (`src/render/kerbMesh.ts`, `tests/kerbs.test.ts`,
`tools/kerb-report.ts`). A chevron is only drawn where it tells the truth about the driveable desk: outside the arc it
kerbs (read off the circumcentre of the path, not off a turn sign), at least 0.235 m from any lane centreline, clear of
every prop, and wholly inside the desk. The kerb colour alternates red/white along the run, and the chevrons point the
way the car has to go round the corner.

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

**Implemented in M7** (`src/audio/audio.ts`, tunables `audio.*`): all synthesised from oscillators plus one shared noise
buffer — no asset pipeline. The engine layer is four continuous voices (sawtooth + sine sub, lowpass, one stereo pan position
per slot), pitch and loudness following `car.speed`; the slide cue is one band-passed noise loop whose gain reads the worst
live car's `sliding`. The event cues ride the sim's per-step event record (`src/sim/events.ts`): hits are thuds scaled by the
closing speed with a low punch when the shove bonus fired, stationery is voiced per kind (wall / dull soft absorb / rail tick /
eraser spring), a jump is a rising chirp and a touchdown thud scaled by the landing's vertical speed, the rescue is the
§12 bonk, a fall is the descending whoosh plus a three-click clatter, and an out-of-view or time-cap out is the deflating
tone. The wall-clock cues are driven by the app state machine: three countdown beeps and a brighter `GO`, the two-tone
warning repeating every `audio.warnIntervalFrom → warnIntervalTo` seconds as the worst live car's clock drains, and the
finish fanfare when the results table stands. The `AudioContext` opens on the first click or keypress (autoplay policy);
until then every cue is a silent no-op. The setup screen's sound chip is a live master mute and its volume slider drives
the master gain; the engine layer idles to zero while paused, on the setup and results screens, and once a heat is decided.

## 12. UI and HUD

HUD is a **DOM overlay** on top of the canvas (crisp text, easy layout), with the WebGL canvas filling the
window. The canvas's CSS box has to equal the window (`setSize(w, h)` with Three's `updateStyle` on): with the CSS size unset the element displays at its
device-pixel buffer size, and on a scaled display the layout crops the frame, which reads as an off-centre camera (§15 playtest notes).

**Setup screen**: title, four slot cards (colour, current source: `Keyboard A` / `Keyboard B` / `Pad 1` /
`Bot` / `Empty — press a button on a pad`), lap-count selector (1 / 4 / 8; 4 is the ~60 s default), desk-edge
toggle (`LETHAL` / `SAFE DESK`, §7.6), **pace slider** (`car.paceMin` = 10 % … 100 % of `car.topSpeed`, opening at
`car.paceDefault` = 40 %: the screen opens on 0.80 m/s, the pace a solo player against three bots is comfortable at, and
dragging it up reaches the §14 car at the top,
while dragging it down runs the same handling all the way to a walking 0.20 m/s for players who find 2.00 m/s too quick),
sound on/off, `RACE` button.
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

Implemented in M3: the standings list shows `lap x/y`, the **metre and second gap** to the top of the standings,
`LEADER`, `FINISHED n` / `OUT · reason`, the `OFF FRAME` drain bar, and the `MISSED GATE` / `WRONG WAY` flags; the
results panel lists finishing time, gap to winner in seconds, and best lap.
The red CP chip (§12) is now the standings' **gate chip strip**: each live car carries one chip per checkpoint gate —
filled once crossed, outlined while it is the gate that car owes, and red for any gate this lap skipped. The
sim records which gate was skipped in `car.missedGates` (§7.1), so the chip goes red on the gate that was actually
missed rather than on whichever one the HUD guessed.
Two of the identification and warning layers are in-world rather than DOM, because they have to sit in the frame the
player is looking at: a livery chip carrying the standings number floats over every car (drawn on top, so a prop cannot
hide it), and a pulsing arrow pins to the frame edge pointing at each car that is off frame while the frame edges take on
the out-of-view red as the worst live car's clock runs. Neither plots the loop, so the no-minimap rule holds: an arrow
says *a car is off frame that way*, not where anybody is on the track.

Implemented in M4: the telemetry panel reads what the car is standing on (`standing notebook-road`, `standing
ink-spill`), its height above the desk in cm, `AIRBORNE`, and counts `stationery hits` and `jumps` per heat. This is
the transparency panel that makes a surface change visible rather than felt-only. Since M5 it also flags `TEETERING`
(1–2 support samples left, §8.6) and counts `car hits` and `falls` per heat, and the standings carry the §5.5 `ASSIST`
chip in the car's own colour — combat and assist are legible on screen, not implied.

Implemented in M6: the **setup screen** (four slot cards showing what drives each car and how to claim it, `LAP GOAL: 1 / 4 / 8`
and `DESK EDGES: LETHAL / SAFE DESK` chips, a `PACE` slider reading back the percent and the m/s ceiling it means, a `RACE` button — `Enter` works too); the **countdown numerals** centre-screen
(`3…2…1…GO`, `GO` lingering under the racing start); the **pause menu** as a clickable Resume / Restart race / Back to setup
overlay; and the **results table** — ordinal, player chip, laps, time or score time, gap to winner, best lap, how each car got
there — with `RACE AGAIN` / `CHANGE PLAYERS` and the `SAFE DESK` tag. The mode strip carries the heat's own options (edge mode,
laps, cap, and the pace dial when it is below 100 %) rather than the compile-time defaults; the standings flash `RESCUED` on a car inside the rescue window (§7.6), and the
telemetry counts `rescues` per heat alongside `falls`.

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
    cameraRig.ts          follow rule (leader / pack centroid), back bias, lookahead, desk clamp, shake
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
    setup.ts  countdown.ts  hud.ts     (DOM overlay: setup screen, countdown, standings, telemetry, pause menu, results table)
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
| `render.maxFps` | 60 | presentation cap (§8.1): `renderer.render` runs once every ⌈display refresh ÷ 60⌉ RAF ticks; the sim, camera follow and input smoothing tick on every RAF tick regardless |
| `car.topSpeed` | 2.00 m/s | forward limit, and the top of the setup screen's pace slider (§12) |
| `car.paceMin` | 0.1 | the lowest pace the setup screen offers: a fraction of `car.topSpeed`. The slider runs down to a tenth of the car (0.20 m/s); a heat at any pace runs top speed, throttle, braking and reverse at that fraction (§8.3), so it is the same car driven more gently, not a different one |
| `car.paceDefault` | 0.4 | the pace the setup screen opens at: 0.80 m/s, the pace a solo player against three bots starts at; the slider still tops out at the §14 car (§12) |
| `car.accel` | 3.20 m/s² | throttle |
| `car.brake` | 5.00 m/s² | braking |
| `car.maxReverse` | 0.60 m/s | reverse cap |
| `car.maxYawRate` | 4.40 rad/s | steering authority at 0.8 m/s — raised from 2.60 in M4: a 0.34 m hairpin's grip-limited line needs 4.4 rad/s (§8.3) |
| `car.yawResponse` | 14 /s | how fast yaw reaches target (was 12) |
| `car.baseGrip` | 6.5 /s | lateral velocity damping |
| `car.maxLateralAccel` | 6.5 m/s² | corner speed limit (used by bots too) |
| `car.slipRatio` | 0.30 | slide threshold vs speed |
| `car.drag` | 0.55 /s | coast-down |
| `car.hitStun` | 0.40 s | steering authority reduction after a hit |
| `desk.edgeMode` | `lethal` | spec default since M5 (§8.6); `walls` is kept as the containment test harness, `safe` is SAFE DESK (live since M6, §7.6) — chosen per heat on the setup screen |
| `desk.edgeRestitution` | 0.35 | bounce off a desk edge |
| `desk.edgeSpeedKeep` | 0.80 | speed kept after an edge impact |
| `desk.minContactSpeed` | 0.35 m/s | below this an edge contact is a scrape, not an impact (§8.5) |
| `desk.gridClearance` | 0.02 m | extra clearance so a car parked on the grid is fully on the desk |
| `collision.restitutionCar` | 0.35 | car↔car bounciness |
| `collision.shoveSpeed` | 1.20 m/s | threshold for the shove bonus |
| `collision.shoveMul` | 1.60 | momentum multiplier above the threshold (applied to the shoved car only) |
| `collision.maxPairsPerStep` | 4 | contact pairs resolved per step, iterated twice (§8.5) |
| `props.gravity` | 6.5 m/s² | gamey gravity |
| `props.launchThreshold` | 1.10 m/s | minimum speed to leave a ramp lip |
| `props.launchGain` | 1.30 | vertical launch multiplier, `speed × sin(slope) × gain` |
| `props.clearance` | 0.05 m | a car this far above a prop's top face is over it, not into it |
| `props.stepDownHeight` | 0.03 m | ledge height above which a grounded car falls instead of snapping down |
| `props.landingBounceSpeed` / `landingBounce` | 1.2 m/s / 0.3 | landing faster than this bounces |
| `props.landingGripMul` / `landingGripTime` | 0.6 for 0.5 s | grip penalty after a landing (§8.3) |
| `props.airTraction` / `airSteering` | 0.15 / 0.3 | grip and steering authority while airborne |
| `props.railSpeedKeep` / `railKick` | 0.94 / 1.9 rad/s | what clipping a pen rail costs, and how hard it flicks the nose (§8.5) |
| `props.railMountSpeed` / `railMountLift` / `railMountRide` | 1.5 m/s / 0.35 / 0.02 m | above this closing speed a rail is a kerb you ride up onto rather than a wall you clip, and how far below its top face counts as standing on it (§8.5) |
| `props.rollerFriction` / `rollerSpinMatch` / `rollerYawDamp` | 0.35 m/s² / 6 / 3 1/s | how a struck pen slows, how fast its spin catches up with its own speed, how fast a glancing hit's heading drift dies (§8.7) |
| `props.rollerSpeedKeep` / `rollerImpulseGain` / `rollerSpinGain` | 0.9 / 0.55 / 3.5 | what the hit costs the car (the spec's 10 %), and how much of it the pen picks up as travel and as spin (§8.7) |
| `props.debrisFriction` / `debrisFling` / `debrisLift` / `debrisGravity` | 6 m/s² / 0.2 / 0.25 / 1.6 m/s² | the paper line-up: paper drags harder than a pen, a car only catches a flung prop up to its own speed, and paper falls slowly (§8.7) |
| `props.debrisFlint` / `debrisYawDamp` / `debrisMaxYaw` | 2.5 / 4 1/s / 6 rad/s | how much a pass twists a plane (only its sideways component does), how fast that tumble drags out, and the ceiling on it (§8.7) |
| `props.respawnTime` | 5 s | a dynamic prop that left the desk is back at its authored spot this long after going out (§8.7) |
| `props.seesawMaxTilt` / `seesawReturnTime` / `seesawCarTorque` | 6° / 0.4 s / 1.6 | the seesaw's clamp, its damped return to flat, and how hard a car standing off the pivot tips it (§8.7) |
| `fall.eliminateY` | −0.30 m | elimination height |
| `fall.teeterMaxSupport` | 2 | support samples (of 6) at or below which a car teeters (§8.6) |
| `fall.teeterGripMul` | 0.5 | grip multiplier while teetering (§8.6) |
| `fall.tumbleSpin` | 3.2 rad/s² | angular acceleration while falling (§8.6) |
| `oov.grace` | 3.00 s | out-of-view budget; at the §12 pace dial it drains and recovers at `speedScale ×` its rate, so the same metres cost the same relative seconds |
| `oov.drain` | 1.00 /s | drain while out of frame |
| `oov.recover` | 2.00 /s | recovery while in frame |
| `oov.warnAt` | 0.15 s | warning threshold |
| `oov.pauseOnEvent` | 0.30 s | timer freeze on leader change/airborne/elimination; a paced heat holds it for `pauseOnEvent / speedScale` of wall time (§12 × §5.4) |
| `camera.mode` | `centroid` | what the frame is held on: the pack centroid (live) or the M5 leader rule (§5.2) |
| `camera.frameOnDesk` | `false` | whether the frame is forbidden from hanging off the desk. Off: the cars decide where the frame sits (§5.2) |
| `camera.deskVoidAllow` | 0 m | when `frameOnDesk` is on: how much of the frame may still hang past a desk edge (§5.1) |
| `camera.emptyFrameUrgency` | 3× | how much faster the follow runs while the frame does not hold the lead car, or has drifted off the pack centre (§5.2) |
| `camera.centreTolerance` | 0.30 m | how far the frame may drift from the pack centrepoint before the follow is urged back (§5.2) |
| `camera.leadHoldMargin` | 0.05 m | slack the presented target keeps inside the lead car's hold band, so follow lag cannot spill the lead over the frame edge (§5.2) |
| `camera.leadForwardBuffer` | 0.11 m | desk the frame keeps visible ahead of the lead car's nose — one car length, containment-included in the lead hold (§5.2) |
| `camera.frameW/frameH` | 1.80 / 1.02 m | fixed ortho frame |
| `camera.pitch` | 52° | view angle |
| `camera.backBias` | 0.20 m | extra room behind the leader |
| `camera.lookahead` | 0.35 s, max 0.25 m | lead-of-the-leader |
| `camera.followOmega` | 7 /s | target smoothing |
| `camera.leaderHysteresis` | 0.12 m for 0.4 s | anti-thrash |
| `rescue.speedMul` | 0.80 | speed kept after a desk-edge rescue |
| `rescue.gripMul` | 0.70 | grip multiplier for 0.4 s after a rescue |
| `rescue.gripTime` | 0.4 s | how long the rescue grip penalty lasts (§7.6) |
| `rescue.inset` | 0.06 m | how far inside the crossed edge a rescued car is re-projected (§8.6) |
| `race.laps` | 4 | 1 / 4 / 8 selectable (4 ≈ 60 s at the 15.5 m target; ≈ 40 s on the 9.7 m M2/M3 loop) |
| `race.timeCap` | 120 s | beyond this, live cars are scored `DNF (time)`; a paced heat is capped at `timeCap / speedScale` (§12) |
| `race.checkpoints` | 4 | gates between the start/finish line and the lap count; each is slid onto straight road |
| `race.gateHalfSpan` | 0.45 m | half-width a gate line wants from the centreline, clamped flush to the desk edge (§7.1) |
| `race.flashTime` | 1.2 s | how long `MISSED GATE` / `WRONG WAY` stays on screen |
| `race.countdownTime` | 3 s | §2 grid countdown `3…2…1`; the sim is not stepped at all until GO (live since M6) |
| `race.goFlash` | 0.7 s | how long `GO` stays on screen; the heat starts under it (§2) |
| `assist.gap` | 0.55 m | gap behind the leader that starts the assist |
| `assist.ramp` | 0.90 m | gap at which the assist reaches full strength |
| `assist.speedMul` | 1.15 | top-speed multiplier at full assist |
| `assist.accelMul` | 1.12 | throttle multiplier at full assist |
| `assist.gripMul` | 1.10 | grip multiplier at full assist |
| `assist.offFrameBonus` | +0.5 | assist strength added while out of frame |
| `assist.releaseBand` | 0.45 m | assist switches off inside this gap |
| `assist.rampInTime` / `rampOutTime` | 0.4 / 0.6 s | assist ramp times (§5.5) |
| `assist.frameKeep.behindMul` / `aheadMul` | 1.12 / 0.80 | bot anti-camera easing: pace-target multipliers for an off-frame bot behind / ahead of the camera leader (§9) |
| `keyboard.attack/release` | 0.12 / 0.08 s | digital input smoothing |
| `gamepad.steerDeadzone` | 0.15 | left stick X below this reads as zero, so a resting or drift-worn pad idles (§3.2) |
| `bots.paceScale` | 0.92 | bot base pace as a fraction of the corner-speed limit; ≈ 15 s laps on this desk (§9) |
| `bots.lineOffset` / `bots.speedNoise` | ±0.05 m / ±3 % | the seeded persona spread: no two bots drive the same line at the same pace |
| `bots.avoidGap` / `bots.avoidRange` | 0.16 m / 0.45 m | the awareness bubble: a rival this close to the bot's planned path is driven around on the clear side |
| `bots.gapRespect` | 0.25 m | a rival this close ahead scales the bot's pace target down instead of being rammed |
| `bots.ramBrakeClosing` | 0.3 m/s | closing speed on a blocking rival that forces a outright brake (pace scaling alone cannot kill speed already built up) |
| `bots.shoveWatch` / `bots.shoveClosing` | 0.3 m / 0.25 m/s | a rival closing this fast from this far behind eases the bot's throttle before a corner exit |
| `bots.aggression` | 0.35 | the seeded dice for "this bot presses rivals' flanks in corners" (§9); never drives into an open edge |
| `bots.cornerCurvature` | 1.5 m⁻¹ | how tight the corner ahead must be for the flank bias to apply |
| `bots.stuckTime` / `bots.offFrameStuckTime` / `bots.reverseTime` | 0.9 s / 0.4 s / 0.55 s | pinned at a standstill this long and the bot reverses out rather than grinding a prop forever — faster once it is already off frame, since a parked bot cannot ease itself back (§9). The "at a standstill" speed is 0.15 m/s *of the heat's pace*, so a 10 % heat does not have every bot convinced it is stuck (§12) |
| `bots.lapTarget` | 15 s | tuning target — the pace the §14 bot block is set to hit |

**Not in `config.ts`**, on purpose: the render layer's art settings — the kerb band and chevron spacing
(`render/kerbMesh.ts`), the scrub-mark and puff pools (`render/fx.ts`), the position-chip and off-frame-arrow sizes
(`render/carMesh.ts`, `render/frameMarkers.ts`). They change how the desk looks, never how a car behaves, so they are
not part of the tuning surface.

## 15. Milestones (each one is playable)

| # | Milestone | Done when | Status |
|---|---|---|---|
| **M0** | Scaffold | Vite + TS + Three.js, desk plane, fixed 3/4 ortho camera, 60 fps, resize contract in place | ✅ verified |
| **M1** | One drivable car | Keyboard A drives with momentum, slides visibly, stays on the desk; telemetry overlay | ✅ verified |
| **M2** | Two keyboard players + leader camera | WASD vs arrows, camera follows the progress leader with back bias and hysteresis | ✅ verified — delivered early: centreline, arc-length progress, standings with gaps, and the out-of-view timer (no elimination yet) all run in M2 |
| **M3** | Track logic | 4 checkpoints, checkpoint-gated laps, race length (laps × time cap), standings with time gaps | ✅ verified — 4 gates on straight road, clamped flush to the desk edge; 41 unit tests; 4-lap heats finish in ~30 s in the auto demo and a keyboard-driven car clears all four gates per lap (`tools/keysim-harness.js`) |
| **M4** | Map props | Book ramps + jumps, ruler bridge, pen rails, eraser bumps, ink spill, solid obstacles — and the interior work that lengthens the lap from 9.7 m towards 15.5 m (§7.1) | ✅ verified — lap now **13.21 m** (four-lane serpentine, sharpest corner 2.94 m⁻¹), 69 unit tests, and a driven 4-lap heat on the furnished desk finishes in 36.2 s with 0 desk contacts, 0 prop hits and 8 jumps (`tools/heat-report.ts`). The polish pass is in too: kerb chevrons outside the tight corners, prop outlines and drag wear, car position chips, the standings' gate chip strip, scrub marks and puffs, off-frame arrows and the out-of-view vignette (§10, §12). Shortcuts exist as the two §7.3 lines rather than as extra roads — see §7.2 |
| **M5** | Combat + elimination | Car↔car shoving with shove bonus, teeter/fall-off-table, out-of-view grace + arrows, catch-up assist, elimination in standings | ✅ verified — 123 unit tests, and `tools/combat-report.ts` measures each rule: shove at 1.8 m/s exits the victim at 1.94 m/s with the pusher following at 0.59 m/s (bonus on the shoved car only), 1.0 m/s is a plain bounce, 0.2 m/s separates without stunning; an edge shove eliminates 0.42 s after contact (`FELL OFF TABLE`, wreck snapped to the floor); an off-frame car is eliminated at the 3 s grace and the field freeze runs 0.3 s; assist engages at the 0.55 m gap and caps at +15 % top speed. A 4-lap bot heat on the lethal desk finishes 2/2 with 0 falls and 0 off-screen outs (`tools/heat-report.ts`). Off-frame arrows were already in from M4; assist chip and slipstream streak in the HUD/render |
| **M6** | Game modes | Gamepad slots + hot-plug, bot slots, setup/pause/results screens, countdown, lap + desk-mode options, race-end rules and time cap | ✅ verified — 154 unit tests; `setup → countdown → racing → results` runs in the app state machine with fixed 4 slots (slot = car id; default P1 WASD + P2 arrows + two bot-filled; press-a-button pad claims open during setup and countdown, closed at GO; a pad dropped mid-heat swaps its slot to a bot, `pad lost → bot`); `tools/modes-report.ts` measures the modes: flat out, LETHAL eats 3 of 4 cars off the hairpins in 8.1 s and ends the heat by walkover, SAFE rescues 420 times with 0 falls and runs to the 120 s cap; a 12-lap heat scores all four `DNF (time)`; the last runner is declared winner the moment the field collapses to one car (25.0 s), while after a finish the remaining runners keep racing for their own positions; a clean 4-bot heat is identical in both modes — 4 finished in 41.9 s, 0 falls, 0 off-screen outs — and a per-mode ten-minute soak (5 heats × 2 modes) ends 0 falls / 0 rescues: the bots hold their line, the rescue rule exists for human mistakes |
| **M7** | Feel pass | Audio, blob shadows, particles, liveries/markers, full tuning pass, 4-player stress test, perf pass | ✅ verified — 184 unit tests; **audio + render polish**: §11 cue set live in Chromium, `state.events` record unit-tested. **Tuning pass** (`tools/tuning-report.ts`): the pace dial now scales the heat's *clocks* as well as the car — out-of-view drain/recovery tick at `speedScale ×`, the field freeze spans `pauseOnEvent / speedScale`, and `race.timeCap / speedScale` bounds the heat, so the lap goal stays reachable at every dial (the HUD prints the heat's own cap). 12 pace × lap cells at 4 bots finish 4/4 with 0 falls and 0 off-screen outs: 100 % × 4 laps 41.5 s / 10.09 s best lap, 50 % × 4 laps 67.6 s / 16.42 s, 25 % 128.6 s, 10 % 297.3 s. `bots.aimClearProx` 0.45 / `bots.aimClearSpeed` 0.6 keep the bot's aim off blocking stationery at walking pace only, and the §9 stuck reverse is steered back onto the lane the bot came from and escalates on repeats. Full-pace measurements are bit-identical: `heat-report` 36.87 s / 8 jumps / 1 car hit, `modes-report` 41.87 s / 4 finished / 0 falls / 0 off-screen outs on both desks. **4-player stress pass** (`tools/stress-report.ts`, `tests/stress.test.ts`): four human-simulator drivers (flat out, a 0.5-1.5 s mistake every 5-12 s) under the live rig at 16:9 / 4:3 / 21:9 on both desks - at the 50 % dial shipped at the time, 57.0 s, 4/4 finished, 0 falls, 0 off-screen outs, 0 % of frames with nobody on frame, 0 % with the lead car off frame, worst out-of-view clock 0.37 s of the 3 s budget; clamped aspects cost framing not cars (4:3 puts 6 % of one car's race off frame, 21:9 none). The 60 s soak guard holds: no live car overlaps blocking stationery, car-car shoving separates within a step, no non-finite state, ≤ 1 elimination reason per car. **Perf pass** (`tools/perf-report.ts`): one 60 Hz frame at the widest line-up (4 drivers + rig + 2 `stepSim` substeps) costs **0.050 ms of the 16.67 ms budget**; a 4-car 4-lap heat simulates 67.9 s of race in 0.16 s of wall time (~420× real time); `stepSim`'s per-step snapshots are reused scratch, holding heap growth to 0.17 MB across 12 000 4-car frames with `--expose-gc`; in Chromium `__desk.loop()` reports `rafHz` 165 / `renderSkip` 3 / `presentedFps` 55 (the §8.1 cap on a 165 Hz display) with 73 draw calls and 3 604 triangles per presented frame |
| **M8** | Dynamic props | Loose pens/pencils as `roller`s, the ruler seesaw, the paper aeroplane as `debris`, and fast cars mounting a pen rail (§8.7, §8.5) | ✅ verified — 195 unit tests; `tools/dynamic-report.ts` measures the line-up in real heats and directly: a 1.6 m/s car hitting a loose pen exits at 1.49 m/s with the pen away at 0.46 m/s spinning at 104 rad/s, rolling 0.30 s, off the desk 0.43 s later and back at its authored spot 5.01 s after that; the seesaw tips to 1.70° in a 25 % heat and returns flat; the plane and the pencil pile are flung (4.4 m and 1.77 m of travel in a 4-lap heat) with 0 prop hits, because neither blocks the road, and a flung plane's tumble peaks at 6.0 rad/s in that heat and drags out within about a second rather than winding up. 10 unit guards in `tests/dynamicProps.test.ts` cover the hit, the roll, the fall and respawn, the mount and the clip, the seesaw tilt as a height, the fling, the tumble, determinism, and that a line-up with no dynamic props costs nothing. Full-pace measurements still hold: `heat-report` 36.87 s bare / 36.94 s furnished, `modes-report` 41.87 s / 4 finished / 0 falls / 0 off-screen outs, `tuning-report` 100 % × 4 laps 41.5 s / 10.09 s best lap |

## 16. Verification

- **Unit tests** (Vitest) on pure sim: 19 files, 195 tests — `car`, `track`, `props`, `dynamicProps`, `visibility`, `racing`,
  `kerbs`, `collision`, `fall`, `assist`, `camera`, `countdown`, `safeDesk`, `bots`, `gamepad`, `slots`, `pace`, `stress`,
  `events`. Arc-length
  progress monotonicity; checkpoint/lap counting including reversed traversal and cut laps, and which gate a skipped lap
  actually missed (`car.missedGates`); SAT collision separation
  (no overlaps after resolution); out-of-view timer drain/recover/pause; **stationery line-up guards** (every blocking
  prop keeps a car's width clear of the centreline, stands fully on the desk, out of every gate line, grid empty);
  **surface grip** (desk 1.0 / notebook 1.15 / ruler 1.25 / ink 0.45, and the same corner attempt on ink turns 25 % less
  of its velocity); **ramp launch height vs speed** and side-on non-launch; **hit vs scrape against props**, rail kick
  vs wall stop, airborne clearance over a solid, and a full 4-lap furnished heat finishing clean; **kerb placement**
  (every chevron outside the corner it kerbs, clear of every lane, clear of every prop, inside the desk);
  **car↔car combat** (head-on squeeze resolves head-on, shove bonus only above `collision.shoveSpeed` and only on the
  shoved car, leaned-on rivals separated but unstunned, fallen and gone cars take no part); **the support test and
  falls** (6 samples, teeter at 1–2 with half grip, tipped by one hard contact or outward motion, gravity-only fall with
  tumble, elimination at `fall.eliminateY` with the wreck snapped to the floor, jumps past an edge land on nothing);
  **out-of-view elimination** (grace expiry with reason `offscreen`, recovery in time keeps a car racing, finished cars
  immune, the field freeze after an out); **catch-up assist** (trigger 0.55 m / hold 0.45–0.55 m / release bands, ramp
  in 0.4 s out 0.6 s, +15 % speed cap, steering authority provably untouched, leader and bots never assisted);
**the camera rig** (pack centroid averages live cars only and ignores finished cars and wrecks, airborne cars do not
shift the frame, the frame footprint is `w × h / sin(pitch)` and fits the desk at every aspect the contract allows, the
shipped config runs with the desk-edge limit **off** so the frame follows the pack past a desk edge, while the optional limit pulls
a target back so no side of the frame is void when `camera.frameOnDesk` is on, the grid pack stays inside the frame and the grid aim sits exactly on the pack centrepoint even though that shows void beside
the desk, the rig eases rather
than teleports, **the frame never sits in the gap between a too-wide pack** (a 2.7 m split still holds a car, the aim holds a pack
that fits the frame at its anchor, and it commits to one side of a pack it cannot hold instead of flickering), **the lead car is always on frame**
(three trailers clustered against one leader still hold the leader; a framing that holds the lead *and* a trailer beats one that centres the lead
alone and lands nearer the two cars' midpoint than the lead; the rig urges back to a lead it has lost; and the lead is still held with the desk-edge
limit on), and
`camera.mode 'leader'` still reproduces the M5 rule); **the countdown window** (`3…2…1…GO` in order, the hand-over to racing,
reset for the next heat); **SAFE DESK rescues** (a hard crossing rescues and costs speed + grip without any stun, a slow lean on
an edge is a clamp with no penalty, an airborne overshoot is dragged back over the desk — landing at desk height with the full
cost, still flying if it is high — off-screen elimination runs identically in SAFE mode, and a 60 s 4-bot safe soak eliminates
nobody); **bots** (a full 4-lap heat on the furnished lethal desk finishes with 0 falls and no bot outed by the camera, pace
never exceeds the cap, a bot passes a stopped rival with **0 contacts**, and the anti-edge intent brakes and turns inward instead
of accelerating into an open edge; bots are never assisted); **the pace dial** (it defaults to 1 so a plain heat is the §14 car, clamps to
`[car.paceMin, 1]`, scales top speed / throttle / braking / reverse together at the shipped 40 % dial, still respects the assist's +15 % of *that*
ceiling, a bot heat at the default 40 % never exceeds 0.80 m/s while still driving, and the 10 % floor still drives a full lap with 0 falls);
**gamepad reads and hot-plug** (standard mapping plus the `A`/`B`/D-pad
fallbacks and the steer deadzone, press-a-button claims the lowest open slot, a pad joining while claims are closed stays inert, a
dropped pad is reported lost); **the M6 line-up** (four defaults, the keyboard conflict guard, and a pad claim that never steals a
keyboard half).
- **Determinism test**: same seed + same scripted intents → identical final state after 15 s.
- **Sim lab** (`npm run lab -- tools/<name>.ts`, `tools/lab-loader.mjs`): TypeScript harnesses that drive the *real*
  sim from Node, so map and physics decisions are made on measurements instead of in the browser —
  `heat-report.ts` (bare vs furnished heat, with combat counters), `combat-report.ts` (the M5 rules measured: shove,
  edge shove, grace expiry, assist ramps and effect, a whole bot heat on the lethal desk), `layout-check.ts` (props vs lane, gate lines, grid), `lanes-report.ts`
  (the lap as an arc map), `kerb-report.ts` (where the chevron kerbs land, and why a candidate was skipped),
  `circuit-lab.ts` (a candidate circuit before it is committed), `debug-drive.ts` (one car,
  contacts and falls named), `camera-report.ts` (where the frame sits over a heat, per camera mode: desk coverage, worst void,
  target range, per-car time on frame), `modes-report.ts` (the M6 modes measured: a clean 4-bot heat and a flat-out stress heat on
  each desk mode, the time cap, the walkover, and a five-heat-per-mode soak).
- **Delivered with M5/M6 and covered**: the catch-up assist activation band and the support test at desk edges
  (`tests/assist.test.ts`, `tests/fall.test.ts`); the safe-desk rescue holding every car on the desk over a 10-minute
  lethal-vs-safe soak (`tools/modes-report.ts`: 0 falls on either mode over five bot heats per desk, while the flat-out bench
  falls 3 of 4 cars on lethal in 8.1 s against 420 rescues with 0 falls on safe) and `tests/safeDesk.test.ts`.
- **Keyboard harness** (`tools/keysim-harness.js`, dev builds): steers a car with synthetic keydown/keyup events —
  the real `KeyboardHalf` path, not the bot driver — and records per-frame gate/lap state, so checkpoint placement is
  checked against a car driven on a normal line. A car that only the bot could score is a bug.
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
| Off-screen elimination favours whoever leads | Intended, and now explicit in the camera rule: the frame is never aimed at a framing that leaves the lead car out (§5.2). The trailer side is protected against the other half of the same risk — the car-count term still outranks the centring term, so the lead is on frame rather than in the middle of it. Tracked by elimination-reason telemetry (`offscreen` vs `fell`) and `tools/camera-report.ts`, which reports the lead car's off-frame time and each car's share of its live time on frame |
| Camera pivot changes could unfairly out trailing cars | Hysteresis + ground-projected target + 0.3 s global timer freeze |
| 3/4 view hides cars behind props | Marker billboards always on top; props authored ≤ 0.14 m tall in racing sectors |
| Gamepad quirks (mapping names differ across browsers, polling needs interaction) | Standard-mapping fallback + D-pad/`A`/`B` digital fallback + explicit press-a-button attach flow; tested on Chrome/Firefox/Edge/Safari |
| Custom physics drift is hard to tune | Fixed timestep + seeded sim + pure functions + unit tests + a debug overlay exposing `vLong/vLat/slide/oov/progress` |
| The desk is too small for the §7.1 lap length (measured in M2: 9.67 m, and drivability caps a hairpin-free loop near 10 m) | Race length is a product of laps, not lap distance: `laps.default` is a switch (§14). **M4 result:** doubling back through 180° hairpins took the lap to **13.21 m** at a sharpest curvature of 2.94 m⁻¹, still inside what the car can take at 1.49 m/s. The remaining ~2 m did not come from a shortcut road, because there is no room for one between lanes that run in opposite directions (§7.2); if playtests want a longer lap, raise `race.laps` rather than sharpen corners past ~4.5 m⁻¹ |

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
| Shortcuts | **Both**: book-bridge jump + pen rail chute — built as the two fastest lines through lane 3, not as extra roads (§7.2) |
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
8. Shortcuts as **roads**: the serpentine leaves only a 0.26–0.5 m interior band between lanes that run in opposite
   directions (§7.2), so both shortcuts are lines. Widening the lane gap from 0.68 m to ~0.78 m would make hairpin B
   r 0.39 and free enough room for a real branch road — worth doing if playtests show nobody commits to the jump, but
   it changes the committed map, the gate positions and every prop placement with it.





