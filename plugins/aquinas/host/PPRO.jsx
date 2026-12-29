// Aquinas (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (no let, const, arrow functions, template literals)

#include "json2.jsx"

$._TTM_AQUINAS = (function () {
    var UNDEAD_KEY = "knights_of_the_editing_table.undead";
    var TICKS_PER_SEC = 254016000000;
    var applyUndoStack = ($ && $._TTM_AQUINAS_UNDO_STACK instanceof Array)
        ? $._TTM_AQUINAS_UNDO_STACK
        : ($._TTM_AQUINAS_UNDO_STACK = []);
    var MAX_APPLY_UNDO = 20;

    var COMP_FRIENDLY_NAMES = {
        "AE.ADBE Motion": "Movimento",
        "AE.ADBE Opacity": "Opacidade",
        "AE.ADBE Geometry2": "Transformar",
        "AE.ADBE Time Remapping": "Remapeamento de tempo",
        "AE.ADBE Gaussian Blur 2": "Desfoque Gaussiano",
        "AE.ADBE Directional Blur": "Desfoque Direcional",
        "AE.ADBE Crop": "Cortar",
        "AE.ADBE Drop Shadow": "Sombra",
        "AE.ADBE Vector Motion": "Movimento Vetorial",
        "AE.ADBE Text": "Texto",
        "AE.ADBE Shape": "Forma"
    };

    var PROP_FRIENDLY_NAMES = {
        "Position": "Posição",
        "Posição": "Posição",
        "Posicao": "Posição",
        "Scale": "Escala",
        "Escala": "Escala",
        "Scale Width": "Largura da Escala",
        "Largura da escala": "Largura da Escala",
        "Largura da Escala": "Largura da Escala",
        "Scale Height": "Altura da Escala",
        "Altura da escala": "Altura da Escala",
        "Altura da Escala": "Altura da Escala",
        "Rotation": "Rotação",
        "Rotação": "Rotação",
        "Rotacao": "Rotação",
        "Anchor Point": "Ponto de Ancoragem",
        "Ponto de ancoragem": "Ponto de Ancoragem",
        "Ponto de Ancoragem": "Ponto de Ancoragem",
        "Opacity": "Opacidade",
        "Opacidade": "Opacidade",
        "Anti-flicker Filter": "Filtro Anti-cintilação",
        "Blurriness": "Desfoque",
        "Desfoque": "Desfoque",
        "Skew": "Inclinação",
        "Skew Axis": "Eixo de Inclinação",
        "Crop Left": "Corte Esquerda",
        "Cortar à esquerda": "Corte Esquerda",
        "Crop Top": "Corte Topo",
        "Cortar na parte superior": "Corte Topo",
        "Crop Right": "Corte Direita",
        "Cortar à direita": "Corte Direita",
        "Crop Bottom": "Corte Base",
        "Cortar na parte inferior": "Corte Base",
        "Level": "Nível",
        "Nível": "Nível",
        "Volume": "Nível"
    };

    var PROP_LOCALE_ALIASES = {
        "Scale": ["Escala"],
        "Escala": ["Scale"],
        "Scale Width": ["Largura da escala", "Largura da Escala"],
        "Largura da escala": ["Scale Width", "Largura da Escala"],
        "Largura da Escala": ["Scale Width", "Largura da escala"],
        "Scale Height": ["Altura da escala", "Altura da Escala"],
        "Altura da escala": ["Scale Height", "Altura da Escala"],
        "Altura da Escala": ["Scale Height", "Altura da escala"],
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
        "Ponto de Ancoragem": ["Anchor Point"],
        "Crop Left": ["Cortar à esquerda"],
        "Cortar à esquerda": ["Crop Left"],
        "Crop Top": ["Cortar na parte superior"],
        "Cortar na parte superior": ["Crop Top"],
        "Crop Right": ["Cortar à direita"],
        "Cortar à direita": ["Crop Right"],
        "Crop Bottom": ["Cortar na parte inferior"],
        "Cortar na parte inferior": ["Crop Bottom"],
        "Blurriness": ["Desfoque"],
        "Desfoque": ["Blurriness"],
        "Volume": ["Level", "Nível"],
        "Level": ["Volume", "Nível"],
        "Nível": ["Level", "Volume"]
    };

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

    function getActiveSequence() {
        if (!app || !app.project) return null;
        return app.project.activeSequence || null;
    }

    function getCollectionCount(col) {
        if (!col) return 0;
        if (typeof col.numItems === "number") return col.numItems;
        if (typeof col.length === "number") return col.length;
        return 0;
    }

    function getTracksCount(tracks) {
        if (!tracks) return 0;
        if (typeof tracks.numTracks === "number") return tracks.numTracks;
        if (typeof tracks.length === "number") return tracks.length;
        return 0;
    }

    function getTimebaseTicks(seq) {
        try {
            if (seq && seq.timebase) {
                var tb = Number(seq.timebase);
                if (tb > 0 && isFinite(tb)) return tb;
            }
        } catch (e) {}
        return Math.round(TICKS_PER_SEC / 30);
    }

    function getSequenceFps(seq) {
        var tb = getTimebaseTicks(seq);
        var fps = TICKS_PER_SEC / tb;
        if (fps > 0 && isFinite(fps)) {
            return Math.round(fps * 1000) / 1000;
        }
        return 30;
    }

    function getFrameDurationSec(seq) {
        return getTimebaseTicks(seq) / TICKS_PER_SEC;
    }

    function makeTime(sec, seq) {
        var s = Number(sec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        var frameTicks = getTimebaseTicks(seq);
        var ticksNum = Math.round((s * TICKS_PER_SEC) / frameTicks) * frameTicks;
        s = ticksNum / TICKS_PER_SEC;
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

    function makeExactTime(sec, ticksStr, seq) {
        var s = Number(sec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        var cleanTicks = "";
        if (ticksStr !== undefined && ticksStr !== null) {
            var ts = String(ticksStr).replace(/^\s+|\s+$/g, "");
            if (/^\d+$/.test(ts)) {
                cleanTicks = ts;
                s = Number(cleanTicks) / TICKS_PER_SEC;
            }
        }
        if (!cleanTicks) {
            return makeTime(s, seq);
        }
        try {
            var t = new Time();
            t.ticks = cleanTicks;
            if (isNaN(Number(t.seconds)) || Math.abs(Number(t.seconds) - s) > 0.1) {
                t.seconds = s;
            }
            return t;
        } catch (eTime) {}
        return { seconds: s, ticks: cleanTicks };
    }
    function timeObjToSec(t) {
        if (typeof t === "number") return isFinite(t) ? t : 0;
        if (t && typeof t === "object") {
            if (typeof t.seconds === "number" && isFinite(t.seconds)) return t.seconds;
            if (t.ticks !== undefined) {
                var n = Number(t.ticks);
                if (isFinite(n)) return n / TICKS_PER_SEC;
            }
        }
        return 0;
    }

    function timeObjToTicks(t, seq) {
        if (t && typeof t === "object" && t.ticks !== undefined && String(t.ticks) !== "") {
            return String(t.ticks);
        }
        var sec = timeObjToSec(t);
        var frameTicks = getTimebaseTicks(seq);
        return String(Math.round((sec * TICKS_PER_SEC) / frameTicks) * frameTicks);
    }

    function getPlayheadSec(seq) {
        try {
            if (seq && typeof seq.getPlayerPosition === "function") {
                var pos = seq.getPlayerPosition();
                return timeObjToSec(pos);
            }
        } catch (e) {}
        return 0;
    }

    function isAudioClip(clip) {
        try {
            if (clip && clip.mediaType) {
                return String(clip.mediaType).toLowerCase() === "audio";
            }
        } catch (e) {}
        return false;
    }

    var ADJ_LAYER_NAMES = {
        "adjustment layer": true,
        "camada de ajuste": true,
        "capa de ajuste": true,
        "calque d'effets": true,
        "einstellungsebene": true
    };

    function isAdjustmentClip(clip) {
        try {
            if (typeof clip.isAdjustmentLayer === "function" && clip.isAdjustmentLayer()) return true;
        } catch (e) {}
        // Still PNG/JPG images also start at inPoint=3600s, so check localized name + empty media path
        try {
            var nameLower = String(clip.name || "").toLowerCase();
            if (ADJ_LAYER_NAMES[nameLower]) {
                var pi = clip.projectItem;
                if (pi && typeof pi.getMediaPath === "function") {
                    if (String(pi.getMediaPath() || "") === "") return true;
                }
            }
        } catch (e2) {}
        return false;
    }

    function getSelectedClips(seq) {
        var result = [];
        if (!seq) return result;
        try {
            var sel = seq.getSelection();
            if (sel && sel.length) {
                for (var i = 0; i < sel.length; i++) {
                    if (sel[i]) result.push(sel[i]);
                }
            }
        } catch (e) {}
        return result;
    }

    function findClipTrackIndex(domClip, seq) {
        if (!domClip || !seq) return -1;
        var audio = isAudioClip(domClip);
        var tracks = audio ? seq.audioTracks : seq.videoTracks;
        var numTracks = getTracksCount(tracks);
        var targetNodeId = "";
        try { targetNodeId = String(domClip.nodeId || ""); } catch (e0) {}
        var targetStart = "";
        var targetEnd = "";
        try { targetStart = String(domClip.start.ticks); targetEnd = String(domClip.end.ticks); } catch (e1) {}
        for (var t = 0; t < numTracks; t++) {
            var tr = tracks[t];
            if (!tr || !tr.clips) continue;
            var nClips = getCollectionCount(tr.clips);
            for (var c = 0; c < nClips; c++) {
                var item = tr.clips[c];
                if (!item) continue;
                if (item === domClip) return t;
                var itemNodeId = "";
                try { itemNodeId = String(item.nodeId || ""); } catch (e2) {}
                if (targetNodeId && itemNodeId) {
                    if (itemNodeId === targetNodeId) return t;
                    continue; // clipes empilhados com o mesmo começo e fim são comuns: horário igual não basta
                }
                try {
                    if (targetStart && String(item.start.ticks) === targetStart && String(item.end.ticks) === targetEnd) {
                        return t;
                    }
                } catch (e3) {}
            }
        }
        return -1;
    }

    function getClipUidFast(clip, seq) {
        try {
            if (clip && clip.nodeId !== undefined && String(clip.nodeId) !== "") {
                return String(clip.nodeId);
            }
        } catch (e) {}
        var trackIdx = findClipTrackIndex(clip, seq);
        return getClipUid(clip, trackIdx);
    }

    function getClipUid(clip, trackIdx) {
        try {
            if (clip && clip.nodeId !== undefined && String(clip.nodeId) !== "") {
                return String(clip.nodeId);
            }
        } catch (e) {}
        var mt = isAudioClip(clip) ? "a" : "v";
        var sTicks = "";
        var eTicks = "";
        try { sTicks = String(clip.start.ticks); } catch (e1) {}
        try { eTicks = String(clip.end.ticks); } catch (e2) {}
        return mt + "_" + String(trackIdx) + "_" + sTicks + "_" + eTicks;
    }

    function isTimeRemappingComponent(comp) {
        if (!comp) return false;
        var mn = String(comp.matchName || "").toLowerCase();
        var dn = String(comp.displayName || "").toLowerCase();
        if (mn.indexOf("time remapping") !== -1 || mn.indexOf("timeremapping") !== -1) return true;
        if (dn.indexOf("time remapping") !== -1 || dn.indexOf("remapeamento de tempo") !== -1) return true;
        return false;
    }

    function friendlyCompName(matchName, displayName) {
        if (matchName && COMP_FRIENDLY_NAMES[matchName]) return COMP_FRIENDLY_NAMES[matchName];
        return displayName || matchName || "Efeito";
    }

    function friendlyPropName(displayName) {
        if (displayName && PROP_FRIENDLY_NAMES[displayName]) return PROP_FRIENDLY_NAMES[displayName];
        return displayName || "Propriedade";
    }

    function normalizePropValue(val) {
        if (typeof val === "number") {
            return (isFinite(val) && !isNaN(val)) ? val : null;
        }
        if (val instanceof Array || (val && typeof val === "object" && typeof val.length === "number")) {
            if (val.length === 0 || val.length > 4) return null;
            var out = [];
            for (var i = 0; i < val.length; i++) {
                var n = Number(val[i]);
                if (!isFinite(n) || isNaN(n)) return null;
                out.push(n);
            }
            return out;
        }
        return null;
    }

    function findClipByUid(seq, clipUid) {
        if (!seq || !clipUid) return null;
        var target = String(clipUid);
        // Check selection FIRST in O(selected) to avoid scanning 600+ clips per track
        var sel = getSelectedClips(seq);
        for (var s = 0; s < sel.length; s++) {
            var fastUid = "";
            try {
                if (sel[s] && sel[s].nodeId !== undefined) fastUid = String(sel[s].nodeId);
            } catch (eUid) {}
            if (fastUid && fastUid === target) return sel[s];
            if (!fastUid) {
                var st = findClipTrackIndex(sel[s], seq);
                if (getClipUid(sel[s], st) === target) return sel[s];
            }
        }
        var groups = [seq.videoTracks, seq.audioTracks];
        for (var g = 0; g < groups.length; g++) {
            var tracks = groups[g];
            var nT = getTracksCount(tracks);
            for (var t = 0; t < nT; t++) {
                var tr = tracks[t];
                if (!tr || !tr.clips) continue;
                var nC = getCollectionCount(tr.clips);
                for (var c = 0; c < nC; c++) {
                    var cl = tr.clips[c];
                    if (cl && getClipUid(cl, t) === target) return cl;
                }
            }
        }
        return null;
    }

    function findComponentForOp(clip, compIndex, compMatchName, compDisplayName) {
        if (!clip || !clip.components) return null;
        var count = getCollectionCount(clip.components);
        if (typeof compIndex === "number" && compIndex >= 0 && compIndex < count) {
            var byIdx = clip.components[compIndex];
            if (byIdx && (!compMatchName || String(byIdx.matchName || "") === String(compMatchName))) {
                return byIdx;
            }
        }
        for (var i = 0; i < count; i++) {
            var c1 = clip.components[i];
            if (c1 && compMatchName && String(c1.matchName || "") === String(compMatchName)) return c1;
        }
        for (var j = 0; j < count; j++) {
            var c2 = clip.components[j];
            if (c2 && compDisplayName && String(c2.displayName || "") === String(compDisplayName)) return c2;
        }
        return null;
    }

    function findPropertyForOp(comp, propIndex, propDisplayName) {
        if (!comp || !comp.properties) return null;
        var count = getCollectionCount(comp.properties);
        if (typeof propIndex === "number" && propIndex >= 0 && propIndex < count) {
            var byIdx = comp.properties[propIndex];
            if (byIdx && (!propDisplayName || String(byIdx.displayName || "") === String(propDisplayName))) {
                return byIdx;
            }
        }
        for (var i = 0; i < count; i++) {
            var p1 = comp.properties[i];
            if (p1 && propDisplayName && String(p1.displayName || "") === String(propDisplayName)) return p1;
        }
        var aliases = PROP_LOCALE_ALIASES[propDisplayName];
        if (aliases) {
            for (var a = 0; a < aliases.length; a++) {
                var target = aliases[a];
                for (var j = 0; j < count; j++) {
                    var p2 = comp.properties[j];
                    if (p2 && String(p2.displayName || "") === target) return p2;
                }
            }
        }
        return null;
    }

    function ping() {
        var seq = getActiveSequence();
        var sel = getSelectedClips(seq);
        return ok({
            hasProject: Boolean(app && app.project && app.project.name),
            projectName: (app && app.project && app.project.name) ? String(app.project.name) : "",
            hasSequence: Boolean(seq),
            sequenceName: seq ? String(seq.name) : "",
            fps: seq ? getSequenceFps(seq) : 30,
            timebase: seq ? String(getTimebaseTicks(seq)) : String(Math.round(TICKS_PER_SEC / 30)),
            playheadSec: seq ? getPlayheadSec(seq) : 0,
            selectedCount: sel.length,
            undeadAvailable: hasUndead()
        });
    }

    function readPropValueAtKey(prop, keyRef) {
        var rawVal = null;
        try {
            rawVal = prop.getValueAtKey(keyRef);
        } catch (eGv) {
            try {
                if (typeof prop.getValueAtTime === "function") {
                    rawVal = prop.getValueAtTime(keyRef);
                } else {
                    return null;
                }
            } catch (eGv2) {
                return null;
            }
        }
        return normalizePropValue(rawVal);
    }

    function formatValDigest(val) {
        if (val === null || val === undefined) return "";
        if (typeof val === "number") {
            return String(Math.round(val * 1000));
        }
        if (val instanceof Array || (typeof val === "object" && typeof val.length === "number")) {
            var arrParts = [];
            for (var i = 0; i < val.length; i++) {
                arrParts.push(String(Math.round(Number(val[i]) * 1000)));
            }
            return "[" + arrParts.join(",") + "]";
        }
        return "";
    }

    function getSelectionDigest() {
        try {
            var seq = getActiveSequence();
            if (!seq) {
                return ok({ seqId: "", playheadBucket: 0, digest: "NO_SEQ", selectedCount: 0 });
            }
            var seqId = "";
            try { seqId = String(seq.sequenceID || seq.name || ""); } catch (eId) {}
            var sel = getSelectedClips(seq);
            var frameDur = getFrameDurationSec(seq);
            var phSec = getPlayheadSec(seq);
            var phBucket = frameDur > 0 ? Math.round(phSec / frameDur) : Math.round(phSec * 30);
            var parts = [seqId, String(sel.length)];

            for (var i = 0; i < sel.length; i++) {
                var clip = sel[i];
                var uid = "";
                try {
                    uid = (clip.nodeId !== undefined && String(clip.nodeId) !== "")
                        ? String(clip.nodeId)
                        : (String(clip.name || "") + "_" + String(clip.start.ticks || ""));
                } catch (eU) {}
                var sTk = "";
                var eTk = "";
                try { sTk = String(clip.start.ticks); } catch (eS) {}
                try { eTk = String(clip.end.ticks); } catch (eE) {}
                parts.push("C:" + uid + ":" + sTk + ":" + eTk);

                var comps = clip.components;
                var nComps = getCollectionCount(comps);
                for (var c = 0; c < nComps; c++) {
                    var comp = comps[c];
                    if (!comp || isTimeRemappingComponent(comp)) continue;
                    var pList = comp.properties;
                    var nProps = getCollectionCount(pList);
                    for (var p = 0; p < nProps; p++) {
                        var prop = pList[p];
                        if (!prop) continue;
                        var isTV = false;
                        try {
                            if (typeof prop.isTimeVarying === "function") isTV = Boolean(prop.isTimeVarying());
                        } catch (eTv) {}
                        if (!isTV || typeof prop.getKeys !== "function") continue;
                        var rKeys = null;
                        try { rKeys = prop.getKeys(); } catch (eGk) { rKeys = null; }
                        var kLen = (rKeys && rKeys.length) ? rKeys.length : 0;
                        if (kLen === 0) continue;
                        var firstTk = timeObjToTicks(rKeys[0], seq);
                        var lastTk = timeObjToTicks(rKeys[kLen - 1], seq);
                        var valHash = "";
                        if (kLen <= 6) {
                            var vhArr = [];
                            for (var vk = 0; vk < kLen; vk++) {
                                vhArr.push(formatValDigest(readPropValueAtKey(prop, rKeys[vk])));
                            }
                            valHash = vhArr.join("~");
                        } else {
                            var midIdx = Math.floor(kLen / 2);
                            valHash = formatValDigest(readPropValueAtKey(prop, rKeys[0])) + "~" +
                                formatValDigest(readPropValueAtKey(prop, rKeys[midIdx])) + "~" +
                                formatValDigest(readPropValueAtKey(prop, rKeys[kLen - 1]));
                        }
                        parts.push("P:" + c + ":" + p + ":" + kLen + ":" + firstTk + ":" + lastTk + ":" + valHash);
                    }
                }
            }
            return ok({
                seqId: seqId,
                playheadBucket: phBucket,
                digest: parts.join("|"),
                selectedCount: sel.length
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function safeAddAndSetKey(prop, tObj, secFallback, val, updateUI) {
        try {
            prop.addKey(tObj);
            prop.setValueAtKey(tObj, val, updateUI);
            return tObj;
        } catch (eTime) {
            prop.addKey(secFallback);
            prop.setValueAtKey(secFallback, val, updateUI);
            return secFallback;
        }
    }

    function safeSetInterp(prop, keyRef, secFallback, interpType, updateUI) {
        if (typeof prop.setInterpolationTypeAtKey !== "function") return;
        try {
            var ok1 = prop.setInterpolationTypeAtKey(keyRef, interpType, updateUI);
            if (ok1 === false) {
                try { prop.setInterpolationTypeAtKey(secFallback, interpType, updateUI); } catch (eFb) {}
            }
        } catch (e1) {
            try { prop.setInterpolationTypeAtKey(secFallback, interpType, updateUI); } catch (e2) {}
        }
    }

    function inspectSelectedClips() {
        try {
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa no Premiere Pro.");
            var sel = getSelectedClips(seq);
            var fps = getSequenceFps(seq);
            var timebase = String(getTimebaseTicks(seq));
            var playheadSec = getPlayheadSec(seq);
            var clipsOut = [];
            var skippedTimeRemapping = false;

            for (var i = 0; i < sel.length; i++) {
                var clip = sel[i];
                var fastNodeId = "";
                try {
                    if (clip && clip.nodeId !== undefined && String(clip.nodeId) !== "") {
                        fastNodeId = String(clip.nodeId);
                    }
                } catch (eNid) {}
                var trackIdx = fastNodeId ? -1 : findClipTrackIndex(clip, seq);
                var clipUid = fastNodeId || getClipUid(clip, trackIdx);
                var clipInSec = timeObjToSec(clip.inPoint);
                var clipStartSec = timeObjToSec(clip.start);
                var clipEndSec = timeObjToSec(clip.end);
                var adj = isAdjustmentClip(clip);
                var timelineDurSec = clipEndSec - clipStartSec;
                if (timelineDurSec <= 0) {
                    var outSec = timeObjToSec(clip.outPoint);
                    timelineDurSec = outSec - clipInSec;
                }
                if (timelineDurSec <= 0) timelineDurSec = 1;

                var propsOut = [];
                var comps = clip.components;
                var nComps = getCollectionCount(comps);
                for (var c = 0; c < nComps; c++) {
                    var comp = comps[c];
                    if (!comp) continue;
                    if (isTimeRemappingComponent(comp)) {
                        try {
                            var trProps = comp.properties;
                            var trCount = getCollectionCount(trProps);
                            for (var tp = 0; tp < trCount; tp++) {
                                if (trProps[tp] && typeof trProps[tp].isTimeVarying === "function" && trProps[tp].isTimeVarying()) {
                                    skippedTimeRemapping = true;
                                }
                            }
                        } catch (eTr) {}
                        continue;
                    }
                    var compMatch = String(comp.matchName || "");
                    var compDisplay = String(comp.displayName || compMatch);
                    var compLabel = friendlyCompName(compMatch, compDisplay);
                    var pList = comp.properties;
                    var nProps = getCollectionCount(pList);
                    var seenBlendMode = false;
                    for (var p = 0; p < nProps; p++) {
                        var prop = pList[p];
                        if (!prop) continue;
                        var pDispCheck = String(prop.displayName || "");
                        if (compMatch === "AE.ADBE Opacity" && (pDispCheck === "Blend Mode" || pDispCheck === "Modo de mesclagem")) {
                            if (seenBlendMode) continue;
                            seenBlendMode = true;
                        }
                        var isTV = false;
                        try {
                            if (typeof prop.isTimeVarying === "function") {
                                isTV = Boolean(prop.isTimeVarying());
                            }
                        } catch (eTv) {}
                        if (!isTV) continue;
                        if (typeof prop.getKeys !== "function") continue;
                        var rawKeys = null;
                        try { rawKeys = prop.getKeys(); } catch (eGk) { rawKeys = null; }
                        if (!rawKeys || !rawKeys.length || rawKeys.length < 2) continue;

                        var keysOut = [];
                        var validProp = true;
                        for (var k = 0; k < rawKeys.length; k++) {
                            var rk = rawKeys[k];
                            var rawVal = null;
                            try {
                                rawVal = prop.getValueAtKey(rk);
                            } catch (eGv) {
                                try {
                                    if (typeof prop.getValueAtTime === "function") {
                                        rawVal = prop.getValueAtTime(rk);
                                    } else {
                                        validProp = false;
                                        break;
                                    }
                                } catch (eGv2) {
                                    validProp = false;
                                    break;
                                }
                            }
                            var normVal = normalizePropValue(rawVal);
                            if (normVal === null) { validProp = false; break; }
                            var tSec = timeObjToSec(rk);
                            keysOut.push({
                                timeSec: tSec,
                                ticks: timeObjToTicks(rk, seq),
                                relSec: tSec - clipInSec,
                                value: normVal,
                                isArray: (normVal instanceof Array)
                            });
                        }
                        if (!validProp || keysOut.length < 2) continue;
                        keysOut.sort(function (a, b) { return a.timeSec - b.timeSec; });
                        var pDisp = String(prop.displayName || "Propriedade");
                        propsOut.push({
                            compIndex: c,
                            compMatchName: compMatch,
                            compDisplayName: compDisplay,
                            compLabel: compLabel,
                            propIndex: p,
                            propDisplayName: pDisp,
                            propLabel: friendlyPropName(pDisp),
                            keys: keysOut
                        });
                    }
                }

                clipsOut.push({
                    clipUid: clipUid,
                    name: String(clip.name || "Clipe"),
                    mediaType: isAudioClip(clip) ? "audio" : "video",
                    trackIndex: trackIdx,
                    isAdjustmentLayer: adj,
                    startSec: clipStartSec,
                    endSec: clipEndSec,
                    inPointSec: clipInSec,
                    durationSec: timelineDurSec,
                    properties: propsOut
                });
            }

            return ok({
                sequenceName: String(seq.name || ""),
                fps: fps,
                timebase: timebase,
                playheadSec: playheadSec,
                skippedTimeRemapping: skippedTimeRemapping,
                clips: clipsOut
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function removeInteriorKeys(prop, startSec, endSec, frameDurSec, seq) {
        var eps = frameDurSec * 0.45;
        var winStart = startSec + eps;
        var winEnd = endSec - eps;
        if (winEnd <= winStart) return 0;

        var removed = 0;
        var usedRange = false;
        if (typeof prop.removeKeyRange === "function" && (endSec - startSec) >= frameDurSec * 1.5) {
            try {
                // Guard range strictly inside interior so frame-rounding never deletes start/end anchors
                var rangeStart = startSec + frameDurSec * 0.6;
                var rangeEnd = endSec - frameDurSec * 0.6;
                if (typeof prop.getKeys === "function") {
                    var beforeKeys = prop.getKeys();
                    if (beforeKeys && beforeKeys.length) {
                        for (var b = 0; b < beforeKeys.length; b++) {
                            var bs = timeObjToSec(beforeKeys[b]);
                            if (bs > winStart && bs < winEnd) removed++;
                        }
                    }
                }
                if (removed > 0 && rangeEnd >= rangeStart) {
                    prop.removeKeyRange(makeTime(rangeStart, seq), makeTime(rangeEnd, seq), false);
                }
                usedRange = true;
            } catch (eRange) {
                usedRange = false;
                removed = 0;
            }
        }

        // Verify or fallback: remove any remaining interior keys one-by-one (reverse order, Time + seconds fallback)
        if (typeof prop.getKeys === "function" && typeof prop.removeKey === "function") {
            try {
                var remain = prop.getKeys();
                if (remain && remain.length) {
                    var toDelete = [];
                    for (var r = 0; r < remain.length; r++) {
                        var rs = timeObjToSec(remain[r]);
                        if (rs > winStart && rs < winEnd) {
                            toDelete.push(remain[r]);
                        }
                    }
                    for (var d = toDelete.length - 1; d >= 0; d--) {
                        var deletedOne = false;
                        try {
                            prop.removeKey(toDelete[d]);
                            deletedOne = true;
                        } catch (eRk1) {
                            try {
                                prop.removeKey(timeObjToSec(toDelete[d]));
                                deletedOne = true;
                            } catch (eRk2) {}
                        }
                        if (deletedOne && !usedRange) removed++;
                    }
                }
            } catch (eRem) {}
        }
        return removed;
    }

    function isArrayLike(v) {
        if (!v || typeof v !== "object") return false;
        if (v instanceof Array) return true;
        if (typeof v.length === "number" && v.length >= 0) return true;
        return false;
    }

    function findBestAnchorKey(rawKeys, targetSec, targetTicks, tolSec) {
        if (!rawKeys || !rawKeys.length) return null;
        var cleanTicks = (targetTicks !== undefined && targetTicks !== null) ? String(targetTicks).replace(/^\s+|\s+$/g, "") : "";
        if (cleanTicks) {
            for (var i = 0; i < rawKeys.length; i++) {
                var rk = rawKeys[i];
                if (rk && rk.ticks !== undefined && String(rk.ticks) === cleanTicks) {
                    return rk;
                }
            }
        }
        var best = null;
        var bestDiff = tolSec;
        for (var j = 0; j < rawKeys.length; j++) {
            var k = rawKeys[j];
            var diff = Math.abs(timeObjToSec(k) - targetSec);
            if (diff <= bestDiff) {
                bestDiff = diff;
                best = k;
            }
        }
        return best;
    }

    function readLiveAnchorValues(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var targets = payload && payload.targets;
            var anchors = {};
            if (!targets || !isArrayLike(targets)) return ok({ anchors: anchors });

            for (var i = 0; i < targets.length; i++) {
                var tg = targets[i];
                if (!tg || !tg.id) continue;
                var clip = findClipByUid(seq, tg.clipUid);
                if (!clip) continue;
                var comp = findComponentForOp(clip, tg.compIndex, tg.compMatchName, tg.compDisplayName);
                if (!comp) continue;
                var prop = findPropertyForOp(comp, tg.propIndex, tg.propDisplayName);
                if (!prop || typeof prop.getKeys !== "function") continue;
                var rawKeys = null;
                try { rawKeys = prop.getKeys(); } catch (eGk) { rawKeys = null; }
                if (!rawKeys || rawKeys.length < 2) continue;

                var kStart = findBestAnchorKey(rawKeys, Number(tg.startSec), tg.startTicks, 0.06);
                var kEnd = findBestAnchorKey(rawKeys, Number(tg.endSec), tg.endTicks, 0.06);
                if (!kStart || !kEnd) continue;

                var sVal = readPropValueAtKey(prop, kStart);
                var eVal = readPropValueAtKey(prop, kEnd);
                if (sVal === null || eVal === null) continue;

                anchors[String(tg.id)] = {
                    startSec: timeObjToSec(kStart),
                    endSec: timeObjToSec(kEnd),
                    startTicks: timeObjToTicks(kStart, seq),
                    endTicks: timeObjToTicks(kEnd, seq),
                    startValue: sVal,
                    endValue: eVal
                };
            }
            return ok({ anchors: anchors });
        } catch (e) {
            return fail(e.message);
        }
    }

    // O ExtendScript grava o tipo do keyframe mas não tem função para ler. Descobre pela forma da animação:
    // mede o valor a 25% e 75% de cada trecho. Trecho sem variação fica sem tipo (não dá para saber).
    function readKeyInterpolations(prop, keyList) {
        var i;
        if (typeof prop.getInterpolationTypeAtKey === "function") {
            for (i = 0; i < keyList.length; i++) {
                try { keyList[i].interpolation = prop.getInterpolationTypeAtKey(keyList[i].ref); } catch (eG) {}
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

    function exactTime(sec) {
        try {
            var t = new Time();
            t.seconds = sec;
            return t;
        } catch (e) { return { seconds: sec, ticks: String(Math.round(sec * TICKS_PER_SEC)) }; }
    }

    function captureSpanUndoSnapshot(prop, op, frameDurSec, seq, clip) {
        var keysSnap = [];
        if (typeof prop.getKeys !== "function") return null;
        var rawKeys = null;
        try { rawKeys = prop.getKeys(); } catch (eGk) { return null; }
        if (!rawKeys || !rawKeys.length) return null;

        var startSec = Number(op.startSec);
        var endSec = Number(op.endSec);
        var winMin = startSec - frameDurSec * 0.45;
        var winMax = endSec + frameDurSec * 0.45;

        for (var i = 0; i < rawKeys.length; i++) {
            var rk = rawKeys[i];
            var ts = timeObjToSec(rk);
            if (ts < winMin || ts > winMax) continue;
            var val = readPropValueAtKey(prop, rk);
            if (val === null) continue;
            keysSnap.push({
                timeSec: ts,
                ticks: timeObjToTicks(rk, seq),
                value: val,
                ref: rk
            });
        }
        if (keysSnap.length === 0) return null;
        readKeyInterpolations(prop, keysSnap);
        for (var n = 0; n < keysSnap.length; n++) {
            var it = keysSnap[n].interpolation;
            keysSnap[n].interp = (it === 4 || it === 5) ? it : 0;
            delete keysSnap[n].interpolation;
            delete keysSnap[n].ref;
        }
        var clipName = "";
        var clipIsAudio = false;
        var clipStartTicks = "";
        var clipEndTicks = "";
        if (clip) {
            try { clipName = String(clip.name || ""); } catch (eCn) {}
            clipIsAudio = isAudioClip(clip);
            try { clipStartTicks = String(clip.start.ticks || ""); } catch (eCs) {}
            try { clipEndTicks = String(clip.end.ticks || ""); } catch (eCe) {}
        }
        return {
            clipUid: String(op.clipUid || ""),
            clipName: clipName,
            isAudio: clipIsAudio,
            clipStartTicks: clipStartTicks,
            clipEndTicks: clipEndTicks,
            compIndex: op.compIndex,
            compMatchName: String(op.compMatchName || ""),
            compDisplayName: String(op.compDisplayName || ""),
            propIndex: op.propIndex,
            propDisplayName: String(op.propDisplayName || ""),
            startSec: startSec,
            endSec: endSec,
            keys: keysSnap,
            prevBakedRecord: op.prevBakedRecord || null
        };
    }

    function findClipForUndo(seq, item) {
        if (!seq || !item) return null;
        var byUid = findClipByUid(seq, item.clipUid);
        if (byUid) return byUid;
        var sTk = item.clipStartTicks ? String(item.clipStartTicks) : "";
        var eTk = item.clipEndTicks ? String(item.clipEndTicks) : "";
        if (!sTk || !eTk) return null;
        var targetName = item.clipName ? String(item.clipName) : "";
        var groups = item.isAudio ? [seq.audioTracks, seq.videoTracks] : [seq.videoTracks, seq.audioTracks];
        var fallbackMatch = null;
        for (var g = 0; g < groups.length; g++) {
            var tracks = groups[g];
            var nT = getTracksCount(tracks);
            for (var t = 0; t < nT; t++) {
                var tr = tracks[t];
                if (!tr || !tr.clips) continue;
                var nC = getCollectionCount(tr.clips);
                for (var c = 0; c < nC; c++) {
                    var cl = tr.clips[c];
                    if (!cl) continue;
                    var cs = "";
                    var ce = "";
                    try { cs = String(cl.start.ticks || ""); ce = String(cl.end.ticks || ""); } catch (eT) { continue; }
                    if (cs === sTk && ce === eTk) {
                        var cname = "";
                        try { cname = String(cl.name || ""); } catch (eN) {}
                        if (targetName && cname === targetName) return cl;
                        if (!fallbackMatch) fallbackMatch = cl;
                    }
                }
            }
        }
        return fallbackMatch;
    }

    function applyBakedSpans(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa no Premiere Pro.");
            var ops = payload && payload.operations;
            if (!ops || !isArrayLike(ops) || ops.length === 0) {
                return fail("Nenhuma operação de curva enviada.");
            }

            var frameDur = getFrameDurationSec(seq);
            var appliedSpans = 0;
            var writtenKeys = 0;
            var removedKeys = 0;
            var skipped = 0;
            var errors = [];
            var undoItems = [];
            var appliedOps = [];
            var startMark = safeParse(historyMark());
            var historyBefore = startMark && startMark.ok ? startMark.data.index : null;

            undoStart();
            for (var oi = 0; oi < ops.length; oi++) {
                var op = ops[oi];
                var undoSnap = null;
                var opDone = false;
                var isLastOp = (oi === ops.length - 1);
                if (!op) { skipped++; continue; }

                var clip = findClipByUid(seq, op.clipUid);
                if (!clip) {
                    skipped++;
                    errors.push("Clipe não encontrado: " + String(op.clipUid || ""));
                    continue;
                }
                var comp = findComponentForOp(clip, op.compIndex, op.compMatchName, op.compDisplayName);
                if (!comp) {
                    skipped++;
                    errors.push("Efeito não encontrado: " + String(op.compMatchName || op.compDisplayName || ""));
                    continue;
                }
                var prop = findPropertyForOp(comp, op.propIndex, op.propDisplayName);
                if (!prop) {
                    skipped++;
                    errors.push("Propriedade não encontrada: " + String(op.propDisplayName || ""));
                    continue;
                }

                var startSec = Number(op.startSec);
                var endSec = Number(op.endSec);
                if (!isFinite(startSec) || !isFinite(endSec) || endSec <= startSec) {
                    skipped++;
                    continue;
                }

                try {
                    undoSnap = captureSpanUndoSnapshot(prop, op, frameDur, seq, clip);
                    prop.setTimeVarying(true);
                    removedKeys += removeInteriorKeys(prop, startSec, endSec, frameDur, seq);

                    var mode = String(op.mode || "smart_bake");
                    if (mode === "unbake" || mode === "native_bezier" || mode === "native_interp") {
                        var tStart = makeExactTime(startSec, op.startTicks, seq);
                        var tEnd = makeExactTime(endSec, op.endTicks, seq);
                        var refS = safeAddAndSetKey(prop, tStart, startSec, op.startValue, false);
                        var refE = safeAddAndSetKey(prop, tEnd, endSec, op.endValue, isLastOp);
                        writtenKeys += 2;

                        // Official Premiere Pro ExtendScript interpolation enums ONLY: 0=Linear, 4=Hold, 5=Bezier
                        var startInterp = 0;
                        var endInterp = 0;
                        if (mode === "unbake") {
                            startInterp = 0;
                            endInterp = 0;
                        } else if (mode === "native_bezier") {
                            startInterp = 5;
                            endInterp = 5;
                        } else {
                            var nv = String(op.nativeVariant || "bezier");
                            if (nv === "hold") { startInterp = 4; endInterp = 4; }
                            else if (nv === "ease_out") { startInterp = 5; endInterp = 0; }
                            else if (nv === "ease_in") { startInterp = 0; endInterp = 5; }
                            else if (nv === "linear") { startInterp = 0; endInterp = 0; }
                            else { startInterp = 5; endInterp = 5; }
                            if (typeof op.startInterp === "number" && (op.startInterp === 0 || op.startInterp === 4 || op.startInterp === 5)) {
                                startInterp = op.startInterp;
                            }
                            if (typeof op.endInterp === "number" && (op.endInterp === 0 || op.endInterp === 4 || op.endInterp === 5)) {
                                endInterp = op.endInterp;
                            }
                        }
                        safeSetInterp(prop, refS, startSec, startInterp, false);
                        safeSetInterp(prop, refE, endSec, endInterp, isLastOp);
                        opDone = true;
                    } else {
                        var keys = op.keys;
                        if (!keys || !isArrayLike(keys) || keys.length < 2) {
                            skipped++;
                            continue;
                        }
                        var canInterp = (typeof prop.setInterpolationTypeAtKey === "function");
                        for (var ki = 0; ki < keys.length; ki++) {
                            var kf = keys[ki];
                            var isLastWrite = isLastOp && (ki === keys.length - 1);
                            var tk = (kf.isAnchor || ki === 0 || ki === keys.length - 1)
                                ? makeExactTime(kf.timeSec, kf.ticks, seq)
                                : makeTime(kf.timeSec, seq);
                            var refK = safeAddAndSetKey(prop, tk, Number(kf.timeSec), kf.value, isLastWrite && !canInterp);
                            if (canInterp) {
                                safeSetInterp(prop, refK, Number(kf.timeSec), 0, isLastWrite);
                            }
                            writtenKeys++;
                        }
                        opDone = true;
                    }
                } catch (eOp) {
                    skipped++;
                    errors.push(String(eOp.message || eOp));
                }
                if (opDone) {
                    appliedSpans++;
                    appliedOps.push(oi);
                }
                // Falha no meio do caminho também precisa poder ser desfeita: os keyframes já mudaram
                if (undoSnap) undoItems.push(undoSnap);
            }
            undoEnd();

            var undoEntry = null;
            if (undoItems.length > 0) {
                undoEntry = {
                    seqId: getSequenceIdText(seq),
                    seqName: String(seq.name || ""),
                    label: String((payload && payload.undoLabel) || "Curva Aquinas"),
                    items: undoItems
                };
                markHistory(undoEntry, historyBefore);
                applyUndoStack.push(undoEntry);
                if (applyUndoStack.length > MAX_APPLY_UNDO) {
                    applyUndoStack.shift();
                }
            }

            return ok({
                appliedSpans: appliedSpans,
                appliedOps: appliedOps,
                writtenKeys: writtenKeys,
                removedKeys: removedKeys,
                skipped: skipped,
                errors: errors,
                undoCaptured: Boolean(undoEntry),
                undoEntry: undoEntry,
                undoStackCount: applyUndoStack.length
            });
        } catch (e) {
            undoEnd();
            return fail(e.message);
        }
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

    function markHistory(entry, before) {
        var now = safeParse(historyMark());
        if (!now || !now.ok) return;
        entry.histBefore = before;
        entry.histAfter = now.data.index;
        entry.histProject = now.data.project;
    }

    // A curva do motor é um passo do Premiere. Se nada veio depois dela, volta por ele e o histórico fica limpo.
    function undoMotorNatively(payloadJson) {
        try {
            var id = String(safeParse(payloadJson).motorUndoId || "");
            var top = applyUndoStack.length ? applyUndoStack[applyUndoStack.length - 1] : null;
            var now = safeParse(historyMark());
            if (!id || !top || String(top.motorUndoId || "") !== id || !now || !now.ok || typeof top.histBefore !== "number" ||
                now.data.index !== top.histAfter || now.data.project !== top.histProject || top.histAfter <= top.histBefore) return ok({ undone: false });
            qe.project.undo();
            return ok({ undone: true });
        } catch (e) {
            return fail(e.message);
        }
    }

    // ---- Curva nativa exata (Motor TTM) ----
    // Descreve cada propriedade de um jeito que o motor consegue achar e conferir, e guarda o estado para o desfazer.
    function prepareNativeExact(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa no Premiere Pro.");
            var ops = payload && payload.operations;
            if (!ops || !isArrayLike(ops) || ops.length === 0) return fail("Nenhuma operação de curva enviada.");
            var frameDur = getFrameDurationSec(seq);
            var out = [];
            for (var i = 0; i < ops.length; i++) {
                try { out.push(describeNativeTarget(seq, ops[i], frameDur)); }
                catch (eOp) { out.push({ error: String(eOp.message || eOp) }); }
            }
            var startMark = safeParse(historyMark());
            return ok({ sequenceId: getSequenceIdText(seq), sequenceName: String(seq.name || ""), items: out, historyBefore: startMark && startMark.ok ? startMark.data.index : null });
        } catch (e) {
            return fail(e.message);
        }
    }

    function describeNativeTarget(seq, op, frameDur) {
        var clip = op ? findClipByUid(seq, op.clipUid) : null;
        if (!clip) return { error: "Clipe não encontrado. Selecione de novo." };
        if (isAudioClip(clip)) return { error: "Áudio ainda não aceita a curva nativa. Use um modo Curva 1f, 2f ou Adaptativo." };
        var trackIndex = findClipTrackIndex(clip, seq);
        if (trackIndex < 0) return { error: "Trilha do clipe não encontrada." };
        var comps = clip.components;
        var nComps = getCollectionCount(comps);
        var match = String(op.compMatchName || "");
        var ci = -1;
        var c;
        if (typeof op.compIndex === "number" && op.compIndex >= 0 && op.compIndex < nComps && String(comps[op.compIndex].matchName || "") === match) ci = op.compIndex;
        for (c = 0; ci < 0 && c < nComps; c++) {
            if (comps[c] && String(comps[c].matchName || "") === match) ci = c;
        }
        if (ci < 0 || !match) return { error: "Efeito não encontrado. Selecione o clipe de novo." };
        var ordinal = 0;
        for (c = 0; c < ci; c++) {
            if (comps[c] && String(comps[c].matchName || "") === match) ordinal++;
        }
        var props = comps[ci].properties;
        var nProps = getCollectionCount(props);
        var name = String(op.propDisplayName || "");
        var pi = -1;
        if (typeof op.propIndex === "number" && op.propIndex >= 0 && op.propIndex < nProps && String(props[op.propIndex].displayName || "") === name) pi = op.propIndex;
        for (c = 0; pi < 0 && c < nProps; c++) {
            if (props[c] && String(props[c].displayName || "") === name) pi = c;
        }
        if (pi < 0) return { error: "Propriedade não encontrada. Selecione o clipe de novo." };
        var prop = props[pi];
        var raw = prop.getKeys();
        var ticks = [];
        for (c = 0; raw && c < raw.length; c++) ticks.push(timeObjToTicks(raw[c], seq));
        return {
            target: {
                sequenceId: getSequenceIdText(seq),
                trackIndex: trackIndex,
                clipStart: String(clip.start.ticks),
                clipEnd: String(clip.end.ticks),
                compMatch: match,
                compOrdinal: ordinal,
                paramIndex: pi,
                paramName: name,
                keyTicks: ticks
            },
            undoItem: captureSpanUndoSnapshot(prop, op, frameDur, seq, clip)
        };
    }

    function findSequenceByName(name) {
        var list = app.project.sequences;
        var n = (list && typeof list.numSequences === "number") ? list.numSequences : getCollectionCount(list);
        for (var i = 0; i < n; i++) {
            if (list[i] && String(list[i].name) === name) return list[i];
        }
        return null;
    }

    // Tira a importação temporária do projeto e do histórico. Só vale se o que saiu foi mesmo ela.
    function motorUndoImport(payloadJson) {
        try {
            var name = String(safeParse(payloadJson).name || "");
            if (!/^TTM Motor [a-z0-9-]{6,60}$/.test(name)) return fail("Pedido inválido.");
            if (!findSequenceByName(name)) return fail("Importação temporária não encontrada.");
            var before = getSequenceIdText(getActiveSequence());
            app.enableQE();
            qe.project.undo();
            if (findSequenceByName(name)) {
                // Outra ação entrou no meio: devolve o que foi desfeito e desiste
                try { qe.project.redo(); } catch (eRedo) {}
                return fail("Outra ação aconteceu no Premiere ao mesmo tempo. Tente de novo.");
            }
            return ok({ sameSequence: getSequenceIdText(getActiveSequence()) === before });
        } catch (e) {
            return fail(e.message);
        }
    }

    // Desfaz a gravação que o Premiere aceitou sem guardar os keyframes (o motor confere o estado em seguida)
    function motorUndoStep() {
        try {
            app.enableQE();
            qe.project.undo();
            return ok({});
        } catch (e) {
            return fail(e.message);
        }
    }

    function pushUndoEntry(payloadJson) {
        try {
            var entry = safeParse(payloadJson).entry;
            if (!entry || !isArrayLike(entry.items) || entry.items.length === 0) return fail("Entrada de undo inválida.");
            markHistory(entry, typeof entry.histBefore === "number" ? entry.histBefore : null);
            applyUndoStack.push(entry);
            if (applyUndoStack.length > MAX_APPLY_UNDO) applyUndoStack.shift();
            return ok({ undoStackCount: applyUndoStack.length, history: { before: entry.histBefore, after: entry.histAfter, project: entry.histProject } });
        } catch (e) {
            return fail(e.message);
        }
    }

    // Remove a entrada que o motor já desfez, sem mexer em keyframes
    function dropUndoEntry(payloadJson) {
        try {
            var payload = safeParse(payloadJson) || {};
            var id = String(payload.motorUndoId || "");
            var top = applyUndoStack.length ? applyUndoStack[applyUndoStack.length - 1] : null;
            var dropped = Boolean(top && (payload.any === true || (id && String(top.motorUndoId || "") === id)));
            if (dropped) applyUndoStack.pop();
            return ok({ dropped: dropped, remainingUndoCount: applyUndoStack.length });
        } catch (e) {
            return fail(e.message);
        }
    }

    function getSequenceIdText(seq) {
        try { return seq.sequenceID ? String(seq.sequenceID) : ""; } catch (eSid) { return ""; }
    }

    function undoLastApply(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var entry = null;
            var fromStack = applyUndoStack.length > 0;
            if (fromStack) {
                entry = applyUndoStack[applyUndoStack.length - 1];
            } else if (payload && payload.fallbackEntry && isArrayLike(payload.fallbackEntry.items) && payload.fallbackEntry.items.length > 0) {
                entry = payload.fallbackEntry;
            }
            if (!entry) {
                return fail("Nenhuma curva recente do Aquinas para desfazer.");
            }
            var activeSeqId = getSequenceIdText(seq);
            if (entry.seqId && activeSeqId && entry.seqId !== activeSeqId) {
                // A ação continua guardada para quando o usuário voltar à sequência certa
                return JSON.stringify({
                    ok: false,
                    retryable: true,
                    error: "A última curva foi aplicada na sequência \"" + String(entry.seqName || "original") + "\". Volte para ela para desfazer."
                });
            }
            if (fromStack) applyUndoStack.pop();
            var items = entry.items || [];
            var frameDur = getFrameDurationSec(seq);
            var restoredSpans = 0;
            var removedKeys = 0;
            var itemsMeta = [];

            undoStart();
            try {
                for (var i = 0; i < items.length; i++) {
                    var item = items[i];
                    var isLastItem = (i === items.length - 1);
                    if (!item || !item.keys || !isArrayLike(item.keys) || item.keys.length === 0) continue;
                    var clip = findClipForUndo(seq, item);
                    if (!clip) continue;
                    var comp = findComponentForOp(clip, item.compIndex, item.compMatchName, item.compDisplayName);
                    if (!comp) continue;
                    var prop = findPropertyForOp(comp, item.propIndex, item.propDisplayName);
                    if (!prop) continue;

                    prop.setTimeVarying(true);
                    removedKeys += removeInteriorKeys(prop, item.startSec, item.endSec, frameDur, seq);

                    var canInterp = (typeof prop.setInterpolationTypeAtKey === "function");
                    for (var k = 0; k < item.keys.length; k++) {
                        var kf = item.keys[k];
                        var isLastWrite = isLastItem && (k === item.keys.length - 1);
                        var tk = makeExactTime(kf.timeSec, kf.ticks, seq);
                        var refK = safeAddAndSetKey(prop, tk, Number(kf.timeSec), kf.value, isLastWrite);
                        if (canInterp) {
                            safeSetInterp(prop, refK, Number(kf.timeSec), kf.interp, isLastWrite);
                        }
                    }
                    restoredSpans++;
                    itemsMeta.push({
                        clipUid: item.clipUid,
                        compMatchName: item.compMatchName,
                        propDisplayName: item.propDisplayName,
                        startSec: item.startSec,
                        endSec: item.endSec,
                        prevBakedRecord: item.prevBakedRecord || null
                    });
                }
            } finally {
                undoEnd();
            }

            if (restoredSpans === 0) {
                return JSON.stringify({
                    ok: false,
                    discarded: true,
                    error: "Nenhum trecho correspondente encontrado na sequência ativa para desfazer."
                });
            }

            return ok({
                undoneLabel: entry.label || "Curva Aquinas",
                restoredSpans: restoredSpans,
                removedKeys: removedKeys,
                remainingUndoCount: applyUndoStack.length,
                itemsMeta: itemsMeta
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function jumpPlayhead(payloadJson) {
        try {
            var payload = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var sec = Number(payload.timeSec);
            if (!isFinite(sec) || sec < 0) return fail("Tempo inválido.");
            var t = makeTime(sec, seq);
            var ticksStr = String(t.ticks);
            seq.setPlayerPosition(ticksStr);
            return ok({ timeSec: t.seconds, ticks: ticksStr });
        } catch (e) {
            return fail(e.message);
        }
    }

    return {
        ping: ping,
        getSelectionDigest: getSelectionDigest,
        inspectSelectedClips: inspectSelectedClips,
        readLiveAnchorValues: readLiveAnchorValues,
        applyBakedSpans: applyBakedSpans,
        undoLastApply: undoLastApply,
        prepareNativeExact: prepareNativeExact,
        motorUndoImport: motorUndoImport,
        motorUndoStep: motorUndoStep,
        historyMark: historyMark,
        undoMotorNatively: undoMotorNatively,
        pushUndoEntry: pushUndoEntry,
        dropUndoEntry: dropUndoEntry,
        jumpPlayhead: jumpPlayhead
    };
})();
