"use strict";

// Acutis: mover o anchor point sem mexer na imagem. Quem julga é um renderizador escrito à parte, que recalcula os
// quatro cantos da imagem em todos os quadros a partir do que ficou gravado nos clipes.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPremiere, TICKS } = require("./helpers/premiere-sim.js");

const FPS = 30, W = 1920, H = 1080;

function world(opts = {}) {
  const sim = createPremiere(Object.assign({ fps: FPS, width: W, height: H }, opts));
  const host = sim.load("acutis");
  const add = (o = {}) => {
    const item = o.item || sim.Item(o.name || "clip", { size: o.size === null ? null : o.size || [W, H], path: o.path || "C:/m/" + (o.name || "clip") + ".mp4", adj: o.adj });
    const c = o.into ? o.into.put(o.track || 0, item, o.start || 0, o.dur || 4) : sim.put("video", o.track || 0, item, o.start || 0, o.dur || 4);
    if (o.speed) c.speed = o.speed;
    c.inT = Math.round((o.inSec || 0) * TICKS);
    const motion = c.comps[1];
    for (const n of ["Anti-flicker Filter", "Crop Left", "Crop Top", "Crop Right", "Crop Bottom"]) motion.properties.push(sim.prop(n, 0));
    c.m = motion.properties;
    c.transform = (v = {}) => {
      const d = { 0: [0.5, 0.5], 1: [0.5, 0.5], 2: true, 3: 100, 4: 100, 5: 0, 6: 0, 7: 0, 8: 100, ...v };
      const names = ["Anchor Point", "Position", "Uniform Scale", "Scale", "", "Skew", "Skew Axis", "Rotation", "Opacity"];
      const comp = sim.comp("AE.ADBE Geometry2", "Transform", names.map((n, i) => sim.prop(n, d[i])));
      c.comps.splice(2, 0, comp); // efeito novo entra logo depois do Motion (regra 57)
      return comp.properties;
    };
    c.effect = (match, name, vals = []) => { const comp = sim.comp(match, name, vals.map((v, i) => sim.prop("p" + i, v))); c.comps.splice(2, 0, comp); return comp.properties; };
    return c;
  };
  return { sim, host, add };
}
const sec = (s) => Math.round(s * TICKS);
const keys = (list) => list.map(([t, v, i, vin, vout]) => ({ t: sec(t), v, i: i || 0, in: vin, out: vout }));

// ---- renderizador independente
function stage(p, i, t, size, posSize) {
  const at = (n) => p[n].raw.at(t), rad = at(i.rot) * Math.PI / 180, sy = at(i.scale) / 100, sx = at(i.uniform) ? sy : at(i.width) / 100;
  const A = at(i.anchor), P = at(i.pos), ax = i.skew ? -at(i.skew + 1) * Math.PI / 180 : 0, tan = i.skew ? Math.tan(at(i.skew) * Math.PI / 180) : 0;
  return ([x, y]) => {
    const dx = (x - A[0] * size[0]) * sx, dy = (y - A[1] * size[1]) * sy, u = [dx * Math.cos(rad) - dy * Math.sin(rad), dx * Math.sin(rad) + dy * Math.cos(rad)];
    const k = (u[0] * Math.cos(ax) + u[1] * Math.sin(ax)) * tan; // inclinação depois do giro, medida por imagem no 26.5.4
    return [P[0] * posSize[0] + u[0] - k * Math.sin(ax), P[1] * posSize[1] + u[1] + k * Math.cos(ax)];
  };
}
const M = { pos: 0, scale: 1, width: 2, uniform: 3, rot: 4, anchor: 5 }, T = { anchor: 0, pos: 1, uniform: 2, scale: 3, width: 4, skew: 5, rot: 7 };
function corners(c, t) {
  const size = c.item.size || [W, H], list = [];
  for (let n = c.comps.length - 1; n > 1; n--) if (/Geometry2/.test(c.comps[n].matchName)) list.push(stage(c.comps[n].properties, T, t, size, size));
  list.push(stage(c.m, M, t, size, [W, H]));
  return [[0, 0], [size[0], 0], [size[0], size[1]], [0, size[1]]].map((p) => list.reduce((q, f) => f(q), p));
}
function film(c) {
  const out = [], n = Math.round((c.end - c.start) / (TICKS / FPS));
  for (let f = 0; f < n; f++) out.push(corners(c, c.inT + f * (c.speed || 1) * TICKS / FPS));
  return out;
}
function drift(a, b) {
  let worst = 0;
  a.forEach((q, f) => q.forEach((p, i) => { worst = Math.max(worst, Math.hypot(p[0] - b[f][i][0], p[1] - b[f][i][1])); }));
  return worst;
}
const okRes = (r) => { assert.equal(r.ok, true, r.error); assert.deepEqual(r.data.errors || [], []); return r.data; };
const near = (a, b, tol, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < (tol || 1e-6), (msg || "") + " " + JSON.stringify(a) + " ≠ " + JSON.stringify(b)));
const CELLS = [0, 0.5, 1].flatMap((y) => [0, 0.5, 1].map((x) => [x, y]));

