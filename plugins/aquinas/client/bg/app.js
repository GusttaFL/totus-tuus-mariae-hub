(function () {
  "use strict";

  var cepRequire = (typeof window !== "undefined" && window.cep_node && typeof window.cep_node.require === "function")
    ? window.cep_node.require
    : ((typeof window !== "undefined" && typeof window.require === "function") ? window.require : require);

  var fs = cepRequire("fs");
  var path = cepRequire("path");
  var os = cepRequire("os");

  var PLUGIN_ID = "com.totustuusmariae.aquinas";

  function writeBootError(err) {
    try {
      var appData = process.env.APPDATA || path.join(os.homedir(), ".totus-tuus-mariae-hub");
      var logDir = path.join(appData, "TotusTuusMariaeHub", "logs");
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      var logFile = path.join(logDir, "aquinas-boot-error.log");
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
    var curveEngine = cepRequire(path.join(pluginRoot, "client", "shared", "curve-engine.js"));
    var aquinasStoreMod = cepRequire(path.join(pluginRoot, "lib", "aquinas-store.js"));

    var STORE = aquinasStoreMod.createAquinasStore({
      core: core,
      curveEngine: curveEngine
    });
    var LOGGER = core.createLogger({
      logFile: path.join(STORE.logsDir, "aquinas.log"),
      maxEntries: 200
    });

    var hostJson2Path = path.join(pluginRoot, "host", "json2.jsx");
    var hostPproPath = path.join(pluginRoot, "host", "PPRO.jsx");
    var hostLoadedChecked = false;
    var boundCmdListeners = {};
    var pendingOpenProbe = null;
    var lastOpenRequestMs = 0;

    function escapeExtendScriptPath(p) {
      return JSON.stringify(String(p || "").replace(/\\/g, "/")).slice(1, -1); // o texto entra entre aspas no script
    }

    function ensureHostLoaded() {
      if (hostLoadedChecked) return Promise.resolve(true);
      return new Promise(function (resolve) {
        if (typeof window === "undefined" || !window.__adobe_cep__) {
          return resolve(false);
        }
        window.__adobe_cep__.evalScript("typeof $._TTM_AQUINAS === \"object\"", function (res) {
          if (res === "true") {
            hostLoadedChecked = true;
            return resolve(true);
          }
          var loaderScript = "(function(){try{if(typeof JSON!=='object'){$.evalFile(\"" +
            escapeExtendScriptPath(hostJson2Path) +
            "\");}$.evalFile(\"" +
            escapeExtendScriptPath(hostPproPath) +
            "\");return typeof $._TTM_AQUINAS==='object'?'ok':'missing';}catch(e){return 'err:'+e.message;}})()";
          window.__adobe_cep__.evalScript(loaderScript, function (loadRes) {
            if (loadRes === "ok") {
              hostLoadedChecked = true;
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
            return resolve({ ok: false, error: "Premiere Pro CEP indisponível." });
          }
          var safeFn = String(fnName || "").replace(/[^a-zA-Z0-9_]/g, "");
          if (!safeFn) return resolve({ ok: false, error: "Função host inválida." });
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
              return resolve({ ok: false, error: "Erro ao executar ExtendScript: " + String(result) });
            }
            try {
              resolve(JSON.parse(result));
            } catch (_e) {
              resolve({ ok: false, error: "Resposta inválida do host." });
            }
          });
        });
      });
    }

    var premiereMajor = 0;
    try {
      var hostEnv = window.__adobe_cep__.getHostEnvironment();
      premiereMajor = parseInt(String((typeof hostEnv === "string" ? JSON.parse(hostEnv) : hostEnv).appVersion), 10) || 0;
    } catch (_he) {}
    var nativeExact = cepRequire(path.join(pluginRoot, "lib", "native-exact.js")).createNativeExact({
      core: core,
      store: STORE,
      evalHost: evalHostFunction,
      premiereMajor: premiereMajor
    });

    function buildLogicalSpansForProperty(clip, prop, fps) {
      var saved = STORE.findBakedSpansForProperty(clip.clipUid, prop.compMatchName, prop.propDisplayName);
      var keys = prop.keys || [];
      if (keys.length < 2) return [];
      var frameDur = 1 / ((typeof fps === "number" && fps > 0) ? fps : 30);
      var spans = [];
      var usedEndIdx = -1;
      var tol = 0.06;

      for (var i = 0; i < keys.length - 1; i++) {
        if (i < usedEndIdx) continue;
        var kA = keys[i];
        var matched = null;
        for (var s = 0; s < saved.length; s++) {
          var sv = saved[s];
          var startTickExact = Boolean(sv.startTicks && kA.ticks && String(kA.ticks) === String(sv.startTicks));
          if (startTickExact || Math.abs(kA.timeSec - sv.startSec) <= tol) {
            // Exact tick match first, otherwise pick the CLOSEST key to sv.endSec (never the first key inside 0.06s!)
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
        if (matched) {
          var kEndMatched = keys[matched.endIdx];
          // Always read LIVE keyframe timestamps and values from Premiere Pro (never stale cached startValue/endValue)
          spans.push({
            clipUid: clip.clipUid,
            compIndex: prop.compIndex,
            compMatchName: prop.compMatchName,
            compDisplayName: prop.compDisplayName,
            propIndex: prop.propIndex,
            propDisplayName: prop.propDisplayName,
            startSec: kA.timeSec,
            endSec: kEndMatched.timeSec,
            startTicks: kA.ticks,
            endTicks: kEndMatched.ticks,
            startValue: kA.value,
            endValue: kEndMatched.value,
            prevBakedRecord: matched.saved
          });
          usedEndIdx = matched.endIdx;
          i = matched.endIdx - 1;
        } else {
          var extEnd = (typeof curveEngine.detectExternalBakedSpanEnd === "function")
            ? curveEngine.detectExternalBakedSpanEnd(keys, i, frameDur)
            : -1;
          if (extEnd !== -1) {
            var kEnd = keys[extEnd];
            spans.push({
              clipUid: clip.clipUid,
              compIndex: prop.compIndex,
              compMatchName: prop.compMatchName,
              compDisplayName: prop.compDisplayName,
              propIndex: prop.propIndex,
              propDisplayName: prop.propDisplayName,
              startSec: kA.timeSec,
              endSec: kEnd.timeSec,
              startTicks: kA.ticks,
              endTicks: kEnd.ticks,
              startValue: kA.value,
              endValue: kEnd.value
            });
            usedEndIdx = extEnd;
            i = extEnd - 1;
          } else {
            var kB = keys[i + 1];
            spans.push({
              clipUid: clip.clipUid,
              compIndex: prop.compIndex,
              compMatchName: prop.compMatchName,
              compDisplayName: prop.compDisplayName,
              propIndex: prop.propIndex,
              propDisplayName: prop.propDisplayName,
              startSec: kA.timeSec,
              endSec: kB.timeSec,
              startTicks: kA.ticks,
              endTicks: kB.ticks,
              startValue: kA.value,
              endValue: kB.value
            });
          }
        }
      }
      return spans;
    }

    function applyCurveFromHubBus(curve, meta, modeOverride) {
      var cfg = STORE.getConfig();
      var mode = modeOverride || cfg.applyMode || "smart_bake";
      var exactCurve = mode === "native_exact" ? curveEngine.toNativeBezier(curve) : null;
      if (mode === "native_exact" && !exactCurve) mode = "smart_bake"; // Bounce, Elastic e Multi-Ponto
      return evalHostFunction("inspectSelectedClips").then(function (insp) {
        if (!insp || !insp.ok || !insp.data) {
          LOGGER.warn("HUB Bus: falha ao inspecionar seleção", insp && insp.error);
          return;
        }
        var data = insp.data;
        var clips = data.clips || [];
        var fps = data.fps || 30;
        var timebaseTicks = Number(data.timebase) || Math.round(curveEngine.TICKS_PER_SEC / fps);
        var operations = [];
        var records = [];

        for (var c = 0; c < clips.length; c++) {
          var clip = clips[c];
          var props = clip.properties || [];
          for (var p = 0; p < props.length; p++) {
            var prop = props[p];
            var spans = buildLogicalSpansForProperty(clip, prop, fps);
            if (mode === "unbake" && typeof curveEngine.mergeContiguousSpansForUnbake === "function") {
              spans = curveEngine.mergeContiguousSpansForUnbake(spans);
            }
            for (var s = 0; s < spans.length; s++) {
              var sp = spans[s];
              if (mode === "unbake") {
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
                  prevBakedRecord: sp.prevBakedRecord || null,
                  mode: "unbake"
                });
                records.push({ unbake: true, span: sp });
              } else if (
                mode === "native_exact" ||
                mode === "native_bezier" ||
                mode === "native_hold" ||
                mode === "native_ease_in" ||
                mode === "native_ease_out"
              ) {
                var natVariant = mode === "native_hold"
                  ? "hold"
                  : (mode === "native_ease_in" ? "ease_in" : (mode === "native_ease_out" ? "ease_out" : "bezier"));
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
                  prevBakedRecord: sp.prevBakedRecord || null,
                  mode: "native_interp",
                  nativeVariant: natVariant,
                  curve: exactCurve || undefined
                });
                records.push({ unbake: true, span: sp });
              } else {
                var baked = curveEngine.bakeSpanKeyframes(sp, curve, {
                  fps: fps,
                  timebaseTicks: timebaseTicks,
                  density: cfg.density,
                  maxKeys: cfg.maxKeysPerSpan
                });
                if (!baked.ok) continue;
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
                  prevBakedRecord: sp.prevBakedRecord || null,
                  mode: "smart_bake",
                  keys: baked.keys
                });
                records.push({
                  unbake: false,
                  span: sp,
                  baked: baked
                });
              }
            }
          }
        }

        if (operations.length === 0) {
          LOGGER.info("HUB Bus: nenhum trecho animado selecionado.");
          return;
        }
        var undoLabel = mode === "unbake"
          ? "Limpar (Linear)"
          : ((meta && meta.name) ? String(meta.name) : curveEngine.describeCurve(curve));
        var sending = exactCurve
          ? nativeExact.apply(operations, undoLabel)
          : evalHostFunction("applyBakedSpans", { operations: operations, undoLabel: undoLabel });
        return sending.then(function (applyRes) {
          if (applyRes && applyRes.ok) {
            var applied = applyRes.data || {};
            if (applied.appliedSpans === 0) {
              LOGGER.warn("HUB Bus: nenhum trecho recebeu a curva", Array.isArray(applied.errors) ? applied.errors[0] : "");
            }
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
                  density: cfg.density
                });
              }
            }
            if (applyRes.data && applyRes.data.undoCaptured && applyRes.data.undoEntry) {
              if (typeof STORE.pushUndoEntry === "function") {
                STORE.pushUndoEntry(applyRes.data.undoEntry);
              }
              dispatchCepEvent("com.totustuusmariae.hub.undo.armed", {
                pluginId: PLUGIN_ID,
                label: "Aquinas: " + undoLabel,
                count: applyRes.data.undoStackCount || 1,
                before: applyRes.data.undoEntry.histBefore,
                after: applyRes.data.undoEntry.histAfter,
                project: applyRes.data.undoEntry.histProject
              });
            }
            dispatchCepEvent(PLUGIN_ID + ".stateChanged", { source: "hub-bus" });
          } else {
            LOGGER.warn("HUB Bus: erro ao aplicar curva", applyRes && applyRes.error);
          }
        });
      });
    }

    function handleHubCommand(cmdId) {
      if (cmdId === "open-panel") {
        var now = Date.now();
        if (pendingOpenProbe || (now - lastOpenRequestMs) < 1500) {
          LOGGER.info("Abertura duplicada ignorada (debounce).");
          return;
        }
        lastOpenRequestMs = now;
        var reqId = String(now) + "-" + Math.floor(Math.random() * 10000);
        // Probe if panel is already open AND wait 320ms so AugustinusOverlay finishes hiding/returning OS focus (High-DPI safe)
        pendingOpenProbe = {
          reqId: reqId,
          timer: setTimeout(function () {
            pendingOpenProbe = null;
            try {
              if (window.__adobe_cep__) {
                window.__adobe_cep__.requestOpenExtension(PLUGIN_ID + ".panel", "");
                LOGGER.info("Abrindo painel Aquinas (não estava aberto).");
              }
            } catch (e) {
              LOGGER.warn("Falha ao abrir painel Aquinas", e.message);
            }
          }, 320)
        };
        dispatchCepEvent(PLUGIN_ID + ".panel.ping", { reqId: reqId });
        return;
      }
      if (cmdId === "unbake-linear") {
        applyCurveFromHubBus({ type: "linear" }, { id: "linear", name: "Linear" }, "unbake");
        return;
      }
      if (cmdId.indexOf("preset-") === 0) {
        var presetId = cmdId.slice("preset-".length);
        var preset = STORE.getPresetById(presetId);
        if (preset) {
          applyCurveFromHubBus(preset.curve, preset);
        } else {
          LOGGER.warn("HUB Bus: preset não encontrado", presetId);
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
      LOGGER.info("Registrado no HUB Bus (" + payload.commands.length + " comandos).");
    }

    function boot() {
      if (typeof window !== "undefined" && window.__adobe_cep__) {
        window.__adobe_cep__.addEventListener("com.totustuusmariae.augustinus.bg.ready", function () {
          registerOnHubBus();
        });
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".presetsUpdated", function () {
          registerOnHubBus();
        });
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".requestHubRegister", function () {
          registerOnHubBus();
        });
        window.__adobe_cep__.addEventListener("com.totustuusmariae.hub.undo.execute", function (evt) {
          var data = null;
          try {
            data = evt && typeof evt.data === "string" ? JSON.parse(evt.data) : (evt && evt.data) || null;
          } catch (_ue) {}
          if (!data || data.pluginId !== PLUGIN_ID) return;
          var reply = function (res) {
            if (data.reqId) dispatchCepEvent("com.totustuusmariae.hub.undo.done", { reqId: data.reqId, pluginId: PLUGIN_ID, ok: Boolean(res && res.ok), retryable: Boolean(res && res.retryable), error: (res && res.error) || "" });
          };
          (data.drop === true ? nativeExact.forgetLast() : nativeExact.undoLast()).then(function (res) {
            if (res && res.ok && res.data) {
              var metas = Array.isArray(res.data.itemsMeta) ? res.data.itemsMeta : [];
              for (var mi = 0; mi < metas.length; mi++) {
                var m = metas[mi];
                if (!m) continue;
                STORE.removeBakedSpan(m.clipUid, m.compMatchName, m.propDisplayName, m.startSec, m.endSec);
                if (m.prevBakedRecord && typeof STORE.recordBakedSpan === "function") {
                  STORE.recordBakedSpan(m.prevBakedRecord);
                }
              }
              dispatchCepEvent(PLUGIN_ID + ".stateChanged", {
                source: "undo",
                undoneLabel: res.data.undoneLabel,
                remainingUndoCount: res.data.remainingUndoCount
              });
              LOGGER.info("Undo global (Ctrl+Z) executado: " + String(res.data.undoneLabel || "Curva") + " (" + String(res.data.restoredSpans || 0) + " trecho(s), " + String(res.data.removedKeys || 0) + " kf removidos)");
            } else {
              if (res && res.retryable && !data.reqId) {
                dispatchCepEvent("com.totustuusmariae.hub.undo.armed", {
                  pluginId: PLUGIN_ID,
                  label: data.label || "Aquinas",
                  count: 1
                });
              }
              LOGGER.warn("Undo global falhou/sem ação pendente", res && res.error);
            }
            reply(res);
          }, function (e) {
            LOGGER.warn("Undo global falhou", e && e.message);
            reply({ ok: false, error: String((e && e.message) || e) });
          });
        });
        window.__adobe_cep__.addEventListener(PLUGIN_ID + ".panel.pong", function (evt) {
          try {
            var data = evt && typeof evt.data === "string" ? JSON.parse(evt.data) : (evt && evt.data) || {};
            if (pendingOpenProbe && (!data.reqId || data.reqId === pendingOpenProbe.reqId)) {
              clearTimeout(pendingOpenProbe.timer);
              pendingOpenProbe = null;
              LOGGER.info("Painel Aquinas já aberto — foco enviado.");
            }
          } catch (_pErr) {
            if (pendingOpenProbe) {
              clearTimeout(pendingOpenProbe.timer);
              pendingOpenProbe = null;
              LOGGER.info("Painel Aquinas já aberto — foco enviado.");
            }
          }
        });
      }

      registerOnHubBus();
      setTimeout(registerOnHubBus, 1500);

      window.addEventListener("beforeunload", function () {
        dispatchCepEvent("com.totustuusmariae.hub.unregister", { pluginId: PLUGIN_ID });
      });
    }

    boot();
  } catch (fatalErr) {
    writeBootError(fatalErr);
  }
})();
