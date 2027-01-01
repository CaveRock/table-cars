import * as THREE from 'three';
import { CFG } from '../config';
import { forwardOf } from '../sim/car';
import type { CarState } from '../sim/types';
import { makeBlobShadowTexture, makeGhostTexture, makeScrubTexture, makeSparkTexture } from './textures';

/**
 * What a heat leaves on the desk (§10 feedback): scrub marks where a car slid, puffs where it landed, sparks where it
 * hit something, and the fading "out" ghost trail an eliminated car leaves along its last metres.
 *
 * Fixed pools, reused oldest-first, driven only by car state — nothing here feeds back into the sim. Scrub marks
 * are the visible half of §8.3: grip and slide are otherwise invisible until a car is already in the desk edge.
 */
const MARK_POOL = 140;
const PUFF_POOL = 26;
const SPARK_POOL = 40;
const GHOST_POOL = 44;
const GHOST_SAMPLE = 0.035; // metres of travel between ghost trail samples
const GHOST_SAMPLES = 10; // the last few tenths of a metre of the car's line
const SPARK_LIFE = 0.28;
const GHOST_LIFE = 1.6;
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
  /** the ghost trail samples (§10): the last `GHOST_SAMPLES` positions, laid on the car's line as it travelled */
  trail: { x: number; z: number; heading: number }[];
  sinceTrail: number;
}

