/** shaders.js — GLSL da água, do céu e das montanhas. */
import { WAVE_GLSL } from './oceanModel.js';
import { WAKE_GAIN } from './cfdData.js';
import { HULL } from './shipModel.js';
import { CONTACT_X0, CONTACT_LEN } from './contact.js';

export const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// valor em .x, gradiente em .yz
vec3 noised(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash21(i), b = hash21(i + vec2(1, 0)), c = hash21(i + vec2(0, 1)), d = hash21(i + vec2(1, 1));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y,
              du * (vec2(b - a, c - a) + k * u.yx));
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * noised(p).x;
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3;
    a *= 0.5;
  }
  return s;
}`;

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAG = /* glsl */ `
uniform vec3 uSun, uHorizon;
varying vec3 vDir;
${NOISE_GLSL}
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, vec3(0.13, 0.22, 0.31), 1.0 - exp(-h * 3.4));
  // Camada de nuvens projetada num plano alto
  vec2 q = d.xz / (h + 0.16);
  float c = fbm(q * 1.3 + 3.0);
  c = smoothstep(0.38, 0.72, c + 0.25 * (fbm(q * 4.1) - 0.5));
  float s = max(dot(d, uSun), 0.0);
  vec3 cloud = mix(vec3(0.30, 0.38, 0.44), vec3(0.66, 0.70, 0.72), smoothstep(0.75, 0.3, c));
  cloud += vec3(0.85, 0.42, 0.2) * pow(s, 5.0) * 0.55;
  col = mix(col, cloud, c * 0.8 * smoothstep(0.02, 0.22, h));
  col += vec3(1.0, 0.52, 0.27) * (0.30 * pow(s, 7.0) + 0.55 * pow(s, 60.0)) * (1.0 - 0.55 * c);
  col += vec3(1.0, 0.78, 0.55) * 7.0 * smoothstep(0.99945, 0.9998, s) * (1.0 - 0.8 * c);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export const MOUNTAIN_VERT = /* glsl */ `
varying vec3 vPos, vN;
varying float vDist;
void main() {
  vPos = position;
  vN = normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

export const MOUNTAIN_FRAG = /* glsl */ `
uniform vec3 uSun, uHorizon;
uniform float uFog;
varying vec3 vPos, vN;
varying float vDist;
${NOISE_GLSL}
void main() {
  // Relevo fino: gradiente de ruído em três escalas perturba a normal da malha.
  // A altura entra na coordenada para a textura não esticar nas faces íngremes.
  vec2 q = vPos.xz + vPos.y * vec2(0.45, 0.75 * clamp(vPos.z / 400.0, -1.0, 1.0));
  vec2 g = noised(q * 0.009).yz * 0.30 + noised(q * 0.023 + 4.0).yz * 0.28
         + noised(q * 0.061 + 9.0).yz * 0.24 * exp(-vDist / 4000.0) + noised(q * 0.17).yz * 0.18 * exp(-vDist / 1500.0);
  vec3 n = normalize(vN + vec3(-g.x, 0.0, -g.y));
  float grain = (noised(q * 0.024).x * 0.55 + noised(q * 0.071 + 3.0).x * 0.30 + noised(q * 0.21).x * 0.15);
  // Neve se acumula onde é menos íngreme; perto da água a rocha fica exposta.
  float snow = smoothstep(0.50, 0.70, n.y + (grain - 0.5) * 0.45 + smoothstep(100.0, 700.0, vPos.y) * 0.13);
  snow *= smoothstep(8.0, 75.0, vPos.y + (grain - 0.5) * 80.0);
  vec3 rock = mix(vec3(0.045, 0.055, 0.065), vec3(0.13, 0.135, 0.14), grain);
  vec3 alb = mix(rock, vec3(0.80, 0.86, 0.91), snow);
  float dif = max(dot(n, uSun), 0.0);
  vec3 amb = mix(vec3(0.16, 0.23, 0.31), vec3(0.42, 0.52, 0.61), n.y * 0.5 + 0.5);
  vec3 col = alb * (amb + vec3(1.35, 0.92, 0.66) * dif * 1.25);
  float f = 1.0 - exp(-uFog * uFog * vDist * vDist);
  f = max(f, 0.55 * exp(-max(vPos.y, 0.0) / 60.0)); // névoa baixa junto à água
  gl_FragColor = vec4(mix(col, uHorizon, f), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Esteira de Kelvin por fase estacionária: soma das ondas transversais e
 * divergentes de duas fontes pontuais (proa e popa). Na linha de centro equivale
 * a analyticWake() de cfdData.js. É só visual: não realimenta a dinâmica do navio.
 */
const WAKE_GLSL = /* glsl */ `
uniform float uSpeed;
const float HL = ${(HULL.L / 2).toFixed(1)};
const float HB = ${(HULL.B / 2).toFixed(1)};

vec3 kelvinSource(vec2 q, float cut) { // q = (distância a ré, afastamento lateral)
  float disc = q.x * q.x - 8.0 * q.y * q.y;
  if (q.x < 0.5 || disc <= 0.0) return vec3(0.0);
  float R = sqrt(disc);
  float k0 = 9.81 / (uSpeed * uSpeed);
  float amp = ${WAKE_GAIN.toFixed(2)} * uSpeed * uSpeed / 19.62 / sqrt(1.0 + k0 * length(q));
  amp *= smoothstep(0.0, 0.55, disc / (q.x * q.x)) * exp(-q.x / 900.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    float s = i == 0 ? -2.0 * q.y / (q.x + R) : -(q.x + R) / (4.0 * q.y + 1e-3);
    float sec = sqrt(1.0 + s * s);
    float k = k0 * sec * sec;
    float th = k0 * sec * (q.x + q.y * s) + 0.7853982;
    float w = amp * (i == 0 ? 1.0 : 0.7 * exp(-k * k * 0.5)) * (1.0 - smoothstep(0.9, 2.4, k * cut));
    sum += w * vec3(cos(th), -sin(th) * k0 * sec * vec2(1.0, s));
  }
  return sum;
}
// altura em .x, gradiente em (x,z) em .yz
vec3 shipWake(vec2 p, float cut) {
  if (uSpeed < 0.8) return vec3(0.0);
  float az = abs(p.y), sg = p.y < 0.0 ? -1.0 : 1.0;
  vec3 a = kelvinSource(vec2(HL - p.x, az), cut) + kelvinSource(vec2(-HL - p.x, az), cut);
  return vec3(a.x, -a.y, a.z * sg);
}
float halfBreadth(float x) {
  float s = x / HL;
  float fwd = 1.0 - pow(clamp((s - 0.2) / 0.8, 0.0, 1.0), 2.2);
  float aft = 1.0 - 0.22 * pow(clamp((-s - 0.55) / 0.45, 0.0, 1.0), 2.0);
  return HB * fwd * aft;
}
// Meia-boca no ponto (x, y) do referencial do navio, com lançamento e alargamento da proa.
float hullEdge(float x, float y) {
  float rake = clamp((x / HL - 0.6) / 0.4, 0.0, 1.0);
  float s = clamp((x - rake * rake * (y > 0.0 ? 0.55 : 0.35) * y) / HL, -1.0, 1.0);
  float up = clamp(y / 9.0, 0.0, 1.0);
  float fair = sqrt(max(1.0 - pow(clamp((s - 0.62) / 0.38, 0.0, 1.0), 2.6), 0.0));
  return halfBreadth(s * HL) + 4.3 * pow(clamp((s - 0.3) / 0.6, 0.0, 1.0), 1.3) * pow(up, 1.7) * fair;
}
// Onda de proa: crista que nasce na roda e se abre para os bordos. Empírica, só visual.
uniform float uBow;
float bowWave(vec2 p) {
  float d = HL - p.x, az = abs(p.y);
  if (d < -4.0 || d > 70.0 || az > 34.0) return 0.0;
  float w = 1.3 + 0.055 * max(d, 0.0);
  float q = (az - 1.1 - 0.31 * max(d, 0.0)) / w;
  float amp = min(uSpeed * uSpeed / 19.62 * 1.05, 2.2) * uBow;
  return amp * exp(-q * q) * smoothstep(-2.5, 4.0, d) * exp(-max(d, 0.0) / 17.0) * smoothstep(70.0, 45.0, d);
}`;

export const WATER_VERT = /* glsl */ `
uniform int uMode;
attribute float spacing;
varying vec2 vP;
varying vec3 vWorld;
${WAVE_GLSL}
${WAKE_GLSL}
void main() {
  vP = position.xz;
  Surf s = gerstner(vP, spacing);
  vec3 p = vec3(vP.x, 0.0, vP.y) + s.disp;
  p.y += shipWake(vP, spacing).x;
  if (uMode == 0) p.y += bowWave(p.xz);
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

export const WATER_FRAG = /* glsl */ `
uniform vec3 uSun, uHorizon;
uniform vec2 uDrift, uWind;      // deslocamento acumulado do navio; direção do vento
uniform float uFog, uFoamJ, uSigmaJ, uU10, uTime, uHs;
uniform int uMode;               // 0 realista, 1 altura, 2 inclinação, 3 velocidade orbital
uniform vec2 uRange;
uniform vec3 uRamp[3];
uniform samplerCube uEnv;
uniform mat4 uShipInv, uMirrorVP;
uniform sampler2D uMirror, uContact;
varying vec2 vP;
varying vec3 vWorld;
${NOISE_GLSL}
${WAVE_GLSL}
${WAKE_GLSL}

// Interseção raio-caixa no referencial do navio; devolve distância ou -1.
float box(vec3 o, vec3 d, vec3 c, vec3 h) {
  vec3 m = 1.0 / d, n = m * (o - c), k = abs(m) * h;
  vec3 a = -n - k, b = -n + k;
  float tn = max(max(a.x, a.y), a.z), tf = min(min(b.x, b.y), b.z);
  return (tn > tf || tf < 0.0) ? -1.0 : max(tn, 0.0);
}
// Reflexo: o raio refletido encontra o volume do navio, e esse ponto é lido na imagem
// espelhada. Assim o reflexo acompanha a onda, e não um plano fixo.
vec4 shipReflection(vec3 ro, vec3 rd, float rough) {
  vec3 o = (uShipInv * vec4(ro, 1.0)).xyz, d = mat3(uShipInv) * rd + 1e-5;
  float t = box(o, d, vec3(2.0, 13.0, 0.0), vec3(49.0, 18.0, 6.2));
  if (t < 0.0) return vec4(0.0);
  vec4 c = uMirrorVP * vec4(ro + rd * t, 1.0);
  if (c.w <= 0.0) return vec4(0.0);
  vec2 uv = c.xy / c.w * 0.5 + 0.5;
  vec2 e = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
  return textureLod(uMirror, uv, clamp(rough * (2.0 + t * 0.12), 0.0, 4.0)) * e.x * e.y;
}
// Sombra simplificada: o casco e a superestrutura viram três caixas.
vec4 shipHit(vec3 ro, vec3 rd) {
  vec3 o = (uShipInv * vec4(ro, 1.0)).xyz, d = mat3(uShipInv) * rd + 1e-5;
  float best = 1e9; vec3 col = vec3(0.0);
  float t = box(o, d, vec3(-4.0, 1.5, 0.0), vec3(38.0, 3.6, 6.6));
  if (t >= 0.0) { best = t; col = (o + d * t).y < 0.5 ? vec3(0.05, 0.02, 0.018) : vec3(0.40, 0.085, 0.035); }
  t = box(o, d, vec3(32.0, 3.0, 0.0), vec3(9.0, 4.2, 3.4));
  if (t >= 0.0 && t < best) { best = t; col = vec3(0.42, 0.075, 0.025); }
  t = box(o, d, vec3(-25.0, 11.0, 0.0), vec3(9.0, 7.5, 5.6));
  if (t >= 0.0 && t < best) { best = t; col = vec3(0.42, 0.46, 0.48); }
  return vec4(col, best < 1e8 ? 1.0 : 0.0);
}

vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0) * 2.0;
  return t < 1.0 ? mix(uRamp[0], uRamp[1], t) : mix(uRamp[1], uRamp[2], t - 1.0);
}

