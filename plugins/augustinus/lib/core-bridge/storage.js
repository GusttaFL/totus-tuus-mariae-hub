"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var security = require("./security");
var safeJson = require("./safe-json");

var SAFE_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
var ALLOWED_SLOT_TYPES = {
  EMPTY: true,
  FX: true,
  TRANS: true,
  PREMIERE_PRESET: true,
  PRESET: true,
  MACRO: true,
  HUB: true
};
var MAX_MACROS = 200;
var MAX_PRESETS = 5000;
var MAX_MACRO_STEPS = 50;
var MAX_TOTAL_SLOTS = 100;
var MAX_BANKS = 20;
var MAX_KEYBINDS = 100;
var ALLOWED_KEYBIND_ACTION_TYPES = {
  FX: true,
  TRANS: true,
  PREMIERE_PRESET: true,
  PRESET: true,
  MACRO: true,
  HUB: true
};
var ALLOWED_MACRO_TARGETS = { clip: true, adjustment: true, layer_template: true };
var ALLOWED_LAYER_TEMPLATE_KINDS = { prproj: true, mogrt: true };
var ALLOWED_LAYER_DURATION_MODES = { original: true, clip: true, fixed: true };
var ALLOWED_LAYER_SCOPES = { single: true, per_clip: true };
var MAX_TEMPLATE_LAYERS = 50;
var SAFE_TEMPLATE_FILE_RE = /^[a-zA-Z0-9._-]{1,80}\.prproj$/;
var ALLOWED_ADJ_DURATION_MODES = { clip: true, fixed: true };
var ALLOWED_ADJ_UNITS = { frames: true, seconds: true, timecode: true };
var TIMECODE_RE = /^\d{2}:\d{2}:\d{2}:\d{2}$/;
var ALLOWED_ADJ_ALIGNS = { clip_start: true, cut_center: true, clip_end: true, playhead: true };
var ALLOWED_ADJ_SCOPES = { per_clip: true, span_selection: true };
var ALLOWED_TRANS_POSITIONS = { start: true, end: true, both: true };
var MOTION_PROP_RANGES = {
  Scale: { min: 0, max: 1000 },
  Opacity: { min: 0, max: 100 },
  Rotation: { min: -3600, max: 3600 }
};
var ALLOWED_IMAGE_EXT = /\.(png|jpe?g|webp|svg)$/i;
var ALLOWED_OVERRIDE_KEYS = {
  "bg": true, "surface": true, "card": true, "bar-bg": true, "slot-bg": true, "slot-hover": true,
  "text": true, "muted": true, "placeholder": true, "accent": true, "accent-2": true,
  "accent-soft": true, "accent-fg": true, "success": true, "warning": true, "error": true,
  "border": true, "border-strong": true, "border-soft": true, "ornament": true,
  "btn-bg": true, "btn-primary-bg": true, "border-style": true, "border-width": true,
  "radius": true, "slot-radius": true, "shadow": true, "font-sans": true, "font-mono": true,
  "bg-overlay-opacity": true, "tracery-opacity": true, "ornaments": true, "animations": true,
  "btn-bg-image": true, "slot-bg-image": true, "panel-bg-image": true, "bar-bg-image": true,
  "screen-art-bar": true, "screen-art-slots": true, "screen-art-presets": true,
  "screen-art-settings": true, "screen-art-status": true, "screen-art-hub": true,
  "bg-size": true, "bg-position": true
};
var IMAGE_OVERRIDE_KEYS = {
  "btn-bg-image": true, "slot-bg-image": true, "panel-bg-image": true, "bar-bg-image": true,
  "screen-art-bar": true, "screen-art-slots": true, "screen-art-presets": true,
  "screen-art-settings": true, "screen-art-status": true, "screen-art-hub": true
};

function sanitizeId(id) {
  if (typeof id !== "string") return null;
  var trimmed = id.trim();
  if (!SAFE_ID_RE.test(trimmed)) return null;
  if (trimmed === "." || trimmed === ".." || trimmed.indexOf("..") !== -1) return null;
  return trimmed;
}

function sanitizeRelativeAssetPath(relPath) {
  if (typeof relPath !== "string") return null;
  var raw = relPath.trim();
  if (!raw || raw === "none") return null;
  if (raw.indexOf("\0") !== -1) return null;
  if (/^[a-zA-Z]+:/.test(raw)) return null;
  if (raw.charAt(0) === "/" || raw.charAt(0) === "\\") return null;
  if (raw.indexOf("\\\\") !== -1) return null;
  var normalized = raw.replace(/\\/g, "/");
  var segments = normalized.split("/");
  for (var i = 0; i < segments.length; i++) {
    var seg = segments[i];
    if (!seg || seg === "." || seg === "..") return null;
    if (!/^[a-zA-Z0-9._ -]+$/.test(seg)) return null;
  }
  if (!ALLOWED_IMAGE_EXT.test(normalized)) return null;
  return normalized;
}

function validateHotkey(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Atalho (hotkey) deve ser texto." };
  }
  var trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32) {
    return { ok: false, error: "Atalho (hotkey) inválido." };
  }
  var parts = trimmed.split("+");
  var hasCtrl = false;
  var hasAlt = false;
  var hasShift = false;
  var trigger = "";

  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim().toLowerCase();
    if (!p) return { ok: false, error: "Atalho (hotkey) malformado." };
    if (p === "ctrl" || p === "control") hasCtrl = true;
    else if (p === "alt") hasAlt = true;
    else if (p === "shift") hasShift = true;
    else if (trigger) return { ok: false, error: "Atalho deve conter apenas uma tecla principal." };
    else if (p === "space" || p === "espaco" || p === "espaço") trigger = "Space";
    else if (/^[a-z0-9]$/.test(p)) trigger = p.toUpperCase();
    else if (/^f([1-9]|1[0-2])$/.test(p)) trigger = p.toUpperCase();
    else return { ok: false, error: "Tecla de atalho não suportada: " + parts[i].trim() };
  }

  if (!trigger) {
    return { ok: false, error: "Atalho deve incluir uma tecla principal (ex: Space, A-Z, 0-9, F1-F12)." };
  }
  if (!hasCtrl && !hasAlt) {
    return { ok: false, error: "Atalho deve incluir Ctrl ou Alt para não bloquear teclas comuns no sistema." };
  }

  var canonical = [];
  if (hasCtrl) canonical.push("Ctrl");
  if (hasAlt) canonical.push("Alt");
  if (hasShift) canonical.push("Shift");
  canonical.push(trigger);
  return { ok: true, value: canonical.join("+") };
}

function validateSnapshotDir(rawDir) {
  var sdir = String(rawDir || "").trim();
  if (!sdir) return { ok: true, value: "" };
  if (sdir.indexOf("{PastaDoProjeto}") !== -1) {
    if (
      sdir.indexOf("..") !== -1 ||
      sdir.indexOf("\0") !== -1 ||
      /^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/.test(sdir) ||
      /^[\\/]{2}/.test(sdir) ||
      sdir.charAt(0) === "-"
    ) {
      return { ok: false, error: "Caminho de snapshot inválido." };
    }
    return { ok: true, value: sdir };
  }
  var check = security.validateCommonPath(sdir);
  if (!check.ok) return { ok: false, error: check.error };
  return { ok: true, value: check.path };
}

