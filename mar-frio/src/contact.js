/**
 * contact.js — contato visual entre casco e mar: linha d'água instantânea, faixa molhada,
 * espuma carregada para ré e imagem espelhada do navio. Nada aqui realimenta a dinâmica.
 */
import * as THREE from 'three';
import { HULL } from './shipModel.js';

const N = 48;                    // seções por bordo
export const CONTACT_X0 = -48, CONTACT_LEN = 96;
const DX = CONTACT_LEN / N;
const DRAIN = 7;                 // s, tempo de escorrimento da película de água
const FOAM_LIFE = 6;             // s

/** Meia-boca na flutuação, igual à do casco e à do shader. */
const halfBeam = (x) => {
  const s = (2 * x) / HULL.L, c = (v) => Math.min(Math.max(v, 0), 1);
  return (HULL.B / 2) * (1 - c((s - 0.2) / 0.8) ** 2.2) * (1 - 0.22 * c((-s - 0.55) / 0.45) ** 2);
};

/** Textura N×2 (bombordo, boreste): R = altura molhada, G = espuma, B = linha d'água local. */
export class HullContact {
  constructor() {
    this.half = new Uint16Array(N * 2 * 4);
    this.texture = new THREE.DataTexture(this.half, N, 2, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.level = new Float32Array(N * 2);
    this.wet = new Float32Array(N * 2).fill(-9);
    this.foam = new Float32Array(N * 2);
    this.next = new Float32Array(N * 2);
    this.bow = 1;                // 1 = proa imersa, 0 = proa fora da água
    this.ready = false;
    this.wait = 0;
  }

  /** Atualiza a no máximo 30 Hz: a textura é suave e o custo cai pela metade. */
  update(step, ocean, ship) {
    this.wait += step;
    if (this.wait < 1 / 31) return;
    const dt = this.wait; this.wait = 0;
    const sp = Math.min(Math.max(ship.V, 0) / 7, 1.3);
    const shift = Math.min((Math.max(ship.V, 0) * dt) / DX, 1);
    const drain = Math.exp(-dt / DRAIN), fade = Math.exp(-dt / FOAM_LIFE);
    for (let row = 0; row < 2; row++) {
      const side = row ? 1 : -1;
      for (let i = 0; i < N; i++) {
        const o = row * N + i, x = CONTACT_X0 + (i + 0.5) * DX;
        const xh = Math.min(Math.max(x, -HULL.L / 2), HULL.L / 2), z = side * halfBeam(xh);
        // Onda de proa sobe no costado
        const bow = 1.3 * sp * sp * Math.exp(-(((xh - 39) / 6) ** 2)) * this.bow;
        const y = ocean.evaluate(...ocean.invert(xh, z, 3)).eta - (ship.heave + xh * ship.pitch - z * ship.roll) + bow;
        const rate = this.ready ? (y - this.level[o]) / dt : 0;
        this.level[o] = y;
        this.wet[o] = Math.max(y + 0.12 * Math.max(rate, 0), y + (this.wet[o] - y) * drain);
        // Espuma: nasce na proa e onde a água bate, e vai para ré com o escoamento
        const ahead = i < N - 1 ? this.foam[o + 1] : 0;
        const born = 1.1 * sp * Math.min(Math.max((xh - 30) / 12, 0), 1) * this.bow + 0.35 * Math.max(Math.abs(rate) - 0.9, 0);
        const f = (this.foam[o] + (ahead - this.foam[o]) * shift) * fade + born * dt * 1.6;
        this.next[o] = Math.min(f, 1.5);
      }
    }
    [this.foam, this.next] = [this.next, this.foam];
    const dip = (this.level[N - 3] + this.level[2 * N - 3]) / 2;
    const target = Math.min(Math.max((dip + HULL.T) / (0.8 * HULL.T), 0), 1);
    this.bow += (target - this.bow) * Math.min(dt * 3, 1);
    this.ready = true;
    this.upload();
  }

  upload() {
    const h = THREE.DataUtils.toHalfFloat;
    for (let o = 0; o < 2 * N; o++) {
      this.half[o * 4] = h(this.wet[o]); this.half[o * 4 + 1] = h(this.foam[o]); this.half[o * 4 + 2] = h(this.level[o]);
    }
    this.texture.needsUpdate = true;
  }
}

/** Faz o material do casco responder à água: molha, escurece, brilha e escorre. */
export function wetHull(material, texture, noise) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uContact = { value: texture };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHull;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vHull;
uniform sampler2D uContact;
${noise}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
float hullWet = 0.0;
{
  vec4 k = texture2D(uContact, vec2((vHull.x - ${CONTACT_X0.toFixed(1)}) / ${CONTACT_LEN.toFixed(1)}, vHull.z > 0.0 ? 0.75 : 0.25));
  float fine = noised(vec2(vHull.x * 1.5, vHull.y * 0.5)).x;
  float wide = noised(vec2(vHull.x * 0.55, vHull.y * 0.2 + 4.0)).x;
  float drip = (fine * 0.45 + wide * 0.9 - 0.68);
  float over = k.r + drip * (0.35 + 0.45 * max(k.r - k.b, 0.0)) - vHull.y;
  hullWet = smoothstep(-0.25, 0.45, over);
  // Filetes que descem enquanto a película escorre
  float up = max(vHull.y - k.b, 0.0);
  float rill = smoothstep(0.62, 0.86, noised(vec2(vHull.x * 5.0, vHull.y * 0.5)).x) * hullWet * smoothstep(0.2, 1.0, up);
  diffuseColor.rgb *= mix(1.0, 0.64, hullWet);
  // Espuma agarrada logo acima da linha d'água
  float lace = noised(vec2(vHull.x * 1.7, vHull.y * 2.6)).x * 0.6 + noised(vHull.xy * 6.5).x * 0.4;
  float film = smoothstep(0.42, 0.72, lace + 0.42 * exp(-up / (0.10 + 0.40 * k.g)) - 0.22) * exp(-up / (0.16 + 0.55 * k.g)) * min(0.45 + k.g, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.79, 0.81), clamp(film + rill * 0.16, 0.0, 0.9));
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.2, hullWet * 0.85);');
  };
}

/** Imagem do navio visto por baixo do plano médio da água, com a câmera sempre enquadrando o casco. */
export class ShipMirror {
  constructor(lowPower) {
    const w = lowPower ? 512 : 768;
    this.target = new THREE.WebGLRenderTarget(w, w * 0.625, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.camera = new THREE.PerspectiveCamera(50, 1.6, 1, 2000);
    this.matrix = new THREE.Matrix4();
    this.clear = new THREE.Color();
  }

  render(renderer, scene, viewer, hidden) {
    const cam = this.camera, p = viewer.position;
    cam.position.set(p.x, -Math.max(p.y, 1), p.z);
    cam.lookAt(0, 9, 0);
    const d = Math.max(Math.hypot(p.x, cam.position.y - 9, p.z), 1);
    cam.fov = THREE.MathUtils.clamp((2 * Math.atan(33 / Math.max(d - 12, 1)) * 180) / Math.PI, 4, 110);
    cam.near = Math.max(d - 90, 0.5); cam.far = d + 120;
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    this.matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    const was = hidden.map((o) => o.visible), alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    hidden.forEach((o) => { o.visible = false; });
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, alpha);
    hidden.forEach((o, i) => { o.visible = was[i]; });
  }
}
