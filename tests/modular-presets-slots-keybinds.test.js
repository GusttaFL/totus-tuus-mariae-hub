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

function makeDom(ids) {
  var elements = {};
  var bySelector = {};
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
        var eObj = payload || { preventDefault: function () {}, target: el };
        if (!eObj.target) eObj.target = el;
        if (!eObj.preventDefault) eObj.preventDefault = function () {};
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
  return { elements: elements, bySelector: bySelector, document: document, makeEl: makeEl };
}

function makeProp(name, initVal, opts) {
  var o = opts || {};
  var val = initVal;
  var tv = Boolean(o.timeVarying);
  var keys = (o.keys || []).slice();
  return {
    displayName: name,
    getValue: function () { return val; },
    setValue: function (v) {
      val = v;
      if (o.onWrite) o.onWrite({ kind: "setValue", name: name, value: v });
    },
    isTimeVarying: function () { return tv; },
    setTimeVarying: function (f) {
      tv = Boolean(f);
      if (o.onWrite) o.onWrite({ kind: "setTimeVarying", name: name, value: tv });
    },
    getKeys: function () { return keys.map(function (k) { return { seconds: k.time }; }); },
    getValueAtKey: function (t) {
      var ts = typeof t === "object" ? t.seconds : t;
      for (var i = 0; i < keys.length; i++) if (Math.abs(keys[i].time - ts) < 0.001) return keys[i].value;
      return null;
    },
    addKey: function (t) {
      keys.push({ time: Number(t), value: null });
      if (o.onWrite) o.onWrite({ kind: "addKey", name: name, time: Number(t) });
    },
    setValueAtKey: function (t, v) {
      for (var i = 0; i < keys.length; i++) {
        if (Math.abs(keys[i].time - Number(t)) < 0.001) keys[i].value = v;
      }
      if (o.onWrite) o.onWrite({ kind: "setValueAtKey", name: name, time: Number(t), value: v });
    }
  };
}

function makeColl(arr) {
  var c = arr.slice();
  Object.defineProperty(c, "numItems", { get: function () { return c.length; } });
  return c;
}