function validatePluginConfig(body, currentConfig) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Configuração do plugin deve ser um objeto." };
  }
  var base = currentConfig ? Object.assign({}, currentConfig) : defaultPluginConfig();
  base.snapshot = Object.assign({}, defaultPluginConfig().snapshot, base.snapshot || {});

  var copyBool = ["onlyWhenPremiereFocused", "bakeBezier", "applyToAdjustmentLayer", "keepManagerOnTop", "smartPremiereUndo"];
  for (var b = 0; b < copyBool.length; b++) {
    var bk = copyBool[b];
    if (Object.prototype.hasOwnProperty.call(body, bk)) {
      if (typeof body[bk] !== "boolean") {
        return { ok: false, error: bk + " deve ser booleano." };
      }
      base[bk] = body[bk];
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, "hotkey")) {
    var hk = validateHotkey(body.hotkey);
    if (!hk.ok) return hk;
    base.hotkey = hk.value;
  }

  if (Object.prototype.hasOwnProperty.call(body, "overlayWidth")) {
    var ow = Number(body.overlayWidth);
    if (isNaN(ow) || !isFinite(ow)) {
      return { ok: false, error: "overlayWidth inválido." };
    }
    base.overlayWidth = Math.max(460, Math.min(960, Math.round(ow)));
  }

  if (Object.prototype.hasOwnProperty.call(body, "transitionDurationFrames")) {
    var tf = Number(body.transitionDurationFrames);
    if (isNaN(tf) || !isFinite(tf)) {
      return { ok: false, error: "transitionDurationFrames inválido." };
    }
    base.transitionDurationFrames = Math.max(1, Math.min(3600, Math.round(tf)));
  }

  if (Object.prototype.hasOwnProperty.call(body, "positionMode")) {
    var pm = String(body.positionMode || "");
    if (pm !== "cursor" && pm !== "center" && pm !== "last") {
      return { ok: false, error: "positionMode inválido." };
    }
    base.positionMode = pm;
  }

  if (Object.prototype.hasOwnProperty.call(body, "defaultKeyframeMode")) {
    var km = String(body.defaultKeyframeMode || "");
    if (km !== "anchor_in" && km !== "anchor_out" && km !== "scale") {
      return { ok: false, error: "defaultKeyframeMode inválido." };
    }
    base.defaultKeyframeMode = km;
  }

  if (Object.prototype.hasOwnProperty.call(body, "templatesPrproj")) {
    var tpl = String(body.templatesPrproj || "").trim();
    if (tpl) {
      var tplCheck = security.validateCommonPath(tpl);
      if (!tplCheck.ok || path.extname(tplCheck.path).toLowerCase() !== ".prproj") {
        return { ok: false, error: "Caminho de template .prproj inválido." };
      }
      base.templatesPrproj = tplCheck.path;
    } else {
      base.templatesPrproj = "";
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, "mogrtDefaultDir")) {
    var mDir = String(body.mogrtDefaultDir || "").trim();
    if (mDir) {
      var mDirCheck = security.validateCommonPath(mDir);
      if (!mDirCheck.ok) {
        return { ok: false, error: "Pasta padrão de .mogrt inválida: " + mDirCheck.error };
      }
      base.mogrtDefaultDir = mDirCheck.path;
    } else {
      base.mogrtDefaultDir = getDefaultMogrtDir();
    }
  } else if (typeof base.mogrtDefaultDir !== "string" || !base.mogrtDefaultDir.trim()) {
    base.mogrtDefaultDir = getDefaultMogrtDir();
  }

  if (!Array.isArray(base.hiddenPremierePresets)) {
    base.hiddenPremierePresets = [];
  }
  if (Object.prototype.hasOwnProperty.call(body, "hiddenPremierePresets")) {
    if (!Array.isArray(body.hiddenPremierePresets)) {
      return { ok: false, error: "hiddenPremierePresets deve ser uma lista." };
    }
    if (body.hiddenPremierePresets.length > 500) {
      return { ok: false, error: "Limite máximo de 500 presets ocultos excedido." };
    }
    var seenHidden = {};
    var cleanHidden = [];
    for (var hi = 0; hi < body.hiddenPremierePresets.length; hi++) {
      var rawHidden = body.hiddenPremierePresets[hi];
      if (typeof rawHidden !== "string") {
        return { ok: false, error: "Item inválido em hiddenPremierePresets." };
      }
      if (rawHidden.indexOf("\0") !== -1) {
        return { ok: false, error: "hiddenPremierePresets contém caractere nulo inválido." };
      }
      var trimmedHidden = rawHidden.trim();
      if (!trimmedHidden || trimmedHidden.length > 160) {
        return { ok: false, error: "Identificador inválido em hiddenPremierePresets." };
      }
      if (!seenHidden[trimmedHidden]) {
        seenHidden[trimmedHidden] = true;
        cleanHidden.push(trimmedHidden);
      }
    }
    base.hiddenPremierePresets = cleanHidden;
  }

  if (Object.prototype.hasOwnProperty.call(body, "premierePresetAliases")) {
    if (!body.premierePresetAliases || typeof body.premierePresetAliases !== "object" || Array.isArray(body.premierePresetAliases)) {
      return { ok: false, error: "premierePresetAliases deve ser um objeto." };
    }
    var aKeys = Object.keys(body.premierePresetAliases);
    if (aKeys.length > 500) {
      return { ok: false, error: "Limite máximo de 500 aliases de presets excedido." };
    }
    var cleanAliases = {};
    for (var ai = 0; ai < aKeys.length; ai++) {
      var ak = aKeys[ai];
      if (!ak || ak.indexOf("\0") !== -1 || ak.length > 160) {
        return { ok: false, error: "Chave inválida em premierePresetAliases." };
      }
      var avRaw = body.premierePresetAliases[ak];
      if (avRaw === null || avRaw === undefined || avRaw === "") continue;
      if (typeof avRaw !== "string" || avRaw.indexOf("\0") !== -1) {
        return { ok: false, error: "Valor inválido em premierePresetAliases." };
      }
      var avTrim = avRaw.trim();
      if (!avTrim) continue;
      if (avTrim.length > 120) {
        return { ok: false, error: "Nome de preset excede o limite de 120 caracteres." };
      }
      cleanAliases[ak] = avTrim;
    }
    base.premierePresetAliases = cleanAliases;
  } else if (!base.premierePresetAliases || typeof base.premierePresetAliases !== "object" || Array.isArray(base.premierePresetAliases)) {
    base.premierePresetAliases = {};
  }

  if (Object.prototype.hasOwnProperty.call(body, "snapshot")) {
    if (!body.snapshot || typeof body.snapshot !== "object" || Array.isArray(body.snapshot)) {
      return { ok: false, error: "Seção snapshot inválida." };
    }
    var nextSnap = Object.assign({}, base.snapshot);
    if (Object.prototype.hasOwnProperty.call(body.snapshot, "autoImport")) {
      nextSnap.autoImport = Boolean(body.snapshot.autoImport);
    }
    if (Object.prototype.hasOwnProperty.call(body.snapshot, "autoCreateBin")) {
      nextSnap.autoCreateBin = Boolean(body.snapshot.autoCreateBin);
    }
    if (Object.prototype.hasOwnProperty.call(body.snapshot, "binName")) {
      nextSnap.binName = String(body.snapshot.binName || "_Snapshots").trim() || "_Snapshots";
    }
    if (Object.prototype.hasOwnProperty.call(body.snapshot, "pattern")) {
      nextSnap.pattern = String(body.snapshot.pattern || "{Sequencia}_{Timecode}").trim() || "{Sequencia}_{Timecode}";
    }
    if (Object.prototype.hasOwnProperty.call(body.snapshot, "format")) {
      var sfmt = String(body.snapshot.format || "png").toLowerCase();
      if (sfmt !== "png" && sfmt !== "jpg") {
        return { ok: false, error: "Formato de snapshot inválido (use png ou jpg)." };
      }
      nextSnap.format = sfmt;
    }
    if (Object.prototype.hasOwnProperty.call(body.snapshot, "outputDir")) {
      var dirCheck = validateSnapshotDir(body.snapshot.outputDir);
      if (!dirCheck.ok) return dirCheck;
      nextSnap.outputDir = dirCheck.value;
    }
    base.snapshot = nextSnap;
  }

  return { ok: true, value: base };
}

