"use strict";
// Prova do Acutis no Premiere real: monta casos no projeto descartável, confere a conta contra a imagem exportada e mede se algo saiu do lugar.
// Rodar: prova.ps1 (Premiere fechado). Com o projeto de teste aberto: node prova.js [parte...]
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { MIDIA, MARCAS, PASTA, cria, centros } = require("./midia.js");
const LAB = path.resolve(__dirname, "../../tmp/acutis-lab"), TK = 254016000000, dorme = (ms) => new Promise((r) => setTimeout(r, ms));
async function ponte(cmd, a, espera = 120000) {
  const id = crypto.randomUUID(), f = path.join(LAB, "pede.json"), t0 = Date.now();
  fs.writeFileSync(f + ".tmp", JSON.stringify({ id, ate: t0 + espera, cmd, a }));
  for (let n = 0; ; n++) try { fs.renameSync(f + ".tmp", f); break; } catch (e) { if (n > 50) throw e; await dorme(10); }
  while (Date.now() - t0 < espera) { try { const r = JSON.parse(fs.readFileSync(path.join(LAB, "resposta.json"), "utf8")); if (r.id === id) return r.r; } catch (e) {} await dorme(10); }
  throw new Error("a ponte não respondeu a " + cmd);
}
const faz = async (cmd, a) => { const r = await ponte(cmd, a); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.data; };
const act = (fn, args) => faz("act", { fn, args: { useCrop: true, nest: true, target: "both", mode: "keep", reference: fn === "align" ? "frame" : "clip", ...args } });
let passou = 0, falhou = 0;
const ok = (n, c, x) => { c ? passou++ : falhou++; console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x !== undefined ? "  → " + x : "")); return c; };
const par = (s) => (s ? String(s).split("/").map(Number).reduce((a, b) => a / b) : 1), px = (n) => [MIDIA[n][0] * par(MIDIA[n][2]), MIDIA[n][1]];
const nome = (s) => s + " " + Date.now().toString(36);

// ---- renderizador à parte: só usa o que o Premiere devolve
const M = { pos: 0, scale: 1, width: 2, uniform: 3, rot: 4, anchor: 5 }, T = { anchor: 0, pos: 1, uniform: 2, scale: 3, width: 4, skew: 5, rot: 7 };
function estagio(ps, i, f, size, tela) {
  const at = (n) => (ps[n].length > 1 ? ps[n][f] : ps[n][0]), rad = at(i.rot) * Math.PI / 180, sy = at(i.scale) / 100, sx = at(i.uniform) ? sy : at(i.width) / 100, A = at(i.anchor), P = at(i.pos), ax = i.skew ? -at(i.skew + 1) * Math.PI / 180 : 0, tan = i.skew ? Math.tan(at(i.skew) * Math.PI / 180) : 0;
  return ([x, y]) => { const dx = (x - A[0] * size[0]) * sx, dy = (y - A[1] * size[1]) * sy, u = [dx * Math.cos(rad) - dy * Math.sin(rad), dx * Math.sin(rad) + dy * Math.cos(rad)], k = (u[0] * Math.cos(ax) + u[1] * Math.sin(ax)) * tan; return [P[0] * tela[0] + u[0] - k * Math.sin(ax), P[1] * tela[1] + u[1] + k * Math.cos(ax)]; };
}
function naTela(c, am, f, p) {
  for (let n = am.length - 1; n > 1; n--) {
    if (/Geometry/.test(am[n].match)) p = estagio(am[n].props, T, f, c.px, c.px)(p);
    else if (/Horizontal Flip/.test(am[n].match)) p = [c.px[0] - p[0], p[1]];
    else if (/Vertical Flip/.test(am[n].match)) p = [p[0], c.px[1] - p[1]];
  }
  return estagio(am[1].props, M, f, c.px, c.tela)(p);
}
const cantos = (c, am, f) => [[0, 0], [c.px[0], 0], c.px, [0, c.px[1]]].map((p) => naTela(c, am, f, p));
const pior = (c, a, b, n) => { let w = 0; for (let f = 0; f < n; f++) { const p = cantos(c, a, f), q = cantos(c, b, f); p.forEach((v, i) => { w = Math.max(w, Math.hypot(v[0] - q[i][0], v[1] - q[i][1])); }); } return w; };
/** Instante da mídia de cada quadro da timeline. */
function quadros(c, n) { const v = c.vel || 1; return Array.from({ length: n }, (_, f) => c.inv ? c.midia * TK - Number(c.info.dentro) * v - c.tb - f * c.tb * v : Number(c.info.dentro) * v + f * c.tb * v); }

