"use strict";
// Prova pesada do "Gravar seleção": 10 trilhas de vídeo e 6 de áudio, Nest, 1 quadro, Lumetri repetido, curvas, velocidade, 5.1 e outra sequência.
// Rodar: prova-motor.ps1 -Prova prova-camadas-extremo.js. TTM_SEM="Warp Stabilizer,Ultra Key" tira efeitos; TTM_VEZES=30 repete mais; TTM_MODO=ctrlz ou botao escolhe como desfazer.
const { ponte, faz, conta, ok, S, arq, seg, igual, grava, gera } = require("./camadas-comum.js");
const LONGO = 180000, QUADRO = 8475667200 / S, marca = Date.now().toString(36);
const avisa = async (nome, p) => { try { return await p; } catch (e) { console.log("  aviso: " + nome + ": " + e.message.slice(0, 120)); return null; } };
const novosDe = (a, d) => { const antes = new Set(a.clipes.map(seg)); return d.clipes.filter((c) => !antes.has(seg(c))); };
/** O Warp Stabilizer conta o próprio progresso enquanto analisa: esse número muda sozinho. */
async function foto() { const f = await faz("foto", {}, LONGO); f.clipes.forEach((c) => c.comps.forEach(([m, ps]) => { if (m === "AE.ADBE SubspaceStabilizer") ps[31] = [null, null]; })); return f; }
const mesma = (a, b) => JSON.stringify(a.clipes) === JSON.stringify(b.clipes);

/** Cada original tem de ter uma cópia igual, na distância certa; cada cópia vale uma vez. */
/** Em outra taxa de quadros o Premiere encosta o início interno do clipe no quadro mais próximo: tolera menos de um quadro. */
function igualSolto(a, b) {
  const folga = S / 60, perto = (x, y) => Math.abs(Number(x) - Number(y)) < folga, solta = (c) => JSON.stringify({ ...c, trilha: 0, de: 0, ate: 0, dentro: 0, comps: c.comps.map(([m, ps]) => [m, ps.map(([v, ks]) => [v, Array.isArray(ks) ? ks.map((k) => (Array.isArray(k) && typeof k[0] === "string" ? k[1] : 0)) : ks])]) });
  const ks = (c) => c.comps.flatMap(([, ps]) => ps.flatMap(([, k]) => (Array.isArray(k) ? k.filter((q) => Array.isArray(q) && typeof q[0] === "string").map((q) => q[0]) : [])));
  return solta(a) === solta(b) && perto(a.dentro, b.dentro) && ks(a).every((t, n) => perto(t, ks(b)[n]));
}
function confere(rotulo, origem, novos, salto, compara = igual) {
  const livres = new Set(novos), ruins = [];
  for (const o of origem) {
    const par = [...livres].find((c) => c.audio === o.audio && Math.abs(Number(c.de) - Number(o.de) - salto) < S / 60 && compara(o, c));
    if (par) livres.delete(par);
    else { const perto = novos.find((c) => c.audio === o.audio && c.nome === o.nome && Math.abs(Number(c.de) - Number(o.de) - salto) < S / 20); ruins.push(seg(o) + (perto ? " mudou em: " + diferenca(o, perto) : " não veio")); }
  }
  ok(rotulo + ": " + origem.length + " clipes iguais, com efeitos e keyframes", !ruins.length && !livres.size, ruins.concat([...livres].map((c) => "sobrou " + seg(c))).slice(0, 6).join(" | "));
}
function diferenca(o, c) {
  const out = ["dentro", "desligado", "vel"].filter((k) => o[k] !== c[k]).map((k) => k + " " + o[k] + "→" + c[k]);
  if (o.comps.length !== c.comps.length) out.push("efeitos " + o.comps.length + "→" + c.comps.length);
  o.comps.forEach(([m, ps], n) => { const q = c.comps[n]; if (q) ps.forEach((p, k) => { if (JSON.stringify(p) !== JSON.stringify(q[1][k])) out.push(m + "[" + k + "] " + String(JSON.stringify(p)).slice(0, 90) + "→" + String(JSON.stringify(q[1][k])).slice(0, 90)); }); });
  return out.slice(0, 3).join("; ") || "tamanho";
}

/** O que ficou diferente entre duas fotos, para o relatório. */
function mudou(a, b) {
  const na = a.clipes.map(seg), nb = b.clipes.map(seg), out = nb.filter((x) => !na.includes(x)).map((x) => "sobrou " + x).concat(na.filter((x) => !nb.includes(x)).map((x) => "sumiu " + x));
  a.clipes.forEach((c, n) => { if (b.clipes[n] && na[n] === nb[n] && JSON.stringify(c) !== JSON.stringify(b.clipes[n])) out.push(na[n] + ": " + diferenca(c, b.clipes[n])); });
  return out.slice(0, 4).join(" | ");
}

