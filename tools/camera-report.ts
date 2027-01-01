/**
 * Camera report: where the frame actually sits during a driven heat, and what it shows (not part of the test suite).
 *
 *   npm run lab -- tools/camera-report.ts
 *
 * Runs the same heat under several framings and prints, for each: how much of the frame fell off the desk, how much of
 * its time each car spent on frame, how wide the pack got, and — the number that matters for fairness — how often NO
 * live car was on frame at all (§5.2, §5.3).
 *
 * `keep: false` cases drive the centreline with no bot frame-keeping, because that is what a human heat looks like:
 * two cars on opposite lanes of the serpentine, ~2 m of desk apart, which a 1.8 m frame cannot hold.
 */
import { CFG } from '../src/config.ts';
import { CameraRig, computeFrame, frameFootprint, packOf, type FrameSize } from '../src/render/cameraRig.ts';
import { carCorners, forwardOf } from '../src/sim/car.ts';
import { followTrackIntent, frameKeepScale } from '../src/sim/driverAssist.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { DESK_PROPS } from '../src/sim/props.ts';
import { createSim, stepSim, type SimState } from '../src/sim/state.ts';
import { projectToScreen } from '../src/sim/visibility.ts';

const DT = CFG.physics.dt;
const MAX_TIME = 180;
/** Presentation-rate tick (§8.1): the rig moves once per frame, the sim steps twice against that frame — exactly main.ts. */
const RAF = 1 / 60;
const SUBSTEPS = 2;
/** a wide spread, so the pack genuinely sits across two lanes at once (a human heat does this constantly) */
const PACE = [1.0, 0.78];
/** 16:9: the intended play shape (§5.1) */
const ASPECT = 16 / 9;

type CameraMode = 'centroid' | 'leader';
/** CFG is `as const`, so switching the tunables for the comparison goes through a writable view of them. */
const camera = CFG.camera as { mode: CameraMode; frameOnDesk: boolean };

/**
 * The lead-hold promise (§5.2): the whole projected quad **and** `camera.leadForwardBuffer` of desk ahead of its nose
 * inside the frame. Stricter than `carIsInFrame`'s overlap test, which is the trailer-side visibility language (§5.3) —
 * a car visible by its nose is racing, but it is not being led.
 */
function leadFullyHeld(lead: { id: number; pos: { x: number; z: number }; heading: number; y: number }, target: { x: number; z: number }, frame: FrameSize): boolean {
  const halfW = frame.w / 2 + CFG.visibility.frameMargin;
  const halfH = frame.h / 2 + CFG.visibility.frameMargin;
  const fwd = forwardOf(lead.heading);
  const buffer = CFG.camera.leadForwardBuffer;
  const corners = carCorners(lead);
  const points = [...corners, ...corners.map((c) => ({ x: c.x + fwd.x * buffer, z: c.z + fwd.z * buffer }))];
  return points.every((p) => {
    const s = projectToScreen(p.x, lead.y, p.z, { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h });
    return Math.abs(s.sx) <= halfW && Math.abs(s.sy) <= halfH;
  });
}

/**
 * `keep: false` is the human case: cars driven on the centreline with a wide pace spread and no bot frame-keeping,
 * so the pack really does straddle opposite lanes — which is the situation a manual test lands in.
 * `onDesk: false` is the live rule: the cars decide where the frame sits and the desk edge constrains nothing.
 */
const CASES: { mode: CameraMode; onDesk: boolean; keep: boolean }[] = [
  { mode: 'centroid', onDesk: false, keep: false },
  { mode: 'centroid', onDesk: true, keep: false },
  { mode: 'centroid', onDesk: false, keep: true },
  { mode: 'leader', onDesk: true, keep: false },
];

interface CameraReport {
  mode: string;
  frame: string;
  /** fraction of the heat the frame showed desk, 0..1 */
  onDesk: number;
  /** worst single frame: how much of it hung past a desk edge */
  worstVoid: number;
  targetXRange: [number, number];
  targetZRange: [number, number];
  /** fraction of its live time each car spent inside the frame */
  onFrame: string[];
  /** % of the heat the car at the front of the pack spent OFF frame — the number the lead rule has to hold at 0 (§5.2) */
  leadOffFrame: string;
  /** % of the heat in which NO live car was on frame — the failure a manual test lands in */
  nobodyHome: string;
  /** how wide the pack got along the desk, and along the depth, in metres */
  packSpread: string;
  /** mean / worst distance from the camera target to the average centrepoint of the live cars */
  centreError: string;
  /** the single worst frame: where the cars were, where the centroid was, where the frame ended up */
  worstFrame: string;
  worstOov: string[];
  outOfViewOuts: number;
  falls: number;
  finished: number;
  time: number;
}

