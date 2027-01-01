import { AudioEngine } from './audio/audio';
import { CFG } from './config';
import { GamepadManager } from './input/gamepads';
import { createInputBus, type InputBus, type SlotDefinition } from './input/slots';
import { applyCamera, CameraRig, packOf } from './render/cameraRig';
import { createCarVisual, updateCarVisual, type CarVisual } from './render/carMesh';
import { createDeskFx } from './render/fx';
import { createFrameMarkers } from './render/frameMarkers';
import { updatePropsVisual } from './render/propMesh';
import { createStage } from './render/renderer';
import { createWorld } from './render/scene';
import { botIntent, createBotProfiles, type BotProfile } from './sim/bots';
import type { DeskEdgeMode } from './sim/desk';
import { bestByProgress, gapToLeader, leaderOf, standingsOf, timeGapToLeader } from './sim/elimination';
import { mulberry32 } from './sim/rng';
import { createSim, clampSpeedScale, heatTopSpeed, lapFraction, lapOf, stepSim, type RaceOptions, type SimState } from './sim/state';
import type { CarState, Intent } from './sim/types';
import { Countdown } from './ui/countdown';
import { Hud, ordinal, type RaceResultRow, type StandingRow } from './ui/hud';
import { claimPads, defaultSetupState, SetupScreen, type SetupState } from './ui/setup';

const GAME_TITLE = 'Desk Machines';
const MILESTONE = 'M8 — loose pens · seesaw ruler · paper plane · rail mounts';

/** §3.1: four slots, always. The setup screen decides what drives each one. */
const CAR_COUNT = 4;

type Phase = 'setup' | 'countdown' | 'racing' | 'results';

const canvas = document.getElementById('stage');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#stage canvas not found');

const stage = createStage(canvas);
const rig = new CameraRig();
const hud = new Hud();
const setupEl = document.getElementById('setup');
if (!setupEl) throw new Error('#setup overlay not found');

/** `?autodemo=1` fills every slot with a bot so the race can be watched and screenshotted without hands on keys. */
const AUTO_DEMO = new URLSearchParams(window.location.search).has('autodemo');
/** Pace spread for the auto demo: enough to show gaps and the off-frame bar, not enough to run away by lap 1. */
const DEMO_SPEED_SCALE = [1.0, 0.96, 0.98, 0.94];

/** One pad manager for the page; a heat re-binds it from the setup screen's claims. */
const pads = new GamepadManager();

/** §11 audio: one engine for the page. The AudioContext may only open on a user gesture, so it wakes on the first click or keypress. */
const audio = new AudioEngine();
const unlockAudio = (): void => audio.ensure();
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });

let setupState: SetupState = defaultSetupState();
const setup = new SetupScreen(setupEl, setupState, {
  onStart: (state) => startRace(state),
  connectedPads: () => pads.connectedPads(),
  onOptions: (state) => {
    hud.setMode(
      { laps: state.laps, edgeMode: state.safeDesk ? 'safe' : 'lethal', speedScale: clampSpeedScale(state.speedScale) },
      stage.frame,
    );
    audio.setMuted(!state.sound); // the setup screen's sound chip is the master mute, live while the screen stands (§12)
    audio.setVolume(state.volume);
  },
});

let bus: InputBus | null = null;

let phase: Phase = 'setup';
let paused = false;
let showTelemetry = true;
let raceAnnounced = false;
let heatOptions: RaceOptions = {};
let botDrivers = new Map<number, BotProfile>();

/** The circuit geometry is static, so the desk diorama is built once from the first sim;
 *  restarting a heat re-creates the same track and the drawn tape stays correct (§7.2). */
let sim: SimState = newSim(defaultSetupState().safeDesk ? 'safe' : 'lethal');
const world = createWorld(sim.track, sim.props);
const fx = createDeskFx();
const markers = createFrameMarkers();
world.scene.add(fx.group, markers.group);
const visuals: CarVisual[] = sim.cars.map((car) => {
  const visual = createCarVisual(CFG.players.colours[car.id] ?? 0xe0413a, car.id);
  world.scene.add(visual.group, visual.shadow, visual.marker);
  return visual;
});

function cssColour(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}

