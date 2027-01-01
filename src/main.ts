import { CFG } from './config';
import { createInputBus, M2_SLOTS } from './input/slots';
import { applyCamera, CameraRig, packOf } from './render/cameraRig';
import { createCarVisual, updateCarVisual, type CarVisual } from './render/carMesh';
import { createDeskFx } from './render/fx';
import { createFrameMarkers } from './render/frameMarkers';
import { createStage } from './render/renderer';
import { createWorld } from './render/scene';
import { frameKeepScale, followTrackIntent } from './sim/driverAssist';
import { bestByProgress, gapToLeader, leaderOf, standingsOf, timeGapToLeader } from './sim/elimination';
import { createSim, lapFraction, lapOf, stepSim, type SimState } from './sim/state';
import type { CarState } from './sim/types';
import { Hud, type RaceResultRow, type StandingRow, ordinal } from './ui/hud';

const GAME_TITLE = 'Desk Machines';
const MILESTONE = 'M5 — shoving · falls · out-of-view · assist';

const canvas = document.getElementById('stage');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#stage canvas not found');

const stage = createStage(canvas);
const rig = new CameraRig();
const hud = new Hud();

/** `?autodemo=1` drives both cars from the centreline so the race can be watched without hands on keys. */
const AUTO_DEMO = new URLSearchParams(window.location.search).has('autodemo');
/** Pace spread for the auto demo: enough to show gaps and the off-frame bar, not enough to run away by lap 1. */
const DEMO_SPEED_SCALE = [1.0, 0.96, 0.98, 0.94];

const bus = createInputBus(M2_SLOTS);
const CAR_COUNT = M2_SLOTS.length;

/**
 * The circuit geometry is static, so the desk diorama and the taped lane are built once from the first sim;
 * restarting the race re-creates the same track and the drawn tape stays correct.
 *
 * `car.human` is the assist eligibility flag (§5.5): the two keyboard slots are humans; the auto demo's cars
 * are bot-driven, so they get the driver layer's frame-keeping instead of the assist (§9).
 */
let sim: SimState = newSim();
const world = createWorld(sim.track, sim.props);
const fx = createDeskFx();
const markers = createFrameMarkers();
world.scene.add(fx.group, markers.group);
const visuals: CarVisual[] = sim.cars.map((car) => {
  const visual = createCarVisual(CFG.players.colours[car.id] ?? 0xe0413a);
  world.scene.add(visual.group, visual.shadow, visual.marker);
  return visual;
});

let paused = false;
let showTelemetry = true;
let raceAnnounced = false;

function cssColour(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}

