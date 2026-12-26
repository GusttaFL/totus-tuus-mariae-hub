(function () {
  "use strict";

  var cepRequire = (typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function")
    ? window.cep_node.require
    : ((typeof window !== "undefined" && typeof window.require === "function") ? window.require : require);

  var fs = cepRequire("fs");
  var path = cepRequire("path");
  var os = cepRequire("os");
  var cp = cepRequire("child_process");

  function writeBootError(err) {
    try {
      var appData = process.env.APPDATA || path.join(os.homedir(), ".totus-tuus-mariae-hub");
      var logDir = path.join(appData, "TotusTuusMariaeHub", "logs");
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      var logFile = path.join(logDir, "augustinus-boot-error.log");
      var msg = (err && (err.stack || err.message)) || String(err);
      fs.appendFileSync(logFile, new Date().toISOString() + " [BOOT ERROR] " + msg + "\n", "utf8");
    } catch (_e) {
      // swallow secondary logging failures
    }
  }

  function getExtensionRoot() {
    try {
      if (typeof window !== "undefined" && window.__adobe_cep__ && typeof window.__adobe_cep__.getSystemPath === "function") {
        var raw = String(window.__adobe_cep__.getSystemPath("extension") || "");
        if (raw) {
          var cleaned = raw.replace(/^file:\/\//i, "");
          if (/^\/[a-zA-Z]:/.test(cleaned)) {
            cleaned = cleaned.slice(1);
          }
          try { cleaned = decodeURIComponent(cleaned); } catch (_d) {}
          cleaned = path.normalize(cleaned);
          if (fs.existsSync(cleaned)) return cleaned;
        }
      }
    } catch (_e) {}
    return path.resolve(__dirname, "..", "..");
  }

  function createCepEvent(type, dataObj, extensionId) {
    return {
      type: String(type),
      scope: "APPLICATION",
      appId: "PPRO",
      extensionId: extensionId,
      data: JSON.stringify(dataObj || {})
    };
  }

  try {
    var PLUGIN_ID = "com.totustuusmariae.augustinus";
    var pluginRoot = getExtensionRoot();

    var core = cepRequire(path.join(pluginRoot, "lib", "core-bridge"));
    var themeEngine = cepRequire(path.join(pluginRoot, "client", "shared", "theme-engine", "theme-engine.js"));

    var STORAGE = core.createStorage({ pluginId: PLUGIN_ID });
    var LOGGER = core.createLogger({
      logFile: path.join(STORAGE.logsDir, "augustinus.log"),
      maxEntries: 250
    });
    var HUB_BUS = core.createHubBus();

    var builtInThemesDir = path.join(pluginRoot, "client", "shared", "theme-engine", "themes");
    var overlayBinPath = path.join(pluginRoot, "bin", "AugustinusOverlay.exe");
    var uiDir = path.join(pluginRoot, "client");
    var hostJson2Path = path.join(pluginRoot, "host", "json2.jsx");
    var hostPproPath = path.join(pluginRoot, "host", "PPRO.jsx");

    var cachedCatalog = {
      videoEffects: [],
      audioEffects: [],
      videoTransitions: [],
      audioTransitions: [],
      totalCount: 0,
      updatedAt: null
    };
    var premierePresetsCache = {
      filePath: "",
      mtimeMs: 0,
      fullItems: [],
      summaryItems: []
    };

    var overlayProc = null;
    var overlayStatus = "stopped"; // stopped | starting | running | missing_binary | error
    var serverHandle = null;
    var runtimeInfo = null;
    var hostLoadedChecked = false;
    var undoArmedCount = 0;

    function getVisiblePremierePresets(pproPresets) {
      var list = (pproPresets && Array.isArray(pproPresets.summaryItems)) ? pproPresets.summaryItems : [];
      var cfg = STORAGE.getConfig() || {};
      var hidden = Array.isArray(cfg.hiddenPremierePresets) ? cfg.hiddenPremierePresets : [];
      if (!hidden.length) {
        return { visible: list, hiddenCount: 0 };
      }
      var hiddenMap = {};
      for (var hi = 0; hi < hidden.length; hi++) {
        hiddenMap[String(hidden[hi])] = true;
      }
      var visible = [];
      var hiddenCount = 0;
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item) continue;
        if (hiddenMap[String(item.id || "")] || hiddenMap[String(item.name || "")]) {
          hiddenCount++;
        } else {
          visible.push(item);
        }
      }
      return { visible: visible, hiddenCount: hiddenCount };
    }

    function wrapApplyForUndo(promise) {
      return Promise.resolve(promise).then(function (res) {
        if (res && res.ok) {
          undoArmedCount = Math.min(15, undoArmedCount + 1);
          var curCfg = STORAGE.getConfig() || {};
          if (curCfg.smartPremiereUndo !== false) {
            notifyOverlay("ARM_UNDO");
          }
        }
        return res;
      });
    }

    function escapeExtendScriptPath(p) {
      return String(p || "").replace(/\\/g, "/").replace(/"/g, "\\\"");
    }

    function ensureHostLoaded() {
      if (hostLoadedChecked) return Promise.resolve(true);
      return new Promise(function (resolve) {
        if (typeof window === "undefined" || !window.__adobe_cep__) {
          return resolve(false);
        }
        window.__adobe_cep__.evalScript("typeof $._TTM_AUGUSTINUS === \"object\"", function (res) {
          if (res === "true") {
            hostLoadedChecked = true;
            return resolve(true);
          }
          var loaderScript = "(function(){try{if(typeof JSON!=='object'){$.evalFile(\"" +
            escapeExtendScriptPath(hostJson2Path) +
            "\");}$.evalFile(\"" +
            escapeExtendScriptPath(hostPproPath) +
            "\");return typeof $._TTM_AUGUSTINUS==='object'?'ok':'missing';}catch(e){return 'err:'+e.message;}})()";
          window.__adobe_cep__.evalScript(loaderScript, function (loadRes) {
            if (loadRes === "ok") {
              hostLoadedChecked = true;
              LOGGER.info("Host ExtendScript (PPRO.jsx) carregado via fallback.");
              return resolve(true);
            }
            LOGGER.warn("Falha ao carregar PPRO.jsx via fallback", String(loadRes));
            resolve(false);
          });
        });
      });
    }

    function evalHostFunction(fnName, payloadObj) {
      return ensureHostLoaded().then(function () {
        return new Promise(function (resolve) {
          if (typeof window === "undefined" || !window.__adobe_cep__) {
            return resolve({ ok: false, error: "Premiere Pro CEP não está ativo neste contexto." });
          }
          var safeFn = String(fnName || "").replace(/[^a-zA-Z0-9_]/g, "");
          if (!safeFn) return resolve({ ok: false, error: "Nome de função host inválido." });
          var call;
          if (payloadObj !== undefined) {
            var jsonStr = JSON.stringify(payloadObj);
            var escaped = jsonStr
              .replace(/\\/g, "\\\\")
              .replace(/'/g, "\\'")
              .replace(/\r/g, "\\r")
              .replace(/\n/g, "\\n");
            call = "$._TTM_AUGUSTINUS." + safeFn + "('" + escaped + "')";
          } else {
            call = "$._TTM_AUGUSTINUS." + safeFn + "()";
          }

          window.__adobe_cep__.evalScript(call, function (result) {
            if (!result || result === "EvalScript error.") {
              return resolve({ ok: false, error: "Erro ao executar ExtendScript: " + String(result) });
            }
            try {
              resolve(JSON.parse(result));
            } catch (_e) {
              resolve({ ok: false, error: "Resposta inválida do host: " + String(result) });
            }
          });
        });
      });
    }

    function dispatchCepEvent(type, dataObj) {
      try {
        if (!window.__adobe_cep__) return;
        window.__adobe_cep__.dispatchEvent(createCepEvent(type, dataObj, PLUGIN_ID + ".bg"));
      } catch (e) {
        LOGGER.warn("Falha ao despachar evento CEP " + type, e.message);
      }
    }

    function requestOpenPanel() {
      try {
        if (window.__adobe_cep__) {
          window.__adobe_cep__.requestOpenExtension(PLUGIN_ID + ".panel", "");
        }
      } catch (e) {
        LOGGER.warn("Não foi possível abrir o painel Augustinus", e.message);
      }
    }

    function listThemesFromDir(dirPath, sourceTag) {
      var out = [];
      if (!fs.existsSync(dirPath)) return out;
      var entries;
      try {
        entries = fs.readdirSync(dirPath);
      } catch (_e) {
        return out;
      }
      for (var i = 0; i < entries.length; i++) {
        var id = themeEngine.sanitizeThemeId(entries[i]);
        if (!id) continue;
        var themeFolder = path.join(dirPath, id);
        var jsonPath = path.join(themeFolder, "theme.json");
        if (!fs.existsSync(jsonPath)) continue;
        try {
          var parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
          var hasCss = fs.existsSync(path.join(themeFolder, "theme.css"));
          out.push({
            id: id,
            name: parsed.name || id,
            author: parsed.author || "Custom",
            version: parsed.version || "1.0.0",
            description: parsed.description || "",
            source: sourceTag,
            hasCss: hasCss,
            tokens: themeEngine.mergeThemeTokens(parsed, null)
          });
        } catch (e) {
          LOGGER.warn("Tema inválido ignorado: " + id, e.message);
        }
      }
      return out;
    }

    var builtInThemesCache = null;
    var userThemesCache = { items: [], checkedAtMs: 0 };
    var USER_THEMES_TTL_MS = 5000;
    var liveLabelsCache = { labels: null, source: "default", checkedAtMs: 0 };
    var LIVE_LABELS_TTL_MS = 10000;

    function getThemesPayload() {
      if (!builtInThemesCache) {
        builtInThemesCache = listThemesFromDir(builtInThemesDir, "builtin");
      }
      var now = Date.now();
      if ((now - userThemesCache.checkedAtMs) >= USER_THEMES_TTL_MS) {
        userThemesCache = {
          items: listThemesFromDir(STORAGE.userThemesDir, "user"),
          checkedAtMs: now
        };
      }
      var hubCfg = STORAGE.getHubConfig();
      return {
        ok: true,
        activeTheme: hubCfg.activeTheme || "christ-is-king",
        themeOverrides: hubCfg.themeOverrides || {},
        userThemesDir: STORAGE.userThemesDir,
        themes: builtInThemesCache.concat(userThemesCache.items)
      };
    }

    function notifyOverlay(cmd) {
      if (overlayProc && overlayProc.stdin && !overlayProc.stdin.destroyed) {
        try {
          overlayProc.stdin.write(cmd + "\n");
          return true;
        } catch (e) {
          LOGGER.warn("Falha ao enviar comando ao overlay", e.message);
        }
      }
      return false;
    }

    function killProcessTree(pid) {
      return new Promise(function (resolve) {
        if (!pid) return resolve();
        if (process.platform === "win32") {
          var killer = cp.spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore"
          });
          killer.on("error", function () { resolve(); });
          killer.on("close", function () { resolve(); });
        } else {
          try { process.kill(pid, "SIGTERM"); } catch (_e) {}
          resolve();
        }
      });
    }

    function stopOverlay() {
      if (!overlayProc) {
        overlayStatus = "stopped";
        return Promise.resolve();
      }
      var proc = overlayProc;
      overlayProc = null;
      overlayStatus = "stopped";
      try {
        if (proc.stdin && !proc.stdin.destroyed) proc.stdin.write("QUIT\n");
      } catch (_e) {}
      return killProcessTree(proc.pid);
    }

    function startOverlay() {
      if (!fs.existsSync(overlayBinPath)) {
        overlayStatus = "missing_binary";
        LOGGER.warn("Binário AugustinusOverlay.exe não encontrado em " + overlayBinPath);
        return Promise.resolve({ ok: false, status: overlayStatus });
      }
      if (!runtimeInfo) {
        return Promise.resolve({ ok: false, status: "stopped" });
      }

      return stopOverlay().then(function () {
        overlayStatus = "starting";
        var cfg = STORAGE.getConfig();
        var startupPayload = {
          port: runtimeInfo.port,
          token: runtimeInfo.token,
          parentPid: process.pid,
          uiDir: uiDir,
          themesDir: builtInThemesDir,
          userThemesDir: STORAGE.userThemesDir,
          hotkey: cfg.hotkey || "Ctrl+Space",
          onlyWhenPremiereFocused: cfg.onlyWhenPremiereFocused !== false,
          positionMode: cfg.positionMode || "cursor",
          overlayWidth: typeof cfg.overlayWidth === "number" ? cfg.overlayWidth : 612,
          startVisible: false,
          keepManagerOnTop: cfg.keepManagerOnTop !== false,
          smartPremiereUndo: cfg.smartPremiereUndo !== false,
          keybinds: STORAGE.getKeybinds()
        };

        var childEnv = core.sanitizeChildEnv(process.env);
        var proc;
        try {
          proc = cp.spawn(overlayBinPath, [], {
            env: childEnv,
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"]
          });
        } catch (e) {
          overlayStatus = "error";
          LOGGER.error("Falha ao iniciar overlay", e.message);
          return { ok: false, status: overlayStatus, error: e.message };
        }

        overlayProc = proc;

        proc.on("error", function (err) {
          overlayStatus = "error";
          LOGGER.error("Erro no processo overlay", err.message);
        });

        if (proc.stdin) {
          proc.stdin.on("error", function (err) {
            LOGGER.warn("Erro no stdin do overlay", err.message);
          });
        }

        // Continuously drain stdout and stderr to prevent Windows pipe deadlocks
        var stdoutBuf = "";
        if (proc.stdout) {
          proc.stdout.on("data", function (chunk) {
            stdoutBuf += chunk.toString("utf8");
            var lines = stdoutBuf.split(/\r?\n/);
            stdoutBuf = lines.pop();
            for (var i = 0; i < lines.length; i++) {
              var line = lines[i].trim();
              if (!line) continue;
              try {
                var evt = JSON.parse(line);
                if (evt.event === "ready") {
                  overlayStatus = "running";
                  LOGGER.info("Overlay nativo pronto (" + (cfg.hotkey || "Ctrl+Space") + ")");
                } else if (evt.event === "openPanel") {
                  requestOpenPanel();
                }
              } catch (_e) {
                LOGGER.info("[overlay] " + line);
              }
            }
          });
        }
        if (proc.stderr) {
          proc.stderr.on("data", function (chunk) {
            LOGGER.warn("[overlay-stderr] " + chunk.toString("utf8").trim());
          });
        }

        proc.on("exit", function (code) {
          if (overlayProc === proc) {
            overlayProc = null;
            overlayStatus = "stopped";
            LOGGER.info("Overlay encerrado (exit " + code + ")");
          }
        });

        try {
          proc.stdin.write(JSON.stringify(startupPayload) + "\n");
        } catch (e) {
          overlayStatus = "error";
          LOGGER.error("Falha ao enviar configuração via stdin ao overlay", e.message);
          return { ok: false, status: overlayStatus, error: e.message };
        }

        return { ok: true, status: overlayStatus, pid: proc.pid };
      });
    }

    var presetFilePathCache = { filePath: "", checkedAtMs: 0 };
    var PRESET_PATH_TTL_MS = 30000;
    var PRESET_STAT_TTL_MS = 2000;
    var presetStatCheckedAtMs = 0;

    function findPremiereUserPresetsFile(forceScan) {
      var now = Date.now();
      if (!forceScan && presetFilePathCache.filePath && (now - presetFilePathCache.checkedAtMs) < PRESET_PATH_TTL_MS) {
        return presetFilePathCache.filePath;
      }
      try {
        var docsBase = path.join(os.homedir(), "Documents", "Adobe", "Premiere Pro");
        if (!fs.existsSync(docsBase)) {
          presetFilePathCache = { filePath: "", checkedAtMs: now };
          return null;
        }
        var versions = fs.readdirSync(docsBase).filter(function (name) {
          return /^\d+(\.\d+)?$/.test(name);
        });
        versions.sort(function (a, b) { return parseFloat(b) - parseFloat(a); });
        for (var v = 0; v < versions.length; v++) {
          var vDir = path.join(docsBase, versions[v]);
          var subs;
          try { subs = fs.readdirSync(vDir); } catch (_e) { continue; }
          for (var s = 0; s < subs.length; s++) {
            if (subs[s].indexOf("Profile-") !== 0) continue;
            var candidate = path.join(vDir, subs[s], "Effect Presets and Custom Items.prfpset");
            if (fs.existsSync(candidate)) {
              presetFilePathCache = { filePath: candidate, checkedAtMs: now };
              return candidate;
            }
          }
        }
      } catch (_err) {}
      presetFilePathCache = { filePath: "", checkedAtMs: now };
      return null;
    }

    function loadPremiereUserPresets(forceReload) {
      var now = Date.now();
      if (!forceReload && premierePresetsCache.filePath && (now - presetStatCheckedAtMs) < PRESET_STAT_TTL_MS) {
        return premierePresetsCache;
      }
      var found = findPremiereUserPresetsFile(Boolean(forceReload));
      if (!found) {
        premierePresetsCache = { filePath: "", mtimeMs: 0, fullItems: [], summaryItems: [] };
        presetStatCheckedAtMs = now;
        return premierePresetsCache;
      }
      var stat;
      try {
        stat = fs.statSync(found);
      } catch (_e) {
        // File vanished; invalidate cached path so next call re-scans
        presetFilePathCache = { filePath: "", checkedAtMs: 0 };
        presetStatCheckedAtMs = 0;
        return premierePresetsCache;
      }
      presetStatCheckedAtMs = now;
      if (!forceReload && premierePresetsCache.filePath === found && premierePresetsCache.mtimeMs === stat.mtimeMs) {
        return premierePresetsCache;
      }
      try {
        var xml = fs.readFileSync(found, "utf8");
        var parsed = core.parsePrfpset(xml, { source: "premiere_user" });
        var summaries = parsed.map(function (p) {
          return {
            id: p.id,
            name: p.name,
            mediaType: p.mediaType || "video",
            compatibility: p.compatibility || "full",
            componentCount: (p.components && p.components.length) || 0,
            description: p.description || ""
          };
        });
        premierePresetsCache = {
          filePath: found,
          mtimeMs: stat.mtimeMs,
          fullItems: parsed,
          summaryItems: summaries
        };
        LOGGER.info("Presets do usuário do Premiere indexados: " + parsed.length);
      } catch (err) {
        LOGGER.warn("Falha ao ler Effect Presets do Premiere", err.message);
      }
      return premierePresetsCache;
    }

    var prefsFilePathCache = { filePath: "", checkedAtMs: 0 };
    var prefsStatCheckedAtMs = 0;
    var premierePrefsLabelsCache = { filePath: "", mtimeMs: 0, labels: null, foundCount: 0 };

    function findPremierePrefsFile(forceScan) {
      var now = Date.now();
      if (!forceScan && prefsFilePathCache.filePath && (now - prefsFilePathCache.checkedAtMs) < PRESET_PATH_TTL_MS) {
        return prefsFilePathCache.filePath;
      }
      try {
        var docsBase = path.join(os.homedir(), "Documents", "Adobe", "Premiere Pro");
        if (!fs.existsSync(docsBase)) {
          prefsFilePathCache = { filePath: "", checkedAtMs: now };
          return null;
        }
        var versions = fs.readdirSync(docsBase).filter(function (name) {
          return /^\d+(\.\d+)?$/.test(name);
        });
        versions.sort(function (a, b) { return parseFloat(b) - parseFloat(a); });
        for (var v = 0; v < versions.length; v++) {
          var vDir = path.join(docsBase, versions[v]);
          var subs;
          try { subs = fs.readdirSync(vDir); } catch (_e) { continue; }
          var bestPath = "";
          var bestMtime = -1;
          for (var s = 0; s < subs.length; s++) {
            if (subs[s].indexOf("Profile-") !== 0) continue;
            var candidate = path.join(vDir, subs[s], "Adobe Premiere Pro Prefs");
            if (!fs.existsSync(candidate)) continue;
            try {
              var st = fs.statSync(candidate);
              if (st.isFile() && st.mtimeMs > bestMtime) {
                bestMtime = st.mtimeMs;
                bestPath = candidate;
              }
            } catch (_stErr) {}
          }
          if (bestPath) {
            prefsFilePathCache = { filePath: bestPath, checkedAtMs: now };
            return bestPath;
          }
        }
      } catch (_err) {}
      prefsFilePathCache = { filePath: "", checkedAtMs: now };
      return null;
    }

    function loadPremierePrefsLabelsFromDisk(forceReload) {
      var now = Date.now();
      if (!forceReload && premierePrefsLabelsCache.labels && (now - prefsStatCheckedAtMs) < PRESET_STAT_TTL_MS) {
        return premierePrefsLabelsCache;
      }
      var found = findPremierePrefsFile(Boolean(forceReload));
      if (!found) {
        premierePrefsLabelsCache = { filePath: "", mtimeMs: 0, labels: core.DEFAULT_PREMIERE_LABELS, foundCount: 0 };
        prefsStatCheckedAtMs = now;
        return premierePrefsLabelsCache;
      }
      var stat;
      try {
        stat = fs.statSync(found);
      } catch (_e) {
        prefsFilePathCache = { filePath: "", checkedAtMs: 0 };
        prefsStatCheckedAtMs = 0;
        return premierePrefsLabelsCache;
      }
      prefsStatCheckedAtMs = now;
      if (!forceReload && premierePrefsLabelsCache.filePath === found && premierePrefsLabelsCache.mtimeMs === stat.mtimeMs && premierePrefsLabelsCache.labels) {
        return premierePrefsLabelsCache;
      }
      try {
        var xml = fs.readFileSync(found, "utf8");
        var parsed = core.parsePremierePrefsLabels(xml);
        premierePrefsLabelsCache = {
          filePath: found,
          mtimeMs: stat.mtimeMs,
          labels: parsed.labels,
          foundCount: parsed.foundCount
        };
      } catch (err) {
        LOGGER.warn("Falha ao ler Label Colors das preferências do Premiere", err.message);
        if (!premierePrefsLabelsCache.labels) {
          premierePrefsLabelsCache = { filePath: found, mtimeMs: 0, labels: core.DEFAULT_PREMIERE_LABELS, foundCount: 0 };
        }
      }
      return premierePrefsLabelsCache;
    }

    function getCachedLabelsFast() {
      if (liveLabelsCache.labels && Array.isArray(liveLabelsCache.labels) && liveLabelsCache.labels.length === 16) {
        return { ok: true, labels: liveLabelsCache.labels, source: liveLabelsCache.source };
      }
      var disk = loadPremierePrefsLabelsFromDisk(false);
      if (disk && disk.foundCount > 0 && Array.isArray(disk.labels)) {
        return { ok: true, labels: disk.labels, source: "prefs_file" };
      }
      return { ok: true, labels: core.DEFAULT_PREMIERE_LABELS, source: "default" };
    }

    function loadPremiereLabels(forceReload) {
      var now = Date.now();
      if (!forceReload && liveLabelsCache.labels && (now - liveLabelsCache.checkedAtMs) < LIVE_LABELS_TTL_MS) {
        return Promise.resolve({
          ok: true,
          labels: liveLabelsCache.labels,
          source: liveLabelsCache.source,
          updatedAt: new Date(liveLabelsCache.checkedAtMs).toISOString()
        });
      }
      var disk = loadPremierePrefsLabelsFromDisk(Boolean(forceReload));
      return evalHostFunction("getLabelColors").then(function (liveRes) {
        var normalized;
        if (liveRes && liveRes.ok && liveRes.data && liveRes.data.foundCount > 0 && Array.isArray(liveRes.data.labels)) {
          normalized = core.normalizeLabelList(liveRes.data.labels, disk.labels || core.DEFAULT_PREMIERE_LABELS, "premiere_live");
          liveLabelsCache = { labels: normalized.labels, source: normalized.source, checkedAtMs: Date.now() };
        } else if (disk && disk.foundCount > 0 && Array.isArray(disk.labels)) {
          normalized = core.normalizeLabelList(disk.labels, core.DEFAULT_PREMIERE_LABELS, "prefs_file");
        } else {
          normalized = core.normalizeLabelList([], core.DEFAULT_PREMIERE_LABELS, "default");
        }
        return {
          ok: true,
          labels: normalized.labels,
          source: normalized.source,
          updatedAt: new Date().toISOString()
        };
      });
    }

    function reloadCatalog() {
      var pproPresets = loadPremiereUserPresets(true);
      return evalHostFunction("getCatalog").then(function (res) {
        if (res && res.ok && res.data) {
          cachedCatalog = {
            videoEffects: res.data.videoEffects || [],
            audioEffects: res.data.audioEffects || [],
            videoTransitions: res.data.videoTransitions || [],
            audioTransitions: res.data.audioTransitions || [],
            totalCount: (res.data.totalCount || 0) + (pproPresets.summaryItems ? pproPresets.summaryItems.length : 0),
            updatedAt: new Date().toISOString()
          };
          LOGGER.info("Catálogo atualizado: " + cachedCatalog.totalCount + " itens (" + (res.data.totalCount || 0) + " efeitos/transições + " + pproPresets.summaryItems.length + " presets)");
        }
        return { ok: true, catalog: cachedCatalog, premierePresets: pproPresets.summaryItems, hostResult: res };
      });
    }

    function findPresetByRef(list, targetId, name) {
      var arr = Array.isArray(list) ? list : [];
      var i;
      if (targetId) {
        for (i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].id === targetId) return arr[i];
        }
      }
      if (name) {
        for (i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].name === name) return arr[i];
        }
      }
      return null;
    }

    function hydrateMacroForHost(rawMacro) {
      var checked = core.validateMacro(rawMacro);
      if (!checked.ok) {
        var mErr = new Error(checked.error);
        mErr.statusCode = 400;
        throw mErr;
      }
      var hydrated = JSON.parse(JSON.stringify(checked.value));
      var pCache = null;
      var customItems = null;

      for (var i = 0; i < hydrated.steps.length; i++) {
        var st = hydrated.steps[i];
        if (st.type !== "applyPreset" || st.enabled === false) continue;
        if (!pCache) pCache = loadPremiereUserPresets(false);
        if (!customItems) customItems = STORAGE.getPresets().items || [];

        var primary = st.presetSource === "custom" ? customItems : (pCache.fullItems || []);
        var secondary = st.presetSource === "custom" ? (pCache.fullItems || []) : customItems;
        var found = findPresetByRef(primary, st.targetId, st.name) || findPresetByRef(secondary, st.targetId, st.name);
        if (found) {
          st.preset = JSON.parse(JSON.stringify(found));
        } else {
          st._missingPreset = true;
        }
      }

      var tpl = String((STORAGE.getConfig() && STORAGE.getConfig().templatesPrproj) || "").trim();
      if (tpl) {
        var tplCheck = core.validateLocalFilePath(tpl, { allowedExtensions: [".prproj"] });
        if (tplCheck.ok) {
          hydrated.templatesPrproj = tplCheck.path;
        } else {
          hydrated.templatesPrproj = "";
          hydrated.templatesPrprojMissing = true;
        }
      } else {
        hydrated.templatesPrproj = "";
      }
      return hydrated;
    }

    function buildRoutes() {
      return {
        "GET /api/bootstrap": function () {
          var pproPresets = loadPremiereUserPresets(false);
          var vis = getVisiblePremierePresets(pproPresets);
          var fastLabels = getCachedLabelsFast();
          return {
            ok: true,
            health: {
              ok: true,
              pluginId: PLUGIN_ID,
              version: "1.1.0",
              port: runtimeInfo ? runtimeInfo.port : 0,
              overlayStatus: overlayStatus,
              catalogCount: cachedCatalog.totalCount,
              host: null,
              hubPlugins: HUB_BUS.listPlugins().length,
              cached: true
            },
            slots: STORAGE.getSlots(),
            catalog: cachedCatalog,
            premierePresets: vis.visible,
            hiddenPremiereCount: vis.hiddenCount,
            undoArmedCount: undoArmedCount,
            externalCommands: HUB_BUS.listExternalCommands(),
            presets: STORAGE.getPresets(),
            macros: STORAGE.getMacros(),
            config: STORAGE.getConfig(),
            hubConfig: STORAGE.getHubConfig(),
            themes: getThemesPayload(),
            labels: fastLabels,
            keybinds: STORAGE.getKeybinds()
          };
        },
        "GET /api/health": function () {
          return evalHostFunction("ping").then(function (pingRes) {
            return {
              ok: true,
              pluginId: PLUGIN_ID,
              version: "1.1.0",
              port: runtimeInfo ? runtimeInfo.port : 0,
              overlayStatus: overlayStatus,
              catalogCount: cachedCatalog.totalCount,
              host: pingRes && pingRes.ok ? pingRes.data : null,
              hubPlugins: HUB_BUS.listPlugins().length
            };
          });
        },
        "GET /api/catalog": function () {
          var pproPresets = loadPremiereUserPresets(false);
          var vis = getVisiblePremierePresets(pproPresets);
          return {
            ok: true,
            catalog: cachedCatalog,
            premierePresets: vis.visible,
            hiddenPremiereCount: vis.hiddenCount,
            externalCommands: HUB_BUS.listExternalCommands()
          };
        },
        "GET /api/labels": function (ctx) {
          var force = Boolean(ctx && ctx.query && ctx.query.force === "1");
          return loadPremiereLabels(force);
        },
        "POST /api/service/reload-effects": function () {
          return reloadCatalog();
        },
        "POST /api/service/restart": function () {
          LOGGER.info("Reiniciando serviço overlay...");
          return startOverlay().then(function (res) {
            return { ok: true, overlay: res };
          });
        },
        "POST /api/service/show-overlay": function () {
          var sent = notifyOverlay("SHOW");
          return { ok: sent, overlayStatus: overlayStatus };
        },
        "GET /api/config": function () {
          return { ok: true, config: STORAGE.getConfig(), hubConfig: STORAGE.getHubConfig() };
        },
        "POST /api/config": function (ctx) {
          var current = STORAGE.getConfig();
          var checked = core.validatePluginConfig(ctx.body, current);
          if (!checked.ok) {
            var cfgErr = new Error(checked.error);
            cfgErr.statusCode = 400;
            throw cfgErr;
          }
          STORAGE.saveConfig(checked.value);
          notifyOverlay("RELOAD_CONFIG");
          return { ok: true, config: checked.value };
        },
        "POST /api/presets/hidden": function (ctx) {
          var current = STORAGE.getConfig();
          var checked = core.validatePluginConfig({ hiddenPremierePresets: ctx.body.hiddenPremierePresets }, current);
          if (!checked.ok) {
            var hidErr = new Error(checked.error);
            hidErr.statusCode = 400;
            throw hidErr;
          }
          STORAGE.saveConfig(checked.value);
          notifyOverlay("RELOAD");
          var pproPresets = loadPremiereUserPresets(false);
          var vis = getVisiblePremierePresets(pproPresets);
          return {
            ok: true,
            hiddenPremierePresets: checked.value.hiddenPremierePresets,
            premierePresets: vis.visible,
            hiddenPremiereCount: vis.hiddenCount
          };
        },
        "GET /api/slots": function () {
          return { ok: true, slots: STORAGE.getSlots() };
        },
        "POST /api/slots": function (ctx) {
          var checked = core.validateSlots(ctx.body);
          if (!checked.ok) {
            var slErr = new Error(checked.error);
            slErr.statusCode = 400;
            throw slErr;
          }
          STORAGE.saveSlots(checked.value);
          notifyOverlay("RELOAD");
          return { ok: true, slots: STORAGE.getSlots() };
        },
        "GET /api/presets": function () {
          return { ok: true, presets: STORAGE.getPresets() };
        },
        "POST /api/presets": function (ctx) {
          if (!Array.isArray(ctx.body.items)) {
            return { ok: false, error: "Lista 'items' inválida." };
          }
          STORAGE.savePresets({ items: ctx.body.items });
          notifyOverlay("RELOAD");
          return { ok: true, presets: STORAGE.getPresets() };
        },
        "GET /api/keybinds": function () {
          return { ok: true, keybinds: STORAGE.getKeybinds() };
        },
        "POST /api/keybinds": function (ctx) {
          var checked = core.validateKeybinds(ctx.body);
          if (!checked.ok) {
            var kbErr = new Error(checked.error);
            kbErr.statusCode = 400;
            throw kbErr;
          }
          STORAGE.saveKeybinds(checked.value);
          notifyOverlay("RELOAD_KEYBINDS");
          return { ok: true, keybinds: STORAGE.getKeybinds() };
        },
        "POST /api/preset/capture": function (ctx) {
          function maybeAssignSlot(savedPreset) {
            var assign = ctx.body.assignSlot;
            if (!assign || typeof assign !== "object") return { slotAssigned: false };
            var bIdx = Number(assign.bankIndex);
            var sIdx = Number(assign.slotIndex);
            var curSlots = STORAGE.getSlots();
            if (!curSlots || !Array.isArray(curSlots.banks) || isNaN(bIdx) || isNaN(sIdx) || !curSlots.banks[bIdx] || !curSlots.banks[bIdx].slots[sIdx]) {
              return { slotAssigned: false, slotError: "Banco ou slot inválido." };
            }
            var code = String(assign.code || "").trim().toUpperCase().slice(0, 4);
            if (!code) {
              code = (core.suggestSlotCode ? core.suggestSlotCode(savedPreset.name) : savedPreset.name.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4)) || "PR";
            }
            curSlots.banks[bIdx].slots[sIdx] = {
              code: code,
              type: "PRESET",
              mediaType: "video",
              label: savedPreset.name,
              targetId: savedPreset.id,
              bgImage: ""
            };
            var slChk = core.validateSlots(curSlots);
            if (!slChk.ok) {
              return { slotAssigned: false, slotError: slChk.error };
            }
            STORAGE.saveSlots(slChk.value);
            return { slotAssigned: true, bankIndex: bIdx, slotIndex: sIdx, code: code };
          }

          function saveModularComponents(name, comps, anchorMode, meta) {
            if (!Array.isArray(comps) || comps.length === 0) {
              var emptyCompErr = new Error("Selecione pelo menos 1 efeito/parâmetro para salvar no preset.");
              emptyCompErr.statusCode = 400;
              throw emptyCompErr;
            }
            var cleanComps = [];
            for (var ci = 0; ci < comps.length && ci < 100; ci++) {
              var c = comps[ci];
              if (!c || typeof c !== "object") continue;
              var mName = String(c.matchName || "").replace(/\0/g, "").trim();
              var dName = String(c.displayName || mName).replace(/\0/g, "").trim();
              if (!mName && !dName) continue;
              var cParams = Array.isArray(c.params) ? c.params : [];
              var cleanParams = [];
              for (var pi = 0; pi < cParams.length && pi < 250; pi++) {
                var p = cParams[pi];
                if (!p || typeof p !== "object" || !p.name) continue;
                var pName = String(p.name).replace(/\0/g, "").trim();
                if (!pName) continue;
                var entry = {
                  name: pName,
                  value: p.value !== undefined ? p.value : null,
                  keyframes: Array.isArray(p.keyframes) ? p.keyframes : []
                };
                if (typeof p.propIndex === "number" && Math.floor(p.propIndex) === p.propIndex && p.propIndex >= 0) {
                  entry.propIndex = p.propIndex;
                }
                cleanParams.push(entry);
              }
              cleanComps.push({
                mediaType: c.mediaType === "audio" ? "audio" : "video",
                matchName: mName || dName,
                displayName: dName || mName,
                params: cleanParams
              });
            }
            if (cleanComps.length === 0) {
              var noCleanErr = new Error("Nenhum efeito válido selecionado.");
              noCleanErr.statusCode = 400;
              throw noCleanErr;
            }
            var current = STORAGE.getPresets();
            var items = Array.isArray(current.items) ? current.items.slice() : [];
            var newPreset = {
              id: "preset-" + Date.now(),
              source: "clip",
              name: String(name).replace(/\0/g, "").trim(),
              anchorMode: anchorMode || "anchor_in",
              compatibility: (meta && meta.compatibility) || "full",
              unsupportedProps: (meta && Array.isArray(meta.unsupportedProps)) ? meta.unsupportedProps : [],
              components: cleanComps,
              createdAt: new Date().toISOString()
            };
            items.unshift(newPreset);
            STORAGE.savePresets({ items: items });
            var slotRes = maybeAssignSlot(newPreset);
            notifyOverlay("RELOAD");
            return { ok: true, preset: newPreset, slotResult: slotRes };
          }

          if (ctx.body.saveAsName && Array.isArray(ctx.body.components)) {
            return saveModularComponents(ctx.body.saveAsName, ctx.body.components, ctx.body.anchorMode, ctx.body);
          }

          return evalHostFunction("captureClipPreset", ctx.body).then(function (res) {
            if (!res.ok) return res;
            if (ctx.body.saveAsName) {
              return saveModularComponents(ctx.body.saveAsName, res.data.components || [], ctx.body.anchorMode || res.data.anchorMode || "anchor_in", res.data);
            }
            return res;
          });
        },
        "POST /api/preset/import-prfpset": function (ctx) {
          var check = core.validateLocalFilePath(ctx.body.filePath, { allowedExtensions: [".prfpset"] });
          if (!check.ok) {
            var err = new Error(check.error);
            err.statusCode = 400;
            throw err;
          }
          var xml = fs.readFileSync(check.path, "utf8");
          var imported = core.parsePrfpset(xml);
          var current = STORAGE.getPresets();
          var items = Array.isArray(current.items) ? current.items.slice() : [];
          for (var i = 0; i < imported.length; i++) {
            items.unshift(imported[i]);
          }
          STORAGE.savePresets({ items: items });
          notifyOverlay("RELOAD");
          LOGGER.info("Importado .prfpset: " + imported.length + " preset(s)");
          return { ok: true, imported: imported, totalPresets: items.length };
        },
        "GET /api/macros": function () {
          return { ok: true, macros: STORAGE.getMacros() };
        },
        "POST /api/macros": function (ctx) {
          var checked = core.validateMacros(ctx.body);
          if (!checked.ok) {
            var mcErr = new Error(checked.error);
            mcErr.statusCode = 400;
            throw mcErr;
          }
          STORAGE.saveMacros(checked.value);
          notifyOverlay("RELOAD");
          return { ok: true, macros: STORAGE.getMacros() };
        },
        "POST /api/apply": function (ctx) {
          var type = ctx.body.type;
          if (!type || type === "EMPTY") {
            return { ok: false, error: "Slot vazio." };
          }
          if (type === "FX") {
            var fxTarget = ctx.body.matchName || ctx.body.targetId || "";
            var fxLabel = ctx.body.displayName || ctx.body.name || ctx.body.label || fxTarget;
            return wrapApplyForUndo(evalHostFunction("applyEffect", {
              matchName: fxTarget,
              displayName: fxLabel,
              name: fxLabel,
              mediaType: ctx.body.mediaType || "video"
            }));
          }
          if (type === "TRANS") {
            var cfgTr = STORAGE.getConfig();
            return evalHostFunction("applyTransition", {
              name: ctx.body.name || ctx.body.targetId || ctx.body.label || "",
              position: ctx.body.position || "start",
              durationFrames: ctx.body.durationFrames || cfgTr.transitionDurationFrames || 8,
              mediaType: ctx.body.mediaType || "video"
            });
          }
          if (type === "PREMIERE_PRESET") {
            var pCache = loadPremiereUserPresets(false);
            var pFound = null;
            var targetKey = ctx.body.targetId || ctx.body.id || "";
            var targetName = ctx.body.name || ctx.body.label || targetKey;
            for (var pi = 0; pi < pCache.fullItems.length; pi++) {
              if ((targetKey && pCache.fullItems[pi].id === targetKey) || (targetName && pCache.fullItems[pi].name === targetName)) {
                pFound = pCache.fullItems[pi];
                break;
              }
            }
            if (!pFound) return { ok: false, error: "Preset do Premiere não encontrado." };
            return wrapApplyForUndo(evalHostFunction("applyPreset", pFound));
          }
          if (type === "PRESET") {
            var presetData = ctx.body.preset;
            var pFallbackName = ctx.body.name || ctx.body.label || "";
            if (!presetData && (ctx.body.targetId || pFallbackName)) {
              var all = STORAGE.getPresets().items || [];
              for (var i = 0; i < all.length; i++) {
                if ((ctx.body.targetId && all[i].id === ctx.body.targetId) || (pFallbackName && all[i].name === pFallbackName)) {
                  presetData = all[i];
                  break;
                }
              }
            }
            if (!presetData) return { ok: false, error: "Preset não encontrado." };
            return wrapApplyForUndo(evalHostFunction("applyPreset", presetData));
          }
          if (type === "MACRO") {
            var macroData = ctx.body.macro;
            var mFallbackName = ctx.body.name || ctx.body.label || "";
            if (!macroData && (ctx.body.targetId || mFallbackName)) {
              var allM = STORAGE.getMacros().items || [];
              for (var j = 0; j < allM.length; j++) {
                if ((ctx.body.targetId && allM[j].id === ctx.body.targetId) || (mFallbackName && allM[j].name === mFallbackName)) {
                  macroData = allM[j];
                  break;
                }
              }
            }
            if (!macroData) return { ok: false, error: "Macro não encontrada." };
            var hydratedMacro = hydrateMacroForHost(macroData);
            return wrapApplyForUndo(evalHostFunction("runMacro", hydratedMacro));
          }
          if (type === "HUB") {
            var cmds = HUB_BUS.listExternalCommands();
            for (var c = 0; c < cmds.length; c++) {
              if (cmds[c].id === ctx.body.targetId) {
                dispatchCepEvent(cmds[c].eventName, { source: PLUGIN_ID });
                return { ok: true, data: { dispatched: cmds[c].eventName } };
              }
            }
            return { ok: false, error: "Comando HUB não encontrado." };
          }
          return { ok: false, error: "Tipo de ação inválido: " + String(type) };
        },
        "POST /api/undo": function () {
          return evalHostFunction("undoLastApply").then(function (res) {
            if (res && res.ok && res.data) {
              undoArmedCount = Number(res.data.remainingUndoCount) || 0;
              var curCfg = STORAGE.getConfig() || {};
              notifyOverlay(undoArmedCount > 0 && curCfg.smartPremiereUndo !== false ? "ARM_UNDO" : "DISARM_UNDO");
            } else {
              undoArmedCount = 0;
              notifyOverlay("DISARM_UNDO");
            }
            return res;
          });
        },
        "POST /api/snapshot": function (ctx) {
          var cfg = STORAGE.getConfig().snapshot || {};
          var outputDir = String(ctx.body.outputDir !== undefined ? ctx.body.outputDir : (cfg.outputDir || "")).trim();
          if (!outputDir) {
            var emptyDirErr = new Error("Pasta de destino do snapshot não configurada.");
            emptyDirErr.statusCode = 400;
            throw emptyDirErr;
          }
          var fmt = String(ctx.body.format || cfg.format || "png").toLowerCase();
          if (fmt !== "png" && fmt !== "jpg") {
            var fmtErr = new Error("Formato de snapshot inválido (use png ou jpg).");
            fmtErr.statusCode = 400;
            throw fmtErr;
          }
          if (outputDir.indexOf("{PastaDoProjeto}") === -1) {
            var dirCheck = core.validateCommonPath(outputDir);
            if (!dirCheck.ok) {
              var dirErr = new Error(dirCheck.error);
              dirErr.statusCode = 400;
              throw dirErr;
            }
            var outCheck = core.validateOutputPath(path.join(dirCheck.path, "snapshot." + fmt), { allowedExtensions: [".png", ".jpg"] });
            if (!outCheck.ok) {
              var err = new Error(outCheck.error);
              err.statusCode = 400;
              throw err;
            }
            outputDir = dirCheck.path;
          } else if (outputDir.indexOf("..") !== -1 || outputDir.indexOf("\0") !== -1 || /^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/.test(outputDir) || outputDir.indexOf("\\\\") === 0 || outputDir.indexOf("//") === 0 || outputDir.charAt(0) === "-") {
            var err2 = new Error("Caminho de snapshot inválido.");
            err2.statusCode = 400;
            throw err2;
          }
          return evalHostFunction("exportSnapshot", {
            outputDir: outputDir,
            format: fmt,
            pattern: ctx.body.pattern || cfg.pattern || "{Sequencia}_{Timecode}",
            autoImport: ctx.body.autoImport !== undefined ? Boolean(ctx.body.autoImport) : Boolean(cfg.autoImport),
            binName: ctx.body.binName || cfg.binName || "_Snapshots",
            autoCreateBin: ctx.body.autoCreateBin !== undefined ? Boolean(ctx.body.autoCreateBin) : cfg.autoCreateBin !== false
          });
        },
        "GET /api/themes": function () {
          return getThemesPayload();
        },
        "POST /api/themes/select": function (ctx) {
          var hubCfg = STORAGE.getHubConfig();
          var checked = core.validateHubConfig(ctx.body, hubCfg);
          if (!checked.ok) {
            var thErr = new Error(checked.error);
            thErr.statusCode = 400;
            throw thErr;
          }
          STORAGE.saveHubConfig(checked.value);
          notifyOverlay("RELOAD");
          dispatchCepEvent("com.totustuusmariae.hub.themeChanged", checked.value);
          return getThemesPayload();
        },
        "GET /api/hub-commands": function () {
          return {
            ok: true,
            plugins: HUB_BUS.listPlugins(),
            commands: HUB_BUS.listExternalCommands()
          };
        },
        "GET /api/logs": function () {
          return { ok: true, entries: LOGGER.getEntries(80) };
        },
        "GET /api/backup": function () {
          return { ok: true, backup: STORAGE.exportBackup() };
        },
        "POST /api/backup": function (ctx) {
          var restored;
          try {
            restored = STORAGE.importBackup(ctx.body.backup || ctx.body);
          } catch (bkErr) {
            bkErr.statusCode = 400;
            throw bkErr;
          }
          notifyOverlay("RELOAD");
          return { ok: true, backup: restored };
        }
      };
    }

    function bindHubEvents() {
      if (!window.__adobe_cep__) return;
      try {
        window.__adobe_cep__.addEventListener(HUB_BUS.REGISTER_EVENT, function (e) {
          try {
            var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            HUB_BUS.registerCommands(data);
            LOGGER.info("Plugin registrado no HUB Bus: " + data.pluginId);
            notifyOverlay("RELOAD");
          } catch (err) {
            LOGGER.warn("Falha no registro HUB Bus", err.message);
          }
        });
        window.__adobe_cep__.addEventListener(HUB_BUS.UNREGISTER_EVENT, function (e) {
          try {
            var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            HUB_BUS.unregisterPlugin(data.pluginId);
          } catch (_err) {}
        });
        window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.themeChanged", function () {
          notifyOverlay("RELOAD");
        });
        window.__adobe_cep__.addEventListener("com.totustuusmariae.augustinus.slotsUpdated", function () {
          notifyOverlay("RELOAD");
        });
        // Private CEP-local handshake so Window > Extensions panel receives runtime connection info without any open HTTP route
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".panel.hello", function () {
          if (runtimeInfo) {
            dispatchCepEvent(PLUGIN_ID + ".bg.ready", {
              port: runtimeInfo.port,
              token: runtimeInfo.token,
              overlayStatus: overlayStatus
            });
          }
        });
      } catch (e) {
        LOGGER.warn("Erro ao registrar listeners CEP", e.message);
      }
    }

    function boot() {
      var server = core.createHardenedServer({
        routes: buildRoutes(),
        logger: LOGGER
      });
      serverHandle = server;

      server.start(0).then(function (info) {
        runtimeInfo = info;
        LOGGER.info("Augustinus background server ativo em 127.0.0.1:" + info.port);
        bindHubEvents();
        dispatchCepEvent(PLUGIN_ID + ".bg.ready", {
          port: info.port,
          token: info.token,
          overlayStatus: overlayStatus
        });
        reloadCatalog().catch(function () {});
        startOverlay();
      }).catch(function (err) {
        LOGGER.error("Falha ao iniciar servidor local do Augustinus", err.message);
        writeBootError(err);
      });

      window.addEventListener("beforeunload", function () {
        stopOverlay();
        if (serverHandle) serverHandle.stop();
      });
    }

    boot();
  } catch (fatalErr) {
    writeBootError(fatalErr);
  }
})();
