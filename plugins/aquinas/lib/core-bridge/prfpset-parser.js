"use strict";

var DEFAULT_MAX_BYTES = 25 * 1024 * 1024; // 25 MB
var DEFAULT_MAX_DEPTH = 64;
var MAX_PRESETS = 2000;
var MAX_COMPONENTS_PER_PRESET = 64;
var MAX_PARAMS_PER_COMPONENT = 1024; // equalizadores de áudio passam de 256
var MAX_OBJECTS = 100000;
var PREMIERE_TICKS_PER_SECOND = 254016000000;

var RELEVANT_OBJECT_TAGS = {
  TreeItem: true,
  FilterPresetItem: true,
  FilterPreset: true,
  VideoFilterComponent: true,
  AudioFilterComponent: true,
  VideoComponentParam: true,
  PointComponentParam: true,
  AudioComponentParam: true,
  ArbVideoComponentParam: true
};

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function isTagNameBoundary(ch) {
  return ch === ">" || ch === "/" || ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

function extractAttrValue(header, attrName) {
  var needle = attrName + "=\"";
  var idx = header.indexOf(needle);
  if (idx !== -1) {
    var start = idx + needle.length;
    var end = header.indexOf("\"", start);
    if (end !== -1) return header.slice(start, end);
  }
  var single = attrName + "='";
  idx = header.indexOf(single);
  if (idx !== -1) {
    var sStart = idx + single.length;
    var sEnd = header.indexOf("'", sStart);
    if (sEnd !== -1) return header.slice(sStart, sEnd);
  }
  return "";
}

// Strictly linear O(N) search for first <tagName>...</tagName> text (zero regex backtracking)
function getTagText(block, tagName) {
  var needle = "<" + tagName;
  var closeTag = "</" + tagName + ">";
  var pos = 0;
  while (pos < block.length) {
    var idx = block.indexOf(needle, pos);
    if (idx === -1) return "";
    var afterIdx = idx + needle.length;
    if (afterIdx >= block.length || !isTagNameBoundary(block.charAt(afterIdx))) {
      pos = afterIdx;
      continue;
    }
    var gt = block.indexOf(">", afterIdx);
    if (gt === -1) return "";
    // Skip self-closing tags
    if (block.charAt(gt - 1) === "/") {
      pos = gt + 1;
      continue;
    }
    var end = block.indexOf(closeTag, gt + 1);
    if (end === -1) return "";
    return decodeXmlEntities(block.slice(gt + 1, end).trim());
  }
  return "";
}

// Strictly linear O(N) collector for ObjectRef="..." on <tagName ...>
var UNNAMED_PARAM_NAMES = {
  "AE.ADBE Geometry2": { 2: "Uniform Scale", 9: "Use Composition’s Shutter Angle" },
  "AE.ADBE Motion": { 3: "Uniform Scale" },
  "AE.ADBE Graphic Group": { 3: "Uniform Scale" }
};

function getAllRefs(block, tagName) {
  var out = [];
  var needle = "<" + tagName;
  var pos = 0;
  while (pos < block.length) {
    var idx = block.indexOf(needle, pos);
    if (idx === -1) break;
    var afterIdx = idx + needle.length;
    if (afterIdx >= block.length || !isTagNameBoundary(block.charAt(afterIdx))) {
      pos = afterIdx;
      continue;
    }
    var gt = block.indexOf(">", afterIdx);
    if (gt === -1) break;
    var header = block.slice(afterIdx, gt);
    var ref = extractAttrValue(header, "ObjectRef");
    if (ref && /^\d+$/.test(ref)) {
      out.push(ref);
    }
    pos = gt + 1;
  }
  return out;
}

// Strictly linear O(N) collector for <tagName ...>...</tagName>
function getAllTagBlocks(xml, tagName, maxCount) {
  var out = [];
  var limit = typeof maxCount === "number" ? maxCount : MAX_OBJECTS;
  var needle = "<" + tagName;
  var closeTag = "</" + tagName + ">";
  var pos = 0;
  while (pos < xml.length && out.length < limit) {
    var idx = xml.indexOf(needle, pos);
    if (idx === -1) break;
    var afterIdx = idx + needle.length;
    if (afterIdx >= xml.length || !isTagNameBoundary(xml.charAt(afterIdx))) {
      pos = afterIdx;
      continue;
    }
    var gt = xml.indexOf(">", afterIdx);
    if (gt === -1) break;
    if (xml.charAt(gt - 1) === "/") {
      pos = gt + 1;
      continue;
    }
    var end = xml.indexOf(closeTag, gt + 1);
    if (end === -1) break;
    out.push(xml.slice(idx, end + closeTag.length));
    pos = end + closeTag.length;
  }
  return out;
}

// Strictly linear O(N) XML nesting depth estimator (char-by-char, zero regex backtracking)
function estimateMaxDepth(xml) {
  var depth = 0;
  var maxDepth = 0;
  var len = xml.length;
  var i = 0;
  while (i < len) {
    var lt = xml.indexOf("<", i);
    if (lt === -1) break;
    var nextCh = xml.charAt(lt + 1);
    // Skip XML declarations <?...?> and comments <!--...-->
    if (nextCh === "?") {
      var qEnd = xml.indexOf("?>", lt + 2);
      if (qEnd === -1) break;
      i = qEnd + 2;
      continue;
    }
    if (nextCh === "!") {
      if (xml.substr(lt, 4) === "<!--") {
        var cEnd = xml.indexOf("-->", lt + 4);
        if (cEnd === -1) break;
        i = cEnd + 3;
        continue;
      }
      var bEnd = xml.indexOf(">", lt + 2);
      if (bEnd === -1) break;
      i = bEnd + 1;
      continue;
    }
    var gt = xml.indexOf(">", lt + 1);
    if (gt === -1) break;
    if (nextCh === "/") {
      if (depth > 0) depth--;
    } else if (xml.charAt(gt - 1) !== "/") {
      depth++;
      if (depth > maxDepth) maxDepth = depth;
    }
    i = gt + 1;
  }
  return maxDepth;
}

var COLOR_PARAM_CLASS_ID = "0fde4e9f-f895-4ba3-b0fe-9a6feafda583";

function decodePremiereColor64(rawDecimal) {
  if (rawDecimal === undefined || rawDecimal === null) return null;
  var s = String(rawDecimal).trim();
  if (!/^\d+$/.test(s)) return null;
  try {
    var v = BigInt(s);
    if (v < 0n || v > 18446744073709551615n) return null;
    // Premiere Pro 64-bit color layout: 0xAA00RR00GG00BB00
    var a = Number((v >> 56n) & 0xffn);
    var r = Number((v >> 40n) & 0xffn);
    var g = Number((v >> 24n) & 0xffn);
    var b = Number((v >> 8n) & 0xffn);
    return [a, r, g, b];
  } catch (_e) {
    return null;
  }
}

function parseParamValue(raw) {
  if (raw === undefined || raw === null) return null;
  var s = String(raw).trim();
  if (s === "") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s.indexOf(":") !== -1) {
    var parts = s.split(":");
    var nums = [];
    var allNums = parts.length >= 2;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (p === "") { allNums = false; break; }
      var n = Number(p);
      if (!isFinite(n)) { allNums = false; break; }
      nums.push(n);
    }
    if (allNums) return nums;
  }
  var numVal = Number(s);
  if (isFinite(numVal)) return numVal;
  return s;
}

