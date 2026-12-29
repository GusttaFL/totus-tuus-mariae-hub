(function () {
  "use strict";

  var cepRequire = (typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function")
    ? window.cep_node.require
    : ((typeof window !== "undefined" && typeof window.require === "function") ? window.require : require);

  var fs = cepRequire("fs");
  var path = cepRequire("path");
  var os = cepRequire("os");

  var PLUGIN_ID = "com.totustuusmariae.caecilia";

  function writeBootError(err) {
    try {
      var appData = process.env.APPDATA || path.join(os.homedir(), ".totus-tuus-mariae-hub");
      var logDir = path.join(appData, "TotusTuusMariaeHub", "logs");
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      var logFile = path.join(logDir, "caecilia-boot-error.log");
      var msg = (err && (err.stack || err.message)) || String(err);
      fs.appendFileSync(logFile, new Date().toISOString() + " [BOOT ERROR] " + msg + "\n", "utf8");
    } catch (_e) {}
  }

  function getExtensionRoot() {
    try {
      if (typeof window !== "undefined" && window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        var raw = String(window.__adobe_cep__.getSystemPath("extension") || "");
        if (raw) {
          var cleaned = raw.replace(/^file:\/\//i, "");
          if (/^\/[a-zA-Z]:/.test(cleaned)) cleaned = cleaned.slice(1);
          try { cleaned = decodeURIComponent(cleaned); } catch (_d) {}
          cleaned = path.normalize(cleaned);
          if (fs.existsSync(cleaned)) return cleaned;
        }
      }
    } catch (_e) {}
    return path.resolve(__dirname, "..", "..");
  }

  function createCepEvent(type, dataObj) {
    return {
      type: String(type),
      scope: "APPLICATION",
      appId: "PPRO",
      extensionId: PLUGIN_ID + ".bg",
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

  try {
    var pluginRoot = getExtensionRoot();
    var core = cepRequire(path.join(pluginRoot, "lib", "core-bridge"));
    var storeMod = cepRequire(path.join(pluginRoot, "lib", "caecilia-store.js"));
    var secMod = cepRequire(path.join(pluginRoot, "lib", "source-security.js"));
    var optMod = cepRequire(path.join(pluginRoot, "lib", "storage-optimizer.js"));

    var STORE = storeMod.createCaeciliaStore({ core: core });
    var LOGGER = core.createLogger({
      logFile: path.join(STORE.logsDir, "caecilia.log"),
      maxEntries: 200
    });
    var WATCHDOG = secMod.createSourceWatchdog({
      store: STORE,
      onUpdate: function (summary) {
        dispatchCepEvent(PLUGIN_ID + ".watchdogUpdated", { summary: summary.counts });
      }
    });

    var boundCmdListeners = {};
    var watchdogTimer = null;
    var cleanupMediumTimer = null;
    var cleanupLongTimer = null;

    function runStorageCleanup(tier) {
      var cfg = STORE.getConfig();
      if (cfg.autoOptimizeStorage === false) return;
      try {
        var res = optMod.runStorageOptimization(STORE, { tier: tier });
        if (res && (res.bytesFreed > 0 || res.filesRemoved > 0 || res.entriesPruned > 0 || res.rotatedLogs > 0)) {
          LOGGER.info("Otimização automática de armazenamento (" + tier + ")", res);
          dispatchCepEvent(PLUGIN_ID + ".storageOptimized", res);
        }
      } catch (e) {
        LOGGER.warn("Erro na otimização automática de armazenamento", e && e.message);
      }
    }

    function scheduleStorageCleanup() {
      if (cleanupMediumTimer) clearInterval(cleanupMediumTimer);
      if (cleanupLongTimer) clearInterval(cleanupLongTimer);
      cleanupMediumTimer = setInterval(function () { runStorageCleanup("medium"); }, 30 * 60 * 1000);
      cleanupLongTimer = setInterval(function () { runStorageCleanup("long"); }, 24 * 60 * 60 * 1000);
    }

    function openPanelWithAction(action, extra) {
      // Delay briefly so Augustinus WebView2 overlay finishes hiding and Premiere regains clean OS focus
      // (prevents High-DPI detached/blank viewport window bug in CEP 12).
      setTimeout(function () {
        try {
          if (window.__adobe_cep__) {
            window.__adobe_cep__.requestOpenExtension(PLUGIN_ID + ".panel", "");
          }
        } catch (e) {
          LOGGER.warn("Falha ao abrir painel Caecilia", e.message);
        }
        if (action) {
          setTimeout(function () {
            dispatchCepEvent(PLUGIN_ID + ".panelAction", Object.assign({ action: action }, extra || {}));
          }, 850);
        }
      }, 320);
    }

    function runPeriodicWatchdog() {
      var cfg = STORE.getConfig();
      var enabledIds = [];
      var keys = Object.keys(cfg.enabledProviders || {});
      for (var i = 0; i < keys.length; i++) {
        if (cfg.enabledProviders[keys[i]]) enabledIds.push(keys[i]);
      }
      if (!enabledIds.length) return;
      WATCHDOG.probeAllProviders(enabledIds).then(function (res) {
        if (res && res.summary && res.summary.counts && res.summary.counts.quarantined > 0) {
          LOGGER.warn("Watchdog detectou fonte(s) em quarentena", res.summary.counts);
        }
      }).catch(function (err) {
        LOGGER.warn("Erro na varredura do Watchdog", err && err.message);
      });
    }

    function handleHubCommand(cmdId) {
      if (cmdId === "open-panel") {
        openPanelWithAction("");
        return;
      }
      if (cmdId === "ai-suggest-playhead") {
        openPanelWithAction("ai-playhead");
        return;
      }
      if (cmdId === "copy-project-credits") {
        openPanelWithAction("copy-credits");
        return;
      }
      if (cmdId === "run-security-audit") {
        openPanelWithAction("run-watchdog");
        runPeriodicWatchdog();
        return;
      }
      if (cmdId.indexOf("search-") === 0) {
        var searchId = cmdId.slice("search-".length);
        var fav = STORE.getFavorites();
        for (var i = 0; i < fav.searches.length; i++) {
          if (fav.searches[i] && fav.searches[i].id === searchId) {
            openPanelWithAction("run-search", { query: fav.searches[i].query, category: fav.searches[i].category });
            return;
          }
        }
      }
    }

    function bindCommandListeners(commands) {
      if (typeof window === "undefined" || !window.__adobe_cep__) return;
      for (var i = 0; i < commands.length; i++) {
        (function (cmdId) {
          var eventName = "com.totustuusmariae.hub.cmd." + PLUGIN_ID + "." + cmdId;
          if (boundCmdListeners[eventName]) return;
          boundCmdListeners[eventName] = true;
          window.__adobe_cep__.addEventListener(eventName, function () {
            handleHubCommand(cmdId);
          });
        })(commands[i].id);
      }
    }

    function registerOnHubBus() {
      var payload = STORE.buildHubBusPayload();
      bindCommandListeners(payload.commands || []);
      dispatchCepEvent("com.totustuusmariae.hub.register", payload);
      LOGGER.info("Caecilia registrado no HUB Bus (" + payload.commands.length + " comandos).");
    }

    function scheduleWatchdog() {
      if (watchdogTimer) clearInterval(watchdogTimer);
      var cfg = STORE.getConfig();
      var intervalMs = Math.max(60 * 60 * 1000, Number(cfg.watchdogIntervalHours || 12) * 60 * 60 * 1000);
      watchdogTimer = setInterval(runPeriodicWatchdog, intervalMs);
    }

    function boot() {
      if (typeof window !== "undefined" && window.__adobe_cep__) {
        window.__adobe_cep__.addEventListener("com.totustuusmariae.augustinus.bg.ready", function () {
          registerOnHubBus();
        });
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".favoritesUpdated", function () {
          registerOnHubBus();
        });
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".requestHubRegister", function () {
          registerOnHubBus();
        });
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".configUpdated", function () {
          scheduleWatchdog();
          scheduleStorageCleanup();
        });
      }

      registerOnHubBus();
      setTimeout(registerOnHubBus, 1500);
      scheduleWatchdog();
      scheduleStorageCleanup();

      // Run initial Watchdog probe only if last full check is older than watchdogIntervalHours
      var st = STORE.getWatchdogState();
      var cfg = STORE.getConfig();
      var lastTs = st.lastFullCheckAt ? Date.parse(st.lastFullCheckAt) : 0;
      var ageMs = Date.now() - (isFinite(lastTs) ? lastTs : 0);
      if (ageMs > (cfg.watchdogIntervalHours || 12) * 60 * 60 * 1000) {
        setTimeout(runPeriodicWatchdog, 6000);
      }

      // Deferred non-blocking automatic storage cleanup (medium every boot, long every >24h)
      if (cfg.autoOptimizeStorage !== false) {
        setTimeout(function () {
          var sMeta = STORE.getStorageMeta();
          var lastLong = sMeta.lastLongCleanupAt ? Date.parse(sMeta.lastLongCleanupAt) : 0;
          var longDue = (Date.now() - (isFinite(lastLong) ? lastLong : 0)) >= 24 * 60 * 60 * 1000;
          runStorageCleanup(longDue ? "all" : "medium");
        }, 15000);
      }

      window.addEventListener("beforeunload", function () {
        if (watchdogTimer) clearInterval(watchdogTimer);
        if (cleanupMediumTimer) clearInterval(cleanupMediumTimer);
        if (cleanupLongTimer) clearInterval(cleanupLongTimer);
        dispatchCepEvent("com.totustuusmariae.hub.unregister", { pluginId: PLUGIN_ID });
      });
    }

    boot();
  } catch (fatalErr) {
    writeBootError(fatalErr);
  }
})();
