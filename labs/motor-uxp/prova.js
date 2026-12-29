"use strict";
// Prova no Premiere real: aplica curvas com 2 keyframes e mede o erro contra a curva desenhada.
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");
const { motor, ponte, LAB } = require("./cliente.js"), N = require("./nucleo/biblioteca.js");
const TS = 254016000000, MODELO = path.join(LAB, "modelo.xml"), BIB = path.join(LAB, "projetos", "biblioteca.prproj");
const le = (f) => { const b = fs.readFileSync(f); return (b[0] === 0x1f ? zlib.gunzipSync(b) : b).toString("utf8"); };
const CURVAS = { suave: [0.42, 0, 0.58, 1], forte: [0.85, 0, 0.15, 1], css_ease: [0.25, 0.1, 0.25, 1], arranca: [0.1, 0.7, 0.2, 1], back_out: [0.34, 1.56, 0.64, 1], back_in: [0.36, 0, 0.66, -0.56] };
const MO = "AE.ADBE Motion";

async function modelo() {
  const m = await motor("monta", { nome: "TTM modelo" }), t = BigInt(m.entrada), ks = (a, b) => [[String(t), a], [String(t + BigInt(TS)), b]];
  await motor("anima", { seq: "TTM modelo", match: MO, i: 1, ks: ks(100, 120) });
  await motor("anima", { seq: "TTM modelo", match: MO, i: 0, ks: ks([0.3, 0.3], [0.7, 0.6]) });
  await motor("anima", { seq: "TTM modelo", match: MO, i: 6, ks: ks(0.2, 0.6) });
  const s = await motor("salva"); fs.writeFileSync(MODELO, le(s.path));
}
let vez = 0;
async function biblioteca(linhas, sigs, pontos) {
  const nome = "TTM biblioteca " + Date.now().toString(36) + ++vez, t0 = Date.now();
  const xml = N.montar(fs.readFileSync(MODELO, "utf8"), { linhas, pontos, nomeModelo: "TTM modelo", nome, uuid: () => crypto.randomUUID() });
  fs.writeFileSync(BIB + ".tmp", xml); fs.renameSync(BIB + ".tmp", BIB); // XML puro, sem compactar
  const i0 = await ponte("indice"), r = await motor("biblioteca", { file: BIB, nome, grupos: Object.keys(linhas).map((i) => ({ i: +i, tipo: { 0: "p", 1: "d", 6: "f" }[i], sigs: sigs[i] })) });
  const i1 = await ponte("indice"); if (i1 > i0) await ponte("desfaz", i1 - i0);
  return { ...r, historico: [i0, i1, await ponte("indice")], total: Date.now() - t0 };
}
const linha = (a, b) => [[0, 1 / 6, a.v, a.x], [b.v, b.x, 0, 1 / 6]];

async function main() {
  console.log(await motor("oi"));
  if (!fs.existsSync(MODELO) || process.argv.includes("--modelo")) await modelo();
  const m = await motor("monta", { nome: "TTM prova" }), ent = BigInt(m.entrada), DUR = 1.5, D = BigInt(Math.round(DUR * TS));
  const a = String(ent + BigInt(TS) / 5n), b = String(BigInt(a) + D), V0 = 100, V1 = 180, tempos = Array.from({ length: 91 }, (_, n) => String(BigInt(a) + D * BigInt(n) / 90n));
  const res = [];
  for (const [nome, c] of Object.entries(CURVAS)) for (const escrita of ["velocidade", "deslocamento"]) {
    const [o, i] = N.alcas(c, V1 - V0, DUR, escrita), sig = nome + "/" + escrita;
    const bib = await biblioteca({ 1: linha(o, i), 6: linha(o, i) }, { 1: [sig + "A", sig + "B"], 6: [sig + "A", sig + "B"] });
    const ap = await motor("aplica", { seq: "TTM prova", match: MO, i: 1, ks: [[a, V0, sig + "A"], [b, V1, sig + "B"]] });
    const r = await motor("le", { seq: "TTM prova", match: MO, i: 1, tempos });
    const erros = r.vals.map((v, n) => Math.abs(v - (V0 + (V1 - V0) * N.bezier(c, n / 90))));
    res.push({ curva: nome, escrita, kfs: r.ks.length, tipo: r.ks.map((k) => k[2]).join(), "erro máx %": +(100 * Math.max(...erros) / (V1 - V0)).toFixed(4), "importar ms": bib.importar, "biblioteca ms": bib.total, "aplicar ms": ap.ms, hist: bib.historico.join(">") });
  }
  console.table(res); console.log(await motor("estado"), "histórico", await ponte("indice"));
}
module.exports = { biblioteca, linha, modelo, CURVAS, MO, TS, MODELO, BIB, le };
if (require.main === module) main().catch((e) => { console.error("FALHOU", e.message); process.exit(1); });
