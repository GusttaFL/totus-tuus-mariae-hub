"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");
var http = require("http");
var Module = require("module");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var themeEngine = require(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"));
var PPRO_JSX = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "PPRO.jsx"), "utf8").replace(/^\s*#include\s+.*$/gm, "");
var OVERLAY_JS = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "overlay", "app.js"), "utf8");
var PANEL_JS = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js"), "utf8");

function makeColl(arr) {
  var c = arr.slice();
  Object.defineProperty(c, "numItems", { get: function () { return c.length; } });
  return c;
}

function makeProp(name, initVal, opts) {
  var o = opts || {};
  var val = initVal;
  var tv = Boolean(o.timeVarying);
  var keys = (o.keys || []).slice();
  return {
    displayName: name,
    getValue: function () { return val; },
    setValue: function (v) { val = v; },
    isTimeVarying: function () { return tv; },
    setTimeVarying: function (f) {
      tv = Boolean(f);
      if (!tv) keys.length = 0;
    },
    getKeys: function () { return keys.map(function (k) { return { seconds: k.time }; }); },
    getValueAtKey: function (t) {
      var ts = typeof t === "object" ? t.seconds : t;
      for (var i = 0; i < keys.length; i++) if (Math.abs(keys[i].time - ts) < 0.001) return keys[i].value;
      return null;
    },
    addKey: function (t) {
      keys.push({ time: Number(t), value: null });
    },
    setValueAtKey: function (t, v) {
      for (var i = 0; i < keys.length; i++) {
        if (Math.abs(keys[i].time - Number(t)) < 0.001) keys[i].value = v;
      }
    }
  };
}

function makeDom(ids) {
  var elements = {};
  var bySelector = {};
  var winListeners = {};
  function makeClassList() {
    var set = {};
    return {
      add: function (c) { set[c] = true; },
      remove: function (c) { delete set[c]; },
      contains: function (c) { return Boolean(set[c]); },
      toggle: function (c, force) {
        if (force === undefined) {
          if (set[c]) { delete set[c]; return false; }
          set[c] = true; return true;
        }
        if (force) set[c] = true; else delete set[c];
        return Boolean(force);
      }
    };
  }
  function makeEl(tag, id) {
    var listeners = {};
    var attrs = {};
    var children = [];
    var el = {
      tagName: String(tag || "div").toUpperCase(),
      id: id || "",
      value: "",
      type: "",
      checked: false,
      disabled: false,
      textContent: "",
      title: "",
      className: "",
      style: {
        setProperty: function (k, v) { this[k] = v; },
        removeProperty: function (k) { delete this[k]; }
      },
      classList: makeClassList(),
      children: children,
      set innerHTML(v) { if (v === "") children.length = 0; this._html = v; },
      get innerHTML() { return this._html || ""; },
      appendChild: function (c) {
        if (c && c._isFragment) {
          for (var i = 0; i < c.children.length; i++) children.push(c.children[i]);
          c.children.length = 0;
          return c;
        }
        children.push(c);
        return c;
      },
      setAttribute: function (k, v) { attrs[k] = String(v); },
      getAttribute: function (k) { return attrs[k] !== undefined ? attrs[k] : null; },
      addEventListener: function (ev, fn) {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      removeEventListener: function () {},
      dispatch: function (ev, payload) {
        var arr = listeners[ev] || [];
        var eObj = payload || { preventDefault: function () {}, stopPropagation: function () {}, target: el };
        if (!eObj.target) eObj.target = el;
        if (!eObj.preventDefault) eObj.preventDefault = function () {};
        if (!eObj.stopPropagation) eObj.stopPropagation = function () {};
        for (var i = 0; i < arr.length; i++) arr[i](eObj);
      },
      closest: function () { return null; },
      focus: function () {},
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 600, height: 120 }; },
      querySelector: function () { return null; },
      scrollIntoView: function () {}
    };
    return el;
  }
  ids.forEach(function (id) { elements[id] = makeEl("div", id); });
  var document = {
    documentElement: {
      style: { setProperty: function () {} },
      setAttribute: function () {},
      getAttribute: function () { return "on"; }
    },
    head: makeEl("head", ""),
    getElementById: function (id) { return elements[id] || null; },
    createElement: function (tag) { return makeEl(tag, ""); },
    createDocumentFragment: function () {
      var fragChildren = [];
      return {
        _isFragment: true,
        children: fragChildren,
        appendChild: function (c) { fragChildren.push(c); return c; }
      };
    },
    createTextNode: function (t) { return { textContent: String(t || "") }; },
    querySelectorAll: function (sel) { return bySelector[sel] || []; },
    querySelector: function (sel) { return (bySelector[sel] && bySelector[sel][0]) || null; },
    addEventListener: function () {}
  };
  return {
    elements: elements,
    bySelector: bySelector,
    document: document,
    makeEl: makeEl,
    winListeners: winListeners,
    dispatchWindow: function (ev, payload) {
      var arr = winListeners[ev] || [];
      for (var i = 0; i < arr.length; i++) arr[i](payload);
    }
  };
}

var storageMod = require(path.join(ROOT, "packages", "core-bridge", "storage.js"));