let nFoto = 0;
async function foto(c, f) {
  const base = path.join(LAB, "fotos", "f" + String(++nFoto).padStart(3, "0"));
  for (const x of [base, base + ".png", base + ".png.png"]) fs.rmSync(x, { force: true });
  await faz("foto", { seq: c.seq, t: Number(c.info.ini) + f * c.tb, arquivo: base });
  const alvo = base + ".png"; let tam = -1;
  for (let n = 0; n < 200; n++) { await dorme(50); const t = fs.existsSync(alvo) ? fs.statSync(alvo).size : 0; if (t > 0 && t === tam) break; tam = t; }
  const r = centros(alvo), kx = c.tela[0] / r.w, ky = c.tela[1] / r.h, o = {};
  for (const k in r.cores) if (r.cores[k].inteiro) o[k] = [r.cores[k].p[0] * kx, r.cores[k].p[1] * ky];
  return o;
}
/** Distância entre onde a conta diz que a cor está e onde ela aparece na foto. */
function confereFoto(c, am, f, vista) { let w = 0, n = 0; for (const k in vista) { const q = (c.marcas || MARCAS)[k]; if (!q) continue; const e = naTela(c, am, f, [q[0] * c.px[0], q[1] * c.px[1]]); w = Math.max(w, Math.hypot(e[0] - vista[k][0], e[1] - vista[k][1])); n++; } return { w, n }; }
const andou = (a, b) => { let w = 0, n = 0; for (const k in a) if (b[k]) { w = Math.max(w, Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1])); n++; } return { w, n }; };

/** Sequência nova. t = [largura, altura, par, fps]. */
async function sequencia(rotulo, t, item, zero) {
  const n = nome(rotulo), r = await faz("sequencia", { nome: n, item: item || "hd.mp4", w: t[0], h: t[1], par: t[2], fps: t[3], zero });
  return { nome: n, tela: [r.w * par(r.par === undefined ? 1 : String(r.par).replace(",", ".").replace(":", "/")), r.h], tb: Number(r.tb), lido: r };
}
async function clipe(s, o) { // o: item | nest (sequência), t, dentro, dur, trilha
  const info = await faz("poe", { seq: s.nome, item: o.item, nest: o.nest && o.nest.nome, t: o.t || 0, dentro: o.dentro, dur: o.dur || 2, trilha: o.trilha || 0 });
  return { seq: s.nome, trilha: o.trilha || 0, n: info.n, info, tela: s.tela, tb: s.tb, px: o.nest ? o.nest.tela : px(o.item), midia: o.item ? MIDIA[o.item][3] || 5 : 0 };
}
const onde = (c) => ({ seq: c.seq, trilha: c.trilha, n: c.n });
const muda = (c, comp, v) => faz("muda", { ...onde(c), comp, v });
const amostra = (c, n) => faz("amostra", { ...onde(c), t: quadros(c, n) });
const anima = (c, comp, prop, ks) => faz("anima", { ...onde(c), comp, prop, ks: ks.slice().sort((a, b) => a[0] - b[0]) });
const seleciona = (cs, f = 0) => faz("seleciona", { seq: cs[0].seq, quais: cs.map((c) => [c.trilha, c.n]), cabeca: Number(cs[0].info.ini) + f * cs[0].tb });

