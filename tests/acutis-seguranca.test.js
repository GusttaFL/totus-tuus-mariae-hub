"use strict";

// Acutis sob ataque: projeto, tema, imagem, mensagem de outro plugin, configuração e resposta do motor feitos para quebrar ou invadir.
// Cada teste descreve o que um arquivo malicioso ou outro programa poderia tentar.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), vm = require("node:vm");
const { createPremiere, TICKS } = require("./helpers/premiere-sim.js");

const ROOT = path.join(__dirname, "..", "plugins", "acutis");
const lib = require(path.join(ROOT, "lib", "acutis-core.js")), core = require(path.join(ROOT, "lib", "core-bridge"));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ID = lib.PLUGIN_ID, UNDO = "com.totustuusmariae.hub.undo.";

function random(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
/** Textos feitos para sair das aspas, virar HTML, caminho ou comando. */
const NASTY = ["\"", "'", "\\", "\\\"", "\");app.quit();(\"", "\u2028", "\u2029", "\n", "\r", "\0", "${x}", "`", "</script>", "<img src=x onerror=hack()>", "__proto__", "constructor", "*/", "//", "\u202e", "\ud800", "\\u0022", "%22", "$.evalFile(\"x\")"];
function nastyText(next) { let s = ""; for (let n = 1 + Math.floor(next() * 6); n > 0; n--) s += NASTY[Math.floor(next() * NASTY.length)]; return s; }

function world(t) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "acutis-seg-"));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const sim = createPremiere(), host = sim.load("acutis"), listeners = {}, sent = [], scripts = [];
  const cep = {
    sent, scripts,
    fireRaw: (type, data) => (listeners[type] || []).forEach((f) => f({ type, data })),
    fire: (type, data) => cep.fireRaw(type, JSON.stringify(data)),
    addEventListener: (type, f) => { (listeners[type] = listeners[type] || []).push(f); },
    dispatchEvent: (e) => { sent.push({ type: e.type, data: JSON.parse(e.data) }); (listeners[e.type] || []).forEach((f) => f(e)); },
    getSystemPath: () => "file:///" + ROOT.replace(/\\/g, "/").replace(/ /g, "%20"),
    requestOpenExtension: () => {},
    evalScript: (code, done) => {
      scripts.push(code);
      if (/^\$\._TTM_ACUTIS && /.test(code)) return done(lib.hostBuild(ROOT));
      // O script roda de verdade: qualquer coisa além da chamada esperada acionaria a armadilha
      const trap = { hacked: 0 }, api = new Proxy({}, { get: (_o, fn) => (json) => JSON.stringify(host(String(fn), JSON.parse(json))) });
      const hack = () => { trap.hacked++; };
      const r = vm.runInNewContext(code, { $: { _TTM_ACUTIS: api, evalFile: hack }, app: { quit: hack }, hack });
      assert.equal(trap.hacked, 0, "código injetado: " + code);
      return done(r);
    },
    of: (type) => sent.filter((e) => e.type === type).map((e) => e.data)
  };
  const c = sim.put("video", 0, sim.Item("a", { size: [1920, 1080] }), 0, 4);
  sim.select(c);
  const app = lib.createAcutis({ core, root: ROOT, cep, baseDir, extensionId: "x" });
  return { sim, host, cep, baseDir, clip: c, m: c.comps[1].properties, app };
}
/** boot.js, png-box.js e o segundo plano de verdade, com os dados em pasta temporária. */
function startPage(w, more = {}, pages = [["client", "shared", "png-box.js"], ["client", "bg", "app.js"]]) {
  const on = {}, win = {
    __adobe_cep__: w.cep, addEventListener: (type, f) => { (on[type] = on[type] || []).push(f); },
    cep_node: { require: (id) => {
      const mod = require(id);
      return /acutis-core\.js$/.test(id) ? { ...mod, createAcutis: (o) => mod.createAcutis({ baseDir: w.baseDir, ...o }) } : mod;
    } }
  };
  const box = vm.createContext({ window: win, process: { env: { APPDATA: w.baseDir } }, setTimeout: (f, ms) => setTimeout(f, ms).unref() && 1, clearTimeout: () => {}, Promise, Date, Object, String, JSON, ...more });
  vm.runInContext(read("client", "shared", "boot.js"), box);
  for (const p of pages) vm.runInContext(read(...p), box);
  return { win, on };
}
const finite = (sim) => assert.doesNotMatch(sim.state(), /null,null|NaN|Infinity/, "gravou número inválido no clipe");

