import * as THREE from 'three';
import { CFG } from '../config';
import { forwardOf } from '../sim/car';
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

export class CameraRig {
  private target: CameraTarget = { x: 0, z: 0 };
  private primed = false;

  /** Follow rule (§5.2): leader position + back bias + clamped lookahead, smoothly damped. */
  update(leader: CarState | undefined, dt: number): CameraTarget {
    const cam = CFG.camera;
    if (leader) {
      const fwd = forwardOf(leader.heading);
      let desiredX = leader.pos.x - fwd.x * cam.backBias;
      let desiredZ = leader.pos.z - fwd.z * cam.backBias;

      const lookTime = Math.min(cam.lookaheadMax, Math.hypot(leader.vx, leader.vz) * cam.lookaheadTime);
      const speed = Math.hypot(leader.vx, leader.vz);
      if (speed > 1e-4) {
        const scale = lookTime / speed;
        desiredX += leader.vx * scale;
        desiredZ += leader.vz * scale;
      }

      if (!this.primed) {
        this.target.x = desiredX;
        this.target.z = desiredZ;
        this.primed = true;
      } else {
        // critically damped follow, no teleporting
        const k = 1 - Math.exp(-cam.followOmega * dt);
        this.target.x += (desiredX - this.target.x) * k;
        this.target.z += (desiredZ - this.target.z) * k;
      }
    }
    return { x: this.target.x, z: this.target.z };
  }

  /** The target the camera is currently at, used as the input for the out-of-view rule (§5.3). */
  current(): CameraTarget {
    return { x: this.target.x, z: this.target.z };
  }

  reset(x: number, z: number): void {
    this.target.x = x;
    this.target.z = z;
    this.primed = true;
  }

  /** Before the race starts the camera frames the whole pack, not a leader (§5.2). */
  resetToPack(cars: CarState[]): void {
    if (cars.length === 0) {
      this.primed = false;
      return;
    }
    let sumX = 0;
    let sumZ = 0;
    for (const car of cars) {
      sumX += car.pos.x;
      sumZ += car.pos.z;
    }
    this.reset(sumX / cars.length, sumZ / cars.length);
  }
}

/**
 * Places the orthographic camera on the fixed 52° rig (§5.1): the camera translates only, it never yaws or
 * rotates. Frustum height in camera space maps to `h / sin(pitch)` of desk depth.
 */
export function applyCamera(
  camera: THREE.OrthographicCamera,
  frame: Frame,
  target: CameraTarget,
): void {
  const cam = CFG.camera;
  const pitch = THREE.MathUtils.degToRad(cam.pitchDeg);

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
