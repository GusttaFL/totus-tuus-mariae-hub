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
    var PLUGIN_VERSION = cepRequire(path.join(pluginRoot, "hub.manifest.json")).version;

    var core = cepRequire(path.join(pluginRoot, "lib", "core-bridge"));
    var PREMIERE_MAJOR = 0;
    try {
      var hostEnv = window.__adobe_cep__.getHostEnvironment();
      PREMIERE_MAJOR = parseInt(String((typeof hostEnv === "string" ? JSON.parse(hostEnv) : hostEnv).appVersion), 10) || 0;
    } catch (_he) {}
    var PRESET_CURVES = cepRequire(path.join(pluginRoot, "lib", "preset-curves.js")).createPresetCurves({
      core: core,
      evalHost: function (name, payload) { return evalHostFunction(name, payload); },
      premiereMajor: PREMIERE_MAJOR
    });
    var LAYER_MACRO = cepRequire(path.join(pluginRoot, "lib", "layer-macro.js")).createLayerMacro({
      core: core,
      evalHost: function (name, payload) { return evalHostFunction(name, payload); },
      premiereMajor: PREMIERE_MAJOR
    });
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
    var overlayHookError = ""; // o que o Windows não deixou a barra ouvir ("o mouse", "o teclado"), ou vazio
    var serverHandle = null;
    var runtimeInfo = null;
    var hostLoadedChecked = false;
    var undoArmedCount = 0;
    var focusedPanel = ""; // plugin cujo painel está com o cursor
    var undoWaiters = {};
    var undoReqSeq = 0;

    // Ctrl+Z no Premiere: a barra captura a tecla e aqui se decide o que volta (packages/core-bridge/undo-coordinator.js)
    var UNDO = core.createUndoCoordinator({
      readMark: function () { return evalHostFunction("historyMark").then(function (r) { return r && r.ok ? r.data : null; }); },
      nativeUndo: function () { return evalHostFunction("nativeUndo"); },
      run: function (entry) { return entry.pluginId === PLUGIN_ID ? evalHostFunction("undoLastApply") : askPlugin("execute", entry, false); },
      drop: function (entry) { return entry.pluginId === PLUGIN_ID ? evalHostFunction("dropLastApply") : askPlugin("execute", entry, true); },
      onChange: function (count) {
        undoArmedCount = count;
        var curCfg = STORAGE.getConfig() || {};
        notifyOverlay(count > 0 && curCfg.smartPremiereUndo !== false ? "ARM_UNDO" : "DISARM_UNDO");
      }
    });

    /** Pede a outro plugin que desfaça e espera a resposta. Versão antiga não responde: segue depois de 4 s. */
    function askPlugin(kind, entry, drop) {
      return new Promise(function (resolve) {
        var reqId = "u" + (++undoReqSeq) + "-" + Date.now().toString(36);
        var timer = setTimeout(function () { delete undoWaiters[reqId]; resolve({ ok: true, noReply: true }); }, 4000);
        undoWaiters[reqId] = function (d) { clearTimeout(timer); delete undoWaiters[reqId]; resolve(d); };
        dispatchCepEvent("com.totustuusmariae.hub.undo." + kind, { pluginId: entry.pluginId, label: entry.label, reqId: reqId, drop: Boolean(drop) });
      });
    }

    function getVisiblePremierePresets(pproPresets) {
      var list = (pproPresets && Array.isArray(pproPresets.summaryItems)) ? pproPresets.summaryItems : [];
      var cfg = STORAGE.getConfig() || {};
      var hidden = Array.isArray(cfg.hiddenPremierePresets) ? cfg.hiddenPremierePresets : [];
      var aliases = (cfg.premierePresetAliases && typeof cfg.premierePresetAliases === "object") ? cfg.premierePresetAliases : {};
      var hiddenMap = {};
      for (var hi = 0; hi < hidden.length; hi++) {
        hiddenMap[String(hidden[hi])] = true;
      }
      // Preset exportado volta na lista do Premiere: mostra só o original
      var ownUids = {};
      (STORAGE.getPresets().items || []).forEach(function (p) {
        if (p && p.premiereUid) ownUids["ppro-" + p.premiereUid] = true;
      });
      var visible = [];
      var hiddenCount = 0;
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || ownUids[String(item.id || "")]) continue;
        var origName = String(item.name || "");
        if (hiddenMap[String(item.id || "")] || hiddenMap[origName]) {
          hiddenCount++;
          continue;
        }
        var aliasName = aliases[String(item.id || "")];
        if (aliasName && typeof aliasName === "string" && aliasName.trim()) {
          visible.push(Object.assign({}, item, { name: aliasName.trim(), originalName: origName }));
        } else {
          visible.push(item);
        }
      }
      return { visible: visible, hiddenCount: hiddenCount };
    }

    function resolvePremierePresetsExportDir() {
      var pproFile = findPremiereUserPresetsFile(false);
      if (pproFile) {
        return path.join(path.dirname(pproFile), "Augustinus Presets");
      }
      return path.join(STORAGE.pluginDir, "exported-prfpset");
    }

    function exportPresetToPremiere(preset, queueInject) {
      if (!preset || typeof preset !== "object") {
        var pErr = new Error("Preset inválido para exportação.");
        pErr.statusCode = 400;
        throw pErr;
      }
      var built = core.buildStandalonePrfpsetXml(preset);
      var outDir = resolvePremierePresetsExportDir();
      if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
      }
      var baseName = core.sanitizePresetFileBase(preset.name);
      var outPath = path.join(outDir, baseName + ".prfpset");
      var outCheck = core.validateOutputPath(outPath, { allowedExtensions: [".prfpset"] });
      if (!outCheck.ok) {
        var oErr = new Error(outCheck.error);
        oErr.statusCode = 400;
        throw oErr;
      }
      var tmpOut = outCheck.path + ".tmp";
      fs.writeFileSync(tmpOut, built.xml, "utf8");
      fs.renameSync(tmpOut, outCheck.path);

      var pproFile = findPremiereUserPresetsFile(false);
      var queued = false;
      if (queueInject !== false && pproFile && fs.existsSync(pproFile)) {
        var queue = STORAGE.getPendingPremiereQueue().slice();
        var exists = false;
        for (var qi = 0; qi < queue.length; qi++) {
          if (queue[qi] && (queue[qi].id === preset.id || queue[qi].uid === built.uid)) {
            queue[qi].name = preset.name;
            queue[qi].standalonePath = outCheck.path;
            queue[qi].targetPrfpsetPath = pproFile;
            queue[qi].queuedAt = new Date().toISOString();
            exists = true;
            break;
          }
        }
        if (!exists) {
          queue.push({
            id: preset.id,
            uid: built.uid,
            name: preset.name,
            standalonePath: outCheck.path,
            targetPrfpsetPath: pproFile,
            queuedAt: new Date().toISOString()
          });
        }
        STORAGE.savePendingPremiereQueue(queue);
        queued = true;
      }

      // Persist metadata on preset entry
      var curPresets = STORAGE.getPresets();
      var pItems = Array.isArray(curPresets.items) ? curPresets.items.slice() : [];
      var changed = false;
      for (var pi = 0; pi < pItems.length; pi++) {
        if (pItems[pi] && pItems[pi].id === preset.id) {
          pItems[pi] = Object.assign({}, pItems[pi], {
            exportedPrfpsetPath: outCheck.path,
            premiereUid: built.uid,
            premiereQueued: queued
          });
          changed = true;
          break;
        }
      }
      if (changed) {
        STORAGE.savePresets({ items: pItems });
      }
      LOGGER.info("Preset exportado para Premiere (.prfpset): " + preset.name + (queued ? " [na fila pós-fechamento]" : ""));
      return {
        ok: true,
        filePath: outCheck.path,
        folderPath: outDir,
        uid: built.uid,
        queuedForPremiereClose: queued,
        pendingPremiereCount: STORAGE.getPendingPremiereQueue().length,
        warnings: built.warnings || []
      };
    }

    // Tira do preset o que o Premiere não usa: o ExtendScript leva tempo para ler textos grandes
    function slimPresetForHost(preset) {
      function slim(p) {
        var o = {};
        Object.keys(p).forEach(function (k) {
          if (k === "paramId" || (k !== "value" && p[k] === null) || (k === "keyframes" && (!p[k] || !p[k].length))) return;
          o[k] = p[k];
        });
        return o;
      }
      return Object.assign({}, preset, {
        components: (preset.components || []).map(function (c) {
          if (!c || !Array.isArray(c.params)) return c;
          var main = c.params.map(slim);
          var out = Object.assign({}, c, { params: main });
          if (Array.isArray(c.channelVariants)) {
            out.channelVariants = c.channelVariants.map(function (v) {
              var list = v.params.map(slim);
              var aligned = list.length === main.length && list.every(function (p, i) { return p.propIndex === main[i].propIndex; });
              if (!aligned) return Object.assign({}, v, { params: list });
              return Object.assign({}, v, { partial: true, params: list.filter(function (p, i) { return JSON.stringify(p) !== JSON.stringify(main[i]); }) });
            });
          }
          return out;
        })
      });
    }

    // Uma ação por vez: a curva nativa leva ~0,5 s e um desfazer ou outro preset no meio atrapalharia o motor
    var hostQueue = Promise.resolve();
    function inHostQueue(fn) {
      var turn = Promise.race([hostQueue, new Promise(function (r) { var t = setTimeout(r, 20000); if (t && t.unref) t.unref(); })]).then(fn);
      hostQueue = turn.catch(function () {});
      return turn;
    }

    function finishCurves(res) {
      var d = res && res.ok && res.data;
      if (!d || !(d.simplifiedCurves > 0)) return res;
      return PRESET_CURVES.applyPending(d.name).then(function (r) {
        d.nativeCurves = r.applied;
        d.simplifiedCurves = Math.max(0, d.simplifiedCurves - r.applied);
        d.warnings = (d.warnings || []).concat(r.warnings);
        return res;
      });
    }

    function wrapApplyForUndo(start) {
      return inHostQueue(function () { return trackApply(start); });
    }

    function trackApply(start) {
      var startedAt = Date.now(), before = null;
      return UNDO.mark().then(function (m) { before = m; return start(); }).then(function (res) {
        if (!res || !res.ok || !res.data || !(res.data.pendingParams > 0)) return res;
        // Segunda chamada: agora o Premiere já mostra os efeitos que acabou de criar
        return evalHostFunction("completePendingParams").then(function (done) {
          var extra = done && done.ok ? (done.data.warnings || []) : [(done && done.error) || "Nem todos os valores do preset foram aplicados."];
          res.data.warnings = (res.data.warnings || []).concat(extra);
          if (done && done.ok) res.data.appliedParams = (res.data.appliedParams || 0) + done.data.appliedParams;
          return res;
        });
      }).then(finishCurves).then(function (res) {
        var d = (res && res.data) || {};
        LOGGER.info("Aplicar: " + (res && res.ok ? "ok" : "erro") + " | " + String(d.name || (res && res.error) || "") +
          " | efeitos " + (d.appliedEffects || 0) + " | parâmetros " + (d.appliedParams || 0) + " | ignorados " + (d.skippedParams || 0) + " | 2ª chamada " + (d.pendingParams || 0) + " | curvas nativas " + (d.nativeCurves || 0) +
          " | " + (Date.now() - startedAt) + " ms | avisos " + ((d.warnings || []).join("; ") || "nenhum"));
        if (!res || !res.ok || d.nativeUndo) return res;
        return UNDO.mark().then(function (now) {
          UNDO.push({ pluginId: PLUGIN_ID, label: "Augustinus", before: before && before.index, after: now && now.index, project: now && now.project });
          return res;
        });
      });
    }

    function escapeExtendScriptPath(p) {
      return JSON.stringify(String(p || "").replace(/\\/g, "/")).slice(1, -1); // o texto entra entre aspas no script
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
              .replace(/\n/g, "\\n")
              .replace(/[\u2028\u2029]/g, " "); // quebras de linha invisíveis partem o texto do ExtendScript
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

    // Caminho completo: só pelo nome, um programa falso na pasta atual ou no PATH abriria no lugar
    function systemExe(name) {
      var root = String(process.env.SystemRoot || "");
      return path.join(/^[a-zA-Z]:[\\/]/.test(root) ? root : "C:\\Windows", "System32", name);
    }

    function killProcessTree(pid) {
      return new Promise(function (resolve) {
        if (!pid) return resolve();
        if (process.platform === "win32") {
          var killer = cp.spawn(systemExe("taskkill.exe"), ["/PID", String(pid), "/T", "/F"], {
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

    var OVERLAY_GRACEFUL_EXIT_MS = 2500;

    function detachOverlay(command) {
      var proc = overlayProc;
      overlayProc = null;
      overlayStatus = "stopped";
      if (!proc) return null;
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write(command + "\n");
          if (typeof proc.stdin.end === "function") proc.stdin.end();
        }
      } catch (_e) {}
      return proc;
    }

    // Premiere fechando: o overlay NÃO pode ser morto aqui. Depois de sair da tela ele espera o
    // Premiere terminar e só então grava os presets da fila no arquivo de presets do Premiere.
    function shutdownOverlay() {
      detachOverlay("QUIT");
    }

    // Troca de instância com o Premiere aberto: pede para sair e só mata se travar.
    function stopOverlay() {
      var proc = detachOverlay("RESTART");
      if (!proc) return Promise.resolve();
      return new Promise(function (resolve) {
        var settled = false;
        function done() {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        }
        var timer = setTimeout(function () {
          if (settled) return;
          killProcessTree(proc.pid).then(done);
        }, OVERLAY_GRACEFUL_EXIT_MS);
        if (proc.exitCode !== null && proc.exitCode !== undefined) return done();
        proc.on("exit", done);
        proc.on("error", done);
      });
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
        overlayHookError = "";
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
          pendingPremiereQueuePath: STORAGE.pendingPremiereFile,
          premierePresetsPath: findPremiereUserPresetsFile(false) || "",
          keybinds: STORAGE.getKeybinds()
        };

        var childEnv = core.sanitizeChildEnv(process.env);
        var proc;
        try {
          proc = cp.spawn(overlayBinPath, [], {
            env: childEnv,
            windowsHide: true,
            // Sem detached, o Windows encerra o overlay junto com o painel e a fila de presets se perde.
            // Ele não fica órfão: sai sozinho quando o stdin fecha ou o processo pai termina.
            detached: true,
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
                } else if (evt.event === "hookStatus") {
                  var deaf = [];
                  if (evt.keyboard === false) deaf.push("o teclado");
                  if (evt.mouse === false) deaf.push("o mouse");
                  overlayHookError = deaf.join(" nem ");
                  if (overlayHookError) LOGGER.error("O Windows recusou ouvir " + overlayHookError + " (erro " + Number(evt.error) + ")");
                } else if (evt.event === "capturedBinding") {
                  dispatchCepEvent(PLUGIN_ID + ".capturedBinding", { binding: String(evt.binding || ""), cancelled: evt.cancelled === true });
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

    function getPremiereDocsBase() {
      if (process.env.TTM_TEST_HOME_DIR && typeof process.env.TTM_TEST_HOME_DIR === "string" && process.env.TTM_TEST_HOME_DIR.trim()) {
        return path.join(process.env.TTM_TEST_HOME_DIR.trim(), "Documents", "Adobe", "Premiere Pro");
      }
      if (process.env.NODE_TEST_CONTEXT || process.env.TTM_IS_TEST === "1") {
        return "";
      }
      return path.join(os.homedir(), "Documents", "Adobe", "Premiere Pro");
    }

    function resolveMogrtDir() {
      var cfg = STORAGE.getConfig() || {};
      var configured = String(cfg.mogrtDefaultDir || "").trim();
      if (configured) {
        var chk = core.validateCommonPath(configured);
        if (chk.ok) return chk.path;
      }
      if (typeof core.getDefaultMogrtDir === "function") return core.getDefaultMogrtDir();
      if (process.env.NODE_TEST_CONTEXT || process.env.TTM_IS_TEST === "1") {
        return path.join(STORAGE.pluginDir, "mogrt-templates");
      }
      return path.join(process.env.APPDATA || os.homedir(), "Adobe", "Common", "Motion Graphics Templates");
    }

    function scanMogrtFiles(rootDir) {
      var items = [];
      if (!rootDir || !fs.existsSync(rootDir)) return items;
      var MAX_ITEMS = 300;
      var MAX_DEPTH = 3;
      function walk(dir, depth) {
        if (depth > MAX_DEPTH || items.length >= MAX_ITEMS) return;
        var entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return; }
        for (var i = 0; i < entries.length && items.length < MAX_ITEMS; i++) {
          var ent = entries[i];
          if (!ent || ent.isSymbolicLink()) continue;
          var full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            walk(full, depth + 1);
          } else if (ent.isFile() && /\.mogrt$/i.test(ent.name)) {
            var rel = path.relative(rootDir, full);
            items.push({
              name: ent.name.replace(/\.mogrt$/i, ""),
              fileName: ent.name,
              relPath: rel,
              fullPath: full
            });
          }
        }
      }
      walk(rootDir, 0);
      items.sort(function (a, b) { return a.name.localeCompare(b.name); });
      return items;
    }

    function findPremiereUserPresetsFile(forceScan) {
      var now = Date.now();
      if (!forceScan && presetFilePathCache.filePath && (now - presetFilePathCache.checkedAtMs) < PRESET_PATH_TTL_MS) {
        return presetFilePathCache.filePath;
      }
      try {
        var docsBase = getPremiereDocsBase();
        if (!docsBase || !fs.existsSync(docsBase)) {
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
        var docsBase = getPremiereDocsBase();
        if (!docsBase || !fs.existsSync(docsBase)) {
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
          st.preset = JSON.parse(JSON.stringify(slimPresetForHost(found)));
          st.preset.bakeBezier = Boolean(STORAGE.getConfig() && STORAGE.getConfig().bakeBezier);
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

      if (hydrated.targetMode === "layer_template" && hydrated.layerTemplate) {
        if (hydrated.layerTemplate.kind === "prproj") {
          var ltPath = path.join(STORAGE.layerTemplatesDir, path.basename(hydrated.layerTemplate.templateFile));
          if (fs.existsSync(ltPath)) {
            hydrated.layerTemplate.resolvedTemplatePath = ltPath;
          } else {
            hydrated.layerTemplate.resolvedTemplatePath = "";
            hydrated.layerTemplate.missingTemplateFile = true;
          }
        } else if (hydrated.layerTemplate.kind === "mogrt") {
          var mgCheck = core.validateLocalFilePath(hydrated.layerTemplate.mogrtPath, { allowedExtensions: [".mogrt"] });
          if (mgCheck.ok) {
            hydrated.layerTemplate.resolvedMogrtPath = mgCheck.path;
          } else {
            hydrated.layerTemplate.resolvedMogrtPath = "";
            hydrated.layerTemplate.missingTemplateFile = true;
          }
        }
      }
      return hydrated;
    }

    // Se o projeto não tem Camada de Ajuste, gera uma no tamanho da sequência e repete o macro uma vez
    function runMacroOnHost(macro) {
      var lt = macro.targetMode === "layer_template" ? macro.layerTemplate : null;
      if (lt && lt.insertAs === "layers" && !lt.missingTemplateFile) return LAYER_MACRO.run(macro);
      macro.canCreateAdjustment = true;
      return evalHostFunction("runMacro", macro).then(function (res) {
        if (!res || res.code !== "NEED_ADJUSTMENT_LAYER") return res;
        var file = path.join(STORAGE.layerTemplatesDir, "Adjustment Layer.prproj");
        try {
          fs.writeFileSync(file, core.buildAdjustmentLayerPrproj(res));
          macro.autoAdjustmentPrproj = file;
          LOGGER.info("Camada de Ajuste gerada: " + res.width + "x" + res.height);
        } catch (e) {
          LOGGER.warn("Não gerou a Camada de Ajuste: " + e.message);
          macro.canCreateAdjustment = false;
        }
        return evalHostFunction("runMacro", macro);
      });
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
              version: PLUGIN_VERSION,
              port: runtimeInfo ? runtimeInfo.port : 0,
              overlayStatus: overlayStatus,
              hookError: overlayHookError,
              catalogCount: cachedCatalog.totalCount,
              host: null,
              hubPlugins: HUB_BUS.listPlugins().length,
              cached: true
            },
            slots: STORAGE.getSlots(),
            catalog: cachedCatalog,
            premierePresets: vis.visible,
            hiddenPremiereCount: vis.hiddenCount,
            premierePresetAliases: (STORAGE.getConfig() && STORAGE.getConfig().premierePresetAliases) || {},
            pendingPremiereCount: STORAGE.getPendingPremiereQueue().length,
            premierePresetsFolder: resolvePremierePresetsExportDir(),
            mogrtDir: resolveMogrtDir(),
            mogrtFiles: scanMogrtFiles(resolveMogrtDir()),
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
              version: PLUGIN_VERSION,
              port: runtimeInfo ? runtimeInfo.port : 0,
              overlayStatus: overlayStatus,
              hookError: overlayHookError,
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
          var mDir = resolveMogrtDir();
          return {
            ok: true,
            config: STORAGE.getConfig(),
            hubConfig: STORAGE.getHubConfig(),
            mogrtDir: mDir,
            mogrtFiles: scanMogrtFiles(mDir)
          };
        },
        "GET /api/mogrt/list": function (ctx) {
          var requestedDir = (ctx && ctx.query && ctx.query.dir) ? String(ctx.query.dir).trim() : "";
          var targetDir = resolveMogrtDir();
          if (requestedDir) {
            var dirChk = core.validateCommonPath(requestedDir);
            if (!dirChk.ok) {
              var dErr = new Error(dirChk.error);
              dErr.statusCode = 400;
              throw dErr;
            }
            targetDir = dirChk.path;
          }
          return {
            ok: true,
            dir: targetDir,
            exists: fs.existsSync(targetDir),
            items: scanMogrtFiles(targetDir)
          };
        },
        "POST /api/mogrt/dir": function (ctx) {
          var rawDir = String((ctx.body && ctx.body.dir) || "").trim();
          var currentCfg = STORAGE.getConfig();
          var chk = core.validatePluginConfig({ mogrtDefaultDir: rawDir }, currentCfg);
          if (!chk.ok) {
            var mdErr = new Error(chk.error);
            mdErr.statusCode = 400;
            throw mdErr;
          }
          STORAGE.saveConfig(chk.value);
          var finalDir = resolveMogrtDir();
          return {
            ok: true,
            dir: finalDir,
            exists: fs.existsSync(finalDir),
            items: scanMogrtFiles(finalDir)
          };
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
          return {
            ok: true,
            presets: STORAGE.getPresets(),
            premierePresetAliases: (STORAGE.getConfig() && STORAGE.getConfig().premierePresetAliases) || {},
            pendingPremiereCount: STORAGE.getPendingPremiereQueue().length,
            premierePresetsFolder: resolvePremierePresetsExportDir()
          };
        },
        "POST /api/presets": function (ctx) {
          var presetsCheck = core.validatePresets(ctx.body);
          if (!presetsCheck.ok) return presetsCheck;
          STORAGE.savePresets(presetsCheck.value);
          notifyOverlay("RELOAD");
          return { ok: true, presets: STORAGE.getPresets() };
        },
        "POST /api/presets/rename": function (ctx) {
          var rType = String(ctx.body.type || "PRESET");
          var rId = String(ctx.body.id || ctx.body.targetId || "").trim();
          var newName = String(ctx.body.newName || "").replace(/\0/g, "").trim();
          if (!rId) {
            var idErr = new Error("ID do preset é obrigatório.");
            idErr.statusCode = 400;
            throw idErr;
          }
          if (!newName || newName.length > 120) {
            var nmErr = new Error("Informe um nome válido (1 a 120 caracteres).");
            nmErr.statusCode = 400;
            throw nmErr;
          }

          if (rType === "PREMIERE_PRESET") {
            var curCfg = STORAGE.getConfig() || {};
            var nextAliases = Object.assign({}, curCfg.premierePresetAliases || {});
            var origName = String(ctx.body.originalName || "").trim();
            if (origName && newName === origName) {
              delete nextAliases[rId];
            } else {
              nextAliases[rId] = newName;
            }
            var cfgChk = core.validatePluginConfig({ premierePresetAliases: nextAliases }, curCfg);
            if (!cfgChk.ok) {
              var acErr = new Error(cfgChk.error);
              acErr.statusCode = 400;
              throw acErr;
            }
            STORAGE.saveConfig(cfgChk.value);
          } else {
            var curP = STORAGE.getPresets();
            var itemsP = Array.isArray(curP.items) ? curP.items.slice() : [];
            var foundP = false;
            for (var pi = 0; pi < itemsP.length; pi++) {
              if (itemsP[pi] && itemsP[pi].id === rId) {
                itemsP[pi] = Object.assign({}, itemsP[pi], { name: newName });
                foundP = true;
                break;
              }
            }
            if (!foundP) {
              var nfErr = new Error("Preset não encontrado.");
              nfErr.statusCode = 404;
              throw nfErr;
            }
            STORAGE.savePresets({ items: itemsP });

            // Sync macro applyPreset steps referencing this preset ID
            var curM = STORAGE.getMacros();
            var mItems = Array.isArray(curM.items) ? curM.items.slice() : [];
            var mChanged = false;
            for (var mi = 0; mi < mItems.length; mi++) {
              var mSteps = mItems[mi] && Array.isArray(mItems[mi].steps) ? mItems[mi].steps : [];
              for (var si = 0; si < mSteps.length; si++) {
                if (mSteps[si] && mSteps[si].type === "applyPreset" && mSteps[si].targetId === rId) {
                  mSteps[si].name = newName;
                  mChanged = true;
                }
              }
            }
            if (mChanged) STORAGE.saveMacros({ items: mItems });
          }

          // Sync slot labels and keybind labels referencing this preset ID
          var curSl = STORAGE.getSlots();
          var slChanged = false;
          if (curSl && Array.isArray(curSl.banks)) {
            for (var bi = 0; bi < curSl.banks.length; bi++) {
              var bSlots = curSl.banks[bi] && curSl.banks[bi].slots;
              if (!Array.isArray(bSlots)) continue;
              for (var sbi = 0; sbi < bSlots.length; sbi++) {
                if (bSlots[sbi] && bSlots[sbi].targetId === rId) {
                  bSlots[sbi].label = newName;
                  slChanged = true;
                }
              }
            }
            if (slChanged) STORAGE.saveSlots(curSl);
          }

          var curKb = STORAGE.getKeybinds();
          var kbChanged = false;
          if (curKb && Array.isArray(curKb.items)) {
            for (var ki = 0; ki < curKb.items.length; ki++) {
              if (curKb.items[ki] && curKb.items[ki].targetId === rId) {
                curKb.items[ki].label = newName;
                curKb.items[ki].name = newName;
                kbChanged = true;
              }
            }
            if (kbChanged) {
              STORAGE.saveKeybinds(curKb);
              notifyOverlay("RELOAD_KEYBINDS");
            }
          }

          notifyOverlay("RELOAD");
          var pproRes = getVisiblePremierePresets(loadPremiereUserPresets(false));
          return {
            ok: true,
            id: rId,
            type: rType,
            newName: newName,
            presets: STORAGE.getPresets(),
            premierePresets: pproRes.visible,
            premierePresetAliases: (STORAGE.getConfig() && STORAGE.getConfig().premierePresetAliases) || {},
            slots: STORAGE.getSlots(),
            keybinds: STORAGE.getKeybinds(),
            macros: STORAGE.getMacros()
          };
        },
        "POST /api/presets/export-premiere": function (ctx) {
          var targetId = String(ctx.body.id || ctx.body.targetId || "").trim();
          var allP = STORAGE.getPresets().items || [];
          var found = null;
          for (var i = 0; i < allP.length; i++) {
            if (allP[i] && allP[i].id === targetId) {
              found = allP[i];
              break;
            }
          }
          if (!found) {
            var missErr = new Error("Preset do Augustinus não encontrado.");
            missErr.statusCode = 404;
            throw missErr;
          }
          try {
            return exportPresetToPremiere(found, ctx.body.queueInject !== false);
          } catch (exErr) {
            LOGGER.warn("Falha ao exportar preset para o Premiere: " + found.name, exErr.message);
            if (!exErr.statusCode) exErr.statusCode = 400;
            throw exErr;
          }
        },
        "POST /api/macro/capture-layer": function (ctx) {
          var mName = String(ctx.body.name || "").replace(/\0/g, "").trim();
          if (!mName || mName.length > 80) {
            var mnErr = new Error("Informe um nome válido para a macro (1 a 80 caracteres).");
            mnErr.statusCode = 400;
            throw mnErr;
          }
          var kind = String(ctx.body.kind || "mogrt_auto");
          if (kind !== "mogrt_auto" && kind !== "mogrt" && kind !== "prproj") {
            var kErr = new Error("Tipo de camada inválido (use 'mogrt_auto', 'mogrt' ou 'prproj').");
            kErr.statusCode = 400;
            throw kErr;
          }
          var ltAlign = String(ctx.body.align || "playhead");
          var ltDurMode = String(ctx.body.durationMode || "original");
          var ltScope = String(ctx.body.scope || "single");

          function finalizeLayerMacro(layerSpec, extraResponse) {
            var macroId = "macro-layer-" + Date.now();
            var descText = layerSpec.kind === "mogrt"
              ? "Insere arquivo .mogrt editável na timeline"
              : (layerSpec.insertAs === "layers"
                ? "Recoloca as camadas e os áudios gravados, com os efeitos"
                : (layerSpec.layerCount > 1
                  ? "Recria " + layerSpec.layerCount + " camadas juntas via .prproj (Nest)"
                  : "Recria camada exata via .prproj (Nest)"));
            var candidate = {
              id: macroId,
              name: mName,
              description: descText,
              targetMode: "layer_template",
              layerTemplate: layerSpec,
              steps: []
            };
            var mChk = core.validateMacro(candidate);
            if (!mChk.ok) {
              var mvErr = new Error(mChk.error);
              mvErr.statusCode = 400;
              throw mvErr;
            }
            var curM = STORAGE.getMacros();
            var mItems = Array.isArray(curM.items) ? curM.items.slice() : [];
            mItems.unshift(mChk.value);
            STORAGE.saveMacros({ items: mItems });

            var slotResult = { slotAssigned: false };
            var assign = ctx.body.assignSlot;
            if (assign && typeof assign === "object") {
              var bIdx = Number(assign.bankIndex);
              var sIdx = Number(assign.slotIndex);
              var curSl = STORAGE.getSlots();
              if (curSl && Array.isArray(curSl.banks) && !isNaN(bIdx) && !isNaN(sIdx) && curSl.banks[bIdx] && curSl.banks[bIdx].slots[sIdx]) {
                var code = String(assign.code || "").trim().toUpperCase().slice(0, 4);
                if (!code) {
                  code = (core.suggestSlotCode ? core.suggestSlotCode(mName) : mName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4)) || "TXT";
                }
                curSl.banks[bIdx].slots[sIdx] = {
                  code: code,
                  type: "MACRO",
                  mediaType: "video",
                  label: mName,
                  targetId: macroId,
                  bgImage: ""
                };
                var slChk = core.validateSlots(curSl);
                if (slChk.ok) {
                  STORAGE.saveSlots(slChk.value);
                  slotResult = { slotAssigned: true, bankIndex: bIdx, slotIndex: sIdx, code: code };
                }
              }
            }
            notifyOverlay("RELOAD");
            return Object.assign({ ok: true, macro: mChk.value, slotResult: slotResult }, extraResponse || {});
          }

          if (kind === "mogrt") {
            var mgCheck = core.validateLocalFilePath(ctx.body.mogrtPath, { allowedExtensions: [".mogrt"] });
            if (!mgCheck.ok) {
              var mgErr = new Error(mgCheck.error);
              mgErr.statusCode = 400;
              throw mgErr;
            }
            var mgDur = Number(ctx.body.durationSec);
            if (isNaN(mgDur) || !isFinite(mgDur) || mgDur <= 0) mgDur = 5;
            return finalizeLayerMacro({
              kind: "mogrt",
              mogrtPath: mgCheck.path,
              clipName: mName,
              durationSec: mgDur,
              durationMode: ltDurMode,
              align: ltAlign,
              scope: ltScope
            });
          }

          if (!fs.existsSync(STORAGE.layerTemplatesDir)) {
            fs.mkdirSync(STORAGE.layerTemplatesDir, { recursive: true });
          }
          var tplId = "tpl-" + Date.now();
          var tplFile = tplId + ".prproj";
          var tplSeqName = "_AugLayer_" + tplId;
          var rawTempPath = path.join(STORAGE.layerTemplatesDir, "_tmp-raw-" + Date.now() + "-" + Math.floor(Math.random() * 10000) + ".prproj");

          return evalHostFunction("captureLayerTemplate", {
            templateId: tplId,
            templateSeqName: tplSeqName,
            outputPath: rawTempPath
          }).then(function (hostRes) {
            try {
              if (!hostRes || !hostRes.ok) {
                return hostRes || { ok: false, error: "Falha ao capturar camada no Premiere." };
              }
              var durSec = (hostRes.data && typeof hostRes.data.durationSec === "number" && hostRes.data.durationSec > 0)
                ? hostRes.data.durationSec
                : 5;
              var layers = (hostRes.data && Array.isArray(hostRes.data.layers)) ? hostRes.data.layers : [];
              if (kind === "mogrt_auto" && layers.length > 1) {
                return {
                  ok: false,
                  code: "NEEDS_NEST",
                  layerCount: layers.length,
                  error: "O .mogrt guarda uma camada só e você selecionou " + layers.length + ". Use 'Camada como Nest (.prproj)' para salvar todas juntas."
                };
              }
              var rawBuf = fs.readFileSync(rawTempPath);
              var extractOpts = {
                layers: layers,
                name: mName,
                templateSeqName: tplSeqName,
                sequenceId: (hostRes.data && hostRes.data.sequenceId) || "",
                trackIndex: (hostRes.data && typeof hostRes.data.trackIndex === "number") ? hostRes.data.trackIndex : -1,
                startTicks: (hostRes.data && hostRes.data.startTicks) || "",
                endTicks: (hostRes.data && hostRes.data.endTicks) || "",
                clipName: (hostRes.data && hostRes.data.clipName) || mName
              };

              if (kind === "mogrt_auto") {
                var built;
                try {
                  built = core.buildMogrtFromPrproj(rawBuf, extractOpts);
                } catch (mgBuildErr) {
                  return { ok: false, error: mgBuildErr.message || "Falha ao gerar arquivo .mogrt." };
                }

                var targetDir = resolveMogrtDir();
                try {
                  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
                  // Quick writeability check via atomic temp write
                  var probe = path.join(targetDir, ".aug_probe_" + Date.now());
                  fs.writeFileSync(probe, "");
                  fs.unlinkSync(probe);
                } catch (_eDir) {
                  targetDir = STORAGE.layerTemplatesDir;
                  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
                }

                var savedMogrtPath = core.resolveUniqueFilePath(targetDir, built.safeBase, ".mogrt");
                var mogrtTmp = savedMogrtPath + ".tmp." + process.pid;
                fs.writeFileSync(mogrtTmp, built.mogrtBuffer);
                fs.renameSync(mogrtTmp, savedMogrtPath);

                var currentMogrtDir = resolveMogrtDir();
                return finalizeLayerMacro({
                  kind: "mogrt",
                  mogrtPath: savedMogrtPath,
                  clipName: (hostRes.data && hostRes.data.clipName) || mName,
                  durationSec: durSec,
                  durationMode: ltDurMode,
                  align: ltAlign,
                  scope: ltScope
                }, {
                  generatedMogrtPath: savedMogrtPath,
                  mogrtDir: currentMogrtDir,
                  mogrtFiles: scanMogrtFiles(currentMogrtDir)
                });
              }

              // kind === "prproj" — Nest .prproj só com as camadas selecionadas
              var iso;
              try {
                iso = core.buildIsolatedPrprojFromExport(rawBuf, extractOpts);
              } catch (isoErr) {
                return { ok: false, error: isoErr.message || "Falha ao isolar camada no .prproj." };
              }
              var outPath = path.join(STORAGE.layerTemplatesDir, tplFile);
              var outTmp = outPath + ".tmp." + process.pid;
              fs.writeFileSync(outTmp, iso.prprojBuffer);
              fs.renameSync(outTmp, outPath);

              return finalizeLayerMacro({
                kind: "prproj",
                templateFile: tplFile,
                templateSeqName: tplSeqName,
                layerCount: iso.extracted.layerCount,
                audioCount: iso.extracted.audioCount,
                trackCount: iso.extracted.trackCount,
                audioTrackCount: iso.extracted.audioTrackCount,
                insertAs: ctx.body.insertAs === "layers" ? "layers" : "nest",
                clipName: (hostRes.data && hostRes.data.clipName) || mName,
                durationSec: durSec,
                durationMode: ltDurMode,
                align: ltAlign,
                scope: ltScope
              }, {
                layerCount: iso.extracted.layerCount,
                audioCount: iso.extracted.audioCount,
                warning: ctx.body.insertAs !== "layers" && hostRes.data && hostRes.data.hasAdjustment
                  ? "Dentro do Nest, a Camada de Ajuste só muda as camadas salvas junto com ela, não os clipes de baixo da timeline."
                  : ""
              });
            } finally {
              try {
                if (fs.existsSync(rawTempPath)) fs.unlinkSync(rawTempPath);
              } catch (_eCleanup) {}
            }
          });
        },
        // O painel encaixado não recebe todos os botões do mouse: quem ouve é a barra, que devolve pelo evento capturedBinding
        "POST /api/keybinds/capture": function (ctx) {
          var sent = notifyOverlay(ctx.body.active === true ? "CAPTURE_START" : "CAPTURE_STOP");
          return { ok: true, listening: Boolean(sent && ctx.body.active === true), overlayStatus: overlayStatus };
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
              for (var pi = 0; pi < cParams.length && pi < 1024; pi++) {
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
                if (typeof p.propCount === "number") entry.propCount = p.propCount;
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
            var premiereExport = null;
            if (ctx.body.saveTarget === "premiere") {
              try {
                premiereExport = exportPresetToPremiere(newPreset, true);
              } catch (pxErr) {
                LOGGER.warn("Falha ao exportar preset para o Premiere: " + newPreset.name, pxErr.message);
                premiereExport = { ok: false, error: pxErr.message };
              }
            }
            notifyOverlay("RELOAD");
            return { ok: true, preset: newPreset, slotResult: slotRes, premiereExport: premiereExport };
          }

          if (ctx.body.saveAsName && Array.isArray(ctx.body.components)) {
            return saveModularComponents(ctx.body.saveAsName, ctx.body.components, ctx.body.anchorMode, ctx.body);
          }

          return evalHostFunction("captureClipPreset", ctx.body).then(function (res) {
            if (!res.ok) return res;
            var unread = PRESET_CURVES.readCaptured(res.data.components);
            if (unread.length) {
              LOGGER.warn("Curvas que não deu para ler do clipe: " + unread.join("; "));
              res.data.unsupportedProps = (res.data.unsupportedProps || []).concat(unread.map(function (n) { return n + " (curva)"; }));
            }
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
          // Reimportar o mesmo preset atualiza o existente; id igual com outro nome ganha id próprio
          for (var i = 0; i < imported.length; i++) {
            var incoming = imported[i];
            items = items.filter(function (it) {
              return !(it && it.id === incoming.id && it.name === incoming.name);
            });
            items.push(incoming);
          }
          var importCheck = core.validatePresets({ items: items });
          if (!importCheck.ok) return importCheck;
          items = importCheck.value.items;
          var addedItems = items.splice(items.length - imported.length, imported.length);
          items = addedItems.reverse().concat(items);
          imported = addedItems.slice().reverse();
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
            return wrapApplyForUndo(function () { return evalHostFunction("applyEffect", {
              matchName: fxTarget,
              displayName: fxLabel,
              name: fxLabel,
              mediaType: ctx.body.mediaType || "video"
            }); });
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
            pFound = findPresetByRef(pCache.fullItems, targetKey, targetName);
            if (!pFound) return { ok: false, error: "Preset do Premiere não encontrado." };
            var pPayload = Object.assign({}, slimPresetForHost(pFound), { bakeBezier: Boolean(STORAGE.getConfig() && STORAGE.getConfig().bakeBezier) });
            return wrapApplyForUndo(function () { return evalHostFunction("applyPreset", pPayload); });
          }
          if (type === "PRESET") {
            var presetData = ctx.body.preset;
            var pFallbackName = ctx.body.name || ctx.body.label || "";
            if (!presetData && (ctx.body.targetId || pFallbackName)) {
              presetData = findPresetByRef(STORAGE.getPresets().items, ctx.body.targetId, pFallbackName);
            }
            if (!presetData) return { ok: false, error: "Preset não encontrado." };
            var prPayload = Object.assign({}, slimPresetForHost(presetData), { bakeBezier: Boolean(STORAGE.getConfig() && STORAGE.getConfig().bakeBezier) });
            return wrapApplyForUndo(function () { return evalHostFunction("applyPreset", prPayload); });
          }
          if (type === "MACRO") {
            var macroData = ctx.body.macro;
            var mFallbackName = ctx.body.name || ctx.body.label || "";
            if (!macroData && (ctx.body.targetId || mFallbackName)) {
              macroData = findPresetByRef(STORAGE.getMacros().items, ctx.body.targetId, mFallbackName);
            }
            if (!macroData) return { ok: false, error: "Macro não encontrada." };
            var hydratedMacro = hydrateMacroForHost(macroData);
            return wrapApplyForUndo(function () { return runMacroOnHost(hydratedMacro); });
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
        "POST /api/undo/disarm": function () {
          UNDO.clear();
          return { ok: true };
        },
        "POST /api/undo": function () { return inHostQueue(function () {
          function decide() {
            return UNDO.undo().then(function (res) {
              var d = (res && res.data) || {};
              LOGGER.info("Ctrl+Z: " + (d.nativeUndo ? "edição do Premiere" : res && res.ok ? "ação de plugin" : "não desfez" + (res && res.error ? " (" + res.error + ")" : "")) + " | restam " + UNDO.count());
              return res;
            });
          }
          // Cursor no painel de um plugin: vale o histórico do painel, igual ao botão de desfazer dele
          if (!focusedPanel) return decide();
          return askPlugin("panel", { pluginId: focusedPanel, label: "" }, false).then(function (r) {
            if (r && !r.declined && !r.noReply) return { ok: true, data: { panelUndo: true } };
            focusedPanel = "";
            return decide();
          });
        }); },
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
        window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.undo.armed", function (e) {
          try {
            var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            if (!data || typeof data.pluginId !== "string") return;
            var pid = data.pluginId.trim();
            if (!pid || pid.length > 64 || !/^[a-z0-9._-]+$/i.test(pid)) return;
            UNDO.push({ pluginId: pid, label: String(data.label || pid), before: data.before, after: data.after, project: data.project });
          } catch (_ue) {}
        });
        window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.undo.disarm", function (e) {
          try {
            var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            if (!data || typeof data.pluginId !== "string") return;
            UNDO.undoneElsewhere(data.pluginId, data.at);
          } catch (_ud) {}
        });
        window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.undo.done", function (e) {
          try {
            var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            var waiter = data && Object.prototype.hasOwnProperty.call(undoWaiters, String(data.reqId)) ? undoWaiters[String(data.reqId)] : null;
            if (waiter) waiter({ ok: data.ok === true, retryable: data.retryable === true, declined: data.declined === true, error: String(data.error || "").slice(0, 200) });
          } catch (_uo) {}
        });
        window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.undo.focus", function (e) {
          try {
            var data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            if (!data || typeof data.pluginId !== "string" || !/^[a-z0-9._-]{1,64}$/i.test(data.pluginId)) return;
            if (data.focused === true) focusedPanel = data.pluginId;
            else if (focusedPanel === data.pluginId) focusedPanel = "";
          } catch (_uf) {}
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
        shutdownOverlay();
        if (serverHandle) serverHandle.stop();
      });
    }

    boot();
  } catch (fatalErr) {
    writeBootError(fatalErr);
  }
})();
