/**
 * shipMesh.js — navio procedural: casco por seções, superestrutura e equipamentos de convés.
 * Proa em +x, boreste em +z. Texturas desenhadas em canvas; nenhuma malha ou imagem externa.
 * Peças do mesmo material são fundidas numa só malha para manter poucas chamadas de desenho.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HULL } from './shipModel.js';
import { wetHull } from './contact.js';
import { NOISE_GLSL } from './shaders.js';

const { L, B, T, F } = HULL;
const NAME = 'MAR FRIO';
const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Gerador fixo: o desgaste é igual em toda visita.
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// ---------- Forma do casco ----------

/** Altura da borda (com tosamento) na seção s em [-1, 1]. */
export const rimY = (s) => F + 4.0 * clamp01((s - 0.4) / 0.6) ** 1.8 + 0.5 * clamp01((-s - 0.6) / 0.4);
const keelY = (s) => -T + (T - 0.7) * clamp01((-s - 0.64) / 0.36) ** 1.7;

function halfBreadth(s, y) {
  const fwd = 1 - clamp01((s - 0.2) / 0.8) ** 2.2;
  const aft = 1 - 0.22 * clamp01((-s - 0.55) / 0.45) ** 2;
  const corner = 1 - 0.16 * (1 - Math.sqrt(1 - clamp01((-s - 0.95) / 0.05) ** 2)); // quinas do espelho
  const wl = (B / 2) * fwd * aft * corner;
  if (y <= 0) {
    const yk = keelY(s);
    const v = clamp01((y - yk) / Math.max(-yk, 0.01));
    return wl * v ** (0.16 + 0.75 * clamp01((s - 0.1) / 0.9) + 0.35 * clamp01((-s - 0.4) / 0.6));
  }
  // Alargamento da proa: fino na água, arredondado no convés
  const up = clamp01(y / rimY(s));
  const round = Math.sqrt(1 - clamp01((s - 0.62) / 0.38) ** 2.6);
  return wl + 4.3 * clamp01((s - 0.3) / 0.6) ** 1.3 * up ** 1.7 * round;
}
const stationX = (s, y) => (s * L) / 2 + clamp01((s - 0.6) / 0.4) ** 2 * (y > 0 ? 0.55 * y : 0.35 * y);

const NS = 120;
const stations = Array.from({ length: NS + 1 }, (_, i) => {
  const t = i / NS;
  if (t < 0.05) return -1 + 0.05 * (t / 0.05) ** 1.5;
  if (t < 0.7) return -0.95 + 1.45 * ((t - 0.05) / 0.65);
  return 0.5 + 0.5 * (1 - (1 - (t - 0.7) / 0.3) ** 2); // mais seções na roda de proa
});

// Mapeamento (x, y) -> textura do casco
const TX = { x0: -46, w: 98, y0: -5.3, h: 14.6 };

function geometry(pos, uv, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function hullShell() {
  const pos = [], uv = [], idx = [], xL = [], below = 22, above = 16, n = below + above;
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    stations.forEach((s, i) => {
      for (let j = 0; j <= n; j++) {
        const y = j <= below ? keelY(s) * (1 - (j / below) ** 2) : rimY(s) * ((j - below) / above);
        const x = stationX(s, y);
        pos.push(x, y, side * halfBreadth(s, y));
        uv.push((x - TX.x0) / TX.w, (y - TX.y0) / TX.h);
        xL.push(0.5 - x / L);
        if (i < NS && j < n) {
          const p = base + i * (n + 1) + j, q = p + n + 1;
          if (side > 0) idx.push(p, q, p + 1, q, q + 1, p + 1); else idx.push(p, p + 1, q, q, p + 1, q + 1);
        }
      }
    });
  }
  const g = geometry(pos, uv, idx);
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.userData.xL = xL;
  return g;
}

function deckPlate() {
  const pos = [], uv = [], idx = [];
  stations.forEach((s, i) => {
    const y = rimY(s) - 1.05, x = stationX(s, y), b = Math.max(halfBreadth(s, y) - 0.06, 0);
    pos.push(x, y, -b, x, y, b); uv.push(x / 9, -b / 9, x / 9, b / 9);
    if (i < NS) { const p = i * 2; idx.push(p, p + 1, p + 2, p + 2, p + 1, p + 3); }
  });
  return geometry(pos, uv, idx);
}

function transom() {
  const pos = [], uv = [], idx = [], n = 20, y0 = keelY(-1), y1 = rimY(-1);
  for (let j = 0; j <= n; j++) {
    const y = y0 + ((y1 - y0) * j) / n, b = halfBreadth(-1, y), v = (y - TX.y0) / TX.h;
    pos.push(-L / 2, y, -b, -L / 2, y, b); uv.push(0.04, v, 0.18, v);
    if (j < n) { const p = j * 2; idx.push(p, p + 1, p + 2, p + 2, p + 1, p + 3); }
  }
  return geometry(pos, uv, idx);
}

/** Retalho colado ao costado, para letreiros e marcas. */
function hullDecal(x0, x1, y0, y1, side, nx = 16, ny = 6) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const x = x0 + ((x1 - x0) * i) / nx, y = y0 + ((y1 - y0) * j) / ny;
    let s = (2 * x) / L;
    for (let k = 0; k < 12; k++) s = (2 * (x - (stationX(s, y) - (s * L) / 2))) / L;
    pos.push(x, y, side * (halfBreadth(s, y) + 0.035));
    uv.push(side > 0 ? i / nx : 1 - i / nx, j / ny);
    if (i < nx && j < ny) {
      const p = i * (ny + 1) + j, q = p + ny + 1;
      if (side > 0) idx.push(p, q, p + 1, q, q + 1, p + 1); else idx.push(p, p + 1, q, q, p + 1, q + 1);
    }
  }
  return geometry(pos, uv, idx);
}

