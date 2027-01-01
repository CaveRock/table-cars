import * as THREE from 'three';
import { CFG } from '../config';
import { trackCurvatureAt } from '../sim/track';
import { insideProp } from '../sim/props';
import type { PropDef } from '../sim/props';
import type { Track, TrackSample } from '../sim/track';

/**
 * Chevron kerbs on the outside of the sharpest corners (§10).
 *
 * The hairpins are the lap's real hazard, and from the fixed 3/4 view a 0.34 m arc reads as a vague bend. Red and white
 * chevrons laid in the runoff outside them say *this is where going too fast ends*, and they point the way the car has to
 * go round the corner, which is the same job the taped lane does on the straights.
 *
 * Purely decorative: nothing here is driveable geometry, and a chevron that would land inside a prop or over the desk
 * edge is skipped rather than drawn there.
 */
const CURVATURE_MIN = 2.0;
/** the kerb band, measured out from the centreline: clear of the taped lane edge, short of the desk edge */
const KERB_INNER = 0.24;
const KERB_OUTER = 0.345;
/** no part of a chevron may fall this close to any lane centreline: kerbs are runoff decoration */
const LANE_KEEP = 0.235;
const CHEVRON_SPACING = 0.1;
const CHEVRON_DEPTH = 0.1;
const NOTCH = 0.04;
const KERB_Y = 0.0045;
/** how far inside the desk a whole chevron has to sit */
const EDGE_MARGIN = 0.02;

export interface KerbVisual {
  group: THREE.Group;
}

/**
 * Centre of the circle through three samples. Read off the geometry rather than the heading convention, because which
 * side of a corner is the runoff is a question about the arc, not about the sign of a yaw rate.
 */
function arcCentre(a: TrackSample, b: TrackSample, c: TrackSample): { x: number; z: number } | null {
  const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
  if (Math.abs(d) < 1e-9) return null;
  const aa = a.x * a.x + a.z * a.z;
  const bb = b.x * b.x + b.z * b.z;
  const cc = c.x * c.x + c.z * c.z;
  return {
    x: (aa * (b.z - c.z) + bb * (c.z - a.z) + cc * (a.z - b.z)) / d,
    z: (aa * (c.x - b.x) + bb * (a.x - c.x) + cc * (b.x - a.x)) / d,
  };
}

export function createKerbVisual(track: Track, props: PropDef[]): KerbVisual {
  const group = new THREE.Group();
  const red: number[] = [];
  const white: number[] = [];

  const samples = track.samples;
  const n = samples.length;
  const onDesk = (x: number, z: number): boolean =>
    Math.abs(x) <= CFG.desk.halfX - EDGE_MARGIN && Math.abs(z) <= CFG.desk.halfZ - EDGE_MARGIN;
  const blocked = (x: number, z: number): boolean => props.some((prop) => insideProp(prop, x, z));

  let since = 0;
  let laid = 0;

  for (let i = 0; i < n; i++) {
    const a = samples[i]!;
    const b = samples[(i + 1) % n]!;
    const curvature = trackCurvatureAt(track, i);

    // the spacing counter restarts off a corner so the kerbing begins at the entry rather than part-way in
    if (curvature < CURVATURE_MIN) {
      since = 0;
      continue;
    }
    since += Math.max(1e-4, Math.abs(track.wrapDelta(b.s - a.s)));
    if (since < CHEVRON_SPACING) continue;
    since = 0;

    const centre = arcCentre(samples[(i - 5 + n) % n]!, a, samples[(i + 5) % n]!);
    if (!centre) continue;
    const outwardX = a.x - centre.x;
    const outwardZ = a.z - centre.z;
    const span = Math.hypot(outwardX, outwardZ);
    if (span < 1e-6) continue;
    const sideX = outwardX / span;
    const sideZ = outwardZ / span;

    const tangentX = Math.sin(a.heading);
    const tangentZ = -Math.cos(a.heading);
    const mid = (KERB_INNER + KERB_OUTER) / 2;

    // an arrow seen from above: tip forward along the racing direction, tail notched back toward the road
    const tipX = a.x + tangentX * CHEVRON_DEPTH / 2 + sideX * mid;
    const tipZ = a.z + tangentZ * CHEVRON_DEPTH / 2 + sideZ * mid;
    const backX = a.x - tangentX * CHEVRON_DEPTH / 2;
    const backZ = a.z - tangentZ * CHEVRON_DEPTH / 2;
    const corners: [number, number][] = [
      [tipX, tipZ],
      [backX + sideX * KERB_OUTER, backZ + sideZ * KERB_OUTER],
      [a.x - tangentX * (CHEVRON_DEPTH / 2 - NOTCH) + sideX * mid, a.z - tangentZ * (CHEVRON_DEPTH / 2 - NOTCH) + sideZ * mid],
      [backX + sideX * KERB_INNER, backZ + sideZ * KERB_INNER],
    ];

    // kerbing is runoff decoration: a chevron that would overlap a lane, including the one it kerbs beside, is skipped
    const clearOfLanes = (x: number, z: number): boolean => {
      for (const sample of samples) if (Math.hypot(x - sample.x, z - sample.z) < LANE_KEEP) return false;
      return true;
    };
    if (corners.some(([x, z]) => blocked(x, z) || !onDesk(x, z) || !clearOfLanes(x, z))) continue;

    const out = laid % 2 === 0 ? red : white;
    laid++;
    // the tip vertex fans the arrow's four sides: tip, outer corner, notch, inner corner
    const tip = corners[0]!;
    const fan = (from: [number, number], to: [number, number]): void => {
      out.push(tip[0], KERB_Y, tip[1], from[0], KERB_Y, from[1], to[0], KERB_Y, to[1]);
    };
    fan(corners[1]!, corners[2]!);
    fan(corners[2]!, corners[3]!);
  }

  const build = (positions: number[], colour: number): void => {
    if (positions.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    group.add(
      new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
      ),
    );
  };

  build(red, 0xd9583f);
  build(white, 0xf4efe2);
  return { group };
}
