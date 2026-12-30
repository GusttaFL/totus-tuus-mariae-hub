"use strict";
// Motor TTM: único ponto dos plugins TTM que fala com a API UXP do Premiere. Veja NOTICE.md.
// Conversa por arquivos na própria pasta de dados: req-<id>.json entra, res-<id>.json sai.
const ppro = require("premierepro");
const fs = require("fs");
const uxp = require("uxp");

const VERSION = "1.1.7";
const PROTOCOL = 2;
const DATA = "plugin-data:/";
const LIBRARY_FILE = "library.prproj";
const LIBRARY_NAME = /^TTM Motor [a-z0-9-]{6,60}$/;
const SESSION_MS = 60000;
const MAX_PROPS = 200, MAX_KEYS = 600, MAX_SAMPLES = 6000, MAX_READ_SAMPLES = 60000, MAX_UNDO = 20;
const MAX_REQUEST_BYTES = 8 * 1024 * 1024, MAX_LIBRARY = 2 * 1024 * 1024;
const NEIGHBOR_SAMPLES = 14, PATH_SAMPLES = 6;

let dataDir = "";       // caminho do Windows da pasta de dados
let session = null;     // curva preparada, esperando ser aplicada
const undoLog = [];     // originais dos últimos trechos, com as alças
const typeMemory = {};  // efeito:índice -> "d" (número duplo) ou "f" (simples)

const message = (e) => String((e && e.message) || e);
const fail = (code, text) => { const e = new Error(text); e.code = code; throw e; };
const isTicks = (v) => typeof v === "string" && /^-?\d{1,18}$/.test(v) /* cabe com folga em 64 bits */;
const isIndex = (v) => Number.isInteger(v) && v >= 0 && v < 10000;
const isText = (v, max) => typeof v === "string" && v.length <= max;
const tick = (t) => ppro.TickTime.createWithTicks(String(t));
const plain = (v) => {
  if (v && typeof v === "object") {
    if ("x" in v && "y" in v) return [v.x, v.y];
    if ("value" in v) return plain(v.value);
  }
  return v;
};
const isPoint = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const guidKey = (v) => String(v).toLowerCase().replace(/[^0-9a-f]/g, "");

async function activeProject() {
  const p = await ppro.Project.getActiveProject().catch(() => null);
  if (!p) fail("NO_PROJECT", "Nenhum projeto aberto.");
  return p;
}
async function activeSequence(project, id) {
  const s = await project.getActiveSequence().catch(() => null);
  if (!s) fail("NO_SEQUENCE", "Nenhuma sequência ativa.");
  if (guidKey(s.guid) !== guidKey(id)) fail("SEQUENCE_CHANGED", "A sequência ativa mudou. Tente de novo.");
  return s;
}

