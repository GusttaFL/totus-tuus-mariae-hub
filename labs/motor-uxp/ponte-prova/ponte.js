// Ponte CEP de TESTE: executa os cenários e o código do Aquinas (cópia do repositório), só no projeto do laboratório.
(function () {
  var fs = require("fs"), path = require("path"), ultimo = null, ocupado = false;
  var raiz = decodeURIComponent(location.pathname).replace(/^\/([A-Za-z]:)/, "$1").replace(/\/index\.html$/, "");
  var cfg = JSON.parse(fs.readFileSync(path.join(raiz, "config.json"), "utf8")), LAB = cfg.lab, AQ = path.join(cfg.repo, "plugins", "aquinas"), exato = null;
  var pasta = LAB.replace(/\\/g, "/").toLowerCase() + "/projetos/", j = function (x) { return JSON.stringify(x); };
  // Aquinas sempre do repositório: a cópia instalada divide o mesmo ExtendScript e pode ser de outra versão
  var h = AQ.replace(/\\/g, "/") + "/host/", garante = "if(!$._TTM_AQUINAS||$._TTM_AQUINAS.origem!=='prova'){$.evalFile(" + j(h + "json2.jsx") + ");$.evalFile(" + j(h + "PPRO.jsx") + ");$._TTM_AQUINAS.origem='prova';}";
  // O Augustinus sempre do repositório: a cópia instalada tem o mesmo nome e pode ser de outra versão
  var AU = path.join(cfg.repo, "plugins", "augustinus"), hu = AU.replace(/\\/g, "/") + "/host/", curvas = null;
  garante += "if(!$._TTM_AUGUSTINUS||$._TTM_AUGUSTINUS.origem!=='prova'){$.evalFile(" + j(hu + "json2.jsx") + ");$.evalFile(" + j(hu + "PPRO.jsx") + ");$._TTM_AUGUSTINUS.origem='prova';}";
  function curvasAugustinus() {
    if (!curvas) curvas = require(path.join(AU, "lib", "preset-curves.js")).createPresetCurves({ core: require(path.join(AU, "lib", "core-bridge")), premiereMajor: parseInt(JSON.parse(window.__adobe_cep__.getHostEnvironment()).appVersion, 10), evalHost: function (n, a) { return chama("augustinus." + n, a); } });
    return curvas;
  }
  // Mesma sequência do serviço do Augustinus: aplica, completa o que faltou e só então grava as curvas
  function presetAugustinus(p) {
    return chama(p.steps ? "augustinus.runMacro" : "augustinus.applyPreset", p).then(function (r) {
      if (!r.ok) return r;
      return (r.data.pendingParams > 0 ? chama("augustinus.completePendingParams") : Promise.resolve(null)).then(function (x) {
        if (x && x.ok) r.data.warnings = r.data.warnings.concat(x.data.warnings);
        return curvasAugustinus().applyPending(p.name);
      }).then(function (c) { r.data.curvas = c; return r; });
    });
  }
  // Camadas soltas: o mesmo módulo do plugin
  function camadasAugustinus(m) {
    return require(path.join(AU, "lib", "layer-macro.js")).createLayerMacro({ core: require(path.join(AU, "lib", "core-bridge")), premiereMajor: parseInt(JSON.parse(window.__adobe_cep__.getHostEnvironment()).appVersion, 10), evalHost: function (n, a) { return chama("augustinus." + n, a); } }).run(m);
  }
  function capturaAugustinus() {
    return chama("augustinus.captureClipPreset", { anchorMode: "anchor_in" }).then(function (r) { if (r.ok) r.data.semLeitura = curvasAugustinus().readCaptured(r.data.components); return r; });
  }
  function chama(nome, a) { return new Promise(function (ok) { window.__adobe_cep__.evalScript(garante + "TTMPROVA.chama(" + j(pasta) + "," + j(nome) + "," + j(j(a || {})) + ")", function (r) { try { ok(JSON.parse(r)); } catch (e) { ok({ ok: false, error: String(r) }); } }); }); }
  function responde(id, r) { ocupado = false; var f = path.join(LAB, "ponte-resposta.json"); fs.writeFileSync(f, j({ id: id, r: r })); }
  // O mesmo caminho do plugin: painel oculto do CEP chamando o módulo do Aquinas
  function motorAquinas() {
    if (!exato) {
      var pilha = [], env = JSON.parse(window.__adobe_cep__.getHostEnvironment());
      exato = require(path.join(AQ, "lib", "native-exact.js")).createNativeExact({ core: require(path.join(AQ, "lib", "core-bridge")), premiereMajor: parseInt(env.appVersion, 10), evalHost: function (n, a) { return chama("aquinas." + n, a); },
        store: { pilha: pilha, peekUndoEntry: function () { return pilha[pilha.length - 1] || null; }, popUndoEntry: function () { return pilha.pop(); } } });
      exato.pilha = pilha;
    }
    return exato;
  }
  function pede() {
    if (ocupado) return;
    try {
      var m = JSON.parse(fs.readFileSync(path.join(LAB, "ponte-pede.json"), "utf8"));
      if (m.id === ultimo) return;
      ultimo = m.id;
      if (Date.now() > m.ate) return;
      ocupado = true;
      var t0 = Date.now(), p = m.cmd === "exato" ? motorAquinas().apply(m.a.ops, m.a.nome).then(function (r) { if (r.ok && r.data.undoEntry) exato.pilha.push(r.data.undoEntry); return r; })
        : m.cmd === "preset" ? presetAugustinus(m.a) : m.cmd === "captura" ? capturaAugustinus()
        : m.cmd === "camadas" ? camadasAugustinus(m.a) : m.cmd === "exatoDesfaz" ? motorAquinas().undoLast() : chama(m.cmd, m.a);
      p.then(function (r) { r.ms = Date.now() - t0; responde(m.id, r); }, function (e) { responde(m.id, { ok: false, error: String(e.message) }); });
    } catch (e) {}
  }
  window.__adobe_cep__.evalScript(garante + "'ok'", function (r) { fs.writeFileSync(path.join(LAB, "ponte-vivo.json"), j({ t: Date.now(), r: r })); setInterval(pede, 20); });
})();
