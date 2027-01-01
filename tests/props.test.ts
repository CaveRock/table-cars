import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { createCar, forwardOf, rightOf, stepCar } from '../src/sim/car';
import { followTrackIntent, frameKeepScale } from '../src/sim/driverAssist';
import { leaderOf } from '../src/sim/elimination';
import { resolveDeskEdges } from '../src/sim/desk';
import {
  DESK_PROPS,
  gripMultiplierAt,
  insideProp,
  propCorners,
  rampLaunch,
  resolvePropContacts,
  resolveVertical,
  surfaceAt,
  type PropDef,
} from '../src/sim/props';
import { createSim, stepSim, TRACK_OPTIONS } from '../src/sim/state';
import { createTrack, gridSpots } from '../src/sim/track';
import { baselineFrame } from '../src/sim/visibility';
import type { CarState, Intent } from '../src/sim/types';

const DT = CFG.physics.dt;
const track = createTrack(TRACK_OPTIONS);

function byId(id: string): PropDef {
  const prop = DESK_PROPS.find((p) => p.id === id);
  if (!prop) throw new Error(`no prop called ${id}`);
  return prop;
}

/** A car facing east on the desk, centred on `x`, used by the contact tests that only care about props. */
function carAt(x: number, z: number, heading: number): CarState {
  return createCar(0, { x, z }, heading, { index: track.indexAtS(8), s: 8 });
}

/** A car placed outside a prop's face and driving straight into it, along that face's own normal. */
function aimedAt(prop: PropDef, face: 'side' | 'front'): { car: CarState; heading: number; nx: number; nz: number } {
  const axis = face === 'side' ? rightOf(prop.rot) : forwardOf(prop.rot);
  const half = face === 'side' ? prop.size[1] / 2 : prop.size[0] / 2;
  const dist = half + CFG.desk.carHalfLength - 0.02; // a little inside the footprint, so the boxes certainly touch
  const heading = Math.atan2(axis.x, -axis.z); // facing along the axis, into the prop
  const car = createCar(
    0,
    { x: prop.pos[0] - axis.x * dist, z: prop.pos[1] - axis.z * dist },
    heading,
    { index: track.indexAtS(8), s: 8 },
  );
  // the outward normal of the face it is about to hit, which is the direction a bounce throws the car
  return { car, heading, nx: -axis.x, nz: -axis.z };
}

/** The prop half of one sim step, in the order `stepSim` runs it, for one car with no gates or camera involved. */
function drive(
  car: CarState,
  intent: Intent,
  seconds: number,
  props: PropDef[],
): { launches: number; hits: number; scrapes: number } {
  let launches = 0;
  let hits = 0;
  let scrapes = 0;
  for (let t = 0; t < seconds; t += DT) {
    const time = t + DT;
    const before = { x: car.pos.x, z: car.pos.z };
    stepCar(car, intent, DT, time, { gripMul: gripMultiplierAt(car, props, time), airborne: !car.grounded });
    const launch = rampLaunch(props, before, car.pos, car.speed, car.heading);
    if (launch) {
      car.vy = launch.vy;
      car.grounded = false;
      launches++;
    }
    resolveVertical(car, props, DT, time);
    const contact = resolvePropContacts(car, props, time);
    if (contact.hit) hits++;
    if (contact.scraped) scrapes++;
    // walls mode on purpose: these tests are about prop contacts, and they need a desk that cannot kill
    resolveDeskEdges(car, time, 'walls');
  }
  return { launches, hits, scrapes };
}

const COAST: Intent = { throttle: 0, brake: 0, steer: 0 };
const FULL: Intent = { throttle: 1, brake: 0, steer: 0 };

/** Anything that can stand in a car's way: surfaces and debris are driven on or through, never around. */
const BLOCKERS = DESK_PROPS.filter((p) => p.kind === 'solid' || p.kind === 'rail' || p.kind === 'soft' || p.kind === 'roller');

