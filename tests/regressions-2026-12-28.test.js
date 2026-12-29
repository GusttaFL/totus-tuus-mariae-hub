"use strict";

// Um teste por bug corrigido na revisão linha por linha de 28/12/2026.
var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var os = require("os");
var path = require("path");
var vm = require("vm");
var http = require("http");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var CAE = path.join(ROOT, "plugins", "caecilia");
var TICKS = 254016000000;

function withTmp(fn) {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-reg-"));
  function clean() { fs.rmSync(dir, { recursive: true, force: true }); }
  var out;
  try { out = fn(dir); } catch (e) { clean(); throw e; }
  if (out && typeof out.then === "function") return out.then(clean, function (e) { clean(); throw e; });
  clean();
}

function coll(arr) {
  Object.defineProperty(arr, "numItems", { configurable: true, get: function () { return arr.length; } });
  return arr;
}

// Propriedade do Premiere com keyframes, interpolação e registro de cada escrita
function makeProp(name, value, keys) {
  var tv = Boolean(keys);
  var ks = (keys || []).map(function (k) { return { t: k[0], v: k[1], i: k[2] || 0, handles: "do usuário" }; });
  function sec(t) { return typeof t === "object" ? t.seconds : Number(t); }
  function find(t) {
    for (var i = 0; i < ks.length; i++) if (Math.abs(ks[i].t - sec(t)) < 0.002) return ks[i];
    return null;
  }
  var p = {
    displayName: name,
    writes: [],
    keys: function () { return ks; },
    getValue: function () { return value; },
    setValue: function (v, ui) { p.writes.push(["setValue", v, ui]); value = v; },
    isTimeVarying: function () { return tv; },
    setTimeVarying: function (f) { if (tv !== Boolean(f)) p.writes.push(["tv", f]); tv = Boolean(f); if (!tv) ks = []; },
    getKeys: function () { return ks.map(function (k) { return { seconds: k.t, ticks: String(Math.round(k.t * TICKS)) }; }); },
    getValueAtKey: function (t) { return find(t).v; },
    addKey: function (t) {
      if (find(t)) return;
      ks.push({ t: sec(t), v: 0, i: 0, handles: "" });
      ks.sort(function (a, b) { return a.t - b.t; });
      p.writes.push(["addKey", sec(t)]);
    },
    removeKey: function (t) { ks = ks.filter(function (k) { return k !== find(t); }); p.writes.push(["removeKey", sec(t)]); },
    setValueAtKey: function (t, v, ui) {
      if (p.failWrites) throw new Error("Premiere recusou o keyframe");
      find(t).v = v;
      p.writes.push(["setValueAtKey", sec(t), v, ui]);
    },
    getInterpolationTypeAtKey: function (t) { return find(t).i; },
    setInterpolationTypeAtKey: function (t, i, ui) { find(t).i = i; p.writes.push(["interp", sec(t), i, ui]); return true; }
  };
  return p;
}

