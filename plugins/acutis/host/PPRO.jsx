// Acutis (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (no let, const, arrow functions, template literals)
//
// Como o Premiere entrega os números (conferido no 26.5.4):
//   Motion > Position ........ fração do quadro da SEQUÊNCIA (0.5, 0.5 = centro)
//   Motion > Anchor Point .... fração do quadro do CLIPE
//   Transform > os dois ...... fração do quadro do CLIPE
// Aqui dentro tudo vira pixel, é calculado e volta.
//
// Regra que mantém a imagem parada: a imagem de um ponto x é P + M·(x − A), com M = rotação · inclinação · escala.
// Se A anda d, P precisa andar M·d. Com Escala ou Rotação animadas, M muda a cada quadro, e a Position também precisa mudar.

#include "json2.jsx"

$._TTM_ACUTIS = (function () {
    var TICKS_PER_SEC = 254016000000;
    var MAX_UNDO = 30;
    var MAX_FRAMES = 8000;       // quadros medidos por clipe em uma animação
    var CURVE_TOLERANCE = 0.2;   // px: quanto a reta entre dois keyframes pode fugir da conta
    var MAX_NEST = 4;            // nest dentro de nest
    var MAX_INNER = 400;         // clipes lidos dentro de uma nest, somando todos os níveis
    var MAX_SIDE = 1000000;      // px: acima disso a medida do arquivo é lixo
    var CHECK_TOLERANCE = 0.25;  // px: conferência depois de gravar
    // $ é dividido entre o painel e o segundo plano: o histórico é um só
    var store = $._TTM_ACUTIS_STATE || ($._TTM_ACUTIS_STATE = { undo: [], redo: [], origin: {}, sizes: {} });
    if (!store.layout) { store.layout = {}; store.anchorCopy = null; store.motionCopy = null; store.count = 0; }
    var heavyLog = null; // curvas gravadas com muitos keyframes nesta ação: o Motor TTM pode reduzi-las depois

    function ok(data) { return JSON.stringify({ ok: true, data: data }); }
    function fail(msg, extra) {
        var out = { ok: false, error: String(msg) };
        if (extra) { for (var k in extra) { if (extra.hasOwnProperty(k)) out[k] = extra[k]; } }
        return JSON.stringify(out);
    }
    function parse(json) { return json ? JSON.parse(String(json)) : {}; }

    // ------------------------------------------------------------ acesso ao Premiere

    function activeSequence() {
        return (app && app.project && app.project.activeSequence) || null;
    }
    function count(col) {
        if (!col) return 0;
        if (typeof col.numItems === "number") return col.numItems;
        return typeof col.length === "number" ? col.length : 0;
    }
    function trackCount(tracks) {
        if (!tracks) return 0;
        return typeof tracks.numTracks === "number" ? tracks.numTracks : (tracks.length || 0);
    }
    function sequenceId(seq) {
        try { return String(seq.sequenceID || ""); } catch (e) { return ""; }
    }
    function ticksOf(t) {
        if (t && t.ticks !== undefined && String(t.ticks) !== "") return Number(t.ticks);
        return Math.round(Number(t && t.seconds !== undefined ? t.seconds : t) * TICKS_PER_SEC);
    }
    function timeAt(ticks) {
        var t = new Time();
        t.ticks = String(Math.round(ticks));
        return t;
    }
    function isArray(v) {
        return Boolean(v) && typeof v === "object" && typeof v.length === "number";
    }
    function clean(v) {
        if (isArray(v)) return [Number(v[0]), Number(v[1])];
        return v;
    }
    function isPoint(v) {
        return isArray(v) && v.length === 2 && isFinite(Number(v[0])) && isFinite(Number(v[1]));
    }
    function propAt(comp, i) {
        return i < count(comp.properties) ? comp.properties[i] : null;
    }
    function isKeyed(p) {
        try { return Boolean(p && p.isTimeVarying()); } catch (e) { return false; }
    }
    function keyTicks(p) {
        var out = [];
        var raw = isKeyed(p) ? p.getKeys() : null;
        for (var i = 0; raw && i < raw.length; i++) out.push(ticksOf(raw[i]));
        out.sort(function (a, b) { return a - b; });
        return out;
    }
    function valueAt(p, ticks) {
        return clean(isKeyed(p) ? p.getValueAtTime(timeAt(ticks)) : p.getValue());
    }
    function numberAt(p, ticks, fallback) {
        var n = p ? Number(valueAt(p, ticks)) : NaN;
        return isFinite(n) ? n : fallback;
    }
    function boolAt(p, ticks, fallback) {
        if (!p) return fallback;
        var v = valueAt(p, ticks);
        if (typeof v === "string") return v === "true" || v === "1";
        return Boolean(v);
    }

    // ------------------------------------------------------------ leitura do clipe

    var MOVES_IMAGE = /basic 3d|\boffset|corner pin|mirror|motion tile|zoom|shake|warp|distort|lens dist|\bspin|\brotate|bulge|twirl|spherize|wave|magnify|replicate|auto reframe|b.sico 3d|3d b.sico|espelh|ladrilho|girar/i;
    var DRAWS_OUTSIDE = /drop shadow|turbulent|roughen|glow|sombra|brilho difuso|bevel/i;

    function matchOf(comp) {
        try { return String(comp.matchName || ""); } catch (e) { return ""; }
    }
    function nameOf(comp) {
        try { return String(comp.displayName || ""); } catch (e) { return ""; }
    }

    function motionStage(comp, index) {
        var s = {
            kind: "motion", index: index, match: matchOf(comp),
            pos: propAt(comp, 0), scale: propAt(comp, 1), width: propAt(comp, 2), uniform: propAt(comp, 3), rot: propAt(comp, 4), anchor: propAt(comp, 5),
            crop: [propAt(comp, 7), propAt(comp, 8), propAt(comp, 9), propAt(comp, 10)],
            slots: { pos: 0, scale: 1, width: 2, uniform: 3, rot: 4, anchor: 5, cropL: 7, cropT: 8, cropR: 9, cropB: 10 }
        };
        s.cropL = s.crop[0]; s.cropT = s.crop[1]; s.cropR = s.crop[2]; s.cropB = s.crop[3];
        return s.pos && s.anchor && isPoint(s.pos.getValue()) && isPoint(s.anchor.getValue()) ? s : null;
    }

    // O nome das propriedades muda com o idioma e com Uniform Scale: vale a posição. O Transform antigo (Geometry) não tem Uniform Scale
    function transformStage(comp, index) {
        var third = propAt(comp, 2);
        var shift = 1;
        try { if (typeof third.getValue() === "number" && /Geometry$/.test(matchOf(comp))) shift = 0; } catch (e) {}
        var s = {
            kind: "transform", index: index, match: matchOf(comp),
            anchor: propAt(comp, 0), pos: propAt(comp, 1), uniform: shift ? third : null, scale: propAt(comp, 2 + shift), width: propAt(comp, 3 + shift),
            skew: propAt(comp, 4 + shift), axis: propAt(comp, 5 + shift), rot: propAt(comp, 6 + shift),
            slots: { anchor: 0, pos: 1, uniform: 2, scale: 2 + shift, width: 3 + shift, skew: 4 + shift, axis: 5 + shift, rot: 6 + shift }
        };
        return s.pos && s.anchor && s.scale && isPoint(s.pos.getValue()) && isPoint(s.anchor.getValue()) ? s : null;
    }

    /** Proporção do pixel: 1.3333, "1,3333", "10/11" ou "10:11". */
    function pixelRatio(v) {
        var p = String(v === undefined || v === null ? "" : v).replace(",", ".").match(/([\d.]+)(?:\s*[\/:]\s*([\d.]+))?/);
        var n = p ? Number(p[1]) / (p[2] ? Number(p[2]) : 1) : 1;
        return n > 0.1 && n < 10 ? n : 1;
    }
    /** Quadro da sequência em pixels quadrados, como ele aparece na tela. */
    function frameOf(seq, mayCache) {
        var id = sequenceId(seq);
        var now = new Date().getTime();
        if (!store.pixels) store.pixels = {};
        var hit = id ? store.pixels[id] : null;
        var par = 1;
        if (mayCache && hit && now - hit.at < 10000) par = hit.par;
        else {
            try { par = pixelRatio(seq.getSettings().videoPixelAspectRatio); } catch (e) {}
            if (id) store.pixels[id] = { at: now, par: par };
        }
        return { w: Number(seq.frameSizeHorizontal) * par, h: Number(seq.frameSizeVertical), guess: false };
    }

    // "3840 x 2160 (1,0)": a proporção do pixel vem com vírgula ou ponto, conforme o Windows.
    // O "<" da etiqueta é exigido porque uma anotação do usuário pode conter "VideoInfo>", mas nunca um "<" solto
    function parseSize(meta) {
        var m = String(meta).match(/<[\w.:]{0,80}Column\.Intrinsic\.VideoInfo>\s*(\d+)\s*x\s*(\d+)\s*(?:\(\s*([\d.,]+)\s*\))?/);
        if (!m || !(Number(m[1]) > 0) || !(Number(m[2]) > 0) || Number(m[1]) > MAX_SIDE || Number(m[2]) > MAX_SIDE) return null;
        return { w: Number(m[1]) * pixelRatio(m[3]), h: Number(m[2]), guess: false };
    }

    function mediaSize(item, seq, mayCache) {
        var pi = null;
        var id = "";
        try { pi = item.projectItem; id = String(pi.nodeId || ""); } catch (e) {}
        var now = new Date().getTime();
        var hit = id ? store.sizes[id] : null;
        if (mayCache && hit && now - hit.at < 60000) return hit.size;
        var size = null;
        if (pi) { try { size = parseSize(pi.getProjectMetadata()); } catch (eMeta) {} }
        // Texto e gráfico não informam tamanho (MOGRT informa): o Premiere os desenha num quadro igual ao da sequência.
        // Não fica guardado, porque o mesmo texto pode estar em sequências de tamanhos diferentes
        if (!size) { size = frameOf(seq, mayCache); size.guess = true; return size; }
        if (id) store.sizes[id] = { at: now, size: size };
        return size;
    }

    /** A sequência que está por dentro de uma nest, ou null. */
    function innerSequence(item) {
        try {
            var pi = item.projectItem;
            if (!pi || !pi.isSequence || !pi.isSequence()) return null;
            var list = app.project.sequences;
            var n = list && typeof list.numSequences === "number" ? list.numSequences : count(list);
            for (var i = 0; i < n; i++) {
                if (list[i].projectItem && String(list[i].projectItem.nodeId) === String(pi.nodeId)) return list[i];
            }
        } catch (e) {}
        return null;
    }
    function warn(clip, code) {
        for (var i = 0; i < clip.warnings.length; i++) if (clip.warnings[i] === code) return;
        clip.warnings.push(code);
    }

    /** at: instante da sequência; sem ele vale o playhead. depth: quantas nests já foram abertas até aqui. */
    /**
     * "Scale to Frame Size": o Premiere ajusta a imagem ao quadro por baixo, e a Escala continua em 100%. Só o QE informa, e só na sequência aberta.
     * Devolve quanto a imagem foi aumentada ou diminuída (1 = desligado).
     */
    function frameZoom(item, seq, size, screen, mayCache) {
        var uid = String(item.nodeId || "");
        var now = new Date().getTime();
        if (!store.fitted) store.fitted = {};
        var hit = store.fitted[uid];
        var on = false;
        if (mayCache && hit && now - hit.at < 10000) on = hit.on;
        else {
            try {
                var index = Number(item.parentTrackIndex);
                if (item.parentTrackIndex === undefined || isNaN(index)) index = locate(seq, uid).track;
                app.enableQE();
                var track = qe.project.getActiveSequence().getVideoTrackAt(index);
                var start = ticksOf(item.start);
                var low = 0;
                var high = track.numItems - 1;
                while (low < high) { // os itens vêm em ordem de tempo
                    var mid = Math.floor((low + high) / 2);
                    if (ticksOf(track.getItemAt(mid).start) < start) low = mid + 1; else high = mid;
                }
                for (var i = low; i < track.numItems && i < low + 2; i++) {
                    var it = track.getItemAt(i);
                    if (String(it.type) !== "Empty" && ticksOf(it.start) === start) { on = it.scaleToFrameSize === true || String(it.scaleToFrameSize) === "true"; break; }
                }
            } catch (e) {}
            if (uid) store.fitted[uid] = { at: now, on: on };
        }
        return on && size.w > 0 && size.h > 0 ? Math.min(screen.w / size.w, screen.h / size.h) : 1;
    }

    function readClip(item, seq, mayCache, at, depth, budget) {
        var type = "";
        try { type = String(item.mediaType || ""); } catch (e) {}
        if (type.toLowerCase() !== "video") return null;
        var inner = innerSequence(item);
        var size = inner ? frameOf(inner, mayCache) : mediaSize(item, seq, mayCache);
        var screen = frameOf(seq, mayCache);
        var zoom = depth || at !== undefined ? 1 : frameZoom(item, seq, size, screen, mayCache);
        var clip = {
            item: item, uid: String(item.nodeId || ""), name: String(item.name || ""), w: size.w * zoom, h: size.h * zoom, zoom: zoom, guess: size.guess,
            seqW: screen.w, seqH: screen.h, motion: null, steps: [], transforms: [], warnings: [],
            inner: inner, depth: depth || 0, mayCache: mayCache, opened: {}, opacity: null, budget: budget || { left: MAX_INNER }
        };
        var comps = item.components;
        var n = count(comps);
        var motionAt = -1;
        var opacityAt = -1;
        var i;
        for (i = 0; i < n; i++) {
            var m = matchOf(comps[i]);
            if (motionAt < 0 && /ADBE Motion$/.test(m)) motionAt = i;
            if (opacityAt < 0 && /ADBE Opacity$/.test(m)) opacityAt = i;
        }
        if (opacityAt >= 0) clip.opacity = propAt(comps[opacityAt], 0);
        if (motionAt < 0) return clip;
        clip.motion = motionStage(comps[motionAt], motionAt);
        // O Premiere lista de trás para a frente: Opacity, Motion e depois o último efeito aplicado (regra 57). Aqui fica na ordem do desenho
        var reversed = opacityAt >= 0 && opacityAt < motionAt;
        var outside = false;
        for (var c = 0; c < n; c++) {
            i = reversed ? n - 1 - c : c;
            var comp = comps[i];
            var match = matchOf(comp);
            var name = nameOf(comp);
            if (i === motionAt || i === opacityAt || /Time Remap/i.test(match)) continue;
            if (/ADBE Geometry2?$/.test(match)) {
                var tr = transformStage(comp, i);
                if (!tr) continue;
                clip.steps.push(tr);
                clip.transforms.push(tr);
                if (outside) clip.warnings.push("above:" + outside);
                try { if (isKeyed(tr.skew) || Math.abs(Number(tr.skew.getValue())) > 0.001) clip.warnings.push("skew"); } catch (eSk) {}
            } else if (/ADBE AECrop$/.test(match)) {
                clip.steps.push({ kind: "crop", crop: [propAt(comp, 0), propAt(comp, 1), propAt(comp, 2), propAt(comp, 3)], zoom: propAt(comp, 4) });
            } else if (/Horizontal Flip/i.test(match)) {
                clip.steps.push({ kind: "flip", x: true });
            } else if (/Vertical Flip/i.test(match)) {
                clip.steps.push({ kind: "flip", x: false });
            } else {
                if (DRAWS_OUTSIDE.test(match + " " + name)) outside = name || match;
                else if (MOVES_IMAGE.test(match + " " + name)) clip.warnings.push("moves:" + (name || match));
            }
        }
        // Conferido no 26.5.4: com velocidade alterada, inPoint e outPoint vêm no tempo da timeline e os keyframes no tempo da mídia.
        // Clipe a 80% com entrada em 2,258 s tem o keyframe do primeiro quadro em 2,258 × 0,8 = 1,807 s
        clip.from = ticksOf(item.start);
        clip.to = ticksOf(item.end);
        clip.inT = ticksOf(item.inPoint);
        clip.outT = ticksOf(item.outPoint);
        var rate = clip.to > clip.from && clip.outT > clip.inT ? (clip.outT - clip.inT) / (clip.to - clip.from) : 1;
        var speed = 1;
        try { speed = Math.abs(Number(item.getSpeed())) || 1; } catch (eS) {}
        if (Math.abs(rate - 1) < 0.0005 && Math.abs(speed - 1) > 0.0005) {
            rate = speed;
            clip.inT = Math.round(clip.inT * speed);
        }
        var frame = Number(seq.timebase) || Math.round(TICKS_PER_SEC / 30);
        clip.rate = rate;
        // Ao contrário, a entrada vem espelhada e os keyframes correm de trás para a frente, um quadro da sequência antes (regra 66)
        clip.dir = 1;
        clip.lost = false;
        try { if (Number(item.isSpeedReversed()) === 1) clip.dir = -1; } catch (eR) {}
        if (clip.dir < 0) {
            var media = mediaTicks(item);
            clip.inT = media - clip.inT - frame;
            clip.lost = !(media > 0 && clip.inT > 0);
            if (clip.lost) clip.inT = Math.max(0, clip.inT);
        }
        clip.frame = frame;
        clip.step = Math.max(1, Math.round(frame * rate));
        var head = clip.from;
        if (at !== undefined) head = at;
        else { try { head = ticksOf(seq.getPlayerPosition()); } catch (eP) {} }
        head = Math.max(clip.from, Math.min(head, clip.to - frame));
        clip.now = Math.round(clip.inT + clip.dir * (head - clip.from) * rate);
        return clip;
    }

    /** Duração do arquivo, em ticks. 0 = não deu para saber. Vem dos metadados porque o ponto de saída pode ser uma marca do usuário. */
    function mediaTicks(item) {
        var xml = "";
        try { xml = String(item.projectItem.getProjectMetadata() || ""); } catch (e) {}
        function column(name) {
            var m = new RegExp("<[\\w.:]{0,80}Column\\.Intrinsic\\." + name + ">([^<]*)<").exec(xml);
            return m ? m[1] : "";
        }
        var fps = parseFloat(column("MediaTimebase").replace(",", ".")) || 0;
        var tc = /^\s*(\d+)[:;](\d+)[:;](\d+)([:;])(\d+)\s*$/.exec(column("MediaDuration"));
        if (!tc || !(fps > 0)) return 0;
        var whole = Math.round(fps);
        var minutes = Number(tc[1]) * 60 + Number(tc[2]);
        var n = (minutes * 60 + Number(tc[3])) * whole + Number(tc[5]);
        if (tc[4] === ";") n -= Math.round(whole / 15) * (minutes - Math.floor(minutes / 10)); // drop frame pula números
        if (Math.abs(fps - whole) > 0.001) fps = whole * 1000 / 1001;
        var media = Math.round(n / fps * TICKS_PER_SEC);
        // Sem marca de saída no item, o ponto de saída é a mesma duração, com mais precisão
        try {
            var out = ticksOf(item.projectItem.getOutPoint(1));
            if (Math.abs(out - media) < 1.5 / fps * TICKS_PER_SEC) return out;
        } catch (eO) {}
        return media;
    }
    function isAnimated(clip) {
        var stages = clip.transforms.concat(clip.motion ? [clip.motion] : []);
        for (var i = 0; i < stages.length; i++) if (driversOf(stages[i]).length || isKeyed(stages[i].pos) || isKeyed(stages[i].anchor)) return true;
        return false;
    }

    function selectedClips(seq, mayCache) {
        var out = [];
        var sel = seq.getSelection();
        for (var i = 0; sel && i < sel.length; i++) {
            var clip = sel[i] ? readClip(sel[i], seq, mayCache) : null;
            if (clip) out.push(clip);
        }
        return out;
    }

    // ------------------------------------------------------------ geometria (px)

    function unitsOf(clip, stage, which) {
        return which === "pos" && stage.kind === "motion" ? [clip.seqW, clip.seqH] : [clip.w, clip.h];
    }
    function pointPx(clip, stage, which, ticks) {
        var v = valueAt(stage[which], ticks);
        var u = unitsOf(clip, stage, which);
        return [v[0] * u[0], v[1] * u[1]];
    }
    function mul(a, b) {
        return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3]];
    }
    function rotation(deg) {
        var r = deg * Math.PI / 180;
        return [Math.cos(r), -Math.sin(r), Math.sin(r), Math.cos(r)];
    }
    function apply(m, p) { return [m[0] * p[0] + m[1] * p[1], m[2] * p[0] + m[3] * p[1]]; }

    /** M do estágio: escala, depois rotação, depois inclinação, com o eixo ao contrário do giro (medido por imagem no 26.5.4). */
    function linear(stage, ticks) {
        var h = numberAt(stage.scale, ticks, 100) / 100;
        var w = boolAt(stage.uniform, ticks, stage.kind === "motion" || Boolean(stage.uniform)) ? h : numberAt(stage.width, ticks, 100) / 100;
        var m = mul(rotation(numberAt(stage.rot, ticks, 0)), [w, 0, 0, h]);
        var skew = stage.skew ? numberAt(stage.skew, ticks, 0) : 0;
        if (Math.abs(skew) > 0.0001) {
            var axis = numberAt(stage.axis, ticks, 0);
            m = mul(mul(mul(rotation(-axis), [1, 0, Math.tan(skew * Math.PI / 180), 1]), rotation(axis)), m);
        }
        return m;
    }
    function forward(clip, stage, ticks, p) {
        var a = pointPx(clip, stage, "anchor", ticks);
        var o = pointPx(clip, stage, "pos", ticks);
        var v = apply(linear(stage, ticks), [p[0] - a[0], p[1] - a[1]]);
        return [o[0] + v[0], o[1] + v[1]];
    }
    function backward(clip, stage, ticks, q) {
        var m = linear(stage, ticks);
        var det = m[0] * m[3] - m[1] * m[2];
        if (Math.abs(det) < 0.000001) throw new Error("O clipe está com escala 0 neste ponto. Leve o playhead para onde ele aparece.");
        var a = pointPx(clip, stage, "anchor", ticks);
        var o = pointPx(clip, stage, "pos", ticks);
        var v = apply([m[3] / det, -m[1] / det, -m[2] / det, m[0] / det], [q[0] - o[0], q[1] - o[1]]);
        return [a[0] + v[0], a[1] + v[1]];
    }

    function meet(a, b) {
        var r = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
        return r[2] - r[0] > 0.01 && r[3] - r[1] > 0.01 ? r : null;
    }
    function boxAround(clip, stage, ticks, box) {
        var pts = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
        var r = null;
        for (var i = 0; i < 4; i++) {
            var p = forward(clip, stage, ticks, pts[i]);
            r = r ? [Math.min(r[0], p[0]), Math.min(r[1], p[1]), Math.max(r[2], p[0]), Math.max(r[3], p[1])] : [p[0], p[1], p[0], p[1]];
        }
        return r;
    }
    function cropBox(clip, crop, ticks) {
        var v = [];
        for (var i = 0; i < 4; i++) v.push(Math.max(0, Math.min(100, numberAt(crop[i], ticks, 0))) / 100);
        return [clip.w * v[0], clip.h * v[1], clip.w * (1 - v[2]), clip.h * (1 - v[3])];
    }

    /** Posição do clipe da trilha que cobre t; sem nenhum, a do último que começa antes (-1 = nenhum). Os clipes vêm em ordem de tempo. */
    function lastStarting(clips, t) {
        var lo = 0;
        var hi = count(clips) - 1;
        while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (ticksOf(clips[mid].start) <= t) lo = mid + 1; else hi = mid - 1;
        }
        return hi;
    }

    /** Clipes que aparecem dentro da nest no instante ticks. Num buraco vazio, vale o instante mais próximo que tenha imagem. */
    function nestClips(clip, ticks) {
        if (clip.opened[ticks]) return clip.opened[ticks];
        var seq = clip.inner;
        var t = ticks;
        var zero = 0;
        try { zero = Number(seq.zeroPoint) || 0; } catch (e) {}
        if (zero > 0 && t >= zero) t -= zero;
        var frame = Number(seq.timebase) || Math.round(TICKS_PER_SEC / 30);
        var tracks = [];
        for (var n = 0; n < trackCount(seq.videoTracks); n++) {
            var track = seq.videoTracks[n];
            var muted = false;
            try { muted = Boolean(track.isMuted()); } catch (eM) {}
            if (!muted) tracks.push(track.clips);
        }
        function at(when) {
            var out = [];
            for (var i = 0; i < tracks.length; i++) {
                var k = lastStarting(tracks[i], when);
                if (k < 0 || ticksOf(tracks[i][k].end) <= when || tracks[i][k].disabled === true) continue;
                clip.budget.left--;
                var c = readClip(tracks[i][k], seq, clip.mayCache, when, clip.depth + 1, clip.budget);
                if (!c) continue;
                try { c.adjustment = Boolean(tracks[i][k].isAdjustmentLayer()); } catch (eA) {}
                out.push(c);
            }
            return out;
        }
        function hasImage(list) {
            for (var i = 0; i < list.length; i++) if (!list[i].adjustment) return true;
            return false;
        }
        var found = at(t);
        if (!hasImage(found)) {
            var best = Infinity;
            var when = t;
            for (var i = 0; i < tracks.length; i++) {
                var k = lastStarting(tracks[i], t);
                var a = k >= 0 ? ticksOf(tracks[i][k].end) - frame : NaN;
                var b = k + 1 < count(tracks[i]) ? ticksOf(tracks[i][k + 1].start) : NaN;
                if (a < t && t - a < best) { best = t - a; when = a; }
                if (b > t && b - t < best) { best = b - t; when = b; }
            }
            if (best < Infinity) found = at(when);
        }
        clip.opened[ticks] = found;
        return found;
    }

    /** Área que as imagens de dentro ocupam no quadro da nest. É ela que vale como tamanho, e não a composição inteira. */
    function nestBox(clip, ticks, o) {
        // Nests cheias de nests multiplicam a conta a cada nível e travariam o Premiere
        if (clip.budget.left <= 0) { warn(clip, "nest-big"); return null; }
        var z = clip.zoom;
        var frame = [0, 0, clip.w / z, clip.h / z];
        var list = nestClips(clip, ticks);
        var seen = null;
        var hidden = null;
        function join(r, b) { return r ? [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])] : b; }
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            if (c.adjustment) {
                if (c.transforms.length || c.warnings.length) warn(clip, "nest-adjust");
                continue;
            }
            if (!c.motion) continue;
            var ref = referenceTicks(c);
            var b = meet(sequenceBox(c, ref, o), frame);
            for (var w = 0; w < c.warnings.length; w++) warn(clip, c.warnings[w]);
            if (!b) continue;
            if (c.guess) warn(clip, "nest-size");
            // Imagem ainda transparente (começo de um fade) só conta se não houver outra visível
            if (numberAt(c.opacity, ref, 100) > 0) seen = join(seen, b); else hidden = join(hidden, b);
        }
        var box = seen || hidden;
        return box ? [box[0] * z, box[1] * z, box[2] * z, box[3] * z] : null;
    }

    /**
     * Caixa visível antes de cada estágio, já contando Crop, inversão e os Transforms anteriores.
     * O que um Transform joga para fora do quadro do clipe não aparece, por isso o corte no fim de cada um.
     */
    function visibleBoxes(clip, ticks, o) {
        clip.measured = true;
        var frame = [0, 0, clip.w, clip.h];
        var content = o.boxes && clip.item.projectItem ? o.boxes[String(clip.item.projectItem.nodeId)] : null;
        var box = frame;
        if (isArray(content) && content.length === 4) {
            box = meet([content[0] * clip.w, content[1] * clip.h, content[2] * clip.w, content[3] * clip.h], frame) || frame;
        } else if (clip.inner && o.nest !== false && clip.depth < MAX_NEST) {
            box = nestBox(clip, ticks, o) || frame;
        }
        var before = [];
        for (var i = 0; i < clip.steps.length; i++) {
            var s = clip.steps[i];
            before.push(box);
            if (s.kind === "transform") {
                box = meet(boxAround(clip, s, ticks, box), frame) || box;
            } else if (s.kind === "flip") {
                box = s.x ? [clip.w - box[2], box[1], clip.w - box[0], box[3]] : [box[0], clip.h - box[3], box[2], clip.h - box[1]];
            } else if (o.useCrop !== false) {
                var c = cropBox(clip, s.crop, ticks);
                var cut = meet(box, c);
                if (cut && boolAt(s.zoom, ticks, false)) {
                    var zx = clip.w / (c[2] - c[0]);
                    var zy = clip.h / (c[3] - c[1]);
                    cut = [(cut[0] - c[0]) * zx, (cut[1] - c[1]) * zy, (cut[2] - c[0]) * zx, (cut[3] - c[1]) * zy];
                }
                box = cut || box;
            }
        }
        if (o.useCrop !== false) box = meet(box, cropBox(clip, clip.motion.crop, ticks)) || box;
        return { before: before, motion: box };
    }

    /** Instante usado como referência: o playhead. Se a imagem está com escala ~0 ali (começo de um pop-in), o keyframe mais perto de 100%. */
    function referenceTicks(clip) {
        var stages = clip.transforms.concat([clip.motion]);
        function area(t) {
            var a = 1;
            for (var i = 0; i < stages.length; i++) {
                var m = linear(stages[i], t);
                a *= Math.abs(m[0] * m[3] - m[1] * m[2]);
            }
            return a;
        }
        if (area(clip.now) > 0.0009) return clip.now;
        var best = clip.now;
        var score = Infinity;
        for (var s = 0; s < stages.length; s++) {
            var ks = keyTicks(stages[s].scale).concat(keyTicks(stages[s].width));
            for (var k = 0; k < ks.length; k++) {
                var a = area(ks[k]);
                var d = a > 0.0009 ? Math.abs(Math.log(a)) : Infinity;
                if (d < score) { score = d; best = ks[k]; }
            }
        }
        return best;
    }
    function sequenceBox(clip, ticks, o) {
        return boxAround(clip, clip.motion, ticks, visibleBoxes(clip, ticks, o).motion);
    }

    // ------------------------------------------------------------ curvas

    function asList(v) { return isArray(v) ? v : [v]; }
    function distance(a, b, unit) {
        var x = asList(a);
        var y = asList(b);
        var worst = 0;
        for (var i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(x[i] - y[i]) * unit[i]);
        return worst;
    }
    function lerp(a, b, f) {
        if (!isArray(a)) return a + (b - a) * f;
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }

    /** Keyframe entre dois quadros (projeto que mistura 24, 30 e 60 fps): só os quadros aparecem na tela, então valem os dois vizinhos. */
    function onFrames(clip, marks) {
        var out = [];
        for (var i = 0; i < marks.length; i++) {
            var n = (marks[i] - clip.inT) / clip.step;
            var near = Math.round(n);
            var pair = Math.abs(n - near) < 0.000001 ? [marks[i]] : [clip.inT + Math.floor(n) * clip.step, clip.inT + Math.ceil(n) * clip.step];
            for (var p = 0; p < pair.length; p++) {
                if (pair[p] >= 0 && (!out.length || pair[p] - out[out.length - 1] > clip.step / 2)) out.push(pair[p]);
            }
        }
        return out;
    }

    // Frações irregulares de propósito: em 1/4, 1/2 e 3/4, um giro de 1440° parece parado
    var PROBES = [0.0371, 0.1127, 0.1873, 0.2713, 0.3391, 0.4177, 0.4931, 0.5729, 0.6473, 0.7207, 0.7919, 0.8641, 0.9383];

    /** Mede fn quadro a quadro entre os keyframes. Trecho parado não é medido por dentro. */
    function measure(clip, keyMarks, unit, fn) {
        var marks = onFrames(clip, keyMarks);
        var all = [];
        var fixed = {};
        for (var s = 0; s < marks.length; s++) {
            var a = marks[s];
            var va = fn(a);
            fixed[all.length] = true;
            all.push({ k: a, v: va });
            if (s === marks.length - 1) break;
            var b = marks[s + 1];
            var still = true;
            for (var q = 0; q < PROBES.length && still; q++) still = distance(fn(a + (b - a) * PROBES[q]), va, unit) < 0.002;
            if (still) {
                // O caminho automático do Premiere pode "fazer barriga" num trecho parado ao lado de um salto: estes pontos servem para conferir
                if (b - a > clip.step * 1.5) all.push({ k: a + clip.step, v: va });
                if (b - a > clip.step * 4) all.push({ k: a + Math.round((b - a) / clip.step / 2) * clip.step, v: va });
                if (b - a > clip.step * 2.5) all.push({ k: b - clip.step, v: va });
                continue;
            }
            // Trecho longo em linha reta (zoom lento de vários minutos): poucos pontos bastam para conferir
            if (b - a > clip.step * 200) {
                var vb = fn(b);
                var line = [];
                for (q = 0; q < PROBES.length && line; q++) {
                    var kp = clip.inT + Math.round((a + (b - a) * PROBES[q] - clip.inT) / clip.step) * clip.step;
                    var vp = fn(kp);
                    if (distance(vp, lerp(va, vb, (kp - a) / (b - a)), unit) > 0.05) line = null; else line.push({ k: kp, v: vp });
                }
                if (line) { for (q = 0; q < line.length; q++) all.push(line[q]); continue; }
            }
            var first = clip.inT + (Math.floor((a - clip.inT) / clip.step) + 1) * clip.step;
            for (var t = first; t < b - clip.step / 4; t += clip.step) {
                if (t - a < clip.step / 2) continue;
                if (all.length > MAX_FRAMES) throw new Error("a animação é longa demais para manter igual. Em Ajustes do anchor, escolha \"Saem do novo ponto\".");
                all.push({ k: t, v: fn(t) });
            }
        }
        return { all: all, fixed: fixed };
    }

    /** Menos keyframes possível: guarda só os quadros que a reta entre os vizinhos não alcança. */
    function simplify(data, unit) {
        var all = data.all;
        var keep = {};
        var stack = [];
        var last = 0;
        var i;
        for (i = 0; i < all.length; i++) {
            if (!data.fixed[i] && i !== all.length - 1) continue;
            keep[i] = true;
            if (i > last) stack.push([last, i]);
            last = i;
        }
        while (stack.length) {
            var seg = stack.pop();
            var a = all[seg[0]];
            var b = all[seg[1]];
            var worst = CURVE_TOLERANCE;
            var at = -1;
            for (i = seg[0] + 1; i < seg[1]; i++) {
                var d = distance(all[i].v, lerp(a.v, b.v, (all[i].k - a.k) / (b.k - a.k)), unit);
                if (d > worst) { worst = d; at = i; }
            }
            if (at > 0) { keep[at] = true; stack.push([seg[0], at], [at, seg[1]]); }
        }
        return keep;
    }
    function pick(all, keep) {
        var out = [];
        for (var i = 0; i < all.length; i++) if (keep[i]) out.push({ k: all[i].k, v: all[i].v });
        return out;
    }

    // ------------------------------------------------------------ gravação

    function removeKeys(p, keep) {
        var ks = keyTicks(p);
        for (var i = 0; i < ks.length; i++) {
            var mine = false;
            for (var n = 0; keep && n < keep.length && !mine; n++) mine = Math.abs(keep[n].k - ks[i]) < 1000000;
            if (!mine) p.removeKey(timeAt(ks[i]));
        }
    }
    /** Substitui todos os keyframes. types: 0 = linear, 4 = hold, 5 = bezier. */
    function writeKeys(p, keys, types) {
        var i;
        removeKeys(p, null);
        if (!isKeyed(p)) p.setTimeVarying(true);
        for (i = 0; i < keys.length; i++) {
            var t = timeAt(keys[i].k);
            p.addKey(t);
            p.setValueAtKey(t, keys[i].v, false);
        }
        if (keyTicks(p).length > keys.length) removeKeys(p, keys); // ligar a animação pode criar um keyframe no playhead
        for (i = 0; i < keys.length; i++) p.setInterpolationTypeAtKey(timeAt(keys[i].k), types ? types[i] : 0, i === keys.length - 1);
        if (keyTicks(p).length !== keys.length) throw new Error("O Premiere não aceitou todos os keyframes.");
    }
    function writeValues(p, keys) {
        for (var i = 0; i < keys.length; i++) p.setValueAtKey(timeAt(keys[i].k), keys[i].v, i === keys.length - 1);
    }
    function forgetHeavy(p) {
        for (var i = heavyLog ? heavyLog.length - 1 : -1; i >= 0; i--) if (heavyLog[i].p === p) heavyLog.splice(i, 1);
    }
    /** Grava a curva simplificada e mede de novo. Onde o Premiere fez outro caminho, entra um keyframe por quadro. */
    function writeCurve(p, data, unit, soft) {
        var keep = simplify(data, unit);
        forgetHeavy(p);
        if (heavyLog) heavyLog.push({ p: p, data: data });
        for (var pass = 0; pass < 6; pass++) {
            // Cada keyframe novo muda o caminho dos vizinhos: na última volta entram todos os quadros
            if (pass === 5) for (var every = 0; every < data.all.length; every++) keep[every] = true;
            writeKeys(p, pick(data.all, keep));
            var missed = false;
            var last = 0;
            for (var i = 1; i < data.all.length; i++) {
                if (!keep[i]) continue;
                var off = false;
                for (var q = last + 1; q < i && !off; q++) off = distance(valueAt(p, data.all[q].k), data.all[q].v, unit) > CHECK_TOLERANCE;
                if (off) { missed = true; for (var f = last + 1; f < i; f++) keep[f] = true; }
                last = i;
            }
            if (!missed) return;
        }
        // Melhor recusar do que mudar a animação sem avisar. No desfazer (soft), vale o mais perto possível
        if (!soft && !follows(p, data, unit, 1)) throw new Error("não consegui manter a animação igual. Em Ajustes do anchor, escolha \"Saem do novo ponto\".");
    }

    function middles(p, keys) {
        var out = [];
        for (var i = 0; i < keys.length - 1; i++) {
            var row = [];
            for (var q = 1; q <= 3; q++) row.push(valueAt(p, keys[i].k + (keys[i + 1].k - keys[i].k) * q / 4));
            out.push(row);
        }
        return out;
    }
    function snapshot(p) {
        if (!isKeyed(p)) return { keyed: false, value: clean(p.getValue()) };
        var ks = keyTicks(p);
        var keys = [];
        for (var i = 0; i < ks.length; i++) keys.push({ k: ks[i], v: clean(p.getValueAtKey(timeAt(ks[i]))) });
        return { keyed: true, keys: keys, mids: middles(p, keys) };
    }
    function sameKeys(p, keys) {
        var ks = keyTicks(p);
        if (ks.length !== keys.length) return false;
        for (var i = 0; i < ks.length; i++) if (ks[i] !== keys[i].k) return false;
        return true;
    }
    function isStill(p, snap) {
        if (isKeyed(p) !== snap.keyed) return false;
        var one = [1, 1];
        if (!snap.keyed) return distance(clean(p.getValue()), snap.value, one) < 0.00001;
        if (!sameKeys(p, snap.keys)) return false;
        for (var i = 0; i < snap.keys.length; i++) {
            if (distance(clean(p.getValueAtKey(timeAt(snap.keys[i].k))), snap.keys[i].v, one) > 0.00001) return false;
        }
        return true;
    }
    /** O script não consegue ler o tipo do keyframe (regra 35): descobre pelo formato do trecho. */
    function typesOf(snap) {
        var out = [];
        var last = 0;
        for (var i = 0; i < snap.keys.length - 1; i++) {
            var a = asList(snap.keys[i].v);
            var b = asList(snap.keys[i + 1].v);
            var x = a.length > 1 && Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? 1 : 0;
            var delta = b[x] - a[x];
            if (Math.abs(delta) > 0.0000001) {
                var f1 = (asList(snap.mids[i][0])[x] - a[x]) / delta;
                var f3 = (asList(snap.mids[i][2])[x] - a[x]) / delta;
                last = Math.abs(f1) < 0.0001 && Math.abs(f3) < 0.0001 ? 4 : (Math.abs(f1 - 0.25) < 0.005 && Math.abs(f3 - 0.75) < 0.005 ? 0 : 5);
            } else last = 0;
            out.push(last);
        }
        out.push(last);
        return out;
    }
    function sameMiddles(p, snap, unit) {
        var now = middles(p, snap.keys);
        for (var i = 0; i < now.length; i++) {
            for (var q = 0; q < 3; q++) if (distance(now[i][q], snap.mids[i][q], unit) > CHECK_TOLERANCE) return false;
        }
        return true;
    }
    function setStatic(p, value) {
        if (isKeyed(p)) { removeKeys(p, null); p.setTimeVarying(false); }
        p.setValue(value, true);
    }
    function restore(p, snap, unit) {
        if (!snap.keyed) return setStatic(p, snap.value);
        // Mesmos keyframes: trocar só o valor preserva as alças
        if (sameKeys(p, snap.keys)) {
            writeValues(p, snap.keys);
            if (follows(p, snap.data, unit, CHECK_TOLERANCE)) return undefined;
        }
        writeKeys(p, snap.keys, typesOf(snap));
        // As alças originais não voltam pelo script. Se a curva mudou, entra a cópia medida quadro a quadro
        if (!follows(p, snap.data, unit, CHECK_TOLERANCE)) writeCurve(p, snap.data, unit, true);
        return undefined;
    }
    /** A propriedade passa por todos os pontos medidos? Sem medida, não há o que conferir. */
    function follows(p, data, unit, tolerance) {
        for (var i = 0; data && i < data.all.length; i++) if (distance(valueAt(p, data.all[i].k), data.all[i].v, unit) > tolerance) return false;
        return true;
    }

    /** Muda o valor de todos os keyframes por fn. A forma da curva é conferida depois. */
    function mapValues(clip, p, snap, unit, fn) {
        forgetHeavy(p);
        if (!snap.keyed) { p.setValue(fn(snap.value), true); return; }
        var next = [];
        var i;
        for (i = 0; i < snap.keys.length; i++) next.push({ k: snap.keys[i].k, v: fn(snap.keys[i].v) });
        writeValues(p, next);
        var expected = { keys: next, mids: [] };
        for (i = 0; i < snap.mids.length; i++) expected.mids.push([fn(snap.mids[i][0]), fn(snap.mids[i][1]), fn(snap.mids[i][2])]);
        if (sameMiddles(p, expected, unit)) return;
        writeValues(p, snap.keys);
        var marks = [];
        for (i = 0; i < snap.keys.length; i++) marks.push(snap.keys[i].k);
        var data = snap.data || measure(clip, marks, unit, function (t) { return valueAt(p, t); });
        snap.data = data;
        var moved = { all: [], fixed: data.fixed };
        for (i = 0; i < data.all.length; i++) moved.all.push({ k: data.all[i].k, v: fn(data.all[i].v) });
        writeCurve(p, moved, unit);
    }

    // ------------------------------------------------------------ histórico

    function historyMark() {
        try {
            app.enableQE();
            var index = Number(qe.project.undoStackIndex());
            if (!isFinite(index)) return fail("Histórico indisponível.");
            return ok({ index: index, project: String(app.project.documentID || app.project.path || "") });
        } catch (e) { return fail(e.message); }
    }
    function markNow() {
        var m = parse(historyMark());
        return m.ok ? m.data : null;
    }

    /** Junta o que uma ação mexeu. touch() guarda o estado antes da primeira gravação de cada propriedade. */
    function recorder(clip) {
        var items = [];
        return {
            items: items,
            touch: function (stage, which) {
                for (var i = 0; i < items.length; i++) if (items[i].prop === stage[which]) return items[i].before;
                var it = {
                    prop: stage[which], uid: clip.uid, comp: stage.index, match: stage.match, slot: stage.slots[which],
                    unit: which === "pos" || which === "anchor" ? unitsOf(clip, stage, which) : [10, 10], before: snapshot(stage[which])
                };
                // Curva suave: guarda a cópia medida, que o desfazer usa se as alças não voltarem
                if (it.before.keyed && hasSmoothKeys(it.before)) { try { keepShape(clip, it.prop, it.before, it.unit); } catch (eShape) {} }
                items.push(it);
                return it.before;
            },
            /** Efeito posto ou tirado, ou clipe mudado de lugar: op sabe ir e voltar (veja runOp). */
            did: function (op) { op.uid = op.uid || clip.uid; items.push(op); },
            rollback: function () {
                for (var i = items.length - 1; i >= 0; i--) {
                    try { if (items[i].op) runOp(activeSequence(), items[i], "before"); else restore(items[i].prop, items[i].before, items[i].unit); } catch (e) {}
                }
            }
        };
    }

    /** anyClock: a ação não depende do instante dos keyframes. Roda work em cada clipe. Erro em um clipe devolve só aquele clipe e segue com os outros. */
    function perform(seq, clips, label, work, anyClock) {
        var start = markNow();
        var done = 0;
        var items = [];
        var errors = [];
        var warnings = {};
        var baked = 0;
        for (var i = 0; i < clips.length; i++) {
            var clip = clips[i];
            var rec = recorder(clip);
            heavyLog = [];
            try {
                if (!clip.motion) throw new Error("não tem Motion.");
                if (clip.lost && !anyClock && isAnimated(clip)) throw new Error("está ao contrário e tem animação, e o Premiere não informou a duração do arquivo.");
                var res = work(clip, rec, i) || {};
                if (res.skip) throw new Error(res.skip);
                baked += res.baked || 0;
                done++;
                // Avisos sobre tamanho só interessam se o tamanho entrou na conta
                for (var w = 0; clip.measured && w < clip.warnings.length; w++) warnings[clip.warnings[w]] = true;
                if (clip.measured && clip.guess) warnings.size = true;
                if (clip.limited) warnings["scale-limit"] = true;
                for (var r = 0; r < rec.items.length; r++) {
                    var it = rec.items[r];
                    if (it.op) { items.push(it); continue; }
                    it.after = it.live = snapshot(it.prop); // live = como a propriedade está agora; se mudar, alguém editou depois
                    it.heavy = heavyOf(it.prop);
                    // O refazer também precisa da cópia medida, porque as alças não voltam pelo script
                    if (it.heavy) it.after.data = it.heavy;
                    else if (it.after.keyed && hasSmoothKeys(it.after)) { try { keepShape(clip, it.prop, it.after, it.unit); } catch (eAfter) {} }
                    delete it.prop;
                    items.push(it);
                }
            } catch (e) {
                rec.rollback();
                errors.push((clip.name || "Clipe") + ": " + String(e.message || e));
            }
        }
        heavyLog = null;
        var list = [];
        for (var k in warnings) { if (warnings.hasOwnProperty(k)) list.push(k); }
        var armed = null;
        var token = null;
        var heavy = [];
        if (items.length) {
            var end = markNow();
            var entry = {
                label: label, seqId: sequenceId(seq), seqName: String(seq.name || ""), items: items,
                before: start ? start.index : null, after: end ? end.index : null, project: end ? end.project : "",
                token: token = "a" + (++store.count) + "-" + new Date().getTime()
            };
            heavy = heavyList(entry);
            store.undo.push(entry);
            if (store.undo.length > MAX_UNDO) store.undo.shift();
            store.redo.length = 0;
            armed = armedInfo(entry, false);
        }
        if (!done) return fail(errors.length ? errors[0] : "Nada para mudar.", { errors: errors });
        return ok({ done: done, total: clips.length, errors: errors, warnings: list, bakedKeys: baked, armed: armed, token: token, heavy: heavy, undo: store.undo.length, redo: store.redo.length });
    }
    function armedInfo(entry, again) {
        return { label: "Acutis: " + entry.label, count: store.undo.length, before: entry.before, after: entry.after, project: entry.project, canRedo: true, redo: again };
    }

    /** { item, track, audio } do clipe, ou null. */
    function locate(seq, uid) {
        var kinds = [seq.videoTracks, seq.audioTracks];
        for (var k = 0; k < 2; k++) {
            for (var t = 0; t < trackCount(kinds[k]); t++) {
                var clips = kinds[k][t].clips;
                for (var c = 0; c < count(clips); c++) if (String(clips[c].nodeId) === uid) return { item: clips[c], track: t, audio: k === 1 };
            }
        }
        return null;
    }
    function findClip(seq, uid) {
        var hit = locate(seq, uid);
        return hit ? hit.item : null;
    }
    function findProp(clip, it) {
        var comps = clip.components;
        if (!comps) return null;
        var comp = it.comp < count(comps) && matchOf(comps[it.comp]) === it.match ? comps[it.comp] : null;
        if (!comp) {
            // Outro efeito entrou ou saiu: só vale se houver um único com esse nome
            for (var i = 0; i < count(comps); i++) {
                if (matchOf(comps[i]) !== it.match) continue;
                if (comp) return null;
                comp = comps[i];
            }
        }
        return comp ? propAt(comp, it.slot) : null;
    }
    function travel(from, to, side, force) {
        var seq = activeSequence();
        if (!seq) return fail("Nenhuma sequência ativa.");
        if (!from.length) return fail(side === "before" ? "Nada do Acutis para desfazer." : "Nada do Acutis para refazer.");
        var entry = from[from.length - 1];
        if (entry.seqId && entry.seqId !== sequenceId(seq)) {
            return fail("A última ação foi na sequência \"" + entry.seqName + "\". Volte para ela.", { retryable: true });
        }
        var found = {};
        var work = [];
        var i;
        for (i = 0; i < entry.items.length; i++) {
            var it = entry.items[i];
            if (it.op) { if (findClip(seq, it.uid)) work.push({ p: null, it: it }); continue; }
            if (found[it.uid] === undefined) found[it.uid] = findClip(seq, it.uid);
            var p = found[it.uid] ? findProp(found[it.uid], it) : null;
            if (!p) continue;
            if (!force && !isStill(p, it.live)) return fail("O clipe foi editado depois do Acutis. Desfaça essa edição no Premiere primeiro.", { changed: true, retryable: true });
            work.push({ p: p, it: it });
        }
        var start = markNow();
        from.pop();
        if (!work.length) return fail("O clipe dessa ação não está mais na sequência.", { discarded: true });
        // Curva do motor, efeito e mudança de lugar entram no histórico do Premiere: se nada veio depois, é ele que volta
        if (side === "before" && start && start.index === entry.after) rewind(entry.before);
        heavyLog = [];
        try {
            // A mudança de lugar vem antes na volta e depois na ida; as propriedades são relidas porque o desfazer do Premiere troca os objetos
            for (i = work.length - 1; i >= 0; i--) if (work[i].it.op && side === "before") runOp(seq, work[i].it, side);
            for (i = 0; i < work.length; i++) {
                var w = work[i].it;
                if (w.op) continue;
                var q = findProp(findClip(seq, w.uid) || {}, w);
                if (!q) continue;
                restore(q, w[side], w.unit);
                w.live = snapshot(q);
                w.heavy = heavyOf(q);
            }
            for (i = 0; i < work.length; i++) if (work[i].it.op && side === "after") runOp(seq, work[i].it, side);
        } finally { heavyLog = null; }
        if (side === "after") {
            var end = markNow();
            entry.before = start ? start.index : null;
            entry.after = end ? end.index : null;
        }
        to.push(entry);
        return ok({ label: entry.label, at: start ? start.index : null, token: entry.token, heavy: heavyList(entry), undo: store.undo.length, redo: store.redo.length, armed: side === "after" ? armedInfo(entry, true) : null });
    }
    /** Volta o histórico do Premiere até o número dado. Cada passo volta exatamente ao número anterior (regra 52). */
    function rewind(goal) {
        if (typeof goal !== "number") return;
        for (var n = 0; n < 40; n++) {
            var m = markNow();
            if (!m || m.index <= goal) return;
            qe.project.undo();
            var after = markNow();
            if (!after || after.index >= m.index) return;
        }
    }
    function undoLast(json) {
        try { return travel(store.undo, store.redo, "before", parse(json).force === true); } catch (e) { return fail(e.message); }
    }
    function redoLast(json) {
        try { return travel(store.redo, store.undo, "after", parse(json).force === true); } catch (e) { return fail(e.message); }
    }
    /** O Premiere já passou por cima desta ação: esquece sem mexer no clipe. */
    function dropLast() {
        store.undo.pop();
        store.redo.length = 0;
        return ok({ undo: store.undo.length });
    }

    // ------------------------------------------------------------ menos keyframes, com o Motor TTM
    // O painel calcula poucos keyframes com alças que passam por todos os quadros medidos. Aqui entram os keyframes; as alças, só o motor grava.

    function heavyOf(p) {
        for (var i = heavyLog ? heavyLog.length - 1 : -1; i >= 0; i--) if (heavyLog[i].p === p) return heavyLog[i].data;
        return null;
    }
    function heavyList(entry) {
        var out = [];
        for (var i = 0; i < entry.items.length; i++) {
            var it = entry.items[i];
            var n = it.heavy && it.live.keyed ? it.live.keys.length : 0;
            if (n < 4) continue;
            var marks = [];
            for (var m in it.heavy.fixed) { if (it.heavy.fixed.hasOwnProperty(m)) marks.push(Number(m)); }
            out.push({ id: i, keys: n, position: it.slot === (/Motion$/.test(it.match) ? 0 : 1), unit: it.unit, all: it.heavy.all, marks: marks });
        }
        return out;
    }
    function entryOf(token) {
        var lists = [store.undo, store.redo];
        for (var k = 0; k < 2; k++) {
            var last = lists[k].length ? lists[k][lists[k].length - 1] : null;
            if (last && last.token === token) return { entry: last, done: k === 0 };
        }
        throw new Error("Outra ação aconteceu no meio.");
    }
    function eachItem(o, ids, fn) {
        var seq = activeSequence();
        if (!seq || (o.entry.seqId && o.entry.seqId !== sequenceId(seq))) throw new Error("A sequência mudou.");
        for (var i = 0; i < ids.length; i++) {
            var it = o.entry.items[ids[i]];
            var hit = it && it.heavy ? locate(seq, it.uid) : null;
            var p = hit ? findProp(hit.item, it) : null;
            if (!p) throw new Error("O clipe mudou.");
            fn(it, p, hit, seq, i);
        }
    }
    /** jobs = [{ id, keys: [[ticks, valor]] }]. Troca os keyframes e devolve o endereço que o motor usa. */
    function nativePrepare(json) {
        try {
            var jobs = parse(json).jobs;
            var o = entryOf(parse(json).token);
            var ids = [];
            var targets = [];
            for (var i = 0; i < jobs.length; i++) ids.push(jobs[i].id);
            eachItem(o, ids, function (it, p, hit, seq, n) {
                var keys = [];
                for (var k = 0; k < jobs[n].keys.length; k++) keys.push({ k: jobs[n].keys[k][0], v: clean(jobs[n].keys[k][1]) });
                writeKeys(p, keys);
                var comps = hit.item.components;
                var ordinal = 0;
                var at = -1;
                for (var c = 0; c < count(comps) && at < 0; c++) {
                    if (matchOf(comps[c]) !== it.match) continue;
                    if (c === it.comp || (it.comp >= count(comps) || matchOf(comps[it.comp]) !== it.match)) at = c; else ordinal++;
                }
                var raw = p.getKeys();
                var ticks = [];
                for (var r = 0; r < raw.length; r++) ticks.push(String(raw[r].ticks));
                targets.push({
                    sequenceId: sequenceId(seq), trackIndex: hit.track, clipStart: String(hit.item.start.ticks), clipEnd: String(hit.item.end.ticks),
                    compMatch: it.match, compOrdinal: ordinal, paramIndex: it.slot, paramName: String(p.displayName || ""), keyTicks: ticks
                });
            });
            return ok({ targets: targets });
        } catch (e) { return fail(e.message); }
    }
    /** O motor gravou: confere todos os quadros e atualiza o histórico. */
    function nativeFinish(json) {
        try {
            var a = parse(json);
            var o = entryOf(a.token);
            var keys = {};
            var good = true;
            eachItem(o, a.ids, function (it, p) { good = good && follows(p, it.heavy, it.unit, 0.6); });
            if (!good) return fail("A curva com menos keyframes não ficou igual.");
            eachItem(o, a.ids, function (it, p, hit, seq, n) {
                it.live = snapshot(p);
                keys[a.ids[n]] = it.live.keys.length;
                if (!o.done) return;
                it.after = snapshot(p);
                it.after.data = it.heavy;
                var from = store.origin[it.uid + "/" + it.comp + "/" + it.match];
                if (from && it.slot === (/Motion$/.test(it.match) ? 0 : 1)) from.posAfter = it.live;
            });
            if (!o.done) return ok({ keys: keys, armed: null });
            var end = markNow();
            o.entry.after = end ? end.index : null;
            return ok({ keys: keys, armed: armedInfo(o.entry, a.redo === true) });
        } catch (e) { return fail(e.message); }
    }
    /** O motor não conseguiu: volta a versão com um keyframe por quadro. */
    function nativeRevert(json) {
        try {
            var a = parse(json);
            var o = entryOf(a.token);
            eachItem(o, a.ids, function (it, p) {
                writeCurve(p, it.heavy, it.unit);
                it.live = snapshot(p);
                if (o.done) it.after = it.live;
            });
            var end = markNow();
            if (o.done) o.entry.after = end ? end.index : null;
            return ok({ armed: o.done ? armedInfo(o.entry, a.redo === true) : null });
        } catch (e) { return fail(e.message); }
    }
    function sequenceNamed(name) {
        var list = app.project.sequences;
        for (var i = 0; i < (list.numSequences || count(list)); i++) if (String(list[i].name) === name) return true;
        return false;
    }
    /** Tira do projeto a importação temporária do motor, e só ela. */
    function motorUndoImport(json) {
        try {
            var name = String(parse(json).name || "");
            if (!/^TTM Motor [a-z0-9-]{6,60}$/.test(name) || !sequenceNamed(name)) return fail("Importação temporária não encontrada.");
            app.enableQE();
            qe.project.undo();
            if (!sequenceNamed(name)) return ok({});
            try { qe.project.redo(); } catch (eRedo) {}
            return fail("Outra ação aconteceu no Premiere ao mesmo tempo.");
        } catch (e) { return fail(e.message); }
    }
    function motorUndoStep() {
        try { app.enableQE(); qe.project.undo(); return ok({}); } catch (e) { return fail(e.message); }
    }

    // ------------------------------------------------------------ efeito e lugar na timeline

    var FLIPS = {
        x: { match: /Horizontal Flip/i, names: /^(horizontal flip|invers.o horizontal|invert(er|ido) horizontal.*|virar (na )?horizontal.*|volteo horizontal|voltear horizontal.*)$/i },
        y: { match: /Vertical Flip/i, names: /^(vertical flip|invers.o vertical|invert(er|ido) vertical.*|virar (na )?vertical.*|volteo vertical|voltear vertical.*)$/i }
    };
    function qeClip(seq, uid) {
        var hit = locate(seq, uid);
        app.enableQE();
        var track = hit ? qe.project.getActiveSequence().getVideoTrackAt(hit.track) : null;
        for (var i = 0; track && i < track.numItems; i++) {
            var it = track.getItemAt(i);
            if (it && it.type !== "Empty" && String(it.start.ticks) === String(hit.item.start.ticks)) return it;
        }
        throw new Error("não consegui acessar os efeitos.");
    }
    /** Põe ou tira o efeito de espelhar que fica logo depois do Motion. */
    function setFlip(seq, uid, axis, on) {
        var f = FLIPS[axis];
        var clip = findClip(seq, uid);
        var before = count(clip.components);
        if (on) {
            app.enableQE();
            var list = qe.project.getVideoEffectList();
            var name = "";
            for (var i = 0; i < list.length && !name; i++) if (f.names.test(String(list[i]))) name = String(list[i]);
            var fx = name ? qe.project.getVideoEffectByName(name) : null;
            if (!fx) throw new Error("não achei o efeito de espelhar do Premiere.");
            qeClip(seq, uid).addVideoEffect(fx);
        } else {
            var at = -1;
            for (var c = 0; c < before && at < 0; c++) if (f.match.test(matchOf(clip.components[c]))) at = c;
            if (at < 0) return;
            qeClip(seq, uid).getComponentAt(at).remove();
        }
        if (count(findClip(seq, uid).components) !== before + (on ? 1 : -1)) throw new Error("o Premiere não " + (on ? "aplicou" : "tirou") + " o efeito de espelhar.");
    }
    function hasFlip(seq, uid, axis) {
        var comps = findClip(seq, uid).components;
        for (var c = 0; c < count(comps); c++) if (FLIPS[axis].match.test(matchOf(comps[c]))) return true;
        return false;
    }

    /**
     * Leva o clipe para outro instante. A documentação não deixa claro se move() soma o tempo ou vai direto a ele:
     * tenta somar, confere, e se o clipe foi parar no próprio valor pedido passa a usar o tempo direto.
     */
    function placeAt(seq, uid, target) {
        var c = findClip(seq, uid);
        var from = ticksOf(c.start);
        var length = ticksOf(c.end) - from;
        var inT = ticksOf(c.inPoint);
        var mark = markNow();
        function near(a, b) { return Math.abs(a - b) < 1000; }
        function at(when) {
            var now = findClip(seq, uid);
            return Boolean(now) && near(ticksOf(now.start), when) && near(ticksOf(now.end) - ticksOf(now.start), length) && near(ticksOf(now.inPoint), inT);
        }
        if (from === target) return;
        if (!store.moveDirect) {
            c.move(timeAt(target - from));
            if (at(target)) return;
            if (at(target - from)) {
                store.moveDirect = true;
                if (mark) rewind(mark.index); // devolve também o que estivesse nesse lugar
            }
        }
        if (store.moveDirect) {
            findClip(seq, uid).move(timeAt(target));
            if (at(target)) return;
        }
        if (!at(from) && mark) rewind(mark.index);
        throw new Error(at(from) ? "o Premiere não moveu o clipe." : "o Premiere moveu o clipe para o lugar errado. Use Ctrl+Z.");
    }
    function runOp(seq, it, side) {
        if (it.op === "move") return placeAt(seq, it.uid, it[side]);
        if (hasFlip(seq, it.uid, it.axis) !== it[side]) setFlip(seq, it.uid, it.axis, it[side]);
        return undefined;
    }

    // ------------------------------------------------------------ anchor point

    function driversOf(stage) {
        var out = [];
        var list = [stage.uniform, stage.scale, stage.width, stage.rot, stage.skew, stage.axis];
        for (var i = 0; i < list.length; i++) if (isKeyed(list[i])) out.push(list[i]);
        return out;
    }
    function signature(stage) {
        var list = [stage.uniform, stage.scale, stage.width, stage.rot, stage.skew, stage.axis];
        var out = [];
        for (var i = 0; i < list.length; i++) {
            if (!list[i]) continue;
            var s = snapshot(list[i]);
            out.push(s.keyed ? JSON.stringify([s.keys, s.mids]) : String(s.value));
        }
        return out.join("|");
    }

    /**
     * Quem testa vários pontos seguidos parte sempre da animação original, e não do resultado do clique anterior.
     * Sem isto os keyframes de compensação se acumulariam e "Partir do novo ponto" não teria efeito depois de "Manter igual".
     */
    function backToOrigin(clip, stage, rec) {
        var key = clip.uid + "/" + stage.index + "/" + stage.match;
        var o = store.origin[key];
        if (!o) return key;
        if (isStill(stage.pos, o.posAfter) && isStill(stage.anchor, o.anchorAfter) && signature(stage) === o.signature) {
            rec.touch(stage, "pos");
            rec.touch(stage, "anchor");
            restore(stage.pos, o.pos, unitsOf(clip, stage, "pos"));
            restore(stage.anchor, o.anchor, unitsOf(clip, stage, "anchor"));
        } else delete store.origin[key];
        return key;
    }

    /** Position que mantém a imagem igual em todos os quadros quando o anchor anda d (px). */
    function compensate(clip, stage, d, rec) {
        var unit = unitsOf(clip, stage, "pos");
        var before = rec.touch(stage, "pos");
        var drivers = driversOf(stage);
        var marks = [];
        var seen = {};
        var i;
        function add(list) { for (var n = 0; n < list.length; n++) if (!seen[list[n]]) { seen[list[n]] = true; marks.push(list[n]); } }
        for (i = 0; i < drivers.length; i++) add(keyTicks(drivers[i]));
        marks.sort(function (a, b) { return a - b; });
        function offset(t) {
            var v = apply(linear(stage, t), d);
            return [v[0] / unit[0], v[1] / unit[1]];
        }
        var fixed = offset(marks.length ? marks[0] : clip.now);
        var moves = marks.length > 1 && measureMoves(marks, fixed, unit, offset);
        if (!moves) {
            mapValues(clip, stage.pos, before, unit, function (v) { return [v[0] + fixed[0], v[1] + fixed[1]]; });
            return 0;
        }
        add(keyTicks(stage.pos));
        marks.sort(function (a, b) { return a - b; });
        var originals = [];
        var data = measure(clip, marks, unit, function (t) {
            var p = valueAt(stage.pos, t);
            var o = offset(t);
            return [p[0] + o[0], p[1] + o[1]];
        });
        if (before.keyed) {
            for (i = 0; i < data.all.length; i++) originals.push({ k: data.all[i].k, v: valueAt(stage.pos, data.all[i].k) });
            before.data = { all: originals, fixed: data.fixed };
        }
        writeCurve(stage.pos, data, unit);
        return keyTicks(stage.pos).length;
    }
    function measureMoves(marks, fixed, unit, offset) {
        for (var i = 0; i < marks.length; i++) {
            if (distance(offset(marks[i]), fixed, unit) > 0.02) return true;
            for (var q = 0; i < marks.length - 1 && q < PROBES.length; q++) if (distance(offset(marks[i] + (marks[i + 1] - marks[i]) * PROBES[q]), fixed, unit) > 0.02) return true;
        }
        return false;
    }

    function groupBox(clips, o) {
        var r = null;
        for (var i = 0; i < clips.length; i++) {
            if (!clips[i].motion) continue;
            var b = sequenceBox(clips[i], referenceTicks(clips[i]), o);
            r = r ? [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])] : b;
        }
        return r;
    }

    /**
     * fx, fy: 0 a 1 dentro da caixa escolhida. target: both | motion | transform. reference: clip | group | frame.
     * mode: keep = a animação continua idêntica; pivot = zoom e giro passam a sair do novo ponto; raw = só o anchor, sem compensar.
     */
    function moveAnchor(json) {
        try {
            var o = parse(json);
            var fx = Number(o.fx);
            var fy = Number(o.fy);
            if (!isFinite(fx) || !isFinite(fy) || Math.abs(fx) > 20 || Math.abs(fy) > 20) return fail("Ponto inválido.");
            var seq = activeSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = selectedClips(seq);
            if (!clips.length) return fail("Selecione um ou mais clipes de vídeo na timeline.");
            var target = o.target || "both";
            var area = o.reference === "group" ? groupBox(clips, o) : (o.reference === "frame" ? [0, 0, clips[0].seqW, clips[0].seqH] : null);
            var goal = area ? [area[0] + (area[2] - area[0]) * fx, area[1] + (area[3] - area[1]) * fy] : null;
            return perform(seq, clips, "Anchor point", function (clip, rec) {
                if (target === "transform" && !clip.transforms.length) return { skip: "não tem o efeito Transform." };
                var stages = [];
                var i;
                for (i = 0; i < clip.steps.length; i++) if (clip.steps[i].kind === "transform" && target !== "motion") stages.push(clip.steps[i]);
                if (target !== "transform") stages.push(clip.motion);
                var keys = [];
                for (i = 0; i < stages.length; i++) keys.push(backToOrigin(clip, stages[i], rec));
                var ref = referenceTicks(clip);
                var boxes = visibleBoxes(clip, ref, o);
                var points = {};
                if (goal) {
                    var q = backward(clip, clip.motion, ref, goal);
                    points.motion = q;
                    for (i = clip.steps.length - 1; i >= 0; i--) {
                        var s = clip.steps[i];
                        if (s.kind === "transform") { q = backward(clip, s, ref, q); points[i] = q; }
                        else if (s.kind === "flip") q = s.x ? [clip.w - q[0], q[1]] : [q[0], clip.h - q[1]];
                    }
                } else {
                    var inside = function (b) { return [b[0] + (b[2] - b[0]) * fx, b[1] + (b[3] - b[1]) * fy]; };
                    points.motion = inside(boxes.motion);
                    for (i = 0; i < clip.steps.length; i++) points[i] = inside(boxes.before[i]);
                }
                // Todas as contas antes da primeira gravação
                var jobs = [];
                for (i = 0; i < stages.length; i++) {
                    var where = clip.motion;
                    for (var n = 0; n < clip.steps.length; n++) if (clip.steps[n] === stages[i]) where = n;
                    var p = where === clip.motion ? points.motion : points[where];
                    var a = pointPx(clip, stages[i], "anchor", ref);
                    jobs.push({ stage: stages[i], d: [p[0] - a[0], p[1] - a[1]], fixed: null });
                    if (o.mode === "pivot") jobs[i].fixed = apply(linear(stages[i], ref), jobs[i].d);
                }
                var baked = 0;
                for (i = 0; i < jobs.length; i++) baked += shiftAnchor(clip, jobs[i], keys[i], rec, o.mode);
                return { baked: baked };
            });
        } catch (e) { return fail(e.message); }
    }
    function shiftAnchor(clip, job, key, rec, mode) {
        var stage = job.stage;
        var d = job.d;
        var baked = 0;
        if (Math.abs(d[0]) < 0.0005 && Math.abs(d[1]) < 0.0005) return 0;
        var u = unitsOf(clip, stage, "anchor");
        var posBefore = rec.touch(stage, "pos");
        var anchorBefore = rec.touch(stage, "anchor");
        var original = { pos: snapshot(stage.pos), anchor: snapshot(stage.anchor) };
        if (mode === "pivot") {
            var up = unitsOf(clip, stage, "pos");
            mapValues(clip, stage.pos, original.pos, up, function (v) { return [v[0] + job.fixed[0] / up[0], v[1] + job.fixed[1] / up[1]]; });
            if (original.pos.data) posBefore.data = original.pos.data;
        } else if (mode !== "raw") {
            baked = compensate(clip, stage, d, { touch: function () { return original.pos; } });
            if (original.pos.data && !posBefore.data) posBefore.data = original.pos.data;
        }
        mapValues(clip, stage.anchor, original.anchor, u, function (v) { return [v[0] + d[0] / u[0], v[1] + d[1] / u[1]]; });
        if (original.anchor.data) anchorBefore.data = original.anchor.data;
        if (baked && !original.pos.keyed) {
            store.origin[key] = { pos: original.pos, anchor: original.anchor, posAfter: snapshot(stage.pos), anchorAfter: snapshot(stage.anchor), signature: signature(stage) };
        }
        return baked;
    }

    // ------------------------------------------------------------ atalhos de posição, tamanho e giro

    /** Anda com a Position inteira: a animação vai junto. */
    function nudge(clip, rec, dx, dy) {
        if (Math.abs(dx) < 0.0005 && Math.abs(dy) < 0.0005) return;
        mapValues(clip, clip.motion.pos, rec.touch(clip.motion, "pos"), [clip.seqW, clip.seqH], function (v) { return [v[0] + dx / clip.seqW, v[1] + dy / clip.seqH]; });
    }
    function start(json) {
        var o = parse(json);
        var seq = activeSequence();
        if (!seq) throw new Error("Nenhuma sequência ativa.");
        var clips = selectedClips(seq);
        if (!clips.length) throw new Error("Selecione um ou mais clipes de vídeo na timeline.");
        var margin = Math.max(0, Math.min(45, Number(o.margin) || 0)) / 100;
        var w = clips[0].seqW;
        var h = clips[0].seqH;
        return { o: o, seq: seq, clips: clips, frame: [w * margin, h * margin, w * (1 - margin), h * (1 - margin)] };
    }

    /** side: left | hcenter | right | top | vcenter | bottom | center. reference: frame | group. */
    function align(json) {
        try {
            var c = start(json);
            var side = String(c.o.side);
            if (!/^(left|hcenter|right|top|vcenter|bottom|center)$/.test(side)) return fail("Alinhamento inválido.");
            if (c.o.reference === "group" && c.clips.length < 2) return fail("Selecione 2 ou mais clipes para alinhar entre eles.");
            var area = c.o.reference === "group" ? groupBox(c.clips, c.o) : c.frame;
            return perform(c.seq, c.clips, "Alinhar", function (clip, rec) {
                var b = sequenceBox(clip, referenceTicks(clip), c.o);
                var dx = 0;
                var dy = 0;
                if (side === "left") dx = area[0] - b[0];
                if (side === "right") dx = area[2] - b[2];
                if (side === "hcenter" || side === "center") dx = (area[0] + area[2] - b[0] - b[2]) / 2;
                if (side === "top") dy = area[1] - b[1];
                if (side === "bottom") dy = area[3] - b[3];
                if (side === "vcenter" || side === "center") dy = (area[1] + area[3] - b[1] - b[3]) / 2;
                nudge(clip, rec, dx, dy);
            });
        } catch (e) { return fail(e.message); }
    }

    /** axis: x | y. gap em px; sem gap, os clipes das pontas ficam parados e o espaço entre todos fica igual. */
    function distribute(json) {
        try {
            var c = start(json);
            var i = c.o.axis === "y" ? 1 : 0;
            var hasGap = c.o.gap !== null && c.o.gap !== undefined && c.o.gap !== "" && isFinite(Number(c.o.gap));
            if (c.clips.length < (hasGap ? 2 : 3)) return fail(hasGap ? "Selecione 2 ou mais clipes." : "Selecione 3 ou mais clipes, ou escolha um espaço em pixels.");
            var rows = [];
            var total = 0;
            var n;
            for (n = 0; n < c.clips.length; n++) {
                if (!c.clips[n].motion) continue;
                var b = sequenceBox(c.clips[n], referenceTicks(c.clips[n]), c.o);
                rows.push({ uid: c.clips[n].uid, a: b[i], size: b[i + 2] - b[i], mid: (b[i] + b[i + 2]) / 2 });
                total += b[i + 2] - b[i];
            }
            rows.sort(function (x, y) { return x.mid - y.mid; });
            var last = rows[rows.length - 1];
            var gap = hasGap ? Number(c.o.gap) : (last.a + last.size - rows[0].a - total) / (rows.length - 1);
            var at = rows[0].a;
            var move = {};
            for (n = 0; n < rows.length; n++) { move[rows[n].uid] = at - rows[n].a; at += rows[n].size + gap; }
            return perform(c.seq, c.clips, "Distribuir", function (clip, rec) {
                nudge(clip, rec, i ? 0 : move[clip.uid], i ? move[clip.uid] : 0);
            });
        } catch (e) { return fail(e.message); }
    }

    var MAX_SCALE = 10000; // o Premiere não passa de 10000%
    /** Quanto dá para multiplicar a Escala sem passar do limite. */
    function allowed(clip, k, ref) {
        var m = clip.motion;
        var top = 0;
        function see(p) {
            if (!isKeyed(p)) { top = Math.max(top, Number(p.getValue())); return; }
            var ks = keyTicks(p);
            for (var i = 0; i < ks.length; i++) top = Math.max(top, Number(valueAt(p, ks[i])));
        }
        see(m.scale);
        if (isKeyed(m.uniform) || !boolAt(m.uniform, ref, true)) see(m.width);
        if (top * k <= MAX_SCALE || !(top > 0)) return k;
        clip.limited = true;
        return MAX_SCALE / top;
    }
    function multiplyScale(clip, rec, k, ref) {
        var m = clip.motion;
        function by(which) {
            mapValues(clip, m[which], rec.touch(m, which), [10, 10], function (v) { return Math.max(0, Math.min(MAX_SCALE, v * k)); });
        }
        by("scale");
        if (isKeyed(m.uniform) || !boolAt(m.uniform, ref, true)) by("width");
    }

    /** kind: fit = cabe inteiro; fill = cobre o quadro. A animação de escala é multiplicada, não apagada. */
    function frameClip(json) {
        try {
            var c = start(json);
            var fill = c.o.kind === "fill";
            var W = c.frame[2] - c.frame[0];
            var H = c.frame[3] - c.frame[1];
            return perform(c.seq, c.clips, fill ? "Preencher o quadro" : "Caber no quadro", function (clip, rec) {
                var ref = referenceTicks(clip);
                var box = visibleBoxes(clip, ref, c.o).motion;
                var out = boxAround(clip, clip.motion, ref, box);
                var k = Math.min(W / (out[2] - out[0]), H / (out[3] - out[1]));
                if (fill) {
                    // Girado, a caixa de fora não basta: o quadro precisa caber dentro do retângulo inclinado
                    var m = linear(clip.motion, ref);
                    var w = Math.sqrt(m[0] * m[0] + m[2] * m[2]) * (box[2] - box[0]);
                    var h = Math.sqrt(m[1] * m[1] + m[3] * m[3]) * (box[3] - box[1]);
                    var r = numberAt(clip.motion.rot, ref, 0) * Math.PI / 180;
                    var cs = Math.abs(Math.cos(r));
                    var sn = Math.abs(Math.sin(r));
                    k = Math.max((W * cs + H * sn) / w, (W * sn + H * cs) / h);
                }
                if (!isFinite(k) || k <= 0) return { skip: "o clipe está com escala 0 neste ponto." };
                k = allowed(clip, k, ref);
                var p = pointPx(clip, clip.motion, "pos", ref);
                var mid = [(out[0] + out[2]) / 2, (out[1] + out[3]) / 2];
                multiplyScale(clip, rec, k, ref);
                nudge(clip, rec, (c.frame[0] + c.frame[2]) / 2 - p[0] - (mid[0] - p[0]) * k, (c.frame[1] + c.frame[3]) / 2 - p[1] - (mid[1] - p[1]) * k);
                return undefined;
            });
        } catch (e) { return fail(e.message); }
    }

    /** Gira sem sair do lugar, mesmo com o anchor em um canto. */
    function rotate(json) {
        try {
            var c = start(json);
            var deg = Number(c.o.degrees);
            if (!isFinite(deg) || Math.abs(deg) > 3600) return fail("Ângulo inválido.");
            return perform(c.seq, c.clips, "Girar " + deg + "°", function (clip, rec) {
                var ref = referenceTicks(clip);
                var b = visibleBoxes(clip, ref, c.o).motion;
                var mid = forward(clip, clip.motion, ref, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
                var p = pointPx(clip, clip.motion, "pos", ref);
                var v = [mid[0] - p[0], mid[1] - p[1]];
                var r = apply(rotation(deg), v);
                mapValues(clip, clip.motion.rot, rec.touch(clip.motion, "rot"), [10, 10], function (a) { return a + deg; });
                nudge(clip, rec, v[0] - r[0], v[1] - r[1]);
            });
        } catch (e) { return fail(e.message); }
    }

    /** what: position | scale | rotation | all. Com keyframes, só apaga depois do segundo clique (force). */
    function reset(json) {
        try {
            var c = start(json);
            var what = String(c.o.what);
            if (!/^(position|scale|rotation|all)$/.test(what)) return fail("Opção inválida.");
            var list = [];
            if (what === "position" || what === "all") list.push(["pos", [0.5, 0.5]]);
            if (what === "scale" || what === "all") list.push(["uniform", true], ["scale", 100], ["width", 100]);
            if (what === "rotation" || what === "all") list.push(["rot", 0]);
            if (what === "all") list.push(["anchor", [0.5, 0.5]]);
            var animated = 0;
            var i;
            var n;
            for (i = 0; i < c.clips.length; i++) {
                var has = false;
                for (n = 0; n < list.length; n++) has = has || Boolean(c.clips[i].motion && isKeyed(c.clips[i].motion[list[n][0]]));
                if (has) animated++;
            }
            if (animated && c.o.force !== true) return fail(animated === 1 ? "1 clipe tem animação, que será apagada." : animated + " clipes têm animação, que será apagada.", { confirm: true });
            return perform(c.seq, c.clips, "Zerar", function (clip, rec) {
                for (var q = 0; q < list.length; q++) {
                    var p = clip.motion[list[q][0]];
                    if (!p) continue;
                    rec.touch(clip.motion, list[q][0]);
                    setStatic(p, list[q][1]);
                }
            }, true);
        } catch (e) { return fail(e.message); }
    }
    function hasSmoothKeys(snap) {
        var t = typesOf(snap);
        for (var i = 0; i < t.length; i++) if (t[i] === 5) return true;
        return false;
    }
    /** Antes de apagar uma curva suave, guarda a cópia medida: é ela que o desfazer usa se as alças não voltarem. */
    function keepShape(clip, p, snap, unit) {
        var marks = [];
        for (var i = 0; i < snap.keys.length; i++) marks.push(snap.keys[i].k);
        snap.data = measure(clip, marks, unit, function (t) { return valueAt(p, t); });
    }

    // ------------------------------------------------------------ copiar e colar

    function copyAnchor(json) {
        try {
            var c = start(json);
            var clip = c.clips[0];
            if (!clip.motion) return fail("Este clipe não tem Motion.");
            var ref = referenceTicks(clip);
            var b = visibleBoxes(clip, ref, c.o).motion;
            var a = pointPx(clip, clip.motion, "anchor", ref);
            store.anchorCopy = { fx: (a[0] - b[0]) / (b[2] - b[0]), fy: (a[1] - b[1]) / (b[3] - b[1]), name: clip.name };
            return ok({ name: clip.name, done: 1, total: 1 });
        } catch (e) { return fail(e.message); }
    }
    function pasteAnchor(json) {
        try {
            if (!store.anchorCopy) return fail("Copie primeiro o anchor de um clipe.");
            var o = parse(json);
            o.fx = store.anchorCopy.fx;
            o.fy = store.anchorCopy.fy;
            o.reference = "clip";
            return moveAnchor(JSON.stringify(o));
        } catch (e) { return fail(e.message); }
    }

    var MOTION_PARTS = ["pos", "uniform", "scale", "width", "rot", "anchor"];
    function partUnit(clip, which) { return which === "pos" || which === "anchor" ? unitsOf(clip, clip.motion, which) : [10, 10]; }
    /** Guarda Position, Scale, Rotation e Anchor. O tempo dos keyframes fica em quadros contados do começo do clipe. */
    function copyMotion(json) {
        try {
            var clip = start(json).clips[0];
            if (!clip.motion) return fail("Este clipe não tem Motion.");
            var parts = {};
            var animated = false;
            for (var i = 0; i < MOTION_PARTS.length; i++) {
                var which = MOTION_PARTS[i];
                var p = clip.motion[which];
                if (!p) continue;
                if (!isKeyed(p) || which === "uniform") { parts[which] = { v: valueAt(p, clip.now) }; continue; }
                animated = true;
                var data = measure(clip, keyTicks(p), partUnit(clip, which), (function (prop) { return function (t) { return valueAt(prop, t); }; })(p));
                var frames = [];
                for (var n = 0; n < data.all.length; n++) frames.push({ f: Math.round(clip.dir * (data.all[n].k - clip.inT) / clip.step), v: data.all[n].v, fixed: data.fixed[n] === true });
                parts[which] = { frames: frames, dir: clip.dir };
            }
            store.motionCopy = { name: clip.name, parts: parts };
            return ok({ name: clip.name, animated: animated, done: 1, total: 1 });
        } catch (e) { return fail(e.message); }
    }
    function pasteMotion(json) {
        try {
            var copy = store.motionCopy;
            if (!copy) return fail("Copie primeiro o movimento de um clipe.");
            var c = start(json);
            return perform(c.seq, c.clips, "Colar movimento", function (clip, rec) {
                for (var i = 0; i < MOTION_PARTS.length; i++) {
                    var which = MOTION_PARTS[i];
                    var part = copy.parts[which];
                    var p = clip.motion[which];
                    if (!part || !p) continue;
                    rec.touch(clip.motion, which);
                    if (!part.frames) { setStatic(p, part.v); continue; }
                    var data = { all: [], fixed: {} };
                    for (var n = 0; n < part.frames.length; n++) {
                        // Sentidos diferentes: o último keyframe de um é o primeiro do outro
                        var from = part.frames[part.dir === clip.dir ? n : part.frames.length - 1 - n];
                        var k = clip.inT + clip.dir * from.f * clip.step;
                        if (k < 0 || (data.all.length && k <= data.all[data.all.length - 1].k)) continue;
                        if (from.fixed) data.fixed[data.all.length] = true;
                        data.all.push({ k: k, v: from.v });
                    }
                    if (data.all.length < 2) { setStatic(p, part.frames[part.frames.length - 1].v); continue; }
                    data.fixed[0] = data.fixed[data.all.length - 1] = true;
                    writeCurve(p, data, partUnit(clip, which));
                }
            });
        } catch (e) { return fail(e.message); }
    }

    // ------------------------------------------------------------ espelhar, tela dividida e escalonar

    /** axis: x | y. Espelha sem sair do lugar, mesmo com Crop ou com a imagem fora do centro do quadro. */
    function flip(json) {
        try {
            var c = start(json);
            var y = c.o.axis === "y";
            var axis = y ? "y" : "x";
            return perform(c.seq, c.clips, y ? "Espelhar na vertical" : "Espelhar na horizontal", function (clip, rec) {
                var m = clip.motion;
                var a = m[y ? "cropT" : "cropL"];
                var b = m[y ? "cropB" : "cropR"];
                if (isKeyed(a) || isKeyed(b)) return { skip: "o Crop tem animação." };
                var box = visibleBoxes(clip, referenceTicks(clip), { useCrop: true, nest: c.o.nest, boxes: c.o.boxes }).motion;
                var d = y ? [0, box[1] + box[3] - clip.h] : [box[0] + box[2] - clip.w, 0];
                var baked = Math.abs(d[0]) + Math.abs(d[1]) > 0.01 ? compensate(clip, m, d, rec) : 0;
                if (a && b && Number(a.getValue()) !== Number(b.getValue())) {
                    rec.touch(m, y ? "cropT" : "cropL");
                    rec.touch(m, y ? "cropB" : "cropR");
                    var keep = Number(a.getValue());
                    a.setValue(Number(b.getValue()), true);
                    b.setValue(keep, true);
                }
                // Já espelhado pelo último efeito do clipe: tirar é o mesmo que espelhar de novo
                var last = clip.steps[clip.steps.length - 1];
                var on = !(last && last.kind === "flip" && last.x === !y && flipCount(clip, !y) === 1);
                rec.did({ op: "flip", axis: axis, before: !on, after: on });
                setFlip(c.seq, clip.uid, axis, on);
                return { baked: baked };
            });
        } catch (e) { return fail(e.message); }
    }
    function flipCount(clip, x) {
        var n = 0;
        for (var i = 0; i < clip.steps.length; i++) if (clip.steps[i].kind === "flip" && clip.steps[i].x === x) n++;
        return n;
    }

    /** Da trilha de baixo para a de cima; na mesma trilha, por tempo. */
    function inTrackOrder(seq, clips, reverse) {
        var rows = [];
        for (var i = 0; i < clips.length; i++) {
            var hit = locate(seq, clips[i].uid);
            if (hit) rows.push({ clip: clips[i], track: hit.track, at: clips[i].from });
        }
        rows.sort(function (a, b) { return (reverse ? b.track - a.track : a.track - b.track) || a.at - b.at; });
        var out = [];
        for (i = 0; i < rows.length; i++) out.push(rows[i].clip);
        return out;
    }

    var CROPS = ["cropL", "cropT", "cropR", "cropB"];
    /** cells = [[x, y, largura, altura]] de 0 a 1, na ordem das trilhas. Cada clipe preenche a sua parte e o que sobra é cortado no Crop do Motion. */
    function splitScreen(json) {
        try {
            var c = start(json);
            var cells = c.o.cells;
            var gap = Math.max(0, Math.min(400, Number(c.o.gap) || 0));
            if (!isArray(cells) || !cells.length) return fail("Modelo inválido.");
            var clips = inTrackOrder(c.seq, c.clips, false);
            if (clips.length > cells.length) return fail("Este modelo tem " + cells.length + " partes, e há " + clips.length + " clipes selecionados.");
            var W = clips[0].seqW;
            var H = clips[0].seqH;
            for (var g = 0; g < clips.length; g++) {
                if (cells[g][2] * W - gap < 8 || cells[g][3] * H - gap < 8) return fail("O espaço de " + gap + " px não cabe nesta sequência de " + Math.round(W) + " x " + Math.round(H) + ". Diminua o espaço.");
            }
            return perform(c.seq, clips, "Tela dividida", function (clip, rec, index) {
                var m = clip.motion;
                var i;
                for (i = 0; i < 4; i++) {
                    if (!m[CROPS[i]]) return { skip: "esta versão do Premiere não tem Crop no Motion." };
                    if (isKeyed(m[CROPS[i]])) return { skip: "o Crop tem animação." };
                }
                var ref = referenceTicks(clip);
                var turn = Math.abs(numberAt(m.rot, ref, 0) % 90);
                if (Math.min(turn, 90 - turn) > 0.01) return { skip: "está inclinado. Zere a rotação antes." };
                // Trocar de modelo não acumula cortes: parte do Crop que o clipe tinha antes da tela dividida
                var known = store.layout[clip.uid];
                var base = [];
                for (i = 0; i < 4; i++) base.push(Number(m[CROPS[i]].getValue()));
                if (known && distance(known.set.slice(0, 2), base.slice(0, 2), [1, 1]) < 0.01 && distance(known.set.slice(2), base.slice(2), [1, 1]) < 0.01) base = known.base;
                for (i = 0; i < 4; i++) { rec.touch(m, CROPS[i]); m[CROPS[i]].setValue(base[i], true); }
                if (driversOf(m).length || isKeyed(m.pos)) warn(clip, "cell-anim");
                var e = cells[index];
                var cell = [e[0] * W + (e[0] > 0.001 ? gap / 2 : 0), e[1] * H + (e[1] > 0.001 ? gap / 2 : 0), (e[0] + e[2]) * W - (e[0] + e[2] < 0.999 ? gap / 2 : 0), (e[1] + e[3]) * H - (e[1] + e[3] < 0.999 ? gap / 2 : 0)];
                var box = visibleBoxes(clip, ref, { useCrop: true, nest: c.o.nest, boxes: c.o.boxes }).motion;
                var out = boxAround(clip, m, ref, box);
                var k = Math.max((cell[2] - cell[0]) / (out[2] - out[0]), (cell[3] - cell[1]) / (out[3] - out[1]));
                if (!isFinite(k) || k <= 0) return { skip: "o clipe está com escala 0 neste ponto." };
                k = allowed(clip, k, ref);
                var p = pointPx(clip, m, "pos", ref);
                var mid = [(out[0] + out[2]) / 2, (out[1] + out[3]) / 2];
                multiplyScale(clip, rec, k, ref);
                nudge(clip, rec, (cell[0] + cell[2]) / 2 - p[0] - (mid[0] - p[0]) * k, (cell[1] + cell[3]) / 2 - p[1] - (mid[1] - p[1]) * k);
                var q1 = backward(clip, m, ref, [cell[0], cell[1]]);
                var q2 = backward(clip, m, ref, [cell[2], cell[3]]);
                var cut = meet([Math.min(q1[0], q2[0]), Math.min(q1[1], q2[1]), Math.max(q1[0], q2[0]), Math.max(q1[1], q2[1])], box) || box;
                var set = [cut[0] / clip.w * 100, cut[1] / clip.h * 100, (1 - cut[2] / clip.w) * 100, (1 - cut[3] / clip.h) * 100];
                for (i = 0; i < 4; i++) {
                    // Crop que já existia vale mais do que a área medida dentro da nest ou do PNG
                    set[i] = Math.max(0, Math.min(100, set[i]));
                    m[CROPS[i]].setValue(set[i], true);
                }
                store.layout[clip.uid] = { base: base, set: set };
                return undefined;
            });
        } catch (e) { return fail(e.message); }
    }

    /** Cada clipe começa alguns quadros depois do anterior. frames = 0: todos começam juntos. O som vinculado vai junto. */
    function stagger(json) {
        try {
            var c = start(json);
            var frames = Math.round(Number(c.o.frames));
            if (!isFinite(frames) || frames < 0 || frames > 3000) return fail("Escolha de 0 a 3000 quadros.");
            if (c.clips.length < 2) return fail("Selecione 2 ou mais clipes.");
            var clips = inTrackOrder(c.seq, c.clips, c.o.reverse === true);
            var first = clips[0].from;
            var i;
            for (i = 1; i < clips.length; i++) first = Math.min(first, clips[i].from);
            var plan = {};
            for (i = 0; i < clips.length; i++) {
                var shift = first + i * frames * clips[i].frame - clips[i].from;
                plan[clips[i].uid] = shift;
                var linked = null;
                try { linked = clips[i].item.getLinkedItems(); } catch (eL) {}
                for (var n = 0; linked && n < count(linked); n++) {
                    var id = String(linked[n].nodeId);
                    var hit = locate(c.seq, id);
                    if (hit && hit.audio && ticksOf(hit.item.start) === clips[i].from) { plan[id] = shift; clips[i].sound = (clips[i].sound || []).concat([id]); }
                }
            }
            var clash = overlaps(c.seq, plan);
            if (clash) return fail("\"" + clash + "\" bateria em outro clipe da mesma trilha. Deixe cada clipe em uma trilha.");
            // Quem recua anda do primeiro para o último, e quem avança do último para o primeiro: ninguém passa por cima do vizinho
            clips.sort(function (a, b) {
                var fa = plan[a.uid] > 0;
                var fb = plan[b.uid] > 0;
                if (fa !== fb) return fa ? 1 : -1;
                return fa ? b.from - a.from : a.from - b.from;
            });
            return perform(c.seq, clips, "Escalonar", function (clip, rec) {
                var list = [clip.uid].concat(clip.sound || []);
                for (var s = 0; s < list.length; s++) {
                    var to = clip.from + plan[clip.uid];
                    if (ticksOf(findClip(c.seq, list[s]).start) === to) continue; // o Premiere já levou o som junto
                    rec.did({ op: "move", uid: list[s], before: clip.from, after: to });
                    placeAt(c.seq, list[s], to);
                }
            }, true);
        } catch (e) { return fail(e.message); }
    }
    /** Nome do clipe que ficaria por cima de outro, ou "". */
    function overlaps(seq, plan) {
        var kinds = [seq.videoTracks, seq.audioTracks];
        for (var k = 0; k < 2; k++) {
            for (var t = 0; t < trackCount(kinds[k]); t++) {
                var clips = kinds[k][t].clips;
                var rows = [];
                for (var i = 0; i < count(clips); i++) {
                    var id = String(clips[i].nodeId);
                    var by = plan[id] || 0;
                    rows.push({ a: ticksOf(clips[i].start) + by, b: ticksOf(clips[i].end) + by, mine: plan[id] !== undefined, name: String(clips[i].name) });
                }
                rows.sort(function (x, y) { return x.a - y.a; });
                for (i = 1; i < rows.length; i++) if (rows[i].a < rows[i - 1].b - 1000 && (rows[i].mine || rows[i - 1].mine)) return rows[i].mine ? rows[i].name : rows[i - 1].name;
            }
        }
        return "";
    }

    // ------------------------------------------------------------ informação para o painel

    /** PNGs da seleção, inclusive os que estão dentro de nests: o painel mede a parte transparente de cada um. */
    function addStill(clip, o, out) {
        if (clip.inner) {
            if (o.nest === false || clip.depth >= MAX_NEST || !clip.motion || clip.budget.left <= 0) return;
            var list = nestClips(clip, referenceTicks(clip));
            for (var i = 0; i < list.length; i++) addStill(list[i], o, out);
            return;
        }
        try {
            var path = String(clip.item.projectItem.getMediaPath() || "");
            if (/\.(png|webp)$/i.test(path)) out.push({ id: String(clip.item.projectItem.nodeId), path: path });
        } catch (e) {}
    }

    function selectionInfo(json) {
        try {
            var o = parse(json);
            var seq = activeSequence();
            var out = { sequence: seq ? String(seq.name || "") : "", count: 0, clips: [], stills: [], undo: store.undo.length, redo: store.redo.length,
                copiedAnchor: store.anchorCopy ? store.anchorCopy.name : "", copiedMotion: store.motionCopy ? store.motionCopy.name : "",
                undoLabel: store.undo.length ? store.undo[store.undo.length - 1].label : "" };
            if (!seq) return ok(out);
            var clips = selectedClips(seq, true);
            out.count = clips.length;
            for (var i = 0; i < clips.length && i < 24; i++) {
                var c = clips[i];
                if (!c.motion) continue;
                var row = { name: c.name, w: Math.round(c.w), h: Math.round(c.h), guess: c.guess, nest: Boolean(c.inner), transforms: c.transforms.length, animated: driversOf(c.motion).length > 0, moving: isKeyed(c.motion.pos), warnings: c.warnings };
                for (var t = 0; t < c.transforms.length; t++) {
                    if (driversOf(c.transforms[t]).length) row.animated = true;
                    if (isKeyed(c.transforms[t].pos)) row.moving = true;
                }
                if (o.stills) addStill(c, o, out.stills);
                if (i === 0) {
                    try {
                        var ref = referenceTicks(c);
                        var stage = o.target === "transform" && c.transforms.length ? c.transforms[0] : c.motion;
                        var boxes = visibleBoxes(c, ref, o);
                        var b = boxes.motion;
                        for (var s = 0; s < c.steps.length; s++) if (c.steps[s] === stage) b = boxes.before[s];
                        var a = pointPx(c, stage, "anchor", ref);
                        row.anchor = [(a[0] - b[0]) / (b[2] - b[0]), (a[1] - b[1]) / (b[3] - b[1])];
                        row.ratio = (b[2] - b[0]) / (b[3] - b[1]);
                    } catch (eA) {}
                }
                out.clips.push(row);
            }
            return ok(out);
        } catch (e) { return fail(e.message); }
    }

    return {
        version: "1.0.0",
        selectionInfo: selectionInfo,
        moveAnchor: moveAnchor,
        align: align,
        distribute: distribute,
        frameClip: frameClip,
        rotate: rotate,
        reset: reset,
        copyAnchor: copyAnchor,
        pasteAnchor: pasteAnchor,
        copyMotion: copyMotion,
        pasteMotion: pasteMotion,
        flip: flip,
        splitScreen: splitScreen,
        stagger: stagger,
        nativePrepare: nativePrepare,
        nativeFinish: nativeFinish,
        nativeRevert: nativeRevert,
        motorUndoImport: motorUndoImport,
        motorUndoStep: motorUndoStep,
        undoLast: undoLast,
        redoLast: redoLast,
        dropLast: dropLast,
        historyMark: historyMark
    };
})();
