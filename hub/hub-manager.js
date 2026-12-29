"use strict";

var fs = require("fs");
var path = require("path");
var zlib = require("zlib");
var crypto = require("crypto");
var os = require("os");
var cp = require("child_process");

var DEFAULT_MAX_ZIP_BYTES = 80 * 1024 * 1024; // 80 MB compressed
var DEFAULT_MAX_ENTRY_BYTES = 25 * 1024 * 1024; // 25 MB uncompressed per entry
var DEFAULT_MAX_TOTAL_BYTES = 160 * 1024 * 1024; // 160 MB uncompressed total
var MOTOR_ID = "com.totustuusmariae.motor";
var MOTOR_NAME = "Motor TTM";
var SAFE_PLUGIN_ID_RE = /^com\.totustuusmariae\.[a-z0-9._-]{1,48}$/;

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function getDefaultExtensionsDir() {
  var appData = process.env.APPDATA;
  if (!appData) throw new Error("Variável APPDATA indisponível.");
  return path.join(appData, "Adobe", "CEP", "extensions");
}

function compareSemver(a, b) {
  var pa = String(a || "0.0.0").split(".").map(function (n) { return parseInt(n, 10) || 0; });
  var pb = String(b || "0.0.0").split(".").map(function (n) { return parseInt(n, 10) || 0; });
  for (var i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function sanitizeZipEntryPath(entryName, destRoot) {
  if (typeof entryName !== "string" || !entryName) return null;
  if (entryName.indexOf("\0") !== -1) return null;
  var normalized = entryName.replace(/\\/g, "/");
  if (normalized.charAt(0) === "/" || /^[a-zA-Z]:/.test(normalized)) return null;
  if (normalized.indexOf("//") === 0) return null;
  var parts = normalized.split("/");
  for (var i = 0; i < parts.length; i++) {
    // ":" abre fluxo escondido do NTFS; "CON", "NUL"... são dispositivos; o Windows ignora ponto e espaço no fim (".. " vira "..")
    if (/^\.\.[. ]*$/.test(parts[i]) || parts[i].indexOf(":") !== -1 || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(parts[i])) return null;
  }
  var resolved = path.resolve(destRoot, normalized);
  var rootResolved = path.resolve(destRoot);
  var rel = path.relative(rootResolved, resolved);
  if (rel.indexOf("..") === 0 || path.isAbsolute(rel)) return null;
  return {
    normalized: normalized,
    resolved: resolved,
    isDir: normalized.charAt(normalized.length - 1) === "/"
  };
}

/**
 * Minimal pure-Node ZIP extractor supporting Stored (0) and Deflate (8) entries
 * with strict SHA-256 verification, zip-slip blocking, and maxOutputLength limits.
 */
function parseAndValidateZipEntries(zipBuffer, destRoot, options) {
  var opts = options || {};
  var maxZipBytes = opts.maxZipBytes || DEFAULT_MAX_ZIP_BYTES;
  var maxEntryBytes = opts.maxEntryBytes || DEFAULT_MAX_ENTRY_BYTES;
  var maxTotalBytes = opts.maxTotalBytes || DEFAULT_MAX_TOTAL_BYTES;

  if (!Buffer.isBuffer(zipBuffer)) throw new Error("ZIP inválido: esperado Buffer.");
  if (zipBuffer.length > maxZipBytes) {
    throw new Error("Pacote ZIP excede o limite máximo comprimido (" + maxZipBytes + " bytes).");
  }
  if (zipBuffer.length < 22) {
    throw new Error("Pacote ZIP truncado ou inválido.");
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  var eocdOffset = -1;
  var minOffset = Math.max(0, zipBuffer.length - 65557);
  for (var i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("ZIP inválido: cabeçalho EOCD não encontrado.");

  var totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  if (totalEntries > 2000) {
    throw new Error("ZIP excede o limite de entradas permitidas (2000).");
  }
  var cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  var pos = cdOffset;
  var extracted = [];
  var totalUncompressed = 0;

  for (var e = 0; e < totalEntries; e++) {
    if (pos + 46 > zipBuffer.length || zipBuffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("ZIP inválido: entrada do diretório central corrompida.");
    }
    var method = zipBuffer.readUInt16LE(pos + 10);
    var compressedSize = zipBuffer.readUInt32LE(pos + 20);
    var uncompressedSize = zipBuffer.readUInt32LE(pos + 24);
    var nameLen = zipBuffer.readUInt16LE(pos + 28);
    var extraLen = zipBuffer.readUInt16LE(pos + 30);
    var commentLen = zipBuffer.readUInt16LE(pos + 32);
    var localHeaderOffset = zipBuffer.readUInt32LE(pos + 42);

    if (pos + 46 + nameLen + extraLen + commentLen > zipBuffer.length) {
      throw new Error("ZIP inválido: metadados de entrada truncados.");
    }
    var entryName = zipBuffer.slice(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    var safePath = sanitizeZipEntryPath(entryName, destRoot);
    if (!safePath) {
      throw new Error("Zip-slip bloqueado na entrada: " + entryName);
    }
    if (safePath.isDir) {
      extracted.push({ path: safePath.resolved, isDir: true, data: null });
      continue;
    }
    if (uncompressedSize > maxEntryBytes) {
      throw new Error("Entrada excede limite de descompressão: " + entryName);
    }

    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error("Cabeçalho local ZIP inválido para: " + entryName);
    }
    var lhNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    var lhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    var dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    if (dataStart + compressedSize > zipBuffer.length) {
      throw new Error("Dados comprimidos truncados para: " + entryName);
    }
    var compSlice = zipBuffer.slice(dataStart, dataStart + compressedSize);

    var data;
    if (method === 0) {
      if (compSlice.length > maxEntryBytes) {
        throw new Error("Entrada excede limite de tamanho: " + entryName);
      }
      data = Buffer.from(compSlice);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compSlice, { maxOutputLength: maxEntryBytes });
    } else {
      throw new Error("Método de compressão ZIP não suportado (" + method + "): " + entryName);
    }

    if (uncompressedSize > 0 && data.length !== uncompressedSize) {
      throw new Error("Tamanho descomprimido inconsistente para: " + entryName);
    }

    totalUncompressed += data.length;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error("Tamanho total descomprimido excede o limite de segurança (" + maxTotalBytes + " bytes).");
    }

    extracted.push({ path: safePath.resolved, isDir: false, data: data });
  }

  return extracted;
}

function listInstalledPlugins(extensionsDir) {
  var dir = extensionsDir || getDefaultExtensionsDir();
  if (!fs.existsSync(dir)) return [];
  var entries = fs.readdirSync(dir);
  var out = [];
  for (var i = 0; i < entries.length; i++) {
    var name = entries[i];
    if (!SAFE_PLUGIN_ID_RE.test(name)) continue;
    var manifestPath = path.join(dir, name, "hub.manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      var manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      out.push({
        id: manifest.id || name,
        name: manifest.name || name,
        version: manifest.version || "0.0.0",
        installPath: path.join(dir, name),
        manifest: manifest
      });
    } catch (_e) {
      // ignore broken manifest
    }
  }
  return out;
}

