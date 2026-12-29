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
  function apply(operations, label, restoring) {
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
      appliedOps.forEach(function (i) { if (prep.items[i].undoItem) items.push(Object.assign({}, prep.items[i].undoItem, { exactCurve: operations[i].curve })); });
      var data = {
        appliedSpans: appliedOps.length, appliedOps: appliedOps, writtenKeys: res.writtenKeys || 0, removedKeys: 0,
        skipped: operations.length - appliedOps.length, errors: errors, limited: Boolean(res.limited),
        undoCaptured: false, undoEntry: null, undoStackCount: 0
      };
      if (!items.length || restoring) return { ok: true, data: data };
      var entry = { seqId: prep.sequenceId, seqName: prep.sequenceName, label: text, motorUndoId: res.undoId, items: items, histBefore: prep.historyBefore };
      return evalHost("pushUndoEntry", { entry: entry }).then(function (r) {
        data.undoCaptured = Boolean(r && r.ok);
        data.undoEntry = entry;
        data.undoStackCount = (r && r.data && r.data.undoStackCount) || 1;
        if (r && r.data && r.data.history) Object.assign(entry, { histBefore: r.data.history.before, histAfter: r.data.history.after, histProject: r.data.history.project });
        return { ok: true, data: data };
      });
    }).then(done, function (e) { return done({ ok: false, error: e.message, code: e.code }); });
  }

  /**
   * O script do Premiere devolve valores e tipos dos keyframes, mas não o tamanho das alças.
   * Se antes da ação desfeita o trecho tinha uma curva exata nossa, ela é gravada de novo.
   */
  function restoreHandles(entry) {
    var older = store && typeof store.listUndoEntries === "function" ? store.listUndoEntries() : [];
    function near(a, b) { return Math.abs(Number(a) - Number(b)) <= 0.001; }
    function lastCurve(it) {
      for (var n = older.length - 1; n >= 0; n--) {
        if (older[n].seqId !== entry.seqId) continue;
        var hit = (older[n].items || []).filter(function (o) {
          return o && o.clipUid === it.clipUid && o.compIndex === it.compIndex && o.compMatchName === it.compMatchName && o.propIndex === it.propIndex &&
            Number(o.startSec) < Number(it.endSec) - 0.001 && Number(o.endSec) > Number(it.startSec) + 0.001;
        })[0];
        if (hit) return near(hit.startSec, it.startSec) && near(hit.endSec, it.endSec) ? hit.exactCurve : null; // só vale a ação mais recente do trecho
      }
      return null;
    }
    var ops = [];
    (entry.items || []).forEach(function (it) {
      var k = it && it.keys, curve = k && k.length === 2 && (k[0].interp === 5 || k[1].interp === 5) ? lastCurve(it) : null;
      if (curve) ops.push({ clipUid: it.clipUid, compIndex: it.compIndex, compMatchName: it.compMatchName, compDisplayName: it.compDisplayName, propIndex: it.propIndex, propDisplayName: it.propDisplayName,
        startSec: it.startSec, endSec: it.endSec, startTicks: k[0].ticks, endTicks: k[1].ticks, curve: curve });
    });
    if (!ops.length) return Promise.resolve(false);
    return apply(ops, "voltar a curva anterior", true).then(function (r) { return !r.ok || r.data.appliedSpans < ops.length; });
  }

  /** Desfaz a última curva do Aquinas, de qualquer modo. Mesmo formato de undoLastApply. */
  function undoLast() {
    var entry = store && typeof store.peekUndoEntry === "function" ? store.peekUndoEntry() : null;
    function classic() {
      return evalHost("undoLastApply", entry ? { fallbackEntry: entry } : undefined).then(function (r) {
        // A entrada só sai do histórico quando o Premiere confirma (ou diz que ela não serve mais)
        if (r && (r.ok || r.discarded) && entry) store.popUndoEntry();
        if (!r || !r.ok || !entry || !r.data) return r;
        return restoreHandles(entry).then(function (lost) { r.data.handlesLost = lost; return r; });
      });
    }
    if (!entry || !entry.motorUndoId) return classic();
    function drop() {
      store.popUndoEntry();
      return evalHost("dropUndoEntry", { motorUndoId: entry.motorUndoId });
    }
    var native = false;
    return evalHost("undoMotorNatively", { motorUndoId: entry.motorUndoId }).then(function (r) { native = Boolean(r && r.ok && r.data && r.data.undone); }, function () {}).then(function () {
      return motor.request("undo", { undoId: entry.motorUndoId, label: "Aquinas: desfazer " + entry.label }, 30000); // confere (e grava só o que faltar)
    }).then(function (u) {
      return drop().then(function (d) {
        var metas = entry.items.map(function (it) {
          return { clipUid: it.clipUid, compMatchName: it.compMatchName, propDisplayName: it.propDisplayName, startSec: it.startSec, endSec: it.endSec, prevBakedRecord: it.prevBakedRecord || null };
        });
        return { ok: true, data: { undoneLabel: entry.label, restoredSpans: metas.length, removedKeys: 0, alreadyUndone: u.restored === 0 && !native,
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

  /** O usuário já voltou para antes desta ação pelo Premiere: sai do histórico sem mexer no clipe. */
  function forgetLast() {
    var entry = store && typeof store.popUndoEntry === "function" ? store.popUndoEntry() : null;
    return evalHost("dropUndoEntry", { any: true }).then(function () { return { ok: true, data: { undoneLabel: entry ? entry.label : "Curva", itemsMeta: entry ? entry.items : [], restoredSpans: 0, removedKeys: 0, forgotten: true } }; });
  }

  return { apply: apply, undoLast: undoLast, forgetLast: forgetLast, ping: function () { return motor.ping(); } };
}

module.exports = { createNativeExact: createNativeExact };
