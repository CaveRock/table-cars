/**
 * Circuit lab: measure candidate Classroom Table circuits before committing one to src/sim/track.ts.
 *
 *   node --experimental-strip-types tools/circuit-lab.ts
 *
 * For each candidate it reports the facts that decide whether a lap is drivable and long enough (§7.1, §8.2):
 * length, desk extent, the sharpest points and the corner speed the grip limit allows there, the gap between
 * neighbouring lanes (a car has to fit between them), and whether the loop crosses itself.
 */
import { CFG } from '../src/config.ts';
import { createTrackFromCircuit, DESK_CIRCUIT, type Circuit } from '../src/sim/track.ts';

const DESK_LIMIT_X = CFG.desk.halfX;
const DESK_LIMIT_Z = CFG.desk.halfZ;
/** how far outside the desk a centreline sample may sit before the circuit is rejected */
const LANE_MARGIN = 0.05;

interface Report {
  name: string;
  length: number;
  samples: number;
  extentX: number;
  extentZ: number;
  offDesk: number;
  maxCurvature: number;
  maxCurvatureAt: string;
  tightSpots: { at: string; curvature: number; cornerSpeed: number }[];
  laneGap: number;
  laneGapAt: string;
  selfCrossings: number;
  gates: string;
  ok: boolean;
}

