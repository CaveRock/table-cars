import { CFG } from '../config';
import { carCorners } from './car';
import { carHasSupport } from './fall';
import type { CarState } from './types';

export interface DeskContact {
  /** a real impact: bounced, lost speed, hit stun applied */
  hit: boolean;
  /** running along the edge: position clamped, normal velocity killed, no bounce and no stun */
  scraped: boolean;
  /** SAFE DESK (§7.6): the car was pulled back onto the desk — speed cut, grip penalty, `RESCUED` flash */
  rescued: boolean;
  fell: boolean;
  teetering: false;
}

/**
 * Desk boundary handling for the containment modes.
 *
 * - edgeMode 'lethal' (spec default, §8.6 — live since M5): no containment at all. The support test,
 *   teetering and falling are owned by `sim/fall.ts`, and this function does nothing in that mode.
 * - edgeMode 'walls'  : solid bumper containment. No longer a game mode — kept so the §8.5 impact/scrape
 *   rules stay testable against a desk that cannot kill.
 * - edgeMode 'safe'   (§7.6, live since M6): containment with the `rescue()` rule (§8.6). A car driven off an
 *   edge is re-projected `rescue.inset` inside it with its outward velocity killed, keeps `rescue.speedMul` of
 *   its speed and takes `rescue.gripMul` of grip for `rescue.gripTime` — a `RESCUED` flash, no fall, no elimination.
 *   Pressing *along* an edge stays a scrape: clamp only, no penalty, so an edge-running car is not punished per step.
 *
 * Impacts are split from scrapes (§8.5): only a contact with real closing speed bounces and stuns (or rescues),
 * so a car running along an edge does not sit in permanent hit stun.
 */
export type DeskEdgeMode = 'walls' | 'lethal' | 'safe';

interface Extent {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function deskExtent(car: CarState): Extent {
  const corners = carCorners(car);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minZ = Math.min(minZ, c.z);
    maxZ = Math.max(maxZ, c.z);
  }
  return { minX, maxX, minZ, maxZ };
}

export function resolveDeskEdges(
  car: CarState,
  time: number,
  mode: DeskEdgeMode = CFG.desk.edgeMode,
): DeskContact {
  if (mode === 'lethal') {
    // Lethal edges are not contained: sim/fall.ts decides who teeters and who falls.
    return { hit: false, scraped: false, rescued: false, fell: false, teetering: false };
  }

  const { halfX, halfZ, minContactSpeed } = CFG.desk;
  const e = deskExtent(car);
  const contact: DeskContact = { hit: false, scraped: false, rescued: false, fell: false, teetering: false };

  if (mode === 'safe') {
    // §8.6 rescue: every crossed edge pulls the whole car back `inset` inside it and kills the outward velocity.
    // The speed/grip penalty fires only on a real crossing (closing above `minContactSpeed`), the same split §8.5
    // uses for hits vs scrapes — a car leaning on an edge is clamped, not punished every step.
    const inset = CFG.rescue.inset;
    let crossed = false;
    let hard = false;
    if (e.maxX > halfX) {
      car.pos.x -= e.maxX - halfX + inset;
      if (car.vx > 0) {
        hard = hard || car.vx > minContactSpeed;
        car.vx = 0;
        crossed = true;
      }
    }
    if (e.minX < -halfX) {
      car.pos.x += -halfX - e.minX + inset;
      if (car.vx < 0) {
        hard = hard || car.vx < -minContactSpeed;
        car.vx = 0;
        crossed = true;
      }
    }
    if (e.maxZ > halfZ) {
      car.pos.z -= e.maxZ - halfZ + inset;
      if (car.vz > 0) {
        hard = hard || car.vz > minContactSpeed;
        car.vz = 0;
        crossed = true;
      }
    }
    if (e.minZ < -halfZ) {
      car.pos.z += -halfZ - e.minZ + inset;
      if (car.vz < 0) {
        hard = hard || car.vz < -minContactSpeed;
        car.vz = 0;
        crossed = true;
      }
    }
    if (crossed) {
      contact.scraped = !hard;
      if (hard) {
        applyRescue(car, time);
        contact.rescued = true;
      }
    }
    return contact;
  }

  // 'walls': the containment test harness (§8.5) — bumper bounce above the scrape threshold, clamp below it.
  const { edgeRestitution: rest, edgeSpeedKeep } = CFG.desk;
  if (e.maxX > halfX) {
    car.pos.x -= e.maxX - halfX;
    if (car.vx > minContactSpeed) {
      car.vx = -car.vx * rest;
      contact.hit = true;
    } else if (car.vx > 0) {
      car.vx = 0;
      contact.scraped = true;
    }
  }
  if (e.minX < -halfX) {
    car.pos.x += -halfX - e.minX;
    if (car.vx < -minContactSpeed) {
      car.vx = -car.vx * rest;
      contact.hit = true;
    } else if (car.vx < 0) {
      car.vx = 0;
      contact.scraped = true;
    }
  }
  if (e.maxZ > halfZ) {
    car.pos.z -= e.maxZ - halfZ;
    if (car.vz > minContactSpeed) {
      car.vz = -car.vz * rest;
      contact.hit = true;
    } else if (car.vz > 0) {
      car.vz = 0;
      contact.scraped = true;
    }
  }
  if (e.minZ < -halfZ) {
    car.pos.z += -halfZ - e.minZ;
    if (car.vz < -minContactSpeed) {
      car.vz = -car.vz * rest;
      contact.hit = true;
    } else if (car.vz < 0) {
      car.vz = 0;
      contact.scraped = true;
    }
  }

  if (contact.hit) {
    car.vx *= edgeSpeedKeep;
    car.vz *= edgeSpeedKeep;
    car.lastHit = time;
  }
  return contact;
}

/**
 * The rescue penalty itself (§8.6): 20 % of the speed gone, 0.4 s of reduced grip (applied by `sim/state.ts`
 * while `time < car.rescuedUntil`), and the window during which the HUD flashes `RESCUED`. It never stuns —
 * a rescue is a cost, not a crash — and it never eliminates.
 */
export function applyRescue(car: CarState, time: number): void {
  car.vx *= CFG.rescue.speedMul;
  car.vz *= CFG.rescue.speedMul;
  car.rescuedUntil = time + CFG.rescue.gripTime;
}

/**
 * SAFE DESK, airborne case (§7.6): "ramps and jumps stay live in SAFE mode; overshooting a jump is rescued the
 * same way". A car in the air with no support sample on the desk is dragged back inside the edge; when it drops
 * to desk height it lands there, with the full rescue cost. In lethal mode this is exactly the void-fall path —
 * `state.ts` only calls this in containment modes. Returns true when the car was rescued.
 */
export function rescueOffDeskAirborne(car: CarState, time: number): boolean {
  if (car.grounded || carHasSupport(car)) return false;

  const { halfX, halfZ } = CFG.desk;
  const inset = CFG.rescue.inset;
  const e = deskExtent(car);
  // re-project the whole car back over the desk, inset clear of the edge it flew past
  if (e.maxX > halfX) car.pos.x -= e.maxX - halfX + inset;
  else if (e.minX < -halfX) car.pos.x += -halfX - e.minX + inset;
  if (e.maxZ > halfZ) car.pos.z -= e.maxZ - halfZ + inset;
  else if (e.minZ < -halfZ) car.pos.z += -halfZ - e.minZ + inset;

  if (car.y <= CFG.desk.topY) {
    car.y = CFG.desk.topY;
    car.vy = 0;
    car.grounded = true;
    car.airTime = 0;
  }
  applyRescue(car, time);
  return true;
}
