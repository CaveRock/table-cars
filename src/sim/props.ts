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
 *  - `debris`  never blocks the road, and moves when it is hit: pencils, the paper aeroplane (§8.7).
 *  - `roller`  a loose pen or pencil: struck it picks up speed and spin, rolls with friction, falls off the desk and
 *              respawns at its authored spot (§8.7). Dynamic: its live pose is in `SimState.propMotions`.
 *  - `seesaw`  a ruler on a pivot: cars standing off its middle tip it, clamped to ±`props.seesawMaxTilt`, and it springs
 *              back. Its top face is a function of the tilt, so a tipping ruler changes the height a car stands on (§8.7).
 */
export type PropKind = 'solid' | 'ramp' | 'surface' | 'bumper' | 'rail' | 'soft' | 'debris' | 'roller' | 'seesaw';

/** The kinds whose pose the sim owns rather than the level designer (§8.7). */
export function isDynamic(kind: PropKind): boolean {
  return kind === 'roller' || kind === 'seesaw' || kind === 'debris';
}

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
    | 'pencilCase'
    | 'loosePen'
    | 'seesawRuler'
    | 'paperPlane';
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
  // §8.7: a loose pen bounces off what it is hit into, gently
  roller: 0.4,
  seesaw: 0,
};

/** Holds a car up (so it has a height and a grip). */
function isSurface(kind: PropKind): boolean {
  return kind === 'surface' || kind === 'ramp' || kind === 'bumper' || kind === 'rail' || kind === 'seesaw';
}

/** Throws the car back when hit hard enough. */
function isBlocking(kind: PropKind): boolean {
  return kind === 'solid' || kind === 'rail' || kind === 'soft' || kind === 'roller';
}

// ---------------------------------------------------------------------------
// dynamic props (§8.7): the sim owns the pose of these, not the level designer
// ---------------------------------------------------------------------------

/**
 * Live state of one dynamic prop. `x/z/rot` are its pose this step, `y` how high its centre sits above the desk (0 for
 * anything still lying on it), and the velocity pair integrates it forward. A roller's `spin` is the visible roll about
 * its own long axis; `tilt` belongs to a seesaw, which stays put but rocks about its pivot.
 */
export interface PropMotion {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  rot: number;
  y: number;
  vx: number;
  vy: number;
  vz: number;
  /** yaw rate about the desk's vertical axis: what a glancing hit leaves on a pen, and what tips a seesaw */
  yawRate: number;
  /** roller only: spin about its own long axis, radians (§8.7's "angularVel must match contact velocity") */
  spin: number;
  /** seesaw only: tilt about its own across axis, clamped to ±`props.seesawMaxTilt` */
  tilt: number;
  tiltVel: number;
  /** sim time this prop snaps back to its authored spot: a pen rolled off the desk, a plane flung into the void (§8.7) */
  respawnAt: number;
  /** true between leaving the desk and respawning: it is nowhere on the desk, so nothing collides with it */
  gone: boolean;
  /** how far it has been displaced from where it was authored, for the render layer's "it has been shoved" read-out */
  displaced: boolean;
}

/** Every dynamic prop in the line-up, parked where it was authored. */
export function createPropMotions(props: PropDef[]): Map<string, PropMotion> {
  const motions = new Map<string, PropMotion>();
  for (const prop of props) {
    if (!isDynamic(prop.kind)) continue;
    motions.set(prop.id, {
      id: prop.id,
      kind: prop.kind,
      x: prop.pos[0],
      z: prop.pos[1],
      rot: prop.rot,
      y: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yawRate: 0,
      spin: 0,
      tilt: 0,
      tiltVel: 0,
      respawnAt: 0,
      gone: false,
      displaced: false,
    });
  }
  return motions;
}

/** The pose a prop actually occupies this step: authored for the static line-up, live for a dynamic one. */
interface Pose {
  x: number;
  z: number;
  rot: number;
  /** seesaw tilt, radians; 0 for everything else */
  tilt: number;
}

/** Where a prop that is off the desk waiting to respawn lives: nowhere a car can reach. */
const OFF_DESK_X = 10;

