"use strict";
// Fala com o motor UXP e com a ponte CEP por arquivos na pasta do laboratório.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const RAIZ = path.resolve(__dirname, "../.."), LAB = path.join(RAIZ, "tmp", "motor-lab");
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
async function pede(quem, corpo, espera = 60000) {
  const id = crypto.randomUUID(), alvo = path.join(LAB, quem + "-pede.json"), t0 = Date.now();
  fs.writeFileSync(alvo + ".tmp", JSON.stringify({ id, ate: t0 + espera, ...corpo })); for (let n = 0; ; n++) try { fs.renameSync(alvo + ".tmp", alvo); break; } catch (e) { if (n > 50) throw e; await dorme(10); }
  while (Date.now() - t0 < espera) {
    try { const j = JSON.parse(fs.readFileSync(path.join(LAB, quem + "-resposta.json"), "utf8")); if (j.id === id) { if (j.r && j.r.erro) throw Object.assign(new Error(corpo.cmd + ": " + j.r.erro), { fim: true }); return j.r; } } catch (e) { if (e.fim) throw e; }
    await dorme(8);
  }
  throw new Error(quem + " não respondeu a " + corpo.cmd + " em " + espera + " ms");
}
const motor = (cmd, a, espera) => pede("motor", { cmd, a }, espera);
const ponte = async (cmd, n) => { const r = await pede("ponte", { cmd, n }, 20000); if (/^ERRO/.test(r)) throw new Error("ponte " + r); return Number(r); };
module.exports = { motor, ponte, LAB, RAIZ, dorme };
