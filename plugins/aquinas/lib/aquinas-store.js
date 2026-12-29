"use strict";

var fs = require("fs");
var path = require("path");

var PLUGIN_ID = "com.totustuusmariae.aquinas";
var PLUGIN_NAME = "Aquinas";
var PLUGIN_VERSION = require("../hub.manifest.json").version;
var MAX_CUSTOM_PRESETS = 300;
var MAX_BAKED_SPANS = 500;
var MAX_HUB_COMMANDS = 200;
var MAX_SLOT_BANKS = 20;
var MAX_TOTAL_SLOTS = 100;

var ALLOWED_SYNC_MODES = { fast: true, eco: true, manual: true };
var ALLOWED_ORNAMENTS = { aquinas: true, gothic: true, minimal: true, off: true };
var ALLOWED_CURVE_STYLES = { gradient: true, solid: true, glow: true };
var ALLOWED_GRID_STYLES = { golden: true, quarters: true, minimal: true };
var ALLOWED_CURVE_THICKNESS = { "1.8": true, "2.6": true, "3.4": true };
var ALLOWED_PRESETS_VIEW = { compact: true, expanded: true, both: true, collapsed: true };
var ALLOWED_SLOT_CLICK = { load: true, apply: true };
var ALLOWED_DOCK_ORDER = { presets_first: true, timeline_first: true };
var ALLOWED_ART_EXT = /\.(png|jpe?g|webp|svg)$/i;

function sanitizeAquinasAssetPath(raw) {
  if (typeof raw !== "string") return null;
  var trimmed = raw.trim();
  if (!trimmed || trimmed === "none") return "none";
  if (trimmed.indexOf("\0") !== -1) return null;
  if (/^[a-zA-Z]+:/.test(trimmed)) return null;
  if (trimmed.charAt(0) === "/" || trimmed.charAt(0) === "\\") return null;
  if (trimmed.indexOf("..") !== -1 || trimmed.indexOf("\\\\") !== -1) return null;
  var normalized = trimmed.replace(/\\/g, "/");
  var parts = normalized.split("/");
  if (parts.length !== 2 || parts[0] !== "assets") return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(parts[1])) return null;
  if (!ALLOWED_ART_EXT.test(parts[1])) return null;
  return normalized;
}

function defaultAquinasConfig() {
  return {
    density: "1frame",
    applyMode: "smart_bake",
    graphView: "value",
    autoRefresh: true,
    showSpeedOverlay: true,
    maxKeysPerSpan: 600,
    liveSyncMode: "fast",
    ornamentStyle: "aquinas",
    curveThickness: 2.6,
    curveStyle: "gradient",
    gridStyle: "golden",
    clampGraphBounds: true,
    presetsViewMode: "compact",
    slotsPerRow: 6,
    slotClickAction: "load",
    activeBankIndex: 0,
    showSlotPreviews: true,
    showPreviewBar: true,
    showMiniTimeline: true,
    timelineOpen: false,
    valuesOpen: false,
    uiZoom: 0, // 0 = automático
    dockOrder: "presets_first",
    screenArtGraph: "assets/art-aquinas.jpg",
    screenArtPresets: "assets/art-augustine.jpg",
    screenArtSettings: "assets/art-mary.jpg"
  };
}

function defaultSlotBanks(curveEngine) {
  var byId = {};
  var builtins = (curveEngine && curveEngine.BUILTIN_PRESETS) || [];
  for (var i = 0; i < builtins.length; i++) {
    byId[builtins[i].id] = builtins[i];
  }
  function makePresetSlot(id, code, fallbackIdx) {
    var p = byId[id];
    if (!p) return makeEmptySlot(fallbackIdx);
    return {
      code: String(code || ("S" + fallbackIdx)).slice(0, 6),
      label: String(p.name || "").slice(0, 64),
      presetId: p.id,
      empty: false,
      curve: JSON.parse(JSON.stringify(p.curve))
    };
  }
  function makeEmptySlot(idx) {
    return {
      code: "S" + idx,
      label: "",
      presetId: "",
      empty: true,
      curve: null
    };
  }
  return {
    banks: [
      {
        name: "Essenciais",
        slots: [
          makePresetSlot("ease-in-out", "EASE", 1),
          makePresetSlot("ease-in", "IN", 2),
          makePresetSlot("ease-out", "OUT", 3),
          makePresetSlot("snap-out", "SNAP", 4),
          makePresetSlot("expo-in-out", "EXPO", 5),
          makePresetSlot("quart-out", "QRT", 6),
          makePresetSlot("cubic-in", "CUB", 7),
          makePresetSlot("circ-in-out", "CIRC", 8),
          makePresetSlot("linear", "LIN", 9)
        ]
      },
      {
        name: "Físicas",
        slots: [
          makePresetSlot("back-out", "BCKO", 1),
          makePresetSlot("back-in-out", "BCK2", 2),
          makePresetSlot("bounce-out", "BNCO", 3),
          makePresetSlot("bounce-strong", "BNC+", 4),
          makePresetSlot("elastic-out", "ELSO", 5),
          makePresetSlot("elastic-soft", "ELSS", 6),
          makeEmptySlot(7),
          makeEmptySlot(8),
          makeEmptySlot(9)
        ]
      },
      {
        name: "Multi & Livres",
        slots: [
          makePresetSlot("multi-pulse", "PULS", 1),
          makePresetSlot("multi-hold-mid", "PAUS", 2),
          makePresetSlot("multi-double-kick", "KICK", 3),
          makeEmptySlot(4),
          makeEmptySlot(5),
          makeEmptySlot(6),
          makeEmptySlot(7),
          makeEmptySlot(8),
          makeEmptySlot(9)
        ]
      }
    ]
  };
}

