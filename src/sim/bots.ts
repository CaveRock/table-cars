import { CFG } from '../config';
import { forwardOf, rightOf } from './car';
import { frameKeepScale, followTrackIntent, tightestCurvatureAhead, wrapAngle } from './driverAssist';
import type { PropDef } from './props';
import type { Rng } from './rng';
import type { Track } from './track';
import type { CarState, Intent } from './types';

/**
 * The bot driver (§9), live since M6. One "Standard" difficulty: a centreline follower with seeded racing-line and
 * pace noise, an avoidance rule, a shove guard, a bounded aggression bias, and the deliberate anti-camera exception
 * (`frameKeepScale`, `driverAssist.ts`) that eases a bot back toward the frame instead of letting it be eliminated.
 *
 * Everything here is driver layer: a bot only ever scales its *own* pace target and steering. It gets no catch-up
 * assist (§5.5) and touches no sim dynamics, so a bot can never become unbeatable.
 */

/** A bot's seeded persona (§9): no two bots drive the same line at the same pace. */
export interface BotProfile {
  /** base pace as a fraction of the corner-speed limit, with the seeded ±3 % noise */
  speedScale: number;
  /** preferred distance beside the centreline, metres */
  lineOffset: number;
  /** the seeded aggression dice (`bot.aggression`): this bot presses rivals' flanks in corners */
  presses: boolean;
  /** driver memory for the stuck recovery (§9): steps pinned at a standstill, the reverse manoeuvre countdown, and how
   * many times this bot has had to unstick this heat (each repeat runs the reverse longer — a bot that unstuck and
   * then pinned again is in a pocket its straight pursuit keeps driving it back into) */
  stuckSteps: number;
  reverseSteps: number;
  stuckEpisodes: number;
}

export function createBotProfiles(count: number, rng: Rng): BotProfile[] {
  const B = CFG.bots;
  const profiles: BotProfile[] = [];
  for (let i = 0; i < count; i++) {
    profiles.push({
      speedScale: B.paceScale * (1 + (rng() * 2 - 1) * B.speedNoise),
      lineOffset: (rng() * 2 - 1) * B.lineOffset,
      presses: rng() < B.aggression,
      stuckSteps: 0,
      reverseSteps: 0,
      stuckEpisodes: 0,
    });
  }
  return profiles;
}

/** A rival's position in the car's own frame: metres ahead (+) or behind (−), and lateral offset. */
interface Relative {
  rival: CarState;
  lon: number;
  lat: number;
}

function relativeTo(car: CarState, rival: CarState): Relative {
  const f = forwardOf(car.heading);
  const r = rightOf(car.heading);
  const dx = rival.pos.x - car.pos.x;
  const dz = rival.pos.z - car.pos.z;
  return { rival, lon: dx * f.x + dz * f.z, lat: dx * r.x + dz * r.z };
}

/** The nearest live rival inside a forward band, or none. */
function nearestInBand(car: CarState, rivals: CarState[], front: number, back: number): Relative | undefined {
  let best: Relative | undefined;
  for (const rival of rivals) {
    const rel = relativeTo(car, rival);
    if (rel.lon > back && rel.lon <= front && (!best || rel.lon < best.lon)) best = rel;
  }
  return best;
}

/** A rival closing on the car from behind fast enough to matter (§9: ease off before a corner exit shove). */
function closingBehind(car: CarState, rivals: CarState[], range: number): boolean {
  const f = forwardOf(car.heading);
  for (const rival of rivals) {
    const rel = relativeTo(car, rival);
    if (rel.lon < -range || rel.lon > -0.02) continue;
    const closing = (car.vx - rival.vx) * f.x + (car.vz - rival.vz) * f.z;
    if (closing > CFG.bots.shoveClosing) return true;
  }
  return false;
}

