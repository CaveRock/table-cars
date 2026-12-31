import type { Vec2 } from './types';

/**
 * Classroom Table centreline for M2: a rounded-rectangle circuit with one chicane on each long side and a
 * slight wiggle on the short sides. Clockwise on screen: up the left side, along the far edge, down the right
 * side, back along the near edge; progress increases in that direction.
 *
 * Authored to two rules that keep the lap drivable (§8.2), both checked by tests/track.test.ts and measured by
 * `node --experimental-strip-types tools/track-report.ts`:
 *  - the four 90° corners are sampled as arcs (three control points each, r = 0.62 m) so the spline cannot
 *    collapse a corner into a hairpin;
 *  - every chicane kink sits ~0.6 m clear of a corner, and dips ~0.36 m over ~0.65 m of travel.
 * The sharpest centreline corner measures ~4 m⁻¹ (tools/track-report.ts), which the grip limit (§8.2) turns
 * into about 1.2 m/s flat out against a 2 m/s top speed: corners need braking, straights do not, and running
 * off the centreline around a corner is faster than following it — which is the point of a desk-wide circuit.
 * The whole loop sits about 0.25 m inside the desk edge, which leaves room for the taped lane markers
 * render/trackMesh.ts draws and for a car that runs wide. M4 reshapes the interior with stationery props and
 * adds the two shortcuts that bring the lap towards the §7.1 target of ~15.5 m.
 */
const CONTROL_POINTS: [number, number][] = [
  [-1.55, 0.0], // 0: start/finish line, on the left straight
  [-1.55, -0.4], // far-left corner (arc, r 0.62)
  [-1.368, -0.838],
  [-0.93, -1.02],
  [-0.33, -0.66], // chicane 1 on the far straight (inward)
  [0.33, -1.02], // out
  [0.93, -1.02], // far-right corner
  [1.368, -0.838],
  [1.55, -0.4],
  [1.42, 0.0], // right-side wiggle (inward)
  [1.55, 0.4], // near-right corner
  [1.368, 0.838],
  [0.93, 1.02],
  [0.33, 0.66], // chicane 2 on the near straight (inward)
  [-0.33, 1.02], // out
  [-0.93, 1.02], // near-left corner
  [-1.368, 0.838],
  [-1.55, 0.4], // back onto the left straight to 0
];

const SUBDIVISIONS = 24;
const TARGET_SPACING = 0.05;

export interface TrackSample {
  x: number;
  z: number;
  /** arc length from the start/finish line */
  s: number;
  heading: number;
}

export interface Track {
  samples: TrackSample[];
  length: number;
  spacing: number;
  /** checkpoint gates in crossing order, then the finish line (§7.1) */
  gates: Gate[];
  nearestIndex(x: number, z: number, hint: number, window: number): number;
  indexAtS(s: number): number;
  /** wraps a progress delta into [-length/2, length/2) so laps and reversing are handled monotonically */
  wrapDelta(delta: number): number;
}

/** A line across the desk that a car must cross, in order and in the right direction, for a lap to count (§7.1). */
export interface Gate {
  kind: 'checkpoint' | 'finish';
  /** 1..n for checkpoints, 0 for the finish line */
  number: number;
  /** arc position around the loop */
  s: number;
  /** nearest centreline sample */
  index: number;
  /** ends of the gate line */
  a: Vec2;
  b: Vec2;
  /** centreline direction here: crossing along it is the correct direction */
  forward: Vec2;
}

export interface TrackOptions {
  /** checkpoint gates evenly spaced around the loop (§7.1) */
  checkpoints: number;
  /** half the width of a gate line, measured from the centreline */
  gateHalfSpan: number;
}

/**
 * Centripetal Catmull-Rom through a closed control loop. Centripetal parameterisation (alpha 0.5) avoids
 * the cusps and overshoot that uniform parameterisation produces on hand-authored, unevenly spaced points.
 * `t` is the arc fraction along the p1→p2 segment.
 */
function splinePoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const knot = (a: Vec2, b: Vec2): number => Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z));
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const u = t1 + t * (t2 - t1);

  const lerp = (a: Vec2, b: Vec2, s: number): Vec2 => ({
    x: a.x + (b.x - a.x) * s,
    z: a.z + (b.z - a.z) * s,
  });

  const guard = (span: number): number => (Math.abs(span) < 1e-6 ? 0 : span);
  const ratio = (num: number, den: number): number => (den === 0 ? 0 : num / den);

  const a1 = lerp(p0, p1, ratio(u - t0, guard(t1 - t0)));
  const a2 = lerp(p1, p2, ratio(u - t1, guard(t2 - t1)));
  const a3 = lerp(p2, p3, ratio(u - t2, guard(t3 - t2)));
  const b1 = lerp(a1, a2, ratio(u - t0, guard(t2 - t0)));
  const b2 = lerp(a2, a3, ratio(u - t1, guard(t3 - t1)));
  return lerp(b1, b2, ratio(u - t1, guard(t2 - t1)));
}

/** sim heading convention: forward = (sin h, -cos h), so h = atan2(dx, -dz) */
function headingFromDelta(dx: number, dz: number): number {
  return Math.atan2(dx, -dz);
}

