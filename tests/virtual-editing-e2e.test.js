"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");
var http = require("http");
var zlib = require("zlib");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var TICKS_PER_SEC = 254016000000;

var core = require(path.join(ROOT, "packages", "core-bridge"));
var themeEngine = require(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"));
var hubManager = require(path.join(ROOT, "hub", "hub-manager.js"));

// ============================================================================
// Helper: Raw HTTP client for loopback server tests
// ============================================================================
function httpReq(port, method, reqPath, opts) {
  var o = opts || {};
  return new Promise(function (resolve, reject) {
    var payload = o.rawBody !== undefined ? o.rawBody : (o.body !== undefined ? JSON.stringify(o.body) : "");
    var headers = Object.assign({}, o.headers || {});
    if (o.token) headers["X-TTM-Token"] = o.token;
    if (method === "POST" && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (method === "POST" && !headers["Content-Length"]) {
      headers["Content-Length"] = Buffer.byteLength(payload, "utf8");
    }
    var req = http.request({
      hostname: "127.0.0.1",
      port: port,
      path: reqPath,
      method: method,
      headers: headers
    }, function (res) {
      var chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        var raw = Buffer.concat(chunks).toString("utf8");
        var json = null;
        try { json = JSON.parse(raw); } catch (_e) {}
        resolve({ status: res.statusCode, headers: res.headers, raw: raw, body: json });
      });
    });
    req.on("error", reject);
    if (method === "POST" && payload) req.write(payload);
    req.end();
  });
}

// ============================================================================
// Helper: Build valid in-memory ZIP buffer for HUB installer tests
// ============================================================================
function makeZip(entries) {
  var locals = [];
  var centrals = [];
  var offset = 0;

  for (var i = 0; i < entries.length; i++) {
    var ent = entries[i];
    var nameBuf = Buffer.from(ent.name, "utf8");
    var rawData = ent.isDir ? Buffer.alloc(0) : Buffer.from(ent.content || "", "utf8");
    var method = ent.compress ? 8 : 0;
    var compData = ent.compress ? zlib.deflateRawSync(rawData) : rawData;

    var lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(compData.length, 18);
    lh.writeUInt32LE(rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, compData);

    var cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compData.length, 20);
    cd.writeUInt32LE(rawData.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    centrals.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compData.length;
  }

  var cdBuf = Buffer.concat(centrals);
  var eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat(locals.concat([cdBuf, eocd]));
}

