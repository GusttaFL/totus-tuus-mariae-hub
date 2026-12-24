"use strict";

var fs = require("fs");
var path = require("path");

var SECRET_PATTERNS = [
  /(ghp_[A-Za-z0-9_]{12,})/g,
  /(sk-[A-Za-z0-9_-]{12,})/g,
  /(AIza[0-9A-Za-z_-]{12,})/g,
  /(AKIA[0-9A-Z]{12,})/g,
  /(hf_[A-Za-z0-9]{12,})/g,
  /(x-ttm-token\s*[:=]\s*)[^\s"']+/gi,
  /([0-9a-f]{48,})/gi
];

function scrubSecrets(text) {
  var out = String(text === undefined || text === null ? "" : text);
  for (var i = 0; i < SECRET_PATTERNS.length; i++) {
    out = out.replace(SECRET_PATTERNS[i], function (match, g1) {
      if (i === 5 && g1) return g1 + "[REDACTED]";
      return "[REDACTED]";
    });
  }
  return out;
}

function createLogger(options) {
  var opts = options || {};
  var maxEntries = typeof opts.maxEntries === "number" ? opts.maxEntries : 200;
  var logFile = opts.logFile || null;
  var entries = [];

  if (logFile) {
    try {
      var dir = path.dirname(logFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch (_e) {
      logFile = null;
    }
  }

  function record(level, message, meta) {
    var safeMsg = scrubSecrets(message);
    var entry = {
      ts: new Date().toISOString(),
      level: level,
      message: safeMsg
    };
    if (meta !== undefined && meta !== null) {
      try {
        entry.meta = scrubSecrets(typeof meta === "string" ? meta : JSON.stringify(meta));
      } catch (_e) {
        entry.meta = "[unserializable]";
      }
    }
    entries.push(entry);
    if (entries.length > maxEntries) {
      entries.splice(0, entries.length - maxEntries);
    }
    if (logFile) {
      try {
        var line = entry.ts + " [" + entry.level.toUpperCase() + "] " + entry.message + (entry.meta ? " " + entry.meta : "") + "\n";
        fs.appendFileSync(logFile, line, "utf8");
      } catch (_e2) {
        // Logging must never crash the bridge
      }
    }
    return entry;
  }

  return {
    info: function (msg, meta) { return record("info", msg, meta); },
    warn: function (msg, meta) { return record("warn", msg, meta); },
    error: function (msg, meta) { return record("error", msg, meta); },
    getEntries: function (limit) {
      if (typeof limit === "number" && limit > 0) {
        return entries.slice(Math.max(0, entries.length - limit));
      }
      return entries.slice();
    },
    clear: function () { entries = []; },
    scrubSecrets: scrubSecrets
  };
}

module.exports = {
  createLogger: createLogger,
  scrubSecrets: scrubSecrets
};
