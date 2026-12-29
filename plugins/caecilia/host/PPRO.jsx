// Caecilia (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (no let, const, arrow functions, template literals)

#include "json2.jsx"

$._TTM_CAECILIA = (function () {
    var UNDEAD_KEY = "knights_of_the_editing_table.undead";
    var TICKS_PER_SEC = 254016000000;

    var ADJ_LAYER_NAMES = {
        "adjustment layer": true,
        "camada de ajuste": true,
        "capa de ajuste": true,
        "calque d'effets": true,
        "einstellungsebene": true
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
        if (typeof col.length === "number") return col.length;
        if (typeof col.numItems === "number") return col.numItems;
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

    function pad2(n) {
        var v = Math.floor(Math.max(0, n));
        return v < 10 ? ("0" + String(v)) : String(v);
    }

    function formatTimecode(sec, fps) {
        var safeFps = (fps && fps > 0 && isFinite(fps)) ? Math.round(fps) : 30;
        var s = Number(sec);
        if (isNaN(s) || !isFinite(s) || s < 0) s = 0;
        var totalFrames = Math.round(s * safeFps);
        var ff = totalFrames % safeFps;
        var totalSec = Math.floor(totalFrames / safeFps);
        var ss = totalSec % 60;
        var totalMin = Math.floor(totalSec / 60);
        var mm = totalMin % 60;
        var hh = Math.floor(totalMin / 60);
        return pad2(hh) + ":" + pad2(mm) + ":" + pad2(ss) + ":" + pad2(ff);
    }

    function normalizePathForCompare(p) {
        return String(p || "").replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
    }

    function isTrackLocked(track) {
        if (!track) return true;
        try {
            if (typeof track.isLocked === "function") return Boolean(track.isLocked());
        } catch (e) {}
        return false;
    }

    function getPlayheadSec(seq) {
        try {
            if (seq && typeof seq.getPlayerPosition === "function") {
                return timeObjToSec(seq.getPlayerPosition());
            }
        } catch (e) {}
        return 0;
    }

    function getInOutRange(seq) {
        var inSec = -1;
        var outSec = -1;
        try {
            if (seq && typeof seq.getInPointAsTime === "function") {
                var tin = seq.getInPointAsTime();
                var sin = timeObjToSec(tin);
                if (sin >= 0 && sin < 86400) inSec = sin;
            }
        } catch (e1) {}
        try {
            if (seq && typeof seq.getOutPointAsTime === "function") {
                var tout = seq.getOutPointAsTime();
                var sout = timeObjToSec(tout);
                if (sout > 0 && sout < 86400) outSec = sout;
            }
        } catch (e2) {}
        if (inSec >= 0 && outSec > inSec) {
            return { hasRange: true, inSec: inSec, outSec: outSec };
        }
        return { hasRange: false, inSec: -1, outSec: -1 };
    }

    function isAdjustmentClip(clip) {
        try {
            if (typeof clip.isAdjustmentLayer === "function" && clip.isAdjustmentLayer()) return true;
        } catch (e) {}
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
        var out = [];
        if (!seq) return out;
        try {
            var sel = seq.getSelection();
            if (sel && sel.length) {
                for (var i = 0; i < sel.length; i++) {
                    if (sel[i]) out.push(sel[i]);
                }
            }
        } catch (e) {}
        return out;
    }

    function getClipVisibleDurationSec(clip) {
        if (!clip) return 0;
        var st = timeObjToSec(clip.start);
        var en = timeObjToSec(clip.end);
        if (en > st) return en - st;
        // Fallback never relies on inPoint for adjustment layers/stills starting at 3600s
        if (!isAdjustmentClip(clip)) {
            var oi = timeObjToSec(clip.outPoint) - timeObjToSec(clip.inPoint);
            if (oi > 0) return oi;
        }
        return 0;
    }

    function ping() {
        try {
            var hasProj = Boolean(app && app.project && app.project.name);
            var seq = getActiveSequence();
            var sel = getSelectedClips(seq);
            var io = getInOutRange(seq);
            return ok({
                hasProject: hasProj,
                projectName: hasProj ? String(app.project.name) : "",
                hasSequence: Boolean(seq),
                sequenceName: seq ? String(seq.name) : "",
                fps: seq ? getSequenceFps(seq) : 30,
                timebase: seq ? String(getTimebaseTicks(seq)) : String(Math.round(TICKS_PER_SEC / 30)),
                playheadSec: seq ? getPlayheadSec(seq) : 0,
                selectedCount: sel.length,
                inOut: io
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function findChildBin(parentBin, binName) {
        if (!parentBin || !parentBin.children) return null;
        var target = String(binName || "").toLowerCase();
        var n = getCollectionCount(parentBin.children);
        for (var i = 0; i < n; i++) {
            var ch = parentBin.children[i];
            if (!ch) continue;
            var isBin = false;
            try {
                if (typeof ProjectItemType !== "undefined" && ch.type === ProjectItemType.BIN) {
                    isBin = true;
                } else if (Number(ch.type) === 2) {
                    isBin = true;
                }
            } catch (e) {}
            if (isBin && String(ch.name || "").toLowerCase() === target) {
                return ch;
            }
        }
        return null;
    }

    function sanitizeBinPart(part) {
        var s = String(part || "").replace(/[\\\/:*?"<>|\r\n]/g, "_").replace(/^\s+|\s+$/g, "");
        if (!s || s === "." || s === "..") return "";
        return s.slice(0, 48);
    }

    function findOrCreateBin(binPathParts) {
        if (!app || !app.project || !app.project.rootItem) return null;
        var cur = app.project.rootItem;
        if (!binPathParts || !binPathParts.length) return cur;
        for (var i = 0; i < binPathParts.length; i++) {
            var clean = sanitizeBinPart(binPathParts[i]);
            if (!clean) continue;
            var existing = findChildBin(cur, clean);
            if (existing) {
                cur = existing;
            } else if (typeof cur.createBin === "function") {
                cur = cur.createBin(clean);
            }
        }
        return cur;
    }

    function findImportedItemInBin(bin, targetPath) {
        if (!bin || !bin.children) return null;
        var normTarget = normalizePathForCompare(targetPath);
        var n = getCollectionCount(bin.children);
        for (var i = n - 1; i >= 0; i--) {
            var item = bin.children[i];
            if (!item) continue;
            try {
                if (typeof item.getMediaPath === "function") {
                    var mp = normalizePathForCompare(item.getMediaPath());
                    if (mp && mp === normTarget) return item;
                }
            } catch (e) {}
        }
        return null;
    }

    function listBinMedia(bin) {
        var out = [];
        var n = (bin && bin.children) ? getCollectionCount(bin.children) : 0;
        for (var i = 0; i < n; i++) {
            var item = bin.children[i];
            if (!item) continue;
            var isBin = false;
            try { isBin = (Number(item.type) === 2); } catch (e) {}
            if (!isBin) out.push(item);
        }
        return out;
    }

    // Quando o Premiere não informa o caminho da mídia, só aceita o item se ele for o único novo na Bin
    function findSingleNewItem(bin, before) {
        var now = listBinMedia(bin);
        var fresh = [];
        for (var i = 0; i < now.length; i++) {
            var known = false;
            for (var j = 0; j < before.length; j++) {
                if (before[j].item === now[i] || (before[j].nodeId && before[j].nodeId === String(now[i].nodeId || ""))) { known = true; break; }
            }
            if (!known) fresh.push(now[i]);
        }
        return fresh.length === 1 ? fresh[0] : null;
    }

    function trackRangeIsFree(track, startSec, endSec) {
        if (!track || isTrackLocked(track)) return false;
        var clips = track.clips;
        var n = getCollectionCount(clips);
        for (var i = 0; i < n; i++) {
            var c = clips[i];
            if (!c) continue;
            var cs = timeObjToSec(c.start);
            // Early-break chronological collision check for 600+ clips performance
            if (cs >= endSec - 0.001) break;
            var ce = timeObjToSec(c.end);
            if (ce > startSec + 0.001 && cs < endSec - 0.001) {
                return false;
            }
        }
        return true;
    }

    // overwriteClip coloca a mídia com a duração REAL dela. Reservar só a duração estimada apagava o que vinha depois.
    function getItemDurationSec(item) {
        try {
            var d = timeObjToSec(item.getOutPoint()) - timeObjToSec(item.getInPoint());
            return isFinite(d) && d > 0 ? d : 0;
        } catch (e) { return 0; }
    }

    function findOrCreateFreeTrack(seq, isAudio, startSec, endSec, hasLinkedAudio) {
        var tracks = isAudio ? seq.audioTracks : seq.videoTracks;
        var nTracks = getTracksCount(tracks);
        // O som de um vídeo entra na trilha de áudio de mesmo número: ela também precisa estar livre
        function isFree(idx) {
            if (!trackRangeIsFree(tracks[idx], startSec, endSec)) return false;
            if (isAudio || !hasLinkedAudio || idx >= getTracksCount(seq.audioTracks)) return true;
            return trackRangeIsFree(seq.audioTracks[idx], startSec, endSec);
        }
        // Prefer track index >= 1 (keep V1/A1 primary edit untouched) when possible
        for (var t = (nTracks > 1 ? 1 : 0); t < nTracks; t++) {
            if (isFree(t)) {
                return { track: tracks[t], index: t, created: false };
            }
        }
        // If only track 0 exists or higher tracks are busy, check track 0 too
        if (nTracks > 0 && isFree(0)) {
            return { track: tracks[0], index: 0, created: false };
        }
        // Create a brand new track via QE DOM (non-destructive)
        try {
            if (typeof app.enableQE === "function") app.enableQE();
            if (typeof qe !== "undefined" && qe && qe.project) {
                var qeSeq = qe.project.getActiveSequence();
                for (var tries = 0; qeSeq && typeof qeSeq.addTracks === "function" && tries < 24; tries++) {
                    if (isAudio) {
                        qeSeq.addTracks(0, nTracks, 1, 1, nTracks, 0, 0);
                    } else {
                        qeSeq.addTracks(1, nTracks, 0, 0, 0, 0, 0);
                    }
                    tracks = isAudio ? seq.audioTracks : seq.videoTracks;
                    var newCount = getTracksCount(tracks);
                    if (newCount <= nTracks) break;
                    nTracks = newCount;
                    if (isFree(newCount - 1)) {
                        return { track: tracks[newCount - 1], index: newCount - 1, created: true };
                    }
                }
            }
        } catch (eQe) {}
        return null;
    }

    function addSequenceMarkerSafe(seq, atSec, name, comment) {
        try {
            if (!seq || !seq.markers || typeof seq.markers.createMarker !== "function") return false;
            var m = seq.markers.createMarker(atSec);
            if (!m) return false;
            m.name = String(name || "Caecilia").slice(0, 80);
            m.comments = String(comment || "").slice(0, 500);
            return true;
        } catch (e) {
            return false;
        }
    }

    function importAndPlaceMedia(payloadJson) {
        try {
            if (!app || !app.project) return fail("Nenhum projeto aberto no Premiere Pro.");
            var p = safeParse(payloadJson);
            var filePath = String(p.filePath || "");
            if (!filePath) return fail("Caminho de arquivo vazio.");

            var binParts = (p.binParts && p.binParts.length) ? p.binParts : ["_Caecilia", "Geral"];
            var targetBin = findOrCreateBin(binParts);
            if (!targetBin) return fail("Não foi possível criar/encontrar a Bin no projeto.");

            undoStart();
            var existingItem = findImportedItemInBin(targetBin, filePath);
            var importedItem = null;
            if (existingItem && normalizePathForCompare(existingItem.getMediaPath ? existingItem.getMediaPath() : "") === normalizePathForCompare(filePath)) {
                importedItem = existingItem;
            } else {
                var mediaBefore = listBinMedia(targetBin);
                for (var mb = 0; mb < mediaBefore.length; mb++) {
                    mediaBefore[mb] = { item: mediaBefore[mb], nodeId: String(mediaBefore[mb].nodeId || "") };
                }
                var okImp = app.project.importFiles([filePath], true, targetBin, false);
                if (!okImp) {
                    undoEnd();
                    return fail("O Premiere Pro recusou a importação do arquivo.");
                }
                importedItem = findImportedItemInBin(targetBin, filePath) || findSingleNewItem(targetBin, mediaBefore);
            }

            if (!importedItem) {
                undoEnd();
                return fail("Arquivo importado, mas item não localizado na Bin.");
            }

            if (p.displayName) {
                var cleanDisplayName = String(p.displayName)
                    .replace(/[\r\n\t]+/g, " ")
                    .replace(/^\s+|\s+$/g, "")
                    .slice(0, 96);
                if (cleanDisplayName) {
                    try { importedItem.name = cleanDisplayName; } catch (eName) {}
                }
            }

            var placed = false;
            var placedTrack = -1;
            var createdTrack = false;
            var markerAdded = false;
            var seq = getActiveSequence();

            if (p.placeOnTimeline && seq) {
                var isAudio = Boolean(p.isAudio);
                var atSec = (typeof p.atSec === "number" && isFinite(p.atSec) && p.atSec >= 0)
                    ? p.atSec
                    : getPlayheadSec(seq);
                var expectedDur = (typeof p.durationSec === "number" && isFinite(p.durationSec) && p.durationSec > 0)
                    ? p.durationSec
                    : (isAudio ? 15 : 5);
                var endSec = atSec + Math.max(expectedDur, getItemDurationSec(importedItem));

                var free = findOrCreateFreeTrack(seq, isAudio, atSec, endSec, !isAudio && !p.isStill);
                if (!free || !free.track) {
                    undoEnd();
                    return ok({
                        imported: true,
                        placed: false,
                        binName: String(targetBin.name || ""),
                        itemName: String(importedItem.name || ""),
                        warning: "Nenhuma trilha livre disponível e não foi possível criar uma nova trilha."
                    });
                }

                var tPos = makeTime(atSec, seq);
                var placedOk = false;
                try {
                    if (typeof free.track.overwriteClip === "function") {
                        free.track.overwriteClip(importedItem, tPos);
                        placedOk = true;
                    } else if (typeof free.track.insertClip === "function") {
                        free.track.insertClip(importedItem, tPos);
                        placedOk = true;
                    }
                } catch (ePlace) {
                    try {
                        free.track.insertClip(importedItem, atSec);
                        placedOk = true;
                    } catch (ePlace2) {
                        placedOk = false;
                    }
                }

                if (placedOk) {
                    placed = true;
                    placedTrack = free.index;
                    createdTrack = free.created;
                    // Adjust still duration non-destructively if requested
                    if (p.isStill && p.durationSec > 0) {
                        var clips = free.track.clips;
                        var nClips = getCollectionCount(clips);
                        for (var ci = 0; ci < nClips; ci++) {
                            var cl = clips[ci];
                            if (!cl) continue;
                            var cs = timeObjToSec(cl.start);
                            if (cs > atSec + 0.15) break;
                            if (Math.abs(cs - atSec) <= 0.08) {
                                try {
                                    var targetEnd = makeTime(atSec + p.durationSec, seq);
                                    cl.end = targetEnd;
                                } catch (eEnd) {
                                    try {
                                        var inS = timeObjToSec(cl.inPoint);
                                        cl.outPoint = makeTime(inS + p.durationSec, seq);
                                    } catch (eOut) {}
                                }
                                break;
                            }
                        }
                    }
                    if (p.addMarker && p.markerComment) {
                        markerAdded = addSequenceMarkerSafe(
                            seq,
                            atSec,
                            String(p.markerName || "Licença Caecilia"),
                            String(p.markerComment)
                        );
                    }
                }
            }

            undoEnd();
            return ok({
                imported: true,
                placed: placed,
                trackIndex: placedTrack,
                trackLabel: placed ? ((p.isAudio ? "A" : "V") + String(placedTrack + 1)) : "",
                createdTrack: createdTrack,
                markerAdded: markerAdded,
                binName: String(targetBin.name || ""),
                itemName: String(importedItem.name || "")
            });
        } catch (e) {
            undoEnd();
            return fail(e.message);
        }
    }

    function inspectTimelineForAI(payloadJson) {
        try {
            var p = safeParse(payloadJson);
            var scope = String(p.scope || "playhead");
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa no Premiere Pro.");

            var fps = getSequenceFps(seq);
            var timebase = String(getTimebaseTicks(seq));
            var playheadSec = getPlayheadSec(seq);
            var io = getInOutRange(seq);
            var sel = getSelectedClips(seq);

            var seqEndSec = 0;
            try { seqEndSec = timeObjToSec(seq.end); } catch (eEnd) {}

            var rangeStart = 0;
            var rangeEnd = seqEndSec > 0 ? seqEndSec : 60;

            if (scope === "inout" && io.hasRange) {
                rangeStart = io.inSec;
                rangeEnd = io.outSec;
            } else if (scope === "clip" && sel.length > 0) {
                rangeStart = timeObjToSec(sel[0].start);
                rangeEnd = timeObjToSec(sel[0].end);
                for (var sIdx = 1; sIdx < sel.length; sIdx++) {
                    var cs = timeObjToSec(sel[sIdx].start);
                    var ce = timeObjToSec(sel[sIdx].end);
                    if (cs < rangeStart) rangeStart = cs;
                    if (ce > rangeEnd) rangeEnd = ce;
                }
            } else if (scope === "playhead") {
                rangeStart = Math.max(0, playheadSec - 15);
                rangeEnd = playheadSec + 15;
                if (seqEndSec > 0 && rangeEnd > seqEndSec) rangeEnd = seqEndSec;
            }

            if (rangeEnd <= rangeStart) rangeEnd = rangeStart + 10;
            var rangeDur = rangeEnd - rangeStart;

            var vCount = getTracksCount(seq.videoTracks);
            var aCount = getTracksCount(seq.audioTracks);
            var cutMap = {};
            var cutCount = 0;
            var clipNames = [];
            var clipNamesSeen = {};
            var durSum = 0;
            var durItems = 0;
            var hasAudioContent = false;

            for (var vt = 0; vt < vCount; vt++) {
                var vTr = seq.videoTracks[vt];
                if (!vTr || !vTr.clips) continue;
                var vn = getCollectionCount(vTr.clips);
                for (var vc = 0; vc < vn; vc++) {
                    var vClip = vTr.clips[vc];
                    if (!vClip) continue;
                    var vcs = timeObjToSec(vClip.start);
                    if (vcs >= rangeEnd + 0.001) break;
                    var vce = timeObjToSec(vClip.end);
                    if (vce <= rangeStart + 0.001) continue;
                    var cKey = String(Math.round(vcs * 10));
                    if (!cutMap[cKey]) {
                        cutMap[cKey] = true;
                        cutCount++;
                    }
                    var vDur = getClipVisibleDurationSec(vClip);
                    if (vDur > 0) {
                        durSum += vDur;
                        durItems++;
                    }
                    var cn = String(vClip.name || "");
                    if (cn && !clipNamesSeen[cn] && clipNames.length < 60) {
                        clipNamesSeen[cn] = true;
                        clipNames.push(cn);
                    }
                }
            }

            for (var at = 0; at < aCount; at++) {
                var aTr = seq.audioTracks[at];
                if (!aTr || !aTr.clips) continue;
                var an = getCollectionCount(aTr.clips);
                for (var ac = 0; ac < an; ac++) {
                    var aClip = aTr.clips[ac];
                    if (!aClip) continue;
                    var acs = timeObjToSec(aClip.start);
                    if (acs >= rangeEnd + 0.001) break;
                    var ace = timeObjToSec(aClip.end);
                    if (ace > rangeStart + 0.001) {
                        hasAudioContent = true;
                        var acn = String(aClip.name || "");
                        if (acn && !clipNamesSeen[acn] && clipNames.length < 60) {
                            clipNamesSeen[acn] = true;
                            clipNames.push(acn);
                        }
                    }
                }
            }

            var markersOut = [];
            try {
                if (seq.markers && typeof seq.markers.getFirstMarker === "function") {
                    var m = seq.markers.getFirstMarker();
                    while (m && markersOut.length < 40) {
                        var ms = timeObjToSec(m.start);
                        if (ms >= rangeStart - 0.5 && ms <= rangeEnd + 0.5) {
                            markersOut.push({
                                sec: ms,
                                name: String(m.name || ""),
                                comments: String(m.comments || "")
                            });
                        }
                        m = seq.markers.getNextMarker(m);
                    }
                }
            } catch (eM) {}

            var selectedOut = [];
            for (var si = 0; si < sel.length && selectedOut.length < 20; si++) {
                selectedOut.push({
                    name: String(sel[si].name || ""),
                    isAdjustmentLayer: isAdjustmentClip(sel[si]),
                    durationSec: getClipVisibleDurationSec(sel[si]),
                    startSec: timeObjToSec(sel[si].start),
                    endSec: timeObjToSec(sel[si].end)
                });
            }

            var avgDur = durItems > 0 ? Math.round((durSum / durItems) * 100) / 100 : 0;
            var cutsPerMin = rangeDur > 0 ? Math.round((cutCount / rangeDur) * 600) / 10 : 0;

            return ok({
                projectName: (app.project && app.project.name) ? String(app.project.name) : "",
                sequenceName: String(seq.name || ""),
                fps: fps,
                timebase: timebase,
                scope: scope,
                playheadSec: playheadSec,
                inSec: io.inSec,
                outSec: io.outSec,
                rangeStartSec: rangeStart,
                rangeEndSec: rangeEnd,
                rangeDurSec: rangeDur,
                cutCount: cutCount,
                cutsPerMin: cutsPerMin,
                avgClipDurSec: avgDur,
                hasAudioTrackContent: hasAudioContent,
                videoTrackCount: vCount,
                audioTrackCount: aCount,
                clipNames: clipNames,
                markers: markersOut,
                selectedClips: selectedOut
            });
        } catch (e) {
            return fail(e.message);
        }
    }

    function captureReviewFrames(payloadJson) {
        try {
            var p = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa no Premiere Pro.");
            var outputDir = String(p.outputDir || "").replace(/[\\\/]+$/, "");
            if (!outputDir) return fail("Pasta de saída inválida.");

            var fps = getSequenceFps(seq);
            var startSec = (typeof p.startSec === "number" && isFinite(p.startSec) && p.startSec >= 0) ? p.startSec : 0;
            var endSec = (typeof p.endSec === "number" && isFinite(p.endSec) && p.endSec > startSec) ? p.endSec : (startSec + 10);
            var count = Math.max(1, Math.min(4, Math.floor(Number(p.count || 3))));
            var savedPaths = [];

            if (typeof app.enableQE === "function") app.enableQE();
            if (typeof qe === "undefined" || !qe || !qe.project) {
                return fail("QE DOM indisponível para captura de frames.");
            }
            var qeSeq = qe.project.getActiveSequence();
            if (!qeSeq || typeof qeSeq.exportFramePNG !== "function") {
                return fail("exportFramePNG indisponível neste host.");
            }

            var stamp = String(new Date().getTime());
            for (var i = 0; i < count; i++) {
                var frac = count === 1 ? 0.5 : (i / (count - 1));
                var sampleSec = startSec + (endSec - startSec) * frac;
                var tc = formatTimecode(sampleSec, fps);
                // Armadilha #9: NEVER pass .png extension to exportFramePNG or it saves .png.png!
                var basePath = outputDir + "\\caecilia-frame-" + stamp + "-" + String(i);
                qeSeq.exportFramePNG(tc, basePath);
                savedPaths.push(basePath + ".png");
            }

            return ok({ frames: savedPaths, count: savedPaths.length });
        } catch (e) {
            return fail(e.message);
        }
    }

    function pickLocalFolder(payloadJson) {
        try {
            var p = safeParse(payloadJson);
            var title = String(p.title || "Escolher pasta");
            if (typeof Folder === "undefined" || typeof Folder.selectDialog !== "function") {
                return fail("Folder.selectDialog indisponivel neste host.");
            }
            var f = Folder.selectDialog(title);
            if (!f) {
                return ok({ cancelled: true, path: "" });
            }
            var rawPath = String(f.fsName || "").replace(/[\\\/]+$/, "");
            return ok({ cancelled: false, path: rawPath });
        } catch (e) {
            return fail(e.message);
        }
    }

    return {
        ping: ping,
        importAndPlaceMedia: importAndPlaceMedia,
        inspectTimelineForAI: inspectTimelineForAI,
        captureReviewFrames: captureReviewFrames,
        pickLocalFolder: pickLocalFolder
    };
})();
