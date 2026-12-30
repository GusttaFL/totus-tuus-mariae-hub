"use strict";
// Prova do "Gravar seleção" no Premiere real: captura camadas empilhadas com efeitos e áudios, recoloca com o Motor TTM e compara clipe a clipe.
// Rodar: prova-motor.ps1 -Prova prova-camadas.js
const fs = require("fs"), path = require("path");
const { ponte, faz, conta, ok, S, arq, seg, igual, grava, gera, LAB } = require("./camadas-comum.js");
(async () => {
  for (const [n, canais] of [["som-estereo.wav", 2], ["som-mono.wav", 1]]) gera(n, ["-f", "lavfi", "-i", "sine=f=440:d=8", "-ac", String(canais), "-ar", "48000"]);
  console.log(await faz("abre", { arquivos: ["video-som.mp4", "video-teste.mp4", "som-estereo.wav", "som-mono.wav"].map(arq), base: "video-som.mp4", nome: "TTM camadas " + Date.now().toString(36), v: 4, a: 3 }));
  console.log(await faz("poe", { item: "Adjustment Layer", trilha: 1, de: 2, ate: 5 }), await faz("poe", { item: "video-teste.mp4", trilha: 2, de: 2.5, ate: 4.5 }), await faz("poe", { item: "Adjustment Layer", trilha: 3, de: 3, ate: 4 }));
  console.log(await faz("poe", { item: "som-estereo.wav", audio: true, trilha: 1, de: 2, ate: 4 }), await faz("poe", { item: "som-mono.wav", audio: true, trilha: 2, de: 3, ate: 5 }));
  await faz("poeEfeito", { trilha: 1, nome: "Gaussian Blur" }); await faz("poeEfeito", { trilha: 3, nome: "Lumetri Color" }); await faz("poeEfeito", { trilha: 2, nome: "Crop" }); await faz("poeEfeito", { audio: true, trilha: 1, nome: "Lowpass" });
  console.log("transições", await faz("transicao", { trilha: 2, nome: "Cross Dissolve", inicio: true }), await faz("transicao", { trilha: 2, nome: "Cross Dissolve", inicio: false }), await faz("transicao", { audio: true, trilha: 1, nome: "Constant Power", inicio: true }), await faz("transicoes"));
  console.log("keyframes", await faz("animaEm", { trilha: 2, match: "AE.ADBE Motion", prop: "Scale", ks: [[2, 50], [20, 120], [40, 80]] }));
  console.log("selecionados", await faz("escolhe", { video: [1, 2, 3], audio: [1, 2] }));
  const antes = await faz("foto"), origem = antes.clipes.filter((c) => c.trilha > 0); console.log(antes.clipes.map(seg).join(" | "));

  const g = await grava("1700000000001", "layers");
  ok("captura 3 camadas e 2 áudios", g.x.layerCount === 3 && g.x.audioCount === 2 && g.r.hasAdjustment, g.r.durationSec + " s"); ok("capturar não muda a timeline", JSON.stringify((await faz("foto")).clipes) === JSON.stringify(antes.clipes));
  for (const [quando, onde] of [["lugar vazio da timeline", 14], ["em cima das próprias camadas", 3]]) {
    await faz("agulha", { s: onde }); const a = await faz("foto"), r = await ponte("camadas", g.macro), d = await faz("foto");
    if (!r.ok) { ok(quando, false, r.error); continue; }
    const novos = d.clipes.filter((c) => !a.clipes.some((x) => seg(x) === seg(c)));
    console.log("  transições: " + (await faz("transicoes")).join(" | "));
    console.log("  " + novos.map(seg).join(" | ") + "  trilhas V" + d.v + " A" + d.a + "  histórico +" + (d.hist - a.hist));
    ok(quando + ": entraram separadas", !r.data.warnings.length && novos.length === 5, r.ms + " ms " + r.data.warnings.join("; "));
    for (const o of origem) { const par = novos.find((c) => igual(o, c)); ok("  " + seg(o) + " igual, com efeitos", Boolean(par) && Math.abs(Number(par.de) - Number(o.de) - (onde - 2) * S) < S / 25, par ? seg(par) : JSON.stringify((novos.find((c) => c.nome === o.nome && c.audio === o.audio) || {}).comps || "").slice(0, 300)); }
    ok("  o que já estava continua igual", a.clipes.every((x) => d.clipes.some((c) => JSON.stringify(c) === JSON.stringify(x))));
    if (onde === 14) {
      const u = await ponte("augustinus.undoLastApply"), f = await faz("foto"); ok("  botão Desfazer tira tudo", u.ok && JSON.stringify(f.clipes) === JSON.stringify(a.clipes), JSON.stringify(u.data || u.error));
      await ponte("camadas", g.macro); await faz("desfaz", { n: 1 }); ok("  um Ctrl+Z tira tudo", JSON.stringify((await faz("foto")).clipes) === JSON.stringify(a.clipes));
    } else {
      // Só as cópias: os dados binários dos efeitos ficam gravados nos originais, que não vão. Era isso que deixava o arquivo danificado
      const cop = (audio) => [...new Set(novos.filter((c) => c.audio === audio).map((c) => c.trilha))]; await faz("escolhe", { video: cop(false), audio: cop(true) });
      const c = await grava("1700000000003", "layers"), dentro = await faz("dentroDe", { arquivo: c.macro.layerTemplate.resolvedTemplatePath, nome: "_AugLayer_tpl-1700000000003" });
      ok("  gravar só as cópias: o arquivo abre no Premiere", Array.isArray(dentro) && dentro.length === 5, JSON.stringify(dentro)); await faz("desfaz", { n: 1 });
      await faz("agulha", { s: 14 }); const r2 = await ponte("camadas", c.macro), f2 = (await faz("foto")).clipes; ok("  gravar só as cópias: voltam iguais, com efeitos", r2.ok && !r2.data.warnings.length && origem.every((o) => f2.some((k) => Number(k.de) >= 13.9 * S && igual(o, k))), r2.error || r2.data.warnings.join("; ")); await faz("desfaz", { n: 1 });
    }
  }
  await faz("agulha", { s: 14 }); await faz("escolhe", { video: [1, 2, 3], audio: [1, 2] }); const n = await grava("1700000000002", "nest"), a = await faz("foto"), r = await ponte("augustinus.runMacro", n.macro), d = await faz("foto");
  const novos = d.clipes.filter((c) => !a.clipes.some((x) => seg(x) === seg(c))); const u = await ponte("augustinus.undoLastApply"); ok("Nest: o botão Desfazer tira imagem e som", u.ok && (await faz("foto")).clipes.length === a.clipes.length);
  ok("Nest: entra com vídeo e som, sem cobrir nada", r.ok && novos.some((c) => c.audio) && novos.some((c) => !c.audio) && a.clipes.every((x) => d.clipes.some((c) => JSON.stringify(c) === JSON.stringify(x))), r.ok ? novos.map(seg).join(" | ") : r.error);
  console.log("  transições no Nest:", JSON.stringify(await faz("dentroDe", { arquivo: n.macro.layerTemplate.resolvedTemplatePath, nome: "_AugLayer_tpl-1700000000002" })));
  console.log(conta.falhas ? conta.falhas + " FALHA(S)" : "TUDO PASSOU"); process.exit(conta.falhas ? 1 : 0);
})().catch((e) => { console.error("PAROU: " + e.stack); process.exit(1); });
