"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var IGNORE_DIRS = { ".git": true, ".cache": true, "dist": true, "node_modules": true };
var TEXT_EXT = { ".js": true, ".jsx": true, ".cs": true, ".json": true, ".xml": true, ".html": true, ".css": true, ".md": true, ".ps1": true };

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function walk(dir, out) {
  var entries = fs.readdirSync(dir);
  for (var i = 0; i < entries.length; i++) {
    var name = entries[i];
    if (IGNORE_DIRS[name]) continue;
    var full = path.join(dir, name);
    var stat = fs.statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (stat.isFile()) {
      out.push(full);
    }
  }
}

var files = [];
walk(ROOT, files);

var failures = [];
var username = "";
try { username = os.userInfo().username || ""; } catch (_e) {}
var userPathRe = username
  ? new RegExp("[A-Za-z]:\\\\Users\\\\" + escapeRegex(username) + "(?:\\\\|$)", "i")
  : null;

var secretRes = [
  /ghp_[A-Za-z0-9_]{12,}/,
  /sk-[A-Za-z0-9_-]{12,}/,
  /AIza[0-9A-Za-z_-]{12,}/,
  /AKIA[0-9A-Z]{12,}/,
  /hf_[A-Za-z0-9]{12,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/
];

var jsCount = 0;
var jsxCount = 0;

for (var i = 0; i < files.length; i++) {
  var f = files[i];
  var rel = path.relative(ROOT, f);
  var ext = path.extname(f).toLowerCase();

  // Skip this audit file itself for pattern literal matches
  var isAuditSelf = rel.replace(/\\/g, "/") === "tests/syntax-and-privacy-audit.js";

  if (ext === ".js") {
    jsCount++;
    var chk = cp.spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
    if (chk.status !== 0) {
      failures.push("JS syntax error in " + rel + ": " + (chk.stderr || chk.stdout));
    }
  }

  if (TEXT_EXT[ext]) {
    var buf = fs.readFileSync(f);
    if (buf.indexOf(0x00) !== -1) {
      failures.push("Literal NUL byte found in " + rel);
    }
    var txt = buf.toString("utf8");

    if (!isAuditSelf && rel.indexOf("tests" + path.sep) !== 0) {
      if (userPathRe && userPathRe.test(txt)) {
        failures.push("Personal user path found in " + rel);
      }
      for (var s = 0; s < secretRes.length; s++) {
        if (secretRes[s].test(txt)) {
          failures.push("Secret pattern matched in " + rel + " (" + secretRes[s] + ")");
        }
      }
    }

    if (ext === ".jsx") {
      jsxCount++;
      // ES3 strict checks on ExtendScript host files
      if (/(^|[^\w$.])(let|const)\s+[A-Za-z_$]/m.test(txt)) {
        failures.push("ES6 let/const found in ES3 JSX file: " + rel);
      }
      if (/=>/.test(txt)) {
        failures.push("Arrow function found in ES3 JSX file: " + rel);
      }
      if (/`/.test(txt)) {
        failures.push("Template literal backtick found in ES3 JSX file: " + rel);
      }
    }
  }
}

// CEP 12 regression checks (manifest AutoVisible + no bare relative require or missing window.CSEvent)
var manifestXmlPath = path.join(ROOT, "plugins", "augustinus", "CSXS", "manifest.xml");
if (fs.existsSync(manifestXmlPath)) {
  var mXml = fs.readFileSync(manifestXmlPath, "utf8");
  var bgBlock = mXml.match(/<Extension Id="com\.totustuusmariae\.augustinus\.bg">[\s\S]*?<\/Extension>/);
  var panelBlock = mXml.match(/<Extension Id="com\.totustuusmariae\.augustinus\.panel">[\s\S]*?<\/Extension>/);
  if (!bgBlock || bgBlock[0].indexOf("<AutoVisible>false</AutoVisible>") === -1) {
    failures.push("CEP regression: .bg extension must keep <AutoVisible>false</AutoVisible>");
  }
  if (!panelBlock || panelBlock[0].indexOf("<AutoVisible>true</AutoVisible>") === -1) {
    failures.push("CEP regression: .panel extension must use <AutoVisible>true</AutoVisible> in CEP 12");
  }
}

["plugins/augustinus/client/bg/app.js", "plugins/augustinus/client/panel/app.js"].forEach(function (relPath) {
  var fullP = path.join(ROOT, relPath);
  if (!fs.existsSync(fullP)) return;
  var content = fs.readFileSync(fullP, "utf8");
  if (/new\s+window\.CSEvent\s*\(/.test(content)) {
    failures.push("CEP regression: " + relPath + " uses undefined window.CSEvent (use plain CEP event object)");
  }
  if (/require\s*\(\s*["']\.\.\//.test(content)) {
    failures.push("CEP regression: " + relPath + " uses bare relative require('../...') instead of getExtensionRoot()");
  }
});

// QE list & snapshot double-extension regression checks in PPRO.jsx
var pproJsxPath = path.join(ROOT, "plugins", "augustinus", "host", "PPRO.jsx");
if (fs.existsSync(pproJsxPath)) {
  var pproTxt = fs.readFileSync(pproJsxPath, "utf8");
  if (pproTxt.indexOf("typeof qeList.length === \"number\"") === -1) {
    failures.push("QE regression: PPRO.jsx listToArray must check qeList.length before numItems");
  }
  if (pproTxt.indexOf("exportFramePNG(qeSeq.CTI.timecode, basePath)") === -1) {
    failures.push("Snapshot regression: PPRO.jsx must pass extensionless basePath to exportFramePNG to avoid .png.png");
  }
  if (pproTxt.indexOf("findDomClipTrackIndex") === -1) {
    failures.push("QE regression: PPRO.jsx must match stacked clips using findDomClipTrackIndex before scanning all tracks");
  }
  if (pproTxt.indexOf("formatFramesTimecode") === -1) {
    failures.push("Transition regression: PPRO.jsx must convert durationFrames >= fps using formatFramesTimecode");
  }
  if (pproTxt.indexOf("isIntrinsicComponent") === -1) {
    failures.push("Preset regression: PPRO.jsx must use isIntrinsicComponent helper");
  }
  if (pproTxt.indexOf("findOrCreateFreeVideoTrack") === -1 || pproTxt.indexOf("isAdjustmentLayerProjectItem") === -1) {
    failures.push("Macro regression: PPRO.jsx must implement smart non-destructive Adjustment Layer helpers");
  }
  if (pproTxt.indexOf("t.ticks = ticksStr") === -1) {
    failures.push("Time precision regression: PPRO.jsx makeTime must assign ticks string before seconds fallback");
  }
  if (pproTxt.indexOf("parseTimecodeToSeconds") === -1 || pproTxt.indexOf("isLastWrite") === -1) {
    failures.push("Macro perf/timecode regression: PPRO.jsx must keep parseTimecodeToSeconds and batched updateUI (isLastWrite)");
  }
  if (pproTxt.indexOf("getLabelColors: getLabelColors") === -1) {
    failures.push("Label colors regression: PPRO.jsx must export getLabelColors");
  }
}

var baseCssPath = path.join(ROOT, "packages", "theme-engine", "base.css");
if (fs.existsSync(baseCssPath)) {
  var baseCssTxt = fs.readFileSync(baseCssPath, "utf8");
  if (/backdrop-filter/i.test(baseCssTxt)) {
    failures.push("GPU perf regression: base.css must not use backdrop-filter inside Premiere Pro");
  }
}

var overlayJsPath = path.join(ROOT, "plugins", "augustinus", "client", "overlay", "app.js");
if (fs.existsSync(overlayJsPath)) {
  var overlayTxt = fs.readFileSync(overlayJsPath, "utf8");
  if (overlayTxt.indexOf("state.dataLoaded") === -1) {
    failures.push("Overlay perf regression: overlay/app.js must skip loadAll() on 'shown' once dataLoaded");
  }
  if (/btn-settings[\s\S]{0,160}tab\s*:\s*["']settings["']/.test(overlayTxt) || overlayTxt.indexOf("openManager\", { tab: \"slots\" }") === -1) {
    failures.push("Default tab regression: overlay/app.js #btn-settings must open tab 'slots'");
  }
}

var overlayCsPath = path.join(ROOT, "packages", "overlay-host", "src", "OverlayHost.cs");
if (fs.existsSync(overlayCsPath)) {
  var overlayCsTxt = fs.readFileSync(overlayCsPath, "utf8");
  if (overlayCsTxt.indexOf('_pendingTab = "slots"') === -1 || overlayCsTxt.indexOf(': "slots";') === -1) {
    failures.push("Default tab regression: OverlayHost.cs must default _pendingTab/tab to 'slots'");
  }
}

var labelColorsPath = path.join(ROOT, "packages", "core-bridge", "label-colors.js");
if (!fs.existsSync(labelColorsPath)) {
  failures.push("Label colors regression: packages/core-bridge/label-colors.js is missing");
} else {
  var lcTxt = fs.readFileSync(labelColorsPath, "utf8");
  if (/new\s+RegExp\([^)]*LabelNames|LabelColors[^)]*\[\\s\\S\]/.test(lcTxt)) {
    failures.push("Label colors security regression: label-colors.js must parse XML linearly without backtracking regex");
  }
}

var panelHtmlPath = path.join(ROOT, "plugins", "augustinus", "client", "panel", "index.html");
if (fs.existsSync(panelHtmlPath)) {
  var panelHtmlTxt = fs.readFileSync(panelHtmlPath, "utf8");
  var tabMacrosBlock = panelHtmlTxt.match(/<section id="tab-macros"[\s\S]*?<\/section>/);
  if (!tabMacrosBlock || /\p{Extended_Pictographic}/u.test(tabMacrosBlock[0])) {
    failures.push("Macro UI regression: #tab-macros must exist and contain zero emojis");
  }
}

var panelJsPath = path.join(ROOT, "plugins", "augustinus", "client", "panel", "app.js");
if (fs.existsSync(panelJsPath)) {
  var panelTxt = fs.readFileSync(panelJsPath, "utf8");
  if (panelTxt.indexOf("parseNumericToken") === -1) {
    failures.push("Theme regression: panel/app.js must use parseNumericToken so 0% opacity does not reset to 22%");
  }
  if (panelTxt.indexOf("syncCatalogAndPickers") === -1 || panelTxt.indexOf("parseHmsToSeconds") === -1) {
    failures.push("Macro UI regression: panel/app.js must keep syncCatalogAndPickers and parseHmsToSeconds");
  }
}

var bgJsPath = path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js");
if (fs.existsSync(bgJsPath)) {
  var bgTxt = fs.readFileSync(bgJsPath, "utf8");
  if (bgTxt.indexOf("ctx.body.targetId") === -1 || bgTxt.indexOf("ctx.body.label") === -1) {
    failures.push("Slot apply regression: bg/app.js must normalize targetId/label for FX and TRANS slots");
  }
  if (/validateOutputPath\s*\(\s*path\.join\s*\(\s*(outputDir|sdir)\b/.test(bgTxt)) {
    failures.push("Path validation regression: bg/app.js must validate raw outputDir/sdir with validateCommonPath BEFORE path.join");
  }
  if (bgTxt.indexOf('"GET /api/labels"') === -1) {
    failures.push("Label colors regression: bg/app.js must expose GET /api/labels");
  }
}

var secJsPath = path.join(ROOT, "packages", "core-bridge", "security.js");
if (fs.existsSync(secJsPath)) {
  var secTxt = fs.readFileSync(secJsPath, "utf8");
  if (secTxt.indexOf("/^[\\\\/]{2}/") === -1) {
    failures.push("UNC regression: security.js must block mixed-slash UNC prefixes (\\/ and /\\)");
  }
}

var storJsPath = path.join(ROOT, "packages", "core-bridge", "storage.js");
if (fs.existsSync(storJsPath)) {
  var storTxt = fs.readFileSync(storJsPath, "utf8");
  if (storTxt.indexOf("function validateHotkey(") === -1 || storTxt.indexOf("stagedWrites") === -1) {
    failures.push("Backup/Hotkey regression: storage.js must validate hotkeys and stage-validate importBackup before writing");
  }
  if (storTxt.indexOf("function validateMacros(") === -1) {
    failures.push("Macro regression: storage.js must validate macros before writing");
  }
}

console.log("[audit] Scanned " + files.length + " files (" + jsCount + " .js checked, " + jsxCount + " .jsx ES3 checked).");
if (failures.length > 0) {
  console.error("[audit] FAILED (" + failures.length + " issue(s)):");
  failures.forEach(function (msg) { console.error("  - " + msg); });
  process.exit(1);
}
console.log("[audit] PASSED — 0 syntax errors, 0 ES3 violations, 0 NUL bytes, 0 personal paths, 0 secrets.");
