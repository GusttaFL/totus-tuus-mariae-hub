"use strict";

// Testes contra o Premiere simulado rígido (tests/helpers/premiere-sim.js).
// Fuzz maior: TTM_FUZZ=5000 node --test tests/premiere-rigido.test.js
var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var S = require("./helpers/premiere-sim.js");
var TICKS = S.TICKS;

function scalePreset(name) {
  return { name: name, anchorMode: "anchor_in", components: [{
    mediaType: "video", matchName: "AE.Transform", displayName: "Transform",
    params: [{ name: "Amount", propIndex: 0, propCount: 2, controlType: 2, value: null, keyframes: [
      { offsetFromIn: 0, value: 100, interpolation: 5 }, { offsetFromIn: 1, value: 120, interpolation: 5 }] }]
  }] };
}
function adjMacro(name, adjustment, steps) {
  return { name: name, targetMode: "adjustment", adjustment: Object.assign({ durationMode: "clip", align: "clip_start", scope: "span_selection" }, adjustment), steps: steps, templatesPrproj: "" };
}
var label = function (n, on) { return { type: "setColorLabel", colorIndex: n, enabled: on !== false }; };
var preset = function (n) { return { type: "applyPreset", name: n, preset: scalePreset(n) }; };

function project(opts) {
  var sim = S.createPremiere(opts);
  var media = sim.Item("Cena 3.mov", { path: "C:\\v.mov", durSec: 60, label: 2 });
  sim.root.children.push(media);
  var adj = sim.Item("Adjustment Layer", { adj: true, durSec: 5, label: 6 });
  sim.root.children.push(adj);
  sim.media = media;
  sim.adj = adj;
  return sim;
}

test("cor: só a camada do macro que pede cor muda, em qualquer ordem", function () {
  var plain = adjMacro("Zoom 20% slow", {}, [preset("SCALE 20%")]);
  var blue = adjMacro("Zoom -20% slow", { durationMode: "fixed", durationUnit: "timecode", durationTimecode: "00:00:01:05" }, [label(4), preset("SCALE -20%")]);
  var off = adjMacro("Cor desligada", {}, [label(9, false), preset("X")]);
  var after = adjMacro("Cor depois do preset", {}, [preset("X"), label(11)]);
  [[plain, blue, plain, blue], [blue, plain, blue, plain], [blue, blue, off, plain], [after, plain, off, blue]].forEach(function (order) {
    var sim = project();
    var run = sim.load("augustinus");
    order.forEach(function (m, i) {
      var clip = sim.put("video", 0, sim.media, i * 10, 8);
      sim.select(clip);
      var r = run("runMacro", m);
      assert.equal(r.ok, true, r.error);
      assert.deepEqual(r.data.warnings, []);
      var layer = sim.raw.video[1].clips[i];
      assert.equal(layer.label, m === blue ? 4 : m === after ? 11 : 6, m.name + " na posição " + i);
      assert.equal(sim.adj.label, 6, "o item do projeto volta à cor que o usuário escolheu");
    });
  });
});

test("cor em clipe já na timeline: avisa o limite do Premiere e o Ctrl+Z devolve a cor do item", function () {
  var sim = project();
  var run = sim.load("augustinus");
  sim.select(sim.put("video", 0, sim.media, 0, 4));
  var r = run("runMacro", { name: "Cor", targetMode: "clip", steps: [label(9)] });
  assert.equal(r.ok, true);
  assert.match(r.data.warnings[0], /mantém a cor antiga/);
  assert.equal(sim.media.label, 9);
  assert.equal(run("undoLastApply").ok, true);
  assert.equal(sim.media.label, 2);
});