function parseKeyframeString(raw) {
  if (!raw) return [];
  var parts = raw.split(";");
  var frames = [];
  for (var i = 0; i < parts.length; i++) {
    var seg = parts[i].trim();
    if (!seg) continue;
    var fields = seg.split(",");
    if (fields.length < 2) continue;
    var ticks = Number(fields[0]);
    if (isNaN(ticks)) continue;
    var value = parseParamValue(fields[1]);
    var interp = fields.length > 2 ? Number(fields[2]) : 0;
    var kfOut = {
      ticks: ticks,
      timeSec: ticks / PREMIERE_TICKS_PER_SECOND,
      value: value,
      interpolation: isNaN(interp) ? 0 : interp
    };
    if (fields.length > 4 && fields[4] !== "") {
      var inTy = Number(fields[4]);
      if (isFinite(inTy)) kfOut.inTangentY = inTy;
    }
    if (fields.length > 5 && fields[5] !== "") {
      var inTx = Number(fields[5]);
      if (isFinite(inTx)) kfOut.inTangentX = inTx;
    }
    if (fields.length > 6 && fields[6] !== "") {
      var outTy = Number(fields[6]);
      if (isFinite(outTy)) kfOut.outTangentY = outTy;
    }
    if (fields.length > 7 && fields[7] !== "") {
      var outTx = Number(fields[7]);
      if (isFinite(outTx)) kfOut.outTangentX = outTx;
    }
    frames.push(kfOut);
  }
  return frames;
}

