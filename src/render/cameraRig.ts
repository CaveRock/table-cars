import type { OrthographicCamera } from 'three';
import { CFG } from '../config';
import { carCorners, forwardOf } from '../sim/car';
import type { CarState } from '../sim/types';

export interface Frame {
  w: number;
  h: number;
  /** true when the window aspect forced the frame off the baseline contract (§5.1) */
  clamped: boolean;
}

/**
 * Fixed frame contract (§5.1). The visible world region is held constant so that off-screen elimination is
 * a fair, well-defined test rather than a responsive-layout side effect.
 *
 * Portrait-ish windows cannot satisfy both the minimum width and the maximum height, so the height cap wins
 * and the frame is reported as clamped for the HUD to flag.
 */
export function computeFrame(aspect: number): Frame {
  const cam = CFG.camera;
  let h: number = cam.frameH;
  let w: number = h * aspect;
  let clamped = false;

  if (w < cam.frameWMin) {
    w = cam.frameWMin;
    h = w / aspect;
    clamped = true;
  } else if (w > cam.frameWMax) {
    w = cam.frameWMax;
    h = w / aspect;
    clamped = true;
  }
  if (h > cam.frameHMax) {
    h = cam.frameHMax;
    w = h * aspect;
    clamped = true;
  }
  return { w, h, clamped };
}

export interface CameraTarget {
  x: number;
  z: number;
}

/** A frame size only: what the rig needs in order to keep the visible rectangle on the desk. */
export type FrameSize = { w: number; h: number };

const DEG_TO_RAD = Math.PI / 180;
const SIN_PITCH = Math.sin(CFG.camera.pitchDeg * DEG_TO_RAD);
const COS_PITCH = Math.cos(CFG.camera.pitchDeg * DEG_TO_RAD);

/**
 * The pack's average ground position and velocity: the centrepoint the frame is held on (§5.2).
 *
 * Only cars still racing count. A finished car has left the contest and an eliminated one sits on the floor
 * where it fell, so either one would pull the camera off the desk for the rest of the heat. Positions are the
 * cars' (x, z) — a jumping car does not move the frame (§5.2).
 */
export function packOf(cars: CarState[]): (CameraTarget & { vx: number; vz: number }) | undefined {
  const live = cars.filter((car) => car.state === 'live');
  if (live.length === 0) return undefined;
  let x = 0;
  let z = 0;
  let vx = 0;
  let vz = 0;
  for (const car of live) {
    x += car.pos.x;
    z += car.pos.z;
    vx += car.vx;
    vz += car.vz;
  }
  const n = live.length;
  return { x: x / n, z: z / n, vx: vx / n, vz: vz / n };
}

/**
 * Where the visible rectangle actually sits on the desk plane. The camera looks down at `pitchDeg` with yaw 0, so
 * camera-space x is world x and camera-space y is world −z scaled by sin(pitch): the frame is `w` wide across the
 * desk and `h / sin(pitch)` deep along it.
 */
export function frameFootprint(frame: FrameSize): { halfX: number; halfZ: number } {
  return { halfX: frame.w / 2, halfZ: frame.h / 2 / SIN_PITCH };
}

/**
 * Pull the target back inside the desk so the frame shows furniture rather than the void beside it (§5.1).
 * `camera.deskVoidAllow` is how much of the frame may hang over an edge: 0 keeps the whole rectangle on the desk,
 * which is what the game uses so a car near an edge still has that edge on screen.
 */
export function clampTargetToDesk(target: CameraTarget, frame: FrameSize): CameraTarget {
  const { halfX, halfZ } = frameFootprint(frame);
  return {
    x: clampAxis(target.x, halfX, CFG.desk.halfX),
    z: clampAxis(target.z, halfZ, CFG.desk.halfZ),
  };
}

/** The target's range on one axis that keeps the frame inside the desk (§5.1). Unbounded when `camera.frameOnDesk` is off. */
function deskLimit(frameHalf: number, deskHalf: number): number {
  if (!CFG.camera.frameOnDesk) return Infinity;
  return Math.max(0, deskHalf - frameHalf + CFG.camera.deskVoidAllow);
}

function clampAxis(value: number, frameHalf: number, deskHalf: number): number {
  const limit = deskLimit(frameHalf, deskHalf);
  return Math.max(-limit, Math.min(limit, value));
}

