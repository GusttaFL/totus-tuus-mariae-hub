"use strict";
// Issues 1 e 2: macro com várias camadas empilhadas e gravação dos botões do mouse no painel encaixado.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const core = require("../plugins/augustinus/lib/core-bridge"), S = require("./helpers/premiere-sim.js");
const cap = require("../plugins/augustinus/client/panel/keybind-capture.js");

const SEC = 254016000000n, at = (s) => String(BigInt(Math.round(s * 1000)) * SEC / 1000n);
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

/** tracks: uma lista por trilha, de baixo para cima, com [id, nome, inicio, fim] em segundos. */
function project(tracks, audio) {
  const items = tracks.flat(), sound = audio || [[]];
  return zlib.gzipSync(Buffer.from(`<?xml version="1.0" encoding="UTF-8" ?>
<PremiereData Version="3">
	<Project ObjectRef="1"/>
	<Project ObjectID="1" ClassID="p" Version="45">
		<RootProjectItem ObjectURef="root"/>
	</Project>
	<RootProjectItem ObjectUID="root" ClassID="r" Version="1">
		<ProjectItemContainer Version="1">
			<Items Version="1">
				<Item Index="0" ObjectURef="cpi"/>
			</Items>
		</ProjectItemContainer>
	</RootProjectItem>
	<ClipProjectItem ObjectUID="cpi" ClassID="c" Version="1">
		<ProjectItem Version="1"><Name>TIMELINE</Name></ProjectItem>
		<MasterClip ObjectURef="mc"/>
	</ClipProjectItem>
	<MasterClip ObjectUID="mc" ClassID="m" Version="12">
		<Clips Version="1"><Clip Index="0" ObjectRef="43"/></Clips>
		<Name>TIMELINE</Name>
	</MasterClip>
	<VideoClip ObjectID="43" ClassID="v" Version="11">
		<Clip Version="18"><Source ObjectRef="61"/></Clip>
	</VideoClip>
	<VideoSequenceSource ObjectID="61" ClassID="s" Version="3">
		<SequenceSource Version="4"><Sequence ObjectURef="seq"/></SequenceSource>
		<OriginalDuration>999</OriginalDuration>
	</VideoSequenceSource>
	<Sequence ObjectUID="seq" ClassID="q" Version="12">
		<TrackGroups Version="1">
			<TrackGroup Version="1" Index="0"><First>228cda18</First><Second ObjectRef="95"/></TrackGroup>
			<TrackGroup Version="1" Index="1"><First>80b8e3d5</First><Second ObjectRef="96"/></TrackGroup>
		</TrackGroups>
		<Name>TIMELINE</Name>
	</Sequence>
	<VideoTrackGroup ObjectID="95" ClassID="g" Version="13">
		<TrackGroup Version="1">
			<Tracks Version="1">
${tracks.map((_, n) => `				<Track Index="${n}" ObjectURef="vt-${n}"/>`).join("\n")}
			</Tracks>
			<FrameRate>8467200000</FrameRate>
			<NextTrackID>9</NextTrackID>
		</TrackGroup>
		<FrameRect>0,0,1920,1080</FrameRect>
	</VideoTrackGroup>
	<AudioTrackGroup ObjectID="96" ClassID="g" Version="6">
		<TrackGroup Version="1">
			<Tracks Version="1">
${sound.map((_, n) => `				<Track Index="${n}" ObjectURef="at-${n}"/>`).join("\n")}
			</Tracks>
			<FrameRate>5292000</FrameRate>
			<NextTrackID>9</NextTrackID>
		</TrackGroup>
		<MasterTrack ObjectRef="97"/>
	</AudioTrackGroup>
	<AudioMixTrack ObjectID="97" ClassID="x" Version="4">
		<Inlet ObjectRef="98"/>
	</AudioMixTrack>
	<AudioTrackInlet ObjectID="98" ClassID="y" Version="4">
		<Sources Version="1">
${sound.map((_, n) => `			<Source Index="${n}" ObjectURef="at-${n}"/>`).join("\n")}
		</Sources>
	</AudioTrackInlet>
${[["Video", "vt", tracks], ["Audio", "at", sound]].flatMap(([T, uid, all]) => all.map((list, n) => `	<${T}ClipTrack ObjectUID="${uid}-${n}" ClassID="t" Version="1">
		<ClipTrack Version="2">
			<Track Version="4"><Index>${n}</Index><ID>${n + 2}</ID></Track>
			<ClipItems Version="3"><TrackItems Version="1">${list.map((c, k) => `<TrackItem Index="${k}" ObjectRef="${c[0]}"/>`).join("")}</TrackItems></ClipItems>
			<TransitionItems Version="3"></TransitionItems>
		</ClipTrack>
	</${T}ClipTrack>`)).join("\n")}
${items.map((i) => ["Video", ...i]).concat(sound.flat().map((i) => ["Audio", ...i])).map(([T, id, name, a, b]) => `	<${T}ClipTrackItem ObjectID="${id}" ClassID="i" Version="8">
		<ClipTrackItem Version="8">
			<TrackItem Version="4">
${a ? `				<Start>${at(a)}</Start>\n` : ""}				<End>${at(b)}</End>
			</TrackItem>
			<SubClip ObjectRef="${id + 500}"/>
		</ClipTrackItem>
	</${T}ClipTrackItem>
	<SubClip ObjectID="${id + 500}" ClassID="u" Version="6">
		<Name>${name}</Name>
	</SubClip>`).join("\n")}
</PremiereData>
`));
}
const layer = (track, a, b, name) => ({ trackIndex: track, startTicks: at(a), endTicks: at(b), clipName: name });
/** O que ficou no arquivo: para cada trilha, os itens com nome e tempos em segundos. */
function content(xml, kind) {
  const T = kind || "Video", group = kind ? "96" : "95";
  const block = (tag, attr, id) => new RegExp(`<${tag} ${attr}="${id}"[\\s\\S]*?</${tag}>`).exec(xml)[0];
  const num = (s, tag) => { const m = new RegExp(`<${tag}>(\\d+)</${tag}>`).exec(s); return m ? Number(m[1]) / Number(SEC) : 0; };
  return [...block(T + "TrackGroup", "ObjectID", group).matchAll(/<Track Index="(\d+)" ObjectURef="([^"]+)"/g)].map((t, n) => {
    const track = block(T + "ClipTrack", "ObjectUID", t[2]);
    assert.deepEqual([Number(t[1]), /<Index>(\d+)<\/Index>/.exec(track)[1], /<ID>(\d+)<\/ID>/.exec(track)[1]], [n, String(n), String(n + 2)], "trilha renumerada");
    return [...track.matchAll(/<TrackItem Index="\d+" ObjectRef="(\d+)"/g)].map((i) => {
      const item = block(T + "ClipTrackItem", "ObjectID", i[1]);
      return [/<Name>([^<]*)</.exec(block("SubClip", "ObjectID", Number(i[1]) + 500))[1], num(item, "Start"), num(item, "End")];
    });
  });
}

