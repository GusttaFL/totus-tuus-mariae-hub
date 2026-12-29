"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const core = require("../packages/core-bridge"), curve = require("../packages/core-bridge/motor-curve"), client = require("../packages/core-bridge/motor-client");
const engine = require("../plugins/aquinas/client/shared/curve-engine.js"), { createNativeExact } = require("../plugins/aquinas/lib/native-exact.js"), exporter = require("../plugins/aquinas/lib/prfpset-exporter.js");
const { createFake, Param, Comp, Clip, Sequence, linearKeys, T, SEC } = require("./helpers/fake-uxp-premiere");
const SNAPPY = { type: "bezier", x1: 0.8, y1: 0, x2: 0.2, y2: 1 }, BACK = { type: "bezier", x1: 0.34, y1: 1.56, x2: 0.64, y2: 1 };

async function setup(t, params, opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-motor-")), o = opts || {};
  const seq = new Sequence("Edição", "1234-ABCD", [[new Clip(T(0), T(20), [new Comp("AE.ADBE Opacity", []), new Comp("AE.ADBE Motion", params)])]]);
  const world = createFake({ dir, sequences: [seq] });
  t.after(() => { world.stop(); setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 50); });
  while (!fs.existsSync(path.join(dir, "alive.json"))) await new Promise((r) => setTimeout(r, 5));
  const motor = client.createMotorClient({ dir }), entries = [], hostStack = [], calls = [];
  const evalHost = async (name, payload) => {
    calls.push(name);
    if (name === "prepareNativeExact") return { ok: true, data: { sequenceId: seq.guid, sequenceName: seq.name, items: payload.operations.map((op) => {
      if (op.audio) return { error: "Áudio ainda não aceita a curva nativa." };
      return { target: { sequenceId: "1234abcd", trackIndex: 0, clipStart: T(0), clipEnd: T(20), compMatch: "AE.ADBE Motion", compOrdinal: 0, paramIndex: op.p, paramName: params[op.p].displayName, keyTicks: params[op.p].list().map((k) => k.t) }, undoItem: { clipUid: "c", compMatchName: "AE.ADBE Motion", propDisplayName: params[op.p].displayName, startSec: 1, endSec: 2, keys: [{}] } };
    }) } };
    if (name === "motorUndoImport") { if (o.failUndo) return { ok: false }; world.undo(); return { ok: !world.sequences.some((s) => s.name === payload.name) }; }
    if (name === "motorUndoStep") { world.undo(); return { ok: true, data: {} }; }
    if (name === "pushUndoEntry") { hostStack.push(payload.entry); return { ok: true, data: { undoStackCount: hostStack.length } }; }
    if (name === "dropUndoEntry") { hostStack.pop(); return { ok: true, data: { remainingUndoCount: hostStack.length } }; }
    if (name === "undoLastApply") return { ok: true, data: { classic: true } };
    throw new Error(name);
  };
  const store = { peekUndoEntry: () => entries[entries.length - 1] || null, popUndoEntry: () => entries.pop() };
  const exact = createNativeExact({ core, store, evalHost, motor });
  const apply = async (ops, c) => { const r = await exact.apply(ops.map(([p, a, b, x]) => ({ p, startTicks: T(a), endTicks: T(b), curve: x || c || SNAPPY })), "Teste"); if (r.ok && r.data.undoEntry) entries.push(r.data.undoEntry); return r; };
  return { world, motor, exact, apply, seq, calls, entries, dir };
}
const shape = (p, a, b) => Array.from({ length: 50 }, (_, i) => p.value(T(a + ((b - a) * (i + 0.5)) / 50)));
const near = (x, y, tol, msg) => x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) <= tol, msg + " " + v + " x " + y[i]));
const drawn = (c, a, b) => Array.from({ length: 50 }, (_, i) => a + (b - a) * engine.evaluateCurve(c, (i + 0.5) / 50));

