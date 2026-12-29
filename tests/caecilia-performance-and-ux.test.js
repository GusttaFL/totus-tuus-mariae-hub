"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var isHost = require("./helpers/url-host.js");
var fs = require("fs");
var path = require("path");
var os = require("os");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var sentiment = require(path.join(ROOT, "plugins", "caecilia", "client", "shared", "sentiment-engine.js"));
var sec = require(path.join(ROOT, "plugins", "caecilia", "lib", "source-security.js"));
var storeMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "caecilia-store.js"));
var providersMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "media-providers.js"));

test("perf: 200 bilingual + typo + morphological queries complete quickly (< 300ms under parallel load)", function () {
  var queries = [
    ["papel", "texture"], ["engraçada", "music"], ["engraçado", "music"], ["comedia", "music"],
    ["rock", "music"], ["jazz", "music"], ["classica", "music"], ["lofi", "music"],
    ["epico", "music"], ["triste", "music"], ["suspense", "music"], ["sagrado", "music"],
    ["musica de fundo", "music"], ["som de transicao", "sfx"], ["efeito de impacto", "sfx"],
    ["chuva na janela", "ambience"], ["floresta passaros", "ambience"], ["natureza paisagem", "video"],
    ["medieval historico", "historical"], ["borboleta", "image"], ["ampulheta", "icon"],
    ["emocinate sagrdo", "music"], ["whosh medival", "sfx"], ["papeis", "texture"]
  ];
  var t0 = Date.now();
  for (var i = 0; i < 200; i++) {
    var pair = queries[i % queries.length];
    var res = sentiment.expandSentimentQuery(pair[0], pair[1]);
    assert.ok(res && typeof res.searchQuery === "string" && res.searchQuery.length > 0);
  }
  var elapsed = Date.now() - t0;
  assert.ok(elapsed < 300, "Expected 200 expansions under 300ms, got " + elapsed + "ms");
});

