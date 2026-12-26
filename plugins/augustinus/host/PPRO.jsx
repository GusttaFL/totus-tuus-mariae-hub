// Augustinus (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (compatible with ExtendScript engine inside Premiere Pro)

#include "json2.jsx"

$._TTM_AUGUSTINUS = (function () {
    var UNDEAD_KEY = "knights_of_the_editing_table.undead";
    var TICKS_PER_SEC = 254016000000;
    var applyUndoStack = [];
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

    function findDomClipTrackIndex(domClip, seq, isAudio) {
        if (!domClip || !seq) return -1;
        var tracks = isAudio ? seq.audioTracks : seq.videoTracks;
        if (!tracks) return -1;
        var targetStart = String(domClip.start.ticks);
        var targetEnd = String(domClip.end.ticks);
        var targetNodeId = "";
        try { targetNodeId = String(domClip.nodeId || ""); } catch (e0) {}
        var targetName = "";
        try { targetName = String(domClip.name || ""); } catch (e1) {}

        var numTracks = typeof tracks.numTracks === "number" ? tracks.numTracks : (typeof tracks.length === "number" ? tracks.length : 0);
        var fallbackIdx = -1;
        for (var t = 0; t < numTracks; t++) {
            var tr = tracks[t];
            if (!tr || !tr.clips) continue;
            var numClips = typeof tr.clips.numItems === "number" ? tr.clips.numItems : (typeof tr.clips.length === "number" ? tr.clips.length : 0);
            for (var c = 0; c < numClips; c++) {
                var item = tr.clips[c];
                if (!item) continue;
                if (item === domClip) return t;
                try {
                    if (targetNodeId && String(item.nodeId || "") === targetNodeId) return t;
                } catch (e2) {}
                try {
                    if (String(item.start.ticks) === targetStart && String(item.end.ticks) === targetEnd) {
                        var itemName = "";
                        try { itemName = String(item.name || ""); } catch (e3) {}
                        if (targetName && itemName === targetName) return t;
                        if (fallbackIdx < 0) fallbackIdx = t;
                    }
                } catch (e4) {}
            }
        }
        return fallbackIdx;
    }

    function findQeClipOnTrack(tr, targetStart, targetEnd) {
        if (!tr) return null;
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
            if (fuzzyMatch) return fuzzyMatch;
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
        return d === "Motion" || d === "Opacity" || d === "Time Remapping";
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
                            kfArr.push({ timeSec: kt, value: kv });
                        }
                    }
                    params.push({
                        name: pName,
                        propIndex: p,
                        isTimeVarying: true,
                        value: null,
                        keys: kfArr
                    });
                } else {
                    var val = (typeof prop.getValue === "function") ? prop.getValue() : null;
                    params.push({
                        name: pName,
                        propIndex: p,
                        isTimeVarying: false,
                        value: val,
                        keys: []
                    });
                }
            } catch (eSnap) {}
        }
        return params;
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

    function findClipOnDomTrack(tr, nodeId, startTicks, endTicks) {
        if (!tr || !tr.clips) return null;
        var numClips = getCollectionCount(tr.clips);
        for (var c = 0; c < numClips; c++) {
            var item = tr.clips[c];
            if (!item) continue;
            if (nodeId) {
                try {
                    if (String(item.nodeId || "") === nodeId) return item;
                } catch (eN) {}
            }
            if (startTicks && endTicks) {
                try {
                    if (String(item.start.ticks) === startTicks && String(item.end.ticks) === endTicks) {
                        return item;
                    }
                } catch (eT) {}
            }
        }
        return null;
    }

    function findClipFromUndoRecord(seq, rec) {
        if (!seq || !rec) return null;
        var tracks = rec.isAudio ? seq.audioTracks : seq.videoTracks;
        if (!tracks) return null;
        var numTracks = getTrackCount(tracks);
        if (typeof rec.trackIndex === "number" && rec.trackIndex >= 0 && rec.trackIndex < numTracks) {
            var hit = findClipOnDomTrack(tracks[rec.trackIndex], rec.nodeId, rec.startTicks, rec.endTicks);
            if (hit) return hit;
        }
        for (var t = 0; t < numTracks; t++) {
            if (t === rec.trackIndex) continue;
            var hit2 = findClipOnDomTrack(tracks[t], rec.nodeId, rec.startTicks, rec.endTicks);
            if (hit2) return hit2;
        }
        return null;
    }

    function pushApplyUndoEntry(entry) {
        if (!entry) return;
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

    function findAdjustmentLayerInBin(bin, depth) {
        if (!bin || !bin.children || depth > 25) return null;
        var count = getCollectionCount(bin.children);
        for (var i = 0; i < count; i++) {
            var ch = bin.children[i];
            if (!ch) continue;
            var isBin = false;
            try {
                isBin = (typeof ProjectItemType !== "undefined" && ch.type === ProjectItemType.BIN);
            } catch (eBin) {}
            if (isBin) {
                var nested = findAdjustmentLayerInBin(ch, depth + 1);
                if (nested) return nested;
            } else if (isAdjustmentLayerProjectItem(ch)) {
                return ch;
            }
        }
        return null;
    }

    function findOrImportAdjustmentLayer(templatesPrproj, warnings) {
        if (!app || !app.project || !app.project.rootItem) return null;
        var existing = findAdjustmentLayerInBin(app.project.rootItem, 0);
        if (existing) return existing;

        var tplPath = String(templatesPrproj || "").replace(/^\s+|\s+$/g, "");
        if (!tplPath) return null;

        var tplFile = new File(tplPath);
        if (!tplFile.exists) {
            if (warnings) warnings.push("Arquivo .prproj modelo não encontrado: " + tplPath);
            return null;
        }
        try {
            var augBin = findOrCreateBin("_Augustinus", true);
            app.project.importFiles([tplFile.fsName || tplPath], true, augBin, false);
            var imported = findAdjustmentLayerInBin(augBin, 0) || findAdjustmentLayerInBin(app.project.rootItem, 0);
            if (!imported && warnings) {
                warnings.push("Arquivo .prproj importado, mas nenhuma Camada de Ajuste foi encontrada nele.");
            }
            return imported;
        } catch (eImp) {
            if (warnings) warnings.push("Falha ao importar .prproj modelo: " + eImp.message);
            return null;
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

    function placeAdjustmentLayer(seq, adjItem, minTrackIdx, startSec, endSec, frameDur, warnings) {
        var s = Number(startSec);
        var e = Number(endSec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        if (isNaN(e) || !isFinite(e) || e < s + frameDur) e = s + frameDur;
        var desiredDur = Math.max(frameDur, e - s);

        var freeIdx = findOrCreateFreeVideoTrack(seq, minTrackIdx, s, e);
        if (freeIdx < 0) {
            return {
                ok: false,
                error: "Todas as trilhas de vídeo acima estão ocupadas ou travadas. Crie uma trilha vazia e tente novamente."
            };
        }
        var tr = seq.videoTracks[freeIdx];
        if (!tr || typeof tr.overwriteClip !== "function") {
            return { ok: false, error: "Trilha de vídeo não suporta inserção automática de Camada de Ajuste." };
        }
        tr.overwriteClip(adjItem, makeTime(s, seq));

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

    function applyPresetToClips(seq, targetClips, preset, knownTracks) {
        var components = (preset && preset.components) ? preset.components : [];
        var anchorMode = (preset && preset.anchorMode) ? preset.anchorMode : "anchor_in";
        var appliedEffects = 0;
        var totalParams = 0;
        var errors = [];
        for (var c = 0; c < targetClips.length; c++) {
            var clip = targetClips[c];
            var trackHint = (knownTracks && typeof knownTracks[c] === "number") ? knownTracks[c] : -1;
            var clipIsAudio = isAudioTrackItem(clip);
            for (var i = 0; i < components.length; i++) {
                var compSpec = components[i];
                var specIsAudio = compSpec.mediaType === "audio";
                if (specIsAudio !== clipIsAudio) continue;
                var isBuiltin = isIntrinsicComponent(compSpec.matchName, compSpec.displayName);
                if (!isBuiltin) {
                    var addRes = applyEffectInternal(seq, clip, compSpec.matchName, compSpec.displayName, specIsAudio, trackHint);
                    if (addRes.ok) appliedEffects++;
                    else errors.push(addRes.error);
                }
                var targetComp = findComponentByNameOrMatch(clip, compSpec.matchName, compSpec.displayName);
                if (targetComp && compSpec.params && compSpec.params.length) {
                    var pRes = applyComponentParams(targetComp, compSpec.params, clip, anchorMode, seq);
                    totalParams += pRes.applied;
                }
            }
        }
        return {
            appliedEffects: appliedEffects,
            appliedParams: totalParams,
            errors: errors
        };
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

    function getQeEffect(nameOrMatch, isAudio) {
        if (!ensureQE()) return null;
        var eff = null;
        try {
            eff = isAudio ? qe.project.getAudioEffectByName(nameOrMatch, true) : qe.project.getVideoEffectByName(nameOrMatch, true);
            if (eff && eff.name) return eff;
        } catch (e1) {}
        try {
            eff = isAudio ? qe.project.getAudioEffectByName(nameOrMatch, false) : qe.project.getVideoEffectByName(nameOrMatch, false);
            if (eff && eff.name) return eff;
        } catch (e2) {}
        return null;
    }

    function getQeTransition(name, isAudio) {
        if (!ensureQE()) return null;
        try {
            return isAudio ? qe.project.getAudioTransitionByName(name) : qe.project.getVideoTransitionByName(name);
        } catch (e) {}
        return null;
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
        if (!clip || !clip.components) return null;
        // Prefer exact matchName first to avoid substring collisions across languages
        for (var i = clip.components.numItems - 1; i >= 0; i--) {
            var comp = clip.components[i];
            if (matchName && comp.matchName === matchName) return comp;
        }
        for (var j = clip.components.numItems - 1; j >= 0; j--) {
            var comp2 = clip.components[j];
            if (displayName && comp2.displayName === displayName) return comp2;
        }
        return null;
    }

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
        if (!comp || !comp.properties || !spec || !spec.name) return null;
        var pCount = getCollectionCount(comp.properties);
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
                    return pAt;
                }
            }
        }

        for (var i = 0; i < pCount; i++) {
            var ki = String(i);
            if (usedPropIndices[ki]) continue;
            var prop = comp.properties[i];
            if (prop && nameMatches(String(prop.displayName || ""))) {
                usedPropIndices[ki] = true;
                return prop;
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

    function applyComponentParams(comp, params, clip, anchorMode, seq) {
        var applied = 0;
        var skipped = 0;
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
            if (!spec || !spec.name) continue;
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
                    if (dedupIndexByFrame[bKey] !== undefined) {
                        dedupList[dedupIndexByFrame[bKey]] = { time: absTime, value: kf.value };
                    } else {
                        dedupIndexByFrame[bKey] = dedupList.length;
                        dedupList.push({ time: absTime, value: kf.value });
                    }
                }
                pendingWrites.push({ isKf: true, prop: targetProp, keys: dedupList });
            } else if (spec.value !== null && spec.value !== undefined) {
                pendingWrites.push({ isKf: false, prop: targetProp, value: spec.value });
            }
        }

        for (var wi = 0; wi < pendingWrites.length; wi++) {
            var item = pendingWrites[wi];
            var isLastProp = (wi === pendingWrites.length - 1);
            try {
                if (item.isKf) {
                    item.prop.setTimeVarying(true);
                    var kLen = item.keys.length;
                    for (var ki = 0; ki < kLen; ki++) {
                        var isLastWrite = isLastProp && (ki === kLen - 1);
                        item.prop.addKey(item.keys[ki].time);
                        item.prop.setValueAtKey(item.keys[ki].time, item.keys[ki].value, isLastWrite);
                    }
                    applied++;
                } else {
                    item.prop.setValue(item.value, isLastProp);
                    applied++;
                }
            } catch (e) {
                skipped++;
            }
        }
        return { applied: applied, skipped: skipped };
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
            for (var i = 0; i < clips.length; i++) {
                var clip = clips[i];
                if (isAudio !== isAudioTrackItem(clip)) continue;
                var uRec = captureClipUndoRecord(clip, seq, -1);
                var r = applyEffectInternal(seq, clip, payload.matchName, payload.displayName || payload.name, isAudio);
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
                                        value: prop.getValueAtKey(keys[k])
                                    });
                                }
                            }
                            params.push({ name: pName, propIndex: p, value: null, keyframes: kfArr, isDefault: false });
                        } else {
                            var v = prop.getValue();
                            params.push({ name: pName, propIndex: p, value: v, keyframes: [], isDefault: isDefaultParamValue(pName, v) });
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
            if (res.appliedEffects === 0 && res.appliedParams === 0) {
                return fail(res.errors.length ? res.errors[0] : "Nenhum efeito ou parâmetro compatível pôde ser aplicado nos clipes selecionados.");
            }
            if (undoRecords.length > 0) {
                pushApplyUndoEntry({
                    kind: "preset",
                    name: preset.name || "Preset",
                    clipRecords: undoRecords,
                    placedAdjRecords: []
                });
            }
            return ok({ appliedEffects: res.appliedEffects, appliedParams: res.appliedParams, name: preset.name || "Preset" });
        } catch (e) {
            return fail(e.message);
        }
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
            var useAdjustment = (macro.targetMode === "adjustment") || hasLegacyAdj;
            var adjCfg = (macro.adjustment && typeof macro.adjustment === "object") ? macro.adjustment : {};
            var durationMode = adjCfg.durationMode === "fixed" ? "fixed" : "clip";
            var durationValue = Number(adjCfg.durationValue);
            if (isNaN(durationValue) || !isFinite(durationValue) || durationValue <= 0) durationValue = 15;
            var durationUnit = (adjCfg.durationUnit === "seconds" || adjCfg.durationUnit === "timecode") ? adjCfg.durationUnit : "frames";
            var align = adjCfg.align || "clip_start";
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

            if (useAdjustment) {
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
                adjItem = findOrImportAdjustmentLayer(macro.templatesPrproj, warnings);
                if (!adjItem) {
                    if (fallbackToClip && selectedVideoClips.length > 0) {
                        warnings.push("Nenhuma Camada de Ajuste encontrada no projeto — aplicando direto nos clipes de vídeo selecionados.");
                        useAdjustment = false;
                    } else {
                        return fail("Nenhuma Camada de Ajuste (Adjustment Layer) encontrada no projeto. Crie 1 vez em File > New > Adjustment Layer ou configure um arquivo .prproj modelo em Config & Temas.");
                    }
                }
            }

            var placedAdjClips = [];
            var placedAdjRecords = [];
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
                        var pRes = placeAdjustmentLayer(seq, adjItem, rg.minTrackIdx, rg.startSec, rg.endSec, frameDur, warnings);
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
                                trackIndex: pRes.trackIndex,
                                isAudio: false,
                                nodeId: adjNodeId,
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
                                if (prRes.appliedEffects > 0 || prRes.appliedParams > 0) {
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
                            var labelIdx = Number(st.colorIndex);
                            if (!isNaN(labelIdx) && Math.floor(labelIdx) === labelIdx && labelIdx >= 0 && labelIdx <= 15) {
                                var labelTargets = videoTargets.length > 0 ? videoTargets : clips;
                                var labeled = 0;
                                for (var k = 0; k < labelTargets.length; k++) {
                                    if (labelTargets[k].projectItem && typeof labelTargets[k].projectItem.setColorLabel === "function") {
                                        labelTargets[k].projectItem.setColorLabel(labelIdx);
                                        labeled++;
                                    }
                                }
                                if (labeled > 0) executed++;
                            } else {
                                warnings.push("Índice de cor inválido (esperado inteiro 0..15).");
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

            if (executed === 0 && placedAdjClips.length === 0) {
                return fail(warnings.length ? warnings[0] : "Nenhuma etapa compatível foi executada na macro.");
            }
            if (macroUndoRecords.length > 0 || placedAdjRecords.length > 0) {
                pushApplyUndoEntry({
                    kind: "macro",
                    name: macro.name || "Macro",
                    clipRecords: macroUndoRecords,
                    placedAdjRecords: placedAdjRecords
                });
            }
            return ok({
                executedSteps: executed,
                placedAdjustmentLayers: placedAdjClips.length,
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

    function undoLastApply() {
        try {
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            if (applyUndoStack.length === 0) {
                return fail("Nenhuma ação recente do Augustinus para desfazer.");
            }
            var entry = applyUndoStack.pop();
            var restoredClips = 0;
            var removedEffects = 0;
            var removedLayers = 0;

            undoStart();
            try {
                // Step A: Remove Adjustment Layers placed by macro
                var adjRecs = entry.placedAdjRecords || [];
                for (var ai = 0; ai < adjRecs.length; ai++) {
                    var aRec = adjRecs[ai];
                    var adjClip = findClipFromUndoRecord(seq, aRec);
                    if (adjClip && typeof adjClip.remove === "function") {
                        try {
                            adjClip.remove(false, false);
                            removedLayers++;
                        } catch (eRemAdj) {}
                    }
                }

                // Step B: Restore modified clips (remove newly added effects + restore intrinsic params/keyframes)
                var cRecs = entry.clipRecords || [];
                for (var ci = 0; ci < cRecs.length; ci++) {
                    var rec = cRecs[ci];
                    var domClip = findClipFromUndoRecord(seq, rec);
                    if (!domClip) continue;

                    // Remove newly added components beyond prevComponentCount via QE DOM
                    var curCompCount = domClip.components ? getCollectionCount(domClip.components) : 0;
                    if (curCompCount > rec.prevComponentCount) {
                        var qeClip = findMatchingQeClip(domClip, seq, rec.trackIndex);
                        if (qeClip && typeof qeClip.getComponentAt === "function") {
                            var qeCount = (typeof qeClip.numComponents === "number") ? qeClip.numComponents : curCompCount;
                            for (var qci = qeCount - 1; qci >= rec.prevComponentCount; qci--) {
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
                            var isLastProp = (wi === pendingWrites.length - 1);
                            var tProp = item.prop;
                            var ps = item.snap;
                            try {
                                if (!ps.isTimeVarying) {
                                    if (typeof tProp.isTimeVarying === "function" && tProp.isTimeVarying() && typeof tProp.setTimeVarying === "function") {
                                        tProp.setTimeVarying(false);
                                    }
                                    if (typeof tProp.setValue === "function") {
                                        tProp.setValue(ps.value, isLastProp);
                                    }
                                } else {
                                    if (typeof tProp.setTimeVarying === "function") {
                                        tProp.setTimeVarying(false);
                                        tProp.setTimeVarying(true);
                                    }
                                    var keys = ps.keys || [];
                                    for (var ki = 0; ki < keys.length; ki++) {
                                        var isLastWrite = isLastProp && (ki === keys.length - 1);
                                        tProp.addKey(keys[ki].timeSec);
                                        tProp.setValueAtKey(keys[ki].timeSec, keys[ki].value, isLastWrite);
                                    }
                                }
                            } catch (eRest) {}
                        }
                    }
                    restoredClips++;
                }
            } finally {
                undoEnd();
            }

            return ok({
                undoneName: entry.name || "Ação",
                restoredClips: restoredClips,
                removedEffects: removedEffects,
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
        applyPreset: applyPreset,
        runMacro: runMacro,
        undoLastApply: undoLastApply,
        exportSnapshot: exportSnapshot
    };
})();
