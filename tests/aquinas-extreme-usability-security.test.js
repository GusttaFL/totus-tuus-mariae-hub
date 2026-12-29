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
var exporter = require(path.join(ROOT, "plugins", "aquinas", "lib", "prfpset-exporter.js"));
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

function makeMockParam(displayName, initialKeys) {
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
      var idx = findIdx(t);
      if (idx === -1) throw new Error("Key not found");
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
      if (idx === -1) throw new Error("Missing key");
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
    app: { project: { name: "Teste.prproj", activeSequence: seq } },
    Time: function () { return makeMockTime(); },
    Math: Math, Number: Number, String: String, Boolean: Boolean,
    Array: Array, Object: Object, isFinite: isFinite, isNaN: isNaN
  };
  vm.createContext(ctx);
  vm.runInContext(json2Code, ctx);
  vm.runInContext(pproCode, ctx);
  return ctx.$._TTM_AQUINAS;
}

test("Extreme 1: .prfpset 2kf native exporter round-trips through core.parsePrfpset across all properties & modes", function () {
  var cases = [
    { name: "Ease Scale", property: "scale", anchorMode: "scale", durationSec: 1.0, startValue: 100, endValue: 130, curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }, expectInterp: 5, expectBezier: true },
    { name: "Snappy Rot", property: "rotation", anchorMode: "anchor_in", durationSec: 0.75, startValue: 0, endValue: 90, curve: { type: "bezier", x1: 0.8, y1: 0, x2: 0.2, y2: 1 }, expectInterp: 5, expectBezier: true },
    { name: "Overshoot Scale", property: "scale", anchorMode: "anchor_out", durationSec: 0.5, startValue: 100, endValue: 150, curve: { type: "bezier", x1: 0.3, y1: -0.4, x2: 0.7, y2: 1.5 }, expectInterp: 5, expectBezier: true },
    { name: "Pos Slide 2D", property: "position", anchorMode: "scale", durationSec: 1.2, startValue: [0.5, 0.5], endValue: [0.5, 0.2], curve: { type: "bezier", x1: 0.16, y1: 1, x2: 0.3, y2: 1 }, expectInterp: 5, expectBezier: true },
    { name: "Opacity Fade", property: "opacity", anchorMode: "scale", durationSec: 1.0, startValue: 0, endValue: 100, curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }, expectInterp: 5, expectBezier: true },
    { name: "Linear Scale", property: "scale", anchorMode: "scale", durationSec: 1.0, startValue: 100, endValue: 120, curve: { type: "linear" }, expectInterp: 0, expectBezier: false },
    { name: "Hold Scale", property: "scale", anchorMode: "scale", durationSec: 1.0, startValue: 100, endValue: 150, curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }, interpMode: "hold", expectInterp: 4, expectBezier: false }
  ];

  for (var i = 0; i < cases.length; i++) {
    var c = cases[i];
    var res = exporter.buildNativePrfpsetXml(c);
    assert.equal(res.ok, true, "Failed case: " + c.name + " -> " + res.error);
    assert.equal(res.mode, "native_2kf");
    assert.equal(res.keyCount, 2);

    var parsed = core.parsePrfpset(res.xml);
    assert.equal(parsed.length, 1, "parsePrfpset must return 1 preset for " + c.name);
    var p = parsed[0];
    assert.equal(p.name, c.name);
    assert.equal(p.anchorMode, c.anchorMode);
    assert.equal(p.components.length, 1);
    var mainParam = p.components[0].params[0];
    assert.equal(mainParam.keyframes.length, 2, c.name + " must have exactly 2 keyframes");
    assert.equal(mainParam.keyframes[0].interpolation, c.expectInterp);
    assert.equal(mainParam.keyframes[1].interpolation, c.expectInterp);
    if (c.expectBezier) {
      assert.equal(p.compatibility, "partial_bezier");
    }
    if (c.property === "opacity") {
      // Ensure ONLY 1 Blend Mode param (=18 Normal), NEVER shadow duplicate (=0 Color)!
      var blendMatches = res.xml.match(/<Name>Blend Mode<\/Name>/g) || [];
      assert.equal(blendMatches.length, 1, "Opacity .prfpset must emit ONLY 1 Blend Mode param");
      assert.ok(res.xml.indexOf(",18,0,0,0,0,0,0</StartKeyframe>") !== -1, "Opacity Blend Mode must default to 18 (Normal)");
    }
  }

  // Non-Bezier curves reject native 2kf cleanly, and succeed with explicit allowBakedFallback
  var bounceCurve = { type: "bounce", direction: "out", bounces: 3, decay: 0.45 };
  var noFallback = exporter.buildNativePrfpsetXml({
    name: "Bounce Fail", property: "scale", durationSec: 1.0, startValue: 100, endValue: 130, curve: bounceCurve
  });
  assert.equal(noFallback.ok, false);

  var withFallback = exporter.buildNativePrfpsetXml({
    name: "Bounce Baked", property: "scale", durationSec: 1.0, startValue: 100, endValue: 130, curve: bounceCurve,
    allowBakedFallback: true, fps: 30, curveEngine: curveEngine
  });
  assert.equal(withFallback.ok, true);
  assert.equal(withFallback.mode, "baked_fallback");
  assert.ok(withFallback.keyCount > 2);
  var parsedBounce = core.parsePrfpset(withFallback.xml);
  assert.equal(parsedBounce.length, 1);
  assert.equal(parsedBounce[0].components[0].params[0].keyframes.length, withFallback.keyCount);
});

test("Extreme 2: .prfpset security & hostile input stress matrix", function () {
  // XML injection in preset name is escaped and parses safely
  var xssRes = exporter.buildNativePrfpsetXml({
    name: "Test <script>alert(\"x\")</script> & 'q'",
    property: "scale", durationSec: 1.0, startValue: 100, endValue: 120,
    curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 }
  });
  assert.equal(xssRes.ok, true);
  assert.equal(xssRes.xml.indexOf("<script>"), -1);
  var xssParsed = core.parsePrfpset(xssRes.xml);
  assert.equal(xssParsed.length, 1);

  // XXE / DOCTYPE / CDATA / NUL byte rejected
  assert.equal(exporter.buildNativePrfpsetXml({ name: "<!DOCTYPE foo><!ENTITY xxe SYSTEM 'file:///etc/passwd'>", property: "scale", durationSec: 1, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "bad<![CDATA[x]]>", property: "scale", durationSec: 1, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "bad\0name", property: "scale", durationSec: 1, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "   ", property: "scale", durationSec: 1, startValue: 100, endValue: 120 }).ok, false);

  // Very long name safely capped at 64 chars
  var longRes = exporter.buildNativePrfpsetXml({
    name: "A".repeat(10000), property: "scale", durationSec: 1, startValue: 100, endValue: 120, curve: { type: "linear" }
  });
  assert.equal(longRes.ok, true);
  assert.equal(longRes.presetName.length, 64);

  // Filename traversal, Windows reserved names, dashes & empty
  assert.equal(exporter.sanitizePrfpsetFileName("../../evil.exe"), "evil.exe.prfpset");
  assert.equal(exporter.sanitizePrfpsetFileName("..\\..\\cmd.bat"), "cmd.bat.prfpset");
  assert.equal(exporter.sanitizePrfpsetFileName("-rf"), "rf.prfpset");
  assert.equal(exporter.sanitizePrfpsetFileName("CON"), "preset_CON.prfpset");
  assert.equal(exporter.sanitizePrfpsetFileName(""), "aquinas-ease.prfpset");
  assert.ok(exporter.sanitizePrfpsetFileName("My Ease.prfpset").endsWith(".prfpset"));

  // Prototype pollution, NaN, Infinity, invalid property/bounds/duration
  var protoObj = JSON.parse('{"__proto__":{"p":1},"name":"Bad","property":"scale","durationSec":1,"startValue":100,"endValue":120}');
  assert.equal(exporter.buildNativePrfpsetXml(protoObj).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "__proto__", durationSec: 1, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "scale", durationSec: 0, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "scale", durationSec: -5, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "scale", durationSec: 99999, startValue: 100, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "opacity", durationSec: 1, startValue: 0, endValue: 999 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "opacity", durationSec: 1, startValue: -50, endValue: 100 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "scale", durationSec: 1, startValue: NaN, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "scale", durationSec: 1, startValue: Infinity, endValue: 120 }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "scale", durationSec: 1, startValue: 100, endValue: 120, curve: { type: "bezier", x1: NaN, y1: 0, x2: 1, y2: 1 } }).ok, false);
  assert.equal(exporter.buildNativePrfpsetXml({ name: "X", property: "position", durationSec: 1, startValue: 0.5, endValue: [0.5, 0.2] }).ok, false);
});

test("Extreme 3: Native 2kf host PPRO.jsx supports all official interp variants (0/4/5) with zero interior keys", function () {
  var param = makeMockParam("Scale Width", [
    { ticks: "914457600000000", value: 100 },
    { ticks: "914550000000000", value: 112 },
    { ticks: "914933907731004", value: 140 }
  ]);
  var clip = {
    nodeId: "nat-clip",
    name: "Static.png",
    mediaType: "Video",
    inPoint: { seconds: 3600, ticks: "914457600000000" },
    outPoint: { seconds: 3602, ticks: String(3602 * TICKS_PER_SEC) },
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 2, ticks: String(2 * TICKS_PER_SEC) },
    components: [{ matchName: "AE.ADBE Motion", displayName: "Motion", properties: [param] }]
  };
  var host = loadHost({
    sequenceID: "seq-nat", name: "Nat", timebase: String(TB_60),
    getSelection: function () { return [clip]; },
    getPlayerPosition: function () { return { seconds: 0, ticks: "0" }; },
    videoTracks: [{ clips: [clip] }], audioTracks: []
  });

  var variants = [
    { nv: "bezier", s: 5, e: 5 },
    { nv: "hold", s: 4, e: 4 },
    { nv: "ease_out", s: 5, e: 0 },
    { nv: "ease_in", s: 0, e: 5 },
    { nv: "linear", s: 0, e: 0 }
  ];
  for (var i = 0; i < variants.length; i++) {
    var v = variants[i];
    param._updateUILog.length = 0;
    var r = JSON.parse(host.applyBakedSpans(JSON.stringify({
      operations: [{
        clipUid: "nat-clip", compIndex: 0, compMatchName: "AE.ADBE Motion", propIndex: 0, propDisplayName: "Scale Width",
        startSec: 3600, endSec: 914933907731004 / TICKS_PER_SEC,
        startTicks: "914457600000000", endTicks: "914933907731004",
        startValue: 100, endValue: 140,
        mode: "native_interp", nativeVariant: v.nv,
        startInterp: 99, endInterp: -1 // invalid overrides MUST be ignored!
      }]
    })));
    assert.equal(r.ok, true);
    assert.equal(param._keys.length, 2, "Variant " + v.nv + " must leave exactly 2 keys");
    assert.equal(param._keys[0].interp, v.s);
    assert.equal(param._keys[1].interp, v.e);
    assert.equal(param._updateUILog.filter(Boolean).length, 2); // 1 setValue + 1 setInterp on final key
  }
});

