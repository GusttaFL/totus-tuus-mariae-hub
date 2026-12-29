"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");

var ROOT = path.resolve(__dirname, "..");
var TICKS_PER_SEC = 254016000000;
var TB_60 = 4233600000;

var core = require(path.join(ROOT, "packages", "core-bridge"));
var curveEngine = require(path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js"));
var aquinasStoreMod = require(path.join(ROOT, "plugins", "aquinas", "lib", "aquinas-store.js"));

function makeMockTime() {
  return {
    _ticks: "0",
    get ticks() { return this._ticks; },
    set ticks(v) { this._ticks = String(v); },
    get seconds() { return Number(this._ticks) / TICKS_PER_SEC; },
    set seconds(s) { this._ticks = String(Math.round(Number(s) * TICKS_PER_SEC)); }
  };
}

function makeMockParam(displayName, initialKeys, opts) {
  var o = opts || {};
  var updateUILog = [];
  var tv = initialKeys.length > 0;
  var keys = initialKeys.map(function (k) {
    var t = makeMockTime();
    t.ticks = k.ticks !== undefined ? String(k.ticks) : String(Math.round(k.timeSec * TICKS_PER_SEC / TB_60) * TB_60);
    return { time: t, value: Array.isArray(k.value) ? k.value.slice() : k.value, interp: 0 };
  });

  function keySec(t) {
    if (typeof t === "number") return t;
    if (t && t.ticks !== undefined) return Number(t.ticks) / TICKS_PER_SEC;
    return Number((t && t.seconds) || 0);
  }
  function keyTicks(t) {
    if (t && typeof t === "object" && t.ticks !== undefined) return String(t.ticks);
    return String(Math.round(keySec(t) * TICKS_PER_SEC));
  }
  function findIdx(t) {
    var tk = keyTicks(t);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].time.ticks === tk) return i;
    }
    var target = keySec(t);
    for (var j = 0; j < keys.length; j++) {
      if (Math.abs(keys[j].time.seconds - target) < 0.002) return j;
    }
    return -1;
  }

  return {
    displayName: displayName,
    _keys: keys,
    _updateUILog: updateUILog,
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
      if (o.throwGetValueAtKey) throw new Error("Simulated getValueAtKey error");
      var idx = findIdx(t);
      if (idx === -1) throw new Error("Key not found");
      var v = keys[idx].value;
      return Array.isArray(v) ? v.slice() : v;
    },
    getValueAtTime: function (t) {
      var idx = findIdx(t);
      if (idx === -1) throw new Error("Key not found at time");
      var v = keys[idx].value;
      return Array.isArray(v) ? v.slice() : v;
    },
    addKey: function (t) {
      var idx = findIdx(t);
      if (idx === -1) {
        var nt = makeMockTime();
        nt.ticks = keyTicks(t);
        keys.push({ time: nt, value: 0, interp: 0 });
        keys.sort(function (a, b) { return Number(a.time.ticks) - Number(b.time.ticks); });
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
      if (o.throwRemoveKeyRange) throw new Error("Simulated removeKeyRange error");
      var s = keySec(tStart);
      var e = keySec(tEnd);
      for (var i = keys.length - 1; i >= 0; i--) {
        if (keys[i].time.seconds >= s && keys[i].time.seconds <= e) keys.splice(i, 1);
      }
      updateUILog.push(Boolean(updateUI));
    },
    setInterpolationTypeAtKey: function (t, interpType, updateUI) {
      var idx = findIdx(t);
      if (idx !== -1) keys[idx].interp = interpType;
      updateUILog.push(Boolean(updateUI));
    }
  };
}