describe('the stationery line-up (§7.3–§7.5)', () => {
  it('stands fully on the desk', () => {
    for (const prop of DESK_PROPS) {
      for (const corner of propCorners(prop)) {
        expect(Math.abs(corner.x)).toBeLessThanOrEqual(CFG.desk.halfX);
        expect(Math.abs(corner.z)).toBeLessThanOrEqual(CFG.desk.halfZ);
      }
    }
  });

  it('keeps a car\'s width clear of the centreline everywhere it runs', () => {
    // Anything that blocks must stand off the lane. A prop within a car's width of the centreline is not an obstacle to
    // drive around, it is a wall in the racing line, and a four-lane desk has no room for that.
    for (const sample of track.samples) {
      for (const prop of BLOCKERS) {
        expect(insideProp(prop, sample.x, sample.z, CFG.desk.carHalfWidth)).toBe(false);
      }
    }
  });

  it('does not stand in a gate line, which is the only legal way to cross it', () => {
    for (const gate of track.gates) {
      for (let i = 0; i <= 60; i++) {
        const x = gate.a.x + (gate.b.x - gate.a.x) * (i / 60);
        const z = gate.a.z + (gate.b.z - gate.a.z) * (i / 60);
        for (const prop of BLOCKERS) {
          expect(insideProp(prop, x, z, CFG.desk.carHalfWidth)).toBe(false);
        }
      }
    }
  });

  it('leaves the grid empty', () => {
    const spots = gridSpots(track, 4, { halfX: CFG.desk.halfX, halfZ: CFG.desk.halfZ, clearance: 0 });
    for (const spot of spots) {
      for (const prop of DESK_PROPS) {
        expect(insideProp(prop, spot.x, spot.z, CFG.desk.carHalfLength)).toBe(false);
      }
    }
  });

  it('is a full heat on the furnished desk, and the props cost a clean lap only a little', () => {
    // M5 made every contact in this heat observable — car↔car hits (§8.5), falls (§8.6) and off-screen outs
    // (§5.4) all end a car. The guard drives bots (§9: frame-keeping, no assist) at a pace spread that keeps
    // the pair on the same half of the desk and clear of each other, so what stays at zero measures the map,
    // not combat, and the lap-time penalty measures the furniture against a genuinely clean line.
    const run = (props: PropDef[]) => {
      const sim = createSim(2, 1, props);
      for (const car of sim.cars) car.human = false; // bots on purpose: the guard measures the game, not the boost
      for (let t = 0; t < CFG.race.timeCap && !sim.raceOver; t += DT) {
        const leader = leaderOf(sim) ?? sim.cars[0]!; // the baseline frame follows the leader, as in the game (§5.2)
        const intents = new Map(
          sim.cars.map((car, i) => [
            car.id,
            followTrackIntent(car, sim.track, {
              speedScale: frameKeepScale(car, leader, i === 0 ? 1 : 0.94),
            }),
          ]),
        );
        stepSim(sim, intents, DT, baselineFrame(leader.pos.x, leader.pos.z));
      }
      return sim;
    };

    const bare = run([]);
    const furnished = run(DESK_PROPS);

    expect(bare.raceOver).toBe(true);
    expect(furnished.winnerId).toBeGreaterThanOrEqual(0);
    expect(furnished.cars.filter((car) => car.finishedAt).length).toBe(2);
    expect(furnished.cars[0]!.laps).toBe(CFG.race.laps);
    expect(furnished.contacts).toBe(0); // lethal edges count no contacts at all; the fall counter is the real guard below
    expect(furnished.carHits).toBe(0); // and the paced-apart line never touches the other car
    expect(furnished.fellOff).toBe(0); // the centreline never runs near an edge: nobody teeters, nobody falls
    expect(furnished.propHits).toBe(0); // nor the stationery — the jump lands on the bridge, not in the pencils

    // The centreline is deliberately unobstructed, so a driver who never touches furniture barely notices the desk is
    // furnished: the notebook gains what the ink costs, and the props are left punishing mistakes rather than lap times.
    const penalty = furnished.cars[0]!.bestLap / bare.cars[0]!.bestLap;
    expect(Math.abs(penalty - 1)).toBeLessThan(0.15);
  });
});