test("Extreme 4: Dual Graph, Quick-Ease, marquee drag, 100-edit undo cap, blur stop & .prfpset drawer E2E", function () {
  var html = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "index.html"), "utf8");
  var appCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "app.js"), "utf8");
  var themeCode = fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"), "utf8");
  var searchCode = fs.readFileSync(path.join(ROOT, "packages", "core-bridge", "search.js"), "utf8");
  var curveCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js"), "utf8");
  var exporterCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "lib", "prfpset-exporter.js"), "utf8");

  var elements = {};
  var tabBtns = [];
  var modeBtns = [];
  var quickBtns = [];
  var pviewBtns = [];
  var slotTargetBtns = [];
  var catBtns = [];
  var winListeners = {};
  var docListeners = {};
  var downloadedBlobs = [];
  var activeEl = null;

  function makeEl(tag, id, attrs) {
    var listeners = {};
    var classes = new Set();
    var _innerHTML = "";
    var el = {
      tagName: tag.toUpperCase(),
      id: id || "",
      attrs: Object.assign({}, attrs || {}),
      value: (attrs && attrs.value) || "",
      min: (attrs && attrs.min) || "",
      max: (attrs && attrs.max) || "",
      checked: Boolean(attrs && attrs.checked),
      textContent: "",
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) { _innerHTML = String(v || ""); if (_innerHTML === "") el.children = []; },
      className: "",
      style: {
        setProperty: function (k, v) { this[k] = String(v); },
        getPropertyValue: function (k) { return this[k] || ""; }
      },
      children: [],
      parentNode: null,
      clientWidth: 320,
      width: 440,
      height: 272,
      get classList() {
        return {
          add: function (c) { classes.add(c); },
          remove: function (c) { classes.delete(c); },
          toggle: function (c, force) {
            if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
            else if (force) classes.add(c); else classes.delete(c);
          },
          contains: function (c) { return classes.has(c); }
        };
      },
      getAttribute: function (k) { return el.attrs[k] !== undefined ? el.attrs[k] : null; },
      setAttribute: function (k, v) { el.attrs[k] = String(v); },
      addEventListener: function (ev, fn) { if (!listeners[ev]) listeners[ev] = []; listeners[ev].push(fn); },
      click: function () { (listeners.click || []).forEach(function (fn) { fn({ target: el, stopPropagation: function () {}, preventDefault: function () {} }); }); },
      dispatch: function (ev, obj) { (listeners[ev] || []).forEach(function (fn) { fn(obj || { target: el, stopPropagation: function () {}, preventDefault: function () {} }); }); },
      appendChild: function (child) {
        if (child && child.tagName === "FRAG") {
          for (var fi = 0; fi < child.children.length; fi++) {
            var fc = child.children[fi];
            fc.parentNode = el;
            el.children.push(fc);
          }
          child.children = [];
          return child;
        }
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild: function () {},
      querySelector: function () { return makeEl("button", ""); },
      querySelectorAll: function () { return []; },
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 440, height: 272 }; },
      getContext: function () {
        return {
          setTransform: function () {}, clearRect: function () {}, fillRect: function () {}, strokeRect: function () {},
          beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, closePath: function () {},
          stroke: function () {}, fill: function () {}, arc: function () {}, save: function () {}, restore: function () {},
          setLineDash: function () {}, fillText: function () {}, createLinearGradient: function () { return { addColorStop: function () {} }; }
        };
      },
      closest: function () { return null; }
    };
    if (id) elements[id] = el;
    return el;
  }

  var idRe = /id="([^"]+)"/g;
  var m;
  while ((m = idRe.exec(html)) !== null) makeEl("div", m[1]);
  ["p-out-pct", "p-out-slp", "p-in-pct", "p-in-slp", "p-x1-pct", "p-y1", "p-x2-pct", "p-y2", "p-dir", "p-back-s", "lbl-back-s"].forEach(function (d) {
    if (!elements[d]) makeEl("input", d);
  });
  ["graph", "settings"].forEach(function (t) { tabBtns.push(makeEl("button", "", { "data-tab": t })); });
  ["dual", "bezier", "speed", "multipoint", "back", "bounce", "elastic"].forEach(function (md) { modeBtns.push(makeEl("button", "", { "data-mode": md })); });
  ["easy-ease", "ease-in", "ease-out", "snappy", "linear", "hold"].forEach(function (q) { quickBtns.push(makeEl("button", "", { "data-quick-ease": q })); });
  ["compact", "expanded", "both", "collapsed"].forEach(function (pv) { pviewBtns.push(makeEl("button", "", { "data-pview": pv })); });
  ["aquinas", "augustinus"].forEach(function (st) { slotTargetBtns.push(makeEl("button", "", { "data-slot-target": st })); });
  ["ALL", "Essenciais", "Físicas", "Multi-Ponto", "CUSTOM", "FAV"].forEach(function (c) { catBtns.push(makeEl("button", "", { "data-cat": c })); });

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
    querySelector: function (sel) { var im = sel.match(/^#(.+)$/); return im ? (elements[im[1]] || null) : null; },
    querySelectorAll: function (sel) {
      if (sel === ".aq-tab[data-tab]" || sel === ".aq-tab") return tabBtns;
      if (sel === ".aq-mode-btn") return modeBtns;
      if (sel === ".aq-quick-btn[data-quick-ease]") return quickBtns;
      if (sel === ".aq-pview-btn[data-pview]" || sel === ".aq-pview-btn") return pviewBtns;
      if (sel === ".aq-pview-btn[data-slot-target]") return slotTargetBtns;
      if (sel === ".aq-chip[data-cat]") return catBtns;
      if (sel === ".aq-section") return [elements["tab-graph"], elements["tab-settings"]];
      if (sel === ".aq-corner-orn") return [makeEl("span", "")];
      return [];
    },
    addEventListener: function (ev, fn) { if (!docListeners[ev]) docListeners[ev] = []; docListeners[ev].push(fn); }
  };

  function FakeBlob(parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ""; }
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-ext-"));
  var isolatedRequire = function (reqPath) {
    var modRes = require(reqPath);
    if (String(reqPath).replace(/\\/g, "/").indexOf("aquinas-store.js") !== -1) {
      return Object.assign({}, modRes, {
        createAquinasStore: function (opts) { return modRes.createAquinasStore(Object.assign({}, opts, { baseDir: tmpDir })); }
      });
    }
    return modRes;
  };
  var rafSeq = 0;
  var cancelCalls = [];
  var win = {
    document: doc,
    devicePixelRatio: 2,
    getComputedStyle: function () { return { getPropertyValue: function () { return ""; } }; },
    addEventListener: function (ev, fn) { if (!winListeners[ev]) winListeners[ev] = []; winListeners[ev].push(fn); },
    __adobe_cep__: {
      getSystemPath: function () { return path.join(ROOT, "plugins", "aquinas"); },
      evalScript: function (expr, cb) {
        if (expr.indexOf("typeof $._TTM_AQUINAS") === 0) return cb("true");
        cb(JSON.stringify({ ok: true, data: { digest: "d0", clips: [], fps: 60 } }));
      },
      dispatchEvent: function () {},
      addEventListener: function () {}
    },
    cep_node: { require: isolatedRequire }
  };
  win.globalThis = win;

  var mod = { exports: {} };
  var sandbox = {
    window: win, document: doc, module: mod, exports: mod.exports, globalThis: win, process: process, console: console,
    Blob: FakeBlob,
    URL: {
      createObjectURL: function (b) { downloadedBlobs.push(b); return "blob:test-" + downloadedBlobs.length; },
      revokeObjectURL: function () {}
    },
    Math: Math, Number: Number, String: String, Boolean: Boolean, Array: Array, Object: Object,
    RegExp: RegExp, Date: Date, JSON: JSON, Promise: Promise, Error: Error,
    isFinite: isFinite, isNaN: isNaN, encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent,
    parseFloat: parseFloat, parseInt: parseInt,
    setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: function () { return 1; }, clearInterval: function () {},
    requestAnimationFrame: function () { return ++rafSeq; },
    cancelAnimationFrame: function (id) { cancelCalls.push(id); },
    performance: { now: function () { return 0; } }
  };

  try {
    vm.createContext(sandbox);
    vm.runInContext(themeCode, sandbox);
    vm.runInContext(searchCode, sandbox);
    vm.runInContext(curveCode, sandbox);
    vm.runInContext(exporterCode, sandbox);
    vm.runInContext(appCode, sandbox);

    // Switch to Dual Graph mode & confirm .is-dual applied
    modeBtns[0].click(); // dual
    assert.equal(elements["aq-graph-wrap"].classList.contains("is-dual"), true);

    // Click EVERY Quick-Ease button while in dual mode -> MUST stay in dual mode!
    quickBtns.forEach(function (qb) { qb.click(); });
    assert.equal(elements["aq-graph-wrap"].classList.contains("is-dual"), true);
    assert.equal(elements["sel-apply-mode"].value, "native_hold:1frame");

    // Stress-test Undo cap (100 rapid alternating edits -> max 80 undo steps, zero crash)
    for (var i = 0; i < 100; i++) {
      quickBtns[i % 2 === 0 ? 0 : 3].click(); // easy-ease / snappy
    }
    var undoCount = 0;
    for (var u = 0; u < 120; u++) {
      var prevDesc = elements["aq-curve-desc"].textContent;
      (docListeners.keydown || []).forEach(function (fn) {
        fn({ key: "z", ctrlKey: true, shiftKey: false, altKey: false, target: doc.body, preventDefault: function () {} });
      });
      if (elements["aq-curve-desc"].textContent !== prevDesc) undoCount++;
    }
    assert.ok(undoCount <= 80 && undoCount >= 50, "Undo stack must cap cleanly at MAX_HISTORY=80 (got " + undoCount + ")");

    // Drag marquee in Dual Graph top pane + blur stops preview
    elements["btn-preview-toggle"].click();
    var beforeBlur = cancelCalls.length;
    (winListeners.blur || []).forEach(function (fn) { fn(); });
    assert.ok(cancelCalls.length > beforeBlur);

    // Canvas pointerdown/move/up in Dual top & bottom panes must never throw
    var canvas = elements["aq-canvas"];
    canvas.dispatch("pointerdown", { clientX: 120, clientY: 80, button: 0, shiftKey: false, pointerId: 1 });
    canvas.dispatch("pointermove", { clientX: 280, clientY: 130, shiftKey: false, pointerId: 1 });
    canvas.dispatch("pointerup", { pointerId: 1 });
    canvas.dispatch("pointerdown", { clientX: 120, clientY: 200, button: 0, shiftKey: false, pointerId: 2 });
    canvas.dispatch("pointermove", { clientX: 240, clientY: 230, shiftKey: false, pointerId: 2 });
    canvas.dispatch("pointerup", { pointerId: 2 });

    // Open .prfpset drawer, reject invalid 0s duration, then export valid .prfpset verified by core.parsePrfpset!
    elements["aq-prfpset-drawer"].style.display = "none";
    elements["btn-prfpset-toggle"].click();
    assert.equal(elements["aq-prfpset-drawer"].style.display, "");

    elements["inp-prfpset-name"].value = "Dual Ease Test";
    elements["sel-prfpset-prop"].value = "scale";
    elements["inp-prfpset-start"].value = "100";
    elements["inp-prfpset-end"].value = "125";
    elements["inp-prfpset-dur"].value = "0";
    elements["btn-download-prfpset"].click();
    assert.equal(downloadedBlobs.length, 0, "Invalid 0s duration must NOT download");

    elements["inp-prfpset-dur"].value = "1.0";
    elements["sel-apply-mode"].value = "smart_bake:1frame";
    elements["btn-download-prfpset"].click();
    assert.equal(downloadedBlobs.length, 1);
    var parsedOut = core.parsePrfpset(downloadedBlobs[0].parts.join(""));
    assert.equal(parsedOut.length, 1);
    assert.equal(parsedOut[0].name, "Dual Ease Test");
    assert.equal(parsedOut[0].components[0].params[0].keyframes.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// Shared headless Aquinas panel harness coupled optionally to a live PPRO.jsx VM
function mountHeadlessAquinasPanel(opts) {
  var options = opts || {};
  var html = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "index.html"), "utf8");
  var appCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "app.js"), "utf8");
  var themeCode = fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"), "utf8");
  var searchCode = fs.readFileSync(path.join(ROOT, "packages", "core-bridge", "search.js"), "utf8");
  var curveCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js"), "utf8");
  var exporterCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "lib", "prfpset-exporter.js"), "utf8");

  var elements = {};
  var tabBtns = [];
  var modeBtns = [];
  var quickBtns = [];
  var pviewBtns = [];
  var slotTargetBtns = [];
  var catBtns = [];
  var accHeads = [];
  var toggleLinks = [];
  var accCards = [];
  var winListeners = {};
  var docListeners = {};
  var canvasTextLog = [];

  function makeEl(tag, id, attrs) {
    var listeners = {};
    var classes = new Set();
    var _innerHTML = "";
    var el = {
      tagName: tag.toUpperCase(),
      id: id || "",
      attrs: Object.assign({}, attrs || {}),
      value: (attrs && attrs.value) || "",
      min: (attrs && attrs.min) || "",
      max: (attrs && attrs.max) || "",
      checked: Boolean(attrs && attrs.checked),
      textContent: "",
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) { _innerHTML = String(v || ""); if (_innerHTML === "") el.children = []; },
      className: "",
      style: {
        setProperty: function (k, v) { this[k] = String(v); },
        getPropertyValue: function (k) { return this[k] || ""; }
      },
      children: [],
      parentNode: null,
      clientWidth: 320,
      width: 440,
      height: 272,
      get classList() {
        return {
          add: function (c) { classes.add(c); },
          remove: function (c) { classes.delete(c); },
          toggle: function (c, force) {
            if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
            else if (force) classes.add(c); else classes.delete(c);
          },
          contains: function (c) { return classes.has(c); }
        };
      },
      getAttribute: function (k) { return el.attrs[k] !== undefined ? el.attrs[k] : null; },
      setAttribute: function (k, v) { el.attrs[k] = String(v); },
      addEventListener: function (ev, fn) { if (!listeners[ev]) listeners[ev] = []; listeners[ev].push(fn); },
      click: function () { (listeners.click || []).forEach(function (fn) { fn({ target: el, stopPropagation: function () {}, preventDefault: function () {} }); }); },
      dispatch: function (ev, obj) { (listeners[ev] || []).forEach(function (fn) { fn(obj || { target: el, stopPropagation: function () {}, preventDefault: function () {} }); }); },
      appendChild: function (child) {
        if (child && child.tagName === "FRAG") {
          for (var fi = 0; fi < child.children.length; fi++) {
            var fc = child.children[fi];
            fc.parentNode = el;
            el.children.push(fc);
          }
          child.children = [];
          return child;
        }
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild: function () {},
      querySelector: function (sel) {
        for (var i = 0; i < el.children.length; i++) {
          if (sel === ".js-fav" || sel === ".js-send-slot" || sel === ".js-apply") return makeEl("button", "");
        }
        return makeEl("button", "");
      },
      querySelectorAll: function () { return []; },
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 440, height: 230 }; },
      getContext: function () {
        return {
          setTransform: function () {}, clearRect: function () {}, fillRect: function () {}, strokeRect: function () {},
          beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, closePath: function () {},
          stroke: function () {}, fill: function () {}, arc: function () {}, save: function () {}, restore: function () {},
          setLineDash: function () {},
          fillText: function (txt) { canvasTextLog.push(String(txt)); },
          createLinearGradient: function () { return { addColorStop: function () {} }; }
        };
      },
      closest: function () { return null; }
    };
    if (id) elements[id] = el;
    return el;
  }

  var idRe = /id="([^"]+)"/g;
  var m;
  while ((m = idRe.exec(html)) !== null) makeEl("div", m[1]);
  ["p-out-pct", "p-out-slp", "p-in-pct", "p-in-slp", "p-x1-pct", "p-y1", "p-x2-pct", "p-y2", "p-dir", "p-back-s", "lbl-back-s", "p-bnc-n", "lbl-bnc-n", "p-bnc-d", "lbl-bnc-d", "p-el-a", "lbl-el-a", "p-el-p", "lbl-el-p", "btn-mp-add", "btn-mp-reset"].forEach(function (d) {
    if (!elements[d]) makeEl("input", d);
  });
  ["graph", "settings"].forEach(function (t) { tabBtns.push(makeEl("button", "", { "data-tab": t })); });
  ["dual", "bezier", "speed", "multipoint", "back", "bounce", "elastic"].forEach(function (md) { modeBtns.push(makeEl("button", "", { "data-mode": md })); });
  ["easy-ease", "ease-in", "ease-out", "snappy", "linear", "hold"].forEach(function (q) { quickBtns.push(makeEl("button", "", { "data-quick-ease": q })); });
  ["compact", "expanded", "both", "collapsed"].forEach(function (pv) { pviewBtns.push(makeEl("button", "", { "data-pview": pv })); });
  ["aquinas", "augustinus"].forEach(function (st) { slotTargetBtns.push(makeEl("button", "", { "data-slot-target": st })); });
  ["ALL", "Essenciais", "Físicas", "Multi-Ponto", "CUSTOM", "FAV"].forEach(function (c) { catBtns.push(makeEl("button", "", { "data-cat": c })); });

  // Clean UI Accordions & toggle link
  ["theme", "layout", "visual", "engine", "hub"].forEach(function (accName, idx) {
    var card = makeEl("div", "acc-" + accName, { "data-acc": accName });
    if (idx < 2) card.classList.add("is-open");
    var head = makeEl("button", "acc-head-" + accName);
    card.appendChild(head);
    accCards.push(card);
    accHeads.push(head);
  });
  toggleLinks.push(makeEl("button", "tgl-theme-adv", { "data-drawer-target": "aq-theme-advanced-drawer" }));

  var doc = {
    readyState: "complete",
    visibilityState: "visible",
    documentElement: makeEl("html", "html"),
    head: makeEl("head", "head"),
    body: makeEl("body", "body"),
    getElementById: function (id) { return elements[id] || null; },
    createElement: function (tag) { return makeEl(tag, ""); },
    createDocumentFragment: function () { return makeEl("frag", ""); },
    querySelector: function (sel) { var im = sel.match(/^#(.+)$/); return im ? (elements[im[1]] || null) : null; },
    querySelectorAll: function (sel) {
      if (sel === ".aq-tab[data-tab]" || sel === ".aq-tab") return tabBtns;
      if (sel === ".aq-mode-btn") return modeBtns;
      if (sel === ".aq-quick-btn[data-quick-ease]") return quickBtns;
      if (sel === ".aq-pview-btn[data-pview]" || sel === ".aq-pview-btn") return pviewBtns;
      if (sel === ".aq-pview-btn[data-slot-target]") return slotTargetBtns;
      if (sel === ".aq-chip[data-cat]") return catBtns;
      if (sel === ".aq-acc-head") return accHeads;
      if (sel === ".aq-toggle-link[data-drawer-target]") return toggleLinks;
      if (sel === ".aq-section") return [elements["tab-graph"], elements["tab-settings"]];
      if (sel === ".aq-corner-orn") return [makeEl("span", "")];
      return [];
    },
    addEventListener: function (ev, fn) { if (!docListeners[ev]) docListeners[ev] = []; docListeners[ev].push(fn); }
  };

  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-sim-"));
  if (options.initialConfig) {
    var cfgDir = path.join(tmpDir, "TotusTuusMariaeHub", "data", "com.totustuusmariae.aquinas");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, "aquinas-config.json"), JSON.stringify(options.initialConfig, null, 2), "utf8");
  }

  var isolatedRequire = function (reqPath) {
    if (options.nativeExact && String(reqPath).indexOf("native-exact.js") !== -1) return { createNativeExact: function () { return options.nativeExact; } };
    var modRes = require(reqPath);
    if (String(reqPath).replace(/\\/g, "/").indexOf("aquinas-store.js") !== -1) {
      return Object.assign({}, modRes, {
        createAquinasStore: function (storeOpts) {
          return modRes.createAquinasStore(Object.assign({}, storeOpts, { baseDir: tmpDir }));
        }
      });
    }
    return modRes;
  };

  var evalCalls = [];
  var win = {
    document: doc,
    devicePixelRatio: 1,
    getComputedStyle: function () { return { getPropertyValue: function () { return ""; } }; },
    addEventListener: function (ev, fn) { if (!winListeners[ev]) winListeners[ev] = []; winListeners[ev].push(fn); },
    __adobe_cep__: {
      getSystemPath: function () { return path.join(ROOT, "plugins", "aquinas"); },
      evalScript: function (expr, cb) {
        evalCalls.push(expr);
        if (expr.indexOf("typeof $._TTM_AQUINAS") === 0) return cb("true");
        if (options.host) {
          try {
            var fnMatch = expr.match(/^\$\._TTM_AQUINAS\.([a-zA-Z0-9_]+)\(([\s\S]*)\)$/);
            if (fnMatch) {
              var fnName = fnMatch[1];
              var rawArg = fnMatch[2];
              var out;
              if (rawArg) {
                var unescaped = rawArg.slice(1, -1)
                  .replace(/\\n/g, "\n").replace(/\\r/g, "\r")
                  .replace(/\\'/g, "'").replace(/\\\\/g, "\\");
                out = options.host[fnName](unescaped);
              } else {
                out = options.host[fnName]();
              }
              return cb(out);
            }
          } catch (hostErr) {
            return cb(JSON.stringify({ ok: false, error: hostErr.message }));
          }
        }
        cb(JSON.stringify({ ok: true, data: { digest: "d0", clips: [], fps: 60 } }));
      },
      dispatchEvent: function () {},
      addEventListener: function () {}
    },
    cep_node: { require: isolatedRequire }
  };
  win.globalThis = win;

  var mod = { exports: {} };
  var sandbox = {
    window: win, document: doc, module: mod, exports: mod.exports, globalThis: win, process: process, console: console,
    Math: Math, Number: Number, String: String, Boolean: Boolean, Array: Array, Object: Object,
    RegExp: RegExp, Date: Date, JSON: JSON, Promise: Promise, Error: Error,
    isFinite: isFinite, isNaN: isNaN, encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent,
    parseFloat: parseFloat, parseInt: parseInt,
    setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: function () { return 1; }, clearInterval: function () {},
    requestAnimationFrame: function () { return 0; }, cancelAnimationFrame: function () {},
    performance: { now: function () { return 0; } }
  };

  vm.createContext(sandbox);
  vm.runInContext(themeCode, sandbox);
  vm.runInContext(searchCode, sandbox);
  vm.runInContext(curveCode, sandbox);
  vm.runInContext(exporterCode, sandbox);
  vm.runInContext(appCode, sandbox);

  function flushMicrotasks() {
    return new Promise(function (resolve) { setTimeout(resolve, 25); });
  }

  return {
    elements: elements,
    tabBtns: tabBtns,
    modeBtns: modeBtns,
    quickBtns: quickBtns,
    accHeads: accHeads,
    accCards: accCards,
    toggleLinks: toggleLinks,
    canvasTextLog: canvasTextLog,
    evalCalls: evalCalls,
    tmpDir: tmpDir,
    flushMicrotasks: flushMicrotasks,
    cleanup: function () { fs.rmSync(tmpDir, { recursive: true, force: true }); }
  };
}

