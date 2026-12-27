/**
 * cfdData.js — leitura de dados pré-calculados (JSON/CSV) e modelos analíticos
 * de referência para comparação.
 *
 * Eixos adimensionais:
 *   pressão: x/L de 0 (proa) a 1 (popa) -> Cp
 *   esteira: x/L a partir do espelho de popa, para ré -> eta/L na linha de centro
 */
import { HULL } from './shipModel.js';

export const WAKE_GAIN = 0.6; // amplitude calibrada à mão, não derivada
export const MAX_FILE_BYTES = 2_000_000;

// Coeficiente de massa adicional axial de um esferoide prolato (Lamb).
function spheroid(h) {
  const D = Math.sqrt((8 * h.B * h.T * 0.95) / Math.PI); // mesma seção mestra (casco duplo)
  const e = Math.sqrt(1 - (D / h.L) ** 2);
  const a0 = ((2 * (1 - e * e)) / e ** 3) * (0.5 * Math.log((1 + e) / (1 - e)) - e);
  return { e, k1: a0 / (2 - a0) };
}
const SPHEROID = spheroid(HULL);

/** Cp potencial (invíscido) em esferoide prolato equivalente ao casco duplo. */
export function analyticCp(xL) {
  const xi = 1 - 2 * Math.min(Math.max(xL, 0), 1);
  const { e, k1 } = SPHEROID;
  return 1 - ((1 + k1) ** 2 * (1 - xi * xi)) / (1 - e * e * xi * xi);
}

/** Onda transversal de Kelvin na linha de centro (fontes na proa e na popa), eta/L. */
export function analyticWake(xL, Fr) {
  if (Fr < 0.02) return 0;
  const k0L = 1 / (Fr * Fr);
  const src = (s) => (Math.cos(k0L * s + Math.PI / 4)) / Math.sqrt(1 + k0L * s);
  return WAKE_GAIN * 0.5 * Fr * Fr * (src(xL) + src(xL + 1));
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function series(name, xs, ys) {
  if (!Array.isArray(xs) || !Array.isArray(ys)) throw new Error(`Série "${name}": faltam as listas x e y.`);
  if (xs.length !== ys.length) throw new Error(`Série "${name}": x tem ${xs.length} pontos e y tem ${ys.length}.`);
  if (xs.length < 2) throw new Error(`Série "${name}": são necessários ao menos 2 pontos.`);
  if (xs.length > 20000) throw new Error(`Série "${name}": máximo de 20.000 pontos.`);
  const pts = xs.map((x, i) => {
    if (!isNum(x) || !isNum(ys[i])) throw new Error(`Série "${name}": valor não numérico no ponto ${i + 1}.`);
    return [x, ys[i]];
  });
  return pts.sort((a, b) => a[0] - b[0]);
}

function finish(meta, pressure, wake) {
  if (!pressure && !wake) throw new Error('O arquivo não traz nem pressão nem esteira.');
  const froude = Number(meta.froude);
  if (wake && !(froude > 0.02 && froude < 1)) {
    throw new Error('Informe o número de Froude (0,02 a 1) para comparar a esteira.');
  }
  return {
    title: String(meta.title || 'Sem título').slice(0, 120),
    source: String(meta.source || 'Fonte não informada').slice(0, 240),
    synthetic: meta.synthetic === true || meta.synthetic === 'true',
    froude: froude > 0 ? froude : null,
    pressure, wake,
  };
}

export function parseJSON(text) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('JSON inválido.'); }
  if (!o || typeof o !== 'object') throw new Error('JSON inválido.');
  return finish(o.meta || {},
    o.pressure && series('pressure', o.pressure.x_over_L, o.pressure.cp),
    o.wake && series('wake', o.wake.x_over_L, o.wake.eta_over_L));
}

/** CSV: linhas "# chave=valor" de metadados e colunas serie,x_over_L,valor. */
export function parseCSV(text) {
  const meta = {}, cols = { pressure: [[], []], wake: [[], []] };
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (line[0] === '#') {
      const m = line.match(/^#\s*(\w+)\s*=\s*(.*)$/);
      if (m) meta[m[1]] = m[2];
      return;
    }
    const [name, x, y] = line.split(',').map((s) => s.trim());
    if (name === 'serie') return; // cabeçalho
    if (!Object.hasOwn(cols, name)) throw new Error(`Linha ${i + 1}: série "${name}" desconhecida (use pressure ou wake).`);
    cols[name][0].push(x ? Number(x) : NaN);
    cols[name][1].push(y ? Number(y) : NaN);
  });
  const get = (n) => (cols[n][0].length ? series(n, ...cols[n]) : undefined);
  return finish(meta, get('pressure'), get('wake'));
}

export const parseDataset = (name, text) =>
  (/\.csv$/i.test(name) ? parseCSV : parseJSON)(text);

/** Interpolação linear, constante fora dos limites. */
export function interp(pts, x) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

/** Raiz do erro quadrático médio entre os pontos do arquivo e o modelo. */
export function rmse(pts, model) {
  return Math.sqrt(pts.reduce((s, [x, y]) => s + (y - model(x)) ** 2, 0) / pts.length);
}