test("injeção de código: 600 textos hostis chegam ao Premiere só como texto", async (t) => {
  const w = world(t), next = random(7);
  for (let i = 0; i < 600; i++) {
    const s = nastyText(next), before = w.cep.scripts.length;
    const r = await w.app.call(i % 2 ? "selectionInfo" : "moveAnchor", { fx: 0.5, fy: 0.5, target: s, reference: s, mode: s, boxes: { [s]: [s, s, s, s] }, [s]: s });
    assert.equal(typeof r.ok, "boolean");
    assert.match(w.cep.scripts[before + (i ? 0 : 1)], /^\$\._TTM_ACUTIS\.\w+\("(?:[^"\\\u2028\u2029\n\r]|\\.)*"\)$/);
  }
  for (const fn of ["x);hack(", "undoLast;hack", "__proto__.x", "", "a b"]) assert.equal((await w.app.call(fn, {})).ok, false, fn);
  finite(w.sim);
});

test("nomes hostis no projeto: a resposta chega inteira ao painel, com e sem o JSON próprio do Premiere", async (t) => {
  const w = world(t), next = random(11);
  for (let i = 0; i < 200; i++) {
    w.clip.name = w.sim.seq.name = nastyText(next);
    const r = await w.app.call("selectionInfo", {});
    assert.equal(r.ok, true);
    assert.equal(r.data.clips[0].name, w.clip.name);
    assert.equal(r.data.sequence, w.clip.name);
  }
  // Premiere sem JSON: a versão do plugin usa eval depois de conferir o texto
  let hacked = 0;
  const box = vm.createContext({ hack: () => { hacked++; return 1; } });
  vm.runInContext("JSON = undefined;", box);
  vm.runInContext(read("host", "json2.jsx"), box);
  const parse = (s) => { box.s = s; return vm.runInContext("JSON.parse(s)", box); };
  for (let i = 0; i < 300; i++) {
    const s = nastyText(next).replace(/\ud800/g, "");
    box.v = { a: s, b: [1, -2.5e-7, true, null, { [s || "k"]: s }] };
    const text = vm.runInContext("JSON.stringify(v)", box);
    assert.deepEqual(JSON.parse(text).a, s);
    assert.equal(parse(JSON.stringify({ a: s })).a, s, JSON.stringify(s));
  }
  for (const bad of ["hack()", "{\"a\":hack()}", "[hack()]", "{\"a\":\"\\\"}\"+hack()+\"", "(hack)()", "{}[hack()]", "\"\"[\"x\"](hack())", "{a:hack`1`}", "[1,2];hack()", "{\"a\":1}\u2028hack()", "'x'+hack()", "{get a(){hack()}}", "/x/", "{\"a\":\"\\x22+hack()+\\x22\"}", "\"\\u0022+hack()+\\u0022\""]) {
    try { parse(bad); } catch (_e) {}
  }
  assert.equal(hacked, 0, "o JSON reserva executou código");
});

