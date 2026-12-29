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
var analyzer = require(path.join(CAE, "lib", "audio-analyzer.js"));
var recognizer = require(path.join(CAE, "lib", "sound-recognizer.js"));
var sentiment = require(path.join(CAE, "client", "shared", "sentiment-engine.js"));
var RATE = 11025;

function clickTrack(bpm, seconds) {
  var s = new Float32Array(RATE * seconds);
  var step = 60 / bpm * RATE;
  for (var b = 0; b * step < s.length; b++) {
    var at = Math.round(b * step);
    for (var i = 0; i < 900 && at + i < s.length; i++) s[at + i] = Math.sin(i * 0.12) * Math.exp(-i / 220) * 0.8;
  }
  return s;
}
function tone(hz, seconds, amp) {
  var s = new Float32Array(Math.round(RATE * seconds));
  for (var i = 0; i < s.length; i++) s[i] = Math.sin(2 * Math.PI * hz * i / RATE) * amp;
  return s;
}
function wav(samples) {
  var b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36);
  b.writeUInt32LE(samples.length * 2, 40);
  for (var i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(samples[i] * 32000), 44 + i * 2);
  return b;
}
function readWav(file) {
  var b = fs.readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF") throw new Error("não é áudio");
  var out = new Float32Array((b.length - 44) / 2);
  for (var i = 0; i < out.length; i++) out[i] = b.readInt16LE(44 + i * 2) / 32768;
  return { samples: out, rate: RATE, durationSec: out.length / RATE };
}
async function withLib(files, fn) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-aud-"));
  var data = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-audst-"));
  try {
    Object.keys(files).forEach(function (n) { fs.writeFileSync(path.join(root, n), files[n]); });
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: data });
    st.upsertLocalFolderItems(root, localLib.scanLocalFolder(root).items, 0);
    await fn(st, root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  }
}
function byName(st) {
  var m = {};
  st.getLocalLibrary().items.forEach(function (x) { m[x.fileName] = x; });
  return m;
}
var OFF = { ffmpeg: false, decodeFallback: readWav };

test("medição: acha o ritmo, separa grave de agudo, silêncio e forma da onda", function () {
  [90, 120, 140].forEach(function (bpm) {
    var got = analyzer.analyzeSamples(clickTrack(bpm, 20), RATE, 20).bpm;
    assert.ok(Math.abs(got - bpm) <= 2, bpm + " medido como " + got);
  });
  assert.equal(analyzer.analyzeSamples(tone(100, 3, 0.5), RATE, 3).bpm, 0);
  assert.ok(analyzer.analyzeSamples(tone(100, 2, 0.5), RATE, 2).brightnessHz < 450);
  assert.ok(analyzer.analyzeSamples(tone(3000, 2, 0.5), RATE, 2).brightnessHz > 1500);
  assert.equal(analyzer.analyzeSamples(new Float32Array(RATE), RATE, 1).silent, true);
  var half = new Float32Array(RATE * 2);
  half.set(tone(300, 1, 0.8), 0);
  var a = analyzer.analyzeSamples(half, RATE, 2);
  assert.equal(a.peaks.length, 60);
  assert.ok(a.peaks[10] > 80 && a.peaks[50] < 5, "a onda desenhada é a do arquivo");
});

test("biblioteca: mede, corrige categoria sem IA, marca danificado e não mede de novo", async function () {
  await withLib({ "faixa.wav": wav(tone(200, 3, 0.6)), "quebrado.mp3": Buffer.alloc(500000, 7) }, async function (st) {
    var lib = st.getLocalLibrary();
    lib.items.forEach(function (it) { it.category = "music"; });
    st.saveLocalLibrary(lib);
    var res = await analyzer.analyzeLibrary(st, OFF);
    assert.deepEqual([res.total, res.doneCount, res.failedCount], [2, 2, 1]);
    var m = byName(st);
    assert.equal(m["faixa.wav"].category, "sfx");
    assert.equal(m["quebrado.mp3"].audio.failed, true);
    assert.equal(localLib.toCaeciliaAsset(m["faixa.wav"]).durationSec, 3);
    assert.equal(localLib.toCaeciliaAsset(m["quebrado.mp3"]).peaks, null);
    assert.equal((await analyzer.analyzeLibrary(st, OFF)).total, 0);
  });
});

