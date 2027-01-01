import { CFG } from '../config';
import { forwardOf, rightOf } from './car';
import type { CarState, Vec2 } from './types';

/**
 * Oriented-rectangle geometry and car↔car impulse resolution (§8.5).
 *
 * Cars and boxy props are the same shape, so the separating-axis test lives here once and both contact
 * layers — `sim/props.ts` and this file — share it. `separate` returns the smallest push that pulls the two
 * boxes apart, with the normal pointing **from b toward a**: moving `a` along `+normal` by `depth` separates
 * them, and moving `b` along `-normal` by the same amount splits the correction across both bodies.
 *
 * The distance along an axis is the smaller of the *two ways out* (`a.max - b.min` back, or `b.max - a.min`
 * onward), not the length of the overlap interval — see the long note in `separate` below; the overlap
 * measure is the usual shortcut and it is wrong whenever one box sits wholly inside the other's span.
 */
export interface Box {
  x: number;
  z: number;
  halfL: number;
  halfW: number;
  f: Vec2;
  r: Vec2;
}

export function carBox(car: CarState): Box {
  return {
    x: car.pos.x,
    z: car.pos.z,
    halfL: CFG.desk.carHalfLength,
    halfW: CFG.desk.carHalfWidth,
    f: forwardOf(car.heading),
    r: rightOf(car.heading),
  };
}

export function boxOf(x: number, z: number, heading: number, halfL: number, halfW: number): Box {
  return { x, z, halfL, halfW, f: forwardOf(heading), r: rightOf(heading) };
}

export function extent(box: Box, axis: Vec2): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const l of [box.halfL, -box.halfL]) {
    for (const w of [box.halfW, -box.halfW]) {
      const d = (box.x + box.f.x * l + box.r.x * w) * axis.x + (box.z + box.f.z * l + box.r.z * w) * axis.z;
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
  }
  return { min, max };
}

/**
 * Separating-axis test between two oriented boxes, returning the smallest push that separates them. The
 * normal points from `b` toward `a`. Null when they do not overlap.
 *
 * The distance along an axis is the smaller of the two ways out (`a.max - b.min` back along the axis, or
 * `b.max - a.min` forward along it). Measuring the overlap interval instead is the usual shortcut, and it is
 * wrong whenever one box sits wholly inside the other's span on that axis: the push comes out too short to
 * actually separate them, and a box fully inside another looks "cheapest" to escape sideways, so a car
 * driving into the face of a book stack gets slid out along its length instead of bounced back off it.
 */
export function separate(a: Box, b: Box): { nx: number; nz: number; depth: number } | null {
  let best: { nx: number; nz: number; depth: number } | null = null;
  for (const axis of [a.f, a.r, b.f, b.r]) {
    const ea = extent(a, axis);
    const eb = extent(b, axis);
    if (ea.max <= eb.min || eb.max <= ea.min) return null; // this axis separates them: no contact
    const back = ea.max - eb.min; // push a back along -axis
    const onward = eb.max - ea.min; // push a out along +axis
    const depth = Math.min(back, onward);
    const sign = back <= onward ? -1 : 1;
    if (!best || depth < best.depth) best = { nx: axis.x * sign, nz: axis.z * sign, depth };
  }
  return best;
}

/** One resolved car↔car contact. `a` is the car closing along the normal (the pusher), `b` the shoved one. */
export interface CarContact {
  a: number;
  b: number;
  /** closing speed along the contact normal at the moment of impact */
  closingSpeed: number;
  /** a real impact: restitution applied and hit stun started on both cars (§8.5) */
  hit: boolean;
  /** the shove bonus applied to `b`'s impulse because closingSpeed > shoveSpeed (§8.5) */
  shoved: boolean;
}

/**
 * Resolve every car↔car contact for one step (§8.5): SAT separation, then an impulse along the contact
 * normal with equal masses, so both cars separate and neither is teleported through the other.
 *
 * - The contact normal is *the way out the cars are actually closing on*, not just the cheapest untangle:
 *   two cars closing head-on must collide head-on, not slide off each other's noses sideways. When nobody is
 *   closing (a static squeeze), the cheapest untangle takes over, which is the same rule props use.
 * - Contact closing speed above `desk.minContactSpeed` bounces (restitution `collision.restitutionCar`)
 *   and starts hit stun on both cars; below it the pair is only separated and the closing velocity is
 *   killed — a car leaned on a rival is not stunned every step, the same split desk edges and props use.
 * - Closing speed above `collision.shoveSpeed` adds the shove bonus: the impulse on the *shoved* car is
 *   multiplied by `collision.shoveMul`, while the pusher keeps only its own share. That asymmetry is the
 *   tactic — it is what makes tailing a rival into a corner, or a desk edge (§8.6), worth the risk.
 * - Max `collision.maxPairsPerStep` pairs per step, iterated twice, so a car pushed out of one contact and
 *   into another still ends up clear of both.
 * - Cars that are falling or gone take no part: an eliminated car is removed from collisions (§6.1), and a
 *   car already off the desk is no longer something you can shove.
 */
