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

  /** Falha ao abrir vai para um arquivo, porque o painel pode ficar em branco. */
  function logFailure(err) {
    try {
      var fs = req("fs"), path = req("path");
      var dir = path.join(process.env.APPDATA || req("os").homedir(), "TotusTuusMariaeHub", "logs");
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, "acutis-boot-error.log"), new Date().toISOString() + " " + String((err && err.stack) || err) + "\n", "utf8");
    } catch (_e) {}
  }

  window.AcutisBoot = {
    start: function (suffix) {
      var path = req("path"), root = extensionRoot();
      var lib = req(path.join(root, "lib", "acutis-core.js"));
      var core = req(path.join(root, "lib", "core-bridge"));
      return { lib: lib, core: core, cep: cep, fs: req("fs"), path: path, root: root, app: lib.createAcutis({ core: core, root: root, cep: cep, extensionId: lib.PLUGIN_ID + suffix }) };
    },
    logFailure: logFailure
  };
})();