test("issue 1: Color Matte + Camada de Ajuste + Color Matte empilhadas ficam as três, na ordem e nos tempos", () => {
  const file = project([[[101, "video de baixo", 0, 60]], [[102, "Matte A", 10, 14]], [[103, "Ajuste", 10, 14]], [[104, "Matte B", 11, 13]]]);
  const iso = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", templateSeqName: "_AugLayer_x",
    layers: [layer(3, 11, 13, "Matte B"), layer(1, 10, 14, "Matte A"), layer(2, 10, 14, "Ajuste")] });
  assert.deepEqual(content(iso.xml), [[["Matte A", 0, 4]], [["Ajuste", 0, 4]], [["Matte B", 1, 3]]]);
  assert.deepEqual([iso.extracted.layerCount, iso.extracted.trackCount, iso.extracted.durationTicks], [3, 3, 4n * SEC]);
  assert.match(iso.xml, /<NextTrackID>5</);
  assert.match(iso.xml, new RegExp(`<OriginalDuration>${4n * SEC}<`));
  assert.ok(!iso.xml.includes("video de baixo"), "o que não foi selecionado não entra");
});
test("issue 1: trilha vazia no meio some, clipes na mesma trilha continuam nela e uma camada só fica como antes", () => {
  const file = project([[[101, "A", 5, 6], [102, "B", 7, 9]], [[103, "fora", 5, 9]], [[104, "C", 6, 8]]]);
  const iso = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers: [layer(0, 7, 9, "B"), layer(0, 5, 6, "A"), layer(2, 6, 8, "C")] });
  assert.deepEqual(content(iso.xml), [[["A", 0, 1], ["B", 2, 4]], [["C", 1, 3]]]);
  for (const layers of [undefined, [layer(2, 6, 8, "C")]]) {
    const one = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers, ...layer(2, 6, 8, "C") });
    assert.deepEqual(content(one.xml), [[["C", 0, 2]]]);
    assert.equal(one.extracted.layerCount, 1);
  }
});
test("issue 1: camada que não está no arquivo é erro, nunca outra no lugar; .mogrt recusa mais de uma", () => {
  const file = project([[[101, "A", 0, 4]], [[102, "B", 0, 4]]]);
  assert.throws(() => core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers: [layer(0, 0, 4, "A"), layer(1, 20, 24, "B")] }), /B.*nao encontrada/);
  assert.throws(() => core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers: [layer(0, 0, 4, "A"), layer(1, 0, 4, "B"), layer(1, 0, 4, "B")] }), /nao encontrada|já/);
  assert.throws(() => core.buildMogrtFromPrproj(file, { name: "x", sequenceId: "seq", layers: [layer(0, 0, 4, "A"), layer(1, 0, 4, "B")] }), /Nest/);
});
test("gravar seleção: os áudios escolhidos vão junto, em sincronia, e os outros ficam de fora", () => {
  const file = project([[[101, "Texto", 10, 14]]], [[[201, "musica", 0, 60]], [[202, "whoosh", 9, 11], [203, "boom", 13, 15]]]);
  const layers = [layer(0, 10, 14, "Texto"), { ...layer(1, 9, 11, "whoosh"), isAudio: true }, { ...layer(1, 13, 15, "boom"), isAudio: true }];
  const iso = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers });
  assert.deepEqual(content(iso.xml), [[["Texto", 1, 5]]]);
  assert.deepEqual(content(iso.xml, "Audio"), [[["whoosh", 0, 2], ["boom", 4, 6]]]);
  assert.match(iso.xml, /<Sources Version="1">\s*<Source Index="0" ObjectURef="at-1"\/>\s*<\/Sources>/);
  assert.ok(!iso.xml.includes("musica"));
  assert.deepEqual([iso.extracted.layerCount, iso.extracted.audioCount, iso.extracted.trackCount, iso.extracted.audioTrackCount, iso.extracted.durationTicks], [1, 2, 1, 1, 6n * SEC]);
  const mudo = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", ...layer(0, 10, 14, "Texto") });
  assert.deepEqual(content(mudo.xml, "Audio"), [[]], "sem áudio escolhido fica uma trilha vazia, como antes");
});

