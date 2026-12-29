"use strict";

// Ouve cada áudio com um modelo que roda no PC (CED-mini) e diz o que é o som: porta, trovão, risada...
// Python, modelo e FFmpeg vêm do instalador (pasta runtime/sons do HUB). Sem eles, o resto funciona igual.

var fs = require("fs");
var os = require("os");
var crypto = require("crypto");
var path = require("path");
var childProcess = require("child_process");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));
var audioAnalyzer = require("./audio-analyzer");
var labels = require("./sound-labels");

// CED-mini do projeto sherpa-onnx (2024-04-19). Arquivo trocado ou incompleto não é aberto
var MODEL_SHA256 = {
  "model.onnx": "d420f8b05b7850d9b5cdbffd944d5fff6dad5c9942c6be232a3230db42d757b8",
  "class_labels_indices.csv": "cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429"
};
var VERSION = 1;
var IN_FLIGHT = 8;
var SAVE_EVERY = 60;
var START_TIMEOUT_MS = 60000;
var STALL_TIMEOUT_MS = 150000;
var MIN_SHOW = 0.2;
var MIN_AI = 0.12;

function pythonPath() {
  // Sem a pasta do instalador: ambiente do Premiere Super MCP, que já traz numpy e onnxruntime
  var venv = path.join(os.homedir(), ".gemini", "antigravity", "scratch", "premiere-super-mcp", "local-worker", ".venv");
  return process.platform === "win32" ? path.join(venv, "Scripts", "python.exe") : path.join(venv, "bin", "python");
}

function getStatus(store, opts) {
  var o = opts || {};
  var bundled = audioAnalyzer.soundRuntimeDir();
  var hasBundled = bundled && fs.existsSync(path.join(bundled, "receita.txt")); // o instalador grava por último
  var modelDir = hasBundled ? path.join(bundled, "ced-mini") : path.join(store.dataDir, "models", "ced-mini");
  var py = o.python || (hasBundled ? path.join(bundled, "python", "python.exe") : pythonPath());
  var reason = "";
  if (!fs.existsSync(path.join(modelDir, "model.onnx")) || !fs.existsSync(path.join(modelDir, "class_labels_indices.csv"))) reason = "para reconhecer os sons, rode o Instalar-TTM-HUB e aceite a análise de som";
  else if (!fs.existsSync(py)) reason = "falta o Python da análise de som: rode o Instalar-TTM-HUB";
  else if (!audioAnalyzer.findFfmpeg() && !o.args) reason = "ffmpeg não encontrado";
  return { ready: !reason, reason: reason, modelDir: modelDir, python: py };
}

function verifyModel(modelDir) {
  return Object.keys(MODEL_SHA256).every(function (name) {
    try { return crypto.createHash("sha256").update(fs.readFileSync(path.join(modelDir, name))).digest("hex") === MODEL_SHA256[name]; } catch (_e) { return false; }
  });
}

function needsRecognition(it) {
  return Boolean(it && it.filePath && it.mediaKind === "audio" && !(it.audio && (it.audio.failed || it.audio.silent)) &&
    !(it.sounds && it.sounds.v === VERSION && it.sounds.sizeBytes === it.sizeBytes));
}

function cleanTags(raw) {
  return (Array.isArray(raw) ? raw : []).filter(function (t) {
    return Array.isArray(t) && typeof t[0] === "string" && isFinite(Number(t[1]));
  }).slice(0, 6).map(function (t) { return [t[0].slice(0, 80), Number(t[1])]; });
}

