"use strict";
/**
 * Parte comum do Acutis, usada pelo painel e pelo segundo plano: configuração, conversa com o Premiere e lista de comandos.
 */
var crypto = require("crypto");
var fs = require("fs");
var path = require("path");
var reduceCurve = require("./curve-reduce.js").reduceCurve;

var PLUGIN_ID = "com.totustuusmariae.acutis";
var PLUGIN_VERSION = require("../hub.manifest.json").version;
var CONFIG_FILE = "acutis-config.json";

var CHOICES = {
  target: ["both", "motion", "transform"],
  mode: ["keep", "pivot"],
  reference: ["clip", "group", "frame"],
  alignTo: ["frame", "group"]
};
var FLAGS = ["useCrop", "nest", "trimPng"];
/** [mínimo, máximo] de cada número. */
var NUMBERS = { margin: [0, 45], splitGap: [0, 400], frames: [0, 3000] };
var DEFAULTS = { target: "both", mode: "keep", reference: "clip", alignTo: "frame", useCrop: true, nest: true, trimPng: false, margin: 0, splitGap: 0, frames: 5, gap: "", uiZoom: 0, favorites: ["align-center", "fit", "fill", "copy-anchor", "paste-anchor", "split-cols-2"] };

/** Só entram campos conhecidos e com valor válido; o resto fica como estava. */
function mergeConfig(patch, base) {
  var out = Object.assign({}, DEFAULTS, base);
  var p = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
  Object.keys(CHOICES).forEach(function (k) { if (CHOICES[k].indexOf(p[k]) !== -1) out[k] = p[k]; });
  FLAGS.forEach(function (k) { if (typeof p[k] === "boolean") out[k] = p[k]; });
  Object.keys(NUMBERS).forEach(function (k) { if (typeof p[k] === "number" && p[k] >= NUMBERS[k][0] && p[k] <= NUMBERS[k][1]) out[k] = p[k]; });
  if (p.gap === "" || (typeof p.gap === "number" && isFinite(p.gap) && Math.abs(p.gap) <= 20000)) out.gap = p.gap;
  // Lupa: 0 é o automático
  if (p.uiZoom === 0 || (typeof p.uiZoom === "number" && p.uiZoom >= 0.6 && p.uiZoom <= 1.4)) out.uiZoom = p.uiZoom;
  if (Array.isArray(p.favorites)) out.favorites = p.favorites.filter(function (id, i) { return TOOL_IDS.indexOf(id) !== -1 && p.favorites.indexOf(id) === i; });
  return out;
}

var POINTS = [
  ["superior esquerdo", 0, 0], ["superior central", 0.5, 0], ["superior direito", 1, 0],
  ["esquerdo", 0, 0.5], ["central", 0.5, 0.5], ["direito", 1, 0.5],
  ["inferior esquerdo", 0, 1], ["inferior central", 0.5, 1], ["inferior direito", 1, 1]
];
var POINT_IDS = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];

/** Modelos de tela dividida: [x, y, largura, altura] de 0 a 1. A primeira parte é a do clipe da trilha mais baixa. */
var LAYOUTS = [
  ["cols-2", "2 lado a lado", [[0, 0, 1 / 2, 1], [1 / 2, 0, 1 / 2, 1]]],
  ["rows-2", "2 empilhados", [[0, 0, 1, 1 / 2], [0, 1 / 2, 1, 1 / 2]]],
  ["cols-3", "3 lado a lado", [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]]],
  ["rows-3", "3 empilhados", [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]]],
  ["big-2", "1 grande e 2", [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1 / 2], [2 / 3, 1 / 2, 1 / 3, 1 / 2]]],
  ["grid-4", "4 em grade", [[0, 0, 1 / 2, 1 / 2], [1 / 2, 0, 1 / 2, 1 / 2], [0, 1 / 2, 1 / 2, 1 / 2], [1 / 2, 1 / 2, 1 / 2, 1 / 2]]]
];