test("Blend Mode duplicate bug: capture skips shadow duplicate (0=Color) and apply protects legacy SCALE ROT DIR presets", function () {
  var writeOrder = [];
  var onWrite = function (ev) { writeOrder.push(ev); };

  var bmFirst = makeProp("Blend Mode", 18, { onWrite: onWrite });
  var bmSecond = makeProp("Blend Mode", 0, { onWrite: onWrite });
  var opProp = makeProp("Opacity", 100, { onWrite: onWrite });
  var uniProp = makeProp("Uniform Scale", false, { onWrite: onWrite });
  var swProp = makeProp("Scale Width", 100, {
    timeVarying: true,
    keys: [{ time: 3600, value: 100 }, { time: 3601.9833, value: 130 }],
    onWrite: onWrite
  });
  var shProp = makeProp("Scale Height", 100, { onWrite: onWrite });
  var rotProp = makeProp("Rotation", 0, {
    timeVarying: true,
    keys: [{ time: 3600, value: 0 }, { time: 3601.9833, value: 3 }],
    onWrite: onWrite
  });

  var clip = {
    name: "AdjLayer",
    mediaType: "Video",
    start: { seconds: 10 },
    end: { seconds: 12 },
    inPoint: { seconds: 3600 },
    outPoint: { seconds: 3602 },
    isAdjustmentLayer: function () { return true; },
    isSelected: function () { return true; },
    components: makeColl([
      { matchName: "AE.ADBE Opacity", displayName: "Opacity", properties: makeColl([opProp, bmFirst, bmSecond]) },
      { matchName: "AE.ADBE Motion", displayName: "Motion", properties: makeColl([shProp, swProp, uniProp, rotProp]) },
      { matchName: "AE.ADBE Invert", displayName: "Invert", properties: makeColl([makeProp("Channel", 0)]) }
    ])
  };

  var seq = {
    name: "SEQ",
    timebase: "4233600000",
    videoTracks: makeColl([{ clips: makeColl([clip]) }]),
    audioTracks: makeColl([]),
    getSelection: function () { return [clip]; }
  };

  var ctx = vm.createContext({
    app: {
      project: { activeSequence: seq, rootItem: { children: makeColl([]) } },
      enableQE: function () {},
      setSDKEventMessage: function () {}
    },
    qe: { project: { getActiveSequence: function () { return null; } } },
    $: {},
    JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, isNaN: isNaN, RegExp: RegExp
  });
  vm.runInContext(PPRO_JSX, ctx);

  // 1. Capture MUST drop duplicate Blend Mode (=0), set propIndex/isDefault/isIntrinsic, and keep duration=2s on 3600s adj layer
  var cap = JSON.parse(ctx.$._TTM_AUGUSTINUS.captureClipPreset(JSON.stringify({ anchorMode: "scale" })));
  assert.equal(cap.ok, true);
  assert.ok(Math.abs(cap.data.durationSec - 2) < 0.01);
  var opComp = cap.data.components.find(function (c) { return c.matchName === "AE.ADBE Opacity"; });
  var bmParams = opComp.params.filter(function (p) { return p.name === "Blend Mode"; });
  assert.equal(bmParams.length, 1, "Must NOT capture Premiere's duplicate Blend Mode (=0)");
  assert.equal(bmParams[0].value, 18);
  assert.equal(bmParams[0].propIndex, 1);
  assert.equal(bmParams[0].isDefault, true);
  assert.equal(opComp.isIntrinsic, true);
  assert.equal(cap.data.components.find(function (c) { return c.matchName === "AE.ADBE Invert"; }).isIntrinsic, false);

  // 2. Apply EXACT legacy "SCALE ROT DIR" payload (with duplicate Blend Mode 18 & 0 AND Scale Width before Uniform Scale)
  bmFirst.setValue(18);
  bmSecond.setValue(99);
  writeOrder.length = 0;
  var legacyPreset = {
    name: "SCALE ROT DIR",
    anchorMode: "scale",
    components: [
      {
        mediaType: "video",
        matchName: "AE.ADBE Opacity",
        displayName: "Opacity",
        params: [
          { name: "Opacity", value: 100, keyframes: [] },
          { name: "Blend Mode", value: 18, keyframes: [] },
          { name: "Blend Mode", value: 0, keyframes: [] }
        ]
      },
      {
        mediaType: "video",
        matchName: "AE.ADBE Motion",
        displayName: "Motion",
        params: [
          { name: "Scale Width", value: null, keyframes: [{ normalizedRatio: 0, value: 100 }, { normalizedRatio: 1, value: 130 }] },
          { name: "Uniform Scale", value: false, keyframes: [] },
          { name: "Rotation", value: null, keyframes: [{ normalizedRatio: 0, value: 0 }, { normalizedRatio: 1, value: 3 }] }
        ]
      }
    ]
  };
  var appRes = JSON.parse(ctx.$._TTM_AUGUSTINUS.applyPreset(JSON.stringify(legacyPreset)));
  assert.equal(appRes.ok, true);
  assert.equal(bmFirst.getValue(), 18, "First Blend Mode MUST stay 18 (Normal), NEVER overwritten by 0 (Color)!");
  assert.equal(bmSecond.getValue(), 99, "Second shadow Blend Mode MUST NEVER be touched!");

  // 3. Uniform Scale MUST be written BEFORE Scale Width keyframes!
  var uniIdx = writeOrder.findIndex(function (e) { return e.name === "Uniform Scale" && e.kind === "setValue"; });
  var swIdx = writeOrder.findIndex(function (e) { return e.name === "Scale Width" && e.kind === "setTimeVarying"; });
  assert.ok(uniIdx !== -1 && swIdx !== -1 && uniIdx < swIdx, "Uniform Scale MUST run before Scale Width keyframes");
});

