import * as THREE from 'three';
import { CFG } from '../config';
import { forwardOf } from '../sim/car';
import type { CarState } from '../sim/types';
import { makeBlobShadowTexture, makeScrubTexture } from './textures';

/**
 * What a heat leaves on the desk (§10 feedback): scrub marks where a car slid, puffs where it landed, and a flicker
 * where it hit something.
 *
 * Two fixed pools, reused oldest-first, driven only by car state — nothing here feeds back into the sim. Scrub marks
 * are the visible half of §8.3: grip and slide are otherwise invisible until a car is already in the desk edge.
 */
const MARK_POOL = 140;
const PUFF_POOL = 26;
const MARK_LIFE = 5.0;
const MARK_FADE = 1.4;
const MARK_SPACING = 0.045;
const MARK_MIN_SLIDE = 0.05;
const PUFF_LIFE = 0.5;
const MARK_Y = 0.0055;

interface Slot {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
}

interface CarMemory {
  grounded: boolean;
  lastHit: number;
  sinceMark: number;
  state: CarState['state'];
  /** where the car last stood on the desk, so an elimination puff appears where the car was, not where it died */
  lastDeskX: number;
  lastDeskZ: number;
}

export interface DeskFx {
  group: THREE.Group;
  update(cars: CarState[], dt: number): void;
  reset(): void;
}

function pool(geometry: THREE.PlaneGeometry, texture: THREE.Texture, count: number, y: number): Slot[] {
  // laid flat on the desk once, so a slot only ever needs a yaw, and the plane's own -z is the car's forward
  geometry.rotateX(-Math.PI / 2);
  const slots: Slot[] = [];
  for (let i = 0; i < count; i++) {
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0, depthWrite: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    mesh.visible = false;
    slots.push({ mesh, material, age: -1 });
  }
  return slots;
}

export function createDeskFx(): DeskFx {
  const group = new THREE.Group();
  const marks = pool(new THREE.PlaneGeometry(0.016, 0.062), makeScrubTexture(), MARK_POOL, MARK_Y);
  const puffs = pool(new THREE.PlaneGeometry(0.07, 0.07), makeBlobShadowTexture(), PUFF_POOL, 0.012);
  group.add(...marks.map((slot) => slot.mesh), ...puffs.map((slot) => slot.mesh));
  const memory = new Map<number, CarMemory>();
  let markHead = 0;
  let puffHead = 0;

  const claim = (slots: Slot[], head: number): [Slot, number] => {
    const slot = slots[head % slots.length]!;
    return [slot, (head + 1) % slots.length];
  };

  return {
    group,

    update(cars: CarState[], dt: number): void {
      for (const car of cars) {
        let mem = memory.get(car.id);
        if (!mem) {
          mem = { grounded: car.grounded, lastHit: car.lastHit, sinceMark: 0, state: car.state, lastDeskX: car.pos.x, lastDeskZ: car.pos.z };
          memory.set(car.id, mem);
        }

        if (car.grounded && car.y >= CFG.desk.topY) {
          mem.lastDeskX = car.pos.x;
          mem.lastDeskZ = car.pos.z;
        }

        // §6.1: the chalk-dust puff when a car leaves the race — one bigger puff at the last place it stood
        if (mem.state === 'live' && car.state !== 'live') {
          const [slot, next] = claim(puffs, puffHead);
          puffHead = next;
          slot.mesh.visible = true;
          slot.mesh.position.set(mem.lastDeskX, CFG.desk.topY + 0.02, mem.lastDeskZ);
          slot.mesh.userData.base = 2.2;
          slot.mesh.scale.setScalar(2.2);
          slot.age = 0;
        }

        // scrub marks: laid down at the rear axle, along the direction the car is actually travelling
        if (car.grounded && car.sliding > MARK_MIN_SLIDE && car.speed > 0.25) {
          mem.sinceMark += car.speed * dt;
          while (mem.sinceMark >= MARK_SPACING) {
            mem.sinceMark -= MARK_SPACING;
            const fwd = forwardOf(car.heading);
            const rearX = car.pos.x + fwd.x * CFG.car.wheelbase * 0.4;
            const rearZ = car.pos.z + fwd.z * CFG.car.wheelbase * 0.4;
            const acrossX = Math.cos(car.heading) * CFG.car.trackWidth * 0.45;
            const acrossZ = Math.sin(car.heading) * CFG.car.trackWidth * 0.45;
            for (const side of [1, -1]) {
              const [slot, next] = claim(marks, markHead);
              markHead = next;
              slot.mesh.visible = true;
              slot.mesh.position.set(rearX + acrossX * side, MARK_Y, rearZ + acrossZ * side);
              // laid along the direction the car is travelling, not across it
              slot.mesh.rotation.y = -car.heading;
              slot.mesh.scale.setScalar(0.9 + Math.random() * 0.4);
              slot.age = 0;
            }
          }
        } else {
          mem.sinceMark = MARK_SPACING;
        }

        // landing: one puff, at the height the car touched down at
        if (car.grounded && !mem.grounded) {
          const [slot, next] = claim(puffs, puffHead);
          puffHead = next;
          slot.mesh.visible = true;
          slot.mesh.position.set(car.pos.x, car.y + 0.012, car.pos.z);
          slot.mesh.userData.base = 1;
          slot.mesh.scale.setScalar(1);
          slot.age = 0;
        }

        // impact: a smaller, hotter-looking puff at the corner that took the hit
        if (car.lastHit !== mem.lastHit && car.lastHit >= 0) {
          const fwd = forwardOf(car.heading);
          const [slot, next] = claim(puffs, puffHead);
          puffHead = next;
          slot.mesh.visible = true;
          slot.mesh.position.set(
            car.pos.x + fwd.x * CFG.desk.carHalfLength,
            car.y + CFG.car.bodyHeight + 0.01,
            car.pos.z + fwd.z * CFG.desk.carHalfLength,
          );
          slot.mesh.scale.setScalar(0.55);
          slot.age = 0;
        }

        mem.grounded = car.grounded;
        mem.lastHit = car.lastHit;
        mem.state = car.state;
      }

      for (const slot of marks) {
        if (slot.age < 0) continue;
        slot.age += dt;
        const left = MARK_LIFE - slot.age;
        slot.material.opacity = left <= 0 ? 0 : Math.min(0.55, (left / MARK_FADE) * 0.55);
        if (left <= 0) {
          slot.mesh.visible = false;
          slot.age = -1;
        }
      }

      for (const slot of puffs) {
        if (slot.age < 0) continue;
        slot.age += dt;
        const t = slot.age / PUFF_LIFE;
        if (t >= 1) {
          slot.mesh.visible = false;
          slot.material.opacity = 0;
          slot.age = -1;
          continue;
        }
        slot.material.opacity = 0.38 * (1 - t);
        const base = slot.mesh.userData.base as number | undefined ?? 1;
        slot.mesh.scale.setScalar(base * (0.8 + t * 1.4));
      }
    },

    reset(): void {
      for (const slot of [...marks, ...puffs]) {
        slot.age = -1;
        slot.mesh.visible = false;
        slot.material.opacity = 0;
      }
      memory.clear();
    },
  };
}
