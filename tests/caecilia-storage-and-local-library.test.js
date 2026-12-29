"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var storeMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "caecilia-store.js"));
var optMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "storage-optimizer.js"));
var localLib = require(path.join(ROOT, "plugins", "caecilia", "lib", "local-library.js"));
var providersMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "media-providers.js"));

function buildId3v23Tag(frames) {
  var bodyParts = [];
  for (var i = 0; i < frames.length; i++) {
    var f = frames[i];
    var textBuf = Buffer.concat([Buffer.from([0x03]), Buffer.from(f.value, "utf8")]); // UTF-8
    var hdr = Buffer.alloc(10);
    hdr.write(f.id, 0, 4, "ascii");
    hdr.writeUInt32BE(textBuf.length, 4);
    bodyParts.push(hdr, textBuf);
  }
  var body = Buffer.concat(bodyParts);
  var tagHdr = Buffer.alloc(10);
  tagHdr.write("ID3", 0, 3, "ascii");
  tagHdr[3] = 3; // v2.3
  tagHdr[4] = 0;
  tagHdr[5] = 0;
  var sz = body.length;
  tagHdr[6] = (sz >> 21) & 0x7f;
  tagHdr[7] = (sz >> 14) & 0x7f;
  tagHdr[8] = (sz >> 7) & 0x7f;
  tagHdr[9] = sz & 0x7f;
  return Buffer.concat([tagHdr, body, Buffer.from("\xff\xfb\x90\x00testmp3payload")]);
}