test("dynamic validateSlots enforces 1..20 banks and 1..100 total slots", function () {
  var b1 = { banks: [{ name: "Solo", slots: [{ code: "FX1", type: "EMPTY", label: "Livre" }] }] };
  assert.equal(core.validateSlots(b1).ok, true);

  // Exactly 100 slots (10 banks x 10 slots) -> OK
  var b100 = {
    banks: Array.from({ length: 10 }, function (_, bi) {
      return {
        name: "B" + (bi + 1),
        slots: Array.from({ length: 10 }, function (_, si) {
          return { code: "S" + si, type: "EMPTY", label: "" };
        })
      };
    })
  };
  assert.equal(core.validateSlots(b100).ok, true);

  // 101 slots -> REJECTED
  var b101 = JSON.parse(JSON.stringify(b100));
  b101.banks[0].slots.push({ code: "X", type: "EMPTY", label: "" });
  assert.equal(core.validateSlots(b101).ok, false);
  assert.match(core.validateSlots(b101).error, /100/);

  // 0 banks / 0 slots / 21 banks -> REJECTED
  assert.equal(core.validateSlots({ banks: [] }).ok, false);
  assert.equal(core.validateSlots({ banks: [{ name: "Empty", slots: [] }] }).ok, false);
  var b21 = { banks: Array.from({ length: 21 }, function (_, i) { return { name: "B" + i, slots: [{ code: "A", type: "EMPTY" }] }; }) };
  assert.equal(core.validateSlots(b21).ok, false);
});