test("áudio: todo efeito listado entra, sozinho, por slot com nome aparado, por preset e por macro", function () {
  ["", "nameless"].forEach(function (mode) {
    var names = ["Lowpass", "Highpass", "DeNoise", "Chorus/Flanger", " Fab Filter  Q ", "Panner - Ambisonics"];
    var sim = project({ audioEffects: names, namelessQe: mode === "nameless" });
    var run = sim.load("augustinus");
    names.forEach(function (n, i) {
      var clip = sim.put("audio", 0, sim.Item("voz.wav", { path: "C:\\a.wav" }), i * 5, 4);
      var video = sim.put("video", 0, sim.media, i * 5, 4);
      sim.select(video, clip);
      [
        run("applyEffect", { matchName: n, displayName: n, name: n, mediaType: "audio" }),
        run("applyEffect", { matchName: n.trim(), name: n.trim(), mediaType: "audio" }),
        run("applyPreset", { name: "P", components: [{ mediaType: "audio", matchName: "AE.x", displayName: n, params: [] }] }),
        run("runMacro", { name: "M", targetMode: "clip", steps: [{ type: "applyEffect", mediaType: "audio", matchName: n, displayName: n }] })
      ].forEach(function (r) { assert.equal(r.ok, true, n + ": " + r.error); });
      assert.equal(clip.comps.filter(function (c) { return c.displayName === n; }).length, 4, n);
      assert.equal(video.comps.length, 2, "o vídeo ligado não recebe efeito de áudio");
    });
  });
});

// Gravador com 2 faixas de áudio: A1 e A2 têm o mesmo nome, começo e fim (caso real de 28/12)
test("clipes gêmeos: só o clipe selecionado muda, em qualquer trilha, e o Ctrl+Z volta nele", function () {
  var fxOf = function (c) { return c.comps.slice(2).map(function (k) { return k.displayName; }); };
  ["audio", "video"].forEach(function (kind) {
    var fxName = kind === "audio" ? "DeNoise" : "Crop";
    var actions = {
      efeito: ["applyEffect", { name: fxName, matchName: fxName, displayName: fxName, mediaType: kind }],
      preset: ["applyPreset", { name: "P", components: [{ mediaType: kind, matchName: "AE." + fxName, displayName: fxName,
        params: [{ name: "Amount", propIndex: 0, propCount: 2, value: 0.7, keyframes: [] }] }] }],
      macro: ["runMacro", { name: "M", targetMode: "clip", steps: [{ type: "applyEffect", mediaType: kind, matchName: fxName, displayName: fxName }] }]
    };
    Object.keys(actions).forEach(function (what) {
      [0, 1, 2].forEach(function (chosen) {
        var sim = project();
        var run = sim.load("augustinus");
        var twins = [0, 1, 2].map(function (t) { sim.put(kind, t, sim.media, 0, 3); return sim.put(kind, t, sim.media, 3, 4); });
        var other = sim.put(kind === "audio" ? "video" : "audio", 0, sim.media, 3, 4);
        var before = sim.state();
        sim.select(other, twins[chosen]);
        var r = run(actions[what][0], actions[what][1]);
        var tag = kind + "/" + what + "/trilha " + (chosen + 1);
        assert.equal(r.ok, true, tag + ": " + r.error);
        twins.forEach(function (c, i) { assert.deepEqual(fxOf(c), i === chosen ? [fxName] : [], tag + " x trilha " + (i + 1)); });
        if (what === "preset") assert.equal(twins[chosen].comps[2].properties[0].getValue(), 0.7, tag);
        assert.equal(run("undoLastApply").ok, true, tag);
        assert.equal(sim.state(), before, tag + ": Ctrl+Z");
      });
    });
    var sim2 = project();
    var a = sim2.put(kind, 0, sim2.media, 0, 4);
    var b = sim2.put(kind, 1, sim2.media, 0, 4);
    sim2.select(b);
    var tr = kind === "audio" ? "Constant Power" : "Cross Dissolve";
    assert.equal(sim2.load("augustinus")("applyTransition", { name: tr, mediaType: kind, position: "start", durationFrames: 8 }).ok, true);
    assert.deepEqual([a.transitions.length, b.transitions.length], [0, 1], "transição de " + kind);
    sim2.select(a, b);
    assert.equal(sim2.load("augustinus")("applyEffect", actions.efeito[1]).data.appliedCount, 2);
    assert.deepEqual([fxOf(a), fxOf(b)], [[fxName], [fxName]], "os dois selecionados recebem um cada");
  });
});