function poseOf(prop: PropDef, motions?: Map<string, PropMotion>): Pose {
  const motion = motions?.get(prop.id);
  if (!motion) return { x: prop.pos[0], z: prop.pos[1], rot: prop.rot, tilt: 0 };
  if (motion.gone) return { x: OFF_DESK_X, z: prop.pos[1], rot: prop.rot, tilt: 0 };
  return { x: motion.x, z: motion.z, rot: motion.rot, tilt: motion.tilt };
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

  // §8.7 dynamic props. Loose pens in the runoff pockets, where a car that missed a hairpin lands and can find them: they are
  // blocking (a pen is a thing you hit), so they stay off the lane like everything else that blocks. The seesaw ruler sits at the
  // near lip of the jump gap — off the centreline the bots run, on the line a car runs wide onto — so tipping it can drop that car
  // into the gap it was meant to clear. The aeroplane is `debris`: it never blocks, and a car that touches it sends it flying.
  { id: 'loose-pen-b', kind: 'roller', model: 'loosePen', pos: [-1.6, -1.02], rot: 0.35, size: [0.15, 0.02, 0.014], restitution: 0.15 },
  { id: 'loose-pencil-c', kind: 'roller', model: 'loosePen', pos: [1.6, -0.55], rot: -0.5, size: [0.17, 0.02, 0.014], restitution: 0.15 },
  { id: 'ruler-seesaw', kind: 'seesaw', model: 'seesawRuler', pos: [0.02, 0.55], rot: Math.PI / 2, size: [0.26, 0.24, 0.022], gripMul: 1.15 },
  { id: 'paper-plane', kind: 'debris', model: 'paperPlane', pos: [-1.5, -0.78], rot: 0.9, size: [0.16, 0.12, 0.004] },
];

// ---------------------------------------------------------------------------
// prop geometry: a point in a prop's own frame
// ---------------------------------------------------------------------------

function local(pose: Pose, x: number, z: number): { along: number; across: number } {
  const f = forwardOf(pose.rot);
  const r = rightOf(pose.rot);
  const dx = x - pose.x;
  const dz = z - pose.z;
  return { along: dx * f.x + dz * f.z, across: dx * r.x + dz * r.z };
}

/** Is this desk point inside the prop's footprint (optionally widened by `slack`)? */
export function insideProp(prop: PropDef, x: number, z: number, slack = 0, motions?: Map<string, PropMotion>): boolean {
  const p = local(poseOf(prop, motions), x, z);
  return Math.abs(p.along) <= prop.size[0] / 2 + slack && Math.abs(p.across) <= prop.size[1] / 2 + slack;
}

/** The four corners of a prop's footprint, which is how "is this prop fully on the desk" gets answered. */
export function propCorners(prop: PropDef, motions?: Map<string, PropMotion>): Vec2[] {
  const pose = poseOf(prop, motions);
  const f = forwardOf(pose.rot);
  const r = rightOf(pose.rot);
  const corners: Vec2[] = [];
  for (const l of [prop.size[0] / 2, -prop.size[0] / 2]) {
    for (const w of [prop.size[1] / 2, -prop.size[1] / 2]) {
      corners.push({ x: pose.x + f.x * l + r.x * w, z: pose.z + f.z * l + r.z * w });
    }
  }
  return corners;
}

/**
 * Height of a prop's top face under a desk point: a ramp rises along its length toward its lip, everything else is a
 * flat top. 0 for props that do not hold a car up.
 */
export function surfaceHeightAt(prop: PropDef, x: number, z: number, motions?: Map<string, PropMotion>): number {
  if (!isSurface(prop.kind)) return prop.kind === 'solid' || prop.kind === 'soft' ? prop.size[2] : 0;
  const pose = poseOf(prop, motions);
  if (prop.kind === 'ramp') {
    const u = (local(pose, x, z).along + prop.size[0] / 2) / prop.size[0];
    return prop.size[0] * Math.tan(prop.angle ?? 0) * Math.max(0, Math.min(1, u));
  }
  // a seesaw's face is a plane through its pivot: one end is up exactly as far as the other is down (§8.7)
  if (prop.kind === 'seesaw') return prop.size[2] + Math.tan(pose.tilt) * local(pose, x, z).along;
  return prop.size[2];
}

