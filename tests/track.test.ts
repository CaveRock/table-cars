import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { followTrackIntent } from '../src/sim/driverAssist';
import { createSim, stepSim } from '../src/sim/state';
import { createTrack, gridSpots } from '../src/sim/track';
import { baselineFrame } from '../src/sim/visibility';
import type { Intent } from '../src/sim/types';

const DT = CFG.physics.dt;

describe('track (§7.1)', () => {
  const track = createTrack();

  it('is a lap long enough to span about four camera frames of desk', () => {
    // Measured: the desk is 3.9 camera frames, and a hairpin-free loop on it tops out near 10 m (§7.1).
    // M4 lengthens the lap towards the 15.5 m target with props and the two shortcuts; if it lands shorter,
    // the fix is more laps, not tighter corners.
    expect(track.length).toBeGreaterThan(9);
    expect(track.length).toBeLessThan(16);
    const deskArea = CFG.desk.halfX * 2 * CFG.desk.halfZ * 2;
    const frameArea =
      CFG.camera.frameW * CFG.camera.frameH * (1 / Math.sin((CFG.camera.pitchDeg * Math.PI) / 180));
    expect(deskArea / frameArea).toBeGreaterThan(3);
  });

  it('has no corner the car cannot take without braking (§8.2)', () => {
    // curvature over a 0.45 m arc; grip limit makes the flat-out centreline speed v = sqrt(maxLatAccel / k)
    const arc = 0.45;
    const span = Math.round(arc / track.spacing);
    let maxCurvature = 0;
    for (let i = 0; i < track.samples.length; i++) {
      const before = track.samples[(i - span + track.samples.length) % track.samples.length]!;
      const after = track.samples[(i + span) % track.samples.length]!;
      const turn = Math.abs(
        ((after.heading - before.heading + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI,
      );
      maxCurvature = Math.max(maxCurvature, turn / arc);
    }
    // 4.6 m⁻¹ is the sharpest corner the car may have to follow: it makes the tightest corner ~1.2 m/s flat
    // out against a 2 m/s top speed, so corners need braking but straights do not. Drivers who run wider than
    // the centreline get a faster line, which is the point of a desk-wide circuit.
    expect(maxCurvature).toBeLessThan(4.6);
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
  it('increases monotonically enough to count laps without checkpoints', () => {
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

    expect(car.progress).toBeGreaterThan(state.track.length * 2); // at least two laps in 40 s
    expect(worstRegression).toBeGreaterThan(-1.0); // never loses a whole corner of progress
    expect(car.state).toBe('live');
  });
});
