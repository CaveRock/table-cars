import { CFG } from '../config';
import type { SimEvent } from '../sim/events';
import type { CarState } from '../sim/types';

/**
 * The §11 audio set: a small WebAudio-only cue list, synthesised from oscillators and a noise buffer — no asset
 * pipeline, no music. One master gain carries the setup screen's volume slider and mute (§12); everything else is a
 * short-lived node graph per cue, so there is nothing to leak.
 *
 * The engine layer (§11) is the only continuous voice: one oscillator pair per car, pitch following speed, panned
 * slightly L→R by slot, plus a single band-passed noise loop whose gain reads how hard the pack is sliding.
 * The event cues are driven by `SimEvent`s (§11 record, `state.events`) — collisions, jumps, landings, rescues —
 * while the countdown, the out-of-view warning and the finish fanfare are wall-clock cues the app state machine
 * calls directly.
 *
 * An `AudioContext` may only open (or resume) on a user gesture, so `ensure()` is called from the first click or
 * keypress; until then every cue is a silent no-op.
 */

interface EngineVoice {
  osc: OscillatorNode;
  sub: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  pan: StereoPannerNode;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const A = CFG.audio;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private isMuted = false;
  private volume: number = A.masterVolume;
  private engines = new Map<number, EngineVoice>();
  private slideLoop: { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode } | null = null;

