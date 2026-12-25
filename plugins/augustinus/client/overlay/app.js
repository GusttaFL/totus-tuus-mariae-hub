(function () {
  "use strict";

  var isWebView2 = Boolean(window.chrome && window.chrome.webview);
  var pending = {};
  var reqCounter = 0;

  var state = {
    banks: [],
    activeBank: 0,
    searchItems: [],
    flatResults: [],
    selectedIndex: 0,
    themesPayload: null,
    dataLoaded: false
  };

  function apiCall(method, path, body) {
    if (!isWebView2) {
      return Promise.resolve({ status: 503, body: { ok: false, error: "Modo preview sem host nativo." } });
    }
    return new Promise(function (resolve) {
      var id = "r" + (++reqCounter);
      pending[id] = resolve;
      window.chrome.webview.postMessage({ id: id, method: method, path: path, body: body || null });
    });
  }

  function nativeAction(action, extra) {
    if (!isWebView2) return;
    var msg = Object.assign({ action: action }, extra || {});
    window.chrome.webview.postMessage(msg);
  }

  function forceFocusSearch() {
    var inp = document.getElementById("search-input");
    if (!inp) return;
    try { window.focus(); } catch (_e) {}
    try { inp.focus({ preventScroll: true }); } catch (_e2) { inp.focus(); }
  }

  if (isWebView2) {
    window.chrome.webview.addEventListener("message", function (e) {
      var msg = e.data || {};
      if (msg.id && pending[msg.id]) {
        var fn = pending[msg.id];
        delete pending[msg.id];
        fn(msg);
        return;
      }
      if (msg.event === "shown") {
        var inp = document.getElementById("search-input");
        inp.value = "";
        forceFocusSearch();
        if (!state.dataLoaded) {
          loadAll();
        } else {
          renderResults();
        }
        setTimeout(forceFocusSearch, 35);
        setTimeout(forceFocusSearch, 90);
      } else if (msg.event === "focusInput") {
        forceFocusSearch();
      } else if (msg.event === "reload") {
        loadAll();
      } else if (msg.event === "resized" && typeof msg.width === "number") {
        apiCall("POST", "/api/config", { overlayWidth: msg.width });
      }
    });
  }

  // Tactile ripple on all buttons and quick slots
  document.addEventListener("click", function (ev) {
    if (!window.TTMThemeEngine || !window.TTMThemeEngine.spawnRipple) return;
    var target = ev.target.closest(".ttm-btn, .ttm-slot");
    if (target) window.TTMThemeEngine.spawnRipple(target, ev);
  });

  function setStatus(text, cls) {
    var el = document.getElementById("status-text");
    el.textContent = text;
    el.className = cls || "";
  }

  function syncResize() {
    var shell = document.getElementById("bar-shell");
    var h = Math.ceil(shell.getBoundingClientRect().height + 8);
    nativeAction("resize", { height: h });
  }

  function applyActiveTheme(payload) {
    if (!payload || !payload.themes) return;
    var chosen = null;
    for (var i = 0; i < payload.themes.length; i++) {
      if (payload.themes[i].id === payload.activeTheme) {
        chosen = payload.themes[i];
        break;
      }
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
  }

  function buildSearchIndex(catalogData, premierePresets, presets, macros, externalCmds) {
    var items = [];
    (premierePresets || []).forEach(function (p) {
      items.push({
        type: "PREMIERE_PRESET",
        mediaType: p.mediaType || "video",
        name: p.name,
        detail: p.compatibility === "template_recommended" ? "Template rec." : (p.componentCount + " ef. • Preset"),
        targetId: p.id
      });
    });
    (presets || []).forEach(function (p) {
      items.push({ type: "PRESET", name: p.name, detail: "Meu Preset", targetId: p.id });
    });
    (macros || []).forEach(function (m) {
      items.push({ type: "MACRO", name: m.name, detail: (m.steps ? m.steps.length : 0) + " etapas", targetId: m.id });
    });
    (externalCmds || []).forEach(function (c) {
      items.push({ type: "HUB", name: c.name, detail: c.pluginName || "HUB", targetId: c.id });
    });
    if (catalogData) {
      (catalogData.videoEffects || []).forEach(function (n) {
        items.push({ type: "FX", mediaType: "video", name: n, detail: "Vídeo", matchName: n });
      });
      (catalogData.audioEffects || []).forEach(function (n) {
        items.push({ type: "FX", mediaType: "audio", name: n, detail: "Áudio", matchName: n });
      });
      (catalogData.videoTransitions || []).forEach(function (n) {
        items.push({ type: "TRANS", mediaType: "video", name: n, detail: "Trans. Vídeo" });
      });
      (catalogData.audioTransitions || []).forEach(function (n) {
        items.push({ type: "TRANS", mediaType: "audio", name: n, detail: "Trans. Áudio" });
      });
    }
    state.searchItems = items;
  }

  function loadAll() {
    Promise.all([
      apiCall("GET", "/api/themes"),
      apiCall("GET", "/api/slots"),
      apiCall("GET", "/api/catalog"),
      apiCall("GET", "/api/presets"),
      apiCall("GET", "/api/macros")
    ]).then(function (results) {
      if (results[0].body && results[0].body.ok) {
        state.themesPayload = results[0].body;
        applyActiveTheme(results[0].body);
      }
      if (results[1].body && results[1].body.ok && results[1].body.slots) {
        state.banks = results[1].body.slots.banks || [];
      }
      var catalog = results[2].body && results[2].body.catalog ? results[2].body.catalog : null;
      var premierePresets = results[2].body && results[2].body.premierePresets ? results[2].body.premierePresets : [];
      var extCmds = results[2].body && results[2].body.externalCommands ? results[2].body.externalCommands : [];
      var presets = results[3].body && results[3].body.presets ? results[3].body.presets.items : [];
      var macros = results[4].body && results[4].body.macros ? results[4].body.macros.items : [];
      buildSearchIndex(catalog, premierePresets, presets, macros, extCmds);
      state.dataLoaded = true;
      renderSlots();
      renderResults();
      syncResize();
    });
  }

  function renderSlots() {
    var grid = document.getElementById("slots-grid");
    var dots = document.getElementById("bank-dots");
    grid.innerHTML = "";
    dots.innerHTML = "";

    var bank = state.banks[state.activeBank] || { name: "Edição", slots: [] };
    var slotFrag = document.createDocumentFragment();
    for (var i = 0; i < 9; i++) {
      (function (idx) {
        var slot = bank.slots[idx] || { code: "SL" + (idx + 1), type: "EMPTY", label: "Livre" };
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ttm-slot" + (slot.type === "EMPTY" ? " ttm-slot-empty" : "");
        btn.title = slot.label + " [" + slot.type + "]";

        var cleanImg = window.TTMThemeEngine.sanitizeAssetPath(slot.bgImage);
        if (cleanImg) {
          var base = isWebView2 ? "https://ttm-user-themes.local" : "";
          btn.style.setProperty("--ttm-slot-custom-bg", window.TTMThemeEngine.buildAssetCssUrl(base, cleanImg));
        }

        var codeSpan = document.createElement("span");
        codeSpan.className = "ttm-slot-code";
        codeSpan.textContent = slot.code || ("S" + (idx + 1));

        var numSpan = document.createElement("span");
        numSpan.className = "ttm-slot-num";
        numSpan.textContent = String(idx + 1);

        btn.appendChild(codeSpan);
        btn.appendChild(numSpan);
        btn.addEventListener("click", function () { triggerSlot(idx); });
        slotFrag.appendChild(btn);
      })(i);
    }
    grid.appendChild(slotFrag);

    var dotFrag = document.createDocumentFragment();
    for (var b = 0; b < 5; b++) {
      (function (bi) {
        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "aug-dot" + (bi === state.activeBank ? " is-active" : "");
        dot.title = (state.banks[bi] && state.banks[bi].name) || ("Banco " + (bi + 1));
        dot.addEventListener("click", function () {
          state.activeBank = bi;
          renderSlots();
        });
        dotFrag.appendChild(dot);
      })(b);
    }
    dots.appendChild(dotFrag);

    setStatus("Banco " + (state.activeBank + 1) + "/5 • " + (bank.name || ("Banco " + (state.activeBank + 1))));
  }

  function changeBank(delta) {
    var len = state.banks.length || 5;
    state.activeBank = (state.activeBank + delta + len) % len;
    renderSlots();
  }

  function appendHighlightedName(parent, text, query) {
    var q = window.TTMSearch.normalizeText(query);
    if (!q) {
      parent.textContent = text;
      return;
    }
    var low = String(text).toLowerCase();
    var idx = low.indexOf(q);
    if (idx === -1) {
      parent.textContent = text;
      return;
    }
    parent.appendChild(document.createTextNode(text.slice(0, idx)));
    var mark = document.createElement("span");
    mark.className = "aug-hl";
    mark.textContent = text.slice(idx, idx + q.length);
    parent.appendChild(mark);
    parent.appendChild(document.createTextNode(text.slice(idx + q.length)));
  }

  function renderResults() {
    var box = document.getElementById("results");
    var q = document.getElementById("search-input").value.trim();
    if (!q) {
      box.style.display = "none";
      box.innerHTML = "";
      state.flatResults = [];
      syncResize();
      return;
    }

    var res = window.TTMSearch.searchCatalog(q, state.searchItems, { maxResults: 18 });
    state.flatResults = res.flat;
    box.style.display = "block";
    box.innerHTML = "";

    if (!res.flat.length) {
      var empty = document.createElement("div");
      empty.style.padding = "10px 12px";
      empty.style.fontSize = "12px";
      empty.className = "ttm-muted";
      empty.textContent = "Nenhum efeito ou preset encontrado para \"" + q + "\".";
      box.appendChild(empty);
      syncResize();
      return;
    }

    if (state.selectedIndex >= res.flat.length) state.selectedIndex = 0;

    var resFrag = document.createDocumentFragment();
    var flatIdx = 0;
    for (var g = 0; g < res.groups.length; g++) {
      var grp = res.groups[g];
      var header = document.createElement("div");
      header.className = "aug-group-title";
      header.textContent = grp.title;
      resFrag.appendChild(header);

      for (var i = 0; i < grp.items.length; i++) {
        (function (item, myIdx) {
          var row = document.createElement("button");
          row.type = "button";
          row.className = "aug-result-item" + (myIdx === state.selectedIndex ? " is-selected" : "");

          var title = document.createElement("span");
          title.style.overflow = "hidden";
          title.style.textOverflow = "ellipsis";
          title.style.whiteSpace = "nowrap";
          appendHighlightedName(title, item.name, q);

          var right = document.createElement("span");
          right.className = "ttm-muted";
          right.style.fontSize = "10.5px";
          right.style.flexShrink = "0";
          right.textContent = item.detail || "";

          row.appendChild(title);
          row.appendChild(right);
          row.addEventListener("click", function () { applyItem(item); });
          resFrag.appendChild(row);
        })(grp.items[i], flatIdx);
        flatIdx++;
      }
    }
    box.appendChild(resFrag);

    var activeRow = box.querySelector(".aug-result-item.is-selected");
    if (activeRow && activeRow.scrollIntoView) {
      activeRow.scrollIntoView({ block: "nearest" });
    }

    syncResize();
  }

  function applyItem(item) {
    if (!item || item.type === "EMPTY") {
      setStatus("Slot vazio — vincule em ⚙.", "ttm-status-warn");
      return;
    }
    var displayName = item.name || item.label || item.code || "item";
    setStatus("Aplicando " + displayName + "...");
    apiCall("POST", "/api/apply", item).then(function (resp) {
      if (resp.body && resp.body.ok) {
        var warnList = (resp.body.data && Array.isArray(resp.body.data.warnings)) ? resp.body.data.warnings : [];
        if (warnList.length > 0) {
          setStatus("✓ Aplicado (" + warnList.length + " aviso(s))", "ttm-status-warn");
          setTimeout(function () { nativeAction("hide"); }, 950);
        } else {
          setStatus("✓ Aplicado: " + displayName, "ttm-status-ok");
          setTimeout(function () { nativeAction("hide"); }, 220);
        }
      } else {
        setStatus("Erro: " + ((resp.body && resp.body.error) || "falha"), "ttm-status-err");
      }
    });
  }

  function triggerSlot(idx) {
    var bank = state.banks[state.activeBank];
    if (!bank || !bank.slots[idx]) return;
    applyItem(bank.slots[idx]);
  }

  function bindDragArea(el, allowInputThreshold) {
    el.addEventListener("mousedown", function (e) {
      if (e.button !== 0) return;
      if (e.target.closest("button")) return;
      if (allowInputThreshold && e.target.id === "search-input") {
        var startX = e.clientX;
        var startY = e.clientY;
        var moved = false;
        function onMove(ev) {
          if (!moved && (Math.abs(ev.clientX - startX) >= 5 || Math.abs(ev.clientY - startY) >= 5)) {
            moved = true;
            cleanup();
            nativeAction("startDrag");
          }
        }
        function cleanup() {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", cleanup);
        }
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", cleanup);
        return;
      }
      nativeAction("startDrag");
    });
  }

  bindDragArea(document.getElementById("drag-row"), true);
  bindDragArea(document.getElementById("drag-footer"), false);

  Array.prototype.forEach.call(document.querySelectorAll("[data-resize]"), function (handle) {
    handle.addEventListener("mousedown", function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      nativeAction("startResize", { edge: handle.getAttribute("data-resize") });
    });
  });

  document.getElementById("btn-prev-bank").addEventListener("click", function () { changeBank(-1); });
  document.getElementById("btn-next-bank").addEventListener("click", function () { changeBank(1); });

  document.getElementById("btn-snap").addEventListener("click", function () {
    setStatus("Exportando snapshot...");
    apiCall("POST", "/api/snapshot", {}).then(function (resp) {
      if (resp.body && resp.body.ok) {
        var extra = resp.body.data.imported ? (" → Bin " + resp.body.data.binName) : "";
        setStatus("📷 Salvo" + extra, "ttm-status-ok");
        setTimeout(function () { nativeAction("hide"); }, 500);
      } else {
        setStatus("Erro snapshot: " + ((resp.body && resp.body.error) || "falha"), "ttm-status-err");
      }
    });
  });

  document.getElementById("btn-preset").addEventListener("click", function () { nativeAction("openManager", { tab: "presets" }); });
  document.getElementById("btn-import").addEventListener("click", function () { nativeAction("openManager", { tab: "presets" }); });
  document.getElementById("btn-settings").addEventListener("click", function () { nativeAction("openManager", { tab: "settings" }); });

  var input = document.getElementById("search-input");
  input.addEventListener("input", function () {
    if (/^[1-9]$/.test(input.value)) {
      var slotIdx = Number(input.value) - 1;
      input.value = "";
      renderResults();
      triggerSlot(slotIdx);
      return;
    }
    state.selectedIndex = 0;
    renderResults();
  });

  input.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      e.preventDefault();
      nativeAction("hide");
      return;
    }
    if (!input.value) {
      if (e.key === "ArrowLeft") { e.preventDefault(); changeBank(-1); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); changeBank(1); return; }
    }
    if (e.key === "ArrowDown" && state.flatResults.length) {
      e.preventDefault();
      state.selectedIndex = (state.selectedIndex + 1) % state.flatResults.length;
      renderResults();
    } else if (e.key === "ArrowUp" && state.flatResults.length) {
      e.preventDefault();
      state.selectedIndex = (state.selectedIndex - 1 + state.flatResults.length) % state.flatResults.length;
      renderResults();
    } else if (e.key === "Enter" && state.flatResults.length) {
      e.preventDefault();
      applyItem(state.flatResults[state.selectedIndex]);
    }
  });

  if (!isWebView2) {
    state.banks = [
      { name: "Edição", slots: [
        { code: "BPR", type: "FX", label: "Blur" },
        { code: "DRP", type: "FX", label: "Drop Shadow" },
        { code: "TRN", type: "FX", label: "Transform" },
        { code: "CRP", type: "FX", label: "Crop" },
        { code: "GLW", type: "FX", label: "VR Glow" },
        { code: "SHP", type: "FX", label: "Unsharp Mask" },
        { code: "LUM", type: "FX", label: "Lumetri Color" },
        { code: "CRS", type: "TRANS", label: "Cross Dissolve" },
        { code: "ADJ", type: "MACRO", label: "Adj + Blur" }
      ]},
      { name: "Cor", slots: [] },
      { name: "Áudio", slots: [] },
      { name: "Movimento", slots: [] },
      { name: "Custom", slots: [] }
    ];
    renderSlots();
  } else {
    loadAll();
  }
})();