test("biblioteca: cancelar guarda o que já foi medido; mudança feita durante a medição não se perde", async function () {
  var files = {};
  for (var i = 0; i < 6; i++) files["s" + i + ".wav"] = wav(tone(200 + i, 1, 0.5));
  await withLib(files, async function (st) {
    var abortRef = { aborted: false };
    var id = byName(st)["s5.wav"].id;
    var res = await analyzer.analyzeLibrary(st, Object.assign({
      abortRef: abortRef, concurrency: 1,
      onProgress: function (p) { if (p.done === 1) st.updateLocalItemCategory(id, "ambience"); if (p.done === 3) abortRef.aborted = true; }
    }, OFF));
    assert.equal(res.aborted, true);
    assert.equal(st.getLocalLibrary().items.filter(function (x) { return x.audio; }).length, 3);
    assert.equal(byName(st)["s5.wav"].category, "ambience");
  });
});

test("IA recebe as medidas, e o ritmo medido vence o palpite dela", async function () {
  await withLib({ "(45).wav": wav(clickTrack(120, 20)) }, async function (st, root) {
    await analyzer.analyzeLibrary(st, OFF);
    var sent = "";
    var id = st.getLocalLibrary().items[0].id;
    await localLib.categorizeLocalLibraryWithGemini(st, {
      confirmed: true, apiKey: "test-key", dnsLookup: function (_h, _o, cb) { cb(null, [{ address: "142.250.1.1", family: 4 }]); },
      transport: function (_u, o) {
        sent = String(o.body);
        var t = JSON.stringify({ items: [{ id: id, category: "music", bpm: 77, tags: ["batida"], moods: [], confidence: 0.6 }] });
        return Promise.resolve({ statusCode: 200, headers: {}, body: Buffer.from(JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })) });
      }
    });
    assert.ok(sent.indexOf("durationSec") !== -1 && sent.indexOf("onsetsPerSec") !== -1);
    assert.equal(sent.indexOf("peaks"), -1);
    assert.equal(sent.indexOf(path.basename(root)), -1, "caminho do PC não vai para a API");
    assert.ok(Math.abs(st.getLocalLibrary().items[0].bpm - 120) <= 2);
  });
});

test("busca usa a duração e o grave medidos", async function () {
  await withLib({ "boom a.wav": wav(tone(80, 1, 0.8)), "boom b.wav": wav(tone(3000, 1, 0.8)) }, async function (st) {
    await analyzer.analyzeLibrary(st, OFF);
    var got = localLib.searchLocalLibrary(st.getLocalLibrary().items, sentiment.expandSentimentQuery("boom grave", "ALL"), "ALL", null, 10);
    assert.equal(got[0].title, "boom a");
  });
});

test("ffmpeg instalado: lê o arquivo de verdade", { skip: !analyzer.findFfmpeg() }, async function () {
  await withLib({ "tom.wav": wav(tone(440, 2, 0.5)) }, async function (st) {
    var a = await analyzer.analyzeFile(st.getLocalLibrary().items[0].filePath);
    assert.ok(Math.abs(a.durationSec - 2) < 0.1);
    assert.ok(Math.abs(a.brightnessHz - 440) < 80);
  });
});

// Faz o papel do modelo: responde pelo nome do arquivo
var FAKE = [
  'process.stdout.write(JSON.stringify({ready:true})+"\\n");var b="";',
  'process.stdin.on("data",function(d){b+=d;var i;while((i=b.indexOf("\\n"))>=0){var r=JSON.parse(b.slice(0,i));b=b.slice(i+1);',
  'if(/morre/.test(r.path))process.exit(3);',
  'process.stdout.write(JSON.stringify(/ruim/.test(r.path)?{id:r.id,error:"x"}:{id:r.id,tags:[["Music",0.9],["Door",0.6],["Slam",0.1]]})+"\\n")}});',
  'process.stdin.on("end",function(){process.exit(0)})'
].join("");
function withModel(st) {
  var dir = path.join(st.dataDir, "models", "ced-mini");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "model.onnx"), "x");
  fs.writeFileSync(path.join(dir, "class_labels_indices.csv"), "x");
  return { python: process.execPath, args: ["-e", FAKE] };
}

