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
var storageMod = require(path.join(ROOT, "packages", "core-bridge", "storage.js"));
var themeEngine = require(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"));
var PPRO_JSX = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "host", "PPRO.jsx"), "utf8").replace(/^\s*#include\s+.*$/gm, "");
var PANEL_JS = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js"), "utf8");
var BG_JS = fs.readFileSync(path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js"), "utf8");

function makeColl(arr) {
  var c = arr.slice();
  Object.defineProperty(c, "numItems", { get: function () { return c.length; } });
  return c;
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
      focused: false,
      scrolled: false,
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
      focus: function () { this.focused = true; },
      select: function () {},
      scrollIntoView: function () { this.scrolled = true; },
      querySelector: function () { return makeEl("span"); },
      closest: function () { return null; },
      getBoundingClientRect: function () { return { height: 120, width: 520 }; },
      dispatch: function (ev, payload) {
        var arr = listeners[ev] || [];
        var eObj = payload || { preventDefault: function () {}, stopPropagation: function () {}, target: el };
        if (!eObj.target) eObj.target = el;
        if (!eObj.preventDefault) eObj.preventDefault = function () {};
        if (!eObj.stopPropagation) eObj.stopPropagation = function () {};
        for (var i = 0; i < arr.length; i++) arr[i](eObj);
      }
    };
    return el;
  }
  ids.forEach(function (id) { elements[id] = makeEl("div", id); });
  return {
    elements: elements,
    document: {
      documentElement: makeEl("html"),
      body: makeEl("body"),
      getElementById: function (id) { return elements[id] || null; },
      createElement: function (tag) { return makeEl(tag); },
      createDocumentFragment: function () { return { _isFragment: true, children: [], appendChild: function (c) { this.children.push(c); return c; } }; },
      createTextNode: function (t) { return { textContent: t }; },
      querySelector: function (sel) { return bySelector[sel] || null; },
      querySelectorAll: function (sel) { return bySelector[sel] ? [bySelector[sel]] : []; },
      addEventListener: function (ev, fn) {
        if (!winListeners["doc:" + ev]) winListeners["doc:" + ev] = [];
        winListeners["doc:" + ev].push(fn);
      }
    },
    winListeners: winListeners,
    setQueryResult: function (sel, el) { bySelector[sel] = el; }
  };
}

function httpJson(port, token, method, apiPath, body) {
  return new Promise(function (resolve, reject) {
    var payload = body ? JSON.stringify(body) : "";
    var headers = { "X-TTM-Token": token };
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload, "utf8");
    }
    var req = http.request({ hostname: "127.0.0.1", port: port, path: apiPath, method: method, headers: headers }, function (res) {
      var chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      });
    });
    req.on("error", reject);
    if (method === "POST") req.write(payload);
    req.end();
  });
}

