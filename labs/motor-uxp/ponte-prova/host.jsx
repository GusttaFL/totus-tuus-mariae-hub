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
    salva: function () { app.project.save(); return true; }
  }
};