function loadHost(plugin, seq, extraApp) {
  var code = fs.readFileSync(path.join(ROOT, "plugins", plugin, "host", "PPRO.jsx"), "utf8").replace(/^\s*#include\s+.*$/gm, "");
  var ctx = vm.createContext({
    app: Object.assign({
      project: { activeSequence: seq, rootItem: { children: coll([]) } },
      enableQE: function () {},
      setSDKEventMessage: function () {}
    }, extraApp || {}),
    qe: { project: { getActiveSequence: function () { return null; } } },
    $: {}, JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object,
    Boolean: Boolean, isNaN: isNaN, isFinite: isFinite, RegExp: RegExp, parseInt: parseInt, parseFloat: parseFloat, Date: Date
  });
  vm.runInContext(code, ctx);
  return ctx;
}

function makeSeq(id, name, props) {
  var clip = {
    nodeId: "clip-1", name: "Clipe", mediaType: "Video",
    start: { seconds: 0, ticks: "0" }, end: { seconds: 4, ticks: String(4 * TICKS) },
    inPoint: { seconds: 0, ticks: "0" }, outPoint: { seconds: 4, ticks: String(4 * TICKS) },
    components: coll([{ matchName: "AE.ADBE Motion", displayName: "Motion", properties: coll(props) }]),
    isSelected: function () { return true; }
  };
  return {
    sequenceID: id, name: name, timebase: "4233600000",
    videoTracks: coll([{ clips: coll([clip]), isLocked: function () { return false; } }]),
    audioTracks: coll([]),
    getSelection: function () { return [clip]; }
  };
}

test("safe-json: arquivo travado não é tratado como corrompido e nada é gravado por cima", function () {
  withTmp(function (dir) {
    var st = core.createStorage({ baseDir: dir, pluginId: "com.totustuusmariae.augustinus" });
    st.savePresets({ items: [{ id: "p1", name: "Meu preset" }] });
    var file = path.join(st.pluginDir || path.join(dir, "com.totustuusmariae.augustinus"), "presets.json");
    if (!fs.existsSync(file)) {
      file = fs.readdirSync(dir, { recursive: true }).map(function (f) { return path.join(dir, String(f)); })
        .filter(function (f) { return path.basename(f) === "presets.json"; })[0];
    }
    var before = fs.readFileSync(file, "utf8");
    var fresh = core.createStorage({ baseDir: dir, pluginId: "com.totustuusmariae.augustinus" });
    var realRead = fs.readFileSync;
    fs.readFileSync = function (p) {
      if (String(p) === file) { var e = new Error("EBUSY"); e.code = "EBUSY"; throw e; }
      return realRead.apply(fs, arguments);
    };
    try {
      fresh.getPresets();
      assert.throws(function () { fresh.savePresets({ items: [] }); }, function (e) { return e.code === core.STORAGE_BUSY_CODE; });
      assert.throws(function () { fresh.exportBackup(); }, function (e) { return e.code === core.STORAGE_BUSY_CODE; });
    } finally {
      fs.readFileSync = realRead;
    }
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.equal(fresh.getPresets().items[0].name, "Meu preset");

    // Corrompido de verdade: volta do backup, não do padrão vazio
    fresh.savePresets({ items: [{ id: "p1", name: "Meu preset" }, { id: "p2", name: "Outro" }] });
    fs.writeFileSync(file, "{quebrado", "utf8");
    var again = core.createStorage({ baseDir: dir, pluginId: "com.totustuusmariae.augustinus" });
    assert.equal(again.getPresets().items[0].name, "Meu preset");
  });
});

test("presets: importação recusa itens inválidos e separa ids repetidos", function () {
  assert.equal(core.validatePresets({ items: [null] }).ok, false);
  assert.equal(core.validatePresets({ items: [42] }).ok, false);
  assert.equal(core.validatePresets({ items: [{ id: "a" }] }).ok, false);
  assert.equal(core.validatePresets({ items: [{ id: "a", name: "A", components: "x" }] }).ok, false);
  var ok = core.validatePresets({ items: [{ id: "a", name: "A", extra: 1 }, { id: "a", name: "B" }] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.items.map(function (p) { return p.id; }), ["a", "a-2"]);
  assert.equal(ok.value.items[0].extra, 1);
  withTmp(function (dir) {
    var st = core.createStorage({ baseDir: dir, pluginId: "com.totustuusmariae.augustinus" });
    st.savePresets({ items: [{ id: "p1", name: "Fica" }] });
    var bk = st.exportBackup();
    bk.presets.items = [null, 42];
    assert.throws(function () { st.importBackup(bk); }, /Preset #1/);
    assert.equal(st.getPresets().items[0].name, "Fica");
  });
});

test("Augustinus Ctrl+Z: não toca em animação que a ação não mudou e devolve a suavização da que mudou", function () {
  var pos = makeProp("Position", null, [[0, 10, 5], [2, 50, 5]]);
  var scale = makeProp("Scale", null, [[0, 100, 5], [1, 150, 4], [2, 120, 0]]);
  var rot = makeProp("Rotation", 3);
  var host = loadHost("augustinus", makeSeq("seq-1", "Corte A", [pos, scale, rot])).$._TTM_AUGUSTINUS;
  var res = JSON.parse(host.applyPreset(JSON.stringify({
    name: "Zoom", anchorMode: "scale",
    components: [{ mediaType: "video", matchName: "AE.ADBE Motion", displayName: "Motion", params: [
      { name: "Scale", keyframes: [{ normalizedRatio: 0, value: 100 }, { normalizedRatio: 1, value: 300 }] },
      { name: "Rotation", value: 45 }
    ] }]
  })));
  assert.equal(res.ok, true, res.error);
  assert.equal(rot.getValue(), 45);
  pos.writes.length = 0;
  scale.writes.length = 0;
  var undo = JSON.parse(host.undoLastApply());
  assert.equal(undo.ok, true, undo.error);
  assert.deepEqual(pos.writes, [], "Position não foi alterada: nenhuma escrita (preserva as alças Bézier)");
  assert.deepEqual(scale.keys().map(function (k) { return [k.t, k.v, k.i]; }), [[0, 100, 5], [1, 150, 4], [2, 120, 0]]);
  assert.equal(scale.keys()[0].handles, "do usuário", "keyframe que não mudou não pode ser recriado");
  assert.equal(scale.writes[scale.writes.length - 1].slice(-1)[0], true, "última escrita precisa atualizar os Controles de Efeito");
  assert.equal(rot.getValue(), 3);
});

test("Augustinus Ctrl+Z: em outra sequência recusa e mantém a ação para depois", function () {
  var rot = makeProp("Rotation", 0);
  var seqA = makeSeq("seq-a", "Corte A", [rot]);
  var ctx = loadHost("augustinus", seqA);
  var host = ctx.$._TTM_AUGUSTINUS;
  host.applyPreset(JSON.stringify({ name: "Gira", anchorMode: "scale", components: [
    { mediaType: "video", matchName: "AE.ADBE Motion", displayName: "Motion", params: [{ name: "Rotation", value: 90 }] }
  ] }));
  assert.equal(rot.getValue(), 90);
  ctx.app.project.activeSequence = makeSeq("seq-b", "Corte B", [makeProp("Rotation", 7)]);
  var refused = JSON.parse(host.undoLastApply());
  assert.equal(refused.ok, false);
  assert.equal(refused.retryable, true);
  assert.match(refused.error, /Corte A/);
  ctx.app.project.activeSequence = seqA;
  assert.equal(JSON.parse(host.undoLastApply()).ok, true);
  assert.equal(rot.getValue(), 0);
});

test("Aquinas: informa quais trechos aplicou, desfaz falha parcial e guarda o undo de outra sequência", function () {
  var good = makeProp("Scale", null, [[0, 100], [2, 200]]);
  var bad = makeProp("Rotation", null, [[0, 0], [2, 90]]);
  bad.failWrites = true;
  var seqA = makeSeq("seq-a", "Corte A", [good, bad]);
  var ctx = loadHost("aquinas", seqA, { project: { activeSequence: seqA } });
  var host = ctx.$._TTM_AQUINAS;
  function op(idx, name, a, b) {
    return { clipUid: "clip-1", compIndex: 0, compMatchName: "AE.ADBE Motion", propIndex: idx, propDisplayName: name,
      startSec: 0, endSec: 2, startValue: a, endValue: b, mode: "native_interp", nativeVariant: "bezier" };
  }
  var res = JSON.parse(host.applyBakedSpans(JSON.stringify({ operations: [op(1, "Rotation", 0, 90), op(0, "Scale", 100, 200)] })));
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.data.appliedOps, [1]);
  assert.equal(res.data.appliedSpans, 1);
  assert.equal(res.data.errors.length, 1);
  assert.equal(res.data.undoEntry.items.length, 2, "o trecho que falhou no meio também entra no undo");
  assert.equal(res.data.undoEntry.seqId, "seq-a");

  ctx.app.project.activeSequence = makeSeq("seq-b", "Corte B", [makeProp("Scale", 1)]);
  var refused = JSON.parse(host.undoLastApply("{}"));
  assert.equal(refused.retryable, true);
  ctx.app.project.activeSequence = seqA;
  bad.failWrites = false;
  assert.equal(JSON.parse(host.undoLastApply("{}")).ok, true);
  assert.equal(good.keys()[0].i, 0);
});

test("Caecilia: Limpar Cache mantém as mídias baixadas que os projetos usam", function () {
  withTmp(function (dir) {
    var st = require(path.join(CAE, "lib", "caecilia-store.js")).createCaeciliaStore({ core: core, baseDir: dir });
    var kept = path.join(st.cacheDir, "verified", "musica.mp3");
    var junk = path.join(st.cacheDir, ".quarantine", "x.part");
    [kept, junk].forEach(function (f) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x"); });
    st.clearMediaCache();
    assert.equal(fs.existsSync(kept), true);
    assert.equal(fs.existsSync(junk), false);
  });
});

test("Caecilia: reescanear a pasta mantém análise de IA e categoria escolhida à mão", function () {
  withTmp(function (dir) {
    var st = require(path.join(CAE, "lib", "caecilia-store.js")).createCaeciliaStore({ core: core, baseDir: dir });
    var root = path.join(dir, "Musicas");
    function item(n, cat) { return { id: n, filePath: path.join(root, n + ".mp3"), folderRoot: root, category: cat, bpm: 0, moods: [], tags: [], aiAnalyzed: false, aiSummary: "" }; }
    st.upsertLocalFolderItems(root, [item("a", "music"), item("b", "music"), item("c", "music")], 0);
    var lib = st.getLocalLibrary();
    lib.items[0] = Object.assign({}, lib.items[0], { aiAnalyzed: true, category: "ambience", bpm: 92, moods: ["calmo"], aiSummary: "Piano" });
    st.saveLocalLibrary(lib);
    assert.equal(st.updateLocalItemCategory("b", "sfx").ok, true);

    st.upsertLocalFolderItems(root, [item("a", "music"), item("b", "music"), item("c", "music")], 0);
    var after = {};
    st.getLocalLibrary().items.forEach(function (it) { after[it.id] = it; });
    assert.equal(after.a.aiSummary, "Piano");
    assert.equal(after.a.bpm, 92);
    assert.equal(after.a.category, "ambience");
    assert.equal(after.b.category, "sfx");

    // Categoria trocada agora, na janela de revisão, vence
    st.upsertLocalFolderItems(root, [Object.assign(item("b", "music"), { categoryChosen: true })], 0);
    assert.equal(st.getLocalLibrary().items[0].category, "music");
  });
});

test("Caecilia: HD externo desligado não apaga a biblioteca; arquivo apagado sai", function () {
  withTmp(function (dir) {
    var opt = require(path.join(CAE, "lib", "storage-optimizer.js"));
    var st = require(path.join(CAE, "lib", "caecilia-store.js")).createCaeciliaStore({ core: core, baseDir: dir });
    var online = path.join(dir, "Online");
    fs.mkdirSync(online);
    st.saveLocalLibrary({ folders: [], items: [
      { id: "off", filePath: path.join(dir, "Desligado", "a.mp3"), folderRoot: path.join(dir, "Desligado") },
      { id: "gone", filePath: path.join(online, "b.mp3"), folderRoot: online }
    ] });
    opt.runLongTermCleanup(st, {});
    assert.deepEqual(st.getLocalLibrary().items.map(function (i) { return i.id; }), ["off"]);

    // Frames exportados pelo host têm prefixo caecilia-
    fs.mkdirSync(st.mcpDir, { recursive: true });
    var frame = path.join(st.mcpDir, "caecilia-frame-123-0.png");
    fs.writeFileSync(frame, "x");
    fs.utimesSync(frame, new Date(2020, 1, 1), new Date(2020, 1, 1));
    opt.runMediumTermCleanup(st, {});
    assert.equal(fs.existsSync(frame), false);
  });
});

test("Caecilia: queda de rede não tira uma fonte da quarentena", async function () {
  var sec = require(path.join(CAE, "lib", "source-security.js"));
  var mode = "spoof";
  var wd = sec.createSourceWatchdog({
    dnsLookup: function (_h, _o, cb) { (typeof _o === "function" ? _o : cb)(null, [{ address: "93.184.216.34", family: 4 }]); },
    transport: function () {
      if (mode === "down") return Promise.reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
      if (mode === "waf") return Promise.resolve({ statusCode: 429, headers: {}, body: Buffer.from("{}") });
      if (mode === "ok") return Promise.resolve({ statusCode: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{\"a\":1}") });
      return Promise.resolve({ statusCode: 200, headers: { "content-type": "text/html" }, body: Buffer.from("<html><script>1</script></html>") });
    }
  });
  assert.equal((await wd.probeProvider("met")).status, "quarantined");
  mode = "down";
  assert.equal((await wd.releaseQuarantine("met")).ok, false);
  assert.equal(wd.isQuarantined("met"), true);
  mode = "waf";
  await wd.probeProvider("met");
  assert.equal(wd.isQuarantined("met"), true);
  mode = "ok";
  assert.equal((await wd.releaseQuarantine("met")).ok, true);
  assert.equal(wd.isQuarantined("met"), false);
});

test("Caecilia: prévia do Jamendo é o áudio e a Library of Congress respeita aviso de direitos", function () {
  var mp = require(path.join(CAE, "lib", "media-providers.js"));
  var jam = mp.normalizeByProvider("jamendo", { results: [{ id: 1, name: "Faixa", audio: "https://prod-1.storage.jamendo.com/a.mp3",
    image: "https://usercontent.jamendo.com/capa.jpg", license_ccurl: "http://creativecommons.org/licenses/by/3.0/", shareurl: "https://www.jamendo.com/track/1" }] }, "music");
  assert.equal(jam.length, 1);
  assert.match(jam[0].previewUrl, /a\.mp3$/);
  assert.match(jam[0].thumbUrl, /capa\.jpg$/);
  function loc(rights) {
    return mp.normalizeByProvider("loc", { results: [{ id: "x", title: "Foto", image_url: ["https://tile.loc.gov/a.jpg"], url: "https://www.loc.gov/item/x/", rights_advisory: rights }] }, "historical").length;
  }
  assert.equal(loc(undefined), 1);
  assert.equal(loc("No known restrictions on publication."), 1);
  assert.equal(loc("Publication may be restricted."), 0);
});

test("Gemini: configuração salva com o modelo desligado migra sozinha e o resto não muda", function () {
  withTmp(function (dir) {
    var gm = require(path.join(CAE, "lib", "gemini-model.js"));
    var st = require(path.join(CAE, "lib", "caecilia-store.js")).createCaeciliaStore({ core: core, baseDir: dir });
    st.saveConfig({ themePreset: "gothic-relic", previewVolume: 0.3 });
    var file = path.join(st.dataDir, "caecilia-config.json");
    var raw = JSON.parse(fs.readFileSync(file, "utf8"));
    raw.geminiModel = "gemini-2.5-flash";
    fs.writeFileSync(file, JSON.stringify(raw));
    var cfg = st.getConfig();
    assert.equal(cfg.geminiModel, gm.DEFAULT_GEMINI_MODEL);
    assert.notEqual(cfg.geminiModel, "gemini-2.5-flash");
    assert.equal(cfg.themePreset, "gothic-relic");
    assert.equal(cfg.previewVolume, 0.3);
    assert.equal(st.saveConfig({ geminiModel: "gemini-outro" }).value.geminiModel, "gemini-outro");
  });
});

test("temas: gravuras usam URL absoluta da página (base.css fica em outra pasta)", function () {
  var ctx = vm.createContext({ URL: URL, document: { baseURI: "file:///C:/Ext/client/panel/index.html", documentElement: {} } });
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "theme-engine.js"), "utf8"), ctx);
  assert.equal(ctx.TTMThemeEngine.buildAssetCssUrl("../shared/theme-engine/themes/x", "assets/a.jpg"),
    "url(\"file:///C:/Ext/client/shared/theme-engine/themes/x/assets/a.jpg\")");
});