/**
 * The car the frame is required to hold (§5.2): the top of the standings — the highest-progress car that has not
 * fallen out of the race, **finished cars included**. Being in the lead is worth a guaranteed place on screen, and
 * the perk follows the leader past the finish line: while a decided heat keeps running for the remaining runners
 * (§6.2), their camera must not drop the car that is leading it.
 */
export function frameLeadCar(cars: CarState[]): CarState | undefined {
  let front: CarState | undefined;
  for (const car of cars) {
    if (car.state === 'out') continue;
    if (front === undefined || car.progress > front.progress) front = car;
  }
  return front;
}

/**
 * Where the target has to sit on one axis for one car to be inside the frame, on the same projection `carIsInFrame`
 * uses (§5.3): same corners, same forgiveness margin, and the same height term — screen height is
 * `(y − desk)·cos(pitch) − (z − targetZ)·sin(pitch)`, so an airborne car (or one standing on the ruler bridge) needs a
 * lower z-target than the same car grounded. Computed from the ground quad instead, the rig believes it holds a
 * jumping lead while the frame does not, and the urgency never fires to catch it.
 *
 * This band is the *framing* language: "held" means the whole quad is inside the frame. It is deliberately stricter than
 * `carIsInFrame`, which is the *elimination* language of §5.3 — a trailer visible by a sliver is still racing, but it is
 * not being framed. `holdQuad = true` is the lead car's stricter band: the frame must contain the quad *plus
 * `camera.leadForwardBuffer` of desk ahead of its nose*, so leading is worth being fully visible with a car length of
 * road to see into, not a toe in the frame. The aim, the urgency, and the presented-target clamp all impose it on the
 * lead car only.
 */
function carIntervalOnAxis(
  car: CarState,
  axis: 'x' | 'z',
  frame: FrameSize,
  holdQuad = false,
): { lo: number; hi: number; center: number } {
  const margin = CFG.visibility.frameMargin;
  const fwd = forwardOf(car.heading);
  const buffer = holdQuad ? CFG.camera.leadForwardBuffer : 0;
  let xMin = Infinity;
  let xMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const corner of carCorners(car)) {
    xMin = Math.min(xMin, corner.x);
    xMax = Math.max(xMax, corner.x);
    zMin = Math.min(zMin, corner.z);
    zMax = Math.max(zMax, corner.z);
    if (buffer > 0) {
      xMin = Math.min(xMin, corner.x + fwd.x * buffer);
      xMax = Math.max(xMax, corner.x + fwd.x * buffer);
      zMin = Math.min(zMin, corner.z + fwd.z * buffer);
      zMax = Math.max(zMax, corner.z + fwd.z * buffer);
    }
  }
  if (axis === 'x') {
    const half = frame.w / 2 + margin;
    return { lo: xMax - half, hi: xMin + half, center: (xMin + xMax) / 2 };
  }
  // Screen space: sy = lift − z·sin(pitch) + targetZ·sin(pitch), with lift the car's height above the desk.
  // Full containment: the quad's screen-top corner must stay under +h/2 and its screen-bottom corner above −h/2.
  const half = frame.h / 2 + margin;
  const lift = (car.y - CFG.desk.topY) * COS_PITCH;
  const lo = zMax - (half + lift) / SIN_PITCH;
  const hi = zMin + (half - lift) / SIN_PITCH;
  return { lo, hi, center: (lo + hi) / 2 };
}

/** The cars this target actually holds inside the frame. */
function heldBy(target: number, intervals: CarInterval[]): CarInterval[] {
  return intervals.filter((iv) => target >= iv.lo && target <= iv.hi);
}

/**
 * Aim one axis at the pack, anchored on `base` (the centroid + travel bias), with the **lead car as a hard constraint**:
 * the frame is never allowed to sit where it does not hold the front of the pack. Being in the lead is worth a place on
 * screen (§5.2), and only the lead.
 *
 * 1. if every live car *can* be inside the frame at once, take the point nearest the anchor that does it — the lead is in
 *    that band too, so the pack-wide case is centred on the pack exactly as before;
 * 2. if the pack is wider than the frame — two cars on opposite lanes of the serpentine are 2–3 m apart against a
 *    1.8 m frame — the anchor alone would sit in the empty desk between them and put **both** out of vision. Then only the
 *    framings that **hold the lead car** compete, and inside that set: hold as many other cars as possible, then centre
 *    the cars held, then stay nearest where the frame already is (two sides of a too-wide pack both hold one car, and
 *    picking whichever is nearest the centroid each step makes the aim flip side to side, which the damped follow averages
 *    straight back into the empty middle).
 *
 * Ordering the car count *above* the centring term is what stops the rule becoming leader-follow: a framing that holds the
 * lead *and* a trailer, with the lead off-centre, beats a framing that holds the lead alone dead centre. The lead is
 * guaranteed a place in the frame, not the middle of it.
 */
