"use strict";
// Premiere falso para o Motor TTM: roda o main.js de verdade contra um projeto em memória com histórico.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const curve = require("../../packages/core-bridge/motor-curve");
const SEC = 254016000000;
const T = (s) => String(Math.round(s * SEC));

class Param {
  constructor(name, type, keys, extra) { this.displayName = name; this.type = type; this.keys = keys; Object.assign(this, extra || {}); }
  list() { return this.keys.slice().sort((a, b) => (BigInt(a.t) < BigInt(b.t) ? -1 : 1)); }
  value(t) {
    const k = this.list(), x = Number(t);
    if (!k.length) return this.fixed;
    if (x <= Number(k[0].t)) return k[0].v;
    if (x >= Number(k[k.length - 1].t)) return k[k.length - 1].v;
    const i = k.findIndex((q) => Number(q.t) > x) - 1, a = k[i], b = k[i + 1], sec = (Number(b.t) - Number(a.t)) / SEC, u = (x - Number(a.t)) / (Number(b.t) - Number(a.t));
    if (a.hold) return a.v;
    let r;
    if (Array.isArray(a.v)) {
      const len = Math.hypot(b.v[0] - a.v[0], b.v[1] - a.v[1]), d = len ? curve.evalSegment(0, len, sec, a.out, b.in, u) / len : 0;
      const bow = a.bow ? Math.sin(Math.PI * u) * a.bow : 0;
      r = [a.v[0] + (b.v[0] - a.v[0]) * d, a.v[1] + (b.v[1] - a.v[1]) * d + bow];
    } else r = curve.evalSegment(a.v, b.v, sec, a.out, b.in, u);
    return this.max !== undefined && !Array.isArray(r) ? Math.min(this.max, r) : r;
  }
  getKeyframeListAsTickTimes() { return this.list().map((k) => ({ ticks: k.t })); }
  getKeyframePtr(t) {
    const k = this.keys.find((q) => q.t === String(t.ticks)), type = this.type;
    const p = { data: { ...k }, type, get value() { const v = this.data.v; return { value: Array.isArray(v) ? { x: v[0], y: v[1] } : v }; }, set value(v) { this.data.v = v && typeof v === "object" ? [v.x, v.y] : v; }, set position(x) { this.data.t = String(x.ticks); } };
    return p;
  }
  async getValueAtTime(t) { const v = this.value(t.ticks); return Array.isArray(v) ? { x: v[0], y: v[1] } : v; }
  isTimeVarying() { return this.keys.length > 0; }
  createRemoveKeyframeRangeAction(a, b) { return () => { this.keys = this.keys.filter((k) => BigInt(k.t) < BigInt(a.ticks) || BigInt(k.t) > BigInt(b.ticks)); }; }
  createAddKeyframeAction(p) { const d = { ...p.data }, type = p.type; return () => { if (type === this.type) this.keys.push(d); }; } // tipo errado: aceita calado e não grava
}
const linearKeys = (rows) => rows.map(([s, v], i) => {
  const m = (j) => { const a = rows[j], b = rows[j + 1]; if (!a || !b) return 0; return (Array.isArray(a[1]) ? Math.hypot(b[1][0] - a[1][0], b[1][1] - a[1][1]) : b[1] - a[1]) / (b[0] - a[0]); };
  return { t: T(s), v, in: { v: m(i - 1), x: 1 / 6 }, out: { v: m(i), x: 1 / 6 } };
});
class Comp { constructor(match, params) { this.match = match; this.params = params; } async getMatchName() { return this.match; } getParamCount() { return this.params.length; } getParam(i) { return this.params[i]; } }
class Clip { constructor(a, b, comps) { this.a = a; this.b = b; this.comps = comps; } async getStartTime() { return { ticks: this.a }; } async getEndTime() { return { ticks: this.b }; }
  async getComponentChain() { return { getComponentCount: () => this.comps.length, getComponentAtIndex: (n) => this.comps[n] }; } }
class Sequence { constructor(name, guid, tracks, audio) { this.name = name; this.guid = guid; this.tracks = tracks; this.audio = audio || []; }
  async getAudioTrackCount() { return this.audio.length; } async getAudioTrack(n) { return { getTrackItems: async () => this.audio[n].slice() }; } async getVideoTrackCount() { return this.tracks.length; } async getVideoTrack(n) { return { getTrackItems: async () => this.tracks[n] }; } }

