"use strict";

// Acutis: copiar e colar, espelhar, tela dividida e escalonar, no Premiere simulado.
const test = require("node:test"), assert = require("node:assert/strict");
const { createPremiere, TICKS } = require("./helpers/premiere-sim.js");
const W = 1920, H = 1080, F = TICKS / 30, sec = (s) => Math.round(s * TICKS);
const keys = (l) => l.map(([t, v, i, a, b]) => ({ t: sec(t), v, i: i || 0, in: a, out: b }));

function world(opts) {
  const sim = createPremiere(Object.assign({ videoEffects: ["Gaussian Blur", "Horizontal Flip", "Vertical Flip"] }, opts)), host = sim.load("acutis");
  const add = (track, o = {}) => {
    const c = sim.put("video", track, sim.Item(o.name || "c" + track, { size: o.size || [W, H] }), o.start || 0, o.dur || 4);
    for (const n of ["Anti-flicker Filter", "Crop Left", "Crop Top", "Crop Right", "Crop Bottom"]) c.comps[1].properties.push(sim.prop(n, 0));
    c.m = c.comps[1].properties; c.inT = sec(o.inSec || 0); if (o.speed) c.speed = o.speed;
    return c;
  };
  const run = (fn, a) => { const r = host(fn, a || {}); assert.equal(r.ok, true, r.error); assert.deepEqual(r.data.errors || [], []); return r.data; };
  return { sim, host, add, run };
}
/** Retângulo visível na tela (sem giro), já com o Crop do Motion e as inversões. */
function shown(c, t = c.inT) {
  const [w, h] = c.item.size, at = (n) => c.m[n].raw.at(t), s = at(1) / 100, P = at(0), A = at(5);
  const b = [w * at(7) / 100, h * at(8) / 100, w * (1 - at(9) / 100), h * (1 - at(10) / 100)];
  return [P[0] * W + (b[0] - A[0] * w) * s, P[1] * H + (b[1] - A[1] * h) * s, P[0] * W + (b[2] - A[0] * w) * s, P[1] * H + (b[3] - A[1] * h) * s];
}
const near = (a, b, tol = 1e-6, msg = "") => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, msg + " " + JSON.stringify(a) + " ≠ " + JSON.stringify(b)));

test("copiar o anchor: o mesmo ponto da imagem vale em clipes de outro tamanho e com Crop", () => {
  const w = world(), a = w.add(0), b = w.add(1, { size: [400, 1000] });
  assert.match(w.host("pasteAnchor", {}).error, /Copie primeiro/);
  w.sim.select(a); w.run("moveAnchor", { fx: 0.25, fy: 1 });
  assert.equal(w.run("copyAnchor").name, "c0");
  b.m[7].setValue(50);
  const was = shown(b);
  w.sim.select(b); w.run("pasteAnchor");
  near(b.m[5].getValue(), [0.625, 1]);
  near(shown(b), was);
  assert.equal(w.run("selectionInfo").copiedAnchor, "c0");
});

test("copiar o movimento: valores, animação e tempo contado do começo do clipe, até com velocidade diferente", () => {
  const w = world(), a = w.add(0, { inSec: 3 }), b = w.add(1, { inSec: 10, speed: 0.5 }), still = w.add(2);
  a.m[0].setValue([0.2, 0.8]); a.m[4].setValue(15);
  a.m[1].raw.set(keys([[3, 50, 5, 0, 0], [5, 120, 5, 0, 0]]));
  b.m[0].raw.set(keys([[10, [0, 0]], [11, [1, 1]]])); b.m[7].setValue(20);
  w.sim.select(a); assert.equal(w.run("copyMotion").animated, true);
  const state = w.sim.state();
  w.sim.select(b, still); assert.equal(w.run("pasteMotion").done, 2);
  for (let f = 0; f < 120; f++) {
    const want = a.m[1].raw.at(a.inT + f * F);
    assert.ok(Math.abs(b.m[1].raw.at(b.inT + f * F * 0.5) - want) < 0.05, "quadro " + f);
    assert.ok(Math.abs(still.m[1].raw.at(f * F) - want) < 0.05);
  }
  assert.equal(b.m[0].isTimeVarying(), false); near(b.m[0].getValue(), [0.2, 0.8]);
  assert.equal(b.m[4].getValue(), 15); assert.equal(b.m[7].getValue(), 20, "o Crop não é copiado");
  w.run("undoLast");
  // O valor parado que fica escondido sob os keyframes pode mudar; o que aparece na tela, não
  const visible = (s) => JSON.stringify(JSON.parse(s), (k, v) => (v && v.keys ? { name: v.name, keys: v.keys } : v));
  assert.equal(visible(w.sim.state()), visible(state));
});

test("espelhar: a imagem fica no lugar, com Crop trocado de lado; de novo volta ao original", () => {
  const w = world(), c = w.add(0);
  c.m[7].setValue(30); c.m[8].setValue(5); c.m[0].setValue([0.4, 0.6]);
  c.m[1].raw.set(keys([[0, 100], [2, 150]]));
  const box = [0, 1, 2].map((s) => shown(c, sec(s))), state = w.sim.state(), n = c.comps.length;
  w.sim.select(c);
  w.run("flip", { axis: "x" });
  assert.equal(c.comps.length, n + 1); assert.match(c.comps[2].matchName, /Horizontal Flip/);
  assert.deepEqual([c.m[7].getValue(), c.m[9].getValue(), c.m[8].getValue()], [0, 30, 5]);
  [0, 1, 2].forEach((s) => near(shown(c, sec(s)), box[s], 0.3));
  w.run("undoLast"); assert.equal(w.sim.state(), state);
  w.run("redoLast"); assert.equal(c.comps.length, n + 1);
  w.run("flip", { axis: "x" });
  assert.equal(c.comps.length, n, "espelhar de novo tira o efeito");
  [0, 1, 2].forEach((s) => near(shown(c, sec(s)), box[s], 0.3));
  w.run("undoLast"); assert.equal(c.comps.length, n + 1);
  w.run("flip", { axis: "y" }); assert.equal(c.comps.length, n + 2);
});