// Strictly linear O(N) ObjectID indexer
function indexObjectsById(xml) {
  var objects = {};
  var count = 0;
  var pos = 0;
  var len = xml.length;
  while (pos < len) {
    var lt = xml.indexOf("<", pos);
    if (lt === -1) break;
    var first = xml.charAt(lt + 1);
    if (first === "/" || first === "?" || first === "!") {
      pos = lt + 2;
      continue;
    }
    var gt = xml.indexOf(">", lt + 1);
    if (gt === -1) break;
    var nameEnd = lt + 1;
    while (nameEnd < gt && !isTagNameBoundary(xml.charAt(nameEnd))) {
      nameEnd++;
    }
    var tag = xml.slice(lt + 1, nameEnd);
    if (!RELEVANT_OBJECT_TAGS[tag] || xml.charAt(gt - 1) === "/") {
      pos = gt + 1;
      continue;
    }
    var header = xml.slice(nameEnd, gt);
    var id = extractAttrValue(header, "ObjectID");
    if (!id || !/^\d+$/.test(id)) {
      pos = gt + 1;
      continue;
    }
    var closeTag = "</" + tag + ">";
    var end = xml.indexOf(closeTag, gt + 1);
    if (end === -1) {
      pos = gt + 1;
      continue;
    }
    if (count >= MAX_OBJECTS) {
      throw new Error("XML .prfpset excede o limite de objetos permitidos (" + MAX_OBJECTS + ").");
    }
    objects[id] = {
      id: id,
      tag: tag,
      body: xml.slice(gt + 1, end)
    };
    count++;
    pos = end + closeTag.length;
  }
  return objects;
}

