"use strict";

// Acutis com o Motor TTM: a animação continua igual na tela, agora com poucos keyframes. O motor que roda aqui é o main.js de verdade.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createPremiere, TICKS } = require("./helpers/premiere-sim.js");
const { connectMotor } = require("./helpers/motor-bridge.js");
const lib = require("../plugins/acutis/lib/acutis-core.js"), core = require("../plugins/acutis/lib/core-bridge");
const ROOT = path.join(__dirname, "..", "plugins", "acutis"), W = 1920, H = 1080, FPS = 30;
const sec = (s) => Math.round(s * TICKS), keys = (l) => l.map(([t, v, i, a, b]) => ({ t: sec(t), v, i: i || 0, in: a, out: b }));

async function world(t, o = {}) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "acutis-m-"));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const sim = createPremiere(), host = sim.load("acutis"), link = await connectMotor(t, sim), sent = [], calls = [];
  const c = sim.put("video", 0, sim.Item("a", { size: [W, H] }), 0, 4);
  for (const n of ["Anti-flicker Filter", "Crop Left", "Crop Top", "Crop Right", "Crop Bottom"]) c.comps[1].properties.push(sim.prop(n, 0));
  sim.select(c);
  const cep = {
    addEventListener() {}, dispatchEvent: (e) => sent.push({ type: e.type.split(".").pop(), data: JSON.parse(e.data) }),
    evalScript(code, done) {
      if (/^\$\._TTM_ACUTIS && /.test(code)) return done(lib.hostBuild(ROOT));
      const m = code.match(/^\$\._TTM_ACUTIS\.(\w+)\(([\s\S]*)\)$/);
      calls.push(m[1]);
      if (o.before) o.before(m[1], c);
      return done(JSON.stringify(host(m[1], JSON.parse(JSON.parse(m[2])))));
    }
  };
  const app = lib.createAcutis({ core, root: ROOT, cep, baseDir, extensionId: "x", motor: o.motor || link.motor });
  return { sim, app, c, m: c.comps[1].properties, sent, calls, ...link };
}
function film(c) {
  const p = c.comps[1].properties, out = [];
  for (let f = 0; f < 120; f++) {
    const t = Math.round(f * TICKS / FPS), at = (n) => p[n].raw.at(t), s = at(1) / 100, r = at(4) * Math.PI / 180, A = at(5), P = at(0);
    out.push([[0, 0], [W, 0], [W, H]].map(([x, y]) => { const dx = (x - A[0] * W) * s, dy = (y - A[1] * H) * s; return [P[0] * W + dx * Math.cos(r) - dy * Math.sin(r), P[1] * H + dx * Math.sin(r) + dy * Math.cos(r)]; }));
  }
  return out;
}
const drift = (a, b) => Math.max(...a.flatMap((q, f) => q.map((p, i) => Math.hypot(p[0] - b[f][i][0], p[1] - b[f][i][1]))));
const ease = (v) => [v, 5, { v: 0, x: 0.7 }, { v: 0, x: 0.7 }];
const count = (p) => p.raw.keys().length;

test("zoom suave: 2 keyframes na Position, e a imagem não sai do lugar em nenhum quadro", async (t) => {
  const w = await world(t);
  w.m[1].raw.set(keys([[0.5, ...ease(100)], [2.5, ...ease(180)]]));
  const before = film(w.c), r = await w.app.act("moveAnchor", { fx: 0, fy: 1 });
  assert.equal(r.ok, true, r.error); assert.equal(r.data.motorError, undefined);
  assert.equal(count(w.m[0]), 2); assert.equal(r.data.bakedKeys, 2);
  assert.ok(drift(before, film(w.c)) < 0.6, "desvio " + drift(before, film(w.c)));
  assert.equal(w.world.sequences.length, 1, "nada sobra no projeto");
  assert.equal(w.world.history.length, 1);
  const armed = w.sent.filter((e) => e.type === "armed");
  assert.equal(armed.length, 1); assert.deepEqual([armed[0].data.before, armed[0].data.after], [1, 2]);
});

test("desfazer e refazer com o motor: volta tudo, e refaz com 2 keyframes", async (t) => {
  const w = await world(t);
  w.m[1].raw.set(keys([[0.5, ...ease(100)], [2.5, ...ease(180)]]));
  const before = film(w.c);
  await w.app.act("moveAnchor", { fx: 1, fy: 0 });
  let r = await w.app.undo(true);
  assert.equal(r.ok, true, r.error);
  assert.equal(w.m[0].isTimeVarying(), false); assert.deepEqual([...w.m[0].getValue()], [0.5, 0.5]); assert.deepEqual([...w.m[5].getValue()], [0.5, 0.5]);
  assert.equal(w.world.history.length, 0, "o passo do motor saiu do histórico do Premiere");
  r = await w.app.redo(true);
  assert.equal(r.ok, true, r.error);
  assert.equal(count(w.m[0]), 2); assert.deepEqual([...w.m[5].getValue()], [1, 0]);
  assert.ok(drift(before, film(w.c)) < 0.6);
  r = await w.app.undo(false, true);
  assert.equal(r.ok, true, r.error); assert.equal(w.m[0].isTimeVarying(), false);
});

