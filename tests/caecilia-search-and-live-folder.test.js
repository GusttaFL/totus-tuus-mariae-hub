"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var CAE = path.join(__dirname, "..", "plugins", "caecilia");
var core = require(path.join(CAE, "lib", "core-bridge"));
var storeMod = require(path.join(CAE, "lib", "caecilia-store.js"));
var localLib = require(path.join(CAE, "lib", "local-library.js"));
var watcherMod = require(path.join(CAE, "lib", "folder-watcher.js"));
var sentiment = require(path.join(CAE, "client", "shared", "sentiment-engine.js"));

function raw(name, extra) {
  return Object.assign(localLib.enrichLocalItemOffline({
    id: "id-" + name, title: name, fileName: name + ".mp3", ext: ".mp3", filePath: "C:\\lib\\MUSICAS\\" + name + ".mp3",
    relPath: "MUSICAS/" + name + ".mp3", folderGroup: "MUSICAS", author: "Meu PC", category: "sfx", mediaKind: "audio", tags: [], moods: []
  }), extra || {});
}
function find(items, q, cat) {
  return localLib.searchLocalLibrary(items, sentiment.expandSentimentQuery(q, cat || "ALL"), cat || "ALL", null, 50).map(function (x) { return x.title; });
}
async function withDirs(fn) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-live-"));
  var data = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-livest-"));
  try { await fn(root, storeMod.createCaeciliaStore({ core: core, baseDir: data })); } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
async function until(cond, label) {
  var t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > 8000) throw new Error("tempo esgotado: " + label);
    await new Promise(function (r) { setTimeout(r, 25); });
  }
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

test("busca local: 'tiro de arma' acha tiros e não 'Guitarras de Lisboa'", function () {
  var items = [raw("Guitarras de Lisboa", { category: "music" }), raw("Som de Chicote"), raw("Small Gun Shot"), raw("Rifle Shot 01"), raw("Alma Gemea", { category: "music" })];
  var got = find(items, "tiro de arma");
  assert.deepEqual(got.slice().sort(), ["Rifle Shot 01", "Small Gun Shot"]);
  assert.equal(sentiment.correctTypos(["arma", "boom"]).corrections.length, 0);
});

test("busca local: exige todas as palavras e só completa com parciais quando falta resultado", function () {
  var items = [raw("Boom Bap Beat", { category: "music" })];
  for (var i = 0; i < 7; i++) items.push(raw("Cinematic Boom " + i));
  var got = find(items, "boom cinematico");
  assert.equal(got.length, 7);
  assert.equal(got.indexOf("Boom Bap Beat"), -1);
  assert.equal(find([raw("Minecraft Door"), raw("Rain")], "vinheta minecraft")[0], "Minecraft Door");
});

test("busca local: nome do arquivo vence etiqueta, e etiqueta deduzida do nome não engana", function () {
  var flame = raw("Flame pass", { tags: ["MUSICAS", "mystery", "fog", "whoosh"] });
  var real = raw("Mystery Cave", { category: "ambience" });
  assert.equal(find([flame, real], "misterio")[0], "Mystery Cave");
  var viaAi = raw("Track 07", { aiAnalyzed: true, tags: ["piano"], moods: ["triste"], category: "music" });
  assert.deepEqual(find([viaAi, raw("Piano Tiles", { category: "music" })], "piano triste").slice(0, 1), ["Track 07"]);
  // palavra que existe na biblioteca não é "corrigida"
  assert.equal(find([raw("Naruto Theme")], "naruto")[0], "Naruto Theme");
});

test("IA: troca etiqueta deduzida, respeita categoria escolhida à mão e ignora palpite incerto", async function () {
  await withDirs(async function (root, st) {
    var a = raw("Wet impact 01", { filePath: path.join(root, "a.mp3") });
    var b = raw("Choice", { filePath: path.join(root, "b.mp3"), category: "music", categoryEdited: true });
    var c = raw("(45)", { filePath: path.join(root, "c.mp3") });
    assert.ok(a.tags.length > 1, "pré-condição: há etiqueta deduzida");
    st.saveLocalLibrary({ folders: [], items: [a, b, c] });
    var sent = "";
    await localLib.categorizeLocalLibraryWithGemini(st, {
      confirmed: true, apiKey: "test-key", dnsLookup: function (_h, _o, cb) { cb(null, [{ address: "142.250.1.1", family: 4 }]); },
      transport: function (_u, opts) {
        sent = String(opts.body);
        var items = [
          { id: a.id, category: "sfx", tags: ["pancada molhada", "splat"], moods: ["agressivo"], confidence: 0.9 },
          { id: b.id, category: "sfx", tags: ["escolha"], moods: [], confidence: 0.9 },
          { id: c.id, category: "music", tags: [], moods: [], confidence: 0.1 }
        ];
        return Promise.resolve({ statusCode: 200, headers: {}, body: Buffer.from(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: items }) }] } }] })) });
      }
    });
    var by = {};
    st.getLocalLibrary().items.forEach(function (it) { by[it.id] = it; });
    assert.deepEqual(by[a.id].tags, ["pancada molhada", "splat"]);
    assert.equal(by[b.id].category, "music");
    assert.equal(by[c.id].category, "sfx");
    assert.ok(sent.indexOf("PROIBIDO tag gen") !== -1 && sent.indexOf("confidence") !== -1);
    assert.equal(sent.indexOf(root.replace(/\\/g, "\\\\")), -1, "caminho completo do PC não vai para a API");
  });
});

