import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { Countdown } from '../src/ui/countdown';

describe('the grid countdown (§2)', () => {
  const DT = 1 / 60;

  it('counts 3 … 2 … 1 … GO and then hands over to the race', () => {
    const countdown = new Countdown();
    const seen: string[] = [];
    let last = '';
    for (let t = 0; t < CFG.race.countdownTime + CFG.race.goFlash + 0.1; t += DT) {
      countdown.tick(DT);
      const d = countdown.display;
      if (d !== null && d !== last) {
        seen.push(d);
        last = d;
      }
    }
    expect(seen).toEqual(['3', '2', '1', 'GO']);
    expect(countdown.racing).toBe(true);
    expect(countdown.display).toBe(null);
  });

  it('the heat is not racing until GO — the sim is not stepped, so throttle is ignored until then (§2)', () => {
    const countdown = new Countdown();
    countdown.tick(CFG.race.countdownTime - 0.5);
    expect(countdown.display).toBe('1'); // still counting
    expect(countdown.racing).toBe(false);
    countdown.tick(1.5); // 1.5 s later the whole 3.7 s window has clearly passed: GO is over
    expect(countdown.racing).toBe(true);
  });

  it('reset puts the lights back at 3 for the next heat (§2)', () => {
    const countdown = new Countdown();
    for (let t = 0; t < 5; t += DT) countdown.tick(DT);
    expect(countdown.racing).toBe(true);
    countdown.reset();
    expect(countdown.display).toBe('3');
    expect(countdown.racing).toBe(false);
  });
});
