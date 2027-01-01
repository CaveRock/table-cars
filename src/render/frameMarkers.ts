import * as THREE from 'three';
import { CFG } from '../config';
import type { CarState } from '../sim/types';
import { makeOffscreenArrowTexture } from './textures';

/**
 * Arrows for cars that are off the frame (§5.4, §10).
 *
 * The rule is that a car you cannot see is in danger of being gone, so the frame has to say *where the missing car is*
 * rather than leave the player guessing. Each arrow is pinned to the edge of the live camera frame, points outward at the
 * car, carries that car's livery colour, and fades in as the out-of-view clock runs so a brief clipping at a hairpin does
 * not strobe the screen.
 *
 * They are sprites in world space rather than DOM overlays: `project`/`unproject` puts them exactly on the frame the
 * player is looking at, including the aspect-clamped frames, with no second coordinate system to keep in sync.
 */
const EDGE_INSET = 0.09;
const MARKER_SIZE = 0.075;
const FADE_AT = 0.35;
/** §10: the shrinking timer ring around the arrow — how much of the §5.4 grace budget the car still has */
const RING_INNER = 0.052;
const RING_OUTER = 0.064;
const RING_REBUILD_STEP = Math.PI / 12; // rebuild the arc geometry only when it moved by 15° or more

interface CarMarker {
  sprite: THREE.Sprite;
  ring: THREE.Mesh;
  ringArc: number; // the arc currently built, radians
}

export interface FrameMarkers {
  group: THREE.Group;
  update(cars: CarState[], camera: THREE.Camera, dt: number): void;
}

export function createFrameMarkers(): FrameMarkers {
  const group = new THREE.Group();
  const texture = makeOffscreenArrowTexture();
  const byId = new Map<number, CarMarker>();
  const scratch = new THREE.Vector3();
  let clock = 0;

  /**
   * The remaining-grace arc around the arrow: a full ring means a clean clock, and it unwinds clockwise from the top
   * as the out-of-view clock drains. Rebuilt only when the arc actually changes, so the common frame allocates nothing.
   */
  const makeRing = (colour: number): THREE.Mesh => {
    const geometry = new THREE.RingGeometry(RING_INNER, RING_OUTER, 24, 1, Math.PI / 2, -Math.PI * 2);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false, depthWrite: false }),
    );
    mesh.renderOrder = 23;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };

  const markerFor = (colour: number): CarMarker => {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        color: colour,
        transparent: true,
        opacity: 0,
        depthTest: false,
        rotation: 0,
      }),
    );
    sprite.scale.set(MARKER_SIZE, MARKER_SIZE, 1);
    sprite.renderOrder = 24;
    group.add(sprite);
    return { sprite, ring: makeRing(colour), ringArc: Math.PI * 2 };
  };

  return {
    group,

    update(cars: CarState[], camera: THREE.Camera, dt: number): void {
      clock += dt;
      const pulse = 0.72 + 0.28 * Math.sin(clock * 7);
      for (const car of cars) {
        let marker = byId.get(car.id);
        if (!marker) {
          marker = markerFor(CFG.players.colours[car.id] ?? 0xe0413a);
          byId.set(car.id, marker);
        }
        const { sprite, ring } = marker;

        const visible = car.state === 'live';
        if (!visible) {
          sprite.visible = false;
          ring.visible = false;
          sprite.material.opacity = 0;
          continue;
        }

        scratch.set(car.pos.x, car.y, car.pos.z).project(camera);
        const offFrame = Math.abs(scratch.x) > 1 || Math.abs(scratch.y) > 1;
        if (!offFrame) {
          sprite.visible = false;
          ring.visible = false;
          sprite.material.opacity = 0;
          continue;
        }

        // clamp the arrow onto the frame edge and read that edge back into world space
        const limit = 1 - EDGE_INSET;
        scratch.x = Math.max(-limit, Math.min(limit, scratch.x));
        scratch.y = Math.max(-limit, Math.min(limit, scratch.y));
        scratch.unproject(camera);
        sprite.position.copy(scratch);
        sprite.visible = true;

        // the texture points up-screen at rotation 0, so the angle from the frame centre is the rotation minus a quarter turn
        const angle = Math.atan2(scratch.y, scratch.x);
        sprite.material.rotation = angle - Math.PI / 2;
        const opacity =
          Math.min(1, Math.max(0, (car.oov - FADE_AT) / (CFG.visibility.grace - FADE_AT))) * pulse;
        sprite.material.opacity = opacity;

        // the timer ring shares the arrow's spot and face, and shows the clock the arrow is warning about
        ring.position.copy(scratch);
        ring.quaternion.copy(camera.quaternion);
        const remaining = Math.PI * 2 * (1 - car.oov / CFG.visibility.grace);
        if (Math.abs(marker.ringArc - remaining) >= RING_REBUILD_STEP) {
          ring.geometry.dispose();
          ring.geometry = new THREE.RingGeometry(RING_INNER, RING_OUTER, 24, 1, Math.PI / 2, -remaining);
          marker.ringArc = remaining;
        }
        ring.visible = true;
        (ring.material as THREE.MeshBasicMaterial).opacity = Math.min(1, (car.oov / CFG.visibility.grace) * 0.9);
      }
    },
  };
}
