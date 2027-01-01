/* Partida comum do painel e do segundo plano: acha a pasta da extensão e carrega o módulo central. */
(function () {
  "use strict";
  var req = (window.cep_node && window.cep_node.require) || window.require;
  var cep = window.__adobe_cep__ || null;

  /** Nunca require relativo no CEP: a pasta de partida muda (regra 4). */
  function extensionRoot() {
    var raw = String(cep.getSystemPath("extension") || "").replace(/^file:\/\//i, "");
    if (/^\/[a-zA-Z]:/.test(raw)) raw = raw.slice(1);
    try { raw = decodeURIComponent(raw); } catch (_e) {}
    return req("path").normalize(raw);
  }

  // Arquivo ou link solto em cima do painel: sem isto o Chromium troca a página por ele, com acesso ao Node
  ["dragover", "drop"].forEach(function (type) { window.addEventListener(type, function (e) { e.preventDefault(); }); });

  /** Texto do projeto (nome de clipe) em uma linha só: não inventa linha no registro. */
  function oneLine(text) { return String(text === undefined || text === null ? "" : text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").slice(0, 300); }
  /** Registro acima de 1 MB começa de novo; o anterior fica em .old. */
  function trimLog(file) {
    var fs = req("fs");
    try { if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + ".old"); } catch (_e) {}
  }

  /** Falha ao abrir vai para um arquivo, porque o painel pode ficar em branco. */
  function logFailure(err) {
    try {
      var fs = req("fs"), path = req("path");
      var dir = path.join(process.env.APPDATA || req("os").homedir(), "TotusTuusMariaeHub", "logs");
      fs.mkdirSync(dir, { recursive: true });
      var file = path.join(dir, "acutis-boot-error.log");
      trimLog(file);
      fs.appendFileSync(file, new Date().toISOString() + " " + String((err && err.stack) || err).slice(0, 4000) + "\n", "utf8");
    } catch (_e) {}
  }

  window.AcutisBoot = {
    start: function (suffix) {
      var path = req("path"), root = extensionRoot();
      var lib = req(path.join(root, "lib", "acutis-core.js"));
      var core = req(path.join(root, "lib", "core-bridge"));
      return { lib: lib, core: core, cep: cep, fs: req("fs"), path: path, fileUrl: function (p) { return req("url").pathToFileURL(p).href; }, root: root, app: lib.createAcutis({ core: core, root: root, cep: cep, extensionId: lib.PLUGIN_ID + suffix }) };
    },
    logFailure: logFailure, oneLine: oneLine, trimLog: trimLog
  };
})();
