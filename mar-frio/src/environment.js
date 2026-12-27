/** environment.js — céu, montanhas do fiorde, malha da água, neve e borrifo. */
import * as THREE from 'three';
import * as S from './shaders.js';

export const SUN = new THREE.Vector3(-0.93, 0.27, 0.16).normalize();
export const HORIZON = new THREE.Color(0.56, 0.645, 0.69); // linear
export const FOG_DENSITY = 0.00021;

const shared = { uSun: { value: SUN }, uHorizon: { value: HORIZON }, uFog: { value: FOG_DENSITY } };

export function createSky() {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(11000, 32, 24),
    new THREE.ShaderMaterial({
      uniforms: shared, vertexShader: S.SKY_VERT, fragmentShader: S.SKY_FRAG,
      side: THREE.BackSide, depthWrite: false,
    }),
  );
  mesh.renderOrder = 3; // por último: só os pixels ainda descobertos pagam o shader
  mesh.frustumCulled = false;
  return mesh;
}

// Ruído de valor 2D para gerar o relevo na CPU
const hash = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
function ridged(x, y) {
  let sum = 0, amp = 0.55, weight = 1;
  for (let i = 0; i < 6; i++) {
    let n = 1 - Math.abs(noise(x, y) * 2 - 1);
    n *= n * weight;
    weight = Math.min(1, n * 1.8);
    sum += n * amp;
    [x, y] = [x * 1.63 + y * 1.24 + 5.2, y * 1.63 - x * 1.24 + 1.3];
    amp *= 0.5;
  }
  return sum;
}
const smooth = (a, b, v) => { const t = Math.min(Math.max((v - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

/** Relevo em malha polar: dois paredões ao longo do eixo x, abertos na proa e na popa. */
export function createMountains(lowPower) {
  const nT = lowPower ? 360 : 640, nR = lowPower ? 56 : 96;
  const pos = new Float32Array((nT + 1) * (nR + 1) * 3);
  const idx = [];
  let o = 0;
  for (let j = 0; j <= nR; j++) {
    const r = 800 * (8200 / 800) ** (j / nR);
    for (let i = 0; i <= nT; i++) {
      const th = ((i % nT) / nT) * Math.PI * 2;
      const x = r * Math.cos(th), z = r * Math.sin(th);
      const wall = Math.abs(z + 320 * Math.sin(x / 1500)) + 260 * (noise(x / 700, z / 700) - 0.5);
      const env = smooth(720, 2500, wall) + 0.42 * smooth(5200, 7600, Math.abs(x)) * smooth(-100, 900, wall);
      const h = -40 + env * (170 + 1150 * ridged(x / 1500 + 3.1, z / 1500 + 7.7));
      pos.set([x, h, z], o); o += 3;
      if (i < nT && j < nR) {
        const a = j * (nT + 1) + i, b = a + nT + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // A costura angular (i = 0 e i = nT) precisa da mesma normal nos dois lados.
  const n = geo.attributes.normal;
  for (let j = 0; j <= nR; j++) {
    const a = j * (nT + 1), b = a + nT;
    const v = new THREE.Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z);
  }
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: shared, vertexShader: S.MOUNTAIN_VERT, fragmentShader: S.MOUNTAIN_FRAG, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return mesh;
}

/** Malha polar da água: ~1 m junto ao casco, grossa no horizonte. */
export function createWater(ocean, envTexture, lowPower) {
  const nT = lowPower ? 220 : 400, nR = lowPower ? 170 : 300;
  const R = 9500, r0 = 1.5;
  const pos = [0, 0, 0], sp = [1], idx = [];
  // Passo quase uniforme até ~150 m e geométrico depois.
  const base = lowPower ? 1.6 : 1.0;
  let grow = 1.0;
  const radii = (g) => { const a = []; let r = r0; for (let j = 0; j < nR; j++) { a.push(r); r += base * g ** Math.max(0, j - nR * 0.4); } return a; };
  { let lo = 1, hi = 1.3; for (let i = 0; i < 40; i++) { grow = (lo + hi) / 2; if (radii(grow)[nR - 1] < R) lo = grow; else hi = grow; } }
  const rs = radii(grow);
  rs.forEach((r, j) => {
    const dr = j ? r - rs[j - 1] : base;
    for (let i = 0; i < nT; i++) {
      const th = ((i + (j % 2) * 0.5) / nT) * Math.PI * 2;
      pos.push(r * Math.cos(th), 0, r * Math.sin(th));
      sp.push(Math.max(dr, (r * Math.PI * 2) / nT));
      const a = 1 + j * nT + i, b = 1 + j * nT + ((i + 1) % nT);
      if (j === 0) idx.push(0, b, a);
      else idx.push(a - nT, b, a, a - nT, b - nT, b);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('spacing', new THREE.Float32BufferAttribute(sp, 1));
  geo.setIndex(idx);
  const uniforms = {
    ...shared,
    uWaveA: { value: ocean.waveA }, uWaveB: { value: ocean.waveB },
    uChop: { value: 1 }, uFoamJ: { value: 0 }, uSigmaJ: { value: 0.1 },
    uSpeed: { value: 0 }, uU10: { value: 10 }, uTime: { value: 0 }, uHs: { value: 1 },
    uDrift: { value: new THREE.Vector2() }, uWind: { value: new THREE.Vector2(1, 0) },
    uMode: { value: 0 }, uRange: { value: new THREE.Vector2(-1, 1) },
    uRamp: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    uEnv: { value: envTexture }, uShipInv: { value: new THREE.Matrix4() },
    uMirror: { value: null }, uMirrorVP: { value: new THREE.Matrix4() }, uContact: { value: null }, uBow: { value: 1 },
  };
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: S.WATER_VERT, fragmentShader: S.WATER_FRAG, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = 1; // depois do navio, antes das montanhas
  mesh.frustumCulled = false;
  return mesh;
}

/** Neve levada pelo vento, reciclada numa caixa em torno da câmera. */
export function createSnow(count) {
  const BOX = 130;
  const p = new Float32Array(count * 3).map(() => Math.random() * BOX);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { uOffset: { value: new THREE.Vector3() }, uScale: { value: 600 } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      uniform vec3 uOffset; uniform float uScale; varying float vA;
      void main() {
        vec3 q = mod(position + uOffset - cameraPosition, ${BOX}.0) - ${BOX / 2}.0;
        vec4 mv = viewMatrix * vec4(cameraPosition + q, 1.0);
        float d = max(-mv.z, 0.1);
        gl_PointSize = clamp(uScale * 0.075 / d, 1.0, 7.0);
        vA = smoothstep(${BOX / 2}.0, 20.0, d) * smoothstep(1.5, 8.0, d) * 0.6;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(vec3(0.93, 0.96, 0.98), vA * smoothstep(0.5, 0.15, r));
      }`,
  }));
  pts.frustumCulled = false;
  return pts;
}

/** Borrifo da proa: partículas balísticas emitidas quando a proa bate na onda. */
export class Spray {
  constructor(n = 700) {
    this.n = n; this.next = 0;
    this.p = new Float32Array(n * 3).fill(-999);
    this.v = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3));
    this.geo.setAttribute('life', new THREE.BufferAttribute(this.life, 1));
    this.points = new THREE.Points(this.geo, new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } }, transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float life; uniform float uScale; varying float vA;
        void main() {
          vec4 mv = viewMatrix * vec4(position, 1.0);
          vA = clamp(life, 0.0, 1.0);
          gl_PointSize = clamp(uScale * (0.35 + 1.1 * (1.0 - vA)) / max(-mv.z, 1.0), 1.0, 20.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(vec3(0.84, 0.89, 0.92), 0.30 * vA * smoothstep(0.5, 0.0, r));
        }`,
    }));
    this.points.frustumCulled = false;
  }

  emit(count, x, y, strength) {
    for (let i = 0; i < count; i++) {
      const j = this.next; this.next = (j + 1) % this.n;
      const side = Math.random() < 0.5 ? -1 : 1, r = Math.random();
      this.p.set([x - r * 9, y + Math.random(), side * (0.8 + r * 3.4)], j * 3);
      this.v.set([-2 + Math.random() * 3, strength * (0.5 + Math.random()), side * (1 + Math.random() * strength * 0.7)], j * 3);
      this.life[j] = 0.7 + Math.random() * 0.5;
    }
  }

  update(dt, shipSpeed, wx, wz) {
    for (let j = 0; j < this.n; j++) {
      if (this.life[j] <= 0) continue;
      this.life[j] -= dt * 0.55;
      const o = j * 3;
      this.v[o] += (wx * 0.5 - shipSpeed - this.v[o]) * dt * 0.7;
      this.v[o + 2] += (wz * 0.5 - this.v[o + 2]) * dt * 0.7;
      this.v[o + 1] -= 7 * dt;
      for (let c = 0; c < 3; c++) this.p[o + c] += this.v[o + c] * dt;
      if (this.life[j] <= 0) this.p[o + 1] = -999;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.life.needsUpdate = true;
  }
}
