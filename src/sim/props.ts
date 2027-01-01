import { CFG } from '../config';
import { forwardOf, rightOf } from './car';
import { carHasSupport } from './fall';
import type { CarState, Vec2 } from './types';

/**
 * The stationery on the desk (§7.3–§7.5): what the corners are actually made of, what a car drives over, what it
 * bounces off, and where the desk stops being grippy.
 *
 * A prop is an oriented rectangle in desk space. `rot` uses the sim heading convention, so its forward axis is
 * `(sin rot, -cos rot)` and its right axis is `(cos rot, sin rot)` — the same frame the car's own box uses, which is
 * why car↔prop collision is one separating-axis test rather than a special case.
 *
 * Kinds (§7.4):
 *  - `solid`   full-height obstacle: book stacks, stapler, tape dispenser. Cars bounce off them.
 *  - `ramp`    drivable inclined surface. Leaving its top edge fast enough launches the car (§8.4).
 *  - `surface` raised or treated road: notebook paper, ruler bridge, ink spill. Changes grip, never blocks.
 *  - `bumper`  springy block a car can also drive over: erasers.
 *  - `rail`    low wall a car clips and gets kicked by rather than stopped against: pen rails, ruler edges.
 *  - `soft`    absorbs impact: crumpled paper, pencil case.
 *  - `debris`  never blocks the road: pencils, paper planes. Dynamic props (rollers, seesaws) arrive in M5, §8.7.
 */
export type PropKind = 'solid' | 'ramp' | 'surface' | 'bumper' | 'rail' | 'soft' | 'debris';

export interface PropDef {
  id: string;
  kind: PropKind;
  /** what the render layer builds, so the physics name and the object on the desk can differ (§7.5) */
  model:
    | 'bookStack'
    | 'stapler'
    | 'tapeDispenser'
    | 'notebook'
    | 'ruler'
    | 'eraser'
    | 'inkSpill'
    | 'penRail'
    | 'ramp'
    | 'pencilPile'
    | 'paperBall'
    | 'pencilCase';
  pos: [number, number];
  rot: number;
  /** L along the prop's own forward axis, W across it, H above the desk (§7.5) */
  size: [number, number, number];
  /** grip multiplier while a car stands on this prop (§8.3) */
  gripMul?: number;
  /** bounciness of a contact with it (§8.5) */
  restitution?: number;
  /** ramp slope in radians; its lip stands `L * tan(angle)` above the desk */
  angle?: number;
}

const DEFAULT_RESTITUTION: Record<PropKind, number> = {
  solid: 0.35,
  ramp: 0.2,
  surface: 0,
  bumper: 0.55,
  // low and dead: a rail you clip scrubs your speed and kicks the nose, it does not throw you back into the road
  rail: 0.2,
  soft: 0.15,
  debris: 0,
};

/** Holds a car up (so it has a height and a grip). */
function isSurface(kind: PropKind): boolean {
  return kind === 'surface' || kind === 'ramp' || kind === 'bumper' || kind === 'rail';
}

/** Throws the car back when hit hard enough. */
function isBlocking(kind: PropKind): boolean {
  return kind === 'solid' || kind === 'rail' || kind === 'soft';
}

/**
 * The Classroom Table line-up, authored against the serpentine centreline in `track.ts`.
 *
 * A four-lane lap fills the desk, so placement follows three rules. Nothing that blocks stands within a car's width of
 * the centreline, anywhere on the lap (tests/props.test.ts guards it). The three hairpins get a shoulder on the *chord*
 * their 180° arcs bulge off: the chord is the shortcut across a hairpin's mouth, so blocking it is the whole point, and
 * because a semicircle's widest point is a radius away from that chord, the legal line clears the furniture by about
 * 0.15 m at the apex and only a cut reaches it. Runoff goes in the dead pockets the road never reaches, and the road
 * dressings — notebook, ruler, ink — are the only things allowed on the lane itself.
 *
 * Lane 1 is notebook paper (more grip, an 8 mm step at each end) with ink near its far end, where the previous corner
 * has just been taken flat out: the spill punishes commitment rather than recovery. Lane 3 is the jump — a book ramp,
 * the pencils it is meant to clear, a grippy ruler to land on, and pen rails guarding only the rail-less landing half,
 * because that is the end a car arrives in the air. Lane 4 is an eraser chicane threaded along the centreline before the
 * last corner.
 */
