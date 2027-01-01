import * as THREE from 'three';
import { CFG } from '../config';
import { makeBlobShadowTexture, makeLiveryTexture, makePositionChipTexture, makeSlipstreamTexture } from './textures';
import type { CarState } from '../sim/types';

export interface CarVisual {
  /** rotates with the car; add to the scene */
  group: THREE.Group;
  /** steered axle, for visual wheel angle only */
  frontAxle: THREE.Group;
  /** does not rotate with the car; add to the scene separately (§10 blob shadows) */
  shadow: THREE.Mesh;
  /** the colour chip with the standings position on it, camera-facing and always on top (§10 identification) */
  marker: THREE.Sprite;
  /** the catch-up assist slipstream behind the car (§5.5), part of the rotating group */
  streak: THREE.Mesh;
  /** the livery decal laid over the car's top face (§10): stripe / dots / chequer / number by slot */
  decal: THREE.Mesh;
  /** kept so `updateCarVisual` can grey a car out when it goes out of the race (§6.1) */
  bodyMat: THREE.MeshLambertMaterial;
  darkMat: THREE.MeshLambertMaterial;
  wheelMat: THREE.MeshLambertMaterial;
  decalMat: THREE.MeshBasicMaterial;
  liveryColour: number;
}

const C = CFG.car;
const MARKER_HEIGHT = 0.11;
const MARKER_SIZE = 0.075;
/** §6.1: an eliminated car is frozen and faded to 35 % opacity, greyed so it reads as out, not as parked. */
const OUT_COLOUR = 0x8d949c;
const OUT_OPACITY = 0.35;

/** one chip texture per (livery, position), swapped only when the standings change */
const chipCache = new Map<string, THREE.CanvasTexture>();
function chipTexture(colour: number, position: number): THREE.CanvasTexture {
  const key = `${colour}:${position}`;
  let texture = chipCache.get(key);
  if (!texture) {
    texture = makePositionChipTexture(colour, position);
    chipCache.set(key, texture);
  }
  return texture;
}

/** Boxy toy car built from primitives: body, cabin, four wheels (§10). The variant is the slot: it picks the decal. */
export function createCarVisual(colour: number, variant: number): CarVisual {
  const group = new THREE.Group();

  // transparent from the start: §6.1 fades an eliminated car to 35 % opacity without a material swap
  const bodyMat = new THREE.MeshLambertMaterial({ color: colour, transparent: true });
  const darkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colour).multiplyScalar(0.65), transparent: true });
  const wheelMat = new THREE.MeshLambertMaterial({ color: 0x24272c, transparent: true });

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

  // §5.5 slipstream: laid flat just behind the car's tail, tinted to the livery. The texture's opaque end
  // mounts at the car-side end so the streak thins away behind it. Local +z is behind the car — the same
  // plane mount convention fx.ts uses for scrub marks.
  const streakLen = CFG.desk.carHalfLength + 0.17;
  const streakGeo = new THREE.PlaneGeometry(0.055, streakLen);
  streakGeo.rotateX(-Math.PI / 2);
  const streak = new THREE.Mesh(
    streakGeo,
    new THREE.MeshBasicMaterial({
      map: makeSlipstreamTexture(),
      color: colour,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }),
  );
  streak.position.set(0, 0.003, CFG.desk.carHalfLength + streakLen / 2 + 0.012);
  streak.visible = false;
  group.add(streak);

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

  // §10 livery decal (§10, M7): a white pattern on a flat quad over the car's top, so four cars are told apart by
  // shape as much as by colour — stripe for P1, dots for P2, chequer for P3, the slot number for P4. It rides above
  // the cabin so it stays readable at toy scale from the fixed 3/4 view.
  const decalGeo = new THREE.PlaneGeometry(0.05, 0.095);
  decalGeo.rotateX(-Math.PI / 2);
  const decalMat = new THREE.MeshBasicMaterial({
    map: makeLiveryTexture(variant),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const decal = new THREE.Mesh(decalGeo, decalMat);
  decal.position.y = C.wheelRadius + C.bodyHeight + 0.014 + 0.0012;
  decal.renderOrder = 3;
  group.add(decal);

  // depthTest off so the chip survives being behind a book stack (§10)
  const marker = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: chipTexture(colour, 1), transparent: true, depthTest: false }),
  );
  marker.scale.set(MARKER_SIZE, MARKER_SIZE, 1);
  marker.renderOrder = 20;

  return { group, frontAxle, shadow, marker, streak, decal, bodyMat, darkMat, wheelMat, decalMat, liveryColour: colour };
}

