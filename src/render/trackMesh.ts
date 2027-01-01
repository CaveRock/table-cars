import * as THREE from 'three';
import type { Gate, Track } from '../sim/track';
import { makeFinishLineTexture } from './textures';

/**
 * The circuit as it reads on the desk (§7.1, §10): two strips of masking tape laid down the racing line, a checked
 * band across the start/finish line, and dashed blue-tape lines across the road at the checkpoint gates. The tape is
 * a *guide* — the driveable surface is the whole desk and running wide is allowed; M4 replaces parts of it with the
 * stationery props that actually define the corners.
 *
 * Lane markers have to be meshes rather than lines: WebGL ignores line width above 1 px.
 */
const LANE_HALF = 0.16;
const TAPE_WIDTH = 0.035;
const SURFACE_Y = 0.004; // just above the desk top so nothing z-fights
const FINISH_LENGTH = 0.09;
/** the gate lines are dashed, so they read as checkpoints rather than a wall across the road */
const GATE_DASHES = 5;
const GATE_DASH_FRACTION = 0.55;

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

/** Checked band laid across the road at the finish gate, spanning the same line the sim counts (§7.1). */
function finishGeometry(gate: Gate, length: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const corners: [number, number][] = [
    [0, -1],
    [1, -1],
    [1, 1],
    [0, 1],
  ];
  for (const [across, along] of corners) {
    positions.push(
      gate.a.x + (gate.b.x - gate.a.x) * across + gate.forward.x * along * length,
      SURFACE_Y + 0.001,
      gate.a.z + (gate.b.z - gate.a.z) * across + gate.forward.z * along * length,
    );
    uvs.push(across, (along + 1) / 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  return geometry;
}

/** Dashed tape across the road at one checkpoint gate; positions are pushed into `out` so all gates share one mesh. */
function appendGatePositions(gate: Gate, thickness: number, out: number[]): void {
  const dx = gate.b.x - gate.a.x;
  const dz = gate.b.z - gate.a.z;
  const span = Math.hypot(dx, dz);
  if (span < 1e-6) return;
  const ux = dx / span;
  const uz = dz / span;
  const fx = gate.forward.x;
  const fz = gate.forward.z;

  const dash = (span * GATE_DASH_FRACTION) / GATE_DASHES;
  const step = span / GATE_DASHES;
  const vertex = (across: number, along: number): void => {
    out.push(
      gate.a.x + ux * across + fx * along,
      SURFACE_Y + 0.001,
      gate.a.z + uz * across + fz * along,
    );
  };

  const halfDash = dash / 2;
  for (let d = 0; d < GATE_DASHES; d++) {
    const centre = step * (d + 0.5);
    for (const [across, along] of [
      [centre - halfDash, -thickness],
      [centre + halfDash, -thickness],
      [centre + halfDash, thickness],
      [centre - halfDash, -thickness],
      [centre + halfDash, thickness],
      [centre - halfDash, thickness],
    ] as const) {
      vertex(across, along);
    }
  }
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

  // blue painter's tape marks the checkpoint gates; the checked band is the finish line
  const gatePositions: number[] = [];
  for (const gate of track.gates) {
    if (gate.kind === 'checkpoint') appendGatePositions(gate, TAPE_WIDTH / 2, gatePositions);
  }
  const gateGeometry = new THREE.BufferGeometry();
  gateGeometry.setAttribute('position', new THREE.Float32BufferAttribute(gatePositions, 3));
  gateGeometry.computeVertexNormals();
  group.add(
    new THREE.Mesh(
      gateGeometry,
      new THREE.MeshBasicMaterial({ color: 0x7fb2e0, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
    ),
  );

  const finish = new THREE.Mesh(
    finishGeometry(track.gates[track.gates.length - 1]!, FINISH_LENGTH / 2),
    new THREE.MeshBasicMaterial({ map: makeFinishLineTexture(), side: THREE.DoubleSide }),
  );
  group.add(finish);

  return { group };
}
