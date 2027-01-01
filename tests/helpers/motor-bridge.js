"use strict";
// Liga o Premiere simulado (ExtendScript) ao Premiere falso do Motor TTM (UXP): os dois mexem nos mesmos keyframes e no mesmo histórico.
const fs = require("fs"), os = require("os"), path = require("path");
const { createFake, Param, Comp, Clip, Sequence } = require("./fake-uxp-premiere");
const { createMotorClient } = require("../../packages/core-bridge/motor-client");

/** O motor lê e grava direto no keyframe do simulador. */
class SharedParam extends Param {
  constructor(prop) { super(prop.displayName, Array.isArray(prop.getValue()) ? "p" : "d", []); this.prop = prop; }
  get keys() { return this.prop ? (this.prop.raw.keys() || []).map((k) => ({ t: String(k.t), v: k.v, i: k.i, in: k.in, out: k.out })) : []; }
  set keys(list) { if (this.prop) this.prop.raw.set(list.length ? list.map((k) => ({ t: Number(k.t), v: k.v, i: k.i === undefined ? 5 : k.i, in: k.in, out: k.out })).sort((a, b) => a.t - b.t) : null); }
  value(t) { return this.prop.raw.at(Number(t)); }
}
// O Param de base troca this.keys por push(): aqui a lista é uma cópia, então a ação grava pelo set
SharedParam.prototype.createAddKeyframeAction = function (p) {
  const d = { ...p.data, i: p.data.i === undefined ? 5 : p.data.i }, type = p.type;
  return () => { if (type === this.type) this.keys = this.keys.concat(d); };
};

async function connectMotor(t, sim) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acutis-motor-"));
  const main = new Sequence("Seq", sim.seq.sequenceID, []);
  Object.defineProperty(main, "tracks", { get: () => sim.raw.video.map((tr) => tr.clips.map((c) => new Clip(String(c.start), String(c.end), c.comps.map((k) => new Comp(k.matchName, k.properties.map((p) => p.shared || (p.shared = new SharedParam(p)))))))) });
  const world = createFake({ dir, sequences: [main] });
  t.after(() => { world.stop(); setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 50); });
  sim.moreSequences = () => world.sequences.filter((s) => s !== main).map((s) => ({ name: s.name }));
  Object.defineProperty(sim, "history", { get: () => 1 + world.history.length, set: () => {} });
  sim.onUndo = () => world.undo();
  while (!fs.existsSync(path.join(dir, "alive.json"))) await new Promise((r) => setTimeout(r, 5));
  return { world, motor: createMotorClient({ dir }) };
}
module.exports = { connectMotor };
