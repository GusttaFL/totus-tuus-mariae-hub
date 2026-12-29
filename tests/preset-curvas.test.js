"use strict";
// Curva dos presets de ponta a ponta: host de verdade do Augustinus + Motor TTM de verdade, contra os dois simuladores.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), os = require("os"), path = require("path");
const core = require("../plugins/augustinus/lib/core-bridge"), curve = require("../packages/core-bridge/motor-curve");
const { createPresetCurves, readCaptured } = require("../plugins/augustinus/lib/preset-curves.js");
const S = require("./helpers/premiere-sim.js"), { createFake, Param, Comp, Clip, Sequence, linearKeys, SEC } = require("./helpers/fake-uxp-premiere");

const kf = (t, v, i, iv, ix, ov, ox) => ({ timeSec: t, offsetFromIn: t, offsetFromOut: 2 - t, normalizedRatio: t / 2, value: v, interpolation: i, inTangentY: iv, inTangentX: ix, outTangentY: ov, outTangentX: ox });
const fx = (keys, name) => ({ mediaType: "video", matchName: "AE.Transform", displayName: "Transform", params: [{ name: name || "Amount", propIndex: 0, propCount: 2, value: null, keyframes: keys }] });
// As duas curvas do BRILIN POP RAPIDO: iguais no valor, diferentes na chegada
const A = [kf(0, 100, 5, 0, 1 / 6, 0, 1 / 3), kf(1, 0, 5, 29.19, 1, 0, 1 / 6)], B = [kf(0, 100, 5, 0, 1 / 6, 0, 1 / 3), kf(1, 0, 5, 0, 1, 0, 1 / 6)];

async function rig(t, opts) {
  const o = opts || {}, sim = S.createPremiere({ videoEffects: ["Transform"] }), media = sim.Item("v.mov", { path: "C:\\v.mov", durSec: 60 });
  const clip = sim.put("video", 0, media, 3, o.dur || 5), run = sim.load("augustinus"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-curvas-"));
  sim.select(clip);
  let world = null, params = [], calls = [];
  const evalHost = async (name, payload) => {
    calls.push(name);
    if (name === "motorUndoImport") { world.undo(); return { ok: true, data: {} }; }
    if (name === "motorUndoStep") { world.undo(); return { ok: true, data: {} }; }
    const r = run(name, payload);
    if (name === "prepareNativeCurves" && r.ok && r.data.items.length && !o.noMotor) {
      // O motor vê o mesmo clipe que o host acabou de gravar
      const comps = clip.comps.map((c) => new Comp(c.matchName, Array.from(c.properties, (p) => { const q = new Param(p.displayName, "d", linearKeys((p.dump().keys || []).map((k) => [k.t / SEC, k.v]))); params.push(q); return q; })));
      const T0 = r.data.items[0].target;
      if (o.tamper) o.tamper(comps);
      world = createFake({ dir, sequences: [new Sequence("Seq", T0.sequenceId, [[new Clip(T0.clipStart, T0.clipEnd, comps)]])] });
      world.comps = comps;
      while (!fs.existsSync(path.join(dir, "alive.json"))) await new Promise((k) => setTimeout(k, 5));
    }
    return r;
  };
  t.after(() => { if (world) world.stop(); setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 50); });
  const motor = o.noMotor ? core.createMotorClient({ appData: dir }) : core.createMotorClient({ dir });
  return { clip, run, calls, curves: createPresetCurves({ core, evalHost, motor }), world: () => world };
}
const alcas = (p) => { const k = p.list(); return [k[0].out.v, k[0].out.x, k[1].in.v, k[1].in.x]; };
const perto = (a, b, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-3 * Math.max(1, Math.abs(b[i])), (msg || "") + " " + a + " x " + b));