/** Telemetry prints a heading a human can read, not a radian accumulator that has been wound up several times. */
function headingDegrees(heading: number): number {
  const deg = (heading * 180) / Math.PI;
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

function newSim(): SimState {
  const next = createSim(CAR_COUNT, 1337);
  for (const car of next.cars) car.human = !AUTO_DEMO;
  return next;
}

function resetRace(): void {
  sim = newSim();
  rig.resetToPack(sim.cars);
  fx.reset();
  raceAnnounced = false;
  hud.clearRaceOver();
}

/** §6.2: what the results line says about a car that is no longer running. */
function outNote(car: CarState): string {
  if (car.walkover) return 'walkover — last one running';
  if (car.outReason === 'dnf') return 'DNF (time cap)';
  if (car.outReason === 'fell') return 'fell off table';
  if (car.outReason === 'offscreen') return 'out of view';
  return 'retired';
}

function raceResultRows(): RaceResultRow[] {
  const winner = sim.cars.find((car) => car.id === sim.winnerId);
  const winnerTime = winner?.finishedAt ?? sim.time;
  return standingsOf(sim).map((car, index) => {
    const scoredAt = car.finishedAt ?? car.outAt ?? sim.time;
    return {
      position: index + 1,
      label: bus.slots[car.id]?.label ?? `P${car.id + 1}`,
      colour: cssColour(CFG.players.colours[car.id] ?? 0xffffff),
      laps: car.laps,
      lapTarget: sim.lapTarget,
      time: scoredAt,
      // a car that was eliminated never finished, so it gets no time gap to the winner
      gap: car.state === 'finished' ? Math.max(0, scoredAt - winnerTime) : 0,
      note:
        car.state === 'finished'
          ? `best lap ${car.bestLap > 0 ? `${car.bestLap.toFixed(1)}s` : '—'}`
          : outNote(car),
    };
  });
}

function headlineForRaceOver(): string {
  const winner = sim.cars.find((car) => car.id === sim.winnerId);
  if (!winner) return 'NO WINNER';
  const label = bus.slots[winner.id]?.label ?? `P${winner.id + 1}`;
  return `${label} WINS`;
}

function setPaused(next: boolean, reason?: string): void {
  paused = next;
  hud.setPaused(paused, reason);
}

/** §5.1: resizing mid-race pauses the race, because the frame contract is what makes off-screen fair.
 * The first moments after boot are ignored so the browser's own layout events do not start the race paused. */
const BOOT_SETTLE_MS = 1500;
const bootAt = performance.now();

function handleResize(): void {
  const previous = stage.frame;
  const frame = stage.resize(window.innerWidth, window.innerHeight);
  hud.setMode(frame);
  const frameChanged = Math.abs(frame.w - previous.w) > 0.01 || Math.abs(frame.h - previous.h) > 0.01;
  const underway = performance.now() - bootAt > BOOT_SETTLE_MS;
  if (frameChanged && underway && !paused) setPaused(true, 'window resized');
}

window.addEventListener('resize', handleResize);
window.addEventListener('blur', () => setPaused(true, 'focus lost'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPaused(true, 'tab hidden');
});

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    event.preventDefault();
    setPaused(!paused);
  } else if (event.code === 'KeyH') {
    showTelemetry = !showTelemetry;
    hud.setTelemetry(showTelemetry);
  } else if (event.code === 'KeyR') {
    resetRace();
  }
});

hud.setTitle(GAME_TITLE, MILESTONE);
hud.setHelp(
  AUTO_DEMO
    ? 'auto demo   R restart   Esc pause'
    : 'P1  W A S D        P2  arrow keys\nH telemetry   R restart   Esc pause',
);
hud.setMode(stage.resize(window.innerWidth, window.innerHeight));
hud.setSlotLabels(bus.slots.map((slot) => slot.label));
rig.resetToPack(sim.cars);

/**
 * Dev-only handle for automated checks: a harness can read the live sim while steering that car with synthetic
 * keyboard events, which is how the key-driven checkpoint/lap path gets verified without a human at the desk.
 * Production builds drop it.
 */
declare global {
  interface Window {
    __desk?: {
      readonly sim: SimState;
      park(x: number, z: number, headingDeg: number): void;
      /** where the frame is sitting right now, and where the cars' average centrepoint is */
      camera(): { targetX: number; targetZ: number; packX: number; packZ: number; w: number; h: number };
      /** the loop's measured rates: RAF tick rate, presented frame rate, and the render skip the cap chose (§8.1) */
      loop(): { rafHz: number; presentedFps: number; renderSkip: number };
    };
  }
}

if (import.meta.env.DEV) {
  window.__desk = {
    get sim(): SimState {
      return sim;
    },
    /**
     * Screenshot aid: park every car on one spot and snap the camera there. Without the snap, a camera that is
     * still catching up from wherever the race left off photographs a different part of the desk than the one
     * being inspected.
     */
    park(x: number, z: number, headingDeg: number): void {
      const heading = (headingDeg * Math.PI) / 180;
      for (const car of sim.cars) {
        car.pos.x = x;
        car.pos.z = z;
        car.heading = heading;
        car.vx = 0;
        car.vz = 0;
        car.speed = 0;
      }
      const fwd = { x: Math.sin(heading), z: -Math.cos(heading) };
      rig.reset(x - fwd.x * CFG.camera.backBias, z - fwd.z * CFG.camera.backBias);
    },
    /** Framing read-out: is the frame sitting on the pack, or has it drifted off to one side? */
    camera() {
      const target = rig.current();
      const pack = packOf(sim.cars);
      return {
        targetX: target.x,
        targetZ: target.z,
        packX: pack?.x ?? Number.NaN,
        packZ: pack?.z ?? Number.NaN,
        w: stage.frame.w,
        h: stage.frame.h,
      };
    },
    /** Loop read-out: is the cap skipping draws, and at what measured RAF rate (§8.1)? */
    loop() {
      return {
        rafHz: +rafHz.toFixed(1),
        presentedFps: +presentedFps.toFixed(1),
        renderSkip: renderSkip(),
      };
    },
  };
}