function aimAxis(
  base: number,
  current: number,
  intervals: CarInterval[],
  frameHalf: number,
  deskHalf: number,
): number {
  const limit = deskLimit(frameHalf, deskHalf);
  const near = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));

  const lead = intervals.find((iv) => iv.front) ?? intervals[0]!;
  const holdsLead = (value: number): boolean => value >= lead.lo && value <= lead.hi;

  const allLo = Math.max(Math.max(...intervals.map((iv) => iv.lo)), -limit);
  const allHi = Math.min(Math.min(...intervals.map((iv) => iv.hi)), limit);
  if (allLo <= allHi) return near(base, allLo, allHi);

  // Candidate framings: the anchor, the nearest legal point for each car's hold band, each car's own centre, and the
  // midpoint of every pair of car centres. The centres and midpoints matter: the nearest point of a hold band puts the
  // held car **against the frame edge**, which is what a player reads as "the camera is off to one side".
  const candidates = [
    near(base, -limit, limit),
    ...intervals.map((iv) => near(base, Math.max(iv.lo, -limit), Math.min(iv.hi, limit))),
    ...intervals.map((iv) => near(iv.center, -limit, limit)),
  ];
  for (const a of intervals) {
    for (const b of intervals) {
      if (a === b) continue;
      candidates.push(near((a.center + b.center) / 2, -limit, limit));
    }
  }
  // The overlap of the lead car's hold band with every other car's, nearest the anchor: the framings that hold the lead
  // and, wherever that is possible, one more car with it. Without these the only lead-holding candidates left are the
  // lead's own centre and its band edge, both of which drop a trailer the frame could have held.
  for (const other of intervals) {
    if (other === lead) continue;
    const lo = Math.max(lead.lo, other.lo);
    const hi = Math.min(lead.hi, other.hi);
    if (lo <= hi) candidates.push(near(base, Math.max(lo, -limit), Math.min(hi, limit)));
  }

  /**
   * Holds the lead car; then holds the most cars; then **centres the cars it holds** (distance from the target to the
   * midpoint of the held cars); then stays nearest where the frame already is, so a too-wide pack is committed to one
   * side rather than flipping and being averaged back into the gap.
   */
  const score = (value: number): [number, number, number, number] => {
    const held = heldBy(value, intervals);
    const centre = held.length === 0 ? value : held.reduce((sum, iv) => sum + iv.center, 0) / held.length;
    return [
      holdsLead(value) ? 1 : 0,
      held.length,
      Math.abs(value - centre),
      Math.abs(value - current),
    ];
  };

  let best = candidates[0]!;
  let bestScore = score(best);
  for (const candidate of candidates) {
    const s = score(candidate);
    if (better(s, bestScore)) {
      best = candidate;
      bestScore = s;
    }
  }
  return best;

  /** the lead car held, then more cars held, then the held cars better centred, then less movement */
  function better(a: number[], b: number[]): boolean {
    for (let i = 0; i < a.length; i++) {
      const sign = i === 2 || i === 3 ? -1 : 1; // lower is better for the centring and movement terms
      if (a[i]! * sign !== b[i]! * sign) return a[i]! * sign > b[i]! * sign;
    }
    return false;
  }
}

/** One car's band of camera targets that keep it inside the frame on one axis, and the car's own centre. */
interface CarInterval {
  lo: number;
  hi: number;
  center: number;
  /** the interval belonging to the front of the pack — the car the frame is required to hold (§5.2) */
  front: boolean;
}

/**
 * The aim for both axes: the pack centroid anchor, moved only as far as holding the cars requires, and never to a
 * framing that leaves the lead car out of the frame (§5.2). The held set is every car still in the race — live or
 * finished — so the leader's place on screen survives their own finish while the heat runs on for the rest.
 */
