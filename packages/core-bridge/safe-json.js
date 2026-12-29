"use strict";

var fs = require("fs");
var path = require("path");

/*
 * Leitura/gravação de JSON do usuário com três garantias:
 *  1. Arquivo travado (antivírus, sincronizador, outro processo) NUNCA é tratado como corrompido:
 *     a leitura tenta de novo e, se continuar travado, devolve o último valor bom conhecido em
 *     memória (ou o padrão) SEM tocar no disco. Enquanto isso, gravações naquele arquivo são recusadas.
 *  2. JSON realmente corrompido é copiado para *.corrupt-<ts>.bak e recuperado do backup válido mais
 *     recente em .backups/. O padrão de fábrica só é usado quando não existe backup aproveitável.
 *  3. Toda gravação é atômica (tmp + rename) e guarda a versão anterior em .backups/.
 */

var MAX_RECENT_BACKUPS = 5;
var MAX_DAILY_BACKUPS = 7;
var RETRY_DELAYS_MS = [15, 30, 60, 90, 120];
var BUSY_CODE = "TTM_STORAGE_BUSY";

function sleepSync(ms) {
  var until = Date.now() + ms;
  while (Date.now() < until) {
    // Espera curta: Atomics.wait é proibido na thread principal do painel CEP
  }
}

function isMissingError(err) {
  return Boolean(err && (err.code === "ENOENT" || err.code === "ENOTDIR"));
}

function withRetry(fn) {
  var lastErr = null;
  for (var i = 0; i <= RETRY_DELAYS_MS.length; i++) {
    try {
      return fn();
    } catch (err) {
      if (isMissingError(err)) throw err;
      lastErr = err;
      if (i < RETRY_DELAYS_MS.length) sleepSync(RETRY_DELAYS_MS[i]);
    }
  }
  throw lastErr;
}