let last = performance.now();
let accumulator = 0;
let hudClock = 0;
let lastSteps = 0;

/**
 * Presentation cap (§8.1): everything above — the fixed-timestep sim, input smoothing, the camera follow and the
 * out-of-view rule that reads it — ticks on every RAF frame. Only `renderer.render` is gated, on every
 * ⌈RAF rate ÷ `render.maxFps`⌉-th frame, so the presented frame rate is capped at 60 without the sim rate (and
 * with it the fairness of the elimination clock, §5.3) ever depending on the monitor's refresh.
 * `rafHz` is the smoothed RAF tick rate, which is the display's refresh while the tab is visible; it is clamped so
 * a GC hitch or a tab-return is not mistaken for a 20 Hz monitor.
 */
let rafHz = 60;
let presentedFps = 60;
let renderTick = 0;
let lastPresent = performance.now();

/**
 * The skip count needs a little slack below the exact division: a 60 Hz display routinely measures a hair above
 * 60 (frame pacing jitter, hitch clamps), and `ceil(60.01 / 60) = 2` would halve it to 30 fps. The slack is far
 * smaller than the distance to the next whole division, so 144/165 Hz still land on 3 ticks (48/55 fps).
 */
function renderSkip(): number {
  return Math.max(1, Math.ceil(rafHz / CFG.render.maxFps - 0.05));
}

