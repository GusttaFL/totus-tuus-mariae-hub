(function () {
  "use strict";

  var isWebView2 = Boolean(window.chrome && window.chrome.webview);
  var pending = {};
  var reqCounter = 0;

  var state = {
    banks: [],
    activeBank: 0,
    slotPage: 0,
    slotRows: 1,
    undoArmed: false,
    lastWheelAtMs: 0,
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

  function syncUndoButton(armed) {
    state.undoArmed = Boolean(armed);
    var undoBtn = document.getElementById("btn-undo");
    if (undoBtn) {
      undoBtn.style.display = state.undoArmed ? "inline-flex" : "none";
    }
  }

  function getSlotsPerPage() {
    return (state.slotRows === 2 ? 2 : 1) * 9;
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
        clearTimeout(hideTimer);
        clearTimeout(digitTimer);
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
      } else if (msg.event === "undoState") {
        syncUndoButton(Boolean(msg.armed));
      } else if (msg.event === "resized") {
        if (typeof msg.width === "number") {
          apiCall("POST", "/api/config", { overlayWidth: msg.width });
        }
        if (typeof msg.height === "number" && !state.flatResults.length) {
          var curBank = state.banks[state.activeBank] || { slots: [] };
          var bankSlotCount = (curBank && Array.isArray(curBank.slots)) ? curBank.slots.length : 0;
          var nextRows = state.slotRows;
          if (msg.height >= 164 && bankSlotCount > 9) {
            nextRows = 2;
          } else if (msg.height < 156) {
            nextRows = 1;
          }
          if (nextRows !== state.slotRows) {
            state.slotRows = nextRows;
            state.slotPage = 0;
            renderSlots();
          }
        }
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

  function applyLoadedData(themes, slots, catalog, premierePresets, extCmds, presets, macros) {
    if (themes && themes.ok) {
      state.themesPayload = themes;
      applyActiveTheme(themes);
    }
    if (slots && slots.banks) {
      state.banks = slots.banks || [];
    }
    buildSearchIndex(catalog || null, premierePresets || [], presets || [], macros || [], extCmds || []);
    state.dataLoaded = true;
    renderSlots();
    renderResults();
    syncResize();
  }

  function loadAll() {
    apiCall("GET", "/api/bootstrap").then(function (resp) {
      var b = resp && resp.body;
      if (b && b.ok && b.slots && b.themes) {
        if (typeof b.undoArmedCount === "number") {
          syncUndoButton(b.undoArmedCount > 0);
        }
        applyLoadedData(
          b.themes,
          b.slots,
          b.catalog,
          b.premierePresets,
          b.externalCommands,
          b.presets && b.presets.items,
          b.macros && b.macros.items
        );
        return;
      }
      Promise.all([
        apiCall("GET", "/api/themes"),
        apiCall("GET", "/api/slots"),
        apiCall("GET", "/api/catalog"),
        apiCall("GET", "/api/presets"),
        apiCall("GET", "/api/macros")
      ]).then(function (results) {
        applyLoadedData(
          results[0].body,
          results[1].body && results[1].body.ok ? results[1].body.slots : null,
          results[2].body && results[2].body.catalog ? results[2].body.catalog : null,
          results[2].body && results[2].body.premierePresets ? results[2].body.premierePresets : [],
          results[2].body && results[2].body.externalCommands ? results[2].body.externalCommands : [],
          results[3].body && results[3].body.presets ? results[3].body.presets.items : [],
          results[4].body && results[4].body.macros ? results[4].body.macros.items : []
        );
      });
    });
  }

  function getBankPageCount(bank) {
    var count = (bank && Array.isArray(bank.slots)) ? bank.slots.length : 9;
    return Math.max(1, Math.ceil(count / getSlotsPerPage()));
  }

  function renderSlots() {
    var grid = document.getElementById("slots-grid");
    var dots = document.getElementById("bank-dots");
    grid.innerHTML = "";
    dots.innerHTML = "";

    var totalBanks = state.banks.length || 1;
    if (state.activeBank >= totalBanks) state.activeBank = 0;
    if (state.activeBank < 0) state.activeBank = 0;

    var bank = state.banks[state.activeBank] || { name: "Edição", slots: [] };
    var bankSlotCount = Array.isArray(bank.slots) ? bank.slots.length : 0;
    var effectiveRows = (state.slotRows === 2 && bankSlotCount > 9) ? 2 : 1;
    var perPage = effectiveRows * 9;
    if (grid.classList && grid.classList.toggle) {
      grid.classList.toggle("is-two-rows", effectiveRows === 2);
    }
    var totalPages = Math.max(1, Math.ceil((bankSlotCount || 9) / perPage));
    if (state.slotPage >= totalPages) state.slotPage = totalPages - 1;
    if (state.slotPage < 0) state.slotPage = 0;

    var pageStart = state.slotPage * perPage;
    var slotFrag = document.createDocumentFragment();
    for (var i = 0; i < perPage; i++) {
      (function (visIdx, absIdx) {
        var realSlot = (bank.slots && bank.slots[absIdx]) || null;
        var slot = realSlot || { code: "—", type: "EMPTY", label: "Livre" };
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ttm-slot" + ((!realSlot || slot.type === "EMPTY") ? " ttm-slot-empty" : "");
        btn.disabled = !realSlot;
        btn.title = realSlot ? ((slot.label || slot.code) + " [" + slot.type + "]") : "Sem slot nesta posição";

        var cleanImg = realSlot ? window.TTMThemeEngine.sanitizeAssetPath(slot.bgImage) : null;
        if (cleanImg) {
          var base = isWebView2 ? "https://ttm-user-themes.local" : "";
          btn.style.setProperty("--ttm-slot-custom-bg", window.TTMThemeEngine.buildAssetCssUrl(base, cleanImg));
        }

        var codeSpan = document.createElement("span");
        codeSpan.className = "ttm-slot-code";
        codeSpan.textContent = realSlot ? (slot.code || ("S" + (absIdx + 1))) : "";

        var numSpan = document.createElement("span");
        numSpan.className = "ttm-slot-num";
        numSpan.textContent = realSlot ? String(visIdx + 1) : "";

        btn.appendChild(codeSpan);
        btn.appendChild(numSpan);
        if (realSlot) {
          btn.addEventListener("click", function () { triggerSlot(absIdx); });
        }
        slotFrag.appendChild(btn);
      })(i, pageStart + i);
    }
    grid.appendChild(slotFrag);

    var dotFrag = document.createDocumentFragment();
    for (var b = 0; b < totalBanks; b++) {
      (function (bi) {
        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "aug-dot" + (bi === state.activeBank ? " is-active" : "");
        dot.title = (state.banks[bi] && state.banks[bi].name) || ("Banco " + (bi + 1));
        dot.addEventListener("click", function () {
          state.activeBank = bi;
          state.slotPage = 0;
          renderSlots();
        });
        dotFrag.appendChild(dot);
      })(b);
    }
    dots.appendChild(dotFrag);

    var pageSuffix = totalPages > 1 ? (" • Pág " + (state.slotPage + 1) + "/" + totalPages) : "";
    setStatus("Banco " + (state.activeBank + 1) + "/" + totalBanks + " • " + (bank.name || ("Banco " + (state.activeBank + 1))) + pageSuffix);
  }

  function stepSlotView(delta) {
    var totalBanks = state.banks.length || 1;
    if (!state.banks.length) return;
    var curBank = state.banks[state.activeBank] || { slots: [] };
    var curPages = getBankPageCount(curBank);
    if (delta > 0) {
      if (state.slotPage + 1 < curPages) {
        state.slotPage++;
      } else {
        state.activeBank = (state.activeBank + 1) % totalBanks;
        state.slotPage = 0;
      }
    } else if (delta < 0) {
      if (state.slotPage > 0) {
        state.slotPage--;
      } else {
        state.activeBank = (state.activeBank - 1 + totalBanks) % totalBanks;
        state.slotPage = getBankPageCount(state.banks[state.activeBank]) - 1;
      }
    }
    renderSlots();
  }

  function changeBank(delta) {
    stepSlotView(delta);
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

  // Um só fechamento agendado por vez: um antigo não pode esconder a barra que o usuário acabou de reabrir
  function scheduleHide(ms) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () { nativeAction("hide"); }, ms);
  }

  function applyItem(item) {
    if (applying) return;
    if (!item || item.type === "EMPTY") {
      setStatus("Slot vazio — vincule em ⚙.", "ttm-status-warn");
      return;
    }
    var displayName = item.name || item.label || item.code || "item";
    setStatus("Aplicando " + displayName + "...");
    applying = true;
    // Se o Premiere não responder (janela aberta nele), a barra não fica presa
    var release = setTimeout(function () { applying = false; }, 15000);
    apiCall("POST", "/api/apply", item).then(function (resp) {
      clearTimeout(release);
      applying = false;
      if (resp.body && resp.body.ok) {
        var warnList = (resp.body.data && Array.isArray(resp.body.data.warnings)) ? resp.body.data.warnings : [];
        if (warnList.length > 0) {
          setStatus("Aplicado com aviso: " + warnList[0], "ttm-status-warn");
          scheduleHide(2600);
        } else if (resp.body.data && resp.body.data.simplifiedCurves > 0 && !curveHintShown) {
          curveHintShown = true;
          setStatus("Aplicado, mas alguma curva ficou simplificada (veja o Motor TTM no HUB).", "ttm-status-ok");
          scheduleHide(3200);
        } else {
          setStatus("✓ Aplicado: " + displayName, "ttm-status-ok");
          scheduleHide(220);
        }
      } else {
        setStatus("Erro: " + ((resp.body && resp.body.error) || "falha"), "ttm-status-err");
      }
    });
  }

  var curveHintShown = false;
  var applying = false;
  var hideTimer = null;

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

  document.getElementById("btn-prev-bank").addEventListener("click", function () { stepSlotView(-1); });
  document.getElementById("btn-next-bank").addEventListener("click", function () { stepSlotView(1); });

  function onSlotsWheel(ev) {
    if (!ev || (!ev.deltaY && !ev.deltaX)) return;
    if (ev.preventDefault) ev.preventDefault();
    var now = Date.now();
    if (now - state.lastWheelAtMs < 65) return;
    state.lastWheelAtMs = now;
    var delta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
    stepSlotView(delta > 0 ? 1 : -1);
  }
  var slotBarEl = document.querySelector(".aug-slot-bar");
  var dragFooterEl = document.getElementById("drag-footer");
  if (slotBarEl && slotBarEl.addEventListener) slotBarEl.addEventListener("wheel", onSlotsWheel, { passive: false });
  if (dragFooterEl && dragFooterEl.addEventListener) dragFooterEl.addEventListener("wheel", onSlotsWheel, { passive: false });

  var undoBtnEl = document.getElementById("btn-undo");
  if (undoBtnEl) {
    undoBtnEl.addEventListener("click", function () {
      setStatus("Desfazendo...");
      apiCall("POST", "/api/undo", {}).then(function (resp) {
        if (resp && resp.body && resp.body.ok) {
          var remaining = (resp.body.data && typeof resp.body.data.remainingUndoCount === "number")
            ? resp.body.data.remainingUndoCount
            : 0;
          syncUndoButton(remaining > 0);
          var uName = (resp.body.data && resp.body.data.undoneName) || "ação";
          setStatus("Desfeito: " + uName, "ttm-status-ok");
        } else {
          syncUndoButton(false);
          setStatus((resp && resp.body && resp.body.error) || "Nada para desfazer.", "ttm-status-warn");
        }
      });
    });
  }

  document.getElementById("btn-snap").addEventListener("click", function () {
    setStatus("Exportando snapshot...");
    apiCall("POST", "/api/snapshot", {}).then(function (resp) {
      if (resp.body && resp.body.ok) {
        var extra = resp.body.data.imported ? (" → Bin " + resp.body.data.binName) : "";
        setStatus("Snapshot salvo" + extra, "ttm-status-ok");
        scheduleHide(500);
      } else {
        setStatus("Erro snapshot: " + ((resp.body && resp.body.error) || "falha"), "ttm-status-err");
      }
    });
  });

  document.getElementById("btn-preset").addEventListener("click", function () { nativeAction("openManager", { tab: "presets" }); });
  document.getElementById("btn-import").addEventListener("click", function () { nativeAction("openManager", { tab: "presets" }); });
  document.getElementById("btn-settings").addEventListener("click", function () { nativeAction("openManager", { tab: "slots" }); });

  var input = document.getElementById("search-input");
  var digitTimer = null;

  function fireDigitSlot() {
    if (!/^[1-9]$/.test(input.value)) return;
    var slotIdx = (state.slotPage * getSlotsPerPage()) + (Number(input.value) - 1);
    input.value = "";
    renderResults();
    triggerSlot(slotIdx);
  }

  // Há efeitos que começam com número (3D Glasses, 4-Color Gradient): só nesses dígitos espera
  // um instante para saber se a pessoa está digitando um nome ou chamando o slot
  function someNameStartsWith(digit) {
    for (var i = 0; i < state.searchItems.length; i++) {
      if (String(state.searchItems[i].name || "").charAt(0) === digit) return true;
    }
    return false;
  }

  input.addEventListener("input", function () {
    clearTimeout(digitTimer);
    if (/^[1-9]$/.test(input.value)) {
      if (someNameStartsWith(input.value)) digitTimer = setTimeout(fireDigitSlot, 350);
      else fireDigitSlot();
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
      if (e.repeat) return; // Enter segurado aplicava o efeito várias vezes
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