test("preset com curva: os dois efeitos iguais recebem a própria alça, só com os keyframes do preset", async (t) => {
  const w = await rig(t), r = w.run("applyPreset", { name: "BRILIN", anchorMode: "anchor_in", components: [fx(A), fx(B)] });
  assert.equal(r.data.simplifiedCurves, 2);
  const c = await w.curves.applyPending("BRILIN");
  assert.deepEqual([c.applied, c.failed, c.warnings], [2, [], []]);
  const ps = w.world().comps.filter((x) => x.match === "AE.Transform").map((x) => x.params[0]);
  perto(alcas(ps[0]), [0, 1 / 3, 29.19, 1], "primeiro"); perto(alcas(ps[1]), [0, 1 / 3, 0, 1], "segundo");
  ps.forEach((p) => assert.equal(p.keys.length, 2));
  assert.equal(w.world().history.length, 1, "um passo só, sem sobra da importação");
  assert.equal((await w.curves.applyPending("de novo")).applied, 0, "não repete a ação anterior");
});
test("âncora esticada: a velocidade acompanha a nova duração e o desenho continua igual", async (t) => {
  const w = await rig(t, { dur: 8 }); // preset de 2 s num clipe de 8 s: trecho de 1 s vira 4 s
  w.run("applyPreset", { name: "x", anchorMode: "scale", components: [fx(A)] });
  assert.equal((await w.curves.applyPending("x")).applied, 1);
  perto(alcas(w.world().comps[2].params[0]), [0, 1 / 3, 29.19 / 4, 1]);
});
test("ponta linear junto de curva usa a alça guardada; duas lineares ficam retas e não chamam o motor", async (t) => {
  const w = await rig(t);
  w.run("applyPreset", { name: "x", anchorMode: "anchor_in", components: [fx([kf(0, 0, 0, 0, 1 / 6, 300, 1 / 6), kf(1, 100, 5, 0, 1, 0, 1 / 6)])] });
  assert.equal((await w.curves.applyPending("x")).applied, 1);
  perto(alcas(w.world().comps[2].params[0]), [300, 1 / 6, 0, 1]);
  const r = w.run("applyPreset", { name: "reta", anchorMode: "anchor_in", components: [fx([kf(0, 0, 0, 0, 1 / 6, 300, 1 / 6), kf(1, 100, 0, 300, 1 / 6, 0, 1 / 6)])] });
  assert.equal(r.data.simplifiedCurves, 0);
  assert.equal((await w.curves.applyPending("reta")).applied, 0);
});
test("sem o Motor TTM o preset entra como hoje e a pessoa é avisada", async (t) => {
  const w = await rig(t, { noMotor: true });
  assert.equal(w.run("applyPreset", { name: "x", anchorMode: "anchor_in", components: [fx(A)] }).ok, true);
  const c = await w.curves.applyPending("x");
  assert.equal(c.applied, 0); assert.match(c.warnings.join(), /sem a curva exata.*Motor TTM não está instalado/);
  assert.equal(w.clip.comps[2].properties[0].dump().keys.length, 2);
});
test("uma propriedade que o Premiere recusa não derruba a curva das outras", async (t) => {
  const w = await rig(t, { tamper: (comps) => { comps[2].params[0].createAddKeyframeAction = () => () => {}; } });
  w.run("applyPreset", { name: "x", anchorMode: "anchor_in", components: [fx(A), fx(B)] });
  const c = await w.curves.applyPending("x");
  assert.equal(c.applied, 1); assert.equal(c.failed.length, 1);
  perto(alcas(w.world().comps[3].params[0]), [0, 1 / 3, 0, 1]); assert.equal(w.world().comps[2].params[0].keys.length, 2);
});
test("Curva por keyframes ligada continua sem usar o motor", async (t) => {
  const w = await rig(t);
  w.run("applyPreset", { name: "x", anchorMode: "anchor_in", bakeBezier: true, components: [fx(A)] });
  assert.equal((await w.curves.applyPending("x")).applied, 0);
  assert.ok(w.clip.comps[2].properties[0].dump().keys.length > 20);
});
test("salvar do clipe descobre as alças; caminho curvo e Hold não viram curva errada", () => {
  const mede = (v0, v1, s, o, n) => Array.from({ length: 24 }, (_, i) => curve.evalSegment(v0, v1, s, o, n, (i + 1) / 25));
  const o = { v: 0, x: 0.4 }, n = { v: 29.19, x: 1 }, keys = [
    { offsetFromIn: 0, value: 100, interpolation: 5, samples: mede(100, 0, 1, o, n) },
    { offsetFromIn: 1, value: 0, interpolation: 0, samples: Array.from({ length: 24 }, (_, i) => (50 * (i + 1)) / 25) },
    { offsetFromIn: 2, value: 50, interpolation: 4 }, { offsetFromIn: 3, value: 80, interpolation: 4 }];
  const bow = [{ offsetFromIn: 0, value: [0, 0], interpolation: 5, samples: Array.from({ length: 24 }, (_, i) => [(i + 1) / 25, 0.2 * Math.sin((Math.PI * (i + 1)) / 25)]) }, { offsetFromIn: 1, value: [1, 0], interpolation: 5 }];
  const unread = readCaptured([{ displayName: "Transform", params: [{ name: "Rotation", keyframes: keys }, { name: "Position", keyframes: bow }] }]);
  const f = [keys[0].outTangentY, keys[0].outTangentX, keys[1].inTangentY, keys[1].inTangentX];
  [0, 0.4, 29.19, 1].forEach((v, i) => assert.ok(Math.abs(f[i] - v) < 0.05, f.join()));
  assert.deepEqual(keys.map((k) => k.interpolation), [5, 5, 4, 4]); assert.ok(Math.abs(keys[1].outTangentY - 50) < 1e-6, "lado reto continua reto");
  assert.equal(keys.concat(bow).some((k) => "samples" in k), false); assert.deepEqual(unread, ["Transform > Position"]); assert.equal(bow[0].outTangentY, undefined);
});
