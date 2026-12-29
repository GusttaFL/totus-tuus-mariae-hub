"use strict";
/**
 * Curva Bézier nativa com só os keyframes do usuário (nota 08 do Obsidian).
 * Só matemática e texto: não fala com o Premiere nem com o disco (fora ler o modelo).
 *
 * No Premiere cada keyframe tem duas alças: entrada e saída, em { velocidade (valor por segundo), influência (0..1) }.
 * A ideia de reaproveitar keyframes lidos de outra sequência é da Sinuosa, de Felix (FelyxArk), Apache 2.0.
 */
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

var TICKS_PER_SEC = 254016000000;
var STEP_TICKS = 8475667200; // distância entre keyframes dentro da biblioteca
var MODEL_NAME = "TTM Motor modelo";
var MIN_INFLUENCE = 0.001;
var DEFAULT_INFLUENCE = 1 / 6;
var MAX_ROWS = 600;
var PARAM_BY_KIND = { p: 0, d: 1, f: 6 }; // Position (ponto), Scale (duplo), Anti-flicker (simples)

function isNum(v) { return typeof v === "number" && isFinite(v); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

/** Número no formato do .prproj. Inteiro vira quase-inteiro: o Premiere lê "400." como 40. */
function fmt(v) {
  if (!isNum(v)) throw new Error("Valor inválido na curva.");
  if (Math.abs(v) < 1e-12) return "0.";
  var n = Number.isInteger(v) ? v + 1e-8 * (v > 0 ? 1 : -1) : v;
  if (Math.abs(n) < 1e-6 || Math.abs(n) >= 1e15) return n.toFixed(15); // sem notação científica
  return String(Number(n.toPrecision(15)));
}

/** Curva desenhada (x1,y1,x2,y2) + variação + segundos -> alça de saída do 1º e de entrada do 2º keyframe. */
function handlesForCurve(curve, delta, seconds) {
  if (!curve || !isNum(delta) || !isNum(seconds) || seconds <= 0) throw new Error("Trecho inválido para curva nativa.");
  var x1 = 0, y1 = 0, x2 = 1, y2 = 1;
  if (curve.type !== "linear") {
    x1 = Number(curve.x1); y1 = Number(curve.y1); x2 = Number(curve.x2); y2 = Number(curve.y2);
    if (!isNum(x1) || !isNum(y1) || !isNum(x2) || !isNum(y2)) throw new Error("Curva Bézier inválida.");
  }
  var mean = delta / seconds;
  if (Math.abs(x1 - y1) < 1e-9 && Math.abs(x2 - y2) < 1e-9) {
    return { out: { v: mean, x: DEFAULT_INFLUENCE }, in: { v: mean, x: DEFAULT_INFLUENCE } };
  }
  var ox = clamp(x1, MIN_INFLUENCE, 1);
  var ix = clamp(1 - x2, MIN_INFLUENCE, 1);
  return {
    out: { v: (y1 * delta) / (ox * seconds), x: ox },
    in: { v: ((1 - y2) * delta) / (ix * seconds), x: ix }
  };
}

/** Valor do trecho no instante u (0..1), dadas as alças. É como o Premiere calcula. */
function evalSegment(v0, v1, seconds, out, inn, u) {
  if (u <= 0) return v0;
  if (u >= 1) return v1;
  var lo = 0, hi = 1, s = 0.5;
  for (var i = 0; i < 52; i++) {
    s = (lo + hi) / 2;
    var m = 1 - s;
    var t = 3 * out.x * s * m * m + 3 * (1 - inn.x) * s * s * m + s * s * s;
    if (t < u) lo = s; else hi = s;
  }
  var q = 1 - s;
  var c1 = v0 + out.v * out.x * seconds;
  var c2 = v1 - inn.v * inn.x * seconds;
  return v0 * q * q * q + 3 * c1 * s * q * q + 3 * c2 * s * s * q + v1 * s * s * s;
}

/** Para um par de influências, as melhores alturas são uma conta linear (mínimos quadrados). */
function solveHeights(v0, v1, seconds, ox, ix, samples) {
  var a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0, rows = [], i;
  for (i = 0; i < samples.length; i++) {
    var u = samples[i].u, lo = 0, hi = 1, s = 0.5;
    for (var k = 0; k < 44; k++) {
      s = (lo + hi) / 2;
      var m = 1 - s;
      if (3 * ox * s * m * m + 3 * (1 - ix) * s * s * m + s * s * s < u) lo = s; else hi = s;
    }
    var q = 1 - s, A = 3 * s * q * q, B = 3 * s * s * q;
    var r = samples[i].v - (v0 * (q * q * q + A) + v1 * (s * s * s + B));
    rows.push([A, B, r]);
    a11 += A * A; a12 += A * B; a22 += B * B; b1 += A * r; b2 += B * r;
  }
  var det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-14) return null;
  var a = (b1 * a22 - b2 * a12) / det, b = (a11 * b2 - a12 * b1) / det, sum = 0, worst = 0;
  for (i = 0; i < rows.length; i++) {
    var e = Math.abs(rows[i][0] * a + rows[i][1] * b - rows[i][2]);
    sum += e * e;
    if (e > worst) worst = e;
  }
  return { cost: sum, worst: worst, out: { v: a / (ox * seconds), x: ox }, in: { v: -b / (ix * seconds), x: ix } };
}

