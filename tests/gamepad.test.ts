import { describe, expect, it } from 'vitest';
import { GamepadManager, mapGamepadToIntent, type GamepadButtonLike, type GamepadLike } from '../src/input/gamepads';
import { createInputBus, type SlotDefinition } from '../src/input/slots';

function buttons(map: Record<number, { value?: number; pressed?: boolean }>): GamepadButtonLike[] {
  return Array.from({ length: 17 }, (_, i) => ({
    value: map[i]?.value ?? 0,
    pressed: map[i]?.pressed ?? (map[i]?.value ?? 0) > 0,
  }));
}

function makePad(id: string, index: number, over: Partial<GamepadLike> = {}): GamepadLike {
  return { index, id, connected: true, mapping: 'standard', buttons: buttons({}), axes: [0, 0, 0, 0], ...over };
}

describe('the standard-mapping read (§3.2)', () => {
  it('right/left triggers drive throttle and brake, left stick X steers', () => {
    const pad = makePad('pad-a', 0, {
      buttons: buttons({ 7: { value: 0.8 }, 6: { value: 0.5 } }),
      axes: [-0.6, 0, 0, 0],
    });
    const intent = mapGamepadToIntent(pad);
    expect(intent.throttle).toBeCloseTo(0.8);
    expect(intent.brake).toBeCloseTo(0.5);
    expect(intent.steer).toBeCloseTo(-0.6);
  });

  it('the steer stick has a deadzone, so a resting pad idles', () => {
    const pad = makePad('pad-a', 0, { axes: [0.1, 0, 0, 0] });
    expect(mapGamepadToIntent(pad).steer).toBe(0);
  });

  it('A/B and the D-pad are the digital fallbacks (§3.2)', () => {
    const pad = makePad('pad-b', 1, {
      buttons: buttons({ 0: { pressed: true }, 13: { pressed: true }, 15: { pressed: true } }),
    });
    const intent = mapGamepadToIntent(pad);
    expect(intent.throttle).toBe(1); // A
    expect(intent.brake).toBe(1); // B / d-pad down
    expect(intent.steer).toBe(1); // d-pad right
  });
});

describe('pad claiming and hot-plug (§3.2)', () => {
  it('pressing a button on an unclaimed pad assigns it to the lowest waiting slot', () => {
    let pads: (GamepadLike | null)[] = [makePad('first pad', 0, { buttons: buttons({ 0: { pressed: true } }) })];
    const manager = new GamepadManager(() => pads);
    manager.waitForPad(3);
    manager.waitForPad(2); // order: the lowest open slot claims first

    const poll = manager.poll();
    expect(poll.claimed).toEqual([{ slot: 2, padId: 'first pad' }]);
    expect(manager.hasPad(2)).toBe(true);
    expect(manager.hasPad(3)).toBe(false); // a second pad is needed for the next slot

    pads = [...pads, makePad('second pad', 1, { buttons: buttons({ 2: { pressed: true } }) })];
    expect(manager.poll().claimed).toEqual([{ slot: 3, padId: 'second pad' }]);
  });

  it('a pad that drops mid-heat is reported lost, and a pad that joins while claims are closed stays inert', () => {
    const live = [makePad('pad-x', 0)];
    const manager = new GamepadManager(() => live);
    manager.bind(1, 'pad-x');
    expect(manager.poll().intents.has(1)).toBe(true);

    live.length = 0; // disconnected
    expect(manager.poll().lost).toEqual([1]);
    expect(manager.hasPad(1)).toBe(false);

    manager.openForClaims = false; // mid-race
    live.push(makePad('late pad', 2, { buttons: buttons({ 0: { pressed: true } }) }));
    manager.waitForPad(1);
    expect(manager.poll().claimed).toEqual([]); // inert until the next heat (§3.2)
  });

  it('intents are mapped live every poll: holding the trigger reads as held, not as a press edge', () => {
    const pad = makePad('pad-h', 0, { buttons: buttons({ 7: { value: 1 } }) });
    const manager = new GamepadManager(() => [pad]);
    manager.bind(0, 'pad-h');
    expect(manager.poll().intents.get(0)!.throttle).toBe(1);
    pad.buttons[7]!.value = 0.4;
    expect(manager.poll().intents.get(0)!.throttle).toBe(0.4);
  });
});

describe('the input bus wires the line-up (§3.1)', () => {
  const lineup: SlotDefinition[] = [
    { source: 'keyboardA', label: 'P1 · WASD' },
    { source: 'gamepad', label: 'P2 · pad' },
    { source: 'bot', label: 'P3 · bot' },
  ];

  it('keyboard slots poll their halves, pad slots poll their pads, bot slots poll nothing', () => {
    const manager = new GamepadManager(() => [makePad('bus-pad', 0, { buttons: buttons({ 6: { value: 1 } }) })]);
    const bus = createInputBus(lineup, manager, { bindings: new Map([[1, 'bus-pad']]) });
    const intents = bus.pollAll(0.05);
    expect(intents.has(0)).toBe(true); // keyboard half: idle intent, still present
    expect(intents.get(1)!.brake).toBe(1); // pad intent from the connected pad
    expect(intents.has(2)).toBe(false); // the sim's bot driver owns this one
    bus.dispose();
  });

  it('a dropped pad hands its slot to a bot for the rest of the heat (§3.2)', () => {
    const pads = [makePad('hot-pad', 0)];
    const manager = new GamepadManager(() => pads);
    const lost: number[] = [];
    const bus = createInputBus(lineup, manager, {
      bindings: new Map([[1, 'hot-pad']]),
      onPadLost: (slot) => lost.push(slot),
    });
    expect(bus.pollAll(0.05).has(1)).toBe(true);

    pads.length = 0; // unplugged mid-heat
    const after = bus.pollAll(0.05);
    expect(lost).toEqual([1]);
    expect(after.has(1)).toBe(false); // no pad intent any more: the bot driver takes over from here
    expect(bus.slots[1]!.source).toBe('bot');
    expect(bus.slots[1]!.label).toContain('pad lost → bot');
    bus.dispose();
  });

  it('the IJKL fallback drives a pad slot only while no pad is connected (§3.1)', () => {
    const pads: (GamepadLike | null)[] = [];
    const manager = new GamepadManager(() => pads);
    const bus = createInputBus(lineup, manager); // waiting for a pad, nothing connected
    // keyboard listener is inert under Node, but the half is attached: the slot polls as its fallback half
    expect(bus.pollAll(0.05).has(1)).toBe(true); // the fallback half answers while the pad waits
    pads.push(makePad('arrives', 0, { buttons: buttons({ 7: { value: 1 } }) }));
    manager.waitForPad(1);
    const poll = bus.pollAll(0.05);
    expect(poll.get(1)!.throttle).toBe(1); // pad connected: the pad now drives the slot
    bus.dispose();
  });
});
