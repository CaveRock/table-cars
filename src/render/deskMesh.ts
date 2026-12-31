import * as THREE from 'three';
import { CFG } from '../config';
import { makeHazardTexture, makeWoodTexture } from './textures';

export interface DeskVisual {
  group: THREE.Group;
  /** true when the M0/M1 placeholder bumper rails are drawn (see CFG.desk.edgeMode) */
  railsVisible: boolean;
}

/** Desk, hazard-striped edges, legs, and the void below the desk (§10). */
export function createDeskVisual(): DeskVisual {
  const group = new THREE.Group();
  const { halfX, halfZ, thickness, topY, floorY } = CFG.desk;
  const w = halfX * 2;
  const d = halfZ * 2;

  const wood = makeWoodTexture();
  const topMat = new THREE.MeshLambertMaterial({ map: wood });
  const sideMat = new THREE.MeshLambertMaterial({ color: 0x8f6a3f });

  const slab = new THREE.Mesh(new THREE.BoxGeometry(w, thickness, d), [
    sideMat,
    sideMat,
    topMat,
    sideMat,
    sideMat,
    sideMat,
  ]);
  slab.position.y = topY - thickness / 2;
  group.add(slab);

  // hazard stripe painted just inside each edge, so the open drop reads clearly
  const flatStripe = (
    geo: THREE.PlaneGeometry,
    mat: THREE.Material,
    x: number,
    z: number,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, topY + 0.002, z);
    return mesh;
  };

  const stripeMatH = new THREE.MeshBasicMaterial({ map: stripeTexture(w / 0.07, 1) });
  const stripeMatV = new THREE.MeshBasicMaterial({ map: stripeTexture(1, d / 0.07) });
  const stripeGeoH = new THREE.PlaneGeometry(w - 0.02, 0.045);
  const stripeGeoV = new THREE.PlaneGeometry(0.045, d - 0.02);
  for (const sign of [1, -1]) {
    group.add(flatStripe(stripeGeoH, stripeMatH, 0, sign * (halfZ - 0.03)));
    group.add(flatStripe(stripeGeoV, stripeMatV, sign * (halfX - 0.03), 0));
  }

  // legs
  const legMat = new THREE.MeshLambertMaterial({ color: 0x5b4527 });
  const legGeo = new THREE.BoxGeometry(0.07, topY - thickness - floorY, 0.07);
  const legH = topY - thickness - floorY;
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(sx * (halfX - 0.22), floorY + legH / 2, sz * (halfZ - 0.22));
      group.add(leg);
    }
  }

  // void below the desk
  const voidPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshLambertMaterial({ color: 0x14181f }),
  );
  voidPlane.rotation.x = -Math.PI / 2;
  voidPlane.position.y = floorY;
  group.add(voidPlane);

  // M0/M1 placeholder: the perimeter behaves as solid bumpers until fall/teeter logic lands (M5)
  const railsVisible = CFG.desk.edgeMode === 'walls';
  if (railsVisible) {
    const railMat = new THREE.MeshLambertMaterial({
      color: 0xbfd6e6,
      transparent: true,
      opacity: 0.16,
      emissive: 0x28405a,
    });
    const railGeoH = new THREE.BoxGeometry(w + 0.012, 0.03, 0.006);
    const railGeoV = new THREE.BoxGeometry(0.006, 0.03, d + 0.012);
    for (const sign of [1, -1]) {
      const h = new THREE.Mesh(railGeoH, railMat);
      h.position.set(0, topY + 0.015, sign * halfZ);
      const v = new THREE.Mesh(railGeoV, railMat);
      v.position.set(sign * halfX, topY + 0.015, 0);
      group.add(h, v);
    }
  }

  return { group, railsVisible };
}

function stripeTexture(repeatX: number, repeatY: number): THREE.CanvasTexture {
  const tex = makeHazardTexture();
  tex.repeat.set(repeatX, repeatY);
  return tex;
}