describe('surface grip (§8.3)', () => {
  it('bare desk is grip 1, paper and ruler more, ink far less', () => {
    const desk = surfaceAt(DESK_PROPS, -1.55, -0.7);
    expect(desk.id).toBeNull();
    expect(desk.gripMul).toBe(1);

    expect(surfaceAt(DESK_PROPS, byId('notebook-road').pos[0], -1.05).gripMul).toBe(1.15);
    expect(surfaceAt(DESK_PROPS, byId('ruler-bridge').pos[0], 0.31).gripMul).toBe(1.25);
    expect(surfaceAt(DESK_PROPS, byId('ink-spill').pos[0], -1.05).gripMul).toBeLessThan(0.5);
  });

  it('a low-grip surface makes the car understeer and slide', () => {
    // The same corner attempt on ink and on bare desk. Grip is what turns momentum into a change of direction, so the
    // ink car keeps going the way it was already going: the classic understeer off a slippery patch.
    const inkPad: PropDef[] = [
      { id: 'ink', kind: 'surface', model: 'inkSpill', pos: [0, 0], rot: Math.PI / 2, size: [2.4, 1.6, 0], gripMul: 0.45 },
    ];

    const turn = (props: PropDef[]): { velocityTurn: number; sliding: number } => {
      const car = createCar(0, { x: -1, z: 0 }, Math.PI / 2, { index: track.indexAtS(3), s: 3 });
      car.vx = 1.6;
      car.vz = 0;
      const before = Math.atan2(car.vz, car.vx);
      for (let t = 0; t < 0.5; t += DT) {
        stepCar(car, { throttle: 0, brake: 0, steer: 0.5 }, DT, t, {
          gripMul: gripMultiplierAt(car, props, t),
          airborne: false,
        });
      }
      return { velocityTurn: Math.abs(Math.atan2(car.vz, car.vx) - before), sliding: car.sliding };
    };

    const onDesk = turn([]);
    const onInk = turn(inkPad);
    expect(onInk.velocityTurn).toBeLessThan(onDesk.velocityTurn * 0.75);
    expect(onInk.sliding).toBeGreaterThan(onDesk.sliding);
  });

  it('ink also costs the throttle and the brakes, not just the cornering', () => {
    const inkPad: PropDef[] = [
      { id: 'ink', kind: 'surface', model: 'inkSpill', pos: [0, 0], rot: Math.PI / 2, size: [3, 1.6, 0], gripMul: 0.45 },
    ];
    const sprint = (props: PropDef[]): number => {
      const car = createCar(0, { x: -1.4, z: 0 }, Math.PI / 2, { index: track.indexAtS(3), s: 3 });
      drive(car, FULL, 1, props);
      return car.speed;
    };
    expect(sprint(inkPad)).toBeLessThan(sprint([]) * 0.9);
  });

  it('a hard landing leaves the car with less grip for a moment', () => {
    const car = createCar(0, { x: 0, z: 0 }, 0, { index: 0, s: 0 });
    car.grounded = false;
    car.y = 0.12;
    car.vy = -2; // a drop fast enough to bounce off the desk rather than settle onto it

    let landedAt = 0;
    for (let t = DT; t < 1 && !car.grounded; t += DT) {
      resolveVertical(car, [], t, t);
      landedAt = t;
    }
    expect(car.grounded).toBe(true);
    expect(car.landingUntil).toBeGreaterThan(landedAt);
    expect(gripMultiplierAt(car, [], landedAt)).toBeLessThan(1);
    expect(gripMultiplierAt(car, [], landedAt + CFG.props.landingGripTime)).toBe(1);
  });
});

