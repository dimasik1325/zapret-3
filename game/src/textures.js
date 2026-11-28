// Procedural canvas textures — asphalt, concrete, metal, blood, sprites.
import * as THREE from 'three';

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

function addNoise(ctx, size, alpha, dark = true) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 255 * alpha;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function cracks(ctx, size, count, color, width) {
  ctx.strokeStyle = color;
  for (let i = 0; i < count; i++) {
    ctx.lineWidth = width * (0.5 + Math.random());
    ctx.beginPath();
    let x = Math.random() * size, y = Math.random() * size;
    ctx.moveTo(x, y);
    const steps = 3 + (Math.random() * 5) | 0;
    for (let s = 0; s < steps; s++) {
      x += (Math.random() - 0.5) * 90;
      y += (Math.random() - 0.5) * 90;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function toTexture(c, repeat = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function asphaltTexture(repeat = 14) {
  const [c, ctx] = canvas(512);
  ctx.fillStyle = '#181a1e';
  ctx.fillRect(0, 0, 512, 512);
  // patches
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(${20 + Math.random() * 25 | 0},${22 + Math.random() * 22 | 0},${26 + Math.random() * 22 | 0},0.5)`;
    ctx.beginPath();
    ctx.ellipse(Math.random() * 512, Math.random() * 512, 20 + Math.random() * 70, 15 + Math.random() * 55, Math.random() * 3, 0, 7);
    ctx.fill();
  }
  cracks(ctx, 512, 16, 'rgba(8,9,11,0.85)', 1.6);
  cracks(ctx, 512, 8, 'rgba(70,74,80,0.25)', 1);
  // road stripe hint
  ctx.fillStyle = 'rgba(190,180,120,0.10)';
  ctx.fillRect(0, 250, 512, 10);
  addNoise(ctx, 512, 0.16);
  return toTexture(c, repeat);
}

export function concreteTexture(repeat = 4) {
  const [c, ctx] = canvas(512);
  ctx.fillStyle = '#3a3d42';
  ctx.fillRect(0, 0, 512, 512);
  // panels
  ctx.strokeStyle = 'rgba(15,16,18,0.7)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 2; i++) {
    ctx.beginPath(); ctx.moveTo(i * 256, 0); ctx.lineTo(i * 256, 512); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 256); ctx.lineTo(512, i * 256); ctx.stroke();
  }
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = `rgba(${40 + Math.random() * 40 | 0},${42 + Math.random() * 40 | 0},${46 + Math.random() * 40 | 0},0.35)`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2 + Math.random() * 30, 2 + Math.random() * 14);
  }
  // rust streaks
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * 512;
    const grd = ctx.createLinearGradient(x, 0, x, 512);
    grd.addColorStop(0, 'rgba(120,60,20,0.25)');
    grd.addColorStop(1, 'rgba(120,60,20,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(x, Math.random() * 200, 3 + Math.random() * 8, 200 + Math.random() * 300);
  }
  addNoise(ctx, 512, 0.14);
  return toTexture(c, repeat);
}

export function metalTexture(repeat = 2, tint = '#5a4a38') {
  const [c, ctx] = canvas(256);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, 256, 256);
  // corrugation
  for (let x = 0; x < 256; x += 16) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x, 0, 7, 256);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x + 8, 0, 4, 256);
  }
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(${60 + Math.random() * 50 | 0},${30 + Math.random() * 30 | 0},10,${0.1 + Math.random() * 0.3})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 4 + Math.random() * 26, 3 + Math.random() * 12);
  }
  addNoise(ctx, 256, 0.12);
  return toTexture(c, repeat);
}

export function brickTexture(repeat = 6) {
  const [c, ctx] = canvas(512);
  ctx.fillStyle = '#2a2320';
  ctx.fillRect(0, 0, 512, 512);
  const bw = 64, bh = 30;
  for (let y = 0; y < 512; y += bh) {
    const off = ((y / bh) % 2) * (bw / 2);
    for (let x = -bw; x < 512 + bw; x += bw) {
      const r = 60 + Math.random() * 45;
      ctx.fillStyle = `rgb(${r | 0},${r * 0.55 | 0},${r * 0.42 | 0})`;
      ctx.fillRect(x + off + 2, y + 2, bw - 4, bh - 4);
    }
  }
  addNoise(ctx, 512, 0.2);
  return toTexture(c, repeat);
}

export function woodTexture(repeat = 1) {
  const [c, ctx] = canvas(256);
  ctx.fillStyle = '#4a3826';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 26; i++) {
    ctx.strokeStyle = `rgba(${30 + Math.random() * 40 | 0},${20 + Math.random() * 25 | 0},10,0.5)`;
    ctx.lineWidth = 1 + Math.random() * 3;
    ctx.beginPath();
    ctx.moveTo(0, Math.random() * 256);
    ctx.bezierCurveTo(85, Math.random() * 256, 170, Math.random() * 256, 256, Math.random() * 256);
    ctx.stroke();
  }
  addNoise(ctx, 256, 0.12);
  return toTexture(c, repeat);
}

export function bloodDecalTexture() {
  const [c, ctx] = canvas(256);
  ctx.clearRect(0, 0, 256, 256);
  const cx = 128, cy = 128;
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 70;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    const rad = 8 + Math.random() * 34;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(150,6,12,0.95)');
    g.addColorStop(0.6, 'rgba(110,4,10,0.75)');
    g.addColorStop(1, 'rgba(80,2,6,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
  }
  // droplets
  for (let i = 0; i < 30; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 60 + Math.random() * 60;
    ctx.fillStyle = `rgba(130,5,10,${0.4 + Math.random() * 0.5})`;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2 + Math.random() * 6, 0, 7);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function softDotTexture(color = '#ffffff') {
  const [c, ctx] = canvas(64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, color);
  g.addColorStop(0.4, color + 'cc');
  g.addColorStop(1, color + '00');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function glowSpriteTexture() {
  const [c, ctx] = canvas(128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,230,160,0.85)');
  g.addColorStop(0.6, 'rgba(255,150,40,0.25)');
  g.addColorStop(1, 'rgba(255,120,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function moonTexture() {
  const [c, ctx] = canvas(256);
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, '#fdfdf4');
  g.addColorStop(0.55, '#e8e8dc');
  g.addColorStop(0.75, '#cfd2da');
  g.addColorStop(1, 'rgba(180,190,210,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(128, 128, 128, 0, 7); ctx.fill();
  // craters
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(140,145,160,${0.15 + Math.random() * 0.25})`;
    ctx.beginPath();
    ctx.arc(60 + Math.random() * 136, 60 + Math.random() * 136, 3 + Math.random() * 14, 0, 7);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function starTexture() {
  const [c, ctx] = canvas(64);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 20; i++) {
    ctx.globalAlpha = 0.3 + Math.random() * 0.7;
    ctx.beginPath();
    ctx.arc(Math.random() * 64, Math.random() * 64, Math.random() * 1.4, 0, 7);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
