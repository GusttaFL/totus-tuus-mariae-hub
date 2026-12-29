"use strict";
// Resistência (40 importações seguidas) e preset em um passo só.
const { motor, ponte } = require("./cliente.js"), N = require("./nucleo/biblioteca.js"), { biblioteca, linha, MO, TS, CURVAS } = require("./prova.js");
(async () => {
  const seq = "TTM prova", m = await motor("monta", { nome: seq }), a = String(BigInt(m.entrada) + BigInt(TS) / 5n), b = String(BigInt(a) + BigInt(TS)), tempos = Array.from({ length: 31 }, (_, n) => String(BigInt(a) + BigInt(TS) * BigInt(n) / 30n));
  for (const modo of ["junto", "separado"]) {
    const i0 = await ponte("indice"), n0 = (await motor("efeitos", { seq })).n; let r;
    try { r = await motor("preset", { seq, match: "AE.ADBE Geometry2", modo, valores: [[8, 40], [10, 180]], chaves: [[7, [[a, 0], [b, 30]]]] }); } catch (e) { r = e.message; }
    const i1 = await ponte("indice"), n1 = (await motor("efeitos", { seq })).n; await ponte("desfaz", 1);
    console.log("preset", modo, JSON.stringify(r), "índice", i0, "→", i1, "| efeitos", n0, "→", n1, "→ após um Ctrl+Z:", (await motor("efeitos", { seq })).n);
  }
  const imp = [], tot = [], erros = []; let pior = 0; const cs = Object.values(CURVAS);
  for (let k = 0; k < 40; k++) {
    const c = cs[k % cs.length], v1 = 110 + k * 7, [o, i] = N.alcas(c, v1 - 100, 1, "velocidade"), t0 = Date.now();
    try {
      const r = await biblioteca({ 1: linha(o, i), 6: linha(o, i) }, { 1: ["R" + k + "A", "R" + k + "B"], 6: ["R" + k + "A", "R" + k + "B"] });
      await motor("aplica", { seq, match: MO, i: 1, ks: [[a, 100, "R" + k + "A"], [b, v1, "R" + k + "B"]] }); tot.push(Date.now() - t0); imp.push(r.importar);
      const l = await motor("le", { seq, match: MO, i: 1, tempos }); pior = Math.max(pior, ...l.vals.map((v, n) => Math.abs(v - (100 + (v1 - 100) * N.bezier(c, n / 30))) / (v1 - 100)));
    } catch (e) { erros.push(k + ": " + e.message); }
  }
  const med = (x) => [...x].sort((p, q) => p - q)[x.length >> 1];
  console.log({ aplicacoes: tot.length, erros, "pior erro %": +(pior * 100).toFixed(4), "importar mediana ms": med(imp), "total mediana ms": med(tot), "total máx ms": Math.max(...tot), primeira: tot[0] });
  console.log(await motor("estado"));
})().catch((e) => { console.error("PAROU", e.message); process.exit(1); });
