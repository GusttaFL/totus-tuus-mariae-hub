// Cenários de TESTE do Acutis. Toda função confere antes se o projeto aberto é o do laboratório.
var TTMPROVA = {
  chama: function (pasta, nome, json) {
    try {
      var p = app.project ? String(app.project.path).replace(/\\/g, "/").replace(/^\/\/\?\//, "").toLowerCase() : "";
      if (!pasta || p.indexOf(pasta) !== 0) { throw new Error("projeto fora do laboratorio"); }
      app.enableQE();
      return JSON.stringify({ ok: true, data: TTMPROVA.f[nome](JSON.parse(json || "{}")) });
    } catch (e) { return JSON.stringify({ ok: false, error: String(e.message) + " (linha " + e.line + ")" }); }
  },
  tempo: function (ticks) { var t = new Time(); t.ticks = String(Math.round(ticks)); return t; },
  item: function (nome) { var r = app.project.rootItem.children, i; for (i = 0; i < r.numItems; i++) { if (String(r[i].name) === nome) { return r[i]; } } throw new Error("sem item " + nome); },
  seq: function (nome) { var s = app.project.sequences, i; for (i = 0; i < s.numSequences; i++) { if (String(s[i].name) === nome) { return s[i]; } } throw new Error("sem sequencia " + nome); },
  clipe: function (a) { return TTMPROVA.seq(a.seq).videoTracks[a.trilha || 0].clips[a.n || 0]; },
  qe: function (a) {
    app.project.openSequence(TTMPROVA.seq(a.seq).sequenceID);
    var q = qe.project.getActiveSequence().getVideoTrackAt(a.trilha || 0), n = 0, i;
    for (i = 0; i < q.numItems; i++) { if (String(q.getItemAt(i).type) !== "Empty") { if (n === (a.n || 0)) { return q.getItemAt(i); } n++; } }
    throw new Error("clipe nao achado no QE");
  },
  chaves: function (o) { var r = [], k; for (k in o) { r.push(k); } return r; },
  f: {
    estado: function () { return { seq: app.project.activeSequence ? String(app.project.activeSequence.name) : "", versao: String(app.version) }; },
    importa: function (a) {
      app.project.importFiles(a.arquivos, true, app.project.rootItem, false);
      var o = {}, i, x;
      for (i = 0; i < a.nomes.length; i++) { x = /VideoInfo>([^<]*)</.exec(String(TTMPROVA.item(a.nomes[i]).getProjectMetadata())); o[a.nomes[i]] = x ? x[1] : null; }
      return o;
    },
    sequencia: function (a) {
      var s = app.project.createNewSequenceFromClips(a.nome, [TTMPROVA.item(a.item)], app.project.rootItem), g, i, j;
      s = TTMPROVA.seq(a.nome);
      if (a.w) {
        g = s.getSettings(); g.videoFrameWidth = a.w; g.videoFrameHeight = a.h;
        if (a.par) { g.videoPixelAspectRatio = a.par; }
        if (a.fps) { var t = new Time(); t.seconds = 1 / a.fps; g.videoFrameRate = t; }
        s.setSettings(g);
      }
      for (i = 0; i < s.videoTracks.numTracks; i++) { for (j = s.videoTracks[i].clips.numItems - 1; j >= 0; j--) { s.videoTracks[i].clips[j].remove(false, false); } }
      for (i = 0; i < s.audioTracks.numTracks; i++) { for (j = s.audioTracks[i].clips.numItems - 1; j >= 0; j--) { s.audioTracks[i].clips[j].remove(false, false); } }
      if (a.zero) { s.setZeroPoint(a.zero); }
      g = s.getSettings();
      return { w: s.frameSizeHorizontal, h: s.frameSizeVertical, par: g.videoPixelAspectRatio, tipo: typeof g.videoPixelAspectRatio, tb: String(s.timebase), zero: String(s.zeroPoint), trilhas: s.videoTracks.numTracks };
    },
    poe: function (a) {
      var s = TTMPROVA.seq(a.seq), it = a.nest ? TTMPROVA.seq(a.nest).projectItem : TTMPROVA.item(a.item), tr = s.videoTracks[a.trilha || 0], c;
      if (a.dentro !== undefined) { it.setInPoint(a.dentro, 4); it.setOutPoint(a.dentro + a.dur, 4); }
      tr.overwriteClip(it, TTMPROVA.tempo((a.t || 0) * 254016000000));
      if (a.dentro !== undefined) { it.clearInPoint(); it.clearOutPoint(); }
      for (var k = 0; k < tr.clips.numItems; k++) { if (Math.abs(Number(tr.clips[k].start.ticks) - (a.t || 0) * 254016000000) < 1000000) { break; } }
      if (k === tr.clips.numItems) { throw new Error("clipe nao entrou"); }
      c = tr.clips[k];
      if (a.dentro === undefined && a.dur) { c.end = TTMPROVA.tempo(Number(c.start.ticks) + a.dur * 254016000000); }
      a = TTMPROVA.f.info({ seq: a.seq, trilha: a.trilha, n: k }); a.n = k; return a;
    },
    info: function (a) {
      var c = TTMPROVA.clipe(a), o = { nome: String(c.name), ini: String(c.start.ticks), fim: String(c.end.ticks), dentro: String(c.inPoint.ticks), fora: String(c.outPoint.ticks), vel: c.getSpeed(), inv: c.isSpeedReversed(), comps: [] }, i, j, p;
      for (i = 0; i < c.components.numItems; i++) { p = []; for (j = 0; j < c.components[i].properties.numItems; j++) { try { p.push([String(c.components[i].properties[j].displayName), c.components[i].properties[j].getValue()]); } catch (e) { p.push(["?", null]); } } o.comps.push({ match: String(c.components[i].matchName), props: p }); }
      return o;
    },
    muda: function (a) { var c = TTMPROVA.clipe(a), i; for (i = 0; i < a.v.length; i++) { c.components[a.comp].properties[a.v[i][0]].setValue(a.v[i][1], true); } return true; },
    anima: function (a) {
      var p = TTMPROVA.clipe(a).components[a.comp].properties[a.prop], i, t;
      p.setTimeVarying(true);
      for (i = 0; i < a.ks.length; i++) { t = TTMPROVA.tempo(a.ks[i][0]); p.addKey(t); p.setValueAtKey(t, a.ks[i][1], true); }
      var ks = p.getKeys(), tem;
      for (i = ks.length - 1; i >= 0; i--) { tem = false; for (var n = 0; n < a.ks.length; n++) { if (Math.abs(Number(ks[i].ticks) - a.ks[n][0]) < 1000000) { tem = true; } } if (!tem) { p.removeKey(ks[i]); } }
      for (i = 0; i < a.ks.length; i++) { p.setInterpolationTypeAtKey(TTMPROVA.tempo(a.ks[i][0]), a.ks[i][2] || 0, true); }
      return p.getKeys().length;
    },
    proximos: function (a) {
      var p = TTMPROVA.clipe(a).components[1].properties[4], o = [], i, n, k, t;
      for (i = 0; i < a.passos.length; i++) {
        p.setTimeVarying(true); k = p.getKeys() || []; for (n = k.length - 1; n >= 0; n--) { p.removeKey(k[n]); }
        for (n = 0; n < 5; n++) { t = TTMPROVA.tempo(a.base + n * a.passos[i]); p.addKey(t); p.setValueAtKey(t, n * n * 10, true); }
        k = p.getKeys() || []; t = []; for (n = 0; n < k.length; n++) { t.push([Number(k[n].ticks) - a.base, p.getValueAtKey(k[n])]); }
        o.push({ passo: a.passos[i], n: k.length, ks: t });
      }
      p.setTimeVarying(false); p.setValue(0, true);
      return o;
    },
    amostra: function (a) {
      var c = TTMPROVA.clipe(a), o = [], i, j, n, ps, q, p;
      for (i = 0; i < c.components.numItems; i++) {
        ps = []; var m = String(c.components[i].matchName), usa = /Motion$|Geometry/.test(m);
        for (j = 0; usa && j < c.components[i].properties.numItems; j++) { p = c.components[i].properties[j]; if (!p.isTimeVarying()) { ps.push([p.getValue()]); continue; } q = []; for (n = 0; n < a.t.length; n++) { q.push(p.getValueAtTime(TTMPROVA.tempo(a.t[n]))); } ps.push(q); }
        o.push({ match: m, props: ps });
      }
      return o;
    },
    chavesDe: function (a) { var p = TTMPROVA.clipe(a).components[a.comp].properties[a.prop], k = p.isTimeVarying() ? p.getKeys() : [], o = [], i; for (i = 0; i < k.length; i++) { o.push([String(k[i].ticks), p.getValueAtKey(k[i])]); } return o; },
    efeito: function (a) { TTMPROVA.qe(a).addVideoEffect(qe.project.getVideoEffectByName(a.nome)); return TTMPROVA.f.info(a); },
    velocidade: function (a) { var r = TTMPROVA.qe(a).setSpeed(a.v, "", a.inv === true, false, false), i = TTMPROVA.f.info(a); return { r: String(r), vel: i.vel, inv: i.inv, ini: i.ini, fim: i.fim, dentro: i.dentro, fora: i.fora }; },
    seleciona: function (a) {
      var s = TTMPROVA.seq(a.seq), i, j, k, on; app.project.openSequence(s.sequenceID);
      for (i = 0; i < s.videoTracks.numTracks; i++) { for (j = 0; j < s.videoTracks[i].clips.numItems; j++) { on = false; for (k = 0; k < a.quais.length; k++) { if (a.quais[k][0] === i && a.quais[k][1] === j) { on = true; } } s.videoTracks[i].clips[j].setSelected(on, true); } }
      if (a.cabeca !== undefined) { s.setPlayerPosition(String(Math.round(a.cabeca))); }
      return s.getSelection().length;
    },
    foto: function (a) {
      var s = TTMPROVA.seq(a.seq); app.project.openSequence(s.sequenceID); s.setPlayerPosition(String(Math.round(a.t)));
      var q = qe.project.getActiveSequence(); return String(q.exportFramePNG(q.CTI.timecode, a.arquivo)) + " " + q.CTI.timecode;
    },
    encaixaNoQuadro: function (a) { return String(TTMPROVA.item(a.item).setScaleToFrameSize()); },
    explora: function (a) {
      var c = TTMPROVA.clipe(a), q = TTMPROVA.qe(a), o = { clipe: TTMPROVA.chaves(c), item: TTMPROVA.chaves(c.projectItem), qe: [], meta: String(c.projectItem.getProjectMetadata()) }, i;
      try { for (i = 0; i < q.reflect.properties.length; i++) { o.qe.push(String(q.reflect.properties[i].name)); } for (i = 0; i < q.reflect.methods.length; i++) { o.qe.push(String(q.reflect.methods[i].name) + "()"); } } catch (e) { o.qe.push(String(e.message)); }
      return o;
    },
    lista: function (a) { var s = TTMPROVA.seq(a.seq), o = [], i, j; for (i = 0; i < s.videoTracks.numTracks; i++) { for (j = 0; j < s.videoTracks[i].clips.numItems; j++) { o.push([i, j, String(s.videoTracks[i].clips[j].start.ticks)]); } } return o; },
    escalaOculta: function (a) {
      var o = { passos: [], seqs: [] }, i, j, k, q, tr, c, n = 0;
      function tenta(nome, fn) { try { var v = fn(); o.passos.push(nome + " = " + v); return v; } catch (e) { o.passos.push(nome + " ERRO " + e.message); return null; } }
      tenta("projeto", function () { var r = [], x = qe.project.reflect; for (i = 0; i < x.properties.length; i++) { r.push(String(x.properties[i].name)); } for (i = 0; i < x.methods.length; i++) { r.push(String(x.methods[i].name) + "()"); } return r.join(); });
      n = Number(tenta("numSequences", function () { return qe.project.numSequences; })) || 0;
      for (i = 0; i < n; i++) {
        q = null; try { q = qe.project.getSequenceAt(i); } catch (e1) { o.passos.push("seq " + i + " ERRO " + e1.message); continue; }
        var nome = ""; try { nome = String(q.name); } catch (e2) { continue; }
        if (a.seqs.join("|").indexOf(nome) < 0) { continue; }
        var r = { nome: nome, clipes: [] }; try { r.guid = String(q.guid); } catch (e3) { r.guid = "ERRO " + e3.message; }
        try { for (j = 0; j < q.numVideoTracks; j++) { tr = q.getVideoTrackAt(j); for (k = 0; k < tr.numItems; k++) { c = tr.getItemAt(k); if (String(c.type) !== "Empty") { r.clipes.push([j, k, String(c.name), String(c.scaleToFrameSize), typeof c.scaleToFrameSize, String(c.start.ticks), String(c.start.secs)]); } } } } catch (e4) { r.erro = e4.message; }
        o.seqs.push(r);
      }
      o.ativa = tenta("ativa", function () { var s = qe.project.getActiveSequence(); return s.name + " " + s.guid; });
      o.guids = []; for (i = 0; i < a.seqs.length; i++) { o.guids.push(String(TTMPROVA.seq(a.seqs[i]).sequenceID)); }
      return o;
    },
    itensQe: function (a) {
      var o = [], i, j, x, r, n = qe.project.numSequenceItems;
      for (i = 0; i < n && i < 3; i++) { try { x = qe.project.getSequenceItemAt(i); r = [String(x.name)]; for (j = 0; j < x.reflect.properties.length; j++) { r.push(String(x.reflect.properties[j].name)); } for (j = 0; j < x.reflect.methods.length; j++) { r.push(String(x.reflect.methods[j].name) + "()"); } o.push(r.join()); } catch (e) { o.push("ERRO " + e.message); } }
      return o;
    },
    ligaEscala: function (a) { return String(TTMPROVA.qe(a).setScaleToFrameSize(a.on)); },
    salva: function () { app.project.save(); return true; }
  }
};