test("Extreme 5: Hold-trap auto-heal on boot & EVERY curve-editing exit path", function () {
  var h = mountHeadlessAquinasPanel({
    initialConfig: { applyMode: "native_hold", density: "1frame", presetsViewMode: "both" }
  });
  try {
    // 1. Stuck native_hold persisted on disk MUST auto-heal to smart_bake on boot
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame");
    assert.equal(h.elements["sel-apply-mode"].classList.contains("is-mode-hold"), false);

    // 2. Clicking Hold enters Hold visually (select, button active, step curve label)
    h.canvasTextLog.length = 0;
    h.quickBtns[5].click(); // hold
    assert.equal(h.elements["sel-apply-mode"].value, "native_hold:1frame");
    assert.equal(h.quickBtns[5].classList.contains("is-active"), true);
    assert.equal(h.elements["sel-apply-mode"].classList.contains("is-mode-hold"), true);
    assert.equal(h.elements["aq-curve-desc"].textContent, "Hold (Degrau · 2kf)");
    assert.ok(h.canvasTextLog.some(function (t) { return t.indexOf("HOLD") !== -1; }), "Canvas must visibly render Hold step indicator");

    // 3a. Exit via Quick-Ease (Easy Ease, Ease In, Ease Out, Snappy, Linear)
    [0, 1, 2, 3, 4].forEach(function (idx) {
      h.quickBtns[5].click();
      assert.equal(h.elements["sel-apply-mode"].value, "native_hold:1frame");
      h.quickBtns[idx].click();
      assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Quick-Ease idx " + idx + " must exit Hold");
      assert.equal(h.quickBtns[5].classList.contains("is-active"), false);
    });

    // 3b. Exit via switching curve modes (Back, Bounce, Elastic, Multi-Ponto)
    [3, 4, 5, 6].forEach(function (mIdx) {
      h.quickBtns[5].click();
      h.modeBtns[mIdx].click();
      assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Mode btn idx " + mIdx + " must exit Hold");
    });

    // 3c. Exit via dragging a Bezier handle on canvas
    h.modeBtns[1].click(); // bezier
    h.quickBtns[5].click();
    assert.equal(h.elements["sel-apply-mode"].value, "native_hold:1frame");
    // P1 default is (0.42, 0.0) in 440x230 canvas (PAD_X=28, innerW=384, PAD_TOP=30, innerH=170, bounds -0.10..1.10)
    var p1X = 28 + 0.42 * 384;
    var p1Y = 30 + (1 - (0 - (-0.10)) / 1.20) * 170;
    h.elements["aq-canvas"].dispatch("pointerdown", { clientX: p1X, clientY: p1Y, button: 0, shiftKey: false, pointerId: 1 });
    h.elements["aq-canvas"].dispatch("pointermove", { clientX: p1X + 40, clientY: p1Y - 25, shiftKey: false, pointerId: 1 });
    h.elements["aq-canvas"].dispatch("pointerup", { pointerId: 1 });
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Dragging Bezier handle must exit Hold");

    // 3d. Exit via editing Saída (%) numeric input
    h.quickBtns[5].click();
    h.elements["p-x1-pct"].value = "65";
    h.elements["p-x1-pct"].dispatch("input", { target: h.elements["p-x1-pct"] });
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Editing Saída (%) must exit Hold");

    // 3e. Exit via clicking a Slot button (first slot in Essenciais)
    h.quickBtns[5].click();
    var slotChildren = h.elements["aq-slots-grid"].children;
    assert.ok(slotChildren.length > 0);
    slotChildren[0].click();
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Clicking a Slot must exit Hold");

    // 3f. Exit via clicking a Preset card
    h.quickBtns[5].click();
    var presetChildren = h.elements["aq-presets-grid"].children;
    assert.ok(presetChildren.length > 0);
    presetChildren[0].click();
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Clicking a Preset card must exit Hold");

    // 3g. Exit via Copy -> Hold -> Paste
    h.elements["btn-copy-curve"].click();
    h.quickBtns[5].click();
    h.elements["btn-paste-curve"].click();
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Pasting a curve must exit Hold");

    // 4. Switching to Bounce while in native_bezier MUST switch to smart_bake (cannot represent Bounce natively)
    h.elements["sel-apply-mode"].value = "native_bezier:1frame";
    h.elements["sel-apply-mode"].dispatch("change", { target: h.elements["sel-apply-mode"] });
    assert.equal(h.elements["sel-apply-mode"].classList.contains("is-mode-native"), true);
    h.modeBtns[5].click(); // bounce
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame", "Bounce must auto-fallback out of native_bezier");
  } finally {
    h.cleanup();
  }
});