test("espelhar sem o efeito instalado: mensagem clara e nada muda", () => {
  const w = world({ videoEffects: ["Transform"] }), c = w.add(0), state = w.sim.state();
  c.m[7].setValue(10); w.sim.select(c);
  const before = w.sim.state(), r = w.host("flip", { axis: "x" });
  assert.equal(r.ok, false); assert.match(r.error, /não achei o efeito/);
  assert.equal(w.sim.state(), before); assert.notEqual(state, before);
});

test("tela dividida: cada clipe cobre exatamente a sua parte, da trilha de baixo para a de cima", () => {
  const w = world(), a = w.add(0), b = w.add(1, { size: [1080, 1920] }), c = w.add(2, { size: [640, 480] });
  b.m[8].setValue(17); b.m[10].setValue(10); // Crop do usuário
  a.m[4].setValue(180);
  w.sim.select(c, a, b);
  const three = [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]];
  a.m[4].setValue(0);
  const state = w.sim.state();
  w.run("splitScreen", { cells: three, gap: 0 });
  near(shown(a), [0, 0, 640, 1080], 1e-6); near(shown(b), [640, 0, 1280, 1080], 1e-6); near(shown(c), [1280, 0, 1920, 1080], 1e-6);
  assert.ok(b.m[8].getValue() >= 17 - 1e-9 && b.m[10].getValue() >= 10 - 1e-9, "não mostra o que o usuário tinha cortado");
  // Trocar de modelo não acumula cortes
  const grid = [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
  w.run("splitScreen", { cells: grid, gap: 20 });
  near(shown(a), [0, 0, 950, 530], 1e-6); near(shown(b), [970, 0, 1920, 530], 1e-6); near(shown(c), [0, 550, 950, 1080], 1e-6);
  assert.ok(a.m[7].getValue() < 1e-6 && a.m[8].getValue() < 1e-6 + 100, "sobra pouca coisa cortada no 16:9");
  w.run("undoLast"); w.run("undoLast");
  assert.equal(w.sim.state(), state);
  assert.match(w.host("splitScreen", { cells: grid.slice(0, 2) }).error, /tem 2 partes, e há 3/);
});

test("tela dividida: clipe inclinado ou com Crop animado é recusado sem mudar; 90° funciona", () => {
  const w = world(), a = w.add(0), b = w.add(1);
  a.m[4].setValue(20); b.m[7].raw.set(keys([[0, 0], [1, 30]]));
  w.sim.select(a, b);
  const state = w.sim.state(), r = w.host("splitScreen", { cells: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] });
  assert.equal(r.ok, false); assert.equal(w.sim.state(), state); assert.equal(r.errors.length, 2);
  a.m[4].setValue(90); w.sim.select(a);
  w.run("splitScreen", { cells: [[0, 0, 0.5, 1]] });
  const s = a.m[1].getValue() / 100;
  near([W * (1 - (a.m[7].getValue() + a.m[9].getValue()) / 100) * s, H * (1 - (a.m[8].getValue() + a.m[10].getValue()) / 100) * s], [1080, 960], 1e-6);
});

test("escalonar: um clipe por trilha, com o som vinculado junto, nas duas ordens e com desfazer", () => {
  const w = world(), list = [w.add(0, { start: 2 }), w.add(1, { start: 1 }), w.add(2, { start: 3 })];
  const sound = w.sim.put("audio", 0, w.sim.Item("som", {}), 1, 4);
  list[1].linked = [sound];
  const at = () => list.map((c) => Math.round(c.start / F));
  w.sim.select(...list);
  w.run("stagger", { frames: 5 });
  assert.deepEqual(at(), [30, 35, 40]); assert.equal(sound.start, list[1].start);
  w.run("undoLast");
  assert.deepEqual(at(), [60, 30, 90]); assert.equal(sound.start, sec(1));
  w.run("redoLast"); assert.deepEqual(at(), [30, 35, 40]);
  w.run("stagger", { frames: 10, reverse: true }); assert.deepEqual(at(), [50, 40, 30]);
  w.run("stagger", { frames: 0 }); assert.deepEqual(at(), [30, 30, 30]);
});

test("escalonar: recusa bater em outro clipe, e volta atrás se o Premiere mover de outro jeito", () => {
  let w = world(), a = w.add(0), b = w.add(1); w.add(1, { start: 4 });
  w.sim.select(a, b);
  let state = w.sim.state(), r = w.host("stagger", { frames: 5 });
  assert.equal(r.ok, false); assert.match(r.error, /bateria em outro clipe/); assert.equal(w.sim.state(), state);
  w = world({ move: "nothing" }); a = w.add(0, { start: 1 }); b = w.add(1, { start: 1 }); w.sim.select(a, b);
  state = w.sim.state(); r = w.host("stagger", { frames: 5 });
  assert.equal(r.data.errors.length, 1); assert.equal(w.sim.state(), state);
  // Tempo direto em vez de soma: o resultado final é o mesmo
  w = world({ move: "absolute" }); a = w.add(0, { start: 1 }); b = w.add(1, { start: 1 }); w.sim.select(a, b);
  w.run("stagger", { frames: 5 }); assert.deepEqual([a.start, b.start].map((x) => Math.round(x / F)), [30, 35]);
  w.run("undoLast"); assert.deepEqual([a.start, b.start].map((x) => Math.round(x / F)), [30, 30]);
});
