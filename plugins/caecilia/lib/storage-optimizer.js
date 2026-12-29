"use strict";

var fs = require("fs");
var path = require("path");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));

var HOUR_MS = 60 * 60 * 1000;
var DAY_MS = 24 * HOUR_MS;
var IMPORTED_WARN_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB advisory threshold (never auto-deleted)

function safeDirStat(dirPath) {
  var totalBytes = 0;
  var count = 0;
  if (!dirPath) return { bytes: 0, count: 0 };
  var chk = coreSec.validateCommonPath(dirPath);
  if (!chk.ok || !fs.existsSync(chk.path)) return { bytes: 0, count: 0 };
  try {
    var names = fs.readdirSync(chk.path);
    for (var i = 0; i < names.length; i++) {
      var fp = path.join(chk.path, names[i]);
      try {
        var st = fs.lstatSync(fp);
        if (st.isFile() && !st.isSymbolicLink()) {
          totalBytes += st.size;
          count++;
        }
      } catch (_e) {}
    }
  } catch (_d) {}
  return { bytes: totalBytes, count: count };
}

function safeFileSize(filePath) {
  if (!filePath) return 0;
  var chk = coreSec.validateLocalFilePath(filePath);
  if (!chk.ok) return 0;
  return chk.size || 0;
}

function rotateLogIfOversized(logPath, maxBytes, keepBytes) {
  var maxB = Number(maxBytes) > 0 ? Number(maxBytes) : 512 * 1024;
  var keepB = Number(keepBytes) > 0 ? Number(keepBytes) : 256 * 1024;
  var chk = coreSec.validateLocalFilePath(logPath);
  if (!chk.ok || chk.size <= maxB) {
    return { rotated: false, bytesFreed: 0 };
  }
  try {
    var fd = fs.openSync(chk.path, "r");
    var readLen = Math.min(keepB, chk.size);
    var offset = Math.max(0, chk.size - readLen);
    var buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, offset);
    fs.closeSync(fd);

    var tail = buf.toString("utf8");
    var firstNl = tail.indexOf("\n");
    if (offset > 0 && firstNl !== -1 && firstNl + 1 < tail.length) {
      tail = tail.slice(firstNl + 1);
    }
    var tmpPath = chk.path + ".tmp-" + process.pid + "-" + Date.now();
    fs.writeFileSync(tmpPath, tail, "utf8");
    fs.renameSync(tmpPath, chk.path);
    var newSize = Buffer.byteLength(tail, "utf8");
    return { rotated: true, bytesFreed: Math.max(0, chk.size - newSize) };
  } catch (_e) {
    return { rotated: false, bytesFreed: 0 };
  }
}

function pruneJsonTtlFile(filePath, maxEntries, now) {
  var chk = coreSec.validateLocalFilePath(filePath);
  if (!chk.ok) return 0;
  try {
    var raw = JSON.parse(fs.readFileSync(chk.path, "utf8"));
    if (!raw || typeof raw !== "object" || !raw.entries || typeof raw.entries !== "object") return 0;
    var entries = raw.entries;
    var keys = Object.keys(entries);
    var pruned = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!entries[k] || now > Number(entries[k].expiresAt || 0)) {
        delete entries[k];
        pruned++;
      }
    }
    keys = Object.keys(entries);
    if (keys.length > maxEntries) {
      keys.sort(function (a, b) {
        return Number((entries[a] && entries[a].expiresAt) || 0) - Number((entries[b] && entries[b].expiresAt) || 0);
      });
      var toDrop = keys.length - maxEntries;
      for (var d = 0; d < toDrop; d++) {
        delete entries[keys[d]];
        pruned++;
      }
    }
    if (pruned > 0) {
      var tmp = chk.path + ".tmp-" + process.pid + "-" + Date.now();
      fs.writeFileSync(tmp, JSON.stringify({ entries: entries }, null, 2), "utf8");
      fs.renameSync(tmp, chk.path);
    }
    return pruned;
  } catch (_e) {
    return 0;
  }
}

