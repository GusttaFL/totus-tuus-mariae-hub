"use strict";
/**
 * Troca uma animação medida quadro a quadro por poucos keyframes com alças Bézier.
 * O Premiere anda de um ponto a outro em linha reta, com uma curva de tempo só: um trecho serve quando o caminho é reto
 * e o avanço cabe em uma Bézier. Quando não serve, é dividido no pior quadro. Zoom vira o mesmo número de keyframes da Escala;
 * giro anda em arco, então precisa de mais.
 */
var curve = require("./core-bridge/motor-curve");

var TOLERANCE = 0.3; // px, medido na tela
var FIT_POINTS = 24;
var MAX_KEYS = 600;

/** Bézier com influência de 1/3 dos dois lados: conta direta, serve para trecho curto e para a maioria dos longos. */
function simpleFit(rows, sec) {
  var a11 = 1e-9, a12 = 0, a22 = 1e-9, b1 = 0, b2 = 0;
  rows.forEach(function (r) {
    var u = r.u, m = 1 - u, A = 3 * u * m * m, B = 3 * u * u * m, e = r.v - u; // e = quanto foge da reta, que é y1 = 1/3 e y2 = 2/3
    a11 += A * A; a12 += A * B; a22 += B * B; b1 += A * e; b2 += B * e;
  });
  var det = a11 * a22 - a12 * a12, y1 = 1 / 3 + (b1 * a22 - b2 * a12) / det, y2 = 2 / 3 + (a11 * b2 - a12 * b1) / det;
  return { out: { v: y1 * 3 / sec, x: 1 / 3 }, "in": { v: (1 - y2) * 3 / sec, x: 1 / 3 } };
}

/** job = { all: [{k, v}], marks: [índices], unit: [px, px] }. Devolve { keys: [[ticks, valor]], spans } ou null se não couber no tempo ou no limite. */
function reduceCurve(job, deadline) {
  var all = job.all, point = Array.isArray(all[0].v), unit = job.unit;
  function px(v) { return point ? [v[0] * unit[0], v[1] * unit[1]] : [v * unit[0], 0]; }
  var P = all.map(function (a) { return px(a.v); });

  /** Devolve { handles } se um trecho só basta de i a j, ou { split } com o quadro onde dividir. */
  function attempt(i, j) {
    var a = P[i], b = P[j], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), t0 = all[i].k, span = all[j].k - t0, sec = span / curve.TICKS_PER_SEC;
    var real = point ? Math.hypot(all[j].v[0] - all[i].v[0], all[j].v[1] - all[i].v[1]) : all[j].v - all[i].v;
    var rows = [], n, off = 0, offAt = -1, bend = 0, bendAt = -1, over = 0, overAt = -1;
    for (n = i + 1; n < j; n++) {
      var rx = P[n][0] - a[0], ry = P[n][1] - a[1], u = (all[n].k - t0) / span;
      var side = len < 0.05 ? Math.hypot(rx, ry) : Math.abs(rx * dy - ry * dx) / len, f = len < 0.05 ? u : (rx * dx + ry * dy) / (len * len);
      if (side > off) { off = side; offAt = n; }
      if (Math.abs(f - u) * len > bend) { bend = Math.abs(f - u) * len; bendAt = n; }
      var past = Math.max(f - 1, -f) * len;
      if (past > over) { over = past; overAt = n; }
      rows.push({ u: u, v: f });
    }
    function side2(h) { return { v: h.v * real, x: h.x }; }
    if (off > TOLERANCE) return { split: offAt };
    if (bend <= TOLERANCE) { var line = { v: real / sec, x: curve.DEFAULT_INFLUENCE }; return { handles: { out: line, "in": line } }; }
    // Position não passa do keyframe final (regra 54): o ponto mais longe vira keyframe
    if (over > (point ? 0.0005 * len : Infinity)) return { split: overAt };
    /** Pior quadro da curva ajustada, ou -1 se todos estão dentro da tolerância. */
    function miss(fit) {
      var worst = TOLERANCE, at = -1, q, y;
      for (q = 0; q < rows.length; q++) {
        y = Math.abs(curve.evalSegment(0, 1, sec, fit.out, fit["in"], rows[q].u) - rows[q].v) * len;
        if (y > worst) { worst = y; at = i + 1 + q; }
      }
      for (q = 1; point && at < 0 && q < 40; q++) {
        y = curve.evalSegment(0, 1, sec, fit.out, fit["in"], q / 40);
        if (y > 1.0009 || y < -0.0009) at = bendAt;
      }
      return at;
    }
    var quick = simpleFit(rows, sec);
    if (miss(quick) < 0) return { handles: { out: side2(quick.out), "in": side2(quick["in"]) } };
    if (rows.length < 5) return { split: bendAt };
    var few = [];
    for (n = 0; n < Math.min(FIT_POINTS, rows.length); n++) few.push(rows[Math.round(n * (rows.length - 1) / Math.max(1, Math.min(FIT_POINTS, rows.length) - 1))]);
    var fit = curve.fitSegment(0, 1, sec, few, TOLERANCE / len);
    if (!fit) return { split: bendAt };
    n = miss(fit);
    if (n >= 0) return { split: n };
    return { handles: { out: side2(fit.out), "in": side2(fit["in"]) } };
  }

  var marks = job.marks.concat([0, all.length - 1]).sort(function (a, b) { return a - b; }).filter(function (m, n, l) { return m >= 0 && m < all.length && m !== l[n - 1]; });
  var stack = [], parts = [], i;
  for (i = marks.length - 1; i > 0; i--) stack.push([marks[i - 1], marks[i]]);
  while (stack.length) {
    if (Date.now() > deadline || parts.length + stack.length >= MAX_KEYS) return null;
    var s = stack.pop(), r = attempt(s[0], s[1]);
    if (r.handles) parts.push({ from: s[0], to: s[1], handles: r.handles });
    else stack.push([r.split, s[1]], [s[0], r.split]);
  }
  if (!parts.length) return null;
  return {
    keys: [parts[0].from].concat(parts.map(function (p) { return p.to; })).map(function (n) { return [all[n].k, all[n].v]; }),
    spans: parts.map(function (p) { return { start: String(all[p.from].k), end: String(all[p.to].k), handles: p.handles }; })
  };
}

module.exports = { reduceCurve: reduceCurve, TOLERANCE: TOLERANCE };
