import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { stepCar } from '../src/sim/car';
import { botIntent, createBotProfiles } from '../src/sim/bots';
import { createSim, clampSpeedScale, heatTopSpeed, stepSim } from '../src/sim/state';
import { mulberry32 } from '../src/sim/rng';
import { paceFromPercent, paceLabel, defaultSetupState } from '../src/ui/setup';
import { baselineFrame } from '../src/sim/visibility';
import { idleIntent } from '../src/sim/types';

const DT = CFG.physics.dt;
const HALF_PACE = { scale: 0.5 };

const FLAT_OUT = { throttle: 1, brake: 0, steer: 0 };

describe('the heat pace dial (§12)', () => {
  it('the sim default is the §14 car, but the setup screen opens at half pace (§12)', () => {
    // a heat built with no pace option (labs, unit harnesses) still runs the unchanged §14 car;
    // what a player sees on RACE is `car.paceDefault` — 50 %, one slider drag from the full car
    expect(createSim(2, 1).speedScale).toBe(1);
    expect(defaultSetupState().speedScale).toBe(CFG.car.paceDefault);
    expect(defaultSetupState().speedScale).toBeCloseTo(0.5, 6);
    expect(heatTopSpeed(createSim(2, 1))).toBeCloseTo(CFG.car.topSpeed, 6);
    expect(heatTopSpeed(createSim(2, 1, undefined, { speedScale: defaultSetupState().speedScale }))).toBeCloseTo(CFG.car.topSpeed * 0.5, 6);
  });

  it('clamps to [car.paceMin, 1]: the slider cannot invent a faster car, nor a stopped one', () => {
    expect(clampSpeedScale(1.4)).toBe(1);
    expect(clampSpeedScale(0.02)).toBeCloseTo(CFG.car.paceMin, 6);
    expect(clampSpeedScale(0.1)).toBeCloseTo(CFG.car.paceMin, 6); // the bottom of the slider is exactly the floor
    expect(createSim(2, 1, undefined, { speedScale: 3 }).speedScale).toBe(1);
    expect(paceFromPercent(350)).toBe(1);
    expect(paceFromPercent(5)).toBeCloseTo(CFG.car.paceMin, 6);
    expect(paceFromPercent(10)).toBeCloseTo(CFG.car.paceMin, 6);
    expect(paceFromPercent(75)).toBeCloseTo(0.75, 6);
  });

  it('halves top speed, throttle and braking together at 50 % (§8.3)', () => {
    const full = createCarAtRest();
    const slow = createCarAtRest();
    for (let t = 0; t < 8; t += DT) {
      stepCar(full, FLAT_OUT, DT, t);
      stepCar(slow, FLAT_OUT, DT, t, undefined, 0, HALF_PACE);
    }
    expect(full.speed).toBeCloseTo(CFG.car.topSpeed, 2);
    expect(slow.speed).toBeCloseTo(CFG.car.topSpeed * 0.5, 2);

    // the same throttle for a shorter burst: half the throttle *and* half the ceiling, so the whole speed build-up is
    // scaled rather than just clipped at the end
    const short = createCarAtRest();
    const shortSlow = createCarAtRest();
    for (let t = 0; t < 0.4; t += DT) {
      stepCar(short, FLAT_OUT, DT, t);
      stepCar(shortSlow, FLAT_OUT, DT, t, undefined, 0, HALF_PACE);
    }
    expect(shortSlow.speed / short.speed).toBeCloseTo(0.5, 1);
  });

  it('a slower heat brakes and reverses proportionally slower too', () => {
    const brakeFrom = 1.6;
    const full = rollingAt(brakeFrom);
    const slow = rollingAt(brakeFrom * 0.5);
    for (let t = 0; t < 3; t += DT) {
      stepCar(full, { throttle: 0, brake: 1, steer: 0 }, DT, t);
      stepCar(slow, { throttle: 0, brake: 1, steer: 0 }, DT, t, undefined, 0, HALF_PACE);
    }
    expect(slow.speed).toBeGreaterThan(0); // it does stop, it is just gentler about everything
    expect(Math.abs(slow.vLong)).toBeLessThan(Math.abs(full.vLong));

    const reverse = createCarAtRest();
    for (let t = 0; t < 5; t += DT) stepCar(reverse, { throttle: 0, brake: 1, steer: 0 }, DT, t, undefined, 0, HALF_PACE);
    expect(reverse.vLong).toBeCloseTo(-CFG.car.maxReverse * 0.5, 2);
  });

  it('the catch-up assist still lifts the heat ceiling, never past its stated +15 % (§5.5)', () => {
    const car = createCarAtRest();
    for (let t = 0; t < 12; t += DT) stepCar(car, FLAT_OUT, DT, t, undefined, 1, HALF_PACE);
    expect(car.speed).toBeCloseTo(CFG.car.topSpeed * 0.5 * CFG.assist.speedMul, 2);
  });

  it('bots drive the heat ceiling: a 50 % heat never runs at the §14 speed (§9)', () => {
    const sim = createSim(2, 5, [], { laps: 8, speedScale: 0.5 });
    const profiles = createBotProfiles(2, mulberry32(5));
    let top = 0;
    for (let t = 0; t < 20; t += DT) {
      const car = sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((c) => [c.id, botIntent(c, profiles[c.id]!, sim.cars, sim.track, undefined, heatTopSpeed(sim))]),
      );
      stepSim(sim, intents, DT, baselineFrame(car.pos.x, car.pos.z));
      for (const c of sim.cars) top = Math.max(top, c.speed);
    }
    expect(top).toBeGreaterThan(0.5); // the bots still drive
    expect(top).toBeLessThanOrEqual(CFG.car.topSpeed * 0.5 + 1e-6);
  });

  it('the step sim carries the dial to every car for the whole heat', () => {
    const sim = createSim(2, 3, [], { laps: 4, speedScale: 0.6 });
    for (let t = 0; t < 10; t += DT) {
      const intents = new Map(sim.cars.map((car) => [car.id, { throttle: 1, brake: 0, steer: 0 }]));
      stepSim(sim, intents, DT, baselineFrame(sim.cars[0]!.pos.x, sim.cars[0]!.pos.z));
    }
    const ceiling = CFG.car.topSpeed * 0.6;
    expect(sim.cars.every((car) => car.speed <= ceiling + 1e-6)).toBe(true);
    expect(Math.max(...sim.cars.map((car) => car.speed))).toBeGreaterThan(ceiling * 0.9);
  });

  it('the bottom of the slider is still drivable: a 10 % heat gets round the hairpins (§12)', () => {
    const sim = createSim(2, 11, [], { laps: 4, speedScale: CFG.car.paceMin }); // 0.20 m/s
    const profiles = createBotProfiles(2, mulberry32(11));
    let top = 0;
    for (let t = 0; t < 90; t += DT) {
      const car = sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((c) => [c.id, botIntent(c, profiles[c.id]!, sim.cars, sim.track, undefined, heatTopSpeed(sim))]),
      );
      stepSim(sim, intents, DT, baselineFrame(car.pos.x, car.pos.z));
      for (const c of sim.cars) top = Math.max(top, c.speed);
    }
    expect(top).toBeGreaterThan(0.1); // it drives, at the walked pace
    expect(top).toBeLessThanOrEqual(CFG.car.topSpeed * CFG.car.paceMin + 1e-6);
    const progress = Math.max(...sim.cars.map((c) => c.progress));
    expect(progress).toBeGreaterThan(sim.track.length); // a whole lap, hairpins included
    expect(sim.fellOff).toBe(0);
  });

  it('the read-out says what the slider means: percent and the m/s ceiling (§12)', () => {
    expect(paceLabel(1)).toBe(`100 % · ${CFG.car.topSpeed.toFixed(2)} m/s`);
    expect(paceLabel(0.5)).toBe(`50 % · ${(CFG.car.topSpeed * 0.5).toFixed(2)} m/s`);
    expect(paceLabel(CFG.car.paceMin)).toBe(`10 % · ${(CFG.car.topSpeed * CFG.car.paceMin).toFixed(2)} m/s`);
  });

  it('an idle intent at half pace still cannot exceed the ceiling', () => {
    const car = rollingAt(CFG.car.topSpeed); // thrown in faster than the heat allows: the cap takes it off
    stepCar(car, idleIntent(), DT, 0, undefined, 0, HALF_PACE);
    expect(car.speed).toBeLessThanOrEqual(CFG.car.topSpeed * 0.5 + 1e-6);
  });
});

function createCarAtRest() {
  const sim = createSim(1, 1, [], { laps: 1 });
  return sim.cars[0]!;
}

function rollingAt(speed: number) {
  const car = createCarAtRest();
  car.vx = speed;
  car.vz = 0;
  car.speed = speed;
  car.vLong = speed;
  return car;
}