test("vários cliques: cada um parte do original e continua com 2 keyframes", async (t) => {
  const w = await world(t);
  w.m[1].raw.set(keys([[0.5, ...ease(100)], [2.5, ...ease(180)]]));
  const before = film(w.c);
  for (const [fx, fy] of [[0, 0], [1, 1], [0, 0.5], [1, 0]]) {
    const r = await w.app.act("moveAnchor", { fx, fy });
    assert.equal(r.ok, true, r.error); assert.equal(count(w.m[0]), 2);
    assert.ok(drift(before, film(w.c)) < 0.6);
  }
  for (let n = 0; n < 4; n++) { const r = await w.app.undo(false, true); assert.equal(r.ok, true, r.error); assert.ok(drift(before, film(w.c)) < 0.6, "desfazer " + n); }
  assert.equal(w.m[0].isTimeVarying(), false);
});

test("curva que passa do ponto, Position já animada e giro: menos keyframes, mesma imagem", async (t) => {
  for (const [name, set, max] of [
    ["passa do ponto", (m) => m[1].raw.set(keys([[0.5, 60, 5, { v: 0, x: 0.3 }, { v: 300, x: 0.4 }], [2, 100, 5, { v: 0, x: 0.6 }, { v: 0, x: 0.3 }]])), 6],
    ["Position animada", (m) => { m[1].raw.set(keys([[0, ...ease(100)], [3, ...ease(160)]])); m[0].raw.set(keys([[0, [0.3, 0.5]], [3, [0.7, 0.5]]])); }, 64] /* caminho curvo na tela: o Premiere só anda em reta, então fica a versão por quadro */,
    ["giro", (m) => m[4].raw.set(keys([[0, ...ease(0)], [3, ...ease(12)]])), 40]
  ]) {
    const w = await world(t);
    set(w.m);
    const before = film(w.c), r = await w.app.act("moveAnchor", { fx: 0, fy: 0 });
    assert.equal(r.ok, true, r.error);
    assert.ok(drift(before, film(w.c)) < 0.8, name + ": desvio " + drift(before, film(w.c)));
    assert.ok(count(w.m[0]) <= max, name + ": " + count(w.m[0]) + " keyframes");
  }
});

test("preencher o quadro com zoom suave: a Escala também fica com 2 keyframes", async (t) => {
  const w = await world(t);
  w.m[1].raw.set(keys([[0.5, ...ease(50)], [2.5, ...ease(90)]]));
  const r = await w.app.act("frameClip", { kind: "fill" });
  assert.equal(r.ok, true, r.error); assert.equal(count(w.m[1]), 2);
  assert.ok(Math.abs(w.m[1].raw.at(sec(1.5)) / w.m[1].raw.at(sec(0.5)) - 1.4) < 0.002);
});

test("motor ausente, que falha ou que grava errado: fica a versão com um keyframe por quadro, igual na tela", async (t) => {
  const missing = Object.assign(new Error("não instalado"), { code: "NOT_INSTALLED" });
  const cases = {
    missing: { motor: { ping: () => Promise.reject(missing) } },
    failed: { motor: { ping: async () => ({}), request: async (c) => { if (c === "read") throw new Error("caiu"); return {}; } } }
  };
  for (const [name, o] of Object.entries(cases)) {
    const w = await world(t, o);
    w.m[1].raw.set(keys([[0.5, ...ease(100)], [2.5, ...ease(180)]]));
    const before = film(w.c), r = await w.app.act("moveAnchor", { fx: 0, fy: 1 });
    assert.equal(r.ok, true, r.error); assert.equal(r.data.motor, name);
    assert.ok(count(w.m[0]) > 10); assert.ok(drift(before, film(w.c)) < 0.4);
    assert.equal((await w.app.undo(true)).ok, true); assert.equal(w.m[0].isTimeVarying(), false);
  }
  // Gravou, mas a conferência do host reprova: volta sozinho
  const w = await world(t, { before: (fn, c) => { if (fn === "nativeFinish") { const k = c.comps[1].properties[0].raw; k.set(k.keys().map((x) => ({ ...x, v: [x.v[0] + 0.01, x.v[1]] }))); } } });
  w.m[1].raw.set(keys([[0.5, ...ease(100)], [2.5, ...ease(180)]]));
  const before = film(w.c), r = await w.app.act("moveAnchor", { fx: 0, fy: 1 });
  assert.equal(r.ok, true, r.error); assert.equal(r.data.motor, "failed");
  assert.ok(drift(before, film(w.c)) < 0.4);
  assert.equal((await w.app.undo(false, true)).ok, true); assert.equal(w.m[0].isTimeVarying(), false);
});

test("desfazer sobre uma Position com curva do usuário: ela volta com os keyframes dela, sem virar um por quadro", async (t) => {
  const w = await world(t);
  w.m[1].raw.set(keys([[0.5, ...ease(100)], [2.5, ...ease(180)]]));
  w.m[0].raw.set(keys([[0.2, ...ease([0.3, 0.4])], [1.7, ...ease([0.6, 0.7])]]));
  const before = film(w.c);
  await w.app.act("moveAnchor", { fx: 0, fy: 0 });
  const r = await w.app.undo(false, true);
  assert.equal(r.ok, true, r.error);
  assert.ok(drift(before, film(w.c)) < 0.6);
  assert.equal(count(w.m[0]), 2);
});