/**
 * Descobre as alças de um trecho que já existe a partir de medidas da animação (a API não deixa ler alças).
 * samples = [{ u: 0..1, v }]. Devolve { out, in, worst } ou null quando não é uma Bézier de um trecho só.
 */
function fitSegment(v0, v1, seconds, samples, tolerance) {
  if (!isNum(v0) || !isNum(v1) || !isNum(seconds) || seconds <= 0 || !samples || samples.length < 4) return null;
  var i, mean = (v1 - v0) / seconds, flat = 0, line = 0;
  for (i = 0; i < samples.length; i++) {
    if (!isNum(samples[i].v)) return null;
    flat = Math.max(flat, Math.abs(samples[i].v - v0));
    line = Math.max(line, Math.abs(samples[i].v - (v0 + (v1 - v0) * samples[i].u)));
  }
  if (line <= tolerance) return { kind: "linear", out: { v: mean, x: DEFAULT_INFLUENCE }, in: { v: mean, x: DEFAULT_INFLUENCE }, worst: line };
  if (flat <= tolerance) return { kind: "hold", out: { v: 0, x: DEFAULT_INFLUENCE }, in: { v: 0, x: DEFAULT_INFLUENCE }, worst: flat };

  var best = null, seeds = [], a, b, r;
  for (a = 0; a < 13; a++) {
    for (b = 0; b < 13; b++) {
      r = solveHeights(v0, v1, seconds, clamp(a / 12, MIN_INFLUENCE, 1), clamp(b / 12, MIN_INFLUENCE, 1), samples);
      if (r) seeds.push(r);
    }
  }
  seeds.sort(function (p, q) { return p.cost - q.cost; });
  for (i = 0; i < Math.min(4, seeds.length); i++) {
    var cur = seeds[i], step = 1 / 12;
    for (var guard = 0; guard < 900 && step > 1e-10; guard++) {
      var better = null;
      for (var dx = -1; dx <= 1; dx++) {
        for (var dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          r = solveHeights(v0, v1, seconds, clamp(cur.out.x + dx * step, MIN_INFLUENCE, 1), clamp(cur.in.x + dy * step, MIN_INFLUENCE, 1), samples);
          if (r && r.cost < (better ? better.cost : cur.cost)) better = r;
        }
      }
      if (better) cur = better; else step /= 2;
    }
    if (!best || cur.cost < best.cost) best = cur;
    if (best.worst <= tolerance / 20) break;
  }
  if (!best || best.worst > tolerance) return null;
  best.kind = "bezier";
  return best;
}

/** Linha da biblioteca para um keyframe. */
function rowFor(inn, out) {
  var i = inn || { v: 0, x: DEFAULT_INFLUENCE }, o = out || { v: 0, x: DEFAULT_INFLUENCE };
  return [i.v, i.x, o.v, o.x];
}
function signature(kind, row) { return (kind === "p" ? "p" : "n") + ":" + row.map(fmt).join(","); }