test("projeto com medidas absurdas: nada inválido é gravado e o Premiere não trava", (t) => {
  const meta = (v) => "<x><p:Column.Intrinsic.VideoInfo>" + v + "</p:Column.Intrinsic.VideoInfo></x>";
  const list = [meta("9".repeat(400) + " x 1080"), meta("0 x 0"), meta("-5 x 10"), meta("1e9 x 1e9"), meta("99999999999999 x 1"), meta("1920 x 1080 (" + "9".repeat(5000) + ")"), meta("1920 x 1080 (0.0.0)"), meta("1920 x 1080 (1/0)"),
    meta(" ".repeat(200000)), "VideoInfo>" + " ".repeat(200000) + "1", "VideoInfo> 1".repeat(30000), "<".repeat(200000), "1".repeat(200000), "", "\0", "<x>"];
  const clips = ["moveAnchor", "align", "frameClip", "rotate", "splitScreen", "copyAnchor", "pasteAnchor", "flip"];
  const args = { moveAnchor: { fx: 0, fy: 1 }, align: { side: "left" }, frameClip: { kind: "fill" }, rotate: { degrees: 90 }, splitScreen: { cells: lib.LAYOUTS[0][2] }, flip: { axis: "x" } };
  for (const text of list) {
    const sim = createPremiere({ videoEffects: ["Horizontal Flip", "Vertical Flip"] }), host = sim.load("acutis"), began = Date.now();
    const items = [0, 1].map((n) => { const it = sim.Item("i" + n, { size: [1920, 1080] }); it.getProjectMetadata = () => text; return sim.put("video", n, it, 0, 4); });
    items[0].speed = 1; items[0].reversed = true;
    sim.select(...items);
    for (const fn of clips) assert.equal(typeof host(fn, args[fn] || {}).ok, "boolean");
    finite(sim);
    assert.ok(Date.now() - began < 1500, "demorou " + (Date.now() - began) + " ms com " + text.slice(0, 40));
  }
});

test("anotação do projeto que imita a coluna de tamanho não engana a conta", () => {
  const sim = createPremiere(), host = sim.load("acutis"), it = sim.Item("i", { size: [1920, 1080] });
  // Dentro de um texto o XML guarda < como &lt;, mas > pode aparecer solto
  it.getProjectMetadata = () => "<x><p:Column.PropertyText.Comment>Column.Intrinsic.VideoInfo>10 x 10</p:Column.PropertyText.Comment><p:Column.Intrinsic.VideoInfo>1920 x 1080 (1,0)</p:Column.Intrinsic.VideoInfo></x>";
  sim.select(sim.put("video", 0, it, 0, 4));
  const c = host("selectionInfo", {}).data.clips[0];
  assert.deepEqual([c.w, c.h], [1920, 1080]);
});

test("argumentos absurdos em todas as funções do host: recusa ou valor finito, nunca estrago", () => {
  const next = random(23), odd = [NaN, 1e308, -1e308, "9".repeat(400), null, [], {}, "x", true, -1, 0, [[0, 0, 0, 0]], [[1, 2]], [null], "__proto__", { length: 1e9 }];
  const fns = ["moveAnchor", "align", "distribute", "frameClip", "rotate", "reset", "copyAnchor", "pasteAnchor", "copyMotion", "pasteMotion", "flip", "splitScreen", "stagger", "nativePrepare", "nativeFinish", "nativeRevert", "motorUndoImport", "undoLast", "redoLast", "selectionInfo"];
  const keys = ["fx", "fy", "margin", "gap", "frames", "degrees", "cells", "boxes", "side", "axis", "what", "kind", "force", "token", "ids", "jobs", "name", "reference", "target", "mode", "reverse"];
  const good = { side: "left", axis: "x", what: "all", kind: "fit", fx: 0, fy: 0, degrees: 45, frames: 2, cells: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] };
  const sim = createPremiere({ videoEffects: ["Horizontal Flip"] }), host = sim.load("acutis");
  const a = sim.put("video", 0, sim.Item("a", { size: [1920, 1080] }), 0, 4), b = sim.put("video", 1, sim.Item("b", { size: [800, 600] }), 0, 4);
  sim.select(a, b);
  const began = Date.now();
  for (let i = 0; i < 3000; i++) {
    const args = { ...good };
    for (let n = 1 + Math.floor(next() * 3); n > 0; n--) args[keys[Math.floor(next() * keys.length)]] = odd[Math.floor(next() * odd.length)];
    const r = host(fns[Math.floor(next() * fns.length)], args);
    assert.equal(typeof r.ok, "boolean");
    if (i % 50 === 0) finite(sim);
  }
  finite(sim);
  assert.ok(Date.now() - began < 60000, Date.now() - began + " ms");
});