function validateHubConfig(body, currentHubConfig) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Configuração do HUB deve ser um objeto." };
  }
  var base = currentHubConfig ? Object.assign({}, currentHubConfig) : defaultHubConfig();
  if (Object.prototype.hasOwnProperty.call(body, "activeTheme")) {
    var safeTheme = sanitizeId(body.activeTheme);
    if (!safeTheme) {
      return { ok: false, error: "ID de tema inválido." };
    }
    base.activeTheme = safeTheme;
  }
  if (Object.prototype.hasOwnProperty.call(body, "themeOverrides")) {
    if (!body.themeOverrides || typeof body.themeOverrides !== "object" || Array.isArray(body.themeOverrides)) {
      return { ok: false, error: "themeOverrides deve ser um objeto." };
    }
    var cleanOv = {};
    var keys = Object.keys(body.themeOverrides);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!ALLOWED_OVERRIDE_KEYS[k]) continue;
      var raw = body.themeOverrides[k];
      if (typeof raw !== "string") continue;
      var v = raw.trim();
      if (!v || v.length > 260) continue;
      if (v.indexOf("\0") !== -1 || v.indexOf(";") !== -1 || v.indexOf("{") !== -1 || v.indexOf("}") !== -1) {
        return { ok: false, error: "Valor de tema inválido para '" + k + "'." };
      }
      if (/url\s*\(|expression\s*\(|@import|javascript:/i.test(v)) {
        return { ok: false, error: "Valor de tema proibido para '" + k + "'." };
      }
      if (IMAGE_OVERRIDE_KEYS[k]) {
        if (v !== "none") {
          var cleanImg = sanitizeRelativeAssetPath(v);
          if (!cleanImg) {
            return { ok: false, error: "Caminho de imagem de tema inválido para '" + k + "'." };
          }
          v = cleanImg;
        }
      }
      cleanOv[k] = v;
    }
    base.themeOverrides = cleanOv;
  }
  base.updatedAt = new Date().toISOString();
  return { ok: true, value: base };
}

function validateSlots(slotsObj) {
  if (!slotsObj || typeof slotsObj !== "object" || Array.isArray(slotsObj)) {
    return { ok: false, error: "Slots deve ser um objeto." };
  }
  if (!Array.isArray(slotsObj.banks) || slotsObj.banks.length < 1 || slotsObj.banks.length > MAX_BANKS) {
    return { ok: false, error: "Use entre 1 e " + MAX_BANKS + " bancos." };
  }
  var cleanBanks = [];
  var totalSlots = 0;
  for (var bi = 0; bi < slotsObj.banks.length; bi++) {
    var bank = slotsObj.banks[bi];
    if (!bank || typeof bank !== "object" || Array.isArray(bank) || !Array.isArray(bank.slots) || bank.slots.length < 1) {
      return { ok: false, error: "Cada banco deve ser um objeto contendo pelo menos 1 slot." };
    }
    totalSlots += bank.slots.length;
    if (totalSlots > MAX_TOTAL_SLOTS) {
      return { ok: false, error: "Limite máximo excedido: no máximo " + MAX_TOTAL_SLOTS + " slots no total." };
    }
    var cleanSlots = [];
    for (var si = 0; si < bank.slots.length; si++) {
      var sl = bank.slots[si];
      if (!sl || typeof sl !== "object" || Array.isArray(sl)) {
        return { ok: false, error: "Slot inválido no banco " + (bi + 1) + ", posição " + (si + 1) + "." };
      }
      var stype = String(sl.type || "EMPTY");
      if (!ALLOWED_SLOT_TYPES[stype]) {
        return { ok: false, error: "Tipo de slot inválido: " + stype };
      }
      var cleanBg = "";
      if (sl.bgImage) {
        var img = sanitizeRelativeAssetPath(String(sl.bgImage));
        if (!img) {
          return { ok: false, error: "Imagem de fundo inválida no banco " + (bi + 1) + ", slot " + (si + 1) + "." };
        }
        cleanBg = img;
      }
      cleanSlots.push({
        code: String(sl.code || ("SL" + (si + 1))).slice(0, 4),
        type: stype,
        mediaType: sl.mediaType === "audio" ? "audio" : "video",
        targetId: String(sl.targetId || ""),
        label: String(sl.label || ""),
        bgImage: cleanBg
      });
    }
    cleanBanks.push({
      name: String(bank.name || ("Banco " + (bi + 1))).slice(0, 32),
      slots: cleanSlots
    });
  }
  if (totalSlots < 1) {
    return { ok: false, error: "Mantenha pelo menos 1 slot." };
  }
  return { ok: true, value: { banks: cleanBanks } };
}

function defaultKeybinds() {
  return { enabled: true, items: [] };
}