test("purity: Música category filters out SFX/foley/roomtone and ranks real Rock / Funny tracks", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-purity-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var hub = providersMod.createMediaHub({
      store: st,
      transport: function (url) {
        if (url.indexOf("incompetech.com/music/royalty-free/pieces.json") !== -1) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify([
              { title: "Rocket Power", genre: "7", feel: "Aggressive", instruments: "Synths", length: "00:02:10", isrc: "INC1", url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Rocket.mp3" },
              { title: "Feral Angel Waltz", genre: "19", feel: "Grooving, Intense", instruments: "Guitars, Drums, Bass", length: "00:03:20", isrc: "INC2", url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Feral.mp3" },
              { title: "Sergio's Magic Dustbin", genre: "22", feel: "Bouncy, Driving, Humorous", instruments: "Tuba, Marimba", length: "00:02:45", isrc: "INC3", url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Sergio.mp3" }
            ])
          };
        }
        if (url.indexOf("api.openverse.org/v1/audio/") !== -1) {
          assert.ok(url.indexOf("category=music") !== -1, "Openverse audio music search must enforce category=music");
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              results: [
                { id: "sfx-1", title: "Rocks Crumbling from room or cave", license: "cc0", url: "https://cdn.freesound.org/rocks.mp3", duration: 6000 },
                { id: "sfx-2", title: "Roomtone of an empty hotel room", license: "cc0", url: "https://cdn.freesound.org/roomtone.mp3", duration: 205000 },
                { id: "mus-1", title: "Rock Guitar Riff", license: "cc0", url: "https://cdn.freesound.org/riff.mp3", duration: 48000 }
              ]
            })
          };
        }
        return { statusCode: 404, headers: {}, body: "{}" };
      }
    });

    var rockRes = await hub.search({ query: "rock", category: "music", providerIds: ["incompetech", "openverse"] });
    var allRock = rockRes.freeNoAttr.concat(rockRes.ccBy);
    assert.ok(allRock.every(function (it) { return it.title.indexOf("Crumbling") === -1 && it.title.indexOf("Roomtone") === -1; }), "SFX/roomtone must be excluded from Música");
    assert.equal(rockRes.ccBy[0].title, "Feral Angel Waltz", "Incompetech genre 19 (Rock) must outrank 'Rocket Power'");

    var funnyRes = await hub.search({ query: "engraçada", category: "music", providerIds: ["incompetech"] });
    assert.equal(funnyRes.ccBy[0].title, "Sergio's Magic Dustbin", "Funny/engraçada must rank Humorous track first");
    assert.ok(funnyRes.sourceCounts.incompetech >= 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("streaming & abort: onPartial fires early before slow provider finishes; stale searches abort cleanly", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-stream-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var slowTimer;
    var hub = providersMod.createMediaHub({
      store: st,
      transport: function (url) {
        if (url.indexOf("api.iconify.design/search") !== -1) {
          return new Promise(function (resolve) {
            setTimeout(function () {
              resolve({
                statusCode: 200,
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ icons: ["mdi:play", "mdi:star"] })
              });
            }, 5);
          });
        }
        if (isHost(url, "openaccess-api.clevelandart.org")) {
          return new Promise(function (resolve) {
            slowTimer = setTimeout(function () {
              resolve({
                statusCode: 200,
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  data: [{ id: 1, title: "Slow Painting", share_license_status: "CC0", images: { web: { url: "https://openaccess-cdn.clevelandart.org/1.jpg" } } }]
                })
              });
            }, 320);
          });
        }
        return { statusCode: 404, headers: {}, body: "{}" };
      }
    });

    var t0 = Date.now();
    var partialAt = -1;
    var partialCount = 0;
    var finalRes = await hub.search({
      query: "play",
      category: "ALL",
      skipLexicon: true,
      providerIds: ["iconify", "cleveland"],
      onPartial: function (snap) {
        if (partialAt === -1) partialAt = Date.now() - t0;
        partialCount = snap.totalVisible;
      }
    });
    assert.ok(partialAt !== -1 && partialAt < 180, "onPartial should fire early, got " + partialAt + "ms");
    assert.ok(partialCount >= 2);
    assert.ok(finalRes.totalVisible >= 3, "Final snapshot must merge fast and slow providers");
    clearTimeout(slowTimer);

    // Abort mid-flight
    var abortRef = { abort: null, aborted: false };
    var pAborted = sec.secureRequest("https://api.openverse.org/v1/audio/?q=piano", {
      providerId: "openverse",
      abortRef: abortRef,
      transport: function () {
        return new Promise(function (resolve) {
          setTimeout(function () { resolve({ statusCode: 200, body: "{}" }); }, 200);
        });
      }
    });
    setTimeout(function () { if (abortRef.abort) abortRef.abort(); }, 15);
    await assert.rejects(pAborted, function (err) { return err && err.code === "TTM_ABORTED"; });

    // Rapid 15 consecutive searches with abortRef
    var lastAbort = null;
    for (var r = 0; r < 15; r++) {
      if (lastAbort && lastAbort.abort) lastAbort.abort();
      lastAbort = { abort: null, aborted: false };
      var sp = hub.search({ query: "play", category: "ALL", skipLexicon: true, providerIds: ["iconify"], abortRef: lastAbort });
      if (r === 14) {
        var lastRes = await sp;
        assert.ok(lastRes && lastRes.totalVisible >= 2 && !lastRes.aborted);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("ui guards: dual audio decks, safe video seek clamping, strict stopAllPreviews, intuitive compass, zero backdrop-filter", function () {
  var html = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "index.html"), "utf8");
  var css = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "panel.css"), "utf8");
  var appJs = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "app.js"), "utf8");

  // Dual audio decks
  assert.ok(html.indexOf('id="cc-audio-el"') !== -1 && html.indexOf('id="cc-audio-el-b"') !== -1);
  assert.ok(html.indexOf('id="cc-audio-quality"') !== -1);
  assert.ok(html.indexOf('id="cc-video-quality"') !== -1);
  assert.ok(html.indexOf('id="cc-results-stage"') !== -1);
  assert.ok(html.indexOf('id="btn-test-all-keys"') !== -1);

  // Intuitive compass labels
  assert.ok(html.indexOf("AGITADO / INTENSO") !== -1);
  assert.ok(html.indexOf("ALEGRE / POSITIVO") !== -1);
  assert.ok(html.indexOf("TRISTE / TENSO") !== -1);
  assert.ok(html.indexOf("CALMO / SUAVE") !== -1);
  assert.ok(html.indexOf("Engraçado") !== -1);

  // CSS rules: no backdrop-filter, no background-image transition, results slide-in exists
  assert.equal(/backdrop-filter/i.test(css), false, "backdrop-filter is forbidden in CEP 12");
  assert.equal(/transition[^;]*background-image/i.test(css), false, "transition on background-image is forbidden");
  assert.ok(css.indexOf("ccResultsSlideIn") !== -1);

  // Strict lifecycle guards in app.js
  assert.ok(appJs.indexOf("function stopAllPreviews()") !== -1);
  assert.ok(appJs.indexOf("function getVideoSafeSeekMax(") !== -1);
  assert.ok(appJs.indexOf("function crossfadeToFullDeck(") !== -1);
  assert.ok(appJs.indexOf("state.tab !== \"explore\"") !== -1);
  assert.ok(appJs.indexOf("prewarmIncompetech") !== -1);
  assert.ok(appJs.indexOf("verifyApiKey") !== -1);
});

