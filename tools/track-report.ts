/**
 * Centreline tuning report (not part of the test suite).
 *
 *   node --experimental-strip-types tools/track-report.ts
 *
 * Prints loop length, the sharpest corners with their location, and how fast a flat-out car can take them
 * (v = sqrt(maxLateralAccel / curvature)), so the M2/M4 geometry is measured rather than guessed. The
 * curvature guard lives in tests/track.test.ts.
 */
import { CFG } from '../src/config.ts';
import { createTrack } from '../src/sim/track.ts';

const track = createTrack({
  checkpoints: CFG.race.checkpoints,
  gateHalfSpan: CFG.race.gateHalfSpan,
  bounds: { halfX: CFG.desk.halfX, halfZ: CFG.desk.halfZ, clearance: 0 },
});
const arc = 0.45;
const span = Math.round(arc / 2 / track.spacing); // samples on each side, so the arc covered is 2 * span * spacing

let maxCurvature = 0;
let maxAbsX = 0;
let maxAbsZ = 0;
const curvatures: { at: string; k: number }[] = [];

for (let i = 0; i < track.samples.length; i++) {
  const before = track.samples[(i - span + track.samples.length) % track.samples.length]!;
  const after = track.samples[(i + span) % track.samples.length]!;
  const turn = Math.abs(
    ((after.heading - before.heading + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI,
  );
  const k = turn / (span * 2 * track.spacing);
  maxCurvature = Math.max(maxCurvature, k);
  maxAbsX = Math.max(maxAbsX, Math.abs(track.samples[i]!.x));
  maxAbsZ = Math.max(maxAbsZ, Math.abs(track.samples[i]!.z));
  curvatures.push({ at: `${track.samples[i]!.x.toFixed(2)},${track.samples[i]!.z.toFixed(2)}`, k });
}

// neighbourhood of the sharpest corner: what the car actually sees (position + heading in degrees)
const ranked = curvatures.map((c, i) => ({ ...c, i })).sort((a, b) => b.k - a.k);
const sharpest = ranked.slice(0, 8).map((c) => `${c.at} k${c.k.toFixed(2)}`);
const worstIndex = ranked[0]!.i;
const beforeS = track.samples[(worstIndex - span + track.samples.length) % track.samples.length]!;
const afterS = track.samples[(worstIndex + span) % track.samples.length]!;
const deg = (a: number) => Number(((a * 180) / Math.PI).toFixed(1));
console.info(
  `worst i=${worstIndex} before=${beforeS.x.toFixed(2)},${beforeS.z.toFixed(2)} h${deg(beforeS.heading)} ` +
    `after=${afterS.x.toFixed(2)},${afterS.z.toFixed(2)} h${deg(afterS.heading)} span=${span}`,
);
const window = Array.from({ length: 15 }, (_, j) => (worstIndex - 7 + j + track.samples.length) % track.samples.length)
  .map((i) => {
    const s = track.samples[i]!;
    return `${i}:${s.x.toFixed(2)},${s.z.toFixed(2)} h${((s.heading * 180) / Math.PI).toFixed(0)} k${curvatures[i]!.k.toFixed(2)}`;
  });
console.info(window.join(' '));

console.info(
  JSON.stringify(
    {
      length: Number(track.length.toFixed(2)),
      samples: track.samples.length,
      maxCurvature: Number(maxCurvature.toFixed(2)),
      flatOutCornerSpeed: Number(Math.sqrt(CFG.car.maxLateralAccel / maxCurvature).toFixed(2)),
      topSpeed: CFG.car.topSpeed,
      extent: { x: Number(maxAbsX.toFixed(2)), z: Number(maxAbsZ.toFixed(2)) },
      desk: { x: CFG.desk.halfX, z: CFG.desk.halfZ },
      screensOfDesk: Number(
        (
          (CFG.desk.halfX * 2 * CFG.desk.halfZ * 2) /
          (CFG.camera.frameW * CFG.camera.frameH * (1 / Math.sin((CFG.camera.pitchDeg * Math.PI) / 180)))
        ).toFixed(2),
      ),
      gates: track.gates.map((gate) => ({
        kind: gate.kind,
        number: gate.number,
        s: Number(gate.s.toFixed(2)),
        at: `${track.samples[gate.index]!.x.toFixed(2)},${track.samples[gate.index]!.z.toFixed(2)}`,
        // a gate sitting in a sharp corner is where a cut is easiest to hide, so it is worth knowing
        curvature: Number(curvatures[gate.index]!.k.toFixed(2)),
      })),
      sharpest,
    },
    null,
    2,
  ),
);