function validateKeybindTrigger(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Atalho deve ser texto." };
  }
  var trimmed = raw.trim();
  if (!trimmed || trimmed.length > 40 || trimmed.indexOf("\0") !== -1) {
    return { ok: false, error: "Atalho inválido." };
  }
  var parts = trimmed.split("+");
  var hasCtrl = false;
  var hasAlt = false;
  var hasShift = false;
  var trigger = "";
  var triggerKind = ""; // safe_bare | wheel | mod_key

  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim().toLowerCase();
    if (!p) return { ok: false, error: "Atalho malformado." };
    if (p === "ctrl" || p === "control") hasCtrl = true;
    else if (p === "alt") hasAlt = true;
    else if (p === "shift") hasShift = true;
    else if (trigger) return { ok: false, error: "Informe apenas uma tecla ou botão principal." };
    else if (p === "mouseleft" || p === "mouseright" || p === "lbutton" || p === "rbutton") {
      return { ok: false, error: "Clique esquerdo/direito não podem ser vinculados." };
    } else if (p === "mouse4" || p === "xbutton1") {
      trigger = "Mouse4"; triggerKind = "safe_bare";
    } else if (p === "mouse5" || p === "xbutton2") {
      trigger = "Mouse5"; triggerKind = "safe_bare";
    } else if (p === "mousemiddle" || p === "mbutton" || p === "middleclick") {
      trigger = "MouseMiddle"; triggerKind = "safe_bare";
    } else if (p === "wheelup" || p === "scrollup") {
      trigger = "WheelUp"; triggerKind = "wheel";
    } else if (p === "wheeldown" || p === "scrolldown") {
      trigger = "WheelDown"; triggerKind = "wheel";
    } else if (/^f([1-9]|1[0-2])$/.test(p)) {
      trigger = p.toUpperCase(); triggerKind = "safe_bare";
    } else if (/^(numpad|num)([0-9])$/.test(p)) {
      trigger = "Numpad" + p.slice(-1); triggerKind = "safe_bare";
    } else if (p === "space" || p === "espaco" || p === "espaço") {
      trigger = "Space"; triggerKind = "mod_key";
    } else if (/^[a-z0-9]$/.test(p)) {
      trigger = p.toUpperCase(); triggerKind = "mod_key";
    } else {
      return { ok: false, error: "Tecla ou botão não suportado: " + parts[i].trim() };
    }
  }

  if (!trigger) {
    return { ok: false, error: "Informe uma tecla (F1–F12, Numpad, Ctrl/Alt+tecla) ou botão do mouse (Mouse4, Mouse5, Meio)." };
  }
  if (triggerKind === "wheel" && !hasCtrl && !hasAlt && !hasShift) {
    return { ok: false, error: "Scroll do mouse exige Ctrl, Alt ou Shift para não atrapalhar o zoom/rolagem." };
  }
  if (triggerKind === "mod_key" && !hasCtrl && !hasAlt) {
    return { ok: false, error: "Teclas comuns exigem Ctrl ou Alt para não atrapalhar a digitação no Premiere." };
  }

  var canonical = [];
  if (hasCtrl) canonical.push("Ctrl");
  if (hasAlt) canonical.push("Alt");
  if (hasShift) canonical.push("Shift");
  canonical.push(trigger);
  return { ok: true, value: canonical.join("+") };
}

function validateKeybinds(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: "Atalhos devem ser um objeto JSON." };
  }
  var enabled = obj.enabled === undefined ? true : obj.enabled;
  if (typeof enabled !== "boolean") {
    return { ok: false, error: "'enabled' deve ser booleano." };
  }
  if (!Array.isArray(obj.items)) {
    return { ok: false, error: "Lista 'items' de atalhos inválida." };
  }
  if (obj.items.length > MAX_KEYBINDS) {
    return { ok: false, error: "Limite máximo de " + MAX_KEYBINDS + " atalhos." };
  }
  var cleanItems = [];
  var seenBindings = {};
  for (var i = 0; i < obj.items.length; i++) {
    var it = obj.items[i];
    if (!it || typeof it !== "object" || Array.isArray(it)) {
      return { ok: false, error: "Atalho #" + (i + 1) + " inválido." };
    }
    var id = sanitizeId(it.id || ("kb-" + i));
    if (!id) {
      return { ok: false, error: "ID inválido no atalho #" + (i + 1) + "." };
    }
    var bCheck = validateKeybindTrigger(it.binding);
    if (!bCheck.ok) {
      return { ok: false, error: "Atalho #" + (i + 1) + ": " + bCheck.error };
    }
    var itemEnabled = it.enabled === undefined ? true : it.enabled;
    if (typeof itemEnabled !== "boolean") {
      return { ok: false, error: "Atalho #" + (i + 1) + ": 'enabled' deve ser booleano." };
    }
    var bKey = bCheck.value.toLowerCase();
    if (itemEnabled) {
      if (seenBindings[bKey]) {
        return { ok: false, error: "Atalho duplicado: '" + bCheck.value + "' já está vinculado a outra ação ativa." };
      }
      seenBindings[bKey] = true;
    }
    var actType = String(it.type || "");
    if (!ALLOWED_KEYBIND_ACTION_TYPES[actType]) {
      return { ok: false, error: "Atalho #" + (i + 1) + ": tipo de ação inválido (" + actType + ")." };
    }
    var targetChk = validateSafeText(it.targetId, "Ação do atalho", 160, true);
    if (!targetChk.ok) return targetChk;
    var labelChk = validateSafeText(it.label || it.name || targetChk.value, "Nome do atalho", 120, true);
    if (!labelChk.ok) return labelChk;
    cleanItems.push({
      id: id,
      binding: bCheck.value,
      enabled: itemEnabled,
      type: actType,
      mediaType: it.mediaType === "audio" ? "audio" : "video",
      targetId: targetChk.value,
      label: labelChk.value,
      name: labelChk.value
    });
  }
  return { ok: true, value: { enabled: enabled, items: cleanItems } };
}

function defaultMacroAdjustment() {
  return {
    durationMode: "clip",
    durationValue: 15,
    durationUnit: "frames",
    durationTimecode: "",
    align: "clip_start",
    scope: "per_clip",
    fallbackToClip: false
  };
}

function validateSafeText(val, fieldLabel, maxLen, required) {
  if (val === undefined || val === null) {
    if (required) return { ok: false, error: fieldLabel + " é obrigatório." };
    return { ok: true, value: "" };
  }
  if (typeof val !== "string") {
    return { ok: false, error: fieldLabel + " deve ser texto." };
  }
  if (val.indexOf("\0") !== -1) {
    return { ok: false, error: fieldLabel + " contém caractere nulo inválido." };
  }
  var trimmed = val.trim();
  if (required && !trimmed) {
    return { ok: false, error: fieldLabel + " não pode ficar vazio." };
  }
  if (trimmed.length > maxLen) {
    return { ok: false, error: fieldLabel + " excede o limite de " + maxLen + " caracteres." };
  }
  return { ok: true, value: trimmed };
}

