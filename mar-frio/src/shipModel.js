/**
 * shipModel.js — resposta do navio às ondas (ROM: modelo de ordem reduzida).
 *
 * Três graus de liberdade massa-mola-amortecedor (heave, pitch, roll), excitados
 * pela hipótese de movimento relativo a partir de 4 sondas no casco:
 *
 *   (m + A)·q'' = c·(q_onda − q) + b·(q_onda' − q') + A·q_onda''
 *
 * Mais um balanço quase-estático de resistência para a velocidade.
 * NÃO resolve Navier-Stokes; ver README, seção "O que o modelo não faz".
 */
import { G } from './oceanModel.js';

export const RHO = 1027; // água do mar fria, kg/m³
const NU = 1.6e-6; // viscosidade cinemática a ~3 °C, m²/s
const KNOT = 0.514444;

export const HULL = {
  L: 90, // comprimento na linha d'água, m
  B: 15, // boca, m
  T: 5, // calado, m
  F: 4.5, // borda-livre a meia-nau, m
  Cb: 0.7, // coeficiente de bloco
  Cw: 0.8, // coeficiente de linha d'água
  Cil: 0.62, // inércia longitudinal da linha d'água / (B·L³/12)
  Cit: 0.7, // inércia transversal da linha d'água / (L·B³/12)
  GM: 1.0, // altura metacêntrica transversal, m
};

function derive(h) {
  const vol = h.L * h.B * h.T * h.Cb;
  const mass = RHO * vol;
  const Awp = h.Cw * h.L * h.B;
  const IL = (h.Cil * h.B * h.L ** 3) / 12;
  const IT = (h.Cit * h.L * h.B ** 3) / 12;
  const kProbe = (RHO * G * Awp) / 4; // rigidez de cada sonda, N/m
  // Braços escolhidos para que 4 molas iguais reproduzam c33, c55 e a parcela de forma de c44.
  const xb = Math.sqrt((2 * IL) / Awp);
  const yb = Math.sqrt((2 * IT) / Awp);
  const rollFactor = h.GM / (IT / vol); // GM/BM: desconta o peso acima da carena
  const c3 = 4 * kProbe;
  const c5 = 2 * kProbe * xb * xb;
  const c4 = 2 * kProbe * yb * yb * rollFactor;
  // Massa adicional: valores típicos de projeto preliminar.
  const A3 = 0.9 * mass;
  const I5 = mass * (0.25 * h.L) ** 2, A5 = 0.8 * I5;
  const I4 = mass * (0.38 * h.B) ** 2, A4 = 0.2 * I4;
  const damp = (zeta, M, c) => 2 * zeta * Math.sqrt(M * c);
  const M3 = mass + A3, M5 = I5 + A5, M4 = I4 + A4;
  const period = (M, c) => 2 * Math.PI * Math.sqrt(M / c);
  return {
    vol, mass, kProbe, xb, yb, rollFactor, c3, c4, c5, A3, A4, A5, M3, M4, M5,
    b3: damp(0.25, M3, c3), b5: damp(0.25, M5, c5), b4: damp(0.08, M4, c4),
    T3: period(M3, c3), T4: period(M4, c4), T5: period(M5, c5),
  };
}

/** Resistência em águas tranquilas, N: atrito ITTC-57 + residual ilustrativa em Fr⁴. */
export function calmResistance(V, h = HULL) {
  if (V < 0.05) return 0;
  const vol = h.L * h.B * h.T * h.Cb;
  const S = 1.7 * h.L * h.T + vol / h.T; // superfície molhada (Denny-Mumford)
  const Re = (V * h.L) / NU;
  const Cf = 0.075 / (Math.log10(Re) - 2) ** 2;
  const Fr = V / Math.sqrt(G * h.L);
  const Cr = 0.0006 + 0.35 * Fr ** 4;
  return 0.5 * RHO * S * V * V * (1.2 * Cf + Cr);
}

/**
 * Resistência adicional em ondas, N: STAWAVE-1 (ITTC), válida para mar de proa
 * até ±45° e Hs <= 2,25·sqrt(L/100), ou ~2,1 m para este casco. Fora dessa faixa
 * (e no fator cos) o resultado é extrapolação ilustrativa.
 */
