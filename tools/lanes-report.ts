/**
 * Layout check: where the lap actually sits, in arc length (not part of the test suite).
 *
 *   npm run lab -- tools/lanes-report.ts
 *
 * Shortcut entries and exits are authored as arc positions on the main loop, so this is the map they are authored
 * against: every half metre of the lap, with the gate positions and the sharpness of the road there.
 */
import { trackCurvatureAt } from '../src/sim/track.ts';
import { createTrack } from '../src/sim/track.ts';
import { TRACK_OPTIONS } from '../src/sim/state.ts';

const track = createTrack(TRACK_OPTIONS);
const gates = new Map(track.gates.map((g) => [g.index, g]));

console.info(`lap length ${track.length.toFixed(2)} m, spacing ${track.spacing.toFixed(4)} m`);
for (const gate of track.gates) {
  console.info(`  gate ${gate.kind} ${gate.number} at s=${gate.s.toFixed(2)} (${gate.a.x.toFixed(2)},${gate.a.z.toFixed(2)})-(${gate.b.x.toFixed(2)},${gate.b.z.toFixed(2)})`);
}

const step = Math.round(0.5 / track.spacing);
for (let i = 0; i < track.samples.length; i += step) {
  const p = track.samples[i]!;
  const k = trackCurvatureAt(track, i);
  const gate = gates.get(i);
  console.info(
    `s=${p.s.toFixed(2)} (${p.x.toFixed(2)},${p.z.toFixed(2)}) heading=${(((p.heading * 180) / Math.PI + 360) % 360).toFixed(0).padStart(3)} curvature=${k.toFixed(2)} r=${k > 1e-3 ? (1 / k).toFixed(2) : '   -'}${gate ? `  <-- gate ${gate.kind} ${gate.number}` : ''}`,
  );
}
