"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");

var SAFE_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function sanitizeId(id) {
  if (typeof id !== "string") return null;
  var trimmed = id.trim();
  if (!SAFE_ID_RE.test(trimmed)) return null;
  if (trimmed === "." || trimmed === ".." || trimmed.indexOf("..") !== -1) return null;
  return trimmed;
}

function getDefaultHubRoot() {
  var appData = process.env.APPDATA;
  if (appData && typeof appData === "string" && appData.trim()) {
    return path.join(appData, "TotusTuusMariaeHub");
  }
  return path.join(os.homedir(), ".totus-tuus-mariae-hub");
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function defaultBanks() {
  function emptySlot(i) {
    return {
      code: "SL" + (i + 1),
      type: "EMPTY",
      targetId: "",
      label: "Slot livre " + (i + 1),
      bgImage: ""
    };
  }
  function makeSlots(list) {
    var out = [];
    for (var i = 0; i < 9; i++) {
      out.push(list[i] || emptySlot(i));
    }
    return out;
  }
  return [
    {
      name: "Edição",
      slots: makeSlots([
        { code: "BLR", type: "FX", targetId: "AE.ADBE Gaussian Blur 2", label: "Gaussian Blur", bgImage: "" },
        { code: "DRP", type: "FX", targetId: "AE.ADBE Drop Shadow", label: "Drop Shadow", bgImage: "" },
        { code: "TRN", type: "FX", targetId: "AE.ADBE Geometry2", label: "Transform", bgImage: "" },
        { code: "CRP", type: "FX", targetId: "PR.ADBE Crop", label: "Crop", bgImage: "" },
        { code: "GLW", type: "FX", targetId: "AE.ADBE VR Glow", label: "VR Glow", bgImage: "" },
        { code: "SHP", type: "FX", targetId: "AE.ADBE Unsharp Mask2", label: "Unsharp Mask", bgImage: "" },
        { code: "LUM", type: "FX", targetId: "AE.ADBE Lumetri", label: "Lumetri Color", bgImage: "" },
        { code: "CRS", type: "TRANS", targetId: "Cross Dissolve", label: "Cross Dissolve (8f)", bgImage: "" },
        { code: "ADJ", type: "MACRO", targetId: "macro-adj-blur", label: "Adj + Blur", bgImage: "" }
      ])
    },
    { name: "Cor", slots: makeSlots([]) },
    { name: "Áudio", slots: makeSlots([]) },
    { name: "Movimento", slots: makeSlots([]) },
    { name: "Custom", slots: makeSlots([]) }
  ];
}

function defaultHubConfig() {
  return {
    brand: "Totus Tuus Mariae",
    activeTheme: "christ-is-king",
    themeOverrides: {},
    updatedAt: new Date().toISOString()
  };
}

function defaultPluginConfig() {
  return {
    hotkey: "Ctrl+Space",
    onlyWhenPremiereFocused: true,
    positionMode: "cursor",
    snapshot: {
      autoImport: true,
      binName: "_Snapshots",
      autoCreateBin: true,
      outputDir: path.join(os.homedir(), "Pictures", "TotusTuusMariae_Snapshots"),
      format: "png",
      pattern: "{Sequencia}_{Timecode}"
    },
    templatesPrproj: "",
    defaultKeyframeMode: "anchor_in",
    bakeBezier: false,
    applyToAdjustmentLayer: false,
    transitionDurationFrames: 8
  };
}

function defaultMacros() {
  return [
    {
      id: "macro-adj-blur",
      name: "Camada de Ajuste + Blur",
      description: "Cria camada de ajuste (se disponível) e aplica Gaussian Blur",
      steps: [
        { type: "adjustmentLayer", label: "Usar Camada de Ajuste sobre o clipe", enabled: true },
        { type: "applyEffect", mediaType: "video", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", enabled: true },
        { type: "applyTransition", mediaType: "video", name: "Cross Dissolve", position: "start", durationFrames: 8, enabled: false }
      ]
    }
  ];
}

function createStorage(options) {
  var opts = options || {};
  var hubRoot = opts.baseDir || getDefaultHubRoot();
  var pluginId = sanitizeId(opts.pluginId || "com.totustuusmariae.augustinus");
  if (!pluginId) {
    throw new Error("Invalid pluginId for storage");
  }

  var dataDir = path.join(hubRoot, "data", pluginId);
  var userThemesDir = path.join(hubRoot, "themes");
  var logsDir = path.join(hubRoot, "logs");

  ensureDir(hubRoot);
  ensureDir(dataDir);
  ensureDir(userThemesDir);
  ensureDir(logsDir);

  var lastSerialized = {};

  function resolveFile(scope, fileName) {
    var safeName = sanitizeId(fileName);
    if (!safeName) throw new Error("Invalid storage file name");
    if (scope === "hub") return path.join(hubRoot, safeName);
    return path.join(dataDir, safeName);
  }

  function readJson(scope, fileName, fallbackFactory) {
    var filePath = resolveFile(scope, fileName);
    if (!fs.existsSync(filePath)) {
      var initial = fallbackFactory();
      lastSerialized[filePath] = "";
      return initial;
    }
    try {
      var raw = fs.readFileSync(filePath, "utf8");
      var parsed = JSON.parse(raw);
      lastSerialized[filePath] = raw;
      if (parsed === null || typeof parsed !== "object") {
        throw new Error("Root JSON must be object or array");
      }
      return parsed;
    } catch (_err) {
      // Preserve corrupted file as backup before falling back
      try {
        var backupPath = filePath + ".corrupt-" + Date.now() + ".bak";
        fs.copyFileSync(filePath, backupPath);
      } catch (_backupErr) {
        // ignore backup failure
      }
      var recovered = fallbackFactory();
      writeJson(scope, fileName, recovered, true);
      return recovered;
    }
  }

  function writeJson(scope, fileName, data, force) {
    var filePath = resolveFile(scope, fileName);
    var serialized = JSON.stringify(data, null, 2);
    // Dirty-check: avoid redundant disk writes during polling/no-op updates
    if (!force && lastSerialized[filePath] === serialized && fs.existsSync(filePath)) {
      return { written: false, path: filePath };
    }
    var tmpPath = filePath + ".tmp-" + process.pid + "-" + Date.now();
    fs.writeFileSync(tmpPath, serialized, "utf8");
    fs.renameSync(tmpPath, filePath);
    lastSerialized[filePath] = serialized;
    return { written: true, path: filePath };
  }

  function exportBackup() {
    return {
      schemaVersion: 1,
      brand: "Totus Tuus Mariae",
      pluginId: pluginId,
      exportedAt: new Date().toISOString(),
      hubConfig: readJson("hub", "config.json", defaultHubConfig),
      pluginConfig: readJson("plugin", "config.json", defaultPluginConfig),
      slots: readJson("plugin", "slots.json", function () { return { banks: defaultBanks() }; }),
      presets: readJson("plugin", "presets.json", function () { return { items: [] }; }),
      macros: readJson("plugin", "macros.json", function () { return { items: defaultMacros() }; })
    };
  }

  function importBackup(bundle) {
    if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) {
      throw new Error("Backup inválido: esperado objeto JSON.");
    }
    if (bundle.hubConfig && typeof bundle.hubConfig === "object" && !Array.isArray(bundle.hubConfig)) {
      writeJson("hub", "config.json", bundle.hubConfig, true);
    }
    if (bundle.pluginConfig && typeof bundle.pluginConfig === "object" && !Array.isArray(bundle.pluginConfig)) {
      writeJson("plugin", "config.json", bundle.pluginConfig, true);
    }
    if (bundle.slots && typeof bundle.slots === "object" && Array.isArray(bundle.slots.banks) && bundle.slots.banks.length === 5) {
      writeJson("plugin", "slots.json", bundle.slots, true);
    }
    if (bundle.presets && typeof bundle.presets === "object" && Array.isArray(bundle.presets.items)) {
      writeJson("plugin", "presets.json", bundle.presets, true);
    }
    if (bundle.macros && typeof bundle.macros === "object" && Array.isArray(bundle.macros.items)) {
      writeJson("plugin", "macros.json", bundle.macros, true);
    }
    return exportBackup();
  }

  return {
    hubRoot: hubRoot,
    dataDir: dataDir,
    userThemesDir: userThemesDir,
    logsDir: logsDir,
    getHubConfig: function () {
      var cfg = readJson("hub", "config.json", defaultHubConfig);
      if (cfg && cfg.activeTheme === "ttm-obsidian") {
        cfg.activeTheme = "christ-is-king";
      }
      return cfg;
    },
    saveHubConfig: function (cfg) { return writeJson("hub", "config.json", cfg); },
    getConfig: function () { return readJson("plugin", "config.json", defaultPluginConfig); },
    saveConfig: function (cfg) { return writeJson("plugin", "config.json", cfg); },
    getSlots: function () { return readJson("plugin", "slots.json", function () { return { banks: defaultBanks() }; }); },
    saveSlots: function (slots) { return writeJson("plugin", "slots.json", slots); },
    getPresets: function () { return readJson("plugin", "presets.json", function () { return { items: [] }; }); },
    savePresets: function (presets) { return writeJson("plugin", "presets.json", presets); },
    getMacros: function () { return readJson("plugin", "macros.json", function () { return { items: defaultMacros() }; }); },
    saveMacros: function (macros) { return writeJson("plugin", "macros.json", macros); },
    exportBackup: exportBackup,
    importBackup: importBackup,
    sanitizeId: sanitizeId,
    defaultBanks: defaultBanks,
    defaultPluginConfig: defaultPluginConfig,
    defaultHubConfig: defaultHubConfig
  };
}

module.exports = {
  createStorage: createStorage,
  sanitizeId: sanitizeId,
  getDefaultHubRoot: getDefaultHubRoot,
  defaultBanks: defaultBanks,
  defaultPluginConfig: defaultPluginConfig,
  defaultHubConfig: defaultHubConfig,
  defaultMacros: defaultMacros
};
