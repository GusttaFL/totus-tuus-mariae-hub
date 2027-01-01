"use strict";
/**
 * Cliente do Motor TTM (packages/motor-uxp) usado pelos plugins. Duas partes:
 *  - createMotorClient: envia pedidos ao motor por arquivos na pasta de dados dele;
 *  - applyNativeCurves: aplica curvas Bézier exatas com os keyframes que já existem, confere e volta atrás se algo sair diferente.
 */
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var curve = require("./motor-curve");

var MOTOR_ID = "com.totustuusmariae.motor";
var PROTOCOL = 2;
var CHECK_POINTS = 11;
var MAX_ROWS = 600;

function motorError(code, text) { var e = new Error(text); e.code = code; return e; }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/** Pastas de dados do motor, da versão do Premiere pedida (ou de todas, a mais recente primeiro). */
function findMotorDirs(appData, major) {
  var base = path.join(appData, "Adobe", "UXP", "PluginsStorage", "PPRO"), out = [];
  function list(dir) { try { return fs.readdirSync(dir); } catch (e) { return []; } }
  list(base).forEach(function (ver) {
    if (!/^\d+$/.test(ver) || (major && ver !== String(major))) return;
    list(path.join(base, ver)).forEach(function (kind) {
      var dir = path.join(base, ver, kind, MOTOR_ID, "PluginData");
      try { out.push({ dir: dir, t: fs.statSync(path.join(dir, "alive.json")).mtimeMs }); } catch (e) {}
    });
  });
  return out.sort(function (a, b) { return b.t - a.t; }).map(function (x) { return x.dir; });
}

function createMotorClient(options) {
  var opts = options || {};
  var appData = opts.appData || process.env.APPDATA || "";
  function dir() {
    var d = opts.dir || (appData ? findMotorDirs(appData, opts.premiereMajor)[0] : null);
    if (!d) throw motorError("NOT_INSTALLED", "O Motor TTM não está instalado. Instale pelo HUB e reinicie o Premiere.");
    return d;
  }
  function writeAtomic(target, text) {
    var tmp = target + ".part";
    fs.writeFileSync(tmp, text, "utf8");
    for (var n = 0; ; n++) {
      try { fs.renameSync(tmp, target); return; } catch (e) {
        if (n >= 20) { try { fs.unlinkSync(tmp); } catch (e2) {} throw e; }
        var until = Date.now() + 5; while (Date.now() < until) { /* antivírus segurando o arquivo */ }
      }
    }
  }
  function request(command, args, timeoutMs) {
    var wait = timeoutMs || 30000, id = crypto.randomUUID(), d, res, req;
    try {
      d = dir();
      req = path.join(d, "req-" + id + ".json"); res = path.join(d, "res-" + id + ".json");
      writeAtomic(req, JSON.stringify({ id: id, protocol: PROTOCOL, until: Date.now() + wait, command: command, args: args || {} }));
    } catch (e) { return Promise.reject(e); }
    var end = Date.now() + wait;
    function poll() {
      var text = null;
      try { text = fs.readFileSync(res, "utf8"); } catch (e) {}
      if (text !== null) {
        var r = null;
        try { r = JSON.parse(text); } catch (e) {}
        if (r && r.id === id) {
          try { fs.unlinkSync(res); } catch (e) {}
          if (!r.ok) throw motorError(r.code || "ERROR", r.error || "Erro no Motor TTM.");
          return r.data;
        }
      }
      if (Date.now() > end) {
        var started = true;
        try { fs.unlinkSync(req); started = false; } catch (e) {}
        // O pedido ainda estava na fila: com certeza não rodou
        throw motorError(started ? "TIMEOUT" : "NOT_RUNNING", started
          ? "O Motor TTM demorou para responder. Confira o clipe; se algo mudou, use Ctrl+Z."
          : "O Motor TTM não está respondendo. Reinicie o Premiere.");
      }
      return sleep(12).then(poll);
    }
    return sleep(8).then(poll);
  }
  return {
    request: request,
    ping: function (timeoutMs) { return request("hello", {}, timeoutMs || 2500); }
  };
}

