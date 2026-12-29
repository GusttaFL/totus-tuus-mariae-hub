"use strict";
// Traduz o que foi apertado dentro do painel para o nome do atalho (ex.: "Ctrl+WheelUp"). Sem tela aqui, para dar para testar.
(function (root) {
  var BUTTONS = { 1: "MouseMiddle", 3: "Mouse4", 4: "Mouse5" };

  function mods(ev) {
    var out = "";
    if (ev.ctrlKey) out += "Ctrl+";
    if (ev.altKey) out += "Alt+";
    if (ev.shiftKey) out += "Shift+";
    return out;
  }

  /** Devolve o atalho, ou "" quando o que foi apertado não pode virar atalho. */
  function fromKey(ev) {
    var strong = ev.ctrlKey || ev.altKey;
    var key = String(ev.key || "");
    var code = String(ev.code || "");
    if (/^F([1-9]|1[0-2])$/i.test(key)) return mods(ev) + key.toUpperCase();
    if (/^Numpad[0-9]$/.test(code)) return mods(ev) + code;
    if (strong && key === " ") return mods(ev) + "Space";
    if (strong && /^[a-z0-9]$/i.test(key)) return mods(ev) + key.toUpperCase();
    return "";
  }

  function fromMouseDown(ev) {
    return BUTTONS[ev.button] ? mods(ev) + BUTTONS[ev.button] : "";
  }

  function fromWheel(ev) {
    // Com Shift o navegador troca a rolagem para o lado
    var delta = ev.deltaY || ev.deltaX || 0;
    if (!delta || !mods(ev)) return "";
    return mods(ev) + (delta < 0 ? "WheelUp" : "WheelDown");
  }

  /** Aviso da aba Atalhos: { text, canRestart } ou null quando está tudo certo. */
  function serviceWarning(health) {
    var h = health || {};
    if (h.overlayStatus === "missing_binary") {
      return { text: "Os atalhos não funcionam: falta um arquivo do Augustinus. Atualize ou reinstale pelo HUB.", canRestart: false };
    }
    if (h.overlayStatus === "stopped" || h.overlayStatus === "error") {
      return { text: "Os atalhos estão parados: a parte do Augustinus que ouve o teclado e o mouse não está rodando.", canRestart: true };
    }
    if (h.hookError) {
      return { text: "O Windows não deixou o Augustinus ouvir " + h.hookError + ". Os atalhos podem não responder.", canRestart: true };
    }
    return null;
  }

  var api = { fromKey: fromKey, fromMouseDown: fromMouseDown, fromWheel: fromWheel, serviceWarning: serviceWarning };
  // O painel do Premiere também tem "module": lá vale a janela
  root.TTMKeybindCapture = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