function validateMacroStep(rawStep, index) {
  var prefix = "Etapa #" + (index + 1) + ": ";
  if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) {
    return { ok: false, error: prefix + "deve ser um objeto." };
  }
  var stype = rawStep.type;
  if (typeof stype !== "string" || !stype) {
    return { ok: false, error: prefix + "tipo inválido." };
  }
  var enabled = true;
  if (rawStep.enabled !== undefined) {
    if (typeof rawStep.enabled !== "boolean") {
      return { ok: false, error: prefix + "'enabled' deve ser booleano." };
    }
    enabled = rawStep.enabled;
  }

  if (stype === "applyEffect") {
    var effMedia = rawStep.mediaType === undefined ? "video" : rawStep.mediaType;
    if (effMedia !== "video" && effMedia !== "audio") {
      return { ok: false, error: prefix + "mediaType inválido (use 'video' ou 'audio')." };
    }
    var mChk = validateSafeText(rawStep.matchName, prefix + "matchName", 160, false);
    if (!mChk.ok) return mChk;
    var dChk = validateSafeText(rawStep.displayName, prefix + "displayName", 160, false);
    if (!dChk.ok) return dChk;
    var nChk = validateSafeText(rawStep.name, prefix + "name", 160, false);
    if (!nChk.ok) return nChk;
    if (!mChk.value && !dChk.value && !nChk.value) {
      return { ok: false, error: prefix + "informe matchName ou displayName do efeito." };
    }
    return {
      ok: true,
      value: {
        type: "applyEffect",
        mediaType: effMedia,
        matchName: mChk.value || dChk.value || nChk.value,
        displayName: dChk.value || nChk.value || mChk.value,
        name: nChk.value || dChk.value || mChk.value,
        enabled: enabled
      }
    };
  }

  if (stype === "applyPreset") {
    var pSource = rawStep.presetSource === undefined ? "premiere" : rawStep.presetSource;
    if (pSource !== "premiere" && pSource !== "custom") {
      return { ok: false, error: prefix + "presetSource inválido (use 'premiere' ou 'custom')." };
    }
    var pMedia = rawStep.mediaType === undefined ? "video" : rawStep.mediaType;
    if (pMedia !== "video" && pMedia !== "audio") {
      return { ok: false, error: prefix + "mediaType inválido (use 'video' ou 'audio')." };
    }
    var ptChk = validateSafeText(rawStep.targetId, prefix + "targetId", 160, false);
    if (!ptChk.ok) return ptChk;
    var pnChk = validateSafeText(rawStep.name, prefix + "name", 160, false);
    if (!pnChk.ok) return pnChk;
    if (!ptChk.value && !pnChk.value) {
      return { ok: false, error: prefix + "informe targetId ou name do preset." };
    }
    return {
      ok: true,
      value: {
        type: "applyPreset",
        presetSource: pSource,
        targetId: ptChk.value,
        name: pnChk.value || ptChk.value,
        mediaType: pMedia,
        enabled: enabled
      }
    };
  }

  if (stype === "applyTransition") {
    var trMedia = rawStep.mediaType === undefined ? "video" : rawStep.mediaType;
    if (trMedia !== "video" && trMedia !== "audio") {
      return { ok: false, error: prefix + "mediaType inválido (use 'video' ou 'audio')." };
    }
    var trName = validateSafeText(rawStep.name, prefix + "nome da transição", 160, true);
    if (!trName.ok) return trName;
    var trPos = rawStep.position === undefined ? "start" : rawStep.position;
    if (typeof trPos !== "string" || !ALLOWED_TRANS_POSITIONS[trPos]) {
      return { ok: false, error: prefix + "posição de transição inválida." };
    }
    var trFramesRaw = rawStep.durationFrames === undefined ? 8 : rawStep.durationFrames;
    if (typeof trFramesRaw !== "number" || !isFinite(trFramesRaw) || Math.floor(trFramesRaw) !== trFramesRaw || trFramesRaw < 1 || trFramesRaw > 3600) {
      return { ok: false, error: prefix + "durationFrames deve ser inteiro entre 1 e 3600." };
    }
    return {
      ok: true,
      value: {
        type: "applyTransition",
        mediaType: trMedia,
        name: trName.value,
        position: trPos,
        durationFrames: trFramesRaw,
        enabled: enabled
      }
    };
  }

  if (stype === "setMotion") {
    var prop = rawStep.property;
    if (typeof prop !== "string" || !Object.prototype.hasOwnProperty.call(MOTION_PROP_RANGES, prop)) {
      return { ok: false, error: prefix + "propriedade de movimento inválida (use Scale, Opacity ou Rotation)." };
    }
    var range = MOTION_PROP_RANGES[prop];
    var mVal = rawStep.value;
    if (typeof mVal !== "number" || !isFinite(mVal) || mVal < range.min || mVal > range.max) {
      return { ok: false, error: prefix + prop + " deve ser número entre " + range.min + " e " + range.max + "." };
    }
    return {
      ok: true,
      value: {
        type: "setMotion",
        property: prop,
        value: mVal,
        enabled: enabled
      }
    };
  }

  if (stype === "setColorLabel") {
    var cIdx = rawStep.colorIndex;
    if (typeof cIdx !== "number" || !isFinite(cIdx) || Math.floor(cIdx) !== cIdx || cIdx < 0 || cIdx > 15) {
      return { ok: false, error: prefix + "colorIndex deve ser inteiro entre 0 e 15." };
    }
    return {
      ok: true,
      value: {
        type: "setColorLabel",
        colorIndex: cIdx,
        enabled: enabled
      }
    };
  }

  if (stype === "addMarker") {
    var mkName = validateSafeText(rawStep.name, prefix + "nome do marcador", 100, false);
    if (!mkName.ok) return mkName;
    var mkComm = validateSafeText(rawStep.comments, prefix + "comentário do marcador", 300, false);
    if (!mkComm.ok) return mkComm;
    return {
      ok: true,
      value: {
        type: "addMarker",
        name: mkName.value || "Augustinus",
        comments: mkComm.value,
        enabled: enabled
      }
    };
  }

  if (stype === "adjustmentLayer") {
    var lblChk = validateSafeText(rawStep.label, prefix + "label", 120, false);
    if (!lblChk.ok) return lblChk;
    return {
      ok: true,
      value: {
        type: "adjustmentLayer",
        label: lblChk.value || "Usar Camada de Ajuste sobre o clipe",
        enabled: enabled
      }
    };
  }

  return { ok: false, error: prefix + "tipo de etapa não suportado: " + stype };
}

