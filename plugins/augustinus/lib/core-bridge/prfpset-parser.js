"use strict";

var DEFAULT_MAX_BYTES = 25 * 1024 * 1024; // 25 MB (real Premiere Pro Effect Presets files can reach several MB)
var DEFAULT_MAX_DEPTH = 64;
var PREMIERE_TICKS_PER_SECOND = 254016000000;

var RELEVANT_OBJECT_TAGS = {
  TreeItem: true,
  FilterPresetItem: true,
  FilterPreset: true,
  VideoFilterComponent: true,
  AudioFilterComponent: true,
  VideoComponentParam: true,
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

function getTagText(block, tagName) {
  var re = new RegExp("<" + tagName + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + tagName + ">", "i");
  var m = re.exec(block);
  return m ? decodeXmlEntities(m[1].trim()) : "";
}

function getAllRefs(block, tagName) {
  var out = [];
  var re = new RegExp("<" + tagName + "(?:\\s+[^>]*)?ObjectRef=\"(\\d+)\"[^>]*/?>", "gi");
  var m;
  while ((m = re.exec(block)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function getAllTagBlocks(xml, tagName) {
  var out = [];
  var openRe = new RegExp("<" + tagName + "(?:\\s[^>]*)?>", "gi");
  var closeTag = "</" + tagName + ">";
  var match;
  while ((match = openRe.exec(xml)) !== null) {
    var start = match.index;
    var end = xml.indexOf(closeTag, openRe.lastIndex);
    if (end === -1) break;
    out.push(xml.slice(start, end + closeTag.length));
    openRe.lastIndex = end + closeTag.length;
  }
  return out;
}

function estimateMaxDepth(xml) {
  var depth = 0;
  var maxDepth = 0;
  var tagRe = /<\/?([A-Za-z_][\w:.-]*)(?:\s[^>]*)?(\/?)>/g;
  var m;
  while ((m = tagRe.exec(xml)) !== null) {
    var full = m[0];
    var isClose = full.charAt(1) === "/";
    var isSelf = m[2] === "/";
    if (isSelf) continue;
    if (isClose) {
      depth = Math.max(0, depth - 1);
    } else {
      depth++;
      if (depth > maxDepth) maxDepth = depth;
    }
  }
  return maxDepth;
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
    frames.push({
      ticks: ticks,
      timeSec: ticks / PREMIERE_TICKS_PER_SECOND,
      value: value,
      interpolation: isNaN(interp) ? 0 : interp
    });
  }
  return frames;
}

function indexObjectsById(xml) {
  var objects = {};
  var re = /<([A-Za-z_][\w]*)\s+ObjectID="(\d+)"[^>]*>/g;
  var match;
  while ((match = re.exec(xml)) !== null) {
    var tag = match[1];
    if (!RELEVANT_OBJECT_TAGS[tag]) continue;
    var id = match[2];
    var closeTag = "</" + tag + ">";
    var end = xml.indexOf(closeTag, re.lastIndex);
    if (end === -1) continue;
    objects[id] = {
      id: id,
      tag: tag,
      body: xml.slice(re.lastIndex, end)
    };
    re.lastIndex = end + closeTag.length;
  }
  return objects;
}

function parseObjectGraphPresets(xml, sourceLabel) {
  var objects = indexObjectsById(xml);
  var ids = Object.keys(objects);
  var results = [];

  for (var i = 0; i < ids.length; i++) {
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

    for (var f = 0; f < fpRefs.length; f++) {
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
        for (var p = 0; p < paramRefs.length; p++) {
          var pObj = objects[paramRefs[p]];
          if (!pObj) continue;
          if (pObj.tag === "ArbVideoComponentParam") {
            hasComplex = true;
            continue;
          }
          var pName = getTagText(pObj.body, "Name");
          if (!pName) continue;
          var startKf = getTagText(pObj.body, "StartKeyframe");
          var kfsRaw = getTagText(pObj.body, "Keyframes");
          var rawFrames = parseKeyframeString(kfsRaw);
          var keyframes = [];
          for (var j = 0; j < rawFrames.length; j++) {
            var kf = rawFrames[j];
            if (kf.interpolation === 5) hasBezier = true;
            var offsetIn = anchorIn > 0 ? Math.max(0, (kf.ticks - anchorIn) / PREMIERE_TICKS_PER_SECOND) : kf.timeSec;
            var offsetOut = anchorOut > 0 ? Math.max(0, (anchorOut - kf.ticks) / PREMIERE_TICKS_PER_SECOND) : Math.max(0, fpDurationSec - offsetIn);
            keyframes.push({
              ticks: kf.ticks,
              timeSec: kf.timeSec,
              offsetFromIn: offsetIn,
              offsetFromOut: offsetOut,
              normalizedRatio: fpDurationSec > 0 ? Math.min(1, Math.max(0, offsetIn / fpDurationSec)) : 0,
              value: kf.value,
              interpolation: kf.interpolation
            });
          }
          var staticVal = startKf ? (startKf.split(",")[1] || "") : getTagText(pObj.body, "CurrentValue");
          params.push({
            name: pName,
            value: parseParamValue(staticVal),
            keyframes: keyframes
          });
        }
      }

      if (/lumetri|mask/i.test(matchName) || /lumetri|mask/i.test(displayName)) {
        hasComplex = true;
      }

      components.push({
        mediaType: mediaType,
        matchName: matchName,
        displayName: displayName,
        params: params
      });
    }

    var compatibility = "full";
    var compatibilityNote = "Compatível via script (valores e keyframes lineares).";
    if (hasComplex) {
      compatibility = "template_recommended";
      compatibilityNote = "Contém Lumetri/Máscara ou parâmetro complexo: recomendado Clipe-Template (.prproj) para fidelidade total.";
    } else if (hasBezier) {
      compatibility = "partial_bezier";
      compatibilityNote = "Contém keyframes Bézier: aplicação via script entra linear.";
    }

    var mediaHint = components.length && components[0].mediaType === "audio" ? "audio" : "video";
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

function parseLegacyStandalonePresets(xmlInput, sourceLabel) {
  var presetBlocks = getAllTagBlocks(xmlInput, "FilterPreset");
  if (presetBlocks.length === 0) {
    throw new Error("Nenhum <FilterPreset> encontrado neste arquivo .prfpset.");
  }

  var results = [];
  for (var p = 0; p < presetBlocks.length; p++) {
    var block = presetBlocks[p];
    var name = getTagText(block, "Name") || ("Preset " + (p + 1));
    var description = getTagText(block, "Description") || "";
    var rawAnchor = getTagText(block, "AnchorType") || "0";
    var anchorMode = rawAnchor === "1" ? "anchor_in" : (rawAnchor === "2" ? "anchor_out" : "scale");

    var compBlocks = getAllTagBlocks(xmlInput, "VideoFilterComponent")
      .concat(getAllTagBlocks(xmlInput, "AudioFilterComponent"));

    var components = [];
    var hasLumetriOrMask = false;
    var hasBezier = false;

    for (var c = 0; c < compBlocks.length; c++) {
      var cb = compBlocks[c];
      var matchName = getTagText(cb, "MatchName");
      var displayName = getTagText(cb, "DisplayName") || matchName || ("Component " + (c + 1));
      var mediaType = cb.indexOf("<AudioFilterComponent") !== -1 ? "audio" : "video";

      if (/lumetri|mask/i.test(matchName)) {
        hasLumetriOrMask = true;
      }

      var paramBlocks = getAllTagBlocks(xmlInput, "VideoComponentParam")
        .concat(getAllTagBlocks(xmlInput, "AudioComponentParam"));
      var scopedParams = getAllTagBlocks(cb, "VideoComponentParam")
        .concat(getAllTagBlocks(cb, "AudioComponentParam"));
      var useParams = scopedParams.length > 0 ? scopedParams : (compBlocks.length === 1 ? paramBlocks : []);
      var params = [];

      for (var k = 0; k < useParams.length; k++) {
        var pb = useParams[k];
        var pName = getTagText(pb, "Name");
        if (!pName) continue;
        var startKf = getTagText(pb, "StartKeyframe");
        var kfsRaw = getTagText(pb, "Keyframes");
        var keyframes = parseKeyframeString(kfsRaw);
        for (var j = 0; j < keyframes.length; j++) {
          if (keyframes[j].interpolation === 5) hasBezier = true;
        }
        var staticVal = startKf ? (startKf.split(",")[1] || "") : getTagText(pb, "CurrentValue");
        params.push({
          name: pName,
          value: parseParamValue(staticVal),
          keyframes: keyframes
        });
      }

      components.push({
        mediaType: mediaType,
        matchName: matchName,
        displayName: displayName,
        params: params
      });
    }

    if (/lumetri|mask/i.test(block)) {
      hasLumetriOrMask = true;
    }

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
      id: "prfpset-" + Date.now() + "-" + p,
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

  // Only run full depth scan for smaller files; graph files are flat top-level objects
  if (byteLen < 2 * 1024 * 1024) {
    var depth = estimateMaxDepth(xmlInput);
    if (depth > maxDepth) {
      throw new Error("XML excede a profundidade máxima permitida (" + maxDepth + ").");
    }
  }

  // Real Premiere Pro 2024-2026 ObjectID/ObjectRef graph format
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
