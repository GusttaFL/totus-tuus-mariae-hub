"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var CAE = path.join(__dirname, "..", "plugins", "caecilia");
var core = require(path.join(CAE, "lib", "core-bridge"));
var storeMod = require(path.join(CAE, "lib", "caecilia-store.js"));
var realBox = require(path.join(CAE, "lib", "secret-box.js"));
var WIN = { skip: process.platform !== "win32" };

// Cofre falso: "tranca" ao contrário, conta as chamadas e pode falhar
function fakeBox() {
  var b = {
    calls: 0, down: false, refuse: [],
    isAvailable: function () { return true; },
    runSync: function (mode, map) {
      b.calls++;
      if (b.down) throw new Error("O Windows não respondeu.");
      var values = {};
      Object.keys(map).forEach(function (k) {
        if (b.refuse.indexOf(k) !== -1) return;
        values[k] = mode === "protect" ? Buffer.from("trancada:" + map[k]).toString("base64") : Buffer.from(map[k], "base64").toString("utf8").slice(9);
      });
      return { values: values, failed: Object.keys(map).filter(function (k) { return !values[k]; }) };
    },
    runAsync: async function (mode, map) { return b.runSync(mode, map); }
  };
  return b;
}
async function withDir(fn) {
  var base = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-box-"));
  var make = function (box) { return storeMod.createCaeciliaStore({ core: core, baseDir: base, secretBox: box }); };
  try {
    var dataDir = make(fakeBox()).dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    await fn(make, path.join(dataDir, "caecilia-secrets.json"), dataDir);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
function allText(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(function (d) { return d.isFile(); })
    .map(function (d) { return fs.readFileSync(path.join(d.parentPath || d.path, d.name), "utf8"); }).join("\n");
}

test("Windows de verdade: tranca, abre, e recusa o que foi mexido", WIN, function () {
  var map = { gemini: "CHAVE-FALSA-ç-日本-'\"$(x)", pexels: "x".repeat(256) };
  var sealed = realBox.runSync("protect", map);
  assert.deepEqual(sealed.failed, []);
  assert.equal(JSON.stringify(sealed).indexOf("CHAVE-FALSA"), -1);
  assert.deepEqual(realBox.runSync("unprotect", sealed.values).values, map);
  var bad = Buffer.from(sealed.values.gemini, "base64");
  bad[bad.length - 5] ^= 255;
  var r = realBox.runSync("unprotect", { gemini: bad.toString("base64"), pexels: sealed.values.pexels });
  assert.deepEqual(r.failed, ["gemini"]);
  assert.equal(r.values.pexels, map.pexels);
});

test("chaves antigas em texto: convertidas sem perder nenhuma e sem sobrar cópia em texto", WIN, async function () {
  await withDir(async function (make, file, dataDir) {
    fs.writeFileSync(file, JSON.stringify({ gemini: "VELHA-FALSA-1", pexels: "VELHA-FALSA-2" }));
    var st = make(realBox);
    assert.equal(st.getSecrets().gemini, "VELHA-FALSA-1"); // funciona antes de converter
    var r = await st.prepareSecrets();
    assert.deepEqual([r.sealedNow, r.failed], [2, []]);
    assert.equal(allText(dataDir).indexOf("VELHA-FALSA"), -1);
    assert.equal((await st.prepareSecrets()).sealedNow, 0);
    assert.deepEqual(make(realBox).getSecrets(), { gemini: "VELHA-FALSA-1", pexels: "VELHA-FALSA-2" }); // outra sessão
  });
});

test("Windows sem responder: chave em texto fica como estava, e nova não é gravada em texto", async function () {
  await withDir(async function (make, file) {
    var before = JSON.stringify({ gemini: "VELHA-FALSA-1" });
    fs.writeFileSync(file, before);
    var box = fakeBox();
    box.down = true;
    var st = make(box);
    await assert.rejects(st.prepareSecrets());
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.equal(st.getSecrets().gemini, "VELHA-FALSA-1");
    var r = st.saveSecret("pexels", "NOVA-FALSA");
    assert.equal(r.ok, false);
    assert.equal(fs.readFileSync(file, "utf8"), before);
  });
});

test("outro PC: chave que não abre continua no arquivo, é avisada e aceita ser colada de novo", async function () {
  await withDir(async function (make, file) {
    var box = fakeBox();
    var st = make(box);
    st.saveSecret("gemini", "FALSA-A");
    st.saveSecret("pexels", "FALSA-B");
    var sealedBefore = JSON.parse(fs.readFileSync(file, "utf8")).sealed.gemini;
    box.refuse = ["gemini"];
    st = make(box);
    assert.deepEqual((await st.prepareSecrets()).failed, ["gemini"]);
    assert.deepEqual(st.getLockedSecrets(), ["gemini"]);
    assert.equal(st.getSecretStatus().gemini, false);
    assert.deepEqual(st.getSecrets(), { pexels: "FALSA-B" });
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sealed.gemini, sealedBefore);
    box.refuse = [];
    assert.equal(st.saveSecret("gemini", "FALSA-C").ok, true);
    assert.deepEqual(st.getLockedSecrets(), []);
    assert.deepEqual(st.getSecrets(), { gemini: "FALSA-C", pexels: "FALSA-B" });
  });
});

test("Windows é chamado uma vez só; troca feita em outro painel é percebida; apagar remove", async function () {
  await withDir(async function (make, file) {
    var box = fakeBox();
    var a = make(box);
    a.saveSecret("gemini", "FALSA-A");
    a.saveSecret("pexels", "FALSA-B");
    box.calls = 0;
    var b = make(box);
    await Promise.all([b.prepareSecrets(), b.prepareSecrets()]);
    for (var i = 0; i < 20; i++) b.getSecrets();
    assert.equal(box.calls, 1);
    a.saveSecret("gemini", "FALSA-NOVA");
    assert.equal(b.getSecrets().gemini, "FALSA-NOVA");
    assert.equal(b.saveSecret("gemini", "").hasKey, false);
    assert.deepEqual(a.getSecrets(), { pexels: "FALSA-B" });
    assert.equal(fs.readFileSync(file, "utf8").indexOf("gemini"), -1);
    ["constructor", "__proto__", "outra"].forEach(function (k) { assert.equal(b.saveSecret(k, "x").ok, false); });
  });
});

test("chave trocada enquanto o Windows converte não é sobrescrita pela antiga", async function () {
  await withDir(async function (make, file) {
    fs.writeFileSync(file, JSON.stringify({ gemini: "VELHA-FALSA" }));
    var box = fakeBox();
    var st = make(box);
    var slow = box.runAsync;
    box.runAsync = async function (mode, map) {
      if (mode === "protect") st.saveSecret("gemini", "NOVA-FALSA");
      return slow(mode, map);
    };
    await st.prepareSecrets();
    assert.equal(st.getSecrets().gemini, "NOVA-FALSA");
    assert.equal(make(fakeBox()).getSecrets().gemini, "NOVA-FALSA");
  });
});

test("campo do Gemini explica onde pegar a chave e o que sai do PC", function () {
  var app = fs.readFileSync(path.join(CAE, "client", "panel", "app.js"), "utf8");
  assert.ok(app.indexOf('gemini: "https://aistudio.google.com/apikey"') !== -1);
  assert.ok(app.indexOf('data-ext="gemini"') !== -1);
  ["Onde pegar", "Para que serve", "O que é enviado ao Google", "Custo e privacidade"].forEach(function (t) { assert.ok(app.indexOf(t) !== -1, t); });
});