async function monta() {
  gera("som-estereo.wav", ["-f", "lavfi", "-i", "sine=f=440:d=8", "-ac", "2", "-ar", "48000"]); gera("som-mono.wav", ["-f", "lavfi", "-i", "sine=f=440:d=8", "-ac", "1", "-ar", "48000"]);
  gera("som-51.wav", ["-f", "lavfi", "-i", "anoisesrc=d=8:a=0.1", "-af", "pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0", "-ar", "48000"]);
  gera("vertical-48k.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=60:d=12", "-f", "lavfi", "-i", "sine=f=300:d=12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000"]);
  // Base em 48 kHz: em 44,1 kHz o mesmo efeito de áudio guarda outro número para a mesma frequência
  gera("base-48.mp4", ["-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30000/1001:d=12", "-f", "lavfi", "-i", "sine=f=300:d=12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000"]);
  // Sequência que vira Nest dentro da seleção
  await faz("abre", { arquivos: ["base-48.mp4", "video-teste.mp4", "som-estereo.wav", "som-mono.wav", "som-51.wav", "vertical-48k.mp4"].map(arq), base: "video-teste.mp4", nome: "Dentro " + marca, v: 2, a: 1 }, LONGO);
  await faz("poe", { item: "Adjustment Layer", trilha: 1, de: 0, ate: 2 }); await faz("poeEfeito", { trilha: 1, nome: "Lumetri Color" });
  await faz("abre", { arquivos: [], base: "vertical-48k.mp4", nome: "Vertical " + marca, v: 3, a: 2 }, LONGO);
  console.log("trilhas", await faz("abre", { arquivos: [], base: "base-48.mp4", nome: "Extremo " + marca, v: 12, a: 7 }, LONGO));
  // O Nest entra primeiro: ele também ocupa a trilha de áudio de mesmo número
  await faz("poe", { item: "Dentro " + marca, trilha: 4, de: 2, ate: 5 });
  for (const [trilha, de, ate, item] of [[1, 2, 6, "Adjustment Layer"], [2, 2, 5, "video-teste.mp4"], [3, 2.5, 6, "Adjustment Layer"], [6, 2, 6, "Adjustment Layer"], [7, 3, 6, "video-teste.mp4"], [8, 2, 6, "Adjustment Layer"], [9, 2, 6, "Adjustment Layer"], [10, 4, 6, "Adjustment Layer"], [11, 3, 6, "video-teste.mp4"]]) await faz("poe", { item, trilha, de, ate });
  for (let n = 0; n < 5; n++) await faz("poe", { item: "Adjustment Layer", trilha: 5, de: 3 + n * QUADRO, ate: 3 + (n + 1) * QUADRO }); // flash: 5 clipes de 1 quadro
  for (const [trilha, de, ate, item] of [[1, 2, 6, "som-estereo.wav"], [2, 2.5, 5, "som-mono.wav"], [3, 2, 6, "som-51.wav"], [5, 3, 6, "som-estereo.wav"], [6, 4, 6, "som-mono.wav"]]) await avisa("áudio " + item, faz("poe", { item, audio: true, trilha, de, ate }));
  const EF = { 1: ["Lumetri Color", "Gaussian Blur", "Sharpen"], 2: ["Crop", "Lumetri Color", "Transform"], 3: ["Lumetri Color"], 5: ["Brightness & Contrast"], 6: ["Lumetri Color", "Turbulent Displace"], 7: ["Warp Stabilizer", "Ultra Key", "Transform"], 8: ["Lumetri Color", "Lumetri Color", "Lumetri Color"], 9: ["Gaussian Blur", "Directional Blur", "Noise", "Tint", "Mosaic"], 10: ["Turbulent Displace", "Lumetri Color"] };
  for (const t in EF) for (const nome of EF[t]) if (!(process.env.TTM_SEM || "").split(",").includes(nome)) await avisa("efeito " + nome, faz("poeEfeito", { trilha: Number(t), nome }, LONGO));
  for (const [trilha, nome] of [[1, "Lowpass"], [1, "Parametric Equalizer"], [2, "Studio Reverb"], [2, "Highpass"], [3, "Lowpass"], [5, "Delay"], [5, "Hard Limiter"], [6, "DeEsser"]]) await avisa("áudio " + nome, faz("poeEfeito", { audio: true, trilha, nome }));
  const anima = (trilha, match, prop, ks, audio) => avisa("keyframes " + match + " " + prop, faz("animaEm", { trilha, match, prop, ks, audio }));
  await anima(2, "AE.ADBE Motion", "Scale", [[2, 50], [12, 130], [30, 80, 0], [50, 100, 4], [70, 60]]);
  await anima(2, "AE.ADBE Motion", "Position", [[2, [0.2, 0.3]], [30, [0.8, 0.6]], [60, [0.5, 0.5]]]);
  await anima(2, "AE.ADBE Opacity", "Opacity", [[0, 0], [10, 100], [60, 100, 0], [80, 0]]);
  await anima(7, "AE.ADBE Motion", "Rotation", [[0, 0], [20, 360], [40, -90]]);
  for (const trilha of [1, 3, 8]) await anima(trilha, "Lumetri Color", "Exposure", [[0, -2], [15, 1.5], [40, 0]]);
  await anima(9, "Directional Blur", "Blur Length", Array.from({ length: 60 }, (_, n) => [n * 1.5 | 0, (n * 37) % 100])); // muitos keyframes
  for (const [trilha, ks] of [[1, [[0, 0.1], [20, 0.5], [60, 0.05]]], [2, [[0, 0.3], [30, 0]]], [5, [[5, 0.02], [25, 0.4], [50, 0.2]]]]) await anima(trilha, "Volume", "Level", ks, true);
  console.log("desligado", await avisa("desligar", faz("ajusta", { trilha: 6, desliga: true })), "acelerado", await avisa("velocidade", faz("ajusta", { trilha: 11, vel: 2 })));
}