export const DESK_PROPS: PropDef[] = [
  // hairpin shoulders, sitting on the chord each 180° arc bulges off. Blocking the chord is the point: the legal line
  // stays clear of them by 0.15 m at the apex, and the shortcut across a hairpin's mouth is the thing that is blocked.
  { id: 'books-far', kind: 'solid', model: 'bookStack', pos: [1.02, -0.71], rot: 0.15, size: [0.3, 0.24, 0.13] },
  { id: 'stapler', kind: 'solid', model: 'stapler', pos: [-0.62, -0.03], rot: 0, size: [0.26, 0.19, 0.075], restitution: 0.4 },
  { id: 'tape-dispenser', kind: 'solid', model: 'tapeDispenser', pos: [1.02, 0.65], rot: 0.15, size: [0.26, 0.22, 0.09] },

  // lane 1, the far straight: notebook paper, then ink where the corner before it has just been taken flat out
  { id: 'notebook-road', kind: 'surface', model: 'notebook', pos: [-0.19, -1.05], rot: Math.PI / 2, size: [1.08, 0.34, 0.008], gripMul: 1.15 },
  { id: 'ink-spill', kind: 'surface', model: 'inkSpill', pos: [0.62, -1.05], rot: Math.PI / 2, size: [0.4, 0.3, 0], gripMul: 0.45 },

  // lane 3, the interior straight: the jump, the pencils it clears, the grippy landing strip, then its rail-guarded end
  { id: 'book-ramp', kind: 'ramp', model: 'ramp', pos: [-0.34, 0.31], rot: Math.PI / 2, size: [0.3, 0.42, 0], angle: 0.42 },
  { id: 'pencil-pile', kind: 'debris', model: 'pencilPile', pos: [-0.005, 0.31], rot: 0.4, size: [0.33, 0.18, 0.011] },
  { id: 'ruler-bridge', kind: 'surface', model: 'ruler', pos: [0.6, 0.31], rot: Math.PI / 2, size: [0.85, 0.42, 0.012], gripMul: 1.25 },
  { id: 'ruler-rail-far', kind: 'rail', model: 'penRail', pos: [0.61, 0.14], rot: Math.PI / 2, size: [0.62, 0.02, 0.026] },
  { id: 'ruler-rail-near', kind: 'rail', model: 'penRail', pos: [0.61, 0.48], rot: Math.PI / 2, size: [0.62, 0.02, 0.026] },

  // lane 4, the near straight: an eraser chicane with room to thread it on the centreline
  { id: 'eraser-1', kind: 'bumper', model: 'eraser', pos: [-0.15, 0.78], rot: 0.12, size: [0.14, 0.11, 0.022], gripMul: 1.35 },
  { id: 'eraser-2', kind: 'bumper', model: 'eraser', pos: [0.12, 1.155], rot: -0.12, size: [0.14, 0.11, 0.022], gripMul: 1.35 },
  { id: 'eraser-3', kind: 'bumper', model: 'eraser', pos: [0.39, 0.78], rot: 0.12, size: [0.14, 0.11, 0.022], gripMul: 1.35 },

  // runoff, in the dead pockets the road never reaches, where a corner taken too fast ends up
  { id: 'paper-ball', kind: 'soft', model: 'paperBall', pos: [-1.25, -0.05], rot: 0.3, size: [0.2, 0.2, 0.06] },
  { id: 'pencil-case', kind: 'soft', model: 'pencilCase', pos: [1.68, 0.65], rot: Math.PI / 2, size: [0.24, 0.12, 0.045] },
];

// ---------------------------------------------------------------------------
// prop geometry: a point in a prop's own frame
// ---------------------------------------------------------------------------

function local(prop: PropDef, x: number, z: number): { along: number; across: number } {
  const f = forwardOf(prop.rot);
  const r = rightOf(prop.rot);
  const dx = x - prop.pos[0];
  const dz = z - prop.pos[1];
  return { along: dx * f.x + dz * f.z, across: dx * r.x + dz * r.z };
}

/** Is this desk point inside the prop's footprint (optionally widened by `slack`)? */
export function insideProp(prop: PropDef, x: number, z: number, slack = 0): boolean {
  const p = local(prop, x, z);
  return Math.abs(p.along) <= prop.size[0] / 2 + slack && Math.abs(p.across) <= prop.size[1] / 2 + slack;
}

