"use strict";

// Proteções usadas ao abrir programas do Windows e ao ler arquivos que outros programas gravam

var fs = require("fs");
var path = require("path");

var MAX_JSON_BYTES = 8 * 1024 * 1024;
var WINDOWS_EXES = {
  taskkill: ["System32", "taskkill.exe"],
  powershell: ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
  explorer: ["explorer.exe"]
};

// Caminho completo: só pelo nome, um programa falso na pasta atual ou no PATH abriria no lugar
function systemExe(name) {
  if (!Object.prototype.hasOwnProperty.call(WINDOWS_EXES, name)) throw new Error("Programa do Windows não permitido: " + name);
  var root = process.env.SystemRoot || "C:\\Windows";
  if (!/^[a-zA-Z]:[\\/]/.test(root)) root = "C:\\Windows";
  return path.join.apply(path, [root].concat(WINDOWS_EXES[name]));
}

// Arquivo gigante ou atalho não é lido: travaria o Premiere
function readJsonFile(filePath, maxBytes) {
  var limit = maxBytes || MAX_JSON_BYTES;
  var st = fs.lstatSync(filePath);
  if (!st.isFile()) throw new Error("não é um arquivo comum");
  if (st.size > limit) throw new Error("arquivo grande demais (" + Math.round(st.size / 1048576) + " MB)");
  return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
}

module.exports = { systemExe: systemExe, readJsonFile: readJsonFile, MAX_JSON_BYTES: MAX_JSON_BYTES };