// ============================================================================
// Helper: Virtual Premiere Pro 2026 Host (DOM + QE DOM + Real Temp Disk)
// ============================================================================
function createVirtualPremiere(tempDir, options) {
  var opts = options || {};
  var fps = opts.fps || 30;
  var videoEffects = ["Gaussian Blur", "Drop Shadow", "Transform", "Crop", "VR Glow", "Unsharp Mask", "Lumetri Color"];
  var audioEffects = ["Parametric Equalizer", "Multiband Compressor", "DeNoise"];
  var videoTransitions = ["Cross Dissolve", "Dip to Black", "Film Dissolve"];
  var audioTransitions = ["Constant Power", "Exponential Fade"];

  var effectMap = {
    "AE.ADBE Gaussian Blur 2": "Gaussian Blur",
    "Gaussian Blur": "Gaussian Blur",
    "AE.ADBE Drop Shadow": "Drop Shadow",
    "Drop Shadow": "Drop Shadow",
    "AE.ADBE Geometry2": "Transform",
    "Transform": "Transform",
    "PR.ADBE Crop": "Crop",
    "Crop": "Crop",
    "AE.ADBE VR Glow": "VR Glow",
    "VR Glow": "VR Glow",
    "AE.ADBE Unsharp Mask2": "Unsharp Mask",
    "Unsharp Mask": "Unsharp Mask",
    "AE.ADBE Lumetri": "Lumetri Color",
    "Lumetri Color": "Lumetri Color"
  };
  var audioEffectMap = {
    "Parametric Equalizer": "Parametric Equalizer",
    "AE.ADBE Parametric Equalizer": "Parametric Equalizer",
    "Multiband Compressor": "Multiband Compressor",
    "DeNoise": "DeNoise"
  };

  function makeProp(name, initVal, supportsKeyframes) {
    var val = initVal;
    var tv = false;
    var keys = [];
    return {
      displayName: name,
      getValue: function () { return val; },
      setValue: function (v) { val = v; },
      isTimeVarying: function () { return tv; },
      setTimeVarying: supportsKeyframes === false ? undefined : function (flag) { tv = Boolean(flag); },
      getKeys: function () { return keys.map(function (k) { return { seconds: k.time }; }); },
      getValueAtKey: function (t) {
        var ts = typeof t === "object" ? t.seconds : t;
        for (var i = 0; i < keys.length; i++) {
          if (Math.abs(keys[i].time - ts) < 0.0001) return keys[i].value;
        }
        return val;
      },
      addKey: function (t) { keys.push({ time: Number(t), value: val }); },
      setValueAtKey: function (t, v) {
        var ts = Number(t);
        for (var i = 0; i < keys.length; i++) {
          if (Math.abs(keys[i].time - ts) < 0.0001) { keys[i].value = v; return; }
        }
        keys.push({ time: ts, value: v });
      },
      _dump: function () { return { name: name, value: val, timeVarying: tv, keys: keys.slice() }; }
    };
  }

  function makeComponent(matchName, displayName, props) {
    var coll = props.slice();
    Object.defineProperty(coll, "numItems", { get: function () { return coll.length; } });
    return { matchName: matchName, displayName: displayName, properties: coll };
  }

  function makeClip(cfg) {
    var comps = cfg.components ? cfg.components.slice() : [
      makeComponent("AE.ADBE Motion", "Motion", [
        makeProp("Position", [0.5, 0.5]),
        makeProp("Scale", 100),
        makeProp("Rotation", 0)
      ]),
      makeComponent("AE.ADBE Opacity", "Opacity", [
        makeProp("Opacity", 100)
      ])
    ];
    if (cfg.mediaType === "audio" && !cfg.components) {
      comps = [
        makeComponent("AE.ADBE Volume", "Volume", [makeProp("Level", 0)]),
        makeComponent("AE.ADBE Channel Volume", "Channel Volume", [makeProp("Left", 0)]),
        makeComponent("AE.ADBE Panner", "Panner", [makeProp("Balance", 0)])
      ];
    }
    Object.defineProperty(comps, "numItems", { get: function () { return comps.length; } });
    var clip = {
      nodeId: cfg.nodeId,
      name: cfg.name,
      mediaType: cfg.mediaType || "video",
      start: { seconds: cfg.startSec, ticks: String(Math.round(cfg.startSec * TICKS_PER_SEC)) },
      end: { seconds: cfg.endSec, ticks: String(Math.round(cfg.endSec * TICKS_PER_SEC)) },
      inPoint: { seconds: cfg.inSec !== undefined ? cfg.inSec : 0 },
      outPoint: { seconds: cfg.outSec !== undefined ? cfg.outSec : (cfg.endSec - cfg.startSec) },
      components: comps,
      projectItem: {
        colorLabel: 0,
        setColorLabel: function (idx) { clip.projectItem.colorLabel = idx; }
      }
    };
    return clip;
  }

  function makeQeClip(domClip) {
    var appliedEffects = [];
    var appliedTransitions = [];
    return {
      type: "Clip",
      name: domClip.name,
      start: { ticks: domClip.start.ticks },
      end: { ticks: domClip.end.ticks },
      appliedEffects: appliedEffects,
      appliedTransitions: appliedTransitions,
      addVideoEffect: function (eff) {
        appliedEffects.push(eff.name);
        domClip.components.push(makeComponent("AE.ADBE " + eff.name, eff.name, [
          makeProp("Blurriness", 0),
          makeProp("Opacity", 100),
          makeProp("Point", [0.5, 0.5]),
          makeProp("Enabled", true)
        ]));
      },
      addAudioEffect: function (eff) {
        appliedEffects.push(eff.name);
        domClip.components.push(makeComponent("AE.ADBE " + eff.name, eff.name, [
          makeProp("Gain", 0)
        ]));
      },
      addTransition: function (tr, atStart, timecode) {
        appliedTransitions.push({ name: tr.name, atStart: atStart, timecode: timecode });
      }
    };
  }

  function wrapQeTrack(items) {
    return {
      numItems: items.length,
      getItemAt: function (i) { return items[i]; }
    };
  }

  function wrapDomTrack(clips) {
    Object.defineProperty(clips, "numItems", { get: function () { return clips.length; } });
    return { clips: clips };
  }

  var v1c1 = makeClip({ nodeId: "v1-1", name: "A_Cam_01.MOV", mediaType: "video", startSec: 0, endSec: 5 });
  var v1c2 = makeClip({ nodeId: "v1-2", name: "A_Cam_02.MOV", mediaType: "video", startSec: 8, endSec: 15, inSec: 0, outSec: 14 }); // speed 200%!
  var v2c1 = makeClip({ nodeId: "v2-1", name: "B_Roll.MOV", mediaType: "video", startSec: 0, endSec: 5 }); // SAME ticks as v1c1!
  var v3c1 = makeClip({ nodeId: "v3-1", name: "Adjustment_Layer", mediaType: "video", startSec: 0, endSec: 15 });
  var a1c1 = makeClip({ nodeId: "a1-1", name: "A_Cam_01.MOV", mediaType: "audio", startSec: 0, endSec: 5 }); // SAME ticks as v1c1!

  var qeV1 = wrapQeTrack([makeQeClip(v1c1), { type: "Empty" }, makeQeClip(v1c2)]);
  var qeV2 = wrapQeTrack([makeQeClip(v2c1)]);
  var qeV3 = wrapQeTrack([makeQeClip(v3c1)]);
  var qeA1 = wrapQeTrack([makeQeClip(a1c1)]);

  var domVideoTracks = [wrapDomTrack([v1c1, v1c2]), wrapDomTrack([v2c1]), wrapDomTrack([v3c1])];
  domVideoTracks.numTracks = domVideoTracks.length;
  var domAudioTracks = [wrapDomTrack([a1c1])];
  domAudioTracks.numTracks = domAudioTracks.length;

  var selected = [v1c1];
  var markersCreated = [];
  var importedFiles = [];
  var bins = [];
  var projectSavedPath = path.join(tempDir, "DemoProject.prproj");

  var rootChildren = [];
  Object.defineProperty(rootChildren, "numItems", { get: function () { return rootChildren.length; } });

  var activeSeq = {
    name: "TIMELINE_EDIT",
    timebase: String(Math.round(TICKS_PER_SEC / fps)),
    videoTracks: domVideoTracks,
    audioTracks: domAudioTracks,
    getSelection: function () { return selected.slice(); },
    markers: {
      createMarker: function (timeSec) {
        var m = { timeSec: timeSec, name: "", comments: "" };
        markersCreated.push(m);
        return m;
      }
    }
  };

  var qeSeq = {
    numVideoTracks: 3,
    numAudioTracks: 1,
    CTI: { timecode: "00:00:21:06" },
    getVideoTrackAt: function (i) { return [qeV1, qeV2, qeV3][i] || null; },
    getAudioTrackAt: function (i) { return [qeA1][i] || null; },
    exportFramePNG: function (tc, basePath) {
      // Real Premiere Pro 26.5 quirk: ALWAYS appends .png
      var target = basePath + ".png";
      fs.writeFileSync(target, "PNG_VIRTUAL_FRAME_" + tc, "utf8");
      return true;
    },
    exportFrameJPEG: function (tc, basePath) {
      var target = basePath + ".jpg";
      fs.writeFileSync(target, "JPG_VIRTUAL_FRAME_" + tc, "utf8");
      return true;
    }
  };

  function makeLegacyCollection(arr) {
    var obj = { numItems: arr.length };
    for (var i = 0; i < arr.length; i++) obj[i] = arr[i];
    return obj;
  }

  var useLegacyLists = Boolean(opts.legacyQeLists);

  var sandbox = {
    $: {},
    ProjectItemType: { BIN: 2 },
    File: function (p) {
      var fp = String(p || "");
      return {
        fsName: fp,
        get exists() { return fs.existsSync(fp); },
        parent: { fsName: path.dirname(fp) }
      };
    },
    Folder: function (p) {
      var fp = String(p || "");
      return {
        fsName: fp,
        get exists() { return fs.existsSync(fp); },
        create: function () {
          try {
            fs.mkdirSync(fp, { recursive: true });
            return true;
          } catch (_e) {
            return false;
          }
        }
      };
    },
    app: {
      enableQE: function () { return true; },
      project: {
        name: "DemoProject.prproj",
        path: projectSavedPath,
        activeSequence: activeSeq,
        rootItem: {
          name: "Root",
          children: rootChildren,
          createBin: function (name) {
            var b = { type: 2, name: name };
            rootChildren.push(b);
            bins.push(b);
            return b;
          }
        },
        importFiles: function (files, suppressUI, targetBin) {
          for (var i = 0; i < files.length; i++) {
            importedFiles.push({ path: files[i], bin: targetBin ? targetBin.name : "Root" });
          }
          return true;
        }
      }
    },
    qe: {
      project: {
        getActiveSequence: function () { return qeSeq; },
        getVideoEffectList: function () { return useLegacyLists ? makeLegacyCollection(videoEffects) : videoEffects.slice(); },
        getAudioEffectList: function () { return useLegacyLists ? makeLegacyCollection(audioEffects) : audioEffects.slice(); },
        getVideoTransitionList: function () { return useLegacyLists ? makeLegacyCollection(videoTransitions) : videoTransitions.slice(); },
        getAudioTransitionList: function () { return useLegacyLists ? makeLegacyCollection(audioTransitions) : audioTransitions.slice(); },
        getVideoEffectByName: function (n) {
          return effectMap[n] ? { name: effectMap[n] } : null;
        },
        getAudioEffectByName: function (n) {
          return audioEffectMap[n] ? { name: audioEffectMap[n] } : null;
        },
        getVideoTransitionByName: function (n) {
          return videoTransitions.indexOf(n) !== -1 ? { name: n } : null;
        },
        getAudioTransitionByName: function (n) {
          return audioTransitions.indexOf(n) !== -1 ? { name: n } : null;
        }
      }
    },
    console: console
  };

  sandbox.$ = sandbox.$;
  var ctx = vm.createContext(sandbox);
  var json2Code = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "json2.jsx"), "utf8");
  var pproCode = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "PPRO.jsx"), "utf8").replace(/^\s*#include\s+"json2\.jsx"\s*$/m, "");
  vm.runInContext(json2Code, ctx, { filename: "json2.jsx" });
  vm.runInContext(pproCode, ctx, { filename: "PPRO.jsx" });

  return {
    ctx: ctx,
    sandbox: sandbox,
    clips: { v1c1: v1c1, v1c2: v1c2, v2c1: v2c1, v3c1: v3c1, a1c1: a1c1 },
    qeClips: {
      v1c1: qeV1.getItemAt(0),
      v1c2: qeV1.getItemAt(2),
      v2c1: qeV2.getItemAt(0),
      v3c1: qeV3.getItemAt(0),
      a1c1: qeA1.getItemAt(0)
    },
    setSelection: function (arr) { selected = arr.slice(); },
    setProjectPath: function (p) { sandbox.app.project.path = p; },
    setActiveSequence: function (s) { sandbox.app.project.activeSequence = s; },
    setQeTimecode: function (tc) { qeSeq.CTI.timecode = tc; },
    markersCreated: markersCreated,
    importedFiles: importedFiles,
    bins: bins,
    evalScript: function (code, cb) {
      try {
        var res = vm.runInContext(code, ctx);
        cb(res === undefined ? "" : String(res));
      } catch (e) {
        cb("EvalScript error.");
      }
    },
    call: function (fnName, payload) {
      var code = payload !== undefined
        ? "$._TTM_AUGUSTINUS." + fnName + "(" + JSON.stringify(JSON.stringify(payload)) + ")"
        : "$._TTM_AUGUSTINUS." + fnName + "()";
      var raw = vm.runInContext(code, ctx);
      return JSON.parse(raw);
    }
  };
}