function runHeat({ mode, onDesk, keep }: { mode: CameraMode; onDesk: boolean; keep: boolean }): CameraReport {
  camera.mode = mode;
  camera.frameOnDesk = onDesk;
  const sim: SimState = createSim(2, 1, DESK_PROPS);
  const frame = computeFrame(ASPECT);
  const footprint = frameFootprint(frame);
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);

  const liveTime = new Map(sim.cars.map((car) => [car.id, 0]));
  const onFrameTime = new Map(sim.cars.map((car) => [car.id, 0]));
  const worstOov = new Map(sim.cars.map((car) => [car.id, 0]));

  let voidSum = 0;
  let worstVoid = 0;
  let frames = 0;
  let nobodyHome = 0;
  let leadHome = 0;
  let leadOut = 0;
  let worstSpread = 0;
  let worstSample = 'none';
  let centreSum = 0;
  let centreWorst = 0;
  let centreSamples = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let time = 0; time < MAX_TIME && !sim.raceOver; time += RAF) {
    // the rig moves once per presentation frame, then the sim substeps against that frame — main.ts's interleaving
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    minX = Math.min(minX, target.x);
    maxX = Math.max(maxX, target.x);
    minZ = Math.min(minZ, target.z);
    maxZ = Math.max(maxZ, target.z);

    // how much of this frame's rectangle lies outside the desk footprint: overlap past each desk edge
    const left = Math.max(0, -CFG.desk.halfX - (target.x - footprint.halfX));
    const right = Math.max(0, target.x + footprint.halfX - CFG.desk.halfX);
    const far = Math.max(0, -CFG.desk.halfZ - (target.z - footprint.halfZ));
    const near = Math.max(0, target.z + footprint.halfZ - CFG.desk.halfZ);
    const voidArea = (left + right) * footprint.halfZ * 2 + (far + near) * footprint.halfX * 2;
    const voidFraction = Math.min(1, voidArea / (frame.w * footprint.halfZ * 2));
    voidSum += voidFraction;
    worstVoid = Math.max(worstVoid, voidFraction);
    frames++;

    for (let s = 0; s < SUBSTEPS; s++) {
      const leader = leaderOf(sim) ?? sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((car, i) => [
          car.id,
          followTrackIntent(car, sim.track, {
            speedScale: keep ? frameKeepScale(car, leader, PACE[i] ?? 0.9) : PACE[i] ?? 0.9,
          }),
        ]),
      );
      stepSim(sim, intents, DT, { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h });
    }

    for (const car of sim.cars) {
      if (car.state !== 'live') continue;
      liveTime.set(car.id, (liveTime.get(car.id) ?? 0) + RAF);
      if (car.onScreen) onFrameTime.set(car.id, (onFrameTime.get(car.id) ?? 0) + RAF);
      worstOov.set(car.id, Math.max(worstOov.get(car.id) ?? 0, car.oov));
    }

    // how far apart the live cars are along the desk depth, and whether any of them is on frame at all
    const live = sim.cars.filter((car) => car.state === 'live');
    if (live.length > 0) {
      const spread = Math.max(
        Math.max(...live.map((c) => c.pos.x)) - Math.min(...live.map((c) => c.pos.x)),
        Math.max(...live.map((c) => c.pos.z)) - Math.min(...live.map((c) => c.pos.z)),
      );
      if (spread > worstSpread) {
        worstSpread = spread;
        worstSample =
          `t ${sim.time.toFixed(1)} s · cars ${live.map((c) => `(${c.pos.x.toFixed(2)}, ${c.pos.z.toFixed(2)})${c.onScreen ? '' : ' off'}`).join(' ')} · ` +
          `target (${target.x.toFixed(2)}, ${target.z.toFixed(2)})`;
      }
      if (!live.some((car) => car.onScreen)) nobodyHome++;

      // the lead rule (§5.2): the frame must fully contain the car at the front of the race — finished included —
      // plus its forward buffer, every frame
      const front = sim.cars
        .filter((car) => car.state !== 'out')
        .reduce((best, car) => (car.progress > best.progress ? car : best), sim.cars[0]!);
      if (leadFullyHeld(front, target, frame)) leadHome++;
      else leadOut++;

      const meanX = live.reduce((s, c) => s + c.pos.x, 0) / live.length;
      const meanZ = live.reduce((s, c) => s + c.pos.z, 0) / live.length;
      const error = Math.hypot(target.x - meanX, target.z - meanZ);
      centreSum += error;
      centreSamples++;
      centreWorst = Math.max(centreWorst, error);
    }
  }

  const round = (n: number): number => Math.round(n * 100) / 100;
  return {
    mode: `${mode}${onDesk ? ' · frame clamped to the desk' : ' · frame free of the desk edge (live rule)'}${keep ? ' · bots frame-keeping' : ' · no frame-keeping (human spread)'}`,
    frame: `${frame.w.toFixed(2)} x ${frame.h.toFixed(2)} m`,
    onDesk: round(1 - voidSum / frames),
    worstVoid: round(worstVoid),
    targetXRange: [round(minX), round(maxX)],
    targetZRange: [round(minZ), round(maxZ)],
    onFrame: sim.cars.map(
      (car) => `car ${car.id}: ${round(((onFrameTime.get(car.id) ?? 0) / Math.max(1e-6, liveTime.get(car.id) ?? 0)) * 100)} %`,
    ),
    nobodyHome: `${round((nobodyHome / frames) * 100)} % of frames (${round(nobodyHome * DT)} s of ${round(sim.time)} s)`,
    leadOffFrame: `${round((leadOut / Math.max(1, leadHome + leadOut)) * 100)} % of the heat (${round(leadOut * DT)} s off frame)`,
    packSpread: `${round(worstSpread)} m`,
    centreError: `mean ${round(centreSum / Math.max(1, centreSamples))} m, worst ${round(centreWorst)} m`,
    worstFrame: worstSample,
    worstOov: sim.cars.map((car) => `car ${car.id}: ${round(worstOov.get(car.id) ?? 0)} s`),
    outOfViewOuts: sim.cars.filter((car) => car.outReason === 'offscreen').length,
    falls: sim.cars.filter((car) => car.outReason === 'fell').length,
    finished: sim.cars.filter((car) => car.state === 'finished').length,
    time: round(sim.time),
  };
}