export function createTrack(options: TrackOptions): Track {
  const controls = CONTROL_POINTS.map(([x, z]) => ({ x, z }));
  const n = controls.length;

  // dense evaluation
  const dense: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = controls[(i - 1 + n) % n]!;
    const p1 = controls[i]!;
    const p2 = controls[(i + 1) % n]!;
    const p3 = controls[(i + 2) % n]!;
    for (let k = 0; k < SUBDIVISIONS; k++) {
      dense.push(splinePoint(p0, p1, p2, p3, k / SUBDIVISIONS));
    }
  }

  // cumulative arc length, including the closing segment
  const cumulative: number[] = [0];
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1]!;
    const b = dense[i]!;
    cumulative.push(cumulative[i - 1]! + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const last = dense[dense.length - 1]!;
  const first = dense[0]!;
  const length = cumulative[dense.length - 1]! + Math.hypot(first.x - last.x, first.z - last.z);

  // resample at even spacing so index ↔ arc length is exact
  const count = Math.max(8, Math.round(length / TARGET_SPACING));
  const spacing = length / count;
  const samples: TrackSample[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    while (cursor + 1 < dense.length && cumulative[cursor + 1]! < s) cursor++;
    const a = dense[cursor]!;
    const b = dense[Math.min(cursor + 1, dense.length - 1)]!;
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const t = segLen > 1e-9 ? Math.min(1, Math.max(0, (s - cumulative[cursor]!) / segLen)) : 0;
    samples.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s, heading: 0 });
  }

  for (let i = 0; i < samples.length; i++) {
    const prev = samples[(i - 1 + samples.length) % samples.length]!;
    const next = samples[(i + 1) % samples.length]!;
    samples[i]!.heading = headingFromDelta(next.x - prev.x, next.z - prev.z);
  }

  const half = length / 2;

  const indexAtS = (s: number): number => {
    const wrapped = ((s % length) + length) % length;
    return Math.min(samples.length - 1, Math.max(0, Math.round(wrapped / spacing)));
  };

  // gate lines across the desk: evenly spaced checkpoints, then the finish line at s = 0 (§7.1)
  const gates: Gate[] = [];
  const buildGate = (s: number, kind: 'checkpoint' | 'finish', number: number): Gate => {
    const index = indexAtS(s);
    const sample = samples[index]!;
    const right = { x: Math.cos(sample.heading), z: Math.sin(sample.heading) };
    const span = options.gateHalfSpan;
    return {
      kind,
      number,
      s,
      index,
      a: { x: sample.x - right.x * span, z: sample.z - right.z * span },
      b: { x: sample.x + right.x * span, z: sample.z + right.z * span },
      forward: { x: Math.sin(sample.heading), z: -Math.cos(sample.heading) },
    };
  };
  for (let k = 1; k <= options.checkpoints; k++) {
    gates.push(buildGate((length * k) / (options.checkpoints + 1), 'checkpoint', k));
  }
  gates.push(buildGate(0, 'finish', 0));

  return {
    samples,
    length,
    spacing,
    gates,
    indexAtS,
    nearestIndex(x: number, z: number, hint: number, window: number): number {
      let best = hint;
      let bestDist = Infinity;
      for (let step = -window; step <= window; step++) {
        const i = (((hint + step) % samples.length) + samples.length) % samples.length;
        const sample = samples[i]!;
        const dist = (sample.x - x) ** 2 + (sample.z - z) ** 2;
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
      return best;
    },
    wrapDelta(delta: number): number {
      return ((((delta + half) % length) + length) % length) - half;
    },
  };
}

/** Column spacing on the grid: the two columns straddle the centreline inside the taped lane (§7.3). */
const GRID_COLUMN_OFFSET = 0.11;
/** Rows are staggered half a car so nobody is boxed in at the lights. */
const GRID_ROW_STAGGER = 0.28;

/** Desk bounds a parked car must respect, passed in so the track model stays independent of the desk (§4). */
export interface DeskBounds {
  halfX: number;
  halfZ: number;
  /** keep this much clearance from the edge, so a parked car is fully on the desk */
  clearance: number;
}

/** Grid spots just behind the start/finish line: two columns side by side, the back pair staggered (§7.3). */
export function gridSpots(
  track: Track,
  count: number,
  bounds: DeskBounds,
): { x: number; z: number; heading: number; s: number }[] {
  const spots: { x: number; z: number; heading: number; s: number }[] = [];
  const keepOnDesk = (value: number, half: number): number =>
    Math.max(-half + bounds.clearance, Math.min(half - bounds.clearance, value));
  for (let i = 0; i < count; i++) {
    const column = i % 2;
    const row = Math.floor(i / 2);
    const s = -GRID_ROW_STAGGER * (row + 1); // signed: behind the start/finish line
    const sample = track.samples[track.indexAtS(s)]!;
    // the car's right axis for a heading h is (cos h, sin h)
    const lateral = column === 0 ? -GRID_COLUMN_OFFSET : GRID_COLUMN_OFFSET;
    spots.push({
      x: keepOnDesk(sample.x + Math.cos(sample.heading) * lateral, bounds.halfX),
      z: keepOnDesk(sample.z + Math.sin(sample.heading) * lateral, bounds.halfZ),
      heading: sample.heading,
      s,
    });
  }
  return spots;
}
