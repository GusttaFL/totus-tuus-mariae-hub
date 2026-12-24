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

    function getThemesPayload() {
      var builtIn = listThemesFromDir(builtInThemesDir, "builtin");
      var user = listThemesFromDir(STORAGE.userThemesDir, "user");
      var hubCfg = STORAGE.getHubConfig();
      return {
        ok: true,
        activeTheme: hubCfg.activeTheme || "christ-is-king",
        themeOverrides: hubCfg.themeOverrides || {},
        userThemesDir: STORAGE.userThemesDir,
        themes: builtIn.concat(user)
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
          startVisible: false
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

    function findPremiereUserPresetsFile() {
      try {
        var docsBase = path.join(os.homedir(), "Documents", "Adobe", "Premiere Pro");
        if (!fs.existsSync(docsBase)) return null;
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
            if (fs.existsSync(candidate)) return candidate;
          }
        }
      } catch (_err) {}
      return null;
    }

    function loadPremiereUserPresets(forceReload) {
      var found = findPremiereUserPresetsFile();
      if (!found) {
        premierePresetsCache = { filePath: "", mtimeMs: 0, fullItems: [], summaryItems: [] };
        return premierePresetsCache;
      }
      var stat;
      try {
        stat = fs.statSync(found);
      } catch (_e) {
        return premierePresetsCache;
      }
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

    function buildRoutes() {
      return {
        "GET /api/health": function () {
          return evalHostFunction("ping").then(function (pingRes) {
            return {
              ok: true,
              pluginId: PLUGIN_ID,
              version: "1.0.0",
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
          return {
            ok: true,
            catalog: cachedCatalog,
            premierePresets: pproPresets.summaryItems || [],
            externalCommands: HUB_BUS.listExternalCommands()
          };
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
          var body = ctx.body || {};
          var allowedKeys = [
            "hotkey",
            "onlyWhenPremiereFocused",
            "positionMode",
            "overlayWidth",
            "templatesPrproj",
            "defaultKeyframeMode",
            "bakeBezier",
            "applyToAdjustmentLayer",
            "transitionDurationFrames"
          ];
          var merged = Object.assign({}, current);
          for (var ak = 0; ak < allowedKeys.length; ak++) {
            var k = allowedKeys[ak];
            if (Object.prototype.hasOwnProperty.call(body, k)) {
              merged[k] = body[k];
            }
          }

          if (Object.prototype.hasOwnProperty.call(body, "overlayWidth")) {
            var ow = Number(body.overlayWidth);
            if (isNaN(ow) || !isFinite(ow)) {
              var owErr = new Error("overlayWidth inválido.");
              owErr.statusCode = 400;
              throw owErr;
            }
            merged.overlayWidth = Math.max(460, Math.min(960, Math.round(ow)));
          }
          if (Object.prototype.hasOwnProperty.call(body, "transitionDurationFrames")) {
            var tf = Number(body.transitionDurationFrames);
            if (isNaN(tf) || !isFinite(tf)) {
              var tfErr = new Error("transitionDurationFrames inválido.");
              tfErr.statusCode = 400;
              throw tfErr;
            }
            merged.transitionDurationFrames = Math.max(1, Math.min(3600, Math.round(tf)));
          }
          if (Object.prototype.hasOwnProperty.call(body, "positionMode")) {
            var pm = String(body.positionMode || "");
            if (pm !== "cursor" && pm !== "center" && pm !== "last") {
              var pmErr = new Error("positionMode inválido.");
              pmErr.statusCode = 400;
              throw pmErr;
            }
            merged.positionMode = pm;
          }
          if (Object.prototype.hasOwnProperty.call(body, "defaultKeyframeMode")) {
            var km = String(body.defaultKeyframeMode || "");
            if (km !== "anchor_in" && km !== "anchor_out" && km !== "scale") {
              var kmErr = new Error("defaultKeyframeMode inválido.");
              kmErr.statusCode = 400;
              throw kmErr;
            }
            merged.defaultKeyframeMode = km;
          }
          if (Object.prototype.hasOwnProperty.call(body, "templatesPrproj")) {
            var tpl = String(body.templatesPrproj || "").trim();
            if (tpl) {
              var tplCheck = core.validateCommonPath(tpl);
              if (!tplCheck.ok || path.extname(tplCheck.path).toLowerCase() !== ".prproj") {
                var tplErr = new Error("Caminho de template .prproj inválido.");
                tplErr.statusCode = 400;
                throw tplErr;
              }
              merged.templatesPrproj = tplCheck.path;
            } else {
              merged.templatesPrproj = "";
            }
          }
          if (body.snapshot && typeof body.snapshot === "object" && !Array.isArray(body.snapshot)) {
            var nextSnap = Object.assign({}, current.snapshot);
            if (Object.prototype.hasOwnProperty.call(body.snapshot, "autoImport")) {
              nextSnap.autoImport = Boolean(body.snapshot.autoImport);
            }
            if (Object.prototype.hasOwnProperty.call(body.snapshot, "autoCreateBin")) {
              nextSnap.autoCreateBin = Boolean(body.snapshot.autoCreateBin);
            }
            if (Object.prototype.hasOwnProperty.call(body.snapshot, "binName")) {
              nextSnap.binName = String(body.snapshot.binName || "_Snapshots").trim() || "_Snapshots";
            }
            if (Object.prototype.hasOwnProperty.call(body.snapshot, "pattern")) {
              nextSnap.pattern = String(body.snapshot.pattern || "{Sequencia}_{Timecode}").trim() || "{Sequencia}_{Timecode}";
            }
            if (Object.prototype.hasOwnProperty.call(body.snapshot, "format")) {
              var sfmt = String(body.snapshot.format || "png").toLowerCase();
              if (sfmt !== "png" && sfmt !== "jpg") {
                var sfErr = new Error("Formato de snapshot inválido (use png ou jpg).");
                sfErr.statusCode = 400;
                throw sfErr;
              }
              nextSnap.format = sfmt;
            }
            if (Object.prototype.hasOwnProperty.call(body.snapshot, "outputDir")) {
              var sdir = String(body.snapshot.outputDir || "").trim();
              if (sdir) {
                if (sdir.indexOf("{PastaDoProjeto}") !== -1) {
                  if (sdir.indexOf("..") !== -1 || sdir.indexOf("\0") !== -1 || /^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/.test(sdir) || sdir.indexOf("\\\\") === 0 || sdir.indexOf("//") === 0 || sdir.charAt(0) === "-") {
                    var sdErr = new Error("Caminho de snapshot inválido.");
                    sdErr.statusCode = 400;
                    throw sdErr;
                  }
                  nextSnap.outputDir = sdir;
                } else {
                  var sDirCheck = core.validateCommonPath(sdir);
                  if (!sDirCheck.ok) {
                    var sdErr2 = new Error(sDirCheck.error);
                    sdErr2.statusCode = 400;
                    throw sdErr2;
                  }
                  nextSnap.outputDir = sDirCheck.path;
                }
              } else {
                nextSnap.outputDir = "";
              }
            }
            merged.snapshot = nextSnap;
          }
          STORAGE.saveConfig(merged);
          return { ok: true, config: merged };
        },
        "GET /api/slots": function () {
          return { ok: true, slots: STORAGE.getSlots() };
        },
        "POST /api/slots": function (ctx) {
          if (!Array.isArray(ctx.body.banks) || ctx.body.banks.length !== 5) {
            return { ok: false, error: "São obrigatórios exatamente 5 bancos." };
          }
          for (var bi = 0; bi < ctx.body.banks.length; bi++) {
            var bank = ctx.body.banks[bi];
            if (!bank || typeof bank !== "object" || !Array.isArray(bank.slots) || bank.slots.length !== 9) {
              var bErr = new Error("Cada banco deve ser um objeto contendo exatamente 9 slots.");
              bErr.statusCode = 400;
              throw bErr;
            }
            for (var si = 0; si < bank.slots.length; si++) {
              var sl = bank.slots[si];
              if (sl && typeof sl === "object" && sl.bgImage) {
                var cleanBg = themeEngine.sanitizeAssetPath(String(sl.bgImage));
                if (!cleanBg) {
                  var imgErr = new Error("Imagem de fundo inválida no banco " + (bi + 1) + ", slot " + (si + 1) + ".");
                  imgErr.statusCode = 400;
                  throw imgErr;
                }
                sl.bgImage = cleanBg;
              }
            }
          }
          STORAGE.saveSlots({ banks: ctx.body.banks });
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
        "POST /api/preset/capture": function (ctx) {
          return evalHostFunction("captureClipPreset", ctx.body).then(function (res) {
            if (!res.ok) return res;
            if (ctx.body.saveAsName) {
              var current = STORAGE.getPresets();
              var items = Array.isArray(current.items) ? current.items.slice() : [];
              var newPreset = {
                id: "preset-" + Date.now(),
                source: "clip",
                name: String(ctx.body.saveAsName).trim(),
                anchorMode: ctx.body.anchorMode || res.data.anchorMode || "anchor_in",
                compatibility: res.data.compatibility || "full",
                unsupportedProps: res.data.unsupportedProps || [],
                components: res.data.components || [],
                createdAt: new Date().toISOString()
              };
              items.unshift(newPreset);
              STORAGE.savePresets({ items: items });
              notifyOverlay("RELOAD");
              return { ok: true, preset: newPreset };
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
          if (!Array.isArray(ctx.body.items)) {
            return { ok: false, error: "Lista 'items' inválida." };
          }
          STORAGE.saveMacros({ items: ctx.body.items });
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
            return evalHostFunction("applyEffect", {
              matchName: fxTarget,
              displayName: fxLabel,
              name: fxLabel,
              mediaType: ctx.body.mediaType || "video"
            });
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
            return evalHostFunction("applyPreset", pFound);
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
            return evalHostFunction("applyPreset", presetData);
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
            return evalHostFunction("runMacro", macroData);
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
          if (ctx.body.activeTheme) {
            var safeId = themeEngine.sanitizeThemeId(ctx.body.activeTheme);
            if (!safeId) {
              var err = new Error("ID de tema inválido.");
              err.statusCode = 400;
              throw err;
            }
            hubCfg.activeTheme = safeId;
          }
          if (ctx.body.themeOverrides && typeof ctx.body.themeOverrides === "object" && !Array.isArray(ctx.body.themeOverrides)) {
            hubCfg.themeOverrides = ctx.body.themeOverrides;
          }
          hubCfg.updatedAt = new Date().toISOString();
          STORAGE.saveHubConfig(hubCfg);
          notifyOverlay("RELOAD");
          dispatchCepEvent("com.totustuusmariae.hub.themeChanged", hubCfg);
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
          var restored = STORAGE.importBackup(ctx.body.backup || ctx.body);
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
