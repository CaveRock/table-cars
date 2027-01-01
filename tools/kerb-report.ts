/**
 * Kerb check: where the chevron kerbs land on the desk (not part of the test suite).
 *
 *   npm run lab -- tools/kerb-report.ts
 *
 * A kerb that hangs off the desk, sits inside a prop, or lands on the *inside* of a corner contradicts the driveable
 * picture it is supposed to support, so this prints the counts that make that visible: chevrons and their colours, how
 * many land inside a prop or off the desk, how close they come to the taped lane, and how many sit outside the arc they
 * kerb rather than inside it.
 */
import * as THREE from 'three';
import { CFG } from '../src/config.ts';
import { DESK_PROPS, insideProp } from '../src/sim/props.ts';
import { createTrack, trackCurvatureAt } from '../src/sim/track.ts';
import { TRACK_OPTIONS } from '../src/sim/state.ts';
import { createKerbVisual } from '../src/render/kerbMesh.ts';

const track = createTrack(TRACK_OPTIONS);
const samples = track.samples;
const n = samples.length;

/** the arc a kerb belongs to: circumcentre of three samples around the nearest one, and its radius */
function turnAt(index: number): { radius: number; cx: number; cz: number } {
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

const kerbs = createKerbVisual(track, DESK_PROPS);
let chevrons = 0;
let insideProps = 0;
let offDesk = 0;
let onTheInside = 0;
let nearestLane = Infinity;
let nearestEdge = Infinity;
const spans: { x: number; z: number }[] = [];

for (const child of kerbs.group.children) {
  const mesh = child as THREE.Mesh;
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const triangles = position.count / 3;
  chevrons += triangles / 2; // each chevron is a two-triangle arrow

  for (let t = 0; t < triangles; t++) {
    let x = 0;
    let z = 0;
    for (let v = 0; v < 3; v++) {
      x += position.getX(t * 3 + v) / 3;
      z += position.getZ(t * 3 + v) / 3;
    }
    spans.push({ x, z });

    let best = Infinity;
    let bestIndex = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(x - samples[i]!.x, z - samples[i]!.z);
      if (d < best) {
        best = d;
        bestIndex = i;
      }
    }
    nearestLane = Math.min(nearestLane, best);
    nearestEdge = Math.min(nearestEdge, CFG.desk.halfX - Math.abs(x), CFG.desk.halfZ - Math.abs(z));

    if (DESK_PROPS.some((prop) => insideProp(prop, x, z))) insideProps++;
    if (Math.abs(x) > CFG.desk.halfX || Math.abs(z) > CFG.desk.halfZ) offDesk++;

    const turn = turnAt(bestIndex);
    if (Math.hypot(x - turn.cx, z - turn.cz) < turn.radius) onTheInside++;
  }
}

const sharpest = samples.reduce((best, _, i) => Math.max(best, trackCurvatureAt(track, i)), 0);
const clusters = spans.filter((p, i) => spans.slice(0, i).every((q) => Math.hypot(p.x - q.x, p.z - q.z) > 0.3));

console.log(`curvature: sharpest ${sharpest.toFixed(2)} 1/m, kerbed on corners tighter than 0.5 m radius`);
console.log(`chevrons: ${chevrons} (${chevrons * 2} triangles) in ${kerbs.group.children.length} meshes`);
console.log(`clusters of kerbing: ${clusters.length} -> ${clusters.map((c) => `(${c.x.toFixed(2)}, ${c.z.toFixed(2)})`).join(' ')}`);
console.log(`chevrons inside a prop: ${insideProps}`);
console.log(`chevrons off the desk: ${offDesk}`);
console.log(`chevrons on the inside of their corner: ${onTheInside} of ${chevrons * 2} triangles`);
console.log(`nearest to centreline: ${nearestLane.toFixed(3)} m, nearest to desk edge: ${nearestEdge.toFixed(3)} m`);
