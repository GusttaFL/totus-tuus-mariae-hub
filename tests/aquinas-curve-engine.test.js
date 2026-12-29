"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var curveEngine = require(path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js"));
var aquinasStoreMod = require(path.join(ROOT, "plugins", "aquinas", "lib", "aquinas-store.js"));

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix || "ttm-aquinas-"));
}

test("All built-in curve presets validate and respect exact endpoints (0 -> 0, 1 -> 1)", function () {
  assert.ok(curveEngine.BUILTIN_PRESETS.length >= 18);
  for (var i = 0; i < curveEngine.BUILTIN_PRESETS.length; i++) {
    var preset = curveEngine.BUILTIN_PRESETS[i];
    var checked = curveEngine.validateCurve(preset.curve);
    assert.equal(checked.ok, true, "Preset failed validation: " + preset.id);
    assert.equal(curveEngine.evaluateCurve(checked.value, 0), 0, "Start != 0 for " + preset.id);
    assert.equal(curveEngine.evaluateCurve(checked.value, 1), 1, "End != 1 for " + preset.id);
    // SVG thumbnail path must be well-formed
    var svgPath = curveEngine.buildCurveSvgPath(checked.value, 90, 40, 6);
    assert.ok(svgPath.startsWith("M") && svgPath.includes("L"), "Bad SVG path for " + preset.id);
  }
});

test("validateCurve rejects hostile, malformed, NaN and prototype-pollution payloads", function () {
  assert.equal(curveEngine.validateCurve(null).ok, false);
  assert.equal(curveEngine.validateCurve([]).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "unknown" }).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "bezier", x1: NaN, y1: 0, x2: 1, y2: 1 }).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "bezier", x1: Infinity, y1: 0, x2: 1, y2: 1 }).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "multipoint", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "back", direction: "sideways", overshoot: 1.7 }).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "bounce", direction: "out", bounces: NaN }).ok, false);
  assert.equal(curveEngine.validateCurve({ type: "elastic", direction: "out", period: Infinity }).ok, false);

  var protoObj = JSON.parse('{"type":"linear","__proto__":{"polluted":true}}');
  assert.equal(curveEngine.validateCurve(protoObj).ok, false);

  // Overshoot clamping within [-2, 3] and x within [0, 1]
  var clamped = curveEngine.validateCurve({ type: "bezier", x1: -0.5, y1: -99, x2: 2, y2: 99 });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.value.x1, 0);
  assert.equal(clamped.value.x2, 1);
  assert.equal(clamped.value.y1, -2);
  assert.equal(clamped.value.y2, 3);
});

test("Back, Bounce, Elastic curves exhibit expected physical signatures across in/out/inOut", function () {
  var dirs = ["in", "out", "inOut"];
  for (var d = 0; d < dirs.length; d++) {
    var dir = dirs[d];
    var back = { type: "back", direction: dir, overshoot: 1.70158 };
    var bounce = { type: "bounce", direction: dir, bounces: 3, decay: 0.45 };
    var elastic = { type: "elastic", direction: dir, amplitude: 1.0, period: 0.3 };
    var curves = [back, bounce, elastic];
    for (var c = 0; c < curves.length; c++) {
      var samples = curveEngine.sampleCurve(curves[c], 40);
      assert.equal(samples[0].y, 0);
      assert.equal(samples[samples.length - 1].y, 1);
      for (var s = 0; s < samples.length; s++) {
        assert.ok(isFinite(samples[s].y), "Non-finite sample for " + curves[c].type + " " + dir);
      }
    }
  }
  // Back Out must overshoot > 1.0
  var backOutMax = Math.max.apply(null, curveEngine.sampleCurve({ type: "back", direction: "out", overshoot: 2.0 }, 50).map(function (p) { return p.y; }));
  assert.ok(backOutMax > 1.05, "Expected Back Out overshoot > 1.05, got " + backOutMax);
  // Elastic Out must oscillate above 1.0
  var elOutMax = Math.max.apply(null, curveEngine.sampleCurve({ type: "elastic", direction: "out", amplitude: 1.2, period: 0.3 }, 80).map(function (p) { return p.y; }));
  assert.ok(elOutMax > 1.05, "Expected Elastic Out oscillation > 1.05, got " + elOutMax);
});

