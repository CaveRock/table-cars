/**
 * Layout check: does the authored desk line-up actually fit the road it sits on (not part of the test suite).
 *
 *   npm run lab -- tools/layout-check.ts
 *
 * The tests assert these rules; this prints *where* they are broken, which the assertions cannot say.
 */
import { CFG } from '../src/config.ts';
import { DESK_PROPS, insideProp, propCorners } from '../src/sim/props.ts';
import { createTrack, gridSpots } from '../src/sim/track.ts';
import { TRACK_OPTIONS } from '../src/sim/state.ts';

const track = createTrack(TRACK_OPTIONS);
const blockers = DESK_PROPS.filter((p) => p.kind === 'solid' || p.kind === 'rail' || p.kind === 'soft');
const carHalfWidth = CFG.desk.carHalfWidth;

function distanceTo(propId: string, x: number, z: number): number {
  const prop = DESK_PROPS.find((p) => p.id === propId)!;
  let best = Infinity;
  const corners = propCorners(prop);
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
  }
  if (insideProp(prop, x, z)) return 0;
  return best;
}

console.info('--- off the desk ---');
for (const prop of DESK_PROPS) {
  for (const corner of propCorners(prop)) {
    if (Math.abs(corner.x) > CFG.desk.halfX || Math.abs(corner.z) > CFG.desk.halfZ) {
      console.info(`  ${prop.id} corner ${corner.x.toFixed(2)}, ${corner.z.toFixed(2)} (desk ${CFG.desk.halfX}, ${CFG.desk.halfZ})`);
    }
  }
}

console.info('--- blocking props closest to the centreline ---');
for (const prop of blockers) {
  let nearest = Infinity;
  let at = '';
  for (const sample of track.samples) {
    const d = distanceTo(prop.id, sample.x, sample.z);
    if (d < nearest) {
      nearest = d;
      at = `s${sample.s.toFixed(2)} (${sample.x.toFixed(2)},${sample.z.toFixed(2)})`;
    }
  }
  const flag = nearest < carHalfWidth ? 'BLOCKS THE LANE' : nearest < 0.12 ? 'tight' : 'ok';
  console.info(`  ${prop.id.padEnd(16)} ${nearest.toFixed(3)} m  ${flag}  at ${at}`);
}

console.info('--- blocking props in gate lines ---');
for (const gate of track.gates) {
  for (const prop of blockers) {
    let worst = Infinity;
    for (let i = 0; i <= 60; i++) {
      const x = gate.a.x + (gate.b.x - gate.a.x) * (i / 60);
      const z = gate.a.z + (gate.b.z - gate.a.z) * (i / 60);
      worst = Math.min(worst, distanceTo(prop.id, x, z));
    }
    if (worst < carHalfWidth) {
      console.info(`  gate ${gate.kind} ${gate.number} at s${gate.s.toFixed(2)}: ${prop.id} only ${worst.toFixed(3)} m clear`);
    }
  }
}

console.info('--- grid spots ---');
const spots = gridSpots(track, 4, { halfX: CFG.desk.halfX, halfZ: CFG.desk.halfZ, clearance: 0 });
for (const spot of spots) {
  for (const prop of DESK_PROPS) {
    if (insideProp(prop, spot.x, spot.z, CFG.desk.carHalfLength)) {
      console.info(`  grid spot (${spot.x.toFixed(2)},${spot.z.toFixed(2)}) sits on ${prop.id}`);
    }
  }
}
console.info(`  ${spots.map((s) => `(${s.x.toFixed(2)},${s.z.toFixed(2)})`).join(' ')}`);