test("storage: validates keepManagerOnTop, smartPremiereUndo, hiddenPremierePresets & backup rejection", function () {
  var def = storageMod.defaultPluginConfig();
  assert.equal(def.keepManagerOnTop, true);
  assert.equal(def.smartPremiereUndo, true);
  assert.deepEqual(def.hiddenPremierePresets, []);

  var okRes = core.validatePluginConfig({
    keepManagerOnTop: false,
    smartPremiereUndo: true,
    hiddenPremierePresets: ["p-1", "  p-2  ", "p-1"]
  }, def);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value.keepManagerOnTop, false);
  assert.deepEqual(okRes.value.hiddenPremierePresets, ["p-1", "p-2"]);

  assert.equal(core.validatePluginConfig({ keepManagerOnTop: "yes" }, def).ok, false);
  assert.equal(core.validatePluginConfig({ smartPremiereUndo: 1 }, def).ok, false);
  assert.equal(core.validatePluginConfig({ hiddenPremierePresets: "not-array" }, def).ok, false);
  assert.equal(core.validatePluginConfig({ hiddenPremierePresets: ["bad\0id"] }, def).ok, false);
  assert.equal(core.validatePluginConfig({ hiddenPremierePresets: [""] }, def).ok, false);

  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aug-bk-clean-"));
  try {
    var st = core.createStorage({ baseDir: tmpDir, pluginId: "com.totustuusmariae.augustinus" });
    var bk = st.exportBackup();
    bk.pluginConfig.hiddenPremierePresets = ["ok\0evil"];
    assert.throws(function () { st.importBackup(bk); }, /hiddenPremierePresets/);
    // Original config untouched
    assert.deepEqual(st.getConfig().hiddenPremierePresets, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("PPRO.jsx: undoLastApply reverts heavy keyframed preset + added effect + macro adjustment layer", function () {
  var bm1 = makeProp("Blend Mode", 18);
  var bm2 = makeProp("Blend Mode", 0);
  var op = makeProp("Opacity", 85);
  var uni = makeProp("Uniform Scale", true);
  var sw = makeProp("Scale Width", 100);
  var sh = makeProp("Scale Height", 100);
  var rot = makeProp("Rotation", 0);

  var comps = [
    { matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: makeColl([op, bm1, bm2]) },
    { matchName: "AE.ADBE Motion", displayName: "Motion", properties: makeColl([uni, sw, sh, rot]) }
  ];
  var removedComponents = [];
  var clip = {
    nodeId: "clip-1",
    name: "MainClip",
    mediaType: "Video",
    start: { seconds: 10, ticks: "2540160000000" },
    end: { seconds: 12, ticks: "3048192000000" },
    inPoint: { seconds: 0 },
    outPoint: { seconds: 2 },
    components: makeColl(comps),
    isSelected: function () { return true; }
  };

  var v1Clips = [clip];
  var v2Clips = [];
  var adjRemoved = false;
  var adjItem = {
    name: "Adjustment Layer",
    type: 1,
    isSequence: function () { return false; },
    getMediaPath: function () { return ""; }
  };
  var seq = {
    sequenceID: "seq-1",
    name: "SEQ",
    timebase: "4233600000",
    videoTracks: makeColl([
      { clips: makeColl(v1Clips), isLocked: function () { return false; } },
      {
        clips: makeColl(v2Clips),
        isLocked: function () { return false; },
        overwriteClip: function (item, timeObj) {
          var placed = {
            nodeId: "adj-placed-1",
            name: item.name,
            mediaType: "Video",
            start: { seconds: timeObj.seconds, ticks: String(Math.round(timeObj.seconds * 254016000000)) },
            end: { seconds: timeObj.seconds + 2, ticks: String(Math.round((timeObj.seconds + 2) * 254016000000)) },
            inPoint: { seconds: 3600 },
            outPoint: { seconds: 3602 },
            components: makeColl([]),
            remove: function () {
              adjRemoved = true;
              v2Clips.length = 0;
            }
          };
          v2Clips.push(placed);
          Object.defineProperty(seq.videoTracks[1], "clips", { value: makeColl(v2Clips), configurable: true });
        }
      }
    ]),
    audioTracks: makeColl([]),
    getSelection: function () { return [clip]; }
  };

  var qeClip = {
    start: { ticks: clip.start.ticks },
    end: { ticks: clip.end.ticks },
    type: "Clip",
    get numComponents() { return comps.length; },
    addVideoEffect: function (eff) {
      comps.push({ matchName: eff.name, displayName: eff.name, properties: makeColl([]) });
      clip.components = makeColl(comps);
    },
    getComponentAt: function (idx) {
      return {
        remove: function () {
          removedComponents.push(comps[idx].matchName);
          comps.splice(idx, 1);
          clip.components = makeColl(comps);
        }
      };
    }
  };
  var qeSeq = {
    numVideoTracks: 2,
    numAudioTracks: 0,
    getVideoTrackAt: function (t) {
      return {
        numItems: t === 0 ? 1 : v2Clips.length,
        getItemAt: function () { return t === 0 ? qeClip : null; }
      };
    }
  };

  var ctx = vm.createContext({
    app: {
      project: { activeSequence: seq, rootItem: { children: makeColl([adjItem]) } },
      enableQE: function () {},
      setSDKEventMessage: function () {}
    },
    qe: {
      project: {
        getActiveSequence: function () { return qeSeq; },
        getVideoEffectByName: function (n) { return { name: n }; }
      }
    },
    $: {},
    JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, isNaN: isNaN, isFinite: isFinite, RegExp: RegExp
  });
  vm.runInContext(PPRO_JSX, ctx);

  // Empty stack returns ok:false
  var emptyUndo = JSON.parse(ctx.$._TTM_AUGUSTINUS.undoLastApply());
  assert.equal(emptyUndo.ok, false);

  // Apply heavy keyframed preset + extra effect (SCALE ROT DIR)
  var applyRes = JSON.parse(ctx.$._TTM_AUGUSTINUS.applyPreset(JSON.stringify({
    name: "SCALE ROT DIR",
    anchorMode: "scale",
    components: [
      { mediaType: "video", matchName: "AE.ADBE Opacity", displayName: "Opacity", params: [{ name: "Opacity", value: 100 }, { name: "Blend Mode", value: 18 }, { name: "Blend Mode", value: 0 }] },
      { mediaType: "video", matchName: "AE.ADBE Motion", displayName: "Motion", params: [
        { name: "Uniform Scale", value: false },
        { name: "Scale Width", keyframes: [{ normalizedRatio: 0, value: 100 }, { normalizedRatio: 1, value: 171 }] },
        { name: "Rotation", keyframes: [{ normalizedRatio: 0, value: 0 }, { normalizedRatio: 1, value: 18 }] }
      ]},
      { mediaType: "video", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", params: [] }
    ]
  })));
  assert.equal(applyRes.ok, true);
  assert.equal(op.getValue(), 100);
  assert.equal(bm1.getValue(), 18, "Legacy duplicate Blend Mode guard must still hold");
  assert.equal(uni.getValue(), false);
  assert.equal(sw.isTimeVarying(), true);
  assert.equal(comps.length, 3);

  // Undo restores exact prior state in 1 step!
  var undo1 = JSON.parse(ctx.$._TTM_AUGUSTINUS.undoLastApply());
  assert.equal(undo1.ok, true);
  assert.equal(undo1.data.undoneName, "SCALE ROT DIR");
  assert.equal(undo1.data.removedEffects, 1);
  assert.deepEqual(removedComponents, ["AE.ADBE Gaussian Blur 2"]);
  assert.equal(op.getValue(), 85);
  assert.equal(uni.getValue(), true);
  assert.equal(sw.isTimeVarying(), false);
  assert.equal(sw.getValue(), 100);
  assert.equal(rot.isTimeVarying(), false);
  assert.equal(rot.getValue(), 0);
  assert.equal(comps.length, 2);

  // Macro with Adjustment Layer → Undo removes placed adjustment layer
  var mRes = JSON.parse(ctx.$._TTM_AUGUSTINUS.runMacro(JSON.stringify({
    name: "Adj Test",
    targetMode: "adjustment",
    adjustment: { durationMode: "clip", durationValue: 15, durationUnit: "frames", align: "clip_start", scope: "per_clip", fallbackToClip: false },
    steps: []
  })));
  assert.equal(mRes.ok, true);
  assert.equal(v2Clips.length, 1);

  var undo2 = JSON.parse(ctx.$._TTM_AUGUSTINUS.undoLastApply());
  assert.equal(undo2.ok, true);
  assert.equal(undo2.data.removedLayers, 1);
  assert.equal(adjRemoved, true);
  assert.equal(v2Clips.length, 0);
});

test("bg/app.js: /api/presets/hidden, /api/undo, ARM_UNDO/DISARM_UNDO/RELOAD_CONFIG stdin commands", async function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aug-bg-clean-"));
  var origAppData = process.env.APPDATA;
  process.env.APPDATA = tmpDir;

  var stdinWrites = [];
  var bgReady = null;
  var cepListeners = {};
  var mockProc = {
    pid: 12345,
    stdin: { destroyed: false, write: function (s) { stdinWrites.push(String(s).trim()); }, on: function () {} },
    stdout: { on: function () {} },
    stderr: { on: function () {} },
    on: function () {}
  };

  var origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === "child_process") {
      return { spawn: function () { return mockProc; } };
    }
    return origLoad.apply(this, arguments);
  };

  var origWindow = global.window;
  var prevUndoCount = 1;
  var winBeforeUnload = null;
  global.window = {
    cep_node: { require: require },
    addEventListener: function (ev, fn) { if (ev === "beforeunload") winBeforeUnload = fn; },
    __adobe_cep__: {
      getSystemPath: function () { return path.join(ROOT, "plugins", "augustinus"); },
      addEventListener: function (ev, fn) { cepListeners[ev] = fn; },
      dispatchEvent: function (ev) {
        if (ev && ev.type === "com.totustuusmariae.augustinus.bg.ready") {
          bgReady = JSON.parse(ev.data);
        }
      },
      evalScript: function (script, cb) {
        if (script.indexOf("typeof $._TTM_AUGUSTINUS") !== -1) return cb("true");
        if (script.indexOf("undoLastApply") !== -1) {
          prevUndoCount = Math.max(0, prevUndoCount - 1);
          return cb(JSON.stringify({ ok: true, data: { undoneName: "TestFX", restoredClips: 1, removedEffects: 1, removedLayers: 0, remainingUndoCount: prevUndoCount } }));
        }
        if (script.indexOf("applyEffect") !== -1) {
          prevUndoCount = 1;
          return cb(JSON.stringify({ ok: true, data: { appliedCount: 1, name: "Gaussian Blur" } }));
        }
        if (script.indexOf("getCatalog") !== -1) return cb(JSON.stringify({ ok: true, data: { videoEffects: ["Gaussian Blur"], audioEffects: [], videoTransitions: [], audioTransitions: [], totalCount: 1 } }));
        if (script.indexOf("getLabelColors") !== -1) return cb(JSON.stringify({ ok: true, data: { labels: [], foundCount: 0, source: "unavailable" } }));
        return cb(JSON.stringify({ ok: true, data: {} }));
      }
    }
  };

  function httpJson(method, urlPath, body) {
    return new Promise(function (resolve, reject) {
      var payload = body ? JSON.stringify(body) : "";
      var headers = { "X-TTM-Token": bgReady.token };
      if (method === "POST") {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = Buffer.byteLength(payload, "utf8");
      }
      var req = http.request({ hostname: "127.0.0.1", port: bgReady.port, path: urlPath, method: method, headers: headers }, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        });
      });
      req.on("error", reject);
      if (method === "POST") req.write(payload);
      req.end();
    });
  }

  try {
    var bgPath = path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js");
    delete require.cache[require.resolve(bgPath)];
    require(bgPath);
    for (var w = 0; w < 30 && !bgReady; w++) {
      await new Promise(function (r) { setTimeout(r, 30); });
    }
    assert.ok(bgReady && bgReady.port > 0);

    // 1. Invalid /api/presets/hidden returns 400
    var badHid = await httpJson("POST", "/api/presets/hidden", { hiddenPremierePresets: ["bad\0id"] });
    assert.equal(badHid.status, 400);

    // 2. Valid /api/presets/hidden saves & notifies RELOAD
    stdinWrites.length = 0;
    var okHid = await httpJson("POST", "/api/presets/hidden", { hiddenPremierePresets: ["ppro-1"] });
    assert.equal(okHid.status, 200);
    assert.deepEqual(okHid.body.hiddenPremierePresets, ["ppro-1"]);
    assert.ok(stdinWrites.indexOf("RELOAD") !== -1);

    // 3. POST /api/config triggers RELOAD_CONFIG
    stdinWrites.length = 0;
    var cfgResp = await httpJson("POST", "/api/config", { keepManagerOnTop: false, smartPremiereUndo: true });
    assert.equal(cfgResp.status, 200);
    assert.ok(stdinWrites.indexOf("RELOAD_CONFIG") !== -1);

    // 4. POST /api/apply FX triggers ARM_UNDO
    stdinWrites.length = 0;
    var appResp = await httpJson("POST", "/api/apply", { type: "FX", targetId: "Gaussian Blur", label: "Gaussian Blur" });
    assert.equal(appResp.status, 200);
    assert.ok(stdinWrites.indexOf("ARM_UNDO") !== -1);

    // 5. POST /api/undo triggers DISARM_UNDO when stack reaches 0
    stdinWrites.length = 0;
    var undoResp = await httpJson("POST", "/api/undo", {});
    assert.equal(undoResp.status, 200);
    assert.equal(undoResp.body.data.undoneName, "TestFX");
    assert.ok(stdinWrites.indexOf("DISARM_UNDO") !== -1);

    // Cleanly stop loopback server via beforeunload handler
    if (global.window && typeof global.window.addEventListener === "function") {
      // handled below
    }
  } finally {
    if (typeof winBeforeUnload === "function") {
      try { winBeforeUnload(); } catch (_e) {}
    }
    Module._load = origLoad;
    global.window = origWindow;
    if (origAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = origAppData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    // allow open handle to unref cleanly on test exit
    setTimeout(function () {}, 10).unref();
  }
});

