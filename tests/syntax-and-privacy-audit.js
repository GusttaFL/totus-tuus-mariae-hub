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
      if (/\[[^\]\n]*(?<!\\)(?:\\\\)+\/[^\]\n]*\]/.test(txt)) {
        failures.push("Unescaped '/' inside regex character class breaks ExtendScript ES3 lexer in " + rel + " (use \\\\\\/ instead of \\\\/)");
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
  if (pproTxt.indexOf("blendModeApplied") === -1 || pproTxt.indexOf("usedPropIndices") === -1) {
    failures.push("Blend Mode regression: PPRO.jsx must deduplicate AE.ADBE Opacity Blend Mode using blendModeApplied and usedPropIndices");
  }
  if (pproTxt.indexOf('sp0.name === "Uniform Scale"') === -1) {
    failures.push("Motion regression: PPRO.jsx must order Uniform Scale before Scale/Scale Width/Scale Height");
  }
  if (pproTxt.indexOf("undoLastApply: undoLastApply") === -1 || pproTxt.indexOf("applyUndoStack") === -1) {
    failures.push("Premiere undo regression: PPRO.jsx must keep applyUndoStack and export undoLastApply");
  }
}

var baseCssPath = path.join(ROOT, "packages", "theme-engine", "base.css");
if (fs.existsSync(baseCssPath)) {
  var baseCssTxt = fs.readFileSync(baseCssPath, "utf8");
  if (/backdrop-filter/i.test(baseCssTxt)) {
    failures.push("GPU perf regression: base.css must not use backdrop-filter inside Premiere Pro");
  }
  if (/transition\s*:[^;]*background-image/i.test(baseCssTxt)) {
    failures.push("Panel perf regression: base.css must not transition background-image across full-screen art");
  }
}

var teJsPath = path.join(ROOT, "packages", "theme-engine", "theme-engine.js");
if (fs.existsSync(teJsPath)) {
  var teTxt = fs.readFileSync(teJsPath, "utf8");
  if (teTxt.indexOf("data-href") === -1) {
    failures.push("Theme perf regression: theme-engine.js must guard link.href assignment with data-href");
  }
}

var overlayJsPath = path.join(ROOT, "plugins", "augustinus", "client", "overlay", "app.js");
if (fs.existsSync(overlayJsPath)) {
  var overlayTxt = fs.readFileSync(overlayJsPath, "utf8");
  if (overlayTxt.indexOf("state.dataLoaded") === -1) {
    failures.push("Overlay perf regression: overlay/app.js must skip loadAll() on 'shown' once dataLoaded");
  }
  if (overlayTxt.indexOf("openManager\", { tab: \"slots\" }") === -1) {
    failures.push("Default tab regression: overlay/app.js #btn-settings must open tab 'slots'");
  }
  if (overlayTxt.indexOf('"wheel"') === -1) {
    failures.push("Slots scroll regression: overlay/app.js must attach wheel listener for slot bar scrolling");
  }
}

