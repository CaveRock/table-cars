import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { createCar, carCorners, forwardOf } from '../src/sim/car';
import {
  aimAtPack,
  clampTargetToDesk,
  computeFrame,
  frameFootprint,
  packOf,
  CameraRig,
} from '../src/render/cameraRig';
import { baselineFrame, carIsInFrame, projectToScreen } from '../src/sim/visibility';
import type { CarState } from '../src/sim/types';

const FRAME = { w: CFG.camera.frameW, h: CFG.camera.frameH };

/** CFG is `as const`, so switching a tunable inside a test goes through a writable view of it. */
const camera = CFG.camera as { mode: 'centroid' | 'leader'; frameOnDesk: boolean };

function carAt(id: number, x: number, z: number, heading = 0): CarState {
  return createCar(id, { x, z }, heading);
}

/** The camera target the frame contract can hold without showing the void beside the desk (§5.1). */
function reachableX(frame = FRAME): number {
  return CFG.desk.halfX - frame.w / 2;
}

function reachableZ(frame = FRAME): number {
  return CFG.desk.halfZ - frameFootprint(frame).halfZ;
}

/** Runs the body with the desk-edge limit switched on, then restores the live setting (off). */
function withDeskLimit(body: () => void): void {
  camera.frameOnDesk = true;
  try {
    body();
  } finally {
    camera.frameOnDesk = false;
  }
}

function heldBy(target: { x: number; z: number }, cars: CarState[]): number {
  const frame = baselineFrame(target.x, target.z);
  return cars.filter((car) => carIsInFrame(car, frame)).length;
}

/**
 * The lead-hold promise (§5.2): the whole projected quad **and** `camera.leadForwardBuffer` of desk ahead of its nose
 * inside the frame. Strictly stricter than `carIsInFrame`, which is the trailer-side overlap test of §5.3 — a car
 * held by its nose is visible, but it is *not* being led.
 */
function leadHeld(lead: CarState, target: { x: number; z: number }): boolean {
  const frame = baselineFrame(target.x, target.z);
  const halfW = FRAME.w / 2 + CFG.visibility.frameMargin;
  const halfH = FRAME.h / 2 + CFG.visibility.frameMargin;
  const fwd = forwardOf(lead.heading);
  const buffer = CFG.camera.leadForwardBuffer;
  const corners = carCorners(lead);
  const points = [...corners, ...corners.map((c) => ({ x: c.x + fwd.x * buffer, z: c.z + fwd.z * buffer }))];
  return points.every((p) => {
    const s = projectToScreen(p.x, lead.y, p.z, frame);
    return Math.abs(s.sx) <= halfW && Math.abs(s.sy) <= halfH;
  });
}

describe('pack centroid (§5.2)', () => {
  it('averages the centrepoints of the cars still racing', () => {
    const pack = packOf([carAt(0, -1.5, 0.8), carAt(1, 1.5, -0.8)]);
    expect(pack?.x).toBeCloseTo(0, 6);
    expect(pack?.z).toBeCloseTo(0, 6);
  });

  it('ignores cars that have finished or went out, so a wreck sitting below the desk is not part of the average', () => {
    const live = carAt(0, 1.2, -1.0);
    const finished = carAt(1, 0, 0);
    finished.state = 'finished';
    const wreck = carAt(2, -1.7, 1.2);
    wreck.state = 'out';
    wreck.outReason = 'fell';

    const pack = packOf([live, finished, wreck]);
    expect(pack?.x).toBeCloseTo(1.2, 6);
    expect(pack?.z).toBeCloseTo(-1.0, 6);
  });

  it('uses the ground-projected position of an airborne car, so a jump does not shift the frame', () => {
    const grounded = carAt(0, 0.4, 0.2);
    const jumping = carAt(1, 0.4, 0.2);
    jumping.y = 0.12;
    jumping.grounded = false;
    const pack = packOf([grounded, jumping]);
    expect(pack?.z).toBeCloseTo(0.2, 6);
  });

  it('biases along the travel of a moving pack, so it is framed ahead of where it is', () => {
    // both cars driving up-screen (−z) at 1.5 m/s: centroid z −0.05, then lookahead 0.25 m minus the 0.20 m back bias
    const a = carAt(0, 0, 0);
    const b = carAt(1, 0.2, -0.1);
    a.vz = b.vz = -1.5;
    const rig = new CameraRig();
    const target = rig.update([a, b], a, FRAME, 1);
    expect(target.z).toBeCloseTo(-0.1, 6);
    expect(target.x).toBeCloseTo(0.1, 6);
  });
});

