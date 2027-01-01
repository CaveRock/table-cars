import { CFG } from '../config';
import type { Intent } from '../sim/types';

export interface KeyMap {
  throttle: string;
  brake: string;
  left: string;
  right: string;
}

/** Three fixed key sets in v1 (§3.2): keyboard A, keyboard B, and the IJKL fallback half. */
export const KEYBOARD_A: KeyMap = { throttle: 'KeyW', brake: 'KeyS', left: 'KeyA', right: 'KeyD' };
export const KEYBOARD_B: KeyMap = {
  throttle: 'ArrowUp',
  brake: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
};
export const KEYBOARD_C: KeyMap = { throttle: 'KeyI', brake: 'KeyK', left: 'KeyJ', right: 'KeyL' };

const PREVENT_DEFAULT = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

/** One shared-keyboard player: digital keys smoothed so they are competitive with analogue pads (§3.2). */
export class KeyboardHalf {
  private readonly pressed = new Set<string>();
  private throttle = 0;
  private brake = 0;
  private steer = 0;

  constructor(
    private readonly map: KeyMap,
    readonly label: string,
  ) {}

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;
    this.pressed.add(event.code);
    if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.pressed.clear();
  };

  attach(): void {
    // guarded so the input layer is unit-testable under Node (Vitest's default environment)
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  detach(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  poll(dt: number): Intent {
    const throttleTarget = this.pressed.has(this.map.throttle) ? 1 : 0;
    const brakeTarget = this.pressed.has(this.map.brake) ? 1 : 0;
    const steerTarget =
      (this.pressed.has(this.map.right) ? 1 : 0) - (this.pressed.has(this.map.left) ? 1 : 0);

    this.throttle = this.ramp(this.throttle, throttleTarget, dt);
    this.brake = this.ramp(this.brake, brakeTarget, dt);
    this.steer = this.ramp(this.steer, steerTarget, dt);

    return { throttle: this.throttle, brake: this.brake, steer: this.steer };
  }

  isActive(): boolean {
    return this.pressed.size > 0;
  }

  private ramp(current: number, target: number, dt: number): number {
    const magnitudeGrowing = Math.abs(target) > Math.abs(current);
    const rate = (magnitudeGrowing ? 1 / CFG.keyboard.attackTime : 1 / CFG.keyboard.releaseTime) * dt;
    if (current < target) return Math.min(target, current + rate);
    return Math.max(target, current - rate);
  }
}
