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

function insideDesk(x: number, z: number): boolean {
  return x >= -CFG.desk.halfX && x <= CFG.desk.halfX && z >= -CFG.desk.halfZ && z <= CFG.desk.halfZ;
}

/**
 * Desk boundary handling.
 *
 * - edgeMode 'walls'  (M2 placeholder): the perimeter behaves as solid bumpers so the field can be driven
 *   and tuned before fall/teeter logic lands.
 * - edgeMode 'safe'   (§7.6): same containment, reported as a rescue rather than a wall hit.
 * - edgeMode 'lethal' (§8.6): support test only. Teeter/fall resolution is filled in by M5.
 *
 * Impacts are split from scrapes (§8.5): only a contact with real closing speed bounces and stuns, so a car
 * running along an edge does not sit in permanent hit stun.
 */
export function resolveDeskEdges(car: CarState, time: number): DeskContact {
  const corners = carCorners(car);
  const insideCount = corners.reduce((n, c) => (insideDesk(c.x, c.z) ? n + 1 : n), 0);

  if (CFG.desk.edgeMode === 'lethal') {
    // TODO(M5): teetering (1-2 contacts) -> rattle + halved grip; 0 contacts -> falling + elimination.
    return {
      hit: false,
      scraped: false,
      fell: insideCount === 0,
      teetering: insideCount > 0 && insideCount < corners.length,
    };
  }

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
