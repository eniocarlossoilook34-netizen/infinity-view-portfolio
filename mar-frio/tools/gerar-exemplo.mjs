// Gera data/exemplo-sintetico.{json,csv}. NÃO é resultado de CFD: são os modelos
// analíticos com perturbações inventadas, só para demonstrar o formato e a comparação.
import { writeFileSync } from 'node:fs';
import { analyticCp, analyticWake } from '../src/cfdData.js';

const froude = 0.21;
const r = (v, n = 5) => Number(v.toFixed(n));
const xs = Array.from({ length: 41 }, (_, i) => r(i / 40, 4));
const cp = xs.map((x) => r(
  analyticCp(x) * (x > 0.9 ? 1 - 7.5 * (x - 0.9) : 1) // recuperação incompleta na popa
  - 0.09 * Math.exp(-(((x - 0.18) / 0.06) ** 2)) - 0.07 * Math.exp(-(((x - 0.8) / 0.07) ** 2)), 4));
const ws = Array.from({ length: 121 }, (_, i) => r(i * 0.02, 4));
const wake = ws.map((x) => r(0.85 * Math.exp(-0.18 * x) * analyticWake(x * 0.985 + 0.01, froude), 6));
const meta = {
  title: 'Exemplo sintético',
  source: 'Gerado por tools/gerar-exemplo.mjs; não é resultado de CFD',
  synthetic: true, froude,
};
writeFileSync(new URL('../data/exemplo-sintetico.json', import.meta.url), JSON.stringify({
  meta, pressure: { x_over_L: xs, cp }, wake: { x_over_L: ws, eta_over_L: wake },
}, null, 1).replace(/\n {3,}/g, ' ').replace(/\n {2}\]/g, ' ]') + '\n');
writeFileSync(new URL('../data/exemplo-sintetico.csv', import.meta.url), [
  ...Object.entries(meta).map(([k, v]) => `# ${k}=${v}`), 'serie,x_over_L,valor',
  ...xs.map((x, i) => `pressure,${x},${cp[i]}`), ...ws.map((x, i) => `wake,${x},${wake[i]}`), '',
].join('\n'));