test("Extreme 6: Full multi-clip Premiere Pro editing session (Panel + live PPRO.jsx VM)", async function () {
  var endSubTick = "914711616000000"; // ~1.0s past 3600s
  var scaleParam = makeMockParam("Scale Width", [
    { ticks: "914457600000000", value: 100 },
    { ticks: endSubTick, value: 130 }
  ]);
  var rotParam = makeMockParam("Rotation", [
    { ticks: "914457600000000", value: 0 },
    { ticks: endSubTick, value: 15 }
  ]);
  var posParam = makeMockParam("Position", [
    { ticks: "0", value: [0.5, 0.5] },
    { ticks: String(TB_60 * 30), value: [0.5, 0.3] }
  ]);
  var opacParam = makeMockParam("Opacity", [
    { ticks: "0", value: 0 },
    { ticks: String(TB_60 * 30), value: 100 }
  ]);
  var blend1 = makeMockParam("Blend Mode", [{ ticks: "0", value: 18 }, { ticks: String(TB_60 * 30), value: 18 }]);
  var blend2 = makeMockParam("Blend Mode", [{ ticks: "0", value: 0 }, { ticks: String(TB_60 * 30), value: 0 }]);

  var pngClip = {
    nodeId: "png-hero",
    name: "Samuel-3-apontando.png",
    mediaType: "Video",
    inPoint: { seconds: 3600, ticks: "914457600000000" },
    outPoint: { seconds: 3602, ticks: String(3602 * TICKS_PER_SEC) },
    start: { seconds: 25, ticks: String(25 * TICKS_PER_SEC) },
    end: { seconds: 27, ticks: String(27 * TICKS_PER_SEC) },
    projectItem: { getMediaPath: function () { return "media/Samuel-3-apontando.png"; } },
    components: [{ matchName: "AE.ADBE Motion", displayName: "Motion", properties: [scaleParam, rotParam] }]
  };
  var vidClip = {
    nodeId: "vid-broll",
    name: "Broll.mp4",
    mediaType: "Video",
    inPoint: { seconds: 0, ticks: "0" },
    outPoint: { seconds: 1, ticks: String(TICKS_PER_SEC) },
    start: { seconds: 27, ticks: String(27 * TICKS_PER_SEC) },
    end: { seconds: 28, ticks: String(28 * TICKS_PER_SEC) },
    components: [
      { matchName: "AE.ADBE Motion", displayName: "Motion", properties: [posParam] },
      { matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: [opacParam, blend1, blend2] }
    ]
  };

  var host = loadHost({
    sequenceID: "seq-edit",
    name: "TIMELINE",
    timebase: String(TB_60),
    getSelection: function () { return [pngClip, vidClip]; },
    getPlayerPosition: function () { return { seconds: 25.3, ticks: String(Math.round(25.3 * TICKS_PER_SEC)) }; },
    videoTracks: [{ clips: [pngClip, vidClip] }],
    audioTracks: []
  });

  var h = mountHeadlessAquinasPanel({ host: host });
  try {
    // 1. Inspect both selected clips
    h.elements["btn-refresh"].click();
    await h.flushMicrotasks();
    assert.ok(h.elements["aq-status"].textContent.indexOf("Pronto:") !== -1);
    assert.ok(h.elements["aq-sel-summary"].textContent.indexOf("2 clipe(s)") !== -1);

    // 2. Apply Hold via Quick-Ease -> ALL selected spans become 2 keyframes with interp=4
    h.quickBtns[5].click(); // hold
    h.elements["btn-apply-curve"].click();
    await h.flushMicrotasks();
    assert.equal(scaleParam._keys.length, 2);
    assert.equal(scaleParam._keys[0].interp, 4);
    assert.equal(scaleParam._keys[1].interp, 4);
    assert.equal(posParam._keys.length, 2);
    assert.equal(posParam._keys[0].interp, 4);
    assert.equal(blend2._keys[0].interp, 0, "Duplicate Blend Mode (=0 Color) MUST remain untouched");

    // 3. Click Snappy WITHOUT manually touching #sel-apply-mode -> MUST exit Hold and bake smooth keys!
    scaleParam._updateUILog.length = 0;
    h.quickBtns[3].click(); // snappy
    assert.equal(h.elements["sel-apply-mode"].value, "smart_bake:1frame");
    h.elements["btn-apply-curve"].click();
    await h.flushMicrotasks();
    assert.ok(scaleParam._keys.length > 30, "Snappy must bake smooth interior keyframes, got " + scaleParam._keys.length);
    assert.ok(scaleParam._keys.every(function (k) { return k.interp === 0; }), "Zero Hold keyframes may remain after Snappy!");
    assert.equal(scaleParam._keys[0].time.ticks, "914457600000000");
    assert.equal(scaleParam._keys[scaleParam._keys.length - 1].time.ticks, endSubTick);
    assert.ok(posParam._keys.length > 15, "2D Position must also receive baked smooth keys");
    assert.ok(opacParam._keys.length > 15, "Opacity must also receive baked smooth keys");

    // 4. Switch to Bounce and apply (Smart Re-edit) -> replaces Snappy cleanly, includes overshoot > 130? (Out bounce stays <=130, check curve shape)
    h.modeBtns[5].click(); // bounce
    h.elements["btn-apply-curve"].click();
    await h.flushMicrotasks();
    assert.ok(scaleParam._keys.length > 30);
    assert.ok(scaleParam._keys.every(function (k) { return k.interp === 0; }));
    assert.equal(scaleParam._keys[0].value, 100);
    assert.equal(scaleParam._keys[scaleParam._keys.length - 1].value, 130);

    // 5. Click Limpar (Linear) -> restores exact 2 linear keys across all spans
    h.elements["btn-unbake"].click();
    await h.flushMicrotasks();
    assert.equal(scaleParam._keys.length, 2);
    assert.equal(scaleParam._keys[0].interp, 0);
    assert.equal(scaleParam._keys[1].interp, 0);
    assert.equal(rotParam._keys.length, 2);
    assert.equal(posParam._keys.length, 2);
    assert.equal(opacParam._keys.length, 2);

    // 6. Explicitly select Native 2kf: Bezier -> applies exact 2 keys with interp=5
    h.modeBtns[1].click(); // bezier
    h.elements["sel-apply-mode"].value = "native_bezier:1frame";
    h.elements["sel-apply-mode"].dispatch("change", { target: h.elements["sel-apply-mode"] });
    h.elements["btn-apply-curve"].click();
    await h.flushMicrotasks();
    assert.equal(scaleParam._keys.length, 2);
    assert.equal(scaleParam._keys[0].interp, 5);
    assert.equal(scaleParam._keys[1].interp, 5);

    // 7. Config tab Clean UI Accordions & inner art drawer toggle cleanly
    h.tabBtns[1].click(); // settings
    assert.equal(h.accCards[0].classList.contains("is-open"), true);
    assert.equal(h.accCards[2].classList.contains("is-open"), false);
    h.accHeads[2].click(); // open visual accordion
    assert.equal(h.accCards[2].classList.contains("is-open"), true);
    h.accHeads[0].click(); // close theme accordion
    assert.equal(h.accCards[0].classList.contains("is-open"), false);
    h.toggleLinks[0].click(); // open inner arts & HEX drawer
    assert.equal(h.elements["aq-theme-advanced-drawer"].classList.contains("is-open"), true);
  } finally {
    h.cleanup();
  }
});