void main() {
  float px = max(length(dFdx(vP)), length(dFdy(vP)));
  Surf s = gerstner(vP, px * 0.7);
  vec3 wk = shipWake(vP, px * 0.7);
  vec2 slope = s.slope + wk.yz;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  float fog = 1.0 - exp(-uFog * uFog * dist * dist);
  vec3 col;

  if (uMode > 0) {
    // Visualização científica: só as grandezas do modelo, sem ruído decorativo.
    float q = uMode == 1 ? s.disp.y + wk.x : uMode == 2 ? length(slope) : length(s.vel);
    col = ramp((q - uRange.x) / (uRange.y - uRange.x));
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
    col *= 0.72 + 0.34 * clamp(dot(n, normalize(vec3(-0.6, 0.7, 0.35))), 0.0, 1.0);
    // Isolinhas a cada 1/8 da faixa
    float u = (q - uRange.x) / (uRange.y - uRange.x) * 8.0;
    float w = fwidth(u);
    float line = 1.0 - smoothstep(0.0, 1.4 * w, abs(fract(u - 0.5) - 0.5));
    col = mix(col, vec3(0.75, 0.82, 0.85), line * 0.30 * (1.0 - smoothstep(0.15, 0.5, w)));
    col = mix(col, uHorizon * 0.35, fog);
  } else {
    // Ondulação capilar/curta: ruído decorativo, fora do modelo físico.
    vec2 P = vP + uDrift;
    float gust = clamp(uU10 / 18.0, 0.15, 1.5);
    vec2 W = uWind;
    float lost = s.lost;
    vec2 rip = vec2(0.0);
    mat2 rot = mat2(W.x, -W.y, W.y, W.x);
    float fr = 0.22, am = 0.085;
    for (int i = 0; i < 4; i++) {
      vec2 q = rot * P;
      q.x = q.x - uTime * (1.6 / sqrt(fr * 3.0));
      vec3 nz = noised(vec2(q.x * 1.35, q.y * 0.75) * fr + float(i) * 17.7);
      float keep = 1.0 - smoothstep(0.25, 0.9, px * fr);
      rip += (nz.yz * vec2(1.35, 0.75)) * rot * am * keep;
      lost += am * am * (1.0 - keep) * 0.7;
      rot = mat2(0.80, -0.60, 0.60, 0.80) * rot;
      if (i == 1) rot = mat2(0.36, 0.93, -0.93, 0.36) * rot;
      fr *= 2.6; am *= 0.80;
    }
    slope += rip * gust;
    vec2 wp = vWorld.xz;
    float bw = bowWave(wp);
    slope += (vec2(bowWave(wp + vec2(0.4, 0.0)), bowWave(wp + vec2(0.0, 0.4))) - bw) / 0.4;
    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
    float nv = max(dot(N, V), 0.02);
    float rough = clamp(sqrt(0.0025 + lost * gust * 1.4), 0.05, 0.6);

    vec3 R = reflect(-V, N);
    R.y = abs(R.y) + rough * 0.12;
    R = normalize(R);
    vec3 env = textureLod(uEnv, R, rough * 7.0).rgb;
    float near = 1.0 - smoothstep(160.0, 260.0, length(vP));
    if (near > 0.0) {
      vec4 hit = shipReflection(vWorld, R, rough) * near;
      env = env * (1.0 - hit.a) + hit.rgb;
    }
    float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0) / (1.0 + 6.0 * rough);

    // Corpo da água: escuro nos cavados, verde-azulado translúcido nas cristas.
    float crest = smoothstep(-0.4, 1.0, s.disp.y / (0.6 * max(uHs, 0.2)));
    float back = pow(max(dot(-V, normalize(uSun + N * 0.35)), 0.0), 3.0);
    vec3 body = vec3(0.007, 0.030, 0.040)
      + vec3(0.012, 0.070, 0.075) * crest * (0.45 + 0.55 * nv)
      + vec3(0.03, 0.16, 0.14) * crest * back;

    vec3 H = normalize(uSun + V);
    float a2 = max(rough * rough, 0.004); a2 *= a2;
    float nh = max(dot(N, H), 0.0), dn = nh * nh * (a2 - 1.0) + 1.0;
    float nl = max(dot(N, uSun), 0.0);
    float vh = max(dot(V, H), 0.0);
    float spec = a2 / (3.1416 * dn * dn) * (0.02 + 0.98 * pow(1.0 - vh, 5.0)) * nl / (4.0 * max(nv, 0.12) * max(nl, 0.12));
    float shade = near > 0.0 ? 1.0 - 0.85 * shipHit(vWorld, uSun).a * near : 1.0;
    vec3 sun = vec3(1.0, 0.62, 0.38) * 5.0;

    // Espuma: jacobiano da superfície abaixo do limiar estatístico (whitecapping).
    float tex = noised(P * 0.9).x * 0.45 + noised(P * 2.7 + 9.0).x * 0.33 + noised(P * 7.5).x * 0.22;
    vec2 ws = mat2(W.x, -W.y, W.y, W.x) * P;
    float streak = noised(vec2(ws.x * 0.03, ws.y * 0.35)).x * 0.62 + noised(vec2(ws.x * 0.09, ws.y * 1.1) + 5.0).x * 0.38;
    float br = smoothstep(uFoamJ + 0.9 * uSigmaJ, uFoamJ - 0.7 * uSigmaJ, s.J);
    float foam = smoothstep(0.66, 1.12, br * 0.72 + tex * 0.80) * 0.95;
    foam += smoothstep(0.52, 0.75, streak) * smoothstep(0.35, 0.7, tex) * smoothstep(9.0, 26.0, uU10) * 0.30;

    // Espuma gerada pelo navio: empírica, só visual.
    float sp = clamp(uSpeed / 7.0, 0.0, 1.3);
    float aft = -HL - vP.x;
    float az = abs(vP.y);
    float turb = 0.0;
    if (aft > -3.0) {
      float wd = 5.5 + 0.055 * aft;
      turb = smoothstep(wd, wd * 0.45, az) * exp(-aft / 170.0) * smoothstep(-3.0, 3.0, aft);
    }
    // Distância até o costado no referencial do navio: a espuma segue a linha d'água real.
    vec3 pl = (uShipInv * vec4(vWorld, 1.0)).xyz;
    float side = abs(pl.z) - hullEdge(pl.x, pl.y);
    float along = smoothstep(HL + 3.0, HL - 1.0, pl.x) * smoothstep(-HL - 2.0, -HL + 3.0, pl.x);
    float bowDist = HL - pl.x, wz = abs(wp.y);
    float fresh = near > 0.0 ? texture2D(uContact, vec2((pl.x - ${CONTACT_X0.toFixed(1)}) / ${CONTACT_LEN.toFixed(1)}, pl.z > 0.0 ? 0.75 : 0.25)).g : 0.0;
    float out1 = max(side, 0.0);
    float skirt = exp(-out1 / (0.35 + 1.1 * fresh + 0.028 * max(bowDist, 0.0) * min(sp, 1.0))) * along * (0.42 + 0.75 * fresh);
    float arm = exp(-pow((wz - 1.4 - 0.31 * bowDist) / (0.9 + 0.04 * max(bowDist, 0.0)), 2.0))
              * exp(-bowDist / 42.0) * smoothstep(-1.0, 1.5, bowDist) * uBow;
    foam += smoothstep(0.42, 0.85, (turb + arm * (0.85 + 0.45 * exp(-max(bowDist, 0.0) / 14.0))) * min(sp * 1.25, 1.2) + tex * 0.46 - 0.04) * min(sp * 1.6, 1.0);
    foam += smoothstep(0.40, 0.88, skirt + tex * 0.55 - 0.10) * near;
    // Fio contínuo de espuma no encontro com a chapa
    foam += exp(-out1 / 0.22) * along * (0.35 + 0.5 * tex) * near;
    foam = clamp(foam, 0.0, 1.0) * (1.0 - 0.6 * smoothstep(300.0, 2500.0, dist));

    float ao = 1.0 - 0.55 * exp(-out1 / 2.2) * along;
    col = mix(body * ao, env, clamp(F, 0.0, 1.0)) + sun * min(spec, 6.0) * shade;
    vec3 foamCol = vec3(0.72, 0.78, 0.81) * (vec3(0.42, 0.50, 0.56) + vec3(0.9, 0.62, 0.44) * nl * shade) * ao;
    col = mix(col, foamCol, foam * 0.9);
    col = mix(col, uHorizon, fog);
  }
  gl_FragColor = vec4(col, 1.0);
  if (uMode == 0) {
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}`;
