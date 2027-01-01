import * as THREE from 'three';
import { CFG } from '../config';

/** Procedural wood grain for the desk top (§10). No image assets in this project. */
export function makeWoodTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = Math.round((w * CFG.desk.halfZ) / CFG.desk.halfX);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  ctx.fillStyle = '#c8a06a';
  ctx.fillRect(0, 0, w, h);

  // grain: long horizontal strokes with a slow wobble
  for (let i = 0; i < 260; i++) {
    const y = Math.random() * h;
    const amp = 2 + Math.random() * 8;
    const phase = Math.random() * Math.PI * 2;
    const light = Math.random() > 0.5;
    ctx.strokeStyle = light ? 'rgba(226,196,150,0.20)' : 'rgba(120,84,44,0.20)';
    ctx.lineWidth = 0.6 + Math.random() * 2.4;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const yy = y + Math.sin(x / 90 + phase) * amp;
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }

  // knots
  for (let i = 0; i < 7; i++) {
    const cx = Math.random() * w;
    const cy = Math.random() * h;
    for (let r = 2; r < 26; r += 4) {
      ctx.strokeStyle = `rgba(105,70,35,${0.16 - r / 200})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 1.6, r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // speckle
  for (let i = 0; i < 2200; i++) {
    ctx.fillStyle = `rgba(90,60,30,${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Diagonal hazard stripe painted along the desk edges (§10). */
export function makeHazardTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  ctx.fillStyle = '#2b2f35';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#d9583f';
  ctx.lineWidth = 16;
  for (let i = -size; i < size * 2; i += 44) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Flat checker band for the start/finish line, painted in the same flat style as everything else (§10). */
export function makeFinishLineTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  const columns = 4;
  const rows = 2;
  for (let cx = 0; cx < columns; cx++) {
    for (let cy = 0; cy < rows; cy++) {
      ctx.fillStyle = (cx + cy) % 2 === 0 ? '#f4f1e8' : '#22272e';
      ctx.fillRect((cx * w) / columns, (cy * h) / rows, w / columns, h / rows);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Ruled notebook paper, for notebook roads and ramp faces (§10). Lines run along the page's length. */
export function makeRuledPaperTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  ctx.fillStyle = '#f6f1e2';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(96,140,196,0.55)';
  ctx.lineWidth = 2;
  for (let x = 26; x < size; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  // the red margin rule on one side, which is what makes it read as exercise-book paper
  ctx.strokeStyle = 'rgba(206,84,68,0.75)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(12, 0);
  ctx.lineTo(12, size);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A wooden ruler's face: metric ticks along the length, every tenth one longer (§10). */
export function makeRulerTickTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  ctx.fillStyle = '#e0bd76';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < size / 16; i++) {
    const y = i * 16;
    const major = i % 10 === 0;
    ctx.strokeStyle = major ? 'rgba(74,52,24,0.9)' : 'rgba(90,66,34,0.6)';
    ctx.lineWidth = major ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(major ? size * 0.3 : size * 0.16, y);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Soft blob used for the fake contact shadow under cars and props (§10). */
export function makeBlobShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  // many stops rather than three: a stretched three-stop gradient bands into visible concentric rings at race zoom,
  // which reads as a stain pattern rather than as a shadow
  const g = ctx.createRadialGradient(size / 2, size / 2, 3, size / 2, size / 2, size / 2);
  const falloff = (t: number): number => Math.pow(1 - t, 1.8);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    g.addColorStop(t, `rgba(0,0,0,${(0.55 * falloff(t)).toFixed(3)})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // dither the falloff so the remaining steps break up into grain instead of rings
  const pixels = ctx.getImageData(0, 0, size, size);
  for (let i = 3; i < pixels.data.length; i += 4) {
    const alpha = pixels.data[i] ?? 0;
    if (alpha === 0) continue;
    pixels.data[i] = Math.max(0, Math.min(255, alpha + Math.round((Math.random() - 0.5) * 14)));
  }
  ctx.putImageData(pixels, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * A rubber scuff left on the desk by a sliding car (§10 feedback). Drawn as a smear rather than a blot: the marks
 * have to read as something the car dragged along its path, not as something spilled there.
 */
export function makeScrubTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 72;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(38,32,26,0.62)');
  g.addColorStop(0.45, 'rgba(38,32,26,0.34)');
  g.addColorStop(1, 'rgba(38,32,26,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w / 2, h / 2.4, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(28,24,20,0.4)';
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = 1 + (i % 3);
    const y = h * 0.25 + (i / 7) * h * 0.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.2 + i * 4, y);
    ctx.lineTo(w * 0.8 - i * 3, y + 2);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The flat chip that floats above a car: its livery colour with the position number on it (§10 identification).
 * Cache these, one per (colour, number): they are regenerated whenever the standings change.
 */
export function makePositionChipTexture(colour: number, position: number): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  const hex = `#${colour.toString(16).padStart(6, '0')}`;
  const inset = 10;
  const radius = 16;
  ctx.beginPath();
  ctx.roundRect(inset, inset, size - inset * 2, size - inset * 2, radius);
  ctx.fillStyle = hex;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#161b22';
  ctx.stroke();

  ctx.font = `700 ${size * 0.58}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(10,12,16,0.55)';
  ctx.fillText(String(position), size / 2 + 2, size / 2 + 4);
  ctx.fillStyle = '#f7f4ea';
  ctx.fillText(String(position), size / 2, size / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The off-frame arrow (§5.4). A notched chevron pointing up-screen at rotation 0, tinted to the car's livery by the
 * sprite material, so the marker reads as *that car is over there* rather than as generic UI.
 */
export function makeOffscreenArrowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  // a dark badge behind the chevron: without it the arrow looks like paint on the desk, in the same red and white as the kerbs
  ctx.beginPath();
  ctx.roundRect(size * 0.12, size * 0.06, size * 0.76, size * 0.76, size * 0.14);
  ctx.fillStyle = 'rgba(16,20,26,0.62)';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.14);
  ctx.lineTo(size * 0.84, size * 0.64);
  ctx.lineTo(size * 0.64, size * 0.64);
  ctx.lineTo(size * 0.5, size * 0.44);
  ctx.lineTo(size * 0.36, size * 0.64);
  ctx.lineTo(size * 0.16, size * 0.64);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#f7f4ea';
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Spilled ink (§7.3, §8.3) as a soft blob rather than a drawn outline: overlapping radial gradients, so the puddle has a
 * feathered edge with no silhouette to mistake for a solid object. Drawn once, reused by every ink prop on the desk.
 */
export function makeInkTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  const blob = (u: number, v: number, r: number, rgb: string, alpha: number): void => {
    const cx = u * size;
    const cy = v * size;
    const radius = r * size;
    // stepped like the contact shadow: a four-stop gradient stretched over half a metre bands into rings
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const a = alpha * Math.pow(1 - t, t < 0.55 ? 1.1 : 2.7);
      g.addColorStop(t, `rgba(${rgb},${a.toFixed(3)})`);
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  // the mass, then the branches: everything fades out, so no edge of the spill is a line
  blob(0.5, 0.5, 0.42, '24,32,58', 0.62);
  blob(0.4, 0.56, 0.28, '24,32,58', 0.52);
  blob(0.63, 0.44, 0.25, '24,32,58', 0.5);
  blob(0.52, 0.68, 0.2, '24,32,58', 0.44);
  blob(0.34, 0.38, 0.17, '24,32,58', 0.4);
  blob(0.68, 0.66, 0.15, '24,32,58', 0.38);
  blob(0.5, 0.5, 0.5, '56,66,96', 0.2); // the soak fading into bare wood

  // droplets outside the puddle, and a wet sheen where the ink is still thick
  blob(0.14, 0.3, 0.06, '24,32,58', 0.5);
  blob(0.86, 0.72, 0.05, '24,32,58', 0.46);
  blob(0.2, 0.84, 0.04, '24,32,58', 0.42);
  blob(0.82, 0.16, 0.035, '24,32,58', 0.4);
  blob(0.44, 0.44, 0.14, '159,178,208', 0.22);

  const pixels = ctx.getImageData(0, 0, size, size);
  for (let i = 3; i < pixels.data.length; i += 4) {
    const a = pixels.data[i] ?? 0;
    if (a === 0) continue;
    pixels.data[i] = Math.max(0, Math.min(255, a + Math.round((Math.random() - 0.5) * 12)));
  }
  ctx.putImageData(pixels, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Wear on stationery (§10): the rubbed mark an object leaves where it has been shoved about on the desk, drawn as a drag
 * arc with a few specks rather than as a shadow, so a prop looks handled rather than dirty.
 */export function makeWearTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  ctx.strokeStyle = 'rgba(96,76,54,0.34)';
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.36, Math.PI * 0.15, Math.PI * 1.05);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(70,56,40,0.22)';
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * 0.2 + (i / 9) * Math.PI * 0.85;
    ctx.lineWidth = 1 + (i % 3);
    ctx.beginPath();
    ctx.moveTo(size / 2 + Math.cos(a) * size * 0.28, size / 2 + Math.sin(a) * size * 0.28);
    ctx.lineTo(size / 2 + Math.cos(a) * size * 0.48, size / 2 + Math.sin(a) * size * 0.48);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(70,56,40,0.28)';
  for (let i = 0; i < 40; i++) {
    const a = Math.PI * 0.1 + (i / 40) * Math.PI * 1.05;
    const r = size * (0.3 + ((i * 7) % 11) / 30);
    const dot = 1 + ((i * 5) % 3);
    ctx.fillRect(size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r, dot, dot);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * An impact spark (§10 feedback, M7): a hot dot with a short streak, bright white-yellow so the sprite material can
 * tint it and an additive pass can make it glow over the desk. Reads as *something just hit* rather than as a puff of dust.
 */
export function makeSparkTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    g.addColorStop(t, `rgba(255,255,255,${(Math.pow(1 - t, 2.2)).toFixed(3)})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // the streak: a thin bright line through the core, so a spark reads as thrown debris, not as a glow
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(size * 0.18, size * 0.5);
  ctx.lineTo(size * 0.82, size * 0.5);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The "out" ghost (§10 feedback, M7): a soft car-silhouette blob, painted white so the material can tint it to the
 * car's livery. The fading trail an eliminated car leaves is built from these laid along its last metres.
 */
export function makeGhostTexture(): THREE.CanvasTexture {
  const w = 96;
  const h = 152; // the car aspect: 0.11 × 0.07 with a little room
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  // a rounded car footprint with a feathered edge — silhouette only, no wheels, so it reads as a memory of the car
  const car = ctx.createLinearGradient(0, 0, 0, h);
  car.addColorStop(0, 'rgba(255,255,255,0.55)');
  car.addColorStop(1, 'rgba(255,255,255,0.55)');
  ctx.fillStyle = car;
  ctx.beginPath();
  ctx.roundRect(w * 0.22, h * 0.12, w * 0.56, h * 0.76, w * 0.2);
  ctx.fill();

  // feather the silhouette outward so the ghost has no hard outline
  const feather = ctx.createRadialGradient(w / 2, h / 2, w * 0.3, w / 2, h / 2, w * 0.95);
  feather.addColorStop(0, 'rgba(0,0,0,0)');
  feather.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = feather;
  ctx.fillRect(0, 0, w, h);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Per-car livery decals (§10, M7): four patterns — stripe, dots, chequer, number — painted white on nothing so the
 * decal plane can sit over any livery. The variant is the car's slot, so P1 stripes, P2 dots, P3 chequer, P4 carries its number.
 * The plane's length axis is u, the width axis v (see `carMesh.ts`).
 */
export function makeLiveryTexture(variant: number): THREE.CanvasTexture {
  const w = 128; // along the car
  const h = 96; // across the car
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.fillStyle = '#ffffff';

  if (variant === 0) {
    // a racing stripe down the full length, broken by nothing
    ctx.fillRect(w * 0.06, h * 0.4, w * 0.88, h * 0.2);
  } else if (variant === 1) {
    // three dots in a row along the centreline
    for (const u of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.arc(w * u, h / 2, h * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (variant === 2) {
    // a chequer band
    const cell = h * 0.2;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 2; j++) {
        if ((i + j) % 2 !== 0) continue;
        ctx.fillRect(w * 0.2 + i * cell, h * 0.3 + j * cell, cell, cell);
      }
    }
  } else {
    // the number livery: the slot digit, big
    ctx.font = `700 ${h * 0.7}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(variant + 1), w / 2, h / 2 + 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // the plane mounts with its v axis along the car's length, so the pattern rotates into line with it
  texture.rotation = Math.PI / 2;
  return texture;
}

/**
 * The catch-up assist slipstream (§5.5): a faint streak drawn behind an assisted car so the boost is visible
 * in the world, not just on the HUD. Painted in white with an alpha falloff (broad and solid at the car's
 * tail, thinning away behind it) so the material can tint it to the car's livery — a black RGB map would
 * multiply the colour out, which is fine for blob shadows and useless here.
 */
export function makeSlipstreamTexture(): THREE.CanvasTexture {
  const w = 96;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  // the near-car end is the top edge of this canvas; `carMesh` mounts it so the top sits at the car's tail
  const g = ctx.createLinearGradient(0, 0, 0, h);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    g.addColorStop(t, `rgba(255,255,255,${(Math.pow(1 - t, 1.6) * 0.7).toFixed(3)})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // feather the sides: a tapering stream, not a painted plank
  const side = ctx.createLinearGradient(0, 0, w, 0);
  side.addColorStop(0, 'rgba(0,0,0,1)');
  side.addColorStop(0.5, 'rgba(0,0,0,0)');
  side.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = side;
  ctx.fillRect(0, 0, w, h);

  // dither so the stepped falloff breaks into grain instead of bands (same lesson as the ink puddle)
  const pixels = ctx.getImageData(0, 0, w, h);
  for (let i = 3; i < pixels.data.length; i += 4) {
    const a = pixels.data[i] ?? 0;
    if (a === 0) continue;
    pixels.data[i] = Math.max(0, Math.min(255, a + Math.round((Math.random() - 0.5) * 16)));
  }
  ctx.putImageData(pixels, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
