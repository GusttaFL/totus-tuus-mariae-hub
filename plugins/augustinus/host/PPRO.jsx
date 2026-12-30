// Augustinus (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (compatible with ExtendScript engine inside Premiere Pro)

#include "json2.jsx"

$._TTM_AUGUSTINUS = (function () {
    var UNDEAD_KEY = "knights_of_the_editing_table.undead";
    var TICKS_PER_SEC = 254016000000;
    var applyUndoStack = [];
    var pendingPresetParams = [];
    var pendingCurves = []; // trechos com curva que só o Motor TTM grava
    var addedCounter = {}; // efeitos que a ação atual pôs em cada clipe (nodeId)
    var MAX_APPLY_UNDO = 15;

    function ok(data) {
        return JSON.stringify({ ok: true, data: data });
    }

    function fail(msg) {
        return JSON.stringify({ ok: false, error: String(msg) });
    }

    function safeParse(payloadJson) {
        if (!payloadJson) return {};
        return JSON.parse(String(payloadJson));
    }

    function hasUndead() {
        try {
            return Boolean($ && $[UNDEAD_KEY]);
        } catch (e) {
            return false;
        }
    }

    function undoStart() {
        if (hasUndead()) {
            try { $[UNDEAD_KEY].start(); } catch (e) {}
        }
    }

    function undoEnd() {
        if (hasUndead()) {
            try { $[UNDEAD_KEY].end(); } catch (e) {}
        }
    }

    function ensureQE() {
        try {
            app.enableQE();
            if (typeof qe === "object" && qe && qe.project) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function getActiveSequence() {
        if (!app || !app.project) return null;
        return app.project.activeSequence || null;
    }

    function getSelectedClips(seq) {
        var result = [];
        if (!seq) return result;
        try {
            var sel = seq.getSelection();
            if (sel && sel.length) {
                for (var i = 0; i < sel.length; i++) {
                    result.push(sel[i]);
                }
            }
        } catch (e) {}
        return result;
    }

    function isAudioTrackItem(clip) {
        try {
            if (clip && clip.mediaType) {
                return String(clip.mediaType).toLowerCase() === "audio";
            }
        } catch (e) {}
        return false;
    }

    // Os itens de uma trilha vêm em ordem de tempo: acha pelo começo sem ler a trilha inteira.
    // Devolve -1 se não achar (quem chama ainda pode varrer tudo).
    function indexByStart(count, getItem, startTicks) {
        var target = Number(startTicks);
        if (startTicks === "" || isNaN(target)) return -1;
        var lo = 0;
        var hi = count - 1;
        try {
            while (lo <= hi) {
                var mid = Math.floor((lo + hi) / 2);
                var at = Number(getItem(mid).start.ticks);
                if (isNaN(at)) return -1;
                if (at === target) return mid;
                if (at < target) lo = mid + 1;
                else hi = mid - 1;
            }
        } catch (e) {}
        return -1;
    }

    // Localiza um clipe na timeline. Gravadores com 2 faixas criam clipes gêmeos (A1 e A2 com o mesmo nome,
    // começo e fim): só o nodeId diz qual é qual. Horário e nome servem apenas quando nenhum id bate.
    function locateDomClip(tracks, ref) {
        var out = { track: -1, item: null };
        if (!tracks || !ref) return out;
        var numTracks = getTrackCount(tracks);
        var hint = (typeof ref.hint === "number" && ref.hint >= 0 && ref.hint < numTracks) ? ref.hint : -1;
        var bestScore = -1;
        if (ref.nodeId) {
            for (var q = 0; q < numTracks; q++) {
                var qClips = tracks[q] && tracks[q].clips;
                if (!qClips) continue;
                var qi = indexByStart(getCollectionCount(qClips), function (i) { return qClips[i]; }, ref.start);
                try {
                    if (qi >= 0 && String(qClips[qi].nodeId || "") === ref.nodeId) return { track: q, item: qClips[qi] };
                } catch (eFast) {}
            }
        }
        for (var n = (hint >= 0 ? -1 : 0); n < numTracks; n++) {
            var t = n < 0 ? hint : n;
            if (n >= 0 && t === hint) continue;
            var tr = tracks[t];
            if (!tr || !tr.clips) continue;
            var numClips = getCollectionCount(tr.clips);
            for (var c = 0; c < numClips; c++) {
                var item = tr.clips[c];
                if (!item) continue;
                if (ref.clip && item === ref.clip) return { track: t, item: item };
                try {
                    if (ref.nodeId && String(item.nodeId || "") === ref.nodeId) return { track: t, item: item };
                } catch (eId) {}
                try {
                    // strict: nunca trocar por outro clipe só porque ocupa o mesmo espaço
                    if (ref.strict && (t !== hint || String(item.name || "") !== ref.name)) continue;
                    if (!ref.start || !ref.end || String(item.start.ticks) !== ref.start || String(item.end.ticks) !== ref.end) continue;
                } catch (eTk) { continue; }
                var score = t === hint ? 4 : 0;
                try { if (ref.name && String(item.name || "") === ref.name) score += 2; } catch (eNm) {}
                try { if (typeof item.isSelected === "function" && item.isSelected()) score += 1; } catch (eSel) {}
                if (score > bestScore) {
                    bestScore = score;
                    out = { track: t, item: item };
                }
            }
        }
        return out;
    }

    function domClipRef(clip, hint) {
        var ref = { clip: clip, nodeId: "", start: "", end: "", name: "", hint: hint };
        try { if (clip.nodeId !== undefined && clip.nodeId !== null) ref.nodeId = String(clip.nodeId); } catch (e0) {}
        try { ref.start = String(clip.start.ticks); } catch (e1) {}
        try { ref.end = String(clip.end.ticks); } catch (e2) {}
        try { ref.name = String(clip.name || ""); } catch (e3) {}
        return ref;
    }

    function findDomClipTrackIndex(domClip, seq, isAudio) {
        if (!domClip || !seq) return -1;
        return locateDomClip(isAudio ? seq.audioTracks : seq.videoTracks, domClipRef(domClip, -1)).track;
    }

    function findQeClipOnTrack(tr, targetStart, targetEnd) {
        if (!tr) return null;
        var fast = indexByStart(tr.numItems, function (i) { return tr.getItemAt(i); }, targetStart);
        if (fast >= 0) {
            var hit = tr.getItemAt(fast);
            try {
                if (hit.type !== "Empty" && String(hit.end.ticks) === targetEnd) return hit;
            } catch (eFast) {}
        }
        for (var c = 0; c < tr.numItems; c++) {
            var item = tr.getItemAt(c);
            if (!item || item.type === "Empty") continue;
            try {
                if (String(item.start.ticks) === targetStart && String(item.end.ticks) === targetEnd) {
                    return item;
                }
            } catch (e) {}
        }
        return null;
    }

    function findQeClipOnTrackFuzzy(tr, targetStart, targetEnd, toleranceTicks) {
        if (!tr) return null;
        var ts = Number(targetStart);
        var te = Number(targetEnd);
        if (isNaN(ts) || isNaN(te)) return null;
        var best = null;
        var bestDiff = toleranceTicks + 1;
        for (var c = 0; c < tr.numItems; c++) {
            var item = tr.getItemAt(c);
            if (!item || item.type === "Empty") continue;
            try {
                var isT = Number(item.start.ticks);
                var ieT = Number(item.end.ticks);
                var ds = Math.abs(isT - ts);
                var de = Math.abs(ieT - te);
                if (ds <= toleranceTicks && de <= toleranceTicks && (ds + de) < bestDiff) {
                    bestDiff = ds + de;
                    best = item;
                }
            } catch (e) {}
        }
        return best;
    }

    function makeTime(sec, seq) {
        var s = Number(sec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        var ticksNum = Math.round(s * TICKS_PER_SEC);
        try {
            if (seq && seq.timebase) {
                var frameTicks = Number(seq.timebase);
                if (frameTicks > 0 && isFinite(frameTicks)) {
                    ticksNum = Math.round((s * TICKS_PER_SEC) / frameTicks) * frameTicks;
                    s = ticksNum / TICKS_PER_SEC;
                }
            }
        } catch (eAlign) {}
        var ticksStr = String(ticksNum);
        try {
            var t = new Time();
            t.ticks = ticksStr;
            if (isNaN(Number(t.seconds)) || Math.abs(Number(t.seconds) - s) > 0.1) {
                t.seconds = s;
            }
            return t;
        } catch (eTime) {}
        return { seconds: s, ticks: ticksStr };
    }

    function getFrameDurationSec(seq) {
        try {
            if (seq && seq.timebase) {
                var tb = Number(seq.timebase);
                if (tb > 0 && isFinite(tb)) {
                    return tb / TICKS_PER_SEC;
                }
            }
        } catch (e) {}
        return 1 / getSequenceFps(seq);
    }

    function getPlayheadSec(seq) {
        try {
            if (seq && typeof seq.getPlayerPosition === "function") {
                var pos = seq.getPlayerPosition();
                if (pos && typeof pos.seconds === "number" && !isNaN(pos.seconds) && isFinite(pos.seconds)) {
                    return pos.seconds;
                }
            }
        } catch (e1) {}
        try {
            if (ensureQE()) {
                var qeSeq = qe.project.getActiveSequence();
                if (qeSeq && qeSeq.CTI && qeSeq.CTI.ticks !== undefined) {
                    var ctiTicks = Number(qeSeq.CTI.ticks);
                    if (!isNaN(ctiTicks) && isFinite(ctiTicks)) {
                        return ctiTicks / TICKS_PER_SEC;
                    }
                }
            }
        } catch (e2) {}
        return 0;
    }

    function parseTimecodeToSeconds(tcStr, frameDur) {
        var s = String(tcStr || "").replace(/^\s+|\s+$/g, "");
        var m = s.match(/^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/);
        if (!m) return 0;
        var hh = Number(m[1]);
        var mm = Number(m[2]);
        var ss = Number(m[3]);
        var ff = Number(m[4]);
        var total = (hh * 3600) + (mm * 60) + ss + (ff * frameDur);
        if (isNaN(total) || !isFinite(total) || total <= 0) return 0;
        return total;
    }

    // Match standard DOM clip to QE TrackItem by track index + start/end ticks (NEVER by array index due to track gaps!)
    function findMatchingQeClip(domClip, seq, knownTrackIdx) {
        if (!ensureQE() || !domClip || !seq) return null;
        var qeSeq = qe.project.getActiveSequence();
        if (!qeSeq) return null;

        var targetStart = String(domClip.start.ticks);
        var targetEnd = String(domClip.end.ticks);
        var isAudio = isAudioTrackItem(domClip);
        var numTracks = isAudio ? qeSeq.numAudioTracks : qeSeq.numVideoTracks;

        // First query the known or exact DOM track index so stacked clips (e.g. V1 & V2 at identical ticks) never collide
        var trackIdx = (typeof knownTrackIdx === "number" && knownTrackIdx >= 0) ? knownTrackIdx : -1;
        if (trackIdx < 0 && domClip._ttmTrackIndex !== undefined && typeof domClip._ttmTrackIndex === "number") {
            trackIdx = domClip._ttmTrackIndex;
        }
        if (trackIdx < 0) {
            trackIdx = findDomClipTrackIndex(domClip, seq, isAudio);
        }
        if (trackIdx >= 0 && trackIdx < numTracks) {
            var exactTrack = isAudio ? qeSeq.getAudioTrackAt(trackIdx) : qeSeq.getVideoTrackAt(trackIdx);
            var exactMatch = findQeClipOnTrack(exactTrack, targetStart, targetEnd);
            if (exactMatch) return exactMatch;
            // Handle 1-frame tick rounding after trimming a newly inserted Adjustment Layer
            var frameTicks = Math.round(getFrameDurationSec(seq) * TICKS_PER_SEC);
            var fuzzyMatch = findQeClipOnTrackFuzzy(exactTrack, targetStart, targetEnd, frameTicks);
            // A trilha é conhecida: procurar em outra só poderia achar um clipe gêmeo
            return fuzzyMatch;
        }

        // Fallback full scan only when track index could not be resolved
        for (var t = 0; t < numTracks; t++) {
            var tr = isAudio ? qeSeq.getAudioTrackAt(t) : qeSeq.getVideoTrackAt(t);
            var found = findQeClipOnTrack(tr, targetStart, targetEnd);
            if (found) return found;
        }
        return null;
    }

    function getSequenceFps(seq) {
        try {
            if (seq && seq.timebase) {
                var tb = Number(seq.timebase);
                if (tb > 0) {
                    var fps = Math.round(TICKS_PER_SEC / tb);
                    if (fps >= 1 && fps <= 240) return fps;
                }
            }
        } catch (e) {}
        return 30;
    }

    function pad2(n) {
        var v = Math.floor(Number(n) || 0);
        return v < 10 ? ("0" + String(v)) : String(v);
    }

    function formatFramesTimecode(totalFrames, seq) {
        var fps = getSequenceFps(seq);
        var frames = Math.round(Number(totalFrames));
        if (isNaN(frames) || frames < 1) frames = 8;
        if (frames > 3600) frames = 3600;
        var ff = frames % fps;
        var totalSec = Math.floor(frames / fps);
        var ss = totalSec % 60;
        var totalMin = Math.floor(totalSec / 60);
        var mm = totalMin % 60;
        var hh = Math.floor(totalMin / 60);
        return pad2(hh) + ":" + pad2(mm) + ":" + pad2(ss) + ":" + pad2(ff);
    }

    function isIntrinsicComponent(matchName, displayName) {
        var m = String(matchName || "");
        var d = String(displayName || "");
        var known = [
            "AE.ADBE Motion",
            "AE.ADBE Opacity",
            "AE.ADBE Time Remapping",
            "PR.ADBE Time Remapping",
            "AE.ADBE Volume",
            "ADBE Volume",
            "AE.ADBE Channel Volume",
            "ADBE Channel Volume",
            "AE.ADBE Panner",
            "ADBE Panner"
        ];
        for (var i = 0; i < known.length; i++) {
            if (m === known[i]) return true;
        }
        // O volume do próprio clipe vem no preset como "Internal Volume" e não pode ser adicionado como efeito
        if (/^Internal (Channel )?(Volume|Panner)/.test(m)) return true;
        return d === "Motion" || d === "Opacity" || d === "Time Remapping";
    }

    // O ExtendScript grava o tipo do keyframe mas não tem função para ler. Descobre pela forma da animação:
    // mede o valor a 25% e 75% de cada trecho. Trecho sem variação fica sem tipo (não dá para saber).
    function readKeyInterpolations(prop, keyList) {
        var i;
        if (typeof prop.getInterpolationTypeAtKey === "function") {
            for (i = 0; i < keyList.length; i++) {
                try { keyList[i].interpolation = normalizePremiereInterpType(prop.getInterpolationTypeAtKey(keyList[i].ref)); } catch (eG) {}
            }
            return;
        }
        if (typeof prop.getValueAtTime !== "function" || keyList.length > 400) return;
        function axisOf(a, b) {
            if (typeof a === "number") return -1;
            var best = 0;
            for (var x = 1; a && b && x < a.length; x++) {
                if (Math.abs(b[x] - a[x]) > Math.abs(b[best] - a[best])) best = x;
            }
            return best;
        }
        function pick(v, axis) { return axis < 0 ? Number(v) : Number(v[axis]); }
        var last = null;
        for (i = 0; i < keyList.length - 1; i++) {
            try {
                var a = keyList[i];
                var b = keyList[i + 1];
                var axis = axisOf(a.value, b.value);
                var v0 = pick(a.value, axis);
                var delta = pick(b.value, axis) - v0;
                last = null;
                if (isNaN(delta) || Math.abs(delta) < 0.000001) continue;
                var span = b.timeSec - a.timeSec;
                var q1 = (pick(prop.getValueAtTime(exactTime(a.timeSec + span * 0.25)), axis) - v0) / delta;
                var q3 = (pick(prop.getValueAtTime(exactTime(a.timeSec + span * 0.75)), axis) - v0) / delta;
                if (isNaN(q1) || isNaN(q3)) continue;
                if (Math.abs(q1) < 0.0001 && Math.abs(q3) < 0.0001) last = 4;
                else if (Math.abs(q1 - 0.25) < 0.01 && Math.abs(q3 - 0.75) < 0.01) last = 0;
                else last = 5;
                a.interpolation = last;
            } catch (eS) { last = null; }
        }
        if (last !== null && keyList.length > 1) keyList[keyList.length - 1].interpolation = last;
    }

    // Alças não têm função de leitura: mede cada trecho e o serviço calcula as alças (preset-curves.js)
    function sampleKeySpans(prop, keyList) {
        if (typeof prop.getValueAtTime !== "function" || keyList.length > 100) return;
        for (var i = 0; i < keyList.length - 1; i++) {
            var a = keyList[i];
            var b = keyList[i + 1];
            if (a.interpolation === 4) continue;
            if (typeof a.value !== "number" && !(a.value && typeof a.value === "object" && a.value.length === 2)) return;
            var list = [];
            try {
                for (var s = 1; s <= 24; s++) list.push(prop.getValueAtTime(exactTime(a.timeSec + (b.timeSec - a.timeSec) * s / 25)));
                a.samples = list;
            } catch (e) { return; }
        }
    }

    function exactTime(sec) {
        try {
            var t = new Time();
            t.seconds = sec;
            return t;
        } catch (e) { return { seconds: sec, ticks: String(Math.round(sec * TICKS_PER_SEC)) }; }
    }

    function captureIntrinsicParamSnapshot(comp) {
        var params = [];
        if (!comp || !comp.properties) return params;
        var matchName = String(comp.matchName || "");
        var pCount = getCollectionCount(comp.properties);
        var seenPropNames = {};
        for (var p = 0; p < pCount; p++) {
            var prop = comp.properties[p];
            if (!prop) continue;
            var pName = String(prop.displayName || "");
            if (!pName) continue;
            // Skip Premiere Pro's internal shadow duplicate "Blend Mode" (= 0 = Color) in AE.ADBE Opacity
            if (matchName === "AE.ADBE Opacity" && (pName === "Blend Mode" || pName === "Modo de mesclagem")) {
                if (seenPropNames["Blend Mode"]) continue;
                seenPropNames["Blend Mode"] = true;
            }
            try {
                var isTV = false;
                try {
                    if (typeof prop.isTimeVarying === "function") isTV = Boolean(prop.isTimeVarying());
                } catch (eTv) { isTV = false; }
                if (isTV) {
                    var keys = (typeof prop.getKeys === "function") ? prop.getKeys() : [];
                    var kfArr = [];
                    if (keys && keys.length) {
                        for (var k = 0; k < keys.length; k++) {
                            var kt = (keys[k] && typeof keys[k].seconds === "number") ? keys[k].seconds : Number(keys[k]);
                            var kv = (typeof prop.getValueAtKey === "function") ? prop.getValueAtKey(keys[k]) : null;
                            kfArr.push({ timeSec: kt, value: kv, ref: keys[k] });
                        }
                        readKeyInterpolations(prop, kfArr);
                        for (k = 0; k < kfArr.length; k++) delete kfArr[k].ref;
                    }
                    params.push({
                        name: pName,
                        propIndex: p,
                        propCount: pCount,
                        isTimeVarying: true,
                        value: null,
                        keys: kfArr
                    });
                } else {
                    var val = (typeof prop.getValue === "function") ? prop.getValue() : null;
                    params.push({
                        name: pName,
                        propIndex: p,
                        propCount: pCount,
                        isTimeVarying: false,
                        value: val,
                        keys: []
                    });
                }
            } catch (eSnap) {}
        }
        return params;
    }

    function sameParamValue(a, b) {
        if (a === b) return true;
        if (a === null || b === null || a === undefined || b === undefined) return false;
        if (typeof a === "number" && typeof b === "number") {
            return Math.abs(a - b) <= 0.0001 * Math.max(1, Math.abs(a), Math.abs(b));
        }
        if (typeof a === "object" && typeof b === "object" && typeof a.length === "number" && a.length === b.length) {
            for (var i = 0; i < a.length; i++) {
                if (!sameParamValue(a[i], b[i])) return false;
            }
            return true;
        }
        return false;
    }

    // Volta uma propriedade ao estado do snapshot mexendo SÓ no que mudou. O ExtendScript não expõe as
    // alças Bézier dos keyframes: apagar e recriar um keyframe intocado destruiria a suavização do usuário.
    function restoreParamFromSnapshot(prop, snap) {
        var isTV = false;
        try { if (typeof prop.isTimeVarying === "function") isTV = Boolean(prop.isTimeVarying()); } catch (eTv) {}

        if (!snap.isTimeVarying) {
            if (isTV && typeof prop.setTimeVarying === "function") {
                prop.setTimeVarying(false);
            } else if (typeof prop.getValue === "function" && sameParamValue(prop.getValue(), snap.value)) {
                return false;
            }
            if (typeof prop.setValue === "function") prop.setValue(snap.value, true);
            return true;
        }

        var wanted = snap.keys || [];
        var live = [];
        var i, j;
        if (isTV) {
            var liveKeys = (typeof prop.getKeys === "function") ? prop.getKeys() : [];
            for (i = 0; liveKeys && i < liveKeys.length; i++) {
                live.push({
                    ref: liveKeys[i],
                    timeSec: (liveKeys[i] && typeof liveKeys[i].seconds === "number") ? liveKeys[i].seconds : Number(liveKeys[i]),
                    matched: false
                });
                live[i].value = prop.getValueAtKey(liveKeys[i]);
            }
            readKeyInterpolations(prop, live);
        }

        var writes = [];
        for (i = 0; i < wanted.length; i++) {
            var hit = null;
            for (j = 0; j < live.length; j++) {
                if (!live[j].matched && Math.abs(live[j].timeSec - wanted[i].timeSec) < 0.002) { hit = live[j]; break; }
            }
            if (!hit) {
                writes.push({ key: wanted[i], ref: null });
                continue;
            }
            hit.matched = true;
            var interpChanged = (wanted[i].interpolation !== undefined && hit.interpolation !== undefined &&
                hit.interpolation !== wanted[i].interpolation);
            if (interpChanged || !sameParamValue(prop.getValueAtKey(hit.ref), wanted[i].value)) {
                writes.push({ key: wanted[i], ref: hit.ref, interpChanged: interpChanged });
            }
        }
        var extras = [];
        for (j = 0; j < live.length; j++) {
            if (!live[j].matched) extras.push(live[j]);
        }
        if (isTV && writes.length === 0 && extras.length === 0) return false;

        if (extras.length > 0 && typeof prop.removeKey !== "function") {
            // Sem removeKey não dá para tirar só os keyframes novos: recria a animação inteira
            prop.setTimeVarying(false);
            isTV = false;
            extras = [];
            writes = [];
            for (i = 0; i < wanted.length; i++) writes.push({ key: wanted[i], ref: null });
        }
        if (!isTV && typeof prop.setTimeVarying === "function") prop.setTimeVarying(true);

        for (i = 0; i < extras.length; i++) {
            try {
                prop.removeKey(extras[i].ref);
            } catch (eRk) {
                prop.removeKey(extras[i].timeSec);
            }
        }
        if (writes.length === 0) {
            // Regrava o valor de um keyframe que ficou só para o Premiere redesenhar os Controles de Efeito
            for (j = 0; j < live.length; j++) {
                if (live[j].matched) {
                    prop.setValueAtKey(live[j].ref, prop.getValueAtKey(live[j].ref), true);
                    break;
                }
            }
        }
        for (i = 0; i < writes.length; i++) {
            var isLastWrite = (i === writes.length - 1);
            var w = writes[i];
            var mustSetInterp = (w.key.interpolation !== undefined) && (!w.ref || w.interpChanged) &&
                typeof prop.setInterpolationTypeAtKey === "function";
            var keyRef = w.ref;
            if (keyRef) {
                prop.setValueAtKey(keyRef, w.key.value, isLastWrite && !mustSetInterp);
            } else {
                keyRef = safeAddAndSetKey(prop, w.key.timeSec, w.key.timeSec, w.key.value, isLastWrite && !mustSetInterp);
            }
            if (mustSetInterp) safeSetInterp(prop, keyRef, w.key.timeSec, w.key.interpolation, isLastWrite);
        }
        return true;
    }

    // Uma ação só pode ser desfeita na sequência onde foi feita
    function findUndoSequenceMismatch(entry, seq) {
        var activeId = "";
        try { activeId = seq.sequenceID ? String(seq.sequenceID) : ""; } catch (eSid) {}
        if (!activeId) return null;
        var recs = (entry.clipRecords || []).concat(entry.placedAdjRecords || []);
        for (var i = 0; i < recs.length; i++) {
            if (recs[i] && recs[i].seqId && recs[i].seqId !== activeId) {
                return recs[i].seqName || "original";
            }
        }
        return null;
    }

    function captureClipUndoRecord(clip, seq, knownTrackIdx) {
        if (!clip || !seq) return null;
        var isAudio = isAudioTrackItem(clip);
        var trackIdx = (typeof knownTrackIdx === "number" && knownTrackIdx >= 0) ? knownTrackIdx : findDomClipTrackIndex(clip, seq, isAudio);
        var nodeId = "";
        try { nodeId = String(clip.nodeId || ""); } catch (e0) {}
        var startTicks = "";
        var endTicks = "";
        try { startTicks = String(clip.start.ticks); } catch (e1) {}
        try { endTicks = String(clip.end.ticks); } catch (e2) {}
        var seqId = "";
        try { seqId = seq.sequenceID ? String(seq.sequenceID) : ""; } catch (e3) {}
        var compCount = clip.components ? getCollectionCount(clip.components) : 0;
        var matchNames = [];
        var intrinsicSnaps = [];
        for (var i = 0; i < compCount; i++) {
            var comp = clip.components[i];
            if (!comp) continue;
            var mn = String(comp.matchName || "");
            var dn = String(comp.displayName || mn);
            matchNames.push(mn);
            if (isIntrinsicComponent(mn, dn)) {
                intrinsicSnaps.push({
                    matchName: mn,
                    displayName: dn,
                    params: captureIntrinsicParamSnapshot(comp)
                });
            }
        }
        return {
            seqId: seqId,
            seqName: String(seq.name || ""),
            trackIndex: trackIdx,
            isAudio: isAudio,
            nodeId: nodeId,
            startTicks: startTicks,
            endTicks: endTicks,
            clipName: String(clip.name || ""),
            prevComponentCount: compCount,
            prevComponentMatchNames: matchNames,
            intrinsicSnapshots: intrinsicSnaps
        };
    }

    function locateFromUndoRecord(seq, rec) {
        if (!seq || !rec) return { track: -1, item: null };
        return locateDomClip(rec.isAudio ? seq.audioTracks : seq.videoTracks, {
            nodeId: rec.nodeId, start: rec.startTicks, end: rec.endTicks, name: rec.clipName || "", hint: rec.trackIndex, strict: Boolean(rec.nodeId)
        });
    }

    function findClipFromUndoRecord(seq, rec) {
        return locateFromUndoRecord(seq, rec).item;
    }

    function pushApplyUndoEntry(entry) {
        if (!entry) return;
        for (var i = 0; entry.clipRecords && i < entry.clipRecords.length; i++) {
            var rec = entry.clipRecords[i];
            if (rec && rec.nodeId) rec.addedCount = addedCounter[rec.nodeId] || 0;
        }
        applyUndoStack.push(entry);
        while (applyUndoStack.length > MAX_APPLY_UNDO) {
            applyUndoStack.shift();
        }
    }

    function getCollectionCount(col) {
        if (!col) return 0;
        if (typeof col.numItems === "number") return col.numItems;
        if (typeof col.length === "number") return col.length;
        return 0;
    }

    function getTrackCount(tracks) {
        if (!tracks) return 0;
        if (typeof tracks.numTracks === "number") return tracks.numTracks;
        if (typeof tracks.length === "number") return tracks.length;
        return 0;
    }

    function isAdjustmentLayerProjectItem(item) {
        if (!item) return false;
        try {
            if (typeof ProjectItemType !== "undefined" && item.type === ProjectItemType.BIN) {
                return false;
            }
        } catch (e0) {}
        try {
            if (typeof item.isSequence === "function" && item.isSequence()) {
                return false;
            }
        } catch (e1) {}
        try {
            if (typeof item.getMediaPath === "function") {
                var mp = String(item.getMediaPath() || "");
                if (mp.replace(/^\s+|\s+$/g, "").length > 0) {
                    return false;
                }
            }
        } catch (e2) {}
        var nm = String(item.name || "").replace(/^\s+|\s+$/g, "");
        return /^(adjustment\s*layer|camada\s*de\s*ajuste|capa\s*de\s*ajuste|calque\s*d['\u2019]effets|einstellungsebene)(\s*\d+)?$/i.test(nm);
    }

    // 2 = cobre a sequência, 1 = tamanho desconhecido, 0 = menor que a sequência (o efeito pegaria só parte da imagem)
    function rateLayerSize(item, seq) {
        try {
            var w = Number(seq.frameSizeHorizontal);
            var h = Number(seq.frameSizeVertical);
            var m = String(item.getProjectMetadata()).match(/Column\.Intrinsic\.VideoInfo>\s*(\d+)\s*x\s*(\d+)/);
            if (m && w > 0 && h > 0) return (Number(m[1]) >= w && Number(m[2]) >= h) ? 2 : 0;
        } catch (e) {}
        return 1;
    }

    function findAdjustmentLayerInBin(bin, depth, seq, best) {
        var top = best || { item: null, rate: -1 };
        if (bin && bin.children && depth <= 25) {
            var count = getCollectionCount(bin.children);
            for (var i = 0; i < count && top.rate < 2; i++) {
                var ch = bin.children[i];
                if (!ch) continue;
                var isBin = false;
                try {
                    isBin = (typeof ProjectItemType !== "undefined" && ch.type === ProjectItemType.BIN);
                } catch (eBin) {}
                if (isBin) {
                    findAdjustmentLayerInBin(ch, depth + 1, seq, top);
                } else if (isAdjustmentLayerProjectItem(ch)) {
                    var rate = rateLayerSize(ch, seq);
                    if (rate > top.rate) {
                        top.item = ch;
                        top.rate = rate;
                    }
                }
            }
        }
        return top.item;
    }

    // Camada renomeada: o nome não ajuda, mas o clipe na timeline sabe dizer o que é
    function findAdjustmentLayerInSequence(seq) {
        var checked = 0;
        for (var t = getCollectionCount(seq && seq.videoTracks) - 1; t > 0; t--) {
            var tClips = seq.videoTracks[t].clips;
            for (var c = 0; c < getCollectionCount(tClips) && checked < 400; c++) {
                checked++;
                try {
                    if (typeof tClips[c].isAdjustmentLayer === "function" && tClips[c].isAdjustmentLayer() && tClips[c].projectItem) return tClips[c].projectItem;
                } catch (e) {}
            }
        }
        return null;
    }

    function findOrImportAdjustmentLayer(templatesPrproj, warnings, seq) {
        if (!app || !app.project || !app.project.rootItem) return null;
        var existing = findAdjustmentLayerInBin(app.project.rootItem, 0, seq);
        if (!existing && seq) existing = findAdjustmentLayerInSequence(seq);
        var tplPath = String(templatesPrproj || "").replace(/^\s+|\s+$/g, "");
        if (existing && (!tplPath || rateLayerSize(existing, seq) > 0)) return existing;
        if (!tplPath) return null;

        var tplFile = new File(tplPath);
        if (!tplFile.exists) {
            if (warnings) warnings.push("Arquivo .prproj modelo não encontrado: " + tplPath);
            return existing;
        }
        try {
            var augBin = findOrCreateBin("_Augustinus", true);
            app.project.importFiles([tplFile.fsName || tplPath], true, augBin, false);
            var imported = findAdjustmentLayerInBin(augBin, 0, seq) || findAdjustmentLayerInBin(app.project.rootItem, 0, seq);
            if (!imported && warnings) {
                warnings.push("Arquivo .prproj importado, mas nenhuma Camada de Ajuste foi encontrada nele.");
            }
            return imported || existing;
        } catch (eImp) {
            if (warnings) warnings.push("Falha ao importar .prproj modelo: " + eImp.message);
            return existing;
        }
    }

    function isTrackLocked(tr) {
        try {
            if (tr && typeof tr.isLocked === "function") {
                return Boolean(tr.isLocked());
            }
        } catch (e) {}
        return false;
    }

    function trackHasOverlap(tr, startSec, endSec) {
        if (!tr || !tr.clips) return false;
        var count = getCollectionCount(tr.clips);
        for (var i = 0; i < count; i++) {
            var c = tr.clips[i];
            if (!c) continue;
            try {
                var cs = Number(c.start.seconds);
                // Premiere track clips are sorted chronologically; bail early past target window
                if (cs >= endSec - 0.001) break;
                var ce = Number(c.end.seconds);
                if (cs < endSec - 0.001 && ce > startSec + 0.001) {
                    return true;
                }
            } catch (e) {}
        }
        return false;
    }

    function findOrCreateFreeVideoTrack(seq, minTrackIdx, startSec, endSec) {
        if (!seq || !seq.videoTracks) return -1;
        var tracks = seq.videoTracks;
        var numTracks = getTrackCount(tracks);
        var startIdx = minTrackIdx < 0 ? 0 : minTrackIdx;

        for (var t = startIdx; t < numTracks; t++) {
            var tr = tracks[t];
            if (!tr) continue;
            if (!isTrackLocked(tr) && !trackHasOverlap(tr, startSec, endSec)) {
                return t;
            }
        }

        if (ensureQE()) {
            var qeSeq = qe.project.getActiveSequence();
            if (qeSeq && typeof qeSeq.addTracks === "function") {
                var prevCount = numTracks;
                try {
                    qeSeq.addTracks(1, prevCount, 0, 0);
                } catch (eAdd) {}
                var nextCount = getTrackCount(seq.videoTracks);
                if (nextCount > prevCount) {
                    for (var nt = prevCount; nt < nextCount; nt++) {
                        var ntr = seq.videoTracks[nt];
                        if (ntr && !isTrackLocked(ntr) && !trackHasOverlap(ntr, startSec, endSec)) {
                            return nt;
                        }
                    }
                }
            }
        }
        return -1;
    }

    // O clipe na timeline copia a cor do item do projeto NO MOMENTO em que entra; mudar o item depois só
    // afeta os próximos. Por isso a cor é trocada antes de inserir e devolvida em seguida.
    function overwriteWithLabel(tr, item, time, label) {
        var before = null;
        if (label >= 0 && item && typeof item.setColorLabel === "function") {
            try { if (typeof item.getColorLabel === "function") before = Number(item.getColorLabel()); } catch (eGl) {}
            try { if (before !== label) item.setColorLabel(label); } catch (eSl) {}
        }
        try {
            tr.overwriteClip(item, time);
        } finally {
            if (before !== null && !isNaN(before) && before !== label) {
                try { item.setColorLabel(before); } catch (eRl) {}
            }
        }
    }

    function timeToSec(t) {
        if (t === null || t === undefined) return NaN;
        return typeof t === "object" ? Number(t.seconds) : NaN;
    }

    function getItemSpan(item) {
        try {
            var a = timeToSec(item.getInPoint());
            var b = timeToSec(item.getOutPoint());
            if (b > a) return { inSec: a, outSec: b, dur: b - a };
        } catch (e) {}
        return null;
    }

    // overwriteClip coloca o item com a duração INTEIRA dele antes de ser encurtado, e isso apagaria o que
    // estiver logo depois na mesma trilha. Encurta o item antes; se o Premiere não aceitar, a trilha
    // escolhida precisa ter espaço para ele inteiro.
    function reserveItemDuration(item, wantedSec, knownSec, seq) {
        var span = getItemSpan(item);
        var res = { footprint: Math.max(wantedSec, span ? span.dur : (knownSec > 0 ? knownSec : wantedSec)), restore: function () {} };
        if (!span || span.dur <= wantedSec + 0.0005 || typeof item.setOutPoint !== "function") return res;
        res.restore = function () {
            try { item.setOutPoint(exactTime(span.outSec), 4); } catch (eBack) {}
        };
        try { item.setOutPoint(makeTime(span.inSec + wantedSec, seq), 4); } catch (eSet) {}
        var now = getItemSpan(item);
        if (now && now.dur < span.dur) res.footprint = Math.max(wantedSec, now.dur);
        return res;
    }

    function placeAdjustmentLayer(seq, adjItem, minTrackIdx, startSec, endSec, frameDur, warnings, label) {
        var s = Number(startSec);
        var e = Number(endSec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        if (isNaN(e) || !isFinite(e) || e < s + frameDur) e = s + frameDur;
        var desiredDur = Math.max(frameDur, e - s);

        var room = reserveItemDuration(adjItem, desiredDur, 0, seq);
        var freeIdx = findOrCreateFreeVideoTrack(seq, minTrackIdx, s, s + room.footprint);
        if (freeIdx < 0) {
            room.restore();
            return {
                ok: false,
                error: "Todas as trilhas de vídeo acima estão ocupadas ou travadas. Crie uma trilha vazia e tente novamente."
            };
        }
        var tr = seq.videoTracks[freeIdx];
        if (!tr || typeof tr.overwriteClip !== "function") {
            room.restore();
            return { ok: false, error: "Trilha de vídeo não suporta inserção automática de Camada de Ajuste." };
        }
        try {
            overwriteWithLabel(tr, adjItem, makeTime(s, seq), label);
        } finally {
            room.restore();
        }

        // Find newly inserted clip by closest start time within 1.5 frames (NEVER assume last index!)
        var clipCount = getCollectionCount(tr.clips);
        var placed = null;
        var bestDist = frameDur * 1.5;
        for (var c = 0; c < clipCount; c++) {
            var item = tr.clips[c];
            if (!item) continue;
            try {
                var dist = Math.abs(Number(item.start.seconds) - s);
                if (dist <= bestDist) {
                    bestDist = dist;
                    placed = item;
                }
            } catch (eFind) {}
        }
        if (!placed) {
            return {
                ok: false,
                error: "Não foi possível localizar a Camada de Ajuste inserida na trilha V" + (freeIdx + 1) + "."
            };
        }

        // Resize anchored on actual placed start with readback and fallbacks for Premiere 2026 ExtendScript quirks
        var realStart = s;
        try {
            if (placed.start && typeof placed.start.seconds === "number" && !isNaN(placed.start.seconds)) {
                realStart = Number(placed.start.seconds);
            }
        } catch (eRs) {}
        var targetEnd = realStart + desiredDur;
        var actualEnd = realStart;

        try {
            placed.end = makeTime(targetEnd, seq);
        } catch (eEnd1) {}
        try { actualEnd = Number(placed.end.seconds); } catch (eRead1) {}

        if (isNaN(actualEnd) || Math.abs(actualEnd - targetEnd) > frameDur * 1.5) {
            try {
                var ts = new Time();
                ts.seconds = targetEnd;
                placed.end = ts;
            } catch (eEnd2) {}
            try { actualEnd = Number(placed.end.seconds); } catch (eRead2) {}
        }

        if (isNaN(actualEnd) || Math.abs(actualEnd - targetEnd) > frameDur * 1.5) {
            try {
                var inSec = (placed.inPoint && typeof placed.inPoint.seconds === "number") ? Number(placed.inPoint.seconds) : 0;
                placed.outPoint = makeTime(inSec + desiredDur, seq);
                placed.end = makeTime(targetEnd, seq);
            } catch (eEnd3) {}
            try { actualEnd = Number(placed.end.seconds); } catch (eRead3) {}
        }

        if (warnings && !isNaN(actualEnd)) {
            var actualDur = actualEnd - realStart;
            if (Math.abs(actualDur - desiredDur) > frameDur * 2) {
                if (actualDur < desiredDur) {
                    warnings.push("Camada de Ajuste limitada a " + actualDur.toFixed(2) + "s (esperado: " + desiredDur.toFixed(2) + "s — duração máxima da mídia no projeto).");
                } else {
                    warnings.push("Duração da Camada de Ajuste ficou em " + actualDur.toFixed(2) + "s (esperado: " + desiredDur.toFixed(2) + "s).");
                }
            }
        }
        try { placed._ttmTrackIndex = freeIdx; } catch (eHint) {}
        return { ok: true, clip: placed, trackIndex: freeIdx };
    }

    function applyMotionStep(clip, propKey, rawVal) {
        var val = Number(rawVal);
        if (isNaN(val) || !isFinite(val)) {
            return { ok: false, error: "Valor inválido para " + propKey + "." };
        }
        var compMatch = "";
        var compNames = [];
        var propNames = [];
        if (propKey === "Opacity") {
            if (val < 0 || val > 100) return { ok: false, error: "Opacidade deve ficar entre 0 e 100." };
            compMatch = "AE.ADBE Opacity";
            compNames = ["Opacity", "Opacidade"];
            propNames = ["Opacity", "Opacidade"];
        } else if (propKey === "Scale") {
            if (val < 0 || val > 1000) return { ok: false, error: "Escala deve ficar entre 0 e 1000." };
            compMatch = "AE.ADBE Motion";
            compNames = ["Motion", "Movimento"];
            propNames = ["Scale", "Escala"];
        } else if (propKey === "Rotation") {
            if (val < -3600 || val > 3600) return { ok: false, error: "Rotação deve ficar entre -3600 e 3600." };
            compMatch = "AE.ADBE Motion";
            compNames = ["Motion", "Movimento"];
            propNames = ["Rotation", "Rotação", "Rotacao"];
        } else {
            return { ok: false, error: "Propriedade de movimento não suportada: " + propKey };
        }

        if (!clip || !clip.components) {
            return { ok: false, error: "Clipe sem componentes de vídeo." };
        }
        var targetComp = findComponentByNameOrMatch(clip, compMatch, compNames[0]);
        if (!targetComp) {
            for (var cn = 1; cn < compNames.length; cn++) {
                targetComp = findComponentByNameOrMatch(clip, "", compNames[cn]);
                if (targetComp) break;
            }
        }
        if (!targetComp || !targetComp.properties) {
            return { ok: false, error: "Componente '" + compNames[0] + "' não encontrado no clipe." };
        }

        // Exact property match ONLY (never substring, so 'Scale Width' / 'Uniform Scale' are never touched)
        var targetProp = null;
        var pCount = getCollectionCount(targetComp.properties);
        for (var i = 0; i < pCount; i++) {
            var p = targetComp.properties[i];
            if (!p) continue;
            var dn = String(p.displayName || "");
            for (var pn = 0; pn < propNames.length; pn++) {
                if (dn === propNames[pn]) {
                    targetProp = p;
                    break;
                }
            }
            if (targetProp) break;
        }
        if (!targetProp) {
            return { ok: false, error: "Propriedade '" + propKey + "' não encontrada." };
        }

        var isTV = false;
        try {
            if (typeof targetProp.isTimeVarying === "function") {
                isTV = Boolean(targetProp.isTimeVarying());
            }
        } catch (eTv) {}

        if (isTV && typeof targetProp.addKey === "function" && typeof targetProp.setValueAtKey === "function") {
            try {
                var keyTime = (clip.inPoint && typeof clip.inPoint.seconds === "number") ? clip.inPoint.seconds : 0;
                targetProp.addKey(keyTime);
                targetProp.setValueAtKey(keyTime, val, true);
                return { ok: true };
            } catch (eKf) {}
        }
        targetProp.setValue(val, true);
        return { ok: true };
    }

    function refreshDomClipRef(seq, origClip, isAudio, knownTrackIdx) {
        if (!seq || !origClip) return origClip;
        // Sem ref.clip: o objeto antigo pode não mostrar os efeitos recém-criados
        var ref = domClipRef(origClip, knownTrackIdx);
        ref.clip = null;
        return locateDomClip(isAudio ? seq.audioTracks : seq.videoTracks, ref).item || origClip;
    }

    // 0 = mono, 1 = estéreo, 2 = 5.1 (mesmos números do .prfpset); -1 = não deu para saber
    function getClipChannelType(clip) {
        var bare = false;
        var count = getCollectionCount(clip && clip.components);
        for (var i = 0; i < count; i++) {
            var m = String((clip.components[i] && clip.components[i].matchName) || "");
            if (!/^Internal (Channel )?Volume/.test(m)) continue;
            if (/stereo/i.test(m)) return 1;
            if (/mono/i.test(m)) return 0;
            if (/5\.?1/.test(m)) return 2;
            bare = true;
        }
        try {
            var map = clip.projectItem.getAudioChannelMapping;
            if (typeof map === "function") map = clip.projectItem.getAudioChannelMapping();
            var type = Number(map.audioChannelsType);
            if (type === 0 || type === 1 || type === 2) return type;
        } catch (eMap) {}
        return bare ? 0 : -1;
    }

    // O preset guarda cada efeito de áudio em versões mono, estéreo e 5.1; o Premiere usa só a do clipe
    function pickChannelVariant(spec, channelType) {
        var list = (spec && spec.channelVariants) ? spec.channelVariants : [];
        if (channelType < 0 || spec.channelType === channelType) return spec;
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].channelType === channelType) {
                var params = list[i].params;
                if (list[i].partial) {
                    // O serviço manda só os valores que diferem da versão principal
                    var byIndex = {};
                    for (var d = 0; d < params.length; d++) byIndex[String(params[d].propIndex)] = params[d];
                    params = [];
                    for (d = 0; d < spec.params.length; d++) params.push(byIndex[String(spec.params[d].propIndex)] || spec.params[d]);
                }
                return { mediaType: spec.mediaType, displayName: spec.displayName, matchName: list[i].matchName || spec.matchName,
                    params: params, transitionDurationSec: spec.transitionDurationSec };
            }
        }
        return spec;
    }

    function isSameEffect(comp, spec) {
        if (!comp || !spec) return false;
        if (spec.matchName && comp.matchName) return comp.matchName === spec.matchName;
        return Boolean(spec.displayName) && comp.displayName === spec.displayName;
    }

    function listSameEffect(clip, spec) {
        var out = [];
        var count = getCollectionCount(clip && clip.components);
        for (var i = 0; i < count; i++) {
            if (isSameEffect(clip.components[i], spec)) out.push(clip.components[i]);
        }
        return out;
    }

    function normalizePremiereInterpType(rawInterp) {
        if (rawInterp === undefined || rawInterp === null || rawInterp === "") return 0;
        var n = Number(rawInterp);
        if (isNaN(n)) return 0;
        // Official Premiere ExtendScript enum: 0=Linear, 4=Hold, 5=Bezier
        if (n === 4) return 4;
        if (n === 1 || n === 2 || n === 3 || n === 5) return 5;
        return 0;
    }

    function safeAddAndSetKey(prop, secVal, tObjFallback, val, updateUI) {
        // Premiere Pro ComponentParam.addKey/setValueAtKey accepts numeric seconds (and stays compatible with numeric host mocks);
        // fallback to Time object if a host context requires it.
        try {
            prop.addKey(secVal);
            prop.setValueAtKey(secVal, val, updateUI);
            return secVal;
        } catch (eSec) {
            prop.addKey(tObjFallback);
            prop.setValueAtKey(tObjFallback, val, updateUI);
            return tObjFallback;
        }
    }

    // A API pede o objeto Time do próprio keyframe: com número em segundos o Premiere ignora o tipo sem avisar
    function findKeyTime(prop, sec) {
        try {
            var keys = (typeof prop.getKeys === "function") ? prop.getKeys() : null;
            var best = null;
            var bestDist = 0.02;
            for (var i = 0; keys && i < keys.length; i++) {
                var ks = (keys[i] && typeof keys[i].seconds === "number") ? keys[i].seconds : Number(keys[i]);
                var d = Math.abs(ks - sec);
                if (d < bestDist) { bestDist = d; best = keys[i]; }
            }
            return best;
        } catch (e) { return null; }
    }

    function safeSetInterp(prop, keyRef, tObjFallback, interpType, updateUI) {
        if (typeof prop.setInterpolationTypeAtKey !== "function") return;
        if (typeof keyRef === "number") {
            var realKey = findKeyTime(prop, keyRef);
            if (realKey !== null) keyRef = realKey;
            else if (tObjFallback && typeof tObjFallback === "object") { var swap = keyRef; keyRef = tObjFallback; tObjFallback = swap; }
        }
        try {
            var ok1 = prop.setInterpolationTypeAtKey(keyRef, interpType, updateUI);
            if ((ok1 === false || (typeof ok1 === "number" && ok1 !== 0)) && tObjFallback !== undefined && tObjFallback !== keyRef) {
                try { prop.setInterpolationTypeAtKey(tObjFallback, interpType, updateUI); } catch (eFb) {}
            }
        } catch (e1) {
            if (tObjFallback !== undefined && tObjFallback !== keyRef) {
                try { prop.setInterpolationTypeAtKey(tObjFallback, interpType, updateUI); } catch (e2) {}
            }
        }
    }

    function clampUnit(v) {
        if (typeof v !== "number" || isNaN(v) || !isFinite(v)) return 0;
        if (v < 0) return 0;
        if (v > 1) return 1;
        return v;
    }

    function evalPremiereBezierSegment(u, v0, v1, outTx, outTy, inTx, inTy, dtSpanSec) {
        var x1 = clampUnit(typeof outTx === "number" ? outTx : (1 / 3));
        var inX = clampUnit(typeof inTx === "number" ? inTx : (1 / 3));
        var x2 = 1 - inX;
        var lo = 0;
        var hi = 1;
        var s = clampUnit(u);
        for (var it = 0; it < 28; it++) {
            s = 0.5 * (lo + hi);
            var mt0 = 1 - s;
            var bx = (3 * mt0 * mt0 * s * x1) + (3 * mt0 * s * s * x2) + (s * s * s);
            if (bx < u) lo = s;
            else hi = s;
        }
        var mt = 1 - s;
        var w0 = mt * mt * mt;
        var w1 = 3 * mt * mt * s;
        var w2 = 3 * mt * s * s;
        var w3 = s * s * s;

        if (typeof v0 === "number" && typeof v1 === "number") {
            var oTy = (typeof outTy === "number" && isFinite(outTy)) ? outTy : 0;
            var iTy = (typeof inTy === "number" && isFinite(inTy)) ? inTy : 0;
            var y1 = v0 + (oTy * x1 * dtSpanSec);
            var y2 = v1 - (iTy * inX * dtSpanSec);
            return (w0 * v0) + (w1 * y1) + (w2 * y2) + (w3 * v1);
        }
        if (v0 && v1 && typeof v0 === "object" && typeof v1 === "object" && v0.length >= 2 && v1.length >= 2) {
            // Em ponto a alça é velocidade ao longo da reta: calcula a distância andada e aplica nos dois eixos
            var dist = spanDistance(v0, v1);
            var frac = (dist > 0 && typeof outTy === "number" && typeof inTy === "number")
                ? clampUnit(evalPremiereBezierSegment(u, 0, dist, outTx, outTy, inTx, inTy, dtSpanSec) / dist)
                : (w2 + w3);
            var arrOut = [];
            for (var d = 0; d < v0.length; d++) {
                arrOut.push(Number(v0[d]) + (Number(v1[d]) - Number(v0[d])) * frac);
            }
            return arrOut;
        }
        return u < 0.5 ? v0 : v1;
    }

    function spanDistance(v0, v1) {
        if (typeof v0 === "number" && typeof v1 === "number") return v1 - v0;
        if (v0 && v1 && typeof v0 === "object" && v0.length === 2 && v1.length === 2) {
            return Math.sqrt(Math.pow(v1[0] - v0[0], 2) + Math.pow(v1[1] - v0[1], 2));
        }
        return NaN;
    }

    // Alças de um trecho para a duração que ele tem agora. A alça do arquivo é velocidade: trecho mais curto = mais rápida.
    // null = sem alças conhecidas ou Hold (não há curva a gravar)
    function spanHandles(k0, k1, seconds) {
        var dist = spanDistance(k0.value, k1.value);
        if (isNaN(dist) || !(seconds > 0) || k0.interpolation === 4) return null;
        var mean = dist / seconds;
        var scale = (k0.spanSec > 0) ? k0.spanSec / seconds : 1;
        // Medido no 26.5.4: só é reta quando as DUAS pontas são lineares; com uma curva, vale a alça guardada na linear também
        var straight = (k0.interpolation === 0 && k1.interpolation === 0);
        function side(interp, vy, vx) {
            var known = typeof vy === "number" && typeof vx === "number" && isFinite(vy) && isFinite(vx);
            if (straight || (interp === 0 && !known)) return { v: mean, x: 1 / 6 };
            return known ? { v: vy * scale, x: vx } : null;
        }
        var o = side(k0.interpolation, k0.outTangentY, k0.outTangentX);
        var n = side(k1.interpolation, k1.inTangentY, k1.inTangentX);
        if (!o || !n) return null;
        var tol = Math.max(Math.abs(mean), Math.abs(o.v), Math.abs(n.v)) * 0.001 + 0.0000001;
        return { out: o, "in": n, curved: Math.abs(o.v - mean) > tol || Math.abs(n.v - mean) > tol };
    }

    function hasCustomBezierHandles(k0, k1) {
        if (!k0 || !k1) return false;
        var h = spanHandles(k0, k1, k0.spanSec || k1.time - k0.time || 1);
        return Boolean(h && h.curved);
    }

    function expandCustomBezierKeys(dedupList, frameDur) {
        if (!dedupList || dedupList.length < 2) return dedupList;
        var safeFrame = (typeof frameDur === "number" && frameDur > 0) ? frameDur : (1 / 60);
        var out = [];
        for (var i = 0; i < dedupList.length - 1; i++) {
            var a = dedupList[i];
            var b = dedupList[i + 1];
            var dtSpan = b.time - a.time;
            var h = spanHandles(a, b, dtSpan);
            if (!h || !h.curved || dtSpan <= safeFrame * 1.5) {
                out.push(a);
                continue;
            }
            var totalFrames = Math.round(dtSpan / safeFrame);
            var step = totalFrames > 180 ? Math.ceil(totalFrames / 180) : 1;
            out.push({ time: a.time, value: a.value, interpolation: 0 });
            for (var f = step; f < totalFrames; f += step) {
                var u = f / totalFrames;
                var val = evalPremiereBezierSegment(u, a.value, b.value, h.out.x, h.out.v, h["in"].x, h["in"].v, dtSpan);
                out.push({ time: a.time + (f * safeFrame), value: val, interpolation: 0 });
            }
            if (i === dedupList.length - 2) {
                out.push({ time: b.time, value: b.value, interpolation: 0 });
            }
        }
        var lastOrig = dedupList[dedupList.length - 1];
        if (out.length === 0 || Math.abs(out[out.length - 1].time - lastOrig.time) > safeFrame * 0.25) {
            out.push(lastOrig);
        }
        return out;
    }

    // Acha, no clipe já atualizado, o efeito que ESTA etapa criou. Nunca devolve um efeito de outra etapa:
    // gravar duas vezes no mesmo efeito deixava o segundo zerado.
    // Medido no 26.5.4: em vídeo o efeito novo entra ANTES dos que já existiam; em áudio, depois.
    function findAddedComponentIndex(clip, job) {
        var count = getCollectionCount(clip && clip.components);
        var same = [];
        for (var i = 0; i < count; i++) {
            if (isSameEffect(clip.components[i], job.spec)) same.push(i);
        }
        // Falta algum: o Premiere ainda não mostrou os novos, e a posição apontaria para um efeito antigo
        if (same.length >= job.sameExpected) return same[job.order];
        // O nome interno pode variar entre idiomas/versões: usa a posição se todos os efeitos já apareceram
        var total = getCollectionCount(clip.components);
        if (total >= job.totalExpected && job.absIndex < total) {
            var byPos = clip.components[job.absIndex];
            if (byPos && job.spec.displayName && byPos.displayName === job.spec.displayName) return job.absIndex;
        }
        return -1;
    }

    // Duração do trecho no preset, antes de encaixar no clipe
    function originalSpanSec(k0, k1) {
        if (typeof k0.timeSec === "number" && typeof k1.timeSec === "number") return k1.timeSec - k0.timeSec;
        if (typeof k0.offsetFromIn === "number" && typeof k1.offsetFromIn === "number") return k1.offsetFromIn - k0.offsetFromIn;
        return 0;
    }

    function plainKey(k, next) {
        return { value: k.value, interpolation: normalizePremiereInterpType(k.interpolation), spanSec: next ? originalSpanSec(k, next) : 0,
            outTangentY: k.outTangentY, outTangentX: k.outTangentX, inTangentY: k.inTangentY, inTangentX: k.inTangentX };
    }

    function countLeadingIntrinsics(clip) {
        var n = 0;
        var total = getCollectionCount(clip && clip.components);
        while (n < total && isIntrinsicComponent(clip.components[n].matchName, clip.components[n].displayName)) n++;
        return n;
    }

    // Onde estão os efeitos que a ação pôs. Tirando esse trecho, a lista tem de ficar igual à de antes; senão devolve null
    function findAddedRange(clip, rec) {
        var names = [];
        var prev = rec.prevComponentMatchNames || [];
        var total = getCollectionCount(clip && clip.components);
        for (var i = 0; i < total; i++) names.push(String(clip.components[i].matchName || ""));
        var extra = total - prev.length;
        var ours = (typeof rec.addedCount === "number") ? rec.addedCount : extra;
        if (extra <= 0 || ours <= 0) return { from: 0, count: 0 };
        if (ours > extra) ours = extra;
        var found = -1;
        for (var pos = 0; pos <= prev.length; pos++) {
            var same = true;
            for (i = 0; i < prev.length && same; i++) same = names[i < pos ? i : i + extra] === prev[i];
            if (same) {
                found = pos;
                if (!rec.isAudio) break; // efeitos iguais: em vídeo os novos são os primeiros, em áudio os últimos
            }
        }
        if (found < 0) return null;
        // O que a pessoa pôs à mão depois fica do lado de fora dos nossos
        return { from: rec.isAudio ? found : found + extra - ours, count: ours };
    }

    function countSimplifiedCurves(params) {
        var n = 0;
        for (var p = 0; params && p < params.length; p++) {
            var kfs = params[p] && params[p].keyframes;
            for (var k = 0; kfs && k < kfs.length - 1; k++) {
                var h = spanHandles(plainKey(kfs[k], kfs[k + 1]), plainKey(kfs[k + 1]), originalSpanSec(kfs[k], kfs[k + 1]) || 1);
                if (h && h.curved) { n++; break; }
            }
        }
        return n;
    }

    function applyPresetToClips(seq, targetClips, preset, knownTracks) {
        var components = (preset && preset.components) ? preset.components : [];
        var anchorMode = (preset && preset.anchorMode) ? preset.anchorMode : "anchor_in";
        var bakeBezier = Boolean(preset && preset.bakeBezier);
        var out = { appliedEffects: 0, appliedParams: 0, skippedParams: 0, appliedTransitions: 0, pendingParams: 0, simplifiedCurves: 0, errors: [] };
        for (var c = 0; c < targetClips.length; c++) {
            var clip = targetClips[c];
            var trackHint = (knownTracks && typeof knownTracks[c] === "number") ? knownTracks[c] : -1;
            var clipIsAudio = isAudioTrackItem(clip);
            // Uma busca por clipe, não uma por efeito
            if (trackHint < 0) trackHint = findDomClipTrackIndex(clip, seq, clipIsAudio);
            var channelType = clipIsAudio ? getClipChannelType(clip) : -1;
            var totalBefore = getCollectionCount(clip.components);
            var jobs = [];
            var added = 0;
            var i, j;

            // 1) Adiciona todos os efeitos; 2) só depois preenche os parâmetros, com o clipe relido.
            // A lista do preset está na ordem do clipe: em vídeo cada novo entra na frente, então começa pelo último
            for (var step = 0; step < components.length; step++) {
                var spec = components[clipIsAudio ? step : components.length - 1 - step];
                if (!spec || (spec.mediaType === "audio") !== clipIsAudio) continue;
                if (clipIsAudio) spec = pickChannelVariant(spec, channelType);
                if (spec.transitionDurationSec > 0) {
                    var trName = getQeTransition(spec.displayName, clipIsAudio) ? spec.displayName : "Impact " + spec.displayName;
                    var trRes = applyTransitionInternal(seq, clip, trName, anchorMode === "anchor_out" ? "end" : "start",
                        Math.max(1, Math.round(spec.transitionDurationSec / getFrameDurationSec(seq))), clipIsAudio, trackHint);
                    if (trRes.ok) {
                        out.appliedTransitions++;
                        out.errors.push("A transição " + spec.displayName + " entrou com os ajustes padrão: o Premiere não deixa scripts mudarem os ajustes de uma transição.");
                    } else {
                        out.errors.push("Transição não encontrada: " + spec.displayName);
                    }
                    continue;
                }
                if (isIntrinsicComponent(spec.matchName, spec.displayName)) {
                    jobs.push({ spec: spec, builtin: true });
                    continue;
                }
                var before = null;
                for (j = 0; j < jobs.length; j++) {
                    if (!jobs[j].builtin && (spec.matchName ? jobs[j].spec.matchName === spec.matchName : jobs[j].spec.displayName === spec.displayName)) before = jobs[j];
                }
                var sameBefore = before ? before.sameBefore : listSameEffect(clip, spec).length;
                var addRes = applyEffectInternal(seq, clip, spec.matchName, spec.displayName, clipIsAudio, trackHint);
                if (!addRes.ok) {
                    out.errors.push(addRes.error);
                    continue;
                }
                out.appliedEffects++;
                jobs.push({ spec: spec, builtin: false, sameBefore: sameBefore, addIndex: added });
                added++;
            }
            var lead = countLeadingIntrinsics(clip);
            for (i = 0; i < jobs.length; i++) {
                if (jobs[i].builtin) continue;
                var sameAdded = 0;
                var rank = 0;
                for (j = 0; j < jobs.length; j++) {
                    if (jobs[j].builtin || !isSameEffect(jobs[j].spec, jobs[i].spec)) continue;
                    sameAdded++;
                    if (clipIsAudio ? j < i : j > i) rank++;
                }
                jobs[i].order = clipIsAudio ? jobs[i].sameBefore + rank : rank;
                jobs[i].sameExpected = jobs[i].sameBefore + sameAdded;
                jobs[i].absIndex = clipIsAudio ? totalBefore + jobs[i].addIndex : lead + (added - 1 - jobs[i].addIndex);
            }

            if (added > 0) {
                var freshClip = refreshDomClipRef(seq, clip, clipIsAudio, trackHint);
                if (freshClip) clip = freshClip;
            }
            var pendingJobs = [];
            for (j = 0; j < jobs.length; j++) {
                var job = jobs[j];
                job.totalExpected = totalBefore + added;
                if (!job.spec.params || !job.spec.params.length) continue;
                if (!bakeBezier) out.simplifiedCurves += countSimplifiedCurves(job.spec.params);
                var targetIndex = job.builtin
                    ? findComponentIndex(clip, job.spec.matchName, job.spec.displayName)
                    : findAddedComponentIndex(clip, job);
                var target = targetIndex >= 0 ? clip.components[targetIndex] : null;
                if (target) {
                    var done = applyComponentParams(target, job.spec.params, clip, anchorMode, seq, bakeBezier, { trackIndex: trackHint, compIndex: targetIndex });
                    out.appliedParams += done.applied;
                    out.skippedParams += done.skipped;
                    if (done.problems.length) out.errors.push((job.spec.displayName || job.spec.matchName) + ": não gravou " + done.problems.join(", "));
                } else if (job.builtin) {
                    out.errors.push("Efeito não encontrado no clipe: " + (job.spec.displayName || job.spec.matchName));
                } else {
                    pendingJobs.push(job);
                }
            }
            if (pendingJobs.length > 0) {
                out.pendingParams += pendingJobs.length;
                pendingPresetParams.push({
                    clipRef: captureClipUndoRecord(clip, seq, trackHint),
                    jobs: pendingJobs,
                    anchorMode: anchorMode,
                    bakeBezier: bakeBezier
                });
            }
        }
        return out;
    }

    // O Premiere às vezes só mostra o efeito recém-criado depois que o script termina.
    // O serviço chama esta função em seguida para preencher o que ficou faltando.
    function completePendingParams() {
        var list = pendingPresetParams;
        pendingPresetParams = [];
        try {
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var applied = 0;
            var warnings = [];
            undoStart();
            try {
                for (var i = 0; i < list.length; i++) {
                    var entry = list[i];
                    var sameSeq = entry.clipRef && (!entry.clipRef.seqId || entry.clipRef.seqId === String(seq.sequenceID || ""));
                    var clip = sameSeq ? findClipFromUndoRecord(seq, entry.clipRef) : null;
                    for (var j = 0; j < entry.jobs.length; j++) {
                        var job = entry.jobs[j];
                        var targetIndex = clip ? findAddedComponentIndex(clip, job) : -1;
                        var target = targetIndex >= 0 ? clip.components[targetIndex] : null;
                        if (target) {
                            var done = applyComponentParams(target, job.spec.params, clip, entry.anchorMode, seq, entry.bakeBezier, { trackIndex: entry.clipRef.trackIndex, compIndex: targetIndex });
                            applied += done.applied;
                            if (done.problems.length) warnings.push((job.spec.displayName || job.spec.matchName) + ": não gravou " + done.problems.join(", "));
                        } else {
                            warnings.push("O efeito " + (job.spec.displayName || job.spec.matchName) + " entrou sem os valores do preset.");
                        }
                    }
                }
            } finally {
                undoEnd();
            }
            return ok({ appliedParams: applied, warnings: warnings });
        } catch (e) {
            return fail(e.message);
        }
    }

    function findOrCreateBin(binName, autoCreate) {
        var root = app.project.rootItem;
        if (!binName) return root;
        for (var i = 0; i < root.children.numItems; i++) {
            var ch = root.children[i];
            if (ch.type === ProjectItemType.BIN && ch.name === binName) {
                return ch;
            }
        }
        if (autoCreate) {
            return root.createBin(binName);
        }
        return root;
    }

    var qeListCache = {};

    function readQeList(kind) {
        try {
            if (kind === "audioFx") return listToArray(qe.project.getAudioEffectList());
            if (kind === "videoFx") return listToArray(qe.project.getVideoEffectList());
            if (kind === "audioTr") return listToArray(qe.project.getAudioTransitionList());
            return listToArray(qe.project.getVideoTransitionList());
        } catch (e) { return []; }
    }

    function looseName(s) {
        return String(s || "").toLowerCase().replace(/\s+/g, " ").replace(/^ | $/g, "");
    }

    // Nome exato como o Premiere lista, ou "" se não estiver instalado
    function resolveQeName(kind, name) {
        for (var pass = 0; pass < 2; pass++) {
            if (pass === 1 || !qeListCache[kind] || !qeListCache[kind].length) qeListCache[kind] = readQeList(kind);
            var list = qeListCache[kind];
            var i;
            for (i = 0; i < list.length; i++) if (list[i] === name) return list[i];
            for (i = 0; i < list.length; i++) if (looseName(list[i]) === looseName(name)) return list[i];
        }
        return "";
    }

    // As buscas de áudio e de transição aceitam UM argumento: com dois o Premiere recusa a chamada.
    // Para nome inexistente ele devolve um objeto vazio, por isso o resultado só vale com nome.
    function qeLookup(kind, name) {
        function call(n, flag) {
            try {
                if (kind === "audioFx") return qe.project.getAudioEffectByName(n);
                if (kind === "audioTr") return qe.project.getAudioTransitionByName(n);
                if (kind === "videoTr") return qe.project.getVideoTransitionByName(n);
                return flag === undefined ? qe.project.getVideoEffectByName(n) : qe.project.getVideoEffectByName(n, flag);
            } catch (e) { return null; }
        }
        function named(o) {
            try { return Boolean(o && o.name); } catch (e) { return false; }
        }
        if (!name || !ensureQE()) return null;
        var flags = kind === "videoFx" ? [true, false, undefined] : [undefined];
        var found = null;
        for (var f = 0; f < flags.length; f++) {
            found = call(name, flags[f]);
            if (named(found)) return found;
        }
        var listed = resolveQeName(kind, name);
        if (!listed) return null;
        for (f = 0; f < flags.length; f++) {
            var again = call(listed, flags[f]);
            if (named(again)) return again;
            if (again) found = again;
        }
        return found || null;
    }

    function getQeEffect(nameOrMatch, isAudio) {
        return qeLookup(isAudio ? "audioFx" : "videoFx", nameOrMatch);
    }

    function getQeTransition(name, isAudio) {
        return qeLookup(isAudio ? "audioTr" : "videoTr", name);
    }

    function sanitizeFileName(rawName) {
        var s = String(rawName || "snapshot");
        return s.replace(/[<>:"\/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, "_");
    }

    function listToArray(qeList) {
        var arr = [];
        if (!qeList) return arr;
        // Premiere Pro QE get*List() returns JS Array (.length) on modern versions and collection (.numItems) on older ones
        var count = (typeof qeList.length === "number") ? qeList.length : (typeof qeList.numItems === "number" ? qeList.numItems : 0);
        for (var i = 0; i < count; i++) {
            var item = qeList[i];
            if (item !== undefined && item !== null) {
                var s = String(item);
                if (s) arr.push(s);
            }
        }
        return arr;
    }

    function findComponentByNameOrMatch(clip, matchName, displayName) {
        var index = findComponentIndex(clip, matchName, displayName);
        return index >= 0 ? clip.components[index] : null;
    }

    function findComponentIndex(clip, matchName, displayName) {
        if (!clip || !clip.components) return -1;
        // Prefer exact matchName first to avoid substring collisions across languages
        for (var i = clip.components.numItems - 1; i >= 0; i--) {
            var comp = clip.components[i];
            if (matchName && comp.matchName === matchName) return i;
        }
        for (var j = clip.components.numItems - 1; j >= 0; j--) {
            var comp2 = clip.components[j];
            if (displayName && comp2.displayName === displayName) return j;
        }
        return -1;
    }

    var PROP_LOCALE_ALIASES = {
        "Scale": ["Escala", "Scale Height", "Altura da escala"],
        "Escala": ["Scale", "Scale Height", "Altura da escala"],
        "Scale Height": ["Scale", "Escala", "Altura da escala"],
        "Scale Width": ["Largura da escala"],
        "Uniform Scale": ["Escala uniforme"],
        "Escala uniforme": ["Uniform Scale"],
        "Position": ["Posição", "Posicao"],
        "Posição": ["Position"],
        "Posicao": ["Position"],
        "Opacity": ["Opacidade"],
        "Opacidade": ["Opacity"],
        "Rotation": ["Rotação", "Rotacao"],
        "Rotação": ["Rotation"],
        "Rotacao": ["Rotation"],
        "Anchor Point": ["Ponto de ancoragem", "Ponto de Ancoragem"],
        "Ponto de ancoragem": ["Anchor Point"],
        "Ponto de Ancoragem": ["Anchor Point"]
    };

    function findPropertyByExactOrAlias(comp, specName) {
        if (!comp || !comp.properties || !specName) return null;
        var pCount = getCollectionCount(comp.properties);
        for (var i = 0; i < pCount; i++) {
            var prop = comp.properties[i];
            if (prop && prop.displayName === specName) return prop;
        }
        var aliases = PROP_LOCALE_ALIASES[specName];
        if (aliases) {
            for (var a = 0; a < aliases.length; a++) {
                var targetName = aliases[a];
                for (var j = 0; j < pCount; j++) {
                    var prop2 = comp.properties[j];
                    if (prop2 && prop2.displayName === targetName) return prop2;
                }
            }
        }
        return null;
    }

    function findUnusedProperty(comp, spec, usedPropIndices) {
        if (!comp || !comp.properties || !spec) return null;
        var pCount = getCollectionCount(comp.properties);
        // Mesmo número de propriedades = mesma ordem. O nome não serve: muda com Uniform Scale e com o idioma
        if (typeof spec.propIndex === "number" && spec.propCount === pCount && spec.propIndex >= 0 && spec.propIndex < pCount) {
            var tIdx = String(spec.propIndex);
            if (!usedPropIndices[tIdx] && comp.properties[spec.propIndex]) {
                usedPropIndices[tIdx] = true;
                usedPropIndices.last = Number(tIdx);
                return comp.properties[spec.propIndex];
            }
        }
        if (!spec.name) return null;
        var specName = String(spec.name);
        var aliases = PROP_LOCALE_ALIASES[specName] || [];

        function nameMatches(pn) {
            if (pn === specName) return true;
            for (var a = 0; a < aliases.length; a++) {
                if (pn === aliases[a]) return true;
            }
            return false;
        }

        if (typeof spec.propIndex === "number" && Math.floor(spec.propIndex) === spec.propIndex && spec.propIndex >= 0 && spec.propIndex < pCount) {
            var kIdx = String(spec.propIndex);
            if (!usedPropIndices[kIdx]) {
                var pAt = comp.properties[spec.propIndex];
                if (pAt && nameMatches(String(pAt.displayName || ""))) {
                    usedPropIndices[kIdx] = true;
                usedPropIndices.last = Number(kIdx);
                    return pAt;
                }
            }
        }

        for (var ex = 0; ex < pCount; ex++) {
            if (!usedPropIndices[String(ex)] && comp.properties[ex] && String(comp.properties[ex].displayName || "") === specName) {
                usedPropIndices[String(ex)] = true;
                usedPropIndices.last = Number(String(ex));
                return comp.properties[ex];
            }
        }
        for (var i = 0; i < pCount; i++) {
            var ki = String(i);
            if (usedPropIndices[ki]) continue;
            var prop = comp.properties[i];
            if (prop && nameMatches(String(prop.displayName || ""))) {
                usedPropIndices[ki] = true;
                usedPropIndices.last = Number(ki);
                return prop;
            }
        }
        // Presets antigos não guardam a quantidade de propriedades. Com Uniform Scale ligado (padrão do efeito recém-criado)
        // o Premiere deixa "Scale Width" sem nome: a posição salva resolve
        if (spec.propCount === undefined && typeof spec.propIndex === "number" && spec.propIndex >= 0 && spec.propIndex < pCount) {
            var pBlank = comp.properties[spec.propIndex];
            if (!usedPropIndices[String(spec.propIndex)] && pBlank && !String(pBlank.displayName || "")) {
                usedPropIndices[String(spec.propIndex)] = true;
                usedPropIndices.last = Number(String(spec.propIndex));
                return pBlank;
            }
        }
        return null;
    }

    function isDefaultParamValue(pName, val) {
        if (pName === "Opacity" || pName === "Opacidade") return Number(val) === 100;
        if (pName === "Blend Mode" || pName === "Modo de mesclagem") return Number(val) === 18;
        if (pName === "Scale" || pName === "Escala" || pName === "Scale Height" || pName === "Scale Width") return Number(val) === 100;
        if (pName === "Uniform Scale" || pName === "Escala uniforme") return Boolean(val) === true;
        if (pName === "Rotation" || pName === "Rotação" || pName === "Rotacao") return Number(val) === 0;
        if (pName === "Anti-flicker Filter") return Number(val) === 0;
        if (pName === "Crop Left" || pName === "Crop Top" || pName === "Crop Right" || pName === "Crop Bottom") return Number(val) === 0;
        if (pName === "Position" || pName === "Posição" || pName === "Anchor Point" || pName === "Ponto de ancoragem") {
            if (val && typeof val === "object" && val.length >= 2) {
                return Math.abs(Number(val[0]) - 0.5) < 0.0001 && Math.abs(Number(val[1]) - 0.5) < 0.0001;
            }
        }
        return false;
    }

    // Anota a propriedade se algum trecho tem curva; prepareNativeCurves descreve tudo depois que o script termina
    function queueCurve(comp, item, clip, seq, where) {
        var curved = false;
        for (var i = 0; i < item.keys.length - 1 && !curved; i++) curved = hasCustomBezierHandles(item.keys[i], item.keys[i + 1]);
        if (!curved || !where || !seq) return;
        pendingCurves.push({
            clipRef: {
                seqId: String(seq.sequenceID || ""), trackIndex: where.trackIndex, isAudio: false, nodeId: String(clip.nodeId || ""),
                startTicks: String(clip.start.ticks), endTicks: String(clip.end.ticks), clipName: String(clip.name || "")
            },
            compIndex: where.compIndex, propIndex: item.propIndex,
            compMatch: String(comp.matchName || ""), name: String(comp.displayName || comp.matchName || "") + " > " + item.name, keys: item.keys
        });
    }

    // O motor confere clipe, efeito, propriedade e keyframes antes de tocar em algo: aqui só vai o que está no clipe agora
    function prepareNativeCurves() {
        var jobs = pendingCurves;
        pendingCurves = [];
        try {
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var seqId = String(seq.sequenceID || "");
            var frameDur = getFrameDurationSec(seq);
            var items = [];
            var errors = [];
            var byKey = {};
            for (var j = 0; j < jobs.length; j++) {
                var job = jobs[j];
                var why = "O clipe mudou durante a aplicação.";
                try {
                    var found = (!job.clipRef.seqId || job.clipRef.seqId === seqId) ? locateFromUndoRecord(seq, job.clipRef) : { item: null };
                    var clip = found.item;
                    var comp = clip && job.compIndex >= 0 ? clip.components[job.compIndex] : null;
                    if (!comp || String(comp.matchName || "") !== job.compMatch) throw new Error(why);
                    var ordinal = 0;
                    for (var c = 0; c < job.compIndex; c++) {
                        if (String(clip.components[c].matchName || "") === job.compMatch) ordinal++;
                    }
                    var prop = comp.properties[job.propIndex];
                    var live = prop.getKeys();
                    var ticks = [];
                    for (c = 0; c < live.length; c++) ticks.push(String(live[c].ticks));
                    var at = [];
                    for (var k = 0; k < job.keys.length; k++) {
                        at[k] = -1;
                        for (c = 0; c < live.length; c++) {
                            var d = Math.abs(Number(live[c].seconds) - job.keys[k].time);
                            if (d < frameDur * 0.6 && (at[k] < 0 || d < Math.abs(Number(live[at[k]].seconds) - job.keys[k].time))) at[k] = c;
                        }
                    }
                    var id = [found.track, String(clip.start.ticks), job.compIndex, job.propIndex].join("|");
                    var spans = byKey[id] ? byKey[id].spans : [];
                    var usable = 0;
                    for (k = 0; k < job.keys.length - 1; k++) {
                        // Só trechos sem outro keyframe no meio (a propriedade podia já ter animação)
                        if (at[k] < 0 || at[k + 1] !== at[k] + 1) continue;
                        var h = spanHandles(job.keys[k], job.keys[k + 1], (Number(ticks[at[k + 1]]) - Number(ticks[at[k]])) / TICKS_PER_SEC);
                        if (!h) continue;
                        if (h.curved) usable++;
                        var span = { start: ticks[at[k]], end: ticks[at[k + 1]], handles: { out: h.out, "in": h["in"] } };
                        for (c = 0; c < spans.length && spans[c].start !== span.start; c++) {}
                        spans[c] = span; // dois presets no mesmo trecho: vale o último
                    }
                    if (!usable) { why = "Os keyframes não ficaram onde o preset pede."; throw new Error(why); }
                    if (byKey[id]) { byKey[id].target.keyTicks = ticks; continue; }
                    byKey[id] = {
                        name: job.name, spans: spans,
                        target: {
                            sequenceId: seqId, trackIndex: found.track, clipStart: String(clip.start.ticks), clipEnd: String(clip.end.ticks),
                            compMatch: job.compMatch, compOrdinal: ordinal, paramIndex: job.propIndex, paramName: String(prop.displayName || ""), keyTicks: ticks
                        }
                    };
                    items.push(byKey[id]);
                } catch (eJob) {
                    errors.push({ name: job.name, code: "HOST", error: String(eJob.message || eJob) });
                }
            }
            // Trecho de um preset anterior que o seguinte dividiu ao meio não vale mais
            for (j = 0; j < items.length; j++) {
                var good = [];
                for (k = 0; k < items[j].spans.length; k++) {
                    var kt = items[j].target.keyTicks;
                    for (c = 0; c < kt.length && kt[c] !== items[j].spans[k].start; c++) {}
                    if (c < kt.length - 1 && kt[c + 1] === items[j].spans[k].end) good.push(items[j].spans[k]);
                }
                items[j].spans = good;
            }
            return ok({ items: items, errors: errors });
        } catch (e) {
            return fail(e.message);
        }
    }

    function hasSequenceNamed(name) {
        var list = app.project.sequences;
        var n = (list && typeof list.numSequences === "number") ? list.numSequences : getCollectionCount(list);
        for (var i = 0; i < n; i++) {
            if (list[i] && String(list[i].name) === name) return true;
        }
        return false;
    }

    // Tira do projeto e do histórico a importação temporária do motor. Só vale se o que saiu foi mesmo ela.
    function motorUndoImport(payloadJson) {
        try {
            var name = String(safeParse(payloadJson).name || "");
            if (!/^TTM Motor [a-z0-9-]{6,60}$/.test(name)) return fail("Pedido inválido.");
            if (!hasSequenceNamed(name)) return fail("Importação temporária não encontrada.");
            app.enableQE();
            qe.project.undo();
            if (hasSequenceNamed(name)) {
                try { qe.project.redo(); } catch (eRedo) {}
                return fail("Outra ação aconteceu no Premiere ao mesmo tempo. Tente de novo.");
            }
            return ok({});
        } catch (e) {
            return fail(e.message);
        }
    }

    // Desfaz a gravação que o Premiere aceitou sem guardar os keyframes
    function motorUndoStep() {
        try {
            app.enableQE();
            qe.project.undo();
            return ok({});
        } catch (e) {
            return fail(e.message);
        }
    }

    function applyComponentParams(comp, params, clip, anchorMode, seq, bakeBezier, where) {
        var applied = 0;
        var skipped = 0;
        var problems = [];
        var uniformOn = false;
        for (var us = 0; us < params.length; us++) {
            if (params[us] && (params[us].name === "Uniform Scale" || params[us].name === "Escala uniforme") && params[us].value === true) uniformOn = true;
        }
        var clipInSec = clip.inPoint.seconds;
        var clipOutSec = (clip.outPoint && typeof clip.outPoint.seconds === "number") ? clip.outPoint.seconds : 0;
        var timelineDurSec = 0;
        try { timelineDurSec = Number(clip.end.seconds) - Number(clip.start.seconds); } catch (eTd) {}
        var isAdjClip = false;
        try {
            if (typeof clip.isAdjustmentLayer === "function" && clip.isAdjustmentLayer()) isAdjClip = true;
        } catch (eAdj) {}
        if (!isAdjClip && clip.isAdjustmentLayerClip) isAdjClip = true;
        if (!isAdjClip && clipInSec >= 3599) isAdjClip = true;

        // Adjustment Layers start at inPoint 3600s and outPoint may lag after resizing end; prefer visible timeline duration
        var clipDurationSec = 0;
        if (isAdjClip && timelineDurSec > 0) {
            clipDurationSec = timelineDurSec;
        } else {
            // Source-media duration handles speed-changed clips (e.g. 200%/50%) accurately
            clipDurationSec = clipOutSec - clipInSec;
            if (clipDurationSec <= 0) {
                clipDurationSec = timelineDurSec;
            }
        }
        if (clipDurationSec <= 0) clipDurationSec = 1;
        var frameDur = seq ? getFrameDurationSec(seq) : (1 / 60);

        // Order "Uniform Scale" BEFORE Scale / Scale Width / Scale Height so non-uniform keyframes unlock cleanly
        var orderedParams = [];
        var otherParams = [];
        for (var op = 0; op < params.length; op++) {
            var sp0 = params[op];
            if (sp0 && (sp0.name === "Uniform Scale" || sp0.name === "Escala uniforme")) {
                orderedParams.push(sp0);
            } else {
                otherParams.push(sp0);
            }
        }
        for (var op2 = 0; op2 < otherParams.length; op2++) {
            orderedParams.push(otherParams[op2]);
        }

        // Queue all writes and flush updateUI=true ONLY on the very last write to avoid N synchronous redraws
        var pendingWrites = [];
        var usedPropIndices = {};
        var blendModeApplied = false;
        var compMatchName = String(comp.matchName || "");

        for (var p = 0; p < orderedParams.length; p++) {
            var spec = orderedParams[p];
            if (!spec) continue;
            var hasKeys = Boolean(spec.keyframes && spec.keyframes.length > 0);
            var ct = spec.controlType;
            // Títulos de grupo, botões e dados internos não são valores graváveis
            if (!hasKeys && compMatchName !== "AE.ADBE Opacity" && (ct === 9 || ct === 11 || ct === 12 || ct === 13 || ct === 16 || ct === 22)) continue;
            // Com Uniform Scale ligado o Premiere desativa a largura
            if (uniformOn && spec.name === "Scale Width") continue;
            // Legacy preset protection: Premiere exposes a duplicate shadow "Blend Mode" (= 0 = Color) in AE.ADBE Opacity
            if (compMatchName === "AE.ADBE Opacity" && (spec.name === "Blend Mode" || spec.name === "Modo de mesclagem")) {
                if (blendModeApplied) {
                    skipped++;
                    continue;
                }
                blendModeApplied = true;
            }
            var targetProp = findUnusedProperty(comp, spec, usedPropIndices);
            if (!targetProp) {
                skipped++;
                if (hasKeys) problems.push(spec.name || "parâmetro animado");
                continue;
            }
            if (spec.keyframes && spec.keyframes.length > 0 && typeof targetProp.setTimeVarying === "function") {
                // Snap to frame grid and deduplicate clamped timestamps (keeps last value per frame)
                var dedupList = [];
                var dedupIndexByFrame = {};
                for (var k = 0; k < spec.keyframes.length; k++) {
                    var kf = spec.keyframes[k];
                    var relTime = 0;
                    if (anchorMode === "anchor_out" && typeof kf.offsetFromOut === "number") {
                        relTime = clipDurationSec - kf.offsetFromOut;
                    } else if (anchorMode === "scale" && typeof kf.normalizedRatio === "number") {
                        relTime = kf.normalizedRatio * clipDurationSec;
                    } else if (typeof kf.offsetFromIn === "number") {
                        relTime = kf.offsetFromIn;
                    } else if (typeof kf.timeSec === "number") {
                        relTime = kf.timeSec;
                    }
                    if (relTime < 0) relTime = 0;
                    if (relTime > clipDurationSec) relTime = clipDurationSec;
                    var frameBucket = Math.round(relTime / frameDur);
                    var absTime = clipInSec + (frameBucket * frameDur);
                    var bKey = String(frameBucket);
                    var kfInterp = normalizePremiereInterpType(kf.interpolation);
                    var kfItem = { time: absTime, value: kf.value, interpolation: kfInterp };
                    if (typeof kf.inTangentY === "number" && isFinite(kf.inTangentY)) kfItem.inTangentY = kf.inTangentY;
                    if (typeof kf.inTangentX === "number" && isFinite(kf.inTangentX)) kfItem.inTangentX = kf.inTangentX;
                    if (typeof kf.outTangentY === "number" && isFinite(kf.outTangentY)) kfItem.outTangentY = kf.outTangentY;
                    if (typeof kf.outTangentX === "number" && isFinite(kf.outTangentX)) kfItem.outTangentX = kf.outTangentX;
                    kfItem.source = kf;
                    if (dedupIndexByFrame[bKey] !== undefined) {
                        dedupList[dedupIndexByFrame[bKey]] = kfItem;
                    } else {
                        dedupIndexByFrame[bKey] = dedupList.length;
                        dedupList.push(kfItem);
                    }
                }
                for (k = 0; k < dedupList.length - 1; k++) dedupList[k].spanSec = originalSpanSec(dedupList[k].source, dedupList[k + 1].source);
                if (bakeBezier && dedupList.length >= 2) {
                    dedupList = expandCustomBezierKeys(dedupList, frameDur);
                }
                pendingWrites.push({ isKf: true, prop: targetProp, name: spec.name, propIndex: usedPropIndices.last, keys: dedupList });
            } else if (spec.value !== null && spec.value !== undefined) {
                var staticEntry = { isKf: false, prop: targetProp, value: spec.value };
                if (spec.colorRgba && spec.colorRgba.length === 4) {
                    staticEntry.colorRgba = spec.colorRgba;
                }
                pendingWrites.push(staticEntry);
            }
        }

        // Efeitos de áudio têm centenas de valores (FFT Filter: 267), quase todos já no padrão do efeito.
        // Grava só os diferentes e redesenha a tela uma vez, no último.
        var lastStaticAudio = -1;
        if (isAudioTrackItem(clip)) {
            for (var ws = 0; ws < pendingWrites.length; ws++) {
                if (pendingWrites[ws].isKf || pendingWrites[ws].colorRgba) continue;
                try {
                    var cur = pendingWrites[ws].prop.getValue();
                    var want = pendingWrites[ws].value;
                    // Escala de 0 a 1: a tolerância precisa ser bem menor que a dos vídeos
                    if (cur === want || (typeof cur === "number" && typeof want === "number" && Math.abs(cur - want) < 0.0000005)) {
                        pendingWrites[ws].same = true;
                        continue;
                    }
                    if ((typeof cur === "boolean") !== (typeof want === "boolean")) continue; // será pulado na gravação
                } catch (eSame) {}
                pendingWrites[ws].quiet = true;
                lastStaticAudio = ws;
            }
            if (lastStaticAudio >= 0) pendingWrites[lastStaticAudio].quiet = false;
        }

        for (var wi = 0; wi < pendingWrites.length; wi++) {
            var item = pendingWrites[wi];
            if (item.same) {
                applied++;
                continue;
            }
            try {
                if (item.isKf) {
                    item.prop.setTimeVarying(true);
                    var canInterp = (typeof item.prop.setInterpolationTypeAtKey === "function");
                    var kLen = item.keys.length;
                    for (var ki = 0; ki < kLen; ki++) {
                        // Batch intermediate keyframes, flush UI on the last keyframe of EACH animated property
                        var isLastKfOfProp = (ki === kLen - 1);
                        var kTime = item.keys[ki].time;
                        var tObj = seq ? makeTime(kTime, seq) : kTime;
                        item.keys[ki].ref = safeAddAndSetKey(item.prop, kTime, tObj, item.keys[ki].value, isLastKfOfProp && !canInterp);
                        item.keys[ki].tObj = tObj;
                    }
                    // O tipo só é definido com todos os keyframes no lugar
                    for (ki = 0; canInterp && ki < kLen; ki++) {
                        safeSetInterp(item.prop, item.keys[ki].ref, item.keys[ki].tObj, item.keys[ki].interpolation, ki === kLen - 1);
                    }
                    // Confere no próprio Premiere em vez de supor que gravou
                    var written = null;
                    try { written = item.prop.getKeys ? item.prop.getKeys() : null; } catch (eGk) {}
                    if (typeof item.prop.getKeys === "function" && (!written || written.length < kLen)) {
                        problems.push(item.name + " (" + (written ? written.length : 0) + " de " + kLen + " keyframes)");
                    }
                    if (!bakeBezier && !isAudioTrackItem(clip)) queueCurve(comp, item, clip, seq, where);
                    applied++;
                } else {
                    if (item.colorRgba && item.colorRgba.length === 4 && typeof item.prop.setColorValue === "function") {
                        item.prop.setColorValue(item.colorRgba[0], item.colorRgba[1], item.colorRgba[2], item.colorRgba[3], true);
                        applied++;
                    } else {
                        // Guard against Premiere's boolean group-closing sentinel overwriting a numeric param (e.g. duplicate "Random Seed" = false)
                        if (typeof item.value === "boolean" || typeof item.value === "number") {
                            var liveVal = undefined;
                            try { liveVal = item.prop.getValue(); } catch (eLv) {}
                            if (liveVal !== undefined && liveVal !== null && (typeof liveVal === "boolean") !== (typeof item.value === "boolean")) {
                                skipped++;
                                continue;
                            }
                        }
                        // Always pass updateUI=true on static params so Effect Controls redraws even if a later sentinel fails
                        item.prop.setValue(item.value, !item.quiet);
                        applied++;
                    }
                }
            } catch (e) {
                skipped++;
                if (item.isKf) problems.push(item.name || "parâmetro animado");
            }
        }
        return { applied: applied, skipped: skipped, problems: problems };
    }

    function ping() {
        var seq = getActiveSequence();
        var sel = getSelectedClips(seq);
        var qeOk = ensureQE();
        return ok({
            hasProject: Boolean(app && app.project && app.project.name),
            projectName: (app && app.project && app.project.name) ? String(app.project.name) : "",
            projectPath: (app && app.project && app.project.path) ? String(app.project.path) : "",
            hasSequence: Boolean(seq),
            sequenceName: seq ? String(seq.name) : "",
            selectedCount: sel.length,
            qeAvailable: qeOk,
            undeadAvailable: hasUndead()
        });
    }

    function getCatalog() {
        if (!ensureQE()) {
            return fail("QE DOM indisponível no Premiere Pro.");
        }
        try {
            var videoEffects = listToArray(qe.project.getVideoEffectList());
            var audioEffects = listToArray(qe.project.getAudioEffectList());
            var videoTransitions = listToArray(qe.project.getVideoTransitionList());
            var audioTransitions = listToArray(qe.project.getAudioTransitionList());
            return ok({
                videoEffects: videoEffects,
                audioEffects: audioEffects,
                videoTransitions: videoTransitions,
                audioTransitions: audioTransitions,
                totalCount: videoEffects.length + audioEffects.length + videoTransitions.length + audioTransitions.length
            });
        } catch (e) {
            return fail("Erro ao listar efeitos: " + e.message);
        }
    }

    function applyEffectInternal(seq, clip, matchName, displayName, isAudio, knownTrackIdx) {
        var qeClip = findMatchingQeClip(clip, seq, knownTrackIdx);
        if (!qeClip) return { ok: false, error: "Clipe não localizado no QE DOM." };
        var eff = getQeEffect(matchName || displayName, isAudio);
        if (!eff && displayName && matchName) {
            eff = getQeEffect(displayName, isAudio);
        }
        if (!eff) return { ok: false, error: "Efeito não encontrado: " + (displayName || matchName) };
        if (isAudio) {
            qeClip.addAudioEffect(eff);
        } else {
            qeClip.addVideoEffect(eff);
        }
        var addedTo = String(clip.nodeId || "");
        if (addedTo) addedCounter[addedTo] = (addedCounter[addedTo] || 0) + 1;
        return { ok: true, name: String(eff.name) };
    }

    function applyEffect(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            if (clips.length === 0) return fail("Selecione pelo menos um clipe na timeline.");
            var isAudio = payload.mediaType === "audio";

            undoStart();
            var appliedCount = 0;
            var errors = [];
            var undoRecords = [];
            addedCounter = {};
            for (var i = 0; i < clips.length; i++) {
                var clip = clips[i];
                if (isAudio !== isAudioTrackItem(clip)) continue;
                var uRec = captureClipUndoRecord(clip, seq, -1);
                var r = applyEffectInternal(seq, clip, payload.matchName, payload.displayName || payload.name, isAudio, uRec ? uRec.trackIndex : -1);
                if (r.ok) {
                    appliedCount++;
                    if (uRec) undoRecords.push(uRec);
                } else {
                    errors.push(r.error);
                }
            }
            undoEnd();

            if (appliedCount === 0) {
                return fail(errors.length ? errors[0] : "Nenhum clipe compatível selecionado.");
            }
            if (undoRecords.length > 0) {
                pushApplyUndoEntry({
                    kind: "effect",
                    name: payload.displayName || payload.name || payload.matchName || "Efeito",
                    clipRecords: undoRecords,
                    placedAdjRecords: []
                });
            }
            return ok({ appliedCount: appliedCount, name: payload.displayName || payload.name || payload.matchName });
        } catch (e) {
            undoEnd();
            return fail(e.message);
        }
    }

    function applyTransitionInternal(seq, clip, name, position, durationFrames, isAudio, knownTrackIdx) {
        var qeClip = findMatchingQeClip(clip, seq, knownTrackIdx);
        if (!qeClip) return { ok: false, error: "Clipe não localizado no QE DOM." };
        var trans = getQeTransition(name, isAudio);
        if (!trans) return { ok: false, error: "Transição não encontrada: " + name };
        var tcStr = formatFramesTimecode(durationFrames, seq);
        var pos = position || "start";
        var atStart = (pos === "start" || pos === "both");
        var atEnd = (pos === "end" || pos === "both");
        if (atStart) qeClip.addTransition(trans, true, tcStr);
        if (atEnd) qeClip.addTransition(trans, false, tcStr);
        return { ok: true, timecode: tcStr };
    }

    function applyTransition(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            if (clips.length === 0) return fail("Selecione pelo menos um clipe na timeline.");
            var isAudio = payload.mediaType === "audio";

            undoStart();
            var appliedCount = 0;
            var errors = [];
            for (var i = 0; i < clips.length; i++) {
                if (isAudio !== isAudioTrackItem(clips[i])) continue;
                var r = applyTransitionInternal(seq, clips[i], payload.name, payload.position, payload.durationFrames, isAudio);
                if (r.ok) appliedCount++;
                else errors.push(r.error);
            }
            undoEnd();

            if (appliedCount === 0) {
                return fail(errors.length ? errors[0] : "Nenhum clipe compatível selecionado para a transição.");
            }
            return ok({ appliedCount: appliedCount, name: payload.name });
        } catch (e) {
            undoEnd();
            return fail(e.message);
        }
    }

    function captureClipPreset(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            if (clips.length === 0) return fail("Selecione um clipe na timeline para capturar os efeitos.");
            // When video + linked audio are selected together, prefer capturing the first video clip
            var clip = clips[0];
            for (var ci = 0; ci < clips.length; ci++) {
                if (!isAudioTrackItem(clips[ci])) {
                    clip = clips[ci];
                    break;
                }
            }
            var clipIn = clip.inPoint.seconds;
            var clipOut = clip.outPoint.seconds;
            var timelineDur = 0;
            try { timelineDur = Number(clip.end.seconds) - Number(clip.start.seconds); } catch (eTdCap) {}
            var isAdjCap = false;
            try {
                if (typeof clip.isAdjustmentLayer === "function" && clip.isAdjustmentLayer()) isAdjCap = true;
            } catch (eAdjCap) {}
            if (!isAdjCap && clip.isAdjustmentLayerClip) isAdjCap = true;
            if (!isAdjCap && clipIn >= 3599) isAdjCap = true;

            var duration = (isAdjCap && timelineDur > 0) ? timelineDur : (clipOut - clipIn);
            if (duration <= 0) duration = timelineDur > 0 ? timelineDur : 1;

            var components = [];
            var unsupportedProps = [];
            var hasComplex = false;

            for (var i = 0; i < clip.components.numItems; i++) {
                var comp = clip.components[i];
                var matchName = String(comp.matchName || "");
                var displayName = String(comp.displayName || matchName);
                var isLumetri = /lumetri/i.test(matchName);
                if (isLumetri) hasComplex = true;

                var params = [];
                var seenPropNames = {};
                for (var p = 0; p < comp.properties.numItems; p++) {
                    var prop = comp.properties[p];
                    var pName = String(prop.displayName || "");
                    if (!pName) continue;
                    // Skip Premiere Pro's internal shadow duplicate "Blend Mode" (= 0 = Color) in AE.ADBE Opacity
                    if (matchName === "AE.ADBE Opacity" && (pName === "Blend Mode" || pName === "Modo de mesclagem")) {
                        if (seenPropNames["Blend Mode"]) continue;
                        seenPropNames["Blend Mode"] = true;
                    }
                    try {
                        var isTV = false;
                        try { isTV = prop.isTimeVarying(); } catch (eTv) { isTV = false; }
                        if (isTV) {
                            var keys = prop.getKeys();
                            var kfArr = [];
                            if (keys && keys.length) {
                                for (var k = 0; k < keys.length; k++) {
                                    var kt = keys[k].seconds;
                                    var offsetIn = kt - clipIn;
                                    var offsetOut = (clipIn + duration) - kt;
                                    var ratio = offsetIn / duration;
                                    kfArr.push({
                                        offsetFromIn: offsetIn,
                                        offsetFromOut: offsetOut,
                                        normalizedRatio: ratio,
                                        value: prop.getValueAtKey(keys[k]),
                                        interpolation: 0,
                                        timeSec: kt,
                                        ref: keys[k]
                                    });
                                }
                                readKeyInterpolations(prop, kfArr);
                                if (!isAudioTrackItem(clip)) sampleKeySpans(prop, kfArr);
                                for (k = 0; k < kfArr.length; k++) {
                                    delete kfArr[k].ref;
                                    delete kfArr[k].timeSec;
                                }
                            }
                            params.push({ name: pName, propIndex: p, propCount: comp.properties.numItems, value: null, keyframes: kfArr, isDefault: false });
                        } else {
                            var v = prop.getValue();
                            params.push({ name: pName, propIndex: p, propCount: comp.properties.numItems, value: v, keyframes: [], isDefault: isDefaultParamValue(pName, v) });
                        }
                    } catch (eProp) {
                        unsupportedProps.push(displayName + " > " + pName);
                    }
                }

                components.push({
                    mediaType: isAudioTrackItem(clip) ? "audio" : "video",
                    matchName: matchName,
                    displayName: displayName,
                    isIntrinsic: isIntrinsicComponent(matchName),
                    params: params
                });
            }

            return ok({
                clipName: String(clip.name || ""),
                durationSec: duration,
                anchorMode: payload.anchorMode || "anchor_in",
                compatibility: hasComplex ? "template_recommended" : "full",
                unsupportedProps: unsupportedProps,
                components: components
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function applyPreset(payloadJson) {
        try {
            var preset = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            if (clips.length === 0) return fail("Selecione pelo menos um clipe.");
            pendingPresetParams = [];
            pendingCurves = [];
            addedCounter = {};
            var components = preset.components || [];
            if (components.length === 0) return fail("Preset sem componentes.");

            var undoRecords = [];
            for (var ur = 0; ur < clips.length; ur++) {
                var cr = captureClipUndoRecord(clips[ur], seq, -1);
                if (cr) undoRecords.push(cr);
            }

            undoStart();
            var res;
            try {
                res = applyPresetToClips(seq, clips, preset);
            } finally {
                undoEnd();
            }
            if (res.appliedEffects === 0 && res.appliedParams === 0 && res.appliedTransitions === 0) {
                return fail(res.errors.length ? res.errors[0] : "Nenhum efeito ou parâmetro compatível pôde ser aplicado nos clipes selecionados.");
            }
            var onlyTransition = (res.appliedEffects === 0 && res.appliedParams === 0);
            if (undoRecords.length > 0 && !onlyTransition) {
                pushApplyUndoEntry({
                    kind: "preset",
                    name: preset.name || "Preset",
                    clipRecords: undoRecords,
                    placedAdjRecords: []
                });
            }
            return ok({
                appliedEffects: res.appliedEffects,
                appliedParams: res.appliedParams,
                pendingParams: res.pendingParams,
                simplifiedCurves: res.simplifiedCurves,
                skippedParams: res.skippedParams,
                nativeUndo: onlyTransition,
                warnings: res.errors,
                name: preset.name || "Preset"
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function findOrCreateSubBin(parentBin, binName, autoCreate) {
        if (!parentBin || !binName) return app.project.rootItem;
        var count = getCollectionCount(parentBin.children);
        for (var i = 0; i < count; i++) {
            var ch = parentBin.children[i];
            if (ch && ch.type === ProjectItemType.BIN && ch.name === binName) {
                return ch;
            }
        }
        if (autoCreate && typeof parentBin.createBin === "function") {
            return parentBin.createBin(binName);
        }
        return parentBin;
    }

    function findSequenceItemInBin(bin, targetName, depth) {
        if (!bin || !bin.children || depth > 25) return null;
        var count = getCollectionCount(bin.children);
        var fallbackSeq = null;
        for (var i = 0; i < count; i++) {
            var ch = bin.children[i];
            if (!ch) continue;
            var isBin = false;
            try {
                isBin = (typeof ProjectItemType !== "undefined" && ch.type === ProjectItemType.BIN);
            } catch (eBin) {}
            if (isBin) {
                var nested = findSequenceItemInBin(ch, targetName, depth + 1);
                if (nested) return nested;
            } else {
                var isSeq = false;
                try {
                    isSeq = (typeof ch.isSequence === "function" && ch.isSequence());
                } catch (eSeq) {}
                if (isSeq) {
                    if (targetName && String(ch.name || "") === targetName) return ch;
                    if (!fallbackSeq) fallbackSeq = ch;
                }
            }
        }
        return targetName ? null : fallbackSeq;
    }

    function findOrImportLayerTemplateSeqItem(tplPath, tplSeqName, warnings) {
        if (!app || !app.project || !app.project.rootItem) return null;
        var augBin = findOrCreateBin("_Augustinus", true);
        var tplBin = findOrCreateSubBin(augBin, "Templates", true);

        var existing = findSequenceItemInBin(tplBin, tplSeqName, 0) || findSequenceItemInBin(app.project.rootItem, tplSeqName, 0);
        if (existing) return existing;

        var cleanPath = String(tplPath || "").replace(/^\s+|\s+$/g, "");
        if (!cleanPath) {
            if (warnings) warnings.push("Caminho do template .prproj vazio.");
            return null;
        }
        var tplFile = new File(cleanPath);
        if (!tplFile.exists) {
            if (warnings) warnings.push("Arquivo modelo da camada não encontrado: " + cleanPath);
            return null;
        }
        try {
            var beforeCount = getCollectionCount(tplBin.children);
            app.project.importFiles([tplFile.fsName || cleanPath], true, tplBin, false);
            var imported = findSequenceItemInBin(tplBin, tplSeqName, 0) || findSequenceItemInBin(app.project.rootItem, tplSeqName, 0);
            if (!imported) {
                var afterCount = getCollectionCount(tplBin.children);
                for (var idx = afterCount - 1; idx >= beforeCount && idx >= 0; idx--) {
                    var cand = tplBin.children[idx];
                    if (cand && typeof cand.isSequence === "function" && cand.isSequence()) {
                        imported = cand;
                        break;
                    }
                }
            }
            if (!imported && warnings) {
                warnings.push("Template .prproj importado, mas a sequência modelo não foi localizada.");
            }
            return imported;
        } catch (eImp) {
            if (warnings) warnings.push("Falha ao importar template .prproj: " + eImp.message);
            return null;
        }
    }

    function captureLayerTemplate(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            if (clips.length === 0) return fail("Selecione a camada (ex: Texto/Graphic) na timeline.");

            var srcClip = null;
            var layers = [];
            var firstSec = 0;
            var lastSec = 0;
            var hasAdjustment = false;
            for (var ci = 0; ci < clips.length; ci++) {
                var lc = clips[ci];
                var lcAudio = isAudioTrackItem(lc);
                var ls = Number(lc.start.seconds);
                var le = Number(lc.end.seconds);
                if (!lcAudio && !srcClip) srcClip = lc;
                if (ci === 0 || ls < firstSec) firstSec = ls;
                if (le > lastSec) lastSec = le;
                try { if (typeof lc.isAdjustmentLayer === "function" && lc.isAdjustmentLayer()) hasAdjustment = true; } catch (eAdjL) {}
                layers.push({
                    isAudio: lcAudio,
                    trackIndex: findDomClipTrackIndex(lc, seq, lcAudio),
                    startTicks: String(lc.start.ticks),
                    endTicks: String(lc.end.ticks),
                    clipName: String(lc.name || "Camada")
                });
            }
            if (!srcClip) return fail("Selecione uma camada de vídeo/texto na timeline.");

            var outputPath = String(payload.outputPath || "").replace(/^\s+|\s+$/g, "");
            if (!outputPath) return fail("Caminho de saída do template .prproj não informado.");

            var frameDur = getFrameDurationSec(seq);
            var srcDurSec = Math.max(frameDur, lastSec - firstSec);
            var seqId = seq.sequenceID ? String(seq.sequenceID) : "";
            var seqWidth = 1920;
            var seqHeight = 1080;
            var ticksPerFrame = "";
            try { if (seq.frameSizeHorizontal) seqWidth = Number(seq.frameSizeHorizontal); } catch (eW) {}
            try { if (seq.frameSizeVertical) seqHeight = Number(seq.frameSizeVertical); } catch (eH) {}
            try { if (seq.timebase) ticksPerFrame = String(seq.timebase); } catch (eTb) {}

            var hasGraphicComponent = false;
            try {
                if (srcClip.components) {
                    var compCount = getCollectionCount(srcClip.components);
                    for (var cpi = 0; cpi < compCount; cpi++) {
                        var compItem = srcClip.components[cpi];
                        var cmn = compItem && compItem.matchName ? String(compItem.matchName) : "";
                        if (cmn === "AE.ADBE Text" || cmn === "AE.ADBE Shape") {
                            hasGraphicComponent = true;
                            break;
                        }
                    }
                }
            } catch (eGc) {}

            var exportFile = new File(outputPath);
            var parentFolder = exportFile.parent;
            if (parentFolder && !parentFolder.exists) {
                parentFolder.create();
            }

            // 100% read-only export on active sequence — never calls seq.clone() or removes any clip!
            var exported = false;
            if (typeof seq.exportAsProject === "function") {
                exported = Boolean(seq.exportAsProject(outputPath));
            }
            var checkOut = new File(outputPath);
            if (!checkOut.exists) {
                return fail("Falha ao exportar sequência para capturar camada (ret=" + String(exported) + ").");
            }

            return ok({
                path: checkOut.fsName || outputPath,
                sequenceId: seqId,
                layers: layers,
                hasAdjustment: hasAdjustment,
                trackIndex: findDomClipTrackIndex(srcClip, seq, false),
                startTicks: String(srcClip.start.ticks),
                endTicks: String(srcClip.end.ticks),
                durationSec: srcDurSec,
                clipName: String(srcClip.name || "Camada"),
                width: seqWidth,
                height: seqHeight,
                ticksPerFrame: ticksPerFrame,
                hasGraphicComponent: hasGraphicComponent,
                templateSeqName: String(payload.templateSeqName || "")
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    /** Trilha que ainda não existe conta como livre: será criada. */
    function isTrackFree(tracks, idx, startSec, endSec) {
        if (idx >= getTrackCount(tracks)) return true;
        return !isTrackLocked(tracks[idx]) && !trackHasOverlap(tracks[idx], startSec, endSec);
    }

    /** Primeira trilha de um grupo de "count" trilhas seguidas, todas livres nesse intervalo. */
    function findFreeBlock(tracks, from, count, startSec, endSec) {
        for (var base = from < 0 ? 0 : from; ; base++) {
            var free = true;
            for (var i = 0; free && i < count; i++) free = isTrackFree(tracks, base + i, startSec, endSec);
            if (free) return base;
        }
    }

    /**
     * Camadas soltas, passo 1: traz o modelo para o projeto e abre espaço na timeline.
     * Quem copia os clipes é o Motor TTM (placeLayers); o ExtendScript não copia de uma sequência para outra.
     */
    function prepareLayerMacro(payloadJson) {
        try {
            var macro = safeParse(payloadJson);
            var lt = macro.layerTemplate || {};
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            if (lt.missingTemplateFile) return fail("Arquivo da camada modelo não encontrado. Grave a macro de novo.");
            var sel = getSelectedClips(seq);
            var ref = null;
            for (var i = 0; !ref && i < sel.length; i++) {
                if (!isAudioTrackItem(sel[i])) ref = sel[i];
            }
            var align = lt.align || "playhead";
            if (align !== "playhead" && !ref) return fail("Selecione um clipe na timeline (ou altere Posição para 'Na agulha').");
            var dur = Math.max(getFrameDurationSec(seq), Number(lt.durationSec) || 0);
            var start = getPlayheadSec(seq);
            if (align === "clip_start") start = Number(ref.start.seconds);
            else if (align === "clip_end") start = Number(ref.end.seconds) - dur;
            else if (align === "cut_center") start = Number(ref.start.seconds) - dur / 2;
            var at = makeTime(start, seq);
            start = Number(at.seconds);

            var warnings = [];
            var item = findOrImportLayerTemplateSeqItem(lt.resolvedTemplatePath, lt.templateSeqName, warnings);
            if (!item) return fail(warnings[0] || "O modelo da macro não pôde ser carregado no projeto.");

            var nv = Math.max(1, Number(lt.trackCount) || 1);
            var na = Math.max(0, Number(lt.audioTrackCount) || 0);
            // Acima de tudo o que já existe nesse trecho: camada nova nunca entra escondida
            var top = getTrackCount(seq.videoTracks) - 1;
            while (top >= 0 && !trackHasOverlap(seq.videoTracks[top], start, start + dur)) top--;
            var video = findFreeBlock(seq.videoTracks, top + 1, nv, start, start + dur);
            var audio = na ? findFreeBlock(seq.audioTracks, Math.max(0, Number(macro.audioFrom) || 0), na, start, start + dur) : 0;
            var needV = Math.max(0, video + nv - getTrackCount(seq.videoTracks));
            var needA = na ? Math.max(0, audio + na - getTrackCount(seq.audioTracks)) : 0;
            if (needV || needA) {
                if (!ensureQE()) return fail("O Premiere não deixou criar trilhas novas.");
                // 1 = trilha de áudio padrão, que aceita som mono e estéreo
                qe.project.getActiveSequence().addTracks(needV, getTrackCount(seq.videoTracks), needA, 1, getTrackCount(seq.audioTracks));
                if (getTrackCount(seq.videoTracks) < video + nv || (na && getTrackCount(seq.audioTracks) < audio + na)) {
                    return fail("O Premiere não criou as trilhas que faltam. Crie trilhas vazias e tente de novo.");
                }
            }
            return ok({
                sequenceId: String(seq.sequenceID || ""),
                templateName: String(lt.templateSeqName || ""),
                startTicks: String(at.ticks),
                videoTrack: video,
                audioTrack: audio
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    /** Camadas soltas, passo 3: anota o que entrou, para o botão Desfazer tirar tudo de uma vez. */
    function finishLayerMacro(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var placed = payload.placed || [];
            var records = [];
            for (var i = 0; i < placed.length; i++) {
                var p = placed[i];
                var tracks = p.isAudio ? seq.audioTracks : seq.videoTracks;
                var tr = tracks[p.trackIndex];
                var clip = null;
                for (var c = 0; tr && c < getCollectionCount(tr.clips); c++) {
                    if (String(tr.clips[c].start.ticks) === String(p.startTicks)) { clip = tr.clips[c]; break; }
                }
                if (!clip) continue;
                records.push({
                    seqId: String(seq.sequenceID || ""),
                    seqName: String(seq.name || ""),
                    trackIndex: p.trackIndex,
                    isAudio: Boolean(p.isAudio),
                    nodeId: String(clip.nodeId || ""),
                    clipName: String(clip.name || ""),
                    startTicks: String(clip.start.ticks),
                    endTicks: String(clip.end.ticks)
                });
            }
            pushApplyUndoEntry({ kind: "macro", name: payload.name || "Macro", clipRecords: [], placedAdjRecords: records, nativeStepAt: readUndoIndex() });
            return ok({ recorded: records.length });
        } catch (e) {
            return fail(e.message);
        }
    }

    function placeLayerTemplateItem(seq, lt, minTrackIdx, startSec, endSec, frameDur, warnings, label) {
        var s = Number(startSec);
        var e = Number(endSec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        var desiredDur = Math.max(frameDur, e - s);
        var tplItem = null;
        var room = { footprint: Math.max(desiredDur, Number(lt.durationSec) || 0), restore: function () {} };
        if (lt.kind !== "mogrt") {
            tplItem = findOrImportLayerTemplateSeqItem(lt.resolvedTemplatePath, lt.templateSeqName, warnings);
            if (!tplItem) {
                return { ok: false, error: "Template da camada (.prproj) não pôde ser carregado no projeto." };
            }
            room = reserveItemDuration(tplItem, desiredDur, Number(lt.durationSec), seq);
        }
        var freeIdx = findOrCreateFreeVideoTrack(seq, minTrackIdx, s, s + room.footprint);
        // Medido no Premiere 26.5.4: até um Nest mudo põe um clipe na trilha de áudio de mesmo número e corta o que houver lá
        while (freeIdx >= 0 && lt.kind !== "mogrt" && !isTrackFree(seq.audioTracks, freeIdx, s, s + room.footprint)) {
            freeIdx = findOrCreateFreeVideoTrack(seq, freeIdx + 1, s, s + room.footprint);
        }
        if (freeIdx < 0) {
            room.restore();
            return { ok: false, error: "Todas as trilhas de vídeo acima estão ocupadas ou travadas." };
        }
        var tr = seq.videoTracks[freeIdx];
        var placed = null;

        if (lt.kind === "mogrt") {
            var mogrtPath = String(lt.resolvedMogrtPath || lt.mogrtPath || "").replace(/^\s+|\s+$/g, "");
            var mogrtFile = new File(mogrtPath);
            if (!mogrtFile.exists) {
                return { ok: false, error: "Arquivo .mogrt não encontrado: " + mogrtPath };
            }
            if (typeof seq.importMGT !== "function") {
                return { ok: false, error: "Premiere Pro não expõe importMGT neste contexto." };
            }
            var targetTime = makeTime(s, seq);
            try {
                placed = seq.importMGT(mogrtFile.fsName || mogrtPath, targetTime.ticks, freeIdx, 0);
            } catch (eMgt) {
                return { ok: false, error: "Falha ao importar .mogrt: " + eMgt.message };
            }
        } else {
            if (!tr || typeof tr.overwriteClip !== "function") {
                room.restore();
                return { ok: false, error: "Trilha de vídeo não suporta inserção de camada." };
            }
            try {
                overwriteWithLabel(tr, tplItem, makeTime(s, seq), label);
            } finally {
                room.restore();
            }
        }

        if (!placed && tr && tr.clips) {
            var clipCount = getCollectionCount(tr.clips);
            var bestDist = frameDur * 1.5;
            for (var c = 0; c < clipCount; c++) {
                var item = tr.clips[c];
                if (!item) continue;
                try {
                    var dist = Math.abs(Number(item.start.seconds) - s);
                    if (dist <= bestDist) {
                        bestDist = dist;
                        placed = item;
                    }
                } catch (eFind) {}
            }
        }
        if (!placed) {
            return { ok: false, error: "Não foi possível localizar a camada inserida na trilha V" + (freeIdx + 1) + "." };
        }

        if (lt.durationMode && lt.durationMode !== "original") {
            var realStart = s;
            try { realStart = Number(placed.start.seconds); } catch (eRs3) {}
            if (isNaN(realStart) || realStart < 0) realStart = s;
            try { placed.end = makeTime(realStart + desiredDur, seq); } catch (eEndLt) {}
        }

        try { placed._ttmTrackIndex = freeIdx; } catch (eHintLt) {}
        return { ok: true, clip: placed, trackIndex: freeIdx };
    }

    /** O som de um bloco (Nest) é um clipe à parte: o Desfazer precisa tirar os dois. */
    function findNestAudioRecord(seq, videoRec) {
        for (var t = 0; t < getTrackCount(seq.audioTracks); t++) {
            var clips = seq.audioTracks[t].clips;
            for (var c = 0; c < getCollectionCount(clips); c++) {
                if (String(clips[c].name || "") !== videoRec.clipName || Math.abs(Number(clips[c].start.ticks) - Number(videoRec.startTicks)) > TICKS_PER_SEC / 20) continue;
                return {
                    seqId: videoRec.seqId, seqName: videoRec.seqName, trackIndex: t, isAudio: true, nodeId: String(clips[c].nodeId || ""),
                    clipName: videoRec.clipName, startTicks: String(clips[c].start.ticks), endTicks: String(clips[c].end.ticks)
                };
            }
        }
        return null;
    }

    function isValidLabel(v) {
        var n = Number(v);
        return v !== null && v !== "" && !isNaN(n) && Math.floor(n) === n && n >= 0 && n <= 15;
    }

    // Opção do Premiere que faz os clipes da timeline acompanharem a cor do item do projeto
    function clipsFollowItemLabel() {
        try {
            return String(app.properties.getProperty("MZ.Prefs.UseProjectItemOrMasterClipProperiesForTrackItems")) === "true";
        } catch (e) { return false; }
    }

    function runMacro(payloadJson) {
        try {
            var macro = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            var steps = macro.steps || [];
            var warnings = [];

            var selectedVideoClips = [];
            var selectedAudioClips = [];
            for (var ci = 0; ci < clips.length; ci++) {
                if (isAudioTrackItem(clips[ci])) selectedAudioClips.push(clips[ci]);
                else selectedVideoClips.push(clips[ci]);
            }

            var hasLegacyAdj = false;
            for (var ls = 0; ls < steps.length; ls++) {
                if (steps[ls] && steps[ls].type === "adjustmentLayer" && steps[ls].enabled !== false) {
                    hasLegacyAdj = true;
                    break;
                }
            }
            var useLayerTemplate = (macro.targetMode === "layer_template" && macro.layerTemplate && typeof macro.layerTemplate === "object");
            var useAdjustment = !useLayerTemplate && ((macro.targetMode === "adjustment") || hasLegacyAdj);
            var adjCfg = (macro.adjustment && typeof macro.adjustment === "object") ? macro.adjustment : {};
            var ltCfg = useLayerTemplate ? macro.layerTemplate : null;
            var durationMode = useLayerTemplate ? (ltCfg.durationMode || "original") : (adjCfg.durationMode === "fixed" ? "fixed" : "clip");
            var durationValue = Number(adjCfg.durationValue);
            if (isNaN(durationValue) || !isFinite(durationValue) || durationValue <= 0) durationValue = 15;
            var durationUnit = (adjCfg.durationUnit === "seconds" || adjCfg.durationUnit === "timecode") ? adjCfg.durationUnit : "frames";
            var align = useLayerTemplate ? (ltCfg.align || "playhead") : (adjCfg.align || "clip_start");
            var scope = adjCfg.scope === "span_selection" ? "span_selection" : "per_clip";
            var fallbackToClip = Boolean(adjCfg.fallbackToClip);

            var frameDur = getFrameDurationSec(seq);
            var fixedDurSec = frameDur;
            if (durationUnit === "timecode" && adjCfg.durationTimecode) {
                var parsedTc = parseTimecodeToSeconds(adjCfg.durationTimecode, frameDur);
                fixedDurSec = parsedTc > 0 ? parsedTc : frameDur;
            } else if (durationUnit === "seconds") {
                fixedDurSec = durationValue;
            } else {
                fixedDurSec = durationValue * frameDur;
            }

            if (useLayerTemplate) {
                if (ltCfg.missingTemplateFile) {
                    return fail("Arquivo da camada modelo não encontrado. Recapture a camada ou re-vincule o .mogrt.");
                }
                if (clips.length === 0 && align !== "playhead") {
                    return fail("Selecione um clipe na timeline (ou altere Posição para 'Na agulha').");
                }
            } else if (useAdjustment) {
                if (clips.length === 0 && !(align === "playhead" && durationMode === "fixed")) {
                    return fail("Selecione pelo menos um clipe de vídeo (ou use Posição 'Na agulha' com Tempo fixo).");
                }
                if (selectedVideoClips.length === 0 && align !== "playhead") {
                    return fail("Selecione pelo menos um clipe de vídeo para posicionar a Camada de Ajuste.");
                }
                if (selectedVideoClips.length === 0 && align === "playhead" && durationMode !== "fixed") {
                    return fail("Com nenhum clipe selecionado, escolha Tempo fixo para criar a Camada de Ajuste na agulha.");
                }
            } else if (clips.length === 0) {
                return fail("Selecione pelo menos um clipe.");
            }

            var adjItem = null;
            if (useAdjustment) {
                if (macro.templatesPrprojMissing) {
                    warnings.push("Arquivo .prproj modelo configurado não foi encontrado no disco.");
                }
                adjItem = findOrImportAdjustmentLayer(macro.templatesPrproj, warnings, seq);
                if ((!adjItem || rateLayerSize(adjItem, seq) === 0) && macro.autoAdjustmentPrproj) {
                    adjItem = findOrImportAdjustmentLayer(macro.autoAdjustmentPrproj, warnings, seq);
                }
                if ((!adjItem || rateLayerSize(adjItem, seq) === 0) && macro.canCreateAdjustment && !macro.autoAdjustmentPrproj) {
                    // Nada foi alterado ainda: o serviço gera a camada no tamanho da sequência e chama de novo
                    return JSON.stringify({
                        ok: false,
                        code: "NEED_ADJUSTMENT_LAYER",
                        error: "Sem Camada de Ajuste no projeto.",
                        width: Number(seq.frameSizeHorizontal) || 1920,
                        height: Number(seq.frameSizeVertical) || 1080,
                        frameTicks: String(seq.timebase || "")
                    });
                }
                if (adjItem && rateLayerSize(adjItem, seq) === 0) {
                    warnings.push("A Camada de Ajuste do projeto é menor que a sequência: o efeito pode não cobrir a imagem inteira.");
                }
                if (!adjItem) {
                    if (fallbackToClip && selectedVideoClips.length > 0) {
                        warnings.push("Nenhuma Camada de Ajuste encontrada no projeto — aplicando direto nos clipes de vídeo selecionados.");
                        useAdjustment = false;
                    } else {
                        return fail("Nenhuma Camada de Ajuste (Adjustment Layer) encontrada no projeto. O Augustinus tentou criar uma e o Premiere não aceitou. Crie 1 vez em File > New > Adjustment Layer ou configure um arquivo .prproj modelo em Config & Temas.");
                    }
                }
            }

            // A última etapa de cor ligada é a que vale
            var layerLabel = -1;
            for (var lb = 0; lb < steps.length; lb++) {
                if (steps[lb] && steps[lb].type === "setColorLabel" && steps[lb].enabled !== false && isValidLabel(steps[lb].colorIndex)) {
                    layerLabel = Number(steps[lb].colorIndex);
                }
            }
            var labelRecords = [];
            var appliedEffects = 0;
            var appliedParams = 0;
            var skippedParams = 0;
            var placedAdjClips = [];
            var placedLayerClips = [];
            var placedAdjRecords = [];
            var pendingParams = 0;
            var simplifiedCurves = 0;
            pendingPresetParams = [];
            pendingCurves = [];
            addedCounter = {};
            var videoTargetTracks = [];
            var videoTargets = selectedVideoClips;
            var audioTargets = selectedAudioClips;
            var executed = 0;
            var macroUndoRecords = [];
            for (var mur = 0; mur < clips.length; mur++) {
                var mcr = captureClipUndoRecord(clips[mur], seq, -1);
                if (mcr) macroUndoRecords.push(mcr);
            }

            undoStart();
            try {
                if (useLayerTemplate && ltCfg) {
                    var ltRanges = [];
                    var ltBaseDur = Number(ltCfg.durationSec) || 5;
                    var ltMaxSelTrack = -1;
                    for (var lti = 0; lti < selectedVideoClips.length; lti++) {
                        var ltTrIdx = findDomClipTrackIndex(selectedVideoClips[lti], seq, false);
                        if (ltTrIdx > ltMaxSelTrack) ltMaxSelTrack = ltTrIdx;
                    }
                    var ltAlign = ltCfg.align || "playhead";
                    var ltScope = ltCfg.scope === "per_clip" ? "per_clip" : "single";
                    if (ltAlign === "playhead" || selectedVideoClips.length === 0) {
                        var ltCti = getPlayheadSec(seq);
                        var ltPhDur = ltCfg.durationMode === "fixed"
                            ? fixedDurSec
                            : ((ltCfg.durationMode === "clip" && selectedVideoClips.length > 0)
                                ? Math.max(frameDur, Number(selectedVideoClips[0].end.seconds) - Number(selectedVideoClips[0].start.seconds))
                                : ltBaseDur);
                        if (ltCti < 0) ltCti = 0;
                        ltRanges.push({
                            startSec: ltCti,
                            endSec: ltCti + ltPhDur,
                            minTrackIdx: ltMaxSelTrack >= 0 ? (ltMaxSelTrack + 1) : 0
                        });
                    } else if (ltScope === "single") {
                        var lvc = selectedVideoClips[0];
                        var lvcStart = Number(lvc.start.seconds);
                        var lvcEnd = Number(lvc.end.seconds);
                        var lvcDur = ltCfg.durationMode === "fixed"
                            ? fixedDurSec
                            : (ltCfg.durationMode === "clip" ? Math.max(frameDur, lvcEnd - lvcStart) : ltBaseDur);
                        var ls = lvcStart;
                        if (ltAlign === "clip_end") ls = lvcEnd - lvcDur;
                        else if (ltAlign === "cut_center") ls = lvcStart - (lvcDur / 2);
                        if (ls < 0) ls = 0;
                        ltRanges.push({
                            startSec: ls,
                            endSec: ls + lvcDur,
                            minTrackIdx: ltMaxSelTrack >= 0 ? (ltMaxSelTrack + 1) : 1
                        });
                    } else {
                        for (var lpc = 0; lpc < selectedVideoClips.length; lpc++) {
                            var pVc = selectedVideoClips[lpc];
                            var pStart = Number(pVc.start.seconds);
                            var pEnd = Number(pVc.end.seconds);
                            var pTr = findDomClipTrackIndex(pVc, seq, false);
                            var pDur = ltCfg.durationMode === "fixed"
                                ? fixedDurSec
                                : (ltCfg.durationMode === "clip" ? Math.max(frameDur, pEnd - pStart) : ltBaseDur);
                            var pcs = pStart;
                            if (ltAlign === "clip_end") pcs = pEnd - pDur;
                            else if (ltAlign === "cut_center") pcs = pStart - (pDur / 2);
                            if (pcs < 0) pcs = 0;
                            ltRanges.push({
                                startSec: pcs,
                                endSec: pcs + pDur,
                                minTrackIdx: pTr >= 0 ? (pTr + 1) : 1
                            });
                        }
                    }

                    var firstLtError = "";
                    for (var lri = 0; lri < ltRanges.length; lri++) {
                        var lrg = ltRanges[lri];
                        var ltRes = placeLayerTemplateItem(seq, ltCfg, lrg.minTrackIdx, lrg.startSec, lrg.endSec, frameDur, warnings, layerLabel);
                        if (ltRes.ok) {
                            placedLayerClips.push(ltRes.clip);
                            videoTargetTracks.push(ltRes.trackIndex);
                            var ltNodeId = "";
                            var ltStartTicks = "";
                            var ltEndTicks = "";
                            try { ltNodeId = String(ltRes.clip.nodeId || ""); } catch (eLn) {}
                            try { ltStartTicks = String(ltRes.clip.start.ticks); } catch (eLs) {}
                            try { ltEndTicks = String(ltRes.clip.end.ticks); } catch (eLe) {}
                            placedAdjRecords.push({
                                seqId: seq.sequenceID ? String(seq.sequenceID) : "",
                                seqName: String(seq.name || ""),
                                trackIndex: ltRes.trackIndex,
                                isAudio: false,
                                nodeId: ltNodeId,
                                clipName: String(ltRes.clip.name || ""),
                                startTicks: ltStartTicks,
                                endTicks: ltEndTicks
                            });
                            var nestSound = ltCfg.kind === "mogrt" ? null : findNestAudioRecord(seq, placedAdjRecords[placedAdjRecords.length - 1]);
                            if (nestSound) placedAdjRecords.push(nestSound);
                            executed++;
                        } else if (!firstLtError) {
                            firstLtError = ltRes.error;
                            if (placedLayerClips.length > 0) warnings.push(ltRes.error);
                        } else {
                            warnings.push(ltRes.error);
                        }
                    }
                    if (placedLayerClips.length === 0) {
                        return fail(firstLtError || "Não foi possível inserir a camada modelo.");
                    }
                    videoTargets = placedLayerClips;
                    audioTargets = selectedAudioClips;
                }

                if (useAdjustment && adjItem) {
                    var ranges = [];
                    var maxSelTrack = -1;
                    for (var ti = 0; ti < selectedVideoClips.length; ti++) {
                        var trIdx = findDomClipTrackIndex(selectedVideoClips[ti], seq, false);
                        if (trIdx > maxSelTrack) maxSelTrack = trIdx;
                    }

                    if (align === "playhead") {
                        var ctiSec = getPlayheadSec(seq);
                        var phDur = fixedDurSec;
                        if (durationMode !== "fixed" && selectedVideoClips.length > 0) {
                            phDur = Math.max(frameDur, Number(selectedVideoClips[0].end.seconds) - Number(selectedVideoClips[0].start.seconds));
                        }
                        if (ctiSec < 0) {
                            warnings.push("Camada de Ajuste ajustada para 00:00 (tempo negativo evitado).");
                            ctiSec = 0;
                        }
                        ranges.push({
                            startSec: ctiSec,
                            endSec: ctiSec + phDur,
                            minTrackIdx: maxSelTrack >= 0 ? (maxSelTrack + 1) : 0
                        });
                    } else if (scope === "span_selection") {
                        var minStart = Number(selectedVideoClips[0].start.seconds);
                        var maxEnd = Number(selectedVideoClips[0].end.seconds);
                        for (var sp = 1; sp < selectedVideoClips.length; sp++) {
                            var scs = Number(selectedVideoClips[sp].start.seconds);
                            var sce = Number(selectedVideoClips[sp].end.seconds);
                            if (scs < minStart) minStart = scs;
                            if (sce > maxEnd) maxEnd = sce;
                        }
                        var spanDur = Math.max(frameDur, maxEnd - minStart);
                        var targetSpanDur = durationMode === "fixed" ? fixedDurSec : spanDur;
                        var spStart = minStart;
                        if (align === "clip_end") spStart = maxEnd - targetSpanDur;
                        else if (align === "cut_center") spStart = minStart - (targetSpanDur / 2);
                        if (spStart < 0) {
                            warnings.push("Camada de Ajuste ajustada para 00:00 (tempo negativo evitado).");
                            spStart = 0;
                        }
                        ranges.push({
                            startSec: spStart,
                            endSec: spStart + targetSpanDur,
                            minTrackIdx: maxSelTrack >= 0 ? (maxSelTrack + 1) : 1
                        });
                    } else {
                        for (var pc = 0; pc < selectedVideoClips.length; pc++) {
                            var vc = selectedVideoClips[pc];
                            var vcStart = Number(vc.start.seconds);
                            var vcEnd = Number(vc.end.seconds);
                            var vcTrack = findDomClipTrackIndex(vc, seq, false);
                            var vcDur = durationMode === "fixed" ? fixedDurSec : Math.max(frameDur, vcEnd - vcStart);
                            var pcStart = vcStart;
                            if (align === "clip_end") pcStart = vcEnd - vcDur;
                            else if (align === "cut_center") pcStart = vcStart - (vcDur / 2);
                            if (pcStart < 0) {
                                warnings.push("Camada de Ajuste ajustada para 00:00 (tempo negativo evitado).");
                                pcStart = 0;
                            }
                            ranges.push({
                                startSec: pcStart,
                                endSec: pcStart + vcDur,
                                minTrackIdx: vcTrack >= 0 ? (vcTrack + 1) : 1
                            });
                        }
                    }

                    var firstPlaceError = "";
                    for (var ri = 0; ri < ranges.length; ri++) {
                        var rg = ranges[ri];
                        var pRes = placeAdjustmentLayer(seq, adjItem, rg.minTrackIdx, rg.startSec, rg.endSec, frameDur, warnings, layerLabel);
                        if (pRes.ok) {
                            placedAdjClips.push(pRes.clip);
                            videoTargetTracks.push(pRes.trackIndex);
                            var adjNodeId = "";
                            var adjStartTicks = "";
                            var adjEndTicks = "";
                            try { adjNodeId = String(pRes.clip.nodeId || ""); } catch (eAn) {}
                            try { adjStartTicks = String(pRes.clip.start.ticks); } catch (eAs) {}
                            try { adjEndTicks = String(pRes.clip.end.ticks); } catch (eAe) {}
                            placedAdjRecords.push({
                                seqId: seq.sequenceID ? String(seq.sequenceID) : "",
                                seqName: String(seq.name || ""),
                                trackIndex: pRes.trackIndex,
                                isAudio: false,
                                nodeId: adjNodeId,
                                clipName: String(pRes.clip.name || ""),
                                startTicks: adjStartTicks,
                                endTicks: adjEndTicks
                            });
                        } else if (!firstPlaceError) {
                            firstPlaceError = pRes.error;
                            if (placedAdjClips.length > 0) warnings.push(pRes.error);
                        } else {
                            warnings.push(pRes.error);
                        }
                    }
                    if (placedAdjClips.length === 0) {
                        return fail(firstPlaceError || "Não foi possível posicionar a Camada de Ajuste.");
                    }
                    videoTargets = placedAdjClips;
                    audioTargets = selectedAudioClips;
                }

                for (var s = 0; s < steps.length; s++) {
                    var st = steps[s];
                    if (!st || st.enabled === false) continue;
                    try {
                        if (st.type === "adjustmentLayer") {
                            // Handled automatically by useAdjustment above
                            continue;
                        } else if (st.type === "applyEffect") {
                            var effIsAudio = st.mediaType === "audio";
                            var effTargets = effIsAudio ? audioTargets : videoTargets;
                            var effApplied = 0;
                            for (var i = 0; i < effTargets.length; i++) {
                                var eTrack = (!effIsAudio && videoTargetTracks[i] !== undefined) ? videoTargetTracks[i] : -1;
                                var er = applyEffectInternal(seq, effTargets[i], st.matchName, st.displayName || st.name, effIsAudio, eTrack);
                                if (er.ok) {
                                    effApplied++;
                                    appliedEffects++;
                                    executed++;
                                } else {
                                    warnings.push(er.error);
                                }
                            }
                            if (effTargets.length === 0) {
                                warnings.push("Nenhum clipe de " + (effIsAudio ? "áudio" : "vídeo") + " para o efeito '" + (st.displayName || st.name) + "'.");
                            }
                        } else if (st.type === "applyPreset") {
                            if (st._missingPreset || !st.preset) {
                                warnings.push("Preset não encontrado: " + (st.name || st.targetId || "sem nome"));
                                continue;
                            }
                            var prComps = st.preset.components || [];
                            var wantsVideo = false;
                            var wantsAudio = false;
                            for (var pc2 = 0; pc2 < prComps.length; pc2++) {
                                if (prComps[pc2] && prComps[pc2].mediaType === "audio") wantsAudio = true;
                                else wantsVideo = true;
                            }
                            var prTargets = [];
                            var prTracks = [];
                            if (wantsVideo) {
                                for (var vt = 0; vt < videoTargets.length; vt++) {
                                    prTargets.push(videoTargets[vt]);
                                    prTracks.push(videoTargetTracks[vt] !== undefined ? videoTargetTracks[vt] : -1);
                                }
                            }
                            if (wantsAudio) {
                                for (var at = 0; at < audioTargets.length; at++) {
                                    prTargets.push(audioTargets[at]);
                                    prTracks.push(-1);
                                }
                            }
                            if (prTargets.length === 0) {
                                warnings.push("Nenhum clipe compatível para o preset '" + (st.name || st.preset.name || "") + "'.");
                            } else {
                                var prRes = applyPresetToClips(seq, prTargets, st.preset, prTracks);
                                pendingParams += prRes.pendingParams;
                                simplifiedCurves += prRes.simplifiedCurves;
                                appliedEffects += prRes.appliedEffects;
                                appliedParams += prRes.appliedParams;
                                skippedParams += prRes.skippedParams;
                                if (prRes.appliedEffects > 0 || prRes.appliedParams > 0 || prRes.appliedTransitions > 0) {
                                    executed++;
                                }
                                for (var pe = 0; pe < prRes.errors.length; pe++) {
                                    warnings.push(prRes.errors[pe]);
                                }
                            }
                        } else if (st.type === "applyTransition") {
                            var trIsAudio = st.mediaType === "audio";
                            var trTargets = trIsAudio ? audioTargets : videoTargets;
                            for (var j = 0; j < trTargets.length; j++) {
                                var trTrack = (!trIsAudio && videoTargetTracks[j] !== undefined) ? videoTargetTracks[j] : -1;
                                var tr = applyTransitionInternal(seq, trTargets[j], st.name, st.position, st.durationFrames, trIsAudio, trTrack);
                                if (tr.ok) executed++;
                                else warnings.push(tr.error);
                            }
                            if (trTargets.length === 0) {
                                warnings.push("Nenhum clipe de " + (trIsAudio ? "áudio" : "vídeo") + " para a transição '" + st.name + "'.");
                            }
                        } else if (st.type === "setMotion") {
                            var motionApplied = 0;
                            for (var mi = 0; mi < videoTargets.length; mi++) {
                                var mr = applyMotionStep(videoTargets[mi], st.property, st.value);
                                if (mr.ok) motionApplied++;
                                else warnings.push(mr.error);
                            }
                            if (motionApplied > 0) executed++;
                            else if (videoTargets.length === 0) {
                                warnings.push("Nenhum clipe de vídeo para ajustar " + st.property + ".");
                            }
                        } else if (st.type === "setColorLabel") {
                            if (!isValidLabel(st.colorIndex)) {
                                warnings.push("Índice de cor inválido (esperado inteiro 0..15).");
                                continue;
                            }
                            if (placedAdjClips.length > 0 || (placedLayerClips.length > 0 && ltCfg.kind !== "mogrt")) {
                                // A camada já entrou com a cor (ver overwriteWithLabel)
                                if (clipsFollowItemLabel()) {
                                    warnings.push("A cor não ficou: o projeto está configurado para todos os clipes seguirem a cor do item (File > Project Settings > General).");
                                }
                                executed++;
                                continue;
                            }
                            var labelTargets = videoTargets.length > 0 ? videoTargets : clips;
                            var labeled = 0;
                            for (var k = 0; k < labelTargets.length; k++) {
                                var lItem = labelTargets[k].projectItem;
                                if (!lItem || typeof lItem.setColorLabel !== "function") continue;
                                try {
                                    if (typeof lItem.getColorLabel === "function") labelRecords.push({ item: lItem, label: Number(lItem.getColorLabel()) });
                                } catch (eOldL) {}
                                lItem.setColorLabel(Number(st.colorIndex));
                                labeled++;
                            }
                            if (labeled > 0) {
                                executed++;
                                if (!clipsFollowItemLabel()) {
                                    warnings.push("A cor mudou no item do projeto. O clipe que já estava na timeline mantém a cor antiga: o Premiere não deixa scripts mudarem.");
                                }
                            } else {
                                warnings.push("Este clipe não permite mudar a cor por script.");
                            }
                        } else if (st.type === "addMarker") {
                            if (seq.markers && typeof seq.markers.createMarker === "function") {
                                var markerTime = 0;
                                if (videoTargets.length > 0) markerTime = Number(videoTargets[0].start.seconds);
                                else if (clips.length > 0) markerTime = Number(clips[0].start.seconds);
                                else markerTime = getPlayheadSec(seq);
                                var m = seq.markers.createMarker(markerTime);
                                if (m) {
                                    m.name = String(st.name || "Augustinus");
                                    if (st.comments) m.comments = String(st.comments);
                                    executed++;
                                }
                            } else {
                                warnings.push("Coleção de marcadores indisponível nesta sequência.");
                            }
                        }
                    } catch (eStep) {
                        warnings.push("Etapa '" + st.type + "': " + eStep.message);
                    }
                }
            } finally {
                undoEnd();
            }

            if (executed === 0 && placedAdjClips.length === 0 && placedLayerClips.length === 0) {
                return fail(warnings.length ? warnings[0] : "Nenhuma etapa compatível foi executada na macro.");
            }
            if (macroUndoRecords.length > 0 || placedAdjRecords.length > 0) {
                pushApplyUndoEntry({
                    kind: "macro",
                    name: macro.name || "Macro",
                    clipRecords: macroUndoRecords,
                    placedAdjRecords: placedAdjRecords,
                    labelRecords: labelRecords
                });
            }
            return ok({
                pendingParams: pendingParams,
                simplifiedCurves: simplifiedCurves,
                appliedEffects: appliedEffects,
                appliedParams: appliedParams,
                skippedParams: skippedParams,
                executedSteps: executed,
                placedAdjustmentLayers: placedAdjClips.length,
                placedLayerTemplates: placedLayerClips.length,
                warnings: warnings,
                name: macro.name || "Macro"
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function exportSnapshot(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            if (!ensureQE()) return fail("QE DOM indisponível.");
            var qeSeq = qe.project.getActiveSequence();
            if (!qeSeq) return fail("Sequência QE indisponível.");

            var outDir = String(payload.outputDir || "");
            if (!outDir) return fail("Pasta de destino do snapshot não configurada.");

            // Expand {PastaDoProjeto} placeholder safely
            if (outDir.indexOf("{PastaDoProjeto}") !== -1) {
                if (!app.project.path) {
                    return fail("Salve o projeto no Premiere Pro antes de usar {PastaDoProjeto}.");
                }
                var projFile = new File(app.project.path);
                outDir = outDir.replace(/\{PastaDoProjeto\}/g, projFile.parent.fsName);
            }

            var folder = new Folder(outDir);
            if (!folder.exists) {
                if (!folder.create()) {
                    return fail("Não foi possível criar a pasta de snapshots: " + outDir);
                }
            }

            var fmt = String(payload.format || "png").toLowerCase() === "jpg" ? "jpg" : "png";
            var tc = String(qeSeq.CTI.timecode || "00-00-00-00").replace(/[:;]/g, "-");
            var seqName = sanitizeFileName(seq.name || "Seq");
            var pattern = String(payload.pattern || "{Sequencia}_{Timecode}");
            var fileBase = sanitizeFileName(
                pattern.replace(/\{Sequencia\}/g, seqName).replace(/\{Timecode\}/g, tc)
            );
            // Strip any trailing image extension because Premiere QE exportFramePNG/JPEG appends it automatically
            fileBase = fileBase.replace(/\.(png|jpe?g)$/i, "");
            var folderClean = String(folder.fsName || "").replace(/[\\\/]+$/, "");
            var basePath = folderClean + "\\" + fileBase;

            var exported = false;
            if (fmt === "jpg") {
                exported = qeSeq.exportFrameJPEG(qeSeq.CTI.timecode, basePath);
            } else {
                exported = qeSeq.exportFramePNG(qeSeq.CTI.timecode, basePath);
            }

            // Check possible output paths (normal extension, exact, or legacy double extension)
            var candidates = [basePath + "." + fmt, basePath, basePath + "." + fmt + "." + fmt];
            var checkFile = null;
            for (var ci = 0; ci < candidates.length; ci++) {
                var cf = new File(candidates[ci]);
                if (cf.exists) {
                    checkFile = cf;
                    break;
                }
            }
            if (!checkFile) {
                return fail("Falha ao exportar frame para: " + basePath + "." + fmt + " (ret=" + String(exported) + ")");
            }

            var fullPath = checkFile.fsName;
            var imported = false;
            if (payload.autoImport) {
                var bin = findOrCreateBin(String(payload.binName || "_Snapshots"), payload.autoCreateBin !== false);
                imported = app.project.importFiles([fullPath], true, bin, false);
            }

            return ok({
                path: fullPath,
                format: fmt,
                imported: Boolean(imported),
                binName: String(payload.binName || "_Snapshots")
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function getLabelColors() {
        var items = [];
        var foundCount = 0;
        var hasProps = (typeof app !== "undefined" && app && app.properties && typeof app.properties.getProperty === "function");
        for (var i = 0; i < 16; i++) {
            var nameVal = "";
            var colorVal = "";
            if (hasProps) {
                try {
                    var rn = app.properties.getProperty("BE.Prefs.LabelNames." + i);
                    if (rn !== undefined && rn !== null && String(rn).replace(/^\s+|\s+$/g, "") !== "") {
                        nameVal = String(rn);
                    }
                } catch (_en) {}
                try {
                    var rc = app.properties.getProperty("BE.Prefs.LabelColors." + i);
                    if (rc !== undefined && rc !== null && String(rc).replace(/^\s+|\s+$/g, "") !== "") {
                        colorVal = String(rc);
                    }
                } catch (_ec) {}
            }
            if (nameVal !== "" || colorVal !== "") {
                foundCount++;
            }
            items.push({ idx: i, name: nameVal, rawColor: colorVal });
        }
        return ok({
            labels: items,
            foundCount: foundCount,
            source: foundCount > 0 ? "premiere_live" : "unavailable"
        });
    }

    // Posição no histórico do Premiere: só muda com edição de verdade (o que o script grava não conta)
    function historyMark() {
        try {
            app.enableQE();
            var index = Number(qe.project.undoStackIndex());
            if (!isFinite(index)) return fail("Histórico indisponível.");
            return ok({ index: index, project: String(app.project.documentID || app.project.path || "") });
        } catch (e) {
            return fail(e.message);
        }
    }

    function nativeUndo() {
        try {
            app.enableQE();
            qe.project.undo();
            return ok({});
        } catch (e) {
            return fail(e.message);
        }
    }

    // Esquece a última ação sem mexer no clipe: o usuário já a desfez pelo próprio Premiere
    function dropLastApply() {
        applyUndoStack.pop();
        return ok({ remainingUndoCount: applyUndoStack.length });
    }

    /** Posição no histórico do Premiere. Só a igualdade é confiável; null quando não dá para ler. */
    function readUndoIndex() {
        try {
            app.enableQE();
            var index = Number(qe.project.undoStackIndex());
            return isFinite(index) ? index : null;
        } catch (e) {
            return null;
        }
    }

    /** Camadas que o motor pôs em um passo só: se nada mudou depois, o Desfazer do Premiere tira todas de uma vez. */
    function undoPlacedNatively(seq, entry) {
        if (entry.nativeStepAt === undefined || entry.nativeStepAt === null || readUndoIndex() !== entry.nativeStepAt) return 0;
        var recs = entry.placedAdjRecords || [];
        qe.project.undo();
        for (var i = 0; i < recs.length; i++) {
            if (findClipFromUndoRecord(seq, recs[i])) return 0;
        }
        return recs.length;
    }

    /** Medido no 26.5.4: remover um clipe com o Warp Stabilizer analisando trava o Premiere. O efeito sai antes. */
    function removeStabilizer(seq, clip, trackIndex) {
        var count = clip.components ? getCollectionCount(clip.components) : 0;
        var qeClip = null;
        for (var i = count - 1; i >= 0; i--) {
            if (String(clip.components[i].matchName || "") !== "AE.ADBE SubspaceStabilizer") continue;
            if (!qeClip) qeClip = findMatchingQeClip(clip, seq, trackIndex);
            if (qeClip) qeClip.getComponentAt(i).remove();
        }
    }

    function undoLastApply() {
        try {
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            if (applyUndoStack.length === 0) {
                return fail("Nenhuma ação recente do Augustinus para desfazer.");
            }
            var otherSeqName = findUndoSequenceMismatch(applyUndoStack[applyUndoStack.length - 1], seq);
            if (otherSeqName !== null) {
                // A ação continua na pilha para quando o usuário voltar
                return JSON.stringify({
                    ok: false,
                    retryable: true,
                    error: "A última ação foi feita na sequência \"" + otherSeqName + "\". Volte para ela para desfazer."
                });
            }
            var entry = applyUndoStack.pop();
            var restoredClips = 0;
            var removedEffects = 0;
            var removedLayers = 0;
            var keptEffects = 0;
            var restoredParams = 0;
            var failedParams = 0;

            undoStart();
            try {
                // Step A: Remove Adjustment Layers placed by macro
                var adjRecs = entry.placedAdjRecords || [];
                removedLayers = undoPlacedNatively(seq, entry);
                for (var ai = 0; removedLayers < adjRecs.length && ai < adjRecs.length; ai++) {
                    var aRec = adjRecs[ai];
                    var adjClip = findClipFromUndoRecord(seq, aRec);
                    if (adjClip && typeof adjClip.remove === "function") {
                        try {
                            if (!aRec.isAudio) removeStabilizer(seq, adjClip, aRec.trackIndex);
                            adjClip.remove(false, false);
                            removedLayers++;
                        } catch (eRemAdj) {}
                    }
                }

                var lblRecs = entry.labelRecords || [];
                for (var li = lblRecs.length - 1; li >= 0; li--) {
                    try { lblRecs[li].item.setColorLabel(lblRecs[li].label); } catch (eLbl) {}
                }

                // Step B: Restore modified clips (remove newly added effects + restore intrinsic params/keyframes)
                var cRecs = entry.clipRecords || [];
                for (var ci = 0; ci < cRecs.length; ci++) {
                    var rec = cRecs[ci];
                    var located = locateFromUndoRecord(seq, rec);
                    var domClip = located.item;
                    if (!domClip) continue;

                    // Tira só os efeitos que esta ação pôs, pelo QE DOM
                    var curCompCount = domClip.components ? getCollectionCount(domClip.components) : 0;
                    var range = findAddedRange(domClip, rec);
                    if (!range) keptEffects++;
                    if (range && range.count > 0) {
                        var qeClip = findMatchingQeClip(domClip, seq, located.track);
                        if (qeClip && typeof qeClip.getComponentAt === "function") {
                            for (var qci = range.from + range.count - 1; qci >= range.from; qci--) {
                                try {
                                    var qc = qeClip.getComponentAt(qci);
                                    if (qc && typeof qc.remove === "function") {
                                        qc.remove();
                                        removedEffects++;
                                    }
                                } catch (eRemComp) {}
                            }
                        }
                    }

                    // Restore intrinsic component parameters & keyframes
                    var snaps = rec.intrinsicSnapshots || [];
                    for (var si = 0; si < snaps.length; si++) {
                        var snap = snaps[si];
                        var comp = findComponentByNameOrMatch(domClip, snap.matchName, snap.displayName);
                        if (!comp || !comp.properties || !snap.params) continue;

                        // Order Uniform Scale BEFORE Scale / Scale Width / Scale Height
                        var orderedSnaps = [];
                        var otherSnaps = [];
                        for (var sp0 = 0; sp0 < snap.params.length; sp0++) {
                            var ps0 = snap.params[sp0];
                            if (ps0 && (ps0.name === "Uniform Scale" || ps0.name === "Escala uniforme")) {
                                orderedSnaps.push(ps0);
                            } else {
                                otherSnaps.push(ps0);
                            }
                        }
                        for (var sp1 = 0; sp1 < otherSnaps.length; sp1++) {
                            orderedSnaps.push(otherSnaps[sp1]);
                        }

                        var usedPropIndices = {};
                        var blendModeApplied = false;
                        var pendingWrites = [];
                        var compMatch = String(comp.matchName || "");

                        for (var pi = 0; pi < orderedSnaps.length; pi++) {
                            var pSnap = orderedSnaps[pi];
                            if (!pSnap || !pSnap.name) continue;
                            if (compMatch === "AE.ADBE Opacity" && (pSnap.name === "Blend Mode" || pSnap.name === "Modo de mesclagem")) {
                                if (blendModeApplied) continue;
                                blendModeApplied = true;
                            }
                            var targetProp = findUnusedProperty(comp, pSnap, usedPropIndices);
                            if (!targetProp) continue;
                            pendingWrites.push({ prop: targetProp, snap: pSnap });
                        }

                        for (var wi = 0; wi < pendingWrites.length; wi++) {
                            var item = pendingWrites[wi];
                            try {
                                if (restoreParamFromSnapshot(item.prop, item.snap)) restoredParams++;
                            } catch (eRest) {
                                failedParams++;
                            }
                        }
                    }
                    restoredClips++;
                }
            } finally {
                undoEnd();
            }

            if (restoredClips === 0 && removedLayers === 0) {
                return fail("O clipe de \"" + (entry.name || "Ação") + "\" não está mais na timeline. Nada foi alterado.");
            }
            return ok({
                undoneName: entry.name || "Ação",
                restoredParams: restoredParams,
                failedParams: failedParams,
                restoredClips: restoredClips,
                removedEffects: removedEffects,
                keptEffects: keptEffects,
                removedLayers: removedLayers,
                remainingUndoCount: applyUndoStack.length
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    return {
        ping: ping,
        getCatalog: getCatalog,
        getLabelColors: getLabelColors,
        applyEffect: applyEffect,
        applyTransition: applyTransition,
        captureClipPreset: captureClipPreset,
        captureLayerTemplate: captureLayerTemplate,
        applyPreset: applyPreset,
        completePendingParams: completePendingParams,
        prepareNativeCurves: prepareNativeCurves,
        motorUndoImport: motorUndoImport,
        motorUndoStep: motorUndoStep,
        runMacro: runMacro,
        prepareLayerMacro: prepareLayerMacro,
        finishLayerMacro: finishLayerMacro,
        undoLastApply: undoLastApply,
        historyMark: historyMark,
        nativeUndo: nativeUndo,
        dropLastApply: dropLastApply,
        exportSnapshot: exportSnapshot
    };
})();
