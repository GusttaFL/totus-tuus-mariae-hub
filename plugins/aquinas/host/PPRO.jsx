// Aquinas (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (no let, const, arrow functions, template literals)

#include "json2.jsx"

$._TTM_AQUINAS = (function () {
    var UNDEAD_KEY = "knights_of_the_editing_table.undead";
    var TICKS_PER_SEC = 254016000000;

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
        "Scale Height": "Altura da Escala",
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
        "Skew": "Inclinação",
        "Skew Axis": "Eixo de Inclinação"
    };

    var PROP_LOCALE_ALIASES = {
        "Scale": ["Escala"],
        "Escala": ["Scale"],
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
                try {
                    if (targetNodeId && String(item.nodeId || "") === targetNodeId) return t;
                } catch (e2) {}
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
                        parts.push("P:" + c + ":" + p + ":" + kLen + ":" + firstTk + ":" + lastTk);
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
            prop.setInterpolationTypeAtKey(keyRef, interpType, updateUI);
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

            undoStart();
            for (var oi = 0; oi < ops.length; oi++) {
                var op = ops[oi];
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
                    prop.setTimeVarying(true);
                    removedKeys += removeInteriorKeys(prop, startSec, endSec, frameDur, seq);

                    var mode = String(op.mode || "smart_bake");
                    if (mode === "unbake" || mode === "native_bezier") {
                        var tStart = makeExactTime(startSec, op.startTicks, seq);
                        var tEnd = makeExactTime(endSec, op.endTicks, seq);
                        var refS = safeAddAndSetKey(prop, tStart, startSec, op.startValue, false);
                        var refE = safeAddAndSetKey(prop, tEnd, endSec, op.endValue, isLastOp);
                        writtenKeys += 2;
                        var interpType = (mode === "native_bezier") ? 5 : 0;
                        safeSetInterp(prop, refS, startSec, interpType, false);
                        safeSetInterp(prop, refE, endSec, interpType, isLastOp);
                        appliedSpans++;
                    } else {
                        var keys = op.keys;
                        if (!keys || !isArrayLike(keys) || keys.length < 2) {
                            skipped++;
                            continue;
                        }
                        for (var ki = 0; ki < keys.length; ki++) {
                            var kf = keys[ki];
                            var isLastWrite = isLastOp && (ki === keys.length - 1);
                            var tk = (kf.isAnchor || ki === 0 || ki === keys.length - 1)
                                ? makeExactTime(kf.timeSec, kf.ticks, seq)
                                : makeTime(kf.timeSec, seq);
                            var refK = safeAddAndSetKey(prop, tk, Number(kf.timeSec), kf.value, isLastWrite);
                            safeSetInterp(prop, refK, Number(kf.timeSec), 0, false);
                            writtenKeys++;
                        }
                        appliedSpans++;
                    }
                } catch (eOp) {
                    skipped++;
                    errors.push(String(eOp.message || eOp));
                }
            }
            undoEnd();

            return ok({
                appliedSpans: appliedSpans,
                writtenKeys: writtenKeys,
                removedKeys: removedKeys,
                skipped: skipped,
                errors: errors
            });
        } catch (e) {
            undoEnd();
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
        applyBakedSpans: applyBakedSpans,
        jumpPlayhead: jumpPlayhead
    };
})();
