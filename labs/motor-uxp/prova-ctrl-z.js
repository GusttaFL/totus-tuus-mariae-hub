"use strict";
// Cena da prova do Ctrl+Z (rode prova-ctrl-z.ps1): plugins do repositório, teclado e mouse de verdade, projeto do laboratório.
const cp = require("child_process"), path = require("path"), rl = require("readline"), fs = require("fs"), { LAB, dorme } = require("./cliente.js"), { ponte } = require("./prova-motor.js");
const VIDEO = path.join(LAB, "video-teste.mp4"), F = (q) => Math.round(q * 30) * 8475667200, AQ = "com.totustuusmariae.aquinas";
const faz = async (cmd, a, e) => { const r = await ponte(cmd, a, e); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.data; };
setTimeout(() => { console.log("ERRO tempo esgotado"); process.exit(1); }, 6 * 60000).unref();
let falhas = 0; const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? "PASSOU  " : "FALHOU  ") + n + (x !== undefined ? "  → " + x : "")); };
const ps = cp.spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "entrada.ps1")], { stdio: ["pipe", "pipe", "inherit"] }), fila = [];
rl.createInterface({ input: ps.stdout }).on("line", (l) => { const f = fila.shift(); if (f) f(l); });
const entrada = (c) => new Promise((r, no) => { fila.push((l) => (/outra janela|sem laboratorio|alvo errado/.test(l) ? no(new Error(l)) : r(l))); ps.stdin.write(c + "\n"); });
async function pagina(porta) {
  let t; for (let i = 0; i < 40 && !t; i++) { try { t = (await (await fetch("http://127.0.0.1:" + porta + "/json")).json()).find((x) => x.webSocketDebuggerUrl); } catch (e) {} if (!t) await dorme(500); }
  if (!t) throw new Error("sem página na porta " + porta);
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, n) => { ws.onopen = r; ws.onerror = () => n(new Error("cdp")); }); let id = 0; const w = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (w[d.id]) { w[d.id](d); delete w[d.id]; } };
  return (js) => new Promise((r, no) => { const n = ++id; w[n] = (d) => { const x = d.result && d.result.exceptionDetails; x ? no(new Error((x.exception && x.exception.description) || x.text)) : r(d.result && d.result.result.value); }; ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression: js, awaitPromise: true, returnByValue: true } })); });
}
(async () => {
  console.log(await faz("monta", { video: VIDEO, nomeVideo: path.basename(VIDEO), nome: "TTM ctrlz " + Date.now().toString(36), clipes: 3 }));
  const mo = (await faz("efeitos", { clipe: 0 })).findIndex((c) => c.match === "AE.ADBE Motion"), R = { clipe: 0, comp: mo, prop: 4 };
  const n = async () => (await faz("le", R)).ks.length, hist = () => faz("desfaz", { n: 0 }), efs = async (c) => (await faz("efeitos", { clipe: c })).length;
  const espera = async (f, quer, ms = 6000) => { const t = Date.now(); let v; do { v = await f(); if (v === quer) break; await dorme(120); } while (Date.now() - t < ms); return v; };
  const aug = await pagina(8801); await pagina(8803);
  await aug(`window.__adobe_cep__.requestOpenExtension(${JSON.stringify(AQ + ".panel")}, "")`); const pan = await pagina(8804); await dorme(2500);
  const janela = await entrada("frente"); console.log("janela:", janela);
  const dpr = await pan("devicePixelRatio");
  const alvo = (sel) => pan(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return [screenX+r.x+r.width/2,screenY+r.y+r.height/2].map(v=>Math.round(v*devicePixelRatio)).join(" ")})()`);
  const clica = async (sel) => entrada("clica " + (await alvo(sel)) + " " + AQ + ".panel");
  // Posições do layout deste PC (janela maximizada em 2560 de largura): aba do Aquinas, aba da Caecilia e área vazia da timeline
  const ABA = "1515 93", ABA_ANTES = "1694 93", vazio = "clica 1000 612 premiere";
  await entrada("clica " + ABA + " premiere"); await dorme(1200);
  { const d = await entrada("dono " + (await alvo("#btn-apply-curve"))); console.log("painel embaixo do botão:", d); if (d !== AQ + ".panel") throw new Error("o painel do Aquinas não está na frente"); }
  console.log("painel em", await pan("[screenX,screenY,innerWidth,innerHeight].join()"), "dpr", dpr, "| foco:", await pan("document.hasFocus()"));
  const log = () => { try { return fs.readFileSync(path.join(LAB, "dados-prova", "logs", "augustinus.log"), "utf8").split("\n").filter((l) => /Ctrl\+Z/.test(l)).map((l) => l.replace(/^.*Ctrl/, "Ctrl")); } catch (e) { return []; } };
  await faz("seleciona", { clipes: [0] });
  await faz("efeito", { clipe: 1, nome: "Gaussian Blur" }); const comBlur = await efs(1); // última edição do usuário antes da curva
  await faz("anima", { ...R, ks: [[F(1), 0], [F(3), 40]] }); await dorme(1500);
  await pan(`(()=>{window.__ev=[];const p=(n)=>(e)=>window.__ev.push(n+(e.clientX!==undefined?"@"+e.clientX+","+e.clientY+" "+((e.target&&e.target.id)||""):"")+(e.key?" "+(e.ctrlKey?"Ctrl+":"")+e.key:""));window.addEventListener("focus",p("focus"));window.addEventListener("blur",p("blur"));document.addEventListener("mousedown",p("mousedown"),true);document.addEventListener("keydown",p("keydown"),true);return 1})()`);
  const eventos = () => pan("window.__ev.splice(0).join(' | ')"), aviso = () => pan("(document.getElementById('aq-status')||{}).textContent||''");
  const modo = async (m) => { await pan(`document.querySelector('.aq-mode-btn[data-mode=${m}]').click()`); await dorme(300); };
  let fotos = 0;
  const aplica = async (m, quer) => {
    await faz("seleciona", { clipes: [0] }); await dorme(1500); await modo(m); await clica("#btn-apply-curve"); await dorme(2500); let k = await n();
    if (fotos < 3) await entrada("foto " + path.join(LAB, "foto-" + (++fotos) + ".png"));
    console.log("  [" + m + "] eventos:", await eventos(), "| aviso:", await aviso());
    if (quer && k <= 2) { console.log("  clique real não aplicou; aplicando pelo próprio botão"); await pan("document.querySelector('#btn-apply-curve').click()"); await dorme(2500); k = await n(); console.log("  →", k, "kf | aviso:", await aviso()); }
    if (quer && k <= 2) throw new Error("a curva não foi aplicada; prova sem valor"); if (quer && k <= 2) ok("aplicou " + m, false, k + " kf"); return k; };

  // 1. Foco no painel: aplica e aperta a tecla
  let k = await aplica("elastic", true); console.log("elastic:", k, "kf | foco no painel:", await pan("document.hasFocus()"));
  await entrada("ctrlz"); ok("foco no painel: UM Ctrl+Z tira só a curva", (await espera(n, 2)) === 2 && (await efs(1)) === comBlur, (await n()) + " kf, efeitos do clipe 2: " + (await efs(1)));
  await dorme(600); await entrada("ctrlshiftz"); ok("foco no painel: Ctrl+Shift+Z refaz a curva", (await espera(n, 61)) === 61, (await n()) + " kf");
  await dorme(1500); await entrada("ctrlz"); ok("  e Ctrl+Z tira de novo", (await espera(n, 2)) === 2 && (await efs(1)) === comBlur, (await n()) + " kf");
  console.log("eventos da tecla:", await eventos());
  // 2. O caso do usuário: aplica, clica no Premiere e aperta a tecla
  k = await aplica("elastic", true); const h = await hist(); await entrada(vazio); await dorme(400); console.log("eventos do clique fora:", await eventos()); console.log("clicou fora | foco no painel:", await pan("document.hasFocus()"), "| histórico", h, "→", await hist());
  await entrada("ctrlz"); ok("clique no Premiere antes: UM Ctrl+Z tira só a curva", (await espera(n, 2)) === 2 && (await efs(1)) === comBlur, (await n()) + " kf, efeitos do clipe 2: " + (await efs(1)));
  // 3. Edição depois da curva: ela sai primeiro
  k = await aplica("bounce", true); await faz("efeito", { clipe: 2, nome: "Tint" }).catch(() => faz("efeito", { clipe: 2, nome: "Transform" })); const e2 = await efs(2); await entrada(vazio); await dorme(400);
  await entrada("ctrlz"); ok("edição depois da curva sai primeiro", (await espera(() => efs(2), e2 - 1)) === e2 - 1 && (await n()) === k, (await n()) + " kf");
  await dorme(500); await entrada("ctrlz"); ok("  depois sai a curva", (await espera(n, 2)) === 2 && (await efs(1)) === comBlur, (await n()) + " kf");
  // 4. Duas curvas e dois Ctrl+Z rápidos
  await aplica("elastic", true); await modo("bounce"); await clica("#btn-apply-curve"); await dorme(2500); await entrada(vazio); await dorme(300);
  await entrada("ctrlz"); await dorme(230); await entrada("ctrlz"); ok("duas curvas, dois Ctrl+Z rápidos", (await espera(n, 2)) === 2 && (await efs(1)) === comBlur, (await n()) + " kf, efeitos do clipe 2: " + (await efs(1)));
  // 5. Curva exata pelo motor, com foco fora e com foco no painel
  const antesDoModo = await pan("(()=>{const s=document.getElementById('sel-apply-mode');const v=s.value;s.value='native_exact:1frame';s.dispatchEvent(new Event('change',{bubbles:true}));return v})()");
  const ksJ = async () => JSON.stringify((await faz("le", R)).ks); const k0 = await ksJ();
  for (const fora of [true, false]) {
    const h0 = await hist(); const kx = await aplica("bezier"); await dorme(1500); const x = await hist();
    if (fora) { await entrada(vazio); await dorme(400); }
    await entrada("ctrlz"); await dorme(2500);
    ok("curva exata, foco " + (fora ? "no Premiere" : "no painel") + ": UM Ctrl+Z", kx === 2 && x > h0 && (await hist()) === h0 && (await ksJ()) === k0 && (await efs(1)) === comBlur, "histórico " + h0 + " > " + x + " > " + (await hist()));
  }
  await pan("(()=>{const s=document.getElementById('sel-apply-mode');s.value=" + JSON.stringify(antesDoModo) + ";s.dispatchEvent(new Event('change',{bubbles:true}))})()");
  // 6. Nada mais do plugin: a tecla volta a ser do Premiere
  await dorme(500); await entrada(vazio); await dorme(300); await entrada("ctrlz"); ok("sem ação do plugin, o Premiere desfaz a edição do usuário", (await espera(() => efs(1), comBlur - 1)) === comBlur - 1);
  await entrada("clica " + ABA_ANTES + " premiere").catch(() => {});
  console.log(log().join("\n")); console.log(await pan("(document.getElementById('aq-status')||{}).textContent||''"));
})().then(() => falhas, (e) => { console.log("ERRO", e.message); return 1; }).then((c) => { console.log(c ? c + " FALHA(S)" : "TUDO PASSOU"); ps.stdin.end(); process.exit(c ? 1 : 0); });
