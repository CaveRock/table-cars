import { CFG } from '../config';
import { labelForSource, type SlotDefinition, type SlotSource } from '../input/slots';
import type { GamepadLike } from '../input/gamepads';

/**
 * The setup screen (§12, live in M6): four slot cards (colour, current source, click to change), the lap-count
 * selector (1 / 4 / 8), the desk-edge toggle (LETHAL / SAFE DESK, §7.6), the sound flag, and the RACE button.
 * Keyboard conflict guard (§3.1): clicking a slot cycles only through sources no other slot already holds.
 */

export interface SetupState {
  lineup: SlotDefinition[];
  /** slot index → pad id claimed from the setup screen (§3.1 attach flow) */
  padClaims: Map<number, string>;
  laps: number;
  safeDesk: boolean;
  sound: boolean;
}

export interface SetupHandlers {
  onStart(state: SetupState): void;
  /** the pad row refreshes from the live GamepadManager each frame it changes */
  connectedPads(): GamepadLike[];
  /** option chips (laps, desk mode) update live, so the HUD mode strip can match what the screen says (§12) */
  onOptions?(state: SetupState): void;
}

const LAP_CHOICES = [1, 4, 8];
const COLOURS = CFG.players.colours;

/** Each slot cycles through these; the guard skips keyboard halves another slot already claims (§3.1). */
const CYCLE: SlotSource[] = ['keyboardA', 'keyboardB', 'keyboardC', 'bot', 'gamepad'];

export function defaultSetupState(): SetupState {
  const lineup: SlotDefinition[] = [
    { source: 'keyboardA', label: labelForSource('keyboardA', 0) },
    { source: 'keyboardB', label: labelForSource('keyboardB', 1) },
    { source: 'bot', label: labelForSource('bot', 2) },
    { source: 'bot', label: labelForSource('bot', 3) },
  ];
  return { lineup, padClaims: new Map(), laps: CFG.race.laps, safeDesk: CFG.desk.edgeMode === 'safe', sound: true };
}

/** The next source for a slot, skipping halves claimed elsewhere and the source it already has. */
export function nextSource(lineup: SlotDefinition[], index: number): SlotSource {
  const taken = new Set(lineup.filter((_, i) => i !== index).map((slot) => slot.source));
  const at = CYCLE.indexOf(lineup[index]!.source);
  for (let step = 1; step <= CYCLE.length; step++) {
    const candidate = CYCLE[(at + step) % CYCLE.length]!;
    if (candidate === 'empty') continue;
    if (candidate === 'keyboardA' || candidate === 'keyboardB' || candidate === 'keyboardC') {
      if (taken.has(candidate)) continue; // keyboard conflict guard (§3.1)
    }
    return candidate;
  }
  return lineup[index]!.source;
}

export function applySource(lineup: SlotDefinition[], index: number, source: SlotSource): void {
  const slot = lineup[index]!;
  slot.source = source;
  if (source !== 'gamepad') slot.label = labelForSource(source, index);
  else slot.label = labelForSource('gamepad', index); // the live pad name arrives via refreshPadClaims
}

/** Claim pads for the open slots (§3.1): a pressed pad takes the lowest slot that isn't a keyboard half. */
export function claimPads(state: SetupState, pads: GamepadLike[]): boolean {
  const claimedIds = new Set(state.padClaims.values());
  const pressed = pads.filter(
    (pad) => !claimedIds.has(pad.id) && pad.buttons.some((b) => b.pressed || b.value > 0.5),
  );
  const openSlots = state.lineup
    .map((slot, index) => ({ slot, index }))
    .filter(({ slot, index }) => (slot.source === 'bot' || slot.source === 'gamepad') && !state.padClaims.has(index));
  let changed = false;
  for (const pad of pressed) {
    const open = openSlots.shift();
    if (!open) break;
    state.padClaims.set(open.index, pad.id);
    applySource(state.lineup, open.index, 'gamepad');
    state.lineup[open.index]!.label = `${pad.id.slice(0, 28)} ▸ P${open.index + 1}`;
    changed = true;
  }
  return changed;
}

export class SetupScreen {
  constructor(
    private readonly root: HTMLElement,
    public state: SetupState,
    private readonly handlers: SetupHandlers,
  ) {}

