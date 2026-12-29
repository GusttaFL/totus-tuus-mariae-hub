(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.AquinasPrfpsetExporter = api;
  }
  if (typeof window !== "undefined") {
    window.AquinasPrfpsetExporter = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var TICKS_PER_SEC = 254016000000;
  var DEFAULT_TANGENT_X = 0.16666666666666666;
  var SENTINEL_START_TICKS = "-91445760000000000";
  var MEDIA_TYPE_VIDEO = "228cda18-3625-4d2d-951e-348879e4ed93";

  var RESERVED_WIN_NAMES = {
    CON: true, PRN: true, AUX: true, NUL: true,
    COM1: true, COM2: true, COM3: true, COM4: true, COM5: true, COM6: true, COM7: true, COM8: true, COM9: true,
    LPT1: true, LPT2: true, LPT3: true, LPT4: true, LPT5: true, LPT6: true, LPT7: true, LPT8: true, LPT9: true
  };

  var ANCHOR_MODES = {
    scale: 0,
    anchor_in: 1,
    anchor_out: 2
  };

  // Verified Premiere Pro 26.0 intrinsic Component & Param ClassIDs
  var PROPERTY_SPECS = {
    scale: {
      key: "scale",
      label: "Movimento → Escala",
      compMatchName: "AE.ADBE Motion",
      compDisplayName: "Motion",
      privateData: "AQA=",
      paramTag: "VideoComponentParam",
      paramClassId: "fe47129e-6c94-4fc0-95d5-c056a517aaf3",
      paramVersion: "10",
      paramName: "Scale",
      paramControlType: 2,
      paramId: 2,
      isPoint: false,
      lowerBound: 0,
      upperBound: 10000,
      upperUIBound: 200,
      defaultStart: 100,
      defaultEnd: 120
    },
    rotation: {
      key: "rotation",
      label: "Movimento → Rotação",
      compMatchName: "AE.ADBE Motion",
      compDisplayName: "Motion",
      privateData: "AQA=",
      paramTag: "VideoComponentParam",
      paramClassId: "fe47129e-6c94-4fc0-95d5-c056a517aaf3",
      paramVersion: "10",
      paramName: "Rotation",
      paramControlType: 3,
      paramId: 5,
      isPoint: false,
      lowerBound: -32768,
      upperBound: 32767,
      upperUIBound: null,
      defaultStart: 0,
      defaultEnd: 90
    },
    position: {
      key: "position",
      label: "Movimento → Posição",
      compMatchName: "AE.ADBE Motion",
      compDisplayName: "Motion",
      privateData: "AQA=",
      paramTag: "PointComponentParam",
      paramClassId: "ca81d347-309b-44d2-acc7-1c572efb973c",
      paramVersion: "4",
      paramName: "Position",
      paramControlType: 6,
      paramId: 1,
      isPoint: true,
      lowerBound: -10,
      upperBound: 10,
      upperUIBound: null,
      defaultStart: [0.5, 0.5],
      defaultEnd: [0.5, 0.35]
    },
    opacity: {
      key: "opacity",
      label: "Opacidade",
      compMatchName: "AE.ADBE Opacity",
      compDisplayName: "Opacity",
      privateData: null,
      paramTag: "VideoComponentParam",
      paramClassId: "fe47129e-6c94-4fc0-95d5-c056a517aaf3",
      paramVersion: "10",
      paramName: "Opacity",
      paramControlType: 2,
      paramId: 1,
      isPoint: false,
      lowerBound: 0,
      upperBound: 100,
      upperUIBound: null,
      defaultStart: 0,
      defaultEnd: 100
    }
  };

  function hasProtoKey(obj) {
    return (
      Object.prototype.hasOwnProperty.call(obj, "__proto__") ||
      Object.prototype.hasOwnProperty.call(obj, "constructor") ||
      Object.prototype.hasOwnProperty.call(obj, "prototype")
    );
  }

  function isFiniteNum(v) {
    return typeof v === "number" && isFinite(v) && !isNaN(v);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function round6(v) {
    return Math.round(v * 1000000) / 1000000;
  }

  function fmtNum(v) {
    var n = round6(v);
    if (Math.abs(n) < 1e-10) n = 0;
    return Number.isInteger(n) ? (String(n) + ".") : String(n);
  }

  function escapeXml(raw) {
    return String(raw === undefined || raw === null ? "" : raw)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function generateUuidV4() {
    var hex = "0123456789abcdef";
    var parts = [8, 4, 4, 4, 12];
    var out = [];
    for (var p = 0; p < parts.length; p++) {
      var seg = "";
      for (var i = 0; i < parts[p]; i++) {
        var r = Math.floor(Math.random() * 16);
        if (p === 2 && i === 0) seg += "4";
        else if (p === 3 && i === 0) seg += hex.charAt((r & 3) | 8);
        else seg += hex.charAt(r);
      }
      out.push(seg);
    }
    return out.join("-");
  }

  function sanitizePresetName(raw) {
    if (typeof raw !== "string") return { ok: false, error: "Nome do preset deve ser texto." };
    if (raw.indexOf("\0") !== -1) return { ok: false, error: "Nome contém byte nulo inválido." };
    if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(raw)) {
      return { ok: false, error: "Nome contém diretiva XML não permitida." };
    }
    var cleaned = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
    if (!cleaned) return { ok: false, error: "Informe um nome para o preset." };
    return { ok: true, value: cleaned.slice(0, 64) };
  }

  function sanitizePrfpsetFileName(rawName) {
    var s = String(rawName === undefined || rawName === null ? "" : rawName);
    s = s.replace(/[\x00-\x1f\x7f]/g, "");
    s = s.replace(/^.*[\\\/]/, "");
    s = s.replace(/\.\./g, "_");
    s = s.replace(/\.prfpset$/i, "");
    s = s.replace(/[^a-zA-Z0-9._-]+/g, "_");
    s = s.replace(/^[._-]+|[._-]+$/g, "");
    if (!s || s.length === 0) s = "aquinas-ease";
    if (RESERVED_WIN_NAMES[s.toUpperCase()]) s = "preset_" + s;
    return s.slice(0, 64) + ".prfpset";
  }

  function parseAndValidateValue(raw, spec, label) {
    if (spec.isPoint) {
      var arr = raw;
      if (!Array.isArray(arr) || arr.length !== 2) {
        return { ok: false, error: label + " da posição deve ser um par [x, y]." };
      }
      var x = Number(arr[0]);
      var y = Number(arr[1]);
      if (!isFiniteNum(x) || !isFiniteNum(y)) {
        return { ok: false, error: label + " da posição deve conter números finitos." };
      }
      return {
        ok: true,
        value: [
          round6(clamp(x, spec.lowerBound, spec.upperBound)),
          round6(clamp(y, spec.lowerBound, spec.upperBound))
        ]
      };
    }
    var num = Number(raw);
    if (!isFiniteNum(num)) {
      return { ok: false, error: label + " deve ser um número finito." };
    }
    if (num < spec.lowerBound || num > spec.upperBound) {
      return { ok: false, error: label + " fora do intervalo permitido (" + spec.lowerBound + " a " + spec.upperBound + ")." };
    }
    return { ok: true, value: round6(num) };
  }

  /** Alça no formato do Premiere: velocidade (valor por segundo), não altura. Inteiro vira quase-inteiro para não ser lido errado. */
  function fmtVelocity(heightFraction, delta, influence, durTicks) {
    var v = (heightFraction * delta) / (influence * (durTicks / TICKS_PER_SEC));
    if (Math.abs(v) < 1e-10) return "0.";
    if (Number.isInteger(v)) v += v > 0 ? 1e-8 : -1e-8;
    return Math.abs(v) < 1e-6 ? v.toFixed(15) : String(Number(v.toPrecision(15)));
  }

  function buildScalarBezierKeyframesString(startVal, endVal, durTicks, curve, interpMode) {
    if (interpMode === "hold") {
      return (
        "0," + fmtNum(startVal) + ",4,0,0,0,0,0;" +
        durTicks + "," + fmtNum(endVal) + ",4,0,0,0,0,0;"
      );
    }
    if (!curve || curve.type === "linear" || interpMode === "linear") {
      return (
        "0," + fmtNum(startVal) + ",0,0,0,0,0,0;" +
        durTicks + "," + fmtNum(endVal) + ",0,0,0,0,0,0;"
      );
    }
    var dV = endVal - startVal;
    var outX = clamp(curve.x1, 0.001, 1);
    var outVel = fmtVelocity(curve.y1, dV, outX, durTicks);
    var inX = clamp(1 - curve.x2, 0.001, 1);
    var inVel = fmtVelocity(1 - curve.y2, dV, inX, durTicks);
    return (
      "0," + fmtNum(startVal) + ",5,0,0," + DEFAULT_TANGENT_X + "," + outVel + "," + fmtNum(outX) + ";" +
      durTicks + "," + fmtNum(endVal) + ",5,0," + inVel + "," + fmtNum(inX) + ",0," + DEFAULT_TANGENT_X + ";"
    );
  }

  function buildPointBezierKeyframesString(startPt, endPt, durTicks, curve, interpMode) {
    var sStr = round6(startPt[0]) + ":" + round6(startPt[1]);
    var eStr = round6(endPt[0]) + ":" + round6(endPt[1]);
    if (interpMode === "hold") {
      return (
        "0," + sStr + ",4,0,0,0,0,0,5,4,0,0,0,0;" +
        durTicks + "," + eStr + ",4,0,0,0,0,0,5,4,0,0,0,0;"
      );
    }
    if (!curve || curve.type === "linear" || interpMode === "linear") {
      return (
        "0," + sStr + ",0,0,0,0,0,0,5,4,0,0,0,0;" +
        durTicks + "," + eStr + ",0,0,0,0,0,0,5,4,0,0,0,0;"
      );
    }
    var outX = clamp(curve.x1, 0.001, 1);
    var inX = clamp(1 - curve.x2, 0.001, 1);
    var dx = endPt[0] - startPt[0];
    var dy = endPt[1] - startPt[1];
    var dist = Math.sqrt(dx * dx + dy * dy);
    var outVel = fmtVelocity(curve.y1, dist, outX, durTicks);
    var inVel = fmtVelocity(1 - curve.y2, dist, inX, durTicks);
    return (
      "0," + sStr + ",5,0,0," + DEFAULT_TANGENT_X + "," + outVel + "," + fmtNum(outX) + ",5,4,0,0,0,0;" +
      durTicks + "," + eStr + ",5,0," + inVel + "," + fmtNum(inX) + ",0," + DEFAULT_TANGENT_X + ",5,4,0,0,0,0;"
    );
  }

  function buildBakedKeyframesString(bakedKeys, isPoint) {
    var segs = [];
    for (var i = 0; i < bakedKeys.length; i++) {
      var k = bakedKeys[i];
      var ticks = Math.max(0, Math.round(Number(k.timeSec) * TICKS_PER_SEC));
      if (isPoint && Array.isArray(k.value)) {
        segs.push(ticks + "," + round6(k.value[0]) + ":" + round6(k.value[1]) + ",0,0,0,0,0,0,5,4,0,0,0,0;");
      } else {
        segs.push(ticks + "," + fmtNum(Number(k.value)) + ",0,0,0,0,0,0;");
      }
    }
    return segs.join("");
  }

  function buildParamXml(objId, spec, kfString, startVal, extra) {
    var startStr = spec.isPoint
      ? (SENTINEL_START_TICKS + "," + round6(startVal[0]) + ":" + round6(startVal[1]) + ",0,0,0,0,0,0,5,4,0,0,0,0")
      : (SENTINEL_START_TICKS + "," + fmtNum(startVal) + ",0,0,0,0,0,0");
    var curValStr = spec.isPoint ? "0,0" : fmtNum(startVal);
    var lines = [
      "\t<" + spec.paramTag + " ObjectID=\"" + objId + "\" ClassID=\"" + spec.paramClassId + "\" Version=\"" + spec.paramVersion + "\">",
      "\t\t<Name>" + escapeXml(spec.paramName) + "</Name>",
      "\t\t<Node Version=\"1\">",
      "\t\t</Node>",
      "\t\t<ParameterControlType>" + spec.paramControlType + "</ParameterControlType>",
      "\t\t<Keyframes>" + kfString + "</Keyframes>"
    ];
    if (spec.upperUIBound !== null && spec.upperUIBound !== undefined) {
      lines.push("\t\t<UpperUIBound>" + fmtNum(spec.upperUIBound) + "</UpperUIBound>");
    }
    lines.push("\t\t<ParameterID>" + spec.paramId + "</ParameterID>");
    lines.push("\t\t<UnitsString></UnitsString>");
    lines.push("\t\t<UIBypassed>false</UIBypassed>");
    lines.push("\t\t<IsTimeVarying>true</IsTimeVarying>");
    lines.push("\t\t<IsLocked>false</IsLocked>");
    lines.push("\t\t<DiscontinuousInterpolate>" + (extra && extra.discontinuous ? "true" : "false") + "</DiscontinuousInterpolate>");
    lines.push("\t\t<StartKeyframe>" + startStr + "</StartKeyframe>");
    lines.push("\t\t<CurrentValue>" + curValStr + "</CurrentValue>");
    if (!spec.isPoint) {
      lines.push("\t\t<LowerBound>" + fmtNum(spec.lowerBound) + "</LowerBound>");
      lines.push("\t\t<UpperBound>" + fmtNum(spec.upperBound) + "</UpperBound>");
    }
    lines.push("\t</" + spec.paramTag + ">");
    return lines.join("\n");
  }

  function buildSingleOpacityBlendModeXml(objId) {
    // Emit ONLY the primary Blend Mode param (value 18 = Normal); NEVER emit the shadow duplicate (= 0 Color)
    return [
      "\t<VideoComponentParam ObjectID=\"" + objId + "\" ClassID=\"6e02e8bb-2569-46b2-8ab1-4ab11c43e9c8\" Version=\"10\">",
      "\t\t<Name>Blend Mode</Name>",
      "\t\t<Node Version=\"1\">",
      "\t\t</Node>",
      "\t\t<ParameterControlType>10</ParameterControlType>",
      "\t\t<Keyframes></Keyframes>",
      "\t\t<ParameterID>2</ParameterID>",
      "\t\t<UnitsString></UnitsString>",
      "\t\t<UIBypassed>false</UIBypassed>",
      "\t\t<IsTimeVarying>false</IsTimeVarying>",
      "\t\t<IsLocked>false</IsLocked>",
      "\t\t<DiscontinuousInterpolate>true</DiscontinuousInterpolate>",
      "\t\t<StartKeyframe>" + SENTINEL_START_TICKS + ",18,0,0,0,0,0,0</StartKeyframe>",
      "\t\t<CurrentValue>18.</CurrentValue>",
      "\t\t<LowerBound>0.</LowerBound>",
      "\t\t<UpperBound>27.</UpperBound>",
      "\t</VideoComponentParam>"
    ].join("\n");
  }

  function buildNativePrfpsetXml(options) {
    if (!options || typeof options !== "object" || Array.isArray(options) || hasProtoKey(options)) {
      return { ok: false, error: "Opções de exportação .prfpset inválidas." };
    }

    var nameCheck = sanitizePresetName(options.name);
    if (!nameCheck.ok) return nameCheck;
    var presetName = nameCheck.value;

    var propKey = typeof options.property === "string" ? options.property.trim() : "scale";
    if (!Object.prototype.hasOwnProperty.call(PROPERTY_SPECS, propKey)) {
      return { ok: false, error: "Propriedade não suportada para .prfpset: " + propKey };
    }
    var spec = PROPERTY_SPECS[propKey];

    var anchorKey = typeof options.anchorMode === "string" ? options.anchorMode.trim() : "scale";
    if (!Object.prototype.hasOwnProperty.call(ANCHOR_MODES, anchorKey)) {
      return { ok: false, error: "Modo de ancoragem inválido (use scale, anchor_in ou anchor_out)." };
    }
    var anchorType = ANCHOR_MODES[anchorKey];

    var durSec = Number(options.durationSec);
    if (!isFiniteNum(durSec) || durSec < 0.05 || durSec > 600) {
      return { ok: false, error: "Duração deve estar entre 0.05s e 600s." };
    }
    var durTicks = Math.round(durSec * TICKS_PER_SEC);

    var sValChk = parseAndValidateValue(
      options.startValue !== undefined ? options.startValue : spec.defaultStart,
      spec,
      "Valor inicial"
    );
    if (!sValChk.ok) return sValChk;
    var eValChk = parseAndValidateValue(
      options.endValue !== undefined ? options.endValue : spec.defaultEnd,
      spec,
      "Valor final"
    );
    if (!eValChk.ok) return eValChk;

    var curve = options.curve || { type: "linear" };
    var curveEngine = options.curveEngine || (typeof window !== "undefined" ? window.AquinasCurveEngine : null);
    var interpMode = typeof options.interpMode === "string" ? options.interpMode : "bezier";
    var allowBakedFallback = Boolean(options.allowBakedFallback);

    var kfString = "";
    var outMode = "native_2kf";
    var keyCount = 2;
    var warning = null;

    var isNativeType = (interpMode === "hold" || interpMode === "linear" || !curve || curve.type === "linear" || curve.type === "bezier");
    if (isNativeType) {
      if (curve && curve.type === "bezier") {
        if (!isFiniteNum(curve.x1) || !isFiniteNum(curve.y1) || !isFiniteNum(curve.x2) || !isFiniteNum(curve.y2)) {
          return { ok: false, error: "Curva Bézier inválida para exportação .prfpset." };
        }
        var cleanBez = {
          type: "bezier",
          x1: clamp(curve.x1, 0, 1),
          y1: clamp(curve.y1, -2, 3),
          x2: clamp(curve.x2, 0, 1),
          y2: clamp(curve.y2, -2, 3)
        };
        kfString = spec.isPoint
          ? buildPointBezierKeyframesString(sValChk.value, eValChk.value, durTicks, cleanBez, interpMode)
          : buildScalarBezierKeyframesString(sValChk.value, eValChk.value, durTicks, cleanBez, interpMode);
      } else {
        kfString = spec.isPoint
          ? buildPointBezierKeyframesString(sValChk.value, eValChk.value, durTicks, { type: "linear" }, interpMode)
          : buildScalarBezierKeyframesString(sValChk.value, eValChk.value, durTicks, { type: "linear" }, interpMode);
      }
    } else if (!allowBakedFallback) {
      return {
        ok: false,
        error: "Curvas físicas/multi-ponto (" + String(curve.type) + ") não cabem em 2 keyframes nativos. Marque 'Permitir baking no .prfpset' ou use uma curva Bézier."
      };
    } else {
      if (!curveEngine || typeof curveEngine.bakeSpanKeyframes !== "function") {
        return { ok: false, error: "Motor de curvas indisponível para fallback de baking no .prfpset." };
      }
      var baked = curveEngine.bakeSpanKeyframes(
        { startSec: 0, endSec: durSec, startValue: sValChk.value, endValue: eValChk.value },
        curve,
        { fps: isFiniteNum(options.fps) && options.fps > 0 ? options.fps : 30, density: "1frame", maxKeys: 600 }
      );
      if (!baked.ok) return baked;
      kfString = buildBakedKeyframesString(baked.keys, spec.isPoint);
      outMode = "baked_fallback";
      keyCount = baked.keys.length;
      warning = "Curva '" + String(curve.type) + "' exportada com " + keyCount + " keyframes (baking) dentro do .prfpset.";
    }

    var uid = generateUuidV4();
    var isOpacity = spec.compMatchName === "AE.ADBE Opacity";
    var paramRefs = isOpacity
      ? "\t\t\t\t<Param Index=\"0\" ObjectRef=\"7\"/>\n\t\t\t\t<Param Index=\"1\" ObjectRef=\"8\"/>"
      : "\t\t\t\t<Param Index=\"0\" ObjectRef=\"7\"/>";

    var compLines = [
      "\t<VideoFilterComponent ObjectID=\"6\" ClassID=\"d10da199-beea-4dd1-b941-ed3a78766d50\" Version=\"9\">",
      "\t\t<Component Version=\"7\">",
      "\t\t\t<Node Version=\"1\">",
      "\t\t\t</Node>",
      "\t\t\t<DisplayName>" + escapeXml(spec.compDisplayName) + "</DisplayName>",
      "\t\t\t<Params Version=\"1\">",
      paramRefs,
      "\t\t\t</Params>",
      "\t\t\t<Intrinsic>true</Intrinsic>",
      "\t\t\t<InstanceName></InstanceName>",
      "\t\t</Component>",
      "\t\t<MatchName>" + escapeXml(spec.compMatchName) + "</MatchName>",
      "\t\t<VideoFilterType>2</VideoFilterType>"
    ];
    if (spec.privateData) {
      compLines.push("\t\t<PremiereFilterPrivateData Encoding=\"base64\" Checksum=\"4294908813\">" + spec.privateData + "</PremiereFilterPrivateData>");
    }
    compLines.push("\t</VideoFilterComponent>");

    var desc = outMode === "native_2kf"
      ? ("Exportado pelo Aquinas (2 keyframes nativos - " + presetName + ")")
      : ("Exportado pelo Aquinas (" + keyCount + " keyframes - " + presetName + ")");

    var xml = [
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
      "<PremiereData Version=\"3\">",
      "\t<Tree ObjectRef=\"1\"/>",
      "\t<Tree ObjectID=\"1\" ClassID=\"177f2841-dd5b-43bd-9d9a-79e231bd47dd\" Version=\"1\">",
      "\t\t<Node Version=\"1\">",
      "\t\t</Node>",
      "\t\t<RootBin ObjectRef=\"2\"/>",
      "\t</Tree>",
      "\t<BinTreeItem ObjectID=\"2\" ClassID=\"5e0f46fa-384f-4c09-bc53-0b8e2b7005b5\" Version=\"4\">",
      "\t\t<TreeItemBase Version=\"4\">",
      "\t\t\t<Name>Root</Name>",
      "\t\t\t<Node Version=\"1\">",
      "\t\t\t</Node>",
      "\t\t\t<Locked>false</Locked>",
      "\t\t</TreeItemBase>",
      "\t\t<Items Version=\"1\">",
      "\t\t\t<Item Index=\"0\" ObjectRef=\"3\"/>",
      "\t\t</Items>",
      "\t\t<Expanded>true</Expanded>",
      "\t</BinTreeItem>",
      "\t<TreeItem ObjectID=\"3\" ClassID=\"025f59ac-1f29-42c0-9897-ada1059bd547\" Version=\"3\">",
      "\t\t<TreeItemBase Version=\"4\">",
      "\t\t\t<Name>" + escapeXml(presetName) + "</Name>",
      "\t\t\t<Node Version=\"1\">",
      "\t\t\t\t<Properties Version=\"1\">",
      "\t\t\t\t\t<MZ.EffectPresets.PresetUID>" + uid + "</MZ.EffectPresets.PresetUID>",
      "\t\t\t\t</Properties>",
      "\t\t\t</Node>",
      "\t\t\t<Data ObjectRef=\"4\"/>",
      "\t\t\t<Locked>false</Locked>",
      "\t\t</TreeItemBase>",
      "\t</TreeItem>",
      "\t<FilterPresetItem ObjectID=\"4\" ClassID=\"e56c9ba0-91cb-4f21-9174-c1b52448c6c9\" Version=\"2\">",
      "\t\t<EffectItem Version=\"1\">",
      "\t\t\t<EffectFlavor>5</EffectFlavor>",
      "\t\t\t<EffectIsShorcut>false</EffectIsShorcut>",
      "\t\t</EffectItem>",
      "\t\t<FilterPresets Version=\"1\">",
      "\t\t\t<FilterPreset Index=\"0\" ObjectRef=\"5\"/>",
      "\t\t</FilterPresets>",
      "\t</FilterPresetItem>",
      "\t<FilterPreset ObjectID=\"5\" ClassID=\"ee52a7d2-069e-47f7-aa30-e3e3286b65a3\" Version=\"3\">",
      "\t\t<Component ObjectRef=\"6\"/>",
      "\t\t<MediaType>" + MEDIA_TYPE_VIDEO + "</MediaType>",
      "\t\t<Node Version=\"1\">",
      "\t\t</Node>",
      "\t\t<Description>" + escapeXml(desc) + "</Description>",
      "\t\t<Type>" + anchorType + "</Type>",
      "\t\t<FilterMatchName>" + escapeXml(spec.compMatchName) + "</FilterMatchName>",
      "\t\t<AnchorInPoint>0</AnchorInPoint>",
      "\t\t<AnchorOutPoint>" + durTicks + "</AnchorOutPoint>",
      "\t\t<Speed>1.</Speed>",
      "\t\t<TransitionDuration>0</TransitionDuration>",
      "\t</FilterPreset>",
      compLines.join("\n"),
      buildParamXml(7, spec, kfString, sValChk.value),
      isOpacity ? buildSingleOpacityBlendModeXml(8) : "",
      "</PremiereData>"
    ].filter(Boolean).join("\n") + "\n";

    return {
      ok: true,
      mode: outMode,
      keyCount: keyCount,
      fileName: sanitizePrfpsetFileName(presetName),
      presetName: presetName,
      property: propKey,
      anchorMode: anchorKey,
      durationSec: durSec,
      warning: warning,
      xml: xml
    };
  }

  return {
    TICKS_PER_SEC: TICKS_PER_SEC,
    PROPERTY_SPECS: PROPERTY_SPECS,
    ANCHOR_MODES: ANCHOR_MODES,
    escapeXml: escapeXml,
    sanitizePresetName: sanitizePresetName,
    sanitizePrfpsetFileName: sanitizePrfpsetFileName,
    buildScalarBezierKeyframesString: buildScalarBezierKeyframesString,
    buildPointBezierKeyframesString: buildPointBezierKeyframesString,
    buildNativePrfpsetXml: buildNativePrfpsetXml
  };
});
