/**
 * Throwaway diagnostic: drive one car around the circuit with the auto-demo driver and print what happens.
 *
 *   npm run lab -- tools/debug-drive.ts            bare desk
 *   npm run lab -- tools/debug-drive.ts --props    classroom table
 */
import { CFG } from '../src/config.ts';
import { followTrackIntent } from '../src/sim/driverAssist.ts';
import { DESK_PROPS, insideProp } from '../src/sim/props.ts';
import { createSim, stepSim } from '../src/sim/state.ts';
import { baselineFrame } from '../src/sim/visibility.ts';

const DT = CFG.physics.dt;
const WITH_PROPS = process.argv.includes('--props');
const sim = createSim(1, 1, WITH_PROPS ? DESK_PROPS : []);
const car = sim.cars[0]!;

function nearestProp(): string {
  let best = 'none';
  let bestGap = Infinity;
  for (const prop of sim.props) {
    const dx = car.pos.x - prop.pos[0];
    const dz = car.pos.z - prop.pos[1];
    const gap = Math.hypot(dx, dz);
    if (gap < bestGap) {
      bestGap = gap;
      best = `${prop.id} (${prop.kind}) ${insideProp(prop, car.pos.x, car.pos.z) ? 'INSIDE' : `${gap.toFixed(2)} m`}`;
    }
  }
  return best;
}

let hits = 0;
let wasTeetering = false;
for (let step = 0; step < Math.round(20 / DT); step++) {
  const time = step * DT;
  const intent = followTrackIntent(car, sim.track, { speedScale: 1 });
  stepSim(sim, new Map([[car.id, intent]]), DT, baselineFrame(car.pos.x, car.pos.z));

  if (sim.propHits > hits) {
    hits = sim.propHits;
    console.info(
      `  PROP HIT t=${time.toFixed(2)} x=${car.pos.x.toFixed(2)} z=${car.pos.z.toFixed(2)} v=${car.speed.toFixed(2)} near ${nearestProp()}`,
    );
  }
  if (car.teetering && !wasTeetering) {
    console.info(`  TEETERING t=${time.toFixed(2)} x=${car.pos.x.toFixed(2)} z=${car.pos.z.toFixed(2)}`);
    wasTeetering = true;
  } else if (!car.teetering) {
    wasTeetering = false;
  }
  if (car.state !== 'live') {
    console.info(`  ELIMINATED t=${time.toFixed(2)} reason=${car.outReason ?? '?'} y=${car.y.toFixed(2)}`);
    break;
  }
  if (step % 60 === 0) {
    console.info(
      `t=${time.toFixed(1)} s=${car.trackS.toFixed(2)} x=${car.pos.x.toFixed(2)} z=${car.pos.z.toFixed(2)} h=${((car.heading * 180) / Math.PI).toFixed(0)} v=${car.speed.toFixed(2)} laps=${car.laps} nextGate=${car.nextGate} clean=${car.lapClean} stand=${car.surfaceId ?? 'desk'} ${car.grounded ? '' : 'AIR'} hits=${sim.propHits} jumps=${sim.airJumps}`,
    );
  }
}
