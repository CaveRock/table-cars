import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { createCar } from '../src/sim/car';
import { standingsOf, timeGapToLeader } from '../src/sim/elimination';
import { seedGateSides, updateRaceProgress, updateRaceState } from '../src/sim/racing';
import { createSim, TRACK_OPTIONS } from '../src/sim/state';
import { createTrack } from '../src/sim/track';
import type { CarState, Vec2 } from '../src/sim/types';

const track = createTrack(TRACK_OPTIONS);

/** Snapped arc position of the sample nearest `s`, the same value the sim would read. */
const snap = (s: number): number => track.samples[track.indexAtS(s)]!.s;

/** A point on the centreline at arc `s`, pushed `lateral` metres to the right of the racing direction. */
function pointAt(s: number, lateral: number): Vec2 {
  const sample = track.samples[track.indexAtS(s)]!;
  return {
    x: sample.x + Math.cos(sample.heading) * lateral,
    z: sample.z + Math.sin(sample.heading) * lateral,
  };
}

/**
 * Moves a car along the loop in ~10 cm hops, as if the sim had stepped it there, and runs the gate logic on each
 * hop. Each hop is far shorter than a gate line is wide, so a crossing is never skipped by accident. `lateral` is
 * how far off the centreline the car is running, which is how a corner can be cut (§7.1).
 */
function move(car: CarState, fromS: number, toS: number, lateral: number, time: number): void {
  const hops = Math.max(1, Math.ceil(Math.abs(toS - fromS) / 0.1));
  let previousS = snap(fromS);
  for (let i = 1; i <= hops; i++) {
    const s = fromS + ((toS - fromS) * i) / hops;
    const index = track.indexAtS(s);
    const at = track.samples[index]!;
    const from = { x: car.pos.x, z: car.pos.z };
    car.pos = pointAt(s, lateral);
    car.progress += track.wrapDelta(at.s - previousS);
    car.trackIndex = index;
    car.trackS = at.s;
    previousS = at.s;
    updateRaceProgress(car, track, from, time);
  }
}

/** A car parked where the grid parks it: on the centreline, behind the finish line. */
function carOnGrid(): CarState {
  const s = -0.3;
  const index = track.indexAtS(s);
  const at = track.samples[index]!;
  const car = createCar(0, { x: at.x, z: at.z }, at.heading, { index, s: at.s });
  seedGateSides(car, track); // the same seeding createSim does
  return car;
}