function loadHost(seq) {
  var json2Code = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "host", "json2.jsx"), "utf8");
  var pproCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "host", "PPRO.jsx"), "utf8")
    .replace(/^\s*#include\s+"json2\.jsx"\s*$/m, "");
  var ctx = {
    $: {},
    app: { project: { name: "Edicao.prproj", activeSequence: seq } },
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
  return ctx.$._TTM_AQUINAS;
}

test("Sim 1: CEP 12 --mixed-context UMD exports window globals even when module.exports exists", function () {
  var files = [
    { rel: "packages/theme-engine/theme-engine.js", globalName: "TTMThemeEngine" },
    { rel: "packages/core-bridge/search.js", globalName: "TTMSearch" },
    { rel: "plugins/aquinas/client/shared/curve-engine.js", globalName: "AquinasCurveEngine" }
  ];
  for (var i = 0; i < files.length; i++) {
    var f = files[i];
    var code = fs.readFileSync(path.join(ROOT, f.rel), "utf8");
    var win = {};
    var mod = { exports: {} };
    var sandbox = {
      window: win,
      module: mod,
      exports: mod.exports,
      globalThis: win,
      document: undefined,
      Math: Math, Number: Number, String: String, Boolean: Boolean, Array: Array, Object: Object,
      RegExp: RegExp, Date: Date, JSON: JSON, isFinite: isFinite, isNaN: isNaN,
      encodeURIComponent: encodeURIComponent, parseFloat: parseFloat, parseInt: parseInt,
      setTimeout: setTimeout, clearTimeout: clearTimeout
    };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    assert.ok(win[f.globalName] && typeof win[f.globalName] === "object", f.rel + " MUST attach window." + f.globalName + " under mixed-context!");
    assert.ok(mod.exports && typeof mod.exports === "object", f.rel + " MUST still populate module.exports!");
  }
});

test("Sim 2: Real Premiere Samuel-0-base.png sub-frame keyframes + multi-span non-destructive edit", function () {
  // Exact real values inspected from Premiere Pro 2026 via MCP
  var scaleWidth = makeMockParam("Scale Width", [
    { ticks: "914457600000000", value: 100 }, // 3600.0s exact
    { ticks: "914933907731004", value: 120 }  // 3601.8751091703s sub-frame!
  ]);
  var multiSpan = makeMockParam("Escala", [
    { timeSec: 0, value: 100 },
    { timeSec: 1, value: 140 },
    { timeSec: 2, value: 100 }
  ]);
  var clipPng = {
    nodeId: "000f4cbe",
    name: "Samuel-0-base.png",
    mediaType: "Video",
    projectItem: { getMediaPath: function () { return "F:\\assets\\Samuel-0-base.png"; } },
    inPoint: { seconds: 3600, ticks: "914457600000000" },
    outPoint: { seconds: 3601.8833333333, ticks: "914935999000000" },
    start: { seconds: 21.9333333333, ticks: "5571417600000" },
    end: { seconds: 23.8166666667, ticks: "6049814400000" },
    components: [
      { matchName: "AE.ADBE Motion", displayName: "Motion", properties: [scaleWidth] }
    ]
  };
  var clipMulti = {
    nodeId: "000f9999",
    name: "MultiSpan.mp4",
    mediaType: "Video",
    inPoint: { seconds: 0, ticks: "0" },
    outPoint: { seconds: 3, ticks: String(3 * TICKS_PER_SEC) },
    start: { seconds: 30, ticks: String(30 * TICKS_PER_SEC) },
    end: { seconds: 33, ticks: String(33 * TICKS_PER_SEC) },
    components: [
      { matchName: "AE.ADBE Motion", displayName: "Movimento", properties: [multiSpan] }
    ]
  };

  var selected = [clipPng];
  var seq = {
    sequenceID: "seq-main-01",
    name: "Main 60fps",
    timebase: String(TB_60),
    getSelection: function () { return selected; },
    getPlayerPosition: function () { return { seconds: 22, ticks: String(22 * TICKS_PER_SEC) }; },
    videoTracks: [{ clips: [clipPng, clipMulti] }],
    audioTracks: []
  };
  var host = loadHost(seq);

  // Still PNG MUST NOT be misclassified as Adjustment Layer even with inPoint=3600s
  var insp1 = JSON.parse(host.inspectSelectedClips());
  assert.equal(insp1.ok, true);
  assert.equal(insp1.data.clips[0].isAdjustmentLayer, false);
  var k0 = insp1.data.clips[0].properties[0].keys[0];
  var k1 = insp1.data.clips[0].properties[0].keys[1];
  assert.equal(k1.ticks, "914933907731004");

  // Apply Bounce Out preserving exact sub-frame ticks (NO duplicate phantom endpoint!)
  var baked = curveEngine.bakeSpanKeyframes(
    { startSec: k0.timeSec, endSec: k1.timeSec, startTicks: k0.ticks, endTicks: k1.ticks, startValue: k0.value, endValue: k1.value },
    { type: "bounce", direction: "out", bounces: 3, decay: 0.45 },
    { fps: 60, timebaseTicks: TB_60, density: "1frame" }
  );
  assert.equal(baked.ok, true);
  assert.equal(baked.keys[0].ticks, "914457600000000");
  assert.equal(baked.keys[baked.keys.length - 1].ticks, "914933907731004");

  var res = JSON.parse(host.applyBakedSpans(JSON.stringify({
    operations: [{
      clipUid: "000f4cbe",
      compIndex: 0,
      compMatchName: "AE.ADBE Motion",
      propIndex: 0,
      propDisplayName: "Scale Width",
      startSec: k0.timeSec,
      endSec: k1.timeSec,
      startTicks: k0.ticks,
      endTicks: k1.ticks,
      startValue: k0.value,
      endValue: k1.value,
      mode: "smart_bake",
      keys: baked.keys
    }]
  })));
  assert.equal(res.ok, true);
  // Verify exact sub-frame end tick appears ONLY ONCE
  var endTickMatches = scaleWidth._keys.filter(function (k) { return k.time.ticks === "914933907731004"; });
  assert.equal(endTickMatches.length, 1);
  // Last two keys must be at least 0.45 frame apart (no phantom duplicate near anchor)
  var lastKeySec = scaleWidth._keys[scaleWidth._keys.length - 1].time.seconds;
  var prevKeySec = scaleWidth._keys[scaleWidth._keys.length - 2].time.seconds;
  assert.ok((lastKeySec - prevKeySec) >= (1 / 60) * 0.45);

  // Selection digest stability & live change detection
  var d1 = JSON.parse(host.getSelectionDigest()).data.digest;
  var d2 = JSON.parse(host.getSelectionDigest()).data.digest;
  assert.equal(d1, d2, "Unchanged selection must produce identical digest");

  selected = [clipMulti];
  var d3 = JSON.parse(host.getSelectionDigest()).data.digest;
  assert.notEqual(d1, d3, "Switching clip selection MUST change digest");

  // Edit ONLY span 1 (0 -> 1s) of clipMulti; verify span 2 (1 -> 2s) stays untouched!
  var bakedSpan1 = curveEngine.bakeSpanKeyframes(
    { startSec: 0, endSec: 1, startValue: 100, endValue: 140 },
    { type: "bezier", x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
    { fps: 60, timebaseTicks: TB_60, density: "2frames" }
  );
  var rMulti = JSON.parse(host.applyBakedSpans(JSON.stringify({
    operations: [{
      clipUid: "000f9999",
      compIndex: 0,
      compMatchName: "AE.ADBE Motion",
      propIndex: 0,
      propDisplayName: "Escala",
      startSec: 0,
      endSec: 1,
      startValue: 100,
      endValue: 140,
      mode: "smart_bake",
      keys: bakedSpan1.keys
    }]
  })));
  assert.equal(rMulti.ok, true);
  // Span 2 anchor at 2s MUST still exist untouched with value 100, and NO keys between 1.01s and 1.99s
  var interiorSpan2 = multiSpan._keys.filter(function (k) { return k.time.seconds > 1.01 && k.time.seconds < 1.99; });
  assert.equal(interiorSpan2.length, 0);
  var endSpan2 = multiSpan._keys[multiSpan._keys.length - 1];
  assert.ok(Math.abs(endSpan2.time.seconds - 2) < 0.001);
  assert.equal(endSpan2.value, 100);
});

test("Sim 3: Heavy 600-clip 60fps timeline perf benchmark & single-flush batched updateUI", function () {
  var clips = [];
  var params = [];
  var trackScanCount = 0;
  for (var i = 0; i < 600; i++) {
    var p = makeMockParam("Escala", [
      { timeSec: 0, value: 100 },
      { timeSec: 1, value: 130 }
    ]);
    params.push(p);
    clips.push({
      nodeId: "clip-" + i,
      name: "Shot_" + i + ".mp4",
      mediaType: "Video",
      inPoint: { seconds: 0, ticks: "0" },
      outPoint: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
      start: { seconds: i * 2, ticks: String(i * 2 * TICKS_PER_SEC) },
      end: { seconds: (i + 1) * 2, ticks: String((i + 1) * 2 * TICKS_PER_SEC) },
      components: [{ matchName: "AE.ADBE Motion", displayName: "Movimento", properties: [p] }]
    });
  }

  var selClips = [clips[10], clips[150], clips[300], clips[450], clips[599]];
  var trackProxy = {
    get clips() {
      trackScanCount++;
      return clips;
    }
  };
  var seq = {
    sequenceID: "seq-heavy",
    name: "Heavy 600",
    timebase: String(TB_60),
    getSelection: function () { return selClips; },
    getPlayerPosition: function () { return { seconds: 20, ticks: String(20 * TICKS_PER_SEC) }; },
    videoTracks: [trackProxy],
    audioTracks: []
  };
  var host = loadHost(seq);

  var t0 = Date.now();
  for (var r = 0; r < 50; r++) {
    var dg = JSON.parse(host.getSelectionDigest());
    assert.equal(dg.ok, true);
    assert.equal(dg.data.selectedCount, 5);
  }
  var elapsed = Date.now() - t0;
  assert.ok(elapsed < 250, "50 getSelectionDigest calls took too long: " + elapsed + "ms");
  assert.equal(trackScanCount, 0, "getSelectionDigest must NEVER scan 600-clip track arrays!");

  var insp = JSON.parse(host.inspectSelectedClips());
  assert.equal(insp.ok, true);
  assert.equal(trackScanCount, 0, "inspectSelectedClips must use O(1) nodeId without scanning tracks!");

  var ops = selClips.map(function (cl) {
    var b = curveEngine.bakeSpanKeyframes(
      { startSec: 0, endSec: 1, startValue: 100, endValue: 130 },
      { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
      { fps: 60, timebaseTicks: TB_60, density: "1frame" }
    );
    return {
      clipUid: cl.nodeId,
      compIndex: 0,
      compMatchName: "AE.ADBE Motion",
      propIndex: 0,
      propDisplayName: "Escala",
      startSec: 0,
      endSec: 1,
      startValue: 100,
      endValue: 130,
      mode: "smart_bake",
      keys: b.keys
    };
  });
  var batchRes = JSON.parse(host.applyBakedSpans(JSON.stringify({ operations: ops })));
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.data.appliedSpans, 5);
  assert.equal(trackScanCount, 0, "applyBakedSpans on selected clips must NOT scan full track!");

  // Exactly ONE updateUI=true across all 5 selected clips (~305 writes)
  var totalFlushes = 0;
  [10, 150, 300, 450, 599].forEach(function (idx) {
    totalFlushes += params[idx]._updateUILog.filter(Boolean).length;
  });
  assert.equal(totalFlushes, 1, "Expected exactly 1 final updateUI flush across 5-clip batch, got " + totalFlushes);
});

test("Sim 4: Hostile fallback stress tests + Aquinas visual config validation", function () {
  var fallbackParam = makeMockParam("Opacidade", [
    { timeSec: 0, value: 0 },
    { timeSec: 0.5, value: 50 },
    { timeSec: 1, value: 100 }
  ], { throwGetValueAtKey: true, throwRemoveKeyRange: true });
  var blend1 = makeMockParam("Blend Mode", [{ timeSec: 0, value: 18 }, { timeSec: 1, value: 18 }]);
  var blend2 = makeMockParam("Blend Mode", [{ timeSec: 0, value: 0 }, { timeSec: 1, value: 0 }]);

  var clip = {
    nodeId: "fb-1",
    name: "Fallback.mp4",
    mediaType: "Video",
    inPoint: { seconds: 0, ticks: "0" },
    outPoint: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    components: [{ matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: [fallbackParam, blend1, blend2] }]
  };
  var host = loadHost({
    sequenceID: "fb-seq",
    name: "FB",
    timebase: String(TB_60),
    getSelection: function () { return [clip]; },
    getPlayerPosition: function () { return { seconds: 0, ticks: "0" }; },
    videoTracks: [{ clips: [clip] }],
    audioTracks: []
  });

  // getValueAtKey throws -> gracefully falls back to getValueAtTime, and 2nd duplicate Blend Mode is skipped
  var insp = JSON.parse(host.inspectSelectedClips());
  assert.equal(insp.ok, true);
  assert.equal(insp.data.clips[0].properties.length, 2, "Must skip 2nd duplicate Blend Mode on AE.ADBE Opacity");
  assert.equal(insp.data.clips[0].properties[0].keys.length, 3);

  // removeKeyRange throws -> gracefully falls back to removeKey one-by-one
  var unb = JSON.parse(host.applyBakedSpans(JSON.stringify({
    operations: [{
      clipUid: "fb-1",
      compIndex: 0,
      compMatchName: "AE.ADBE Opacity",
      propIndex: 0,
      propDisplayName: "Opacidade",
      startSec: 0,
      endSec: 1,
      startValue: 0,
      endValue: 100,
      mode: "unbake"
    }]
  })));
  assert.equal(unb.ok, true);
  assert.equal(fallbackParam._keys.length, 2);

  // Visual config validation blocks invalid styles and path traversal
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-cfg-"));
  try {
    var store = aquinasStoreMod.createAquinasStore({ core: core, curveEngine: curveEngine, baseDir: tmp });
    assert.equal(store.saveConfig({ ornamentStyle: "invalid" }).ok, false);
    assert.equal(store.saveConfig({ gridStyle: "diagonal" }).ok, false);
    assert.equal(store.saveConfig({ curveThickness: 99 }).ok, false);
    assert.equal(store.saveConfig({ liveSyncMode: "turbo" }).ok, false);
    assert.equal(store.saveConfig({ screenArtGraph: "../../secret.jpg" }).ok, false);
    assert.equal(store.saveConfig({ screenArtGraph: "https://evil.test/x.jpg" }).ok, false);
    var good = store.saveConfig({
      ornamentStyle: "gothic",
      gridStyle: "quarters",
      curveThickness: 3.4,
      curveStyle: "glow",
      liveSyncMode: "eco",
      screenArtGraph: "assets/art-aquinas.jpg"
    });
    assert.equal(good.ok, true);
    assert.equal(store.getConfig().curveStyle, "glow");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Sim 5: Headless panel/app.js full interactive flow (tabs, modes, presets, theme, live sync)", function () {
  var html = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "index.html"), "utf8");
  var appCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "app.js"), "utf8");
  var themeCode = fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"), "utf8");
  var searchCode = fs.readFileSync(path.join(ROOT, "packages", "core-bridge", "search.js"), "utf8");
  var curveCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js"), "utf8");

  var elements = {};
  var tabBtns = [];
  var modeBtns = [];
  var catBtns = [];
  var swatchBtns = [];

  function makeEl(tag, id, attrs) {
    var listeners = {};
    var classes = new Set();
    var el = {
      tagName: tag.toUpperCase(),
      id: id || "",
      attrs: Object.assign({}, attrs || {}),
      value: (attrs && attrs.value) || "",
      checked: Boolean(attrs && attrs.checked),
      textContent: "",
      innerHTML: "",
      className: "",
      style: {
        setProperty: function () {},
        getPropertyValue: function () { return ""; }
      },
      children: [],
      parentNode: null,
      clientWidth: 320,
      width: 440,
      height: 230,
      get classList() {
        return {
          add: function (c) { classes.add(c); },
          remove: function (c) { classes.delete(c); },
          toggle: function (c, force) {
            if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
            else if (force) classes.add(c);
            else classes.delete(c);
          },
          contains: function (c) { return classes.has(c); }
        };
      },
      getAttribute: function (k) { return el.attrs[k] !== undefined ? el.attrs[k] : null; },
      setAttribute: function (k, v) { el.attrs[k] = String(v); },
      addEventListener: function (ev, fn) {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      click: function () {
        (listeners.click || []).forEach(function (fn) { fn({ target: el, stopPropagation: function () {}, preventDefault: function () {} }); });
      },
      dispatch: function (ev, evtObj) {
        (listeners[ev] || []).forEach(function (fn) { fn(evtObj || { target: el, stopPropagation: function () {}, preventDefault: function () {} }); });
      },
      appendChild: function (child) {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild: function () {},
      querySelector: function () { return makeEl("button", ""); },
      querySelectorAll: function () { return []; },
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 440, height: 230 }; },
      getContext: function () {
        return {
          setTransform: function () {},
          clearRect: function () {},
          fillRect: function () {},
          strokeRect: function () {},
          beginPath: function () {},
          moveTo: function () {},
          lineTo: function () {},
          closePath: function () {},
          stroke: function () {},
          fill: function () {},
          arc: function () {},
          save: function () {},
          restore: function () {},
          setLineDash: function () {},
          fillText: function () {},
          createLinearGradient: function () { return { addColorStop: function () {} }; }
        };
      },
      closest: function () { return null; }
    };
    if (id) elements[id] = el;
    return el;
  }

  var pviewBtns = [];
  var slotTargetBtns = [];
  var dispatchedCepEvents = [];
  var winListeners = {};
  var activeEl = null;

  // Register every id="..." from index.html AND dynamic param control IDs rendered by renderParamControls()
  var idRe = /id="([^"]+)"/g;
  var m;
  while ((m = idRe.exec(html)) !== null) {
    makeEl("div", m[1]);
  }
  [
    "p-out-pct", "p-out-slp", "p-in-pct", "p-in-slp",
    "p-x1-pct", "p-y1", "p-x2-pct", "p-y2",
    "btn-mp-add", "btn-mp-reset",
    "p-dir", "p-back-s", "lbl-back-s",
    "p-bnc-n", "lbl-bnc-n", "p-bnc-d", "lbl-bnc-d",
    "p-el-a", "lbl-el-a", "p-el-p", "lbl-el-p"
  ].forEach(function (dynId) {
    if (!elements[dynId]) makeEl("input", dynId);
  });
  ["graph", "settings"].forEach(function (t) {
    tabBtns.push(makeEl("button", "", { "data-tab": t }));
  });
  ["compact", "expanded", "both", "collapsed"].forEach(function (pv) {
    pviewBtns.push(makeEl("button", "", { "data-pview": pv }));
  });
  ["aquinas", "augustinus"].forEach(function (st) {
    slotTargetBtns.push(makeEl("button", "", { "data-slot-target": st }));
  });
  ["dual", "bezier", "speed", "multipoint", "back", "bounce", "elastic"].forEach(function (md) {
    modeBtns.push(makeEl("button", "", { "data-mode": md }));
  });
  ["ALL", "Essenciais", "Físicas", "Multi-Ponto", "CUSTOM", "FAV"].forEach(function (c) {
    catBtns.push(makeEl("button", "", { "data-cat": c }));
  });
  swatchBtns.push(makeEl("button", "", { "data-accent": "#e2b857", "data-accent2": "#a87922" }));

  var docListeners = {};
  var doc = {
    readyState: "complete",
    visibilityState: "visible",
    get activeElement() { return activeEl; },
    documentElement: makeEl("html", "html"),
    head: makeEl("head", "head"),
    body: makeEl("body", "body"),
    getElementById: function (id) { return elements[id] || null; },
    createElement: function (tag) { return makeEl(tag, ""); },
    createDocumentFragment: function () { return makeEl("frag", ""); },
    querySelector: function (sel) {
      var idM = sel.match(/^#(.+)$/);
      return idM ? (elements[idM[1]] || null) : null;
    },
    querySelectorAll: function (sel) {
      if (sel === ".aq-tab[data-tab]" || sel === ".aq-tab") return tabBtns;
      if (sel === ".aq-pview-btn[data-pview]" || sel === ".aq-pview-btn") return pviewBtns;
      if (sel === ".aq-pview-btn[data-slot-target]") return slotTargetBtns;
      if (sel === ".aq-mode-btn") return modeBtns;
      if (sel === ".aq-chip[data-cat]") return catBtns;
      if (sel === ".js-accent-swatch") return swatchBtns;
      if (sel === ".aq-section") return [elements["tab-graph"], elements["tab-settings"]];
      if (sel === ".aq-corner-orn") return [makeEl("span", "")];
      return [];
    },
    addEventListener: function (ev, fn) {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    }
  };
  function dispatchKeydown(opts) {
    var prevented = false;
    var evt = Object.assign({
      key: "",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      target: activeEl || doc.body,
      preventDefault: function () { prevented = true; }
    }, opts || {});
    (docListeners.keydown || []).forEach(function (fn) { fn(evt); });
    return prevented;
  }

  var intervals = [];
  var evalCalls = [];
  var mockHost = {
    getSelectionDigest: JSON.stringify({ ok: true, data: { seqId: "s1", playheadBucket: 0, digest: "d1", selectedCount: 1 } }),
    inspectSelectedClips: JSON.stringify({
      ok: true,
      data: {
        sequenceName: "Seq Test",
        fps: 60,
        timebase: String(TB_60),
        playheadSec: 0,
        skippedTimeRemapping: false,
        clips: [{
          clipUid: "c1",
          name: "Clip 1",
          mediaType: "video",
          isAdjustmentLayer: false,
          startSec: 0,
          endSec: 2,
          inPointSec: 0,
          durationSec: 2,
          properties: [{
            compIndex: 0,
            compMatchName: "AE.ADBE Motion",
            compDisplayName: "Movimento",
            compLabel: "Movimento",
            propIndex: 0,
            propDisplayName: "Escala",
            propLabel: "Escala",
            keys: [
              { timeSec: 0, ticks: "0", relSec: 0, value: 100, isArray: false },
              { timeSec: 1, ticks: String(TICKS_PER_SEC), relSec: 1, value: 140, isArray: false }
            ]
          }]
        }]
      }
    }),
    applyBakedSpans: JSON.stringify({ ok: true, data: { appliedSpans: 1, writtenKeys: 61, removedKeys: 0, skipped: 0, errors: [] } }),
    ping: JSON.stringify({ ok: true, data: { playheadSec: 0.5 } })
  };

  var tmpPanelDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-panel-"));
  var isolatedRequire = function (reqPath) {
    var modRes = require(reqPath);
    if (String(reqPath).replace(/\\/g, "/").indexOf("aquinas-store.js") !== -1) {
      return Object.assign({}, modRes, {
        createAquinasStore: function (opts) {
          return modRes.createAquinasStore(Object.assign({}, opts, { baseDir: tmpPanelDir }));
        }
      });
    }
    return modRes;
  };
  var win = {
    document: doc,
    devicePixelRatio: 2,
    getComputedStyle: function () { return { getPropertyValue: function () { return ""; } }; },
    addEventListener: function (ev, fn) {
      if (!winListeners[ev]) winListeners[ev] = [];
      winListeners[ev].push(fn);
    },
    __adobe_cep__: {
      getSystemPath: function () { return path.join(ROOT, "plugins", "aquinas"); },
      evalScript: function (expr, cb) {
        evalCalls.push(expr);
        if (expr.indexOf("typeof $._TTM_AQUINAS") === 0) return cb("true");
        for (var fn in mockHost) {
          if (expr.indexOf("$._TTM_AQUINAS." + fn) === 0) return cb(mockHost[fn]);
        }
        cb(JSON.stringify({ ok: true, data: {} }));
      },
      dispatchEvent: function (ev) { dispatchedCepEvents.push(ev); },
      addEventListener: function () {}
    },
    cep_node: { require: isolatedRequire }
  };
  win.globalThis = win;

  var rafSeq = 0;
  var cancelRafCalls = [];
  var mod = { exports: {} };
  var sandbox = {
    window: win,
    document: doc,
    module: mod,
    exports: mod.exports,
    globalThis: win,
    process: process,
    console: console,
    Math: Math, Number: Number, String: String, Boolean: Boolean, Array: Array, Object: Object,
    RegExp: RegExp, Date: Date, JSON: JSON, Promise: Promise, Error: Error,
    isFinite: isFinite, isNaN: isNaN, encodeURIComponent: encodeURIComponent,
    decodeURIComponent: decodeURIComponent, parseFloat: parseFloat, parseInt: parseInt,
    setTimeout: setTimeout, clearTimeout: clearTimeout,
    setInterval: function (fn, ms) { intervals.push({ fn: fn, ms: ms }); return intervals.length; },
    clearInterval: function () {},
    requestAnimationFrame: function () { return ++rafSeq; },
    cancelAnimationFrame: function (id) { cancelRafCalls.push(id); },
    performance: { now: function () { return 0; } }
  };
  try {
    vm.createContext(sandbox);
    vm.runInContext(themeCode, sandbox);
    vm.runInContext(searchCode, sandbox);
    vm.runInContext(curveCode, sandbox);
    vm.runInContext(appCode, sandbox);

    // Confirm all UMD globals loaded cleanly under CEP 12 --mixed-context!
    assert.ok(win.TTMThemeEngine);
    assert.ok(win.TTMSearch);
    assert.ok(win.AquinasCurveEngine);

    // Click through tabs & docked preset view modes without crashing
    tabBtns[1].click(); // Config
    assert.equal(elements["tab-settings"].classList.contains("is-active"), true);
    tabBtns[0].click(); // Graph
    assert.equal(elements["tab-graph"].classList.contains("is-active"), true);

    // Modular Presets Dock view switching
    pviewBtns[1].click(); // expanded
    assert.equal(elements["aq-presets-compact-body"].style.display, "none");
    assert.equal(elements["aq-presets-expanded-body"].style.display, "");
    pviewBtns[2].click(); // both
    assert.equal(elements["aq-presets-compact-body"].style.display, "");
    assert.equal(elements["aq-presets-expanded-body"].style.display, "");
    pviewBtns[3].click(); // collapsed
    assert.equal(elements["aq-presets-compact-body"].style.display, "none");
    assert.equal(elements["aq-presets-expanded-body"].style.display, "none");
    pviewBtns[0].click(); // compact

    // Test Preview Play -> immediate Pause cancels rAF (zero lingering motion!)
    elements["btn-preview-toggle"].click(); // Play
    assert.ok(rafSeq >= 1, "Preview Play must start requestAnimationFrame");
    var beforeCancel = cancelRafCalls.length;
    elements["btn-preview-toggle"].click(); // Pause
    assert.ok(cancelRafCalls.length > beforeCancel, "Preview Pause must call cancelAnimationFrame immediately");

    // Test Preview Play -> window.blur stops preview immediately (even when CEP visibilityState stays visible)
    elements["btn-preview-toggle"].click(); // Play again
    var beforeBlurCancel = cancelRafCalls.length;
    (winListeners.blur || []).forEach(function (fn) { fn(); });
    assert.ok(cancelRafCalls.length > beforeBlurCancel, "window.blur must stop preview and cancel rAF immediately");

    // Test ? mode help popover toggle
    elements["aq-mode-help-box"].style.display = "none";
    elements["btn-mode-help"].click();
    assert.equal(elements["aq-mode-help-box"].style.display, "");
    elements["btn-mode-help"].click();
    assert.equal(elements["aq-mode-help-box"].style.display, "none");

    // Test Cross-Plugin assignPresetToAugustinusSlot in isolated tmpPanelDir (auto-fav + HUB slot + validateSlots)
    var isoStore = aquinasStoreMod.createAquinasStore({ core: core, curveEngine: curveEngine, baseDir: tmpPanelDir });
    var augBanksRes = isoStore.getAugustinusSlotBanks();
    assert.equal(augBanksRes.ok, true);
    assert.ok(augBanksRes.banks.length >= 1);
    var samplePreset = isoStore.getPresetById("snap-out");
    var augAssign = isoStore.assignPresetToAugustinusSlot({
      bankIndex: 0,
      slotIndex: 0,
      preset: samplePreset,
      code: "SNAP"
    });
    assert.equal(augAssign.ok, true);
    assert.equal(augAssign.targetId, "com.totustuusmariae.aquinas:preset-snap-out");
    var augStorageCheck = core.createStorage({ pluginId: "com.totustuusmariae.augustinus", baseDir: tmpPanelDir });
    var updatedAugSlot = augStorageCheck.getSlots().banks[0].slots[0];
    assert.equal(updatedAugSlot.type, "HUB");
    assert.equal(updatedAugSlot.targetId, "com.totustuusmariae.aquinas:preset-snap-out");
    assert.equal(isoStore.getPresetById("snap-out").favorite, true);

    // Send-to-slot popover opens cleanly and switches targets
    slotTargetBtns[1].click(); // augustinus tab (safe noop when closed)
    elements["btn-close-send-popover"].click();

    // Link 2 handles & verify After Effects % inputs mirror uniformly in Bezier mode
    modeBtns[1].click(); // bezier
    elements["btn-link-handles"].click();
    assert.ok(elements["btn-link-handles"].classList.contains("is-active"));
    elements["p-x1-pct"].value = "75";
    elements["p-x1-pct"].dispatch("input", { target: elements["p-x1-pct"] });
    assert.equal(elements["p-x2-pct"].value, "75", "Linked 2 Alças must mirror Saída (%) to Entrada (%) in Bézier mode");

    // Verify Speed mode % mirroring too
    modeBtns[2].click(); // speed
    elements["p-out-pct"].value = "80";
    elements["p-out-pct"].dispatch("input", { target: elements["p-out-pct"] });
    assert.equal(elements["p-in-pct"].value, "80", "Linked 2 Alças must mirror Saída (%) to Entrada (%) in Speed mode");

    // Verify Snap Limites toggle clamps Y to [0, 1] when ON and unlocks when OFF
    modeBtns[1].click(); // bezier
    elements["p-y1"].value = "2.2";
    elements["p-y1"].dispatch("input", { target: elements["p-y1"] });
    assert.ok(elements["aq-curve-desc"].textContent.indexOf("2.2") === -1, "Snap Limites ON must clamp Y1 <= 1.0");
    elements["btn-clamp-bounds"].click(); // turn OFF
    elements["p-y1"].value = "1.8";
    elements["p-y1"].dispatch("input", { target: elements["p-y1"] });
    assert.ok(elements["aq-curve-desc"].textContent.indexOf("1.8") !== -1, "Snap Limites OFF must allow overshoot Y1 = 1.8");

    // Verify Ctrl+Z / Ctrl+Shift+Z Undo/Redo + guard against text inputs
    var descBeforeUndo = elements["aq-curve-desc"].textContent;
    activeEl = elements["inp-preset-search"];
    assert.equal(dispatchKeydown({ key: "z", ctrlKey: true }), false, "Ctrl+Z inside text input must NOT be hijacked");
    activeEl = doc.body;
    assert.equal(dispatchKeydown({ key: "z", ctrlKey: true }), true, "Ctrl+Z on canvas/panel must undo");
    assert.notEqual(elements["aq-curve-desc"].textContent, descBeforeUndo);
    assert.equal(dispatchKeydown({ key: "z", ctrlKey: true, shiftKey: true }), true, "Ctrl+Shift+Z must redo");
    assert.equal(elements["aq-curve-desc"].textContent, descBeforeUndo);

    // Cycle remaining curve modes
    modeBtns.forEach(function (b) { b.click(); });

    // Inline bank/slot editing (+ Slot / + Banco / bind current curve)
    elements["btn-slot-edit-toggle"].click();
    assert.equal(elements["aq-slot-editor"].style.display, "");
    elements["btn-aq-add-slot"].click();
    elements["btn-aq-add-bank"].click();
    elements["btn-slot-bind-current"].click();
    assert.ok(elements["aq-status"].textContent.indexOf("Slot #1") !== -1);

    // Verify live-sync polling timer was scheduled
    assert.ok(intervals.length >= 1, "Live sync timer must start on boot");
    assert.ok(intervals[0].ms === 500 || intervals[0].ms === 1000);

    // Trigger apply, copy, paste, unbake
    elements["btn-copy-curve"].click();
    elements["btn-paste-curve"].click();
    elements["btn-apply-curve"].click();
    elements["btn-unbake"].click();

    // Verify 0% opacity does not reset
    elements["cfg-art-opacity"].value = "0";
    elements["cfg-art-opacity"].dispatch("input", { target: elements["cfg-art-opacity"] });
    assert.equal(elements["lbl-art-opacity"].textContent, "0%");
  } finally {
    fs.rmSync(tmpPanelDir, { recursive: true, force: true });
  }
});