test("storage-optimizer: medium & long cleanup prune stale temps/logs/caches and NEVER delete imported media", function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-opt-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var qDir = path.join(st.cacheDir, ".quarantine");
    var vDir = path.join(st.cacheDir, "verified");
    fs.mkdirSync(qDir, { recursive: true });
    fs.mkdirSync(vDir, { recursive: true });
    fs.mkdirSync(st.mcpDir, { recursive: true });
    fs.mkdirSync(st.logsDir, { recursive: true });

    var now = Date.now();
    var oldDate = new Date(now - 2 * 60 * 60 * 1000); // 2h ago
    var veryOldDate = new Date(now - 16 * 24 * 60 * 60 * 1000); // 16d ago

    // Quarantine files: old .part must be removed, fresh .part must stay
    var oldPart = path.join(qDir, "old.part");
    var freshPart = path.join(qDir, "fresh.part");
    fs.writeFileSync(oldPart, Buffer.alloc(1024, 1));
    fs.utimesSync(oldPart, oldDate, oldDate);
    fs.writeFileSync(freshPart, Buffer.alloc(512, 2));

    // Imported verified media (even if 16 days old!) MUST NEVER be deleted
    var imported = path.join(vDir, "my-song-deadbeef.mp3");
    fs.writeFileSync(imported, Buffer.alloc(4096, 3));
    fs.utimesSync(imported, veryOldDate, veryOldDate);

    // MCP temp frames: old >24h removed, fresh kept
    var oldFrame = path.join(st.mcpDir, "frame-1.png");
    var freshFrame = path.join(st.mcpDir, "frame-2.png");
    fs.writeFileSync(oldFrame, Buffer.alloc(2048, 4));
    fs.utimesSync(oldFrame, veryOldDate, veryOldDate);
    fs.writeFileSync(freshFrame, Buffer.alloc(2048, 5));

    // Oversized log (>512 KB) rotated to ~256 KB
    var bigLog = path.join(st.logsDir, "caecilia.log");
    fs.writeFileSync(bigLog, ("2026-12-26 [INFO] log line payload\n").repeat(20000), "utf8");
    var logSizeBefore = fs.statSync(bigLog).size;
    assert.ok(logSizeBefore > 512 * 1024);

    // Corrupt backup (>14d removed)
    var oldBak = path.join(st.dataDir, "config.corrupt-123.bak");
    fs.writeFileSync(oldBak, "{}");
    fs.utimesSync(oldBak, veryOldDate, veryOldDate);

    // Expired search-cache and lexicon-cache entries
    fs.writeFileSync(path.join(st.dataDir, "search-cache.json"), JSON.stringify({
      entries: {
        expired: { expiresAt: now - 1000, data: [1] },
        alive: { expiresAt: now + 600000, data: [2] }
      }
    }), "utf8");
    fs.writeFileSync(path.join(st.dataDir, "lexicon-cache.json"), JSON.stringify({
      entries: {
        oldword: { expiresAt: now - 1000, data: { en: "old" } },
        goodword: { expiresAt: now + 600000, data: { en: "good" } }
      }
    }), "utf8");

    // Local library entry pointing to missing file must be pruned in long cleanup
    st.saveLocalLibrary({
      folders: [],
      items: [
        { id: "missing-1", filePath: path.join(tmp, "nope.mp3"), title: "Ghost" },
        { id: "alive-1", filePath: imported, title: "Alive" }
      ]
    });

    var res = optMod.runStorageOptimization(st, { tier: "all", now: now });
    assert.equal(res.ok, true);
    assert.equal(fs.existsSync(oldPart), false, "old .part must be removed");
    assert.equal(fs.existsSync(freshPart), true, "fresh .part must be preserved");
    assert.equal(fs.existsSync(oldFrame), false, "old MCP frame must be removed");
    assert.equal(fs.existsSync(freshFrame), true, "fresh MCP frame must be preserved");
    assert.equal(fs.existsSync(oldBak), false, "old corrupt backup must be removed");
    assert.equal(fs.existsSync(imported), true, "imported media MUST NEVER be auto-deleted");
    assert.ok(fs.statSync(bigLog).size < logSizeBefore, "oversized log must be rotated");
    assert.equal(res.rotatedLogs, 1);
    assert.equal(st.getLocalLibrary().items.length, 1, "missing local library file must be pruned");
    assert.equal(st.getLocalLibrary().items[0].id, "alive-1");

    var rep = optMod.getStorageReport(st);
    assert.equal(rep.importedCount, 1);
    assert.ok(rep.importedBytes === 4096);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("local-library: recursive scan filters unsupported formats with warning, reads ID3v2, categorizes, and applies MCP AI tags", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-loclib-"));
  var storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-locstore-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: storeDir });

    // Mirror user's real folder layout
    fs.mkdirSync(path.join(tmp, "Musicas"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "Sound Effects"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "BROLLS"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "Emoji"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "LUTs - VISUAIS"), { recursive: true });

    var mp3Buf = buildId3v23Tag([
      { id: "TIT2", value: "Happy Comedy Theme" },
      { id: "TPE1", value: "Studio Artist" },
      { id: "TCON", value: "Comedy" },
      { id: "TBPM", value: "126" }
    ]);
    fs.writeFileSync(path.join(tmp, "Musicas", "track1.mp3"), mp3Buf);
    fs.writeFileSync(path.join(tmp, "Sound Effects", "whoosh_fast.wav"), Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt "));
    fs.writeFileSync(path.join(tmp, "BROLLS", "anime_zoom.mp4"), Buffer.from("\x00\x00\x00\x18ftypmp42"));
    fs.writeFileSync(path.join(tmp, "Emoji", "fire.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    // Unsupported files that MUST be discarded & warned
    fs.writeFileSync(path.join(tmp, "LUTs - VISUAIS", "teal_orange.cube"), "TITLE test");
    fs.writeFileSync(path.join(tmp, "LUTs - VISUAIS", "cinematic.cube"), "TITLE test2");
    fs.writeFileSync(path.join(tmp, "projeto.prproj"), "<PremiereData/>");
    fs.writeFileSync(path.join(tmp, "notas.txt"), "hello");

    // Hostile path rejected
    assert.equal(localLib.scanLocalFolder("\\\\evil\\share").ok, false);

    var scan = localLib.scanLocalFolder(tmp);
    assert.equal(scan.ok, true);
    assert.equal(scan.acceptedCount, 4);
    assert.equal(scan.discardedCount, 4);
    assert.equal(scan.discardedByExt[".cube"], 2);
    assert.equal(scan.discardedByExt[".prproj"], 1);
    assert.equal(scan.discardedByExt[".txt"], 1);

    var musicItem = scan.items.find(function (x) { return x.fileName === "track1.mp3"; });
    assert.ok(musicItem);
    assert.equal(musicItem.category, "music");
    assert.equal(musicItem.title, "Happy Comedy Theme");
    assert.equal(musicItem.author, "Studio Artist");
    assert.equal(musicItem.bpm, 126);
    assert.equal(scan.items.find(function (x) { return x.fileName === "whoosh_fast.wav"; }).category, "sfx");
    assert.equal(scan.items.find(function (x) { return x.fileName === "anime_zoom.mp4"; }).category, "video");
    assert.equal(scan.items.find(function (x) { return x.fileName === "fire.svg"; }).category, "icon");

    st.upsertLocalFolderItems(tmp, scan.items, scan.discardedCount);

    // MCP local analysis roundtrip
    var pack = localLib.createLocalLibraryMcpPack(st, scan.items);
    assert.equal(pack.ok, true);
    assert.ok(fs.existsSync(pack.requestPath));
    fs.writeFileSync(pack.responsePath, JSON.stringify({
      items: [{
        id: musicItem.id,
        category: "music",
        bpm: 128,
        moods: ["engraçado", "funny"],
        tags: ["comedia", "quirky", "vlog"],
        compass: { x: 0.85, y: 0.6 },
        summaryPtBr: "Trilha animada para momentos de humor."
      }]
    }), "utf8");
    var applied = localLib.applyLocalLibraryMcpResponse(st);
    assert.equal(applied.ok, true);
    assert.equal(applied.updatedCount, 1);

    // Unified search finds AI-tagged local track AND supports localOnly filter
    var hub = providersMod.createMediaHub({ store: st });
    var resLocalOnly = await hub.search({ query: "engraçada", category: "music", localOnly: true, skipLexicon: true });
    assert.equal(resLocalOnly.totalVisible, 1);
    assert.equal(resLocalOnly.sourceCounts.local_pc, 1);
    assert.equal(resLocalOnly.freeNoAttr[0].isLocal, true);
    assert.equal(resLocalOnly.freeNoAttr[0].aiAnalyzed, true);
    assert.equal(resLocalOnly.freeNoAttr[0].title, "Happy Comedy Theme");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

test("ui guards: RAM budget manager, local folder modals, pixabay_music link, and zero backdrop-filter", function () {
  var html = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "index.html"), "utf8");
  var css = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "panel.css"), "utf8");
  var appJs = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "app.js"), "utf8");
  var bgJs = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "bg", "app.js"), "utf8");

  assert.ok(html.indexOf('id="cc-local-folder-modal"') !== -1);
  assert.ok(html.indexOf('id="cc-local-mcp-modal"') !== -1);
  assert.ok(html.indexOf('id="btn-import-folder"') !== -1);
  assert.ok(html.indexOf('data-ext="pixabay_music"') !== -1);
  assert.ok(html.indexOf('data-acc="memory"') !== -1);
  assert.ok(html.indexOf('id="btn-optimize-now"') !== -1);

  assert.ok(appJs.indexOf("AUDIO_RAM_BUDGET_BYTES") !== -1);
  assert.ok(appJs.indexOf("VIDEO_RAM_BUDGET_BYTES") !== -1);
  assert.ok(appJs.indexOf("function sweepShortTermRam(") !== -1);
  assert.ok(appJs.split("https://pixabay.com/music/").length > 1);
  assert.ok(bgJs.indexOf("runStorageOptimization") !== -1);

  assert.equal(/backdrop-filter/i.test(css), false);
  assert.equal(/transition[^;]*background-image/i.test(css), false);
});