export function updateCarVisual(visual: CarVisual, car: CarState, colour: number, position: number): void {
  visual.group.position.set(car.pos.x, car.y, car.pos.z);
  // mesh forward is local -z, sim heading 0 is world -z, so the rotation is negated
  visual.group.rotation.y = -car.heading;
  // the wheels need the same negation as the body, applied to the raw steering input (a real car's front wheels
  // point where the wheel is turned, even in reverse): pressing D must angle them toward world +x — screen right —
  // the same side the car is turning. Without the negation the axle sits in the negated group frame and steers
  // the opposite way to the key.
  visual.frontAxle.rotation.y = -car.steerVisual * C.visualSteerAngle;

  // §6.1: an eliminated car is greyed and faded to 35 % — it keeps watching, but it reads as gone
  const gone = car.state === 'out';
  visual.decalMat.opacity = gone ? OUT_OPACITY : 0.9; // the decal goes out with the car (§6.1)
  if (gone) {
    visual.bodyMat.color.setHex(OUT_COLOUR);
    visual.darkMat.color.setHex(OUT_COLOUR);
    visual.wheelMat.color.setHex(0x565b62);
    visual.bodyMat.opacity = OUT_OPACITY;
    visual.darkMat.opacity = OUT_OPACITY;
    visual.wheelMat.opacity = OUT_OPACITY;
  } else {
    if (visual.bodyMat.color.getHex() !== visual.liveryColour) {
      visual.bodyMat.color.setHex(visual.liveryColour);
      visual.darkMat.color.setHex(new THREE.Color(visual.liveryColour).multiplyScalar(0.65).getHex());
      visual.wheelMat.color.setHex(0x24272c);
    }
    visual.bodyMat.opacity = 1;
    visual.darkMat.opacity = 1;
    visual.wheelMat.opacity = 1;
  }

  // §5.5: the assist is legible in the world too — a faint slipstream at the car's tail
  const streakOn = car.state === 'live' && car.assist > 0.03;
  visual.streak.visible = streakOn;
  const streakMat = visual.streak.material;
  if (streakOn && streakMat instanceof THREE.MeshBasicMaterial) streakMat.opacity = car.assist * 0.4;

  // blob shadow doubles as the jump-height cue: bigger and fainter as the car rises. A car below the desk
  // plane (falling, or a wreck on the floor) casts no desk shadow.
  const height = car.y - CFG.desk.topY;
  const belowDesk = height < -0.02;
  visual.shadow.visible = !belowDesk;
  if (!belowDesk) {
    visual.shadow.position.set(car.pos.x, CFG.desk.topY + 0.0015, car.pos.z);
    const scale = 1 + Math.max(0, height) * 6;
    visual.shadow.scale.set(scale, scale, 1);
    const mat = visual.shadow.material;
    if (mat instanceof THREE.MeshBasicMaterial) mat.opacity = 0.55 / (1 + Math.max(0, height) * 8);
  }

  const spriteMat = visual.marker.material;
  const wanted = chipTexture(colour, position);
  if (spriteMat.map !== wanted) spriteMat.map = wanted;
  visual.marker.position.set(car.pos.x, car.y + MARKER_HEIGHT + Math.max(0, height) * 0.4, car.pos.z);
  // an eliminated car keeps its chip but stops claiming a position (§6.1); a car below the desk hides its,
  // so a wreck on the floor never floats its marker through the table top
  visual.marker.visible = !belowDesk;
  spriteMat.opacity = car.state === 'live' || car.state === 'finished' ? 1 : 0.4;
}