test("Sim 7: aquinas-store modular config & preset-slots.json validation + corruption recovery", function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-slots-"));
  try {
    var store = aquinasStoreMod.createAquinasStore({ core: core, curveEngine: curveEngine, baseDir: tmp });

    // Default 3 banks, 27 slots total
    var initBanks = store.getSlotBanks();
    assert.equal(initBanks.banks.length, 3);
    assert.equal(initBanks.banks[0].slots.length, 9);

    // New modular config validation
    assert.equal(store.saveConfig({ clampGraphBounds: "yes" }).ok, false);
    assert.equal(store.saveConfig({ presetsViewMode: "huge" }).ok, false);
    assert.equal(store.saveConfig({ slotsPerRow: 2 }).ok, false);
    assert.equal(store.saveConfig({ slotsPerRow: 10 }).ok, false);
    assert.equal(store.saveConfig({ slotsPerRow: 4.5 }).ok, false);
    assert.equal(store.saveConfig({ slotClickAction: "delete" }).ok, false);
    assert.equal(store.saveConfig({ activeBankIndex: 20 }).ok, false);
    assert.equal(store.saveConfig({ dockOrder: "random" }).ok, false);
    var savedCfg = store.saveConfig({
      clampGraphBounds: false,
      presetsViewMode: "both",
      slotsPerRow: 9,
      slotClickAction: "apply",
      activeBankIndex: 2,
      showSlotPreviews: false,
      showPreviewBar: false,
      showMiniTimeline: false,
      dockOrder: "timeline_first"
    });
    assert.equal(savedCfg.ok, true);
    assert.equal(store.getConfig().presetsViewMode, "both");
    assert.equal(store.getConfig().slotsPerRow, 9);
    assert.equal(store.getConfig().dockOrder, "timeline_first");

    // Hostile slot banks validation
    assert.equal(store.saveSlotBanks({ banks: [] }).ok, false, "Must reject 0 banks");
    var tooManyBanks = [];
    for (var bi = 0; bi < 21; bi++) {
      tooManyBanks.push({ name: "B" + bi, slots: [{ code: "S1", empty: true, curve: null }] });
    }
    assert.equal(store.saveSlotBanks({ banks: tooManyBanks }).ok, false, "Must reject > 20 banks");

    var tooManySlots = [];
    for (var si = 0; si < 101; si++) {
      tooManySlots.push({ code: "S" + si, empty: true, curve: null });
    }
    assert.equal(store.saveSlotBanks({ banks: [{ name: "Cheio", slots: tooManySlots }] }).ok, false, "Must reject > 100 total slots");

    // Invalid curve inside slot
    assert.equal(store.saveSlotBanks({
      banks: [{ name: "Bad", slots: [{ code: "BAD", empty: false, curve: { type: "hacked" } }] }]
    }).ok, false);

    // Prototype pollution blocked
    var protoPayload = JSON.parse('{"__proto__":{"polluted":true},"banks":[{"name":"OK","slots":[{"code":"S1","empty":true,"curve":null}]}]}');
    assert.equal(store.saveSlotBanks(protoPayload).ok, false);

    // Valid custom slot save & readback
    var validBanks = {
      banks: [{
        name: "Meus Favoritos",
        slots: [{
          code: "ZOOM",
          label: "Zoom Sacro",
          presetId: "snap-out",
          empty: false,
          curve: { type: "bezier", x1: 0.16, y1: 1, x2: 0.3, y2: 1 }
        }]
      }]
    };
    assert.equal(store.saveSlotBanks(validBanks).ok, true);
    var rb = store.getSlotBanks();
    assert.equal(rb.banks[0].name, "Meus Favoritos");
    assert.equal(rb.banks[0].slots[0].code, "ZOOM");

    // Corrupt preset-slots.json triggers .bak recovery and falls back cleanly
    fs.writeFileSync(path.join(store.dataDir, "preset-slots.json"), "{broken-json", "utf8");
    var recovered = store.getSlotBanks();
    assert.equal(recovered.banks.length, 3);
    var files = fs.readdirSync(store.dataDir);
    assert.ok(files.some(function (f) { return f.indexOf("preset-slots.json.corrupt-") === 0; }));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Sim 6: bg/app.js open-panel probe prevents blank ghost window and debounces duplicate calls", function () {
  var tmpHub = fs.mkdtempSync(path.join(require("os").tmpdir(), "ttm-aq-sim6-"));
  var prevTestHub = process.env.TTM_TEST_HUB_ROOT;
  var prevAppData = process.env.APPDATA;
  process.env.TTM_TEST_HUB_ROOT = tmpHub;
  process.env.APPDATA = tmpHub;
  try {
  var bgCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "bg", "app.js"), "utf8");
  var listeners = {};
  var openCalls = [];
  var timers = [];
  var nowMs = 10000;
  var panelAlreadyOpen = true;

  var fakeCep = {
    getSystemPath: function () { return path.join(ROOT, "plugins", "aquinas"); },
    evalScript: function (_expr, cb) { cb("true"); },
    addEventListener: function (ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    dispatchEvent: function (evt) {
      if (evt.type === "com.totustuusmariae.aquinas.panel.ping" && panelAlreadyOpen) {
        var payload = JSON.parse(evt.data);
        (listeners["com.totustuusmariae.aquinas.panel.pong"] || []).forEach(function (fn) {
          fn({ data: JSON.stringify({ reqId: payload.reqId }) });
        });
      }
    },
    requestOpenExtension: function (extId) {
      openCalls.push(extId);
    }
  };

  var fakeWin = {
    __adobe_cep__: fakeCep,
    cep_node: { require: require },
    addEventListener: function () {}
  };
  var fakeDate = function () { return new Date(nowMs); };
  fakeDate.now = function () { return nowMs; };

  var sandbox = {
    window: fakeWin,
    Date: fakeDate,
    process: process,
    console: console,
    Math: Math, Number: Number, String: String, Boolean: Boolean, Array: Array, Object: Object,
    RegExp: RegExp, JSON: JSON, Promise: Promise, Error: Error,
    setTimeout: function (fn, ms) {
      var id = timers.length + 1;
      timers.push({ id: id, fn: fn, ms: ms, cancelled: false });
      return id;
    },
    clearTimeout: function (id) {
      for (var i = 0; i < timers.length; i++) {
        if (timers[i].id === id) timers[i].cancelled = true;
      }
    },
    __dirname: path.join(ROOT, "plugins", "aquinas", "client", "bg")
  };
  vm.createContext(sandbox);
  vm.runInContext(bgCode, sandbox);

  var openEvt = "com.totustuusmariae.hub.cmd.com.totustuusmariae.aquinas.open-panel";
  assert.ok(listeners[openEvt] && listeners[openEvt].length > 0, "bg must listen for open-panel HUB command");

  // Case A: panel already open (replies with panel.pong) -> requestOpenExtension MUST NOT run
  listeners[openEvt][0]({});
  timers.forEach(function (t) { if (!t.cancelled && t.ms === 320) t.fn(); });
  assert.equal(openCalls.length, 0, "Must NOT call requestOpenExtension when panel is already open!");

  // Case B: rapid duplicate trigger within 1500ms -> debounced
  panelAlreadyOpen = false;
  nowMs += 400;
  listeners[openEvt][0]({});
  assert.equal(openCalls.length, 0);

  // Case C: after debounce window and panel truly closed -> opens ONCE after 320ms probe
  nowMs += 2000;
  var prevLen = timers.length;
  listeners[openEvt][0]({});
  for (var i = prevLen; i < timers.length; i++) {
    if (!timers[i].cancelled && timers[i].ms === 320) timers[i].fn();
  }
    assert.equal(openCalls.length, 1);
    assert.equal(openCalls[0], "com.totustuusmariae.aquinas.panel");
  } finally {
    if (prevTestHub === undefined) delete process.env.TTM_TEST_HUB_ROOT; else process.env.TTM_TEST_HUB_ROOT = prevTestHub;
    if (prevAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevAppData;
    fs.rmSync(tmpHub, { recursive: true, force: true });
  }
});