/**
 * The start-line case on its own: cars parked on the grid 0.25 m from the desk's left edge, where the frame centred on the cars
 * necessarily shows void beside the desk. The rule centres the cars anyway (§5.2), so this reports what that costs.
 */
function gridFraming(): unknown {
  const cam = CFG.camera as { mode: CameraMode; frameOnDesk: boolean };
  cam.mode = 'centroid';
  cam.frameOnDesk = false;
  const sim = createSim(2, 1, DESK_PROPS);
  const frame = computeFrame(ASPECT);
  const footprint = frameFootprint(frame);
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);
  for (let t = 0; t < 1; t += DT) rig.update(sim.cars, sim.cars[0], frame, DT);
  const target = rig.current();
  const pack = packOf(sim.cars)!;
  const round = (n: number): number => Math.round(n * 100) / 100;
  const voidX = Math.max(0, -CFG.desk.halfX - (target.x - footprint.halfX)) + Math.max(0, target.x + footprint.halfX - CFG.desk.halfX);
  const voidZ = Math.max(0, -CFG.desk.halfZ - (target.z - footprint.halfZ)) + Math.max(0, target.z + footprint.halfZ - CFG.desk.halfZ);
  return {
    case: 'grid, centroid, no desk limit (live rule)',
    packCentre: [round(pack.x), round(pack.z)],
    target: [round(target.x), round(target.z)],
    /** 0 means the aim sits exactly on the pack centrepoint, which is what §5.2 requires */
    aimOffCentre: round(Math.hypot(target.x - pack.x, target.z - pack.z)),
    // where each car sits in the frame: 0 = screen centre, ±1 = frame edge
    cars: sim.cars.map((car) => ({
      id: car.id,
      screenX: round((car.pos.x - target.x) / footprint.halfX),
      screenY: round(-(car.pos.z - target.z) / footprint.halfZ),
    })),
    voidAtFrameEdges: `x ${round(voidX)} m, z ${round(voidZ)} m`,
  };
}

for (const testCase of CASES) {
  console.info(JSON.stringify(runHeat(testCase), null, 2));
}
console.info(JSON.stringify(gridFraming(), null, 2));
camera.mode = 'centroid';
camera.frameOnDesk = false;
