"use strict";
// "Gravar seleção" ao extremo: timelines sorteadas comparadas com um gabarito, Nest na seleção, clipes de 1 quadro e arquivos hostis.
const test = require("node:test"), assert = require("node:assert/strict"), zlib = require("zlib");
const core = require("../plugins/augustinus/lib/core-bridge");
const { SEC, at, project, withExtras, withBinaries, withNested, layer, content } = require("./helpers/fake-prproj.js");
const RODADAS = Number(process.env.TTM_FUZZ) || 400;
const sorteio = (seed) => { let s = seed >>> 0; return (n) => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return s % n; }; };
const NOMES = ["Adjustment Layer", "Color Matte", "video.mp4", "Texto &amp; cia", "$&$1", "日本"];
const QUADRO = 0.04;

/** Timeline com clipes colados, de 1 quadro, nomes repetidos e empilhados no mesmo tempo. */
function timeline(r) {
  let id = 100;
  const track = () => {
    const out = []; let t = r(4) * QUADRO;
    for (let n = 1 + r(9); n > 0; n--) { const len = (r(3) ? 1 + r(60) : 1) * QUADRO; out.push([++id, NOMES[r(NOMES.length)], t, t + len]); t += len + (r(2) ? 0 : r(50) * QUADRO); }
    return out;
  };
  return { video: Array.from({ length: 1 + r(8) }, track), audio: Array.from({ length: 1 + r(6) }, track) };
}
const ms = (s) => Math.round(s * 1000);
function gabarito(tracks, chosen, first) {
  return tracks.map((t) => t.filter((c) => chosen.has(c[0])).map((c) => [c[1], ms(c[2] - first), ms(c[3] - first)])).filter((t) => t.length);
}
const emMs = (tracks) => tracks.map((t) => t.map(([n, a, b]) => [n, ms(a), ms(b)]));
const binarios = (xml) => [...xml.matchAll(/BinaryHash="([^"]+)"(?:\/>|>([^<]*)<)/g)].map((m) => [m[1], (m[2] || "").trim()]);

function rodada(seed, desvio) {
  const r = sorteio(seed), t = timeline(r), all = t.video.flat().concat(t.audio.flat());
  const chosen = new Set([t.video.flat()[r(t.video.flat().length)][0]]);
  for (const c of all) if (chosen.size < 50 && r(3) === 0) chosen.add(c[0]);
  const uses = [], seen = new Set();
  for (const c of all) if (r(2)) { const h = "h" + r(5); uses.push([c[0], h, seen.has(h) ? "" : "dado-" + h]); seen.add(h); }
  const groups = Array.from({ length: r(4) }, () => all.filter(() => r(4) === 0).map((c) => c[0])).filter((g) => g.length);
  const file = withBinaries(withExtras(project(t.video, t.audio), groups, []), uses);
  const layers = [t.video, t.audio].flatMap((k, isAudio) => k.flatMap((tr, n) => tr.filter((c) => chosen.has(c[0])).map((c) => {
    const l = { ...layer(n, c[2], c[3], c[1]), isAudio: Boolean(isAudio) };
    if (desvio) for (const k of ["startTicks", "endTicks"]) { const v = BigInt(l[k]) + BigInt(r(3) - 1) * 3000000000n; l[k] = String(v < 0n ? 0n : v); }
    return l;
  }))).sort(() => r(3) - 1);
  const iso = core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", ...layers.find((l) => !l.isAudio), layers }), first = Math.min(...all.filter((c) => chosen.has(c[0])).map((c) => c[2]));
  const nota = "semente " + seed;
  assert.deepEqual(emMs(content(iso.xml)), gabarito(t.video, chosen, first), nota);
  if (layers.some((l) => l.isAudio)) assert.deepEqual(emMs(content(iso.xml, "Audio")), gabarito(t.audio, chosen, first), nota);
  const pronto = new Set();
  for (const [h, dado] of binarios(iso.xml)) { if (dado) { assert.equal(dado, "dado-" + h, nota); pronto.add(h); } else assert.ok(pronto.has(h), nota + ": " + h + " sem dado"); }
  assert.deepEqual(binarios(iso.xml).length, uses.filter((u) => chosen.has(u[0])).length, nota);
}

test("timelines sorteadas: sai exatamente o que foi escolhido, com os binários completos", () => { for (let s = 1; s <= RODADAS; s++) rodada(s, false); });
test("timelines sorteadas, com tempos arredondados pelo Premiere: nunca troca por um clipe vizinho ou de outra trilha", () => { for (let s = 1; s <= RODADAS; s++) rodada(s + 1e6, true); });

