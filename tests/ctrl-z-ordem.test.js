"use strict";
// Ctrl+Z no Premiere: a última coisa feita volta primeiro, seja do usuário ou de um plugin.
// O histórico simulado segue o que foi medido no Premiere 26.5.4 (labs/motor-uxp/prova-historico.js).
var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var ROOT = path.resolve(__dirname, "..");
var createUndoCoordinator = require(path.join(ROOT, "packages", "core-bridge", "undo-coordinator.js")).createUndoCoordinator;

/** Premiere de mentira: número do histórico só sobe com edição e volta ao anterior ao desfazer. */
function fakePremiere() {
  var doc = {}, hist = [], next = 5, plugins = {}, dropped = [], pr = { project: "P1", steps: 0 };
  function at() { return hist.length ? hist[hist.length - 1].id : 4; }
  function nativeEntry(change) { next += 1 + (next % 3); hist.push({ id: next, change: change }); change(true); }
  pr.doc = function () { return JSON.stringify(Object.keys(doc).filter(function (k) { return doc[k]; }).sort()); };
  pr.edit = function (name) { nativeEntry(function (on) { doc[name] = on; }); };
  pr.nativeUndo = function () { pr.steps++; var e = hist.pop(); if (e) e.change(false); };
  /** kind: script (não entra no histórico), motor (um passo) ou misto (efeito nativo + valores por script) */
  pr.plugin = function (id, name, kind) {
    var before = at();
    if (kind !== "script") nativeEntry(function (on) { doc[name + ":efeito"] = on; });
    if (kind !== "motor") doc[name + ":valor"] = true;
    (plugins[id] = plugins[id] || []).push({ name: name, kind: kind, after: at() });
    pr.co.push({ pluginId: id, label: name, before: before, after: at(), project: pr.project });
  };
  pr.runPlugin = function (id) {
    var a = plugins[id].pop();
    // O motor volta pelo próprio Premiere quando a curva é o topo do histórico; senão grava de volta, o que cria passo novo
    if (a.kind === "motor" && at() === a.after) pr.nativeUndo();
    else if (a.kind !== "script") nativeEntry(function (on) { doc[a.name + ":efeito"] = !on; });
    doc[a.name + ":valor"] = false;
    return { ok: true };
  };
  pr.at = at;
  pr.dropped = dropped;
  pr.armed = 0;
  pr.co = createUndoCoordinator({
    readMark: function () { return pr.noMark ? null : { index: at(), project: pr.project }; },
    nativeUndo: pr.nativeUndo,
    run: function (e) { return pr.refuse ? { ok: false, retryable: true } : pr.runPlugin(e.pluginId); },
    drop: function (e) { dropped.push(e.label); plugins[e.pluginId].pop(); },
    onChange: function (n) { pr.armed = n; }
  });
  return pr;
}

test("Elastic por script e depois Ctrl+Z: volta só a curva, os keyframes do usuário ficam", async function () {
  var pr = fakePremiere();
  pr.edit("keyframe 1"); pr.edit("keyframe 2");
  var mine = pr.doc();
  pr.plugin("aquinas", "Elastic", "script");
  // cliques, seleção e playhead não mudam o número: nada a simular
  await pr.co.undo();
  assert.equal(pr.doc(), mine);
  assert.equal(pr.steps, 0, "o Premiere não pode desfazer nada aqui");
  assert.equal(pr.armed, 0);
});

test("edição feita depois da curva sai primeiro, e a curva continua disponível", async function () {
  var pr = fakePremiere();
  pr.edit("kf"); var a = pr.doc();
  pr.plugin("aquinas", "Bounce", "script"); var b = pr.doc();
  pr.edit("mover clipe");
  await pr.co.undo(); assert.equal(pr.doc(), b); assert.equal(pr.armed, 1);
  await pr.co.undo(); assert.equal(pr.doc(), a); assert.equal(pr.armed, 0);
});

test("ordem sempre inversa em 4.000 sequências aleatórias", async function () {
  var seed = 20261229;
  function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }
  for (var round = 0; round < 4000; round++) {
    var pr = fakePremiere(), states = [pr.doc()], n = 0, left = 4 + rnd(14), log = [];
    while (left-- > 0 || states.length > 1) {
      var op = left < 0 ? 9 : rnd(10);
      if (op < 3) { pr.edit("u" + (++n)); states.push(pr.doc()); log.push("edita"); }
      else if (op < 6) { var k = ["script", "motor", "misto"][rnd(3)]; pr.plugin(rnd(2) ? "aquinas" : "augustinus", "p" + (++n), k); states.push(pr.doc()); log.push(k); }
      else if (states.length > 1) {
        // sem captura ligada, a tecla vai direto ao Premiere
        if (pr.armed) await pr.co.undo(); else pr.nativeUndo();
        states.pop(); log.push("Z");
        assert.equal(pr.doc(), states[states.length - 1], "rodada " + round + ": " + log.join(" "));
      }
    }
  }
});

test("botão do painel: a barra acompanha e o próximo Ctrl+Z continua na ordem", async function () {
  var pr = fakePremiere();
  pr.edit("a"); var s1 = pr.doc();
  pr.plugin("augustinus", "preset", "misto"); var s2 = pr.doc();
  pr.plugin("aquinas", "curva", "misto");
  var at = pr.at(); pr.runPlugin("aquinas"); await pr.co.undoneElsewhere("aquinas", at);
  assert.equal(pr.doc(), s2); assert.ok(pr.armed > 0);
  await pr.co.undo(); assert.equal(pr.doc(), s1);
  await pr.co.undo(); assert.equal(pr.doc(), "[]", "passa pelos rastros sem trazer o preset de volta");
  assert.equal(pr.armed, 0);
});

test("voltou pelo menu do Premiere para antes da ação: a ação é esquecida, não refeita", async function () {
  var pr = fakePremiere();
  pr.edit("a"); pr.edit("b"); pr.plugin("aquinas", "exata", "motor");
  pr.nativeUndo(); // Editar > Desfazer
  await pr.co.undo();
  assert.deepEqual(pr.dropped, ["exata"]);
  assert.equal(pr.doc(), JSON.stringify(["a"]));
});

test("outra sequência aberta não perde a ação; outro projeto limpa; sem número, vale a ação do plugin", async function () {
  var pr = fakePremiere();
  pr.edit("a"); pr.plugin("aquinas", "x", "script");
  pr.refuse = true; assert.equal((await pr.co.undo()).retryable, true); assert.equal(pr.armed, 1);
  pr.refuse = false; pr.project = "P2"; await pr.co.undo(); assert.equal(pr.armed, 0); assert.equal(pr.steps, 1);
  var q = fakePremiere(); q.noMark = true; q.edit("a"); var s = q.doc(); q.plugin("aquinas", "x", "script"); await q.co.undo(); assert.equal(q.doc(), s);
});

test("a barra não desliga a captura em clique nem em atalho solto", function () {
  var cs = fs.readFileSync(path.join(ROOT, "packages", "overlay-host", "src", "OverlayHost.cs"), "utf8");
  var mouse = cs.slice(cs.indexOf("private IntPtr MouseHookCallback"), cs.indexOf("private IntPtr HookCallback"));
  assert.ok(!/SetUndoArmed|undo\/disarm/.test(mouse));
  var key = cs.slice(cs.indexOf("private IntPtr HookCallback"), cs.indexOf("private void ToggleOverlay"));
  assert.ok(!/SetUndoArmed/.test(key), "a tecla não pode desligar a captura antes da resposta: o segundo Ctrl+Z rápido iria ao Premiere");
  assert.ok(/_typedRun >= 3/.test(key));
});