// ---------- Texturas ----------

function canvas(w, h, fill) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (fill) { g.fillStyle = fill; g.fillRect(0, 0, w, h); }
  return [c, g];
}
function texture(c, { srgb = true, repeat = false } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function blotches(g, w, h, n, colors, rMin, rMax, alpha) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * w, y = rnd() * h, r = rMin + rnd() * (rMax - rMin);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${colors[Math.floor(rnd() * colors.length)]},${alpha * (0.4 + 0.6 * rnd())})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
}

function hullTextures(low) {
  const W = low ? 2048 : 4096, H = low ? 320 : 640;
  const [c, g] = canvas(W, H, '#c4492a');
  const [b, k] = canvas(W, H, '#808080');
  const px = W / TX.w, py = H / TX.h;
  const X = (x) => (x - TX.x0) * px, Y = (y) => H - (y - TX.y0) * py;

  blotches(g, W, Y(0.6), 130, ['222,120,86', '150,48,28', '196,88,58'], 40, 300, 0.22);
  // Obras vivas (anti-incrustante) e linha branca
  g.fillStyle = '#45201c'; g.fillRect(0, Y(0.55), W, H);
  g.save(); g.beginPath(); g.rect(0, Y(0.55), W, H); g.clip();
  blotches(g, W, H, 120, ['92,48,40', '28,20,18', '62,66,48'], 30, 180, 0.32); g.restore();
  g.fillStyle = '#c9cbc6'; g.fillRect(0, Y(0.78), W, 0.23 * py);
  // Mancha permanente junto à linha d'água (a parte molhada é dinâmica, em contact.js)
  const wet = g.createLinearGradient(0, Y(2.6), 0, Y(0.4));
  wet.addColorStop(0, 'rgba(18,14,14,0)'); wet.addColorStop(1, 'rgba(18,14,14,.20)');
  g.fillStyle = wet; g.fillRect(0, Y(2.6), W, 2.2 * py);

  // Chapeamento: variação por chapa, soldas e abaulamento entre cavernas
  const rows = [-4.4, -2.7, -1.0, 0.6, 2.4, 4.2, 6.0, 7.8, 9.4];
  for (let r = 0; r < rows.length - 1; r++) {
    const top = Y(rows[r + 1]), hh = Y(rows[r]) - top;
    for (let x = -46 - (r % 2) * 3.6; x < 52; x += 7.2) {
      g.fillStyle = rnd() < 0.5 ? `rgba(255,214,190,${rnd() * 0.06})` : `rgba(20,6,4,${rnd() * 0.11})`;
      g.fillRect(X(x), top, 7.2 * px, hh);
      g.fillStyle = 'rgba(30,10,6,.34)'; g.fillRect(X(x), top, 1.5, hh);
      k.fillStyle = '#5c5c5c'; k.fillRect(X(x), top, 2, hh);
    }
    g.fillStyle = 'rgba(30,10,6,.30)'; g.fillRect(0, top, W, 1.5);
    k.fillStyle = '#5c5c5c'; k.fillRect(0, top, W, 2);
  }
  for (let x = -46; x < 52; x += 2.4) {
    const gr = k.createLinearGradient(X(x), 0, X(x + 2.4), 0);
    const a = 0.12 + rnd() * 0.14;
    gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(0.5, `rgba(0,0,0,${a})`); gr.addColorStop(1, `rgba(255,255,255,${a})`);
    k.fillStyle = gr; k.fillRect(X(x), 0, 2.4 * px, H);
  }
  // Escorridos de ferrugem dos embornais e raspões de atracação
  const streak = (x, y, len, w, a) => {
    const gr = g.createLinearGradient(0, Y(y), 0, Y(y - len));
    gr.addColorStop(0, `rgba(66,30,14,${a})`); gr.addColorStop(0.3, `rgba(88,42,20,${a * 0.6})`); gr.addColorStop(1, 'rgba(96,50,24,0)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(X(x) - w * px / 2, Y(y)); g.lineTo(X(x) + w * px / 2, Y(y));
    g.lineTo(X(x) + w * px * 0.18, Y(y - len)); g.lineTo(X(x) - w * px * 0.18, Y(y - len)); g.fill();
  };
  for (let x = -43; x < 34; x += 5.1) {
    const y = rimY((2 * x) / L) - 1.12, xx = x + rnd() * 1.4;
    g.fillStyle = '#1d100d'; g.fillRect(X(xx) - 0.22 * px, Y(y + 0.12), 0.44 * px, 0.16 * py);
    streak(xx, y, 1.2 + rnd() * 2.6, 0.3 + rnd() * 0.25, 0.35 + rnd() * 0.35);
    if (rnd() < 0.6) streak(xx + 0.4, y, 0.8 + rnd() * 1.4, 0.12, 0.4);
  }
  for (const w of [0.5, 0.22, 0.9]) streak(38.6 + w, 4.6, 3.4, w * 0.6, 0.5); // sob a âncora
  for (let i = 0; i < 90; i++) {
    g.fillStyle = rnd() < 0.6 ? `rgba(70,34,20,${0.15 + rnd() * 0.3})` : `rgba(205,150,128,${0.08 + rnd() * 0.2})`;
    g.fillRect(X(-34 + rnd() * 56), Y(0.9 + rnd() * 2.2), (0.4 + rnd() * 3.2) * px, 1 + rnd() * 2);
  }
  return { map: texture(c), bumpMap: texture(b, { srgb: false }) };
}

/** Parede pintada com vigias; janelas ganham baixa rugosidade para refletir o céu. */
function wallTextures(w, h, { doors = [], square = false, margin = 0.9 } = {}) {
  const S = 44, W = Math.round(w * S), H = Math.round(h * S);
  const [c, g] = canvas(W, H, '#d3d7d4');
  const [r, q] = canvas(W, H, 'rgb(0,150,0)');
  const [e, m] = canvas(W, H, '#000');
  blotches(g, W, H, Math.ceil(w), ['176,180,174', '232,235,232'], 30, 110, 0.3);
  for (let x = 2.4; x < w; x += 2.4) { g.fillStyle = 'rgba(60,66,66,.22)'; g.fillRect(x * S, 0, 1.5, H); }
  // Sombra sob o convés de cima e sujeira na base
  const sh = g.createLinearGradient(0, 0, 0, H);
  sh.addColorStop(0, 'rgba(24,32,36,.50)'); sh.addColorStop(0.2, 'rgba(24,32,36,.08)');
  sh.addColorStop(0.82, 'rgba(60,50,40,0)'); sh.addColorStop(1, 'rgba(56,46,38,.38)');
  g.fillStyle = sh; g.fillRect(0, 0, W, H);
  const ww = square ? 0.95 : 0.52, wh = square ? 0.85 : 0.62, n = Math.max(1, Math.floor((w - 2 * margin) / 1.75));
  for (let i = 0; i <= n; i++) {
    const x = margin + ((w - 2 * margin) * i) / n;
    if (doors.some((d) => Math.abs(d - x) < 1)) continue;
    const px = (x - ww / 2) * S, py = h * 0.34 * S, pw = ww * S, ph = wh * S, rad = square ? 5 : 9;
    g.fillStyle = '#9aa09e'; g.beginPath(); g.roundRect(px - 3, py - 3, pw + 6, ph + 6, rad + 2); g.fill();
    const lit = rnd() < 0.14;
    const gl = g.createLinearGradient(0, py, 0, py + ph);
    gl.addColorStop(0, '#0d1418'); gl.addColorStop(1, '#27343b');
    g.fillStyle = gl; g.beginPath(); g.roundRect(px, py, pw, ph, rad); g.fill();
    q.fillStyle = 'rgb(0,22,0)'; q.beginPath(); q.roundRect(px, py, pw, ph, rad); q.fill();
    if (lit) { m.fillStyle = '#d99a58'; m.beginPath(); m.roundRect(px + 1, py + 1, pw - 2, ph - 2, rad); m.fill(); }
    if (rnd() < 0.45) {
      const s = g.createLinearGradient(0, py + ph, 0, H);
      s.addColorStop(0, 'rgba(120,78,46,.42)'); s.addColorStop(1, 'rgba(120,78,46,0)');
      g.fillStyle = s; g.fillRect(px + rnd() * pw * 0.7, py + ph + 3, 3 + rnd() * 4, H);
    }
  }
  for (const d of doors) {
    g.fillStyle = '#7f8785'; g.beginPath(); g.roundRect((d - 0.46) * S, (h - 2.12) * S, 0.92 * S, 1.98 * S, 8); g.fill();
    g.fillStyle = '#b9bfbc'; g.beginPath(); g.roundRect((d - 0.4) * S, (h - 2.06) * S, 0.8 * S, 1.86 * S, 6); g.fill();
    g.fillStyle = '#1a2328'; g.beginPath(); g.arc(d * S, (h - 1.55) * S, 0.15 * S, 0, 7); g.fill();
  }
  return { map: texture(c), roughnessMap: texture(r, { srgb: false }), emissiveMap: texture(e) };
}

function deckTexture() {
  const [c, g] = canvas(512, 512, '#4a4f4a');
  blotches(g, 512, 512, 60, ['92,96,88', '36,40,38', '104,76,56'], 20, 110, 0.32);
  g.fillStyle = 'rgba(20,22,22,.4)';
  for (let i = 0; i < 4; i++) { g.fillRect(0, i * 128, 512, 2); g.fillRect(i * 128, 0, 2, 512); }
  return texture(c, { repeat: true });
}

function containerTextures() {
  const W = 1024, H = 256;
  const [c, g] = canvas(W, H, '#e2e2e2');
  const [b, k] = canvas(W, H, '#808080');
  blotches(g, W, H, 40, ['150,140,130', '255,255,255'], 20, 120, 0.3);
  const n = 44;
  for (let i = 0; i < n; i++) {
    const x = 14 + ((W - 28) * i) / n, w = (W - 28) / n;
    g.fillStyle = 'rgba(0,0,0,.24)'; g.fillRect(x, 14, w * 0.4, H - 28);
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(x + w * 0.62, 14, w * 0.2, H - 28);
    k.fillStyle = '#303030'; k.fillRect(x, 14, w * 0.45, H - 28);
  }
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 12, W, 3); g.fillRect(0, H - 15, W, 3); g.fillRect(12, 0, 3, H); g.fillRect(W - 15, 0, 3, H);
  for (let i = 0; i < 16; i++) {
    const x = rnd() * W, gr = g.createLinearGradient(0, 14, 0, 60 + rnd() * 150);
    gr.addColorStop(0, 'rgba(90,50,28,.5)'); gr.addColorStop(1, 'rgba(90,50,28,0)');
    g.fillStyle = gr; g.fillRect(x, 12, 3 + rnd() * 7, H);
  }
  return { map: texture(c), bumpMap: texture(b, { srgb: false }) };
}

