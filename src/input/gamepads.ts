import { CFG } from '../config';
import type { Intent } from '../sim/types';

/**
 * Gamepad input (§3.2), live since M6. Standard mapping first (right trigger = throttle, left trigger = brake,
 * left stick X = steer), with the D-pad and the A/B face buttons as digital fallbacks. Analogue values are taken
 * raw — they are already continuous; the attack/release smoothing in `CFG.keyboard` is what makes *keyboard* cars
 * competitive with pads, not a requirement for pads.
 *
 * The manager is deliberately injectable (`getGamepads`) so the mapping, the claim flow and the lost-pad rule are
 * unit-testable without a browser.
 */

export interface GamepadButtonLike {
  pressed: boolean;
  value: number;
}

export interface GamepadLike {
  index: number;
  id: string;
  connected: boolean;
  mapping?: string;
  buttons: readonly GamepadButtonLike[];
  axes: readonly number[];
}

export type GetGamepads = () => (GamepadLike | null)[];

/** Standard-mapping read (§3.2): triggers, then left stick X for steer; A/B and the D-pad as digital fallbacks. */
export function mapGamepadToIntent(pad: GamepadLike): Intent {
  const clamp = (v: number): number => Math.max(-1, Math.min(1, v));

  let steer = Math.abs(pad.axes[0] ?? 0) < CFG.gamepad.steerDeadzone ? 0 : clamp(pad.axes[0] ?? 0);
  let throttle = clamp(pad.buttons[7]?.value ?? 0); // right trigger
  let brake = clamp(pad.buttons[6]?.value ?? 0); // left trigger

  // digital fallbacks so a non-standard pad is still drivable (§17 "standard-mapping fallback")
  if (pad.buttons[0]?.pressed) throttle = 1; // A
  if (pad.buttons[1]?.pressed) brake = 1; // B
  if (pad.buttons[12]?.pressed) throttle = 1; // d-pad up
  if (pad.buttons[13]?.pressed) brake = 1; // d-pad down
  if (pad.buttons[15]?.pressed) steer = 1; // d-pad right
  if (pad.buttons[14]?.pressed) steer = -1; // d-pad left

  return { throttle, brake, steer };
}

function browserGamepads(): (GamepadLike | null)[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  return Array.from(navigator.getGamepads() ?? []);
}

export interface PadPollResult {
  /** intents for every slot whose pad is connected */
  intents: Map<number, Intent>;
  /** slots newly claimed this poll (by a button press on an unclaimed pad) */
  claimed: { slot: number; padId: string }[];
  /** slots whose pad was disconnected mid-race (§3.2: hand the car to a bot for the rest of the heat) */
  lost: number[];
}

/**
 * Pad claiming and hot-plug (§3.2). A slot waits for a pad (`waitForPad`); the first button press on an
 * unclaimed pad assigns it to the lowest waiting slot — that is the "press a button on a pad to attach" flow.
 * A pad that drops mid-race is reported as lost, and a pad that joins mid-race stays inert until the manager
 * is opened for claims again before the next race.
 */
export class GamepadManager {
  private pending: number[] = [];
  private assigned = new Map<number, string>(); // slot index → pad id (ids survive index reshuffles)

  /** Claims are open on the setup screen and closed during a heat (§3.2 hot-plug rule). */
  openForClaims = true;

  constructor(private readonly getGamepads: GetGamepads = browserGamepads) {}

  waitForPad(slot: number): void {
    if (!this.pending.includes(slot)) this.pending.push(slot);
    this.pending.sort((a, b) => a - b);
  }

  /** Bind a slot to a known pad id directly (a pad already claimed on the setup screen before the race starts). */
  bind(slot: number, padId: string): void {
    this.assigned.set(slot, padId);
    this.pending = this.pending.filter((s) => s !== slot);
  }

  unbind(slot: number): void {
    this.assigned.delete(slot);
    this.pending = this.pending.filter((s) => s !== slot);
  }

  hasPad(slot: number): boolean {
    return this.assigned.has(slot);
  }

  padIdFor(slot: number): string | undefined {
    return this.assigned.get(slot);
  }

  /** Pads currently connected, for the setup screen's pad list. */
  connectedPads(): GamepadLike[] {
    return this.readConnected();
  }

  private readConnected(): GamepadLike[] {
    return this.getGamepads().filter((pad): pad is GamepadLike => pad !== null && pad.connected);
  }

  /** One poll: assign claimed pads, read intents, detect lost pads. Called every frame (and every sim substep). */
  poll(): PadPollResult {
    const pads = this.readConnected();
    const byId = new Map(pads.map((pad) => [pad.id, pad]));
    const result: PadPollResult = { intents: new Map(), claimed: [], lost: [] };

    if (this.openForClaims) {
      for (const pad of pads) {
        if (this.assignedValueless(pad)) continue;
        const slot = this.pending[0];
        if (slot === undefined) break;
        if (!pad.buttons.some((b) => b.pressed || b.value > 0.5)) continue; // attach flow: press a button on it
        this.bind(slot, pad.id);
        result.claimed.push({ slot, padId: pad.id });
      }
    }

    for (const [slot, padId] of [...this.assigned]) {
      const pad = byId.get(padId);
      if (!pad) {
        this.assigned.delete(slot);
        result.lost.push(slot);
        continue;
      }
      result.intents.set(slot, mapGamepadToIntent(pad));
    }

    return result;
  }

  private assignedValueless(pad: GamepadLike): boolean {
    for (const id of this.assigned.values()) if (id === pad.id) return true;
    return false;
  }

  dispose(): void {
    this.pending = [];
    this.assigned.clear();
  }
}