function big(t) { return BigInt(String(t)); }
function secondsBetween(a, b) { return Number(big(b) - big(a)) / curve.TICKS_PER_SEC; }
function tickAt(a, b, i, n) { return String(big(a) + ((big(b) - big(a)) * BigInt(i)) / BigInt(n)); }
function fractionAt(a, b, t) { return Number(big(t) - big(a)) / Number(big(b) - big(a)); }

/** Posição ao longo da reta entre dois pontos. off = quanto saiu dela (caminho curvo). */
function alongLine(p0, p1, p) {
  var dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy), rx = p[0] - p0[0], ry = p[1] - p0[1];
  if (len < 1e-9) return { d: 0, off: Math.hypot(rx, ry) };
  return { d: (rx * dx + ry * dy) / len, off: Math.abs(rx * dy - ry * dx) / len };
}
/** Medidas de um trecho como números simples, seja número ou ponto. */
function scalarSegment(v0, v1, samples, point) {
  if (!point) return { v0: v0, v1: v1, values: samples, curved: false };
  var len = Math.hypot(v1[0] - v0[0], v1[1] - v0[1]), curved = false;
  var values = samples.map(function (s) { var r = alongLine(v0, v1, s); if (r.off > Math.max(2e-5, len * 2e-4)) curved = true; return r.d; });
  return { v0: 0, v1: len, values: values, curved: curved };
}
function toleranceFor(v0, v1, values) {
  var lo = Math.min(v0, v1), hi = Math.max(v0, v1);
  (values || []).forEach(function (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); });
  return (hi - lo) * 5e-4 + Math.max(Math.abs(lo), Math.abs(hi), 0.01) * 1e-6;
}

/** Alças já prontas (preset do Premiere): { out: { v, x }, in: { v, x } }, com v = velocidade por segundo e x = influência de 0 a 1. */
function readyHandles(h) {
  function side(s) {
    if (!s || typeof s.v !== "number" || !isFinite(s.v) || typeof s.x !== "number" || !isFinite(s.x)) throw motorError("BAD_HANDLES", "O preset tem uma alça inválida.");
    return { v: s.v, x: Math.min(1, Math.max(curve.MIN_INFLUENCE, s.x)) };
  }
  return { out: side(h.out), "in": side(h["in"]) };
}

