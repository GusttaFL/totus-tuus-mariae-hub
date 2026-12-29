(function () {
  "use strict";

  var cepRequire = (typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function")
    ? window.cep_node.require
    : ((typeof window !== "undefined" && typeof window.require === "function") ? window.require : null);

  var fs = cepRequire ? cepRequire("fs") : null;
  var path = cepRequire ? cepRequire("path") : null;
  var os = cepRequire ? cepRequire("os") : null;

  var PLUGIN_ID = "com.totustuusmariae.aquinas";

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
      var logFile = path.join(logDir, "aquinas-panel-error.log");
      var msg = (err && (err.stack || err.message)) || String(err);
      fs.appendFileSync(logFile, new Date().toISOString() + " [PANEL ERROR] " + msg + "\n", "utf8");
    } catch (_e) {}
  }

  // Bulletproof UMD resolution for CEP 12 --mixed-context (window globals OR cepRequire fallback)
  var pluginRoot = getExtensionRoot();
  var curveEngine = window.AquinasCurveEngine || null;
  var themeEngine = window.TTMThemeEngine || null;
  var searchHelper = window.TTMSearch || null;
  var prfpsetExporter = window.AquinasPrfpsetExporter || null;

  if (!curveEngine && cepRequire && path && pluginRoot) {
    try { curveEngine = cepRequire(path.join(pluginRoot, "client", "shared", "curve-engine.js")); } catch (_ce) {}
  }
  if (!themeEngine && cepRequire && path && pluginRoot) {
    try { themeEngine = cepRequire(path.join(pluginRoot, "client", "shared", "theme-engine", "theme-engine.js")); } catch (_te) {}
  }
  if (!searchHelper && cepRequire && path && pluginRoot) {
    try { searchHelper = cepRequire(path.join(pluginRoot, "client", "shared", "search.js")); } catch (_se) {}
  }
  if (!prfpsetExporter && cepRequire && path && pluginRoot) {
    try { prfpsetExporter = cepRequire(path.join(pluginRoot, "lib", "prfpset-exporter.js")); } catch (_pe) {}
  }

  function setStatus(msg, kind) {
    var el = document.getElementById("aq-status");
    if (!el) return;
    el.textContent = String(msg || "");
    el.className = "aq-status" + (kind ? " is-" + kind : "");
  }

  // Arquivo de dados preso por outro programa: nada foi apagado, mas a pessoa precisa saber que não salvou
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("error", function (ev) {
      if (ev && ev.error && ev.error.code === "TTM_STORAGE_BUSY") setStatus(ev.error.message, "err");
    });
  }

  if (!curveEngine) {
    var missingErr = new Error("AquinasCurveEngine não carregou no painel CEP.");
    writePanelError(missingErr);
    setStatus(missingErr.message, "err");
    return;
  }

  var CORE = null;
  var STORE = null;
  var NATIVE_EXACT = null; // modo Curva nativa exata (Motor TTM)
  var builtInThemesDir = "";
  var builtInThemesCache = {};
  var hostLoadedChecked = false;
  var hostJson2Path = "";
  var hostPproPath = "";

  var ORNAMENT_SVGS = {
    aquinas: "<svg viewBox=\"0 0 18 18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.25\"><path d=\"M1 16V3L3 1h13\"/><rect x=\"4\" y=\"4\" width=\"4\" height=\"4\"/><path d=\"M8 6h6M6 8v6\" opacity=\"0.5\"/></svg>",
    gothic: "<svg viewBox=\"0 0 18 18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"><path d=\"M1 15V4L4 1h11\"/><path d=\"M4 10V6l2-2h4\"/><path d=\"M1 1l5 5\"/></svg>",
    minimal: "<svg viewBox=\"0 0 18 18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\"><path d=\"M1 12V1h11\"/></svg>",
    off: ""
  };

  var state = {
    activeTab: "graph",
    mode: "bezier", // bezier | speed | multipoint | back | bounce | elastic
    curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
    clipboardCurve: null,
    activePresetMeta: null,
    accent2Override: "#6b38a3",
    config: {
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
      uiZoom: 0,
      screenArtGraph: "assets/art-aquinas.jpg",
      screenArtPresets: "assets/art-augustine.jpg",
      screenArtSettings: "assets/art-mary.jpg"
    },
    selectedHandles: { p1: false, p2: false },
    lastCurveApplyMode: "smart_bake",
    marquee: null,
    dragStartSnapshot: null,
    undoStack: [],
    redoStack: [],
    pendingEditBurstTimer: 0,
    pendingEditBurstSnap: null,
    previewActiveT: null,
    slotBanks: [],
    activeBank: 0,
    slotPage: 0,
    selectedSlotIdx: 0,
    slotEditorOpen: false,
    lastSlotWheelMs: 0,
    sendPopover: null,
    seq: {
      fps: 30,
      timebase: String(Math.round(curveEngine.TICKS_PER_SEC / 30)),
      playheadSec: 0,
      sequenceName: "",
      skippedTimeRemapping: false
    },
    clips: [],
    spans: [],
    selectedSpanIds: {},
    presetCategory: "ALL",
    presetQuery: "",
    previewContinuous: false,
    previewUntilTs: 0,
    previewDurMs: 1000,
    previewRafId: 0,
    previewStartTs: 0,
    drag: null,
    applying: false,
    pollTimer: 0,
    pollInFlight: false,
    lastDigest: "",
    themeColors: {
      accent: "#5b9aff",
      accent2: "#6b38a3",
      text: "#f2f4f8",
      muted: "#9aa4b5",
      border: "rgba(226, 232, 240, 0.16)",
      borderSoft: "rgba(226, 232, 240, 0.08)",
      warning: "#fbbf24"
    }
  };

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

  function parseNumericToken(raw, fallback) {
    if (raw === undefined || raw === null || raw === "") return fallback;
    var n = parseFloat(raw);
    return isNaN(n) ? fallback : n;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function round4(v) {
    return Math.round(v * 10000) / 10000;
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTimeShort(sec) {
    var s = Math.max(0, Number(sec) || 0);
    return s.toFixed(2) + "s";
  }

  // ---- Node Store Bootstrap ----
  function getPremiereMajor() {
    try {
      var env = window.__adobe_cep__.getHostEnvironment();
      return parseInt(String((typeof env === "string" ? JSON.parse(env) : env).appVersion), 10) || 0;
    } catch (_e) { return 0; }
  }

  function initStore() {
    if (!cepRequire || !path || !fs) return;
    try {
      builtInThemesDir = path.join(pluginRoot, "client", "shared", "theme-engine", "themes");
      hostJson2Path = path.join(pluginRoot, "host", "json2.jsx");
      hostPproPath = path.join(pluginRoot, "host", "PPRO.jsx");
      CORE = cepRequire(path.join(pluginRoot, "lib", "core-bridge"));
      var storeMod = cepRequire(path.join(pluginRoot, "lib", "aquinas-store.js"));
      STORE = storeMod.createAquinasStore({
        core: CORE,
        curveEngine: curveEngine
      });
      state.config = STORE.getConfig();
      NATIVE_EXACT = cepRequire(path.join(pluginRoot, "lib", "native-exact.js")).createNativeExact({
        core: CORE,
        store: STORE,
        evalHost: evalHost,
        premiereMajor: getPremiereMajor()
      });
      // Auto-heal stuck native_hold persisted from a previous session so curves apply normally on boot
      if (state.config.applyMode === "native_hold") {
        state.config.applyMode = "smart_bake";
        try {
          var healed = STORE.saveConfig({ applyMode: "smart_bake" });
          if (healed && healed.ok && healed.value) state.config = healed.value;
        } catch (_healErr) {}
      }
      state.lastCurveApplyMode = (state.config.applyMode && state.config.applyMode !== "native_hold")
        ? state.config.applyMode
        : "smart_bake";
      var sb = STORE.getSlotBanks();
      state.slotBanks = (sb && Array.isArray(sb.banks) && sb.banks.length > 0) ? sb.banks : [];
      state.activeBank = clamp(state.config.activeBankIndex || 0, 0, Math.max(0, state.slotBanks.length - 1));
    } catch (e) {
      writePanelError(e);
      setStatus("Erro ao iniciar armazenamento: " + e.message, "err");
    }
    if (!state.slotBanks || state.slotBanks.length === 0) {
      state.slotBanks = [{
        name: "Essenciais",
        slots: (curveEngine.BUILTIN_PRESETS || []).slice(0, 9).map(function (p, i) {
          return {
            code: (p.name || ("S" + (i + 1))).replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || ("S" + (i + 1)),
            label: p.name,
            presetId: p.id,
            empty: false,
            curve: JSON.parse(JSON.stringify(p.curve))
          };
        })
      }];
      state.activeBank = 0;
    }
  }

  // ---- History (Undo / Redo) ----
  var MAX_HISTORY = 80;
  var TEXT_INPUT_IDS = {
    "inp-preset-search": true,
    "inp-save-name": true,
    "inp-save-cat": true,
    "cfg-accent-hex": true,
    "inp-slot-bank-name": true,
    "inp-slot-code": true,
    "inp-slot-label": true
  };

  function captureCurveSnapshot() {
    return {
      mode: state.mode,
      curve: JSON.parse(JSON.stringify(state.curve)),
      activePresetMeta: state.activePresetMeta ? Object.assign({}, state.activePresetMeta) : null
    };
  }

  function snapshotsEqual(a, b) {
    if (!a || !b) return false;
    return a.mode === b.mode && JSON.stringify(a.curve) === JSON.stringify(b.curve);
  }

  function pushHistorySnapshot(snap) {
    if (!snap) return;
    if (snapshotsEqual(snap, captureCurveSnapshot()) && state.undoStack.length > 0 && snapshotsEqual(snap, state.undoStack[state.undoStack.length - 1])) {
      return;
    }
    if (state.undoStack.length > 0 && snapshotsEqual(snap, state.undoStack[state.undoStack.length - 1])) {
      return;
    }
    state.undoStack.push(snap);
    if (state.undoStack.length > MAX_HISTORY) {
      state.undoStack.shift();
    }
    state.redoStack = [];
    syncGraphToolbarUI();
  }

  function recordBurstEditHistory() {
    if (!state.pendingEditBurstSnap) {
      state.pendingEditBurstSnap = captureCurveSnapshot();
    }
    if (state.pendingEditBurstTimer) clearTimeout(state.pendingEditBurstTimer);
    state.pendingEditBurstTimer = setTimeout(function () {
      var snap = state.pendingEditBurstSnap;
      state.pendingEditBurstSnap = null;
      state.pendingEditBurstTimer = 0;
      if (snap && !snapshotsEqual(snap, captureCurveSnapshot())) {
        pushHistorySnapshot(snap);
      }
    }, 400);
  }

  function flushPendingEditBurst() {
    if (state.pendingEditBurstTimer) {
      clearTimeout(state.pendingEditBurstTimer);
      state.pendingEditBurstTimer = 0;
    }
    if (state.pendingEditBurstSnap) {
      var snap = state.pendingEditBurstSnap;
      state.pendingEditBurstSnap = null;
      if (!snapshotsEqual(snap, captureCurveSnapshot())) {
        pushHistorySnapshot(snap);
      }
    }
  }

  function applySnapshot(snap) {
    state.mode = snap.mode;
    state.curve = JSON.parse(JSON.stringify(snap.curve));
    state.activePresetMeta = snap.activePresetMeta ? Object.assign({}, snap.activePresetMeta) : null;
    syncModeUI();
    renderParamControls();
    drawGraph();
    syncGraphToolbarUI();
  }

  function restoreBakedRecordsFromUndo(itemsMeta) {
    if (!STORE || !Array.isArray(itemsMeta)) return;
    for (var i = 0; i < itemsMeta.length; i++) {
      var m = itemsMeta[i];
      if (!m) continue;
      STORE.removeBakedSpan(m.clipUid, m.compMatchName, m.propDisplayName, m.startSec, m.endSec);
      if (m.prevBakedRecord && typeof STORE.recordBakedSpan === "function") {
        STORE.recordBakedSpan(m.prevBakedRecord);
      }
    }
  }

  /**
   * O histórico é um só, na ordem em que as coisas foram feitas: edições do gráfico (fotos da curva)
   * e curvas aplicadas na timeline (marcas com "applied").
   */
  function pushAppliedMark(redo, keepRedo) {
    state.undoStack.push({ applied: true, redo: redo });
    if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
    if (!keepRedo) state.redoStack = [];
    syncGraphToolbarUI();
  }

  function undoOnTimeline(mark) {
    var at = null;
    state.timelineBusy = true;
    return evalHost("historyMark").then(function (m) {
      if (m && m.ok && m.data) at = m.data.index;
      return NATIVE_EXACT ? NATIVE_EXACT.undoLast() : evalHost("undoLastApply");
    }).then(function (res) {
      if (res && res.ok && res.data) {
        restoreBakedRecordsFromUndo(res.data.itemsMeta);
        dispatchCepEvent("com.totustuusmariae.hub.undo.disarm", { pluginId: PLUGIN_ID, at: at });
        if (mark && mark.redo) state.redoStack.push(mark);
        state.lastDigest = "";
        setResultStatus(res.data.alreadyUndone
          ? "Essa curva já tinha sido desfeita no Premiere."
          : ("Desfeito no Premiere (Ctrl+Z): " + (res.data.undoneLabel || "Curva") + (res.data.handlesLost ? ". As alças da curva anterior não voltaram." : "")), res.data.handlesLost ? "warn" : "ok");
        return refreshSelection(false);
      }
      if (mark && res && res.retryable) state.undoStack.push(mark); // outra sequência aberta: nada foi desfeito
      setStatus((res && res.error) || "Nada para desfazer no Premiere.", "warn");
    }).catch(function (err) {
      setStatus("Erro ao desfazer: " + (err && err.message ? err.message : String(err)), "err");
    }).then(function () {
      state.timelineBusy = false;
      syncGraphToolbarUI();
    });
  }

  function redoOnTimeline(mark) {
    var redo = mark.redo;
    var here = {};
    state.spans.forEach(function (sp) { here[sp.id] = true; });
    if (!redo.spanIds.every(function (id) { return here[id]; })) {
      state.redoStack.push(mark);
      setStatus("Selecione o mesmo clipe para refazer a curva.", "warn");
      return;
    }
    state.timelineBusy = true;
    redo.done = false;
    applyCurveToSelectedSpans(redo.curve, redo.meta, redo.mode, redo).then(function () {
      if (!redo.done) state.redoStack.push(mark);
      state.timelineBusy = false;
      syncGraphToolbarUI();
    });
  }

  function isTextField(el) {
    if (!el) return false;
    if (TEXT_INPUT_IDS[String(el.id || "")]) return true;
    if (el.classList && el.classList.contains("aq-preset-rename-inp")) return true;
    return String(el.tagName || "").toUpperCase() === "INPUT" && String(el.type || "").toLowerCase() === "text";
  }

  /** Com o cursor aqui, Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y são do painel: sem isto o Premiere também recebe as teclas. */
  function claimUndoKeys() {
    try {
      window.__adobe_cep__.registerKeyEventsInterest(JSON.stringify([
        { keyCode: 90, ctrlKey: true }, { keyCode: 90, ctrlKey: true, shiftKey: true }, { keyCode: 89, ctrlKey: true }
      ]));
    } catch (_e) {}
  }

  function tellFocus(focused) {
    dispatchCepEvent("com.totustuusmariae.hub.undo.focus", { pluginId: PLUGIN_ID, focused: focused });
  }

  /** O Augustinus capturou um Ctrl+Z com o cursor neste painel: faz o mesmo que o botão. */
  function undoFromHub(reqId) {
    function reply(declined) { dispatchCepEvent("com.totustuusmariae.hub.undo.done", { reqId: reqId, pluginId: PLUGIN_ID, ok: !declined, declined: Boolean(declined) }); }
    if (typeof document.hasFocus === "function" && !document.hasFocus()) return reply(true);
    if (isTextField(document.activeElement)) { try { document.execCommand("undo"); } catch (_e) {} return reply(false); }
    Promise.resolve(performUndo()).then(function () { reply(false); }, function () { reply(false); });
  }

  /** Desfaz o último passo do painel. Devolve uma promessa quando mexe na timeline. */
  function performUndo() {
    if (state.timelineBusy || state.applying) return false; // tecla repetida enquanto o Premiere responde
    flushPendingEditBurst();
    if (state.undoStack.length === 0) return undoOnTimeline(null); // curva de uma sessão anterior do painel
    if (state.undoStack[state.undoStack.length - 1].applied) {
      var going = undoOnTimeline(state.undoStack.pop());
      syncGraphToolbarUI();
      return going;
    }
    var cur = captureCurveSnapshot();
    var prev = state.undoStack.pop();
    state.redoStack.push(cur);
    if (state.redoStack.length > MAX_HISTORY) state.redoStack.shift();
    applySnapshot(prev);
    setStatus("Desfeito (Ctrl+Z)", "ok");
    return true;
  }

  function performRedo() {
    if (state.timelineBusy || state.applying) return false;
    flushPendingEditBurst();
    if (state.redoStack.length === 0) return false;
    if (state.redoStack[state.redoStack.length - 1].applied) {
      redoOnTimeline(state.redoStack.pop());
      syncGraphToolbarUI();
      return true;
    }
    var cur = captureCurveSnapshot();
    var next = state.redoStack.pop();
    state.undoStack.push(cur);
    if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
    applySnapshot(next);
    setStatus("Refeito (Ctrl+Shift+Z)", "ok");
    return true;
  }

  function bothHandlesSelected() {
    return Boolean(state.selectedHandles.p1 && state.selectedHandles.p2);
  }

  function applyYClamp(valY) {
    if (state.config.clampGraphBounds) {
      var c = clamp(valY, 0, 1);
      if (Math.abs(c - 0) <= 0.05) return 0;
      if (Math.abs(c - 1) <= 0.05) return 1;
      return c;
    }
    return clamp(valY, -2, 3);
  }

  function syncGraphToolbarUI() {
    var linkBtn = document.getElementById("btn-link-handles");
    if (linkBtn) {
      var linked = bothHandlesSelected();
      linkBtn.classList.toggle("is-active", linked);
    }
    var clampBtn = document.getElementById("btn-clamp-bounds");
    if (clampBtn) {
      clampBtn.classList.toggle("is-active", Boolean(state.config.clampGraphBounds));
    }
    var undoBtn = document.getElementById("btn-undo");
    if (undoBtn) undoBtn.disabled = state.undoStack.length === 0;
    var redoBtn = document.getElementById("btn-redo");
    if (redoBtn) redoBtn.disabled = state.redoStack.length === 0;
  }

  // ---- Theme Engine & Aquinas Visuals ----
  function readThemeJson(themeId) {
    var safeId = themeEngine ? themeEngine.sanitizeThemeId(themeId) : null;
    if (!safeId) safeId = "christ-is-king";
    if (Object.prototype.hasOwnProperty.call(builtInThemesCache, safeId)) {
      return builtInThemesCache[safeId];
    }
    var baseDir = builtInThemesDir && path ? path.join(builtInThemesDir, safeId) : "";
    var themeJsonPath = baseDir ? path.join(baseDir, "theme.json") : "";
    var theme = { id: safeId, tokens: {} };
    if (fs && themeJsonPath && fs.existsSync(themeJsonPath)) {
      try { theme = JSON.parse(fs.readFileSync(themeJsonPath, "utf8")); } catch (_e) {}
    }
    builtInThemesCache[safeId] = theme;
    return theme;
  }

  function preloadScreenArts(themeId) {
    if (typeof Image !== "function") return;
    var safeId = themeEngine ? themeEngine.sanitizeThemeId(themeId) : null;
    if (!safeId || safeId === "wireframe-lowfi") return;
    var base = "../shared/theme-engine/themes/" + encodeURIComponent(safeId) + "/";
    var arts = [
      state.config.screenArtGraph,
      state.config.screenArtPresets,
      state.config.screenArtSettings
    ];
    for (var i = 0; i < arts.length; i++) {
      var rel = arts[i];
      if (!rel || rel === "none") continue;
      var clean = themeEngine && themeEngine.sanitizeAssetPath ? themeEngine.sanitizeAssetPath(rel) : rel;
      if (!clean) continue;
      try {
        var img = new Image();
        img.src = base + clean.split("/").map(encodeURIComponent).join("/");
      } catch (_imgErr) {}
    }
  }

  function refreshCanvasColors() {
    if (!window.getComputedStyle) return;
    var cs = window.getComputedStyle(document.documentElement);
    state.themeColors = {
      accent: cs.getPropertyValue("--ttm-accent").trim() || "#5b9aff",
      accent2: cs.getPropertyValue("--ttm-accent-2").trim() || "#6b38a3",
      text: cs.getPropertyValue("--ttm-text").trim() || "#f2f4f8",
      muted: cs.getPropertyValue("--ttm-muted").trim() || "#9aa4b5",
      border: cs.getPropertyValue("--ttm-border").trim() || "rgba(226, 232, 240, 0.20)",
      borderSoft: cs.getPropertyValue("--ttm-border-soft").trim() || "rgba(226, 232, 240, 0.09)",
      warning: cs.getPropertyValue("--ttm-warning").trim() || "#fbbf24"
    };
  }

  function updateTabArtwork(tabName) {
    var t = tabName || state.activeTab || "graph";
    var varName = t === "presets"
      ? "--ttm-screen-art-presets"
      : (t === "settings" ? "--ttm-screen-art-settings" : "--ttm-screen-art-bar");
    document.documentElement.style.setProperty("--ttm-active-screen-art", "var(" + varName + ")");
    document.documentElement.style.setProperty("--ttm-active-screen-pos", "var(" + varName + "-pos, right 18%)");
  }

  function applyAquinasVisuals() {
    var ornStyle = state.config.ornamentStyle || "aquinas";
    var svg = ORNAMENT_SVGS[ornStyle] !== undefined ? ORNAMENT_SVGS[ornStyle] : ORNAMENT_SVGS.aquinas;
    var nodes = document.querySelectorAll(".aq-corner-orn");
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].innerHTML = svg;
      nodes[i].style.display = ornStyle === "off" ? "none" : "";
    }
    updateLiveBadge();
    drawGraph();
  }

  function applyHubTheme(hubCfgOverride) {
    if (!themeEngine) return;
    var hubCfg = hubCfgOverride || (STORE ? STORE.getHubConfig() : { activeTheme: "christ-is-king", themeOverrides: {} });
    var themeId = hubCfg.activeTheme || "christ-is-king";
    var theme = readThemeJson(themeId);
    var tokens = Object.assign({}, theme.tokens || {});
    var ov = hubCfg.themeOverrides || hubCfg.overrides || {};

    if (themeId !== "wireframe-lowfi") {
      tokens["screen-art-bar"] = state.config.screenArtGraph || "assets/art-aquinas.jpg";
      tokens["screen-art-presets"] = state.config.screenArtPresets || "assets/art-augustine.jpg";
      tokens["screen-art-settings"] = state.config.screenArtSettings || "assets/art-mary.jpg";
      tokens["panel-bg-image"] = tokens["screen-art-bar"];
    } else {
      tokens["screen-art-bar"] = "none";
      tokens["screen-art-presets"] = "none";
      tokens["screen-art-settings"] = "none";
      tokens["panel-bg-image"] = "none";
    }

    var assetBaseUrl = "../shared/theme-engine/themes/" + encodeURIComponent(themeId);
    themeEngine.applyThemeToDocument({
      id: themeId,
      tokens: tokens
    }, {
      assetBaseUrl: assetBaseUrl,
      cssHref: assetBaseUrl + "/theme.css",
      overrides: ov
    });
    updateTabArtwork(state.activeTab);

    var selTheme = document.getElementById("cfg-theme-select");
    if (selTheme) selTheme.value = themeId;

    var rawOp = ov["bg-overlay-opacity"] !== undefined ? ov["bg-overlay-opacity"] : tokens["bg-overlay-opacity"];
    var opPct = clamp(Math.round(parseNumericToken(rawOp, 0.22) * 100), 0, 45);
    var slider = document.getElementById("cfg-art-opacity");
    var lblOp = document.getElementById("lbl-art-opacity");
    if (slider) {
      slider.value = String(opPct);
      syncRangeFill(slider);
    }
    if (lblOp) lblOp.textContent = opPct + "%";

    var hexInp = document.getElementById("cfg-accent-hex");
    if (hexInp) hexInp.value = ov.accent || "";
    if (ov["accent-2"]) state.accent2Override = ov["accent-2"];

    var chkAnim = document.getElementById("cfg-animations");
    if (chkAnim) chkAnim.checked = (ov.animations || tokens.animations || "on") !== "off";

    refreshCanvasColors();
    applyAquinasVisuals();
  }

  function collectThemeOverridesFromUI() {
    var ov = {};
    var slider = document.getElementById("cfg-art-opacity");
    var opPct = slider ? clamp(parseInt(slider.value, 10) || 0, 0, 45) : 22;
    ov["bg-overlay-opacity"] = (opPct / 100).toFixed(2);
    var hexInp = document.getElementById("cfg-accent-hex");
    var acc = hexInp ? String(hexInp.value || "").trim() : "";
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(acc)) {
      ov.accent = acc;
      ov["accent-2"] = state.accent2Override || "#6b38a3";
    } else if (!acc) {
      // Campo vazio = voltar para a cor do tema
      ov.accent = "";
    }
    var chkAnim = document.getElementById("cfg-animations");
    if (chkAnim) ov.animations = chkAnim.checked ? "on" : "off";
    return ov;
  }

  function saveThemeChange(nextThemeId, overridePatch, broadcast) {
    if (!STORE) return;
    var cur = STORE.getHubConfig();
    var mergedOv = Object.assign({}, cur.themeOverrides || cur.overrides || {}, overridePatch || {});
    if (overridePatch && overridePatch.accent === "") {
      delete mergedOv.accent;
      delete mergedOv["accent-2"];
    }
    var candidate = {
      activeTheme: nextThemeId || cur.activeTheme || "christ-is-king",
      themeOverrides: mergedOv
    };
    var next = candidate;
    if (CORE && typeof CORE.validateHubConfig === "function") {
      var checked = CORE.validateHubConfig(candidate, cur);
      if (!checked.ok) {
        setStatus(checked.error, "err");
        return;
      }
      next = checked.value;
    }
    if (broadcast !== false) {
      STORE.saveHubConfig(next);
      dispatchCepEvent("com.totustuusmariae.hub.themeChanged", next);
    }
    applyHubTheme(next);
  }

  function updateLiveBadge(offline) {
    var dot = document.getElementById("aq-live-dot");
    var txt = document.getElementById("aq-live-text");
    if (!dot || !txt) return;
    var mode = state.config.liveSyncMode || "fast";
    if (offline) {
      dot.className = "aq-live-dot is-offline";
      txt.textContent = "Offline";
    } else if (mode === "manual") {
      dot.className = "aq-live-dot is-manual";
      txt.textContent = "Manual";
    } else {
      dot.className = "aq-live-dot";
      txt.textContent = "Ao vivo";
    }
  }

  // ---- ExtendScript Host Bridge ----
  function escapeExtendScriptPath(p) {
    return JSON.stringify(String(p || "").replace(/\\/g, "/")).slice(1, -1); // o texto entra entre aspas no script
  }

  function ensureHostLoaded() {
    if (hostLoadedChecked) return Promise.resolve(true);
    return new Promise(function (resolve) {
      if (typeof window === "undefined" || !window.__adobe_cep__) return resolve(false);
      window.__adobe_cep__.evalScript("typeof $._TTM_AQUINAS === \"object\"", function (res) {
        if (res === "true") {
          hostLoadedChecked = true;
          return resolve(true);
        }
        var loader = "(function(){try{if(typeof JSON!=='object'){$.evalFile(\"" +
          escapeExtendScriptPath(hostJson2Path) +
          "\");}$.evalFile(\"" +
          escapeExtendScriptPath(hostPproPath) +
          "\");return typeof $._TTM_AQUINAS==='object'?'ok':'missing';}catch(e){return 'err:'+e.message;}})()";
        window.__adobe_cep__.evalScript(loader, function (loadRes) {
          if (loadRes === "ok") {
            hostLoadedChecked = true;
            return resolve(true);
          }
          resolve(false);
        });
      });
    });
  }

  function evalHost(fnName, payloadObj) {
    return ensureHostLoaded().then(function () {
      return new Promise(function (resolve) {
        if (typeof window === "undefined" || !window.__adobe_cep__) {
          return resolve({ ok: false, error: "Abra dentro do Adobe Premiere Pro 2026." });
        }
        var safeFn = String(fnName || "").replace(/[^a-zA-Z0-9_]/g, "");
        var call;
        if (payloadObj !== undefined) {
          var jsonStr = JSON.stringify(payloadObj);
          var escaped = jsonStr
            .replace(/\\/g, "\\\\")
            .replace(/'/g, "\\'")
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n")
            // Quebras de linha Unicode (em nome de clipe ou preset) encerrariam o texto no meio do comando
            .replace(/[\u2028\u2029]/g, function (c) { return "\\\\u" + c.charCodeAt(0).toString(16); });
          call = "$._TTM_AQUINAS." + safeFn + "('" + escaped + "')";
        } else {
          call = "$._TTM_AQUINAS." + safeFn + "()";
        }
        window.__adobe_cep__.evalScript(call, function (result) {
          if (!result || result === "EvalScript error.") {
            return resolve({ ok: false, error: "Erro ExtendScript: " + String(result) });
          }
          try { resolve(JSON.parse(result)); } catch (_e) { resolve({ ok: false, error: "Resposta inválida do Premiere Pro." }); }
        });
      });
    });
  }

  // ---- Graph Canvas Geometry & Rendering ----
  var PAD_X = 34;
  var PAD_TOP = 30;
  var PAD_BOT = 30;

  function syncRangeFill(el) {
    if (!el || !el.style) return;
    var minV = parseFloat(el.min);
    var maxV = parseFloat(el.max);
    var valV = parseFloat(el.value);
    if (isNaN(minV)) minV = 0;
    if (isNaN(maxV) || maxV <= minV) maxV = minV + 1;
    if (isNaN(valV)) valV = minV;
    var pct = clamp(((valV - minV) / (maxV - minV)) * 100, 0, 100);
    if (typeof el.style.setProperty === "function") {
      el.style.setProperty("--aq-pct", pct.toFixed(1) + "%");
    } else {
      el.style["--aq-pct"] = pct.toFixed(1) + "%";
    }
  }

  function getCanvasRect(canvas) {
    var rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { width: 440, height: 230 };
    // Com a lupa, o retângulo na tela é menor ou maior que o do desenho
    var scale = canvas.offsetWidth && rect.width ? rect.width / canvas.offsetWidth : 1;
    var w = Math.max(200, Math.round((rect.width || 440) / scale));
    var h = Math.max(130, Math.round((rect.height || 230) / scale));
    return { w: w, h: h, scale: scale, innerW: w - PAD_X * 2, innerH: h - PAD_TOP - PAD_BOT };
  }

  function getActiveSpan() {
    for (var i = 0; i < state.spans.length; i++) {
      if (state.selectedSpanIds[state.spans[i].id]) return state.spans[i];
    }
    return state.spans.length > 0 ? state.spans[0] : null;
  }

  function isComplexCurveType(type) {
    return type === "back" || type === "bounce" || type === "elastic" || type === "multipoint";
  }

  function isHoldModeActive() {
    var sel = document.getElementById("sel-apply-mode");
    var raw = sel && sel.value ? String(sel.value) : "";
    if (raw) {
      return raw.split(":")[0] === "native_hold";
    }
    return state.config.applyMode === "native_hold";
  }

  function syncApplyModeVisuals() {
    var sel = document.getElementById("sel-apply-mode");
    var raw = sel && sel.value ? String(sel.value) : (state.config.applyMode || "smart_bake");
    var mode = raw.split(":")[0] || "smart_bake";
    var isHold = mode === "native_hold";
    var isNativeOther = (
      mode === "native_exact" ||
      mode === "native_bezier" ||
      mode === "native_ease_in" ||
      mode === "native_ease_out"
    );

    if (sel && sel.classList) {
      sel.classList.toggle("is-mode-hold", isHold);
      sel.classList.toggle("is-mode-native", isNativeOther);
    }

    Array.prototype.forEach.call(document.querySelectorAll(".aq-quick-btn[data-quick-ease]"), function (qb) {
      var qKey = qb.getAttribute("data-quick-ease");
      if (qKey === "hold") {
        qb.classList.toggle("is-active", isHold);
      } else if (isHold) {
        qb.classList.remove("is-active");
      }
    });
  }

  function exitNativeHoldIfNeeded(forceSmartBakeForComplex) {
    var md = getSelectedModeAndDensity();
    var curMode = md.applyMode;
    var isNative = (
      curMode === "native_hold" ||
      curMode === "native_bezier" ||
      curMode === "native_ease_in" ||
      curMode === "native_ease_out"
    );
    var nextMode = curMode;
    if (curMode === "native_hold") {
      nextMode = (state.lastCurveApplyMode && state.lastCurveApplyMode !== "native_hold")
        ? state.lastCurveApplyMode
        : "smart_bake";
    }
    // A curva exata fica escolhida: só a aplicação de Bounce, Elastic e Multi-Ponto usa keyframes
    if (forceSmartBakeForComplex && nextMode !== "native_exact" && (isNative || nextMode !== "smart_bake")) {
      nextMode = "smart_bake";
    }
    if (nextMode === curMode) return false;

    var density = state.config.density || md.density || "1frame";
    var isNextNative = (
      nextMode === "native_exact" ||
      nextMode === "native_bezier" ||
      nextMode === "native_ease_in" ||
      nextMode === "native_ease_out" ||
      nextMode === "native_hold"
    );
    var sel = document.getElementById("sel-apply-mode");
    if (sel) {
      sel.value = isNextNative ? (nextMode + ":1frame") : (nextMode + ":" + density);
    }
    state.config.applyMode = nextMode;
    if (nextMode !== "native_hold") {
      state.lastCurveApplyMode = nextMode;
    }
    saveAquinasPatch({ applyMode: nextMode, density: density }, false);
    syncApplyModeVisuals();
    return true;
  }

  function updateActiveSpanPill() {
    var desc = document.getElementById("aq-curve-desc");
    if (desc) {
      desc.textContent = isHoldModeActive()
        ? "Hold (Degrau · 2kf)"
        : curveEngine.describeCurve(state.curve);
    }
  }

  function getValueYBounds() {
    // Back e Elastic passam do limite por natureza: o gráfico abre espaço para a curva inteira aparecer
    if (state.config.clampGraphBounds && state.curve.type !== "back" && state.curve.type !== "elastic") {
      return { minY: -0.10, maxY: 1.10 };
    }
    var minY = 0;
    var maxY = 1;
    var samples = curveEngine.sampleCurve(state.curve, 64);
    for (var i = 0; i < samples.length; i++) {
      if (samples[i].y < minY) minY = samples[i].y;
      if (samples[i].y > maxY) maxY = samples[i].y;
    }
    if (state.curve.type === "bezier") {
      minY = Math.min(minY, state.curve.y1, state.curve.y2);
      maxY = Math.max(maxY, state.curve.y1, state.curve.y2);
    } else if (state.curve.type === "multipoint" && state.curve.points) {
      for (var p = 0; p < state.curve.points.length; p++) {
        var pt = state.curve.points[p];
        minY = Math.min(minY, pt.y, pt.inY, pt.outY);
        maxY = Math.max(maxY, pt.y, pt.inY, pt.outY);
      }
    }
    var span = Math.max(1, maxY - minY);
    if (minY < -0.02 || maxY > 1.02) {
      return { minY: minY - span * 0.08, maxY: maxY + span * 0.08 };
    }
    return { minY: -0.18, maxY: 1.18 };
  }

  function toPx(t, y, geom, bounds) {
    var x = PAD_X + t * geom.innerW;
    var py = PAD_TOP + (1 - (y - bounds.minY) / (bounds.maxY - bounds.minY)) * geom.innerH;
    return { x: x, y: py };
  }

  function fromPx(x, y, geom, bounds) {
    var t = (x - PAD_X) / geom.innerW;
    var v = bounds.minY + (1 - (y - PAD_TOP) / geom.innerH) * (bounds.maxY - bounds.minY);
    return { t: t, y: v };
  }

  function buildCurveStroke(ctx, p00, p11, colors) {
    var style = state.config.curveStyle || "gradient";
    if (style === "gradient" && typeof ctx.createLinearGradient === "function") {
      var grad = ctx.createLinearGradient(p00.x, p00.y, p11.x, p11.y);
      grad.addColorStop(0, colors.accent);
      grad.addColorStop(1, colors.accent2 || colors.accent);
      return grad;
    }
    return colors.accent;
  }

  function drawGrid(ctx, p00, p11, geom, bounds, colors) {
    var gs = state.config.gridStyle || "golden";
    ctx.strokeStyle = colors.borderSoft;
    ctx.lineWidth = 1;
    ctx.beginPath();
    var lines = gs === "golden" ? [0.382, 0.5, 0.618] : (gs === "minimal" ? [0.5] : [0.25, 0.5, 0.75]);
    for (var i = 0; i < lines.length; i++) {
      var frac = lines[i];
      var gx = PAD_X + frac * geom.innerW;
      ctx.moveTo(gx, p11.y);
      ctx.lineTo(gx, p00.y);
      var gy = toPx(0, frac, geom, bounds).y;
      ctx.moveTo(p00.x, gy);
      ctx.lineTo(p11.x, gy);
    }
    ctx.stroke();
    ctx.strokeStyle = colors.border;
    ctx.strokeRect(p00.x, p11.y, p11.x - p00.x, p00.y - p11.y);
  }

  function getDualPaneGeoms(geom) {
    var mid = Math.round(geom.h * 0.54);
    var topY = 20;
    var topBot = mid - 12;
    var botY = mid + 14;
    var botBot = geom.h - 28;
    return {
      mid: mid,
      top: { w: geom.w, h: topBot - topY, y0: topY, innerW: geom.innerW, innerH: Math.max(40, topBot - topY) },
      bot: { w: geom.w, h: botBot - botY, y0: botY, innerW: geom.innerW, innerH: Math.max(36, botBot - botY) }
    };
  }

  function toPanePx(t, y, pane, bounds) {
    var x = PAD_X + t * pane.innerW;
    var py = pane.y0 + (1 - (y - bounds.minY) / (bounds.maxY - bounds.minY)) * pane.innerH;
    return { x: x, y: py };
  }

  function fromPanePx(x, y, pane, bounds) {
    var t = (x - PAD_X) / pane.innerW;
    var v = bounds.minY + (1 - (y - pane.y0) / pane.innerH) * (bounds.maxY - bounds.minY);
    return { t: t, y: v };
  }

  function drawDualGraph(ctx, geom, colors, thickness) {
    var panes = getDualPaneGeoms(geom);
    var vBounds = getValueYBounds();
    var p00 = toPanePx(0, 0, panes.top, vBounds);
    var p11 = toPanePx(1, 1, panes.top, vBounds);

    // Top Pane — Value Curve
    ctx.fillStyle = "rgba(255, 255, 255, 0.02)";
    ctx.fillRect(p00.x, p11.y, p11.x - p00.x, p00.y - p11.y);
    ctx.strokeStyle = colors.borderSoft;
    ctx.lineWidth = 1;
    ctx.beginPath();
    var gLines = (state.config.gridStyle === "golden") ? [0.382, 0.5, 0.618] : [0.25, 0.5, 0.75];
    for (var gi = 0; gi < gLines.length; gi++) {
      var gx = PAD_X + gLines[gi] * panes.top.innerW;
      ctx.moveTo(gx, p11.y);
      ctx.lineTo(gx, p00.y);
      var gy = toPanePx(0, gLines[gi], panes.top, vBounds).y;
      ctx.moveTo(p00.x, gy);
      ctx.lineTo(p11.x, gy);
    }
    ctx.stroke();
    ctx.strokeStyle = colors.border;
    ctx.strokeRect(p00.x, p11.y, p11.x - p00.x, p00.y - p11.y);

    // Diagonal linear reference
    ctx.save();
    if (ctx.setLineDash) ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(154, 164, 181, 0.24)";
    ctx.beginPath();
    ctx.moveTo(p00.x, p00.y);
    ctx.lineTo(p11.x, p11.y);
    ctx.stroke();
    ctx.restore();

    // Ghost curve of real keyframes
    var activeSpan = getActiveSpan();
    if (activeSpan && activeSpan.rawGhost && activeSpan.rawGhost.length >= 2) {
      ctx.save();
      if (ctx.setLineDash) ctx.setLineDash([2, 3]);
      ctx.strokeStyle = "rgba(248, 250, 252, 0.34)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (var rg = 0; rg < activeSpan.rawGhost.length; rg++) {
        var gp = toPanePx(activeSpan.rawGhost[rg].t, activeSpan.rawGhost[rg].y, panes.top, vBounds);
        if (rg === 0) ctx.moveTo(gp.x, gp.y);
        else ctx.lineTo(gp.x, gp.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Value curve stroke (or unmistakable Hold step preview when Hold mode is active)
    var holdActive = isHoldModeActive();
    if (holdActive) {
      var holdCol = colors.warning || "#fbbf24";
      var p10Top = toPanePx(1, 0, panes.top, vBounds);
      ctx.save();
      ctx.strokeStyle = holdCol;
      ctx.lineWidth = Math.max(2.2, thickness);
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10Top.x, p10Top.y);
      ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(p10Top.x, p10Top.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.stroke();
      ctx.restore();
      drawSquareNode(ctx, p00.x, p00.y, 4.5, holdCol, colors.text);
      drawSquareNode(ctx, p11.x, p11.y, 4.5, holdCol, colors.text);
      ctx.fillStyle = holdCol;
      ctx.font = "9px Poppins, Segoe UI, sans-serif";
      ctx.fillText("HOLD · DEGRAU (2kf)", p00.x + 8, p11.y + 13);
    } else {
      var vSamples = curveEngine.sampleCurve(state.curve, 96);
      ctx.save();
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = thickness;
      ctx.beginPath();
      for (var vi = 0; vi < vSamples.length; vi++) {
        var vp = toPanePx(vSamples[vi].t, vSamples[vi].y, panes.top, vBounds);
        if (vi === 0) ctx.moveTo(vp.x, vp.y);
        else ctx.lineTo(vp.x, vp.y);
      }
      ctx.stroke();
      ctx.restore();

      if (state.curve.type === "bezier") {
        var h1 = toPanePx(state.curve.x1, state.curve.y1, panes.top, vBounds);
        var h2 = toPanePx(state.curve.x2, state.curve.y2, panes.top, vBounds);
        ctx.strokeStyle = colors.muted;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(p00.x, p00.y);
        ctx.lineTo(h1.x, h1.y);
        ctx.moveTo(p11.x, p11.y);
        ctx.lineTo(h2.x, h2.y);
        ctx.stroke();
        drawHandle(ctx, h1.x, h1.y, 5.5, colors.accent, colors.text, Boolean(state.selectedHandles.p1));
        drawHandle(ctx, h2.x, h2.y, 5.5, colors.accent2, colors.text, Boolean(state.selectedHandles.p2));
      }
    }

    // Divider line + labels
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_X, panes.mid);
    ctx.lineTo(geom.w - PAD_X, panes.mid);
    ctx.stroke();

    ctx.font = "9px Poppins, Segoe UI, sans-serif";
    ctx.fillStyle = colors.accent;
    ctx.fillText("Valor", PAD_X, 13);
    ctx.fillStyle = colors.muted;
    ctx.textAlign = "right";
    ctx.fillText("1.0", PAD_X - 4, p11.y + 3);
    ctx.fillText("0.0", PAD_X - 4, p00.y + 3);
    ctx.textAlign = "left";

    // Bottom Pane — Speed Curve (warm amber)
    var speedColor = "#f59e0b";
    var sp = curveEngine.sampleSpeedCurve(state.curve, 96);
    var maxSpd = Math.max(2.0, sp.maxSpeed * 1.15);
    var sBounds = { minY: 0, maxY: maxSpd };
    var s00 = toPanePx(0, 0, panes.bot, sBounds);
    var s10 = toPanePx(1, 0, panes.bot, sBounds);

    ctx.strokeStyle = colors.borderSoft;
    ctx.beginPath();
    for (var sg = 0; sg <= 4; sg++) {
      var sx = PAD_X + (sg / 4) * panes.bot.innerW;
      ctx.moveTo(sx, panes.bot.y0);
      ctx.lineTo(sx, panes.bot.y0 + panes.bot.innerH);
    }
    ctx.stroke();
    ctx.strokeStyle = colors.border;
    ctx.strokeRect(PAD_X, panes.bot.y0, panes.bot.innerW, panes.bot.innerH);

    if (holdActive) {
      var holdSpeedCol = colors.warning || "#fbbf24";
      ctx.save();
      ctx.strokeStyle = holdSpeedCol;
      ctx.lineWidth = Math.max(2.0, thickness - 0.2);
      ctx.beginPath();
      ctx.moveTo(s00.x, s00.y);
      ctx.lineTo(s10.x, s10.y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = holdSpeedCol;
      ctx.font = "9px Poppins, Segoe UI, sans-serif";
      ctx.fillText("HOLD · 0x", s00.x + 8, panes.bot.y0 + 18);
    } else {
      ctx.beginPath();
      ctx.moveTo(s00.x, s00.y);
      for (var si = 0; si < sp.samples.length; si++) {
        var spt = toPanePx(sp.samples[si].t, sp.samples[si].speed, panes.bot, sBounds);
        ctx.lineTo(spt.x, spt.y);
      }
      ctx.lineTo(s10.x, s10.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(245, 158, 11, 0.16)";
      ctx.fill();

      ctx.save();
      ctx.strokeStyle = speedColor;
      ctx.lineWidth = Math.max(1.8, thickness - 0.3);
      ctx.beginPath();
      for (var sj = 0; sj < sp.samples.length; sj++) {
        var spt2 = toPanePx(sp.samples[sj].t, sp.samples[sj].speed, panes.bot, sBounds);
        if (sj === 0) ctx.moveTo(spt2.x, spt2.y);
        else ctx.lineTo(spt2.x, spt2.y);
      }
      ctx.stroke();
      ctx.restore();

      if (state.curve.type === "bezier") {
        var sh = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
        var outPt = toPanePx(sh.outInfluence, clamp(Math.abs(sh.outSlope), 0, maxSpd), panes.bot, sBounds);
        var inPt = toPanePx(1 - sh.inInfluence, clamp(Math.abs(sh.inSlope), 0, maxSpd), panes.bot, sBounds);
        ctx.strokeStyle = colors.muted;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(s00.x, s00.y);
        ctx.lineTo(outPt.x, outPt.y);
        ctx.moveTo(s10.x, s10.y);
        ctx.lineTo(inPt.x, inPt.y);
        ctx.stroke();
        drawHandle(ctx, outPt.x, outPt.y, 5, speedColor, colors.text, Boolean(state.selectedHandles.p1));
        drawHandle(ctx, inPt.x, inPt.y, 5, colors.accent, colors.text, Boolean(state.selectedHandles.p2));
      }
    }

    drawMarqueeBox(ctx, colors);

    // Synchronized live preview dots on BOTH panes
    if (state.previewActiveT !== null) {
      var pvY = curveEngine.evaluateCurve(state.curve, state.previewActiveT);
      var pvTop = toPanePx(state.previewActiveT, pvY, panes.top, vBounds);
      drawHandle(ctx, pvTop.x, pvTop.y, 4, colors.warning || "#fbbf24", colors.text, false);
      var pIdx = clamp(Math.round(state.previewActiveT * (sp.samples.length - 1)), 0, sp.samples.length - 1);
      var pvBot = toPanePx(sp.samples[pIdx].t, sp.samples[pIdx].speed, panes.bot, sBounds);
      drawHandle(ctx, pvBot.x, pvBot.y, 4, colors.warning || "#fbbf24", colors.text, false);
    }

    ctx.fillStyle = speedColor;
    ctx.fillText("Velocidade (pico " + sp.maxSpeed.toFixed(1) + "x)", PAD_X, panes.mid + 10);
    ctx.fillStyle = colors.muted;
    ctx.textAlign = "right";
    ctx.fillText(maxSpd.toFixed(1) + "x", PAD_X - 4, panes.bot.y0 + 7);
    ctx.fillText("0x", PAD_X - 4, s00.y + 3);
    ctx.textAlign = "left";
    ctx.fillText("100%", s10.x - 18, geom.h - 16);
  }

  function drawGraph() {
    updateActiveSpanPill();
    var wrap = document.getElementById("aq-graph-wrap");
    if (wrap && wrap.classList) {
      wrap.classList.toggle("is-dual", state.mode === "dual");
    }
    var canvas = document.getElementById("aq-canvas");
    if (!canvas) return;
    var geom = getCanvasRect(canvas);
    var dpr = ((typeof window.devicePixelRatio === "number" && window.devicePixelRatio > 0) ? window.devicePixelRatio : 1) * geom.scale;
    if (canvas.width !== Math.round(geom.w * dpr) || canvas.height !== Math.round(geom.h * dpr)) {
      canvas.width = Math.round(geom.w * dpr);
      canvas.height = Math.round(geom.h * dpr);
    }
    var ctx = canvas.getContext ? canvas.getContext("2d") : null;
    if (!ctx) return;
    if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, geom.w, geom.h);

    var colors = state.themeColors;
    var hintEl = document.getElementById("aq-graph-hint");
    var thickness = Number(state.config.curveThickness) || 2.6;

    if (state.mode === "dual") {
      drawDualGraph(ctx, geom, colors, thickness);
      if (hintEl) {
        hintEl.textContent = isHoldModeActive()
          ? "Modo Hold (2kf) ativo · escolha outra curva ou arraste p/ sair"
          : (bothHandlesSelected()
            ? "2 alças vinculadas · arraste em qualquer gráfico"
            : "Duplo sincronizado: arraste alças em Valor ou Velocidade");
      }
      return;
    }

    if (state.mode === "speed") {
      drawSpeedGraph(ctx, geom, colors, thickness);
      if (hintEl) {
        hintEl.textContent = isHoldModeActive()
          ? "Modo Hold (2kf) ativo · escolha outra curva ou arraste p/ sair"
          : (bothHandlesSelected()
            ? "2 alças vinculadas · arraste p/ acelerar/desacelerar"
            : (state.config.clampGraphBounds
              ? "Snap Limites ON · caixa p/ selecionar 2 alças"
              : "Arraste alças ou caixa p/ selecionar 2 (Shift = 5%)"));
      }
      return;
    }

    var bounds = getValueYBounds();
    var p00 = toPx(0, 0, geom, bounds);
    var p11 = toPx(1, 1, geom, bounds);

    ctx.fillStyle = "rgba(255, 255, 255, 0.02)";
    ctx.fillRect(p00.x, p11.y, p11.x - p00.x, p00.y - p11.y);

    if (!state.config.clampGraphBounds && bounds.maxY > 1.01) {
      ctx.fillStyle = "rgba(251, 191, 36, 0.04)";
      ctx.fillRect(p00.x, PAD_TOP, p11.x - p00.x, p11.y - PAD_TOP);
    }
    if (!state.config.clampGraphBounds && bounds.minY < -0.01) {
      ctx.fillStyle = "rgba(251, 191, 36, 0.04)";
      ctx.fillRect(p00.x, p00.y, p11.x - p00.x, geom.h - PAD_BOT - p00.y);
    }

    drawGrid(ctx, p00, p11, geom, bounds, colors);

    // Highlight crisp boundary lines when Snap Limites is ON
    if (state.config.clampGraphBounds) {
      ctx.save();
      ctx.strokeStyle = colors.accent;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p11.x, p00.y);
      ctx.moveTo(p00.x, p11.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.stroke();
      ctx.restore();
    }

    // Diagonal linear reference
    ctx.save();
    if (ctx.setLineDash) ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(154, 164, 181, 0.24)";
    ctx.beginPath();
    ctx.moveTo(p00.x, p00.y);
    ctx.lineTo(p11.x, p11.y);
    ctx.stroke();
    ctx.restore();

    // Ghost curve showing REAL inspected keyframes of the active span
    var activeSpan = getActiveSpan();
    if (activeSpan && activeSpan.rawGhost && activeSpan.rawGhost.length >= 2) {
      ctx.save();
      if (ctx.setLineDash) ctx.setLineDash([2, 3]);
      ctx.strokeStyle = "rgba(248, 250, 252, 0.36)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (var gi = 0; gi < activeSpan.rawGhost.length; gi++) {
        var gp = toPx(activeSpan.rawGhost[gi].t, activeSpan.rawGhost[gi].y, geom, bounds);
        if (gi === 0) ctx.moveTo(gp.x, gp.y);
        else ctx.lineTo(gp.x, gp.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Optional speed overlay (skip while previewing flat Hold step)
    var valHoldActive = isHoldModeActive();
    if (!valHoldActive && state.config.showSpeedOverlay) {
      var spData = curveEngine.sampleSpeedCurve(state.curve, 64);
      var peak = spData.maxSpeed || 1;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      for (var si = 0; si < spData.samples.length; si++) {
        var spt = spData.samples[si];
        var sn = toPx(spt.t, (spt.speed / peak) * 0.45, geom, bounds);
        ctx.lineTo(sn.x, sn.y);
      }
      ctx.lineTo(p11.x, p00.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(107, 56, 163, 0.14)";
      ctx.fill();
      ctx.restore();
    }

    if (valHoldActive) {
      var vHoldCol = colors.warning || "#fbbf24";
      var p10Hold = toPx(1, 0, geom, bounds);
      ctx.save();
      ctx.strokeStyle = vHoldCol;
      ctx.lineWidth = Math.max(2.4, thickness);
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10Hold.x, p10Hold.y);
      ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p10Hold.x, p10Hold.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.stroke();
      ctx.restore();
      drawSquareNode(ctx, p00.x, p00.y, 5, vHoldCol, colors.text);
      drawSquareNode(ctx, p11.x, p11.y, 5, vHoldCol, colors.text);
      ctx.fillStyle = vHoldCol;
      ctx.font = "9.5px Poppins, Segoe UI, sans-serif";
      ctx.fillText("HOLD · DEGRAU (2kf)", p00.x + 10, p11.y + 16);
      if (hintEl) hintEl.textContent = "Modo Hold (2kf) ativo · escolha outra curva p/ sair";
    } else {
      // Main curve stroke
      var samples = curveEngine.sampleCurve(state.curve, 96);
      ctx.save();
      if (state.config.curveStyle === "glow") {
        ctx.shadowColor = colors.accent;
        ctx.shadowBlur = 10;
      }
      ctx.strokeStyle = buildCurveStroke(ctx, p00, p11, colors);
      ctx.lineWidth = thickness;
      ctx.beginPath();
      for (var i = 0; i < samples.length; i++) {
        var ptPx = toPx(samples[i].t, samples[i].y, geom, bounds);
        if (i === 0) ctx.moveTo(ptPx.x, ptPx.y);
        else ctx.lineTo(ptPx.x, ptPx.y);
      }
      ctx.stroke();
      ctx.restore();

      // Handles
      if (state.curve.type === "bezier") {
        var h1 = toPx(state.curve.x1, state.curve.y1, geom, bounds);
        var h2 = toPx(state.curve.x2, state.curve.y2, geom, bounds);
        ctx.strokeStyle = colors.muted;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p00.x, p00.y);
        ctx.lineTo(h1.x, h1.y);
        ctx.moveTo(p11.x, p11.y);
        ctx.lineTo(h2.x, h2.y);
        ctx.stroke();
        drawHandle(ctx, h1.x, h1.y, 6, colors.accent, colors.text, Boolean(state.selectedHandles.p1));
        drawHandle(ctx, h2.x, h2.y, 6, colors.accent2, colors.text, Boolean(state.selectedHandles.p2));
        if (hintEl) {
          hintEl.textContent = bothHandlesSelected()
            ? "2 alças vinculadas · arraste p/ acelerar/desacelerar"
            : (state.config.clampGraphBounds
              ? "Snap Limites ON · caixa p/ selecionar 2 alças"
              : "Arraste P1 / P2 ou caixa p/ selecionar 2 (Shift = 5%)");
        }
      } else if (state.curve.type === "multipoint" && state.curve.points) {
        var pts = state.curve.points;
        for (var mp = 0; mp < pts.length; mp++) {
          var anchor = pts[mp];
          var ap = toPx(anchor.x, anchor.y, geom, bounds);
          if (mp > 0) {
            var hpIn = toPx(anchor.inX, anchor.inY, geom, bounds);
            ctx.strokeStyle = "rgba(154, 164, 181, 0.55)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(ap.x, ap.y);
            ctx.lineTo(hpIn.x, hpIn.y);
            ctx.stroke();
            drawHandle(ctx, hpIn.x, hpIn.y, 4, colors.accent2, colors.muted, false);
          }
          if (mp < pts.length - 1) {
            var hpOut = toPx(anchor.outX, anchor.outY, geom, bounds);
            ctx.strokeStyle = "rgba(154, 164, 181, 0.55)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(ap.x, ap.y);
            ctx.lineTo(hpOut.x, hpOut.y);
            ctx.stroke();
            drawHandle(ctx, hpOut.x, hpOut.y, 4, colors.accent, colors.muted, false);
          }
          drawSquareNode(ctx, ap.x, ap.y, mp === 0 || mp === pts.length - 1 ? 5 : 6, colors.text, colors.accent);
        }
        if (hintEl) hintEl.textContent = "Clique duplo p/ adicionar · Botão direito p/ remover";
      } else {
        drawSquareNode(ctx, p00.x, p00.y, 4, colors.text, colors.accent);
        drawSquareNode(ctx, p11.x, p11.y, 4, colors.text, colors.accent);
        if (hintEl) hintEl.textContent = curveEngine.describeCurve(state.curve);
      }
    }

    // Marquee selection box
    drawMarqueeBox(ctx, colors);

    // Live preview dot along curve (only when preview is actively playing)
    if (state.previewActiveT !== null) {
      var prevY = curveEngine.evaluateCurve(state.curve, state.previewActiveT);
      var prevPx = toPx(state.previewActiveT, prevY, geom, bounds);
      drawHandle(ctx, prevPx.x, prevPx.y, 4.5, colors.warning || "#fbbf24", colors.text, false);
    }

    ctx.fillStyle = colors.muted;
    ctx.font = "9.5px Poppins, Segoe UI, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("1.0", PAD_X - 4, p11.y + 3);
    ctx.fillText("0.0", PAD_X - 4, p00.y + 3);
    ctx.textAlign = "left";
    ctx.fillText("100%", p11.x - 18, geom.h - 10);
  }

  function drawMarqueeBox(ctx, colors) {
    if (!state.marquee) return;
    var x = Math.min(state.marquee.x0, state.marquee.x1);
    var y = Math.min(state.marquee.y0, state.marquee.y1);
    var w = Math.abs(state.marquee.x1 - state.marquee.x0);
    var h = Math.abs(state.marquee.y1 - state.marquee.y0);
    if (w < 2 && h < 2) return;
    ctx.save();
    ctx.fillStyle = "rgba(91, 154, 255, 0.14)";
    ctx.fillRect(x, y, w, h);
    if (ctx.setLineDash) ctx.setLineDash([4, 3]);
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  function drawSpeedGraph(ctx, geom, colors, thickness) {
    var sp = curveEngine.sampleSpeedCurve(state.curve, 96);
    var maxSpd = Math.max(2.0, sp.maxSpeed * 1.15);
    var bounds = { minY: 0, maxY: maxSpd };
    var p00 = toPx(0, 0, geom, bounds);
    var p10 = toPx(1, 0, geom, bounds);

    ctx.strokeStyle = colors.borderSoft;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var g = 0; g <= 4; g++) {
      var x = PAD_X + (g / 4) * geom.innerW;
      ctx.moveTo(x, PAD_TOP);
      ctx.lineTo(x, geom.h - PAD_BOT);
      var y = PAD_TOP + (g / 4) * geom.innerH;
      ctx.moveTo(PAD_X, y);
      ctx.lineTo(PAD_X + geom.innerW, y);
    }
    ctx.stroke();
    ctx.strokeStyle = colors.border;
    ctx.strokeRect(PAD_X, PAD_TOP, geom.innerW, geom.innerH);

    // Highlight 0x baseline when Snap Limites is ON
    if (state.config.clampGraphBounds) {
      ctx.save();
      ctx.strokeStyle = colors.accent;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10.x, p10.y);
      ctx.stroke();
      ctx.restore();
    }

    if (isHoldModeActive()) {
      var shHoldCol = colors.warning || "#fbbf24";
      ctx.save();
      ctx.strokeStyle = shHoldCol;
      ctx.lineWidth = Math.max(2.2, thickness);
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10.x, p10.y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = shHoldCol;
      ctx.font = "9.5px Poppins, Segoe UI, sans-serif";
      ctx.fillText("HOLD · 0x", p00.x + 10, PAD_TOP + 20);
      ctx.fillStyle = colors.muted;
      ctx.textAlign = "right";
      ctx.fillText("0x", PAD_X - 4, p00.y + 3);
      ctx.textAlign = "left";
      return;
    }

    ctx.beginPath();
    ctx.moveTo(p00.x, p00.y);
    for (var i = 0; i < sp.samples.length; i++) {
      var pt = toPx(sp.samples[i].t, sp.samples[i].speed, geom, bounds);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.lineTo(p10.x, p10.y);
    ctx.closePath();
    ctx.fillStyle = "rgba(91, 154, 255, 0.16)";
    ctx.fill();

    ctx.save();
    if (state.config.curveStyle === "glow") {
      ctx.shadowColor = colors.accent;
      ctx.shadowBlur = 10;
    }
    ctx.strokeStyle = buildCurveStroke(ctx, p00, p10, colors);
    ctx.lineWidth = thickness;
    ctx.beginPath();
    for (var j = 0; j < sp.samples.length; j++) {
      var pt2 = toPx(sp.samples[j].t, sp.samples[j].speed, geom, bounds);
      if (j === 0) ctx.moveTo(pt2.x, pt2.y);
      else ctx.lineTo(pt2.x, pt2.y);
    }
    ctx.stroke();
    ctx.restore();

    var bez = state.curve.type === "bezier"
      ? state.curve
      : { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
    var sh = curveEngine.bezierToSpeedHandles(bez.x1, bez.y1, bez.x2, bez.y2);
    var outPt = toPx(sh.outInfluence, clamp(Math.abs(sh.outSlope), 0, maxSpd), geom, bounds);
    var inPt = toPx(1 - sh.inInfluence, clamp(Math.abs(sh.inSlope), 0, maxSpd), geom, bounds);

    ctx.strokeStyle = colors.muted;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(p00.x, p00.y);
    ctx.lineTo(outPt.x, outPt.y);
    ctx.moveTo(p10.x, p10.y);
    ctx.lineTo(inPt.x, inPt.y);
    ctx.stroke();

    drawHandle(ctx, outPt.x, outPt.y, 6, colors.accent, colors.text, Boolean(state.selectedHandles.p1));
    drawHandle(ctx, inPt.x, inPt.y, 6, colors.accent2, colors.text, Boolean(state.selectedHandles.p2));

    drawMarqueeBox(ctx, colors);

    // Live preview dot along speed curve (only while preview is actively playing)
    if (state.previewActiveT !== null) {
      var sIdx = clamp(Math.round(state.previewActiveT * (sp.samples.length - 1)), 0, sp.samples.length - 1);
      var sPt = toPx(sp.samples[sIdx].t, sp.samples[sIdx].speed, geom, bounds);
      drawHandle(ctx, sPt.x, sPt.y, 4.5, colors.warning || "#fbbf24", colors.text, false);
    }

    ctx.fillStyle = colors.muted;
    ctx.font = "9.5px Poppins, Segoe UI, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(maxSpd.toFixed(1) + "x", PAD_X - 4, PAD_TOP + 6);
    ctx.fillText("0x", PAD_X - 4, p00.y + 3);
    ctx.textAlign = "left";
  }

  function drawHandle(ctx, x, y, r, fill, stroke, isSelected) {
    if (isSelected) {
      ctx.beginPath();
      ctx.arc(x, y, r + 4, 0, Math.PI * 2);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }

  function drawSquareNode(ctx, x, y, half, fill, stroke) {
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.fillRect(x - half, y - half, half * 2, half * 2);
    ctx.strokeRect(x - half, y - half, half * 2, half * 2);
  }

  // ---- Graph Pointer Interaction ----
  function hitDist(ax, ay, bx, by) {
    var dx = ax - bx;
    var dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function getPointerPos(canvas, evt) {
    var rect = canvas.getBoundingClientRect();
    var scale = getCanvasRect(canvas).scale;
    return { x: (evt.clientX - rect.left) / scale, y: (evt.clientY - rect.top) / scale };
  }

  function bindCanvasEvents() {
    var canvas = document.getElementById("aq-canvas");
    if (!canvas) return;

    canvas.addEventListener("pointerdown", function (evt) {
      if (evt.button === 2) return;
      var pos = getPointerPos(canvas, evt);
      var geom = getCanvasRect(canvas);
      state.dragStartSnapshot = captureCurveSnapshot();
      state.marquee = null;

      if (state.mode === "dual") {
        if (state.curve.type !== "bezier") {
          state.curve = { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
        }
        var dPanes = getDualPaneGeoms(geom);
        if (pos.y <= dPanes.mid) {
          var dbBounds = getValueYBounds();
          var dh1 = toPanePx(state.curve.x1, state.curve.y1, dPanes.top, dbBounds);
          var dh2 = toPanePx(state.curve.x2, state.curve.y2, dPanes.top, dbBounds);
          var dHit1 = hitDist(pos.x, pos.y, dh1.x, dh1.y) <= 14;
          var dHit2 = hitDist(pos.x, pos.y, dh2.x, dh2.y) <= 14;
          var dbv0 = fromPanePx(pos.x, pos.y, dPanes.top, dbBounds);
          if (dHit1 || dHit2) {
            if (evt.shiftKey) {
              if (dHit1) state.selectedHandles.p1 = !state.selectedHandles.p1;
              else state.selectedHandles.p2 = !state.selectedHandles.p2;
              syncGraphToolbarUI(); drawGraph(); return;
            }
            if (bothHandlesSelected()) {
              state.drag = {
                kind: "bez-both",
                lead: dHit1 ? "p1" : "p2",
                startCurve: { x1: state.curve.x1, y1: state.curve.y1, x2: state.curve.x2, y2: state.curve.y2 },
                startVal: dbv0,
                bounds: dbBounds,
                pane: dPanes.top
              };
            } else {
              state.selectedHandles = { p1: dHit1, p2: dHit2 };
              state.drag = { kind: dHit1 ? "bez-1" : "bez-2", bounds: dbBounds, pane: dPanes.top };
              syncGraphToolbarUI(); drawGraph();
            }
          } else {
            state.marquee = { x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y, bounds: dbBounds, paneKind: "top", pane: dPanes.top };
            if (!evt.shiftKey) { state.selectedHandles = { p1: false, p2: false }; syncGraphToolbarUI(); }
            drawGraph();
          }
        } else {
          var dSp = curveEngine.sampleSpeedCurve(state.curve, 64);
          var dMaxSpd = Math.max(2.0, dSp.maxSpeed * 1.15);
          var dsBounds = { minY: 0, maxY: dMaxSpd };
          var dSh = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
          var dOutPt = toPanePx(dSh.outInfluence, clamp(Math.abs(dSh.outSlope), 0, dMaxSpd), dPanes.bot, dsBounds);
          var dInPt = toPanePx(1 - dSh.inInfluence, clamp(Math.abs(dSh.inSlope), 0, dMaxSpd), dPanes.bot, dsBounds);
          var dHitOut = hitDist(pos.x, pos.y, dOutPt.x, dOutPt.y) <= 14;
          var dHitIn = hitDist(pos.x, pos.y, dInPt.x, dInPt.y) <= 14;
          var dsv0 = fromPanePx(pos.x, pos.y, dPanes.bot, dsBounds);
          if (dHitOut || dHitIn) {
            if (evt.shiftKey) {
              if (dHitOut) state.selectedHandles.p1 = !state.selectedHandles.p1;
              else state.selectedHandles.p2 = !state.selectedHandles.p2;
              syncGraphToolbarUI(); drawGraph(); return;
            }
            if (bothHandlesSelected()) {
              state.drag = { kind: "speed-both", lead: dHitOut ? "out" : "in", startSh: Object.assign({}, dSh), startT: dsv0.t, startY: dsv0.y, maxSpd: dMaxSpd, pane: dPanes.bot };
            } else {
              state.selectedHandles = { p1: dHitOut, p2: dHitIn };
              state.drag = { kind: dHitOut ? "speed-out" : "speed-in", maxSpd: dMaxSpd, pane: dPanes.bot };
              syncGraphToolbarUI(); drawGraph();
            }
          } else {
            state.marquee = { x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y, maxSpd: dMaxSpd, paneKind: "bot", pane: dPanes.bot };
            if (!evt.shiftKey) { state.selectedHandles = { p1: false, p2: false }; syncGraphToolbarUI(); }
            drawGraph();
          }
        }
      } else if (state.mode === "speed") {
        if (state.curve.type !== "bezier") {
          state.curve = { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
        }
        var sp = curveEngine.sampleSpeedCurve(state.curve, 64);
        var maxSpd = Math.max(2.0, sp.maxSpeed * 1.15);
        var sBounds = { minY: 0, maxY: maxSpd };
        var sh = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
        var outPt = toPx(sh.outInfluence, clamp(Math.abs(sh.outSlope), 0, maxSpd), geom, sBounds);
        var inPt = toPx(1 - sh.inInfluence, clamp(Math.abs(sh.inSlope), 0, maxSpd), geom, sBounds);
        var hitOut = hitDist(pos.x, pos.y, outPt.x, outPt.y) <= 14;
        var hitIn = hitDist(pos.x, pos.y, inPt.x, inPt.y) <= 14;
        var sv0 = fromPx(pos.x, pos.y, geom, sBounds);

        if (hitOut || hitIn) {
          var leadSpeed = hitOut ? "out" : "in";
          if (evt.shiftKey) {
            if (hitOut) state.selectedHandles.p1 = !state.selectedHandles.p1;
            else state.selectedHandles.p2 = !state.selectedHandles.p2;
            syncGraphToolbarUI();
            drawGraph();
            return;
          }
          if (bothHandlesSelected()) {
            state.drag = { kind: "speed-both", lead: leadSpeed, startSh: Object.assign({}, sh), startT: sv0.t, startY: sv0.y, maxSpd: maxSpd };
          } else {
            state.selectedHandles = { p1: hitOut, p2: hitIn };
            state.drag = { kind: hitOut ? "speed-out" : "speed-in", maxSpd: maxSpd };
            syncGraphToolbarUI();
            drawGraph();
          }
        } else {
          state.marquee = { x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y, maxSpd: maxSpd };
          if (!evt.shiftKey) {
            state.selectedHandles = { p1: false, p2: false };
            syncGraphToolbarUI();
          }
          drawGraph();
        }
      } else if (state.curve.type === "bezier") {
        var bBounds = getValueYBounds();
        var h1 = toPx(state.curve.x1, state.curve.y1, geom, bBounds);
        var h2 = toPx(state.curve.x2, state.curve.y2, geom, bBounds);
        var hit1 = hitDist(pos.x, pos.y, h1.x, h1.y) <= 14;
        var hit2 = hitDist(pos.x, pos.y, h2.x, h2.y) <= 14;
        var bv0 = fromPx(pos.x, pos.y, geom, bBounds);

        if (hit1 || hit2) {
          if (evt.shiftKey) {
            if (hit1) state.selectedHandles.p1 = !state.selectedHandles.p1;
            else state.selectedHandles.p2 = !state.selectedHandles.p2;
            syncGraphToolbarUI();
            drawGraph();
            return;
          }
          if (bothHandlesSelected()) {
            state.drag = {
              kind: "bez-both",
              lead: hit1 ? "p1" : "p2",
              startCurve: { x1: state.curve.x1, y1: state.curve.y1, x2: state.curve.x2, y2: state.curve.y2 },
              startVal: bv0,
              bounds: bBounds
            };
          } else {
            state.selectedHandles = { p1: hit1, p2: hit2 };
            state.drag = { kind: hit1 ? "bez-1" : "bez-2", bounds: bBounds };
            syncGraphToolbarUI();
            drawGraph();
          }
        } else {
          state.marquee = { x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y, bounds: bBounds };
          if (!evt.shiftKey) {
            state.selectedHandles = { p1: false, p2: false };
            syncGraphToolbarUI();
          }
          drawGraph();
        }
      } else if (state.curve.type === "multipoint" && state.curve.points) {
        var mpBounds = getValueYBounds();
        var pts = state.curve.points;
        for (var i = 0; i < pts.length; i++) {
          if (i > 0) {
            var hpIn = toPx(pts[i].inX, pts[i].inY, geom, mpBounds);
            if (hitDist(pos.x, pos.y, hpIn.x, hpIn.y) <= 10) {
              state.drag = { kind: "mp-in", index: i, bounds: mpBounds };
              break;
            }
          }
          if (i < pts.length - 1) {
            var hpOut = toPx(pts[i].outX, pts[i].outY, geom, mpBounds);
            if (hitDist(pos.x, pos.y, hpOut.x, hpOut.y) <= 10) {
              state.drag = { kind: "mp-out", index: i, bounds: mpBounds };
              break;
            }
          }
        }
        if (!state.drag) {
          for (var j = 1; j < pts.length - 1; j++) {
            var ap = toPx(pts[j].x, pts[j].y, geom, mpBounds);
            if (hitDist(pos.x, pos.y, ap.x, ap.y) <= 12) {
              state.drag = { kind: "mp-anchor", index: j, bounds: mpBounds };
              break;
            }
          }
        }
      }

      if ((state.drag || state.marquee) && canvas.setPointerCapture) {
        try { canvas.setPointerCapture(evt.pointerId); } catch (_e) {}
      }
    });

    canvas.addEventListener("pointermove", function (evt) {
      var pos = getPointerPos(canvas, evt);
      var geom = getCanvasRect(canvas);

      if (state.marquee) {
        state.marquee.x1 = pos.x;
        state.marquee.y1 = pos.y;
        var minX = Math.min(state.marquee.x0, state.marquee.x1);
        var maxX = Math.max(state.marquee.x0, state.marquee.x1);
        var minY = Math.min(state.marquee.y0, state.marquee.y1);
        var maxY = Math.max(state.marquee.y0, state.marquee.y1);
        function insideBox(pt) {
          return pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
        }
        if ((state.mode === "speed" || state.marquee.paneKind === "bot") && state.curve.type === "bezier") {
          var sBoundsM = { minY: 0, maxY: state.marquee.maxSpd || 2.0 };
          var shM = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
          var outM = state.marquee.pane
            ? toPanePx(shM.outInfluence, clamp(Math.abs(shM.outSlope), 0, sBoundsM.maxY), state.marquee.pane, sBoundsM)
            : toPx(shM.outInfluence, clamp(Math.abs(shM.outSlope), 0, sBoundsM.maxY), geom, sBoundsM);
          var inM = state.marquee.pane
            ? toPanePx(1 - shM.inInfluence, clamp(Math.abs(shM.inSlope), 0, sBoundsM.maxY), state.marquee.pane, sBoundsM)
            : toPx(1 - shM.inInfluence, clamp(Math.abs(shM.inSlope), 0, sBoundsM.maxY), geom, sBoundsM);
          state.selectedHandles = { p1: insideBox(outM), p2: insideBox(inM) };
        } else if (state.curve.type === "bezier") {
          var bBoundsM = state.marquee.bounds || getValueYBounds();
          var h1M = state.marquee.pane
            ? toPanePx(state.curve.x1, state.curve.y1, state.marquee.pane, bBoundsM)
            : toPx(state.curve.x1, state.curve.y1, geom, bBoundsM);
          var h2M = state.marquee.pane
            ? toPanePx(state.curve.x2, state.curve.y2, state.marquee.pane, bBoundsM)
            : toPx(state.curve.x2, state.curve.y2, geom, bBoundsM);
          state.selectedHandles = { p1: insideBox(h1M), p2: insideBox(h2M) };
        }
        syncGraphToolbarUI();
        drawGraph();
        return;
      }

      if (!state.drag) return;
      var snap = evt.shiftKey ? 0.05 : 0;
      function maybeSnap(v) { return snap > 0 ? Math.round(v / snap) * snap : v; }

      if (state.drag.kind === "bez-1" || state.drag.kind === "bez-2") {
        var val = state.drag.pane
          ? fromPanePx(pos.x, pos.y, state.drag.pane, state.drag.bounds)
          : fromPx(pos.x, pos.y, geom, state.drag.bounds);
        var nx = round4(clamp(maybeSnap(val.t), 0, 1));
        var ny = round4(applyYClamp(maybeSnap(val.y)));
        if (state.drag.kind === "bez-1") {
          state.curve.x1 = nx;
          state.curve.y1 = ny;
        } else {
          state.curve.x2 = nx;
          state.curve.y2 = ny;
        }
      } else if (state.drag.kind === "bez-both") {
        var curVal = state.drag.pane
          ? fromPanePx(pos.x, pos.y, state.drag.pane, state.drag.bounds)
          : fromPx(pos.x, pos.y, geom, state.drag.bounds);
        var dx = curVal.t - state.drag.startVal.t;
        var dy = curVal.y - state.drag.startVal.y;
        var sc = state.drag.startCurve;
        if (state.drag.lead === "p1") {
          state.curve.x1 = round4(clamp(maybeSnap(sc.x1 + dx), 0, 1));
          state.curve.x2 = round4(clamp(maybeSnap(sc.x2 - dx), 0, 1));
          state.curve.y1 = round4(applyYClamp(maybeSnap(sc.y1 + dy)));
          state.curve.y2 = round4(applyYClamp(maybeSnap(sc.y2 - dy)));
        } else {
          state.curve.x2 = round4(clamp(maybeSnap(sc.x2 + dx), 0, 1));
          state.curve.x1 = round4(clamp(maybeSnap(sc.x1 - dx), 0, 1));
          state.curve.y2 = round4(applyYClamp(maybeSnap(sc.y2 + dy)));
          state.curve.y1 = round4(applyYClamp(maybeSnap(sc.y1 - dy)));
        }
      } else if (state.drag.kind === "speed-out" || state.drag.kind === "speed-in") {
        var sBounds = { minY: 0, maxY: state.drag.maxSpd };
        var sv = state.drag.pane
          ? fromPanePx(pos.x, pos.y, state.drag.pane, sBounds)
          : fromPx(pos.x, pos.y, geom, sBounds);
        var curSh = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
        if (state.drag.kind === "speed-out") {
          curSh.outInfluence = clamp(maybeSnap(sv.t), 0.05, 0.99);
          curSh.outSlope = state.config.clampGraphBounds ? 0 : clamp(sv.y, 0, 6);
        } else {
          curSh.inInfluence = clamp(maybeSnap(1 - sv.t), 0.05, 0.99);
          curSh.inSlope = state.config.clampGraphBounds ? 0 : clamp(sv.y, 0, 6);
        }
        state.curve = curveEngine.speedHandlesToBezier(curSh.outInfluence, curSh.outSlope, curSh.inInfluence, curSh.inSlope);
      } else if (state.drag.kind === "speed-both") {
        var sbBoth = { minY: 0, maxY: state.drag.maxSpd };
        var svB = state.drag.pane
          ? fromPanePx(pos.x, pos.y, state.drag.pane, sbBoth)
          : fromPx(pos.x, pos.y, geom, sbBoth);
        var dT = svB.t - state.drag.startT;
        var dY = svB.y - state.drag.startY;
        var dInf = state.drag.lead === "out" ? dT : -dT;
        var stSh = state.drag.startSh;
        var newOutInf = clamp(maybeSnap(stSh.outInfluence + dInf), 0.05, 0.99);
        var newInInf = clamp(maybeSnap(stSh.inInfluence + dInf), 0.05, 0.99);
        var newOutSlp = state.config.clampGraphBounds ? 0 : clamp(stSh.outSlope + dY, 0, 6);
        var newInSlp = state.config.clampGraphBounds ? 0 : clamp(stSh.inSlope + dY, 0, 6);
        state.curve = curveEngine.speedHandlesToBezier(newOutInf, newOutSlp, newInInf, newInSlp);
      } else if (state.curve.type === "multipoint" && state.curve.points) {
        var mp = fromPx(pos.x, pos.y, geom, state.drag.bounds);
        var pts = state.curve.points;
        var idx = state.drag.index;
        var p = pts[idx];
        if (p) {
          if (state.drag.kind === "mp-anchor" && idx > 0 && idx < pts.length - 1) {
            var minX = pts[idx - 1].x + 0.02;
            var maxX = pts[idx + 1].x - 0.02;
            var targetX = round4(clamp(maybeSnap(mp.t), minX, maxX));
            var targetY = round4(applyYClamp(maybeSnap(mp.y)));
            var mdx = targetX - p.x;
            var mdy = targetY - p.y;
            p.x = targetX;
            p.y = targetY;
            p.inX = round4(clamp(p.inX + mdx, pts[idx - 1].x, targetX));
            p.inY = round4(applyYClamp(p.inY + mdy));
            p.outX = round4(clamp(p.outX + mdx, targetX, pts[idx + 1].x));
            p.outY = round4(applyYClamp(p.outY + mdy));
          } else if (state.drag.kind === "mp-in" && idx > 0) {
            p.inX = round4(clamp(mp.t, pts[idx - 1].x, p.x));
            p.inY = round4(applyYClamp(mp.y));
          } else if (state.drag.kind === "mp-out" && idx < pts.length - 1) {
            p.outX = round4(clamp(mp.t, p.x, pts[idx + 1].x));
            p.outY = round4(applyYClamp(mp.y));
          }
        }
      }
      exitNativeHoldIfNeeded(state.curve.type === "multipoint");
      state.activePresetMeta = null;
      syncParamInputsFromCurve();
      drawGraph();
    });

    canvas.addEventListener("pointerup", function () {
      if (state.marquee) {
        state.marquee = null;
        syncGraphToolbarUI();
        drawGraph();
      }
      if (state.drag) {
        if (state.dragStartSnapshot && !snapshotsEqual(state.dragStartSnapshot, captureCurveSnapshot())) {
          pushHistorySnapshot(state.dragStartSnapshot);
        }
        triggerPreviewBurst();
      }
      state.drag = null;
      state.dragStartSnapshot = null;
    });
    canvas.addEventListener("pointercancel", function () {
      state.marquee = null;
      state.drag = null;
      state.dragStartSnapshot = null;
      drawGraph();
    });

    canvas.addEventListener("dblclick", function (evt) {
      if (state.mode !== "multipoint" || state.curve.type !== "multipoint") return;
      if (state.curve.points.length >= curveEngine.MAX_MULTIPOINT_ANCHORS) {
        setStatus("Máximo de " + curveEngine.MAX_MULTIPOINT_ANCHORS + " pontos atingido.", "warn");
        return;
      }
      pushHistorySnapshot(captureCurveSnapshot());
      var pos = getPointerPos(canvas, evt);
      var geom = getCanvasRect(canvas);
      var bounds = getValueYBounds();
      var v = fromPx(pos.x, pos.y, geom, bounds);
      var nx = round4(clamp(v.t, 0.03, 0.97));
      var ny = round4(clamp(v.y, -2, 3));
      state.curve.points.push({
        x: nx,
        y: ny,
        inX: round4(Math.max(0, nx - 0.08)),
        inY: ny,
        outX: round4(Math.min(1, nx + 0.08)),
        outY: ny
      });
      var valid = curveEngine.validateCurve(state.curve);
      if (valid.ok) state.curve = valid.value;
      exitNativeHoldIfNeeded(true);
      renderParamControls();
      drawGraph();
      triggerPreviewBurst();
    });

    canvas.addEventListener("contextmenu", function (evt) {
      if (state.mode !== "multipoint" || state.curve.type !== "multipoint") return;
      evt.preventDefault();
      var pts = state.curve.points;
      if (pts.length <= 3) {
        setStatus("Multi-Ponto precisa de pelo menos 3 pontos.", "warn");
        return;
      }
      var pos = getPointerPos(canvas, evt);
      var geom = getCanvasRect(canvas);
      var bounds = getValueYBounds();
      for (var i = 1; i < pts.length - 1; i++) {
        var ap = toPx(pts[i].x, pts[i].y, geom, bounds);
        if (hitDist(pos.x, pos.y, ap.x, ap.y) <= 14) {
          pushHistorySnapshot(captureCurveSnapshot());
          pts.splice(i, 1);
          exitNativeHoldIfNeeded(true);
          renderParamControls();
          drawGraph();
          setStatus("Ponto removido.", "ok");
          break;
        }
      }
    });
  }

  // ---- Dynamic Curve Parameter Controls ----
  var MODE_LABELS = { bezier: "Bézier", speed: "Velocidade", dual: "Valor + Velocidade", multipoint: "Multi-Ponto", back: "Back", bounce: "Bounce", elastic: "Elastic" };

  /** Estas curvas só se ajustam pelos valores: neles a gaveta "Valores exatos" abre sozinha. */
  function modeNeedsValues() {
    return state.mode !== "bezier" && state.mode !== "speed" && state.mode !== "dual";
  }

  function syncModeUI() {
    Array.prototype.forEach.call(document.querySelectorAll(".aq-mode-btn"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-mode") === state.mode);
    });
    var current = document.getElementById("aq-mode-current");
    if (current) current.textContent = MODE_LABELS[state.mode] || "Bézier";
    var values = document.getElementById("aq-values");
    if (values) values.open = modeNeedsValues() || Boolean(state.config.valuesOpen);
    fitScreen();
  }

  var ZOOM_MIN = 0.6;
  var ZOOM_MAX = 1.4;
  var ZOOM_AUTO_MIN = 0.7;

  function clampZoom(z) {
    return Math.round(clamp(Number(z) || 1, ZOOM_MIN, ZOOM_MAX) * 20) / 20;
  }

  /** Aplica um tamanho de tela e escolhe a disposição: em painel largo e baixo, controles ao lado do gráfico. */
  function setScreenZoom(z) {
    var shell = document.getElementById("aq-shell");
    if (!shell || !shell.style || typeof shell.style.setProperty !== "function") return;
    state.uiZoomNow = z;
    shell.style.setProperty("--aq-zoom", String(z));
    var w = (Number(window.innerWidth) || 520) / z;
    var h = (Number(window.innerHeight) || 680) / z;
    shell.classList.toggle("is-narrow", w <= 460);
    shell.classList.toggle("is-side", w >= 560 && h < 620);
  }

  /** No automático, usa o maior tamanho em que o gráfico e os controles aparecem juntos. */
  function fitScreen() {
    var auto = !state.config.uiZoom;
    var card = document.getElementById("aq-graph-card");
    var bar = document.getElementById("aq-bar");
    var shell = document.getElementById("aq-shell");
    if (!auto) {
      setScreenZoom(clampZoom(state.config.uiZoom));
    } else if (state.activeTab === "graph" && card && bar && shell && card.offsetHeight && bar.offsetHeight) {
      for (var z = 1; z >= ZOOM_AUTO_MIN - 0.001; z = Math.round((z - 0.05) * 100) / 100) {
        setScreenZoom(z);
        // offsetTop e offsetHeight ignoram a escala e a rolagem
        if (card.offsetTop + card.offsetHeight <= shell.clientHeight - bar.offsetHeight) break;
      }
      if (z < ZOOM_AUTO_MIN - 0.001) setScreenZoom(ZOOM_AUTO_MIN);
    } else if (!state.uiZoomNow) {
      setScreenZoom(1);
    }
    var label = document.getElementById("btn-zoom-auto");
    if (label) {
      label.textContent = auto ? "Auto" : Math.round(clampZoom(state.config.uiZoom) * 100) + "%";
      label.classList.toggle("is-active", auto);
    }
  }

  function stepZoom(delta) {
    saveAquinasPatch({ uiZoom: clampZoom((state.uiZoomNow || 1) + delta) }, false);
    fitScreen();
    drawGraph();
  }

  function setMode(mode, skipHistory) {
    if (!skipHistory && mode !== state.mode) {
      pushHistorySnapshot(captureCurveSnapshot());
    }
    state.mode = mode;
    syncModeUI();
    if (mode === "dual" || mode === "bezier" || mode === "speed") {
      if (state.curve.type !== "bezier") {
        state.curve = { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
      }
    } else if (mode === "multipoint") {
      if (state.curve.type !== "multipoint") {
        state.curve = { type: "multipoint", points: curveEngine.defaultMultipoint() };
      }
    } else if (mode === "back") {
      if (state.curve.type !== "back") {
        state.curve = { type: "back", direction: "out", overshoot: 1.70158 };
      }
    } else if (mode === "bounce") {
      if (state.curve.type !== "bounce") {
        state.curve = { type: "bounce", direction: "out", bounces: 3, decay: 0.45 };
      }
    } else if (mode === "elastic") {
      if (state.curve.type !== "elastic") {
        state.curve = { type: "elastic", direction: "out", amplitude: 1.0, period: 0.3 };
      }
    }
    exitNativeHoldIfNeeded(isComplexCurveType(mode));
    renderParamControls();
    drawGraph();
    syncGraphToolbarUI();
    updatePrfpsetCurveWarning();
    triggerPreviewBurst();
  }

  function loadCurveIntoEditor(curve, presetMeta, silentBurst, skipHistory) {
    var checked = curveEngine.validateCurve(curve);
    if (!checked.ok) return;
    if (!skipHistory && JSON.stringify(checked.value) !== JSON.stringify(state.curve)) {
      pushHistorySnapshot(captureCurveSnapshot());
    }
    var isPassiveSync = Boolean(silentBurst && skipHistory);
    if (!isPassiveSync) {
      exitNativeHoldIfNeeded(isComplexCurveType(checked.value.type));
    }
    state.curve = JSON.parse(JSON.stringify(checked.value));
    state.activePresetMeta = presetMeta || null;
    if (state.curve.type === "linear") {
      state.mode = (state.mode === "dual" || state.mode === "speed") ? state.mode : "bezier";
    } else if (state.curve.type === "bezier") {
      state.mode = (state.mode === "dual" || state.mode === "speed") ? state.mode : "bezier";
    } else {
      state.mode = state.curve.type;
    }
    syncModeUI();
    renderParamControls();
    drawGraph();
    syncGraphToolbarUI();
    updatePrfpsetCurveWarning();
    if (!silentBurst) triggerPreviewBurst();
  }

  function renderParamControls() {
    var box = document.getElementById("aq-param-controls");
    if (!box) return;

    if (state.mode === "speed" && state.curve.type === "bezier") {
      var sh = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
      var outPct = clamp(Math.round(sh.outInfluence * 100), 1, 100);
      var inPct = clamp(Math.round(sh.inInfluence * 100), 1, 100);
      box.innerHTML =
        "<div class=\"aq-controls-grid\">" +
        "<label class=\"aq-field\">Saída (%)<input id=\"p-out-pct\" class=\"ttm-input\" type=\"number\" step=\"1\" min=\"1\" max=\"100\" value=\"" + outPct + "\"/></label>" +
        "<label class=\"aq-field\">Vel. Saída<input id=\"p-out-slp\" class=\"ttm-input\" type=\"number\" step=\"0.1\" min=\"0\" max=\"6\" value=\"" + sh.outSlope.toFixed(2) + "\"/></label>" +
        "<label class=\"aq-field\">Entrada (%)<input id=\"p-in-pct\" class=\"ttm-input\" type=\"number\" step=\"1\" min=\"1\" max=\"100\" value=\"" + inPct + "\"/></label>" +
        "<label class=\"aq-field\">Vel. Entrada<input id=\"p-in-slp\" class=\"ttm-input\" type=\"number\" step=\"0.1\" min=\"0\" max=\"6\" value=\"" + sh.inSlope.toFixed(2) + "\"/></label>" +
        "</div>";
      ["p-out-pct", "p-out-slp", "p-in-pct", "p-in-slp"].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        el.addEventListener("input", function () {
          recordBurstEditHistory();
          var elOutPct = document.getElementById("p-out-pct");
          var elOutSlp = document.getElementById("p-out-slp");
          var elInPct = document.getElementById("p-in-pct");
          var elInSlp = document.getElementById("p-in-slp");
          var nextOutPct = clamp(parseFloat(elOutPct.value) || 1, 1, 100);
          var nextInPct = clamp(parseFloat(elInPct.value) || 1, 1, 100);
          var nextOutSlp = state.config.clampGraphBounds ? 0 : clamp(parseFloat(elOutSlp.value) || 0, 0, 6);
          var nextInSlp = state.config.clampGraphBounds ? 0 : clamp(parseFloat(elInSlp.value) || 0, 0, 6);

          if (bothHandlesSelected()) {
            if (id === "p-out-pct") { nextInPct = nextOutPct; elInPct.value = String(Math.round(nextOutPct)); }
            else if (id === "p-in-pct") { nextOutPct = nextInPct; elOutPct.value = String(Math.round(nextInPct)); }
            else if (id === "p-out-slp") { nextInSlp = nextOutSlp; elInSlp.value = nextOutSlp.toFixed(2); }
            else if (id === "p-in-slp") { nextOutSlp = nextInSlp; elOutSlp.value = nextInSlp.toFixed(2); }
          }
          state.curve = curveEngine.speedHandlesToBezier(
            nextOutPct / 100,
            nextOutSlp,
            nextInPct / 100,
            nextInSlp
          );
          exitNativeHoldIfNeeded(false);
          state.activePresetMeta = null;
          drawGraph();
          triggerPreviewBurst();
        });
      });
      return;
    }

    if (state.curve.type === "bezier" || state.curve.type === "linear") {
      var bx1 = state.curve.type === "bezier" ? state.curve.x1 : 0;
      var by1 = state.curve.type === "bezier" ? state.curve.y1 : 0;
      var bx2 = state.curve.type === "bezier" ? state.curve.x2 : 1;
      var by2 = state.curve.type === "bezier" ? state.curve.y2 : 1;
      var x1Pct = clamp(Math.round(bx1 * 100), 0, 100);
      var x2Pct = clamp(Math.round((1 - bx2) * 100), 0, 100);
      var yMin = state.config.clampGraphBounds ? "0" : "-2";
      var yMax = state.config.clampGraphBounds ? "1" : "3";
      box.innerHTML =
        "<div class=\"aq-controls-grid\">" +
        "<label class=\"aq-field\">Saída (%)<input id=\"p-x1-pct\" class=\"ttm-input\" type=\"number\" step=\"1\" min=\"0\" max=\"100\" value=\"" + x1Pct + "\"/></label>" +
        "<label class=\"aq-field\">Y1<input id=\"p-y1\" class=\"ttm-input\" type=\"number\" step=\"0.05\" min=\"" + yMin + "\" max=\"" + yMax + "\" value=\"" + by1.toFixed(2) + "\"/></label>" +
        "<label class=\"aq-field\">Entrada (%)<input id=\"p-x2-pct\" class=\"ttm-input\" type=\"number\" step=\"1\" min=\"0\" max=\"100\" value=\"" + x2Pct + "\"/></label>" +
        "<label class=\"aq-field\">Y2<input id=\"p-y2\" class=\"ttm-input\" type=\"number\" step=\"0.05\" min=\"" + yMin + "\" max=\"" + yMax + "\" value=\"" + by2.toFixed(2) + "\"/></label>" +
        "</div>";
      ["p-x1-pct", "p-y1", "p-x2-pct", "p-y2"].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        el.addEventListener("input", function () {
          recordBurstEditHistory();
          var elX1Pct = document.getElementById("p-x1-pct");
          var elY1 = document.getElementById("p-y1");
          var elX2Pct = document.getElementById("p-x2-pct");
          var elY2 = document.getElementById("p-y2");
          var nextX1Pct = clamp(parseFloat(elX1Pct.value), 0, 100);
          var nextX2Pct = clamp(parseFloat(elX2Pct.value), 0, 100);
          if (isNaN(nextX1Pct)) nextX1Pct = 0;
          if (isNaN(nextX2Pct)) nextX2Pct = 0;

          if (bothHandlesSelected()) {
            if (id === "p-x1-pct") { nextX2Pct = nextX1Pct; elX2Pct.value = String(Math.round(nextX1Pct)); }
            else if (id === "p-x2-pct") { nextX1Pct = nextX2Pct; elX1Pct.value = String(Math.round(nextX2Pct)); }
          }
          var rawY1 = parseFloat(elY1.value);
          var rawY2 = parseFloat(elY2.value);
          var nextY1 = state.config.clampGraphBounds ? clamp(isNaN(rawY1) ? 0 : rawY1, 0, 1) : (isNaN(rawY1) ? 0 : rawY1);
          var nextY2 = state.config.clampGraphBounds ? clamp(isNaN(rawY2) ? 1 : rawY2, 0, 1) : (isNaN(rawY2) ? 1 : rawY2);
          var v = curveEngine.validateCurve({
            type: "bezier",
            x1: nextX1Pct / 100,
            y1: nextY1,
            x2: 1 - (nextX2Pct / 100),
            y2: nextY2
          });
          if (v.ok) {
            state.curve = v.value;
            exitNativeHoldIfNeeded(false);
            state.activePresetMeta = null;
            drawGraph();
            triggerPreviewBurst();
          }
        });
      });
      return;
    }

    if (state.curve.type === "multipoint") {
      box.innerHTML =
        "<div class=\"aq-row\">" +
        "<span class=\"ttm-muted\" style=\"font-size:10.5px\">Pontos: <strong style=\"color:var(--ttm-text)\">" + state.curve.points.length + "</strong> / " + curveEngine.MAX_MULTIPOINT_ANCHORS + "</span>" +
        "<div class=\"aq-row-tight\">" +
        "<button type=\"button\" class=\"ttm-btn aq-btn-sm\" id=\"btn-mp-add\">+ Ponto no Meio</button>" +
        "<button type=\"button\" class=\"ttm-btn aq-btn-sm\" id=\"btn-mp-reset\">Resetar</button>" +
        "</div></div>";
      var addBtn = document.getElementById("btn-mp-add");
      if (addBtn) {
        addBtn.addEventListener("click", function () {
          if (state.curve.points.length >= curveEngine.MAX_MULTIPOINT_ANCHORS) return;
          pushHistorySnapshot(captureCurveSnapshot());
          var pts = state.curve.points;
          var bestGap = 0;
          var bestIdx = 0;
          for (var i = 0; i < pts.length - 1; i++) {
            var gap = pts[i + 1].x - pts[i].x;
            if (gap > bestGap) { bestGap = gap; bestIdx = i; }
          }
          var midX = round4((pts[bestIdx].x + pts[bestIdx + 1].x) * 0.5);
          var midY = round4(curveEngine.evaluateCurve(state.curve, midX));
          pts.splice(bestIdx + 1, 0, {
            x: midX, y: midY,
            inX: round4(midX - bestGap * 0.16), inY: midY,
            outX: round4(midX + bestGap * 0.16), outY: midY
          });
          exitNativeHoldIfNeeded(true);
          renderParamControls();
          drawGraph();
          triggerPreviewBurst();
        });
      }
      var resetBtn = document.getElementById("btn-mp-reset");
      if (resetBtn) {
        resetBtn.addEventListener("click", function () {
          pushHistorySnapshot(captureCurveSnapshot());
          state.curve = { type: "multipoint", points: curveEngine.defaultMultipoint() };
          exitNativeHoldIfNeeded(true);
          renderParamControls();
          drawGraph();
          triggerPreviewBurst();
        });
      }
      return;
    }

    var dirSelectHtml =
      "<label class=\"aq-field\">Direção<select id=\"p-dir\" class=\"ttm-select\">" +
      "<option value=\"out\"" + (state.curve.direction === "out" ? " selected" : "") + ">Out (Chegada)</option>" +
      "<option value=\"in\"" + (state.curve.direction === "in" ? " selected" : "") + ">In (Saída)</option>" +
      "<option value=\"inOut\"" + (state.curve.direction === "inOut" ? " selected" : "") + ">In Out</option>" +
      "</select></label>";

    if (state.curve.type === "back") {
      box.innerHTML =
        "<div class=\"aq-grid-2\">" + dirSelectHtml +
        "<label class=\"aq-field\">" +
        "<span class=\"aq-field-head\"><span class=\"aq-field-title\">Overshoot</span><span class=\"aq-field-val\" id=\"lbl-back-s\">" + state.curve.overshoot.toFixed(2) + "</span></span>" +
        "<div class=\"aq-slider-row\"><input id=\"p-back-s\" class=\"aq-range\" type=\"range\" min=\"0.2\" max=\"5\" step=\"0.05\" value=\"" + state.curve.overshoot + "\"/></div></label></div>";
      var elBackS = document.getElementById("p-back-s");
      syncRangeFill(elBackS);
      document.getElementById("p-dir").addEventListener("change", function (e) {
        pushHistorySnapshot(captureCurveSnapshot());
        state.curve.direction = e.target.value; exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      elBackS.addEventListener("input", function (e) {
        recordBurstEditHistory();
        state.curve.overshoot = parseFloat(e.target.value);
        document.getElementById("lbl-back-s").textContent = state.curve.overshoot.toFixed(2);
        syncRangeFill(elBackS);
        exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      return;
    }

    if (state.curve.type === "bounce") {
      box.innerHTML =
        "<div class=\"aq-controls-grid-3\">" + dirSelectHtml +
        "<label class=\"aq-field\">" +
        "<span class=\"aq-field-head\"><span class=\"aq-field-title\">Quiques</span><span class=\"aq-field-val\" id=\"lbl-bnc-n\">" + state.curve.bounces + "</span></span>" +
        "<div class=\"aq-slider-row\"><input id=\"p-bnc-n\" class=\"aq-range\" type=\"range\" min=\"1\" max=\"7\" step=\"1\" value=\"" + state.curve.bounces + "\"/></div></label>" +
        "<label class=\"aq-field\">" +
        "<span class=\"aq-field-head\"><span class=\"aq-field-title\">Decaimento</span><span class=\"aq-field-val\" id=\"lbl-bnc-d\">" + state.curve.decay.toFixed(2) + "</span></span>" +
        "<div class=\"aq-slider-row\"><input id=\"p-bnc-d\" class=\"aq-range\" type=\"range\" min=\"0.15\" max=\"0.85\" step=\"0.05\" value=\"" + state.curve.decay + "\"/></div></label></div>";
      var elBncN = document.getElementById("p-bnc-n");
      var elBncD = document.getElementById("p-bnc-d");
      syncRangeFill(elBncN);
      syncRangeFill(elBncD);
      document.getElementById("p-dir").addEventListener("change", function (e) {
        pushHistorySnapshot(captureCurveSnapshot());
        state.curve.direction = e.target.value; exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      elBncN.addEventListener("input", function (e) {
        recordBurstEditHistory();
        state.curve.bounces = parseInt(e.target.value, 10);
        document.getElementById("lbl-bnc-n").textContent = String(state.curve.bounces);
        syncRangeFill(elBncN);
        exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      elBncD.addEventListener("input", function (e) {
        recordBurstEditHistory();
        state.curve.decay = parseFloat(e.target.value);
        document.getElementById("lbl-bnc-d").textContent = state.curve.decay.toFixed(2);
        syncRangeFill(elBncD);
        exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      return;
    }

    if (state.curve.type === "elastic") {
      box.innerHTML =
        "<div class=\"aq-controls-grid-3\">" + dirSelectHtml +
        "<label class=\"aq-field\">" +
        "<span class=\"aq-field-head\"><span class=\"aq-field-title\">Amplitude</span><span class=\"aq-field-val\" id=\"lbl-el-a\">" + state.curve.amplitude.toFixed(2) + "</span></span>" +
        "<div class=\"aq-slider-row\"><input id=\"p-el-a\" class=\"aq-range\" type=\"range\" min=\"0\" max=\"2.5\" step=\"0.05\" value=\"" + state.curve.amplitude + "\"/></div></label>" +
        "<label class=\"aq-field\">" +
        "<span class=\"aq-field-head\"><span class=\"aq-field-title\">Período</span><span class=\"aq-field-val\" id=\"lbl-el-p\">" + state.curve.period.toFixed(2) + "</span></span>" +
        "<div class=\"aq-slider-row\"><input id=\"p-el-p\" class=\"aq-range\" type=\"range\" min=\"0.1\" max=\"1.0\" step=\"0.05\" value=\"" + state.curve.period + "\"/></div></label></div>";
      var elA = document.getElementById("p-el-a");
      var elP = document.getElementById("p-el-p");
      syncRangeFill(elA);
      syncRangeFill(elP);
      document.getElementById("p-dir").addEventListener("change", function (e) {
        pushHistorySnapshot(captureCurveSnapshot());
        state.curve.direction = e.target.value; exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      elA.addEventListener("input", function (e) {
        recordBurstEditHistory();
        state.curve.amplitude = parseFloat(e.target.value);
        document.getElementById("lbl-el-a").textContent = state.curve.amplitude.toFixed(2);
        syncRangeFill(elA);
        exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
      elP.addEventListener("input", function (e) {
        recordBurstEditHistory();
        state.curve.period = parseFloat(e.target.value);
        document.getElementById("lbl-el-p").textContent = state.curve.period.toFixed(2);
        syncRangeFill(elP);
        exitNativeHoldIfNeeded(true); state.activePresetMeta = null; drawGraph(); triggerPreviewBurst();
      });
    }
  }

  function syncParamInputsFromCurve() {
    if (state.mode === "speed" && state.curve.type === "bezier") {
      var sh = curveEngine.bezierToSpeedHandles(state.curve.x1, state.curve.y1, state.curve.x2, state.curve.y2);
      var op = document.getElementById("p-out-pct");
      var os = document.getElementById("p-out-slp");
      var ip = document.getElementById("p-in-pct");
      var is = document.getElementById("p-in-slp");
      if (op) op.value = String(clamp(Math.round(sh.outInfluence * 100), 1, 100));
      if (os) os.value = sh.outSlope.toFixed(2);
      if (ip) ip.value = String(clamp(Math.round(sh.inInfluence * 100), 1, 100));
      if (is) is.value = sh.inSlope.toFixed(2);
    } else if (state.curve.type === "bezier") {
      var x1p = document.getElementById("p-x1-pct");
      var y1 = document.getElementById("p-y1");
      var x2p = document.getElementById("p-x2-pct");
      var y2 = document.getElementById("p-y2");
      if (x1p) x1p.value = String(clamp(Math.round(state.curve.x1 * 100), 0, 100));
      if (y1) y1.value = state.curve.y1.toFixed(2);
      if (x2p) x2p.value = String(clamp(Math.round((1 - state.curve.x2) * 100), 0, 100));
      if (y2) y2.value = state.curve.y2.toFixed(2);
    }
  }

  // ---- Zero-Idle-CPU GPU-Composited Motion Preview ----
  function updatePreviewToggleIcon() {
    var ico = document.getElementById("ico-preview-state");
    if (!ico) return;
    ico.innerHTML = state.previewContinuous
      ? "<rect x=\"6\" y=\"5\" width=\"4\" height=\"14\"/><rect x=\"14\" y=\"5\" width=\"4\" height=\"14\"/>"
      : "<polygon points=\"6 4 20 12 6 20 6 4\"/>";
  }

  function stopPreview(resetToStart) {
    state.previewContinuous = false;
    state.previewUntilTs = 0;
    state.previewActiveT = null;
    if (state.previewRafId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(state.previewRafId);
    }
    state.previewRafId = 0;
    updatePreviewToggleIcon();
    if (resetToStart) {
      var dot = document.getElementById("aq-preview-dot");
      var fill = document.getElementById("aq-preview-fill");
      if (dot && dot.style) dot.style.transform = "translateX(0px)";
      if (fill && fill.style) fill.style.transform = "scaleX(0)";
    }
    drawGraph();
  }

  function triggerPreviewBurst() {
    if (!state.config.showPreviewBar) return;
    if (state.activeTab !== "graph") return;
    if (typeof document.visibilityState === "string" && document.visibilityState !== "visible") return;
    var now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    state.previewStartTs = now;
    if (!state.previewContinuous) {
      state.previewUntilTs = now + state.previewDurMs + 120;
    }
    if (!state.previewRafId && typeof requestAnimationFrame === "function") {
      state.previewRafId = requestAnimationFrame(previewTick);
    }
  }

  function previewTick(now) {
    state.previewRafId = 0;
    if (state.activeTab !== "graph") {
      stopPreview(true);
      return;
    }
    if (typeof document.visibilityState === "string" && document.visibilityState !== "visible") {
      stopPreview(true);
      return;
    }
    var keepRunning = state.previewContinuous || now < state.previewUntilTs;
    if (!keepRunning) {
      stopPreview(true);
      return;
    }
    var cycle = state.previewDurMs + 280;
    var elapsed = Math.max(0, (now - state.previewStartTs)) % cycle;
    var t = Math.min(1, elapsed / state.previewDurMs);
    var p = curveEngine.evaluateCurve(state.curve, t);
    state.previewActiveT = t;

    var dot = document.getElementById("aq-preview-dot");
    var fill = document.getElementById("aq-preview-fill");
    if (dot && dot.style) {
      var track = dot.parentNode;
      var tw = (track && track.clientWidth) ? Math.max(40, track.clientWidth - 28) : 200;
      dot.style.transform = "translateX(" + (p * tw).toFixed(1) + "px)";
    }
    if (fill && fill.style) {
      fill.style.transform = "scaleX(" + clamp(p, 0, 1).toFixed(3) + ")";
    }
    drawGraph();
    if (typeof requestAnimationFrame === "function") {
      state.previewRafId = requestAnimationFrame(previewTick);
    }
  }

  // ---- Mini-Timeline Inspection & Smart Span Grouping ----
  function rebuildLogicalSpans(clips) {
    var allSpans = [];
    var tol = 0.06;
    var frameDur = 1 / ((state.seq && state.seq.fps > 0) ? state.seq.fps : 30);
    for (var c = 0; c < clips.length; c++) {
      var clip = clips[c];
      var props = clip.properties || [];
      for (var p = 0; p < props.length; p++) {
        var prop = props[p];
        var keys = prop.keys || [];
        var saved = STORE
          ? STORE.findBakedSpansForProperty(clip.clipUid, prop.compMatchName, prop.propDisplayName)
          : [];
        var propSpans = [];
        var usedEndIdx = -1;
        for (var i = 0; i < keys.length - 1; i++) {
          if (i < usedEndIdx) continue;
          var kA = keys[i];
          var matched = null;
          for (var s = 0; s < saved.length; s++) {
            var sv = saved[s];
            var startTickExact = Boolean(sv.startTicks && kA.ticks && String(kA.ticks) === String(sv.startTicks));
            if (startTickExact || Math.abs(kA.timeSec - sv.startSec) <= tol) {
              var bestEndIdx = -1;
              var bestEndDiff = tol;
              for (var j = i + 1; j < keys.length; j++) {
                if (sv.endTicks && keys[j].ticks && String(keys[j].ticks) === String(sv.endTicks)) {
                  bestEndIdx = j;
                  bestEndDiff = 0;
                  break;
                }
                var endDiff = Math.abs(keys[j].timeSec - sv.endSec);
                if (endDiff <= bestEndDiff) {
                  bestEndDiff = endDiff;
                  bestEndIdx = j;
                }
              }
              if (bestEndIdx !== -1) {
                matched = { saved: sv, endIdx: bestEndIdx };
                break;
              }
            }
          }
          var spanObj;
          if (matched) {
            var kEndMatched = keys[matched.endIdx];
            var sliceKeys = keys.slice(i, matched.endIdx + 1);
            // ALWAYS read live anchor timestamps and values from Premiere Pro (never stale cached startValue/endValue)
            spanObj = {
              id: clip.clipUid + "|" + prop.compIndex + "|" + prop.propIndex + "|" + kA.ticks + "|" + kEndMatched.ticks,
              clipUid: clip.clipUid,
              clipName: clip.name,
              clipInSec: clip.inPointSec,
              clipDurationSec: clip.durationSec,
              compIndex: prop.compIndex,
              compMatchName: prop.compMatchName,
              compDisplayName: prop.compDisplayName,
              compLabel: prop.compLabel,
              propIndex: prop.propIndex,
              propDisplayName: prop.propDisplayName,
              propLabel: prop.propLabel,
              startSec: kA.timeSec,
              endSec: kEndMatched.timeSec,
              startTicks: kA.ticks,
              endTicks: kEndMatched.ticks,
              startRelSec: Math.max(0, kA.relSec),
              endRelSec: Math.min(clip.durationSec, kEndMatched.relSec),
              startValue: kA.value,
              endValue: kEndMatched.value,
              isBaked: true,
              externalBaked: false,
              bakedCurve: matched.saved.curve,
              prevBakedRecord: matched.saved,
              badge: matched.saved.presetName || curveEngine.describeCurve(matched.saved.curve),
              rawGhost: curveEngine.normalizeRawKeyframesToCurvePoints(sliceKeys),
              absStartSec: clip.startSec + Math.max(0, kA.relSec),
              absEndSec: clip.startSec + Math.max(0, kEndMatched.relSec)
            };
            usedEndIdx = matched.endIdx;
            i = matched.endIdx - 1;
          } else {
            var extEnd = (typeof curveEngine.detectExternalBakedSpanEnd === "function")
              ? curveEngine.detectExternalBakedSpanEnd(keys, i, frameDur)
              : -1;
            if (extEnd !== -1) {
              var kEnd = keys[extEnd];
              var extSlice = keys.slice(i, extEnd + 1);
              spanObj = {
                id: clip.clipUid + "|" + prop.compIndex + "|" + prop.propIndex + "|" + kA.ticks + "|" + kEnd.ticks,
                clipUid: clip.clipUid,
                clipName: clip.name,
                clipInSec: clip.inPointSec,
                clipDurationSec: clip.durationSec,
                compIndex: prop.compIndex,
                compMatchName: prop.compMatchName,
                compDisplayName: prop.compDisplayName,
                compLabel: prop.compLabel,
                propIndex: prop.propIndex,
                propDisplayName: prop.propDisplayName,
                propLabel: prop.propLabel,
                startSec: kA.timeSec,
                endSec: kEnd.timeSec,
                startTicks: kA.ticks,
                endTicks: kEnd.ticks,
                startRelSec: Math.max(0, kA.relSec),
                endRelSec: Math.min(clip.durationSec, kEnd.relSec),
                startValue: kA.value,
                endValue: kEnd.value,
                isBaked: true,
                externalBaked: true,
                bakedCurve: null,
                badge: "Externo (" + extSlice.length + "kf)",
                rawGhost: curveEngine.normalizeRawKeyframesToCurvePoints(extSlice),
                absStartSec: clip.startSec + Math.max(0, kA.relSec),
                absEndSec: clip.startSec + Math.max(0, kEnd.relSec)
              };
              usedEndIdx = extEnd;
              i = extEnd - 1;
            } else {
              var kB = keys[i + 1];
              spanObj = {
                id: clip.clipUid + "|" + prop.compIndex + "|" + prop.propIndex + "|" + kA.ticks + "|" + kB.ticks,
                clipUid: clip.clipUid,
                clipName: clip.name,
                clipInSec: clip.inPointSec,
                clipDurationSec: clip.durationSec,
                compIndex: prop.compIndex,
                compMatchName: prop.compMatchName,
                compDisplayName: prop.compDisplayName,
                compLabel: prop.compLabel,
                propIndex: prop.propIndex,
                propDisplayName: prop.propDisplayName,
                propLabel: prop.propLabel,
                startSec: kA.timeSec,
                endSec: kB.timeSec,
                startTicks: kA.ticks,
                endTicks: kB.ticks,
                startRelSec: Math.max(0, kA.relSec),
                endRelSec: Math.min(clip.durationSec, kB.relSec),
                startValue: kA.value,
                endValue: kB.value,
                isBaked: false,
                externalBaked: false,
                bakedCurve: null,
                badge: "",
                rawGhost: curveEngine.normalizeRawKeyframesToCurvePoints([kA, kB]),
                absStartSec: clip.startSec + Math.max(0, kA.relSec),
                absEndSec: clip.startSec + Math.max(0, kB.relSec)
              };
            }
          }
          propSpans.push(spanObj);
          allSpans.push(spanObj);
        }
        prop._logicalSpans = propSpans;
      }
    }
    state.spans = allSpans;
    var nextSel = {};
    var kept = 0;
    for (var k = 0; k < allSpans.length; k++) {
      if (state.selectedSpanIds[allSpans[k].id]) {
        nextSel[allSpans[k].id] = true;
        kept++;
      }
    }
    if (kept === 0) {
      for (var m = 0; m < allSpans.length; m++) nextSel[allSpans[m].id] = true;
    }
    state.selectedSpanIds = nextSel;
  }

  /** Linha "Aplicar em" e botão principal: dizem onde a curva vai entrar, com a mini-timeline fechada ou não. */
  function renderTargetSummary() {
    var names = [];
    var clipUids = {};
    var count = 0;
    var baked = "";
    for (var i = 0; i < state.spans.length; i++) {
      var sp = state.spans[i];
      if (!state.selectedSpanIds[sp.id]) continue;
      count++;
      clipUids[sp.clipUid] = true;
      if (sp.isBaked) baked = sp.badge;
      if (names.indexOf(sp.propLabel) === -1) names.push(sp.propLabel);
    }
    var clipCount = Object.keys(clipUids).length;
    var clipText = "";
    if (state.clips.length === 1) clipText = state.clips[0].name;
    else if (state.clips.length > 1) clipText = (count ? clipCount + " de " : "") + state.clips.length + " clipes";

    var namesEl = document.getElementById("aq-target-names");
    if (namesEl) {
      namesEl.textContent = count ? names.join(", ")
        : (state.clips.length === 0 ? "Selecione um clipe no Premiere" : (state.spans.length ? "Nenhum trecho escolhido" : "Clipe sem keyframes"));
    }
    var infoEl = document.getElementById("aq-target-info");
    if (infoEl) {
      infoEl.textContent = clipText + (state.spans.length ? " · " + count + " de " + state.spans.length + (state.spans.length === 1 ? " trecho" : " trechos") : "") +
        (count === 1 && baked ? " · " + baked : "");
    }
    var toggle = document.getElementById("btn-target-toggle");
    if (toggle) toggle.classList.toggle("is-empty", count === 0);
    var applyLabel = document.getElementById("aq-apply-label");
    if (applyLabel) applyLabel.textContent = count > 1 ? "Aplicar em " + count + " trechos" : (count === 1 ? "Aplicar curva" : "Escolha um trecho");
  }

  function renderMiniTimeline() {
    var list = document.getElementById("aq-timeline-list");
    var summary = document.getElementById("aq-sel-summary");
    renderTargetSummary();
    if (!list) return;

    var selectedCount = 0;
    for (var i = 0; i < state.spans.length; i++) {
      if (state.selectedSpanIds[state.spans[i].id]) selectedCount++;
    }
    if (summary) {
      summary.textContent = state.clips.length + " clipe(s) · " + selectedCount + "/" + state.spans.length + " trecho(s)";
    }

    if (state.clips.length === 0) {
      list.innerHTML = "<div class=\"aq-timeline-empty\">Nenhum clipe selecionado na timeline do Premiere Pro.</div>";
      updateActiveSpanPill();
      return;
    }

    var frag = document.createDocumentFragment();
    for (var c = 0; c < state.clips.length; c++) {
      var clip = state.clips[c];
      var block = document.createElement("div");
      block.className = "aq-clip-block";

      var head = document.createElement("div");
      head.className = "aq-clip-head";
      head.innerHTML =
        "<span style=\"overflow:hidden;text-overflow:ellipsis;white-space:nowrap\">" + escapeHtml(clip.name) +
        (clip.isAdjustmentLayer ? " <span class=\"ttm-badge\" style=\"font-size:9px\">Ajuste</span>" : "") +
        "</span>" +
        "<span class=\"ttm-muted\" style=\"font-weight:400;font-size:10px\">" + formatTimeShort(clip.durationSec) + "</span>";
      block.appendChild(head);

      var props = clip.properties || [];
      if (props.length === 0) {
        var emptyP = document.createElement("div");
        emptyP.className = "aq-prop-row";
        emptyP.innerHTML = "<span class=\"ttm-muted\" style=\"font-size:10.5px\">Sem keyframes numéricos animados neste clipe.</span>";
        block.appendChild(emptyP);
      } else {
        for (var p = 0; p < props.length; p++) {
          var prop = props[p];
          var row = document.createElement("div");
          row.className = "aq-prop-row";

          var lbl = document.createElement("div");
          lbl.className = "aq-prop-label";
          lbl.title = prop.compLabel + " · " + prop.propLabel;
          lbl.innerHTML = "<strong>" + escapeHtml(prop.propLabel) + "</strong> <span>" + escapeHtml(prop.compLabel) + "</span>";
          row.appendChild(lbl);

          var track = document.createElement("div");
          track.className = "aq-prop-track";
          var dur = Math.max(0.01, clip.durationSec);
          var spans = prop._logicalSpans || [];
          if (spans.some(function (x) { return state.selectedSpanIds[x.id]; })) row.className += " is-on";

          for (var s = 0; s < spans.length; s++) {
            (function (sp) {
              var leftPct = clamp((sp.startRelSec / dur) * 100, 0, 99);
              var widthPct = clamp(((sp.endRelSec - sp.startRelSec) / dur) * 100, 4, 100 - leftPct);
              var bar = document.createElement("button");
              bar.type = "button";
              bar.className = "aq-span-bar" +
                (sp.isBaked ? " is-baked" : "") +
                (state.selectedSpanIds[sp.id] ? " is-selected" : "");
              bar.style.left = leftPct + "%";
              bar.style.width = widthPct + "%";
              bar.title = sp.compLabel + " · " + sp.propLabel + " (" + formatTimeShort(sp.startRelSec) + " → " + formatTimeShort(sp.endRelSec) + ")" + (sp.isBaked ? " — " + sp.badge : "");
              bar.textContent = sp.isBaked ? sp.badge : "";
              bar.addEventListener("click", function (evt) {
                if (evt && (evt.ctrlKey || evt.metaKey || evt.shiftKey)) {
                  if (state.selectedSpanIds[sp.id]) delete state.selectedSpanIds[sp.id];
                  else state.selectedSpanIds[sp.id] = true;
                } else {
                  state.selectedSpanIds = {};
                  state.selectedSpanIds[sp.id] = true;
                }
                if (sp.isBaked && sp.bakedCurve) {
                  loadCurveIntoEditor(sp.bakedCurve, { name: sp.badge });
                } else {
                  drawGraph();
                }
                renderMiniTimeline();
              });
              track.appendChild(bar);

              var d1 = document.createElement("div");
              d1.className = "aq-kf-diamond";
              d1.style.left = leftPct + "%";
              d1.title = "Ir para " + formatTimeShort(sp.absStartSec);
              d1.addEventListener("click", function (evt) {
                if (evt && evt.stopPropagation) evt.stopPropagation();
                evalHost("jumpPlayhead", { timeSec: sp.absStartSec });
              });
              track.appendChild(d1);

              if (s === spans.length - 1) {
                var d2 = document.createElement("div");
                d2.className = "aq-kf-diamond";
                d2.style.left = clamp(leftPct + widthPct, 1, 100) + "%";
                d2.title = "Ir para " + formatTimeShort(sp.absEndSec);
                d2.addEventListener("click", function (evt) {
                  if (evt && evt.stopPropagation) evt.stopPropagation();
                  evalHost("jumpPlayhead", { timeSec: sp.absEndSec });
                });
                track.appendChild(d2);
              }
            })(spans[s]);
          }
          row.appendChild(track);
          block.appendChild(row);
        }
      }
      frag.appendChild(block);
    }

    list.innerHTML = "";
    list.appendChild(frag);
    updateActiveSpanPill();
  }

  function clipsSignature() {
    return state.clips.map(function (c) { return c.clipUid; }).join("|");
  }

  /** Resultado de aplicar ou desfazer: fica na tela mesmo com a seleção sendo relida logo depois. */
  function setResultStatus(msg, kind) {
    setStatus(msg, kind);
    state.resultHold = { clips: clipsSignature(), until: Date.now() + 12000 };
  }

  function refreshSelection(fromLiveSync) {
    return evalHost("inspectSelectedClips").then(function (res) {
      if (!res || !res.ok || !res.data) {
        updateLiveBadge(true);
        if (!fromLiveSync) {
          setStatus((res && res.error) || "Erro ao ler clipes selecionados.", "err");
        }
        return;
      }
      updateLiveBadge(false);
      state.seq = {
        fps: res.data.fps || 30,
        timebase: res.data.timebase || String(Math.round(curveEngine.TICKS_PER_SEC / 30)),
        playheadSec: res.data.playheadSec || 0,
        sequenceName: res.data.sequenceName || "",
        skippedTimeRemapping: Boolean(res.data.skippedTimeRemapping)
      };
      var brand = document.getElementById("aq-brand");
      if (brand) brand.title = "Totus Tuus Mariae · " + (state.seq.sequenceName || "Sem sequência") + " · " + state.seq.fps + " fps";
      var prevActive = getActiveSpan();
      var prevActiveId = prevActive ? prevActive.id : "";
      state.clips = res.data.clips || [];
      rebuildLogicalSpans(state.clips);
      renderMiniTimeline();
      updateSpanCacheLabel();

      // Only auto-load baked curve when switching to a DIFFERENT span (never wipe unsaved curve edits on value changes)
      var activeSp = getActiveSpan();
      if (fromLiveSync && activeSp && activeSp.id !== prevActiveId && activeSp.isBaked && activeSp.bakedCurve) {
        loadCurveIntoEditor(activeSp.bakedCurve, { name: activeSp.badge }, true, true);
      } else {
        drawGraph();
      }

      if (state.resultHold && Date.now() < state.resultHold.until && state.resultHold.clips === clipsSignature()) return;
      state.resultHold = null;
      if (state.seq.skippedTimeRemapping) {
        setStatus("Seleção atualizada. Aviso: Time Remapping foi ignorado na v1.0.", "warn");
      } else if (state.spans.length > 0) {
        setStatus("Pronto: " + state.spans.length + " trecho(s) animado(s) detectado(s).", "ok");
      } else if (state.clips.length > 0) {
        setStatus("Clipe selecionado sem 2+ keyframes numéricos animados.", "warn");
      } else {
        setStatus("Selecione clipes com keyframes na timeline do Premiere Pro.", "");
      }
    });
  }

  // ---- Non-overlapping Live Selection Poll ----
  function stopLiveSync() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = 0;
    }
  }

  function pollSelectionDigest() {
    if (state.pollInFlight || state.drag || state.applying) return;
    if (state.config.liveSyncMode === "manual") return;
    if (typeof document.visibilityState === "string" && document.visibilityState !== "visible") return;
    if (typeof window === "undefined" || !window.__adobe_cep__) return;

    state.pollInFlight = true;
    evalHost("getSelectionDigest").then(function (res) {
      state.pollInFlight = false;
      if (!res || !res.ok || !res.data) return;
      var nextDigest = String(res.data.digest || "");
      if (nextDigest !== state.lastDigest) {
        state.lastDigest = nextDigest;
        refreshSelection(true);
      }
    }, function () {
      state.pollInFlight = false;
    });
  }

  function startLiveSync() {
    stopLiveSync();
    updateLiveBadge(false);
    if (state.config.liveSyncMode === "manual") return;
    var intervalMs = state.config.liveSyncMode === "eco" ? 1000 : 500;
    state.pollTimer = setInterval(pollSelectionDigest, intervalMs);
  }

  function getSelectedModeAndDensity() {
    var sel = document.getElementById("sel-apply-mode");
    var raw = sel ? sel.value : "smart_bake:1frame";
    var parts = raw.split(":");
    var mode = parts[0] || "smart_bake";
    if (
      mode !== "native_exact" &&
      mode !== "native_bezier" &&
      mode !== "native_ease_out" &&
      mode !== "native_ease_in" &&
      mode !== "native_hold"
    ) {
      mode = "smart_bake";
    }
    return {
      applyMode: mode,
      density: parts[1] || "1frame"
    };
  }

  function findPrevBakedRecord(sp) {
    if (sp && sp.prevBakedRecord) return sp.prevBakedRecord;
    if (!STORE || !sp) return null;
    var list = STORE.findBakedSpansForProperty(sp.clipUid, sp.compMatchName, sp.propDisplayName) || [];
    for (var i = 0; i < list.length; i++) {
      var sv = list[i];
      if (Math.abs(Number(sv.startSec) - Number(sp.startSec)) <= 0.06 && Math.abs(Number(sv.endSec) - Number(sp.endSec)) <= 0.06) {
        return sv;
      }
    }
    return null;
  }

  function applyCurveToSelectedSpans(curveToApply, metaOverride, forceMode, redoing) {
    flushPendingEditBurst(); // a edição do gráfico entra no histórico antes da aplicação
    var selected = [];
    for (var i = 0; i < state.spans.length; i++) {
      if (redoing ? redoing.spanIds.indexOf(state.spans[i].id) !== -1 : state.selectedSpanIds[state.spans[i].id]) selected.push(state.spans[i]);
    }
    if (selected.length === 0) {
      setStatus("Selecione pelo menos um trecho na Mini-Timeline.", "warn");
      return Promise.resolve();
    }
    var md = getSelectedModeAndDensity();
    if (redoing) md = { applyMode: redoing.mode, density: redoing.density };
    var mode = forceMode || md.applyMode;
    var redoInfo = redoing || {
      curve: curveToApply ? JSON.parse(JSON.stringify(curveToApply)) : curveToApply,
      meta: metaOverride || state.activePresetMeta || null,
      mode: mode, density: md.density,
      spanIds: selected.map(function (sp) { return sp.id; })
    };
    var firstWarning = null;
    var exactCurve = null;
    if (mode === "native_exact") {
      if (state.applying) return Promise.resolve(); // clique duplo
      exactCurve = curveEngine.toNativeBezier(curveToApply);
      if (!exactCurve) {
        mode = "smart_bake";
        firstWarning = "'" + (curveToApply && curveToApply.type) + "' não cabe em 2 keyframes: aplicada com keyframes a cada frame.";
      }
    }
    if (
      (mode === "native_bezier" || mode === "native_ease_out" || mode === "native_ease_in") &&
      curveToApply && isComplexCurveType(curveToApply.type)
    ) {
      mode = "smart_bake";
      firstWarning = "Curvas '" + curveToApply.type + "' exigem baking: aplicado em Curva (" + md.density + ").";
    }
    if (mode === "unbake" && typeof curveEngine.mergeContiguousSpansForUnbake === "function") {
      selected = curveEngine.mergeContiguousSpansForUnbake(selected);
    }

    var anchorTargets = selected.map(function (sp) {
      return {
        id: sp.id,
        clipUid: sp.clipUid,
        compIndex: sp.compIndex,
        compMatchName: sp.compMatchName,
        compDisplayName: sp.compDisplayName,
        propIndex: sp.propIndex,
        propDisplayName: sp.propDisplayName,
        startSec: sp.startSec,
        endSec: sp.endSec,
        startTicks: sp.startTicks,
        endTicks: sp.endTicks
      };
    });

    state.applying = true;
    return evalHost("readLiveAnchorValues", { targets: anchorTargets }).then(function (liveRes) {
      var liveAnchors = (liveRes && liveRes.ok && liveRes.data && liveRes.data.anchors) ? liveRes.data.anchors : {};
      var fps = state.seq.fps || 30;
      var timebaseTicks = Number(state.seq.timebase) || Math.round(curveEngine.TICKS_PER_SEC / fps);
      var operations = [];
      var records = [];
      var isNativeMode = (
        mode === "native_exact" ||
        mode === "native_bezier" ||
        mode === "native_ease_out" ||
        mode === "native_ease_in" ||
        mode === "native_hold"
      );
      var nativeVariant = mode === "native_hold"
        ? "hold"
        : (mode === "native_ease_in" ? "ease_in" : (mode === "native_ease_out" ? "ease_out" : "bezier"));

      for (var s = 0; s < selected.length; s++) {
        var sp = selected[s];
        var fresh = liveAnchors[sp.id];
        if (fresh) {
          sp.startSec = fresh.startSec;
          sp.endSec = fresh.endSec;
          sp.startTicks = fresh.startTicks;
          sp.endTicks = fresh.endTicks;
          sp.startValue = fresh.startValue;
          sp.endValue = fresh.endValue;
        }
        var prevRec = findPrevBakedRecord(sp);
        if (mode === "unbake" || isNativeMode) {
          operations.push({
            clipUid: sp.clipUid,
            compIndex: sp.compIndex,
            compMatchName: sp.compMatchName,
            compDisplayName: sp.compDisplayName,
            propIndex: sp.propIndex,
            propDisplayName: sp.propDisplayName,
            startSec: sp.startSec,
            endSec: sp.endSec,
            startTicks: sp.startTicks,
            endTicks: sp.endTicks,
            startValue: sp.startValue,
            endValue: sp.endValue,
            prevBakedRecord: prevRec,
            mode: mode === "unbake" ? "unbake" : "native_interp",
            nativeVariant: mode === "unbake" ? "linear" : nativeVariant,
            curve: exactCurve || undefined
          });
          records.push({ unbake: true, span: sp });
        } else {
          var baked = curveEngine.bakeSpanKeyframes(sp, curveToApply, {
            fps: fps,
            timebaseTicks: timebaseTicks,
            density: md.density,
            maxKeys: state.config.maxKeysPerSpan || 600
          });
          if (!baked.ok) {
            setStatus("Trecho ignorado: " + baked.error, "warn");
            continue;
          }
          if (baked.warning && !firstWarning) firstWarning = baked.warning;
          operations.push({
            clipUid: sp.clipUid,
            compIndex: sp.compIndex,
            compMatchName: sp.compMatchName,
            compDisplayName: sp.compDisplayName,
            propIndex: sp.propIndex,
            propDisplayName: sp.propDisplayName,
            startSec: sp.startSec,
            endSec: sp.endSec,
            startTicks: sp.startTicks,
            endTicks: sp.endTicks,
            startValue: sp.startValue,
            endValue: sp.endValue,
            prevBakedRecord: prevRec,
            mode: "smart_bake",
            keys: baked.keys
          });
          records.push({ unbake: false, span: sp, baked: baked });
        }
      }

      if (operations.length === 0) {
        state.applying = false;
        return;
      }

      var meta = metaOverride || state.activePresetMeta;
      var undoLabel = mode === "unbake"
        ? "Limpar (Linear)"
        : (isNativeMode && !exactCurve
          ? ("Nativo 2kf (" + nativeVariant + ")")
          : ((meta && meta.name) ? String(meta.name) : curveEngine.describeCurve(curveToApply)));

      var sending = exactCurve
        ? (NATIVE_EXACT ? NATIVE_EXACT.apply(operations, undoLabel) : Promise.resolve({ ok: false, error: "O Motor TTM não carregou no painel." }))
        : evalHost("applyBakedSpans", { operations: operations, undoLabel: undoLabel });
      return sending.then(function (res) {
        state.applying = false;
        if (!res || !res.ok) {
          setStatus((res && res.error) || "Erro ao aplicar curva no Premiere.", "err");
          return;
        }
        var applied = res.data || {};
        if (STORE) {
          for (var r = 0; r < records.length; r++) {
            // Só registra o que o Premiere confirmou ter aplicado
            if (Array.isArray(applied.appliedOps) && applied.appliedOps.indexOf(r) === -1) continue;
            var rec = records[r];
            if (rec.unbake) {
              STORE.removeBakedSpan(
                rec.span.clipUid,
                rec.span.compMatchName,
                rec.span.propDisplayName,
                rec.span.startSec,
                rec.span.endSec
              );
            } else {
              STORE.recordBakedSpan({
                clipUid: rec.span.clipUid,
                compMatchName: rec.span.compMatchName,
                propDisplayName: rec.span.propDisplayName,
                startSec: rec.span.startSec,
                endSec: rec.span.endSec,
                startTicks: rec.span.startTicks,
                endTicks: rec.span.endTicks,
                startValue: rec.span.startValue,
                endValue: rec.span.endValue,
                curve: rec.baked.curve,
                presetId: meta && meta.id ? meta.id : "",
                presetName: meta && meta.name ? meta.name : curveEngine.describeCurve(rec.baked.curve),
                density: md.density
              });
            }
          }
        }
        if (res.data && res.data.undoCaptured && res.data.undoEntry) {
          redoInfo.done = true;
          pushAppliedMark(redoInfo, Boolean(redoing));
          if (STORE && typeof STORE.pushUndoEntry === "function") {
            STORE.pushUndoEntry(res.data.undoEntry);
          }
          dispatchCepEvent("com.totustuusmariae.hub.undo.armed", {
            pluginId: PLUGIN_ID,
            label: "Aquinas: " + undoLabel,
            count: res.data.undoStackCount || 1,
            before: res.data.undoEntry.histBefore,
            after: res.data.undoEntry.histAfter,
            project: res.data.undoEntry.histProject
          });
        }
        if (applied.appliedSpans === 0) {
          setResultStatus((Array.isArray(applied.errors) && applied.errors[0]) || "Nenhum trecho recebeu a curva.", "err");
          state.lastDigest = "";
          return refreshSelection(false);
        }
        var label = mode === "unbake"
          ? "Limpo (Linear) em " + res.data.appliedSpans + " trecho(s)."
          : (exactCurve
            ? "Curva nativa exata em " + res.data.appliedSpans + " trecho(s), sem keyframes extras." +
              (applied.limited ? " O Premiere cortou a parte que passa do limite desta propriedade." : "")
            : isNativeMode
            ? "Nativo 2kf (" + nativeVariant + ") aplicado em " + res.data.appliedSpans + " trecho(s)."
            : "Aplicado em " + res.data.appliedSpans + " trecho(s) (" + res.data.writtenKeys + " keyframes).");
        if (applied.skipped > 0) {
          label += " " + applied.skipped + " ignorado(s)" + (applied.errors && applied.errors[0] ? ": " + applied.errors[0] : ".");
        }
        setResultStatus(firstWarning ? (label + " " + firstWarning) : label, (firstWarning || applied.skipped > 0) ? "warn" : "ok");
        state.lastDigest = "";
        return refreshSelection(false);
      });
    }).catch(function (err) {
      // Qualquer falha precisa liberar o botão Aplicar
      state.applying = false;
      setStatus("Erro ao aplicar curva: " + (err && err.message ? err.message : String(err)), "err");
    });
  }

  // ---- Modular Layout & Augustinus-Style Preset Banks/Slots ----
  function getTotalSlotCount() {
    var total = 0;
    for (var i = 0; i < state.slotBanks.length; i++) {
      var b = state.slotBanks[i];
      if (b && Array.isArray(b.slots)) total += b.slots.length;
    }
    return total;
  }

  function suggestCurveCode(name, curve) {
    if (searchHelper && typeof searchHelper.suggestSlotCode === "function" && name) {
      var sc = String(searchHelper.suggestSlotCode(name) || "").trim();
      if (sc) return sc.slice(0, 6).toUpperCase();
    }
    var cleaned = String(name || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleaned.length >= 2) return cleaned.slice(0, 4);
    var t = (curve && curve.type) ? String(curve.type).toUpperCase().slice(0, 4) : "CURV";
    return t;
  }

  function applyModularLayout() {
    var cfg = state.config;
    var view = cfg.presetsViewMode || "compact";
    var compactBody = document.getElementById("aq-presets-compact-body");
    var expandedBody = document.getElementById("aq-presets-expanded-body");
    if (compactBody) compactBody.style.display = (view === "compact" || view === "both") ? "" : "none";
    if (expandedBody) expandedBody.style.display = (view === "expanded" || view === "both") ? "" : "none";

    Array.prototype.forEach.call(document.querySelectorAll(".aq-pview-btn"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-pview") === view);
    });

    var cols = clamp(parseInt(cfg.slotsPerRow, 10) || 6, 3, 9);
    var slotsGrid = document.getElementById("aq-slots-grid");
    if (slotsGrid && slotsGrid.style && slotsGrid.style.setProperty) {
      slotsGrid.style.setProperty("--aq-slot-cols", String(cols));
    }

    var previewBar = document.getElementById("aq-preview-bar");
    if (previewBar) previewBar.style.display = cfg.showPreviewBar === false ? "none" : "";

    var timelineCard = document.getElementById("aq-timeline-card");
    var showTargets = cfg.showMiniTimeline !== false;
    if (timelineCard) timelineCard.style.display = showTargets && cfg.timelineOpen ? "" : "none";
    var targetToggle = document.getElementById("btn-target-toggle");
    if (targetToggle) {
      targetToggle.style.display = showTargets ? "" : "none";
      targetToggle.setAttribute("aria-expanded", cfg.timelineOpen ? "true" : "false");
    }

    var libraryToggle = document.getElementById("btn-library-toggle");
    if (libraryToggle) libraryToggle.textContent = (view === "expanded" || view === "both") ? "Fechar biblioteca" : "Ver biblioteca";
    fitScreen();
    drawGraph();

    var clickModeBtn = document.getElementById("btn-slot-click-mode");
    if (clickModeBtn) {
      var isApply = cfg.slotClickAction === "apply";
      clickModeBtn.textContent = isApply ? "Carrega e aplica na timeline" : "Só carrega no gráfico";
    }

    var editToggle = document.getElementById("btn-slot-edit-toggle");
    if (editToggle) editToggle.textContent = state.slotEditorOpen ? "Fechar o editor de slots" : "Editar bancos e slots";
    var editorBox = document.getElementById("aq-slot-editor");
    if (editorBox) editorBox.style.display = state.slotEditorOpen ? "" : "none";
  }

  function saveSlotBanksToStore() {
    if (!STORE) return true;
    var r = STORE.saveSlotBanks({ banks: state.slotBanks });
    if (!r.ok) {
      setStatus(r.error, "err");
      return false;
    }
    state.slotBanks = r.value.banks;
    return true;
  }

  function populateSlotPresetSelect() {
    var sel = document.getElementById("sel-slot-preset");
    if (!sel) return;
    var all = STORE ? STORE.listPresets() : (curveEngine.BUILTIN_PRESETS || []);
    var prev = sel.value;
    var html = "<option value=\"\">-- Escolher da biblioteca --</option>";
    for (var i = 0; i < all.length; i++) {
      var p = all[i];
      html += "<option value=\"" + escapeHtml(p.id) + "\">" + escapeHtml(p.name) + " (" + escapeHtml(p.category) + ")</option>";
    }
    sel.innerHTML = html;
    if (prev) sel.value = prev;
  }

  function syncSlotEditorFields() {
    var bank = state.slotBanks[state.activeBank];
    if (!bank) return;
    var totalBadge = document.getElementById("aq-slot-total-badge");
    if (totalBadge) totalBadge.textContent = getTotalSlotCount() + "/100 slots";
    var bankNameInp = document.getElementById("inp-slot-bank-name");
    if (bankNameInp) bankNameInp.value = bank.name || "";

    var slotIdx = clamp(state.selectedSlotIdx, 0, Math.max(0, bank.slots.length - 1));
    state.selectedSlotIdx = slotIdx;
    var sl = bank.slots[slotIdx] || { code: "S1", label: "", presetId: "", empty: true, curve: null };
    var numEl = document.getElementById("aq-edit-slot-num");
    if (numEl) numEl.textContent = String(slotIdx + 1);
    var codeInp = document.getElementById("inp-slot-code");
    if (codeInp) codeInp.value = sl.code || ("S" + (slotIdx + 1));
    var lblInp = document.getElementById("inp-slot-label");
    if (lblInp) lblInp.value = sl.label || "";
    populateSlotPresetSelect();
    var selP = document.getElementById("sel-slot-preset");
    if (selP) selP.value = sl.presetId || "";
  }

  function stepBankOrPage(dir) {
    if (!state.slotBanks.length) return;
    var cols = clamp(parseInt(state.config.slotsPerRow, 10) || 6, 3, 9);
    var bank = state.slotBanks[state.activeBank];
    var totalPages = Math.max(1, Math.ceil(((bank && bank.slots.length) || 1) / cols));
    var nextPage = state.slotPage + dir;
    if (nextPage >= 0 && nextPage < totalPages) {
      state.slotPage = nextPage;
      renderSlotBanks();
      return;
    }
    var nextBank = (state.activeBank + dir + state.slotBanks.length) % state.slotBanks.length;
    state.activeBank = nextBank;
    var targetBank = state.slotBanks[nextBank];
    var targetPages = Math.max(1, Math.ceil(((targetBank && targetBank.slots.length) || 1) / cols));
    state.slotPage = dir > 0 ? 0 : (targetPages - 1);
    state.selectedSlotIdx = 0;
    saveAquinasPatch({ activeBankIndex: nextBank }, false);
    renderSlotBanks();
  }

  function assignPresetToSlot(preset, bankIdx, slotIdx) {
    var bi = clamp(bankIdx !== undefined ? bankIdx : state.activeBank, 0, Math.max(0, state.slotBanks.length - 1));
    var bank = state.slotBanks[bi];
    if (!bank || !preset) return;
    var si = slotIdx;
    if (si === undefined || si === null) {
      si = clamp(state.selectedSlotIdx, 0, Math.max(0, bank.slots.length - 1));
      if (!state.slotEditorOpen) {
        for (var e = 0; e < bank.slots.length; e++) {
          if (bank.slots[e].empty) { si = e; break; }
        }
      }
    }
    var code = suggestCurveCode(preset.name, preset.curve);
    bank.slots[si] = {
      code: code,
      label: String(preset.name || "").slice(0, 64),
      presetId: preset.id ? String(preset.id) : "",
      empty: false,
      curve: JSON.parse(JSON.stringify(preset.curve))
    };
    if (saveSlotBanksToStore()) {
      state.activeBank = bi;
      state.selectedSlotIdx = si;
      renderSlotBanks();
      setStatus("Slot #" + (si + 1) + " (" + bank.name + ") → " + preset.name, "ok");
    }
  }

  function renderSlotBanks() {
    var grid = document.getElementById("aq-slots-grid");
    var dots = document.getElementById("aq-bank-dots");
    var badge = document.getElementById("aq-slot-bank-badge");
    var pageInfo = document.getElementById("aq-slot-page-info");
    if (!grid) return;

    var totalBanks = state.slotBanks.length || 1;
    state.activeBank = clamp(state.activeBank, 0, totalBanks - 1);
    var bank = state.slotBanks[state.activeBank] || { name: "Essenciais", slots: [] };
    var cols = clamp(parseInt(state.config.slotsPerRow, 10) || 6, 3, 9);
    var totalPages = Math.max(1, Math.ceil(Math.max(1, bank.slots.length) / cols));
    state.slotPage = clamp(state.slotPage, 0, totalPages - 1);

    if (badge) {
      badge.textContent = "Banco " + (state.activeBank + 1) + "/" + totalBanks + " · " + bank.name;
    }
    if (pageInfo) {
      if (totalPages > 1) {
        pageInfo.style.display = "";
        pageInfo.textContent = "Pág. " + (state.slotPage + 1) + "/" + totalPages;
      } else {
        pageInfo.style.display = "none";
        pageInfo.textContent = "";
      }
    }

    var startIdx = state.slotPage * cols;
    var endIdx = Math.min(bank.slots.length, startIdx + cols);
    var frag = document.createDocumentFragment();
    for (var absIdxLoop = startIdx; absIdxLoop < endIdx; absIdxLoop++) {
      (function (absIdx) {
        var sl = bank.slots[absIdx] || null;
        if (!sl) return;
        var btn = document.createElement("button");
        btn.type = "button";
        var isEmpty = sl.empty || !sl.curve;
        btn.className = "aq-slot-btn" +
          (isEmpty ? " is-empty" : "") +
          (state.slotEditorOpen && absIdx === state.selectedSlotIdx ? " is-editing" : "");
        btn.title = isEmpty
          ? ("Slot #" + (absIdx + 1) + " vazio — clique para vincular curva")
          : ((sl.label || sl.code) + " — " + curveEngine.describeCurve(sl.curve) + " (Shift ou 2x clique: aplicar)");

        var inner = "";
        if (state.config.showSlotPreviews !== false && !isEmpty) {
          var svgPath = curveEngine.buildCurveSvgPath(sl.curve, 54, 24, 3);
          inner +=
            "<svg class=\"aq-slot-svg\" viewBox=\"0 0 54 24\" preserveAspectRatio=\"none\" aria-hidden=\"true\">" +
            "<line x1=\"3\" y1=\"21\" x2=\"51\" y2=\"3\" stroke=\"rgba(255,255,255,0.12)\" stroke-dasharray=\"2,2\"/>" +
            "<path d=\"" + svgPath + "\" fill=\"none\" stroke=\"" + escapeHtml(state.themeColors.accent) + "\" stroke-width=\"1.8\" stroke-linecap=\"round\"/>" +
            "</svg>";
        }
        inner += "<span class=\"aq-slot-code\">" + escapeHtml(isEmpty ? ("+" + (absIdx + 1)) : (sl.code || ("S" + (absIdx + 1)))) + "</span>";
        if (state.config.showSlotPreviews === false || isEmpty) {
          inner += "<span class=\"aq-slot-num\">" + String(absIdx + 1) + "</span>";
        }
        btn.innerHTML = inner;

        btn.addEventListener("click", function (evt) {
          state.selectedSlotIdx = absIdx;
          if (state.slotEditorOpen) {
            if (!isEmpty) loadCurveIntoEditor(sl.curve, { id: sl.presetId, name: sl.label || sl.code });
            renderSlotBanks();
            return;
          }
          if (isEmpty) {
            state.slotEditorOpen = true;
            applyModularLayout();
            renderSlotBanks();
            setStatus("Slot #" + (absIdx + 1) + " vazio selecionado. Salve uma curva ou escolha um preset.", "");
            return;
          }
          loadCurveIntoEditor(sl.curve, { id: sl.presetId, name: sl.label || sl.code });
          if (state.config.slotClickAction === "apply" || (evt && evt.shiftKey)) {
            applyCurveToSelectedSpans(sl.curve, { id: sl.presetId, name: sl.label || sl.code });
          } else {
            setStatus("Slot #" + (absIdx + 1) + " carregado: " + (sl.label || sl.code), "ok");
          }
        });
        btn.addEventListener("dblclick", function () {
          if (isEmpty) return;
          loadCurveIntoEditor(sl.curve, { id: sl.presetId, name: sl.label || sl.code });
          applyCurveToSelectedSpans(sl.curve, { id: sl.presetId, name: sl.label || sl.code });
        });
        btn.addEventListener("contextmenu", function (evt) {
          if (evt && evt.preventDefault) evt.preventDefault();
          state.selectedSlotIdx = absIdx;
          state.slotEditorOpen = true;
          applyModularLayout();
          renderSlotBanks();
        });
        frag.appendChild(btn);
      })(absIdxLoop);
    }
    grid.innerHTML = "";
    grid.appendChild(frag);

    if (dots) {
      var dFrag = document.createDocumentFragment();
      for (var bi = 0; bi < totalBanks; bi++) {
        (function (idx) {
          var dot = document.createElement("button");
          dot.type = "button";
          dot.className = "aq-bank-dot" + (idx === state.activeBank ? " is-active" : "");
          dot.title = state.slotBanks[idx].name + " (" + (idx + 1) + "/" + totalBanks + ")";
          dot.addEventListener("click", function () {
            state.activeBank = idx;
            state.slotPage = 0;
            state.selectedSlotIdx = 0;
            saveAquinasPatch({ activeBankIndex: idx }, false);
            renderSlotBanks();
          });
          dFrag.appendChild(dot);
        })(bi);
      }
      dots.innerHTML = "";
      dots.appendChild(dFrag);
    }

    if (state.slotEditorOpen) {
      syncSlotEditorFields();
    }
  }

  // ---- Cross-Plugin Send-to-Slot Popover (Aquinas & Augustinus) ----
  function closeSendSlotPopover() {
    state.sendPopover = null;
    var pop = document.getElementById("aq-send-slot-popover");
    if (pop) pop.style.display = "none";
  }

  function openSendSlotPopover(preset) {
    if (!preset) return;
    state.sendPopover = {
      preset: preset,
      target: "aquinas",
      bankIndex: clamp(state.activeBank, 0, Math.max(0, state.slotBanks.length - 1))
    };
    var pop = document.getElementById("aq-send-slot-popover");
    if (pop) pop.style.display = "";
    renderSendSlotPopover();
  }

  function renderSendSlotPopover() {
    var pop = document.getElementById("aq-send-slot-popover");
    if (!pop || !state.sendPopover) return;
    var sp = state.sendPopover;
    var titleEl = document.getElementById("aq-send-popover-title");
    if (titleEl) titleEl.textContent = "Enviar \"" + (sp.preset.name || "Curva") + "\" para Slot";

    Array.prototype.forEach.call(document.querySelectorAll(".aq-pview-btn[data-slot-target]"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-slot-target") === sp.target);
    });

    var banks = [];
    var hintEl = document.getElementById("aq-send-popover-hint");
    if (sp.target === "augustinus") {
      var augRes = (STORE && typeof STORE.getAugustinusSlotBanks === "function")
        ? STORE.getAugustinusSlotBanks()
        : { ok: false, error: "Augustinus indisponível.", banks: [] };
      banks = augRes.banks || [];
      if (hintEl) {
        hintEl.textContent = augRes.ok
          ? "Ao enviar para o Augustinus, a curva também é favoritada automaticamente."
          : (augRes.error || "Não foi possível carregar os bancos do Augustinus.");
      }
    } else {
      banks = state.slotBanks || [];
      if (hintEl) hintEl.textContent = "Clique em qualquer slot do Aquinas para gravar esta curva.";
    }

    var bankSel = document.getElementById("sel-send-bank");
    var grid = document.getElementById("aq-send-slot-grid");
    if (!bankSel || !grid) return;

    if (banks.length === 0) {
      bankSel.innerHTML = "<option value=\"0\">Sem bancos</option>";
      grid.innerHTML = "<div class=\"aq-timeline-empty\" style=\"grid-column:1/-1\">Nenhum banco encontrado.</div>";
      return;
    }

    sp.bankIndex = clamp(sp.bankIndex, 0, banks.length - 1);
    var optsHtml = "";
    for (var bi = 0; bi < banks.length; bi++) {
      optsHtml += "<option value=\"" + bi + "\"" + (bi === sp.bankIndex ? " selected" : "") + ">" +
        escapeHtml("Banco " + (bi + 1) + "/" + banks.length + " · " + (banks[bi].name || ("Banco " + (bi + 1)))) +
        "</option>";
    }
    bankSel.innerHTML = optsHtml;
    bankSel.value = String(sp.bankIndex);

    var bank = banks[sp.bankIndex];
    var slots = (bank && Array.isArray(bank.slots)) ? bank.slots : [];
    var frag = document.createDocumentFragment();
    for (var si = 0; si < slots.length; si++) {
      (function (slotIdx, sl) {
        var isOccupied = sp.target === "augustinus"
          ? Boolean(sl && sl.type && sl.type !== "EMPTY")
          : Boolean(sl && !sl.empty && sl.curve);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "aq-send-slot-btn" + (isOccupied ? " is-occupied" : "");
        btn.title = isOccupied
          ? ("Slot #" + (slotIdx + 1) + ": " + (sl.label || sl.code) + " (clique para substituir)")
          : ("Slot #" + (slotIdx + 1) + " vazio");
        var codeTxt = isOccupied ? (sl.code || ("S" + (slotIdx + 1))) : "Livre";
        btn.innerHTML = "<span class=\"aq-send-slot-num\">#" + (slotIdx + 1) + "</span><span>" + escapeHtml(codeTxt) + "</span>";
        btn.addEventListener("click", function () {
          if (sp.target === "augustinus") {
            if (!STORE || typeof STORE.assignPresetToAugustinusSlot !== "function") {
              setStatus("Integração com Augustinus indisponível.", "err");
              return;
            }
            var code = suggestCurveCode(sp.preset.name, sp.preset.curve).slice(0, 4);
            var r = STORE.assignPresetToAugustinusSlot({
              bankIndex: sp.bankIndex,
              slotIndex: slotIdx,
              preset: sp.preset,
              code: code
            });
            if (!r.ok) {
              setStatus(r.error, "err");
              return;
            }
            dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { id: sp.preset.id, favorite: true });
            dispatchCepEvent("com.totustuusmariae.augustinus.slotsUpdated", { source: PLUGIN_ID, targetId: r.targetId });
            renderPresetsGrid();
            renderHubBusCommands();
            closeSendSlotPopover();
            setStatus("Enviado para Augustinus · " + r.bankName + " · Slot #" + r.slotNumber + "!", "ok");
          } else {
            assignPresetToSlot(sp.preset, sp.bankIndex, slotIdx);
            closeSendSlotPopover();
          }
        });
        frag.appendChild(btn);
      })(si, slots[si]);
    }
    grid.innerHTML = "";
    grid.appendChild(frag);
  }

  // ---- Presets Library Grid ----
  function generateQuickPresetName(curve) {
    var base = "Minha Curva";
    if (curve && curve.type === "bezier") {
      var outP = Math.round(clamp(Number(curve.x1) || 0, 0, 1) * 100);
      var inP = Math.round(clamp(1 - (Number(curve.x2) || 0), 0, 1) * 100);
      base = "Bézier " + outP + "% / " + inP + "%";
    } else if (curve && curve.type === "elastic") {
      var ed = curve.direction === "in" ? "In" : (curve.direction === "inOut" ? "InOut" : "Out");
      base = "Elastic " + ed + " (" + Number(curve.amplitude || 0).toFixed(2) + ")";
    } else if (curve && curve.type === "bounce") {
      var bd = curve.direction === "in" ? "In" : (curve.direction === "inOut" ? "InOut" : "Out");
      base = "Bounce " + bd + " (" + (curve.bounces || 3) + "x)";
    } else if (curve && curve.type === "back") {
      var kd = curve.direction === "in" ? "In" : (curve.direction === "inOut" ? "InOut" : "Out");
      base = "Back " + kd + " (" + Number(curve.overshoot || 1.7).toFixed(2) + ")";
    } else if (curve && curve.type === "multipoint") {
      base = "Multi-Ponto (" + ((curve.points && curve.points.length) || 3) + " pts)";
    } else if (curve && curve.type === "linear") {
      base = "Linear";
    }
    if (!STORE) return base;
    var existing = STORE.listPresets().filter(function (p) { return !p.builtin; });
    var namesMap = {};
    for (var i = 0; i < existing.length; i++) {
      namesMap[String(existing[i].name || "").toLowerCase()] = true;
    }
    if (!namesMap[base.toLowerCase()]) return base;
    var n = 2;
    while (namesMap[(base + " " + n).toLowerCase()] && n < 500) n++;
    return (base + " " + n).slice(0, 64);
  }

  function renderPresetsGrid() {
    var grid = document.getElementById("aq-presets-grid");
    if (!grid || !STORE) return;
    var all = STORE.listPresets();
    var q = state.presetQuery.trim();
    var cat = state.presetCategory;

    var filtered = all.filter(function (p) {
      if (cat === "CUSTOM" && p.builtin) return false;
      if (cat === "FAV" && !p.favorite) return false;
      if (cat !== "ALL" && cat !== "CUSTOM" && cat !== "FAV" && p.category !== cat) return false;
      if (q) {
        if (searchHelper && typeof searchHelper.scoreMatch === "function") {
          return searchHelper.scoreMatch(q, p.name + " " + p.category) > 0;
        }
        return (p.name + " " + p.category).toLowerCase().indexOf(q.toLowerCase()) !== -1;
      }
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = "<div class=\"aq-timeline-empty\" style=\"grid-column:1/-1\">Nenhum preset encontrado para este filtro.</div>";
      return;
    }

    var frag = document.createDocumentFragment();
    for (var i = 0; i < filtered.length; i++) {
      (function (p) {
        var card = document.createElement("div");
        card.className = "aq-preset-card";
        var svgPath = curveEngine.buildCurveSvgPath(p.curve, 90, 40, 6);
        var starSvg = p.favorite
          ? "<svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><polygon points=\"12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2\"/></svg>"
          : "<svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><polygon points=\"12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2\"/></svg>";

        card.innerHTML =
          "<svg class=\"aq-preset-svg\" viewBox=\"0 0 90 40\" preserveAspectRatio=\"none\">" +
          "<line x1=\"6\" y1=\"34\" x2=\"84\" y2=\"6\" stroke=\"rgba(255,255,255,0.12)\" stroke-dasharray=\"2,2\"/>" +
          "<path d=\"" + svgPath + "\" fill=\"none\" stroke=\"" + escapeHtml(state.themeColors.accent) + "\" stroke-width=\"2\" stroke-linecap=\"round\"/>" +
          "</svg>" +
          "<div class=\"aq-preset-name\" title=\"" + escapeHtml(p.name) + "\">" + escapeHtml(p.name) + "</div>" +
          (!p.builtin
            ? "<div class=\"aq-preset-rename-row\" style=\"display:none\">" +
              "<input type=\"text\" class=\"ttm-input aq-preset-rename-inp\" maxlength=\"64\" value=\"" + escapeHtml(p.name) + "\" />" +
              "<button type=\"button\" class=\"aq-icon-btn js-rename-ok\" title=\"Salvar nome\"><svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><polyline points=\"20 6 9 17 4 12\"/></svg></button>" +
              "<button type=\"button\" class=\"aq-icon-btn js-rename-cancel\" title=\"Cancelar\">×</button>" +
              "</div>"
            : "") +
          "<div class=\"aq-preset-foot\">" +
          "<span class=\"aq-preset-cat\">" + escapeHtml(p.category) + "</span>" +
          "<div class=\"aq-row-tight\" style=\"gap:3px\">" +
          "<button type=\"button\" class=\"aq-icon-btn js-send-slot\" title=\"Enviar para o slot ativo\"><svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><path d=\"M12 9v6M9 12h6\"/></svg></button>" +
          "<button type=\"button\" class=\"aq-icon-btn js-fav" + (p.favorite ? " is-fav" : "") + "\" title=\"Favoritar no Augustinus\">" + starSvg + "</button>" +
          "<button type=\"button\" class=\"aq-icon-btn js-apply\" title=\"Aplicar direto nos trechos selecionados\"><svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><polyline points=\"20 6 9 17 4 12\"/></svg></button>" +
          (!p.builtin ? "<button type=\"button\" class=\"aq-icon-btn js-rename\" title=\"Renomear preset\"><svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z\"/></svg></button>" : "") +
          (!p.builtin ? "<button type=\"button\" class=\"aq-icon-btn js-del\" title=\"Excluir preset\"><svg class=\"aq-ico aq-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><polyline points=\"3 6 5 6 21 6\"/><path d=\"M19 6l-1 14H6L5 6\"/></svg></button>" : "") +
          "</div></div>";

        card.addEventListener("click", function () {
          loadCurveIntoEditor(p.curve, p);
          setStatus("Curva carregada: " + p.name, "ok");
        });
        var sendSlotBtn = card.querySelector(".js-send-slot");
        if (sendSlotBtn) {
          sendSlotBtn.addEventListener("click", function (evt) {
            if (evt && evt.stopPropagation) evt.stopPropagation();
            openSendSlotPopover(p);
          });
        }
        card.querySelector(".js-fav").addEventListener("click", function (evt) {
          if (evt && evt.stopPropagation) evt.stopPropagation();
          var r = STORE.toggleFavorite(p.id);
          if (r.ok) {
            dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { id: p.id, favorite: r.favorite });
            renderPresetsGrid();
            renderHubBusCommands();
          }
        });
        card.querySelector(".js-apply").addEventListener("click", function (evt) {
          if (evt && evt.stopPropagation) evt.stopPropagation();
          loadCurveIntoEditor(p.curve, p);
          applyCurveToSelectedSpans(p.curve, p);
        });
        var renameBtn = card.querySelector(".js-rename");
        var renameRow = card.querySelector(".aq-preset-rename-row");
        var nameDiv = card.querySelector(".aq-preset-name");
        if (renameBtn && renameRow && nameDiv) {
          var renameInp = renameRow.querySelector(".aq-preset-rename-inp");
          var renameOkBtn = renameRow.querySelector(".js-rename-ok");
          var renameCancelBtn = renameRow.querySelector(".js-rename-cancel");
          function closeRename() {
            renameRow.style.display = "none";
            nameDiv.style.display = "";
          }
          function commitRename() {
            if (!STORE || typeof STORE.renameCustomPreset !== "function") return;
            var nextName = renameInp ? String(renameInp.value || "").trim() : "";
            var rr = STORE.renameCustomPreset(p.id, nextName);
            if (!rr.ok) {
              setStatus(rr.error, "err");
              return;
            }
            if (typeof STORE.getSlotBanks === "function") {
              var sb = STORE.getSlotBanks();
              if (sb && Array.isArray(sb.banks)) state.slotBanks = sb.banks;
            }
            dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { renamed: p.id, name: rr.preset.name });
            renderPresetsGrid();
            renderSlotBanks();
            renderHubBusCommands();
            setStatus("Preset renomeado para: " + rr.preset.name, "ok");
          }
          renameBtn.addEventListener("click", function (evt) {
            if (evt && evt.stopPropagation) evt.stopPropagation();
            var opening = renameRow.style.display === "none";
            if (opening) {
              nameDiv.style.display = "none";
              renameRow.style.display = "";
              if (renameInp) {
                renameInp.value = p.name;
                if (typeof renameInp.focus === "function") renameInp.focus();
                if (typeof renameInp.select === "function") renameInp.select();
              }
            } else {
              closeRename();
            }
          });
          if (renameInp) {
            renameInp.addEventListener("click", function (evt) {
              if (evt && evt.stopPropagation) evt.stopPropagation();
            });
            renameInp.addEventListener("keydown", function (evt) {
              if (!evt) return;
              if (evt.stopPropagation) evt.stopPropagation();
              if (evt.key === "Enter") {
                if (evt.preventDefault) evt.preventDefault();
                commitRename();
              } else if (evt.key === "Escape") {
                if (evt.preventDefault) evt.preventDefault();
                closeRename();
              }
            });
          }
          if (renameOkBtn) {
            renameOkBtn.addEventListener("click", function (evt) {
              if (evt && evt.stopPropagation) evt.stopPropagation();
              commitRename();
            });
          }
          if (renameCancelBtn) {
            renameCancelBtn.addEventListener("click", function (evt) {
              if (evt && evt.stopPropagation) evt.stopPropagation();
              closeRename();
            });
          }
        }
        var delBtn = card.querySelector(".js-del");
        if (delBtn) {
          delBtn.addEventListener("click", function (evt) {
            if (evt && evt.stopPropagation) evt.stopPropagation();
            STORE.deleteCustomPreset(p.id);
            dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { deleted: p.id });
            renderPresetsGrid();
            renderHubBusCommands();
          });
        }
        frag.appendChild(card);
      })(filtered[i]);
    }
    grid.innerHTML = "";
    grid.appendChild(frag);
  }

  function updateSettingsAccordionBadges() {
    var bVis = document.getElementById("aq-acc-badge-visual");
    if (bVis) {
      var ornMap = { aquinas: "Aquinas", gothic: "Gótica", minimal: "Minimal", off: "Sem orn." };
      var csMap = { gradient: "Gradiente", solid: "Sólida", glow: "Brilho" };
      bVis.textContent = (ornMap[state.config.ornamentStyle] || "Aquinas") + " · " + (csMap[state.config.curveStyle] || "Gradiente");
    }
    var bEng = document.getElementById("aq-acc-badge-engine");
    if (bEng) {
      var syncMap = { fast: "Ao vivo", eco: "Eco 1s", manual: "Manual" };
      var spanCount = STORE ? STORE.getBakedSpanCount() : 0;
      bEng.textContent = (syncMap[state.config.liveSyncMode] || "Ao vivo") + " · " + spanCount + " spans";
    }
    var bHub = document.getElementById("aq-acc-badge-hub");
    if (bHub && STORE) {
      var p = STORE.buildHubBusPayload();
      var cnt = (p && Array.isArray(p.commands)) ? p.commands.length : 0;
      bHub.textContent = cnt + " cmds";
    }
  }

  function renderHubBusCommands() {
    var box = document.getElementById("aq-hub-cmd-list");
    if (!box || !STORE) return;
    var payload = STORE.buildHubBusPayload();
    var cmds = payload.commands || [];
    var html = "";
    for (var i = 0; i < cmds.length; i++) {
      html += "<div class=\"aq-list-item\"><span>" + escapeHtml(cmds[i].name) + "</span><span class=\"ttm-badge\" style=\"font-size:9px\">HUB</span></div>";
    }
    box.innerHTML = html;
    updateSettingsAccordionBadges();
  }

  function updateSpanCacheLabel() {
    var el = document.getElementById("aq-span-cache-info");
    if (el && STORE) {
      el.textContent = "Spans salvos para re-edição: " + STORE.getBakedSpanCount();
    }
    updateSettingsAccordionBadges();
  }

  function syncSettingsUIFromConfig() {
    var cfg = state.config;
    var map = [
      ["cfg-max-keys", String(cfg.maxKeysPerSpan || 600)],
      ["cfg-live-sync", cfg.liveSyncMode || "fast"],
      ["cfg-ornament-style", cfg.ornamentStyle || "aquinas"],
      ["cfg-grid-style", cfg.gridStyle || "golden"],
      ["cfg-curve-thickness", String(cfg.curveThickness || 2.6)],
      ["cfg-curve-style", cfg.curveStyle || "gradient"],
      ["cfg-presets-view", cfg.presetsViewMode || "compact"],
      ["cfg-slots-cols", String(cfg.slotsPerRow || 6)],
      ["cfg-slot-click", cfg.slotClickAction || "load"],
      ["cfg-art-graph", cfg.screenArtGraph || "assets/art-aquinas.jpg"],
      ["cfg-art-presets", cfg.screenArtPresets || "assets/art-augustine.jpg"],
      ["cfg-art-settings", cfg.screenArtSettings || "assets/art-mary.jpg"]
    ];
    for (var i = 0; i < map.length; i++) {
      var el = document.getElementById(map[i][0]);
      if (el) el.value = map[i][1];
    }
    var ov = document.getElementById("cfg-speed-overlay");
    if (ov) ov.checked = Boolean(cfg.showSpeedOverlay);
    var spPrev = document.getElementById("cfg-slot-previews");
    if (spPrev) spPrev.checked = cfg.showSlotPreviews !== false;
    var barPrev = document.getElementById("cfg-show-preview-bar");
    if (barPrev) barPrev.checked = cfg.showPreviewBar !== false;
    var mtChk = document.getElementById("cfg-show-mini-timeline");
    if (mtChk) mtChk.checked = cfg.showMiniTimeline !== false;
    var cbChk = document.getElementById("cfg-clamp-bounds");
    if (cbChk) cbChk.checked = Boolean(cfg.clampGraphBounds);
    var selMode = document.getElementById("sel-apply-mode");
    if (selMode) {
      var am = cfg.applyMode || "smart_bake";
      selMode.value = (
        am === "native_exact" ||
        am === "native_bezier" ||
        am === "native_ease_out" ||
        am === "native_ease_in" ||
        am === "native_hold"
      )
        ? (am + ":1frame")
        : (am + ":" + (cfg.density || "1frame"));
    }
    syncApplyModeVisuals();
    updateSettingsAccordionBadges();
  }

  // ---- Native .prfpset (2kf Bezier) Export Drawer ----
  function updatePrfpsetCurveWarning() {
    var warnEl = document.getElementById("aq-prfpset-warn");
    if (!warnEl) return;
    var isNative = (!state.curve || state.curve.type === "bezier" || state.curve.type === "linear");
    warnEl.style.display = isNative ? "none" : "";
    var warnTxt = document.getElementById("aq-prfpset-warn-text");
    if (warnTxt && !isNative) {
      warnTxt.textContent = "Curvas '" + state.curve.type + "' não cabem em 2 keyframes nativos no Premiere Pro.";
    }
  }

  function syncPrfpsetDrawerFromActiveSpan() {
    var nameInp = document.getElementById("inp-prfpset-name");
    var propSel = document.getElementById("sel-prfpset-prop");
    var sInp = document.getElementById("inp-prfpset-start");
    var eInp = document.getElementById("inp-prfpset-end");
    var dInp = document.getElementById("inp-prfpset-dur");
    if (nameInp && !nameInp.value.trim()) {
      nameInp.value = (state.activePresetMeta && state.activePresetMeta.name)
        ? ("Aquinas " + state.activePresetMeta.name).slice(0, 64)
        : "Aquinas Ease";
    }
    var sp = getActiveSpan();
    if (sp) {
      var pd = String(sp.propDisplayName || "").toLowerCase();
      var mappedProp = "scale";
      if (pd.indexOf("rot") !== -1) mappedProp = "rotation";
      else if (pd.indexOf("pos") !== -1) mappedProp = "position";
      else if (pd.indexOf("opac") !== -1) mappedProp = "opacity";
      if (propSel) propSel.value = mappedProp;
      if (sInp) sInp.value = Array.isArray(sp.startValue) ? sp.startValue.join(",") : String(sp.startValue);
      if (eInp) eInp.value = Array.isArray(sp.endValue) ? sp.endValue.join(",") : String(sp.endValue);
      if (dInp) {
        var dur = Math.max(0.05, Number(sp.endSec) - Number(sp.startSec));
        dInp.value = dur.toFixed(2);
      }
    }
    updatePrfpsetCurveWarning();
  }

  function parsePrfpsetFieldValue(raw, isPoint) {
    var s = String(raw || "").trim();
    if (isPoint) {
      var parts = s.split(/[,\s:;]+/).filter(Boolean);
      if (parts.length !== 2) return NaN;
      return [parseFloat(parts[0]), parseFloat(parts[1])];
    }
    return parseFloat(s);
  }

  function saveAquinasPatch(patch, redrawVisuals) {
    if (!STORE) {
      Object.assign(state.config, patch);
      if (redrawVisuals) applyHubTheme();
      return;
    }
    var r = STORE.saveConfig(patch);
    if (!r.ok) {
      setStatus(r.error, "err");
      return;
    }
    state.config = r.value;
    if (redrawVisuals) applyHubTheme();
  }

  function switchTab(name) {
    state.activeTab = name;
    var bar = document.getElementById("aq-bar");
    if (bar) bar.classList.toggle("is-status-only", name !== "graph"); // em Config só o aviso aparece
    Array.prototype.forEach.call(document.querySelectorAll(".aq-tab[data-tab]"), function (b) {
      b.classList.toggle("ttm-btn-active", b.getAttribute("data-tab") === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".aq-section"), function (sec) {
      sec.classList.toggle("is-active", sec.id === "tab-" + name);
    });
    updateTabArtwork(name);
    if (name === "graph") {
      applyModularLayout();
      drawGraph();
      renderSlotBanks();
      renderPresetsGrid();
    } else if (name === "settings") {
      stopPreview(true);
      renderHubBusCommands();
      updateSpanCacheLabel();
      syncSettingsUIFromConfig();
    }
  }

  function setPresetsView(view) {
    saveAquinasPatch({ presetsViewMode: view }, false);
    applyModularLayout();
    syncSettingsUIFromConfig();
    if (view === "expanded" || view === "both") renderPresetsGrid();
    if (view === "compact" || view === "both") renderSlotBanks();
  }

  /** Menus (tipo de curva, presets e "Mais ações"): fecham ao escolher, ao clicar fora e no Esc. */
  function bindMenus() {
    function closeMenus(except) {
      Array.prototype.forEach.call(document.querySelectorAll(".aq-menu"), function (m) { if (m !== except) m.open = false; });
    }
    document.addEventListener("click", function (evt) {
      var t = evt && evt.target;
      var menu = t && t.closest ? t.closest(".aq-menu") : null;
      closeMenus(menu && !t.closest(".aq-menu-list button") ? menu : null);
    });
    // Perto do rodapé o menu abre para cima, senão ficaria cortado
    Array.prototype.forEach.call(document.querySelectorAll(".aq-menu"), function (m) {
      m.addEventListener("toggle", function () {
        var list = m.querySelector(".aq-menu-list");
        var bar = document.getElementById("aq-bar");
        var wrap = document.getElementById("aq-graph-wrap");
        if (m.id === "aq-mode-menu" && wrap) wrap.classList.toggle("is-menu-open", m.open);
        if (!m.open || !list || !bar || m.id === "aq-more-menu") return;
        if (m.id === "aq-mode-menu") {
          // Painel baixo: a lista usa até o fim da tela e rola se precisar
          var left = (window.innerHeight - m.getBoundingClientRect().bottom) / (state.uiZoomNow || 1);
          list.style.maxHeight = Math.max(120, Math.floor(left) - 12) + "px";
          return;
        }
        m.classList.remove("aq-menu-up");
        var room = m.getBoundingClientRect().top;
        if (list.getBoundingClientRect().bottom > bar.getBoundingClientRect().top && room > list.offsetHeight) m.classList.add("aq-menu-up");
      });
    });
    // No gráfico o clique vira arraste e não chega até o documento
    document.addEventListener("pointerdown", function (evt) {
      if (evt && evt.target && evt.target.id === "aq-canvas") closeMenus(null);
    }, true);
    document.addEventListener("keydown", function (evt) { if (evt && evt.key === "Escape") closeMenus(null); });
    if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("blur", function () { closeMenus(null); });
  }

  function bindUIEvents() {
    document.addEventListener("click", function (evt) {
      var btn = evt.target && evt.target.closest ? evt.target.closest(".ttm-btn") : null;
      if (btn && themeEngine && typeof themeEngine.spawnRipple === "function") {
        themeEngine.spawnRipple(btn, evt);
      }
    });

    // Keyboard Undo / Redo (guarded against text inputs)
    document.addEventListener("keydown", function (evt) {
      if (!evt || !(evt.ctrlKey || evt.metaKey) || evt.altKey) return;
      if (isTextField(evt.target)) return;
      var k = String(evt.key || "").toLowerCase();
      if (k === "z" && evt.shiftKey) {
        if (evt.preventDefault) evt.preventDefault();
        performRedo();
      } else if (k === "z") {
        if (evt.preventDefault) evt.preventDefault();
        performUndo();
      } else if (k === "y") {
        if (evt.preventDefault) evt.preventDefault();
        performRedo();
      }
    });

    Array.prototype.forEach.call(document.querySelectorAll(".aq-tab[data-tab]"), function (b) {
      b.addEventListener("click", function () { switchTab(b.getAttribute("data-tab")); });
    });

    var presetsShortcut = document.getElementById("btn-tab-presets-shortcut");
    if (presetsShortcut) {
      presetsShortcut.addEventListener("click", function () {
        if (state.config.presetsViewMode === "collapsed" || state.config.presetsViewMode === "compact") setPresetsView("both");
        switchTab("graph");
        var dock = document.getElementById("aq-presets-dock");
        if (dock && typeof dock.scrollIntoView === "function") {
          dock.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll(".aq-mode-btn"), function (b) {
      b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
    });

    var targetToggle = document.getElementById("btn-target-toggle");
    if (targetToggle) {
      targetToggle.addEventListener("click", function () {
        saveAquinasPatch({ timelineOpen: !state.config.timelineOpen }, false);
        applyModularLayout();
      });
    }
    var valuesHead = document.getElementById("aq-values-head");
    if (valuesHead) {
      valuesHead.addEventListener("click", function () {
        // Só vira preferência nas curvas em que a gaveta não abre sozinha; o clique chega antes de ela mudar
        if (!modeNeedsValues()) saveAquinasPatch({ valuesOpen: !document.getElementById("aq-values").open }, false);
      });
      document.getElementById("aq-values").addEventListener("toggle", function () { fitScreen(); drawGraph(); });
    }
    [["btn-zoom-out", -0.1], ["btn-zoom-in", 0.1]].forEach(function (z) {
      var zoomBtn = document.getElementById(z[0]);
      if (zoomBtn) zoomBtn.addEventListener("click", function () { stepZoom(z[1]); });
    });
    var zoomAuto = document.getElementById("btn-zoom-auto");
    if (zoomAuto) {
      zoomAuto.addEventListener("click", function () {
        saveAquinasPatch({ uiZoom: 0 }, false);
        fitScreen();
        drawGraph();
      });
    }
    bindMenus();

    // Quick-Ease 1-click bar (stays in dual/speed mode when clicking Bezier presets)
    var QUICK_EASE_CURVES = {
      "easy-ease": { name: "Easy Ease", curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 } },
      "ease-in": { name: "Ease In", curve: { type: "bezier", x1: 0.42, y1: 0, x2: 1, y2: 1 } },
      "ease-out": { name: "Ease Out", curve: { type: "bezier", x1: 0, y1: 0, x2: 0.58, y2: 1 } },
      "snappy": { name: "Snappy", curve: { type: "bezier", x1: 0.80, y1: 0, x2: 0.20, y2: 1 } },
      "linear": { name: "Linear", curve: { type: "bezier", x1: 0, y1: 0, x2: 1, y2: 1 } }
    };
    Array.prototype.forEach.call(document.querySelectorAll(".aq-quick-btn[data-quick-ease]"), function (qb) {
      qb.addEventListener("click", function () {
        var key = qb.getAttribute("data-quick-ease");
        if (key === "hold") {
          var curMd = getSelectedModeAndDensity();
          if (curMd.applyMode !== "native_hold") {
            state.lastCurveApplyMode = curMd.applyMode || "smart_bake";
          }
          var selM = document.getElementById("sel-apply-mode");
          if (selM) selM.value = "native_hold:1frame";
          state.config.applyMode = "native_hold";
          saveAquinasPatch({ applyMode: "native_hold", density: "1frame" }, false);
          syncApplyModeVisuals();
          drawGraph();
          setStatus("Modo Hold (Degrau · 2kf) ativo. Clique em Aplicar Curva (ou escolha outra curva para sair).", "warn");
          return;
        }
        var spec = QUICK_EASE_CURVES[key];
        if (!spec) return;
        var exitedHold = exitNativeHoldIfNeeded(false);
        Array.prototype.forEach.call(document.querySelectorAll(".aq-quick-btn[data-quick-ease]"), function (other) {
          other.classList.toggle("is-active", other.getAttribute("data-quick-ease") === key);
        });
        loadCurveIntoEditor(spec.curve, { id: key, name: spec.name });
        setStatus(
          exitedHold
            ? ("Saiu do Hold · Curva rápida carregada: " + spec.name)
            : ("Curva rápida carregada: " + spec.name),
          "ok"
        );
      });
    });

    // Clean UI Accordions & collapsible inner drawers
    Array.prototype.forEach.call(document.querySelectorAll(".aq-acc-head"), function (head) {
      head.addEventListener("click", function () {
        var card = head.parentNode;
        if (!card || !card.classList) return;
        var isOpen = card.classList.toggle("is-open");
        if (head.setAttribute) head.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".aq-toggle-link[data-drawer-target]"), function (tgl) {
      tgl.addEventListener("click", function () {
        var targetId = tgl.getAttribute("data-drawer-target");
        var drawer = targetId ? document.getElementById(targetId) : null;
        if (!drawer || !drawer.classList) return;
        var isOpen = drawer.classList.toggle("is-open");
        tgl.classList.toggle("is-open", isOpen);
        if (tgl.setAttribute) tgl.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    });

    // Quick Save current curve directly to "Meus Presets"
    var quickSaveBtn = document.getElementById("btn-quick-save-preset");
    if (quickSaveBtn) {
      quickSaveBtn.addEventListener("click", function () {
        if (!STORE) return;
        var autoName = generateQuickPresetName(state.curve);
        var res = STORE.saveCustomPreset({
          name: autoName,
          category: "Meus Presets",
          curve: state.curve,
          favorite: false
        });
        if (!res.ok) {
          setStatus(res.error, "err");
          return;
        }
        state.activePresetMeta = res.preset;
        dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { id: res.preset.id });
        renderPresetsGrid();
        renderHubBusCommands();
        populateSlotPresetSelect();
        setStatus("Curva salva em Meus Presets: \"" + res.preset.name + "\" (edite o nome na biblioteca).", "ok");
      });
    }

    // Native .prfpset Export Drawer
    var prfToggle = document.getElementById("btn-prfpset-toggle");
    var prfDrawer = document.getElementById("aq-prfpset-drawer");
    var prfClose = document.getElementById("btn-close-prfpset");
    if (prfToggle && prfDrawer) {
      prfToggle.addEventListener("click", function () {
        var open = prfDrawer.style.display === "none";
        prfDrawer.style.display = open ? "" : "none";
        prfToggle.classList.toggle("is-active", open);
        if (open) syncPrfpsetDrawerFromActiveSpan();
      });
    }
    if (prfClose && prfDrawer) {
      prfClose.addEventListener("click", function () {
        prfDrawer.style.display = "none";
        if (prfToggle) prfToggle.classList.remove("is-active");
      });
    }
    var prfPropSel = document.getElementById("sel-prfpset-prop");
    if (prfPropSel && prfpsetExporter) {
      prfPropSel.addEventListener("change", function () {
        var spec = prfpsetExporter.PROPERTY_SPECS[prfPropSel.value];
        if (!spec) return;
        var sEl = document.getElementById("inp-prfpset-start");
        var eEl = document.getElementById("inp-prfpset-end");
        if (sEl) sEl.value = Array.isArray(spec.defaultStart) ? spec.defaultStart.join(",") : String(spec.defaultStart);
        if (eEl) eEl.value = Array.isArray(spec.defaultEnd) ? spec.defaultEnd.join(",") : String(spec.defaultEnd);
      });
    }
    var prfDownload = document.getElementById("btn-download-prfpset");
    if (prfDownload) {
      prfDownload.addEventListener("click", function () {
        if (!prfpsetExporter) {
          setStatus("Exportador .prfpset não carregou no painel.", "err");
          return;
        }
        var propKey = (document.getElementById("sel-prfpset-prop") && document.getElementById("sel-prfpset-prop").value) || "scale";
        var isPoint = propKey === "position";
        var modeSel = document.getElementById("sel-apply-mode");
        var interpMode = (modeSel && String(modeSel.value).indexOf("native_hold") === 0) ? "hold" : "bezier";
        var bakedChk = document.getElementById("chk-prfpset-baked");
        var result = prfpsetExporter.buildNativePrfpsetXml({
          name: (document.getElementById("inp-prfpset-name") && document.getElementById("inp-prfpset-name").value) || "Aquinas Ease",
          property: propKey,
          anchorMode: (document.getElementById("sel-prfpset-anchor") && document.getElementById("sel-prfpset-anchor").value) || "scale",
          durationSec: parseFloat((document.getElementById("inp-prfpset-dur") && document.getElementById("inp-prfpset-dur").value) || "1"),
          startValue: parsePrfpsetFieldValue(document.getElementById("inp-prfpset-start") && document.getElementById("inp-prfpset-start").value, isPoint),
          endValue: parsePrfpsetFieldValue(document.getElementById("inp-prfpset-end") && document.getElementById("inp-prfpset-end").value, isPoint),
          curve: state.curve,
          interpMode: interpMode,
          allowBakedFallback: Boolean(bakedChk && bakedChk.checked),
          fps: state.seq.fps || 30,
          curveEngine: curveEngine
        });
        if (!result.ok) {
          setStatus(result.error, "err");
          return;
        }
        var blob = new Blob([result.xml], { type: "application/xml" });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = result.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatus(
          result.warning
            ? (result.fileName + " exportado. " + result.warning)
            : (".prfpset nativo (2 keyframes reais) exportado: " + result.fileName),
          result.warning ? "warn" : "ok"
        );
      });
    }

    // Graph toolbar controls
    var linkBtn = document.getElementById("btn-link-handles");
    if (linkBtn) {
      linkBtn.addEventListener("click", function () {
        var next = !bothHandlesSelected();
        state.selectedHandles = { p1: next, p2: next };
        syncGraphToolbarUI();
        drawGraph();
        setStatus(next ? "2 alças vinculadas: arraste ou ajuste % para acelerar/desacelerar uniformemente." : "Alças independentes.", "");
      });
    }
    var clampBtn = document.getElementById("btn-clamp-bounds");
    if (clampBtn) {
      clampBtn.addEventListener("click", function () {
        var nextClamp = !state.config.clampGraphBounds;
        if (nextClamp && state.curve.type === "bezier" && (state.curve.y1 < 0 || state.curve.y1 > 1 || state.curve.y2 < 0 || state.curve.y2 > 1)) {
          pushHistorySnapshot(captureCurveSnapshot());
        }
        saveAquinasPatch({ clampGraphBounds: nextClamp }, false);
        if (nextClamp && state.curve.type === "bezier") {
          state.curve.y1 = clamp(state.curve.y1, 0, 1);
          state.curve.y2 = clamp(state.curve.y2, 0, 1);
        }
        renderParamControls();
        syncGraphToolbarUI();
        syncSettingsUIFromConfig();
        drawGraph();
        setStatus(nextClamp ? "Snap Limites ativado (linhas 0.0 e 1.0 travadas)." : "Snap Limites desligado (alças livres).", "");
      });
    }
    var modeHelpBtn = document.getElementById("btn-mode-help");
    if (modeHelpBtn) {
      modeHelpBtn.addEventListener("click", function () {
        var box = document.getElementById("aq-mode-help-box");
        if (!box) return;
        var open = box.style.display === "none";
        box.style.display = open ? "" : "none";
        modeHelpBtn.classList.toggle("is-active", open);
      });
    }
    var undoBtn = document.getElementById("btn-undo");
    if (undoBtn) undoBtn.addEventListener("click", function () { performUndo(); });
    var redoBtn = document.getElementById("btn-redo");
    if (redoBtn) redoBtn.addEventListener("click", function () { performRedo(); });

    // Fixed Preview Play/Pause (stops immediately when continuous; promotes burst to continuous Play)
    document.getElementById("btn-preview-toggle").addEventListener("click", function () {
      if (state.previewContinuous) {
        stopPreview(true);
      } else {
        state.previewContinuous = true;
        state.previewUntilTs = 0;
        var now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
        state.previewStartTs = now;
        updatePreviewToggleIcon();
        if (!state.previewRafId && typeof requestAnimationFrame === "function") {
          state.previewRafId = requestAnimationFrame(previewTick);
        }
      }
    });
    document.getElementById("sel-preview-dur").addEventListener("change", function (e) {
      state.previewDurMs = parseInt(e.target.value, 10) || 1000;
      triggerPreviewBurst();
    });

    document.getElementById("btn-apply-curve").addEventListener("click", function () {
      applyCurveToSelectedSpans(state.curve, state.activePresetMeta);
    });
    document.getElementById("btn-unbake").addEventListener("click", function () {
      applyCurveToSelectedSpans({ type: "linear" }, { id: "linear", name: "Linear" }, "unbake");
    });
    document.getElementById("btn-copy-curve").addEventListener("click", function () {
      state.clipboardCurve = JSON.parse(JSON.stringify(state.curve));
      setStatus("Curva copiada: " + curveEngine.describeCurve(state.curve), "ok");
    });
    document.getElementById("btn-paste-curve").addEventListener("click", function () {
      if (!state.clipboardCurve) {
        setStatus("Nenhuma curva copiada ainda.", "warn");
        return;
      }
      loadCurveIntoEditor(state.clipboardCurve, null);
      setStatus("Curva colada no editor.", "ok");
    });
    document.getElementById("sel-apply-mode").addEventListener("change", function () {
      var md = getSelectedModeAndDensity();
      if (md.applyMode !== "native_hold") {
        state.lastCurveApplyMode = md.applyMode;
      }
      state.config.applyMode = md.applyMode;
      state.config.density = md.density;
      saveAquinasPatch({ applyMode: md.applyMode, density: md.density }, false);
      syncApplyModeVisuals();
      drawGraph();
      if (md.applyMode === "native_exact" && NATIVE_EXACT) {
        NATIVE_EXACT.ping().then(function () {
          setStatus("Curva nativa exata: Motor TTM pronto.", "ok");
        }, function (e) { setStatus(e.message, "warn"); });
      }
    });

    // Send-to-Slot Popover controls (Aquinas + Augustinus)
    var closePopBtn = document.getElementById("btn-close-send-popover");
    if (closePopBtn) closePopBtn.addEventListener("click", closeSendSlotPopover);
    Array.prototype.forEach.call(document.querySelectorAll(".aq-pview-btn[data-slot-target]"), function (b) {
      b.addEventListener("click", function () {
        if (!state.sendPopover) return;
        state.sendPopover.target = b.getAttribute("data-slot-target") === "augustinus" ? "augustinus" : "aquinas";
        state.sendPopover.bankIndex = 0;
        renderSendSlotPopover();
      });
    });
    var sendBankSel = document.getElementById("sel-send-bank");
    if (sendBankSel) {
      sendBankSel.addEventListener("change", function (e) {
        if (!state.sendPopover) return;
        state.sendPopover.bankIndex = parseInt(e.target.value, 10) || 0;
        renderSendSlotPopover();
      });
    }

    // Modular Presets Dock controls
    Array.prototype.forEach.call(document.querySelectorAll(".aq-pview-btn[data-pview]"), function (b) {
      b.addEventListener("click", function () {
        setPresetsView(b.getAttribute("data-pview"));
      });
    });
    var libraryToggle = document.getElementById("btn-library-toggle");
    if (libraryToggle) {
      libraryToggle.addEventListener("click", function () {
        var open = state.config.presetsViewMode === "expanded" || state.config.presetsViewMode === "both";
        setPresetsView(open ? "compact" : "both");
      });
    }
    var slotClickBtn = document.getElementById("btn-slot-click-mode");
    if (slotClickBtn) {
      slotClickBtn.addEventListener("click", function () {
        var next = state.config.slotClickAction === "apply" ? "load" : "apply";
        saveAquinasPatch({ slotClickAction: next }, false);
        applyModularLayout();
        syncSettingsUIFromConfig();
        setStatus(next === "apply" ? "Slots: 1 clique carrega e aplica na timeline." : "Slots: 1 clique apenas carrega no gráfico.", "");
      });
    }
    var slotEditToggle = document.getElementById("btn-slot-edit-toggle");
    if (slotEditToggle) {
      slotEditToggle.addEventListener("click", function () {
        state.slotEditorOpen = !state.slotEditorOpen;
        applyModularLayout();
        renderSlotBanks();
      });
    }
    var prevBankBtn = document.getElementById("btn-bank-prev");
    if (prevBankBtn) prevBankBtn.addEventListener("click", function () { stepBankOrPage(-1); });
    var nextBankBtn = document.getElementById("btn-bank-next");
    if (nextBankBtn) nextBankBtn.addEventListener("click", function () { stepBankOrPage(1); });

    var slotBarEl = document.getElementById("aq-slot-bar");
    if (slotBarEl) {
      slotBarEl.addEventListener("wheel", function (evt) {
        var now = Date.now();
        if (now - state.lastSlotWheelMs < 65) return;
        state.lastSlotWheelMs = now;
        if (evt && evt.preventDefault) evt.preventDefault();
        stepBankOrPage((evt && evt.deltaY > 0) ? 1 : -1);
      });
    }

    // Inline Slot & Bank Editor buttons
    var addSlotBtn = document.getElementById("btn-aq-add-slot");
    if (addSlotBtn) {
      addSlotBtn.addEventListener("click", function () {
        if (getTotalSlotCount() >= 100) { setStatus("Limite máximo de 100 slots atingido.", "warn"); return; }
        var bank = state.slotBanks[state.activeBank];
        if (!bank) return;
        bank.slots.push({ code: "S" + (bank.slots.length + 1), label: "", presetId: "", empty: true, curve: null });
        if (saveSlotBanksToStore()) renderSlotBanks();
      });
    }
    var remSlotBtn = document.getElementById("btn-aq-rem-slot");
    if (remSlotBtn) {
      remSlotBtn.addEventListener("click", function () {
        var bank = state.slotBanks[state.activeBank];
        if (!bank || bank.slots.length <= 1) { setStatus("Cada banco precisa de pelo menos 1 slot.", "warn"); return; }
        bank.slots.pop();
        if (saveSlotBanksToStore()) renderSlotBanks();
      });
    }
    var addBankBtn = document.getElementById("btn-aq-add-bank");
    if (addBankBtn) {
      addBankBtn.addEventListener("click", function () {
        if (state.slotBanks.length >= 20) { setStatus("Limite máximo de 20 bancos atingido.", "warn"); return; }
        if (getTotalSlotCount() + 6 > 100) { setStatus("Espaço insuficiente para mais 6 slots (limite 100).", "warn"); return; }
        var n = state.slotBanks.length + 1;
        var emptySlots = [];
        for (var i = 1; i <= 6; i++) emptySlots.push({ code: "S" + i, label: "", presetId: "", empty: true, curve: null });
        state.slotBanks.push({ name: "Banco " + n, slots: emptySlots });
        if (saveSlotBanksToStore()) {
          state.activeBank = state.slotBanks.length - 1;
          state.slotPage = 0;
          state.selectedSlotIdx = 0;
          saveAquinasPatch({ activeBankIndex: state.activeBank }, false);
          renderSlotBanks();
        }
      });
    }
    var remBankBtn = document.getElementById("btn-aq-rem-bank");
    if (remBankBtn) {
      remBankBtn.addEventListener("click", function () {
        if (state.slotBanks.length <= 1) { setStatus("Deve existir pelo menos 1 banco.", "warn"); return; }
        state.slotBanks.splice(state.activeBank, 1);
        state.activeBank = clamp(state.activeBank, 0, state.slotBanks.length - 1);
        state.slotPage = 0;
        state.selectedSlotIdx = 0;
        if (saveSlotBanksToStore()) {
          saveAquinasPatch({ activeBankIndex: state.activeBank }, false);
          renderSlotBanks();
        }
      });
    }
    var slotPresetSel = document.getElementById("sel-slot-preset");
    if (slotPresetSel) {
      slotPresetSel.addEventListener("change", function (e) {
        var pid = e.target.value;
        if (!pid || !STORE) return;
        var preset = STORE.getPresetById(pid);
        if (preset) assignPresetToSlot(preset, state.activeBank, state.selectedSlotIdx);
      });
    }
    var slotBindCurrent = document.getElementById("btn-slot-bind-current");
    if (slotBindCurrent) {
      slotBindCurrent.addEventListener("click", function () {
        var lblInp = document.getElementById("inp-slot-label");
        var codeInp = document.getElementById("inp-slot-code");
        var name = (lblInp && lblInp.value.trim()) || (state.activePresetMeta && state.activePresetMeta.name) || curveEngine.describeCurve(state.curve);
        var code = (codeInp && codeInp.value.trim()) || suggestCurveCode(name, state.curve);
        var bank = state.slotBanks[state.activeBank];
        if (!bank) return;
        bank.slots[state.selectedSlotIdx] = {
          code: code.slice(0, 6).toUpperCase(),
          label: name.slice(0, 64),
          presetId: (state.activePresetMeta && state.activePresetMeta.id) || "",
          empty: false,
          curve: JSON.parse(JSON.stringify(state.curve))
        };
        if (saveSlotBanksToStore()) {
          renderSlotBanks();
          setStatus("Curva atual salva no Slot #" + (state.selectedSlotIdx + 1) + ".", "ok");
        }
      });
    }
    var slotClearBtn = document.getElementById("btn-slot-clear");
    if (slotClearBtn) {
      slotClearBtn.addEventListener("click", function () {
        var bank = state.slotBanks[state.activeBank];
        if (!bank) return;
        bank.slots[state.selectedSlotIdx] = {
          code: "S" + (state.selectedSlotIdx + 1),
          label: "",
          presetId: "",
          empty: true,
          curve: null
        };
        if (saveSlotBanksToStore()) {
          renderSlotBanks();
          setStatus("Slot #" + (state.selectedSlotIdx + 1) + " limpo.", "ok");
        }
      });
    }
    var slotSaveBtn = document.getElementById("btn-slot-save");
    if (slotSaveBtn) {
      slotSaveBtn.addEventListener("click", function () {
        var bank = state.slotBanks[state.activeBank];
        if (!bank) return;
        var bName = document.getElementById("inp-slot-bank-name").value.trim();
        if (bName) bank.name = bName.slice(0, 32);
        var sl = bank.slots[state.selectedSlotIdx];
        if (sl && !sl.empty) {
          var cVal = document.getElementById("inp-slot-code").value.trim();
          var lVal = document.getElementById("inp-slot-label").value.trim();
          if (cVal) sl.code = cVal.slice(0, 6).toUpperCase();
          if (lVal) sl.label = lVal.slice(0, 64);
        }
        if (saveSlotBanksToStore()) {
          renderSlotBanks();
          setStatus("Banco e slot salvos.", "ok");
        }
      });
    }

    document.getElementById("btn-refresh").addEventListener("click", function () {
      state.resultHold = null;
      state.lastDigest = "";
      refreshSelection(false);
    });
    document.getElementById("btn-sel-all").addEventListener("click", function () {
      state.selectedSpanIds = {};
      for (var i = 0; i < state.spans.length; i++) state.selectedSpanIds[state.spans[i].id] = true;
      renderMiniTimeline();
      drawGraph();
    });
    document.getElementById("btn-sel-none").addEventListener("click", function () {
      state.selectedSpanIds = {};
      renderMiniTimeline();
      drawGraph();
    });
    document.getElementById("btn-sel-playhead").addEventListener("click", function () {
      evalHost("ping").then(function (res) {
        var ph = (res && res.ok && res.data) ? Number(res.data.playheadSec) : state.seq.playheadSec;
        state.selectedSpanIds = {};
        var count = 0;
        for (var i = 0; i < state.spans.length; i++) {
          var sp = state.spans[i];
          if (ph >= sp.absStartSec - 0.05 && ph <= sp.absEndSec + 0.05) {
            state.selectedSpanIds[sp.id] = true;
            count++;
          }
        }
        renderMiniTimeline();
        drawGraph();
        setStatus(count > 0 ? (count + " trecho(s) sob o playhead selecionado(s).") : "Nenhum trecho sob o playhead.", count > 0 ? "ok" : "warn");
      });
    });

    // Presets tab
    document.getElementById("inp-preset-search").addEventListener("input", function (e) {
      state.presetQuery = String(e.target.value || "");
      renderPresetsGrid();
    });
    Array.prototype.forEach.call(document.querySelectorAll(".aq-chip[data-cat]"), function (c) {
      c.addEventListener("click", function () {
        Array.prototype.forEach.call(document.querySelectorAll(".aq-chip[data-cat]"), function (x) {
          x.classList.remove("is-active");
        });
        c.classList.add("is-active");
        state.presetCategory = c.getAttribute("data-cat");
        renderPresetsGrid();
      });
    });
    document.getElementById("btn-save-preset").addEventListener("click", function () {
      if (!STORE) return;
      var name = document.getElementById("inp-save-name").value.trim();
      var cat = document.getElementById("inp-save-cat").value.trim() || "Meus Presets";
      var fav = Boolean(document.getElementById("chk-save-fav").checked);
      var res = STORE.saveCustomPreset({ name: name, category: cat, curve: state.curve, favorite: fav });
      if (!res.ok) { setStatus(res.error, "err"); return; }
      document.getElementById("inp-save-name").value = "";
      dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { id: res.preset.id });
      renderPresetsGrid();
      renderHubBusCommands();
      setStatus("Preset salvo: " + res.preset.name, "ok");
    });

    document.getElementById("btn-export-presets").addEventListener("click", function () {
      if (!STORE) return;
      var bundle = STORE.exportPresetsBundle();
      var blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "aquinas-presets.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
    document.getElementById("btn-import-presets").addEventListener("click", function () {
      document.getElementById("inp-import-file").click();
    });
    document.getElementById("inp-import-file").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file || !STORE) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var bundle = JSON.parse(String(reader.result || ""));
          var r = STORE.importPresetsBundle(bundle, "merge");
          if (!r.ok) { setStatus(r.error, "err"); return; }
          dispatchCepEvent(PLUGIN_ID + ".presetsUpdated", { imported: r.importedCount });
          renderPresetsGrid();
          renderHubBusCommands();
          setStatus(r.importedCount + " preset(s) importado(s).", "ok");
        } catch (err) {
          setStatus("JSON de presets inválido: " + err.message, "err");
        }
        e.target.value = "";
      };
      reader.readAsText(file, "utf8");
    });

    // Settings — Shared HUB Theme controls
    document.getElementById("cfg-theme-select").addEventListener("change", function (e) {
      saveThemeChange(e.target.value, collectThemeOverridesFromUI(), false);
    });
    document.getElementById("cfg-art-opacity").addEventListener("input", function (e) {
      var pct = clamp(parseInt(e.target.value, 10) || 0, 0, 45);
      document.getElementById("lbl-art-opacity").textContent = pct + "%";
      syncRangeFill(e.target);
      saveThemeChange(document.getElementById("cfg-theme-select").value, { "bg-overlay-opacity": (pct / 100).toFixed(2) }, false);
    });
    document.getElementById("cfg-animations").addEventListener("change", function (e) {
      saveThemeChange(document.getElementById("cfg-theme-select").value, { animations: e.target.checked ? "on" : "off" }, false);
    });
    document.getElementById("cfg-accent-hex").addEventListener("input", function (e) {
      var val = String(e.target.value || "").trim();
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(val) || val === "") {
        saveThemeChange(document.getElementById("cfg-theme-select").value, { accent: val }, false);
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll(".js-accent-swatch"), function (sw) {
      sw.addEventListener("click", function () {
        var acc = sw.getAttribute("data-accent");
        var acc2 = sw.getAttribute("data-accent2");
        state.accent2Override = acc2;
        document.getElementById("cfg-accent-hex").value = acc;
        saveThemeChange(document.getElementById("cfg-theme-select").value, { accent: acc, "accent-2": acc2 }, false);
      });
    });
    document.getElementById("btn-apply-hub-theme").addEventListener("click", function () {
      var tid = document.getElementById("cfg-theme-select").value;
      saveThemeChange(tid, collectThemeOverridesFromUI(), true);
      setStatus("Tema '" + tid + "' aplicado e sincronizado com o HUB!", "ok");
    });

    // Per-tab Aquinas artwork pickers
    document.getElementById("cfg-art-graph").addEventListener("change", function (e) {
      saveAquinasPatch({ screenArtGraph: e.target.value }, true);
    });
    document.getElementById("cfg-art-presets").addEventListener("change", function (e) {
      saveAquinasPatch({ screenArtPresets: e.target.value }, true);
    });
    document.getElementById("cfg-art-settings").addEventListener("change", function (e) {
      saveAquinasPatch({ screenArtSettings: e.target.value }, true);
    });

    // Aquinas ornaments & curve visuals
    document.getElementById("cfg-ornament-style").addEventListener("change", function (e) {
      saveAquinasPatch({ ornamentStyle: e.target.value }, true);
      updateSettingsAccordionBadges();
    });
    document.getElementById("cfg-grid-style").addEventListener("change", function (e) {
      saveAquinasPatch({ gridStyle: e.target.value }, true);
    });
    document.getElementById("cfg-curve-thickness").addEventListener("change", function (e) {
      saveAquinasPatch({ curveThickness: parseFloat(e.target.value) }, true);
    });
    document.getElementById("cfg-curve-style").addEventListener("change", function (e) {
      saveAquinasPatch({ curveStyle: e.target.value }, true);
      updateSettingsAccordionBadges();
    });
    document.getElementById("cfg-speed-overlay").addEventListener("change", function (e) {
      saveAquinasPatch({ showSpeedOverlay: Boolean(e.target.checked) }, true);
    });

    // Modular layout config controls
    var cfgView = document.getElementById("cfg-presets-view");
    if (cfgView) {
      cfgView.addEventListener("change", function (e) {
        saveAquinasPatch({ presetsViewMode: e.target.value }, false);
        applyModularLayout();
        if (e.target.value === "expanded" || e.target.value === "both") renderPresetsGrid();
        if (e.target.value === "compact" || e.target.value === "both") renderSlotBanks();
      });
    }
    var cfgCols = document.getElementById("cfg-slots-cols");
    if (cfgCols) {
      cfgCols.addEventListener("change", function (e) {
        saveAquinasPatch({ slotsPerRow: parseInt(e.target.value, 10) }, false);
        state.slotPage = 0;
        applyModularLayout();
        renderSlotBanks();
      });
    }
    var cfgClick = document.getElementById("cfg-slot-click");
    if (cfgClick) {
      cfgClick.addEventListener("change", function (e) {
        saveAquinasPatch({ slotClickAction: e.target.value }, false);
        applyModularLayout();
      });
    }
    var cfgSlotPrev = document.getElementById("cfg-slot-previews");
    if (cfgSlotPrev) {
      cfgSlotPrev.addEventListener("change", function (e) {
        saveAquinasPatch({ showSlotPreviews: Boolean(e.target.checked) }, false);
        renderSlotBanks();
      });
    }
    var cfgBarPrev = document.getElementById("cfg-show-preview-bar");
    if (cfgBarPrev) {
      cfgBarPrev.addEventListener("change", function (e) {
        var show = Boolean(e.target.checked);
        saveAquinasPatch({ showPreviewBar: show }, false);
        if (!show) stopPreview(true);
        applyModularLayout();
      });
    }
    var cfgTimelineChk = document.getElementById("cfg-show-mini-timeline");
    if (cfgTimelineChk) {
      cfgTimelineChk.addEventListener("change", function (e) {
        saveAquinasPatch({ showMiniTimeline: Boolean(e.target.checked) }, false);
        applyModularLayout();
      });
    }
    var cfgClampChk = document.getElementById("cfg-clamp-bounds");
    if (cfgClampChk) {
      cfgClampChk.addEventListener("change", function (e) {
        var nextClamp = Boolean(e.target.checked);
        saveAquinasPatch({ clampGraphBounds: nextClamp }, false);
        if (nextClamp && state.curve.type === "bezier") {
          state.curve.y1 = clamp(state.curve.y1, 0, 1);
          state.curve.y2 = clamp(state.curve.y2, 0, 1);
        }
        renderParamControls();
        syncGraphToolbarUI();
        drawGraph();
      });
    }

    // Live sync & engine
    document.getElementById("cfg-live-sync").addEventListener("change", function (e) {
      saveAquinasPatch({ liveSyncMode: e.target.value }, false);
      startLiveSync();
      updateSettingsAccordionBadges();
      setStatus("Sincronização: " + e.target.value, "ok");
    });
    document.getElementById("cfg-max-keys").addEventListener("change", function (e) {
      saveAquinasPatch({ maxKeysPerSpan: parseInt(e.target.value, 10) }, false);
    });
    document.getElementById("btn-clear-spans").addEventListener("click", function () {
      if (!STORE) return;
      STORE.clearAllBakedSpans();
      updateSpanCacheLabel();
      refreshSelection(false);
      setStatus("Histórico de spans limpo.", "ok");
    });
    document.getElementById("btn-reregister-hub").addEventListener("click", function () {
      dispatchCepEvent(PLUGIN_ID + ".requestHubRegister", { source: "panel" });
      renderHubBusCommands();
      setStatus("Comandos re-enviados ao HUB Bus.", "ok");
    });

    // Cross-plugin & window events
    if (typeof window !== "undefined" && window.__adobe_cep__) {
      window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.themeChanged", function (evt) {
        try {
          var cfg = typeof evt.data === "string" ? JSON.parse(evt.data) : evt.data;
          applyHubTheme(cfg);
        } catch (_e) {
          applyHubTheme();
        }
      });
      claimUndoKeys();
      window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.undo.panel", function (evt) {
        var data = null;
        try { data = evt && typeof evt.data === "string" ? JSON.parse(evt.data) : (evt && evt.data) || null; } catch (_e) {}
        if (data && data.pluginId === PLUGIN_ID) undoFromHub(String(data.reqId || ""));
      });
      window.addEventListener("beforeunload", function () { tellFocus(false); });
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".stateChanged", function (evt) {
        state.lastDigest = "";
        var data = null;
        try {
          data = evt && typeof evt.data === "string" ? JSON.parse(evt.data) : (evt && evt.data) || null;
        } catch (_e) {}
        refreshSelection(false).then(function () {
          if (data && data.source === "hub-bus") pushAppliedMark(null); // aplicada pelo Augustinus: dá para desfazer daqui
          if (data && data.source === "undo") {
            // O Ctrl+Z global já desfez no Premiere: a marca correspondente sai do histórico do painel
            for (var mi = state.undoStack.length - 1; mi >= 0; mi--) {
              if (!state.undoStack[mi].applied) continue;
              var mark = state.undoStack.splice(mi, 1)[0];
              if (mark.redo && mi === state.undoStack.length) state.redoStack.push(mark);
              break;
            }
            syncGraphToolbarUI();
            setStatus("Desfeito no Premiere (Ctrl+Z): " + (data.undoneLabel || "Curva"), "ok");
          }
        });
      });
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".panel.ping", function (evt) {
        var reqId = "";
        try {
          var data = evt && typeof evt.data === "string" ? JSON.parse(evt.data) : (evt && evt.data) || {};
          reqId = data.reqId || "";
        } catch (_e) {}
        dispatchCepEvent(PLUGIN_ID + ".panel.pong", { reqId: reqId });
        try { if (typeof window.focus === "function") window.focus(); } catch (_wf) {}
        var card = document.getElementById("aq-graph-card");
        if (card && card.classList) {
          card.classList.add("is-focused-flash");
          setTimeout(function () {
            if (card && card.classList) card.classList.remove("is-focused-flash");
          }, 700);
        }
        setStatus("Aquinas já está aberto.", "ok");
        refreshSelection(false);
      });
    }

    window.addEventListener("resize", function () { fitScreen(); drawGraph(); });
    window.addEventListener("focus", function () { tellFocus(true); pollSelectionDigest(); });
    window.addEventListener("blur", function () {
      tellFocus(false);
      if (state.previewContinuous || state.previewRafId !== 0) {
        stopPreview(true);
      }
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        pollSelectionDigest();
      } else if (state.previewContinuous || state.previewRafId !== 0) {
        stopPreview(true);
      }
    });
  }

  function boot() {
    try {
      initStore();
      syncSettingsUIFromConfig();
      applyModularLayout();
      applyHubTheme();
      bindCanvasEvents();
      bindUIEvents();
      syncModeUI();
      renderTargetSummary();
      renderParamControls();
      syncGraphToolbarUI();
      syncApplyModeVisuals();
      drawGraph();
      renderSlotBanks();
      renderPresetsGrid();
      renderHubBusCommands();
      updateSpanCacheLabel();
      updateSettingsAccordionBadges();
      updatePreviewToggleIcon();
      startLiveSync();
      // Defer initial ExtendScript poll slightly so panel first paint & canvas render are never blocked
      if (typeof window !== "undefined" && window.__adobe_cep__) {
        setTimeout(function () { pollSelectionDigest(); }, 80);
      }
      // Safety redraw after initial CEP 12 layout settles + passive art pre-decode for zero-flash tab switching
      setTimeout(function () { drawGraph(); }, 120);
      // O canvas não espera a fonte carregar sozinho: redesenha quando a Poppins embutida chega
      if (document.fonts && typeof document.fonts.load === "function") {
        document.fonts.load("9px Poppins").then(function () { drawGraph(); }, function () {});
      }
      setTimeout(function () {
        var curId = (STORE ? STORE.getHubConfig().activeTheme : "christ-is-king") || "christ-is-king";
        preloadScreenArts(curId);
      }, 250);
    } catch (err) {
      writePanelError(err);
      setStatus("Erro ao iniciar Aquinas: " + (err && err.message ? err.message : String(err)), "err");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