/** Põe no projeto grupos e transições como o Premiere 26.5.4 grava. trs: [id, inicio, fim, saindo, entrando]. */
function withExtras(file, groups, trs) {
  let xml = zlib.gunzipSync(file).toString();
  const refs = (ids) => `<TrackItems Version="1">${ids.map((id, n) => `<TrackItem Index="${n}" ObjectRef="${id}"/>`).join("")}</TrackItems>`;
  xml = xml.replace("		<TrackGroups Version", () => `		<PersistentGroupContainer Version="1">
			<LinkContainer Version="1">
			</LinkContainer>
			<Groups Version="1">${groups.map((_, n) => `<Group Index="${n}" ObjectRef="${900 + n}"/>`).join("")}</Groups>
		</PersistentGroupContainer>
		<TrackGroups Version`);
  for (const [id, a, b, out, into] of trs) {
    if (out) xml = xml.replace(`<SubClip ObjectRef="${out + 500}"/>`, (m) => m + `
			<TailTransition ObjectRef="${id}"/>`);
    if (into) xml = xml.replace(`<SubClip ObjectRef="${into + 500}"/>`, (m) => m + `
			<HeadTransition ObjectRef="${id}"/>`);
    xml = xml.replace("</PremiereData>", () => `	<VideoTransitionTrackItem ObjectID="${id}" ClassID="z" Version="4">
		<TrackItem Version="4">
			<Start>${at(a)}</Start>
			<End>${at(b)}</End>
		</TrackItem>
		<HasOutgoingClip>${Boolean(out)}</HasOutgoingClip>
		<HasIncomingClip>${Boolean(into)}</HasIncomingClip>
	</VideoTransitionTrackItem>
</PremiereData>`);
  }
  return zlib.gzipSync(Buffer.from(xml.replace("</PremiereData>", () => groups.map((ids, n) => `	<PersistentGroup ObjectID="${900 + n}" ClassID="w" Version="1">
		${refs(ids)}
	</PersistentGroup>
`).join("") + "</PremiereData>")));
}
test("issue 1: clipes agrupados em outro ponto da timeline não vão junto", () => {
  const file = withExtras(project([[[101, "A", 5, 7], [102, "outro", 20, 22]], [[103, "B", 5, 7], [104, "outro 2", 20, 22]]]), [[102, 104], [101, 102]], []);
  const iso = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers: [layer(0, 5, 7, "A"), layer(1, 5, 7, "B")] });
  assert.deepEqual(content(iso.xml), [[["A", 0, 2]], [["B", 0, 2]]]);
  assert.ok(!/outro|<Groups|<PersistentGroup /.test(iso.xml));
  assert.equal((iso.xml.match(/<VideoClipTrackItem /g) || []).length, 2);
});
/** O Premiere grava o dado binário no primeiro uso; nos seguintes, só a etiqueta com o mesmo BinaryHash. */
function withBinaries(file, uses) {
  let xml = zlib.gunzipSync(file).toString();
  for (const [clip, hash, data] of uses) {
    const tag = `<ModificationState Encoding="base64" BinaryHash="${hash}"`;
    xml = xml.replace(`<SubClip ObjectRef="${clip + 500}"/>`, (m) => m + "\n\t\t\t" + tag + (data ? `>${data}\n\t\t\t</ModificationState>` : "/>"));
  }
  return zlib.gzipSync(Buffer.from(xml));
}
const binaries = (xml) => [...xml.matchAll(/BinaryHash="([^"]+)"(?:\/>|>([^<]*)<)/g)].map((m) => [m[1], (m[2] || "").trim()]);
test("efeito repetido na timeline: o dado que estava só no clipe de fora vai para o primeiro clipe escolhido (arquivo danificado)", () => {
  const base = project([[[101, "de fora", 0, 3], [102, "A", 5, 7]], [[103, "B", 5, 7]]]), only = { sequenceId: "seq", layers: [layer(0, 5, 7, "A"), layer(1, 5, 7, "B")] };
  const iso = core.buildIsolatedPrprojFromExport(withBinaries(base, [[101, "h1", "AR8=$&$1"], [102, "h1"], [103, "h1"]]), only);
  assert.deepEqual(binaries(iso.xml), [["h1", "AR8=$&$1"], ["h1", ""]]);
  assert.deepEqual(binaries(core.buildIsolatedPrprojFromExport(withBinaries(base, [[102, "h2", "QUJD"], [103, "h2"]]), only).xml), [["h2", "QUJD"], ["h2", ""]], "o que já estava certo não muda");
  assert.throws(() => core.buildIsolatedPrprojFromExport(withBinaries(base, [[102, "h3"]]), only), /Nada foi salvo/);
});
test("transições: vai a que tem todos os clipes escolhidos; a que depende de um clipe de fora sai do clipe também", () => {
  const file = withExtras(project([[[101, "A", 5, 7], [102, "B", 7, 9], [103, "fora", 9, 12]]]), [], [[701, 5, 5.5, 0, 101], [702, 6.5, 7.5, 101, 102], [703, 8.5, 9.5, 102, 103]]);
  const iso = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", layers: [layer(0, 5, 7, "A"), layer(0, 7, 9, "B")] });
  const inTrack = /<TransitionItems[\s\S]*?<\/TransitionItems>/.exec(iso.xml)[0];
  assert.deepEqual([...inTrack.matchAll(/ObjectRef="(\d+)"/g)].map((m) => m[1]), ["701", "702"]);
  assert.ok(!iso.xml.includes('"703"'));
  const times = (id) => { const b = new RegExp(`ObjectID="${id}"[\\s\\S]*?</VideoTransitionTrackItem>`).exec(iso.xml)[0]; return ["Start", "End"].map((k) => Number((new RegExp(`<${k}>(\\d+)<`).exec(b) || [0, 0])[1]) / Number(SEC)); };
  assert.deepEqual([times(701), times(702)], [[0, 0.5], [1.5, 2.5]]);
});