/** Decide as alças de cada keyframe que será trocado. Lança erro com texto para o usuário quando não dá para garantir. */
function planProperty(keyTicks, spans, read) {
  var point = Boolean(read.point), handles = {}, sorted = spans.slice().sort(function (a, b) { return big(a.start) < big(b.start) ? -1 : 1; });
  var ranges = [], checks = [], keep = [];
  function value(t) {
    var v = read.values[t], good = point ? (Array.isArray(v) && v.length === 2 && v.every(isFinite)) : (typeof v === "number" && isFinite(v));
    if (!good) throw motorError("UNSUPPORTED", "Esta propriedade não aceita curva nativa. Use o modo com keyframes.");
    return v;
  }
  function side(t) { return handles[t] || (handles[t] = {}); }
  sorted.forEach(function (sp, n) {
    if (n && big(sp.start) < big(sorted[n - 1].end)) throw motorError("OVERLAP", "Os trechos selecionados se sobrepõem.");
    var i = keyTicks.indexOf(sp.start), j = keyTicks.indexOf(sp.end), v0 = value(sp.start), v1 = value(sp.end), sec = secondsBetween(sp.start, sp.end);
    if (point) {
      for (var k = i; k < j; k++) {
        var seg = read.segments[keyTicks[k] + ":" + keyTicks[k + 1]];
        if (seg && scalarSegment(value(keyTicks[k]), value(keyTicks[k + 1]), seg.samples, true).curved) {
          throw motorError("CURVED_PATH", "O caminho da Posição é curvo na tela e a curva nativa o deixaria reto. Use o modo com keyframes.");
        }
      }
    }
    var delta = point ? Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) : v1 - v0;
    var h = sp.handles ? readyHandles(sp.handles) : curve.handlesForCurve(sp.curve, delta, sec);
    // Preset pode sair e voltar ao mesmo valor: aí a variação é zero e o tamanho do movimento vem das alças
    var size = sp.handles ? Math.max(Math.abs(delta), Math.abs(h.out.v * h.out.x * sec), Math.abs(h["in"].v * h["in"].x * sec)) : Math.abs(delta);
    if (point && delta > 0) {
      // Medido no Premiere 26.5.4: em propriedade de ponto o movimento nunca passa do keyframe final nem volta antes do inicial
      for (var q = 1; q < 40; q++) {
        var at = curve.evalSegment(0, delta, sec, h.out, h["in"], q / 40) / delta;
        if (at > 1.001 || at < -0.001) throw motorError("POINT_OVERSHOOT", "Na Posição o Premiere não deixa a curva passar do ponto e voltar. Use o modo com keyframes nela.");
      }
    }
    side(sp.start).out = h.out; side(sp.end)["in"] = h["in"];
    checks.push({ start: sp.start, end: sp.end, v0: v0, v1: v1, seconds: sec, out: h.out, "in": h["in"], delta: delta, size: size });
    var last = ranges[ranges.length - 1];
    if (last && last[1] === sp.start) last[1] = sp.end; else ranges.push([sp.start, sp.end]);
  });
  // O lado de fora de cada ponta precisa continuar como estava, mas a API não deixa ler alças: descobre medindo
  function neighbor(a, b) {
    var seg = read.segments[a + ":" + b];
    if (!seg) throw motorError("NEIGHBOR", "Não consegui ler o trecho vizinho.");
    var s = scalarSegment(value(a), value(b), seg.samples, point), n = seg.samples.length, sec = secondsBetween(a, b);
    if (s.curved) throw motorError("CURVED_PATH", "O caminho da Posição é curvo no trecho vizinho e mudaria. Use o modo com keyframes.");
    var tol = toleranceFor(s.v0, s.v1, s.values) / 5;
    var fit = curve.fitSegment(s.v0, s.v1, sec, s.values.map(function (v, i) { return { u: fractionAt(a, b, tickAt(a, b, i + 1, n + 1)), v: v }; }), tol);
    if (!fit) throw motorError("NEIGHBOR", "O trecho vizinho tem uma curva que não consigo preservar. Selecione os dois trechos e aplique junto.");
    keep.push({ start: a, end: b });
    return fit;
  }
  ranges.forEach(function (r) {
    var i = keyTicks.indexOf(r[0]), j = keyTicks.indexOf(r[1]), fit;
    if (i > 0) { fit = neighbor(keyTicks[i - 1], r[0]); if (fit.kind !== "hold") side(r[0])["in"] = fit["in"]; }
    if (j < keyTicks.length - 1) {
      fit = neighbor(r[1], keyTicks[j + 1]);
      if (fit.kind === "hold") throw motorError("HOLD", "O trecho seguinte é Hold e deixaria de ser. Use o modo com keyframes neste trecho.");
      side(r[1]).out = fit.out;
    }
  });
  var keys = Object.keys(handles).sort(function (a, b) { return big(a) < big(b) ? -1 : 1; });
  var measure = [], marks = [];
  checks.forEach(function (c) { for (var i = 1; i <= CHECK_POINTS; i++) { measure.push(tickAt(c.start, c.end, i, CHECK_POINTS + 1)); marks.push(c); } });
  keep.forEach(function (c) { for (var i = 1; i <= 7; i++) { measure.push(tickAt(c.start, c.end, i, 8)); marks.push(null); } });
  return { point: point, ranges: ranges, keys: keys.map(function (t) { return { ticks: t, row: curve.rowFor(handles[t]["in"], handles[t].out) }; }), measure: measure, marks: marks };
}

