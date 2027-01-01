import * as THREE from 'three';
import { applyCamera, computeFrame, type Frame } from './cameraRig';

export interface Stage {
  renderer: THREE.WebGLRenderer;
  camera: THREE.OrthographicCamera;
  /** always the current frame, never the one captured at boot */
  readonly frame: Frame;
  /** Applies the frame contract for the new size and returns the resulting frame (§5.1). */
  resize: (cssWidth: number, cssHeight: number) => Frame;
}

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x0d1116, 1);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  let frame = computeFrame(16 / 9);

  const resize = (cssWidth: number, cssHeight: number): Frame => {
    const width = Math.max(1, cssWidth);
    const height = Math.max(1, cssHeight);
    frame = computeFrame(width / height);
    applyCamera(camera, frame, { x: 0, z: 0 });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // updateStyle must stay on: with the CSS size left unset the canvas displays at its *buffer* size
    // (window × devicePixelRatio), so on a 1.5× display the frame is 1.5× the window and the layout crops it — the viewport
    // then shows the frame's left edge (void beside the desk) with the right side cut off, which reads as "the camera is off centre".
    renderer.setSize(width, height);
    return frame;
  };

  return {
    renderer,
    camera,
    get frame() {
      return frame;
    },
    resize,
  };
}