test("async scanner & Minhas Importações: yields, reports progress, aborts, manages items safely without deleting disk files", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-async-"));
  var storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-asyncstore-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: storeDir });
    fs.mkdirSync(path.join(tmp, "Musicas"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "SFX"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "Lixo"), { recursive: true });

    var keptFile = path.join(tmp, "Musicas", "theme_a.mp3");
    fs.writeFileSync(keptFile, buildId3v23Tag([{ id: "TIT2", value: "Track A" }]));
    fs.writeFileSync(path.join(tmp, "SFX", "pop_1.wav"), Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt "));
    fs.writeFileSync(path.join(tmp, "Lixo", "bad.cube"), "TITLE x");
    // Hostile UNC path rejected
    var badScan = await localLib.scanLocalFolderAsync("\\\\evil\\share");
    assert.equal(badScan.ok, false);

    // 500-item bulk enrich perf check (skipTypoCorrection)
    var t0 = Date.now();
    for (var k = 0; k < 500; k++) {
      localLib.enrichLocalItemOffline({
        id: "loc-" + k,
        title: "(FREE) 2000s R&B x Bouncy x Ashanti Type Beat THUG LOVE " + k,
        folderGroup: "Musicas",
        author: "Producer",
        category: "music",
        tags: []
      });
    }
    var enrichMs = Date.now() - t0;
    assert.ok(enrichMs < 1200, "Expected 500 enrichLocalItemOffline under 1200ms under parallel load (~350ms standalone), got " + enrichMs + "ms");

    // Progress + completion
    var progEvents = 0;
    var scan = await localLib.scanLocalFolderAsync(tmp, {
      onProgress: function () { progEvents++; }
    });
    assert.equal(scan.ok, true);
    assert.equal(scan.acceptedCount, 2);
    assert.equal(scan.discardedCount, 1);
    assert.ok(progEvents >= 1);

    // Abort immediately
    var abortRes = await localLib.scanLocalFolderAsync(tmp, { abortRef: { aborted: true } });
    assert.equal(abortRes.ok, false);
    assert.equal(abortRes.aborted, true);

    // Upsert folder + single file + MCP status
    st.upsertLocalFolderItems(tmp, scan.items, scan.discardedCount);
    var loosePath = path.join(tmp, "loose_icon.svg");
    fs.writeFileSync(loosePath, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    var idxSingle = localLib.indexLocalFilesList([loosePath, path.join(tmp, "Lixo", "bad.cube")]);
    assert.equal(idxSingle.acceptedCount, 1);
    assert.equal(idxSingle.discardedCount, 1);
    st.upsertSingleLocalItems(idxSingle.items);

    var mst = localLib.getLocalMcpStatus(st);
    assert.equal(mst.totalItems, 3);
    assert.equal(mst.audioCount, 2);
    assert.equal(mst.aiAnalyzedCount, 0);
    assert.equal(mst.hasResponseFile, false);

    // Update single item category + validate invalid category rejected
    var trackItem = st.getLocalLibrary().items.find(function (x) { return x.fileName === "theme_a.mp3"; });
    assert.ok(trackItem);
    assert.equal(st.updateLocalItemCategory(trackItem.id, "invalid_cat").ok, false);
    assert.equal(st.updateLocalItemCategory(trackItem.id, "ambience").ok, true);

    // my_imports category search returns all local items on empty query and respects localSubCategory
    var hub = providersMod.createMediaHub({ store: st });
    var allImp = await hub.search({ query: "", category: "my_imports" });
    assert.equal(allImp.totalVisible, 3);
    var ambImp = await hub.search({ query: "", category: "my_imports", localSubCategory: "ambience" });
    assert.equal(ambImp.totalVisible, 1);
    assert.equal(ambImp.freeNoAttr[0].title, "Track A");

    // removeLocalItem removes ONLY from plugin index — disk file MUST remain intact
    var remRes = st.removeLocalItem(trackItem.id);
    assert.equal(remRes.ok, true);
    assert.equal(remRes.removed, true);
    assert.equal(fs.existsSync(keptFile), true, "Original disk file must NEVER be deleted");
    assert.equal(st.getLocalLibrary().items.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

test("structural guards: single memory accordion, non-blocking folder picker, Minhas Importações UI", function () {
  var html = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "index.html"), "utf8");
  var appJs = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "app.js"), "utf8");
  var jsx = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "host", "PPRO.jsx"), "utf8");

  assert.equal((html.match(/data-acc="memory"/g) || []).length, 1, "Memory accordion must exist exactly ONCE");
  assert.equal((html.match(/id="cc-mem-acc-badge"/g) || []).length, 1, "cc-mem-acc-badge ID must be unique");
  assert.equal((html.match(/id="cc-mem-report"/g) || []).length, 1, "cc-mem-report ID must be unique");
  assert.equal((html.match(/id="btn-optimize-now"/g) || []).length, 1, "btn-optimize-now ID must be unique");
  assert.equal((html.match(/id="cfg-auto-optimize"/g) || []).length, 1, "cfg-auto-optimize ID must be unique");

  assert.ok(html.indexOf('id="cc-my-imports-panel"') !== -1);
  assert.ok(html.indexOf('id="cc-imports-mcp-hero"') !== -1);
  assert.ok(html.indexOf('id="cc-imports-mcp-warn"') !== -1);
  assert.ok(html.indexOf('id="cc-imports-dropzone"') !== -1);
  assert.ok(html.indexOf('id="cc-scan-progress"') !== -1);

  assert.ok(jsx.indexOf("function pickLocalFolder(") !== -1);
  assert.ok(jsx.indexOf("Folder.selectDialog") !== -1);
  assert.equal(/showOpenDialogEx\(\s*false\s*,\s*true/.test(appJs), false, "Blocking showOpenDialogEx(false, true) must not be used");
  assert.ok(appJs.indexOf("function scrollToResultsSmooth(") !== -1);
  assert.ok(appJs.indexOf("fromTyping: true") !== -1);
});

