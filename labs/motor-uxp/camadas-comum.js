"use strict";
// Usado por prova-camadas.js e prova-camadas-extremo.js
const fs = require("fs"), path = require("path"), cp = require("child_process");
const { LAB, RAIZ } = require("./cliente.js"), { ponte } = require("./prova-motor.js"), core = require(path.join(RAIZ, "packages/core-bridge"));
const faz = async (cmd, a, e) => { const r = await ponte(cmd, a, e); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.data; };
const conta = { falhas: 0 }, ok = (n, c, x) => { if (!c) conta.falhas++; console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x !== undefined ? "  → " + x : "")); };
const S = 254016000000, arq = (n) => path.join(LAB, n), seg = (c) => (c.audio ? "A" : "V") + (c.trilha + 1) + " " + c.nome + " " + (c.de / S).toFixed(2) + "-" + (c.ate / S).toFixed(2);
const igual = (a, b) => a.nome === b.nome && a.dentro === b.dentro && a.desligado === b.desligado && a.vel === b.vel && Math.abs(Number(a.ate) - Number(a.de) - Number(b.ate) + Number(b.de)) < S / 25 && JSON.stringify(a.comps) === JSON.stringify(b.comps);

async function grava(id, insertAs) {
  const bruto = path.join(LAB, "projetos", "bruto.prproj"), nome = "_AugLayer_tpl-" + id, r = await faz("augustinus.captureLayerTemplate", { outputPath: bruto, templateSeqName: nome });
  const iso = core.buildIsolatedPrprojFromExport(fs.readFileSync(bruto), { ...r, templateSeqName: nome }), arquivo = path.join(LAB, "projetos", "tpl-" + id + ".prproj");
  fs.unlinkSync(bruto); fs.writeFileSync(arquivo, iso.prprojBuffer);
  const x = iso.extracted, m = core.validateMacro({ id: "m" + id, name: "Prova " + id, targetMode: "layer_template", steps: [], layerTemplate: { kind: "prproj", templateFile: "tpl-" + id + ".prproj", templateSeqName: nome, layerCount: x.layerCount, audioCount: x.audioCount, trackCount: x.trackCount, audioTrackCount: x.audioTrackCount, durationSec: r.durationSec, insertAs, align: "playhead", durationMode: "original" } });
  if (!m.ok) throw new Error(m.error);
  m.value.layerTemplate.resolvedTemplatePath = arquivo;
  return { macro: m.value, r, x };
}
/** Cria o arquivo de teste uma vez só. */
function gera(nome, args) { if (!fs.existsSync(arq(nome))) cp.execFileSync("ffmpeg", ["-v", "error", ...args, arq(nome)]); return arq(nome); }

module.exports = { ponte, faz, conta, ok, S, arq, seg, igual, grava, gera, LAB };
