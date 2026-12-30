// Cenários de TESTE. Toda função confere antes se o projeto aberto é o do laboratório.
var TTMPROVA = {
  dentro: function (pasta) {
    var p = app.project ? String(app.project.path).replace(/\\/g, "/").replace(/^\/\/\?\//, "").toLowerCase() : "";
    if (!pasta || p.indexOf(pasta) !== 0) { throw new Error("projeto fora do laboratorio"); }
    app.enableQE();
  },
  chama: function (pasta, nome, json) {
    try {
      TTMPROVA.dentro(pasta);
      if (nome.indexOf("aquinas.") === 0) { return $._TTM_AQUINAS[nome.substring(8)](json); }
      if (nome.indexOf("augustinus.") === 0) { return $._TTM_AUGUSTINUS[nome.substring(11)](json); }
      return JSON.stringify({ ok: true, data: TTMPROVA.f[nome](JSON.parse(json || "{}")) });
    } catch (e) { return JSON.stringify({ ok: false, error: String(e.message) + " (linha " + e.line + ")" }); }
  },
  tempo: function (ticks) { var t = new Time(); t.ticks = String(ticks); return t; },
  clipe: function (n, trilha) { var s = app.project.activeSequence; return (trilha === "audio" ? s.audioTracks[0] : s.videoTracks[trilha || 0]).clips[n]; },
  prop: function (a) { return TTMPROVA.clipe(a.clipe, a.trilha).components[a.comp].properties[a.prop]; },
  f: {
    monta: function (a) {
      var i, item = null, r = app.project.rootItem;
      app.project.importFiles([a.video], true, r, false);
      for (i = 0; i < r.children.numItems; i++) { if (String(r.children[i].name) === a.nomeVideo) { item = r.children[i]; } }
      if (!item) { throw new Error("video nao importou"); }
      var s = app.project.createNewSequenceFromClips(a.nome, [item], r);
      app.project.openSequence(s.sequenceID);
      var tr = app.project.activeSequence.videoTracks[0], fim = tr.clips[0].end;
      for (i = 1; i < a.clipes; i++) { tr.overwriteClip(item, TTMPROVA.tempo(Number(fim.ticks) * i)); }
      return { ativa: String(app.project.activeSequence.name), clipes: tr.clips.numItems };
    },
    velocidade: function (a) {
      var q = qe.project.getActiveSequence().getVideoTrackAt(0), n = 0, i;
      for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") { if (n === a.clipe) { return { r: String(q.getItemAt(i).setSpeed(a.v, "", false, false, false)), agora: TTMPROVA.clipe(a.clipe).getSpeed() }; } n++; } }
      throw new Error("clipe nao achado no QE");
    },
    efeito: function (a) {
      var q = qe.project.getActiveSequence().getVideoTrackAt(0), n = 0, i;
      for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") { if (n === a.clipe) { q.getItemAt(i).addVideoEffect(qe.project.getVideoEffectByName(a.nome)); break; } n++; } }
      return TTMPROVA.f.efeitos(a);
    },
    efeitoAudio: function (a) {
      var q = qe.project.getActiveSequence().getAudioTrackAt(0), n = 0, i;
      for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") { if (n === a.clipe) { q.getItemAt(i).addAudioEffect(qe.project.getAudioEffectByName(a.nome)); break; } n++; } }
      return TTMPROVA.f.efeitos({ clipe: a.clipe, trilha: "audio" });
    },
    efeitos: function (a) {
      var o = [], cs = TTMPROVA.clipe(a.clipe, a.trilha).components, i, j, ps;
      for (i = 0; i < cs.numItems; i++) { ps = []; for (j = 0; j < cs[i].properties.numItems; j++) { ps.push(String(cs[i].properties[j].displayName)); } o.push({ match: String(cs[i].matchName), props: ps }); }
      return o;
    },
    anima: function (a) {
      var p = TTMPROVA.prop(a), base = Number(TTMPROVA.clipe(a.clipe).inPoint.ticks), i, t;
      p.setTimeVarying(true);
      for (i = 0; i < a.ks.length; i++) { t = TTMPROVA.tempo(base + a.ks[i][0]); p.addKey(t); p.setValueAtKey(t, a.ks[i][1], true); if (a.tipo !== undefined) { p.setInterpolationTypeAtKey(t, a.tipo, true); } }
      return { nome: String(p.displayName), n: p.getKeys().length };
    },
    le: function (a) {
      var p = TTMPROVA.prop(a), ks = p.getKeys() || [], o = { ks: [], v: [] }, i;
      for (i = 0; i < ks.length; i++) { o.ks.push([String(ks[i].ticks), p.getValueAtKey(ks[i])]); }
      for (i = 0; a.t && i < a.t.length; i++) { o.v.push(p.getValueAtTime(TTMPROVA.tempo(a.t[i]))); }
      return o;
    },
    seleciona: function (a) {
      var tr = a.trilha === "audio" ? app.project.activeSequence.audioTracks[0] : app.project.activeSequence.videoTracks[0], i, j;
      for (i = 0; i < tr.clips.numItems; i++) { for (j = 0; j < a.clipes.length; j++) { if (a.clipes[j] === i) { break; } } tr.clips[i].setSelected(j < a.clipes.length, true); }
      return app.project.activeSequence.getSelection().length;
    },
    desfaz: function (a) { for (var i = 0; i < a.n && i < 10; i++) { qe.project.undo(); } return qe.project.undoStackIndex(); },
    estado: function () {
      var o = { raiz: [], seqs: [], ativa: String(app.project.activeSequence.name), sel: app.project.activeSequence.getSelection().length, hist: qe.project.undoStackIndex() }, i, r = app.project.rootItem.children;
      for (i = 0; i < r.numItems; i++) { o.raiz.push(String(r[i].name)); }
      for (i = 0; i < app.project.sequences.numSequences; i++) { o.seqs.push(String(app.project.sequences[i].name)); }
      return o;
    },
    importa: function (a) {
      app.project.importFiles([a.arquivo], true, app.project.rootItem, false);
      for (var i = 0; i < app.project.sequences.numSequences; i++) { if (String(app.project.sequences[i].name) === a.nome) { app.project.openSequence(app.project.sequences[i].sequenceID); } }
      return String(app.project.activeSequence.name);
    },
    valores: function (a) {
      var o = [], c = TTMPROVA.clipe(a.clipe, a.trilha).components[a.comp], i;
      for (i = 0; i < c.properties.numItems; i++) { o.push([String(c.properties[i].displayName), c.properties[i].isTimeVarying(), c.properties[i].getValue()]); }
      return o;
    },
    // ---- camadas empilhadas (prova-camadas.js)
    abre: function (a) {
      var r = app.project.rootItem, i, base = null;
      if (a.arquivos.length) { app.project.importFiles(a.arquivos, true, r, false); }
      for (i = 0; i < r.children.numItems; i++) { if (String(r.children[i].name) === a.base) { base = r.children[i]; } }
      var s = app.project.createNewSequenceFromClips(a.nome, [base], r), q;
      app.project.openSequence(s.sequenceID);
      q = qe.project.getActiveSequence();
      s = app.project.activeSequence;
      if (s.videoTracks.numTracks < a.v || s.audioTracks.numTracks < a.a) { q.addTracks(Math.max(0, a.v - s.videoTracks.numTracks), s.videoTracks.numTracks, Math.max(0, a.a - s.audioTracks.numTracks), 1, s.audioTracks.numTracks); }
      return { v: app.project.activeSequence.videoTracks.numTracks, a: app.project.activeSequence.audioTracks.numTracks };
    },
    poe: function (a) {
      var r = app.project.rootItem, i, item = null, s = app.project.activeSequence, tr = (a.audio ? s.audioTracks : s.videoTracks)[a.trilha], c, t = new Time();
      for (i = 0; i < r.children.numItems; i++) { if (String(r.children[i].name) === a.item) { item = r.children[i]; } }
      t.seconds = a.de; tr.overwriteClip(item, t);
      // O mais próximo: clipes de 1 quadro ficam a menos de 0,05 s um do outro
      for (i = 0, c = null; i < tr.clips.numItems; i++) { if (Math.abs(tr.clips[i].start.seconds - a.de) < 0.05 && (!c || Math.abs(tr.clips[i].start.seconds - a.de) < Math.abs(c.start.seconds - a.de))) { c = tr.clips[i]; } }
      if (c) { t = new Time(); t.seconds = a.ate; c.end = t; return [String(c.name), c.start.seconds, c.end.seconds]; }
      throw new Error("nao entrou: " + a.item);
    },
    poeEfeito: function (a) {
      var s = qe.project.getActiveSequence(), q = a.audio ? s.getAudioTrackAt(a.trilha) : s.getVideoTrackAt(a.trilha), i;
      for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") {
        if (a.audio) { q.getItemAt(i).addAudioEffect(qe.project.getAudioEffectByName(a.nome)); } else { q.getItemAt(i).addVideoEffect(qe.project.getVideoEffectByName(a.nome)); }
        return true;
      } }
      throw new Error("trilha vazia");
    },
    animaEm: function (a) {
      var s = app.project.activeSequence, c = (a.audio ? s.audioTracks : s.videoTracks)[a.trilha].clips[0], i, j, p, t;
      for (i = 0; i < c.components.numItems; i++) { for (j = 0; j < c.components[i].properties.numItems; j++) {
        p = c.components[i].properties[j];
        if ((String(c.components[i].matchName) !== a.match && String(c.components[i].displayName) !== a.match) || String(p.displayName) !== a.prop) { continue; }
        p.setTimeVarying(true);
        for (i = 0; i < a.ks.length; i++) { t = TTMPROVA.tempo(Number(c.inPoint.ticks) + a.ks[i][0] * 8475667200); p.addKey(t); p.setValueAtKey(t, a.ks[i][1], true); p.setInterpolationTypeAtKey(t, a.ks[i][2] === undefined ? 5 : a.ks[i][2], true); }
        return p.getKeys().length;
      } }
      throw new Error("propriedade nao achada");
    },
    ajusta: function (a) {
      var s = app.project.activeSequence, c = s.videoTracks[a.trilha].clips[0], q = qe.project.getActiveSequence().getVideoTrackAt(a.trilha), i;
      if (a.desliga) { c.disabled = true; }
      if (a.vel) { for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") {
        try { q.getItemAt(i).setSpeed(a.vel, "", false, false, false); } catch (e) {}
        if (c.getSpeed() === 1) { try { q.getItemAt(i).setSpeed(a.vel * 100, "", false, false, false); } catch (e2) {} }
        if (c.getSpeed() === 1) { try { q.getItemAt(i).setSpeed(a.vel, String(q.getItemAt(i).duration.timecode || ""), false, false, false); } catch (e3) {} }
        break;
      } } }
      return [c.disabled, c.getSpeed(), c.start.seconds, c.end.seconds];
    },
    abreSeq: function (a) { for (var i = 0; i < app.project.sequences.numSequences; i++) { if (String(app.project.sequences[i].name) === a.nome) { app.project.openSequence(app.project.sequences[i].sequenceID); } } return String(app.project.activeSequence.name); },
    trava: function (a) { app.project.activeSequence.videoTracks[a.trilha].setLocked(a.v ? 1 : 0); return app.project.activeSequence.videoTracks[a.trilha].isLocked(); },
    transicao: function (a) {
      var s = qe.project.getActiveSequence(), q = a.audio ? s.getAudioTrackAt(a.trilha) : s.getVideoTrackAt(a.trilha), i;
      for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") { return String(q.getItemAt(i).addTransition(a.audio ? qe.project.getAudioTransitionByName(a.nome) : qe.project.getVideoTransitionByName(a.nome), a.inicio, "00:00:00:12")); } }
    },
    transicoes: function () {
      var s = app.project.activeSequence, o = [], k, t, i, tr;
      for (k = 0; k < 2; k++) { tr = k ? s.audioTracks : s.videoTracks; for (t = 0; t < tr.numTracks; t++) { for (i = 0; i < tr[t].transitions.numItems; i++) { o.push((k ? "A" : "V") + (t + 1) + " " + tr[t].transitions[i].name + " " + tr[t].transitions[i].start.seconds.toFixed(2) + "-" + tr[t].transitions[i].end.seconds.toFixed(2)); } } }
      return o;
    },
    dentroDe: function (a) {
      app.project.importFiles([a.arquivo], true, app.project.rootItem, false);
      for (var i = 0; i < app.project.sequences.numSequences; i++) { var s = app.project.sequences[i]; if (String(s.name) === a.nome) { var o = [], k, t, c, tr; for (k = 0; k < 2; k++) { tr = k ? s.audioTracks : s.videoTracks; for (t = 0; t < tr.numTracks; t++) { for (c = 0; c < tr[t].clips.numItems; c++) { o.push((k ? "A" : "V") + (t + 1) + " " + tr[t].clips[c].start.seconds.toFixed(2) + "-" + tr[t].clips[c].end.seconds.toFixed(2) + " efeitos:" + tr[t].clips[c].components.numItems); } } } return o; } }
      return null;
    },
    escolhe: function (a) {
      var s = app.project.activeSequence, k, t, i, tr;
      for (k = 0; k < 2; k++) { tr = k ? s.audioTracks : s.videoTracks; for (t = 0; t < tr.numTracks; t++) { for (i = 0; i < tr[t].clips.numItems; i++) { tr[t].clips[i].setSelected(("," + (k ? a.audio : a.video).join(",") + ",").indexOf("," + t + ",") >= 0, true); } } }
      return s.getSelection().length;
    },
    agulha: function (a) { var t = new Time(); t.seconds = a.s; app.project.activeSequence.setPlayerPosition(t.ticks); return app.project.activeSequence.getPlayerPosition().seconds; },
    foto: function () {
      var s = app.project.activeSequence, o = [], k, t, i, m, n, tr, c, p, ps, cs, ks, q;
      for (k = 0; k < 2; k++) { tr = k ? s.audioTracks : s.videoTracks; for (t = 0; t < tr.numTracks; t++) { for (i = 0; i < tr[t].clips.numItems; i++) {
        c = tr[t].clips[i]; cs = [];
        for (m = 0; m < c.components.numItems; m++) { ps = []; for (n = 0; n < c.components[m].properties.numItems; n++) {
          p = c.components[m].properties[n]; ks = null;
          try { if (p.isTimeVarying()) { ks = []; q = p.getKeys(); for (var z = 0; z < q.length; z++) { ks.push([String(Number(q[z].ticks) - Number(c.inPoint.ticks)), p.getValueAtKey(q[z])]); } ks.push(p.getValueAtTime(TTMPROVA.tempo((Number(q[0].ticks) * 3 + Number(q[1].ticks)) / 4))); } } catch (e) { ks = "erro"; }
          q = null; try { if (!ks) { q = p.getValue(); } } catch (e2) { q = "erro"; }
          // Texto binário de efeito não sobrevive ao JSON: vira tamanho e soma
          if (typeof q === "string") { var soma = 0; for (var w = 0; w < q.length; w++) { soma = (soma * 31 + q.charCodeAt(w)) % 1000000007; } q = "txt" + q.length + ":" + soma; }
          ps.push([q, ks]);
        } cs.push([String(c.components[m].matchName), ps]); }
        o.push({ audio: k === 1, trilha: t, nome: String(c.name), de: String(c.start.ticks), ate: String(c.end.ticks), dentro: String(c.inPoint.ticks), desligado: Boolean(c.disabled), vel: k ? 1 : c.getSpeed(), comps: cs });
      } } }
      return { clipes: o, v: s.videoTracks.numTracks, a: s.audioTracks.numTracks, hist: qe.project.undoStackIndex() };
    },
    salva: function () { app.project.save(); return true; }
  }
};