var overlayCsPath = path.join(ROOT, "packages", "overlay-host", "src", "OverlayHost.cs");
if (fs.existsSync(overlayCsPath)) {
  var overlayCsTxt = fs.readFileSync(overlayCsPath, "utf8");
  if (overlayCsTxt.indexOf('_pendingTab = "slots"') === -1 || overlayCsTxt.indexOf(': "slots";') === -1) {
    failures.push("Default tab regression: OverlayHost.cs must default _pendingTab/tab to 'slots'");
  }
  if (overlayCsTxt.indexOf("public void Prewarm()") === -1 || overlayCsTxt.indexOf("public void NotifyReload()") === -1) {
    failures.push("Panel perf regression: OverlayHost.cs must include ManagerForm.Prewarm() and NotifyReload()");
  }
  if (overlayCsTxt.indexOf("WH_MOUSE_LL") === -1 || overlayCsTxt.indexOf("startKeybindCapture") === -1 || overlayCsTxt.indexOf("RELOAD_KEYBINDS") === -1) {
    failures.push("Keybinds regression: OverlayHost.cs must include WH_MOUSE_LL, startKeybindCapture, and RELOAD_KEYBINDS");
  }
  if (overlayCsTxt.indexOf("SetWinEventHook") === -1 || overlayCsTxt.indexOf("SWP_NOACTIVATE") === -1 || overlayCsTxt.indexOf("ARM_UNDO") === -1 || overlayCsTxt.indexOf("DISARM_UNDO") === -1 || overlayCsTxt.indexOf("RELOAD_CONFIG") === -1 || overlayCsTxt.indexOf("HTBOTTOM") === -1) {
    failures.push("Always-on-top/Undo regression: OverlayHost.cs must keep SetWinEventHook, SWP_NOACTIVATE, ARM_UNDO, DISARM_UNDO, RELOAD_CONFIG, and HTBOTTOM");
  }
  if (overlayCsTxt.indexOf("DwmSetWindowAttribute") === -1 || overlayCsTxt.indexOf("DestroyIcon") === -1 || overlayCsTxt.indexOf("setWindowTheme") === -1) {
    failures.push("Window theme/icon regression: OverlayHost.cs must keep DwmSetWindowAttribute, DestroyIcon, and setWindowTheme");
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
  if (panelHtmlTxt.indexOf('id="tab-keybinds"') === -1 || panelHtmlTxt.indexOf("Slots (5×9)") !== -1) {
    failures.push("Slots/Keybinds UI regression: panel/index.html must include #tab-keybinds and rename tab from Slots (5×9) to Slots");
  }
  if (/\p{Extended_Pictographic}/u.test(panelHtmlTxt)) {
    failures.push("UI icon regression: panel/index.html must use unified inline SVG icons with zero emojis");
  }
  if (panelHtmlTxt.indexOf('id="p-undo-toast"') === -1 || panelHtmlTxt.indexOf('id="cfg-keep-on-top"') === -1 || panelHtmlTxt.indexOf('id="cfg-smart-undo"') === -1) {
    failures.push("Clean UI/Undo regression: panel/index.html must include #p-undo-toast, #cfg-keep-on-top, and #cfg-smart-undo");
  }
  if (panelHtmlTxt.indexOf("> .p-acc-head .p-chev") === -1 || panelHtmlTxt.indexOf('id="sl-ctx-menu"') === -1) {
    failures.push("Panel UX regression: panel/index.html must scope accordion chevron selector and include #sl-ctx-menu");
  }
}

var hubServerPath = path.join(ROOT, "hub", "hub-server.js");
if (fs.existsSync(hubServerPath)) {
  var hsTxt = fs.readFileSync(hubServerPath, "utf8");
  if (hsTxt.indexOf("/api/hub/refresh-catalog") === -1 || hsTxt.indexOf("validateCatalogObject") === -1) {
    failures.push("HUB updater regression: hub-server.js must expose /api/hub/refresh-catalog and validateCatalogObject");
  }
}

var overlayHtmlPath = path.join(ROOT, "plugins", "augustinus", "client", "overlay", "index.html");
if (fs.existsSync(overlayHtmlPath)) {
  var overlayHtmlTxt = fs.readFileSync(overlayHtmlPath, "utf8");
  if (/\p{Extended_Pictographic}/u.test(overlayHtmlTxt)) {
    failures.push("UI icon regression: overlay/index.html must use unified inline SVG icons with zero emojis");
  }
  if (overlayHtmlTxt.indexOf('id="btn-undo"') === -1 || overlayHtmlTxt.indexOf('data-resize="s"') === -1) {
    failures.push("Overlay UI regression: overlay/index.html must include #btn-undo and bottom resize handle data-resize='s'");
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
  if (bgTxt.indexOf('"GET /api/bootstrap"') === -1 || bgTxt.indexOf("builtInThemesCache") === -1) {
    failures.push("Panel perf regression: bg/app.js must expose GET /api/bootstrap and builtInThemesCache");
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
  if (storTxt.indexOf("MAX_TOTAL_SLOTS = 100") === -1 || storTxt.indexOf("function validateKeybinds(") === -1) {
    failures.push("Slots/Keybinds regression: storage.js must enforce MAX_TOTAL_SLOTS=100 and export validateKeybinds");
  }
  if (storTxt.indexOf("keepManagerOnTop") === -1 || storTxt.indexOf("smartPremiereUndo") === -1 || storTxt.indexOf("hiddenPremierePresets") === -1) {
    failures.push("Clean UI/Undo regression: storage.js must validate keepManagerOnTop, smartPremiereUndo, and hiddenPremierePresets");
  }
}

// Aquinas (Plugin #2) CEP 12, GPU, emoji & ExtendScript regression checks
var aquinasManifestPath = path.join(ROOT, "plugins", "aquinas", "CSXS", "manifest.xml");
if (fs.existsSync(aquinasManifestPath)) {
  var aqXml = fs.readFileSync(aquinasManifestPath, "utf8");
  var aqBgBlock = aqXml.match(/<Extension Id="com\.totustuusmariae\.aquinas\.bg">[\s\S]*?<\/Extension>/);
  var aqPanelBlock = aqXml.match(/<Extension Id="com\.totustuusmariae\.aquinas\.panel">[\s\S]*?<\/Extension>/);
  if (!aqBgBlock || aqBgBlock[0].indexOf("<AutoVisible>false</AutoVisible>") === -1) {
    failures.push("CEP regression: aquinas.bg must keep <AutoVisible>false</AutoVisible>");
  }
  if (!aqPanelBlock || aqPanelBlock[0].indexOf("<AutoVisible>true</AutoVisible>") === -1) {
    failures.push("CEP regression: aquinas.panel must use <AutoVisible>true</AutoVisible> in CEP 12");
  }
}

["plugins/aquinas/client/bg/app.js", "plugins/aquinas/client/panel/app.js"].forEach(function (relPath) {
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

var aquinasCssPath = path.join(ROOT, "plugins", "aquinas", "client", "panel", "panel.css");
if (fs.existsSync(aquinasCssPath)) {
  var aqCssTxt = fs.readFileSync(aquinasCssPath, "utf8");
  if (/backdrop-filter/i.test(aqCssTxt)) {
    failures.push("GPU perf regression: aquinas/panel.css must not use backdrop-filter inside Premiere Pro");
  }
}

var aquinasHtmlPath = path.join(ROOT, "plugins", "aquinas", "client", "panel", "index.html");
if (fs.existsSync(aquinasHtmlPath)) {
  var aqHtmlTxt = fs.readFileSync(aquinasHtmlPath, "utf8");
  if (/\p{Extended_Pictographic}/u.test(aqHtmlTxt)) {
    failures.push("UI regression: aquinas/panel/index.html must contain zero emojis");
  }
}

var aquinasPanelJsPath = path.join(ROOT, "plugins", "aquinas", "client", "panel", "app.js");
if (fs.existsSync(aquinasPanelJsPath)) {
  var aqPanelTxt = fs.readFileSync(aquinasPanelJsPath, "utf8");
  if (aqPanelTxt.indexOf("parseNumericToken") === -1) {
    failures.push("Theme regression: aquinas/panel/app.js must use parseNumericToken so 0% opacity does not reset");
  }
  if (aqPanelTxt.indexOf("builtInThemesCache") === -1) {
    failures.push("Perf regression: aquinas/panel/app.js must cache parsed theme.json in builtInThemesCache");
  }
  if (aqPanelTxt.indexOf("function stopPreview(") === -1 || aqPanelTxt.indexOf("cancelAnimationFrame") === -1) {
    failures.push("Preview regression: aquinas/panel/app.js must implement stopPreview with cancelAnimationFrame");
  }
  if (aqPanelTxt.indexOf("function performUndo(") === -1 || aqPanelTxt.indexOf("function performRedo(") === -1) {
    failures.push("History regression: aquinas/panel/app.js must implement performUndo and performRedo");
  }
  if (aqPanelTxt.indexOf("clampGraphBounds") === -1 || aqPanelTxt.indexOf("function renderSlotBanks(") === -1) {
    failures.push("Modular UX regression: aquinas/panel/app.js must keep clampGraphBounds and renderSlotBanks");
  }
  if (aqPanelTxt.indexOf('addEventListener("blur"') === -1) {
    failures.push("Preview focus regression: aquinas/panel/app.js must stop preview on window blur");
  }
}

var aquinasCurvePath = path.join(ROOT, "plugins", "aquinas", "client", "shared", "curve-engine.js");
if (fs.existsSync(aquinasCurvePath)) {
  var aqCurveTxt = fs.readFileSync(aquinasCurvePath, "utf8");
  if (aqCurveTxt.indexOf("function detectExternalBakedSpanEnd(") === -1 || aqCurveTxt.indexOf("function mergeContiguousSpansForUnbake(") === -1) {
    failures.push("Unbake regression: aquinas/curve-engine.js must export detectExternalBakedSpanEnd and mergeContiguousSpansForUnbake");
  }
}

var aquinasStorePath = path.join(ROOT, "plugins", "aquinas", "lib", "aquinas-store.js");
if (fs.existsSync(aquinasStorePath)) {
  var aqStoreTxt = fs.readFileSync(aquinasStorePath, "utf8");
  if (aqStoreTxt.indexOf("MAX_TOTAL_SLOTS = 100") === -1 || aqStoreTxt.indexOf("function validateSlotBanks(") === -1) {
    failures.push("Slots regression: aquinas-store.js must enforce MAX_TOTAL_SLOTS = 100 and validateSlotBanks");
  }
  if (aqStoreTxt.indexOf("function assignPresetToAugustinusSlot(") === -1) {
    failures.push("Cross-plugin slot regression: aquinas-store.js must export assignPresetToAugustinusSlot");
  }
}

var augBgPathForSlots = path.join(ROOT, "plugins", "augustinus", "client", "bg", "app.js");
if (fs.existsSync(augBgPathForSlots)) {
  var augBgSlotsTxt = fs.readFileSync(augBgPathForSlots, "utf8");
  if (augBgSlotsTxt.indexOf("com.totustuusmariae.augustinus.slotsUpdated") === -1) {
    failures.push("Cross-plugin sync regression: augustinus/bg/app.js must listen for slotsUpdated");
  }
}

var aquinasJsxPath = path.join(ROOT, "plugins", "aquinas", "host", "PPRO.jsx");
if (fs.existsSync(aquinasJsxPath)) {
  var aqJsxTxt = fs.readFileSync(aquinasJsxPath, "utf8");
  if (aqJsxTxt.indexOf("t.ticks = ticksStr") === -1) {
    failures.push("Time precision regression: aquinas/PPRO.jsx makeTime must assign ticks string before seconds fallback");
  }
  if (aqJsxTxt.indexOf("isLastWrite") === -1) {
    failures.push("Perf regression: aquinas/PPRO.jsx must batch updateUI using isLastWrite");
  }
  if (aqJsxTxt.indexOf("seenBlendMode") === -1) {
    failures.push("Opacity regression: aquinas/PPRO.jsx must skip the 2nd duplicate Blend Mode on AE.ADBE Opacity");
  }
}

// Caecilia (Plugin #3) CEP 12, GPU, emoji, security & ExtendScript regression checks
var caeciliaManifestPath = path.join(ROOT, "plugins", "caecilia", "CSXS", "manifest.xml");
if (fs.existsSync(caeciliaManifestPath)) {
  var ccXml = fs.readFileSync(caeciliaManifestPath, "utf8");
  var ccBgBlock = ccXml.match(/<Extension Id="com\.totustuusmariae\.caecilia\.bg">[\s\S]*?<\/Extension>/);
  var ccPanelBlock = ccXml.match(/<Extension Id="com\.totustuusmariae\.caecilia\.panel">[\s\S]*?<\/Extension>/);
  if (!ccBgBlock || ccBgBlock[0].indexOf("<AutoVisible>false</AutoVisible>") === -1) {
    failures.push("CEP regression: caecilia.bg must keep <AutoVisible>false</AutoVisible>");
  }
  if (!ccPanelBlock || ccPanelBlock[0].indexOf("<AutoVisible>true</AutoVisible>") === -1) {
    failures.push("CEP regression: caecilia.panel must use <AutoVisible>true</AutoVisible> in CEP 12");
  }
}

["plugins/caecilia/client/bg/app.js", "plugins/caecilia/client/panel/app.js"].forEach(function (relPath) {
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

var caeciliaCssPath = path.join(ROOT, "plugins", "caecilia", "client", "panel", "panel.css");
if (fs.existsSync(caeciliaCssPath)) {
  var ccCssTxt = fs.readFileSync(caeciliaCssPath, "utf8");
  if (/backdrop-filter/i.test(ccCssTxt)) {
    failures.push("GPU perf regression: caecilia/panel.css must not use backdrop-filter inside Premiere Pro");
  }
  if (/transition\s*:[^;]*background-image/i.test(ccCssTxt)) {
    failures.push("Panel perf regression: caecilia/panel.css must not transition background-image across full-screen art");
  }
}

var caeciliaHtmlPath = path.join(ROOT, "plugins", "caecilia", "client", "panel", "index.html");
if (fs.existsSync(caeciliaHtmlPath)) {
  var ccHtmlTxt = fs.readFileSync(caeciliaHtmlPath, "utf8");
  if (/\p{Extended_Pictographic}/u.test(ccHtmlTxt)) {
    failures.push("UI regression: caecilia/panel/index.html must contain zero emojis");
  }
}

var caeciliaPanelJsPath = path.join(ROOT, "plugins", "caecilia", "client", "panel", "app.js");
if (fs.existsSync(caeciliaPanelJsPath)) {
  var ccPanelTxt = fs.readFileSync(caeciliaPanelJsPath, "utf8");
  if (ccPanelTxt.indexOf("parseNumericToken") === -1) {
    failures.push("Theme regression: caecilia/panel/app.js must use parseNumericToken so 0% opacity does not reset");
  }
  if (ccPanelTxt.indexOf("cssHref") === -1 || ccPanelTxt.indexOf("themeJsonCache") === -1) {
    failures.push("Theme perf regression: caecilia/panel/app.js must pass cssHref (data-href guard) and cache theme bundles with themeJsonCache");
  }
  if (ccPanelTxt.indexOf("com.totustuusmariae.hub.themeChanged") === -1) {
    failures.push("Theme sync regression: caecilia/panel/app.js must listen/dispatch com.totustuusmariae.hub.themeChanged");
  }
  if (ccPanelTxt.indexOf("validateCommonPath") === -1) {
    failures.push("Path validation regression: caecilia/panel/app.js must validate directory paths with validateCommonPath before path.join");
  }
}

var caeciliaJsxPath = path.join(ROOT, "plugins", "caecilia", "host", "PPRO.jsx");
if (fs.existsSync(caeciliaJsxPath)) {
  var ccJsxTxt = fs.readFileSync(caeciliaJsxPath, "utf8");
  if (ccJsxTxt.indexOf("t.ticks = ticksStr") === -1) {
    failures.push("Time precision regression: caecilia/PPRO.jsx makeTime must assign ticks string before seconds fallback");
  }
  if (ccJsxTxt.indexOf("qeSeq.exportFramePNG(tc, basePath)") === -1) {
    failures.push("Snapshot regression: caecilia/PPRO.jsx must pass extensionless basePath to exportFramePNG");
  }
  if (ccJsxTxt.indexOf("findOrCreateFreeTrack") === -1) {
    failures.push("Timeline safety regression: caecilia/PPRO.jsx must use findOrCreateFreeTrack");
  }
}

var caeciliaSecPath = path.join(ROOT, "plugins", "caecilia", "lib", "source-security.js");
if (fs.existsSync(caeciliaSecPath)) {
  var ccSecTxt = fs.readFileSync(caeciliaSecPath, "utf8");
  if (ccSecTxt.indexOf("isPrivateOrReservedIp") === -1 || ccSecTxt.indexOf("sanitizeSvgContent") === -1) {
    failures.push("Security regression: caecilia/source-security.js must keep isPrivateOrReservedIp and sanitizeSvgContent");
  }
  if (ccSecTxt.indexOf("validateCommonPath") === -1 || ccSecTxt.indexOf("validateLocalFilePath") === -1) {
    failures.push("Path validation regression: caecilia/source-security.js must use validateCommonPath and validateLocalFilePath");
  }
  if (ccSecTxt.indexOf("secureRequestPreview") === -1 || ccSecTxt.indexOf("patchTruncatedWavHeader") === -1) {
    failures.push("Preview perf regression: caecilia/source-security.js must keep secureRequestPreview and patchTruncatedWavHeader");
  }
  if (ccSecTxt.indexOf("incompetech:") === -1) {
    failures.push("Provider regression: caecilia/source-security.js must allowlist incompetech");
  }
}

var caeciliaSentPath = path.join(ROOT, "plugins", "caecilia", "client", "shared", "sentiment-engine.js");
if (fs.existsSync(caeciliaSentPath)) {
  var ccSentTxt = fs.readFileSync(caeciliaSentPath, "utf8");
  if (ccSentTxt.indexOf("DEFAULT_CATEGORY_QUERIES") === -1 || ccSentTxt.indexOf("searchQuery") === -1) {
    failures.push("UX regression: caecilia/sentiment-engine.js must export DEFAULT_CATEGORY_QUERIES and compact searchQuery");
  }
}

var caeciliaAiPath = path.join(ROOT, "plugins", "caecilia", "lib", "ai-advisor.js");
if (fs.existsSync(caeciliaAiPath)) {
  var ccAiTxt = fs.readFileSync(caeciliaAiPath, "utf8");
  if (ccAiTxt.indexOf("validateLocalFilePath") === -1) {
    failures.push("Path validation regression: caecilia/ai-advisor.js must validate framePaths with validateLocalFilePath");
  }
}

// CEP 12 --mixed-context UMD regression check (globals MUST attach even when module.exports exists)
[
  "packages/theme-engine/theme-engine.js",
  "packages/core-bridge/search.js",
  "plugins/aquinas/client/shared/curve-engine.js",
  "plugins/caecilia/client/shared/sentiment-engine.js"
].forEach(function (relPath) {
  var fullP = path.join(ROOT, relPath);
  if (!fs.existsSync(fullP)) return;
  var txt = fs.readFileSync(fullP, "utf8");
  if (/if\s*\(\s*typeof module\s*===\s*"object"\s*&&\s*module\.exports\s*\)\s*\{[\s\S]{0,80}\}\s*else\s*\{\s*root\./.test(txt)) {
    failures.push("CEP mixed-context UMD regression: " + relPath + " uses else { root.X = ... } which breaks window globals under --mixed-context");
  }
});

console.log("[audit] Scanned " + files.length + " files (" + jsCount + " .js checked, " + jsxCount + " .jsx ES3 checked).");
if (failures.length > 0) {
  console.error("[audit] FAILED (" + failures.length + " issue(s)):");
  failures.forEach(function (msg) { console.error("  - " + msg); });
  process.exit(1);
}
console.log("[audit] PASSED — 0 syntax errors, 0 ES3 violations, 0 NUL bytes, 0 personal paths, 0 secrets.");
