"use strict";

var http = require("http");
var https = require("https");
var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var themeEngine = require(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"));
var hubManager = require(path.join(__dirname, "hub-manager.js"));

var MAX_BODY_BYTES = 128 * 1024;
var MAX_CATALOG_BYTES = 256 * 1024;
var MAX_DOWNLOAD_BYTES = 80 * 1024 * 1024;
var OFFICIAL_REMOTE_CATALOG_URL = "https://raw.githubusercontent.com/GusttaFL/totus-tuus-mariae-hub/main/hub/catalog.json";
var OFFICIAL_RELEASE_PREFIX = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/";
var SAFE_PLUGIN_ID_RE = /^com\.totustuusmariae\.[a-z0-9._-]{1,48}$/;
var SEMVER_RE = /^\d+\.\d+\.\d+$/;
var ALLOWED_DOWNLOAD_HOSTS = {
  "github.com": true,
  "raw.githubusercontent.com": true,
  "objects.githubusercontent.com": true,
  "release-assets.githubusercontent.com": true
};
var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf"
};

function sendJson(res, status, payload, closeConn) {
  if (res.headersSent) return;
  var body = JSON.stringify(payload);
  var headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (closeConn) headers["Connection"] = "close";
  res.writeHead(status, headers);
  res.end(body);
}

function rejectEarly(req, res, status, message) {
  req.resume();
  sendJson(res, status, { ok: false, error: message }, true);
}

function readJsonBody(req, maxBytes) {
  return new Promise(function (resolve, reject) {
    var total = 0;
    var chunks = [];
    var tooLarge = false;
    var settled = false;

    req.on("data", function (chunk) {
      var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      total += buf.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks = [];
        return;
      }
      if (!tooLarge) chunks.push(buf);
    });
    req.on("error", function (err) {
      if (settled) return;
      settled = true;
      reject({ statusCode: 400, message: err.message });
    });
    req.on("end", function () {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        return reject({ statusCode: 413, message: "Payload excede o limite de " + maxBytes + " bytes UTF-8.", close: true });
      }
      var raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) return resolve({});
      try {
        var parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject({ statusCode: 400, message: "O corpo JSON deve ser um objeto {}." });
        }
        resolve(parsed);
      } catch (_e) {
        reject({ statusCode: 400, message: "JSON inválido." });
      }
    });
  });
}

function downloadHttpsAllowlisted(rawUrl, redirectsLeft) {
  var rem = typeof redirectsLeft === "number" ? redirectsLeft : 4;
  return new Promise(function (resolve, reject) {
    var u;
    try {
      u = new URL(rawUrl);
    } catch (_e) {
      return reject(new Error("URL de download inválida."));
    }
    if (u.protocol !== "https:") {
      return reject(new Error("Somente downloads HTTPS são permitidos."));
    }
    if (!ALLOWED_DOWNLOAD_HOSTS[u.hostname.toLowerCase()]) {
      return reject(new Error("Host de download não autorizado: " + u.hostname));
    }

    var req = https.get(u, { headers: { "User-Agent": "TotusTuusMariaeHUB/1.0" }, timeout: 25000 }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (rem <= 0) return reject(new Error("Limite de redirecionamentos excedido."));
        var nextUrl = new URL(res.headers.location, u).toString();
        return downloadHttpsAllowlisted(nextUrl, rem - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("Falha no download (HTTP " + res.statusCode + ")."));
      }
      var total = 0;
      var chunks = [];
      res.on("data", function (chunk) {
        total += chunk.length;
        if (total > MAX_DOWNLOAD_BYTES) {
          req.destroy(new Error("Download excede o limite de " + MAX_DOWNLOAD_BYTES + " bytes."));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", function () {
        resolve(Buffer.concat(chunks));
      });
      res.on("error", reject);
    });
    req.on("timeout", function () {
      req.destroy(new Error("Tempo limite excedido ao baixar o pacote."));
    });
    req.on("error", reject);
  });
}

function stopRunningOverlayIfWindows() {
  if (process.platform !== "win32") return;
  try {
    cp.spawnSync(hubManager.system32("taskkill.exe"), ["/IM", "AugustinusOverlay.exe", "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 5000
    });
  } catch (_e) {}
}