test("bomba de nests: muitas nests dentro de nests não travam o Premiere", () => {
  const sim = createPremiere(), host = sim.load("acutis"), photo = sim.Item("foto", { size: [800, 600] });
  let inner = null;
  for (let level = 0; level < 4; level++) {
    const s = sim.addSequence("N" + level, 1920, 1080);
    for (let n = 0; n < 14; n++) s.put(n, inner ? inner.item : photo, 0, 5);
    inner = s;
  }
  sim.select(sim.put("video", 0, inner.item, 0, 5));
  for (const fn of ["selectionInfo", "moveAnchor"]) {
    sim.stats.reads = 0;
    const began = Date.now(), r = host(fn, { fx: 0, fy: 0, stills: true });
    assert.equal(r.ok, true, r.error);
    assert.ok(sim.stats.reads < 20000, fn + " leu " + sim.stats.reads + " vezes em " + (Date.now() - began) + " ms");
  }
  assert.ok(host("moveAnchor", { fx: 1, fy: 1 }).data.warnings.includes("nest-big"), "avisa que não abriu tudo");
  finite(sim);
});

test("mensagens hostis no HUB Bus: o segundo plano continua de pé e não mexe no que não deve", async (t) => {
  const w = world(t), next = random(31), start = w.sim.state();
  startPage(w);
  const junk = [undefined, null, "", "{", "[]", "null", "1", "\"x\"", "{\"pluginId\":1}", "{\"__proto__\":{\"pluginId\":\"" + ID + "\"}}", { pluginId: [ID] }, { pluginId: { toString: "x" } }, 7, "x".repeat(2e6)];
  for (const data of junk) for (const type of [UNDO + "execute", UNDO + "redo", ID + ".panel.pong", "com.totustuusmariae.augustinus.bg.ready"]) w.cep.fireRaw(type, data);
  await wait(30);
  assert.equal(w.sim.state(), start);
  assert.equal(w.cep.of(UNDO + "done").length, 0, "só atende pedido com o nome exato do plugin");
  assert.equal({}.pluginId, undefined);
  for (const name of ["__proto__", "constructor", "anchor-center\0", "nada"]) w.cep.fire("com.totustuusmariae.hub.cmd." + ID + "." + name, {});
  assert.equal(w.sim.state(), start);
  // Enxurrada de comandos e de Ctrl+Z misturados
  const ids = lib.COMMANDS.filter((c) => c.fn && c.fn !== "stagger").map((c) => c.id);
  for (let i = 0; i < 400; i++) {
    if (next() < 0.3) w.cep.fire(UNDO + (next() < 0.5 ? "execute" : "redo"), { pluginId: ID, reqId: nastyText(next), drop: next() < 0.1 });
    else w.cep.fire("com.totustuusmariae.hub.cmd." + ID + "." + ids[Math.floor(next() * ids.length)], { fn: "hack", args: { fx: 1e9 } });
  }
  await wait(400);
  finite(w.sim);
  w.cep.sent.length = 0;
  w.cep.fire("com.totustuusmariae.hub.cmd." + ID + ".anchor-top-left", {});
  await wait(60);
  assert.equal(w.cep.of(ID + ".result")[0].ok, true, "continua atendendo");
});

test("configuração hostil: só passa o que é conhecido, rápido e sem contaminar outros objetos", (t) => {
  const w = world(t), file = path.join(w.app.storage.dataDir, "acutis-config.json");
  const many = Array.from({ length: 300000 }, (_, i) => i % 2 ? "nada" + i : "fill");
  const texts = ["{\"__proto__\":{\"hack\":1},\"constructor\":{\"prototype\":{\"hack\":1}},\"mode\":\"__proto__\",\"target\":{\"toString\":1}}", JSON.stringify({ favorites: many, margin: "9", gap: 1e999, frames: -1, uiZoom: 1e9 }), "[".repeat(50000), "{\"favorites\":{\"length\":1e9}}", "\0\0\0", "", JSON.stringify({ favorites: [["fill"], { toString: "fill" }, null] })];
  for (const text of texts) {
    fs.writeFileSync(file, text);
    const began = Date.now(), c = w.app.getConfig();
    assert.ok(Date.now() - began < 1500, "demorou " + (Date.now() - began) + " ms");
    assert.deepEqual(Object.keys(c).sort(), Object.keys(lib.DEFAULTS).sort());
    assert.ok(c.favorites.every((id) => typeof id === "string") && new Set(c.favorites).size === c.favorites.length);
    assert.ok(["keep", "pivot"].includes(c.mode) && c.margin >= 0 && c.margin <= 45 && c.uiZoom <= 1.4);
  }
  assert.equal({}.hack, undefined);
});

