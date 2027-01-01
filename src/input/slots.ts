import { KEYBOARD_A, KEYBOARD_B, KEYBOARD_C, KeyboardHalf, type KeyMap } from './keyboard';
import type { GamepadManager, GamepadLike } from './gamepads';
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
  /** intents keyed by car id; slot index and car id are the same thing (§3.1). Bot slots are absent — their
   *  intents come from the driver layer (`sim/bots.ts`), which needs the sim state to see anything. */
  pollAll(dt: number): Map<number, Intent>;
  isActive(index: number): boolean;
  /** §3.2: a pad dropped mid-race hands its slot to a bot for the rest of the heat. */
  swapToBot(index: number): void;
  dispose(): void;
}

const KEY_MAPS: Record<'keyboardA' | 'keyboardB' | 'keyboardC', KeyMap> = {
  keyboardA: KEYBOARD_A,
  keyboardB: KEYBOARD_B,
  keyboardC: KEYBOARD_C,
};

/** Two shared-keyboard players: the M2/M3 line-up, kept as the containment-era test default. */
export const M2_SLOTS: SlotDefinition[] = [
  { source: 'keyboardA', label: 'P1 · WASD' },
  { source: 'keyboardB', label: 'P2 · arrows' },
];

/**
 * The shipped default line-up (§3.1): one human on keyboard A, the other three slots bot-filled.
 * Most heats are played solo, so the desk starts full without anybody touching the setup screen, and the three
 * open slots are where a second keyboard half or a pad lands. The setup screen recycles any slot.
 */
export const M6_DEFAULT_SLOTS: SlotDefinition[] = [
  { source: 'keyboardA', label: 'P1 · WASD' },
  { source: 'bot', label: 'P2 · bot' },
  { source: 'bot', label: 'P3 · bot' },
  { source: 'bot', label: 'P4 · bot' },
];

export function labelForSource(source: SlotSource, slotIndex: number, pad?: GamepadLike): string {
  const p = `P${slotIndex + 1}`;
  switch (source) {
    case 'keyboardA':
      return `${p} · WASD`;
    case 'keyboardB':
      return `${p} · arrows`;
    case 'keyboardC':
      return `${p} · IJKL`;
    case 'bot':
      return `${p} · bot`;
    case 'gamepad':
      return pad ? `${p} · pad · ${pad.id.slice(0, 24)}` : `${p} · pad — press a button on it`;
    case 'empty':
      return `${p} · empty`;
  }
}

export interface InputBusOptions {
  /** pads already claimed on the setup screen: slot index → pad id (§12 attach flow) */
  bindings?: Map<number, string>;
  /** the heat hands a lost pad's car to a bot; main adds the driver here (§3.2) */
  onPadLost?: (slot: number, padId: string | undefined) => void;
}

/**
 * Wire the line-up (§3.1): keyboard halves listen for their keys, a gamepad slot registers with the manager
 * (claimed already, or waiting for a button press), and the first pad slot also listens on `I J K L` as the
 * fallback half (§3.1) while no pad is connected. Bot slots take no input at all — `main.ts` drives them with
 * `sim/bots.ts`.
 */
export function createInputBus(
  slots: SlotDefinition[],
  pads: GamepadManager,
  options: InputBusOptions = {},
): InputBus {
  const halves = new Map<number, KeyboardHalf>();
  const resolved: ResolvedSlot[] = [];
  let fallbackSlot = -1;

  const hasKeyboardC = slots.some((slot) => slot.source === 'keyboardC');

  slots.forEach((slot, index) => {
    if (slot.source === 'keyboardA' || slot.source === 'keyboardB' || slot.source === 'keyboardC') {
      const half = new KeyboardHalf(KEY_MAPS[slot.source], slot.label);
      half.attach();
      halves.set(index, half);
    } else if (slot.source === 'gamepad') {
      const padId = options.bindings?.get(index);
      if (padId) pads.bind(index, padId);
      else pads.waitForPad(index);
      // the IJKL fallback belongs to the first pad slot only, and never to a slot whose keys someone else claimed
      if (fallbackSlot < 0 && !hasKeyboardC) {
        fallbackSlot = index;
        const half = new KeyboardHalf(KEYBOARD_C, slot.label);
        half.attach();
        halves.set(index, half);
      }
    }
    resolved.push({ index, label: slot.label, source: slot.source });
  });

  function swapToBot(index: number): void {
    const slot = resolved[index];
    if (!slot || slot.source === 'bot') return;
    halves.get(index)?.detach();
    halves.delete(index);
    pads.unbind(index);
    slot.source = 'bot';
    slot.label = `${slot.label.split(' · ')[0]} · pad lost → bot`;
  }

  return {
    slots: resolved,
    pollAll(dt: number): Map<number, Intent> {
      const intents = new Map<number, Intent>();
      for (const [index, half] of halves) {
        // a pad slot is driven by its pad when the pad is connected; its IJKL half only drives it while it is not
        if (resolved[index]?.source === 'gamepad' && pads.hasPad(index)) continue;
        intents.set(index, half.poll(dt));
      }

      const poll = pads.poll();
      for (const [slot, intent] of poll.intents) intents.set(slot, intent);
      for (const claim of poll.claimed) {
        const slot = resolved[claim.slot];
        if (slot) slot.label = labelForSource('gamepad', claim.slot);
      }
      for (const slotIndex of poll.lost) {
        options.onPadLost?.(slotIndex, pads.padIdFor(slotIndex));
        swapToBot(slotIndex);
      }
      return intents;
    },
    isActive(index: number): boolean {
      return halves.get(index)?.isActive() ?? pads.hasPad(index);
    },
    swapToBot,
    dispose(): void {
      for (const half of halves.values()) half.detach();
      halves.clear();
      pads.dispose();
    },
  };
}