function checkTarget(t) {
  if (!t || typeof t !== "object" || !isText(t.sequenceId, 80) || !isIndex(t.trackIndex) || !isTicks(t.clipStart) || !isTicks(t.clipEnd) ||
      !isText(t.compMatch, 200) || !t.compMatch || !isText(t.paramName, 200) || !isIndex(t.compOrdinal) || !isIndex(t.paramIndex) ||
      !Array.isArray(t.keyTicks) || t.keyTicks.length < 2 || t.keyTicks.length > 5000 || !t.keyTicks.every(isTicks)) fail("BAD_REQUEST", "Pedido inválido.");
}
/** Acha a propriedade e confere que é a mesma que o painel viu: clipe, efeito, posição e todos os keyframes. */
async function findParam(project, t, cache) {
  checkTarget(t);
  const key = [t.trackIndex, t.clipStart, t.clipEnd].join("/");
  let chain = cache[key];
  if (!chain) {
    const seq = cache.seq || (cache.seq = await activeSequence(project, t.sequenceId));
    if (guidKey(seq.guid) !== guidKey(t.sequenceId)) fail("BAD_REQUEST", "Pedido inválido.");
    if (t.trackIndex >= await seq.getVideoTrackCount()) fail("CLIP_CHANGED", "O clipe mudou de lugar. Selecione de novo.");
    const track = await seq.getVideoTrack(t.trackIndex);
    const items = await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
    const start = async (n) => BigInt((await items[n].getStartTime()).ticks);
    let lo = 0, hi = items.length - 1, found = null;
    const wanted = BigInt(t.clipStart);
    while (lo <= hi) { const m = (lo + hi) >> 1, s = await start(m); if (s === wanted) { found = items[m]; break; } if (s < wanted) lo = m + 1; else hi = m - 1; }
    for (let n = 0; !found && n < items.length; n++) if ((await start(n)) === wanted) found = items[n];
    if (!found || String((await found.getEndTime()).ticks) !== t.clipEnd) fail("CLIP_CHANGED", "O clipe mudou de lugar. Selecione de novo.");
    chain = cache[key] = await found.getComponentChain();
  }
  let ordinal = 0;
  for (let n = 0; n < chain.getComponentCount(); n++) {
    const comp = chain.getComponentAtIndex(n);
    if ((await comp.getMatchName()) !== t.compMatch) continue;
    if (ordinal++ !== t.compOrdinal) continue;
    let param = t.paramIndex < comp.getParamCount() ? comp.getParam(t.paramIndex) : null;
    if (!param || param.displayName !== t.paramName) {
      const same = [];
      for (let i = 0; i < comp.getParamCount(); i++) if (comp.getParam(i).displayName === t.paramName) same.push(comp.getParam(i));
      if (same.length !== 1) break;
      param = same[0];
    }
    if (ticksOf(param).join() !== t.keyTicks.join()) fail("KEYS_CHANGED", "Os keyframes mudaram. Selecione o clipe de novo.");
    return param;
  }
  return fail("EFFECT_CHANGED", "O efeito mudou de lugar. Selecione o clipe de novo.");
}
const ticksOf = (param) => (param.getKeyframeListAsTickTimes() || []).map((t) => String(t.ticks));
const keyValue = (param, t) => plain(param.getKeyframePtr(tick(t)).value);
async function sample(param, list) {
  const out = [];
  for (const t of list) out.push(plain(await param.getValueAtTime(tick(t))));
  return out;
}
function between(a, b, n) {
  const A = BigInt(a), D = BigInt(b) - A, out = [];
  for (let i = 1; i <= n; i++) out.push(String(A + (D * BigInt(i)) / BigInt(n + 1)));
  return out;
}
/**
 * Uma gravação = um Ctrl+Z. As ações precisam nascer DENTRO da transação: criadas antes, o Premiere 26.5.4 as invalida
 * de vez em quando ("script object is no longer valid", 35 falhas em 160 no teste de repetição; dentro, 0 em 440).
 * Um erro no meio não cancela o que já entrou, por isso devolve partial para quem chamou desfazer.
 */
function transact(project, label, build) {
  let ok = false, added = 0, error = null;
  project.lockedAccess(() => {
    ok = project.executeTransaction((c) => {
      try { build((action) => { c.addAction(action); added++; }); } catch (e) { error = e; }
    }, label);
  });
  return { ok: ok && !error, partial: Boolean(error) && added > 0, error };
}
function guessType(target) {
  const id = target.compMatch + ":" + target.paramIndex;
  if (typeMemory[id]) return typeMemory[id];
  return target.compMatch.startsWith("AE.ADBE Lumetri") || id === "AE.ADBE Motion:6" ? "f" : "d";
}
const cleanLabel = (v) => (isText(v, 80) && v.trim() ? v.replace(/[\u0000-\u001f]/g, " ") : "Curva TTM");

/** Só aceita a biblioteca que os plugins TTM geram: uma sequência, com o nome do pedido e sem apontar para nenhum arquivo. */
function checkLibrary(xml, name) {
  const names = isText(xml, MAX_LIBRARY) ? xml.match(/<Name>TTM Motor [^<]*<\/Name>/g) || [] : [];
  if (!isText(xml, MAX_LIBRARY) || !xml.startsWith("<?xml") || /<!DOCTYPE|<!ENTITY/i.test(xml) ||
      (xml.match(/<Sequence ObjectUID=/g) || []).length !== 1 || !names.includes("<Name>" + name + "</Name>") ||
      /[a-z]:[\\/]|\\\\/i.test(xml)) fail("BAD_LIBRARY", "Biblioteca de curvas inválida. Nada foi importado.");
}
function currentSession(id) {
  if (session && Date.now() > session.until) session = null;
  if (!session || session.id !== id) fail("SESSION", "A preparação da curva expirou. Tente de novo.");
  return session;
}
async function findLibrarySequence(project, name) {
  return (await project.getSequences()).filter((s) => s.name === name)[0] || null;
}

