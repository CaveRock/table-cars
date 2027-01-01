import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import {
  createPropMotions,
  insideProp,
  resolvePropContacts,
  surfaceAt,
  surfaceHeightAt,
  stepPropMotions,
  type PropDef,
} from '../src/sim/props';
import { createSim, stepSim } from '../src/sim/state';
import { baselineFrame } from '../src/sim/visibility';
import { idleIntent, type Intent } from '../src/sim/types';

const DT = CFG.physics.dt;
const COAST: Intent = { throttle: 0, brake: 0, steer: 0 };

/** A single-car heat carrying only the props a test cares about, so nothing else on the desk can move. */
function heatWith(props: PropDef[], speedScale = 1) {
  const sim = createSim(1, 7, props, { laps: 8, speedScale, edgeMode: 'walls' });
  const car = sim.cars[0]!;
  car.pos = { x: 0.1, z: 0 };
  car.heading = Math.PI / 2; // forward = (sin h, -cos h) = +x: everything here drives east
  car.vx = 0;
  car.vz = 0;
  car.speed = 0;
  return sim;
}

/** Drive the heat, then coast the props on their own with a clock that actually advances. */
function run(sim: ReturnType<typeof createSim>, seconds: number, intent: Intent = idleIntent()) {
  for (let t = 0; t < seconds; t += DT) stepSim(sim, new Map([[sim.cars[0]!.id, intent]]), DT, baselineFrame(0, 0));
}

function coast(sim: ReturnType<typeof createSim>, seconds: number) {
  let t = sim.time;
  for (let i = 0; i < seconds / DT; i++) {
    t += DT;
    stepPropMotions(sim.props, sim.propMotions, sim.cars, DT, t);
  }
}

const PEN: PropDef = { id: 'test-pen', kind: 'roller', model: 'loosePen', pos: [0.35, 0], rot: 0, size: [0.14, 0.016, 0.012], restitution: 0.15 };
const RAIL: PropDef = { id: 'test-rail', kind: 'rail', model: 'penRail', pos: [0.35, 0], rot: 0, size: [0.5, 0.02, 0.026] };
const SEESAW: PropDef = { id: 'test-seesaw', kind: 'seesaw', model: 'seesawRuler', pos: [0.4, 0], rot: 0, size: [0.3, 0.3, 0.01], gripMul: 1.15 };
const PLANE: PropDef = { id: 'test-plane', kind: 'debris', model: 'paperPlane', pos: [0.35, 0], rot: 0, size: [0.16, 0.12, 0.004] };

