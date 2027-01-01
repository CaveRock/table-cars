import { CFG } from '../config';

export interface Telemetry {
  fps: number;
  simSteps: number;
  time: number;
  speed: number;
  vLong: number;
  vLat: number;
  sliding: number;
  headingDeg: number;
  x: number;
  z: number;
  contacts: number;
  leaderChanges: number;
  trackLength: number;
  lap: number;
  lapTarget: number;
  /** gates cleared on the current lap attempt, and the total gates around the loop (§7.1) */
  gatesCleared: number;
  gatesTotal: number;
  lapClean: boolean;
  bestLap: number;
  /** stationery read-out (§7.3–§8.5): what the car is standing on, and what the heat has done to it */
  surface: string;
  height: number;
  airborne: boolean;
  /** the car is teetering on the desk edge: 1–2 support samples left (§8.6) */
  teetering: boolean;
  propHits: number;
  /** car↔car impacts this heat (§8.5) */
  carHits: number;
  /** cars eliminated by falling off the table this heat (§8.6) */
  falls: number;
  airJumps: number;
}

export interface StandingRow {
  position: number;
  label: string;
  colour: string;
  lap: number;
  lapTarget: number;
  /** 0..1 fraction of the lap completed */
  lapFraction: number;
  /** metres of track behind the top of the standings (0 for that car) */
  gap: number;
  /** the same gap at the leader's current pace (§12) */
  secondsGap: number;
  /** top of the standings — not the same car as the camera leader, which changes with hysteresis (§5.2) */
  isLeader: boolean;
  status: 'live' | 'finished' | 'out';
  /** FINISHED · OUT (fell off) · DNF (time) (§6.2) */
  statusText: string;
  /** the lap so far skipped a gate, so it will not count (§7.1) */
  missedGate: boolean;
  wrongWay: boolean;
  /** which checkpoint gates this lap attempt has crossed, skipped, and still owes, for the chip strip (§12) */
  nextGate: number;
  gatesTotal: number;
  missedGates: boolean[];
  onScreen: boolean;
  oov: number;
  outOfViewWarning: boolean;
  /** catch-up assist is active for this car (§5.5): the standings tag it in the car's colour (§12) */
  assist: boolean;
}

export interface RaceResultRow {
  position: number;
  label: string;
  colour: string;
  laps: number;
  lapTarget: number;
  /** finish time, or the time it was scored at (§6.2) */
  time: number;
  /** seconds behind the winner (0 for the winner) */
  gap: number;
  note: string;
}

const MODE_LABEL: Record<typeof CFG.desk.edgeMode, string> = {
  walls: 'EDGES: WALLS (containment test mode)',
  lethal: 'EDGES: LETHAL (§8.6)',
  safe: 'EDGES: SAFE DESK',
};

const ORDINAL = ['1st', '2nd', '3rd', '4th'];

export function ordinal(n: number): string {
  return ORDINAL[n - 1] ?? `${n}th`;
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing HUD element #${id}`);
  return node;
}

export class Hud {
  private readonly title = el('panel-title');
  private readonly standings = el('panel-standings');
  private readonly tele = el('panel-tele');
  private readonly help = el('panel-help');
  private readonly mode = el('panel-mode');
  private readonly pausedPanel = el('paused');
  private readonly racePanel = el('raceover');
  private readonly vignette = el('oov-vignette');

  setTitle(name: string, milestone: string): void {
    this.title.innerHTML = `<div class="name">${name}</div><div class="dim">${milestone}</div>`;
  }

  setHelp(text: string): void {
    this.help.textContent = text;
  }

  setSlotLabels(labels: string[]): void {
    this.standings.innerHTML = labels
      .map((label, i) => `<div class="dim">${i + 1}. ${label} … waiting</div>`)
      .join('');
  }

  setMode(frame: { w: number; h: number; clamped: boolean }): void {
    const aspectWarning = frame.clamped
      ? `\n<span class="warn">⚠ frame clamped by window aspect</span>`
      : '';
    this.mode.innerHTML =
      `${MODE_LABEL[CFG.desk.edgeMode]}\n` +
      `frame ${frame.w.toFixed(2)} m × ${frame.h.toFixed(2)} m\n` +
      `${CFG.race.laps} laps · ${CFG.race.checkpoints} gates · cap ${CFG.race.timeCap}s${aspectWarning}`;
  }

  setTelemetry(visible: boolean): void {
    this.tele.style.display = visible ? 'block' : 'none';
  }

  /**
   * §5.4 as a picture: the frame edges go red while a live car sits off frame and its out-of-view clock runs, so the
   * danger is visible without reading the standings. `level` is 0 (nothing) to 1 (about to lose the car).
   */
  setOutOfView(level: number): void {
    this.vignette.style.opacity = Math.max(0, Math.min(1, level)).toFixed(2);
  }

