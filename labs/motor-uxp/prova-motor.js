"use strict";
// Prova do código DEFINITIVO (Motor TTM + Aquinas) no Premiere real, no projeto descartável do laboratório.
const fs = require("fs"), path = require("path"), cp = require("child_process"), crypto = require("crypto");
const { LAB, RAIZ, dorme } = require("./cliente.js"), E = require(path.join(RAIZ, "plugins/aquinas/client/shared/curve-engine.js"));
const S = 254016000000, VIDEO = path.join(LAB, "video-teste.mp4");
const C = { arranca: [0.1, 0.7, 0.2, 1], snappy: [0.8, 0, 0.2, 1], back: [0.34, 1.56, 0.64, 1], ease: [0.42, 0, 0.58, 1] }, bez = (n) => ({ type: "bezier", x1: C[n][0], y1: C[n][1], x2: C[n][2], y2: C[n][3] });
async function ponte(cmd, a, espera = 60000) {
  const id = crypto.randomUUID(), f = path.join(LAB, "ponte-pede.json"), t0 = Date.now();
  fs.writeFileSync(f + ".tmp", JSON.stringify({ id, ate: t0 + espera, cmd, a })); for (let n = 0; ; n++) try { fs.renameSync(f + ".tmp", f); break; } catch (e) { if (n > 50) throw e; await dorme(10); }
  while (Date.now() - t0 < espera) { try { const r = JSON.parse(fs.readFileSync(path.join(LAB, "ponte-resposta.json"), "utf8")); if (r.id === id) return r.r; } catch (e) {} await dorme(10); }
  throw new Error("ponte não respondeu a " + cmd);
}
const faz = async (cmd, a, e) => { const r = await ponte(cmd, a, e); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.data; };
let falhas = 0; const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x !== undefined ? "  → " + x : "")); };
const num = (v, k) => (Array.isArray(v) ? v[k] : v), tempos = (a, b) => Array.from({ length: 41 }, (_, i) => String(Number(a) + Math.round(((Number(b) - Number(a)) * (i + 0.5)) / 41)));
const pct = (x) => (x * 100).toFixed(4) + "%";
async function ops(filtro, curva) { // trechos como o painel monta, a partir da seleção
  const d = await faz("aquinas.inspectSelectedClips"), out = [];
  d.clips.forEach((c, ci) => c.properties.forEach((p) => { for (let i = 0; i < p.keys.length - 1; i++) { const o = { clipUid: c.clipUid, compIndex: p.compIndex, compMatchName: p.compMatchName, compDisplayName: p.compDisplayName, propIndex: p.propIndex, propDisplayName: p.propDisplayName, startSec: p.keys[i].timeSec, endSec: p.keys[i + 1].timeSec, startTicks: p.keys[i].ticks, endTicks: p.keys[i + 1].ticks, startValue: p.keys[i].value, endValue: p.keys[i + 1].value, curve: curva }; if (filtro(p, i, ci)) out.push(o); } }));
  return out;
}
async function mede(alvo, a, b, curva, eixo = 0) {
  const t = tempos(a, b), r = await faz("le", { ...alvo, t }), k = Object.fromEntries(r.ks), v0 = num(k[a], eixo), v1 = num(k[b], eixo);
  return { n: r.ks.length, e: Math.max(...r.v.map((v, i) => Math.abs(num(v, eixo) - (v0 + (v1 - v0) * E.evaluateCurve(curva, (i + 0.5) / 41))) / Math.abs(v1 - v0))) };
}
const igual = (x, y, tol) => x.v.every((v, i) => [0, 1].every((k) => num(v, k) === undefined || Math.abs(num(v, k) - num(y.v[i], k)) <= tol));

