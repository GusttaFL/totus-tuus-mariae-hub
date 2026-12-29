"use strict";
// Prova dos presets do Augustinus no Premiere real: aplica cada preset com curva do usuário (só leitura) no projeto descartável,
// mede a animação e compara com as alças salvas no preset. Rodar: prova-motor.ps1 -Prova prova-augustinus.js
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const { LAB, RAIZ } = require("./cliente.js"), { ponte } = require("./prova-motor.js");
const core = require(path.join(RAIZ, "packages/core-bridge")), curve = require(path.join(RAIZ, "packages/core-bridge/motor-curve"));
const VIDEO = path.join(LAB, "video-teste.mp4"), S = 254016000000;
const faz = async (cmd, a, e) => { const r = await ponte(cmd, a, e); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.data; };
let falhas = 0; const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x !== undefined ? "  → " + x : "")); };
const dist = (a, b) => (Array.isArray(a) ? Math.hypot(b[0] - a[0], b[1] - a[1]) : b - a);
function presets() {
  const docs = path.join(process.env.USERPROFILE, "Documents", "Adobe", "Premiere Pro"), out = [];
  (function anda(d, n) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory() && n < 3) anda(p, n + 1); else if (/^Effect Presets and Custom Items\.prfpset$/i.test(e.name)) out.push(p); } })(docs, 0);
  return core.parsePrfpset(fs.readFileSync(out[0], "utf8"));
}
// Regra medida no Premiere: trecho com as duas pontas lineares é reto; com uma curva, valem as alças guardadas
const temCurva = (q) => q.keyframes.some((k, i) => { const n = q.keyframes[i + 1]; if (!n || k.interpolation === 4 || (!k.interpolation && !n.interpolation)) return false; const m = dist(k.value, n.value) / (n.timeSec - k.timeSec), t = Math.max(Math.abs(m), Math.abs(k.outTangentY), Math.abs(n.inTangentY)) * 0.002; return Math.abs(k.outTangentY - m) > t || Math.abs(n.inTangentY - m) > t; });
/** Pior erro da animação do clipe contra as alças do preset, em relação ao tamanho do movimento. */
async function mede(alvo, q) {
  const ks = (await faz("le", alvo)).ks, t = [], quer = [];
  if (ks.length !== q.keyframes.length) return { e: Infinity, n: ks.length };
  for (let i = 0; i < ks.length - 1; i++) {
    const a = q.keyframes[i], b = q.keyframes[i + 1], sec = (Number(ks[i + 1][0]) - Number(ks[i][0])) / S, f = (b.timeSec - a.timeSec) / sec, ponto = Array.isArray(a.value), d = dist(a.value, b.value), reto = !a.interpolation && !b.interpolation, m = d / sec;
    for (let k = 0; k < 40; k++) {
      const u = (k + 0.5) / 40, r = curve.evalSegment(ponto ? 0 : a.value, ponto ? d : b.value, sec, { v: reto ? m : a.outTangentY * f, x: a.outTangentX }, { v: reto ? m : b.inTangentY * f, x: b.inTangentX }, u);
      t.push(String(Number(ks[i][0]) + Math.round((Number(ks[i + 1][0]) - Number(ks[i][0])) * u)));
      quer.push(ponto ? a.value.map((v, x) => v + (b.value[x] - v) * (d ? r / d : 0)) : r);
    }
  }
  const v = (await faz("le", { ...alvo, t })).v, tam = Math.max(...q.keyframes.map((k) => Math.abs(dist(q.keyframes[0].value, k.value))), 1e-9);
  // O efeito tem limites (desfoque não fica negativo, opacidade não passa de 100): ali a curva é cortada, como no Premiere
  const nums = q.keyframes.map((k) => k.value), lo = Math.min(...nums), hi = Math.max(...nums); let cortou = false;
  const e = Math.max(...v.map((x, i) => { if ((quer[i] < lo && Math.abs(x - lo) < 1e-4) || (quer[i] > hi && Math.abs(x - hi) < 1e-4)) { cortou = true; return 0; } return Math.abs(dist(x, quer[i])) / tam; }));
  return { n: ks.length, e, cortou };
}
(async () => {
  console.log(await faz("monta", { video: VIDEO, nomeVideo: path.basename(VIDEO), nome: "TTM presets " + Date.now().toString(36), clipes: 3 }));
  await faz("seleciona", { clipes: [0] });
  const e0 = await faz("estado"), ms = [];
  // Efeitos e valores do clipe. O nome não entra: muda com Uniform Scale
  const foto = async () => { const cs = await faz("efeitos", { clipe: 0 }), o = []; for (let i = 0; i < cs.length; i++) o.push([cs[i].match, (await faz("valores", { clipe: 0, comp: i })).map((x) => x.slice(1))]); return JSON.stringify(o); };
  let limpo = await foto();
  let brilin = null;
  for (const p of presets()) {
    const curvos = p.components.flatMap((c) => c.params.filter((q) => c.mediaType !== "audio" && q.keyframes.length > 1 && temCurva(q)).map((q) => ({ c, q })));
    if (!curvos.length) continue;
    const r = await ponte("preset", p); if (!r.ok) { ok(p.name, false, r.error); continue; }
    ms.push(r.ms);
    const comps = await faz("efeitos", { clipe: 0 }), erros = [];
    for (const { c, q } of curvos) {
      const iguais = comps.map((x, i) => (x.match === c.matchName ? i : -1)).filter((i) => i >= 0), ordem = p.components.filter((x) => x.matchName === c.matchName).indexOf(c), m = await mede({ clipe: 0, comp: iguais[ordem], prop: q.propIndex }, q);
      erros.push(q.name + " " + (m.e * 100).toFixed(4) + "% (" + m.n + " kf" + (m.cortou ? ", limite do efeito" : "") + ")"); if (!(m.e < 0.002)) erros.ruim = true;
    }
    const dentro = p.components.filter((c) => !c.transitionDurationSec && !/^AE\.ADBE (Motion|Opacity)$/.test(c.matchName)).map((c) => c.matchName).join(), noClipe = comps.slice(2).map((c) => c.match).join();
    if (dentro !== noClipe) { erros.ruim = true; erros.push("ORDEM " + noClipe + " em vez de " + dentro); }
    ok(p.name + " [" + p.anchorMode + "]", !erros.ruim && !r.data.curvas.failed.length, r.ms + " ms | " + erros.join(", ") + (r.data.warnings.concat(r.data.curvas.warnings).length ? " | avisos: " + r.data.warnings.concat(r.data.curvas.warnings).join("; ") : ""));
    if (/^BRILIN/.test(p.name)) {
      brilin = p; const cap = await faz("captura"), cc = cap.components.filter((c) => c.matchName === p.components[0].matchName);
      const pares = p.components.map((c, i) => { const a = c.params[0].keyframes, b = cc[i].params[0].keyframes, f = (a[1].timeSec - a[0].timeSec) / (b[1].offsetFromIn - b[0].offsetFromIn); return [[a[0].outTangentY * f, b[0].outTangentY], [a[0].outTangentX, b[0].outTangentX], [a[1].inTangentY * f, b[1].inTangentY], [a[1].inTangentX, b[1].inTangentX]]; });
      ok("  salvar do clipe recupera as alças", pares.flat().every(([x, y]) => Math.abs(x - y) < 0.02 * Math.max(1, Math.abs(x))), JSON.stringify(pares.map((q) => q.map((z) => z.map((v) => Number(v.toFixed(3)))))));
      await faz("salva"); let xml = fs.readFileSync(path.join(LAB, "projetos", "TTM Motor Lab.prproj")); if (xml[0] === 0x1f) xml = zlib.gunzipSync(xml);
      console.log("  gravado no .prproj:", (xml.toString("utf8").match(/<Keyframes>\d+,100\.,[^<]*;\d+,0\.,[^<]*<\/Keyframes>/g) || []).slice(0, 4).join("\n    "));
    }
    const u = await faz("augustinus.undoLastApply"), fim = await foto(); if (fim !== limpo) { ok("  desfazer do Augustinus limpa tudo", false, JSON.stringify(u) + "\n    " + limpo + "\n    " + fim); limpo = fim; }
  }
  // Uso real: desfazer em todos os outros presets, vários clipes, clipe acelerado e macro com Camada de Ajuste
  let outros = 0; for (const p of presets()) { if (!p.components.some((c) => c.mediaType === "video" && !c.transitionDurationSec) || p.components.some((c) => c.params.some((q) => q.keyframes.length > 1 && temCurva(q)))) continue; const r = await ponte("preset", p); outros++; if (!r.ok) { console.log("  " + p.name + ": " + r.error); continue; } const u = await faz("augustinus.undoLastApply"), fim = await foto(); if (fim !== limpo) { ok("desfazer " + p.name, false, JSON.stringify(u) + "\n    " + limpo + "\n    " + fim); limpo = fim; } }
  console.log(outros + " presets sem curva aplicados e desfeitos");
  if (brilin) {
    const c0 = brilin.components[0], q = [c0.params[0], brilin.components[1].params[0]], confere = async (nome, clipe, trilha) => { const cs = await faz("efeitos", { clipe, trilha }), is = cs.map((x, i) => (x.match === c0.matchName ? i : -1)).filter((i) => i >= 0), e = []; /* os novos são os primeiros */ for (let n = 0; n < 2; n++) e.push((await mede({ clipe, trilha, comp: is[n], prop: 0 }, q[n])).e); ok(nome, e.every((x) => x < 0.002), e.map((x) => (x * 100).toFixed(4) + "%").join(", ")); };
    // Clipe que já tinha efeitos do usuário: eles não podem mudar nem sumir no desfazer
    await faz("seleciona", { clipes: [0] }); await faz("efeito", { clipe: 0, nome: "Brightness & Contrast" }); await faz("anima", { clipe: 0, comp: 2, prop: 1, ks: [[8475667200 * 30, 11], [8475667200 * 60, 22]] }); await faz("efeito", { clipe: 0, nome: "Gaussian Blur" });
    const antigos = await foto(); await ponte("preset", brilin); await ponte("preset", brilin); const cheio = JSON.parse(await foto()); ok("efeitos antigos do clipe intactos após 2 presets", JSON.stringify([...cheio.slice(0, 2), ...cheio.slice(6)]) === antigos, cheio.length + " efeitos");
    await faz("augustinus.undoLastApply"); await faz("augustinus.undoLastApply"); ok("  desfazer 2 vezes devolve o clipe como estava", (await foto()) === antigos); await faz("desfaz", { n: 0 });
    await faz("velocidade", { clipe: 1, v: 2 }); await faz("seleciona", { clipes: [0, 1, 2] }); let r = await ponte("preset", brilin); ok("3 clipes de uma vez", r.ok && r.data.curvas.applied === 6, r.ms + " ms " + JSON.stringify(r.data && r.data.curvas)); for (const c of [0, 1, 2]) await confere("  clipe " + c + (c === 1 ? " (200%)" : ""), c, 0);
    r = await ponte("preset", brilin); ok("mesmo preset de novo, por cima", r.ok && r.data.curvas.applied === 6, r.ms + " ms"); await confere("  segunda aplicação", 0, 0); await faz("augustinus.undoLastApply"); await confere("  desfazer a segunda não mexe na primeira", 0, 0); await faz("augustinus.undoLastApply");
    await faz("seleciona", { clipes: [2] }); r = await ponte("preset", { name: "Macro", targetMode: "adjustment", steps: [{ id: "1", type: "applyPreset", name: brilin.name, enabled: true, preset: brilin }], adjustment: { durationMode: "clip", align: "clip_start", scope: "span_selection" } });
    ok("macro com Camada de Ajuste", r.ok && r.data.curvas.applied === 2, r.ms + " ms " + JSON.stringify(r.ok ? { avisos: r.data.warnings, curvas: r.data.curvas } : r)); await confere("  curva na camada", 0, 1); console.log("  desfazer:", JSON.stringify(await faz("augustinus.undoLastApply"))); await faz("seleciona", { clipes: [0] });
  }
  // O que o Premiere grava quando o script só pede o tipo Bézier (sem o motor)
  if (brilin) { await faz("augustinus.applyPreset", { ...brilin, name: "sem motor" }); const cs = await faz("efeitos", { clipe: 0 }), i = cs.findIndex((c) => c.match === brilin.components[0].matchName), A = { clipe: 0, comp: i, prop: 0 }, k = (await faz("le", A)).ks.map((x) => Number(x[0])); console.log("sem o motor, a 25/50/75%:", (await faz("le", { ...A, t: [0.25, 0.5, 0.75].map((u) => String(Math.round(k[0] + (k[1] - k[0]) * u))) })).v.join(", ")); await faz("augustinus.undoLastApply"); }
  const e1 = await faz("estado"); ok("nada sobrou no projeto", e1.raiz.join() === e0.raiz.join() && e1.seqs.join() === e0.seqs.join() && e1.ativa === e0.ativa, e1.raiz.join(", "));
  ms.sort((a, b) => a - b); console.log("tempo: mediana " + ms[ms.length >> 1] + " ms, pior " + ms[ms.length - 1] + " ms");
  await faz("salva"); console.log(falhas ? falhas + " FALHA(S)" : "TUDO PASSOU"); process.exitCode = falhas ? 1 : 0;
})().catch((e) => { console.error("PAROU", e.message); process.exit(1); });