function topLevelObjects(xml) {
  var map = {}, re = /\n\t<(\w+) (?:ObjectID|ObjectUID)="([^"]+)"[^>]*>[\s\S]*?\n\t<\/\1>/g, m;
  while ((m = re.exec(xml))) map[m[2]] = { tag: m[1], text: m[0], start: m.index, end: m.index + m[0].length };
  return map;
}
function field(text, tag) { var m = new RegExp("<" + tag + ">([^<]*)</" + tag + ">").exec(text); return m ? m[1] : null; }

var templateCache = null;
function loadTemplate() {
  if (!templateCache) templateCache = fs.readFileSync(path.join(__dirname, "motor-curve.template.xml"), "utf8").replace(/\r\n/g, "\n");
  return templateCache;
}

/** Projeto pequeno (XML puro) cujos keyframes já têm as alças pedidas. numeric/points = linhas de rowFor(). */
function buildLibraryXml(opts) {
  var name = String(opts.name || ""), numeric = opts.numeric || [], points = opts.points || [];
  if (!/^TTM Motor [a-z0-9-]{6,60}$/.test(name)) throw new Error("Nome de biblioteca inválido.");
  if (numeric.length + points.length === 0) throw new Error("Biblioteca vazia.");
  if (numeric.length > MAX_ROWS || points.length > MAX_ROWS) throw new Error("Keyframes demais de uma vez (máximo " + MAX_ROWS + "). Selecione menos trechos.");
  var xml = opts.template || loadTemplate(), map = topLevelObjects(xml), motion = null, id;
  for (id in map) {
    if (map[id].tag === "VideoFilterComponent" && field(map[id].text, "MatchName") === "AE.ADBE Motion") {
      if (motion) throw new Error("Modelo com mais de um Motion.");
      motion = map[id];
    }
  }
  if (!motion) throw new Error("Modelo sem Motion.");
  var refs = {}, re = /<Param Index="(\d+)" ObjectRef="([^"]+)"\/>/g, m;
  while ((m = re.exec(motion.text))) refs[m[1]] = m[2];

  var edits = [];
  function put(kind, rows) {
    if (!rows.length) return;
    var obj = map[refs[PARAM_BY_KIND[kind]]], old = obj && field(obj.text, "Keyframes");
    if (!old) throw new Error("Modelo sem keyframes em " + kind + ".");
    var t0 = BigInt(old.split(",")[0]);
    var text = rows.map(function (r, n) {
      if (!Array.isArray(r) || r.length !== 4) throw new Error("Linha de curva inválida.");
      var v = kind === "p" ? (n % 2 ? "0.7:0.6" : "0.3:0.3") : (kind === "f" ? "0.5" : "100.");
      return (t0 + BigInt(n) * BigInt(STEP_TICKS)) + "," + v + ",5,0," + r.map(fmt).join(",") + (kind === "p" ? ",5,4,0,0,0,0" : "");
    }).join(";") + ";";
    edits.push({ obj: obj, text: obj.text.replace(/<Keyframes>[^<]*<\/Keyframes>/, function () { return "<Keyframes>" + text + "</Keyframes>"; }) });
  }
  put("p", points); put("d", numeric); put("f", numeric);
  edits.sort(function (a, b) { return b.obj.start - a.obj.start; });
  edits.forEach(function (e) { xml = xml.slice(0, e.obj.start) + e.text + xml.slice(e.obj.end); });

  // IDs novos: dois projetos importados não podem repetir ObjectUID
  var ids = {};
  (xml.match(/ObjectUID="[^"]+"/g) || []).forEach(function (x) { ids[x.slice(11, -1)] = true; });
  Object.keys(ids).forEach(function (u) { xml = xml.split(u).join(crypto.randomUUID()); });
  return xml.split("<Name>" + MODEL_NAME + "</Name>").join("<Name>" + name + "</Name>");
}

module.exports = {
  TICKS_PER_SEC: TICKS_PER_SEC,
  MIN_INFLUENCE: MIN_INFLUENCE,
  DEFAULT_INFLUENCE: DEFAULT_INFLUENCE,
  handlesForCurve: handlesForCurve,
  evalSegment: evalSegment,
  fitSegment: fitSegment,
  rowFor: rowFor,
  signature: signature,
  fmt: fmt,
  buildLibraryXml: buildLibraryXml
};