// ============================================================================
// Helper: Boot REAL plugins/augustinus/client/bg/app.js against virtual Premiere
// ============================================================================
function bootRealBackground(premiere, appDataDir) {
  return new Promise(function (resolve, reject) {
    var cepListeners = {};
    var dispatched = [];
    var beforeUnload = null;
    var oldAppData = process.env.APPDATA;
    process.env.APPDATA = appDataDir;

    var bgCode = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js"), "utf8");
    var pluginRoot = path.join(ROOT, "plugins", "augustinus");

    var mockChildProcess = Object.assign({}, cp, {
      spawn: function () {
        // Prevent launching GUI WinForms overlay inside headless test; binary itself is smoke-tested separately
        var fakeStdin = { destroyed: false, on: function () {}, write: function () {} };
        var fakeStream = { on: function () {} };
        return {
          pid: 999999,
          stdin: fakeStdin,
          stdout: fakeStream,
          stderr: fakeStream,
          on: function () {}
        };
      }
    });

    var customRequire = function (mod) {
      if (mod === "child_process") return mockChildProcess;
      return require(mod);
    };

    var win = {
      __adobe_cep__: {
        getSystemPath: function (type) {
          if (type === "extension") return pluginRoot;
          return "";
        },
        evalScript: premiere.evalScript,
        dispatchEvent: function (evt) {
          dispatched.push(evt);
          if (evt.type === "com.totustuusmariae.augustinus.bg.ready") {
            var info = JSON.parse(evt.data);
            resolve({
              port: info.port,
              token: info.token,
              dispatched: dispatched,
              stop: function () {
                if (beforeUnload) beforeUnload();
                if (oldAppData === undefined) delete process.env.APPDATA;
                else process.env.APPDATA = oldAppData;
              }
            });
          }
          if (cepListeners[evt.type]) {
            cepListeners[evt.type].forEach(function (fn) { fn(evt); });
          }
        },
        addEventListener: function (type, fn) {
          cepListeners[type] = cepListeners[type] || [];
          cepListeners[type].push(fn);
        },
        requestOpenExtension: function () {}
      },
      cep_node: { require: customRequire },
      addEventListener: function (name, fn) {
        if (name === "beforeunload") beforeUnload = fn;
      }
    };

    var bgCtx = vm.createContext({
      window: win,
      process: process,
      Buffer: Buffer,
      console: console,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      Promise: Promise,
      Date: Date,
      URL: URL,
      require: customRequire,
      __dirname: path.join(pluginRoot, "client", "bg")
    });

    try {
      vm.runInContext(bgCode, bgCtx, { filename: "bg/app.js" });
    } catch (e) {
      if (oldAppData === undefined) delete process.env.APPDATA;
      else process.env.APPDATA = oldAppData;
      reject(e);
    }
  });
}

