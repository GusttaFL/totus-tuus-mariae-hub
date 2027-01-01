"use strict";

// Acutis: manifestos, configuração, ponte com o Premiere e segundo plano (comandos e Ctrl+Z), com um CEP de mentira ligado ao Premiere simulado.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createPremiere } = require("./helpers/premiere-sim.js");

const ROOT = path.join(__dirname, "..", "plugins", "acutis");
const lib = require(path.join(ROOT, "lib", "acutis-core.js"));
const core = require(path.join(ROOT, "lib", "core-bridge"));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** CEP de mentira: guarda os eventos e responde evalScript com o host real no simulador. */
function fakeCep(sim) {
  const host = sim.load("acutis"), listeners = {}, sent = [], opened = [];
  const cep = {
    sent, opened,
    fire: (type, data) => (listeners[type] || []).forEach((f) => f({ type, data: JSON.stringify(data || {}) })),
    addEventListener: (type, f) => { (listeners[type] = listeners[type] || []).push(f); },
    dispatchEvent: (e) => { sent.push({ type: e.type, data: JSON.parse(e.data) }); (listeners[e.type] || []).forEach((f) => f(e)); },
    getSystemPath: () => "file:///" + ROOT.replace(/\\/g, "/").replace(/ /g, "%20"),
    requestOpenExtension: (id) => opened.push(id),
    evalScript: (code, done) => {
      if (/^\$\._TTM_ACUTIS && /.test(code)) return done(cep.hostBuild || lib.hostBuild(ROOT));
      if (/evalFile/.test(code)) { cep.reloads = (cep.reloads || 0) + 1; assert.ok(code.includes('build="' + lib.hostBuild(ROOT) + '"'), "o host recebe a marca do arquivo"); return done(cep.hostBuild = lib.hostBuild(ROOT)); }
      const m = code.match(/^\$\._TTM_ACUTIS\.(\w+)\(("[\s\S]*")\)$/);
      return done(JSON.stringify(host(m[1], JSON.parse(vm.runInNewContext(m[2])))));
    }
  };
  cep.of = (type) => sent.filter((e) => e.type === type).map((e) => e.data);
  return cep;
}
function world(t) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "acutis-"));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const sim = createPremiere(), cep = fakeCep(sim);
  const c = sim.put("video", 0, sim.Item("a", { size: [1920, 1080] }), 0, 4);
  sim.select(c);
  return { sim, cep, baseDir, clip: c, m: c.comps[1].properties };
}
/** Roda o segundo plano de verdade (boot.js, png-box.js e app.js), com os dados numa pasta temporária. */
function startBg(w) {
  const win = {
    __adobe_cep__: w.cep, addEventListener: () => {},
    cep_node: { require: (id) => {
      const mod = require(id);
      return /acutis-core\.js$/.test(id) ? Object.assign({}, mod, { createAcutis: (o) => mod.createAcutis(Object.assign({ baseDir: w.baseDir }, o)) }) : mod;
    } }
  };
  const errors = [];
  const box = vm.createContext({ window: win, process: { env: { APPDATA: w.baseDir } }, setTimeout: (f, ms) => setTimeout(f, ms).unref() && 1, clearTimeout: () => {}, Promise, Date, Object, String, JSON });
  vm.runInContext(read("client", "shared", "boot.js"), box);
  const log = win.AcutisBoot.logFailure;
  win.AcutisBoot.logFailure = (e) => { errors.push(e); log(e); };
  vm.runInContext(read("client", "shared", "png-box.js"), box);
  vm.runInContext(read("client", "bg", "app.js"), box);
  assert.deepEqual(errors, []);
}