describe('the cars, not the desk, decide where the frame sits (§5.2)', () => {
  it('holds a pack parked against the right edge out past the desk edge, because the cars are the rule', () => {
    const a = carAt(0, 1.55, -1.05);
    const b = carAt(1, 1.35, -0.9);
    const rig = new CameraRig();
    rig.resetToPack([a, b]);
    for (let t = 0; t < 60; t += 1 / 60) rig.update([a, b], a, FRAME, 1 / 60);
    const target = rig.current();

    // centred on the cars, which means the frame does hang over the desk edge here
    const { halfX } = frameFootprint(FRAME);
    expect(target.x).toBeGreaterThan(1.2);
    expect(target.x + halfX).toBeGreaterThan(CFG.desk.halfX);
    expect(heldBy(target, [a, b])).toBe(2);
  });

  it('holds a pack that fits the frame entirely, at the anchor it started from', () => {
    const anchor = { x: 0.3, z: -0.2 };
    const cars = [carAt(0, 0.2, -0.3), carAt(1, 0.4, -0.1)];
    const aimed = aimAtPack(anchor, anchor, cars, FRAME);
    expect(aimed.x).toBeCloseTo(anchor.x, 6);
    expect(aimed.z).toBeCloseTo(anchor.z, 6);
    expect(heldBy(aimed, cars)).toBe(2);
  });

  it('never leaves the frame empty when a pack straddles the serpentine (the reported bug)', () => {
    // the worst frame the playtest hit: two cars on opposite lanes, 2.7 m apart, against a 1.81 m frame. The bare
    // centroid sat in the empty desk between them and put both out of vision.
    const a = carAt(0, 1.14, -0.99);
    const b = carAt(1, -1.56, -0.4);
    a.progress = 30;
    b.progress = 27;
    const rig = new CameraRig();
    rig.reset(0, 0);
    let target = rig.current();
    for (let t = 0; t < 60; t += 1 / 60) target = rig.update([a, b], a, FRAME, 1 / 60);
    expect(heldBy(target, [a, b])).toBeGreaterThan(0);
  });

  it('commits to one side of a too-wide pack instead of flickering into the gap between the cars', () => {
    // both cars 2.7 m apart for two seconds: the aim must settle on one of them, not average the two valid
    // framings back into the empty desk in the middle
    const a = carAt(0, 1.35, -1.0);
    const b = carAt(1, -1.35, -1.0);
    a.progress = 40;
    b.progress = 37;
    const rig = new CameraRig();
    rig.reset(0, 0);
    let emptyFrames = 0;
    for (let t = 0; t < 120; t += 1 / 60) {
      const target = rig.update([a, b], a, FRAME, 1 / 60);
      // §5.2 says the camera never teleports, so allow the follow to arrive before judging where it settled
      if (t < 30) continue;
      if (heldBy(target, [a, b]) === 0) emptyFrames++;
    }
    expect(emptyFrames).toBe(0);
    // and it committed to the front of the pack, which is where the racing is
    expect(carIsInFrame(a, baselineFrame(rig.current().x, rig.current().z))).toBe(true);
  });

  it('shifts to hold the pack, and centres the car it holds rather than parking it against the frame edge', () => {
    const anchor = { x: 0, z: 0 };
    const cars = [carAt(0, 1.1, 0), carAt(1, -1.6, 0)];
    const aimed = aimAtPack(anchor, anchor, cars, FRAME);
    expect(heldBy(aimed, cars)).toBe(1);
    // the held car (the front of the pack) ends up at the frame's centre, not at its edge
    expect(aimed.x).toBeCloseTo(1.1, 6);
  });

  it('keeps the lead car inside the frame when the pack is too wide to hold everyone (§5.2)', () => {
    // three trailers clustered on the left of the desk against a leader on the right: a 1.81 m frame cannot hold both
    // sides, and the old scoring took the three cars and left the leader out — which is the lead advantage disappearing.
    const lead = carAt(0, 1.35, -1.0);
    lead.progress = 40;
    const second = carAt(1, -1.3, -1.0);
    second.progress = 39;
    const third = carAt(2, -1.42, -1.02);
    third.progress = 38;
    const fourth = carAt(3, -1.36, -0.9);
    fourth.progress = 37;
    const pack = [lead, second, third, fourth];

    const anchor = packOf(pack)!;
    const aimed = aimAtPack(anchor, anchor, pack, FRAME);
    expect(carIsInFrame(lead, baselineFrame(aimed.x, aimed.z))).toBe(true);
  });

  it('holds a trailer with the lead rather than centring the lead alone — the lead is on frame, not in the middle of it', () => {
    // the anchor sits off to one side of both cars, so a framing near x = 0.85 holds the lead *and* the trailer, while the
    // framing that centres the lead alone (x = 0.5) holds one car. The car count outranks the centring term.
    const lead = carAt(0, 0.5, 0);
    lead.progress = 12;
    const trailer = carAt(1, 1.7, 0);
    trailer.progress = 11;
    const cars = [lead, trailer];
    const aimed = aimAtPack({ x: 0, z: 0 }, { x: 0, z: 0 }, cars, FRAME);

    expect(heldBy(aimed, cars)).toBe(2);
    expect(carIsInFrame(lead, baselineFrame(aimed.x, aimed.z))).toBe(true);
    // and it is not the lead's own centre: the frame sits nearer the two cars' midpoint (1.1) than the lead is
    expect(Math.abs(aimed.x - 1.1)).toBeLessThan(Math.abs(aimed.x - 0.5));
  });

  it('runs back to the lead car when the frame has it out', () => {
    // the rig starts on the pack centre with the lead having run clear of it: with the lead off frame the follow runs at
    // `camera.emptyFrameUrgency`, so it recovers the lead instead of idling on the empty desk between the cars
    const lead = carAt(0, 1.2, -1.0);
    lead.progress = 25;
    const trailer = carAt(1, -0.9, -0.9);
    trailer.progress = 24;
    const cars = [lead, trailer];
    const rig = new CameraRig();
    rig.reset(packOf(cars)!.x, packOf(cars)!.z);
    let target = rig.current();
    for (let t = 0; t < 30; t += 1 / 60) target = rig.update(cars, lead, FRAME, 1 / 60);
    expect(carIsInFrame(lead, baselineFrame(target.x, target.z))).toBe(true);
  });

  it('holds the lead car wholly, with its forward buffer, on every frame of a moving heat, judged on the frozen frame the sim steps against (§5.2, §5.3)', () => {
    // The game loop updates the rig once per presentation frame and steps the sim twice against that frame. A lead
    // car driving at full pace out of the pack is the case where the damped follow can lag the aim: the presented
    // target is clamped into the lead's hold band with slack, so no tick of the heat may see the lead — or the road
    // a car length ahead of its nose — spill over the frame edge.
    const lead = carAt(0, -1.4, -1.05, Math.PI / 2); // heading east, the way it is driving
    lead.progress = 40;
    const trailer = carAt(1, -1.4, -0.37, Math.PI / 2);
    trailer.progress = 39;
    const cars = [lead, trailer];
    const rig = new CameraRig();
    rig.resetToPack(cars);
    let target = rig.current();
    let offFrames = 0;
    for (let t = 0; t < 180; t += 1 / 60) {
      // the sim reads the previous presented target while the lead keeps driving east along lane 1
      if (!leadHeld(lead, target)) offFrames++;
      lead.pos.x = Math.min(1.45, lead.pos.x + 2.0 / 60);
      lead.vx = 2.0;
      trailer.pos.x = Math.min(1.2, trailer.pos.x + 1.0 / 60);
      target = rig.update(cars, lead, FRAME, 1 / 60);
    }
    expect(offFrames).toBe(0);
    expect(leadHeld(lead, target)).toBe(true);
  });

  it('keeps holding the lead car after it finishes and the heat runs on for the rest (§5.2, §6.2)', () => {
    // the slow-pace playtest case: the leader takes the flag while the trailers keep racing. The lead's guaranteed
    // place on screen belongs to the car at the front of the race, finished included — not only to live cars.
    const winner = carAt(0, -1.5, 0.8);
    winner.state = 'finished';
    winner.finishPosition = 1;
    winner.progress = 52.8;
    const chaser = carAt(1, 1.2, -1.05);
    chaser.progress = 30;
    const cars = [winner, chaser];
    const rig = new CameraRig();
    rig.resetToPack([chaser]); // the camera is on the pack, far from the parked winner
    let target = rig.current();
    for (let t = 0; t < 120; t += 1 / 60) target = rig.update(cars, undefined, FRAME, 1 / 60);
    expect(leadHeld(winner, target)).toBe(true);
  });

  it('holds the lead car wholly by its projected quad, so an airborne lead is not let out of the frame (§5.2, §5.3)', () => {
    // the hold band must use the same corners and height term `carIsInFrame` uses: a car at height reads *higher* on
    // screen, so a band computed from the ground quad holds a car the frame has already lost.
    const lead = carAt(0, 0, -1.18); // against the far edge, about to be dropped out of the top of the frame
    lead.progress = 30;
    lead.y = 0.25;
    lead.grounded = false;
    const trailer = carAt(1, 0, 0.3);
    trailer.progress = 29;
    const cars = [lead, trailer];
    const anchor = { x: 0, z: 0.3 };
    const aimed = aimAtPack(anchor, anchor, cars, FRAME);
    expect(carIsInFrame(lead, baselineFrame(aimed.x, aimed.z))).toBe(true);
    const rig = new CameraRig();
    rig.reset(anchor.x, anchor.z);
    let target = rig.current();
    for (let t = 0; t < 60; t += 1 / 60) target = rig.update(cars, lead, FRAME, 1 / 60);
    expect(leadHeld(lead, target)).toBe(true);
  });

  it('still holds the lead car when the optional desk-edge limit is on', () => {
    withDeskLimit(() => {
      const lead = carAt(0, 1.55, -1.05);
      lead.progress = 30;
      const trailer = carAt(1, -1.5, -0.5);
      trailer.progress = 29;
      const cars = [lead, trailer];
      const anchor = packOf(cars)!;
      const aimed = aimAtPack(anchor, anchor, cars, FRAME);
      expect(carIsInFrame(lead, baselineFrame(aimed.x, aimed.z))).toBe(true);
      const { halfX } = frameFootprint(FRAME);
      expect(aimed.x + halfX).toBeLessThanOrEqual(CFG.desk.halfX + 1e-9);
    });
  });

  it('moves toward the pack rather than teleporting to it (§5.2)', () => {
    const rig = new CameraRig();
    rig.reset(0, 0);
    const pack = [carAt(0, reachableX(), 0)];
    const target = rig.update(pack, pack[0], FRAME, 1 / 60);
    expect(target.x).toBeGreaterThan(0.05);
    expect(target.x).toBeLessThan(reachableX() - 0.05);
  });

  it('runs the M5 leader rule when camera.mode is flipped to leader', () => {
    camera.mode = 'leader';
    try {
      const leader = carAt(0, 0, 0, 0); // heading 0 = driving up-screen (−z)
      leader.vz = -1.5;
      const trailing = carAt(1, 0, 0.6);
      const rig = new CameraRig();
      const target = rig.update([trailing, leader], leader, FRAME, 1);
      // back bias 0.20 m behind the leader, lookahead 0.25 m ahead of it: net 0.05 m up-screen
      expect(target.z).toBeCloseTo(-0.05, 2);
    } finally {
      camera.mode = 'centroid';
    }
  });
});