  show(): void {
    this.root.classList.add('visible');
    this.render();
  }

  hide(): void {
    this.root.classList.remove('visible');
  }

  /** Called whenever a pad appears, a claim lands, or an option changes. */
  refresh(): void {
    if (this.root.classList.contains('visible')) this.render();
  }

  private render(): void {
    const pads = this.handlers.connectedPads();
    const padRow = pads.length
      ? pads.map((pad) => `<span class="pad">🎮 ${pad.id.slice(0, 34)}</span>`).join(' ')
      : `<span class="dim">no pad seen — press a button on one to claim P3 / P4</span>`;

    const cards = this.state.lineup
      .map((slot, index) => {
        const colour = `#${(COLOURS[index] ?? 0xffffff).toString(16).padStart(6, '0')}`;
        const source =
          slot.source === 'gamepad' && this.state.padClaims.has(index)
            ? `<b>Pad</b> · ${this.state.padClaims.get(index)!.slice(0, 26)}`
            : slot.source === 'gamepad'
              ? '<b>Pad</b> — press a button on it'
              : `<b>${slot.source === 'bot' ? 'Bot' : `Keyboard ${slot.source.slice(-1).toUpperCase()}`}</b>${
                  slot.source === 'keyboardA'
                    ? ' · W A S D'
                    : slot.source === 'keyboardB'
                      ? ' · ↑ ← ↓ →'
                      : slot.source === 'keyboardC'
                        ? ' · I J K L'
                        : ''
                }`;
        return `<button class="slot" data-slot="${index}">
          <span class="dot" style="color:${colour}">●</span> <b>P${index + 1}</b> ${source}
        </button>`;
      })
      .join('');

    const laps = LAP_CHOICES.map(
      (n) => `<button class="chip ${this.state.laps === n ? 'on' : ''}" data-lap="${n}">${n}</button>`,
    ).join('');

    this.root.innerHTML = `
      <div class="setup-box">
        <div class="setup-title">SET UP THE HEAT</div>
        <div class="setup-cards">${cards}</div>
        <div class="setup-line dim">click a slot to change it · up to 2 keyboard halves · a pressed pad claims the lowest open slot</div>
        <div class="setup-line" id="setup-pads">${padRow}</div>
        <div class="setup-line">laps ${laps}
          &nbsp; desk edges
          <button class="chip ${this.state.safeDesk ? '' : 'on'}" data-edge="lethal">LETHAL</button>
          <button class="chip ${this.state.safeDesk ? 'on' : ''}" data-edge="safe">SAFE DESK</button>
          &nbsp; sound <button class="chip ${this.state.sound ? 'on' : ''}" data-sound="1">${this.state.sound ? 'ON' : 'OFF'} <span class="dim">(audio: M7)</span></button>
        </div>
        <button class="setup-race" id="setup-race">RACE <span class="dim">or press Enter</span></button>
        <div class="setup-line dim">P1 WASD · P2 arrows · Esc pause · R restart · H telemetry</div>
      </div>`;

    const $ = (selector: string): HTMLElement | null => this.root.querySelector(selector);

    for (const card of this.root.querySelectorAll<HTMLButtonElement>('.slot')) {
      const index = Number(card.dataset.slot);
      card.onclick = () => {
        const source = nextSource(this.state.lineup, index);
        this.state.padClaims.delete(index); // cycling a slot always releases any pad claim it held
        applySource(this.state.lineup, index, source);
        this.render();
      };
    }
    for (const chip of this.root.querySelectorAll<HTMLButtonElement>('[data-lap]')) {
      chip.onclick = () => {
        this.state.laps = Number(chip.dataset.lap);
        this.render();
        this.handlers.onOptions?.(this.state);
      };
    }
    for (const chip of this.root.querySelectorAll<HTMLButtonElement>('[data-edge]')) {
      chip.onclick = () => {
        this.state.safeDesk = chip.dataset.edge === 'safe';
        this.render();
        this.handlers.onOptions?.(this.state);
      };
    }
    $('button[data-sound]')?.addEventListener('click', () => {
      this.state.sound = !this.state.sound;
      this.render();
    });
    $('button#setup-race')?.addEventListener('click', () => this.handlers.onStart(this.state));
  }
}