function createFake(options) {
  const world = { sequences: options.sequences, active: options.sequences[0], history: [], imports: 0, failUndo: false };
  const params = () => world.sequences.flatMap((s) => s.tracks.flat().flatMap((c) => c.comps.flatMap((k) => k.params)));
  const shot = () => {
    const seqs = world.sequences.slice(), ks = params().map((p) => [p, p.keys.slice()]), clips = seqs.map((s) => [s, s.tracks.map((t) => t.slice()), s.audio.map((t) => t.slice())]);
    return () => { world.sequences = seqs; clips.forEach(([s, v, a]) => { s.tracks = v; s.audio = a; }); ks.forEach(([p, k]) => { p.keys = k; }); };
  };
  world.undo = () => { const back = world.history.pop(); if (back) back(); };
  const project = {
    getActiveSequence: async () => world.active, getSequences: async () => world.sequences, getRootItem: async () => ({}),
    importFiles: async ([file]) => {
      const xml = fs.readFileSync(file, "utf8"), name = /<Name>(TTM Motor [a-f0-9-]{36})<\/Name>/.exec(xml)[1].trim();
      world.history.push(shot()); world.imports++;
      const parse = (tag, n) => { const m = [...xml.matchAll(/<Keyframes>([^<]{5,})<\/Keyframes>/g)].map((x) => x[1]).filter(tag)[n || 0]; return m.split(";").filter(Boolean).map((r) => { const f = r.split(","); return { t: f[0], v: f[1].includes(":") ? f[1].split(":").map(Number) : Number(f[1]), in: { v: +f[4], x: +f[5] }, out: { v: +f[6], x: +f[7] } }; }); };
      const motion = new Comp("AE.ADBE Motion", [new Param("Position", "p", parse((x) => x.includes(":"))), new Param("Scale", "d", parse((x) => /^\d+,100\./.test(x))), ...[2, 3, 4, 5].map((i) => new Param("p" + i, "d", [])), new Param("Anti-flicker", "f", parse((x) => /^\d+,0\.\d/.test(x) && !x.includes(":")))]);
      world.sequences = world.sequences.concat(new Sequence(name, "aaaa-" + world.imports, [[new Clip("0", "1", [motion])]]));
      return true;
    },
    deleteSequence: async (s) => { world.sequences = world.sequences.filter((x) => x !== s); return true; },
    lockedAccess: (fn) => fn(),
    executeTransaction: (fn, label) => { if (options.refuse) return false; const list = []; fn({ addAction: (a) => list.push(a) }); world.history.push(shot()); world.lastLabel = label; list.forEach((a) => a()); return true; }
  };
  const ppro = {
    Project: { getActiveProject: async () => project }, TickTime: { createWithTicks: (t) => ({ ticks: String(t) }) }, PointF: function (x, y) { this.x = x; this.y = y; },
    Constants: { TrackItemType: { CLIP: 1 } }, Transcript: { transcribeClipProjectItem() {}, exportToJSON() {} }
  };
  // Como no Premiere: o tempo e a trilha são somados aos do próprio clipe, que pode estar em outra sequência
  if (!options.noClone) ppro.SequenceEditor = { getEditor: (seq) => ({ createCloneTrackItemAction: (item, offset, v, a) => { if (options.stale && options.stale(item)) throw new Error("The script object is no longer valid."); return () => {
    if (options.dropClone && options.dropClone(item)) return;
    for (const s of world.sequences) for (const [from, to, add] of [[s.tracks, seq.tracks, v], [s.audio, seq.audio, a]]) {
      const n = from.findIndex((t) => t.includes(item));
      if (n < 0) continue;
      // Medido no 26.5.4: o fim encosta no próximo quadro
      const snap = (t) => (add === v && options.frame ? (BigInt(t) + BigInt(options.frame) - 1n) / BigInt(options.frame) * BigInt(options.frame) : BigInt(t));
      const c = new Clip(String(BigInt(item.a) + BigInt(offset.ticks)), String(snap(BigInt(item.b) + BigInt(offset.ticks))), item.comps);
      // Medido no 26.5.4: trilha 5.1 não aceita som mono ou estéreo, que vai para a seguinte
      const dest = to === seq.audio && n + add === options.track51 ? n + add + 1 : n + add;
      if (!to[dest]) return;
      const cut = to[dest].flatMap((x) => { const [a1, b1, a2, b2] = [x.a, x.b, c.a, c.b].map(BigInt); return b1 <= a2 || a1 >= b2 ? [x] : [a1 < a2 && new Clip(x.a, c.a, x.comps), b1 > b2 && new Clip(c.b, x.b, x.comps)].filter(Boolean); });
      to[dest] = cut.concat(c).sort((x, y) => (BigInt(x.a) < BigInt(y.a) ? -1 : 1));
      return;
    }
  }; } }) };
  const at = (u) => { if (!u.startsWith("plugin-data:/")) throw new Error("fora da pasta do motor: " + u); return path.join(options.dir, u.slice(13)); };
  const ufs = { readFile: (u) => fs.promises.readFile(at(u), "utf8"), writeFile: (u, d) => fs.promises.writeFile(at(u), d), readdir: (u) => fs.promises.readdir(at(u)), unlink: (u) => fs.promises.unlink(at(u)), lstat: (u) => fs.promises.lstat(at(u)), rename: (a, b) => fs.promises.rename(at(a), at(b)) };
  let stopped = false;
  const code = fs.readFileSync(path.join(__dirname, "..", "..", "packages", "motor-uxp", "main.js"), "utf8");
  vm.runInNewContext(code, {
    require: (n) => ({ premierepro: ppro, fs: ufs, uxp: { host: { version: "26.5.4" }, storage: { localFileSystem: { getDataFolder: async () => ({ nativePath: options.dir }) } } } }[n]),
    setTimeout: (f, ms) => { if (!stopped) setTimeout(f, Math.min(ms, 5)); }, console, Date, JSON, Number, Math, Array, Object, String, Boolean, Set, Map, BigInt, Error, Promise, isNaN
  });
  world.stop = () => { stopped = true; };
  return world;
}
module.exports = { createFake, Param, Comp, Clip, Sequence, linearKeys, T, SEC };