function defaultFavoriteIds(curveEngine) {
  var out = [];
  var list = curveEngine.BUILTIN_PRESETS || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].defaultFavorite) out.push(list[i].id);
  }
  return out;
}

function hasProtoKey(obj) {
  return (
    Object.prototype.hasOwnProperty.call(obj, "__proto__") ||
    Object.prototype.hasOwnProperty.call(obj, "constructor") ||
    Object.prototype.hasOwnProperty.call(obj, "prototype")
  );
}

function createAquinasStore(options) {
  var opts = options || {};
  var core = opts.core;
  var curveEngine = opts.curveEngine;
  if (!core || typeof core.createStorage !== "function") {
    throw new Error("core-bridge inválido para aquinas-store.");
  }
  if (!curveEngine || typeof curveEngine.validateCurve !== "function") {
    throw new Error("curve-engine inválido para aquinas-store.");
  }

  var storage = core.createStorage({
    pluginId: PLUGIN_ID,
    baseDir: opts.baseDir
  });
  var sanitizeId = core.sanitizeId;
  var dataDir = storage.dataDir;

  function resolveDataFile(name) {
    var safe = sanitizeId(name);
    if (!safe) throw new Error("Nome de arquivo inválido.");
    return path.join(dataDir, safe);
  }

  // presets, slots, curvas aplicadas e config têm backup rotativo; o histórico de Ctrl+Z é transitório
  var jsonIo = core.createSafeJsonIo({
    getBackupDir: function (filePath) {
      return path.basename(filePath) === "undo-history.json" ? "" : path.join(dataDir, ".backups");
    },
    acceptsRoot: function (parsed) {
      return Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed);
    }
  });

  function readJsonSafe(name, fallbackFactory) {
    return jsonIo.read(resolveDataFile(name), fallbackFactory);
  }

  function writeJsonAtomic(name, data) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    return jsonIo.write(resolveDataFile(name), data);
  }

  function validateAquinasConfig(raw, baseCfg) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || hasProtoKey(raw)) {
      return { ok: false, error: "Configuração do Aquinas deve ser um objeto válido." };
    }
    var next = Object.assign({}, defaultAquinasConfig(), baseCfg || {});
    if (Object.prototype.hasOwnProperty.call(raw, "density")) {
      if (!curveEngine.ALLOWED_DENSITIES[raw.density]) {
        return { ok: false, error: "Densidade inválida (use 1frame, 2frames ou adaptive)." };
      }
      next.density = raw.density;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "applyMode")) {
      if (!curveEngine.ALLOWED_APPLY_MODES[raw.applyMode]) {
        return { ok: false, error: "Modo de aplicação inválido (use smart_bake, native_exact ou native_bezier)." };
      }
      next.applyMode = raw.applyMode;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "graphView")) {
      if (raw.graphView !== "value" && raw.graphView !== "speed" && raw.graphView !== "dual") {
        return { ok: false, error: "Visualização de gráfico inválida." };
      }
      next.graphView = raw.graphView;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "autoRefresh")) {
      if (typeof raw.autoRefresh !== "boolean") return { ok: false, error: "autoRefresh deve ser booleano." };
      next.autoRefresh = raw.autoRefresh;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "showSpeedOverlay")) {
      if (typeof raw.showSpeedOverlay !== "boolean") return { ok: false, error: "showSpeedOverlay deve ser booleano." };
      next.showSpeedOverlay = raw.showSpeedOverlay;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "uiZoom")) {
      var uz = Number(raw.uiZoom);
      if (uz !== 0 && !(uz >= 0.6 && uz <= 1.4)) return { ok: false, error: "uiZoom deve ser 0 (automático) ou ficar entre 0.6 e 1.4." };
      next.uiZoom = uz;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "maxKeysPerSpan")) {
      var mk = Number(raw.maxKeysPerSpan);
      if (!isFinite(mk) || isNaN(mk) || mk < 10 || mk > curveEngine.MAX_BAKED_KEYS_PER_SPAN) {
        return { ok: false, error: "maxKeysPerSpan deve estar entre 10 e " + curveEngine.MAX_BAKED_KEYS_PER_SPAN + "." };
      }
      next.maxKeysPerSpan = Math.round(mk);
    }
    if (Object.prototype.hasOwnProperty.call(raw, "liveSyncMode")) {
      if (!ALLOWED_SYNC_MODES[raw.liveSyncMode]) {
        return { ok: false, error: "liveSyncMode inválido (use fast, eco ou manual)." };
      }
      next.liveSyncMode = raw.liveSyncMode;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "ornamentStyle")) {
      if (!ALLOWED_ORNAMENTS[raw.ornamentStyle]) {
        return { ok: false, error: "ornamentStyle inválido." };
      }
      next.ornamentStyle = raw.ornamentStyle;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "curveThickness")) {
      var ct = Number(raw.curveThickness);
      var ctKey = isFinite(ct) && !isNaN(ct) ? ct.toFixed(1) : "";
      if (!ALLOWED_CURVE_THICKNESS[ctKey]) {
        return { ok: false, error: "curveThickness inválido (use 1.8, 2.6 ou 3.4)." };
      }
      next.curveThickness = Number(ctKey);
    }
    if (Object.prototype.hasOwnProperty.call(raw, "curveStyle")) {
      if (!ALLOWED_CURVE_STYLES[raw.curveStyle]) {
        return { ok: false, error: "curveStyle inválido (use gradient, solid ou glow)." };
      }
      next.curveStyle = raw.curveStyle;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "gridStyle")) {
      if (!ALLOWED_GRID_STYLES[raw.gridStyle]) {
        return { ok: false, error: "gridStyle inválido (use golden, quarters ou minimal)." };
      }
      next.gridStyle = raw.gridStyle;
    }
    var boolFields = ["clampGraphBounds", "showSlotPreviews", "showPreviewBar", "showMiniTimeline", "timelineOpen", "valuesOpen"];
    for (var bf = 0; bf < boolFields.length; bf++) {
      var bk = boolFields[bf];
      if (Object.prototype.hasOwnProperty.call(raw, bk)) {
        if (typeof raw[bk] !== "boolean") {
          return { ok: false, error: bk + " deve ser booleano." };
        }
        next[bk] = raw[bk];
      }
    }
    if (Object.prototype.hasOwnProperty.call(raw, "presetsViewMode")) {
      if (!ALLOWED_PRESETS_VIEW[raw.presetsViewMode]) {
        return { ok: false, error: "presetsViewMode inválido (use compact, expanded, both ou collapsed)." };
      }
      next.presetsViewMode = raw.presetsViewMode;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "slotsPerRow")) {
      var spr = Number(raw.slotsPerRow);
      if (!isFinite(spr) || isNaN(spr) || spr < 3 || spr > 9 || Math.round(spr) !== spr) {
        return { ok: false, error: "slotsPerRow deve ser inteiro entre 3 e 9." };
      }
      next.slotsPerRow = spr;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "slotClickAction")) {
      if (!ALLOWED_SLOT_CLICK[raw.slotClickAction]) {
        return { ok: false, error: "slotClickAction inválido (use load ou apply)." };
      }
      next.slotClickAction = raw.slotClickAction;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "activeBankIndex")) {
      var abi = Number(raw.activeBankIndex);
      if (!isFinite(abi) || isNaN(abi) || abi < 0 || abi >= MAX_SLOT_BANKS || Math.round(abi) !== abi) {
        return { ok: false, error: "activeBankIndex deve ser inteiro entre 0 e " + (MAX_SLOT_BANKS - 1) + "." };
      }
      next.activeBankIndex = abi;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "dockOrder")) {
      if (!ALLOWED_DOCK_ORDER[raw.dockOrder]) {
        return { ok: false, error: "dockOrder inválido (use presets_first ou timeline_first)." };
      }
      next.dockOrder = raw.dockOrder;
    }
    var artKeys = ["screenArtGraph", "screenArtPresets", "screenArtSettings"];
    for (var ak = 0; ak < artKeys.length; ak++) {
      var k = artKeys[ak];
      if (Object.prototype.hasOwnProperty.call(raw, k)) {
        var cleanArt = sanitizeAquinasAssetPath(raw[k]);
        if (!cleanArt) {
          return { ok: false, error: k + " contém caminho de arte inválido." };
        }
        next[k] = cleanArt;
      }
    }
    return { ok: true, value: next };
  }

  function getConfig() {
    var raw = readJsonSafe("aquinas-config.json", defaultAquinasConfig);
    var checked = validateAquinasConfig(raw, defaultAquinasConfig());
    return checked.ok ? checked.value : defaultAquinasConfig();
  }

  function saveConfig(patch) {
    var checked = validateAquinasConfig(patch, getConfig());
    if (!checked.ok) return checked;
    writeJsonAtomic("aquinas-config.json", checked.value);
    return { ok: true, value: checked.value };
  }

  function validatePresetItem(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || hasProtoKey(raw)) {
      return { ok: false, error: "Preset inválido." };
    }
    var id = sanitizeId(raw.id);
    if (!id) return { ok: false, error: "ID de preset inválido." };
    if (typeof raw.name !== "string" || !raw.name.trim()) {
      return { ok: false, error: "Nome do preset é obrigatório." };
    }
    var name = raw.name.trim().slice(0, 64);
    var category = (typeof raw.category === "string" && raw.category.trim())
      ? raw.category.trim().slice(0, 32)
      : "Meus Presets";
    var curveCheck = curveEngine.validateCurve(raw.curve);
    if (!curveCheck.ok) return { ok: false, error: curveCheck.error };
    return {
      ok: true,
      value: {
        id: id,
        name: name,
        category: category,
        curve: curveCheck.value,
        builtin: false,
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt.slice(0, 40) : new Date().toISOString()
      }
    };
  }

  function readPresetState() {
    var fallback = function () {
      return { favorites: defaultFavoriteIds(curveEngine), custom: [] };
    };
    var raw = readJsonSafe("curve-presets.json", fallback);
    var favs = Array.isArray(raw.favorites) ? raw.favorites : defaultFavoriteIds(curveEngine);
    var cleanFavs = [];
    var favSeen = {};
    for (var i = 0; i < favs.length; i++) {
      var fid = sanitizeId(favs[i]);
      if (fid && !favSeen[fid]) {
        favSeen[fid] = true;
        cleanFavs.push(fid);
      }
    }
    var customArr = Array.isArray(raw.custom) ? raw.custom : [];
    var cleanCustom = [];
    var customSeen = {};
    for (var j = 0; j < customArr.length && cleanCustom.length < MAX_CUSTOM_PRESETS; j++) {
      var pc = validatePresetItem(customArr[j]);
      if (pc.ok && !customSeen[pc.value.id]) {
        customSeen[pc.value.id] = true;
        cleanCustom.push(pc.value);
      }
    }
    return { favorites: cleanFavs, custom: cleanCustom };
  }

  function listPresets() {
    var st = readPresetState();
    var favMap = {};
    for (var f = 0; f < st.favorites.length; f++) favMap[st.favorites[f]] = true;

    var all = [];
    var builtins = curveEngine.BUILTIN_PRESETS || [];
    for (var i = 0; i < builtins.length; i++) {
      var b = builtins[i];
      all.push({
        id: b.id,
        name: b.name,
        category: b.category,
        curve: b.curve,
        builtin: true,
        favorite: Boolean(favMap[b.id])
      });
    }
    for (var j = 0; j < st.custom.length; j++) {
      var c = st.custom[j];
      all.push({
        id: c.id,
        name: c.name,
        category: c.category,
        curve: c.curve,
        builtin: false,
        favorite: Boolean(favMap[c.id]),
        createdAt: c.createdAt
      });
    }
    return all;
  }

  function getPresetById(id) {
    var safeId = sanitizeId(id);
    if (!safeId) return null;
    var all = listPresets();
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === safeId) return all[i];
    }
    return null;
  }

  function saveCustomPreset(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || hasProtoKey(input)) {
      return { ok: false, error: "Dados do preset inválidos." };
    }
    var st = readPresetState();
    var rawId = input.id ? String(input.id) : ("usr-" + Date.now() + "-" + Math.floor(Math.random() * 1000));
    var checked = validatePresetItem({
      id: rawId,
      name: input.name,
      category: input.category || "Meus Presets",
      curve: input.curve,
      createdAt: new Date().toISOString()
    });
    if (!checked.ok) return checked;

    // Prevent overwriting built-in preset IDs
    var builtins = curveEngine.BUILTIN_PRESETS || [];
    for (var b = 0; b < builtins.length; b++) {
      if (builtins[b].id === checked.value.id) {
        return { ok: false, error: "Não é permitido sobrescrever um preset nativo." };
      }
    }

    var replaced = false;
    for (var i = 0; i < st.custom.length; i++) {
      if (st.custom[i].id === checked.value.id) {
        st.custom[i] = checked.value;
        replaced = true;
        break;
      }
    }
    if (!replaced) {
      if (st.custom.length >= MAX_CUSTOM_PRESETS) {
        return { ok: false, error: "Limite de " + MAX_CUSTOM_PRESETS + " presets customizados atingido." };
      }
      st.custom.unshift(checked.value);
    }
    if (input.favorite === true && st.favorites.indexOf(checked.value.id) === -1) {
      st.favorites.push(checked.value.id);
    } else if (input.favorite === false) {
      st.favorites = st.favorites.filter(function (fid) { return fid !== checked.value.id; });
    }
    writeJsonAtomic("curve-presets.json", st);
    return {
      ok: true,
      preset: Object.assign({}, checked.value, { favorite: st.favorites.indexOf(checked.value.id) !== -1 })
    };
  }

  function renameCustomPreset(id, nextName, nextCategory) {
    var safeId = sanitizeId(id);
    if (!safeId) return { ok: false, error: "ID inválido." };
    var builtins = curveEngine.BUILTIN_PRESETS || [];
    for (var b = 0; b < builtins.length; b++) {
      if (builtins[b].id === safeId) {
        return { ok: false, error: "Não é permitido renomear um preset nativo." };
      }
    }
    var trimmedName = typeof nextName === "string" ? nextName.trim().slice(0, 64) : "";
    if (!trimmedName) {
      return { ok: false, error: "Nome do preset é obrigatório." };
    }
    var st = readPresetState();
    var target = null;
    for (var i = 0; i < st.custom.length; i++) {
      if (st.custom[i].id === safeId) {
        st.custom[i].name = trimmedName;
        if (typeof nextCategory === "string" && nextCategory.trim()) {
          st.custom[i].category = nextCategory.trim().slice(0, 32);
        }
        target = st.custom[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, error: "Preset customizado não encontrado." };
    }
    writeJsonAtomic("curve-presets.json", st);

    // Sync any slot referencing this presetId so slot labels match immediately
    try {
      var sb = getSlotBanks();
      var dirty = false;
      for (var bi = 0; bi < sb.banks.length; bi++) {
        var slots = sb.banks[bi].slots || [];
        for (var si = 0; si < slots.length; si++) {
          if (slots[si] && !slots[si].empty && slots[si].presetId === safeId && slots[si].label !== trimmedName) {
            slots[si].label = trimmedName;
            dirty = true;
          }
        }
      }
      if (dirty) {
        saveSlotBanks(sb);
      }
    } catch (_syncErr) {}

    return {
      ok: true,
      preset: Object.assign({}, target, { favorite: st.favorites.indexOf(safeId) !== -1 })
    };
  }

  function deleteCustomPreset(id) {
    var safeId = sanitizeId(id);
    if (!safeId) return { ok: false, error: "ID inválido." };
    var st = readPresetState();
    var before = st.custom.length;
    st.custom = st.custom.filter(function (p) { return p.id !== safeId; });
    if (st.custom.length === before) {
      return { ok: false, error: "Preset customizado não encontrado." };
    }
    st.favorites = st.favorites.filter(function (fid) { return fid !== safeId; });
    writeJsonAtomic("curve-presets.json", st);
    return { ok: true };
  }

  function toggleFavorite(id) {
    var safeId = sanitizeId(id);
    if (!safeId) return { ok: false, error: "ID inválido." };
    var preset = getPresetById(safeId);
    if (!preset) return { ok: false, error: "Preset não encontrado." };
    var st = readPresetState();
    var idx = st.favorites.indexOf(safeId);
    var isFav;
    if (idx === -1) {
      st.favorites.push(safeId);
      isFav = true;
    } else {
      st.favorites.splice(idx, 1);
      isFav = false;
    }
    writeJsonAtomic("curve-presets.json", st);
    return { ok: true, id: safeId, favorite: isFav };
  }

  function ensureFavorite(id) {
    var safeId = sanitizeId(id);
    if (!safeId) return { ok: false, error: "ID inválido." };
    var preset = getPresetById(safeId);
    if (!preset) return { ok: false, error: "Preset não encontrado." };
    var st = readPresetState();
    if (st.favorites.indexOf(safeId) === -1) {
      st.favorites.push(safeId);
      writeJsonAtomic("curve-presets.json", st);
    }
    return { ok: true, id: safeId, favorite: true };
  }

  function createAugustinusStorage() {
    return core.createStorage({
      pluginId: "com.totustuusmariae.augustinus",
      baseDir: opts.baseDir
    });
  }

  function getAugustinusSlotBanks() {
    try {
      var augStorage = createAugustinusStorage();
      var data = augStorage.getSlots();
      var banks = (data && Array.isArray(data.banks)) ? data.banks : [];
      return { ok: true, banks: banks };
    } catch (e) {
      return { ok: false, error: "Não foi possível ler os slots do Augustinus: " + e.message, banks: [] };
    }
  }

  function assignPresetToAugustinusSlot(params) {
    if (!params || typeof params !== "object" || hasProtoKey(params)) {
      return { ok: false, error: "Parâmetros inválidos para slot do Augustinus." };
    }
    var preset = params.preset;
    if (!preset || typeof preset !== "object") {
      return { ok: false, error: "Preset inválido." };
    }
    var presetId = sanitizeId(preset.id);
    if (!presetId) {
      return { ok: false, error: "Salve a curva como preset antes de enviá-la ao Augustinus." };
    }
    var known = getPresetById(presetId);
    if (!known) {
      return { ok: false, error: "Preset não encontrado na biblioteca do Aquinas." };
    }
    var bi = Number(params.bankIndex);
    var si = Number(params.slotIndex);
    if (!isFinite(bi) || isNaN(bi) || Math.round(bi) !== bi || bi < 0) {
      return { ok: false, error: "Banco do Augustinus inválido." };
    }
    if (!isFinite(si) || isNaN(si) || Math.round(si) !== si || si < 0) {
      return { ok: false, error: "Slot do Augustinus inválido." };
    }

    var augStorage = createAugustinusStorage();
    var current = augStorage.getSlots();
    var banks = (current && Array.isArray(current.banks)) ? JSON.parse(JSON.stringify(current.banks)) : [];
    if (!banks[bi] || !Array.isArray(banks[bi].slots) || !banks[bi].slots[si]) {
      return { ok: false, error: "Banco ou slot selecionado não existe no Augustinus." };
    }

    ensureFavorite(presetId);

    var rawCode = typeof params.code === "string" ? params.code.trim() : "";
    var safeCode = (rawCode || String(known.name || "CURV").replace(/[^a-zA-Z0-9]/g, "")).slice(0, 4).toUpperCase() || "CURV";
    var label = ("Aquinas: " + known.name).slice(0, 64);

    banks[bi].slots[si] = {
      code: safeCode,
      type: "HUB",
      mediaType: "video",
      targetId: PLUGIN_ID + ":preset-" + presetId,
      label: label,
      bgImage: ""
    };

    if (typeof core.validateSlots === "function") {
      var checked = core.validateSlots({ banks: banks });
      if (!checked.ok) return checked;
      augStorage.saveSlots(checked.value);
    } else {
      augStorage.saveSlots({ banks: banks });
    }

    return {
      ok: true,
      bankName: banks[bi].name || ("Banco " + (bi + 1)),
      slotNumber: si + 1,
      code: safeCode,
      label: label,
      targetId: PLUGIN_ID + ":preset-" + presetId
    };
  }

  function exportPresetsBundle() {
    var st = readPresetState();
    return {
      schemaVersion: 1,
      pluginId: PLUGIN_ID,
      exportedAt: new Date().toISOString(),
      favorites: st.favorites.slice(),
      custom: st.custom.slice()
    };
  }

  function importPresetsBundle(bundle, mode) {
    if (!bundle || typeof bundle !== "object" || Array.isArray(bundle) || hasProtoKey(bundle)) {
      return { ok: false, error: "Arquivo de presets inválido." };
    }
    if (!Array.isArray(bundle.custom)) {
      return { ok: false, error: "Lista 'custom' ausente ou inválida." };
    }
    if (bundle.custom.length > MAX_CUSTOM_PRESETS) {
      return { ok: false, error: "Biblioteca excede o limite de " + MAX_CUSTOM_PRESETS + " presets." };
    }
    var builtinMap = {};
    var builtins = curveEngine.BUILTIN_PRESETS || [];
    for (var b = 0; b < builtins.length; b++) builtinMap[builtins[b].id] = true;

    // Validate ALL items before writing a single byte
    var validated = [];
    for (var i = 0; i < bundle.custom.length; i++) {
      var res = validatePresetItem(bundle.custom[i]);
      if (!res.ok) {
        return { ok: false, error: "Preset #" + (i + 1) + " inválido: " + res.error };
      }
      if (builtinMap[res.value.id]) {
        return { ok: false, error: "Preset #" + (i + 1) + " conflita com ID nativo: " + res.value.id };
      }
      validated.push(res.value);
    }

    var current = readPresetState();
    var nextCustom = (mode === "replace") ? [] : current.custom.slice();
    var nextFavs = (mode === "replace") ? [] : current.favorites.slice();

    var idxById = {};
    for (var k = 0; k < nextCustom.length; k++) idxById[nextCustom[k].id] = k;

    for (var j = 0; j < validated.length; j++) {
      var item = validated[j];
      if (Object.prototype.hasOwnProperty.call(idxById, item.id)) {
        nextCustom[idxById[item.id]] = item;
      } else {
        if (nextCustom.length >= MAX_CUSTOM_PRESETS) {
          return { ok: false, error: "Importação excede o limite de " + MAX_CUSTOM_PRESETS + " presets." };
        }
        idxById[item.id] = nextCustom.length;
        nextCustom.push(item);
      }
    }

    if (Array.isArray(bundle.favorites)) {
      for (var fi = 0; fi < bundle.favorites.length; fi++) {
        var fid = sanitizeId(bundle.favorites[fi]);
        if (fid && nextFavs.indexOf(fid) === -1) nextFavs.push(fid);
      }
    }

    var finalState = { favorites: nextFavs, custom: nextCustom };
    writeJsonAtomic("curve-presets.json", finalState);
    return { ok: true, importedCount: validated.length, totalCustom: nextCustom.length };
  }

  // ---- Smart Re-edit / Unbake Baked Span Registry ----
  function buildSpanKey(clipUid, compMatchName, propDisplayName, startTicks, endTicks) {
    return [
      String(clipUid || ""),
      String(compMatchName || ""),
      String(propDisplayName || ""),
      String(startTicks || ""),
      String(endTicks || "")
    ].join("|");
  }

  function readSpansMap() {
    var raw = readJsonSafe("baked-spans.json", function () { return { spans: {} }; });
    if (!raw.spans || typeof raw.spans !== "object" || Array.isArray(raw.spans) || hasProtoKey(raw.spans)) {
      return {};
    }
    return raw.spans;
  }

  function pruneSpansMap(spansObj) {
    var keys = Object.keys(spansObj);
    if (keys.length <= MAX_BAKED_SPANS) return spansObj;
    keys.sort(function (a, b) {
      var ta = (spansObj[a] && spansObj[a].updatedAt) ? String(spansObj[a].updatedAt) : "";
      var tb = (spansObj[b] && spansObj[b].updatedAt) ? String(spansObj[b].updatedAt) : "";
      return ta < tb ? -1 : (ta > tb ? 1 : 0);
    });
    var dropCount = keys.length - MAX_BAKED_SPANS;
    for (var i = 0; i < dropCount; i++) {
      delete spansObj[keys[i]];
    }
    return spansObj;
  }

  function recordBakedSpan(record) {
    if (!record || typeof record !== "object") return null;
    var curveCheck = curveEngine.validateCurve(record.curve);
    if (!curveCheck.ok) return null;
    var spans = readSpansMap();
    var key = buildSpanKey(
      record.clipUid,
      record.compMatchName,
      record.propDisplayName,
      record.startTicks,
      record.endTicks
    );
    var entry = {
      clipUid: String(record.clipUid || ""),
      compMatchName: String(record.compMatchName || ""),
      propDisplayName: String(record.propDisplayName || ""),
      startSec: Number(record.startSec),
      endSec: Number(record.endSec),
      startTicks: String(record.startTicks || ""),
      endTicks: String(record.endTicks || ""),
      startValue: Array.isArray(record.startValue) ? record.startValue.slice() : Number(record.startValue),
      endValue: Array.isArray(record.endValue) ? record.endValue.slice() : Number(record.endValue),
      curve: curveCheck.value,
      presetId: record.presetId ? String(record.presetId).slice(0, 64) : "",
      presetName: record.presetName ? String(record.presetName).slice(0, 64) : curveEngine.describeCurve(curveCheck.value),
      density: String(record.density || "1frame"),
      updatedAt: new Date().toISOString()
    };
    spans[key] = entry;
    pruneSpansMap(spans);
    writeJsonAtomic("baked-spans.json", { spans: spans });
    return entry;
  }

  function removeBakedSpan(clipUid, compMatchName, propDisplayName, startSec, endSec, toleranceSec) {
    var tol = (typeof toleranceSec === "number" && toleranceSec > 0) ? toleranceSec : 0.06;
    var spans = readSpansMap();
    var keys = Object.keys(spans);
    var removed = 0;
    for (var i = 0; i < keys.length; i++) {
      var s = spans[keys[i]];
      if (!s) continue;
      if (
        s.clipUid === String(clipUid || "") &&
        s.compMatchName === String(compMatchName || "") &&
        s.propDisplayName === String(propDisplayName || "") &&
        Math.abs(Number(s.startSec) - Number(startSec)) <= tol &&
        Math.abs(Number(s.endSec) - Number(endSec)) <= tol
      ) {
        delete spans[keys[i]];
        removed++;
      }
    }
    if (removed > 0) {
      writeJsonAtomic("baked-spans.json", { spans: spans });
    }
    return removed;
  }

  function findBakedSpansForProperty(clipUid, compMatchName, propDisplayName) {
    var spans = readSpansMap();
    var keys = Object.keys(spans);
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var s = spans[keys[i]];
      if (!s) continue;
      if (
        s.clipUid === String(clipUid || "") &&
        s.compMatchName === String(compMatchName || "") &&
        s.propDisplayName === String(propDisplayName || "")
      ) {
        out.push(s);
      }
    }
    out.sort(function (a, b) { return a.startSec - b.startSec; });
    return out;
  }

  function getBakedSpanCount() {
    return Object.keys(readSpansMap()).length;
  }

  function clearAllBakedSpans() {
    writeJsonAtomic("baked-spans.json", { spans: {} });
    return { ok: true };
  }

  // ---- Persistent Global Undo History (fallback across CEP ExtendScript engines) ----
  var MAX_UNDO_HISTORY = 20;

  function readUndoEntries() {
    var raw = readJsonSafe("undo-history.json", function () { return { entries: [] }; });
    if (!Array.isArray(raw.entries)) return [];
    return raw.entries;
  }

  function pushUndoEntry(entry) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || hasProtoKey(entry)) {
      return { ok: false, error: "Entrada de undo inválida." };
    }
    if (!Array.isArray(entry.items) || entry.items.length === 0) {
      return { ok: false, error: "Entrada de undo sem itens." };
    }
    var entries = readUndoEntries().slice();
    entries.push({
      label: typeof entry.label === "string" ? entry.label.slice(0, 80) : "Curva Aquinas",
      seqId: typeof entry.seqId === "string" ? entry.seqId.slice(0, 200) : "",
      seqName: typeof entry.seqName === "string" ? entry.seqName.slice(0, 200) : "",
      motorUndoId: typeof entry.motorUndoId === "string" ? entry.motorUndoId.slice(0, 80) : "",
      items: entry.items,
      savedAt: new Date().toISOString()
    });
    if (entries.length > MAX_UNDO_HISTORY) {
      entries = entries.slice(entries.length - MAX_UNDO_HISTORY);
    }
    writeJsonAtomic("undo-history.json", { entries: entries });
    return { ok: true, count: entries.length };
  }

  function popUndoEntry() {
    var entries = readUndoEntries().slice();
    if (entries.length === 0) return null;
    var last = entries.pop();
    writeJsonAtomic("undo-history.json", { entries: entries });
    return last;
  }

  function peekUndoEntry() {
    var entries = readUndoEntries();
    return entries.length ? entries[entries.length - 1] : null;
  }

  function listUndoEntries() {
    return readUndoEntries().slice();
  }

  function peekUndoCount() {
    return readUndoEntries().length;
  }

  function clearUndoEntries() {
    writeJsonAtomic("undo-history.json", { entries: [] });
    return { ok: true };
  }

  // ---- Shared HUB Theme Helpers ----
  function getHubConfig() {
    return storage.getHubConfig();
  }

  function saveHubConfig(cfg) {
    return storage.saveHubConfig(cfg);
  }

  // ---- Modular Augustinus-Compatible Preset Banks & Slots ----
  function validateSlotBanks(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || hasProtoKey(raw)) {
      return { ok: false, error: "Estrutura de bancos de slots inválida." };
    }
    if (!Array.isArray(raw.banks) || raw.banks.length < 1 || raw.banks.length > MAX_SLOT_BANKS) {
      return { ok: false, error: "Use entre 1 e " + MAX_SLOT_BANKS + " bancos de slots." };
    }
    var cleanBanks = [];
    var totalSlots = 0;
    for (var bi = 0; bi < raw.banks.length; bi++) {
      var bank = raw.banks[bi];
      if (!bank || typeof bank !== "object" || Array.isArray(bank) || hasProtoKey(bank)) {
        return { ok: false, error: "Banco #" + (bi + 1) + " inválido." };
      }
      if (!Array.isArray(bank.slots) || bank.slots.length < 1) {
        return { ok: false, error: "Banco #" + (bi + 1) + " deve ter pelo menos 1 slot." };
      }
      totalSlots += bank.slots.length;
      if (totalSlots > MAX_TOTAL_SLOTS) {
        return { ok: false, error: "Limite excedido: no máximo " + MAX_TOTAL_SLOTS + " slots no total." };
      }
      var bankName = (typeof bank.name === "string" && bank.name.trim())
        ? bank.name.trim().slice(0, 32)
        : ("Banco " + (bi + 1));
      var cleanSlots = [];
      for (var si = 0; si < bank.slots.length; si++) {
        var sl = bank.slots[si];
        if (!sl || typeof sl !== "object" || Array.isArray(sl) || hasProtoKey(sl)) {
          return { ok: false, error: "Slot inválido no banco " + (bi + 1) + ", posição " + (si + 1) + "." };
        }
        var rawCode = typeof sl.code === "string" ? sl.code.trim() : "";
        var code = (rawCode || ("S" + (si + 1))).slice(0, 6);
        var label = typeof sl.label === "string" ? sl.label.trim().slice(0, 64) : "";
        var isEmpty = sl.empty === true || !sl.curve;
        if (isEmpty) {
          cleanSlots.push({
            code: code,
            label: "",
            presetId: "",
            empty: true,
            curve: null
          });
        } else {
          var curveCheck = curveEngine.validateCurve(sl.curve);
          if (!curveCheck.ok) {
            return { ok: false, error: "Curva inválida no banco " + (bi + 1) + ", slot " + (si + 1) + ": " + curveCheck.error };
          }
          var pid = sl.presetId ? (sanitizeId(String(sl.presetId)) || "") : "";
          cleanSlots.push({
            code: code,
            label: label || curveEngine.describeCurve(curveCheck.value).slice(0, 64),
            presetId: pid,
            empty: false,
            curve: curveCheck.value
          });
        }
      }
      cleanBanks.push({ name: bankName, slots: cleanSlots });
    }
    return { ok: true, value: { banks: cleanBanks } };
  }

  function getSlotBanks() {
    var fallback = function () { return defaultSlotBanks(curveEngine); };
    var raw = readJsonSafe("preset-slots.json", fallback);
    var checked = validateSlotBanks(raw);
    return checked.ok ? checked.value : fallback();
  }

  function saveSlotBanks(raw) {
    var checked = validateSlotBanks(raw);
    if (!checked.ok) return checked;
    writeJsonAtomic("preset-slots.json", checked.value);
    return { ok: true, value: checked.value };
  }

  // ---- HUB Bus Payload (for Augustinus Ctrl+Espaço & Slots 1-9) ----
  function buildHubBusPayload() {
    var commands = [
      {
        id: "open-panel",
        name: "Aquinas: Abrir Editor de Curvas",
        description: "Abre o painel gráfico de keyframes do Aquinas."
      },
      {
        id: "unbake-linear",
        name: "Aquinas: Limpar Easing (Linear)",
        description: "Restaura os keyframes selecionados para 2 âncoras lineares limpas."
      }
    ];
    var all = listPresets();
    for (var i = 0; i < all.length && commands.length < MAX_HUB_COMMANDS; i++) {
      var p = all[i];
      if (!p.favorite) continue;
      var cmdId = sanitizeId("preset-" + p.id);
      if (!cmdId) continue;
      commands.push({
        id: cmdId,
        name: "Aquinas: " + p.name,
        description: "Aplica curva " + curveEngine.describeCurve(p.curve) + " nos clipes selecionados."
      });
    }
    return {
      pluginId: PLUGIN_ID,
      name: PLUGIN_NAME,
      version: PLUGIN_VERSION,
      commands: commands
    };
  }

  return {
    PLUGIN_ID: PLUGIN_ID,
    PLUGIN_NAME: PLUGIN_NAME,
    PLUGIN_VERSION: PLUGIN_VERSION,
    MAX_CUSTOM_PRESETS: MAX_CUSTOM_PRESETS,
    MAX_BAKED_SPANS: MAX_BAKED_SPANS,
    MAX_SLOT_BANKS: MAX_SLOT_BANKS,
    MAX_TOTAL_SLOTS: MAX_TOTAL_SLOTS,
    storage: storage,
    dataDir: dataDir,
    logsDir: storage.logsDir,
    getConfig: getConfig,
    saveConfig: saveConfig,
    validateAquinasConfig: validateAquinasConfig,
    validateSlotBanks: validateSlotBanks,
    getSlotBanks: getSlotBanks,
    saveSlotBanks: saveSlotBanks,
    listPresets: listPresets,
    getPresetById: getPresetById,
    saveCustomPreset: saveCustomPreset,
    renameCustomPreset: renameCustomPreset,
    deleteCustomPreset: deleteCustomPreset,
    toggleFavorite: toggleFavorite,
    ensureFavorite: ensureFavorite,
    getAugustinusSlotBanks: getAugustinusSlotBanks,
    assignPresetToAugustinusSlot: assignPresetToAugustinusSlot,
    exportPresetsBundle: exportPresetsBundle,
    importPresetsBundle: importPresetsBundle,
    buildSpanKey: buildSpanKey,
    recordBakedSpan: recordBakedSpan,
    removeBakedSpan: removeBakedSpan,
    findBakedSpansForProperty: findBakedSpansForProperty,
    getBakedSpanCount: getBakedSpanCount,
    clearAllBakedSpans: clearAllBakedSpans,
    pushUndoEntry: pushUndoEntry,
    popUndoEntry: popUndoEntry,
    peekUndoEntry: peekUndoEntry,
    listUndoEntries: listUndoEntries,
    peekUndoCount: peekUndoCount,
    clearUndoEntries: clearUndoEntries,
    getHubConfig: getHubConfig,
    saveHubConfig: saveHubConfig,
    buildHubBusPayload: buildHubBusPayload
  };
}

module.exports = {
  PLUGIN_ID: PLUGIN_ID,
  PLUGIN_NAME: PLUGIN_NAME,
  PLUGIN_VERSION: PLUGIN_VERSION,
  MAX_SLOT_BANKS: MAX_SLOT_BANKS,
  MAX_TOTAL_SLOTS: MAX_TOTAL_SLOTS,
  createAquinasStore: createAquinasStore,
  defaultAquinasConfig: defaultAquinasConfig,
  defaultSlotBanks: defaultSlotBanks
};