test("overlay/app.js: undoState toggles #btn-undo and resized switches 1 row <-> 2 rows", async function () {
  var dom = makeDom(["search-input", "slots-grid", "bank-dots", "status-text", "btn-prev-bank", "btn-next-bank", "btn-snap", "btn-preset", "btn-import", "btn-settings", "btn-undo", "results", "bar-shell", "drag-row", "drag-footer"]);
  var wvMsgHandler = null;
  var postedMsgs = [];
  var ctx = vm.createContext({
    document: dom.document,
    window: {
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") wvMsgHandler = fn; },
          postMessage: function (m) {
            postedMsgs.push(m);
            if (m && m.path === "/api/bootstrap" && wvMsgHandler) {
              var slots12 = [];
              for (var i = 0; i < 12; i++) slots12.push({ code: "S" + (i + 1), type: "FX", label: "FX " + (i + 1) });
              wvMsgHandler({ data: { id: m.id, status: 200, body: {
                ok: true,
                slots: { banks: [{ name: "B1", slots: slots12 }] },
                themes: { ok: true, activeTheme: "christ-is-king", themes: [] },
                catalog: { videoEffects: [], audioEffects: [], videoTransitions: [], audioTransitions: [] },
                premierePresets: [],
                presets: { items: [] },
                macros: { items: [] },
                undoArmedCount: 1
              }}});
            }
          }
        }
      },
      TTMThemeEngine: themeEngine,
      TTMSearch: require(path.join(ROOT, "packages", "core-bridge", "search.js")),
      focus: function () {}
    },
    setTimeout: setTimeout, clearTimeout: clearTimeout, Date: Date, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean
  });
  vm.runInContext(OVERLAY_JS, ctx);
  await new Promise(function (r) { setTimeout(r, 15); });

  // Initially armed from bootstrap -> #btn-undo visible, 1 row (9 cells)
  assert.equal(dom.elements["btn-undo"].style.display, "inline-flex");
  assert.equal(dom.elements["slots-grid"].children.length, 9);

  // Disarm via undoState
  wvMsgHandler({ data: { event: "undoState", armed: false } });
  assert.equal(dom.elements["btn-undo"].style.display, "none");

  // Resize taller -> expands to 2 rows (18 cells) since bank has 12 > 9 slots
  wvMsgHandler({ data: { event: "resized", width: 612, height: 185, manual: true } });
  assert.equal(dom.elements["slots-grid"].children.length, 18);
  assert.equal(dom.elements["slots-grid"].classList.contains("is-two-rows"), true);

  // Resize shorter -> snaps back to 1 row (9 cells)
  wvMsgHandler({ data: { event: "resized", width: 612, height: 132, manual: true } });
  assert.equal(dom.elements["slots-grid"].children.length, 9);
  assert.equal(dom.elements["slots-grid"].classList.contains("is-two-rows"), false);
});

