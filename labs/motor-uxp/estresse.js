"use strict";
// Repete a mesma aplicação muitas vezes no projeto aberto pela prova, para achar erros raros. Uso: node estresse.js [vezes]
const { ponte } = require("./prova-motor.js"), N = +process.argv[2] || 60, bez = (c) => ({ type: "bezier", x1: c[0], y1: c[1], x2: c[2], y2: c[3] }), A = [[0.8, 0, 0.2, 1], [0.34, 1.56, 0.64, 1]];
(async () => {
  await ponte("seleciona", { clipes: [0, 1, 2, 3, 4, 5] }); const ms = [], erros = {};
  for (let i = 0; i < N; i++) {
    const d = (await ponte("aquinas.inspectSelectedClips", {})).data, ops = [];
    d.clips.forEach((c) => c.properties.forEach((p) => { if (p.compMatchName === "AE.ADBE Motion" && p.propIndex === 4) for (let k = 0; k < p.keys.length - 1; k++) ops.push({ clipUid: c.clipUid, compIndex: p.compIndex, compMatchName: p.compMatchName, compDisplayName: p.compDisplayName, propIndex: p.propIndex, propDisplayName: p.propDisplayName, startSec: p.keys[k].timeSec, endSec: p.keys[k + 1].timeSec, startTicks: p.keys[k].ticks, endTicks: p.keys[k + 1].ticks, startValue: p.keys[k].value, endValue: p.keys[k + 1].value, curve: bez(A[i % 2]) }); }));
    const r = await ponte("exato", { ops, nome: "Estresse" });
    if (r.ok && r.data.appliedSpans === 12) ms.push(r.ms); else { const e = r.error || r.data.errors.join(); erros[e] = (erros[e] || 0) + 1; if (ops.length !== 12) { console.log("trechos restantes:", ops.length, "na vez", i); break; } }
  }
  // Três curvas seguidas e três desfazer seguidos: o último precisa devolver o estado de antes
  let bons = 0, ruins = {}; const N2 = Math.ceil(N / 5), foto = async () => JSON.stringify((await ponte("le", { clipe: 2, comp: 1, prop: 4, t: Array.from({ length: 30 }, (_, i) => String(Math.round(i * 25e9))) })).data);
  const ops = []; (await ponte("aquinas.inspectSelectedClips", {})).data.clips.forEach((c) => c.properties.forEach((p) => { if (p.compMatchName === "AE.ADBE Motion" && p.propIndex === 4) ops.push({ clipUid: c.clipUid, compIndex: p.compIndex, compMatchName: p.compMatchName, compDisplayName: p.compDisplayName, propIndex: p.propIndex, propDisplayName: p.propDisplayName, startSec: p.keys[0].timeSec, endSec: p.keys[1].timeSec, startTicks: p.keys[0].ticks, endTicks: p.keys[1].ticks, startValue: 0, endValue: 0 }); }));
  for (let i = 0; i < N2; i++) {
    const antes = await foto(); let err = null;
    for (const c of [[0.1, 0.7, 0.2, 1], [0.42, 0, 0.58, 1], [0.34, 1.56, 0.64, 1]]) { const r = await ponte("exato", { ops: ops.map((o) => ({ ...o, curve: bez(c) })), nome: "Desfazer" }); if (!r.ok) err = r.error; }
    for (let k = 0; k < 3; k++) { const r = await ponte("exatoDesfaz"); if (!r.ok || r.data.alreadyUndone || r.data.classic) err = JSON.stringify(r).slice(0, 200); }
    const A1 = JSON.parse(antes), B1 = JSON.parse(await foto()), igual = A1.v.every((v, n) => Math.abs(v - B1.v[n]) < 1e-4); if (igual && !err) bons++; else { const x = err || "valores diferentes"; ruins[x] = (ruins[x] || 0) + 1; }
  }
  console.log("desfazer triplo certo", bons, "de", N2, ruins);
  ms.sort((a, b) => a - b); console.log("certas", ms.length, "de", N, "mediana", ms[ms.length >> 1], "pior", ms[ms.length - 1]); console.log(erros);
})();
