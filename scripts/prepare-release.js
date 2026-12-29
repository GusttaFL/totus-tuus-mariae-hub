"use strict";

/*
 * Prepara a próxima versão SEM publicar nada: empacota os plugins em dist/ e grava o mesmo SHA-256/tamanho
 * em hub/catalog.json, hub/catalog.example.json e scripts/instalar-release.ps1.
 * Rode sempre que o código mudar depois do último pacote. Catálogo e ZIPs precisam subir juntos para o GitHub.
 */
var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var DIST = path.join(ROOT, "dist");
var PLUGINS = ["augustinus", "aquinas", "caecilia"];
var RELEASE_BASE = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/";

function run(cmd, args, env) {
  var res = cp.spawnSync(cmd, args, { stdio: "inherit", env: Object.assign({}, process.env, env || {}) });
  if (res.status !== 0) {
    console.error("[release] Falhou: " + cmd + " " + args.join(" "));
    process.exit(res.status || 1);
  }
}

function replaceOnce(text, re, value, label) {
  if (!re.test(text)) throw new Error("Trecho não encontrado: " + label);
  return text.replace(re, value);
}

if (!fs.existsSync(path.join(ROOT, "plugins", "augustinus", "bin", "AugustinusOverlay.exe"))) {
  console.error("[release] AugustinusOverlay.exe não compilado. Rode antes: npm.cmd run build:overlay");
  process.exit(1);
}

var entries = {};
PLUGINS.forEach(function (slug) {
  run(process.execPath, [path.join(__dirname, "package-plugin.js"), slug], { TTM_DIST_DIR: DIST });
  var entry = JSON.parse(fs.readFileSync(path.join(DIST, "catalog-entry-" + slug + ".json"), "utf8"));
  entry.downloadUrl = RELEASE_BASE + slug + "/" + entry.fileName;
  entries[entry.id] = entry;
});

var motorEntry = require("./package-motor.js").buildMotorPackage(DIST);
motorEntry.description = "Motor sem painel que dá aos plugins as funções novas do Premiere, como a Curva nativa exata do Aquinas. Instale com o Premiere fechado.";
motorEntry.downloadUrl = RELEASE_BASE + "motor/" + motorEntry.fileName;

["catalog.json", "catalog.example.json"].forEach(function (name) {
  var file = path.join(ROOT, "hub", name);
  var catalog = JSON.parse(fs.readFileSync(file, "utf8"));
  catalog.plugins.forEach(function (p) {
    var e = entries[p.id];
    if (!e) return;
    ["version", "fileName", "downloadUrl", "sizeBytes", "sha256"].forEach(function (k) { p[k] = e[k]; });
  });
  catalog.motor = motorEntry;
  catalog.updatedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  fs.writeFileSync(file, JSON.stringify(catalog, null, 2) + "\n", "utf8");
});

var aug = entries["com.totustuusmariae.augustinus"];
var ps1Path = path.join(__dirname, "instalar-release.ps1");
var ps1 = fs.readFileSync(ps1Path, "utf8");
ps1 = replaceOnce(ps1, /(\$ExpectedSha256 = ")[0-9a-f]{64}"/, "$1" + aug.sha256 + "\"", "ExpectedSha256");
ps1 = replaceOnce(ps1, /(\$PluginVersion = ")[^"]+"/, "$1" + aug.version + "\"", "PluginVersion");
fs.writeFileSync(ps1Path, ps1, "utf8");

// Instalador de 1 clique (bat + ps1) com o SHA-256 novo
var instZip = path.join(DIST, "Instalar-Augustinus-Windows.zip");
if (fs.existsSync(instZip)) fs.unlinkSync(instZip);
run("powershell", ["-NoProfile", "-Command", "Compress-Archive -LiteralPath $env:TTM_BAT,$env:TTM_PS1 -DestinationPath $env:TTM_OUT"], {
  TTM_BAT: path.join(ROOT, "Instalar-Augustinus.bat"),
  TTM_PS1: ps1Path,
  TTM_OUT: instZip
});

console.log("\n[release] Pronto. Nada foi publicado. Quando for subir, envie juntos o catálogo e estes arquivos de dist/:");
Object.keys(entries).forEach(function (id) { console.log("  " + entries[id].fileName + "  " + entries[id].sha256); });
console.log("  " + motorEntry.fileName + "  " + motorEntry.sha256);
console.log("  Instalar-Augustinus-Windows.zip");
