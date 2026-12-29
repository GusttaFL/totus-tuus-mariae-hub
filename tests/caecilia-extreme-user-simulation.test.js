"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var isHost = require("./helpers/url-host.js");
var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");

var ROOT = path.resolve(__dirname, "..");
var TICKS_PER_SEC = 254016000000;
var TB_60 = 4233600000;

var core = require(path.join(ROOT, "packages", "core-bridge"));
var sec = require(path.join(ROOT, "plugins", "caecilia", "lib", "source-security.js"));
var storeMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "caecilia-store.js"));
var providersMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "media-providers.js"));
var sentiment = require(path.join(ROOT, "plugins", "caecilia", "client", "shared", "sentiment-engine.js"));
var aiMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "ai-advisor.js"));

function loadCaeciliaHost(appMock, qeMock) {
  var json2 = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "host", "json2.jsx"), "utf8");
  var ppro = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "host", "PPRO.jsx"), "utf8").replace('#include "json2.jsx"', "");
  var sandbox = {
    $: {},
    app: appMock,
    qe: qeMock,
    ProjectItemType: { CLIP: 1, BIN: 2 },
    Time: function Time() {
      this._ticks = "0";
      Object.defineProperty(this, "ticks", {
        get: function () { return this._ticks; },
        set: function (v) { this._ticks = String(v); }
      });
      Object.defineProperty(this, "seconds", {
        get: function () { return Number(this._ticks) / TICKS_PER_SEC; },
        set: function (s) { this._ticks = String(Math.round(Number(s) * TICKS_PER_SEC)); }
      });
    },
    console: console
  };
  vm.createContext(sandbox);
  vm.runInContext(json2, sandbox, { filename: "json2.jsx" });
  vm.runInContext(ppro, sandbox, { filename: "PPRO.jsx" });
  return sandbox.$._TTM_CAECILIA;
}

function makeBin(name) {
  var bin = {
    name: name,
    type: 2,
    children: [],
    createBin: function (childName) {
      var nb = makeBin(childName);
      bin.children.push(nb);
      return nb;
    }
  };
  return bin;
}