/** The four corners of a prop's footprint, which is how "is this prop fully on the desk" gets answered. */
export function propCorners(prop: PropDef): Vec2[] {
  const f = forwardOf(prop.rot);
  const r = rightOf(prop.rot);
  const corners: Vec2[] = [];
  for (const l of [prop.size[0] / 2, -prop.size[0] / 2]) {
    for (const w of [prop.size[1] / 2, -prop.size[1] / 2]) {
      corners.push({ x: prop.pos[0] + f.x * l + r.x * w, z: prop.pos[1] + f.z * l + r.z * w });
    }
  }
  return corners;
}

/**
 * Height of a prop's top face under a desk point: a ramp rises along its length toward its lip, everything else is a
 * flat top. 0 for props that do not hold a car up.
 */
export function surfaceHeightAt(prop: PropDef, x: number, z: number): number {
  if (!isSurface(prop.kind)) return prop.kind === 'solid' || prop.kind === 'soft' ? prop.size[2] : 0;
  if (prop.kind === 'ramp') {
    const u = (local(prop, x, z).along + prop.size[0] / 2) / prop.size[0];
    return prop.size[0] * Math.tan(prop.angle ?? 0) * Math.max(0, Math.min(1, u));
  }
  return prop.size[2];
}

export interface SurfaceSample {
  id: string | null;
  kind: PropKind | null;
  height: number;
  gripMul: number;
}

/** The topmost surface under a point. Bare desk is height 0, grip 1 (§8.4). */
export function surfaceAt(props: PropDef[], x: number, z: number): SurfaceSample {
  let best: SurfaceSample = { id: null, kind: null, height: 0, gripMul: 1 };
  for (const prop of props) {
    if (!isSurface(prop.kind)) continue;
    if (!insideProp(prop, x, z)) continue;
    const height = surfaceHeightAt(prop, x, z);
    if (height >= best.height) best = { id: prop.id, kind: prop.kind, height, gripMul: prop.gripMul ?? 1 };
  }
  return best;
}

/** Grip the tyres get where this car is standing: the surface under it, less the wobble after a hard landing (§8.3). */
export function gripMultiplierAt(car: CarState, props: PropDef[], time: number): number {
  const stand = surfaceAt(props, car.pos.x, car.pos.z);
  if (time < car.landingUntil) return stand.gripMul * CFG.props.landingGripMul;
  return stand.gripMul;
}

/**
 * Did this step leave a ramp over its lip, fast enough to launch? (§8.4) The test is the crossing, not the position:
 * a car sitting near the lip is not airborne, and one that drives off slowly simply drives down the far side. A
 * side-on hit climbs or scrapes the ramp instead of launching, which is why the heading has to agree with it.
 */
export function rampLaunch(
  props: PropDef[],
  before: Vec2,
  after: Vec2,
  speed: number,
  heading: number,
): { prop: PropDef; vy: number } | null {
  if (speed < CFG.props.launchThreshold) return null;
  for (const prop of props) {
    if (prop.kind !== 'ramp') continue;
    const a = local(prop, before.x, before.z);
    const b = local(prop, after.x, after.z);
    const half = prop.size[0] / 2;
    if (a.along > half || b.along <= half) continue; // must pass outward through the lip
    if (Math.abs(b.across) > prop.size[1] / 2) continue; // went off the side of the ramp, not over the top
    const f = forwardOf(heading);
    const rf = forwardOf(prop.rot);
    if (f.x * rf.x + f.z * rf.z < 0.5) continue; // more than ~60° off the ramp's own direction: no launch
    return { prop, vy: speed * Math.sin(prop.angle ?? 0) * CFG.props.launchGain };
  }
  return null;
}

/** Bump surfaces tremble a little under a car, which is how an eraser reads as a bumpy lane (§8.3). */
function bumpPhase(car: CarState, time: number): number {
  if (car.surfaceKind !== 'bumper') return 0;
  return 0.002 * Math.sin(time * 40);
}

/**
 * Vertical state: a grounded car follows the surface under it, an airborne car falls and lands (§8.3, §8.4). A hard
 * landing bounces the car back off the desk and leaves it with reduced grip for a moment, which is what turns a
 * mistimed jump into a loss of control rather than a free shortcut.
 *
 * M5: the desk only holds a car up while some part of that car is still on it. A car that has run past the edge, or
 * flown past it, stands on nothing — there is no invisible floor at desk height out there (§8.6).
 */