function runMediumTermCleanup(store, opts) {
  var o = opts || {};
  var now = Number(o.now) || Date.now();
  var partMaxAgeMs = Number(o.partMaxAgeMs) > 0 ? Number(o.partMaxAgeMs) : HOUR_MS;
  var mcpMaxAgeMs = Number(o.mcpMaxAgeMs) > 0 ? Number(o.mcpMaxAgeMs) : DAY_MS;

  var bytesFreed = 0;
  var filesRemoved = 0;
  var entriesPruned = 0;
  var rotatedLogs = 0;

  // 1. Orphaned .part files inside cache/.quarantine (> 1 hour)
  var cacheChk = coreSec.validateCommonPath(store && store.cacheDir);
  if (cacheChk.ok) {
    var qDir = path.join(cacheChk.path, ".quarantine");
    if (fs.existsSync(qDir)) {
      try {
        var qNames = fs.readdirSync(qDir);
        for (var i = 0; i < qNames.length; i++) {
          var qName = qNames[i];
          if (!/\.part$/i.test(qName) && !/\.tmp/i.test(qName)) continue;
          var qPath = path.join(qDir, qName);
          try {
            var qSt = fs.lstatSync(qPath);
            if (qSt.isFile() && !qSt.isSymbolicLink() && (now - qSt.mtimeMs) >= partMaxAgeMs) {
              bytesFreed += qSt.size;
              fs.unlinkSync(qPath);
              filesRemoved++;
            }
          } catch (_qe) {}
        }
      } catch (_qd) {}
    }
  }

  // 2. Temporary AI review frames & stale MCP request files (> 24 hours)
  var mcpChk = coreSec.validateCommonPath(store && store.mcpDir);
  if (mcpChk.ok && fs.existsSync(mcpChk.path)) {
    try {
      var mNames = fs.readdirSync(mcpChk.path);
      for (var m = 0; m < mNames.length; m++) {
        var mName = mNames[m];
        var isTempFrame = /^(caecilia-)?frame-.*\.(png|jpe?g)$/i.test(mName);
        var isReqFile = (mName === "caecilia-mcp-request.json" || mName === "caecilia-local-mcp-request.json");
        if (!isTempFrame && !isReqFile) continue;
        var mPath = path.join(mcpChk.path, mName);
        try {
          var mSt = fs.lstatSync(mPath);
          if (mSt.isFile() && !mSt.isSymbolicLink() && (now - mSt.mtimeMs) >= mcpMaxAgeMs) {
            bytesFreed += mSt.size;
            fs.unlinkSync(mPath);
            filesRemoved++;
          }
        } catch (_me) {}
      }
    } catch (_md) {}
  }

  // 3. Prune expired search-cache.json entries (cap 60)
  var dataChk = coreSec.validateCommonPath(store && store.dataDir);
  if (dataChk.ok) {
    entriesPruned += pruneJsonTtlFile(path.join(dataChk.path, "search-cache.json"), 60, now);
  }

  // 4. Rotate oversized logs (> 512 KB -> keep 256 KB tail)
  var logsChk = coreSec.validateCommonPath(store && store.logsDir);
  if (logsChk.ok) {
    ["caecilia.log", "caecilia-panel-error.log", "caecilia-boot-error.log"].forEach(function (lf) {
      var r = rotateLogIfOversized(path.join(logsChk.path, lf), o.logMaxBytes || (512 * 1024), o.logKeepBytes || (256 * 1024));
      if (r.rotated) {
        rotatedLogs++;
        bytesFreed += r.bytesFreed;
      }
    });
  }

  return {
    ok: true,
    tier: "medium",
    bytesFreed: bytesFreed,
    filesRemoved: filesRemoved,
    entriesPruned: entriesPruned,
    rotatedLogs: rotatedLogs,
    ranAt: new Date(now).toISOString()
  };
}