  /** Open (or wake) the context. Call from a user gesture; safe to call repeatedly. */
  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = this.isMuted ? 0 : this.volume;
    master.connect(ctx.destination);
    // one shared second of white noise: the source of every thud, whoosh and slide (§11)
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.ctx = ctx;
    this.master = master;
    this.noise = noise;
  }

  setMuted(next: boolean): void {
    this.isMuted = next;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(next ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }

  setVolume(v: number): void {
    this.volume = clamp01(v);
    if (this.master && this.ctx && !this.isMuted) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  get muted(): boolean {
    return this.isMuted;
  }

  /** True once a user gesture has opened the `AudioContext` — a dev-time check that the audio layer is live. */
  get opened(): boolean {
    return this.ctx !== null && this.ctx.state !== 'closed';
  }

  // ---------------------------------------------------------------------------
  // continuous layers: per-car engine (§11) and slide noise
  // ---------------------------------------------------------------------------

  /**
   * Engine pitch follows speed, each car panned slightly across the field by slot, and all four sit low in the mix.
   * `active` is false on the setup and results screens, while paused, and once the heat is decided — the engine layer
   * idles at zero there rather than being torn down.
   */
  updateEngines(cars: CarState[], active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    for (const car of cars) {
      let voice = this.engines.get(car.id);
      if (!voice) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 500;
        filter.Q.value = 3;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        const pan = ctx.createStereoPanner();
        pan.pan.value = -0.6 + 0.4 * car.id; // 4 cars panned slightly L→R by slot (§11)
        osc.connect(filter);
        sub.connect(filter);
        filter.connect(gain).connect(pan).connect(this.master);
        osc.start(now);
        sub.start(now);
        voice = { osc, sub, filter, gain, pan };
        this.engines.set(car.id, voice);
      }
      const speedFrac = clamp01(car.speed / CFG.car.topSpeed);
      const hz = A.engineIdleHz + speedFrac * A.engineHzAtTopSpeed;
      voice.osc.frequency.setTargetAtTime(hz, now, 0.04);
      voice.sub.frequency.setTargetAtTime(hz / 2, now, 0.04);
      voice.filter.frequency.setTargetAtTime(320 + speedFrac * 1100, now, 0.05);
      const loud = active ? A.engineGain * (0.35 + 0.65 * speedFrac) : 0;
      voice.gain.gain.setTargetAtTime(loud, now, 0.05);
    }
  }

  /** One band-passed noise loop, gain following how hard any car is sliding (§11). */
  updateSlide(cars: CarState[], active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (!this.slideLoop) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1400;
      filter.Q.value = 0.8;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master);
      src.start(ctx.currentTime);
      this.slideLoop = { src, filter, gain };
    }
    let sliding = 0;
    for (const car of cars) if (car.state === 'live') sliding = Math.max(sliding, car.sliding);
    const target = active ? A.slideGain * clamp01(sliding / 0.8) : 0;
    this.slideLoop.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.06);
  }

  // ---------------------------------------------------------------------------
  // cues (§11)
  // ---------------------------------------------------------------------------

  /** A filtered noise burst: the body of every thud, puff and whoosh. */
  private noiseHit(dur: number, cutoffFrom: number, cutoffTo: number, peak: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffFrom, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, cutoffTo), t + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(peak, t);
    env.gain.exponentialRampToValueAtTime(1e-4, t + dur);
    src.connect(filter).connect(env).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /** One oscillator note, optionally swept from f0 to f1, optionally delayed. */
  private tone(f0: number, f1: number, dur: number, peak: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, f0), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(peak, t);
    env.gain.exponentialRampToValueAtTime(1e-4, t + dur);
    osc.connect(env).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** Collision: short filtered thud, volume + low-end scaled by the closing speed (§11). */
  private thud(speed: number, shoved: boolean): void {
    const f = clamp01(speed / CFG.car.topSpeed);
    this.noiseHit(0.13 + 0.09 * f, 420 + 1500 * f, 110, 0.14 + 0.3 * f);
    if (shoved) this.tone(95, 55, 0.22, 0.3, 'sine'); // the shove bonus lands with its own low punch
  }

  /** What a stationery hit sounds like is what it is: a wall, a dull absorb, or a tick off a rail edge. */
  private propThud(kind: string, speed: number): void {
    const f = clamp01(speed / CFG.car.topSpeed);
    if (kind === 'rail') {
      this.noiseHit(0.05, 3200, 1800, 0.08 + 0.06 * f);
      this.tone(1900, 900, 0.06, 0.1, 'square');
      return;
    }
    if (kind === 'soft') {
      this.noiseHit(0.1, 320, 80, 0.12 + 0.14 * f); // crumpled paper absorbs, and it sounds absorbed
      return;
    }
    if (kind === 'bumper') {
      this.noiseHit(0.1, 900, 240, 0.14 + 0.16 * f);
      this.tone(240, 380, 0.12, 0.14, 'triangle'); // the eraser spring back
      return;
    }
    this.thud(speed, false);
  }

  /** SAFE DESK rescue bonk (§12): a bonk with a comic rising wiggle — a cost, not a crash. */
  private bonk(): void {
    this.noiseHit(0.12, 700, 160, 0.2);
    this.tone(130, 260, 0.16, 0.22, 'triangle');
  }

  /** Jump cues: a rising whoosh off the lip, a thud scaled by the touchdown speed. */
  private launchCue(): void {
    this.tone(220, 460, 0.16, 0.16, 'sine');
  }

  private landCue(vy: number): void {
    this.noiseHit(0.11, 300 + Math.abs(vy) * 500, 100, 0.1 + 0.18 * clamp01(Math.abs(vy) / 2));
  }

  /** Off-table fall: descending whoosh, then a distant plastic clatter (§11). */
  private fallCue(): void {
    this.noiseHit(0.55, 2400, 140, 0.28);
    this.tone(1200, 700, 0.05, 0.07, 'square', 0.3);
    this.tone(950, 520, 0.05, 0.06, 'square', 0.4);
    this.tone(680, 400, 0.07, 0.05, 'square', 0.51);
  }

  /** Elimination: a deflating tone (§11). */
  private deflate(): void {
    this.tone(430, 80, 0.55, 0.22, 'sawtooth');
  }

  /** Out-of-view warning: a rising two-tone beep, higher the deeper the drain (§11). */
  warn(strength: number): void {
    const f = clamp01(strength);
    this.tone(560 + 500 * f, 560 + 500 * f, 0.07, 0.12, 'square');
    this.tone(760 + 640 * f, 760 + 640 * f, 0.08, 0.12, 'square', 0.11);
  }

  /** Countdown beeps and the brighter GO (§11). */
  beep(): void {
    this.tone(640, 640, 0.13, 0.22, 'square');
  }

  go(): void {
    this.tone(960, 960, 0.35, 0.26, 'square');
    this.tone(1280, 1280, 0.35, 0.16, 'square', 0.02);
  }

  /** Lap chime; a fanfare for the winner (§11). */
  lapChime(best: boolean): void {
    this.tone(880, 880, 0.12, 0.16, 'triangle');
    this.tone(best ? 1320 : 1100, best ? 1320 : 1100, 0.18, 0.16, 'triangle', 0.1);
  }

  fanfare(): void {
    const notes = [523, 659, 784, 1047];
    notes.forEach((hz, i) => this.tone(hz, hz, i === notes.length - 1 ? 0.5 : 0.16, 0.2, 'triangle', i * 0.12));
  }

  /**
   * Play every cue one sim step produced (§11 event record). Called with `state.events` after each step.
   * Hits are capped per step so a pile-up thuds rather than crackles.
   */
  playEvents(events: SimEvent[]): void {
    if (!this.ctx || events.length === 0) return;
    let thuds = 0;
    for (const event of events) {
      switch (event.type) {
        case 'carHit':
          if (thuds++ < 3) this.thud(event.speed, event.shoved);
          break;
        case 'propHit':
          if (thuds++ < 3) this.propThud(event.kind, event.speed);
          break;
        case 'launch':
          this.launchCue();
          break;
        case 'landing':
          this.landCue(event.vy);
          break;
        case 'rescue':
          this.bonk();
          break;
        case 'lap':
          this.lapChime(event.best);
          break;
        case 'eliminated':
          if (event.reason === 'fell') this.fallCue();
          else this.deflate();
          break;
        case 'finished':
          break; // the app state machine plays the fanfare when the results table stands (§12)
      }
    }
  }
}