test("clipe parado: os 9 pontos vão para o lugar certo e a imagem não sai do lugar", () => {
  for (const [fx, fy] of CELLS) {
    const w = world(), c = w.add({ size: [3840, 2160] });
    c.m[0].setValue([0.3, 0.7]); c.m[1].setValue(37); c.m[4].setValue(23);
    const before = film(c);
    w.sim.select(c);
    okRes(w.host("moveAnchor", { fx, fy }));
    near(c.m[5].getValue(), [fx, fy]);
    assert.ok(drift(before, film(c)) < 0.001);
    assert.equal(c.m[0].isTimeVarying(), false, "sem animação não cria keyframe");
  }
});

test("largura e altura diferentes (Uniform Scale desligado), no Motion e no Transform", () => {
  const w = world(), c = w.add({ size: [800, 600] });
  c.m[3].setValue(false); c.m[1].setValue(150); c.m[2].setValue(40); c.m[4].setValue(-31);
  const t = c.transform({ 1: [0.4, 0.6], 2: false, 3: 60, 4: 180, 7: 12 });
  const before = film(c);
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 1 }));
  near(t[0].getValue(), [0, 1]);
  assert.ok(drift(before, film(c)) < 0.001);
});

test("zoom, giro e Position animados: a animação continua idêntica em todos os quadros", () => {
  for (const curvedPath of [false, true]) {
    const w = world({ curvedPath }), c = w.add({ inSec: 7, size: [2560, 1440] });
    c.m[1].raw.set(keys([[7.2, 100, 5, 0, 0], [8.5, 180, 5, 0, 0], [10, 120, 0]]));
    c.m[4].raw.set(keys([[7, 0, 5, 0, 10], [9, 90, 5, 5, 0]]));
    c.m[0].raw.set(keys([[7.5, [0.2, 0.5], 5, 0, 0], [9.5, [0.8, 0.4], 5, 0, 0]]));
    const before = film(c);
    w.sim.cti = 1.3;
    w.sim.select(c);
    const d = okRes(w.host("moveAnchor", { fx: 1, fy: 1 }));
    near(c.m[5].getValue(), [1, 1]);
    const err = drift(before, film(c));
    assert.ok(err < 0.4, "desvio " + err + " px");
    assert.ok(d.bakedKeys > 2 && d.bakedKeys < 120, d.bakedKeys + " keyframes");
    assert.equal(c.m[1].raw.keys().length, 3, "a Escala não é tocada");
  }
});

test("zoom linear precisa só de 2 keyframes na Position", () => {
  const w = world(), c = w.add();
  c.m[1].raw.set(keys([[0, 100], [3, 150]]));
  w.sim.select(c);
  assert.equal(okRes(w.host("moveAnchor", { fx: 0, fy: 0 })).bakedKeys, 2);
});

test("hold na escala: o salto acontece no mesmo quadro", () => {
  const w = world(), c = w.add();
  c.m[1].raw.set(keys([[0, 100, 4], [1, 160, 4], [2, 80, 4]]));
  const before = film(c);
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 1, fy: 0 }));
  assert.ok(drift(before, film(c)) < 0.1);
});

test("Transform animado (pop-in de preset) e dois Transforms empilhados: nada muda na tela", () => {
  const w = world(), c = w.add({ inSec: 3600 });
  c.m[1].setValue(80);
  const a = c.transform({ 1: [0.55, 0.45] }), b = c.transform({ 7: 15 });
  a[3].raw.set(keys([[3600, 0, 5, 0, 0], [3600.5, 100, 5, 0, 0]]));
  b[7].raw.set(keys([[3601, 0, 5, 0, 0], [3602, 40, 5, 0, 0]]));
  const before = film(c);
  w.sim.cti = 0; // o clipe está com escala 0 aqui
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0.5, fy: 1 }));
  near(a[0].getValue(), [0.5, 1]);
  assert.ok(drift(before, film(c)) < 0.4);
});