export function addedResistance(Hs, dirDeg, h = HULL) {
  const head = Math.max(0, -Math.cos((dirDeg * Math.PI) / 180));
  const Lbwl = 0.2 * h.L;
  return ((RHO * G * Hs * Hs * h.B) / 16) * Math.sqrt(h.B / Lbwl) * head;
}

/**
 * Velocidade de equilíbrio com potência efetiva constante: a mesma que daria V0
 * em águas tranquilas. (R(V) + R_onda)·V = R(V0)·V0
 */
export function equilibriumSpeed(V0, Hs, dirDeg) {
  const power = calmResistance(V0) * V0;
  const Raw = addedResistance(Hs, dirDeg);
  let lo = 0, hi = V0;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if ((calmResistance(mid) + Raw) * mid < power) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

export class Ship {
  constructor(hull = HULL) {
    this.hull = hull;
    this.d = derive(hull);
    this.orderKnots = 12;
    this.V = this.orderKnots * KNOT;
    this.heave = this.pitch = this.roll = 0; // m, rad, rad
    this.vHeave = this.vPitch = this.vRoll = 0;
    this.speedTau = 10; // s; aceleração comprimida para a demonstração
    const { xb, yb } = this.d, { L, B } = hull;
    // Pegadas: proa/popa cobrem meia eslora; bordos cobrem a eslora toda.
    this.probes = [
      { id: 'proa', x: xb, z: 0, lx: L / 2, lz: B },
      { id: 'popa', x: -xb, z: 0, lx: L / 2, lz: B },
      { id: 'bombordo', x: 0, z: -yb, lx: L, lz: B / 2 },
      { id: 'boreste', x: 0, z: yb, lx: L, lz: B / 2 },
    ].map((p) => ({ ...p, eta: 0, vel: 0, acc: 0, rel: 0, force: 0 }));
  }

  /** Um passo de tempo (Euler semi-implícito; usar dt <= 1/60 s). */
  step(dt, ocean) {
    const { hull: h, d } = this;
    for (const p of this.probes) {
      Object.assign(p, ocean.sampleHull(p.x, p.z, p.lx, p.lz, h.T));
      // pitch > 0: proa sobe. roll > 0: boreste desce.
      const zHull = this.heave + p.x * this.pitch - p.z * this.roll;
      // O empuxo local não fica negativo (sonda emersa) nem cresce após o convés.
      p.rel = clamp(p.eta - zHull, -h.T, h.F);
      p.force = d.kProbe * p.rel; // variação do empuxo, N
    }
    const [bow, stern, port, stbd] = this.probes;
    const mean = (key) => (bow[key] + stern[key] + port[key] + stbd[key]) / 4;
    const trim = (key) => (bow[key] - stern[key]) / (2 * d.xb);
    const heel = (key) => (port[key] - stbd[key]) / (2 * d.yb);

    const F3 = bow.force + stern.force + port.force + stbd.force +
      d.b3 * (mean('vel') - this.vHeave) + d.A3 * mean('acc');
    const M5 = d.xb * (bow.force - stern.force) +
      d.b5 * (trim('vel') - this.vPitch) + d.A5 * trim('acc');
    const M4 = d.yb * (port.force - stbd.force) * d.rollFactor +
      d.b4 * (heel('vel') - this.vRoll) + d.A4 * heel('acc');

    this.vHeave += (F3 / d.M3) * dt;
    this.vPitch += (M5 / d.M5) * dt;
    this.vRoll += (M4 / d.M4) * dt;
    this.heave += this.vHeave * dt;
    this.pitch += this.vPitch * dt;
    this.roll += this.vRoll * dt;

    const { Hs, dirDeg } = ocean.params;
    const Veq = equilibriumSpeed(this.orderKnots * KNOT, Hs, dirDeg);
    this.V += (Veq - this.V) * (1 - Math.exp(-dt / this.speedTau));
  }

  get froude() { return this.V / Math.sqrt(G * this.hull.L); }
  get knots() { return this.V / KNOT; }
}
