import * as THREE from 'three';
import { CFG } from '../config';
import { makeBlobShadowTexture } from './textures';
import type { CarState } from '../sim/types';

export interface CarVisual {
  /** rotates with the car; add to the scene */
  group: THREE.Group;
  /** steered axle, for visual wheel angle only */
  frontAxle: THREE.Group;
  /** does not rotate with the car; add to the scene separately (§10 blob shadows) */
  shadow: THREE.Mesh;
}

const C = CFG.car;

/** Boxy toy car built from primitives: body, cabin, four wheels (§10). */
export function createCarVisual(colour: number): CarVisual {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshLambertMaterial({ color: colour });
  const darkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colour).multiplyScalar(0.65) });
  const wheelMat = new THREE.MeshLambertMaterial({ color: 0x24272c });

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(CFG.desk.carHalfWidth * 2, C.bodyHeight, CFG.desk.carHalfLength * 2),
    bodyMat,
  );
  body.position.y = C.wheelRadius + C.bodyHeight / 2;
  group.add(body);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.014, 0.046), darkMat);
  cabin.position.set(0, C.wheelRadius + C.bodyHeight + 0.007, -0.004);
  group.add(cabin);

  const wheelGeo = new THREE.CylinderGeometry(C.wheelRadius, C.wheelRadius, C.wheelWidth, 14);
  const axle = (z: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.z = z;
    for (const sx of [1, -1]) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.rotation.z = Math.PI / 2; // cylinder axis -> x, so the wheel rolls along z
      wheel.position.set(sx * (C.trackWidth / 2), C.wheelRadius, 0);
      g.add(wheel);
    }
    return g;
  };
  const frontAxle = axle(-C.wheelbase / 2);
  const rearAxle = axle(C.wheelbase / 2);
  group.add(frontAxle, rearAxle);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.06, 20),
    new THREE.MeshBasicMaterial({
      map: makeBlobShadowTexture(),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;

  return { group, frontAxle, shadow };
}

export function updateCarVisual(visual: CarVisual, car: CarState): void {
  visual.group.position.set(car.pos.x, car.y, car.pos.z);
  // mesh forward is local -z, sim heading 0 is world -z, so the rotation is negated
  visual.group.rotation.y = -car.heading;
  visual.frontAxle.rotation.y = car.steerVisual * C.visualSteerAngle;

  // blob shadow doubles as the jump-height cue: bigger and fainter as the car rises
  const height = car.y - CFG.desk.topY;
  visual.shadow.position.set(car.pos.x, CFG.desk.topY + 0.0015, car.pos.z);
  const scale = 1 + height * 6;
  visual.shadow.scale.set(scale, scale, 1);
  const mat = visual.shadow.material;
  if (mat instanceof THREE.MeshBasicMaterial) mat.opacity = 0.55 / (1 + height * 8);
}