test("Sim 8: Cleaning Augustinus-baked animations (30-key dense + 6-key sparse) leaves exactly 2 clean linear keyframes", function () {
  var fd60 = 1 / 60;
  var denseKeys = [];
  for (var i = 0; i < 30; i++) {
    var t = i * fd60;
    denseKeys.push({ timeSec: t, value: 100 + Math.pow(i / 29, 2) * 35 });
  }
  var sparseKeys = [
    { timeSec: 0, value: 100 },
    { timeSec: 0.15, value: 112 },
    { timeSec: 0.35, value: 128 },
    { timeSec: 0.60, value: 136 },
    { timeSec: 0.85, value: 140 },
    { timeSec: 1.0, value: 140 }
  ];
  var pDense = makeMockParam("Escala", denseKeys);
  var pSparse = makeMockParam("Escala", sparseKeys);
  var clipDense = {
    nodeId: "aug-dense",
    name: "ZoomAugustinusDense.mp4",
    mediaType: "Video",
    inPoint: { seconds: 0, ticks: "0" },
    outPoint: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    components: [{ matchName: "AE.ADBE Motion", displayName: "Movimento", properties: [pDense] }]
  };
  var clipSparse = {
    nodeId: "aug-sparse",
    name: "ZoomAugustinusSparse.mp4",
    mediaType: "Video",
    inPoint: { seconds: 0, ticks: "0" },
    outPoint: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    start: { seconds: 3, ticks: String(3 * TICKS_PER_SEC) },
    end: { seconds: 5, ticks: String(5 * TICKS_PER_SEC) },
    components: [{ matchName: "AE.ADBE Motion", displayName: "Movimento", properties: [pSparse] }]
  };
  var host = loadHost({
    sequenceID: "seq-aug-clean",
    name: "Seq Aug Clean",
    timebase: String(TB_60),
    getSelection: function () { return [clipDense, clipSparse]; },
    getPlayerPosition: function () { return { seconds: 0, ticks: "0" }; },
    videoTracks: [{ clips: [clipDense, clipSparse] }],
    audioTracks: []
  });

  // 1. Test dense 30-keyframe Augustinus animation via external baked-run detection + unbake
  var insp = JSON.parse(host.inspectSelectedClips());
  assert.equal(insp.ok, true);
  var dKeys = insp.data.clips[0].properties[0].keys;
  var extEnd = curveEngine.detectExternalBakedSpanEnd(dKeys, 0, fd60);
  assert.equal(extEnd, 29, "Must detect all 30 dense Augustinus keyframes as 1 span");

  // 2. Test sparse 6-keyframe Augustinus animation via mergeContiguousSpansForUnbake + unbake
  var sKeys = insp.data.clips[1].properties[0].keys;
  var rawSparseSpans = [];
  for (var si = 0; si < sKeys.length - 1; si++) {
    rawSparseSpans.push({
      clipUid: "aug-sparse",
      compIndex: 0,
      compMatchName: "AE.ADBE Motion",
      propIndex: 0,
      propDisplayName: "Escala",
      startSec: sKeys[si].timeSec,
      endSec: sKeys[si + 1].timeSec,
      startTicks: sKeys[si].ticks,
      endTicks: sKeys[si + 1].ticks,
      startValue: sKeys[si].value,
      endValue: sKeys[si + 1].value
    });
  }
  var mergedSparse = curveEngine.mergeContiguousSpansForUnbake(rawSparseSpans);
  assert.equal(mergedSparse.length, 1, "All 5 adjacent sparse spans must merge into 1 span before unbake");

  var cleanRes = JSON.parse(host.applyBakedSpans(JSON.stringify({
    operations: [
      {
        clipUid: "aug-dense",
        compIndex: 0,
        compMatchName: "AE.ADBE Motion",
        propIndex: 0,
        propDisplayName: "Escala",
        startSec: dKeys[0].timeSec,
        endSec: dKeys[extEnd].timeSec,
        startTicks: dKeys[0].ticks,
        endTicks: dKeys[extEnd].ticks,
        startValue: dKeys[0].value,
        endValue: dKeys[extEnd].value,
        mode: "unbake"
      },
      Object.assign({}, mergedSparse[0], { mode: "unbake" })
    ]
  })));
  assert.equal(cleanRes.ok, true);
  assert.equal(pDense._keys.length, 2, "30-key Augustinus animation must collapse to exactly 2 linear keyframes!");
  assert.equal(pDense._keys[0].interp, 0);
  assert.equal(pDense._keys[1].interp, 0);
  assert.equal(pSparse._keys.length, 2, "6-key sparse Augustinus animation must collapse to exactly 2 linear keyframes!");
  assert.equal(pSparse._keys[0].value, 100);
  assert.equal(pSparse._keys[1].value, 140);
});