test("validateKeybindTrigger & validateKeybinds allow safe keyboard/mouse and block dangerous or duplicate binds", function () {
  assert.equal(core.validateKeybindTrigger("mouse4").value, "Mouse4");
  assert.equal(core.validateKeybindTrigger("shift+xbutton2").value, "Shift+Mouse5");
  assert.equal(core.validateKeybindTrigger("mbutton").value, "MouseMiddle");
  assert.equal(core.validateKeybindTrigger("alt+wheelup").value, "Alt+WheelUp");
  assert.equal(core.validateKeybindTrigger("f8").value, "F8");
  assert.equal(core.validateKeybindTrigger("num5").value, "Numpad5");
  assert.equal(core.validateKeybindTrigger("ctrl+shift+q").value, "Ctrl+Shift+Q");

  // Forbidden triggers
  assert.equal(core.validateKeybindTrigger("MouseLeft").ok, false);
  assert.equal(core.validateKeybindTrigger("MouseRight").ok, false);
  assert.equal(core.validateKeybindTrigger("A").ok, false);
  assert.equal(core.validateKeybindTrigger("Space").ok, false);
  assert.equal(core.validateKeybindTrigger("WheelUp").ok, false);
  assert.equal(core.validateKeybindTrigger("Ctrl+A\0").ok, false);

  // Duplicate active binding rejected
  var dup = core.validateKeybinds({
    enabled: true,
    items: [
      { id: "kb1", binding: "Mouse4", type: "FX", targetId: "Blur", label: "Blur", enabled: true },
      { id: "kb2", binding: "xbutton1", type: "FX", targetId: "Glow", label: "Glow", enabled: true }
    ]
  });
  assert.equal(dup.ok, false);
  assert.match(dup.error, /duplicado/i);

  // Backup export/import roundtrip includes keybinds
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-kb-"));
  try {
    var st = core.createStorage({ baseDir: tmp, pluginId: "com.totustuusmariae.augustinus" });
    var validKb = core.validateKeybinds({
      enabled: true,
      items: [{ id: "kb1", binding: "Mouse4", type: "MACRO", targetId: "m1", label: "Zoom", enabled: true }]
    });
    assert.equal(validKb.ok, true);
    st.saveKeybinds(validKb.value);
    var bk = st.exportBackup();
    assert.equal(bk.keybinds.items.length, 1);
    assert.throws(function () {
      st.importBackup({ keybinds: { enabled: true, items: [{ id: "bad", binding: "MouseLeft", type: "FX", targetId: "x" }] } });
    });
    assert.equal(st.getKeybinds().items[0].binding, "Mouse4");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("overlay wheel scroll steps through multi-page banks (>9 slots) and banks smoothly", async function () {
  var dom = makeDom([
    "search-input", "status-text", "bar-shell", "slots-grid", "bank-dots", "results",
    "drag-row", "drag-footer", "btn-prev-bank", "btn-next-bank", "btn-snap", "btn-preset", "btn-import", "btn-settings"
  ]);
  var slotBar = dom.makeEl("div", "");
  dom.bySelector[".aug-slot-bar"] = [slotBar];
  var msgHandler = null;
  var banks = [
    { name: "Multi", slots: Array.from({ length: 12 }, function (_, i) { return { code: "M" + (i + 1), type: "FX", label: "M" + (i + 1) }; }) },
    { name: "Cor", slots: [{ code: "LUM", type: "FX", label: "Lumetri" }] }
  ];
  var ovWin = {
    chrome: {
      webview: {
        addEventListener: function (ev, fn) { if (ev === "message") msgHandler = fn; },
        postMessage: function (msg) {
          if (msg.action) return;
          setTimeout(function () {
            var body = { ok: true };
            if (msg.path === "/api/bootstrap") {
              body = {
                ok: true,
                slots: { banks: banks },
                themes: { activeTheme: "christ-is-king", themes: [] },
                catalog: {}, premierePresets: [], externalCommands: [],
                presets: { items: [] }, macros: { items: [] }
              };
            }
            if (msgHandler) msgHandler({ data: { id: msg.id, status: 200, body: body } });
          }, 5);
        }
      }
    },
    TTMThemeEngine: themeEngine,
    TTMSearch: core,
    focus: function () {},
    addEventListener: function () {},
    removeEventListener: function () {}
  };
  var ctx = vm.createContext({
    window: ovWin, document: dom.document, setTimeout: setTimeout, clearTimeout: clearTimeout,
    Promise: Promise, console: console, Date: Date, Array: Array, Object: Object, String: String, Number: Number, Math: Math, RegExp: RegExp, JSON: JSON
  });
  vm.runInContext(OVERLAY_JS, ctx);
  await new Promise(function (r) { setTimeout(r, 60); });

  assert.match(dom.elements["status-text"].textContent, /Banco 1\/2.*Multi.*Pág 1\/2/);

  // Scroll down -> Page 2/2 of Bank 1
  slotBar.dispatch("wheel", { deltaY: 120, deltaX: 0, preventDefault: function () {} });
  assert.match(dom.elements["status-text"].textContent, /Banco 1\/2.*Pág 2\/2/);

  // Immediate scroll within 65ms MUST be debounced
  slotBar.dispatch("wheel", { deltaY: 120, deltaX: 0, preventDefault: function () {} });
  assert.match(dom.elements["status-text"].textContent, /Banco 1\/2.*Pág 2\/2/);

  await new Promise(function (r) { setTimeout(r, 80); });
  // Scroll down again -> Bank 2/2 Cor
  slotBar.dispatch("wheel", { deltaY: 120, deltaX: 0, preventDefault: function () {} });
  assert.match(dom.elements["status-text"].textContent, /Banco 2\/2.*Cor/);

  await new Promise(function (r) { setTimeout(r, 80); });
  // Scroll up -> back to Bank 1/2 Page 2/2
  dom.elements["drag-footer"].dispatch("wheel", { deltaY: -120, deltaX: 0, preventDefault: function () {} });
  assert.match(dom.elements["status-text"].textContent, /Banco 1\/2.*Pág 2\/2/);
});

test("real bg/app.js: modular preset capture + assignSlot and /api/keybinds CRUD", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-bg-mod-"));
  var appDataDir = path.join(tmp, "appdata");
  fs.mkdirSync(appDataDir, { recursive: true });
  var bgJs = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js"), "utf8");
  var origLoad = Module._load;
  var origEnv = process.env.APPDATA;
  process.env.APPDATA = appDataDir;
  var readyInfo = null;
  var beforeUnloadFn = null;
  var mockSpawn = function () {
    return { pid: 1, stdin: { destroyed: false, on: function () {}, write: function () {} }, stdout: { on: function () {} }, stderr: { on: function () {} }, on: function () {} };
  };
  var bgCtx = null;

  try {
    Module._load = function (req, parent, isMain) {
      if (req === "child_process") return { spawn: mockSpawn, spawnSync: function () { return { status: 0 }; } };
      return origLoad.apply(this, arguments);
    };
    var docWin = {
      __adobe_cep__: {
        getSystemPath: function () { return path.join(ROOT, "plugins", "augustinus"); },
        addEventListener: function () {},
        dispatchEvent: function (evt) {
          if (evt && evt.type === "com.totustuusmariae.augustinus.bg.ready") {
            readyInfo = JSON.parse(evt.data);
          }
        },
        evalScript: function (_s, cb) { if (cb) cb("true"); }
      },
      addEventListener: function (ev, fn) { if (ev === "beforeunload") beforeUnloadFn = fn; }
    };
    bgCtx = vm.createContext({
      window: docWin,
      require: function (m) { return Module._load(m, null, false); },
      process: process, Buffer: Buffer, console: console, setTimeout: setTimeout, clearTimeout: clearTimeout,
      Promise: Promise, Date: Date, Array: Array, Object: Object, String: String, Number: Number, Math: Math, RegExp: RegExp, JSON: JSON,
      __dirname: path.join(ROOT, "plugins", "augustinus", "client", "bg")
    });
    vm.runInContext(bgJs, bgCtx);
    await new Promise(function (r) { setTimeout(r, 100); });
    assert.ok(readyInfo && readyInfo.port && readyInfo.token, "bg.ready must emit port and token");
    var info = readyInfo;

    function req(method, urlPath, body) {
      return new Promise(function (resolve, reject) {
        var payload = body ? JSON.stringify(body) : "";
        var headers = { "X-TTM-Token": info.token };
        if (method === "POST") {
          headers["Content-Type"] = "application/json";
          headers["Content-Length"] = Buffer.byteLength(payload, "utf8");
        }
        var r = http.request({ hostname: "127.0.0.1", port: info.port, path: urlPath, method: method, headers: headers }, function (res) {
          var chunks = [];
          res.on("data", function (c) { chunks.push(c); });
          res.on("end", function () { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); });
        });
        r.on("error", reject);
        if (method === "POST") r.write(payload);
        r.end();
      });
    }

    // Modular preset save + assign to Bank 0 Slot 2
    var capRes = await req("POST", "/api/preset/capture", {
      saveAsName: "Only Invert",
      anchorMode: "scale",
      components: [{ mediaType: "video", matchName: "AE.ADBE Invert", displayName: "Invert", params: [{ name: "Channel", value: 0, keyframes: [], propIndex: 0 }] }],
      assignSlot: { bankIndex: 0, slotIndex: 2, code: "INV" }
    });
    assert.equal(capRes.status, 200);
    assert.equal(capRes.body.ok, true);
    assert.equal(capRes.body.preset.components.length, 1);
    assert.equal(capRes.body.slotResult.slotAssigned, true);
    var slotsAfter = (await req("GET", "/api/slots")).body.slots;
    assert.equal(slotsAfter.banks[0].slots[2].code, "INV");
    assert.equal(slotsAfter.banks[0].slots[2].targetId, capRes.body.preset.id);

    // Keybinds CRUD + rejection of MouseLeft
    var badKb = await req("POST", "/api/keybinds", { enabled: true, items: [{ id: "k1", binding: "MouseLeft", type: "FX", targetId: "Blur", label: "Blur" }] });
    assert.equal(badKb.status, 400);
    var okKb = await req("POST", "/api/keybinds", { enabled: true, items: [{ id: "k1", binding: "Mouse4", type: "FX", targetId: "Blur", label: "Blur" }] });
    assert.equal(okKb.status, 200);
    assert.equal(okKb.body.keybinds.items[0].binding, "Mouse4");
    var bootRes = await req("GET", "/api/bootstrap");
    assert.equal(bootRes.body.keybinds.items[0].binding, "Mouse4");
  } finally {
    if (beforeUnloadFn) beforeUnloadFn();
    Module._load = origLoad;
    process.env.APPDATA = origEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
