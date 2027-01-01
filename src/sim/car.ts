import { CFG } from '../config';
import type { CarState, Intent, Vec2 } from './types';

const C = CFG.car;

/** heading 0 points away from the camera (toward the far desk edge, -z); positive turns right. */
export function forwardOf(heading: number): Vec2 {
  return { x: Math.sin(heading), z: -Math.cos(heading) };
}

/** the car's right-hand side, matching how the car mesh is rotated (§carMesh). */
export function rightOf(heading: number): Vec2 {
  return { x: Math.cos(heading), z: Math.sin(heading) };
}

export function createCar(
  id: number,
  pos: Vec2,
  heading = 0,
  start?: { index: number; s: number },
): CarState {
  return {
    id,
    pos: { x: pos.x, z: pos.z },
    heading,
    vx: 0,
    vz: 0,
    yawRate: 0,
    y: CFG.desk.topY,
    vy: 0,
    grounded: true,
    airTime: 0,
    surfaceId: null,
    surfaceKind: null,
    surfaceHeight: 0,
    surfaceGripMul: 1,
    landingUntil: 0,
    vLong: 0,
    vLat: 0,
    sliding: 0,
    speed: 0,
    steerVisual: 0,
    lastHit: -1,
    state: 'live',
    progress: start?.s ?? 0,
    trackIndex: start?.index ?? 0,
    trackS: start?.s ?? 0,
    laps: 0,
    nextGate: 0,
    gateSides: [],
    lapArmed: false,
    lapClean: true,
    missedGates: [],
    lapStartedAt: 0,
    lastLap: 0,
    bestLap: 0,
    missedGateUntil: 0,
    wrongWayUntil: 0,
    oov: 0,
    onScreen: true,
    human: true,
    assist: 0,
    rescuedUntil: 0,
    teetering: false,
    falling: false,
  };
}

/**
 * What the car's tyres are doing this step (§8.3): `gripMul` is the stationery under it (1 for bare desk, more for
 * paper and ruler, much less for ink), and `airborne` means it is in the air after a jump, where it keeps its
 * momentum but barely pulls or steers.
 */
export interface DriveSurface {
  gripMul: number;
  airborne: boolean;
}

const DESK: DriveSurface = { gripMul: 1, airborne: false };

/**
 * Car dynamics (§8.3). Mutates the car in place; pure with respect to everything else.
 * `assist` is the live catch-up-assist strength 0..1 (§5.5): it lifts top speed, throttle and grip in proportion,
 * never steering authority, so an assisted car stays predictable.
 *
 * `pace` is the heat's pace dial from the setup screen (§12), 1 = the §14 car: top speed, throttle and braking all
 * scale by it, so a slower heat is the same car driven more gently rather than a car with different handling — the
 * grip ceiling, the slip threshold and the steering authority are untouched, and every corner on the desk stays
 * drivable at the same relative throttle.
 */
export interface Pace {
  /** 1 = the §14 car. Below 1 scales top speed, throttle, braking and reverse together. */
  scale: number;
}

const FULL_PACE: Pace = { scale: 1 };