function enablePlayerDebugModeWindows() {
  if (process.platform !== "win32") return { applied: false, note: "Disponível apenas no Windows." };
  var okCount = 0;
  for (var v = 9; v <= 15; v++) {
    var key = "HKCU\\Software\\Adobe\\CSXS." + v;
    var r = cp.spawnSync(hubManager.system32("reg.exe"), ["add", key, "/v", "PlayerDebugMode", "/t", "REG_SZ", "/d", "1", "/f"], {
      windowsHide: true,
      encoding: "utf8",
      timeout: 4000
    });
    if (r.status === 0) okCount++;
  }
  return { applied: okCount > 0, versionsUpdated: okCount };
}

function listAvailableThemes(builtInDir, userDir) {
  function scan(dir, source) {
    var out = [];
    if (!dir || !fs.existsSync(dir)) return out;
    var entries;
    try { entries = fs.readdirSync(dir); } catch (_e) { return out; }
    for (var i = 0; i < entries.length; i++) {
      var id = themeEngine.sanitizeThemeId(entries[i]);
      if (!id) continue;
      var jsonPath = path.join(dir, id, "theme.json");
      if (!fs.existsSync(jsonPath)) continue;
      try {
        var parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        var hasCss = fs.existsSync(path.join(dir, id, "theme.css"));
        out.push({
          id: id,
          name: parsed.name || id,
          description: parsed.description || "",
          source: source,
          hasCss: hasCss,
          tokens: themeEngine.mergeThemeTokens(parsed, null)
        });
      } catch (_err) {}
    }
    return out;
  }
  return scan(builtInDir, "builtin").concat(scan(userDir, "user"));
}

function validateCatalogObject(parsed, opts) {
  var o = opts || {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.plugins)) {
    throw new Error("Catálogo remoto inválido: lista 'plugins' ausente.");
  }
  if (parsed.plugins.length > 50) {
    throw new Error("Catálogo remoto excede o limite de 50 plugins.");
  }
  var allowedPrefix = o.allowCustomReleasePrefix ? "https://" : OFFICIAL_RELEASE_PREFIX;
  function cleanEntry(p, label) {
    if (!p || typeof p !== "object" || Array.isArray(p)) {
      throw new Error("Entrada de plugin inválida no catálogo (" + label + ").");
    }
    var id = String(p.id || "");
    var ver = String(p.version || "");
    var sha = String(p.sha256 || "");
    var dl = String(p.downloadUrl || "");
    if (!SAFE_PLUGIN_ID_RE.test(id)) throw new Error("ID de plugin inválido no catálogo: " + id);
    if (!SEMVER_RE.test(ver)) throw new Error("Versão inválida no catálogo para " + id + ": " + ver);
    if (!/^[0-9a-f]{64}$/i.test(sha)) throw new Error("SHA-256 inválido no catálogo para " + id);
    if (dl.indexOf(allowedPrefix) !== 0) {
      throw new Error("URL de download fora do repositório oficial para " + id);
    }
    return {
      id: id,
      name: String(p.name || id).slice(0, 64),
      version: ver,
      kind: String(p.kind || "cep-panel").slice(0, 32),
      minPremiere: String(p.minPremiere || "24.0").slice(0, 16),
      fileName: path.basename(String(p.fileName || (id + "-" + ver + ".zip"))),
      description: String(p.description || "").slice(0, 400),
      downloadUrl: dl,
      sizeBytes: typeof p.sizeBytes === "number" ? p.sizeBytes : 0,
      sha256: sha.toLowerCase(),
      changelog: Array.isArray(p.changelog) ? p.changelog.slice(0, 12).map(function (c) { return String(c).slice(0, 220); }) : []
    };
  }
  var clean = parsed.plugins.map(function (p, i) { return cleanEntry(p, "#" + (i + 1)); });
  if (clean.some(function (p) { return p.id === hubManager.MOTOR_ID; })) throw new Error("O Motor TTM não pode vir na lista de plugins.");
  // Fica fora de "plugins" para HUBs antigos ignorarem (eles copiariam o pacote para a pasta errada)
  var motor = parsed.motor ? cleanEntry(parsed.motor, "motor") : null;
  if (motor && motor.id !== hubManager.MOTOR_ID) throw new Error("ID inválido para o Motor TTM no catálogo.");
  return {
    hub: String(parsed.hub || "Totus Tuus Mariae"),
    schemaVersion: 1,
    updatedAt: String(parsed.updatedAt || new Date().toISOString()),
    motor: motor,
    plugins: clean
  };
}

