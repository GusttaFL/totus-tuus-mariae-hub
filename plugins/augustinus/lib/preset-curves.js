"use strict";
/**
 * Curvas dos presets do Augustinus, iguais às salvas:
 *  - applyPending: manda ao Motor TTM as alças do preset que o ExtendScript não consegue gravar;
 *  - readCaptured: ao salvar um preset de um clipe, descobre as alças medindo a animação.
 */
var curve = require("./core-bridge/motor-curve");

var MAX_KEYS = 500; // o motor aceita 600 por tipo de propriedade em cada pedido
var MAX_PROPS = 150;
// Falhas de uma propriedade só, ou passageiras: vale repetir separando as propriedades
var SPLIT = { UNSUPPORTED: true, MISMATCH: true, REFUSED: true, BAD_REQUEST: true };

function createPresetCurves(options) {
  var core = options.core, evalHost = options.evalHost;
  var motor = options.motor || core.createMotorClient({ premiereMajor: options.premiereMajor });

  var host = {
    undoImport: function (name) { return evalHost("motorUndoImport", { name: name }).then(function (r) { return Boolean(r && r.ok); }); },
    undoStep: function () {
      return evalHost("motorUndoStep").then(function (r) { if (!r || !r.ok) throw new Error((r && r.error) || "O Premiere não respondeu."); });
    }
  };

  function batches(items) {
    var out = [], cur = [], keys = 0;
    items.forEach(function (it) {
      var n = it.spans.length * 2;
      if (cur.length && (keys + n > MAX_KEYS || cur.length >= MAX_PROPS)) { out.push(cur); cur = []; keys = 0; }
      cur.push(it); keys += n;
    });
    if (cur.length) out.push(cur);
    return out;
  }

  function send(items, label, result) {
    return core.applyNativeCurves(motor, host, items.map(function (it) { return { target: it.target, spans: it.spans }; }), label).then(function (r) {
      result.applied += r.applied.length;
      r.skipped.forEach(function (s) { result.failed.push({ name: items[s.index].name, code: s.code, error: s.error }); });
    }, function (e) {
      if (SPLIT[e.code] && items.length > 1) {
        var half = Math.ceil(items.length / 2);
        return send(items.slice(0, half), label, result).then(function () { return send(items.slice(half), label, result); });
      }
      items.forEach(function (it) { result.failed.push({ name: it.name, code: e.code || "ERROR", error: e.message }); });
    });
  }

  /** Devolve { applied, failed, warnings }. Nunca rejeita: sem o motor o preset continua aplicado, só sem a curva. */
  function applyPending(label) {
    var result = { applied: 0, failed: [], warnings: [] };
    return evalHost("prepareNativeCurves").then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || "O Premiere não respondeu.");
      var items = r.data.items || [];
      (r.data.errors || []).forEach(function (x) { result.failed.push(x); });
      if (!items.length) return;
      return motor.ping().then(function () {
        return batches(items).reduce(function (p, group) {
          return p.then(function () { return send(group, "Augustinus: " + String(label || "Preset").slice(0, 60), result); });
        }, Promise.resolve());
      }, function (e) {
        items.forEach(function (it) { result.failed.push({ name: it.name, code: e.code, error: e.message }); });
      });
    }).catch(function (e) { result.failed.push({ name: "", code: e.code || "ERROR", error: e.message }); }).then(function () {
      var seen = {};
      result.failed.forEach(function (f) { (seen[f.error] = seen[f.error] || []).push(f.name); });
      Object.keys(seen).forEach(function (text) {
        var names = seen[text].filter(function (n, i, all) { return n && all.indexOf(n) === i; });
        result.warnings.push("Entrou sem a curva exata" + (names.length ? " (" + names.join(", ") + ")" : "") + ": " + text);
      });
      return result;
    });
  }

  return { applyPending: applyPending, readCaptured: function (components) { return readCaptured(components); } };
}

/** Troca as medidas que o host tirou de cada trecho pelas alças. Devolve o nome dos parâmetros cuja curva não deu para ler. */
function readCaptured(components) {
  var unread = [];
  (components || []).forEach(function (c) {
    ((c && c.params) || []).forEach(function (p) {
      var kfs = (p && p.keyframes) || [], bad = false, bezier = {};
      kfs.forEach(function (a, i) {
        var samples = a.samples, b = kfs[i + 1];
        delete a.samples;
        if (!samples || !samples.length || !b) return;
        var sec = b.offsetFromIn - a.offsetFromIn, v0 = a.value, v1 = b.value, values = samples;
        if (Array.isArray(v0)) {
          var dx = v1[0] - v0[0], dy = v1[1] - v0[1], len = Math.hypot(dx, dy), off = 0;
          if (len < 1e-9) return;
          values = samples.map(function (s) {
            var x = s[0] - v0[0], y = s[1] - v0[1];
            off = Math.max(off, Math.abs(x * dy - y * dx) / len);
            return (x * dx + y * dy) / len;
          });
          if (off > Math.max(2e-5, len * 2e-4)) { bad = true; return; } // caminho curvo na tela
          v0 = 0; v1 = len;
        }
        var lo = Math.min.apply(null, values.concat([v0, v1])), hi = Math.max.apply(null, values.concat([v0, v1]));
        var fit = curve.fitSegment(v0, v1, sec, values.map(function (v, n) { return { u: (n + 1) / (values.length + 1), v: v }; }),
          (hi - lo) * 1e-4 + Math.max(Math.abs(lo), Math.abs(hi), 0.01) * 1e-6);
        if (!fit) { bad = true; return; }
        if (fit.kind === "hold") return;
        a.outTangentY = fit.out.v; a.outTangentX = fit.out.x;
        b.inTangentY = fit["in"].v; b.inTangentX = fit["in"].x;
        if (fit.kind === "bezier") { bezier[i] = true; bezier[i + 1] = true; }
      });
      // Um keyframe com curva de um lado só é Bézier no Premiere; o lado reto fica reto pelas alças
      kfs.forEach(function (k, i) { if (bezier[i] && k.interpolation !== 4) k.interpolation = 5; });
      if (bad) unread.push((c.displayName || c.matchName) + " > " + p.name);
    });
  });
  return unread;
}

module.exports = { createPresetCurves: createPresetCurves, readCaptured: readCaptured };