function computeCatalogStatus(catalog, extensionsDir) {
  var installed = listInstalledPlugins(extensionsDir);
  var map = {};
  for (var i = 0; i < installed.length; i++) {
    map[installed[i].id] = installed[i];
  }
  var list = (catalog && Array.isArray(catalog.plugins)) ? catalog.plugins : [];
  return list.map(function (entry) {
    var inst = map[entry.id];
    var status = "available";
    if (inst) {
      status = compareSemver(entry.version, inst.version) > 0 ? "update_available" : "installed";
    }
    return {
      id: entry.id,
      name: entry.name,
      version: entry.version,
      installedVersion: inst ? inst.version : null,
      status: status,
      description: entry.description || ""
    };
  });
}

function installFromZipBuffer(pluginId, zipBuffer, options) {
  var opts = options || {};
  if (!SAFE_PLUGIN_ID_RE.test(String(pluginId || ""))) {
    throw new Error("ID de plugin inválido para o HUB Totus Tuus Mariae: " + pluginId);
  }
  if (!opts.expectedSha256 || typeof opts.expectedSha256 !== "string") {
    throw new Error("SHA-256 esperado é obrigatório para instalar/atualizar pacotes.");
  }
  var actualHash = sha256Hex(zipBuffer).toLowerCase();
  if (actualHash !== opts.expectedSha256.trim().toLowerCase()) {
    throw new Error("Falha de integridade SHA-256 (esperado " + opts.expectedSha256 + ", obtido " + actualHash + ").");
  }

  var extDir = opts.extensionsDir || getDefaultExtensionsDir();
  var targetDir = path.join(extDir, pluginId);
  var stamp = Date.now() + "-" + Math.random().toString(16).slice(2, 8);
  var stagingDir = targetDir + ".staging-" + stamp;
  var backupDir = targetDir + ".backup-" + stamp;

  var entries = parseAndValidateZipEntries(zipBuffer, stagingDir, opts);

  fs.mkdirSync(extDir, { recursive: true });
  fs.mkdirSync(stagingDir, { recursive: true });
  try {
    for (var i = 0; i < entries.length; i++) {
      var ent = entries[i];
      if (ent.isDir) {
        fs.mkdirSync(ent.path, { recursive: true });
      } else {
        fs.mkdirSync(path.dirname(ent.path), { recursive: true });
        fs.writeFileSync(ent.path, ent.data);
      }
    }

    var hadExisting = fs.existsSync(targetDir);
    if (hadExisting) {
      fs.renameSync(targetDir, backupDir);
    }
    try {
      fs.renameSync(stagingDir, targetDir);
    } catch (swapErr) {
      if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
        try { fs.renameSync(backupDir, targetDir); } catch (_rbErr) {}
      }
      throw swapErr;
    }
    if (hadExisting && fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  } catch (err) {
    if (fs.existsSync(stagingDir)) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_clErr) {}
    }
    throw err;
  }

  return { ok: true, pluginId: pluginId, installPath: targetDir, files: entries.length, sha256: actualHash };
}

