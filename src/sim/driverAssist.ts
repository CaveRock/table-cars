import { CFG } from '../config';
import type { Track } from './track';
import type { CarState, Intent } from './types';

/** Wraps an angle to [-PI, PI). */
export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((a + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
}

const CORNER_ARC = 0.45; // metres of centreline that define one corner

/** Corner speed limit at a sample: v = sqrt(maxLateralAccel / curvature) — the same formula bots use (§9). */
export function cornerSpeedAt(track: Track, index: number): number {
  const samples = track.samples;
  const n = samples.length;
  const half = Math.round(CORNER_ARC / 2 / track.spacing);
  const before = samples[(index - half + n) % n]!;
  const after = samples[(index + half) % n]!;
  const turn = Math.abs(wrapAngle(after.heading - before.heading));
  const curvature = turn / (CORNER_ARC * 0.5);
  if (curvature < 1e-3) return CFG.car.topSpeed;
  return Math.min(CFG.car.topSpeed, Math.sqrt(CFG.car.maxLateralAccel / curvature));
}

/** The slowest corner within `horizon` metres ahead, so braking starts early enough to make it. */
export function cornerSpeedAhead(track: Track, index: number, horizon: number): number {
  const steps = Math.round(horizon / track.spacing);
  let slowest: number = CFG.car.topSpeed;
  for (let i = 0; i <= steps; i++) {
    slowest = Math.min(slowest, cornerSpeedAt(track, (index + i) % track.samples.length));
  }
  return slowest;
}

/**
 * A simple centreline-following driver (§9 seed): aim at a point on the track ahead that moves further out
 * with speed, and brake for the tightest corner inside the braking horizon. Used by the auto-demo for
 * verification, and grown into the M6 bots.
 */
export function followTrackIntent(
  car: CarState,
  track: Track,
  options: { lookahead?: number; speedScale?: number } = {},
): Intent {
  const speedScale = options.speedScale ?? 1;
  const lookahead = options.lookahead ?? 0.35 + car.speed * 0.3; // 0.35 m parked, ~0.95 m at top speed

  const samples = track.samples;
  const n = samples.length;
  const ahead = (car.trackIndex + Math.round(lookahead / track.spacing)) % n;
  const target = samples[ahead]!;

  const desired = Math.atan2(target.x - car.pos.x, -(target.z - car.pos.z));
  const error = wrapAngle(desired - car.heading);
  const steer = Math.max(-1, Math.min(1, error * 1.8));

  const brakingDistance = (car.speed * car.speed) / (2 * CFG.car.brakeForce);
  const limit = cornerSpeedAhead(track, car.trackIndex, lookahead + brakingDistance) * speedScale;

  const speedError = limit - car.speed;
  if (speedError > 0.12) return { throttle: Math.min(1, 0.45 + speedError), brake: 0, steer };
  if (speedError < -0.15) return { throttle: 0, brake: Math.min(1, -speedError / 0.7), steer };
  return { throttle: 0.3, brake: 0, steer };
}
