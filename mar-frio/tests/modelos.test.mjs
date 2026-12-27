// node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ocean, windSea, buildComponents, whitecapFraction, normalUpperQuantile, G } from '../src/oceanModel.js';
import { Ship, HULL, equilibriumSpeed } from '../src/shipModel.js';
import { analyticCp, analyticWake, parseDataset, rmse } from '../src/cfdData.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);

test('mar de vento: valores plausíveis e limite plenamente desenvolvido', () => {
  const a = windSea(15, 50);
  assert.ok(a.Hs > 1.4 && a.Hs < 2.2, `Hs=${a.Hs}`);
  const inf = windSea(15, 1e6);
  near(inf.Hs, (0.2433 * 225) / G, 1e-9, 'Hs limite');
});

test('energia discreta preserva m0 = Hs²/16 para 4 a 8 componentes', () => {
  for (let count = 4; count <= 8; count++) {
    const m0 = buildComponents({ Hs: 3, Tp: 8, dirDeg: 180, count }).reduce((s, c) => s + c.a ** 2 / 2, 0);
    near(m0, 9 / 16, 1e-9, `m0 N=${count}`);
  }
});

test('gradiente e jacobiano analíticos batem com diferenças finitas', () => {
  const o = new Ocean({ U10: 20 }); o.update(3.7, 5);
  const h = 1e-3;
  for (const [x, z] of [[0, 0], [31, -12], [-77, 45]]) {
    const s = o.sample(x, z);
    near(s.X, x, 0.02, 'inversão');
    const X = s.X, Z = s.Z;
    const e = (dx, dz) => o.evaluate(...o.invert(X + dx, Z + dz, 60)).eta;
    near(s.slopeX, (e(h, 0) - e(-h, 0)) / (2 * h), 1e-4, 'slopeX');
    near(s.slopeZ, (e(0, h) - e(0, -h)) / (2 * h), 1e-4, 'slopeZ');
    const p = (dx, dz) => o.evaluate(x + dx, z + dz);
    const a = p(h, 0), b = p(-h, 0), c = p(0, h), d = p(0, -h);
    const J = ((a.X - b.X) * (c.Z - d.Z) - (c.X - d.X) * (a.Z - b.Z)) / (4 * h * h);
    near(p(0, 0).J, J, 1e-4, 'J');
  }
});

test('velocidade orbital é a derivada temporal da posição da partícula', () => {
  const o = new Ocean({}); const h = 1e-3;
  const a = o.evaluate(12, 7); o.update(h, 0); const m = o.evaluate(12, 7); o.update(h, 0);
  const b = o.evaluate(12, 7);
  near(m.v, (b.eta - a.eta) / (2 * h), 1e-3, 'v');
  near(m.u, (b.X - a.X) / (2 * h) / o.chop, 1e-3, 'u');
});

test('superfície nunca se dobra, mesmo com Hs/Tp irreais', () => {
  const o = new Ocean({ auto: false, Hs: 7, Tp: 4 });
  assert.ok(o.chop < 1);
  for (let i = 0; i < 4000; i++) assert.ok(o.evaluate(i * 1.7, i * 0.9).J > 0);
});

test('cobertura de espuma fica na ordem da lei empírica', () => {
  const o = new Ocean({ U10: 18, fetchKm: 90 });
  let n = 0; const N = 60000;
  for (let i = 0; i < N; i++) if (o.evaluate(i * 7.13, (i * 3.77) % 5000).J < o.foamThreshold) n++;
  const W = whitecapFraction(18);
  assert.ok(n / N > W / 3 && n / N < W * 3, `${n / N} vs ${W}`);
  near(normalUpperQuantile(0.025), 1.96, 2e-3, 'quantil');
});

// Onda regular única para testar a resposta do navio.
function regular(lambda, a, dirDeg) {
  const o = new Ocean({ dirDeg });
  o.state.forEach((s, i) => { s.a = i ? 0 : a; s.k = (2 * Math.PI) / lambda; s.dir = (dirDeg * Math.PI) / 180; });
  o.target = o.state.map((s) => ({ a: s.a, k: s.k, dir: s.dir })); o.snap();
  o.params.Hs = 0;
  return o;
}
function respond(o, V = 0, T = 300) {
  const ship = new Ship(); ship.orderKnots = V; ship.V = V * 0.514444;
  const max = { heave: 0, pitch: 0, roll: 0 }; const dt = 1 / 120;
  for (let t = 0; t < T; t += dt) {
    o.update(dt, ship.V); ship.step(dt, o);
    if (t > T * 0.7) for (const k in max) max[k] = Math.max(max[k], Math.abs(ship[k]));
  }
  return max;
}