/** O teste principal: a conta bate com a foto, a ação não tira nada do lugar, e desfazer e refazer também não. */
async function naoSaiDoLugar(rotulo, c, args, { n = 1, fotos = [0], tol = 0.5, vista = 1.5 } = {}) {
  await seleciona([c], fotos[0]);
  const antes = await amostra(c, n), f0 = {};
  for (const f of fotos) { f0[f] = await foto(c, f); const e = confereFoto(c, antes, f, f0[f]); ok(rotulo + ": conta x foto, quadro " + f, e.n === 0 || e.w < vista * Math.max(1, c.tela[0] / 1920), e.w.toFixed(2) + " px em " + e.n + " marcas"); }
  await seleciona([c], fotos[0]);
  const t0 = Date.now(), r = await ponte("act", { fn: "moveAnchor", args: { useCrop: true, nest: true, target: "both", mode: "keep", reference: "clip", ...args } });
  if (!ok(rotulo + ": aceitou", r.ok && !(r.data.errors || []).length, r.error || (r.data.errors || []).join() || Date.now() - t0 + " ms, " + (r.data.bakedKeys || 0) + " keyframes" + (r.data.motor ? ", motor " + r.data.motor + " " + r.data.motorError : "") + (r.data.warnings.length ? ", avisos " + r.data.warnings : ""))) return r;
  const depois = await amostra(c, n), e = pior(c, antes, depois, n);
  ok(rotulo + ": imagem no lugar", e < tol, e.toFixed(3) + " px, anchor " + JSON.stringify(depois[1].props[5][0]));
  for (const f of fotos) { const q = andou(f0[f], await foto(c, f)); ok(rotulo + ": foto igual, quadro " + f, q.w < 0.8 * Math.max(1, c.tela[0] / 1920), q.w.toFixed(2) + " px em " + q.n + " marcas"); }
  for (const cmd of ["undo", "redo"]) { const u = await ponte(cmd); if (!ok(rotulo + ": " + cmd, u.ok, u.error)) return r; const w = pior(c, antes, await amostra(c, n), n); ok(rotulo + ": " + cmd + " no lugar", w < tol * 1.5, w.toFixed(3) + " px"); }
  return r;
}