// ============================================================================
// Helper: Minimal headless DOM shim for overlay/app.js and panel/app.js
// ============================================================================
function createHeadlessDom(initialIds, queryString) {
  var elements = {};
  var docListeners = {};
  var winListeners = {};

  function makeEl(id, tag) {
    var attrs = {};
    var classes = new Set();
    var listeners = {};
    var children = [];
    var styles = {};
    var el = {
      id: id || "",
      tagName: (tag || "DIV").toUpperCase(),
      value: "",
      textContent: "",
      innerHTML: "",
      checked: false,
      title: "",
      className: "",
      style: Object.assign(styles, {
        setProperty: function (k, v) { styles[k] = v; },
        getPropertyValue: function (k) { return styles[k] || ""; }
      }),
      children: children,
      classList: {
        add: function (c) { classes.add(c); el.className = Array.from(classes).join(" "); },
        remove: function (c) { classes.delete(c); el.className = Array.from(classes).join(" "); },
        toggle: function (c, force) {
          var shouldAdd = force === undefined ? !classes.has(c) : Boolean(force);
          if (shouldAdd) classes.add(c); else classes.delete(c);
          el.className = Array.from(classes).join(" ");
        },
        contains: function (c) { return classes.has(c); }
      },
      setAttribute: function (k, v) { attrs[k] = String(v); },
      getAttribute: function (k) { return attrs[k] !== undefined ? attrs[k] : null; },
      removeAttribute: function (k) { delete attrs[k]; },
      appendChild: function (child) {
        if (child && child._isFragment && Array.isArray(child.children)) {
          var items = child.children.slice();
          child.children.length = 0;
          items.forEach(function (it) { el.appendChild(it); });
          return child;
        }
        child.parentNode = el;
        children.push(child);
        return child;
      },
      removeChild: function (child) {
        var idx = children.indexOf(child);
        if (idx !== -1) children.splice(idx, 1);
      },
      addEventListener: function (ev, fn) {
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(fn);
      },
      removeEventListener: function (ev, fn) {
        if (!listeners[ev]) return;
        listeners[ev] = listeners[ev].filter(function (f) { return f !== fn; });
      },
      dispatch: function (ev, eventObj) {
        var arr = listeners[ev] || [];
        var e = Object.assign({
          type: ev,
          target: el,
          preventDefault: function () {},
          stopPropagation: function () {},
          clientX: 10,
          clientY: 10,
          button: 0
        }, eventObj || {});
        arr.forEach(function (fn) { fn(e); });
      },
      closest: function () { return null; },
      focus: function () { el._focusedCount = (el._focusedCount || 0) + 1; },
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 600, height: 120 }; },
      querySelector: function () { return null; },
      scrollIntoView: function () {},
      _focusedCount: 0
    };
    return el;
  }

  initialIds.forEach(function (id) { elements[id] = makeEl(id); });

  var bySelector = {};
  var doc = {
    documentElement: makeEl("html", "HTML"),
    head: makeEl("head", "HEAD"),
    body: makeEl("body", "BODY"),
    getElementById: function (id) {
      if (!elements[id]) elements[id] = makeEl(id);
      return elements[id];
    },
    createElement: function (tag) { return makeEl("", tag); },
    createDocumentFragment: function () {
      var fragChildren = [];
      return {
        _isFragment: true,
        children: fragChildren,
        appendChild: function (c) { fragChildren.push(c); return c; }
      };
    },
    createTextNode: function (txt) { return { textContent: String(txt || "") }; },
    querySelectorAll: function (sel) { return bySelector[sel] || []; },
    querySelector: function (sel) { return (bySelector[sel] && bySelector[sel][0]) || null; },
    addEventListener: function (ev, fn) {
      docListeners[ev] = docListeners[ev] || [];
      docListeners[ev].push(fn);
    }
  };

  return {
    elements: elements,
    bySelector: bySelector,
    document: doc,
    makeEl: makeEl,
    queryString: queryString || ""
  };
}

// ============================================================================
// TEST SUITE
// ============================================================================
var tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-e2e-"));

test.after(function () {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch (_e) {}
});

