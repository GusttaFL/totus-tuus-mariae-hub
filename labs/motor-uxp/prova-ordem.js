"use strict";
// Prova no Premiere de laboratório: o módulo undo-coordinator decide o que cada Ctrl+Z desfaz. Não usa teclado nem mouse.
// Rodar: prova-motor.ps1 -Prova prova-ordem.js (Premiere fechado)
const path = require("path"), { LAB, RAIZ, dorme } = require("./cliente.js"), { ponte } = require("./prova-motor.js");
const { createUndoCoordinator } = require(path.join(RAIZ, "packages/core-bridge/undo-coordinator.js"));
const VIDEO = path.join(LAB, "video-teste.mp4"), F = (q) => Math.round(q * 30) * 8475667200;
const faz = async (cmd, a) => { const r = await ponte(cmd, a); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.data; };
let falhas = 0, armado = 0; const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x !== undefined ? "  → " + x : "")); };
const marca = () => faz("augustinus.historyMark");
const desfaz = { elastic: "aquinas.undoLastApply", exata: "exatoDesfaz", augustinus: "augustinus.undoLastApply" };
const C = createUndoCoordinator({
  readMark: marca, nativeUndo: () => faz("augustinus.nativeUndo"), run: (e) => ponte(desfaz[e.label]),
  drop: (e) => ponte(e.label === "augustinus" ? "augustinus.dropLastApply" : "aquinas.dropUndoEntry", { any: true }), onChange: (n) => { armado = n; }
});
(async () => {
  await faz("monta", { video: VIDEO, nomeVideo: path.basename(VIDEO), nome: "TTM ordem " + Date.now().toString(36), clipes: 3 });
  const mo = (await faz("efeitos", { clipe: 0 })).findIndex((c) => c.match === "AE.ADBE Motion"), R = { clipe: 0, comp: mo, prop: 4 };
  // Foto da cena: keyframes do clipe 1 (com a curva) e efeitos dos três clipes
  const foto = async () => JSON.stringify([(await faz("le", R)).ks, await Promise.all([0]).then(async () => { const o = []; for (const c of [0, 1, 2]) o.push((await faz("efeitos", { clipe: c })).map((x) => x.match)); return o; })]);
  const resumo = (f) => { const [k, e] = JSON.parse(f); return k.length + " kf, efeitos " + e.map((x) => x.length).join("/"); };
  const trechos = async () => { const d = await faz("aquinas.inspectSelectedClips"), o = []; d.clips.forEach((c) => c.properties.forEach((p) => { if (p.propIndex !== 4 || p.keys.length < 2) return; const a = p.keys[0], b = p.keys[p.keys.length - 1]; o.push({ clipUid: c.clipUid, compIndex: p.compIndex, compMatchName: p.compMatchName, compDisplayName: p.compDisplayName, propIndex: p.propIndex, propDisplayName: p.propDisplayName, startSec: a.timeSec, endSec: b.timeSec, startTicks: a.ticks, endTicks: b.ticks, startValue: a.value, endValue: b.value }); })); return o; };
  const guarda = (label, e) => C.push({ pluginId: label, label, before: e.histBefore, after: e.histAfter, project: e.histProject });
  const acao = {
    async elastic() { const o = await trechos(); o.forEach((x) => { x.keys = []; for (let i = 0; i <= 60; i++) { const t = i / 60; x.keys.push({ timeSec: x.startSec + (x.endSec - x.startSec) * t, value: x.startValue + (x.endValue - x.startValue) * (1 - Math.pow(2, -10 * t) * Math.cos(t * 20)), interp: 0 }); } x.mode = "smart_bake"; }); const d = await faz("aquinas.applyBakedSpans", { operations: o, undoLabel: "Elastic" }); if (!d.undoEntry) throw new Error("elastic não aplicou: " + JSON.stringify(d.errors)); guarda("elastic", d.undoEntry); },
    async exata() { const o = await trechos(); o.forEach((x) => { x.curve = { type: "bezier", x1: 0.8, y1: 0, x2: 0.2, y2: 1 }; }); const d = await faz("exato", { ops: o, nome: "Exata" }); if (!d.undoEntry) throw new Error("exata não aplicou: " + JSON.stringify(d.errors)); guarda("exata", d.undoEntry); },
    async augustinus() { const a = await marca(); await faz("augustinus.applyEffect", { type: "FX", kind: "effect", matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur" }); const b = await marca(); C.push({ pluginId: "augustinus", label: "augustinus", before: a.index, after: b.index, project: b.project }); },
    edicao2: () => faz("efeito", { clipe: 1, nome: "Gaussian Blur" }), edicao3: () => faz("efeito", { clipe: 2, nome: "Gaussian Blur" })
  };
  async function cena(nome, passos) {
    await faz("seleciona", { clipes: [0] });
    const estados = [await foto()], hist = [(await marca()).index];
    for (const p of passos) { await acao[p](); await dorme(250); estados.push(await foto()); hist.push((await marca()).index); }
    let certo = true, det = [];
    for (let i = passos.length - 1; i >= 0; i--) { await C.undo(); await dorme(250); const f = await foto(), bom = f === estados[i]; if (!bom) certo = false; det.push(passos[i] + (bom ? " ok" : " ERRADO: veio " + resumo(f) + ", era " + resumo(estados[i]))); }
    ok(nome, certo, "histórico " + hist.join(">") + " | " + det.join("; "));
  }
  await faz("efeito", { clipe: 1, nome: "Gaussian Blur" });
  await faz("anima", { ...R, ks: [[F(1), 0], [F(3), 40]] });
  await cena("Elastic, um Ctrl+Z", ["elastic"]);
  await cena("Elastic, edição sua por cima, dois Ctrl+Z", ["elastic", "edicao3"]);
  await cena("Curva exata, um Ctrl+Z", ["exata"]);
  await cena("Curva exata, edição, dois Ctrl+Z", ["exata", "edicao3"]);
  await cena("Elastic, exata e edições misturadas", ["elastic", "edicao2", "exata", "edicao3"]);
  await cena("Efeito do Augustinus, edição, Elastic", ["augustinus", "edicao3", "elastic"]);
  await cena("Augustinus duas vezes com edição no meio", ["augustinus", "edicao2", "augustinus"]);
  console.log("ainda capturando:", armado);
})().catch((e) => { falhas++; console.log("ERRO", e.message); }).then(() => { console.log(falhas ? falhas + " FALHA(S)" : "TUDO PASSOU"); process.exit(falhas ? 1 : 0); });
