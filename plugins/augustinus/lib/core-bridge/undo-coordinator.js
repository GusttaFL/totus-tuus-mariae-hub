"use strict";
/**
 * Decide o que um Ctrl+Z no Premiere deve desfazer: a última ação de um plugin ou a última edição do usuário.
 *
 * O que o ExtendScript grava não entra no histórico do Premiere. Mas o Premiere numera o histórico
 * (undoStackIndex): o número só muda com edição de verdade e volta ao anterior ao desfazer. Medido no 26.5.4
 * (labs/motor-uxp/prova-historico.js): clique, seleção, playhead, salvar e script não mudam o número.
 * Então: mesmo número de quando o plugin terminou = nada foi editado depois = desfaz o plugin.
 */
var MAX_ENTRIES = 20;
var MAX_STEPS = 40;

/**
 * readMark() → {index, project} ou null; nativeUndo() → um passo do histórico do Premiere;
 * run(entry) → desfaz a ação do plugin e devolve {ok, retryable}; drop(entry) → esquece a ação sem mexer no clipe;
 * onChange(quantas) → avisa se ainda há algo para capturar.
 */
function createUndoCoordinator(o) {
  var stack = [];
  // Desfazer um plugin pode criar passos novos no Premiere. same["12"] = 5: o estado 12 é igual ao 5.
  // Enquanto houver um rastro desses, a tecla continua capturada: sozinho, o Premiere refaria o que acabou de sair.
  var same = {};

  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function settle(index) {
    for (var n = 0; n < MAX_STEPS && same[index] !== undefined; n++) index = same[index];
    return index;
  }
  function count() { return stack.length + Object.keys(same).length; }
  function changed() { o.onChange(count()); }
  /** Números acima do atual já saíram do histórico e não voltam a ser usados. */
  function prune() {
    if (!Object.keys(same).length) return Promise.resolve();
    return mark().then(function (m) { if (m) Object.keys(same).forEach(function (k) { if (Number(k) > m.index) delete same[k]; }); });
  }
  function mark() {
    return Promise.resolve().then(o.readMark).then(function (m) { return m && num(m.index) !== null ? m : null; }, function () { return null; });
  }
  function rememberSame(entry) {
    return mark().then(function (m) {
      if (m && entry.before !== null && m.project === entry.project && m.index > entry.before && settle(m.index) !== entry.before) same[m.index] = entry.before;
    });
  }

  function push(entry) {
    stack.push({
      pluginId: String(entry.pluginId || ""), label: String(entry.label || entry.pluginId || "").slice(0, 80),
      before: num(entry.before) === null ? null : settle(entry.before), after: num(entry.after) === null ? null : settle(entry.after), project: String(entry.project || "")
    });
    if (stack.length > MAX_ENTRIES) stack.shift();
    changed();
  }

  /** Passo do Premiere. Se o topo do histórico é só rastro de um desfazer nosso, passa por ele antes. */
  function nativeStep(m) {
    var goal = m ? settle(m.index) : null, left = MAX_STEPS;
    function once() { return Promise.resolve().then(o.nativeUndo); }
    function rewind(at) {
      if (goal === null || at <= goal || left-- <= 0) return once();
      return once().then(mark).then(function (n) { return n && n.index < at ? rewind(n.index) : undefined; });
    }
    return Promise.resolve(rewind(m ? m.index : 0)).then(function () { return { ok: true, data: { nativeUndo: true } }; });
  }

  function runTop() {
    var entry = stack.pop();
    return Promise.resolve().then(function () { return o.run(entry); }).then(function (res) {
      if (res && res.retryable) { stack.push(entry); return res; } // nada foi desfeito (outra sequência aberta)
      return rememberSame(entry).then(function () { return res; });
    });
  }

  function undo() {
    return mark().then(function next(m) {
      var top = stack.length ? stack[stack.length - 1] : null;
      if (!top) return nativeStep(m);
      if (!m || top.after === null) return runTop(); // sem o número não dá para comparar: a ação do plugin vem primeiro
      if (top.project !== String(m.project || "")) { stack.length = 0; same = {}; return nativeStep(m); }
      var at = settle(m.index);
      if (at === top.after) return runTop();
      if (at > top.after) return nativeStep(m); // houve edição depois do plugin: ela sai primeiro
      stack.pop(); // o usuário já voltou para antes desta ação pelo próprio Premiere
      return Promise.resolve().then(function () { return o.drop(top); }).then(function () { return next(m); }, function () { return next(m); });
    }).then(function (res) { return prune().then(function () { changed(); return res; }); }, function (e) { changed(); throw e; });
  }

  /** O próprio painel do plugin já desfez a última ação dele. at = número do histórico logo antes. */
  function undoneElsewhere(pluginId, at) {
    for (var i = stack.length - 1; i >= 0; i--) {
      if (stack[i].pluginId !== pluginId) continue;
      var entry = stack.splice(i, 1)[0], last = i === stack.length;
      changed();
      return last && num(at) !== null && settle(at) === entry.after ? rememberSame(entry).then(changed) : Promise.resolve();
    }
    return Promise.resolve();
  }

  return {
    push: push, undo: undo, undoneElsewhere: undoneElsewhere, mark: mark,
    clear: function () { stack.length = 0; same = {}; changed(); },
    count: count
  };
}

module.exports = { createUndoCoordinator: createUndoCoordinator };