function makeHeavy600ClipPremiereMock() {
  var root = makeBin("Root");
  var v1Clips = [];
  for (var i = 0; i < 605; i++) {
    var st = i * 2;
    v1Clips.push({
      name: "shot_" + i + ".mp4",
      start: { ticks: String(st * TICKS_PER_SEC), seconds: st },
      end: { ticks: String((st + 2) * TICKS_PER_SEC), seconds: st + 2 },
      inPoint: { ticks: "0", seconds: 0 },
      outPoint: { ticks: String(2 * TICKS_PER_SEC), seconds: 2 },
      isAdjustmentLayer: function () { return false; }
    });
  }
  // Adjustment Layer starting at inPoint=3600s (Armadilha #7)
  var adjClip = {
    name: "Camada de Ajuste",
    start: { ticks: String(10 * TICKS_PER_SEC), seconds: 10 },
    end: { ticks: String(15 * TICKS_PER_SEC), seconds: 15 },
    inPoint: { ticks: String(3600 * TICKS_PER_SEC), seconds: 3600 },
    outPoint: { ticks: String(3605 * TICKS_PER_SEC), seconds: 3605 },
    projectItem: { getMediaPath: function () { return ""; } },
    isAdjustmentLayer: function () { return false; }
  };

  var a1Clips = [{
    name: "narracao_principal.wav",
    start: { ticks: "0", seconds: 0 },
    end: { ticks: String(120 * TICKS_PER_SEC), seconds: 120 }
  }];

  var trackLog = [];
  var markersLog = [];
  var exportedFrames = [];

  function makeTrack(clipsArr, locked, label) {
    return {
      label: label,
      clips: clipsArr,
      isLocked: function () { return Boolean(locked); },
      overwriteClip: function (item, tObj) {
        var s = tObj.seconds;
        clipsArr.push({
          name: item.name,
          start: { ticks: tObj.ticks, seconds: s },
          end: { ticks: String((s + 5) * TICKS_PER_SEC), seconds: s + 5 },
          inPoint: { ticks: "0", seconds: 0 },
          outPoint: { ticks: String(5 * TICKS_PER_SEC), seconds: 5 }
        });
        trackLog.push({ track: label, item: item.name, atSec: s });
      }
    };
  }

  var vTracks = [makeTrack(v1Clips, false, "V1"), makeTrack([adjClip], true, "V2_LOCKED")];
  var aTracks = [makeTrack(a1Clips, false, "A1")];

  var seq = {
    name: "Doc_Catedral_60fps",
    timebase: String(TB_60),
    end: { ticks: String(1210 * TICKS_PER_SEC), seconds: 1210 },
    videoTracks: vTracks,
    audioTracks: aTracks,
    getPlayerPosition: function () { return { ticks: String(10 * TICKS_PER_SEC), seconds: 10 }; },
    getInPointAsTime: function () { return { ticks: String(4 * TICKS_PER_SEC), seconds: 4 }; },
    getOutPointAsTime: function () { return { ticks: String(24 * TICKS_PER_SEC), seconds: 24 }; },
    getSelection: function () { return [adjClip]; },
    markers: {
      createMarker: function (secPos) {
        var m = { start: { seconds: secPos, ticks: String(secPos * TICKS_PER_SEC) }, name: "", comments: "" };
        markersLog.push(m);
        return m;
      },
      getFirstMarker: function () { return markersLog[0] || null; },
      getNextMarker: function (curr) {
        var idx = markersLog.indexOf(curr);
        return (idx >= 0 && idx + 1 < markersLog.length) ? markersLog[idx + 1] : null;
      }
    }
  };

  var appMock = {
    enableQE: function () {},
    project: {
      name: "CatedralDoc.prproj",
      rootItem: root,
      activeSequence: seq,
      importFiles: function (paths, suppressUi, targetBin) {
        var mp = paths[0];
        var item = {
          name: path.basename(mp),
          type: 1,
          getMediaPath: function () { return mp; }
        };
        targetBin.children.push(item);
        return true;
      }
    }
  };

  var qeMock = {
    project: {
      getActiveSequence: function () {
        return {
          addTracks: function (numV, vAfter, numA, aType, aAfter) {
            if (numV > 0) vTracks.push(makeTrack([], false, "V" + (vTracks.length + 1)));
            if (numA > 0) aTracks.push(makeTrack([], false, "A" + (aTracks.length + 1)));
          },
          exportFramePNG: function (tc, basePath) {
            exportedFrames.push({ tc: tc, basePath: basePath });
          }
        };
      }
    }
  };

  return { appMock: appMock, qeMock: qeMock, vTracks: vTracks, aTracks: aTracks, trackLog: trackLog, markersLog: markersLog, exportedFrames: exportedFrames };
}