/** Compara o que o Premiere mostra com o desenho da curva, e os vizinhos com o que eram. */
function verifyProperty(plan, result) {
  var limited = false, worst = 0;
  if (!result || !result.after || result.after.length !== plan.measure.length) return { ok: false, limited: false, worst: Infinity };
  for (var i = 0; i < plan.measure.length; i++) {
    var c = plan.marks[i], got = result.after[i], want, tol, diff, lo, hi;
    if (!c) {
      want = result.before[i];
      diff = plan.point ? Math.hypot(got[0] - want[0], got[1] - want[1]) : Math.abs(got - want);
      var span = 0;
      for (var k = 0; k < plan.measure.length; k++) {
        if (plan.marks[k]) continue;
        span = Math.max(span, plan.point ? Math.hypot(result.before[k][0] - want[0], result.before[k][1] - want[1]) : Math.abs(result.before[k] - want));
      }
      tol = span * 1e-3 + (plan.point ? 2e-5 : Math.max(Math.abs(want), 0.01) * 2e-6);
    } else {
      var u = fractionAt(c.start, c.end, plan.measure[i]);
      if (plan.point) {
        var r = alongLine(c.v0, c.v1, got);
        want = curve.evalSegment(0, c.delta, c.seconds, c.out, c["in"], u);
        diff = Math.hypot(r.d - want, r.off); lo = 0; hi = c.delta; got = r.d; tol = c.delta * 1e-3 + 2e-5;
      } else {
        want = curve.evalSegment(c.v0, c.v1, c.seconds, c.out, c["in"], u);
        diff = Math.abs(got - want); lo = Math.min(c.v0, c.v1); hi = Math.max(c.v0, c.v1);
        tol = c.size * 1e-3 + Math.max(Math.abs(c.v0), Math.abs(c.v1), 0.01) * 2e-6;
      }
      // Opacidade não passa de 100, Escala não fica negativa: o Premiere corta a sobra da curva
      if (diff > tol && ((want > hi && got >= hi - tol && got < want) || (want < lo && got <= lo + tol && got > want))) { limited = true; continue; }
      if (c.delta) worst = Math.max(worst, diff / Math.abs(c.delta));
    }
    if (!(diff <= tol)) return { ok: false, limited: limited, worst: diff };
  }
  return { ok: true, limited: limited, worst: worst };
}

/**
 * props = [{ target, spans: [{ start, end, curve }] }] (ticks em texto). No lugar de curve, handles recebe as alças prontas de um preset.
 * host.undoImport(nome) desfaz a importação temporária e só devolve true se foi ela mesma que saiu.
 * host.undoStep() desfaz a última gravação (usado só quando o Premiere não gravou os keyframes).
 */