test("Extreme 7: Live keyframe value mutation across ALL effects, ALL curve modes & HUB Bus (never reverts to stale cached value)", async function () {
  var t0 = "914457600000000"; // 3600s
  var t1 = "914609961600000"; // 3600.6s (~36 frames at 60fps, matching p1/p2)

  var scaleWidth = makeMockParam("Scale Width", [{ ticks: t0, value: 100 }, { ticks: t1, value: 155 }]);
  var scaleHeight = makeMockParam("Scale Height", [{ ticks: t0, value: 100 }, { ticks: t1, value: 100 }]);
  var position = makeMockParam("Position", [{ ticks: t0, value: [0.5, 0.597] }, { ticks: t1, value: [0.5, 0.35] }]);
  var rotation = makeMockParam("Rotation", [{ ticks: t0, value: 0 }, { ticks: t1, value: 45 }]);
  var anchorPt = makeMockParam("Anchor Point", [{ ticks: t0, value: [0.5, 0.5] }, { ticks: t1, value: [0.4, 0.6] }]);
  var opacity = makeMockParam("Opacity", [{ ticks: t0, value: 0 }, { ticks: t1, value: 100 }]);
  var blend1 = makeMockParam("Blend Mode", [{ ticks: t0, value: 18 }, { ticks: t1, value: 18 }]);
  var blend2 = makeMockParam("Blend Mode", [{ ticks: t0, value: 0 }, { ticks: t1, value: 0 }]);
  var skew = makeMockParam("Skew", [{ ticks: t0, value: 0 }, { ticks: t1, value: 20 }]);
  var blur = makeMockParam("Blurriness", [{ ticks: t0, value: 0 }, { ticks: t1, value: 40 }]);
  var cropLeft = makeMockParam("Crop Left", [{ ticks: t0, value: 0 }, { ticks: t1, value: 25 }]);
  var shadowDist = makeMockParam("Distance", [{ ticks: t0, value: 0 }, { ticks: t1, value: 15 }]);
  var shadowSoft = makeMockParam("Softness", [{ ticks: t0, value: 0 }, { ticks: t1, value: 10 }]);
  var vec4 = makeMockParam("Tint4D", [{ ticks: t0, value: [0.1, 0.2, 0.3, 1.0] }, { ticks: t1, value: [0.8, 0.9, 1.0, 1.0] }]);
  var audioLevel = makeMockParam("Level", [{ ticks: t0, value: 0.5 }, { ticks: t1, value: 1.0 }]);

  var videoClip = {
    nodeId: "all-fx-video",
    name: "Gusta-0-base.png",
    mediaType: "Video",
    inPoint: { seconds: 3600, ticks: t0 },
    outPoint: { seconds: 3601, ticks: String(3601 * TICKS_PER_SEC) },
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 1, ticks: String(TICKS_PER_SEC) },
    projectItem: { getMediaPath: function () { return "media/Gusta-0-base.png"; } },
    components: [
      { matchName: "AE.ADBE Motion", displayName: "Motion", properties: [scaleWidth, scaleHeight, position, rotation, anchorPt] },
      { matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: [opacity, blend1, blend2] },
      { matchName: "AE.ADBE Geometry2", displayName: "Transform", properties: [skew] },
      { matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", properties: [blur] },
      { matchName: "AE.ADBE Crop", displayName: "Crop", properties: [cropLeft] },
      { matchName: "AE.ADBE Drop Shadow", displayName: "Drop Shadow", properties: [shadowDist, shadowSoft] },
      { matchName: "Custom.Vec4", displayName: "Vec4", properties: [vec4] }
    ]
  };
  var audioClip = {
    nodeId: "all-fx-audio",
    name: "Voz.wav",
    mediaType: "Audio",
    inPoint: { seconds: 3600, ticks: t0 },
    outPoint: { seconds: 3601, ticks: String(3601 * TICKS_PER_SEC) },
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 1, ticks: String(TICKS_PER_SEC) },
    components: [
      { matchName: "Volume", displayName: "Volume", properties: [audioLevel] }
    ]
  };

  var host = loadHost({
    sequenceID: "seq-all-fx",
    name: "TIMELINE",
    timebase: String(TB_60),
    getSelection: function () { return [videoClip, audioClip]; },
    getPlayerPosition: function () { return { seconds: 0.6, ticks: String(Math.round(0.6 * TICKS_PER_SEC)) }; },
    videoTracks: [{ clips: [videoClip] }],
    audioTracks: [{ clips: [audioClip] }]
  });

  // Digest MUST change on pure value edits (same count & timestamps)
  var dBefore = JSON.parse(host.getSelectionDigest()).data.digest;

  var h = mountHeadlessAquinasPanel({ host: host });
  try {
    h.elements["btn-refresh"].click();
    await h.flushMicrotasks();

    // Initial curve bake saves old endValue (155) into baked-spans.json
    h.elements["sel-apply-mode"].value = "smart_bake:2frames";
    h.elements["sel-apply-mode"].dispatch("change", { target: h.elements["sel-apply-mode"] });
    h.quickBtns[3].click(); // snappy
    h.elements["btn-apply-curve"].click();
    await h.flushMicrotasks();
    assert.equal(scaleWidth._keys[scaleWidth._keys.length - 1].value, 155);

    // Now simulate user editing values directly in Effect Controls (like p1: 155 -> 280!)
    function setEndVal(param, newVal) {
      param._keys[param._keys.length - 1].value = Array.isArray(newVal) ? newVal.slice() : newVal;
    }
    setEndVal(scaleWidth, 280);
    setEndVal(position, [0.75, 0.25]);
    setEndVal(rotation, -90);
    setEndVal(anchorPt, [0.2, 0.8]);
    setEndVal(opacity, 65);
    setEndVal(skew, -35);
    setEndVal(blur, 120);
    setEndVal(cropLeft, 50);
    setEndVal(shadowDist, 40);
    setEndVal(shadowSoft, 30);
    setEndVal(vec4, [0.4, 0.5, 0.6, 1.0]);
    setEndVal(audioLevel, 0.2);

    var dAfter = JSON.parse(host.getSelectionDigest()).data.digest;
    assert.notEqual(dAfter, dBefore, "getSelectionDigest MUST change when only keyframe values change!");

    // Set a custom unapplied curve (5% / 99%) and trigger apply across EVERY mode WITHOUT clicking btn-refresh!
    h.elements["p-x1-pct"].value = "5";
    h.elements["p-x1-pct"].dispatch("input", { target: h.elements["p-x1-pct"] });
    h.elements["p-x2-pct"].value = "99";
    h.elements["p-x2-pct"].dispatch("input", { target: h.elements["p-x2-pct"] });

    function assertAllNewValuesPreserved(ctxLabel) {
      function norm(v) { return Array.isArray(v) ? Array.from(v) : v; }
      assert.equal(scaleWidth._keys[scaleWidth._keys.length - 1].value, 280, ctxLabel + ": Scale Width reverted!");
      assert.deepEqual(norm(position._keys[position._keys.length - 1].value), [0.75, 0.25], ctxLabel + ": Position reverted!");
      assert.equal(rotation._keys[rotation._keys.length - 1].value, -90, ctxLabel + ": Rotation reverted!");
      assert.deepEqual(norm(anchorPt._keys[anchorPt._keys.length - 1].value), [0.2, 0.8], ctxLabel + ": Anchor Point reverted!");
      assert.equal(opacity._keys[opacity._keys.length - 1].value, 65, ctxLabel + ": Opacity reverted!");
      assert.equal(skew._keys[skew._keys.length - 1].value, -35, ctxLabel + ": Skew reverted!");
      assert.equal(blur._keys[blur._keys.length - 1].value, 120, ctxLabel + ": Blurriness reverted!");
      assert.equal(cropLeft._keys[cropLeft._keys.length - 1].value, 50, ctxLabel + ": Crop Left reverted!");
      assert.equal(shadowDist._keys[shadowDist._keys.length - 1].value, 40, ctxLabel + ": Distance reverted!");
      assert.equal(shadowSoft._keys[shadowSoft._keys.length - 1].value, 30, ctxLabel + ": Softness reverted!");
      assert.deepEqual(norm(vec4._keys[vec4._keys.length - 1].value), [0.4, 0.5, 0.6, 1.0], ctxLabel + ": Vec4 reverted!");
      assert.equal(audioLevel._keys[audioLevel._keys.length - 1].value, 0.2, ctxLabel + ": Audio Level reverted!");
      assert.equal(blend2._keys[0].value, 0, ctxLabel + ": Duplicate Blend Mode must stay untouched!");
    }

    // Apply via EVERY mode & applyMode variant
    var testModes = [
      { btn: 0, applyMode: "smart_bake:2frames", label: "Duplo 2f" },
      { btn: 1, applyMode: "smart_bake:1frame", label: "Bezier 1f" },
      { btn: 2, applyMode: "smart_bake:adaptive", label: "Velocidade Adaptive" },
      { btn: 3, applyMode: "smart_bake:1frame", label: "Multi-Ponto 1f" },
      { btn: 4, applyMode: "smart_bake:2frames", label: "Back 2f" },
      { btn: 5, applyMode: "smart_bake:2frames", label: "Bounce 2f" },
      { btn: 6, applyMode: "smart_bake:2frames", label: "Elastic 2f" },
      { btn: 1, applyMode: "native_bezier:1frame", label: "Native 2kf Bezier" },
      { btn: 1, applyMode: "native_ease_out:1frame", label: "Native 2kf EaseOut" },
      { btn: 1, applyMode: "native_ease_in:1frame", label: "Native 2kf EaseIn" },
      { btn: 1, applyMode: "native_hold:1frame", label: "Native 2kf Hold" }
    ];
    for (var mi = 0; mi < testModes.length; mi++) {
      var tm = testModes[mi];
      h.modeBtns[tm.btn].click();
      h.elements["sel-apply-mode"].value = tm.applyMode;
      h.elements["sel-apply-mode"].dispatch("change", { target: h.elements["sel-apply-mode"] });
      h.elements["btn-apply-curve"].click();
      await h.flushMicrotasks();
      assertAllNewValuesPreserved(tm.label);
    }

    // Unbake (Limpar) preserves 280 and all edited values too!
    h.elements["btn-unbake"].click();
    await h.flushMicrotasks();
    assertAllNewValuesPreserved("Unbake");
    assert.equal(scaleWidth._keys.length, 2);

    // Preset / .prfpset drawer sync picks up live 280
    h.elements["btn-refresh"].click();
    await h.flushMicrotasks();
    h.elements["aq-prfpset-drawer"].style.display = "none";
    h.elements["btn-prfpset-toggle"].click();
    assert.equal(h.elements["inp-prfpset-end"].value, "280");
  } finally {
    h.cleanup();
  }
});