export function resolveCarContacts(cars: CarState[], time: number): CarContact[] {
  const C = CFG.collision;
  const live = cars.filter((car) => car.state === 'live' && !car.falling);
  const contacts: CarContact[] = [];

  outer:
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < live.length; i++) {
      for (let k = i + 1; k < live.length; k++) {
        if (contacts.length >= C.maxPairsPerStep) break outer; // hard cap on contacts resolved per step
        const a = live[i]!;
        const b = live[k]!;

        // a car high enough above the other flew over it, not into it — the same clearance rule props use (§8.4)
        if (Math.abs(a.y - b.y) > CFG.props.clearance) continue;

        const boxA = carBox(a);
        const boxB = carBox(b);
        let push: { nx: number; nz: number; depth: number } | null = null;
        let bestKey = -1;
        let separated = false;
        for (const axis of [boxA.f, boxA.r, boxB.f, boxB.r]) {
          const ea = extent(boxA, axis);
          const eb = extent(boxB, axis);
          if (ea.max <= eb.min || eb.max <= ea.min) {
            separated = true;
            break; // this axis separates them: no contact
          }
          // this axis's own cheapest way out — pushing a *through* b is never the untangle we want
          const back = ea.max - eb.min;
          const onward = eb.max - ea.min;
          const cand =
            back <= onward
              ? { nx: -axis.x, nz: -axis.z, depth: back }
              : { nx: axis.x, nz: axis.z, depth: onward };
          if (cand.depth <= 1e-9) continue; // floating-point dust is not a contact
          // rank axes by the closing they are closing on — a head-on squeeze must resolve head-on, not
          // sideways; pairs that are separating everywhere (key 0) settle to the cheapest untangle instead
          const key = Math.max(0, -((a.vx - b.vx) * cand.nx + (a.vz - b.vz) * cand.nz));
          if (key > bestKey + 1e-9 || (push !== null && key > bestKey - 1e-9 && cand.depth < push.depth)) {
            push = cand;
            bestKey = key;
          }
        }
        if (separated || !push) continue;

        // split the separation: each car moves half the overlap out, and a shoved car ends up at the edge
        // of the desk only after the desk layer gets the last word (§8.6)
        a.pos.x += push.nx * push.depth * 0.5;
        a.pos.z += push.nz * push.depth * 0.5;
        b.pos.x -= push.nx * push.depth * 0.5;
        b.pos.z -= push.nz * push.depth * 0.5;

        // negative while a closes on b along the normal; `a` is therefore the pusher
        const vn = (a.vx - b.vx) * push.nx + (a.vz - b.vz) * push.nz;
        const closing = -vn;

        if (closing < CFG.desk.minContactSpeed) {
          // leaned on, not hit: kill the *relative* closing velocity with an e=0 impulse (each car takes
          // half), keep everyone's momentum otherwise, stun nobody
          const j0 = -vn * 0.5;
          a.vx += j0 * push.nx;
          a.vz += j0 * push.nz;
          b.vx -= j0 * push.nx;
          b.vz -= j0 * push.nz;
          contacts.push({ a: a.id, b: b.id, closingSpeed: Math.max(0, closing), hit: false, shoved: false });
          continue;
        }

        // equal-mass impulse: j is the velocity change each car gets from the restitution bounce alone
        const j = -(1 + C.restitutionCar) * vn * 0.5;
        a.vx += j * push.nx;
        a.vz += j * push.nz;
        b.vx -= j * push.nx;
        b.vz -= j * push.nz;

        const shoved = closing > C.shoveSpeed;
        if (shoved) {
          // the shove bonus lands on the shoved car only: the pusher follows through instead of rebounding
          const extra = j * (C.shoveMul - 1);
          b.vx -= extra * push.nx;
          b.vz -= extra * push.nz;
        }

        a.lastHit = time;
        b.lastHit = time;
        contacts.push({ a: a.id, b: b.id, closingSpeed: closing, hit: true, shoved });
      }
    }
  }

  return contacts;
}
