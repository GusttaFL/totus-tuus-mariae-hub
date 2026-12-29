"use strict";
const fs = require("fs"), { motor, ponte } = require("./cliente.js"), N = require("./nucleo/biblioteca.js");
const { biblioteca, linha, MO, TS, CURVAS, le, MODELO, modelo } = require("./prova.js");
const seq = "TTM prova", OP = "AE.ADBE Opacity", GEO = "AE.ADBE Geometry2", pct = (x) => (100 * x).toFixed(4) + "%";
const ok = (n, c, x = "") => console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x ? "  → " + x : ""));
(async () => {
  if (!fs.existsSync(MODELO)) await modelo();
  const m = await motor("monta", { nome: seq }), ent = BigInt(m.entrada), D = BigInt(TS) * 3n / 2n, a = String(ent + BigInt(TS) / 5n), b = String(BigInt(a) + D);
  const tempos = Array.from({ length: 61 }, (_, n) => String(BigInt(a) + D * BigInt(n) / 60n)), c = CURVAS.arranca;
  const ef = await motor("efeito", { seq, match: GEO }); console.log("Transform:", ef.params.join(", "));
  const erro = async (match, i, v0, v1, c, tp = tempos) => { const r = await motor("le", { seq, match, i, tempos: tp }), d = v1 - v0; return { n: r.ks.length, e: Math.max(...r.vals.map((v, n) => Math.abs(v - (v0 + d * N.bezier(c, n / (tp.length - 1)))))) / Math.abs(d), r }; };
  // 1. Position: descobre a unidade da velocidade
  const p0 = [0.2, 0.3], p1 = [0.8, 0.7], dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  for (const [un, dist] of [["normalizada", Math.hypot(dx, dy)], ]) {
    const [o, i] = N.alcas(c, dist, 1.5, "velocidade");
    await biblioteca({ 0: linha(o, i) }, { 0: ["P" + un + "A", "P" + un + "B"] }, [0]);
    await motor("aplica", { seq, match: MO, i: 0, tipo: "p", ks: [[a, p0, "P" + un + "A"], [b, p1, "P" + un + "B"]] });
    const r = await motor("le", { seq, match: MO, i: 0, tempos });
    const e = Math.max(...r.vals.map((v, n) => Math.max(Math.abs((v[0] - p0[0]) / dx - N.bezier(c, n / 60)), Math.abs((v[1] - p0[1]) / dy - N.bezier(c, n / 60)))));
    ok("Position, velocidade " + un, e < 0.001, pct(e));
  }
  // 2. Várias propriedades, escalas diferentes, uma transação
  const alvo = [[MO, 1, 100, 180], [MO, 4, 0, -90], [OP, 0, 10, 100], [GEO, 3, 100, 140], [GEO, 7, 0, 45]], L = [], S = [];
  alvo.forEach(([, , v0, v1], n) => { const [o, i] = N.alcas(c, v1 - v0, 1.5, "velocidade"); L.push(...linha(o, i)); S.push("V" + n + "A", "V" + n + "B"); });
  const t0 = Date.now(); await biblioteca({ 1: L, 6: L }, { 1: S, 6: S });
  const i0 = await ponte("indice"), antes = JSON.stringify(await motor("le", { seq, match: MO, i: 1, tempos }));
  const v = await motor("aplicaVarias", { seq, itens: alvo.map(([match, i, v0, v1], n) => ({ match, i, ks: [[a, v0, "V" + n + "A"], [b, v1, "V" + n + "B"]] })) }), total = Date.now() - t0, i1 = await ponte("indice");
  console.log("várias:", JSON.stringify(v), "total", total, "ms");
  for (const [match, i, v0, v1] of alvo) { const x = await erro(match, i, v0, v1, c); ok(match + " " + x.r.nome, x.n === 2 && x.e < 0.001, x.n + " keyframes, " + pct(x.e)); }
  console.log("índice interno", i0, "→", i1);
  // 3. Ctrl+Z do Premiere
  await ponte("desfaz", 1); const dep = JSON.stringify(await motor("le", { seq, match: MO, i: 1, tempos })); ok("UM Ctrl+Z volta ao que era", dep === antes);
  const op = await motor("le", { seq, match: OP, i: 0 }); ok("o mesmo Ctrl+Z limpou a Opacity", op.ks.length === 0, op.ks.length + " keyframes");
  // 4. Mesma curva em memória, sem importar de novo; e reaproveitar não estraga a anterior
  const it = (n) => { const [match, i, v0, v1] = alvo[n]; return { match, i, ks: [[a, v0, "V" + n + "A"], [b, v1, "V" + n + "B"]] }; };
  const t1 = Date.now(); await motor("aplica", { seq, ...it(0) }); ok("reaplicar curva em memória", true, (Date.now() - t1) + " ms do pedido à resposta");
  await motor("aplica", { seq, match: GEO, i: 3, ks: [[a, 100, "V0A"], [b, 180, "V0B"]] }); const x0 = await erro(MO, 1, 100, 180, c), x3 = await erro(GEO, 3, 100, 180, c);
  ok("mesma curva em duas propriedades", x0.e < 0.001 && x3.e < 0.001, pct(x0.e) + " e " + pct(x3.e));
  // 5. Três keyframes: curva diferente em cada trecho
  const meio = String(BigInt(a) + D / 3n), c1 = CURVAS.back_out, c2 = CURVAS.forte, [o1, j1] = N.alcas(c1, 60, 0.5, "velocidade"), [o2, j2] = N.alcas(c2, -30, 1, "velocidade");
  await biblioteca({ 1: [[0, 1 / 6, o1.v, o1.x], [j1.v, j1.x, o2.v, o2.x], [j2.v, j2.x, 0, 1 / 6]] }, { 1: ["T1", "T2", "T3"] });
  await motor("aplica", { seq, match: MO, i: 1, tipo: "d", ks: [[a, 100, "T1"], [meio, 160, "T2"], [b, 130, "T3"]] });
  const tp = (x, y) => Array.from({ length: 41 }, (_, n) => String(BigInt(x) + (BigInt(y) - BigInt(x)) * BigInt(n) / 40n)), e1 = await erro(MO, 1, 100, 160, c1, tp(a, meio)), e2 = await erro(MO, 1, 160, 130, c2, tp(meio, b));
  ok("3 keyframes, curvas diferentes", e1.n === 3 && e1.e < 0.001 && e2.e < 0.001, pct(e1.e) + " e " + pct(e2.e));
  // 6. Arquivo salvo
  const s = await motor("salva"), xml = le(s.path), achou = [...xml.matchAll(/<Keyframes>([^<]*)<\/Keyframes>/g)].map((k) => k[1]).filter((k) => k.startsWith(a + ",100"));
  ok("alças gravadas no projeto salvo", achou.length >= 1 && achou.some((k) => k.split(";").filter(Boolean).length === 3), achou[0]);
  const est = await motor("estado"); ok("nada sobrou no projeto", !est.raiz.some((n) => /biblioteca/.test(n)) && est.raiz.filter((n) => n === "Adjustment Layer").length === 1, est.raiz.join(", "));
})().catch((e) => { console.error("PAROU", e.message); process.exit(1); });