test("panel/app.js: Ctrl+Z / Ctrl+Y undo & redo for slot change and Premiere preset trash hide", async function () {
  var ids = [
    "conn-badge", "mgr-pin-badge", "st-bridge", "st-overlay", "st-port", "st-fx",
    "sl-prev", "sl-next", "sl-bank-title", "sl-total-badge", "sl-active-num", "sl-grid",
    "sl-picker-search", "sl-picker-count", "sl-picker-list",
    "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img", "sl-save",
    "pr-list", "pr-count", "pr-search", "pr-restore-hidden", "pr-name", "pr-anchor", "pr-browse", "pr-capture", "pr-import", "pr-file-path",
    "th-select", "th-op-label", "th-opacity-range", "th-tr-label", "th-tracery-range", "th-accent", "th-bar-art", "th-ornaments", "th-animations", "th-apply",
    "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin", "cfg-snap-dir", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates", "cfg-bank-names", "cfg-browse-snap", "cfg-save",
    "cfg-keep-on-top", "cfg-smart-undo",
    "rec-restart", "rec-show", "rec-reload-fx", "rec-reconnect", "rec-log",
    "p-undo-toast", "p-undo-msg", "p-btn-undo", "p-btn-redo"
  ];
  var dom = makeDom(ids);
  var wvMsgHandler = null;
  var postedPaths = [];

  var ctx = vm.createContext({
    document: dom.document,
    window: {
      location: { search: "" },
      addEventListener: function (ev, fn) {
        if (!dom.winListeners[ev]) dom.winListeners[ev] = [];
        dom.winListeners[ev].push(fn);
      },
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") wvMsgHandler = fn; },
          postMessage: function (m) {
            if (!m || !m.path) return;
            postedPaths.push(m.path);
            if (m.path === "/api/bootstrap") {
              wvMsgHandler({ data: { id: m.id, status: 200, body: {
                ok: true,
                health: { ok: true, overlayStatus: "running", port: 9999, catalogCount: 1 },
                slots: { banks: [{ name: "Edição", slots: [{ code: "OLD", type: "FX", label: "OldFX", targetId: "OldFX" }] }] },
                catalog: { videoEffects: ["Blur"], audioEffects: [], videoTransitions: [], audioTransitions: [] },
                premierePresets: [{ id: "pp-1", name: "TEXT 1", mediaType: "video" }],
                hiddenPremiereCount: 0,
                presets: { items: [{ id: "au-1", name: "SCALE ROT DIR" }] },
                macros: { items: [] },
                config: { keepManagerOnTop: true, smartPremiereUndo: true, hiddenPremierePresets: [], snapshot: {} },
                themes: { ok: true, activeTheme: "christ-is-king", themes: [{ id: "christ-is-king", name: "Christ is King", tokens: {} }] }
              }}});
            } else if (m.path === "/api/presets/hidden") {
              wvMsgHandler({ data: { id: m.id, status: 200, body: {
                ok: true,
                hiddenPremierePresets: m.body.hiddenPremierePresets,
                premierePresets: m.body.hiddenPremierePresets.length ? [] : [{ id: "pp-1", name: "TEXT 1", mediaType: "video" }],
                hiddenPremiereCount: m.body.hiddenPremierePresets.length
              }}});
            } else {
              wvMsgHandler({ data: { id: m.id, status: 200, body: { ok: true } } });
            }
          }
        }
      },
      TTMThemeEngine: themeEngine,
      TTMSearch: require(path.join(ROOT, "packages", "core-bridge", "search.js"))
    },
    Image: function () {},
    setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
    Date: Date, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, JSON: JSON, Promise: Promise
  });
  vm.runInContext(PANEL_JS, ctx);
  await new Promise(function (r) { setTimeout(r, 20); });

  // Initially 2 presets in #pr-list (Augustinus + Premiere)
  assert.equal(dom.elements["pr-list"].children.length, 2);

  // Click trash on Premiere preset "TEXT 1" (row index 1 -> right controls -> trash button index 1)
  var pproRow = dom.elements["pr-list"].children[1];
  var trashBtn = pproRow.children[1].children[1];
  trashBtn.dispatch("click");
  await new Promise(function (r) { setTimeout(r, 10); });

  assert.equal(dom.elements["pr-list"].children.length, 1);
  assert.equal(dom.elements["pr-restore-hidden"].style.display, "inline-flex");
  assert.equal(dom.elements["p-undo-toast"].classList.contains("is-open"), true);
  assert.ok(postedPaths.indexOf("/api/presets/hidden") !== -1);

  // Ctrl+Z restores "TEXT 1" immediately!
  dom.dispatchWindow("keydown", { ctrlKey: true, shiftKey: false, key: "z", target: {}, preventDefault: function () {} });
  await new Promise(function (r) { setTimeout(r, 10); });
  assert.equal(dom.elements["pr-list"].children.length, 2);
  assert.equal(dom.elements["p-btn-redo"].style.display, "inline-flex");

  // Ctrl+Y hides "TEXT 1" again!
  dom.dispatchWindow("keydown", { ctrlKey: true, shiftKey: false, key: "y", target: {}, preventDefault: function () {} });
  await new Promise(function (r) { setTimeout(r, 10); });
  assert.equal(dom.elements["pr-list"].children.length, 1);
});

test("panel/app.js: right-click context menu clears/moves occupied slots with Ctrl+Z and 10s toast timer", async function () {
  var ids = [
    "conn-badge", "mgr-pin-badge", "st-bridge", "st-overlay", "st-port", "st-fx",
    "sl-prev", "sl-next", "sl-bank-title", "sl-total-badge", "sl-active-num", "sl-grid",
    "sl-move-popover", "sl-ctx-menu", "sl-ctx-move", "sl-ctx-clear",
    "sl-picker-search", "sl-picker-count", "sl-picker-list",
    "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img", "sl-save",
    "pr-list", "pr-count", "pr-search", "pr-restore-hidden", "pr-name", "pr-anchor", "pr-browse", "pr-capture", "pr-import", "pr-file-path",
    "th-select", "th-op-label", "th-opacity-range", "th-tr-label", "th-tracery-range", "th-accent", "th-bar-art", "th-ornaments", "th-animations", "th-apply",
    "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin", "cfg-snap-dir", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates", "cfg-bank-names", "cfg-browse-snap", "cfg-save",
    "cfg-keep-on-top", "cfg-smart-undo",
    "rec-restart", "rec-show", "rec-reload-fx", "rec-reconnect", "rec-log",
    "p-undo-toast", "p-undo-msg", "p-btn-undo", "p-btn-redo"
  ];
  var dom = makeDom(ids);
  var wvMsgHandler = null;
  var recordedDelay = 0;
  var savedSlots = null;

  var ctx = vm.createContext({
    document: dom.document,
    window: {
      location: { search: "" },
      innerWidth: 560,
      innerHeight: 640,
      addEventListener: function (ev, fn) {
        if (!dom.winListeners[ev]) dom.winListeners[ev] = [];
        dom.winListeners[ev].push(fn);
      },
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") wvMsgHandler = fn; },
          postMessage: function (m) {
            if (!m || !m.path) return;
            if (m.path === "/api/bootstrap") {
              wvMsgHandler({ data: { id: m.id, status: 200, body: {
                ok: true,
                health: { ok: true, overlayStatus: "running", port: 9999, catalogCount: 0 },
                slots: { banks: [{ name: "B1", slots: [
                  { code: "FX1", type: "FX", label: "Blur", targetId: "Blur" },
                  { code: "SL2", type: "EMPTY", label: "Livre", targetId: "" }
                ]}] },
                catalog: { videoEffects: [], audioEffects: [], videoTransitions: [], audioTransitions: [] },
                premierePresets: [],
                hiddenPremiereCount: 0,
                presets: { items: [] },
                macros: { items: [] },
                config: { keepManagerOnTop: true, smartPremiereUndo: true, hiddenPremierePresets: [], snapshot: {} },
                themes: { ok: true, activeTheme: "christ-is-king", themes: [{ id: "christ-is-king", name: "Christ is King", tokens: {} }] }
              }}});
            } else if (m.path === "/api/slots") {
              savedSlots = m.body.banks;
              wvMsgHandler({ data: { id: m.id, status: 200, body: { ok: true, slots: m.body } } });
            } else {
              wvMsgHandler({ data: { id: m.id, status: 200, body: { ok: true } } });
            }
          }
        }
      },
      TTMThemeEngine: themeEngine,
      TTMSearch: require(path.join(ROOT, "packages", "core-bridge", "search.js"))
    },
    Image: function () {},
    setTimeout: function (fn, ms) {
      if (ms >= 5000) recordedDelay = ms;
      return setTimeout(fn, ms >= 5000 ? 30 : ms);
    },
    clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
    Date: Date, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, JSON: JSON, Promise: Promise
  });
  vm.runInContext(PANEL_JS, ctx);
  await new Promise(function (r) { setTimeout(r, 20); });

  // Right-click slot #1 (occupied) opens #sl-ctx-menu (in makeDom, innerHTML string does not push into children[])
  var slot1Btn = dom.elements["sl-grid"].children[0];
  slot1Btn.dispatch("contextmenu", { clientX: 120, clientY: 160, preventDefault: function () {} });
  assert.equal(dom.elements["sl-ctx-menu"].classList.contains("is-open"), true);

  // Move slot #1 -> slot #2
  dom.elements["sl-ctx-move"].dispatch("click");
  assert.equal(dom.elements["sl-ctx-menu"].classList.contains("is-open"), false);
  assert.equal(dom.elements["sl-move-popover"].classList.contains("is-open"), true);
  // Popover children: [head, bankRow, grid]; click slot #2 inside grid
  var destGrid = dom.elements["sl-move-popover"].children[2];
  destGrid.children[1].dispatch("click");
  await new Promise(function (r) { setTimeout(r, 10); });
  assert.equal(savedSlots[0].slots[0].type, "EMPTY");
  assert.equal(savedSlots[0].slots[1].code, "FX1");
  assert.equal(recordedDelay, 10000, "Undo toast must auto-hide after 10 seconds");

  // Toast auto-hides after timer fires, yet Ctrl+Z still undoes the move!
  await new Promise(function (r) { setTimeout(r, 45); });
  assert.equal(dom.elements["p-undo-toast"].classList.contains("is-open"), false);

  dom.dispatchWindow("keydown", { ctrlKey: true, shiftKey: false, key: "z", target: {}, preventDefault: function () {} });
  await new Promise(function (r) { setTimeout(r, 15); });
  assert.equal(savedSlots[0].slots[0].code, "FX1");
  assert.equal(savedSlots[0].slots[1].type, "EMPTY");

  // Right-click clear link
  slot1Btn = dom.elements["sl-grid"].children[0];
  slot1Btn.dispatch("contextmenu", { clientX: 100, clientY: 120, preventDefault: function () {} });
  dom.elements["sl-ctx-clear"].dispatch("click");
  await new Promise(function (r) { setTimeout(r, 15); });
  assert.equal(savedSlots[0].slots[0].type, "EMPTY");
});

