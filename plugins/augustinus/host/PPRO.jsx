// Augustinus (Totus Tuus Mariae) — Premiere Pro 2026 ExtendScript Host
// STRICT ES3 syntax (compatible with ExtendScript engine inside Premiere Pro)

#include "json2.jsx"

$._TTM_AUGUSTINUS = (function () {
    var UNDEAD_KEY = "knights_of_the_editing_table.undead";
    var TICKS_PER_SEC = 254016000000;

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

    // Match standard DOM clip to QE TrackItem by track index + start/end ticks (NEVER by array index due to track gaps!)
    function findMatchingQeClip(domClip, seq) {
        if (!ensureQE() || !domClip || !seq) return null;
        var qeSeq = qe.project.getActiveSequence();
        if (!qeSeq) return null;

        var targetStart = String(domClip.start.ticks);
        var targetEnd = String(domClip.end.ticks);
        var isAudio = isAudioTrackItem(domClip);
        var numTracks = isAudio ? qeSeq.numAudioTracks : qeSeq.numVideoTracks;

        // First query the exact DOM track index so stacked clips (e.g. V1 & V2 at identical ticks) never collide
        var trackIdx = findDomClipTrackIndex(domClip, seq, isAudio);
        if (trackIdx >= 0 && trackIdx < numTracks) {
            var exactTrack = isAudio ? qeSeq.getAudioTrackAt(trackIdx) : qeSeq.getVideoTrackAt(trackIdx);
            var exactMatch = findQeClipOnTrack(exactTrack, targetStart, targetEnd);
            if (exactMatch) return exactMatch;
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

    function applyComponentParams(comp, params, clip, anchorMode) {
        var applied = 0;
        var skipped = 0;
        var clipInSec = clip.inPoint.seconds;
        var clipOutSec = (clip.outPoint && typeof clip.outPoint.seconds === "number") ? clip.outPoint.seconds : 0;
        // Source-media duration handles speed-changed clips (e.g. 200%/50%) accurately
        var clipDurationSec = clipOutSec - clipInSec;
        if (clipDurationSec <= 0) {
            clipDurationSec = clip.end.seconds - clip.start.seconds;
        }
        if (clipDurationSec <= 0) clipDurationSec = 1;

        for (var p = 0; p < params.length; p++) {
            var spec = params[p];
            var targetProp = null;
            for (var i = 0; i < comp.properties.numItems; i++) {
                var prop = comp.properties[i];
                if (prop.displayName === spec.name) {
                    targetProp = prop;
                    break;
                }
            }
            if (!targetProp) {
                skipped++;
                continue;
            }
            try {
                if (spec.keyframes && spec.keyframes.length > 0 && typeof targetProp.setTimeVarying === "function") {
                    targetProp.setTimeVarying(true);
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
                        var absTime = clipInSec + relTime;
                        targetProp.addKey(absTime);
                        targetProp.setValueAtKey(absTime, kf.value, true);
                    }
                    applied++;
                } else if (spec.value !== null && spec.value !== undefined) {
                    targetProp.setValue(spec.value, true);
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

    function applyEffectInternal(seq, clip, matchName, displayName, isAudio) {
        var qeClip = findMatchingQeClip(clip, seq);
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
            for (var i = 0; i < clips.length; i++) {
                var clip = clips[i];
                if (isAudio !== isAudioTrackItem(clip)) continue;
                var r = applyEffectInternal(seq, clip, payload.matchName, payload.displayName || payload.name, isAudio);
                if (r.ok) appliedCount++;
                else errors.push(r.error);
            }
            undoEnd();

            if (appliedCount === 0) {
                return fail(errors.length ? errors[0] : "Nenhum clipe compatível selecionado.");
            }
            return ok({ appliedCount: appliedCount, name: payload.displayName || payload.name || payload.matchName });
        } catch (e) {
            undoEnd();
            return fail(e.message);
        }
    }

    function applyTransitionInternal(seq, clip, name, position, durationFrames, isAudio) {
        var qeClip = findMatchingQeClip(clip, seq);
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
            var duration = clipOut - clipIn;
            if (duration <= 0) duration = 1;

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
                for (var p = 0; p < comp.properties.numItems; p++) {
                    var prop = comp.properties[p];
                    var pName = String(prop.displayName || "");
                    if (!pName) continue;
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
                                    var offsetOut = clipOut - kt;
                                    var ratio = offsetIn / duration;
                                    kfArr.push({
                                        offsetFromIn: offsetIn,
                                        offsetFromOut: offsetOut,
                                        normalizedRatio: ratio,
                                        value: prop.getValueAtKey(keys[k])
                                    });
                                }
                            }
                            params.push({ name: pName, value: null, keyframes: kfArr });
                        } else {
                            var v = prop.getValue();
                            if (typeof v === "object" && v !== null) {
                                // Color / Point arrays serialized safely
                                params.push({ name: pName, value: v, keyframes: [] });
                            } else {
                                params.push({ name: pName, value: v, keyframes: [] });
                            }
                        }
                    } catch (eProp) {
                        unsupportedProps.push(displayName + " > " + pName);
                    }
                }

                components.push({
                    mediaType: isAudioTrackItem(clip) ? "audio" : "video",
                    matchName: matchName,
                    displayName: displayName,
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
            var anchorMode = preset.anchorMode || "anchor_in";

            undoStart();
            var appliedEffects = 0;
            var totalParams = 0;
            var errors = [];
            for (var c = 0; c < clips.length; c++) {
                var clip = clips[c];
                var clipIsAudio = isAudioTrackItem(clip);
                for (var i = 0; i < components.length; i++) {
                    var compSpec = components[i];
                    var specIsAudio = compSpec.mediaType === "audio";
                    if (specIsAudio !== clipIsAudio) continue;
                    var isBuiltin = isIntrinsicComponent(compSpec.matchName, compSpec.displayName);
                    if (!isBuiltin) {
                        var addRes = applyEffectInternal(seq, clip, compSpec.matchName, compSpec.displayName, specIsAudio);
                        if (addRes.ok) appliedEffects++;
                        else errors.push(addRes.error);
                    }
                    var targetComp = findComponentByNameOrMatch(clip, compSpec.matchName, compSpec.displayName);
                    if (targetComp && compSpec.params && compSpec.params.length) {
                        var pRes = applyComponentParams(targetComp, compSpec.params, clip, anchorMode);
                        totalParams += pRes.applied;
                    }
                }
            }
            undoEnd();
            if (appliedEffects === 0 && totalParams === 0) {
                return fail(errors.length ? errors[0] : "Nenhum efeito ou parâmetro compatível pôde ser aplicado nos clipes selecionados.");
            }
            return ok({ appliedEffects: appliedEffects, appliedParams: totalParams, name: preset.name || "Preset" });
        } catch (e) {
            undoEnd();
            return fail(e.message);
        }
    }

    function runMacro(payloadJson) {
        try {
            var macro = safeParse(payloadJson);
            var seq = getActiveSequence();
            if (!seq) return fail("Nenhuma sequência ativa.");
            var clips = getSelectedClips(seq);
            if (clips.length === 0) return fail("Selecione pelo menos um clipe.");
            var steps = macro.steps || [];

            undoStart();
            var executed = 0;
            var warnings = [];
            for (var s = 0; s < steps.length; s++) {
                var st = steps[s];
                if (st.enabled === false) continue;
                try {
                    if (st.type === "applyEffect") {
                        var effIsAudio = st.mediaType === "audio";
                        for (var i = 0; i < clips.length; i++) {
                            if (effIsAudio !== isAudioTrackItem(clips[i])) continue;
                            var er = applyEffectInternal(seq, clips[i], st.matchName, st.displayName || st.name, effIsAudio);
                            if (er.ok) executed++;
                            else warnings.push(er.error);
                        }
                    } else if (st.type === "applyTransition") {
                        var trIsAudio = st.mediaType === "audio";
                        for (var j = 0; j < clips.length; j++) {
                            if (trIsAudio !== isAudioTrackItem(clips[j])) continue;
                            var tr = applyTransitionInternal(seq, clips[j], st.name, st.position, st.durationFrames, trIsAudio);
                            if (tr.ok) executed++;
                            else warnings.push(tr.error);
                        }
                    } else if (st.type === "setColorLabel") {
                        var labelIdx = Number(st.colorIndex);
                        if (!isNaN(labelIdx) && Math.floor(labelIdx) === labelIdx && labelIdx >= 0 && labelIdx <= 15) {
                            var labeled = 0;
                            for (var k = 0; k < clips.length; k++) {
                                if (clips[k].projectItem && typeof clips[k].projectItem.setColorLabel === "function") {
                                    clips[k].projectItem.setColorLabel(labelIdx);
                                    labeled++;
                                }
                            }
                            if (labeled > 0) executed++;
                        } else {
                            warnings.push("Índice de cor inválido (esperado inteiro 0..15).");
                        }
                    } else if (st.type === "addMarker") {
                        if (seq.markers && typeof seq.markers.createMarker === "function") {
                            var m = seq.markers.createMarker(clips[0].start.seconds);
                            if (m) {
                                m.name = String(st.name || "Augustinus");
                                if (st.comments) m.comments = String(st.comments);
                                executed++;
                            }
                        } else {
                            warnings.push("Coleção de marcadores indisponível nesta sequência.");
                        }
                    } else if (st.type === "adjustmentLayer") {
                        warnings.push("Criação automática de Camada de Ajuste requer template no cofre (.prproj).");
                    }
                } catch (eStep) {
                    warnings.push("Etapa '" + st.type + "': " + eStep.message);
                }
            }
            undoEnd();
            if (executed === 0 && warnings.length === 0) {
                return fail("Nenhuma etapa compatível foi executada na macro.");
            }
            return ok({ executedSteps: executed, warnings: warnings, name: macro.name || "Macro" });
        } catch (e) {
            undoEnd();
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

    return {
        ping: ping,
        getCatalog: getCatalog,
        applyEffect: applyEffect,
        applyTransition: applyTransition,
        captureClipPreset: captureClipPreset,
        applyPreset: applyPreset,
        runMacro: runMacro,
        exportSnapshot: exportSnapshot
    };
})();
