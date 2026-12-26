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
      .replace(/"/g, "&quot;");
  }

  function $(id) { return document.getElementById(id); }

  function setStatus(msg, kind) {
    var el = $("cc-status");
    if (!el) return;
    el.textContent = String(msg || "");
    el.className = "cc-status" + (kind ? " is-" + kind : "");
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
    category: "ALL",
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
      geminiModel: "gemini-2.5-flash",
      geminiOptIn: false,
      defenderScanOnDownload: true,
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
    return String(p || "").replace(/\\/g, "/").replace(/"/g, "\\\"");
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
            .replace(/\n/g, "\\n");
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
    if (tabId === "security") { renderWatchdog(); renderDownloadDirUi(); }
  }

  /* -------------------- CATEGORIES & SEARCH -------------------- */
  function syncHistSubbar() {
    var box = $("cc-hist-subbar");
    if (!box) return;
    box.style.display = (state.category === "historical" || state.category === "maps") ? "flex" : "none";
  }

  function renderCategories() {
    var html = "";
    var cats = sentiment.MEDIA_CATEGORIES;
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      html += '<button type="button" class="cc-chip js-cat ' + (state.category === c.id ? "is-active" : "") + '" data-cat="' + escapeHtml(c.id) + '">' + escapeHtml(c.label) + '</button>';
    }
    $("cc-cat-strip").innerHTML = html;
    syncHistSubbar();
  }

  function renderSuggestionsBar(rawQuery) {
    var box = $("cc-suggest-bar");
    if (!box) return;
    var info = sentiment.suggestAsYouType(rawQuery, state.category);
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
      html += '<button type="button" class="cc-chip js-apply-sug" data-q="' + escapeHtml(s.query) + '" data-cat="' + escapeHtml(s.cat || state.category) + '" title="' + escapeHtml(s.reason || "") + '">' + escapeHtml(s.label) + '</button>';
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

  function stopAllPreviews() {
    state.previewToken++;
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

  function rememberAudioCache(url, entry) {
    var keys = Object.keys(state.previewCache);
    if (!state.previewCache[url] && keys.length >= 10) {
      delete state.previewCache[keys[0]];
    }
    state.previewCache[url] = entry;
  }

  function rememberVideoCache(url, entry) {
    var keys = Object.keys(state.videoPreviewCache);
    if (!state.videoPreviewCache[url] && keys.length >= 4) {
      delete state.videoPreviewCache[keys[0]];
    }
    state.videoPreviewCache[url] = entry;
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
    var loadPromise = cached
      ? Promise.resolve(cached)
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
        });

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
    var loadPromise = cached
      ? Promise.resolve(cached)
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
        });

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
    while (state.thumbBlobOrder.length > 40) {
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

  function itemKey(it) { return it.sourceId + ":" + it.id; }

  function renderAssetCards(items, targetEl) {
    if (!items || !items.length) {
      targetEl.innerHTML = '<div class="cc-empty" style="grid-column:1/-1">Nenhum item nesta faixa de licença para essa busca.</div>';
      return;
    }
    var fav = getFavoritesCached(false);
    var favMap = {};
    for (var f = 0; f < fav.items.length; f++) {
      if (fav.items[f]) favMap[fav.items[f].sourceId + ":" + fav.items[f].id] = true;
    }

    var html = "";
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var key = itemKey(it);
      state.lastItemsByKey[key] = it;
      var lic = it.licenseInfo || sentiment.classifyLicense(it.license, it.sourceId);
      var licClass = lic.tier === "cc_by" ? "cc-badge-by" : "cc-badge-free";
      var isFav = Boolean(favMap[key]);
      var meta = [it.sourceName];
      if (it.durationSec > 0) meta.push(it.durationSec + "s");
      if (it.era) meta.push(it.era);
      if (it.width && it.height) meta.push(it.width + "×" + it.height);

      var thumbClass = "cc-thumb" + (it.category === "icon" || it.category === "logo" ? " is-icon is-checker" : "");
      var thumbHtml;
      if (it.mediaKind === "audio") {
        var bars = "";
        var seed = 0;
        for (var ss = 0; ss < key.length; ss++) seed += key.charCodeAt(ss) * (ss + 3);
        for (var bi = 0; bi < 32; bi++) {
          var v = Math.abs(Math.sin((bi + seed) * 0.45) * 0.72 + Math.cos(bi * 0.8 + seed) * 0.28);
          var bh = Math.max(6, Math.round(v * 44));
          var by = Math.round((56 - bh) / 2);
          bars += '<rect x="' + (bi * 6 + 2) + '" y="' + by + '" width="3.5" height="' + bh + '" rx="1" fill="currentColor" opacity="0.34"/>';
        }
        thumbHtml = '<svg viewBox="0 0 196 56" style="position:absolute;inset:0;width:100%;height:100%;color:var(--ttm-accent);pointer-events:none">' + bars + '</svg>' +
          '<button type="button" class="ttm-btn ttm-btn-primary cc-btn-sm js-play" style="position:relative;z-index:2" data-key="' + escapeHtml(key) + '">Ouvir Preview</button>';
      } else if (it.mediaKind === "video") {
        var poster = it.thumbUrl || (it.previewUrl && !/\.(mp4|webm|ogv|mov|avi)(\?|$)/i.test(it.previewUrl) ? it.previewUrl : "");
        var posterHtml = poster
          ? '<img class="js-cc-thumb" src="' + escapeHtml(poster) + '" data-orig-url="' + escapeHtml(poster) + '" data-source-id="' + escapeHtml(it.sourceId) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
          : '<span class="cc-badge cc-badge-muted">Vídeo</span>';
        var pvBtn = (it.videoPreviewUrl || it.downloadUrl)
          ? '<button type="button" class="ttm-btn ttm-btn-primary cc-btn-sm cc-thumb-overlay-btn js-play-video" data-key="' + escapeHtml(key) + '">Ver Preview</button>'
          : '';
        thumbHtml = posterHtml + pvBtn;
      } else {
        thumbHtml = (it.previewUrl
          ? '<img class="js-cc-thumb" src="' + escapeHtml(it.previewUrl) + '" data-orig-url="' + escapeHtml(it.previewUrl) + '" data-source-id="' + escapeHtml(it.sourceId) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
          : '<span class="cc-badge cc-badge-muted">' + escapeHtml(it.category) + '</span>');
      }

      html += '<article class="cc-asset">' +
        '<div class="cc-row" style="align-items:flex-start">' +
          '<div style="min-width:0;flex:1">' +
            '<h3 class="cc-asset-title">' + escapeHtml(it.title) + '</h3>' +
            '<div class="cc-asset-meta">' + escapeHtml(meta.join(" • ")) + '</div>' +
          '</div>' +
          '<span class="cc-badge ' + licClass + '">' + escapeHtml(lic.code) + '</span>' +
        '</div>' +
        '<div class="' + thumbClass + '">' + thumbHtml + '</div>' +
        '<div class="cc-row" style="gap:4px">' +
          '<div class="cc-row-tight">' +
            '<button type="button" class="ttm-btn cc-btn-sm js-lic-info" data-key="' + escapeHtml(key) + '">Licença</button>' +
            '<button type="button" class="ttm-btn cc-btn-sm js-fav" data-key="' + escapeHtml(key) + '">' + (isFav ? "Salvo" : "Fav") + '</button>' +
          '</div>' +
          '<button type="button" class="ttm-btn ttm-btn-primary cc-btn-sm js-import" data-key="' + escapeHtml(key) + '">Importar</button>' +
        '</div>' +
      '</article>';
    }
    targetEl.innerHTML = html;
    attachThumbAutoReload(targetEl);
  }

  function triggerResultsSlideIn() {
    var stage = $("cc-results-stage");
    if (!stage) return;
    stage.classList.remove("is-entering");
    void stage.offsetWidth;
    stage.classList.add("is-entering");
  }

  function formatSourceBreakdown(sourceCounts) {
    if (!sourceCounts || typeof sourceCounts !== "object") return "";
    var keys = Object.keys(sourceCounts).filter(function (k) { return sourceCounts[k] > 0; });
    if (!keys.length) return "";
    keys.sort(function (a, b) { return sourceCounts[b] - sourceCounts[a]; });
    return keys.slice(0, 4).map(function (k) { return k + ": " + sourceCounts[k]; }).join(" · ");
  }

  function renderSearchResult(res, renderOpts) {
    var rOpts = renderOpts || {};
    state.lastSearchResult = res;
    renderExpansion(res.expanded);
    var mode = res.licenseMode || state.config.licenseMode;
    $("cc-free-section").style.display = mode === "cc_by_only" ? "none" : "flex";
    $("cc-by-section").style.display = mode === "strict_free" ? "none" : "flex";
    $("cc-free-count").textContent = String(res.freeNoAttr.length);
    $("cc-by-count").textContent = String(res.ccBy.length);
    $("cc-results-meta").textContent = res.totalVisible + " itens" + (res.blockedCount ? " • " + res.blockedCount + " bloqueados" : "");

    renderAssetCards(res.freeNoAttr, $("cc-free-grid"));
    renderAssetCards(res.ccBy, $("cc-by-grid"));

    if (rOpts.animate) triggerResultsSlideIn();

    var breakdown = formatSourceBreakdown(res.sourceCounts);
    var suffix = breakdown ? (" (" + breakdown + ")") : "";
    if (rOpts.isPartial) {
      setStatus(res.totalVisible + " itens" + suffix + " • carregando mais fontes...", "");
    } else if (res.quarantinedSkipped && res.quarantinedSkipped.length) {
      setStatus("Busca concluída" + suffix + ". Quarentena ignorada: " + res.quarantinedSkipped.join(", "), "warn");
    } else if (res.providerErrors && res.providerErrors.length) {
      setStatus(res.totalVisible + " itens" + suffix + " • " + res.providerErrors.length + " fonte(s) com limite/offline.", "warn");
    } else {
      setStatus(res.freeNoAttr.length + " sem crédito + " + res.ccBy.length + " CC BY" + suffix, "ok");
    }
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
    var rawQ = overrideQuery !== undefined ? String(overrideQuery) : $("inp-search").value;
    if (overrideQuery !== undefined) {
      $("inp-search").value = rawQ;
      if ($("btn-clear-search")) $("btn-clear-search").style.display = rawQ ? "inline-flex" : "none";
    }
    var usedDefault = false;
    var effectiveQ = rawQ.trim();
    if (!effectiveQ) {
      effectiveQ = (sentiment.DEFAULT_CATEGORY_QUERIES && sentiment.DEFAULT_CATEGORY_QUERIES[cat]) || "cinematic";
      usedDefault = true;
    }
    var licMode = $("sel-license-mode").value;
    var provFilter = opts.providerIds || ((cat === "historical" || cat === "maps") && state.archiveSource && state.archiveSource !== "ALL" ? [state.archiveSource] : null);
    var instantKey = [cat, effectiveQ.toLowerCase(), licMode, provFilter ? provFilter.join(",") : "ALL", state.compass ? (state.compass.x + "," + state.compass.y) : "N"].join("|");
    var cached = state.instantSearchCache[instantKey];
    if (!opts.skipCache && cached && (Date.now() - cached.ts) < 10 * 60 * 1000) {
      renderSearchResult(cached.res, { animate: true });
      if (opts.scrollHint && $("cc-results-stage") && typeof $("cc-results-stage").scrollIntoView === "function") {
        $("cc-results-stage").scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if (usedDefault) {
        setStatus('Exemplos de ' + getCategoryLabel(cat) + ': ' + cached.res.freeNoAttr.length + ' sem crédito + ' + cached.res.ccBy.length + ' CC BY.', "ok");
      }
      return Promise.resolve(cached.res);
    }

    var reqId = ++state.searchSeqId;
    var animatedOnce = false;
    setStatus(usedDefault ? ('Carregando exemplos de ' + getCategoryLabel(cat) + '...') : "Consultando fontes verificadas (HTTPS + allowlist)...", "");
    return MEDIA_HUB.search({
      query: effectiveQ,
      category: cat,
      compass: state.compass,
      licenseMode: licMode,
      providerIds: provFilter,
      abortRef: searchAbort,
      onPartial: function (partialRes) {
        if (reqId !== state.searchSeqId || !partialRes || partialRes.aborted) return;
        renderSearchResult(partialRes, { isPartial: true, animate: !animatedOnce });
        animatedOnce = true;
      }
    }).then(function (res) {
      if (reqId !== state.searchSeqId || !res || res.aborted) return;
      if (res.totalVisible > 0) rememberInstantSearch(instantKey, res);
      renderSearchResult(res, { animate: !animatedOnce });
      if (opts.scrollHint && $("cc-results-stage") && typeof $("cc-results-stage").scrollIntoView === "function") {
        $("cc-results-stage").scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if (res.usedFallback) {
        setStatus('Poucos resultados exatos — exibindo sugestões relacionadas de ' + getCategoryLabel(cat) + '.', "warn");
      }
      return res;
    }).catch(function (err) {
      if (err && err.code === "TTM_ABORTED") return;
      if (reqId !== state.searchSeqId) return;
      setStatus("Erro na busca: " + ((err && err.message) || String(err)), "err");
    });
  }

  var OFFICIAL_WEB_URLS = {
    youtube_audio_library: "https://studio.youtube.com/channel/UC/music",
    artic: "https://www.artic.edu/collection?is_public_domain=1",
    loc: "https://www.loc.gov/free-to-use/",
    freesound: "https://freesound.org/apiv2/apply/",
    pixabay: "https://pixabay.com/api/docs/",
    pexels: "https://www.pexels.com/api/",
    jamendo: "https://developer.jamendo.com/v3.0"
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
    return new Promise(function (resolve) {
      var chosen = "";
      try {
        if (typeof window !== "undefined" && window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
          var res = window.cep.fs.showOpenDialogEx(false, true, "Escolher pasta padrão de downloads do Caecilia", getEffectiveDownloadDirUi(), []);
          if (res && res.err === 0 && res.data && res.data.length > 0) {
            chosen = String(res.data[0] || "").replace(/^file:\/\//i, "");
            if (/^\/[a-zA-Z]:/.test(chosen)) chosen = chosen.slice(1);
            try { chosen = decodeURIComponent(chosen); } catch (_d) {}
          }
        } else if (typeof window !== "undefined" && typeof window.prompt === "function") {
          chosen = window.prompt("Informe o caminho completo da pasta de downloads:", getEffectiveDownloadDirUi()) || "";
        }
      } catch (_e) {}
      if (!chosen) return resolve(false);
      var saveRes = STORE.saveConfig({ downloadDir: chosen });
      if (saveRes.ok) {
        state.config = saveRes.value;
        renderDownloadDirUi();
        if ($("cc-fi-path")) $("cc-fi-path").value = getEffectiveDownloadDirUi();
        setStatus("Pasta padrão atualizada: " + getEffectiveDownloadDirUi(), "ok");
        resolve(true);
      } else {
        setStatus(saveRes.error, "err");
        resolve(false);
      }
    });
  }

  function executeVerifiedImport(item) {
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
            model: state.config.geminiModel || "gemini-2.5-flash",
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
      pill.textContent = sum.counts.quarantined + " QUARENTENA";
      pill.className = "cc-badge cc-badge-err";
      alertBox.textContent = "ATENÇÃO DE SEGURANÇA: " + sum.counts.quarantined + " fonte(s) foram colocadas em quarentena automática após anomalia (redirect/MIME/JSON/TLS). Elas estão bloqueadas até nova verificação limpa.";
      alertBox.classList.add("is-open");
    } else if (sum.counts.degraded > 0) {
      pill.textContent = sum.counts.degraded + " Degradada(s)";
      pill.className = "cc-badge cc-badge-by";
      alertBox.classList.remove("is-open");
    } else {
      pill.textContent = "Watchdog OK";
      pill.className = "cc-badge cc-badge-free";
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

  function renderKeysGrid() {
    if (!STORE) return;
    var st = STORE.getSecretStatus();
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
      '</div>';
    });
    $("cc-keys-grid").innerHTML = html;
    var keysAccBadge = $("cc-keys-acc-badge");
    if (keysAccBadge) {
      var savedCount = Object.keys(st).filter(function (k) { return st[k]; }).length;
      keysAccBadge.textContent = savedCount + " salva(s)";
      keysAccBadge.className = "cc-badge " + (savedCount > 0 ? "cc-badge-free" : "cc-badge-muted");
    }
    $("cfg-gemini-model").value = state.config.geminiModel || "gemini-2.5-flash";
    $("cfg-defender").checked = Boolean(state.config.defenderScanOnDownload);
    $("cfg-still-dur").value = String(state.config.defaultStillDurationSec || 5);
    $("cfg-add-marker").checked = Boolean(state.config.addLicenseMarker);
    $("sel-license-mode").value = state.config.licenseMode || "separated_all";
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
    return MEDIA_HUB.verifyApiKey(keyName, value, { model: state.config.geminiModel || "gemini-2.5-flash" }).then(function (res) {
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

  $("btn-search").addEventListener("click", function () { runSearch(undefined, undefined, { skipCache: true }); });
  $("inp-search").addEventListener("keydown", function (e) { if (e.key === "Enter") runSearch(undefined, undefined, { skipCache: true }); });
  $("inp-search").addEventListener("input", function (e) {
    if (state.suggestTimer) clearTimeout(state.suggestTimer);
    if (state.liveSearchTimer) clearTimeout(state.liveSearchTimer);
    var v = e.target.value;
    if ($("btn-clear-search")) $("btn-clear-search").style.display = v ? "inline-flex" : "none";
    state.suggestTimer = setTimeout(function () { renderSuggestionsBar(v); }, 90);
    if (v.trim().length >= 3) {
      state.liveSearchTimer = setTimeout(function () { runSearch(v); }, 420);
    } else if (!v.trim()) {
      state.liveSearchTimer = setTimeout(function () { runSearch(""); }, 200);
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
  $("btn-toggle-compass").addEventListener("click", function () { $("cc-compass-wrap").classList.toggle("is-open"); });
  $("btn-reset-compass").addEventListener("click", function () {
    state.compass = null;
    $("cc-compass-target").style.display = "none";
    $("cc-compass-label").textContent = "Alvo: Livre (clique em uma região ou atalho abaixo).";
    runSearch();
  });
  $("cc-compass-svg").addEventListener("click", function (ev) {
    var r = ev.currentTarget.getBoundingClientRect();
    var rx = ((ev.clientX - r.left) / r.width) * 200;
    var ry = ((ev.clientY - r.top) / r.height) * 150;
    var x = Math.max(-1, Math.min(1, (rx - 100) / 84));
    var y = Math.max(-1, Math.min(1, (75 - ry) / 60));
    state.compass = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
    var tgt = $("cc-compass-target");
    tgt.style.display = "block";
    tgt.setAttribute("transform", "translate(" + Math.round(rx - 100) + "," + Math.round(ry - 75) + ")");
    var zone = sentiment.describeCompassZone(state.compass.x, state.compass.y);
    $("cc-compass-label").textContent = "Alvo: " + zone.label + " — " + zone.energy + ", " + zone.mood;
    var curQ = $("inp-search").value.trim();
    runSearch(curQ ? undefined : zone.query);
  });
  $("btn-save-search").addEventListener("click", function () {
    if (!STORE) return;
    var r = STORE.saveMoodSearch($("inp-search").value, state.category);
    if (r.ok) {
      state.favoritesCache = null;
      dispatchCepEvent(PLUGIN_ID + ".favoritesUpdated", {});
      setStatus("Busca salva nos Favoritos e sincronizada com o Augustinus!", "ok");
    } else setStatus(r.error, "warn");
  });
  $("btn-audio-stop").addEventListener("click", stopAllPreviews);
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
      if (fs && !fs.existsSync(target)) {
        try { fs.mkdirSync(target, { recursive: true }); } catch (_m) {}
      }
      if (core && typeof core.validateCommonPath === "function" && !core.validateCommonPath(target).ok) {
        return setStatus("Caminho de pasta inválido.", "err");
      }
      try {
        if (cepRequire && process.platform === "win32") {
          var cp = cepRequire("child_process");
          cp.spawn("explorer.exe", [target], { detached: true, windowsHide: false, stdio: "ignore" }).unref();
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
    setStatus("Cache e quarentena de downloads limpos.", "ok");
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
        STORE.saveSecret(k, val);
        touched.push(k);
      }
    }
    var gm = $("cfg-gemini-model").value.trim();
    if (gm) { var r = STORE.saveConfig({ geminiModel: gm }); if (r.ok) state.config = r.value; }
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
      renderCategories();
      renderSuggestionsBar($("inp-search").value);
      runSearch(undefined, undefined, { scrollHint: true });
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
    if (expBtn) { $("inp-search").value = expBtn.getAttribute("data-term"); runSearch(); return; }

    var sugBtn = ev.target.closest(".js-apply-sug");
    if (sugBtn) {
      var sq = sugBtn.getAttribute("data-q");
      var sc = sugBtn.getAttribute("data-cat") || state.category;
      $("inp-search").value = sq;
      state.category = sc;
      renderCategories();
      renderSuggestionsBar(sq);
      runSearch(sq, sc);
      return;
    }

    var moodBtn = ev.target.closest(".js-mood-shortcut");
    if (moodBtn) { $("inp-search").value = moodBtn.getAttribute("data-q"); runSearch(); return; }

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
      if (pi && pi.previewUrl) {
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
        $("cc-seq-pill").textContent = res.data.hasSequence ? (res.data.sequenceName || "Seq Ativa") : "Sem Seq";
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
    renderWatchdog();
    renderDownloadDirUi();
    // Auto-load broad initial examples without delaying first paint
    setTimeout(function () { runSearch(); }, 80);
    // Defer initial ExtendScript ping so first paint of the CEP 12 panel is immediate
    setTimeout(function () { pingHostWithRetry(0); }, 120);
    // Pre-warm Incompetech 1,443-track catalog in memory for instant Música switches
    if (MEDIA_HUB && typeof MEDIA_HUB.prewarmIncompetech === "function") {
      setTimeout(function () { MEDIA_HUB.prewarmIncompetech(); }, 600);
    }

    // Ensure CEF viewport repaints cleanly when opened from Augustinus overlay
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(function () {
        try { window.dispatchEvent(new Event("resize")); } catch (_e) {}
      });
    }
    window.addEventListener("focus", function () {
      state.hubConfigCache = null;
      if (state.config.syncGlobalHubTheme !== false) applyVisualTheme();
      if (Date.now() - state.lastHostPingMs >= 5000) {
        pingHostWithRetry(PING_DELAYS.length - 1);
      }
    });

    if (typeof window !== "undefined" && window.__adobe_cep__) {
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".watchdogUpdated", function () { renderWatchdog(); });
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