function parseObjectGraphPresets(xml, sourceLabel) {
  var objects = indexObjectsById(xml);
  var ids = Object.keys(objects);
  var results = [];

  for (var i = 0; i < ids.length && results.length < MAX_PRESETS; i++) {
    var obj = objects[ids[i]];
    if (obj.tag !== "TreeItem") continue;

    var dataRefs = getAllRefs(obj.body, "Data");
    if (!dataRefs.length) continue;
    var dataObj = objects[dataRefs[0]];
    if (!dataObj || dataObj.tag !== "FilterPresetItem") continue;

    var name = getTagText(obj.body, "Name");
    if (!name) continue;
    var presetUid = getTagText(obj.body, "MZ.EffectPresets.PresetUID");
    var fpRefs = getAllRefs(dataObj.body, "FilterPreset");
    if (!fpRefs.length) continue;

    var components = [];
    var hasComplex = false;
    var hasBezier = false;
    var anchorMode = "scale";
    var description = "";

    var fpCount = Math.min(fpRefs.length, MAX_COMPONENTS_PER_PRESET);
    for (var f = 0; f < fpCount; f++) {
      var fpObj = objects[fpRefs[f]];
      if (!fpObj || fpObj.tag !== "FilterPreset") continue;

      if (!description) description = getTagText(fpObj.body, "Description");
      var fpType = getTagText(fpObj.body, "Type");
      if (f === 0) {
        anchorMode = fpType === "1" ? "anchor_in" : (fpType === "2" ? "anchor_out" : "scale");
      }

      var anchorIn = Number(getTagText(fpObj.body, "AnchorInPoint")) || 0;
      var anchorOut = Number(getTagText(fpObj.body, "AnchorOutPoint")) || 0;
      var fpDurationSec = anchorOut > anchorIn ? (anchorOut - anchorIn) / PREMIERE_TICKS_PER_SECOND : 1;
      var matchName = getTagText(fpObj.body, "FilterMatchName");

      var compRefs = getAllRefs(fpObj.body, "Component");
      var compObj = compRefs.length ? objects[compRefs[0]] : null;
      var mediaType = "video";
      var displayName = matchName;
      var params = [];

      if (compObj) {
        mediaType = compObj.tag === "AudioFilterComponent" ? "audio" : "video";
        displayName = getTagText(compObj.body, "DisplayName") || getTagText(compObj.body, "InstanceName") || matchName;
        var compMatch = getTagText(compObj.body, "MatchName");
        if (compMatch) matchName = compMatch;

        var paramRefs = getAllRefs(compObj.body, "Param");
        var pCount = Math.min(paramRefs.length, MAX_PARAMS_PER_COMPONENT);
        for (var p = 0; p < pCount; p++) {
          var pObj = objects[paramRefs[p]];
          if (!pObj) continue;
          if (pObj.tag === "ArbVideoComponentParam") {
            hasComplex = true;
            continue;
          }
          var pCtrlType = getTagText(pObj.body, "ParameterControlType");
          var pName = String(getTagText(pObj.body, "Name") || "").trim();
          if (!pName) {
            // Caixas de seleção sem nome no arquivo existem no Premiere e mudam o resultado (ex.: Uniform Scale)
            if (pCtrlType !== "4") continue;
            pName = (UNNAMED_PARAM_NAMES[matchName] && UNNAMED_PARAM_NAMES[matchName][p]) || "";
          }
          var startKf = getTagText(pObj.body, "StartKeyframe");
          var kfsRaw = getTagText(pObj.body, "Keyframes");
          var rawFrames = parseKeyframeString(kfsRaw);
          var keyframes = [];
          for (var j = 0; j < rawFrames.length; j++) {
            var kf = rawFrames[j];
            if (kf.interpolation === 5) hasBezier = true;
            var offsetIn = anchorIn > 0 ? Math.max(0, (kf.ticks - anchorIn) / PREMIERE_TICKS_PER_SECOND) : kf.timeSec;
            var offsetOut = anchorOut > 0 ? Math.max(0, (anchorOut - kf.ticks) / PREMIERE_TICKS_PER_SECOND) : Math.max(0, fpDurationSec - offsetIn);
            var kfEntry = {
              ticks: kf.ticks,
              timeSec: kf.timeSec,
              offsetFromIn: offsetIn,
              offsetFromOut: offsetOut,
              normalizedRatio: fpDurationSec > 0 ? Math.min(1, Math.max(0, offsetIn / fpDurationSec)) : 0,
              value: kf.value,
              interpolation: kf.interpolation
            };
            if (typeof kf.inTangentY === "number") kfEntry.inTangentY = kf.inTangentY;
            if (typeof kf.inTangentX === "number") kfEntry.inTangentX = kf.inTangentX;
            if (typeof kf.outTangentY === "number") kfEntry.outTangentY = kf.outTangentY;
            if (typeof kf.outTangentX === "number") kfEntry.outTangentX = kf.outTangentX;
            keyframes.push(kfEntry);
          }
          var staticVal = startKf ? (startKf.split(",")[1] || "") : getTagText(pObj.body, "CurrentValue");
          var pIsColor = pCtrlType === "5" || (pObj.raw && pObj.raw.indexOf(COLOR_PARAM_CLASS_ID) !== -1) || pObj.body.indexOf(COLOR_PARAM_CLASS_ID) !== -1;
          var pEntry = {
            name: pName,
            // O nome muda no Premiere (Scale Height vira "Scale"); a posição não
            propIndex: p,
            propCount: paramRefs.length,
            controlType: pCtrlType ? Number(pCtrlType) : null,
            paramId: Number(getTagText(pObj.body, "ParameterID")) || null,
            value: parseParamValue(staticVal),
            keyframes: keyframes
          };
          if (pIsColor && staticVal) {
            var decodedColor = decodePremiereColor64(staticVal);
            if (decodedColor) pEntry.colorRgba = decodedColor;
          }
          params.push(pEntry);
        }
      }

      if (/lumetri|mask/i.test(matchName) || /lumetri|mask/i.test(displayName)) {
        hasComplex = true;
      }

      var compEntry = {
        mediaType: mediaType,
        matchName: matchName,
        displayName: displayName,
        params: params
      };
      if (mediaType === "audio" && compObj) {
        var chText = getTagText(compObj.body, "ChannelType");
        if (chText !== "") compEntry.channelType = Number(chText);
      }
      // Transições também podem ser salvas como preset; não existem na lista de efeitos
      var trTicks = Number(getTagText(fpObj.body, "TransitionDuration")) || 0;
      if (trTicks > 0) compEntry.transitionDurationSec = trTicks / PREMIERE_TICKS_PER_SECOND;
      if (!addAsChannelVariant(components[components.length - 1], compEntry)) components.push(compEntry);
    }

    var compatibility = "full";
    var compatibilityNote = "Compatível via script (valores e keyframes lineares).";
    if (hasComplex) {
      compatibility = "template_recommended";
      compatibilityNote = "Contém Lumetri/Máscara ou parâmetro complexo: recomendado Clipe-Template (.prproj) para fidelidade total.";
    } else if (hasBezier) {
      compatibility = "partial_bezier";
      compatibilityNote = "Contém keyframes Bézier: a curva fica aproximada; ative Fidelidade exata para ficar idêntica.";
    }

    var mediaHint = components.length && components[0].mediaType === "audio" ? "audio" : "video";
    // O arquivo guarda os efeitos na ordem inversa à do clipe (conferido em projetos do Premiere)
    components.reverse();
    results.push({
      id: presetUid ? ("ppro-" + presetUid) : ("ppro-obj-" + obj.id),
      source: sourceLabel || "prfpset",
      name: name,
      description: description,
      mediaType: mediaHint,
      anchorMode: anchorMode,
      compatibility: compatibility,
      compatibilityNote: compatibilityNote,
      components: components
    });
  }

  return results;
}

