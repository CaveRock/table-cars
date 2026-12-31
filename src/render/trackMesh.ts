import * as THREE from 'three';
import type { Track } from '../sim/track';
import { makeFinishLineTexture } from './textures';

/**
 * The circuit as it reads on the desk (§7.1, §10): two strips of masking tape laid down the racing line, with a
 * checked band across the start/finish line. The tape is a *guide* — the driveable surface is the whole desk and
 * running wide is allowed; M4 replaces parts of it with the stationery props that actually define the corners.
 *
 * Lane markers have to be meshes rather than lines: WebGL ignores line width above 1 px.
 */
const LANE_HALF = 0.16;
const TAPE_WIDTH = 0.035;
const SURFACE_Y = 0.004; // just above the desk top so nothing z-fights
const FINISH_LENGTH = 0.09;

export interface TrackVisual {
  group: THREE.Group;
}

interface Centre {
  x: number;
  z: number;
  heading: number;
}

/** The car's right axis for a sim heading h is (cos h, sin h), so a lane edge is the centreline shifted along it. */
function offsetCentres(track: Track, offset: number): Centre[] {
  return track.samples.map((sample) => ({
    x: sample.x + Math.cos(sample.heading) * offset,
    z: sample.z + Math.sin(sample.heading) * offset,
    heading: sample.heading,
  }));
}

/** Closed flat ribbon: two triangles per sample pair, so the tape follows the corners instead of cutting them. */
function ribbonGeometry(centres: Centre[], halfWidth: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const vertex = (c: Centre, nx: number, nz: number): void => {
    positions.push(c.x + nx * halfWidth, SURFACE_Y, c.z + nz * halfWidth);
  };
  const n = centres.length;
  for (let i = 0; i < n; i++) {
    const a = centres[i]!;
    const b = centres[(i + 1) % n]!;
    const ax = Math.cos(a.heading);
    const az = Math.sin(a.heading);
    const bx = Math.cos(b.heading);
    const bz = Math.sin(b.heading);
    vertex(a, ax, az);
    vertex(b, bx, bz);
    vertex(b, -bx, -bz);
    vertex(a, ax, az);
    vertex(b, -bx, -bz);
    vertex(a, -ax, -az);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Checked band laid across the lane at s = 0. */
function finishGeometry(track: Track, halfSpan: number, length: number): THREE.BufferGeometry {
  const at = track.samples[0]!;
  const forward = { x: Math.sin(at.heading), z: -Math.cos(at.heading) };
  const right = { x: Math.cos(at.heading), z: Math.sin(at.heading) };
  const positions: number[] = [];
  const uvs: number[] = [];
  const corners: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const [across, along] of corners) {
    positions.push(
      at.x + right.x * across * halfSpan + forward.x * along * length,
      SURFACE_Y + 0.001,
      at.z + right.z * across * halfSpan + forward.z * along * length,
    );
    uvs.push((across + 1) / 2, (along + 1) / 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  return geometry;
}

export function createTrackVisual(track: Track): TrackVisual {
  const group = new THREE.Group();

  const tape = new THREE.MeshBasicMaterial({
    color: 0xf7f2e6,
    transparent: true,
    opacity: 0.5,
    side: THREE.DoubleSide,
  });
  for (const side of [-LANE_HALF, LANE_HALF]) {
    group.add(new THREE.Mesh(ribbonGeometry(offsetCentres(track, side), TAPE_WIDTH / 2), tape));
  }

  const finish = new THREE.Mesh(
    finishGeometry(track, LANE_HALF + TAPE_WIDTH / 2, FINISH_LENGTH / 2),
    new THREE.MeshBasicMaterial({ map: makeFinishLineTexture(), side: THREE.DoubleSide }),
  );
  group.add(finish);

  return { group };
}