test("alvo: só Motion ou só Transform", () => {
  const w = world(), c = w.add(), t = c.transform();
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0, target: "transform" }));
  near(t[0].getValue(), [0, 0]); near(c.m[5].getValue(), [0.5, 0.5]);
  okRes(w.host("moveAnchor", { fx: 1, fy: 1, target: "motion" }));
  near(t[0].getValue(), [0, 0]); near(c.m[5].getValue(), [1, 1]);
  const plain = w.add({ track: 1, name: "sem efeito" });
  w.sim.select(plain);
  assert.match(w.host("moveAnchor", { fx: 0, fy: 0, target: "transform" }).error, /não tem o efeito Transform/);
});

test("o canto é o da imagem visível: Crop do Motion, efeito Crop e Transform menor", () => {
  let w = world(), c = w.add();
  c.m[7].setValue(10); c.m[8].setValue(20); c.m[10].setValue(30);
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 1 }));
  near(c.m[5].getValue(), [0.1, 0.7]);
  okRes(w.host("moveAnchor", { fx: 0, fy: 1, useCrop: false }));
  near(c.m[5].getValue(), [0, 1]);

  w = world(); c = w.add();
  c.transform({ 2: false, 3: 50, 4: 25 });
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 1, fy: 0, target: "motion" }));
  near(c.m[5].getValue(), [0.625, 0.25], 1e-6, "altura 50%, largura 25% vindas do Transform");

  w = world(); c = w.add();
  c.transform({ 3: 300 }); // o que passa do quadro do clipe não aparece
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 1, fy: 1, target: "motion" }));
  near(c.m[5].getValue(), [1, 1]);

  w = world(); c = w.add();
  c.effect("AE.ADBE AECrop", "Crop", [25, 0, 0, 0, false, 0]);
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0 }));
  near(c.m[5].getValue(), [0.25, 0]);
});

test("ordem de desenho: Crop aplicado depois do Transform não muda o canto do Transform", () => {
  const w = world(), c = w.add(), t = c.transform();
  c.effect("AE.ADBE AECrop", "Crop", [40, 0, 0, 0, false, 0]); // adicionado depois = desenhado depois
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0 }));
  near(t[0].getValue(), [0, 0]);
  near(c.m[5].getValue(), [0.4, 0]);
});

test("Partir do novo ponto: parado no playhead, e o zoom sai do canto escolhido", () => {
  const w = world(), c = w.add();
  c.m[1].raw.set(keys([[0, 100], [2, 200]]));
  const before = film(c);
  w.sim.cti = 0;
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0, mode: "pivot" }));
  const after = film(c);
  assert.ok(drift([before[0]], [after[0]]) < 0.001);
  near(after[60][0], [0, 0], 0.001, "o canto superior esquerdo fica fixo");
  assert.equal(c.m[0].isTimeVarying(), false);
});

test("trocar de ideia: vários cliques não acumulam keyframes, e o centro volta ao original", () => {
  const w = world(), c = w.add();
  c.m[1].raw.set(keys([[0, 100, 5, 0, 0], [2, 200, 5, 0, 0]]));
  const before = film(c), start = w.sim.state();
  w.sim.select(c);
  let last = 0;
  for (const [fx, fy] of CELLS.concat(CELLS)) { last = okRes(w.host("moveAnchor", { fx, fy })).bakedKeys || last; assert.ok(drift(before, film(c)) < 0.4); }
  assert.ok(last <= 61, last + " keyframes");
  okRes(w.host("moveAnchor", { fx: 0.5, fy: 0.5 }));
  assert.equal(w.sim.state(), start);
  // Depois de "manter igual", "partir do novo ponto" ainda precisa ter efeito
  okRes(w.host("moveAnchor", { fx: 0, fy: 0 }));
  okRes(w.host("moveAnchor", { fx: 1, fy: 1, mode: "pivot" }));
  assert.ok(drift(before, film(c)) > 100);
});