/** Telemetry prints a heading a human can read, not a radian accumulator that has been wound up several times. */
function headingDegrees(heading: number): number {
  const deg = (heading * 180) / Math.PI;
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

function newSim(edgeMode: DeskEdgeMode, options: RaceOptions = {}): SimState {
  return createSim(CAR_COUNT, 1337, undefined, { edgeMode, ...options });
}

/**
 * Start a heat from a setup screen state (§2): build the input bus for the chosen line-up, re-create the sim with
 * the chosen laps and desk mode, put a bot driver behind every bot slot, and run the grid countdown.
 * `car.human` (§5.5) follows the line-up: keyboard and pad slots are humans, bot slots are not.
 */
function startRace(state: SetupState, options: RaceOptions = {}, skipCountdown = false): void {
  bus?.dispose();
  pads.dispose(); // a heat starts from the setup screen's claims, not from pads that joined an earlier heat
  pads.openForClaims = true; // a slot still waiting for its pad can claim it until GO (§3.2)

  const lineup: SlotDefinition[] = state.lineup.map((slot) => ({ ...slot }));
  heatOptions = {
    laps: state.laps,
    edgeMode: state.safeDesk ? 'safe' : 'lethal',
    speedScale: clampSpeedScale(state.speedScale),
    ...options,
  };
  sim = newSim(heatOptions.edgeMode ?? 'lethal', heatOptions);
  bus = createInputBus(lineup, pads, {
    bindings: state.padClaims,
    onPadLost: (slot) => {
      // §3.2: a pad dropped mid-race hands its car to a bot for the remainder of the heat
      const profiles = createBotProfiles(4, mulberry32(sim.seed + slot));
      const profile = profiles[slot]!;
      profile.presses = false; // a replacement driver plays it safe
      botDrivers.set(slot, profile);
      sim.cars[slot]!.human = false;
    },
  });

  const profiles = createBotProfiles(4, mulberry32(sim.seed));
  botDrivers = new Map();
  lineup.forEach((slot, index) => {
    const isBot = AUTO_DEMO || slot.source === 'bot';
    sim.cars[index]!.human = !isBot;
    if (isBot) {
      const profile = profiles[index]!;
      if (AUTO_DEMO) profile.speedScale = CFG.bots.paceScale * (DEMO_SPEED_SCALE[index] ?? 0.9);
      botDrivers.set(index, profile);
    }
  });

  raceAnnounced = false;
  paused = false;
  hud.setPaused(false); // the pause panel is a DOM overlay: clearing the flag does not hide it (§13)
  lastCountdownShown = null;
  nextWarnAt = 0;
  audio.setMuted(!state.sound);
  audio.setVolume(state.volume);
  setup.hide(); // the setup screen is a screen, not a chrome: it must not sit over the countdown or the heat (§12)
  hud.clearRaceOver();
  hud.setCountdown(null);
  fx.reset();
  rig.resetToPack(sim.cars);
  hud.setSlotLabels(bus.slots.map((slot) => slot.label));
  hud.setMode(heatOptionsShown(), stage.frame);
  hud.setHelp(
    AUTO_DEMO
      ? 'auto demo   R restart   Esc pause'
      : 'P1  W A S D        P2  arrow keys\nH telemetry   R restart   Esc pause',
  );

  countdown.reset();
  phase = skipCountdown ? 'racing' : 'countdown';
}

function gotoSetup(): void {
  bus?.dispose();
  bus = null;
  pads.dispose();
  pads.openForClaims = false;
  phase = 'setup'; // otherwise the setup screen keeps behaving like the results screen it replaced
  sim = newSim(defaultSetupState().safeDesk ? 'safe' : 'lethal');
  botDrivers = new Map();
  paused = false;
  hud.setPaused(false); // same as in `startRace`: the panel has to be hidden, not just the flag cleared (§13)
  raceAnnounced = true; // the results panel already stood; the setup screen replaces it
  hud.clearRaceOver();
  hud.setCountdown(null);
  hud.setSlotLabels(setupState.lineup.map((slot) => slot.label));
  hud.setMode(heatOptionsShown(), stage.frame);
  hud.setHelp('setup — pick the players and press RACE (or Enter)');
  rig.resetToPack(sim.cars);
  setup.show();
}

function heatOptionsShown(): { laps: number; edgeMode: DeskEdgeMode; speedScale: number } {
  return {
    laps: phase === 'setup' ? setupState.laps : sim.lapTarget,
    edgeMode: phase === 'setup' ? (setupState.safeDesk ? 'safe' : 'lethal') : sim.edgeMode,
    speedScale: phase === 'setup' ? clampSpeedScale(setupState.speedScale) : sim.speedScale,
  };
}

const countdown = new Countdown();
/** countdown cue bookkeeping (§11): which numeral is on screen, and when the out-of-view warning beeps next (sim time) */
let lastCountdownShown: string | null = null;
let nextWarnAt = 0;

/** §6.2: what the results table says about a car that is no longer running. */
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
      label: bus?.slots[car.id]?.label ?? `P${car.id + 1}`,
      colour: cssColour(CFG.players.colours[car.id] ?? 0xffffff),
      laps: car.laps,
      lapTarget: sim.lapTarget,
      time: scoredAt,
      // a car that was eliminated never finished, so it gets no time gap to the winner
      gap: car.state === 'finished' ? Math.max(0, scoredAt - winnerTime) : 0,
      bestLap: car.bestLap,
      note: car.state === 'finished' ? (car.walkover ? 'walkover' : 'finished') : outNote(car),
    };
  });
}

