import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { followTrackIntent } from '../src/sim/driverAssist';
import { createSim, stepSim, TRACK_OPTIONS } from '../src/sim/state';
import { createTrack, DESK_CIRCUIT, gridSpots, type Track } from '../src/sim/track';
import { baselineFrame } from '../src/sim/visibility';
import type { Intent } from '../src/sim/types';

const DT = CFG.physics.dt;

/**
 * How sharp the centreline is at one sample: heading turn per metre over a 0.45 m arc, measured with the arc
 * centred on the sample. (`span` samples on each side, so the arc actually covered is 2 span spacing wide.)
 */
function curvatureAtSample(track: Track, index: number, arc = 0.45): number {
  const span = Math.max(1, Math.round(arc / 2 / track.spacing));
  const n = track.samples.length;
  const before = track.samples[(index - span + n) % n]!;
  const after = track.samples[(index + span) % n]!;
  const turn = Math.abs(
    ((after.heading - before.heading + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI,
  );
  return turn / (span * 2 * track.spacing);
}

describe('track (§7.1)', () => {
  const track = createTrack(TRACK_OPTIONS);

  it('is a lap long enough to span about four camera frames of desk', () => {
    // The M2 ring measured 9.67 m; the M4 serpentine measures 13.21 m by doubling back through the desk interior
    // rather than by tightening corners (§7.1). Short of the 15.5 m target, and the rest is the lap count's job.
    expect(track.length).toBeGreaterThan(12);
    expect(track.length).toBeLessThan(16);
    const deskArea = CFG.desk.halfX * 2 * CFG.desk.halfZ * 2;
    const frameArea =
      CFG.camera.frameW * CFG.camera.frameH * (1 / Math.sin((CFG.camera.pitchDeg * Math.PI) / 180));
    expect(deskArea / frameArea).toBeGreaterThan(3);
  });

  it('has no corner the car cannot take without braking (§8.2)', () => {
    const maxCurvature = track.samples.reduce((worst, _sample, i) => Math.max(worst, curvatureAtSample(track, i)), 0);
    // 3.5 per metre is the sharpest centreline corner allowed: it makes the tightest corner 1.36 m/s flat out
    // against a 2 m/s top speed, so corners need braking but straights do not. Drivers who run wider than the
    // centreline get a faster line, which is the point of a desk-wide circuit.
    expect(maxCurvature).toBeLessThan(3.5);
  });

  it('makes the authored turn radii real (§7.1)', () => {
    // The circuit is built from exact lines and arcs, so an authored radius is the radius a driver actually gets.
    // The spline M2 used cut those corners: a 0.34 m hairpin measured 5.9 per metre, a corner the car could not
    // take above a crawl, which made the authored radius a fiction.
    for (const leg of DESK_CIRCUIT.legs) {
      if (leg.kind !== 'arc') continue;
      const midHeading = ((leg.fromDeg + leg.toDeg) / 2) * (Math.PI / 180);
      let nearestIndex = 0;
      let best = Infinity;
      track.samples.forEach((sample, i) => {
        const radialError = Math.abs(Math.hypot(sample.x - leg.cx, sample.z - leg.cz) - leg.r);
        const turnError =
          Math.abs(
            ((sample.heading - midHeading + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI,
          ) * leg.r;
        const score = radialError + turnError;
        if (score < best) {
          best = score;
          nearestIndex = i;
        }
      });
      const realised = curvatureAtSample(track, nearestIndex);
      expect(realised).toBeGreaterThan(0.8 / leg.r);
      expect(realised).toBeLessThan(1.2 / leg.r);
    }
  });

  it('keeps neighbouring lanes far enough apart that a car fits between them', () => {
    let gap = Infinity;
    const n = track.samples.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const along = Math.min(Math.abs(i - j), n - Math.abs(i - j));
        if (along * track.spacing < 0.5) continue; // the same lane, nearby
        gap = Math.min(
          gap,
          Math.hypot(track.samples[i]!.x - track.samples[j]!.x, track.samples[i]!.z - track.samples[j]!.z),
        );
      }
    }
    // 0.4 m is the 0.11 m car plus room to run wide. A lap that doubles back with 0.2 m between lanes would put
    // two lanes of traffic on top of each other, which is unraceable and unseeable on screen.
    expect(gap).toBeGreaterThan(0.4);
  });

  it('never crosses itself, so lap progress has one meaning (§7.1)', () => {
    const crosses = (
      a: { x: number; z: number },
      b: { x: number; z: number },
      c: { x: number; z: number },
      d: { x: number; z: number },
    ): boolean => {
      const sign = (p: { x: number; z: number }, q: { x: number; z: number }, r: { x: number; z: number }) =>
        Math.sign((q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x));
      const ab = [sign(c, d, a), sign(c, d, b)];
      const cd = [sign(a, b, c), sign(a, b, d)];
      return ab[0] !== ab[1] && cd[0] !== cd[1] && ab[0] !== 0 && ab[1] !== 0;
    };

    const n = track.samples.length;
    let crossings = 0;
    for (let i = 0; i < n; i++) {
      const a = track.samples[i]!;
      const b = track.samples[(i + 1) % n]!;
      for (let j = i + 2; j < n; j++) {
        if (j === n - 1 && i === 0) continue; // the closing joint
        if (crosses(a, b, track.samples[j]!, track.samples[(j + 1) % n]!)) crossings++;
      }
    }
    expect(crossings).toBe(0);
  });

  it('keeps every centreline sample on the desk with room to run wide', () => {
    for (const sample of track.samples) {
      expect(Math.abs(sample.x)).toBeLessThan(CFG.desk.halfX - 0.1);
      expect(Math.abs(sample.z)).toBeLessThan(CFG.desk.halfZ - 0.05);
    }
  });

  it('samples at even arc spacing so index and arc length agree', () => {
    for (let i = 1; i < track.samples.length; i++) {
      expect(track.samples[i]!.s - track.samples[i - 1]!.s).toBeCloseTo(track.spacing, 6);
    }
    expect(track.indexAtS(0)).toBe(0);
    expect(track.indexAtS(track.length)).toBe(0);
  });

  it('wraps progress deltas so laps and reversing stay monotonic', () => {
    expect(track.wrapDelta(track.length + 0.1)).toBeCloseTo(0.1, 6);
    expect(track.wrapDelta(-track.length - 0.1)).toBeCloseTo(-0.1, 6);
    expect(track.wrapDelta(0.3)).toBeCloseTo(0.3, 6);
  });

  it('searches only near the hint, so progress cannot snap across the loop', () => {
    const far = Math.floor(track.samples.length / 2);
    const farSample = track.samples[far]!;
    const found = track.nearestIndex(farSample.x, farSample.z, 0, 30);
    const distance = Math.abs(found - far);
    const wrapped = Math.min(distance, track.samples.length - distance);
    expect(wrapped).toBeGreaterThan(10); // it stayed near the hint instead of teleporting
  });

  it('has the checkpoints in crossing order, then the finish line (§7.1)', () => {
    expect(track.gates.length).toBe(CFG.race.checkpoints + 1);
    const checkpoints = track.gates.slice(0, CFG.race.checkpoints);
    expect(checkpoints.every((gate) => gate.kind === 'checkpoint')).toBe(true);
    expect(checkpoints.map((gate) => gate.number)).toEqual([1, 2, 3, 4]);
    expect(checkpoints.every((gate, i) => gate.s > (i === 0 ? 0 : checkpoints[i - 1]!.s))).toBe(true);
    expect(track.gates[CFG.race.checkpoints]!.kind).toBe('finish');
    expect(track.gates[CFG.race.checkpoints]!.s).toBe(0);

    // evenly spaced, but each one slid to the straightest road within the placement search (§7.1)
    const spacing = track.length / (CFG.race.checkpoints + 1);
    for (const gate of checkpoints) {
      expect(Math.abs(gate.s - spacing * gate.number)).toBeLessThan(0.5 + track.spacing);
    }
    for (let i = 1; i < checkpoints.length; i++) {
      expect(checkpoints[i]!.s - checkpoints[i - 1]!.s).toBeGreaterThan(1.2); // never bunched up on each other
    }
  });

  it('puts every checkpoint on straight road, where the fast line cannot miss it (§7.1)', () => {
    // A gate across a corner or a chicane apex is one the outside line drives around, which silently loses a lap.
    // Gates are slid to the straightest nearby road, and on the serpentine that means every checkpoint sits on a lane:
    // the checkpoints measure 0 curvature while the hairpins reach 2.9.
    for (const gate of track.gates) {
      expect(curvatureAtSample(track, gate.index)).toBeLessThan(1.2);
    }
  });

  it('lays every gate across the desk, clamped flush where the lane runs beside an edge', () => {
    const half = CFG.race.gateHalfSpan;
    for (const gate of track.gates) {
      const centre = track.samples[gate.index]!;
      // the gate line passes through the centreline sample, with the sample well inside the line
      const along = { x: gate.b.x - gate.a.x, z: gate.b.z - gate.a.z };
      const toCentre = { x: centre.x - gate.a.x, z: centre.z - gate.a.z };
      const span2 = along.x * along.x + along.z * along.z;
      expect(Math.abs(along.x * toCentre.z - along.z * toCentre.x)).toBeLessThan(1e-6); // collinear with the line
      const t = (toCentre.x * along.x + toCentre.z * along.z) / span2;
      expect(t).toBeGreaterThan(0.25);
      expect(t).toBeLessThan(0.75);

      // the line's forward direction is the racing direction through the gate
      expect(gate.forward.x).toBeCloseTo(Math.sin(centre.heading), 6);
      expect(gate.forward.z).toBeCloseTo(-Math.cos(centre.heading), 6);

      // as wide as the tunable asks for where the desk allows it, and never off the desk
      const back = Math.hypot(centre.x - gate.a.x, centre.z - gate.a.z);
      const forward = Math.hypot(gate.b.x - centre.x, gate.b.z - centre.z);
      expect(back).toBeLessThanOrEqual(half + 1e-9);
      expect(forward).toBeLessThanOrEqual(half + 1e-9);
      expect(back + forward).toBeGreaterThan(half); // wide enough that no car slips round the end
      for (const end of [gate.a, gate.b]) {
        expect(Math.abs(end.x)).toBeLessThanOrEqual(CFG.desk.halfX + 1e-9);
        expect(Math.abs(end.z)).toBeLessThanOrEqual(CFG.desk.halfZ + 1e-9);
      }

      // a clamped side ends flush with the desk edge, so there is no gap to drive through
      const clampedSide = Math.abs(back - half) > 1e-6 ? gate.a : Math.abs(forward - half) > 1e-6 ? gate.b : null;
      if (clampedSide) {
        const onEdge =
          Math.abs(Math.abs(clampedSide.x) - CFG.desk.halfX) < 1e-6 ||
          Math.abs(Math.abs(clampedSide.z) - CFG.desk.halfZ) < 1e-6;
        expect(onEdge).toBe(true);
      }
    }
  });

  it('places the grid on the desk, behind the start line', () => {
    const spots = gridSpots(track, 4, {
      halfX: CFG.desk.halfX,
      halfZ: CFG.desk.halfZ,
      clearance: CFG.desk.carHalfLength + CFG.desk.gridClearance,
    });
    expect(spots.length).toBe(4);
    for (const spot of spots) {
      expect(Math.abs(spot.x)).toBeLessThan(CFG.desk.halfX);
      expect(Math.abs(spot.z)).toBeLessThan(CFG.desk.halfZ);
      expect(spot.s).toBeLessThan(0);
    }
    // columns 1 and 2 sit side by side on the line, then the next pair sits behind them
    expect(spots[0]!.s).toBe(spots[1]!.s);
    expect(spots[2]!.s).toBeLessThan(spots[0]!.s);
    // and the two columns are laterally separated
    const separation = Math.hypot(spots[0]!.x - spots[1]!.x, spots[0]!.z - spots[1]!.z);
    expect(separation).toBeGreaterThan(0.2);
  });
});

describe('track progress during a driven lap (§7.1)', () => {
  it('drives a gated lap after lap without losing progress', () => {
    const state = createSim(1, 11);
    const car = state.cars[0];
    if (!car) throw new Error('no car');

    let peak = car.progress;
    let worstRegression = 0;
    for (let t = 0; t < 40; t += DT) {
      const intent: Intent = followTrackIntent(car, state.track, { speedScale: 0.95 });
      stepSim(state, new Map([[car.id, intent]]), DT, baselineFrame(car.pos.x, car.pos.z));
      peak = Math.max(peak, car.progress);
      worstRegression = Math.min(worstRegression, car.progress - peak);
    }

    expect(car.progress).toBeGreaterThan(state.track.length * 2); // at least two laps' worth of distance in 40 s
    expect(worstRegression).toBeGreaterThan(-1.0); // never loses a whole corner of progress
    // the laps that count are the ones that cleared every gate, and 4 laps ends the heat
    expect(car.laps).toBeGreaterThanOrEqual(2);
    expect(car.lapArmed).toBe(true);
    expect(car.state === 'live' || car.state === 'finished').toBe(true);
  });
});