export function resolveVertical(car: CarState, props: PropDef[], dt: number, time: number): void {
  const stand = surfaceAt(props, car.pos.x, car.pos.z);
  car.surfaceId = stand.id;
  car.surfaceKind = stand.kind;
  car.surfaceHeight = stand.height;
  car.surfaceGripMul = stand.gripMul;
  const overDesk = carHasSupport(car);
  const ground = overDesk ? stand.height + bumpPhase(car, time) : null;

  if (car.grounded) {
    if (ground === null) {
      // every corner is off the desk: nothing left to stand on, so the car starts dropping (fall.ts owns the fall)
      car.grounded = false;
      car.vy = Math.min(0, car.vy);
      return;
    }
    // a ramp's height is a function of position, so climbing it is smooth; running off a ledge is a fall (§8.3)
    if (car.y - ground > CFG.props.stepDownHeight) {
      car.grounded = false;
      car.vy = 0;
    } else {
      car.y = ground;
      car.vy = 0;
      car.airTime = 0;
    }
    return;
  }

  car.vy -= CFG.props.gravity * dt;
  car.y += car.vy * dt;
  car.airTime += dt;

  if (ground !== null && car.y <= ground) {
    car.y = ground;
    if (car.vy < -CFG.props.landingBounceSpeed) {
      car.vy = -car.vy * CFG.props.landingBounce; // it bounced, so it is still airborne
    } else {
      car.vy = 0;
      car.grounded = true;
      car.airTime = 0;
    }
    car.landingUntil = time + CFG.props.landingGripTime;
  }
}

// ---------------------------------------------------------------------------
// car ↔ prop contacts (§8.5)
// ---------------------------------------------------------------------------

import { boxOf, carBox, separate, type Box } from './collision';

function propBox(prop: PropDef): Box {
  return boxOf(prop.pos[0], prop.pos[1], prop.rot, prop.size[0] / 2, prop.size[1] / 2);
}

export interface PropContact {
  /** a real impact: bounced, speed lost, hit stun started */
  hit: boolean;
  /** pressed against it without closing speed: pushed out, no bounce, no stun (§8.5) */
  scraped: boolean;
  propId: string | null;
  kind: PropKind | null;
}

/**
 * Resolve every car↔prop contact for one step, mirroring how desk edges are resolved: only real closing speed
 * bounces and stuns, so a car held against a rail is not locked in hit stun. Two passes so a car pushed out of one
 * prop and into another still ends up outside both.
 *
 * A car high enough above a prop is over it rather than into it, which is how a jump clears the pencil pile while a
 * book stack still stops a car that never left the desk (§8.4).
 */
export function resolvePropContacts(car: CarState, props: PropDef[], time: number): PropContact {
  const result: PropContact = { hit: false, scraped: false, propId: null, kind: null };

  for (let pass = 0; pass < 2; pass++) {
    for (const prop of props) {
      if (!isBlocking(prop.kind)) continue;
      const top = prop.size[2];
      if (car.y - top > CFG.props.clearance) continue; // airborne over it

      const push = separate(carBox(car), propBox(prop));
      if (!push) continue;
      car.pos.x += push.nx * push.depth;
      car.pos.z += push.nz * push.depth;

      const vn = car.vx * push.nx + car.vz * push.nz; // negative while the car drives into the prop
      const rest = (prop.restitution ?? DEFAULT_RESTITUTION[prop.kind]) * (prop.kind === 'soft' ? 0.5 : 1);

      if (vn < -CFG.desk.minContactSpeed) {
        car.vx -= (1 + rest) * vn * push.nx;
        car.vz -= (1 + rest) * vn * push.nz;
        const keep = (prop.kind === 'rail' ? CFG.props.railSpeedKeep : CFG.desk.edgeSpeedKeep) * (prop.kind === 'soft' ? 0.75 : 1);
        car.vx *= keep;
        car.vz *= keep;
        // a rail is a low wall: it deflects the car and kicks the nose away rather than putting a wall in front of it
        if (prop.kind === 'rail') {
          const side = push.nx * rightOf(car.heading).x + push.nz * rightOf(car.heading).z;
          car.yawRate += CFG.props.railKick * side;
        }
        car.lastHit = time;
        result.hit = true;
      } else if (vn < 0) {
        car.vx -= vn * push.nx;
        car.vz -= vn * push.nz;
        result.scraped = true;
      }
      result.propId = prop.id;
      result.kind = prop.kind;
    }
  }

  return result;
}