export function aimAtPack(
  anchor: CameraTarget,
  current: CameraTarget,
  cars: CarState[],
  frame: FrameSize,
): CameraTarget {
  const held = cars.filter((car) => car.state !== 'out');
  if (held.length === 0) return clampTargetToDesk(anchor, frame);
  const front = frameLeadCar(held)!;
  const { halfX, halfZ } = frameFootprint(frame);
  const spans = held.map((car) => {
    const isFront = car.id === front.id;
    return {
      x: { ...carIntervalOnAxis(car, 'x', frame, isFront), front: isFront },
      z: { ...carIntervalOnAxis(car, 'z', frame, isFront), front: isFront },
    };
  });
  return {
    x: aimAxis(anchor.x, current.x, spans.map((s) => s.x), halfX, CFG.desk.halfX),
    z: aimAxis(anchor.z, current.z, spans.map((s) => s.z), halfZ, CFG.desk.halfZ),
  };
}

export class CameraRig {
  private target: CameraTarget = { x: 0, z: 0 };
  private primed = false;
  /** the frame the rig last saw, so a reset can clamp to the desk before the first update does */
  private lastFrame: FrameSize = { w: CFG.camera.frameW, h: CFG.camera.frameH };

  /**
   * Follow rule (§5.2).
   *
   * `camera.mode = 'centroid'` (the current game) holds the frame on the average centrepoint of the cars still
   * racing, biased along the pack's travel, and never at a framing that leaves the lead car — the live car with the
   * highest track progress — out of the frame. `camera.mode = 'leader'` is the M5 rule — leader + back bias +
   * lookahead — kept so the two framings can be raced against each other.
   */
  update(
    cars: CarState[],
    leader: CarState | undefined,
    frame: FrameSize,
    dt: number,
  ): CameraTarget {
    this.lastFrame = frame;
    const desired = this.desired(cars, leader);
    if (!desired) return { x: this.target.x, z: this.target.z };

    if (!this.primed) {
      this.target = desired;
      this.primed = true;
    } else {
      // Critically damped follow, no teleporting. The follow runs faster in the states where sitting still is the
      // problem: the frame does not hold the lead car (the one car it must hold), or it has drifted further from the
      // pack's centrepoint than `camera.centreTolerance` — a pack strung out across the serpentine changes shape faster than
      // ω = 7 /s crosses the desk, and a camera that lags that badly reads as "the viewport is off to one side".
      const cam = CFG.camera;
      let urgent = false;
      if (cam.mode === 'centroid') {
        const pack = packOf(cars);
        urgent =
          !this.holdsLeadCar(cars, frame) ||
          (pack !== undefined && Math.hypot(this.target.x - pack.x, this.target.z - pack.z) > cam.centreTolerance);
      }
      const omega = cam.followOmega * (urgent ? cam.emptyFrameUrgency : 1);
      const k = 1 - Math.exp(-omega * dt);
      this.target.x += (desired.x - this.target.x) * k;
      this.target.z += (desired.z - this.target.z) * k;
      // The follow is a lagged follower of an aim that holds the lead; the damped follow can still lag the *presented*
      // target out of the lead's band at exactly the frames where the aim parked the band against the frame edge.
      // The lead hold is therefore a hard constraint on the target the rig presents, not only on the aim it seeks:
      // clamping into the lead's band with `leadHoldMargin` of slack means follow lag can never put the lead car over
      // the frame edge, and the out-of-view clock (§5.3) never sees the lead it promised.
      this.enforceLeadHold(cars, frame);
    }
    return { x: this.target.x, z: this.target.z };
  }

  /** Is the front car *fully* inside the presented frame, with its forward buffer, per the lead-hold rule (§5.2)? */
  private holdsLeadCar(cars: CarState[], frame: FrameSize): boolean {
    const lead = frameLeadCar(cars);
    if (!lead) return true; // nobody racing: nothing to hold, nothing to urge back
    const x = carIntervalOnAxis(lead, 'x', frame, true);
    const z = carIntervalOnAxis(lead, 'z', frame, true);
    return this.target.x >= x.lo && this.target.x <= x.hi && this.target.z >= z.lo && this.target.z <= z.hi;
  }