// Formato real do .prfpset: cada efeito de áudio vem em estéreo, mono e 5.1, e a lista é a inversa da ordem do clipe
function audioPrfpset(name, effects) {
  var id = 10;
  var blocks = "";
  var refs = "";
  effects.forEach(function (fx) {
    fx.variants.forEach(function (v) {
      var fp = id++, comp = id++, par = id++;
      refs += "<FilterPreset Index=\"" + refs.split("<FilterPreset").length + "\" ObjectRef=\"" + fp + "\"/>";
      blocks += "\t<FilterPreset ObjectID=\"" + fp + "\" Version=\"3\">\n<Component ObjectRef=\"" + comp + "\"/><Type>0</Type><FilterMatchName>" + fx.match + "</FilterMatchName><AnchorInPoint>0</AnchorInPoint><AnchorOutPoint>254016000000</AnchorOutPoint><TransitionDuration>0</TransitionDuration>\n\t</FilterPreset>\n" +
        "\t<AudioFilterComponent ObjectID=\"" + comp + "\" Version=\"4\">\n<AudioComponent Version=\"3\"><Component Version=\"7\"><Params Version=\"1\"><Param Index=\"0\" ObjectRef=\"" + par + "\"/></Params><DisplayName>" + fx.name + "</DisplayName></Component><ChannelType>" + v[0] + "</ChannelType></AudioComponent><FilterMatchName>" + fx.match + "</FilterMatchName>\n\t</AudioFilterComponent>\n" +
        "\t<AudioComponentParam ObjectID=\"" + par + "\" Version=\"10\">\n<StartKeyframe>-91445760000000000," + v[1] + ",0,0,0,0,0,0</StartKeyframe><CurrentValue>" + v[1] + "</CurrentValue><Name>Amount</Name>\n\t</AudioComponentParam>\n";
    });
  });
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<PremiereData Version=\"3\">\n\t<TreeItem ObjectID=\"5\" Version=\"3\">\n<TreeItemBase Version=\"4\"><Name>" + name + "</Name><Data ObjectRef=\"6\"/></TreeItemBase>\n\t</TreeItem>\n" +
    "\t<FilterPresetItem ObjectID=\"6\" Version=\"2\">\n<FilterPresets Version=\"1\">" + refs + "</FilterPresets>\n\t</FilterPresetItem>\n" + blocks + "</PremiereData>";
}

test("preset de áudio: um efeito por vez, na versão do canal do clipe e na ordem do Premiere", function () {
  var core = require("../packages/core-bridge");
  var xml = audioPrfpset("VOZ", [
    { name: "Highpass", match: "guid-1", variants: [[1, 0.11], [0, 0.10], [2, 0.12]] },
    { name: "DeNoise", match: "guid-2", variants: [[0, 0.20], [1, 0.21], [2, 0.22]] },
    { name: "DeNoise", match: "guid-2", variants: [[1, 0.31], [0, 0.30], [2, 0.32]] }
  ]);
  var parsed = core.parsePrfpset(xml, {})[0];
  assert.deepEqual(parsed.components.map(function (c) { return c.displayName; }), ["DeNoise", "DeNoise", "Highpass"]);
  [["Stereo", 1], ["Mono", 0], ["5.1", 2]].forEach(function (ch) {
    var sim = project();
    var clip = sim.put("audio", 1, sim.media, 0, 4);
    sim.put("audio", 0, sim.media, 0, 4);
    clip.comps[0].matchName = "Internal Volume " + ch[0];
    clip.comps[1].matchName = "Internal Channel Volume " + ch[0];
    sim.select(clip);
    var r = sim.load("augustinus")("applyPreset", parsed);
    assert.equal(r.ok, true, r.error);
    assert.equal(r.data.appliedEffects, 3);
    assert.deepEqual(clip.comps.slice(2).map(function (c) { return [c.displayName, c.properties[0].getValue()]; }),
      [["DeNoise", (30 + ch[1]) / 100], ["DeNoise", (20 + ch[1]) / 100], ["Highpass", (10 + ch[1]) / 100]], ch[0]);
  });
});

test("Ctrl+Z nunca mexe em outro clipe quando a camada ou o clipe da ação já foi apagado", function () {
  var sim = project();
  var run = sim.load("augustinus");
  var clip = sim.put("video", 0, sim.media, 3, 4);
  sim.select(clip);
  assert.equal(run("runMacro", adjMacro("Zoom", {}, [preset("X")])).ok, true);
  assert.equal(sim.raw.video[1].clips[0].end, clip.end, "a camada ocupa o mesmo espaço do clipe");
  sim.raw.video[1].clips.length = 0;
  run("undoLastApply");
  assert.deepEqual(sim.raw.video[0].clips, [clip], "o clipe do usuário continua na timeline");

  var gone = sim.put("audio", 0, sim.media, 3, 4);
  var twin = sim.put("audio", 1, sim.media, 3, 4);
  sim.select(gone, twin);
  assert.equal(run("applyEffect", { name: "DeNoise", mediaType: "audio" }).ok, true);
  sim.select(gone);
  assert.equal(run("applyEffect", { name: "Lowpass", mediaType: "audio" }).ok, true);
  sim.raw.audio[0].clips.length = 0;
  run("undoLastApply");
  assert.equal(twin.comps.length, 3, "o gêmeo mantém o efeito dele");
});