test("fonte: Poppins vai dentro do plugin e o HUB entrega o arquivo", async function () {
  var css = fs.readFileSync(path.join(ROOT, "packages", "theme-engine", "base.css"), "utf8");
  var urls = css.match(/url\("fonts\/[^"]+"\)/g).map(function (u) { return u.slice(5, -2); });
  assert.equal(urls.length, 4);
  urls.concat("fonts/OFL.txt").forEach(function (u) {
    assert.ok(fs.statSync(path.join(ROOT, "packages", "theme-engine", u)).size > 1000, u);
  });
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-reg-hub-"));
  var srv = require(path.join(ROOT, "hub", "hub-server.js")).createHubServer({
    storage: core.createStorage({ baseDir: dir, pluginId: "com.totustuusmariae.augustinus" }),
    extensionsDir: dir, skipOverlayKill: true, skipRegistry: true
  });
  try {
    var info = await srv.start(0);
    var res = await new Promise(function (resolve, reject) {
      http.get({ host: "127.0.0.1", port: info.port, path: "/assets/theme-engine/" + urls[0] }, function (r) { r.resume(); resolve(r); }).on("error", reject);
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["content-type"], "font/ttf");
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Premiere real: setInterpolationTypeAtKey só aceita Time, não existe leitura do tipo, e o efeito novo
// pode só aparecer no DOM depois que o script termina (lazyDom).
function stackedEffectHost(lazyDom, customProps) {
  var scale = makeProp("Scale", null, [[0, 100, 5], [4, 200, 5]]);
  delete scale.getInterpolationTypeAtKey;
  scale.getValueAtTime = function (t) {
    var k = scale.keys(), u = (t.seconds - k[0].t) / (k[1].t - k[0].t);
    return k[0].v + (k[1].v - k[0].v) * (k[0].i === 5 ? u * u * (3 - 2 * u) : u);
  };
  var seq = makeSeq("seq-1", "Corte", [scale]);
  var clip = seq.videoTracks[0].clips[0];
  var made = [];
  var hidden = [];
  function newEffect(name) {
    if (customProps && name !== "AE.ADBE Brightness & Contrast 2") return { matchName: name, displayName: "Transform", properties: coll(customProps) };
    var b = makeProp("Brightness", 0);
    var realSet = b.setInterpolationTypeAtKey;
    b.setInterpolationTypeAtKey = function (t, i, ui) { return typeof t === "number" ? 1 : (realSet(t, i, ui), 0); };
    delete b.getInterpolationTypeAtKey;
    made.push(b);
    return { matchName: name, displayName: "Brightness & Contrast", properties: coll([b, makeProp("Contrast", 0)]) };
  }
  // Um efeito igual já estava no clipe: não pode ser tocado
  var name = "AE.ADBE Brightness & Contrast 2";
  var lead = clip.components.length;
  clip.components.push(newEffect(name));
  // Medido no Premiere 26.5.4: em vídeo o efeito novo entra antes dos que já existem
  function insert(c) { clip.components.splice(lead, 0, c); }
  var ctx = loadHost("augustinus", seq);
  ctx.Time = function () { this.seconds = 0; this.ticks = "0"; };
  ctx.qe.project = {
    getActiveSequence: function () {
      return { numVideoTracks: 1, numAudioTracks: 0, getVideoTrackAt: function () {
        return { numItems: 1, getItemAt: function () {
          return { type: "Clip", start: { ticks: clip.start.ticks }, end: { ticks: clip.end.ticks }, addVideoEffect: function (e) {
            if (lazyDom) hidden.push(newEffect(e.name));
            else insert(newEffect(e.name));
          } };
        } };
      } };
    },
    getVideoEffectByName: function (n) { return { name: n }; }
  };
  var kfs = [
    { normalizedRatio: 0, value: 100, interpolation: 5, outTangentX: 0.3333, outTangentY: 0, inTangentX: 0.1667, inTangentY: 0 },
    { normalizedRatio: 0.875, value: 0, interpolation: 5, outTangentX: 0.1667, outTangentY: 0, inTangentX: 1, inTangentY: 29.19 }
  ];
  var fx = { mediaType: "video", matchName: name, displayName: "Brightness & Contrast", params: [{ name: "Brightness", value: 100, keyframes: kfs }, { name: "Contrast", value: 0, keyframes: [] }] };
  return {
    host: ctx.$._TTM_AUGUSTINUS, made: made, scale: scale, custom: customProps, seq: seq, ctx: ctx,
    preset: { name: "BRILIN POP RAPIDO", anchorMode: "scale", components: [fx, fx] },
    endScript: function () { hidden.splice(0).forEach(insert); }
  };
}

[false, true].forEach(function (lazy) {
  test("preset com 2 efeitos iguais: os dois recebem keyframes Bézier" + (lazy ? " (efeito só aparece após o script)" : ""), function () {
    var s = stackedEffectHost(lazy);
    var res = JSON.parse(s.host.applyPreset(JSON.stringify(s.preset)));
    assert.equal(res.ok, true, res.error);
    assert.equal(res.data.simplifiedCurves, 2);
    assert.equal(res.data.pendingParams, lazy ? 2 : 0);
    s.endScript();
    if (lazy) assert.deepEqual(JSON.parse(s.host.completePendingParams()).data.warnings, []);
    assert.equal(s.made.length, 3);
    assert.deepEqual(s.made[0].writes, [], "efeito igual que já existia não pode mudar");
    [1, 2].forEach(function (i) {
      assert.deepEqual(s.made[i].keys().map(function (k) { return [k.t, k.v, k.i]; }), [[0, 100, 5], [3.5, 0, 5]]);
    });
    assert.equal(JSON.parse(s.host.completePendingParams()).data.appliedParams, 0, "não aplica duas vezes");
  });
});

test("fidelidade exata: cada efeito recebe a sua curva quadro a quadro", function () {
  var s = stackedEffectHost(true);
  s.preset.bakeBezier = true;
  var res = JSON.parse(s.host.applyPreset(JSON.stringify(s.preset)));
  assert.equal(res.data.simplifiedCurves, 0);
  s.endScript();
  s.host.completePendingParams();
  assert.ok(s.made[1].keys().length > 100 && s.made[2].keys().length > 100);
});

test("Ctrl+Z descobre a suavização sem função de leitura do Premiere", function () {
  var s = stackedEffectHost(false);
  JSON.parse(s.host.applyPreset(JSON.stringify({ name: "Zoom", anchorMode: "scale", components: [
    { mediaType: "video", matchName: "AE.ADBE Motion", displayName: "Motion", params: [{ name: "Scale", keyframes: [{ normalizedRatio: 0, value: 100, interpolation: 0 }, { normalizedRatio: 1, value: 300, interpolation: 0 }] }] }
  ] })));
  assert.equal(s.scale.keys()[0].i, 0);
  assert.equal(JSON.parse(s.host.undoLastApply()).ok, true);
  assert.deepEqual(s.scale.keys().map(function (k) { return [k.v, k.i]; }), [[100, 5], [200, 5]]);
});

test("Salvar como preset e exportar .prfpset mantêm a suavização", function () {
  var s = stackedEffectHost(false);
  var cap = JSON.parse(s.host.captureClipPreset(JSON.stringify({ anchorMode: "scale" })));
  assert.equal(cap.ok, true, cap.error);
  var kf = cap.data.components[0].params[0].keyframes;
  assert.deepEqual(kf.map(function (k) { return k.interpolation; }), [5, 5]);

  s.preset.components[0].params[0].keyframes.forEach(function (k, n) {
    k.ticks = 1805317113600 + n; // tempo absoluto do clipe original
    k.offsetFromIn = n * 0.875;
    k.offsetFromOut = 1 - n * 0.875;
  });
  var parsed = core.parsePrfpset(core.buildStandalonePrfpsetXml(Object.assign({ id: "x" }, s.preset)).xml)[0];
  var out = parsed.components[1].params[0].keyframes;
  assert.deepEqual(out.map(function (k) { return [k.offsetFromIn, k.normalizedRatio]; }), [[0, 0], [0.875, 0.875]]);
  assert.deepEqual(out.map(function (k) { return [k.value, k.interpolation, k.inTangentY, k.inTangentX, k.outTangentX]; }),
    [[100, 5, 0, 0.1667, 0.3333], [0, 5, 29.19, 1, 0.1667]]);
});

// Efeito Transform como o Premiere mostra AO VIVO: "Scale Height" vira "Scale" e a largura fica sem nome
// quando Uniform Scale está ligado; no arquivo, as caixas de seleção não têm nome.
var TRANSFORM_XML_PARAMS = [
  ["Anchor Point", 1, 6, "0.5:0.5"], ["Position", 2, 6, "0.5:0.5"], ["", 11, 4, "true"],
  ["Scale Height", 3, 2, "100."], ["Scale Width", 4, 2, "100."], ["Skew", 5, 2, "0."], ["Skew Axis", 6, 3, "0."],
  ["Rotation", 7, 3, "0."], ["Opacity", 8, 2, "100."], ["", 9, 4, "false"], ["Shutter Angle", 10, 2, "300."], ["Sampling", 12, 7, "0"]
];

function transformPresetXml(uniform) {
  var body = "", refs = "";
  TRANSFORM_XML_PARAMS.forEach(function (p, i) {
    var kf = i === 3 ? "<Keyframes>0,100.,0,0,0,0,0,0;25401600000,112.,0,0,0,0,0,0;50803200000,120.,0,0,0,0,0,0;</Keyframes>" : "";
    var v = i === 2 ? String(uniform) : p[3];
    refs += '<Param Index="' + i + '" ObjectRef="' + (10 + i) + '"/>';
    body += '<VideoComponentParam ObjectID="' + (10 + i) + '" ClassID="x" Version="10">' + (p[0] ? "<Name>" + p[0] + "</Name>" : "") +
      "<ParameterID>" + p[1] + "</ParameterID><ParameterControlType>" + p[2] + "</ParameterControlType><StartKeyframe>-91445760000000000," + v + ",0,0,0,0,0,0</StartKeyframe>" + kf + "</VideoComponentParam>";
  });
  return '<?xml version="1.0"?><PremiereData Version="3"><TreeItem ObjectID="90" ClassID="x" Version="1"><TreeItemBase Version="1"><Data ObjectRef="91"/><Name>SCALE 20% easy</Name></TreeItemBase></TreeItem><FilterPresetItem ObjectID="91" ClassID="x" Version="2">' +
    '<FilterPresets Version="1"><FilterPreset Index="0" ObjectRef="1"/></FilterPresets></FilterPresetItem>' +
    '<FilterPreset ObjectID="1" ClassID="x" Version="3"><Component ObjectRef="2"/><Type>1</Type><FilterMatchName>AE.ADBE Geometry2</FilterMatchName><AnchorInPoint>0</AnchorInPoint><AnchorOutPoint>50803200000</AnchorOutPoint><TransitionDuration>0</TransitionDuration></FilterPreset>' +
    '<VideoFilterComponent ObjectID="2" ClassID="x" Version="9"><Component Version="7"><DisplayName>Transform</DisplayName><Params Version="1">' + refs + "</Params></Component><MatchName>AE.ADBE Geometry2</MatchName></VideoFilterComponent>" + body + "</PremiereData>";
}

function liveTransform(ptBr) {
  var names = ptBr
    ? ["Ponto de ancoragem", "Posição", "Escala uniforme", "Escala", "", "Inclinar", "Eixo", "Rotação", "Opacidade", "Usar obturador", "Ângulo do obturador", "Amostragem"]
    : ["Anchor Point", "Position", "Uniform Scale", "Scale", "", "Skew", "Skew Axis", "Rotation", "Opacity", "Use Composition’s Shutter Angle", "Shutter Angle", "Sampling"];
  var defaults = [[0.5, 0.5], [0.5, 0.5], true, 100, 100, 0, 0, 0, 100, true, 0, 0];
  return names.map(function (n, i) { return makeProp(n, defaults[i]); });
}

[false, true].forEach(function (ptBr) {
  test("preset SCALE anima a escala com os nomes reais do Premiere" + (ptBr ? " em português" : ""), function () {
    var parsed = core.parsePrfpset(transformPresetXml(true))[0];
    assert.equal(parsed.name, "SCALE 20% easy");
    var s = stackedEffectHost(false, liveTransform(ptBr));
    var res = JSON.parse(s.host.applyPreset(JSON.stringify(parsed)));
    assert.equal(res.ok, true, res.error);
    assert.deepEqual(res.data.warnings, []);
    var live = s.custom;
    assert.deepEqual(live[3].keys().map(function (k) { return k.v; }), [100, 112, 120]);
    assert.equal(live[9].getValue(), false, "obturador da composição desligado, como no preset");
    assert.equal(live[10].getValue(), 300);
    assert.deepEqual(live[4].writes, [], "largura fica desativada com Uniform Scale");
  });
});

[undefined, 12].forEach(function (propCount) {
  test("Scale Width animado entra mesmo sem nome no Premiere" + (propCount ? "" : " (preset antigo, sem quantidade de propriedades)"), function () {
    var s = stackedEffectHost(false, liveTransform(false));
    var kf = function (a, b) { return [{ offsetFromIn: 0, value: a, interpolation: 5 }, { offsetFromIn: 1, value: b, interpolation: 5 }]; };
    var params = [["Uniform Scale", 2, false], ["Scale Height", 3, null, kf(100, 103)], ["Scale Width", 4, null, kf(100, 128)], ["Rotation", 7, null, kf(0, -3)]].map(function (p) {
      var o = { name: p[0], propIndex: p[1], value: p[2], keyframes: p[3] || [] };
      if (propCount) o.propCount = propCount;
      return o;
    });
    var res = JSON.parse(s.host.applyPreset(JSON.stringify({ name: "ESQ", anchorMode: "anchor_in", components: [
      { mediaType: "video", matchName: "AE.ADBE Geometry2", displayName: "Transform", params: params }] })));
    assert.equal(res.ok, true, res.error);
    assert.deepEqual(res.data.warnings, []);
    var vals = function (i) { return s.custom[i].keys().map(function (k) { return k.v; }); };
    assert.equal(s.custom[2].getValue(), false);
    assert.deepEqual([vals(3), vals(4), vals(7)], [[100, 103], [100, 128], [0, -3]]);
  });
});

test("parâmetro animado que não entra vira aviso, nunca sucesso silencioso", function () {
  var parsed = core.parsePrfpset(transformPresetXml(true))[0];
  var s = stackedEffectHost(false, [makeProp("Outra coisa", 0)]);
  var res = JSON.parse(s.host.applyPreset(JSON.stringify(parsed)));
  assert.match(res.data.warnings.join(" "), /Scale Height/);
});

test("exportar mantém posição e ID de cada parâmetro", function () {
  var parsed = core.parsePrfpset(transformPresetXml(true))[0];
  var back = core.parsePrfpset(core.buildStandalonePrfpsetXml(parsed).xml)[0];
  function shape(p) { return p.components[0].params.map(function (q) { return [q.propIndex, q.paramId, q.value]; }); }
  assert.deepEqual(shape(back), shape(parsed));
});

test("Camada de Ajuste gerada tem o tamanho da sequência, IDs novos e nada pessoal", function () {
  var zlib = require("zlib");
  function make() { return zlib.gunzipSync(core.buildAdjustmentLayerPrproj({ width: 1080, height: 1920, frameTicks: "4233600000" })).toString("utf8"); }
  var a = make(), b = make();
  assert.match(a, /<FrameRect>0,0,1080,1920</);
  assert.match(a, /<FrameRate>4233600000</);
  assert.match(a, /<IsAdjustmentLayer>true</);
  assert.doesNotMatch(a, /[A-Z]:\\/);
  var uids = function (x) { return x.match(/ObjectUID="[^"]+"/g); };
  assert.equal(uids(a).filter(function (u) { return b.indexOf(u) !== -1; }).length, 0);
  (a.match(/ObjectURef="[^"]+"/g) || []).forEach(function (u) { assert.ok(a.indexOf(u.replace("ObjectURef", "ObjectUID")) !== -1, u); });
  (a.match(/ObjectRef="\d+"/g) || []).forEach(function (u) { assert.ok(a.indexOf(u.replace("ObjectRef", "ObjectID")) !== -1, u); });
});

test("macro sem Camada de Ajuste no projeto pede para gerar uma e depois usa a importada", function () {
  var s = stackedEffectHost(false, liveTransform(false));
  s.seq.frameSizeHorizontal = 1080;
  s.seq.frameSizeVertical = 1920;
  var macro = { name: "Zoom", targetMode: "adjustment", canCreateAdjustment: true, steps: [],
    adjustment: { durationMode: "clip", align: "clip_start", scope: "span_selection" } };
  var first = JSON.parse(s.host.runMacro(JSON.stringify(macro)));
  assert.deepEqual([first.ok, first.code, first.width, first.height, first.frameTicks], [false, "NEED_ADJUSTMENT_LAYER", 1080, 1920, "4233600000"]);
  assert.deepEqual(s.scale.writes, [], "nada é alterado antes de a camada existir");

  var imported = [];
  s.ctx.File = function (p) { this.exists = true; this.fsName = p; };
  s.ctx.ProjectItemType = { BIN: 2, CLIP: 1 };
  s.ctx.app.project.rootItem.createBin = function (n) { var bin = { type: 2, name: n, children: coll([]) }; s.ctx.app.project.rootItem.children.push(bin); return bin; };
  s.ctx.app.project.importFiles = function (list, ui, bin) { imported.push(list[0]); bin.children.push({ type: 1, name: "Adjustment Layer", getMediaPath: function () { return ""; } }); return true; };
  macro.autoAdjustmentPrproj = "C:/tmp/Adjustment Layer.prproj";
  JSON.parse(s.host.runMacro(JSON.stringify(macro)));
  JSON.parse(s.host.runMacro(JSON.stringify(macro)));
  assert.equal(imported.length, 1, "importa uma vez e reaproveita");
});
