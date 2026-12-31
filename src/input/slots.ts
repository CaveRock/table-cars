import { KEYBOARD_A, KEYBOARD_B, KEYBOARD_C, KeyboardHalf, type KeyMap } from './keyboard';
import type { Intent } from '../sim/types';

export type SlotSource = 'keyboardA' | 'keyboardB' | 'keyboardC' | 'gamepad' | 'bot' | 'empty';

export interface SlotDefinition {
  source: SlotSource;
  label: string;
}

export interface ResolvedSlot {
  index: number;
  label: string;
  source: SlotSource;
}

export interface InputBus {
  slots: ResolvedSlot[];
  /** intents keyed by car id; slot index and car id are the same thing (§3.1) */
  pollAll(dt: number): Map<number, Intent>;
  isActive(index: number): boolean;
  dispose(): void;
}

const KEY_MAPS: Record<'keyboardA' | 'keyboardB' | 'keyboardC', KeyMap> = {
  keyboardA: KEYBOARD_A,
  keyboardB: KEYBOARD_B,
  keyboardC: KEYBOARD_C,
};

/** Two shared-keyboard players: the M2 default line-up. Gamepads and bots are added in M6. */
export const M2_SLOTS: SlotDefinition[] = [
  { source: 'keyboardA', label: 'P1 · WASD' },
  { source: 'keyboardB', label: 'P2 · arrows' },
];

export function createInputBus(slots: SlotDefinition[]): InputBus {
  const halves = new Map<number, KeyboardHalf>();
  const resolved: ResolvedSlot[] = [];

  slots.forEach((slot, index) => {
    if (slot.source === 'keyboardA' || slot.source === 'keyboardB' || slot.source === 'keyboardC') {
      const half = new KeyboardHalf(KEY_MAPS[slot.source], slot.label);
      half.attach();
      halves.set(index, half);
    } else if (slot.source !== 'empty') {
      throw new Error(`input source '${slot.source}' is not implemented until M6`);
    }
    resolved.push({ index, label: slot.label, source: slot.source });
  });

  return {
    slots: resolved,
    pollAll(dt: number): Map<number, Intent> {
      const intents = new Map<number, Intent>();
      for (const [index, half] of halves) intents.set(index, half.poll(dt));
      return intents;
    },
    isActive(index: number): boolean {
      return halves.get(index)?.isActive() ?? false;
    },
    dispose(): void {
      for (const half of halves.values()) half.detach();
      halves.clear();
    },
  };
}