test("Elastic amplitude < 1.0 smoothly blends with non-oscillating exp ease and stays continuous at 1.0", function () {
  var amps = [0, 0.5, 0.9, 1.0, 1.5, 2.5];
  var dirs = ["out", "in", "inOut"];
  for (var d = 0; d < dirs.length; d++) {
    var dir = dirs[d];
    var samplesByAmp = {};
    for (var ai = 0; ai < amps.length; ai++) {
      var a = amps[ai];
      var v = curveEngine.validateCurve({ type: "elastic", direction: dir, amplitude: a, period: 0.3 });
      assert.equal(v.ok, true);
      assert.equal(v.value.amplitude, a);
      var s = curveEngine.sampleCurve(v.value, 60);
      assert.equal(s[0].y, 0);
      assert.equal(s[s.length - 1].y, 1);
      for (var k = 0; k < s.length; k++) {
        assert.ok(isFinite(s[k].y), "Non-finite elastic sample dir=" + dir + " a=" + a);
      }
      samplesByAmp[a] = s;
    }
    // Distinct curves between a=0, a=0.5, a=0.9, a=1.0
    var diff0_05 = 0;
    var diff05_09 = 0;
    var diff09_10 = 0;
    for (var i = 0; i < samplesByAmp[0].length; i++) {
      diff0_05 += Math.abs(samplesByAmp[0][i].y - samplesByAmp[0.5][i].y);
      diff05_09 += Math.abs(samplesByAmp[0.5][i].y - samplesByAmp[0.9][i].y);
      diff09_10 += Math.abs(samplesByAmp[0.9][i].y - samplesByAmp[1.0][i].y);
    }
    assert.ok(diff0_05 > 0.2, "Expected distinct elastic curves for a=0 vs 0.5 (" + dir + ")");
    assert.ok(diff05_09 > 0.1, "Expected distinct elastic curves for a=0.5 vs 0.9 (" + dir + ")");
    assert.ok(diff09_10 > 0.02, "Expected smooth distinct transition for a=0.9 vs 1.0 (" + dir + ")");
  }
  // Continuity near a=1.0 (0.999 vs 1.001)
  var cBelow = curveEngine.evaluateCurve({ type: "elastic", direction: "out", amplitude: 0.999, period: 0.3 }, 0.18);
  var cAbove = curveEngine.evaluateCurve({ type: "elastic", direction: "out", amplitude: 1.001, period: 0.3 }, 0.18);
  assert.ok(Math.abs(cBelow - cAbove) < 0.01, "Expected continuity at a=1.0: " + cBelow + " vs " + cAbove);
});