test('onda muito longa: o navio acompanha a superfície (RAO -> 1)', () => {
  const lam = 1500, a = 1, ka = (2 * Math.PI * a) / lam;
  const head = respond(regular(lam, a, 180));
  near(head.heave, 1, 0.05, 'heave/a'); near(head.pitch / ka, 1, 0.08, 'pitch/ka'); near(head.roll, 0, 1e-6, 'roll');
  const beam = respond(regular(lam, a, 90));
  near(beam.pitch, 0, 1e-6, 'pitch'); assert.ok(beam.roll / ka > 0.95 && beam.roll / ka < 1.35, `roll/ka=${beam.roll / ka}`);
});

test('onda curta: resposta desprezível', () => {
  const r = respond(regular(20, 0.5, 180));
  assert.ok(r.heave < 0.03 && r.pitch < 0.003, JSON.stringify(r));
});

test('sinais: proa na crista sobe a proa; bombordo na crista desce boreste', () => {
  const s = new Ship();
  const fake = (f) => ({ params: { Hs: 0, dirDeg: 0 }, sampleHull: (x, z) => ({ eta: f(x, z), vel: 0, acc: 0 }) });
  s.step(0.01, fake((x) => x * 0.01)); assert.ok(s.pitch > 0);
  s.step(0.01, fake((x, z) => -z * 0.01)); assert.ok(s.roll > 0);
});

test('em mar calmo o movimento livre decai', () => {
  const s = new Ship(); s.heave = 1; s.pitch = 0.05; s.roll = 0.2;
  const calm = regular(100, 0, 180);
  for (let i = 0; i < 120 * 120; i++) s.step(1 / 120, calm);
  assert.ok(Math.abs(s.heave) < 1e-3 && Math.abs(s.pitch) < 1e-4 && Math.abs(s.roll) < 0.01);
});

test('mar irregular severo permanece limitado', () => {
  for (const dirDeg of [0, 45, 90, 135, 180]) {
    const r = respond(new Ocean({ U10: 28, fetchKm: 300, dirDeg }), 15, 400);
    console.log(dirDeg, r.heave.toFixed(2), 'm', (r.pitch * 57.3).toFixed(1), (r.roll * 57.3).toFixed(1), 'graus');
    assert.ok(r.heave < 8 && r.pitch < 0.3 && r.roll < 0.7);
  }
});

test('mar de proa reduz a velocidade; mar de popa não', () => {
  const V = 12 * 0.514444;
  assert.ok(equilibriumSpeed(V, 3, 180) < V * 0.97);
  near(equilibriumSpeed(V, 3, 0), V, 1e-3, 'popa');
  near(new Ship().froude, V / Math.sqrt(G * HULL.L), 1e-9, 'Fr');
});

test('pressão: estagnação nas extremidades, sucção a meia-nau', () => {
  near(analyticCp(0), 1, 1e-9, 'proa'); assert.ok(analyticCp(0.5) < 0 && analyticCp(0.5) > -0.3);
});

test('dados: exemplos carregam, JSON = CSV, erros são claros', () => {
  const load = (n) => parseDataset(n, readFileSync(new URL(`../data/${n}`, import.meta.url), 'utf8'));
  const j = load('exemplo-sintetico.json'), c = load('exemplo-sintetico.csv');
  assert.deepEqual(j, c); assert.equal(j.synthetic, true);
  assert.ok(rmse(j.wake, (x) => analyticWake(x, j.froude)) > 0);
  assert.throws(() => parseDataset('a.json', '{'), /JSON inválido/);
  assert.throws(() => parseDataset('a.json', '{"pressure":{"x_over_L":[0,1],"cp":[1]}}'), /2 pontos/);
  assert.throws(() => parseDataset('a.csv', 'pressure,0,\npressure,1,2'), /não numérico/);
  assert.throws(() => parseDataset('a.csv', 'constructor,0,1'), /desconhecida/);
});