function validateMacro(rawMacro) {
  if (!rawMacro || typeof rawMacro !== "object" || Array.isArray(rawMacro)) {
    return { ok: false, error: "Macro deve ser um objeto." };
  }
  var safeId = sanitizeId(rawMacro.id);
  if (!safeId) {
    return { ok: false, error: "ID de macro inválido." };
  }
  var nameChk = validateSafeText(rawMacro.name, "Nome da macro", 80, true);
  if (!nameChk.ok) return nameChk;
  var descChk = validateSafeText(rawMacro.description, "Descrição da macro", 240, false);
  if (!descChk.ok) return descChk;

  if (!Array.isArray(rawMacro.steps)) {
    return { ok: false, error: "Macro '" + nameChk.value + "': 'steps' deve ser uma lista." };
  }
  if (rawMacro.steps.length > MAX_MACRO_STEPS) {
    return { ok: false, error: "Macro '" + nameChk.value + "': máximo de " + MAX_MACRO_STEPS + " etapas." };
  }

  var cleanSteps = [];
  var hasEnabledLegacyAdj = false;
  for (var i = 0; i < rawMacro.steps.length; i++) {
    var stChk = validateMacroStep(rawMacro.steps[i], i);
    if (!stChk.ok) return stChk;
    cleanSteps.push(stChk.value);
    if (stChk.value.type === "adjustmentLayer" && stChk.value.enabled) {
      hasEnabledLegacyAdj = true;
    }
  }

  var targetMode = rawMacro.targetMode;
  if (targetMode === undefined || targetMode === null || targetMode === "") {
    targetMode = hasEnabledLegacyAdj ? "adjustment" : "clip";
  } else if (typeof targetMode !== "string" || !ALLOWED_MACRO_TARGETS[targetMode]) {
    return { ok: false, error: "targetMode inválido (use 'clip' ou 'adjustment')." };
  }

  var adj = defaultMacroAdjustment();
  if (rawMacro.adjustment !== undefined && rawMacro.adjustment !== null) {
    if (typeof rawMacro.adjustment !== "object" || Array.isArray(rawMacro.adjustment)) {
      return { ok: false, error: "Configuração 'adjustment' da macro deve ser um objeto." };
    }
    var ra = rawMacro.adjustment;
    if (ra.durationMode !== undefined) {
      if (typeof ra.durationMode !== "string" || !ALLOWED_ADJ_DURATION_MODES[ra.durationMode]) {
        return { ok: false, error: "durationMode inválido (use 'clip' ou 'fixed')." };
      }
      adj.durationMode = ra.durationMode;
    }
    if (ra.durationUnit !== undefined) {
      if (typeof ra.durationUnit !== "string" || !ALLOWED_ADJ_UNITS[ra.durationUnit]) {
        return { ok: false, error: "durationUnit inválido (use 'frames', 'seconds' ou 'timecode')." };
      }
      adj.durationUnit = ra.durationUnit;
    }
    if (adj.durationUnit === "timecode") {
      var tcRaw = typeof ra.durationTimecode === "string" ? ra.durationTimecode.trim() : "";
      if (!TIMECODE_RE.test(tcRaw)) {
        return { ok: false, error: "durationTimecode deve estar no formato HH:MM:SS:FF (ex: 00:00:01:05)." };
      }
      var tcParts = tcRaw.split(":");
      var tcH = Number(tcParts[0]);
      var tcM = Number(tcParts[1]);
      var tcS = Number(tcParts[2]);
      var tcF = Number(tcParts[3]);
      if (tcH > 6 || tcM >= 60 || tcS >= 60 || tcF >= 100) {
        return { ok: false, error: "durationTimecode fora da faixa permitida (máximo 06:00:00:00)." };
      }
      if (tcH === 6 && (tcM > 0 || tcS > 0 || tcF > 0)) {
        return { ok: false, error: "durationTimecode excede o limite de 06:00:00:00." };
      }
      if (tcH === 0 && tcM === 0 && tcS === 0 && tcF === 0) {
        return { ok: false, error: "durationTimecode deve ser maior que 00:00:00:00." };
      }
      adj.durationTimecode = tcRaw;
      adj.durationValue = Math.max(1, tcH * 3600 + tcM * 60 + tcS);
    } else if (ra.durationValue !== undefined) {
      var maxDur = adj.durationUnit === "seconds" ? 21600 : 36000;
      if (typeof ra.durationValue !== "number" || !isFinite(ra.durationValue) || ra.durationValue <= 0 || ra.durationValue > maxDur) {
        return { ok: false, error: "durationValue deve ser número entre >0 e " + maxDur + " (" + adj.durationUnit + ")." };
      }
      adj.durationValue = ra.durationValue;
    }
    if (ra.align !== undefined) {
      if (typeof ra.align !== "string" || !ALLOWED_ADJ_ALIGNS[ra.align]) {
        return { ok: false, error: "align inválido." };
      }
      adj.align = ra.align;
    }
    if (ra.scope !== undefined) {
      if (typeof ra.scope !== "string" || !ALLOWED_ADJ_SCOPES[ra.scope]) {
        return { ok: false, error: "scope inválido." };
      }
      adj.scope = ra.scope;
    }
    if (ra.fallbackToClip !== undefined) {
      if (typeof ra.fallbackToClip !== "boolean") {
        return { ok: false, error: "fallbackToClip deve ser booleano." };
      }
      adj.fallbackToClip = ra.fallbackToClip;
    }
  }

  var layerTemplate = null;
  if (targetMode === "layer_template") {
    var rlt = rawMacro.layerTemplate;
    if (!rlt || typeof rlt !== "object" || Array.isArray(rlt)) {
      return { ok: false, error: "Configuração 'layerTemplate' é obrigatória para macros de camada exata." };
    }
    var ltKind = String(rlt.kind || "prproj");
    if (!ALLOWED_LAYER_TEMPLATE_KINDS[ltKind]) {
      return { ok: false, error: "Tipo de template de camada inválido (use 'prproj' ou 'mogrt')." };
    }
    var ltClipName = validateSafeText(rlt.clipName || nameChk.value, "Nome da camada", 120, true);
    if (!ltClipName.ok) return ltClipName;
    var ltDurSec = rlt.durationSec === undefined ? 5 : Number(rlt.durationSec);
    if (isNaN(ltDurSec) || !isFinite(ltDurSec) || ltDurSec <= 0 || ltDurSec > 21600) {
      return { ok: false, error: "durationSec de layerTemplate deve ser entre >0 e 21600." };
    }
    var ltDurMode = String(rlt.durationMode || "original");
    if (!ALLOWED_LAYER_DURATION_MODES[ltDurMode]) {
      return { ok: false, error: "durationMode de layerTemplate inválido (use 'original', 'clip' ou 'fixed')." };
    }
    var ltAlign = String(rlt.align || "playhead");
    if (!ALLOWED_ADJ_ALIGNS[ltAlign]) {
      return { ok: false, error: "align de layerTemplate inválido." };
    }
    var ltScope = String(rlt.scope || "single");
    if (!ALLOWED_LAYER_SCOPES[ltScope]) {
      return { ok: false, error: "scope de layerTemplate inválido (use 'single' ou 'per_clip')." };
    }
    if (ltKind === "prproj") {
      var tplFile = String(rlt.templateFile || "").trim();
      if (!SAFE_TEMPLATE_FILE_RE.test(tplFile) || tplFile.indexOf("..") !== -1) {
        return { ok: false, error: "Nome de arquivo templateFile inválido (deve ser *.prproj simples)." };
      }
      var tplSeqChk = validateSafeText(rlt.templateSeqName || nameChk.value, "Nome da sequência modelo", 80, true);
      if (!tplSeqChk.ok) return tplSeqChk;
      // Macros antigas não têm a contagem: valem 1 camada
      var ltCount = rlt.layerCount === undefined ? 1 : Number(rlt.layerCount);
      if (Math.floor(ltCount) !== ltCount || ltCount < 1 || ltCount > MAX_TEMPLATE_LAYERS) {
        return { ok: false, error: "layerCount de layerTemplate deve ser inteiro entre 1 e " + MAX_TEMPLATE_LAYERS + "." };
      }
      var ltAudio = rlt.audioCount === undefined ? 0 : Number(rlt.audioCount);
      if (Math.floor(ltAudio) !== ltAudio || ltAudio < 0 || ltAudio > MAX_TEMPLATE_LAYERS) {
        return { ok: false, error: "audioCount de layerTemplate deve ser inteiro entre 0 e " + MAX_TEMPLATE_LAYERS + "." };
      }
      var ltTracks = rlt.trackCount === undefined ? ltCount : Number(rlt.trackCount);
      var ltAudioTracks = rlt.audioTrackCount === undefined ? ltAudio : Number(rlt.audioTrackCount);
      if (Math.floor(ltTracks) !== ltTracks || ltTracks < 1 || ltTracks > ltCount ||
          Math.floor(ltAudioTracks) !== ltAudioTracks || ltAudioTracks < 0 || ltAudioTracks > ltAudio) {
        return { ok: false, error: "Número de trilhas de layerTemplate inválido." };
      }
      // "layers": cada camada volta solta na timeline; "nest": tudo num bloco só, como nas macros antigas
      var ltInsert = rlt.insertAs === undefined ? "nest" : rlt.insertAs;
      if (ltInsert !== "nest" && ltInsert !== "layers") {
        return { ok: false, error: "insertAs de layerTemplate inválido (use 'layers' ou 'nest')." };
      }
      layerTemplate = {
        kind: "prproj",
        layerCount: ltCount,
        audioCount: ltAudio,
        trackCount: ltTracks,
        audioTrackCount: ltAudioTracks,
        insertAs: ltInsert,
        templateFile: tplFile,
        templateSeqName: tplSeqChk.value,
        clipName: ltClipName.value,
        durationSec: ltDurSec,
        durationMode: ltDurMode,
        align: ltAlign,
        scope: ltScope
      };
    } else {
      var mogrtCheck = security.validateCommonPath(String(rlt.mogrtPath || "").trim());
      if (!mogrtCheck.ok || path.extname(mogrtCheck.path).toLowerCase() !== ".mogrt") {
        return { ok: false, error: "Caminho de arquivo .mogrt inválido." };
      }
      layerTemplate = {
        kind: "mogrt",
        mogrtPath: mogrtCheck.path,
        clipName: ltClipName.value,
        durationSec: ltDurSec,
        durationMode: ltDurMode,
        align: ltAlign,
        scope: ltScope
      };
    }
  }

  return {
    ok: true,
    value: {
      id: safeId,
      name: nameChk.value,
      description: descChk.value,
      targetMode: targetMode,
      adjustment: adj,
      layerTemplate: layerTemplate,
      steps: cleanSteps
    }
  };
}