const TEMPLATE_NAME = /^_AugLayer_tpl-[0-9]{10,16}$/;
const MAX_CLONES = 100;
const PLACE_TRIES = 5, STALE_TRIES = 20;
const SNAP_TICKS = 12700800000n; // 1/20 s: o Premiere encosta o clipe copiado no quadro (ou na amostra) mais próximo
const gap = (a, b) => (a > b ? a - b : b - a);
/** Quanto dois clipes podem se encostar sem contar como ocupado: nunca mais que meio clipe, senão um clipe de 1 quadro passaria despercebido. */
const touch = (a, b) => [SNAP_TICKS, (a.end - a.start) / 2n, (b.end - b.start) / 2n].reduce((x, y) => (y < x ? y : x));
const placeKey = (b) => [b.isAudio, b.track, b.start, b.end].join();
/**
 * Clipe que nasceu de cada pedido: o mais próximo, sem repetir. Clipes de 1 quadro colados cabem todos na mesma folga.
 * O som pode estar em outra trilha: o Premiere só põe 5.1 em trilha 5.1, e som comum fora dela.
 */
function matchPlaced(want, fresh) {
  const used = new Set(), found = want.map(() => null);
  for (const anyTrack of [false, true]) want.forEach((w, n) => {
    if (found[n] || (anyTrack && !w.isAudio)) return;
    const off = (b) => gap(b.start, w.start) + gap(b.end, w.end);
    const hit = fresh.filter((b) => !used.has(b) && b.isAudio === w.isAudio && (anyTrack || b.track === w.trackIndex) && gap(b.start, w.start) <= SNAP_TICKS && gap(b.end, w.end) <= SNAP_TICKS)
      .reduce((best, b) => (!best || off(b) < off(best) ? b : best), null);
    if (hit) { used.add(hit); found[n] = hit; }
  });
  return found;
}
/** Clipes de uma sequência, com tipo, trilha e tempos. */
async function sequenceItems(seq, isAudio) {
  const out = [], total = isAudio ? await seq.getAudioTrackCount() : await seq.getVideoTrackCount();
  for (let n = 0; n < total; n++) {
    const track = isAudio ? await seq.getAudioTrack(n) : await seq.getVideoTrack(n);
    for (const item of await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false)) {
      out.push({ item, isAudio, track: n, start: BigInt((await item.getStartTime()).ticks), end: BigInt((await item.getEndTime()).ticks) });
    }
  }
  return out;
}

