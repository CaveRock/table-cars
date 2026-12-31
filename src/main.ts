import { CFG } from './config';
import { createInputBus, M2_SLOTS } from './input/slots';
import { applyCamera, CameraRig } from './render/cameraRig';
import { createCarVisual, updateCarVisual, type CarVisual } from './render/carMesh';
import { createStage } from './render/renderer';
import { createWorld } from './render/scene';
import { followTrackIntent } from './sim/driverAssist';
import { bestByProgress, gapToLeader, leaderOf, standingsOf, timeGapToLeader } from './sim/elimination';
import { createSim, lapFraction, lapOf, stepSim, type SimState } from './sim/state';
import type { CarState } from './sim/types';
import { Hud, type RaceResultRow, type StandingRow, type Telemetry } from './ui/hud';

const GAME_TITLE = 'Desk Machines';
const MILESTONE = 'M3 — checkpoints · laps · time gaps';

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
 */
let sim: SimState = createSim(CAR_COUNT, 1337);
const world = createWorld(sim.track);
const visuals: CarVisual[] = sim.cars.map((car) => {
  const visual = createCarVisual(CFG.players.colours[car.id] ?? 0xe0413a);
  world.scene.add(visual.group, visual.shadow);
  return visual;
});

let paused = false;
let showTelemetry = true;
let raceAnnounced = false;

function cssColour(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}

function resetRace(): void {
  sim = createSim(CAR_COUNT, 1337);
  rig.resetToPack(sim.cars);
  raceAnnounced = false;
  hud.clearRaceOver();
}

/** §6.2: what the results line says about a car that is no longer running. */
function outNote(car: SimState['cars'][number]): string {
  if (car.walkover) return 'walkover — last one running';
  if (car.outReason === 'dnf') return 'DNF (time cap)';
  if (car.outReason === 'fell') return 'flew off the table';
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

let last = performance.now();
let accumulator = 0;
let fps = 60;
let hudClock = 0;
let lastSteps = 0;

function frame(now: number): void {
  const raw = Math.min(0.25, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(raw, 1e-4) - fps) * 0.08;

  // the out-of-view rule needs the camera the sim is currently presenting (§5.3)
  const cameraFrame = {
    targetX: rig.current().x,
    targetZ: rig.current().z,
    w: stage.frame.w,
    h: stage.frame.h,
  };

  // fixed-timestep simulation with a spiral guard (§8.1)
  let steps = 0;
  if (!paused) {
    accumulator += raw;
    while (accumulator >= CFG.physics.dt && steps < CFG.physics.maxStepsPerFrame) {
      const intents = AUTO_DEMO
        ? new Map(
            sim.cars.map((car, i) => [
              car.id,
              followTrackIntent(car, sim.track, { speedScale: DEMO_SPEED_SCALE[i] ?? 0.9 }),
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

  for (let i = 0; i < sim.cars.length; i++) {
    const car = sim.cars[i];
    const visual = visuals[i];
    if (car && visual) updateCarVisual(visual, car);
  }

  // the camera follows the leader (§5.2); with no live car it frames