describe('ramps and jumps (§8.4)', () => {
  const ramp = byId('book-ramp');
  const lip = ramp.pos[0] + ramp.size[0] / 2;

  it('a fast car leaving the lip goes airborne and lands downrange', () => {
    const car = carAt(ramp.pos[0] - 0.35, 0.31, Math.PI / 2);
    car.vx = 1.5;
    const stats = drive(car, FULL, 1, DESK_PROPS);
    expect(stats.launches).toBeGreaterThan(0);
    expect(car.pos.x).toBeGreaterThan(lip + 0.2); // landed past the lip
    expect(car.grounded).toBe(true);
    expect(stats.hits).toBe(0);
  });

  it('a slow car drives over the ramp instead of launching', () => {
    const car = carAt(ramp.pos[0] - 0.35, 0.31, Math.PI / 2);
    car.vx = CFG.props.launchThreshold - 0.3;
    const stats = drive(car, COAST, 0.6, DESK_PROPS);
    expect(stats.launches).toBe(0);
  });

  it('a side-on hit on a ramp does not launch the car', () => {
    const car = carAt(ramp.pos[0], ramp.pos[1] + 0.45, 0);
    car.vz = -1.8; // driving south, straight into the ramp's side rather than up it
    const stats = drive(car, COAST, 0.4, DESK_PROPS);
    expect(stats.launches).toBe(0);
  });

  it('a jump clears the pencils, which never block the road', () => {
    const car = carAt(byId('pencil-pile').pos[0], 0.31, Math.PI / 2);
    car.y = CFG.props.clearance;
    car.grounded = false;
    car.vx = 1.6;
    expect(resolvePropContacts(car, DESK_PROPS, 1).hit).toBe(false);

    // and standing on them is still standing on the desk: debris has no surface of its own
    const stand = surfaceAt(DESK_PROPS, byId('pencil-pile').pos[0], 0.31);
    expect(stand.id).toBeNull();
    expect(stand.height).toBe(0);
  });

  it('a car high enough is over a book stack rather than into it', () => {
    const books = byId('books-far');
    const { car } = aimedAt(books, 'side');
    car.vx = 1.8 * rightOf(books.rot).x;
    car.vz = 1.8 * rightOf(books.rot).z;
    car.y = books.size[2] + CFG.props.clearance + 0.05;
    expect(resolvePropContacts(car, DESK_PROPS, 1).hit).toBe(false);
    car.y = books.size[2] * 0.5;
    expect(resolvePropContacts(car, DESK_PROPS, 1).hit).toBe(true);
  });
});