const COMMANDS = {
  async hello() { return { version: VERSION, protocol: PROTOCOL, host: uxp.host.version, capabilities: capabilities() }; },

  /** Lê keyframes e mede os trechos vizinhos, para a parte de fora do trecho editado continuar igual. */
  async read({ props }) {
    if (!Array.isArray(props) || !props.length || props.length > MAX_PROPS) fail("BAD_REQUEST", "Pedido inválido.");
    const project = await activeProject(), cache = {}, out = [];
    let measured = 0;
    for (const p of props) {
      try {
        const param = await findParam(project, p.target, cache), ticks = p.target.keyTicks;
        if (!Array.isArray(p.spans) || !p.spans.length || p.spans.length >= ticks.length) fail("BAD_REQUEST", "Pedido inválido.");
        const values = {}, segments = {};
        const point = isPoint(keyValue(param, p.spans[0][0]));
        const add = async (a, b, n) => {
          const k = a + ":" + b;
          if ((measured += n) > MAX_READ_SAMPLES) fail("TOO_MANY", "Trechos demais de uma vez. Selecione menos.");
          if (!segments[k] || segments[k].samples.length < n) segments[k] = { samples: await sample(param, between(a, b, n)) };
        };
        for (const [a, b] of p.spans) {
          const i = ticks.indexOf(a), j = ticks.indexOf(b);
          if (i < 0 || j <= i) fail("KEYS_CHANGED", "Os keyframes mudaram. Selecione o clipe de novo.");
          for (const n of [i - 1, i, j, j + 1]) if (n >= 0 && n < ticks.length) values[ticks[n]] = keyValue(param, ticks[n]);
          if (i > 0) await add(ticks[i - 1], a, NEIGHBOR_SAMPLES);
          if (j < ticks.length - 1) await add(b, ticks[j + 1], NEIGHBOR_SAMPLES);
          // Caminho curvo só existe em propriedade de ponto e aparece fora da reta entre dois keyframes
          if (point) for (let n = i; n < j && n < i + 200; n++) { values[ticks[n]] = keyValue(param, ticks[n]); await add(ticks[n], ticks[n + 1], PATH_SAMPLES); }
        }
        out.push({ ok: true, name: param.displayName, point, values, segments });
      } catch (e) { out.push({ ok: false, code: e.code || "ERROR", error: message(e) }); }
    }
    return { props: out };
  },

  /**
   * Importa a biblioteca e guarda os keyframes com alças. O painel desfaz a importação logo depois.
   * O texto vem no próprio pedido e é gravado aqui, já conferido: ninguém troca o arquivo entre gravar e importar.
   */
  async prepare({ name, sequenceId, numeric, points, library }) {
    if (!isText(name, 80) || !LIBRARY_NAME.test(name)) fail("BAD_REQUEST", "Pedido inválido.");
    for (const n of [numeric, points]) if (!Number.isInteger(n) || n < 0 || n > MAX_KEYS) fail("BAD_REQUEST", "Pedido inválido.");
    checkLibrary(library, name);
    if (session && Date.now() < session.until) fail("BUSY", "O motor está terminando outra curva. Tente de novo.");
    const project = await activeProject();
    await activeSequence(project, sequenceId);
    const me = session = { id: name, name, until: Date.now() + SESSION_MS, d: [], f: [], p: [] };
    try {
      const t0 = Date.now();
      await fs.writeFile(DATA + LIBRARY_FILE, library, { encoding: "utf-8" });
      await project.importFiles([dataDir + "\\" + LIBRARY_FILE], true, await project.getRootItem(), false);
      const seq = await findLibrarySequence(project, name);
      if (!seq) fail("IMPORT", "O Premiere não importou a curva.");
      const clip = (await (await seq.getVideoTrack(0)).getTrackItems(ppro.Constants.TrackItemType.CLIP, false))[0];
      const chain = await clip.getComponentChain();
      let motion = null;
      for (let n = 0; n < chain.getComponentCount(); n++) if ((await chain.getComponentAtIndex(n).getMatchName()) === "AE.ADBE Motion") motion = chain.getComponentAtIndex(n);
      if (!motion) fail("IMPORT", "O Premiere não importou a curva.");
      for (const [kind, index, count] of [["p", 0, points], ["d", 1, numeric], ["f", 6, numeric]]) {
        if (!count) continue;
        const param = motion.getParam(index), list = param.getKeyframeListAsTickTimes();
        if (list.length !== count) fail("IMPORT", "O Premiere importou a curva incompleta.");
        for (const t of list) me[kind].push(param.getKeyframePtr(t));
      }
      return { session: me.id, ms: Date.now() - t0 };
    } catch (e) {
      if (!(await findLibrarySequence(project, name).catch(() => null))) session = null; // sem sobra: não precisa de limpeza
      throw e;
    }
  },

  /** Limpeza quando o painel não conseguiu desfazer a importação. Só apaga a sequência desta preparação. */
  async cancel({ session: id }) {
    const s = session && session.id === id ? session : null;
    if (!s) return { removed: false };
    session = null;
    const project = await activeProject(), seq = await findLibrarySequence(project, s.name);
    return { removed: seq ? Boolean(await project.deleteSequence(seq)) : false, left: Boolean(await findLibrarySequence(project, s.name)) };
  },

  /** Troca os keyframes dos trechos pelos que têm alças. Os valores são sempre os que já estavam no clipe. */
  async apply({ session: id, label, props, flip }) {
    const s = currentSession(id);
    if (!Array.isArray(props) || !props.length || props.length > MAX_PROPS) fail("BAD_REQUEST", "Pedido inválido.");
    const project = await activeProject(), cache = {}, jobs = [], used = { n: new Set(), p: new Set() };
    let total = 0;
    if (await findLibrarySequence(project, s.name)) fail("IMPORT_LEFT", "A importação temporária ainda está no projeto.");
    for (const [n, p] of props.entries()) {
      const param = await findParam(project, p.target, cache), ticks = p.target.keyTicks;
      if (!Array.isArray(p.ranges) || !p.ranges.length || !Array.isArray(p.keys) || !p.keys.length || !Array.isArray(p.measure) || !p.measure.every(isTicks)) fail("BAD_REQUEST", "Pedido inválido.");
      if ((total += p.measure.length) > MAX_SAMPLES) fail("BAD_REQUEST", "Pedido grande demais.");
      const originals = [], removed = new Set();
      for (const [a, b] of p.ranges) {
        const i = ticks.indexOf(a), j = ticks.indexOf(b);
        if (i < 0 || j <= i) fail("BAD_REQUEST", "Pedido inválido.");
        for (let k = i; k <= j; k++) { if (removed.has(ticks[k])) fail("BAD_REQUEST", "Pedido inválido."); removed.add(ticks[k]); originals.push([ticks[k], param.getKeyframePtr(tick(ticks[k]))]); }
      }
      const point = isPoint(keyValue(param, ticks[0])), kind = point ? "p" : (flip && flip.includes(n) ? (guessType(p.target) === "d" ? "f" : "d") : guessType(p.target));
      const keys = p.keys.map(([t, index]) => {
        const set = used[point ? "p" : "n"];
        if (!removed.has(t) || !isIndex(index) || !s[kind][index] || set.has(index)) fail("BAD_REQUEST", "Pedido inválido.");
        set.add(index);
        return { t, k: s[kind][index], v: keyValue(param, t) };
      });
      const expected = ticks.filter((t) => !removed.has(t)).concat(keys.map((k) => k.t)).sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
      jobs.push({ param, target: p.target, point, kind, ranges: p.ranges, keys, originals, expected, measure: p.measure, before: await sample(param, p.measure) });
    }
    // Tempo e valor entram antes: se algum for recusado, nada foi gravado ainda
    for (const j of jobs) for (const { t, k, v } of j.keys) { k.position = tick(t); k.value = j.point ? new ppro.PointF(v[0], v[1]) : v; }
    const done = transact(project, cleanLabel(label), (add) => {
      for (const j of jobs) {
        for (const [a, b] of j.ranges) add(j.param.createRemoveKeyframeRangeAction(tick(a), tick(b), false));
        for (const { k } of j.keys) add(j.param.createAddKeyframeAction(k));
      }
    });
    if (done.partial) return { wrote: true, partial: true, wrong: [], error: message(done.error) };
    if (!done.ok) fail("REFUSED", "O Premiere recusou a curva. Nada mudou.");
    // Tipo de número errado: o Premiere aceita calado e não grava. Quem chamou desfaz e repete com o outro tipo.
    const wrong = jobs.map((j, n) => (ticksOf(j.param).join() === j.expected.join() ? -1 : n)).filter((n) => n >= 0);
    if (wrong.length) return { wrote: true, wrong, retry: !flip && wrong.every((n) => !jobs[n].point) };
    session = null;
    const results = [];
    for (const j of jobs) {
      if (!j.point) typeMemory[j.target.compMatch + ":" + j.target.paramIndex] = j.kind;
      j.after = await sample(j.param, j.measure);
      results.push({ before: j.before, after: j.after });
    }
    undoLog.push({ id: s.id, jobs });
    if (undoLog.length > MAX_UNDO) undoLog.shift();
    return { wrote: true, wrong: [], undoId: s.id, props: results };
  },

  /**
   * Copia todos os clipes de um modelo do Augustinus para a sequência ativa, com efeitos, keyframes e som. Uma gravação = um Ctrl+Z.
   * Nunca cobre nada: se algum destino estiver ocupado, recusa antes de escrever.
   */
  async placeLayers({ sequenceId, templateName, startTicks, videoTrack, audioTrack, label }) {
    if (!isText(templateName, 80) || !TEMPLATE_NAME.test(templateName) || !isTicks(startTicks) || BigInt(startTicks) < 0n || !isIndex(videoTrack) || !isIndex(audioTrack)) fail("BAD_REQUEST", "Pedido inválido.");
    if (!canPlaceLayers()) fail("NO_CLONE", "Esta versão do Premiere não copia camadas entre sequências.");
    let project, seq, source;
    const load = async () => {
      project = await activeProject(); seq = await activeSequence(project, sequenceId);
      const template = await findLibrarySequence(project, templateName);
      if (!template || guidKey(template.guid) === guidKey(seq.guid)) fail("NO_TEMPLATE", "O modelo da macro não está no projeto.");
      source = (await sequenceItems(template, false)).concat(await sequenceItems(template, true));
    };
    await load();
    if (!source.length || source.length > MAX_CLONES) fail("BAD_TEMPLATE", "O modelo da macro está vazio ou grande demais.");
    const counts = { false: await seq.getVideoTrackCount(), true: await seq.getAudioTrackCount() };
    const at = BigInt(startTicks), want = source.map((s) => ({ isAudio: s.isAudio, trackIndex: s.track + (s.isAudio ? audioTrack : videoTrack), start: s.start + at, end: s.end + at }));
    const read = async () => (await sequenceItems(seq, false)).concat(await sequenceItems(seq, true));
    const busy = await read();
    for (const w of want) {
      if (w.trackIndex >= counts[w.isAudio]) fail("NO_TRACK", "Faltam trilhas para as camadas.");
      if (busy.some((b) => b.isAudio === w.isAudio && b.track === w.trackIndex && b.start + touch(b, w) < w.end && b.end > w.start + touch(b, w))) fail("OCCUPIED", "Há um clipe no lugar onde as camadas entrariam.");
    }
    // De vez em quando o Premiere invalida um objeto recém-criado ("no longer valid"). Medido no 26.5.4, com 21 clipes: criar e entregar
    // um por vez falha em 3% das vezes; preparar todos antes, em 11%; recriar na hora e reler tudo, 0 em 300.
    // Se mesmo assim entrou pela metade, quem chamou desfaz e repete.
    let stale = 0;
    const addClone = (add, item) => {
      for (let n = 0; ; n++) {
        try { return add(ppro.SequenceEditor.getEditor(seq).createCloneTrackItemAction(item, tick(startTicks), videoTrack, audioTrack, false, false)); }
        catch (e) { stale++; if (n >= STALE_TRIES) throw e; }
      }
    };
    let done = null;
    for (let tries = 0; tries < PLACE_TRIES && !(done && (done.ok || done.partial)); tries++) {
      if (tries) { await new Promise((r) => setTimeout(r, 60 * tries)); await load(); }
      if (source.length !== want.length) fail("BAD_TEMPLATE", "O modelo da macro mudou no meio do caminho. Tente de novo.");
      done = transact(project, cleanLabel(label), (add) => {
        for (const s of source) addClone(add, s.item);
      });
    }
    if (done.partial) return { wrote: true, missing: want.length, again: true, error: message(done.error) };
    if (!done.ok) fail("REFUSED", "O Premiere recusou as camadas. Nada mudou." + (done.error ? " (" + message(done.error) + ")" : ""));
    // O que já existia tem de continuar igual: um som desviado para outra trilha pode ter cortado um clipe
    const now = await read(), before = new Set(busy.map(placeKey)), kept = now.filter((b) => before.has(placeKey(b))).length;
    const found = matchPlaced(want, now.filter((b) => !before.has(placeKey(b))));
    const off = want.filter((w, n) => w.isAudio && (!found[n] || found[n].track !== w.trackIndex)).map((w) => w.trackIndex);
    return {
      wrote: true, stale, missing: found.filter((f) => !f).length, extra: now.length - busy.length - want.length, damaged: busy.length - kept,
      nextAudioTrack: off.length ? Math.max(...off) + 1 : null,
      placed: found.filter(Boolean).map((f) => ({ isAudio: f.isAudio, trackIndex: f.track, startTicks: String(f.start), endTicks: String(f.end) })),
    };
  },

  /** Devolve os keyframes originais, com as alças que tinham. Confere antes se ninguém mexeu depois. */
  async undo({ undoId, label }) {
    const n = undoLog.findIndex((u) => u.id === undoId);
    if (n < 0) fail("UNDO_GONE", "O motor não guarda mais essa curva.");
    const project = await activeProject(), u = undoLog[n], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const jobs = [];
    for (const j of u.jobs) {
      const param = await findParam(project, { ...j.target, keyTicks: j.expected }, {}).catch(async (e) => {
        if (e.code !== "KEYS_CHANGED") throw e;
        const back = await findParam(project, j.target, {}).catch(() => null);
        if (back && same(await sample(back, j.measure), j.before)) return null; // já voltou pelo Ctrl+Z do Premiere
        throw e;
      });
      if (!param) continue;
      const now = await sample(param, j.measure);
      if (same(now, j.before) && !same(j.before, j.after)) continue;
      if (!same(now, j.after)) fail("CHANGED", "Os keyframes foram editados depois da curva. Use o Ctrl+Z do Premiere.");
      jobs.push({ ...j, param });
    }
    if (jobs.length) {
      const done = transact(project, cleanLabel(label), (add) => {
        for (const j of jobs) {
          for (const [a, b] of j.ranges) add(j.param.createRemoveKeyframeRangeAction(tick(a), tick(b), false));
          for (const [, k] of j.originals) add(j.param.createAddKeyframeAction(k));
        }
      });
      if (done.partial) fail("UNDO_PARTIAL", "O desfazer parou no meio. Aperte Ctrl+Z no Premiere uma vez.");
      if (!done.ok) fail("REFUSED", "O Premiere recusou desfazer. Use o Ctrl+Z dele.");
      for (const j of jobs) if (ticksOf(j.param).join() !== j.target.keyTicks.join()) fail("UNDO_PARTIAL", "O desfazer não voltou tudo. Use o Ctrl+Z do Premiere.");
    }
    undoLog.splice(n, 1);
    return { restored: jobs.length, already: u.jobs.length - jobs.length };
  },
};