module.exports = { ponte };
if (require.main === module) (async () => {
  if (process.argv[2] === "--salva") { console.log("salvo", await faz("salva", {}, 15000)); return; }
  if (!fs.existsSync(VIDEO)) cp.execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30000/1001:d=12", "-pix_fmt", "yuv420p", VIDEO]);
  console.log(await faz("monta", { video: VIDEO, nomeVideo: path.basename(VIDEO), nome: "TTM prova " + Date.now().toString(36), clipes: 6 }));
  const comps = await faz("efeitos", { clipe: 0 }); console.log(comps.map((c) => c.match + ": " + c.props.join(", ")).join("\n"));
  const mo = comps.findIndex((c) => c.match === "AE.ADBE Motion"), op = comps.findIndex((c) => c.match === "AE.ADBE Opacity"), F = (q) => Math.round(q * 30) * 8475667200, e0 = await faz("estado");
  const aplica = async (o, nome) => { const r = await ponte("exato", { ops: o, nome }); return r; };
  const poe = async (clipe, nome) => { const a = (await faz("efeitos", { clipe })).map((c) => c.match), d = await faz("efeito", { clipe, nome }); let i = d.findIndex((c, n) => c.match !== a[n]); if (i < 0) i = d.length - 1; return { cs: d, ci: i }; };
  // 1. Vídeo comum, 4 keyframes: só o trecho do meio
  await faz("anima", { clipe: 0, comp: mo, prop: 1, ks: [[F(1), 100], [F(2), 160], [F(4), 120], [F(5), 200]], tipo: 5 }); await faz("seleciona", { clipes: [0] });
  const alvo = { clipe: 0, comp: mo, prop: 1 }, k = (await faz("le", alvo)).ks.map((x) => x[0]), t1 = tempos(k[0], k[1]), t3 = tempos(k[2], k[3]), a1 = await faz("le", { ...alvo, t: t1 }), a3 = await faz("le", { ...alvo, t: t3 }), tudo = await faz("le", { ...alvo, t: tempos(k[0], k[3]) });
  let r = await aplica(await ops((p, i) => p.propIndex === 1 && i === 1, bez("arranca")), "Arranca"); ok("vídeo comum, trecho do meio", r.ok && r.data.appliedSpans === 1, JSON.stringify(r.ok ? { ms: r.ms, erros: r.data.errors } : r));
  if (!r.ok) throw new Error("sem isso não adianta seguir");
  let m = await mede(alvo, k[1], k[2], bez("arranca")); ok("  curva igual ao desenho, 4 keyframes", m.n === 4 && m.e < 0.001, m.n + ", " + pct(m.e));
  ok("  vizinhos iguais", igual(await faz("le", { ...alvo, t: t1 }), a1, 0.05) && igual(await faz("le", { ...alvo, t: t3 }), a3, 0.05));
  let e1 = await faz("estado"); ok("  nada sobrou, mesma sequência e seleção", e1.raiz.join() === e0.raiz.join() && e1.seqs.join() === e0.seqs.join() && e1.ativa === e0.ativa && e1.sel === 1, e1.raiz.join(", "));
  await faz("desfaz", { n: 1 }); ok("  UM Ctrl+Z volta tudo", igual(await faz("le", { ...alvo, t: tempos(k[0], k[3]) }), tudo, 1e-6));
  r = await ponte("exatoDesfaz"); ok("  desfazer do Aquinas percebe que já voltou", r.ok && r.data.alreadyUndone, JSON.stringify(r).slice(0, 160));
  await aplica(await ops((p, i) => p.propIndex === 1 && i === 1, bez("back")), "Back"); r = await ponte("exatoDesfaz"); ok("  desfazer do Aquinas devolve as alças", r.ok && igual(await faz("le", { ...alvo, t: tempos(k[0], k[3]) }), tudo, 1e-4), JSON.stringify(r).slice(0, 160));
  // 2. Velocidade alterada
  for (const [c, v] of [[1, 2], [2, 0.5]]) {
    console.log("velocidade", await faz("velocidade", { clipe: c, v })); await faz("anima", { clipe: c, comp: mo, prop: 1, ks: [[F(1), 100], [F(2.5), 180]] }); await faz("seleciona", { clipes: [c] });
    r = await aplica(await ops((p) => p.propIndex === 1, bez("snappy")), "Snappy"); const kk = (await faz("le", { ...alvo, clipe: c })).ks.map((x) => x[0]); m = await mede({ ...alvo, clipe: c }, kk[0], kk[1], bez("snappy")); ok("clipe a " + v * 100 + "%", r.ok && r.data.appliedSpans === 1 && m.e < 0.001, (r.error || r.data.errors.join()) + " " + pct(m.e));
  }
  // 3. Posição: reta e caminho curvo
  await faz("anima", { clipe: 3, comp: mo, prop: 0, ks: [[F(1), [0.2, 0.3]], [F(2), [0.8, 0.7]]] }); await faz("seleciona", { clipes: [3] });
  r = await aplica(await ops((p) => p.propIndex === 0, bez("arranca")), "Posição"); const P = { clipe: 3, comp: mo, prop: 0 }, kp = (await faz("le", P)).ks.map((x) => x[0]), mx = await mede(P, kp[0], kp[1], bez("arranca"), 0), my = await mede(P, kp[0], kp[1], bez("arranca"), 1); ok("Posição reta", r.ok && r.data.appliedSpans === 1 && mx.e < 0.001 && my.e < 0.001, (r.error || r.data.errors.join()) + pct(Math.max(mx.e, my.e)));
  await faz("anima", { clipe: 3, comp: mo, prop: 0, ks: [[F(3), [0.3, 0.9]], [F(4), [0.6, 0.2]]] }); const pa = await faz("le", { ...P, t: tempos(kp[0], String(Number(kp[0]) + F(3))) });
  r = await aplica(await ops((p, i) => p.propIndex === 0 && i === 2, bez("snappy")), "Posição 2"); const pb = await faz("le", { ...P, t: tempos(kp[0], String(Number(kp[0]) + F(3))) }); console.log("4 posições em zigue-zague:", JSON.stringify(r.ok ? { aplicou: r.data.appliedSpans, erros: r.data.errors } : r));
  ok("Posição em zigue-zague: aplicou certo ou recusou sem mudar", r.ok && (r.data.appliedSpans === 1 || igual(pa, pb, 1e-9)));
  // 4. Dois Transform iguais, Opacidade com sobra cortada, várias propriedades e clipes de uma vez
  await faz("efeito", { clipe: 4, nome: "Transform" }); const ce = await faz("efeito", { clipe: 4, nome: "Transform" }), tr = ce.map((c, i) => (/^AE\.ADBE Geometry/.test(c.match) ? i : -1)).filter((i) => i >= 0); ok("dois Transform no clipe", tr.length === 2, tr.join());
  const rot = ce[tr[1]].props.findIndex((n) => /^Rota/.test(n)), pt = ce[tr[1]].props.findIndex((n) => /^Posi/.test(n));
  await faz("anima", { clipe: 4, comp: tr[0], prop: rot, ks: [[F(1), 0], [F(2), 30]] }); await faz("anima", { clipe: 4, comp: tr[1], prop: rot, ks: [[F(1), 0], [F(2), 90]] }); await faz("anima", { clipe: 4, comp: tr[1], prop: pt, ks: [[F(1), [0.3, 0.3]], [F(2), [0.7, 0.6]]] }); await faz("anima", { clipe: 4, comp: op, prop: 0, ks: [[F(1), 0], [F(2), 100]] });
  const R0 = { clipe: 4, comp: tr[0], prop: rot }, R1 = { clipe: 4, comp: tr[1], prop: rot }, q0 = await faz("le", { ...R0, t: t1 }); await faz("seleciona", { clipes: [4] });
  r = await aplica(await ops((p) => p.compIndex === tr[1] || p.compIndex === op, bez("back")), "Tudo"); const kr = (await faz("le", R1)).ks.map((x) => x[0]); m = await mede(R1, kr[0], kr[1], bez("back"));
  ok("segundo Transform + Posição dele + Opacidade juntos", r.ok && r.data.appliedSpans === 2 && /passar do ponto/.test(r.data.errors.join()) && r.data.limited && m.e < 0.001, JSON.stringify(r.ok ? { ms: r.ms, n: r.data.appliedSpans, cortou: r.data.limited, erros: r.data.errors } : r) + " " + pct(m.e)); r = await aplica(await ops((p) => p.compIndex === tr[1] && p.propIndex === pt, bez("snappy")), "Posição do Transform"); { const A = { clipe: 4, comp: tr[1], prop: pt }, kq = (await faz("le", A)).ks.map((x) => x[0]); m = await mede(A, kq[0], kq[1], bez("snappy")); ok("  Posição do segundo Transform", r.ok && r.data.appliedSpans === 1 && m.e < 0.001, pct(m.e)); }
  ok("  primeiro Transform intacto", igual(await faz("le", { ...R0, t: t1 }), q0, 0));
  // 4b. Lumetri e plugin de terceiros: tipos de número diferentes
  for (const [nome, re, v] of [["Lumetri Color", /^(Exposure|Contrast|Exposição|Contraste)$/, [0, 1.5]], ["Gaussian Blur", /blur|desfoque|amount|radius/i, [0, 40]]]) {
    const { cs, ci } = await poe(0, nome), i = cs[ci].props.findIndex((n) => re.test(n)); console.log(nome + ":", cs[ci].match, cs[ci].props.slice(0, 14).join(", "));
    if (i < 0 || ci < 2) { console.log("PULOU   " + nome); continue; }
    const A = { clipe: 0, comp: ci, prop: i }; await faz("anima", { ...A, ks: [[F(1), v[0]], [F(2), v[1]]] }); await faz("seleciona", { clipes: [0] });
    r = await aplica(await ops((p) => p.compIndex === ci && p.propIndex === i, bez("snappy")), nome); const ka = (await faz("le", A)).ks.map((x) => x[0]); m = await mede(A, ka[0], ka[ka.length - 1], bez("snappy")); const recusou = r.ok && r.data.appliedSpans === 0;
    ok(nome + " (" + cs[ci].props[i] + ")", r.ok && (recusou || m.e < 0.001), recusou ? "recusou: " + r.data.errors.join() : (r.error || "") + pct(m.e) + " " + r.ms + " ms");
  }
  // 5. Desfoque (número simples) e trecho já preenchido com keyframes pelo Aquinas
  const { cs: cb, ci: bl } = await poe(5, "Lens Flare"), bp = cb[bl].props.findIndex((n) => /brightness|brilho/i.test(n)); console.log("desfoque:", cb[bl].match, cb[bl].props.join(", ")); await faz("anima", { clipe: 5, comp: bl, prop: bp, ks: [[F(1), 0], [F(2), 50]] }); await faz("seleciona", { clipes: [5] });
  r = await aplica(await ops((p) => p.compIndex === bl, bez("ease")), "Desfoque"); const B = { clipe: 5, comp: bl, prop: bp }, kb = (await faz("le", B)).ks.map((x) => x[0]); m = await mede(B, kb[0], kb[1], bez("ease")); ok("Lens Flare (brilho)", r.ok && r.data.appliedSpans === 1 && m.e < 0.001, (r.error || r.data.errors.join()) + " " + pct(m.e) + " " + r.ms + " ms");
  const h0 = (await faz("estado")).hist; await faz("anima", { clipe: 5, comp: mo, prop: 1, ks: [[F(1), 100], [F(3), 200]] }); let o = await ops((p) => p.compIndex === mo && p.propIndex === 1, null); const bk = E.bakeSpanKeyframes(o[0], { type: "bounce", direction: "out", bounces: 3, decay: 0.45 }, { fps: 30000 / 1001, timebaseTicks: 8475667200, density: "1frame", maxKeys: 600 });
  await faz("aquinas.applyBakedSpans", { operations: [{ ...o[0], mode: "smart_bake", keys: bk.keys }], undoLabel: "x" }); const Z = { clipe: 5, comp: mo, prop: 1 }, z = (await faz("le", Z)).ks; r = await aplica([{ ...o[0], curve: bez("back") }], "Por cima do bake"); m = await mede(Z, z[0][0], z[z.length - 1][0], bez("back"));
  ok("trecho com " + z.length + " keyframes vira 2", r.ok && m.n === 2 && m.e < 0.001, (r.error || r.data.errors.join()) + " " + m.n + ", " + pct(m.e));
  // 6. Vários clipes numa ação só
  for (let c = 0; c < 6; c++) await faz("anima", { clipe: c, comp: mo, prop: 4, ks: [[F(1), 0], [F(2), 45], [F(3), -20]] }); await faz("seleciona", { clipes: [0, 1, 2, 3, 4, 5] }); r = await aplica(await ops((p) => p.compIndex === mo && p.propIndex === 4, bez("arranca")), "Seis clipes"); ok("6 clipes, 12 trechos, uma ação", r.ok && r.data.appliedSpans === 12, JSON.stringify(r.ok ? { ms: r.ms, erros: r.data.errors } : r));
  await faz("desfaz", { n: 1 }); m = await mede({ clipe: 3, comp: mo, prop: 4 }, ...(await faz("le", { clipe: 3, comp: mo, prop: 4 })).ks.map((x) => x[0]).slice(0, 2), { type: "linear" }); ok("  UM Ctrl+Z volta os 6", m.e < 1e-6, pct(m.e));
  // 7. Repetição e tempo
  const ms = []; for (let i = 0; i < 15; i++) { r = await aplica(await ops((p) => p.compIndex === mo && p.propIndex === 4, bez(i % 2 ? "snappy" : "back")), "Repete"); if (!r.ok || r.data.appliedSpans !== 12) { ok("repetição " + i, false, JSON.stringify(r).slice(0, 200)); break; } ms.push(r.ms); } ms.sort((x, y) => x - y); ok("15 repetições de 12 trechos", ms.length === 15, "mediana " + ms[7] + " ms, pior " + ms[14] + " ms");
  e1 = await faz("estado"); ok("projeto limpo no fim", e1.raiz.join() === e0.raiz.join() && e1.seqs.join() === e0.seqs.join() && e1.ativa === e0.ativa, e1.raiz.join(", ")); await faz("salva");
  console.log(falhas ? falhas + " FALHA(S)" : "TUDO PASSOU");
})().catch((e) => { console.error("PAROU", e.message); process.exit(1); });