export function stepCar(
  car: CarState,
  intent: Intent,
  dt: number,
  time: number,
  surface: DriveSurface = DESK,
  assist = 0,
  pace: Pace = FULL_PACE,
): void {
  const boost = CFG.assist;
  const speedMul = pace.scale;
  const topSpeed = C.topSpeed * speedMul * (1 + assist * (boost.speedMul - 1));
  const accelMul = speedMul * (1 + assist * (boost.accelMul - 1));

  const traction = surface.airborne ? CFG.props.airTraction : surface.gripMul;
  const grip = C.baseGrip * surface.gripMul * (1 + assist * (boost.gripMul - 1)) * (surface.airborne ? 0 : 1);

  // --- 1. longitudinal forces, applied along the current heading
  const f0 = forwardOf(car.heading);
  const r0 = rightOf(car.heading);
  let vLong = car.vx * f0.x + car.vz * f0.z;
  let vLat = car.vx * r0.x + car.vz * r0.z;

  if (intent.throttle > 0) vLong += intent.throttle * C.accel * accelMul * traction * dt;
  if (intent.brake > 0) {
    if (vLong > 0.02) vLong -= intent.brake * C.brakeForce * speedMul * traction * dt;
    else vLong -= intent.brake * C.accel * C.reverseAccelMul * speedMul * traction * dt;
  }
  vLong -= C.drag * vLong * dt;
  vLong = Math.min(topSpeed, Math.max(-C.maxReverse * speedMul, vLong));

  // recompose in the same frame it was taken from: the world velocity must not rotate with the car
  car.vx = vLong * f0.x + vLat * r0.x;
  car.vz = vLong * f0.z + vLat * r0.z;

  // --- 2. steering: authority falls off at a standstill, flips in reverse, halved by hit stun, mostly lost in the air
  const stunActive = time - car.lastHit < C.hitStun;
  const authority = (stunActive ? 0.5 : 1) * (surface.airborne ? CFG.props.airSteering : 1);
  const speedFactor = Math.min(1, Math.abs(vLong) / C.steerRefSpeed);
  const dir = vLong < -0.02 ? -1 : 1;
  const yawTarget = intent.steer * C.maxYawRate * speedFactor * dir * authority;
  car.yawRate += (yawTarget - car.yawRate) * Math.min(1, C.yawResponse * dt);
  car.heading += car.yawRate * dt;

  // --- 3. grip: the heading turned, the momentum did not, so the difference *is* the slip
  let frame = frameOf(car.heading);
  vLong = car.vx * frame.f.x + car.vz * frame.f.z;
  vLat = car.vx * frame.r.x + car.vz * frame.r.z;

  const maxSlip = C.slipRatio * Math.abs(vLong);
  car.sliding = Math.max(0, Math.abs(vLat) - maxSlip);

  // slide assist nudges the nose back toward the velocity direction instead of spinning the car out. It is grip
  // doing the work, so a low-grip surface gives up proportionally more of it (§8.3).
  if (car.sliding > 1e-4 && vLong > 0.05) {
    const slipAngle = Math.atan2(vLat, vLong);
    const strength = Math.min(1, car.sliding / Math.max(maxSlip, 1e-3));
    const clamped = Math.max(-0.7, Math.min(0.7, slipAngle));
    car.heading += clamped * C.slideAlignRate * strength * Math.min(1, surface.gripMul) * dt;
    frame = frameOf(car.heading);
    vLong = car.vx * frame.f.x + car.vz * frame.f.z;
    vLat = car.vx * frame.r.x + car.vz * frame.r.z;
  }

  vLat *= Math.exp(-grip * dt);

  car.vx = vLong * frame.f.x + vLat * frame.r.x;
  car.vz = vLong * frame.f.z + vLat * frame.r.z;

  // total speed is capped, not just the forward component: a slide can never be used to go faster than
  // top speed (assist raises that cap, §5.5 — it never raises it beyond its stated +15 %)
  const totalSpeed = Math.hypot(car.vx, car.vz);
  if (totalSpeed > topSpeed) {
    const scale = topSpeed / totalSpeed;
    car.vx *= scale;
    car.vz *= scale;
  }

  // --- 4. integrate
  car.pos.x += car.vx * dt;
  car.pos.z += car.vz * dt;

  // vertical state is not resolved here: it belongs to the stationery under and around the car, which is the props
  // layer's job (§8.3, §8.4). See `resolveVertical` and `resolvePropContacts` in sim/props.ts.

  car.vLong = vLong;
  car.vLat = vLat;
  car.speed = Math.hypot(car.vx, car.vz);
  car.steerVisual = intent.steer;
}

function frameOf(heading: number): { f: Vec2; r: Vec2 } {
  return { f: forwardOf(heading), r: rightOf(heading) };
}

export function carCorners(car: CarState): Vec2[] {
  const f = forwardOf(car.heading);
  const r = rightOf(car.heading);
  const hl = CFG.desk.carHalfLength;
  const hw = CFG.desk.carHalfWidth;
  const out: Vec2[] = [];
  for (const sl of [hl, -hl]) {
    for (const sr of [hw, -hw]) {
      out.push({ x: car.pos.x + f.x * sl + r.x * sr, z: car.pos.z + f.z * sl + r.z * sr });
    }
  }
  return out;
}
