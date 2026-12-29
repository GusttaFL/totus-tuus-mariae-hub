"use strict";

// Pasta ao vivo: arquivo compatível que entra numa pasta cadastrada vai sozinho para a biblioteca.
// Só acrescenta. Nunca apaga item do índice nem mexe em arquivo do PC.

var fs = require("fs");
var path = require("path");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));
var localLib = require("./local-library");

var QUIET_MS = 1200;       // espera a cópia assentar
var RETRY_MS = 1500;       // arquivo ainda sendo copiado
var MAX_TRIES = 400;       // ~10 min para cópias grandes
var OFFLINE_RETRY_MS = 30000;
var FILES_PER_SLICE = 8;

function norm(p) { return path.resolve(String(p || "")).toLowerCase(); }

function createFolderWatcher(options) {
  var o = options || {};
  var store = o.store;
  var onAdded = typeof o.onAdded === "function" ? o.onAdded : function () {};
  var onState = typeof o.onState === "function" ? o.onState : function () {};
  var onError = typeof o.onError === "function" ? o.onError : function () {};
  var quietMs = o.quietMs === undefined ? QUIET_MS : o.quietMs;
  var retryMs = o.retryMs === undefined ? RETRY_MS : o.retryMs;
  var offlineRetryMs = o.offlineRetryMs === undefined ? OFFLINE_RETRY_MS : o.offlineRetryMs;
  var watchImpl = o.watch || fs.watch;
  var roots = {};
  var stopped = false;
  var draining = false;

  function later(fn, ms) {
    var t = setTimeout(fn, ms);
    if (t && typeof t.unref === "function" && o.unref) t.unref();
    return t;
  }

  function setLive(r, live) {
    if (r.live === live) return;
    r.live = live;
    onState({ path: r.path, live: live });
  }

  function isAlive(r) { return !stopped && roots[r.key] === r; }

  function allowedPath(r, full) {
    var rel = path.relative(r.path, full);
    if (!rel || rel.indexOf("..") === 0 || path.isAbsolute(rel)) return false;
    var segs = rel.split(path.sep);
    if (segs.length - 1 > localLib.MAX_SCAN_DEPTH) return false;
    for (var i = 0; i < segs.length - 1; i++) {
      if (localLib.SKIP_DIRS[segs[i].toLowerCase()]) return false;
    }
    return true;
  }

  function queue(r, full) {
    if (!r.pending[full]) r.pending[full] = { size: -1, tries: 0 };
    schedule(r, quietMs);
  }

  function schedule(r, ms) {
    if (r.timer) clearTimeout(r.timer);
    r.timer = later(function () { r.timer = null; drain(r); }, ms);
  }

  // "ready" | "wait" | "skip" | "dir"
  function inspect(r, full, mark) {
    var st;
    try { st = fs.lstatSync(full); } catch (e) { return e && e.code === "EBUSY" ? { s: "wait" } : { s: "skip" }; }
    if (st.isSymbolicLink()) return { s: "skip" };
    if (st.isDirectory()) return { s: "dir" };
    if (!st.isFile() || !localLib.isSupportedExt(path.extname(full)) || !allowedPath(r, full)) return { s: "skip" };
    if (st.size <= 0 || st.size !== mark.size) { mark.size = st.size; return { s: "wait" }; }
    // O Explorer reserva o tamanho final logo no início: só abrir prova que a cópia acabou
    try { fs.closeSync(fs.openSync(full, "r")); } catch (_o) { return { s: "wait" }; }
    var chk = coreSec.validateLocalFilePath(full);
    if (!chk.ok) return { s: "skip" };
    return { s: "ready", path: chk.path, stat: st };
  }

  function drain(r) {
    if (!isAlive(r)) return;
    if (draining) return schedule(r, 60);
    draining = true;
    var lib;
    try { lib = store.getLocalLibrary(); } catch (e) { draining = false; onError(e); return schedule(r, retryMs); }
    var known = {};
    lib.items.forEach(function (it) { if (it && it.filePath) known["p:" + norm(it.filePath)] = true; });
    (lib.excluded || []).forEach(function (p) { known["p:" + p] = true; });
    var paths = Object.keys(r.pending);
    var ready = [];
    var waiting = false;
    var needReconcile = false;
    var idx = 0;

    function slice() {
      if (!isAlive(r)) { draining = false; return; }
      var end = Math.min(paths.length, idx + FILES_PER_SLICE);
      for (; idx < end; idx++) {
        var full = paths[idx];
        var mark = r.pending[full];
        if (known["p:" + norm(full)]) { delete r.pending[full]; continue; }
        var res = inspect(r, full, mark);
        if (res.s === "wait" && ++mark.tries < MAX_TRIES) { waiting = true; continue; }
        delete r.pending[full];
        if (res.s === "dir") needReconcile = true;
        if (res.s !== "ready") continue;
        try { ready.push(localLib.buildLocalItem(r.path, res.path, res.stat)); } catch (e2) { onError(e2); }
      }
      if (idx < paths.length) return void later(slice, 0);
      draining = false;
      if (ready.length) commit(r, ready);
      if (waiting) schedule(r, retryMs);
      if (needReconcile) reconcile(r);
    }
    slice();
  }

  // Renomeado ou movido = mesmo tamanho e data de um item cujo arquivo sumiu: herda a análise de IA
  function findMoves(ready) {
    var bySig = {};
    ready.forEach(function (it) { bySig[it.sizeBytes + "|" + Math.round(it.mtimeMs)] = it; });
    var moves = {};
    store.getLocalLibrary().items.forEach(function (old) {
      if (!old || !old.filePath) return;
      var hit = bySig[old.sizeBytes + "|" + Math.round(old.mtimeMs)];
      if (!hit || moves[hit.filePath] || hit.ext !== old.ext) return;
      if (!fs.existsSync(old.filePath)) moves[hit.filePath] = old.id;
    });
    return moves;
  }

  function commit(r, ready) {
    try {
      var res = store.addWatchedLocalItems(r.path, ready, findMoves(ready));
      if (res && res.ok && (res.added.length || res.movedCount || res.skippedCount)) {
        onAdded({ folderPath: r.path, items: res.added, movedCount: res.movedCount, skippedCount: res.skippedCount });
      }
    } catch (e) {
      // Biblioteca presa por outro programa: tenta de novo, sem perder os arquivos
      ready.forEach(function (it) { r.pending[it.filePath] = { size: it.sizeBytes, tries: 0 }; });
      schedule(r, retryMs * 2);
      onError(e);
    }
  }

  // Compara só os nomes: pega o que entrou com o painel fechado sem reler 1.800 arquivos
  function reconcile(r) {
    if (!isAlive(r) || r.reconciling) return Promise.resolve(0);
    r.reconciling = true;
    var known = {};
    try {
      var lib = store.getLocalLibrary();
      lib.items.forEach(function (it) { if (it && it.filePath) known["p:" + norm(it.filePath)] = true; });
      (lib.excluded || []).forEach(function (p) { known["p:" + p] = true; });
    } catch (e) { r.reconciling = false; onError(e); return Promise.resolve(0); }
    var dirs = [{ dir: r.path, depth: 0 }];
    var found = 0;
    return new Promise(function (resolve) {
      function next() {
        if (!isAlive(r) || !dirs.length) { r.reconciling = false; return resolve(found); }
        var cur = dirs.shift();
        fs.readdir(cur.dir, { withFileTypes: true }, function (err, list) {
          if (!err) {
            list.forEach(function (d) {
              var full = path.join(cur.dir, d.name);
              if (d.isDirectory()) {
                if (cur.depth < localLib.MAX_SCAN_DEPTH && !localLib.SKIP_DIRS[d.name.toLowerCase()]) dirs.push({ dir: full, depth: cur.depth + 1 });
              } else if (d.isFile() && localLib.isSupportedExt(path.extname(d.name)) && !known["p:" + norm(full)]) {
                found++;
                if (isAlive(r)) queue(r, full);
              }
            });
          }
          next();
        });
      }
      next();
    });
  }

  function goOffline(r) {
    if (r.handle) { try { r.handle.close(); } catch (_c) {} r.handle = null; }
    setLive(r, false);
    if (!isAlive(r) || r.offTimer) return;
    r.offTimer = later(function () { r.offTimer = null; open(r); }, offlineRetryMs);
  }

  function open(r) {
    if (!isAlive(r) || r.handle) return;
    try {
      if (!fs.lstatSync(r.path).isDirectory()) return goOffline(r);
      r.handle = watchImpl(r.path, { recursive: true }, function (_ev, name) {
        if (!isAlive(r)) return;
        if (!name) return void reconcile(r);
        var full = path.join(r.path, String(name));
        if (path.extname(full) && !localLib.isSupportedExt(path.extname(full))) {
          // Pasta também pode ter ponto no nome
          try { if (!fs.lstatSync(full).isDirectory()) return; } catch (_e) { return; }
        }
        queue(r, full);
      });
      r.handle.on("error", function () { goOffline(r); });
    } catch (_open) {
      return goOffline(r);
    }
    setLive(r, true);
    reconcile(r);
  }

  function close(r) {
    if (r.timer) clearTimeout(r.timer);
    if (r.offTimer) clearTimeout(r.offTimer);
    if (r.handle) { try { r.handle.close(); } catch (_c) {} }
    r.handle = null;
    delete roots[r.key];
  }

  // Chame ao abrir o painel e sempre que a lista de pastas mudar
  function sync() {
    if (stopped) return;
    var want = {};
    store.getLocalLibrary().folders.forEach(function (f) {
      var chk = f && f.path ? coreSec.validateCommonPath(f.path) : { ok: false };
      if (chk.ok) want[norm(chk.path)] = chk.path;
    });
    Object.keys(roots).forEach(function (k) { if (!want[k]) close(roots[k]); });
    Object.keys(want).forEach(function (k) {
      if (roots[k]) return;
      roots[k] = { key: k, path: want[k], handle: null, live: null, pending: {}, timer: null, offTimer: null, reconciling: false };
      open(roots[k]);
    });
  }

  return {
    sync: sync,
    isLive: function (folderPath) { var r = roots[norm(folderPath)]; return Boolean(r && r.live); },
    stop: function () { stopped = true; Object.keys(roots).forEach(function (k) { close(roots[k]); }); }
  };
}

module.exports = { createFolderWatcher: createFolderWatcher };