describe('car against stationery (§8.5)', () => {
  it('a book stack stops the car, bounces it and stuns it', () => {
    const books = byId('books-far');
    const { car, nx, nz } = aimedAt(books, 'side');
    car.vx = 1.5 * -nx;
    car.vz = 1.5 * -nz; // driving straight at the stack's face
    const contact = resolvePropContacts(car, [books], 1);
    // the face normal points outward, away from the prop: negative while closing, positive once thrown back
    const alongFace = car.vx * nx + car.vz * nz;
    expect(contact.hit).toBe(true);
    expect(car.lastHit).toBe(1); // hit stun started
    expect(alongFace).toBeGreaterThan(0); // bounced back the way it came
    expect(alongFace).toBeLessThan(1.5); // and the bounce is not free
    expect(insideProp(books, car.pos.x, car.pos.z)).toBe(false);

    const stats = drive(car, COAST, 0.4, DESK_PROPS); // and it stays out of the furniture
    expect(insideProp(books, car.pos.x, car.pos.z)).toBe(false);
    expect(car.speed).toBeLessThan(1.5);
    void stats;
  });

  it('pressing against a prop without closing speed is a scrape, not a hit', () => {
    const books = byId('books-far');
    const { car, nx, nz } = aimedAt(books, 'side');
    car.vx = CFG.desk.minContactSpeed * 0.4 * -nx;
    car.vz = CFG.desk.minContactSpeed * 0.4 * -nz;
    const stats = drive(car, { throttle: 0.2, brake: 0, steer: 0 }, 0.3, DESK_PROPS);
    expect(stats.scrapes).toBeGreaterThan(0);
    expect(car.lastHit).toBe(-1); // no stun: a car leaned on a wall is not stunned every step
    expect(insideProp(books, car.pos.x, car.pos.z)).toBe(false);
  });

  it('a rail kicks the nose and keeps the car going; a wall does not', () => {
    const rail = byId('ruler-rail-far');
    const books = byId('books-far');

    // the realistic rail hit: a car sliding along the bridge drifts onto the pen running down its far edge
    const ontoRail = carAt(rail.pos[0], rail.pos[1] + 0.03, Math.PI / 2);
    ontoRail.vx = 1.35;
    ontoRail.vz = -0.45;
    resolvePropContacts(ontoRail, [rail], 1);
    expect(ontoRail.yawRate).not.toBe(0); // clipped a pen: the nose gets flicked off the line
    expect(Math.hypot(ontoRail.vx, ontoRail.vz)).toBeGreaterThan(1); // and it is still going nearly as fast

    const { car: intoBooks, nx, nz } = aimedAt(books, 'side');
    intoBooks.vx = 1.4 * -nx;
    intoBooks.vz = 1.4 * -nz;
    resolvePropContacts(intoBooks, [books], 1);
    expect(intoBooks.yawRate).toBe(0); // a wall does not flick the nose
    expect(intoBooks.vx * nx + intoBooks.vz * nz).toBeGreaterThan(0); // a wall throws you back off it
    expect(Math.hypot(intoBooks.vx, intoBooks.vz)).toBeLessThan(Math.hypot(ontoRail.vx, ontoRail.vz));
  });

  it('a crumpled paper ball absorbs the hit instead of throwing the car back', () => {
    const ball = byId('paper-ball');
    const { car, nx, nz } = aimedAt(ball, 'side');
    car.vx = 1.4 * -nx;
    car.vz = 1.4 * -nz;
    resolvePropContacts(car, [ball], 1);
    const alongFace = car.vx * nx + car.vz * nz;
    expect(Math.abs(alongFace)).toBeLessThan(0.35); // nearly all of it went into the paper
    expect(insideProp(ball, car.pos.x, car.pos.z)).toBe(false);
  });

  it('standing on a raised surface puts the car at the surface height, not through it', () => {
    const car = carAt(byId('ruler-bridge').pos[0], 0.31, Math.PI / 2);
    resolveVertical(car, DESK_PROPS, DT, 1);
    expect(car.y).toBeCloseTo(byId('ruler-bridge').size[2], 6);
    expect(car.grounded).toBe(true);

    // a ramp's height is a function of position, so driving up it is a climb rather than a step
    const ramp = byId('book-ramp');
    const low = surfaceAt(DESK_PROPS, ramp.pos[0] - ramp.size[0] / 2 + 0.02, 0.31).height;
    const high = surfaceAt(DESK_PROPS, ramp.pos[0] + ramp.size[0] / 2 - 0.02, 0.31).height;
    expect(low).toBeLessThan(0.01);
    expect(high).toBeGreaterThan(0.08);
  });
});

describe('prop read-out', () => {
  it('reports what the car is standing on, every step', () => {
    const sim = createSim(1, 1, DESK_PROPS);
    const car = sim.cars[0]!;
    const seen = new Set<string | null>();
    for (let t = 0; t < 9; t += DT) {
      stepSim(sim, new Map([[car.id, followTrackIntent(car, sim.track)]]), DT, baselineFrame(car.pos.x, car.pos.z));
      seen.add(car.surfaceId);
    }
    // the first lap crosses the notebook road and lands on the ruler bridge on the way
    expect(seen.has(null)).toBe(true); // null means bare desk
    expect(seen.has('notebook-road')).toBe(true);
    expect(seen.has('ruler-bridge')).toBe(true);
  });
});