describe('checkpoints and laps (§7.1)', () => {
  it('arms lap 1 on the first crossing of the line, without finishing one', () => {
    const car = carOnGrid();
    expect(car.lapArmed).toBe(false);
    move(car, -0.3, 0.4, 0, 2);
    expect(car.lapArmed).toBe(true);
    expect(car.laps).toBe(0);
    expect(car.nextGate).toBe(0);
    expect(car.missedGateUntil).toBe(0);
  });

  it('counts a lap that cleared every gate in order', () => {
    const car = carOnGrid();
    move(car, -0.3, 0.4, 0, 2); // arms lap 1 at t = 2
    move(car, 0.4, track.length + 0.4, 0, 10); // gates 1-4, then the line
    expect(car.laps).toBe(1);
    expect(car.nextGate).toBe(0);
    expect(car.missedGateUntil).toBe(0);
    expect(car.lastLap).toBeCloseTo(8, 6);
    expect(car.bestLap).toBeCloseTo(8, 6);

    move(car, track.length + 0.4, track.length * 2 + 0.4, 0, 22); // a slower second lap
    expect(car.laps).toBe(2);
    expect(car.lastLap).toBeCloseTo(12, 6);
    expect(car.bestLap).toBeCloseTo(8, 6);
  });

  it('credits a car holding the outermost line the desk allows through every checkpoint (§7.1)', () => {
    // The outside of a corner is the fast line on this desk, and gate lines are clamped flush with the desk edge,
    // so the outermost line a car can physically hold still has to cross the tape. Only a cut through the interior
    // should cost a checkpoint.
    const half = CFG.race.gateHalfSpan;
    for (const gate of track.gates) {
      if (gate.kind !== 'checkpoint') continue;
      const centre = track.samples[gate.index]!;
      const back = Math.hypot(centre.x - gate.a.x, centre.z - gate.a.z);
      const forward = Math.hypot(gate.b.x - centre.x, gate.b.z - centre.z);

      const laterals = [0];
      if (back < half - 1e-6) laterals.push(-(back - CFG.desk.carHalfWidth)); // body against that desk edge
      if (forward < half - 1e-6) laterals.push(forward - CFG.desk.carHalfWidth);

      for (const lateral of laterals) {
        const car = carOnGrid();
        move(car, -0.3, gate.s - 0.8, 0, 4);
        move(car, gate.s - 0.8, gate.s + 0.8, lateral, 8);
        expect(car.nextGate).toBe(gate.number);
        expect(car.lapClean).toBe(true);
        expect(car.missedGateUntil).toBe(0);
      }
    }
  });

  it('does not count a lap that cut a corner and missed a gate, and says so (§7.1)', () => {
    const car = carOnGrid();
    move(car, -0.3, 0.4, 0, 2); // arms lap 1

    // cut straight through the desk interior around checkpoint 2, outside the inner end of its tape line
    const gate2 = track.gates[1]!;
    const cutInside = CFG.race.gateHalfSpan + 0.2;
    move(car, 0.4, gate2.s - 0.6, 0, 3);
    move(car, gate2.s - 0.6, gate2.s - 0.4, cutInside, 3.2); // step inward, still short of the gate
    move(car, gate2.s - 0.4, gate2.s + 0.7, cutInside, 4); // and pass the gate line inside its end
    expect(car.nextGate).toBe(1); // checkpoint 2 was never credited

    move(car, gate2.s + 0.7, track.length - 0.1, 0, 8); // back on the line: gates 3 and 4 crossed out of order
    expect(car.missedGates[1]).toBe(true); // the HUD chip strip knows *which* gate was skipped
    move(car, track.length - 0.1, track.length + 0.4, 0, 12); // over the line
    expect(car.laps).toBe(0); // the lap does not count
    expect(car.missedGateUntil).toBeGreaterThan(12); // MISSED GATE is on screen
    expect(car.nextGate).toBe(0); // the next attempt starts clean
    expect(car.lapClean).toBe(true);
    expect(car.missedGates.every((missed) => !missed)).toBe(true); // and so do the chips

    // the following clean lap counts, from the same place on the loop
    move(car, track.length + 0.4, track.length * 2 + 0.4, 0, 24);
    expect(car.laps).toBe(1);
  });

  it('ignores gates crossed backwards and flashes WRONG WAY (§7.1)', () => {
    const car = carOnGrid();
    const gate3 = track.gates[2]!;
    move(car, -0.3, gate3.s + 0.5, 0, 5);
    expect(car.lapArmed).toBe(true);
    expect(car.nextGate).toBe(3);

    move(car, gate3.s + 0.5, gate3.s - 0.5, 0, 6); // drives back over gate 3
    expect(car.wrongWayUntil).toBeGreaterThan(6);
    expect(car.nextGate).toBe(3); // no credit, and the owed gate is unchanged

    // reversing over the finish line neither undoes nor completes a lap
    move(car, gate3.s - 0.5, -0.5, 0, 8);
    expect(car.laps).toBe(0);
    expect(car.wrongWayUntil).toBeGreaterThan(8);
  });

  it('does not charge a car for crossing a gate line extension on the far side of the desk', () => {
    // checkpoint 4's tape line, extended, runs across the desk behind the start line, so a car driving the correct
    // way round crosses that extension at about s = 1.65 — before it even reaches checkpoint 1. That is geometry,
    // not a checkpoint, and must not void the lap.
    const car = carOnGrid();
    const gate4 = track.gates[3]!;
    move(car, -0.3, gate4.s - 0.5, 0, 5);
    expect(car.nextGate).toBe(3); // only checkpoints 1-3 credited
    expect(car.lapClean).toBe(true);
    expect(car.missedGateUntil).toBe(0);

    move(car, gate4.s - 0.5, track.length + 0.4, 0, 12); // checkpoint 4 and then the line
    expect(car.laps).toBe(1);
  });

  it('counts a crossing once when a car lands on a gate line, stops there, and drives on', () => {
    const car = carOnGrid();
    const gate1 = track.gates[0]!;
    move(car, -0.3, gate1.s, 0, 4); // and it stops exactly on the tape
    expect(car.nextGate).toBe(1);

    for (let i = 0; i < 40; i++) {
      updateRaceProgress(car, track, { x: car.pos.x, z: car.pos.z }, 5 + i * 0.01); // idling on the line
    }
    expect(car.nextGate).toBe(1);

    move(car, gate1.s, gate1.s + 0.5, 0, 6); // pulls away along the racing line
    expect(car.nextGate).toBe(1); // ...without crossing it a second time
    expect(car.lapClean).toBe(true);
  });
});

