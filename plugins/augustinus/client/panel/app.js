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
    premierePresets: [],
    presets: [],
    macros: [],
    config: null,
    themesPayload: null,
    accent2Override: "#6b38a3"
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
      apiCall("GET", "/api/themes")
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
      if (rs[4] && rs[4].ok && rs[4].macros) {
        state.macros = rs[4].macros.items || [];
        renderMacros();
      }
      var catalog = rs[2] && rs[2].ok ? rs[2].catalog : null;
      var pproPresets = rs[2] && rs[2].ok ? (rs[2].premierePresets || []) : [];
      var extCmds = rs[2] && rs[2].ok ? (rs[2].externalCommands || []) : [];
      rebuildPickerCatalog(catalog, pproPresets, state.presets, state.macros, extCmds);
      renderSlotPicker();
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

  function renderSlotPicker() {
    var listEl = document.getElementById("sl-picker-list");
    var countEl = document.getElementById("sl-picker-count");
    if (!listEl || !window.TTMSearch) return;
    var q = document.getElementById("sl-picker-search").value.trim();
    var res = window.TTMSearch.searchCatalog(q, state.catalogItems, {
      category: state.pickerCategory,
      maxResults: 60
    });
    countEl.textContent = res.totalMatched + " itens";
    listEl.innerHTML = "";

    if (!res.flat.length) {
      var empty = document.createElement("div");
      empty.style.padding = "10px";
      empty.className = "ttm-muted";
      empty.style.fontSize = "11.5px";
      empty.textContent = "Nenhum efeito/preset encontrado.";
      listEl.appendChild(empty);
      return;
    }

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
      listEl.appendChild(btn);
    });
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

  function renderMacros() {
    var list = document.getElementById("mc-list");
    list.innerHTML = "";
    state.macros.forEach(function (m, i) {
      var row = document.createElement("div");
      row.className = "p-list-item";
      var info = document.createElement("span");
      info.textContent = m.name + " (" + (m.steps ? m.steps.length : 0) + " etapas)";
      var del = document.createElement("button");
      del.type = "button";
      del.className = "ttm-btn";
      del.textContent = "Remover";
      del.addEventListener("click", function () {
        state.macros.splice(i, 1);
        apiCall("POST", "/api/macros", { items: state.macros }).then(renderMacros);
      });
      row.appendChild(info);
      row.appendChild(del);
      list.appendChild(row);
    });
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

  document.getElementById("mc-add").addEventListener("click", function () {
    var name = document.getElementById("mc-name").value.trim();
    var eff = document.getElementById("mc-effect").value.trim();
    var tr = document.getElementById("mc-trans").value.trim();
    if (!name || !eff) return logLine("Informe nome e efeito da macro.");
    var steps = [{ type: "applyEffect", mediaType: "video", matchName: eff, displayName: eff, enabled: true }];
    if (tr) steps.push({ type: "applyTransition", mediaType: "video", name: tr, position: "start", durationFrames: 8, enabled: true });
    state.macros.unshift({ id: "macro-" + Date.now(), name: name, steps: steps });
    apiCall("POST", "/api/macros", { items: state.macros }).then(function () {
      logLine("Macro '" + name + "' salva.");
      refreshAll();
    });
  });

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
