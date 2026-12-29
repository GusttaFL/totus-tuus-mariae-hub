"use strict";

var fs = require("fs");
var path = require("path");
var cp = require("child_process");
var crypto = require("crypto");

var ROOT = path.resolve(__dirname, "..");
var pluginName = process.argv[2] || "augustinus";

if (!/^[a-z0-9._-]+$/i.test(pluginName) || pluginName.indexOf("..") !== -1) {
  console.error("Nome de plugin inválido.");
  process.exit(1);
}

// 1. Sync shared packages into plugin so package is 100% self-contained
var syncRes = cp.spawnSync(process.execPath, [path.join(ROOT, "scripts", "sync-plugin-assets.js"), pluginName], {
  stdio: "inherit"
});
if (syncRes.status !== 0) {
  process.exit(syncRes.status || 1);
}

var pluginDir = path.join(ROOT, "plugins", pluginName);
var manifestPath = path.join(pluginDir, "hub.manifest.json");
var manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
// Os testes empacotam em pasta temporária (TTM_DIST_DIR) para não trocar o ZIP oficial de dist/
var distDir = process.env.TTM_DIST_DIR ? path.resolve(process.env.TTM_DIST_DIR) : path.join(ROOT, "dist");
fs.mkdirSync(distDir, { recursive: true });

var zipFileName = manifest.id + "-" + manifest.version + ".zip";
var zipPath = path.join(distDir, zipFileName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

// Use .NET ZipFile (avoids PowerShell Write-Progress issues in headless consoles)
var psCmd = "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:TTM_PKG_DIR, $env:TTM_ZIP_PATH, [System.IO.Compression.CompressionLevel]::Optimal, $false)";
var zipRes = cp.spawnSync("powershell", ["-NoProfile", "-Command", psCmd], {
  env: Object.assign({}, process.env, { TTM_PKG_DIR: pluginDir, TTM_ZIP_PATH: zipPath }),
  stdio: "inherit"
});
if (zipRes.status !== 0 || !fs.existsSync(zipPath)) {
  console.error("Falha ao criar pacote ZIP.");
  process.exit(1);
}

var zipBuf = fs.readFileSync(zipPath);
var sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");

var catalogEntry = {
  id: manifest.id,
  name: manifest.name,
  version: manifest.version,
  kind: manifest.kind,
  minPremiere: manifest.minPremiere,
  description: manifest.description,
  fileName: zipFileName,
  sizeBytes: zipBuf.length,
  sha256: sha256
};

var entryPath = path.join(distDir, "catalog-entry-" + pluginName + ".json");
fs.writeFileSync(entryPath, JSON.stringify(catalogEntry, null, 2), "utf8");

console.log("[package] Criado: " + zipPath);
console.log("[package] SHA-256: " + sha256);
console.log("[package] Entrada de catálogo: " + entryPath);
