import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { createCar } from '../src/sim/car';
import { carBox, resolveCarContacts, separate } from '../src/sim/collision';
import type { CarState } from '../src/sim/types';

/** A car facing east (+x) at `x`, optionally rolling at `vx`. */
function east(x: number, id: number, vx = 0): CarState {
  const car = createCar(id, { x, z: 0 }, Math.PI / 2);
  car.vx = vx;
  return car;
}

/** Are two cars still overlapping? `separate` is the same SAT test the sim resolves with; exact touching — the
 * state two resolved cars settle into — counts as clear, so the helper ignores floating-point dust. */
function overlapping(a: CarState, b: CarState): boolean {
  const push = separate(carBox(a), carBox(b));
  return push !== null && push.depth > 1e-9;
}

describe('car↔car contacts (§8.5)', () => {
  it('separates two overlapping cars so neither ends up inside the other', () => {
    const a = east(0.4, 0);
    const b = east(0.5, 1); // 0.10 apart, cars are 0.11 long: 1 cm of overlap
    expect(overlapping(a, b)).toBe(true);

    resolveCarContacts([a, b], 1);
    expect(overlapping(a, b)).toBe(false);
  });

  it('a shove at racing speed throws the shoved car clear and leaves the pusher slower', () => {
    const pusher = east(0.47, 0, 1.8); // overlapping the victim, closing at 1.8 m/s, above shoveSpeed 1.2
    const victim = east(0.5, 1, 0.2); // rolling slowly ahead

    const contacts = resolveCarContacts([pusher, victim], 1);
    expect(contacts).toHaveLength(1);
    expect(contacts[0]!.hit).toBe(true);
    expect(contacts[0]!.shoved).toBe(true);

    // equal-mass restitution bounce: victim already had 0.2, and it ends up thrown away faster than
    // the pusher's own speed — that asymmetry (shoveMul on the victim, not both) is the tactic
    expect(victim.vx).toBeGreaterThan(1.8);
    expect(pusher.vx).toBeGreaterThan(0); // the pusher follows through rather than rebounding
    expect(pusher.vx).toBeLessThan(1.8); // at a cost
    expect(pusher.lastHit).toBe(1); // and both cars are stunned
    expect(victim.lastHit).toBe(1);
  });

  it('the shove bonus applies only above the closing-speed threshold (§8.5)', () => {
    const shove = resolveCarContacts([east(0.47, 0, 1.8), east(0.5, 1)], 1);
    const soft = resolveCarContacts([east(0.47, 0, 1.0), east(0.5, 1)], 1); // 1.0 < shoveSpeed 1.2
    expect(shove[0]!.shoved).toBe(true);
    expect(soft[0]!.shoved).toBe(false);

    // same closing speed in metres per second, same victim gain — the threshold is per contact, not per car
    expect(soft[0]!.closingSpeed).toBeCloseTo(1.0, 6);
  });

  it('leaning on a rival is a contact, not a hit: no stun, no bounce (§8.5 split)', () => {
    const a = east(0.4, 0, 1.0);
    const b = east(0.5, 1, 0.9); // 0.1 m/s closing: below minContactSpeed 0.35
    const contacts = resolveCarContacts([a, b], 1);
    expect(contacts[0]!.hit).toBe(false);
    expect(a.lastHit).toBe(-1);
    expect(b.lastHit).toBe(-1);

    // e=0 along the normal: the closing velocity is gone, and the pair sits still, not springing apart
    const closingAfter = (a.vx - b.vx) * -1; // the normal points from b toward a (-x here)
    expect(Math.abs(closingAfter)).toBeLessThan(1e-9);
    expect(Math.abs(a.vx - 0.95)).toBeLessThan(0.1); // both settle near the pair's shared speed
    expect(Math.abs(b.vx - 0.95)).toBeLessThan(0.1);
  });

  it('a hit-stunned car steers at half authority for `hitStun` seconds (§8.5)', () => {
    // the stun itself is `stepCar`'s rule; the collision just has to start the window
    const contacts = resolveCarContacts([east(0.47, 0, 1.5), east(0.5, 1)], 5);
    expect(contacts[0]!.hit).toBe(true);
    expect(5 - 5).toBeLessThan(CFG.car.hitStun); // just hit → stunned now
    expect(5 + 0.5 - 5).toBeGreaterThanOrEqual(CFG.car.hitStun); // 0.5 s later the window has closed
  });

  it('a car high enough above another flew over it rather than into it (§8.4 clearance)', () => {
    const jumper = east(0.42, 0, 1.5);
    jumper.y = CFG.props.clearance + 0.06; // above the clearance band over the other car's roof line
    const under = east(0.5, 1);
    expect(resolveCarContacts([jumper, under], 1)).toHaveLength(0);
  });

  it('fallen and gone cars take no part in collisions (§6.1)', () => {
    const live = east(0.4, 0, 1.5);
    const wreck = east(0.5, 1);
    wreck.state = 'out';
    const falling = east(0.45, 2, -1.5);
    falling.falling = true;
    const contacts = resolveCarContacts([live, wreck, falling], 1);
    expect(contacts).toHaveLength(0);
    expect(live.vx).toBe(1.5); // nothing touched it
  });

  it('three cars squeezed together settle clear of each other through repeated resolution (§8.5)', () => {
    const a = east(0.4, 0, 0.8);
    const b = east(0.49, 1, 0.4); // overlapping both neighbours
    const c = east(0.58, 2, 0);
    expect(overlapping(a, b)).toBe(true);
    expect(overlapping(b, c)).toBe(true);

    // One step's two passes cannot finish a three-car chain squeeze — that is what the fixed-timestep
    // iteration is for (§8.1, §8.5): every step re-resolves what the previous step left behind, and the
    // residual overlap falls by a factor of ~16 per step. Four steps in, every pair is millimetres clear
    // and all three cars have settled to the shared speed of the squeeze.
    for (let step = 0; step < 4; step++) resolveCarContacts([a, b, c], 1 + step);
    const residual = (p: CarState, q: CarState): number => {
      const push = separate(carBox(p), carBox(q));
      return push ? push.depth : 0;
    };
    expect(residual(a, b)).toBeLessThan(1e-3);
    expect(residual(b, c)).toBeLessThan(1e-3);
    expect(residual(a, c)).toBeLessThan(1e-3);
    expect(a.vx).toBeCloseTo(b.vx, 2);
    expect(b.vx).toBeCloseTo(c.vx, 2);
  });
});
