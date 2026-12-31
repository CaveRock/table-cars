/**
 * All game tunables (GAME_SPEC.md §14). Change values here only — never inline magic numbers in sim code.
 */
export const CFG = {
  physics: {
    dt: 1 / 120,
    maxStepsPerFrame: 5,
  },

  /** Desk / world scale. 1 unit = 1 metre, desk surface at y = 0. §4 */
  desk: {
    halfX: 1.8,
    halfZ: 1.25,
    topY: 0,
    thickness: 0.05,
    floorY: -0.75,
    /**
     * 'walls'  = M0/M1 placeholder: desk edges behave as solid bumpers.
     * 'lethal' = spec default (§8.6): teeter + fall off the table. Implemented in M5.
     * 'safe'   = SAFE DESK mode (§7.6): rescue back onto the desk. Implemented in M6.
     */
    edgeMode: 'walls' as 'walls' | 'lethal' | 'safe',
    edgeRestitution: 0.35,
    edgeSpeedKeep: 0.8,
    /** below this closing speed an edge contact is a scrape, not an impact: no bounce, no hit stun (§8.5) */
    minContactSpeed: 0.35,
/** clearance so a car parked on the grid is fully on the desk */
    gridClearance: 0.02,
    carHalfLength: 0.055,
    carHalfWidth: 0.035,
  },

  car: {
    topSpeed: 2.0,
    accel: 3.2,
    brakeForce: 5.0,
    maxReverse: 0.6,
    reverseAccelMul: 0.6,
    drag: 0.55,
    steerRefSpeed: 0.8,
    maxYawRate: 2.6,
    yawResponse: 12,
    baseGrip: 6.5,
    maxLateralAccel: 6.5,
    slipRatio: 0.3,
    slideAlignRate: 2.5,
    hitStun: 0.4,
    wheelRadius: 0.016,
    bodyHeight: 0.022,
    wheelWidth: 0.012,
    wheelbase: 0.075,
    trackWidth: 0.064,
    visualSteerAngle: 0.45,
  },

  camera: {
    frameW: 1.8,
    frameH: 1.02,
    frameWMin: 1.7,
    frameWMax: 2.1,
    frameHMax: 1.24,
    pitchDeg: 52,
    distance: 8,
    backBias: 0.2,
    lookaheadTime: 0.35,
    lookaheadMax: 0.25,
    followOmega: 7,
    leaderHysteresisGap: 0.12,
    leaderHysteresisTime: 0.4,
  },

  /** Race structure: laps, checkpoints, time cap (§7.1, §6.2). */
  race: {
    /** 1 / 4 / 8 on the setup screen (M6); 4 is the default heat (§14) */
    laps: 4,
    /** beyond this, live cars are scored `DNF (time)` (§6.2) */
    timeCap: 120,
    /** checkpoint gates evenly spaced around the loop; a lap needs all of them plus the finish line (§7.1) */
    checkpoints: 4,
    /** half the width of a gate line. Wider than the taped lane, so cutting a corner around a gate is possible — and costs the lap */
    gateHalfSpan: 0.25,
    /** how long MISSED GATE / WRONG WAY stays on screen (§12) */
    flashTime: 1.2,
  },

  keyboard: {
    attackTime: 0.12,
    releaseTime: 0.08,
  },

  /** Out-of-view rule (§5.4). Elimination on expiry is enabled in M5. */
  visibility: {
    grace: 3.0,
    drain: 1.0,
    recover: 2.0,
    warnAt: 0.15,
    pauseOnEvent: 0.3,
    frameMargin: 0.02,
  },

  players: {
    /** P1 red, P2 blue, P3 green, P4 yellow (§3.1) */
    colours: [0xe0413a, 0x2f7fd6, 0x2fa85f, 0xe8c33b],
  },
} as const;
