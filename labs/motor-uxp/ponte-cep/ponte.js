// Ponte CEP de TESTE: só conta e desfaz passos do histórico, e só no projeto do laboratório.
(function () {
  var fs = require("fs"), path = require("path"), LAB, ultimo = null, ocupado = false, batida = 0;
  var raiz = decodeURIComponent(location.pathname).replace(/^\/([A-Za-z]:)/, "$1").replace(/\/index\.html$/, "");
  LAB = JSON.parse(fs.readFileSync(path.join(raiz, "config.json"), "utf8")).lab;
  function pede() {
    if (ocupado) return;
    try {
      if (Date.now() - batida > 2000) { batida = Date.now(); fs.writeFileSync(path.join(LAB, "ponte-vivo.json"), JSON.stringify({ t: batida })); }
      var m = JSON.parse(fs.readFileSync(path.join(LAB, "ponte-pede.json"), "utf8"));
      if (m.id === ultimo) return;
      ultimo = m.id;
      if (Date.now() > m.ate || (m.cmd !== "indice" && m.cmd !== "desfaz")) return;
      ocupado = true;
      var arg = JSON.stringify(LAB.replace(/\\/g, "/").toLowerCase() + "/projetos/");
      window.__adobe_cep__.evalScript("TTMLAB." + m.cmd + "(" + arg + "," + (Number(m.n) || 0) + ")", function (r) {
        ocupado = false; fs.writeFileSync(path.join(LAB, "ponte-resposta.json"), JSON.stringify({ id: m.id, r: String(r) }));
      });
    } catch (e) {}
  }
  setInterval(pede, 20);
})();