describe('the start line centres the cars, not the desk (§5.2)', () => {
  it('aims exactly at the grid pack even though that shows void beside the desk', () => {
    // the grid sits 0.25 m from the desk's left edge (x = -1.55 against the edge at -1.80) and the frame is 1.7-1.9 m across, so a
    // frame centred on the cars necessarily shows ~0.6 m of void on the left. Centring the desk instead was never part of the
    // spec: the cars decide where the frame sits, and the void is accepted.
    const grid = [carAt(0, -1.55, 0.77), carAt(1, -1.44, 0.87)];
    const pack = packOf(grid)!;
    const aimed = aimAtPack(pack, pack, grid, FRAME);
    expect(aimed.x).toBeCloseTo(pack.x, 6);
    expect(aimed.z).toBeCloseTo(pack.z, 6);
    const { halfX } = frameFootprint(FRAME);
    expect(-CFG.desk.halfX - (aimed.x - halfX)).toBeGreaterThan(0.4);
    expect(heldBy(aimed, grid)).toBe(grid.length);
  });
});

describe('the optional desk-edge limit (camera.frameOnDesk, §5.1)', () => {
  it('is off in the shipped config: the follow rule never fights an edge limit', () => {
    expect(CFG.camera.frameOnDesk).toBe(false);
  });

  it('pulls a target that sat off the desk back inside it when switched on', () => {
    withDeskLimit(() => {
      // a car on the left link (x = -1.55) with the old back bias aimed the frame at x = -1.75, which showed
      // ~1 m of empty space to the left of the desk
      const clamped = clampTargetToDesk({ x: -1.75, z: 0 }, FRAME);
      expect(clamped.x).toBeCloseTo(-reachableX(), 6);
      expect(clamped.x - FRAME.w / 2).toBeGreaterThanOrEqual(-CFG.desk.halfX - 1e-9);

      const farSide = clampTargetToDesk({ x: 3, z: -3 }, FRAME);
      expect(farSide.x).toBeCloseTo(reachableX(), 6);
      expect(farSide.z).toBeCloseTo(-reachableZ(), 6);
    });
  });

  it('leaves a target already inside the desk alone', () => {
    withDeskLimit(() => {
      const inside = clampTargetToDesk({ x: 0.2, z: -0.3 }, FRAME);
      expect(inside.x).toBeCloseTo(0.2, 6);
      expect(inside.z).toBeCloseTo(-0.3, 6);
    });
  });

  it('holds the whole frame over the desk at every window aspect the contract allows', () => {
    withDeskLimit(() => {
      for (const aspect of [1.3, 1.6, 1.78, 2.2, 3]) {
        const frame = computeFrame(aspect);
        const footprint = frameFootprint(frame);
        // if a frame were wider than the desk the limit could not keep it on the desk at all; the contract caps it
        expect(footprint.halfX).toBeLessThanOrEqual(CFG.desk.halfX);
        expect(footprint.halfZ).toBeLessThanOrEqual(CFG.desk.halfZ);
        const clamped = clampTargetToDesk({ x: 4, z: 4 }, frame);
        expect(clamped.x + footprint.halfX).toBeLessThanOrEqual(CFG.desk.halfX + 1e-9);
        expect(clamped.z + footprint.halfZ).toBeLessThanOrEqual(CFG.desk.halfZ + 1e-9);
      }
    });
  });

  it('applies to the rig too, so the same aim can be run desk-bound for comparison', () => {
    withDeskLimit(() => {
      const a = carAt(0, 1.55, -1.05);
      const b = carAt(1, 1.35, -0.9);
      const rig = new CameraRig();
      rig.resetToPack([a, b]);
      for (let t = 0; t < 60; t += 1 / 60) rig.update([a, b], a, FRAME, 1 / 60);
      const target = rig.current();
      const { halfX, halfZ } = frameFootprint(FRAME);
      expect(target.x + halfX).toBeLessThanOrEqual(CFG.desk.halfX + 1e-9);
      expect(target.z - halfZ).toBeGreaterThanOrEqual(-CFG.desk.halfZ - 1e-9);
    });
  });
});

