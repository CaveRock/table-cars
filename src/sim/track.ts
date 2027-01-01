import type { Vec2 } from './types';

/**
 * Classroom Table centreline (§7.2, §7.3). A serpentine circuit: up the left straight, a dive through the desk
 * interior where the book bridge and jump gap live, the far straight, the hairpin around the book stack, the
 * interior return, the pen rail chute, the eraser chicane, and the near straight back to the start.
 *
 * Authored as legs (`Leg`): straight lines and exact circular arcs, so a turn's radius is an authored value instead
 * of something the spline happens to produce. Two rules, both measured by `tools/circuit-lab.ts` /
 * `tools/track-report.ts` and guarded by tests/track.test.ts:
 *  - no turn is tighter than the car can take. Corner speed is √(maxLateralAccel / curvature) (§8.2), and the
 *    sharpest point of the sampled spline must stay under ~4.5 m⁻¹, which is ≈ 1.2 m/s flat out;
 *  - the lap has to earn its length. A rounded-rectangle circuit on this desk measures 9.7 m; the interior dive and
 *    the hairpin double back to push the lap towards the §7.1 target of 15.5 m without adding a hairpin the car
 *    cannot drive. Turn 4 is deliberately wrong-handed for exactly that reason.
 * The loop stays ~0.1–0.2 m inside the desk edge, leaving room for the taped lane markers render/trackMesh.ts draws
 * and for a car that runs wide. Shortcut lanes (`src/sim/shortcuts.ts`) run beside it, never through a checkpoint.
 */
/**
 * A leg of the circuit: a straight to an authored point, or an exact circular arc.
 *
 * Angles are **headings in degrees** in the sim convention (`forward = (sin h, -cos h)`, `h = 0` drives toward the
 * far edge). A point on an arc is `(cx - r cos h, cz - r sin h)`, which is what it means for the centre to sit on the
 * car's inside: a sweep where the heading increases is a right-hand turn, decreasing is a left-hand turn. Authoring
 * turns as arcs rather than as loose points is what keeps a corner from collapsing into a hairpin.
 */
export type Leg =
  | { kind: 'line'; to: [number, number] }
  | { kind: 'arc'; cx: number; cz: number; r: number; fromDeg: number; toDeg: number };

export interface Circuit {
  /** where the lap begins: the start/finish line sits here, so lap arc s = 0 */
  start: [number, number];
  legs: Leg[];
}


/**
 * M4 circuit: the Classroom Table of §7.2–§7.3, drawn as a four-lane serpentine so the lap covers the desk like
 * four camera frames rather than one ring. Lane 1 is the far straight (the notebook road), lane 3 the interior
 * straight (the ruler bridge / pen rail chute), lane 4 the near straight, and the three hairpins that join them are
 * the corners the props stand in: the book stack at the far-right hairpin, the stapler at the left hairpin, the
 * eraser blocks at the near-left corner. Hairpins are 180° arcs, which is how the lap reaches 14.5 m on a desk that
 * only measures 9.7 m as a plain ring — doubling back, not sharper corners.
 */
export const DESK_CIRCUIT: Circuit = {
  start: [-1.55, 0.49], // start/finish line on the left link; the grid parks behind it, toward the near edge
  legs: [
    { kind: 'line', to: [-1.55, -0.48] }, // left link straight, North
    { kind: 'arc', cx: -0.98, cz: -0.48, r: 0.57, fromDeg: 0, toDeg: 90 }, // Turn 1: far-left corner
    { kind: 'line', to: [1.02, -1.05] }, // lane 1: far straight, East — the notebook road
    { kind: 'arc', cx: 1.02, cz: -0.71, r: 0.34, fromDeg: 90, toDeg: 270 }, // hairpin A (right): the book stack
    { kind: 'line', to: [-0.62, -0.37] }, // lane 2: interior straight, West
    { kind: 'arc', cx: -0.62, cz: -0.03, r: 0.34, fromDeg: 270, toDeg: 90 }, // hairpin B (left): the stapler corner
    { kind: 'line', to: [1.02, 0.31] }, // lane 3: interior straight, East — the ruler bridge and pen rail chute
    { kind: 'arc', cx: 1.02, cz: 0.65, r: 0.34, fromDeg: 90, toDeg: 270 }, // hairpin C (right): the tape dispenser
    { kind: 'line', to: [-1.05, 0.99] }, // lane 4: near straight, West
    { kind: 'arc', cx: -1.05, cz: 0.49, r: 0.5, fromDeg: 270, toDeg: 360 }, // Turn 6: eraser chicane corner, back North
  ],
};