// O Premiere grava cada efeito de áudio 3 vezes (mono, estéreo e 5.1), em sequência. É um efeito só:
// as outras versões ficam em channelVariants e quem aplica escolhe a do clipe.
function addAsChannelVariant(prev, entry) {
  if (!prev || typeof prev.channelType !== "number" || typeof entry.channelType !== "number") return false;
  if (prev.displayName !== entry.displayName || prev.channelType === entry.channelType) return false;
  var list = prev.channelVariants || [];
  for (var i = 0; i < list.length; i++) if (list[i].channelType === entry.channelType) return false;
  list.push({ channelType: entry.channelType, matchName: entry.matchName, params: entry.params });
  prev.channelVariants = list;
  return true;
}

function parseParamBlock(pb) {
  var pName = getTagText(pb, "Name");
  if (!pName) return null;
  var startKf = getTagText(pb, "StartKeyframe");
  var kfsRaw = getTagText(pb, "Keyframes");
  var keyframes = parseKeyframeString(kfsRaw);
  var hasBezier = false;
  for (var j = 0; j < keyframes.length; j++) {
    if (keyframes[j].interpolation === 5) hasBezier = true;
  }
  var staticVal = startKf ? (startKf.split(",")[1] || "") : getTagText(pb, "CurrentValue");
  var pCtrlType = getTagText(pb, "ParameterControlType");
  var pIsColor = pCtrlType === "5" || pb.indexOf(COLOR_PARAM_CLASS_ID) !== -1;
  var pObjOut = {
    name: pName,
    value: parseParamValue(staticVal),
    keyframes: keyframes
  };
  if (pIsColor && staticVal) {
    var decodedColor = decodePremiereColor64(staticVal);
    if (decodedColor) pObjOut.colorRgba = decodedColor;
  }
  return {
    hasBezier: hasBezier,
    param: pObjOut
  };
}