interface SparkSlot {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  vx: number;
  vz: number;
  age: number;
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
  // §10, M7: impact sparks — camera-facing additive sprites, so a hit reads hot from every framing
  const sparkTexture = makeSparkTexture();
  const sparks: SparkSlot[] = [];
  for (let i = 0; i < SPARK_POOL; i++) {
    const material = new THREE.SpriteMaterial({
      map: sparkTexture,
      color: 0xffcf6e,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = 22;
    sprite.visible = false;
    group.add(sprite);
    sparks.push({ sprite, material, vx: 0, vz: 0, age: -1 });
  }
  // §10, M7: the "out" ghost trail — livery-tinted silhouettes laid along the eliminated car's last metres
  const ghostTexture = makeGhostTexture();
  const ghosts: Slot[] = [];
  for (let i = 0; i < GHOST_POOL; i++) {
    const geometry = new THREE.PlaneGeometry(0.05, 0.085);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({ map: ghostTexture, transparent: true, opacity: 0, depthWrite: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 4;
    mesh.visible = false;
    group.add(mesh);
    ghosts.push({ mesh, material, age: -1 });
  }
  group.add(...marks.map((slot) => slot.mesh), ...puffs.map((slot) => slot.mesh));
  const memory = new Map<number, CarMemory>();
  let markHead = 0;
  let puffHead = 0;
  let sparkHead = 0;
  let ghostHead = 0;

  const claim = <T extends { age: number }>(slots: T[], head: number): [T, number] => {
    const slot = slots[head % slots.length]!;
    return [slot, (head + 1) % slots.length];
  };

  return {
    group,

    update(cars: CarState[], dt: number): void {
      for (const car of cars) {
        let mem = memory.get(car.id);
        if (!mem) {
          mem = { grounded: car.grounded, lastHit: car.lastHit, sinceMark: 0, state: car.state, lastDeskX: car.pos.x, lastDeskZ: car.pos.z, trail: [], sinceTrail: 0 };
          memory.set(car.id, mem);
        }

        if (car.grounded && car.y >= CFG.desk.topY) {
          mem.lastDeskX = car.pos.x;
          mem.lastDeskZ = car.pos.z;
        }

        // ghost trail samples: the last few tenths of a metre of the car's line, while it was still racing
        if (car.state === 'live') {
          const last = mem.trail[mem.trail.length - 1];
          mem.sinceTrail += Math.hypot(car.pos.x - (last?.x ?? car.pos.x), car.pos.z - (last?.z ?? car.pos.z));
          if (!last || mem.sinceTrail >= GHOST_SAMPLE) {
            mem.sinceTrail = 0;
            mem.trail.push({ x: car.pos.x, z: car.pos.z, heading: car.heading });
            if (mem.trail.length > GHOST_SAMPLES) mem.trail.shift();
          }
        }

        // §6.1: the chalk-dust puff when a car leaves the race — one bigger puff at the last place it stood,
        // plus the §10 ghost trail fading out along the samples: the car's last metres, still in its colour
        if (mem.state === 'live' && car.state !== 'live') {
          const [slot, next] = claim(puffs, puffHead);
          puffHead = next;
          slot.mesh.visible = true;
          slot.mesh.position.set(mem.lastDeskX, CFG.desk.topY + 0.02, mem.lastDeskZ);
          slot.mesh.userData.base = 2.2;
          slot.mesh.scale.setScalar(2.2);
          slot.age = 0;

          if (car.outReason === 'fell' || car.outReason === 'offscreen') {
            const colour = CFG.players.colours[car.id] ?? 0xe0413a;
            for (let i = 0; i < mem.trail.length; i++) {
              const sample = mem.trail[i]!;
              const [ghost, gNext] = claim(ghosts, ghostHead);
              ghostHead = gNext;
              ghost.mesh.visible = true;
              ghost.mesh.position.set(sample.x, CFG.desk.topY + 0.004, sample.z);
              ghost.mesh.rotation.y = -sample.heading;
              ghost.material.color.setHex(colour);
              // the freshest samples start strongest; the trail thins toward where the car lost the race
              ghost.material.opacity = 0.5 * ((i + 1) / mem.trail.length);
              ghost.mesh.userData.strength = (i + 1) / mem.trail.length;
              ghost.age = 0;
            }
            mem.trail = [];
          }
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

        // impact: a smaller, hotter-looking puff at the corner that took the hit, plus the M7 sparks thrown off it (§10)
        if (car.lastHit !== mem.lastHit && car.lastHit >= 0) {
          const fwd = forwardOf(car.heading);
          const hitX = car.pos.x + fwd.x * CFG.desk.carHalfLength;
          const hitZ = car.pos.z + fwd.z * CFG.desk.carHalfLength;
          const [slot, next] = claim(puffs, puffHead);
          puffHead = next;
          slot.mesh.visible = true;
          slot.mesh.position.set(hitX, car.y + CFG.car.bodyHeight + 0.01, hitZ);
          slot.mesh.scale.setScalar(0.55);
          slot.age = 0;

          const sparkCount = Math.min(5, 2 + Math.round(car.speed * 2));
          for (let s = 0; s < sparkCount; s++) {
            const [spark, sNext] = claim(sparks, sparkHead);
            sparkHead = sNext;
            const throwAngle = car.heading + Math.PI + (Math.random() - 0.5) * 2.2; // mostly back out of the contact
            const throwSpeed = 0.35 + Math.random() * 0.55 * Math.max(0.3, car.speed);
            spark.sprite.visible = true;
            spark.sprite.position.set(hitX, car.y + CFG.car.bodyHeight + 0.015, hitZ);
            spark.sprite.scale.setScalar(0.014 + Math.random() * 0.01);
            spark.vx = Math.sin(throwAngle) * throwSpeed;
            spark.vz = -Math.cos(throwAngle) * throwSpeed;
            spark.material.opacity = 0.95;
            spark.age = 0;
          }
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

      // sparks fly out from the contact, slow hard, and wink out within a third of a second
      for (const spark of sparks) {
        if (spark.age < 0) continue;
        spark.age += dt;
        spark.sprite.position.x += spark.vx * dt;
        spark.sprite.position.z += spark.vz * dt;
        const damp = Math.exp(-7 * dt);
        spark.vx *= damp;
        spark.vz *= damp;
        const t = spark.age / SPARK_LIFE;
        if (t >= 1) {
          spark.sprite.visible = false;
          spark.material.opacity = 0;
          spark.age = -1;
          continue;
        }
        spark.material.opacity = 0.95 * (1 - t) * (1 - t);
      }

      // the ghost trail fades out whole, thinnest where the car was when the race let go of it
      for (const ghost of ghosts) {
        if (ghost.age < 0) continue;
        ghost.age += dt;
        const t = ghost.age / GHOST_LIFE;
        if (t >= 1) {
          ghost.mesh.visible = false;
          ghost.material.opacity = 0;
          ghost.age = -1;
          continue;
        }
        const strength = ghost.mesh.userData.strength as number | undefined ?? 1;
        ghost.material.opacity = 0.5 * strength * (1 - t);
      }
    },

    reset(): void {
      for (const slot of [...marks, ...puffs, ...ghosts]) {
        slot.age = -1;
        slot.mesh.visible = false;
        slot.material.opacity = 0;
      }
      for (const spark of sparks) {
        spark.age = -1;
        spark.sprite.visible = false;
        spark.material.opacity = 0;
      }
      memory.clear();
    },
  };
}
