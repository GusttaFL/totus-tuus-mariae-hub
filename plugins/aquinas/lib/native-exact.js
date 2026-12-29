"use strict";
/**
 * Modo "Curva nativa exata" do Aquinas, usado pelo painel e pelo segundo plano.
 * Junta três peças: o host (ExtendScript), o Motor TTM (UXP) e o histórico de desfazer do Aquinas.
 */
function createNativeExact(options) {
  var core = options.core, store = options.store, evalHost = options.evalHost;
  var motor = options.motor || core.createMotorClient({ premiereMajor: options.premiereMajor });
  var busy = false;

  function hostCall(name, payload) {
    return evalHost(name, payload).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || "O Premiere não respondeu.");
      return r.data || {};
    });
  }

  /** operations = trechos do Aquinas + curve (Bézier). Devolve o mesmo formato de applyBakedSpans. */
  function apply(operations, label) {
    if (busy) return Promise.resolve({ ok: false, error: "Ainda estou aplicando a curva anterior." });
    busy = true;
    var prep, props = [], owners = [], errors = [], text = String(label || "Curva").slice(0, 60);
    function done(result) { busy = false; return result; }
    return motor.ping().then(function () {
      return hostCall("prepareNativeExact", { operations: operations });
    }).then(function (p) {
      prep = p;
      var byKey = {};
      operations.forEach(function (op, i) {
        var item = prep.items[i];
        if (!item || !item.target) { errors.push((item && item.error) || "Trecho não encontrado."); return; }
        var t = item.target, key = [t.trackIndex, t.clipStart, t.compMatch, t.compOrdinal, t.paramIndex].join("|");
        if (byKey[key] === undefined) { byKey[key] = props.length; props.push({ target: t, spans: [] }); owners.push([]); }
        props[byKey[key]].spans.push({ start: String(op.startTicks), end: String(op.endTicks), curve: op.curve });
        owners[byKey[key]].push(i);
      });
      if (!props.length) return { applied: [], skipped: [] };
      return core.applyNativeCurves(motor, {
        undoImport: function (name) { return evalHost("motorUndoImport", { name: name }).then(function (r) { return Boolean(r && r.ok); }); },
        undoStep: function () { return hostCall("motorUndoStep"); }
      }, props, "Aquinas: " + text);
    }).then(function (res) {
      var appliedOps = [], items = [];
      res.applied.forEach(function (n) { appliedOps = appliedOps.concat(owners[n]); });
      appliedOps.sort(function (a, b) { return a - b; });
      res.skipped.forEach(function (s) { errors.push(s.error); });
      appliedOps.forEach(function (i) { if (prep.items[i].undoItem) items.push(prep.items[i].undoItem); });
      var data = {
        appliedSpans: appliedOps.length, appliedOps: appliedOps, writtenKeys: res.writtenKeys || 0, removedKeys: 0,
        skipped: operations.length - appliedOps.length, errors: errors, limited: Boolean(res.limited),
        undoCaptured: false, undoEntry: null, undoStackCount: 0
      };
      if (!items.length) return { ok: true, data: data };
      var entry = { seqId: prep.sequenceId, seqName: prep.sequenceName, label: text, motorUndoId: res.undoId, items: items };
      return evalHost("pushUndoEntry", { entry: entry }).then(function (r) {
        data.undoCaptured = Boolean(r && r.ok);
        data.undoEntry = entry;
        data.undoStackCount = (r && r.data && r.data.undoStackCount) || 1;
        return { ok: true, data: data };
      });
    }).then(done, function (e) { return done({ ok: false, error: e.message, code: e.code }); });
  }

  /** Desfaz a última curva do Aquinas, de qualquer modo. Mesmo formato de undoLastApply. */
  function undoLast() {
    var entry = store && typeof store.peekUndoEntry === "function" ? store.peekUndoEntry() : null;
    function classic() {
      return evalHost("undoLastApply", entry ? { fallbackEntry: entry } : undefined).then(function (r) {
        // A entrada só sai do histórico quando o Premiere confirma (ou diz que ela não serve mais)
        if (r && (r.ok || r.discarded) && entry) store.popUndoEntry();
        return r;
      });
    }
    if (!entry || !entry.motorUndoId) return classic();
    function drop() {
      store.popUndoEntry();
      return evalHost("dropUndoEntry", { motorUndoId: entry.motorUndoId });
    }
    return motor.request("undo", { undoId: entry.motorUndoId, label: "Aquinas: desfazer " + entry.label }, 30000).then(function (u) {
      return drop().then(function (d) {
        var metas = entry.items.map(function (it) {
          return { clipUid: it.clipUid, compMatchName: it.compMatchName, propDisplayName: it.propDisplayName, startSec: it.startSec, endSec: it.endSec, prevBakedRecord: it.prevBakedRecord || null };
        });
        return { ok: true, data: { undoneLabel: entry.label, restoredSpans: metas.length, removedKeys: 0, alreadyUndone: u.restored === 0,
          remainingUndoCount: (d && d.data && d.data.remainingUndoCount) || 0, itemsMeta: metas } };
      });
    }, function (e) {
      if (e.code === "UNDO_GONE" || e.code === "NOT_INSTALLED" || e.code === "NOT_RUNNING") return classic(); // Premiere reiniciado: volta valores e tipos
      if (e.code === "CHANGED" || e.code === "KEYS_CHANGED" || e.code === "CLIP_CHANGED" || e.code === "EFFECT_CHANGED") {
        return drop().then(function () { return { ok: false, discarded: true, error: "O clipe mudou depois da curva. Use o Ctrl+Z do Premiere." }; });
      }
      return { ok: false, retryable: e.code === "SEQUENCE_CHANGED", error: e.code === "SEQUENCE_CHANGED"
        ? "A última curva foi aplicada na sequência \"" + entry.seqName + "\". Volte para ela para desfazer." : e.message };
    });
  }

  return { apply: apply, undoLast: undoLast, ping: function () { return motor.ping(); } };
}

module.exports = { createNativeExact: createNativeExact };
