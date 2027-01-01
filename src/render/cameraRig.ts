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
 * Where the target has to sit on one axis for one car to be inside the frame: the frame's edge has to reach the
 * car's far corner and its near corner. Matches `carIsInFrame` (§5.3), including its forgiveness margin.
 */
function carInterval(corners: { x: number; z: number }[], axis: 'x' | 'z', frameHalf: number): { lo: number; hi: number; center: number } {
  const at = (c: { x: number; z: number }): number => (axis === 'x' ? c.x : c.z);
  let min = Infinity;
  let max = -Infinity;
  for (const corner of corners) {
    min = Math.min(min, at(corner));
    max = Math.max(max, at(corner));
  }
  const margin = CFG.visibility.frameMargin;
  return { lo: max - frameHalf - margin, hi: min + frameHalf + margin, center: (min + max) / 2 };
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
 * framing that leaves the lead car out of the frame (§5.2).
 */
export function aimAtPack(
  anchor: CameraTarget,
  current: CameraTarget,
  cars: CarState[],
  frame: FrameSize,
): CameraTarget {
  const live = cars.filter((car) => car.state === 'live');
  if (live.length === 0) return clampTargetToDesk(anchor, frame);
  const { halfX, halfZ } = frameFootprint(frame);
  let front = live[0]!;
  for (const car of live) if (car.progress > front.progress) front = car;
  const spans = live.map((car) => {
    const corners = carCorners(car);
    const isFront = car.id === front.id;
    return {
      x: { ...carInterval(corners, 'x', halfX), front: isFront },
      z: { ...carInterval(corners, 'z', halfZ), front: isFront },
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
    }
    return { x: this.target.x, z: this.target.z };
  }

  /** Is the car at the front of the pack fully inside the frame the rig is presenting right now? (§5.2, §5.3) */
  private holdsLeadCar(cars: CarState[], frame: FrameSize): boolean {
    const { halfX, halfZ } = frameFootprint(frame);
    let lead: CarState | undefined;
    for (const car of cars) {
      if (car.state === 'live' && (lead === undefined || car.progress > lead.progress)) lead = car;
    }
    if (!lead) return true; // nobody racing: nothing to hold, nothing to urge back
    const x = carInterval(carCorners(lead), 'x', halfX);
    const z = carInterval(carCorners(lead), 'z', halfZ);
    return this.target.x >= x.lo && this.target.x <= x.hi && this.target.z >= z.lo && this.target.z <= z.hi;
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