function busyError(filePath, cause) {
  var err = new Error(
    "Arquivo em uso por outro programa: " + path.basename(filePath) +
    ". Nada foi gravado, para proteger seus dados. Tente novamente em alguns segundos."
  );
  err.code = BUSY_CODE;
  err.causeCode = (cause && cause.code) || "";
  return err;
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function backupStamp(name, prefix) {
  var n = parseInt(String(name).slice(prefix.length), 10);
  return isFinite(n) ? n : 0;
}

function dayKey(ts) {
  var d = new Date(ts);
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function createSafeJsonIo(options) {
  var opts = options || {};
  // getBackupDir(filePath) -> pasta de backups, ou "" para arquivos sem backup (caches, segredos)
  var getBackupDir = typeof opts.getBackupDir === "function" ? opts.getBackupDir : function () { return ""; };
  var acceptsRoot = typeof opts.acceptsRoot === "function"
    ? opts.acceptsRoot
    : function (parsed) { return parsed !== null && typeof parsed === "object"; };

  var lastGood = {};
  var blocked = {};

  function parseChecked(raw) {
    var parsed = JSON.parse(stripBom(raw));
    if (!acceptsRoot(parsed)) throw new Error("Raiz do JSON inválida.");
    return parsed;
  }

  // Mais novo primeiro
  function listBackups(filePath) {
    var dir = getBackupDir(filePath);
    if (!dir) return [];
    var prefix = path.basename(filePath) + ".bak-";
    var names;
    try { names = fs.readdirSync(dir); } catch (_e) { return []; }
    return names
      .filter(function (n) { return n.indexOf(prefix) === 0; })
      .map(function (n) { return { path: path.join(dir, n), ts: backupStamp(n, prefix), name: n }; })
      .sort(function (a, b) { return b.ts - a.ts || (a.name < b.name ? 1 : -1); });
  }

  function pruneBackups(filePath) {
    var list = listBackups(filePath);
    var days = {};
    var dayCount = 0;
    for (var i = 0; i < list.length; i++) {
      var key = dayKey(list[i].ts);
      var newestOfDay = !days[key];
      if (newestOfDay) { days[key] = true; dayCount++; }
      if (i < MAX_RECENT_BACKUPS) continue;
      if (newestOfDay && dayCount <= MAX_DAILY_BACKUPS) continue;
      try { fs.unlinkSync(list[i].path); } catch (_ue) {}
    }
  }

  function rotateFileBackup(filePath) {
    var dir = getBackupDir(filePath);
    if (!dir) return;
    try {
      var current = fs.readFileSync(filePath, "utf8");
      parseChecked(current); // nunca empurra um arquivo corrompido para cima dos backups bons
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      var stamp = Date.now() + "-" + Math.floor(Math.random() * 10000);
      fs.writeFileSync(path.join(dir, path.basename(filePath) + ".bak-" + stamp), current, "utf8");
      pruneBackups(filePath);
    } catch (_be) {
      // O backup nunca impede a gravação
    }
  }

  function readNewestValidBackup(filePath) {
    var list = listBackups(filePath);
    for (var i = 0; i < list.length; i++) {
      try {
        return { value: parseChecked(fs.readFileSync(list[i].path, "utf8")), path: list[i].path };
      } catch (_e) {}
    }
    return null;
  }

  function replaceFile(filePath, serialized) {
    var tmpPath = filePath + ".tmp-" + process.pid + "-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
    try {
      fs.writeFileSync(tmpPath, serialized, "utf8");
      withRetry(function () { fs.renameSync(tmpPath, filePath); });
    } catch (err) {
      try { fs.unlinkSync(tmpPath); } catch (_ue) {}
      if (err && (err.code === "EBUSY" || err.code === "EPERM" || err.code === "EACCES")) {
        throw busyError(filePath, err);
      }
      throw err;
    }
    lastGood[filePath] = serialized;
  }

  function read(filePath, fallbackFactory) {
    var raw;
    try {
      raw = withRetry(function () { return fs.readFileSync(filePath, "utf8"); });
    } catch (err) {
      if (isMissingError(err)) {
        delete blocked[filePath];
        delete lastGood[filePath];
        return fallbackFactory();
      }
      blocked[filePath] = err;
      if (lastGood[filePath]) return parseChecked(lastGood[filePath]);
      return fallbackFactory();
    }
    delete blocked[filePath];

    try {
      var parsed = parseChecked(raw);
      lastGood[filePath] = raw;
      return parsed;
    } catch (_parseErr) {
      try { fs.copyFileSync(filePath, filePath + ".corrupt-" + Date.now() + ".bak"); } catch (_ce) {}
      var backup = readNewestValidBackup(filePath);
      var recovered = backup ? backup.value : fallbackFactory();
      try {
        replaceFile(filePath, JSON.stringify(recovered, null, 2));
      } catch (writeErr) {
        blocked[filePath] = writeErr;
      }
      return recovered;
    }
  }

  function write(filePath, data, writeOpts) {
    var o = writeOpts || {};
    if (blocked[filePath] && !o.ignoreBlocked) {
      throw busyError(filePath, blocked[filePath]);
    }
    var serialized = JSON.stringify(data, null, 2);
    if (o.skipIfSame) {
      // Compara com o disco (não com a memória): painel, serviço .bg e HUB gravam os mesmos arquivos
      try {
        if (fs.readFileSync(filePath, "utf8") === serialized) {
          lastGood[filePath] = serialized;
          return { written: false, path: filePath };
        }
      } catch (_se) {}
    }
    rotateFileBackup(filePath);
    replaceFile(filePath, serialized);
    delete blocked[filePath];
    return { written: true, path: filePath };
  }

  function isBlocked(filePath) {
    return Boolean(blocked[filePath]);
  }

  return {
    read: read,
    write: write,
    isBlocked: isBlocked,
    listBackups: listBackups
  };
}

module.exports = {
  createSafeJsonIo: createSafeJsonIo,
  BUSY_CODE: BUSY_CODE
};
