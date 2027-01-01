import type { PropKind } from './props';

export interface Vec2 {
  x: number;
  z: number;
}

/** Per-car control intent, consumed by the sim. Never raw device data (§3.2). */
export interface Intent {
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
  /** -1..1 */
  steer: number;
}

export interface CarState {
  id: number;
  pos: Vec2;
  /** yaw in radians; 0 = driving away from the camera (up-screen), + = turning right */
  heading: number;
  /** world-space velocity */
  vx: number;
  vz: number;
  yawRate: number;
  /** vertical state (§8.3–§8.4): height above the desk plane, vertical velocity, and whether the car is airborne */
  y: number;
  vy: number;
  grounded: boolean;
  /** seconds spent in the air since the last landing */
  airTime: number;
  /** surface the car is standing on, written every step by `surfaceAt` (HUD / render / bots) */
  surfaceId: string | null;
  surfaceKind: PropKind | null;
  /** height of that surface's top face, and the grip multiplier it provides (§8.3) */
  surfaceHeight: number;
  surfaceGripMul: number;
  /** sim time until which the car keeps the reduced grip it earns from a hard landing */
  landingUntil: number;
  /** derived, written by stepCar each sim step (HUD / render / future bots) */
  vLong: number;
  vLat: number;
  /** lateral velocity beyond the grip limit — how much the car is sliding */
  sliding: number;
  speed: number;
  /** last steering input, for visual wheel steer only */
  steerVisual: number;
  lastHit: number;
  state: 'live' | 'finished' | 'out';
  outReason?: 'offscreen' | 'fell' | 'dnf';
  /** arc-length progress along the track loop, monotonic across laps (§7.1) */
  progress: number;
  /** last nearest-sample index and its arc length: the local search window for track progress */
  trackIndex: number;
  trackS: number;
  /** completed laps that passed every checkpoint in order (§7.1). Progress keeps counting either way. */
  laps: number;
  /** index of the next checkpoint gate this car owes; gates must be crossed in order (§7.1) */
  nextGate: number;
  /** which side of each gate line the car was last seen on (-1 before, +1 past, 0 on it): makes a crossing a change of side */
  gateSides: number[];
  /** false until the car crosses the start/finish line once: the grid sits behind it, so that first crossing arms lap 1 */
  lapArmed: boolean;
  /** every gate so far crossed in the right order and the right direction; if false the lap will not count */
  lapClean: boolean;
  /** one flag per checkpoint gate: true when this lap attempt passed a later gate without passing this one (§7.1). Read by the HUD chip strip */
  missedGates: boolean[];
  /** sim time the counted lap began */
  lapStartedAt: number;
  lastLap: number;
  bestLap: number;
  finishedAt?: number;
  finishPosition?: number;
  /** set when the race ends with this car still running, winner by default (§6.2) */
  walkover?: boolean;
  /** HUD flashes: visible while sim time is below these values (§12) */
  missedGateUntil: number;
  wrongWayUntil: number;
  /** where and when the car went out, for standings order (§6.2) */
  outAt?: number;
  outProgress?: number;
  /** out-of-view timer in seconds, 0..grace (§5.4); reaching grace eliminates the car (`OUT OF VIEW`) */
  oov: number;
  onScreen: boolean;
  /** human-driven cars are eligible for the catch-up assist (§5.5); bot-driven cars set this false (§9) */
  human: boolean;
  /** live assist strength 0..1 (§5.5), written every step by `sim/assist.ts`; 0 disables the bonuses */
  assist: number;
  /**
   * SAFE DESK (§7.6): sim time until which this car carries the grip penalty of its latest rescue, and the
   * window during which the HUD flashes `RESCUED`. 0 when never rescued.
   */
  rescuedUntil: number;
  /** 1–2 support samples left on the desk: grip halved, and the next hard contact tips the car out (§8.6) */
  teetering: boolean;
  /** the support test lost the desk: the car falls, with no grip and no steering (§8.6) */
  falling: boolean;
}

export function idleIntent(): Intent {
  return { throttle: 0, brake: 0, steer: 0 };
}
