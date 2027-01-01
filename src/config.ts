/**
 * All game tunables (GAME_SPEC.md §14). Change values here only — never inline magic numbers in sim code.
 */
export const CFG = {
  physics: {
    dt: 1 / 120,
    maxStepsPerFrame: 5,
  },

  /**
   * Presentation cap (§8.1). The loop itself — fixed-timestep sim, keyboard smoothing, camera follow, fx — ticks on
   * every RAF frame, so the out-of-view rule (§5.3) and input feel never depend on the display's refresh rate.
   * Only `renderer.render` is gated: one frame every ⌈RAF rate ÷ maxFps⌉ RAF ticks. A 60 is a whole division of a
   * 60 Hz or 120 Hz display (exactly 60 fps presented); a 144 Hz or 165 Hz display cannot present exactly 60 without
   * tearing, so there the cap lands on 48 / 55 fps, evenly spaced.
   */
  render: {
    maxFps: 60,
  },

  /** Desk / world scale. 1 unit = 1 metre, desk surface at y = 0. §4 */
  desk: {
    halfX: 1.8,
    halfZ: 1.25,
    topY: 0,
    thickness: 0.05,
    floorY: -0.75,
    /**
     * 'lethal' = spec default (§8.6): teeter + fall off the table (M5, `sim/fall.ts`).
     * 'walls'  = bumper containment. No longer the game mode; kept for the unit tests that hold the
     *            containment rules (§8.5) against a desk that cannot kill.
     * 'safe'   = SAFE DESK mode (§7.6, live since M6): containment with the `rescue()` rule — a car that would
     *            leave the desk is pulled back inside, loses 20 % speed and gets 0.4 s of reduced grip.
     */
    edgeMode: 'lethal' as 'walls' | 'lethal' | 'safe',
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
    /** The ceiling a heat can be run at (§14). The setup screen's pace slider scales *from* this down to `paceMin`. */
    topSpeed: 2.0,
    /**
     * The lowest pace the setup screen offers (§12): a fraction of `topSpeed`. The slider runs all the way down to a
     * tenth of the car — 0.20 m/s — which is a walk: every corner on the desk is still drivable (a hairpin at that speed
     * asks for 0.6 rad/s against the car's 4.4), and it is slow enough for a very young or very hesitant player to keep
     * both cars on the road. `tests/pace.test.ts` checks a 10 % heat still laps.
     */
    paceMin: 0.1,
    /** The pace the setup screen opens at (§12): two fifths of the §14 car — 0.80 m/s, the pace a solo player against three bots is comfortable at. The slider still tops out at 100 %: the full car is a drag away. */
    paceDefault: 0.4,
    accel: 3.2,
    brakeForce: 5.0,
    maxReverse: 0.6,
    reverseAccelMul: 0.6,
    drag: 0.55,
    steerRefSpeed: 0.8,
    /**
     * The car's steering ceiling, and the number that decides what a hairpin can be. Holding a turn of radius r at
     * speed v needs a yaw rate of v / r, so the grip-limited speed of the tightest corner on the desk (the 0.34 m
     * hairpins, §7.2) needs 1.49 / 0.34 = 4.4 rad/s. Anything lower and the car physically cannot follow the road
     * through a hairpin: it understeers straight into the desk edge.
     */
    maxYawRate: 4.4,
    yawResponse: 14,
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
    /**
     * What the frame is held on (§5.2).
     * 'centroid' — the average centrepoint of the cars still racing, biased along the pack's travel, then adjusted so the
     *              frame actually holds those cars, never at a framing that leaves the lead car out. This is what the game runs:
     *              the pack sits in the middle of the frame and the car in front of it is always on screen.
     * 'leader'   — the M5 rule, `leader + backBias + lookahead`, kept so the two framings can be raced against
     *              each other (`README > Camera contract`).
     */
    mode: 'centroid' as 'centroid' | 'leader',
    /**
     * Whether the frame is forbidden from hanging off the desk (§5.1). Off is the live setting: the cars, not the desk,
     * decide where the frame sits, and the follow rule never has to fight an edge limit. With it on, the target is pulled
     * back so the frame rectangle stays over the furniture — which is what removed the black band in playtest fix 1, and
     * what held the frame in the middle of a pack too wide to frame in playtest fix 2.
     */
    frameOnDesk: false,
    /** when `frameOnDesk` is on: how much of the frame may still hang past a desk edge. 0 = never */
    deskVoidAllow: 0,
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
    /** how much faster the follow runs while the frame does not hold the lead car, or has drifted this far off the pack centre (§5.2) */
    emptyFrameUrgency: 3,
    /** how far the frame may drift from the pack's centrepoint before the follow is urged back toward it (§5.2), metres */
    centreTolerance: 0.3,
    /**
     * Slack the presented target keeps inside the lead car's hold band (§5.2). The damped follow lags the aim it seeks,
     * and the sim reads the frame one tick behind the cars; the clamp on the presented target carries this much room so
     * neither can ever put the lead car over the frame edge. Metres.
     */
    leadHoldMargin: 0.05,
    /**
     * Visible desk the frame keeps in front of the lead car (§5.2): the lead perk is being **fully** visible with this
     * much road to see into — one car length ahead of its nose, contained inside the frame like the car itself.
     * It is one car length (2 × `desk.carHalfLength`), and it is a lead-hold rule only: the trailer-side
     * out-of-view test (§5.3) stays the deliberate overlap test it has always been. Metres.
     */
    leadForwardBuffer: 0.11,
    leaderHysteresisGap: 0.12,
    leaderHysteresisTime: 0.4,
  },

  /** Race structure: laps, checkpoints, time cap, countdown (§7.1, §6.2, §2). */
  race: {
    /** 1 / 4 / 8 on the setup screen (live since M6); 4 is the default heat (§14) */
    laps: 4,
    /** beyond this, live cars are scored `DNF (time)` (§6.2) */
    timeCap: 120,
    /** checkpoint gates evenly spaced around the loop; a lap needs all of them plus the finish line (§7.1) */
    checkpoints: 4,
    /**
     * Half the width a gate line wants from the centreline, clamped to the desk (§7.1). Wide on purpose: the outside
     * of a corner is ~0.5 m off the centreline and that is the *fast* line, so a narrow gate would punish driving it
     * well. At 0.45 the gate reaches the desk edge on the outside of a corner, and the only way to skip a checkpoint
     * is to cut across the interior of the desk.
     */
    gateHalfSpan: 0.45,
    /** how long MISSED GATE / WRONG WAY stays on screen (§12) */
    flashTime: 1.2,
    /** §2: the grid countdown 3…2…1…GO. The sim does not step, so throttle is ignored, until GO. Seconds. */
    countdownTime: 3,
    /** how long GO stays on screen after the count; the race starts under it (§2) */
    goFlash: 0.7,
  },

  /** Stationery physics (§8.3–§8.5). M4 props are static; rollers and seesaws arrive in M5 (§8.7). */
  props: {
    /** a car this far above a prop's top face is over it rather than into it (§8.4) */
    clearance: 0.05,
    /** a grounded car that runs off a ledge taller than this falls instead of snapping down (§8.3) */
    stepDownHeight: 0.03,
    /** §8.4: below this speed a ramp lip is driven down, not launched off */
    launchThreshold: 1.1,
    /** vertical speed gained at the lip, as a multiple of `speed * sin(slope)` */
    launchGain: 1.3,
    gravity: 6.5,
    /** landing faster than this bounces the car back off the desk */
    landingBounceSpeed: 1.2,
    landingBounce: 0.3,
    /** grip penalty after a landing, and how long it lasts (§8.3) */
    landingGripMul: 0.6,
    landingGripTime: 0.5,
    /** traction and steering authority while airborne: enough to save a jump, not enough to steer in the air */
    airTraction: 0.15,
    airSteering: 0.3,
    /** how much of its speed a car keeps when it clips a rail rather than hits a wall (§7.4) */
    railSpeedKeep: 0.94,
    /** how hard clipping a rail kicks the nose away, in rad/s of yaw rate (§7.4) */
    railKick: 1.9,
    /**
     * §8.5/§7.4: above this closing speed (m/s) a rail stops being a thing you clip and becomes a kerb you ride up onto —
     * the car keeps `railSpeedKeep` and gets `railMountLift × closing` of vertical speed, landing on the rail's own top face.
     * 26 mm is low enough that the chute line stays a clip line at normal speeds.
     */
    railMountSpeed: 1.5,
    railMountLift: 0.35,
    /** a car this far below a rail's top face, in metres, counts as standing on it rather than hitting it (§8.5) */
    railMountRide: 0.02,

    /** §8.7 dynamic props. */
    /** a loose pen's speed bleeds at this many m/s² of desk friction */
    rollerFriction: 0.35,
    /** how fast a roller's spin relaxes toward `contact velocity / radius` (1/s) */
    rollerSpinMatch: 6,
    /** how fast a roller's heading drift stops after a glancing hit (1/s) */
    rollerYawDamp: 3,
    /** §8.7: a car hitting a loose pen keeps this fraction of its speed (the spec's "costs the car 10 %") */
    rollerSpeedKeep: 0.9,
    /** how much of a contact's closing speed the pen picks up as linear velocity */
    rollerImpulseGain: 0.55,
    /** and how much becomes spin about the vertical axis, which is what makes a glancing hit look glancing */
    rollerSpinGain: 3.5,
    /**
     * The paper aeroplane and pencil pile: heavier friction than a pen (paper drags), and a gentler fling than a pen gets —
     * these are decorative objects, and a plane flung at the car's own speed ends up off the desk every heat.
     */
    debrisFriction: 6,
    debrisFling: 0.2,
    /** how much of the car's speed turns into upward speed, and the much gentler gravity paper falls at (§8.7) */
    debrisLift: 0.25,
    debrisGravity: 1.6,
    /** how hard a pass twists a plane (the sideways component of the car's velocity), and how fast that tumble drags out */
    debrisFlint: 2.5,
    debrisYawDamp: 4,
    /** the most a flung plane or pile can spin, in rad/s: a plane is not a wheel (§8.7) */
    debrisMaxYaw: 6,
    /** a dynamic prop that left the desk comes back at its authored spot this many seconds later (§8.7) */
    respawnTime: 5,
    /** seesaw ruler: tilt clamp (6°) and the critically damped return time to flat */
    seesawMaxTilt: 0.105,
    seesawReturnTime: 0.4,
    /** how hard a car standing on one end of a seesaw drives that end down */
    seesawCarTorque: 1.6,
  },

  /** Car↔car combat (§8.5): equal-mass impulse resolution plus the shove bonus that makes pushing a tactic. */
  collision: {
    restitutionCar: 0.35,
    /** closing speed above which a contact applies the shove bonus along the hit direction */
    shoveSpeed: 1.2,
    /** momentum multiplier on the *shoved* car's impulse above the threshold */
    shoveMul: 1.6,
    /** contact pairs resolved per step, iterated twice (§8.5) */
    maxPairsPerStep: 4,
  },

  /** Falling off the table (§8.6), live since M5. `SAFE DESK` (§7.6) replaces this path in M6. */
  fall: {
    /** a car that drops this far below the desk surface is eliminated (`FELL OFF TABLE`) */
    eliminateY: -0.3,
    /** at this many support samples (of 6) or fewer the car teeters; 0 means it has lost the desk entirely */
    teeterMaxSupport: 2,
    /** grip multiplier while teetering — enough to fight for the line, not enough to hold it flat out */
    teeterGripMul: 0.5,
    /** angular acceleration while falling: the car tumbles rather than diving straight down */
    tumbleSpin: 3.2,
  },

  /** Catch-up assist for trailing human cars (§5.5). Bots and the leader never receive it. */
  assist: {
    /** gap behind the leader at which the assist starts ramping in */
    gap: 0.55,
    /** additional gap past `gap` at which the assist reaches full strength */
    ramp: 0.9,
    /** the assist switches off once the car is inside this gap (hysteresis band, §5.5) */
    releaseBand: 0.45,
    /** top-speed, throttle and grip multipliers at full assist */
    speedMul: 1.15,
    accelMul: 1.12,
    gripMul: 1.1,
    /** flat assist added while the car is off frame, on top of the gap term */
    offFrameBonus: 0.5,
    /** seconds for the assist to ramp from nothing to full, and full to nothing (§5.5) */
    rampInTime: 0.4,
    rampOutTime: 0.6,
    /**
     * Frame-keeping for auto-demo bots (§9): bots cannot use the human assist (§5.5), so the driver layer eases
     * an off-frame bot toward the camera instead — speeding up when it is behind the camera leader, easing off
     * when it has run ahead of the frame. This is what keeps a hands-off demo race watchable.
     */
    frameKeep: {
      behindMul: 1.12,
      aheadMul: 0.8,
    },
  },

  /**
   * SAFE DESK (§7.6, live since M6): the `rescue()` rule (§8.6) that replaces the fall-off-table elimination.
   * A rescue always costs speed and grip, so a careless driver still loses ground; off-screen elimination is unchanged.
   */
  rescue: {
    /** speed kept after a rescue: 20 % gone (§8.6) */
    speedMul: 0.8,
    /** grip multiplier for `gripTime` seconds after a rescue */
    gripMul: 0.7,
    gripTime: 0.4,
    /** a rescued car is re-projected this far inside the edge it crossed (§8.6) */
    inset: 0.06,
  },

  keyboard: {
    attackTime: 0.12,
    releaseTime: 0.08,
  },

  /** Gamepad reads (§3.2). */
  gamepad: {
    /** left stick X below this reads as zero, so a resting stick or a drift-worn pad idles */
    steerDeadzone: 0.15,
  },

  /**
   * Bots (§9), live since M6: one "Standard" difficulty, entirely in the driver layer — they only ever scale
   * their own pace *target*, never sim dynamics, so a bot can never become unbeatable.
   */
  bots: {
    /**
     * The bot driver's blocked-aim rule (`driverAssist`): the aim point a bot chases is moved off any `solid` or `rail`
     * prop it would otherwise drive straight into, but only when that prop is within this many metres of the car
     * (`aimClearProx`) and the car is below `aimClearSpeed`. The pin the rule exists for is a walking-pace event — the M7
     * tuning pass found the low-pace dials pin cars against the pen rails at ~0.2 m/s — while a full-pace heat's normal line
     * passes within centimetres of the same rails at 3 m/s, where the contact is a deflection the car carries through
     * (`props.railSpeedKeep`, §8.5) and rerouting the line only costs the bot time it then spends falling out of frame.
     * `aimClearScaled` reads `aimClearSpeed` as a fraction of the heat's ceiling instead of an absolute m/s (§12).
     * 0 disables the corresponding test.
     */
    aimClearProx: 0.45,
    aimClearSpeed: 0.6,
    aimClearScaled: false,
    /** base pace as a fraction of the corner-speed limit; ~15 s laps at this desk (§9) */
    paceScale: 0.92,
    /** seeded ±racing-line offset from the centreline, metres */
    lineOffset: 0.05,
    /** seeded ±pace noise, as a fraction */
    speedNoise: 0.03,
    /** a rival this close to the bot's planned path (centre-to-centre, metres) forces a pass around it */
    avoidGap: 0.16,
    /** how far ahead a bot looks for a rival to avoid, metres */
    avoidRange: 0.45,
    /** metres: a rival this close and slower makes the bot respect the gap rather than ram it */
    gapRespect: 0.25,
    /** a rival closing this fast from this far behind makes the bot ease off (the shove guard, §9) */
    shoveWatch: 0.3,
    shoveClosing: 0.25,
    /** 0..1 (§14): the seeded dice for "this bot presses rivals' flanks in corners"; never drives into an open edge */
    aggression: 0.35,
    /** corner curvature (m⁻¹) above which the aggression flank bias applies */
    cornerCurvature: 1.5,
    /** braking instead of ramming: closing this fast (m/s) on a blocking rival within `gapRespect` forces a brake */
    ramBrakeClosing: 0.3,
    /** stuck recovery (§9): grounded and this long under 0.15 m/s, and the bot backs out rather than grinding */
    stuckTime: 0.9,
    /** …and this long when the car is already off frame: the anti-camera exception cannot work on a parked bot (§9) */
    offFrameStuckTime: 0.4,
    /** how long the reverse manoeuvre lasts (s); after it the bot drives normally again */
    reverseTime: 0.55,
  },

  /** Out-of-view rule (§5.4). The timer warns in M4 and eliminates in M5. */
  visibility: {
    grace: 3.0,
    drain: 1.0,
    recover: 2.0,
    warnAt: 0.15,
    pauseOnEvent: 0.3,
    frameMargin: 0.02,
  },

  /**
   * Audio (§11, live since M7): a small WebAudio set, all synthesised — no asset pipeline. Everything `src/audio/audio.ts`
   * reads lives here. The master volume and mute are the setup screen's (§12); the AudioContext itself can only open on a
   * user gesture, so the engine wakes on the first click or keypress.
   */
  audio: {
    /** master gain the setup screen's volume slider drives (§12) */
    masterVolume: 0.7,
    /** engine oscillator pitch: Hz at a standstill … Hz added at `car.topSpeed` (§11) */
    engineIdleHz: 55,
    engineHzAtTopSpeed: 190,
    /** engine loudness at full speed, as a fraction of the master (§11) */
    engineGain: 0.055,
    /** slide noise loudness at a full slide (§8.3), as a fraction of the master (§11) */
    slideGain: 0.12,
    /** out-of-view warning cadence (§5.4): seconds between beeps at the warn threshold … at a full drain */
    warnIntervalFrom: 0.55,
    warnIntervalTo: 0.16,
  },

  players: {
    /** P1 red, P2 blue, P3 green, P4 yellow (§3.1) */
    colours: [0xe0413a, 0x2f7fd6, 0x2fa85f, 0xe8c33b],
  },
} as const;
