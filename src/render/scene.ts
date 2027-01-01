import * as THREE from 'three';
import { createDeskVisual, type DeskVisual } from './deskMesh';
import { createKerbVisual, type KerbVisual } from './kerbMesh';
import { createPropsVisual, type PropsVisual } from './propMesh';
import { createTrackVisual, type TrackVisual } from './trackMesh';
import type { PropDef } from '../sim/props';
import type { Track } from '../sim/track';

export interface World {
  scene: THREE.Scene;
  desk: DeskVisual;
  circuit: TrackVisual;
  kerbs: KerbVisual;
  props: PropsVisual;
}

/** Scene assembly: lighting + the desk diorama (§10). */
export function createWorld(track: Track, props: PropDef[]): World {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1116);

  const hemi = new THREE.HemisphereLight(0xfff3e0, 0x2b3542, 1.05);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 0.85);
  key.position.set(-1.2, 3.4, 1.8);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xbcd2ff, 0.25);
  fill.position.set(2.2, 1.6, -1.4);
  scene.add(fill);

  const desk = createDeskVisual();
  scene.add(desk.group);

  const circuit = createTrackVisual(track);
  scene.add(circuit.group);

  const kerbs = createKerbVisual(track, props);
  scene.add(kerbs.group);

  const propsVisual = createPropsVisual(props);
  scene.add(propsVisual.group);

  return { scene, desk, circuit, kerbs, props: propsVisual };
}