function validateMacros(macrosObj) {
  if (!macrosObj || typeof macrosObj !== "object" || Array.isArray(macrosObj)) {
    return { ok: false, error: "Macros deve ser um objeto." };
  }
  if (!Array.isArray(macrosObj.items)) {
    return { ok: false, error: "Lista 'items' de macros inválida." };
  }
  if (macrosObj.items.length > MAX_MACROS) {
    return { ok: false, error: "Limite máximo de " + MAX_MACROS + " macros excedido." };
  }
  var cleanItems = [];
  for (var i = 0; i < macrosObj.items.length; i++) {
    var mChk = validateMacro(macrosObj.items[i]);
    if (!mChk.ok) {
      return { ok: false, error: "Macro #" + (i + 1) + ": " + mChk.error };
    }
    cleanItems.push(mChk.value);
  }
  return { ok: true, value: { items: cleanItems } };
}

function makeUniqueId(id, taken) {
  if (!Object.prototype.hasOwnProperty.call(taken, "id:" + id)) return id;
  var n = 2;
  while (Object.prototype.hasOwnProperty.call(taken, "id:" + id + "-" + n)) n++;
  return id + "-" + n;
}

function validatePresets(presetsObj) {
  if (!presetsObj || typeof presetsObj !== "object" || !Array.isArray(presetsObj.items)) {
    return { ok: false, error: "Lista 'items' de presets inválida." };
  }
  if (presetsObj.items.length > MAX_PRESETS) {
    return { ok: false, error: "Limite de " + MAX_PRESETS + " presets excedido." };
  }
  var seen = {};
  var cleanItems = [];
  for (var i = 0; i < presetsObj.items.length; i++) {
    var item = presetsObj.items[i];
    var label = "Preset #" + (i + 1);
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: label + " deve ser um objeto." };
    }
    if (Object.prototype.hasOwnProperty.call(item, "__proto__")) {
      return { ok: false, error: label + " contém chave proibida." };
    }
    if (typeof item.id !== "string" || !item.id.trim() || item.id.length > 200 || item.id.indexOf("\0") !== -1) {
      return { ok: false, error: label + " tem id inválido." };
    }
    if (typeof item.name !== "string" || !item.name.trim() || item.name.length > 300 || item.name.indexOf("\0") !== -1) {
      return { ok: false, error: label + " tem nome inválido." };
    }
    if (item.components !== undefined && !Array.isArray(item.components)) {
      return { ok: false, error: label + " tem lista de efeitos inválida." };
    }
    // Bibliotecas antigas podem ter ids repetidos (reimportação): separa em vez de recusar
    var uniqueId = makeUniqueId(item.id, seen);
    seen["id:" + uniqueId] = true;
    cleanItems.push(uniqueId === item.id ? item : Object.assign({}, item, { id: uniqueId }));
  }
  return { ok: true, value: { items: cleanItems } };
}

function getDefaultHubRoot() {
  if (process.env.TTM_TEST_HUB_ROOT && typeof process.env.TTM_TEST_HUB_ROOT === "string" && process.env.TTM_TEST_HUB_ROOT.trim()) {
    return process.env.TTM_TEST_HUB_ROOT.trim();
  }
  var appData = process.env.APPDATA;
  if (appData && typeof appData === "string" && appData.trim()) {
    return path.join(appData, "TotusTuusMariaeHub");
  }
  return path.join(os.homedir(), ".totus-tuus-mariae-hub");
}

function getDefaultMogrtDir() {
  if (process.env.NODE_TEST_CONTEXT || process.env.TTM_IS_TEST === "1") {
    if (process.env.TTM_TEST_HOME_DIR && process.env.TTM_TEST_HOME_DIR.trim()) {
      return path.join(process.env.TTM_TEST_HOME_DIR.trim(), "Motion Graphics Templates");
    }
    return path.join(getDefaultHubRoot(), "mogrt-templates");
  }
  var appData = process.env.APPDATA;
  if (appData && typeof appData === "string" && appData.trim()) {
    return path.join(appData, "Adobe", "Common", "Motion Graphics Templates");
  }
  return path.join(os.homedir(), "Documents", "Adobe", "Common", "Motion Graphics Templates");
}

function assertSafeTestRoot(hubRoot) {
  var inTest = Boolean(process.env.NODE_TEST_CONTEXT || process.env.TTM_IS_TEST === "1");
  if (!inTest) return;
  var resolvedRoot = path.resolve(String(hubRoot || "")).toLowerCase();
  var resolvedTmp = path.resolve(os.tmpdir()).toLowerCase();
  var tmpPrefix = resolvedTmp.endsWith(path.sep) ? resolvedTmp : (resolvedTmp + path.sep);
  if (resolvedRoot !== resolvedTmp && resolvedRoot.indexOf(tmpPrefix) !== 0) {
    throw new Error(
      "FATAL TEST ISOLATION GUARD: Tentativa bloqueada de acessar dados reais do usuário durante testes (" +
      hubRoot + "). Use sempre os.tmpdir() e process.env.APPDATA/TTM_TEST_HUB_ROOT."
    );
  }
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
    mogrtDefaultDir: getDefaultMogrtDir(),
    defaultKeyframeMode: "anchor_in",
    bakeBezier: false,
    applyToAdjustmentLayer: false,
    keepManagerOnTop: true,
    smartPremiereUndo: true,
    hiddenPremierePresets: [],
    premierePresetAliases: {},
    transitionDurationFrames: 8
  };
}