test("Extreme 8: Global Ctrl+Z Undo (PPRO.jsx multi-step stack + coupled Augustinus/Aquinas HUB Undo Bus)", async function () {
  var t0 = "914457600000000";
  var t1 = "914711616000000"; // 1.0s at 60fps
  var scaleParam = makeMockParam("Scale Width", [{ ticks: t0, value: 100 }, { ticks: t1, value: 280 }]);
  var clip = {
    nodeId: "undo-clip",
    name: "Hero.png",
    mediaType: "Video",
    inPoint: { seconds: 3600, ticks: t0 },
    outPoint: { seconds: 3601, ticks: t1 },
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 1, ticks: String(TICKS_PER_SEC) },
    components: [{ matchName: "AE.ADBE Motion", displayName: "Motion", properties: [scaleParam] }]
  };
  var host = loadHost({
    sequenceID: "seq-undo",
    name: "UNDO",
    timebase: String(TB_60),
    getSelection: function () { return [clip]; },
    getPlayerPosition: function () { return { seconds: 0, ticks: "0" }; },
    videoTracks: [{ clips: [clip] }],
    audioTracks: []
  });

  // 1. Multi-step PPRO.jsx undoLastApply: linear (2kf) -> Snappy (61kf) -> Bounce (61kf) -> Ctrl+Z (Snappy) -> Ctrl+Z (linear 2kf 100->280)
  var sp = { startSec: 3600, endSec: 3601, startTicks: t0, endTicks: t1, startValue: 100, endValue: 280 };
  var snappy = curveEngine.bakeSpanKeyframes(sp, { type: "bezier", x1: 0.8, y1: 0, x2: 0.2, y2: 1 }, { fps: 60, timebaseTicks: TB_60, density: "1frame" });
  var bounce = curveEngine.bakeSpanKeyframes(sp, { type: "bounce", direction: "out", bounces: 3, decay: 0.45 }, { fps: 60, timebaseTicks: TB_60, density: "1frame" });

  var r1 = JSON.parse(host.applyBakedSpans(JSON.stringify({ undoLabel: "Snappy", operations: [{ clipUid: "undo-clip", compIndex: 0, compMatchName: "AE.ADBE Motion", propIndex: 0, propDisplayName: "Scale Width", startSec: 3600, endSec: 3601, startTicks: t0, endTicks: t1, startValue: 100, endValue: 280, mode: "smart_bake", keys: snappy.keys }] })));
  assert.equal(r1.ok, true);
  assert.equal(r1.data.undoStackCount, 1);
  var snappyMidVal = scaleParam._keys[Math.floor(scaleParam._keys.length / 2)].value;

  var r2 = JSON.parse(host.applyBakedSpans(JSON.stringify({ undoLabel: "Bounce", operations: [{ clipUid: "undo-clip", compIndex: 0, compMatchName: "AE.ADBE Motion", propIndex: 0, propDisplayName: "Scale Width", startSec: 3600, endSec: 3601, startTicks: t0, endTicks: t1, startValue: 100, endValue: 280, mode: "smart_bake", keys: bounce.keys }] })));
  assert.equal(r2.ok, true);
  assert.equal(r2.data.undoStackCount, 2);

  scaleParam._updateUILog.length = 0;
  var u1 = JSON.parse(host.undoLastApply());
  assert.equal(u1.ok, true);
  assert.equal(u1.data.undoneLabel, "Bounce");
  assert.equal(u1.data.remainingUndoCount, 1);
  assert.equal(scaleParam._keys.length, snappy.keys.length);
  assert.equal(scaleParam._keys[Math.floor(scaleParam._keys.length / 2)].value, snappyMidVal);
  assert.equal(scaleParam._updateUILog.filter(Boolean).length, 2, "undoLastApply must flush updateUI=true on final setValueAtKey and final setInterpolationTypeAtKey");

  var u2 = JSON.parse(host.undoLastApply());
  assert.equal(u2.ok, true);
  assert.equal(u2.data.undoneLabel, "Snappy");
  assert.equal(u2.data.remainingUndoCount, 0);
  assert.equal(scaleParam._keys.length, 2);
  assert.equal(scaleParam._keys[0].value, 100);
  assert.equal(scaleParam._keys[1].value, 280);
  assert.equal(scaleParam._keys[0].interp, 0);
  assert.equal(scaleParam._keys[1].interp, 0);
  assert.equal(scaleParam._keys[0].time.ticks, t0);
  assert.equal(scaleParam._keys[1].time.ticks, t1);

  // 2. Coupled HUB Undo Bus test across Aquinas bg/app.js + Augustinus bg/app.js event contract
  var aqBgCode = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "bg", "app.js"), "utf8");
  var busListeners = {};
  var busDispatched = [];
  var tmpBusDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-hub-undo-"));
  try {
    var aqCep = {
      getSystemPath: function () { return path.join(ROOT, "plugins", "aquinas"); },
      evalScript: function (expr, cb) {
        if (expr.indexOf("typeof $._TTM_AQUINAS") === 0) return cb("true");
        var fm = expr.match(/^\$\._TTM_AQUINAS\.([a-zA-Z0-9_]+)\(([\s\S]*)\)$/);
        if (fm) {
          var arg = fm[2] ? fm[2].slice(1, -1).replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\'/g, "'").replace(/\\\\/g, "\\") : undefined;
          return cb(arg !== undefined ? host[fm[1]](arg) : host[fm[1]]());
        }
        cb(JSON.stringify({ ok: false, error: "bad expr" }));
      },
      addEventListener: function (ev, fn) { if (!busListeners[ev]) busListeners[ev] = []; busListeners[ev].push(fn); },
      dispatchEvent: function (evObj) { busDispatched.push(evObj); }
    };
    var isoReq = function (rp) {
      var res = require(rp);
      if (String(rp).replace(/\\/g, "/").indexOf("aquinas-store.js") !== -1) {
        return Object.assign({}, res, {
          createAquinasStore: function (o) { return res.createAquinasStore(Object.assign({}, o, { baseDir: tmpBusDir })); }
        });
      }
      return res;
    };
    var aqWin = { __adobe_cep__: aqCep, addEventListener: function () {}, cep_node: { require: isoReq } };
    var aqCtx = vm.createContext({
      window: aqWin, require: isoReq, process: process, console: console, __dirname: path.join(ROOT, "plugins", "aquinas", "client", "bg"),
      setTimeout: function () { return 0; }, clearTimeout: function () {}, Promise: Promise, Date: Date, Math: Math, JSON: JSON, Object: Object, Array: Array, String: String, Number: Number, Boolean: Boolean
    });
    vm.runInContext(aqBgCode, aqCtx);

    // Apply via HUB Bus command (preset-ease-in-out)
    var cmdEv = "com.totustuusmariae.hub.cmd.com.totustuusmariae.aquinas.preset-ease-in-out";
    assert.ok(busListeners[cmdEv] && busListeners[cmdEv].length > 0);
    busListeners[cmdEv][0]({ data: "{}" });
    await new Promise(function (r) { setTimeout(r, 40); });
    assert.ok(scaleParam._keys.length > 20, "HUB Bus must apply curve");
    assert.equal(scaleParam._keys[scaleParam._keys.length - 1].value, 280);
    assert.ok(busDispatched.some(function (e) { return e.type === "com.totustuusmariae.hub.undo.armed"; }), "HUB Bus apply must arm global Ctrl+Z!");

    // Trigger global Undo delegation (simulating Augustinus POST /api/undo firing hub.undo.execute)
    var execEv = "com.totustuusmariae.hub.undo.execute";
    assert.ok(busListeners[execEv] && busListeners[execEv].length > 0);
    busListeners[execEv][0]({ data: JSON.stringify({ pluginId: "com.totustuusmariae.aquinas", label: "Aquinas: Ease In Out" }) });
    await new Promise(function (r) { setTimeout(r, 40); });
    assert.equal(scaleParam._keys.length, 2, "Global HUB Ctrl+Z must restore original 2 keyframes!");
    assert.equal(scaleParam._keys[0].value, 100);
    assert.equal(scaleParam._keys[1].value, 280);
    assert.ok(busDispatched.some(function (e) {
      if (e.type !== "com.totustuusmariae.aquinas.stateChanged") return false;
      var parsed = JSON.parse(e.data || "{}");
      return parsed.source === "undo";
    }));
  } finally {
    fs.rmSync(tmpBusDir, { recursive: true, force: true });
  }
});

