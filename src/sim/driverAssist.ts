import { CFG } from '../config';
import { insideProp, type PropDef } from './props';
import { trackCurvatureAt, type Track } from './track';
import type { CarState, Intent } from './types';

/** Wraps an angle to [-PI, PI). */
export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((a + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
}

const CORNER_ARC = 0.45; // metres of centreline that define one corner

/**
 * The speed a car may hold at a sample. Two limits decide it (§8.2): grip, which allows `sqrt(maxLateralAccel · r)`,
 * and steering, which allows `maxYawRate · r` because holding radius r at speed v needs a yaw rate of v / r. On the
 * classroom table the hairpins are set so that grip is the binding limit, which is the whole point of a desk-wide
 * circuit: the road asks what the car can stick, not how fast its wheels can turn.
 *
 * `topSpeed` is the heat's ceiling (§12 pace dial), which caps both limits: a slower heat drives the same lines more
 * gently, so a driver must not aim at the §14 speed in a heat set below it.
 */
export function cornerSpeedAt(track: Track, index: number, topSpeed: number = CFG.car.topSpeed): number {
  const curvature = trackCurvatureAt(track, index, CORNER_ARC);
  if (curvature < 1e-3) return topSpeed;
  const radius = 1 / curvature;
  const gripSpeed = Math.sqrt(CFG.car.maxLateralAccel / curvature);
  const steeringSpeed = CFG.car.maxYawRate * radius;
  return Math.min(topSpeed, gripSpeed, steeringSpeed);
}

/** The sharpest road within `horizon` metres ahead, which is what decides how far ahead a driver should be aiming. */
export function tightestCurvatureAhead(track: Track, index: number, horizon: number): number {
  const steps = Math.round(horizon / track.spacing);
  let sharpest = 0;
  for (let i = 0; i <= steps; i++) {
    sharpest = Math.max(sharpest, trackCurvatureAt(track, (index + i) % track.samples.length, CORNER_ARC));
  }
  return sharpest;
}

/** The slowest corner within `horizon` metres ahead, so braking starts early enough to make it. */
export function cornerSpeedAhead(
  track: Track,
  index: number,
  horizon: number,
  topSpeed: number = CFG.car.topSpeed,
): number {
  const steps = Math.round(horizon / track.spacing);
  let slowest: number = topSpeed;
  for (let i = 0; i <= steps; i++) {
    slowest = Math.min(slowest, cornerSpeedAt(track, (index + i) % track.samples.length, topSpeed));
  }
  return slowest;
}

/**
 * A simple centreline-following driver (§9 seed): aim at a point on the road ahead, brake for the tightest corner in
 * the braking horizon. Used by the auto-demo and, through `sim/bots.ts`, the M6 bot slots.
 *
 * The aim point is deliberately *not* a fixed distance ahead. A desk hairpin turns 180° within about a metre, so a
 * driver looking a metre ahead is aiming at the road it is about to leave and sails straight through the corner into
 * the desk edge. Looking ahead scales with the radius of the tightest corner in front of the car instead: far on a
 * straight, just past the nose in a hairpin.
 *
 * `lineOffset` moves the aim point beside the centreline — the bot's racing-line preference and its way around a
 * rival (§9) — clamped so the aim can never sit off the desk.
 */
export function followTrackIntent(
  car: CarState,
  track: Track,
  options: {
    lookahead?: number;
    speedScale?: number;
    lineOffset?: number;
    topSpeed?: number;
    props?: PropDef[];
    aimClearProx?: number;
    aimClearSpeed?: number;
    aimClearScaled?: boolean;
  } = {},
): Intent {
  const speedScale = options.speedScale ?? 1;
  const lineOffset = options.lineOffset ?? 0;
  const topSpeed = options.topSpeed ?? CFG.car.topSpeed;
  // the heat's pace dial scales braking force with top speed (§12), so the braking horizon moves with it
  const brakeForce = CFG.car.brakeForce * (topSpeed / CFG.car.topSpeed);

  const sharpestAhead = tightestCurvatureAhead(track, car.trackIndex, 0.6);
  const radiusAhead = sharpestAhead > 1e-3 ? 1 / sharpestAhead : 4;
  const lookahead =
    options.lookahead ?? Math.min(0.35 + car.speed * 0.3, Math.max(0.3, radiusAhead * 1.4)); // 0.35 m parked, ~0.48 m in a hairpin, ~0.95 m flat out on a straight

  const samples = track.samples;
  const n = samples.length;
  const ahead = (car.trackIndex + Math.round(lookahead / track.spacing)) % n;
  const sample = samples[ahead]!;

  // the sample's right axis is (cos h, sin h); the offset aim stays clear of the desk edge it might otherwise cross
  const margin = CFG.desk.carHalfLength + 0.06;
  const aim = {
    x: Math.max(-CFG.desk.halfX + margin, Math.min(CFG.desk.halfX - margin, sample.x + Math.cos(sample.heading) * lineOffset)),
    z: Math.max(-CFG.desk.halfZ + margin, Math.min(CFG.desk.halfZ - margin, sample.z + Math.sin(sample.heading) * lineOffset)),
  };

  // A blocked aim (M7 tuning pass): the avoidance line-shift can aim the driver at a pen rail or a book-stack corner
  // sitting exactly where the next aim point falls — a pursuit line aims *through* whatever is at its aim point, and at the
  // slow pace dials that ends with the car pinned against the obstacle. When the offset aim lands on a blocking prop, cross
  // to the other side of the centreline; if that is blocked too, drive the centreline itself. `aimClearProx` and
  // `aimClearSpeed` (§9) keep this to the walking-pace case it exists for: at speed the same contact is a rail deflection the
  // car carries through, and rerouting only costs the line time.
  if (options.props) {
    const prox = options.aimClearProx ?? 0;
    const gate = options.aimClearSpeed ?? 0;
    const scaled = options.aimClearScaled ?? false;
    const speedLimit = gate === 0 ? Infinity : scaled ? (gate * (options.topSpeed ?? CFG.car.topSpeed)) : gate;
    // the blocking prop the aim lands on, if any, and how far the car is from it
    const blocked = (x: number, z: number): PropDef | undefined => {
      for (const p of options.props!) {
        if (p.kind !== 'solid' && p.kind !== 'rail') continue;
        if (!insideProp(p, x, z, CFG.desk.carHalfWidth + 0.02)) continue;
        const gap = Math.hypot(p.pos[0] - car.pos.x, p.pos[1] - car.pos.z) - Math.hypot(p.size[0], p.size[1]) / 2;
        if (prox > 0 && gap > prox) continue;
        return p;
      }
      return undefined;
    };
    if (car.speed < speedLimit) {
      const hit = blocked(aim.x, aim.z);
      if (hit) {
        const ox = sample.x - Math.cos(sample.heading) * lineOffset;
        const oz = sample.z - Math.sin(sample.heading) * lineOffset;
        if (blocked(ox, oz)) {
          aim.x = sample.x;
          aim.z = sample.z;
        } else {
          aim.x = Math.max(-CFG.desk.halfX + margin, Math.min(CFG.desk.halfX - margin, ox));
          aim.z = Math.max(-CFG.desk.halfZ + margin, Math.min(CFG.desk.halfZ - margin, oz));
        }
      }
    }
  }

  const desired = Math.atan2(aim.x - car.pos.x, -(aim.z - car.pos.z));
  const error = wrapAngle(desired - car.heading);
  // aiming closer means the same heading error asks for more steering, the way pure pursuit does
  const gain = 1.45 / lookahead;
  const steer = Math.max(-1, Math.min(1, error * gain));

  const brakingDistance = (car.speed * car.speed) / (2 * brakeForce);
  const limit = cornerSpeedAhead(track, car.trackIndex, lookahead + brakingDistance, topSpeed) * speedScale;

  const speedError = limit - car.speed;
  if (speedError > 0.12) return { throttle: Math.min(1, 0.45 + speedError), brake: 0, steer };
  if (speedError < -0.15) return { throttle: 0, brake: Math.min(1, -speedError / 0.7), steer };
  return { throttle: 0.3, brake: 0, steer };
}

/**
 * Anti-camera easing for the auto demo's bots (§9). The fixed-zoom rule punishes falling out of the frame, and
 * a hands-off demo must not end with a bot parked off screen: an off-frame bot behind the camera leader drives
 * a little faster than its base pace, one that has run ahead of the frame drives a little slower.
 *
 * This is deliberately *not* the catch-up assist (§5.5): it lives in the driver layer, scales the bot's own
 * pace target, and never touches sim dynamics — so bot heats measure the game, not a boost.
 */
export function frameKeepScale(car: CarState, cameraLeader: CarState | undefined, base: number): number {
  const keep = CFG.assist.frameKeep;
  if (!cameraLeader || car.state !== 'live' || car.onScreen) return base;
  return base * (car.progress < cameraLeader.progress ? keep.behindMul : keep.aheadMul);
}