function parseComponentBlock(cb, index, globalParamsParsed, globalHasBezier, singleCompFallback) {
  var matchName = getTagText(cb, "MatchName");
  var displayName = getTagText(cb, "DisplayName") || matchName || ("Component " + (index + 1));
  var mediaType = cb.indexOf("<AudioFilterComponent") !== -1 ? "audio" : "video";
  var hasLumetriOrMask = /lumetri|mask/i.test(matchName);
  var hasBezier = false;
  var params = [];

  var scopedRaw = getAllTagBlocks(cb, "VideoComponentParam", MAX_PARAMS_PER_COMPONENT)
    .concat(getAllTagBlocks(cb, "AudioComponentParam", MAX_PARAMS_PER_COMPONENT));

  if (scopedRaw.length > 0) {
    var limit = Math.min(scopedRaw.length, MAX_PARAMS_PER_COMPONENT);
    for (var k = 0; k < limit; k++) {
      var parsed = parseParamBlock(scopedRaw[k]);
      if (!parsed) continue;
      if (parsed.hasBezier) hasBezier = true;
      params.push(parsed.param);
    }
  } else if (singleCompFallback && globalParamsParsed.length > 0) {
    params = globalParamsParsed.slice(0, MAX_PARAMS_PER_COMPONENT);
    hasBezier = globalHasBezier;
  }

  return {
    hasLumetriOrMask: hasLumetriOrMask,
    hasBezier: hasBezier,
    component: {
      mediaType: mediaType,
      matchName: matchName,
      displayName: displayName,
      params: params
    }
  };
}

// Pre-parses components and params ONCE outside loops — strictly linear O(N) instead of O(P*C*N)
function parseLegacyStandalonePresets(xmlInput, sourceLabel) {
  var presetBlocks = getAllTagBlocks(xmlInput, "FilterPreset", MAX_PRESETS);
  if (presetBlocks.length === 0) {
    throw new Error("Nenhum <FilterPreset> encontrado neste arquivo .prfpset.");
  }

  var globalCompRaw = getAllTagBlocks(xmlInput, "VideoFilterComponent", MAX_COMPONENTS_PER_PRESET)
    .concat(getAllTagBlocks(xmlInput, "AudioFilterComponent", MAX_COMPONENTS_PER_PRESET));

  var globalParamRaw = getAllTagBlocks(xmlInput, "VideoComponentParam", MAX_PARAMS_PER_COMPONENT)
    .concat(getAllTagBlocks(xmlInput, "AudioComponentParam", MAX_PARAMS_PER_COMPONENT));
  var globalParamsParsed = [];
  var globalParamsHasBezier = false;
  for (var gp = 0; gp < globalParamRaw.length && globalParamsParsed.length < MAX_PARAMS_PER_COMPONENT; gp++) {
    var pp = parseParamBlock(globalParamRaw[gp]);
    if (!pp) continue;
    if (pp.hasBezier) globalParamsHasBezier = true;
    globalParamsParsed.push(pp.param);
  }

  var singleCompFallback = globalCompRaw.length === 1;
  var globalComponents = [];
  var globalHasLumetri = false;
  var globalHasBezier = false;
  for (var gc = 0; gc < globalCompRaw.length && globalComponents.length < MAX_COMPONENTS_PER_PRESET; gc++) {
    var compParsed = parseComponentBlock(globalCompRaw[gc], gc, globalParamsParsed, globalParamsHasBezier, singleCompFallback);
    if (compParsed.hasLumetriOrMask) globalHasLumetri = true;
    if (compParsed.hasBezier) globalHasBezier = true;
    globalComponents.push(compParsed.component);
  }

  var results = [];
  var ts = Date.now();
  for (var p = 0; p < presetBlocks.length; p++) {
    var block = presetBlocks[p];
    var name = getTagText(block, "Name") || ("Preset " + (p + 1));
    var description = getTagText(block, "Description") || "";
    var rawAnchor = getTagText(block, "AnchorType") || "0";
    var anchorMode = rawAnchor === "1" ? "anchor_in" : (rawAnchor === "2" ? "anchor_out" : "scale");

    var hasLumetriOrMask = globalHasLumetri || /lumetri|mask/i.test(block);
    var hasBezier = globalHasBezier;
    var components = globalComponents;

    var compatibility = "full";
    var compatibilityNote = "Compatível via script (valores e keyframes lineares).";
    if (hasLumetriOrMask) {
      compatibility = "template_recommended";
      compatibilityNote = "Contém Lumetri/Máscara: recomendado usar Clipe-Template (.prproj) para fidelidade total.";
    } else if (hasBezier) {
      compatibility = "partial_bezier";
      compatibilityNote = "Contém keyframes Bézier: ative 'Bake Bézier' se quiser preservar a curva exata.";
    }

    results.push({
      id: "prfpset-" + ts + "-" + p,
      source: sourceLabel || "prfpset",
      name: name,
      description: description,
      mediaType: components.length && components[0].mediaType === "audio" ? "audio" : "video",
      anchorMode: anchorMode,
      compatibility: compatibility,
      compatibilityNote: compatibilityNote,
      components: components
    });
  }

  return results;
}