export interface SurfaceSample {
  id: string | null;
  kind: PropKind | null;
  height: number;
  gripMul: number;
}

/** The topmost surface under a point. Bare desk is height 0, grip 1 (§8.4). */
export function surfaceAt(props: PropDef[], x: number, z: number, motions?: Map<string, PropMotion>): SurfaceSample {
  let best: SurfaceSample = { id: null, kind: null, height: 0, gripMul: 1 };
  for (const prop of props) {
    if (!isSurface(prop.kind)) continue;
    if (!insideProp(prop, x, z, 0, motions)) continue;
    const height = surfaceHeightAt(prop, x, z, motions);
    if (height >= best.height) best = { id: prop.id, kind: prop.kind, height, gripMul: prop.gripMul ?? 1 };
  }
  return best;
}

/** Grip the tyres get where this car is standing: the surface under it, less the wobble after a hard landing (§8.3). */
export function gripMultiplierAt(
  car: CarState,
  props: PropDef[],
  time: number,
  motions?: Map<string, PropMotion>,
): number {
  const stand = surfaceAt(props, car.pos.x, car.pos.z, motions);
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
    const pose = poseOf(prop);
    const a = local(pose, before.x, before.z);
    const b = local(pose, after.x, after.z);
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
export function resolveVertical(
  car: CarState,
  props: PropDef[],
  dt: number,
  time: number,
  motions?: Map<string, PropMotion>,
): void {
  const stand = surfaceAt(props, car.pos.x, car.pos.z, motions);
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
// dynamic prop integration (§8.7): friction, rolling, tipping, falling, respawn
// ---------------------------------------------------------------------------

/** What one step did to the dynamic line-up, for the lab reports and the tests. */
export interface PropStepReport {
  rolled: number;
  fellOff: number;
  respawned: number;
}

/**
 * Integrate every dynamic prop one step (§8.7).
 *
 * A `roller` (loose pen or pencil) is a cylinder lying on the desk: friction bleeds its speed at `props.rollerFriction`, its
 * visible spin relaxes toward the speed its contact velocity asks for (`angularVel` matching contact velocity, which is what
 * makes a pen that was *rolled* rather than shoved look right), and its heading drifts down from whatever a glancing hit left on
 * it. Past a desk edge it is simply gone — it drops out of the world and comes back at its authored spot `props.respawnTime`
 * later, because a map that loses its loose pens over a long race is a worse map.
 *
 * A `seesaw` does not translate. Grounded cars standing off its middle drive its tilt, and a critically damped spring returns it
 * flat over `props.seesawReturnTime`, clamped to ±`props.seesawMaxTilt`. Its surface height is read through `surfaceHeightAt`, so
 * the tilt is what drops a car standing on the low end.
 *
 * `debris` (the paper aeroplane, the pencil pile) never blocks a car, so it is flung here rather than in the contact solver: a live
 * car overlapping it hands it the car's velocity, and friction stops it again.
 */
export function stepPropMotions(
  props: PropDef[],
  motions: Map<string, PropMotion>,
  cars: CarState[],
  dt: number,
  time: number,
): PropStepReport {
  const report: PropStepReport = { rolled: 0, fellOff: 0, respawned: 0 };
  const live = cars.filter((car) => car.state === 'live');

  for (const prop of props) {
    const motion = motions.get(prop.id);
    if (!motion || !isDynamic(prop.kind)) continue;

    // waiting to come back: it is off the desk entirely (`poseOf` parks it out of reach) until its timer runs out
    if (motion.gone) {
      if (time >= motion.respawnAt) {
        motion.gone = false;
        motion.respawnAt = 0;
        motion.x = prop.pos[0];
        motion.z = prop.pos[1];
        motion.rot = prop.rot;
        motion.y = 0;
        motion.vx = 0;
        motion.vy = 0;
        motion.vz = 0;
        motion.yawRate = 0;
        motion.spin = 0;
        motion.displaced = false;
        report.respawned++;
      }
      continue;
    }

    if (prop.kind === 'seesaw') {
      const half = prop.size[0] / 2;
      const pose = poseOf(prop, motions);
      let drive = 0;
      for (const car of live) {
        if (!car.grounded) continue;
        const at = local(pose, car.pos.x, car.pos.z);
        if (Math.abs(at.along) > half || Math.abs(at.across) > prop.size[1] / 2) continue;
        drive += at.along / half; // which end it is standing on, and how hard that end is being pushed down
      }
      const omega = 2 / CFG.props.seesawReturnTime; // critically damped: flat again in ~`seesawReturnTime`
      motion.tiltVel += (drive * CFG.props.seesawCarTorque - omega * motion.tiltVel - omega * omega * motion.tilt) * dt;
      motion.tilt += motion.tiltVel * dt;
      const max = CFG.props.seesawMaxTilt;
      if (motion.tilt > max) {
        motion.tilt = max;
        motion.tiltVel = Math.min(0, motion.tiltVel);
      } else if (motion.tilt < -max) {
        motion.tilt = -max;
        motion.tiltVel = Math.max(0, motion.tiltVel);
      }
      continue;
    }

    // roller and debris: a body sliding on the desk
    const friction = prop.kind === 'roller' ? CFG.props.rollerFriction : CFG.props.debrisFriction;
    const speed = Math.hypot(motion.vx, motion.vz);
    if (speed > 0) {
      const dropped = Math.min(speed, friction * dt);
      const scale = (speed - dropped) / speed;
      motion.vx *= scale;
      motion.vz *= scale;
    }

    if (prop.kind === 'roller') {
      const radius = Math.max(0.004, prop.size[1] / 2);
      // angularVel chasing contact velocity: a pen shoved sideways starts rolling, and one already rolling keeps rolling
      const target = Math.hypot(motion.vx, motion.vz) / radius;
      motion.spin += (target - motion.spin) * Math.min(1, CFG.props.rollerSpinMatch * dt);
      motion.yawRate *= Math.max(0, 1 - CFG.props.rollerYawDamp * dt);
    } else {
      // debris has nothing rolling it along, so its tumble is pure drag: paper stops spinning within a moment of landing,
      // and the tumble is clamped so a plane flicked by a car spins like a plane, not like a wheel
      motion.yawRate *= Math.max(0, 1 - CFG.props.debrisYawDamp * dt);
      const max = CFG.props.debrisMaxYaw;
      motion.yawRate = Math.max(-max, Math.min(max, motion.yawRate));
    }

    motion.x += motion.vx * dt;
    motion.z += motion.vz * dt;
    motion.rot += motion.yawRate * dt;

    // vertical: a flung paper plane hops and comes back down. Paper falls slowly, which is the whole reason a plane
    // flicked by a car drifts across the desk instead of dropping straight onto it (§8.7)
    if (motion.y > 0 || motion.vy !== 0) {
      motion.vy -= (prop.kind === 'debris' ? CFG.props.debrisGravity : CFG.props.gravity) * dt;
      motion.y += motion.vy * dt;
      if (motion.y <= 0) {
        motion.y = 0;
        motion.vy = motion.vy < -CFG.props.landingBounceSpeed ? -motion.vy * CFG.props.landingBounce : 0;
      }
    }

    if (Math.hypot(motion.vx, motion.vz) > 0.01 || Math.abs(motion.yawRate) > 0.01) report.rolled++;

    // off the desk it goes, and out of the world until it respawns (§8.7)
    if (Math.abs(motion.x) > CFG.desk.halfX || Math.abs(motion.z) > CFG.desk.halfZ) {
      motion.gone = true;
      motion.respawnAt = time + CFG.props.respawnTime;
      motion.displaced = false;
      report.fellOff++;
    } else if (Math.hypot(motion.x - prop.pos[0], motion.z - prop.pos[1]) > 0.02) {
      motion.displaced = true;
    }
  }

  return report;
}

/** §8.7: the impulse a car leaves on a dynamic prop, at the offset it landed on — a glancing hit spins a pen, a square one shoves it. */
export function applyPropImpulse(
  prop: PropDef,
  motion: PropMotion,
  contact: PropContact,
): void {
  const impulse = contact.impulse;
  if (!impulse) return;
  const f = forwardOf(motion.rot);
  const r = rightOf(motion.rot);
  const offsetX = f.x * impulse.along + r.x * impulse.across;
  const offsetZ = f.z * impulse.along + r.z * impulse.across;

  const radius = Math.max(0.004, prop.size[1] / 2);

  motion.vx += impulse.x * CFG.props.rollerImpulseGain;
  motion.vz += impulse.z * CFG.props.rollerImpulseGain;

  // torque about the vertical axis from the contact offset: `r × F` in desk space. A hit on the middle shoves a pen; a hit
  // near its end spins it, which is what a glancing hit looks like (§8.7).
  motion.yawRate += (offsetX * impulse.z - offsetZ * impulse.x) * CFG.props.rollerSpinGain;

  if (prop.kind === 'roller') {
    // and the roll itself: the pen spinning about its own long axis, which `stepPropMotions` then keeps honest against
    // how fast it is actually travelling
    motion.spin += ((impulse.x * r.x + impulse.z * r.z) * CFG.props.rollerImpulseGain) / radius;
  }
}

/**
 * Fling the light stuff (§8.7): a live car running into a `debris` prop hands it its velocity, and the plane is airborne for
 * the hit rather than sliding. The fling only ever *catches the prop up to* the car — a prop already going as fast as the car
 * stops being pushed, so a car that ends up inside a pencil pile shoves it along rather than launching it past itself.
 */
export function flingDebris(props: PropDef[], motions: Map<string, PropMotion>, cars: CarState[]): void {
  for (const prop of props) {
    if (prop.kind !== 'debris') continue;
    const motion = motions.get(prop.id);
    if (!motion || motion.gone) continue;
    for (const car of cars) {
      if (car.state !== 'live' || car.falling) continue;
      if (!insideProp(prop, car.pos.x, car.pos.z, CFG.desk.carHalfWidth, motions)) continue;
      if (Math.hypot(motion.vx, motion.vz) >= car.speed) continue; // already along with the car: nothing left to hand over
      const fling = CFG.props.debrisFling;
      motion.vx += car.vx * fling;
      motion.vz += car.vz * fling;
      motion.vy = Math.max(motion.vy, car.speed * CFG.props.debrisLift); // a paper plane flies, it does not slide
      // the sideways component of the pass is what twists a plane: straight through it and it flies flat
      motion.yawRate += (car.vx * rightOf(car.heading).x + car.vz * rightOf(car.heading).z) * CFG.props.debrisFlint;
      motion.displaced = true;
    }
  }
}

// ---------------------------------------------------------------------------
// car ↔ prop contacts (§8.5)
// ---------------------------------------------------------------------------

import { boxOf, carBox, separate, type Box } from './collision';

function propBox(prop: PropDef, pose: Pose): Box {
  return boxOf(pose.x, pose.z, pose.rot, prop.size[0] / 2, prop.size[1] / 2);
}

export interface PropContact {
  /** a real impact: bounced, speed lost, hit stun started */
  hit: boolean;
  /** pressed against it without closing speed: pushed out, no bounce, no stun (§8.5) */
  scraped: boolean;
  propId: string | null;
  kind: PropKind | null;
  /** the impact sent a dynamic prop away with it (§8.7): the impulse and where on the prop it landed */
  impulse: { x: number; z: number; along: number; across: number } | null;
}

/**
 * Resolve every car↔prop contact for one step, mirroring how desk edges are resolved: only real closing speed
 * bounces and stuns, so a car held against a rail is not locked in hit stun. Two passes so a car pushed out of one
 * prop and into another still ends up outside both.
 *
 * A car high enough above a prop is over it rather than into it, which is how a jump clears the pencil pile while a
 * book stack still stops a car that never left the desk (§8.4).
 */
export function resolvePropContacts(
  car: CarState,
  props: PropDef[],
  time: number,
  motions?: Map<string, PropMotion>,
): PropContact {
  const result: PropContact = { hit: false, scraped: false, propId: null, kind: null, impulse: null };
  const stand = surfaceAt(props, car.pos.x, car.pos.z, motions);
  // a rail the car is riding (§8.5): once it is up on one, the pen is the ground under it rather than a wall beside it, and
  // the second pass must not undo the mount the first pass made
  let mounted: string | null = null;

  for (let pass = 0; pass < 2; pass++) {
    for (const prop of props) {
      if (!isBlocking(prop.kind)) continue;
      if (mounted === prop.id) continue;
      const pose = poseOf(prop, motions);
      const top = prop.size[2];
      if (car.y - top > CFG.props.clearance) continue; // airborne over it
      if (prop.kind === 'rail' && stand.id === prop.id && car.y + CFG.props.railMountRide >= top) continue;
      // already riding: the car's feet are level with the rail's top face and it is still rising, so the pen is under it
      // rather than in front of it, and the clip rule must not put a wall back in front of it
      if (prop.kind === 'rail' && car.vy > 0 && car.y + CFG.props.railMountRide >= top) continue;

      const push = separate(carBox(car), propBox(prop, pose));
      if (!push) continue;

      const vn = car.vx * push.nx + car.vz * push.nz; // negative while the car drives into the prop
      const rest = (prop.restitution ?? DEFAULT_RESTITUTION[prop.kind]) * (prop.kind === 'soft' ? 0.5 : 1);
      const closing = -vn;

      // **Mounting a rail (§8.5).** A pen rail is 26 mm high: a car coming at it under `props.railMountSpeed` clips it and
      // gets flicked off the line, and that is the behaviour the chute line is tuned around. Above the threshold the same
      // contact is a kerb the car rides up onto instead — it keeps `railSpeedKeep` of its speed, gains the vertical speed the
      // rail's own slope asks for, and `resolveVertical` puts it down on the rail's top face or on the desk beyond it. This is
      // the one case where the car is *not* pushed out of the prop's footprint, because the whole point is that it goes over it.
      if (prop.kind === 'rail' && closing > CFG.props.railMountSpeed) {
        car.vy = closing * CFG.props.railMountLift;
        car.grounded = false;
        car.vx *= CFG.props.railSpeedKeep;
        car.vz *= CFG.props.railSpeedKeep;
        car.lastHit = time;
        mounted = prop.id;
        result.hit = true;
        result.propId = prop.id;
        result.kind = prop.kind;
        continue;
      }

      car.pos.x += push.nx * push.depth;
      car.pos.z += push.nz * push.depth;

      if (vn < -CFG.desk.minContactSpeed) {
        if (prop.kind === 'roller') {
          // §8.7: a loose pen is lighter than a car, so it gives way instead of throwing the car back. The whole cost of the
          // hit is the `props.rollerSpeedKeep` the car keeps, and everything the impact carried goes into the pen.
          car.vx *= CFG.props.rollerSpeedKeep;
          car.vz *= CFG.props.rollerSpeedKeep;
        } else {
          car.vx -= (1 + rest) * vn * push.nx;
          car.vz -= (1 + rest) * vn * push.nz;
          const keep =
            (prop.kind === 'rail' ? CFG.props.railSpeedKeep : CFG.desk.edgeSpeedKeep) * (prop.kind === 'soft' ? 0.75 : 1);
          car.vx *= keep;
          car.vz *= keep;
        }
        // a rail is a low wall: it deflects the car and kicks the nose away rather than putting a wall in front of it
        if (prop.kind === 'rail') {
          const side = push.nx * rightOf(car.heading).x + push.nz * rightOf(car.heading).z;
          car.yawRate += CFG.props.railKick * side;
        }
        car.lastHit = time;
        result.hit = true;
        // §8.7: the hit leaves the pen with the impulse, at the offset it landed on, which is what makes a glancing
        // hit spin it rather than shove it. `push.n` points from the prop toward the car, so the impulse the pen receives
        // runs the other way: forward, the way the car was going.
        if (isDynamic(prop.kind) && motions?.has(prop.id)) {
          const at = local(pose, car.pos.x, car.pos.z);
          result.impulse = { x: -push.nx * closing, z: -push.nz * closing, along: at.along, across: at.across };
        }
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


