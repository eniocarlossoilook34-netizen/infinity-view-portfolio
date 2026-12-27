/** charts.js — gráficos leves em SVG/canvas, sem dependências. */
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  parent?.append(n);
  return n;
};
export const fmt = (v, d = 2) => (Number.isFinite(v)
  ? (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace('-', '−')
  : '—');

function ticks(lo, hi, n = 4) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(v);
  return out;
}

/** Linha do modelo + linha do arquivo, com leitura por cursor. */
export function compareChart(host, { model, data, xLabel, digits, yDigits, invertY }) {
  host.replaceChildren();
  const W = Math.max(host.clientWidth, 280), H = 210, m = { l: 52, r: 12, t: 10, b: 34 };
  const all = data ? model.concat(data) : model;
  const xs = model.map((p) => p[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  const pad = (y1 - y0 || 1) * 0.08; y0 -= pad; y1 += pad;
  const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => { const t = (v - y0) / (y1 - y0); return m.t + (invertY ? t : 1 - t) * (H - m.t - m.b); };

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true' }, host);
  const clipId = `clip-${host.id}`;
  el('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H }, el('clipPath', { id: clipId }, svg));
  for (const t of ticks(y0, y1)) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), class: Math.abs(t) < 1e-9 ? 'eixo' : 'grade' }, svg);
    el('text', { x: m.l - 7, y: Y(t) + 4, 'text-anchor': 'end' }, svg).textContent = fmt(t, yDigits);
  }
  for (const t of ticks(x0, x1, 5)) {
    el('text', { x: X(t), y: H - m.b + 16, 'text-anchor': 'middle' }, svg).textContent = fmt(t, 1);
  }
  el('text', { x: (m.l + W - m.r) / 2, y: H - 3, 'text-anchor': 'middle' }, svg).textContent = xLabel;
  const path = (pts, cls) => el('path', {
    d: pts.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join(''), class: cls, 'clip-path': `url(#${clipId})`,
  }, svg);
  path(model, 'linha-modelo');
  if (data) path(data, 'linha-dados');

  const cursor = el('g', { visibility: 'hidden' }, svg);
  const rule = el('line', { y1: m.t, y2: H - m.b, class: 'eixo' }, cursor);
  const dotM = el('circle', { r: 4, class: 'ponto-modelo' }, cursor);
  const dotD = data && el('circle', { r: 4, class: 'ponto-dados' }, cursor);
  const tip = document.createElement('div');
  tip.className = 'dica'; tip.hidden = true; host.append(tip);
  const at = (pts, x) => pts.reduce((b, p) => (Math.abs(p[0] - x) < Math.abs(b[0] - x) ? p : b));
  svg.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const v = x0 + (((e.clientX - r.left) * W / r.width - m.l) / (W - m.l - m.r)) * (x1 - x0);
    const p = at(model, Math.min(Math.max(v, x0), x1));
    const q = data && at(data, p[0]);
    cursor.setAttribute('visibility', 'visible');
    rule.setAttribute('x1', X(p[0])); rule.setAttribute('x2', X(p[0]));
    dotM.setAttribute('cx', X(p[0])); dotM.setAttribute('cy', Y(p[1]));
    if (q) { dotD.setAttribute('cx', X(q[0])); dotD.setAttribute('cy', Y(q[1])); }
    tip.hidden = false;
    tip.textContent = `x/L ${fmt(p[0], 2)}   modelo ${fmt(p[1], digits)}${q ? `   arquivo ${fmt(q[1], digits)}` : ''}`;
    tip.style.left = `${Math.min(Math.max(X(p[0]), 95), W - 105)}px`;
  });
  svg.addEventListener('pointerleave', () => { cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; });
}

/** Histórico rolante de pitch e roll (graus). */
export class History {
  constructor(canvas, colors, seconds = 40) {
    this.c = canvas; this.colors = colors; this.seconds = seconds; this.buf = []; this.t = 0;
  }

  push(dt, values) {
    this.t += dt;
    if (this.buf.length && this.t - this.buf.at(-1).t < 0.1) return;
    this.buf.push({ t: this.t, values });
    while (this.buf[0].t < this.t - this.seconds) this.buf.shift();
  }

  draw() {
    const { c } = this, w = c.clientWidth, h = c.clientHeight, dpr = Math.min(devicePixelRatio, 2);
    if (!w) return;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const peak = Math.max(...this.buf.flatMap((b) => b.values.map(Math.abs)), 1);
    const range = [2, 5, 10, 20, 40, 90].find((r) => r >= peak * 1.05) || 90;
    const left = 28, Y = (v) => h / 2 - (v / range) * (h / 2 - 7);
    g.font = '11px "B612", sans-serif'; g.fillStyle = '#a9bac1'; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.lineWidth = 1;
    for (const v of [range, 0, -range]) {
      g.strokeStyle = v ? 'rgba(169,186,193,.16)' : 'rgba(169,186,193,.4)';
      g.beginPath(); g.moveTo(left, Y(v)); g.lineTo(w, Y(v)); g.stroke();
      g.fillText(`${v < 0 ? '−' : ''}${Math.abs(v)}°`, left - 5, Y(v));
    }
    this.colors.forEach((color, k) => {
      g.strokeStyle = color; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
      this.buf.forEach((b, i) => {
        const x = w - ((this.t - b.t) / this.seconds) * (w - left);
        if (i) g.lineTo(x, Y(b.values[k])); else g.moveTo(x, Y(b.values[k]));
      });
      g.stroke();
    });
  }
}