function createHubServer(options) {
  var opts = options || {};
  var token = opts.token || core.generateToken();
  var catalogPath = opts.catalogPath || path.join(__dirname, "catalog.json");
  var remoteCatalogUrl = opts.remoteCatalogUrl !== undefined
    ? opts.remoteCatalogUrl
    : (opts.catalogPath ? null : OFFICIAL_REMOTE_CATALOG_URL);
  var extensionsDir = opts.extensionsDir || hubManager.getDefaultExtensionsDir();
  var distDir = opts.distDir || path.join(ROOT, "dist");
  var themeRootDir = opts.themeRootDir || path.join(ROOT, "packages", "theme-engine");
  var builtInThemesDir = path.join(themeRootDir, "themes");
  var uiHtmlPath = opts.uiHtmlPath || path.join(__dirname, "ui", "index.html");
  var storage = opts.storage || core.createStorage({ pluginId: "com.totustuusmariae.augustinus" });
  var downloadFn = opts.downloadFn || downloadHttpsAllowlisted;
  var remoteCatalogCache = { data: null, fetchedAtMs: 0, source: "local" };
  var boundPort = 0;

  function catalogStatus(catalog) {
    var list = hubManager.computeCatalogStatus(catalog, extensionsDir);
    var motor = hubManager.computeMotorStatus(catalog.motor, opts.appData);
    return motor ? list.concat(motor) : list;
  }

  function loadCatalog() {
    if (remoteCatalogCache.data) return remoteCatalogCache.data;
    var raw = fs.readFileSync(catalogPath, "utf8");
    var parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.plugins)) {
      throw new Error("Catálogo do HUB inválido.");
    }
    return parsed;
  }

  function refreshRemoteCatalog() {
    if (!remoteCatalogUrl) {
      return Promise.resolve({
        ok: true,
        source: remoteCatalogCache.source,
        plugins: catalogStatus(loadCatalog())
      });
    }
    return downloadFn(remoteCatalogUrl).then(function (buf) {
      if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_CATALOG_BYTES) {
        throw new Error("Tamanho inválido do catálogo remoto.");
      }
      var parsed = JSON.parse(buf.toString("utf8"));
      var validated = validateCatalogObject(parsed, { allowCustomReleasePrefix: Boolean(opts.allowCustomReleasePrefix) });
      remoteCatalogCache = {
        data: validated,
        fetchedAtMs: Date.now(),
        source: "remote_github"
      };
      return {
        ok: true,
        source: "remote_github",
        updatedAt: validated.updatedAt,
        plugins: catalogStatus(validated)
      };
    }).catch(function (err) {
      return {
        ok: true,
        source: remoteCatalogCache.data ? remoteCatalogCache.source : "local_fallback",
        warning: (err && err.message) || "Não foi possível consultar atualizações no GitHub.",
        plugins: catalogStatus(loadCatalog())
      };
    });
  }

  function resolvePluginEntry(pluginId) {
    var catalog = loadCatalog();
    if (pluginId === hubManager.MOTOR_ID) return catalog.motor && catalog.motor.id === pluginId ? catalog.motor : null;
    for (var i = 0; i < catalog.plugins.length; i++) {
      if (catalog.plugins[i].id === pluginId) return catalog.plugins[i];
    }
    return null;
  }

  function installOrRecover(pluginId, isRecover) {
    var entry = resolvePluginEntry(pluginId);
    if (!entry) {
      var err = new Error("Plugin não encontrado no catálogo oficial: " + String(pluginId || ""));
      err.statusCode = 404;
      return Promise.reject(err);
    }
    if (!entry.sha256 || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
      var hErr = new Error("SHA-256 inválido ou não preenchido no catálogo para " + entry.id);
      hErr.statusCode = 400;
      return Promise.reject(hErr);
    }

    var localZipName = entry.fileName || (entry.id + "-" + entry.version + ".zip");
    var safeLocal = core.validateCommonPath(path.join(distDir, path.basename(localZipName)));
    var zipPromise;
    var sourceUsed = "github_release";

    if (safeLocal.ok && fs.existsSync(safeLocal.path)) {
      var localBuf = fs.readFileSync(safeLocal.path);
      if (hubManager.sha256Hex(localBuf).toLowerCase() === entry.sha256.toLowerCase()) {
        zipPromise = Promise.resolve(localBuf);
        sourceUsed = "local_dist";
      }
    }
    if (!zipPromise) {
      zipPromise = downloadFn(entry.downloadUrl);
    }

    return zipPromise.then(function (zipBuf) {
      if (!opts.skipOverlayKill && entry.id === "com.totustuusmariae.augustinus") {
        stopRunningOverlayIfWindows();
      }
      var result = entry.id === hubManager.MOTOR_ID
        ? hubManager.installMotorFromBuffer(zipBuf, { expectedSha256: entry.sha256, installer: opts.adobeInstaller, appData: opts.appData })
        : hubManager.installFromZipBuffer(entry.id, zipBuf, {
          expectedSha256: entry.sha256,
          extensionsDir: extensionsDir
        });
      var debugRes = isRecover && !opts.skipRegistry ? enablePlayerDebugModeWindows() : null;
      return {
        ok: true,
        action: isRecover ? "recover" : "install",
        source: sourceUsed,
        pluginId: result.pluginId,
        version: entry.version,
        installPath: result.installPath,
        files: result.files,
        sha256: result.sha256,
        playerDebugMode: debugRes
      };
    });
  }

  function serveSafeStatic(res, rootDir, relPath) {
    var cleanRel = String(relPath || "").replace(/\\/g, "/");
    if (!cleanRel || cleanRel.indexOf("\0") !== -1 || cleanRel.indexOf("..") !== -1 || cleanRel.indexOf(":") !== -1 || cleanRel.charAt(0) === "/") {
      res.writeHead(400);
      res.end("Invalid path");
      return;
    }
    var resolvedRoot = path.resolve(rootDir);
    var resolvedTarget = path.resolve(resolvedRoot, cleanRel);
    var rel = path.relative(resolvedRoot, resolvedTarget);
    if (rel.indexOf("..") === 0 || path.isAbsolute(rel)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    var ext = path.extname(resolvedTarget).toLowerCase();
    var mime = MIME_TYPES[ext] || "application/octet-stream";
    var data = fs.readFileSync(resolvedTarget);
    res.writeHead(200, {
      "Content-Type": mime,
      "Content-Length": data.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(data);
  }

  var server = http.createServer(function (req, res) {
    try {
      var expectedHost = "127.0.0.1:" + boundPort;
      var host = String(req.headers.host || "").trim().toLowerCase();
      if (host !== expectedHost) {
        return rejectEarly(req, res, 403, "Forbidden: invalid Host header");
      }
      if (req.method === "OPTIONS") {
        return rejectEarly(req, res, 403, "Forbidden: OPTIONS/CORS disabled");
      }
      if (typeof req.headers.origin !== "undefined") {
        var origin = String(req.headers.origin || "").trim().toLowerCase();
        if (origin !== "http://" + expectedHost) {
          return rejectEarly(req, res, 403, "Forbidden: cross-origin rejected");
        }
      }
      var secFetch = req.headers["sec-fetch-site"];
      if (typeof secFetch === "string") {
        var sfs = secFetch.toLowerCase();
        if (sfs !== "none" && sfs !== "same-origin") {
          return rejectEarly(req, res, 403, "Forbidden: cross-site request rejected");
        }
      }

      var reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      var pathname = reqUrl.pathname || "/";

      // Reject any token passed via query string
      if (reqUrl.searchParams.has("token") || reqUrl.searchParams.has("auth") || reqUrl.searchParams.has("api_key")) {
        return rejectEarly(req, res, 401, "Unauthorized: token in query string is forbidden");
      }

      // Public local UI shell (injects ephemeral per-session token ONLY into meta tag, never URL)
      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        var html = fs.readFileSync(uiHtmlPath, "utf8");
        var metaTag = "<meta name=\"ttm-hub-token\" content=\"" + token + "\" />";
        html = html
          .replace("</head>", "  " + metaTag + "\n</head>")
          .replace(/href="\.\.\/\.\.\/packages\/theme-engine\//g, "href=\"/assets/theme-engine/")
          .replace(/src="\.\.\/\.\.\/packages\/theme-engine\//g, "src=\"/assets/theme-engine/");
        var buf = Buffer.from(html, "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": buf.length,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
        });
        res.end(buf);
        return;
      }

      if (req.method === "GET" && pathname.indexOf("/assets/theme-engine/") === 0) {
        return serveSafeStatic(res, themeRootDir, pathname.slice("/assets/theme-engine/".length));
      }

      // All /api/hub/* routes require timing-safe X-TTM-Hub-Token
      if (pathname.indexOf("/api/hub/") === 0) {
        var provided = req.headers["x-ttm-hub-token"];
        if (!core.timingSafeCompare(token, provided)) {
          return rejectEarly(req, res, 401, "Unauthorized: missing or invalid HUB token");
        }

        if (req.method === "GET" && pathname === "/api/hub/status") {
          var catalog = loadCatalog();
          var hubCfg = storage.getHubConfig();
          return sendJson(res, 200, {
            ok: true,
            hub: "Totus Tuus Mariae",
            catalogSource: remoteCatalogCache.source,
            plugins: catalogStatus(catalog),
            activeTheme: hubCfg.activeTheme || "christ-is-king",
            themeOverrides: hubCfg.themeOverrides || {},
            themes: listAvailableThemes(builtInThemesDir, storage.userThemesDir)
          }, false);
        }

        if (req.method === "POST") {
          readJsonBody(req, MAX_BODY_BYTES)
            .then(function (body) {
              if (pathname === "/api/hub/refresh-catalog") {
                return refreshRemoteCatalog();
              }
              if (pathname === "/api/hub/install") {
                return installOrRecover(body.pluginId, false);
              }
              if (pathname === "/api/hub/recover") {
                return installOrRecover(body.pluginId, true);
              }
              if (pathname === "/api/hub/theme") {
                var checked = core.validateHubConfig(body, storage.getHubConfig());
                if (!checked.ok) {
                  var thErr = new Error(checked.error);
                  thErr.statusCode = 400;
                  throw thErr;
                }
                storage.saveHubConfig(checked.value);
                return {
                  ok: true,
                  activeTheme: checked.value.activeTheme,
                  themeOverrides: checked.value.themeOverrides
                };
              }
              if (pathname === "/api/hub/shutdown") {
                setTimeout(function () { server.close(); }, 80);
                return { ok: true, shuttingDown: true };
              }
              var nf = new Error("Route not found");
              nf.statusCode = 404;
              throw nf;
            })
            .then(function (result) {
              sendJson(res, 200, result, false);
            })
            .catch(function (err) {
              var code = err && err.statusCode ? err.statusCode : 500;
              sendJson(res, code, { ok: false, error: (err && err.message) || "Erro interno" }, Boolean(err && err.close) || code === 413 || code >= 500);
            });
          return;
        }
      }

      rejectEarly(req, res, 404, "Not found");
    } catch (unexpected) {
      sendJson(res, 500, { ok: false, error: unexpected.message || "Internal server error" }, true);
    }
  });

  return {
    server: server,
    token: token,
    start: function (port) {
      return new Promise(function (resolve, reject) {
        server.once("error", reject);
        server.listen(typeof port === "number" ? port : 0, "127.0.0.1", function () {
          server.removeListener("error", reject);
          boundPort = server.address().port;
          resolve({ host: "127.0.0.1", port: boundPort, url: "http://127.0.0.1:" + boundPort + "/", token: token });
        });
      });
    },
    stop: function () {
      return new Promise(function (resolve) { server.close(function () { resolve(); }); });
    }
  };
}

if (require.main === module) {
  var shouldOpen = process.argv.indexOf("--open") !== -1;
  var hub = createHubServer();
  hub.start(0).then(function (info) {
    console.log("[HUB] Totus Tuus Mariae HUB ativo em " + info.url);
    console.log("[HUB] Pressione Ctrl+C ou clique em 'Encerrar HUB' para fechar.");
    if (shouldOpen && process.platform === "win32") {
      cp.spawn(hubManager.system32("cmd.exe"), ["/c", "start", "", info.url], { windowsHide: true, stdio: "ignore", detached: true }).unref();
    }
  }).catch(function (err) {
    console.error("[HUB] Erro ao iniciar servidor local:", err.message);
    process.exit(1);
  });
}

module.exports = {
  createHubServer: createHubServer,
  validateCatalogObject: validateCatalogObject,
  ALLOWED_DOWNLOAD_HOSTS: ALLOWED_DOWNLOAD_HOSTS,
  OFFICIAL_REMOTE_CATALOG_URL: OFFICIAL_REMOTE_CATALOG_URL
};