  setStandings(rows: StandingRow[]): void {
    const grace = CFG.visibility.grace;
    this.standings.innerHTML = rows
      .map((row) => {
        const head = row.isLeader
          ? '<span class="leader">LEADER</span>'
          : `<span class="gap">+${row.gap.toFixed(2)} m +${row.secondsGap.toFixed(1)}s</span>`;

        // §12: standings are the only cross-player information, so state is spelled out here
        const status =
          row.status === 'finished'
            ? `<span class="done">${row.statusText}</span>`
            : row.status === 'out'
              ? `<span class="out">${row.statusText}</span>`
              : '';

        const offFrame = row.outOfViewWarning
          ? `<span class="warn">OFF FRAME</span> <span class="bar"><i style="width:${((row.oov / grace) * 100).toFixed(0)}%"></i></span>`
          : row.onScreen
            ? ''
            : `<span class="dim">off frame</span>`;

        // §5.5: catch-up assist is a stated boost, so the standings say so in the car's own colour
        const assist = row.assist
          ? ` <span class="assist" style="color:${row.colour}">ASSIST</span>`
          : '';

        const flags = [
          row.missedGate ? '<span class="warn">MISSED GATE</span>' : '',
          row.wrongWay ? '<span class="warn">WRONG WAY</span>' : '',
        ]
          .filter(Boolean)
          .join(' ');

        // §7.1 as a strip of chips: filled once crossed, outlined while it is the gate the car owes, red when skipped
        const chips =
          row.status === 'live'
            ? Array.from({ length: row.gatesTotal }, (_, g) => {
                const cls = row.missedGates[g]
                  ? 'cp miss'
                  : g < row.nextGate
                    ? 'cp on'
                    : g === row.nextGate
                      ? 'cp next'
                      : 'cp';
                return `<span class="${cls}">${g + 1}</span>`;
              }).join('')
            : '';

        const line1 =
          `<span class="dot" style="color:${row.colour}">●</span> ` +
          `${String(row.position).padStart(2, ' ')} ${ordinal(row.position)}  ${row.label}${chips}`;
        const line2 =
          row.status === 'live'
            ? `     lap ${row.lap}/${row.lapTarget} ${(row.lapFraction * 100).toFixed(0)}%  ${head} ${offFrame}${assist}`
            : `     lap ${row.lap}/${row.lapTarget}  ${status}`;

        return `<div>${line1}</div><div class="dim">${line2}</div>${flags ? `<div>${flags}</div>` : ''}`;
      })
      .join('');
  }

  /** §6.2: the heat is decided. M6 replaces this with the full results screen. */
  setRaceOver(rows: RaceResultRow[], headline: string): void {
    this.racePanel.style.display = 'block';
    this.racePanel.innerHTML =
      `<div class="name">${headline}</div>` +
      rows
        .map(
          (row) =>
            `<span class="dot" style="color:${row.colour}">●</span> ${ordinal(row.position)}  ${row.label}  ` +
            `lap ${row.laps}/${row.lapTarget}  ${row.time.toFixed(1)}s  ` +
            `${row.position === 1 ? '' : `+${row.gap.toFixed(1)}s  `}<span class="dim">${row.note}</span>`,
        )
        .join('<br>') +
      `<br><span class="dim">press R to race again</span>`;
  }

  clearRaceOver(): void {
    this.racePanel.style.display = 'none';
  }

  updateTelemetry(t: Telemetry): void {
    const slide = t.sliding > 0.02 ? '  <span class="warn">SLIDING</span>' : '';
    const air = t.airborne ? '  <span class="warn">AIRBORNE</span>' : '';
    const teeter = t.teetering ? '  <span class="warn">TEETERING</span>' : '';
    const gateState = t.lapClean ? `${t.gatesCleared}/${t.gatesTotal}` : 'lap void';
    this.tele.innerHTML =
      `fps        ${t.fps.toFixed(0).padStart(4)}   steps/frame ${t.simSteps}\n` +
      `sim time   ${t.time.toFixed(2)} s   track ${t.trackLength.toFixed(1)} m\n` +
      `speed      ${(t.speed * 100).toFixed(1).padStart(6)} cm/s   (${t.speed.toFixed(2)} m/s)\n` +
      `v long     ${t.vLong.toFixed(3).padStart(7)}   v lat ${t.vLat.toFixed(3).padStart(7)}${slide}\n` +
      `pos        x ${t.x.toFixed(3)}  z ${t.z.toFixed(3)}   heading ${t.headingDeg.toFixed(1)}°\n` +
      `standing   ${t.surface.padEnd(14)} ${(t.height * 100).toFixed(1).padStart(5)} cm${air}${teeter}\n` +
      `lap        ${t.lap}/${t.lapTarget}  gates ${gateState}  best ${t.bestLap.toFixed(1)}s\n` +
      `car hits   ${t.carHits}   stationery hits ${t.propHits}   jumps ${t.airJumps}   falls ${t.falls}   leader changes ${t.leaderChanges}`;
  }

  setPaused(paused: boolean, reason?: string): void {
    if (paused) {
      this.pausedPanel.style.display = 'block';
      this.pausedPanel.textContent = `PAUSED${reason ? ` (${reason})` : ''}\npress Esc to resume`;
    } else {
      this.pausedPanel.style.display = 'none';
    }
  }
}
