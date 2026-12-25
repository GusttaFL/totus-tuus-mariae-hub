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
    presets: [],
    macros: [],
    config: null,
    themesPayload: null,
    accent2Override: "#6b38a3",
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
    var activeTabBtn = document.querySelector(".p-tab.ttm-btn-active");
    if (activeTabBtn) updateTabArtwork(activeTabBtn.getAttribute("data-tab"));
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

  function refreshAll() {
    Promise.all([
      apiCall("GET", "/api/health"),
      apiCall("GET", "/api/slots"),
      apiCall("GET", "/api/catalog"),
      apiCall("GET", "/api/presets"),
      apiCall("GET", "/api/macros"),
      apiCall("GET", "/api/config"),
      apiCall("GET", "/api/themes"),
      apiCall("GET", "/api/labels")
    ]).then(function (rs) {
      var h = rs[0];
      var badge = document.getElementById("conn-badge");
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

      if (rs[1] && rs[1].ok && rs[1].slots) {
        state.banks = rs[1].slots.banks || [];
        renderSlotsTab();
        renderBankNameInputs();
      }
      if (rs[3] && rs[3].ok && rs[3].presets) {
        state.presets = rs[3].presets.items || [];
      }
      if (rs[7] && rs[7].ok && Array.isArray(rs[7].labels) && rs[7].labels.length === 16) {
        state.labelColors = rs[7].labels;
        state.labelSource = rs[7].source || "default";
        state.lastLabelFetchMs = Date.now();
        renderMacroSteps();
      }
      if (rs[4] && rs[4].ok && rs[4].macros) {
        state.macros = rs[4].macros.items || [];
        renderMacros();
      }
      var catalog = rs[2] && rs[2].ok ? rs[2].catalog : null;
      var pproPresets = rs[2] && rs[2].ok ? (rs[2].premierePresets || []) : [];
      var extCmds = rs[2] && rs[2].ok ? (rs[2].externalCommands || []) : [];
      state.rawCatalog = catalog;
      state.premierePresets = pproPresets;
      state.externalCommands = extCmds;
      syncCatalogAndPickers();
      renderPresets();

      if (rs[5] && rs[5].ok && rs[5].config) {
        state.config = rs[5].config;
        var snap = rs[5].config.snapshot || {};
        document.getElementById("cfg-auto-import").checked = Boolean(snap.autoImport);
        document.getElementById("cfg-bin-name").value = snap.binName || "_Snapshots";
        document.getElementById("cfg-auto-create-bin").checked = snap.autoCreateBin !== false;
        document.getElementById("cfg-snap-dir").value = snap.outputDir || "";
        document.getElementById("cfg-snap-fmt").value = snap.format || "png";
        document.getElementById("cfg-snap-pattern").value = snap.pattern || "{Sequencia}_{Timecode}";
        document.getElementById("cfg-templates").value = rs[5].config.templatesPrproj || "";
        updateMacroTemplateStatus();
      }

      if (rs[6] && rs[6].ok) {
        state.themesPayload = rs[6];
        applyTheme(rs[6]);
        var sel = document.getElementById("th-select");
        sel.innerHTML = "";
        (rs[6].themes || []).forEach(function (t) {
          var opt = document.createElement("option");
          opt.value = t.id;
          opt.textContent = t.name + (t.source === "user" ? " (Custom)" : "");
          sel.appendChild(opt);
        });
        sel.value = rs[6].activeTheme;
        var ov = rs[6].themeOverrides || {};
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
    });
  }

  function renderSlotsTab() {
    var bank = state.banks[state.activeBank];
    if (!bank) return;
    document.getElementById("sl-bank-title").textContent = "Banco " + (state.activeBank + 1) + "/5 • " + bank.name;
    document.getElementById("sl-active-num").textContent = "#" + (state.selectedSlot + 1);
    var grid = document.getElementById("sl-grid");
    grid.innerHTML = "<div class=\"ttm-tracery-layer\"></div>";
    for (var i = 0; i < 9; i++) {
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
          state.selectedSlot = idx;
          renderSlotsTab();
        });
        grid.appendChild(btn);
      })(i);
    }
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
        var catNames = { ALL: "Todos", MY_PRESETS: "Meus Presets", FX_VIDEO: "Video", FX_AUDIO: "Audio", TRANS: "Transicoes", MACRO: "Macros" };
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
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "p-picker-item";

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
            renderSlotsTab();
          });
        }
      });
      frag.appendChild(btn);
    });
    listEl.appendChild(frag);
  }

  function renderBankNameInputs() {
    var box = document.getElementById("cfg-bank-names");
    box.innerHTML = "";
    state.banks.forEach(function (b, idx) {
      var lbl = document.createElement("label");
      lbl.className = "p-label";
      lbl.textContent = "Banco " + (idx + 1) + "/5";
      var inp = document.createElement("input");
      inp.className = "ttm-input";
      inp.value = b.name;
      inp.addEventListener("input", function () { state.banks[idx].name = inp.value || ("Banco " + (idx + 1)); });
      lbl.appendChild(inp);
      box.appendChild(lbl);
    });
  }

  function renderPresets() {
    var list = document.getElementById("pr-list");
    var countEl = document.getElementById("pr-count");
    list.innerHTML = "";
    var total = state.presets.length + state.premierePresets.length;
    if (countEl) countEl.textContent = total + " presets";

    state.presets.forEach(function (p, i) {
      var row = document.createElement("div");
      row.className = "p-list-item";
      var info = document.createElement("span");
      info.textContent = p.name;
      var del = document.createElement("button");
      del.type = "button";
      del.className = "ttm-btn";
      del.textContent = "Remover";
      del.addEventListener("click", function () {
        state.presets.splice(i, 1);
        apiCall("POST", "/api/presets", { items: state.presets }).then(refreshAll);
      });
      row.appendChild(info);
      row.appendChild(del);
      list.appendChild(row);
    });

    var limit = 80;
    state.premierePresets.slice(0, limit).forEach(function (p) {
      var row = document.createElement("div");
      row.className = "p-list-item";
      var info = document.createElement("span");
      info.textContent = p.name;
      var tag = document.createElement("span");
      tag.className = "ttm-badge";
      tag.textContent = "Meu Preset";
      row.appendChild(info);
      row.appendChild(tag);
      list.appendChild(row);
    });
    if (state.premierePresets.length > limit) {
      var more = document.createElement("div");
      more.className = "ttm-muted";
      more.style.fontSize = "11px";
      more.style.padding = "4px 2px";
      more.textContent = "Mostrando " + limit + " de " + state.premierePresets.length + " presets do Premiere. Use a busca (Ctrl+Espaço) ou o seletor de Slots para encontrar todos.";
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
      name: "Voz Limpa (Audio)",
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
      el.textContent = "Modelo .prproj: nao definido";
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
      return { ok: false, error: "Formato invalido. Use 00:00:00:00 (horas:minutos:segundos:frames)." };
    }
    if (hh > 6 || (hh === 6 && (mm > 0 || ss > 0 || ff > 0))) {
      return { ok: false, error: "Duracao maxima permitida: 06:00:00:00 (6 horas)." };
    }
    if (hh === 0 && mm === 0 && ss === 0 && ff === 0) {
      return { ok: false, error: "A duracao deve ser maior que 00:00:00:00." };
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
      if (st.mediaType === "audio") return "Alvo: Clipe de Audio";
      return isAdj ? "Alvo: Camada de Ajuste" : "Alvo: Clipe de Video";
    }
    if (st.type === "applyTransition") {
      if (st.mediaType === "audio") return "Alvo: Corte do Audio";
      return isAdj ? "Alvo: Corte da Camada de Ajuste" : "Alvo: Corte do Video";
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
      var pos = st.position === "end" ? "no fim" : (st.position === "both" ? "no inicio e no fim" : "no inicio");
      return "adiciona transicao " + st.name + " (" + st.durationFrames + " frames) " + pos;
    }
    if (st.type === "setMotion") {
      var pLabel = st.property === "Opacity" ? "a Opacidade" : (st.property === "Rotation" ? "a Rotacao" : "a Escala");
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
      el.textContent = "Nenhuma etapa ativa ainda. Clique em uma das acoes acima para montar o fluxo.";
      return;
    }
    var targetPhrase = "Direto no(s) clipe(s) selecionado(s) na timeline";
    if (d.targetMode === "adjustment") {
      var durTxt = "mesma duracao do clipe";
      if (d.adjustment.durationMode === "fixed") {
        if (d.adjustment.durationUnit === "timecode" || d.adjustment.durationUnit === "seconds") {
          var tcShow = d.adjustment.durationTimecode || formatSecondsToTimecode(d.adjustment.durationValue);
          durTxt = tcShow + " (" + formatTimecodeHuman(tcShow) + ")";
        } else {
          durTxt = Math.round(Number(d.adjustment.durationValue) || 15) + " frames";
        }
      }
      var alignMap = {
        clip_start: "no inicio do clipe",
        cut_center: "centralizada no corte",
        clip_end: "no final do clipe",
        playhead: "na agulha (Playhead)"
      };
      targetPhrase = "Cria/reaproveita Camada de Ajuste (" + durTxt + ", " + (alignMap[d.adjustment.align] || "no inicio") + ")";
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
      (kind === "preset" ? "Escolher um dos seus presets" : "Escolher transicao");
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
      tag.textContent = it.detail || (it.mediaType === "audio" ? "Audio" : "Video");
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
      empty.textContent = "Nenhuma etapa adicionada ainda. Clique em uma acao no passo 2 ou escolha um modelo pronto acima.";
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
      else if (st.type === "applyTransition") title.textContent = "Transicao: " + st.name;
      else if (st.type === "setMotion") {
        var propTitle = st.property === "Opacity" ? "Opacidade: " : (st.property === "Rotation" ? "Rotacao: " : "Escala: ");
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
        [["start", "Inicio"], ["end", "Final"], ["both", "Inicio e fim"]].forEach(function (pair) {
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
        [["Scale", "Escala (%)"], ["Opacity", "Opacidade (%)"], ["Rotation", "Rotacao (graus)"]].forEach(function (pair) {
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
            title.textContent = (st.property === "Opacity" ? "Opacidade: " : (st.property === "Rotation" ? "Rotacao: " : "Escala: ")) + n + (st.property === "Rotation" ? " deg" : "%");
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
          : (state.labelSource === "prefs_file" ? "Preferencias" : "Padrao");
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
          return { ok: false, error: "Frames devem ser numero inteiro entre 1 e 36000." };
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
      var tLabel = (m.targetMode === "adjustment" || (Array.isArray(m.steps) && m.steps.some(function (s) { return s.type === "adjustmentLayer" && s.enabled !== false; })))
        ? "Camada de Ajuste"
        : "Direto no clipe";
      meta.textContent = tLabel + " • " + stCount + " etapa(s)";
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
        for (var bi = 0; bi < 5; bi++) {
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
        for (var si = 0; si < 9; si++) {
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
              if (!chosenBank) return showMacroFeedback("Banco de slots indisponivel.", "err");
              var finalCode = (codeInp.value || state.slotPickerCode || "MAC").trim().toUpperCase().slice(0, 4) || "MAC";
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
        showMacroFeedback(key === "blank" ? "Rascunho limpo para comecar do zero." : ("Modelo carregado: " + tpl.name));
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
        refreshAll();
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
    state.activeBank = (state.activeBank + 4) % 5;
    renderSlotsTab();
  });
  document.getElementById("sl-next").addEventListener("click", function () {
    state.activeBank = (state.activeBank + 1) % 5;
    renderSlotsTab();
  });
  document.getElementById("sl-save").addEventListener("click", function () {
    var bank = state.banks[state.activeBank];
    if (!bank) return;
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
  document.getElementById("pr-capture").addEventListener("click", function () {
    var name = document.getElementById("pr-name").value.trim() || "Preset Capturado";
    var anchor = document.getElementById("pr-anchor").value;
    apiCall("POST", "/api/preset/capture", { saveAsName: name, anchorMode: anchor }).then(function (r) {
      logLine(r.ok ? ("Preset '" + name + "' capturado do clipe.") : ("Erro: " + r.error));
      refreshAll();
    });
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
    var cfg = {
      snapshot: {
        autoImport: document.getElementById("cfg-auto-import").checked,
        binName: document.getElementById("cfg-bin-name").value.trim() || "_Snapshots",
        autoCreateBin: document.getElementById("cfg-auto-create-bin").checked,
        outputDir: document.getElementById("cfg-snap-dir").value.trim(),
        format: document.getElementById("cfg-snap-fmt").value,
        pattern: document.getElementById("cfg-snap-pattern").value.trim() || "{Sequencia}_{Timecode}"
      },
      templatesPrproj: document.getElementById("cfg-templates").value.trim()
    };
    Promise.all([
      apiCall("POST", "/api/config", cfg),
      apiCall("POST", "/api/slots", { banks: state.banks })
    ]).then(function () {
      logLine("Configurações de Snapshot e nomes dos bancos salvas.");
    });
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