test("issue 1: o Premiere entrega todas as camadas e áudios selecionados e a duração do conjunto", () => {
  const host = read("plugins/augustinus/host/PPRO.jsx");
  const body = host.slice(host.indexOf("function captureLayerTemplate"), host.indexOf("function placeLayerTemplateItem"));
  assert.ok(!/\.remove\(|clone\(\)[^!]/.test(body.replace(/never calls[^\n]*/, "")), "só lê a timeline");
  const sim = S.createPremiere({}), item = (n, o) => sim.Item(n, o || {});
  const adj = sim.put("video", 2, item("Ajuste", { adj: true }), 10, 4), a = sim.put("video", 1, item("Matte A"), 10, 4), b = sim.put("video", 3, item("Matte B"), 11, 5);
  const som = sim.put("audio", 0, item("som", { isAudio: true }), 9, 2);
  const written = [];
  sim.seq.exportAsProject = (p) => { written.push(p); fs.writeFileSync(p, "x"); return true; };
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "ttm-camadas-"));
  try {
    const run = sim.load("augustinus");
    sim.select(som, adj, a, b);
    const r = run("captureLayerTemplate", { outputPath: path.join(dir, "raw.prproj"), templateSeqName: "t" });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.data.layers.map((l) => [l.isAudio, l.trackIndex, l.clipName]), [[true, 0, "som"], [false, 2, "Ajuste"], [false, 1, "Matte A"], [false, 3, "Matte B"]]);
    assert.deepEqual([r.data.clipName, r.data.trackIndex], ["Ajuste", 2], "o nome vem do vídeo");
    assert.ok(Math.abs(r.data.durationSec - 7) < 0.01, "de 9 a 16 s");
    assert.equal(r.data.hasAdjustment, true);
    sim.select(som);
    assert.equal(run("captureLayerTemplate", { outputPath: path.join(dir, "raw.prproj") }).ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("issue 1: a macro guarda quantas camadas tem; macro antiga vale 1 e valor estranho é recusado", () => {
  const macro = (extra) => core.validateMacro({ id: "m", name: "M", targetMode: "layer_template", steps: [], layerTemplate: { kind: "prproj", templateFile: "tpl-1.prproj", ...extra } });
  assert.equal(macro({}).value.layerTemplate.layerCount, 1);
  assert.equal(macro({ layerCount: 3 }).value.layerTemplate.layerCount, 3);
  assert.equal(macro({}).value.layerTemplate.insertAs, "nest");
  assert.equal(macro({ layerCount: 3, trackCount: 2, audioCount: 1, insertAs: "layers" }).value.layerTemplate.insertAs, "layers");
  for (const bad of [{ insertAs: "x" }, { audioCount: -1 }, { layerCount: 1, trackCount: 2 }, { audioTrackCount: 1 }]) assert.equal(macro(bad).ok, false, JSON.stringify(bad));
  for (const bad of [0, 51, 1.5, "x", null]) assert.equal(macro({ layerCount: bad }).ok, false, String(bad));
});

// ---- camadas soltas: host e Motor TTM de verdade, contra os dois simuladores
async function rig(t, o) {
  const F = require("./helpers/fake-uxp-premiere"), { createLayerMacro } = require("../plugins/augustinus/lib/layer-macro.js");
  const opts = o || {}, sim = S.createPremiere({}), clip = (a, b) => new F.Clip(at(a), at(b), []), name = "_AugLayer_tpl-1700000000000";
  sim.root.children.push(sim.Item(name, { isSequence: true, durSec: 4, hasAudio: true }));
  sim.addTrack("video"); sim.addTrack("audio");
  if (opts.busy) opts.busy(sim);
  sim.cti = 20;
  const run = sim.load("augustinus"), dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "ttm-soltas-")), calls = [];
  let world = null;
  // As trilhas do motor são criadas a partir do que o host deixou pronto
  const evalHost = async (fn, p) => {
    calls.push(fn);
    if (fn === "motorUndoStep") { world.undo(); return { ok: true, data: {} }; }
    if (fn === "finishLayerMacro") for (const x of p.placed) {
      const c = sim.put(x.isAudio ? "audio" : "video", x.trackIndex, sim.Item("copia"), 0, 1); c.start = Number(x.startTicks); c.end = Number(x.endTicks);
    }
    const r = run(fn, p);
    if (fn === "prepareLayerMacro" && r.ok) {
      const mirror = (list) => list.map((tr) => tr.clips.map((c) => new F.Clip(String(c.start), String(c.end), [])));
      world.sequences[0].tracks = mirror(sim.raw.video); world.sequences[0].audio = mirror(sim.raw.audio);
      if (opts.late) opts.late(world.sequences[0], clip);
    }
    return r;
  };
  const tpl = new F.Sequence(name, "tpl", [[clip(0, 4)], [clip(1, 3)]], [[clip(0, 2)]]);
  if (!opts.noMotor) {
    world = F.createFake({ dir, sequences: [new F.Sequence("Seq", "seq-1", [], []), tpl], noClone: opts.noClone, dropClone: opts.dropClone, frame: opts.frame });
    while (!fs.existsSync(path.join(dir, "alive.json"))) await new Promise((k) => setTimeout(k, 5));
  }
  t.after(() => { if (world) world.stop(); setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 50); });
  const macro = { name: "Combo", targetMode: "layer_template", steps: [], layerTemplate: { kind: "prproj", insertAs: "layers", templateSeqName: name, resolvedTemplatePath: "C:\\t.prproj", layerCount: 2, trackCount: 2, audioCount: 1, audioTrackCount: 1, durationSec: 4, align: "playhead", durationMode: "original" } };
  const motor = opts.noMotor ? core.createMotorClient({ appData: dir }) : core.createMotorClient({ dir });
  return { sim, calls, run, world, go: () => createLayerMacro({ core, evalHost, motor }).run(macro), seq: () => world.sequences[0] };
}
const spans = (tracks) => tracks.map((tr) => tr.map((c) => [Number(c.a) / Number(SEC), Number(c.b) / Number(SEC)]));

