"use strict";

var http = require("http");
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

var DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MB UTF-8
var SENSITIVE_ENV_RE = /(TOKEN|SECRET|PASSWORD|API_?KEY|PRIVATE_?KEY|PASSWD|AUTH_HEADER|TTM_)/i;
var PROTOCOL_RE = /^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/; // matches http:, https:, file:, pipe:, concat:, etc. (length >= 2 before ':')

function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

function timingSafeCompare(expected, provided) {
  if (typeof expected !== "string" || typeof provided !== "string") return false;
  if (!expected.length || !provided.length) return false;
  var a = Buffer.from(expected, "utf8");
  var b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) {
    // Still run a dummy compare of equal length to avoid trivial length leaks
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function sanitizeChildEnv(baseEnv) {
  var src = baseEnv || process.env;
  var clean = {};
  var keys = Object.keys(src);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (SENSITIVE_ENV_RE.test(k)) continue;
    clean[k] = src[k];
  }
  return clean;
}

function isHostAllowed(hostHeader, port) {
  if (typeof hostHeader !== "string") return false;
  var h = hostHeader.trim().toLowerCase();
  return h === "127.0.0.1:" + port || h === "localhost:" + port;
}

function hasPathTraversal(rawPath) {
  var normalized = rawPath.replace(/\\/g, "/");
  var parts = normalized.split("/");
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === "..") return true;
  }
  return false;
}

function validateCommonPath(inputPath, options) {
  var opts = options || {};
  if (typeof inputPath !== "string") {
    return { ok: false, error: "Caminho deve ser texto." };
  }
  var trimmed = inputPath.trim();
  if (!trimmed) {
    return { ok: false, error: "Caminho vazio." };
  }
  if (trimmed.indexOf("\0") !== -1) {
    return { ok: false, error: "Caminho contém byte NUL inválido." };
  }
  if (trimmed.charAt(0) === "-") {
    return { ok: false, error: "Caminho não pode começar com '-'." };
  }
  if (PROTOCOL_RE.test(trimmed)) {
    return { ok: false, error: "URLs e pseudo-protocolos não são permitidos." };
  }
  if (/^[\\/]{2}/.test(trimmed)) {
    if (!opts.allowUnc) {
      return { ok: false, error: "Caminhos de rede UNC são bloqueados por padrão." };
    }
  }
  if (hasPathTraversal(trimmed)) {
    return { ok: false, error: "Path traversal ('..') não é permitido." };
  }
  var resolved = path.resolve(trimmed);
  if (!opts.allowUnc && /^[\\/]{2}/.test(resolved)) {
    return { ok: false, error: "Caminhos de rede UNC são bloqueados por padrão." };
  }
  if (!path.isAbsolute(resolved)) {
    return { ok: false, error: "Caminho deve ser absoluto." };
  }
  if (opts.allowedRoot) {
    var rootResolved = path.resolve(opts.allowedRoot);
    var rel = path.relative(rootResolved, resolved);
    if (rel.indexOf("..") === 0 || path.isAbsolute(rel)) {
      return { ok: false, error: "Caminho fora da pasta permitida." };
    }
  }
  return { ok: true, path: resolved };
}

/**
 * Validates an EXISTING regular local file for reading (e.g. .prfpset import, .prproj template).
 */
function validateLocalFilePath(inputPath, options) {
  var base = validateCommonPath(inputPath, options);
  if (!base.ok) return base;
  var opts = options || {};
  if (opts.allowedExtensions && opts.allowedExtensions.length) {
    var ext = path.extname(base.path).toLowerCase();
    if (opts.allowedExtensions.indexOf(ext) === -1) {
      return { ok: false, error: "Extensão de arquivo não permitida: " + ext };
    }
  }
  if (!fs.existsSync(base.path)) {
    return { ok: false, error: "Arquivo não encontrado." };
  }
  var stat;
  try {
    stat = fs.statSync(base.path);
  } catch (_e) {
    return { ok: false, error: "Não foi possível ler metadados do arquivo." };
  }
  if (!stat.isFile()) {
    return { ok: false, error: "O caminho informado não é um arquivo regular." };
  }
  return { ok: true, path: base.path, size: stat.size };
}

/**
 * Validates a destination path for WRITING a new file (e.g. Snapshot PNG/JPEG).
 * Allows non-existent target files, while still blocking URLs, UNC, flags, NUL, and '..'.
 */
function validateOutputPath(inputPath, options) {
  var base = validateCommonPath(inputPath, options);
  if (!base.ok) return base;
  var opts = options || {};
  if (opts.allowedExtensions && opts.allowedExtensions.length) {
    var ext = path.extname(base.path).toLowerCase();
    if (opts.allowedExtensions.indexOf(ext) === -1) {
      return { ok: false, error: "Extensão de saída não permitida: " + ext };
    }
  }
  return { ok: true, path: base.path };
}

function sendJson(res, statusCode, payload, closeConnection) {
  if (res.headersSent) return;
  var body = JSON.stringify(payload);
  var headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (closeConnection) {
    headers["Connection"] = "close";
  }
  res.writeHead(statusCode, headers);
  res.end(body);
}

function rejectEarly(req, res, statusCode, message) {
  // Always drain body on early rejection (401/403) so Windows clients read the HTTP response cleanly
  req.resume();
  sendJson(res, statusCode, { ok: false, error: message }, true);
}