test("relevance: Wikimedia filters .tif/.pdf/duplicates, demotes vinyl scans, and ALL interleaves sources", async function () {
  var wm = providersMod.normalizeByProvider("wikimedia", {
    query: {
      pages: {
        "1": { pageid: 1, title: "File:Epic_Banner.webp", imageinfo: [{ url: "https://upload.wikimedia.org/epic.webp", thumburl: "https://upload.wikimedia.org/epic_t.webp", mime: "image/webp", extmetadata: { LicenseShortName: { value: "CC0" } } }] },
        "2": { pageid: 2, title: "File:Epic_Banner.tif", imageinfo: [{ url: "https://upload.wikimedia.org/epic.tif", mime: "image/tiff", extmetadata: { LicenseShortName: { value: "CC0" } } }] },
        "3": { pageid: 3, title: "File:Epic_Banner.jpg", imageinfo: [{ url: "https://upload.wikimedia.org/epic.jpg", thumburl: "https://upload.wikimedia.org/epic_j.jpg", mime: "image/jpeg", extmetadata: { LicenseShortName: { value: "CC0" } } }] },
        "4": { pageid: 4, title: "File:Book.pdf", imageinfo: [{ url: "https://upload.wikimedia.org/book.pdf", mime: "application/pdf", extmetadata: { LicenseShortName: { value: "CC0" } } }] }
      }
    }
  }, "ALL");
  assert.equal(wm.length, 1, "Must filter .tif/.pdf and deduplicate matching stem");
  assert.equal(wm[0].title, "Epic Banner");

  var exp = sentiment.expandSentimentQuery("epic", "ALL");
  var cleanTitleScore = sentiment.scoreAsset({ title: "Epic Orchestra", sourceId: "incompetech", tags: ["epic"] }, exp, null, { category: "ALL" });
  var noisyVinylScore = sentiment.scoreAsset({ title: "God Gave Rock and Roll to You single side-A yellow 1970s Epic logo.webp", sourceId: "wikimedia", tags: ["image"] }, exp, null, { category: "ALL" });
  assert.ok(cleanTitleScore > noisyVinylScore + 20, "Clean Epic title must strongly outrank noisy vinyl scan filename");

  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-div-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var hub = providersMod.createMediaHub({
      store: st,
      transport: function (url) {
        if (url.indexOf("api.iconify.design/search") !== -1) {
          return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ icons: ["mdi:epic1", "mdi:epic2", "mdi:epic3", "mdi:epic4"] }) };
        }
        if (isHost(url, "openaccess-api.clevelandart.org")) {
          return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ data: [{ id: 10, title: "Epic Battle", share_license_status: "CC0", images: { web: { url: "https://openaccess-cdn.clevelandart.org/10.jpg" } } }] }) };
        }
        return { statusCode: 404, headers: {}, body: "{}" };
      }
    });
    var res = await hub.search({ query: "epic", category: "ALL", skipLexicon: true, providerIds: ["iconify", "cleveland"] });
    var topSources = res.freeNoAttr.slice(0, 4).map(function (x) { return x.sourceId; });
    assert.ok(topSources.indexOf("cleveland") !== -1, "ALL diversity must bring Cleveland into top 4 alongside Iconify");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
