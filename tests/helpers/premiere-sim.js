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
  var stats = { reads: 0, writes: [] }; // leituras de posição de clipes e gravações de valores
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
    var keys = null;
    function find(t) {
      var k = keys.filter(function (x) { return Math.abs(x.t - toTicks(t)) < frame / 4; })[0];
      if (!k) throw new Error("Keyframe inexistente");
      return k;
    }
    return {
      displayName: name,
      getValue: function () { return value; },
      setValue: function (v, ui) { value = v; stats.writes.push(ui); },
      isTimeVarying: function () { return keys !== null; },
      setTimeVarying: function (f) { keys = f ? (keys || []) : null; },
      getKeys: function () { return (keys || []).map(function (k) { return T(k.t); }); },
      getValueAtKey: function (t) { return find(t).v; },
      addKey: function (t) {
        var at = toTicks(t);
        if (!keys.some(function (k) { return Math.abs(k.t - at) < frame / 4; })) keys.push({ t: at, v: value, i: 0 });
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
        return it.size ? "<x><premierePrivateProjectMetaData:Column.Intrinsic.VideoInfo>" + it.size[0] + " x " + it.size[1] + " (1.0)</premierePrivateProjectMetaData:Column.Intrinsic.VideoInfo></x>" : "";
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
  function domClip(rc, track) {
    var seen = coll(rc.comps.slice());
    var d = {
      raw: rc, nodeId: rc.id, name: rc.name, mediaType: rc.kind === "audio" ? "Audio" : "Video", projectItem: rc.item, components: seen,
      get start() { stats.reads++; return T(rc.start); },
      get inPoint() { return T(rc.inT); },
      get outPoint() { return T(rc.inT + rc.end - rc.start); },
      get end() { return T(rc.end); },
      set end(t) {
        var e = snap(toTicks(t));
        if (e <= rc.start) throw new Error("Fim inválido");
        track.clips.forEach(function (q) { if (q !== rc && q.start >= rc.end && q.start < e) e = q.start; });
        rc.end = e;
      },
      isAdjustmentLayer: function () { return rc.adj; },
      isSelected: function () { return selection.indexOf(rc) !== -1; },
      remove: function () { track.clips.splice(track.clips.indexOf(rc), 1); }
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
    get videoTracks() { return domTracks("video"); },
    get audioTracks() { return domTracks("audio"); },
    getSelection: function () {
      return selection.map(function (rc) { return domClip(rc, raw[rc.kind].filter(function (t) { return t.clips.indexOf(rc) !== -1; })[0]); });
    },
    getPlayerPosition: function () { return T(sim.cti * TICKS); },
    markers: { createMarker: function (s) { var m = { at: s }; markers.push(m); return m; } }
  };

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
    cti: 0, stats: stats, raw: raw, root: root, seq: seq, markers: markers, frame: frame, prefs: prefs, Item: Item, Bin: Bin, addTrack: addTrack,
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
            activeSequence: seq, rootItem: root, name: "P", path: "C:\\P.prproj",
            importFiles: function (files, _s, bin) { return sim.onImport ? sim.onImport(files, bin || root) : false; }
          }
        },
        qe: { project: {
          getActiveSequence: function () { return qeSeq; },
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