test("ouvir: sem o modelo avisa o motivo; com ele, arquivo sem nome é achado pelo som", async function () {
  await withLib({ "(45).wav": wav(tone(200, 1, 0.5)), "ruim.wav": wav(tone(300, 1, 0.5)) }, async function (st) {
    assert.equal(recognizer.getStatus(st).ready, false);
    var res = await recognizer.recognizeLibrary(st, withModel(st));
    assert.deepEqual([res.total, res.doneCount, res.failedCount], [2, 2, 1]);
    var it = byName(st)["(45).wav"];
    assert.equal(recognizer.describe(it.sounds), "porta", "Music e palpite fraco ficam de fora");
    var got = localLib.searchLocalLibrary(st.getLocalLibrary().items, sentiment.expandSentimentQuery("porta", "ALL"), "ALL", null, 10);
    assert.deepEqual(got.map(function (x) { return x.title; }), ["(45)"]);
    assert.equal(st.getLocalLibrary().items.filter(recognizer.needsRecognition).length, 0);
  });
});

test("ouvir: se o processo cair, avisa em vez de travar", async function () {
  await withLib({ "morre.wav": wav(tone(200, 1, 0.5)) }, async function (st) {
    await assert.rejects(recognizer.recognizeLibrary(st, withModel(st)), /fechou \(3\)/);
  });
});

test("correção à mão: IA e re-escanear não desfazem", async function () {
  await withLib({ "gongo.wav": wav(tone(200, 1, 0.5)) }, async function (st, root) {
    var id = st.getLocalLibrary().items[0].id;
    assert.equal(st.correctLocalItem(id, { category: "nada" }).ok, false);
    assert.equal(st.correctLocalItem(id, { category: "ambience", tags: ["templo", " templo ", ""], moods: ["sagrado"] }).ok, true);
    st.upsertLocalFolderItems(root, localLib.scanLocalFolder(root).items, 0);
    fs.mkdirSync(st.mcpDir, { recursive: true });
    fs.writeFileSync(path.join(st.mcpDir, "caecilia-local-mcp-response.json"), JSON.stringify({ items: [{ id: id, category: "sfx", tags: ["errado"], moods: ["triste"], confidence: 1 }] }));
    localLib.applyLocalLibraryMcpResponse(st);
    var it = st.getLocalLibrary().items[0];
    assert.deepEqual([it.category, it.tags, it.moods], ["ambience", ["templo"], ["sagrado"]]);
  });
});

test("vídeo marcado como música pela IA continua aparecendo em Vídeos", function () {
  var raw = { id: "v", title: "Risada", fileName: "Risada.mp4", filePath: "C:\\x\\Risada.mp4", mediaKind: "video", category: "music", aiAnalyzed: true, tags: [], moods: [] };
  assert.equal(localLib.searchLocalLibrary([raw], sentiment.expandSentimentQuery("", "video"), "video", null, 5).length, 1);
  assert.equal(localLib.searchLocalLibrary([raw], sentiment.expandSentimentQuery("", "music"), "music", null, 5).length, 0);
});

test("tela: todo id que o painel procura sem proteção existe no HTML", function () {
  var html = fs.readFileSync(path.join(CAE, "client", "panel", "index.html"), "utf8");
  var js = fs.readFileSync(path.join(CAE, "client", "panel", "app.js"), "utf8");
  var missing = {};
  (js.match(/\$\("[a-z0-9-]+"\)\./gi) || []).forEach(function (m) {
    var id = m.slice(3, -3);
    if (html.indexOf('id="' + id + '"') === -1 && js.indexOf('id="' + id) === -1) missing[id] = true;
  });
  delete missing["cc-wave-played"];
  assert.deepEqual(Object.keys(missing), []);
});
