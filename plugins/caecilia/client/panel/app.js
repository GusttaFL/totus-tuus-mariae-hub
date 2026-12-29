(function () {
  "use strict";

  var cepRequire = (typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function")
    ? window.cep_node.require
    : ((typeof window !== "undefined" && typeof window.require === "function") ? window.require : null);

  var fs = cepRequire ? cepRequire("fs") : null;
  var path = cepRequire ? cepRequire("path") : null;
  var os = cepRequire ? cepRequire("os") : null;

  var PLUGIN_ID = "com.totustuusmariae.caecilia";

  function getExtensionRoot() {
    try {
      if (typeof window !== "undefined" && window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        var raw = String(window.__adobe_cep__.getSystemPath("extension") || "");
        if (raw) {
          var cleaned = raw.replace(/^file:\/\//i, "");
          if (/^\/[a-zA-Z]:/.test(cleaned)) cleaned = cleaned.slice(1);
          try { cleaned = decodeURIComponent(cleaned); } catch (_d) {}
          if (path && fs) {
            cleaned = path.normalize(cleaned);
            if (fs.existsSync(cleaned)) return cleaned;
          }
        }
      }
    } catch (_e) {}
    if (path) return path.resolve(__dirname, "..", "..");
    return "";
  }

  function writePanelError(err) {
    try {
      if (!fs || !path || !os) return;
      var appData = process.env.APPDATA || path.join(os.homedir(), ".totus-tuus-mariae-hub");
      var logDir = path.join(appData, "TotusTuusMariaeHub", "logs");
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      fs.appendFileSync(
        path.join(logDir, "caecilia-panel-error.log"),
        new Date().toISOString() + " [PANEL ERROR] " + ((err && (err.stack || err.message)) || String(err)) + "\n",
        "utf8"
      );
    } catch (_e) {}
  }

  function parseNumericToken(raw, fallback) {
    if (raw === undefined || raw === null) return fallback;
    var n = parseFloat(String(raw));
    if (!isFinite(n) || isNaN(n)) return fallback;
    return n;
  }

  function createCepEvent(type, dataObj) {
    return {
      type: String(type),
      scope: "APPLICATION",
      appId: "PPRO",
      extensionId: PLUGIN_ID + ".panel",
      data: JSON.stringify(dataObj || {})
    };
  }

  function dispatchCepEvent(type, dataObj) {
    try {
      if (typeof window !== "undefined" && window.__adobe_cep__) {
        window.__adobe_cep__.dispatchEvent(createCepEvent(type, dataObj));
      }
    } catch (_e) {}
  }

  function escapeHtml(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function $(id) { return document.getElementById(id); }

  function systemExe(name) {
    return cepRequire(path.join(pluginRoot, "lib", "local-guard.js")).systemExe(name);
  }

  var statusTimer = 0;
  // Aviso fica no rodapé, visível em qualquer aba, e sai sozinho (erro só sai com clique)
  function setStatus(msg, kind) {
    var el = $("cc-status");
    if (!el) return;
    clearTimeout(statusTimer);
    el.textContent = String(msg || "");
    el.className = "cc-status" + (msg ? " is-open" : "") + (kind ? " is-" + kind : "");
    if (msg && kind !== "err") statusTimer = setTimeout(function () { setStatus(""); }, kind === "ok" ? 7000 : (kind === "warn" ? 14000 : 60000));
  }

  function formatCount(n) { return Number(n || 0).toLocaleString("pt-BR"); }

  // Arquivo de dados preso por outro programa: nada foi apagado, mas a pessoa precisa saber que não salvou
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("error", function (ev) {
      if (ev && ev.error && ev.error.code === "TTM_STORAGE_BUSY") setStatus(ev.error.message, "err");
    });
  }

  var ORNAMENT_SVGS = {
    scriptorium: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M1 15V4L4 1h11"/><path d="M3.5 11V5.5L5.5 3.5H11" opacity="0.55"/><circle cx="3" cy="3" r="1" fill="currentColor"/></svg>',
    aquinas: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1 13V1h12"/><path d="M5 1v4H1" opacity="0.65"/></svg>',
    gothic: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M1 14V4L4 1h10"/><path d="M1 8c3 0 7-4 7-7" opacity="0.65"/></svg>',
    off: ""
  };

  // Bulletproof CEP 12 --mixed-context UMD resolution
  var pluginRoot = getExtensionRoot();
  var themeEngine = window.TTMThemeEngine || null;
  var sentiment = window.CaeciliaSentimentEngine || null;
  if (!themeEngine && cepRequire && path && pluginRoot) {
    try { themeEngine = cepRequire(path.join(pluginRoot, "client", "shared", "theme-engine", "theme-engine.js")); } catch (_te) {}
  }
  if (!sentiment && cepRequire && path && pluginRoot) {
    try { sentiment = cepRequire(path.join(pluginRoot, "client", "shared", "sentiment-engine.js")); } catch (_se) {}
  }

  if (!sentiment) {
    var initErr = new Error("CaeciliaSentimentEngine não carregou.");
    writePanelError(initErr);
    setStatus(initErr.message, "err");
    return;
  }

  var core = null;
  var storeMod = null;
  var secMod = null;
  var providersMod = null;
  var aiMod = null;
  var optMod = null;
  var localLibMod = null;
  var FOLDER_WATCH = null;
  var AUDIO_AN = null;
  var SOUND_REC = null;
  var DEFAULT_GEMINI_MODEL = "";
  var STORE = null;
  var WATCHDOG = null;
  var MEDIA_HUB = null;
  var builtInThemesDir = "";

  if (cepRequire && path && pluginRoot) {
    try {
      core = cepRequire(path.join(pluginRoot, "lib", "core-bridge"));
      storeMod = cepRequire(path.join(pluginRoot, "lib", "caecilia-store.js"));
      secMod = cepRequire(path.join(pluginRoot, "lib", "source-security.js"));
      providersMod = cepRequire(path.join(pluginRoot, "lib", "media-providers.js"));
      aiMod = cepRequire(path.join(pluginRoot, "lib", "ai-advisor.js"));
      DEFAULT_GEMINI_MODEL = cepRequire(path.join(pluginRoot, "lib", "gemini-model.js")).DEFAULT_GEMINI_MODEL;
      optMod = cepRequire(path.join(pluginRoot, "lib", "storage-optimizer.js"));
      localLibMod = cepRequire(path.join(pluginRoot, "lib", "local-library.js"));
      AUDIO_AN = cepRequire(path.join(pluginRoot, "lib", "audio-analyzer.js"));
      SOUND_REC = cepRequire(path.join(pluginRoot, "lib", "sound-recognizer.js"));
      builtInThemesDir = path.join(pluginRoot, "client", "shared", "theme-engine", "themes");

      STORE = storeMod.createCaeciliaStore({ core: core });
      WATCHDOG = secMod.createSourceWatchdog({
        store: STORE,
        onUpdate: function () { renderWatchdog(); }
      });
      MEDIA_HUB = providersMod.createMediaHub({
        store: STORE,
        watchdog: WATCHDOG
      });
    } catch (eLoad) {
      writePanelError(eLoad);
      setStatus("Erro ao carregar módulos internos: " + eLoad.message, "err");
    }
  }

  var hostLoadedChecked = false;
  var hostJson2Path = path && pluginRoot ? path.join(pluginRoot, "host", "json2.jsx") : "";
  var hostPproPath = path && pluginRoot ? path.join(pluginRoot, "host", "PPRO.jsx") : "";
  var themeJsonCache = {};

  var state = {
    tab: "explore",
    category: "sound",
    aiScope: "todo",
    archiveSource: "ALL",
    creditsFilter: "all",
    compass: null,
    aiMode: "local",
    projectKey: "default",
    projectName: "",
    lastItemsByKey: {},
    lastSearchResult: null,
    lastHostError: "",
    hubConfigCache: null,
    favoritesCache: null,
    preloadedArtBase: "",
    lastHostPingMs: 0,
    searchSeqId: 0,
    activeSearchAbort: null,
    previewToken: 0,
    activePreviewAbort: null,
    activeFullAbort: null,
    activeAudioDeck: "a",
    audioBlobUrls: { a: "", b: "" },
    crossfadeTimer: 0,
    previewBlobUrl: "",
    previewCache: {},
    previewSeeking: false,
    activeVideoAbort: null,
    activeVideoFullAbort: null,
    videoPartial: false,
    videoLastValidTime: 0,
    videoBlobUrl: "",
    videoPreviewCache: {},
    videoSeeking: false,
    localOnly: false,
    source: "all",
    lastCatByKind: {},
    compassQuery: "",
    localSubCategory: "ALL",
    activeScanAbort: null,
    activeAiCatAbort: null,
    folderDialogOpen: false,
    activeFolderPickerChild: null,
    mcpWatchTimer: 0,
    mcpLastSeenResponseMtime: 0,
    mcpPendingRequestAtMs: 0,
    pendingScrollToResults: false,
    pendingFolderScan: null,
    previewItem: null,
    liveNewItems: [],
    activeMeasure: null,
    measureAgain: false,
    keyVerifyStatus: {},
    thumbBlobCache: {},
    thumbBlobOrder: [],
    thumbRetryQueue: [],
    thumbRetryActive: 0,
    pendingImportItem: null,
    suggestTimer: 0,
    liveSearchTimer: 0,
    instantSearchCache: {},
    instantSearchOrder: [],
    config: STORE ? STORE.getConfig() : {
      themePreset: "caecilia-rubric",
      syncGlobalHubTheme: true,
      ornamentStyle: "scriptorium",
      engravingOpacity: 12,
      bgArtOpacity: 12,
      previewVolume: 0.5,
      previewMuted: false,
      licenseMode: "separated_all",
      aiMode: "local",
      geminiModel: DEFAULT_GEMINI_MODEL,
      geminiOptIn: false,
      defenderScanOnDownload: true,
      autoOptimizeStorage: true,
      defaultStillDurationSec: 5,
      addLicenseMarker: true,
      downloadDir: "",
      firstImportNoticeAccepted: false,
      enabledProviders: {},
      screenArtExplore: "assets/art-caecilia.jpg",
      screenArtAi: "assets/art-archangel.jpg",
      screenArtArchive: "assets/art-augustine.jpg",
      screenArtCredits: "assets/art-aquinas.jpg",
      screenArtSecurity: "assets/art-mary.jpg"
    }
  };

  function escapeJsxPath(p) {
    return JSON.stringify(String(p || "").replace(/\\/g, "/")).slice(1, -1); // o texto entra entre aspas no script
  }

  function ensureHostLoaded() {
    if (hostLoadedChecked) return Promise.resolve(true);
    return new Promise(function (resolve) {
      if (typeof window === "undefined" || !window.__adobe_cep__) return resolve(false);
      window.__adobe_cep__.evalScript("typeof $._TTM_CAECILIA === \"object\"", function (res) {
        if (res === "true") { hostLoadedChecked = true; return resolve(true); }
        var loader = "(function(){try{if(typeof JSON!=='object'){$.evalFile(\"" +
          escapeJsxPath(hostJson2Path) + "\");}$.evalFile(\"" +
          escapeJsxPath(hostPproPath) + "\");return typeof $._TTM_CAECILIA==='object'?'ok':'missing';}catch(e){return 'err:'+e.message;}})()";
        window.__adobe_cep__.evalScript(loader, function (r2) {
          if (r2 === "ok") {
            hostLoadedChecked = true;
            state.lastHostError = "";
            resolve(true);
          } else {
            hostLoadedChecked = false;
            state.lastHostError = String(r2 || "erro ao carregar PPRO.jsx");
            writePanelError(new Error("Host PPRO.jsx loader failed: " + state.lastHostError));
            resolve(false);
          }
        });
      });
    });
  }

  function evalHost(fnName, payload) {
    return ensureHostLoaded().then(function () {
      return new Promise(function (resolve) {
        if (typeof window === "undefined" || !window.__adobe_cep__) {
          return resolve({ ok: false, error: "Premiere Pro CEP indisponível." });
        }
        var safeFn = String(fnName || "").replace(/[^a-zA-Z0-9_]/g, "");
        var call;
        if (payload !== undefined) {
          var escaped = JSON.stringify(payload)
            .replace(/\\/g, "\\\\")
            .replace(/'/g, "\\'")
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n")
            // Quebras de linha Unicode (em nome de arquivo ou de sequência) encerrariam o texto no meio do comando
            .replace(/[\u2028\u2029]/g, function (c) { return "\\\\u" + c.charCodeAt(0).toString(16); });
          call = "$._TTM_CAECILIA." + safeFn + "('" + escaped + "')";
        } else {
          call = "$._TTM_CAECILIA." + safeFn + "()";
        }
        window.__adobe_cep__.evalScript(call, function (result) {
          if (!result || result === "EvalScript error.") {
            return resolve({ ok: false, error: "Erro ExtendScript: " + String(result) });
          }
          try { resolve(JSON.parse(result)); } catch (_e) { resolve({ ok: false, error: "Resposta inválida do host." }); }
        });
      });
    });
  }

  /* -------------------- THEME, SACRED ART & ORNAMENTS -------------------- */
  var KNOWN_THEMES = {
    "caecilia-rubric": true,
    "cathedral-vitral": true,
    "christ-is-king": true,
    "christ-is-king-aurum": true,
    "gothic-relic": true,
    "wireframe-lowfi": true
  };

  function sanitizeProjectKeyLocal(raw) {
    if (STORE && typeof STORE.sanitizeProjectKey === "function") {
      return STORE.sanitizeProjectKey(raw);
    }
    var s = String(raw || "default")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "_")
      .replace(/\.{2,}/g, "_")
      .replace(/^[._-]+/, "")
      .replace(/[._-]+$/, "")
      .slice(0, 64);
    return s || "default";
  }

  function getHubConfigCached(forceRefresh) {
    if (!STORE) return { activeTheme: "caecilia-rubric", themeOverrides: {} };
    if (forceRefresh || !state.hubConfigCache) {
      state.hubConfigCache = STORE.getHubConfig() || { activeTheme: "caecilia-rubric", themeOverrides: {} };
    }
    return state.hubConfigCache;
  }

  function getFavoritesCached(forceRefresh) {
    if (!STORE) return { items: [], searches: [] };
    if (forceRefresh || !state.favoritesCache) {
      state.favoritesCache = STORE.getFavorites() || { items: [], searches: [] };
    }
    return state.favoritesCache;
  }

  function readThemeBundleCached(themeId) {
    if (!themeEngine || !fs || !path) return null;
    var safeId = themeEngine.sanitizeThemeId(themeId);
    if (!safeId) return null;
    if (Object.prototype.hasOwnProperty.call(themeJsonCache, safeId)) {
      return themeJsonCache[safeId];
    }
    var builtInDir = path.join(builtInThemesDir, safeId);
    var builtInJson = path.join(builtInDir, "theme.json");
    if (fs.existsSync(builtInJson)) {
      try {
        var bObj = JSON.parse(fs.readFileSync(builtInJson, "utf8"));
        var bBundle = {
          id: safeId,
          themeObj: bObj,
          hasCss: fs.existsSync(path.join(builtInDir, "theme.css")),
          baseUrl: "../shared/theme-engine/themes/" + encodeURIComponent(safeId)
        };
        themeJsonCache[safeId] = bBundle;
        return bBundle;
      } catch (be) {
        writePanelError(be);
        return null;
      }
    }
    var userThemesDir = (STORE && STORE.storage && STORE.storage.userThemesDir) ? STORE.storage.userThemesDir : "";
    if (userThemesDir) {
      var userDir = path.join(userThemesDir, safeId);
      var userJson = path.join(userDir, "theme.json");
      if (fs.existsSync(userJson)) {
        try {
          var uObj = JSON.parse(fs.readFileSync(userJson, "utf8"));
          var uBundle = {
            id: safeId,
            themeObj: uObj,
            hasCss: fs.existsSync(path.join(userDir, "theme.css")),
            baseUrl: "file:///" + userDir.replace(/\\/g, "/")
          };
          themeJsonCache[safeId] = uBundle;
          return uBundle;
        } catch (ue) {
          writePanelError(ue);
          return null;
        }
      }
    }
    return null;
  }

  function preloadThemeArtwork(baseUrl) {
    if (typeof Image !== "function" || !baseUrl || state.preloadedArtBase === baseUrl) return;
    if (baseUrl.indexOf("wireframe-lowfi") !== -1) {
      state.preloadedArtBase = baseUrl;
      return;
    }
    state.preloadedArtBase = baseUrl;
    var arts = [
      "assets/art-caecilia.jpg",
      "assets/art-archangel.jpg",
      "assets/art-augustine.jpg",
      "assets/art-aquinas.jpg",
      "assets/art-mary.jpg"
    ];
    for (var i = 0; i < arts.length; i++) {
      var img = new Image();
      img.decoding = "async";
      img.src = baseUrl + "/" + arts[i];
    }
  }

  function resolveEffectiveThemeId(hubCfgOverride) {
    var preset = state.config.themePreset || "caecilia-rubric";
    var hc = hubCfgOverride || ((state.config.syncGlobalHubTheme !== false || preset === "hub") ? getHubConfigCached(false) : null);
    if (state.config.syncGlobalHubTheme !== false && hc && hc.activeTheme) {
      if (KNOWN_THEMES[hc.activeTheme] || readThemeBundleCached(hc.activeTheme)) {
        return hc.activeTheme;
      }
    }
    if (preset === "hub" && hc && hc.activeTheme) {
      return (KNOWN_THEMES[hc.activeTheme] || readThemeBundleCached(hc.activeTheme)) ? hc.activeTheme : "christ-is-king";
    }
    return (KNOWN_THEMES[preset] || readThemeBundleCached(preset)) ? preset : "caecilia-rubric";
  }

  function updateTabArtwork(tabId, baseUrlOverride) {
    var t = tabId || state.tab || "explore";
    var artRel = state.config.screenArtExplore || "assets/art-caecilia.jpg";
    if (t === "ai" || t === "archive") artRel = state.config.screenArtAi || "assets/art-archangel.jpg";
    else if (t === "credits") artRel = state.config.screenArtCredits || "assets/art-aquinas.jpg";
    else if (t === "security") artRel = state.config.screenArtSecurity || "assets/art-mary.jpg";

    var themeId = resolveEffectiveThemeId();
    if (!artRel || artRel === "none" || themeId === "wireframe-lowfi") {
      document.documentElement.style.setProperty("--ttm-active-screen-art", "none");
      return;
    }
    var base = baseUrlOverride || ("../shared/theme-engine/themes/" + encodeURIComponent(themeId));
    var url = base + "/" + artRel;
    var pos = themeEngine ? themeEngine.getArtFocalPosition(artRel, "right 18%") : "right 18%";
    document.documentElement.style.setProperty("--ttm-active-screen-art", 'url("' + url + '")');
    document.documentElement.style.setProperty("--ttm-active-screen-pos", pos);
  }

  function applyVisualTheme(explicitThemeId, hubCfgOverride) {
    var hubCfg = hubCfgOverride || getHubConfigCached(false);
    var themeId = (explicitThemeId && (KNOWN_THEMES[explicitThemeId] || readThemeBundleCached(explicitThemeId)))
      ? explicitThemeId
      : resolveEffectiveThemeId(hubCfg);
    var orn = state.config.ornamentStyle || "scriptorium";
    var rawOp = (state.config.bgArtOpacity !== undefined) ? state.config.bgArtOpacity : state.config.engravingOpacity;
    var op = parseNumericToken(rawOp, 12);
    if (op < 0) op = 0;
    if (op > 45) op = 45;

    // ALL themes go through the exact same themeEngine.applyThemeToDocument() path (with data-href guard)
    document.documentElement.removeAttribute("data-cc-preset");
    var activeBaseUrl = "";
    if (themeEngine) {
      var bundle = readThemeBundleCached(themeId) || readThemeBundleCached(themeEngine.DEFAULT_THEME_ID);
      if (bundle) {
        activeBaseUrl = bundle.baseUrl;
        var ov = (state.config.syncGlobalHubTheme !== false && hubCfg) ? (hubCfg.themeOverrides || {}) : {};
        ov = Object.assign({}, ov, { "bg-overlay-opacity": String(op / 100) });
        themeEngine.applyThemeToDocument(bundle.themeObj, {
          assetBaseUrl: bundle.baseUrl,
          overrides: ov,
          cssHref: bundle.hasCss ? (bundle.baseUrl + "/theme.css") : null
        });
        preloadThemeArtwork(bundle.baseUrl);
      }
    }

    document.documentElement.setAttribute("data-ttm-ornaments", orn);
    document.documentElement.style.setProperty("--ttm-bg-overlay-opacity", String(op / 100));
    $("lbl-engraving-op").textContent = Math.round(op) + "%";
    $("cfg-engraving-op").value = String(Math.round(op));
    if (KNOWN_THEMES[themeId]) $("cfg-theme-preset").value = themeId;
    $("cfg-ornament-style").value = orn;
    if ($("cfg-sync-hub")) $("cfg-sync-hub").checked = (state.config.syncGlobalHubTheme !== false);
    if ($("cfg-art-explore")) $("cfg-art-explore").value = state.config.screenArtExplore || "assets/art-caecilia.jpg";
    if ($("cfg-art-ai")) $("cfg-art-ai").value = state.config.screenArtAi || "assets/art-archangel.jpg";
    if ($("cfg-art-security")) $("cfg-art-security").value = state.config.screenArtSecurity || "assets/art-mary.jpg";

    var markup = ORNAMENT_SVGS[orn] || "";
    var corners = document.querySelectorAll(".cc-corner");
    for (var i = 0; i < corners.length; i++) corners[i].innerHTML = markup;
    updateTabArtwork(state.tab, activeBaseUrl);
  }

  function broadcastGlobalTheme(themeId) {
    if (!STORE) return;
    var safeId = (KNOWN_THEMES[themeId] || readThemeBundleCached(themeId)) ? themeId : "caecilia-rubric";
    var cur = getHubConfigCached(true);
    var op = parseNumericToken(state.config.bgArtOpacity, 12);
    var ov = Object.assign({}, cur.themeOverrides || {}, { "bg-overlay-opacity": String(op / 100) });
    // Clear stale accent overrides so the newly chosen native theme palette shows authentically across all plugins!
    delete ov.accent;
    delete ov["accent-2"];
    var candidate = { brand: "Totus Tuus Mariae", activeTheme: safeId, themeOverrides: ov };
    var next = candidate;
    if (core && typeof core.validateHubConfig === "function") {
      var chk = core.validateHubConfig(candidate, cur);
      if (!chk.ok) {
        setStatus(chk.error, "err");
        return;
      }
      next = chk.value;
    }
    STORE.saveHubConfig(next);
    state.hubConfigCache = next;
    dispatchCepEvent("com.totustuusmariae.hub.themeChanged", next);
  }

  /* -------------------- TABS -------------------- */
  function switchTab(tabId) {
    if (tabId === "archive") {
      tabId = "explore";
      state.category = "historical";
      renderCategories();
      syncHistSubbar();
      renderSuggestionsBar($("inp-search").value);
    }
    if (tabId !== "explore") {
      stopAllPreviews();
      sweepShortTermRam(true);
    }
    state.tab = tabId;
    var tabs = document.querySelectorAll(".cc-tab");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle("ttm-btn-active", tabs[i].getAttribute("data-tab") === tabId);
    }
    var secs = document.querySelectorAll(".cc-section");
    for (var j = 0; j < secs.length; j++) {
      secs[j].classList.toggle("is-active", secs[j].id === "tab-" + tabId);
    }
    updateTabArtwork(tabId);
    if (tabId === "credits") renderCreditsAndFavorites();
    if (tabId === "security") { renderWatchdog(); renderDownloadDirUi(); renderStorageOptimizerUi(); }
  }

  /* -------------------- CATEGORIES & SEARCH -------------------- */
  function syncHistSubbar() {
    var box = $("cc-hist-subbar");
    if (!box) return;
    box.style.display = (state.category === "historical" || state.category === "maps") ? "flex" : "none";
  }

  // Escolhas grandes; o tipo detalhado aparece na linha de baixo só quando faz sentido
  var KINDS = [
    { id: "sound", label: "Sons", cats: ["sound", "music", "sfx", "ambience"] },
    { id: "video", label: "Vídeos", cats: ["video"] },
    { id: "image", label: "Imagens e ícones", cats: ["image", "historical", "maps", "texture", "icon", "logo"] },
    { id: "all", label: "Tudo", cats: ["ALL"] }
  ];

  // "sound" só existe na tela e na busca; os outros módulos conhecem as categorias de sempre
  function textCategory() { return state.category === "sound" ? "ALL" : state.category; }

  function kindOfCategory(cat) {
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i].cats.indexOf(cat) !== -1) return KINDS[i];
    return null;
  }

  function syncSourceUi() {
    state.localOnly = state.source === "pc";
    var btns = document.querySelectorAll(".js-src");
    for (var i = 0; i < btns.length; i++) {
      var on = state.category !== "my_imports" && btns[i].getAttribute("data-src") === state.source;
      btns[i].classList.toggle("is-active", on);
      btns[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function renderCategories() {
    var html = "";
    var kind = kindOfCategory(state.category);
    if (kind) state.lastCatByKind[kind.id] = state.category;
    $("cc-kind-strip").innerHTML = KINDS.map(function (k) {
      return '<button type="button" class="cc-chip js-kind ' + (k === kind ? "is-active" : "") + '" data-kind="' + k.id + '" aria-pressed="' + (k === kind) + '">' + k.label + '</button>';
    }).join("");
    syncSourceUi();
    var cats = sentiment.MEDIA_CATEGORIES;
    var localCount = (STORE && typeof STORE.getLocalLibrary === "function")
      ? ((STORE.getLocalLibrary().items || []).length)
      : 0;
    var mine = $("btn-my-imports");
    var inMine = state.category === "my_imports";
    $("cc-mine-count").textContent = localCount ? formatCount(localCount) : "";
    mine.classList.toggle("is-current", inMine);
    mine.setAttribute("aria-pressed", inMine ? "true" : "false");
    $("cc-refine-row").style.display = inMine ? "none" : "";
    $("inp-search").placeholder = inMine ? "Buscar nos seus arquivos..." : "Buscar sentimento, instrumento, cena ou ícone...";
    if (kind && kind.id === "sound") {
      html = '<button type="button" class="cc-chip js-cat ' + (state.category === "sound" ? "is-active" : "") + '" data-cat="sound">Todos</button>';
    }
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      if (!kind || kind.cats.length < 2 || kind.cats.indexOf(c.id) === -1) continue;
      var lbl = c.label;
      html += '<button type="button" class="cc-chip js-cat ' + (state.category === c.id ? "is-active" : "") + '" data-cat="' + escapeHtml(c.id) + '">' + escapeHtml(lbl) + '</button>';
    }
    $("cc-cat-strip").innerHTML = html;
    $("cc-cat-strip").style.display = html ? "flex" : "none";
    syncHistSubbar();
    if (typeof renderMyImportsPanel === "function") renderMyImportsPanel();
  }

  function renderSuggestionsBar(rawQuery) {
    var box = $("cc-suggest-bar");
    if (!box) return;
    // Sem texto digitado, a lista já mostra exemplos: sugestões só ocupariam a tela
    if (!String(rawQuery || "").trim()) {
      box.style.display = "none";
      return;
    }
    var info = sentiment.suggestAsYouType(rawQuery, textCategory());
    if (!info || (!info.didYouMean && (!info.suggestions || !info.suggestions.length))) {
      box.style.display = "none";
      return;
    }
    var html = "";
    if (info.didYouMean && sentiment.normalizeText(info.didYouMean) !== sentiment.normalizeText(rawQuery)) {
      html += '<button type="button" class="cc-typo-pill js-apply-sug" data-q="' + escapeHtml(info.didYouMean) + '" data-cat="' + escapeHtml(state.category) + '">Você quis dizer: ' + escapeHtml(info.didYouMean) + '?</button>';
    }
    var sugs = info.suggestions || [];
    for (var i = 0; i < sugs.length; i++) {
      var s = sugs[i];
      if (info.didYouMean && s.query === info.didYouMean) continue;
      html += '<button type="button" class="cc-chip js-apply-sug" data-q="' + escapeHtml(s.query) + '" data-cat="' + escapeHtml(!s.cat || s.cat === "ALL" ? state.category : s.cat) + '" title="' + escapeHtml(s.reason || "") + '">' + escapeHtml(s.label) + '</button>';
    }
    box.innerHTML = html || "";
    box.style.display = html ? "flex" : "none";
  }

  function renderExpansion(exp) {
    var bar = $("cc-exp-bar");
    if (!bar) return;
    if (!exp || !exp.baseTerms.length) {
      bar.style.display = "none";
      bar.innerHTML = "";
      return;
    }
    var html = "<span>Expansão:</span>";
    var shownEn = (state.category === "music" && exp.apiMusicQuery) ? exp.apiMusicQuery : (exp.searchQuery || exp.englishQuery);
    if (shownEn) {
      var srcHint = exp.translationSource === "consensus" ? (" • consenso " + (exp.consensusSources || 2) + "x") : (exp.translationSource === "lexicon" ? " • dicionário" : "");
      html += '<span class="cc-badge cc-badge-muted">EN: ' + escapeHtml(shownEn + srcHint) + "</span>";
    }
    if (exp.bpmRange) html += '<span class="cc-badge cc-badge-muted">' + exp.bpmRange[0] + "–" + exp.bpmRange[1] + " BPM</span>";
    for (var i = 0; i < exp.expandedTerms.length && i < 6; i++) {
      html += '<button type="button" class="cc-chip js-exp-term" data-term="' + escapeHtml(exp.expandedTerms[i]) + '">' + escapeHtml(exp.expandedTerms[i]) + "</button>";
    }
    bar.innerHTML = html;
    bar.style.display = "flex";
  }

  /* -------------------- SECURE DUAL-DECK AUDIO & SAFE VIDEO PREVIEW PLAYERS -------------------- */
  function getAudioDeck(deckName) {
    return $(deckName === "b" ? "cc-audio-el-b" : "cc-audio-el");
  }

  function getActiveAudioEl() {
    return getAudioDeck(state.activeAudioDeck);
  }

  function getTargetVolume() {
    var vol = parseNumericToken(state.config.previewVolume, 0.5);
    if (vol < 0) vol = 0;
    if (vol > 1) vol = 1;
    return vol;
  }

  function setQualityPill(elId, text, cls) {
    var el = $(elId);
    if (!el) return;
    if (!text) {
      el.style.display = "none";
      el.textContent = "";
      return;
    }
    el.textContent = text;
    el.className = "cc-badge " + (cls || "cc-badge-muted");
    el.style.display = "inline-flex";
  }

  function clearCrossfadeTimer() {
    if (state.crossfadeTimer) {
      clearInterval(state.crossfadeTimer);
      state.crossfadeTimer = 0;
    }
  }

  function formatTimeSec(s) {
    var v = Math.max(0, Math.floor(Number(s) || 0));
    var m = Math.floor(v / 60);
    var sec = v % 60;
    return (m < 10 ? "0" : "") + m + ":" + (sec < 10 ? "0" : "") + sec;
  }

  function mimeFromExt(ext) {
    var e = String(ext || "").toLowerCase();
    if (e === ".ogg") return "audio/ogg";
    if (e === ".wav") return "audio/wav";
    if (e === ".flac") return "audio/flac";
    if (e === ".m4a") return "audio/mp4";
    if (e === ".mp4") return "video/mp4";
    if (e === ".webm") return "video/webm";
    if (e === ".ogv") return "video/ogg";
    if (e === ".mov") return "video/quicktime";
    if (e === ".avi") return "video/x-msvideo";
    return "audio/mpeg";
  }

  function formatKb(bytes) {
    var b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + " MB";
    return Math.max(1, Math.round(b / 1024)) + " KB";
  }

  function syncPlayerVolumeUi() {
    var vol = getTargetVolume();
    var muted = Boolean(state.config.previewMuted);
    var activeAudio = getActiveAudioEl();
    var inactiveAudio = getAudioDeck(state.activeAudioDeck === "a" ? "b" : "a");
    var video = $("cc-video-el");
    if (activeAudio && !state.crossfadeTimer) { activeAudio.volume = vol; activeAudio.muted = muted; }
    if (inactiveAudio && !state.crossfadeTimer) { inactiveAudio.muted = muted; }
    if (video) { video.volume = vol; video.muted = muted; }
    var pct = Math.round(vol * 100);
    if ($("rng-audio-vol")) $("rng-audio-vol").value = String(pct);
    if ($("lbl-audio-vol")) $("lbl-audio-vol").textContent = muted ? "Mudo" : (pct + "%");
    if ($("ico-vol-on")) $("ico-vol-on").style.display = muted || pct === 0 ? "none" : "";
    if ($("ico-vol-off")) $("ico-vol-off").style.display = muted || pct === 0 ? "" : "none";
    if ($("rng-video-vol")) $("rng-video-vol").value = String(pct);
    if ($("lbl-video-vol")) $("lbl-video-vol").textContent = muted ? "Mudo" : (pct + "%");
    if ($("ico-vvol-on")) $("ico-vvol-on").style.display = muted || pct === 0 ? "none" : "";
    if ($("ico-vvol-off")) $("ico-vvol-off").style.display = muted || pct === 0 ? "" : "none";
  }

  function setPlayPauseIcon(isPlaying) {
    if ($("ico-audio-play")) $("ico-audio-play").style.display = isPlaying ? "none" : "";
    if ($("ico-audio-pause")) $("ico-audio-pause").style.display = isPlaying ? "" : "none";
    syncRowPlaying();
  }

  function setVideoPlayPauseIcon(isPlaying) {
    if ($("ico-video-play")) $("ico-video-play").style.display = isPlaying ? "none" : "";
    if ($("ico-video-pause")) $("ico-video-pause").style.display = isPlaying ? "" : "none";
  }

  function resetAudioDeck(deckName) {
    var el = getAudioDeck(deckName);
    if (el) {
      el.pause();
      el.removeAttribute("src");
      try { el.load(); } catch (_l) {}
    }
    if (state.audioBlobUrls[deckName]) {
      try { URL.revokeObjectURL(state.audioBlobUrls[deckName]); } catch (_r) {}
      state.audioBlobUrls[deckName] = "";
    }
  }

  function stopAndClosePlayer() {
    clearCrossfadeTimer();
    if (state.activePreviewAbort && typeof state.activePreviewAbort.abort === "function") {
      try { state.activePreviewAbort.abort(); } catch (_a) {}
    }
    state.activePreviewAbort = null;
    if (state.activeFullAbort && typeof state.activeFullAbort.abort === "function") {
      try { state.activeFullAbort.abort(); } catch (_a2) {}
    }
    state.activeFullAbort = null;
    resetAudioDeck("a");
    resetAudioDeck("b");
    state.activeAudioDeck = "a";
    if (state.previewBlobUrl) {
      try { URL.revokeObjectURL(state.previewBlobUrl); } catch (_e) {}
      state.previewBlobUrl = "";
    }
    if ($("rng-audio-seek")) $("rng-audio-seek").value = "0";
    if ($("lbl-audio-cur")) $("lbl-audio-cur").textContent = "00:00";
    if ($("lbl-audio-dur")) $("lbl-audio-dur").textContent = "00:00";
    setQualityPill("cc-audio-quality", "", "");
    setPlayPauseIcon(false);
    if ($("cc-player")) $("cc-player").classList.remove("is-open");
  }

  function stopAndCloseVideoPlayer() {
    if (state.activeVideoAbort && typeof state.activeVideoAbort.abort === "function") {
      try { state.activeVideoAbort.abort(); } catch (_a) {}
    }
    state.activeVideoAbort = null;
    if (state.activeVideoFullAbort && typeof state.activeVideoFullAbort.abort === "function") {
      try { state.activeVideoFullAbort.abort(); } catch (_a2) {}
    }
    state.activeVideoFullAbort = null;
    state.videoPartial = false;
    state.videoLastValidTime = 0;
    var video = $("cc-video-el");
    if (video) {
      video.pause();
      video.removeAttribute("src");
      try { video.load(); } catch (_l) {}
    }
    if (state.videoBlobUrl) {
      try { URL.revokeObjectURL(state.videoBlobUrl); } catch (_e) {}
      state.videoBlobUrl = "";
    }
    if ($("rng-video-seek")) $("rng-video-seek").value = "0";
    if ($("lbl-video-cur")) $("lbl-video-cur").textContent = "00:00";
    if ($("lbl-video-dur")) $("lbl-video-dur").textContent = "00:00";
    setQualityPill("cc-video-quality", "", "");
    setVideoPlayPauseIcon(false);
    if ($("cc-video-player")) $("cc-video-player").classList.remove("is-open");
  }

  // Destaca o cartão do que está tocando e guarda o item para o botão Importar do player
  function setPreviewItem(item) {
    state.previewItem = item || null;
    syncDock();
    var old = document.querySelectorAll(".cc-asset.is-previewing");
    for (var i = 0; i < old.length; i++) old[i].classList.remove("is-previewing", "is-playing");
    if (!item) return;
    var key = itemKey(item);
    var cards = document.querySelectorAll(".cc-asset[data-key]");
    for (var c = 0; c < cards.length; c++) {
      if (cards[c].getAttribute("data-key") === key) cards[c].classList.add("is-previewing");
    }
  }

  function isFavorite(item) {
    var key = itemKey(item);
    return getFavoritesCached(false).items.some(function (f) { return f && itemKey(f) === key; });
  }

  // Rodapé: botões, onda e formulário acompanham o item escolhido
  function syncDock() {
    var item = state.previewItem;
    $("cc-dock").classList.toggle("is-open", Boolean(item));
    $("cc-fix-panel").classList.remove("is-open");
    if (!item) {
      $("cc-image-player").classList.remove("is-open");
      $("cc-image-el").removeAttribute("src");
      return;
    }
    var fav = isFavorite(item);
    var favs = document.querySelectorAll(".js-dock-fav");
    for (var i = 0; i < favs.length; i++) {
      favs[i].setAttribute("aria-pressed", fav ? "true" : "false");
      favs[i].querySelector("span").textContent = fav ? "Salvo" : "Salvar";
    }
    var fixes = document.querySelectorAll(".js-dock-fix");
    for (var f = 0; f < fixes.length; f++) fixes[f].style.display = item.isLocal ? "" : "none";
    if (item.mediaKind === "audio") {
      $("cc-audio-wave").innerHTML = '<g class="cc-wave-base">' + waveRects(item, 60, 240, 30) + '</g><clipPath id="cc-wave-clip"><rect id="cc-wave-played" x="0" y="0" width="0" height="30"/></clipPath>' +
        '<g class="cc-wave-done" clip-path="url(#cc-wave-clip)">' + waveRects(item, 60, 240, 30) + '</g>';
    }
  }

  function waveRects(item, count, width, height) {
    var key = itemKey(item);
    var seed = 0;
    for (var s = 0; s < key.length; s++) seed += key.charCodeAt(s) * (s + 3);
    var step = width / count;
    var out = "";
    for (var i = 0; i < count; i++) {
      // Onda real quando o áudio já foi medido; senão, só decoração
      var v = item.peaks ? item.peaks[Math.floor(i * item.peaks.length / count)] / 99 : Math.abs(Math.sin((i + seed) * 0.45) * 0.72 + Math.cos(i * 0.8 + seed) * 0.28) * 0.6;
      var h = Math.max(2, Math.round(v * height));
      out += '<rect x="' + (i * step).toFixed(1) + '" y="' + ((height - h) / 2) + '" width="' + (step * 0.6).toFixed(1) + '" height="' + h + '"/>';
    }
    return out;
  }

  function openImagePreview(item, shownSrc) {
    stopAllPreviews();
    setPreviewItem(item);
    var img = $("cc-image-el");
    var lic = item.licenseInfo || sentiment.classifyLicense(item.license, item.sourceId);
    var info = [item.sourceName, lic.code];
    if (item.width && item.height) info.push(item.width + " × " + item.height);
    $("cc-image-title").textContent = item.title;
    $("cc-image-state").textContent = info.join(" · ");
    $("cc-image-stage").classList.toggle("is-checker", item.category === "icon" || item.category === "logo" || /\.(png|svg)$/i.test(item.localPath || ""));
    img.alt = item.title;
    img.onload = function () {
      if (item.isLocal && !item.isSvg && state.previewItem === item) $("cc-image-state").textContent = info.concat(img.naturalWidth + " × " + img.naturalHeight).join(" · ");
    };
    img.src = shownSrc;
    $("cc-image-player").classList.add("is-open");
  }

  function toggleDockFavorite() {
    if (!state.previewItem || !STORE) return;
    var r = STORE.toggleFavoriteItem(state.previewItem);
    if (!r.ok) return setStatus(r.error || "Não foi possível salvar.", "err");
    state.favoritesCache = null;
    syncDock();
    dispatchCepEvent(PLUGIN_ID + ".favoritesUpdated", {});
  }

  function openFixPanel() {
    var item = state.previewItem;
    if (!item || !item.isLocal) return;
    if ($("cc-fix-panel").classList.contains("is-open")) return $("cc-fix-panel").classList.remove("is-open");
    $("sel-fix-cat").innerHTML = buildCategoryOptionsHtml(item.category);
    $("inp-fix-tags").value = item.tags.join(", ");
    $("inp-fix-moods").value = item.moods.join(", ");
    $("btn-fix-remove").setAttribute("data-id", item.id);
    // O que foi corrigido à mão a IA não troca: refazer não teria efeito
    var raw = STORE.getLocalLibrary().items.filter(function (it) { return it.id === item.id; })[0];
    $("btn-fix-redo").style.display = raw && !raw.tagsEdited ? "" : "none";
    $("cc-fix-panel").classList.add("is-open");
    $("sel-fix-cat").focus();
  }

  function saveFix() {
    var item = state.previewItem;
    if (!item || !item.isLocal || !STORE) return;
    var r = STORE.correctLocalItem(item.id, {
      category: $("sel-fix-cat").value,
      tags: $("inp-fix-tags").value.split(","),
      moods: $("inp-fix-moods").value.split(",")
    });
    if (!r.ok) return setStatus(r.error, "err");
    var fresh = localLibMod.toCaeciliaAsset(r.item);
    ["category", "tags", "moods"].forEach(function (k) { item[k] = fresh[k]; });
    $("cc-fix-panel").classList.remove("is-open");
    state.instantSearchCache = {};
    runSearch(undefined, undefined, { skipCache: true, stopPreview: false }).then(function () {
      setStatus('Correção salva em "' + item.title + '".', "ok");
    });
  }

  function importPreviewItem() {
    if (state.previewItem) importAsset(state.previewItem);
  }

  function stopAllPreviews() {
    state.previewToken++;
    setPreviewItem(null);
    stopAndClosePlayer();
    stopAndCloseVideoPlayer();
  }

  function getVideoSafeSeekMax(videoEl) {
    if (!videoEl) return 0;
    if (videoEl.buffered && videoEl.buffered.length > 0) {
      var end = videoEl.buffered.end(videoEl.buffered.length - 1);
      if (isFinite(end) && end > 0) return Math.max(0, end - 0.35);
    }
    if (isFinite(videoEl.duration) && videoEl.duration > 0) {
      return Math.max(0, videoEl.duration - 0.35);
    }
    return 0;
  }

  var AUDIO_RAM_BUDGET_BYTES = 32 * 1024 * 1024;
  var VIDEO_RAM_BUDGET_BYTES = 48 * 1024 * 1024;
  var AUDIO_RAM_MAX_ENTRIES = 6;
  var VIDEO_RAM_MAX_ENTRIES = 2;
  var AUDIO_IDLE_TTL_MS = 4 * 60 * 1000;
  var VIDEO_IDLE_TTL_MS = 2 * 60 * 1000;
  var THUMB_BLOB_MAX = 32;

  function bufByteLen(entry) {
    return (entry && entry.buf && entry.buf.length) ? entry.buf.length : 0;
  }

  function getPreviewRamBytes() {
    var total = 0;
    Object.keys(state.previewCache).forEach(function (k) { total += bufByteLen(state.previewCache[k]); });
    Object.keys(state.videoPreviewCache).forEach(function (k) { total += bufByteLen(state.videoPreviewCache[k]); });
    return total;
  }

  function trimCacheByBudget(cacheObj, maxBytes, maxEntries) {
    var keys = Object.keys(cacheObj);
    keys.sort(function (a, b) {
      return Number((cacheObj[a] && cacheObj[a].lastUsedAt) || 0) - Number((cacheObj[b] && cacheObj[b].lastUsedAt) || 0);
    });
    var totalBytes = 0;
    for (var i = 0; i < keys.length; i++) totalBytes += bufByteLen(cacheObj[keys[i]]);
    var idx = 0;
    while ((keys.length - idx > maxEntries || totalBytes > maxBytes) && idx < keys.length) {
      var dropKey = keys[idx++];
      totalBytes -= bufByteLen(cacheObj[dropKey]);
      delete cacheObj[dropKey];
    }
  }

  function rememberAudioCache(url, entry) {
    var tagged = Object.assign({}, entry, { lastUsedAt: Date.now() });
    state.previewCache[url] = tagged;
    trimCacheByBudget(state.previewCache, AUDIO_RAM_BUDGET_BYTES, AUDIO_RAM_MAX_ENTRIES);
  }

  function rememberVideoCache(url, entry) {
    var tagged = Object.assign({}, entry, { lastUsedAt: Date.now() });
    state.videoPreviewCache[url] = tagged;
    trimCacheByBudget(state.videoPreviewCache, VIDEO_RAM_BUDGET_BYTES, VIDEO_RAM_MAX_ENTRIES);
  }

  function sweepShortTermRam(forceEvictIdleVideo) {
    var now = Date.now();
    Object.keys(state.previewCache).forEach(function (k) {
      var e = state.previewCache[k];
      if (!e || (now - Number(e.lastUsedAt || 0)) >= AUDIO_IDLE_TTL_MS) delete state.previewCache[k];
    });
    Object.keys(state.videoPreviewCache).forEach(function (k) {
      var e = state.videoPreviewCache[k];
      if (!e || forceEvictIdleVideo || (now - Number(e.lastUsedAt || 0)) >= VIDEO_IDLE_TTL_MS) delete state.videoPreviewCache[k];
    });
    while (state.thumbBlobOrder.length > THUMB_BLOB_MAX) {
      var oldest = state.thumbBlobOrder.shift();
      var oldBlob = state.thumbBlobCache[oldest];
      delete state.thumbBlobCache[oldest];
      if (oldBlob) { try { URL.revokeObjectURL(oldBlob); } catch (_r) {} }
    }
    var itemKeys = Object.keys(state.lastItemsByKey);
    if (itemKeys.length > 220) {
      for (var ik = 0; ik < itemKeys.length - 160; ik++) delete state.lastItemsByKey[itemKeys[ik]];
    }
  }

  function flushAllPreviewRam() {
    state.previewCache = {};
    state.videoPreviewCache = {};
    state.thumbRetryQueue = [];
    Object.keys(state.thumbBlobCache).forEach(function (k) {
      try { URL.revokeObjectURL(state.thumbBlobCache[k]); } catch (_r) {}
    });
    state.thumbBlobCache = {};
    state.thumbBlobOrder = [];
  }

  function readLocalMediaBuffer(item, kind, maxBytes) {
    return new Promise(function (resolve, reject) {
      if (!fs || !item || !item.localPath) return reject(new Error("Arquivo local indisponível."));
      var filePath = item.localPath;
      if (core && typeof core.validateLocalFilePath === "function") {
        var chk = core.validateLocalFilePath(filePath);
        if (!chk.ok) return reject(new Error("Caminho inválido: " + chk.error));
        if (chk.size > maxBytes) return reject(new Error("Arquivo muito grande para preview direto (use Importar)."));
        filePath = chk.path;
      }
      var buf = fs.readFileSync(filePath);
      var magic = secMod.inspectMagicBytes(buf, kind);
      if (!magic.ok) return reject(new Error(magic.error));
      resolve({ buf: buf, mime: mimeFromExt(magic.detectedExt), partial: false, detectedExt: magic.detectedExt });
    });
  }

  function crossfadeToFullDeck(fullEntry, token, item) {
    if (token !== state.previewToken || state.tab !== "explore") return;
    var oldDeckName = state.activeAudioDeck;
    var newDeckName = oldDeckName === "a" ? "b" : "a";
    var oldEl = getAudioDeck(oldDeckName);
    var newEl = getAudioDeck(newDeckName);
    var stateEl = $("cc-audio-state");
    if (!oldEl || !newEl) return;

    resetAudioDeck(newDeckName);
    var blob = new Blob([fullEntry.buf], { type: fullEntry.mime });
    var newUrl = URL.createObjectURL(blob);
    state.audioBlobUrls[newDeckName] = newUrl;
    newEl.src = newUrl;
    newEl.muted = Boolean(state.config.previewMuted);
    newEl.volume = 0;

    function finishSwap() {
      if (token !== state.previewToken || state.tab !== "explore") {
        resetAudioDeck(newDeckName);
        return;
      }
      var curTime = isFinite(oldEl.currentTime) ? oldEl.currentTime : 0;
      var wasPlaying = !oldEl.paused;
      var fullDur = isFinite(newEl.duration) ? newEl.duration : 0;
      var seekTarget = fullDur > 0 ? Math.min(curTime, Math.max(0, fullDur - 0.15)) : curTime;
      try { newEl.currentTime = seekTarget; } catch (_sk) {}
      if (fullDur > 0 && $("lbl-audio-dur")) $("lbl-audio-dur").textContent = formatTimeSec(fullDur);
      setQualityPill("cc-audio-quality", "Faixa completa", "cc-badge-free");

      if (!wasPlaying) {
        state.activeAudioDeck = newDeckName;
        newEl.volume = getTargetVolume();
        resetAudioDeck(oldDeckName);
        stateEl.textContent = item.sourceName + " • Faixa completa pronta";
        return;
      }

      newEl.play().then(function () {
        if (token !== state.previewToken || state.tab !== "explore") {
          resetAudioDeck(newDeckName);
          return;
        }
        clearCrossfadeTimer();
        var steps = 8;
        var step = 0;
        var targetVol = getTargetVolume();
        state.crossfadeTimer = setInterval(function () {
          if (token !== state.previewToken || state.tab !== "explore") {
            clearCrossfadeTimer();
            resetAudioDeck(newDeckName);
            return;
          }
          step++;
          var ratio = Math.min(1, step / steps);
          oldEl.volume = Math.max(0, targetVol * (1 - ratio));
          newEl.volume = Math.max(0, targetVol * ratio);
          if (step >= steps) {
            clearCrossfadeTimer();
            state.activeAudioDeck = newDeckName;
            newEl.volume = getTargetVolume();
            resetAudioDeck(oldDeckName);
            stateEl.textContent = item.sourceName + " • Faixa completa";
            setPlayPauseIcon(true);
          }
        }, 20);
      }).catch(function () {
        resetAudioDeck(newDeckName);
      });
    }

    var swapped = false;
    function onReady() {
      if (swapped) return;
      swapped = true;
      newEl.removeEventListener("canplay", onReady);
      newEl.removeEventListener("loadedmetadata", onReady);
      finishSwap();
    }
    newEl.addEventListener("canplay", onReady);
    newEl.addEventListener("loadedmetadata", onReady);
    newEl.addEventListener("error", function onErr() {
      newEl.removeEventListener("error", onErr);
      resetAudioDeck(newDeckName);
    });
    try { newEl.load(); } catch (_ld) {}
  }

  function startBackgroundFullAudio(item, url, token, stateEl) {
    if (!secMod || token !== state.previewToken || state.tab !== "explore") return;
    var fullAbort = { abort: null, aborted: false };
    state.activeFullAbort = fullAbort;
    var lastProgTs = 0;
    stateEl.textContent = "Preview rápido • carregando faixa completa...";

    secMod.secureRequest(url, {
      providerId: item.sourceId,
      kind: "audio",
      maxBytes: 25 * 1024 * 1024,
      timeoutMs: 35000,
      abortRef: fullAbort,
      onProgress: function (loaded) {
        var now = Date.now();
        if (now - lastProgTs > 350 && token === state.previewToken && state.tab === "explore") {
          lastProgTs = now;
          stateEl.textContent = "Preview rápido • carregando completa (" + formatKb(loaded) + ")...";
        }
      }
    }).then(function (fullRes) {
      if (token !== state.previewToken || state.tab !== "explore") return;
      if (fullRes.statusCode < 200 || fullRes.statusCode >= 300) return;
      var magic = secMod.inspectMagicBytes(fullRes.body, "audio");
      if (!magic.ok) return;
      var fullEntry = { buf: fullRes.body, mime: mimeFromExt(magic.detectedExt), partial: false };
      rememberAudioCache(url, fullEntry);
      crossfadeToFullDeck(fullEntry, token, item);
    }).catch(function () {
      if (token === state.previewToken && state.tab === "explore") {
        setQualityPill("cc-audio-quality", "Preview rápido", "cc-badge-by");
        stateEl.textContent = "Preview rápido pronto (não foi possível baixar completa).";
      }
    });
  }

  function playVerifiedPreview(item) {
    if (!item || !item.previewUrl || !secMod || state.tab !== "explore") return;
    stopAllPreviews();
    setPreviewItem(item);
    var token = state.previewToken;
    var abortRef = { abort: null, aborted: false };
    state.activePreviewAbort = abortRef;

    var player = $("cc-player");
    var audio = getActiveAudioEl();
    var titleEl = $("cc-audio-title");
    var stateEl = $("cc-audio-state");

    player.classList.add("is-open");
    titleEl.textContent = item.title;
    stateEl.textContent = "Verificando áudio seguro...";
    setQualityPill("cc-audio-quality", "", "");
    setPlayPauseIcon(false);
    syncPlayerVolumeUi();

    var url = item.previewUrl;
    var lastProgTs = 0;
    var cached = state.previewCache[url];
    if (cached) cached.lastUsedAt = Date.now();
    var loadPromise = cached
      ? Promise.resolve(cached)
      : (item.isLocal
          ? readLocalMediaBuffer(item, "audio", AUDIO_RAM_BUDGET_BYTES).then(function (entry) {
              rememberAudioCache(url, entry);
              return entry;
            })
          : secMod.secureRequestPreview(url, {
          providerId: item.sourceId,
          kind: "audio",
          maxPreviewBytes: 640 * 1024,
          timeoutMs: 12000,
          abortRef: abortRef,
          onProgress: function (loaded) {
            var now = Date.now();
            if (now - lastProgTs > 140 && token === state.previewToken) {
              lastProgTs = now;
              stateEl.textContent = "Verificando preview rápido (" + formatKb(loaded) + ")...";
            }
          }
        }).then(function (res) {
          var entry = { buf: res.body, mime: mimeFromExt(res.detectedExt), partial: Boolean(res.partial) };
          rememberAudioCache(url, entry);
          return entry;
        }));

    loadPromise.then(function (entry) {
      if (token !== state.previewToken || state.tab !== "explore") return;
      resetAudioDeck(state.activeAudioDeck);
      var blob = new Blob([entry.buf], { type: entry.mime });
      var bUrl = URL.createObjectURL(blob);
      state.audioBlobUrls[state.activeAudioDeck] = bUrl;
      audio.src = bUrl;
      syncPlayerVolumeUi();
      setQualityPill("cc-audio-quality", entry.partial ? "Preview rápido" : "Faixa completa", entry.partial ? "cc-badge-by" : "cc-badge-free");

      return audio.play().then(function () {
        if (token !== state.previewToken || state.tab !== "explore") {
          stopAndClosePlayer();
          return;
        }
        setPlayPauseIcon(true);
        if (entry.partial) {
          startBackgroundFullAudio(item, url, token, stateEl);
        } else {
          stateEl.textContent = item.sourceName + " • Faixa completa";
        }
      }).catch(function () {
        if (token !== state.previewToken || state.tab !== "explore") return;
        stateEl.textContent = "Clique em Play para iniciar (" + entry.mime + ")";
        setPlayPauseIcon(false);
        if (entry.partial) startBackgroundFullAudio(item, url, token, stateEl);
      });
    }).catch(function (err) {
      if (err && err.code === "TTM_ABORTED") return;
      if (token !== state.previewToken || state.tab !== "explore") return;
      stateEl.textContent = "Preview indisponível: " + ((err && err.message) || "erro de rede/codec");
      setPlayPauseIcon(false);
    });
  }

  function startBackgroundFullVideo(item, vUrl, token, stateEl) {
    if (!secMod || token !== state.previewToken || state.tab !== "explore") return;
    var fullAbort = { abort: null, aborted: false };
    state.activeVideoFullAbort = fullAbort;
    var lastProgTs = 0;

    secMod.secureRequest(vUrl, {
      providerId: item.sourceId,
      kind: "video",
      maxBytes: 45 * 1024 * 1024,
      timeoutMs: 45000,
      abortRef: fullAbort,
      onProgress: function (loaded) {
        var now = Date.now();
        if (now - lastProgTs > 450 && token === state.previewToken && state.tab === "explore") {
          lastProgTs = now;
          stateEl.textContent = "Preview parcial • carregando completo (" + formatKb(loaded) + ")...";
        }
      }
    }).then(function (fullRes) {
      if (token !== state.previewToken || state.tab !== "explore") return;
      if (fullRes.statusCode < 200 || fullRes.statusCode >= 300) return;
      var magic = secMod.inspectMagicBytes(fullRes.body, "video");
      if (!magic.ok) return;
      var fullEntry = { buf: fullRes.body, mime: mimeFromExt(magic.detectedExt), partial: false };
      rememberVideoCache(vUrl, fullEntry);

      var video = $("cc-video-el");
      if (!video) return;
      var savedTime = (isFinite(video.currentTime) && video.currentTime > 0) ? video.currentTime : state.videoLastValidTime;
      var wasPlaying = !video.paused;
      if (state.videoBlobUrl) { try { URL.revokeObjectURL(state.videoBlobUrl); } catch (_r) {} }
      state.videoBlobUrl = URL.createObjectURL(new Blob([fullEntry.buf], { type: fullEntry.mime }));
      state.videoPartial = false;
      video.src = state.videoBlobUrl;
      video.addEventListener("loadedmetadata", function onMeta() {
        video.removeEventListener("loadedmetadata", onMeta);
        if (token !== state.previewToken || state.tab !== "explore") return;
        $("lbl-video-dur").textContent = formatTimeSec(video.duration);
        try { video.currentTime = Math.min(savedTime, Math.max(0, video.duration - 0.15)); } catch (_s) {}
        setQualityPill("cc-video-quality", "Vídeo completo", "cc-badge-free");
        stateEl.textContent = item.sourceName + " • Vídeo completo";
        if (wasPlaying) {
          video.play().then(function () {
            if (token === state.previewToken && state.tab === "explore") setVideoPlayPauseIcon(true);
          }).catch(function () {});
        }
      });
      try { video.load(); } catch (_ld) {}
    }).catch(function () {
      if (token === state.previewToken && state.tab === "explore") {
        setQualityPill("cc-video-quality", "Preview parcial", "cc-badge-by");
        stateEl.textContent = "Preview parcial ativo (clique em Importar para HD completo).";
      }
    });
  }

  function playVerifiedVideoPreview(item) {
    var vUrl = item && (item.videoPreviewUrl || item.downloadUrl);
    if (!item || !vUrl || !secMod || !$("cc-video-player") || state.tab !== "explore") return;
    stopAllPreviews();
    setPreviewItem(item);
    var token = state.previewToken;
    var abortRef = { abort: null, aborted: false };
    state.activeVideoAbort = abortRef;

    var player = $("cc-video-player");
    var video = $("cc-video-el");
    var titleEl = $("cc-video-title");
    var stateEl = $("cc-video-state");

    player.classList.add("is-open");
    titleEl.textContent = item.title;
    stateEl.textContent = "Verificando vídeo seguro...";
    setQualityPill("cc-video-quality", "", "");
    setVideoPlayPauseIcon(false);
    syncPlayerVolumeUi();

    var lastProgTs = 0;
    var cached = state.videoPreviewCache[vUrl];
    if (cached) cached.lastUsedAt = Date.now();
    var loadPromise = cached
      ? Promise.resolve(cached)
      : (item.isLocal
          ? readLocalMediaBuffer(item, "video", VIDEO_RAM_BUDGET_BYTES).then(function (entry) {
              rememberVideoCache(vUrl, entry);
              return entry;
            })
          : secMod.secureRequestPreview(vUrl, {
          providerId: item.sourceId,
          kind: "video",
          maxPreviewBytes: 6 * 1024 * 1024,
          timeoutMs: 18000,
          abortRef: abortRef,
          onProgress: function (loaded) {
            var now = Date.now();
            if (now - lastProgTs > 180 && token === state.previewToken) {
              lastProgTs = now;
              stateEl.textContent = "Verificando vídeo seguro (" + formatKb(loaded) + ")...";
            }
          }
        }).then(function (res) {
          var entry = { buf: res.body, mime: mimeFromExt(res.detectedExt), partial: Boolean(res.partial) };
          rememberVideoCache(vUrl, entry);
          return entry;
        }));

    loadPromise.then(function (entry) {
      if (token !== state.previewToken || state.tab !== "explore") return;
      if (state.videoBlobUrl) {
        try { URL.revokeObjectURL(state.videoBlobUrl); } catch (_r) {}
      }
      state.videoPartial = Boolean(entry.partial);
      state.videoLastValidTime = 0;
      var blob = new Blob([entry.buf], { type: entry.mime });
      state.videoBlobUrl = URL.createObjectURL(blob);
      video.src = state.videoBlobUrl;
      syncPlayerVolumeUi();
      setQualityPill("cc-video-quality", entry.partial ? "Preview parcial" : "Vídeo completo", entry.partial ? "cc-badge-by" : "cc-badge-free");

      return video.play().then(function () {
        if (token !== state.previewToken || state.tab !== "explore") {
          stopAndCloseVideoPlayer();
          return;
        }
        setVideoPlayPauseIcon(true);
        if (entry.partial) {
          stateEl.textContent = "Preview parcial • carregando vídeo completo...";
          startBackgroundFullVideo(item, vUrl, token, stateEl);
        } else {
          stateEl.textContent = item.sourceName + " • Vídeo completo";
        }
      }).catch(function () {
        if (token !== state.previewToken || state.tab !== "explore") return;
        stateEl.textContent = "Clique em Play para iniciar vídeo (" + entry.mime + ")";
        setVideoPlayPauseIcon(false);
        if (entry.partial) startBackgroundFullVideo(item, vUrl, token, stateEl);
      });
    }).catch(function (err) {
      if (err && err.code === "TTM_ABORTED") return;
      if (token !== state.previewToken || state.tab !== "explore") return;
      stateEl.textContent = "Preview de vídeo indisponível: " + ((err && err.message) || "formato não suportado");
      setVideoPlayPauseIcon(false);
    });
  }

  /* -------------------- LIGHTWEIGHT THUMB AUTO-RELOAD (MAX 2 CONCURRENT) -------------------- */
  function rememberThumbBlob(url, blobUrl) {
    if (state.thumbBlobCache[url]) return state.thumbBlobCache[url];
    state.thumbBlobCache[url] = blobUrl;
    state.thumbBlobOrder.push(url);
    while (state.thumbBlobOrder.length > THUMB_BLOB_MAX) {
      var oldest = state.thumbBlobOrder.shift();
      var oldBlob = state.thumbBlobCache[oldest];
      delete state.thumbBlobCache[oldest];
      if (oldBlob) { try { URL.revokeObjectURL(oldBlob); } catch (_r) {} }
    }
    return blobUrl;
  }

  function thumbMimeFromExt(ext) {
    var e = String(ext || "").toLowerCase();
    if (e === ".svg") return "image/svg+xml";
    if (e === ".png") return "image/png";
    if (e === ".webp") return "image/webp";
    if (e === ".gif") return "image/gif";
    return "image/jpeg";
  }

  function pumpThumbRetryQueue() {
    if (!secMod) return;
    while (state.thumbRetryActive < 2 && state.thumbRetryQueue.length > 0) {
      var job = state.thumbRetryQueue.shift();
      if (!job || !job.img || !job.img.isConnected) continue;
      if (state.thumbBlobCache[job.url]) {
        job.img.src = state.thumbBlobCache[job.url];
        continue;
      }
      state.thumbRetryActive++;
      (function (j) {
        secMod.secureRequest(j.url, {
          providerId: j.sourceId,
          kind: "image",
          maxBytes: 4 * 1024 * 1024,
          timeoutMs: 8000
        }).then(function (res) {
          if (res.statusCode < 200 || res.statusCode >= 300) throw new Error("HTTP " + res.statusCode);
          var magic = secMod.inspectMagicBytes(res.body, "image");
          if (!magic.ok) throw new Error(magic.error);
          var bodyBuf = res.body;
          if (magic.detectedExt === ".svg") {
            var san = secMod.sanitizeSvgContent(res.body.toString("utf8"));
            if (!san.ok) throw new Error(san.error);
            bodyBuf = Buffer.from(san.svg, "utf8");
          }
          var blobUrl = rememberThumbBlob(j.url, URL.createObjectURL(new Blob([bodyBuf], { type: thumbMimeFromExt(magic.detectedExt) })));
          if (j.img && j.img.isConnected) j.img.src = blobUrl;
        }).catch(function () {
          if (j.img && j.img.parentNode) {
            var fb = j.img.parentNode.querySelector(".cc-thumb-fallback");
            if (!fb) {
              fb = document.createElement("div");
              fb.className = "cc-thumb-fallback";
              fb.innerHTML = '<span>Sem preview</span><button type="button" class="ttm-btn cc-btn-sm js-thumb-retry" data-url="' + escapeHtml(j.url) + '" data-src="' + escapeHtml(j.sourceId) + '">Recarregar</button>';
              j.img.style.display = "none";
              j.img.parentNode.appendChild(fb);
            }
          }
        }).finally(function () {
          state.thumbRetryActive = Math.max(0, state.thumbRetryActive - 1);
          pumpThumbRetryQueue();
        });
      })(job);
    }
  }

  function attachThumbAutoReload(containerEl) {
    var imgs = containerEl.querySelectorAll("img.js-cc-thumb");
    for (var i = 0; i < imgs.length; i++) {
      (function (img) {
        var origUrl = img.getAttribute("data-orig-url") || img.getAttribute("src") || "";
        var sourceId = img.getAttribute("data-source-id") || "";
        if (origUrl && state.thumbBlobCache[origUrl]) {
          img.src = state.thumbBlobCache[origUrl];
          return;
        }
        img.addEventListener("error", function onThumbErr() {
          if (img.getAttribute("data-retried") === "1") return;
          img.setAttribute("data-retried", "1");
          if (!origUrl || !sourceId) return;
          state.thumbRetryQueue.push({ img: img, url: origUrl, sourceId: sourceId });
          pumpThumbRetryQueue();
        });
      })(imgs[i]);
    }
  }

  var PLAY_SVG = '<svg class="cc-ico cc-ico-sm cc-i-play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="7 5 19 12 7 19"/></svg>';
  var PAUSE_SVG = '<svg class="cc-ico cc-ico-sm cc-i-pause" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>';
  var DOWN_SVG = '<svg class="cc-ico cc-ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 4v11"/><polyline points="7 11 12 16 17 11"/><path d="M5 20h14"/></svg>';

  // Nome de arquivo com #, ? ou % quebraria o endereço
  function fileUrlOf(p) {
    return "file:///" + encodeURI(String(p).replace(/\\/g, "/")).replace(/#/g, "%23").replace(/\?/g, "%3F");
  }

  // Vídeo do PC: mostra um quadro só quando o cartão aparece na tela e anda ao passar o mouse
  var vthumbWatcher = typeof IntersectionObserver === "function" ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      vthumbWatcher.unobserve(en.target);
      en.target.preload = "metadata";
      en.target.src = en.target.getAttribute("data-src") + "#t=1";
    });
  }, { rootMargin: "120px" }) : null;

  function attachVideoThumbs(box) {
    var vids = box.querySelectorAll("video.js-cc-vthumb");
    for (var i = 0; i < vids.length; i++) {
      (function (v) {
        var card = v.parentNode;
        v.muted = true;
        v.addEventListener("loadedmetadata", function () {
          var tag = card.querySelector(".js-dur");
          if (isFinite(v.duration)) { tag.textContent = formatTimeSec(v.duration); tag.style.display = ""; }
        });
        v.addEventListener("error", function () {
          if (!v.parentNode) return;
          var b = document.createElement("span");
          b.className = "cc-badge cc-badge-muted";
          b.textContent = "Vídeo do PC";
          v.parentNode.replaceChild(b, v);
        });
        card.addEventListener("mouseenter", function () { if (v.src) { var p = v.play(); if (p) p.catch(function () {}); } });
        card.addEventListener("mouseleave", function () { v.pause(); });
        if (vthumbWatcher) vthumbWatcher.observe(v);
      })(vids[i]);
    }
  }

  function syncRowPlaying() {
    var on = $("ico-audio-pause").style.display !== "none";
    var rows = document.querySelectorAll(".cc-asset.is-row");
    for (var i = 0; i < rows.length; i++) rows[i].classList.toggle("is-playing", on && rows[i].classList.contains("is-previewing"));
  }

  function itemKey(it) { return it.sourceId + ":" + it.id; }

  function renderAssetCards(items, targetEl) {
    if (!items || !items.length) {
      targetEl.innerHTML = '<div class="cc-empty">Nada por aqui ainda.</div>';
      return;
    }
    var fav = getFavoritesCached(false);
    var favMap = {};
    for (var f = 0; f < fav.items.length; f++) {
      if (fav.items[f]) favMap[fav.items[f].sourceId + ":" + fav.items[f].id] = true;
    }

    var html = "";
    var isFavList = targetEl.id === "cc-fav-items";
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var key = itemKey(it);
      state.lastItemsByKey[key] = it;
      var lic = it.licenseInfo || sentiment.classifyLicense(it.license, it.sourceId);
      var licClass = lic.tier === "cc_by" ? "cc-badge-by" : "cc-badge-free";
      var isFav = Boolean(favMap[key]);
      var meta = [it.sourceName];
      if (it.durationSec > 0 && it.mediaKind !== "audio") meta.push(formatTimeSec(it.durationSec));
      if (it.era) meta.push(it.era);
      if (it.width && it.height) meta.push(it.width + "×" + it.height);

      var whyParts = [];
      if (it.soundText) whyParts.push("ouvido: " + it.soundText);
      if (it.audioText) whyParts.push(it.audioText);
      if (!whyParts.length && it.aiSummary) whyParts.push(it.aiSummary);
      var why = whyParts.join(" · ");
      var thumbClass = "cc-thumb" + (it.category === "icon" || it.category === "logo" ? " is-icon is-checker" : "");
      var thumbHtml;
      if (it.mediaKind === "video") {
        var rawPoster = it.thumbUrl || (it.previewUrl && !/\.(mp4|webm|ogv|mov|avi)(\?|$)/i.test(it.previewUrl) ? it.previewUrl : "");
        var poster = (it.isLocal || /^local:\/\//i.test(rawPoster)) ? "" : rawPoster;
        var posterHtml = poster
          ? '<img class="js-cc-thumb" src="' + escapeHtml(poster) + '" data-orig-url="' + escapeHtml(poster) + '" data-source-id="' + escapeHtml(it.sourceId) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
          : (it.isLocal && it.localPath
              ? '<video class="js-cc-vthumb" data-src="' + escapeHtml(fileUrlOf(it.localPath)) + '" muted loop playsinline preload="none"></video>'
              : '<span class="cc-badge cc-badge-muted">Vídeo</span>');
        thumbHtml = '<button type="button" class="' + thumbClass + ' is-video js-play-video" data-key="' + escapeHtml(key) + '" aria-label="Ver ' + escapeHtml(it.title) + '">' + posterHtml +
          '<span class="cc-thumb-tag is-left">' + PLAY_SVG + '</span><span class="cc-thumb-tag js-dur"' + (it.durationSec > 0 ? "" : ' style="display:none"') + '>' + formatTimeSec(it.durationSec) + '</span></button>';
      } else if (it.mediaKind !== "audio") {
        var imgSrc = (it.isLocal && it.localPath) ? fileUrlOf(it.localPath) : (it.previewUrl || "");
        thumbHtml = '<button type="button" class="' + thumbClass + ' js-open-image" data-key="' + escapeHtml(key) + '" aria-label="Ver ' + escapeHtml(it.title) + '">' + (imgSrc
          ? '<img class="js-cc-thumb" src="' + escapeHtml(imgSrc) + '" data-orig-url="' + escapeHtml(it.isLocal ? "" : imgSrc) + '" data-source-id="' + escapeHtml(it.sourceId) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
          : '<span class="cc-badge cc-badge-muted">' + escapeHtml(it.category) + '</span>') + '</button>';
      }

      var playing = state.previewItem && itemKey(state.previewItem) === key;
      var isAudio = it.mediaKind === "audio";
      var badge = '<button type="button" class="cc-badge ' + licClass + ' js-lic-info" data-key="' + escapeHtml(key) + '" title="Ver licença">' + escapeHtml(lic.code) + '</button>';
      var impBtn = '<button type="button" class="ttm-btn cc-btn-icon js-import" data-key="' + escapeHtml(key) + '" title="Importar para o Premiere" aria-label="Importar ' + escapeHtml(it.title) + '">' + DOWN_SVG + '</button>';
      var texts = '<div class="cc-asset-text">' +
        '<h3 class="cc-asset-title" title="' + escapeHtml(it.title) + '">' + escapeHtml(it.title) + '</h3>' +
        '<div class="cc-asset-meta" title="' + escapeHtml(meta.join(" · ") + (why ? " · " + why : "")) + '">' + escapeHtml((isAudio && why ? [why] : meta).join(" · ")) + '</div></div>';
      html += '<article class="cc-asset ' + (isAudio ? "is-row" : "is-tile") + (playing ? " is-previewing" : "") + '" data-key="' + escapeHtml(key) + '">' +
        (isAudio
          ? '<div class="cc-asset-line"><button type="button" class="ttm-btn cc-btn-icon js-play" data-key="' + escapeHtml(key) + '" aria-label="Ouvir ou pausar ' + escapeHtml(it.title) + '">' + PLAY_SVG + PAUSE_SVG + '</button>' + texts +
            '<svg class="cc-row-wave" viewBox="0 0 136 22" preserveAspectRatio="none" aria-hidden="true">' + waveRects(it, 34, 136, 22) + '</svg>' +
            '<span class="cc-asset-dur">' + (it.durationSec > 0 ? formatTimeSec(it.durationSec) : "") + '</span>' + badge + impBtn + '</div>'
          : thumbHtml + '<div class="cc-asset-line">' + texts + badge + impBtn + '</div>') +
        (isFavList ? '<div class="cc-row"><button type="button" class="ttm-btn cc-btn-sm js-fav" data-key="' + escapeHtml(key) + '">' + (isFav ? "Salvo" : "Fav") + '</button></div>' : '') +
      '</article>';
    }
    targetEl.innerHTML = html;
    attachThumbAutoReload(targetEl);
    attachVideoThumbs(targetEl);
    syncRowPlaying();
  }

  function triggerResultsSlideIn() {
    var stage = $("cc-results-stage");
    if (!stage) return;
    stage.classList.remove("is-entering");
    void stage.offsetWidth;
    stage.classList.add("is-entering");
  }

  function describeSources(res) {
    var names = {};
    res.freeNoAttr.concat(res.ccBy).forEach(function (it) { names[it.sourceName] = (names[it.sourceName] || 0) + 1; });
    var out = Object.keys(names).sort(function (a, b) { return names[b] - names[a]; }).map(function (n) { return n + ": " + names[n]; });
    var off = {};
    (res.providerErrors || []).forEach(function (e) { off[e.providerId] = true; });
    if (Object.keys(off).length) out.push("Sem resposta agora: " + Object.keys(off).join(", "));
    if (res.quarantinedSkipped && res.quarantinedSkipped.length) out.push("Bloqueadas por segurança: " + res.quarantinedSkipped.join(", "));
    return out.join("\n");
  }

  // As duas faixas de licença já vêm em ordem: junta mantendo os melhores no topo. O selo de cada item diz a licença
  function mergeByScore(a, b) {
    var out = [];
    var i = 0;
    var j = 0;
    while (i < a.length || j < b.length) {
      if (j >= b.length || (i < a.length && (a[i].affinityScore || 0) >= (b[j].affinityScore || 0))) out.push(a[i++]);
      else out.push(b[j++]);
    }
    return out;
  }

  function renderSearchResult(res, renderOpts) {
    var rOpts = renderOpts || {};
    state.lastSearchResult = res;
    if (!rOpts.isPartial) {
      state.thumbRetryQueue = [];
      state.lastItemsByKey = {};
      var favList = getFavoritesCached(false).items || [];
      for (var fl = 0; fl < favList.length; fl++) {
        if (favList[fl]) state.lastItemsByKey[itemKey(favList[fl])] = favList[fl];
      }
    }
    renderExpansion(res.expanded);
    var isMyImports = (state.category === "my_imports");
    var items = isMyImports ? res.freeNoAttr : mergeByScore(res.freeNoAttr, res.ccBy);
    if (state.category === "ALL" || isMyImports) {
      // Linhas de som primeiro, quadros depois: misturados, deixavam buracos na lista
      items = items.filter(function (it) { return it.mediaKind === "audio"; }).concat(items.filter(function (it) { return it.mediaKind !== "audio"; }));
    }
    var total = items.length;
    var libTotal = isMyImports ? countLocal(state.localSubCategory) : 0;
    var typed = Boolean($("inp-search").value.trim());
    var meta = $(isMyImports ? "cc-imports-meta" : "cc-results-meta");
    meta.textContent = total + (total === 1 ? " resultado" : " resultados") + (rOpts.isPartial ? ", buscando mais..." : "");
    if (isMyImports && !typed) meta.textContent = total < libTotal ? "Mostrando " + total + " de " + formatCount(libTotal) : formatCount(total) + (total === 1 ? " arquivo" : " arquivos");
    meta.title = describeSources(res);

    renderAssetCards(items, $("cc-results-grid"));
    if (!total) {
      $("cc-results-grid").innerHTML = '<div class="cc-empty">' + (rOpts.isPartial ? "Buscando..." : (isMyImports && !typed
        ? "Nenhum arquivo aqui ainda. Adicione uma pasta acima."
        : "Nada encontrado. Tente outra palavra" + (state.source !== "all" && !isMyImports ? " ou troque para PC e internet." : "."))) + '</div>';
    }

    if (rOpts.animate) triggerResultsSlideIn();
  }

  function countLocal(cat) {
    if (!STORE) return 0;
    var items = STORE.getLocalLibrary().items;
    return !cat || cat === "ALL" ? items.length : localLibMod.filterItemsForAiScope(items, "cat:" + cat).length;
  }

  // Só rola quando o resultado não está à vista: rolar sempre escondia a busca
  function scrollToResultsSmooth() {
    var target = state.category === "my_imports" ? $("cc-my-imports-panel") : $("cc-results-stage");
    if (!target || typeof target.scrollIntoView !== "function") return;
    window.requestAnimationFrame(function () {
      var top = target.getBoundingClientRect().top;
      if (top >= 0 && top < window.innerHeight * 0.7) return;
      try { target.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_e) {}
    });
  }

  function getCategoryLabel(catId) {
    var cats = sentiment.MEDIA_CATEGORIES;
    for (var i = 0; i < cats.length; i++) {
      if (cats[i].id === catId) return cats[i].label;
    }
    return catId;
  }

  function rememberInstantSearch(key, res) {
    state.instantSearchCache[key] = { ts: Date.now(), res: res };
    state.instantSearchOrder = state.instantSearchOrder.filter(function (k) { return k !== key; });
    state.instantSearchOrder.push(key);
    while (state.instantSearchOrder.length > 24) {
      var oldest = state.instantSearchOrder.shift();
      delete state.instantSearchCache[oldest];
    }
  }

  function runSearch(overrideQuery, overrideCat, extraOpts) {
    if (!MEDIA_HUB) return setStatus("Módulo de provedores indisponível.", "err");
    var opts = extraOpts || {};
    if (opts.stopPreview !== false) {
      stopAllPreviews();
    }
    if (state.activeSearchAbort && typeof state.activeSearchAbort.abort === "function") {
      try { state.activeSearchAbort.abort(); } catch (_a) {}
    }
    var searchAbort = { abort: null, aborted: false };
    state.activeSearchAbort = searchAbort;

    var cat = overrideCat !== undefined ? String(overrideCat) : state.category;
    if (overrideCat !== undefined) { state.category = cat; renderCategories(); }
    var isMyImports = (cat === "my_imports");
    var rawQ = overrideQuery !== undefined ? String(overrideQuery) : $("inp-search").value;
    if (overrideQuery !== undefined && !opts.fromTyping) {
      $("inp-search").value = rawQ;
      if ($("btn-clear-search")) $("btn-clear-search").style.display = rawQ ? "inline-flex" : "none";
    }
    var effectiveQ = rawQ.trim();
    if (!effectiveQ && !isMyImports && !state.localOnly) {
      effectiveQ = (sentiment.DEFAULT_CATEGORY_QUERIES && sentiment.DEFAULT_CATEGORY_QUERIES[cat]) || "cinematic";
    }
    var shouldScroll = Boolean(opts.scrollToResults || opts.scrollHint);
    var scrolledOnce = false;
    var licMode = $("sel-license-mode").value;
    var provFilter = opts.providerIds || ((isMyImports || state.localOnly) ? ["local_pc"] : ((cat === "historical" || cat === "maps") && state.archiveSource && state.archiveSource !== "ALL" ? [state.archiveSource] : null));
    var instantKey = [cat, state.localSubCategory || "ALL", effectiveQ.toLowerCase(), licMode, provFilter ? provFilter.join(",") : "ALL", (isMyImports || state.localOnly) ? "L" : (state.source === "web" ? "W" : "G"), state.compass ? (state.compass.x + "," + state.compass.y) : "N"].join("|");
    var cached = state.instantSearchCache[instantKey];
    if (!opts.skipCache && !isMyImports && cached && (Date.now() - cached.ts) < 10 * 60 * 1000) {
      renderSearchResult(cached.res, { animate: true });
      if (shouldScroll) scrollToResultsSmooth();
      return Promise.resolve(cached.res);
    }

    var reqId = ++state.searchSeqId;
    var animatedOnce = false;
    $(isMyImports ? "cc-imports-meta" : "cc-results-meta").textContent = "Buscando...";
    return MEDIA_HUB.search({
      query: effectiveQ,
      category: cat,
      localSubCategory: isMyImports ? (state.localSubCategory || "ALL") : undefined,
      compass: state.compass,
      licenseMode: isMyImports ? "separated_all" : licMode,
      localOnly: Boolean(isMyImports || state.localOnly),
      skipLexicon: Boolean(isMyImports || state.localOnly),
      providerIds: provFilter,
      excludeLocal: !isMyImports && state.source === "web",
      abortRef: searchAbort,
      onPartial: function (partialRes) {
        if (reqId !== state.searchSeqId || !partialRes || partialRes.aborted) return;
        renderSearchResult(partialRes, { isPartial: true, animate: !animatedOnce });
        animatedOnce = true;
        if (shouldScroll && !scrolledOnce && partialRes.totalVisible > 0) {
          scrolledOnce = true;
          scrollToResultsSmooth();
        }
      }
    }).then(function (res) {
      if (reqId !== state.searchSeqId || !res || res.aborted) return;
      if (!isMyImports && res.totalVisible > 0) rememberInstantSearch(instantKey, res);
      renderSearchResult(res, { animate: !animatedOnce });
      if (shouldScroll && !scrolledOnce) {
        scrolledOnce = true;
        scrollToResultsSmooth();
      }
      if (res.usedFallback) {
        $("cc-results-meta").textContent = "Nada exato: veja parecidos";
      }
      return res;
    }).catch(function (err) {
      if (err && err.code === "TTM_ABORTED") return;
      if (reqId !== state.searchSeqId) return;
      $(isMyImports ? "cc-imports-meta" : "cc-results-meta").textContent = "";
      setStatus("Erro na busca: " + ((err && err.message) || String(err)), "err");
    });
  }

  var OFFICIAL_WEB_URLS = {
    youtube_audio_library: "https://studio.youtube.com/channel/UC/music",
    pixabay_music: "https://pixabay.com/music/",
    artic: "https://www.artic.edu/collection?is_public_domain=1",
    loc: "https://www.loc.gov/free-to-use/",
    freesound: "https://freesound.org/apiv2/apply/",
    pixabay: "https://pixabay.com/api/docs/",
    pexels: "https://www.pexels.com/api/",
    jamendo: "https://developer.jamendo.com/v3.0",
    gemini: "https://aistudio.google.com/apikey"
  };

  function openOfficialExternalUrl(key) {
    var url = OFFICIAL_WEB_URLS[String(key || "")];
    if (!url) return;
    try {
      if (typeof window !== "undefined" && window.cep && window.cep.util && typeof window.cep.util.openURLInDefaultBrowser === "function") {
        window.cep.util.openURLInDefaultBrowser(url);
        setStatus("Abrindo site oficial no navegador...", "ok");
        return;
      }
    } catch (_e) {}
    copyTextSafe(url).then(function () {
      setStatus("Link oficial copiado: " + url, "ok");
    });
  }

  function buildCategoryOptionsHtml(selected) {
    var cats = sentiment.MEDIA_CATEGORIES.filter(function (c) { return c.id !== "ALL" && c.id !== "my_imports"; });
    return cats.map(function (c) {
      return '<option value="' + escapeHtml(c.id) + '"' + (c.id === selected ? " selected" : "") + '>' + escapeHtml(c.label) + '</option>';
    }).join("");
  }

  function updateMcpReadyBanner(mst) {
    var fresh = Boolean(
      mst.hasResponseFile &&
      mst.responseMtimeMs > state.mcpLastSeenResponseMtime &&
      (state.mcpPendingRequestAtMs === 0 || mst.responseMtimeMs >= state.mcpPendingRequestAtMs - 1000) &&
      (mst.aiAnalyzedCount === 0 || state.mcpPendingRequestAtMs > 0)
    );
    $("cc-imports-mcp-ready").style.display = fresh ? "flex" : "none";
  }

  function setStep(id, done, total, hint) {
    var box = $(id);
    var full = total > 0 && done >= total;
    box.classList.toggle("is-done", full);
    box.querySelector(".cc-step-n").textContent = full ? "\u2713" : (id === "cc-step-hear" ? "1" : "2");
    box.querySelector(".cc-step-count").textContent = formatCount(done) + " de " + formatCount(total);
    box.querySelector(".cc-bar i").style.width = (total ? Math.round(done / total * 1000) / 10 : 0) + "%";
    if (hint !== undefined) box.querySelector(".cc-step-hint").textContent = hint;
  }

  function isWorking() { return Boolean(state.activeMeasure || state.activeAiCatAbort); }

  // Os dois passos, quanto falta em cada um e um botão que sempre diz o que vai fazer
  function renderAnalysisCard(mst) {
    if (isWorking()) {
      $("btn-imports-ai-auto").disabled = true;
      $("btn-imports-redo").disabled = true;
      $("btn-imports-measure").disabled = true;
      return;
    }
    var toHear = countUnmeasured();
    var rec = SOUND_REC ? SOUND_REC.getStatus(STORE) : { ready: false, reason: "módulo ausente" };
    setStep("cc-step-hear", Math.max(0, mst.audioCount - toHear), mst.audioCount,
      rec.ready ? "Mede e reconhece cada som. O arquivo não sai do computador." : "Só mede duração, energia e ritmo (" + rec.reason + ").");
    setStep("cc-step-ai", mst.totalItems - mst.todoCount, mst.totalItems,
      mst.oldAiCount ? formatCount(mst.oldAiCount) + (mst.oldAiCount === 1 ? " foi analisado" : " foram analisados") + " só pelo nome, na versão antiga. Vale analisar de novo."
        : (mst.todoCount ? "Usa o nome, a pasta e o que foi ouvido no passo 1." : (mst.totalItems ? "Tudo pronto. Arquivo novo na pasta aparece aqui como falta." : "Adicione uma pasta para começar.")));
    var main = $("btn-imports-ai-auto");
    var left = mst.hasGeminiKey ? Math.max(mst.todoCount, toHear) : toHear;
    var begun = !mst.oldAiCount && mst.todoCount > 0 && mst.todoCount < mst.totalItems;
    main.style.display = left ? "" : "none";
    main.disabled = false;
    main.setAttribute("data-only-hear", mst.hasGeminiKey && mst.todoCount ? "0" : "1");
    main.textContent = !mst.hasGeminiKey || !mst.todoCount ? "Ouvir " + formatCount(toHear) + " no PC" : (begun ? "Continuar: faltam " + formatCount(left) : "Analisar " + formatCount(left) + (left === 1 ? " arquivo" : " arquivos"));
    $("btn-imports-redo").disabled = !mst.totalItems || !mst.hasGeminiKey;
    $("btn-imports-redo").title = mst.hasGeminiKey ? "Escolha o que analisar outra vez" : "Precisa da chave do Gemini";
    $("btn-imports-measure").disabled = !toHear;
    $("cc-imports-mcp-warn").style.display = mst.hasGeminiKey ? "none" : "flex";
    $("cc-imports-mcp-badge").textContent = mst.bridgeConnected ? "Conectado." : (mst.bridgeInstalled ? "Parado: abra o painel dele no Premiere." : "Não encontrado.");
  }

  function refreshMcpStatusOnly() {
    if (!localLibMod || !STORE || state.tab !== "explore" || state.category !== "my_imports") return;
    var mst = localLibMod.getLocalMcpStatus(STORE);
    renderAnalysisCard(mst);
    updateMcpReadyBanner(mst);
  }

  function ensureMcpWatchTimer() {
    if (state.mcpWatchTimer) return;
    state.mcpWatchTimer = setInterval(function () {
      if (state.tab === "explore" && state.category === "my_imports") {
        refreshMcpStatusOnly();
      }
    }, 4000);
  }

  function renderMyImportsPanel() {
    var panel = $("cc-my-imports-panel");
    if (!panel || !STORE) return;
    var isOpen = (state.category === "my_imports");
    panel.style.display = isOpen ? "flex" : "none";
    if (!isOpen) return;

    var lib = STORE.getLocalLibrary();
    var items = Array.isArray(lib.items) ? lib.items : [];
    var folders = Array.isArray(lib.folders) ? lib.folders : [];
    $("cc-my-imports-count").textContent = formatCount(items.length) + (items.length === 1 ? " arquivo" : " arquivos");

    refreshMcpStatusOnly();
    ensureMcpWatchTimer();

    // Sub-category filter chips
    var subBox = $("cc-imports-subcats");
    if (subBox) {
      // Só os tipos que existem na biblioteca, com a quantidade
      var perCat = {};
      items.forEach(function (it) { var c = localLibMod.categoryOf(it); perCat[c] = (perCat[c] || 0) + 1; });
      if (state.localSubCategory !== "ALL" && !perCat[state.localSubCategory]) state.localSubCategory = "ALL";
      perCat.ALL = items.length;
      var sh = sentiment.MEDIA_CATEGORIES.filter(function (c) { return perCat[c.id]; }).map(function (c) {
        var on = (state.localSubCategory || "ALL") === c.id;
        return '<button type="button" class="cc-chip js-imp-subcat ' + (on ? "is-active" : "") + '" aria-pressed="' + on + '" data-subcat="' + escapeHtml(c.id) + '">' + escapeHtml(c.label) + ' <span class="cc-chip-n">' + formatCount(perCat[c.id]) + '</span></button>';
      }).join("");
      subBox.innerHTML = sh;
    }

    // Indexed folders list
    var fBox = $("cc-imports-folders");
    if (fBox) {
      if (!folders.length) {
        fBox.innerHTML = "";
      } else {
        var fh = "";
        for (var fi = 0; fi < folders.length; fi++) {
          var f = folders[fi];
          var fName = (path ? path.basename(f.path) : f.path) || f.path;
          fh += '<div class="cc-folder-row">' +
            '<div style="min-width:0;flex:1" title="' + escapeHtml(f.path) + '"><strong>' + escapeHtml(fName) + '</strong> <span class="cc-count">' + formatCount(f.itemCount) + ' arquivos</span></div>' +
            '<div class="cc-row-tight">' +
              (FOLDER_WATCH && FOLDER_WATCH.isLive(f.path)
                ? '<span class="cc-badge cc-badge-free" title="Arquivos novos entram sozinhos enquanto o painel está aberto">Ao vivo</span>'
                : '<span class="cc-badge cc-badge-by" title="Pasta não encontrada agora">Fora do ar</span>') +
              '<button type="button" class="ttm-btn cc-btn-sm js-rescan-local-folder" data-folder="' + escapeHtml(f.path) + '" title="Lê a pasta outra vez e deixa escolher os arquivos">Conferir</button>' +
              '<button type="button" class="ttm-btn cc-btn-sm cc-btn-danger-soft js-remove-local-folder" data-folder="' + escapeHtml(f.path) + '" title="Remove apenas do índice do plugin">Remover</button>' +
            '</div>' +
          '</div>';
        }
        fBox.innerHTML = fh;
      }
    }
  }

  /* -------------------- PASTA AO VIVO -------------------- */
  function dismissLiveAlert() {
    state.liveNewItems = [];
    if ($("cc-live-alert")) $("cc-live-alert").style.display = "none";
  }

  function showLiveNewItems() {
    var ids = {};
    state.liveNewItems.forEach(function (it) { ids[it.id] = true; });
    var fresh = STORE.getLocalLibrary().items.filter(function (it) { return it && ids[it.id]; });
    dismissLiveAlert();
    if (state.tab !== "explore") switchTab("explore");
    stopAllPreviews();
    if (state.activeSearchAbort && typeof state.activeSearchAbort.abort === "function") {
      try { state.activeSearchAbort.abort(); } catch (_a) {}
    }
    state.searchSeqId++;
    state.category = "my_imports";
    state.localSubCategory = "ALL";
    $("inp-search").value = "";
    if ($("btn-clear-search")) $("btn-clear-search").style.display = "none";
    renderCategories();
    renderMyImportsPanel();
    renderSearchResult({
      expanded: sentiment.expandSentimentQuery("", "ALL"),
      freeNoAttr: fresh.map(localLibMod.toCaeciliaAsset),
      ccBy: [],
      blockedCount: 0,
      totalVisible: fresh.length,
      sourceCounts: {}
    }, { animate: true });
    setStatus("Mostrando só os " + fresh.length + " arquivo(s) novo(s). Clique em Minhas Importações para ver todos.", "ok");
    var stage = $("cc-results-stage");
    if (stage && stage.scrollIntoView) stage.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function onLiveFilesAdded(info) {
    state.instantSearchCache = {};
    renderCategories();
    if (state.category === "my_imports") renderMyImportsPanel();
    var folder = path ? path.basename(info.folderPath) : info.folderPath;
    if (info.items.length) {
      runMeasure(true);
      state.liveNewItems = info.items.concat(state.liveNewItems).slice(0, 200);
      var total = state.liveNewItems.length;
      var names = state.liveNewItems.slice(0, 2).map(function (it) { return it.fileName; }).join(", ");
      $("cc-live-alert-text").textContent = (total === 1 ? "1 arquivo novo entrou" : total + " arquivos novos entraram") +
        " na biblioteca (pasta " + folder + "): " + names + (total > 2 ? " e mais " + (total - 2) : "");
      $("cc-live-alert").style.display = "flex";
    } else if (info.movedCount) {
      setStatus(info.movedCount + " arquivo(s) renomeado(s) ou movido(s) em " + folder + ": biblioteca atualizada.", "ok");
    }
    if (info.skippedCount) {
      setStatus("Biblioteca cheia: " + info.skippedCount + " arquivo(s) novo(s) de " + folder + " não entraram.", "err");
    }
  }

  function startFolderWatch() {
    if (!STORE || !cepRequire || !path || !pluginRoot || FOLDER_WATCH) return;
    try {
      FOLDER_WATCH = cepRequire(path.join(pluginRoot, "lib", "folder-watcher.js")).createFolderWatcher({
        store: STORE,
        onAdded: onLiveFilesAdded,
        onState: function (st) {
          if (state.category === "my_imports") renderMyImportsPanel();
          if (!st.live) setStatus("Pasta fora do ar (HD desligado?): " + st.path + ". A biblioteca foi mantida.", "warn");
        },
        onError: writePanelError
      });
      FOLDER_WATCH.sync();
    } catch (eW) {
      writePanelError(eW);
      setStatus("A pasta ao vivo não iniciou: " + eW.message, "warn");
    }
  }

  function syncFolderWatch() {
    if (FOLDER_WATCH) FOLDER_WATCH.sync();
  }

  function setFolderButtonsDisabled(disabled) {
    ["btn-import-folder", "btn-pick-dl-dir"].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = Boolean(disabled);
    });
  }

  function pickFolderViaForegroundPs1(title) {
    return new Promise(function (resolve) {
      if (!cepRequire || !path || !fs || !pluginRoot || typeof process === "undefined" || process.platform !== "win32") {
        return resolve({ ok: false, fallback: true });
      }
      var psScript = path.join(pluginRoot, "lib", "pick-folder.ps1");
      if (!fs.existsSync(psScript)) {
        return resolve({ ok: false, fallback: true });
      }
      var safeTitle = String(title || "Selecionar pasta").replace(/[\r\n\0]/g, " ").slice(0, 120);
      var cpMod = null;
      try { cpMod = cepRequire("child_process"); } catch (_cpErr) { return resolve({ ok: false, fallback: true }); }
      var childEnv = (core && typeof core.sanitizeChildEnv === "function") ? core.sanitizeChildEnv(process.env) : process.env;
      var settled = false;
      var outBuf = "";
      var errBuf = "";
      var child = null;

      function done(payload) {
        if (settled) return;
        settled = true;
        if (state.activeFolderPickerChild === child) state.activeFolderPickerChild = null;
        resolve(payload);
      }

      try {
        child = cpMod.spawn(
          systemExe("powershell"),
          ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", psScript, "-Title", safeTitle],
          { windowsHide: true, env: childEnv, stdio: ["ignore", "pipe", "pipe"] }
        );
        state.activeFolderPickerChild = child;
        // Drain stdout & stderr asynchronously to prevent pipe deadlocks on Windows
        if (child.stdout) {
          child.stdout.on("data", function (chunk) { outBuf += chunk.toString("utf8"); });
        }
        if (child.stderr) {
          child.stderr.on("data", function (chunk) { errBuf += chunk.toString("utf8"); });
        }
        child.on("error", function () {
          done({ ok: false, fallback: true });
        });
        child.on("close", function (code) {
          var trimmed = String(outBuf || "").trim();
          var jsonLine = trimmed.split(/\r?\n/).pop() || "";
          if (code !== 0 || !jsonLine) {
            return done({ ok: false, fallback: true, stderr: errBuf.slice(0, 120) });
          }
          try {
            var parsed = JSON.parse(jsonLine);
            if (parsed && typeof parsed === "object") {
              if (parsed.cancelled) return done({ ok: true, cancelled: true, path: "" });
              return done({ ok: true, cancelled: false, path: String(parsed.path || "") });
            }
          } catch (_je) {}
          done({ ok: false, fallback: true });
        });
      } catch (_spawnErr) {
        done({ ok: false, fallback: true });
      }
    });
  }

  function pickFolderSafe(title) {
    if (state.folderDialogOpen) {
      return Promise.resolve({ ok: true, cancelled: true, busy: true });
    }
    state.folderDialogOpen = true;
    setFolderButtonsDisabled(true);

    return pickFolderViaForegroundPs1(title).then(function (psRes) {
      if (psRes && psRes.ok) return psRes;
      return evalHost("pickLocalFolder", { title: String(title || "Escolher pasta") }).then(function (res) {
        if (res && res.ok && res.data) {
          if (res.data.cancelled) return { ok: true, cancelled: true, path: "" };
          return { ok: true, cancelled: false, path: String(res.data.path || "") };
        }
        return { ok: false, cancelled: false, error: (res && res.error) || "Seletor de pasta indisponível (host offline)." };
      });
    }).finally(function () {
      state.folderDialogOpen = false;
      setFolderButtonsDisabled(false);
    });
  }

  function runAsyncFolderScan(folderPath) {
    if (!localLibMod || !STORE) return Promise.resolve();
    var target = String(folderPath || "").trim();
    if (!target) return Promise.resolve();
    if (state.activeScanAbort) {
      state.activeScanAbort.aborted = true;
    }
    var abortRef = { aborted: false };
    state.activeScanAbort = abortRef;
    var bar = $("cc-scan-progress");
    var txt = $("cc-scan-progress-text");
    if (bar) bar.style.display = "flex";
    if (txt) txt.textContent = "Iniciando leitura da pasta...";
    setStatus("Escaneando pasta local sem travar o Premiere...", "");

    return localLibMod.scanLocalFolderAsync(target, {
      abortRef: abortRef,
      onProgress: function (p) {
        if (txt) {
          txt.textContent = "Lidos: " + p.scanned + " • Compatíveis: " + p.accepted + " • Descartados: " + p.discarded + (p.currentFolder ? (" (" + p.currentFolder + ")") : "");
        }
      }
    }).then(function (scan) {
      if (state.activeScanAbort === abortRef) state.activeScanAbort = null;
      if (bar) bar.style.display = "none";
      if (scan.aborted) {
        setStatus("Varredura de pasta cancelada.", "warn");
        return;
      }
      if (!scan.ok) {
        setStatus(scan.error, "err");
        return;
      }
      if (scan.acceptedCount === 0) {
        var msg = "Nenhum arquivo de mídia compatível encontrado.";
        if (scan.discardedCount > 0) msg += " " + scan.discardedCount + " arquivo(s) descartado(s).";
        setStatus(msg, "warn");
        return;
      }
      openLocalFolderReviewModal(scan);
    });
  }

  function runAsyncRescanAllFolders() {
    if (!STORE || !localLibMod) return Promise.resolve();
    var folders = (STORE.getLocalLibrary().folders || []).slice();
    if (!folders.length) {
      setStatus("Nenhuma pasta cadastrada.", "warn");
      return Promise.resolve();
    }
    if (state.activeScanAbort) state.activeScanAbort.aborted = true;
    var abortRef = { aborted: false };
    state.activeScanAbort = abortRef;
    var bar = $("cc-scan-progress");
    var txt = $("cc-scan-progress-text");
    if (bar) bar.style.display = "flex";
    var totalItems = 0;
    var totalDiscarded = 0;

    var chain = Promise.resolve();
    folders.forEach(function (folder) {
      chain = chain.then(function () {
        if (abortRef.aborted) return;
        return localLibMod.scanLocalFolderAsync(folder.path, {
          abortRef: abortRef,
          onProgress: function (p) {
            if (txt) txt.textContent = "Re-escaneando: " + p.scanned + " lidos • " + p.accepted + " compatíveis";
          }
        }).then(function (sc) {
          if (sc && sc.ok) {
            var removedByUser = {};
            STORE.getLocalLibrary().excluded.forEach(function (p) { removedByUser["p:" + p] = true; });
            var keep = sc.items.filter(function (it) { return !removedByUser["p:" + path.resolve(it.filePath).toLowerCase()]; });
            STORE.upsertLocalFolderItems(sc.folderPath, keep, sc.discardedCount);
            totalItems += keep.length;
            totalDiscarded += sc.discardedCount;
          }
        });
      });
    });

    return chain.then(function () {
      if (state.activeScanAbort === abortRef) state.activeScanAbort = null;
      if (bar) bar.style.display = "none";
      state.instantSearchCache = {};
      renderCategories();
      if (abortRef.aborted) {
        setStatus("Re-escaneamento cancelado.", "warn");
      } else {
        setStatus("Biblioteca PC atualizada: " + totalItems + " compatíveis (" + totalDiscarded + " descartados).", "ok");
      }
      runSearch(undefined, undefined, { skipCache: true });
    });
  }

  function addIndividualFilesToLibrary() {
    if (!localLibMod || !STORE) return;
    var files = [];
    try {
      if (typeof window !== "undefined" && window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
        var curDir = getEffectiveDownloadDirUi();
        var initDir = (fs && curDir && fs.existsSync(curDir)) ? curDir : "";
        var res = window.cep.fs.showOpenDialogEx(
          true,
          false,
          "Adicionar arquivo(s) em Minhas Importações",
          initDir,
          ["mp3", "wav", "ogg", "flac", "m4a", "aac", "mp4", "webm", "mov", "avi", "mkv", "png", "jpg", "jpeg", "webp", "gif", "svg"]
        );
        if (res && res.err === 0 && Array.isArray(res.data)) {
          files = res.data.map(function (raw) {
            var p = String(raw || "").replace(/^file:\/\//i, "");
            if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
            try { p = decodeURIComponent(p); } catch (_d) {}
            return p;
          }).filter(Boolean);
        }
      }
    } catch (_e) {}
    if (!files.length) return;
    var idxRes = localLibMod.indexLocalFilesList(files);
    if (idxRes.acceptedCount > 0) {
      STORE.upsertSingleLocalItems(idxRes.items);
      state.instantSearchCache = {};
      renderCategories();
      var msg = idxRes.acceptedCount + " arquivo(s) adicionado(s) em Minhas Importações.";
      if (idxRes.discardedCount > 0) msg += " (" + idxRes.discardedCount + " descartado(s) por formato.)";
      setStatus(msg, "ok");
      runSearch(undefined, undefined, { skipCache: true });
    } else {
      setStatus("Nenhum formato compatível selecionado (" + idxRes.discardedCount + " descartado(s)).", "warn");
    }
  }

  function openLocalFolderReviewModal(scan) {
    state.pendingFolderScan = scan;
    $("cc-lf-path").textContent = scan.folderPath;
    $("cc-lf-summary").textContent = scan.acceptedCount + " compatíveis";

    var discBox = $("cc-lf-discarded");
    if (scan.discardedCount > 0) {
      var extSummary = Object.keys(scan.discardedByExt || {})
        .sort(function (a, b) { return scan.discardedByExt[b] - scan.discardedByExt[a]; })
        .slice(0, 8)
        .map(function (e) { return e + " (" + scan.discardedByExt[e] + ")"; })
        .join(", ");
      var samples = (scan.discardedSamples || []).slice(0, 5).join(" • ");
      discBox.innerHTML = '<strong>Aviso:</strong> ' + scan.discardedCount + ' arquivo(s) não compatível(is) foram descartados automaticamente: ' + escapeHtml(extSummary) +
        (samples ? ('<div style="margin-top:3px;opacity:0.85">Exemplos: ' + escapeHtml(samples) + '</div>') : "");
      discBox.style.display = "block";
    } else {
      discBox.style.display = "none";
    }

    // Group category selectors (adjust whole subfolder at once!)
    var groups = Object.keys(scan.folderGroups || {});
    var gHtml = "";
    for (var g = 0; g < groups.length; g++) {
      var gName = groups[g];
      var sampleItem = scan.items.find(function (x) { return x.folderGroup === gName; });
      var gCat = sampleItem ? sampleItem.category : "music";
      gHtml += '<div class="cc-lf-group-row">' +
        '<span><strong>' + escapeHtml(gName) + '</strong> (' + scan.folderGroups[gName] + ' itens)</span>' +
        '<select class="ttm-select js-lf-group-cat" data-group="' + escapeHtml(gName) + '" style="width:130px;padding:2px 5px;font-size:9.5px">' +
          buildCategoryOptionsHtml(gCat) +
        '</select>' +
      '</div>';
    }
    $("cc-lf-groups").innerHTML = gHtml;
    var groupSelects = document.querySelectorAll(".js-lf-group-cat");
    for (var gs = 0; gs < groupSelects.length; gs++) {
      groupSelects[gs].addEventListener("change", function () { this.setAttribute("data-changed", "1"); });
    }

    var iHtml = "";
    var showLimit = Math.min(scan.items.length, 300);
    for (var i = 0; i < showLimit; i++) {
      var it = scan.items[i];
      iHtml += '<label class="cc-lf-item-row" style="cursor:pointer">' +
        '<span style="display:flex;align-items:center;gap:5px;min-width:0;flex:1">' +
          '<input type="checkbox" class="js-lf-item-chk" data-idx="' + i + '" checked />' +
          '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(it.relPath) + '</span>' +
        '</span>' +
        '<span class="cc-badge cc-badge-muted">' + escapeHtml(it.category) + '</span>' +
      '</label>';
    }
    if (scan.items.length > showLimit) {
      iHtml += '<div style="font-size:9.2px;color:var(--ttm-muted);padding:4px">+ ' + (scan.items.length - showLimit) + ' arquivo(s) também serão indexados com os grupos acima.</div>';
    }
    $("cc-lf-items").innerHTML = iHtml;
    $("cc-local-folder-modal").classList.add("is-open");
  }

  function importLocalFolderDialog() {
    if (!localLibMod || !STORE || state.folderDialogOpen) return;
    setStatus("Abrindo seletor de pasta em primeiro plano...", "");
    pickFolderSafe("Escolher pasta de músicas, SFX, vídeos ou imagens").then(function (pick) {
      if (pick.busy) return;
      if (!pick.ok) {
        setStatus(pick.error + " Cole o caminho no campo abaixo em Minhas Importações.", "warn");
        state.category = "my_imports";
        renderCategories();
        if ($("inp-imports-path")) $("inp-imports-path").focus();
        return;
      }
      if (pick.cancelled || !pick.path) {
        setStatus("Seleção de pasta cancelada.", "");
        return;
      }
      runAsyncFolderScan(pick.path);
    });
  }

  function openLocalMcpModal(itemsOverride, opts) {
    if (!localLibMod || !STORE) return;
    var o = opts || {};
    var scope = o.scope || (localLibMod.filterItemsForAiScope(STORE.getLocalLibrary().items, "todo").length ? "todo" : "all");
    var baseItems = itemsOverride || (STORE.getLocalLibrary().items || []);
    if (!baseItems.length) return setStatus("Indexe uma pasta local primeiro.", "warn");
    try {
      var pack = localLibMod.createLocalLibraryMcpPack(STORE, baseItems, itemsOverride ? null : { scope: scope });
      if (!pack.trackCount) {
        return setStatus("Nenhum arquivo para analisar.", "warn");
      }
      state.mcpPendingRequestAtMs = pack.createdAtMs || Date.now();
      ensureMcpWatchTimer();
      $("cc-lmcp-prompt").value = pack.prompt;
      $("cc-lmcp-status").textContent = pack.trackCount + " de " + pack.totalLibraryCount + " prontos";
      $("cc-lmcp-status").className = "cc-badge cc-badge-free";
      $("cc-local-mcp-modal").classList.add("is-open");
    } catch (e) {
      setStatus("Erro ao gerar pacote MCP local: " + e.message, "err");
    }
  }

  function renderScopeChoices(items, single) {
    var audioCount = localLibMod.filterItemsForAiScope(items, "all_audio").length;
    var opts = [];
    if (single) opts.push({ id: "id:" + single.id, label: "Só este: " + single.title, n: 1 });
    else {
      opts.push({ id: "todo", label: "Só o que falta", n: localLibMod.filterItemsForAiScope(items, "todo").length });
      if (state.localSubCategory && state.localSubCategory !== "ALL") {
        opts.push({ id: "cat:" + state.localSubCategory, label: "Refazer só o tipo " + getCategoryLabel(state.localSubCategory), n: localLibMod.filterItemsForAiScope(items, "cat:" + state.localSubCategory).length });
      }
      if (audioCount < items.length) opts.push({ id: "all_audio", label: "Refazer todos os sons", n: audioCount });
      opts.push({ id: "all", label: "Refazer tudo", n: items.length });
    }
    var usable = opts.filter(function (o) { return o.n > 0; });
    if (!usable.some(function (o) { return o.id === state.aiScope; })) state.aiScope = usable.length ? usable[0].id : "";
    $("sel-imports-ai-scope").innerHTML = opts.map(function (o) {
      return '<label class="cc-scope-row' + (o.n ? "" : " is-off") + '"><input type="radio" name="ai-scope" value="' + escapeHtml(o.id) + '"' + (o.id === state.aiScope ? " checked" : "") + (o.n ? "" : " disabled") + ' />' +
        '<span class="cc-grow">' + escapeHtml(o.label) + '</span><span class="cc-count">' + (o.n ? formatCount(o.n) : "nada") + '</span></label>';
    }).join("");
    $("btn-aic-confirm").disabled = !usable.length;
    renderScopeNote();
  }

  function renderScopeNote() {
    var toHear = countUnmeasured(idsForScope(state.aiScope));
    $("cc-aic-summary").textContent = (toHear ? "Antes, " + formatCount(toHear) + (toHear === 1 ? " som é ouvido" : " sons são ouvidos") + " no seu PC. " : "") + "Dá para parar e continuar depois.";
  }

  function openAiCatConfirmModal(scope, single) {
    if (!localLibMod || !STORE || isWorking()) return;
    if (!localLibMod.getLocalMcpStatus(STORE).hasGeminiKey) return openKeysSettings();
    state.aiScope = scope;
    renderScopeChoices(STORE.getLocalLibrary().items, single);
    $("cc-ai-cat-confirm-modal").classList.add("is-open");
    $("btn-aic-confirm").focus();
  }

  function openKeysSettings() {
    switchTab("security");
    var keysAcc = document.querySelector('.cc-acc-card[data-acc="keys"]');
    if (keysAcc) {
      keysAcc.classList.add("is-open");
      keysAcc.scrollIntoView({ block: "start" });
    }
  }

  /* -------------------- MEDIR ÁUDIO NO PC -------------------- */
  // Sem ffmpeg, usa o decodificador do próprio Chromium do CEP
  function decodeAudioInPanel(filePath) {
    var Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctx) return Promise.reject(new Error("Sem decodificador de áudio"));
    var buf = fs.readFileSync(filePath);
    var ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    return new Ctx(1, 11025, 11025).decodeAudioData(ab).then(function (audio) {
      var len = Math.min(audio.length, 120 * audio.sampleRate);
      var out = new Float32Array(len);
      for (var c = 0; c < audio.numberOfChannels; c++) {
        var data = audio.getChannelData(c);
        for (var i = 0; i < len; i++) out[i] += data[i] / audio.numberOfChannels;
      }
      return { samples: out, rate: audio.sampleRate, durationSec: audio.duration };
    });
  }

  // Andamento no rodapé: continua à vista mesmo trocando de tela
  function showWork(label, done, total) {
    var w = state.work;
    if (!w || w.label !== label) w = state.work = { label: label, startedAt: Date.now(), from: done };
    var secs = (Date.now() - w.startedAt) / 1000;
    var made = done - w.from;
    var eta = "";
    if (secs > 8 && made > 0 && done < total) {
      var left = secs / made * (total - done);
      eta = left < 60 ? ", falta menos de 1 min" : ", faltam uns " + Math.round(left / 60) + " min";
    }
    $("cc-work").style.display = "flex";
    $("cc-work-text").textContent = label + (total ? ": " + formatCount(done) + " de " + formatCount(total) + eta : "...");
    $("cc-work-bar").style.width = (total ? done / total * 100 : 0) + "%";
  }

  function hideWork() {
    state.work = null;
    $("cc-work").style.display = "none";
  }

  function countUnmeasured(ids) {
    if (!AUDIO_AN || !STORE) return 0;
    var canHear = SOUND_REC && SOUND_REC.getStatus(STORE).ready;
    var only = null;
    if (ids) { only = Object.create(null); ids.forEach(function (id) { only[id] = true; }); }
    return STORE.getLocalLibrary().items.filter(function (it) { return !only || only[it.id]; }).filter(function (it) { return AUDIO_AN.needsAnalysis(it) || (canHear && SOUND_REC.needsRecognition(it)); }).length;
  }

  // quiet = arquivo novo da pasta ao vivo: mede sem interromper a pessoa
  function runMeasure(quiet, ids) {
    if (!AUDIO_AN || !STORE) return Promise.resolve({ aborted: false });
    if (state.activeMeasure) {
      state.measureAgain = true;
      return state.activeMeasure.promise;
    }
    if (!countUnmeasured(ids)) {
      if (!quiet) setStatus("Todos os áudios da biblioteca já foram medidos e ouvidos.", "ok");
      return Promise.resolve({ aborted: false });
    }
    var abortRef = { aborted: false };
    var job = { abortRef: abortRef, promise: null };
    state.activeMeasure = job;
    var prefix = quiet ? "" : "Passo 1 de 2 • ";
    showWork(prefix + "Medindo os sons", 0, 0);
    refreshMcpStatusOnly();
    job.promise = AUDIO_AN.analyzeLibrary(STORE, {
      ids: ids,
      abortRef: abortRef,
      decodeFallback: decodeAudioInPanel,
      onProgress: function (p) { showWork(prefix + "Medindo os sons", p.done, p.total); }
    }).then(function (res) {
      if (res.aborted || !SOUND_REC || !SOUND_REC.getStatus(STORE).ready) return res;
      return SOUND_REC.recognizeLibrary(STORE, {
        ids: ids,
        abortRef: abortRef,
        onProgress: function (p) { showWork(prefix + "Ouvindo o que é cada som", p.done, p.total); }
      }).then(function (heard) {
        res.heardCount = heard.doneCount - heard.failedCount;
        res.aborted = heard.aborted;
        return res;
      }).catch(function (errHear) {
        // Sem o reconhecimento, as medidas já valem: segue em frente
        writePanelError(errHear);
        res.hearError = errHear.message;
        return res;
      });
    }).then(function (res) {
      state.activeMeasure = null;
      hideWork();
      refreshMcpStatusOnly();
      state.instantSearchCache = {};
      if (res.aborted) setStatus("Parado. O que já foi ouvido ficou salvo: é só continuar depois.", "warn");
      else if (res.hearError) setStatus("Os sons foram medidos, mas não deu para reconhecer o que são: " + res.hearError + ".", "warn");
      else if (!quiet) setStatus("Pronto: " + (res.doneCount - res.failedCount) + " áudio(s) medidos" + (res.heardCount ? " e " + res.heardCount + " ouvidos" : "") + "." + (res.failedCount ? " " + res.failedCount + " não abriram (arquivo danificado ou formato sem suporte)." : ""), "ok");
      if (state.measureAgain && !res.aborted) {
        state.measureAgain = false;
        return runMeasure(true).then(function () { return res; });
      }
      state.measureAgain = false;
      return res;
    }).catch(function (err) {
      state.activeMeasure = null;
      state.measureAgain = false;
      hideWork();
      refreshMcpStatusOnly();
      writePanelError(err);
      setStatus("Erro ao medir áudios: " + err.message, "err");
      return { aborted: true };
    });
    return job.promise;
  }

  function idsForScope(scope) {
    if (scope === "todo" || scope === "all" || scope === "all_audio") return undefined;
    return localLibMod.filterItemsForAiScope(STORE.getLocalLibrary().items, scope).map(function (it) { return it.id; });
  }

  // A IA recebe o que foi ouvido junto com o nome, então ouve antes o que faltar
  function runConfirmedGeminiCategorization() {
    var scope = state.aiScope;
    $("cc-ai-cat-confirm-modal").classList.remove("is-open");
    var ids = idsForScope(scope);
    if (!countUnmeasured(ids)) return startGeminiCategorization(scope);
    return runMeasure(false, ids).then(function (res) {
      if (!res.aborted) startGeminiCategorization(scope);
    });
  }

  function startGeminiCategorization(scope) {
    if (!localLibMod || !STORE) return;
    if (state.activeAiCatAbort) state.activeAiCatAbort.aborted = true;
    var abortRef = { aborted: false };
    state.activeAiCatAbort = abortRef;
    var label = "Passo 2 de 2 • A IA está analisando";
    showWork(label, 0, localLibMod.filterItemsForAiScope(STORE.getLocalLibrary().items, scope).length);
    refreshMcpStatusOnly();

    function finish() {
      if (state.activeAiCatAbort === abortRef) state.activeAiCatAbort = null;
      hideWork();
      state.instantSearchCache = {};
      renderMyImportsPanel();
    }

    return localLibMod.categorizeLocalLibraryWithGemini(STORE, {
      confirmed: true,
      scope: scope,
      model: state.config.geminiModel || DEFAULT_GEMINI_MODEL,
      abortRef: abortRef,
      onProgress: function (p) {
        if (p.waiting) $("cc-work-text").textContent = "O Gemini pediu uma pausa. Continuo sozinho em instantes (" + formatCount(p.processedCount) + " de " + formatCount(p.totalCount) + ").";
        else showWork(label, p.processedCount, p.totalCount);
      }
    }).then(function (res) {
      finish();
      if (res.aborted) setStatus("Parado. " + formatCount(res.updatedCount) + " arquivo(s) já ficaram salvos: é só continuar depois.", "warn");
      else if (res.missingCount) setStatus("A IA analisou " + formatCount(res.updatedCount) + " de " + formatCount(res.totalCount) + ". Faltaram " + formatCount(res.missingCount) + ": clique em Continuar para tentar só esses.", "warn");
      else setStatus("Pronto: a IA analisou " + formatCount(res.updatedCount) + " de " + formatCount(res.totalCount) + " arquivo(s).", "ok");
      runSearch(undefined, undefined, { skipCache: true, stopPreview: false });
    }).catch(function (err) {
      finish();
      if (err && err.code === "TTM_ABORTED") setStatus("Parado. O que já foi analisado ficou salvo.", "warn");
      else setStatus("A análise parou: " + ((err && err.message) || String(err)) + " O que já foi feito ficou salvo.", "err");
    });
  }

  function renderStorageOptimizerUi() {
    if (!optMod || !STORE) return;
    var rep = optMod.getStorageReport(STORE);
    var ramBytes = getPreviewRamBytes();
    var badge = $("cc-mem-acc-badge");
    if (badge) {
      badge.textContent = "RAM " + formatKb(ramBytes) + " • Temp " + formatKb(rep.totalTempBytes);
      badge.className = "cc-badge " + (rep.importedWarn ? "cc-badge-by" : "cc-badge-free");
    }
    var grid = $("cc-mem-report");
    if (grid) {
      grid.innerHTML =
        '<div class="cc-mem-cell"><span class="cc-mem-label">Curto Prazo (RAM)</span><span class="cc-mem-val">' + escapeHtml(formatKb(ramBytes)) + '</span><span class="cc-key-scope">' + Object.keys(state.previewCache).length + ' áudios • ' + Object.keys(state.videoPreviewCache).length + ' vídeos • ' + state.thumbBlobOrder.length + ' thumbs</span></div>' +
        '<div class="cc-mem-cell"><span class="cc-mem-label">Médio Prazo (Temp)</span><span class="cc-mem-val">' + escapeHtml(formatKb(rep.quarantineBytes + rep.mcpTempBytes + rep.logsBytes)) + '</span><span class="cc-key-scope">' + rep.quarantineCount + ' .part • ' + rep.mcpTempCount + ' frames/MCP • logs ' + escapeHtml(formatKb(rep.logsBytes)) + '</span></div>' +
        '<div class="cc-mem-cell"><span class="cc-mem-label">Longo Prazo (Cache)</span><span class="cc-mem-val">' + escapeHtml(formatKb(rep.cacheMetaBytes + rep.bakBytes)) + '</span><span class="cc-key-scope">Buscas/dicionário • ' + rep.bakCount + ' backup(s)</span></div>' +
        '<div class="cc-mem-cell"><span class="cc-mem-label">Importadas (Protegidas)</span><span class="cc-mem-val">' + escapeHtml(formatKb(rep.importedBytes)) + '</span><span class="cc-key-scope">' + rep.importedCount + ' mídia(s) (nunca apagadas)</span></div>';
    }
    var warnEl = $("cc-mem-warn");
    if (warnEl) {
      if (rep.importedWarn) {
        warnEl.textContent = "Aviso: sua pasta de mídias importadas passou de 2 GB. Ela NÃO é apagada automaticamente para evitar Media Offline no Premiere.";
        warnEl.classList.add("is-open");
      } else {
        warnEl.classList.remove("is-open");
      }
    }
    if ($("cfg-auto-optimize")) $("cfg-auto-optimize").checked = (state.config.autoOptimizeStorage !== false);
  }

  function importLocalFileFromDisk() {
    var chosen = "";
    try {
      if (typeof window !== "undefined" && window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
        var res = window.cep.fs.showOpenDialogEx(
          false,
          false,
          "Importar áudio, vídeo ou imagem para o Premiere",
          getEffectiveDownloadDirUi(),
          ["mp3", "wav", "ogg", "flac", "m4a", "mp4", "webm", "mov", "avi", "png", "jpg", "jpeg", "webp", "svg"]
        );
        if (res && res.err === 0 && res.data && res.data.length > 0) {
          chosen = String(res.data[0] || "").replace(/^file:\/\//i, "");
          if (/^\/[a-zA-Z]:/.test(chosen)) chosen = chosen.slice(1);
          try { chosen = decodeURIComponent(chosen); } catch (_d) {}
        }
      }
    } catch (_e) {}
    if (!chosen) return;
    if (core && typeof core.validateLocalFilePath === "function") {
      var chk = core.validateLocalFilePath(chosen);
      if (!chk.ok) return setStatus("Arquivo inválido: " + chk.error, "err");
      chosen = chk.path;
    }
    var ext = (path ? path.extname(chosen) : "").toLowerCase();
    var isAudio = /\.(mp3|wav|ogg|flac|m4a)$/.test(ext);
    var isStill = /\.(png|jpe?g|webp|svg|gif)$/.test(ext);
    var displayName = path ? path.basename(chosen, ext) : "Mídia Local";
    setStatus('Importando "' + displayName + '"...', "");
    evalHost("importAndPlaceMedia", {
      filePath: chosen,
      displayName: displayName,
      binParts: ["_Caecilia", "Local"],
      placeOnTimeline: Boolean($("chk-place-timeline").checked),
      isAudio: isAudio,
      isStill: isStill,
      durationSec: isStill ? Number(state.config.defaultStillDurationSec || 5) : 15
    }).then(function (hostRes) {
      if (hostRes && hostRes.ok && hostRes.data) {
        setStatus('Importado "' + displayName + '"' + (hostRes.data.placed ? (" em " + hostRes.data.trackLabel) : " na Bin _Caecilia/Local"), "ok");
      } else {
        setStatus("Falha ao importar: " + ((hostRes && hostRes.error) || "Premiere offline"), "err");
      }
    });
  }

  /* -------------------- DOWNLOAD, SVG->PNG & IMPORT -------------------- */
  function convertSvgFileToPngFile(svgPath, size) {
    return new Promise(function (resolve, reject) {
      if (!fs || !path) return reject(new Error("FS indisponível."));
      if (core && typeof core.validateLocalFilePath === "function") {
        var inChk = core.validateLocalFilePath(svgPath, { allowedExtensions: [".svg"] });
        if (!inChk.ok) return reject(new Error("Caminho SVG inválido: " + inChk.error));
        svgPath = inChk.path;
      }
      var pngPath = svgPath.replace(/\.svg$/i, "") + "-" + size + ".png";
      if (core && typeof core.validateOutputPath === "function") {
        var outChk = core.validateOutputPath(pngPath, { allowedExtensions: [".png"] });
        if (!outChk.ok) return reject(new Error("Caminho PNG inválido: " + outChk.error));
        pngPath = outChk.path;
      }
      var svgStr = fs.readFileSync(svgPath, "utf8");
      var blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          var ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, size, size);
          URL.revokeObjectURL(url);
          var dataUrl = canvas.toDataURL("image/png");
          var base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
          fs.writeFileSync(pngPath, Buffer.from(base64, "base64"));
          resolve(pngPath);
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Falha ao rasterizar SVG para PNG."));
      };
      img.src = url;
    });
  }

  function buildFriendlyFilePrefix(title, sourceId) {
    var base = String(title || sourceId || "caecilia");
    try { base = base.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (_e) {}
    base = base
      .replace(/\.(png|jpe?g|webp|gif|svg|mp3|wav|ogg|flac|m4a|mp4|webm|ogv|mov|avi)$/i, "")
      .replace(/[^a-zA-Z0-9 _-]+/g, " ")
      .trim()
      .replace(/\s+/g, "_")
      .replace(/\.{2,}/g, "_")
      .replace(/^[._-]+|[._-]+$/g, "")
      .slice(0, 44);
    return base || String(sourceId || "caecilia");
  }

  function getEffectiveDownloadDirUi() {
    if (STORE && typeof STORE.getEffectiveDownloadDir === "function") {
      return STORE.getEffectiveDownloadDir(state.config);
    }
    return state.config.downloadDir || "(padrão interno do Caecilia)";
  }

  function renderDownloadDirUi() {
    if ($("cfg-download-dir")) $("cfg-download-dir").value = getEffectiveDownloadDirUi();
  }

  function pickDownloadFolder() {
    if (!STORE) return Promise.resolve(false);
    return pickFolderSafe("Escolher pasta padrão de downloads do Caecilia").then(function (pick) {
      var chosen = "";
      if (pick.ok && !pick.cancelled && pick.path) {
        chosen = pick.path;
      } else if (!pick.ok) {
        setStatus("O seletor de pastas não abriu" + (pick.error ? " (" + pick.error + ")" : "") + ". Tente novamente.", "err");
        return false;
      } else {
        return false;
      }
      if (!chosen) return false;
      var saveRes = STORE.saveConfig({ downloadDir: chosen });
      if (saveRes.ok) {
        state.config = saveRes.value;
        renderDownloadDirUi();
        if ($("cc-fi-path")) $("cc-fi-path").value = getEffectiveDownloadDirUi();
        setStatus("Pasta padrão atualizada: " + getEffectiveDownloadDirUi(), "ok");
        return true;
      } else {
        setStatus(saveRes.error, "err");
        return false;
      }
    });
  }

  function executeVerifiedImport(item) {
    if (item && item.isLocal && item.localPath) {
      var locPath = item.localPath;
      if (core && typeof core.validateLocalFilePath === "function") {
        var lChk = core.validateLocalFilePath(locPath);
        if (!lChk.ok) return setStatus("Arquivo local inválido: " + lChk.error, "err");
        locPath = lChk.path;
      }
      var isLocAudio = (item.mediaKind === "audio");
      var isLocStill = (item.mediaKind === "image" || item.mediaKind === "icon");
      setStatus('Importando "' + item.title + '" da biblioteca local...', "");
      evalHost("importAndPlaceMedia", {
        filePath: locPath,
        displayName: item.title,
        binParts: ["_Caecilia", "Local", item.category || "geral"],
        placeOnTimeline: Boolean($("chk-place-timeline").checked),
        isAudio: isLocAudio,
        isStill: isLocStill,
        durationSec: isLocStill ? Number(state.config.defaultStillDurationSec || 5) : (item.durationSec || 15)
      }).then(function (hostRes) {
        if (hostRes && hostRes.ok && hostRes.data) {
          setStatus('Importado "' + item.title + '"' + (hostRes.data.placed ? (" em " + hostRes.data.trackLabel) : " na Bin _Caecilia/Local"), "ok");
        } else {
          setStatus("Falha ao importar: " + ((hostRes && hostRes.error) || "Premiere offline"), "err");
        }
      });
      return;
    }
    var lic = item.licenseInfo || sentiment.classifyLicense(item.license, item.sourceId);
    setStatus('Baixando em quarentena e validando "' + item.title + '"...', "");
    var dlKind = item.mediaKind === "icon" ? "icon" : item.mediaKind;
    var destDir = getEffectiveDownloadDirUi();
    secMod.downloadToQuarantineAndVerify(item.downloadUrl, {
      providerId: item.sourceId,
      kind: dlKind,
      cacheDir: STORE.cacheDir,
      destDir: destDir,
      filePrefix: buildFriendlyFilePrefix(item.title, item.sourceId),
      defenderScan: Boolean(state.config.defenderScanOnDownload),
      sanitizeChildEnv: core ? core.sanitizeChildEnv : null
    }).then(function (dl) {
      var importPath = dl.path;
      var convPromise = (dl.ext === ".svg")
        ? convertSvgFileToPngFile(dl.path, 512).catch(function () { return dl.path; })
        : Promise.resolve(importPath);

      return convPromise.then(function (finalPath) {
        var place = Boolean($("chk-place-timeline").checked);
        var isAudio = (item.mediaKind === "audio");
        var isStill = (item.mediaKind === "image" || item.mediaKind === "icon");
        return evalHost("importAndPlaceMedia", {
          filePath: finalPath,
          displayName: item.title,
          binParts: ["_Caecilia", item.category],
          placeOnTimeline: place,
          isAudio: isAudio,
          isStill: isStill,
          durationSec: isStill ? Number(state.config.defaultStillDurationSec || 5) : (item.durationSec || 15),
          addMarker: Boolean(state.config.addLicenseMarker && lic.requiresAttribution),
          markerName: "Crédito CC BY: " + item.title.slice(0, 40),
          markerComment: sentiment.formatAttribution(item)
        }).then(function (hostRes) {
          STORE.recordProjectCredit(state.projectKey, item);
          if (hostRes && hostRes.ok && hostRes.data) {
            var info = hostRes.data.placed ? (" e inserido em " + hostRes.data.trackLabel) : " na Bin";
            var extra = lic.requiresAttribution ? " • Crédito adicionado à aba Créditos!" : "";
            setStatus('Importado "' + item.title + '"' + info + extra, "ok");
          } else {
            setStatus("Arquivo verificado em cache (Premiere offline: " + ((hostRes && hostRes.error) || "sem projeto") + ").", "warn");
          }
        });
      });
    }).catch(function (err) {
      setStatus("Bloqueado / falha no download: " + ((err && err.message) || String(err)), "err");
      if (WATCHDOG && err && (err.code === "TTM_MAGIC_BLOCKED" || err.code === "TTM_DEFENDER_BLOCKED" || err.code === "TTM_URL_BLOCKED" || err.code === "TTM_SSRF_BLOCKED")) {
        WATCHDOG.quarantineProvider(item.sourceId, err.message);
      }
    });
  }

  function importAsset(item) {
    if (!item || !secMod || !STORE) return;
    if (item.isLocal) {
      executeVerifiedImport(item);
      return;
    }
    if (WATCHDOG && WATCHDOG.isQuarantined(item.sourceId)) {
      return setStatus("Fonte em quarentena por segurança. Download bloqueado.", "err");
    }
    var lic = item.licenseInfo || sentiment.classifyLicense(item.license, item.sourceId);
    if (lic.tier === "blocked") {
      return setStatus("Licença bloqueada por segurança jurídica.", "err");
    }
    if (!state.config.firstImportNoticeAccepted && $("cc-first-import-modal")) {
      state.pendingImportItem = item;
      $("cc-fi-path").value = getEffectiveDownloadDirUi();
      $("cc-first-import-modal").classList.add("is-open");
      return;
    }
    executeVerifiedImport(item);
  }

  /* -------------------- AI ADVISOR -------------------- */
  function syncAiModeUi() {
    var btns = document.querySelectorAll("[data-aimode]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("is-active", btns[i].getAttribute("data-aimode") === state.aiMode);
    }
    var hint = $("ai-mode-hint");
    $("ai-gemini-consent-row").style.display = state.aiMode === "gemini" ? "block" : "none";
    $("btn-ai-load-mcp").style.display = state.aiMode === "mcp" ? "inline-flex" : "none";
    $("ai-mcp-box").style.display = state.aiMode === "mcp" ? "flex" : "none";
    if (state.aiMode === "local") { hint.textContent = "Offline • Privado"; hint.className = "cc-badge cc-badge-free"; }
    else if (state.aiMode === "mcp") { hint.textContent = "Ponte MCP"; hint.className = "cc-badge"; }
    else { hint.textContent = "Gemini (Opt-in)"; hint.className = "cc-badge cc-badge-by"; }
  }

  function renderAiResult(result) {
    $("ai-result-card").style.display = "flex";
    $("ai-res-mood").textContent = result.dominantMood;
    $("ai-res-bpm").textContent = result.bpmRange[0] + "–" + result.bpmRange[1] + " BPM";
    $("ai-res-summary").textContent = result.summaryPtBr;
    $("ai-res-privacy").textContent = result.privacyNote || "";

    var arc = result.arc || [{ label: "Intro", val: 0.3 }, { label: "Clímax", val: 0.7 }, { label: "Fim", val: 0.4 }];
    var pts = [];
    for (var i = 0; i < arc.length; i++) {
      var px = arc.length === 1 ? 180 : Math.round(24 + (i / (arc.length - 1)) * 312);
      var py = Math.round(74 - Math.max(0.05, Math.min(0.95, Number(arc[i].val || 0.4))) * 58);
      pts.push({ x: px, y: py, label: arc[i].label || "" });
    }
    var lineD = pts.map(function (p, idx) { return (idx === 0 ? "M" : "L") + p.x + " " + p.y; }).join(" ");
    var svgHtml = '<line x1="24" y1="74" x2="336" y2="74" stroke="rgba(255,255,255,0.12)"/>' +
      '<path d="' + lineD + '" fill="none" stroke="var(--ttm-accent)" stroke-width="2.2"/>';
    for (var j = 0; j < pts.length; j++) {
      svgHtml += '<circle cx="' + pts[j].x + '" cy="' + pts[j].y + '" r="3.5" fill="var(--ttm-accent)"/>' +
        '<text x="' + pts[j].x + '" y="86" text-anchor="middle" fill="#b0a4a0" font-size="7.5">' + escapeHtml(pts[j].label) + '</text>';
    }
    $("ai-arc-svg").innerHTML = svgHtml;

    var qHtml = "";
    var recs = result.recommendedQueries || [];
    for (var r = 0; r < recs.length; r++) {
      var rq = recs[r];
      qHtml += '<div class="cc-wd-row">' +
        '<div style="min-width:0;flex:1">' +
          '<strong>' + escapeHtml(rq.label) + '</strong> <span class="cc-badge cc-badge-muted">' + escapeHtml(rq.category) + '</span>' +
          '<div style="font-size:9.3px;color:var(--ttm-muted);margin-top:2px">' + escapeHtml(rq.reason) + '</div>' +
        '</div>' +
        '<button type="button" class="ttm-btn ttm-btn-primary cc-btn-sm js-ai-search" data-cat="' + escapeHtml(rq.category) + '" data-q="' + escapeHtml(rq.query) + '">Buscar</button>' +
      '</div>';
    }
    $("ai-res-queries").innerHTML = qHtml;
  }

  function runAiAnalysis() {
    if (!aiMod) return;
    var scope = $("ai-scope").value;
    var transcript = $("ai-transcript").value;
    var captureFrames = Boolean($("chk-ai-frames").checked);
    setStatus("Inspecionando timeline para IA...", "");

    evalHost("inspectTimelineForAI", { scope: scope }).then(function (hostRes) {
      var tlInfo = (hostRes && hostRes.ok && hostRes.data) ? hostRes.data : { sequenceName: "Sem sequência ativa", cutsPerMin: 0, avgClipDurSec: 0, clipNames: [], markers: [] };
      var framesPromise = (captureFrames && hostRes && hostRes.ok && STORE)
        ? evalHost("captureReviewFrames", { outputDir: STORE.mcpDir, startSec: tlInfo.rangeStartSec || 0, endSec: tlInfo.rangeEndSec || 10, count: 3 })
            .then(function (fr) { return (fr && fr.ok && fr.data && fr.data.frames) ? fr.data.frames : []; })
        : Promise.resolve([]);

      return framesPromise.then(function (frames) {
        if (state.aiMode === "local") {
          var localRes = aiMod.analyzeLocal(tlInfo, transcript);
          renderAiResult(localRes);
          setStatus("Análise local concluída.", "ok");
        } else if (state.aiMode === "mcp") {
          var pack = aiMod.createMcpContextPack(STORE, tlInfo, transcript, frames);
          $("ai-mcp-prompt").value = pack.prompt;
          setStatus("Pacote MCP salvo! Copie o prompt para o chat com premiere-super-mcp.", "ok");
        } else {
          var secrets = STORE ? STORE.getSecrets() : {};
          var optIn = Boolean($("chk-gemini-optin").checked);
          return aiMod.analyzeWithGemini({
            optIn: optIn,
            apiKey: secrets.gemini || "",
            model: state.config.geminiModel || DEFAULT_GEMINI_MODEL,
            timelineInfo: tlInfo,
            transcriptText: transcript,
            framePaths: frames
          }).then(function (gemRes) {
            renderAiResult(gemRes);
            setStatus("Análise Gemini concluída.", "ok");
          });
        }
      });
    }).catch(function (err) {
      setStatus("IA: " + ((err && err.message) || String(err)), "err");
    });
  }

  /* -------------------- CREDITS & FAVORITES -------------------- */
  function renderCreditsAndFavorites() {
    if (!STORE) return;
    var items = STORE.getProjectCredits(state.projectKey);
    var compiled = sentiment.compileProjectCredits(items);
    $("cc-credits-summary").innerHTML =
      '<span class="cc-badge cc-badge-free">' + compiled.freeCount + ' sem crédito obrigatório</span>' +
      '<span class="cc-badge cc-badge-by">' + compiled.ccByCount + ' CC BY (requer crédito)</span>';
    if (state.creditsFilter === "cc_by") {
      $("cc-credits-box").value = compiled.youtubeBlock || "Nenhum item CC BY neste projeto.";
    } else if (state.creditsFilter === "free") {
      var fl = compiled.freeItems.map(function (x) { return "- " + x.credit; });
      $("cc-credits-box").value = fl.length ? ("[100% SEM CRÉDITO OBRIGATÓRIO]\n" + fl.join("\n")) : "Nenhum item CC0/PD registrado ainda.";
    } else {
      $("cc-credits-box").value = compiled.fullReport;
    }

    var fav = getFavoritesCached(true);
    $("cc-fav-search-count").textContent = String(fav.searches.length);
    var sh = "";
    if (!fav.searches.length) sh = '<div class="cc-empty">Salve uma busca na aba Explorar para aparecer aqui e no Augustinus.</div>';
    for (var i = 0; i < fav.searches.length; i++) {
      var s = fav.searches[i];
      sh += '<div class="cc-wd-row"><span><strong>' + escapeHtml(s.query) + '</strong> <span class="cc-badge cc-badge-muted">' + escapeHtml(s.category) + '</span></span>' +
        '<div class="cc-row-tight">' +
          '<button type="button" class="ttm-btn cc-btn-sm js-run-saved-search" data-q="' + escapeHtml(s.query) + '" data-cat="' + escapeHtml(s.category) + '">Usar</button>' +
          '<button type="button" class="ttm-btn cc-btn-sm js-del-search" data-id="' + escapeHtml(s.id) + '">Remover</button>' +
        '</div></div>';
    }
    $("cc-fav-searches").innerHTML = sh;
    $("cc-fav-count").textContent = String(fav.items.length);
    renderAssetCards(fav.items, $("cc-fav-items"));
  }

  /* -------------------- WATCHDOG & CONFIG -------------------- */
  function renderWatchdog() {
    if (!WATCHDOG || !providersMod) return;
    var sum = WATCHDOG.getSummary();
    var pill = $("cc-wd-pill");
    var alertBox = $("cc-quarantine-alert");
    if (sum.counts.quarantined > 0) {
      pill.style.display = "";
      pill.textContent = sum.counts.quarantined + (sum.counts.quarantined === 1 ? " fonte bloqueada" : " fontes bloqueadas");
      pill.className = "cc-badge cc-badge-err";
      alertBox.textContent = "ATENÇÃO DE SEGURANÇA: " + sum.counts.quarantined + " fonte(s) foram colocadas em quarentena automática após anomalia (redirect/MIME/JSON/TLS). Elas estão bloqueadas até nova verificação limpa.";
      alertBox.classList.add("is-open");
    } else if (sum.counts.degraded > 0) {
      pill.style.display = "none"; // fonte fora do ar não é risco: fica na aba Segurança
      alertBox.classList.remove("is-open");
    } else {
      pill.style.display = "none";
      alertBox.classList.remove("is-open");
    }

    var wdAccBadge = $("cc-wd-acc-badge");
    if (wdAccBadge) {
      if (sum.counts.quarantined > 0) { wdAccBadge.textContent = sum.counts.quarantined + " quarentena"; wdAccBadge.className = "cc-badge cc-badge-err"; }
      else if (sum.counts.degraded > 0) { wdAccBadge.textContent = sum.counts.degraded + " degradada(s)"; wdAccBadge.className = "cc-badge cc-badge-by"; }
      else { wdAccBadge.textContent = "OK"; wdAccBadge.className = "cc-badge cc-badge-free"; }
    }

    var gridHtml = "";
    var provs = providersMod.PROVIDERS;
    for (var i = 0; i < provs.length; i++) {
      var p = provs[i];
      var rec = sum.providers[p.id] || { status: "unknown", reason: "Aguardando verificação." };
      var badgeCls = rec.status === "healthy" ? "cc-badge-free" : (rec.status === "quarantined" ? "cc-badge-err" : (rec.status === "degraded" ? "cc-badge-by" : "cc-badge-muted"));
      var label = rec.status === "healthy" ? "OK" : (rec.status === "quarantined" ? "QUARENTENA" : (rec.status === "degraded" ? "Degradada" : "Não verif."));
      var hasOpenBtn = (rec.status === "degraded" && OFFICIAL_WEB_URLS[p.id]);
      gridHtml += '<div class="cc-wd-row ' + (rec.status === "quarantined" ? "is-quarantined" : "") + '">' +
        '<div style="min-width:0;flex:1"><strong>' + escapeHtml(p.name) + '</strong><div style="font-size:8.8px;color:var(--ttm-muted)">Nível ' + p.tier + ' • ' + escapeHtml(rec.reason || "") + '</div></div>' +
        '<div class="cc-row-tight">' +
          '<span class="cc-badge ' + badgeCls + '">' + label + '</span>' +
          (hasOpenBtn ? '<button type="button" class="ttm-btn cc-btn-sm js-open-ext" data-ext="' + escapeHtml(p.id) + '">Abrir no Site</button>' : '') +
          (rec.status === "quarantined" ? '<button type="button" class="ttm-btn cc-btn-sm js-release-q" data-pid="' + escapeHtml(p.id) + '">Revalidar</button>' : '') +
        '</div>' +
      '</div>';
    }
    $("cc-wd-grid").innerHTML = gridHtml;

    var logLines = (sum.events || []).slice(0, 20).map(function (ev) {
      return "[" + ev.at.slice(0, 19) + "] [" + ev.severity.toUpperCase() + "] " + ev.providerId + ": " + ev.message;
    });
    $("cc-wd-log").textContent = logLines.length ? logLines.join("\n") : "Watchdog pronto. Nenhum incidente registrado.";
  }

  // Fica junto do campo: onde pegar a chave, para que serve e o que sai do PC
  function geminiHelpHtml(open) {
    return '<details class="cc-key-help"' + (open ? " open" : "") + '>' +
      '<summary>Como conseguir e como é usada</summary>' +
      '<div class="cc-key-help-body">' +
        '<strong>Onde pegar</strong>' +
        '<ol>' +
          '<li>Clique em <b>Abrir site do Google</b> e entre com sua conta Google.</li>' +
          '<li>Aceite os termos, se aparecerem, e clique em <b>Criar chave de API</b> (Create API key).</li>' +
          '<li>Copie a chave, cole no campo acima e clique em <b>Salvar e Testar Chaves</b>. Se a chave for nova e der erro, espere um minuto e teste de novo.</li>' +
        '</ol>' +
        '<button type="button" class="ttm-btn cc-btn-sm js-open-ext" data-ext="gemini">Abrir site do Google</button>' +
        '<strong>Para que serve</strong>' +
        '<ul>' +
          '<li><b>Minhas importações:</b> dá tipo, etiquetas e clima aos seus arquivos, para a busca achar melhor.</li>' +
          '<li><b>IA da Timeline, no modo Gemini:</b> sugere músicas e efeitos para o trecho do vídeo.</li>' +
        '</ul>' +
        '<span>Sem a chave, o resto do plugin funciona normalmente.</span>' +
        '<strong>O que é enviado ao Google</strong>' +
        '<ul>' +
          '<li><b>Minhas importações:</b> nome, artista, tamanho, subpasta, medidas do som e o que o PC ouviu, em texto. O arquivo não é enviado.</li>' +
          '<li><b>IA da Timeline:</b> nomes e dados da sequência e dos clipes, o texto da transcrição e, só se você marcar, até 3 imagens do vídeo.</li>' +
        '</ul>' +
        '<span>Nada é enviado antes de você pedir a análise.</span>' +
        '<strong>Custo e privacidade</strong>' +
        '<ul>' +
          '<li>O modelo padrão tem plano grátis, com limite de uso. Se você ativar o faturamento na conta do Google, o uso pode ser cobrado.</li>' +
          '<li>No plano grátis, o Google pode usar o que recebe para melhorar os produtos dele, e pessoas podem revisar. Evite enviar material confidencial.</li>' +
          '<li>A chave é pessoal: não compartilhe. Aqui ela fica criptografada pelo Windows.</li>' +
        '</ul>' +
      '</div>' +
    '</details>';
  }

  function renderKeysGrid() {
    if (!STORE) return;
    var st = STORE.getSecretStatus();
    var locked = STORE.getLockedSecrets();
    var scopes = (providersMod && providersMod.KEY_SCOPES_PT) || {};
    var labels = {
      pixabay: "Pixabay API",
      pexels: "Pexels API",
      freesound: "Freesound APIv2",
      jamendo: "Jamendo Client ID",
      nasa: "NASA API (Opcional)",
      smithsonian: "Smithsonian (data.gov)",
      unsplash: "Unsplash Access Key",
      gemini: "Gemini API Key (IA)"
    };
    var html = "";
    Object.keys(labels).forEach(function (k) {
      var vs = state.keyVerifyStatus[k];
      var badgeCls = st[k] ? "cc-badge-free" : "cc-badge-muted";
      var badgeTxt = st[k] ? "Salva" : "Opcional";
      var detailTxt = "";
      if (locked.indexOf(k) !== -1) { badgeCls = "cc-badge-by"; badgeTxt = "Cole de novo"; detailTxt = "Esta chave foi salva em outra conta ou outro PC e não abre aqui."; }
      if (vs) {
        if (vs.status === "testing") { badgeCls = "cc-badge-muted"; badgeTxt = "Testando..."; }
        else if (vs.status === "valid") { badgeCls = "cc-badge-free"; badgeTxt = "Conectada"; detailTxt = vs.message || ""; }
        else if (vs.status === "rate_limited") { badgeCls = "cc-badge-by"; badgeTxt = "Limite 429"; detailTxt = vs.message || ""; }
        else if (vs.status === "invalid") { badgeCls = "cc-badge-err"; badgeTxt = "Inválida"; detailTxt = vs.message || ""; }
        else if (vs.status === "network_error") { badgeCls = "cc-badge-err"; badgeTxt = "Erro"; detailTxt = vs.message || ""; }
        else { detailTxt = vs.message || ""; }
      }
      html += '<div class="cc-key-row">' +
        '<div class="cc-key-head">' +
          '<div style="min-width:0">' +
            '<span class="cc-key-title">' + escapeHtml(labels[k]) + '</span> ' +
            '<span class="cc-key-scope">— ' + escapeHtml(scopes[k] || "") + '</span>' +
          '</div>' +
          '<span id="key-st-' + k + '" class="cc-badge ' + badgeCls + '">' + escapeHtml(badgeTxt) + '</span>' +
        '</div>' +
        '<div class="cc-key-controls">' +
          '<input type="password" class="ttm-input js-api-key" data-k="' + k + '" placeholder="' + (st[k] ? "•••••••• (manter atual)" : "Cole sua chave gratuita") + '" autocomplete="off" />' +
          '<button type="button" class="ttm-btn cc-btn-sm js-test-key" data-k="' + k + '">Testar</button>' +
        '</div>' +
        '<div id="key-msg-' + k + '" class="cc-key-status">' + escapeHtml(detailTxt) + '</div>' +
        (k === "gemini" ? geminiHelpHtml(!st[k]) : "") +
      '</div>';
    });
    $("cc-keys-grid").innerHTML = html;
    var keysAccBadge = $("cc-keys-acc-badge");
    if (keysAccBadge) {
      var savedCount = Object.keys(st).filter(function (k) { return st[k]; }).length;
      keysAccBadge.textContent = savedCount + " salva(s)";
      keysAccBadge.className = "cc-badge " + (savedCount > 0 ? "cc-badge-free" : "cc-badge-muted");
    }
    $("cfg-gemini-model").value = state.config.geminiModel || DEFAULT_GEMINI_MODEL;
    $("cfg-defender").checked = Boolean(state.config.defenderScanOnDownload);
    $("cfg-still-dur").value = String(state.config.defaultStillDurationSec || 5);
    $("cfg-add-marker").checked = Boolean(state.config.addLicenseMarker);
    $("sel-license-mode").value = state.config.licenseMode || "separated_all";
  }

  function prepareSavedKeys() {
    if (!STORE) return;
    STORE.prepareSecrets().then(function (res) {
      if (res.sealedNow || res.failed.length) renderKeysGrid();
      if (res.failed.length) setStatus("O Windows não abriu " + (res.failed.length === 1 ? "uma chave de API" : res.failed.length + " chaves de API") + ". Se o aviso continuar ao reabrir o painel, cole de novo em Segurança & Config.", "warn");
      else if (res.sealedNow) setStatus("Por segurança, suas chaves de API (" + res.sealedNow + ") agora ficam criptografadas pelo Windows. Você não precisa fazer nada.", "ok");
    }).catch(function (err) {
      writePanelError(err);
      setStatus("Suas chaves de API continuam funcionando, mas não deu para criptografar agora: " + err.message, "warn");
    });
  }

  function applyKeyBadge(k, vs) {
    state.keyVerifyStatus[k] = vs;
    var badge = $("key-st-" + k);
    var msgEl = $("key-msg-" + k);
    if (badge) {
      if (vs.status === "testing") { badge.className = "cc-badge cc-badge-muted"; badge.textContent = "Testando..."; }
      else if (vs.status === "valid") { badge.className = "cc-badge cc-badge-free"; badge.textContent = "Conectada"; }
      else if (vs.status === "rate_limited") { badge.className = "cc-badge cc-badge-by"; badge.textContent = "Limite 429"; }
      else if (vs.status === "missing") { badge.className = "cc-badge cc-badge-muted"; badge.textContent = "Não conf."; }
      else { badge.className = "cc-badge cc-badge-err"; badge.textContent = vs.status === "invalid" ? "Inválida" : "Erro"; }
    }
    if (msgEl) msgEl.textContent = vs.message || "";
  }

  function testSingleKey(keyName, inlineVal) {
    if (!STORE || !MEDIA_HUB || typeof MEDIA_HUB.verifyApiKey !== "function") return Promise.resolve();
    var sec = STORE.getSecrets();
    var value = String(inlineVal !== undefined && inlineVal !== "" ? inlineVal : (sec[keyName] || "")).trim();
    if (!value) {
      applyKeyBadge(keyName, { status: "missing", message: "Cole uma chave acima ou salve primeiro." });
      return Promise.resolve();
    }
    applyKeyBadge(keyName, { status: "testing", message: "Verificando conexão HTTPS..." });
    return MEDIA_HUB.verifyApiKey(keyName, value, { model: state.config.geminiModel || DEFAULT_GEMINI_MODEL }).then(function (res) {
      applyKeyBadge(keyName, res);
      return res;
    });
  }

  function testAllSavedKeys() {
    if (!STORE || !MEDIA_HUB) return Promise.resolve();
    var sec = STORE.getSecrets();
    var keys = Object.keys(sec).filter(function (k) { return sec[k]; });
    if (!keys.length) {
      setStatus("Nenhuma chave salva ainda para testar.", "warn");
      return Promise.resolve();
    }
    setStatus("Testando " + keys.length + " chave(s) salva(s)...", "");
    return Promise.all(keys.map(function (k) { return testSingleKey(k); })).then(function (results) {
      var okCount = results.filter(function (r) { return r && r.ok; }).length;
      setStatus("Teste de chaves concluído: " + okCount + "/" + keys.length + " conectada(s).", okCount === keys.length ? "ok" : "warn");
    });
  }

  function copyTextSafe(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (_e) {}
    document.body.removeChild(ta);
  }

  function openLicenseModal(item) {
    var lic = item.licenseInfo || sentiment.classifyLicense(item.license, item.sourceId);
    $("cc-lic-modal-title").textContent = item.title;
    $("cc-lic-modal-badge").innerHTML = '<span class="cc-badge ' + (lic.tier === "cc_by" ? "cc-badge-by" : "cc-badge-free") + '">' + escapeHtml(lic.label) + '</span>';
    $("cc-lic-modal-guide").textContent = lic.guidePtBr;
    $("cc-lic-modal-text").value = sentiment.formatAttribution(item);
    $("cc-lic-modal-source").textContent = item.sourceName;
    $("cc-lic-modal").classList.add("is-open");
  }

  /* -------------------- EVENT WIRING -------------------- */
  function syncLicenseSegUi() {
    var mode = state.config.licenseMode || "separated_all";
    $("sel-license-mode").value = mode;
    var btns = document.querySelectorAll(".js-lic-mode");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("is-active", btns[i].getAttribute("data-lic") === mode);
    }
  }

  $("btn-search").addEventListener("click", function () {
    if (state.liveSearchTimer) { clearTimeout(state.liveSearchTimer); state.liveSearchTimer = 0; }
    runSearch(undefined, undefined, { skipCache: true, scrollToResults: true });
  });
  $("inp-search").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      if (state.liveSearchTimer) { clearTimeout(state.liveSearchTimer); state.liveSearchTimer = 0; }
      runSearch(undefined, undefined, { skipCache: true, scrollToResults: true });
    }
  });
  $("inp-search").addEventListener("input", function (e) {
    if (state.suggestTimer) clearTimeout(state.suggestTimer);
    if (state.liveSearchTimer) clearTimeout(state.liveSearchTimer);
    var v = e.target.value;
    if ($("btn-clear-search")) $("btn-clear-search").style.display = v ? "inline-flex" : "none";
    var expCat = state.category === "my_imports" ? (state.localSubCategory || "ALL") : textCategory();
    renderExpansion(sentiment.expandSentimentQuery(v, expCat, null, { skipTypoCorrection: true }));
    state.suggestTimer = setTimeout(function () { renderSuggestionsBar($("inp-search").value); }, 70);

    var trimmedLen = v.trim().length;
    var isMyImp = (state.category === "my_imports");
    if (trimmedLen === 0) {
      state.liveSearchTimer = setTimeout(function () {
        runSearch(undefined, undefined, { fromTyping: true, stopPreview: false, scrollToResults: false });
      }, 120);
    } else if (isMyImp || trimmedLen >= 2) {
      state.liveSearchTimer = setTimeout(function () {
        runSearch(undefined, undefined, { fromTyping: true, stopPreview: false, scrollToResults: false });
      }, isMyImp ? 80 : 220);
    }
  });
  if ($("btn-clear-search")) {
    $("btn-clear-search").addEventListener("click", function () {
      $("inp-search").value = "";
      $("btn-clear-search").style.display = "none";
      renderSuggestionsBar("");
      runSearch("");
      $("inp-search").focus();
    });
  }
  if ($("btn-toggle-external")) {
    $("btn-toggle-external").addEventListener("click", function () {
      var btn = $("btn-toggle-external");
      var drw = $("cc-external-drawer");
      var open = drw.classList.toggle("is-open");
      btn.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  if ($("btn-import-local")) {
    $("btn-import-local").addEventListener("click", importLocalFileFromDisk);
  }
  if ($("btn-import-folder")) {
    $("btn-import-folder").addEventListener("click", importLocalFolderDialog);
  }
  $("btn-imports-back").addEventListener("click", function () {
    stopAllPreviews();
    state.category = "sound";
    renderCategories();
    runSearch();
    window.scrollTo(0, 0);
  });
  $("btn-imports-more").addEventListener("click", function () { toggleDrawer("btn-imports-more", "cc-imports-more"); });
  $("cc-status").addEventListener("click", function () { setStatus(""); });
  if ($("btn-imports-add-files")) $("btn-imports-add-files").addEventListener("click", addIndividualFilesToLibrary);
  if ($("btn-imports-rescan")) $("btn-imports-rescan").addEventListener("click", runAsyncRescanAllFolders);
  if ($("btn-imports-clear")) {
    $("btn-imports-clear").addEventListener("click", function () {
      if (!STORE) return;
      var btn = $("btn-imports-clear");
      // Apaga a análise de todos os arquivos: pede um segundo clique
      if (btn.getAttribute("data-sure") !== "1") {
        btn.setAttribute("data-sure", "1");
        btn.textContent = "Clique de novo: apaga a lista e as análises";
        setTimeout(function () { btn.removeAttribute("data-sure"); btn.textContent = "Esvaziar a lista"; }, 5000);
        return;
      }
      btn.removeAttribute("data-sure");
      btn.textContent = "Esvaziar a lista";
      if (state.activeMeasure) state.activeMeasure.abortRef.aborted = true;
      if (state.activeAiCatAbort) state.activeAiCatAbort.aborted = true;
      STORE.clearLocalLibrary();
      syncFolderWatch();
      state.source = "all";
      state.localSubCategory = "ALL";
      state.instantSearchCache = {};
      renderCategories();
      setStatus("Índice de Minhas Importações limpo (seus arquivos no PC NÃO foram apagados).", "ok");
      runSearch(undefined, undefined, { skipCache: true });
    });
  }
  if ($("btn-imports-index-path") && $("inp-imports-path")) {
    $("btn-imports-index-path").addEventListener("click", function () {
      var pVal = $("inp-imports-path").value.trim();
      if (!pVal) return setStatus("Cole o caminho de uma pasta local antes de indexar.", "warn");
      runAsyncFolderScan(pVal);
    });
    $("inp-imports-path").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        var pVal = $("inp-imports-path").value.trim();
        if (pVal) runAsyncFolderScan(pVal);
      }
    });
  }
  if ($("btn-scan-cancel")) {
    $("btn-scan-cancel").addEventListener("click", function () {
      if (state.activeScanAbort) state.activeScanAbort.aborted = true;
    });
  }
  if ($("btn-imports-measure")) {
    $("btn-imports-measure").addEventListener("click", function () {
      runMeasure(false).then(function () { if (state.category === "my_imports") runSearch(undefined, undefined, { skipCache: true, stopPreview: false }); });
    });
  }
  $("btn-work-stop").addEventListener("click", function () {
    if (state.activeMeasure) state.activeMeasure.abortRef.aborted = true;
    var ai = state.activeAiCatAbort;
    if (ai) {
      ai.aborted = true;
      if (typeof ai.abort === "function") { try { ai.abort(); } catch (_a) {} }
    }
    $("cc-work-text").textContent = "Parando...";
  });
  $("btn-imports-ai-auto").addEventListener("click", function () {
    if (this.getAttribute("data-only-hear") === "1") $("btn-imports-measure").click();
    else openAiCatConfirmModal("todo");
  });
  $("btn-imports-redo").addEventListener("click", function () {
    openAiCatConfirmModal(state.localSubCategory && state.localSubCategory !== "ALL" ? "cat:" + state.localSubCategory : "all");
  });
  $("btn-aic-cancel").addEventListener("click", function () { $("cc-ai-cat-confirm-modal").classList.remove("is-open"); });
  $("btn-aic-confirm").addEventListener("click", runConfirmedGeminiCategorization);
  $("sel-imports-ai-scope").addEventListener("change", function (ev) { state.aiScope = ev.target.value; renderScopeNote(); });
  $("btn-fix-redo").addEventListener("click", function () {
    if (state.previewItem) openAiCatConfirmModal("id:" + state.previewItem.id, state.previewItem);
  });
  if ($("btn-imports-mcp-run")) {
    $("btn-imports-mcp-run").addEventListener("click", function () {
      openLocalMcpModal(null);
    });
  }
  if ($("btn-imports-mcp-confirm-apply")) {
    $("btn-imports-mcp-confirm-apply").addEventListener("click", function () {
      if (!localLibMod || !STORE) return;
      var mst = localLibMod.getLocalMcpStatus(STORE);
      var r = localLibMod.applyLocalLibraryMcpResponse(STORE);
      if (r.ok) {
        state.mcpLastSeenResponseMtime = mst.responseMtimeMs || Date.now();
        state.mcpPendingRequestAtMs = 0;
        state.instantSearchCache = {};
        renderMyImportsPanel();
        setStatus("Análise MCP integrada em " + r.updatedCount + " item(ns)!", "ok");
        runSearch(undefined, undefined, { skipCache: true });
      } else {
        setStatus(r.error, "warn");
      }
    });
  }
  if ($("btn-imports-mcp-dismiss")) {
    $("btn-imports-mcp-dismiss").addEventListener("click", function () {
      if (localLibMod && STORE) {
        var mst = localLibMod.getLocalMcpStatus(STORE);
        state.mcpLastSeenResponseMtime = mst.responseMtimeMs || Date.now();
      }
      state.mcpPendingRequestAtMs = 0;
      if ($("cc-imports-mcp-ready")) $("cc-imports-mcp-ready").style.display = "none";
    });
  }
  if ($("btn-imports-mcp-apply")) {
    $("btn-imports-mcp-apply").addEventListener("click", function () {
      if (!localLibMod || !STORE) return;
      var mst = localLibMod.getLocalMcpStatus(STORE);
      var r = localLibMod.applyLocalLibraryMcpResponse(STORE);
      if (r.ok) {
        state.mcpLastSeenResponseMtime = mst.responseMtimeMs || Date.now();
        state.mcpPendingRequestAtMs = 0;
        state.instantSearchCache = {};
        renderMyImportsPanel();
        setStatus("Análise IA (MCP) aplicada em " + r.updatedCount + " item(ns)!", "ok");
        runSearch(undefined, undefined, { skipCache: true });
      } else {
        setStatus(r.error, "warn");
      }
    });
  }
  if ($("btn-imports-mcp-help-toggle") && $("cc-imports-mcp-help")) {
    $("btn-imports-mcp-help-toggle").addEventListener("click", function () {
      var btn = $("btn-imports-mcp-help-toggle");
      var box = $("cc-imports-mcp-help");
      var open = box.classList.toggle("is-open");
      btn.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  if ($("cc-imports-dropzone")) {
    var dz = $("cc-imports-dropzone");
    dz.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      dz.classList.add("is-dragover");
    });
    dz.addEventListener("dragleave", function () {
      dz.classList.remove("is-dragover");
    });
    dz.addEventListener("drop", function (ev) {
      ev.preventDefault();
      dz.classList.remove("is-dragover");
      if (!ev.dataTransfer || !ev.dataTransfer.files || !ev.dataTransfer.files.length || !fs || !localLibMod || !STORE) return;
      var looseFiles = [];
      var droppedFolder = "";
      for (var i = 0; i < ev.dataTransfer.files.length; i++) {
        var fp = ev.dataTransfer.files[i].path || "";
        if (!fp) continue;
        try {
          var st = fs.lstatSync(fp);
          if (st.isDirectory() && !st.isSymbolicLink() && !droppedFolder) droppedFolder = fp;
          else if (st.isFile() && !st.isSymbolicLink()) looseFiles.push(fp);
        } catch (_e) {}
      }
      if (looseFiles.length > 0) {
        var ir = localLibMod.indexLocalFilesList(looseFiles);
        if (ir.acceptedCount > 0) {
          STORE.upsertSingleLocalItems(ir.items);
          state.instantSearchCache = {};
          renderCategories();
          setStatus(ir.acceptedCount + " arquivo(s) adicionado(s) via arrastar e soltar!", "ok");
          runSearch(undefined, undefined, { skipCache: true });
        }
      }
      if (droppedFolder) {
        runAsyncFolderScan(droppedFolder);
      }
    });
  }
  if ($("btn-lf-cancel")) $("btn-lf-cancel").addEventListener("click", function () { $("cc-local-folder-modal").classList.remove("is-open"); state.pendingFolderScan = null; });
  if ($("btn-lf-cancel-top")) $("btn-lf-cancel-top").addEventListener("click", function () { $("cc-local-folder-modal").classList.remove("is-open"); state.pendingFolderScan = null; });
  if ($("btn-lf-sel-all")) {
    $("btn-lf-sel-all").addEventListener("click", function () {
      var chks = document.querySelectorAll(".js-lf-item-chk");
      for (var i = 0; i < chks.length; i++) chks[i].checked = true;
    });
  }
  if ($("btn-lf-sel-none")) {
    $("btn-lf-sel-none").addEventListener("click", function () {
      var chks = document.querySelectorAll(".js-lf-item-chk");
      for (var i = 0; i < chks.length; i++) chks[i].checked = false;
    });
  }
  if ($("btn-lf-confirm")) {
    $("btn-lf-confirm").addEventListener("click", function () {
      var scan = state.pendingFolderScan;
      if (!scan || !STORE) return;
      var groupCatMap = {};
      var gSelects = document.querySelectorAll(".js-lf-group-cat");
      var groupChosen = {};
      for (var g = 0; g < gSelects.length; g++) {
        groupCatMap[gSelects[g].getAttribute("data-group")] = gSelects[g].value;
        groupChosen[gSelects[g].getAttribute("data-group")] = gSelects[g].getAttribute("data-changed") === "1";
      }
      var unchecked = {};
      var chks = document.querySelectorAll(".js-lf-item-chk");
      for (var c = 0; c < chks.length; c++) {
        if (!chks[c].checked) unchecked[Number(chks[c].getAttribute("data-idx"))] = true;
      }
      var selectedItems = [];
      var uncheckedPaths = [];
      for (var i = 0; i < scan.items.length; i++) {
        if (unchecked[i]) { uncheckedPaths.push(scan.items[i].filePath); continue; }
        var it = Object.assign({}, scan.items[i]);
        if (groupCatMap[it.folderGroup]) {
          it.category = groupCatMap[it.folderGroup];
        }
        if (groupChosen[it.folderGroup]) it.categoryChosen = true;
        selectedItems.push(it);
      }
      STORE.upsertLocalFolderItems(scan.folderPath, selectedItems, scan.discardedCount, uncheckedPaths);
      syncFolderWatch();
      state.instantSearchCache = {};
      $("cc-local-folder-modal").classList.remove("is-open");
      state.pendingFolderScan = null;
      renderCategories();
      var wantMcp = $("chk-lf-mcp") && Boolean($("chk-lf-mcp").checked);
      setStatus(formatCount(selectedItems.length) + " arquivo(s) na lista" + (scan.discardedCount ? ". " + formatCount(scan.discardedCount) + " ficaram de fora pelo formato." : "."), "ok");
      if (wantMcp) {
        openAiCatConfirmModal("todo");
      }
      runSearch(undefined, undefined, { skipCache: true });
    });
  }
  if ($("btn-lmcp-close")) $("btn-lmcp-close").addEventListener("click", function () { $("cc-local-mcp-modal").classList.remove("is-open"); });
  if ($("btn-lmcp-copy")) {
    $("btn-lmcp-copy").addEventListener("click", function () {
      copyTextSafe($("cc-lmcp-prompt").value).then(function () { setStatus("Prompt MCP da biblioteca local copiado!", "ok"); });
    });
  }
  if ($("btn-lmcp-import")) {
    $("btn-lmcp-import").addEventListener("click", function () {
      if (!localLibMod || !STORE) return;
      var r = localLibMod.applyLocalLibraryMcpResponse(STORE);
      if (r.ok) {
        $("cc-lmcp-status").textContent = r.updatedCount + " atualizado(s)!";
        $("cc-lmcp-status").className = "cc-badge cc-badge-free";
        state.instantSearchCache = {};
        renderMyImportsPanel();
        setStatus("Análise IA aplicada em " + r.updatedCount + " item(ns) da sua Biblioteca PC!", "ok");
        runSearch(undefined, undefined, { skipCache: true });
      } else {
        $("cc-lmcp-status").textContent = "Pendente";
        $("cc-lmcp-status").className = "cc-badge cc-badge-by";
        setStatus(r.error, "warn");
      }
    });
  }
  if ($("cfg-auto-optimize")) {
    $("cfg-auto-optimize").addEventListener("change", function (e) {
      state.config.autoOptimizeStorage = Boolean(e.target.checked);
      if (STORE) STORE.saveConfig({ autoOptimizeStorage: state.config.autoOptimizeStorage });
      dispatchCepEvent(PLUGIN_ID + ".configUpdated", {});
    });
  }
  if ($("btn-optimize-now")) {
    $("btn-optimize-now").addEventListener("click", function () {
      if (!optMod || !STORE) return;
      stopAllPreviews();
      var ramBefore = getPreviewRamBytes();
      flushAllPreviewRam();
      var diskRes = optMod.runStorageOptimization(STORE, { tier: "all" });
      renderStorageOptimizerUi();
      setStatus("Otimizado! RAM liberada: " + formatKb(ramBefore) + " • Disco temporário: " + formatKb(diskRes.bytesFreed) + " (" + diskRes.filesRemoved + " arq., " + diskRes.entriesPruned + " cache, " + diskRes.rotatedLogs + " log).", "ok");
    });
  }
  $("cc-seq-pill").style.cursor = "pointer";
  $("cc-seq-pill").title = "Clique para reconectar ao Premiere Pro";
  $("cc-seq-pill").addEventListener("click", function () {
    hostLoadedChecked = false;
    pingHostWithRetry(0);
  });
  $("sel-license-mode").addEventListener("change", function () {
    stopAllPreviews();
    state.config.licenseMode = $("sel-license-mode").value;
    if (STORE) STORE.saveConfig({ licenseMode: state.config.licenseMode });
    if (state.lastSearchResult) {
      var all = state.lastSearchResult.freeNoAttr.concat(state.lastSearchResult.ccBy);
      var split = sentiment.separateByLicenseTier(all, state.config.licenseMode);
      renderSearchResult(Object.assign({}, state.lastSearchResult, split, { licenseMode: state.config.licenseMode }));
    }
  });
  function toggleDrawer(btnId, boxId) {
    var open = $(boxId).classList.toggle("is-open");
    $(btnId).setAttribute("aria-expanded", open ? "true" : "false");
  }
  $("btn-toggle-compass").addEventListener("click", function () { toggleDrawer("btn-toggle-compass", "cc-compass-wrap"); });
  $("btn-toggle-filters").addEventListener("click", function () { toggleDrawer("btn-toggle-filters", "cc-filters"); });

  var MOOD_POINTS = { alegre: [0.8, 0.5], engracada: [0.6, 0.3], epico: [0.2, 0.85], calmo: [0.4, -0.8], triste: [-0.7, -0.5], suspense: [-0.8, 0.35], acao: [-0.15, 0.95], sagrado: [0.35, -0.4] };

  function showCompass(name) {
    var c = state.compass;
    var tgt = $("cc-compass-target");
    tgt.style.display = c ? "block" : "none";
    if (c) tgt.setAttribute("transform", "translate(" + Math.round(c.x * 84) + "," + Math.round(-c.y * 60) + ")");
    $("cc-compass-label").textContent = c ? "Clima: " + name : "Clique no clima que você quer";
    $("cc-compass-btn-text").textContent = c ? "Bússola: " + name : "Bússola";
    $("btn-toggle-compass").classList.toggle("ttm-btn-active", Boolean(c));
    var chips = document.querySelectorAll(".js-mood-shortcut");
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle("is-active", Boolean(c) && chips[i].textContent === name);
  }

  // O que a pessoa digitou fica; só a palavra posta pela própria bússola é trocada
  function searchByCompass(fallbackQuery) {
    var typed = $("inp-search").value.trim();
    var own = !typed || typed === state.compassQuery;
    if (own && (state.localOnly || state.category === "my_imports")) fallbackQuery = "";
    if (own) state.compassQuery = fallbackQuery;
    runSearch(own ? fallbackQuery : undefined);
  }

  $("btn-reset-compass").addEventListener("click", function () {
    state.compass = null;
    if ($("inp-search").value === state.compassQuery) $("inp-search").value = "";
    state.compassQuery = "";
    showCompass("");
    runSearch();
  });
  function pointCompass(ev) {
    var r = $("cc-compass-svg").getBoundingClientRect();
    var x = Math.max(-1, Math.min(1, (((ev.clientX - r.left) / r.width) * 200 - 100) / 84));
    var y = Math.max(-1, Math.min(1, (75 - ((ev.clientY - r.top) / r.height) * 150) / 60));
    state.compass = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
    showCompass(sentiment.describeCompassZone(state.compass.x, state.compass.y).label);
  }
  var compassDrag = false;
  $("cc-compass-svg").addEventListener("pointerdown", function (ev) {
    compassDrag = true;
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (_c) {}
    pointCompass(ev);
  });
  $("cc-compass-svg").addEventListener("pointermove", function (ev) { if (compassDrag) pointCompass(ev); });
  $("cc-compass-svg").addEventListener("pointercancel", function () { compassDrag = false; });
  $("cc-compass-svg").addEventListener("pointerup", function () {
    if (!compassDrag) return;
    compassDrag = false;
    searchByCompass(sentiment.describeCompassZone(state.compass.x, state.compass.y).query);
  });
  $("btn-save-search").addEventListener("click", function () {
    if (!STORE) return;
    var r = STORE.saveMoodSearch($("inp-search").value, textCategory());
    if (r.ok) {
      state.favoritesCache = null;
      dispatchCepEvent(PLUGIN_ID + ".favoritesUpdated", {});
      setStatus("Busca salva nos Favoritos e sincronizada com o Augustinus!", "ok");
    } else setStatus(r.error, "warn");
  });
  $("cc-fix-panel").addEventListener("submit", function (e) { e.preventDefault(); saveFix(); });
  $("btn-fix-cancel").addEventListener("click", function () { $("cc-fix-panel").classList.remove("is-open"); });
  ["cc-audio-el", "cc-audio-el-b"].forEach(function (id) {
    $(id).addEventListener("timeupdate", function (e) {
      var a = e.target;
      if (a === getActiveAudioEl() && $("cc-wave-played") && a.duration > 0) $("cc-wave-played").setAttribute("width", String(240 * a.currentTime / a.duration));
    });
  });
  $("btn-audio-stop").addEventListener("click", stopAllPreviews);
  if ($("btn-audio-import")) $("btn-audio-import").addEventListener("click", importPreviewItem);
  if ($("btn-video-import")) $("btn-video-import").addEventListener("click", importPreviewItem);
  if ($("btn-live-show")) $("btn-live-show").addEventListener("click", showLiveNewItems);
  if ($("btn-live-dismiss")) $("btn-live-dismiss").addEventListener("click", dismissLiveAlert);
  $("btn-audio-toggle").addEventListener("click", function () {
    var audio = getActiveAudioEl();
    if (!audio || !audio.src) return;
    if (audio.paused) {
      audio.play().then(function () { setPlayPauseIcon(true); }).catch(function () {});
    } else {
      audio.pause();
      setPlayPauseIcon(false);
    }
  });
  $("btn-audio-mute").addEventListener("click", function () {
    state.config.previewMuted = !state.config.previewMuted;
    if (STORE) STORE.saveConfig({ previewMuted: state.config.previewMuted });
    syncPlayerVolumeUi();
  });
  $("rng-audio-vol").addEventListener("input", function (e) {
    var pct = parseNumericToken(e.target.value, 50);
    var vol = Math.max(0, Math.min(1, pct / 100));
    state.config.previewVolume = Math.round(vol * 100) / 100;
    if (vol > 0 && state.config.previewMuted) state.config.previewMuted = false;
    if (STORE) STORE.saveConfig({ previewVolume: state.config.previewVolume, previewMuted: state.config.previewMuted });
    syncPlayerVolumeUi();
  });
  $("rng-audio-seek").addEventListener("input", function (e) {
    state.previewSeeking = true;
    var audio = getActiveAudioEl();
    if (audio && isFinite(audio.duration) && audio.duration > 0) {
      var target = (parseNumericToken(e.target.value, 0) / 1000) * audio.duration;
      $("lbl-audio-cur").textContent = formatTimeSec(target);
    }
  });
  $("rng-audio-seek").addEventListener("change", function (e) {
    var audio = getActiveAudioEl();
    if (audio && isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = (parseNumericToken(e.target.value, 0) / 1000) * audio.duration;
    }
    state.previewSeeking = false;
  });

  function wireAudioDeckEvents(deckName) {
    var el = getAudioDeck(deckName);
    if (!el) return;
    el.addEventListener("loadedmetadata", function () {
      if (state.activeAudioDeck === deckName && isFinite(el.duration) && el.duration > 0) {
        $("lbl-audio-dur").textContent = formatTimeSec(el.duration);
      }
    });
    el.addEventListener("timeupdate", function () {
      if (state.activeAudioDeck !== deckName) return;
      if (!state.previewSeeking && isFinite(el.duration) && el.duration > 0) {
        $("lbl-audio-cur").textContent = formatTimeSec(el.currentTime);
        $("rng-audio-seek").value = String(Math.round((el.currentTime / el.duration) * 1000));
      }
    });
    el.addEventListener("ended", function () {
      if (state.activeAudioDeck !== deckName) return;
      setPlayPauseIcon(false);
      $("rng-audio-seek").value = "0";
      $("lbl-audio-cur").textContent = "00:00";
    });
    el.addEventListener("error", function () {
      if (state.activeAudioDeck !== deckName) return;
      setPlayPauseIcon(false);
      $("cc-audio-state").textContent = "Codec não suportado no preview CEP (você ainda pode Importar na timeline!).";
    });
  }
  wireAudioDeckEvents("a");
  wireAudioDeckEvents("b");

  if ($("btn-video-stop")) $("btn-video-stop").addEventListener("click", stopAllPreviews);
  if ($("btn-video-toggle")) {
    $("btn-video-toggle").addEventListener("click", function () {
      var v = $("cc-video-el");
      if (!v || !v.src) return;
      if (v.paused) { v.play().then(function () { setVideoPlayPauseIcon(true); }).catch(function () {}); }
      else { v.pause(); setVideoPlayPauseIcon(false); }
    });
  }
  if ($("btn-video-mute")) {
    $("btn-video-mute").addEventListener("click", function () {
      state.config.previewMuted = !state.config.previewMuted;
      if (STORE) STORE.saveConfig({ previewMuted: state.config.previewMuted });
      syncPlayerVolumeUi();
    });
  }
  if ($("rng-video-vol")) {
    $("rng-video-vol").addEventListener("input", function (e) {
      var pct = parseNumericToken(e.target.value, 50);
      var vol = Math.max(0, Math.min(1, pct / 100));
      state.config.previewVolume = Math.round(vol * 100) / 100;
      if (vol > 0 && state.config.previewMuted) state.config.previewMuted = false;
      if (STORE) STORE.saveConfig({ previewVolume: state.config.previewVolume, previewMuted: state.config.previewMuted });
      syncPlayerVolumeUi();
    });
  }
  if ($("rng-video-seek")) {
    $("rng-video-seek").addEventListener("input", function (e) {
      state.videoSeeking = true;
      var v = $("cc-video-el");
      if (v && isFinite(v.duration) && v.duration > 0) {
        var rawTarget = (parseNumericToken(e.target.value, 0) / 1000) * v.duration;
        if (state.videoPartial) {
          var safeMax = getVideoSafeSeekMax(v);
          if (rawTarget > safeMax) {
            rawTarget = safeMax;
            $("cc-video-state").textContent = "Carregando vídeo completo para avançar além de " + formatTimeSec(safeMax) + "...";
          }
        }
        $("lbl-video-cur").textContent = formatTimeSec(rawTarget);
      }
    });
    $("rng-video-seek").addEventListener("change", function (e) {
      var v = $("cc-video-el");
      if (v && isFinite(v.duration) && v.duration > 0) {
        var rawTarget = (parseNumericToken(e.target.value, 0) / 1000) * v.duration;
        if (state.videoPartial) {
          var safeMax = getVideoSafeSeekMax(v);
          if (rawTarget > safeMax) rawTarget = safeMax;
        }
        try { v.currentTime = rawTarget; } catch (_sk) {}
        state.videoLastValidTime = rawTarget;
      }
      state.videoSeeking = false;
    });
  }
  if ($("cc-video-el")) {
    $("cc-video-el").addEventListener("loadedmetadata", function (e) {
      if (isFinite(e.target.duration) && e.target.duration > 0) {
        $("lbl-video-dur").textContent = formatTimeSec(e.target.duration);
      }
    });
    $("cc-video-el").addEventListener("timeupdate", function (e) {
      var v = e.target;
      if (isFinite(v.currentTime) && v.currentTime > 0) state.videoLastValidTime = v.currentTime;
      if (!state.videoSeeking && isFinite(v.duration) && v.duration > 0) {
        $("lbl-video-cur").textContent = formatTimeSec(v.currentTime);
        $("rng-video-seek").value = String(Math.round((v.currentTime / v.duration) * 1000));
      }
    });
    $("cc-video-el").addEventListener("ended", function () {
      setVideoPlayPauseIcon(false);
      $("rng-video-seek").value = "0";
      $("lbl-video-cur").textContent = "00:00";
    });
    $("cc-video-el").addEventListener("error", function () {
      setVideoPlayPauseIcon(false);
      if (state.videoPartial) {
        $("cc-video-state").textContent = "Preview parcial interrompido — aguardando vídeo completo...";
      } else {
        $("cc-video-state").textContent = "Codec de vídeo não suportado no preview CEP (tente Importar na timeline!).";
      }
    });
  }

  $("btn-ai-analyze").addEventListener("click", runAiAnalysis);
  $("btn-ai-load-mcp").addEventListener("click", function () {
    if (!aiMod || !STORE) return;
    var r = aiMod.readMcpResponsePack(STORE);
    if (r.ok) { renderAiResult(r.result); setStatus("Resposta do premiere-super-mcp carregada!", "ok"); }
    else setStatus(r.error, "warn");
  });
  $("btn-copy-mcp-prompt").addEventListener("click", function () {
    copyTextSafe($("ai-mcp-prompt").value).then(function () { setStatus("Prompt MCP copiado!", "ok"); });
  });

  if ($("btn-pick-dl-dir")) $("btn-pick-dl-dir").addEventListener("click", pickDownloadFolder);
  if ($("btn-reset-dl-dir")) {
    $("btn-reset-dl-dir").addEventListener("click", function () {
      if (!STORE) return;
      var sr = STORE.saveConfig({ downloadDir: "" });
      if (sr.ok) {
        state.config = sr.value;
        renderDownloadDirUi();
        setStatus("Pasta padrão restaurada para o cache interno do Caecilia.", "ok");
      }
    });
  }
  if ($("btn-open-dl-dir")) {
    $("btn-open-dl-dir").addEventListener("click", function () {
      var target = getEffectiveDownloadDirUi();
      if (core && typeof core.validateCommonPath === "function" && !core.validateCommonPath(target).ok) {
        return setStatus("Caminho de pasta inválido.", "err");
      }
      if (fs && !fs.existsSync(target)) {
        try { fs.mkdirSync(target, { recursive: true }); } catch (_m) {}
      }
      // O Explorer executa arquivos: só recebe pasta de verdade
      var isDir = false;
      try { isDir = fs.statSync(target).isDirectory(); } catch (_d) {}
      if (!isDir) return setStatus("A pasta não foi encontrada: " + target, "err");
      try {
        if (cepRequire && process.platform === "win32") {
          var cp = cepRequire("child_process");
          cp.spawn(systemExe("explorer"), [target], { detached: true, windowsHide: false, stdio: "ignore" }).unref();
        }
      } catch (_e) {
        copyTextSafe(target);
        setStatus("Caminho copiado: " + target, "ok");
      }
    });
  }
  if ($("btn-fi-change-dir")) {
    $("btn-fi-change-dir").addEventListener("click", function () {
      pickDownloadFolder();
    });
  }
  if ($("btn-fi-cancel")) {
    $("btn-fi-cancel").addEventListener("click", function () {
      state.pendingImportItem = null;
      $("cc-first-import-modal").classList.remove("is-open");
    });
  }
  if ($("btn-fi-confirm")) {
    $("btn-fi-confirm").addEventListener("click", function () {
      if (STORE) {
        var sr = STORE.saveConfig({ firstImportNoticeAccepted: true });
        if (sr.ok) state.config = sr.value;
      } else {
        state.config.firstImportNoticeAccepted = true;
      }
      $("cc-first-import-modal").classList.remove("is-open");
      var pending = state.pendingImportItem;
      state.pendingImportItem = null;
      if (pending) executeVerifiedImport(pending);
    });
  }

  $("btn-copy-yt-credits").addEventListener("click", function () {
    if (!STORE) return;
    var compiled = sentiment.compileProjectCredits(STORE.getProjectCredits(state.projectKey));
    var txt = compiled.youtubeBlock || compiled.fullReport;
    copyTextSafe(txt).then(function () { setStatus("Bloco de créditos copiado para colar no YouTube!", "ok"); });
  });
  $("btn-export-credits").addEventListener("click", function () {
    if (!STORE || !fs || !path) return;
    var compiled = sentiment.compileProjectCredits(STORE.getProjectCredits(state.projectKey));
    var safeKey = sanitizeProjectKeyLocal(state.projectKey);
    var dirToUse = STORE.dataDir;
    if (core && typeof core.validateCommonPath === "function") {
      var dChk = core.validateCommonPath(STORE.dataDir);
      if (!dChk.ok) {
        setStatus("Pasta de saída inválida: " + dChk.error, "err");
        return;
      }
      dirToUse = dChk.path;
    }
    var outPath = path.join(dirToUse, "CREDITOS-LICENCAS-" + safeKey + ".txt");
    if (core && typeof core.validateOutputPath === "function") {
      var oChk = core.validateOutputPath(outPath, { allowedExtensions: [".txt"] });
      if (!oChk.ok) {
        setStatus("Caminho de exportação inválido: " + oChk.error, "err");
        return;
      }
      outPath = oChk.path;
    }
    fs.writeFileSync(outPath, compiled.fullReport, "utf8");
    setStatus("Exportado: " + outPath, "ok");
  });
  $("btn-clear-credits").addEventListener("click", function () {
    if (!STORE) return;
    STORE.clearProjectCredits(state.projectKey);
    renderCreditsAndFavorites();
  });

  $("btn-wd-scan").addEventListener("click", function () {
    if (!WATCHDOG) return;
    setStatus("Verificando todas as 17 fontes (TLS, redirects, MIME, JSON/SVG)...", "");
    WATCHDOG.probeAllProviders().then(function (res) {
      renderWatchdog();
      setStatus("Verificação concluída: " + res.summary.counts.healthy + " OK, " + res.summary.counts.quarantined + " em quarentena.", res.summary.counts.quarantined ? "err" : "ok");
    });
  });
  $("btn-clear-cache").addEventListener("click", function () {
    if (!STORE) return;
    STORE.clearMediaCache();
    setStatus("Quarentena e temporários limpos. Suas mídias baixadas foram mantidas.", "ok");
  });
  if ($("btn-test-all-keys")) {
    $("btn-test-all-keys").addEventListener("click", testAllSavedKeys);
  }
  $("btn-save-keys").addEventListener("click", function () {
    if (!STORE) return;
    var inputs = document.querySelectorAll(".js-api-key");
    var touched = [];
    for (var i = 0; i < inputs.length; i++) {
      var val = inputs[i].value.trim();
      var k = inputs[i].getAttribute("data-k");
      if (val) {
        var secretRes = STORE.saveSecret(k, val);
        if (secretRes && secretRes.ok === false) {
          setStatus("Chave não salva (" + k + "): " + (secretRes.error || "erro desconhecido"), "err");
          return;
        }
        touched.push(k);
      }
    }
    var gm = $("cfg-gemini-model").value.trim();
    if (gm) { var r = STORE.saveConfig({ geminiModel: gm }); if (r.ok) { state.config = r.value; $("cfg-gemini-model").value = state.config.geminiModel; } }
    state.instantSearchCache = {};
    state.instantSearchOrder = [];
    renderKeysGrid();
    setStatus("Chaves salvas! Testando conexão...", "");
    var toTest = touched.length ? touched : Object.keys(STORE.getSecrets());
    if (toTest.length) {
      Promise.all(toTest.map(function (k) { return testSingleKey(k); })).then(function (results) {
        var okCount = results.filter(function (x) { return x && x.ok; }).length;
        setStatus("Chaves salvas e testadas: " + okCount + "/" + toTest.length + " conectada(s).", okCount === toTest.length ? "ok" : "warn");
      });
    } else {
      setStatus("Nenhuma chave informada.", "warn");
    }
  });
  $("btn-save-config").addEventListener("click", function () {
    if (!STORE) return;
    var op = parseNumericToken($("cfg-engraving-op").value, 12);
    var syncHub = $("cfg-sync-hub") ? Boolean($("cfg-sync-hub").checked) : true;
    var themeId = $("cfg-theme-preset").value;
    var res = STORE.saveConfig({
      themePreset: themeId,
      syncGlobalHubTheme: syncHub,
      ornamentStyle: $("cfg-ornament-style").value,
      engravingOpacity: op,
      bgArtOpacity: op,
      screenArtExplore: $("cfg-art-explore").value,
      screenArtAi: $("cfg-art-ai").value,
      screenArtSecurity: $("cfg-art-security").value,
      defenderScanOnDownload: Boolean($("cfg-defender").checked),
      autoOptimizeStorage: $("cfg-auto-optimize") ? Boolean($("cfg-auto-optimize").checked) : true,
      defaultStillDurationSec: parseNumericToken($("cfg-still-dur").value, 5),
      addLicenseMarker: Boolean($("cfg-add-marker").checked)
    });
    if (res.ok) {
      state.config = res.value;
      if (syncHub) broadcastGlobalTheme(themeId);
      applyVisualTheme(themeId);
      dispatchCepEvent(PLUGIN_ID + ".configUpdated", {});
      setStatus(syncHub ? "Preferências salvas e tema sincronizado no HUB!" : "Preferências salvas!", "ok");
    } else setStatus(res.error, "err");
  });
  $("btn-apply-hub-theme").addEventListener("click", function () {
    if (!STORE) return;
    var themeId = $("cfg-theme-preset").value;
    state.config.themePreset = themeId;
    state.config.syncGlobalHubTheme = true;
    if ($("cfg-sync-hub")) $("cfg-sync-hub").checked = true;
    STORE.saveConfig({ themePreset: themeId, syncGlobalHubTheme: true, bgArtOpacity: parseNumericToken($("cfg-engraving-op").value, 12) });
    broadcastGlobalTheme(themeId);
    applyVisualTheme(themeId);
    setStatus("Tema aplicado em todo o ecossistema HUB (Augustinus, Aquinas e Caecilia)!", "ok");
  });
  if ($("cfg-sync-hub")) {
    $("cfg-sync-hub").addEventListener("change", function (e) {
      state.config.syncGlobalHubTheme = Boolean(e.target.checked);
      if (STORE) STORE.saveConfig({ syncGlobalHubTheme: state.config.syncGlobalHubTheme });
      if (state.config.syncGlobalHubTheme) applyVisualTheme();
    });
  }
  $("cfg-engraving-op").addEventListener("input", function (e) {
    var v = parseNumericToken(e.target.value, 0);
    state.config.engravingOpacity = v;
    state.config.bgArtOpacity = v;
    applyVisualTheme(state.config.themePreset);
  });
  $("cfg-theme-preset").addEventListener("change", function (e) {
    var chosen = e.target.value;
    state.config.themePreset = chosen;
    if (STORE) STORE.saveConfig({ themePreset: chosen });
    if (state.config.syncGlobalHubTheme !== false) broadcastGlobalTheme(chosen);
    applyVisualTheme(chosen);
    setStatus(state.config.syncGlobalHubTheme !== false ? "Tema '" + chosen + "' aplicado em todo o HUB!" : "Tema '" + chosen + "' aplicado no Caecilia.", "ok");
  });
  $("cfg-ornament-style").addEventListener("change", function (e) {
    state.config.ornamentStyle = e.target.value;
    applyVisualTheme(state.config.themePreset);
  });
  ["cfg-art-explore", "cfg-art-ai", "cfg-art-security"].forEach(function (id) {
    $(id).addEventListener("change", function () {
      state.config.screenArtExplore = $("cfg-art-explore").value;
      state.config.screenArtAi = $("cfg-art-ai").value;
      state.config.screenArtSecurity = $("cfg-art-security").value;
      applyVisualTheme(state.config.themePreset);
    });
  });
  $("btn-lic-close").addEventListener("click", function () { $("cc-lic-modal").classList.remove("is-open"); });
  $("btn-lic-copy").addEventListener("click", function () {
    copyTextSafe($("cc-lic-modal-text").value).then(function () { setStatus("Crédito copiado!", "ok"); });
  });

  document.addEventListener("click", function (ev) {
    var accHead = ev.target.closest(".cc-acc-head");
    if (accHead) {
      var card = accHead.closest(".cc-acc-card");
      if (card) card.classList.toggle("is-open");
      return;
    }

    var extBtn = ev.target.closest(".js-open-ext");
    if (extBtn) {
      openOfficialExternalUrl(extBtn.getAttribute("data-ext"));
      return;
    }

    if (ev.target.closest(".js-open-keys")) { openKeysSettings(); return; }

    var tabBtn = ev.target.closest(".cc-tab");
    if (tabBtn) { switchTab(tabBtn.getAttribute("data-tab")); return; }

    var testKeyBtn = ev.target.closest(".js-test-key");
    if (testKeyBtn) {
      var tk = testKeyBtn.getAttribute("data-k");
      var inpEl = document.querySelector('.js-api-key[data-k="' + tk + '"]');
      testSingleKey(tk, inpEl ? inpEl.value.trim() : "");
      return;
    }

    var catBtn = ev.target.closest(".js-cat");
    if (catBtn) {
      stopAllPreviews();
      state.category = catBtn.getAttribute("data-cat");
      if (state.category === "my_imports") state.localSubCategory = "ALL";
      renderCategories();
      renderSuggestionsBar($("inp-search").value);
      runSearch(undefined, undefined, { scrollToResults: true });
      return;
    }

    var subCatBtn = ev.target.closest(".js-imp-subcat");
    if (subCatBtn) {
      stopAllPreviews();
      state.localSubCategory = subCatBtn.getAttribute("data-subcat") || "ALL";
      renderMyImportsPanel();
      runSearch(undefined, undefined, { skipCache: true });
      return;
    }

    var remLocalBtn = ev.target.closest(".js-remove-local-item");
    if (remLocalBtn && STORE) {
      var remId = remLocalBtn.getAttribute("data-id");
      var remRes = STORE.removeLocalItem(remId);
      if (remRes.ok) {
        stopAllPreviews();
        state.instantSearchCache = {};
        renderCategories();
        setStatus("Arquivo removido apenas do Caecilia (arquivo no PC permanece intacto).", "ok");
        runSearch(undefined, undefined, { skipCache: true });
      }
      return;
    }

    var remFolderBtn = ev.target.closest(".js-remove-local-folder");
    if (remFolderBtn && STORE) {
      var fpRem = remFolderBtn.getAttribute("data-folder");
      STORE.removeLocalFolder(fpRem);
      syncFolderWatch();
      state.instantSearchCache = {};
      renderCategories();
      setStatus("Pasta removida apenas do índice do plugin (arquivos originais intactos).", "ok");
      runSearch(undefined, undefined, { skipCache: true });
      return;
    }

    var rescanFolderBtn = ev.target.closest(".js-rescan-local-folder");
    if (rescanFolderBtn) {
      var fpRescan = rescanFolderBtn.getAttribute("data-folder");
      if (fpRescan) runAsyncFolderScan(fpRescan);
      return;
    }

    var licModeBtn = ev.target.closest(".js-lic-mode");
    if (licModeBtn) {
      stopAllPreviews();
      state.config.licenseMode = licModeBtn.getAttribute("data-lic");
      syncLicenseSegUi();
      if (STORE) STORE.saveConfig({ licenseMode: state.config.licenseMode });
      if (state.lastSearchResult) {
        var allL = state.lastSearchResult.freeNoAttr.concat(state.lastSearchResult.ccBy);
        var splitL = sentiment.separateByLicenseTier(allL, state.config.licenseMode);
        renderSearchResult(Object.assign({}, state.lastSearchResult, splitL, { licenseMode: state.config.licenseMode }), { animate: true });
      }
      return;
    }

    var scopeBtn = ev.target.closest(".js-ai-scope");
    if (scopeBtn) {
      var scv = scopeBtn.getAttribute("data-scope");
      $("ai-scope").value = scv;
      var allS = document.querySelectorAll(".js-ai-scope");
      for (var si = 0; si < allS.length; si++) allS[si].classList.toggle("is-active", allS[si] === scopeBtn);
      return;
    }

    var archSrcBtn = ev.target.closest(".js-arch-src");
    if (archSrcBtn) {
      stopAllPreviews();
      state.archiveSource = archSrcBtn.getAttribute("data-src");
      var allA = document.querySelectorAll(".js-arch-src");
      for (var ai = 0; ai < allA.length; ai++) allA[ai].classList.toggle("is-active", allA[ai] === archSrcBtn);
      runSearch();
      return;
    }

    var credFilterBtn = ev.target.closest(".js-cred-filter");
    if (credFilterBtn) {
      state.creditsFilter = credFilterBtn.getAttribute("data-cf");
      var allC = document.querySelectorAll(".js-cred-filter");
      for (var ci = 0; ci < allC.length; ci++) allC[ci].classList.toggle("is-active", allC[ci] === credFilterBtn);
      renderCreditsAndFavorites();
      return;
    }

    var expBtn = ev.target.closest(".js-exp-term");
    if (expBtn) { $("inp-search").value = expBtn.getAttribute("data-term"); runSearch(undefined, undefined, { scrollToResults: true }); return; }

    var sugBtn = ev.target.closest(".js-apply-sug");
    if (sugBtn) {
      var sq = sugBtn.getAttribute("data-q");
      var sc = sugBtn.getAttribute("data-cat") || state.category;
      $("inp-search").value = sq;
      state.category = sc;
      renderCategories();
      renderSuggestionsBar(sq);
      runSearch(sq, sc, { scrollToResults: true });
      return;
    }

    var moodBtn = ev.target.closest(".js-mood-shortcut");
    if (moodBtn) {
      var mq = moodBtn.getAttribute("data-q");
      state.compass = { x: MOOD_POINTS[mq][0], y: MOOD_POINTS[mq][1] };
      showCompass(moodBtn.textContent);
      searchByCompass(mq);
      return;
    }

    var kindBtn = ev.target.closest(".js-kind");
    if (kindBtn) {
      var kd = KINDS.filter(function (k) { return k.id === kindBtn.getAttribute("data-kind"); })[0];
      stopAllPreviews();
      state.category = state.lastCatByKind[kd.id] || kd.cats[0];
      renderCategories();
      renderSuggestionsBar($("inp-search").value);
      runSearch();
      return;
    }

    var srcBtn = ev.target.closest(".js-src");
    if (srcBtn) {
      state.source = srcBtn.getAttribute("data-src");
      if (state.category === "my_imports") state.category = "sound";
      renderCategories();
      runSearch();
      return;
    }

    if (ev.target.closest(".js-dock-fav")) { toggleDockFavorite(); return; }
    if (ev.target.closest(".js-dock-fix")) { openFixPanel(); return; }
    if (ev.target.closest(".js-dock-import")) { importPreviewItem(); return; }
    if (ev.target.closest(".js-dock-close")) { stopAllPreviews(); return; }

    var openImg = ev.target.closest(".js-open-image");
    if (openImg && !ev.target.closest(".js-thumb-retry")) {
      var oi = state.lastItemsByKey[openImg.getAttribute("data-key")];
      var shown = openImg.querySelector("img");
      if (oi && shown && state.tab === "explore") openImagePreview(oi, shown.src);
      return;
    }

    var aiModeBtn = ev.target.closest("[data-aimode]");
    if (aiModeBtn) {
      state.aiMode = aiModeBtn.getAttribute("data-aimode");
      if (STORE) STORE.saveConfig({ aiMode: state.aiMode });
      syncAiModeUi();
      return;
    }

    var aiSearchBtn = ev.target.closest(".js-ai-search");
    if (aiSearchBtn) {
      switchTab("explore");
      runSearch(aiSearchBtn.getAttribute("data-q"), aiSearchBtn.getAttribute("data-cat"));
      return;
    }

    var eraBtn = ev.target.closest(".js-era-chip");
    if (eraBtn) {
      stopAllPreviews();
      var allE = document.querySelectorAll(".js-era-chip");
      for (var i = 0; i < allE.length; i++) allE[i].classList.remove("is-active");
      eraBtn.classList.add("is-active");
      runSearch(eraBtn.getAttribute("data-era"), "historical");
      return;
    }

    var impBtn = ev.target.closest(".js-import");
    if (impBtn) {
      var it = state.lastItemsByKey[impBtn.getAttribute("data-key")];
      if (it) importAsset(it);
      return;
    }

    var licBtn = ev.target.closest(".js-lic-info");
    if (licBtn) {
      var li = state.lastItemsByKey[licBtn.getAttribute("data-key")];
      if (li) openLicenseModal(li);
      return;
    }

    var favBtn = ev.target.closest(".js-fav");
    if (favBtn && STORE) {
      var fi = state.lastItemsByKey[favBtn.getAttribute("data-key")];
      if (fi) {
        var r = STORE.toggleFavoriteItem(fi);
        if (r.ok) {
          state.favoritesCache = null;
          favBtn.textContent = r.added ? "Salvo" : "Fav";
          dispatchCepEvent(PLUGIN_ID + ".favoritesUpdated", {});
        }
      }
      return;
    }

    var playBtn = ev.target.closest(".js-play");
    if (playBtn) {
      var pi = state.lastItemsByKey[playBtn.getAttribute("data-key")];
      if (pi && state.previewItem && itemKey(state.previewItem) === itemKey(pi) && getActiveAudioEl().src) {
        $("btn-audio-toggle").click();
      } else if (pi && pi.previewUrl) {
        playVerifiedPreview(pi);
      }
      return;
    }

    var playVidBtn = ev.target.closest(".js-play-video");
    if (playVidBtn) {
      var vi = state.lastItemsByKey[playVidBtn.getAttribute("data-key")];
      if (vi && (vi.videoPreviewUrl || vi.downloadUrl)) {
        playVerifiedVideoPreview(vi);
      }
      return;
    }

    var thumbRetryBtn = ev.target.closest(".js-thumb-retry");
    if (thumbRetryBtn) {
      var wrap = thumbRetryBtn.closest(".cc-thumb");
      var imgEl = wrap && wrap.querySelector("img.js-cc-thumb");
      var rUrl = thumbRetryBtn.getAttribute("data-url");
      var rSrc = thumbRetryBtn.getAttribute("data-src");
      if (imgEl && rUrl && rSrc) {
        var fbEl = wrap.querySelector(".cc-thumb-fallback");
        if (fbEl && fbEl.parentNode) fbEl.parentNode.removeChild(fbEl);
        imgEl.style.display = "";
        state.thumbRetryQueue.push({ img: imgEl, url: rUrl, sourceId: rSrc });
        pumpThumbRetryQueue();
      }
      return;
    }

    var runSaved = ev.target.closest(".js-run-saved-search");
    if (runSaved) {
      switchTab("explore");
      runSearch(runSaved.getAttribute("data-q"), runSaved.getAttribute("data-cat"));
      return;
    }

    var delSaved = ev.target.closest(".js-del-search");
    if (delSaved && STORE) {
      STORE.removeMoodSearch(delSaved.getAttribute("data-id"));
      state.favoritesCache = null;
      renderCreditsAndFavorites();
      dispatchCepEvent(PLUGIN_ID + ".favoritesUpdated", {});
      return;
    }

    var relQ = ev.target.closest(".js-release-q");
    if (relQ && WATCHDOG) {
      var pid = relQ.getAttribute("data-pid");
      WATCHDOG.releaseQuarantine(pid).then(function (rr) {
        renderWatchdog();
        setStatus(rr.ok ? ("Fonte " + pid + " revalidada e liberada!") : ("Ainda bloqueada: " + rr.reason), rr.ok ? "ok" : "err");
      });
    }
  });

  var PING_DELAYS = [0, 600, 1600, 3200];
  function pingHostWithRetry(attempt) {
    var idx = Number(attempt) || 0;
    evalHost("ping").then(function (res) {
      if (res && res.ok && res.data) {
        state.lastHostPingMs = Date.now();
        state.projectName = res.data.projectName || "";
        if (state.projectName) {
          state.projectKey = sanitizeProjectKeyLocal(state.projectName);
        }
        $("cc-seq-pill").textContent = res.data.hasSequence ? (res.data.sequenceName || "Seq Ativa") : "Sem sequência";
        $("cc-seq-pill").className = "cc-badge " + (res.data.hasSequence ? "cc-badge-free" : "cc-badge-muted");
      } else if (idx + 1 < PING_DELAYS.length) {
        $("cc-seq-pill").textContent = "Conectando...";
        setTimeout(function () { pingHostWithRetry(idx + 1); }, PING_DELAYS[idx + 1]);
      } else {
        $("cc-seq-pill").textContent = "Offline";
        $("cc-seq-pill").className = "cc-badge cc-badge-muted";
        if (state.lastHostError) {
          $("cc-seq-pill").title = "Falha host: " + state.lastHostError + " (clique para tentar novamente)";
        }
      }
    });
  }

  function boot() {
    state.aiMode = state.config.aiMode || "local";
    applyVisualTheme();
    syncLicenseSegUi();
    renderCategories();
    renderSuggestionsBar("");
    syncPlayerVolumeUi();
    syncAiModeUi();
    renderKeysGrid();
    prepareSavedKeys();
    renderWatchdog();
    renderDownloadDirUi();
    renderStorageOptimizerUi();
    // Auto-load broad initial examples without delaying first paint
    setTimeout(function () { runSearch(); }, 80);
    // Defer initial ExtendScript ping so first paint of the CEP 12 panel is immediate
    setTimeout(function () { pingHostWithRetry(0); }, 120);
    // Pre-warm Incompetech 1,443-track catalog in memory for instant Música switches
    if (MEDIA_HUB && typeof MEDIA_HUB.prewarmIncompetech === "function") {
      setTimeout(function () { MEDIA_HUB.prewarmIncompetech(); }, 600);
    }
    // Depois da primeira tela: procura arquivos que entraram com o painel fechado e passa a vigiar
    setTimeout(startFolderWatch, 1500);
    // Recurring short-term RAM sweep every 60s
    setInterval(function () { sweepShortTermRam(false); }, 60 * 1000);
    window.addEventListener("blur", function () { sweepShortTermRam(false); });

    // Ensure CEF viewport repaints cleanly when opened from Augustinus overlay
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(function () {
        try { window.dispatchEvent(new Event("resize")); } catch (_e) {}
      });
    }
    window.addEventListener("focus", function () {
      state.hubConfigCache = null;
      if (state.config.syncGlobalHubTheme !== false) applyVisualTheme();
      if (state.tab === "explore" && state.category === "my_imports") {
        refreshMcpStatusOnly();
      }
      if (Date.now() - state.lastHostPingMs >= 5000) {
        pingHostWithRetry(PING_DELAYS.length - 1);
      }
    });
    window.addEventListener("beforeunload", function () {
      if (FOLDER_WATCH) FOLDER_WATCH.stop();
      if (state.activeMeasure) state.activeMeasure.abortRef.aborted = true;
      if (state.mcpWatchTimer) { clearInterval(state.mcpWatchTimer); state.mcpWatchTimer = 0; }
      if (state.activeFolderPickerChild && state.activeFolderPickerChild.pid && cepRequire && typeof process !== "undefined" && process.platform === "win32") {
        try {
          var cpClean = cepRequire("child_process");
          cpClean.spawnSync(systemExe("taskkill"), ["/PID", String(state.activeFolderPickerChild.pid), "/T", "/F"], { windowsHide: true });
        } catch (_tk) {}
      }
    });

    if (typeof window !== "undefined" && window.__adobe_cep__) {
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".watchdogUpdated", function () { renderWatchdog(); });
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".storageOptimized", function () { renderStorageOptimizerUi(); });
      window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.themeChanged", function (ev) {
        if (state.config.syncGlobalHubTheme === false) return;
        state.hubConfigCache = null;
        try {
          var d = typeof ev.data === "string" ? JSON.parse(ev.data) : (ev.data || {});
          applyVisualTheme(d.activeTheme, d);
        } catch (_t) {
          applyVisualTheme();
        }
      });
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".panelAction", function (ev) {
        try {
          var d = typeof ev.data === "string" ? JSON.parse(ev.data) : (ev.data || {});
          if (d.action === "focus-search") { switchTab("explore"); $("inp-search").focus(); }
          else if (d.action === "ai-playhead") { switchTab("ai"); $("ai-scope").value = "playhead"; runAiAnalysis(); }
          else if (d.action === "copy-credits") { switchTab("credits"); $("btn-copy-yt-credits").click(); }
          else if (d.action === "run-watchdog") { switchTab("security"); }
          else if (d.action === "run-search" && d.query) { switchTab("explore"); runSearch(d.query, d.category || "ALL"); }
        } catch (_e) {}
      });
    }
  }

  boot();
})();