function headlineForRaceOver(): string {
  const winner = sim.cars.find((car) => car.id === sim.winnerId);
  if (!winner) return 'NO WINNER';
  const label = bus?.slots[winner.id]?.label ?? `P${winner.id + 1}`;
  return `${label} WINS`;
}

function setPaused(next: boolean, reason?: string): void {
  if (phase !== 'racing' && !paused) return; // the pause menu belongs to the heat, not the screens (§13)
  paused = next;
  hud.setPaused(paused, reason);
}

hud.wirePauseActions({
  resume: () => setPaused(false),
  restart: () => startRace(setupState),
  quitToSetup: () => gotoSetup(),
});

/** §5.1: resizing mid-race pauses the race, because the frame contract is what makes off-screen fair.
 * The first moments after boot are ignored so the browser's own layout events do not start the race paused. */
const BOOT_SETTLE_MS = 1500;
const bootAt = performance.now();

function handleResize(): void {
  const previous = stage.frame;
  const frame = stage.resize(window.innerWidth, window.innerHeight);
  hud.setMode(heatOptionsShown(), frame);
  const frameChanged = Math.abs(frame.w - previous.w) > 0.01 || Math.abs(frame.h - previous.h) > 0.01;
  const underway = performance.now() - bootAt > BOOT_SETTLE_MS;
  if (frameChanged && underway && phase === 'racing' && !paused) setPaused(true, 'window resized');
}

window.addEventListener('resize', handleResize);
window.addEventListener('blur', () => setPaused(true, 'focus lost'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPaused(true, 'tab hidden');
});

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    event.preventDefault();
    if (phase === 'racing') setPaused(!paused);
  } else if (event.code === 'KeyH') {
    showTelemetry = !showTelemetry;
    hud.setTelemetry(showTelemetry);
  } else if (event.code === 'KeyR') {
    if (phase === 'racing' || phase === 'results') startRace(setupState);
  } else if (event.code === 'Enter' || event.code === 'NumpadEnter') {
    if (phase === 'setup') startRace(setupState);
    else if (phase === 'results') startRace(setupState);
  }
});

hud.setTitle(GAME_TITLE, MILESTONE);
hud.setMode(heatOptionsShown(), stage.resize(window.innerWidth, window.innerHeight));
hud.setSlotLabels(setupState.lineup.map((slot) => slot.label));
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
      readonly phase: Phase;
      /** start a heat without touching the setup screen: keyboard line-up by default, all bots with `bots: true` */
      start(options?: { bots?: boolean; safeDesk?: boolean; laps?: number; speedScale?: number }): void;
      park(x: number, z: number, headingDeg: number): void;
      /** where the frame is sitting right now, and where the cars' average centrepoint is */
      camera(): { targetX: number; targetZ: number; packX: number; packZ: number; w: number; h: number };
      /**
       * the loop's measured rates and the weight of one draw (§8.1, §16): RAF tick rate, presented frame rate, the render skip the
       * cap chose, and what the renderer reported for the last presented frame (draw calls, triangles, live GPU buffers)
       */
      loop(): {
        rafHz: number;
        presentedFps: number;
        renderSkip: number;
        drawCalls: number;
        triangles: number;
        geometries: number;
        textures: number;
        simStepsLastFrame: number;
      };
      /** the audio layer's state: is the context open, and is the master muted? (§11) */
      audio(): { opened: boolean; muted: boolean };
    };
  }
}

