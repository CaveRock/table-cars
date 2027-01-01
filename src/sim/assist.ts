import { CFG } from '../config';
import { bestByProgress } from './elimination';
import type { SimState } from './state';
import type { CarState } from './types';

/**
 * Catch-up assist for trailing human cars (§5.5). The fixed-zoom rule punishes falling behind, so a trailing
 * human gets a small, *visible* boost that helps them use their 3 s of grace to get back on frame instead of
 * letting the gap snowball.
 *
 * - Only live, human-driven cars are eligible. Bots get their own frame-keeping in the driver layer (§9),
 *   and the leader and any car that has finished never receive assist.
 * - Trigger: the car is out of frame (`oov > 0`) **or** more than `assist.gap` behind the top of the standings.
 *   Strength is `clamp((gap − gap₀) / ramp, 0, 1)` plus `offFrameBonus` while off frame, capped at 1.
 * - Hysteresis: once active the assist holds its strength until the car is back inside `releaseBand` of the
 *   leader, so it switches off cleanly on catch-up instead of flickering corner to corner.
 * - Timing: ramps in over `rampInTime` and out over `rampOutTime` seconds.
 *
 * The sim applies the strength in `stepCar`: top speed × `speedMul`, throttle × `accelMul`, grip × `gripMul`
 * at full assist — steering authority untouched, so an assisted car stays predictable. `car.assist` is also a
 * render/HUD read-out: the standings chip and the slipstream streak read it (§5.5, §12).
 */
export function assistTarget(car: CarState, leader: CarState | undefined): number {
  const A = CFG.assist;
  if (car.state !== 'live' || !car.human) return 0;
  if (!leader || leader.id === car.id) return 0; // the leader is never assisted

  const gap = leader.progress - car.progress;
  if (gap <= A.releaseBand) return 0; // caught up: the assist is off for good inside this band

  const triggered = car.oov > 0 || gap > A.gap;
  if (!triggered) return car.assist; // inside the hold band: keep whatever strength it already has

  const fromGap = Math.max(0, (gap - A.gap) / A.ramp);
  const fromFrame = car.oov > 0 ? A.offFrameBonus : 0;
  return Math.min(1, fromGap + fromFrame);
}

/** Advances every car's assist strength toward its target. Runs once per sim step, before the cars are driven. */
export function updateAssist(state: SimState, dt: number): void {
  const leader = bestByProgress(state.cars);
  const A = CFG.assist;
  for (const car of state.cars) {
    const target = assistTarget(car, leader);
    if (target > car.assist) {
      car.assist = Math.min(target, car.assist + dt / A.rampInTime);
    } else if (target < car.assist) {
      car.assist = Math.max(target, car.assist - dt / A.rampOutTime);
    }
  }
}