  /**
   * Pull the presented target back into the lead car's hold band, keeping `camera.leadHoldMargin` of slack inside it
   * so the lag between the aim and the follow cannot undo the clamp on the next tick. When the desk-edge limit makes
   * the slack band unreachable it falls back to the plain band, and when even that is unreachable (the limit forbids
   * any framing that holds the lead) it leaves the target where the aim already chose the closest legal framing.
   */
  private enforceLeadHold(cars: CarState[], frame: FrameSize): void {
    const lead = frameLeadCar(cars);
    if (!lead) return;
    const slack = CFG.camera.leadHoldMargin;
    const { halfZ } = frameFootprint(frame);
    const clampAxis = (value: number, iv: { lo: number; hi: number }, limit: number): number => {
      const lo = Math.max(iv.lo + slack, -limit);
      const hi = Math.min(iv.hi - slack, limit);
      if (lo <= hi) return Math.max(lo, Math.min(hi, value));
      const lo0 = Math.max(iv.lo, -limit);
      const hi0 = Math.min(iv.hi, limit);
      return lo0 <= hi0 ? Math.max(lo0, Math.min(hi0, value)) : value;
    };
    this.target.x = clampAxis(this.target.x, carIntervalOnAxis(lead, 'x', frame, true), deskLimit(frame.w / 2, CFG.desk.halfX));
    this.target.z = clampAxis(this.target.z, carIntervalOnAxis(lead, 'z', frame, true), deskLimit(halfZ, CFG.desk.halfZ));
  }

  /** The un-smoothed point the rig is aiming at, clamped onto the desk. */
  private desired(cars: CarState[], leader: CarState | undefined): CameraTarget | undefined {
    const cam = CFG.camera;
    if (cam.mode === 'leader') {
      const car = leader ?? cars.find((c) => c.state === 'live');
      if (!car) return undefined;
      const fwd = forwardOf(car.heading);
      let x = car.pos.x - fwd.x * cam.backBias;
      let z = car.pos.z - fwd.z * cam.backBias;
      const speed = Math.hypot(car.vx, car.vz);
      if (speed > 1e-4) {
        const scale = Math.min(cam.lookaheadMax, speed * cam.lookaheadTime) / speed;
        x += car.vx * scale;
        z += car.vz * scale;
      }
      return clampTargetToDesk({ x, z }, this.lastFrame);
    }

    const pack = packOf(cars);
    if (!pack) {
      // nobody is racing: frame whatever is left on the desk rather than the void
      if (!leader) return undefined;
      return clampTargetToDesk({ x: leader.pos.x, z: leader.pos.z }, this.lastFrame);
    }

    // The pack has no single heading — the cars point different ways — so its travel direction is its average
    // velocity: the frame sits `backBias` behind that and reaches `lookahead` ahead of it, exactly as the leader
    // rule did, so a moving pack is framed where it is going rather than where it was.
    let x = pack.x;
    let z = pack.z;
    const speed = Math.hypot(pack.vx, pack.vz);
    if (speed > 1e-4) {
      const reach = Math.min(cam.lookaheadMax, speed * cam.lookaheadTime) - cam.backBias;
      x += (pack.vx / speed) * reach;
      z += (pack.vz / speed) * reach;
    }
    // the centroid is the anchor, not a fixed answer: two cars on opposite lanes are ~2 m apart against a 1.8 m
    // frame, and the average of them is the empty desk between them. `aimAtPack` moves the frame the least distance
    // that still holds the cars it is aimed at, and never leaves the lead car out.
    return aimAtPack({ x, z }, this.target, cars, this.lastFrame);
  }

  /** The target the camera is currently at, used as the input for the out-of-view rule (§5.3). */
  current(): CameraTarget {
    return { x: this.target.x, z: this.target.z };
  }

  reset(x: number, z: number): void {
    const clamped = clampTargetToDesk({ x, z }, this.lastFrame);
    this.target.x = clamped.x;
    this.target.z = clamped.z;
    this.primed = true;
  }

  /** Before the race starts the camera frames the whole pack, not a leader (§5.2). */
  resetToPack(cars: CarState[]): void {
    const pack = packOf(cars);
    if (!pack) {
      this.primed = false;
      return;
    }
    this.reset(pack.x, pack.z);
  }
}

/**
 * Places the orthographic camera on the fixed 52° rig (§5.1): the camera translates only, it never yaws or
 * rotates. Frustum height in camera space maps to `h / sin(pitch)` of desk depth.
 */
export function applyCamera(
  camera: OrthographicCamera,
  frame: Frame,
  target: CameraTarget,
): void {
  const cam = CFG.camera;
  const pitch = cam.pitchDeg * DEG_TO_RAD;

  camera.left = -frame.w / 2;
  camera.right = frame.w / 2;
  camera.top = frame.h / 2;
  camera.bottom = -frame.h / 2;
  camera.near = 0.1;
  camera.far = 40;
  camera.updateProjectionMatrix();

  camera.position.set(
    target.x,
    CFG.desk.topY + Math.sin(pitch) * cam.distance,
    target.z + Math.cos(pitch) * cam.distance,
  );
  camera.lookAt(target.x, CFG.desk.topY, target.z);
}