function textTexture(text, w, h, font, spacing = 0) {
  const [c, g] = canvas(w, h);
  g.fillStyle = '#e4e4de'; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
  g.fillText(text, w / 2, h / 2, w * 0.96);
  return texture(c);
}
function markTexture(kind) {
  const [c, g] = canvas(128, 512);
  g.fillStyle = g.strokeStyle = '#dedfd9';
  if (kind === 'calado') {
    g.font = '700 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i < 6; i++) { g.fillText(String(70 - i * 4), 58, 44 + i * 85); g.fillRect(94, 42 + i * 85, 22, 5); }
  } else { // disco de Plimsoll
    g.lineWidth = 9; g.beginPath(); g.arc(64, 256, 42, 0, 7); g.stroke(); g.fillRect(4, 251, 120, 10);
  }
  return texture(c);
}

// ---------- Montagem ----------

export function createShip({ lowPower = false, contact } = {}) {
  seed = 7;
  const ship = new THREE.Group();
  const std = (color, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const hullTex = hullTextures(lowPower);
  const M = {
    hull: std('#ffffff', 0.52, { ...hullTex, bumpScale: 1.1, side: THREE.DoubleSide }),
    deck: std('#ffffff', 0.88, { map: deckTexture(), side: THREE.DoubleSide }),
    white: std('#cfd4d1', 0.55), grey: std('#7c8583', 0.65), dark: std('#1d2427', 0.6),
    red: std('#b8432a', 0.55), black: std('#0f1112', 0.75), steel: std('#8d9492', 0.42, { metalness: 0.55 }),
    crane: std('#b99a55', 0.6), orange: std('#d4581f', 0.45),
    glass: std('#40525b', 0.05, { metalness: 1 }),
    rail: std('#dfe2de', 0.5), cont: std('#ffffff', 0.6, { ...containerTextures(), bumpScale: 1.0, vertexColors: true }),
    red_l: std('#300', 0.4, { emissive: '#ff2a18', emissiveIntensity: 2.2 }),
    green_l: std('#021', 0.4, { emissive: '#19ff7a', emissiveIntensity: 1.6 }),
    white_l: std('#fff', 0.4, { emissive: '#ffe2b8', emissiveIntensity: 2.2 }),
  };
  if (contact) wetHull(M.hull, contact, NOISE_GLSL);
  const buckets = {};
  const put = (key, geo) => { (buckets[key] ??= []).push(geo); return geo; };
  const box = (key, w, h, d, x, y, z, ry = 0) => put(key, new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z));
  const cyl = (key, rTop, rBase, h, x, y, z, n = 14) => put(key, new THREE.CylinderGeometry(rTop, rBase, h, n).translate(x, y, z));
  const Z = V(0, 0, 1), q = new THREE.Quaternion();
  /** Barra entre dois pontos. */
  const beam = (key, a, b, w = 0.07, h = w) => {
    const d = b.clone().sub(a), len = d.length();
    q.setFromUnitVectors(Z, d.normalize());
    return put(key, new THREE.BoxGeometry(w, h, len).applyQuaternion(q).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
  };
  const rod = (key, a, b, r, n = 8) => {
    const d = b.clone().sub(a), len = d.length();
    q.setFromUnitVectors(V(0, 1, 0), d.normalize());
    return put(key, new THREE.CylinderGeometry(r, r, len, n).applyQuaternion(q).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
  };
  const railing = (pts, h = 1.05) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.round(a.distanceTo(b) / 1.5));
      for (const f of [0.36, 0.68, 1]) beam('rail', a.clone().setY(a.y + h * f), b.clone().setY(b.y + h * f), f === 1 ? 0.07 : 0.045);
      for (let j = 0; j <= n; j++) {
        const p = a.clone().lerp(b, j / n);
        beam('rail', p, p.clone().setY(p.y + h), 0.055);
      }
    }
  };
  const mesh = (geo, mat, shadow = true) => {
    const o = new THREE.Mesh(geo, mat); o.castShadow = shadow; o.receiveShadow = true; ship.add(o); return o;
  };

  // --- Casco ---
  const hull = mesh(hullShell(), M.hull);
  mesh(deckPlate(), M.deck);
  mesh(transom(), M.hull);
  const rim = (s, side) => { const y = rimY(s); return V(stationX(s, y), y, side * halfBreadth(s, y)); };
  for (const side of [-1, 1]) {
    for (let i = 0; i < NS; i += 2) beam('red', rim(stations[i], side), rim(stations[i + 2], side), 0.24, 0.13);
    // Escoras da borda falsa
    for (let x = -42; x < 40; x += 2.1) {
      const s = (2 * x) / L, y = rimY(s), z = side * (halfBreadth(s, y) - 0.12);
      beam('red', V(x, y - 1.05, z - side * 0.45), V(x, y - 0.1, z), 0.06, 0.12);
    }
    // Verdugo de proteção
    for (let i = 8; i < 84; i += 2) {
      const at = (s) => V((s * L) / 2, 2.9, side * (halfBreadth(s, 2.9) + 0.08));
      beam('red', at(stations[i]), at(stations[i + 2]), 0.2, 0.2);
    }
    // Letreiro, calados e disco de Plimsoll
    const decal = (geo, map) => mesh(geo, std('#ffffff', 0.6, { map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), false);
    decal(hullDecal(26.5, 36.5, 4.35, 5.75, side), textTexture(NAME, 1024, 144, '700 118px "B612", Arial, sans-serif', 14));
    decal(hullDecal(39.4, 40.2, 0.9, 4.1, side), markTexture('calado'));
    decal(hullDecal(-42.2, -41.4, 0.9, 4.1, side), markTexture('calado'));
    decal(hullDecal(-0.6, 0.6, 0.7, 3.1, side), markTexture('plimsoll'));
    // Âncora no escovém
    const ax = 40.6, ay = 5.5, sA = 0.845, az = halfBreadth(sA, ay) + 0.1;
    put('black', new THREE.SphereGeometry(0.62, 14, 10).scale(1, 1, 0.35).translate(ax, ay, side * az));
    const o = (dx, dy, dz = 0.22) => V(ax + dx, ay + dy, side * (halfBreadth(sA, ay + dy) + dz));
    beam('dark', o(0, 0.3), o(0, -1.15), 0.2);
    beam('dark', o(0, -1.15), o(-0.75, -0.5, 0.3), 0.26, 0.16); beam('dark', o(0, -1.15), o(0.75, -0.5, 0.3), 0.26, 0.16);
  }
  const sternName = mesh(new THREE.PlaneGeometry(6.4, 0.95), std('#ffffff', 0.6, { map: textTexture(NAME, 1024, 152, '700 118px "B612", Arial, sans-serif', 14), transparent: true, depthWrite: false }), false);
  sternName.rotation.y = -Math.PI / 2; sternName.position.set(-L / 2 - 0.04, 3.1, 0);
  // Bulbo, leme e hélice, visíveis quando o navio caturra
  const redLead = std('#45201c', 0.7);
  mesh(new THREE.SphereGeometry(1, 24, 16).scale(4.4, 1.7, 1.35).translate(43, -2.7, 0), redLead);
  mesh(new THREE.BoxGeometry(2.4, 3.6, 0.4).translate(-43.4, -2.7, 0), redLead);

  // --- Superestrutura ---
  const y0 = F - 1.05;
  const tier = (xa, xb, half, y, h, opts = {}) => {
    const w = xb - xa, d = half * 2;
    const mat = (len, o) => std('#ffffff', 1, { ...wallTextures(len, h, o), emissive: '#ffffff', emissiveIntensity: 0.28 });
    const mSide = mat(w, { doors: [w * 0.12, w * 0.86], ...opts }), mEnd = mat(d, { square: opts.squareFront });
    const cx = (xa + xb) / 2, cy = y + h / 2;
    mesh(mergeGeometries([
      new THREE.PlaneGeometry(w, h).translate(cx, cy, half),
      new THREE.PlaneGeometry(w, h).rotateY(Math.PI).translate(cx, cy, -half)]), mSide);
    mesh(mergeGeometries([
      new THREE.PlaneGeometry(d, h).rotateY(Math.PI / 2).translate(xb, cy, 0),
      new THREE.PlaneGeometry(d, h).rotateY(-Math.PI / 2).translate(xa, cy, 0)]), mEnd);
  };
  /** Laje de convés com corrimão em volta. */
  const slab = (xa, xb, half, y, rails = true) => {
    box('white', xb - xa, 0.18, half * 2, (xa + xb) / 2, y + 0.09, 0);
    box('grey', xb - xa - 0.3, 0.03, half * 2 - 0.3, (xa + xb) / 2, y + 0.195, 0);
    if (!rails) return;
    const e = 0.12, yy = y + 0.18;
    railing([V(xb - e, yy, -half + e), V(xa + e, yy, -half + e), V(xa + e, yy, half - e), V(xb - e, yy, half - e), V(xb - e, yy, -half + e)]);
  };
  tier(-37, -16.4, 5.9, y0, 2.8, { doors: [3, 17] });          slab(-38.2, -15.6, 6.9, y0 + 2.8);
  tier(-34.5, -16.8, 5.5, y0 + 2.98, 2.65);                    slab(-35.6, -16.0, 6.5, y0 + 5.63);
  tier(-31.5, -17.2, 5.2, y0 + 5.81, 2.6);                     slab(-32.4, -16.4, 6.1, y0 + 8.41);
  tier(-28.5, -17.6, 4.9, y0 + 8.59, 2.5, { squareFront: true }); slab(-29.4, -16.2, 5.5, y0 + 11.09, false);

  // Passadiço: antepara baixa, vidro inclinado, montantes e asas
  const by = y0 + 11.27, bx0 = -25.6, bx1 = -17.4, bh = 5.0;
  box('white', bx1 - bx0, 1.05, bh * 2, (bx0 + bx1) / 2, by + 0.52, 0);
  const lean = 0.5, glass = new THREE.BoxGeometry(bx1 - bx0 - 0.1, 1.2, bh * 2 - 0.1);
  const gp = glass.attributes.position;
  for (let i = 0; i < gp.count; i++) if (gp.getX(i) > 0 && gp.getY(i) > 0) gp.setX(i, gp.getX(i) + lean);
  glass.computeVertexNormals();
  put('glass', glass.translate((bx0 + bx1) / 2, by + 1.65, 0));
  for (let i = 0; i <= 9; i++) {
    const z = -bh + (i / 9) * bh * 2;
    beam('white', V(bx1, by + 1.0, z), V(bx1 + lean, by + 2.27, z), 0.11, 0.09);
    beam('white', V(bx0, by + 1.0, z), V(bx0, by + 2.27, z), 0.11, 0.09);
  }
  for (let i = 0; i <= 6; i++) for (const z of [-bh, bh]) {
    const x = bx0 + (i / 6) * (bx1 - bx0);
    beam('white', V(x, by + 1.0, z), V(x, by + 2.27, z), 0.11, 0.09);
  }
  box('white', bx1 - bx0 + 1.5, 0.32, bh * 2 + 0.6, (bx0 + bx1) / 2 + 0.35, by + 2.42, 0);
  for (const side of [-1, 1]) { // asas do passadiço até a boca do navio
    const z0 = side * bh, z1 = side * 7.7, cz = (z0 + z1) / 2, w = Math.abs(z1 - z0);
    box('white', 3.2, 0.16, w, -19.3, by - 0.02, cz);
    box('white', 0.1, 1.1, w, -17.7, by + 0.55, cz); box('white', 0.1, 1.1, w, -20.9, by + 0.55, cz);
    box('white', 3.2, 1.1, 0.1, -19.3, by + 0.55, z1);
    beam('white', V(-19.3, by, z1 - side * 0.3), V(-19.3, by - 2.3, side * 5.3), 0.16);
    box(side > 0 ? 'green_l' : 'red_l', 0.35, 0.28, 0.16, -18, by + 1.25, z1);
    box('dark', 0.5, 0.75, 0.5, -18.5, by + 1.0, side * 6.9);
  }
  const roof = by + 2.58;
  railing([V(bx1 + 0.2, roof, -4.9), V(bx0, roof, -4.9), V(bx0, roof, 4.9), V(bx1 + 0.2, roof, 4.9), V(bx1 + 0.2, roof, -4.9)], 0.95);

  // Escadas externas nos dois bordos
  const stair = (x0, ya, x1, yb, z) => {
    for (const dz of [-0.4, 0.4]) {
      beam('white', V(x0, ya, z + dz), V(x1, yb, z + dz), 0.06, 0.2);
      beam('rail', V(x0, ya + 0.95, z + dz), V(x1, yb + 0.95, z + dz), 0.05);
    }
    const n = 10;
    for (let i = 1; i < n; i++) box('grey', 0.24, 0.04, 0.8, x0 + ((x1 - x0) * i) / n, ya + ((yb - ya) * i) / n, z);
  };
  for (const s of [-1, 1]) {
    stair(-36.5, y0, -33.9, y0 + 2.9, s * 6.4); stair(-34.6, y0 + 2.98, -32.2, y0 + 5.7, s * 6.0);
    stair(-31.6, y0 + 5.81, -29.3, y0 + 8.5, s * 5.65);
  }

  // Mastro principal, radares e antenas
  beam('white', V(-23.8, roof, -1.1), V(-23, roof + 6.4, -0.2), 0.26); beam('white', V(-23.8, roof, 1.1), V(-23, roof + 6.4, 0.2), 0.26);
  beam('white', V(-21.4, roof, 0), V(-23, roof + 6.4, 0), 0.22);
  for (const [dy, r] of [[2.4, 1.25], [4.4, 0.95]]) {
    box('white', 1.7, 0.1, r * 2, -22.6, roof + dy, 0);
    railing([V(-21.8, roof + dy, -r), V(-21.8, roof + dy, r)], 0.7);
  }
  rod('white', V(-23, roof + 6.2, 0), V(-23, roof + 9.4, 0), 0.09);
  beam('white', V(-23, roof + 6.8, -2.3), V(-23, roof + 6.8, 2.3), 0.12);
  for (const z of [-2.2, -1.1, 1.1, 2.2]) rod('dark', V(-23, roof + 6.8, z), V(-23, roof + 7.5, z), 0.05, 6);
  box('white_l', 0.22, 0.26, 0.22, -22.75, roof + 8.2, 0);
  const radars = [[roof + 2.45, 3.6], [roof + 4.45, 2.6]].map(([y, len]) => {
    cyl('white', 0.26, 0.32, 0.55, -21.95, y + 0.3, 0);
    const o = mesh(new THREE.BoxGeometry(0.24, 0.26, len), M.white, false); o.position.set(-21.95, y + 0.75, 0); return o;
  });
  for (const [x, z, r] of [[-25, 3.4, 0.8], [-25, -3.4, 0.55], [-19.6, -3.8, 0.38]]) {
    cyl('white', 0.14, 0.18, 0.7, x, roof + 0.35, z); put('white', new THREE.SphereGeometry(r, 20, 14).translate(x, roof + 0.6 + r, z));
  }
  for (const [x, z, h] of [[-18.4, 4.3, 5], [-25.2, 4.6, 6.5], [-25.2, -4.6, 6.5]]) rod('rail', V(x, roof, z), V(x, roof + h, z), 0.03, 5);

  // Chaminé
  const fy = y0 + 5.8, fx = -34.6 + 1.2;
  const oval = (key, r0, r1, h, y) => put(key, new THREE.CylinderGeometry(r1, r0, h, 32).scale(1.25, 1, 0.9).translate(fx - (y - fy) * 0.05, y + h / 2, 0));
  oval('white', 2.35, 2.32, 0.9, fy - 0.2); oval('red', 2.32, 2.16, 4.6, fy + 0.7); oval('white', 2.18, 2.15, 0.8, fy + 3.2); oval('black', 2.16, 2.08, 1.2, fy + 5.3);
  for (const [dx, dz, r] of [[-0.8, -0.7, 0.34], [-0.8, 0.7, 0.34], [0.7, -0.5, 0.24], [0.7, 0.5, 0.24]]) rod('black', V(fx - 0.3 + dx, fy + 6, dz), V(fx - 0.65 + dx, fy + 7.7, dz), r, 14);
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) box('dark', 1.5, 0.09, 0.1, fx, fy + 1.1 + i * 0.24, s * 2.06);

  // Baleeiras fechadas nos turcos
  for (const s of [-1, 1]) {
    const x = -26.6, y = y0 + 4.7, z = s * 7.35;
    put('orange', new THREE.CapsuleGeometry(1.1, 4.3, 10, 20).rotateZ(Math.PI / 2).scale(1, 0.92, 1.08).translate(x, y, z));
    put('orange', new THREE.CapsuleGeometry(0.85, 2.9, 8, 18).rotateZ(Math.PI / 2).scale(1, 0.8, 1.02).translate(x - 0.1, y + 0.72, z));
    box('orange', 1.1, 0.75, 1.1, x - 1.5, y + 1.45, z); box('glass', 1.14, 0.3, 0.9, x - 1.5, y + 1.58, z);
    for (const e of [-1, 1]) { box('white', 4.6, 0.12, 0.06, x, y + 0.1, z + e * 1.19); for (let i = 0; i < 4; i++) box('glass', 0.42, 0.24, 0.06, x - 1.0 + i * 0.8, y + 0.88, z + e * 0.84); }
    for (const dx of [-2.3, 2.3]) {
      const p = [V(x + dx, y0 + 3, s * 6.2), V(x + dx, y + 1.6, s * 6.0), V(x + dx, y + 2.6, s * 6.5), V(x + dx, y + 2.6, z)];
      for (let i = 0; i < 3; i++) beam('white', p[i], p[i + 1], 0.24, 0.3);
      rod('dark', p[3], V(x + dx, y + 0.5, z), 0.035, 5);
    }
    for (const dx of [6.2, 7.8]) put('white', new THREE.CapsuleGeometry(0.33, 0.8, 4, 12).rotateZ(Math.PI / 2).translate(x + dx, y0 + 3.5, s * 6.35)); // balsas
  }

  // --- Porões, escotilhas e contêineres ---
  const palette = ['#7d2f22', '#2b4a63', '#9a9d99', '#38563f', '#b8b09c', '#9c4f28', '#54616a'].map((c) => new THREE.Color(c));
  const container = (len, x, y, z, i) => {
    const g = new THREE.BoxGeometry(len, 2.56, 2.4).translate(x, y, z), c = palette[i % palette.length], n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    put('cont', g);
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) beam('dark', V(x + dx * (len / 2 - 0.07), y - 1.29, z + dz * 1.15), V(x + dx * (len / 2 - 0.07), y + 1.29, z + dz * 1.15), 0.13);
  };
  const LOAD = [[2, 2, 1, 2], [1, 2, 2, 1], [2, 1, 0, 1]]; // alturas das pilhas por porão
  [-8.4, 5.1, 18.6].forEach((x, h) => {
    box('grey', 12.6, 1.1, 10.2, x, y0 + 0.55, 0);
    for (let i = 0; i < 9; i++) box('dark', 0.12, 0.9, 10.36, x - 6 + i * 1.5, y0 + 0.5, 0);
    for (let i = 0; i < 4; i++) box('grey', 3.05, 0.26, 10.6, x - 4.72 + i * 3.15, y0 + 1.23, 0);
    LOAD[h].forEach((n, k) => {
      const z = -3.72 + k * 2.48;
      for (let t = 0; t < n; t++) {
        const y = y0 + 2.68 + t * 2.62, id = h * 5 + k * 3 + t * 2;
        if ((h + k + t) % 3) container(12.15, x, y, z, id);
        else { container(6.02, x - 3.08, y, z, id + 1); container(6.02, x + 3.08, y, z, id + 4); }
      }
      if (n) for (const dx of [-6.12, 6.12]) { // tirantes de peação
        rod('steel', V(x + dx, y0 + 1.35, z - 1.1), V(x + dx, y0 + 3.9, z + 1.1), 0.03, 4);
        rod('steel', V(x + dx, y0 + 1.35, z + 1.1), V(x + dx, y0 + 3.9, z - 1.1), 0.03, 4);
      }
    });
  });

  // Guindastes a bombordo, com lança treliçada em posição de viagem
  for (const x of [-1.65, 11.85]) {
    const z = -6.35, top = y0 + 9.4;
    cyl('crane', 0.72, 0.92, 9.4, x, y0 + 4.7, z, 24); cyl('dark', 0.98, 0.98, 0.3, x, top + 0.1, z, 24);
    for (let i = 0; i < 28; i++) box('rail', 0.04, 0.04, 0.42, x - 0.95, y0 + 0.5 + i * 0.32, z);
    box('crane', 2.3, 2.1, 1.9, x - 0.3, top + 1.3, z); box('crane', 1.1, 1.5, 1.1, x + 1.0, top + 1.0, z + 1.35);
    box('glass', 0.9, 0.85, 1.14, x + 1.2, top + 1.2, z + 1.36);
    beam('crane', V(x - 1, top + 2.3, z), V(x - 0.3, top + 4.5, z), 0.24); beam('crane', V(x + 0.6, top + 2.3, z), V(x - 0.3, top + 4.5, z), 0.2);
    const n = 12, p = (i, u, s) => {
      const t = i / n, taper = 0.55 * Math.min(1, 0.35 + 3 * t, 0.3 + 2.6 * (1 - t));
      return V(x + 0.9 + 14.6 * t, top + 0.9 + 0.9 * t + u * taper, z + s * taper);
    };
    for (let i = 0; i < n; i++) for (const u of [-1, 1]) for (const s of [-1, 1]) {
      beam('crane', p(i, u, s), p(i + 1, u, s), 0.13);
      const alt = i % 2 ? 1 : -1;
      if (u === 1) beam('crane', p(i, alt, s), p(i + 1, -alt, s), 0.075);
      if (s === 1) beam('crane', p(i, u, alt), p(i + 1, u, -alt), 0.075);
    }
    const tip = p(n, 1, 0);
    for (const s of [-0.25, 0.25]) rod('dark', V(x - 0.3, top + 4.5, z + s), tip.clone().setZ(z + s), 0.035, 5);
    rod('dark', tip, V(tip.x, tip.y - 1.9, z), 0.03, 5); box('dark', 0.4, 0.75, 0.3, tip.x, tip.y - 2.2, z);
  }

  // --- Convés: respiros, tubulação e castelo de proa ---
  for (const s of [-1, 1]) {
    for (let x = -12; x < 25; x += 4.6) {
      const b = halfBreadth((2 * x) / L, y0) - 0.85;
      if (s < 0 && (Math.abs(x + 1.65) < 1.6 || Math.abs(x - 11.85) < 1.6)) continue;
      cyl('grey', 0.11, 0.11, 0.9, x, y0 + 0.45, s * b, 8); cyl('grey', 0.26, 0.26, 0.2, x, y0 + 0.95, s * b, 12);
    }
    if (s > 0) for (const o of [0, 0.28]) rod('steel', V(-15, y0 + 0.35, 5.6 + o), V(26, y0 + 0.35, 5.6 + o), 0.08, 6);
    for (const x of [-41, -39, 27.5, 33]) {
      const sx = (2 * x) / L, yd = rimY(sx) - 1.05, b = s * (halfBreadth(sx, yd) - 1.1);
      for (const d of [-0.4, 0.4]) cyl('dark', 0.24, 0.2, 0.7, x + d, yd + 0.35, b, 12);
      box('dark', 1.4, 0.08, 0.6, x, yd + 0.05, b);
    }
    // Molinete e amarra
    const wx = 34.8, yd = rimY((2 * wx) / L) - 1.05;
    box('grey', 2, 0.35, 1.5, wx, yd + 0.2, s * 1.8);
    for (const [dz, r] of [[-0.45, 0.62], [0.05, 0.4], [0.5, 0.62]]) put('dark', new THREE.CylinderGeometry(r, r, 0.22, 18).rotateX(Math.PI / 2).translate(wx, yd + 0.95, s * 1.8 + dz));
    rod('grey', V(wx, yd + 0.95, s * 1.1), V(wx, yd + 0.95, s * 2.6), 0.2, 12); box('grey', 0.8, 0.8, 0.5, wx - 0.9, yd + 0.6, s * 1.8);
    for (let i = 0; i < 9; i++) box('dark', 0.26, 0.12, i % 2 ? 0.24 : 0.1, wx + 0.7 + i * 0.27, yd + 0.9 - i * 0.085, s * 1.8);
    // Quebra-ondas em V
    const kx = 28.6, ky = rimY((2 * kx) / L) - 1.05;
    beam('red', V(kx + 1.4, ky + 0.8, 0), V(kx - 0.6, ky + 0.8, s * 6), 0.1, 1.7);
  }
  // Mastro de vante
  const mx = 38.6, my = rimY((2 * mx) / L) - 1.05;
  rod('white', V(mx, my, 0), V(mx, my + 8, 0), 0.19, 12); rod('white', V(mx, my + 7.8, 0), V(mx, my + 10.2, 0), 0.07);
  beam('white', V(mx - 1.6, my, -0.9), V(mx, my + 4.6, 0), 0.12); beam('white', V(mx - 1.6, my, 0.9), V(mx, my + 4.6, 0), 0.12);
  box('white', 1.1, 0.08, 1.5, mx, my + 6.4, 0); box('white_l', 0.22, 0.26, 0.22, mx + 0.3, my + 7.3, 0);
  // Popa: cabrestantes e mastro da bandeira
  for (const z of [-3, 3]) {
    put('dark', new THREE.CylinderGeometry(0.5, 0.5, 1.6, 16).rotateX(Math.PI / 2).translate(-40.6, y0 + 1.1, z)); box('grey', 1.4, 0.5, 2, -40.6, y0 + 0.3, z);
  }
  rod('white', V(-44.2, y0 + 1, 0), V(-45.2, y0 + 4.6, 0), 0.06);

  for (const key in buckets) {
    const m = mesh(mergeGeometries(buckets[key]), M[key], key !== 'rail');
    m.name = key;
    buckets[key].forEach((g) => g.dispose());
  }

  // Pressão no casco: troca o material por um colorido por vértice
  const cpMat = std('#ffffff', 0.8, { vertexColors: true, side: THREE.DoubleSide });
  const c = new THREE.Color();
  return {
    group: ship,
    /** Peças finas demais para aparecer no reflexo. */
    fine: ship.children.filter((o) => o.name === 'rail' || o.material.transparent),
    update(dt) { radars[0].rotation.y += dt * 2.4; radars[1].rotation.y -= dt * 3.1; },
    /** colorFn(x/L) devolve uma cor; null volta à pintura normal. */
    setHullColor(colorFn) {
      hull.material = colorFn ? cpMat : M.hull;
      if (!colorFn) return;
      const attr = hull.geometry.attributes.color;
      hull.geometry.userData.xL.forEach((x, v) => { c.set(colorFn(clamp01(x))); attr.setXYZ(v, c.r, c.g, c.b); });
      attr.needsUpdate = true;
    },
  };
}