/**
 * One bot's intent for one sim step (§9):
 *
 * - **drive**: `followTrackIntent` with the persona's line offset and a pace capped at
 *   `bot.paceScale × min(topSpeed, corner speed)` — the same √(grip/curvature) limit the car itself obeys (§8.2);
 * - **gap respect**: the nearest car ahead closer than `bot.gapRespect` scales the pace down rather than ramming it,
 *   and a rival actually blocking the line with closing speed over `bot.ramBrakeClosing` gets braked for outright;
 * - **awareness**: a rival within `bot.avoidGap` (centre-to-centre) of the planned path is driven around on the
 *   side that moves the bot further from it;
 * - **aggression** (`bot.aggression` of the bots): in a corner it sits on the rival's flank, and it bumps a car that
 *   is teetering at an edge — but never at the cost of the bot's own safety;
 * - **shove guard**: a rival closing fast from behind eases the throttle before a corner exit;
 * - **anti-edge rule**: a bot never accelerates into an open desk edge — it brakes and turns inward instead.
 *   This is what makes *falling off the table* the only way a bot leaves a heat (§9);
 * - **prop-aware line**: `followTrackIntent` is handed the desk's props, so the aim point it chases is moved off any
 *   `solid` or `rail` it would otherwise drive straight into (see the blocked-aim rule there). Passing `props` is what
 *   enables this; a harness that drives bots without the desk's prop list gets the pre-M7 driver.
 * - **stuck recovery**: pinned against stationery at a standstill for `bot.stuckTime`, the bot reverses *back onto the
 *   lane it came from* for `bot.reverseTime` — longer on each repeat — and then drives normally again; faster,
 *   `bots.offFrameStuckTime`, once the car is already off frame, because the frame-keeping easing cannot do anything
 *   to a car that is not moving.
 */
