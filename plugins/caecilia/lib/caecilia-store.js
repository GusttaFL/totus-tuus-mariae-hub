"use strict";

var fs = require("fs");
var path = require("path");
var geminiModel = require("./gemini-model");

var PLUGIN_ID = "com.totustuusmariae.caecilia";
var PLUGIN_NAME = "Caecilia";
var PLUGIN_VERSION = require("../hub.manifest.json").version;
var MAX_FAVORITES = 200;
var MAX_CREDITS = 500;
var MAX_HUB_COMMANDS = 200;

var ALLOWED_THEME_PRESETS = {
  "hub": true,
  "caecilia-rubric": true,
  "cathedral-vitral": true,
  "christ-is-king": true,
  "christ-is-king-aurum": true,
  "gothic-relic": true,
  "wireframe-lowfi": true
};
var ALLOWED_ORNAMENTS = { "scriptorium": true, "aquinas": true, "gothic": true, "off": true };
var ALLOWED_LICENSE_MODES = { "strict_free": true, "separated_all": true, "cc_by_only": true };
var ALLOWED_AI_MODES = { "local": true, "mcp": true, "gemini": true };
var ALLOWED_SECRET_KEYS = {
  pixabay: true,
  pexels: true,
  freesound: true,
  jamendo: true,
  nasa: true,
  smithsonian: true,
  unsplash: true,
  gemini: true
};
var ALLOWED_PROVIDER_IDS = {
  openverse: true,
  wikimedia: true,
  met: true,
  artic: true,
  cleveland: true,
  loc: true,
  archive: true,
  incompetech: true,
  iconify: true,
  simpleicons: true,
  nasa: true,
  pixabay: true,
  pexels: true,
  freesound: true,
  jamendo: true,
  smithsonian: true,
  unsplash: true
};

var ALLOWED_ART_EXT = /\.(png|jpe?g|webp|svg)$/i;

function hasProtoKey(obj) {
  return (
    Object.prototype.hasOwnProperty.call(obj, "__proto__") ||
    Object.prototype.hasOwnProperty.call(obj, "constructor") ||
    Object.prototype.hasOwnProperty.call(obj, "prototype")
  );
}