test("manifestos: mesma versão, mesmos ids e todos os arquivos existem", () => {
  const hub = JSON.parse(read("hub.manifest.json")), xml = read("CSXS", "manifest.xml");
  assert.equal(hub.id, "com.totustuusmariae.acutis");
  assert.ok(xml.includes(`ExtensionBundleVersion="${hub.version}"`));
  for (const id of [hub.entry.backgroundExt, hub.entry.panelExt]) assert.ok(xml.includes(`<Extension Id="${id}" Version="${hub.version}"/>`));
  const files = [...xml.matchAll(/<(?:MainPath|ScriptPath)>\.\/(.+?)</g)].map((m) => m[1]);
  assert.equal(files.length, 4);
  for (const page of ["bg", "panel"]) for (const m of read("client", page, "index.html").matchAll(/(?:src|href)="([^"]+)"/g)) files.push(path.join("client", page, m[1]));
  for (const f of files) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  assert.doesNotMatch(xml, /aquinas/i);
  assert.ok(read("host", "PPRO.jsx").includes(`version: "${hub.version}"`), "o host diz a mesma versão");
});

test("plugin atualizado com o Premiere aberto: o host antigo é recarregado uma vez", async (t) => {
  const w = world(t), app = lib.createAcutis({ core, root: ROOT, cep: w.cep, baseDir: w.baseDir, extensionId: "x" });
  w.cep.hostBuild = "undefined"; // mesma versão, arquivo antigo
  assert.equal((await app.call("selectionInfo")).ok, true);
  await app.call("selectionInfo");
  assert.equal(w.cep.reloads, 1);
});