export function botIntent(
  car: CarState,
  profile: BotProfile,
  cars: CarState[],
  track: Track,
  cameraLeader: CarState | undefined,
  topSpeed: number = CFG.car.topSpeed,
  props?: PropDef[] | undefined,
): Intent {
  const B = CFG.bots;
  const rivals = cars.filter((c) => c.id !== car.id && c.state === 'live');
  const f = forwardOf(car.heading);
  const r = rightOf(car.heading);

  // stuck recovery (§9): a bot grinding a throttle against an obstacle never gets out on its own, and a parked
  // car is the one thing that makes the camera leave it behind. Pinned under 0.15 m/s for `bots.stuckTime`,
  // the bot reverses out for `bots.reverseTime` and then drives normally again — faster, `bots.offFrameStuckTime`,
  // once the car is already off frame, because the frame-keeping easing cannot do anything to a car that is not moving.
  //
  // The 0.15 m/s is a fraction of the §14 car, so it moves with the heat's pace dial (§12): at 10 % pace a bot's *normal*
  // speed is ~0.18 m/s, and an absolute threshold would have every bot in a slow heat convinced it is pinned and reversing.
  const stuckSpeed = 0.15 * (topSpeed / CFG.car.topSpeed);
  const unstickAfter = car.onScreen ? B.stuckTime : B.offFrameStuckTime;
  profile.stuckSteps =
    car.grounded && !car.falling && car.speed < stuckSpeed
      ? profile.stuckSteps + 1
      : Math.max(0, profile.stuckSteps - 6);
  if (profile.stuckSteps > Math.round(unstickAfter / CFG.physics.dt)) {
    profile.stuckSteps = 0;
    profile.stuckEpisodes++;
    // escalation: a bot that has to unstick again has just re-entered the same pocket, so the reverse runs longer
    // each time (capped at ×3). Paired with the steered reverse below this converges out of any pocket; on its own
    // the bot oscillated — reverse out, re-drive the same pursuit line, pin on the same obstacle, forever.
    profile.reverseSteps = Math.round((B.reverseTime * Math.min(3, profile.stuckEpisodes)) / CFG.physics.dt);
  }
  if (profile.reverseSteps > 0) {
    profile.reverseSteps--;
    // the reverse is **steered**, not straight back: aim the car's rear at the lane centreline behind it, so the
    // manoeuvre walks the car back out along the road it came in on instead of reversing straight along the axis
    // it is pinned on and re-parking against the same obstacle the moment the line resumes.
    const n = track.samples.length;
    const back = track.samples[(car.trackIndex - Math.round(0.6 / track.spacing) + n) % n]!;
    // the heading whose nose points *away* from that spot — reversing then tracks the car back toward it
    const away = Math.atan2(car.pos.x - back.x, -(car.pos.z - back.z));
    const err = wrapAngle(away - car.heading);
    // reversing inverts steering authority (`dir = −1` in stepCar), so the steer that rotates the nose toward
    // `away` is the negated pursuit of it
    return { throttle: 0, brake: 1, steer: Math.max(-1, Math.min(1, -err * 2)) };
  }

  let line = profile.lineOffset;
  // frame-keeping (§9) is driver-layer only: it scales the bot's own target pace, never the sim
  let speedScale = profile.speedScale * frameKeepScale(car, cameraLeader, 1);

  let ramBrake = 0; // > 0: metres/s of closing speed on a blocking rival that the bot must brake off
  const ahead = nearestInBand(car, rivals, B.avoidRange, 0.02);
  if (ahead) {
    const { rival, lat } = ahead;
    if (ahead.lon < B.gapRespect) speedScale *= Math.max(0.4, ahead.lon / B.gapRespect);

    const blocking = Math.abs(lat) < B.avoidGap;
    const closing = (car.vx - rival.vx) * f.x + (car.vz - rival.vz) * f.z;
    // a car is only ever teetering on a lethal desk (§8.6), so the flag alone is the whole condition
    const teeteringRival = rival.teetering;
    const inCorner = tightestCurvatureAhead(track, car.trackIndex, 0.8) > B.cornerCurvature;

    if (profile.presses && (teeteringRival || (inCorner && ahead.lon <= B.avoidRange))) {
      // the aggression bias (§9): shadow the rival's inside flank, and lean into a car already teetering
      line = lat - Math.sign(lat || 1) * 0.08;
    } else if (blocking) {
      // awareness (§9): pass on the side that clears the rival, with enough room for two cars' width
      const side = lat >= 0 ? -1 : 1;
      line = lat + side * (B.avoidGap + CFG.desk.carHalfWidth * 2);
      // brake rather than ram: scaling the pace target cannot kill speed already built up, braking can
      if (closing > B.ramBrakeClosing) ramBrake = closing;
    }
  }

  if (closingBehind(car, rivals, B.shoveWatch)) speedScale *= 0.85;

  const intent = followTrackIntent(car, track, {
    speedScale,
    lineOffset: line,
    topSpeed,
    props,
    aimClearProx: B.aimClearProx,
    aimClearSpeed: B.aimClearSpeed,
    aimClearScaled: B.aimClearScaled,
  });

  // the anti-edge rule (§9): driving toward an edge this closely means braking, not throttle
  let outwardX = 0;
  let outwardZ = 0;
  let distToEdge = Infinity;
  if (car.pos.x >= 0) {
    outwardX = 1;
    distToEdge = CFG.desk.halfX - car.pos.x;
  } else {
    outwardX = -1;
    distToEdge = CFG.desk.halfX + car.pos.x;
  }
  if (CFG.desk.halfZ - Math.abs(car.pos.z) < distToEdge) {
    outwardX = 0;
    outwardZ = car.pos.z >= 0 ? 1 : -1;
    distToEdge = CFG.desk.halfZ - Math.abs(car.pos.z);
  }
  const drivingIntoEdge = f.x * outwardX + f.z * outwardZ; // 1 = straight at the nearest edge, 0 = along it
  if (distToEdge < 0.35 && drivingIntoEdge > 0.55 && car.speed > 0.4) {
    // turn inward: steer against the side the edge sits on, hard
    const inward = -(outwardX * r.x + outwardZ * r.z);
    return {
      throttle: 0,
      brake: Math.min(1, 0.4 + car.speed),
      steer: Math.max(-1, Math.min(1, intent.steer * 0.25 - Math.sign(inward || 1) * 0.75)),
    };
  }

  if (ramBrake > 0) {
    // keep the aim that threads past the rival; only the longitudinal half of the intent changes
    return { throttle: 0, brake: Math.max(intent.brake, Math.min(1, ramBrake * 0.7)), steer: intent.steer };
  }

  return intent;
}