function defaultMacros() {
  return [
    {
      id: "macro-adj-blur",
      name: "Camada de Ajuste + Blur",
      description: "Cria ou reaproveita uma Camada de Ajuste e aplica Gaussian Blur",
      targetMode: "adjustment",
      adjustment: defaultMacroAdjustment(),
      steps: [
        { type: "applyEffect", mediaType: "video", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", name: "Gaussian Blur", enabled: true },
        { type: "applyTransition", mediaType: "video", name: "Cross Dissolve", position: "start", durationFrames: 8, enabled: false }
      ]
    }
  ];
}

function createStorage(options) {
  var opts = options || {};
  var hubRoot = opts.baseDir || getDefaultHubRoot();
  assertSafeTestRoot(hubRoot);
  var pluginId = sanitizeId(opts.pluginId || "com.totustuusmariae.augustinus");
  if (!pluginId) {
    throw new Error("Invalid pluginId for storage");
  }

  var dataDir = path.join(hubRoot, "data", pluginId);
  var backupsDir = path.join(dataDir, ".backups");
  var layerTemplatesDir = path.join(dataDir, "layer-templates");
  var userThemesDir = path.join(hubRoot, "themes");
  var logsDir = path.join(hubRoot, "logs");

  ensureDir(hubRoot);
  ensureDir(dataDir);
  ensureDir(backupsDir);
  ensureDir(layerTemplatesDir);
  ensureDir(userThemesDir);
  ensureDir(logsDir);

  // .backups guarda as versões anteriores de cada arquivo do usuário (a fila de presets é transitória)
  var jsonIo = safeJson.createSafeJsonIo({
    getBackupDir: function (filePath) {
      if (path.basename(filePath) === "pending-premiere-presets.json") return "";
      return path.dirname(filePath) === hubRoot ? path.join(hubRoot, ".backups") : backupsDir;
    }
  });

  function resolveFile(scope, fileName) {
    var safeName = sanitizeId(fileName);
    if (!safeName) throw new Error("Invalid storage file name");
    if (scope === "hub") return path.join(hubRoot, safeName);
    return path.join(dataDir, safeName);
  }

  function readJson(scope, fileName, fallbackFactory) {
    return jsonIo.read(resolveFile(scope, fileName), fallbackFactory);
  }

  function writeJson(scope, fileName, data, force) {
    return jsonIo.write(resolveFile(scope, fileName), data, { skipIfSame: !force });
  }

  function assertReadable(scope, fileName) {
    if (jsonIo.isBlocked(resolveFile(scope, fileName))) {
      var err = new Error("Backup cancelado: " + fileName + " está em uso por outro programa. Tente novamente em alguns segundos.");
      err.code = safeJson.BUSY_CODE;
      throw err;
    }
  }

  function exportBackup() {
    var bundle = {
      schemaVersion: 1,
      brand: "Totus Tuus Mariae",
      pluginId: pluginId,
      exportedAt: new Date().toISOString(),
      hubConfig: readJson("hub", "config.json", defaultHubConfig),
      pluginConfig: readJson("plugin", "config.json", defaultPluginConfig),
      slots: readJson("plugin", "slots.json", function () { return { banks: defaultBanks() }; }),
      presets: readJson("plugin", "presets.json", function () { return { items: [] }; }),
      macros: readJson("plugin", "macros.json", function () { return { items: defaultMacros() }; }),
      keybinds: readJson("plugin", "keybinds.json", defaultKeybinds)
    };
    // Um arquivo travado viraria "padrão de fábrica" dentro do backup: melhor falhar com aviso
    assertReadable("hub", "config.json");
    ["config.json", "slots.json", "presets.json", "macros.json", "keybinds.json"].forEach(function (name) {
      assertReadable("plugin", name);
    });
    return bundle;
  }

  // Strictly validates ALL sections BEFORE writing a single byte to disk
  function importBackup(bundle) {
    if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) {
      throw new Error("Backup inválido: esperado objeto JSON.");
    }
    var stagedWrites = [];

    if (bundle.hubConfig !== undefined) {
      var hcCheck = validateHubConfig(bundle.hubConfig, readJson("hub", "config.json", defaultHubConfig));
      if (!hcCheck.ok) throw new Error("Backup inválido (hubConfig): " + hcCheck.error);
      stagedWrites.push({ scope: "hub", file: "config.json", data: hcCheck.value });
    }
    if (bundle.pluginConfig !== undefined) {
      var pcCheck = validatePluginConfig(bundle.pluginConfig, readJson("plugin", "config.json", defaultPluginConfig));
      if (!pcCheck.ok) throw new Error("Backup inválido (pluginConfig): " + pcCheck.error);
      stagedWrites.push({ scope: "plugin", file: "config.json", data: pcCheck.value });
    }
    if (bundle.slots !== undefined) {
      var slCheck = validateSlots(bundle.slots);
      if (!slCheck.ok) throw new Error("Backup inválido (slots): " + slCheck.error);
      stagedWrites.push({ scope: "plugin", file: "slots.json", data: slCheck.value });
    }
    if (bundle.presets !== undefined) {
      var prCheck = validatePresets(bundle.presets);
      if (!prCheck.ok) throw new Error("Backup inválido (presets): " + prCheck.error);
      stagedWrites.push({ scope: "plugin", file: "presets.json", data: prCheck.value });
    }
    if (bundle.macros !== undefined) {
      var mcCheck = validateMacros(bundle.macros);
      if (!mcCheck.ok) throw new Error("Backup inválido (macros): " + mcCheck.error);
      stagedWrites.push({ scope: "plugin", file: "macros.json", data: mcCheck.value });
    }
    if (bundle.keybinds !== undefined) {
      var kbCheck = validateKeybinds(bundle.keybinds);
      if (!kbCheck.ok) throw new Error("Backup inválido (keybinds): " + kbCheck.error);
      stagedWrites.push({ scope: "plugin", file: "keybinds.json", data: kbCheck.value });
    }

    for (var i = 0; i < stagedWrites.length; i++) {
      var w = stagedWrites[i];
      writeJson(w.scope, w.file, w.data, true);
    }
    return exportBackup();
  }

  return {
    hubRoot: hubRoot,
    dataDir: dataDir,
    pluginDir: dataDir,
    layerTemplatesDir: layerTemplatesDir,
    pendingPremiereFile: path.join(dataDir, "pending-premiere-presets.json"),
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
    getKeybinds: function () { return readJson("plugin", "keybinds.json", defaultKeybinds); },
    saveKeybinds: function (kb) { return writeJson("plugin", "keybinds.json", kb); },
    getPendingPremiereQueue: function () {
      var data = readJson("plugin", "pending-premiere-presets.json", function () { return { items: [] }; });
      return (data && Array.isArray(data.items)) ? data.items : [];
    },
    savePendingPremiereQueue: function (list) {
      var items = Array.isArray(list) ? list : [];
      return writeJson("plugin", "pending-premiere-presets.json", { items: items }, true);
    },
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
  validateHotkey: validateHotkey,
  validateSnapshotDir: validateSnapshotDir,
  validatePluginConfig: validatePluginConfig,
  validateHubConfig: validateHubConfig,
  validateSlots: validateSlots,
  MAX_TOTAL_SLOTS: MAX_TOTAL_SLOTS,
  MAX_BANKS: MAX_BANKS,
  MAX_KEYBINDS: MAX_KEYBINDS,
  validateKeybindTrigger: validateKeybindTrigger,
  validateKeybinds: validateKeybinds,
  defaultKeybinds: defaultKeybinds,
  validateMacro: validateMacro,
  validateMacros: validateMacros,
  validatePresets: validatePresets,
  getDefaultHubRoot: getDefaultHubRoot,
  getDefaultMogrtDir: getDefaultMogrtDir,
  assertSafeTestRoot: assertSafeTestRoot,
  defaultBanks: defaultBanks,
  defaultPluginConfig: defaultPluginConfig,
  defaultHubConfig: defaultHubConfig,
  defaultMacros: defaultMacros
};