function sanitizeArtPath(raw) {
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

function defaultEnabledProviders() {
  var out = {};
  var keys = Object.keys(ALLOWED_PROVIDER_IDS);
  for (var i = 0; i < keys.length; i++) out[keys[i]] = true;
  return out;
}

function defaultCaeciliaConfig() {
  return {
    themePreset: "caecilia-rubric",
    syncGlobalHubTheme: true,
    ornamentStyle: "scriptorium",
    engravingOpacity: 12,
    bgArtOpacity: 12,
    previewVolume: 0.5,
    previewMuted: false,
    licenseMode: "separated_all",
    aiMode: "local",
    geminiModel: geminiModel.DEFAULT_GEMINI_MODEL,
    geminiOptIn: false,
    defenderScanOnDownload: true,
    autoOptimizeStorage: true,
    watchdogIntervalHours: 12,
    defaultStillDurationSec: 5,
    addLicenseMarker: true,
    downloadDir: "",
    firstImportNoticeAccepted: false,
    enabledProviders: defaultEnabledProviders(),
    screenArtExplore: "assets/art-caecilia.jpg",
    screenArtAi: "assets/art-archangel.jpg",
    screenArtArchive: "assets/art-augustine.jpg",
    screenArtCredits: "assets/art-aquinas.jpg",
    screenArtSecurity: "assets/art-mary.jpg"
  };
}

function createCaeciliaStore(options) {
  var opts = options || {};
  var core = opts.core;
  if (!core || typeof core.createStorage !== "function") {
    throw new Error("core-bridge inválido para caecilia-store.");
  }

  var storage = core.createStorage({
    pluginId: PLUGIN_ID,
    baseDir: opts.baseDir
  });
  var sanitizeId = core.sanitizeId;
  var dataDir = storage.dataDir;
  var cacheDir = path.join(dataDir, "cache");
  var mcpDir = path.join(dataDir, "mcp");

  function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
  }

  function resolveDataFile(name) {
    var safe = sanitizeId(name);
    if (!safe) throw new Error("Nome de arquivo inválido.");
    return path.join(dataDir, safe);
  }

  // Só o que o usuário não consegue refazer tem backup. Chaves de API nunca são copiadas e caches são descartáveis.
  var BACKED_UP_FILES = {
    "caecilia-config.json": true,
    "favorites.json": true,
    "project-credits.json": true,
    "local-library.json": true
  };
  var jsonIo = core.createSafeJsonIo({
    getBackupDir: function (filePath) {
      return BACKED_UP_FILES[path.basename(filePath)] ? path.join(dataDir, ".backups") : "";
    },
    acceptsRoot: function (parsed) {
      return Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed) && !hasProtoKey(parsed);
    }
  });

  function writeJsonAtomic(name, data) {
    ensureDir(dataDir);
    return jsonIo.write(resolveDataFile(name), data);
  }

  function readJsonSafe(name, fallbackFactory) {
    return jsonIo.read(resolveDataFile(name), fallbackFactory);
  }

  function validateConfig(raw, baseCfg) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || hasProtoKey(raw)) {
      return { ok: false, error: "Configuração do Caecilia inválida." };
    }
    var next = Object.assign({}, defaultCaeciliaConfig(), baseCfg || {});
    next.enabledProviders = Object.assign({}, defaultEnabledProviders(), (baseCfg && baseCfg.enabledProviders) || {});

    if (Object.prototype.hasOwnProperty.call(raw, "themePreset")) {
      if (!ALLOWED_THEME_PRESETS[raw.themePreset]) return { ok: false, error: "themePreset inválido." };
      next.themePreset = raw.themePreset;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "syncGlobalHubTheme")) {
      if (typeof raw.syncGlobalHubTheme !== "boolean") return { ok: false, error: "syncGlobalHubTheme deve ser booleano." };
      next.syncGlobalHubTheme = raw.syncGlobalHubTheme;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "ornamentStyle")) {
      if (!ALLOWED_ORNAMENTS[raw.ornamentStyle]) return { ok: false, error: "ornamentStyle inválido." };
      next.ornamentStyle = raw.ornamentStyle;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "engravingOpacity")) {
      var eo = Number(raw.engravingOpacity);
      if (!isFinite(eo) || isNaN(eo) || eo < 0 || eo > 45) return { ok: false, error: "engravingOpacity deve estar entre 0 e 45." };
      next.engravingOpacity = Math.round(eo);
    }
    if (Object.prototype.hasOwnProperty.call(raw, "bgArtOpacity")) {
      var bo = Number(raw.bgArtOpacity);
      if (!isFinite(bo) || isNaN(bo) || bo < 0 || bo > 45) return { ok: false, error: "bgArtOpacity deve estar entre 0 e 45." };
      next.bgArtOpacity = Math.round(bo);
    }
    if (Object.prototype.hasOwnProperty.call(raw, "previewVolume")) {
      var pv = Number(raw.previewVolume);
      if (!isFinite(pv) || isNaN(pv) || pv < 0 || pv > 1) return { ok: false, error: "previewVolume deve estar entre 0 e 1." };
      next.previewVolume = Math.round(pv * 100) / 100;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "previewMuted")) {
      if (typeof raw.previewMuted !== "boolean") return { ok: false, error: "previewMuted deve ser booleano." };
      next.previewMuted = raw.previewMuted;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "licenseMode")) {
      if (!ALLOWED_LICENSE_MODES[raw.licenseMode]) return { ok: false, error: "licenseMode inválido." };
      next.licenseMode = raw.licenseMode;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "aiMode")) {
      if (!ALLOWED_AI_MODES[raw.aiMode]) return { ok: false, error: "aiMode inválido (use local, mcp ou gemini)." };
      next.aiMode = raw.aiMode;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "geminiModel")) {
      var gm = String(raw.geminiModel || "").trim();
      if (!/^[a-zA-Z0-9._-]{1,64}$/.test(gm)) return { ok: false, error: "Nome de modelo Gemini inválido." };
      next.geminiModel = geminiModel.resolveGeminiModel(gm);
    }
    if (Object.prototype.hasOwnProperty.call(raw, "geminiOptIn")) {
      if (typeof raw.geminiOptIn !== "boolean") return { ok: false, error: "geminiOptIn deve ser booleano." };
      next.geminiOptIn = raw.geminiOptIn;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "defenderScanOnDownload")) {
      if (typeof raw.defenderScanOnDownload !== "boolean") return { ok: false, error: "defenderScanOnDownload deve ser booleano." };
      next.defenderScanOnDownload = raw.defenderScanOnDownload;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "autoOptimizeStorage")) {
      if (typeof raw.autoOptimizeStorage !== "boolean") return { ok: false, error: "autoOptimizeStorage deve ser booleano." };
      next.autoOptimizeStorage = raw.autoOptimizeStorage;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "watchdogIntervalHours")) {
      var wh = Number(raw.watchdogIntervalHours);
      if (!isFinite(wh) || wh < 1 || wh > 168) return { ok: false, error: "watchdogIntervalHours deve estar entre 1 e 168." };
      next.watchdogIntervalHours = Math.round(wh);
    }
    if (Object.prototype.hasOwnProperty.call(raw, "defaultStillDurationSec")) {
      var sd = Number(raw.defaultStillDurationSec);
      if (!isFinite(sd) || sd < 0.5 || sd > 120) return { ok: false, error: "defaultStillDurationSec deve estar entre 0.5 e 120s." };
      next.defaultStillDurationSec = Math.round(sd * 10) / 10;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "addLicenseMarker")) {
      if (typeof raw.addLicenseMarker !== "boolean") return { ok: false, error: "addLicenseMarker deve ser booleano." };
      next.addLicenseMarker = raw.addLicenseMarker;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "downloadDir")) {
      var rawDlDir = String(raw.downloadDir || "").trim();
      if (!rawDlDir) {
        next.downloadDir = "";
      } else {
        var dlCheck = core.validateCommonPath(rawDlDir);
        if (!dlCheck.ok) return { ok: false, error: "Pasta de downloads inválida: " + dlCheck.error };
        next.downloadDir = dlCheck.path;
      }
    }
    if (Object.prototype.hasOwnProperty.call(raw, "firstImportNoticeAccepted")) {
      if (typeof raw.firstImportNoticeAccepted !== "boolean") {
        return { ok: false, error: "firstImportNoticeAccepted deve ser booleano." };
      }
      next.firstImportNoticeAccepted = raw.firstImportNoticeAccepted;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "enabledProviders")) {
      if (!raw.enabledProviders || typeof raw.enabledProviders !== "object" || Array.isArray(raw.enabledProviders) || hasProtoKey(raw.enabledProviders)) {
        return { ok: false, error: "enabledProviders inválido." };
      }
      var pKeys = Object.keys(raw.enabledProviders);
      for (var i = 0; i < pKeys.length; i++) {
        var pk = pKeys[i];
        if (!ALLOWED_PROVIDER_IDS[pk]) continue;
        next.enabledProviders[pk] = Boolean(raw.enabledProviders[pk]);
      }
    }
    ["screenArtExplore", "screenArtAi", "screenArtArchive", "screenArtCredits", "screenArtSecurity"].forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(raw, k)) {
        var clean = sanitizeArtPath(raw[k]);
        if (!clean) return;
        next[k] = clean;
      }
    });

    return { ok: true, value: next };
  }

  function getConfig() {
    var raw = readJsonSafe("caecilia-config.json", defaultCaeciliaConfig);
    var res = validateConfig(raw, defaultCaeciliaConfig());
    return res.ok ? res.value : defaultCaeciliaConfig();
  }

  function saveConfig(patch) {
    var res = validateConfig(patch, getConfig());
    if (!res.ok) return res;
    writeJsonAtomic("caecilia-config.json", res.value);
    return { ok: true, value: res.value };
  }

  // ---- Chaves de API: arquivo próprio, trancado pelo Windows. Nunca vão para backup, exportação ou log ----
  var secretBox = opts.secretBox || require("./secret-box");
  var SECRETS_FILE = "caecilia-secrets.json";
  var RETRY_BOX_MS = 60000;
  var opened = null; // último cofre aberto nesta sessão, só na memória
  var warming = null;

  // plain = formato antigo, em texto; sealed = trancadas
  function readSecretFile() {
    var raw = readJsonSafe(SECRETS_FILE, function () { return {}; });
    var box = raw.sealed && typeof raw.sealed === "object" && !Array.isArray(raw.sealed) ? raw.sealed : {};
    var out = { plain: {}, sealed: {} };
    Object.keys(ALLOWED_SECRET_KEYS).forEach(function (k) {
      if (typeof box[k] === "string" && /^[A-Za-z0-9+/=]{16,8192}$/.test(box[k])) out.sealed[k] = box[k];
      else if (typeof raw[k] === "string" && raw[k].trim()) out.plain[k] = raw[k].trim().slice(0, 256);
    });
    return out;
  }

  function writeSecretFile(file) {
    writeJsonAtomic(SECRETS_FILE, Object.assign({ format: 2, sealed: file.sealed }, file.plain));
  }

  function openedFor(sealed) {
    var id = JSON.stringify(sealed);
    return opened && opened.id === id && (!opened.retryAt || Date.now() < opened.retryAt) ? opened : null;
  }

  function rememberOpened(sealed, res) {
    opened = { id: JSON.stringify(sealed), values: res.values, failed: res.failed, retryAt: res.retryAt || 0 };
    return opened;
  }

  // O Windows não respondeu: não apaga nada e tenta de novo daqui a pouco
  function boxOffline(sealed) {
    return { values: {}, failed: Object.keys(sealed), retryAt: Date.now() + RETRY_BOX_MS };
  }

  function getSecrets() {
    var file = readSecretFile();
    if (!Object.keys(file.sealed).length) return file.plain;
    var now = openedFor(file.sealed);
    if (!now) {
      var res;
      try { res = secretBox.runSync("unprotect", file.sealed); } catch (_e) { res = boxOffline(file.sealed); }
      now = rememberOpened(file.sealed, res);
    }
    return Object.assign({}, now.values, file.plain);
  }

  // Abre o cofre sem travar o painel e tranca o que ainda estiver em texto. Devolve { sealedNow, failed }
  function prepareSecrets() {
    if (warming) return warming;
    var file = readSecretFile();
    var plainNames = secretBox.isAvailable() ? Object.keys(file.plain) : [];
    var sealedNow = 0;
    if (!plainNames.length && (!Object.keys(file.sealed).length || openedFor(file.sealed))) {
      return Promise.resolve({ sealedNow: 0, failed: opened && Object.keys(file.sealed).length ? opened.failed : [] });
    }
    warming = (plainNames.length ? secretBox.runAsync("protect", file.plain) : Promise.resolve({ values: {} })).then(function (res) {
      // Relê: a pessoa pode ter trocado uma chave enquanto o Windows trabalhava
      var fresh = readSecretFile();
      Object.keys(res.values).forEach(function (k) {
        if (fresh.plain[k] !== file.plain[k]) return;
        fresh.sealed[k] = res.values[k];
        delete fresh.plain[k];
        sealedNow++;
      });
      if (sealedNow) writeSecretFile(fresh);
      if (!Object.keys(fresh.sealed).length) return { failed: [] };
      return secretBox.runAsync("unprotect", fresh.sealed).catch(function () { return boxOffline(fresh.sealed); }).then(function (o) { return rememberOpened(fresh.sealed, o); });
    }).then(function (o) {
      warming = null;
      return { sealedNow: sealedNow, failed: o.failed };
    }, function (err) {
      warming = null;
      throw err;
    });
    return warming;
  }

  function saveSecret(keyName, value) {
    var k = String(keyName || "").trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_SECRET_KEYS, k)) return { ok: false, error: "Chave de API não suportada." };
    var v = String(value || "").trim();
    if (v.length > 256 || /[\r\n\0]/.test(v)) return { ok: false, error: "Formato de chave inválido." };
    var file = readSecretFile();
    var before = openedFor(file.sealed);
    delete file.sealed[k];
    delete file.plain[k];
    if (v) {
      if (secretBox.isAvailable()) {
        var one = {};
        one[k] = v;
        var res;
        try { res = secretBox.runSync("protect", one); } catch (e) { return { ok: false, error: e.message + " A chave não foi salva." }; }
        if (!res.values[k]) return { ok: false, error: "O Windows não conseguiu criptografar a chave. Ela não foi salva." };
        file.sealed[k] = res.values[k];
      } else {
        file.plain[k] = v;
      }
    }
    writeSecretFile(file);
    if (before || Object.keys(file.sealed).length === (file.sealed[k] ? 1 : 0)) {
      // As outras já estavam abertas: não precisa chamar o Windows outra vez
      var values = {};
      Object.keys(file.sealed).forEach(function (n) {
        if (n === k) values[n] = v;
        else if (before.values[n]) values[n] = before.values[n];
      });
      rememberOpened(file.sealed, { values: values, failed: Object.keys(file.sealed).filter(function (n) { return !values[n]; }), retryAt: before ? before.retryAt : 0 });
    }
    return { ok: true, hasKey: Boolean(v) };
  }

  // Trancadas por outra conta ou outro PC: precisam ser coladas de novo
  function getLockedSecrets() {
    var file = readSecretFile();
    var now = openedFor(file.sealed);
    return now ? now.failed.slice() : [];
  }

  function getSecretStatus() {
    var file = readSecretFile();
    var locked = getLockedSecrets();
    var out = {};
    Object.keys(ALLOWED_SECRET_KEYS).forEach(function (k) {
      out[k] = Boolean(file.plain[k] || (file.sealed[k] && locked.indexOf(k) === -1));
    });
    return out;
  }

  // ---- Favorites & Saved Mood Searches ----
  function getFavorites() {
    var raw = readJsonSafe("favorites.json", function () { return { items: [], searches: [] }; });
    return {
      items: Array.isArray(raw.items) ? raw.items.slice(0, MAX_FAVORITES) : [],
      searches: Array.isArray(raw.searches) ? raw.searches.slice(0, 40) : []
    };
  }

  function toggleFavoriteItem(item) {
    if (!item || typeof item !== "object") return { ok: false, error: "Item inválido." };
    var id = sanitizeId(String(item.sourceId || "src") + "-" + String(item.id || "item").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 40));
    if (!id) return { ok: false, error: "ID de favorito inválido." };
    var fav = getFavorites();
    var idx = -1;
    for (var i = 0; i < fav.items.length; i++) {
      if (fav.items[i] && fav.items[i].favId === id) { idx = i; break; }
    }
    var added = false;
    if (idx !== -1) {
      fav.items.splice(idx, 1);
    } else {
      if (fav.items.length >= MAX_FAVORITES) return { ok: false, error: "Limite de favoritos atingido." };
      fav.items.unshift({
        favId: id,
        id: String(item.id || ""),
        sourceId: String(item.sourceId || ""),
        sourceName: String(item.sourceName || ""),
        category: String(item.category || "image"),
        title: String(item.title || "Sem título").slice(0, 120),
        author: String(item.author || "").slice(0, 80),
        license: String(item.license || ""),
        licenseInfo: item.licenseInfo || null,
        pageUrl: String(item.pageUrl || "").slice(0, 400),
        downloadUrl: String(item.downloadUrl || "").slice(0, 500),
        previewUrl: String(item.previewUrl || "").slice(0, 500),
        attributionText: String(item.attributionText || "").slice(0, 400),
        savedAt: new Date().toISOString()
      });
      added = true;
    }
    writeJsonAtomic("favorites.json", fav);
    return { ok: true, added: added, favId: id, count: fav.items.length };
  }

  function saveMoodSearch(query, category) {
    var q = String(query || "").trim().slice(0, 80);
    if (!q) return { ok: false, error: "Digite uma busca antes de salvar." };
    var fav = getFavorites();
    var sid = sanitizeId("q-" + q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32));
    if (!sid) sid = "q-" + Date.now();
    fav.searches = fav.searches.filter(function (s) { return s && s.id !== sid; });
    fav.searches.unshift({
      id: sid,
      query: q,
      category: String(category || "ALL").slice(0, 20),
      savedAt: new Date().toISOString()
    });
    if (fav.searches.length > 40) fav.searches = fav.searches.slice(0, 40);
    writeJsonAtomic("favorites.json", fav);
    return { ok: true, id: sid, count: fav.searches.length };
  }

  function removeMoodSearch(id) {
    var fav = getFavorites();
    fav.searches = fav.searches.filter(function (s) { return s && s.id !== id; });
    writeJsonAtomic("favorites.json", fav);
    return { ok: true };
  }

  // ---- Project Credits Compiler Log ----
  function getProjectCredits(projectKey) {
    var raw = readJsonSafe("project-credits.json", function () { return { projects: {} }; });
    if (!raw.projects || typeof raw.projects !== "object" || hasProtoKey(raw.projects)) return [];
    var pk = sanitizeProjectKey(projectKey);
    return Array.isArray(raw.projects[pk]) ? raw.projects[pk] : [];
  }

  function sanitizeProjectKey(projectKey) {
    var s = String(projectKey || "default")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "_")
      .replace(/\.{2,}/g, "_")
      .replace(/^[._-]+/, "")
      .replace(/[._-]+$/, "")
      .slice(0, 64);
    return s || "default";
  }

  function recordProjectCredit(projectKey, item) {
    if (!item || typeof item !== "object") return { ok: false, error: "Item de crédito inválido." };
    var raw = readJsonSafe("project-credits.json", function () { return { projects: {} }; });
    if (!raw.projects || typeof raw.projects !== "object" || hasProtoKey(raw.projects)) raw.projects = {};
    var pk = sanitizeProjectKey(projectKey);
    if (!Array.isArray(raw.projects[pk])) raw.projects[pk] = [];
    var list = raw.projects[pk];
    var dedupKey = String(item.sourceId || "") + ":" + String(item.id || item.title || "");
    for (var i = 0; i < list.length; i++) {
      if ((String(list[i].sourceId || "") + ":" + String(list[i].id || list[i].title || "")) === dedupKey) {
        return { ok: true, duplicate: true, count: list.length };
      }
    }
    list.unshift({
      id: String(item.id || ""),
      sourceId: String(item.sourceId || ""),
      sourceName: String(item.sourceName || ""),
      category: String(item.category || ""),
      title: String(item.title || "Sem título").slice(0, 140),
      author: String(item.author || "Autor não informado").slice(0, 90),
      license: String(item.license || ""),
      licenseInfo: item.licenseInfo || null,
      pageUrl: String(item.pageUrl || "").slice(0, 400),
      attributionText: String(item.attributionText || "").slice(0, 500),
      importedAt: new Date().toISOString()
    });
    if (list.length > MAX_CREDITS) raw.projects[pk] = list.slice(0, MAX_CREDITS);
    writeJsonAtomic("project-credits.json", raw);
    return { ok: true, duplicate: false, count: raw.projects[pk].length };
  }

  function clearProjectCredits(projectKey) {
    var raw = readJsonSafe("project-credits.json", function () { return { projects: {} }; });
    if (!raw.projects || typeof raw.projects !== "object") raw.projects = {};
    var pk = sanitizeProjectKey(projectKey);
    raw.projects[pk] = [];
    writeJsonAtomic("project-credits.json", raw);
    return { ok: true };
  }

  // ---- Watchdog State ----
  function getWatchdogState() {
    var raw = readJsonSafe("watchdog-state.json", function () {
      return { lastFullCheckAt: "", providers: {}, events: [] };
    });
    return {
      lastFullCheckAt: String(raw.lastFullCheckAt || ""),
      providers: (raw.providers && typeof raw.providers === "object" && !Array.isArray(raw.providers) && !hasProtoKey(raw.providers)) ? raw.providers : {},
      events: Array.isArray(raw.events) ? raw.events.slice(0, 200) : []
    };
  }

  function saveWatchdogState(st) {
    if (!st || typeof st !== "object") return;
    writeJsonAtomic("watchdog-state.json", {
      lastFullCheckAt: String(st.lastFullCheckAt || ""),
      providers: st.providers || {},
      events: Array.isArray(st.events) ? st.events.slice(0, 200) : []
    });
  }

  // ---- Cache Maintenance ----
  function getCacheStats() {
    var count = 0;
    var bytes = 0;
    var verified = path.join(cacheDir, "verified");
    if (fs.existsSync(verified)) {
      var names = fs.readdirSync(verified);
      for (var i = 0; i < names.length; i++) {
        try {
          var st = fs.statSync(path.join(verified, names[i]));
          if (st.isFile()) { count++; bytes += st.size; }
        } catch (_e) {}
      }
    }
    return { fileCount: count, bytes: bytes };
  }

  function getEffectiveDownloadDir(cfg) {
    var c = cfg || getConfig();
    if (c && c.downloadDir) {
      var chk = core.validateCommonPath(c.downloadDir);
      if (chk.ok) return chk.path;
    }
    return path.join(cacheDir, "verified");
  }

  function clearMediaCache() {
    // "verified" é a pasta padrão de downloads: os projetos do Premiere apontam para esses arquivos
    if (fs.existsSync(cacheDir)) {
      var names = fs.readdirSync(cacheDir);
      for (var i = 0; i < names.length; i++) {
        if (names[i].toLowerCase() === "verified") continue;
        fs.rmSync(path.join(cacheDir, names[i]), { recursive: true, force: true });
      }
    }
    return { ok: true, keptDownloads: true };
  }

  // ---- Search TTL Cache ----
  function getSearchCacheEntry(cacheKey) {
    var raw = readJsonSafe("search-cache.json", function () { return { entries: {} }; });
    if (!raw.entries || hasProtoKey(raw.entries)) return null;
    var entry = raw.entries[cacheKey];
    if (!entry) return null;
    if (Date.now() > Number(entry.expiresAt || 0)) return null;
    return entry.data || null;
  }

  function setSearchCacheEntry(cacheKey, data, ttlMs) {
    var raw = readJsonSafe("search-cache.json", function () { return { entries: {} }; });
    if (!raw.entries || hasProtoKey(raw.entries)) raw.entries = {};
    var now = Date.now();
    // Prune expired entries + cap total entries
    var keys = Object.keys(raw.entries);
    for (var i = 0; i < keys.length; i++) {
      if (now > Number((raw.entries[keys[i]] && raw.entries[keys[i]].expiresAt) || 0)) {
        delete raw.entries[keys[i]];
      }
    }
    keys = Object.keys(raw.entries);
    if (keys.length >= 80) {
      keys.sort(function (a, b) {
        return Number((raw.entries[a] && raw.entries[a].expiresAt) || 0) - Number((raw.entries[b] && raw.entries[b].expiresAt) || 0);
      });
      for (var d = 0; d < keys.length - 60; d++) delete raw.entries[keys[d]];
    }
    raw.entries[cacheKey] = {
      expiresAt: now + Math.max(60000, Number(ttlMs || 3600000)),
      data: data
    };
    writeJsonAtomic("search-cache.json", raw);
  }

  // ---- Multi-Dictionary Lexicon Consensus Cache (30-day TTL, max 500 entries) ----
  function getLexiconEntry(word) {
    var key = String(word || "").trim().toLowerCase();
    if (!key) return null;
    var raw = readJsonSafe("lexicon-cache.json", function () { return { entries: {} }; });
    if (!raw.entries || typeof raw.entries !== "object" || hasProtoKey(raw.entries)) return null;
    var entry = raw.entries[key];
    if (!entry || typeof entry !== "object") return null;
    if (Date.now() > Number(entry.expiresAt || 0)) return null;
    return entry.data || null;
  }

  function setLexiconEntry(word, entryData, ttlMs) {
    var key = String(word || "").trim().toLowerCase();
    if (!key || key === "__proto__" || key === "constructor" || key === "prototype") return;
    var raw = readJsonSafe("lexicon-cache.json", function () { return { entries: {} }; });
    if (!raw.entries || typeof raw.entries !== "object" || hasProtoKey(raw.entries)) raw.entries = {};
    var now = Date.now();
    var keys = Object.keys(raw.entries);
    for (var i = 0; i < keys.length; i++) {
      if (now > Number((raw.entries[keys[i]] && raw.entries[keys[i]].expiresAt) || 0)) {
        delete raw.entries[keys[i]];
      }
    }
    keys = Object.keys(raw.entries);
    if (keys.length >= 500) {
      keys.sort(function (a, b) {
        return Number((raw.entries[a] && raw.entries[a].expiresAt) || 0) - Number((raw.entries[b] && raw.entries[b].expiresAt) || 0);
      });
      for (var d = 0; d < keys.length - 420; d++) delete raw.entries[keys[d]];
    }
    raw.entries[key] = {
      expiresAt: now + Math.max(60000, Number(ttlMs || (30 * 24 * 60 * 60 * 1000))),
      data: entryData
    };
    writeJsonAtomic("lexicon-cache.json", raw);
  }

  // ---- Local PC Library Index (max 2000 items, zero duplicate copies on disk) ----
  var MAX_LOCAL_ITEMS = 10000;

  function normLocalPath(p) {
    return path.resolve(String(p || "")).toLowerCase();
  }

  function getLocalLibrary() {
    var raw = readJsonSafe("local-library.json", function () { return { folders: [], items: [] }; });
    return {
      folders: Array.isArray(raw.folders) ? raw.folders.slice(0, 50) : [],
      items: Array.isArray(raw.items) ? raw.items.slice(0, MAX_LOCAL_ITEMS) : [],
      // Arquivos que a pessoa tirou do plugin: a pasta ao vivo não pode trazer de volta
      excluded: Array.isArray(raw.excluded) ? raw.excluded.filter(function (p) { return typeof p === "string"; }) : []
    };
  }

  function saveLocalLibrary(lib) {
    if (!lib || typeof lib !== "object") return { ok: false, error: "Biblioteca local inválida." };
    var cleanFolders = Array.isArray(lib.folders) ? lib.folders.slice(0, 50) : [];
    var cleanItems = Array.isArray(lib.items) ? lib.items.slice(0, MAX_LOCAL_ITEMS) : [];
    var excluded = Array.isArray(lib.excluded) ? lib.excluded : getLocalLibrary().excluded;
    writeJsonAtomic("local-library.json", { folders: cleanFolders, items: cleanItems, excluded: excluded.slice(-MAX_LOCAL_ITEMS) });
    return { ok: true, count: cleanItems.length, folderCount: cleanFolders.length };
  }

  // Reescanear não pode apagar o que a IA analisou nem a categoria escolhida à mão
  function mergeRescannedItem(prev, incoming) {
    var next = Object.assign({}, incoming);
    var chosenNow = incoming.categoryChosen === true;
    delete next.categoryChosen;
    if (chosenNow) next.categoryEdited = true;
    if (!prev) return next;
    if (!next.audio && prev.audio && prev.audio.sizeBytes === incoming.sizeBytes) next.audio = prev.audio;
    if (!next.sounds && prev.sounds && prev.sounds.sizeBytes === incoming.sizeBytes) next.sounds = prev.sounds;
    if (prev.tagsEdited) { next.tagsEdited = true; next.tags = prev.tags; next.moods = prev.moods; }
    if (prev.aiAnalyzed && !incoming.aiAnalyzed) {
      next.bpm = prev.bpm;
      next.moods = prev.moods;
      next.tags = prev.tags;
      next.moodCoords = prev.moodCoords;
      next.aiSummary = prev.aiSummary;
      next.aiAnalyzed = true;
      if (prev.aiV) next.aiV = prev.aiV;
    }
    if (!chosenNow && (prev.aiAnalyzed || prev.categoryEdited)) {
      next.category = prev.category;
      if (prev.categoryEdited) next.categoryEdited = true;
    }
    return next;
  }

  function upsertLocalFolderItems(folderPath, items, discardedCount, uncheckedPaths) {
    var normFolder = path.resolve(String(folderPath || "")).toLowerCase();
    var lib = getLocalLibrary();
    var prevByPath = {};
    lib.items.forEach(function (it) {
      if (it && it.filePath) prevByPath["p:" + path.resolve(String(it.filePath)).toLowerCase()] = it;
    });
    items = (Array.isArray(items) ? items : []).map(function (it) {
      if (!it || !it.filePath) return it;
      return mergeRescannedItem(prevByPath["p:" + path.resolve(String(it.filePath)).toLowerCase()], it);
    });
    var keptItems = lib.items.filter(function (it) {
      return it && path.resolve(String(it.folderRoot || "")).toLowerCase() !== normFolder;
    });
    var nextItems = (Array.isArray(items) ? items : []).concat(keptItems).slice(0, MAX_LOCAL_ITEMS);
    var inNow = {};
    nextItems.forEach(function (it) { if (it && it.filePath) inNow["p:" + normLocalPath(it.filePath)] = true; });
    var excluded = lib.excluded.concat((uncheckedPaths || []).map(normLocalPath)).filter(function (p, i, all) {
      return inNow["p:" + p] !== true && all.indexOf(p) === i;
    });
    var keptFolders = lib.folders.filter(function (f) {
      return f && path.resolve(String(f.path || "")).toLowerCase() !== normFolder;
    });
    keptFolders.unshift({
      path: path.resolve(String(folderPath || "")),
      addedAt: new Date().toISOString(),
      itemCount: Array.isArray(items) ? items.length : 0,
      discardedCount: Number(discardedCount || 0)
    });
    return saveLocalLibrary({ folders: keptFolders.slice(0, 50), items: nextItems, excluded: excluded });
  }

  function removeLocalFolder(folderPath) {
    var normFolder = path.resolve(String(folderPath || "")).toLowerCase();
    var lib = getLocalLibrary();
    var nextItems = lib.items.filter(function (it) {
      return it && path.resolve(String(it.folderRoot || "")).toLowerCase() !== normFolder;
    });
    var nextFolders = lib.folders.filter(function (f) {
      return f && path.resolve(String(f.path || "")).toLowerCase() !== normFolder;
    });
    var excluded = lib.excluded.filter(function (p) { return p.indexOf(normFolder + path.sep) !== 0; });
    return saveLocalLibrary({ folders: nextFolders, items: nextItems, excluded: excluded });
  }

  function removeLocalItem(itemId) {
    var targetId = String(itemId || "").trim();
    if (!targetId) return { ok: false, error: "ID de item inválido." };
    var lib = getLocalLibrary();
    var removedItem = null;
    var nextItems = [];
    for (var i = 0; i < lib.items.length; i++) {
      var it = lib.items[i];
      if (it && String(it.id || "") === targetId && !removedItem) {
        removedItem = it;
        continue;
      }
      if (it) nextItems.push(it);
    }
    if (!removedItem) return { ok: true, removed: false, count: nextItems.length };
    var countsByRoot = {};
    for (var j = 0; j < nextItems.length; j++) {
      var rt = nextItems[j].folderRoot ? path.resolve(String(nextItems[j].folderRoot)).toLowerCase() : "";
      if (rt) countsByRoot[rt] = (countsByRoot[rt] || 0) + 1;
    }
    var nextFolders = (lib.folders || []).map(function (f) {
      if (!f || !f.path) return f;
      var fk = path.resolve(String(f.path)).toLowerCase();
      return Object.assign({}, f, { itemCount: countsByRoot[fk] || 0 });
    });
    var gone = normLocalPath(removedItem.filePath);
    saveLocalLibrary({ folders: nextFolders, items: nextItems, excluded: lib.excluded.filter(function (p) { return p !== gone; }).concat([gone]) });
    return { ok: true, removed: true, count: nextItems.length };
  }

  var ALLOWED_LOCAL_CATEGORIES = {
    music: true, sfx: true, ambience: true, video: true, image: true,
    historical: true, maps: true, texture: true, icon: true, logo: true
  };

  function updateLocalItemCategory(itemId, newCategory) {
    var targetId = String(itemId || "").trim();
    var cat = String(newCategory || "").trim();
    if (!targetId) return { ok: false, error: "ID de item inválido." };
    if (!ALLOWED_LOCAL_CATEGORIES[cat]) return { ok: false, error: "Categoria inválida: " + cat };
    var lib = getLocalLibrary();
    var updated = null;
    var nextItems = (lib.items || []).map(function (it) {
      if (it && String(it.id || "") === targetId) {
        updated = Object.assign({}, it, { category: cat, categoryEdited: true });
        return updated;
      }
      return it;
    });
    if (!updated) return { ok: false, error: "Item local não encontrado." };
    saveLocalLibrary({ folders: lib.folders || [], items: nextItems });
    return { ok: true, item: updated };
  }

  function upsertSingleLocalItems(newItems) {
    var list = Array.isArray(newItems) ? newItems : [];
    if (!list.length) return { ok: true, addedCount: 0, count: getLocalLibrary().items.length };
    var lib = getLocalLibrary();
    var existingByPath = {};
    var kept = (lib.items || []).slice();
    for (var e = 0; e < kept.length; e++) {
      if (kept[e] && kept[e].filePath) {
        existingByPath[path.resolve(String(kept[e].filePath)).toLowerCase()] = e;
      }
    }
    var addedCount = 0;
    var toPrepend = [];
    for (var i = 0; i < list.length; i++) {
      var ni = list[i];
      if (!ni || !ni.filePath) continue;
      var normP = path.resolve(String(ni.filePath)).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(existingByPath, normP)) {
        kept[existingByPath[normP]] = Object.assign({}, kept[existingByPath[normP]], mergeRescannedItem(kept[existingByPath[normP]], ni));
      } else {
        toPrepend.push(ni);
        addedCount++;
      }
    }
    var nextItems = toPrepend.concat(kept).slice(0, MAX_LOCAL_ITEMS);
    var added = {};
    list.forEach(function (it) { if (it && it.filePath) added["p:" + normLocalPath(it.filePath)] = true; });
    var res = saveLocalLibrary({ folders: lib.folders || [], items: nextItems, excluded: lib.excluded.filter(function (p) { return added["p:" + p] !== true; }) });
    return { ok: res.ok, addedCount: addedCount, count: nextItems.length };
  }

  // Entrada automática da pasta ao vivo. `moves` = { caminhoNovo: idAntigo } para arquivo renomeado/movido
  function addWatchedLocalItems(folderPath, newItems, moves) {
    var lib = getLocalLibrary();
    var known = {};
    lib.items.forEach(function (it) { if (it && it.filePath) known["p:" + normLocalPath(it.filePath)] = true; });
    lib.excluded.forEach(function (p) { known["p:" + p] = true; });
    var movedFrom = {};
    var added = [];
    var movedCount = 0;
    var byId = {};
    lib.items.forEach(function (it) { if (it) byId["i:" + it.id] = it; });
    (newItems || []).forEach(function (it) {
      if (!it || !it.filePath) return;
      var key = "p:" + normLocalPath(it.filePath);
      if (known[key]) return;
      known[key] = true;
      var oldId = moves && Object.prototype.hasOwnProperty.call(moves, it.filePath) ? moves[it.filePath] : "";
      var prev = oldId ? byId["i:" + oldId] : null;
      if (prev && !movedFrom["i:" + oldId]) {
        movedFrom["i:" + oldId] = mergeRescannedItem(prev, it);
        movedCount++;
      } else {
        added.push(it);
      }
    });
    var room = Math.max(0, MAX_LOCAL_ITEMS - lib.items.length);
    var skipped = Math.max(0, added.length - room);
    added = added.slice(0, room);
    if (!added.length && !movedCount) return { ok: true, added: [], movedCount: 0, skippedCount: skipped };
    var nextItems = added.concat(lib.items.map(function (it) {
      return it && movedFrom["i:" + it.id] ? movedFrom["i:" + it.id] : it;
    }));
    var rootKey = normLocalPath(folderPath);
    var folders = lib.folders.map(function (f) {
      if (!f || normLocalPath(f.path) !== rootKey) return f;
      return Object.assign({}, f, { itemCount: Number(f.itemCount || 0) + added.length });
    });
    var res = saveLocalLibrary({ folders: folders, items: nextItems, excluded: lib.excluded });
    return { ok: res.ok, added: added, movedCount: movedCount, skippedCount: skipped };
  }

  // Medidas feitas no PC. Relê a biblioteca a cada lote: a pessoa pode ter mudado algo enquanto media
  function applyAudioAnalysis(byId) {
    var lib = getLocalLibrary();
    var count = 0;
    var items = lib.items.map(function (it) {
      if (!it || !Object.prototype.hasOwnProperty.call(byId, it.id)) return it;
      var a = byId[it.id];
      count++;
      var next = Object.assign({}, it, { audio: a });
      if (!a.failed && !a.silent && !it.aiAnalyzed && !it.categoryEdited) {
        // Sem IA, a duração real corrige o palpite feito pelo tamanho do arquivo
        if (it.category === "music" && a.durationSec > 0 && a.durationSec < 8) next.category = "sfx";
        else if (it.category === "sfx" && a.durationSec > 90 && a.bpm > 0) next.category = "music";
        if (a.bpm) next.bpm = a.bpm;
      }
      return next;
    });
    if (count) saveLocalLibrary({ folders: lib.folders, items: items, excluded: lib.excluded });
    return { ok: true, count: count };
  }

  function applySoundTags(byId) {
    var lib = getLocalLibrary();
    var items = lib.items.map(function (it) {
      return it && Object.prototype.hasOwnProperty.call(byId, it.id) ? Object.assign({}, it, { sounds: byId[it.id] }) : it;
    });
    return saveLocalLibrary({ folders: lib.folders, items: items, excluded: lib.excluded });
  }

  // Correção feita à mão: a IA e o re-escanear não desfazem
  function correctLocalItem(itemId, change) {
    var c = change || {};
    if (!ALLOWED_LOCAL_CATEGORIES[c.category]) return { ok: false, error: "Categoria inválida." };
    function words(list, max) {
      return (Array.isArray(list) ? list : []).map(function (t) { return String(t || "").trim().slice(0, 32); }).filter(function (t, i, all) { return t && all.indexOf(t) === i; }).slice(0, max);
    }
    var lib = getLocalLibrary();
    var updated = null;
    var items = lib.items.map(function (it) {
      if (!it || it.id !== itemId) return it;
      updated = Object.assign({}, it, { category: c.category, categoryEdited: true, tags: words(c.tags, 18), moods: words(c.moods, 8), tagsEdited: true });
      return updated;
    });
    if (!updated) return { ok: false, error: "Arquivo não encontrado na biblioteca." };
    var saved = saveLocalLibrary({ folders: lib.folders, items: items, excluded: lib.excluded });
    return saved && saved.ok === false ? saved : { ok: true, item: updated };
  }

  function clearLocalLibrary() {
    return saveLocalLibrary({ folders: [], items: [], excluded: [] });
  }

  function getStorageMeta() {
    var raw = readJsonSafe("storage-meta.json", function () {
      return { lastMediumCleanupAt: "", lastLongCleanupAt: "", lastBytesFreed: 0 };
    });
    return {
      lastMediumCleanupAt: String(raw.lastMediumCleanupAt || ""),
      lastLongCleanupAt: String(raw.lastLongCleanupAt || ""),
      lastBytesFreed: Number(raw.lastBytesFreed || 0)
    };
  }

  function saveStorageMeta(meta) {
    if (!meta || typeof meta !== "object") return;
    writeJsonAtomic("storage-meta.json", {
      lastMediumCleanupAt: String(meta.lastMediumCleanupAt || ""),
      lastLongCleanupAt: String(meta.lastLongCleanupAt || ""),
      lastBytesFreed: Number(meta.lastBytesFreed || 0)
    });
  }

  function buildHubBusPayload() {
    var commands = [
      { id: "open-panel", name: "Caecilia: Abrir Biblioteca", description: "Abre o painel de músicas, SFX, vídeos e acervo histórico livres." },
      { id: "ai-suggest-playhead", name: "Caecilia: Sugestão IA no Playhead", description: "Analisa a cena atual e sugere músicas e SFX." },
      { id: "copy-project-credits", name: "Caecilia: Copiar Créditos CC BY", description: "Compila os créditos obrigatórios do projeto." },
      { id: "run-security-audit", name: "Caecilia: Verificar Fontes (Watchdog)", description: "Checa integridade HTTPS e quarentena dos bancos." }
    ];
    var fav = getFavorites();
    for (var i = 0; i < fav.searches.length && i < 20 && commands.length < MAX_HUB_COMMANDS; i++) {
      var s = fav.searches[i];
      var cid = sanitizeId("search-" + s.id);
      if (!cid) continue;
      commands.push({
        id: cid,
        name: "Caecilia: Buscar \"" + s.query.slice(0, 40) + "\"",
        description: "Abre busca salva (" + s.category + ")."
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
    ALLOWED_PROVIDER_IDS: ALLOWED_PROVIDER_IDS,
    ALLOWED_SECRET_KEYS: ALLOWED_SECRET_KEYS,
    storage: storage,
    dataDir: dataDir,
    cacheDir: cacheDir,
    mcpDir: mcpDir,
    logsDir: storage.logsDir,
    ensureDir: ensureDir,
    getConfig: getConfig,
    saveConfig: saveConfig,
    validateConfig: validateConfig,
    getSecrets: getSecrets,
    saveSecret: saveSecret,
    getSecretStatus: getSecretStatus,
    getLockedSecrets: getLockedSecrets,
    prepareSecrets: prepareSecrets,
    getFavorites: getFavorites,
    toggleFavoriteItem: toggleFavoriteItem,
    saveMoodSearch: saveMoodSearch,
    removeMoodSearch: removeMoodSearch,
    getProjectCredits: getProjectCredits,
    recordProjectCredit: recordProjectCredit,
    clearProjectCredits: clearProjectCredits,
    sanitizeProjectKey: sanitizeProjectKey,
    getWatchdogState: getWatchdogState,
    saveWatchdogState: saveWatchdogState,
    getCacheStats: getCacheStats,
    getEffectiveDownloadDir: getEffectiveDownloadDir,
    clearMediaCache: clearMediaCache,
    getSearchCacheEntry: getSearchCacheEntry,
    setSearchCacheEntry: setSearchCacheEntry,
    getLexiconEntry: getLexiconEntry,
    setLexiconEntry: setLexiconEntry,
    getLocalLibrary: getLocalLibrary,
    saveLocalLibrary: saveLocalLibrary,
    upsertLocalFolderItems: upsertLocalFolderItems,
    upsertSingleLocalItems: upsertSingleLocalItems,
    addWatchedLocalItems: addWatchedLocalItems,
    applyAudioAnalysis: applyAudioAnalysis,
    applySoundTags: applySoundTags,
    correctLocalItem: correctLocalItem,
    removeLocalFolder: removeLocalFolder,
    removeLocalItem: removeLocalItem,
    updateLocalItemCategory: updateLocalItemCategory,
    clearLocalLibrary: clearLocalLibrary,
    getStorageMeta: getStorageMeta,
    saveStorageMeta: saveStorageMeta,
    getHubConfig: function () { return storage.getHubConfig(); },
    saveHubConfig: function (cfg) { return storage.saveHubConfig(cfg); },
    buildHubBusPayload: buildHubBusPayload
  };
}

module.exports = {
  PLUGIN_ID: PLUGIN_ID,
  PLUGIN_NAME: PLUGIN_NAME,
  PLUGIN_VERSION: PLUGIN_VERSION,
  ALLOWED_PROVIDER_IDS: ALLOWED_PROVIDER_IDS,
  ALLOWED_SECRET_KEYS: ALLOWED_SECRET_KEYS,
  defaultCaeciliaConfig: defaultCaeciliaConfig,
  createCaeciliaStore: createCaeciliaStore
};