test("efeito novo entra na frente: preset repetido, ordem e Ctrl+Z não mexem nos efeitos antigos", function () {
  var sim = project({ videoEffects: ["Blur", "Transform", "Glow"] });
  var run = sim.load("augustinus");
  var clip = sim.put("video", 0, sim.media, 0, 5);
  sim.select(clip);
  var fx = function (name, v) { return { mediaType: "video", matchName: "AE." + name, displayName: name, params: [{ name: "Amount", propIndex: 0, propCount: 2, value: v, keyframes: [] }] }; };
  var list = function () { return clip.comps.slice(2).map(function (c) { return c.displayName + c.properties[0].getValue(); }).join(" "); };
  assert.equal(run("applyPreset", { name: "um", components: [fx("Blur", 1), fx("Transform", 2), fx("Blur", 3)] }).ok, true);
  assert.equal(list(), "Blur1 Transform2 Blur3", "mesma ordem do preset");
  assert.equal(run("applyPreset", { name: "dois", components: [fx("Blur", 4), fx("Glow", 5), fx("Blur", 6)] }).ok, true);
  assert.equal(list(), "Blur4 Glow5 Blur6 Blur1 Transform2 Blur3", "os antigos continuam como estavam");
  assert.equal(run("undoLastApply").data.removedEffects, 3);
  assert.equal(list(), "Blur1 Transform2 Blur3", "sai só o que a segunda ação pôs");
  // Efeito posto à mão depois da ação não é nosso: fica
  clip.comps.splice(2, 0, { matchName: "AE.Glow", displayName: "Glow", properties: Object.assign([{ displayName: "Amount", getValue: function () { return 9; } }], { numItems: 1 }) });
  run("undoLastApply");
  assert.equal(list(), "Glow9");
});

test("áudio rápido: grava só o que muda, redesenha uma vez e não varre a timeline", function () {
  var bg = fs.readFileSync(path.join(__dirname, "..", "plugins", "augustinus", "client", "bg", "app.js"), "utf8").replace(/\r\n/g, "\n");
  var slim = new Function(bg.match(/    function slimPresetForHost[\s\S]*?\n    }\n/)[0] + "return slimPresetForHost;")();
  var N = 267;
  var vals = function (changed) { return Array.from({ length: N }, function (_, i) { return changed[i] === undefined ? 0 : changed[i]; }); };
  var params = function (list) { return list.map(function (v, i) { return { name: "P" + i, propIndex: i, propCount: N, controlType: null, paramId: i + 1, value: v, keyframes: [] }; }); };
  var stereo = vals({ 5: 0.0005, 20: 0.4, 266: 1 });
  var full = { name: "FFT", components: [{ mediaType: "audio", matchName: "g", displayName: "FFT Filter", channelType: 0, params: params(vals({ 5: 0.9 })),
    channelVariants: [{ channelType: 1, matchName: "g", params: params(stereo) }, { channelType: 2, matchName: "g", params: params(vals({})) }] }] };
  var sent = slim(full);
  assert.ok(JSON.stringify(sent).length < JSON.stringify(full).length / 3, "o texto enviado ao Premiere encolhe");
  assert.equal(full.components[0].channelVariants[0].params.length, N, "o preset guardado não muda");
  var sim = project({ audioEffects: ["FFT Filter"], effectProps: { "FFT Filter": N } });
  for (var i = 0; i < 600; i++) [0, 1].forEach(function (t) { sim.put("audio", t, sim.media, i * 2, 2); });
  var target = sim.raw.audio[1].clips[590];
  sim.select(target);
  var run = sim.load("augustinus");
  sim.stats.reads = 0;
  var r = run("applyPreset", sent);
  assert.equal(r.ok, true, r.error);
  var props = target.comps[2].properties;
  assert.deepEqual(Array.from(props, function (p) { return p.getValue(); }), stereo);
  assert.deepEqual(sim.stats.writes, [false, false, true], "3 valores gravados, tela atualizada só no último");
  assert.ok(sim.stats.reads < 200, "leituras de clipe: " + sim.stats.reads);
});