test("extreme E2E simulation: 600+ clips, locked tracks, Adjustment Layer 3600s, attack quarantine, AI & credits", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-e2e-"));
  try {
    var mock = makeHeavy600ClipPremiereMock();
    var host = loadCaeciliaHost(mock.appMock, mock.qeMock);

    // 1. Ping & basic state
    var ping = JSON.parse(host.ping());
    assert.equal(ping.ok, true);
    assert.equal(ping.data.fps, 60);
    assert.equal(ping.data.inOut.hasRange, true);

    // 2. Store + Watchdog + MediaHub with 1 attacker provider (archive) and healthy others
    var store = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var wd = sec.createSourceWatchdog({
      store: store,
      transport: function (url) {
        if (isHost(url, "archive.org")) {
          return { statusCode: 302, headers: { location: "https://malware.example.org/evil.zip" }, body: "" };
        }
        if (isHost(url, "openverse.org")) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              results: [
                { id: "ov-1", title: "Sacred Cello Free", creator: "Anon", license: "cc0", duration: 18000, url: "https://cdn.freesound.org/cello.mp3", foreign_landing_url: "https://openverse.org/audio/ov-1" },
                { id: "ov-2", title: "Hopeful Piano BY", creator: "Maria Silva", license: "by", license_version: "4.0", duration: 22000, url: "https://cdn.freesound.org/piano.mp3", foreign_landing_url: "https://openverse.org/audio/ov-2" },
                { id: "ov-3", title: "Restricted NC", creator: "X", license: "by-nc", license_version: "4.0", url: "https://cdn.freesound.org/bad.mp3" }
              ]
            })
          };
        }
        return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ results: [], data: [] }) };
      }
    });

    var hub = providersMod.createMediaHub({
      store: store,
      watchdog: wd,
      transport: function (url) {
        if (isHost(url, "archive.org")) {
          return { statusCode: 302, headers: { location: "https://malware.example.org/evil.zip" }, body: "" };
        }
        if (isHost(url, "openverse.org")) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              results: [
                { id: "ov-1", title: "Sacred Cello Free", creator: "Anon", license: "cc0", duration: 18000, url: "https://cdn.freesound.org/cello.mp3", foreign_landing_url: "https://openverse.org/audio/ov-1" },
                { id: "ov-2", title: "Hopeful Piano BY", creator: "Maria Silva", license: "by", license_version: "4.0", duration: 22000, url: "https://cdn.freesound.org/piano.mp3", foreign_landing_url: "https://openverse.org/audio/ov-2" },
                { id: "ov-3", title: "Restricted NC", creator: "X", license: "by-nc", license_version: "4.0", url: "https://cdn.freesound.org/bad.mp3" }
              ]
            })
          };
        }
        return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ results: [], data: [] }) };
      }
    });

    // Search triggers attack on archive.org -> MUST auto-quarantine archive while Openverse STILL delivers clean separated results!
    var sr = await hub.search({ query: "sagrado emocionante", category: "music", licenseMode: "separated_all" });
    assert.equal(wd.isQuarantined("archive"), true, "attacker redirect must auto-quarantine archive");
    assert.equal(sr.freeNoAttr.length, 1);
    assert.equal(sr.ccBy.length, 1);
    assert.equal(sr.freeNoAttr[0].title, "Sacred Cello Free");
    assert.equal(sr.ccBy[0].title, "Hopeful Piano BY");

    // 3. Download verified MP3 & import non-destructively onto NEW audio track (A1 occupied)
    var mp3Buf = Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x20FAKE_AUDIO_BYTES");
    var dl = await sec.downloadToQuarantineAndVerify(sr.ccBy[0].downloadUrl, {
      providerId: sr.ccBy[0].sourceId,
      kind: "audio",
      cacheDir: store.cacheDir,
      filePrefix: "piano",
      transport: function () { return { statusCode: 200, headers: { "content-type": "audio/mpeg" }, body: mp3Buf }; }
    });
    assert.equal(dl.ext, ".mp3");

    var impRes = JSON.parse(host.importAndPlaceMedia(JSON.stringify({
      filePath: dl.path,
      binParts: ["_Caecilia", "music"],
      placeOnTimeline: true,
      isAudio: true,
      isStill: false,
      durationSec: 22,
      addMarker: true,
      markerName: "Crédito CC BY",
      markerComment: sentiment.formatAttribution(sr.ccBy[0])
    })));
    assert.equal(impRes.ok, true);
    assert.equal(impRes.data.placed, true);
    assert.equal(impRes.data.createdTrack, true, "A1 is occupied so MUST create A2 without overwriting!");
    assert.equal(impRes.data.trackLabel, "A2");
    assert.equal(impRes.data.markerAdded, true);
    assert.equal(mock.markersLog.length, 1);

    // 4. Import historical image onto NEW video track (V1 occupied at 10s AND V2 locked!)
    var pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    var pngPath = path.join(tmp, "met-art.png");
    fs.writeFileSync(pngPath, pngBuf);
    var impImg = JSON.parse(host.importAndPlaceMedia(JSON.stringify({
      filePath: pngPath,
      displayName: "Mapa Antigo do Brasil (1680)",
      binParts: ["_Caecilia", "historical"],
      placeOnTimeline: true,
      isAudio: false,
      isStill: true,
      durationSec: 5
    })));
    assert.equal(impImg.ok, true);
    assert.equal(impImg.data.createdTrack, true, "V1 busy + V2 locked MUST create V3!");
    assert.equal(impImg.data.trackLabel, "V3");
    assert.equal(impImg.data.itemName, "Mapa Antigo do Brasil (1680)", "Premiere Project item must display friendly Caecilia title");

    // 5. Inspect timeline for AI (verifies Adjustment Layer inPoint=3600s reports 5s duration, NOT 3605s!)
    var aiTl = JSON.parse(host.inspectTimelineForAI(JSON.stringify({ scope: "inout" })));
    assert.equal(aiTl.ok, true);
    assert.equal(aiTl.data.selectedClips[0].isAdjustmentLayer, true);
    assert.equal(aiTl.data.selectedClips[0].durationSec, 5);
    assert.equal(aiTl.data.hasAudioTrackContent, true);
    var localAi = aiMod.analyzeLocal(aiTl.data, "Uma história sagrada e comovente de esperança.");
    assert.equal(localAi.avoidVocals, true);

    // 6. Frame capture for MCP/Gemini MUST pass extensionless basePath (Armadilha #9)
    var cap = JSON.parse(host.captureReviewFrames(JSON.stringify({ outputDir: tmp, startSec: 4, endSec: 24, count: 3 })));
    assert.equal(cap.ok, true);
    assert.equal(cap.data.count, 3);
    for (var f = 0; f < mock.exportedFrames.length; f++) {
      assert.equal(/\.png$/i.test(mock.exportedFrames[f].basePath), false, "exportFramePNG basePath must NOT end with .png");
    }

    // 7. Project Credits Compiler
    store.recordProjectCredit("catedraldoc", sr.freeNoAttr[0]);
    store.recordProjectCredit("catedraldoc", sr.ccBy[0]);
    var compiled = sentiment.compileProjectCredits(store.getProjectCredits("catedraldoc"));
    assert.equal(compiled.freeCount, 1);
    assert.equal(compiled.ccByCount, 1);
    assert.ok(compiled.youtubeBlock.indexOf("Hopeful Piano BY") !== -1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("extreme edge cases: no project open, empty sequence, null payload, and malicious path sanitization", function () {
  var emptyHost = loadCaeciliaHost({ project: null }, null);
  assert.equal(JSON.parse(emptyHost.ping()).data.hasProject, false);
  assert.equal(JSON.parse(emptyHost.importAndPlaceMedia('{"filePath":"C:/a.mp3"}')).ok, false);
  assert.equal(JSON.parse(emptyHost.inspectTimelineForAI("{}")).ok, false);
  assert.equal(JSON.parse(emptyHost.captureReviewFrames('{"outputDir":"C:/tmp"}')).ok, false);

  // Verify Saint Cecilia sacred art exists in all 3 themes and focal position is head-focused
  var themeEngine = require(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"));
  ["christ-is-king", "christ-is-king-aurum", "gothic-relic"].forEach(function (t) {
    var artPath = path.join(ROOT, "packages", "theme-engine", "themes", t, "assets", "art-caecilia.jpg");
    assert.ok(fs.existsSync(artPath), "missing art-caecilia.jpg in " + t);
  });
  var pos = themeEngine.getArtFocalPosition("assets/art-caecilia.jpg");
  assert.ok(pos.indexOf("right ") === 0 && parseInt(pos.split(" ")[1], 10) <= 36);

  // Verify bg/app.js delays requestOpenExtension to prevent CEP High-DPI blank window after Augustinus overlay hides
  var bgCode = fs.readFileSync(path.join(ROOT, "plugins", "caecilia", "client", "bg", "app.js"), "utf8");
  assert.ok(bgCode.indexOf("setTimeout") !== -1 && bgCode.indexOf("320") !== -1);
});
