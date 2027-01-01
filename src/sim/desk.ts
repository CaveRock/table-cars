import { CFG } from '../config';
import { carCorners } from './car';
import type { CarState } from './types';

export interface DeskContact {
  /** a real impact: bounced, lost speed, hit stun applied */
  hit: boolean;
  /** running along the edge: position clamped, normal velocity killed, no bounce and no stun */
  scraped: boolean;
  fell: boolean;
  teetering: boolean;
}

/**
 * Desk boundary handling for the containment modes.
 *
 * - edgeMode 'lethal' (spec default, §8.6 — live since M5): no containment at all. The support test,
 *   teetering and falling are owned by `sim/fall.ts`, and this function does nothing in that mode.
 * - edgeMode 'walls'  : solid bumper containment. No longer a game mode — kept so the §8.5 impact/scrape
 *   rules stay testable against a desk that cannot kill.
 * - edgeMode 'safe'   (§7.6): containment now; the rescue rule (`rescue()`, §8.6) lands with SAFE DESK in M6.
 *
 * Impacts are split from scrapes (§8.5): only a contact with real closing speed bounces and stuns, so a car
 * running along an edge does not sit in permanent hit stun.
 */
export type DeskEdgeMode = 'walls' | 'lethal' | 'safe';

export function resolveDeskEdges(
  car: CarState,
  time: number,
  mode: DeskEdgeMode = CFG.desk.edgeMode,
): DeskContact {
  if (mode === 'lethal') {
    // Lethal edges are not contained: sim/fall.ts decides who teeters and who falls.
    return { hit: false, scraped: false, fell: false, teetering: false };
  }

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

  const { halfX, halfZ, edgeRestitution: rest, edgeSpeedKeep, minContactSpeed } = CFG.desk;
  let hit = false;
  let scraped = false;

  if (maxX > halfX) {
    car.pos.x -= maxX - halfX;
    if (car.vx > minContactSpeed) {
      car.vx = -car.vx * rest;
      hit = true;
    } else if (car.vx > 0) {
      car.vx = 0;
      scraped = true;
    }
  }
  if (minX < -halfX) {
    car.pos.x += -halfX - minX;
    if (car.vx < -minContactSpeed) {
      car.vx = -car.vx * rest;
      hit = true;
    } else if (car.vx < 0) {
      car.vx = 0;
      scraped = true;
    }
  }
  if (maxZ > halfZ) {
    car.pos.z -= maxZ - halfZ;
    if (car.vz > minContactSpeed) {
      car.vz = -car.vz * rest;
      hit = true;
    } else if (car.vz > 0) {
      car.vz = 0;
      scraped = true;
    }
  }
  if (minZ < -halfZ) {
    car.pos.z += -halfZ - minZ;
    if (car.vz < -minContactSpeed) {
      car.vz = -car.vz * rest;
      hit = true;
    } else if (car.vz < 0) {
      car.vz = 0;
      scraped = true;
    }
  }

  if (hit) {
    car.vx *= edgeSpeedKeep;
    car.vz *= edgeSpeedKeep;
    car.lastHit = time;
  }
  return { hit, scraped, fell: false, teetering: false };
}