const TARGET_SPACING = 0.05;
/** How far along the loop a checkpoint may slide to find straight road (§7.1). */
const GATE_PLACEMENT_SEARCH = 0.5;
/** The arc over which a gate's spot is judged straight (§8.2). */
const GATE_CURVATURE_ARC = 0.45;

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
  /** half the width a gate line wants, measured from the centreline */
  gateHalfSpan: number;
  /** the desk: a gate line runs across the lane but never off the table, so pass the desk rectangle (clearance 0) */
  bounds: DeskBounds;
}

/** sim heading convention: forward = (sin h, -cos h), so h = atan2(dx, -dz) */
function headingFromDelta(dx: number, dz: number): number {
  return Math.atan2(dx, -dz);
}

/**
 * How sharp the road is at one sample: heading turn per metre, measured over an arc centred on the sample. One
 * definition of "how sharp is this corner", shared by gate placement, the corner speed limits (§8.2) and the tests.
 */
export function trackCurvatureAt(track: Pick<Track, 'samples' | 'spacing'>, index: number, arc = 0.45): number {
  const span = Math.max(1, Math.round(arc / 2 / track.spacing));
  const n = track.samples.length;
  const before = track.samples[(index - span + n) % n]!;
  const after = track.samples[(index + span) % n]!;
  const turn = Math.abs(
    ((after.heading - before.heading + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI,
  );
  return turn / (span * 2 * track.spacing);
}

export function createTrack(options: TrackOptions): Track {
  return createTrackFromCircuit(DESK_CIRCUIT, options);
}

/** Exposed so `tools/circuit-lab.ts` can measure a candidate circuit before it is committed. */
export function createTrackFromCircuit(circuit: Circuit, options: TrackOptions): Track {
  /**
   * The path is built exactly from its legs: straight lines and circular arcs joined where an arc's entry heading
   * matches the line it leaves. A fitted spline is what M2 used, and it *cuts* authored arcs — a 0.34 m hairpin
   * measured 5.9 m⁻¹ through Catmull-Rom, a corner the car cannot take above a crawl — which would make the authored
   * radius a fiction. With an exact path the `r` in the leg list is the radius a driver actually gets, and corner
   * speed follows from it directly (§8.2).
   */
  const pointOnArc = (leg: Extract<Leg, { kind: 'arc' }>, headingDeg: number): Vec2 => {
    const h = (headingDeg * Math.PI) / 180;
    const side = leg.toDeg >= leg.fromDeg ? -1 : 1; // right turn: centre on the car's inside; left turn: the other side
    return { x: leg.cx + side * leg.r * Math.cos(h), z: leg.cz + side * leg.r * Math.sin(h) };
  };

  interface Span {
    leg: Leg;
    from: Vec2;
    startS: number;
    length: number;
  }

  const spans: Span[] = [];
  let cursor = { x: circuit.start[0]!, z: circuit.start[1]! };
  for (const leg of circuit.legs) {
    const startS = spans.reduce((n, sp) => n + sp.length, 0);
    if (leg.kind === 'line') {
      const to = { x: leg.to[0]!, z: leg.to[1]! };
      spans.push({ leg, from: cursor, startS, length: Math.hypot(to.x - cursor.x, to.z - cursor.z) });
      cursor = to;
    } else {
      const arcLength = (leg.r * Math.abs(leg.toDeg - leg.fromDeg) * Math.PI) / 180;
      spans.push({ leg, from: pointOnArc(leg, leg.fromDeg), startS, length: arcLength });
      cursor = pointOnArc(leg, leg.toDeg);
    }
  }
  const length = spans.reduce((n, sp) => n + sp.length, 0);

  // resample at even spacing: sample index and arc length agree exactly
  const count = Math.max(8, Math.round(length / TARGET_SPACING));
  const spacing = length / count;
  const samples: TrackSample[] = [];
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    const span = spans.find((sp) => s < sp.startS + sp.length) ?? spans[spans.length - 1]!;
    const u = span.length > 1e-9 ? (s - span.startS) / span.length : 0;
    const leg = span.leg;
    if (leg.kind === 'line') {
      const to = { x: leg.to[0]!, z: leg.to[1]! };
      samples.push({
        x: span.from.x + (to.x - span.from.x) * u,
        z: span.from.z + (to.z - span.from.z) * u,
        s,
        heading: headingFromDelta(to.x - span.from.x, to.z - span.from.z),
      });
    } else {
      const headingDeg = leg.fromDeg + (leg.toDeg - leg.fromDeg) * u;
      const p = pointOnArc(leg, headingDeg);
      samples.push({ x: p.x, z: p.z, s, heading: (headingDeg * Math.PI) / 180 });
    }
  }

  const half = length / 2;

  const indexAtS = (s: number): number => {
    const wrapped = ((s % length) + length) % length;
    return Math.min(samples.length - 1, Math.max(0, Math.round(wrapped / spacing)));
  };

  /** Heading turn per metre over `arc` metres of the loop: how sharp the road is at a sample. */
  const curvatureAt = (index: number, arc: number): number => trackCurvatureAt({ samples, spacing }, index, arc);

  /**
   * The straightest piece of road near an arc position. Gates belong on a straight on purpose: a gate line across the
   * outside of a corner, or across a chicane apex, is one the fast line through that corner drives around, and losing
   * a lap for driving a corner well is a bug players cannot see. The search walks outward from the target in both
   * directions, so a gate only moves when its own spot is genuinely cornered, and moves as little as it has to: the
   * lap is meant to stay evenly divided.
   */
  const straightestNear = (s: number, search: number): TrackSample => {
    const target = indexAtS(s);
    const window = Math.max(1, Math.round(search / spacing));
    let best = samples[target]!;
    let bestSharpness = curvatureAt(target, GATE_CURVATURE_ARC);
    for (let step = 1; step <= window; step++) {
      for (const i of [(target + step) % samples.length, (target - step + samples.length) % samples.length]) {
        const sharpness = curvatureAt(i, GATE_CURVATURE_ARC);
        if (sharpness < bestSharpness - 1e-9) {
          bestSharpness = sharpness;
          best = samples[i]!;
        }
      }
    }
    return best;
  };

  /**
   * How far along a direction a point may travel before it leaves the desk. A gate that reaches an edge stops there,
   * flush with it: a gate line spanning the whole desk cannot be driven around, which is what makes running wide a
   * corner-cutting tactic rather than a way of cheating a checkpoint.
   */
  const roomToEdge = (p: number, direction: number, half: number): number => {
    if (direction > 1e-9) return (half - p) / direction;
    if (direction < -1e-9) return (-half - p) / direction;
    return Infinity;
  };

  const gateSpan = (sample: TrackSample, right: Vec2): { forward: number; back: number } => {
    const limit = options.bounds;
    const forward = Math.min(
      options.gateHalfSpan,
      roomToEdge(sample.x, right.x, limit.halfX),
      roomToEdge(sample.z, right.z, limit.halfZ),
    );
    const back = Math.min(
      options.gateHalfSpan,
      roomToEdge(sample.x, -right.x, limit.halfX),
      roomToEdge(sample.z, -right.z, limit.halfZ),
    );
    return { forward: Math.max(0, forward), back: Math.max(0, back) };
  };

  // gate lines across the desk: evenly spaced checkpoints, each slid onto the straightest road nearby, then the
  // finish line at s = 0 (§7.1)
  const gates: Gate[] = [];
  const buildGate = (sample: TrackSample, index: number, kind: 'checkpoint' | 'finish', number: number): Gate => {
    const right = { x: Math.cos(sample.heading), z: Math.sin(sample.heading) };
    const span = gateSpan(sample, right);
    return {
      kind,
      number,
      s: sample.s,
      index,
      a: { x: sample.x - right.x * span.back, z: sample.z - right.z * span.back },
      b: { x: sample.x + right.x * span.forward, z: sample.z + right.z * span.forward },
      forward: { x: Math.sin(sample.heading), z: -Math.cos(sample.heading) },
    };
  };
  for (let k = 1; k <= options.checkpoints; k++) {
    const at = straightestNear((length * k) / (options.checkpoints + 1), GATE_PLACEMENT_SEARCH);
    gates.push(buildGate(at, indexAtS(at.s), 'checkpoint', k));
  }
  gates.push(buildGate(samples[0]!, 0, 'finish', 0));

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