test("exportar .prfpset grava na ordem inversa e volta igual", function () {
  var core = require("../packages/core-bridge");
  var p = { name: "Ordem", components: ["Um", "Dois", "Tres"].map(function (n) {
    return { mediaType: "video", matchName: "AE." + n, displayName: n, params: [{ name: "Amount", value: 1.5, keyframes: [] }] };
  }) };
  var xml = core.buildStandalonePrfpsetXml(p).xml;
  assert.ok(xml.indexOf("<DisplayName>Tres<") < xml.indexOf("<DisplayName>Um<"));
  assert.deepEqual(core.parsePrfpset(xml, {})[0].components.map(function (c) { return c.displayName; }), ["Um", "Dois", "Tres"]);
});

test("efeito ou transição que não existe é erro, nunca sucesso silencioso", function () {
  var sim = project();
  var run = sim.load("augustinus");
  sim.select(sim.put("video", 0, sim.media, 0, 4), sim.put("audio", 0, sim.Item("v", { path: "x" }), 0, 4));
  ["audio", "video"].forEach(function (mt) {
    assert.match(run("applyEffect", { name: "Não Existe", mediaType: mt }).error, /Efeito não encontrado/);
    assert.match(run("applyTransition", { name: "Não Existe", mediaType: mt, durationFrames: 8 }).error, /Transição não encontrada/);
  });
  assert.equal(run("applyTransition", { name: "Constant Power", mediaType: "audio", durationFrames: 8 }).ok, true);
  // Preset de transição do Film Impact: o nome no Premiere leva "Impact" na frente
  var r = run("applyPreset", { name: "T", components: [{ mediaType: "video", matchName: "AE.TA", displayName: "Text Animator", transitionDurationSec: 1, params: [] }] });
  assert.equal(r.ok, true, r.error);
  assert.equal(sim.raw.video[0].clips[0].transitions[0][0], "Impact Text Animator");
});

test("camada curta não apaga a camada seguinte da mesma trilha", function () {
  [false, true].forEach(function (fixedOut) {
    var sim = project();
    if (fixedOut) {
      sim.root.children.pop();
      sim.adj = sim.Item("Adjustment Layer", { adj: true, durSec: 5, label: 6, fixedOut: true });
      sim.root.children.push(sim.adj);
    }
    var run = sim.load("augustinus");
    var a = sim.put("video", 0, sim.media, 0, 2);
    sim.put("video", 0, sim.media, 2, 6);
    var neighbor = sim.put("video", 1, sim.adj, 2, 3);
    var before = JSON.stringify([neighbor.start, neighbor.end]);
    sim.select(a);
    assert.equal(run("runMacro", adjMacro("curta", {}, [preset("X")])).ok, true);
    assert.equal(JSON.stringify([neighbor.start, neighbor.end]), before);
    assert.equal(sim.raw.video[fixedOut ? 2 : 1].clips[0].end, 2 * TICKS);
    assert.deepEqual(sim.adj.span(), [0, 5 * TICKS], "duração do item no projeto é devolvida");
  });
});

test("camada menor que a sequência não é usada quando dá para gerar uma do tamanho certo", function () {
  var sim = project({ width: 2160, height: 3840 });
  sim.adj.size = [1920, 1080];
  var run = sim.load("augustinus");
  sim.select(sim.put("video", 0, sim.media, 0, 4));
  var m = adjMacro("Z", {}, [preset("X")]);
  m.canCreateAdjustment = true;
  assert.equal(run("runMacro", m).code, "NEED_ADJUSTMENT_LAYER");
  sim.onImport = function (_f, bin) { bin.children.push(sim.Item("Adjustment Layer", { adj: true, durSec: 2, label: 6, size: [2160, 3840] })); return true; };
  m.autoAdjustmentPrproj = "C:\\a.prproj";
  assert.equal(run("runMacro", m).ok, true);
  assert.deepEqual(sim.raw.video[1].clips[0].item.size, [2160, 3840]);
  sim.onImport = function () { throw new Error("não deve importar de novo"); };
  delete m.autoAdjustmentPrproj;
  sim.select(sim.put("video", 0, sim.media, 10, 4));
  assert.equal(run("runMacro", m).ok, true);
});

