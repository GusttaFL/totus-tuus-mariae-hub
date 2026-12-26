"use strict";

var fs = require("fs");
var path = require("path");

var PLUGIN_ID = "com.totustuusmariae.caecilia";
var PLUGIN_NAME = "Caecilia";
var PLUGIN_VERSION = "1.1.0";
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
    geminiModel: "gemini-2.5-flash",
    geminiOptIn: false,
    defenderScanOnDownload: true,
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

  function writeJsonAtomic(name, data) {
    var fp = resolveDataFile(name);
    ensureDir(dataDir);
    var tmp = fp + ".tmp-" + process.pid + "-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, fp);
    return { written: true, path: fp };
  }

  function readJsonSafe(name, fallbackFactory) {
    var fp = resolveDataFile(name);
    if (!fs.existsSync(fp)) return fallbackFactory();
    try {
      var raw = fs.readFileSync(fp, "utf8");
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || hasProtoKey(parsed)) {
        throw new Error("JSON inválido.");
      }
      return parsed;
    } catch (_e) {
      try {
        fs.copyFileSync(fp, fp + ".corrupt-" + Date.now() + ".bak");
      } catch (_b) {}
      var recovered = fallbackFactory();
      writeJsonAtomic(name, recovered);
      return recovered;
    }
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
      next.geminiModel = gm;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "geminiOptIn")) {
      if (typeof raw.geminiOptIn !== "boolean") return { ok: false, error: "geminiOptIn deve ser booleano." };
      next.geminiOptIn = raw.geminiOptIn;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "defenderScanOnDownload")) {
      if (typeof raw.defenderScanOnDownload !== "boolean") return { ok: false, error: "defenderScanOnDownload deve ser booleano." };
      next.defenderScanOnDownload = raw.defenderScanOnDownload;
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

  // ---- Separate secrets store (NEVER exported or logged!) ----
  function getSecrets() {
    var raw = readJsonSafe("caecilia-secrets.json", function () { return {}; });
    var clean = {};
    var keys = Object.keys(ALLOWED_SECRET_KEYS);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (typeof raw[k] === "string" && raw[k].trim()) {
        clean[k] = raw[k].trim().slice(0, 256);
      }
    }
    return clean;
  }

  function saveSecret(keyName, value) {
    var k = String(keyName || "").trim().toLowerCase();
    if (!ALLOWED_SECRET_KEYS[k]) return { ok: false, error: "Chave de API não suportada." };
    var sec = getSecrets();
    var v = String(value || "").trim();
    if (!v) {
      delete sec[k];
    } else {
      if (v.length > 256 || /[\r\n\0]/.test(v)) return { ok: false, error: "Formato de chave inválido." };
      sec[k] = v;
    }
    writeJsonAtomic("caecilia-secrets.json", sec);
    return { ok: true, hasKey: Boolean(sec[k]) };
  }

  function getSecretStatus() {
    var sec = getSecrets();
    var out = {};
    var keys = Object.keys(ALLOWED_SECRET_KEYS);
    for (var i = 0; i < keys.length; i++) out[keys[i]] = Boolean(sec[keys[i]]);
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
    if (fs.existsSync(cacheDir)) {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
    return { ok: true };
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
