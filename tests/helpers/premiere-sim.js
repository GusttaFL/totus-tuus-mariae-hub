"use strict";

// Premiere simulado com as regras REAIS que já causaram bugs:
//  - busca de efeito de áudio e de transição só aceita 1 argumento; nome inexistente devolve objeto vazio
//  - o clipe copia a cor do item do projeto no momento em que entra na timeline
//  - overwriteClip insere a duração inteira do item (entrada/saída) e corta o que estiver embaixo
//  - o som de um vídeo entra na trilha de áudio de mesmo número
//  - a referência do clipe no DOM não mostra efeitos criados pelo QE: é preciso reler a trilha
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var curve = require("../../packages/core-bridge/motor-curve");
var ROOT = path.resolve(__dirname, "..", "..");
var TICKS = 254016000000;

function coll(arr, key) {
  Object.defineProperty(arr, key || "numItems", { configurable: true, get: function () { return arr.length; } });
  return arr;
}

function createPremiere(options) {
  var o = options || {};
  var fps = o.fps || 30;
  var frame = o.timebase || Math.round(TICKS / fps);
  var fx = {
    video: o.videoEffects || ["Gaussian Blur", "Transform", "Lumetri Color", "Crop"],
    audio: o.audioEffects || ["Lowpass", "Highpass", "DeNoise", "Parametric Equalizer"],
    videoTr: o.videoTransitions || ["Cross Dissolve", "Impact Text Animator"],
    audioTr: o.audioTransitions || ["Constant Power", "Exponential Fade"]
  };
  var namelessQe = Boolean(o.namelessQe);
  var nextId = 1;
  var stats = { reads: 0, writes: [], samples: 0 }; // leituras de posição de clipes e gravações de valores
  var prefs = o.prefs || {};

  function T(ticks) {
    var t = Math.round(Number(ticks));
    return { get ticks() { return String(t); }, get seconds() { return t / TICKS; } };
  }
  function toTicks(v) {
    if (v === null || v === undefined) throw new Error("Illegal Parameter type");
    if (typeof v === "object") return v.ticks !== undefined ? Number(v.ticks) : Math.round(Number(v.seconds) * TICKS);
    if (typeof v === "string") return Number(v);
    return Math.round(Number(v) * TICKS);
  }
  function snap(t) { return Math.round(t / frame) * frame; }

  function prop(name, value) {
    var keys = null, close = frame / 200; // medido no 26.5.4: keyframes a 1/100 de quadro continuam separados
    function find(t) {
      var k = keys.filter(function (x) { return Math.abs(x.t - toTicks(t)) < close; })[0];
      if (!k) throw new Error("Keyframe inexistente");
      return k;
    }
    // Trecho entre dois keyframes: 0 linear, 4 hold, 5 bezier com a alça guardada como velocidade (regra 48): trocar o valor não muda a alça
    function mix(a, b, f, t0, t1) {
      if (a.i === 4) return a.v;
      var sec = (t1 - t0) / TICKS, isPt = Array.isArray(a.v), A = isPt ? a.v : [a.v], B = isPt ? b.v : [b.v];
      // Alça completa { v, x } (a que o Motor TTM grava): o ponto anda em linha reta, com a curva só no tempo
      if (a.i === 5 && b.i === 5 && a.out && b.in && a.out.x && b.in.x) {
        var len = isPt ? Math.hypot(B[0] - A[0], B[1] - A[1]) : 1, go = isPt ? (len ? curve.evalSegment(0, len, sec, a.out, b.in, f) / len : 0) : curve.evalSegment(A[0], B[0], sec, a.out, b.in, f);
        return isPt ? [A[0] + (B[0] - A[0]) * go, A[1] + (B[1] - A[1]) * go] : go;
      }
      var i = keys.indexOf(a), P = keys[i - 1], N = keys[i + 2];
      var r = A.map(function (v, n) {
        var lin = v + (B[n] - v) * f, m0 = 0, m1 = 0;
        if (a.i !== 5 && b.i !== 5) {
          if (!o.curvedPath || !isPt || name !== "Position") return lin;
          m0 = P ? (B[n] - P.v[n]) / 2 : B[n] - v; m1 = N ? (N.v[n] - v) / 2 : B[n] - v; // caminho curvo automático
        } else {
          m0 = a.i === 5 ? [].concat(a.out || 0)[isPt && Array.isArray(a.out) ? n : 0] * sec : B[n] - v;
          m1 = b.i === 5 ? [].concat(b.in || 0)[isPt && Array.isArray(b.in) ? n : 0] * sec : B[n] - v;
        }
        var g = f * f, h = g * f;
        return (2 * h - 3 * g + 1) * v + (h - 2 * g + f) * m0 + (3 * g - 2 * h) * B[n] + (h - g) * m1;
      });
      return isPt ? r : r[0];
    }
    function at(t) {
      if (!keys || !keys.length) return value;
      if (t <= keys[0].t) return keys[0].v;
      for (var i = 0; i < keys.length - 1; i++) if (t < keys[i + 1].t) return mix(keys[i], keys[i + 1], (t - keys[i].t) / (keys[i + 1].t - keys[i].t), keys[i].t, keys[i + 1].t);
      return keys[keys.length - 1].v;
    }
    return {
      displayName: name,
      getValueAtTime: function (t) { stats.samples++; return at(toTicks(t)); },
      raw: { at: at, set: function (list) { keys = list && list.map(function (k) { return { t: k.t, v: k.v, i: k.i || 0, in: k.in, out: k.out }; }); }, keys: function () { return keys; } },
      getValue: function () { return value; },
      setValue: function (v, ui) { value = v; stats.writes.push(ui); },
      isTimeVarying: function () { return keys !== null; },
      setTimeVarying: function (f) { keys = f ? (keys || []) : null; },
      getKeys: function () { return (keys || []).map(function (k) { return T(k.t); }); },
      getValueAtKey: function (t) { return find(t).v; },
      addKey: function (t) {
        var when = toTicks(t);
        if (!keys) keys = [];
        if (!keys.some(function (k) { return Math.abs(k.t - when) < close; })) keys.push({ t: when, v: at(when), i: 0 });
        keys.sort(function (a, b) { return a.t - b.t; });
      },
      removeKey: function (t) { var k = find(t); keys.splice(keys.indexOf(k), 1); },
      setValueAtKey: function (t, v) { find(t).v = v; },
      setInterpolationTypeAtKey: function (t, i) {
        if (typeof t !== "object") return 1;
        find(t).i = i;
        return 0;
      },
      dump: function () { return { name: name, value: value, keys: keys }; }
    };
  }
  function comp(match, disp, props) { return { matchName: match, displayName: disp, properties: coll(props) }; }
  function baseComps(audio) {
    return audio
      ? [comp("Internal Volume Stereo", "Volume", [prop("Bypass", false), prop("Level", 0.17)]), comp("Internal Channel Volume Stereo", "Channel Volume", [prop("Left", 0.17)])]
      : [comp("AE.ADBE Opacity", "Opacity", [prop("Opacity", 100), prop("Blend Mode", 18)]),
        comp("AE.ADBE Motion", "Motion", [prop("Position", [0.5, 0.5]), prop("Scale", 100), prop("", 100), prop("Uniform Scale", true), prop("Rotation", 0), prop("Anchor Point", [0.5, 0.5])])];
  }

  // ---- projeto
  function Item(name, cfg) {
    var c = cfg || {};
    var inT = Math.round((c.inSec || 0) * TICKS);
    var outT = inT + Math.round((c.durSec || 5) * TICKS);
    var maxOut = c.maxDurSec ? inT + Math.round(c.maxDurSec * TICKS) : Infinity;
    var it = {
      type: 1, name: name, nodeId: "item-" + (nextId++), label: c.label === undefined ? 6 : c.label, adj: Boolean(c.adj), hasAudio: Boolean(c.hasAudio),
      isAudio: Boolean(c.isAudio), size: c.size || null,
      isSequence: function () { return Boolean(c.isSequence); },
      getMediaPath: function () { return c.path || ""; },
      getColorLabel: function () { return it.label; },
      setColorLabel: function (n) { it.label = n; return 0; },
      getInPoint: function () { return T(inT); },
      getOutPoint: function () { return T(outT); },
      getProjectMetadata: function () {
        var info = it.size ? "<premierePrivateProjectMetaData:Column.Intrinsic.VideoInfo>" + it.size[0] + " x " + it.size[1] + " (" + String(c.par || "1.0").replace(".", c.par ? "," : ".") + ")</premierePrivateProjectMetaData:Column.Intrinsic.VideoInfo>" : "";
        // c.mediaTc: o item tem a coluna de duração da mídia, em código de tempo
        var fps = c.fps || 30, n = Math.round((outT - inT) / TICKS * fps), p2 = function (v) { return (v < 10 ? "0" : "") + v; };
        if (c.mediaTc) return "<x><p:Column.Intrinsic.MediaTimebase>" + fps + " fps</p:Column.Intrinsic.MediaTimebase><p:Column.Intrinsic.MediaDuration>" + [Math.floor(n / fps / 3600), Math.floor(n / fps / 60) % 60, Math.floor(n / fps) % 60, n % fps].map(p2).join(":") + "</p:Column.Intrinsic.MediaDuration>" + info + "</x>";
        return it.size ? "<x>" + info + "</x>" : "";
      }
    };
    if (!c.fixedOut) {
      it.setOutPoint = function (t, media) {
        if (media !== 1 && media !== 2 && media !== 4) throw new Error("Illegal Parameter type");
        var v = toTicks(t);
        if (v > inT && v <= maxOut) outT = v;
        return 0;
      };
    }
    it.span = function () { return [inT, outT]; };
    return it;
  }
  function Bin(name) {
    var b = { type: 2, name: name, children: coll([]), isSequence: function () { return false; } };
    b.createBin = function (n) { var c = Bin(n); b.children.push(c); return c; };
    return b;
  }
  var root = Bin("Root");

  // ---- timeline: o dado real fica em "raw"; o DOM entrega fotos dele
  var raw = { video: [], audio: [] };
  var selection = [];
  function addTrack(kind) { var t = { kind: kind, clips: [], locked: false, transitions: [] }; raw[kind].push(t); return t; }
  function rawClip(kind, item, startT, durT, inT) {
    return { id: "clip-" + (nextId++), kind: kind, item: item, name: item ? item.name : "Clipe", start: startT, end: startT + durT, inT: inT || 0,
      label: item ? item.label : 0, comps: baseComps(kind === "audio"), adj: Boolean(item && item.adj), transitions: [] };
  }
  var sequences = [];
  function domClip(rc, track) {
    var seen = coll(rc.comps.slice());
    var d = {
      raw: rc, nodeId: rc.id, name: rc.name, mediaType: rc.kind === "audio" ? "Audio" : "Video", projectItem: rc.item, components: seen,
      get start() { stats.reads++; return T(rc.start); },
      // Conferido no 26.5.4: com velocidade alterada, entrada e saída vêm no tempo da timeline, e os keyframes (rc.inT) no da mídia
      get inPoint() { return T(o.mediaInOut ? rc.inT : rc.inT / (rc.speed || 1)); }, // o.mediaInOut: versão que devolvesse os dois no tempo da mídia
      get outPoint() { return T(o.mediaInOut ? rc.inT + (rc.end - rc.start) * (rc.speed || 1) : rc.inT / (rc.speed || 1) + rc.end - rc.start); },
      getSpeed: function () { return rc.speed || 1; },
      isSpeedReversed: function () { return rc.reversed ? 1 : 0; }, // ao contrário: rc.inT vem espelhado (duração da mídia - tempo da mídia)
      get disabled() { return Boolean(rc.disabled); },
      get end() { return T(rc.end); },
      set end(t) {
        var e = snap(toTicks(t));
        if (e <= rc.start) throw new Error("Fim inválido");
        track.clips.forEach(function (q) { if (q !== rc && q.start >= rc.end && q.start < e) e = q.start; });
        rc.end = e;
      },
      isAdjustmentLayer: function () { return rc.adj; },
      isSelected: function () { return selection.indexOf(rc) !== -1; },
      getLinkedItems: function () { return coll((rc.linked || []).map(function (l) { return domClip(l, raw[l.kind].filter(function (t) { return t.clips.indexOf(l) !== -1; })[0]); })); },
      // o.move: "relative" (padrão), "absolute" ou "nothing": a documentação deixa em aberto
      move: function (t) {
        var by = o.move === "nothing" ? 0 : toTicks(t) - (o.move === "absolute" ? rc.start : 0), end = rc.end + by;
        if (track.clips.some(function (q) { return q !== rc && q.start < end && q.end > rc.start + by; })) throw new Error("passou por cima de outro clipe");
        if (sim.onStep) sim.onStep(); else sim.history++;
        rc.start += by; rc.end = end;
        track.clips.sort(function (a, b) { return a.start - b.start; });
        return 0;
      },
      remove: function () { if (sim.onStep) sim.onStep(); track.clips.splice(track.clips.indexOf(rc), 1); }
    };
    return d;
  }
  function overwrite(track, item, startT) {
    if (track.locked) throw new Error("Trilha travada");
    var sp = item.span();
    var nc = rawClip(track.kind, item, snap(startT), snap(sp[1] - sp[0]) || frame, sp[0]);
    var keep = [];
    track.clips.forEach(function (c) {
      if (c.end <= nc.start || c.start >= nc.end) return keep.push(c);
      if (c.start < nc.start) { c.end = nc.start; keep.push(c); return undefined; }
      if (c.end > nc.end) { c.inT += nc.end - c.start; c.start = nc.end; keep.push(c); }
      return undefined;
    });
    keep.push(nc);
    keep.sort(function (a, b) { return a.start - b.start; });
    track.clips.length = 0;
    keep.forEach(function (c) { track.clips.push(c); });
  }
  function domTrack(track, idx) {
    return {
      get clips() { return coll(track.clips.map(function (c) { return domClip(c, track); })); },
      isLocked: function () { return track.locked; },
      isMuted: function () { return Boolean(track.muted); },
      overwriteClip: function (item, time) {
        overwrite(track, item, toTicks(time));
        if (track.kind === "video" && item.hasAudio) {
          while (raw.audio.length <= idx) addTrack("audio");
          if (!raw.audio[idx].locked) overwrite(raw.audio[idx], item, toTicks(time));
        }
        return true;
      }
    };
  }
  function domTracks(kind) {
    return coll(raw[kind].map(domTrack), "numTracks");
  }
  var markers = [];
  var seq = {
    sequenceID: "seq-1", name: "Seq", timebase: String(frame),
    frameSizeHorizontal: o.width || 1920, frameSizeVertical: o.height || 1080,
    getSettings: function () { return { videoPixelAspectRatio: o.par || "1:1" }; }, // o.par: pixel não quadrado
    get videoTracks() { return domTracks("video"); },
    get audioTracks() { return domTracks("audio"); },
    getSelection: function () {
      return selection.map(function (rc) { return domClip(rc, raw[rc.kind].filter(function (t) { return t.clips.indexOf(rc) !== -1; })[0]); });
    },
    getPlayerPosition: function () { return T(sim.cti * TICKS); },
    markers: { createMarker: function (s) { var m = { at: s }; markers.push(m); return m; } }
  };

  // Sequência secundária, para usar como nest: put() coloca clipes dentro dela e item vai para a timeline principal
  function addSequence(name, w, h, more) {
    var x = more || {}, tracks = [], item = Item(name, { isSequence: true, mediaTc: x.mediaTc, durSec: x.durSec });
    var s = {
      sequenceID: "seq-" + (sequences.length + 2), name: name, timebase: String(x.timebase || frame), zeroPoint: String(x.zeroPoint || 0), getSettings: function () { return { videoPixelAspectRatio: x.par || "1:1" }; }, projectItem: item, frameSizeHorizontal: w, frameSizeVertical: h,
      get videoTracks() { return coll(tracks.map(domTrack), "numTracks"); }
    };
    sequences.push(s);
    return { seq: s, item: item, tracks: tracks, put: function (n, it, startSec, durSec) {
      while (tracks.length <= n) tracks.push({ kind: "video", clips: [], locked: false, transitions: [] });
      var c = rawClip("video", it, snap(startSec * TICKS), snap(durSec * TICKS), 0);
      tracks[n].clips.push(c);
      tracks[n].clips.sort(function (a, b) { return a.start - b.start; });
      return c;
    } };
  }

  // ---- QE
  var FX_TOKEN = {};
  function arity(name, args, allowed) {
    if (allowed.indexOf(args.length) === -1) throw new Error("Illegal Parameter count: " + name);
  }
  function qeFind(list, n) {
    var hit = list.indexOf(n) !== -1 ? n : "";
    if (!hit) return {};
    return namelessQe ? { token: FX_TOKEN, real: hit } : { name: hit, token: FX_TOKEN, real: hit };
  }
  function qeClip(rc) {
    function add(eff, kind) {
      if (rc.kind !== kind || !eff || eff.token !== FX_TOKEN) throw new Error("Efeito inválido");
      // Medido no Premiere 26.5.4: em vídeo o efeito novo entra antes dos que já existem; em áudio, no fim
      var lead = 0;
      while (lead < rc.comps.length && /Motion|Opacity|Internal/.test(rc.comps[lead].matchName)) lead++;
      rc.comps.splice(kind === "video" ? lead : rc.comps.length, 0, comp("AE." + eff.real, eff.real, o.effectProps && o.effectProps[eff.real]
        ? Array.from({ length: o.effectProps[eff.real] }, function (_, i) { return prop("P" + i, 0); })
        : [prop("Amount", 0), prop("Mix", 100)]));
      return true;
    }
    return {
      type: "Clip", name: rc.name, get start() { stats.reads++; return T(rc.start); }, end: T(rc.end),
      get scaleToFrameSize() { return Boolean(rc.fitted); }, // "Scale to Frame Size": só o QE informa, e só na sequência aberta
      addVideoEffect: function (e) { return add(e, "video"); },
      addAudioEffect: function (e) { return add(e, "audio"); },
      addTransition: function (tr, atStart, tc) {
        if (!tr || tr.token !== FX_TOKEN) throw new Error("Transição inválida");
        rc.transitions.push([tr.real, atStart, tc]);
      },
      get numComponents() { return rc.comps.length; },
      getComponentAt: function (i) { return { remove: function () { rc.comps.splice(i, 1); } }; }
    };
  }
  function qeTrack(t) {
    // O QE também lista os buracos da trilha
    var items = [];
    var at = 0;
    t.clips.forEach(function (c) {
      if (c.start > at) items.push({ type: "Empty", start: T(at), end: T(c.start) });
      items.push(qeClip(c));
      at = c.end;
    });
    return { numItems: items.length, getItemAt: function (i) { return items[i]; } };
  }
  var qeSeq = {
    get numVideoTracks() { return raw.video.length; },
    get numAudioTracks() { return raw.audio.length; },
    getVideoTrackAt: function (i) { return qeTrack(raw.video[i]); },
    getAudioTrackAt: function (i) { return qeTrack(raw.audio[i]); },
    addTracks: function (nv, _vi, na) {
      var i;
      if (sim.onStep) sim.onStep(); // quem simula o histórico guarda aqui o estado de antes
      for (i = 0; i < (Number(nv) || 0); i++) addTrack("video");
      for (i = 0; i < (Number(na) || 0); i++) addTrack("audio");
    }
  };

  function FakeTime() {
    var t = 0;
    Object.defineProperty(this, "ticks", { get: function () { return String(t); }, set: function (v) { t = Math.round(Number(v)); } });
    Object.defineProperty(this, "seconds", { get: function () { return t / TICKS; }, set: function (v) { t = Math.round(Number(v) * TICKS); } });
  }

  var sim = {
    cti: 0, active: null, opened: [], stats: stats, raw: raw, root: root, seq: seq, markers: markers, frame: frame, prefs: prefs, prop: prop, comp: comp, history: 1, Item: Item, Bin: Bin, addTrack: addTrack, addSequence: addSequence,
    onImport: null,
    put: function (kind, trackIdx, item, startSec, durSec) {
      while (raw[kind].length <= trackIdx) addTrack(kind);
      var c = rawClip(kind, item, snap(startSec * TICKS), Math.max(frame, snap(durSec * TICKS)), 0);
      raw[kind][trackIdx].clips.push(c);
      raw[kind][trackIdx].clips.sort(function (a, b) { return a.start - b.start; });
      return c;
    },
    select: function () { selection = Array.prototype.slice.call(arguments); },
    state: function () {
      function one(c) {
        return [c.id, c.start, c.end, c.inT, c.label, c.transitions, c.comps.map(function (k) { return [k.matchName, k.properties.map(function (p) { return p.dump(); })]; })];
      }
      return JSON.stringify([raw.video, raw.audio].map(function (ts) { return ts.map(function (t) { return t.clips.map(one); }).filter(function (t) { return t.length; }); }));
    },
    load: function (plugin) {
      var code = fs.readFileSync(process.env.TTM_SIM_HOST || path.join(ROOT, "plugins", plugin, "host", "PPRO.jsx"), "utf8").replace(/^\s*#include\s+.*$/gm, "");
      var ctx = vm.createContext({
        app: {
          enableQE: function () {},
          properties: { getProperty: function (k) { return prefs[k]; } },
          project: {
            get sequences() { return coll(sequences.concat(sim.moreSequences ? sim.moreSequences() : []), "numSequences"); },
            get activeSequence() { return sim.active || seq; }, // openSequence troca a aberta
            openSequence: function (id) { var s = [seq].concat(sequences).filter(function (x) { return x.sequenceID === id; })[0]; if (!s) return false; sim.active = s; sim.opened.push(id); return true; }, rootItem: root, name: "P", get path() { return sim.onProject || "C:\\P.prproj"; },
            importFiles: function (files, _s, bin) { return sim.onImport ? sim.onImport(files, bin || root) : false; }
          }
        },
        qe: { startPlayback: function () { sim.playing = true; }, stopPlayback: function () { sim.playing = false; }, project: {
          undoStackIndex: function () { return sim.history; },
          undo: function () { if (sim.onUndo) sim.onUndo(); },
          redo: function () { if (sim.onRedo) sim.onRedo(); },
          getActiveSequence: function () { return (sim.active && sim.active.qe) || qeSeq; },
          getVideoEffectList: function () { return fx.video.slice(); },
          getAudioEffectList: function () { return fx.audio.slice(); },
          getVideoTransitionList: function () { return fx.videoTr.slice(); },
          getAudioTransitionList: function () { return fx.audioTr.slice(); },
          getVideoEffectByName: function (n) { arity("getVideoEffectByName", arguments, [1, 2]); return qeFind(fx.video, String(n).replace(/^AE\./, "")); },
          getAudioEffectByName: function (n) { arity("getAudioEffectByName", arguments, [1]); return qeFind(fx.audio, n); },
          getVideoTransitionByName: function (n) { arity("getVideoTransitionByName", arguments, [1]); return qeFind(fx.videoTr, n); },
          getAudioTransitionByName: function (n) { arity("getAudioTransitionByName", arguments, [1]); return qeFind(fx.audioTr, n); }
        } },
        $: {}, Time: FakeTime, ProjectItemType: { CLIP: 1, BIN: 2 },
        File: function (p) { this.fsName = p; this.exists = true; this.parent = { exists: true, fsName: "C:\\" }; },
        JSON: JSON, Math: Math, Number: Number, String: String, Array: Array, Object: Object, Boolean: Boolean, isNaN: isNaN, isFinite: isFinite,
        RegExp: RegExp, parseInt: parseInt, parseFloat: parseFloat, Date: Date, Error: Error
      });
      vm.runInContext(code, ctx);
      var api = ctx.$["_TTM_" + plugin.toUpperCase()];
      return function (fn, payload) { return JSON.parse(payload === undefined ? api[fn]() : api[fn](JSON.stringify(payload))); };
    }
  };
  return sim;
}

module.exports = { createPremiere: createPremiere, TICKS: TICKS };