test("Motor: 2 keyframes com a curva exata, sem sobra no projeto e um só passo no histórico", async (t) => {
  const scale = new Param("Scale", "d", linearKeys([[1, 100], [2.5, 180]])), w = await setup(t, [scale]);
  const r = await w.apply([[0, 1, 2.5]]);
  assert.ok(r.ok && r.data.appliedSpans === 1, r.error); assert.equal(scale.keys.length, 2);
  near(shape(scale, 1, 2.5), drawn(SNAPPY, 100, 180), 0.02, "curva");
  assert.equal(w.world.sequences.length, 1); assert.equal(w.world.history.length, 1, "a importação saiu do histórico");
  w.world.undo(); near(shape(scale, 1, 2.5), drawn({ type: "linear" }, 100, 180), 1e-6, "Ctrl+Z");
});
test("Motor: trechos vizinhos continuam iguais e keyframes extras do trecho somem", async (t) => {
  const keys = linearKeys([[1, 0], [2, 50], [3, 90], [4, 30], [5, 80]]);
  keys[0].out = { v: 0, x: 0.7 }; keys[1].in = { v: 20, x: 0.4 }; keys[3].out = { v: -40, x: 0.33 }; keys[4].in = { v: 0, x: 0.6 };
  const p = new Param("Rotation", "d", keys), w = await setup(t, [p]), left = shape(p, 1, 2), right = shape(p, 4, 5);
  const r = await w.apply([[0, 2, 4]], BACK);
  assert.ok(r.ok, r.error); assert.equal(p.keys.length, 4);
  near(shape(p, 1, 2), left, 0.02, "antes"); near(shape(p, 4, 5), right, 0.02, "depois"); near(shape(p, 2, 4), drawn(BACK, 50, 30), 0.02, "curva");
});
test("Motor: vários trechos e propriedades juntos, número simples descoberto sozinho", async (t) => {
  const pos = new Param("Position", "p", linearKeys([[1, [0.2, 0.3]], [2, [0.8, 0.7]]])), amount = new Param("Amount", "f", linearKeys([[1, 0], [2, 10], [3, 4]]));
  const w = await setup(t, [pos, amount]), r = await w.apply([[0, 1, 2], [1, 1, 2], [1, 2, 3, BACK]]);
  assert.ok(r.ok, r.error); assert.equal(r.data.appliedSpans, 3); assert.equal(w.world.history.length, 1);
  near(shape(pos, 1, 2).map((v) => v[0]), drawn(SNAPPY, 0.2, 0.8), 0.0005, "x"); near(shape(amount, 2, 3), drawn(BACK, 10, 4), 0.02, "simples");
  assert.ok(w.calls.includes("motorUndoStep"));
  w.calls.length = 0; const again = await w.apply([[1, 1, 2]]); assert.ok(again.ok); assert.ok(!w.calls.includes("motorUndoStep"), "lembra o tipo");
});
test("Motor: recusa o que não pode garantir e não muda nada", async (t) => {
  const bow = linearKeys([[1, [0, 0]], [2, [1, 0]]]); bow[0].bow = 0.2;
  const hold = linearKeys([[1, 0], [2, 50], [3, 90]]); hold[1].hold = true;
  const odd = linearKeys([[1, 0], [2, 50], [3, 90]]), p = [new Param("Position", "p", bow), new Param("Scale", "d", hold), new Param("Rotation", "d", odd)];
  const w = await setup(t, p), before = JSON.stringify(p.map((x) => x.keys));
  const r = await w.apply([[0, 1, 2], [1, 1, 2]]);
  assert.ok(r.ok); assert.equal(r.data.appliedSpans, 0); assert.match(r.data.errors.join(" "), /caminho.*curvo/); assert.match(r.data.errors.join(" "), /Hold/);
  assert.equal(JSON.stringify(p.map((x) => x.keys)), before); assert.equal(w.world.imports, 0);
  const real = p[2].getKeyframeListAsTickTimes; p[2].getKeyframeListAsTickTimes = function () { return real.call(this).slice(1); };
  const c = await w.apply([[2, 1, 2]]); assert.match(c.data.errors.join(" "), /keyframes mudaram/i);
});
test("Motor: Posição recusa curva que passa do ponto, e as outras propriedades seguem", async (t) => {
  const pos = new Param("Position", "p", linearKeys([[1, [0.2, 0.3]], [2, [0.8, 0.7]]])), scale = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [pos, scale]), before = JSON.stringify(pos.keys);
  const r = await w.apply([[0, 1, 2], [1, 1, 2]], BACK); assert.ok(r.ok, r.error); assert.deepEqual(r.data.appliedOps, [1]); assert.match(r.data.errors[0], /passar do ponto/); assert.equal(JSON.stringify(pos.keys), before);
});
test("Motor: erro no meio da gravação é desfeito na hora", async (t) => {
  const p = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [p]), before = JSON.stringify(p.keys), real = p.createAddKeyframeAction; let n = 0;
  p.createAddKeyframeAction = function (k) { if (++n === 2) throw new Error("The script object is no longer valid."); return real.call(this, k); };
  const r = await w.apply([[0, 1, 2]]); assert.equal(r.ok, false); assert.match(r.error, /voltei como estava/); assert.equal(JSON.stringify(p.keys), before); assert.ok((await w.apply([[0, 1, 2]])).ok);
});
test("Motor: falha ao limpar a importação cancela tudo e apaga a sequência temporária", async (t) => {
  const p = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [p], { failUndo: true }), before = JSON.stringify(p.keys);
  const r = await w.apply([[0, 1, 2]]); assert.equal(r.ok, false); assert.equal(JSON.stringify(p.keys), before); assert.equal(w.world.sequences.length, 1);
});
test("Motor: resultado diferente do desenho volta sozinho", async (t) => {
  const p = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [p]), before = shape(p, 1, 2), value = p.value;
  p.value = function (x) { const v = value.call(this, x); return this.keys[0].out.x > 0.5 ? v + 3 : v; };
  const r = await w.apply([[0, 1, 2]]); assert.equal(r.ok, false); assert.match(r.error, /voltei como estava/); near(shape(p, 1, 2), before, 1e-6, "voltou");
});
test("Motor: overshoot cortado pelo limite da propriedade é aceito e avisado", async (t) => {
  const p = new Param("Opacity", "d", linearKeys([[1, 0], [2, 100]]), { max: 100 }), w = await setup(t, [p]), r = await w.apply([[0, 1, 2]], BACK);
  assert.ok(r.ok, r.error); assert.equal(r.data.limited, true);
});
test("Aquinas: desfazer devolve as alças originais, e não atropela edição feita depois", async (t) => {
  const keys = linearKeys([[1, 0], [2, 50]]); keys[0].out = { v: 5, x: 0.9 }; keys[1].in = { v: 0, x: 0.8 };
  const p = new Param("Scale", "d", keys), w = await setup(t, [p]), before = shape(p, 1, 2);
  await w.apply([[0, 1, 2]]); let u = await w.exact.undoLast(); assert.ok(u.ok, u.error); near(shape(p, 1, 2), before, 1e-9, "alças"); assert.equal(w.entries.length, 0);
  await w.apply([[0, 1, 2]]); w.world.undo(); u = await w.exact.undoLast(); assert.ok(u.ok); assert.equal(u.data.alreadyUndone, true); near(shape(p, 1, 2), before, 1e-9, "Ctrl+Z antes");
  await w.apply([[0, 1, 2]]); p.keys.find((k) => k.t === T(2)).v = 70; const edited = JSON.stringify(p.keys); u = await w.exact.undoLast();
  assert.equal(u.ok, false); assert.equal(u.discarded, true); assert.equal(JSON.stringify(p.keys), edited);
});
test("Motor: só comandos da lista, pedido vencido não roda e nada fora da própria pasta", async (t) => {
  const p = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [p]);
  for (const c of ["constructor", "__proto__", "eval", "toString"]) await assert.rejects(w.motor.request(c, {}, 2000), /desconhecido/);
  await assert.rejects(w.motor.request("prepare", { name: "Minha sequência", sequenceId: "x", numeric: 1, points: 0 }, 2000), /inválido/);
  await assert.rejects(w.motor.request("apply", { session: "x", props: [] }, 2000), /expirou/);
  const id = "11111111-1111-1111-1111-111111111111"; fs.writeFileSync(path.join(w.dir, "req-" + id + ".json"), JSON.stringify({ id, protocol: 2, until: Date.now() - 1, command: "hello" }));
  await w.motor.ping(); await new Promise((r) => setTimeout(r, 60)); assert.ok(!fs.existsSync(path.join(w.dir, "res-" + id + ".json")));
  assert.deepEqual(fs.readdirSync(w.dir).filter((f) => /^(req|res|tmp)-/.test(f)), []);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../packages/motor-uxp/manifest.json"), "utf8")); assert.deepEqual(manifest.requiredPermissions, { localFileSystem: "plugin" });
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../packages/motor-uxp/main.js"), "utf8"), /\beval\s*\(|new Function|fetch\(|XMLHttpRequest|WebSocket|file:\//);
});
test("Motor ausente: mensagem clara e nenhum toque no host", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-motor-")), calls = [];
  const x = createNativeExact({ core, store: null, motor: client.createMotorClient({ appData: dir }), evalHost: async (n) => { calls.push(n); } });
  const r = await x.apply([{}], "x"); assert.equal(r.ok, false); assert.match(r.error, /não está instalado/); assert.deepEqual(calls, []); fs.rmSync(dir, { recursive: true });
});
test("Biblioteca: modelo sem dado pessoal, IDs novos e limites", () => {
  const xml = fs.readFileSync(path.join(__dirname, "../packages/core-bridge/motor-curve.template.xml"), "utf8");
  assert.doesNotMatch(xml, /[A-Z]:\\|\\\\\?\\|Users|Project\.Metadata\.Schema/);
  const make = () => curve.buildLibraryXml({ name: "TTM Motor abcdef-1", numeric: [[0, 1 / 6, 120, 0.5], [-4, 0.25, 0, 1 / 6]], points: [] }), a = make(), b = make();
  assert.notEqual(/ObjectUID="([^"]+)"/.exec(a)[1], /ObjectUID="([^"]+)"/.exec(b)[1]); assert.match(a, /120\.00000001/);
  assert.throws(() => curve.buildLibraryXml({ name: "../x", numeric: [[0, 0, 0, 0]] })); assert.throws(() => curve.buildLibraryXml({ name: "TTM Motor abcdef-1", numeric: [[NaN, 0, 0, 0]] }));
});
test("Curvas: Back In e Back Out viram Bézier idêntica; Bounce e Back In Out não", () => {
  for (const direction of ["in", "out"]) for (const overshoot of [0.5, 1.70158, 3]) {
    const c = { type: "back", direction, overshoot }, n = engine.toNativeBezier(c);
    for (let i = 1; i < 40; i++) assert.ok(Math.abs(engine.evaluateCurve(c, i / 40) - engine.evaluateCurve(n, i / 40)) < 1e-5, direction + " " + i);
  }
  for (const c of [{ type: "back", direction: "inOut" }, { type: "bounce" }, { type: "elastic" }, { type: "multipoint" }, null]) assert.equal(engine.toNativeBezier(c), null);
});
test("Exportador .prfpset grava velocidade: a curva do preset é a do desenho em qualquer duração", () => {
  for (const durationSec of [0.4, 1, 3]) for (const c of [SNAPPY, BACK, { type: "bezier", x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 }]) for (const [property, startValue, endValue] of [["scale", 100, 180], ["position", [0.2, 0.3], [0.8, 0.7]]]) {
    const r = exporter.buildNativePrfpsetXml({ name: "x", property, durationSec, startValue, endValue, curve: c, interpMode: "bezier", fps: 30, curveEngine: engine }); assert.ok(r.ok, r.error);
    const k = /<Keyframes>(0,[^<]+)<\/Keyframes>/.exec(r.xml)[1].split(";").map((x) => x.split(",")), point = property === "position", v1 = point ? Math.hypot(0.6, 0.4) : 180, v0 = point ? 0 : 100, sec = Number(k[1][0]) / SEC;
    for (let i = 1; i < 20; i++) { const got = curve.evalSegment(v0, v1, sec, { v: +k[0][6], x: +k[0][7] }, { v: +k[1][4], x: +k[1][5] }, i / 20), want = v0 + (v1 - v0) * engine.evaluateCurve(c, i / 20); assert.ok(Math.abs(got - want) < Math.abs(v1 - v0) * 2e-4, property + " " + durationSec + ": " + got + " x " + want); }
  }
});
test("Pacote do motor: mesmo código, mesmo SHA-256, só os arquivos esperados", () => {
  const { buildMotorPackage } = require("../scripts/package-motor.js"), a = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-ccx-")), x = buildMotorPackage(a), y = buildMotorPackage(a);
  assert.equal(x.sha256, y.sha256); const hub = require("../hub/hub-manager.js"), files = hub.parseAndValidateZipEntries(fs.readFileSync(path.join(a, x.fileName)), a);
  assert.deepEqual(files.map((f) => path.basename(f.path)).sort(), ["NOTICE.md", "index.html", "main.js", "manifest.json"]); fs.rmSync(a, { recursive: true });
});
test("HUB: instala o motor só com SHA-256 certo e Premiere fechado, e mostra a versão", async (t) => {
  const hub = require("../hub/hub-manager.js"), server = require("../hub/hub-server.js"), { buildMotorPackage } = require("../scripts/package-motor.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-hub-motor-")), dist = path.join(root, "dist"), info = path.join(root, "Adobe/UXP/PluginsInfo/v1"), entry = buildMotorPackage(dist);
  fs.mkdirSync(info, { recursive: true }); fs.mkdirSync(path.join(root, "ext"));
  const did = []; let open = true;
  const save = (v) => fs.writeFileSync(path.join(info, "premierepro.json"), JSON.stringify({ plugins: v ? [{ pluginId: hub.MOTOR_ID, versionString: v }] : [] }));
  const installer = { available: () => true, premiereRunning: () => open, install: (f) => { did.push("install"); assert.ok(fs.existsSync(f)); save(entry.version); }, remove: () => { did.push("remove"); save(null); } };
  save(null); entry.downloadUrl = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/motor/" + entry.fileName;
  const catalogPath = path.join(root, "catalog.json"); fs.writeFileSync(catalogPath, JSON.stringify({ plugins: [], motor: entry }));
  const srv = server.createHubServer({ catalogPath, distDir: dist, extensionsDir: path.join(root, "ext"), appData: root, adobeInstaller: installer, skipOverlayKill: true, skipRegistry: true, storage: { getHubConfig: () => ({}) }, downloadFn: () => Promise.reject(new Error("sem rede")) });
  const at = await srv.start(0); t.after(async () => { await srv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const api = async (m, u, b) => (await fetch("http://127.0.0.1:" + at.port + u, { method: m, headers: { "x-ttm-hub-token": srv.token, "content-type": "application/json", connection: "close" }, body: b && JSON.stringify(b) })).json();
  let r = await api("GET", "/api/hub/status"); assert.equal(r.plugins[0].status, "available");
  r = await api("POST", "/api/hub/install", { pluginId: hub.MOTOR_ID }); assert.equal(r.ok, false); assert.match(r.error, /Feche o Premiere/); assert.deepEqual(did, []);
  open = false; r = await api("POST", "/api/hub/install", { pluginId: hub.MOTOR_ID }); assert.ok(r.ok, r.error); assert.deepEqual(fs.readdirSync(path.join(root, "ext")), []);
  r = await api("GET", "/api/hub/status"); assert.equal(r.plugins[0].status, "installed");
  const buf = fs.readFileSync(path.join(dist, entry.fileName)); assert.throws(() => hub.installMotorFromBuffer(buf, { expectedSha256: "0".repeat(64), installer }), /integridade/); assert.throws(() => hub.installMotorFromBuffer(buf, { installer }), /obrigatório/);
  const other = core.buildZipBuffer([{ name: "manifest.json", data: Buffer.from('{"id":"com.outro"}') }]); assert.throws(() => hub.installMotorFromBuffer(other, { expectedSha256: hub.sha256Hex(other), installer, appData: root }), /não é o Motor/);
  assert.deepEqual(did, ["install"]);
});
test("Motor: se nem o desfazer interno funcionar, a pessoa é avisada para usar Ctrl+Z", async (t) => {
  const p = new Param("Texto", "x", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [p]);
  const exact = createNativeExact({ core, store: null, motor: w.motor, evalHost: async (n, a) => n === "motorUndoStep" ? { ok: false, error: "QE" } : n === "motorUndoImport" ? (w.world.undo(), { ok: true }) : { ok: true, data: { sequenceId: "1234abcd", items: [{ target: { sequenceId: "1234abcd", trackIndex: 0, clipStart: T(0), clipEnd: T(20), compMatch: "AE.ADBE Motion", compOrdinal: 0, paramIndex: 0, paramName: "Texto", keyTicks: [T(1), T(2)] } }] } } });
  const r = await exact.apply([{ startTicks: T(1), endTicks: T(2), curve: SNAPPY }], "x"); assert.equal(r.ok, false); assert.match(r.error, /Ctrl\+Z uma vez/); w.world.undo(); assert.equal(p.keys.length, 2);
});
test("Segurança: motor recusa biblioteca estranha antes de importar", async (t) => {
  const p = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), w = await setup(t, [p]), name = "TTM Motor " + require("crypto").randomUUID(), good = curve.buildLibraryXml({ name, numeric: [[0, 0.1, 1, 0.1], [1, 0.1, 0, 0.1]], points: [] });
  const send = (library, n) => w.motor.request("prepare", { name: n || name, sequenceId: "1234abcd", numeric: 2, points: 0, library }, 3000);
  const bad = { "sem texto": undefined, "outro nome": good.split(name).join("TTM Motor zzzzzz-9"), "arquivo do disco": good.replace("</PremiereData>", "<FilePath>C:\\x.mp4</FilePath></PremiereData>"), "caminho de rede": good.replace("</PremiereData>", "<FilePath>\\\\servidor\\x</FilePath></PremiereData>"),
    "entidade XML": good.replace("<PremiereData", "<!DOCTYPE a [<!ENTITY b SYSTEM 'x'>]><PremiereData"), "duas sequências": good.replace("</PremiereData>", '<Sequence ObjectUID="x"></Sequence></PremiereData>'), gigante: good + " ".repeat(3e6) };
  for (const k of Object.keys(bad)) { assert.notEqual(bad[k], good, k); await assert.rejects(send(bad[k]), /Biblioteca de curvas inválida/, k); }
  assert.equal(w.world.imports, 0); assert.equal(w.world.sequences.length, 1);
  assert.ok((await send(good)).session, "a verdadeira passa");
});
test("Segurança: pedidos enormes, aleatórios e fora do limite não travam nem mudam keyframes", async (t) => {
  const p = new Param("Scale", "d", linearKeys([[1, 0], [2, 50], [3, 10]])), w = await setup(t, [p]), before = JSON.stringify(p.keys);
  const target = { sequenceId: "1234abcd", trackIndex: 0, clipStart: T(0), clipEnd: T(20), compMatch: "AE.ADBE Motion", compOrdinal: 0, paramIndex: 0, paramName: "Scale", keyTicks: [T(1), T(2), T(3)] };
  const r = await w.motor.request("read", { props: [{ target, spans: Array(5000).fill([T(1), T(2)]) }, { target: { ...target, clipStart: "9".repeat(19) }, spans: [[T(1), T(2)]] }] }, 3000); assert.deepEqual(r.props.map((x) => x.code), ["BAD_REQUEST", "BAD_REQUEST"]);
  const id = "22222222-2222-2222-2222-222222222222"; fs.writeFileSync(path.join(w.dir, "req-" + id + ".json"), JSON.stringify({ id, protocol: 2, until: Date.now() + 9000, command: "hello", x: "a".repeat(9e6) }));
  let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n, junk = [null, undefined, -1, 1e99, "", "x", "9".repeat(18), [], {}, [[]], [[T(1), T(3)]], { __proto__: null, a: 1 }, true, "TTM Motor abcdef-1", T(2), target, [target], [{ target, spans: [[T(1), T(2)]], ranges: [[T(1), T(2)]], keys: [[T(1), 0]], measure: [T(1)] }]], pick = () => junk[rnd(junk.length)];
  for (let i = 0; i < 250; i++) await w.motor.request(["read", "prepare", "apply", "cancel", "undo", "hello"][rnd(6)], { props: pick(), name: pick(), sequenceId: pick(), numeric: pick(), points: pick(), library: pick(), session: pick(), undoId: pick(), label: pick(), flip: pick() }, 3000).catch((e) => assert.ok(!["TIMEOUT", "NOT_RUNNING"].includes(e.code), e.message));
  assert.ok(!fs.existsSync(path.join(w.dir, "res-" + id + ".json"))); assert.equal(JSON.stringify(p.keys), before); assert.equal(w.world.imports, 0); assert.equal({}.a, undefined);
  assert.ok((await w.apply([[0, 1, 2]])).ok, "continua funcionando depois");
});
test("Segurança: dois plugins aplicando ao mesmo tempo não se misturam", async (t) => {
  const a = new Param("Scale", "d", linearKeys([[1, 0], [2, 50]])), b = new Param("Rotation", "d", linearKeys([[1, 0], [2, 90]])), w = await setup(t, [a, b]);
  const other = createNativeExact({ core, store: null, motor: client.createMotorClient({ dir: w.dir }), evalHost: async (n, x) => n === "prepareNativeExact" ? { ok: true, data: { sequenceId: "1234abcd", items: [{ target: { sequenceId: "1234abcd", trackIndex: 0, clipStart: T(0), clipEnd: T(20), compMatch: "AE.ADBE Motion", compOrdinal: 0, paramIndex: 1, paramName: "Rotation", keyTicks: [T(1), T(2)] } }] } } : (w.world.undo(), { ok: !w.world.sequences.some((s) => s.name === x.name) }) });
  const r = await Promise.all([w.apply([[0, 1, 2]]), other.apply([{ startTicks: T(1), endTicks: T(2), curve: SNAPPY }], "B")]);
  assert.ok(r.some((x) => x.ok)); r.filter((x) => !x.ok).forEach((x) => assert.match(x.error, /outra curva|Tente de novo/)); assert.equal(w.world.sequences.length, 1);
  [[a, 50, r[0]], [b, 90, r[1]]].forEach(([p, to, x]) => near(shape(p, 1, 2), drawn(x.ok ? SNAPPY : { type: "linear" }, 0, to), 0.05, p.displayName));
});
test("Segurança: motor que pede mais permissões não instala, mesmo com SHA-256 certo", () => {
  const hub = require("../hub/hub-manager.js"), zip = core.buildZipBuffer([{ name: "manifest.json", data: Buffer.from(JSON.stringify({ id: hub.MOTOR_ID, version: "9.9.9", requiredPermissions: { localFileSystem: "fullAccess", network: { domains: "all" } } })) }]);
  let ran = false; assert.throws(() => hub.installMotorFromBuffer(zip, { expectedSha256: hub.sha256Hex(zip), appData: os.tmpdir(), installer: { available: () => true, premiereRunning: () => false, install: () => { ran = true; }, remove() {} } }), /permissões/); assert.equal(ran, false);
});
test("Segurança: nomes com caracteres invisíveis atravessam painel e host inteiros", () => {
  const vm = require("vm"), nasty = "clipe\u2028'\"\\\u2029\u0000\u000b);alert(1)//\n", panel = fs.readFileSync(path.join(__dirname, "../plugins/aquinas/client/panel/app.js"), "utf8");
  const body = /var jsonStr = JSON\.stringify\(payloadObj\);[\s\S]*?var escaped = ([\s\S]*?);\n\s*call =/.exec(panel.replace(/\r\n/g, "\n"))[1], escaped = new Function("jsonStr", "return " + body)(JSON.stringify({ n: nasty }));
  assert.doesNotMatch(escaped, /[\u2028\u2029\r\n]/);
  const ctx = vm.createContext({}); vm.runInContext("JSON = {};", ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, "../plugins/aquinas/host/json2.jsx"), "utf8"), ctx);
  assert.equal(JSON.parse(vm.runInContext("JSON.stringify(JSON.parse('" + escaped + "'))", ctx)).n, nasty);
});
test("Motor: alças prontas de um preset entram iguais, até quando sai e volta ao mesmo valor", async (t) => {
  // Mesmo texto que o Premiere grava no .prfpset: tempo, valor, tipo 5, ?, alça de entrada (v, x), alça de saída (v, x)
  const raw = (s, v, iv, ix, ov, ox) => [T(s), v, 5, 0, iv, ix, ov, ox].join(","), text = [raw(1, 0, 0, 0.33, 12, 0.7), raw(2, 50, 90, 0.4, 60, 0.5), raw(3, 50, -60, 0.5, 0, 0.33)].join(";") + ";";
  const keys = require("../packages/core-bridge/prfpset-parser").parseKeyframeString(text); assert.equal(keys.length, 3);
  const p = new Param("Rotation", "d", linearKeys(keys.map((k) => [k.timeSec, k.value]))), w = await setup(t, [p]);
  const spans = keys.slice(1).map((b, i) => ({ start: T(i + 1), end: T(i + 2), handles: { out: { v: keys[i].outTangentY, x: keys[i].outTangentX }, in: { v: b.inTangentY, x: b.inTangentX } } }));
  const target = { sequenceId: "1234abcd", trackIndex: 0, clipStart: T(0), clipEnd: T(20), compMatch: "AE.ADBE Motion", compOrdinal: 0, paramIndex: 0, paramName: "Rotation", keyTicks: [T(1), T(2), T(3)] };
  const host = { undoImport: async () => { w.world.undo(); return true; }, undoStep: async () => { w.world.undo(); } };
  const r = await client.applyNativeCurves(w.motor, host, [{ target, spans }], "Preset"); assert.deepEqual(r.skipped, []); assert.equal(p.keys.length, 3);
  spans.forEach((s, i) => near(shape(p, i + 1, i + 2), Array.from({ length: 50 }, (_, n) => curve.evalSegment(keys[i].value, keys[i + 1].value, 1, s.handles.out, s.handles.in, (n + 0.5) / 50)), 0.05, "trecho " + i));
  assert.ok(Math.max(...shape(p, 2, 3)) > 55, "saiu e voltou");
  const bad = await client.applyNativeCurves(w.motor, host, [{ target, spans: [{ ...spans[0], handles: { out: { v: NaN, x: 1 }, in: { v: 0, x: 1 } } }] }], "Preset"); assert.equal(bad.skipped[0].code, "BAD_HANDLES");
});
test("Motor: desfazer keyframes aplicados sobre uma curva exata devolve também as alças", async () => {
  const sent = [], k = (interp) => [{ timeSec: 1, ticks: T(1), value: 0, interp }, { timeSec: 2, ticks: T(2), value: 9, interp }];
  const item = (o) => Object.assign({ clipUid: "c", compIndex: 1, compMatchName: "AE.ADBE Motion", compDisplayName: "Motion", propIndex: 1, propDisplayName: "Scale", startSec: 1, endSec: 2 }, o);
  const run = async (list, fail) => {
    const entries = list.slice(); sent.length = 0;
    const x = createNativeExact({ store: { peekUndoEntry: () => entries[entries.length - 1] || null, popUndoEntry: () => entries.pop(), listUndoEntries: () => entries.slice() },
      core: { applyNativeCurves: async (m, h, props) => { if (fail) throw new Error("motor parado"); sent.push(...props); return { applied: props.map((_, i) => i), skipped: [], undoId: "z" }; } }, motor: { ping: async () => ({}) },
      evalHost: async (n, p) => n === "undoLastApply" ? { ok: true, data: { restoredSpans: 1 } } : n === "prepareNativeExact" ? { ok: true, data: { items: p.operations.map(() => ({ target: { trackIndex: 0 }, undoItem: item({}) })) } } : assert.fail(n) });
    const r = await x.undoLast(); assert.equal(entries.length, list.length - 1, "só um passo sai do histórico"); return r;
  };
  const exact = { seqId: "s", motorUndoId: "a", items: [item({ keys: k(0), exactCurve: SNAPPY })] }, bounce = { seqId: "s", items: [item({ keys: k(5) })] };
  assert.equal((await run([exact, bounce])).data.handlesLost, false); assert.deepEqual(sent[0].spans, [{ start: T(1), end: T(2), curve: SNAPPY }]);
  assert.equal((await run([exact, bounce], true)).data.handlesLost, true, "avisa quando não consegue");
  await run([exact, { seqId: "s", items: [item({ keys: k(0) })] }, bounce]); assert.equal(sent.length, 0, "a última ação do trecho não era exata");
  await run([exact, { seqId: "s", items: [item({ keys: k(0) })] }]); assert.equal(sent.length, 0, "o usuário já tinha deixado linear");
  await run([exact, { seqId: "outra", items: [item({ keys: k(5) })] }]); assert.equal(sent.length, 0, "outra sequência");
});