// opts: { ids, abortRef, onProgress, python, args }
function recognizeLibrary(store, opts) {
  var o = opts || {};
  var st = getStatus(store, o);
  if (!st.ready) return Promise.reject(new Error(st.reason));
  if (!o.args && !verifyModel(st.modelDir)) return Promise.reject(new Error("o modelo de sons está incompleto ou foi alterado; baixe de novo"));
  var only = null;
  if (Array.isArray(o.ids)) { only = {}; o.ids.forEach(function (id) { only["i:" + id] = true; }); }
  var todo = store.getLocalLibrary().items.filter(function (it) { return needsRecognition(it) && (!only || only["i:" + it.id]); });
  var total = todo.length;
  if (!total) return Promise.resolve({ ok: true, total: 0, doneCount: 0, failedCount: 0, aborted: false });

  return new Promise(function (resolve, reject) {
    var args = o.args || ["-I", "-B", path.join(__dirname, "sound-tagger.py"), st.modelDir, audioAnalyzer.findFfmpeg()];
    var child = childProcess.spawn(st.python, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: coreSec.sanitizeChildEnv(process.env) });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_p) {}
    var next = 0;
    var done = 0;
    var failed = 0;
    var waiting = {};
    var pending = {};
    var pendingCount = 0;
    var text = "";
    var err = "";
    var over = false;
    var lastSign = Date.now();
    var ready = false;

    function flush() {
      if (!pendingCount) return;
      store.applySoundTags(pending);
      pending = {};
      pendingCount = 0;
    }
    function finish(error) {
      if (over) return;
      over = true;
      clearInterval(poll);
      try { child.stdin.end(); } catch (_s) {}
      try { child.kill(); } catch (_k) {}
      try { flush(); } catch (e) { error = error || e; }
      if (error) reject(error);
      else resolve({ ok: true, total: total, doneCount: done, failedCount: failed, aborted: Boolean(o.abortRef && o.abortRef.aborted) });
    }
    var poll = setInterval(function () {
      if (o.abortRef && o.abortRef.aborted) finish();
      else if (Date.now() - lastSign > (ready ? STALL_TIMEOUT_MS : START_TIMEOUT_MS)) finish(new Error("O reconhecimento de sons parou de responder"));
    }, 200);

    function feed() {
      while (next < todo.length && Object.keys(waiting).length < IN_FLIGHT) {
        var it = todo[next++];
        var chk = coreSec.validateLocalFilePath(it.filePath);
        if (!chk.ok) { record(it, []); failed++; continue; }
        waiting["i:" + it.id] = it;
        child.stdin.write(JSON.stringify({ id: it.id, path: chk.path, durationSec: it.audio ? it.audio.durationSec : 0 }) + "\n");
      }
      if (done >= total) finish();
    }
    function record(it, tags) {
      pending[it.id] = { v: VERSION, sizeBytes: it.sizeBytes, tags: tags };
      pendingCount++;
      done++;
      if (pendingCount >= SAVE_EVERY) flush();
      if (typeof o.onProgress === "function") o.onProgress({ done: done, total: total });
    }
    function onLine(line) {
      var msg;
      try { msg = JSON.parse(line); } catch (_j) { return; }
      lastSign = Date.now();
      if (msg.ready) { ready = true; return feed(); }
      var it = waiting["i:" + msg.id];
      if (!it) return;
      delete waiting["i:" + msg.id];
      if (msg.error) failed++;
      record(it, cleanTags(msg.tags));
      feed();
    }
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", function (c) {
      if (over) return;
      text += c;
      var at;
      try {
        while (!over && (at = text.indexOf("\n")) !== -1) {
          var line = text.slice(0, at);
          text = text.slice(at + 1);
          onLine(line);
        }
      } catch (e) { finish(e); }
    });
    child.stderr.on("data", function (c) { err = (err + c.toString("utf8")).slice(-600); });
    child.stdin.on("error", function () {});
    child.on("error", finish);
    child.on("close", function (code) {
      if (!over) finish(new Error("O reconhecimento de sons fechou (" + code + "): " + (err.trim().split("\n").pop() || "sem detalhe")));
    });
  });
}

function useful(sounds, min) {
  return (sounds && Array.isArray(sounds.tags) ? sounds.tags : []).filter(function (t) { return t[1] >= min && !labels.GENERIC[t[0]]; });
}

function describe(sounds) {
  var seen = {};
  return useful(sounds, MIN_SHOW).map(function (t) { return labels.names(t[0])[0] || t[0].toLowerCase(); }).filter(function (n) {
    if (seen[n]) return false;
    seen[n] = true;
    return true;
  }).slice(0, 3).join(", ");
}

function searchWords(sounds) {
  return useful(sounds, MIN_SHOW).map(function (t) { return labels.names(t[0]).join(" ") + " " + t[0]; }).join(" ");
}

function forAi(sounds) {
  var list = (sounds && sounds.tags || []).filter(function (t) { return t[1] >= MIN_AI; }).slice(0, 4);
  return list.length ? list.map(function (t) { return t[0] + " " + Math.round(t[1] * 100) + "%"; }) : undefined;
}

module.exports = {
  getStatus: getStatus,
  verifyModel: verifyModel,
  needsRecognition: needsRecognition,
  recognizeLibrary: recognizeLibrary,
  describe: describe,
  searchWords: searchWords,
  forAi: forAi
};