// HD externo desligado não é arquivo apagado: a análise de IA desses itens precisa continuar lá
function isLibraryRootOffline(item) {
  if (!coreSec.validateCommonPath(item.filePath).ok) return false;
  var root = item.folderRoot || path.parse(String(item.filePath)).root;
  return coreSec.validateCommonPath(root).ok && !fs.existsSync(root);
}

function runLongTermCleanup(store, opts) {
  var o = opts || {};
  var now = Number(o.now) || Date.now();
  var bakMaxAgeMs = Number(o.bakMaxAgeMs) > 0 ? Number(o.bakMaxAgeMs) : (14 * DAY_MS);

  var bytesFreed = 0;
  var filesRemoved = 0;
  var entriesPruned = 0;

  var dataChk = coreSec.validateCommonPath(store && store.dataDir);
  if (dataChk.ok && fs.existsSync(dataChk.path)) {
    // 1. Delete old *.corrupt-*.bak files (> 14 days)
    try {
      var dNames = fs.readdirSync(dataChk.path);
      for (var i = 0; i < dNames.length; i++) {
        var name = dNames[i];
        if (!/\.corrupt-.*\.bak$/i.test(name)) continue;
        var fp = path.join(dataChk.path, name);
        try {
          var st = fs.lstatSync(fp);
          if (st.isFile() && !st.isSymbolicLink() && (now - st.mtimeMs) >= bakMaxAgeMs) {
            bytesFreed += st.size;
            fs.unlinkSync(fp);
            filesRemoved++;
          }
        } catch (_e) {}
      }
    } catch (_d) {}

    // 2. Prune expired lexicon-cache.json entries (> 30 days, cap 500)
    entriesPruned += pruneJsonTtlFile(path.join(dataChk.path, "lexicon-cache.json"), 500, now);
  }

  // 3. Prune missing files from local-library.json index
  if (store && typeof store.getLocalLibrary === "function" && typeof store.saveLocalLibrary === "function") {
    var lib = store.getLocalLibrary();
    if (lib && Array.isArray(lib.items) && lib.items.length > 0) {
      var alive = [];
      for (var li = 0; li < lib.items.length; li++) {
        var it = lib.items[li];
        if (it && it.filePath && (coreSec.validateLocalFilePath(it.filePath).ok || isLibraryRootOffline(it))) {
          alive.push(it);
        } else {
          entriesPruned++;
        }
      }
      if (alive.length !== lib.items.length) {
        store.saveLocalLibrary({ folders: lib.folders || [], items: alive });
      }
    }
  }

  // 4. Trim watchdog-state.json events to max 150
  if (store && typeof store.getWatchdogState === "function" && typeof store.saveWatchdogState === "function") {
    var wd = store.getWatchdogState();
    if (wd && Array.isArray(wd.events) && wd.events.length > 150) {
      entriesPruned += (wd.events.length - 150);
      wd.events = wd.events.slice(0, 150);
      store.saveWatchdogState(wd);
    }
  }

  return {
    ok: true,
    tier: "long",
    bytesFreed: bytesFreed,
    filesRemoved: filesRemoved,
    entriesPruned: entriesPruned,
    rotatedLogs: 0,
    ranAt: new Date(now).toISOString()
  };
}

function runStorageOptimization(store, opts) {
  var o = opts || {};
  var tier = String(o.tier || "all");
  var total = {
    ok: true,
    tier: tier,
    bytesFreed: 0,
    filesRemoved: 0,
    entriesPruned: 0,
    rotatedLogs: 0,
    ranAt: new Date(Number(o.now) || Date.now()).toISOString()
  };

  if (tier === "medium" || tier === "all") {
    var m = runMediumTermCleanup(store, o);
    total.bytesFreed += m.bytesFreed;
    total.filesRemoved += m.filesRemoved;
    total.entriesPruned += m.entriesPruned;
    total.rotatedLogs += m.rotatedLogs;
  }
  if (tier === "long" || tier === "all") {
    var l = runLongTermCleanup(store, o);
    total.bytesFreed += l.bytesFreed;
    total.filesRemoved += l.filesRemoved;
    total.entriesPruned += l.entriesPruned;
  }

  if (store && typeof store.getStorageMeta === "function" && typeof store.saveStorageMeta === "function") {
    var meta = store.getStorageMeta();
    if (tier === "medium" || tier === "all") meta.lastMediumCleanupAt = total.ranAt;
    if (tier === "long" || tier === "all") meta.lastLongCleanupAt = total.ranAt;
    meta.lastBytesFreed = total.bytesFreed;
    store.saveStorageMeta(meta);
  }
  return total;
}