describe('finishing and the time cap (§6.2)', () => {
  it("ends a car's heat when it completes the required laps", () => {
    const state = createSim(2, 5);
    const winner = state.cars[0]!;
    winner.laps = state.lapTarget;
    state.time = 41.5;
    updateRaceState(state);

    expect(winner.state).toBe('finished');
    expect(winner.finishedAt).toBeCloseTo(41.5, 6);
    expect(winner.finishPosition).toBe(1);
    expect(state.winnerId).toBe(winner.id);
    expect(state.finishedCount).toBe(1);
    expect(state.raceOver).toBe(false); // the other car is still running
  });

  it('hands the win to the last car still running when everyone else is out (§6.2)', () => {
    const state = createSim(2, 6);
    const [remaining, gone] = state.cars as [CarState, CarState];
    gone.state = 'out';
    gone.outReason = 'fell';
    gone.outAt = 12;
    gone.outProgress = 7;
    state.time = 20;

    updateRaceState(state);
    expect(remaining.state).toBe('finished');
    expect(remaining.walkover).toBe(true);
    expect(state.winnerId).toBe(remaining.id);
    expect(state.raceOver).toBe(true);
  });

  it('scores everyone as DNF at the time cap (§6.2)', () => {
    const state = createSim(2, 7);
    state.time = CFG.race.timeCap;
    updateRaceState(state);

    for (const car of state.cars) {
      expect(car.state).toBe('out');
      expect(car.outReason).toBe('dnf');
    }
    expect(state.raceOver).toBe(true);
    expect(state.winnerId).toBe(-1);
  });

  it('orders the standings as finishers, then runners, then the cars that went out (§6.2)', () => {
    const state = createSim(3, 8);
    const [finished, running, eliminated] = state.cars as [CarState, CarState, CarState];

    running.progress = 15;
    finished.progress = 17;
    finished.laps = state.lapTarget;
    eliminated.progress = 10;
    state.time = 30;
    updateRaceState(state);

    eliminated.state = 'out';
    eliminated.outReason = 'offscreen';
    eliminated.outAt = 22;
    eliminated.outProgress = 20; // further ahead when it dropped out than the runner is now

    const order = standingsOf(state).map((car) => car.id);
    expect(order).toEqual([finished.id, running.id, eliminated.id]);

    // time gaps are the distance gap at the leader's pace, so the standings read in seconds (§12)
    finished.speed = 1.25;
    expect(timeGapToLeader(running, finished)).toBeCloseTo(1.6, 6);
    expect(timeGapToLeader(finished, finished)).toBe(0);
  });

  it('ends a 4-car heat by walkover when it is down to its last runner and nobody has finished (§6.2)', () => {
    const state = createSim(4, 10);
    const last = state.cars[0]!;
    for (const car of state.cars.slice(1)) {
      car.state = 'out';
      car.outReason = 'fell';
      car.outAt = 25;
      car.outProgress = 9;
    }
    state.time = 33;
    updateRaceState(state);

    expect(last.state).toBe('finished');
    expect(last.walkover).toBe(true);
    expect(state.winnerId).toBe(last.id);
    expect(state.raceOver).toBe(true);
  });

  it("a finished winner does not end the other cars' heat: the last runner keeps racing for its own position (§2.5, §6.2)", () => {
    const state = createSim(4, 11);
    const [winner, ...rest] = state.cars as [CarState, CarState, CarState, CarState];
    winner.laps = state.lapTarget;
    for (const car of rest.slice(0, 2)) {
      car.state = 'out';
      car.outReason = 'fell';
      car.outAt = 30;
      car.outProgress = 8;
    }
    state.time = 44;
    updateRaceState(state);

    expect(winner.state).toBe('finished');
    expect(state.winnerId).toBe(winner.id);
    const trailing = rest[2]!;
    expect(trailing.state).toBe('live'); // not folded into the result: it must still finish, fall, or hit the cap
    expect(trailing.walkover ?? false).toBe(false);
    expect(state.raceOver).toBe(false);
  });
});
