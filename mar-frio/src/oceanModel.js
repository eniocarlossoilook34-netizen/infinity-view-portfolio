/**
 * oceanModel.js — estado de mar como soma de ondas de Gerstner (4 a 8 componentes).
 *
 * Este arquivo não depende do Three.js: roda no navegador e no Node (ver tests/).
 * A mesma formulação existe em dois lugares, alimentada pelos mesmos coeficientes:
 *   - CPU: Ocean.sample*, usada pela dinâmica do navio;
 *   - GPU: WAVE_GLSL, usada pelo shader da água.
 *
 * Convenções (SI, águas profundas):
 *   referencial que translada com o navio: +x = proa, +y = cima, +z = boreste
 *   theta  = k·(D·x0) + fase
 *   X      = x0 − a·D·sen(theta)       (deslocamento horizontal)
 *   eta    =      a·cos(theta)         (elevação)
 *   omega² = g·k                       (dispersão em águas profundas)
 *   direção mu: 0° = mar de popa, 90° = través, 180° = mar de proa
 */

export const G = 9.81;
export const MAX_WAVES = 8;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/**
 * Hs e Tp a partir de vento e fetch: leis de crescimento do JONSWAP
 * (forma do Shore Protection Manual, 1984), limitadas ao mar plenamente desenvolvido.
 * Simplificação: usa U10 diretamente em lugar do vento ajustado U_A.
 */
export function windSea(U10, fetchKm) {
  const chi = (G * fetchKm * 1000) / (U10 * U10);
  const hs = Math.min(0.0016 * Math.sqrt(chi), 0.2433);
  const tp = Math.min(0.2857 * Math.cbrt(chi), 8.134);
  return { Hs: (hs * U10 * U10) / G, Tp: (tp * U10) / G };
}

/** Densidade espectral JONSWAP (forma relativa; a energia é normalizada depois). */
export function jonswap(f, fp, gamma = 3.3) {
  const sigma = f <= fp ? 0.07 : 0.09;
  const r = Math.exp(-((f - fp) ** 2) / (2 * sigma * sigma * fp * fp));
  return f ** -5 * Math.exp(-1.25 * (fp / f) ** 4) * gamma ** r;
}

/** Fração de cristas espumantes, Monahan & O'Muircheartaigh (1980). */
export function whitecapFraction(U10) {
  return Math.min(3.84e-6 * U10 ** 3.41, 0.25);
}

/** z tal que P(N(0,1) > z) = p. Aproximação 26.2.23 de Abramowitz & Stegun. */
export function normalUpperQuantile(p) {
  const t = Math.sqrt(-2 * Math.log(Math.min(Math.max(p, 1e-9), 0.5)));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) /
    (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3);
}

// Espalhamento direcional determinístico (graus) e fases iniciais fixas:
// a cena é reproduzível entre recarregamentos.
const SPREAD = [6, -13, 0, 21, -29, 34, -42, 15];
const PHASE0 = [0.4, 2.1, 4.9, 1.3, 5.6, 3.2, 0.9, 4.1];

/** Discretiza o espectro em N componentes que preservam m0 = Hs²/16. */
export function buildComponents({ Hs, Tp, dirDeg, count }) {
  const fp = 1 / Tp;
  const lo = 0.74, hi = 2.7; // faixa em múltiplos de fp
  const ratio = (hi / lo) ** (1 / count);
  const comps = [];
  let m0 = 0;
  for (let i = 0; i < count; i++) {
    const f0 = fp * lo * ratio ** i;
    const f1 = f0 * ratio;
    // Integra o espectro na faixa: 4 pontos bastam para não perder o pico.
    let energy = 0, moment = 0;
    for (let j = 0; j < 4; j++) {
      const f = f0 + ((j + 0.5) / 4) * (f1 - f0);
      const e = jonswap(f, fp) * (f1 - f0) / 4;
      energy += e;
      moment += e * f;
    }
    const omega = TAU * (moment / energy); // frequência média da faixa
    m0 += energy;
    comps.push({
      a: energy, // temporário: energia relativa
      k: (omega * omega) / G,
      dir: (dirDeg + SPREAD[i]) * DEG,
    });
  }
  const target = (Hs * Hs) / 16;
  for (const c of comps) c.a = Math.sqrt(2 * c.a * (target / m0));
  return comps;
}

const sinc = (x) => (Math.abs(x) < 1e-5 ? 1 : Math.sin(x) / x);