test("prfpset-parser: decodes 64-bit Edge Color (0xAA00RR00GG00BB00) without precision loss", function () {
  var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<PremiereData Version="3">\n' +
    '\t<FilterPreset ObjectID="1" ClassID="ee52a7d2-069e-47f7-aa30-e3e3286b65a3" Version="3">\n' +
    '\t\t<Node Version="1"><Properties Version="1"><MZ.EffectPresets.Name>BORDAS</MZ.EffectPresets.Name></Properties></Node>\n' +
    '\t\t<FilterMatchName>AE.ADBE Roughen Edges</FilterMatchName>\n' +
    '\t\t<Component ObjectRef="2"/>\n' +
    '\t</FilterPreset>\n' +
    '\t<VideoFilterComponent ObjectID="2" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">\n' +
    '\t\t<Component Version="7">\n' +
    '\t\t\t<Params Version="1">\n' +
    '\t\t\t\t<Param Index="0" ObjectRef="3"/>\n' +
    '\t\t\t\t<Param Index="1" ObjectRef="4"/>\n' +
    '\t\t\t</Params>\n' +
    '\t\t\t<DisplayName>Roughen Edges</DisplayName>\n' +
    '\t\t</Component>\n' +
    '\t\t<MatchName>AE.ADBE Roughen Edges</MatchName>\n' +
    '\t</VideoFilterComponent>\n' +
    '\t<VideoComponentParam ObjectID="3" ClassID="0fde4e9f-f895-4ba3-b0fe-9a6feafda583" Version="10">\n' +
    '\t\t<Name>Edge Color</Name>\n' +
    '\t\t<ParameterControlType>5</ParameterControlType>\n' +
    '\t\t<StartKeyframe>-91445760000000000,18374854705806311424,0,0,0,0,0,0</StartKeyframe>\n' +
    '\t</VideoComponentParam>\n' +
    '\t<VideoComponentParam ObjectID="4" ClassID="6e02e8bb-2569-46b2-8ab1-4ab11c43e9c8" Version="10">\n' +
    '\t\t<Name>Border</Name>\n' +
    '\t\t<ParameterControlType>1</ParameterControlType>\n' +
    '\t\t<StartKeyframe>-91445760000000000,50,0,0,0,0,0,0</StartKeyframe>\n' +
    '\t</VideoComponentParam>\n' +
    '</PremiereData>';
  var parsed = core.parsePrfpset(xml);
  assert.equal(parsed.length, 1);
  var edgeColor = parsed[0].components[0].params[0];
  assert.equal(edgeColor.name, "Edge Color");
  assert.deepEqual(edgeColor.colorRgba, [255, 153, 51, 0]);
  assert.equal(parsed[0].components[0].params[1].value, 50);
});

test("PPRO.jsx: Roughen Edges preset flushes updateUI=true on all static params, applies setColorValue, and skips trailing boolean sentinel", function () {
  var uiFlags = {};
  var colorCalls = [];
  var randomSeedVal = 0;

  function makeTrackedProp(name, initVal, opts) {
    var o = opts || {};
    var val = initVal;
    return {
      displayName: name,
      getValue: function () { return val; },
      setValue: function (v, updateUI) {
        if (o.throwOnSet) throw new Error("sentinel error");
        val = v;
        if (name === "Random Seed") randomSeedVal = v;
        uiFlags[name] = Boolean(updateUI);
      },
      setColorValue: o.isColor ? function (a, r, g, b, updateUI) {
        colorCalls.push([a, r, g, b, Boolean(updateUI)]);
      } : undefined,
      isTimeVarying: function () { return false; }
    };
  }

  var reProps = [
    makeTrackedProp("Edge Type", 0),
    makeTrackedProp("Edge Color", 0, { isColor: true }),
    makeTrackedProp("Border", 8),
    makeTrackedProp("Edge Sharpness", 1),
    makeTrackedProp("Fractal Influence", 1),
    makeTrackedProp("Random Seed", 0),
    makeTrackedProp("Random Seed", false, { throwOnSet: false })
  ];
  var clipComps = [
    { matchName: "AE.ADBE Motion", displayName: "Motion", properties: makeColl([]) },
    { matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: makeColl([]) }
  ];
  var clip = {
    nodeId: "c-re-1",
    name: "Clip1",
    mediaType: "Video",
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 5, ticks: "1270080000000" },
    inPoint: { seconds: 0 },
    outPoint: { seconds: 5 },
    components: makeColl(clipComps)
  };
  var seq = {
    sequenceID: "seq-re",
    name: "SEQ",
    timebase: "4233600000",
    videoTracks: makeColl([{ clips: makeColl([clip]), isLocked: function () { return false; } }]),
    audioTracks: makeColl([]),
    getSelection: function () { return [clip]; },
    getPlayerPosition: function () { return { seconds: 0 }; }
  };
  var qeClip = {
    start: { secs: 0, ticks: "0" },
    end: { secs: 5, ticks: "1270080000000" },
    name: "Clip1",
    addVideoEffect: function () {
      clip.components.push({ matchName: "AE.ADBE Roughen Edges", displayName: "Roughen Edges", properties: makeColl(reProps) });
      return true;
    }
  };
  var ctx = vm.createContext({
    $: {},
    app: {
      enableQE: function () {},
      project: {
        activeSequence: seq,
        rootItem: { children: makeColl([]) },
        undo: function () {},
        beginUndoGroup: function () {},
        endUndoGroup: function () {}
      }
    },
    qe: {
      project: {
        getActiveSequence: function () {
          return {
            numVideoTracks: 1,
            numAudioTracks: 0,
            getVideoTrackAt: function () {
              return { numItems: 1, getItemAt: function () { return qeClip; } };
            }
          };
        },
        getVideoEffectByName: function (n) { return { name: n }; }
      }
    },
    File: function () { this.exists = false; },
    Folder: function () { this.exists = false; },
    Time: function () { this.seconds = 0; this.ticks = "0"; },
    ProjectItemType: { BIN: 2, CLIP: 1 },
    JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, RegExp: RegExp, parseInt: parseInt, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite
  });
  vm.runInContext(PPRO_JSX, ctx);

  var preset = {
    name: "BORDAS REDONDAS",
    anchorMode: "anchor_in",
    components: [{
      mediaType: "video",
      matchName: "AE.ADBE Roughen Edges",
      displayName: "Roughen Edges",
      params: [
        { name: "Edge Type", value: 2, keyframes: [] },
        { name: "Edge Color", value: 18374854705806311000, colorRgba: [255, 153, 51, 0], keyframes: [] },
        { name: "Border", value: 50, keyframes: [] },
        { name: "Edge Sharpness", value: 10, keyframes: [] },
        { name: "Fractal Influence", value: 0, keyframes: [] },
        { name: "Random Seed", value: 7, keyframes: [] },
        { name: "Random Seed", value: false, keyframes: [] }
      ]
    }]
  };
  var res = JSON.parse(ctx.$._TTM_AUGUSTINUS.applyPreset(JSON.stringify(preset)));
  assert.equal(res.ok, true);
  assert.equal(uiFlags["Edge Type"], true);
  assert.equal(uiFlags["Border"], true);
  assert.equal(uiFlags["Edge Sharpness"], true);
  assert.equal(uiFlags["Fractal Influence"], true);
  assert.equal(reProps[5].getValue(), 7);
  assert.deepEqual(colorCalls, [[255, 153, 51, 0, true]]);
});