function applyNativeCurves(motor, host, props, label) {
  var plans = [], skipped = [], sessionId = null, name = "TTM Motor " + crypto.randomUUID();
  function chain(index, error) { skipped.push({ index: index, code: error.code || "ERROR", error: error.message }); }

  // Aqui os keyframes do trecho saíram e os novos não entraram: se o desfazer falhar, a pessoa precisa saber
  function restoreStep() {
    return Promise.resolve().then(function () { return host.undoStep(); }).catch(function () {
      throw motorError("RESTORE", "A gravação ficou pela metade e não consegui voltar sozinho. Aperte Ctrl+Z uma vez agora.");
    });
  }
  function cleanup() {
    if (!sessionId) return Promise.resolve();
    var id = sessionId; sessionId = null;
    return motor.request("cancel", { session: id }, 15000).then(function () {}, function () {});
  }
  function send(flip) {
    return motor.request("apply", {
      session: sessionId, label: label, flip: flip || null,
      props: plans.map(function (p) { return { target: p.target, ranges: p.plan.ranges, keys: p.plan.keys.map(function (k) { return [k.ticks, k.index]; }), measure: p.plan.measure }; })
    }, 60000);
  }

  return motor.request("read", {
    props: props.map(function (p) { return { target: p.target, spans: p.spans.map(function (s) { return [s.start, s.end]; }) }; })
  }, 30000).then(function (res) {
    var numeric = [], points = [];
    props.forEach(function (p, i) {
      var r = res.props[i];
      if (!r || !r.ok) { chain(i, motorError((r && r.code) || "ERROR", (r && r.error) || "Não consegui ler a propriedade.")); return; }
      try {
        var plan = planProperty(p.target.keyTicks, p.spans, r), list = plan.point ? points : numeric;
        if (list.length + plan.keys.length > MAX_ROWS) throw motorError("TOO_MANY", "Trechos demais de uma vez. Selecione menos.");
        plan.keys.forEach(function (k) { k.index = list.length; list.push(k.row); });
        plans.push({ index: i, target: p.target, plan: plan });
      } catch (e) { chain(i, e); }
    });
    if (!plans.length) return { applied: [], skipped: skipped };
    var library = curve.buildLibraryXml({ name: name, numeric: numeric, points: points });
    sessionId = name;
    return motor.request("prepare", { name: name, sequenceId: plans[0].target.sequenceId, numeric: numeric.length, points: points.length, library: library }, 60000).then(function () {
      return host.undoImport(name);
    }).then(function (clean) {
      if (clean !== true) throw motorError("IMPORT_LEFT", "Não consegui limpar a importação temporária. Nada foi aplicado.");
      return send(null);
    }).then(function (r) {
      if (r.partial) {
        return restoreStep().then(function () { throw motorError("PARTIAL", "O Premiere interrompeu a gravação, então voltei como estava. Tente de novo."); });
      }
      if (!r.wrong.length) return r;
      return restoreStep().then(function () {
        if (!r.retry) throw motorError("UNSUPPORTED", "O Premiere não aceitou a curva nesta propriedade. Use o modo com keyframes.");
        return send(r.wrong).then(function (r2) {
          if (!r2.partial && !r2.wrong.length) return r2;
          return restoreStep().then(function () { throw motorError("UNSUPPORTED", "O Premiere não aceitou a curva nesta propriedade. Use o modo com keyframes."); });
        });
      });
    }).then(function (r) {
      sessionId = null;
      var limited = false, worst = 0, bad = plans.filter(function (p, i) {
        var v = verifyProperty(p.plan, r.props[i]);
        limited = limited || v.limited; if (v.ok) worst = Math.max(worst, v.worst);
        return !v.ok;
      });
      if (bad.length) {
        return motor.request("undo", { undoId: r.undoId, label: "Desfazer " + label }, 30000).then(function () {
          throw motorError("MISMATCH", "O resultado não ficou igual ao desenho, então voltei como estava. Use o modo com keyframes.");
        }, function () {
          throw motorError("MISMATCH_LEFT", "O resultado não ficou igual ao desenho. Use Ctrl+Z para voltar.");
        });
      }
      return { applied: plans.map(function (p) { return p.index; }), skipped: skipped, undoId: r.undoId, limited: limited, worst: worst,
        writtenKeys: plans.reduce(function (n, p) { return n + p.plan.keys.length; }, 0) };
    });
  }).catch(function (e) { return cleanup().then(function () { throw e; }); });
}

module.exports = {
  MOTOR_ID: MOTOR_ID,
  MOTOR_PROTOCOL: PROTOCOL,
  findMotorDirs: findMotorDirs,
  createMotorClient: createMotorClient,
  applyNativeCurves: applyNativeCurves,
  planProperty: planProperty,
  verifyProperty: verifyProperty
};