test("camadas soltas: vídeo e áudio voltam na agulha, em trilhas livres, com um Ctrl+Z e o botão Desfazer", async (t) => {
  const w = await rig(t, { busy: (sim) => { sim.put("video", 0, sim.Item("base"), 0, 60); sim.put("audio", 0, sim.Item("fala"), 0, 60); } }), r = await w.go();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.data.warnings, []);
  assert.equal(r.data.placedLayerTemplates, 3);
  assert.deepEqual(spans(w.seq().tracks), [[[0, 60]], [[20, 24]], [[21, 23]]]);
  assert.deepEqual(spans(w.seq().audio), [[[0, 60]], [[20, 22]]]);
  assert.equal(w.world.history.length, 1);
  assert.equal(w.run("undoLastApply").data.removedLayers, 3);
  assert.deepEqual([w.sim.raw.video, w.sim.raw.audio].map((k) => k.map((x) => x.clips.length)), [[1, 0, 0], [1, 0]], "o resto da timeline continua");
});
test("camadas soltas: sem o motor, com motor antigo ou cópia incompleta entram como Nest, com aviso", async (t) => {
  for (const [opts, text] of [[{ noMotor: true }, /Motor TTM/], [{ noClone: true }, /atualize o Motor/], [{ dropClone: (c) => c.a === at(1) }, /não copiou todas/]]) {
    const w = await rig(t, opts), r = await w.go();
    assert.equal(r.ok, true, r.error);
    assert.match(r.data.warnings.join(), text);
    assert.equal(w.calls.at(-1), "runMacro");
    if (opts.dropClone) assert.deepEqual([w.calls.includes("motorUndoStep"), spans(w.seq().tracks).flat().length], [true, 0], "a cópia pela metade saiu");
  }
});
test("camadas soltas: se alguém ocupar o lugar no meio do caminho, nada é coberto", async (t) => {
  const w = await rig(t, { late: (seq, clip) => { seq.audio[0] = [clip(21, 30)]; } }), r = await w.go();
  assert.equal(r.ok, false);
  assert.match(r.error, /Há um clipe no lugar/);
  assert.equal(w.world.history.length, 0);
});
test("bloco único não cai em cima do áudio que já existe, e o Desfazer tira imagem e som", async (t) => {
  const w = await rig(t, { noMotor: true, busy: (sim) => { sim.put("audio", 0, sim.Item("fala"), 0, 60); } });
  assert.equal((await w.go()).ok, true);
  const count = () => [w.sim.raw.video, w.sim.raw.audio].map((k) => k.reduce((n, x) => n + x.clips.length, 0));
  assert.deepEqual(w.sim.raw.audio[0].clips.map((c) => c.end - c.start), [60 * S.TICKS]);
  assert.deepEqual(count(), [1, 2]);
  assert.equal(w.run("undoLastApply").ok, true);
  assert.deepEqual(count(), [0, 1]);
});
test("camadas soltas: o arredondamento do Premiere para o quadro não vira erro, e entram acima do que já existe", async (t) => {
  const w = await rig(t, { frame: 8475667200, busy: (sim) => { sim.addTrack("video"); sim.addTrack("video"); sim.put("video", 2, sim.Item("titulo"), 19, 3); } }), r = await w.go();
  assert.deepEqual([r.ok, r.data.warnings, r.data.placedLayerTemplates], [true, [], 3]);
  assert.deepEqual(w.seq().tracks.map((x) => x.length), [0, 0, 1, 1, 1]);
  assert.equal(w.run("undoLastApply").data.removedLayers, 3);
});