test("Extreme 9: Elastic 0..2.5 slider fill, .aq-field-head labels, Quick Save + Rename, filter order & persistent undo fallback", async function () {
  var aqHtml = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "index.html"), "utf8");
  var aqCss = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "panel.css"), "utf8");

  // 1. Filter chip order: CUSTOM ("Meus Presets") MUST appear immediately after ALL ("Todos")
  var allIdx = aqHtml.indexOf('data-cat="ALL"');
  var customIdx = aqHtml.indexOf('data-cat="CUSTOM"');
  var essIdx = aqHtml.indexOf('data-cat="Essenciais"');
  assert.ok(allIdx !== -1 && customIdx > allIdx && essIdx > customIdx, "CUSTOM chip must be right after ALL");
  assert.ok(aqHtml.indexOf('id="btn-quick-save-preset"') !== -1);
  assert.ok(aqCss.indexOf(".aq-field-head") !== -1);
  assert.ok(aqCss.indexOf("--aq-pct") !== -1);

  // 2. Elastic slider min=0, --aq-pct zero at min and 100% at max, and .aq-field-head used on dynamic controls
  var h = mountHeadlessAquinasPanel();
  try {
    h.modeBtns[6].click(); // elastic
    var pcHtml = h.elements["aq-param-controls"].innerHTML;
    assert.ok(pcHtml.indexOf('min="0"') !== -1, "Elastic amplitude slider must have min=0");
    assert.ok(pcHtml.indexOf("aq-field-head") !== -1, "Elastic controls must use .aq-field-head");

    var elA = h.elements["p-el-a"];
    elA.min = "0"; elA.max = "2.5"; elA.value = "0";
    elA.dispatch("input", { target: elA });
    assert.equal(elA.style.getPropertyValue("--aq-pct"), "0.0%", "Elastic amplitude at 0 must have 0% track fill");
    assert.equal(h.elements["lbl-el-a"].textContent, "0.00");

    elA.value = "2.5";
    elA.dispatch("input", { target: elA });
    assert.equal(elA.style.getPropertyValue("--aq-pct"), "100.0%", "Elastic amplitude at max must have 100% track fill");

    var elP = h.elements["p-el-p"];
    elP.min = "0.1"; elP.max = "1.0"; elP.value = "0.1";
    elP.dispatch("input", { target: elP });
    assert.equal(elP.style.getPropertyValue("--aq-pct"), "0.0%", "Elastic period at min must have 0% track fill");

    // 3. Back and Bounce controls also use .aq-field-head
    h.modeBtns[4].click(); // back
    assert.ok(h.elements["aq-param-controls"].innerHTML.indexOf("aq-field-head") !== -1);
    h.modeBtns[5].click(); // bounce
    assert.ok(h.elements["aq-param-controls"].innerHTML.indexOf("aq-field-head") !== -1);

    // 4. Quick Save creates auto-named preset in "Meus Presets" and deduplicates repeated clicks
    h.modeBtns[1].click(); // bezier
    h.elements["btn-quick-save-preset"].click();
    assert.ok(h.elements["aq-status"].textContent.indexOf("Curva salva em Meus Presets") !== -1);
    h.elements["btn-quick-save-preset"].click();
    assert.ok(h.elements["aq-status"].textContent.indexOf(" 2\"") !== -1, "Second quick save must deduplicate name with ' 2'");
  } finally {
    h.cleanup();
  }

  // 5. Store renameCustomPreset + slot sync + security rejection + undo history persistence
  var tmpStoreDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-e9-"));
  try {
    var st = aquinasStoreMod.createAquinasStore({ core: core, curveEngine: curveEngine, baseDir: tmpStoreDir });
    var saved = st.saveCustomPreset({ name: "Auto Name", category: "Meus Presets", curve: { type: "elastic", direction: "out", amplitude: 0.7, period: 0.3 } });
    assert.equal(saved.ok, true);
    var sb = st.getSlotBanks();
    sb.banks[0].slots[0] = { code: "AUTO", label: "Auto Name", presetId: saved.preset.id, empty: false, curve: saved.preset.curve };
    assert.equal(st.saveSlotBanks(sb).ok, true);

    assert.equal(st.renameCustomPreset("linear", "Hack").ok, false);
    assert.equal(st.renameCustomPreset(saved.preset.id, "   ").ok, false);
    var renamed = st.renameCustomPreset(saved.preset.id, "Elastic Sacro");
    assert.equal(renamed.ok, true);
    assert.equal(renamed.preset.name, "Elastic Sacro");
    assert.equal(st.getSlotBanks().banks[0].slots[0].label, "Elastic Sacro", "Renaming preset must sync slot label");

    // Undo history persistence + prototype-pollution rejection
    assert.equal(st.pushUndoEntry(JSON.parse('{"label":"x","items":[{}],"__proto__":{"bad":1}}')).ok, false);
    assert.equal(st.pushUndoEntry({ label: "x", items: [] }).ok, false);
    var pushed = st.pushUndoEntry({ label: "Test Curve", items: [{ clipUid: "c1", keys: [] }] });
    assert.equal(pushed.ok, true);
    assert.equal(st.peekUndoCount(), 1);
    var popped = st.popUndoEntry();
    assert.equal(popped.label, "Test Curve");
    assert.equal(st.peekUndoCount(), 0);
  } finally {
    fs.rmSync(tmpStoreDir, { recursive: true, force: true });
  }

  // 6. PPRO.jsx undoLastApply recovers via fallbackEntry when in-memory stack is empty AND finds deselected clip by ticks/name
  var t0 = "914457600000000";
  var t1 = "914711616000000";
  var scaleP = makeMockParam("Scale Width", [{ ticks: t0, value: 100 }, { ticks: t1, value: 220 }]);
  var targetClip = {
    nodeId: "moved-uid",
    name: "Hero.png",
    mediaType: "Video",
    inPoint: { seconds: 3600, ticks: t0 },
    outPoint: { seconds: 3601, ticks: t1 },
    start: { seconds: 10, ticks: String(10 * TICKS_PER_SEC) },
    end: { seconds: 11, ticks: String(11 * TICKS_PER_SEC) },
    components: [{ matchName: "AE.ADBE Motion", displayName: "Motion", properties: [scaleP] }]
  };
  var host1 = loadHost({
    sequenceID: "seq-fb",
    name: "FB",
    timebase: String(TB_60),
    getSelection: function () { return [targetClip]; },
    getPlayerPosition: function () { return { seconds: 10, ticks: String(10 * TICKS_PER_SEC) }; },
    videoTracks: [{ clips: [targetClip] }],
    audioTracks: []
  });
  var spFb = { startSec: 3600, endSec: 3601, startTicks: t0, endTicks: t1, startValue: 100, endValue: 220 };
  var bakedFb = curveEngine.bakeSpanKeyframes(spFb, { type: "bezier", x1: 0.8, y1: 0, x2: 0.2, y2: 1 }, { fps: 60, timebaseTicks: TB_60, density: "1frame" });
  var appRes = JSON.parse(host1.applyBakedSpans(JSON.stringify({
    undoLabel: "Snappy",
    operations: [{ clipUid: "moved-uid", compIndex: 0, compMatchName: "AE.ADBE Motion", propIndex: 0, propDisplayName: "Scale Width", startSec: 3600, endSec: 3601, startTicks: t0, endTicks: t1, startValue: 100, endValue: 220, mode: "smart_bake", keys: bakedFb.keys }]
  })));
  assert.equal(appRes.ok, true);
  assert.equal(appRes.data.undoCaptured, true);
  assert.ok(appRes.data.undoEntry && appRes.data.undoEntry.items.length === 1);
  assert.equal(appRes.data.undoEntry.items[0].clipName, "Hero.png");

  // Simulate brand new ExtendScript engine (empty $._TTM_AQUINAS_UNDO_STACK), clip DESELECTED and UID changed
  targetClip.nodeId = "new-uid-after-reload";
  var host2 = loadHost({
    sequenceID: "seq-fb",
    name: "FB",
    timebase: String(TB_60),
    getSelection: function () { return []; },
    getPlayerPosition: function () { return { seconds: 10, ticks: String(10 * TICKS_PER_SEC) }; },
    videoTracks: [{ clips: [targetClip] }],
    audioTracks: []
  });
  scaleP._updateUILog.length = 0;
  var undoFb = JSON.parse(host2.undoLastApply(JSON.stringify({ fallbackEntry: appRes.data.undoEntry })));
  assert.equal(undoFb.ok, true, "fallbackEntry undo must succeed even across reloaded ExtendScript engine");
  assert.equal(undoFb.data.restoredSpans, 1);
  assert.ok(undoFb.data.removedKeys > 30);
  assert.equal(scaleP._keys.length, 2);
  assert.equal(scaleP._keys[0].value, 100);
  assert.equal(scaleP._keys[1].value, 220);
  assert.equal(scaleP._updateUILog.filter(Boolean).length, 2, "undoLastApply must flush updateUI=true on final setValueAtKey and final setInterpolationTypeAtKey");

  // Undo returning restoredSpans === 0 MUST return ok: false
  var missEntry = JSON.parse(JSON.stringify(appRes.data.undoEntry));
  missEntry.items[0].clipUid = "nonexistent";
  missEntry.items[0].clipStartTicks = "999";
  missEntry.items[0].clipEndTicks = "1999";
  var undoMiss = JSON.parse(host2.undoLastApply(JSON.stringify({ fallbackEntry: missEntry })));
  assert.equal(undoMiss.ok, false);
});

test("Extreme 9: Curva nativa exata no painel — só keyframes do usuário, Bounce cai no modo com keyframes e o modo escolhido fica", async function () {
  var secs = function (s) { return { seconds: s, ticks: String(s * TICKS_PER_SEC) }; };
  var scale = makeMockParam("Scale", [{ timeSec: 1, value: 100 }, { timeSec: 2, value: 150 }, { timeSec: 3, value: 120 }]);
  var rot = makeMockParam("Rotation", [{ timeSec: 1, value: 0 }, { timeSec: 2, value: 45 }]);
  var clip = { nodeId: "c1", name: "a.mp4", mediaType: "Video", inPoint: secs(0), outPoint: secs(5), start: secs(10), end: secs(15),
    components: [{ matchName: "AE.ADBE Geometry", displayName: "Transform", properties: [rot] }, { matchName: "AE.ADBE Geometry", displayName: "Transform", properties: [scale, rot] }] };
  var host = loadHost({ sequenceID: "seq-1", name: "S", timebase: String(TB_60), getSelection: function () { return [clip]; }, getPlayerPosition: function () { return secs(10); }, videoTracks: [{ clips: [clip] }], audioTracks: [] });
  var prep = JSON.parse(host.prepareNativeExact(JSON.stringify({ operations: [
    { clipUid: "c1", compIndex: 1, compMatchName: "AE.ADBE Geometry", propIndex: 0, propDisplayName: "Scale", startSec: 1, endSec: 2 }, { clipUid: "sumiu" }] })));
  assert.equal(prep.ok, true);
  assert.deepEqual(prep.data.items[0].target, { sequenceId: "seq-1", trackIndex: 0, clipStart: secs(10).ticks, clipEnd: secs(15).ticks, compMatch: "AE.ADBE Geometry", compOrdinal: 1, paramIndex: 0, paramName: "Scale", keyTicks: [secs(1).ticks, secs(2).ticks, secs(3).ticks] });
  assert.ok(prep.data.items[1].error);
  var sent = [], reply = null;
  var fake = {
    apply: function (ops, label) { sent.push({ ops: ops, label: label }); return Promise.resolve(reply || { ok: true, data: { appliedSpans: ops.length, appliedOps: ops.map(function (_o, i) { return i; }), skipped: 0, errors: [], limited: true } }); },
    ping: function () { return Promise.reject(new Error("O Motor TTM não está instalado.")); }, undoLast: function () { return Promise.resolve({ ok: true, data: { undoneLabel: "X", itemsMeta: [], alreadyUndone: true } }); }
  };
  var h = mountHeadlessAquinasPanel({ host: host, nativeExact: fake });
  h.elements["btn-refresh"].click(); await h.flushMicrotasks();
  var sel = h.elements["sel-apply-mode"]; sel.value = "native_exact:1frame"; sel.dispatch("change", { target: sel }); await h.flushMicrotasks();
  assert.match(h.elements["aq-status"].textContent, /não está instalado/);
  h.quickBtns[3].click(); assert.equal(sel.value, "native_exact:1frame");
  var before = JSON.stringify([scale._keys.length, rot._keys.length]);
  h.elements["btn-apply-curve"].click(); h.elements["btn-apply-curve"].click(); await h.flushMicrotasks();
  assert.equal(sent.length, 1, "clique duplo aplica uma vez só"); assert.ok(sent[0].ops.length >= 3);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].ops[0].curve)), { type: "bezier", x1: 0.8, y1: 0, x2: 0.2, y2: 1 });
  assert.equal(JSON.stringify([scale._keys.length, rot._keys.length]), before, "o painel não grava keyframes neste modo");
  assert.match(h.elements["aq-status"].textContent, /nativa exata.*sem keyframes extras.*limite/);
  reply = { ok: false, error: "O Premiere recusou a curva. Nada mudou." };
  h.elements["btn-apply-curve"].click(); await h.flushMicrotasks(); assert.match(h.elements["aq-status"].textContent, /Nada mudou/);
  h.modeBtns[5].click(); assert.equal(sel.value, "native_exact:1frame", "escolher Bounce não troca o modo");
  h.elements["btn-apply-curve"].click(); await h.flushMicrotasks();
  assert.equal(sent.length, 2); assert.ok(scale._keys.length > 30, "Bounce usa keyframes"); assert.match(h.elements["aq-status"].textContent, /não cabe em 2 keyframes/);
});