test("painel: todo id usado no código existe na página, e nada de texto do projeto vira HTML", () => {
  const html = read("client", "panel", "index.html"), js = read("client", "panel", "app.js");
  for (const m of js.matchAll(/\$\("([^"]+)"\)/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
  assert.equal(js.split("innerHTML").length - 1, 1, "só o desenho fixo dos botões");
  assert.doesNotMatch(js + read("client", "bg", "app.js"), /window\.prompt|new window\.CSEvent|require\("\.\.?\//);
});

test("configuração: só entra valor conhecido, e o arquivo estragado volta ao padrão", (t) => {
  const w = world(t), app = lib.createAcutis({ core, root: ROOT, cep: w.cep, baseDir: w.baseDir, extensionId: "x" });
  assert.deepEqual(app.getConfig(), lib.DEFAULTS);
  assert.equal(lib.DEFAULTS.nest, true);
  app.saveConfig({ target: "transform", mode: "explodir", nest: false, margin: 500, gap: 24, __proto__: { a: 1 }, extra: 1 });
  assert.deepEqual(app.getConfig(), { ...lib.DEFAULTS, target: "transform", nest: false, gap: 24 });
  fs.writeFileSync(path.join(app.storage.dataDir, "acutis-config.json"), "[]");
  assert.equal(typeof app.getConfig().mode, "string");
});

test("favoritos e lupa: ferramenta desconhecida ou repetida não entra, e o tamanho fica entre 60% e 140%", (t) => {
  const w = world(t), app = lib.createAcutis({ core, root: ROOT, cep: w.cep, baseDir: w.baseDir, extensionId: "x" });
  app.saveConfig({ favorites: ["fill", "anchor-center", "fill", "nada", 7, "stagger-top"], uiZoom: 1.2 });
  assert.deepEqual(app.getConfig().favorites, ["fill", "stagger-top"]);
  assert.equal(app.getConfig().uiZoom, 1.2);
  app.saveConfig({ favorites: "fill", uiZoom: 3 });
  assert.deepEqual([app.getConfig().favorites.length, app.getConfig().uiZoom], [2, 1.2]);
  app.saveConfig({ favorites: [], uiZoom: 0 });
  assert.deepEqual([app.getConfig().favorites, app.getConfig().uiZoom], [[], 0], "lista vazia e automático valem");
});

test("painel: toda ferramenta do HUB tem nome, explicação e desenho no painel", () => {
  const js = read("client", "panel", "app.js");
  for (const c of lib.COMMANDS.filter((x) => x.fn && x.fn !== "moveAnchor")) {
    assert.ok(js.includes(`"${c.id}": ["`), c.id + " sem nome");
    if (c.fn !== "splitScreen") assert.ok(new RegExp(`"${c.id}": ("<path|COPY|PASTE)`).test(js), c.id + " sem desenho");
  }
});

test("nome com aspas, barra e quebra de linha Unicode chega inteiro ao Premiere", async (t) => {
  const w = world(t), app = lib.createAcutis({ core, root: ROOT, cep: w.cep, baseDir: w.baseDir, extensionId: "x" });
  let seen = null;
  const real = w.cep.evalScript;
  w.cep.evalScript = (code, done) => { if (/moveAnchor/.test(code)) { assert.doesNotMatch(code, /[\u2028\u2029\n]/); seen = JSON.parse(vm.runInNewContext(code.slice(code.indexOf("(") + 1, -1))); } return real(code, done); };
  const boxes = { "a'\"\\\u2028\n": [0, 0, 1, 1] };
  await app.call("moveAnchor", { fx: 0, fy: 0, boxes });
  assert.deepEqual(seen.boxes, boxes);
  assert.equal((await app.call("x);alert(1", {})).ok, false);
});

test("segundo plano: registra os comandos, move o anchor e atende Ctrl+Z e Ctrl+Shift+Z", async (t) => {
  const w = world(t), ID = lib.PLUGIN_ID;
  startBg(w);
  const reg = w.cep.of("com.totustuusmariae.hub.register")[0];
  assert.equal(reg.pluginId, ID);
  assert.equal(reg.commands.length, lib.COMMANDS.length);
  assert.equal(new Set(reg.commands.map((c) => c.id)).size, reg.commands.length, "ids sem repetição");

  w.cep.fire("com.totustuusmariae.hub.cmd." + ID + ".anchor-top-left");
  await wait(20);
  assert.deepEqual([...w.m[5].getValue()], [0, 0]);
  const armed = w.cep.of("com.totustuusmariae.hub.undo.armed")[0];
  assert.equal(armed.pluginId, ID);
  assert.equal(armed.count, 1);

  w.cep.fire("com.totustuusmariae.hub.undo.execute", { pluginId: "outro", reqId: "0" });
  w.cep.fire("com.totustuusmariae.hub.undo.execute", { pluginId: ID, reqId: "1" });
  await wait(20);
  assert.deepEqual([...w.m[5].getValue()], [0.5, 0.5]);
  w.cep.fire("com.totustuusmariae.hub.undo.redo", { pluginId: ID, reqId: "2" });
  await wait(20);
  assert.deepEqual([...w.m[5].getValue()], [0, 0]);
  assert.equal(w.cep.of("com.totustuusmariae.hub.undo.armed")[1].redo, true);
  w.cep.fire("com.totustuusmariae.hub.undo.execute", { pluginId: ID, reqId: "3", drop: true });
  await wait(20);
  assert.deepEqual([...w.m[5].getValue()], [0, 0], "drop esquece sem mexer no clipe");
  assert.deepEqual(w.cep.of("com.totustuusmariae.hub.undo.done").map((d) => [d.reqId, d.ok]), [["1", true], ["2", true], ["3", true]]);
});

test("segundo plano: zerar um clipe animado só apaga no segundo comando", async (t) => {
  const w = world(t), cmd = "com.totustuusmariae.hub.cmd." + lib.PLUGIN_ID + ".reset-scale";
  w.m[1].raw.set([{ t: 0, v: 100 }, { t: 254016000000, v: 150 }]);
  startBg(w);
  w.cep.fire(cmd);
  await wait(20);
  assert.equal(w.m[1].isTimeVarying(), true);
  assert.equal(w.cep.of(lib.PLUGIN_ID + ".result")[0].confirm, true);
  w.cep.fire(cmd);
  await wait(20);
  assert.equal(w.m[1].isTimeVarying(), false);
});

test("medida do PNG: acha o desenho dentro da parte transparente", () => {
  const box = vm.createContext({ window: {} });
  vm.runInContext(read("client", "shared", "png-box.js"), box);
  const w = 10, h = 5, data = new Uint8ClampedArray(w * h * 4);
  const paint = (x, y) => { data[(y * w + x) * 4 + 3] = 255; };
  assert.equal(box.window.AcutisPng.boxOf(data, w, h), null);
  paint(2, 1); paint(6, 3);
  assert.deepEqual([...box.window.AcutisPng.boxOf(data, w, h)], [0.2, 0.2, 0.7, 0.8]);
});