function curvatureAt(track: ReturnType<typeof createTrackFromCircuit>, index: number, arc: number): number {
  const span = Math.max(1, Math.round(arc / 2 / track.spacing));
  const n = track.samples.length;
  const before = track.samples[(index - span + n) % n]!;
  const after = track.samples[(index + span) % n]!;
  const turn = Math.abs(
    ((after.heading - before.heading + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI,
  );
  return turn / (span * 2 * track.spacing);
}

function segmentsCross(
  a: { x: number; z: number },
  b: { x: number; z: number },
  c: { x: number; z: number },
  d: { x: number; z: number },
): boolean {
  const cross = (p: { x: number; z: number }, q: { x: number; z: number }, r: { x: number; z: number }) =>
    (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function measure(name: string, circuit: Circuit): Report {
  const track = createTrackFromCircuit(circuit, {
    checkpoints: CFG.race.checkpoints,
    gateHalfSpan: CFG.race.gateHalfSpan,
    bounds: { halfX: CFG.desk.halfX, halfZ: CFG.desk.halfZ, clearance: 0 },
  });
  const samples = track.samples;
  const n = samples.length;

  let extentX = 0;
  let extentZ = 0;
  let offDesk = 0;
  for (const s of samples) {
    extentX = Math.max(extentX, Math.abs(s.x));
    extentZ = Math.max(extentZ, Math.abs(s.z));
    if (Math.abs(s.x) > DESK_LIMIT_X + LANE_MARGIN || Math.abs(s.z) > DESK_LIMIT_Z + LANE_MARGIN) offDesk++;
  }

  let maxCurvature = 0;
  let maxCurvatureAt = '';
  const tight: Report['tightSpots'] = [];
  for (let i = 0; i < n; i++) {
    const c = curvatureAt(track, i, 0.4);
    if (c > maxCurvature) {
      maxCurvature = c;
      maxCurvatureAt = `s${samples[i]!.s.toFixed(2)} (${samples[i]!.x.toFixed(2)},${samples[i]!.z.toFixed(2)})`;
    }
  }
  // one entry per tight *region*: contiguous samples above the threshold, reported at their peak
  const threshold = 2.6;
  for (let i = 0; i < n; i++) {
    if (curvatureAt(track, i, 0.4) < threshold) continue;
    if (curvatureAt(track, (i - 1 + n) % n, 0.4) >= threshold) continue; // not the start of a region
    let peak = 0;
    let peakIndex = i;
    let length = 0;
    let j = i;
    while (curvatureAt(track, j % n, 0.4) >= threshold && length < n) {
      const c = curvatureAt(track, j % n, 0.4);
      if (c > peak) {
        peak = c;
        peakIndex = j % n;
      }
      j++;
      length++;
    }
    tight.push({
      at: `s${samples[peakIndex]!.s.toFixed(2)} (${samples[peakIndex]!.x.toFixed(2)},${samples[peakIndex]!.z.toFixed(2)})`,
      curvature: +peak.toFixed(2),
      cornerSpeed: +Math.sqrt(CFG.car.maxLateralAccel / peak).toFixed(2),
    });
  }

  let laneGap = Infinity;
  let laneGapAt = '';
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // skip samples that are neighbours along the loop: their distance is the sample spacing, not a lane gap
      const along = Math.min(Math.abs(i - j), n - Math.abs(i - j));
      if (along * track.spacing < 0.5) continue;
      const dist = Math.hypot(samples[i]!.x - samples[j]!.x, samples[i]!.z - samples[j]!.z);
      if (dist < laneGap) {
        laneGap = dist;
        laneGapAt = `s${samples[i]!.s.toFixed(2)} ↔ s${samples[j]!.s.toFixed(2)}`;
      }
    }
  }

  let crossings = 0;
  for (let i = 0; i < n; i++) {
    const a = samples[i]!;
    const b = samples[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      const c = samples[j]!;
      const d = samples[(j + 1) % n]!;
      if (j === n - 1 && i === 0) continue;
      if (segmentsCross(a, b, c, d)) crossings++;
    }
  }

  const ok =
    offDesk === 0 && maxCurvature < 4.5 && laneGap > 0.45 && crossings === 0 && track.length > 11.5;

  return {
    name,
    length: +track.length.toFixed(2),
    samples: n,
    extentX: +extentX.toFixed(2),
    extentZ: +extentZ.toFixed(2),
    offDesk,
    maxCurvature: +maxCurvature.toFixed(2),
    maxCurvatureAt,
    tightSpots: tight,
    laneGap: +laneGap.toFixed(2),
    laneGapAt,
    selfCrossings: crossings,
    gates: track.gates.map((g) => `${g.kind === 'finish' ? 'finish' : `cp${g.number}`}@${g.s.toFixed(2)}`).join(' '),
    ok,
  };
}

const CANDIDATES: Circuit[] = [
  DESK_CIRCUIT, // the committed classroom table, measured exactly as src/sim/track.ts builds it
  {
    // B: the same circuit with hairpin B back against the left link, which buys 0.7 m of lap for a 0.2 m lane gap
    start: [-1.55, 0.49],
    legs: [
      { kind: 'line', to: [-1.55, -0.48] },
      { kind: 'arc', cx: -0.98, cz: -0.48, r: 0.57, fromDeg: 0, toDeg: 90 },
      { kind: 'line', to: [1.02, -1.05] },
      { kind: 'arc', cx: 1.02, cz: -0.71, r: 0.34, fromDeg: 90, toDeg: 270 },
      { kind: 'line', to: [-0.98, -0.37] },
      { kind: 'arc', cx: -0.98, cz: -0.03, r: 0.34, fromDeg: 270, toDeg: 90 },
      { kind: 'line', to: [1.02, 0.31] },
      { kind: 'arc', cx: 1.02, cz: 0.65, r: 0.34, fromDeg: 90, toDeg: 270 },
      { kind: 'line', to: [-1.05, 0.99] },
      { kind: 'arc', cx: -1.05, cz: 0.49, r: 0.5, fromDeg: 270, toDeg: 360 },
    ],
  },
  {
    // C: committed geometry with the whole loop pushed 0.06 m toward the far edge, to even out the runoff margins
    start: [-1.55, 0.55],
    legs: [
      { kind: 'line', to: [-1.55, -0.42] },
      { kind: 'arc', cx: -0.98, cz: -0.42, r: 0.57, fromDeg: 0, toDeg: 90 },
      { kind: 'line', to: [1.02, -0.99] },
      { kind: 'arc', cx: 1.02, cz: -0.65, r: 0.34, fromDeg: 90, toDeg: 270 },
      { kind: 'line', to: [-0.62, -0.31] },
      { kind: 'arc', cx: -0.62, cz: 0.03, r: 0.34, fromDeg: 270, toDeg: 90 },
      { kind: 'line', to: [1.02, 0.37] },
      { kind: 'arc', cx: 1.02, cz: 0.71, r: 0.34, fromDeg: 90, toDeg: 270 },
      { kind: 'line', to: [-1.05, 1.05] },
      { kind: 'arc', cx: -1.05, cz: 0.55, r: 0.5, fromDeg: 270, toDeg: 360 },
    ],
  },
];

for (const circuit of CANDIDATES) {
  const report = measure(`candidate ${String.fromCharCode(65 + CANDIDATES.indexOf(circuit))}`, circuit);
  console.log(JSON.stringify(report, null, 2));
}