// ---- Motor TTM (UXP): instalado pelo instalador oficial da Adobe, não por cópia de pasta ----
function getInstalledMotorVersion(appData) {
  var base = appData || process.env.APPDATA;
  if (!base) return null;
  try {
    var raw = fs.readFileSync(path.join(base, "Adobe", "UXP", "PluginsInfo", "v1", "premierepro.json"), "utf8");
    var list = JSON.parse(raw).plugins || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].pluginId === MOTOR_ID) return String(list[i].versionString || "0.0.0");
    }
  } catch (_e) {}
  return null;
}

function computeMotorStatus(entry, appData) {
  if (!entry || entry.id !== MOTOR_ID) return null;
  var installed = getInstalledMotorVersion(appData);
  return {
    id: MOTOR_ID,
    name: entry.name || MOTOR_NAME,
    version: entry.version,
    installedVersion: installed,
    status: !installed ? "available" : (compareSemver(entry.version, installed) > 0 ? "update_available" : "installed"),
    description: entry.description || ""
  };
}

/** Caminho completo: pelo nome só, o Windows aceitaria um programa homônimo da pasta atual. */
function system32(name) {
  return path.join(process.env.SystemRoot || "C:\\Windows", "System32", name);
}

/** Única parte que fala com o Windows. Os testes trocam por uma falsa. */
function createAdobeInstaller() {
  var exe = path.join(process.env.CommonProgramFiles || "C:\\Program Files\\Common Files", "Adobe", "Adobe Desktop Common", "RemoteComponents", "UPI", "UnifiedPluginInstallerAgent", "UnifiedPluginInstallerAgent.exe");
  function run(args) { return cp.spawnSync(exe, args, { windowsHide: true, encoding: "utf8", timeout: 120000 }); }
  return {
    available: function () { return process.platform === "win32" && fs.existsSync(exe); },
    premiereRunning: function () {
      var r = cp.spawnSync(system32("tasklist.exe"), ["/FI", "IMAGENAME eq Adobe Premiere*", "/NH", "/FO", "CSV"], { windowsHide: true, encoding: "utf8", timeout: 10000 });
      if (r.status !== 0) return true; // na dúvida, não instala
      return /"Adobe Premiere[^"]*\.exe"/i.test(String(r.stdout || ""));
    },
    install: function (ccxPath) { return run(["/install", ccxPath]); },
    remove: function (name) { return run(["/remove", name]); }
  };
}