/** Comandos que aparecem no Ctrl+Espaço do Augustinus e podem ir para um slot ou uma tecla. */
var COMMANDS = [{ id: "open-panel", name: "Acutis: Abrir painel", description: "Abre o painel do Acutis." }]
  .concat(POINTS.map(function (p, i) {
    return { id: "anchor-" + POINT_IDS[i], name: "Acutis: Anchor " + p[0], description: "Leva o anchor point para o ponto " + p[0] + " sem mover a imagem.", fn: "moveAnchor", args: { fx: p[1], fy: p[2] } };
  }), [
    ["align-left", "Alinhar à esquerda", "align", { side: "left" }], ["align-hcenter", "Centralizar na horizontal", "align", { side: "hcenter" }],
    ["align-right", "Alinhar à direita", "align", { side: "right" }], ["align-top", "Alinhar no topo", "align", { side: "top" }],
    ["align-vcenter", "Centralizar na vertical", "align", { side: "vcenter" }], ["align-bottom", "Alinhar embaixo", "align", { side: "bottom" }],
    ["align-center", "Centralizar no quadro", "align", { side: "center" }],
    ["distribute-x", "Distribuir na horizontal", "distribute", { axis: "x" }], ["distribute-y", "Distribuir na vertical", "distribute", { axis: "y" }],
    ["fit", "Caber no quadro", "frameClip", { kind: "fit" }], ["fill", "Preencher o quadro", "frameClip", { kind: "fill" }],
    ["rotate-right", "Girar 90° à direita", "rotate", { degrees: 90 }], ["rotate-left", "Girar 90° à esquerda", "rotate", { degrees: -90 }],
    ["flip-x", "Espelhar na horizontal", "flip", { axis: "x" }], ["flip-y", "Espelhar na vertical", "flip", { axis: "y" }],
    ["copy-anchor", "Copiar anchor", "copyAnchor", {}], ["paste-anchor", "Colar anchor", "pasteAnchor", {}],
    ["copy-motion", "Copiar movimento", "copyMotion", {}], ["paste-motion", "Colar movimento", "pasteMotion", {}],
    ["stagger", "Entrar um a um, de baixo para cima", "stagger", { reverse: false }], ["stagger-top", "Entrar um a um, de cima para baixo", "stagger", { reverse: true }], ["start-together", "Começar juntos", "stagger", { frames: 0 }],
    ["reset-position", "Zerar posição", "reset", { what: "position" }], ["reset-scale", "Zerar escala", "reset", { what: "scale" }],
    ["reset-rotation", "Zerar rotação", "reset", { what: "rotation" }], ["reset-all", "Zerar tudo", "reset", { what: "all" }]
  ].concat(LAYOUTS.map(function (l) { return ["split-" + l[0], "Tela dividida, " + l[1], "splitScreen", { cells: l[2] }]; })).map(function (c) { return { id: c[0], name: "Acutis: " + c[1], description: c[1] + " nos clipes selecionados.", fn: c[2], args: c[3] }; }));

/** Ferramentas que podem virar favoritas no painel: tudo, menos a grade e o próprio painel. */
var TOOL_IDS = COMMANDS.filter(function (c) { return c.fn && c.fn !== "moveAnchor"; }).map(function (c) { return c.id; });

function describeWarnings(list) {
  var out = [];
  (list || []).forEach(function (w) {
    var name = String(w).slice(String(w).indexOf(":") + 1);
    if (w === "size") out.push("Texto e gráfico não informam o tamanho: usei o quadro inteiro.");
    else if (w === "scale-limit") out.push("O clipe chegou a 10000% de escala, o máximo do Premiere, e não alcança o tamanho pedido.");
    else if (w === "nest-size") out.push("Há texto ou gráfico dentro da nest, que não informa o tamanho: a área usada foi o quadro inteiro.");
    else if (w === "nest-big") out.push("Há nests demais dentro desta nest: as mais fundas contaram como a composição inteira.");
    else if (w === "png-skip") out.push("Uma imagem não pôde ser medida (grande demais ou fora deste computador): a área dela foi o arquivo inteiro.");
    else if (w === "nest-adjust") out.push("Uma camada de ajuste dentro da nest mexe na imagem e não entra na conta.");
    else if (w === "cell-anim") out.push("Há clipe com animação na tela dividida: ele pode sair da parte dele enquanto se move.");
    else if (w === "skew") out.push("O Transform tem inclinação (Skew): confira o resultado.");
    else if (/^above:/.test(w)) out.push("\"" + name + "\" vem antes do Transform e pode deslocar a imagem. Deixe o Transform antes dele.");
    else if (/^moves:/.test(w)) out.push("\"" + name + "\" também mexe na imagem e não entra na conta do canto.");
  });
  return out;
}

