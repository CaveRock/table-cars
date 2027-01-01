import { describe, expect, it } from 'vitest';
import { labelForSource, M6_DEFAULT_SLOTS } from '../src/input/slots';
import { claimPads, defaultSetupState, nextSource } from '../src/ui/setup';
import type { GamepadLike } from '../src/input/gamepads';

function pressedPad(id: string, index: number): GamepadLike {
  return {
    index,
    id,
    connected: true,
    buttons: Array.from({ length: 17 }, (_, i) => ({ value: i === 0 ? 1 : 0, pressed: i === 0 })),
    axes: [0, 0, 0, 0],
  };
}

describe('the M6 line-up (§3.1)', () => {
  it('four slots, P1 keyboard A, P2 keyboard B, the open slots bot-filled (§3.1)', () => {
    expect(M6_DEFAULT_SLOTS.map((slot) => slot.source)).toEqual(['keyboardA', 'keyboardB', 'bot', 'bot']);
    expect(labelForSource('gamepad', 2)).toContain('P3');
  });

  it('clicking a slot cycles sources, and the keyboard conflict guard never duplicates a half (§3.1)', () => {
    const lineup = M6_DEFAULT_SLOTS.map((slot) => ({ ...slot }));
    // P3 (bot) cycles to pad first, then to a free keyboard half — A and B are taken, so it gets IJKL
    expect(nextSource(lineup, 2)).toBe('gamepad');
    lineup[2]!.source = 'gamepad';
    expect(nextSource(lineup, 2)).toBe('keyboardC');
    lineup[2]!.source = 'keyboardC';
    // now A, B and C are all claimed elsewhere for this slot: it can only go bot or gamepad
    const next = nextSource(lineup, 2);
    expect(['bot', 'gamepad']).toContain(next);

    // P4 can never be handed keyboardA: P1 already holds it
    expect(nextSource(lineup, 3)).not.toBe('keyboardA');
    expect(nextSource(lineup, 3)).not.toBe('keyboardB');
  });
});

describe('pad claiming on the setup screen (§2, §12)', () => {
  it('a pressed pad claims the lowest open (non-keyboard) slot and labels it', () => {
    const state = defaultSetupState();
    const changed = claimPads(state, [pressedPad('Logitech F310', 0)]);
    expect(changed).toBe(true);
    expect(state.lineup[2]!.source).toBe('gamepad');
    expect(state.padClaims.get(2)).toBe('Logitech F310');
    expect(state.lineup[2]!.label).toContain('P3');
    expect(state.lineup[3]!.source).toBe('bot'); // P4 is still a bot until a second pad appears

    claimPads(state, [pressedPad('Xbox pad', 1)]);
    expect(state.lineup[3]!.source).toBe('gamepad');
    expect(state.padClaims.get(3)).toBe('Xbox pad');
  });

  it('keyboard halves are never stolen, and an already-claimed pad is not claimed twice', () => {
    const state = defaultSetupState();
    claimPads(state, [pressedPad('solo pad', 0)]);
    expect(state.lineup[0]!.source).toBe('keyboardA');
    expect(state.lineup[1]!.source).toBe('keyboardB');

    const before = JSON.stringify(state.lineup);
    claimPads(state, [pressedPad('solo pad', 0)]); // the same pad pressing again changes nothing
    expect(JSON.stringify(state.lineup)).toBe(before);
    expect(state.padClaims.size).toBe(1);
  });

  it('unpressed pads do not claim anything; the slot stays open for the attach flow (§12)', () => {
    const state = defaultSetupState();
    const idle: GamepadLike = {
      index: 0,
      id: 'quiet pad',
      connected: true,
      buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
      axes: [0, 0, 0, 0],
    };
    expect(claimPads(state, [idle])).toBe(false);
    expect(state.lineup[2]!.source).toBe('bot');
  });
});