function parsePrfpset(xmlInput, options) {
  var opts = options || {};
  var maxBytes = typeof opts.maxBytes === "number" ? opts.maxBytes : DEFAULT_MAX_BYTES;
  var maxDepth = typeof opts.maxDepth === "number" ? opts.maxDepth : DEFAULT_MAX_DEPTH;

  if (typeof xmlInput !== "string") {
    throw new Error("Conteúdo .prfpset deve ser texto XML.");
  }
  var byteLen = Buffer.byteLength(xmlInput, "utf8");
  if (byteLen === 0) {
    throw new Error("Arquivo .prfpset vazio.");
  }
  if (byteLen > maxBytes) {
    throw new Error("Arquivo .prfpset excede o limite de segurança (" + maxBytes + " bytes).");
  }
  if (xmlInput.indexOf("\0") !== -1) {
    throw new Error("Arquivo .prfpset contém bytes NUL inválidos.");
  }
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(xmlInput)) {
    throw new Error("Declarações DOCTYPE/ENTITY não são permitidas no parser .prfpset.");
  }
  if (xmlInput.indexOf("<") === -1 || xmlInput.indexOf("PremiereData") === -1) {
    throw new Error("XML inválido: tag <PremiereData> não encontrada.");
  }

  // Linear O(N) depth guard runs on ALL files regardless of size
  var depth = estimateMaxDepth(xmlInput);
  if (depth > maxDepth) {
    throw new Error("XML excede a profundidade máxima permitida (" + maxDepth + ").");
  }

  if (xmlInput.indexOf("<FilterPresetItem ") !== -1 && xmlInput.indexOf("ObjectID=\"") !== -1) {
    var graphPresets = parseObjectGraphPresets(xmlInput, opts.source || "premiere_user");
    if (graphPresets.length > 0) return graphPresets;
  }

  return parseLegacyStandalonePresets(xmlInput, opts.source || "prfpset");
}

module.exports = {
  parsePrfpset: parsePrfpset,
  parseParamValue: parseParamValue,
  parseKeyframeString: parseKeyframeString,
  PREMIERE_TICKS_PER_SECOND: PREMIERE_TICKS_PER_SECOND
};