describe('the frame footprint (§5.1)', () => {
  it('is w across the desk and h / sin(pitch) deep along it', () => {
    const footprint = frameFootprint(FRAME);
    expect(footprint.halfX).toBeCloseTo(FRAME.w / 2, 6);
    expect(footprint.halfZ).toBeCloseTo(FRAME.h / 2 / Math.sin((CFG.camera.pitchDeg * Math.PI) / 180), 6);
    expect(footprint.halfX).toBeLessThan(CFG.desk.halfX);
    expect(footprint.halfZ).toBeLessThan(CFG.desk.halfZ);
  });
});

describe('the rig at the grid and after a race', () => {
  it('frames the whole grid from the pack average', () => {
    const grid = [carAt(0, -1.55, 0.77), carAt(1, -1.44, 0.77), carAt(2, -1.55, 1.05), carAt(3, -1.44, 1.05)];
    const rig = new CameraRig();
    rig.resetToPack(grid);
    expect(heldBy(rig.current(), grid)).toBe(grid.length);
  });

  it('still frames something when every car has stopped racing', () => {
    const rig = new CameraRig();
    rig.reset(0, 0);
    const out = carAt(0, -1.7, 1.2);
    out.state = 'out';
    out.outReason = 'fell';
    const target = rig.update([out], out, FRAME, 1 / 60);
    expect(Number.isFinite(target.x)).toBe(true);
    expect(Number.isFinite(target.z)).toBe(true);
  });
});