(async () => {
  await monta();
  const VID = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], AUD = [1, 2, 3, 4, 5, 6, 7], n = await faz("escolhe", { video: VID, audio: AUD });
  const antes = await foto(), origem = antes.clipes.filter((c) => c.trilha > 0), kfs = origem.reduce((t, c) => t + c.comps.reduce((u, k) => u + k[1].filter((p) => Array.isArray(p[1])).length, 0), 0);
  console.log("selecionados " + n + " | efeitos " + origem.reduce((t, c) => t + c.comps.length, 0) + " | propriedades animadas " + kfs); console.log(origem.map(seg).join(" | "));
  let t0 = Date.now(); const g = await grava("1800000000001", "layers");
  ok("grava " + g.x.layerCount + " camadas e " + g.x.audioCount + " áudios", g.x.layerCount + g.x.audioCount === origem.length, Date.now() - t0 + " ms, " + (g.x.gzBuffer.length / 1024).toFixed(0) + " KB");
  { const f = await foto(); ok("gravar não muda a timeline", mesma(f, antes), mudou(antes, f)); }
  const salto = (s) => s * S - Math.min(...origem.map((c) => Number(c.de)));

  for (const [nome, s] of [["lugar vazio", 30], ["em cima de tudo", 2.5]]) {
    await faz("agulha", { s }); const a = await foto(), r = await ponte("camadas", g.macro, LONGO);
    if (!r.ok || r.data.warnings.length) ok(nome + ": sem aviso", false, r.error || r.data.warnings.join("; "));
    const d = await foto(); console.log("  " + r.ms + " ms, trilhas V" + d.v + " A" + d.a);
    confere(nome, origem, novosDe(a, d), salto(s)); ok(nome + ": o que já estava continua igual", a.clipes.every((x) => d.clipes.some((c) => JSON.stringify(c) === JSON.stringify(x))));
    if (s === 30) { const u = await ponte("augustinus.undoLastApply", {}, LONGO); ok(nome + ": botão Desfazer tira tudo", u.ok && mesma(await foto(), a), u.error); }
    else { await faz("desfaz", { n: 1 }); ok(nome + ": um Ctrl+Z tira tudo", mesma(await foto(), a)); }
  }

  // Repetição: aplicar e desfazer muitas vezes não deixa resto nem fica mais lento
  await faz("agulha", { s: 30 }); const limpo = await foto(), tempos = []; let sujo = 0;
  const VEZES = Number(process.env.TTM_VEZES) || 12, modo = process.env.TTM_MODO;
  for (let k = 0; k < VEZES; k++) {
    const r = await ponte("camadas", g.macro, LONGO); tempos.push(r.ms); if (!r.ok || r.data.warnings.length) { sujo++; console.log("  volta " + (k + 1) + ": " + (r.error || r.data.warnings.join("; "))); }
    const botao = modo ? modo === "botao" : k % 2 === 0;
    try { if (botao) await ponte("augustinus.undoLastApply", {}, 60000); else await faz("desfaz", { n: 1 }, 60000); } catch (e) { throw new Error("travou na volta " + (k + 1) + " de " + VEZES + ", desfazendo com " + (botao ? "o botão" : "Ctrl+Z") + ". ms: " + tempos.join(" ")); }
  }
  if (process.env.TTM_SO_REPETE) { { const f = await foto(); ok(VEZES + " vezes", !sujo && mesma(f, limpo), "com aviso: " + sujo + " " + mudou(limpo, f) + " ms: " + tempos.join(" ")); } process.exit(conta.falhas ? 1 : 0); }
  { const f = await foto(); ok(VEZES + " vezes aplicar e desfazer, sem resto", !sujo && mesma(f, limpo), "com aviso: " + sujo + " " + mudou(limpo, f) + " ms: " + tempos.join(" ")); }

  // Gravar a cópia: os dados dos efeitos repetidos estão gravados só nos originais
  const r1 = await ponte("camadas", g.macro, LONGO), copia = novosDe(limpo, await foto()), cop = (audio) => [...new Set(copia.filter((c) => c.audio === audio).map((c) => c.trilha))];
  if (r1.ok) {
    await faz("escolhe", { video: cop(false), audio: cop(true) }); const sel = (await foto()).clipes.filter((c) => cop(c.audio).includes(c.trilha)), g2 = await avisa("gravar a cópia", grava("1800000000002", "layers"));
    await faz("agulha", { s: 60 }); const a = await foto(), r2 = g2 ? await ponte("camadas", g2.macro, LONGO) : { ok: false, error: "não gravou" };
    ok("cópia da cópia: entra sem aviso", r2.ok && !r2.data.warnings.length, r2.error || r2.data.warnings.join("; "));
    if (r2.ok) confere("cópia da cópia", sel, novosDe(a, await foto()), 60 * S - Math.min(...sel.map((c) => Number(c.de)))); if (r2.ok) await ponte("augustinus.undoLastApply", {}, LONGO);
    // Empilhar no mesmo lugar: uma trilha 5.1 no caminho não pode virar Nest nem cortar som
    await faz("agulha", { s: 30 }); const b = await foto(), r3 = await ponte("camadas", g.macro, LONGO); ok("empilhar duas vezes no mesmo lugar: sem aviso", r3.ok && !r3.data.warnings.length, r3.error || r3.data.warnings.join("; ")); if (r3.ok) { const d = await foto(); confere("empilhar duas vezes", origem, novosDe(b, d), salto(30)); ok("empilhar duas vezes: nada foi cortado", b.clipes.every((x) => d.clipes.some((c) => JSON.stringify(c) === JSON.stringify(x)))); await ponte("augustinus.undoLastApply", {}, LONGO); }
    await ponte("augustinus.undoLastApply", {}, LONGO);
  }
  { const f = await foto(); ok("depois das cópias, a timeline voltou ao começo", mesma(f, antes), mudou(antes, f)); }

  // Trilha travada no caminho: pula, não escreve nela
  await faz("trava", { trilha: 1, v: true }); await faz("agulha", { s: 30 }); { const a = await foto(), r = await ponte("camadas", g.macro, LONGO), d = novosDe(a, await foto()); ok("trilha travada: nada entra nela", r.ok && d.length === origem.length && d.every((c) => c.audio || c.trilha !== 1), r.error || r.data.warnings.join("; ")); if (r.ok) await ponte("augustinus.undoLastApply", {}, LONGO); } await faz("trava", { trilha: 1, v: false });

  // Nest com tudo dentro
  await faz("escolhe", { video: VID, audio: AUD }); { const ne = await grava("1800000000003", "nest"); await faz("agulha", { s: 30 }); const a = await foto(), r = await ponte("augustinus.runMacro", ne.macro, LONGO), d = await foto(), dentro = await faz("dentroDe", { arquivo: ne.macro.layerTemplate.resolvedTemplatePath, nome: "_AugLayer_tpl-1800000000003" }, LONGO); ok("Nest: entra com tudo dentro", r.ok && novosDe(a, d).length === 2 && dentro.length === origem.length, r.error || novosDe(a, d).map(seg).join(" | ")); const u = await ponte("augustinus.undoLastApply", {}, LONGO); ok("Nest: Desfazer tira tudo", u.ok && mesma(await foto(), a)); }

  // Outra sequência: vertical, 60 quadros por segundo
  await faz("abreSeq", { nome: "Vertical " + marca }); await faz("agulha", { s: 3 }); { const a = await foto(), r = await ponte("camadas", g.macro, LONGO), d = await foto(); ok("sequência vertical de 60 fps: entram separadas", r.ok && !r.data.warnings.length, r.error || r.data.warnings.join("; ")); confere("sequência vertical de 60 fps", origem, novosDe(a, d), salto(3), igualSolto); await faz("desfaz", { n: 1 }); ok("sequência vertical: um Ctrl+Z tira tudo", mesma(await foto(), a)); }
  { const e = await faz("estado"); await faz("abreSeq", { nome: "Extremo " + marca }); const f = await foto(); ok("não sobram trilhas criadas à toa", f.a <= 30 && f.v <= 40, "V" + f.v + " A" + f.a + " | sequências no projeto " + e.seqs.length); }
  console.log(conta.falhas ? conta.falhas + " FALHA(S)" : "TUDO PASSOU"); process.exit(conta.falhas ? 1 : 0);
})().catch((e) => { console.error("PAROU: " + e.stack); process.exit(1); });
