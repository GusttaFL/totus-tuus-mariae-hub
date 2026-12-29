"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");
var http = require("http");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var TICKS_PER_SEC = 254016000000;

var core = require(path.join(ROOT, "packages", "core-bridge"));
var themeEngine = require(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"));

function httpReq(port, method, reqPath, opts) {
  var o = opts || {};
  return new Promise(function (resolve, reject) {
    var payload = o.rawBody !== undefined ? o.rawBody : (o.body !== undefined ? JSON.stringify(o.body) : "");
    var headers = Object.assign({}, o.headers || {});
    if (o.token) headers["X-TTM-Token"] = o.token;
    if (method === "POST" && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (method === "POST" && !headers["Content-Length"]) headers["Content-Length"] = Buffer.byteLength(payload, "utf8");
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

function makeTimeObj(sec) {
  var s = Number(sec);
  return { seconds: s, ticks: String(Math.round(s * TICKS_PER_SEC)) };
}

function createExtremePremiere(tempDir, options) {
  var opts = options || {};
  var fps = opts.fps || 30;
  var timebase = opts.timebase || Math.round(TICKS_PER_SEC / fps);
  var localePtBr = Boolean(opts.ptBr);
  var finiteAdjMaxSec = opts.finiteAdjMaxSec || null;
  var allowAddTracks = opts.allowAddTracks !== false;
  var unsortedInsert = Boolean(opts.unsortedInsert);
  var tickRoundingOffset = opts.tickRoundingOffset || 0;
  var throwOnEffect = opts.throwOnEffect || "";

  var videoEffects = ["Gaussian Blur", "Drop Shadow", "Transform", "Crop", "VR Glow", "Unsharp Mask", "Lumetri Color"];
  var audioEffects = ["Parametric Equalizer", "Multiband Compressor", "DeNoise"];
  var videoTransitions = ["Cross Dissolve", "Dip to Black", "Film Dissolve"];
  var audioTransitions = ["Constant Power", "Exponential Fade"];

  var undoBalance = 0;
  var undoStarts = 0;
  var undoEnds = 0;
  var addTracksCalls = 0;
  var importedFiles = [];
  var markersCreated = [];
  var bins = [];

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
    "Multiband Compressor": "Multiband Compressor",
    "DeNoise": "DeNoise"
  };

  function makeProp(name, initVal, optsProp) {
    var po = optsProp || {};
    var val = initVal;
    var tv = Boolean(po.timeVarying);
    var keys = [];
    return {
      displayName: name,
      getValue: function () { return val; },
      setValue: function (v) { val = v; },
      isTimeVarying: function () { return tv; },
      setTimeVarying: function (flag) { tv = Boolean(flag); },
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

  var clipSeq = 1;
  function makeClip(cfg) {
    var mediaType = cfg.mediaType || "video";
    var comps = cfg.components ? cfg.components.slice() : (
      mediaType === "audio"
        ? [
          makeComponent("AE.ADBE Volume", "Volume", [makeProp("Level", 0)]),
          makeComponent("AE.ADBE Panner", "Panner", [makeProp("Balance", 0)])
        ]
        : (
          localePtBr
            ? [
              makeComponent("PR.Localized.Motion", "Movimento", [
                makeProp("Escala", 100),
                makeProp("Scale Width", 100),
                makeProp("Uniform Scale", true),
                makeProp("Rotação", 0)
              ]),
              makeComponent("PR.Localized.Opacity", "Opacidade", [
                makeProp("Opacidade", 100)
              ])
            ]
            : [
              makeComponent("AE.ADBE Motion", "Motion", [
                makeProp("Scale", 100, { timeVarying: Boolean(cfg.keyframedScale) }),
                makeProp("Scale Width", 100),
                makeProp("Uniform Scale", true),
                makeProp("Rotation", 0)
              ]),
              makeComponent("AE.ADBE Opacity", "Opacity", [
                makeProp("Opacity", 100)
              ])
            ]
        )
    );
    Object.defineProperty(comps, "numItems", { get: function () { return comps.length; } });

    var startSec = cfg.startSec;
    var endSec = cfg.endSec;
    var clip = {
      nodeId: cfg.nodeId || ("clip-" + (clipSeq++)),
      name: cfg.name || "Clip",
      mediaType: mediaType,
      isAdjustmentLayerClip: Boolean(cfg.isAdjustmentLayerClip),
      get start() { return { seconds: startSec, ticks: String(Math.round(startSec * TICKS_PER_SEC)) }; },
      set start(t) { startSec = Number(t.seconds); },
      get end() { return { seconds: endSec, ticks: String(Math.round(endSec * TICKS_PER_SEC)) }; },
      set end(t) {
        var nextEnd = Number(t.seconds);
        if (cfg.finiteMaxDurSec && (nextEnd - startSec) > cfg.finiteMaxDurSec) {
          endSec = startSec + cfg.finiteMaxDurSec;
        } else {
          endSec = nextEnd;
        }
      },
      inPoint: { seconds: cfg.inSec !== undefined ? cfg.inSec : 0 },
      outPoint: { seconds: cfg.outSec !== undefined ? cfg.outSec : Math.max(0.1, endSec - startSec) },
      components: comps,
      projectItem: {
        colorLabel: 0,
        setColorLabel: function (idx) { clip.projectItem.colorLabel = idx; }
      }
    };
    return clip;
  }

  function makeQeClip(domClip, applyRounding) {
    var appliedEffects = [];
    var appliedTransitions = [];
    return {
      type: "Clip",
      name: domClip.name,
      get start() {
        return { ticks: String(Number(domClip.start.ticks) + (applyRounding ? tickRoundingOffset : 0)) };
      },
      get end() {
        return { ticks: String(Number(domClip.end.ticks) - (applyRounding ? tickRoundingOffset : 0)) };
      },
      appliedEffects: appliedEffects,
      appliedTransitions: appliedTransitions,
      addVideoEffect: function (eff) {
        if (throwOnEffect && eff.name === throwOnEffect) {
          throw new Error("Simulated Premiere host exception on " + eff.name);
        }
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

  var qeVideoTracks = [];
  var qeAudioTracks = [];
  var domVideoTracks = [];
  var domAudioTracks = [];

  function addVideoTrack(initialClips, locked) {
    var clips = (initialClips || []).slice();
    Object.defineProperty(clips, "numItems", { get: function () { return clips.length; } });
    var qeItems = clips.map(function (c) { return makeQeClip(c, false); });
    var qeTr = {
      get numItems() { return qeItems.length; },
      getItemAt: function (i) { return qeItems[i]; }
    };
    qeVideoTracks.push(qeTr);

    var domTr = {
      clips: clips,
      _locked: Boolean(locked),
      _qeItems: qeItems,
      isLocked: function () { return domTr._locked; },
      overwriteClip: function (projItem, timeObj) {
        var s = Number(timeObj.seconds);
        var defaultDur = 5;
        var newClip = makeClip({
          name: projItem.name,
          mediaType: "video",
          startSec: s,
          endSec: s + (finiteAdjMaxSec ? Math.min(defaultDur, finiteAdjMaxSec) : defaultDur),
          finiteMaxDurSec: finiteAdjMaxSec,
          isAdjustmentLayerClip: true
        });
        if (unsortedInsert && clips.length > 0) {
          clips.unshift(newClip);
          qeItems.unshift(makeQeClip(newClip, true));
        } else {
          clips.push(newClip);
          qeItems.push(makeQeClip(newClip, true));
        }
        return newClip;
      }
    };
    domVideoTracks.push(domTr);
    return domTr;
  }

  function addAudioTrack(initialClips, locked) {
    var clips = (initialClips || []).slice();
    Object.defineProperty(clips, "numItems", { get: function () { return clips.length; } });
    var qeItems = clips.map(function (c) { return makeQeClip(c, false); });
    qeAudioTracks.push({
      get numItems() { return qeItems.length; },
      getItemAt: function (i) { return qeItems[i]; }
    });
    var domTr = {
      clips: clips,
      _locked: Boolean(locked),
      _qeItems: qeItems,
      isLocked: function () { return domTr._locked; }
    };
    domAudioTracks.push(domTr);
    return domTr;
  }

  Object.defineProperty(domVideoTracks, "numTracks", { get: function () { return domVideoTracks.length; } });
  Object.defineProperty(domAudioTracks, "numTracks", { get: function () { return domAudioTracks.length; } });

  var rootChildren = [];
  Object.defineProperty(rootChildren, "numItems", { get: function () { return rootChildren.length; } });

  function makeBin(name) {
    var ch = [];
    Object.defineProperty(ch, "numItems", { get: function () { return ch.length; } });
    return {
      type: 2,
      name: name,
      children: ch,
      createBin: function (subName) {
        var b = makeBin(subName);
        ch.push(b);
        bins.push(b);
        return b;
      }
    };
  }

  function makeProjectItem(name, itemOpts) {
    var io = itemOpts || {};
    return {
      type: io.type || 1,
      name: name,
      isSequence: function () { return Boolean(io.isSequence); },
      getMediaPath: function () { return io.mediaPath || ""; }
    };
  }

  var ctiSec = opts.ctiSec || 0;
  var selected = [];

  var activeSeq = {
    name: "EXTREME_MACRO_SEQ",
    timebase: String(timebase),
    videoTracks: domVideoTracks,
    audioTracks: domAudioTracks,
    getSelection: function () { return selected.slice(); },
    getPlayerPosition: function () { return makeTimeObj(ctiSec); },
    markers: {
      createMarker: function (timeSec) {
        var m = { timeSec: timeSec, name: "", comments: "" };
        markersCreated.push(m);
        return m;
      }
    }
  };

  var qeSeq = {
    get numVideoTracks() { return qeVideoTracks.length; },
    get numAudioTracks() { return qeAudioTracks.length; },
    get CTI() {
      return {
        timecode: "00:00:00:00",
        ticks: String(Math.round(ctiSec * TICKS_PER_SEC))
      };
    },
    getVideoTrackAt: function (i) { return qeVideoTracks[i] || null; },
    getAudioTrackAt: function (i) { return qeAudioTracks[i] || null; },
    addTracks: function (numVideo) {
      addTracksCalls++;
      if (!allowAddTracks) return;
      for (var i = 0; i < numVideo; i++) {
        addVideoTrack([], false);
      }
    }
  };

  var sandbox = {
    $: {
      "knights_of_the_editing_table.undead": {
        start: function () { undoBalance++; undoStarts++; },
        end: function () { undoBalance--; undoEnds++; }
      }
    },
    ProjectItemType: { BIN: 2, CLIP: 1 },
    Time: function () {
      var _s = 0;
      return {
        get seconds() { return _s; },
        set seconds(v) { _s = Number(v); },
        get ticks() { return String(Math.round(_s * TICKS_PER_SEC)); }
      };
    },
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
          try { fs.mkdirSync(fp, { recursive: true }); return true; } catch (_e) { return false; }
        }
      };
    },
    app: {
      enableQE: function () { return true; },
      project: {
        name: "ExtremeProject.prproj",
        path: path.join(tempDir, "ExtremeProject.prproj"),
        activeSequence: activeSeq,
        rootItem: {
          type: 2,
          name: "Root",
          children: rootChildren,
          createBin: function (name) {
            var b = makeBin(name);
            rootChildren.push(b);
            bins.push(b);
            return b;
          }
        },
        importFiles: function (files, _sup, targetBin) {
          for (var i = 0; i < files.length; i++) {
            importedFiles.push({ path: files[i], bin: targetBin ? targetBin.name : "Root" });
            if (opts.prprojImportProvidesAdj && targetBin) {
              targetBin.children.push(makeProjectItem(opts.prprojImportName || "Camada de Ajuste"));
            }
          }
          return true;
        }
      }
    },
    qe: {
      project: {
        getActiveSequence: function () { return qeSeq; },
        getVideoEffectList: function () { return videoEffects.slice(); },
        getAudioEffectList: function () { return audioEffects.slice(); },
        getVideoTransitionList: function () { return videoTransitions.slice(); },
        getAudioTransitionList: function () { return audioTransitions.slice(); },
        getVideoEffectByName: function (n) { return effectMap[n] ? { name: effectMap[n] } : null; },
        getAudioEffectByName: function (n) { return audioEffectMap[n] ? { name: audioEffectMap[n] } : null; },
        getVideoTransitionByName: function (n) { return videoTransitions.indexOf(n) !== -1 ? { name: n } : null; },
        getAudioTransitionByName: function (n) { return audioTransitions.indexOf(n) !== -1 ? { name: n } : null; }
      }
    },
    console: console
  };

  var ctx = vm.createContext(sandbox);
  var json2Code = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "json2.jsx"), "utf8");
  var pproCode = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "PPRO.jsx"), "utf8").replace(/^\s*#include\s+"json2\.jsx"\s*$/m, "");
  vm.runInContext(json2Code, ctx, { filename: "json2.jsx" });
  vm.runInContext(pproCode, ctx, { filename: "PPRO.jsx" });

  return {
    ctx: ctx,
    sandbox: sandbox,
    domVideoTracks: domVideoTracks,
    domAudioTracks: domAudioTracks,
    qeVideoTracks: qeVideoTracks,
    qeAudioTracks: qeAudioTracks,
    rootChildren: rootChildren,
    bins: bins,
    importedFiles: importedFiles,
    markersCreated: markersCreated,
    makeClip: makeClip,
    makeBin: makeBin,
    makeProjectItem: makeProjectItem,
    addVideoTrack: addVideoTrack,
    addAudioTrack: addAudioTrack,
    setSelection: function (arr) { selected = arr.slice(); },
    setCtiSec: function (s) { ctiSec = s; },
    getUndoStats: function () { return { balance: undoBalance, starts: undoStarts, ends: undoEnds }; },
    getAddTracksCalls: function () { return addTracksCalls; },
    evalScript: function (code, cb) {
      try {
        var res = vm.runInContext(code, ctx);
        cb(res === undefined ? "" : String(res));
      } catch (_e) {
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

function bootRealBackground(premiere, appDataDir) {
  return new Promise(function (resolve, reject) {
    var cepListeners = {};
    var oldAppData = process.env.APPDATA;
    process.env.APPDATA = appDataDir;

    var bgCode = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js"), "utf8");
    var pluginRoot = path.join(ROOT, "plugins", "augustinus");
    var beforeUnload = null;

    var mockChildProcess = Object.assign({}, cp, {
      spawn: function () {
        var fakeStdin = { destroyed: false, on: function () {}, write: function () {} };
        var fakeStream = { on: function () {} };
        return { pid: 999998, stdin: fakeStdin, stdout: fakeStream, stderr: fakeStream, on: function () {} };
      }
    });

    var customRequire = function (mod) {
      if (mod === "child_process") return mockChildProcess;
      return require(mod);
    };

    var win = {
      __adobe_cep__: {
        getSystemPath: function (t) { return t === "extension" ? pluginRoot : ""; },
        evalScript: premiere.evalScript,
        dispatchEvent: function (evt) {
          if (evt.type === "com.totustuusmariae.augustinus.bg.ready") {
            var info = JSON.parse(evt.data);
            resolve({
              port: info.port,
              token: info.token,
              stop: function () {
                if (beforeUnload) beforeUnload();
                if (oldAppData === undefined) delete process.env.APPDATA;
                else process.env.APPDATA = oldAppData;
              }
            });
          }
          if (cepListeners[evt.type]) cepListeners[evt.type].forEach(function (fn) { fn(evt); });
        },
        addEventListener: function (type, fn) {
          cepListeners[type] = cepListeners[type] || [];
          cepListeners[type].push(fn);
        },
        requestOpenExtension: function () {}
      },
      cep_node: { require: customRequire },
      addEventListener: function (name, fn) { if (name === "beforeunload") beforeUnload = fn; }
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

function createHeadlessDom(initialIds, queryString) {
  var elements = {};
  var bySelector = {};
  function makeEl(id, tag) {
    var attrs = {};
    var classes = new Set();
    var listeners = {};
    var children = [];
    var styles = {};
    var _innerHTML = "";
    var el = {
      id: id || "",
      tagName: (tag || "DIV").toUpperCase(),
      value: "",
      textContent: "",
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) {
        _innerHTML = String(v || "");
        if (_innerHTML === "") children.length = 0;
      },
      checked: false,
      disabled: false,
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
      addEventListener: function (ev, fn) { listeners[ev] = listeners[ev] || []; listeners[ev].push(fn); },
      removeEventListener: function (ev, fn) {
        if (!listeners[ev]) return;
        listeners[ev] = listeners[ev].filter(function (f) { return f !== fn; });
      },
      dispatch: function (ev, eventObj) {
        var arr = listeners[ev] || [];
        var e = Object.assign({ type: ev, target: el, preventDefault: function () {}, stopPropagation: function () {} }, eventObj || {});
        arr.forEach(function (fn) { fn(e); });
      },
      closest: function () { return null; },
      focus: function () {},
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 600, height: 120 }; },
      querySelector: function () { return null; },
      scrollIntoView: function () {}
    };
    return el;
  }

  initialIds.forEach(function (id) { elements[id] = makeEl(id); });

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
    addEventListener: function () {}
  };

  return { elements: elements, bySelector: bySelector, document: doc, makeEl: makeEl, queryString: queryString || "" };
}

var tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-macro-extreme-"));
test.after(function () {
  try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (_e) {}
});

// ============================================================================
// BLOCK 1: Smart Adjustment Layer discovery, false positives & fallback
// ============================================================================
test("extreme-macro 1: localized Adjustment Layer discovery, false-positive guard, .prproj import & fallback", function () {
  var dir = path.join(tempRoot, "block1");
  fs.mkdirSync(dir, { recursive: true });

  // 1a. 4-level deep nested bins across EN / PT-BR / ES / FR / DE
  ["Adjustment Layer 2", "Camada de Ajuste 3", "Capa de ajuste", "Calque d'effets", "Einstellungsebene"].forEach(function (locName) {
    var ppro = createExtremePremiere(dir);
    var v1c = ppro.makeClip({ name: "Base.MOV", startSec: 2, endSec: 6 });
    ppro.addVideoTrack([v1c]);
    ppro.addVideoTrack([]);
    ppro.setSelection([v1c]);

    // Traps that must ALL be ignored!
    ppro.rootChildren.push(ppro.makeBin("Adjustment Layer"));
    ppro.rootChildren.push(ppro.makeProjectItem("Adjustment Layer Tutorial.mp4", { mediaPath: "C:\\videos\\adj.mp4" }));
    ppro.rootChildren.push(ppro.makeProjectItem("Adjustment Layer", { isSequence: true }));

    var b1 = ppro.makeBin("L1");
    var b2 = b1.createBin("L2");
    var b3 = b2.createBin("L3");
    var b4 = b3.createBin("L4");
    b4.children.push(ppro.makeProjectItem(locName));
    ppro.rootChildren.push(b1);

    var r = ppro.call("runMacro", {
      name: "Loc " + locName,
      targetMode: "adjustment",
      adjustment: { durationMode: "clip", align: "clip_start", scope: "per_clip", fallbackToClip: false },
      steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
    });
    assert.equal(r.ok, true, "Must find nested Adjustment Layer named: " + locName);
    assert.equal(r.data.placedAdjustmentLayers, 1);
    assert.equal(ppro.domVideoTracks[1].clips.length, 1);
    assert.equal(ppro.domVideoTracks[1].clips[0].name, locName);
    assert.equal(ppro.qeVideoTracks[0].getItemAt(0).appliedEffects.length, 0, "Base clip must remain untouched");
    assert.deepEqual(ppro.qeVideoTracks[1].getItemAt(0).appliedEffects, ["Gaussian Blur"]);
    assert.equal(ppro.getUndoStats().balance, 0);
  });

  // 1b. False positive only -> MUST fail with ZERO mutation when fallbackToClip: false
  var pproFalse = createExtremePremiere(dir);
  var baseClip = pproFalse.makeClip({ name: "Base.MOV", startSec: 0, endSec: 5 });
  pproFalse.addVideoTrack([baseClip]);
  pproFalse.setSelection([baseClip]);
  pproFalse.rootChildren.push(pproFalse.makeProjectItem("Adjustment Layer", { mediaPath: "D:\\media\\fake.mov" }));
  pproFalse.rootChildren.push(pproFalse.makeProjectItem("Camada de Ajuste", { isSequence: true }));

  var failNoAdj = pproFalse.call("runMacro", {
    name: "Need Adj",
    targetMode: "adjustment",
    adjustment: { fallbackToClip: false },
    steps: [
      { type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true },
      { type: "setColorLabel", colorIndex: 6, enabled: true },
      { type: "addMarker", name: "ShouldNotExist", enabled: true }
    ]
  });
  assert.equal(failNoAdj.ok, false);
  assert.match(failNoAdj.error, /Nenhuma Camada de Ajuste/i);
  assert.equal(pproFalse.qeVideoTracks[0].getItemAt(0).appliedEffects.length, 0);
  assert.equal(baseClip.projectItem.colorLabel, 0);
  assert.equal(pproFalse.markersCreated.length, 0);
  assert.equal(pproFalse.getAddTracksCalls(), 0);

  // 1c. fallbackToClip: true -> warns clearly and applies directly on clip
  var okFallback = pproFalse.call("runMacro", {
    name: "Fallback Adj",
    targetMode: "adjustment",
    adjustment: { fallbackToClip: true },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(okFallback.ok, true);
  assert.equal(okFallback.data.placedAdjustmentLayers, 0);
  assert.ok(okFallback.data.warnings.some(function (w) { return /aplicando direto/i.test(w); }));
  assert.deepEqual(pproFalse.qeVideoTracks[0].getItemAt(0).appliedEffects, ["Gaussian Blur"]);

  // 1d. Auto-import from .prproj template into _Augustinus bin
  var fakePrproj = path.join(dir, "adj-template.prproj");
  fs.writeFileSync(fakePrproj, "MOCK_PRPROJ", "utf8");
  var pproImp = createExtremePremiere(dir, { prprojImportProvidesAdj: true, prprojImportName: "Camada de Ajuste" });
  var cImp = pproImp.makeClip({ name: "Base.MOV", startSec: 1, endSec: 4 });
  pproImp.addVideoTrack([cImp]);
  pproImp.addVideoTrack([]);
  pproImp.setSelection([cImp]);

  var rImp = pproImp.call("runMacro", {
    name: "Import Adj",
    targetMode: "adjustment",
    templatesPrproj: fakePrproj,
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Drop Shadow", displayName: "Drop Shadow", enabled: true }]
  });
  assert.equal(rImp.ok, true);
  assert.equal(pproImp.importedFiles.length, 1);
  assert.equal(pproImp.importedFiles[0].bin, "_Augustinus");
  assert.equal(pproImp.domVideoTracks[1].clips.length, 1);
  assert.deepEqual(pproImp.qeVideoTracks[1].getItemAt(0).appliedEffects, ["Drop Shadow"]);

  // 1e. Missing .prproj file emits warning cleanly
  var pproMiss = createExtremePremiere(dir);
  var cMiss = pproMiss.makeClip({ name: "Base.MOV", startSec: 0, endSec: 4 });
  pproMiss.addVideoTrack([cMiss]);
  pproMiss.setSelection([cMiss]);
  var rMiss = pproMiss.call("runMacro", {
    name: "Missing Prproj",
    targetMode: "adjustment",
    templatesPrproj: path.join(dir, "does-not-exist.prproj"),
    adjustment: { fallbackToClip: true },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rMiss.ok, true);
  assert.ok(rMiss.data.warnings.some(function (w) { return /não encontrado/i.test(w); }));
});

// ============================================================================
// BLOCK 2: Non-destructive multi-track protection
// ============================================================================
test("extreme-macro 2: skips occupied/locked tracks, allows touching borders, adds track, never overwrites", function () {
  var dir = path.join(tempRoot, "block2");
  fs.mkdirSync(dir, { recursive: true });

  // 2a. V1 base, V2 occupied [4..6], V3 locked, V4 free -> places on V4!
  var ppro = createExtremePremiere(dir, { unsortedInsert: true });
  var base = ppro.makeClip({ name: "Base.MOV", startSec: 2, endSec: 8 });
  var v2Occ = ppro.makeClip({ name: "Logo.PNG", startSec: 4, endSec: 6 });
  var v4Before = ppro.makeClip({ name: "Before.MOV", startSec: 0, endSec: 2 }); // touching edge end === start!
  var v4After = ppro.makeClip({ name: "After.MOV", startSec: 8, endSec: 12 }); // touching edge start === end!
  ppro.addVideoTrack([base], false);
  ppro.addVideoTrack([v2Occ], false);
  ppro.addVideoTrack([], true); // LOCKED V3
  ppro.addVideoTrack([v4Before, v4After], false); // V4 free in [2..8] with touching borders!
  ppro.rootChildren.push(ppro.makeProjectItem("Adjustment Layer"));
  ppro.setSelection([base]);

  var r = ppro.call("runMacro", {
    name: "MultiTrack Safe",
    targetMode: "adjustment",
    adjustment: { durationMode: "clip", align: "clip_start", scope: "per_clip" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(r.ok, true);
  assert.equal(ppro.domVideoTracks[1].clips.length, 1, "V2 must stay untouched");
  assert.equal(ppro.domVideoTracks[2].clips.length, 0, "Locked V3 must stay untouched");
  assert.equal(ppro.domVideoTracks[3].clips.length, 3, "V4 must reuse free gap between touching clips");
  assert.equal(ppro.getAddTracksCalls(), 0);
  // Ensure the effect went to the NEW Adjustment Layer even though unsortedInsert placed it at index 0
  var adjQe = ppro.qeVideoTracks[3].getItemAt(0);
  assert.equal(adjQe.name, "Adjustment Layer");
  assert.deepEqual(adjQe.appliedEffects, ["Gaussian Blur"]);

  // 2b. All tracks above occupied/locked -> addTracks creates V4!
  var pproFull = createExtremePremiere(dir, { allowAddTracks: true });
  var bf = pproFull.makeClip({ name: "Base.MOV", startSec: 0, endSec: 5 });
  pproFull.addVideoTrack([bf], false);
  pproFull.addVideoTrack([pproFull.makeClip({ name: "Occ.MOV", startSec: 0, endSec: 5 })], false);
  pproFull.addVideoTrack([], true);
  pproFull.rootChildren.push(pproFull.makeProjectItem("Camada de Ajuste"));
  pproFull.setSelection([bf]);

  var rNew = pproFull.call("runMacro", {
    name: "Create New Track",
    targetMode: "adjustment",
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Drop Shadow", displayName: "Drop Shadow", enabled: true }]
  });
  assert.equal(rNew.ok, true);
  assert.equal(pproFull.getAddTracksCalls(), 1);
  assert.equal(pproFull.domVideoTracks.length, 4);
  assert.equal(pproFull.domVideoTracks[3].clips.length, 1);

  // 2c. addTracks fails -> refuses cleanly, NEVER overwrites!
  var pproNoAdd = createExtremePremiere(dir, { allowAddTracks: false });
  var bn = pproNoAdd.makeClip({ name: "Base.MOV", startSec: 0, endSec: 5 });
  var occ = pproNoAdd.makeClip({ name: "ImportantOverlay.MOV", startSec: 0, endSec: 5 });
  pproNoAdd.addVideoTrack([bn], false);
  pproNoAdd.addVideoTrack([occ], false);
  pproNoAdd.rootChildren.push(pproNoAdd.makeProjectItem("Adjustment Layer"));
  pproNoAdd.setSelection([bn]);

  var rFail = pproNoAdd.call("runMacro", {
    name: "Cannot Overwrite",
    targetMode: "adjustment",
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rFail.ok, false);
  assert.match(rFail.error, /ocupadas ou travadas/i);
  assert.equal(pproNoAdd.domVideoTracks[1].clips.length, 1);
  assert.equal(pproNoAdd.domVideoTracks[1].clips[0].name, "ImportantOverlay.MOV");
  assert.equal(pproNoAdd.getUndoStats().balance, 0);
});

// ============================================================================
// BLOCK 3: Extreme timeline math (FPS, clamps, playhead, gaps, rounding)
// ============================================================================
test("extreme-macro 3: mixed FPS math, negative clamp, playhead 0-sel, per_clip vs span, finite media & tick rounding", function () {
  var dir = path.join(tempRoot, "block3");
  fs.mkdirSync(dir, { recursive: true });

  // 3a. Exact timebase math across 23.976, 29.97, 59.94, 120 fps
  [
    { fps: 23.976, tb: 10594584000, frames: 24 },
    { fps: 29.97, tb: 8475667200, frames: 15 },
    { fps: 59.94, tb: 4237833600, frames: 30 },
    { fps: 120, tb: Math.round(TICKS_PER_SEC / 120), frames: 60 }
  ].forEach(function (spec) {
    var ppro = createExtremePremiere(dir, { timebase: spec.tb });
    var c = ppro.makeClip({ name: "C.MOV", startSec: 10, endSec: 20 });
    ppro.addVideoTrack([c]);
    ppro.addVideoTrack([]);
    ppro.rootChildren.push(ppro.makeProjectItem("Adjustment Layer"));
    ppro.setSelection([c]);

    var r = ppro.call("runMacro", {
      name: "FPS " + spec.fps,
      targetMode: "adjustment",
      adjustment: { durationMode: "fixed", durationValue: spec.frames, durationUnit: "frames", align: "clip_start" },
      steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
    });
    assert.equal(r.ok, true);
    var adj = ppro.domVideoTracks[1].clips[0];
    var expectedDur = (spec.tb / TICKS_PER_SEC) * spec.frames;
    assert.ok(Math.abs((adj.end.seconds - adj.start.seconds) - expectedDur) < 0.002, "Duration mismatch at " + spec.fps + "fps");
  });

  // 3b. cut_center at 0s and clip_end with fixedDur > clip.end clamp safely to 0s with warning
  var pproClamp = createExtremePremiere(dir, { fps: 30 });
  var c0 = pproClamp.makeClip({ name: "Start.MOV", startSec: 0, endSec: 1 });
  pproClamp.addVideoTrack([c0]);
  pproClamp.addVideoTrack([]);
  pproClamp.rootChildren.push(pproClamp.makeProjectItem("Adjustment Layer"));
  pproClamp.setSelection([c0]);

  var rCut0 = pproClamp.call("runMacro", {
    name: "Cut Zero",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 2, durationUnit: "seconds", align: "cut_center" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rCut0.ok, true);
  assert.equal(pproClamp.domVideoTracks[1].clips[0].start.seconds, 0);
  assert.ok(rCut0.data.warnings.some(function (w) { return /00:00/.test(w); }));

  var pproEndClamp = createExtremePremiere(dir, { fps: 30 });
  var ce = pproEndClamp.makeClip({ name: "EndShort.MOV", startSec: 0, endSec: 1 });
  pproEndClamp.addVideoTrack([ce]);
  pproEndClamp.addVideoTrack([]);
  pproEndClamp.rootChildren.push(pproEndClamp.makeProjectItem("Adjustment Layer"));
  pproEndClamp.setSelection([ce]);
  var rEndC = pproEndClamp.call("runMacro", {
    name: "End Clamp",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 3, durationUnit: "seconds", align: "clip_end" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Drop Shadow", displayName: "Drop Shadow", enabled: true }]
  });
  assert.equal(rEndC.ok, true);
  assert.equal(pproEndClamp.domVideoTracks[1].clips[0].start.seconds, 0);

  // 3c. Playhead with 0 selected clips: fixed succeeds, clip fails cleanly
  var pproPh = createExtremePremiere(dir, { fps: 30, ctiSec: 12.5 });
  pproPh.addVideoTrack([pproPh.makeClip({ name: "BG.MOV", startSec: 0, endSec: 20 })]);
  pproPh.rootChildren.push(pproPh.makeProjectItem("Adjustment Layer"));
  pproPh.setSelection([]);

  var rPhClipFail = pproPh.call("runMacro", {
    name: "Playhead Clip",
    targetMode: "adjustment",
    adjustment: { durationMode: "clip", align: "playhead" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rPhClipFail.ok, false);

  var rPhFixedOk = pproPh.call("runMacro", {
    name: "Playhead Fixed",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 2, durationUnit: "seconds", align: "playhead" },
    steps: [
      { type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true },
      { type: "addMarker", name: "AtPlayhead", enabled: true }
    ]
  });
  assert.equal(rPhFixedOk.ok, true);
  assert.equal(pproPh.domVideoTracks[1].clips[0].start.seconds, 12.5);
  assert.equal(pproPh.domVideoTracks[1].clips[0].end.seconds, 14.5);
  assert.equal(pproPh.markersCreated[0].timeSec, 12.5);

  // 3d. Multiple clips with gap: per_clip (2 layers) vs span_selection (1 layer)
  var pproMulti = createExtremePremiere(dir, { fps: 30 });
  var mc1 = pproMulti.makeClip({ name: "A.MOV", startSec: 0, endSec: 3 });
  var mc2 = pproMulti.makeClip({ name: "B.MOV", startSec: 7, endSec: 10 });
  pproMulti.addVideoTrack([mc1, mc2]);
  pproMulti.addVideoTrack([]);
  pproMulti.rootChildren.push(pproMulti.makeProjectItem("Adjustment Layer"));
  pproMulti.setSelection([mc1, mc2]);

  var rPer = pproMulti.call("runMacro", {
    name: "Per Clip",
    targetMode: "adjustment",
    adjustment: { durationMode: "clip", align: "clip_start", scope: "per_clip" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rPer.ok, true);
  assert.equal(rPer.data.placedAdjustmentLayers, 2);
  assert.equal(pproMulti.domVideoTracks[1].clips.length, 2);

  var pproSpan = createExtremePremiere(dir, { fps: 30 });
  var sc1 = pproSpan.makeClip({ name: "A.MOV", startSec: 0, endSec: 3 });
  var sc2 = pproSpan.makeClip({ name: "B.MOV", startSec: 7, endSec: 10 });
  pproSpan.addVideoTrack([sc1, sc2]);
  pproSpan.addVideoTrack([]);
  pproSpan.rootChildren.push(pproSpan.makeProjectItem("Adjustment Layer"));
  pproSpan.setSelection([sc1, sc2]);

  var rSpan = pproSpan.call("runMacro", {
    name: "Span All",
    targetMode: "adjustment",
    adjustment: { durationMode: "clip", align: "clip_start", scope: "span_selection" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rSpan.ok, true);
  assert.equal(rSpan.data.placedAdjustmentLayers, 1);
  assert.equal(pproSpan.domVideoTracks[1].clips[0].start.seconds, 0);
  assert.equal(pproSpan.domVideoTracks[1].clips[0].end.seconds, 10);

  // 3e. Extend past 5s default (18s), finite media truncation warning, & 1-tick fuzzy rounding
  var pproRound = createExtremePremiere(dir, { fps: 30, tickRoundingOffset: 500 });
  var rc = pproRound.makeClip({ name: "Long.MOV", startSec: 1, endSec: 20 });
  pproRound.addVideoTrack([rc]);
  pproRound.addVideoTrack([]);
  pproRound.rootChildren.push(pproRound.makeProjectItem("Adjustment Layer"));
  pproRound.setSelection([rc]);
  var r18 = pproRound.call("runMacro", {
    name: "Long 18s",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 18, durationUnit: "seconds", align: "clip_start" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Lumetri Color", displayName: "Lumetri Color", enabled: true }]
  });
  assert.equal(r18.ok, true);
  assert.equal(pproRound.domVideoTracks[1].clips[0].end.seconds, 19);
  assert.deepEqual(pproRound.qeVideoTracks[1].getItemAt(0).appliedEffects, ["Lumetri Color"]);

  var pproFinite = createExtremePremiere(dir, { fps: 30, finiteAdjMaxSec: 5 });
  var fc = pproFinite.makeClip({ name: "Long.MOV", startSec: 0, endSec: 12 });
  pproFinite.addVideoTrack([fc]);
  pproFinite.addVideoTrack([]);
  pproFinite.rootChildren.push(pproFinite.makeProjectItem("Adjustment Layer"));
  pproFinite.setSelection([fc]);
  var rFin = pproFinite.call("runMacro", {
    name: "Finite Warn",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 12, durationUnit: "seconds", align: "clip_start" },
    steps: [{ type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true }]
  });
  assert.equal(rFin.ok, true);
  assert.ok(rFin.data.warnings.some(function (w) { return /limitada/i.test(w); }));

  // 3f. Audio-only selection in adjustment mode (align clip_start) fails cleanly
  var pproAud = createExtremePremiere(dir);
  var ac = pproAud.makeClip({ name: "Voice.WAV", mediaType: "audio", startSec: 0, endSec: 5 });
  pproAud.addVideoTrack([]);
  pproAud.addAudioTrack([ac]);
  pproAud.rootChildren.push(pproAud.makeProjectItem("Adjustment Layer"));
  pproAud.setSelection([ac]);
  var rAudFail = pproAud.call("runMacro", {
    name: "Aud Only Adj",
    targetMode: "adjustment",
    adjustment: { align: "clip_start" },
    steps: [{ type: "applyEffect", mediaType: "audio", matchName: "DeNoise", displayName: "DeNoise", enabled: true }]
  });
  assert.equal(rAudFail.ok, false);
});

// ============================================================================
// BLOCK 4: All 6 step types, EN/PT-BR localization, keyframes, legacy & undo
// ============================================================================
test("extreme-macro 4: all 6 steps, PT-BR/EN exact Motion props, keyframed prop, missing preset, legacy macro & undo balance", function () {
  var dir = path.join(tempRoot, "block4");
  fs.mkdirSync(dir, { recursive: true });

  // 4a. PT-BR exact Motion/Opacity (Scale Width & Uniform Scale untouched!)
  var pproPt = createExtremePremiere(dir, { ptBr: true });
  var ptClip = pproPt.makeClip({ name: "Entrevista.MOV", startSec: 0, endSec: 6 });
  pproPt.addVideoTrack([ptClip]);
  pproPt.setSelection([ptClip]);

  var rPt = pproPt.call("runMacro", {
    name: "Motion PT-BR",
    targetMode: "clip",
    steps: [
      { type: "setMotion", property: "Scale", value: 122, enabled: true },
      { type: "setMotion", property: "Opacity", value: 85, enabled: true },
      { type: "setMotion", property: "Rotation", value: -90, enabled: true },
      { type: "setColorLabel", colorIndex: 5, enabled: true },
      { type: "addMarker", name: "Aprovado", comments: "OK", enabled: true },
      { type: "applyTransition", mediaType: "video", name: "Cross Dissolve", position: "both", durationFrames: 10, enabled: true }
    ]
  });
  assert.equal(rPt.ok, true);
  assert.equal(rPt.data.executedSteps, 6);
  var motProps = ptClip.components[0].properties;
  assert.equal(motProps[0].getValue(), 122, "Escala updated");
  assert.equal(motProps[1].getValue(), 100, "Scale Width must NOT be touched");
  assert.equal(motProps[2].getValue(), true, "Uniform Scale must NOT be touched");
  assert.equal(motProps[3].getValue(), -90, "Rotação updated");
  assert.equal(ptClip.components[1].properties[0].getValue(), 85, "Opacidade updated");
  assert.equal(ptClip.projectItem.colorLabel, 5);
  assert.equal(pproPt.qeVideoTracks[0].getItemAt(0).appliedTransitions.length, 2);

  // 4b. Keyframed Scale adds keyframe at inPoint.seconds
  var pproKf = createExtremePremiere(dir, { ptBr: false });
  var kfClip = pproKf.makeClip({ name: "KF.MOV", startSec: 2, endSec: 8, inSec: 1.5, keyframedScale: true });
  pproKf.addVideoTrack([kfClip]);
  pproKf.setSelection([kfClip]);
  var rKf = pproKf.call("runMacro", {
    name: "KF Scale",
    targetMode: "clip",
    steps: [{ type: "setMotion", property: "Scale", value: 140, enabled: true }]
  });
  assert.equal(rKf.ok, true);
  var scaleDump = kfClip.components[0].properties[0]._dump();
  assert.equal(scaleDump.timeVarying, true);
  assert.ok(scaleDump.keys.some(function (k) { return Math.abs(k.time - 1.5) < 0.01 && k.value === 140; }));

  // 4c. Video steps -> Adjustment Layer, Audio steps -> Audio clip, missing preset warns without stopping
  var pproMix = createExtremePremiere(dir);
  var vMix = pproMix.makeClip({ name: "A_Cam.MOV", mediaType: "video", startSec: 0, endSec: 5 });
  var aMix = pproMix.makeClip({ name: "A_Cam.MOV", mediaType: "audio", startSec: 0, endSec: 5 });
  pproMix.addVideoTrack([vMix]);
  pproMix.addVideoTrack([]);
  pproMix.addAudioTrack([aMix]);
  pproMix.rootChildren.push(pproMix.makeProjectItem("Adjustment Layer"));
  pproMix.setSelection([vMix, aMix]);

  var rMix = pproMix.call("runMacro", {
    name: "Mix Adj + Aud + Missing",
    targetMode: "adjustment",
    steps: [
      { type: "applyPreset", name: "GhostPreset", _missingPreset: true, enabled: true },
      { type: "applyEffect", mediaType: "video", matchName: "VR Glow", displayName: "VR Glow", enabled: true },
      { type: "applyEffect", mediaType: "audio", matchName: "DeNoise", displayName: "DeNoise", enabled: true }
    ]
  });
  assert.equal(rMix.ok, true);
  assert.equal(rMix.data.placedAdjustmentLayers, 1);
  assert.ok(rMix.data.warnings.some(function (w) { return /GhostPreset/.test(w); }));
  assert.deepEqual(pproMix.qeVideoTracks[1].getItemAt(0).appliedEffects, ["VR Glow"]);
  assert.deepEqual(pproMix.qeVideoTracks[0].getItemAt(0).appliedEffects, []);
  assert.deepEqual(pproMix.qeAudioTracks[0].getItemAt(0).appliedEffects, ["DeNoise"]);

  // 4d. Legacy macro-adj-blur without targetMode executes with ZERO fake unsupported warnings
  var pproLeg = createExtremePremiere(dir);
  var lv = pproLeg.makeClip({ name: "Base.MOV", startSec: 0, endSec: 4 });
  pproLeg.addVideoTrack([lv]);
  pproLeg.addVideoTrack([]);
  pproLeg.rootChildren.push(pproLeg.makeProjectItem("Adjustment Layer"));
  pproLeg.setSelection([lv]);
  var rLeg = pproLeg.call("runMacro", {
    id: "macro-adj-blur",
    name: "Camada de Ajuste + Blur",
    steps: [
      { type: "adjustmentLayer", label: "Legacy", enabled: true },
      { type: "applyEffect", mediaType: "video", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", enabled: true }
    ]
  });
  assert.equal(rLeg.ok, true);
  assert.equal(rLeg.data.placedAdjustmentLayers, 1);
  assert.equal(rLeg.data.warnings.length, 0);

  // 4e. Exception inside step still balances undoStart / undoEnd
  var pproErr = createExtremePremiere(dir, { throwOnEffect: "Gaussian Blur" });
  var ec = pproErr.makeClip({ name: "Boom.MOV", startSec: 0, endSec: 4 });
  pproErr.addVideoTrack([ec]);
  pproErr.setSelection([ec]);
  var rErr = pproErr.call("runMacro", {
    name: "Throw Inside",
    targetMode: "clip",
    steps: [
      { type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", enabled: true },
      { type: "setColorLabel", colorIndex: 2, enabled: true }
    ]
  });
  assert.equal(rErr.ok, true);
  assert.equal(pproErr.getUndoStats().balance, 0, "undoStart/undoEnd must balance even on exception");
  assert.equal(ec.projectItem.colorLabel, 2, "Subsequent step must still execute");
});

// ============================================================================
// BLOCK 5: Real bg/app.js validation, preset hydration & security storm
// ============================================================================
test("extreme-macro 5: real bg/app.js validation, backup atomicity, preset hydration & concurrency storm", async function () {
  var dir = path.join(tempRoot, "block5");
  var appDataDir = path.join(dir, "appdata");
  fs.mkdirSync(appDataDir, { recursive: true });
  var ppro = createExtremePremiere(dir);
  var base = ppro.makeClip({ name: "Clip.MOV", startSec: 0, endSec: 6 });
  ppro.addVideoTrack([base]);
  ppro.addVideoTrack([]);
  ppro.rootChildren.push(ppro.makeProjectItem("Camada de Ajuste"));
  ppro.setSelection([base]);

  var bg = await bootRealBackground(ppro, appDataDir);
  try {
    var beforeMacros = (await httpReq(bg.port, "GET", "/api/macros", { token: bg.token })).body.macros;

    // Invalid payloads that MUST ALL return 400 without mutating stored macros
    var badMacroItems = [
      { id: "../evil", name: "Bad ID", steps: [] },
      { id: "m-bad", name: "Null\0Name", steps: [] },
      { id: "m-bad", name: "Bad Target", targetMode: "moon", steps: [] },
      { id: "m-bad", name: "Bad Align", targetMode: "adjustment", adjustment: { align: "nowhere" }, steps: [] },
      { id: "m-bad", name: "Bad Dur", targetMode: "adjustment", adjustment: { durationValue: 0 }, steps: [] },
      { id: "m-bad", name: "Bad Fallback", targetMode: "adjustment", adjustment: { fallbackToClip: "yes" }, steps: [] },
      { id: "m-bad", name: "Bad Step", steps: [{ type: "evalShell", cmd: "whoami" }] },
      { id: "m-bad", name: "Opacity 150", steps: [{ type: "setMotion", property: "Opacity", value: 150 }] },
      { id: "m-bad", name: "Scale -5", steps: [{ type: "setMotion", property: "Scale", value: -5 }] },
      { id: "m-bad", name: "Color 16", steps: [{ type: "setColorLabel", colorIndex: 16 }] },
      { id: "m-bad", name: "Color float", steps: [{ type: "setColorLabel", colorIndex: 1.5 }] },
      { id: "m-bad", name: "Frames 0", steps: [{ type: "applyTransition", name: "Cross Dissolve", durationFrames: 0 }] },
      { id: "m-bad", name: "Frames 9999", steps: [{ type: "applyTransition", name: "Cross Dissolve", durationFrames: 9999 }] },
      { id: "m-bad", name: "Too many steps", steps: Array.from({ length: 51 }, function () { return { type: "addMarker", name: "x" }; }) }
    ];
    for (var i = 0; i < badMacroItems.length; i++) {
      var badRes = await httpReq(bg.port, "POST", "/api/macros", { token: bg.token, body: { items: [badMacroItems[i]] } });
      assert.equal(badRes.status, 400, "Must reject bad macro: " + badMacroItems[i].name);
    }

    // >200 macros
    var tooMany = Array.from({ length: 201 }, function (_, idx) { return { id: "m" + idx, name: "M" + idx, steps: [] }; });
    var tooManyRes = await httpReq(bg.port, "POST", "/api/macros", { token: bg.token, body: { items: tooMany } });
    assert.equal(tooManyRes.status, 400);

    // Ensure macros.json completely untouched
    var afterMacros = (await httpReq(bg.port, "GET", "/api/macros", { token: bg.token })).body.macros;
    assert.deepEqual(afterMacros, beforeMacros);

    // Bad macro in /api/backup must reject atomically without altering config
    var beforeBk = (await httpReq(bg.port, "GET", "/api/backup", { token: bg.token })).body.backup;
    var evilBk = JSON.parse(JSON.stringify(beforeBk));
    evilBk.pluginConfig.transitionDurationFrames = 99;
    evilBk.macros.items.push({ id: "m-evil", name: "Evil", steps: [{ type: "runScript", code: "x" }] });
    var bkRes = await httpReq(bg.port, "POST", "/api/backup", { token: bg.token, body: evilBk });
    assert.equal(bkRes.status, 400);
    var cfgNow = (await httpReq(bg.port, "GET", "/api/config", { token: bg.token })).body.config;
    assert.equal(cfgNow.transitionDurationFrames, beforeBk.pluginConfig.transitionDurationFrames);

    // Save real custom preset + test inline macro hydration on Adjustment Layer!
    var preset = {
      id: "preset-glow-test",
      name: "Glow Custom Macro",
      source: "clip",
      anchorMode: "anchor_in",
      components: [{
        mediaType: "video",
        matchName: "AE.ADBE Gaussian Blur 2",
        displayName: "Gaussian Blur",
        params: [{ name: "Blurriness", value: 28, keyframes: [] }]
      }]
    };
    var saveP = await httpReq(bg.port, "POST", "/api/presets", { token: bg.token, body: { items: [preset] } });
    assert.equal(saveP.status, 200);

    // Bad templatesPrproj rejected by /api/config
    var badTpl = await httpReq(bg.port, "POST", "/api/config", { token: bg.token, body: { templatesPrproj: "\\/server\\share\\x.prproj" } });
    assert.equal(badTpl.status, 400);

    // Valid inline macro with custom preset on Adjustment Layer
    var runInline = await httpReq(bg.port, "POST", "/api/apply", {
      token: bg.token,
      body: {
        type: "MACRO",
        macro: {
          id: "macro-inline-ok",
          name: "Inline Hydrate",
          targetMode: "adjustment",
          adjustment: { durationMode: "fixed", durationValue: 2, durationUnit: "seconds", align: "clip_start" },
          steps: [
            { type: "applyPreset", presetSource: "custom", targetId: "preset-glow-test", name: "Glow Custom Macro", mediaType: "video", enabled: true },
            { type: "setMotion", property: "Opacity", value: 75, enabled: true }
          ]
        }
      }
    });
    assert.equal(runInline.status, 200);
    assert.equal(runInline.body.ok, true);
    assert.equal(runInline.body.data.placedAdjustmentLayers, 1);
    var adjClip = ppro.domVideoTracks[1].clips[0];
    assert.equal(adjClip.components[1].properties[0].getValue(), 75, "Opacity on Adjustment Layer");
    var blurComp = adjClip.components.find(function (c) { return c.displayName === "Gaussian Blur"; });
    assert.ok(blurComp, "Hydrated preset must apply Gaussian Blur onto Adjustment Layer");
    assert.equal(blurComp.properties[0].getValue(), 28, "Hydrated preset parameter value must be applied");

    // 15 concurrent mixed requests
    var storm = [];
    for (var s = 0; s < 5; s++) {
      storm.push(httpReq(bg.port, "GET", "/api/macros", { token: bg.token }));
      storm.push(httpReq(bg.port, "POST", "/api/macros", { token: bg.token, body: { items: [{ id: "x", name: "bad", steps: [{ type: "nope" }] }] } }));
      storm.push(httpReq(bg.port, "GET", "/api/macros", { token: "invalid" }));
    }
    var stormRes = await Promise.all(storm);
    assert.equal(stormRes.filter(function (r) { return r.status === 200; }).length, 5);
    assert.equal(stormRes.filter(function (r) { return r.status === 400; }).length, 5);
    assert.equal(stormRes.filter(function (r) { return r.status === 401; }).length, 5);
  } finally {
    bg.stop();
  }
});

// ============================================================================
// BLOCK 6: Full headless panel/app.js Visual Macro Builder + ZERO emojis
// ============================================================================
test("extreme-macro 6: zero emojis in Macros UI, full headless builder flow & overlay warning display", async function () {
  var panelHtml = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "index.html"), "utf8");
  var panelJs = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js"), "utf8");

  var tabMacrosMatch = panelHtml.match(/<section id="tab-macros"[\s\S]*?<\/section>/);
  assert.ok(tabMacrosMatch, "#tab-macros section must exist in panel/index.html");
  var emojiRe = /\p{Extended_Pictographic}/u;
  assert.equal(emojiRe.test(tabMacrosMatch[0]), false, "#tab-macros HTML must contain ZERO emojis");

  var mcJsStart = panelJs.indexOf("var MC_ICONS = {");
  var mcJsEnd = panelJs.indexOf("function collectThemeOverrides()");
  assert.ok(mcJsStart !== -1 && mcJsEnd > mcJsStart, "Macro builder JS section must exist");
  assert.equal(emojiRe.test(panelJs.slice(mcJsStart, mcJsEnd)), false, "Macro builder JS must contain ZERO emojis");

  // Full interactive headless test
  var dir = path.join(tempRoot, "block6");
  var appDataDir = path.join(dir, "appdata");
  fs.mkdirSync(appDataDir, { recursive: true });
  var ppro = createExtremePremiere(dir);
  var base = ppro.makeClip({ name: "Base.MOV", startSec: 0, endSec: 5 });
  ppro.addVideoTrack([base]);
  ppro.addVideoTrack([]);
  ppro.rootChildren.push(ppro.makeProjectItem("Adjustment Layer"));
  ppro.setSelection([base]);

  var bg = await bootRealBackground(ppro, appDataDir);
  try {
    var ids = [
      "conn-badge", "st-bridge", "st-overlay", "st-port", "st-fx", "sl-bank-title", "sl-active-num", "sl-grid",
      "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img", "sl-picker-list", "sl-picker-count", "sl-picker-search",
      "cfg-bank-names", "pr-list", "pr-count", "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin",
      "cfg-snap-dir", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates", "th-select", "th-opacity-range", "th-op-label",
      "th-tracery-range", "th-tr-label", "th-accent", "th-bar-art", "th-ornaments", "th-animations", "rec-log",
      "rec-restart", "rec-show", "rec-reload-fx", "rec-reconnect", "sl-prev", "sl-next", "sl-save", "pr-browse",
      "cfg-browse-snap", "pr-capture", "pr-import", "cfg-save", "th-apply", "pr-name", "pr-anchor", "pr-file-path",
      "mc-name", "mc-editing-bar", "mc-cancel-edit", "mc-adj-box", "mc-adj-fixed-row", "mc-adj-dur-val", "mc-adj-dur-hms",
      "mc-adj-dur-unit", "mc-adj-dur-hint", "mc-adj-quick-row", "mc-adj-scope-wrap", "mc-adj-playhead-note",
      "mc-adj-fallback", "mc-tpl-status", "mc-adj-browse-tpl", "mc-picker-drawer", "mc-picker-title", "mc-picker-close",
      "mc-picker-search", "mc-picker-list", "mc-step-count", "mc-steps-list", "mc-live-summary", "mc-test-run",
      "mc-clear", "mc-save", "mc-feedback", "mc-saved-count", "mc-list"
    ];
    var dom = createHeadlessDom(ids, "?tab=macros");

    function makeButtons(sel, attr, values) {
      dom.bySelector[sel] = values.map(function (v) {
        var b = dom.makeEl("", "BUTTON");
        b.setAttribute(attr, v);
        return b;
      });
    }
    makeButtons("[data-mctpl]", "data-mctpl", ["zoom", "adjBlur", "look", "voice", "blank"]);
    makeButtons("[data-mctarget]", "data-mctarget", ["clip", "adjustment"]);
    makeButtons("[data-adj-dur]", "data-adj-dur", ["clip", "fixed"]);
    makeButtons("[data-adj-align]", "data-adj-align", ["clip_start", "cut_center", "clip_end", "playhead"]);
    makeButtons("[data-adj-scope]", "data-adj-scope", ["per_clip", "span_selection"]);
    makeButtons("[data-mcadd]", "data-mcadd", ["effect", "preset", "transition", "motion", "color", "marker"]);
    makeButtons("[data-pcat]", "data-pcat", ["ALL", "MY_PRESETS", "FX_VIDEO", "FX_AUDIO", "TRANS", "MACRO"]);
    makeButtons(".p-tab", "data-tab", ["slots", "presets", "macros", "settings", "recovery"]);

    var msgHandler = null;
    var panWin = {
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") msgHandler = fn; },
          postMessage: function (msg) {
            if (msg.action) return;
            httpReq(bg.port, msg.method, msg.path, { token: bg.token, body: msg.body || undefined }).then(function (resp) {
              if (msgHandler) msgHandler({ data: { id: msg.id, status: resp.status, body: resp.body } });
            });
          }
        }
      },
      location: { search: "?tab=macros" },
      URLSearchParams: URLSearchParams,
      TTMThemeEngine: themeEngine,
      TTMSearch: core,
      addEventListener: function () {},
      removeEventListener: function () {}
    };
    var panCtx = vm.createContext({
      window: panWin,
      document: dom.document,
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
      isNaN: isNaN,
      isFinite: isFinite
    });
    vm.runInContext(panelJs, panCtx, { filename: "panel/app.js" });
    await new Promise(function (r) { setTimeout(r, 150); });

    // Load template "adjBlur"
    dom.bySelector["[data-mctpl]"][1].dispatch("click");
    assert.equal(dom.elements["mc-name"].value, "Camada de Ajuste + Blur");
    assert.equal(dom.elements["mc-adj-box"].classList.contains("is-open"), true);
    assert.match(dom.elements["mc-live-summary"].textContent, /Camada de Ajuste/);

    // Switch to Fixed + timecode (00:00:00:00) + cut_center + span_selection
    dom.bySelector["[data-adj-dur]"][1].dispatch("click");
    assert.equal(dom.elements["mc-adj-dur-val"].style.display, "block");
    assert.equal(dom.elements["mc-adj-dur-hms"].style.display, "none");
    dom.elements["mc-adj-dur-unit"].value = "timecode";
    dom.elements["mc-adj-dur-unit"].dispatch("change");
    assert.equal(dom.elements["mc-adj-dur-val"].style.display, "none");
    assert.equal(dom.elements["mc-adj-dur-hms"].style.display, "block");

    // Quick chip "1s 05f" (index 2 in timecode chips: 15f, 1s, 1s 05f, 2s, 5s, 1m)
    dom.elements["mc-adj-quick-row"].children[2].dispatch("click");
    assert.equal(dom.elements["mc-adj-dur-hms"].value, "00:00:01:05");
    assert.equal(dom.elements["mc-adj-dur-unit"].value, "timecode");
    dom.bySelector["[data-adj-align]"][1].dispatch("click");
    dom.bySelector["[data-adj-scope]"][1].dispatch("click");
    assert.match(dom.elements["mc-live-summary"].textContent, /00:00:01:05 \(1 s 05 f\)/);
    assert.match(dom.elements["mc-live-summary"].textContent, /centralizada no corte/);

    // Verify playhead hides scope selector and shows playhead note (Bug #7)
    dom.bySelector["[data-adj-align]"][3].dispatch("click");
    assert.equal(dom.elements["mc-adj-scope-wrap"].style.display, "none");
    assert.equal(dom.elements["mc-adj-playhead-note"].style.display, "block");
    dom.bySelector["[data-adj-align]"][1].dispatch("click");
    assert.equal(dom.elements["mc-adj-scope-wrap"].style.display, "flex");
    assert.equal(dom.elements["mc-adj-playhead-note"].style.display, "none");

    // Test HH:MM:SS:FF parsing: "65" normalizes to "00:01:05:00", "00:00:00:00" rejected on save
    dom.elements["mc-adj-dur-hms"].value = "65";
    dom.elements["mc-adj-dur-hms"].dispatch("change");
    assert.equal(dom.elements["mc-adj-dur-hms"].value, "00:01:05:00");
    assert.match(dom.elements["mc-live-summary"].textContent, /00:01:05:00 \(1 min 5 s\)/);
    dom.elements["mc-adj-dur-hms"].value = "00:00:00:00";
    dom.elements["mc-save"].dispatch("click");
    assert.match(dom.elements["mc-feedback"].textContent, /maior que 00:00:00:00/i);
    dom.elements["mc-adj-dur-hms"].value = "00:00:01:05";
    dom.elements["mc-adj-dur-hms"].dispatch("change");

    // Open effect picker, filter "Drop", pick Drop Shadow
    dom.bySelector["[data-mcadd]"][0].dispatch("click");
    assert.equal(dom.elements["mc-picker-drawer"].classList.contains("is-open"), true);
    dom.elements["mc-picker-search"].value = "Drop";
    dom.elements["mc-picker-search"].dispatch("input");
    assert.ok(dom.elements["mc-picker-list"].children.length >= 1);
    dom.elements["mc-picker-list"].children[0].dispatch("click");
    assert.equal(dom.elements["mc-picker-drawer"].classList.contains("is-open"), false);

    // Add motion, color, marker
    dom.bySelector["[data-mcadd]"][3].dispatch("click");
    dom.bySelector["[data-mcadd]"][4].dispatch("click");
    dom.bySelector["[data-mcadd]"][5].dispatch("click");
    assert.equal(dom.elements["mc-step-count"].textContent, "5");

    // Rename & Test inline on Premiere virtual
    dom.elements["mc-name"].value = "Extreme Builder Macro";
    dom.elements["mc-test-run"].dispatch("click");
    await new Promise(function (r) { setTimeout(r, 120); });
    assert.match(dom.elements["mc-feedback"].textContent, /Teste concluido/i);
    assert.ok(ppro.domVideoTracks[1].clips.length >= 1);

    // Save macro & verify persisted
    dom.elements["mc-save"].dispatch("click");
    await new Promise(function (r) { setTimeout(r, 120); });
    var saved = (await httpReq(bg.port, "GET", "/api/macros", { token: bg.token })).body.macros.items;
    assert.ok(saved.some(function (m) { return m.name === "Extreme Builder Macro" && m.steps.length === 5; }));

    // Regression Bug #1: Switch to Slots tab, filter MACRO -> new macro appears immediately; "war" shows Limpar busca!
    dom.bySelector[".p-tab"][0].dispatch("click");
    dom.bySelector["[data-pcat]"][5].dispatch("click"); // MACRO chip
    assert.ok(dom.elements["sl-picker-list"].children.some(function (ch) {
      var labelNode = ch.children[0] && ch.children[0].children && ch.children[0].children[0]
        ? ch.children[0].children[0]
        : ch.children[0];
      return labelNode && labelNode.textContent === "Extreme Builder Macro";
    }), "Newly saved macro must appear immediately in Slots > Macros filter");
    dom.elements["sl-picker-search"].value = "war";
    dom.elements["sl-picker-search"].dispatch("input");
    assert.equal(dom.elements["sl-picker-count"].textContent, "0 itens");
    var emptyRow = dom.elements["sl-picker-list"].children[0];
    assert.equal(emptyRow.children.length, 2, "Must show message + Limpar busca button");
    emptyRow.children[1].dispatch("click");
    assert.equal(dom.elements["sl-picker-search"].value, "");
    assert.ok(dom.elements["sl-picker-list"].children.length >= 2);

    // Regression Bug #2: Enviar p/ Slot opens inline Bank x Slot picker; choose Bank 3, code Z20S, Slot #5!
    var firstCard = dom.elements["mc-list"].children[0];
    var actionsRow = firstCard.children[1];
    actionsRow.children[2].dispatch("click"); // "Enviar p/ Slot" opens popover
    var openCard = dom.elements["mc-list"].children[0];
    assert.equal(openCard.children.length, 3, "Popover must render inside macro card");
    var pop = openCard.children[2];
    pop.children[1].children[2].dispatch("click"); // Choose Bank 3 (index 2)
    var popAfterBank = dom.elements["mc-list"].children[0].children[2];
    var codeInp = popAfterBank.children[0].children[1].children[1];
    codeInp.value = "Z20S";
    codeInp.dispatch("input");
    popAfterBank.children[2].children[4].dispatch("click"); // Choose Slot #5 (index 4)
    await new Promise(function (r) { setTimeout(r, 120); });
    var slotsNow = (await httpReq(bg.port, "GET", "/api/slots", { token: bg.token })).body.slots;
    assert.equal(slotsNow.banks[2].slots[4].type, "MACRO");
    assert.equal(slotsNow.banks[2].slots[4].label, "Extreme Builder Macro");
    assert.equal(slotsNow.banks[2].slots[4].code, "Z20S");
    assert.equal(slotsNow.banks[0].slots[0].label, "Gaussian Blur", "Bank 1 Slot #1 must remain untouched");

    // Remove by ID
    var cardForDel = dom.elements["mc-list"].children[0];
    cardForDel.children[1].children[3].dispatch("click"); // "Remover"
    await new Promise(function (r) { setTimeout(r, 120); });
    var savedAfter = (await httpReq(bg.port, "GET", "/api/macros", { token: bg.token })).body.macros.items;
    assert.equal(savedAfter.some(function (m) { return m.name === "Extreme Builder Macro"; }), false);

    // Verify overlay/app.js displays warning status when macro returns warnings
    var ovDom = createHeadlessDom(["search-input", "status-text", "bar-shell", "slots-grid", "bank-dots", "results", "drag-row", "drag-footer", "btn-prev-bank", "btn-next-bank", "btn-snap", "btn-preset", "btn-import", "btn-settings"]);
    var ovMsgHandler = null;
    var ovWin = {
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") ovMsgHandler = fn; },
          postMessage: function (msg) {
            if (msg.action) return;
            if (msg.method === "POST" && msg.path === "/api/apply") {
              setTimeout(function () {
                ovMsgHandler({ data: { id: msg.id, status: 200, body: { ok: true, data: { warnings: ["Aviso teste"] } } } });
              }, 10);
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
    ovDom.elements["slots-grid"].children[0].dispatch("click");
    await new Promise(function (r) { setTimeout(r, 80); });
    assert.equal(ovDom.elements["status-text"].className, "ttm-status-warn");
    assert.match(ovDom.elements["status-text"].textContent, /Aviso teste/);
  } finally {
    bg.stop();
  }
});

// ============================================================================
// BLOCK 7: Live Premiere 2026 regressions (60fps 3600s Adj Layer, 65s, outPoint fallback, PT-BR aliases, 6h cap)
// ============================================================================
test("extreme-macro 7: 60fps Adjustment Layer (inPoint=3600s) exact 65s duration, scale keyframes, outPoint fallback & PT-BR preset aliases", function () {
  var dir = path.join(tempRoot, "block7");
  fs.mkdirSync(dir, { recursive: true });

  // 7a. Realistic 60fps (timebase 4233600000) Adjustment Layer with inPoint=3600s, initial dur=2s -> durationValue=65s MUST yield 65.0s!
  var ppro = createExtremePremiere(dir, { timebase: 4233600000, ptBr: true });
  var base = ppro.makeClip({ name: "Cam60.MOV", startSec: 25.0166666666667, endSec: 30.0 });
  ppro.addVideoTrack([base]);
  var v2 = ppro.addVideoTrack([]);
  // Override overwriteClip to simulate REAL Premiere 2026 Adjustment Layer (inPoint=3600, outPoint=3602, initial len=2s)
  v2.overwriteClip = function (projItem, timeObj) {
    var s = Number(timeObj.ticks ? (Number(timeObj.ticks) / TICKS_PER_SEC) : timeObj.seconds);
    var adj = ppro.makeClip({
      name: projItem.name,
      mediaType: "video",
      startSec: s,
      endSec: s + 2,
      inSec: 3600,
      outSec: 3602,
      isAdjustmentLayerClip: true
    });
    adj.isAdjustmentLayer = function () { return true; };
    v2.clips.push(adj);
    v2._qeItems.push({
      type: "Clip",
      name: adj.name,
      get start() { return { ticks: adj.start.ticks }; },
      get end() { return { ticks: adj.end.ticks }; },
      appliedEffects: [],
      appliedTransitions: [],
      addVideoEffect: function (eff) {
        this.appliedEffects.push(eff.name);
        adj.components.push({
          matchName: "AE.ADBE Geometry2",
          displayName: "Transformar",
          properties: Object.defineProperty([
            {
              displayName: "Escala",
              _val: 100, _tv: false, _keys: [],
              getValue: function () { return this._val; },
              setValue: function (v) { this._val = v; },
              isTimeVarying: function () { return this._tv; },
              setTimeVarying: function (f) { this._tv = Boolean(f); },
              addKey: function (t) { this._keys.push({ time: Number(t), value: this._val }); },
              setValueAtKey: function (t, v) {
                for (var i = 0; i < this._keys.length; i++) {
                  if (Math.abs(this._keys[i].time - Number(t)) < 0.001) { this._keys[i].value = v; return; }
                }
                this._keys.push({ time: Number(t), value: v });
              }
            }
          ], "numItems", { value: 1 })
        });
      },
      addAudioEffect: function () {},
      addTransition: function () {}
    });
    return adj;
  };
  ppro.rootChildren.push(ppro.makeProjectItem("Adjustment Layer"));
  ppro.setSelection([base]);

  var res65 = ppro.call("runMacro", {
    name: "Zoom -20% slow",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 65, durationUnit: "seconds", align: "clip_start", scope: "span_selection" },
    steps: [{
      type: "applyPreset",
      presetSource: "premiere",
      name: "SCALE -20% slow easy",
      preset: {
        name: "SCALE -20% slow easy",
        anchorMode: "scale",
        components: [{
          mediaType: "video",
          matchName: "AE.ADBE Geometry2",
          displayName: "Transform",
          params: [{
            name: "Scale", // EN preset name mapped to PT-BR "Escala"!
            value: null,
            keyframes: [
              { normalizedRatio: 0, value: 100 },
              { normalizedRatio: 1, value: 120 }
            ]
          }]
        }]
      },
      enabled: true
    }]
  });
  assert.equal(res65.ok, true);
  var placed = v2.clips[0];
  var actualDur = placed.end.seconds - placed.start.seconds;
  assert.ok(Math.abs(actualDur - 65) < 0.02, "Adjustment Layer duration MUST be 65s, got: " + actualDur);
  var trComp = placed.components.find(function (c) { return c.matchName === "AE.ADBE Geometry2"; });
  assert.ok(trComp, "Transform effect must be applied");
  var escalaProp = trComp.properties[0];
  assert.equal(escalaProp._tv, true, "PT-BR alias 'Escala' must match EN 'Scale'");
  assert.ok(escalaProp._keys.some(function (k) { return Math.abs(k.time - 3665) < 0.05 && k.value === 120; }),
    "Scale keyframe end must span 65s (3600 + 65 = 3665), NOT lag at 3602! Got: " + JSON.stringify(escalaProp._keys));

  // 7b. Verify validateMacro allows 6h (21600s) and rejects 21601s
  assert.equal(core.validateMacro({
    id: "m-6h", name: "6h", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 21600, durationUnit: "seconds" }, steps: []
  }).ok, true);
  assert.equal(core.validateMacro({
    id: "m-over", name: "Over", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 21601, durationUnit: "seconds" }, steps: []
  }).ok, false);
  assert.equal(core.validateMacro({
    id: "m-fr-ok", name: "Frames OK", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 36000, durationUnit: "frames" }, steps: []
  }).ok, true);
  assert.equal(core.validateMacro({
    id: "m-fr-over", name: "Frames Over", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 36001, durationUnit: "frames" }, steps: []
  }).ok, false);

  // 7c. Verify outPoint fallback when direct placed.end fails silently until outPoint is extended
  var pproFb = createExtremePremiere(dir, { fps: 60 });
  var bf = pproFb.makeClip({ name: "Base.MOV", startSec: 10, endSec: 15 });
  pproFb.addVideoTrack([bf]);
  var v2Fb = pproFb.addVideoTrack([]);
  v2Fb.overwriteClip = function (projItem, timeObj) {
    var s = Number(timeObj.seconds);
    var endSec = s + 2;
    var outSec = 3602;
    var outExtended = false;
    var adj = {
      nodeId: "adj-fb", name: projItem.name, mediaType: "video", isAdjustmentLayerClip: true,
      get start() { return makeTimeObj(s); },
      get end() { return makeTimeObj(endSec); },
      set end(t) {
        if (!outExtended) return; // Simulate Premiere ignoring direct end until outPoint moves!
        endSec = Number(t.seconds);
      },
      get inPoint() { return { seconds: 3600 }; },
      get outPoint() { return { seconds: outSec }; },
      set outPoint(t) {
        outSec = Number(t.seconds);
        outExtended = true;
      },
      components: Object.defineProperty([], "numItems", { value: 0 }),
      projectItem: { colorLabel: 0, setColorLabel: function () {} }
    };
    v2Fb.clips.push(adj);
    v2Fb._qeItems.push({
      type: "Clip", name: adj.name,
      get start() { return { ticks: adj.start.ticks }; },
      get end() { return { ticks: adj.end.ticks }; },
      addVideoEffect: function () {}, addAudioEffect: function () {}, addTransition: function () {}
    });
    return adj;
  };
  pproFb.rootChildren.push(pproFb.makeProjectItem("Adjustment Layer"));
  pproFb.setSelection([bf]);

  var rFb = pproFb.call("runMacro", {
    name: "Fallback OutPoint",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationValue: 65, durationUnit: "seconds", align: "clip_start" },
    steps: [{ type: "addMarker", name: "OK", enabled: true }]
  });
  assert.equal(rFb.ok, true);
  assert.ok(Math.abs((v2Fb.clips[0].end.seconds - v2Fb.clips[0].start.seconds) - 65) < 0.05,
    "outPoint fallback must resize Adjustment Layer to 65s");
});

// ============================================================================
// BLOCK 8: Timecode HH:MM:SS:FF, keyframe dedup/batch updateUI, 600-clip perf, overlay zero-reload & CSS GPU check
// ============================================================================
test("extreme-macro 8: HH:MM:SS:FF exact math, keyframe dedup + single updateUI, 600-clip perf, overlay cache & no backdrop-filter", async function () {
  var dir = path.join(tempRoot, "block8");
  fs.mkdirSync(dir, { recursive: true });

  // 8a. Schema validation for timecode unit
  assert.equal(core.validateMacro({
    id: "m-tc-ok", name: "TC 1s05f", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "00:00:01:05" }, steps: []
  }).ok, true);
  assert.equal(core.validateMacro({
    id: "m-tc-max", name: "TC 6h", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "06:00:00:00" }, steps: []
  }).ok, true);
  assert.equal(core.validateMacro({
    id: "m-tc-zero", name: "TC zero", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "00:00:00:00" }, steps: []
  }).ok, false);
  assert.equal(core.validateMacro({
    id: "m-tc-over", name: "TC over", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "06:00:00:01" }, steps: []
  }).ok, false);
  assert.equal(core.validateMacro({
    id: "m-tc-bad", name: "TC bad", targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "00:01:05" }, steps: []
  }).ok, false);

  // 8b. Exact HH:MM:SS:FF durations across 60fps and 30fps
  [
    { fps: 60, tb: 4233600000, tc: "00:00:01:05", expected: 1 + 5 / 60 },
    { fps: 30, tb: 8467200000, tc: "00:00:01:05", expected: 1 + 5 / 30 },
    { fps: 60, tb: 4233600000, tc: "00:00:01:47", expected: 1 + 47 / 60 }
  ].forEach(function (spec) {
    var pproTc = createExtremePremiere(dir, { timebase: spec.tb });
    var c = pproTc.makeClip({ name: "Base.MOV", startSec: 10, endSec: 20 });
    pproTc.addVideoTrack([c]);
    pproTc.addVideoTrack([]);
    pproTc.rootChildren.push(pproTc.makeProjectItem("Adjustment Layer"));
    pproTc.setSelection([c]);

    var r = pproTc.call("runMacro", {
      name: "TC " + spec.tc,
      targetMode: "adjustment",
      adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: spec.tc, align: "clip_start" },
      steps: [{ type: "addMarker", name: "TC", enabled: true }]
    });
    assert.equal(r.ok, true);
    var adj = pproTc.domVideoTracks[1].clips[0];
    var gotDur = adj.end.seconds - adj.start.seconds;
    assert.ok(Math.abs(gotDur - spec.expected) < 0.02, "Expected " + spec.expected + "s at " + spec.fps + "fps, got " + gotDur);
  });

  // 8c. 30-keyframe preset deduplication + single updateUI=true flush + 600-clip V1 heavy timeline perf
  var pproHeavy = createExtremePremiere(dir, { timebase: 4233600000 });
  var v1Clips = [];
  for (var i = 0; i < 600; i++) {
    v1Clips.push(pproHeavy.makeClip({ name: "Cut_" + i + ".MOV", startSec: i * 2, endSec: i * 2 + 2 }));
  }
  pproHeavy.addVideoTrack(v1Clips);
  var v2Heavy = pproHeavy.addVideoTrack([]);
  var updateUiCalls = [];
  var recordedKeys = [];
  v2Heavy.overwriteClip = function (projItem, timeObj) {
    var s = Number(timeObj.ticks ? (Number(timeObj.ticks) / TICKS_PER_SEC) : timeObj.seconds);
    var adj = pproHeavy.makeClip({ name: projItem.name, startSec: s, endSec: s + 2, inSec: 3600, outSec: 3602, isAdjustmentLayerClip: true });
    adj.isAdjustmentLayer = function () { return true; };
    v2Heavy.clips.push(adj);
    v2Heavy._qeItems.push({
      type: "Clip", name: adj.name,
      get start() { return { ticks: adj.start.ticks }; },
      get end() { return { ticks: adj.end.ticks }; },
      addVideoEffect: function () {
        adj.components.push({
          matchName: "AE.ADBE Geometry2", displayName: "Transform",
          properties: Object.defineProperty([{
            displayName: "Scale Height", _val: 100, _tv: false,
            getValue: function () { return this._val; },
            setValue: function (v, ui) { this._val = v; updateUiCalls.push(Boolean(ui)); },
            isTimeVarying: function () { return this._tv; },
            setTimeVarying: function (f) { this._tv = Boolean(f); },
            addKey: function (t) { recordedKeys.push(Number(t)); },
            setValueAtKey: function (t, v, ui) { updateUiCalls.push(Boolean(ui)); }
          }], "numItems", { value: 1 })
        });
      },
      addAudioEffect: function () {},
      addTransition: function () {}
    });
    return adj;
  };
  pproHeavy.rootChildren.push(pproHeavy.makeProjectItem("Adjustment Layer"));
  pproHeavy.setSelection([v1Clips[10]]);

  // 30 keyframes spanning 2s applied with anchor_in onto 1s05f (trailing keyframes clamp to same final frame & MUST dedup!)
  var kfs = [];
  for (var k = 0; k < 30; k++) {
    kfs.push({ offsetFromIn: k * 0.07, offsetFromOut: Math.max(0, 2.03 - k * 0.07), normalizedRatio: k / 29, value: 100 + k });
  }
  var t0 = Date.now();
  var rHeavy = pproHeavy.call("runMacro", {
    name: "Heavy 600 + 30kf",
    targetMode: "adjustment",
    adjustment: { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "00:00:01:05", align: "clip_start" },
    steps: [{
      type: "applyPreset", presetSource: "premiere", name: "SCALE 20% slow easy",
      preset: {
        name: "SCALE 20% slow easy", anchorMode: "anchor_in",
        components: [{ mediaType: "video", matchName: "AE.ADBE Geometry2", displayName: "Transform", params: [{ name: "Scale Height", value: 100, keyframes: kfs }] }]
      },
      enabled: true
    }]
  });
  var elapsedMs = Date.now() - t0;
  assert.equal(rHeavy.ok, true);
  assert.ok(elapsedMs < 50, "Heavy 600-clip macro took too long: " + elapsedMs + "ms");
  assert.ok(recordedKeys.length < 30, "Clamped trailing keyframes must deduplicate (got " + recordedKeys.length + ")");
  var uniqueBuckets = new Set(recordedKeys.map(function (t) { return Math.round(t * 60); }));
  assert.equal(uniqueBuckets.size, recordedKeys.length, "No duplicate frame timestamps allowed");
  var trueUiFlushes = updateUiCalls.filter(Boolean).length;
  assert.equal(trueUiFlushes, 1, "updateUI=true must flush ONCE at the end, not per keyframe (got " + trueUiFlushes + ")");

  // 8d. overlay/app.js must NOT re-fetch API on 'shown' once dataLoaded; only on 'reload'
  var ovApiCalls = 0;
  var ovDom = createHeadlessDom(["search-input", "status-text", "bar-shell", "slots-grid", "bank-dots", "results", "drag-row", "drag-footer", "btn-prev-bank", "btn-next-bank", "btn-snap", "btn-preset", "btn-import", "btn-settings"]);
  var ovHandler = null;
  var ovWin = {
    chrome: {
      webview: {
        addEventListener: function (ev, fn) { if (ev === "message") ovHandler = fn; },
        postMessage: function (msg) {
          if (msg.action) return;
          ovApiCalls++;
          setTimeout(function () {
            var payload = { ok: true };
            if (msg.path === "/api/slots") payload = { ok: true, slots: { banks: [] } };
            if (msg.path === "/api/catalog") payload = { ok: true, catalog: {}, premierePresets: [], externalCommands: [] };
            if (msg.path === "/api/presets") payload = { ok: true, presets: { items: [] } };
            if (msg.path === "/api/macros") payload = { ok: true, macros: { items: [] } };
            if (msg.path === "/api/themes") payload = { ok: true, activeTheme: "christ-is-king", themes: [] };
            if (ovHandler) ovHandler({ data: { id: msg.id, status: 200, body: payload } });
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
  var ovCtx = vm.createContext({
    window: ovWin, document: ovDom.document, setTimeout: setTimeout, clearTimeout: clearTimeout,
    Promise: Promise, console: console, Array: Array, Object: Object, String: String, Number: Number, Math: Math, RegExp: RegExp, JSON: JSON
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "overlay", "app.js"), "utf8"), ovCtx);
  await new Promise(function (r) { setTimeout(r, 80); });
  var afterBootCalls = ovApiCalls;
  assert.ok(afterBootCalls >= 5, "Initial boot should load state");
  ovHandler({ data: { event: "shown" } });
  await new Promise(function (r) { setTimeout(r, 120); });
  assert.equal(ovApiCalls, afterBootCalls, "Ctrl+Space 'shown' must NOT re-fetch API when already loaded");
  ovHandler({ data: { event: "reload" } });
  await new Promise(function (r) { setTimeout(r, 60); });
  assert.ok(ovApiCalls > afterBootCalls, "'reload' event MUST refresh state");

  // 8e. base.css must NOT contain backdrop-filter (GPU contention with Premiere Mercury Engine)
  var baseCss = fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "base.css"), "utf8");
  assert.equal(/backdrop-filter/i.test(baseCss), false, "base.css must not use backdrop-filter");
});

// ============================================================================
// BLOCK 9: Live Premiere Pro Label Colors (16 swatches) + default tab "slots"
// ============================================================================
test("extreme-macro 9: PPRO getLabelColors, live 16-swatch UI sync, and default tab slots", async function () {
  var dir = path.join(tempRoot, "block9");
  fs.mkdirSync(dir, { recursive: true });

  // 9a. PPRO.jsx getLabelColors with live app.properties and without app.properties
  var pproNoProps = createExtremePremiere(dir);
  var rNone = pproNoProps.call("getLabelColors");
  assert.equal(rNone.ok, true);
  assert.equal(rNone.data.foundCount, 0);
  assert.equal(rNone.data.source, "unavailable");
  assert.equal(rNone.data.labels.length, 16);

  var pproLive = createExtremePremiere(dir);
  var jsxSrc = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "PPRO.jsx"), "utf8")
    .replace(/^\s*#include\s+.*$/gm, "");
  var liveProps = {
    "BE.Prefs.LabelNames.0": "A-CAM",
    "BE.Prefs.LabelColors.0": "1976040",
    "BE.Prefs.LabelNames.4": "AJUSTE",
    "BE.Prefs.LabelColors.4": "12414503",
    "BE.Prefs.LabelNames.15": "CORRECAO",
    "BE.Prefs.LabelColors.15": "16711689"
  };
  var liveCtx = vm.createContext({
    app: {
      properties: {
        getProperty: function (k) { return Object.prototype.hasOwnProperty.call(liveProps, k) ? liveProps[k] : ""; }
      }
    },
    $: {},
    JSON: JSON,
    Math: Math,
    Number: Number,
    String: String,
    Array: Array,
    Object: Object,
    Boolean: Boolean,
    isNaN: isNaN,
    RegExp: RegExp
  });
  vm.runInContext(jsxSrc, liveCtx, { filename: "PPRO.jsx" });
  var rLive = JSON.parse(liveCtx.$._TTM_AUGUSTINUS.getLabelColors());
  assert.equal(rLive.ok, true);
  assert.equal(rLive.data.source, "premiere_live");
  assert.equal(rLive.data.foundCount, 3);
  assert.equal(rLive.data.labels.length, 16);
  assert.equal(rLive.data.labels[0].name, "A-CAM");
  assert.equal(rLive.data.labels[0].rawColor, "1976040");
  assert.equal(rLive.data.labels[4].name, "AJUSTE");
  assert.equal(rLive.data.labels[15].name, "CORRECAO");

  // 9b. Headless panel/app.js: default tab = "slots" + live 16 swatches + dynamic refresh
  var panelJs = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js"), "utf8");
  var dom = createHeadlessDom([
    "conn-badge", "st-bridge", "st-overlay", "st-port", "st-fx", "rec-log",
    "sl-bank-title", "sl-active-num", "sl-grid", "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img",
    "sl-picker-search", "sl-picker-list", "sl-picker-count",
    "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin", "cfg-snap-dir", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates",
    "th-select", "th-opacity-range", "th-op-label", "th-tracery-range", "th-tr-label", "th-accent",
    "th-bar-art", "th-art-slots", "th-art-presets", "th-art-settings", "th-art-status", "th-art-hub", "th-art-tracery",
    "th-ornaments", "th-animations", "th-apply",
    "pr-list", "pr-count", "pr-file-path", "pr-browse", "pr-name", "pr-anchor", "pr-capture", "pr-import",
    "cfg-browse-snap", "cfg-save", "sl-prev", "sl-next", "sl-save",
    "rec-restart", "rec-show", "rec-reload-fx", "rec-ping", "bank-names",
    "mc-name", "mc-target-clip", "mc-target-adj", "mc-adj-box", "mc-adj-dur-mode-clip", "mc-adj-dur-mode-fixed",
    "mc-adj-dur-row", "mc-adj-dur-val", "mc-adj-dur-unit", "mc-adj-fallback", "mc-adj-scope-row",
    "mc-tpl-status", "mc-browse-tpl", "mc-steps-list", "mc-step-count", "mc-live-summary",
    "mc-feedback", "mc-picker-drawer", "mc-picker-title", "mc-picker-search", "mc-picker-list", "mc-picker-close",
    "mc-save", "mc-test", "mc-clear", "mc-saved-list", "mc-saved-count",
    "tab-slots", "tab-presets", "tab-macros", "tab-settings", "tab-recovery"
  ]);
  function makeBtns(sel, attr, vals) {
    dom.bySelector[sel] = vals.map(function (v) {
      var b = dom.document.createElement("button");
      b.setAttribute(attr, v);
      return b;
    });
  }
  makeBtns("[data-mctpl]", "data-mctpl", ["zoom", "adjBlur", "look", "voice", "blank"]);
  makeBtns("[data-adj-dur]", "data-adj-dur", ["clip", "fixed"]);
  makeBtns("[data-adj-preset]", "data-adj-preset", ["15f", "1s", "1s05f", "2s", "5s", "1m"]);
  makeBtns("[data-adj-align]", "data-adj-align", ["clip_start", "cut_center", "clip_end", "playhead"]);
  makeBtns("[data-adj-scope]", "data-adj-scope", ["per_clip", "span_selection"]);
  makeBtns("[data-mcadd]", "data-mcadd", ["effect", "preset", "transition", "motion", "color", "marker"]);
  makeBtns("[data-pcat]", "data-pcat", ["ALL", "MY_PRESETS", "FX_VIDEO", "FX_AUDIO", "TRANS", "MACRO"]);
  makeBtns(".p-tab", "data-tab", ["slots", "presets", "macros", "settings", "recovery"]);
  dom.bySelector[".p-section"] = ["tab-slots", "tab-presets", "tab-macros", "tab-settings", "tab-recovery"].map(function (id) {
    dom.elements[id].id = id;
    return dom.elements[id];
  });

  var dynamicLabels = core.DEFAULT_PREMIERE_LABELS.map(function (x) { return Object.assign({}, x); });
  dynamicLabels[5] = { idx: 5, name: "OURO VIVO", hex: "#e2b857" };
  var currentLabelSource = "prefs_file";
  var panHandler = null;
  var panWin = {
    chrome: {
      webview: {
        addEventListener: function (ev, fn) { if (ev === "message") panHandler = fn; },
        postMessage: function (msg) {
          if (msg.action) return;
          setTimeout(function () {
            var body = { ok: true };
            if (msg.path === "/api/health") body = { ok: true, overlayStatus: "running", port: 50000, catalogCount: 0 };
            if (msg.path === "/api/slots") body = { ok: true, slots: { banks: [] } };
            if (msg.path === "/api/catalog") body = { ok: true, catalog: {}, premierePresets: [], externalCommands: [] };
            if (msg.path === "/api/presets") body = { ok: true, presets: { items: [] } };
            if (msg.path === "/api/macros") body = { ok: true, macros: { items: [] } };
            if (msg.path === "/api/config") body = { ok: true, config: { snapshot: {} } };
            if (msg.path === "/api/themes") body = { ok: true, activeTheme: "christ-is-king", themes: [] };
            if (msg.path.indexOf("/api/labels") === 0) body = { ok: true, labels: dynamicLabels.map(function (x) { return Object.assign({}, x); }), source: currentLabelSource };
            if (panHandler) panHandler({ data: { id: msg.id, status: 200, body: body } });
          }, 5);
        }
      }
    },
    location: { search: "" },
    URLSearchParams: URLSearchParams,
    TTMThemeEngine: themeEngine,
    TTMSearch: core,
    addEventListener: function () {},
    removeEventListener: function () {}
  };
  var panCtx = vm.createContext({
    window: panWin, document: dom.document, URLSearchParams: URLSearchParams,
    setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
    Promise: Promise, console: console, Date: Date, Array: Array, Object: Object, String: String, Number: Number,
    Math: Math, RegExp: RegExp, JSON: JSON, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite
  });
  vm.runInContext(panelJs, panCtx, { filename: "panel/app.js" });
  await new Promise(function (r) { setTimeout(r, 80); });

  // Default tab must be "slots" (NOT "settings")
  assert.equal(dom.elements["tab-slots"].classList.contains("is-active"), true, "Default tab must be slots");
  assert.equal(dom.elements["tab-settings"].classList.contains("is-active"), false, "Settings must not be active by default");

  // Add color step (index 5 defaults) -> must render 16 swatches with live label "OURO VIVO"
  dom.bySelector["[data-mcadd]"][4].dispatch("click");
  function findAll(node, pred, out) {
    if (!node) return out;
    if (pred(node)) out.push(node);
    (node.children || []).forEach(function (ch) { findAll(ch, pred, out); });
    return out;
  }
  var swatches = findAll(dom.elements["mc-steps-list"], function (n) { return typeof n.className === "string" && n.className.split(/\s+/).indexOf("mc-swatch") !== -1; }, []);
  assert.equal(swatches.length, 16, "Must render all 16 Premiere Label swatches");
  assert.equal(swatches[5].style.backgroundColor, "#e2b857");
  assert.match(swatches[5].title, /OURO VIVO/);
  assert.match(dom.elements["mc-live-summary"].textContent, /OURO VIVO/);

  // Simulate user changing Label #5 in Premiere Pro and clicking "Atualizar cores"
  dynamicLabels[5] = { idx: 5, name: "ROXO REAL", hex: "#6b38a3" };
  currentLabelSource = "premiere_live";
  var refreshBtns = findAll(dom.elements["mc-steps-list"], function (n) { return n.textContent === "Atualizar cores"; }, []);
  assert.equal(refreshBtns.length, 1, "Must render Atualizar cores button");
  refreshBtns[0].dispatch("click");
  await new Promise(function (r) { setTimeout(r, 60); });

  var swatchesAfter = findAll(dom.elements["mc-steps-list"], function (n) { return typeof n.className === "string" && n.className.split(/\s+/).indexOf("mc-swatch") !== -1; }, []);
  assert.equal(swatchesAfter[5].style.backgroundColor, "#6b38a3");
  assert.match(swatchesAfter[5].title, /ROXO REAL/);
  assert.match(dom.elements["mc-live-summary"].textContent, /ROXO REAL/);

  // 9c. overlay/app.js #btn-settings must request tab: "slots"
  var sentActions = [];
  var ovDom = createHeadlessDom(["search-input", "status-text", "bar-shell", "slots-grid", "bank-dots", "results", "drag-row", "drag-footer", "btn-prev-bank", "btn-next-bank", "btn-snap", "btn-preset", "btn-import", "btn-settings"]);
  var ovWin = {
    chrome: {
      webview: {
        addEventListener: function () {},
        postMessage: function (msg) { if (msg.action) sentActions.push(msg); }
      }
    },
    TTMThemeEngine: themeEngine,
    TTMSearch: core,
    focus: function () {},
    addEventListener: function () {},
    removeEventListener: function () {}
  };
  var ovCtx = vm.createContext({
    window: ovWin, document: ovDom.document, setTimeout: setTimeout, clearTimeout: clearTimeout,
    Promise: Promise, console: console, Array: Array, Object: Object, String: String, Number: Number, Math: Math, RegExp: RegExp, JSON: JSON
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "overlay", "app.js"), "utf8"), ovCtx);
  ovDom.elements["btn-settings"].dispatch("click");
  var mgrAction = sentActions.find(function (a) { return a.action === "openManager"; });
  assert.ok(mgrAction, "Clicking gear icon must emit openManager");
  assert.equal(mgrAction.tab, "slots", "Gear icon must open tab 'slots' by default");
});

// ============================================================================
// BLOCK 10: Instant opening & tab switching (/api/bootstrap, zero evalScript, no CSS reload)
// ============================================================================
test("extreme-macro 10: /api/bootstrap zero-ExtendScript fast boot, instant switchTab, and theme CSS href dedup", async function () {
  var dir = path.join(tempRoot, "block10");
  var appDataDir = path.join(dir, "appdata");
  fs.mkdirSync(appDataDir, { recursive: true });
  var ppro = createExtremePremiere(dir);
  var bg = await bootRealBackground(ppro, appDataDir);
  try {
    // 10a. GET /api/bootstrap returns full payload quickly with ZERO evalScript calls
    var t0 = Date.now();
    var resp = await httpReq(bg.port, "GET", "/api/bootstrap", { token: bg.token });
    var dt = Date.now() - t0;
    assert.equal(resp.status, 200);
    assert.equal(resp.body.ok, true);
    assert.ok(resp.body.health && resp.body.health.ok);
    assert.ok(resp.body.slots && Array.isArray(resp.body.slots.banks));
    assert.ok(resp.body.themes && resp.body.themes.ok);
    assert.ok(resp.body.labels && Array.isArray(resp.body.labels.labels) && resp.body.labels.labels.length === 16);
    assert.ok(dt < 100, "/api/bootstrap should be fast (took " + dt + "ms)");

    // 10b. panel/app.js boots via 1 single /api/bootstrap call and switchTab causes 0 extra HTTP calls
    var apiCalls = [];
    var panelJs = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js"), "utf8");
    var dom = createHeadlessDom([
      "conn-badge", "st-bridge", "st-overlay", "st-port", "st-fx", "rec-log",
      "sl-bank-title", "sl-active-num", "sl-grid", "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img",
      "sl-picker-search", "sl-picker-list", "sl-picker-count",
      "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin", "cfg-snap-dir", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates",
      "th-select", "th-opacity-range", "th-op-label", "th-tracery-range", "th-tr-label", "th-accent",
      "th-bar-art", "th-art-slots", "th-art-presets", "th-art-settings", "th-art-status", "th-art-hub", "th-art-tracery",
      "th-ornaments", "th-animations", "th-apply",
      "pr-list", "pr-count", "pr-file-path", "pr-browse", "pr-name", "pr-anchor", "pr-capture", "pr-import",
      "cfg-browse-snap", "cfg-save", "sl-prev", "sl-next", "sl-save",
      "rec-restart", "rec-show", "rec-reload-fx", "rec-ping", "bank-names",
      "mc-name", "mc-target-clip", "mc-target-adj", "mc-adj-box", "mc-adj-dur-mode-clip", "mc-adj-dur-mode-fixed",
      "mc-adj-dur-row", "mc-adj-dur-val", "mc-adj-dur-unit", "mc-adj-fallback", "mc-adj-scope-row",
      "mc-tpl-status", "mc-browse-tpl", "mc-steps-list", "mc-step-count", "mc-live-summary",
      "mc-feedback", "mc-picker-drawer", "mc-picker-title", "mc-picker-search", "mc-picker-list", "mc-picker-close",
      "mc-save", "mc-test", "mc-clear", "mc-saved-list", "mc-saved-count",
      "tab-slots", "tab-presets", "tab-macros", "tab-settings", "tab-recovery"
    ]);
    function makeBtns(sel, attr, vals) {
      dom.bySelector[sel] = vals.map(function (v) {
        var b = dom.document.createElement("button");
        b.setAttribute(attr, v);
        return b;
      });
    }
    makeBtns("[data-mctpl]", "data-mctpl", ["zoom", "adjBlur", "look", "voice", "blank"]);
    makeBtns("[data-adj-dur]", "data-adj-dur", ["clip", "fixed"]);
    makeBtns("[data-adj-preset]", "data-adj-preset", ["15f", "1s", "1s05f", "2s", "5s", "1m"]);
    makeBtns("[data-adj-align]", "data-adj-align", ["clip_start", "cut_center", "clip_end", "playhead"]);
    makeBtns("[data-adj-scope]", "data-adj-scope", ["per_clip", "span_selection"]);
    makeBtns("[data-mcadd]", "data-mcadd", ["effect", "preset", "transition", "motion", "color", "marker"]);
    makeBtns("[data-pcat]", "data-pcat", ["ALL", "MY_PRESETS", "FX_VIDEO", "FX_AUDIO", "TRANS", "MACRO"]);
    makeBtns(".p-tab", "data-tab", ["slots", "presets", "macros", "settings", "recovery"]);
    dom.bySelector[".p-section"] = ["tab-slots", "tab-presets", "tab-macros", "tab-settings", "tab-recovery"].map(function (id) {
      dom.elements[id].id = id;
      return dom.elements[id];
    });

    var msgHandler = null;
    var panWin = {
      chrome: {
        webview: {
          addEventListener: function (ev, fn) { if (ev === "message") msgHandler = fn; },
          postMessage: function (msg) {
            if (msg.action) return;
            apiCalls.push(msg.path);
            httpReq(bg.port, msg.method, msg.path, { token: bg.token, body: msg.body || undefined }).then(function (r) {
              if (msgHandler) msgHandler({ data: { id: msg.id, status: r.status, body: r.body } });
            });
          }
        }
      },
      location: { search: "" },
      URLSearchParams: URLSearchParams,
      TTMThemeEngine: themeEngine,
      TTMSearch: core,
      addEventListener: function () {},
      removeEventListener: function () {}
    };
    var panCtx = vm.createContext({
      window: panWin, document: dom.document, URLSearchParams: URLSearchParams,
      setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
      Promise: Promise, console: console, Date: Date, Array: Array, Object: Object, String: String, Number: Number,
      Math: Math, RegExp: RegExp, JSON: JSON, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite
    });
    vm.runInContext(panelJs, panCtx, { filename: "panel/app.js" });
    await new Promise(function (r) { setTimeout(r, 90); });
    assert.deepEqual(apiCalls, ["/api/bootstrap"], "Initial boot must use 1 single /api/bootstrap HTTP call");

    msgHandler({ data: { event: "switchTab", tab: "settings" } });
    await new Promise(function (r) { setTimeout(r, 40); });
    assert.equal(dom.elements["tab-settings"].classList.contains("is-active"), true);
    assert.equal(apiCalls.length, 1, "Fresh switchTab must trigger ZERO extra HTTP calls");

    // 10c. theme-engine.js must NOT overwrite link.href when cssHref is unchanged
    var hrefWrites = 0;
    var fakeLink = {
      id: "ttm-theme-extra-css",
      _attrs: {},
      getAttribute: function (k) { return this._attrs[k] || null; },
      setAttribute: function (k, v) { this._attrs[k] = String(v); },
      set href(v) { hrefWrites++; this._href = v; },
      get href() { return this._href; }
    };
    var fakeDoc = {
      documentElement: { style: { setProperty: function () {} }, setAttribute: function () {} },
      getElementById: function (id) { return id === "ttm-theme-extra-css" ? fakeLink : null; },
      createElement: function () { return fakeLink; },
      head: { appendChild: function () {} }
    };
    var teCtx = vm.createContext({ module: { exports: {} }, document: fakeDoc });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"), "utf8"), teCtx);
    var te = teCtx.module.exports;
    te.applyThemeToDocument({ id: "christ-is-king", tokens: {} }, { cssHref: "https://ttm-themes.local/christ-is-king/theme.css" });
    te.applyThemeToDocument({ id: "christ-is-king", tokens: {} }, { cssHref: "https://ttm-themes.local/christ-is-king/theme.css" });
    assert.equal(hrefWrites, 1, "link.href must only be written once for the same cssHref");
  } finally {
    bg.stop();
  }
});