test("issue 2: painel encaixado entende Mouse4, Mouse5, botão do meio e scroll com Ctrl, Alt ou Shift", () => {
  const down = (button, m) => cap.fromMouseDown({ button, ...m }), wheel = (deltaY, m) => cap.fromWheel({ deltaY, ...m });
  assert.deepEqual([down(1), down(3), down(4), down(3, { ctrlKey: true, shiftKey: true })], ["MouseMiddle", "Mouse4", "Mouse5", "Ctrl+Shift+Mouse4"]);
  assert.deepEqual([wheel(-100, { ctrlKey: true }), wheel(100, { altKey: true })], ["Ctrl+WheelUp", "Alt+WheelDown"]);
  assert.equal(cap.fromWheel({ deltaY: 0, deltaX: 100, shiftKey: true }), "Shift+WheelDown");
  assert.deepEqual([down(0), down(2), wheel(100), wheel(0, { ctrlKey: true })], ["", "", "", ""], "clique comum e scroll solto nunca viram atalho");
  const key = (k, m) => cap.fromKey({ key: k, ...m });
  assert.deepEqual([key("f5"), key("k", { ctrlKey: true }), key(" ", { altKey: true }), cap.fromKey({ key: "1", code: "Numpad1" }), key("k"), key("Shift", { shiftKey: true })], ["F5", "Ctrl+K", "Alt+Space", "Numpad1", "", ""]);
  for (const c of [down(1), down(3), down(4), wheel(-1, { ctrlKey: true }), key("F5"), key("k", { ctrlKey: true })]) assert.equal(core.validateKeybindTrigger(c).value, c, "o serviço aceita o mesmo nome");
});
test("issue 2: a aba Atalhos avisa quando a barra não está ouvindo", () => {
  assert.equal(cap.serviceWarning({ overlayStatus: "running", hookError: "" }), null);
  assert.equal(cap.serviceWarning({ overlayStatus: "starting" }), null);
  assert.deepEqual(["stopped", "error", "missing_binary"].map((s) => cap.serviceWarning({ overlayStatus: s }).canRestart), [true, true, false]);
  assert.match(cap.serviceWarning({ overlayStatus: "running", hookError: "o mouse" }).text, /ouvir o mouse/);
});
test("issue 2: a barra engole o soltar do botão, confere se o Windows aceitou ouvir e só grava com o Premiere na frente", () => {
  const cs = read("packages/overlay-host/src/OverlayHost.cs");
  assert.match(cs, /WM_MBUTTONUP = 0x0208/); assert.match(cs, /WM_XBUTTONUP = 0x020C/);
  assert.match(cs, /_swallowUp\.Remove\(released\)\) return \(IntPtr\)1/);
  assert.equal(cs.split("if (!isWheel) _swallowUp.Add(mouseKind);").length, 3, "na gravação e no disparo");
  assert.match(cs, /_mouseHookHandle == IntPtr\.Zero\) hookError/);
  assert.match(cs, /private bool IsPanelCapturing\(\)[\s\S]{0,400}return IsPremiereStrictlyForeground\(\);/);
  const html = read("plugins/augustinus/client/panel/index.html");
  assert.ok(html.indexOf('src="keybind-capture.js"') < html.indexOf('src="app.js"') && html.includes('src="keybind-capture.js"'));
});