test("bg/app.js: depois de uma edição manual, o Ctrl+Z tira a edição e só depois o efeito do plugin", async function () {
  var tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aug-undo-streak-"));
  var fakeAppData = path.join(tmpRoot, "appdata");
  fs.mkdirSync(fakeAppData, { recursive: true });
  var prevEnv = {
    APPDATA: process.env.APPDATA,
    TTM_TEST_HUB_ROOT: process.env.TTM_TEST_HUB_ROOT,
    TTM_TEST_HOME_DIR: process.env.TTM_TEST_HOME_DIR
  };
  process.env.APPDATA = fakeAppData;
  process.env.TTM_TEST_HUB_ROOT = path.join(fakeAppData, "TotusTuusMariaeHub");
  process.env.TTM_TEST_HOME_DIR = path.join(tmpRoot, "home");

  var bgPath = path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js");
  var bgCode = fs.readFileSync(bgPath, "utf8");
  var bgReq = Module.createRequire(bgPath);
  var hostStack = [];
  var history = [5, 6]; // números do histórico do Premiere
  var overlayCmds = [];
  var beforeUnload = null;
  var srvPort = 0;
  var srvToken = "";
  var srvResolve = null;
  var readyP = new Promise(function (resolve) { srvResolve = resolve; });

  try {
    var fakeWin = {
      __adobe_cep__: {
        getSystemPath: function () { return path.join(ROOT, "plugins", "augustinus"); },
        evalScript: function (script, cb) {
          if (script.indexOf("typeof $._TTM_AUGUSTINUS") !== -1) return cb("true");
          if (script.indexOf("$._TTM_AUGUSTINUS.applyEffect") !== -1) {
            hostStack.push("FX");
            history.push(history[history.length - 1] + 1);
            return cb(JSON.stringify({ ok: true, data: { name: "FX" } }));
          }
          if (script.indexOf("$._TTM_AUGUSTINUS.undoLastApply") !== -1) {
            var u = hostStack.pop();
            return cb(JSON.stringify({ ok: true, data: { undoneName: u || "FX", remainingUndoCount: hostStack.length } }));
          }
          if (script.indexOf("$._TTM_AUGUSTINUS.historyMark") !== -1) return cb(JSON.stringify({ ok: true, data: { index: history[history.length - 1], project: "P" } }));
          if (script.indexOf("$._TTM_AUGUSTINUS.nativeUndo") !== -1) history.pop();
          return cb(JSON.stringify({ ok: true, data: {} }));
        },
        dispatchEvent: function (ev) {
          if (ev && ev.type === "com.totustuusmariae.augustinus.bg.ready") {
            var d = JSON.parse(ev.data);
            srvPort = d.port;
            srvToken = d.token;
            srvResolve();
          }
        },
        addEventListener: function () {}
      },
      addEventListener: function (ev, fn) { if (ev === "beforeunload") beforeUnload = fn; }
    };

    var origSpawn = require("child_process").spawn;
    var patchedReq = function (id) {
      if (id === "child_process") {
        return Object.assign({}, require("child_process"), {
          spawn: function () {
            return {
              pid: 99999,
              stdout: { on: function () {} },
              stderr: { on: function () {} },
              stdin: { write: function (line) { overlayCmds.push(String(line).trim()); }, end: function () {}, on: function () {} },
              on: function () {},
              kill: function () {}
            };
          }
        });
      }
      return bgReq(id);
    };

    var fakeProc = { env: process.env, platform: process.platform, versions: process.versions, cwd: process.cwd.bind(process), nextTick: process.nextTick.bind(process) };
    vm.runInNewContext(bgCode, {
      window: fakeWin,
      require: patchedReq,
      process: fakeProc,
      console: console,
      Buffer: Buffer,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      setInterval: setInterval,
      clearInterval: clearInterval,
      Promise: Promise,
      Date: Date,
      JSON: JSON,
      Math: Math,
      RegExp: RegExp,
      Error: Error,
      Object: Object,
      Array: Array,
      String: String,
      Number: Number,
      Boolean: Boolean,
      encodeURIComponent: encodeURIComponent,
      decodeURIComponent: decodeURIComponent,
      URL: URL
    }, { filename: bgPath });

    // Trigger overlay stdin capture even if binary is missing by injecting mock via HTTP sequence
    void origSpawn;
    await readyP;

    function post(route, body) {
      return new Promise(function (resolve, reject) {
        var payload = JSON.stringify(body || {});
        var r = http.request({
          hostname: "127.0.0.1",
          port: srvPort,
          path: route,
          method: "POST",
          headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), "X-TTM-Token": srvToken }
        }, function (res) {
          var chunks = [];
          res.on("data", function (c) { chunks.push(c); });
          res.on("end", function () {
            resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
          });
        });
        r.on("error", reject);
        r.write(payload);
        r.end();
      });
    }

    // 1) Apply Effect #1
    var a1 = await post("/api/apply", { type: "FX", matchName: "Tint", displayName: "Tint" });
    assert.equal(a1.status, 200);
    assert.equal(hostStack.length, 1);

    // 2) O usuário edita algo à mão: o Premiere cria um passo novo. Nenhum clique desliga a captura.
    history.push(20);

    // 3) Efeito #2 do plugin, por cima da edição
    var a2 = await post("/api/apply", { type: "FX", matchName: "Blur", displayName: "Blur" });
    assert.equal(a2.status, 200);
    assert.equal(hostStack.length, 2);

    // 4) Ctrl+Z tira só o efeito #2; o seguinte tira a edição do usuário, e o efeito #1 fica
    await post("/api/undo", {});
    assert.equal(hostStack.length, 1);
    var u2 = await post("/api/undo", {});
    assert.equal(u2.json.data.nativeUndo, true);
    assert.equal(hostStack.length, 1, "o efeito anterior não pode sair no lugar da edição");
    assert.equal(history[history.length - 1], 7);

    // 5) Agora sim é a vez do efeito #1
    await post("/api/undo", {});
    assert.equal(hostStack.length, 0);

    // 6) O próximo é da edição anterior do usuário: passa pelo rastro do efeito e a captura desliga
    await post("/api/undo", {});
    assert.deepEqual(history, [5]);

    // Confirm overlay DISARM_UNDO state via /api/bootstrap undoArmedCount === 0
    var bootRes = await new Promise(function (resolve, reject) {
      var r = http.request({
        hostname: "127.0.0.1",
        port: srvPort,
        path: "/api/bootstrap",
        method: "GET",
        headers: { "X-TTM-Token": srvToken }
      }, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        });
      });
      r.on("error", reject);
      r.end();
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.json.undoArmedCount, 0);
  } finally {
    if (typeof beforeUnload === "function") beforeUnload();
    if (prevEnv.APPDATA === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevEnv.APPDATA;
    if (prevEnv.TTM_TEST_HUB_ROOT === undefined) delete process.env.TTM_TEST_HUB_ROOT; else process.env.TTM_TEST_HUB_ROOT = prevEnv.TTM_TEST_HUB_ROOT;
    if (prevEnv.TTM_TEST_HOME_DIR === undefined) delete process.env.TTM_TEST_HOME_DIR; else process.env.TTM_TEST_HOME_DIR = prevEnv.TTM_TEST_HOME_DIR;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("BRILIN POP RAPIDO: parser preserves Bezier tangents and PPRO.jsx applies duplicate stacked effects + interp=5 to BOTH instances", function () {
  var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<PremiereData Version="3">\n' +
    '\t<TreeItem ObjectID="99" ClassID="025f59ac" Version="3">\n' +
    '\t\t<TreeItemBase Version="4">\n' +
    '\t\t\t<Name>BRILIN POP RAPIDO</Name>\n' +
    '\t\t\t<Node Version="1"><Properties Version="1"><MZ.EffectPresets.PresetUID>brilin-uid</MZ.EffectPresets.PresetUID></Properties></Node>\n' +
    '\t\t\t<Data ObjectRef="100"/>\n' +
    '\t\t</TreeItemBase>\n' +
    '\t</TreeItem>\n' +
    '\t<FilterPresetItem ObjectID="100" ClassID="e56c9ba0" Version="2">\n' +
    '\t\t<FilterPresets Version="1">\n' +
    '\t\t\t<FilterPreset Index="0" ObjectRef="101"/>\n' +
    '\t\t\t<FilterPreset Index="1" ObjectRef="105"/>\n' +
    '\t\t</FilterPresets>\n' +
    '\t</FilterPresetItem>\n' +
    '\t<FilterPreset ObjectID="101" ClassID="ee52a7d2" Version="3">\n' +
    '\t\t<Component ObjectRef="102"/>\n' +
    '\t\t<FilterMatchName>AE.ADBE Brightness &amp; Contrast 2</FilterMatchName>\n' +
    '\t\t<AnchorInPoint>1805317113600</AnchorInPoint>\n' +
    '\t\t<AnchorOutPoint>1873122451200</AnchorOutPoint>\n' +
    '\t</FilterPreset>\n' +
    '\t<VideoFilterComponent ObjectID="102" ClassID="d10da199" Version="9">\n' +
    '\t\t<Component Version="7"><DisplayName>Brightness &amp; Contrast</DisplayName><Params Version="1"><Param Index="0" ObjectRef="103"/></Params></Component>\n' +
    '\t\t<MatchName>AE.ADBE Brightness &amp; Contrast 2</MatchName>\n' +
    '\t</VideoFilterComponent>\n' +
    '\t<VideoComponentParam ObjectID="103" ClassID="fe47129e" Version="10">\n' +
    '\t\t<Name>Brightness</Name>\n' +
    '\t\t<Keyframes>1805317113600,100.,5,0,0,0.16666666666666666,0,0.33333333333333331;1864646784000,0.,5,0,29.19,1,0,0.16666666666666666;</Keyframes>\n' +
    '\t</VideoComponentParam>\n' +
    '\t<FilterPreset ObjectID="105" ClassID="ee52a7d2" Version="3">\n' +
    '\t\t<Component ObjectRef="106"/>\n' +
    '\t\t<FilterMatchName>AE.ADBE Brightness &amp; Contrast 2</FilterMatchName>\n' +
    '\t\t<AnchorInPoint>1805317113600</AnchorInPoint>\n' +
    '\t\t<AnchorOutPoint>1873122451200</AnchorOutPoint>\n' +
    '\t</FilterPreset>\n' +
    '\t<VideoFilterComponent ObjectID="106" ClassID="d10da199" Version="9">\n' +
    '\t\t<Component Version="7"><DisplayName>Brightness &amp; Contrast</DisplayName><Params Version="1"><Param Index="0" ObjectRef="107"/></Params></Component>\n' +
    '\t\t<MatchName>AE.ADBE Brightness &amp; Contrast 2</MatchName>\n' +
    '\t</VideoFilterComponent>\n' +
    '\t<VideoComponentParam ObjectID="107" ClassID="fe47129e" Version="10">\n' +
    '\t\t<Name>Brightness</Name>\n' +
    '\t\t<Keyframes>1805317113600,100.,5,0,0,0.16666666666666666,0,0.33333333333333331;1864646784000,0.,5,0,29.19,1,0,0.16666666666666666;</Keyframes>\n' +
    '\t</VideoComponentParam>\n' +
    '</PremiereData>';

  var parsed = core.parsePrfpset(xml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].components.length, 2);
  var k0 = parsed[0].components[0].params[0].keyframes[0];
  var k1 = parsed[0].components[0].params[0].keyframes[1];
  assert.equal(k0.interpolation, 5);
  assert.equal(k0.outTangentX, 0.33333333333333331);
  assert.equal(k1.inTangentY, 29.19);
  assert.equal(k1.inTangentX, 1);

  var instanceRecords = [];
  function makeBcComp(id) {
    var rec = { id: id, keys: [], interps: [] };
    instanceRecords.push(rec);
    var prop = {
      displayName: "Brightness",
      getValue: function () { return 0; },
      setValue: function () {},
      isTimeVarying: function () { return rec.keys.length > 0; },
      setTimeVarying: function () {},
      addKey: function (t) { rec.keys.push({ time: typeof t === "object" ? t.seconds : Number(t), val: null }); },
      setValueAtKey: function (t, v) { rec.keys[rec.keys.length - 1].val = v; },
      setInterpolationTypeAtKey: function (t, interpType) { rec.interps.push(interpType); return true; }
    };
    return { matchName: "AE.ADBE Brightness & Contrast 2", displayName: "Brightness & Contrast", properties: makeColl([prop]) };
  }

  var clipComps = [
    { matchName: "AE.ADBE Motion", displayName: "Motion", properties: makeColl([]) },
    { matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: makeColl([]) }
  ];
  var clip = {
    nodeId: "c-bc-1",
    name: "ClipBC",
    mediaType: "Video",
    start: { seconds: 0, ticks: "0" },
    end: { seconds: 2, ticks: "508032000000" },
    inPoint: { seconds: 0 },
    outPoint: { seconds: 2 },
    components: makeColl(clipComps)
  };
  var seq = {
    sequenceID: "seq-bc",
    name: "SEQ",
    timebase: "4233600000",
    videoTracks: makeColl([{ clips: makeColl([clip]), isLocked: function () { return false; } }]),
    audioTracks: makeColl([]),
    getSelection: function () { return [clip]; },
    getPlayerPosition: function () { return { seconds: 0 }; }
  };
  var addCount = 0;
  var qeClip = {
    start: { secs: 0, ticks: "0" },
    end: { secs: 2, ticks: "508032000000" },
    name: "ClipBC",
    addVideoEffect: function () {
      addCount++;
      clip.components.push(makeBcComp(addCount));
      return true;
    }
  };
  var ctx = vm.createContext({
    $: {},
    app: {
      enableQE: function () {},
      project: {
        activeSequence: seq,
        rootItem: { children: makeColl([]) },
        undo: function () {},
        beginUndoGroup: function () {},
        endUndoGroup: function () {}
      }
    },
    qe: {
      project: {
        getActiveSequence: function () {
          return {
            numVideoTracks: 1,
            numAudioTracks: 0,
            getVideoTrackAt: function () { return { numItems: 1, getItemAt: function () { return qeClip; } }; }
          };
        },
        getVideoEffectByName: function (n) { return { name: n }; }
      }
    },
    File: function () { this.exists = false; },
    Folder: function () { this.exists = false; },
    Time: function () { this.seconds = 0; this.ticks = "0"; },
    ProjectItemType: { BIN: 2, CLIP: 1 },
    JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, RegExp: RegExp, parseInt: parseInt, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite
  });
  vm.runInContext(PPRO_JSX, ctx);

  var res = JSON.parse(ctx.$._TTM_AUGUSTINUS.applyPreset(JSON.stringify(parsed[0])));
  assert.equal(res.ok, true);
  assert.equal(instanceRecords.length, 2);
  // BOTH stacked instances must get BOTH keyframes (100 -> 0) with Bezier interpolation (5)
  assert.equal(instanceRecords[0].keys.length, 2);
  assert.equal(instanceRecords[0].keys[0].val, 100);
  assert.equal(instanceRecords[0].keys[1].val, 0);
  assert.deepEqual(instanceRecords[0].interps, [5, 5]);
  assert.equal(instanceRecords[1].keys.length, 2);
  assert.equal(instanceRecords[1].keys[0].val, 100);
  assert.equal(instanceRecords[1].keys[1].val, 0);
  assert.deepEqual(instanceRecords[1].interps, [5, 5]);
});

test("bakeBezier opt-in: default false keeps 2 clean Bezier keyframes; true reproduces exact Premiere curve overshoot (~2.5 / ~-6.1) and eases with zero-velocity handles", function () {
  var runs = [];
  function runWithConfig(presetObj, durSec) {
    var recs = [];
    function makeBcComp(id) {
      var rec = { id: id, keys: [], interps: [] };
      recs.push(rec);
      var prop = {
        displayName: "Brightness",
        getValue: function () { return 0; },
        setValue: function () {},
        isTimeVarying: function () { return rec.keys.length > 0; },
        setTimeVarying: function () {},
        addKey: function (t) { rec.keys.push({ time: Number(t), val: null }); },
        setValueAtKey: function (t, v) { rec.keys[rec.keys.length - 1].val = v; },
        setInterpolationTypeAtKey: function (_t, interpType) { rec.interps.push(interpType); return true; }
      };
      return { matchName: "AE.ADBE Brightness & Contrast 2", displayName: "Brightness & Contrast", properties: makeColl([prop]) };
    }
    var clip = {
      nodeId: "c-bz-1",
      name: "ClipBZ",
      mediaType: "Video",
      start: { seconds: 0, ticks: "0" },
      end: { seconds: durSec, ticks: String(Math.round(durSec * 254016000000)) },
      inPoint: { seconds: 0 },
      outPoint: { seconds: durSec },
      components: makeColl([])
    };
    var seq = {
      sequenceID: "seq-bz",
      name: "SEQ",
      timebase: "4233600000", // 60fps
      videoTracks: makeColl([{ clips: makeColl([clip]), isLocked: function () { return false; } }]),
      audioTracks: makeColl([]),
      getSelection: function () { return [clip]; },
      getPlayerPosition: function () { return { seconds: 0 }; }
    };
    var addCount = 0;
    var qeClip = {
      start: { secs: 0, ticks: "0" },
      end: { secs: durSec, ticks: String(Math.round(durSec * 254016000000)) },
      name: "ClipBZ",
      addVideoEffect: function () {
        addCount++;
        clip.components.push(makeBcComp(addCount));
        return true;
      }
    };
    var ctx = vm.createContext({
      $: {},
      app: { enableQE: function () {}, project: { activeSequence: seq, rootItem: { children: makeColl([]) }, undo: function () {}, beginUndoGroup: function () {}, endUndoGroup: function () {} } },
      qe: { project: { getActiveSequence: function () { return { numVideoTracks: 1, numAudioTracks: 0, getVideoTrackAt: function () { return { numItems: 1, getItemAt: function () { return qeClip; } }; } }; }, getVideoEffectByName: function (n) { return { name: n }; } } },
      File: function () { this.exists = false; },
      Folder: function () { this.exists = false; },
      Time: function () { this.seconds = 0; this.ticks = "0"; },
      ProjectItemType: { BIN: 2, CLIP: 1 },
      JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, RegExp: RegExp, parseInt: parseInt, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite
    });
    vm.runInContext(PPRO_JSX, ctx);
    var res = JSON.parse(ctx.$._TTM_AUGUSTINUS.applyPreset(JSON.stringify(presetObj)));
    assert.equal(res.ok, true);
    return recs;
  }

  var brilinPreset = {
    name: "BRILIN POP RAPIDO",
    anchorMode: "scale",
    components: [
      {
        mediaType: "video", matchName: "AE.ADBE Brightness & Contrast 2", displayName: "Brightness & Contrast",
        params: [{ name: "Brightness", value: 100, keyframes: [
          { normalizedRatio: 0, value: 100, interpolation: 5, inTangentY: 0, inTangentX: 0.16666666666666666, outTangentY: 0, outTangentX: 0.33333333333333331 },
          { normalizedRatio: 1, value: 0, interpolation: 5, inTangentY: 0, inTangentX: 1, outTangentY: 0, outTangentX: 0.16666666666666666 }
        ]}]
      },
      {
        mediaType: "video", matchName: "AE.ADBE Brightness & Contrast 2", displayName: "Brightness & Contrast",
        params: [{ name: "Brightness", value: 100, keyframes: [
          { normalizedRatio: 0, value: 100, interpolation: 5, inTangentY: 0, inTangentX: 0.16666666666666666, outTangentY: 0, outTangentX: 0.33333333333333331 },
          { normalizedRatio: 1, value: 0, interpolation: 5, inTangentY: 29.191261109733887, inTangentX: 1, outTangentY: 0, outTangentX: 0.16666666666666666 }
        ]}]
      }
    ]
  };

  // Option 1 (default): bakeBezier=false -> 2 clean Bezier keyframes
  runs = runWithConfig(Object.assign({}, brilinPreset, { bakeBezier: false }), 1.2737);
  assert.equal(runs[0].keys.length, 2);
  assert.deepEqual(runs[0].interps, [5, 5]);
  assert.equal(runs[1].keys.length, 2);
  assert.deepEqual(runs[1].interps, [5, 5]);

  // Option 2 (opt-in): bakeBezier=true -> matches Premiere p1 screenshot (~2.5 and ~-6.1 at u ≈ 0.75!)
  var baked = runWithConfig(Object.assign({}, brilinPreset, { bakeBezier: true }), 1.2737);
  assert.ok(baked[0].keys.length > 20);
  assert.ok(baked[1].keys.length > 20);
  function sampleAt(keys, targetTime) {
    var best = keys[0];
    var bestD = Math.abs(keys[0].time - targetTime);
    for (var i = 1; i < keys.length; i++) {
      var d = Math.abs(keys[i].time - targetTime);
      if (d < bestD) { best = keys[i]; bestD = d; }
    }
    return best.val;
  }
  var v1At75 = sampleAt(baked[0].keys, 1.2737 * 0.751);
  var v2At75 = sampleAt(baked[1].keys, 1.2737 * 0.751);
  assert.ok(Math.abs(v1At75 - 2.5) < 0.8, "Effect 1 at u=0.751 should be ~2.5, got " + v1At75);
  assert.ok(Math.abs(v2At75 - (-6.1)) < 1.0, "Effect 2 at u=0.751 should be ~-6.1, got " + v2At75);

  // Velocidade 0 nas duas pontas é suavização, não reta: no Premiere real o script sozinho gravava 75/50/25
  var defaultHandlesPreset = {
    name: "Default Bezier",
    anchorMode: "scale",
    bakeBezier: true,
    components: [{
      mediaType: "video", matchName: "AE.ADBE Brightness & Contrast 2", displayName: "Brightness & Contrast",
      params: [{ name: "Brightness", value: 100, keyframes: [
        { normalizedRatio: 0, value: 100, interpolation: 5, outTangentX: 0.3333333, outTangentY: 0 },
        { normalizedRatio: 1, value: 0, interpolation: 5, inTangentX: 0.3333333, inTangentY: 0 }
      ]}]
    }]
  };
  var eased = runWithConfig(defaultHandlesPreset, 1.2737);
  assert.ok(eased[0].keys.length > 20);
  assert.ok(sampleAt(eased[0].keys, 1.2737 * 0.25) > 80 && sampleAt(eased[0].keys, 1.2737 * 0.75) < 20);
});
