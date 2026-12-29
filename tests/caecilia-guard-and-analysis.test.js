"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");
var vm = require("vm");

var CAE = path.join(__dirname, "..", "plugins", "caecilia");
var lib = function (n) { return require(path.join(CAE, "lib", n)); };
var core = lib("core-bridge");
var storeMod = lib("caecilia-store.js");
var localLib = lib("local-library.js");
var guard = lib("local-guard.js");
var ai = lib("ai-advisor.js");
var recognizer = lib("sound-recognizer.js");
var read = function (p) { return fs.readFileSync(path.join(CAE, p), "utf8"); };

async function withStore(items, fn) {
  var base = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-guard-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: base });
    st.ensureDir(st.mcpDir);
    st.saveLocalLibrary({ folders: [], items: items });
    await fn(st, base);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
function item(id, extra) {
  return Object.assign({ id: id, title: id, fileName: id + ".mp3", filePath: "C:\\x\\" + id + ".mp3", mediaKind: "audio", category: "sfx", tags: [], moods: [] }, extra);
}

test("programas do Windows: só pelo caminho completo e só os permitidos", function () {
  ["taskkill", "powershell", "explorer"].forEach(function (n) { assert.ok(path.win32.isAbsolute(guard.systemExe(n)), n); });
  assert.throws(function () { guard.systemExe("cmd"); });
  assert.throws(function () { guard.systemExe("__proto__"); });
  ["lib/source-security.js", "client/panel/app.js", "client/bg/app.js"].forEach(function (f) {
    assert.equal(/spawn(Sync)?\(\s*["'](taskkill|powershell|explorer|cmd|tasklist|reg)/.test(read(f)), false, f);
  });
});

test("resposta da IA em arquivo: gigante, atalho ou com campos estranhos não passa", async function () {
  await withStore([item("a")], function (st) {
    var local = path.join(st.mcpDir, "caecilia-local-mcp-response.json");
    fs.writeFileSync(local, Buffer.alloc(guard.MAX_JSON_BYTES + 1, 32));
    assert.match(localLib.applyLocalLibraryMcpResponse(st).error, /grande demais/);
    fs.writeFileSync(local, '{"items":[{"id":"__proto__","category":"music","tags":["x"]},{"id":"a","category":"music","tags":["porta"]}]}');
    assert.equal(localLib.applyLocalLibraryMcpResponse(st).updatedCount, 1);
    assert.equal({}.category, undefined);

    fs.writeFileSync(path.join(st.mcpDir, "caecilia-mcp-response.json"), JSON.stringify({
      arc: [null, { label: { a: 1 }, val: "<b>" }, { label: "Clímax".repeat(20), val: 9 }],
      recommendedQueries: [null, "x", { query: "" }, { category: "__proto__", query: "chuva", label: "L".repeat(900) }],
      detectedTerms: [{ x: 1 }, "t".repeat(500)]
    }));
    var r = ai.readMcpResponsePack(st).result;
    assert.deepEqual(r.arc.map(function (a) { return a.val; }), [1]);
    assert.ok(r.arc[0].label.length <= 24);
    assert.equal(r.recommendedQueries.length, 1);
    assert.equal(r.recommendedQueries[0].category, "ALL");
    assert.equal(r.recommendedQueries[0].label.length, 48);
    assert.ok(r.detectedTerms.every(function (t) { return typeof t === "string" && t.length <= 48; }));
  });
});

test("modelo de sons trocado ou incompleto não é aberto", function () {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-model-"));
  try {
    assert.equal(recognizer.verifyModel(dir), false);
    fs.writeFileSync(path.join(dir, "model.onnx"), "falso");
    fs.writeFileSync(path.join(dir, "class_labels_indices.csv"), "falso");
    assert.equal(recognizer.verifyModel(dir), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("painel: só roda script do plugin e nenhum código fica dentro do HTML", function () {
  var html = read("client/panel/index.html");
  assert.ok(/Content-Security-Policy" content="script-src 'self' file:; object-src 'none'; base-uri 'none'"/.test(html));
  assert.equal(/<script(?![^>]*\ssrc=)/i.test(html), false);
  assert.equal(/\son[a-z]+\s*=\s*["']/i.test(html), false);
  assert.equal(/\son[a-z]+=\\?["']/i.test(read("client/panel/app.js")), false);
});

test("conversa com o Premiere aguenta caractere invisível nos dois lados", function () {
  var app = read("client/panel/app.js");
  assert.ok(app.indexOf("[\\u2028\\u2029]") !== -1);
  var ctx = vm.createContext({});
  vm.runInContext("JSON = {};" + read("host/json2.jsx"), ctx);
  var out = vm.runInContext('JSON.stringify({ n: "a\\u2028b\\u0001c\\u2029" })', ctx);
  assert.equal(/[\u2028\u2029\u0001]/.test(out), false);
  assert.equal(JSON.parse(out).n, "a\u2028b\u0001c\u2029");
});

test("o que falta analisar: conta análise antiga, respeita correção à mão e atualiza ao analisar", async function () {
  await withStore([item("nova"), item("antiga", { aiAnalyzed: true }), item("minha", { aiAnalyzed: true, tagsEdited: true }), item("foto", { mediaKind: "image", category: "image" })], function (st) {
    var s = localLib.getLocalMcpStatus(st, { workspaceDir: "C:\\nada", bridgeTempDir: "C:\\nada" });
    assert.equal(s.todoCount, 3);
    assert.equal(s.oldAiCount, 1);
    fs.writeFileSync(path.join(st.mcpDir, "caecilia-local-mcp-response.json"), JSON.stringify({ items: [{ id: "antiga", category: "sfx", tags: ["porta"] }] }));
    localLib.applyLocalLibraryMcpResponse(st);
    var items = st.getLocalLibrary().items;
    var ids = function (scope) { return localLib.filterItemsForAiScope(items, scope).map(function (i) { return i.id; }); };
    assert.deepEqual(ids("todo"), ["nova", "foto"]);
    assert.deepEqual(ids("id:nova"), ["nova"]);
    assert.deepEqual(ids("cat:image"), ["foto"]);
  });
});

test("re-escanear a pasta não faz o que já foi analisado voltar a faltar", async function () {
  await withStore([], function (st, base) {
    var file = path.join(base, "a.mp3");
    st.upsertLocalFolderItems(base, [item("a", { filePath: file, aiAnalyzed: true, aiV: 2 })], 0);
    st.upsertLocalFolderItems(base, [item("a", { filePath: file })], 0);
    assert.equal(localLib.filterItemsForAiScope(st.getLocalLibrary().items, "todo").length, 0);
  });
});

test("Gemini no limite por minuto: espera, tenta de novo e termina; limite do dia avisa", async function () {
  await withStore([item("a")], async function (st) {
    var calls = 0;
    var waits = 0;
    var answer = { candidates: [{ content: { parts: [{ text: JSON.stringify({ items: [{ id: "a", category: "sfx", tags: ["porta"] }] }) }] } }] };
    var opts = {
      confirmed: true, scope: "todo", apiKey: "chave-de-teste", retryDelayMs: 1,
      onProgress: function (p) { if (p.waiting) waits++; },
      transport: function () {
        calls++;
        return calls < 3 ? { statusCode: 429, headers: {}, body: "{}" } : { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(answer) };
      }
    };
    var r = await localLib.categorizeLocalLibraryWithGemini(st, opts);
    assert.equal(r.updatedCount, 1);
    assert.equal(calls, 3);
    assert.equal(waits, 2);
    calls = 0;
    opts.scope = "all";
    opts.transport = function () { calls++; return { statusCode: 429, headers: {}, body: "{}" }; };
    await assert.rejects(localLib.categorizeLocalLibraryWithGemini(st, opts), /limite de uso/);
    assert.equal(calls, 4);
  });
});

test("Sons > Todos: junta música, efeito e ambiente do PC, sem vídeo", async function () {
  await withStore([item("m", { category: "music" }), item("e"), item("v", { mediaKind: "video", category: "video", filePath: "C:\\x\\v.mp4" })], async function (st) {
    var hub = lib("media-providers.js").createMediaHub({ store: st });
    var r = await hub.search({ query: "", category: "sound", localOnly: true });
    assert.deepEqual(r.freeNoAttr.map(function (i) { return i.id; }).sort(), ["e", "m"]);
  });
});