if (import.meta.env.DEV) {
  window.__desk = {
    get sim(): SimState {
      return sim;
    },
    get phase(): Phase {
      return phase;
    },
    start(options: { bots?: boolean; safeDesk?: boolean; laps?: number; speedScale?: number } = {}): void {
      const state = defaultSetupState();
      if (options.bots) {
        state.lineup = state.lineup.map((slot, index) => ({
          ...slot,
          source: 'bot' as const,
          label: `P${index + 1} · bot`,
        }));
      }
      state.safeDesk = options.safeDesk ?? false;
      state.laps = options.laps ?? CFG.race.laps;
      state.speedScale = options.speedScale ?? 1;
      startRace(state, {}, true); // harness heats skip the countdown so a measurement starts at t = 0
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
    /**
     * Loop read-out: is the cap skipping draws, and at what measured RAF rate (§8.1)? Plus the weight of what one draw
     * actually costs the GPU (§16 perf pass): `renderer.info` is read straight off the renderer, so the number is what the
     * browser really submitted on the last presented frame, not a count of what the scene contains.
     */
    loop() {
      const info = stage.renderer.info;
      return {
        rafHz: +rafHz.toFixed(1),
        presentedFps: +presentedFps.toFixed(1),
        renderSkip: renderSkip(),
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        simStepsLastFrame: lastSteps,
      };
    },
    /** Audio read-out: did a gesture open the context, and is the master muted (§11)? */
    audio() {
      return { opened: audio.opened, muted: audio.muted };
    },
  };
}

setup.show();
if (AUTO_DEMO) {
  const state = defaultSetupState();
  state.lineup = state.lineup.map((slot, index) => ({
    ...slot,
    source: 'bot' as const,
    label: `P${index + 1} · bot`,
  }));
  startRace(state);
}

let last = performance.now();
let accumulator = 0;
let hudClock = 0;
let lastSteps = 0;
let setupLabelsShown = '';

/**
 * Presentation cap (§8.1). Everything above — the fixed-timestep sim, input smoothing, the camera follow and the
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

  // The camera moves first (§5.3): the frame the sim steps against is the frame being presented, and the rig clamps
  // that frame onto the lead car with `camera.leadHoldMargin` of slack, so the out-of-view clock never sees the lead
  // the camera promised — follow lag cannot spill it over the frame edge.
  const cameraTarget = rig.update(sim.cars, leaderOf(sim), stage.frame, raw);
  applyCamera(stage.camera, stage.frame, cameraTarget);
  const cameraFrame = {
    targetX: cameraTarget.x,
    targetZ: cameraTarget.z,
    w: stage.frame.w,
    h: stage.frame.h,
  };

  if (phase === 'setup') {
    // §3.1: on the setup screen, pressing any button on a pad claims the lowest open slot, live
    if (claimPads(setupState, pads.connectedPads())) {
      setup.refresh();
      hud.setSlotLabels(setupState.lineup.map((slot) => slot.label));
    }
  } else if (phase === 'countdown') {
    countdown.tick(raw);
    const shown = countdown.display;
    hud.setCountdown(shown);
    // §11: three beeps and a brighter GO, fired when the numeral changes
    if (shown !== lastCountdownShown) {
      if (shown === 'GO') audio.go();
      else if (shown !== null) audio.beep();
      lastCountdownShown = shown;
    }
    // the waiting pad slots can still be claimed while the lights count (§3.2: claims close at GO);
    // dt 0 reads the pad manager and its labels without smoothing any key
    bus?.pollAll(0);
    if (countdown.racing) {
      phase = 'racing';
      pads.openForClaims = false; // from GO, a new pad is inert until the next heat (§3.2)
      hud.setCountdown(null);
    }
  } else if (!paused && !sim.raceOver) {
    // fixed-timestep simulation with a spiral guard (§8.1); a decided heat stops stepping until the results screen restarts it (§6.2)
    accumulator += raw;
    // the bots keep themselves on frame (§9) against the car the camera is actually following
    const cameraLeader = leaderOf(sim);
    let steps = 0;
    while (accumulator >= CFG.physics.dt && steps < CFG.physics.maxStepsPerFrame) {
      const intents = bus ? bus.pollAll(CFG.physics.dt) : new Map<number, Intent>();
      for (const [id, profile] of botDrivers) {
        const car = sim.cars[id];
        if (car && car.state === 'live') {
          intents.set(id, botIntent(car, profile, sim.cars, sim.track, cameraLeader, heatTopSpeed(sim), sim.props));
        }
      }
      stepSim(sim, intents, CFG.physics.dt, cameraFrame);
      audio.playEvents(sim.events); // the cues this step produced: hits, jumps, landings, rescues, laps, outs (§11)
      accumulator -= CFG.physics.dt;
      steps++;
    }
    if (steps >= CFG.physics.maxStepsPerFrame) accumulator = 0;
    lastSteps = steps;
  }

  const standings = standingsOf(sim);
  const rankById = new Map(standings.map((car, index) => [car.id, index + 1]));
  for (let i = 0; i < sim.cars.length; i++) {
    const car = sim.cars[i];
    const visual = visuals[i];
    if (!car || !visual) continue;
    // the chip above a car carries its standings position, so the standings have to be known here too (§10)
    updateCarVisual(visual, car, CFG.players.colours[car.id] ?? 0xe0413a, rankById.get(car.id) ?? 1);
  }
  // the loose stationery moves every step, so its drawn pose is rewritten every frame too (§8.7)
  updatePropsVisual(world.props, sim.propMotions);

  // marks and puffs age with real time, and freeze with the race
  fx.update(sim.cars, paused ? 0 : raw);

  // §11: engine pitch and slide noise read the live cars every frame; the engine layer runs through the countdown
  // (cars may rev under the lights, §2) and the heat, and idles silent everywhere else
  const enginesOn = (phase === 'racing' && !paused && !sim.raceOver) || phase === 'countdown';
  audio.updateEngines(sim.cars, enginesOn);
  audio.updateSlide(sim.cars, enginesOn);

  // the frame was already moved and applied at the top of the tick (§5.3); the hysteresis leader still drives the gaps,
  // the assist and the bots
  const leader = leaderOf(sim);
  // off-frame arrows are pinned to the frame the player is looking at, so they are placed after the camera moved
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
    if (phase === 'setup') {
      // the standings panel on the setup screen is the line-up, not an in-progress classification (§12)
      const labels = setupState.lineup.map((slot) => slot.label);
      const shown = labels.join('|');
      if (shown !== setupLabelsShown) {
        setupLabelsShown = shown;
        hud.setSlotLabels(labels);
      }
    }
    const raceLeader = bestByProgress(sim.cars);
    if (phase !== 'setup') hud.setStandings(standingsOf(sim).map((car, index): StandingRow => {
      const slot = bus?.slots[car.id];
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
            ? `FINISHED ${ordinal(car.finishPosition ?? index + 1)}${car.walkover ? ' · walkover' : ''}`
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
        // §7.6: the rescue flash window
        rescued: car.rescuedUntil > sim.time,
      };
    }));

    // §5.4: the frame goes red at the edges while a live car is off it and its out-of-view clock runs
    const worstOov = sim.cars.reduce(
      (worst, car) => (car.state === 'live' && !car.onScreen ? Math.max(worst, car.oov) : worst),
      0,
    );
    if (phase !== 'setup') hud.setOutOfView((worstOov / CFG.visibility.grace) * 0.8);
    // §5.4/§11: while a live car is off frame past the warn threshold, a rising two-tone beep repeats faster as its clock drains
    if (phase === 'racing' && !paused && !sim.raceOver && worstOov >= CFG.visibility.warnAt && sim.time >= nextWarnAt) {
      audio.warn(worstOov / CFG.visibility.grace);
      const drain = worstOov / CFG.visibility.grace;
      nextWarnAt = sim.time + CFG.audio.warnIntervalFrom + (CFG.audio.warnIntervalTo - CFG.audio.warnIntervalFrom) * drain;
    }
    if (showTelemetry && phase !== 'setup') {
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
        rescued: (telemetryCar?.rescuedUntil ?? 0) > sim.time,
        propHits: sim.propHits,
        carHits: sim.carHits,
        falls: sim.fellOff,
        rescues: sim.rescues,
        airJumps: sim.airJumps,
      });
    }
  }

  // §6.2 + §12: once the heat is decided the sim stops stepping and the results table stands
  if (sim.raceOver && !raceAnnounced && phase !== 'setup') {
    raceAnnounced = true;
    phase = 'results';
    audio.fanfare(); // a fanfare for the winner as the results table stands (§11, §12)
    hud.setCountdown(null);
    hud.setRaceOver(
      raceResultRows(),
      headlineForRaceOver(),
      { safeDesk: sim.edgeMode === 'safe' },
      { raceAgain: () => startRace(setupState), changePlayers: () => gotoSetup() },
    );
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
