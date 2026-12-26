"use strict";

var fs = require("fs");
var path = require("path");

var ROOT = path.resolve(__dirname, "..");

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error("Origem não encontrada: " + src);
  }
  fs.mkdirSync(dest, { recursive: true });
  var entries = fs.readdirSync(src);
  for (var i = 0; i < entries.length; i++) {
    var name = entries[i];
    var srcPath = path.join(src, name);
    var destPath = path.join(dest, name);
    var stat = fs.statSync(srcPath);
    if (stat.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (stat.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function syncPlugin(pluginName) {
  var pluginDir = path.join(ROOT, "plugins", pluginName);
  if (!fs.existsSync(pluginDir)) {
    throw new Error("Plugin não encontrado: " + pluginDir);
  }
  var coreSrc = path.join(ROOT, "packages", "core-bridge");
  var coreDest = path.join(pluginDir, "lib", "core-bridge");
  var themeSrc = path.join(ROOT, "packages", "theme-engine");
  var themeDest = path.join(pluginDir, "client", "shared", "theme-engine");
  var searchSrc = path.join(ROOT, "packages", "core-bridge", "search.js");
  var searchDest = path.join(pluginDir, "client", "shared", "search.js");

  // Clean target dirs so removed themes/files don't linger
  if (fs.existsSync(coreDest)) fs.rmSync(coreDest, { recursive: true, force: true });
  if (fs.existsSync(themeDest)) fs.rmSync(themeDest, { recursive: true, force: true });

  copyDirRecursive(coreSrc, coreDest);
  copyDirRecursive(themeSrc, themeDest);
  fs.mkdirSync(path.dirname(searchDest), { recursive: true });
  fs.copyFileSync(searchSrc, searchDest);
  console.log("[sync] Assets sincronizados para plugins/" + pluginName);
}

var target = process.argv[2] || "augustinus";
if (target === "--all") {
  var pluginsRoot = path.join(ROOT, "plugins");
  var dirs = fs.readdirSync(pluginsRoot);
  var synced = 0;
  for (var i = 0; i < dirs.length; i++) {
    var d = dirs[i];
    if (!/^[a-z0-9._-]+$/i.test(d) || d.indexOf("..") !== -1) continue;
    var manifestPath = path.join(pluginsRoot, d, "hub.manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    syncPlugin(d);
    synced++;
  }
  console.log("[sync] Total sincronizado: " + synced + " plugin(s).");
} else {
  if (!/^[a-z0-9._-]+$/i.test(target) || target.indexOf("..") !== -1) {
    console.error("Nome de plugin inválido.");
    process.exit(1);
  }
  syncPlugin(target);
}
