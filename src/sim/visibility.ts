import { CFG } from '../config';
import { carCorners } from './car';
import type { CarState } from './types';

/**
 * Out-of-view detection (§5.3–§5.4). Deliberately pure: the camera target and frame are passed in as inputs,
 * so the same rules run in tests with the baseline frame and in the game with the live camera.
 * The timer warns from `warnAt` and eliminates at `grace` — both live since M5.
 */

const PITCH = (CFG.camera.pitchDeg * Math.PI) / 180;
const SIN_PITCH = Math.sin(PITCH);
const COS_PITCH = Math.cos(PITCH);

export interface CameraFrame {
  /** camera target on the desk plane */
  targetX: number;
  targetZ: number;
  /** visible world width/height in camera space (§5.1) */
  w: number;
  h: number;
}

/** World point → camera-space offsets. Screen right is world +x; screen up is world -z, scaled by sin(pitch). */
export function projectToScreen(x: number, y: number, z: number, frame: CameraFrame): { sx: number; sy: number } {
  return {
    sx: x - frame.targetX,
    sy: (y - CFG.desk.topY) * COS_PITCH - (z - frame.targetZ) * SIN_PITCH,
  };
}

export function carIsInFrame(car: CarState, frame: CameraFrame): boolean {
  const margin = CFG.visibility.frameMargin;
  let minSx = Infinity;
  let maxSx = -Infinity;
  let minSy = Infinity;
  let maxSy = -Infinity;
  for (const corner of carCorners(car)) {
    const p = projectToScreen(corner.x, car.y, corner.z, frame);
    minSx = Math.min(minSx, p.sx);
    maxSx = Math.max(maxSx, p.sx);
    minSy = Math.min(minSy, p.sy);
    maxSy = Math.max(maxSy, p.sy);
  }
  // a car is out only when its whole quad is outside the frame, with a small forgiveness margin
  const halfW = frame.w / 2 + margin;
  const halfH = frame.h / 2 + margin;
  return maxSx >= -halfW && minSx <= halfW && maxSy >= -halfH && minSy <= halfH;
}

/**
 * Advances every live car's out-of-view timer. `freezeUntil` pauses the whole field briefly after a leader
 * change, an airborne leader or an elimination, so a camera pivot never outs a trailing car (§5.4).
 *
 * At `oov >= grace` the car is eliminated with reason `offscreen` — permanent for the race (§6.1). The car's
 * own `outAt`/`outProgress` are filled here because standings order needs them (§6.2); the caller owns the
 * global timer freeze. Returns how many cars went out, so the caller can apply that freeze.
 *
 * `pace` is the heat's pace dial (§12): the out-of-view clock runs at `pace` × its §14 rates, so the grace
 * budget means the same **distance** at every dial — the elimination zone is a fixed ~0.7 m behind the pack
 * (§5.3), and closing rates scale with the dial, so a clock that ticked at 1 /s at every pace would make the
 * slow halves of the slider strictly harsher than the §14 car. `grace` in wall-clock therefore becomes
 * `grace / pace` seconds: a 50 % heat gets 6 s of grace, a 10 % heat 30 s, and 100 % is exactly the §14 rule.
 *
 * A car that crossed the finish line earlier in this same step is already `finished`, and the loop skips
 * non-live cars: out of frame at the exact moment of finishing still counts as finishing (§5.4).
 */
export function updateOutOfView(
  cars: CarState[],
  frame: CameraFrame,
  dt: number,
  time: number,
  freezeUntil: number,
  pace = 1,
): number {
  if (time < freezeUntil) return 0;
  const cfg = CFG.visibility;
  let eliminated = 0;
  for (const car of cars) {
    if (car.state !== 'live') continue;
    const inFrame = carIsInFrame(car, frame);
    car.onScreen = inFrame;
    const next = inFrame ? car.oov - cfg.recover * pace * dt : car.oov + cfg.drain * pace * dt;
    car.oov = Math.min(cfg.grace, Math.max(0, next));
    if (car.oov >= cfg.grace) {
      car.state = 'out';
      car.outReason = 'offscreen';
      car.outAt = time;
      car.outProgress = car.progress;
      car.oov = cfg.grace; // a full drain, not an overshoot: the standings bar reads the whole budget used
      eliminated++;
    }
  }
  return eliminated;
}

/** The baseline frame contract (§5.1) — what tests and fair-play checks use. */
export function baselineFrame(targetX = 0, targetZ = 0): CameraFrame {
  return { targetX, targetZ, w: CFG.camera.frameW, h: CFG.camera.frameH };
}

export function isWarning(car: CarState): boolean {
  return car.state === 'live' && !car.onScreen && car.oov >= CFG.visibility.warnAt;
}
