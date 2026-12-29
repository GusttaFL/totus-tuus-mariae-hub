// TTM Motor Lab: motor UXP de TESTE. Só aceita os comandos abaixo e só mexe em projetos da pasta do laboratório.
// Ideia de reaproveitar keyframes lidos de outra sequência: Sinuosa, de Felix (FelyxArk), Apache 2.0.
const ppro = require("premierepro");
const fs = require("fs");
const uxp = require("uxp");

const VERSAO = "0.1.0";
let LAB = "";      // endereço file:/ aceito por este UXP
let LAB_WIN = "";  // o mesmo caminho no formato do Windows
const guarda = new Map(); // assinatura da curva -> { d, f, p } (número duplo, simples, ponto)

const T = (t) => ppro.TickTime.createWithTicks(String(t));
const agora = () => Date.now();
const texto = (e) => String((e && e.message) || e);

async function projeto() {
  const p = await ppro.Project.getActiveProject();
  const dentro = p && String(p.path).replace(/\//g, "\\").replace(/^\\\\\?\\/, "").toLowerCase();
  if (!dentro || !dentro.startsWith(LAB_WIN.toLowerCase() + "\\projetos\\")) throw new Error("projeto fora do laboratório");
  return p;
}
async function sequencia(p, nome) {
  const s = (await p.getSequences()).filter((x) => x.name === nome).pop();
  if (!s) throw new Error("sequência não encontrada: " + nome);
  return s;
}
async function clipe(s, trilha = 0) {
  const it = await (await s.getVideoTrack(trilha)).getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
  if (!it.length) throw new Error("sequência sem clipe");
  return it[0];
}
async function componente(s, match) {
  const ch = await (await clipe(s)).getComponentChain();
  for (let n = 0; n < ch.getComponentCount(); n++) {
    const c = ch.getComponentAtIndex(n);
    if ((await c.getMatchName()) === match) return c;
  }
  throw new Error("efeito não encontrado: " + match);
}
function troca(p, par, novos, nome) {
  let ok = false;
  p.lockedAccess(() => {
    const d = par.getKeyframeListAsTickTimes();
    ok = p.executeTransaction((c) => {
      if (d.length === 1) c.addAction(par.createRemoveKeyframeAction(d[0], false));
      else if (d.length) c.addAction(par.createRemoveKeyframeRangeAction(d[0], d[d.length - 1], false));
      if (!par.isTimeVarying()) c.addAction(par.createSetTimeVaryingAction(true));
      for (const k of novos) c.addAction(par.createAddKeyframeAction(k));
    }, nome);
  });
  return ok;
}
const simples = (v) => (v && typeof v === "object" ? ("x" in v ? [v.x, v.y] : "value" in v ? simples(v.value) : v) : v);

const cmd = {
  async oi() {
    const p = await ppro.Project.getActiveProject().catch(() => null);
    return { versao: VERSAO, host: uxp.host.version, uxp: uxp.versions && uxp.versions.uxp, projeto: p ? p.name : null };
  },
  // Que funções de cada versão existem de verdade (não só na documentação).
  async recursos() {
    const tem = (o, n) => { try { return !!o && typeof o[n] === "function"; } catch (e) { return false; } };
    return {
      classes: Object.keys(ppro),
      MogrtText: "MogrtText" in ppro, EffectPresets: "EffectPresets" in ppro, ProjectActions: "ProjectActions" in ppro,
      ClipSpeed: "ClipSpeed" in ppro, Transcript: "Transcript" in ppro,
      transcrever: tem(ppro.Transcript, "transcribeClipProjectItem"), transcricaoJson: tem(ppro.Transcript, "exportToJSON"),
    };
  },
  // Cria uma sequência com o primeiro item da raiz que aceitar entrar na V1.
  async monta({ nome }) {
    const p = await projeto(), t0 = agora();
    const s = await p.createSequence(nome);
    if (!s) throw new Error("createSequence não devolveu sequência");
    const raiz = await p.getRootItem(), itens = await raiz.getItems(), nomes = itens.map((i) => i.name);
    const it = itens.map((i) => { try { return ppro.ClipProjectItem.cast(i); } catch (e) { return null; } }).filter((i, n) => i && !/^TTM /.test(nomes[n]))[0];
    if (!it) throw new Error("sem item para a timeline: " + nomes.join(", "));
    // Não está claro na documentação qual forma do item cada versão aceita: tenta e registra.
    const ed = ppro.SequenceEditor.getEditor(s), tentativas = [];
    let ok = false;
    const cru = itens[nomes.indexOf(it.name)], pi = (() => { try { return ppro.ProjectItem.cast(cru); } catch (e) { return cru; } })();
    for (const [nomeT, item, tempo] of [["cast", it, T(0)], ["cru", cru, T(0)], ["ProjectItem", pi, T(0)], ["TIME_ZERO", cru, ppro.TickTime.TIME_ZERO]]) {
      for (const modo of ["overwrite", "insert"]) {
        if (ok) break;
        try {
          p.lockedAccess(() => { ok = p.executeTransaction((c) => c.addAction(modo === "overwrite" ? ed.createOverwriteItemAction(item, tempo, 0, 0) : ed.createInsertProjectItemAction(item, tempo, 0, 0, true)), "TTM: clipe"); });
          tentativas.push(nomeT + "/" + modo + "=" + ok);
        } catch (e) { tentativas.push(nomeT + "/" + modo + ": " + texto(e)); }
      }
    }
    if (!ok) throw new Error("clipe não entrou: " + tentativas.join(" | "));
    const c = await clipe(s), ch = await c.getComponentChain(), comps = [];
    for (let n = 0; n < ch.getComponentCount(); n++) {
      const k = ch.getComponentAtIndex(n), ps = [];
      for (let i = 0; i < k.getParamCount(); i++) ps.push(k.getParam(i).displayName);
      comps.push({ match: await k.getMatchName(), params: ps });
    }
    return { ok, tentativas, item: it.name, inicio: (await c.getStartTime()).ticks, fim: (await c.getEndTime()).ticks, entrada: (await c.getInPoint()).ticks, comps, ms: agora() - t0 };
  },
  // Keyframes comuns, como o usuário criaria. ks = [[ticks, valor | [x, y]]]
  async anima({ seq, match, i, ks }) {
    const p = await projeto(), par = (await componente(await sequencia(p, seq), match)).getParam(i), novos = [];
    for (const [t, v] of ks) {
      const k = par.createKeyframe(Array.isArray(v) ? new ppro.PointF(v[0], v[1]) : v);
      k.position = T(t); novos.push(k);
    }
    const ok = troca(p, par, novos, "TTM: keyframes");
    return { ok, n: par.getKeyframeListAsTickTimes().length };
  },
  // Importa a biblioteca e guarda os keyframes prontos. grupos = [{ i, tipo, sigs }]
  async biblioteca({ file, nome, grupos }) {
    const p = await projeto(), t0 = agora();
    const ok = await p.importFiles([file], true, await p.getRootItem(), false), t1 = agora();
    const mo = await componente(await sequencia(p, nome), "AE.ADBE Motion"), lido = [];
    for (const g of grupos) {
      const par = mo.getParam(g.i), l = par.getKeyframeListAsTickTimes();
      if (l.length !== g.sigs.length) return { erro: "biblioteca com " + l.length + " de " + g.sigs.length + " em " + par.displayName };
      l.forEach((t, n) => { const o = guarda.get(g.sigs[n]) || {}; o[g.tipo] = par.getKeyframePtr(t); guarda.set(g.sigs[n], o); });
      lido.push(par.displayName + ":" + l.length);
    }
    return { ok, lido, importar: t1 - t0, ms: agora() - t0 };
  },
  // O coração do teste: põe no clipe os keyframes que vieram com alças. ks = [[ticks, valor, assinatura]]
  async aplica({ seq, match, i, ks, tipo }) {
    const p = await projeto(), par = (await componente(await sequencia(p, seq), match)).getParam(i), t0 = agora();
    for (const t of tipo ? [tipo] : ["d", "f"]) {
      const novos = ks.map(([tk, v, g]) => {
        const k = (guarda.get(g) || {})[t];
        if (!k) throw new Error("falta a curva " + g + " em " + t);
        k.position = T(tk); k.value = Array.isArray(v) ? new ppro.PointF(v[0], v[1]) : v;
        return k;
      });
      const ok = troca(p, par, novos, "TTM: curva"), n = par.getKeyframeListAsTickTimes().length;
      // Tipo de número errado: o Premiere aceita calado e não grava. Por isso conta depois.
      if (n === ks.length) return { ok, n, tipo: t, ms: agora() - t0 };
    }
    return { erro: "o Premiere não gravou os keyframes" };
  },
  // Preset em um passo só? modo "junto": efeito e valores/keyframes na mesma transação; "separado": duas seguidas.
  async preset({ seq, match, valores, chaves, modo }) {
    const p = await projeto(), ch = await (await clipe(await sequencia(p, seq))).getComponentChain(), novo = await ppro.VideoFilterFactory.createComponent(match), n0 = ch.getComponentCount(), t0 = agora();
    let ok = false, onde = null;
    const poe = (c, comp) => {
      for (const [i, v] of valores || []) { const par = comp.getParam(i); c.addAction(par.createSetValueAction(par.createKeyframe(v), true)); }
      for (const [i, ks] of chaves || []) { const par = comp.getParam(i); c.addAction(par.createSetTimeVaryingAction(true)); for (const [t, v] of ks) { const k = par.createKeyframe(v); k.position = T(t); c.addAction(par.createAddKeyframeAction(k)); } }
    };
    p.lockedAccess(() => {
      if (modo === "junto") ok = p.executeTransaction((c) => { c.addAction(ch.createAppendComponentAction(novo)); poe(c, novo); }, "TTM: preset");
      else { ok = p.executeTransaction((c) => c.addAction(ch.createAppendComponentAction(novo)), "TTM: preset"); if (ok) ok = p.executeTransaction((c) => poe(c, ch.getComponentAtIndex(ch.getComponentCount() - 1)), "TTM: preset"); }
      onde = ch.getComponentCount();
    });
    const k = ch.getComponentAtIndex(onde - 1), lido = [];
    for (const [i] of valores || []) lido.push([k.getParam(i).displayName, simples(await k.getParam(i).getStartValue())]);
    for (const [i] of chaves || []) lido.push([k.getParam(i).displayName, k.getParam(i).getKeyframeListAsTickTimes().length + " keyframes"]);
    return { ok, entrou: onde - n0, lido, ms: agora() - t0 };
  },
  async efeitos({ seq }) { const p = await projeto(), ch = await (await clipe(await sequencia(p, seq))).getComponentChain(); return { n: ch.getComponentCount() }; },
  // Várias propriedades numa transação só: um Ctrl+Z desfaz tudo. itens = [{ match, i, ks }]
  async aplicaVarias({ seq, itens }) {
    const p = await projeto(), s = await sequencia(p, seq), L = [], t0 = agora();
    for (const x of itens) L.push({ ...x, par: (await componente(s, x.match)).getParam(x.i) });
    const grava = (qs) => {
      let ok = false;
      p.lockedAccess(() => {
        const ds = qs.map((q) => q.par.getKeyframeListAsTickTimes());
        ok = p.executeTransaction((c) => qs.forEach((q, n) => {
          const d = ds[n], par = q.par;
          if (d.length === 1) c.addAction(par.createRemoveKeyframeAction(d[0], false));
          else if (d.length) c.addAction(par.createRemoveKeyframeRangeAction(d[0], d[d.length - 1], false));
          if (!par.isTimeVarying()) c.addAction(par.createSetTimeVaryingAction(true));
          for (const [tk, v, g] of q.ks) {
            const k = (guarda.get(g) || {})[q.tipo]; if (!k) throw new Error("falta a curva " + g + " em " + q.tipo);
            k.position = T(tk); k.value = Array.isArray(v) ? new ppro.PointF(v[0], v[1]) : v; c.addAction(par.createAddKeyframeAction(k));
          }
        }), "TTM: curvas");
      });
      return ok;
    };
    L.forEach((q) => { q.tipo = q.tipo || (Array.isArray(q.ks[0][1]) ? "p" : "d"); });
    const ok = grava(L), falhou = L.filter((q) => q.par.getKeyframeListAsTickTimes().length !== q.ks.length);
    let vezes = 1;
    if (falhou.length) { falhou.forEach((q) => { if (q.tipo !== "p") q.tipo = q.tipo === "d" ? "f" : "d"; }); grava(falhou); vezes = 2; }
    return { ok, vezes, tipos: L.map((q) => q.tipo), n: L.map((q) => q.par.getKeyframeListAsTickTimes().length), ms: agora() - t0 };
  },
  async efeito({ seq, match }) {
    const p = await projeto(), ch = await (await clipe(await sequencia(p, seq))).getComponentChain(), novo = await ppro.VideoFilterFactory.createComponent(match);
    let ok = false;
    p.lockedAccess(() => { ok = p.executeTransaction((c) => c.addAction(ch.createAppendComponentAction(novo)), "TTM: efeito"); });
    const k = await componente(await sequencia(p, seq), match), ps = [];
    for (let i = 0; i < k.getParamCount(); i++) ps.push(k.getParam(i).displayName);
    return { ok, params: ps };
  },
  async le({ seq, match, i, tempos }) {
    const p = await projeto(), par = (await componente(await sequencia(p, seq), match)).getParam(i), ks = [], vals = [];
    for (const t of par.getKeyframeListAsTickTimes()) {
      const k = par.getKeyframePtr(t);
      ks.push([t.ticks, simples(k.value), k.getTemporalInterpolationMode ? await k.getTemporalInterpolationMode().catch(() => null) : null]);
    }
    for (const t of tempos || []) vals.push(simples(await par.getValueAtTime(T(t))));
    return { nome: par.displayName, ks, vals };
  },
  async apagaSequencia({ nome }) { const p = await projeto(); return { ok: await p.deleteSequence(await sequencia(p, nome)) }; },
  async estado() {
    const p = await projeto(), r = await (await p.getRootItem()).getItems();
    return { sequencias: (await p.getSequences()).map((s) => s.name), raiz: r.map((x) => x.name) };
  },
  async salva() { const p = await projeto(); return { ok: await p.save(), path: p.path }; },
  async novo({ path }) {
    if (!String(path).toLowerCase().startsWith(LAB_WIN.toLowerCase() + "\\projetos\\") || /\.\./.test(path)) throw new Error("caminho fora do laboratório");
    const p = await ppro.Project.createProject(path); return { ok: !!p, path: p && p.path };
  },
};

const lê = async (f) => JSON.parse(await fs.readFile(LAB + f, { encoding: "utf-8" }));
(async () => {
  let ultimo = null, batida = 0;
  const cfg = JSON.parse(await fs.readFile("plugin:/config.json", { encoding: "utf-8" }));
  LAB_WIN = cfg.lab.replace(/\//g, "\\").replace(/\\+$/, "");
  const cru = "file:/" + LAB_WIN.replace(/\\/g, "/") + "/";
  for (;;) {
    try {
      if (!LAB) {
        for (const o of [cru, encodeURI(cru)]) { try { await fs.readFile(o + "lab.json", { encoding: "utf-8" }); LAB = o; break; } catch (e) {} }
        if (!LAB) throw new Error("sem laboratório");
      }
      if (agora() - batida > 2000) { batida = agora(); await fs.writeFile(LAB + "motor-vivo.json", JSON.stringify({ t: batida, versao: VERSAO, host: uxp.host.version }), { encoding: "utf-8" }); }
      const m = await lê("motor-pede.json");
      if (m.id !== ultimo) {
        ultimo = m.id;
        if (agora() < m.ate) {
          let r;
          try { r = Object.prototype.hasOwnProperty.call(cmd, m.cmd) ? await cmd[m.cmd](m.a || {}) : { erro: "comando desconhecido" }; } catch (e) { r = { erro: texto(e) }; }
          await fs.writeFile(LAB + "motor-resposta.json", JSON.stringify({ id: m.id, r }), { encoding: "utf-8" });
        }
      }
    } catch (e) { /* sem pedido ainda, ou arquivo pela metade: tenta de novo */ }
    await new Promise((r) => setTimeout(r, LAB ? 15 : 1000));
  }
})();