const partes = {
  async leitura() {
    console.log("\n== O que o Premiere informa");
    for (const [r, t, i] of [["quad", [1920, 1080]], ["hdv", [1440, 1080, "4:3"]], ["hdvnum", [1440, 1080, 1.3333]], ["natural hdv", [], "hdv.mp4"], ["natural pal", [], "pal.mp4"], ["natural 24", [], "cinema24.mp4"], ["natural foto", [], "foto43.png"], ["8k", [8192, 4320]], ["estreita", [200, 2000]], ["impar", [1081, 607]]]) {
      try { console.log(r, JSON.stringify((await sequencia(r, t, i)).lido)); } catch (e) { console.log(r, "ERRO", e.message); }
    }
  },
  async resolucoes() {
    console.log("\n== Resoluções diferentes, clipe parado");
    const casos = [[[1080, 1920], "foto43.png"], [[1080, 1350], "hd.mp4"], [[2560, 1080], "retrato.png"], [[1080, 1080], "faixa.png"], [[640, 360], "coluna.png"], [[1920, 1080], "mini.png"], [[1081, 607], "impar.png"], [[7680, 4320], "ultra.mp4"], [[600, 2000], "vertical.mp4"]];
    for (const [t, item] of casos) {
      const s = await sequencia("res", t), c = await clipe(s, { item }), k = Math.min(s.tela[0] / c.px[0], s.tela[1] / c.px[1]) * 70;
      await muda(c, 1, [[0, [0.47, 0.54]], [1, k], [4, 17]]);
      await naoSaiDoLugar(t.join("x") + " com " + item, c, { fx: 1, fy: 0 });
      await seleciona([c]); await act("moveAnchor", { fx: 0.5, fy: 0.5 });
      await muda(c, 1, [[7, 10], [10, 20]]); await seleciona([c]); await act("frameClip", { kind: "fit" });
      await muda(c, 1, [[7, 0], [10, 0], [4, 0]]); await seleciona([c]); await act("frameClip", { kind: "fit" }); await act("align", { side: "left" }); await act("align", { side: "bottom" });
      const q = cantos(c, await amostra(c, 1), 0), v = await foto(c, 0), e = confereFoto(c, await amostra(c, 1), 0, v), larg = q[1][0] - q[0][0], alt = q[2][1] - q[1][1];
      ok("  caber e alinhar", Math.min(Math.abs(larg - s.tela[0]), Math.abs(alt - s.tela[1])) < 1 && Math.abs(q[0][0]) < 0.5 && Math.abs(q[2][1] - s.tela[1]) < 0.5 && e.w < 2 * Math.max(1, s.tela[0] / 1920), "foto " + e.w.toFixed(2) + " px em " + e.n);
    }
  },
  async pixel() {
    console.log("\n== Pixel não quadrado");
    for (const [r, t, base, item] of [["hdv em hdv", [], "hdv.mp4", "hdv.mp4"], ["hd em hdv", [], "hdv.mp4", "hd.mp4"], ["foto em pal", [], "pal.mp4", "foto43.png"], ["hdv em quadrado", [1080, 1080], "hd.mp4", "hdv.mp4"], ["pal em vertical", [1080, 1920], "hd.mp4", "pal.mp4"]]) {
      const s = await sequencia(r, t, base), c = await clipe(s, { item }), k = Math.min(s.tela[0] / c.px[0], s.tela[1] / c.px[1]) * 65;
      await muda(c, 1, [[1, k], [4, 30]]);
      await naoSaiDoLugar(r, c, { fx: 0, fy: 0 });
    }
  },
  async transform() {
    console.log("\n== Transform, inclinação e espelho");
    const s = await sequencia("transform", [1080, 1350]), c = await clipe(s, { item: "hd.mp4" });
    const fx = await faz("efeito", { ...onde(c), nome: "Transform" }); console.log("efeitos:", fx.comps.map((x) => x.match).join(" | "), "|", fx.comps[2].props.map((p) => p[0] + "=" + JSON.stringify(p[1])).join(", "));
    await muda(c, 1, [[1, 45], [4, -12]]);
    await muda(c, 2, [[1, [0.45, 0.55]], [3, 80], [7, 20]]);
    await naoSaiDoLugar("Transform com giro", c, { fx: 1, fy: 1 });
    await muda(c, 2, [[2, false], [4, 110], [3, 70]]);
    await naoSaiDoLugar("Transform com largura separada", c, { fx: 0, fy: 1 });
    await muda(c, 2, [[5, 15]]);
    await naoSaiDoLugar("Transform com Skew", c, { fx: 0, fy: 0 });
    await muda(c, 2, [[6, 40]]);
    await naoSaiDoLugar("Transform com Skew e eixo", c, { fx: 1, fy: 0 });
    const d = await clipe(s, { item: "foto43.png", t: 3 }); await muda(d, 1, [[1, 25], [4, 20], [7, 10]]); await seleciona([d]);
    const v0 = await foto(d, 0); await seleciona([d]); const r = await ponte("act", { fn: "flip", args: { axis: "x" } });
    if (ok("espelhar", r.ok, r.error)) { const am = await amostra(d, 1), v1 = await foto(d, 0), e = confereFoto(d, am, 0, v1); ok("espelhar: conta x foto", e.n > 2 && e.w < 1.5, e.w.toFixed(2) + " px em " + e.n + ", efeitos " + am.map((x) => x.match).join("|")); console.log("  antes", JSON.stringify(v0), "\n  depois", JSON.stringify(v1)); const u = await ponte("undo"); ok("espelhar: desfazer", u.ok && andou(v0, await foto(d, 0)).w < 0.8, u.error); }
  },
  async nest() {
    console.log("\n== Nest de outro tamanho");
    const caso = async (r, tFora, tDentro, item, pos, k, zero, meio) => {
      const den = await sequencia("dentro", tDentro, undefined, zero), p = await clipe(den, { item, dur: 4 });
      await muda(p, 1, [[0, pos], [1, Math.min(den.tela[0] / p.px[0], den.tela[1] / p.px[1]) * k]]);
      let fonte = den; if (meio) { const m = await sequencia("meio", meio), q = await clipe(m, { nest: den, dur: 3 }); await muda(q, 1, [[0, [0.55, 0.42]], [1, Math.min(m.tela[0] / q.px[0], m.tela[1] / q.px[1]) * 80]]); fonte = m; }
      const s = await sequencia("fora", tFora), c = await clipe(s, { nest: fonte }), kk = Math.min(s.tela[0] / c.px[0], s.tela[1] / c.px[1]) * 85;
      await muda(c, 1, [[0, [0.5, 0.52]], [1, kk], [4, 8]]); await seleciona([c]);
      const v0 = await foto(c, 0), a0 = await amostra(c, 1); await seleciona([c]); const x = await ponte("act", { fn: "moveAnchor", args: { fx: 0.5, fy: 0.5, useCrop: true, nest: true, target: "both", mode: "keep", reference: "clip" } });
      if (!ok(r + ": aceitou", x.ok && !(x.data.errors || []).length, x.error || x.data.errors.join() + " avisos " + x.data.warnings)) return;
      const am = await amostra(c, 1), P = am[1].props[0][0], v1 = await foto(c, 0), am0 = v1.amarelo;
      ok(r + ": imagem no lugar", pior(c, a0, am, 1) < 0.5 && andou(v0, v1).w < 0.8, andou(v0, v1).w.toFixed(2) + " px");
      ok(r + ": centro é o da foto de dentro", am0 && Math.hypot(P[0] * c.tela[0] - am0[0], P[1] * c.tela[1] - am0[1]) < 2, am0 && Math.hypot(P[0] * c.tela[0] - am0[0], P[1] * c.tela[1] - am0[1]).toFixed(2) + " px");
    };
    await caso("vertical dentro de 16:9", [1920, 1080], [1080, 1920], "foto43.png", [0.4, 0.3], 60);
    await caso("4K dentro de quadrado", [1080, 1080], [3840, 2160], "vertical.mp4", [0.3, 0.55], 70);
    await caso("nest com timecode 01:00:00:00", [1080, 1350], [1920, 1080], "impar.png", [0.65, 0.4], 50, String(3600 * TK));
    await caso("nest dentro de nest", [1080, 1920], [1000, 1000], "retrato.png", [0.45, 0.55], 60, undefined, [2560, 1080]);
    await caso("24 fps dentro de 30", [1920, 1080], [1440, 1440, undefined, 24], "cinema24.mp4", [0.6, 0.6], 50);
  },
  async animado() {
    console.log("\n== Animação: todos os quadros iguais");
    const s = await sequencia("anim", [1080, 1350]);
    let c = await clipe(s, { item: "hd.mp4", dentro: 1, dur: 2 }), q = quadros(c, 60);
    await anima(c, 1, 1, [[q[5], 40, 0], [q[50], 75, 0]]); await naoSaiDoLugar("zoom linear", c, { fx: 0, fy: 1 }, { n: 60, fotos: [20] });
    c = await clipe(s, { item: "hd.mp4", t: 3, dentro: 1, dur: 2 }); q = quadros(c, 60);
    await anima(c, 1, 1, [[q[5], 40, 5], [q[50], 75, 5]]); await anima(c, 1, 4, [[q[0], 0, 0], [q[59], 40, 0]]); await naoSaiDoLugar("zoom suave e giro", c, { fx: 1, fy: 0 }, { n: 60, fotos: [30] });
    c = await clipe(s, { item: "foto43.png", t: 6, dur: 2 }); q = quadros(c, 60);
    await muda(c, 1, [[1, 22]]); await anima(c, 1, 4, [[q[0], 0, 0], [q[59], 1440, 0]]); await naoSaiDoLugar("4 voltas inteiras", c, { fx: 0, fy: 0 }, { n: 60, fotos: [25] });
    c = await clipe(s, { item: "hd.mp4", t: 9, dentro: 1, dur: 2 }); q = quadros(c, 60);
    await anima(c, 1, 0, [[q[0], [0.3, 0.3], 0], [q[20], [0.7, 0.4], 0], [q[40], [0.5, 0.8], 0]]); await anima(c, 1, 1, [[q[10], 30, 4], [q[30], 60, 4], [q[45], 45, 4]]); await naoSaiDoLugar("Position em curva e zoom em Hold", c, { fx: 1, fy: 1 }, { n: 60, fotos: [25] });
    c = await clipe(s, { item: "hd.mp4", t: 15, dentro: 1, dur: 2 }); q = quadros(c, 60);
    await anima(c, 1, 1, [[q[5], 40, 5], [q[50], 75, 5]]); { const r = await naoSaiDoLugar("zoom suave sozinho", c, { fx: 1, fy: 0 }, { n: 60, fotos: [30], tol: 0.7 }); ok("  Motor TTM deixou poucos keyframes", r.ok && !r.data.motor && r.data.bakedKeys < 12, r.ok && r.data.bakedKeys + " " + (r.data.motorError || "")); }
  },
  async tempo() {
    console.log("\n== Velocidade, ao contrário e câmera lenta");
    const s = await sequencia("tempo", [1080, 1350]); let t = 0;
    for (const [v, inv] of [[0.5, false], [2, false], [1, true], [0.5, true], [2, true], [0.1, false], [0.1, true]]) {
      const c = await clipe(s, { item: "hd.mp4", t, dentro: 3, dur: 2 }), x = await faz("velocidade", { ...onde(c), v, inv }); t += 30;
      c.vel = Math.abs(x.vel); c.inv = Number(x.inv) === 1; c.info = await faz("info", onde(c));
      const n = Math.min(60, Math.round((Number(x.fim) - Number(x.ini)) / c.tb)), q = quadros(c, n), r = v * 100 + "%" + (inv ? " ao contrário" : "");
      console.log(r, JSON.stringify(x), n + " quadros");
      await anima(c, 1, 1, [[Math.round(q[4]), 40, 0], [Math.round(q[n - 5]), 75, 0]]); await anima(c, 1, 4, [[Math.round(q[0]), 0, 0], [Math.round(q[n - 1]), 30, 0]]);
      await naoSaiDoLugar(r, c, { fx: 0, fy: 1 }, { n, fotos: [Math.round(n / 3)] });
    }
    const c = await clipe(s, { item: "hd.mp4", t, dentro: 3, dur: 2 });
    for (const x of await faz("proximos", { ...onde(c), base: 4 * TK, passos: [1, 0.5, 0.25, 0.1, 0.03, 0.01].map((k) => Math.round(c.tb * k)) })) console.log("keyframes a", (x.passo / c.tb).toFixed(3), "quadro: ficaram", x.n, "de 5", JSON.stringify(x.ks.map((k) => [(k[0] / x.passo).toFixed(2), k[1]])));
  },
  async encaixe() {
    console.log("\n== Scale to Frame Size e celular girado");
    const s = await sequencia("encaixe", [1080, 1350]), a = await clipe(s, { item: "quadrado.png" }), i0 = await faz("info", onde(a)), v0 = await foto(a, 0), x0 = await faz("explora", onde(a));
    console.log("sem encaixe:", JSON.stringify(i0.comps[1].props.slice(0, 6)), "ligar:", await faz("encaixaNoQuadro", { item: "quadrado.png" }));
    const b = await clipe(s, { item: "quadrado.png", t: 3 }), i1 = await faz("info", onde(b)), v1 = await foto(b, 0), x1 = await faz("explora", onde(b));
    console.log("com encaixe:", JSON.stringify(i1.comps[1].props.slice(0, 6)), "\n  foto sem", JSON.stringify(v0), "\n  foto com", JSON.stringify(v1));
    console.log("clipe:", x1.clipe.join(), "\nitem:", x1.item.join(), "\nqe:", x1.qe.join()); console.log("metadados mudaram:", x0.meta !== x1.meta);
    // A Escala continua 100%, mas a imagem foi ajustada ao quadro por baixo: menor entre largura e altura, para menos ou para mais
    const ajusta = (c) => { const k = Math.min(c.tela[0] / c.px[0], c.tela[1] / c.px[1]); c.px = c.px.map((v) => v * k); };
    ajusta(b); await muda(b, 1, [[4, 25], [1, 80]]); await naoSaiDoLugar("com Scale to Frame Size, foto grande", b, { fx: 0, fy: 0 });
    const m = await clipe(s, { item: "mini.png", t: 9 }); await faz("ligaEscala", { ...onde(m), on: true }); ajusta(m); await muda(m, 1, [[4, -15], [1, 60]]); await naoSaiDoLugar("com Scale to Frame Size, foto pequena", m, { fx: 1, fy: 1 });
    await muda(m, 1, [[4, 0]]); await seleciona([m]); await act("frameClip", { kind: "fit" }); ok("caber com Scale to Frame Size volta a 100%", Math.abs((await faz("info", onde(m))).comps[1].props[1][1] - 100) < 0.01);
    const den = await sequencia("denenc", [1920, 1080]), dp = await clipe(den, { item: "foto43.png" }); await muda(dp, 1, [[0, [0.35, 0.6]], [1, 15]]); const nn = await clipe(s, { nest: den, t: 12 }); await faz("ligaEscala", { ...onde(nn), on: true }); ajusta(nn); nn.marcas = {}; // as marcas são da foto de dentro, e não da nest
    await naoSaiDoLugar("nest com Scale to Frame Size", nn, { fx: 0.5, fy: 0.5 }); { const am = await amostra(nn, 1), v = await foto(nn, 0), P = am[1].props[0][0]; ok("  centro é o da foto de dentro", Math.hypot(P[0] * nn.tela[0] - v.amarelo[0], P[1] * nn.tela[1] - v.amarelo[1]) < 1.5); }
    const d = await clipe(s, { item: "celular.mp4", t: 15 }); { const v = await foto(d, 0); d.marcas = {}; for (const k in v) d.marcas[k] = [(v[k][0] - d.tela[0] / 2) / d.px[0] + 0.5, (v[k][1] - d.tela[1] / 2) / d.px[1] + 0.5]; console.log("celular girado, marcas na imagem:", JSON.stringify(d.marcas)); } await muda(d, 1, [[1, 60], [4, 10]]); await naoSaiDoLugar("vídeo de celular girado", d, { fx: 1, fy: 0 });
  },
  async ferramentas() {
    console.log("\n== Tela dividida, copiar movimento e entrar um a um");
    const s = await sequencia("ferr", [1080, 1350]), a = await clipe(s, { item: "hd.mp4", dentro: 1, dur: 2 }), b = await clipe(s, { item: "foto43.png", trilha: 1, dur: 2 }), c = await clipe(s, { item: "vertical.mp4", trilha: 2, dentro: 1, dur: 2 });
    await seleciona([a, b, c]); await act("splitScreen", { cells: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]], gap: 20 });
    for (const [k, x] of [a, b, c].entries()) { const i = await faz("info", onde(x)), p = i.comps[1].props, am = await amostra(x, 1), C = [7, 8, 9, 10].map((n) => p[n][1] / 100), q = [[C[0], C[1]], [1 - C[2], 1 - C[3]]].map((v) => naTela(x, am, 0, [v[0] * x.px[0], v[1] * x.px[1]])), W = x.tela[0], quer = [[k * W / 3 + (k ? 10 : 0), 0], [(k + 1) * W / 3 - (k < 2 ? 10 : 0), x.tela[1]]]; ok("tela dividida, parte " + (k + 1), q.every((v, n) => Math.hypot(v[0] - quer[n][0], v[1] - quer[n][1]) < 12), JSON.stringify(q.map((v) => v.map(Math.round))) + " Crop: " + p.slice(7, 11).map((v) => v[0]).join()); }
    await seleciona([a]); console.log("foto da tela dividida: f" + String(nFoto + 1).padStart(3, "0")); await foto(a, 0);
    await seleciona([a, b, c]); const ini = await faz("lista", { seq: s.nome }), r = await ponte("act", { fn: "stagger", args: { frames: 5 } }); ok("entrar um a um", r.ok, r.error);
    const fim = await faz("lista", { seq: s.nome }); ok("  5 quadros de diferença", fim.every((x, i) => Math.abs((Number(x[2]) - Number(ini[i][2])) / s.tb - x[0] * 5) < 0.01), JSON.stringify(fim.map((x) => Number(x[2]) / s.tb)));
    const u = await ponte("undo"); ok("  desfazer devolve", u.ok && JSON.stringify(await faz("lista", { seq: s.nome })) === JSON.stringify(ini), u.error);
    const e = await clipe(s, { item: "hd.mp4", t: 5, dentro: 1, dur: 2 }), g = await clipe(s, { item: "foto43.png", t: 5, trilha: 1, dur: 2 }), q = quadros(e, 60); await anima(e, 1, 1, [[q[5], 30, 5], [q[40], 70, 5]]); await anima(e, 1, 0, [[q[0], [0.3, 0.3], 0], [q[50], [0.7, 0.6], 0]]);
    await seleciona([e]); await act("copyMotion", {}); await seleciona([g]); await act("pasteMotion", {}); const A = await amostra(e, 60), B = await amostra(g, 60), at = (z, k, f) => (z[1].props[k].length > 1 ? z[1].props[k][f] : z[1].props[k][0]); let w = 0; for (let f = 0; f < 60; f++) w = Math.max(w, Math.abs(at(A, 1, f) - at(B, 1, f)) / 100, Math.abs(at(A, 0, f)[0] - at(B, 0, f)[0]), Math.abs(at(A, 0, f)[1] - at(B, 0, f)[1])); ok("copiar movimento com animação", w < 0.001, w.toFixed(5));
  }
};
if (require.main === module) (async () => {
  if (process.argv[2] === "--salva") { await faz("salva"); return; }
  cria(); await ponte("recarrega"); console.log("Premiere", (await faz("estado")).versao);
  const arquivos = Object.keys(MIDIA), tem = await ponte("importa", { arquivos: [], nomes: arquivos });
  console.log("tamanhos lidos:", JSON.stringify(tem.ok ? tem.data : await faz("importa", { arquivos: arquivos.map((n) => path.join(PASTA, n)), nomes: arquivos })));
  for (const p of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(partes)) try { await partes[p](); } catch (e) { ok("parte " + p + " terminou", false, e.message); }
  await faz("salva"); console.log("\n" + passou + " passaram, " + falhou + " falharam"); process.exitCode = falhou ? 1 : 0;
})().catch((e) => { console.error("PAROU", e.message); process.exit(1); });
module.exports = { ponte, faz, sequencia, clipe, muda, foto, onde, amostra, seleciona };