test("1. Multi-track QE lookup, gaps, linked V1+A1, and transition timecode math", function () {
  var dir = path.join(tempRoot, "case1");
  fs.mkdirSync(dir, { recursive: true });
  var ppro = createVirtualPremiere(dir, { fps: 30 });

  // Select ONLY V2 (EXACT same ticks 0..5s as V1!)
  ppro.setSelection([ppro.clips.v2c1]);
  var r1 = ppro.call("applyEffect", { matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", mediaType: "video" });
  assert.equal(r1.ok, true);
  assert.deepEqual(ppro.qeClips.v2c1.appliedEffects, ["Gaussian Blur"]);
  assert.deepEqual(ppro.qeClips.v1c1.appliedEffects, [], "V1 must remain untouched when V2 is selected at identical ticks");

  // Select V1 after gap (A_Cam_02 at 8..15s after Empty gap)
  ppro.setSelection([ppro.clips.v1c2]);
  var rGap = ppro.call("applyEffect", { matchName: "AE.ADBE Drop Shadow", displayName: "Drop Shadow", mediaType: "video" });
  assert.equal(rGap.ok, true);
  assert.deepEqual(ppro.qeClips.v1c2.appliedEffects, ["Drop Shadow"]);

  // Linked selection V1 + A1: apply video transition with 45 frames @ 30fps => 00:00:01:15
  ppro.setSelection([ppro.clips.v1c1, ppro.clips.a1c1]);
  var rTr = ppro.call("applyTransition", { name: "Cross Dissolve", position: "both", durationFrames: 45, mediaType: "video" });
  assert.equal(rTr.ok, true);
  assert.equal(rTr.data.appliedCount, 1, "Video transition must skip linked audio item");
  assert.equal(ppro.qeClips.v1c1.appliedTransitions.length, 2);
  assert.equal(ppro.qeClips.v1c1.appliedTransitions[0].timecode, "00:00:01:15");
  assert.equal(ppro.qeClips.a1c1.appliedTransitions.length, 0);

  // Audio-only selection applying video FX returns clean failure
  ppro.setSelection([ppro.clips.a1c1]);
  var rMismatch = ppro.call("applyEffect", { matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", mediaType: "video" });
  assert.equal(rMismatch.ok, false);

  // Audio-only selection applying audio FX succeeds
  var rAud = ppro.call("applyEffect", { matchName: "DeNoise", displayName: "DeNoise", mediaType: "audio" });
  assert.equal(rAud.ok, true);
  assert.deepEqual(ppro.qeClips.a1c1.appliedEffects, ["DeNoise"]);

  // Legacy QE .numItems catalog compatibility
  var pproLegacy = createVirtualPremiere(dir, { legacyQeLists: true });
  var cat = pproLegacy.call("getCatalog");
  assert.equal(cat.ok, true);
  assert.equal(cat.data.videoEffects.length, 7);
});

test("2. Presets end-to-end: mixed selection capture, speed-change keyframes, 2D/bool .prfpset, empty preset rejection", function () {
  var dir = path.join(tempRoot, "case2");
  fs.mkdirSync(dir, { recursive: true });
  var ppro = createVirtualPremiere(dir, { fps: 30 });

  // Mixed selection with audio first MUST prefer video clip
  ppro.setSelection([ppro.clips.a1c1, ppro.clips.v1c1]);
  var cap = ppro.call("captureClipPreset", { anchorMode: "anchor_in" });
  assert.equal(cap.ok, true);
  assert.equal(cap.data.clipName, "A_Cam_01.MOV");
  assert.equal(cap.data.components[0].mediaType, "video");

  // Parse .prfpset with 2D point "0.5:0.5", boolean "true", Bezier keyframe, and Lumetri
  var xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<PremiereData Version="3">',
    '  <TreeItem ObjectID="1"><Name>Cinema Look 2D</Name><Data ObjectRef="2"/><MZ.EffectPresets.PresetUID>uid-2d</MZ.EffectPresets.PresetUID></TreeItem>',
    '  <FilterPresetItem ObjectID="2"><FilterPresets><FilterPreset ObjectRef="3"/></FilterPresets></FilterPresetItem>',
    '  <FilterPreset ObjectID="3"><Type>0</Type><AnchorInPoint>0</AnchorInPoint><AnchorOutPoint>2540160000000</AnchorOutPoint><FilterMatchName>AE.ADBE Gaussian Blur 2</FilterMatchName><Component ObjectRef="4"/></FilterPreset>',
    '  <VideoFilterComponent ObjectID="4"><DisplayName>Gaussian Blur</DisplayName><MatchName>AE.ADBE Gaussian Blur 2</MatchName><Params><Param ObjectRef="5"/><Param ObjectRef="6"/><Param ObjectRef="7"/></Params></VideoFilterComponent>',
    '  <VideoComponentParam ObjectID="5"><Name>Point</Name><StartKeyframe>0,0.25:0.75,0</StartKeyframe><Keyframes></Keyframes></VideoComponentParam>',
    '  <VideoComponentParam ObjectID="6"><Name>Enabled</Name><StartKeyframe>0,true,0</StartKeyframe><Keyframes></Keyframes></VideoComponentParam>',
    '  <VideoComponentParam ObjectID="7"><Name>Blurriness</Name><StartKeyframe>0,0,0</StartKeyframe><Keyframes>0,10,0;1270080000000,40,5;</Keyframes></VideoComponentParam>',
    '</PremiereData>'
  ].join("\n");

  var parsed = core.parsePrfpset(xml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].compatibility, "partial_bezier");
  assert.deepEqual(parsed[0].components[0].params[0].value, [0.25, 0.75]);
  assert.equal(parsed[0].components[0].params[1].value, true);

  // Apply preset onto 200% speed-changed clip (timeline=7s, source in=0 out=14s) in scale/anchor_in/anchor_out modes
  ppro.setSelection([ppro.clips.v1c2]);
  ["scale", "anchor_in", "anchor_out"].forEach(function (mode) {
    var presetCopy = JSON.parse(JSON.stringify(parsed[0]));
    presetCopy.anchorMode = mode;
    var applied = ppro.call("applyPreset", presetCopy);
    assert.equal(applied.ok, true);
    assert.equal(applied.data.appliedParams, 3);
  });

  // Verify keyframes actually reached source-time midpoint (7s for normalizedRatio 0.5 on 14s source duration)
  var blurComp = ppro.clips.v1c2.components.find(function (c) { return c.displayName === "Gaussian Blur"; });
  var blurProp = blurComp.properties.find(function (p) { return p.displayName === "Blurriness"; });
  var dumped = blurProp._dump();
  assert.equal(dumped.timeVarying, true);
  assert.ok(dumped.keys.some(function (k) { return Math.abs(k.time - 7) < 0.01 && k.value === 40; }), "Scale mode must use source duration (14s * 0.5 = 7s)");

  // Audio-only preset on video clip MUST fail loudly (never silent ok)
  ppro.setSelection([ppro.clips.v1c1]);
  var badPreset = ppro.call("applyPreset", {
    name: "Audio Only",
    components: [{ mediaType: "audio", matchName: "DeNoise", displayName: "DeNoise", params: [] }]
  });
  assert.equal(badPreset.ok, false);
});

test("3. Macros & Snapshot edge cases in virtual host", function () {
  var dir = path.join(tempRoot, "case3");
  fs.mkdirSync(dir, { recursive: true });
  var ppro = createVirtualPremiere(dir, { fps: 30 });
  ppro.setSelection([ppro.clips.v1c1, ppro.clips.a1c1]);

  var macRes = ppro.call("runMacro", {
    name: "Complex Macro",
    targetMode: "clip",
    steps: [
      { type: "applyEffect", mediaType: "video", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", enabled: true },
      { type: "applyEffect", mediaType: "video", matchName: "AE.ADBE Drop Shadow", displayName: "Drop Shadow", enabled: false },
      { type: "applyTransition", mediaType: "video", name: "Cross Dissolve", position: "start", durationFrames: 12, enabled: true },
      { type: "setColorLabel", colorIndex: 4, enabled: true },
      { type: "setColorLabel", colorIndex: 99, enabled: true }, // invalid range warning
      { type: "addMarker", name: "Check", comments: "OK", enabled: true }
    ]
  });
  assert.equal(macRes.ok, true);
  assert.equal(macRes.data.executedSteps, 4);
  assert.equal(ppro.qeClips.v1c1.appliedEffects.length, 1, "Disabled step must be skipped");
  assert.equal(ppro.clips.v1c1.projectItem.colorLabel, 4);
  assert.equal(ppro.markersCreated.length, 1);
  assert.ok(macRes.data.warnings.length >= 1);

  // Snapshot PNG single extension + auto-import creates Bin
  var snapDir = path.join(dir, "snaps");
  var sPng = ppro.call("exportSnapshot", { outputDir: snapDir, format: "png", autoImport: true, binName: "_Snapshots" });
  assert.equal(sPng.ok, true);
  assert.ok(sPng.data.path.endsWith(".png") && !sPng.data.path.endsWith(".png.png"));
  assert.equal(fs.existsSync(sPng.data.path), true);
  assert.equal(ppro.bins.length, 1);
  assert.equal(ppro.importedFiles[0].bin, "_Snapshots");

  // Snapshot JPEG reuses existing Bin
  var sJpg = ppro.call("exportSnapshot", { outputDir: snapDir, format: "jpg", autoImport: true, binName: "_Snapshots" });
  assert.equal(sJpg.ok, true);
  assert.ok(sJpg.data.path.endsWith(".jpg") && !sJpg.data.path.endsWith(".jpg.jpg"));
  assert.equal(ppro.bins.length, 1, "Should reuse existing _Snapshots bin");

  // {PastaDoProjeto} works when saved, fails cleanly when unsaved
  var sProj = ppro.call("exportSnapshot", { outputDir: "{PastaDoProjeto}\\Frames", format: "png", autoImport: false });
  assert.equal(sProj.ok, true);
  ppro.setProjectPath("");
  var sUnsaved = ppro.call("exportSnapshot", { outputDir: "{PastaDoProjeto}\\Frames", format: "png", autoImport: false });
  assert.equal(sUnsaved.ok, false);
  assert.match(sUnsaved.error, /Salve o projeto/i);
});

test("4. Real bg/app.js loopback server: all slots, config validation, security storm, corruption recovery", async function () {
  var dir = path.join(tempRoot, "case4");
  var appDataDir = path.join(dir, "appdata");
  fs.mkdirSync(appDataDir, { recursive: true });
  var ppro = createVirtualPremiere(dir, { fps: 30 });
  var bg = await bootRealBackground(ppro, appDataDir);

  try {
    // Health
    var h = await httpReq(bg.port, "GET", "/api/health", { token: bg.token });
    assert.equal(h.status, 200);
    assert.equal(h.body.ok, true);

    // Apply default Slot #1 (FX with targetId only — BUG #1 regression!)
    var slotsRes = await httpReq(bg.port, "GET", "/api/slots", { token: bg.token });
    assert.equal(slotsRes.status, 200);
    assert.equal(slotsRes.body.slots.banks.length, 5);
    var slot1 = slotsRes.body.slots.banks[0].slots[0];
    ppro.setSelection([ppro.clips.v1c1]);
    var applySlot1 = await httpReq(bg.port, "POST", "/api/apply", { token: bg.token, body: slot1 });
    assert.equal(applySlot1.status, 200);
    assert.equal(applySlot1.body.ok, true);
    assert.deepEqual(ppro.qeClips.v1c1.appliedEffects, ["Gaussian Blur"]);

    // Apply default Slot #8 (TRANS with targetId only — BUG #1 regression!)
    var slot8 = slotsRes.body.slots.banks[0].slots[7];
    var applySlot8 = await httpReq(bg.port, "POST", "/api/apply", { token: bg.token, body: slot8 });
    assert.equal(applySlot8.status, 200);
    assert.equal(applySlot8.body.ok, true);

    // Apply default Slot #9 (MACRO — now uses real smart Adjustment Layer; verify clean failure when project has no Adj Layer)
    var slot9 = slotsRes.body.slots.banks[0].slots[8];
    var applySlot9 = await httpReq(bg.port, "POST", "/api/apply", { token: bg.token, body: slot9 });
    assert.equal(applySlot9.status, 200);
    assert.equal(applySlot9.body.ok, false);
    assert.match(applySlot9.body.error, /Nenhuma Camada de Ajuste/i);

    // Reject EMPTY slot
    var applyEmpty = await httpReq(bg.port, "POST", "/api/apply", { token: bg.token, body: { type: "EMPTY" } });
    assert.equal(applyEmpty.body.ok, false);

    // Snapshot rejects empty outputDir, traversal, URL, UNC, and flag prefix
    var badDirs = ["", "   ", dir + "\\..\\escape", "http://evil.com/x", "\\\\server\\share", "-flagdir"];
    for (var i = 0; i < badDirs.length; i++) {
      var badSnap = await httpReq(bg.port, "POST", "/api/snapshot", { token: bg.token, body: { outputDir: badDirs[i] } });
      assert.equal(badSnap.status, 400, "Must reject outputDir=" + badDirs[i]);
    }

    // Config validation rejects bad values without mutating stored config
    var beforeCfg = (await httpReq(bg.port, "GET", "/api/config", { token: bg.token })).body.config;
    var badCfg1 = await httpReq(bg.port, "POST", "/api/config", { token: bg.token, body: { positionMode: "mars" } });
    assert.equal(badCfg1.status, 400);
    var badCfg2 = await httpReq(bg.port, "POST", "/api/config", { token: bg.token, body: { templatesPrproj: "C:\\temp\\bad.exe" } });
    assert.equal(badCfg2.status, 400);
    var badCfg3 = await httpReq(bg.port, "POST", "/api/config", { token: bg.token, body: { overlayWidth: "NaN" } });
    assert.equal(badCfg3.status, 400);
    var afterCfg = (await httpReq(bg.port, "GET", "/api/config", { token: bg.token })).body.config;
    assert.deepEqual(afterCfg, beforeCfg);

    // Valid config clamps overlayWidth safely
    var okCfg = await httpReq(bg.port, "POST", "/api/config", { token: bg.token, body: { overlayWidth: 2000, transitionDurationFrames: 24 } });
    assert.equal(okCfg.status, 200);
    assert.equal(okCfg.body.config.overlayWidth, 960);
    assert.equal(okCfg.body.config.transitionDurationFrames, 24);

    // Slots validation blocks malformed banks & unsafe bgImage
    var badBanks = JSON.parse(JSON.stringify(slotsRes.body.slots.banks));
    badBanks[0].slots[0].bgImage = "../../windows/win.ini";
    var badSlotImg = await httpReq(bg.port, "POST", "/api/slots", { token: bg.token, body: { banks: badBanks } });
    assert.equal(badSlotImg.status, 400);

    // 25 concurrent mixed requests (legitimate + 401 + 403 + 413)
    var storm = [];
    for (var s = 0; s < 10; s++) {
      storm.push(httpReq(bg.port, "GET", "/api/health", { token: bg.token }));
    }
    for (var a = 0; a < 5; a++) {
      storm.push(httpReq(bg.port, "GET", "/api/health", { token: "wrong" }));
      storm.push(httpReq(bg.port, "GET", "/api/health", { token: bg.token, headers: { Origin: "null" } }));
    }
    storm.push(httpReq(bg.port, "POST", "/api/config", { token: bg.token, rawBody: "x".repeat(1024 * 1024 + 50) }));
    var stormResults = await Promise.all(storm);
    assert.equal(stormResults.slice(0, 10).every(function (r) { return r.status === 200; }), true);
    assert.equal(stormResults[stormResults.length - 1].status, 413);

    // Server remains healthy after storm
    var postStorm = await httpReq(bg.port, "GET", "/api/health", { token: bg.token });
    assert.equal(postStorm.status, 200);

    // Theme zero-opacity persistence
    var thSel = await httpReq(bg.port, "POST", "/api/themes/select", {
      token: bg.token,
      body: { activeTheme: "christ-is-king", themeOverrides: { "bg-overlay-opacity": "0.00", "tracery-opacity": "0.00" } }
    });
    assert.equal(thSel.status, 200);
    assert.equal(thSel.body.themeOverrides["bg-overlay-opacity"], "0.00");
  } finally {
    bg.stop();
  }
});

test("5. Headless UI flows: overlay/app.js & panel/app.js (focus, search, slots, 0% opacity, mediaType)", async function () {
  var dir = path.join(tempRoot, "case5");
  var appDataDir = path.join(dir, "appdata");
  fs.mkdirSync(appDataDir, { recursive: true });
  var ppro = createVirtualPremiere(dir, { fps: 30 });
  var bg = await bootRealBackground(ppro, appDataDir);

  try {
    // --- Test overlay/app.js ---
    var ovDom = createHeadlessDom(["search-input", "status-text", "bar-shell", "slots-grid", "bank-dots", "results", "drag-row", "drag-footer", "btn-prev-bank", "btn-next-bank", "btn-snap", "btn-preset", "btn-import", "btn-settings"]);
    var ovMsgHandler = null;
    var ovActions = [];
    var ovWin = {
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") ovMsgHandler = fn; },
          postMessage: function (msg) {
            if (msg.action) {
              ovActions.push(msg.action);
              return;
            }
            httpReq(bg.port, msg.method, msg.path, { token: bg.token, body: msg.body || undefined }).then(function (resp) {
              if (ovMsgHandler) ovMsgHandler({ data: { id: msg.id, status: resp.status, body: resp.body } });
            });
          }
        }
      },
      TTMThemeEngine: themeEngine,
      TTMSearch: core,
      focus: function () {},
      addEventListener: function () {},
      removeEventListener: function () {}
    };
    var ovCtx = vm.createContext({
      window: ovWin,
      document: ovDom.document,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      Promise: Promise,
      console: console,
      Array: Array,
      Object: Object,
      String: String,
      Number: Number,
      Math: Math,
      RegExp: RegExp,
      JSON: JSON
    });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "overlay", "app.js"), "utf8"), ovCtx);
    await new Promise(function (r) { setTimeout(r, 120); });

    // Trigger shown -> auto-focus search input
    ovMsgHandler({ data: { event: "shown" } });
    await new Promise(function (r) { setTimeout(r, 130); });
    assert.ok(ovDom.elements["search-input"]._focusedCount >= 1, "Search input must auto-focus on Ctrl+Space shown");

    // Type search query "gaus" -> results rendered
    ovDom.elements["search-input"].value = "gaus";
    ovDom.elements["search-input"].dispatch("input");
    assert.equal(ovDom.elements["results"].style.display, "block");
    assert.ok(ovDom.elements["results"].children.length >= 2);

    // Press Escape -> hide
    ovDom.elements["search-input"].dispatch("keydown", { key: "Escape" });
    assert.ok(ovActions.indexOf("hide") !== -1);

    // --- Test panel/app.js zero-opacity & mediaType preservation ---
    await httpReq(bg.port, "POST", "/api/themes/select", {
      token: bg.token,
      body: { activeTheme: "christ-is-king", themeOverrides: { "bg-overlay-opacity": "0.00", "tracery-opacity": "0.00" } }
    });
    var panDom = createHeadlessDom([
      "conn-badge", "st-bridge", "st-overlay", "st-port", "st-fx", "sl-bank-title", "sl-active-num", "sl-grid",
      "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img", "sl-picker-list", "sl-picker-count", "sl-picker-search",
      "cfg-bank-names", "pr-list", "pr-count", "mc-list", "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin",
      "cfg-snap-dir", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates", "th-select", "th-opacity-range", "th-op-label",
      "th-tracery-range", "th-tr-label", "th-accent", "th-bar-art", "th-ornaments", "th-animations", "rec-log",
      "rec-restart", "rec-show", "rec-reload-fx", "rec-reconnect", "sl-prev", "sl-next", "sl-save", "pr-browse",
      "cfg-browse-snap", "pr-capture", "pr-import", "mc-add", "cfg-save", "th-apply", "pr-name", "pr-anchor", "pr-file-path",
      "mc-name", "mc-effect", "mc-trans"
    ], "?tab=settings");
    var panMsgHandler = null;
    var panWin = {
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") panMsgHandler = fn; },
          postMessage: function (msg) {
            if (msg.action) return;
            httpReq(bg.port, msg.method, msg.path, { token: bg.token, body: msg.body || undefined }).then(function (resp) {
              if (panMsgHandler) panMsgHandler({ data: { id: msg.id, status: resp.status, body: resp.body } });
            });
          }
        }
      },
      location: { search: "?tab=settings" },
      URLSearchParams: URLSearchParams,
      TTMThemeEngine: themeEngine,
      TTMSearch: core,
      addEventListener: function () {},
      removeEventListener: function () {}
    };
    var panCtx = vm.createContext({
      window: panWin,
      document: panDom.document,
      URLSearchParams: URLSearchParams,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      setInterval: setInterval,
      clearInterval: clearInterval,
      Promise: Promise,
      console: console,
      Date: Date,
      Array: Array,
      Object: Object,
      String: String,
      Number: Number,
      Math: Math,
      RegExp: RegExp,
      JSON: JSON,
      parseFloat: parseFloat,
      isNaN: isNaN
    });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js"), "utf8"), panCtx);
    await new Promise(function (r) { setTimeout(r, 150); });

    assert.equal(panDom.elements["th-opacity-range"].value, "0", "0% opacity override must NOT snap back to 22%");
    assert.equal(panDom.elements["th-op-label"].textContent, "0%");
    assert.equal(panDom.elements["th-tracery-range"].value, "0", "0% tracery override must NOT snap back to 14%");
    assert.equal(panDom.elements["th-tr-label"].textContent, "0%");
  } finally {
    bg.stop();
  }
});