test("MCP batch cap removed (2000), live Super MCP heartbeat detection, and confirmed Gemini batch AI", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-mcp2-"));
  var wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-ws-"));
  var hbDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-hb-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    assert.equal(localLib.MAX_MCP_BATCH, 2000, "MCP batch cap must support full 2000-item library");

    // Populate 450 items (previously truncated to 300!)
    var many = [];
    for (var i = 0; i < 450; i++) {
      many.push({
        id: "loc-" + i,
        folderRoot: tmp,
        filePath: path.join(tmp, "track-" + i + ".mp3"),
        relPath: "Musicas/track-" + i + ".mp3",
        fileName: "track-" + i + ".mp3",
        title: "Track " + i,
        category: i % 10 === 0 ? "sfx" : "music",
        mediaKind: "audio",
        bpm: 0,
        tags: [],
        aiAnalyzed: i < 50
      });
    }
    st.saveLocalLibrary({ folders: [], items: many });

    assert.equal(localLib.filterItemsForAiScope(many, "pending_all").length, 400);
    assert.equal(localLib.filterItemsForAiScope(many, "all").length, 450);

    var packAll = localLib.createLocalLibraryMcpPack(st, many, { scope: "all" });
    assert.equal(packAll.trackCount, 450, "Must export all 450 items without 300 truncation");
    var reqJson = JSON.parse(fs.readFileSync(packAll.requestPath, "utf8"));
    assert.equal(reqJson.tracks.length, 450);

    // Heartbeat detection: missing -> stopped -> running
    var stMissing = localLib.getLocalMcpStatus(st, {
      workspaceDir: path.join(wsDir, "does-not-exist"),
      bridgeTempDir: path.join(hbDir, "does-not-exist")
    });
    assert.equal(stMissing.bridgeConnected, false);
    assert.equal(stMissing.bridgeState, "missing");

    fs.mkdirSync(path.join(wsDir, ".runtime"), { recursive: true });
    fs.writeFileSync(path.join(wsDir, ".runtime", "bridge-config.json"), JSON.stringify({ cepTempDir: hbDir }), "utf8");
    var hbFile = path.join(hbDir, "bridge-heartbeat.json");
    fs.writeFileSync(hbFile, JSON.stringify({ state: "running" }), "utf8");
    var oldDate = new Date(Date.now() - 60000);
    fs.utimesSync(hbFile, oldDate, oldDate);

    var stStopped = localLib.getLocalMcpStatus(st, { workspaceDir: wsDir });
    assert.equal(stStopped.bridgeInstalled, true);
    assert.equal(stStopped.bridgeConnected, false);
    assert.equal(stStopped.bridgeState, "stopped");

    var nowDate = new Date();
    fs.utimesSync(hbFile, nowDate, nowDate);
    var stLive = localLib.getLocalMcpStatus(st, { workspaceDir: wsDir });
    assert.equal(stLive.bridgeConnected, true);
    assert.equal(stLive.bridgeState, "running");

    // Gemini batch categorization requires explicit confirmation + header-only key + multi-batch persistence
    await assert.rejects(
      localLib.categorizeLocalLibraryWithGemini(st, { confirmed: false, apiKey: "test-key" }),
      /Confirmação explícita/
    );

    var batchItems = [];
    for (var b = 0; b < 25; b++) {
      batchItems.push({
        id: "gem-" + b,
        folderRoot: tmp,
        filePath: path.join(tmp, "g-" + b + ".mp3"),
        relPath: "Musicas/g-" + b + ".mp3",
        fileName: "g-" + b + ".mp3",
        title: "Song " + b,
        category: "music",
        mediaKind: "audio",
        bpm: 0,
        tags: [],
        aiAnalyzed: false
      });
    }
    st.saveLocalLibrary({ folders: [], items: batchItems });

    var calls = 0;
    var progCount = 0;
    var fakeTransport = function (url, reqOpts) {
      calls++;
      assert.equal(url.indexOf("test-secret-key"), -1, "API key must NEVER be in URL query string");
      assert.equal(reqOpts.headers["x-goog-api-key"], "test-secret-key");
      var body = JSON.parse(reqOpts.body);
      var text = body.contents[0].parts[0].text;
      var marker = "Itens: ";
      var jsonStart = text.indexOf(marker) + marker.length;
      var sentItems = JSON.parse(text.slice(jsonStart));
      var outItems = sentItems.map(function (it) {
        return { id: it.id, category: "music", bpm: 120, moods: ["alegre"], tags: ["pop"], compass: { x: 0.7, y: 0.5 }, summaryPtBr: "OK" };
      });
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: outItems }) }] } }] })
      };
    };

    var gRes = await localLib.categorizeLocalLibraryWithGemini(st, {
      confirmed: true,
      apiKey: "test-secret-key",
      scope: "pending_all",
      chunkSize: 10,
      transport: fakeTransport,
      onProgress: function () { progCount++; }
    });
    assert.equal(gRes.ok, true);
    assert.equal(calls, 3, "25 items / 10 chunkSize = 3 batches");
    assert.equal(progCount, 3);
    assert.equal(gRes.updatedCount, 25);
    assert.equal(st.getLocalLibrary().items.filter(function (x) { return x.aiAnalyzed; }).length, 25);

    // Structural guards for foreground picker, re-entrancy lock, confirm modal & auto-watch banner
    var ps1 = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "lib", "pick-folder.ps1"), "utf8");
    var html = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "index.html"), "utf8");
    var appJs = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "panel", "app.js"), "utf8");
    assert.ok(ps1.indexOf("TopMost = $true") !== -1);
    assert.ok(ps1.indexOf("OpenFileDialog") !== -1);
    assert.ok(html.indexOf('id="cc-ai-cat-confirm-modal"') !== -1);
    assert.ok(html.indexOf('id="cc-imports-mcp-ready"') !== -1);
    assert.ok(html.indexOf('id="sel-imports-ai-scope"') !== -1);
    assert.ok(appJs.indexOf("folderDialogOpen") !== -1);
    assert.ok(appJs.indexOf("sanitizeChildEnv") !== -1);
    assert.ok(appJs.indexOf("taskkill") !== -1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(hbDir, { recursive: true, force: true });
  }
});
