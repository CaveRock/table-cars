import { CFG } from '../config';
import { carCorners, forwardOf } from './car';
import type { CarState, Vec2 } from './types';

/**
 * Falling off the table (§8.6), live in M5: `CFG.desk.edgeMode = 'lethal'`.
 *
 * The support test samples 6 points — 4 wheel corners plus the centres of the front and rear axles — and counts
 * how many still stand on the desk:
 *
 * - **4–3 samples**: the car is fine.
 * - **2–1 samples**: *teetering*. Grip is halved (the sim applies `fall.teeterGripMul` when it drives the car),
 *   and one more contact — a rival's shove, a prop bounce, or simply keeping driving outward — tips it out.
 *   This is what makes a desk edge an active combat zone instead of a binary wall.
 * - **0 samples**: the car is *falling*: no grip, no steering, gravity, and a tumble. Past `fall.eliminateY`
 *   it is eliminated (`FELL OFF TABLE`) and frozen as a wreck below the desk (§6.1).
 *
 * A surface is not a support exception: every prop in the line-up stands fully on the desk (a props-test guard),
 * so "over the desk" and "over the current surface" coincide — the corner test is the whole rule.
 */
export interface FallContact {
  /** the car now stands on 1–2 support samples: drive carefully, or get shoved */
  teetering: boolean;
  /** this step's contacts (or the support test itself) sent the car off the desk */
  beganFalling: boolean;
}

function onDesk(x: number, z: number): boolean {
  return x >= -CFG.desk.halfX && x <= CFG.desk.halfX && z >= -CFG.desk.halfZ && z <= CFG.desk.halfZ;
}

/** The 6 support samples: 4 wheel corners plus the centre of each axle line. */
export function supportSamples(car: CarState): Vec2[] {
  const f = forwardOf(car.heading);
  const hl = CFG.desk.carHalfLength;
  return [
    ...carCorners(car),
    { x: car.pos.x + f.x * hl, z: car.pos.z + f.z * hl }, // front centre
    { x: car.pos.x - f.x * hl, z: car.pos.z - f.z * hl }, // rear centre
  ];
}

/** Does any part of this car still stand on the desk? `props.resolveVertical` uses this to decide whether there is ground under it at all. */
export function carHasSupport(car: CarState): boolean {
  return supportSamples(car).some((p) => onDesk(p.x, p.z));
}

function supportCount(car: CarState): number {
  return supportSamples(car).reduce((n, p) => (onDesk(p.x, p.z) ? n + 1 : n), 0);
}

/**
 * Is the car driving *off* the desk rather than balanced on its edge? For each corner already past an edge,
 * the velocity component pointing outward through that edge. Anything above the scrape threshold means the
 * car is not going back on its own — a teetering car doing this has tipped itself out.
 */
function outwardSpeed(car: CarState): number {
  let worst = 0;
  for (const c of carCorners(car)) {
    let outward = 0;
    if (c.x > CFG.desk.halfX) outward = car.vx;
    else if (c.x < -CFG.desk.halfX) outward = -car.vx;
    else if (c.z > CFG.desk.halfZ) outward = car.vz;
    else if (c.z < -CFG.desk.halfZ) outward = -car.vz;
    worst = Math.max(worst, outward);
  }
  return Math.max(0, worst);
}

/**
 * The support test for one grounded car (§8.6). `hardContact` is true when this step gave the car a real
 * impact — a rival's shove or a prop bounce — which is the "one more contact" that tips a teetering car out.
 * A car already `falling` is not this function's problem: `integrateFall` owns it.
 */
export function resolveFalling(car: CarState, hardContact: boolean): FallContact {
  const support = supportCount(car);

  if (support === 0) {
    car.teetering = false;
    startFalling(car);
    return { teetering: false, beganFalling: true };
  }

  car.teetering = support <= CFG.fall.teeterMaxSupport;
  if (car.teetering && (hardContact || outwardSpeed(car) > CFG.desk.minContactSpeed)) {
    startFalling(car);
    return { teetering: true, beganFalling: true };
  }
  return { teetering: car.teetering, beganFalling: false };
}

function startFalling(car: CarState): void {
  car.falling = true;
  car.teetering = false;
  car.grounded = false;
  car.vy = Math.min(0, car.vy);
  car.airTime = 0;
}

/**
 * A falling car: no grip, no steering, no contacts — momentum keeps going sideways, gravity pulls it down,
 * and it tumbles (`fall.tumbleSpin` of angular acceleration) so it reads as a lost machine, not a dropped brick
 * (§8.6). Returns true when it has passed `fall.eliminateY` and should be eliminated.
 */
export function integrateFall(car: CarState, dt: number): boolean {
  car.vy -= CFG.props.gravity * dt;
  car.y += car.vy * dt;
  car.airTime += dt;
  car.yawRate += CFG.fall.tumbleSpin * dt;
  car.heading += car.yawRate * dt;
  car.pos.x += car.vx * dt;
  car.pos.z += car.vz * dt;
  car.speed = Math.hypot(car.vx, car.vz);

  // tumble until the car is roughly tumbling at a readable rate, then hold it there
  car.yawRate = Math.min(9, car.yawRate);

  return car.y < CFG.fall.eliminateY;
}
