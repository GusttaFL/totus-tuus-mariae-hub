"use strict";
// Empacota o Motor TTM (UXP) em dist/. O mesmo código sempre gera o mesmo SHA-256.
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var core = require("../packages/core-bridge");

var ROOT = path.resolve(__dirname, "..");
var SRC = path.join(ROOT, "packages", "motor-uxp");
var FILES = ["manifest.json", "index.html", "main.js", "NOTICE.md"];

function buildMotorPackage(distDir) {
  var manifest = JSON.parse(fs.readFileSync(path.join(SRC, "manifest.json"), "utf8"));
  if (manifest.id !== core.MOTOR_ID) throw new Error("ID do motor diferente do esperado.");
  if (fs.readFileSync(path.join(SRC, "main.js"), "utf8").indexOf('const VERSION = "' + manifest.version + '"') === -1) {
    throw new Error("Versão do main.js diferente do manifest.json.");
  }
  var zip = core.buildZipBuffer(FILES.map(function (name) {
    return { name: name, data: Buffer.from(fs.readFileSync(path.join(SRC, name), "utf8").replace(/\r\n/g, "\n"), "utf8") };
  }));
  fs.mkdirSync(distDir, { recursive: true });
  var fileName = manifest.id + "-" + manifest.version + ".ccx";
  fs.writeFileSync(path.join(distDir, fileName), zip);
  return {
    id: manifest.id, name: manifest.name, version: manifest.version, kind: "uxp", minPremiere: manifest.host.minVersion,
    fileName: fileName, sizeBytes: zip.length, sha256: crypto.createHash("sha256").update(zip).digest("hex")
  };
}

module.exports = { buildMotorPackage: buildMotorPackage };

if (require.main === module) {
  var dist = process.env.TTM_DIST_DIR ? path.resolve(process.env.TTM_DIST_DIR) : path.join(ROOT, "dist");
  var entry = buildMotorPackage(dist);
  fs.writeFileSync(path.join(dist, "catalog-entry-motor.json"), JSON.stringify(entry, null, 2), "utf8");
  console.log("[motor] Criado: " + path.join(dist, entry.fileName));
  console.log("[motor] SHA-256: " + entry.sha256);
}
