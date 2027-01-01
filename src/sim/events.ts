import type { PropKind } from './props';

/**
 * What one sim step just did, recorded as events (§11): the audio layer's cue list, and anything else in the
 * presentation layers that wants "what happened this step" without diffing car state itself.
 *
 * The sim stays pure — events are a read-only record, cleared at the start of every `stepSim` and filled as the step
 * resolves. A lab harness or unit test that does not want them simply ignores `state.events`.
 */
export type SimEvent =
  /** a real car↔car impact (§8.5): `speed` is the closing speed, `shoved` the shove bonus over the threshold */
  | { type: 'carHit'; car: number; other: number; speed: number; shoved: boolean }
  /** a real car↔stationery impact (§8.5): `speed` is the car's speed at the contact */
  | { type: 'propHit'; car: number; propId: string; kind: PropKind; speed: number }
  /** a car left a ramp lip fast enough to jump (§8.4) */
  | { type: 'launch'; car: number; vy: number }
  /** a car that was airborne came back down (§8.3): `vy` is the (negative) vertical speed at touchdown */
  | { type: 'landing'; car: number; vy: number }
  /** SAFE DESK pulled a car back over the desk edge (§7.6) */
  | { type: 'rescue'; car: number }
  /** a clean lap was credited (§7.1) */
  | { type: 'lap'; car: number; lap: number; lapTime: number; best: boolean }
  /** a car took the finish (§6.2) */
  | { type: 'finished'; car: number; position: number; walkover: boolean }
  /** a car went out (§6.1) or was scored `DNF (time)` (§6.2) */
  | { type: 'eliminated'; car: number; reason: 'fell' | 'offscreen' | 'dnf' };