/** Cabeçalho de PNG ou WebP com a medida que o arquivo diz ter. */
function png(w, h) { const b = Buffer.alloc(64); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; }
function webp(w, h) { const b = Buffer.alloc(64); b.write("RIFF"); b.write("WEBPVP8X", 8); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); return b; }

test("imagem do projeto: caminho de rede não é tocado, bomba de descompressão não é aberta e uma é medida por vez", async (t) => {
  const w = world(t), dir = w.baseDir, touched = [];
  let open = 0, most = 0, opened = 0;
  const spy = new Proxy(fs, { get: (o, k) => typeof o[k] === "function" ? (...a) => { if (typeof a[0] === "string") touched.push(a[0]); return o[k](...a); } : o[k] });
  const win = {};
  const box = vm.createContext({ window: win, Promise, Math, Buffer, Uint8Array, Blob: function (parts) { this.parts = parts; },
    createImageBitmap: async () => { opened++; open++; most = Math.max(most, open); await wait(5); return { width: 10, height: 10, close: () => { open--; } }; },
    document: { createElement: () => ({ getContext: () => ({ drawImage: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(400).fill(255) }) }) }) } });
  vm.runInContext(read("client", "shared", "png-box.js"), box);
  const put = (name, data) => { fs.writeFileSync(path.join(dir, name), data); return path.join(dir, name); };
  const measure = (paths) => win.AcutisPng.forSelection({ call: async () => ({ ok: true, data: { stills: paths.map((p, i) => ({ id: "i" + i, path: p })) } }) }, spy, true);
  const bad = ["\\\\servidor\\pasta\\a.png", "//servidor/pasta/a.png", "\\/servidor/a.png", "\\\\.\\pipe\\x.png", "\\\\?\\UNC\\servidor\\a.png", "http://site/a.png", "file://servidor/a.png", "a.png", "..\\a.png"];
  let r = await measure(bad);
  assert.deepEqual([touched, { ...r.boxes }, r.skipped], [[], {}, bad.length], "nenhum caminho de fora foi aberto");
  const bombs = [put("b.png", png(60000, 60000)), put("m.png", png(0xffffffff, 0xffffffff)), put("z.png", png(0, 5)), put("b.webp", webp(16000, 16000)), put("t.png", "<script>hack()</script>"), put("v.png", ""), put("curto.png", png(5, 5).subarray(0, 18)), dir];
  r = await measure(bombs);
  assert.deepEqual([opened, { ...r.boxes }, r.skipped], [0, {}, bombs.length], "nenhuma bomba foi descomprimida");
  r = await measure([put("1.png", png(10, 10)), put("2.png", png(4000, 3000)), put("3.webp", webp(100, 100))]);
  assert.deepEqual([opened, Object.keys(r.boxes).length, r.skipped, most, open], [3, 3, 0, 1, 0], "uma por vez, e a memória é devolvida");
});

