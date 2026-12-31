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
  /** vertical state, unused until ramps land in M4 */
  y: number;
  vy: number;
  grounded: boolean;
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
  /** false until the car crosses the start/finish line once: the grid sits behind it, so that first crossing arms lap 1 */
  lapArmed: boolean;
  /** every gate so far crossed in the right order and the right direction; if false the lap will not count */
  lapClean: boolean;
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
  /** out-of-view timer in seconds, 0..grace (§5.4). Elimination itself lands in M5. */
  oov: number;
  onScreen: boolean;
}

export function idleIntent(): Intent {
  return { throttle: 0, brake: 0, steer: 0 };
}