test("Caecilia: mídia longa e som de vídeo não passam por cima de nada", function () {
  [
    { isAudio: true, isStill: false, dur: 180 },
    { isAudio: false, isStill: false, dur: 40, hasAudio: true },
    { isAudio: false, isStill: true, dur: 5 }
  ].forEach(function (k) {
    var sim = project();
    sim.addTrack("video"); sim.addTrack("video"); sim.addTrack("audio"); sim.addTrack("audio");
    [0, 1].forEach(function (t) {
      sim.put("video", t, sim.media, 0, 10); sim.put("video", t, sim.media, 60, 10);
      sim.put("audio", t, sim.Item("v", { path: "x" }), 0, 90);
    });
    sim.put("video", 1, sim.media, 25, 5);
    sim.cti = 12;
    var before = JSON.parse(sim.state());
    sim.onImport = function (files, bin) {
      bin.children.push(sim.Item("nova", { path: files[0], durSec: k.dur, isAudio: k.isAudio, hasAudio: k.hasAudio }));
      return true;
    };
    var r = sim.load("caecilia")("importAndPlaceMedia", { filePath: "C:\\nova.x", placeOnTimeline: true, isAudio: k.isAudio, isStill: k.isStill, durationSec: k.isStill ? 5 : 15 });
    assert.equal(r.ok && r.data.placed, true, JSON.stringify(r));
    var ids = {};
    JSON.parse(sim.state()).forEach(function (ts) { ts.forEach(function (t) { t.forEach(function (c) { ids[c[0]] = JSON.stringify(c); }); }); });
    before.forEach(function (ts) { ts.forEach(function (t) { t.forEach(function (c) { assert.equal(ids[c[0]], JSON.stringify(c), JSON.stringify(k)); }); }); });
  });
});

function rng(seed) {
  var s = seed;
  return function (n) { s = (s * 1664525 + 1013904223) % 4294967296; return Math.floor((s / 4294967296) * n); };
}

