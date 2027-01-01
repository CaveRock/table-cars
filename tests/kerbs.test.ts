import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CFG } from '../src/config';
import { DESK_PROPS, insideProp } from '../src/sim/props';
import { createTrack, trackCurvatureAt } from '../src/sim/track';
import type { Track } from '../src/sim/track';
import { createKerbVisual } from '../src/render/kerbMesh';
import { TRACK_OPTIONS } from '../src/sim/state';

/**
 * Kerb guards (§10): the chevrons are decoration, but decoration that contradicts the driveable picture teaches the
 * player wrong. A kerb must sit in the runoff — outside the corner it kerbs, clear of every lane, clear of the
 * stationery, and inside the desk.
 */
const track: Track = createTrack(TRACK_OPTIONS);
const samples = track.samples;
const n = samples.length;

/** the arc a chevron belongs to, from three samples around the nearest one: same maths the kerbs use */
function arcAt(index: number): { radius: number; cx: number; cz: number } {
  const a = samples[(index - 5 + n) % n]!;
  const b = samples[index]!;
  const c = samples[(index + 5) % n]!;
  const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
  if (Math.abs(d) < 1e-9) return { radius: 0, cx: b.x, cz: b.z };
  const aa = a.x * a.x + a.z * a.z;
  const bb = b.x * b.x + b.z * b.z;
  const cc = c.x * c.x + c.z * c.z;
  const cx = (aa * (b.z - c.z) + bb * (c.z - a.z) + cc * (a.z - b.z)) / d;
  const cz = (aa * (c.x - b.x) + bb * (a.x - c.x) + cc * (b.x - a.x)) / d;
  return { radius: Math.hypot(b.x - cx, b.z - cz), cx, cz };
}

/** the nearest *corner* sample: kerbs only ever belong to a tight arc, and a straight has no useful circle */
const kerbableSamples = samples.map((_, i) => i).filter((i) => trackCurvatureAt(track, i) >= 2);

function nearestCorner(x: number, z: number): number {
  let best = Infinity;
  let index = 0;
  for (const i of kerbableSamples) {
    const d = Math.hypot(x - samples[i]!.x, z - samples[i]!.z);
    if (d < best) {
      best = d;
      index = i;
    }
  }
  return index;
}

/** the nearest point on the centreline, straight or not: what decides whether a kerb sits in a lane */
function nearestSample(x: number, z: number): number {
  let best = Infinity;
  let index = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(x - samples[i]!.x, z - samples[i]!.z);
    if (d < best) {
      best = d;
      index = i;
    }
  }
  return index;
}

const kerbs = createKerbVisual(track, DESK_PROPS);
const vertices: { x: number; z: number }[] = [];
let triangles = 0;
for (const child of kerbs.group.children) {
  const mesh = child as THREE.Mesh;
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  triangles += position.count / 3;
  for (let i = 0; i < position.count; i++) vertices.push({ x: position.getX(i), z: position.getZ(i) });
}

const sharpest = samples.reduce((best, _, i) => Math.max(best, trackCurvatureAt(track, i)), 0);
const kerbable = samples.filter((_, i) => trackCurvatureAt(track, i) >= 2).length;

describe('chevron kerbs (§10)', () => {
  it('kerbs the sharpest corners of the lap', () => {
    expect(sharpest).toBeGreaterThan(2.4);
    expect(kerbable).toBeGreaterThan(20);
    expect(triangles).toBeGreaterThan(0);
    expect(triangles % 2).toBe(0); // every chevron is a pair of triangles
  });

  it('puts every chevron outside the corner it kerbs', () => {
    const inside = vertices.filter((v) => {
      const arc = arcAt(nearestCorner(v.x, v.z));
      return Math.hypot(v.x - arc.cx, v.z - arc.cz) < arc.radius;
    });
    expect(inside).toEqual([]);
  });

  it('keeps the kerbing out of every lane', () => {
    let nearest = Infinity;
    for (const v of vertices) {
      const sample = samples[nearestSample(v.x, v.z)]!;
      nearest = Math.min(nearest, Math.hypot(v.x - sample.x, v.z - sample.z));
    }
    // the taped lane reaches 0.18 m out from the centreline (§10), and a kerb that touched it would read as road
    expect(nearest).toBeGreaterThan(0.23);
  });

  it('never draws a kerb through the stationery', () => {
    const collided = vertices.filter((v) => DESK_PROPS.some((prop) => insideProp(prop, v.x, v.z)));
    expect(collided).toEqual([]);
  });

  it('never draws a kerb over the desk edge', () => {
    const offDesk = vertices.filter(
      (v) => Math.abs(v.x) > CFG.desk.halfX || Math.abs(v.z) > CFG.desk.halfZ,
    );
    expect(offDesk).toEqual([]);
  });
});
