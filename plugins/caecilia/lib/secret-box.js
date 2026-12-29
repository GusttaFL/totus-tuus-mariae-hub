"use strict";

// Chaves de API trancadas pela conta do Windows (DPAPI): copiar o arquivo para outro PC ou outra conta não abre.

var path = require("path");
var childProcess = require("child_process");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));
var guard = require("./local-guard");

var TIMEOUT_MS = 15000;
var MAX_OUTPUT = 256 * 1024;

function isAvailable() {
  return process.platform === "win32";
}

function command(mode) {
  return {
    exe: guard.systemExe("powershell"),
    args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "protect-secret.ps1"), "-Mode", mode],
    env: coreSec.sanitizeChildEnv(process.env)
  };
}

function encodeInput(mode, map) {
  return Object.keys(map).map(function (k) {
    return k + " " + (mode === "protect" ? Buffer.from(String(map[k]), "utf8").toString("base64") : String(map[k]).replace(/\s/g, "")) + "\n";
  }).join("");
}

// { values, failed }: failed são os nomes que o Windows não conseguiu abrir
function parseOutput(mode, map, text) {
  var values = {};
  String(text || "").split(/\r?\n/).forEach(function (line) {
    var at = line.indexOf(" ");
    var name = line.slice(0, at);
    var data = line.slice(at + 1).trim();
    if (at < 1 || data === "!" || !Object.prototype.hasOwnProperty.call(map, name)) return;
    values[name] = mode === "protect" ? data : Buffer.from(data, "base64").toString("utf8");
  });
  return { values: values, failed: Object.keys(map).filter(function (k) { return !values[k]; }) };
}

function processError(detail) {
  var err = new Error("O Windows não respondeu ao pedido de criptografia" + (detail ? " (" + detail + ")" : "") + ".");
  err.code = "TTM_SECRET_BOX";
  return err;
}

function runSync(mode, map) {
  var c = command(mode);
  var r = childProcess.spawnSync(c.exe, c.args, { input: encodeInput(mode, map), env: c.env, windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: "utf8" });
  if (r.error || r.status !== 0) throw processError(r.error ? r.error.code : r.status);
  return parseOutput(mode, map, r.stdout);
}

function runAsync(mode, map) {
  return new Promise(function (resolve, reject) {
    var c = command(mode);
    var child = childProcess.execFile(c.exe, c.args, { env: c.env, windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: "utf8" }, function (err, stdout) {
      if (err) return reject(processError(err.code));
      resolve(parseOutput(mode, map, stdout));
    });
    child.stdin.on("error", function () {});
    child.stdin.end(encodeInput(mode, map));
  });
}

module.exports = { isAvailable: isAvailable, runSync: runSync, runAsync: runAsync };