test("anchor já animado: a animação dele anda junto", () => {
  const w = world(), c = w.add();
  c.m[1].setValue(130);
  c.m[5].raw.set(keys([[0, [0.2, 0.2]], [2, [0.6, 0.4]]]));
  const before = film(c);
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 1, fy: 1 }));
  near(c.m[5].raw.keys()[0].v, [1, 1]); near(c.m[5].raw.keys()[1].v, [1.4, 1.2]);
  assert.ok(drift(before, film(c)) < 0.001);
});

test("vários clipes de tamanhos diferentes de uma vez, um só desfazer e refazer", () => {
  const w = world(), a = w.add({ size: [3840, 2160] }), b = w.add({ track: 1, size: [500, 900], inSec: 3 }), t = w.add({ track: 2, size: null, name: "Texto" });
  a.m[1].setValue(50);
  b.m[1].raw.set(keys([[3, 100, 5, 0, 0], [4, 60, 5, 0, 0]]));
  b.m[0].raw.set(keys([[3, [0.1, 0.1], 5, 0, 0], [5, [0.9, 0.9], 5, 0, 0]]));
  const films = [a, b, t].map(film), start = w.sim.state();
  w.sim.select(a, b, t);
  const d = okRes(w.host("moveAnchor", { fx: 1, fy: 0 }));
  assert.equal(d.done, 3);
  assert.deepEqual(d.warnings, ["size"], "texto não informa o tamanho");
  [a, b, t].forEach((c, i) => assert.ok(drift(films[i], film(c)) < 0.4));
  const done = w.sim.state();
  okRes(w.host("undoLast"));
  [a, b, t].forEach((c, i) => assert.ok(drift(films[i], film(c)) < 0.4));
  near(b.m[5].getValue(), [0.5, 0.5]);
  assert.equal(JSON.stringify(JSON.parse(w.sim.state())[0][0]), JSON.stringify(JSON.parse(start)[0][0]), "clipe parado volta exato");
  okRes(w.host("redoLast"));
  assert.equal(w.sim.state(), done);
});

test("conjunto e quadro: todos ganham o mesmo ponto na tela", () => {
  const w = world(), a = w.add({ size: [400, 400] }), b = w.add({ track: 1, size: [600, 200] });
  a.m[0].setValue([0.25, 0.5]); b.m[0].setValue([0.75, 0.5]); b.m[4].setValue(90);
  const tr = b.transform({ 3: 50, 1: [0.6, 0.5] });
  const films = [a, b].map(film);
  w.sim.select(a, b);
  okRes(w.host("moveAnchor", { fx: 0.5, fy: 0.5, reference: "group" }));
  near(a.m[0].getValue(), b.m[0].getValue(), 1e-6);
  [a, b].forEach((c, i) => assert.ok(drift(films[i], film(c)) < 0.001));
  okRes(w.host("moveAnchor", { fx: 0.5, fy: 0.5, reference: "frame" }));
  near(a.m[0].getValue(), [0.5, 0.5]); near(b.m[0].getValue(), [0.5, 0.5]);
  assert.ok(tr);
});

test("PNG com transparência: usa a caixa do desenho enviada pelo painel", () => {
  const w = world(), c = w.add({ name: "donut", size: [1000, 1000] });
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 1, boxes: { [c.item.nodeId]: [0.2, 0.1, 0.9, 0.8] } }));
  near(c.m[5].getValue(), [0.2, 0.8]);
});