function startRealBgServer(hostHandler, fakeAppData, fakeHomeDir) {
  var bgPath = path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js");
  var bgDir = path.dirname(bgPath);
  var cepEvents = {};
  var winListeners = {};
  var readyPromise;
  var resolveReady;
  readyPromise = new Promise(function (r) { resolveReady = r; });

  var prevAppData = process.env.APPDATA;
  var prevTestHub = process.env.TTM_TEST_HUB_ROOT;
  var prevTestHome = process.env.TTM_TEST_HOME_DIR;
  process.env.APPDATA = fakeAppData;
  process.env.TTM_TEST_HUB_ROOT = path.join(fakeAppData, "TotusTuusMariaeHub");
  process.env.TTM_TEST_HOME_DIR = fakeHomeDir;

  function restoreEnv() {
    if (prevAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevAppData;
    if (prevTestHub === undefined) delete process.env.TTM_TEST_HUB_ROOT; else process.env.TTM_TEST_HUB_ROOT = prevTestHub;
    if (prevTestHome === undefined) delete process.env.TTM_TEST_HOME_DIR; else process.env.TTM_TEST_HOME_DIR = prevTestHome;
  }

  var fakeCep = {
    getSystemPath: function () { return path.join(ROOT, "plugins", "augustinus"); },
    evalScript: function (script, cb) {
      if (script.indexOf("typeof $._TTM_AUGUSTINUS") !== -1) return cb("true");
      var m = script.match(/^\$\._TTM_AUGUSTINUS\.([a-zA-Z0-9_]+)\((.*)\)$/);
      if (!m) return cb(JSON.stringify({ ok: false, error: "bad call" }));
      var fn = m[1];
      var argStr = m[2];
      var payload = {};
      if (argStr && argStr.length >= 2) {
        var unescaped = argStr.slice(1, -1).replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\'/g, "'").replace(/\\\\/g, "\\");
        payload = JSON.parse(unescaped);
      }
      cb(JSON.stringify(hostHandler(fn, payload)));
    },
    addEventListener: function (ev, fn) { cepEvents[ev] = fn; },
    dispatchEvent: function (evObj) {
      if (evObj.type === "com.totustuusmariae.augustinus.bg.ready") {
        resolveReady(JSON.parse(evObj.data));
      }
    },
    requestOpenExtension: function () {}
  };

  var localReq = function (mod) {
    if (mod === "child_process") {
      return {
        spawn: function () {
          return {
            pid: 99999,
            stdin: { destroyed: false, write: function () {}, on: function () {} },
            stdout: { on: function () {} },
            stderr: { on: function () {} },
            on: function () {}
          };
        }
      };
    }
    return Module.createRequire(bgPath)(mod);
  };

  var ctx = {
    window: {
      __adobe_cep__: fakeCep,
      cep_node: { require: localReq },
      addEventListener: function (ev, fn) { winListeners[ev] = fn; }
    },
    process: process,
    require: localReq,
    __dirname: bgDir,
    __filename: bgPath,
    console: console,
    Buffer: Buffer,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    Promise: Promise,
    URL: URL
  };
  ctx.window.window = ctx.window;
  try {
    vm.runInNewContext(BG_JS, ctx, { filename: "bg/app.js" });
  } catch (err) {
    restoreEnv();
    throw err;
  }
  return readyPromise.then(function (info) {
    return Object.assign({}, info, {
      close: function () {
        try {
          if (typeof winListeners.beforeunload === "function") winListeners.beforeunload();
        } finally {
          restoreEnv();
        }
      }
    });
  }, function (err) {
    restoreEnv();
    throw err;
  });
}

// ============================================================
// p3: Search exact-match & dynamic category priority
// ============================================================
test("p3 search: 'tint' puts Tint FIRST in EFEITOS DE VIDEO and suppresses weak fuzzy preset noise", function () {
  var items = [
    { type: "PREMIERE_PRESET", mediaType: "video", name: "MOTION TESTE" },
    { type: "PREMIERE_PRESET", mediaType: "video", name: "TIMELINE AFTER" },
    { type: "PREMIERE_PRESET", mediaType: "video", name: "DGS ESTICA CENTRO" },
    { type: "PREMIERE_PRESET", mediaType: "video", name: "Slide Up Captions (OTS)" },
    { type: "FX", mediaType: "video", name: "Tint" },
    { type: "FX", mediaType: "video", name: "S_Tint" },
    { type: "FX", mediaType: "video", name: "S_AutoPaint" }
  ];

  var rTint = core.searchCatalog("tint", items);
  assert.equal(rTint.flat[0].name, "Tint");
  assert.equal(rTint.groups[0].key, "FX_VIDEO");
  assert.equal(rTint.groups[0].title, "EFEITOS DE VÍDEO");
  // Fuzzy preset noise must be dropped when an exact match exists
  assert.ok(!rTint.flat.some(function (it) { return it.name === "MOTION TESTE"; }));
  assert.ok(!rTint.flat.some(function (it) { return it.name === "DGS ESTICA CENTRO"; }));
  // Exact-word match S_Tint must outrank substring S_AutoPaint
  var sTintIdx = rTint.flat.findIndex(function (it) { return it.name === "S_Tint"; });
  var autoIdx = rTint.flat.findIndex(function (it) { return it.name === "S_AutoPaint"; });
  assert.ok(sTintIdx > 0 && (autoIdx === -1 || sTintIdx < autoIdx));

  // Weak typo with NO strong match must STILL return fuzzy suggestions
  var rFuzzy = core.searchCatalog("tnt", items);
  assert.ok(rFuzzy.flat.some(function (it) { return it.name === "Tint"; }));

  // Empty query preserves canonical MY_PRESETS-first ordering
  var rEmpty = core.searchCatalog("", items);
  assert.equal(rEmpty.groups[0].key, "MY_PRESETS");
});

// ============================================================
// p1: prfpset-writer round-trip, escaping, injection & security
// ============================================================
test("p1 prfpset-writer: round-trips preset XML, escapes special chars, blocks text-only, and injects atomically with .bak", function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-prfpset-w-"));
  try {
    assert.equal(core.sanitizePresetFileBase("CON"), "Augustinus_Preset");
    assert.equal(core.sanitizePresetFileBase("../../../evil<>name"), "evil_name");
    assert.equal(core.sanitizePresetFileBase("Zoom & Rotate \"Fast\""), "Zoom _ Rotate _Fast");

    var preset = {
      id: "preset-1",
      name: "Zoom & <Tint> \"Pro\"",
      anchorMode: "anchor_in",
      durationSec: 1.5,
      components: [
        {
          mediaType: "video",
          matchName: "AE.ADBE Motion",
          displayName: "Motion",
          params: [
            { name: "Position", value: [0.5, 0.75], keyframes: [] },
            { name: "Uniform Scale", value: false, keyframes: [] },
            { name: "Scale", value: 100, keyframes: [{ offsetFromIn: 0, value: 100 }, { offsetFromIn: 0.5, value: 130 }] }
          ]
        },
        {
          mediaType: "video",
          matchName: "AE.ADBE Opacity",
          displayName: "Opacity",
          params: [{ name: "Blend Mode", value: 18, keyframes: [] }]
        }
      ]
    };

    var built = core.buildStandalonePrfpsetXml(preset);
    assert.ok(built.xml.indexOf("&lt;Tint&gt;") !== -1);
    var reparsed = core.parsePrfpset(built.xml);
    assert.equal(reparsed.length, 1);
    assert.equal(reparsed[0].name, preset.name);
    assert.equal(reparsed[0].anchorMode, "anchor_in");
    assert.equal(reparsed[0].components.length, 2);
    var scaleP = reparsed[0].components[0].params.find(function (p) { return p.name === "Scale"; });
    assert.ok(scaleP && scaleP.keyframes.length === 2);

    // Pure AE.ADBE Text preset must fail with descriptive message
    assert.throws(function () {
      core.buildStandalonePrfpsetXml({
        id: "txt-only",
        name: "Meu Texto",
        components: [{ mediaType: "video", matchName: "AE.ADBE Text", displayName: "Text", params: [] }]
      });
    }, /Macro de Camada Exata/);

    // Inject into an existing Premiere prfpset file with backup and deduplication
    var existingFile = path.join(tmp, "Effect Presets and Custom Items.prfpset");
    var baseBuilt = core.buildStandalonePrfpsetXml({
      id: "base-1",
      name: "Existente",
      components: [{ mediaType: "video", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", params: [{ name: "Blurriness", value: 25, keyframes: [] }] }]
    });
    fs.writeFileSync(existingFile, baseBuilt.xml, "utf8");

    var inj1 = core.injectPresetsIntoPremiereFile(existingFile, [Object.assign({}, preset, { uid: built.uid })]);
    assert.equal(inj1.injectedCount, 1);
    assert.ok(fs.existsSync(inj1.backupPath));
    var combined = core.parsePrfpset(fs.readFileSync(existingFile, "utf8"));
    assert.equal(combined.length, 2);

    // Second injection must skip duplicate by UID/name
    var inj2 = core.injectPresetsIntoPremiereFile(existingFile, [Object.assign({}, preset, { uid: built.uid })]);
    assert.equal(inj2.injectedCount, 0);
    assert.equal(inj2.skippedCount, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================
// p4: storage validation for layer_template & aliases
// ============================================================
test("p4 storage: validates layer_template (prproj/mogrt), blocks traversal & UNC, validates premierePresetAliases", function () {
  var okPrproj = core.validateMacro({
    id: "macro-layer-1",
    name: "Legenda Pop",
    targetMode: "layer_template",
    layerTemplate: { kind: "prproj", templateFile: "tpl-123.prproj", templateSeqName: "_AugLayer_123", durationSec: 3.5, durationMode: "original", align: "playhead", scope: "single" },
    steps: []
  });
  assert.equal(okPrproj.ok, true);
  assert.equal(okPrproj.value.layerTemplate.templateFile, "tpl-123.prproj");

  var badTrav = core.validateMacro({
    id: "macro-layer-bad",
    name: "Bad",
    targetMode: "layer_template",
    layerTemplate: { kind: "prproj", templateFile: "../evil.prproj", templateSeqName: "x" },
    steps: []
  });
  assert.equal(badTrav.ok, false);

  var badUnc = core.validateMacro({
    id: "macro-mogrt-unc",
    name: "Bad",
    targetMode: "layer_template",
    layerTemplate: { kind: "mogrt", mogrtPath: "\\/server\\share\\x.mogrt" },
    steps: []
  });
  assert.equal(badUnc.ok, false);

  var cfgGood = core.validatePluginConfig({ premierePresetAliases: { "ppro-1": "Meu Nome Novo" } });
  assert.equal(cfgGood.ok, true);
  assert.equal(cfgGood.value.premierePresetAliases["ppro-1"], "Meu Nome Novo");

  var cfgNul = core.validatePluginConfig({ premierePresetAliases: { "ppro-1": "bad\0name" } });
  assert.equal(cfgNul.ok, false);
});

// ============================================================
// mogrt-writer: native Premiere MOGRT generation, pruning, privacy & BigInt timing
// ============================================================
function makeSyntheticPrprojXml(opts) {
  opts = opts || {};
  var isGraphic = opts.isGraphic !== false;
  var startTicks = opts.startTicks || "700000000000000"; // ~45 min (tests BigInt > 32-bit!)
  var endTicks = opts.endTicks || "700262483200000";     // +1.03s (~62 frames @ 60fps)
  var compBlock = isGraphic
    ? '\t<VideoFilterComponent ObjectID="200" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">\n' +
      '\t\t<Component Version="7">\n' +
      '\t\t\t<Params Version="1">\n' +
      '\t\t\t\t<Param Index="0" ObjectRef="201"/>\n' +
      '\t\t\t</Params>\n' +
      '\t\t\t<ID>4</ID>\n' +
      '\t\t\t<DisplayName>Text</DisplayName>\n' +
      '\t\t\t<InstanceName>Meu Titulo</InstanceName>\n' +
      '\t\t</Component>\n' +
      '\t\t<MatchName>AE.ADBE Text</MatchName>\n' +
      '\t</VideoFilterComponent>\n' +
      '\t<ArbVideoComponentParam ObjectID="201" ClassID="313e54d4-6903-49ad-b0bf-8262cdd10f4e" Version="3">\n' +
      '\t\t<Name>Source Text</Name>\n' +
      '\t\t<StartKeyframeValue Encoding="base64">UG9wcGlucy1Cb2xkAE1ldSBUaXR1bG8=</StartKeyframeValue>\n' +
      '\t</ArbVideoComponentParam>\n'
    : '\t<VideoFilterComponent ObjectID="200" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">\n' +
      '\t\t<Component Version="7">\n' +
      '\t\t\t<ID>4</ID>\n' +
      '\t\t\t<DisplayName>Gaussian Blur</DisplayName>\n' +
      '\t\t</Component>\n' +
      '\t\t<MatchName>AE.ADBE Gaussian Blur 2</MatchName>\n' +
      '\t</VideoFilterComponent>\n';
  var mediaBlock = isGraphic
    ? '\t<Media ObjectUID="med-gfx-1" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="30">\n' +
      '\t\t<ImplementationID>42008e7a-de6f-4270-96de-7e287abb9b4b</ImplementationID>\n' +
      '\t\t<Title>Graphic</Title>\n' +
      '\t</Media>\n'
    : '\t<Media ObjectUID="med-gfx-1" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="30">\n' +
      '\t\t<FilePath>C:\\Secret\\video.mp4</FilePath>\n' +
      '\t\t<Title>video.mp4</Title>\n' +
      '\t</Media>\n';

  return '<?xml version="1.0" encoding="UTF-8" ?>\n' +
    '<PremiereData Version="3">\n' +
    '\t<Project ObjectRef="1"/>\n' +
    '\t<Project ObjectID="1" ClassID="62ad66dd-0dcd-42da-a660-6d8fbde94876" Version="45">\n' +
    '\t\t<Node Version="1">\n' +
    '\t\t\t<Properties Version="1">\n' +
    '\t\t\t\t<ProjectViewState.List ObjectID="2" ClassID="aab0946f" Version="3">\n' +
    '\t\t\t\t\t<Column Index="0" ObjectRef="111"/>\n' +
    '\t\t\t\t</ProjectViewState.List>\n' +
    '\t\t\t\t<project.settings.lastknowngoodprojectpath>C:\\Users\\Personal\\proj.prproj</project.settings.lastknowngoodprojectpath>\n' +
    '\t\t\t\t<project.settings.lastknownparentdirectorypathaboveprojectpath>C:\\Users\\Personal</project.settings.lastknownparentdirectorypathaboveprojectpath>\n' +
    '\t\t\t</Properties>\n' +
    '\t\t</Node>\n' +
    '\t\t<RootProjectItem ObjectURef="root-uid"/>\n' +
    '\t</Project>\n' +
    '\t<RootProjectItem ObjectUID="root-uid" ClassID="1c307a89" Version="1">\n' +
    '\t\t<ProjectItemContainer Version="1">\n' +
    '\t\t\t<Items Version="1">\n' +
    '\t\t\t\t<Item Index="0" ObjectURef="bin-unused"/>\n' +
    '\t\t\t\t<Item Index="1" ObjectURef="cpi-seq-1"/>\n' +
    '\t\t\t</Items>\n' +
    '\t\t</ProjectItemContainer>\n' +
    '\t</RootProjectItem>\n' +
    '\t<BinProjectItem ObjectUID="bin-unused" ClassID="bin" Version="1">\n' +
    '\t\t<ProjectItem Version="1"><Name>BRUTOS_SECRET</Name></ProjectItem>\n' +
    '\t</BinProjectItem>\n' +
    '\t<ClipProjectItem ObjectUID="cpi-seq-1" ClassID="cpi" Version="1">\n' +
    '\t\t<ProjectItem Version="1"><Name>TIMELINE</Name></ProjectItem>\n' +
    '\t\t<MasterClip ObjectURef="mc-seq-1"/>\n' +
    '\t</ClipProjectItem>\n' +
    '\t<MasterClip ObjectUID="mc-seq-1" ClassID="mc" Version="12">\n' +
    '\t\t<Clips Version="1">\n' +
    '\t\t\t<Clip Index="0" ObjectRef="43"/>\n' +
    '\t\t\t<Clip Index="1" ObjectRef="44"/>\n' +
    '\t\t</Clips>\n' +
    '\t\t<Markers ObjectRef="900"/>\n' +
    '\t\t<Name>TIMELINE</Name>\n' +
    '\t</MasterClip>\n' +
    '\t<Markers ObjectID="900" ClassID="mk" Version="1"/>\n' +
    '\t<VideoClip ObjectID="43" ClassID="vc" Version="11">\n' +
    '\t\t<Clip Version="18"><Source ObjectRef="61"/><InPoint>0</InPoint><OutPoint>9999999</OutPoint></Clip>\n' +
    '\t</VideoClip>\n' +
    '\t<AudioClip ObjectID="44" ClassID="ac" Version="8">\n' +
    '\t\t<Clip Version="18"><Source ObjectRef="62"/></Clip>\n' +
    '\t</AudioClip>\n' +
    '\t<VideoSequenceSource ObjectID="61" ClassID="vss" Version="3">\n' +
    '\t\t<SequenceSource Version="4"><Sequence ObjectURef="seq-orig"/></SequenceSource>\n' +
    '\t\t<OriginalDuration>999999999999</OriginalDuration>\n' +
    '\t</VideoSequenceSource>\n' +
    '\t<AudioSequenceSource ObjectID="62" ClassID="ass" Version="7">\n' +
    '\t\t<SequenceSource Version="4"><Sequence ObjectURef="seq-orig"/></SequenceSource>\n' +
    '\t\t<OriginalDuration>999999999999</OriginalDuration>\n' +
    '\t</AudioSequenceSource>\n' +
    '\t<Sequence ObjectUID="seq-orig" ClassID="seq" Version="12">\n' +
    '\t\t<Node Version="1">\n' +
    '\t\t\t<Properties Version="1">\n' +
    '\t\t\t\t<MZ.EditLine>581031964800000</MZ.EditLine>\n' +
    '\t\t\t\t<TL.SQHeaderWidth>204</TL.SQHeaderWidth>\n' +
    '\t\t\t</Properties>\n' +
    '\t\t</Node>\n' +
    '\t\t<PersistentGroupContainer Version="1">\n' +
    '\t\t\t<LinkContainer Version="1"><Link Index="0" ObjectRef="111"/></LinkContainer>\n' +
    '\t\t</PersistentGroupContainer>\n' +
    '\t\t<TrackGroups Version="1">\n' +
    '\t\t\t<TrackGroup Version="1" Index="0"><First>228cda18</First><Second ObjectRef="95"/></TrackGroup>\n' +
    '\t\t\t<TrackGroup Version="1" Index="1"><First>80b8e3d5</First><Second ObjectRef="96"/></TrackGroup>\n' +
    '\t\t</TrackGroups>\n' +
    '\t\t<Name>TIMELINE</Name>\n' +
    '\t</Sequence>\n' +
    '\t<VideoTrackGroup ObjectID="95" ClassID="vtg" Version="13">\n' +
    '\t\t<TrackGroup Version="1">\n' +
    '\t\t\t<Tracks Version="1">\n' +
    '\t\t\t\t<Track Index="0" ObjectURef="vt-0"/>\n' +
    '\t\t\t\t<Track Index="1" ObjectURef="vt-1"/>\n' +
    '\t\t\t</Tracks>\n' +
    '\t\t\t<FrameRate>4233600000</FrameRate>\n' +
    '\t\t\t<NextTrackID>5</NextTrackID>\n' +
    '\t\t</TrackGroup>\n' +
    '\t\t<FrameRect>0,0,1920,1080</FrameRect>\n' +
    '\t</VideoTrackGroup>\n' +
    '\t<AudioTrackGroup ObjectID="96" ClassID="atg" Version="6">\n' +
    '\t\t<TrackGroup Version="1">\n' +
    '\t\t\t<Tracks Version="1">\n' +
    '\t\t\t\t<Track Index="0" ObjectURef="at-0"/>\n' +
    '\t\t\t\t<Track Index="1" ObjectURef="at-1"/>\n' +
    '\t\t\t</Tracks>\n' +
    '\t\t\t<FrameRate>5292000</FrameRate>\n' +
    '\t\t\t<NextTrackID>5</NextTrackID>\n' +
    '\t\t</TrackGroup>\n' +
    '\t\t<MasterTrack ObjectRef="105"/>\n' +
    '\t</AudioTrackGroup>\n' +
    '\t<AudioMixTrack ObjectID="105" ClassID="amt" Version="4">\n' +
    '\t\t<Inlet ObjectRef="131"/>\n' +
    '\t</AudioMixTrack>\n' +
    '\t<AudioTrackInlet ObjectID="131" ClassID="ati" Version="4">\n' +
    '\t\t<Sources Version="1">\n' +
    '\t\t\t<Source Index="0" ObjectURef="at-0"/>\n' +
    '\t\t\t<Source Index="1" ObjectURef="at-1"/>\n' +
    '\t\t</Sources>\n' +
    '\t</AudioTrackInlet>\n' +
    '\t<VideoClipTrack ObjectUID="vt-0" ClassID="vct" Version="1">\n' +
    '\t\t<ClipTrack Version="2">\n' +
    '\t\t\t<Track Version="4"><Index>0</Index><ID>2</ID></Track>\n' +
    '\t\t\t<ClipItems Version="3">\n' +
    '\t\t\t\t<TrackItems Version="1"><TrackItem Index="0" ObjectRef="101"/></TrackItems>\n' +
    '\t\t\t</ClipItems>\n' +
    '\t\t\t<TransitionItems Version="3"></TransitionItems>\n' +
    '\t\t</ClipTrack>\n' +
    '\t</VideoClipTrack>\n' +
    '\t<VideoClipTrack ObjectUID="vt-1" ClassID="vct" Version="1">\n' +
    '\t\t<ClipTrack Version="2">\n' +
    '\t\t\t<Track Version="4"><Index>1</Index><ID>3</ID></Track>\n' +
    '\t\t\t<ClipItems Version="3">\n' +
    '\t\t\t\t<TrackItems Version="1"><TrackItem Index="0" ObjectRef="106"/></TrackItems>\n' +
    '\t\t\t</ClipItems>\n' +
    '\t\t\t<TransitionItems Version="3"></TransitionItems>\n' +
    '\t\t</ClipTrack>\n' +
    '\t</VideoClipTrack>\n' +
    '\t<AudioClipTrack ObjectUID="at-0" ClassID="act" Version="7">\n' +
    '\t\t<ClipTrack Version="2">\n' +
    '\t\t\t<Track Version="4"><Index>0</Index><ID>2</ID></Track>\n' +
    '\t\t\t<ClipItems Version="3"><TrackItems Version="1"><TrackItem Index="0" ObjectRef="111"/></TrackItems></ClipItems>\n' +
    '\t\t\t<TransitionItems Version="3"></TransitionItems>\n' +
    '\t\t</ClipTrack>\n' +
    '\t</AudioClipTrack>\n' +
    '\t<AudioClipTrack ObjectUID="at-1" ClassID="act" Version="7">\n' +
    '\t\t<ClipTrack Version="2">\n' +
    '\t\t\t<Track Version="4"><Index>1</Index><ID>3</ID></Track>\n' +
    '\t\t\t<ClipItems Version="3"><TrackItems Version="1"><TrackItem Index="0" ObjectRef="111"/></TrackItems></ClipItems>\n' +
    '\t\t\t<TransitionItems Version="3"></TransitionItems>\n' +
    '\t\t</ClipTrack>\n' +
    '\t</AudioClipTrack>\n' +
    '\t<VideoClipTrackItem ObjectID="101" ClassID="vti" Version="8">\n' +
    '\t\t<ClipTrackItem Version="8"><TrackItem Version="4"><Start>0</Start><End>999999</End></TrackItem></ClipTrackItem>\n' +
    '\t</VideoClipTrackItem>\n' +
    '\t<VideoClipTrackItem ObjectID="106" ClassID="vti" Version="8">\n' +
    '\t\t<ClipTrackItem Version="8">\n' +
    '\t\t\t<ComponentOwner Version="1"><Components ObjectRef="132"/></ComponentOwner>\n' +
    '\t\t\t<TrackItem Version="4">\n' +
    '\t\t\t\t<Start>' + startTicks + '</Start>\n' +
    '\t\t\t\t<End>' + endTicks + '</End>\n' +
    '\t\t\t</TrackItem>\n' +
    '\t\t\t<SubClip ObjectRef="133"/>\n' +
    '\t\t</ClipTrackItem>\n' +
    '\t</VideoClipTrackItem>\n' +
    '\t<AudioClipTrackItem ObjectID="111" ClassID="ati2" Version="8">\n' +
    '\t\t<ClipTrackItem Version="8"><Name>leberch-music.mp3</Name></ClipTrackItem>\n' +
    '\t</AudioClipTrackItem>\n' +
    '\t<VideoComponentChain ObjectID="132" ClassID="vcc" Version="3">\n' +
    '\t\t<ComponentChain Version="3"><Components Version="1"><Component Index="0" ObjectRef="200"/></Components></ComponentChain>\n' +
    '\t</VideoComponentChain>\n' +
    compBlock +
    '\t<SubClip ObjectID="133" ClassID="sc" Version="6">\n' +
    '\t\t<Clip ObjectRef="134"/>\n' +
    '\t\t<Name>Graphic</Name>\n' +
    '\t</SubClip>\n' +
    '\t<VideoClip ObjectID="134" ClassID="vc" Version="11">\n' +
    '\t\t<Clip Version="18"><Source ObjectRef="135"/></Clip>\n' +
    '\t</VideoClip>\n' +
    '\t<VideoMediaSource ObjectID="135" ClassID="vms" Version="2">\n' +
    '\t\t<MediaSource Version="4"><Media ObjectURef="med-gfx-1"/></MediaSource>\n' +
    '\t</VideoMediaSource>\n' +
    mediaBlock +
    '</PremiereData>\n';
}

function readZipEntriesForTest(buf) {
  var zlib = require("zlib");
  var out = {};
  var off = 0;
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    var method = buf.readUInt16LE(off + 8);
    var cSize = buf.readUInt32LE(off + 18);
    var nLen = buf.readUInt16LE(off + 26);
    var eLen = buf.readUInt16LE(off + 28);
    var name = buf.slice(off + 30, off + 30 + nLen).toString("utf8");
    var dataStart = off + 30 + nLen + eLen;
    var raw = buf.slice(dataStart, dataStart + cSize);
    out[name] = method === 8 ? zlib.inflateRawSync(raw) : raw;
    off = dataStart + cSize;
  }
  return out;
}

test("mogrt-writer: isolates Graphic from multi-track prproj, strips privacy/collisions/audio, handles BigInt >45min, sanitizes & avoids overwrite", function () {
  var zlib = require("zlib");
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-mogrt-w-"));
  try {
    assert.equal(core.sanitizeMogrtFileBase("CON"), "Augustinus_Layer");
    assert.equal(core.sanitizeMogrtFileBase("-../../../evil<>name"), "evil name");
    var p1 = core.resolveUniqueFilePath(tmp, "Titulo", ".mogrt");
    assert.equal(path.basename(p1), "Titulo.mogrt");
    fs.writeFileSync(p1, "x", "utf8");
    var p2 = core.resolveUniqueFilePath(tmp, "Titulo", ".mogrt");
    assert.equal(path.basename(p2), "Titulo (2).mogrt");

    var rawGz = zlib.gzipSync(Buffer.from(makeSyntheticPrprojXml({ isGraphic: true }), "utf8"));
    var built = core.buildMogrtFromPrproj(rawGz, {
      name: "Legenda Hero",
      sequenceId: "seq-orig",
      trackIndex: 1,
      startTicks: "700000000000000",
      endTicks: "700262483200000",
      clipName: "Graphic"
    });

    var outer = readZipEntriesForTest(built.mogrtBuffer);
    assert.ok(outer["definition.json"]);
    assert.ok(outer["project.prgraphic"]);
    assert.ok(outer["thumb.png"]);

    // Verify valid PNG magic + IHDR + IEND
    var png = outer["thumb.png"];
    assert.equal(png.slice(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.ok(png.includes(Buffer.from("IHDR")));
    assert.ok(png.includes(Buffer.from("IEND")));

    // Verify definition.json matches native Premiere schema
    var def = JSON.parse(outer["definition.json"].toString("utf8"));
    assert.equal(def.authorApp, "ppro");
    assert.equal(def.apiVersion, "2.2");
    assert.equal(def.sourceInfoLocalized.en_US.id, "seq-orig");
    assert.equal(def.clientControls.length, 1);
    assert.equal(def.clientControls[0].value.strDB[0].str, "Meu Titulo");

    // Verify inner project.prgraphic -> gzipped .prproj is completely clean
    var inner = readZipEntriesForTest(outer["project.prgraphic"]);
    var innerKeys = Object.keys(inner);
    assert.equal(innerKeys.length, 1);
    assert.ok(innerKeys[0].endsWith(".prproj"));
    var outXml = zlib.gunzipSync(inner[innerKeys[0]]).toString("utf8");
    assert.equal((outXml.match(/<VideoClipTrackItem\b/g) || []).length, 1);
    assert.equal((outXml.match(/<AudioClipTrackItem\b/g) || []).length, 0);
    assert.equal((outXml.match(/<BinProjectItem\b/g) || []).length, 0);
    assert.equal(outXml.includes("lastknowngoodprojectpath"), false);
    assert.equal(outXml.includes("Personal"), false);
    assert.equal(outXml.includes("BRUTOS_SECRET"), false);
    assert.equal(outXml.includes("leberch-music"), false);
    assert.equal(outXml.includes("<Start>"), false);
    assert.ok(outXml.includes("<End>262483200000</End>"));

    // Non-Graphic clip must be cleanly rejected for mogrt_auto
    var nonGfxGz = zlib.gzipSync(Buffer.from(makeSyntheticPrprojXml({ isGraphic: false }), "utf8"));
    assert.throws(function () {
      core.buildMogrtFromPrproj(nonGfxGz, {
        name: "Video Normal",
        sequenceId: "seq-orig",
        trackIndex: 1,
        startTicks: "700000000000000",
        endTicks: "700262483200000"
      });
    }, /Texto\/Graphic/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================
// p4: PPRO.jsx captureLayerTemplate (100% READ-ONLY — NO seq.clone(), NO remove()!), runMacro prproj & mogrt, undoLastApply
// ============================================================
test("p4 PPRO.jsx: captureLayerTemplate is strictly read-only (no seq.clone or clip.remove) and runMacro supports prproj/mogrt + undo", function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-ppro-lt-"));
  try {
    var outPrproj = path.join(tmp, "tpl-1.prproj");
    var mogrtPath = path.join(tmp, "title.mogrt");
    fs.writeFileSync(mogrtPath, "fake-mogrt", "utf8");

    var exportedPaths = [];
    var cloneCalls = 0;
    var deleteSeqCalls = 0;
    var removeCalls = 0;

    function makeClip(name, startSec, endSec, mediaType, nodeId, ownerTrack, comps) {
      return {
        name: name,
        nodeId: nodeId,
        mediaType: mediaType || "video",
        start: { seconds: startSec, ticks: String(Math.round(startSec * 254016000000)) },
        end: { seconds: endSec, ticks: String(Math.round(endSec * 254016000000)) },
        inPoint: { seconds: 0 },
        outPoint: { seconds: endSec - startSec },
        components: makeColl(comps || []),
        removed: false,
        remove: function () {
          removeCalls++;
          this.removed = true;
          if (ownerTrack && ownerTrack.clips) {
            var idx = ownerTrack.clips.indexOf(this);
            if (idx !== -1) ownerTrack.clips.splice(idx, 1);
          }
        }
      };
    }

    var textClip = makeClip("Texto Hero", 10, 14, "video", "n-text", null, [{ matchName: "AE.ADBE Text" }]);
    var bgClip = makeClip("BG.mp4", 0, 20, "video", "n-bg");
    var audClip = makeClip("Musica.wav", 0, 20, "audio", "n-aud");

    var origSeq = {
      name: "Principal",
      sequenceID: "seq-orig",
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      timebase: String(Math.round(254016000000 / 30)),
      videoTracks: makeColl([
        { isLocked: function () { return false; }, clips: makeColl([bgClip]), overwriteClip: function (item, t) {
          var s = Number(t.seconds);
          this.clips.push(makeClip(item.name, s, s + 4, "video", "n-new-prproj-" + s, this));
        }},
        { isLocked: function () { return false; }, clips: makeColl([textClip]), overwriteClip: function (item, t) {
          var s = Number(t.seconds);
          this.clips.push(makeClip(item.name, s, s + 4, "video", "n-new-v2-" + s, this));
        }},
        { isLocked: function () { return false; }, clips: makeColl([]), overwriteClip: function (item, t) {
          var s = Number(t.seconds);
          this.clips.push(makeClip(item.name, s, s + 4, "video", "n-new-v3-" + s, this));
        }}
      ]),
      audioTracks: makeColl([{ isLocked: function () { return false; }, clips: makeColl([audClip]) }]),
      getSelection: function () { return [textClip]; },
      getPlayerPosition: function () { return { seconds: 2 }; },
      importMGT: function (p, ticks, vIdx) {
        var s = Number(ticks) / 254016000000;
        var tr = this.videoTracks[vIdx];
        var c = makeClip("MOGRT Placed", s, s + 5, "video", "n-mogrt", tr);
        tr.clips.push(c);
        return c;
      },
      exportAsProject: function (dest) {
        exportedPaths.push(dest);
        fs.writeFileSync(dest, "read-only-prproj-export", "utf8");
        return true;
      },
      clone: function () {
        cloneCalls++;
        throw new Error("seq.clone() MUST NOT be called in captureLayerTemplate!");
      }
    };

    var rootChildren = [];
    var appObj = {
      enableQE: function () {},
      project: {
        activeSequence: origSeq,
        sequences: [origSeq],
        rootItem: {
          children: makeColl(rootChildren),
          createBin: function (name) {
            var b = {
              type: 2,
              name: name,
              children: makeColl([]),
              createBin: function (subName) {
                var sb = { type: 2, name: subName, children: makeColl([]) };
                b.children.push(sb);
                return sb;
              }
            };
            this.children.push(b);
            return b;
          }
        },
        importFiles: function (files, _s, bin) {
          bin.children.push({ type: 1, name: "_AugLayer_tpl1", isSequence: function () { return true; } });
          return true;
        },
        deleteSequence: function () {
          deleteSeqCalls++;
          return true;
        }
      }
    };

    function FakeFile(p) {
      this.fsName = p;
      this.exists = fs.existsSync(p);
      this.parent = { exists: true, create: function () { return true; } };
    }
    var ctx = {
      $: {},
      app: appObj,
      qe: { project: { getActiveSequence: function () { return { numVideoTracks: 3, numAudioTracks: 1, getVideoTrackAt: function () { return { numItems: 0 }; } }; } } },
      File: FakeFile,
      Folder: function (p) { this.fsName = p; this.exists = fs.existsSync(p); this.create = function () { return true; }; },
      ProjectItemType: { CLIP: 1, BIN: 2 },
      Time: function () { this.seconds = 0; this.ticks = "0"; }
    };
    vm.runInNewContext(PPRO_JSX, ctx, { filename: "PPRO.jsx" });

    var capRes = JSON.parse(ctx.$._TTM_AUGUSTINUS.captureLayerTemplate(JSON.stringify({
      templateId: "tpl1",
      templateSeqName: "_AugLayer_tpl1",
      outputPath: outPrproj
    })));
    assert.equal(capRes.ok, true);
    assert.equal(capRes.data.clipName, "Texto Hero");
    assert.equal(capRes.data.sequenceId, "seq-orig");
    assert.equal(capRes.data.trackIndex, 1);
    assert.equal(capRes.data.hasGraphicComponent, true);
    assert.equal(capRes.data.width, 1920);
    assert.equal(capRes.data.height, 1080);
    assert.equal(capRes.data.durationSec, 4);
    assert.equal(exportedPaths[0], outPrproj);
    assert.equal(cloneCalls, 0);
    assert.equal(deleteSeqCalls, 0);
    assert.equal(removeCalls, 0);
    assert.equal(appObj.project.activeSequence, origSeq);

    // Run prproj layer_template macro at playhead (2s) -> goes to free track V3 (index 2)
    var runPrproj = JSON.parse(ctx.$._TTM_AUGUSTINUS.runMacro(JSON.stringify({
      id: "m-lt-1",
      name: "Texto Hero Macro",
      targetMode: "layer_template",
      layerTemplate: {
        kind: "prproj",
        resolvedTemplatePath: outPrproj,
        templateSeqName: "_AugLayer_tpl1",
        durationSec: 4,
        durationMode: "original",
        align: "playhead",
        scope: "single"
      },
      steps: []
    })));
    assert.equal(runPrproj.ok, true);
    assert.equal(runPrproj.data.placedLayerTemplates, 1);
    assert.equal(origSeq.videoTracks[2].clips.length, 1);

    // Undo removes the placed layer cleanly
    var undo1 = JSON.parse(ctx.$._TTM_AUGUSTINUS.undoLastApply());
    assert.equal(undo1.ok, true);
    assert.equal(undo1.data.removedLayers, 1);

    // Run mogrt layer_template macro
    var runMogrt = JSON.parse(ctx.$._TTM_AUGUSTINUS.runMacro(JSON.stringify({
      id: "m-lt-2",
      name: "MOGRT Macro",
      targetMode: "layer_template",
      layerTemplate: {
        kind: "mogrt",
        resolvedMogrtPath: mogrtPath,
        durationSec: 5,
        durationMode: "original",
        align: "playhead",
        scope: "single"
      },
      steps: []
    })));
    assert.equal(runMogrt.ok, true, JSON.stringify(runMogrt));
    assert.equal(runMogrt.data.placedLayerTemplates, 1);
    var undo2 = JSON.parse(ctx.$._TTM_AUGUSTINUS.undoLastApply());
    assert.equal(undo2.ok, true);
    assert.equal(undo2.data.removedLayers, 1);
    assert.equal(origSeq.videoTracks[2].clips.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================
// p1 + p4: real bg/app.js routes (rename, export-premiere, capture+premiere, capture-layer)
// ============================================================
test("p1 + p4 bg/app.js: rename syncs slots/keybinds/macros, export writes .prfpset strictly inside temp sandbox, capture-layer creates macro + slot", async function () {
  var fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-bg-p1p4-"));
  var fakeAppData = path.join(fakeRoot, "appdata");
  var fakeHomeDir = path.join(fakeRoot, "home");
  var fakeMogrtDir = path.join(fakeRoot, "mogrts");
  var fakeMogrtSub = path.join(fakeMogrtDir, "Titulos");
  fs.mkdirSync(fakeAppData, { recursive: true });
  fs.mkdirSync(fakeHomeDir, { recursive: true });
  fs.mkdirSync(fakeMogrtSub, { recursive: true });
  fs.writeFileSync(path.join(fakeMogrtDir, "BaseTitle.mogrt"), "m", "utf8");
  fs.writeFileSync(path.join(fakeMogrtSub, "SubLowerThird.mogrt"), "m", "utf8");
  fs.writeFileSync(path.join(fakeMogrtDir, "ignore.txt"), "x", "utf8");

  var ready = null;
  try {
    ready = await startRealBgServer(function (fn, payload) {
      if (fn === "ping") return { ok: true, data: { hasSequence: true } };
      if (fn === "getCatalog") return { ok: true, data: { videoEffects: ["Tint"], audioEffects: [], videoTransitions: [], audioTransitions: [], totalCount: 1 } };
      if (fn === "getLabelColors") return { ok: true, data: { labels: [], foundCount: 0 } };
      if (fn === "captureLayerTemplate") {
        var zlibMock = require("zlib");
        fs.mkdirSync(path.dirname(payload.outputPath), { recursive: true });
        fs.writeFileSync(payload.outputPath, zlibMock.gzipSync(Buffer.from(makeSyntheticPrprojXml({ isGraphic: true }), "utf8")));
        return {
          ok: true,
          data: {
            path: payload.outputPath,
            sequenceId: "seq-orig",
            trackIndex: 1,
            startTicks: "700000000000000",
            endTicks: "700262483200000",
            clipName: "Texto Titulo",
            durationSec: 3,
            hasGraphicComponent: true,
            templateSeqName: payload.templateSeqName
          }
        };
      }
      return { ok: true, data: {} };
    }, fakeAppData, fakeHomeDir);

    // Capture modular preset directly with saveTarget: "premiere"
    var cap = await httpJson(ready.port, ready.token, "POST", "/api/preset/capture", {
      saveAsName: "Zoom Rapido",
      anchorMode: "anchor_in",
      saveTarget: "premiere",
      components: [{ mediaType: "video", matchName: "AE.ADBE Motion", displayName: "Motion", params: [{ name: "Scale", value: 120, keyframes: [] }] }],
      assignSlot: { bankIndex: 0, slotIndex: 0, code: "ZOOM" }
    });
    assert.equal(cap.status, 200);
    assert.equal(cap.json.ok, true);
    assert.equal(cap.json.slotResult.slotAssigned, true);
    assert.equal(cap.json.premiereExport.ok, true);
    assert.ok(fs.existsSync(cap.json.premiereExport.filePath));
    // Guarantee test NEVER writes outside fakeRoot!
    assert.ok(path.resolve(cap.json.premiereExport.filePath).toLowerCase().indexOf(path.resolve(fakeRoot).toLowerCase()) === 0);
    var pid = cap.json.preset.id;

    // Bind a keybind and macro referencing the preset
    await httpJson(ready.port, ready.token, "POST", "/api/keybinds", {
      enabled: true,
      items: [{ id: "kb-1", binding: "Mouse4", enabled: true, type: "PRESET", targetId: pid, label: "Zoom Rapido" }]
    });
    await httpJson(ready.port, ready.token, "POST", "/api/macros", {
      items: [{ id: "mc-1", name: "Macro Zoom", targetMode: "clip", steps: [{ type: "applyPreset", presetSource: "custom", targetId: pid, name: "Zoom Rapido", enabled: true }] }]
    });

    // Rename preset and verify sync across slots, keybinds, and macros
    var ren = await httpJson(ready.port, ready.token, "POST", "/api/presets/rename", { type: "PRESET", id: pid, newName: "Zoom Ultra" });
    assert.equal(ren.status, 200);
    assert.equal(ren.json.presets.items[0].name, "Zoom Ultra");
    assert.equal(ren.json.slots.banks[0].slots[0].label, "Zoom Ultra");
    assert.equal(ren.json.keybinds.items[0].label, "Zoom Ultra");
    assert.equal(ren.json.macros.items[0].steps[0].name, "Zoom Ultra");

    // Rename a Premiere preset via alias
    var renP = await httpJson(ready.port, ready.token, "POST", "/api/presets/rename", { type: "PREMIERE_PRESET", id: "ppro-test-1", originalName: "BLUR 20", newName: "Blur Suave" });
    assert.equal(renP.status, 200);
    assert.equal(renP.json.premierePresetAliases["ppro-test-1"], "Blur Suave");

    // Export existing preset manually
    var exp = await httpJson(ready.port, ready.token, "POST", "/api/presets/export-premiere", { id: pid });
    assert.equal(exp.status, 200);
    assert.equal(exp.json.ok, true);
    assert.ok(fs.existsSync(exp.json.filePath));
    assert.ok(path.resolve(exp.json.filePath).toLowerCase().indexOf(path.resolve(fakeRoot).toLowerCase()) === 0);

    // Capture layer template macro (p4) and assign directly to slot #2
    var capLt = await httpJson(ready.port, ready.token, "POST", "/api/macro/capture-layer", {
      name: "Legenda Hero",
      kind: "prproj",
      align: "playhead",
      durationMode: "original",
      assignSlot: { bankIndex: 0, slotIndex: 1, code: "TXTH" }
    });
    assert.equal(capLt.status, 200);
    assert.equal(capLt.json.ok, true);
    assert.equal(capLt.json.macro.targetMode, "layer_template");
    assert.equal(capLt.json.slotResult.slotAssigned, true);

    // p3: mogrt default dir, save custom dir, recursive list & hostile path rejection
    var setDir = await httpJson(ready.port, ready.token, "POST", "/api/mogrt/dir", { dir: fakeMogrtDir });
    assert.equal(setDir.status, 200);
    assert.equal(setDir.json.ok, true);
    assert.equal(setDir.json.items.length, 2);
    assert.ok(setDir.json.items.every(function (it) { return /\.mogrt$/i.test(it.fileName); }));

    // p4 auto-MOGRT: kind="mogrt_auto" creates real editable .mogrt inside fakeMogrtDir and cleans temp raw .prproj
    var capAuto = await httpJson(ready.port, ready.token, "POST", "/api/macro/capture-layer", {
      name: "Legenda Auto MOGRT",
      kind: "mogrt_auto",
      align: "playhead",
      durationMode: "original",
      assignSlot: { bankIndex: 0, slotIndex: 2, code: "MGRT" }
    });
    assert.equal(capAuto.status, 200);
    assert.equal(capAuto.json.ok, true);
    assert.equal(capAuto.json.macro.targetMode, "layer_template");
    assert.equal(capAuto.json.macro.layerTemplate.kind, "mogrt");
    assert.ok(capAuto.json.generatedMogrtPath);
    assert.ok(fs.existsSync(capAuto.json.generatedMogrtPath));
    assert.ok(path.resolve(capAuto.json.generatedMogrtPath).toLowerCase().indexOf(path.resolve(fakeMogrtDir).toLowerCase()) === 0);
    assert.equal(capAuto.json.slotResult.slotAssigned, true);
    assert.equal(capAuto.json.mogrtFiles.length, 3);
    // Ensure zero leftover _tmp-raw-*.prproj files
    var ltDir = path.join(fakeAppData, "TotusTuusMariaeHub", "data", "com.totustuusmariae.augustinus", "layer-templates");
    var leftovers = fs.readdirSync(ltDir).filter(function (f) { return f.indexOf("_tmp-raw-") === 0; });
    assert.equal(leftovers.length, 0);

    var listRes = await httpJson(ready.port, ready.token, "GET", "/api/mogrt/list");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.items.length, 3);

    var badDir = await httpJson(ready.port, ready.token, "POST", "/api/mogrt/dir", { dir: "\\/evil\\share" });
    assert.equal(badDir.status, 400);
    var badList = await httpJson(ready.port, ready.token, "GET", "/api/mogrt/list?dir=" + encodeURIComponent("../secret"));
    assert.equal(badList.status, 400);
  } finally {
    if (ready && typeof ready.close === "function") ready.close();
    fs.rmSync(fakeRoot, { recursive: true, force: true });
  }
});

// ============================================================
// Test isolation guard + rolling backup protection
// ============================================================
test("storage safety: assertSafeTestRoot blocks real AppData inside node --test and writeJson keeps rolling .backups", function () {
  var fakeBase = path.join(os.homedir(), "AppData", "Roaming", "TotusTuusMariaeHub");
  assert.throws(function () {
    storageMod.createStorage({ baseDir: fakeBase, pluginId: "com.totustuusmariae.augustinus" });
  }, /FATAL TEST ISOLATION GUARD/);

  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-bak-"));
  try {
    var st = storageMod.createStorage({ baseDir: tmp, pluginId: "com.totustuusmariae.augustinus" });
    for (var i = 1; i <= 7; i++) {
      st.saveMacros({ items: [{ id: "m-" + i, name: "Macro " + i }] });
    }
    var bakDir = path.join(st.dataDir, ".backups");
    assert.ok(fs.existsSync(bakDir));
    var baks = fs.readdirSync(bakDir).filter(function (n) { return n.indexOf("macros.json.bak-") === 0; });
    assert.equal(baks.length, 5);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================
// p2: panel/app.js right-click "Editar" opens custom drawer for occupied & empty slots
// ============================================================
test("p2 panel/app.js: right-click 'Editar' works on empty & occupied slots and opens custom drawer", async function () {
  var domIds = [
    "conn-badge", "st-bridge", "st-overlay", "st-port", "st-fx", "rec-log",
    "sl-bank-title", "sl-active-num", "sl-total-badge", "sl-grid", "sl-code", "sl-type", "sl-label", "sl-target", "sl-bg-img",
    "sl-picker-list", "sl-picker-count", "sl-picker-search", "sl-prev", "sl-next", "sl-save",
    "sl-ctx-menu", "sl-ctx-edit", "sl-ctx-move", "sl-ctx-clear", "sl-move-popover",
    "sl-manage-toggle", "sl-manage-drawer", "sl-custom-toggle", "sl-custom-drawer",
    "kb-master-enabled", "kb-count", "kb-list", "kb-picker-list", "kb-picker-search", "kb-selected-action", "kb-feedback", "kb-record", "kb-binding-display", "kb-clear-binding", "kb-save",
    "pr-list", "pr-count", "pr-restore-hidden", "pr-search", "pr-browse", "pr-file-path", "pr-import", "pr-name", "pr-anchor", "pr-capture", "pr-save-target", "pr-pending-banner", "pr-pending-text", "pr-open-export-dir",
    "pr-slot-bank", "pr-slot-idx", "pr-slot-code", "pr-modular-box", "pr-modular-list", "pr-mod-title", "pr-capture-layer-macro",
    "mc-list", "mc-saved-count", "mc-steps-list", "mc-step-count", "mc-live-summary", "mc-name", "mc-feedback",
    "cfg-auto-import", "cfg-bin-name", "cfg-auto-create-bin", "cfg-snap-dir", "cfg-browse-snap", "cfg-snap-fmt", "cfg-snap-pattern", "cfg-templates", "cfg-bank-names", "cfg-save", "cfg-keep-on-top", "cfg-smart-undo",
    "th-select", "th-opacity-range", "th-op-label", "th-tracery-range", "th-tr-label", "th-accent", "th-bar-art", "th-ornaments", "th-animations", "th-apply",
    "rec-restart", "rec-show", "rec-reload-fx", "rec-reconnect",
    "p-undo-toast", "p-undo-msg", "p-btn-undo", "p-btn-redo", "mgr-pin-badge"
  ];
  var dom = makeDom(domIds);
  var wvHandlers = [];
  var banks = [{ name: "B1", slots: [
    { code: "TINT", type: "FX", mediaType: "video", targetId: "Tint", label: "Tint", bgImage: "" },
    { code: "SL2", type: "EMPTY", mediaType: "video", targetId: "", label: "Livre 2", bgImage: "" }
  ]}];

  var win = {
    location: { search: "?tab=slots" },
    chrome: {
      webview: {
        addEventListener: function (ev, fn) { if (ev === "message") wvHandlers.push(fn); },
        postMessage: function (msg) {
          if (msg.path === "/api/bootstrap") {
            wvHandlers.forEach(function (fn) {
              fn({ data: { id: msg.id, status: 200, body: {
                ok: true,
                health: { ok: true, port: 5000, overlayStatus: "running", catalogCount: 1 },
                slots: { banks: banks },
                catalog: { videoEffects: ["Tint"], audioEffects: [], videoTransitions: [], audioTransitions: [] },
                premierePresets: [],
                presets: { items: [] },
                macros: { items: [] },
                keybinds: { enabled: true, items: [] },
                config: storageMod.defaultPluginConfig(),
                themes: { ok: true, activeTheme: "christ-is-king", themeOverrides: {}, themes: [{ id: "christ-is-king", name: "Christ is King", source: "builtin", tokens: themeEngine.DEFAULT_TOKENS }] }
              }}});
            });
          }
        }
      }
    },
    TTMThemeEngine: Object.assign({}, themeEngine, { applyThemeToDocument: function () {}, spawnRipple: function () {} }),
    TTMSearch: core,
    addEventListener: function () {},
    innerWidth: 640,
    innerHeight: 720
  };

  vm.runInNewContext(PANEL_JS, { window: win, document: dom.document, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval, URLSearchParams: URLSearchParams, Promise: Promise, console: console });
  await new Promise(function (r) { setTimeout(r, 25); });

  // Right-click EMPTY slot (#2 -> children[1])
  dom.elements["sl-grid"].children[1].dispatch("contextmenu", { clientX: 120, clientY: 80 });
  assert.equal(dom.elements["sl-ctx-menu"].classList.contains("is-open"), true);
  assert.equal(dom.elements["sl-ctx-move"].style.display, "none");
  assert.equal(dom.elements["sl-ctx-clear"].style.display, "none");

  // Click "Editar" -> opens custom drawer and selects slot #2
  dom.elements["sl-ctx-edit"].dispatch("click");
  assert.equal(dom.elements["sl-ctx-menu"].classList.contains("is-open"), false);
  assert.equal(dom.elements["sl-custom-drawer"].classList.contains("is-open"), true);
  assert.equal(dom.elements["sl-custom-toggle"].classList.contains("is-open"), true);
  assert.equal(dom.elements["sl-code"].value, "SL2");
  assert.equal(dom.elements["sl-code"].focused, true);

  // Right-click OCCUPIED slot (#1 -> children[0]) -> Move & Clear visible
  dom.elements["sl-grid"].children[0].dispatch("contextmenu", { clientX: 50, clientY: 80 });
  assert.equal(dom.elements["sl-ctx-move"].style.display, "flex");
  assert.equal(dom.elements["sl-ctx-clear"].style.display, "flex");
});
