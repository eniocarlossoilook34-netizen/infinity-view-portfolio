/** shipMesh.js — navio procedural: casco por seções e superestrutura. Proa em +x. */
import * as THREE from 'three';
import { HULL } from './shipModel.js';

const { L, B, T, F } = HULL;
const clamp01 = (v) => Math.min(Math.max(v, 0), 1);

/** Altura da borda (com tosamento) na seção s em [-1, 1]. */
export const rimY = (s) => F + 4.2 * clamp01((s - 0.45) / 0.55) ** 1.6 + 0.5 * clamp01((-s - 0.6) / 0.4);
const keelY = (s) => -T + (T - 0.9) * clamp01((-s - 0.62) / 0.38) ** 1.7;

function halfBreadth(s, y) {
  const fwd = 1 - clamp01((s - 0.2) / 0.8) ** 2.2;
  const aft = 1 - 0.22 * clamp01((-s - 0.55) / 0.45) ** 2;
  const wl = (B / 2) * fwd * aft;
  if (y <= 0) {
    const yk = keelY(s);
    const v = clamp01((y - yk) / Math.max(-yk, 0.01));
    return wl * v ** (0.16 + 0.75 * clamp01((s - 0.1) / 0.9) + 0.35 * clamp01((-s - 0.4) / 0.6));
  }
  const up = y / rimY(s);
  return wl + 3.3 * clamp01((s - 0.35) / 0.65) * up ** 1.4 * (1 - 0.72 * clamp01((s - 0.8) / 0.2) ** 2);
}
// Roda de proa lançada para vante acima da água
const stationX = (s, y) => (s * L) / 2 + clamp01((s - 0.6) / 0.4) ** 2 * (y > 0 ? 0.62 * y : 0.35 * y);

const NS = 72;
const stations = Array.from({ length: NS + 1 }, (_, i) => {
  const t = i / NS;
  return -1 + 2 * (t < 0.6 ? t : t + 0.12 * Math.sin(((t - 0.6) / 0.4) * Math.PI) * 0.35);
});