function readJsonBody(req, maxBodyBytes) {
  return new Promise(function (resolve, reject) {
    var totalBytes = 0;
    var chunks = [];
    var tooLarge = false;
    var settled = false;

    req.on("data", function (chunk) {
      var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      totalBytes += buf.length;
      if (totalBytes > maxBodyBytes) {
        tooLarge = true;
        chunks = []; // release memory immediately, keep draining stream to avoid ECONNRESET
        return;
      }
      if (!tooLarge) {
        chunks.push(buf);
      }
    });

    req.on("error", function (err) {
      if (settled) return;
      settled = true;
      reject({ statusCode: 400, message: "Erro ao ler requisição: " + err.message });
    });

    req.on("end", function () {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        return reject({ statusCode: 413, message: "Payload excede o limite de " + maxBodyBytes + " bytes UTF-8.", close: true });
      }
      var raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        return resolve({});
      }
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (_e) {
        return reject({ statusCode: 400, message: "JSON inválido." });
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return reject({ statusCode: 400, message: "O corpo JSON deve ser um objeto {}." });
      }
      resolve(parsed);
    });
  });
}

function createHardenedServer(options) {
  var opts = options || {};
  var token = opts.token || generateToken();
  var maxBodyBytes = typeof opts.maxBodyBytes === "number" ? opts.maxBodyBytes : DEFAULT_MAX_BODY_BYTES;
  var routes = opts.routes || {};
  var logger = opts.logger || null;
  var boundPort = 0;

  var server = http.createServer(function (req, res) {
    try {
      // 1. Strict Host header validation (DNS rebinding protection)
      if (!isHostAllowed(req.headers.host, boundPort)) {
        return rejectEarly(req, res, 403, "Forbidden: invalid Host header");
      }

      // 2. Reject CORS preflight, ANY Origin (including Origin: null), and cross-site Sec-Fetch-Site
      if (req.method === "OPTIONS") {
        return rejectEarly(req, res, 403, "Forbidden: OPTIONS/CORS disabled");
      }
      if (typeof req.headers.origin !== "undefined") {
        return rejectEarly(req, res, 403, "Forbidden: browser Origin rejected");
      }
      var secFetch = req.headers["sec-fetch-site"];
      if (typeof secFetch === "string" && secFetch.toLowerCase() !== "none") {
        return rejectEarly(req, res, 403, "Forbidden: cross-site request rejected");
      }

      // 3. Reject tokens passed in query string (WHATWG URL API — zero deprecation warnings)
      var reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      var q = {};
      reqUrl.searchParams.forEach(function (val, key) {
        q[key] = val;
      });
      if (reqUrl.searchParams.has("token") || reqUrl.searchParams.has("auth") || reqUrl.searchParams.has("api_key") || reqUrl.searchParams.has("key")) {
        return rejectEarly(req, res, 401, "Unauthorized: token in query string is forbidden");
      }

      // 4. Mandatory timing-safe auth on ALL routes (GET & POST)
      var providedToken = req.headers["x-ttm-token"];
      if (!timingSafeCompare(token, providedToken)) {
        return rejectEarly(req, res, 401, "Unauthorized: missing or invalid token");
      }

      var pathname = reqUrl.pathname || "/";
      var key = req.method + " " + pathname;
      var handler = routes[key];
      if (!handler) {
        req.resume();
        return sendJson(res, 404, { ok: false, error: "Route not found" }, false);
      }

      if (req.method === "GET") {
        Promise.resolve()
          .then(function () {
            return handler({ req: req, res: res, query: q, body: {} });
          })
          .then(function (result) {
            if (!res.headersSent) {
              sendJson(res, 200, result === undefined ? { ok: true } : result, false);
            }
          })
          .catch(function (err) {
            var code = err && err.statusCode ? err.statusCode : 500;
            if (logger) logger.error("GET route error " + pathname, err && err.message);
            if (!res.headersSent) {
              sendJson(res, code, { ok: false, error: (err && err.message) || "Internal error" }, code >= 500);
            }
          });
        return;
      }

      if (req.method === "POST") {
        readJsonBody(req, maxBodyBytes)
          .then(function (body) {
            return handler({ req: req, res: res, query: q, body: body });
          })
          .then(function (result) {
            if (!res.headersSent) {
              sendJson(res, 200, result === undefined ? { ok: true } : result, false);
            }
          })
          .catch(function (err) {
            var code = err && err.statusCode ? err.statusCode : 500;
            var shouldClose = Boolean(err && err.close) || code === 413 || code >= 500;
            if (logger && code >= 500) logger.error("POST route error " + pathname, err && err.message);
            if (!res.headersSent) {
              sendJson(res, code, { ok: false, error: (err && err.message) || "Internal error" }, shouldClose);
            }
          });
        return;
      }

      rejectEarly(req, res, 405, "Method not allowed");
    } catch (unexpected) {
      if (logger) logger.error("Unhandled HTTP error", unexpected && unexpected.message);
      try {
        sendJson(res, 500, { ok: false, error: "Internal server error" }, true);
      } catch (_e) {
        // swallow
      }
    }
  });

  function start(requestedPort) {
    var portToUse = typeof requestedPort === "number" ? requestedPort : 0;
    return new Promise(function (resolve, reject) {
      server.once("error", reject);
      server.listen(portToUse, "127.0.0.1", function () {
        server.removeListener("error", reject);
        var addr = server.address();
        boundPort = addr.port;
        resolve({ host: "127.0.0.1", port: boundPort, token: token });
      });
    });
  }

  function stop() {
    return new Promise(function (resolve) {
      server.close(function () { resolve(); });
    });
  }

  return {
    server: server,
    token: token,
    start: start,
    stop: stop,
    getPort: function () { return boundPort; }
  };
}

module.exports = {
  generateToken: generateToken,
  timingSafeCompare: timingSafeCompare,
  sanitizeChildEnv: sanitizeChildEnv,
  validateCommonPath: validateCommonPath,
  validateLocalFilePath: validateLocalFilePath,
  validateOutputPath: validateOutputPath,
  createHardenedServer: createHardenedServer
};
