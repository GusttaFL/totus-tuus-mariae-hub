// Ponte CEP de TESTE do Acutis: roda o plugin do repositório, só no projeto do laboratório.
(function () {
  var fs = require("fs"), path = require("path"), ultimo = null, ocupado = false, j = JSON.stringify;
  var raiz = decodeURIComponent(location.pathname).replace(/^\/([A-Za-z]:)/, "$1").replace(/\/index\.html$/, "");
  var cfg = JSON.parse(fs.readFileSync(path.join(raiz, "config.json"), "utf8")), LAB = cfg.lab, AC = path.join(cfg.repo, "plugins", "acutis");
  var pasta = LAB.replace(/\\/g, "/").toLowerCase() + "/projetos/";
  var lib = require(path.join(AC, "lib", "acutis-core.js")), core = require(path.join(AC, "lib", "core-bridge"));
  function novo() { return lib.createAcutis({ core: core, root: AC, cep: window.__adobe_cep__, extensionId: "com.totustuusmariae.acutisprova.bg", baseDir: path.join(LAB, "dados") }); }
  var app = novo();
  // Troca os scripts sem reabrir o Premiere: o plugin e os cenários são lidos de novo da pasta do repositório
  function recarrega() { app = novo(); return new Promise(function (ok) { window.__adobe_cep__.evalScript("$.evalFile(" + j(path.join(cfg.repo, "labs", "acutis-real", "ponte", "host.jsx").replace(/\\/g, "/")) + ");typeof TTMPROVA", function (r) { ok({ ok: r === "object", data: r }); }); }); }
  function chama(nome, a) { return new Promise(function (ok) { window.__adobe_cep__.evalScript("TTMPROVA.chama(" + j(pasta) + "," + j(nome) + "," + j(j(a || {})) + ")", function (r) { try { ok(JSON.parse(r)); } catch (e) { ok({ ok: false, error: String(r) }); } }); }); }
  // Toda ação do Acutis confere antes se o projeto aberto é o do laboratório
  function acutis(m) {
    return chama("estado").then(function (e) {
      if (!e.ok) return e;
      if (m.cmd === "undo") return app.undo(false, true);
      if (m.cmd === "redo") return app.redo(false);
      return m.cmd === "act" ? app.act(m.a.fn, m.a.args) : app.call(m.a.fn, m.a.args);
    });
  }
  function pede() {
    if (ocupado) return;
    try {
      var m = JSON.parse(fs.readFileSync(path.join(LAB, "pede.json"), "utf8"));
      if (m.id === ultimo) return;
      ultimo = m.id;
      if (Date.now() > m.ate) return;
      ocupado = true;
      var t0 = Date.now(), fim = function (r) { ocupado = false; r.ms = Date.now() - t0; fs.writeFileSync(path.join(LAB, "resposta.json"), j({ id: m.id, r: r })); };
      (m.cmd === "recarrega" ? recarrega() : /^(act|call|undo|redo)$/.test(m.cmd) ? acutis(m) : chama(m.cmd, m.a)).then(fim, function (e) { fim({ ok: false, error: String(e.message) }); });
    } catch (e) {}
  }
  window.__adobe_cep__.evalScript("typeof TTMPROVA", function (r) { fs.writeFileSync(path.join(LAB, "vivo.json"), j({ t: Date.now(), r: r })); setInterval(pede, 20); });
})();