function frame(now: number): void {
  const raw = Math.min(0.25, (now - last) / 1000);
  last = now;
  rafHz += (Math.min(Math.max(1 / Math.max(raw, 1e-4), 20), 400) - rafHz) * 0.08;

  // the out-of-view rule needs the camera the sim is currently presenting (§5.3)
  const cameraFrame = {
    targetX: rig.current().x,
    targetZ: rig.current().z,
    w: stage.frame.w,
    h: stage.frame.h,
  };

  // fixed-timestep simulation with a spiral guard (§8.1); a decided heat stops stepping until R restarts it (§6.2)
  let steps = 0;
  if (!paused && !sim.raceOver) {
    accumulator += raw;
    // the demo bots keep themselves on frame (§9) against the car the camera is actually following
    const cameraLeader = leaderOf(sim);
    while (accumulator >= CFG.physics.dt && steps < CFG.physics.maxStepsPerFrame) {
      const intents = AUTO_DEMO
        ? new Map(
            sim.cars.map((car, i) => [
              car.id,
              followTrackIntent(car, sim.track, {
                speedScale: frameKeepScale(car, cameraLeader, DEMO_SPEED_SCALE[i] ?? 0.9),
              }),
            ]),
          )
        : bus.pollAll(CFG.physics.dt);
      stepSim(sim, intents, CFG.physics.dt, cameraFrame);
      accumulator -= CFG.physics.dt;
      steps++;
    }
    if (steps >= CFG.physics.maxStepsPerFrame) accumulator = 0;
  }
  lastSteps = steps;

  const standings = standingsOf(sim);
  const rankById = new Map(standings.map((car, index) => [car.id, index + 1]));
  for (let i = 0; i < sim.cars.length; i++) {
    const car = sim.cars[i];
    const visual = visuals[i];
    if (!car || !visual) continue;
    // the chip above a car carries its standings position, so the standings have to be known here too (§10)
    updateCarVisual(visual, car, CFG.players.colours[car.id] ?? 0xe0413a, rankById.get(car.id) ?? 1);
  }
  // marks and puffs age with real time, and freeze with the race
  fx.update(sim.cars, paused ? 0 : raw);

  // the frame is held on the pack centroid (§5.2); the hysteresis leader still drives the gaps, the assist and the bots
  const leader = leaderOf(sim);
  const target = rig.update(sim.cars, leader, stage.frame, raw);
  applyCamera(stage.camera, stage.frame, target);
  // off-frame arrows are pinned to the frame the player is looking at, so they have to be placed after the camera moves
  markers.update(sim.cars, stage.camera, paused ? 0 : raw);
  // present on the capped cadence (§8.1): the canvas keeps showing the last presented frame between draws
  renderTick++;
  if (renderTick >= renderSkip()) {
    renderTick = 0;
    stage.renderer.render(world.scene, stage.camera);
    presentedFps += (1 / Math.max((now - lastPresent) / 1000, 1e-4) - presentedFps) * 0.1;
    lastPresent = now;
  }

  hudClock += raw;
  if (hudClock >= 0.05) {
    hudClock = 0;
    const raceLeader = bestByProgress(sim.cars);
    hud.setStandings(standingsOf(sim).map((car, index): StandingRow => {
      const slot = bus.slots[car.id];
      return {
        position: index + 1,
        label: slot?.label ?? `P${car.id + 1}`,
        colour: cssColour(CFG.players.colours[car.id] ?? 0xffffff),
        lap: lapOf(car, sim.lapTarget),
        lapTarget: sim.lapTarget,
        lapFraction: lapFraction(car, sim.track),
        // gaps are measured against the top of the standings; the camera follows the hysteresis leader (§5.2)
        gap: gapToLeader(car, raceLeader),
        secondsGap: timeGapToLeader(car, raceLeader),
        isLeader: raceLeader?.id === car.id,
        status: car.state,
        statusText:
          car.state === 'finished'
            ? `FINISHED ${ordinal(car.finishPosition ?? index + 1)}`
            : car.state === 'out'
              ? `OUT · ${outNote(car)}`
              : '',
        missedGate: car.missedGateUntil > sim.time,
        wrongWay: car.wrongWayUntil > sim.time,
        nextGate: car.nextGate,
        gatesTotal: sim.track.gates.length - 1,
        missedGates: car.missedGates,
        onScreen: car.onScreen,
        oov: car.oov,
        outOfViewWarning: !car.onScreen && car.oov >= CFG.visibility.warnAt,
        // §5.5: the assist is a stated, legible boost, so the standings tag it in the car's colour
        assist: car.assist > 0.05,
      };
    }));

    // §5.4: the frame goes red at the edges while a live car is off it and its out-of-view clock runs
    const worstOov = sim.cars.reduce(
      (worst, car) => (car.state === 'live' && !car.onScreen ? Math.max(worst, car.oov) : worst),
      0,
    );
    hud.setOutOfView((worstOov / CFG.visibility.grace) * 0.8);
    if (showTelemetry) {
      const telemetryCar = leader ?? raceLeader ?? sim.cars[0];
      hud.updateTelemetry({
        fps: presentedFps, // what actually reaches the screen; the sim keeps ticking at the RAF/fixed-step rate (§8.1)
        simSteps: lastSteps,
        time: sim.time,
        speed: telemetryCar?.speed ?? 0,
        vLong: telemetryCar?.vLong ?? 0,
        vLat: telemetryCar?.vLat ?? 0,
        sliding: telemetryCar?.sliding ?? 0,
        headingDeg: headingDegrees(telemetryCar?.heading ?? 0),
        x: telemetryCar?.pos.x ?? 0,
        z: telemetryCar?.pos.z ?? 0,
        contacts: sim.contacts,
        leaderChanges: sim.leaderChanges,
        trackLength: sim.track.length,
        lap: lapOf(telemetryCar, sim.lapTarget),
        lapTarget: sim.lapTarget,
        gatesCleared: telemetryCar?.nextGate ?? 0,
        gatesTotal: sim.track.gates.length - 1,
        lapClean: telemetryCar?.lapClean ?? true,
        bestLap: telemetryCar?.bestLap ?? 0,
        surface: telemetryCar?.surfaceId ?? 'desk',
        height: (telemetryCar?.y ?? 0) - CFG.desk.topY,
        airborne: telemetryCar ? !telemetryCar.grounded : false,
        teetering: telemetryCar?.teetering ?? false,
        propHits: sim.propHits,
        carHits: sim.carHits,
        falls: sim.fellOff,
        airJumps: sim.airJumps,
      });
    }
  }

  // §6.2: once the heat is decided the sim stops stepping and the result stands until R
  if (sim.raceOver && !raceAnnounced) {
    raceAnnounced = true;
    hud.setRaceOver(raceResultRows(), headlineForRaceOver());
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