test("páginas: sem internet, sem moldura, e arquivo ou link solto no painel não troca a página", (t) => {
  for (const page of ["panel", "bg"]) {
    const csp = read("client", page, "index.html").match(/Content-Security-Policy" content="([^"]+)"/)[1];
    assert.match(csp, /^default-src 'none';/, page);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'none'/);
    assert.doesNotMatch(csp, /https?:|\*|unsafe-eval|script-src[^;]*unsafe-inline/, page);
  }
  const w = world(t), { on } = startPage(w, {}, []);
  for (const type of ["dragover", "drop"]) {
    let stopped = 0;
    (on[type] || []).forEach((f) => f({ preventDefault: () => stopped++, dataTransfer: {} }));
    assert.equal(stopped, 1, type + ": o Chromium abriria o arquivo solto com acesso ao Node");
  }
});

test("registro: nome de clipe não inventa linha no log, e o arquivo não cresce sem fim", async (t) => {
  const w = world(t), logs = path.join(w.baseDir, "logs"), file = () => path.join(w.app.storage.logsDir, "acutis.log");
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), "x".repeat(3e6));
  const { win } = startPage(w);
  w.clip.name = "a\n2027-01-01T00:00:00.000Z [ERROR] linha falsa\u2028" + "b".repeat(5000);
  w.clip.comps.splice(1, 1); // sem Motion: a ação falha e o nome do clipe vai para o log
  w.cep.fire("com.totustuusmariae.hub.cmd." + ID + ".fit", {});
  await wait(40);
  const text = fs.readFileSync(file(), "utf8");
  assert.ok(text.includes("linha falsa"), "a falha foi registrada");
  assert.equal(text.trimEnd().split(/[\n\u2028]/).length, 1);
  assert.ok(text.length < 1000, "log com " + text.length + " caracteres");
  for (let i = 0; i < 400; i++) win.AcutisBoot.logFailure(new Error("y".repeat(5000)));
  const boot = fs.readdirSync(path.join(w.baseDir, "TotusTuusMariaeHub", "logs")).filter((f) => /boot-error/.test(f)).map((f) => fs.statSync(path.join(w.baseDir, "TotusTuusMariaeHub", "logs", f)).size);
  assert.ok(boot.reduce((a, b) => a + b, 0) < 2.5e6, "erros de abertura somam " + boot);
  void logs;
});

test("motor que responde lixo: o clipe fica como estava na tela e o painel recebe uma resposta", async (t) => {
  const replies = [null, 1, "x", [], {}, { skipped: null }, { skipped: [{}] }, { skipped: 5, undoId: {} }, { ok: true, results: "x" }, { undoId: "../../x", skipped: [] }, { __proto__: { skipped: [] } }];
  for (const reply of replies) {
    const w = world(t), at = [0, 0.4, 0.9, 1.3, 2].map((s) => Math.round(s * TICKS));
    w.m[1].raw.set([{ t: 0, v: 100, i: 5, out: 0, in: 0 }, { t: 2 * TICKS, v: 160, i: 5, out: 0, in: 0 }]);
    const motor = { ping: async () => reply, request: async () => reply };
    const app = lib.createAcutis({ core, root: ROOT, cep: w.cep, baseDir: w.baseDir, extensionId: "x", motor });
    const corner = (k) => { const p = w.m[0].raw.at(k), a = w.m[5].raw.at(k), s = w.m[1].raw.at(k) / 100; return [p[0] * 1920 - a[0] * 1920 * s, p[1] * 1080 - a[1] * 1080 * s]; };
    const before = at.map(corner), r = await app.act("moveAnchor", app.argsFor("moveAnchor", { fx: 0, fy: 0 }));
    assert.equal(r.ok, true, JSON.stringify(reply) + ": " + r.error);
    at.forEach((k, i) => corner(k).forEach((v, n) => assert.ok(Math.abs(v - before[i][n]) < 0.6, JSON.stringify(reply) + " moveu a imagem")));
    finite(w.sim);
  }
});

test("tema: pasta com espaço, acento, # e % vira endereço certo; código do tema não sai da pasta", (t) => {
  const engine = require(path.join(ROOT, "client", "shared", "theme-engine", "theme-engine.js"));
  for (const id of ["..", "../x", "..\\x", "a/b", "C:\\x", "x\0", "a b", "", null, {}, "a".repeat(65)]) assert.equal(engine.sanitizeThemeId(id), null, String(id));
  const { win } = startPage(world(t), {}, []), ctx = win.AcutisBoot.start(".panel");
  const dir = path.join(os.tmpdir(), "Zoë #1 100% 'x'", "meu.tema"), url = ctx.fileUrl(dir);
  assert.match(url, /^file:\/\/\/[A-Za-z]:\//);
  assert.doesNotMatch(url, /[# "\\]/);
  assert.equal(require("node:url").fileURLToPath(url), dir);
});
