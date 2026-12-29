"use strict";
// Instala o Motor TTM deste código no Premiere (que precisa estar fechado). Use --remover para tirar.
var fs = require("fs");
var path = require("path");
var hub = require("../hub/hub-manager.js");
var DIST = path.resolve(__dirname, "..", "dist");

try {
  if (process.argv[2] === "--remover") {
    var installer = hub.createAdobeInstaller();
    if (installer.premiereRunning()) throw new Error("Feche o Premiere Pro primeiro. Nada foi mudado.");
    installer.remove(hub.MOTOR_NAME);
    console.log(hub.getInstalledMotorVersion() ? "O Motor TTM continua instalado. Remova pelo aplicativo Creative Cloud." : "Motor TTM removido.");
  } else {
    var entry = require("./package-motor.js").buildMotorPackage(DIST);
    var res = hub.installMotorFromBuffer(fs.readFileSync(path.join(DIST, entry.fileName)), { expectedSha256: entry.sha256 });
    console.log("Motor TTM v" + res.version + " instalado. Abra o Premiere.");
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