test("Extreme 10: clipes empilhados com o mesmo começo e fim — a curva exata vai para o clipe selecionado", function () {
  var secs = function (s) { return { seconds: s, ticks: String(s * TICKS_PER_SEC) }; };
  var make = function (id, to) { return { nodeId: id, name: "foto.png", mediaType: "Video", inPoint: secs(0), outPoint: secs(5), start: secs(10), end: secs(15),
    components: [{ matchName: "AE.ADBE Motion", displayName: "Motion", properties: [makeMockParam("Scale", [{ timeSec: 1, value: 70 }, { timeSec: 2, value: to }])] }] }; };
  var low = make("v1", 80), mid = make("v2", 90), top = make("v3", 100), selected = null;
  var host = loadHost({ sequenceID: "s", name: "S", timebase: String(TB_60), getSelection: function () { return [selected]; }, getPlayerPosition: function () { return secs(10); }, videoTracks: [{ clips: [low] }, { clips: [mid] }, { clips: [top] }], audioTracks: [] });
  [low, mid, top].forEach(function (clip, track) {
    selected = clip;
    var r = JSON.parse(host.prepareNativeExact(JSON.stringify({ operations: [{ clipUid: clip.nodeId, compIndex: 0, compMatchName: "AE.ADBE Motion", propIndex: 0, propDisplayName: "Scale", startSec: 1, endSec: 2 }] })));
    assert.equal(r.data.items[0].target.trackIndex, track);
  });
});

test("Tela nova: onde aplicar no topo, ações à vista e nenhuma opção perdida", async function () {
  var dir = path.join(ROOT, "plugins", "aquinas", "client", "panel"), html = fs.readFileSync(path.join(dir, "index.html"), "utf8"), css = fs.readFileSync(path.join(dir, "panel.css"), "utf8"), app = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  var at = function (id) { var i = html.indexOf("id=\"" + id + "\""); assert.ok(i > 0, id); return i; };
  assert.ok(at("btn-target-toggle") < at("aq-timeline-card") && at("aq-timeline-card") < at("aq-canvas") && at("aq-canvas") < at("aq-presets-dock"), "ordem da tela");
  // Pedido do usuário: Copiar, Colar e Salvar nunca dentro de um menu
  var menus = html.match(/<details class="aq-menu[\s\S]*?<\/details>/g); assert.equal(menus.length, 3);
  ["btn-copy-curve", "btn-paste-curve", "btn-quick-save-preset", "btn-apply-curve", "sel-apply-mode"].forEach(function (id) { at(id); assert.ok(menus.every(function (m) { return m.indexOf("\"" + id + "\"") === -1; }), id + " à vista"); });
  ["btn-unbake", "btn-prfpset-toggle", "btn-mode-help", "btn-link-handles", "btn-clamp-bounds", "btn-undo", "btn-redo", "btn-sel-all", "btn-sel-none", "btn-sel-playhead", "btn-refresh", "btn-export-presets", "btn-import-presets"].forEach(at);
  assert.equal((html.match(/data-mode="/g) || []).length, 7); assert.equal((html.match(/data-quick-ease="/g) || []).length, 6);
  assert.match(css, /\.aq-clip-block \{[^}]*flex-shrink: 0/, "3+ clipes não podem esconder linhas"); assert.doesNotMatch(css, /:has\(|backdrop-filter/);
  // Todo id que o painel usa sem conferir precisa existir
  (app.match(/document\.getElementById\("[^"]+"\)\.addEventListener/g) || []).forEach(function (t) { var id = /"([^"]+)"/.exec(t)[1]; if (id.indexOf("p-") !== 0) at(id); });

  var ticks = function (s) { return String(s * TICKS_PER_SEC); };
  var prop = function (i, name, list) { return { compIndex: 1, compMatchName: "AE.ADBE Motion", compDisplayName: "Motion", compLabel: "Movimento", propIndex: i, propDisplayName: name, propLabel: name, keys: list.map(function (k) { return { timeSec: k[0], ticks: ticks(k[0]), relSec: k[0], value: k[1], isArray: false }; }) }; };
  var clip = { clipUid: "c1", name: "<b>foto</b>.png", mediaType: "video", trackIndex: 0, startSec: 0, endSec: 4, inPointSec: 0, durationSec: 4, properties: [prop(1, "Escala", [[0, 100], [1, 120], [2, 90]]), prop(4, "Rotação", [[0, 0], [2, 10]])] };
  var clips = [clip], reply = function (data) { return JSON.stringify({ ok: true, data: data }); };
  var h = mountHeadlessAquinasPanel({ initialConfig: { applyMode: "smart_bake" }, host: { getSelectionDigest: function () { return reply({ digest: "x" }); }, inspectSelectedClips: function () { return reply({ sequenceName: "S", fps: 60, timebase: String(TB_60), playheadSec: 0, clips: clips }); }, ping: function () { return reply({ playheadSec: 0.5 }); } } });
  var text = function (id) { return h.elements[id].textContent; }, cfg = function () { return JSON.parse(fs.readFileSync(findFile(h.tmpDir, "aquinas-config.json"), "utf8")); };
  function findFile(d, n) { var all = fs.readdirSync(d, { recursive: true }).map(String).filter(function (p) { return path.basename(p) === n && p.indexOf(".backups") === -1; }).map(function (p) { return path.join(d, p); }); return all.sort(function (x, y) { return fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs; })[0]; }
  try {
    h.elements["btn-refresh"].click(); await h.flushMicrotasks();
    assert.equal(text("aq-target-names"), "Escala, Rotação"); assert.equal(text("aq-target-info"), "<b>foto</b>.png · 3 de 3 trechos"); assert.equal(text("aq-apply-label"), "Aplicar em 3 trechos");
    h.elements["btn-sel-playhead"].click(); await h.flushMicrotasks(); assert.equal(text("aq-apply-label"), "Aplicar em 2 trechos");
    h.elements["btn-sel-none"].click(); assert.equal(text("aq-target-names"), "Nenhum trecho escolhido"); assert.equal(text("aq-apply-label"), "Escolha um trecho");
    clips = []; h.elements["btn-refresh"].click(); await h.flushMicrotasks(); assert.equal(text("aq-target-names"), "Selecione um clipe no Premiere");
    // Abrir a linha é lembrado; a gaveta de valores abre sozinha só nas curvas que precisam dela
    assert.equal(h.elements["aq-timeline-card"].style.display, "none"); h.elements["btn-target-toggle"].click();
    assert.equal(h.elements["aq-timeline-card"].style.display, ""); assert.equal(cfg().timelineOpen, true);
    assert.equal(h.elements["aq-values"].open, false); h.modeBtns[5].click(); assert.equal(h.elements["aq-values"].open, true); assert.equal(text("aq-mode-current"), "Bounce");
    h.elements["aq-values-head"].click(); assert.equal(cfg().valuesOpen, false, "fechar no Bounce não vira preferência"); h.modeBtns[1].click(); assert.equal(h.elements["aq-values"].open, false);
    h.elements["btn-library-toggle"].click(); assert.equal(cfg().presetsViewMode, "both"); assert.equal(text("btn-library-toggle"), "Fechar biblioteca");
  } finally { h.cleanup(); }
});

test("Ctrl+Z e Ctrl+Shift+Z seguem a ordem do que foi feito, no gráfico e na timeline", async function () {
  var ticks = function (s) { return String(s * TICKS_PER_SEC); }, reply = function (d) { return JSON.stringify({ ok: true, data: d }); }, calls = [], other = false, clips = [{ clipUid: "c1", name: "f.png", mediaType: "video", trackIndex: 0, startSec: 0, endSec: 4, inPointSec: 0, durationSec: 4, properties: [{ compIndex: 1, compMatchName: "AE.ADBE Motion", compDisplayName: "Motion", compLabel: "Movimento", propIndex: 1, propDisplayName: "Scale", propLabel: "Escala", keys: [0, 1].map(function (t) { return { timeSec: t, ticks: ticks(t), relSec: t, value: 100 + t * 20, isArray: false }; }) }] }];
  var h = mountHeadlessAquinasPanel({ initialConfig: { applyMode: "smart_bake" }, host: {
    getSelectionDigest: function () { return reply({ digest: "x" }); }, inspectSelectedClips: function () { return reply({ sequenceName: "S", fps: 60, timebase: String(TB_60), playheadSec: 0, clips: clips }); },
    readLiveAnchorValues: function () { return reply({ anchors: {} }); },
    applyBakedSpans: function (p) { calls.push("aplica " + JSON.parse(p).operations[0].keys.length); return reply({ appliedSpans: 1, appliedOps: [0], writtenKeys: 60, undoCaptured: true, undoEntry: { seqId: "s", seqName: "S", label: "Bounce", items: [{ clipUid: "c1", startSec: 0, endSec: 1, keys: [] }] }, undoStackCount: 1 }); },
    undoLastApply: function () { if (other) return JSON.stringify({ ok: false, retryable: true, error: "Outra sequência" }); calls.push("desfaz"); return reply({ undoneLabel: "Bounce", restoredSpans: 1, itemsMeta: [] }); } } });
  var hit = async function (id) { h.elements[id].click(); await h.flushMicrotasks(); }, mode = function () { return h.elements["aq-mode-current"].textContent; };
  try {
    await hit("btn-refresh"); h.modeBtns[5].click(); await hit("btn-apply-curve"); assert.equal(calls.length, 1);
    await hit("btn-undo"); assert.equal(calls[1], "desfaz", "o 1º Ctrl+Z já tira a curva da timeline"); assert.equal(mode(), "Bounce", "e o desenho continua");
    await hit("btn-redo"); assert.equal(calls[2], calls[0], "Ctrl+Shift+Z devolve a mesma curva"); assert.equal(h.elements["btn-redo"].disabled, true);
    h.modeBtns[6].click(); await hit("btn-undo"); assert.equal(calls.length, 3, "edição feita depois de aplicar é desfeita antes"); assert.equal(mode(), "Bounce");
    other = true; await hit("btn-undo"); other = false; assert.equal(calls.length, 3); await hit("btn-undo"); assert.equal(calls.length, 4, "outra sequência aberta não gasta o passo");
    var had = clips; clips = []; await hit("btn-refresh"); await hit("btn-redo"); assert.equal(calls.length, 4); assert.match(h.elements["aq-status"].textContent, /mesmo clipe/);
    clips = had; await hit("btn-refresh"); await hit("btn-redo"); assert.equal(calls.length, 5, "com o clipe de volta, refaz");
    await hit("btn-undo"); h.elements["btn-undo"].click(); assert.equal(mode(), "Bézier");
  } finally { h.cleanup(); }
});

test("Lupa: tamanho automático ou escolhido, guardado e com limites", function () {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-aq-zoom-")), store = aquinasStoreMod.createAquinasStore({ core: core, curveEngine: curveEngine, baseDir: dir });
  try {
    assert.equal(store.getConfig().uiZoom, 0); assert.equal(store.saveConfig({ uiZoom: 0.8 }).ok, true); assert.equal(store.getConfig().uiZoom, 0.8);
    [0.2, 5, -1, "x", null].forEach(function (v) { if (v !== null) assert.equal(store.saveConfig({ uiZoom: v }).ok, false, String(v)); }); assert.equal(store.getConfig().uiZoom, 0.8);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  var css = fs.readFileSync(path.join(ROOT, "plugins", "aquinas", "client", "panel", "panel.css"), "utf8");
  assert.match(css, /transform: scale\(var\(--aq-zoom\)\)/); assert.doesNotMatch(css, /[^-]zoom:/, "zoom do CSS desvia o mouse no Chromium do Premiere");
});