export class Ocean {
  constructor(params) {
    this.params = {
      U10: 17, fetchKm: 90, auto: true, Hs: 2.6, Tp: 7, dirDeg: 150, count: 8, ...params,
    };
    // Dados planos, enviados diretamente como uniforms vec4[8].
    this.waveA = new Float32Array(MAX_WAVES * 4); // Dx, Dz, k, a
    this.waveB = new Float32Array(MAX_WAVES * 4); // omega, fase, 0, 0
    this.state = Array.from({ length: MAX_WAVES }, (_, i) => ({
      a: 0, k: 0.1, dir: 0, phase: PHASE0[i], omega: 1,
    }));
    this.chop = 1;
    this.foamThreshold = 0;
    this.setParams({});
    this.snap();
  }

  setParams(patch) {
    Object.assign(this.params, patch);
    const p = this.params;
    if (p.auto) Object.assign(p, windSea(p.U10, p.fetchKm));
    this.target = buildComponents(p);
  }

  /** Aplica o alvo imediatamente (início e testes). */
  snap() {
    this.#blend(1);
    this.#pack();
  }

  /**
   * Avança as fases. No referencial do navio, a taxa de fase é a frequência de
   * encontro: omega_e = omega − k·U·cos(mu). Integrar a fase (em vez de usar
   * omega·t) evita saltos quando os parâmetros mudam.
   */
  update(dt, shipSpeed = 0) {
    this.#blend(1 - Math.exp(-dt / 1.2));
    for (const s of this.state) {
      const omegaE = s.omega - s.k * shipSpeed * Math.cos(s.dir);
      s.phase = (s.phase - omegaE * dt) % TAU;
    }
    this.#pack();
  }

  #blend(r) {
    this.state.forEach((s, i) => {
      const t = this.target[i];
      if (!t) { s.a += (0 - s.a) * r; return; }
      if (s.a < 1e-4) { s.k = t.k; s.dir = t.dir; }
      s.a += (t.a - s.a) * r;
      s.k += (t.k - s.k) * r;
      const d = Math.atan2(Math.sin(t.dir - s.dir), Math.cos(t.dir - s.dir));
      s.dir += d * r;
      s.omega = Math.sqrt(G * s.k);
    });
  }

  #pack() {
    let steep = 0, varSteep = 0;
    for (const s of this.state) {
      steep += s.k * s.a;
      varSteep += (s.k * s.a) ** 2 / 2;
    }
    // Soma(k·a) >= 1 pode dobrar a superfície sobre si mesma (jacobiano < 0).
    this.steepnessSum = steep;
    this.chop = steep > 0.92 ? 0.92 / steep : 1;
    // Limiar de espuma: J ~ gaussiano com média 1 e desvio sigmaJ; escolhe-se o
    // quantil que reproduz a cobertura empírica de Monahan para o vento atual.
    this.sigmaJ = Math.max(this.chop * Math.sqrt(varSteep), 1e-4);
    this.foamThreshold =
      1 - normalUpperQuantile(whitecapFraction(this.params.U10)) * this.sigmaJ;

    this.state.forEach((s, i) => {
      const o = i * 4;
      this.waveA[o] = Math.cos(s.dir);
      this.waveA[o + 1] = Math.sin(s.dir);
      this.waveA[o + 2] = s.k;
      this.waveA[o + 3] = s.a;
      this.waveB[o] = s.omega;
      this.waveB[o + 1] = s.phase;
    });
  }

  /** Partícula de rótulo (x0,z0): posição, gradiente, jacobiano e velocidade orbital. */
  evaluate(x0, z0) {
    const c = this.chop;
    let X = x0, Z = z0, eta = 0, Xx = 1, Zz = 1, Xz = 0, ex = 0, ez = 0, u = 0, v = 0, w = 0;
    for (const s of this.state) {
      const dx = Math.cos(s.dir), dz = Math.sin(s.dir);
      const th = s.k * (dx * x0 + dz * z0) + s.phase;
      const S = Math.sin(th), C = Math.cos(th), ka = s.k * s.a;
      X -= c * s.a * dx * S;
      Z -= c * s.a * dz * S;
      eta += s.a * C;
      Xx -= c * ka * dx * dx * C;
      Zz -= c * ka * dz * dz * C;
      Xz -= c * ka * dx * dz * C;
      ex -= ka * dx * S;
      ez -= ka * dz * S;
      const aw = s.a * s.omega;
      u += aw * dx * C;
      w += aw * dz * C;
      v += aw * S;
    }
    const J = Xx * Zz - Xz * Xz;
    return {
      X, Z, eta, J,
      slopeX: (ex * Zz - ez * Xz) / J,
      slopeZ: (ez * Xx - ex * Xz) / J,
      u, v, w,
    };
  }

  /** Inverte x0 -> X por ponto fixo: qual partícula está sob o ponto (x,z)? */
  invert(x, z, iterations = 5) {
    let x0 = x, z0 = z;
    for (let n = 0; n < iterations; n++) {
      let ox = 0, oz = 0;
      for (const s of this.state) {
        const dx = Math.cos(s.dir), dz = Math.sin(s.dir);
        const S = Math.sin(s.k * (dx * x0 + dz * z0) + s.phase) * s.a * this.chop;
        ox += dx * S;
        oz += dz * S;
      }
      x0 = x + ox;
      z0 = z + oz;
    }
    return [x0, z0];
  }

  /** Superfície no ponto fixo (x,z). */
  sample(x, z) {
    return this.evaluate(...this.invert(x, z));
  }

  /**
   * Elevação efetiva sentida por um trecho do casco com pegada lx × lz e calado T.
   * Cada componente é atenuada pela média espacial (sinc) e pelo decaimento da
   * pressão com a profundidade (efeito Smith, e^{−kT}). Sem isso, ondas curtas
   * "empurrariam" o navio inteiro. Devolve também a 1ª e a 2ª derivadas no tempo.
   */
  sampleHull(x, z, lx, lz, draft) {
    const [x0, z0] = this.invert(x, z);
    let eta = 0, vel = 0, acc = 0;
    for (const s of this.state) {
      const dx = Math.cos(s.dir), dz = Math.sin(s.dir);
      const th = s.k * (dx * x0 + dz * z0) + s.phase;
      const f = s.a * Math.exp(-s.k * draft) *
        sinc((s.k * dx * lx) / 2) * sinc((s.k * dz * lz) / 2);
      eta += f * Math.cos(th);
      vel += f * s.omega * Math.sin(th);
      acc -= f * s.omega * s.omega * Math.cos(th);
    }
    return { eta, vel, acc };
  }

  /** Período de encontro da componente mais energética. */
  encounterPeriod(shipSpeed) {
    const s = this.state.reduce((m, c) => (c.a > m.a ? c : m));
    const we = Math.abs(s.omega - s.k * shipSpeed * Math.cos(s.dir));
    return we < 1e-3 ? Infinity : TAU / we;
  }
}

