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
  /** master volume 0..1 (§12) — the sound chip mutes, this slider sets the loudness under the mute */
  volume: number;
  /**
   * The pace dial (§12): a fraction of `car.topSpeed`, `car.paceMin … 1`. The slider tops out at 1 — the §14 car — and
   * opens at `car.paceDefault` (40 %): a solo heat against three bots is the heat most people play first.
   */
  speedScale: number;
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

/** The pace slider's ends, in whole percent: `car.paceMin` … 100 % of `car.topSpeed` (§12, §14). */
const PACE_MIN_PERCENT = Math.round(CFG.car.paceMin * 100);
const PACE_STEP_PERCENT = 5;

/** What the slider reads back: the percent and the m/s ceiling it means. */
export function paceLabel(scale: number): string {
  const percent = Math.round(scale * 100);
  return `${percent} % · ${(CFG.car.topSpeed * scale).toFixed(2)} m/s`;
}

/** Clamps a slider value into the range the game will run. */
export function paceFromPercent(percent: number): number {
  const scale = percent / 100;
  return Math.max(CFG.car.paceMin, Math.min(1, scale));
}

/** Each slot cycles through these; the guard skips keyboard halves another slot already claims (§3.1). */
const CYCLE: SlotSource[] = ['keyboardA', 'keyboardB', 'keyboardC', 'bot', 'gamepad'];

export function defaultSetupState(): SetupState {
  const lineup: SlotDefinition[] = [
    { source: 'keyboardA', label: labelForSource('keyboardA', 0) },
    { source: 'bot', label: labelForSource('bot', 1) },
    { source: 'bot', label: labelForSource('bot', 2) },
    { source: 'bot', label: labelForSource('bot', 3) },
  ];
  return {
    lineup,
    padClaims: new Map(),
    laps: CFG.race.laps,
    safeDesk: CFG.desk.edgeMode === 'safe',
    sound: true,
    volume: CFG.audio.masterVolume,
    speedScale: CFG.car.paceDefault, // the setup screen opens at half the §14 car — the friendliest playable default
  };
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
    // the hint names the slots that are actually open, which on the solo default are P2 / P3 / P4
    const open = this.state.lineup
      .map((slot, index) => (slot.source === 'bot' || slot.source === 'gamepad' ? `P${index + 1}` : null))
      .filter((p) => p !== null)
      .join(' / ');
    const padRow = pads.length
      ? pads.map((pad) => `<span class="pad">🎮 ${pad.id.slice(0, 34)}</span>`).join(' ')
      : `<span class="dim">no pad seen — press a button on one to claim ${open || 'a slot'}</span>`;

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
          &nbsp; sound <button class="chip ${this.state.sound ? 'on' : ''}" data-sound="1">${this.state.sound ? 'ON' : 'OFF'}</button>
          &nbsp; volume
          <input type="range" id="setup-volume" min="0" max="100" step="5" value="${Math.round(this.state.volume * 100)}"
                 aria-label="master volume" ${this.state.sound ? '' : 'disabled'} />
        </div>
        <div class="setup-line setup-pace">pace
          <input type="range" id="setup-pace" min="${PACE_MIN_PERCENT}" max="100" step="${PACE_STEP_PERCENT}"
                 value="${Math.round(this.state.speedScale * 100)}" aria-label="top speed as a percentage of the ${CFG.car.topSpeed.toFixed(2)} m/s car" />
          <span id="setup-pace-read">${paceLabel(this.state.speedScale)}</span>
          <span class="dim">— 100 % is the full-speed car; lower it if 2.00 m/s is too quick to handle</span>
        </div>
        <button class="setup-race" id="setup-race">RACE <span class="dim">or press Enter</span></button>
        <div class="setup-line dim">solo by default: P1 WASD against three bots · click a slot for arrows / IJKL / a pad · Esc pause · R restart · H telemetry</div>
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
      this.handlers.onOptions?.(this.state); // the mute is live, not deferred to the heat start (§12)
    });
    const volume = this.root.querySelector<HTMLInputElement>('input#setup-volume');
    if (volume) {
      volume.oninput = () => {
        this.state.volume = Number(volume.value) / 100;
        this.handlers.onOptions?.(this.state);
      };
      volume.onclick = (event) => event.stopPropagation();
    }
    const pace = this.root.querySelector<HTMLInputElement>('input#setup-pace');
    if (pace) {
      // the read-out updates as the slider moves, so the m/s ceiling is visible before the heat starts
      pace.oninput = () => {
        this.state.speedScale = paceFromPercent(Number(pace.value));
        const read = $('span#setup-pace-read');
        if (read) read.textContent = paceLabel(this.state.speedScale);
        this.handlers.onOptions?.(this.state);
      };
      // a dragged slider must not also fire the click that starts the heat
      pace.onclick = (event) => event.stopPropagation();
    }
    $('button#setup-race')?.addEventListener('click', () => this.handlers.onStart(this.state));
  }
}