test("Speed Graph sampling and bidirectional Bézier handle conversion stay consistent", function () {
  var bez = { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
  var sp = curveEngine.sampleSpeedCurve(bez, 64);
  assert.equal(sp.samples.length, 65);
  assert.ok(sp.maxSpeed > 1.2, "Ease-in-out peak speed should exceed 1.2x");
  var mid = sp.samples[32].speed;
  assert.ok(mid > sp.samples[2].speed, "Mid speed must exceed start speed for ease-in-out");

  var sh = curveEngine.bezierToSpeedHandles(bez.x1, bez.y1, bez.x2, bez.y2);
  var roundtrip = curveEngine.speedHandlesToBezier(sh.outInfluence, sh.outSlope, sh.inInfluence, sh.inSlope);
  assert.ok(Math.abs(roundtrip.x1 - bez.x1) < 0.01);
  assert.ok(Math.abs(roundtrip.y1 - bez.y1) < 0.01);
  assert.ok(Math.abs(roundtrip.x2 - bez.x2) < 0.01);
  assert.ok(Math.abs(roundtrip.y2 - bez.y2) < 0.01);
});

test("bakeSpanKeyframes handles 1frame, 2frames, adaptive, 2D arrays, 23.976/24/30/60fps, and Adjustment Layer 3600s", function () {
  // 60 fps 1-second span
  var span1D = { startSec: 0, endSec: 1, startValue: 100, endValue: 150 };
  var tb60 = Math.round(curveEngine.TICKS_PER_SEC / 60);
  var res1f = curveEngine.bakeSpanKeyframes(span1D, { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }, {
    fps: 60,
    timebaseTicks: tb60,
    density: "1frame"
  });
  assert.equal(res1f.ok, true);
  assert.equal(res1f.keys.length, 61);
  assert.equal(res1f.keys[0].value, 100);
  assert.equal(res1f.keys[res1f.keys.length - 1].value, 150);

  // 2frames stride
  var res2f = curveEngine.bakeSpanKeyframes(span1D, { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }, {
    fps: 60,
    timebaseTicks: tb60,
    density: "2frames"
  });
  assert.equal(res2f.ok, true);
  assert.equal(res2f.keys.length, 31);

  // Adaptive keeps extrema on Bounce Out with fewer keys than 1frame
  var resAdp = curveEngine.bakeSpanKeyframes(span1D, { type: "bounce", direction: "out", bounces: 3, decay: 0.45 }, {
    fps: 60,
    timebaseTicks: tb60,
    density: "adaptive"
  });
  assert.equal(resAdp.ok, true);
  assert.ok(resAdp.keys.length < 61, "Adaptive should emit fewer keys than 1frame, got " + resAdp.keys.length);
  assert.ok(resAdp.keys.length >= 10, "Adaptive must preserve bounce peaks");
  assert.equal(resAdp.keys[0].value, 100);
  assert.equal(resAdp.keys[resAdp.keys.length - 1].value, 150);

  // 2D Position array on Adjustment Layer at 3600s, 23.976 fps
  var tb23976 = 10594584000;
  var res2D = curveEngine.bakeSpanKeyframes(
    { startSec: 3600, endSec: 3601, startValue: [0.5, 0.5], endValue: [0.75, 0.25] },
    { type: "back", direction: "out", overshoot: 1.70158 },
    { fps: 23.976, timebaseTicks: tb23976, density: "1frame" }
  );
  assert.equal(res2D.ok, true);
  assert.ok(res2D.keys[0].timeSec >= 3599.9);
  assert.deepEqual(res2D.keys[0].value, [0.5, 0.5]);
  assert.deepEqual(res2D.keys[res2D.keys.length - 1].value, [0.75, 0.25]);
  assert.ok(res2D.keys.some(function (k) { return k.value[0] > 0.75; }), "2D Back Out should overshoot X > 0.75");

  // Long span triggers maxKeys cap + warning
  var resLong = curveEngine.bakeSpanKeyframes(
    { startSec: 0, endSec: 20, startValue: 0, endValue: 100 },
    { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
    { fps: 60, timebaseTicks: tb60, density: "1frame", maxKeys: 120 }
  );
  assert.equal(resLong.ok, true);
  assert.ok(resLong.keys.length <= 121);
  assert.ok(resLong.warning && resLong.warning.length > 0);

  // Reject invalid/short/mismatched spans
  assert.equal(curveEngine.bakeSpanKeyframes({ startSec: 2, endSec: 1, startValue: 0, endValue: 10 }, { type: "linear" }, { fps: 30 }).ok, false);
  assert.equal(curveEngine.bakeSpanKeyframes({ startSec: 1, endSec: 1.001, startValue: 0, endValue: 10 }, { type: "linear" }, { fps: 30 }).ok, false);
  assert.equal(curveEngine.bakeSpanKeyframes({ startSec: 0, endSec: 1, startValue: [0, 0], endValue: 10 }, { type: "linear" }, { fps: 30 }).ok, false);
  assert.equal(curveEngine.bakeSpanKeyframes({ startSec: 0, endSec: 1, startValue: [0, 0], endValue: [1, 1, 1] }, { type: "linear" }, { fps: 30 }).ok, false);
});

test("aquinas-store validates config/presets, recovers corrupt JSON, prunes spans, and builds valid HUB Bus payload", function () {
  var tmp = makeTempDir();
  try {
    var store = aquinasStoreMod.createAquinasStore({ core: core, curveEngine: curveEngine, baseDir: tmp });

    // Config validation
    assert.equal(store.saveConfig({ density: "invalid" }).ok, false);
    assert.equal(store.saveConfig({ maxKeysPerSpan: 5 }).ok, false);
    assert.equal(store.saveConfig({ density: "adaptive", maxKeysPerSpan: 300 }).ok, true);
    assert.equal(store.getConfig().density, "adaptive");

    // Corrupt JSON recovery
    var cfgFile = path.join(store.dataDir, "aquinas-config.json");
    fs.writeFileSync(cfgFile, "{broken json", "utf8");
    var recovered = store.getConfig();
    assert.equal(recovered.density, "1frame");

    // Custom preset save, block overwrite of built-in, export/import atomic validation
    assert.equal(store.saveCustomPreset({ id: "linear", name: "Hack", curve: { type: "linear" } }).ok, false);
    var saved = store.saveCustomPreset({
      name: "Zoom Sacro",
      category: "Meus Presets",
      curve: { type: "bezier", x1: 0.12, y1: 1.2, x2: 0.25, y2: 1 },
      favorite: true
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.preset.favorite, true);

    // Import bundle rejects if even one preset is invalid (atomic)
    var beforeCount = store.listPresets().length;
    var badBundle = {
      custom: [
        { id: "valid-one", name: "Valid", curve: { type: "linear" } },
        { id: "bad-one", name: "Bad", curve: { type: "bezier", x1: NaN, y1: 0, x2: 1, y2: 1 } }
      ]
    };
    assert.equal(store.importPresetsBundle(badBundle, "merge").ok, false);
    assert.equal(store.listPresets().length, beforeCount);

    // HUB Bus payload integrates cleanly with core.createHubBus()
    var bus = core.createHubBus();
    var payload = store.buildHubBusPayload();
    var registered = bus.registerCommands(payload);
    assert.equal(registered.pluginId, "com.totustuusmariae.aquinas");
    var cmds = bus.listExternalCommands();
    assert.ok(cmds.some(function (c) { return c.id === "com.totustuusmariae.aquinas:open-panel"; }));
    assert.ok(cmds.some(function (c) { return c.id === "com.totustuusmariae.aquinas:unbake-linear"; }));
    assert.ok(cmds.some(function (c) { return c.name === "Aquinas: Zoom Sacro"; }));

    // Span LRU pruning (> 500 capped at 500)
    for (var i = 0; i < 508; i++) {
      store.recordBakedSpan({
        clipUid: "clip-" + i,
        compMatchName: "AE.ADBE Motion",
        propDisplayName: "Scale",
        startSec: 0,
        endSec: 1,
        startTicks: "0",
        endTicks: String(curveEngine.TICKS_PER_SEC),
        startValue: 100,
        endValue: 120,
        curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }
      });
    }
    assert.equal(store.getBakedSpanCount(), store.MAX_BAKED_SPANS);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("detectExternalBakedSpanEnd & mergeContiguousSpansForUnbake handle Augustinus/external presets cleanly", function () {
  var fd60 = 1 / 60;
  // Dense 30-key 1-frame baked run (Augustinus/Easify style) + separate trailing keyframe
  var denseKeys = [];
  for (var i = 0; i < 30; i++) {
    denseKeys.push({ timeSec: i * fd60, value: 100 + i });
  }
  denseKeys.push({ timeSec: 2.0, value: 100 });
  assert.equal(curveEngine.detectExternalBakedSpanEnd(denseKeys, 0, fd60), 29);
  assert.equal(curveEngine.detectExternalBakedSpanEnd(denseKeys, 29, fd60), -1);

  // Dense 2-frame baked run (12 keys)
  var twoFrameKeys = [];
  for (var j = 0; j < 12; j++) {
    twoFrameKeys.push({ timeSec: j * fd60 * 2, value: 100 + j * 2 });
  }
  assert.equal(curveEngine.detectExternalBakedSpanEnd(twoFrameKeys, 0, fd60), 11);

  // Sparse 3-key animation MUST NOT be flagged as external bake
  var sparse3 = [
    { timeSec: 0, value: 100 },
    { timeSec: fd60, value: 110 },
    { timeSec: fd60 * 2, value: 120 }
  ];
  assert.equal(curveEngine.detectExternalBakedSpanEnd(sparse3, 0, fd60), -1);

  // Merging contiguous spans collapses multi-span Augustinus presets into 1 span per property
  var merged = curveEngine.mergeContiguousSpansForUnbake([
    { clipUid: "c1", compIndex: 0, propIndex: 0, startSec: 0, endSec: 0.25, startTicks: "0", endTicks: "100", startValue: 100, endValue: 110 },
    { clipUid: "c1", compIndex: 0, propIndex: 0, startSec: 0.25, endSec: 0.6, startTicks: "100", endTicks: "240", startValue: 110, endValue: 125 },
    { clipUid: "c1", compIndex: 0, propIndex: 0, startSec: 1.5, endSec: 2.0, startTicks: "600", endTicks: "800", startValue: 125, endValue: 100 },
    { clipUid: "c1", compIndex: 0, propIndex: 1, startSec: 0, endSec: 0.5, startTicks: "0", endTicks: "200", startValue: 0, endValue: 90 }
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].startSec, 0);
  assert.equal(merged[0].endSec, 0.6);
  assert.equal(merged[0].endValue, 125);
  assert.equal(merged[1].startSec, 1.5);
  assert.equal(merged[2].propIndex, 1);
});