test("fuzz: macros aleatórios respeitam cor, posição, duração, vizinhos e Ctrl+Z", function () {
  var rounds = Number(process.env.TTM_FUZZ) || 400;
  var bases = [8475667200, 10594584000, 10160640000, 4233600000, 4237833600, 5080320000, 10584000000];
  var okRuns = 0;
  for (var n = 1; n <= rounds; n++) {
    var r = rng(n * 7919);
    var sim = project({ timebase: bases[r(bases.length)] });
    var fr = sim.frame / TICKS;
    var clips = [];
    for (var t = 0; t < 1 + r(4); t++) {
      var at = r(3) * r(40) * fr;
      for (var c = 0; c < r(6); c++) {
        var d = (1 + r(200)) * fr;
        var isLayer = t > 0 && r(2);
        clips.push(sim.put("video", t, isLayer ? sim.adj : sim.media, at, d));
        at += d + r(3) * r(60) * fr;
      }
      if (r(12) === 0 && sim.raw.video[t]) sim.raw.video[t].locked = true;
    }
    for (c = 0; c < r(3); c++) clips.push(sim.put("audio", 0, sim.Item("v", { path: "x" }), c * 9, 1 + r(7)));
    sim.cti = r(900) * fr;
    var chosen = clips.filter(function () { return r(3) === 0; });
    sim.select.apply(null, chosen);
    var vids = chosen.filter(function (x) { return x.kind === "video"; });
    sim.adj.label = r(16);
    var itemLabel = sim.adj.label;
    var cfg = { durationMode: ["clip", "fixed"][r(2)], durationUnit: "frames", durationValue: 1 + r(150), align: ["clip_start", "clip_end", "cut_center", "playhead"][r(4)], scope: ["per_clip", "span_selection"][r(2)] };
    var steps = [];
    var want = itemLabel;
    for (var q = 0; q < 1 + r(5); q++) {
      var kind = r(6);
      if (kind === 0) { var L = r(16); var on = r(3) > 0; steps.push(label(L, on)); if (on) want = L; }
      else if (kind === 1) steps.push(preset("P" + q));
      else if (kind === 2) steps.push({ type: "applyEffect", mediaType: r(2) ? "audio" : "video", name: ["Lowpass", "Crop", "Lumetri Color", "DeNoise"][r(4)] });
      else if (kind === 3) steps.push({ type: "applyTransition", mediaType: "video", name: "Cross Dissolve", position: "both", durationFrames: 1 + r(60) });
      else if (kind === 4) steps.push({ type: "setMotion", property: ["Scale", "Opacity", "Rotation"][r(3)], value: r(100) });
      else steps.push({ type: "addMarker", name: "m" });
    }
    var useAdj = r(4) > 0;
    var before = sim.state();
    var known = {};
    clips.forEach(function (x) { known[x.id] = [x.start, x.end, x.inT].join(); });
    var run = sim.load("augustinus");
    var macro = useAdj ? adjMacro("F", cfg, steps) : { name: "F", targetMode: "clip", steps: steps };
    var tag = "semente " + n + " " + JSON.stringify(cfg);
    var res = run("runMacro", macro);
    var now = [];
    sim.raw.video.concat(sim.raw.audio).forEach(function (tr) { tr.clips.forEach(function (x) { now.push(x); }); });
    clips.forEach(function (x) {
      assert.ok(now.indexOf(x) !== -1, tag + ": clipe sumiu");
      assert.equal([x.start, x.end, x.inT].join(), known[x.id], tag + ": clipe do usuário mudou");
    });
    assert.deepEqual(sim.adj.span(), [0, 5 * TICKS], tag);
    assert.equal(sim.adj.label === itemLabel || !useAdj, true, tag + ": cor do item não voltou");
    var layers = now.filter(function (x) { return !known[x.id]; });
    if (!res.ok) {
      assert.equal(layers.length, 0, tag + ": erro deixou camada para trás (" + res.error + ")");
      continue;
    }
    okRuns++;
    if (useAdj) {
      var exp = [];
      var F = sim.frame;
      var fixed = Math.round(cfg.durationValue) * F;
      if (cfg.align === "playhead") exp.push([Math.round(sim.cti * TICKS / F) * F, cfg.durationMode === "fixed" ? fixed : vids[0].end - vids[0].start]);
      else {
        var ranges = vids.map(function (v) { return [v.start, v.end]; });
        if (cfg.scope === "span_selection") ranges = [[Math.min.apply(null, ranges.map(function (x) { return x[0]; })), Math.max.apply(null, ranges.map(function (x) { return x[1]; }))]];
        ranges.forEach(function (g) {
          var len = cfg.durationMode === "fixed" ? fixed : g[1] - g[0];
          var st = cfg.align === "clip_end" ? g[1] - len : cfg.align === "cut_center" ? g[0] - len / 2 : g[0];
          exp.push([Math.max(0, st), len]);
        });
      }
      assert.equal(layers.length, exp.length, tag + " " + res.data.warnings);
      layers.forEach(function (l) {
        assert.equal(l.label, want, tag + ": cor");
        var hit = exp.filter(function (e) { return Math.abs(e[0] - l.start) <= F && Math.abs(e[1] - (l.end - l.start)) <= F; })[0];
        assert.ok(hit, tag + ": camada em " + l.start / F + "+" + (l.end - l.start) / F + " esperado " + JSON.stringify(exp.map(function (e) { return [e[0] / F, e[1] / F]; })));
      });
    }
    var undone = run("undoLastApply");
    assert.equal(undone.ok, true, tag + ": " + undone.error);
    var clean = function (s) { return s.replace(/\[\["Cross Dissolve".*?\]\]/g, "[]"); };
    assert.equal(clean(sim.state()), clean(before), tag + ": Ctrl+Z não voltou ao estado anterior");
  }
  assert.ok(okRuns > rounds / 3, "poucas execuções válidas: " + okRuns);
});

test("overlay: Enter repetido não aplica duas vezes e fechamento antigo não esconde a barra reaberta", function () {
  var src = fs.readFileSync(path.join(__dirname, "..", "plugins", "augustinus", "client", "overlay", "app.js"), "utf8");
  assert.match(src, /if \(applying\) return;/);
  assert.match(src, /if \(e\.repeat\) return;/);
  assert.match(src, /someNameStartsWith\(input\.value\)/, "3D Glasses e 4-Color Gradient podem ser buscados sem disparar o slot 3 ou 4");
  assert.equal((src.match(/nativeAction\("hide"\); \}, /g) || []).length, 1, "todo fechamento agendado passa por scheduleHide");
  assert.match(src, /msg\.event === "shown"\) \{\s*clearTimeout\(hideTimer\);/);
});