function installMotorFromBuffer(buffer, options) {
  var opts = options || {};
  var installer = opts.installer || createAdobeInstaller();
  if (!opts.expectedSha256 || typeof opts.expectedSha256 !== "string") {
    throw new Error("SHA-256 esperado é obrigatório para instalar o Motor TTM.");
  }
  var hash = sha256Hex(buffer).toLowerCase();
  if (hash !== opts.expectedSha256.trim().toLowerCase()) {
    throw new Error("Falha de integridade SHA-256 do Motor TTM. Nada foi instalado.");
  }
  if (!installer.available()) throw new Error("O instalador de plugins da Adobe não foi encontrado. Abra o aplicativo Creative Cloud uma vez e tente de novo.");
  if (installer.premiereRunning()) {
    var busy = new Error("Feche o Premiere Pro para instalar o Motor TTM. Nada foi mudado.");
    busy.statusCode = 409;
    throw busy;
  }
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-motor-inst-"));
  try {
    var entries = parseAndValidateZipEntries(buffer, dir, { maxTotalBytes: 5 * 1024 * 1024 });
    var manifest = null;
    entries.forEach(function (e) { if (!e.isDir && path.relative(dir, e.path) === "manifest.json") manifest = JSON.parse(e.data.toString("utf8")); });
    if (!manifest || manifest.id !== MOTOR_ID) throw new Error("O pacote não é o Motor TTM. Nada foi instalado.");
    // Mesmo com SHA-256 certo, o motor nunca pode pedir mais acesso do que a própria pasta
    if (JSON.stringify(manifest.requiredPermissions) !== '{"localFileSystem":"plugin"}') throw new Error("O pacote do Motor TTM pede permissões que não deveria. Nada foi instalado.");
    var ccx = path.join(dir, MOTOR_ID + ".ccx");
    fs.writeFileSync(ccx, buffer);
    // Reinstalar a mesma versão só funciona depois de remover
    if (getInstalledMotorVersion(opts.appData)) installer.remove(MOTOR_NAME);
    installer.install(ccx);
    var now = getInstalledMotorVersion(opts.appData);
    if (now !== manifest.version) throw new Error("O instalador da Adobe não confirmou o Motor TTM. Tente de novo.");
    return { ok: true, pluginId: MOTOR_ID, version: now, installPath: "", files: entries.length, sha256: hash };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = {
  system32: system32,
  MOTOR_ID: MOTOR_ID,
  MOTOR_NAME: MOTOR_NAME,
  getInstalledMotorVersion: getInstalledMotorVersion,
  computeMotorStatus: computeMotorStatus,
  createAdobeInstaller: createAdobeInstaller,
  installMotorFromBuffer: installMotorFromBuffer,
  sha256Hex: sha256Hex,
  compareSemver: compareSemver,
  sanitizeZipEntryPath: sanitizeZipEntryPath,
  parseAndValidateZipEntries: parseAndValidateZipEntries,
  listInstalledPlugins: listInstalledPlugins,
  computeCatalogStatus: computeCatalogStatus,
  installFromZipBuffer: installFromZipBuffer,
  getDefaultExtensionsDir: getDefaultExtensionsDir
};
