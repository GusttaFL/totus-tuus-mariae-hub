"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");

var CAE = path.join(__dirname, "..", "plugins", "caecilia", "lib");
var storeMod = require(path.join(CAE, "caecilia-store.js"));
var localLib = require(path.join(CAE, "local-library.js"));
var gemini = require(path.join(CAE, "gemini-model.js"));
var ai = require(path.join(CAE, "ai-advisor.js"));

function ids(opts) {
  var prompt = JSON.parse(opts.body).contents[0].parts[0].text;
  return JSON.parse(prompt.slice(prompt.lastIndexOf("\nItens: ") + 8));
}
function good(it) { return { id: it.id, category: "sfx", moods: ["tenso"], tags: ["tag-" + it.title], compass: { x: 0, y: 0 }, confidence: 0.9, summaryPtBr: "ok" }; }
function reply(text, extraParts) {
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ candidates: [{ content: { parts: (extraParts || []).concat([{ text: text }]) } }] }) };
}
async function run(count, answer) {
  var base = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-broken-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: require(path.join(CAE, "core-bridge")), baseDir: base });
    var items = [];
    for (var i = 0; i < count; i++) items.push({ id: "local_" + i, title: "som" + i, fileName: "som" + i + ".mp3", filePath: "C:\\x\\som" + i + ".mp3", mediaKind: "audio", category: "sfx", tags: [], moods: [] });
    st.saveLocalLibrary({ folders: [], items: items });
    var calls = [];
    var out = { calls: calls };
    try {
      out.res = await localLib.categorizeLocalLibraryWithGemini(st, {
        confirmed: true, scope: "todo", apiKey: "chave-de-teste", retryDelayMs: 1,
        transport: function (a, b) {
          var o = [a, b].filter(function (x) { return x && x.body; })[0];
          calls.push(JSON.parse(o.body));
          return answer(ids(o), calls.length, JSON.parse(o.body));
        }
      });
    } catch (e) { out.err = e; }
    out.items = st.getLocalLibrary().items;
    return out;
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
function assertAllRight(r, count) {
  assert.equal(r.err, undefined);
  assert.equal(r.res.updatedCount, count);
  assert.equal(r.res.missingCount, 0);
  r.items.forEach(function (it) { assert.ok(it.tags.indexOf("tag-" + it.title) !== -1, it.title); });
}

test("um item estragado no meio: os outros entram e só ele é pedido de novo", async function () {
  var r = await run(40, function (list, n) {
    var text = JSON.stringify({ items: list.map(good) });
    return reply(n === 1 ? text.replace('"tag-som20"', '"tag "interna" som20"') : text);
  });
  assertAllRight(r, 40);
  assert.equal(r.calls.length, 2);
  assert.equal(ids({ body: JSON.stringify(r.calls[1]) }).length, 1);
});

test("resposta cortada no fim, em várias partes ou com raciocínio junto", async function () {
  assertAllRight(await run(40, function (list, n) {
    var text = JSON.stringify({ items: list.map(good) });
    return reply(n === 1 ? text.slice(0, Math.floor(text.length * 0.6)) : text);
  }), 40);
  assertAllRight(await run(12, function (list) {
    var text = JSON.stringify({ items: list.map(good) });
    return reply(text.slice(300), [{ thought: true, text: "pensando {" }, { text: "```json\n" + text.slice(0, 300) }]);
  }), 12);
});

test("item esquecido é repetido, e resposta sobre arquivo de fora do lote é ignorada", async function () {
  var r = await run(45, function (list, n) {
    var items = list.map(good);
    if (n === 1) items = items.slice(3).concat([{ id: "local_44", category: "music", tags: ["invasor"] }]);
    return reply(JSON.stringify({ items: items }));
  });
  assertAllRight(r, 45);
  assert.equal(r.items[44].tags.indexOf("invasor"), -1);
});

test("resposta sempre ilegível: para cedo com aviso claro e não marca nada como analisado", async function () {
  var r = await run(200, function () { return reply("desculpe, não consigo"); });
  assert.match(r.err.message, /não dá para ler/);
  assert.equal(/JSON|token/i.test(r.err.message), false);
  assert.ok(r.calls.length <= 14, String(r.calls.length));
  assert.ok(r.items.every(function (it) { return !it.aiAnalyzed; }));
});

test("um lote ruim não derruba os outros e o que faltou é contado", async function () {
  var r = await run(120, function (list) {
    return list.some(function (i) { return i.title === "som45"; }) ? reply("{") : reply(JSON.stringify({ items: list.map(good) }));
  });
  assert.equal(r.err, undefined);
  assert.equal(r.res.updatedCount + r.res.missingCount, 120);
  assert.ok(r.res.missingCount > 0 && r.res.missingCount <= 10);
});

test("modelo que recusa o formato fixo: continua sem ele", async function () {
  var r = await run(50, function (list, n, body) {
    return body.generationConfig.responseSchema ? { statusCode: 400, headers: {}, body: "{}" } : reply(JSON.stringify({ items: list.map(good) }));
  });
  assertAllRight(r, 50);
  assert.equal(r.calls.length, 3);
});

test("5.000 respostas estragadas ao acaso: nunca dá erro nem inventa item", function () {
  var seed = 7;
  var rnd = function (n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  var base = JSON.stringify({ items: [1, 2, 3, 4].map(function (i) { return good({ id: String(i), title: "s" + i }); }) });
  for (var i = 0; i < 5000; i++) {
    var at = rnd(base.length);
    var text = base.slice(0, at) + ["", '"', "{", "}", ",", "\\", "i"][rnd(7)] + base.slice(at + rnd(4));
    var got = gemini.parseItems(text);
    assert.ok(Array.isArray(got) && got.length <= 4);
  }
});

test("IA da Timeline: resposta quebrada vira aviso em português", async function () {
  await assert.rejects(ai.analyzeWithGemini({ optIn: true, apiKey: "chave-de-teste", transport: function () { return reply('{"a": i'); } }), /resposta incompleta/);
});