test("alinhar, distribuir, caber, preencher e girar mantêm a animação", () => {
  const box = (c) => { const q = corners(c, c.inT); return [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))]; };
  let w = world(), c = w.add({ size: [400, 300] });
  c.m[0].raw.set(keys([[0, [0.5, 0.5]], [2, [0.7, 0.5]]]));
  w.sim.select(c);
  okRes(w.host("align", { side: "left" })); assert.ok(Math.abs(box(c)[0]) < 0.001);
  okRes(w.host("align", { side: "bottom", margin: 10 })); assert.ok(Math.abs(box(c)[3] - 972) < 0.001);
  const k = c.m[0].raw.keys(); assert.ok(Math.abs(k[1].v[0] - k[0].v[0] - 0.2) < 1e-9);

  w = world(); c = w.add({ size: [400, 300] });
  c.m[1].raw.set(keys([[0, 50, 5, 0, 80], [2, 100, 5, 40, 0]]));
  const smooth = c.m[1].raw.at(sec(1)) / 50;
  w.sim.select(c);
  okRes(w.host("frameClip", { kind: "fill" }));
  near(box(c), [0, -180, 1920, 1260], 0.01);
  assert.ok(Math.abs(c.m[1].raw.at(sec(1)) / c.m[1].raw.at(0) - smooth) < 0.001, "a suavização continua igual mesmo com a alça guardada em velocidade");
  const film0 = film(c);
  okRes(w.host("undoLast"));
  assert.ok(Math.abs(c.m[1].raw.at(sec(1)) / 50 - smooth) < 0.001, "e o desfazer devolve a curva");
  okRes(w.host("redoLast")); assert.ok(drift(film0, film(c)) < 0.4);

  w = world(); c = w.add({ size: [1000, 500] }); c.m[4].setValue(30); c.m[5].setValue([0, 0]);
  w.sim.select(c);
  okRes(w.host("frameClip", { kind: "fit", margin: 5 }));
  const b = box(c); assert.ok(b[0] >= 95.9 && b[1] >= 53.9 && b[2] <= 1824.1 && b[3] <= 1026.1);
  const mid = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  okRes(w.host("rotate", { degrees: 90 }));
  const r = box(c); near([(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], mid, 0.001); assert.equal(c.m[4].getValue(), 120);

  w = world();
  const three = [0.1, 0.35, 0.9].map((x, i) => { const q = w.add({ track: i, size: [200, 200] }); q.m[0].setValue([x, 0.5]); return q; });
  w.sim.select(...three);
  okRes(w.host("distribute", { axis: "x" }));
  const xs = three.map((q) => box(q)); assert.ok(Math.abs((xs[1][0] - xs[0][2]) - (xs[2][0] - xs[1][2])) < 0.001); assert.ok(Math.abs(xs[2][2] - (0.9 * W + 100)) < 0.001);
  okRes(w.host("distribute", { axis: "x", gap: 24 }));
  const g = three.map((q) => box(q)); assert.ok(Math.abs(g[1][0] - g[0][2] - 24) < 0.001);
});

test("zerar pede confirmação quando há animação, e o desfazer devolve tudo", () => {
  const w = world(), c = w.add();
  c.m[1].raw.set(keys([[0, 50, 5, 0, 0], [1, 90, 5, 30, 0]])); c.m[0].setValue([0.2, 0.2]);
  const before = film(c);
  w.sim.select(c);
  const ask = w.host("reset", { what: "all" });
  assert.equal(ask.ok, false); assert.equal(ask.confirm, true);
  assert.ok(drift(before, film(c)) === 0);
  okRes(w.host("reset", { what: "all", force: true }));
  assert.equal(c.m[1].isTimeVarying(), false); assert.equal(c.m[1].getValue(), 100);
  okRes(w.host("undoLast"));
  assert.ok(drift(before, film(c)) < 0.4);
});

test("desfazer recusa quando o clipe foi editado depois ou outra sequência está aberta", () => {
  const w = world(), c = w.add();
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0 }));
  const kept = c.m[0].getValue();
  c.m[0].setValue([0.9, 0.9]);
  assert.equal(w.host("undoLast").changed, true);
  c.m[0].setValue(kept);
  w.sim.seq.sequenceID = "outra";
  assert.equal(w.host("undoLast").retryable, true);
  w.sim.seq.sequenceID = "seq-1";
  okRes(w.host("undoLast"));
  near(c.m[5].getValue(), [0.5, 0.5]);
});

test("erro em um clipe não estraga os outros nem deixa aquele pela metade", () => {
  const w = world(), a = w.add(), b = w.add({ track: 1, name: "ruim" });
  b.m[5].setValue = () => { throw new Error("recusado"); };
  const before = JSON.stringify(b.m[0].getValue());
  w.sim.select(a, b);
  const r = w.host("moveAnchor", { fx: 0, fy: 0 });
  assert.equal(r.ok, true); assert.equal(r.data.done, 1); assert.match(r.data.errors[0], /ruim: recusado/);
  assert.equal(JSON.stringify(b.m[0].getValue()), before);
});

test("tamanho com vírgula decimal e pixel não quadrado; clipe acelerado", () => {
  const w = world(), c = w.add({ size: [1440, 1080] });
  c.item.getProjectMetadata = () => "<x>Column.Intrinsic.VideoInfo>1440 x 1080 (1,3333)</x>";
  w.sim.select(c);
  assert.equal(w.host("selectionInfo", {}).data.clips[0].w, 1920);
});