/** Faixa do casco entre duas alturas, nos dois bordos. */
function strip(y0, y1, n) {
  const pos = [], idx = [], xs = [];
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    stations.forEach((s, i) => {
      const a = typeof y0 === 'function' ? y0(s) : y0, b = typeof y1 === 'function' ? y1(s) : y1;
      for (let j = 0; j <= n; j++) {
        const y = Math.max(a, keelY(s)) + (Math.max(b, keelY(s)) - Math.max(a, keelY(s))) * (j / n);
        const x = stationX(s, y);
        pos.push(x, y, side * halfBreadth(s, y));
        xs.push(0.5 - x / L);
        if (i < NS && j < n) {
          const p = base + i * (n + 1) + j, q = p + n + 1;
          if (side > 0) idx.push(p, q, p + 1, q, q + 1, p + 1); else idx.push(p, p + 1, q, q, p + 1, q + 1);
        }
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.userData.xL = xs; // posição adimensional, proa = 0
  return g;
}

function deck() {
  const pos = [], idx = [];
  stations.forEach((s, i) => {
    const y = rimY(s) - 1.05, x = stationX(s, y), b = halfBreadth(s, y);
    pos.push(x, y, -b, x, y, b);
    if (i < NS) { const p = i * 2; idx.push(p, p + 1, p + 2, p + 2, p + 1, p + 3); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function transom() {
  const pos = [], idx = [], n = 14, y0 = keelY(-1), y1 = rimY(-1);
  for (let j = 0; j <= n; j++) {
    const y = y0 + ((y1 - y0) * j) / n, b = halfBreadth(-1, y);
    pos.push(-L / 2, y, -b, -L / 2, y, b);
    if (j < n) { const p = j * 2; idx.push(p, p + 1, p + 2, p + 2, p + 1, p + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Fileira de janelas, algumas acesas. */
function windowTexture(cols, lit, band) {
  const c = document.createElement('canvas'); c.width = cols * 16; c.height = 32;
  const e = document.createElement('canvas'); e.width = c.width; e.height = 32;
  const g = c.getContext('2d'), h = e.getContext('2d');
  g.fillStyle = '#dfe4e5'; g.fillRect(0, 0, c.width, 32);
  h.fillStyle = '#000'; h.fillRect(0, 0, c.width, 32);
  for (let i = 0; i < cols; i++) {
    const [x, y, w, t] = band ? [i * 16 + 1, 7, 14, 14] : [i * 16 + 5, 11, 6, 8];
    g.fillStyle = '#1b262c'; g.fillRect(x, y, w, t);
    if ((i * 7 + cols) % 10 < lit * 10) { h.fillStyle = '#ffc98a'; h.fillRect(x, y, w, t); }
  }
  const mk = (cv) => { const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; return tx; };
  return { map: mk(c), emissiveMap: mk(e) };
}

export function createShip() {
  const ship = new THREE.Group();
  const std = (color, roughness = 0.6, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const mat = {
    hull: std('#c5401c', 0.48, { side: THREE.DoubleSide }),
    bottom: std('#4c1f1a', 0.7, { side: THREE.DoubleSide }),
    line: std('#e6eaea', 0.5, { side: THREE.DoubleSide }),
    deck: std('#3f5a52', 0.85, { side: THREE.DoubleSide }),
    white: std('#dfe4e5', 0.55), dark: std('#26323a', 0.6), steel: std('#8b979c', 0.55, { metalness: 0.3 }),
    yellow: std('#d9a62b', 0.55), orange: std('#e2571f', 0.5),
  };
  const add = (geo, m, x = 0, y = 0, z = 0, parent = ship) => {
    const o = new THREE.Mesh(geo, m); o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true; parent.add(o); return o;
  };
  const box = (w, h, d, m, x, y, z) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z);
  const cyl = (r0, r1, h, m, x, y, z, n = 12) => add(new THREE.CylinderGeometry(r0, r1, h, n), m, x, y, z);

  const hullMeshes = [
    add(strip(keelY, 0.1, 16), mat.bottom),
    add(strip(0.1, 0.55, 1), mat.line),
    add(strip(0.55, rimY, 10), mat.hull),
  ];
  add(deck(), mat.deck);
  add(transom(), mat.hull);

  // Bloco com janelas nas quatro faces
  const block = (w, h, d, x, y, cols, lit, band = false) => {
    const face = (n) => {
      const t = windowTexture(n, lit, band);
      return std('#ffffff', 0.5, { ...t, emissive: '#ffffff', emissiveIntensity: 1.5 });
    };
    const long = face(cols), short = face(Math.max(4, Math.round((cols * d) / w)));
    return box(w, h, d, [short, short, mat.white, mat.white, long, long], x, y, 0);
  };
  const y0 = F - 1.05;
  block(21, 2.9, 12.6, -26, y0 + 1.45, 13, 0.4);
  block(18, 2.8, 11.6, -25.5, y0 + 4.3, 12, 0.3);
  block(15, 2.8, 10.8, -24.5, y0 + 7.1, 10, 0.4);
  block(10, 3.0, 11.4, -22.5, y0 + 10.0, 9, 0.2, true); // passadiço
  box(4, 0.3, 16.4, mat.white, -20, y0 + 8.7, 0);
  box(4, 1.0, 0.15, mat.white, -20, y0 + 9.2, 8.1); box(4, 1.0, 0.15, mat.white, -20, y0 + 9.2, -8.1);
  box(11, 0.3, 12, mat.white, -22.5, y0 + 11.6, 0);
  // Chaminé, mastro e radares
  box(4.4, 6, 4.2, mat.hull, -31.5, y0 + 11.2, 0); box(4.5, 1.0, 4.3, mat.dark, -31.5, y0 + 14, 0);
  for (const z of [-1, 1]) cyl(0.4, 0.4, 1.6, mat.dark, -31.5, y0 + 15.2, z);
  cyl(0.18, 0.36, 9, mat.white, -23.5, y0 + 16, 0);
  box(0.3, 0.3, 5, mat.white, -23.5, y0 + 17.4, 0); box(0.25, 0.35, 3.4, mat.dark, -22.9, y0 + 15.4, 0);
  add(new THREE.SphereGeometry(1.1, 16, 12), mat.white, -26, y0 + 13, 3.6);
  // Baleeiras
  for (const z of [-1, 1]) {
    const b = add(new THREE.CapsuleGeometry(1.05, 4.2, 6, 12), mat.orange, -30, y0 + 7, z * 6.9);
    b.rotation.z = Math.PI / 2;
  }
  // Escotilhas e contêineres
  for (let i = 0; i < 4; i++) box(9.4, 1.3, 10.4, mat.steel, -9 + i * 10.4, y0 + 0.65, 0);
  const tones = ['#2f5d73', '#8a9499', '#b0522f', '#d0d6d7', '#3c4f59'].map((c) => std(c, 0.7));
  const boxGeo = new THREE.BoxGeometry(6.0, 2.5, 2.35);
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) for (let h = 0; h < 2; h++) {
    if ((i * 5 + k * 3 + h * 7) % 6 < 2 + h) continue;
    add(boxGeo, tones[(i * 3 + k + h * 2) % 5], -9 + i * 10.4, y0 + 2.6 + h * 2.55, -3.75 + k * 2.5);
  }
  // Guindastes
  for (const x of [-3.8, 17]) {
    cyl(0.7, 0.9, 9, mat.yellow, x, y0 + 4.5, 0); box(2, 1.8, 2, mat.yellow, x, y0 + 9.3, 0);
    const j = box(14, 0.6, 0.8, mat.yellow, x + 6.6, y0 + 11.1, 0); j.rotation.z = 0.24;
  }
  // Castelo de proa
  cyl(0.14, 0.24, 8, mat.white, 38, rimY(0.84) + 3, 0);
  for (const z of [-1.6, 1.6]) { const w = cyl(0.7, 0.7, 1.4, mat.dark, 35, rimY(0.78) - 0.3, z); w.rotation.x = Math.PI / 2; }

  // Pressão no casco: troca o material por um colorido por vértice
  const cpMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  const original = hullMeshes.map((m) => m.material);
  const c = new THREE.Color();
  return {
    group: ship,
    /** colorFn(x/L) devolve uma cor CSS; null volta à pintura normal. */
    setHullColor(colorFn) {
      hullMeshes.forEach((m, i) => {
        m.material = colorFn ? cpMat : original[i];
        if (!colorFn) return;
        const attr = m.geometry.attributes.color;
        m.geometry.userData.xL.forEach((x, v) => { c.set(colorFn(clamp01(x))); attr.setXYZ(v, c.r, c.g, c.b); });
        attr.needsUpdate = true;
      });
    },
  };
}