/** Versão GLSL de Ocean.evaluate. `cut` é o tamanho da amostra local (m), para antialiasing. */
export const WAVE_GLSL = /* glsl */ `
#define N_WAVES ${MAX_WAVES}
uniform vec4 uWaveA[N_WAVES]; // Dx, Dz, k, a
uniform vec4 uWaveB[N_WAVES]; // omega, fase
uniform float uChop;

struct Surf { vec3 disp; vec2 slope; float J; vec3 vel; float lost; };

Surf gerstner(vec2 p, float cut) {
  vec3 d = vec3(0.0), vel = vec3(0.0);
  float Xx = 1.0, Zz = 1.0, Xz = 0.0, ex = 0.0, ez = 0.0, lost = 0.0;
  for (int i = 0; i < N_WAVES; i++) {
    vec2 D = uWaveA[i].xy;
    float k = uWaveA[i].z;
    // Remove componentes que a malha ou o pixel não conseguem representar.
    float keep = 1.0 - smoothstep(0.9, 2.4, k * cut);
    float a = uWaveA[i].w * keep;
    float th = k * dot(D, p) + uWaveB[i].y;
    float S = sin(th), C = cos(th), ka = k * a;
    d.xz -= uChop * a * D * S;
    d.y += a * C;
    Xx -= uChop * ka * D.x * D.x * C;
    Zz -= uChop * ka * D.y * D.y * C;
    Xz -= uChop * ka * D.x * D.y * C;
    ex -= ka * D.x * S;
    ez -= ka * D.y * S;
    vel += a * uWaveB[i].x * vec3(D.x * C, S, D.y * C);
    float kl = k * uWaveA[i].w * (1.0 - keep);
    lost += 0.5 * kl * kl;
  }
  float J = Xx * Zz - Xz * Xz;
  vec2 slope = vec2(ex * Zz - ez * Xz, ez * Xx - ex * Xz) / max(J, 0.05);
  return Surf(d, slope, J, vel, lost);
}
`;