test("sem seleção, sem sequência e entrada inválida: mensagem clara, nada muda", () => {
  const w = world(), c = w.add();
  w.sim.select();
  assert.match(w.host("moveAnchor", { fx: 0, fy: 0 }).error, /Selecione/);
  w.sim.select(c);
  const s = w.sim.state();
  for (const bad of [{ fx: "x", fy: 0 }, { fx: 1e9, fy: 0 }, {}]) assert.equal(w.host("moveAnchor", bad).ok, false);
  assert.equal(w.host("align", { side: "../x" }).ok, false);
  assert.equal(w.host("reset", { what: "tudo" }).ok, false);
  assert.equal(w.sim.state(), s);
});

test("sorteio: 300 clipes com tudo misturado, desvio máximo abaixo de 1 pixel", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, R = (a, b) => a + rnd() * (b - a);
  const anim = (p, make) => p.raw.set(keys(Array.from({ length: 2 + Math.floor(rnd() * 3) }, (_, i) => [i * R(0.8, 1), make(), [0, 4, 5][Math.floor(rnd() * 3)], 0, 0])));
  let worst = 0;
  for (let n = 0; n < 300; n++) {
    const w = world({ curvedPath: rnd() < 0.5 }), c = w.add({ size: [Math.round(R(200, 4000)), Math.round(R(200, 4000))], dur: 4 });
    const fill = (p, i) => {
      rnd() < 0.4 ? anim(p[i.pos], () => [R(0, 1), R(0, 1)]) : p[i.pos].setValue([R(0, 1), R(0, 1)]);
      rnd() < 0.4 ? anim(p[i.scale], () => R(10, 200)) : p[i.scale].setValue(R(10, 200));
      p[i.uniform].setValue(rnd() < 0.5); rnd() < 0.3 ? anim(p[i.width], () => R(10, 200)) : p[i.width].setValue(R(10, 200));
      rnd() < 0.3 ? anim(p[i.rot], () => R(-180, 180)) : p[i.rot].setValue(R(-180, 180));
    };
    fill(c.m, M);
    if (rnd() < 0.6) { const t = c.transform(); fill(t, T); if (rnd() < 0.3) t[5].setValue(R(-30, 30)); }
    const before = film(c);
    w.sim.cti = R(0, 3.9); w.sim.select(c);
    const r = w.host("moveAnchor", { fx: R(0, 1), fy: R(0, 1) });
    assert.equal(r.ok, true, r.error);
    const moved = drift(before, film(c));
    okRes(w.host("undoLast"));
    const undone = drift(before, film(c));
    worst = Math.max(worst, moved, undone);
  }
  assert.ok(worst < 0.75, "pior desvio " + worst + " px");
});

// ---- velocidade e nest

test("clipe em 80% com zoom animado: o keyframe está no tempo da mídia e a imagem não sai do lugar", () => {
  const w = world(), c = w.add({ speed: 0.8, inSec: 2, dur: 4 });
  c.m[1].raw.set(keys([[2, 100, 5, 0, 0], [4.4, 170, 5, 0, 0]]));
  const before = film(c);
  w.sim.cti = 1.5;
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 1, fy: 0 }));
  assert.ok(drift(before, film(c)) < 0.4);

  // Partir do novo ponto: a imagem fica parada no quadro do playhead, que é 2 + 1,5 × 0,8 na mídia
  const d = w.add({ track: 1, speed: 0.8, inSec: 2 });
  d.m[1].raw.set(keys([[2, 100], [4.4, 170]]));
  const at = sec(2 + 1.5 * 0.8), was = corners(d, at);
  w.sim.select(d);
  okRes(w.host("moveAnchor", { fx: 1, fy: 1, mode: "pivot" }));
  assert.ok(drift([was], [corners(d, at)]) < 0.001);
});

