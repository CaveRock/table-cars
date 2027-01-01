import { CFG } from '../config';

/**
 * The grid countdown (§2): 3…2…1…GO before the heat starts. It is wall-clock, not sim time — the sim does not
 * step during the countdown at all, which is what "throttle is ignored until GO" and "out-of-view does not apply
 * during countdown" (§5.4) both reduce to. GO stays on screen for `race.goFlash` seconds and the race runs under it.
 */
export class Countdown {
  private remaining = 0;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.remaining = CFG.race.countdownTime + CFG.race.goFlash;
  }

  tick(dt: number): void {
    this.remaining = Math.max(0, this.remaining - dt);
  }

  /** true once GO has passed and the heat should run */
  get racing(): boolean {
    return this.remaining <= 0;
  }

  /** what the HUD shows: '3' | '2' | '1' | 'GO' | null */
  get display(): string | null {
    if (this.remaining <= 0) return null;
    const counting = this.remaining - CFG.race.goFlash;
    if (counting > 0) return String(Math.ceil(counting));
    return 'GO';
  }
}