/** o = { core, root, cep, extensionId } ; cep = window.__adobe_cep__ */
function createAcutis(o) {
  var storage = o.core.createStorage({ pluginId: PLUGIN_ID, baseDir: o.baseDir });
  var file = path.join(storage.dataDir, CONFIG_FILE);
  var io = o.core.createSafeJsonIo({
    getBackupDir: function () { return path.join(storage.dataDir, ".backups"); },
    acceptsRoot: function (v) { return Boolean(v) && typeof v === "object" && !Array.isArray(v); }
  });
  var loading = null;

  function getConfig() { return mergeConfig(io.read(file, function () { return {}; }), DEFAULTS); }
  function saveConfig(patch) {
    var next = mergeConfig(patch, getConfig());
    io.write(file, next);
    return next;
  }

  function dispatch(type, data) {
    if (o.cep) o.cep.dispatchEvent({ type: type, scope: "APPLICATION", appId: "PPRO", extensionId: o.extensionId, data: JSON.stringify(data || {}) });
  }
  function listen(type, fn) {
    if (!o.cep) return;
    o.cep.addEventListener(type, function (evt) {
      var data = null;
      try { data = typeof evt.data === "string" ? JSON.parse(evt.data) : evt.data; } catch (_e) {}
      fn(data || {});
    });
  }

  // O texto vai entre aspas dentro do script. Quebras de linha Unicode em nomes encerrariam o texto no meio
  function quote(text) {
    return "\"" + JSON.stringify(String(text)).slice(1, -1).replace(/[\u2028\u2029]/g, function (c) { return "\\u" + c.charCodeAt(0).toString(16); }) + "\"";
  }
  function evalScript(code) {
    return new Promise(function (resolve) {
      if (!o.cep) return resolve("");
      o.cep.evalScript(code, function (r) { resolve(String(r)); });
      return undefined;
    });
  }
  function ensureHost() {
    if (loading) return loading;
    var file2 = function (n) { return quote(path.join(o.root, "host", n).replace(/\\/g, "/")); };
    // Plugin atualizado com o Premiere aberto: o host antigo continua na memória. Vale a marca do arquivo, e não a versão,
    // porque a versão fica em 1.0.0 até a primeira publicação
    var build = hostBuild(o.root);
    loading = evalScript("$._TTM_ACUTIS && $._TTM_ACUTIS.build").then(function (v) {
      if (v === build) return true;
      return evalScript("(function(){try{if(typeof JSON!=='object')$.evalFile(" + file2("json2.jsx") + ");$.evalFile(" + file2("PPRO.jsx") + ");$._TTM_ACUTIS.build=" + quote(build) + ";return $._TTM_ACUTIS.build;}catch(e){return 'erro: '+e.message;}})()")
        .then(function (r) { if (r !== build) loading = null; return r === build; });
    });
    return loading;
  }
  /** Chama uma função do host e devolve { ok, data } ou { ok: false, error }. Nunca rejeita. */
  function call(fn, args) {
    if (!/^[a-zA-Z]+$/.test(fn)) return Promise.resolve({ ok: false, error: "Função inválida." });
    return ensureHost().then(function (ready) {
      if (!ready) return { ok: false, error: "O Premiere ainda não carregou o Acutis. Feche e abra o painel." };
      return evalScript("$._TTM_ACUTIS." + fn + "(" + quote(JSON.stringify(args || {})) + ")").then(function (r) {
        try { return JSON.parse(r); } catch (_e) { return { ok: false, error: "O Premiere não respondeu como esperado." }; }
      });
    });
  }

  /**
   * A ação já está certa, com um keyframe por quadro. Com o Motor TTM instalado, troca por poucos keyframes com alças.
   * Qualquer falha volta para a versão com um keyframe por quadro, que continua igual na tela.
   */
  function refine(r, again, limitMs) {
    var heavy = (r.ok && r.data.heavy) || [];
    if (r.ok) delete r.data.heavy;
    if (!heavy.length) return Promise.resolve(r);
    var deadline = Date.now() + (limitMs || 3000), jobs = [];
    heavy.forEach(function (h) {
      var less = Date.now() < deadline ? reduceCurve(h, deadline) : null;
      if (less && less.keys.length <= h.keys * 0.6) jobs.push({ id: h.id, before: h.keys, position: h.position, keys: less.keys, spans: less.spans });
    });
    if (!jobs.length) return Promise.resolve(r);
    var motor = o.motor || o.core.createMotorClient({}), token = r.data.token, ids = jobs.map(function (j) { return j.id; }), changed = false, undoId = null;
    function host(fn, args) {
      return call(fn, args).then(function (x) { if (!x.ok) throw new Error(x.error); return x.data; });
    }
    function done(x) {
      if (x.armed) r.data.armed = x.armed;
      return r;
    }
    return motor.ping(1500).then(function () {
      changed = true;
      return host("nativePrepare", { token: token, jobs: jobs.map(function (j) { return { id: j.id, keys: j.keys }; }) });
    }).then(function (p) {
      return o.core.applyNativeCurves(motor, {
        undoImport: function (name) { return call("motorUndoImport", { name: name }).then(function (x) { return x.ok; }); },
        undoStep: function () { return host("motorUndoStep"); }
      }, jobs.map(function (j, n) { return { target: p.targets[n], spans: j.spans }; }), "Acutis: menos keyframes");
    }).then(function (res) {
      undoId = res.undoId || null;
      if (res.skipped.length) throw new Error(res.skipped[0].error);
      return host("nativeFinish", { token: token, ids: ids, redo: again });
    }).then(function (f) {
      jobs.forEach(function (j) { if (j.position && r.data.bakedKeys) r.data.bakedKeys += f.keys[j.id] - j.before; });
      return done(f);
    }).catch(function (e) {
      r.data.motor = e.code === "NOT_INSTALLED" ? "missing" : "failed";
      r.data.motorError = e.message;
      if (!changed) return r;
      var back = undoId ? motor.request("undo", { undoId: undoId, label: "Acutis: voltar" }, 30000).catch(function () {}) : Promise.resolve();
      return back.then(function () { return host("nativeRevert", { token: token, ids: ids, redo: again }); }).then(done, function (e2) {
        return { ok: false, error: "A troca por menos keyframes parou no meio (" + e2.message + "). Use Desfazer no Acutis." };
      });
    });
  }

  /** Executa uma ação que mexe nos clipes e avisa a barra do Augustinus, que cuida do Ctrl+Z. */
  function act(fn, args) {
    return call(fn, args).then(function (r) { return refine(r, false); }).then(function (r) {
      if (r.ok && r.data.armed) dispatch("com.totustuusmariae.hub.undo.armed", Object.assign({ pluginId: PLUGIN_ID }, r.data.armed));
      if (r.ok) dispatch(PLUGIN_ID + ".changed", {});
      return r;
    });
  }

  /** Junta a configuração salva aos dados do botão ou do comando. */
  function argsFor(fn, args, cfg) {
    var c = cfg || getConfig();
    var base = { useCrop: c.useCrop, nest: c.nest };
    if (fn === "moveAnchor" || fn === "pasteAnchor") Object.assign(base, { target: c.target, mode: c.mode, reference: c.reference });
    if (fn === "align") Object.assign(base, { reference: c.alignTo, margin: c.margin });
    if (fn === "frameClip") base.margin = c.margin;
    if (fn === "splitScreen") base.gap = c.splitGap;
    if (fn === "stagger") base.frames = c.frames;
    if (fn === "distribute") base.gap = c.gap === "" ? null : c.gap;
    return Object.assign(base, args);
  }

  /** Ações que dependem do tamanho da imagem: só nelas vale a pena medir PNG. */
  function needsImage(fn) { return !/^(reset|stagger|copyMotion|pasteMotion)$/.test(fn); }

  /** fromUser: o próprio painel desfez, então a barra precisa saber que esta ação já saiu. */
  function undo(fromUser, force) {
    // A barra do Augustinus espera o desfazer por 4 segundos
    return call("undoLast", { force: force === true }).then(function (r) { return refine(r, false, 1000); }).then(function (r) {
      if (r.ok && fromUser) dispatch("com.totustuusmariae.hub.undo.disarm", { pluginId: PLUGIN_ID, at: r.data.at });
      if (r.ok) dispatch(PLUGIN_ID + ".changed", {});
      return r;
    });
  }
  function redo(fromUser) {
    return call("redoLast", {}).then(function (r) { return refine(r, true); }).then(function (r) {
      if (!r.ok) return r;
      if (fromUser) dispatch("com.totustuusmariae.hub.undo.redone", { pluginId: PLUGIN_ID });
      if (r.data.armed) dispatch("com.totustuusmariae.hub.undo.armed", Object.assign({ pluginId: PLUGIN_ID }, r.data.armed));
      dispatch(PLUGIN_ID + ".changed", {});
      return r;
    });
  }

  return {
    getConfig: getConfig, saveConfig: saveConfig, storage: storage, dispatch: dispatch, listen: listen,
    call: call, act: act, argsFor: argsFor, needsImage: needsImage, undo: undo, redo: redo
  };
}

function hubPayload() {
  return {
    pluginId: PLUGIN_ID, name: "Acutis", version: PLUGIN_VERSION,
    commands: COMMANDS.map(function (c) { return { id: c.id, name: c.name, description: c.description }; })
  };
}

/** Marca do host instalado: muda sempre que o PPRO.jsx muda. */
function hostBuild(root) {
  return crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "host", "PPRO.jsx"))).digest("hex").slice(0, 12);
}

module.exports = {
  PLUGIN_ID: PLUGIN_ID, hostBuild: hostBuild, PLUGIN_VERSION: PLUGIN_VERSION, DEFAULTS: DEFAULTS, COMMANDS: COMMANDS, LAYOUTS: LAYOUTS,
  mergeConfig: mergeConfig, describeWarnings: describeWarnings, createAcutis: createAcutis, hubPayload: hubPayload
};