test("nest: o centro é o da imagem original, e não o da composição", () => {
  const w = world(), n = w.sim.addSequence("Nest", W, H);
  const photo = w.add({ into: n, size: [1080, 1920] });
  photo.m[0].setValue([0.25, 0.4]); photo.m[1].setValue(40); // 432 x 768 com centro em 480, 432
  const c = w.add({ item: n.item });
  c.m[0].setValue([0.6, 0.3]); c.m[1].setValue(120);
  c.m[1].raw.set(keys([[0, 100, 5, 0, 0], [2, 150, 5, 0, 0]]));
  c.item.size = [W, H];
  const before = film(c), inside = photo.m.map((p) => JSON.stringify(p.getValue()));
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0.5, fy: 0.5 }));
  near(c.m[5].getValue(), [0.25, 0.4]);
  okRes(w.host("moveAnchor", { fx: 0, fy: 1 }));
  near(c.m[5].getValue(), [(480 - 216) / W, (432 + 384) / H]);
  assert.ok(drift(before, film(c)) < 0.4);
  assert.deepEqual(photo.m.map((p) => JSON.stringify(p.getValue())), inside, "o que está dentro da nest não muda");
  const info = w.host("selectionInfo", {}).data.clips[0];
  assert.equal(info.nest, true);
  near([info.ratio], [432 / 768]);
  near(info.anchor, [0, 1]);
  okRes(w.host("moveAnchor", { fx: 0.5, fy: 0.5, nest: false }));
  near(c.m[5].getValue(), [0.5, 0.5]);
});

test("nest: conta Crop e Transform de dentro, junta vários clipes e ignora o que não aparece", () => {
  const w = world(), n = w.sim.addSequence("Nest", W, H), c = w.add({ item: n.item });
  const a = w.add({ into: n, size: [W, H] });
  a.m[8].setValue(17); a.m[10].setValue(10);
  a.transform({ 3: 50 });
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0 }));
  near(c.m[5].getValue(), [0.25, 0.25], 1e-6, "Transform menor que o Crop");

  const b = w.add({ into: n, track: 1, size: [200, 200] });
  b.m[0].setValue([0.9, 0.9]);
  okRes(w.host("moveAnchor", { fx: 1, fy: 1 }));
  near(c.m[5].getValue(), [0.9 + 100 / W, 0.9 + 100 / H]);
  for (const hide of [() => { b.disabled = true; }, () => { b.disabled = false; n.tracks[1].muted = true; }, () => { n.tracks[1].muted = false; b.comps[0].properties[0].setValue(0); }]) {
    hide();
    okRes(w.host("moveAnchor", { fx: 1, fy: 1 }));
    near(c.m[5].getValue(), [0.75, 0.75]);
  }
});

test("nest: vale o quadro do playhead, com entrada cortada, velocidade, buraco vazio e nest dentro de nest", () => {
  const w = world(), n = w.sim.addSequence("Nest", W, H), deep = w.sim.addSequence("Dentro", W, H);
  const p1 = w.add({ into: n, size: [400, 400], dur: 2 }), p2 = w.add({ into: deep, size: [400, 400], dur: 9 });
  p1.m[0].setValue([0.2, 0.5]); p2.m[0].setValue([0.8, 0.5]);
  w.add({ into: n, item: deep.item, start: 4, dur: 4 });
  const c = w.add({ item: n.item, inSec: 1, speed: 2, dur: 3 });
  const pick = (cti) => { w.sim.cti = cti; w.sim.select(c); okRes(w.host("moveAnchor", { fx: 0.5, fy: 0.5 })); return c.m[5].getValue(); };
  near(pick(0.2), [0.2, 0.5]);
  near(pick(2), [0.8, 0.5], 1e-6, "1 + 2 × 2 = 5 s, já na segunda");
  near(pick(0.7), [0.2, 0.5], 1e-6, "2,4 s é buraco: vale o clipe mais perto");
});

test("nest: camada de ajuste não vira o tamanho, texto avisa e PNG de dentro entra na lista de medir", () => {
  const w = world(), n = w.sim.addSequence("Nest", W, H), c = w.add({ item: n.item });
  const png = w.add({ into: n, size: [1000, 1000], path: "C:/m/logo.png" });
  w.add({ into: n, track: 1, adj: true });
  w.sim.select(c);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0.5 }));
  near(c.m[5].getValue(), [(W / 2 - 500) / W, 0.5]);
  const stills = w.host("selectionInfo", { stills: true }).data.stills;
  assert.deepEqual(stills, [{ id: png.item.nodeId, path: "C:/m/logo.png" }]);
  okRes(w.host("moveAnchor", { fx: 0, fy: 0.5, boxes: { [png.item.nodeId]: [0.4, 0.4, 0.6, 0.6] } }));
  near(c.m[5].getValue(), [(W / 2 - 100) / W, 0.5]);
  w.add({ into: n, track: 2, size: null, name: "Texto" });
  assert.ok(okRes(w.host("moveAnchor", { fx: 0, fy: 0.5 })).warnings.includes("nest-size"));
});
