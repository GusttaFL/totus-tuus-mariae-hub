"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var TICKS_PER_SEC = 254016000000;
var TB_60 = 4233600000; // exact 60 fps timebase

var core = require(path.join(ROOT, "packages", "core-bridge"));
var hubManager = require(path.join(ROOT, "hub", "hub-manager.js"));
var curveEngine = require(path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js"));

function makeMockTime(secOrTicks) {
  return {
    _ticks: "0",
    get ticks() { return this._ticks; },
    set ticks(v) { this._ticks = String(v); },
    get seconds() { return Number(this._ticks) / TICKS_PER_SEC; },
    set seconds(s) { this._ticks = String(Math.round(Number(s) * TICKS_PER_SEC)); }
  };
}

function makeMockParam(displayName, initialKeys) {
  var updateUILog = [];
  var interpCalls = [];
  var tv = initialKeys.length > 0;
  var keys = initialKeys.map(function (k) {
    var t = makeMockTime();
    t.ticks = String(Math.round(k.timeSec * TICKS_PER_SEC / TB_60) * TB_60);
    return { time: t, value: Array.isArray(k.value) ? k.value.slice() : k.value, interp: 0 };
  });

  function keySec(t) {
    if (typeof t === "number") return t;
    if (t && t.ticks !== undefined) return Number(t.ticks) / TICKS_PER_SEC;
    return Number(t.seconds || 0);
  }

  function findIdx(t) {
    var target = keySec(t);
    for (var i = 0; i < keys.length; i++) {
      if (Math.abs(keys[i].time.seconds - target) < 0.002) return i;
    }
    return -1;
  }

  return {
    displayName: displayName,
    _keys: keys,
    _updateUILog: updateUILog,
    _interpCalls: interpCalls,
    isTimeVarying: function () { return tv; },
    setTimeVarying: function (flag) { tv = Boolean(flag); },
    getKeys: function () {
      return keys.map(function (k) {
        var t = makeMockTime();
        t.ticks = k.time.ticks;
        return t;
      });
    },
    getValueAtKey: function (t) {
      var idx = findIdx(t);
      if (idx === -1) throw new Error("Key not found");
      var v = keys[idx].value;
      return Array.isArray(v) ? v.slice() : v;
    },
    addKey: function (t) {
      var idx = findIdx(t);
      if (idx === -1) {
        var nt = makeMockTime();
        nt.ticks = String(Math.round(keySec(t) * TICKS_PER_SEC / TB_60) * TB_60);
        keys.push({ time: nt, value: 0, interp: 0 });
        keys.sort(function (a, b) { return a.time.seconds - b.time.seconds; });
      }
    },
    setValueAtKey: function (t, val, updateUI) {
      updateUILog.push(Boolean(updateUI));
      var idx = findIdx(t);
      if (idx === -1) throw new Error("Missing key for setValueAtKey");
      keys[idx].value = Array.isArray(val) ? val.slice() : val;
    },
    removeKey: function (t) {
      var idx = findIdx(t);
      if (idx !== -1) keys.splice(idx, 1);
    },
    removeKeyRange: function (tStart, tEnd, updateUI) {
      var s = keySec(tStart);
      var e = keySec(tEnd);
      for (var i = keys.length - 1; i >= 0; i--) {
        if (keys[i].time.seconds >= s && keys[i].time.seconds <= e) {
          keys.splice(i, 1);
        }
      }
      updateUILog.push(Boolean(updateUI));
    },
    setInterpolationTypeAtKey: function (t, interpType, updateUI) {
      interpCalls.push({ sec: keySec(t), type: interpType, updateUI: Boolean(updateUI) });
      var idx = findIdx(t);
      if (idx !== -1) keys[idx].interp = interpType;
    }
  };
}

function createHostSandbox() {
  var scaleParam = makeMockParam("Escala", [
    { timeSec: 0, value: 100 },
    { timeSec: 1, value: 150 }
  ]);
  var posParam = makeMockParam("Posição", [
    { timeSec: 3600, value: [0.5, 0.5] },
    { timeSec: 3601, value: [0.8, 0.2] }
  ]);
  var timeRemapParam = makeMockParam("Speed", [
    { timeSec: 0, value: 100 },
    { timeSec: 1, value: 200 }
  ]);

  var clip1 = {
    nodeId: "node-clip-1",
    name: "Cena Principal.mp4",
    mediaType: "Video",
    inPoint: { seconds: 0, ticks: "0" },
    outPoint: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    start: { seconds: 10, ticks: String(10 * TICKS_PER_SEC) },
    end: { seconds: 12, ticks: String(12 * TICKS_PER_SEC) },
    components: [
      { matchName: "AE.ADBE Motion", displayName: "Movimento", properties: [scaleParam] },
      { matchName: "AE.ADBE Time Remapping", displayName: "Remapeamento de tempo", properties: [timeRemapParam] }
    ]
  };
  var adjClip = {
    nodeId: "node-adj-1",
    name: "Camada de ajuste",
    mediaType: "Video",
    isAdjustmentLayer: function () { return true; },
    inPoint: { seconds: 3600, ticks: String(3600 * TICKS_PER_SEC) },
    outPoint: { seconds: 3602, ticks: String(3602 * TICKS_PER_SEC) },
    start: { seconds: 12, ticks: String(12 * TICKS_PER_SEC) },
    end: { seconds: 14, ticks: String(14 * TICKS_PER_SEC) },
    components: [
      { matchName: "AE.ADBE Motion", displayName: "Movimento", properties: [posParam] }
    ]
  };

  var playheadTicks = "0";
  var seq = {
    name: "Seq 60fps",
    timebase: String(TB_60),
    getSelection: function () { return [clip1, adjClip]; },
    getPlayerPosition: function () { return { seconds: Number(playheadTicks) / TICKS_PER_SEC, ticks: playheadTicks }; },
    setPlayerPosition: function (t) { playheadTicks = String(t); },
    videoTracks: [{ clips: [clip1, adjClip] }],
    audioTracks: []
  };

  var json2Code = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "host", "json2.jsx"), "utf8");
  var pproCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "host", "PPRO.jsx"), "utf8")
    .replace(/^\s*#include\s+"json2\.jsx"\s*$/m, "");

  var ctx = {
    $: {},
    app: { project: { name: "Projeto.prproj", activeSequence: seq } },
    Time: function () { return makeMockTime(); },
    Math: Math,
    Number: Number,
    String: String,
    Boolean: Boolean,
    Array: Array,
    Object: Object,
    isFinite: isFinite,
    isNaN: isNaN
  };
  vm.createContext(ctx);
  vm.runInContext(json2Code, ctx);
  vm.runInContext(pproCode, ctx);

  return {
    host: ctx.$._TTM_AQUINAS,
    scaleParam: scaleParam,
    posParam: posParam,
    getPlayheadTicks: function () { return playheadTicks; }
  };
}