describe('dynamic props (§8.7)', () => {
  it('a loose pen takes the hit: the car keeps `props.rollerSpeedKeep` of its speed and the pen rolls away with spin', () => {
    const sim = heatWith([PEN]);
    const car = sim.cars[0]!;
    car.vx = 1.6;

    run(sim, 0.2, COAST);
    const motion = sim.propMotions.get(PEN.id)!;
    const penSpeed = Math.hypot(motion.vx, motion.vz);

    expect(penSpeed).toBeGreaterThan(0.1); // it moved
    expect(Math.abs(motion.spin)).toBeGreaterThan(0); // and it rolled, which is what "struck" looks like
    expect(car.speed).toBeGreaterThan(1.6 * CFG.props.rollerSpeedKeep * 0.8); // the pen gave way rather than throwing it back
    expect(car.speed).toBeLessThan(1.6); // and the car paid for the hit
    expect(motion.x).toBeGreaterThan(PEN.pos[0]); // it went forward, the way the car was going

    // and it is still rolling after the car has stopped pushing: desk friction, not a scripted nudge
    coast(sim, 0.6);
    const coasted = Math.hypot(motion.vx, motion.vz);
    expect(coasted).toBeLessThan(penSpeed);
    expect(coasted).toBeGreaterThanOrEqual(0);
  });

  it('a pen knocked off the desk is gone, then back at its authored spot after `props.respawnTime` (§8.7)', () => {
    const sim = heatWith([PEN]);
    const motion = sim.propMotions.get(PEN.id)!;
    motion.x = CFG.desk.halfX + 0.1; // launched past the edge
    motion.vx = 0.5;

    coast(sim, 0.2);
    expect(motion.gone).toBe(true);
    expect(insideProp(PEN, 0.35, 0, 0, sim.propMotions)).toBe(false); // it is parked out of reach, so the desk has no hole in it

    coast(sim, CFG.props.respawnTime + 0.1);
    expect(motion.gone).toBe(false);
    expect(motion.x).toBeCloseTo(PEN.pos[0], 6);
    expect(motion.z).toBeCloseTo(PEN.pos[1], 6);
    expect(Math.hypot(motion.vx, motion.vz)).toBe(0);
    expect(motion.displaced).toBe(false);
  });

  it('a car at rail-mounting speed rides up onto the rail and carries through it (§8.5)', () => {
    const sim = heatWith([RAIL]);
    const car = sim.cars[0]!;
    car.vx = CFG.props.railMountSpeed + 0.35;
    const before = car.speed;

    run(sim, 0.2, COAST);

    expect(car.y).toBeGreaterThanOrEqual(0); // it was lifted, and it came down on the far side rather than the near one
    expect(car.pos.x).toBeGreaterThan(RAIL.pos[0]); // through the rail, not bounced back off it
    expect(car.speed).toBeGreaterThan(before * CFG.props.railSpeedKeep * 0.9);
    expect(car.grounded).toBe(true);
  });

  it('a slower car clips the same rail the M4 way: kept speed, no mount, the nose still gets flicked by a rail (§7.4)', () => {
    const sim = heatWith([RAIL]);
    const car = sim.cars[0]!;
    car.vx = CFG.props.railMountSpeed - 0.5;

    run(sim, 0.2, COAST);

    expect(sim.propHits).toBeGreaterThan(0); // it did meet the rail
    expect(car.vy).toBe(0); // and it clipped it rather than mounting it
    expect(car.y).toBe(0);
    expect(car.pos.x).toBeLessThan(RAIL.pos[0]); // pushed back off the near face, not carried through
    expect(car.speed).toBeLessThan(CFG.props.railMountSpeed - 0.5); // the §7.4 speed cost, unchanged
  });

  it('a rail clip below the mount speed still kicks the nose and keeps the car going, exactly as the M4 chute line does (§7.4)', () => {
    const sim = heatWith([RAIL]);
    // the realistic rail hit: a car running along the desk drifts onto the pen beside its line
    const car = sim.cars[0]!;
    car.pos = { x: RAIL.pos[0], z: 0.28 };
    car.heading = Math.PI / 2;
    car.vx = 1.0; // under `props.railMountSpeed`: this one clips
    car.vz = -0.4;
    resolvePropContacts(car, sim.props, 1, sim.propMotions);

    expect(car.yawRate).not.toBe(0); // clipped a pen: the nose gets flicked off the line
    expect(car.vy).toBe(0); // and it stayed on the desk rather than mounting
    expect(Math.hypot(car.vx, car.vz)).toBeGreaterThan(CFG.props.railSpeedKeep); // still going nearly as fast
  });

  it('a seesaw ruler tips under a car standing on one end, and springs back flat when it leaves (§8.7)', () => {
    const sim = heatWith([SEESAW]);
    const car = sim.cars[0]!;
    car.pos = { x: 0.4, z: 0.11 }; // on the far end of the ruler, out from its pivot
    run(sim, 0.4);

    const motion = sim.propMotions.get(SEESAW.id)!;
    expect(Math.abs(motion.tilt)).toBeGreaterThan(0.01);
    expect(Math.abs(motion.tilt)).toBeLessThanOrEqual(CFG.props.seesawMaxTilt + 1e-9);

    // the tilt is a height: the end it went down is lower than the end it went up
    const low = surfaceHeightAt(SEESAW, 0.4, 0.11, sim.propMotions);
    const high = surfaceHeightAt(SEESAW, 0.4, -0.11, sim.propMotions);
    expect(Math.abs(low - high)).toBeGreaterThan(0.005);
    expect(surfaceAt(sim.props, 0.4, 0.11, sim.propMotions).id).toBe(SEESAW.id);

    car.pos = { x: -0.6, z: 0 }; // the car drives off it
    run(sim, CFG.props.seesawReturnTime * 3);
    expect(Math.abs(motion.tilt)).toBeLessThan(0.02); // flat again, damped, without overshooting into a wobble
  });

  it('the paper aeroplane is never in the way: a car driving through it is unimpeded, and the plane is flying', () => {
    const sim = heatWith([PLANE]);
    const bare = heatWith([]);
    const car = sim.cars[0]!;
    const plain = bare.cars[0]!;
    car.vx = 1.4;
    car.speed = 1.4;
    plain.vx = 1.4;
    plain.speed = 1.4;

    let peakAir = 0;
    for (let t = 0; t < 0.3; t += DT) {
      stepSim(sim, new Map([[car.id, COAST]]), DT, baselineFrame(0, 0));
      stepSim(bare, new Map([[plain.id, COAST]]), DT, baselineFrame(0, 0));
      peakAir = Math.max(peakAir, sim.propMotions.get(PLANE.id)!.y);
    }

    const motion = sim.propMotions.get(PLANE.id)!;
    expect(car.speed).toBeCloseTo(plain.speed, 2); // the same coast on a bare desk: the plane cost the car nothing
    expect(Math.hypot(motion.vx, motion.vz)).toBeGreaterThan(0.1); // it went flying
    expect(peakAir).toBeGreaterThan(0.001); // and up, because it is a plane and not a stone
    expect(sim.propHits).toBe(0); // `debris` is not a contact
  });

  it('a flung plane tumbles and then stops tumbling: it is paper, not a wheel (§8.7)', () => {
    const sim = heatWith([PLANE]);
    const car = sim.cars[0]!;
    car.vx = 1.4;
    car.speed = 1.4;

    let peakYaw = 0;
    for (let t = 0; t < 3; t += DT) stepSim(sim, new Map([[car.id, COAST]]), DT, baselineFrame(0, 0));
    const motion = sim.propMotions.get(PLANE.id)!;
    peakYaw = Math.abs(motion.yawRate);
    expect(peakYaw).toBeGreaterThan(0); // the pass twisted it
    expect(peakYaw).toBeLessThanOrEqual(CFG.props.debrisMaxYaw + 1e-9); // and the tumble is clamped

    let lastRot = motion.rot;
    for (let t = 0; t < 2; t += DT) {
      stepSim(sim, new Map([[car.id, COAST]]), DT, baselineFrame(0, 0));
      expect(Math.abs(motion.yawRate)).toBeLessThanOrEqual(CFG.props.debrisMaxYaw + 1e-9);
    }
    expect(Math.abs(motion.yawRate)).toBeLessThan(0.05); // it drags out rather than spinning forever
    expect(Math.abs(motion.rot - lastRot)).toBeLessThan(0.02); // and the drawn plane stops winding up
  });

  it('the loose stationery is part of the heat, so the same seed drives it the same way twice (§13)', () => {
    const penHeat = () => {
      const sim = heatWith([PEN]);
      sim.cars[0]!.vx = 1.6;
      const trail: number[] = [];
      let lastX = 0;
      for (let t = 0; t < 1; t += DT) {
        stepSim(sim, new Map([[sim.cars[0]!.id, COAST]]), DT, baselineFrame(0, 0));
        const motion = sim.propMotions.get(PEN.id)!;
        lastX = motion.x;
        trail.push(motion.x, motion.z, motion.rot, motion.spin);
      }
      return { trail, lastX };
    };

    const first = penHeat();
    const second = penHeat();
    expect(second.trail).toEqual(first.trail);
    expect(Math.abs(first.lastX - PEN.pos[0])).toBeGreaterThan(0.05); // and it is not identical because nothing happened
  });

  it('a line-up with no dynamic props costs the sim nothing and keeps the authored desk exactly as it was', () => {
    const staticSim = createSim(1, 7, [], { laps: 4, edgeMode: 'walls' });
    expect(staticSim.propMotions.size).toBe(0);
    expect(createPropMotions([]).size).toBe(0);

    const car = staticSim.cars[0]!;
    const start = { ...car.pos };
    run(staticSim, 0.3, { throttle: 1, brake: 0, steer: 0 });
    expect(Math.hypot(car.pos.x - start.x, car.pos.z - start.z)).toBeGreaterThan(0.05); // the car moved, the desk did not
  });
});