function canPlaceLayers() {
  try { return typeof ppro.SequenceEditor.getEditor === "function"; } catch (e) { return false; }
}

/** O que esta versão do Premiere tem de verdade. Funções do 27 só devem ser usadas quando aparecerem aqui. */
function capabilities() {
  const has = (o, n) => { try { return Boolean(o) && typeof o[n] === "function"; } catch (e) { return false; } };
  const cls = (n) => { try { return n in ppro && Boolean(ppro[n]); } catch (e) { return false; } };
  return {
    nativeCurves: has(ppro.Project, "getActiveProject"),
    placeLayers: canPlaceLayers(),
    transcribe: has(ppro.Transcript, "transcribeClipProjectItem"),
    transcriptJson: has(ppro.Transcript, "exportToJSON"),
    mogrtText: cls("MogrtText"), effectPresets: cls("EffectPresets"), projectActions: cls("ProjectActions"), clipSpeed: cls("ClipSpeed"),
  };
}

async function writeJson(file, data) { await fs.writeFile(DATA + file, JSON.stringify(data), { encoding: "utf-8" }); }
async function handle(file) {
  let req, size = 0;
  try { size = (await fs.lstat(DATA + file)).size; } catch (e) {}
  if (size > MAX_REQUEST_BYTES) { await fs.unlink(DATA + file); return true; }
  try { req = JSON.parse(await fs.readFile(DATA + file, { encoding: "utf-8" })); } catch (e) { return false; } // ainda sendo gravado
  await fs.unlink(DATA + file);
  const id = file.slice(4, -5);
  if (!req || req.id !== id || !(Date.now() < req.until) || req.until > Date.now() + 600000) return true; // pedido velho nunca roda
  let res;
  try {
    if (req.protocol !== PROTOCOL) fail("PROTOCOL", "Plugin e Motor TTM são de versões diferentes. Atualize pelo HUB.");
    if (!Object.prototype.hasOwnProperty.call(COMMANDS, req.command)) fail("BAD_REQUEST", "Comando desconhecido.");
    res = { ok: true, data: await COMMANDS[req.command](req.args || {}) };
  } catch (e) { res = { ok: false, code: e.code || "ERROR", error: message(e) }; }
  res.id = id;
  // O arquivo final só aparece pronto: quem lê nunca pega pela metade
  await writeJson("tmp-" + id + ".json", res);
  await fs.rename(DATA + "tmp-" + id + ".json", DATA + "res-" + id + ".json");
  return true;
}

(async () => {
  let last = Date.now(), bad = {};
  dataDir = (await uxp.storage.localFileSystem.getDataFolder()).nativePath.replace(/[\\/]+$/, "");
  for (const f of await fs.readdir(DATA)) if (/^(req|res|tmp)-[a-f0-9-]{36}\.json$/.test(f)) await fs.unlink(DATA + f).catch(() => {});
  await writeJson("alive.json", { startedAt: Date.now(), version: VERSION, protocol: PROTOCOL, host: uxp.host.version, capabilities: capabilities() });
  for (;;) {
    try {
      for (const f of await fs.readdir(DATA)) {
        if (!/^req-[a-f0-9-]{36}\.json$/.test(f)) continue;
        last = Date.now();
        if (!(await handle(f)) && (bad[f] = (bad[f] || 0) + 1) > 100) { delete bad[f]; await fs.unlink(DATA + f).catch(() => {}); }
      }
    } catch (e) { console.error("Motor TTM: " + message(e)); }
    // Parado custa quase nada; logo depois de um pedido responde rápido
    await new Promise((r) => setTimeout(r, Date.now() - last < 5000 ? 15 : 120));
  }
})().catch((e) => console.error("Motor TTM não iniciou: " + message(e)));