test("Aquinas PPRO.jsx E2E: inspect, smart_bake (batched updateUI), smart re-edit, unbake, native_bezier, jumpPlayhead", function () {
  var env = createHostSandbox();
  // Real ES3 ExtendScript quirk: arrays created in host context are vm Array instances.
  // Re-run test verifying both host response and real error visibility.
  var ping = JSON.parse(env.host.ping());
  assert.equal(ping.ok, true);
  assert.equal(ping.data.fps, 60);
  assert.equal(ping.data.selectedCount, 2);

  // 2. inspectSelectedClips skips Time Remapping cleanly and handles PT-BR + 3600s Adjustment Layer
  var insp = JSON.parse(env.host.inspectSelectedClips());
  assert.equal(insp.ok, true);
  assert.equal(insp.data.skippedTimeRemapping, true);
  assert.equal(insp.data.clips.length, 2);
  assert.equal(insp.data.clips[0].properties.length, 1);
  assert.equal(insp.data.clips[0].properties[0].propLabel, "Escala");
  assert.equal(insp.data.clips[1].isAdjustmentLayer, true);
  assert.equal(insp.data.clips[1].properties[0].propLabel, "Posição");
  assert.deepEqual(insp.data.clips[1].properties[0].keys[0].value, [0.5, 0.5]);

  // 3. smart_bake on both clips (1D + 2D) — updateUI=true ONLY on very last write!
  var baked1 = curveEngine.bakeSpanKeyframes(
    { startSec: 0, endSec: 1, startValue: 100, endValue: 150 },
    { type: "bounce", direction: "out", bounces: 3, decay: 0.45 },
    { fps: 60, timebaseTicks: TB_60, density: "1frame" }
  );
  var baked2 = curveEngine.bakeSpanKeyframes(
    { startSec: 3600, endSec: 3601, startValue: [0.5, 0.5], endValue: [0.8, 0.2] },
    { type: "back", direction: "out", overshoot: 1.70158 },
    { fps: 60, timebaseTicks: TB_60, density: "adaptive" }
  );
  assert.equal(baked1.ok, true);
  assert.equal(baked2.ok, true);

  var applyRes = JSON.parse(env.host.applyBakedSpans(JSON.stringify({
    operations: [
      {
        clipUid: "node-clip-1",
        compIndex: 0,
        compMatchName: "AE.ADBE Motion",
        propIndex: 0,
        propDisplayName: "Escala",
        startSec: 0,
        endSec: 1,
        startValue: 100,
        endValue: 150,
        mode: "smart_bake",
        keys: baked1.keys
      },
      {
        clipUid: "node-adj-1",
        compIndex: 0,
        compMatchName: "AE.ADBE Motion",
        propIndex: 0,
        propDisplayName: "Posição",
        startSec: 3600,
        endSec: 3601,
        startValue: [0.5, 0.5],
        endValue: [0.8, 0.2],
        mode: "smart_bake",
        keys: baked2.keys
      }
    ]
  })));
  assert.equal(applyRes.ok, true, "applyBakedSpans failed: " + (applyRes.error || JSON.stringify(applyRes)));
  assert.equal(applyRes.data.appliedSpans, 2);
  assert.equal(env.scaleParam._keys.length, 61);
  // First op must have ZERO updateUI=true calls (neither setValue nor setInterpolationTypeAtKey)
  assert.equal(env.scaleParam._updateUILog.filter(Boolean).length, 0);
  assert.equal(env.scaleParam._interpCalls.filter(function (c) { return c.updateUI; }).length, 0);
  // Second op must flush updateUI=true EXACTLY ONCE on the very final setInterpolationTypeAtKey write
  assert.equal(env.posParam._updateUILog.filter(Boolean).length, 0);
  assert.equal(env.posParam._interpCalls.filter(function (c) { return c.updateUI; }).length, 1);
  assert.equal(env.posParam._interpCalls[env.posParam._interpCalls.length - 1].updateUI, true);

  // 4. Smart Re-edit over previously baked span leaves NO orphan interior keys
  var bakedReedit = curveEngine.bakeSpanKeyframes(
    { startSec: 0, endSec: 1, startValue: 100, endValue: 150 },
    { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
    { fps: 60, timebaseTicks: TB_60, density: "2frames" }
  );
  var reeditRes = JSON.parse(env.host.applyBakedSpans(JSON.stringify({
    operations: [
      {
        clipUid: "node-clip-1",
        compIndex: 0,
        compMatchName: "AE.ADBE Motion",
        propIndex: 0,
        propDisplayName: "Escala",
        startSec: 0,
        endSec: 1,
        startValue: 100,
        endValue: 150,
        mode: "smart_bake",
        keys: bakedReedit.keys
      }
    ]
  })));
  assert.equal(reeditRes.ok, true);
  assert.equal(env.scaleParam._keys.length, 31, "Re-edit must clean previous 61 keys cleanly down to 31");

  // 5. Unbake restores exact 2 clean linear anchor keyframes
  var unbakeRes = JSON.parse(env.host.applyBakedSpans(JSON.stringify({
    operations: [
      {
        clipUid: "node-clip-1",
        compIndex: 0,
        compMatchName: "AE.ADBE Motion",
        propIndex: 0,
        propDisplayName: "Escala",
        startSec: 0,
        endSec: 1,
        startValue: 100,
        endValue: 150,
        mode: "unbake"
      }
    ]
  })));
  assert.equal(unbakeRes.ok, true);
  assert.equal(env.scaleParam._keys.length, 2);
  assert.equal(env.scaleParam._keys[0].value, 100);
  assert.equal(env.scaleParam._keys[1].value, 150);
  assert.equal(env.scaleParam._keys[0].interp, 0);
  assert.equal(env.scaleParam._keys[1].interp, 0);

  // 6. Native Auto-Bézier mode sets interp type 5 on 2 anchors
  var natRes = JSON.parse(env.host.applyBakedSpans(JSON.stringify({
    operations: [
      {
        clipUid: "node-clip-1",
        compIndex: 0,
        compMatchName: "AE.ADBE Motion",
        propIndex: 0,
        propDisplayName: "Escala",
        startSec: 0,
        endSec: 1,
        startValue: 100,
        endValue: 150,
        mode: "native_bezier"
      }
    ]
  })));
  assert.equal(natRes.ok, true);
  assert.equal(env.scaleParam._keys.length, 2);
  assert.equal(env.scaleParam._keys[0].interp, 5);
  assert.equal(env.scaleParam._keys[1].interp, 5);

  // 7. jumpPlayhead aligns ticks
  var jmp = JSON.parse(env.host.jumpPlayhead(JSON.stringify({ timeSec: 10.5 })));
  assert.equal(jmp.ok, true);
  assert.equal(env.getPlayheadTicks(), String(Math.round(10.5 * TICKS_PER_SEC / TB_60) * TB_60));
});

test("Aquinas packaging & hub-manager install: valid SHA-256 succeeds, tampered SHA-256 fails safely", function () {
  // Empacota fora de dist/: rodar os testes não pode trocar o ZIP oficial e invalidar o SHA-256 do catálogo
  var tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-dist-"));
  var officialDist = path.join(ROOT, "dist");
  function distSnapshot() {
    if (!fs.existsSync(officialDist)) return "";
    return fs.readdirSync(officialDist).sort().map(function (n) {
      var st = fs.statSync(path.join(officialDist, n));
      return n + ":" + st.size + ":" + st.mtimeMs;
    }).join("|");
  }
  var distBefore = distSnapshot();
  var pkgRes = cp.spawnSync(process.execPath, [path.join(ROOT, "scripts", "package-plugin.js"), "aquinas"], {
    encoding: "utf8",
    env: Object.assign({}, process.env, { TTM_DIST_DIR: tmpDist })
  });
  assert.equal(pkgRes.status, 0, "package-plugin.js aquinas failed: " + (pkgRes.stderr || pkgRes.stdout));

  assert.equal(distSnapshot(), distBefore, "os testes não podem alterar dist/");
  var entry = JSON.parse(fs.readFileSync(path.join(tmpDist, "catalog-entry-aquinas.json"), "utf8"));
  var zipBuf = fs.readFileSync(path.join(tmpDist, entry.fileName));
  fs.rmSync(tmpDist, { recursive: true, force: true });
  assert.equal(entry.id, "com.totustuusmariae.aquinas");

  var tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-inst-"));
  try {
    // Positive install with valid SHA-256
    var okInstall = hubManager.installFromZipBuffer(entry.id, zipBuf, {
      expectedSha256: entry.sha256,
      extensionsDir: tmpExt
    });
    assert.equal(okInstall.ok, true);
    assert.ok(fs.existsSync(path.join(tmpExt, entry.id, "CSXS", "manifest.xml")));
    assert.ok(fs.existsSync(path.join(tmpExt, entry.id, "client", "shared", "theme-engine", "themes", "christ-is-king", "assets", "art-aquinas.jpg")));

    // Negative install with tampered SHA-256 must throw and leave valid install intact
    var badSha = "0".repeat(64);
    assert.throws(function () {
      hubManager.installFromZipBuffer(entry.id, zipBuf, {
        expectedSha256: badSha,
        extensionsDir: tmpExt
      });
    }, /SHA-256/i);
    assert.ok(fs.existsSync(path.join(tmpExt, entry.id, "hub.manifest.json")));
  } finally {
    fs.rmSync(tmpExt, { recursive: true, force: true });
  }
});
