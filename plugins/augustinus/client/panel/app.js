(function () {
  "use strict";

  var isWebView2 = Boolean(window.chrome && window.chrome.webview);
  var cepRequire = (!isWebView2 && typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function")
    ? window.cep_node.require
    : ((!isWebView2 && typeof window !== "undefined" && typeof window.require === "function") ? window.require : null);

  var http = null;
  if (cepRequire) {
    try { http = cepRequire("http"); } catch (_e) { http = null; }
  }

  var PLUGIN_ID = "com.totustuusmariae.augustinus";
  var TAB_ART_VAR = {
    recovery: "--ttm-screen-art-status",
    slots: "--ttm-screen-art-slots",
    keybinds: "--ttm-screen-art-slots",
    presets: "--ttm-screen-art-presets",
    macros: "--ttm-screen-art-status",
    settings: "--ttm-screen-art-settings"
  };

  var pendingWv = {};
  var wvCounter = 0;

  var conn = { port: 0, token: "" };
  var state = {
    banks: [],
    activeBank: 0,
    selectedSlot: 0,
    pickerCategory: "ALL",
    catalogItems: [],
    catalogDirty: true,
    rawCatalog: null,
    externalCommands: [],
    premierePresets: [],
    premierePresetAliases: {},
    pendingPremiereCount: 0,
    premierePresetsFolder: "",
    mogrtDir: "",
    mogrtFiles: [],
    renamingPresetKey: null,
    prCaptureMode: "preset",
    prLayerKind: "mogrt_auto",
    hiddenPremierePresets: [],
    hiddenPremiereCount: 0,
    presets: [],
    macros: [],
    undoStack: [],
    redoStack: [],
    undoToastTimer: null,
    slotCtxTarget: null,
    slotMoveSource: null,
    slotMoveBank: 0,
    keybinds: { enabled: true, items: [] },
    kbCategory: "ALL",
    kbPendingBinding: "",
    kbPendingAction: null,
    kbCapturing: false,
    inspectedPreset: null,
    config: null,
    themesPayload: null,
    accent2Override: "#6b38a3",
    bootstrapped: false,
    lastBootstrapMs: 0,
    preloadedArtBase: "",
    labelColors: [
      { idx: 0, name: "Violet", hex: "#9b70c7" },
      { idx: 1, name: "Iris", hex: "#7285d6" },
      { idx: 2, name: "Caribbean", hex: "#29c5c9" },
      { idx: 3, name: "Lavender", hex: "#c795e0" },
      { idx: 4, name: "Cerulean", hex: "#4a90e2" },
      { idx: 5, name: "Forest", hex: "#3ca35c" },
      { idx: 6, name: "Rose", hex: "#e673a8" },
      { idx: 7, name: "Mango", hex: "#e89b3c" },
      { idx: 8, name: "Purple", hex: "#8c4bb8" },
      { idx: 9, name: "Blue", hex: "#3b6fd8" },
      { idx: 10, name: "Teal", hex: "#1f9e9e" },
      { idx: 11, name: "Magenta", hex: "#c8429e" },
      { idx: 12, name: "Tan", hex: "#c2a278" },
      { idx: 13, name: "Green", hex: "#2e9e4f" },
      { idx: 14, name: "Brown", hex: "#8c5a3c" },
      { idx: 15, name: "Yellow", hex: "#e6c84f" }
    ],
    labelSource: "default",
    lastLabelFetchMs: 0,
    slotPickerMacroId: null,
    slotPickerBank: 0,
    slotPickerCode: "",
    macroDraft: {
      editingId: null,
      targetMode: "clip",
      adjustment: {
        durationMode: "clip",
        durationValue: 15,
        durationUnit: "frames",
        align: "clip_start",
        scope: "per_clip",
        fallbackToClip: false
      },
      steps: [],
      pickerKind: null
    }
  };
  var helloAttempts = 0;
  var helloTimer = null;

  function createCepEvent(type, dataObj) {
    return {
      type: String(type),
      scope: "APPLICATION",
      appId: "PPRO",
      extensionId: PLUGIN_ID + ".panel",
      data: JSON.stringify(dataObj || {})
    };
  }

  function parseNumericToken(raw, fallback) {
    if (raw === undefined || raw === null || raw === "") return fallback;
    var n = parseFloat(raw);
    return isNaN(n) ? fallback : n;
  }

  function logLine(text) {
    var el = document.getElementById("rec-log");
    if (!el) return;
    var ts = new Date().toLocaleTimeString();
    el.textContent = "[" + ts + "] " + text + "\n" + el.textContent;
  }

  function updateTabArtwork(tabName) {
    var varName = TAB_ART_VAR[tabName] || "--ttm-panel-bg-image";
    document.documentElement.style.setProperty("--ttm-active-screen-art", "var(" + varName + ")");
    document.documentElement.style.setProperty("--ttm-active-screen-pos", "var(" + varName + "-pos, var(--ttm-bg-position))");
  }

  function switchTab(name) {
    Array.prototype.forEach.call(document.querySelectorAll(".p-tab"), function (b) {
      b.classList.toggle("ttm-btn-active", b.getAttribute("data-tab") === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".p-section"), function (sec) {
      sec.classList.toggle("is-active", sec.id === "tab-" + name);
    });
    updateTabArtwork(name);
    if (name === "slots" && state.catalogDirty) {
      syncCatalogAndPickers();
    } else if (name === "macros") {
      refreshPremiereLabels(false);
    } else if (name === "recovery" || name === "keybinds") {
      refreshHealthLive();
    }
  }

  function getInitialTab() {
    try {
      var params = new URLSearchParams(window.location.search || "");
      var t = params.get("tab");
      if (t && document.getElementById("tab-" + t)) return t;
    } catch (_e) {}
    return "slots";
  }

  function applyDefaultThemeEarly() {
    if (!window.TTMThemeEngine) return;
    var base = isWebView2
      ? "https://ttm-themes.local/christ-is-king"
      : "../shared/theme-engine/themes/christ-is-king";
    window.TTMThemeEngine.applyThemeToDocument({
      id: "christ-is-king",
      tokens: Object.assign({}, window.TTMThemeEngine.DEFAULT_TOKENS, {
        "slot-bg-image": "assets/art-tracery.jpg",
        "bar-bg-image": "assets/art-christ.jpg",
        "panel-bg-image": "assets/art-christ.jpg",
        "screen-art-bar": "assets/art-christ.jpg",
        "screen-art-slots": "assets/art-calvary.jpg",
        "screen-art-presets": "assets/art-augustine.jpg",
        "screen-art-settings": "assets/art-mary.jpg",
        "screen-art-status": "assets/art-archangel.jpg",
        "screen-art-hub": "assets/art-augustine.jpg"
      })
    }, {
      assetBaseUrl: base,
      cssHref: base + "/theme.css"
    });
  }

  // Tactile ripple on all buttons and quick slots
  document.addEventListener("click", function (ev) {
    if (!window.TTMThemeEngine || !window.TTMThemeEngine.spawnRipple) return;
    var target = ev.target.closest(".ttm-btn, .ttm-slot");
    if (target) window.TTMThemeEngine.spawnRipple(target, ev);
  });

  function nativeAction(action, extra) {
    if (!isWebView2) return Promise.resolve({ ok: false });
    return new Promise(function (resolve) {
      var id = "n" + (++wvCounter);
      pendingWv[id] = resolve;
      var msg = Object.assign({ id: id, action: action }, extra || {});
      window.chrome.webview.postMessage(msg);
      if (action === "hide" || action === "showOverlay") {
        delete pendingWv[id];
        resolve({ ok: true });
      }
    });
  }

  function apiCall(method, path, body) {
    if (isWebView2) {
      return new Promise(function (resolve) {
        var id = "p" + (++wvCounter);
        pendingWv[id] = function (msg) {
          resolve(msg && msg.body ? msg.body : { ok: false, error: "Resposta vazia." });
        };
        window.chrome.webview.postMessage({ id: id, method: method, path: path, body: body || null });
      });
    }
    if (!http || !conn.port || !conn.token) {
      return Promise.resolve({ ok: false, error: "Bridge ainda não conectado." });
    }
    return new Promise(function (resolve) {
      var payload = body ? JSON.stringify(body) : "";
      var headers = { "X-TTM-Token": conn.token };
      if (method === "POST") {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = Buffer.byteLength(payload, "utf8");
      }
      var req = http.request({
        hostname: "127.0.0.1",
        port: conn.port,
        path: path,
        method: method,
        headers: headers
      }, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (_e) {
            resolve({ ok: false, error: "Resposta inválida do bridge." });
          }
        });
      });
      req.on("error", function (err) {
        resolve({ ok: false, error: err.message });
      });
      if (method === "POST") req.write(payload);
      req.end();
    });
  }

  function applyTheme(payload) {
    if (!payload || !payload.themes) return;
    var chosen = null;
    for (var i = 0; i < payload.themes.length; i++) {
      if (payload.themes[i].id === payload.activeTheme) { chosen = payload.themes[i]; break; }
    }
    if (!chosen && payload.themes.length) chosen = payload.themes[0];
    if (!chosen) return;
    var isUser = chosen.source === "user";
    var baseUrl = isWebView2
      ? (isUser ? "https://ttm-user-themes.local/" + chosen.id : "https://ttm-themes.local/" + chosen.id)
      : ("../shared/theme-engine/themes/" + chosen.id);
    window.TTMThemeEngine.applyThemeToDocument(chosen, {
      assetBaseUrl: baseUrl,
      overrides: payload.themeOverrides || {},
      cssHref: chosen.hasCss ? (baseUrl + "/theme.css") : null
    });
    if (isWebView2) {
      var effTokens = Object.assign({}, chosen.tokens || {}, payload.themeOverrides || {});
      nativeAction("setWindowTheme", {
        bg: effTokens.bg || "#090a0e",
        text: effTokens.text || "#f2f4f8",
        accent: effTokens.accent || "#5b9aff"
      });
    }
    preloadThemeArtwork(baseUrl);
    var activeTabBtn = document.querySelector(".p-tab.ttm-btn-active");
    if (activeTabBtn) updateTabArtwork(activeTabBtn.getAttribute("data-tab"));
  }

  function preloadThemeArtwork(baseUrl) {
    if (typeof Image !== "function" || !baseUrl || state.preloadedArtBase === baseUrl) return;
    state.preloadedArtBase = baseUrl;
    var arts = [
      "assets/art-christ.jpg",
      "assets/art-calvary.jpg",
      "assets/art-augustine.jpg",
      "assets/art-mary.jpg",
      "assets/art-archangel.jpg",
      "assets/art-tracery.jpg"
    ];
    for (var i = 0; i < arts.length; i++) {
      var img = new Image();
      img.decoding = "async";
      img.src = baseUrl + "/" + arts[i];
    }
  }

  function rebuildPickerCatalog(catalogData, premierePresets, presets, macros, extCmds) {
    var items = [];
    (premierePresets || []).forEach(function (p) {
      items.push({
        type: "PREMIERE_PRESET",
        mediaType: p.mediaType || "video",
        name: p.name,
        targetId: p.id,
        detail: "Meu Preset"
      });
    });
    (presets || []).forEach(function (p) {
      items.push({ type: "PRESET", name: p.name, targetId: p.id, detail: "Meu Preset" });
    });
    (macros || []).forEach(function (m) {
      items.push({ type: "MACRO", name: m.name, targetId: m.id, detail: "Macro" });
    });
    (extCmds || []).forEach(function (c) {
      items.push({ type: "HUB", name: c.name, targetId: c.id, detail: "HUB" });
    });
    if (catalogData) {
      (catalogData.videoEffects || []).forEach(function (n) {
        items.push({ type: "FX", mediaType: "video", name: n, targetId: n, detail: "Efeito Vídeo" });
      });
      (catalogData.audioEffects || []).forEach(function (n) {
        items.push({ type: "FX", mediaType: "audio", name: n, targetId: n, detail: "Efeito Áudio" });
      });
      (catalogData.videoTransitions || []).forEach(function (n) {
        items.push({ type: "TRANS", mediaType: "video", name: n, targetId: n, detail: "Transição Vídeo" });
      });
      (catalogData.audioTransitions || []).forEach(function (n) {
        items.push({ type: "TRANS", mediaType: "audio", name: n, targetId: n, detail: "Transição Áudio" });
      });
    }
    state.catalogItems = items;
    state.premierePresets = premierePresets || [];
  }

  function updateHealthUI(h) {
    var badge = document.getElementById("conn-badge");
    if (h && h.ok) renderKeybindServiceWarning(h);
    if (h && h.ok) {
      badge.textContent = "Conectado";
      badge.className = "ttm-badge ttm-status-ok";
      document.getElementById("st-bridge").textContent = "● Ativo";
      document.getElementById("st-bridge").className = "ttm-mono ttm-status-ok";
      document.getElementById("st-overlay").textContent = h.overlayStatus;
      document.getElementById("st-port").textContent = "127.0.0.1:" + h.port;
      document.getElementById("st-fx").textContent = h.catalogCount + " itens";
    } else {
      badge.textContent = "Desconectado";
      badge.className = "ttm-badge ttm-status-err";
      document.getElementById("st-bridge").textContent = "● Offline";
    }
  }

  function renderKeybindServiceWarning(h) {
    var box = document.getElementById("kb-service-warning");
    var text = document.getElementById("kb-service-text");
    var btn = document.getElementById("kb-service-restart");
    if (!box || !text || !window.TTMKeybindCapture) return;
    var warn = window.TTMKeybindCapture.serviceWarning(h);
    text.textContent = warn ? warn.text : "";
    if (btn) btn.style.display = warn && warn.canRestart ? "" : "none";
    box.classList.toggle("is-open", Boolean(warn));
  }

  function refreshHealthLive() {
    return apiCall("GET", "/api/health").then(function (h) {
      updateHealthUI(h);
      return h;
    });
  }

  var TRASH_SVG = "<svg class=\"p-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 6h18\"/><path d=\"M8 6V4h8v2\"/><path d=\"M6 6l1 14h10l1-14\"/><path d=\"M10 11v6\"/><path d=\"M14 11v6\"/></svg>";
  var EDIT_SVG = "<svg class=\"p-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z\"/></svg>";
  var EXPORT_SVG = "<svg class=\"p-ico-sm\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 3v12\"/><path d=\"m7 8 5-5 5 5\"/><path d=\"M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2\"/></svg>";

  function cloneJson(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function scheduleUndoToastHide() {
    if (state.undoToastTimer) {
      clearTimeout(state.undoToastTimer);
      state.undoToastTimer = null;
    }
    state.undoToastTimer = setTimeout(function () {
      state.undoToastTimer = null;
      var toast = document.getElementById("p-undo-toast");
      if (toast) toast.classList.remove("is-open");
    }, 10000);
  }

  function clearUndoToastTimer() {
    if (state.undoToastTimer) {
      clearTimeout(state.undoToastTimer);
      state.undoToastTimer = null;
    }
  }

  function updateUndoToastUI(msg) {
    var toast = document.getElementById("p-undo-toast");
    var msgEl = document.getElementById("p-undo-msg");
    var undoBtn = document.getElementById("p-btn-undo");
    var redoBtn = document.getElementById("p-btn-redo");
    if (msgEl && msg !== undefined) msgEl.textContent = msg;
    if (undoBtn) undoBtn.style.display = state.undoStack.length > 0 ? "inline-flex" : "none";
    if (redoBtn) redoBtn.style.display = state.redoStack.length > 0 ? "inline-flex" : "none";
    if (toast && msg !== undefined) {
      toast.classList.add("is-open");
      scheduleUndoToastHide();
    } else if (toast && state.undoStack.length === 0 && state.redoStack.length === 0) {
      clearUndoToastTimer();
      toast.classList.remove("is-open");
    }
  }

  function closeSlotCtxMenu() {
    var menu = document.getElementById("sl-ctx-menu");
    if (menu) menu.classList.remove("is-open");
    state.slotCtxTarget = null;
  }

  function openSlotCtxMenu(ev, bankIdx, slotIdx, isOccupied) {
    var menu = document.getElementById("sl-ctx-menu");
    if (!menu) return;
    state.slotCtxTarget = { bankIdx: bankIdx, slotIdx: slotIdx, isOccupied: Boolean(isOccupied) };
    var moveBtn = document.getElementById("sl-ctx-move");
    var clearBtn = document.getElementById("sl-ctx-clear");
    if (moveBtn) moveBtn.style.display = isOccupied ? "flex" : "none";
    if (clearBtn) clearBtn.style.display = isOccupied ? "flex" : "none";
    var x = (ev && typeof ev.clientX === "number") ? ev.clientX : 20;
    var y = (ev && typeof ev.clientY === "number") ? ev.clientY : 20;
    var maxW = (typeof window !== "undefined" && window.innerWidth) ? window.innerWidth - 190 : x;
    var maxH = (typeof window !== "undefined" && window.innerHeight) ? window.innerHeight - 120 : y;
    menu.style.left = Math.max(8, Math.min(x, maxW)) + "px";
    menu.style.top = Math.max(8, Math.min(y, maxH)) + "px";
    menu.classList.add("is-open");
  }

  function renderSlotMovePopover() {
    var pop = document.getElementById("sl-move-popover");
    if (!pop) return;
    if (!state.slotMoveSource) {
      pop.classList.remove("is-open");
      pop.innerHTML = "";
      return;
    }
    var src = state.slotMoveSource;
    var srcBank = state.banks[src.bankIdx];
    var srcSlot = (srcBank && srcBank.slots[src.slotIdx]) || null;
    if (!srcSlot) {
      state.slotMoveSource = null;
      pop.classList.remove("is-open");
      pop.innerHTML = "";
      return;
    }
    pop.classList.add("is-open");
    pop.innerHTML = "";

    var head = document.createElement("div");
    head.className = "p-row";
    var title = document.createElement("strong");
    title.style.fontSize = "11px";
    title.style.color = "var(--ttm-accent)";
    title.textContent = "Mover \"" + (srcSlot.label || srcSlot.code) + "\" para:";
    var cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mc-chip";
    cancelBtn.textContent = "Cancelar";
    cancelBtn.addEventListener("click", function () {
      state.slotMoveSource = null;
      renderSlotMovePopover();
    });
    head.appendChild(title);
    head.appendChild(cancelBtn);
    pop.appendChild(head);

    var bankRow = document.createElement("div");
    bankRow.className = "p-chips";
    for (var bi = 0; bi < state.banks.length; bi++) {
      (function (bIdx) {
        var bk = state.banks[bIdx];
        var bBtn = document.createElement("button");
        bBtn.type = "button";
        bBtn.className = "mc-chip" + (state.slotMoveBank === bIdx ? " is-active" : "");
        bBtn.textContent = (bIdx + 1) + " • " + ((bk && bk.name) ? bk.name : ("Banco " + (bIdx + 1)));
        bBtn.addEventListener("click", function () {
          state.slotMoveBank = bIdx;
          renderSlotMovePopover();
        });
        bankRow.appendChild(bBtn);
      })(bi);
    }
    pop.appendChild(bankRow);

    var destBank = state.banks[state.slotMoveBank] || { slots: [] };
    var grid = document.createElement("div");
    grid.className = "mc-slot-mini-grid";
    for (var si = 0; si < destBank.slots.length; si++) {
      (function (sIdx) {
        var cur = destBank.slots[sIdx] || { code: "SL" + (sIdx + 1), type: "EMPTY", label: "Livre" };
        var isSame = (state.slotMoveBank === src.bankIdx && sIdx === src.slotIdx);
        var isOcc = cur.type && cur.type !== "EMPTY";
        var sBtn = document.createElement("button");
        sBtn.type = "button";
        sBtn.className = "mc-slot-mini-btn" + (isOcc ? " is-occupied" : "");
        sBtn.disabled = isSame;
        sBtn.title = isSame ? "Origem atual" : (isOcc ? ("Trocar com: " + (cur.label || cur.code)) : ("Mover para Slot #" + (sIdx + 1)));
        var sc = document.createElement("span");
        sc.textContent = cur.code || ("S" + (sIdx + 1));
        var sn = document.createElement("span");
        sn.className = "mc-slot-mini-num";
        sn.textContent = "#" + (sIdx + 1);
        sBtn.appendChild(sc);
        sBtn.appendChild(sn);
        sBtn.addEventListener("click", function () {
          moveOrSwapSlot(src.bankIdx, src.slotIdx, state.slotMoveBank, sIdx);
        });
        grid.appendChild(sBtn);
      })(si);
    }
    pop.appendChild(grid);
  }

  function clearSlotLink(bankIdx, slotIdx) {
    var bank = state.banks[bankIdx];
    if (!bank || !bank.slots || !bank.slots[slotIdx]) return;
    var oldSlot = bank.slots[slotIdx];
    if (!oldSlot.type || oldSlot.type === "EMPTY") return;
    pushPanelUndo("Remover vínculo do Slot #" + (slotIdx + 1));
    bank.slots[slotIdx] = {
      code: "SL" + (slotIdx + 1),
      type: "EMPTY",
      mediaType: "video",
      targetId: "",
      label: "Slot livre " + (slotIdx + 1),
      bgImage: ""
    };
    state.slotMoveSource = null;
    closeSlotCtxMenu();
    renderSlotsTab();
    renderSlotMovePopover();
    apiCall("POST", "/api/slots", { banks: state.banks }).then(function (r) {
      if (r && r.ok) {
        updateUndoToastUI("Vínculo removido do Slot #" + (slotIdx + 1) + ".");
        logLine("Vínculo removido do Banco " + (bankIdx + 1) + " • Slot #" + (slotIdx + 1) + ".");
      } else {
        logLine("Erro ao limpar slot: " + ((r && r.error) || "falha"));
      }
    });
  }

  function moveOrSwapSlot(fromBankIdx, fromSlotIdx, toBankIdx, toSlotIdx) {
    var fromBank = state.banks[fromBankIdx];
    var toBank = state.banks[toBankIdx];
    if (!fromBank || !toBank || !fromBank.slots[fromSlotIdx] || !toBank.slots[toSlotIdx]) return;
    if (fromBankIdx === toBankIdx && fromSlotIdx === toSlotIdx) return;
    var src = cloneJson(fromBank.slots[fromSlotIdx]);
    var dst = cloneJson(toBank.slots[toSlotIdx]);
    var wasOccupied = dst.type && dst.type !== "EMPTY";
    pushPanelUndo((wasOccupied ? "Trocar" : "Mover") + " Slot #" + (fromSlotIdx + 1) + " → #" + (toSlotIdx + 1));
    toBank.slots[toSlotIdx] = src;
    fromBank.slots[fromSlotIdx] = wasOccupied
      ? dst
      : { code: "SL" + (fromSlotIdx + 1), type: "EMPTY", mediaType: "video", targetId: "", label: "Slot livre " + (fromSlotIdx + 1), bgImage: "" };
    state.activeBank = toBankIdx;
    state.selectedSlot = toSlotIdx;
    state.slotMoveSource = null;
    closeSlotCtxMenu();
    renderSlotsTab();
    renderSlotMovePopover();
    apiCall("POST", "/api/slots", { banks: state.banks }).then(function (r) {
      if (r && r.ok) {
        var msg = wasOccupied
          ? ("Slots trocados: #" + (fromSlotIdx + 1) + " ↔ #" + (toSlotIdx + 1) + ".")
          : ("Movido para Banco " + (toBankIdx + 1) + " • Slot #" + (toSlotIdx + 1) + ".");
        updateUndoToastUI(msg);
        logLine(msg);
      } else {
        logLine("Erro ao mover slot: " + ((r && r.error) || "falha"));
      }
    });
  }

  function pushPanelUndo(label) {
    state.undoStack.push({
      label: String(label || "Ação"),
      banks: cloneJson(state.banks || []),
      presets: cloneJson(state.presets || []),
      hiddenPremierePresets: cloneJson(state.hiddenPremierePresets || []),
      premierePresets: cloneJson(state.premierePresets || []),
      premierePresetAliases: cloneJson(state.premierePresetAliases || {})
    });
    if (state.undoStack.length > 30) state.undoStack.shift();
    state.redoStack.length = 0;
    updateUndoToastUI();
  }

  function applyHistorySnapshot(snap) {
    state.banks = snap.banks;
    state.presets = snap.presets;
    state.hiddenPremierePresets = snap.hiddenPremierePresets;
    state.premierePresets = snap.premierePresets;
    state.premierePresetAliases = snap.premierePresetAliases || {};
    renderSlotsTab();
    renderBankNameInputs();
    renderPresetSlotSelectors();
    syncCatalogAndPickers();
    renderPresets();
    return Promise.all([
      apiCall("POST", "/api/slots", { banks: state.banks }),
      apiCall("POST", "/api/presets", { items: state.presets }),
      apiCall("POST", "/api/presets/hidden", { hiddenPremierePresets: state.hiddenPremierePresets }),
      apiCall("POST", "/api/config", { premierePresetAliases: state.premierePresetAliases })
    ]).then(function (rs) {
      var hidResp = rs[2];
      if (hidResp && hidResp.ok && Array.isArray(hidResp.premierePresets)) {
        state.premierePresets = hidResp.premierePresets;
        state.hiddenPremiereCount = typeof hidResp.hiddenPremiereCount === "number" ? hidResp.hiddenPremiereCount : state.hiddenPremierePresets.length;
        syncCatalogAndPickers();
        renderPresets();
      }
    });
  }

  function performPanelUndo() {
    if (!state.undoStack.length) return;
    var snap = state.undoStack.pop();
    state.redoStack.push({
      label: snap.label,
      banks: cloneJson(state.banks || []),
      presets: cloneJson(state.presets || []),
      hiddenPremierePresets: cloneJson(state.hiddenPremierePresets || []),
      premierePresets: cloneJson(state.premierePresets || []),
      premierePresetAliases: cloneJson(state.premierePresetAliases || {})
    });
    applyHistorySnapshot(snap);
    updateUndoToastUI("Desfeito: " + snap.label);
    logLine("Desfeito (Ctrl+Z): " + snap.label);
  }

  function performPanelRedo() {
    if (!state.redoStack.length) return;
    var snap = state.redoStack.pop();
    state.undoStack.push({
      label: snap.label,
      banks: cloneJson(state.banks || []),
      presets: cloneJson(state.presets || []),
      hiddenPremierePresets: cloneJson(state.hiddenPremierePresets || []),
      premierePresets: cloneJson(state.premierePresets || []),
      premierePresetAliases: cloneJson(state.premierePresetAliases || {})
    });
    applyHistorySnapshot(snap);
    updateUndoToastUI("Refeito: " + snap.label);
    logLine("Refeito (Ctrl+Y): " + snap.label);
  }

  function removeOrHidePreset(target) {
    if (!target) return;
    var isPremiere = target.type === "PREMIERE_PRESET" || target.source === "premiere_user";
    var pName = target.name || target.targetId || target.id || "preset";
    var pId = target.targetId || target.id || pName;
    if (isPremiere) {
      pushPanelUndo('Ocultar "' + pName + '"');
      if (state.hiddenPremierePresets.indexOf(pId) === -1) {
        state.hiddenPremierePresets.push(pId);
      }
      state.premierePresets = state.premierePresets.filter(function (p) {
        return p && p.id !== pId && p.name !== pName;
      });
      state.hiddenPremiereCount = state.hiddenPremierePresets.length;
      syncCatalogAndPickers();
      renderPresets();
      updateUndoToastUI('Preset "' + pName + '" ocultado no Augustinus.');
      logLine('Preset do Premiere ocultado: "' + pName + '" (Ctrl+Z para desfazer).');
      apiCall("POST", "/api/presets/hidden", { hiddenPremierePresets: state.hiddenPremierePresets }).then(function (r) {
        if (r && r.ok && Array.isArray(r.premierePresets)) {
          state.premierePresets = r.premierePresets;
          state.hiddenPremiereCount = typeof r.hiddenPremiereCount === "number" ? r.hiddenPremiereCount : state.hiddenPremierePresets.length;
          syncCatalogAndPickers();
          renderPresets();
        }
      });
    } else {
      pushPanelUndo('Remover "' + pName + '"');
      state.presets = state.presets.filter(function (p) {
        return p && (pId ? p.id !== pId : p.name !== pName);
      });
      syncCatalogAndPickers();
      renderPresets();
      updateUndoToastUI('Preset "' + pName + '" removido.');
      logLine('Preset removido: "' + pName + '" (Ctrl+Z para desfazer).');
      apiCall("POST", "/api/presets", { items: state.presets });
    }
  }

  function updatePinBadge(enabled) {
    var el = document.getElementById("mgr-pin-badge");
    if (!el) return;
    el.classList.toggle("is-off", !enabled);
    var span = el.querySelector ? el.querySelector("span") : null;
    if (span) span.textContent = enabled ? "Sempre visível" : "Janela normal";
  }

  function applyPanelState(data) {
    updateHealthUI(data.health);

    if (data.slots && data.slots.banks) {
      state.banks = data.slots.banks || [];
      renderSlotsTab();
      renderBankNameInputs();
      renderPresetSlotSelectors();
    }
    if (data.keybinds && Array.isArray(data.keybinds.items)) {
      state.keybinds = {
        enabled: data.keybinds.enabled !== false,
        items: data.keybinds.items
      };
      renderKeybindsTab();
    }
    if (data.presets && data.presets.items) {
      state.presets = data.presets.items || [];
    }
    if (data.labels && data.labels.ok && Array.isArray(data.labels.labels) && data.labels.labels.length === 16) {
      state.labelColors = data.labels.labels;
      state.labelSource = data.labels.source || "default";
      state.lastLabelFetchMs = Date.now();
      renderMacroSteps();
    }
    if (data.macros && data.macros.items) {
      state.macros = data.macros.items || [];
      renderMacros();
    }
    state.rawCatalog = data.catalog || null;
    state.premierePresets = data.premierePresets || [];
    if (typeof data.hiddenPremiereCount === "number") {
      state.hiddenPremiereCount = data.hiddenPremiereCount;
    }
    state.externalCommands = data.externalCommands || [];
    if (typeof data.pendingPremiereCount === "number") {
      state.pendingPremiereCount = data.pendingPremiereCount;
    }
    if (typeof data.premierePresetsFolder === "string") {
      state.premierePresetsFolder = data.premierePresetsFolder;
    }
    if (typeof data.mogrtDir === "string") {
      state.mogrtDir = data.mogrtDir;
    }
    if (Array.isArray(data.mogrtFiles)) {
      state.mogrtFiles = data.mogrtFiles;
    }
    renderMogrtPicker();
    if (data.premierePresetAliases && typeof data.premierePresetAliases === "object") {
      state.premierePresetAliases = Object.assign({}, data.premierePresetAliases);
    } else if (data.config && data.config.premierePresetAliases && typeof data.config.premierePresetAliases === "object") {
      state.premierePresetAliases = Object.assign({}, data.config.premierePresetAliases);
    }
    if (data.config && Array.isArray(data.config.hiddenPremierePresets)) {
      state.hiddenPremierePresets = data.config.hiddenPremierePresets.slice();
    }
    syncCatalogAndPickers();
    renderPresets();

    if (data.config) {
      state.config = data.config;
      var snap = data.config.snapshot || {};
      document.getElementById("cfg-auto-import").checked = Boolean(snap.autoImport);
      document.getElementById("cfg-bin-name").value = snap.binName || "_Snapshots";
      document.getElementById("cfg-auto-create-bin").checked = snap.autoCreateBin !== false;
      document.getElementById("cfg-snap-dir").value = snap.outputDir || "";
      document.getElementById("cfg-snap-fmt").value = snap.format || "png";
      document.getElementById("cfg-snap-pattern").value = snap.pattern || "{Sequencia}_{Timecode}";
      document.getElementById("cfg-templates").value = data.config.templatesPrproj || "";
      var keepTopEl = document.getElementById("cfg-keep-on-top");
      if (keepTopEl) keepTopEl.checked = data.config.keepManagerOnTop !== false;
      var smartUndoEl = document.getElementById("cfg-smart-undo");
      if (smartUndoEl) smartUndoEl.checked = data.config.smartPremiereUndo !== false;
      var bakeBezierEl = document.getElementById("cfg-bake-bezier");
      if (bakeBezierEl) bakeBezierEl.checked = Boolean(data.config.bakeBezier);
      updatePinBadge(data.config.keepManagerOnTop !== false);
      updateMacroTemplateStatus();
    }

    if (data.themes && data.themes.ok) {
      state.themesPayload = data.themes;
      applyTheme(data.themes);
      var sel = document.getElementById("th-select");
      sel.innerHTML = "";
      (data.themes.themes || []).forEach(function (t) {
        var opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = t.name + (t.source === "user" ? " (Custom)" : "");
        sel.appendChild(opt);
      });
      sel.value = data.themes.activeTheme;
      var ov = data.themes.themeOverrides || {};
      var opPct = Math.round(parseNumericToken(ov["bg-overlay-opacity"], 0.22) * 100);
      var trPct = Math.round(parseNumericToken(ov["tracery-opacity"], 0.14) * 100);
      document.getElementById("th-opacity-range").value = String(opPct);
      document.getElementById("th-op-label").textContent = opPct + "%";
      document.getElementById("th-tracery-range").value = String(trPct);
      document.getElementById("th-tr-label").textContent = trPct + "%";
      document.getElementById("th-accent").value = ov.accent || "";
      if (ov["accent-2"]) state.accent2Override = ov["accent-2"];
      document.getElementById("th-bar-art").value = ov["bar-bg-image"] || "assets/art-christ.jpg";
      if (document.getElementById("th-art-slots")) document.getElementById("th-art-slots").value = ov["screen-art-slots"] || "assets/art-calvary.jpg";
      if (document.getElementById("th-art-presets")) document.getElementById("th-art-presets").value = ov["screen-art-presets"] || "assets/art-augustine.jpg";
      if (document.getElementById("th-art-settings")) document.getElementById("th-art-settings").value = ov["screen-art-settings"] || "assets/art-mary.jpg";
      if (document.getElementById("th-art-status")) document.getElementById("th-art-status").value = ov["screen-art-status"] || "assets/art-archangel.jpg";
      if (document.getElementById("th-art-hub")) document.getElementById("th-art-hub").value = ov["screen-art-hub"] || "assets/art-augustine.jpg";
      if (document.getElementById("th-art-tracery")) document.getElementById("th-art-tracery").value = ov["slot-bg-image"] || "assets/art-tracery.jpg";
      document.getElementById("th-ornaments").checked = ov.ornaments !== "off";
      document.getElementById("th-animations").checked = ov.animations !== "off";
    }
    state.bootstrapped = true;
    state.lastBootstrapMs = Date.now();
  }

  function refreshAll() {
    return apiCall("GET", "/api/bootstrap").then(function (b) {
      if (b && b.ok && b.slots && b.themes) {
        applyPanelState(b);
        return b;
      }
      return Promise.all([
        apiCall("GET", "/api/health"),
        apiCall("GET", "/api/slots"),
        apiCall("GET", "/api/catalog"),
        apiCall("GET", "/api/presets"),
        apiCall("GET", "/api/macros"),
        apiCall("GET", "/api/config"),
        apiCall("GET", "/api/themes"),
        apiCall("GET", "/api/labels")
      ]).then(function (rs) {
        applyPanelState({
          health: rs[0],
          slots: rs[1] && rs[1].ok ? rs[1].slots : null,
          catalog: rs[2] && rs[2].ok ? rs[2].catalog : null,
          premierePresets: rs[2] && rs[2].ok ? (rs[2].premierePresets || []) : [],
          externalCommands: rs[2] && rs[2].ok ? (rs[2].externalCommands || []) : [],
          presets: rs[3] && rs[3].ok ? rs[3].presets : null,
          macros: rs[4] && rs[4].ok ? rs[4].macros : null,
          config: rs[5] && rs[5].ok ? rs[5].config : null,
          themes: rs[6] && rs[6].ok ? rs[6] : null,
          labels: rs[7]
        });
      });
    });
  }

  function getTotalSlotsCount() {
    var total = 0;
    for (var i = 0; i < state.banks.length; i++) {
      var b = state.banks[i];
      if (b && Array.isArray(b.slots)) total += b.slots.length;
    }
    return total;
  }

  function renderSlotsTab() {
    var totalBanks = state.banks.length || 0;
    if (!totalBanks) return;
    if (state.activeBank >= totalBanks) state.activeBank = totalBanks - 1;
    if (state.activeBank < 0) state.activeBank = 0;
    var bank = state.banks[state.activeBank];
    if (!bank || !Array.isArray(bank.slots)) return;
    if (state.selectedSlot >= bank.slots.length) state.selectedSlot = Math.max(0, bank.slots.length - 1);
    if (state.selectedSlot < 0) state.selectedSlot = 0;

    document.getElementById("sl-bank-title").textContent = "Banco " + (state.activeBank + 1) + "/" + totalBanks + " • " + bank.name;
    document.getElementById("sl-active-num").textContent = "#" + (state.selectedSlot + 1);
    var totalBadge = document.getElementById("sl-total-badge");
    if (totalBadge) totalBadge.textContent = getTotalSlotsCount() + "/100 slots";

    var grid = document.getElementById("sl-grid");
    grid.innerHTML = "<div class=\"ttm-tracery-layer\"></div>";
    var frag = document.createDocumentFragment();
    for (var i = 0; i < bank.slots.length; i++) {
      (function (idx) {
        var s = bank.slots[idx] || { code: "SL" + (idx + 1), type: "EMPTY" };
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ttm-slot" + (idx === state.selectedSlot ? " is-active ttm-btn-active" : "");
        var c = document.createElement("span");
        c.className = "ttm-slot-code";
        c.textContent = s.code;
        var n = document.createElement("span");
        n.className = "ttm-slot-num";
        n.textContent = String(idx + 1);
        btn.appendChild(c);
        btn.appendChild(n);
        btn.addEventListener("click", function () {
          closeSlotCtxMenu();
          state.selectedSlot = idx;
          renderSlotsTab();
        });
        btn.addEventListener("contextmenu", function (ev) {
          var occupied = Boolean(s.type && s.type !== "EMPTY");
          if (ev && ev.preventDefault) ev.preventDefault();
          state.selectedSlot = idx;
          renderSlotsTab();
          openSlotCtxMenu(ev, state.activeBank, idx, occupied);
        });
        frag.appendChild(btn);
      })(i);
    }
    grid.appendChild(frag);
    var cur = bank.slots[state.selectedSlot] || {};
    document.getElementById("sl-code").value = cur.code || "";
    document.getElementById("sl-type").value = cur.type || "EMPTY";
    document.getElementById("sl-label").value = cur.label || "";
    document.getElementById("sl-target").value = cur.targetId || "";
    document.getElementById("sl-bg-img").value = cur.bgImage || "";
  }

  function syncCatalogAndPickers() {
    rebuildPickerCatalog(state.rawCatalog, state.premierePresets, state.presets, state.macros, state.externalCommands);
    state.catalogDirty = false;
    renderSlotPicker();
    renderKeybindPicker();
    if (state.macroDraft && state.macroDraft.pickerKind) {
      renderMacroPickerItems();
    }
  }

  function renderSlotPicker() {
    var listEl = document.getElementById("sl-picker-list");
    var countEl = document.getElementById("sl-picker-count");
    if (!listEl || !window.TTMSearch) return;
    var searchInput = document.getElementById("sl-picker-search");
    var q = searchInput ? searchInput.value.trim() : "";
    var res = window.TTMSearch.searchCatalog(q, state.catalogItems, {
      category: state.pickerCategory,
      maxResults: 60
    });
    if (countEl) countEl.textContent = res.totalMatched + " itens";
    listEl.innerHTML = "";

    if (!res.flat.length) {
      var empty = document.createElement("div");
      empty.style.padding = "10px";
      empty.style.display = "flex";
      empty.style.alignItems = "center";
      empty.style.justifyContent = "space-between";
      empty.style.gap = "8px";
      empty.style.flexWrap = "wrap";
      empty.className = "ttm-muted";
      empty.style.fontSize = "11.5px";
      var msg = document.createElement("span");
      if (q) {
        var catNames = { ALL: "Todos", MY_PRESETS: "Meus Presets", FX_VIDEO: "Vídeo", FX_AUDIO: "Áudio", TRANS: "Transições", MACRO: "Macros" };
        msg.textContent = "Nenhum item em \"" + (catNames[state.pickerCategory] || state.pickerCategory) + "\" para \"" + q + "\".";
        empty.appendChild(msg);
        var clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "ttm-btn p-chip";
        clearBtn.textContent = "Limpar busca";
        clearBtn.addEventListener("click", function () {
          if (searchInput) searchInput.value = "";
          renderSlotPicker();
        });
        empty.appendChild(clearBtn);
      } else {
        msg.textContent = state.pickerCategory === "MACRO"
          ? "Nenhuma macro salva ainda. Crie uma na aba Macros."
          : "Nenhum efeito/preset encontrado.";
        empty.appendChild(msg);
      }
      listEl.appendChild(empty);
      return;
    }

    var frag = document.createDocumentFragment();
    res.flat.forEach(function (item) {
      var isPreset = item.type === "PRESET" || item.type === "PREMIERE_PRESET";
      var row = document.createElement("div");
      row.className = "p-picker-row";

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "p-picker-main";

      var nameSpan = document.createElement("span");
      nameSpan.textContent = item.name;
      nameSpan.style.overflow = "hidden";
      nameSpan.style.textOverflow = "ellipsis";
      nameSpan.style.whiteSpace = "nowrap";

      var badge = document.createElement("span");
      badge.className = "ttm-badge";
      badge.style.flexShrink = "0";
      badge.textContent = item.detail || item.type;

      btn.appendChild(nameSpan);
      btn.appendChild(badge);
      btn.addEventListener("click", function () {
        var code = window.TTMSearch.suggestSlotCode(item.name);
        document.getElementById("sl-code").value = code;
        document.getElementById("sl-type").value = item.type;
        document.getElementById("sl-label").value = item.name;
        document.getElementById("sl-target").value = item.targetId || item.name;
        var bank = state.banks[state.activeBank];
        if (bank) {
          var prevCode = (bank.slots[state.selectedSlot] && bank.slots[state.selectedSlot].code) || ("#" + (state.selectedSlot + 1));
          pushPanelUndo("Slot #" + (state.selectedSlot + 1) + " (" + prevCode + " → " + code + ")");
          bank.slots[state.selectedSlot] = {
            code: code,
            type: item.type,
            mediaType: item.mediaType || "video",
            label: item.name,
            targetId: item.targetId || item.name,
            bgImage: document.getElementById("sl-bg-img").value.trim()
          };
          apiCall("POST", "/api/slots", { banks: state.banks }).then(function (r) {
            logLine(r.ok ? ("Slot #" + (state.selectedSlot + 1) + " → " + item.name) : ("Erro: " + r.error));
            if (r.ok) updateUndoToastUI("Slot #" + (state.selectedSlot + 1) + ' alterado para "' + item.name + '".');
            renderSlotsTab();
          });
        }
      });
      row.appendChild(btn);

      if (isPreset) {
        var delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "p-icon-btn is-danger";
        delBtn.setAttribute("data-trash-preset", String(item.targetId || item.name));
        delBtn.title = item.type === "PREMIERE_PRESET"
          ? "Ocultar no Augustinus (reversível com Ctrl+Z)"
          : "Remover preset (reversível com Ctrl+Z)";
        delBtn.innerHTML = TRASH_SVG;
        delBtn.addEventListener("click", function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          removeOrHidePreset(item);
        });
        row.appendChild(delBtn);
      }

      frag.appendChild(row);
    });
    listEl.appendChild(frag);
  }

  function renderBankNameInputs() {
    var box = document.getElementById("cfg-bank-names");
    box.innerHTML = "";
    var totalBanks = state.banks.length;
    state.banks.forEach(function (b, idx) {
      var lbl = document.createElement("label");
      lbl.className = "p-label";
      lbl.textContent = "Banco " + (idx + 1) + "/" + totalBanks;
      var inp = document.createElement("input");
      inp.className = "ttm-input";
      inp.value = b.name;
      inp.addEventListener("input", function () { state.banks[idx].name = inp.value || ("Banco " + (idx + 1)); });
      lbl.appendChild(inp);
      box.appendChild(lbl);
    });
  }

  function renderPresetSlotSelectors() {
    var bSel = document.getElementById("pr-slot-bank");
    var sSel = document.getElementById("pr-slot-idx");
    if (!bSel || !sSel) return;
    var prevB = Number(bSel.value) || 0;
    if (prevB >= state.banks.length) prevB = 0;
    bSel.innerHTML = "";
    state.banks.forEach(function (bk, bi) {
      var opt = document.createElement("option");
      opt.value = String(bi);
      opt.textContent = (bi + 1) + " • " + (bk.name || ("Banco " + (bi + 1)));
      bSel.appendChild(opt);
    });
    bSel.value = String(prevB);
    var curBank = state.banks[prevB];
    var prevS = Number(sSel.value) || 0;
    sSel.innerHTML = "";
    var sCount = (curBank && Array.isArray(curBank.slots)) ? curBank.slots.length : 0;
    for (var si = 0; si < sCount; si++) {
      var curSlot = curBank.slots[si];
      var sOpt = document.createElement("option");
      sOpt.value = String(si);
      sOpt.textContent = "#" + (si + 1) + (curSlot && curSlot.type !== "EMPTY" ? (" (" + (curSlot.code || curSlot.label) + ")") : " (Livre)");
      sSel.appendChild(sOpt);
    }
    if (prevS < sCount) sSel.value = String(prevS);
  }

  function applyModularSelectionPreset(mode) {
    if (!state.inspectedPreset || !Array.isArray(state.inspectedPreset.components)) return;
    state.inspectedPreset.components.forEach(function (comp) {
      var params = Array.isArray(comp.params) ? comp.params : [];
      if (mode === "all") {
        comp._selected = true;
        params.forEach(function (p) { p._selected = true; });
      } else if (mode === "none") {
        comp._selected = false;
        params.forEach(function (p) { p._selected = false; });
      } else {
        // smart "modified only": non-intrinsic effects keep all params; intrinsic keeps only modified/keyframed params
        var isIntr = Boolean(comp.isIntrinsic);
        var anyMod = false;
        params.forEach(function (p) {
          var isMod = (Array.isArray(p.keyframes) && p.keyframes.length > 0) || !p.isDefault;
          p._selected = isIntr ? isMod : true;
          if (p._selected) anyMod = true;
        });
        comp._selected = isIntr ? anyMod : true;
      }
    });
    renderModularPresetBox();
  }

  function renderModularPresetBox() {
    var box = document.getElementById("pr-modular-box");
    var list = document.getElementById("pr-modular-list");
    var title = document.getElementById("pr-mod-title");
    if (!box || !list) return;
    if (!state.inspectedPreset || !Array.isArray(state.inspectedPreset.components)) {
      box.classList.remove("is-open");
      list.innerHTML = "";
      return;
    }
    box.classList.add("is-open");
    if (title) title.textContent = "Camada: " + (state.inspectedPreset.clipName || "Clipe") + " (" + state.inspectedPreset.components.length + " componente(s))";
    list.innerHTML = "";

    state.inspectedPreset.components.forEach(function (comp, ci) {
      var card = document.createElement("div");
      card.className = "pr-comp-card";
      var head = document.createElement("div");
      head.className = "pr-comp-head";
      var lbl = document.createElement("label");
      lbl.style.display = "inline-flex";
      lbl.style.alignItems = "center";
      lbl.style.gap = "6px";
      lbl.style.cursor = "pointer";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(comp._selected);
      cb.setAttribute("data-pr-comp", String(ci));
      cb.addEventListener("change", function () {
        comp._selected = cb.checked;
        if (!cb.checked && Array.isArray(comp.params)) {
          comp.params.forEach(function (p) { p._selected = false; });
        } else if (cb.checked && Array.isArray(comp.params)) {
          var hasAny = comp.params.some(function (p) { return p._selected; });
          if (!hasAny) comp.params.forEach(function (p) { p._selected = true; });
        }
        renderModularPresetBox();
      });
      var nameSpan = document.createElement("span");
      nameSpan.textContent = comp.displayName || comp.matchName;
      lbl.appendChild(cb);
      lbl.appendChild(nameSpan);
      var tag = document.createElement("span");
      tag.className = "mc-tag";
      tag.textContent = comp.isIntrinsic ? "Nativo" : "Efeito";
      head.appendChild(lbl);
      head.appendChild(tag);
      card.appendChild(head);

      var pList = document.createElement("div");
      pList.className = "pr-params-list";
      (comp.params || []).forEach(function (p, pi) {
        var row = document.createElement("div");
        row.className = "pr-param-row";
        var pl = document.createElement("label");
        var pcb = document.createElement("input");
        pcb.type = "checkbox";
        pcb.checked = Boolean(p._selected);
        pcb.setAttribute("data-pr-param", ci + ":" + pi);
        pcb.addEventListener("change", function () {
          p._selected = pcb.checked;
          if (pcb.checked) comp._selected = true;
          else if (!comp.params.some(function (x) { return x._selected; })) comp._selected = false;
          renderModularPresetBox();
        });
        var pName = document.createElement("span");
        pName.textContent = p.name;
        pl.appendChild(pcb);
        pl.appendChild(pName);

        var pVal = document.createElement("span");
        pVal.className = "ttm-mono";
        if (Array.isArray(p.keyframes) && p.keyframes.length > 0) {
          pVal.textContent = p.keyframes.length + " kf";
        } else if (Array.isArray(p.value)) {
          pVal.textContent = "[" + p.value.map(function (v) { return Number(v).toFixed(2); }).join(", ") + "]";
        } else {
          pVal.textContent = String(p.value);
        }
        row.appendChild(pl);
        row.appendChild(pVal);
        pList.appendChild(row);
      });
      card.appendChild(pList);
      list.appendChild(card);
    });
  }

  function collectModularComponents() {
    if (!state.inspectedPreset || !Array.isArray(state.inspectedPreset.components)) return null;
    var out = [];
    state.inspectedPreset.components.forEach(function (comp) {
      if (!comp._selected) return;
      var selParams = [];
      (comp.params || []).forEach(function (p) {
        if (!p._selected) return;
        var clean = {
          name: p.name,
          value: p.value,
          keyframes: Array.isArray(p.keyframes) ? p.keyframes : []
        };
        if (typeof p.propIndex === "number") clean.propIndex = p.propIndex;
        selParams.push(clean);
      });
      if (selParams.length === 0 && comp.isIntrinsic) return;
      out.push({
        mediaType: comp.mediaType || "video",
        matchName: comp.matchName,
        displayName: comp.displayName,
        params: selParams
      });
    });
    return out;
  }

  function showKeybindFeedback(msg, kind) {
    var el = document.getElementById("kb-feedback");
    if (!el) return;
    el.textContent = msg;
    el.className = "mc-feedback is-open" + (kind === "err" ? " is-err" : (kind === "warn" ? " is-warn" : ""));
  }

  var kbCaptureTimer = null;
  function setKeybindCaptureMode(active) {
    var wasCapturing = Boolean(state.kbCapturing);
    state.kbCapturing = Boolean(active);
    var disp = document.getElementById("kb-binding-display");
    var recBtn = document.getElementById("kb-record");
    if (disp) {
      disp.classList.toggle("is-listening", state.kbCapturing);
      if (state.kbCapturing) {
        disp.textContent = "Aguardando tecla ou botão do mouse (Esc cancela)...";
      } else {
        disp.textContent = state.kbPendingBinding || "Nenhum gatilho gravado";
      }
    }
    if (recBtn) {
      recBtn.textContent = state.kbCapturing ? "Cancelar Gravação" : "Gravar Tecla ou Botão";
    }
    if (isWebView2) {
      nativeAction(state.kbCapturing ? "startKeybindCapture" : "stopKeybindCapture");
    } else if (state.kbCapturing !== wasCapturing) {
      apiCall("POST", "/api/keybinds/capture", { active: state.kbCapturing });
      clearTimeout(kbCaptureTimer);
      // Mesmo prazo da barra (PanelCaptureSeconds em OverlayHost.cs)
      if (state.kbCapturing) kbCaptureTimer = setTimeout(function () { finishKeybindCapture("", true); }, 20000);
    }
  }

  function finishKeybindCapture(binding, cancelled) {
    if (!state.kbCapturing) return;
    if (!cancelled) state.kbPendingBinding = String(binding);
    setKeybindCaptureMode(false);
    showKeybindFeedback(cancelled ? "Gravação cancelada." : "Gatilho gravado: " + state.kbPendingBinding);
  }

  function renderKeybindPicker() {
    var listEl = document.getElementById("kb-picker-list");
    if (!listEl || !window.TTMSearch) return;
    var searchInp = document.getElementById("kb-picker-search");
    var q = searchInp ? searchInp.value.trim() : "";
    var res = window.TTMSearch.searchCatalog(q, state.catalogItems, {
      category: state.kbCategory || "ALL",
      maxResults: 50
    });
    listEl.innerHTML = "";
    if (!res.flat.length) {
      var empty = document.createElement("div");
      empty.className = "ttm-muted";
      empty.style.padding = "10px";
      empty.style.fontSize = "11px";
      empty.textContent = "Nenhuma ação encontrada.";
      listEl.appendChild(empty);
      return;
    }
    var frag = document.createDocumentFragment();
    res.flat.forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "p-picker-item";
      var nm = document.createElement("span");
      nm.textContent = item.name;
      nm.style.overflow = "hidden";
      nm.style.textOverflow = "ellipsis";
      nm.style.whiteSpace = "nowrap";
      var bd = document.createElement("span");
      bd.className = "ttm-badge";
      bd.style.flexShrink = "0";
      bd.textContent = item.detail || item.type;
      btn.appendChild(nm);
      btn.appendChild(bd);
      btn.addEventListener("click", function () {
        state.kbPendingAction = item;
        var selEl = document.getElementById("kb-selected-action");
        if (selEl) selEl.textContent = item.name + " [" + (item.detail || item.type) + "]";
      });
      frag.appendChild(btn);
    });
    listEl.appendChild(frag);
  }

  function renderKeybindsTab() {
    var countEl = document.getElementById("kb-count");
    var masterEl = document.getElementById("kb-master-enabled");
    var listEl = document.getElementById("kb-list");
    var items = (state.keybinds && Array.isArray(state.keybinds.items)) ? state.keybinds.items : [];
    if (countEl) countEl.textContent = items.length + "/100";
    if (masterEl) masterEl.checked = !state.keybinds || state.keybinds.enabled !== false;
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!items.length) {
      var empty = document.createElement("div");
      empty.className = "ttm-muted";
      empty.style.textAlign = "center";
      empty.style.padding = "12px";
      empty.style.fontSize = "11px";
      empty.style.border = "1px dashed var(--ttm-border)";
      empty.style.borderRadius = "3px";
      empty.textContent = "Nenhum atalho vinculado ainda. Grave uma tecla ou botão do mouse acima e escolha uma ação.";
      listEl.appendChild(empty);
      return;
    }

    var frag = document.createDocumentFragment();
    items.forEach(function (kb) {
      var row = document.createElement("div");
      row.className = "kb-item" + (kb.enabled === false ? " is-paused" : "");
      var left = document.createElement("div");
      left.style.display = "flex";
      left.style.alignItems = "center";
      left.style.gap = "8px";
      left.style.minWidth = "0";
      var keyBadge = document.createElement("span");
      keyBadge.className = "kb-key-badge";
      keyBadge.textContent = kb.binding;
      var txt = document.createElement("span");
      txt.style.fontSize = "11.5px";
      txt.style.fontWeight = "500";
      txt.textContent = kb.label || kb.name || kb.targetId;
      var tTag = document.createElement("span");
      tTag.className = "mc-tag";
      tTag.textContent = kb.type;
      left.appendChild(keyBadge);
      left.appendChild(txt);
      left.appendChild(tTag);

      var actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "4px";
      var togBtn = document.createElement("button");
      togBtn.type = "button";
      togBtn.className = "mc-btn mc-btn-sm";
      togBtn.textContent = kb.enabled === false ? "Ativar" : "Pausar";
      togBtn.addEventListener("click", function () {
        var nextItems = items.map(function (it) {
          return it.id === kb.id ? Object.assign({}, it, { enabled: it.enabled === false }) : it;
        });
        saveKeybindsState({ enabled: state.keybinds.enabled !== false, items: nextItems }, "Atalho atualizado.");
      });
      var testBtn = document.createElement("button");
      testBtn.type = "button";
      testBtn.className = "mc-btn mc-btn-sm";
      testBtn.textContent = "Testar";
      testBtn.addEventListener("click", function () {
        apiCall("POST", "/api/apply", {
          type: kb.type,
          mediaType: kb.mediaType || "video",
          targetId: kb.targetId,
          label: kb.label || kb.targetId,
          name: kb.name || kb.targetId
        }).then(function (r) {
          showKeybindFeedback(r && r.ok ? ("Executado: " + (kb.label || kb.targetId)) : ("Erro: " + ((r && r.error) || "falha")), r && r.ok ? "" : "err");
        });
      });
      var remBtn = document.createElement("button");
      remBtn.type = "button";
      remBtn.className = "mc-btn mc-btn-sm";
      remBtn.textContent = "Remover";
      remBtn.addEventListener("click", function () {
        var nextItems = items.filter(function (it) { return it.id !== kb.id; });
        saveKeybindsState({ enabled: state.keybinds.enabled !== false, items: nextItems }, "Atalho removido.");
      });
      actions.appendChild(togBtn);
      actions.appendChild(testBtn);
      actions.appendChild(remBtn);

      row.appendChild(left);
      row.appendChild(actions);
      frag.appendChild(row);
    });
    listEl.appendChild(frag);
  }

  function saveKeybindsState(payload, okMsg) {
    return apiCall("POST", "/api/keybinds", payload).then(function (r) {
      if (r && r.ok && r.keybinds) {
        state.keybinds = r.keybinds;
        renderKeybindsTab();
        if (okMsg) showKeybindFeedback(okMsg);
      } else {
        showKeybindFeedback((r && r.error) || "Falha ao salvar atalho.", "err");
      }
      return r;
    });
  }

  function renamePresetInline(target, newName) {
    var clean = String(newName || "").trim();
    if (!clean) return;
    if (clean === target.name) {
      state.renamingPresetKey = null;
      renderPresets();
      return;
    }
    pushPanelUndo('Renomear "' + target.name + '"');
    state.renamingPresetKey = null;
    apiCall("POST", "/api/presets/rename", {
      type: target.type,
      id: target.id,
      originalName: target.originalName || "",
      newName: clean
    }).then(function (r) {
      if (r && r.ok) {
        if (r.presets && Array.isArray(r.presets.items)) state.presets = r.presets.items;
        if (Array.isArray(r.premierePresets)) state.premierePresets = r.premierePresets;
        if (r.premierePresetAliases) state.premierePresetAliases = r.premierePresetAliases;
        if (r.slots && Array.isArray(r.slots.banks)) state.banks = r.slots.banks;
        if (r.keybinds && Array.isArray(r.keybinds.items)) state.keybinds = r.keybinds;
        if (r.macros && Array.isArray(r.macros.items)) state.macros = r.macros.items;
        renderSlotsTab();
        renderKeybindsTab();
        renderMacros();
        syncCatalogAndPickers();
        renderPresets();
        updateUndoToastUI('Preset renomeado para "' + clean + '".');
        logLine('Preset renomeado: "' + target.name + '" → "' + clean + '".');
      } else {
        logLine("Erro ao renomear preset: " + ((r && r.error) || "falha"));
      }
    });
  }

  function exportPresetToPremiereUI(p) {
    if (!p || !p.id) return;
    apiCall("POST", "/api/presets/export-premiere", { id: p.id, queueInject: true }).then(function (r) {
      if (r && r.ok) {
        if (typeof r.pendingPremiereCount === "number") state.pendingPremiereCount = r.pendingPremiereCount;
        if (r.folderPath) state.premierePresetsFolder = r.folderPath;
        p.exportedPrfpsetPath = r.filePath || p.exportedPrfpsetPath;
        p.premiereQueued = Boolean(r.queuedForPremiereClose);
        renderPresets();
        var msg = r.queuedForPremiereClose
          ? ('Exportado "' + p.name + '" (.prfpset) e agendado para entrar no Premiere ao fechar!')
          : ('Exportado "' + p.name + '" (.prfpset) na pasta Augustinus Presets.');
        updateUndoToastUI(msg);
        logLine(msg + (r.warnings && r.warnings.length ? (" Avisos: " + r.warnings.join(" | ")) : ""));
      } else {
        var errTxt = (r && r.error) || "falha ao exportar";
        updateUndoToastUI("Erro: " + errTxt);
        logLine("Erro ao enviar p/ Premiere: " + errTxt);
      }
    });
  }

  function updatePresetCaptureModeUI() {
    var isLayer = state.prCaptureMode === "layer";
    var fxBox = document.getElementById("pr-effects-mode-box");
    var ltBox = document.getElementById("pr-layer-macro-box");
    var ancWrap = document.getElementById("pr-anchor-wrap");
    var btnPreset = document.getElementById("pr-capture");
    var btnLayer = document.getElementById("pr-capture-layer-macro");
    if (fxBox) fxBox.style.display = isLayer ? "none" : "flex";
    if (ltBox) ltBox.style.display = isLayer ? "flex" : "none";
    if (ancWrap) ancWrap.style.display = isLayer ? "none" : "flex";
    if (btnPreset) btnPreset.style.display = isLayer ? "none" : "";
    if (btnLayer) btnLayer.style.display = isLayer ? "" : "none";
    Array.prototype.forEach.call(document.querySelectorAll("[data-prmode]"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-prmode") === state.prCaptureMode);
    });
    var kind = state.prLayerKind || "mogrt_auto";
    var isMogrtAuto = kind === "mogrt_auto";
    var isMogrtExisting = kind === "mogrt";
    var isPrproj = kind === "prproj";
    var autoNote = document.getElementById("pr-lt-mogrt-auto-note");
    var prNote = document.getElementById("pr-lt-prproj-note");
    var dirRow = document.getElementById("pr-lt-mogrt-dir-row");
    var existingBox = document.getElementById("pr-lt-mogrt-existing-box");
    if (autoNote) autoNote.style.display = isMogrtAuto ? "block" : "none";
    if (prNote) prNote.style.display = isPrproj ? "block" : "none";
    if (dirRow) dirRow.style.display = (isMogrtAuto || isMogrtExisting) ? "flex" : "none";
    if (existingBox) existingBox.style.display = isMogrtExisting ? "flex" : "none";
    if (btnLayer) {
      var lblSpan = btnLayer.querySelector ? btnLayer.querySelector("span") : null;
      var txt = isMogrtAuto ? "Criar .mogrt e Salvar Macro" : "Salvar Camada como Macro";
      if (lblSpan) lblSpan.textContent = txt;
      else btnLayer.textContent = txt;
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-ltkind]"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-ltkind") === kind);
    });
  }

  function renderPresetListRow(list, p, isPremiere) {
    var key = (isPremiere ? "PREMIERE_PRESET:" : "PRESET:") + p.id;
    var row = document.createElement("div");
    row.className = "p-list-item";

    if (state.renamingPresetKey === key) {
      var inp = document.createElement("input");
      inp.className = "ttm-input";
      inp.style.flex = "1";
      inp.style.padding = "4px 7px";
      inp.style.fontSize = "11.5px";
      inp.value = p.name || "";
      inp.setAttribute("data-rename-input", key);

      var saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "mc-btn mc-btn-sm mc-btn-primary";
      saveBtn.textContent = "Salvar";
      var cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "mc-btn mc-btn-sm";
      cancelBtn.textContent = "Cancelar";

      var commit = function () {
        renamePresetInline({
          type: isPremiere ? "PREMIERE_PRESET" : "PRESET",
          id: p.id,
          name: p.name,
          originalName: p.originalName || ""
        }, inp.value);
      };
      saveBtn.addEventListener("click", commit);
      cancelBtn.addEventListener("click", function () {
        state.renamingPresetKey = null;
        renderPresets();
      });
      inp.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") { ev.preventDefault(); commit(); }
        else if (ev.key === "Escape") { ev.preventDefault(); state.renamingPresetKey = null; renderPresets(); }
      });

      row.appendChild(inp);
      row.appendChild(saveBtn);
      row.appendChild(cancelBtn);
      list.appendChild(row);
      setTimeout(function () { try { inp.focus(); inp.select(); } catch (_e) {} }, 0);
      return;
    }

    var left = document.createElement("div");
    left.style.display = "flex";
    left.style.alignItems = "center";
    left.style.gap = "7px";
    left.style.minWidth = "0";
    left.style.flex = "1";
    var info = document.createElement("span");
    info.style.overflow = "hidden";
    info.style.textOverflow = "ellipsis";
    info.style.whiteSpace = "nowrap";
    info.textContent = p.name;
    var tag = document.createElement("span");
    tag.className = "ttm-badge";
    tag.style.flexShrink = "0";
    if (isPremiere) {
      tag.textContent = p.originalName ? "Premiere • Renomeado" : "Premiere";
    } else {
      tag.textContent = p.exportedPrfpsetPath ? "Augustinus • .prfpset" : "Augustinus";
    }
    left.appendChild(info);
    left.appendChild(tag);

    var right = document.createElement("div");
    right.style.display = "flex";
    right.style.alignItems = "center";
    right.style.gap = "4px";
    right.style.flexShrink = "0";

    var renBtn = document.createElement("button");
    renBtn.type = "button";
    renBtn.className = "p-icon-btn";
    renBtn.setAttribute("data-rename-preset", key);
    renBtn.title = "Renomear preset (reversível com Ctrl+Z)";
    renBtn.innerHTML = EDIT_SVG;
    renBtn.addEventListener("click", function () {
      state.renamingPresetKey = key;
      renderPresets();
    });
    right.appendChild(renBtn);

    if (!isPremiere) {
      var expBtn = document.createElement("button");
      expBtn.type = "button";
      expBtn.className = "p-icon-btn";
      expBtn.setAttribute("data-export-premiere", String(p.id));
      expBtn.title = p.exportedPrfpsetPath
        ? "Re-exportar .prfpset para a pasta do Premiere e fila pós-fechamento"
        : "Enviar para o Premiere Base (.prfpset na pasta padrão + fila ao fechar)";
      expBtn.innerHTML = EXPORT_SVG;
      expBtn.addEventListener("click", function () {
        exportPresetToPremiereUI(p);
      });
      right.appendChild(expBtn);
    }

    var del = document.createElement("button");
    del.type = "button";
    del.className = "p-icon-btn is-danger";
    del.title = isPremiere ? "Ocultar no Augustinus (reversível com Ctrl+Z)" : "Remover preset (reversível com Ctrl+Z)";
    del.innerHTML = TRASH_SVG;
    del.addEventListener("click", function () {
      removeOrHidePreset(isPremiere
        ? { type: "PREMIERE_PRESET", source: "premiere_user", id: p.id, targetId: p.id, name: p.name }
        : { type: "PRESET", id: p.id, targetId: p.id, name: p.name });
    });
    right.appendChild(del);

    row.appendChild(left);
    row.appendChild(right);
    list.appendChild(row);
  }

  function renderPresets() {
    var list = document.getElementById("pr-list");
    var countEl = document.getElementById("pr-count");
    var restoreBtn = document.getElementById("pr-restore-hidden");
    var searchEl = document.getElementById("pr-search");
    var pendingBanner = document.getElementById("pr-pending-banner");
    var pendingText = document.getElementById("pr-pending-text");
    if (!list) return;
    list.innerHTML = "";
    var q = searchEl ? String(searchEl.value || "").trim().toLowerCase() : "";

    var customItems = state.presets.filter(function (p) {
      return p && (!q || String(p.name || "").toLowerCase().indexOf(q) !== -1);
    });
    var pproItems = state.premierePresets.filter(function (p) {
      return p && (!q || String(p.name || "").toLowerCase().indexOf(q) !== -1 || String(p.originalName || "").toLowerCase().indexOf(q) !== -1);
    });

    var total = customItems.length + pproItems.length;
    if (countEl) countEl.textContent = total + " presets";
    if (restoreBtn) {
      var hCount = state.hiddenPremierePresets.length || state.hiddenPremiereCount || 0;
      restoreBtn.style.display = hCount > 0 ? "inline-flex" : "none";
      restoreBtn.textContent = "Restaurar ocultos (" + hCount + ")";
    }
    if (pendingBanner && pendingText) {
      var pCount = Number(state.pendingPremiereCount) || 0;
      pendingBanner.classList.toggle("is-open", pCount > 0);
      pendingText.textContent = pCount + " preset(s) na fila para entrar no Premiere ao fechar.";
    }

    customItems.forEach(function (p) { renderPresetListRow(list, p, false); });

    var limit = 80;
    pproItems.slice(0, limit).forEach(function (p) { renderPresetListRow(list, p, true); });
    if (pproItems.length > limit) {
      var more = document.createElement("div");
      more.className = "ttm-muted";
      more.style.fontSize = "11px";
      more.style.padding = "4px 2px";
      more.textContent = "Mostrando " + limit + " de " + pproItems.length + " presets do Premiere. Use a busca acima para encontrar todos.";
      list.appendChild(more);
    }
  }

  var MC_ICONS = {
    up: "<svg class=\"mc-ico\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M6 14l6-6 6 6\"/></svg>",
    down: "<svg class=\"mc-ico\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M6 10l6 6 6-6\"/></svg>",
    close: "<svg class=\"mc-ico\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M6 6l12 12M18 6L6 18\"/></svg>",
    arrowDown: "<svg class=\"mc-ico\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"><path d=\"M12 5v14M7 14l5 5 5-5\"/></svg>"
  };

  var DEFAULT_MC_LABEL_COLORS = [
    { idx: 0, name: "Violet", hex: "#9b70c7" },
    { idx: 1, name: "Iris", hex: "#7285d6" },
    { idx: 2, name: "Caribbean", hex: "#29c5c9" },
    { idx: 3, name: "Lavender", hex: "#c795e0" },
    { idx: 4, name: "Cerulean", hex: "#4a90e2" },
    { idx: 5, name: "Forest", hex: "#3ca35c" },
    { idx: 6, name: "Rose", hex: "#e673a8" },
    { idx: 7, name: "Mango", hex: "#e89b3c" },
    { idx: 8, name: "Purple", hex: "#8c4bb8" },
    { idx: 9, name: "Blue", hex: "#3b6fd8" },
    { idx: 10, name: "Teal", hex: "#1f9e9e" },
    { idx: 11, name: "Magenta", hex: "#c8429e" },
    { idx: 12, name: "Tan", hex: "#c2a278" },
    { idx: 13, name: "Green", hex: "#2e9e4f" },
    { idx: 14, name: "Brown", hex: "#8c5a3c" },
    { idx: 15, name: "Yellow", hex: "#e6c84f" }
  ];

  function getLabelColor(idx) {
    var list = (Array.isArray(state.labelColors) && state.labelColors.length === 16)
      ? state.labelColors
      : DEFAULT_MC_LABEL_COLORS;
    var n = Number(idx);
    if (!isNaN(n) && Math.floor(n) === n && n >= 0 && n <= 15 && list[n]) {
      return list[n];
    }
    return list[0];
  }

  function refreshPremiereLabels(force) {
    var now = Date.now();
    if (!force && state.lastLabelFetchMs > 0 && (now - state.lastLabelFetchMs) < 2000) {
      return Promise.resolve(null);
    }
    state.lastLabelFetchMs = now;
    var endpoint = force ? "/api/labels?force=1" : "/api/labels";
    return apiCall("GET", endpoint).then(function (r) {
      if (r && r.ok && Array.isArray(r.labels) && r.labels.length === 16) {
        state.labelColors = r.labels;
        state.labelSource = r.source || "default";
        renderMacroSteps();
        updateMacroSummary();
        if (force) {
          var srcTxt = state.labelSource === "premiere_live"
            ? "Premiere ao vivo"
            : (state.labelSource === "prefs_file" ? "Preferencias do Premiere" : "padrao");
          showMacroFeedback("Cores de Label atualizadas (" + srcTxt + ").");
        }
      }
      return r;
    });
  }

  var MC_TEMPLATES = {
    zoom: {
      name: "Zoom Punch + Cross 8f",
      targetMode: "clip",
      adjustment: { durationMode: "clip", durationValue: 15, durationUnit: "frames", align: "clip_start", scope: "per_clip", fallbackToClip: false },
      steps: [
        { type: "setMotion", property: "Scale", value: 115, enabled: true },
        { type: "applyEffect", mediaType: "video", matchName: "Transform", displayName: "Transform", name: "Transform", enabled: true },
        { type: "applyTransition", mediaType: "video", name: "Cross Dissolve", position: "start", durationFrames: 8, enabled: true }
      ]
    },
    adjBlur: {
      name: "Camada de Ajuste + Blur",
      targetMode: "adjustment",
      adjustment: { durationMode: "clip", durationValue: 15, durationUnit: "frames", align: "clip_start", scope: "per_clip", fallbackToClip: false },
      steps: [
        { type: "applyEffect", mediaType: "video", matchName: "Gaussian Blur", displayName: "Gaussian Blur", name: "Gaussian Blur", enabled: true }
      ]
    },
    look: {
      name: "Look + Marcador Aprovado",
      targetMode: "adjustment",
      adjustment: { durationMode: "clip", durationValue: 15, durationUnit: "frames", align: "clip_start", scope: "span_selection", fallbackToClip: false },
      steps: [
        { type: "applyEffect", mediaType: "video", matchName: "Lumetri Color", displayName: "Lumetri Color", name: "Lumetri Color", enabled: true },
        { type: "setColorLabel", colorIndex: 5, enabled: true },
        { type: "addMarker", name: "Aprovado", comments: "", enabled: true }
      ]
    },
    voice: {
      name: "Voz Limpa (Áudio)",
      targetMode: "clip",
      adjustment: { durationMode: "clip", durationValue: 15, durationUnit: "frames", align: "clip_start", scope: "per_clip", fallbackToClip: false },
      steps: [
        { type: "applyEffect", mediaType: "audio", matchName: "DeNoise", displayName: "DeNoise", name: "DeNoise", enabled: true },
        { type: "applyEffect", mediaType: "audio", matchName: "Parametric Equalizer", displayName: "Parametric Equalizer", name: "Parametric Equalizer", enabled: true },
        { type: "applyEffect", mediaType: "audio", matchName: "Multiband Compressor", displayName: "Multiband Compressor", name: "Multiband Compressor", enabled: true }
      ]
    },
    blank: {
      name: "",
      targetMode: "clip",
      adjustment: { durationMode: "clip", durationValue: 15, durationUnit: "frames", align: "clip_start", scope: "per_clip", fallbackToClip: false },
      steps: []
    }
  };

  function defaultAdjState() {
    return {
      durationMode: "clip",
      durationValue: 15,
      durationUnit: "frames",
      durationTimecode: "00:00:01:05",
      align: "clip_start",
      scope: "per_clip",
      fallbackToClip: false
    };
  }

  function showMacroFeedback(msg, kind) {
    var bar = document.getElementById("mc-feedback");
    if (!bar) return;
    bar.textContent = msg;
    bar.className = "mc-feedback is-open" + (kind === "err" ? " is-err" : (kind === "warn" ? " is-warn" : ""));
  }

  function hideMacroFeedback() {
    var bar = document.getElementById("mc-feedback");
    if (bar) bar.className = "mc-feedback";
  }

  function updateMacroTemplateStatus() {
    var el = document.getElementById("mc-tpl-status");
    if (!el) return;
    var tpl = (state.config && state.config.templatesPrproj) ? String(state.config.templatesPrproj).trim() : "";
    if (!tpl) {
      el.textContent = "Modelo .prproj: não definido";
      return;
    }
    var parts = tpl.split(/[\\/]/);
    el.textContent = "Modelo .prproj: " + (parts[parts.length - 1] || tpl);
  }

  function pad2Time(n) {
    var v = Math.floor(Math.max(0, Number(n) || 0));
    return v < 10 ? ("0" + v) : String(v);
  }

  function formatSecondsToHms(totalSec) {
    var s = Math.round(Number(totalSec));
    if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
    var hh = Math.floor(s / 3600);
    var mm = Math.floor((s % 3600) / 60);
    var ss = s % 60;
    return pad2Time(hh) + ":" + pad2Time(mm) + ":" + pad2Time(ss);
  }

  function formatSecondsToTimecode(totalSec) {
    return formatSecondsToHms(totalSec) + ":00";
  }

  function formatSecondsHuman(totalSec) {
    var s = Math.round(Number(totalSec));
    if (isNaN(s) || !isFinite(s) || s <= 0) return "0 s";
    var hh = Math.floor(s / 3600);
    var mm = Math.floor((s % 3600) / 60);
    var ss = s % 60;
    var parts = [];
    if (hh > 0) parts.push(hh + " h");
    if (mm > 0) parts.push(mm + " min");
    if (ss > 0 || !parts.length) parts.push(pad2Time(ss) + " s");
    return parts.join(" ");
  }

  function formatTimecodeHuman(tcStr) {
    var m = String(tcStr || "").trim().match(/^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/);
    if (!m) return formatSecondsHuman(0);
    var hh = Number(m[1]);
    var mm = Number(m[2]);
    var ss = Number(m[3]);
    var ff = Number(m[4]);
    var parts = [];
    if (hh > 0) parts.push(hh + " h");
    if (mm > 0) parts.push(mm + " min");
    if (ss > 0) parts.push(ss + " s");
    if (ff > 0) parts.push(pad2Time(ff) + " f");
    return parts.length ? parts.join(" ") : "0 s";
  }

  function parseHmsToSeconds(raw) {
    var str = String(raw === undefined || raw === null ? "" : raw).trim();
    if (!str) return { ok: false, error: "Informe o tempo no formato 00:00:00:00 (h:m:s:f)." };
    var hh = 0;
    var mm = 0;
    var ss = 0;
    var ff = 0;
    if (/^\d+$/.test(str)) {
      var secsOnly = Number(str);
      hh = Math.floor(secsOnly / 3600);
      mm = Math.floor((secsOnly % 3600) / 60);
      ss = Math.floor(secsOnly % 60);
    } else if (/^\d{1,2}:\d{1,2}$/.test(str)) {
      var p2 = str.split(":");
      mm = Number(p2[0]);
      ss = Number(p2[1]);
      if (ss >= 60) return { ok: false, error: "Segundos devem ser entre 00 e 59 (ex: 00:00:01:05)." };
    } else if (/^\d{1,2}:\d{1,2}:\d{1,2}$/.test(str)) {
      var p3 = str.split(":");
      hh = Number(p3[0]);
      mm = Number(p3[1]);
      ss = Number(p3[2]);
      if (mm >= 60 || ss >= 60) return { ok: false, error: "Minutos e segundos devem ser entre 00 e 59 (ex: 00:01:05:00)." };
    } else if (/^\d{1,2}:\d{1,2}:\d{1,2}:\d{1,2}$/.test(str)) {
      var p4 = str.split(":");
      hh = Number(p4[0]);
      mm = Number(p4[1]);
      ss = Number(p4[2]);
      ff = Number(p4[3]);
      if (mm >= 60 || ss >= 60 || ff >= 100) {
        return { ok: false, error: "Use HH:MM:SS:FF valido (ex: 00:00:01:05)." };
      }
    } else {
      return { ok: false, error: "Formato inválido. Use 00:00:00:00 (horas:minutos:segundos:frames)." };
    }
    if (hh > 6 || (hh === 6 && (mm > 0 || ss > 0 || ff > 0))) {
      return { ok: false, error: "Duração máxima permitida: 06:00:00:00 (6 horas)." };
    }
    if (hh === 0 && mm === 0 && ss === 0 && ff === 0) {
      return { ok: false, error: "A duração deve ser maior que 00:00:00:00." };
    }
    var totalWhole = hh * 3600 + mm * 60 + ss;
    var formatted = pad2Time(hh) + ":" + pad2Time(mm) + ":" + pad2Time(ss) + ":" + pad2Time(ff);
    return {
      ok: true,
      seconds: Math.max(1, totalWhole),
      frames: ff,
      timecode: formatted,
      formatted: formatted
    };
  }

  function renderMacroQuickChips() {
    var row = document.getElementById("mc-adj-quick-row");
    if (!row) return;
    var unit = state.macroDraft.adjustment.durationUnit;
    var isTime = (unit === "timecode" || unit === "seconds");
    var presets = isTime
      ? [
        { label: "15f", tc: "00:00:00:15", val: 1 },
        { label: "1s", tc: "00:00:01:00", val: 1 },
        { label: "1s 05f", tc: "00:00:01:05", val: 1 },
        { label: "2s", tc: "00:00:02:00", val: 2 },
        { label: "5s", tc: "00:00:05:00", val: 5 },
        { label: "1m", tc: "00:01:00:00", val: 60 }
      ]
      : [
        { label: "8f", val: 8 },
        { label: "15f", val: 15 },
        { label: "30f", val: 30 },
        { label: "60f", val: 60 }
      ];
    row.innerHTML = "";
    presets.forEach(function (item) {
      var b = document.createElement("button");
      b.type = "button";
      var active = isTime
        ? (state.macroDraft.adjustment.durationTimecode === item.tc)
        : (Number(state.macroDraft.adjustment.durationValue) === item.val);
      b.className = "mc-chip" + (active ? " is-active" : "");
      b.textContent = item.label;
      b.title = isTime ? item.tc : (item.val + " frames");
      b.addEventListener("click", function () {
        state.macroDraft.adjustment.durationMode = "fixed";
        state.macroDraft.adjustment.durationValue = item.val;
        if (isTime) {
          state.macroDraft.adjustment.durationUnit = "timecode";
          state.macroDraft.adjustment.durationTimecode = item.tc;
        }
        updateMacroTargetUI();
      });
      row.appendChild(b);
    });
  }

  function updateMacroDurationHint() {
    var hintEl = document.getElementById("mc-adj-dur-hint");
    if (!hintEl) return;
    var adj = state.macroDraft.adjustment;
    if (adj.durationUnit === "timecode" || adj.durationUnit === "seconds") {
      var tc = adj.durationTimecode || formatSecondsToTimecode(adj.durationValue);
      hintEl.textContent = "Formato 00:00:00:00 (h:m:s:frames) • atual: " + formatTimecodeHuman(tc);
    } else {
      hintEl.textContent = "Frames inteiros (ex: " + Math.round(Number(adj.durationValue) || 15) + " frames)";
    }
  }

  function updateMacroTargetUI() {
    var d = state.macroDraft;
    Array.prototype.forEach.call(document.querySelectorAll("[data-mctarget]"), function (btn) {
      btn.classList.toggle("is-selected", btn.getAttribute("data-mctarget") === d.targetMode);
    });
    var adjBox = document.getElementById("mc-adj-box");
    if (adjBox) adjBox.classList.toggle("is-open", d.targetMode === "adjustment");

    Array.prototype.forEach.call(document.querySelectorAll("[data-adj-dur]"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-adj-dur") === d.adjustment.durationMode);
    });
    var fixedRow = document.getElementById("mc-adj-fixed-row");
    if (fixedRow) fixedRow.style.display = d.adjustment.durationMode === "fixed" ? "flex" : "none";

    var isTime = (d.adjustment.durationUnit === "timecode" || d.adjustment.durationUnit === "seconds");
    if (isTime && !d.adjustment.durationTimecode) {
      d.adjustment.durationTimecode = formatSecondsToTimecode(d.adjustment.durationValue);
    }
    var durValEl = document.getElementById("mc-adj-dur-val");
    if (durValEl) {
      durValEl.style.display = isTime ? "none" : "block";
      if (!isTime) durValEl.value = String(Math.round(Number(d.adjustment.durationValue) || 15));
    }
    var durHmsEl = document.getElementById("mc-adj-dur-hms");
    if (durHmsEl) {
      durHmsEl.style.display = isTime ? "block" : "none";
      if (isTime) durHmsEl.value = d.adjustment.durationTimecode || formatSecondsToTimecode(d.adjustment.durationValue);
    }
    var durUnitEl = document.getElementById("mc-adj-dur-unit");
    if (durUnitEl) durUnitEl.value = isTime ? "timecode" : "frames";
    updateMacroDurationHint();
    renderMacroQuickChips();

    Array.prototype.forEach.call(document.querySelectorAll("[data-adj-align]"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-adj-align") === d.adjustment.align);
    });
    var isPlayhead = d.adjustment.align === "playhead";
    var scopeWrap = document.getElementById("mc-adj-scope-wrap");
    if (scopeWrap) scopeWrap.style.display = isPlayhead ? "none" : "flex";
    var phNote = document.getElementById("mc-adj-playhead-note");
    if (phNote) phNote.style.display = isPlayhead ? "block" : "none";

    Array.prototype.forEach.call(document.querySelectorAll("[data-adj-scope]"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-adj-scope") === d.adjustment.scope);
    });
    var fbEl = document.getElementById("mc-adj-fallback");
    if (fbEl) fbEl.checked = Boolean(d.adjustment.fallbackToClip);

    var editBar = document.getElementById("mc-editing-bar");
    if (editBar) editBar.classList.toggle("is-open", Boolean(d.editingId));

    updateMacroTemplateStatus();
    updateMacroSummary();
  }

  function getMacroStepTargetLabel(st) {
    var isAdj = state.macroDraft.targetMode === "adjustment";
    if (st.type === "applyEffect" || st.type === "applyPreset") {
      if (st.mediaType === "audio") return "Alvo: Clipe de Áudio";
      return isAdj ? "Alvo: Camada de Ajuste" : "Alvo: Clipe de Vídeo";
    }
    if (st.type === "applyTransition") {
      if (st.mediaType === "audio") return "Alvo: Corte do Áudio";
      return isAdj ? "Alvo: Corte da Camada de Ajuste" : "Alvo: Corte do Vídeo";
    }
    if (st.type === "setMotion") {
      var ctrlName = st.property === "Opacity" ? "Opacity" : "Motion";
      return isAdj ? ("Alvo: Camada de Ajuste > " + ctrlName) : ("Alvo: Effect Controls > " + ctrlName);
    }
    if (st.type === "setColorLabel") {
      return isAdj ? "Alvo: Cor da Camada de Ajuste" : "Alvo: Cor do clipe na Timeline";
    }
    return "Alvo: Marcador na Timeline";
  }

  function describeMacroStepShort(st) {
    if (st.type === "applyEffect") return "aplica o efeito " + (st.displayName || st.name || st.matchName);
    if (st.type === "applyPreset") return "aplica o preset " + (st.name || st.targetId);
    if (st.type === "applyTransition") {
      var pos = st.position === "end" ? "no fim" : (st.position === "both" ? "no início e no fim" : "no início");
      return "adiciona transição " + st.name + " (" + st.durationFrames + " frames) " + pos;
    }
    if (st.type === "setMotion") {
      var pLabel = st.property === "Opacity" ? "a Opacidade" : (st.property === "Rotation" ? "a Rotação" : "a Escala");
      var unit = st.property === "Rotation" ? " graus" : "%";
      return "ajusta " + pLabel + " para " + st.value + unit;
    }
    if (st.type === "setColorLabel") {
      var lc = getLabelColor(st.colorIndex);
      return "muda a cor para " + lc.name;
    }
    return "cria o marcador \"" + (st.name || "Augustinus") + "\"";
  }

  function updateMacroSummary() {
    var el = document.getElementById("mc-live-summary");
    if (!el) return;
    var d = state.macroDraft;
    var active = d.steps.filter(function (s) { return s.enabled !== false && s.type !== "adjustmentLayer"; });
    if (!active.length && d.targetMode !== "adjustment") {
      el.textContent = "Nenhuma etapa ativa ainda. Clique em uma das ações acima para montar o fluxo.";
      return;
    }
    var targetPhrase = "Direto no(s) clipe(s) selecionado(s) na timeline";
    if (d.targetMode === "adjustment") {
      var durTxt = "mesma duração do clipe";
      if (d.adjustment.durationMode === "fixed") {
        if (d.adjustment.durationUnit === "timecode" || d.adjustment.durationUnit === "seconds") {
          var tcShow = d.adjustment.durationTimecode || formatSecondsToTimecode(d.adjustment.durationValue);
          durTxt = tcShow + " (" + formatTimecodeHuman(tcShow) + ")";
        } else {
          durTxt = Math.round(Number(d.adjustment.durationValue) || 15) + " frames";
        }
      }
      var alignMap = {
        clip_start: "no início do clipe",
        cut_center: "centralizada no corte",
        clip_end: "no final do clipe",
        playhead: "na agulha (Playhead)"
      };
      targetPhrase = "Cria/reaproveita Camada de Ajuste (" + durTxt + ", " + (alignMap[d.adjustment.align] || "no início") + ")";
      if (d.adjustment.align !== "playhead" && d.adjustment.scope === "span_selection") {
        targetPhrase += " cobrindo todos os clipes";
      }
      if (d.adjustment.fallbackToClip) targetPhrase += " [fallback: clipe]";
    }
    if (!active.length) {
      el.textContent = targetPhrase + ".";
      return;
    }
    var parts = active.map(function (st, i) { return (i + 1) + ") " + describeMacroStepShort(st); });
    el.textContent = targetPhrase + ": " + parts.join("; ") + ".";
  }

  function openMacroPicker(kind) {
    state.macroDraft.pickerKind = kind;
    var drawer = document.getElementById("mc-picker-drawer");
    var title = document.getElementById("mc-picker-title");
    var search = document.getElementById("mc-picker-search");
    if (!drawer || !title || !search) return;
    title.textContent = kind === "effect" ? "Escolher efeito do painel Effects" :
      (kind === "preset" ? "Escolher um dos seus presets" : "Escolher transição");
    search.value = "";
    drawer.classList.add("is-open");
    Array.prototype.forEach.call(document.querySelectorAll("[data-mcadd]"), function (b) {
      b.classList.toggle("is-open", b.getAttribute("data-mcadd") === kind);
    });
    renderMacroPickerItems();
    setTimeout(function () { if (search.focus) search.focus(); }, 20);
  }

  function closeMacroPicker() {
    state.macroDraft.pickerKind = null;
    var drawer = document.getElementById("mc-picker-drawer");
    if (drawer) drawer.classList.remove("is-open");
    Array.prototype.forEach.call(document.querySelectorAll("[data-mcadd]"), function (b) {
      b.classList.remove("is-open");
    });
  }

  function getMacroPickerPool(kind) {
    var pool = [];
    for (var i = 0; i < state.catalogItems.length; i++) {
      var it = state.catalogItems[i];
      if (kind === "effect" && it.type === "FX") pool.push(it);
      else if (kind === "preset" && (it.type === "PREMIERE_PRESET" || it.type === "PRESET")) pool.push(it);
      else if (kind === "transition" && it.type === "TRANS") pool.push(it);
    }
    return pool;
  }

  function renderMacroPickerItems() {
    var box = document.getElementById("mc-picker-list");
    var searchEl = document.getElementById("mc-picker-search");
    if (!box || !searchEl) return;
    var kind = state.macroDraft.pickerKind;
    var q = searchEl.value.trim();
    var pool = getMacroPickerPool(kind);
    var list = pool;
    if (q && window.TTMSearch) {
      list = window.TTMSearch.searchCatalog(q, pool, { maxResults: 50 }).flat;
    } else {
      list = pool.slice(0, 50);
    }
    box.innerHTML = "";
    if (!list.length) {
      var empty = document.createElement("div");
      empty.style.padding = "9px";
      empty.className = "ttm-muted";
      empty.style.fontSize = "11px";
      empty.textContent = "Nenhum item encontrado para essa busca.";
      box.appendChild(empty);
      return;
    }
    list.forEach(function (it) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "p-picker-item";
      var nm = document.createElement("span");
      nm.textContent = it.name;
      nm.style.overflow = "hidden";
      nm.style.textOverflow = "ellipsis";
      nm.style.whiteSpace = "nowrap";
      var tag = document.createElement("span");
      tag.className = "mc-tag";
      tag.textContent = it.detail || (it.mediaType === "audio" ? "Áudio" : "Vídeo");
      btn.appendChild(nm);
      btn.appendChild(tag);
      btn.addEventListener("click", function () {
        if (kind === "effect") {
          state.macroDraft.steps.push({
            type: "applyEffect",
            mediaType: it.mediaType || "video",
            matchName: it.targetId || it.name,
            displayName: it.name,
            name: it.name,
            enabled: true
          });
        } else if (kind === "preset") {
          state.macroDraft.steps.push({
            type: "applyPreset",
            presetSource: it.type === "PRESET" ? "custom" : "premiere",
            targetId: it.targetId || it.name,
            name: it.name,
            mediaType: it.mediaType || "video",
            enabled: true
          });
        } else if (kind === "transition") {
          state.macroDraft.steps.push({
            type: "applyTransition",
            mediaType: it.mediaType || "video",
            name: it.name,
            position: "start",
            durationFrames: 8,
            enabled: true
          });
        }
        closeMacroPicker();
        renderMacroSteps();
        showMacroFeedback("Etapa adicionada: " + it.name + ".");
      });
      box.appendChild(btn);
    });
  }

  function renderMacroSteps() {
    var listEl = document.getElementById("mc-steps-list");
    var countEl = document.getElementById("mc-step-count");
    if (!listEl) return;
    var steps = state.macroDraft.steps;
    if (countEl) countEl.textContent = String(steps.length);
    listEl.innerHTML = "";

    if (!steps.length) {
      var empty = document.createElement("div");
      empty.style.padding = "12px";
      empty.style.textAlign = "center";
      empty.style.fontSize = "11px";
      empty.style.border = "1px dashed var(--ttm-border)";
      empty.style.borderRadius = "3px";
      empty.className = "ttm-muted";
      empty.textContent = "Nenhuma etapa adicionada ainda. Clique em uma ação no passo 2 ou escolha um modelo pronto acima.";
      listEl.appendChild(empty);
      updateMacroSummary();
      return;
    }

    steps.forEach(function (st, idx) {
      if (idx > 0) {
        var conn = document.createElement("div");
        conn.className = "mc-connector";
        conn.innerHTML = MC_ICONS.arrowDown;
        listEl.appendChild(conn);
      }

      var card = document.createElement("div");
      card.className = "mc-step" + (st.enabled === false ? " is-paused" : "");

      var top = document.createElement("div");
      top.className = "mc-step-top";

      var left = document.createElement("div");
      left.className = "mc-step-left";

      var num = document.createElement("span");
      num.className = "mc-step-num";
      num.textContent = String(idx + 1);

      var title = document.createElement("span");
      title.className = "mc-step-title";
      if (st.type === "applyEffect") title.textContent = "Efeito: " + (st.displayName || st.name || st.matchName);
      else if (st.type === "applyPreset") title.textContent = "Meu Preset: " + (st.name || st.targetId);
      else if (st.type === "applyTransition") title.textContent = "Transição: " + st.name;
      else if (st.type === "setMotion") {
        var propTitle = st.property === "Opacity" ? "Opacidade: " : (st.property === "Rotation" ? "Rotação: " : "Escala: ");
        title.textContent = propTitle + st.value + (st.property === "Rotation" ? " deg" : "%");
      } else if (st.type === "setColorLabel") {
        var lc = getLabelColor(st.colorIndex);
        title.textContent = "Cor na Timeline: " + lc.name;
      } else {
        title.textContent = "Marcador: " + (st.name || "Augustinus");
      }

      var tag = document.createElement("span");
      tag.className = "mc-tag";
      tag.textContent = getMacroStepTargetLabel(st);

      left.appendChild(num);
      left.appendChild(title);
      left.appendChild(tag);

      var ctrl = document.createElement("div");
      ctrl.className = "mc-step-ctrl";

      var toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "mc-chip" + (st.enabled !== false ? " is-active" : "");
      toggleBtn.textContent = st.enabled !== false ? "Ativa" : "Pausada";
      toggleBtn.addEventListener("click", function () {
        st.enabled = st.enabled === false;
        renderMacroSteps();
      });

      var upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "mc-btn mc-btn-sm";
      upBtn.title = "Mover para cima";
      upBtn.innerHTML = MC_ICONS.up;
      upBtn.disabled = idx === 0;
      upBtn.addEventListener("click", function () {
        if (idx === 0) return;
        var tmp = steps[idx - 1];
        steps[idx - 1] = steps[idx];
        steps[idx] = tmp;
        renderMacroSteps();
      });

      var downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.className = "mc-btn mc-btn-sm";
      downBtn.title = "Mover para baixo";
      downBtn.innerHTML = MC_ICONS.down;
      downBtn.disabled = idx === steps.length - 1;
      downBtn.addEventListener("click", function () {
        if (idx >= steps.length - 1) return;
        var tmp = steps[idx + 1];
        steps[idx + 1] = steps[idx];
        steps[idx] = tmp;
        renderMacroSteps();
      });

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "mc-btn mc-btn-sm";
      delBtn.title = "Remover etapa";
      delBtn.innerHTML = MC_ICONS.close;
      delBtn.addEventListener("click", function () {
        steps.splice(idx, 1);
        renderMacroSteps();
      });

      ctrl.appendChild(toggleBtn);
      ctrl.appendChild(upBtn);
      ctrl.appendChild(downBtn);
      ctrl.appendChild(delBtn);

      top.appendChild(left);
      top.appendChild(ctrl);
      card.appendChild(top);

      // Step-specific inline controls
      if (st.type === "applyTransition") {
        var trBody = document.createElement("div");
        trBody.className = "mc-step-body";
        var posSel = document.createElement("select");
        posSel.className = "ttm-select";
        posSel.style.width = "120px";
        posSel.style.borderRadius = "3px";
        [["start", "Início"], ["end", "Final"], ["both", "Início e fim"]].forEach(function (pair) {
          var opt = document.createElement("option");
          opt.value = pair[0];
          opt.textContent = pair[1];
          posSel.appendChild(opt);
        });
        posSel.value = st.position || "start";
        posSel.addEventListener("change", function () {
          st.position = posSel.value;
          updateMacroSummary();
        });
        var frInp = document.createElement("input");
        frInp.type = "number";
        frInp.min = "1";
        frInp.max = "3600";
        frInp.className = "ttm-input";
        frInp.style.width = "64px";
        frInp.style.borderRadius = "3px";
        frInp.value = String(st.durationFrames || 8);
        frInp.addEventListener("input", function () {
          var n = Math.round(Number(frInp.value));
          if (!isNaN(n) && n >= 1 && n <= 3600) {
            st.durationFrames = n;
            updateMacroSummary();
          }
        });
        var frLbl = document.createElement("span");
        frLbl.className = "ttm-muted";
        frLbl.style.fontSize = "10.5px";
        frLbl.textContent = "frames";
        trBody.appendChild(posSel);
        trBody.appendChild(frInp);
        trBody.appendChild(frLbl);
        card.appendChild(trBody);
      } else if (st.type === "setMotion") {
        var mBody = document.createElement("div");
        mBody.className = "mc-step-body";
        var propSel = document.createElement("select");
        propSel.className = "ttm-select";
        propSel.style.width = "112px";
        propSel.style.borderRadius = "3px";
        [["Scale", "Escala (%)"], ["Opacity", "Opacidade (%)"], ["Rotation", "Rotação (graus)"]].forEach(function (pair) {
          var opt = document.createElement("option");
          opt.value = pair[0];
          opt.textContent = pair[1];
          propSel.appendChild(opt);
        });
        propSel.value = st.property || "Scale";
        var valInp = document.createElement("input");
        valInp.type = "number";
        valInp.className = "ttm-input";
        valInp.style.width = "70px";
        valInp.style.borderRadius = "3px";
        valInp.value = String(st.value);
        propSel.addEventListener("change", function () {
          st.property = propSel.value;
          st.value = propSel.value === "Opacity" ? 80 : (propSel.value === "Rotation" ? 0 : 115);
          renderMacroSteps();
        });
        valInp.addEventListener("input", function () {
          var n = Number(valInp.value);
          if (!isNaN(n) && isFinite(n)) {
            st.value = n;
            title.textContent = (st.property === "Opacity" ? "Opacidade: " : (st.property === "Rotation" ? "Rotação: " : "Escala: ")) + n + (st.property === "Rotation" ? " deg" : "%");
            updateMacroSummary();
          }
        });
        mBody.appendChild(propSel);
        mBody.appendChild(valInp);
        var quickVals = st.property === "Opacity" ? [25, 50, 80, 100] : (st.property === "Rotation" ? [-90, 0, 5, 90] : [100, 110, 115, 130]);
        quickVals.forEach(function (qv) {
          var qc = document.createElement("button");
          qc.type = "button";
          qc.className = "mc-chip" + (Number(st.value) === qv ? " is-active" : "");
          qc.textContent = qv + (st.property === "Rotation" ? "d" : "%");
          qc.addEventListener("click", function () {
            st.value = qv;
            renderMacroSteps();
          });
          mBody.appendChild(qc);
        });
        card.appendChild(mBody);
      } else if (st.type === "setColorLabel") {
        var cBody = document.createElement("div");
        cBody.className = "mc-step-body";
        var swGrid = document.createElement("div");
        swGrid.className = "mc-swatch-grid";
        var labelList = (Array.isArray(state.labelColors) && state.labelColors.length === 16)
          ? state.labelColors
          : DEFAULT_MC_LABEL_COLORS;
        labelList.forEach(function (lcObj) {
          var sw = document.createElement("button");
          sw.type = "button";
          sw.className = "mc-swatch" + (st.colorIndex === lcObj.idx ? " is-active" : "");
          sw.title = "#" + lcObj.idx + " — " + lcObj.name;
          sw.setAttribute("data-label-idx", String(lcObj.idx));
          sw.style.backgroundColor = lcObj.hex;
          sw.addEventListener("click", function () {
            st.colorIndex = lcObj.idx;
            renderMacroSteps();
          });
          swGrid.appendChild(sw);
        });
        cBody.appendChild(swGrid);

        var activeLc = getLabelColor(st.colorIndex);
        var metaRow = document.createElement("div");
        metaRow.className = "mc-label-meta";
        var selInfo = document.createElement("span");
        selInfo.className = "mc-label-selected";
        var dot = document.createElement("span");
        dot.className = "mc-label-dot";
        dot.style.backgroundColor = activeLc.hex;
        var selTxt = document.createElement("span");
        selTxt.textContent = activeLc.name + " (Label #" + activeLc.idx + ")";
        selInfo.appendChild(dot);
        selInfo.appendChild(selTxt);

        var syncWrap = document.createElement("span");
        syncWrap.style.display = "inline-flex";
        syncWrap.style.alignItems = "center";
        syncWrap.style.gap = "6px";
        var srcBadge = document.createElement("span");
        srcBadge.className = "mc-tag";
        srcBadge.textContent = state.labelSource === "premiere_live"
          ? "Premiere ao vivo"
          : (state.labelSource === "prefs_file" ? "Preferências" : "Padrão");
        var refreshBtn = document.createElement("button");
        refreshBtn.type = "button";
        refreshBtn.className = "mc-btn mc-btn-sm";
        refreshBtn.textContent = "Atualizar cores";
        refreshBtn.addEventListener("click", function () {
          refreshPremiereLabels(true);
        });
        syncWrap.appendChild(srcBadge);
        syncWrap.appendChild(refreshBtn);

        metaRow.appendChild(selInfo);
        metaRow.appendChild(syncWrap);
        cBody.appendChild(metaRow);

        if (state.macroDraft.targetMode === "adjustment") {
          var adjColorNote = document.createElement("div");
          adjColorNote.className = "mc-adj-note";
          adjColorNote.style.width = "100%";
          adjColorNote.textContent = "No Premiere Pro, a cor de Label e aplicada ao item da Camada de Ajuste no projeto.";
          cBody.appendChild(adjColorNote);
        }
        card.appendChild(cBody);
      } else if (st.type === "addMarker") {
        var mkBody = document.createElement("div");
        mkBody.className = "mc-step-body";
        var mkName = document.createElement("input");
        mkName.type = "text";
        mkName.className = "ttm-input";
        mkName.style.flex = "1";
        mkName.style.minWidth = "110px";
        mkName.style.borderRadius = "3px";
        mkName.placeholder = "Nome do marcador";
        mkName.value = st.name || "";
        mkName.addEventListener("input", function () {
          st.name = mkName.value;
          title.textContent = "Marcador: " + (st.name || "Augustinus");
          updateMacroSummary();
        });
        var mkCom = document.createElement("input");
        mkCom.type = "text";
        mkCom.className = "ttm-input";
        mkCom.style.flex = "1";
        mkCom.style.minWidth = "110px";
        mkCom.style.borderRadius = "3px";
        mkCom.placeholder = "Comentario (opcional)";
        mkCom.value = st.comments || "";
        mkCom.addEventListener("input", function () {
          st.comments = mkCom.value;
        });
        mkBody.appendChild(mkName);
        mkBody.appendChild(mkCom);
        card.appendChild(mkBody);
      }

      listEl.appendChild(card);
    });

    updateMacroSummary();
  }

  function buildMacroPayloadFromDraft(idOverride) {
    var nameEl = document.getElementById("mc-name");
    var name = nameEl ? nameEl.value.trim() : "";
    if (!name) return { ok: false, error: "Informe um nome para a macro." };
    var d = state.macroDraft;
    var durVal = Number(d.adjustment.durationValue);
    var durUnit = (d.adjustment.durationUnit === "timecode" || d.adjustment.durationUnit === "seconds") ? "timecode" : "frames";
    var durTc = d.adjustment.durationTimecode || "";
    if (d.targetMode === "adjustment" && d.adjustment.durationMode === "fixed") {
      if (durUnit === "timecode") {
        var hmsEl = document.getElementById("mc-adj-dur-hms");
        var hmsParsed = parseHmsToSeconds(hmsEl ? hmsEl.value : (durTc || formatSecondsToTimecode(durVal)));
        if (!hmsParsed.ok) return { ok: false, error: hmsParsed.error };
        durVal = hmsParsed.seconds;
        durTc = hmsParsed.timecode;
        d.adjustment.durationValue = durVal;
        d.adjustment.durationTimecode = durTc;
        if (hmsEl) hmsEl.value = hmsParsed.formatted;
      } else {
        var frEl = document.getElementById("mc-adj-dur-val");
        var frRaw = frEl ? Number(frEl.value) : durVal;
        if (isNaN(frRaw) || !isFinite(frRaw) || Math.floor(frRaw) !== frRaw || frRaw < 1 || frRaw > 36000) {
          return { ok: false, error: "Frames devem ser número inteiro entre 1 e 36000." };
        }
        durVal = frRaw;
        durTc = "";
        d.adjustment.durationValue = durVal;
        d.adjustment.durationTimecode = "";
      }
    } else if (isNaN(durVal) || !isFinite(durVal) || durVal <= 0 || durVal > (durUnit === "timecode" ? 21600 : 36000)) {
      durVal = durUnit === "timecode" ? 1 : 15;
    }
    var steps = d.steps.filter(function (s) { return s.type !== "adjustmentLayer"; });
    if (!steps.length && d.targetMode !== "adjustment") {
      return { ok: false, error: "Adicione pelo menos uma etapa (ou escolha Camada de Ajuste)." };
    }
    return {
      ok: true,
      macro: {
        id: idOverride || d.editingId || ("macro-" + Date.now()),
        name: name,
        description: "",
        targetMode: d.targetMode,
        adjustment: {
          durationMode: d.adjustment.durationMode,
          durationValue: durVal,
          durationUnit: durUnit,
          durationTimecode: durUnit === "timecode" ? (durTc || formatSecondsToTimecode(durVal)) : "",
          align: d.adjustment.align,
          scope: d.adjustment.scope,
          fallbackToClip: Boolean(d.adjustment.fallbackToClip)
        },
        steps: JSON.parse(JSON.stringify(steps))
      }
    };
  }

  function loadMacroIntoDraft(m) {
    var nameEl = document.getElementById("mc-name");
    if (nameEl) nameEl.value = m.name || "";
    var rawSteps = Array.isArray(m.steps) ? JSON.parse(JSON.stringify(m.steps)) : [];
    var hasLegacyAdj = rawSteps.some(function (s) { return s.type === "adjustmentLayer" && s.enabled !== false; });
    state.macroDraft.editingId = m.id || null;
    state.macroDraft.targetMode = m.targetMode || (hasLegacyAdj ? "adjustment" : "clip");
    var nextAdj = Object.assign(defaultAdjState(), m.adjustment || {});
    if (nextAdj.durationUnit === "seconds") {
      nextAdj.durationUnit = "timecode";
      nextAdj.durationTimecode = formatSecondsToTimecode(nextAdj.durationValue);
    }
    state.macroDraft.adjustment = nextAdj;
    state.macroDraft.steps = rawSteps.filter(function (s) { return s.type !== "adjustmentLayer"; });
    closeMacroPicker();
    updateMacroTargetUI();
    renderMacroSteps();
    showMacroFeedback("Macro carregada para edicao: " + m.name);
  }

  function renderMacros() {
    var list = document.getElementById("mc-list");
    if (!list) return;
    var countEl = document.getElementById("mc-saved-count");
    if (countEl) countEl.textContent = String(state.macros.length);
    list.innerHTML = "";
    if (!state.macros.length) {
      var empty = document.createElement("div");
      empty.className = "ttm-muted";
      empty.style.fontSize = "11px";
      empty.textContent = "Nenhuma macro salva ainda.";
      list.appendChild(empty);
      return;
    }
    state.macros.forEach(function (m, i) {
      var card = document.createElement("div");
      card.className = "mc-saved-card";

      var top = document.createElement("div");
      top.className = "p-row";
      var info = document.createElement("div");
      info.style.display = "flex";
      info.style.flexDirection = "column";
      info.style.gap = "2px";
      var nm = document.createElement("strong");
      nm.style.fontSize = "12px";
      nm.textContent = m.name;
      var meta = document.createElement("span");
      meta.className = "ttm-muted";
      meta.style.fontSize = "10px";
      var stCount = Array.isArray(m.steps) ? m.steps.filter(function (s) { return s.type !== "adjustmentLayer"; }).length : 0;
      var isLayerTpl = m.targetMode === "layer_template" && m.layerTemplate;
      var tLabel = isLayerTpl
        ? (m.layerTemplate.kind === "mogrt" ? "MOGRT (editável)" : (m.layerTemplate.insertAs === "layers" ? "Camadas gravadas" : "Camada Exata (Nest)"))
        : ((m.targetMode === "adjustment" || (Array.isArray(m.steps) && m.steps.some(function (s) { return s.type === "adjustmentLayer" && s.enabled !== false; })))
          ? "Camada de Ajuste"
          : "Direto no clipe");
      meta.textContent = isLayerTpl
        ? (tLabel + (m.layerTemplate.layerCount > 1 ? (" • " + m.layerTemplate.layerCount + " camadas") : "") + (m.layerTemplate.audioCount > 0 ? (" • " + m.layerTemplate.audioCount + " áudio(s)") : "") + (m.layerTemplate.durationSec ? (" • " + Number(m.layerTemplate.durationSec).toFixed(1) + "s") : ""))
        : (tLabel + " • " + stCount + " etapa(s)");
      info.appendChild(nm);
      info.appendChild(meta);
      top.appendChild(info);

      var actions = document.createElement("div");
      actions.className = "mc-saved-actions";

      var runBtn = document.createElement("button");
      runBtn.type = "button";
      runBtn.className = "mc-btn mc-btn-sm mc-btn-primary";
      runBtn.textContent = "Aplicar";
      runBtn.addEventListener("click", function () {
        apiCall("POST", "/api/apply", { type: "MACRO", targetId: m.id, name: m.name }).then(function (r) {
          if (r && r.ok) {
            var wCount = (r.data && Array.isArray(r.data.warnings)) ? r.data.warnings.length : 0;
            showMacroFeedback(
              wCount > 0 ? ("Macro aplicada com aviso: " + r.data.warnings[0]) : ("Macro '" + m.name + "' aplicada."),
              wCount > 0 ? "warn" : "ok"
            );
            logLine("Macro aplicada: " + m.name + (wCount > 0 ? (" (" + wCount + " aviso)") : ""));
          } else {
            showMacroFeedback("Erro ao aplicar: " + ((r && r.error) || "falha"), "err");
            logLine("Erro ao aplicar macro: " + ((r && r.error) || "falha"));
          }
        });
      });

      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "mc-btn mc-btn-sm";
      editBtn.textContent = "Editar";
      editBtn.addEventListener("click", function () { loadMacroIntoDraft(m); });
      if (isLayerTpl) editBtn.style.display = "none";

      var slotBtn = document.createElement("button");
      slotBtn.type = "button";
      slotBtn.className = "mc-btn mc-btn-sm";
      slotBtn.textContent = state.slotPickerMacroId === m.id ? "Fechar Slot" : "Enviar p/ Slot";
      slotBtn.addEventListener("click", function () {
        if (state.slotPickerMacroId === m.id) {
          state.slotPickerMacroId = null;
        } else {
          state.slotPickerMacroId = m.id;
          state.slotPickerBank = state.activeBank || 0;
          state.slotPickerCode = (window.TTMSearch && window.TTMSearch.suggestSlotCode)
            ? window.TTMSearch.suggestSlotCode(m.name)
            : (m.name.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4) || "MAC");
        }
        renderMacros();
      });

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "mc-btn mc-btn-sm";
      delBtn.textContent = "Remover";
      delBtn.addEventListener("click", function () {
        delBtn.disabled = true;
        var nextItems = state.macros.filter(function (item) { return item && item.id !== m.id; });
        apiCall("POST", "/api/macros", { items: nextItems }).then(function (r) {
          if (r && r.ok) {
            state.macros = (r.macros && r.macros.items) ? r.macros.items : nextItems;
            if (state.macroDraft.editingId === m.id) {
              state.macroDraft.editingId = null;
              updateMacroTargetUI();
            }
            if (state.slotPickerMacroId === m.id) state.slotPickerMacroId = null;
            renderMacros();
            syncCatalogAndPickers();
            showMacroFeedback("Macro removida.");
          } else {
            delBtn.disabled = false;
            showMacroFeedback("Erro ao remover: " + ((r && r.error) || "falha"), "err");
          }
        });
      });

      actions.appendChild(runBtn);
      actions.appendChild(editBtn);
      actions.appendChild(slotBtn);
      actions.appendChild(delBtn);

      card.appendChild(top);
      card.appendChild(actions);

      if (state.slotPickerMacroId === m.id) {
        var pop = document.createElement("div");
        pop.className = "mc-slot-popover";

        var popTop = document.createElement("div");
        popTop.className = "p-row";
        var popTitle = document.createElement("strong");
        popTitle.style.fontSize = "10.5px";
        popTitle.style.color = "var(--ttm-accent)";
        popTitle.textContent = "Escolha o Banco e o Slot (1 a 9)";
        var codeWrap = document.createElement("div");
        codeWrap.style.display = "flex";
        codeWrap.style.alignItems = "center";
        codeWrap.style.gap = "5px";
        var codeLbl = document.createElement("span");
        codeLbl.className = "ttm-muted";
        codeLbl.style.fontSize = "10px";
        codeLbl.textContent = "Sigla:";
        var codeInp = document.createElement("input");
        codeInp.type = "text";
        codeInp.maxLength = 4;
        codeInp.className = "ttm-input ttm-mono";
        codeInp.style.width = "58px";
        codeInp.style.padding = "3px 6px";
        codeInp.style.fontSize = "10.5px";
        codeInp.style.borderRadius = "3px";
        codeInp.value = state.slotPickerCode || "MAC";
        codeInp.addEventListener("input", function () {
          state.slotPickerCode = codeInp.value.toUpperCase().slice(0, 4);
        });
        codeWrap.appendChild(codeLbl);
        codeWrap.appendChild(codeInp);
        popTop.appendChild(popTitle);
        popTop.appendChild(codeWrap);
        pop.appendChild(popTop);

        var bankRow = document.createElement("div");
        bankRow.className = "p-chips";
        for (var bi = 0; bi < state.banks.length; bi++) {
          (function (bankIdx) {
            var bk = state.banks[bankIdx];
            var bBtn = document.createElement("button");
            bBtn.type = "button";
            bBtn.className = "mc-chip" + (state.slotPickerBank === bankIdx ? " is-active" : "");
            bBtn.textContent = (bankIdx + 1) + " • " + ((bk && bk.name) ? bk.name : ("Banco " + (bankIdx + 1)));
            bBtn.addEventListener("click", function () {
              state.slotPickerBank = bankIdx;
              renderMacros();
            });
            bankRow.appendChild(bBtn);
          })(bi);
        }
        pop.appendChild(bankRow);

        var miniGrid = document.createElement("div");
        miniGrid.className = "mc-slot-mini-grid";
        var targetBankObj = state.banks[state.slotPickerBank] || { name: ("Banco " + (state.slotPickerBank + 1)), slots: [] };
        var miniSlotsCount = (targetBankObj.slots && targetBankObj.slots.length) || 0;
        for (var si = 0; si < miniSlotsCount; si++) {
          (function (slotIdx) {
            var cur = (targetBankObj.slots && targetBankObj.slots[slotIdx]) || { code: "SL" + (slotIdx + 1), type: "EMPTY", label: "Livre" };
            var isOccupied = cur.type && cur.type !== "EMPTY";
            var sBtn = document.createElement("button");
            sBtn.type = "button";
            sBtn.className = "mc-slot-mini-btn" + (isOccupied ? " is-occupied" : "");
            sBtn.title = isOccupied ? ("Ocupado: " + (cur.label || cur.code) + " (clique para substituir)") : ("Slot #" + (slotIdx + 1) + " livre");
            var sc = document.createElement("span");
            sc.textContent = cur.code || ("S" + (slotIdx + 1));
            var sn = document.createElement("span");
            sn.className = "mc-slot-mini-num";
            sn.textContent = "#" + (slotIdx + 1);
            sBtn.appendChild(sc);
            sBtn.appendChild(sn);
            sBtn.addEventListener("click", function () {
              var chosenBank = state.banks[state.slotPickerBank];
              if (!chosenBank) return showMacroFeedback("Banco de slots indisponível.", "err");
              var finalCode = (codeInp.value || state.slotPickerCode || "MAC").trim().toUpperCase().slice(0, 4) || "MAC";
              pushPanelUndo("Macro no Banco " + (state.slotPickerBank + 1) + " • Slot #" + (slotIdx + 1));
              chosenBank.slots[slotIdx] = {
                code: finalCode,
                type: "MACRO",
                mediaType: "video",
                label: m.name,
                targetId: m.id,
                bgImage: ""
              };
              apiCall("POST", "/api/slots", { banks: state.banks }).then(function (r) {
                if (r && r.ok) {
                  state.activeBank = state.slotPickerBank;
                  state.selectedSlot = slotIdx;
                  state.slotPickerMacroId = null;
                  renderSlotsTab();
                  renderMacros();
                  updateUndoToastUI("Macro '" + m.name + "' enviada ao Slot #" + (slotIdx + 1) + ".");
                  showMacroFeedback("Macro '" + m.name + "' salva em Banco " + (state.activeBank + 1) + " • Slot #" + (slotIdx + 1) + " (" + finalCode + ").");
                } else {
                  showMacroFeedback("Erro ao salvar slot: " + ((r && r.error) || "falha"), "err");
                }
              });
            });
            miniGrid.appendChild(sBtn);
          })(si);
        }
        pop.appendChild(miniGrid);
        card.appendChild(pop);
      }

      list.appendChild(card);
    });
  }

  function bindMacroBuilderEvents() {
    var hasBuilder = Boolean(document.getElementById("mc-steps-list"));
    if (!hasBuilder) return;

    Array.prototype.forEach.call(document.querySelectorAll("[data-mctpl]"), function (btn) {
      btn.addEventListener("click", function () {
        var key = btn.getAttribute("data-mctpl");
        var tpl = MC_TEMPLATES[key];
        if (!tpl) return;
        state.macroDraft.editingId = null;
        var nameEl = document.getElementById("mc-name");
        if (nameEl) nameEl.value = tpl.name;
        state.macroDraft.targetMode = tpl.targetMode;
        state.macroDraft.adjustment = Object.assign(defaultAdjState(), tpl.adjustment);
        state.macroDraft.steps = JSON.parse(JSON.stringify(tpl.steps));
        closeMacroPicker();
        updateMacroTargetUI();
        renderMacroSteps();
        showMacroFeedback(key === "blank" ? "Rascunho limpo para começar do zero." : ("Modelo carregado: " + tpl.name));
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-mctarget]"), function (btn) {
      btn.addEventListener("click", function () {
        state.macroDraft.targetMode = btn.getAttribute("data-mctarget") === "adjustment" ? "adjustment" : "clip";
        updateMacroTargetUI();
        renderMacroSteps();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-adj-dur]"), function (btn) {
      btn.addEventListener("click", function () {
        state.macroDraft.adjustment.durationMode = btn.getAttribute("data-adj-dur") === "fixed" ? "fixed" : "clip";
        updateMacroTargetUI();
      });
    });

    var durValEl = document.getElementById("mc-adj-dur-val");
    if (durValEl) {
      durValEl.addEventListener("input", function () {
        var v = Math.round(Number(durValEl.value));
        if (!isNaN(v) && isFinite(v) && v >= 1 && v <= 36000) {
          state.macroDraft.adjustment.durationValue = v;
          updateMacroDurationHint();
          renderMacroQuickChips();
          updateMacroSummary();
        }
      });
    }
    var durHmsEl = document.getElementById("mc-adj-dur-hms");
    if (durHmsEl) {
      durHmsEl.addEventListener("input", function () {
        var parsed = parseHmsToSeconds(durHmsEl.value);
        if (parsed.ok) {
          state.macroDraft.adjustment.durationValue = parsed.seconds;
          state.macroDraft.adjustment.durationTimecode = parsed.timecode;
          updateMacroDurationHint();
          renderMacroQuickChips();
          updateMacroSummary();
        }
      });
      var normalizeHms = function () {
        var parsed = parseHmsToSeconds(durHmsEl.value);
        if (parsed.ok) {
          state.macroDraft.adjustment.durationValue = parsed.seconds;
          state.macroDraft.adjustment.durationTimecode = parsed.timecode;
          durHmsEl.value = parsed.formatted;
          updateMacroDurationHint();
          renderMacroQuickChips();
          updateMacroSummary();
        }
      };
      durHmsEl.addEventListener("change", normalizeHms);
      durHmsEl.addEventListener("blur", normalizeHms);
    }
    var durUnitEl = document.getElementById("mc-adj-dur-unit");
    if (durUnitEl) {
      durUnitEl.addEventListener("change", function () {
        var nextUnit = (durUnitEl.value === "timecode" || durUnitEl.value === "seconds") ? "timecode" : "frames";
        if (nextUnit !== state.macroDraft.adjustment.durationUnit) {
          state.macroDraft.adjustment.durationUnit = nextUnit;
          if (nextUnit === "timecode") {
            state.macroDraft.adjustment.durationValue = 1;
            state.macroDraft.adjustment.durationTimecode = "00:00:01:05";
          } else {
            state.macroDraft.adjustment.durationValue = 15;
            state.macroDraft.adjustment.durationTimecode = "";
          }
          updateMacroTargetUI();
        }
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll("[data-adj-align]"), function (btn) {
      btn.addEventListener("click", function () {
        state.macroDraft.adjustment.align = btn.getAttribute("data-adj-align") || "clip_start";
        updateMacroTargetUI();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-adj-scope]"), function (btn) {
      btn.addEventListener("click", function () {
        state.macroDraft.adjustment.scope = btn.getAttribute("data-adj-scope") === "span_selection" ? "span_selection" : "per_clip";
        updateMacroTargetUI();
      });
    });
    var fbEl = document.getElementById("mc-adj-fallback");
    if (fbEl) {
      fbEl.addEventListener("change", function () {
        state.macroDraft.adjustment.fallbackToClip = fbEl.checked;
        updateMacroSummary();
      });
    }

    var browseTplBtn = document.getElementById("mc-adj-browse-tpl");
    if (browseTplBtn) {
      browseTplBtn.addEventListener("click", function () {
        function saveTemplatePath(picked) {
          if (!picked) return;
          apiCall("POST", "/api/config", { templatesPrproj: picked }).then(function (r) {
            if (r && r.ok && r.config) {
              state.config = r.config;
              var cfgTpl = document.getElementById("cfg-templates");
              if (cfgTpl) cfgTpl.value = r.config.templatesPrproj || "";
              updateMacroTemplateStatus();
              showMacroFeedback("Arquivo .prproj modelo salvo com sucesso.");
            } else {
              showMacroFeedback("Erro ao salvar .prproj: " + ((r && r.error) || "invalido"), "err");
            }
          });
        }
        if (isWebView2) {
          nativeAction("browseFile", { filter: "Premiere Project (*.prproj)|*.prproj|Todos (*.*)|*.*" }).then(function (r) {
            if (r && r.body && r.body.path) saveTemplatePath(r.body.path);
          });
        } else if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
          var res = window.cep.fs.showOpenDialogEx(false, false, "Selecionar .prproj modelo", "", ["prproj"]);
          if (res && res.err === 0 && res.data && res.data[0]) saveTemplatePath(res.data[0]);
        } else {
          showMacroFeedback("Informe o caminho do .prproj na aba Config & Temas.", "warn");
        }
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll("[data-mcadd]"), function (btn) {
      btn.addEventListener("click", function () {
        var kind = btn.getAttribute("data-mcadd");
        if (kind === "effect" || kind === "preset" || kind === "transition") {
          openMacroPicker(kind);
        } else if (kind === "motion") {
          closeMacroPicker();
          state.macroDraft.steps.push({ type: "setMotion", property: "Scale", value: 115, enabled: true });
          renderMacroSteps();
          showMacroFeedback("Etapa adicionada: Tamanho / Opacidade.");
        } else if (kind === "color") {
          closeMacroPicker();
          state.macroDraft.steps.push({ type: "setColorLabel", colorIndex: 5, enabled: true });
          renderMacroSteps();
          showMacroFeedback("Etapa adicionada: Cor na Timeline.");
        } else if (kind === "marker") {
          closeMacroPicker();
          state.macroDraft.steps.push({ type: "addMarker", name: "Revisar", comments: "", enabled: true });
          renderMacroSteps();
          showMacroFeedback("Etapa adicionada: Marcador.");
        }
      });
    });

    var pickerClose = document.getElementById("mc-picker-close");
    if (pickerClose) pickerClose.addEventListener("click", closeMacroPicker);
    var pickerSearch = document.getElementById("mc-picker-search");
    if (pickerSearch) pickerSearch.addEventListener("input", renderMacroPickerItems);

    var cancelEdit = document.getElementById("mc-cancel-edit");
    if (cancelEdit) {
      cancelEdit.addEventListener("click", function () {
        state.macroDraft.editingId = null;
        updateMacroTargetUI();
        hideMacroFeedback();
      });
    }

    var clearBtn = document.getElementById("mc-clear");
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        state.macroDraft.steps = [];
        closeMacroPicker();
        renderMacroSteps();
        showMacroFeedback("Etapas limpas.");
      });
    }

    var testBtn = document.getElementById("mc-test-run");
    if (testBtn) {
      testBtn.addEventListener("click", function () {
        var built = buildMacroPayloadFromDraft(state.macroDraft.editingId || "macro-preview-test");
        if (!built.ok) return showMacroFeedback(built.error, "err");
        showMacroFeedback("Testando macro no Premiere Pro...");
        apiCall("POST", "/api/apply", { type: "MACRO", macro: built.macro }).then(function (r) {
          if (r && r.ok) {
            var wList = (r.data && Array.isArray(r.data.warnings)) ? r.data.warnings : [];
            if (wList.length > 0) {
              showMacroFeedback("Teste concluido com aviso: " + wList[0], "warn");
            } else {
              var adjNote = (r.data && r.data.placedAdjustmentLayers > 0)
                ? (" (" + r.data.placedAdjustmentLayers + " camada(s) de ajuste)")
                : "";
              showMacroFeedback("Teste concluido" + adjNote + ".");
            }
          } else {
            showMacroFeedback("Falha no teste: " + ((r && r.error) || "erro desconhecido"), "err");
          }
        });
      });
    }

    var saveBtn = document.getElementById("mc-save");
    if (saveBtn) {
      saveBtn.addEventListener("click", function () {
        var built = buildMacroPayloadFromDraft();
        if (!built.ok) return showMacroFeedback(built.error, "err");
        var nextItems = state.macros.slice();
        var replaced = false;
        if (state.macroDraft.editingId) {
          for (var i = 0; i < nextItems.length; i++) {
            if (nextItems[i].id === state.macroDraft.editingId) {
              nextItems[i] = built.macro;
              replaced = true;
              break;
            }
          }
        }
        if (!replaced) nextItems.unshift(built.macro);
        apiCall("POST", "/api/macros", { items: nextItems }).then(function (r) {
          if (r && r.ok) {
            state.macros = (r.macros && r.macros.items) ? r.macros.items : nextItems;
            state.macroDraft.editingId = built.macro.id;
            updateMacroTargetUI();
            renderMacros();
            syncCatalogAndPickers();
            showMacroFeedback("Macro '" + built.macro.name + "' salva.");
            logLine("Macro '" + built.macro.name + "' salva.");
          } else {
            showMacroFeedback("Erro ao salvar: " + ((r && r.error) || "falha"), "err");
          }
        });
      });
    }

    updateMacroTargetUI();
    renderMacroSteps();
  }

  function collectThemeOverrides() {
    var ov = {};
    var opPct = Number(document.getElementById("th-opacity-range").value) || 0;
    var trPct = Number(document.getElementById("th-tracery-range").value) || 0;
    ov["bg-overlay-opacity"] = (opPct / 100).toFixed(2);
    ov["tracery-opacity"] = (trPct / 100).toFixed(2);
    var acc = document.getElementById("th-accent").value.trim();
    if (acc) {
      ov.accent = acc;
      ov["accent-2"] = state.accent2Override || "#6b38a3";
    }
    var artFieldMap = [
      ["th-bar-art", "bar-bg-image"],
      ["th-art-slots", "screen-art-slots"],
      ["th-art-presets", "screen-art-presets"],
      ["th-art-settings", "screen-art-settings"],
      ["th-art-status", "screen-art-status"],
      ["th-art-hub", "screen-art-hub"],
      ["th-art-tracery", "slot-bg-image"]
    ];
    for (var ai = 0; ai < artFieldMap.length; ai++) {
      var artEl = document.getElementById(artFieldMap[ai][0]);
      if (artEl && artEl.value) ov[artFieldMap[ai][1]] = artEl.value;
    }
    ov.ornaments = document.getElementById("th-ornaments").checked ? "on" : "off";
    ov.animations = document.getElementById("th-animations").checked ? "on" : "off";
    return ov;
  }

  function previewThemeLive() {
    if (!state.themesPayload) return;
    var livePayload = {
      activeTheme: document.getElementById("th-select").value,
      themeOverrides: collectThemeOverrides(),
      themes: state.themesPayload.themes
    };
    applyTheme(livePayload);
  }

  function sendHelloHandshake() {
    if (!window.__adobe_cep__) return;
    try {
      window.__adobe_cep__.dispatchEvent(createCepEvent(PLUGIN_ID + ".panel.hello", {}));
    } catch (e) {
      logLine("Erro ao enviar handshake: " + e.message);
    }
  }

  function wakeBackgroundAndConnect() {
    if (isWebView2) {
      refreshAll();
      return;
    }
    if (!window.__adobe_cep__) {
      logLine("Preview fora do Premiere Pro.");
      return;
    }
    try { window.__adobe_cep__.requestOpenExtension(PLUGIN_ID + ".bg", ""); } catch (_e) {}

    helloAttempts = 0;
    if (helloTimer) clearInterval(helloTimer);
    sendHelloHandshake();
    helloTimer = setInterval(function () {
      if (conn.port && conn.token) {
        clearInterval(helloTimer);
        helloTimer = null;
        return;
      }
      helloAttempts++;
      if (helloAttempts > 5) {
        clearInterval(helloTimer);
        helloTimer = null;
        logLine("Sem resposta do serviço .bg após 5 tentativas.");
        document.getElementById("conn-badge").textContent = "Sem resposta (.bg)";
        document.getElementById("conn-badge").className = "ttm-badge ttm-status-err";
        return;
      }
      sendHelloHandshake();
    }, 800);
  }

  if (isWebView2) {
    window.chrome.webview.addEventListener("message", function (e) {
      var msg = e.data || {};
      if (msg.id && pendingWv[msg.id]) {
        var fn = pendingWv[msg.id];
        delete pendingWv[msg.id];
        fn(msg);
        return;
      }
      if (msg.event === "switchTab" && msg.tab) {
        switchTab(msg.tab);
        if (!state.bootstrapped || (Date.now() - state.lastBootstrapMs) > 15000) {
          refreshAll();
        }
      } else if (msg.event === "reload") {
        refreshAll();
      } else if (msg.event === "capturedBinding") {
        if (msg.cancelled || msg.binding) finishKeybindCapture(msg.binding, Boolean(msg.cancelled));
      }
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll(".p-tab"), function (btn) {
    btn.addEventListener("click", function () { switchTab(btn.getAttribute("data-tab")); });
  });

  document.getElementById("sl-picker-search").addEventListener("input", renderSlotPicker);
  Array.prototype.forEach.call(document.querySelectorAll("[data-pcat]"), function (chip) {
    chip.addEventListener("click", function () {
      state.pickerCategory = chip.getAttribute("data-pcat");
      Array.prototype.forEach.call(document.querySelectorAll("[data-pcat]"), function (c) {
        c.classList.toggle("ttm-btn-active", c === chip);
      });
      renderSlotPicker();
    });
  });

  // Live theme sliders, swatches, toggles
  document.getElementById("th-opacity-range").addEventListener("input", function (e) {
    document.getElementById("th-op-label").textContent = e.target.value + "%";
    previewThemeLive();
  });
  document.getElementById("th-tracery-range").addEventListener("input", function (e) {
    document.getElementById("th-tr-label").textContent = e.target.value + "%";
    previewThemeLive();
  });
  document.getElementById("th-select").addEventListener("change", previewThemeLive);
  ["th-bar-art", "th-art-slots", "th-art-presets", "th-art-settings", "th-art-status", "th-art-hub", "th-art-tracery"].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.addEventListener("change", previewThemeLive);
  });
  document.getElementById("th-ornaments").addEventListener("change", previewThemeLive);
  document.getElementById("th-animations").addEventListener("change", previewThemeLive);
  document.getElementById("th-accent").addEventListener("input", function (e) {
    var val = String(e.target.value || "").trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(val) || val === "") {
      previewThemeLive();
    }
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-accent]"), function (btn) {
    btn.addEventListener("click", function () {
      document.getElementById("th-accent").value = btn.getAttribute("data-accent");
      state.accent2Override = btn.getAttribute("data-accent2");
      previewThemeLive();
    });
  });

  // Recovery buttons
  document.getElementById("rec-restart").addEventListener("click", function () {
    apiCall("POST", "/api/service/restart", {}).then(function (r) {
      logLine(r.ok ? "Serviço overlay reiniciado." : ("Falha: " + r.error));
      refreshAll();
    });
  });
  document.getElementById("rec-show").addEventListener("click", function () {
    if (isWebView2) nativeAction("showOverlay");
    else apiCall("POST", "/api/service/show-overlay", {}).then(function (r) {
      logLine(r.ok ? "Comando SHOW enviado ao overlay." : "Overlay não está rodando.");
    });
  });
  document.getElementById("rec-reload-fx").addEventListener("click", function () {
    apiCall("POST", "/api/service/reload-effects", {}).then(function (r) {
      logLine(r.ok ? ("Catálogo atualizado: " + r.catalog.totalCount + " itens.") : ("Erro: " + r.error));
      refreshAll();
    });
  });
  document.getElementById("rec-reconnect").addEventListener("click", function () {
    conn.port = 0;
    conn.token = "";
    logLine("Reconectando...");
    wakeBackgroundAndConnect();
  });

  document.getElementById("sl-prev").addEventListener("click", function () {
    var len = state.banks.length || 1;
    state.activeBank = (state.activeBank - 1 + len) % len;
    renderSlotsTab();
  });
  document.getElementById("sl-next").addEventListener("click", function () {
    var len = state.banks.length || 1;
    state.activeBank = (state.activeBank + 1) % len;
    renderSlotsTab();
  });
  function persistBanksChange(msg) {
    return apiCall("POST", "/api/slots", { banks: state.banks }).then(function (r) {
      if (r && r.ok && r.slots && r.slots.banks) {
        state.banks = r.slots.banks;
        renderSlotsTab();
        renderBankNameInputs();
        renderPresetSlotSelectors();
        updateUndoToastUI(msg);
        logLine(msg);
      } else {
        logLine("Erro nos slots: " + ((r && r.error) || "falha"));
      }
      return r;
    });
  }
  var slAddSlot = document.getElementById("sl-add-slot");
  if (slAddSlot) slAddSlot.addEventListener("click", function () {
    var bank = state.banks[state.activeBank];
    if (!bank) return;
    if (getTotalSlotsCount() >= 100) return logLine("Limite máximo de 100 slots atingido.");
    pushPanelUndo("Adicionar slot");
    var nextN = bank.slots.length + 1;
    bank.slots.push({ code: "SL" + nextN, type: "EMPTY", mediaType: "video", targetId: "", label: "Slot livre " + nextN, bgImage: "" });
    state.selectedSlot = bank.slots.length - 1;
    persistBanksChange("Slot #" + nextN + " adicionado ao banco " + (state.activeBank + 1) + ".");
  });
  var slRemSlot = document.getElementById("sl-rem-slot");
  if (slRemSlot) slRemSlot.addEventListener("click", function () {
    var bank = state.banks[state.activeBank];
    if (!bank) return;
    if (bank.slots.length <= 1) return logLine("Cada banco precisa ter pelo menos 1 slot.");
    pushPanelUndo("Remover slot #" + (state.selectedSlot + 1));
    bank.slots.splice(state.selectedSlot, 1);
    if (state.selectedSlot >= bank.slots.length) state.selectedSlot = bank.slots.length - 1;
    persistBanksChange("Slot removido do banco " + (state.activeBank + 1) + ".");
  });
  var slAddBank = document.getElementById("sl-add-bank");
  if (slAddBank) slAddBank.addEventListener("click", function () {
    if (state.banks.length >= 20) return logLine("Limite máximo de 20 bancos atingido.");
    if (getTotalSlotsCount() >= 100) return logLine("Limite máximo de 100 slots atingido.");
    pushPanelUndo("Adicionar banco");
    var addCount = Math.min(9, 100 - getTotalSlotsCount());
    var newSlots = [];
    for (var i = 0; i < addCount; i++) {
      newSlots.push({ code: "SL" + (i + 1), type: "EMPTY", mediaType: "video", targetId: "", label: "Slot livre " + (i + 1), bgImage: "" });
    }
    state.banks.push({ name: "Banco " + (state.banks.length + 1), slots: newSlots });
    state.activeBank = state.banks.length - 1;
    state.selectedSlot = 0;
    persistBanksChange("Novo banco criado (" + addCount + " slots).");
  });
  var slRemBank = document.getElementById("sl-rem-bank");
  if (slRemBank) slRemBank.addEventListener("click", function () {
    if (state.banks.length <= 1) return logLine("Mantenha pelo menos 1 banco.");
    pushPanelUndo("Remover banco " + (state.activeBank + 1));
    state.banks.splice(state.activeBank, 1);
    if (state.activeBank >= state.banks.length) state.activeBank = state.banks.length - 1;
    state.selectedSlot = 0;
    persistBanksChange("Banco removido.");
  });
  document.getElementById("sl-save").addEventListener("click", function () {
    var bank = state.banks[state.activeBank];
    if (!bank) return;
    pushPanelUndo("Salvar Slot #" + (state.selectedSlot + 1));
    var existingSlot = bank.slots[state.selectedSlot] || {};
    bank.slots[state.selectedSlot] = {
      code: (document.getElementById("sl-code").value || "FX").toUpperCase().slice(0, 4),
      type: document.getElementById("sl-type").value,
      mediaType: existingSlot.mediaType || "video",
      label: document.getElementById("sl-label").value,
      targetId: document.getElementById("sl-target").value || document.getElementById("sl-label").value,
      bgImage: document.getElementById("sl-bg-img").value.trim()
    };
    apiCall("POST", "/api/slots", { banks: state.banks }).then(function (r) {
      logLine(r.ok ? "Slot salvo." : ("Erro ao salvar: " + r.error));
      if (r.ok) updateUndoToastUI("Slot #" + (state.selectedSlot + 1) + " atualizado.");
      renderSlotsTab();
    });
  });

  document.getElementById("pr-browse").addEventListener("click", function () {
    if (isWebView2) {
      nativeAction("browseFile", { filter: "Premiere Preset (*.prfpset)|*.prfpset|Todos (*.*)|*.*" }).then(function (r) {
        if (r && r.body && r.body.path) document.getElementById("pr-file-path").value = r.body.path;
      });
    } else if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
      var res = window.cep.fs.showOpenDialogEx(false, false, "Selecionar .prfpset", "", ["prfpset"]);
      if (res && res.err === 0 && res.data && res.data[0]) {
        document.getElementById("pr-file-path").value = res.data[0];
      }
    } else {
      logLine("Seletor nativo indisponível neste painel CEP; informe o caminho completo manualmente ou abra pela barra (Ctrl+Espaço).");
    }
  });
  document.getElementById("cfg-browse-snap").addEventListener("click", function () {
    if (isWebView2) {
      nativeAction("browseFolder", {}).then(function (r) {
        if (r && r.body && r.body.path) document.getElementById("cfg-snap-dir").value = r.body.path;
      });
    } else if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
      var res = window.cep.fs.showOpenDialogEx(false, true, "Selecionar pasta de snapshots", "", []);
      if (res && res.err === 0 && res.data && res.data[0]) {
        document.getElementById("cfg-snap-dir").value = res.data[0];
      }
    } else {
      logLine("Seletor de pasta indisponível neste painel CEP; digite o caminho manualmente ou abra pela barra (Ctrl+Espaço).");
    }
  });
  var prInspectBtn = document.getElementById("pr-inspect");
  if (prInspectBtn) prInspectBtn.addEventListener("click", function () {
    apiCall("POST", "/api/preset/capture", { anchorMode: document.getElementById("pr-anchor").value }).then(function (r) {
      if (r && r.ok && r.data && Array.isArray(r.data.components)) {
        state.inspectedPreset = {
          clipName: r.data.clipName || "Clipe",
          compatibility: r.data.compatibility || "full",
          unsupportedProps: r.data.unsupportedProps || [],
          components: r.data.components
        };
        applyModularSelectionPreset("modified");
        renderPresetSlotSelectors();
        logLine("Clipe inspecionado: " + state.inspectedPreset.components.length + " componente(s). Escolha o que deseja salvar.");
      } else {
        logLine("Erro ao inspecionar clipe: " + ((r && r.error) || "falha"));
      }
    });
  });
  var prSelMod = document.getElementById("pr-sel-mod");
  if (prSelMod) prSelMod.addEventListener("click", function () { applyModularSelectionPreset("modified"); });
  var prSelAll = document.getElementById("pr-sel-all");
  if (prSelAll) prSelAll.addEventListener("click", function () { applyModularSelectionPreset("all"); });
  var prSelNone = document.getElementById("pr-sel-none");
  if (prSelNone) prSelNone.addEventListener("click", function () { applyModularSelectionPreset("none"); });
  var prSlotToggle = document.getElementById("pr-send-slot-toggle");
  if (prSlotToggle) prSlotToggle.addEventListener("change", function () {
    var box = document.getElementById("pr-slot-box");
    if (box) box.classList.toggle("is-open", prSlotToggle.checked);
    if (prSlotToggle.checked) renderPresetSlotSelectors();
  });
  var prSlotBank = document.getElementById("pr-slot-bank");
  if (prSlotBank) prSlotBank.addEventListener("change", renderPresetSlotSelectors);

  document.getElementById("pr-capture").addEventListener("click", function () {
    var name = document.getElementById("pr-name").value.trim() || "Preset Capturado";
    var anchor = document.getElementById("pr-anchor").value;
    var saveTargetEl = document.getElementById("pr-save-target");
    var saveTarget = saveTargetEl ? saveTargetEl.value : "augustinus";
    var payload = { saveAsName: name, anchorMode: anchor, saveTarget: saveTarget };
    if (state.inspectedPreset) {
      var picked = collectModularComponents();
      if (!picked || !picked.length) {
        logLine("Selecione pelo menos 1 efeito ou parametro para salvar no preset.");
        return;
      }
      payload.components = picked;
      payload.compatibility = state.inspectedPreset.compatibility;
      payload.unsupportedProps = state.inspectedPreset.unsupportedProps;
    }
    var sendToggle = document.getElementById("pr-send-slot-toggle");
    if (sendToggle && sendToggle.checked) {
      var bEl = document.getElementById("pr-slot-bank");
      var sEl = document.getElementById("pr-slot-idx");
      var cEl = document.getElementById("pr-slot-code");
      payload.assignSlot = {
        bankIndex: bEl ? Number(bEl.value) : 0,
        slotIndex: sEl ? Number(sEl.value) : 0,
        code: cEl ? cEl.value.trim().toUpperCase().slice(0, 4) : ""
      };
    }
    apiCall("POST", "/api/preset/capture", payload).then(function (r) {
      if (r && r.ok) {
        var extra = (r.slotResult && r.slotResult.slotAssigned) ? (" e enviado ao Banco " + (r.slotResult.bankIndex + 1) + " • Slot #" + (r.slotResult.slotIndex + 1)) : "";
        var pExp = "";
        if (r.premiereExport) {
          if (r.premiereExport.ok) {
            pExp = r.premiereExport.queuedForPremiereClose ? " + .prfpset na fila do Premiere" : " + .prfpset exportado";
          } else {
            pExp = " (aviso Premiere: " + r.premiereExport.error + ")";
          }
        }
        logLine("Preset '" + name + "' salvo" + extra + pExp + ".");
        updateUndoToastUI("Preset '" + name + "' salvo" + pExp + ".");
        state.inspectedPreset = null;
        renderModularPresetBox();
      } else {
        logLine("Erro: " + ((r && r.error) || "falha"));
      }
      refreshAll();
    });
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-prmode]"), function (btn) {
    btn.addEventListener("click", function () {
      state.prCaptureMode = btn.getAttribute("data-prmode") === "layer" ? "layer" : "preset";
      updatePresetCaptureModeUI();
      renderPresetSlotSelectors();
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-ltkind]"), function (btn) {
    btn.addEventListener("click", function () {
      var val = btn.getAttribute("data-ltkind");
      if (val !== "mogrt_auto" && val !== "mogrt" && val !== "prproj") val = "mogrt_auto";
      state.prLayerKind = val;
      updatePresetCaptureModeUI();
    });
  });
  function renderMogrtPicker() {
    var dirInp = document.getElementById("pr-mogrt-dir");
    if (dirInp && state.mogrtDir) dirInp.value = state.mogrtDir;
    var sel = document.getElementById("pr-mogrt-select");
    if (!sel) return;
    var pathInp = document.getElementById("pr-mogrt-path");
    var currentPath = pathInp ? pathInp.value : "";
    sel.innerHTML = "";
    var list = Array.isArray(state.mogrtFiles) ? state.mogrtFiles : [];
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = list.length
      ? ("Escolha um .mogrt (" + list.length + " encontrado(s))")
      : "Nenhum .mogrt encontrado nesta pasta";
    sel.appendChild(placeholder);
    list.forEach(function (it) {
      var opt = document.createElement("option");
      opt.value = it.fullPath;
      opt.textContent = it.relPath || it.fileName || it.name;
      sel.appendChild(opt);
    });
    if (currentPath) sel.value = currentPath;
  }

  function refreshMogrtList(saveDir) {
    var dirInp = document.getElementById("pr-mogrt-dir");
    var targetDir = (saveDir !== undefined ? String(saveDir || "") : (dirInp ? dirInp.value : state.mogrtDir)).trim();
    var req = saveDir !== undefined
      ? apiCall("POST", "/api/mogrt/dir", { dir: targetDir })
      : apiCall("GET", "/api/mogrt/list" + (targetDir ? ("?dir=" + encodeURIComponent(targetDir)) : ""));
    return req.then(function (r) {
      if (r && r.ok) {
        if (typeof r.dir === "string") state.mogrtDir = r.dir;
        state.mogrtFiles = Array.isArray(r.items) ? r.items : [];
        renderMogrtPicker();
        if (saveDir !== undefined) {
          logLine("Pasta padrão de .mogrt atualizada (" + state.mogrtFiles.length + " template(s)).");
          updateUndoToastUI("Pasta .mogrt salva (" + state.mogrtFiles.length + " encontrado(s)).");
        }
      } else if (r && r.error) {
        logLine("Erro na pasta .mogrt: " + r.error);
        updateUndoToastUI("Erro: " + r.error);
      }
    });
  }

  var prMogrtBrowseDir = document.getElementById("pr-mogrt-browse-dir");
  if (prMogrtBrowseDir) prMogrtBrowseDir.addEventListener("click", function () {
    if (isWebView2) {
      nativeAction("browseFolder", {
        description: "Selecione a pasta onde ficam seus arquivos .mogrt",
        initialDir: state.mogrtDir || ""
      }).then(function (r) {
        if (r && r.body && r.body.path) refreshMogrtList(r.body.path);
      });
    } else if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
      var res = window.cep.fs.showOpenDialogEx(false, true, "Selecionar pasta de .mogrt", state.mogrtDir || "", []);
      if (res && res.err === 0 && res.data && res.data[0]) refreshMogrtList(res.data[0]);
    } else {
      logLine("Informe o caminho da pasta .mogrt manualmente e clique em Atualizar.");
    }
  });
  var prMogrtDirInp = document.getElementById("pr-mogrt-dir");
  if (prMogrtDirInp) prMogrtDirInp.addEventListener("change", function () {
    refreshMogrtList(prMogrtDirInp.value);
  });
  var prMogrtRefresh = document.getElementById("pr-mogrt-refresh");
  if (prMogrtRefresh) prMogrtRefresh.addEventListener("click", function () {
    refreshMogrtList(prMogrtDirInp ? prMogrtDirInp.value : undefined);
  });
  var prMogrtSelect = document.getElementById("pr-mogrt-select");
  if (prMogrtSelect) prMogrtSelect.addEventListener("change", function () {
    if (!prMogrtSelect.value) return;
    var pathInp = document.getElementById("pr-mogrt-path");
    if (pathInp) pathInp.value = prMogrtSelect.value;
    var nameInp = document.getElementById("pr-name");
    if (nameInp && !nameInp.value.trim()) {
      var parts = prMogrtSelect.value.split(/[\\/]/);
      nameInp.value = String(parts[parts.length - 1] || "").replace(/\.mogrt$/i, "");
    }
  });
  var prMogrtBrowse = document.getElementById("pr-mogrt-browse");
  if (prMogrtBrowse) prMogrtBrowse.addEventListener("click", function () {
    if (isWebView2) {
      nativeAction("browseFile", {
        filter: "Motion Graphics Template (*.mogrt)|*.mogrt|Todos (*.*)|*.*",
        initialDir: state.mogrtDir || ""
      }).then(function (r) {
        if (r && r.body && r.body.path) {
          document.getElementById("pr-mogrt-path").value = r.body.path;
          var nameInp = document.getElementById("pr-name");
          if (nameInp && !nameInp.value.trim()) {
            var parts = r.body.path.split(/[\\/]/);
            nameInp.value = String(parts[parts.length - 1] || "").replace(/\.mogrt$/i, "");
          }
        }
      });
    } else if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
      var res = window.cep.fs.showOpenDialogEx(false, false, "Selecionar .mogrt", state.mogrtDir || "", ["mogrt"]);
      if (res && res.err === 0 && res.data && res.data[0]) {
        document.getElementById("pr-mogrt-path").value = res.data[0];
      }
    } else {
      logLine("Informe o caminho completo do arquivo .mogrt manualmente.");
    }
  });
  var prCapLayerBtn = document.getElementById("pr-capture-layer-macro");
  if (prCapLayerBtn) prCapLayerBtn.addEventListener("click", function () {
    var name = (document.getElementById("pr-name").value || "").trim();
    if (!name) {
      logLine("Informe um nome para a macro de camada antes de salvar.");
      return;
    }
    var payload = {
      name: name,
      kind: state.prLayerKind || "mogrt_auto",
      align: (document.getElementById("pr-lt-align") && document.getElementById("pr-lt-align").value) || "playhead",
      durationMode: (document.getElementById("pr-lt-duration") && document.getElementById("pr-lt-duration").value) || "original",
      scope: "single"
    };
    if (payload.kind === "mogrt") {
      payload.mogrtPath = (document.getElementById("pr-mogrt-path") && document.getElementById("pr-mogrt-path").value.trim()) || "";
    }
    var sendToggle = document.getElementById("pr-send-slot-toggle");
    if (sendToggle && sendToggle.checked) {
      var bEl = document.getElementById("pr-slot-bank");
      var sEl = document.getElementById("pr-slot-idx");
      var cEl = document.getElementById("pr-slot-code");
      payload.assignSlot = {
        bankIndex: bEl ? Number(bEl.value) : 0,
        slotIndex: sEl ? Number(sEl.value) : 0,
        code: cEl ? cEl.value.trim().toUpperCase().slice(0, 4) : ""
      };
    }
    prCapLayerBtn.disabled = true;
    apiCall("POST", "/api/macro/capture-layer", payload).then(function (r) {
      prCapLayerBtn.disabled = false;
      if (r && r.ok) {
        if (typeof r.mogrtDir === "string") state.mogrtDir = r.mogrtDir;
        if (Array.isArray(r.mogrtFiles)) {
          state.mogrtFiles = r.mogrtFiles;
          renderMogrtPicker();
        }
        var extra = (r.slotResult && r.slotResult.slotAssigned) ? (" e enviada ao Banco " + (r.slotResult.bankIndex + 1) + " • Slot #" + (r.slotResult.slotIndex + 1)) : "";
        var genNote = "";
        if (r.generatedMogrtPath) {
          var gParts = String(r.generatedMogrtPath).split(/[\\/]/);
          genNote = " (.mogrt criado: " + gParts[gParts.length - 1] + ")";
        }
        var many = r.layerCount > 1 ? (" com " + r.layerCount + " camadas") : "";
        var okMsg = "Macro de camada '" + name + "' salva" + many + extra + genNote + "." + (r.warning ? " " + r.warning : "");
        logLine(okMsg);
        updateUndoToastUI(okMsg);
        refreshAll();
      } else {
        var eMsg = (r && r.error) || "falha ao capturar camada";
        if (r && r.code === "NEEDS_NEST") {
          state.prLayerKind = "prproj";
          updatePresetCaptureModeUI();
          eMsg = "O .mogrt guarda uma camada só e você selecionou " + r.layerCount + ". Já troquei para 'Camada como Nest', que salva todas juntas: clique em salvar de novo.";
        }
        logLine("Erro: " + eMsg);
        updateUndoToastUI("Erro: " + eMsg);
      }
    });
  });

  // Macros: gravar a seleção inteira (camadas + efeitos + áudios) em um clique
  function firstFreeSlot() {
    var banks = state.banks || [];
    for (var b = 0; b < banks.length; b++) {
      for (var s = 0; s < banks[b].slots.length; s++) {
        var type = banks[b].slots[s].type;
        if (!type || type === "EMPTY") return { bankIndex: b, slotIndex: s, code: "" };
      }
    }
    return null;
  }
  function showQuickFeedback(msg, kind) {
    var el = document.getElementById("mc-quick-feedback");
    el.textContent = msg;
    el.className = "mc-feedback is-open" + (kind === "err" ? " is-err" : (kind === "warn" ? " is-warn" : ""));
  }
  var mcQuickToggle = document.getElementById("mc-quick-toggle");
  if (mcQuickToggle) mcQuickToggle.addEventListener("click", function () {
    var open = document.getElementById("mc-quick-drawer").classList.toggle("is-open");
    if (open) document.getElementById("mc-quick-name").focus();
  });
  var mcQuickName = document.getElementById("mc-quick-name");
  if (mcQuickName) mcQuickName.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") document.getElementById("mc-quick-save").click();
  });
  var mcQuickSave = document.getElementById("mc-quick-save");
  if (mcQuickSave) mcQuickSave.addEventListener("click", function () {
    var btn = mcQuickSave;
    var nameEl = document.getElementById("mc-quick-name");
    var name = nameEl.value.trim();
    if (!name) return showQuickFeedback("Dê um nome para a macro.", "err");
    var payload = { name: name, kind: "prproj", align: "playhead", durationMode: "original", scope: "single", insertAs: document.getElementById("mc-quick-insert").value };
    var slot = document.getElementById("mc-quick-slot").checked ? firstFreeSlot() : null;
    if (slot) payload.assignSlot = slot;
    btn.disabled = true;
    showQuickFeedback("Gravando a seleção...");
    apiCall("POST", "/api/macro/capture-layer", payload).then(function (r) {
      btn.disabled = false;
      if (!r || !r.ok) return showQuickFeedback((r && r.error) || "Não consegui gravar a seleção.", "err");
      var where = r.slotResult && r.slotResult.slotAssigned
        ? " Está no Banco " + (r.slotResult.bankIndex + 1) + ", slot " + (r.slotResult.slotIndex + 1) + "."
        : (document.getElementById("mc-quick-slot").checked ? " Não havia slot livre." : "");
      showQuickFeedback("Macro '" + name + "' gravada: " + r.layerCount + " camada(s) e " + (r.audioCount || 0) + " áudio(s)." + where + (r.warning ? " " + r.warning : ""), r.warning ? "warn" : "");
      nameEl.value = "";
      refreshAll();
    });
  });
  var prOpenExpBtn = document.getElementById("pr-open-export-dir");
  if (prOpenExpBtn) prOpenExpBtn.addEventListener("click", function () {
    if (!state.premierePresetsFolder) return;
    if (isWebView2) {
      nativeAction("openFolder", { path: state.premierePresetsFolder });
    } else {
      logLine("Pasta .prfpset: " + state.premierePresetsFolder);
    }
  });

  // Keybinds tab events
  var kbSearch = document.getElementById("kb-picker-search");
  if (kbSearch) kbSearch.addEventListener("input", renderKeybindPicker);
  Array.prototype.forEach.call(document.querySelectorAll("[data-kbcat]"), function (chip) {
    chip.addEventListener("click", function () {
      state.kbCategory = chip.getAttribute("data-kbcat");
      Array.prototype.forEach.call(document.querySelectorAll("[data-kbcat]"), function (c) {
        c.classList.toggle("ttm-btn-active", c === chip);
      });
      renderKeybindPicker();
    });
  });
  var kbMaster = document.getElementById("kb-master-enabled");
  if (kbMaster) kbMaster.addEventListener("change", function () {
    saveKeybindsState({ enabled: kbMaster.checked, items: state.keybinds.items || [] }, kbMaster.checked ? "Atalhos globais ativados." : "Atalhos globais pausados.");
  });
  var kbRecord = document.getElementById("kb-record");
  if (kbRecord) kbRecord.addEventListener("click", function () {
    setKeybindCaptureMode(!state.kbCapturing);
  });
  var kbClear = document.getElementById("kb-clear-binding");
  if (kbClear) kbClear.addEventListener("click", function () {
    state.kbPendingBinding = "";
    setKeybindCaptureMode(false);
  });
  var kbSave = document.getElementById("kb-save");
  if (kbSave) kbSave.addEventListener("click", function () {
    if (!state.kbPendingBinding) return showKeybindFeedback("Grave uma tecla ou botão do mouse primeiro.", "err");
    if (!state.kbPendingAction) return showKeybindFeedback("Selecione uma ação na lista acima.", "err");
    var nextItems = (state.keybinds.items || []).slice();
    nextItems.unshift({
      id: "kb-" + Date.now(),
      binding: state.kbPendingBinding,
      enabled: true,
      type: state.kbPendingAction.type,
      mediaType: state.kbPendingAction.mediaType || "video",
      targetId: state.kbPendingAction.targetId || state.kbPendingAction.name,
      label: state.kbPendingAction.name,
      name: state.kbPendingAction.name
    });
    saveKeybindsState({ enabled: state.keybinds.enabled !== false, items: nextItems }, "Atalho vinculado com sucesso!").then(function (r) {
      if (r && r.ok) {
        state.kbPendingBinding = "";
        setKeybindCaptureMode(false);
      }
    });
  });
  // Painel encaixado: a barra ouve primeiro (evento capturedBinding); isto cobre quando ela está parada
  var kbSwallowUntil = 0;
  function swallowMouse(ev) {
    // Mouse4/Mouse5 são "voltar" e "avançar" no navegador do painel
    if (ev.button > 0 && (state.kbCapturing || Date.now() < kbSwallowUntil)) ev.preventDefault();
  }
  if (!isWebView2) {
    window.addEventListener("mousedown", function (ev) {
      if (!state.kbCapturing) return;
      var combo = window.TTMKeybindCapture.fromMouseDown(ev);
      if (!combo) return;
      ev.preventDefault();
      kbSwallowUntil = Date.now() + 1000;
      finishKeybindCapture(combo, false);
    }, true);
    window.addEventListener("mouseup", swallowMouse, true);
    window.addEventListener("auxclick", swallowMouse, true);
    window.addEventListener("wheel", function (ev) {
      if (!state.kbCapturing) return;
      var combo = window.TTMKeybindCapture.fromWheel(ev);
      if (!combo) return;
      ev.preventDefault();
      finishKeybindCapture(combo, false);
    }, { capture: true, passive: false });
  }
  var kbRestart = document.getElementById("kb-service-restart");
  if (kbRestart) kbRestart.addEventListener("click", function () {
    kbRestart.disabled = true;
    apiCall("POST", "/api/service/restart", {}).then(function () {
      // A barra leva um instante para avisar que está pronta
      setTimeout(function () {
        kbRestart.disabled = false;
        refreshHealthLive();
      }, 1500);
    });
  });
  window.addEventListener("keydown", function (ev) {
    if (!state.kbCapturing || isWebView2) return;
    if (ev.key === "Escape") { ev.preventDefault(); finishKeybindCapture("", true); return; }
    var combo = window.TTMKeybindCapture.fromKey(ev);
    if (!combo) return;
    ev.preventDefault();
    finishKeybindCapture(combo, false);
  });
  document.getElementById("pr-import").addEventListener("click", function () {
    var filePath = document.getElementById("pr-file-path").value.trim();
    apiCall("POST", "/api/preset/import-prfpset", { filePath: filePath }).then(function (r) {
      logLine(r.ok ? ("Importado .prfpset (" + r.imported.length + " preset(s)).") : ("Erro: " + r.error));
      refreshAll();
    });
  });

  bindMacroBuilderEvents();

  document.getElementById("cfg-save").addEventListener("click", function () {
    var keepTopEl = document.getElementById("cfg-keep-on-top");
    var smartUndoEl = document.getElementById("cfg-smart-undo");
    var bakeBezierEl = document.getElementById("cfg-bake-bezier");
    var keepTopVal = keepTopEl ? Boolean(keepTopEl.checked) : true;
    var smartUndoVal = smartUndoEl ? Boolean(smartUndoEl.checked) : true;
    var bakeBezierVal = bakeBezierEl ? Boolean(bakeBezierEl.checked) : false;
    var cfg = {
      snapshot: {
        autoImport: document.getElementById("cfg-auto-import").checked,
        binName: document.getElementById("cfg-bin-name").value.trim() || "_Snapshots",
        autoCreateBin: document.getElementById("cfg-auto-create-bin").checked,
        outputDir: document.getElementById("cfg-snap-dir").value.trim(),
        format: document.getElementById("cfg-snap-fmt").value,
        pattern: document.getElementById("cfg-snap-pattern").value.trim() || "{Sequencia}_{Timecode}"
      },
      templatesPrproj: document.getElementById("cfg-templates").value.trim(),
      keepManagerOnTop: keepTopVal,
      smartPremiereUndo: smartUndoVal,
      bakeBezier: bakeBezierVal
    };
    Promise.all([
      apiCall("POST", "/api/config", cfg),
      apiCall("POST", "/api/slots", { banks: state.banks })
    ]).then(function () {
      updatePinBadge(keepTopVal);
      logLine("Configurações salvas.");
      updateUndoToastUI("Configurações salvas.");
    });
  });

  // Clean UI collapsible drawers, info toggles & accordions
  function bindToggle(btnId, boxId, displayMode) {
    var btn = document.getElementById(btnId);
    var box = document.getElementById(boxId);
    if (!btn || !box) return;
    btn.addEventListener("click", function () {
      if (displayMode) {
        var isHidden = box.style.display === "none" || !box.style.display;
        box.style.display = isHidden ? displayMode : "none";
        btn.classList.toggle("is-open", isHidden);
      } else {
        var opened = box.classList.toggle("is-open");
        btn.classList.toggle("is-open", opened);
      }
    });
  }
  bindToggle("sl-manage-toggle", "sl-manage-drawer");
  bindToggle("sl-custom-toggle", "sl-custom-drawer");
  bindToggle("kb-info-toggle", "kb-info-box");
  bindToggle("kb-new-toggle", "kb-new-drawer");
  bindToggle("mc-info-toggle", "mc-info-box");
  bindToggle("mc-tpl-toggle", "mc-tpl-drawer");
  bindToggle("mc-tpl-prproj-toggle", "mc-tpl-prproj-drawer", "block");
  bindToggle("th-arts-toggle", "th-arts-drawer");

  var prCapToggle = document.getElementById("pr-capture-toggle");
  var prCapDrawer = document.getElementById("pr-capture-drawer");
  var prImpToggle = document.getElementById("pr-import-toggle");
  var prImpDrawer = document.getElementById("pr-import-drawer");
  if (prCapToggle && prCapDrawer) {
    prCapToggle.addEventListener("click", function () {
      prCapDrawer.classList.toggle("is-open");
      if (prImpDrawer) prImpDrawer.classList.remove("is-open");
    });
  }
  if (prImpToggle && prImpDrawer) {
    prImpToggle.addEventListener("click", function () {
      prImpDrawer.classList.toggle("is-open");
      if (prCapDrawer) prCapDrawer.classList.remove("is-open");
    });
  }

  var prSearchEl = document.getElementById("pr-search");
  if (prSearchEl) prSearchEl.addEventListener("input", renderPresets);

  var prRestoreBtn = document.getElementById("pr-restore-hidden");
  if (prRestoreBtn) prRestoreBtn.addEventListener("click", function () {
    pushPanelUndo("Restaurar presets ocultos");
    state.hiddenPremierePresets = [];
    state.hiddenPremiereCount = 0;
    apiCall("POST", "/api/presets/hidden", { hiddenPremierePresets: [] }).then(function (r) {
      if (r && r.ok && Array.isArray(r.premierePresets)) {
        state.premierePresets = r.premierePresets;
        state.hiddenPremiereCount = 0;
        syncCatalogAndPickers();
        renderPresets();
      }
      updateUndoToastUI("Presets ocultos do Premiere restaurados.");
      logLine("Presets ocultos do Premiere restaurados.");
    });
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-acc]"), function (hdr) {
    hdr.addEventListener("click", function () {
      var key = hdr.getAttribute("data-acc");
      Array.prototype.forEach.call(document.querySelectorAll("[data-acc-card]"), function (card) {
        var cKey = card.getAttribute("data-acc-card");
        var shouldOpen = (cKey === key) && !card.classList.contains("is-open");
        card.classList.toggle("is-open", shouldOpen);
      });
    });
  });

  var cfgKeepEl = document.getElementById("cfg-keep-on-top");
  if (cfgKeepEl) cfgKeepEl.addEventListener("change", function () {
    updatePinBadge(cfgKeepEl.checked);
    apiCall("POST", "/api/config", { keepManagerOnTop: Boolean(cfgKeepEl.checked) });
  });
  var cfgSmartUndoEl = document.getElementById("cfg-smart-undo");
  if (cfgSmartUndoEl) cfgSmartUndoEl.addEventListener("change", function () {
    apiCall("POST", "/api/config", { smartPremiereUndo: Boolean(cfgSmartUndoEl.checked) });
  });
  var cfgBakeBezierEl = document.getElementById("cfg-bake-bezier");
  if (cfgBakeBezierEl) cfgBakeBezierEl.addEventListener("change", function () {
    apiCall("POST", "/api/config", { bakeBezier: Boolean(cfgBakeBezierEl.checked) });
  });

  var toastUndoBtn = document.getElementById("p-btn-undo");
  if (toastUndoBtn) toastUndoBtn.addEventListener("click", performPanelUndo);
  var toastRedoBtn = document.getElementById("p-btn-redo");
  if (toastRedoBtn) toastRedoBtn.addEventListener("click", performPanelRedo);
  var toastBarEl = document.getElementById("p-undo-toast");
  if (toastBarEl) {
    toastBarEl.addEventListener("mouseenter", clearUndoToastTimer);
    toastBarEl.addEventListener("mouseleave", function () {
      if (toastBarEl.classList.contains("is-open")) scheduleUndoToastHide();
    });
  }

  var slCtxEditBtn = document.getElementById("sl-ctx-edit");
  if (slCtxEditBtn) slCtxEditBtn.addEventListener("click", function () {
    if (!state.slotCtxTarget) return;
    state.activeBank = state.slotCtxTarget.bankIdx;
    state.selectedSlot = state.slotCtxTarget.slotIdx;
    closeSlotCtxMenu();
    renderSlotsTab();
    var cToggle = document.getElementById("sl-custom-toggle");
    var cDrawer = document.getElementById("sl-custom-drawer");
    if (cDrawer) cDrawer.classList.add("is-open");
    if (cToggle) cToggle.classList.add("is-open");
    if (cDrawer && typeof cDrawer.scrollIntoView === "function") {
      try { cDrawer.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_e) {}
    }
    var codeInp = document.getElementById("sl-code");
    if (codeInp && typeof codeInp.focus === "function") {
      try { codeInp.focus(); } catch (_e2) {}
    }
  });
  var slCtxMoveBtn = document.getElementById("sl-ctx-move");
  if (slCtxMoveBtn) slCtxMoveBtn.addEventListener("click", function () {
    if (!state.slotCtxTarget) return;
    state.slotMoveSource = { bankIdx: state.slotCtxTarget.bankIdx, slotIdx: state.slotCtxTarget.slotIdx };
    state.slotMoveBank = state.slotCtxTarget.bankIdx;
    closeSlotCtxMenu();
    renderSlotMovePopover();
  });
  var slCtxClearBtn = document.getElementById("sl-ctx-clear");
  if (slCtxClearBtn) slCtxClearBtn.addEventListener("click", function () {
    if (!state.slotCtxTarget) return;
    clearSlotLink(state.slotCtxTarget.bankIdx, state.slotCtxTarget.slotIdx);
  });
  document.addEventListener("click", function (ev) {
    var menu = document.getElementById("sl-ctx-menu");
    if (!menu || !menu.classList.contains("is-open")) return;
    if (ev && ev.target && typeof ev.target.closest === "function" && ev.target.closest("#sl-ctx-menu")) return;
    closeSlotCtxMenu();
  });

  // Global Ctrl+Z / Ctrl+Y inside Manager Window (never breaks typing inside non-empty text fields)
  window.addEventListener("keydown", function (ev) {
    if (ev && ev.key === "Escape") {
      closeSlotCtxMenu();
      if (state.slotMoveSource) {
        state.slotMoveSource = null;
        renderSlotMovePopover();
      }
    }
    if (state.kbCapturing) return;
    var target = ev.target || {};
    var tag = target.tagName ? String(target.tagName).toLowerCase() : "";
    var isEditingText = (tag === "input" || tag === "textarea") && target.type !== "checkbox" && target.type !== "range" && target.value && String(target.value).length > 0;
    if (isEditingText) return;
    var key = String(ev.key || "").toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && key === "z") {
      if (state.undoStack.length > 0) {
        ev.preventDefault();
        performPanelUndo();
      }
    } else if ((ev.ctrlKey || ev.metaKey) && (key === "y" || (ev.shiftKey && key === "z"))) {
      if (state.redoStack.length > 0) {
        ev.preventDefault();
        performPanelRedo();
      }
    }
  });

  document.getElementById("th-apply").addEventListener("click", function () {
    apiCall("POST", "/api/themes/select", {
      activeTheme: document.getElementById("th-select").value,
      themeOverrides: collectThemeOverrides()
    }).then(function (r) {
      if (r && r.ok) {
        state.themesPayload = r;
        applyTheme(r);
        logLine("Tema '" + r.activeTheme + "' aplicado!");
      }
    });
  });

  try {
    applyDefaultThemeEarly();
    switchTab(getInitialTab());
    window.addEventListener("error", function (ev) {
      logLine("Erro UI: " + (ev.message || "desconhecido"));
    });
    window.addEventListener("focus", function () {
      var macrosSec = document.getElementById("tab-macros");
      if (macrosSec && macrosSec.classList.contains("is-active")) {
        refreshPremiereLabels(false);
      }
    });
    if (!isWebView2 && window.__adobe_cep__) {
      window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.themeChanged", function () {
        if (conn.port && conn.token) refreshAll();
      });
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".capturedBinding", function (e) {
        try {
          var cap = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
          if (cap && (cap.cancelled || cap.binding)) finishKeybindCapture(cap.binding, Boolean(cap.cancelled));
        } catch (err) {
          logLine("Erro ao ler o atalho gravado: " + err.message);
        }
      });
      window.__adobe_cep__.addEventListener(PLUGIN_ID + ".bg.ready", function (e) {
        try {
          var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
          conn.port = data.port;
          conn.token = data.token;
          if (helloTimer) { clearInterval(helloTimer); helloTimer = null; }
          logLine("Conectado ao serviço background em 127.0.0.1:" + conn.port);
          refreshAll();
        } catch (err) {
          logLine("Erro no payload bg.ready: " + err.message);
        }
      });
    }
    wakeBackgroundAndConnect();
  } catch (fatal) {
    logLine("Erro fatal no painel: " + fatal.message);
  }
})();