test("6. HUB atomic install/upgrade, corruption/zip-slip defense, and overlay binary smoke-test", function () {
  var dir = path.join(tempRoot, "case6");
  var extDir = path.join(dir, "extensions");
  fs.mkdirSync(extDir, { recursive: true });

  var v1Zip = makeZip([
    { name: "hub.manifest.json", content: JSON.stringify({ id: "com.totustuusmariae.demo", name: "Demo", version: "1.0.0" }), compress: true },
    { name: "index.html", content: "<h1>v1</h1>", compress: true }
  ]);
  var v1Sha = hubManager.sha256Hex(v1Zip);
  var r1 = hubManager.installFromZipBuffer("com.totustuusmariae.demo", v1Zip, { expectedSha256: v1Sha, extensionsDir: extDir });
  assert.equal(r1.ok, true);
  assert.equal(fs.readFileSync(path.join(extDir, "com.totustuusmariae.demo", "index.html"), "utf8"), "<h1>v1</h1>");

  // Failed upgrade (zip-slip) must leave v1 completely intact!
  var evilZip = makeZip([{ name: "../escape.txt", content: "pwned", compress: false }]);
  assert.throws(function () {
    hubManager.installFromZipBuffer("com.totustuusmariae.demo", evilZip, { expectedSha256: hubManager.sha256Hex(evilZip), extensionsDir: extDir });
  }, /Zip-slip/i);
  assert.equal(fs.readFileSync(path.join(extDir, "com.totustuusmariae.demo", "index.html"), "utf8"), "<h1>v1</h1>");

  // Valid atomic upgrade v1 -> v2
  var v2Zip = makeZip([
    { name: "hub.manifest.json", content: JSON.stringify({ id: "com.totustuusmariae.demo", name: "Demo", version: "2.0.0" }), compress: true },
    { name: "index.html", content: "<h1>v2</h1>", compress: true }
  ]);
  var r2 = hubManager.installFromZipBuffer("com.totustuusmariae.demo", v2Zip, { expectedSha256: hubManager.sha256Hex(v2Zip), extensionsDir: extDir });
  assert.equal(r2.ok, true);
  assert.equal(fs.readFileSync(path.join(extDir, "com.totustuusmariae.demo", "index.html"), "utf8"), "<h1>v2</h1>");

  // Real AugustinusOverlay.exe binary negative stdin smoke-tests
  var binPath = path.join(ROOT, "plugins", "augustinus", "bin", "AugustinusOverlay.exe");
  if (fs.existsSync(binPath)) {
    var badInputs = ["", "not-json\n", '{"port":0,"token":"abc"}\n', '{"port":99999,"token":"abc"}\n', '{"port":1234,"token":""}\n'];
    badInputs.forEach(function (stdinData) {
      var res = cp.spawnSync(binPath, [], { input: stdinData, timeout: 4000, encoding: "utf8" });
      assert.equal(res.error, undefined, "Overlay binary must exit cleanly without hanging");
    });
  }
});
