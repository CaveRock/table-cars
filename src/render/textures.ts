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

/** Soft blob used for the fake contact shadow under cars and props (§10). */
export function makeBlobShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
