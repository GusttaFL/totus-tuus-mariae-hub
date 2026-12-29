"use strict";

var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var prfpsetParser = require("./prfpset-parser");

var TICKS_PER_SECOND = prfpsetParser.PREMIERE_TICKS_PER_SECOND || 254016000000;
var START_KF_SENTINEL = "-91445760000000000";

var VIDEO_MEDIA_TYPE = "228cda18-3625-4d2d-951e-348879e4ed93";
var AUDIO_MEDIA_TYPE = "80b8e3d5-6dca-4195-aefb-cb5f407ab009";

var CLASS_IDS = {
  Tree: "177f2841-dd5b-43bd-9d9a-79e231bd47dd",
  BinTreeItem: "5e0f46fa-384f-4c09-bc53-0b8e2b7005b5",
  EffectBinItem: "5f513d71-0018-4405-a10b-bf5597f99960",
  TreeItem: "025f59ac-1f29-42c0-9897-ada1059bd547",
  FilterPresetItem: "e56c9ba0-91cb-4f21-9174-c1b52448c6c9",
  FilterPreset: "ee52a7d2-069e-47f7-aa30-e3e3286b65a3",
  VideoFilterComponent: "d10da199-beea-4dd1-b941-ed3a78766d50",
  AudioFilterComponent: "d77a90a0-6c9e-44bf-9b20-de8c21168fe1",
  PointComponentParam: "ca81d347-309b-44d2-acc7-1c572efb973c",
  VideoParamBool: "cc12343e-f113-4d3b-ae05-b287db77d461",
  VideoParamInt: "6e02e8bb-2569-46b2-8ab1-4ab11c43e9c8",
  VideoParamFloat: "fe47129e-6c94-4fc0-95d5-c056a517aaf3",
  AudioParamBool: "32657501-3aa4-445f-a49b-d09ecb9fa1ae",
  AudioParamFloat: "a714635e-a628-4b27-9d59-77eba47dbc1a"
};

var WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function escapeXml(str) {
  return String(str === undefined || str === null ? "" : str)
    .replace(/\0/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function generateUuid() {
  var buf = crypto.randomBytes(16);
  buf[6] = (buf[6] & 0x0f) | 0x40;
  buf[8] = (buf[8] & 0x3f) | 0x80;
  var hex = buf.toString("hex");
  return (
    hex.slice(0, 8) + "-" +
    hex.slice(8, 12) + "-" +
    hex.slice(12, 16) + "-" +
    hex.slice(16, 20) + "-" +
    hex.slice(20, 32)
  );
}

function sanitizePresetFileBase(name) {
  var s = String(name || "")
    .replace(/\0/g, "")
    .trim();
  try {
    if (typeof s.normalize === "function") {
      s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }
  } catch (_e) {}
  s = s
    .replace(/[^a-zA-Z0-9._ -]+/g, "_")
    .replace(/\.+/g, ".")
    .replace(/^[\s._-]+|[\s._-]+$/g, "")
    .slice(0, 64);
  if (!s || s === "." || s === ".." || WINDOWS_RESERVED_RE.test(s)) {
    return "Augustinus_Preset";
  }
  return s;
}

function formatFloatToken(n) {
  if (!isFinite(n)) return "0.";
  var s = String(n);
  if (s.indexOf(".") === -1 && s.indexOf("e") === -1 && s.indexOf("E") === -1) {
    return s + ".";
  }
  return s;
}

function detectParamKind(param, isAudio) {
  var val = param.value;
  if ((val === null || val === undefined) && Array.isArray(param.keyframes) && param.keyframes.length > 0) {
    val = param.keyframes[0].value;
  }
  if (val === null || val === undefined) return null;
  if (Array.isArray(val) && val.length === 2 && isFinite(Number(val[0])) && isFinite(Number(val[1]))) {
    return "point";
  }
  if (typeof val === "boolean") {
    return isAudio ? "audio_bool" : "video_bool";
  }
  if (typeof val === "number" && isFinite(val)) {
    if (isAudio) return "audio_float";
    var pName = String(param.name || "");
    if (/blend\s*mode|modo\s*de\s*mesclagem|dimensions|dimens|type|tipo|channel|canal/i.test(pName) && Math.floor(val) === val) {
      return "video_int";
    }
    return "video_float";
  }
  return null;
}

function formatParamValue(val, kind) {
  if (kind === "point") {
    return Number(val[0]) + ":" + Number(val[1]);
  }
  if (kind === "video_bool" || kind === "audio_bool") {
    return Boolean(val) ? "true" : "false";
  }
  if (kind === "video_int") {
    return String(Math.round(Number(val)));
  }
  return formatFloatToken(Number(val));
}

// Mesmo formato que o Premiere grava: tipo,0,velocidade entrada,influência entrada,velocidade saída,influência saída
function keyframeSuffix(kf) {
  var type = Number(kf.interpolation) === 5 || Number(kf.interpolation) === 4 ? Number(kf.interpolation) : 0;
  if (type !== 5) return "," + type + ",0,0,0,0,0";
  function num(v, fallback) { return typeof v === "number" && isFinite(v) ? v : fallback; }
  return ",5,0," + num(kf.inTangentY, 0) + "," + num(kf.inTangentX, 1 / 3) + "," + num(kf.outTangentY, 0) + "," + num(kf.outTangentX, 1 / 3);
}

// IDs que não seguem a ordem dos parâmetros (lidos dos presets gravados pelo próprio Premiere)
var PARAM_IDS = {
  "AE.ADBE Geometry2": [1, 2, 11, 3, 4, 5, 6, 7, 8, 9, 10, 12]
};

function buildParamXml(objectId, paramId, param, isAudio) {
  var kind = detectParamKind(param, isAudio);
  if (!kind) return null;

  var pName = String(param.name || "").replace(/\0/g, "").trim();
  if (!pName && !(kind === "video_bool" && typeof param.propIndex === "number")) return null;

  var rawKfs = Array.isArray(param.keyframes) ? param.keyframes : [];
  var validKfs = [];
  var maxOffsetSec = 0;
  for (var i = 0; i < rawKfs.length; i++) {
    var kf = rawKfs[i];
    if (!kf || kf.value === null || kf.value === undefined) continue;
    var offset = typeof kf.offsetFromIn === "number" && isFinite(kf.offsetFromIn)
      ? Math.max(0, kf.offsetFromIn)
      : (typeof kf.timeSec === "number" && isFinite(kf.timeSec) ? Math.max(0, kf.timeSec) : 0);
    // A duração inclui o espaço depois do último keyframe; sem isso o preset "escala" errado ao reaplicar
    var endSec = offset + (typeof kf.offsetFromOut === "number" && kf.offsetFromOut > 0 ? kf.offsetFromOut : 0);
    if (endSec > maxOffsetSec) maxOffsetSec = endSec;
    // AnchorInPoint é 0: o tempo tem de ser relativo ao início, nunca o kf.ticks absoluto do clipe original
    var ticks = Math.round(offset * TICKS_PER_SECOND);
    var formattedKfVal = formatParamValue(kf.value, kind);
    var suffix = keyframeSuffix(kf) + (kind === "point" ? ",5,4,0,0,0,0" : "");
    validKfs.push(ticks + "," + formattedKfVal + suffix);
  }

  var staticValSource = (param.value !== null && param.value !== undefined)
    ? param.value
    : (rawKfs.length > 0 ? rawKfs[0].value : 0);
  var startVal = formatParamValue(staticValSource, kind);
  var isTV = validKfs.length > 0;
  var kfStr = validKfs.length > 0 ? (validKfs.join(";") + ";") : "";

  var tagName = isAudio ? "AudioComponentParam" : (kind === "point" ? "PointComponentParam" : "VideoComponentParam");
  var classId = CLASS_IDS.VideoParamFloat;
  var ctrlTypeXml = "";
  var extraBounds = "";
  var curVal = "0.";
  var startSuffix = ",0,0,0,0,0,0";

  if (kind === "point") {
    classId = CLASS_IDS.PointComponentParam;
    ctrlTypeXml = "\t\t<ParameterControlType>6</ParameterControlType>\n";
    curVal = "0,0";
    startSuffix = ",0,0,0,0,0,0,5,4,0,0,0,0";
  } else if (kind === "video_bool") {
    classId = CLASS_IDS.VideoParamBool;
    ctrlTypeXml = "\t\t<ParameterControlType>4</ParameterControlType>\n";
    curVal = startVal;
  } else if (kind === "video_int") {
    classId = CLASS_IDS.VideoParamInt;
    ctrlTypeXml = "\t\t<ParameterControlType>7</ParameterControlType>\n";
    curVal = startVal;
  } else if (kind === "video_float") {
    classId = CLASS_IDS.VideoParamFloat;
    ctrlTypeXml = "\t\t<ParameterControlType>2</ParameterControlType>\n";
    extraBounds =
      "\t\t<LowerUIBound>-200.</LowerUIBound>\n" +
      "\t\t<UpperUIBound>200.</UpperUIBound>\n" +
      "\t\t<LowerBound>-30000.</LowerBound>\n" +
      "\t\t<UpperBound>30000.</UpperBound>\n";
  } else if (kind === "audio_bool") {
    classId = CLASS_IDS.AudioParamBool;
    curVal = startVal;
  } else {
    classId = CLASS_IDS.AudioParamFloat;
  }

  var xml =
    "\t<" + tagName + " ObjectID=\"" + objectId + "\" ClassID=\"" + classId + "\" Version=\"10\">\n";
  if (kind === "point") {
    xml = "\t<PointComponentParam ObjectID=\"" + objectId + "\" ClassID=\"" + classId + "\" Version=\"4\">\n";
  }
  xml +=
    "\t\t<Name>" + escapeXml(pName) + "</Name>\n" +
    "\t\t<Node Version=\"1\">\n" +
    "\t\t</Node>\n" +
    ctrlTypeXml +
    "\t\t<Keyframes>" + escapeXml(kfStr) + "</Keyframes>\n" +
    "\t\t<ParameterID>" + paramId + "</ParameterID>\n" +
    "\t\t<UnitsString></UnitsString>\n" +
    "\t\t<UIBypassed>false</UIBypassed>\n" +
    "\t\t<IsTimeVarying>" + (isTV ? "true" : "false") + "</IsTimeVarying>\n" +
    "\t\t<IsLocked>false</IsLocked>\n" +
    "\t\t<DiscontinuousInterpolate>false</DiscontinuousInterpolate>\n" +
    "\t\t<StartKeyframe>" + START_KF_SENTINEL + "," + escapeXml(startVal) + startSuffix + "</StartKeyframe>\n" +
    "\t\t<CurrentValue>" + escapeXml(curVal) + "</CurrentValue>\n" +
    extraBounds +
    "\t</" + tagName + ">\n";

  return { xml: xml, maxOffsetSec: maxOffsetSec };
}

function isUnsupportedGraphicComponent(comp) {
  var m = String((comp && comp.matchName) || "");
  var d = String((comp && comp.displayName) || "");
  return /^AE\.ADBE Text$/i.test(m) || /^Graphic$/i.test(d) || /^AE\.ADBE Shape$/i.test(m);
}

function anchorModeToTypeInt(anchorMode) {
  if (anchorMode === "anchor_in") return "1";
  if (anchorMode === "anchor_out") return "2";
  return "0";
}

function buildPresetXmlFragment(preset, startObjectId, opts) {
  var o = opts || {};
  if (!preset || typeof preset !== "object") {
    throw new Error("Preset inválido para exportação .prfpset.");
  }
  var presetName = String(preset.name || "").replace(/\0/g, "").trim();
  if (!presetName) {
    throw new Error("O preset precisa ter um nome para exportar em .prfpset.");
  }
  var components = Array.isArray(preset.components) ? preset.components : [];
  if (!components.length) {
    throw new Error("Preset sem componentes exportáveis.");
  }

  var nextId = typeof startObjectId === "number" && startObjectId >= 1 ? Math.floor(startObjectId) : 5;
  var treeItemId = nextId++;
  var filterPresetItemId = nextId++;
  var uid = (o.uid && /^[0-9a-f-]{16,64}$/i.test(o.uid)) ? o.uid : generateUuid();
  var anchorType = anchorModeToTypeInt(preset.anchorMode);

  var fpIds = [];
  var blocksXml = "";
  var warnings = [];

  // De trás para a frente: o Premiere guarda os efeitos na ordem inversa à do clipe
  for (var ci = components.length - 1; ci >= 0; ci--) {
    var comp = components[ci];
    if (!comp || typeof comp !== "object") continue;
    var matchName = String(comp.matchName || "").replace(/\0/g, "").trim();
    var displayName = String(comp.displayName || matchName).replace(/\0/g, "").trim();
    if (!matchName) continue;

    if (isUnsupportedGraphicComponent(comp)) {
      warnings.push("Componente '" + (displayName || matchName) + "' ignorado (camada de Texto/Graphic deve ser salva como Macro de Camada Exata).");
      continue;
    }

    var isAudio = comp.mediaType === "audio";
    var rawParams = Array.isArray(comp.params) ? comp.params : [];
    var paramRefs = [];
    var nextParamIndex = 0;
    var paramBlocks = "";
    var maxOffsetSec = 0;

    for (var pi = 0; pi < rawParams.length; pi++) {
      var p = rawParams[pi];
      if (!p || typeof p !== "object") continue;
      var pId = nextId;
      // Posição e ID originais: numerar de novo desloca os valores quando um parâmetro fica de fora
      var hasIndex = typeof p.propIndex === "number" && p.propIndex >= nextParamIndex;
      var pIndex = hasIndex ? p.propIndex : nextParamIndex;
      var idMap = PARAM_IDS[matchName];
      var paramId = p.paramId || (hasIndex && idMap && idMap[pIndex]) || (pIndex + 1);
      var builtParam = buildParamXml(pId, paramId, p, isAudio);
      if (!builtParam) {
        if (p.name) {
          warnings.push("Parâmetro '" + p.name + "' em '" + displayName + "' não exportado (valor não numérico/complexo).");
        }
        continue;
      }
      nextId++;
      if (builtParam.maxOffsetSec > maxOffsetSec) maxOffsetSec = builtParam.maxOffsetSec;
      paramRefs.push("\t\t\t\t<Param Index=\"" + pIndex + "\" ObjectRef=\"" + pId + "\"/>\n");
      nextParamIndex = pIndex + 1;
      paramBlocks += builtParam.xml;
    }

    var fpId = nextId++;
    var compId = nextId++;
    fpIds.push(fpId);

    var durationSec = maxOffsetSec > 0 ? maxOffsetSec : (typeof preset.durationSec === "number" && preset.durationSec > 0 ? preset.durationSec : 1);
    var anchorOutTicks = Math.round(durationSec * TICKS_PER_SECOND);
    var mediaGuid = isAudio ? AUDIO_MEDIA_TYPE : VIDEO_MEDIA_TYPE;

    blocksXml +=
      "\t<FilterPreset ObjectID=\"" + fpId + "\" ClassID=\"" + CLASS_IDS.FilterPreset + "\" Version=\"3\">\n" +
      "\t\t<Component ObjectRef=\"" + compId + "\"/>\n" +
      "\t\t<MediaType>" + mediaGuid + "</MediaType>\n" +
      "\t\t<Node Version=\"1\">\n" +
      "\t\t</Node>\n" +
      "\t\t<Description>" + escapeXml(preset.description || "Exportado pelo Augustinus (Totus Tuus Mariae HUB)") + "</Description>\n" +
      "\t\t<Type>" + anchorType + "</Type>\n" +
      "\t\t<FilterMatchName>" + escapeXml(matchName) + "</FilterMatchName>\n" +
      "\t\t<AnchorInPoint>0</AnchorInPoint>\n" +
      "\t\t<AnchorOutPoint>" + anchorOutTicks + "</AnchorOutPoint>\n" +
      "\t\t<Speed>1.</Speed>\n" +
      "\t\t<TransitionDuration>0</TransitionDuration>\n" +
      "\t</FilterPreset>\n";

    if (isAudio) {
      blocksXml +=
        "\t<AudioFilterComponent ObjectID=\"" + compId + "\" ClassID=\"" + CLASS_IDS.AudioFilterComponent + "\" Version=\"4\">\n" +
        "\t\t<FilterPreset>0</FilterPreset>\n" +
        "\t\t<FilterMatchName>" + escapeXml(matchName) + "</FilterMatchName>\n" +
        "\t\t<FilterIndex>-1</FilterIndex>\n" +
        "\t\t<Component Version=\"7\">\n" +
        "\t\t\t<Node Version=\"1\">\n" +
        "\t\t\t</Node>\n" +
        "\t\t\t<DisplayName>" + escapeXml(displayName) + "</DisplayName>\n" +
        "\t\t\t<Params Version=\"1\">\n" +
        paramRefs.join("") +
        "\t\t\t</Params>\n" +
        "\t\t\t<InstanceName>" + escapeXml(presetName) + "</InstanceName>\n" +
        "\t\t</Component>\n" +
        "\t\t<MatchName>" + escapeXml(matchName) + "</MatchName>\n" +
        "\t</AudioFilterComponent>\n";
    } else {
      blocksXml +=
        "\t<VideoFilterComponent ObjectID=\"" + compId + "\" ClassID=\"" + CLASS_IDS.VideoFilterComponent + "\" Version=\"9\">\n" +
        "\t\t<Component Version=\"7\">\n" +
        "\t\t\t<Node Version=\"1\">\n" +
        "\t\t\t</Node>\n" +
        "\t\t\t<DisplayName>" + escapeXml(displayName) + "</DisplayName>\n" +
        "\t\t\t<Params Version=\"1\">\n" +
        paramRefs.join("") +
        "\t\t\t</Params>\n" +
        "\t\t\t<InstanceName>" + escapeXml(presetName) + "</InstanceName>\n" +
        "\t\t</Component>\n" +
        "\t\t<MatchName>" + escapeXml(matchName) + "</MatchName>\n" +
        "\t\t<VideoFilterType>2</VideoFilterType>\n" +
        "\t</VideoFilterComponent>\n";
    }

    blocksXml += paramBlocks;
  }

  if (fpIds.length === 0) {
    throw new Error("Nenhum efeito compatível com .prfpset encontrado (camadas de Texto devem ser salvas como Macro de Camada Exata).");
  }

  var fpRefsXml = "";
  for (var fi = 0; fi < fpIds.length; fi++) {
    fpRefsXml += "\t\t\t<FilterPreset Index=\"" + fi + "\" ObjectRef=\"" + fpIds[fi] + "\"/>\n";
  }

  var headerXml =
    "\t<TreeItem ObjectID=\"" + treeItemId + "\" ClassID=\"" + CLASS_IDS.TreeItem + "\" Version=\"3\">\n" +
    "\t\t<TreeItemBase Version=\"4\">\n" +
    "\t\t\t<Name>" + escapeXml(presetName) + "</Name>\n" +
    "\t\t\t<Node Version=\"1\">\n" +
    "\t\t\t\t<Properties Version=\"1\">\n" +
    "\t\t\t\t\t<MZ.EffectPresets.PresetUID>" + uid + "</MZ.EffectPresets.PresetUID>\n" +
    "\t\t\t\t</Properties>\n" +
    "\t\t\t</Node>\n" +
    "\t\t\t<Data ObjectRef=\"" + filterPresetItemId + "\"/>\n" +
    "\t\t\t<Locked>false</Locked>\n" +
    "\t\t</TreeItemBase>\n" +
    "\t</TreeItem>\n" +
    "\t<FilterPresetItem ObjectID=\"" + filterPresetItemId + "\" ClassID=\"" + CLASS_IDS.FilterPresetItem + "\" Version=\"2\">\n" +
    "\t\t<EffectItem Version=\"1\">\n" +
    "\t\t\t<EffectFlavor>5</EffectFlavor>\n" +
    "\t\t\t<EffectIsShorcut>false</EffectIsShorcut>\n" +
    "\t\t</EffectItem>\n" +
    "\t\t<FilterPresets Version=\"1\">\n" +
    fpRefsXml +
    "\t\t</FilterPresets>\n" +
    "\t</FilterPresetItem>\n";

  return {
    treeItemId: treeItemId,
    nextObjectId: nextId,
    uid: uid,
    xml: headerXml + blocksXml,
    warnings: warnings
  };
}

function buildStandalonePrfpsetXml(preset, opts) {
  var frag = buildPresetXmlFragment(preset, 5, opts);
  var xml =
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" +
    "<PremiereData Version=\"3\">\n" +
    "\t<Tree ObjectRef=\"1\"/>\n" +
    "\t<Tree ObjectID=\"1\" ClassID=\"" + CLASS_IDS.Tree + "\" Version=\"1\">\n" +
    "\t\t<Node Version=\"1\">\n" +
    "\t\t</Node>\n" +
    "\t\t<RootBin ObjectRef=\"2\"/>\n" +
    "\t</Tree>\n" +
    "\t<BinTreeItem ObjectID=\"2\" ClassID=\"" + CLASS_IDS.BinTreeItem + "\" Version=\"4\">\n" +
    "\t\t<TreeItemBase Version=\"4\">\n" +
    "\t\t\t<Name>Root</Name>\n" +
    "\t\t\t<Node Version=\"1\">\n" +
    "\t\t\t</Node>\n" +
    "\t\t\t<Locked>false</Locked>\n" +
    "\t\t</TreeItemBase>\n" +
    "\t\t<Items Version=\"1\">\n" +
    "\t\t\t<Item Index=\"0\" ObjectRef=\"3\"/>\n" +
    "\t\t</Items>\n" +
    "\t\t<Expanded>true</Expanded>\n" +
    "\t\t<Sorted>false</Sorted>\n" +
    "\t</BinTreeItem>\n" +
    "\t<BinTreeItem ObjectID=\"3\" ClassID=\"" + CLASS_IDS.BinTreeItem + "\" Version=\"4\">\n" +
    "\t\t<TreeItemBase Version=\"4\">\n" +
    "\t\t\t<Name>Presets</Name>\n" +
    "\t\t\t<Node Version=\"1\">\n" +
    "\t\t\t\t<Properties Version=\"1\">\n" +
    "\t\t\t\t\t<HandlerEffects.EffectItemTree.PresetsBin>1</HandlerEffects.EffectItemTree.PresetsBin>\n" +
    "\t\t\t\t</Properties>\n" +
    "\t\t\t</Node>\n" +
    "\t\t\t<Data ObjectRef=\"4\"/>\n" +
    "\t\t\t<Locked>false</Locked>\n" +
    "\t\t</TreeItemBase>\n" +
    "\t\t<Items Version=\"1\">\n" +
    "\t\t\t<Item Index=\"0\" ObjectRef=\"" + frag.treeItemId + "\"/>\n" +
    "\t\t</Items>\n" +
    "\t\t<Expanded>true</Expanded>\n" +
    "\t\t<Sorted>true</Sorted>\n" +
    "\t</BinTreeItem>\n" +
    "\t<EffectBinItem ObjectID=\"4\" ClassID=\"" + CLASS_IDS.EffectBinItem + "\" Version=\"1\">\n" +
    "\t\t<Flavor>1</Flavor>\n" +
    "\t</EffectBinItem>\n" +
    frag.xml +
    "</PremiereData>\n";

  // Round-trip safety check using the hardened linear parser
  var verified = prfpsetParser.parsePrfpset(xml, { source: "augustinus_export" });
  if (!verified || verified.length === 0) {
    throw new Error("Validação interna do XML .prfpset falhou.");
  }

  return { xml: xml, uid: frag.uid, warnings: frag.warnings };
}

// Strictly linear O(N) max ObjectID scanner
function findMaxObjectId(xml) {
  var maxId = 4;
  var needle = "ObjectID=\"";
  var pos = 0;
  while (pos < xml.length) {
    var idx = xml.indexOf(needle, pos);
    if (idx === -1) break;
    var start = idx + needle.length;
    var end = xml.indexOf("\"", start);
    if (end === -1) break;
    var valStr = xml.slice(start, end);
    if (/^\d+$/.test(valStr)) {
      var n = Number(valStr);
      if (n > maxId) maxId = n;
    }
    pos = end + 1;
  }
  return maxId;
}

// Strictly linear O(N) finder for the Presets BinTreeItem block
function findPresetsBinRange(xml) {
  var marker = "<HandlerEffects.EffectItemTree.PresetsBin>1</HandlerEffects.EffectItemTree.PresetsBin>";
  var mIdx = xml.indexOf(marker);
  if (mIdx === -1) return null;
  var start = xml.lastIndexOf("<BinTreeItem ", mIdx);
  if (start === -1) return null;
  var closeTag = "</BinTreeItem>";
  var end = xml.indexOf(closeTag, mIdx);
  if (end === -1) return null;
  return { start: start, end: end + closeTag.length };
}

function findNextItemIndex(binXml) {
  var maxIdx = -1;
  var needle = "<Item Index=\"";
  var pos = 0;
  while (pos < binXml.length) {
    var idx = binXml.indexOf(needle, pos);
    if (idx === -1) break;
    var start = idx + needle.length;
    var end = binXml.indexOf("\"", start);
    if (end === -1) break;
    var raw = binXml.slice(start, end);
    if (/^\d+$/.test(raw)) {
      var n = Number(raw);
      if (n > maxIdx) maxIdx = n;
    }
    pos = end + 1;
  }
  return maxIdx + 1;
}

function injectPresetsIntoXml(existingXml, presetsList) {
  if (typeof existingXml !== "string" || !existingXml.trim()) {
    throw new Error("XML de destino .prfpset vazio.");
  }
  if (!Array.isArray(presetsList) || presetsList.length === 0) {
    return { xml: existingXml, injectedCount: 0, skippedCount: 0, warnings: [] };
  }

  var existingParsed = [];
  try {
    existingParsed = prfpsetParser.parsePrfpset(existingXml, { source: "premiere_user" });
  } catch (_e) {}

  var existingNames = {};
  for (var ei = 0; ei < existingParsed.length; ei++) {
    existingNames[String(existingParsed[ei].name || "").toLowerCase()] = true;
  }

  var binRange = findPresetsBinRange(existingXml);
  if (!binRange) {
    throw new Error("Bin de Presets (<HandlerEffects.EffectItemTree.PresetsBin>1</HandlerEffects.EffectItemTree.PresetsBin>) não encontrada no arquivo do Premiere.");
  }
  var rootCloseIdx = existingXml.lastIndexOf("</PremiereData>");
  if (rootCloseIdx === -1) {
    throw new Error("Tag de fechamento </PremiereData> não encontrada.");
  }

  var binXml = existingXml.slice(binRange.start, binRange.end);
  var nextItemIdx = findNextItemIndex(binXml);
  var nextObjId = findMaxObjectId(existingXml) + 1;

  var newItemLines = "";
  var newBlocksXml = "";
  var injectedCount = 0;
  var skippedCount = 0;
  var warnings = [];

  for (var i = 0; i < presetsList.length; i++) {
    var preset = presetsList[i];
    if (!preset || typeof preset !== "object") continue;
    var pUid = preset.uid && /^[0-9a-f-]{16,64}$/i.test(preset.uid) ? preset.uid : "";
    var nameLow = String(preset.name || "").trim().toLowerCase();
    if ((pUid && existingXml.indexOf("<MZ.EffectPresets.PresetUID>" + pUid + "</MZ.EffectPresets.PresetUID>") !== -1) || (nameLow && existingNames[nameLow])) {
      skippedCount++;
      continue;
    }
    var frag = buildPresetXmlFragment(preset, nextObjId, { uid: pUid || undefined });
    nextObjId = frag.nextObjectId;
    newItemLines += "\t\t\t<Item Index=\"" + nextItemIdx + "\" ObjectRef=\"" + frag.treeItemId + "\"/>\n";
    nextItemIdx++;
    newBlocksXml += frag.xml;
    injectedCount++;
    if (nameLow) existingNames[nameLow] = true;
    warnings = warnings.concat(frag.warnings || []);
  }

  if (injectedCount === 0) {
    return { xml: existingXml, injectedCount: 0, skippedCount: skippedCount, warnings: warnings };
  }

  // Insert new <Item .../> entries inside the Presets bin <Items> element
  var updatedBinXml = binXml;
  var itemsClose = binXml.lastIndexOf("</Items>");
  if (itemsClose !== -1) {
    updatedBinXml = binXml.slice(0, itemsClose) + newItemLines + binXml.slice(itemsClose);
  } else {
    var itemsSelfClose = binXml.indexOf("<Items Version=\"1\"/>");
    if (itemsSelfClose !== -1) {
      updatedBinXml = binXml.slice(0, itemsSelfClose) + "<Items Version=\"1\">\n" + newItemLines + "\t\t</Items>" + binXml.slice(itemsSelfClose + "<Items Version=\"1\"/>".length);
    } else {
      var binClose = binXml.lastIndexOf("</BinTreeItem>");
      updatedBinXml = binXml.slice(0, binClose) + "\t\t<Items Version=\"1\">\n" + newItemLines + "\t\t</Items>\n\t" + binXml.slice(binClose);
    }
  }

  // Build final XML safely (binRange comes before rootCloseIdx)
  var outXml =
    existingXml.slice(0, binRange.start) +
    updatedBinXml +
    existingXml.slice(binRange.end, rootCloseIdx) +
    newBlocksXml +
    existingXml.slice(rootCloseIdx);

  // Round-trip verify combined XML before touching disk
  prfpsetParser.parsePrfpset(outXml, { source: "premiere_user" });

  return {
    xml: outXml,
    injectedCount: injectedCount,
    skippedCount: skippedCount,
    warnings: warnings
  };
}

function injectPresetsIntoPremiereFile(targetPath, presetsList) {
  if (!targetPath || !fs.existsSync(targetPath)) {
    throw new Error("Arquivo de presets do Premiere não encontrado: " + String(targetPath || ""));
  }
  var existingXml = fs.readFileSync(targetPath, "utf8");
  var res = injectPresetsIntoXml(existingXml, presetsList);
  if (res.injectedCount === 0) {
    return {
      ok: true,
      injectedCount: 0,
      skippedCount: res.skippedCount,
      backupPath: "",
      warnings: res.warnings
    };
  }
  var backupPath = targetPath + ".augustinus.bak";
  var tmpPath = targetPath + ".augustinus.tmp";
  fs.copyFileSync(targetPath, backupPath);
  fs.writeFileSync(tmpPath, res.xml, "utf8");
  fs.renameSync(tmpPath, targetPath);
  return {
    ok: true,
    injectedCount: res.injectedCount,
    skippedCount: res.skippedCount,
    backupPath: backupPath,
    warnings: res.warnings
  };
}

module.exports = {
  escapeXml: escapeXml,
  sanitizePresetFileBase: sanitizePresetFileBase,
  generateUuid: generateUuid,
  buildPresetXmlFragment: buildPresetXmlFragment,
  buildStandalonePrfpsetXml: buildStandalonePrfpsetXml,
  injectPresetsIntoXml: injectPresetsIntoXml,
  injectPresetsIntoPremiereFile: injectPresetsIntoPremiereFile
};