test("biblioteca passa de 2000 itens sem perder os últimos", async function () {
  await withDirs(async function (root, st) {
    var items = [];
    for (var i = 0; i < 2300; i++) items.push({ id: "n" + i, filePath: path.join(root, i + ".mp3"), folderRoot: root, title: "n" + i });
    st.upsertLocalFolderItems(root, items, 0);
    assert.equal(st.getLocalLibrary().items.length, 2300);
  });
});

test("pasta ao vivo: entra sozinho, ignora incompatível, herda IA no renomear e não traz de volta o removido", async function () {
  await withDirs(async function (root, st) {
    fs.mkdirSync(path.join(root, "SFX"));
    fs.writeFileSync(path.join(root, "SFX", "antigo.mp3"), "aaaa");
    st.upsertLocalFolderItems(root, localLib.scanLocalFolder(root).items, 0);
    fs.writeFileSync(path.join(root, "fechado.mp3"), "bbbbb"); // entrou com o painel fechado

    var events = [];
    var w = watcherMod.createFolderWatcher({ store: st, quietMs: 40, retryMs: 40, onAdded: function (e) { events.push(e); }, onError: function (e) { throw e; } });
    function names() { return st.getLocalLibrary().items.map(function (x) { return x.fileName; }); }
    try {
      w.sync();
      assert.equal(w.isLive(root), true);
      await until(function () { return names().indexOf("fechado.mp3") !== -1; }, "arquivo que entrou com o painel fechado");
      assert.equal(events.length, 1, "avisa");
      assert.equal(events[0].items[0].fileName, "fechado.mp3");

      fs.writeFileSync(path.join(root, "notas.txt"), "x");
      fs.writeFileSync(path.join(root, "baixando.mp3.crdownload"), "x");
      fs.mkdirSync(path.join(root, "Nova Pasta 1.0"));
      fs.writeFileSync(path.join(root, "Nova Pasta 1.0", "novo.wav"), "cccccc");
      await until(function () { return names().indexOf("novo.wav") !== -1; }, "arquivo novo em subpasta nova");
      assert.equal(names().length, 3);
      assert.equal(st.getLocalLibrary().folders[0].itemCount, 3);

      // Análise de IA acompanha o arquivo renomeado, sem duplicar
      var lib = st.getLocalLibrary();
      lib.items.forEach(function (it) { if (it.fileName === "novo.wav") { it.aiAnalyzed = true; it.aiSummary = "Sino"; } });
      st.saveLocalLibrary(lib);
      fs.renameSync(path.join(root, "Nova Pasta 1.0", "novo.wav"), path.join(root, "sino.wav"));
      await until(function () { return names().indexOf("sino.wav") !== -1; }, "renomeado");
      assert.equal(names().indexOf("novo.wav"), -1);
      assert.equal(st.getLocalLibrary().items.find(function (x) { return x.fileName === "sino.wav"; }).aiSummary, "Sino");

      // Tirado do plugin pela pessoa: continua fora
      st.removeLocalItem(st.getLocalLibrary().items.find(function (x) { return x.fileName === "fechado.mp3"; }).id);
      fs.appendFileSync(path.join(root, "fechado.mp3"), "zz");
      await sleep(400);
      assert.equal(names().indexOf("fechado.mp3"), -1);

      // Arquivo apagado do PC não apaga nada do índice sozinho
      fs.unlinkSync(path.join(root, "SFX", "antigo.mp3"));
      await sleep(200);
      assert.notEqual(names().indexOf("antigo.mp3"), -1);

      // Pasta removida do plugin deixa de ser vigiada
      st.removeLocalFolder(root);
      w.sync();
      fs.writeFileSync(path.join(root, "depois.mp3"), "d");
      await sleep(250);
      assert.equal(names().length, 0);
    } finally { w.stop(); }
  });
});

test("pasta ao vivo: HD desligado mantém a biblioteca e volta sozinho", async function () {
  await withDirs(async function (root, st) {
    var disk = path.join(root, "HD");
    fs.mkdirSync(disk);
    fs.writeFileSync(path.join(disk, "a.mp3"), "aaaa");
    st.upsertLocalFolderItems(disk, localLib.scanLocalFolder(disk).items, 0);
    fs.renameSync(disk, disk + "-off");
    var w = watcherMod.createFolderWatcher({ store: st, quietMs: 30, retryMs: 30, offlineRetryMs: 60 });
    try {
      w.sync();
      assert.equal(w.isLive(disk), false);
      assert.equal(st.getLocalLibrary().items.length, 1);
      fs.renameSync(disk + "-off", disk);
      fs.writeFileSync(path.join(disk, "b.mp3"), "bbbbb");
      await until(function () { return st.getLocalLibrary().items.length === 2; }, "voltou");
      assert.equal(w.isLive(disk), true);
    } finally { w.stop(); }
  });
});

test("player: botões Importar existem e usam o item em reprodução; painel vigia as pastas", function () {
  var html = fs.readFileSync(path.join(CAE, "client", "panel", "index.html"), "utf8");
  var app = fs.readFileSync(path.join(CAE, "client", "panel", "app.js"), "utf8");
  ["btn-audio-import", "btn-video-import", "cc-live-alert", "btn-live-show"].forEach(function (id) {
    assert.equal(html.split('id="' + id + '"').length, 2, id);
    assert.ok(app.indexOf('"' + id + '"') !== -1, id);
  });
  assert.ok(/function importPreviewItem\(\)[^}]*importAsset\(state\.previewItem\)/.test(app));
  assert.ok(app.indexOf("FOLDER_WATCH.stop()") !== -1);
});