test("Nest na seleção: os clipes de dentro dele não são confundidos com clipes de fora", () => {
  const iso = core.buildIsolatedPrprojFromExport(withNested(project([[[101, "base", 0, 9]], [[102, "NEST", 2, 6]], [[103, "Ajuste", 2, 6]]]), 102),
    { sequenceId: "seq", layers: [layer(1, 2, 6, "NEST"), layer(2, 2, 6, "Ajuste")] });
  assert.deepEqual(content(iso.xml), [[["NEST", 0, 4]], [["Ajuste", 0, 4]]]);
  assert.match(iso.xml, /ObjectID="8004"/, "o conteúdo do Nest vai junto");
  assert.ok(!iso.xml.includes("base"));
});

/* ---------- Segurança: arquivo, macro e pedido hostis ---------- */
const grava = (file) => core.buildIsolatedPrprojFromExport(file, { sequenceId: "seq", ...layer(0, 5, 7, "A"), layers: [layer(0, 5, 7, "A"), layer(1, 5, 7, "B")] });
const base = () => zlib.gunzipSync(project([[[101, "A", 5, 7]], [[102, "B", 5, 7]]])).toString();

test("arquivo estragado: ou grava certo ou recusa com mensagem, sem travar", () => {
  const xml = base(), r = sorteio(77);
  for (let n = 0; n < 1500; n++) {
    let s = xml; const p = r(s.length), q = Math.min(s.length, p + 1 + r(400));
    s = [() => s.slice(0, p), () => s.slice(0, p) + s.slice(q), () => s.slice(0, p) + s.slice(p, q) + s.slice(p), () => s.slice(0, p) + "<\u0000>&\"'" + s.slice(q)][r(4)]();
    const t = Date.now();
    try { const iso = grava(zlib.gzipSync(Buffer.from(s))); assert.ok(iso.prprojBuffer.length > 0); } catch (e) { assert.ok(e instanceof Error && e.message && !(e instanceof RangeError) && !/undefined|null|is not/.test(e.message), "rodada " + n + ": " + e.stack); }
    assert.ok(Date.now() - t < 1000, "rodada " + n + " demorou");
  }
});
test("arquivo feito para travar: referências em círculo, etiqueta gigante e bomba de compressão", () => {
  const rapido = (nome, f) => { const t = Date.now(); try { f(); } catch (e) { assert.ok(e.message, nome); } assert.ok(Date.now() - t < 5000, nome + " levou " + (Date.now() - t) + " ms"); };
  const extra = (s) => zlib.gzipSync(Buffer.from(base().replace("</PremiereData>", () => s + "\n</PremiereData>")));
  rapido("círculo", () => grava(zlib.gzipSync(Buffer.from(base().replace('<SubClip ObjectID="601" ClassID="u" Version="6">', (m) => m + '\n\t\t<Volta ObjectRef="101"/><Eu ObjectRef="601"/>')))));
  rapido("etiqueta gigante", () => grava(extra('\t<Lixo ObjectID="9001" ClassID="z" Version="1">\n\t\t<X ' + ' BinaryHash="'.repeat(60000) + "\n\t</Lixo>")));
  rapido("aberta sem fim", () => grava(extra('\t<Lixo ObjectID="9001" ClassID="z" Version="1">\n' + '<A BinaryHash="1">'.repeat(60000) + "\n\t</Lixo>")));
  assert.throws(() => grava(zlib.gzipSync(Buffer.alloc(700 * 1024 * 1024))), Error, "bomba de compressão");
});
test("macro adulterada: caminho, tipo e contagem falsos não passam", () => {
  const ok = { kind: "prproj", templateFile: "tpl-1.prproj", templateSeqName: "_AugLayer_tpl-1", layerCount: 2, trackCount: 2, audioCount: 1, audioTrackCount: 1, insertAs: "layers", durationSec: 2 };
  const v = (lt) => core.validateMacro({ id: "m1", name: "Teste", targetMode: "layer_template", steps: [], layerTemplate: Object.assign({}, ok, lt) });
  assert.equal(v({}).ok, true);
  for (const bad of [{ templateFile: "../x.prproj" }, { templateFile: "C:\\x.prproj" }, { templateFile: "\\\\pc\\x.prproj" }, { templateFile: "x.exe" }, { templateFile: "a.prproj\u0000.exe" }, { templateFile: "a/b.prproj" }, { templateFile: "a.prproj:oculto" },
    { insertAs: "constructor" }, { insertAs: ["layers"] }, { insertAs: { toString: () => "layers" } }, { layerCount: 1e9 }, { layerCount: "2x" }, { layerCount: -1 }, { trackCount: 51 }, { audioCount: NaN }, { audioTrackCount: 2 }, { durationSec: Infinity }, { kind: "__proto__" }]) assert.equal(v(bad).ok, false, JSON.stringify(bad));
  const p = v(JSON.parse('{"__proto__":{"sujo":1},"extra":"x"}'));
  assert.ok(!("extra" in p.value.layerTemplate) && {}.sujo === undefined, "campo de fora não é guardado");
});
