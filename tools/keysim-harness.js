/**
 * Keyboard autopilot harness (dev builds only).
 *
 * Steers one car with synthetic keydown/keyup events — the exact path a player's fingers take through
 * `KeyboardHalf.poll` — and records lap, checkpoint, and gap state while it drives. It exists because the bot path
 * (`?autodemo=1`) uses `followTrackIntent`, not the keyboard: without this, nothing checks that a car driven on a
 * normal line by hand can actually clear the checkpoint gates it is supposed to pass through.
 *
 * Load it in the page console, or from a browser-automation script:
 *   await fetch('/tools/keysim-harness.js').then((r) => r.text()).then((src) => eval(src));
 *   keysim.start({ car: 1, seconds: 40 });   // then poll keysim.read() / keysim.stop()
 *
 * Needs the dev-only `window.__desk` handle that src/main.ts exposes.
 */
(() => {
  const KEY_MAPS = [
    { throttle: 'KeyW', brake: 'KeyS', left: 'KeyA', right: 'KeyD' },
    { throttle: 'ArrowUp', brake: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' },
  ];

  const press = (code, down) =>
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));

  /** Heading of a world direction, matching the sim convention: forward = (sin h, -cos h). */
  const headingOf = (dx, dz) => Math.atan2(dx, -dz);
  const wrap = (angle) => {
    let a = angle;
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  };

  let timer = 0;
  let carIndex = 0;
  const held = new Set();

  const setKeys = (map, want) => {
    for (const action of ['throttle', 'brake', 'left', 'right']) {
      const code = map[action];
      const on = want.has(action);
      if (on === held.has(code)) continue;
      if (on) held.add(code);
      else held.delete(code);
      press(code, on);
    }
  };

  window.keysim = {
    /** Drives `car` for `seconds` with pure-pursuit steering along the taped centreline. */
    start({ car = 0, seconds = 30, lookBase = 0.22, lookSpeed = 0.16 } = {}) {
      const desk = window.__desk;
      if (!desk) throw new Error('window.__desk is missing: run on a dev build');
      carIndex = car;
      log = [];
      const map = KEY_MAPS[car];
      const hold = new Set();

      const drive = () => {
        const sim = desk.sim;
        const track = sim.track;
        const carState = sim.cars[carIndex];
        if (!carState) return;

        // aim at a point down the racing line: further ahead the faster the car is going
        const look = Math.max(1, Math.round((lookBase + carState.speed * lookSpeed) / track.spacing));
        let aimIndex = carState.trackIndex;
        for (let step = 0; step < look; step++) aimIndex = (aimIndex + 1) % track.samples.length;
        const aim = track.samples[aimIndex];

        const error = wrap(headingOf(aim.x - carState.pos.x, aim.z - carState.pos.z) - carState.heading);
        const sharp = Math.abs(error) > 0.55;
        hold.clear();
        if (!sharp) hold.add('throttle');
        if (sharp) hold.add('brake');
        if (error > 0.12) hold.add('right');
        else if (error < -0.12) hold.add('left');
        setKeys(map, hold);

        const gates = track.gates.length - 1;
        log.push({
          t: +sim.time.toFixed(2),
          lap: `${carState.laps + 1}/${sim.lapTarget}`,
          gates: `${carState.nextGate}/${gates}`,
          clean: carState.lapClean,
          speed: +carState.speed.toFixed(2),
          s: +(carState.progress - Math.floor(carState.progress / track.length) * track.length).toFixed(2),
          pos: `${carState.pos.x.toFixed(2)},${carState.pos.z.toFixed(2)}`,
          state: carState.state,
        });
      };

      drive();
      timer = window.setInterval(drive, 50);
      window.setTimeout(() => window.keysim.stop(), seconds * 1000);
      return { car, seconds, gates: desk.sim.track.gates.length - 1 };
    },

    read() {
      const sim = window.__desk?.sim;
      const car = sim?.cars[carIndex];
      const leader = sim?.cars.slice().sort((a, b) => b.progress - a.progress)[0];
      return {
        frames: log.length,
        last: log.at(-1) ?? null,
        laps: car?.laps ?? 0,
        gatesCleared: car?.nextGate ?? 0,
        progress: car ? +car.progress.toFixed(2) : 0,
        gapMetres: car && leader ? +(leader.progress - car.progress).toFixed(2) : 0,
        raceOver: sim?.raceOver ?? false,
        timeline: log.filter((_, i) => i % 6 === 0),
      };
    },

    stop() {
      window.clearInterval(timer);
      timer = 0;
      for (const code of [...held]) press(code, false);
      held.clear();
      return this.read();
    },
  };
})();
