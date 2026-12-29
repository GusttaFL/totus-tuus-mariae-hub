"use strict";
// Prepara a pasta do laboratório, o projeto-base e o pacote do motor (.ccx). Não instala nada.
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const { LAB, RAIZ } = require("./cliente.js");
const { buildAdjustmentLayerPrproj } = require(path.join(RAIZ, "packages/core-bridge/adjustment-layer.js"));
const proj = path.join(LAB, "projetos"), pac = path.join(LAB, "pacote");
fs.mkdirSync(proj, { recursive: true }); fs.rmSync(pac, { recursive: true, force: true }); fs.mkdirSync(pac);
fs.writeFileSync(path.join(LAB, "lab.json"), JSON.stringify({ ok: true }));
const base = path.join(proj, "TTM Motor Lab.prproj");
if (!fs.existsSync(base)) fs.writeFileSync(base, buildAdjustmentLayerPrproj({ width: 1920, height: 1080, frameTicks: "4233600000" }));
for (const f of ["manifest.json", "index.html", "main.js"]) fs.copyFileSync(path.join(__dirname, "motor", f), path.join(pac, f));
fs.writeFileSync(path.join(pac, "config.json"), JSON.stringify({ lab: LAB }));
const zip = path.join(LAB, "motor.zip"), ccx = path.join(LAB, "ttm-motor-lab.ccx");
for (const f of [zip, ccx]) fs.rmSync(f, { force: true });
execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-cf", zip, "-C", pac, "manifest.json", "index.html", "main.js", "config.json"]);
fs.renameSync(zip, ccx);
console.log(ccx, fs.statSync(ccx).size, "bytes\n" + base);
