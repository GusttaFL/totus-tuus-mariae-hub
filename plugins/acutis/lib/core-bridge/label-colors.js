"use strict";

var MAX_PREFS_BYTES = 10 * 1024 * 1024;
var MAX_LABEL_NAME_LEN = 48;

var DEFAULT_PREMIERE_LABELS = [
  { idx: 0, name: "Violet", hex: "#9b70c7" },
  { idx: 1, name: "Iris", hex: "#7285d6" },
  { idx: 2, name: "Caribbean", hex: "#29c5c9" },
  { idx: 3, name: "Lavender", hex: "#c795e0" },
  { idx: 4, name: "Cerulean", hex: "#4a90e2" },
  { idx: 5, name: "Forest", hex: "#3ca35c" },
  { idx: 6, name: "Rose", hex: "#e673a8" },
  { idx: 7, name: "Mango", hex: "#e89b3c" },
  { idx: 8, name: "Purple", hex: "#8c4bb8" },
  { idx: 9, name: "Blue", hex: "#3b6fd8" },
  { idx: 10, name: "Teal", hex: "#1f9e9e" },
  { idx: 11, name: "Magenta", hex: "#c8429e" },
  { idx: 12, name: "Tan", hex: "#c2a278" },
  { idx: 13, name: "Green", hex: "#2e9e4f" },
  { idx: 14, name: "Brown", hex: "#8c5a3c" },
  { idx: 15, name: "Yellow", hex: "#e6c84f" }
];

function cloneDefaultLabels() {
  var out = [];
  for (var i = 0; i < DEFAULT_PREMIERE_LABELS.length; i++) {
    out.push({
      idx: DEFAULT_PREMIERE_LABELS[i].idx,
      name: DEFAULT_PREMIERE_LABELS[i].name,
      hex: DEFAULT_PREMIERE_LABELS[i].hex
    });
  }
  return out;
}

function toHex2(n) {
  var s = (n & 255).toString(16);
  return s.length < 2 ? "0" + s : s;
}

function decodePremiereLabelColor(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  if (typeof rawValue === "string") {
    var trimmed = rawValue.trim();
    if (!trimmed) return null;
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    if (!/^\d+$/.test(trimmed)) return null;
    var parsed = Number(trimmed);
    if (!isFinite(parsed) || parsed < 0 || parsed > 0xffffff || Math.floor(parsed) !== parsed) {
      return null;
    }
    return "#" + toHex2(parsed & 255) + toHex2((parsed >> 8) & 255) + toHex2((parsed >> 16) & 255);
  }
  if (typeof rawValue === "number") {
    if (!isFinite(rawValue) || rawValue < 0 || rawValue > 0xffffff || Math.floor(rawValue) !== rawValue) {
      return null;
    }
    return "#" + toHex2(rawValue & 255) + toHex2((rawValue >> 8) & 255) + toHex2((rawValue >> 16) & 255);
  }
  return null;
}

function decodeXmlEntities(str) {
  if (typeof str !== "string" || str.indexOf("&") === -1) return str;
  return str.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]{1,6}|#\d{1,7});/g, function (match, ent) {
    if (ent === "amp") return "&";
    if (ent === "lt") return "<";
    if (ent === "gt") return ">";
    if (ent === "quot") return "\"";
    if (ent === "apos") return "'";
    if (ent.charAt(0) === "#") {
      var code = ent.charAt(1) === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (isFinite(code) && code >= 32 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch (_e) { return ""; }
      }
      return "";
    }
    return match;
  });
}

function sanitizeLabelName(raw) {
  if (typeof raw !== "string") return "";
  var decoded = decodeXmlEntities(raw);
  var cleaned = decoded.replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (cleaned.length > MAX_LABEL_NAME_LEN) {
    cleaned = cleaned.slice(0, MAX_LABEL_NAME_LEN).trim();
  }
  return cleaned;
}

function readSimpleXmlTag(xml, tagName) {
  var openTag = "<" + tagName + ">";
  var closeTag = "</" + tagName + ">";
  var start = xml.indexOf(openTag);
  if (start === -1) return null;
  var valueStart = start + openTag.length;
  var end = xml.indexOf(closeTag, valueStart);
  if (end === -1) return null;
  if (end - valueStart > 512) return null;
  return xml.slice(valueStart, end);
}

function parsePremierePrefsLabels(xmlText) {
  var labels = cloneDefaultLabels();
  if (typeof xmlText !== "string" || !xmlText) {
    return { labels: labels, foundCount: 0, source: "default" };
  }
  var src = xmlText.length > MAX_PREFS_BYTES ? xmlText.slice(0, MAX_PREFS_BYTES) : xmlText;
  var foundCount = 0;

  for (var i = 0; i < 16; i++) {
    var rawName = readSimpleXmlTag(src, "BE.Prefs.LabelNames." + i);
    var rawColor = readSimpleXmlTag(src, "BE.Prefs.LabelColors." + i);
    var gotAny = false;

    if (rawName !== null) {
      var cleanName = sanitizeLabelName(rawName);
      if (cleanName) {
        labels[i].name = cleanName;
        gotAny = true;
      }
    }
    if (rawColor !== null) {
      var hex = decodePremiereLabelColor(rawColor);
      if (hex) {
        labels[i].hex = hex;
        gotAny = true;
      }
    }
    if (gotAny) foundCount++;
  }

  return {
    labels: labels,
    foundCount: foundCount,
    source: foundCount > 0 ? "prefs_file" : "default"
  };
}

function normalizeLabelList(rawList, fallbackList, source) {
  var fb = Array.isArray(fallbackList) && fallbackList.length === 16 ? fallbackList : DEFAULT_PREMIERE_LABELS;
  var srcArr = Array.isArray(rawList) ? rawList : [];
  var byIdx = {};
  for (var j = 0; j < srcArr.length; j++) {
    var item = srcArr[j];
    if (!item || typeof item !== "object") continue;
    var ix = Number(item.idx);
    if (!isNaN(ix) && Math.floor(ix) === ix && ix >= 0 && ix <= 15) {
      byIdx[ix] = item;
    }
  }

  var out = [];
  for (var i = 0; i < 16; i++) {
    var base = fb[i] || DEFAULT_PREMIERE_LABELS[i];
    var cand = byIdx[i] || null;
    var name = base.name;
    var hex = base.hex;

    if (cand) {
      if (typeof cand.name === "string") {
        var cleanName = sanitizeLabelName(cand.name);
        if (cleanName) name = cleanName;
      }
      var decoded = null;
      if (cand.hex !== undefined && cand.hex !== null && cand.hex !== "") {
        decoded = decodePremiereLabelColor(cand.hex);
      }
      if (!decoded && cand.rawColor !== undefined && cand.rawColor !== null && cand.rawColor !== "") {
        decoded = decodePremiereLabelColor(cand.rawColor);
      }
      if (decoded) hex = decoded;
    }

    out.push({ idx: i, name: name, hex: hex });
  }

  return {
    labels: out,
    source: source || "default"
  };
}

module.exports = {
  DEFAULT_PREMIERE_LABELS: DEFAULT_PREMIERE_LABELS,
  decodePremiereLabelColor: decodePremiereLabelColor,
  parsePremierePrefsLabels: parsePremierePrefsLabels,
  normalizeLabelList: normalizeLabelList
};