function getStorageReport(store) {
  var quarantine = { bytes: 0, count: 0 };
  var cacheChk = coreSec.validateCommonPath(store && store.cacheDir);
  if (cacheChk.ok) {
    quarantine = safeDirStat(path.join(cacheChk.path, ".quarantine"));
  }

  var mcpTemp = { bytes: 0, count: 0 };
  var mcpChk = coreSec.validateCommonPath(store && store.mcpDir);
  if (mcpChk.ok && fs.existsSync(mcpChk.path)) {
    try {
      var mNames = fs.readdirSync(mcpChk.path);
      for (var i = 0; i < mNames.length; i++) {
        var name = mNames[i];
        if (!/^(caecilia-)?frame-.*\.(png|jpe?g)$/i.test(name) && !/-request\.json$/i.test(name)) continue;
        var st = safeFileSize(path.join(mcpChk.path, name));
        if (st > 0) { mcpTemp.bytes += st; mcpTemp.count++; }
      }
    } catch (_e) {}
  }

  var cacheMetaBytes = 0;
  var bakBytes = 0;
  var bakCount = 0;
  var dataChk = coreSec.validateCommonPath(store && store.dataDir);
  if (dataChk.ok && fs.existsSync(dataChk.path)) {
    cacheMetaBytes += safeFileSize(path.join(dataChk.path, "search-cache.json"));
    cacheMetaBytes += safeFileSize(path.join(dataChk.path, "lexicon-cache.json"));
    try {
      var dNames = fs.readdirSync(dataChk.path);
      for (var b = 0; b < dNames.length; b++) {
        if (/\.corrupt-.*\.bak$/i.test(dNames[b])) {
          var bs = safeFileSize(path.join(dataChk.path, dNames[b]));
          if (bs > 0) { bakBytes += bs; bakCount++; }
        }
      }
    } catch (_be) {}
  }

  var logsBytes = 0;
  var logsChk = coreSec.validateCommonPath(store && store.logsDir);
  if (logsChk.ok) {
    logsBytes += safeFileSize(path.join(logsChk.path, "caecilia.log"));
    logsBytes += safeFileSize(path.join(logsChk.path, "caecilia-panel-error.log"));
    logsBytes += safeFileSize(path.join(logsChk.path, "caecilia-boot-error.log"));
  }

  var importedDir = (store && typeof store.getEffectiveDownloadDir === "function")
    ? store.getEffectiveDownloadDir()
    : (cacheChk.ok ? path.join(cacheChk.path, "verified") : "");
  var imported = safeDirStat(importedDir);

  return {
    quarantineBytes: quarantine.bytes,
    quarantineCount: quarantine.count,
    mcpTempBytes: mcpTemp.bytes,
    mcpTempCount: mcpTemp.count,
    cacheMetaBytes: cacheMetaBytes,
    bakBytes: bakBytes,
    bakCount: bakCount,
    logsBytes: logsBytes,
    importedBytes: imported.bytes,
    importedCount: imported.count,
    importedWarn: imported.bytes > IMPORTED_WARN_BYTES,
    totalTempBytes: quarantine.bytes + mcpTemp.bytes + bakBytes + logsBytes
  };
}

module.exports = {
  IMPORTED_WARN_BYTES: IMPORTED_WARN_BYTES,
  rotateLogIfOversized: rotateLogIfOversized,
  runMediumTermCleanup: runMediumTermCleanup,
  runLongTermCleanup: runLongTermCleanup,
  runStorageOptimization: runStorageOptimization,
  getStorageReport: getStorageReport
};
