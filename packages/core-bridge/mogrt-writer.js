"use strict";

var crypto = require("crypto");
var fs = require("fs");
var path = require("path");
var zlib = require("zlib");

var MAX_GUNZIP_BYTES = 128 * 1024 * 1024;
var VIDEO_MEDIA_TYPE = "228cda18-3625-4d2d-951e-348879e4ed93";
var AUDIO_MEDIA_TYPE = "80b8e3d5-6dca-4195-aefb-cb5f407ab009";
var MAX_LAYERS = 50; // igual a MAX_TEMPLATE_LAYERS em storage.js
var DEFAULT_FRAME_RATE_TICKS = 4233600000n;
var DEFAULT_FRAME_RECT = "0,0,1920,1080";
var TICKS_PER_SECOND = 254016000000n;
var GRAPHIC_IMPL_ID = "42008e7a-de6f-4270-96de-7e287abb9b4b";

var RESERVED_WIN_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

var INTRINSIC_MATCH_NAMES = {
  "AE.ADBE Motion": true,
  "AE.ADBE Opacity": true,
  "AE.ADBE Text": true,
  "AE.ADBE Shape": true
};

// Standard IEEE 802.3 CRC32 lookup table
var CRC32_TABLE = (function () {
  var table = new Uint32Array(256);
  for (var i = 0; i < 256; i++) {
    var c = i;
    for (var k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  var c = 0xffffffff;
  for (var i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sanitizeMogrtFileBase(name) {
  var s = String(name || "");
  if (typeof s.normalize === "function") {
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  s = s.replace(/\0/g, "");
  // Strip path separators and traversal segments
  s = s.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ");
  s = s.replace(/\.\.+/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/^[.\-\s]+/, "");
  s = s.replace(/[.\s]+$/, "");
  s = s.slice(0, 64).trim();
  s = s.replace(/[.\s]+$/, "");
  if (!s || RESERVED_WIN_NAMES.test(s)) {
    return "Augustinus_Layer";
  }
  return s;
}

function resolveUniqueFilePath(dir, baseName, ext) {
  var cleanExt = String(ext || ".mogrt");
  if (cleanExt.charAt(0) !== ".") cleanExt = "." + cleanExt;
  var safeBase = sanitizeMogrtFileBase(baseName);
  var candidate = path.join(dir, safeBase + cleanExt);
  if (!fs.existsSync(candidate)) return candidate;
  for (var i = 2; i < 10000; i++) {
    candidate = path.join(dir, safeBase + " (" + i + ")" + cleanExt);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, safeBase + "_" + Date.now() + cleanExt);
}

function readPrprojXml(input) {
  if (typeof input === "string") return input;
  var buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return zlib.gunzipSync(buf, { maxOutputLength: MAX_GUNZIP_BYTES }).toString("utf8");
  }
  return buf.toString("utf8");
}

function parseAttr(openTag, attrName) {
  var marker = attrName + "=\"";
  var idx = openTag.indexOf(marker);
  if (idx === -1) return "";
  var start = idx + marker.length;
  var end = openTag.indexOf("\"", start);
  if (end === -1) return "";
  return openTag.slice(start, end);
}

function parseSimpleTagValue(xml, tagName) {
  var open = "<" + tagName + ">";
  var close = "</" + tagName + ">";
  var start = xml.indexOf(open);
  if (start === -1) return null;
  var valStart = start + open.length;
  var end = xml.indexOf(close, valStart);
  if (end === -1) return null;
  return xml.slice(valStart, end);
}

function replaceSimpleTagValue(xml, tagName, newValue) {
  var open = "<" + tagName + ">";
  var close = "</" + tagName + ">";
  var start = xml.indexOf(open);
  if (start === -1) return xml;
  var valStart = start + open.length;
  var end = xml.indexOf(close, valStart);
  if (end === -1) return xml;
  return xml.slice(0, valStart) + String(newValue) + xml.slice(end);
}

function removeSimpleTag(xml, tagName) {
  var open = "<" + tagName + ">";
  var close = "</" + tagName + ">";
  var start = xml.indexOf(open);
  while (start !== -1) {
    var end = xml.indexOf(close, start + open.length);
    if (end === -1) break;
    var lineStart = start;
    while (lineStart > 0 && (xml.charAt(lineStart - 1) === "\t" || xml.charAt(lineStart - 1) === " ")) {
      lineStart--;
    }
    var after = end + close.length;
    if (xml.charAt(after) === "\r") after++;
    if (xml.charAt(after) === "\n") after++;
    xml = xml.slice(0, lineStart) + xml.slice(after);
    start = xml.indexOf(open, lineStart);
  }
  return xml;
}

function removeSelfClosingTagPrefix(xml, tagName) {
  var prefix = "<" + tagName + " ";
  var start = xml.indexOf(prefix);
  while (start !== -1) {
    var end = xml.indexOf("/>", start);
    if (end === -1) break;
    var lineStart = start;
    while (lineStart > 0 && (xml.charAt(lineStart - 1) === "\t" || xml.charAt(lineStart - 1) === " ")) {
      lineStart--;
    }
    var after = end + 2;
    if (xml.charAt(after) === "\r") after++;
    if (xml.charAt(after) === "\n") after++;
    xml = xml.slice(0, lineStart) + xml.slice(after);
    start = xml.indexOf(prefix, lineStart);
  }
  return xml;
}

function collectObjectRefs(xml) {
  var refs = [];
  var pos = 0;
  while (pos < xml.length) {
    var idx = xml.indexOf("ObjectRef=\"", pos);
    if (idx === -1) break;
    var start = idx + 11;
    var end = xml.indexOf("\"", start);
    if (end === -1) break;
    var val = xml.slice(start, end);
    if (val) refs.push(val);
    pos = end + 1;
  }
  return refs;
}

function collectObjectURefs(xml) {
  var refs = [];
  var pos = 0;
  while (pos < xml.length) {
    var idx = xml.indexOf("ObjectURef=\"", pos);
    if (idx === -1) break;
    var start = idx + 12;
    var end = xml.indexOf("\"", start);
    if (end === -1) break;
    var val = xml.slice(start, end);
    if (val) refs.push(val);
    pos = end + 1;
  }
  return refs;
}

function collectAllRefsFromTag(xml, tagName) {
  var result = [];
  var openPrefix = "<" + tagName + " ";
  var pos = 0;
  while (pos < xml.length) {
    var idx = xml.indexOf(openPrefix, pos);
    if (idx === -1) break;
    var end = xml.indexOf("/>", idx);
    if (end === -1) break;
    var frag = xml.slice(idx, end + 2);
    var ref = parseAttr(frag, "ObjectRef");
    var uref = parseAttr(frag, "ObjectURef");
    if (ref) result.push(ref);
    if (uref) result.push(uref);
    pos = end + 2;
  }
  return result;
}

// Linear O(N) parser for top-level children of <PremiereData>
function parsePremiereDataBlocks(xml) {
  var pdOpen = xml.indexOf("<PremiereData");
  if (pdOpen === -1) throw new Error("XML .prproj invalido: tag <PremiereData> nao encontrada.");
  var pdOpenEnd = xml.indexOf(">", pdOpen);
  if (pdOpenEnd === -1) throw new Error("XML .prproj invalido: cabecalho <PremiereData> incompleto.");
  var pdClose = xml.lastIndexOf("</PremiereData>");
  if (pdClose === -1) throw new Error("XML .prproj invalido: fechamento </PremiereData> nao encontrado.");

  var body = xml.slice(pdOpenEnd + 1, pdClose);
  var lines = body.split(/\r?\n/);

  var blocks = [];
  var byId = Object.create(null);
  var byUid = Object.create(null);
  var byTag = Object.create(null);

  var current = null;
  var currentLines = null;
  var closeMarker = "";

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!current) {
      if (line.length < 3 || line.charAt(0) !== "\t" || line.charAt(1) !== "<" || line.charAt(2) === "/") {
        continue;
      }
      var tagEnd = 2;
      while (tagEnd < line.length) {
        var ch = line.charAt(tagEnd);
        if (ch === " " || ch === ">" || ch === "/" || ch === "\t") break;
        tagEnd++;
      }
      var tagName = line.slice(2, tagEnd);
      if (!tagName) continue;

      var trimmed = line.trim();
      var openEndIdx = trimmed.indexOf(">");
      var isSelfClosing = openEndIdx !== -1 && trimmed.charAt(openEndIdx - 1) === "/" && openEndIdx === trimmed.length - 1;
      var inlineClose = "</" + tagName + ">";
      var isInlineClosed = !isSelfClosing && trimmed.endsWith(inlineClose) && trimmed.indexOf(">") < trimmed.length - inlineClose.length;

      var openTagSlice = openEndIdx !== -1 ? trimmed.slice(0, openEndIdx + 1) : trimmed;
      var objId = parseAttr(openTagSlice, "ObjectID");
      var objUid = parseAttr(openTagSlice, "ObjectUID");

      if (isSelfClosing || isInlineClosed) {
        var blk = {
          index: blocks.length,
          tag: tagName,
          objectId: objId,
          objectUid: objUid,
          xml: line
        };
        blocks.push(blk);
        if (objId) byId[objId] = blk;
        if (objUid) byUid[objUid] = blk;
        if (!byTag[tagName]) byTag[tagName] = [];
        byTag[tagName].push(blk);
      } else {
        current = {
          index: blocks.length,
          tag: tagName,
          objectId: objId,
          objectUid: objUid,
          xml: ""
        };
        currentLines = [line];
        closeMarker = "\t</" + tagName + ">";
      }
    } else {
      currentLines.push(line);
      if (line === closeMarker) {
        current.xml = currentLines.join("\n");
        blocks.push(current);
        if (current.objectId) byId[current.objectId] = current;
        if (current.objectUid) byUid[current.objectUid] = current;
        if (!byTag[current.tag]) byTag[current.tag] = [];
        byTag[current.tag].push(current);
        current = null;
        currentLines = null;
        closeMarker = "";
      }
    }
  }

  return {
    blocks: blocks,
    byId: byId,
    byUid: byUid,
    byTag: byTag
  };
}

function toBigIntSafe(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  try {
    var clean = String(val).trim();
    if (!/^-?\d+$/.test(clean)) return fallback;
    return BigInt(clean);
  } catch (_e) {
    return fallback;
  }
}

function parseFrameRect(frameRectStr) {
  var parts = String(frameRectStr || DEFAULT_FRAME_RECT).split(",");
  if (parts.length !== 4) return { width: 1920, height: 1080 };
  var x0 = parseInt(parts[0], 10);
  var y0 = parseInt(parts[1], 10);
  var x1 = parseInt(parts[2], 10);
  var y1 = parseInt(parts[3], 10);
  var w = x1 - x0;
  var h = y1 - y0;
  if (!isFinite(w) || w <= 0 || !isFinite(h) || h <= 0) return { width: 1920, height: 1080 };
  return { width: w, height: h };
}

function extractFontsFromBase64(rawBase64) {
  var fonts = [];
  if (!rawBase64) return fonts;
  try {
    var clean = String(rawBase64).replace(/\s+/g, "");
    var buf = Buffer.from(clean, "base64");
    var latin = buf.toString("latin1");
    // Heuristic: PostScript font names typically appear as ASCII tokens with hyphen or CamelCase letters near length prefixes
    var seen = Object.create(null);
    var pos = 0;
    while (pos < latin.length) {
      var start = pos;
      while (pos < latin.length) {
        var code = latin.charCodeAt(pos);
        if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 45 || code === 95) {
          pos++;
        } else {
          break;
        }
      }
      var token = latin.slice(start, pos);
      if (token.length >= 6 && token.length <= 48 && /^[A-Z][A-Za-z0-9_-]+$/.test(token)) {
        // Require either a hyphen (e.g. Poppins-Bold) or mixed case font-like suffix (e.g. AkbarPlain)
        if ((token.indexOf("-") !== -1 || /[a-z][A-Z]/.test(token)) && !/^(Version|Source|Default|Normal|RegularOnly)$/.test(token)) {
          if (!seen[token]) {
            seen[token] = true;
            fonts.push(token);
          }
        }
      }
      pos++;
    }
  } catch (_e) {}
  return fonts;
}

function extractBase64Payload(xml, tagName) {
  var openPrefix = "<" + tagName + " ";
  var idx = xml.indexOf(openPrefix);
  if (idx === -1) return "";
  var gt = xml.indexOf(">", idx);
  if (gt === -1) return "";
  var close = "</" + tagName + ">";
  var end = xml.indexOf(close, gt + 1);
  if (end === -1) return "";
  return xml.slice(gt + 1, end).replace(/\s+/g, "");
}

function findSequenceTrackGroupRefs(seqXml) {
  var groups = [];
  var tgStart = seqXml.indexOf("<TrackGroups");
  if (tgStart === -1) return groups;
  var tgEnd = seqXml.indexOf("</TrackGroups>", tgStart);
  if (tgEnd === -1) return groups;
  var section = seqXml.slice(tgStart, tgEnd);
  var pos = 0;
  while (pos < section.length) {
    var gStart = section.indexOf("<TrackGroup ", pos);
    if (gStart === -1) break;
    var gEnd = section.indexOf("</TrackGroup>", gStart);
    if (gEnd === -1) break;
    var item = section.slice(gStart, gEnd);
    var first = parseSimpleTagValue(item, "First");
    var secIdx = item.indexOf("<Second ");
    var secRef = "";
    if (secIdx !== -1) {
      var secEnd = item.indexOf("/>", secIdx);
      if (secEnd !== -1) secRef = parseAttr(item.slice(secIdx, secEnd + 2), "ObjectRef");
    }
    if (first && secRef) groups.push({ mediaType: first.trim(), objectId: secRef });
    pos = gEnd + 13;
  }
  return groups;
}

function extractTrackUidsFromGroup(groupXml) {
  var tracksIdx = groupXml.indexOf("<Tracks ");
  if (tracksIdx === -1) return [];
  var tracksEnd = groupXml.indexOf("</Tracks>", tracksIdx);
  if (tracksEnd === -1) return [];
  return collectAllRefsFromTag(groupXml.slice(tracksIdx, tracksEnd), "Track");
}

function extractTrackItemRefsFromTrack(trackXml) {
  var clipIdx = trackXml.indexOf("<ClipItems");
  if (clipIdx === -1) return [];
  var clipEnd = trackXml.indexOf("</ClipItems>", clipIdx);
  if (clipEnd === -1) return [];
  var clipSec = trackXml.slice(clipIdx, clipEnd);
  var tiIdx = clipSec.indexOf("<TrackItems");
  if (tiIdx === -1) return [];
  var tiEnd = clipSec.indexOf("</TrackItems>", tiIdx);
  if (tiEnd === -1) return [];
  return collectAllRefsFromTag(clipSec.slice(tiIdx, tiEnd), "TrackItem");
}

function cleanSectionBlock(xml, sectionTag, innerReplacement) {
  var openPrefix = "<" + sectionTag;
  var start = xml.indexOf(openPrefix);
  if (start === -1) return xml;
  var gt = xml.indexOf(">", start);
  if (gt === -1) return xml;
  var close = "</" + sectionTag + ">";
  var end = xml.indexOf(close, gt + 1);
  if (end === -1) return xml;
  return xml.slice(0, gt + 1) + innerReplacement + xml.slice(end);
}

function removeSectionTagBlock(xml, sectionTag) {
  var openPrefix = "<" + sectionTag;
  var start = xml.indexOf(openPrefix);
  if (start === -1) return xml;
  var gt = xml.indexOf(">", start);
  if (gt === -1) return xml;
  if (xml.charAt(gt - 1) === "/") {
    var lineStartSC = start;
    while (lineStartSC > 0 && (xml.charAt(lineStartSC - 1) === "\t" || xml.charAt(lineStartSC - 1) === " ")) {
      lineStartSC--;
    }
    var afterSC = gt + 1;
    if (xml.charAt(afterSC) === "\r") afterSC++;
    if (xml.charAt(afterSC) === "\n") afterSC++;
    return xml.slice(0, lineStartSC) + xml.slice(afterSC);
  }
  var close = "</" + sectionTag + ">";
  var end = xml.indexOf(close, gt + 1);
  if (end === -1) return xml;
  var lineStart = start;
  while (lineStart > 0 && (xml.charAt(lineStart - 1) === "\t" || xml.charAt(lineStart - 1) === " ")) {
    lineStart--;
  }
  var after = end + close.length;
  if (xml.charAt(after) === "\r") after++;
  if (xml.charAt(after) === "\n") after++;
  return xml.slice(0, lineStart) + xml.slice(after);
}

function cleanSequenceProperties(seqXml) {
  var propOpen = "<Properties Version=\"1\">";
  var propClose = "</Properties>";
  var start = seqXml.indexOf(propOpen);
  if (start === -1) return seqXml;
  var end = seqXml.indexOf(propClose, start + propOpen.length);
  if (end === -1) return seqXml;
  var inner = seqXml.slice(start + propOpen.length, end);
  var lines = inner.split(/\r?\n/);
  var kept = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    var tr = l.trim();
    if (!tr) continue;
    if (/^<(HSL\.|TL\.|Monitor\.|AMM\.|MZ\.EditLine|MZ\.WorkInPoint|MZ\.WorkOutPoint|MZ\.InPoint|MZ\.OutPoint)/.test(tr)) {
      continue;
    }
    kept.push(l);
  }
  var replacement = kept.length ? ("\n" + kept.join("\n") + "\n\t\t\t") : "\n\t\t\t";
  return seqXml.slice(0, start + propOpen.length) + replacement + seqXml.slice(end);
}

function cleanProjectPrivacyProperties(projXml) {
  var out = removeSimpleTag(projXml, "project.settings.lastknowngoodprojectpath");
  out = removeSimpleTag(out, "project.settings.lastknownparentdirectorypathaboveprojectpath");
  // ProjectViewState.List uses its own local ObjectID namespace for UI columns which collides with top-level ObjectIDs.
  // Removing it also matches native Premiere ProCapsule exports.
  out = removeSectionTagBlock(out, "ProjectViewState.List");
  out = removeSectionTagBlock(out, "ProjectViewStates");
  // Remove empty <Node><Properties> wrapper left behind if empty
  out = out.replace(/<Node Version="1">\s*<Properties Version="1">\s*<\/Properties>\s*<\/Node>\s*/g, "");
  return out;
}

function getTrackItemName(vtiBlock, byId) {
  var subMatch = parseSimpleTagValue(vtiBlock.xml, "Name");
  if (subMatch) return subMatch;
  var scIdx = vtiBlock.xml.indexOf("<SubClip ");
  if (scIdx === -1) return "";
  var scEnd = vtiBlock.xml.indexOf("/>", scIdx);
  if (scEnd === -1) return "";
  var scId = parseAttr(vtiBlock.xml.slice(scIdx, scEnd + 2), "ObjectRef");
  var scBlk = byId[scId];
  if (!scBlk) return "";
  return parseSimpleTagValue(scBlk.xml, "Name") || "";
}

/** Serve para vídeo e áudio (opts.isAudio, com o grupo de trilhas de áudio em vtgBlock). */
function findMatchingVideoTrackItem(parsed, vtgBlock, opts) {
  var trackTag = opts.isAudio ? "AudioClipTrack" : "VideoClipTrack";
  var itemTag = trackTag + "Item";
  var trackUids = extractTrackUidsFromGroup(vtgBlock.xml);
  var targetStart = toBigIntSafe(opts.startTicks, null);
  var targetEnd = toBigIntSafe(opts.endTicks, null);
  // No áudio o "quadro" é uma amostra: a folga continua sendo a do vídeo
  var frameRateTicks = opts.tolerance || toBigIntSafe(parseSimpleTagValue(vtgBlock.xml, "FrameRate"), DEFAULT_FRAME_RATE_TICKS);
  var wantedTrackIdx = (typeof opts.trackIndex === "number" && opts.trackIndex >= 0) ? opts.trackIndex : -1;
  var wantedName = String(opts.clipName || "").trim();

  var candidates = [];
  for (var t = 0; t < trackUids.length; t++) {
    var trBlk = parsed.byUid[trackUids[t]];
    if (!trBlk || trBlk.tag !== trackTag) continue;
    var itemRefs = extractTrackItemRefsFromTrack(trBlk.xml);
    for (var k = 0; k < itemRefs.length; k++) {
      var vti = parsed.byId[itemRefs[k]];
      if (!vti || vti.tag !== itemTag) continue;
      if (opts.taken && opts.taken[vti.objectId]) continue;
      var sVal = toBigIntSafe(parseSimpleTagValue(vti.xml, "Start"), 0n);
      var eVal = toBigIntSafe(parseSimpleTagValue(vti.xml, "End"), 0n);
      candidates.push({
        trackUid: trackUids[t],
        trackIndex: t,
        vti: vti,
        startTicks: sVal,
        endTicks: eVal,
        name: getTrackItemName(vti, parsed.byId)
      });
    }
  }

  // Várias camadas: a trilha é sabida, e um clipe igual em outra trilha não serve
  if (opts.strict && wantedTrackIdx >= 0) candidates = candidates.filter(function (c) { return c.trackIndex === wantedTrackIdx; });
  if (candidates.length === 0) return null;

  var i;
  // 1) Exact match on start+end (preferring trackIndex and clipName)
  if (targetStart !== null && targetEnd !== null) {
    var exact = candidates.filter(function (c) {
      return c.startTicks === targetStart && c.endTicks === targetEnd;
    });
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) {
      for (i = 0; i < exact.length; i++) {
        if (wantedTrackIdx >= 0 && exact[i].trackIndex === wantedTrackIdx) return exact[i];
      }
      for (i = 0; i < exact.length; i++) {
        if (wantedName && exact[i].name === wantedName) return exact[i];
      }
      return exact[0];
    }

    // 2) Tolerance <= 1 frame
    var tol = frameRateTicks > 0n ? frameRateTicks : DEFAULT_FRAME_RATE_TICKS;
    var near = [];
    for (i = 0; i < candidates.length; i++) {
      var ds = candidates[i].startTicks - targetStart;
      if (ds < 0n) ds = -ds;
      var de = candidates[i].endTicks - targetEnd;
      if (de < 0n) de = -de;
      if (ds <= tol && de <= tol) near.push({ c: candidates[i], off: ds + de });
    }
    // O mais próximo primeiro: com clipes de 1 quadro, o vizinho também cabe na folga
    near = near.sort(function (a, b) { return a.off < b.off ? -1 : (a.off > b.off ? 1 : 0); }).map(function (n) { return n.c; });
    if (near.length > 0) {
      for (i = 0; i < near.length; i++) {
        if (wantedTrackIdx >= 0 && near[i].trackIndex === wantedTrackIdx) return near[i];
      }
      return near[0];
    }
  }

  // Várias camadas: sem o tempo certo, um palpite traria o clipe errado
  if (opts.strict) return null;

  // 3) Single candidate fallback (e.g. already-isolated sequence export)
  if (candidates.length === 1) return candidates[0];
  if (wantedTrackIdx >= 0) {
    var onTrack = candidates.filter(function (c) { return c.trackIndex === wantedTrackIdx; });
    if (onTrack.length === 1) return onTrack[0];
  }
  return null;
}

function inspectTrackItemSubgraph(parsed, vtiBlock) {
  var visited = Object.create(null);
  var queue = [vtiBlock];
  var isGraphic = false;
  var textComponents = [];
  var usedEffectsSet = Object.create(null);
  var usedEffects = [];
  var usedFontsSet = Object.create(null);
  var usedFonts = [];

  while (queue.length > 0) {
    var blk = queue.shift();
    if (!blk) continue;
    var key = (blk.objectId ? "ID:" + blk.objectId : "") + "|" + (blk.objectUid ? "UID:" + blk.objectUid : "") + "|" + blk.index;
    if (visited[key]) continue;
    visited[key] = true;

    if (blk.tag === "VideoFilterComponent") {
      var mn = (parseSimpleTagValue(blk.xml, "MatchName") || "").trim();
      var dn = (parseSimpleTagValue(blk.xml, "DisplayName") || mn).trim();
      var instName = (parseSimpleTagValue(blk.xml, "InstanceName") || "").trim();
      if (mn === "AE.ADBE Text" || mn === "AE.ADBE Shape") {
        isGraphic = true;
      } else if (mn && !INTRINSIC_MATCH_NAMES[mn] && !usedEffectsSet[mn]) {
        usedEffectsSet[mn] = true;
        usedEffects.push(mn);
      }
      if (mn === "AE.ADBE Text") {
        var rawB64 = "";
        var paramRefs = collectAllRefsFromTag(blk.xml, "Param");
        for (var pi = 0; pi < paramRefs.length; pi++) {
          var pBlk = parsed.byId[paramRefs[pi]];
          if (pBlk && pBlk.tag === "ArbVideoComponentParam") {
            rawB64 = extractBase64Payload(pBlk.xml, "StartKeyframeValue");
            var fList = extractFontsFromBase64(rawB64);
            for (var fi = 0; fi < fList.length; fi++) {
              if (!usedFontsSet[fList[fi]]) {
                usedFontsSet[fList[fi]] = true;
                usedFonts.push(fList[fi]);
              }
            }
            break;
          }
        }
        textComponents.push({
          instanceName: instName,
          displayName: dn || "Text",
          rawBase64: rawB64
        });
      }
    } else if (blk.tag === "Media") {
      var implId = (parseSimpleTagValue(blk.xml, "ImplementationID") || "").trim();
      var title = (parseSimpleTagValue(blk.xml, "Title") || "").trim();
      if (implId === GRAPHIC_IMPL_ID || title === "Graphic") {
        isGraphic = true;
      }
    }

    var refs = collectObjectRefs(blk.xml).concat(collectObjectURefs(blk.xml));
    for (var ri = 0; ri < refs.length; ri++) {
      var nextBlk = parsed.byId[refs[ri]] || parsed.byUid[refs[ri]];
      if (nextBlk) queue.push(nextBlk);
    }
  }

  return {
    isGraphic: isGraphic,
    textComponents: textComponents,
    usedEffects: usedEffects,
    usedFonts: usedFonts
  };
}

/** Acha no arquivo exportado todas as camadas e áudios pedidos (opts.layers), de baixo para cima. Sem a lista, vale a camada única de sempre. */
function findSelectedLayers(parsed, vtgBlock, atgBlock, tolerance, opts) {
  var wanted = Array.isArray(opts.layers) && opts.layers.length > 1 ? opts.layers : null;
  var taken = Object.create(null);
  var found = [];
  if (!wanted) {
    var only = findMatchingVideoTrackItem(parsed, vtgBlock, opts);
    if (only) found.push(only);
  } else {
    if (wanted.length > MAX_LAYERS) throw new Error("Camadas demais de uma vez (máximo " + MAX_LAYERS + ").");
    for (var w = 0; w < wanted.length; w++) {
      var isAudio = wanted[w].isAudio === true;
      var hit = isAudio && !atgBlock ? null : findMatchingVideoTrackItem(parsed, isAudio ? atgBlock : vtgBlock,
        Object.assign({}, wanted[w], { isAudio: isAudio, taken: taken, strict: true, tolerance: tolerance }));
      if (!hit) throw new Error("Camada '" + String(wanted[w].clipName || w + 1) + "' nao encontrada na sequencia exportada.");
      taken[hit.vti.objectId] = true;
      hit.isAudio = isAudio;
      found.push(hit);
    }
  }
  return found.sort(function (a, b) {
    if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
    return a.startTicks < b.startTicks ? -1 : (a.startTicks > b.startTicks ? 1 : 0);
  });
}

/** Junta as camadas por trilha, de baixo para cima; trilhas que ficaram sem nada saem. */
function groupByTrack(layers) {
  var out = [];
  layers.forEach(function (l) {
    var last = out[out.length - 1];
    if (last && last.uid === l.trackUid) last.items.push(l);
    else out.push({ uid: l.trackUid, items: [l] });
  });
  return out;
}

function trackRefs(tracks, tag, indent) {
  return tracks.map(function (t, n) {
    return "\n" + indent + "<" + tag + " Index=\"" + n + "\" ObjectURef=\"" + t.uid + "\"/>";
  }).join("");
}

function itemRefs(ids) {
  return ids.length === 0 ? "" : "\n\t\t\t\t<TrackItems Version=\"1\">" + ids.map(function (id, k) {
    return "\n\t\t\t\t\t<TrackItem Index=\"" + k + "\" ObjectRef=\"" + id + "\"/>";
  }).join("") + "\n\t\t\t\t</TrackItems>";
}

/**
 * Transições que podem ir junto: só as que têm todos os clipes delas entre os escolhidos.
 * As outras saem do clipe; se ficassem apontadas sem estar na trilha, o Premiere recusaria o arquivo.
 */
function keepTransitions(parsed, editedXml, items, firstTicks) {
  var users = Object.create(null);
  items.forEach(function (l) {
    ["HeadTransition", "TailTransition"].forEach(function (tag) {
      collectAllRefsFromTag(l.vti.xml, tag).forEach(function (id) { users[id] = (users[id] || 0) + 1; });
    });
  });
  var kept = Object.keys(users).filter(function (id) {
    var tr = parsed.byId[id];
    if (!tr) return false;
    var clips = ["HasOutgoingClip", "HasIncomingClip"].filter(function (tag) { return parseSimpleTagValue(tr.xml, tag) === "true"; }).length;
    return clips > 0 && clips === users[id];
  });
  items.forEach(function (l) {
    ["HeadTransition", "TailTransition"].forEach(function (tag) {
      collectAllRefsFromTag(l.vti.xml, tag).forEach(function (id) {
        if (kept.indexOf(id) === -1) editedXml[l.vti.index] = removeSelfClosingTagPrefix(editedXml[l.vti.index], tag);
      });
    });
  });
  function startOf(id) { return toBigIntSafe(parseSimpleTagValue(parsed.byId[id].xml, "Start"), 0n); }
  kept.sort(function (a, b) { return startOf(a) < startOf(b) ? -1 : 1; });
  kept.forEach(function (id) {
    var tr = parsed.byId[id];
    var end = toBigIntSafe(parseSimpleTagValue(tr.xml, "End"), 0n);
    editedXml[tr.index] = shiftTrackItem(editedXml[tr.index], startOf(id) - firstTicks, end - firstTicks);
  });
  return kept;
}

/** Sem <Start> o Premiere entende 0; quem começa depois sempre tem a etiqueta no original. */
function shiftTrackItem(xml, start, end) {
  var out = start <= 0n ? removeSimpleTag(xml, "Start") : replaceSimpleTagValue(xml, "Start", start.toString());
  if (out.indexOf("<End>") !== -1) return replaceSimpleTagValue(out, "End", end.toString());
  return out.replace("</TrackItem>", "\t<End>" + end.toString() + "</End>\n\t\t\t</TrackItem>");
}

/** Deixa na trilha só os itens e as transições escolhidos e a renumera. */
function keepTrackItems(xml, n, items, transitions, mediaType) {
  var tail = "\n\t\t\t\t<MediaType>" + mediaType + "</MediaType>\n\t\t\t\t<Index>" + n + "</Index>\n\t\t\t";
  var out = replaceSimpleTagValue(xml, "Index", String(n));
  out = replaceSimpleTagValue(out, "ID", String(n + 2));
  out = cleanSectionBlock(out, "ClipItems", itemRefs(items.map(function (l) { return l.vti.objectId; })) + tail);
  return cleanSectionBlock(out, "TransitionItems", itemRefs(transitions) + tail);
}

function extractIsolatedLayerPrproj(prprojInput, opts) {
  opts = opts || {};
  var xml = readPrprojXml(prprojInput);
  var parsed = parsePremiereDataBlocks(xml);

  var seqList = parsed.byTag.Sequence || [];
  if (seqList.length === 0) throw new Error("Nenhuma sequencia encontrada no arquivo .prproj exportado.");

  var targetSeq = null;
  if (opts.sequenceId) {
    for (var si = 0; si < seqList.length; si++) {
      if (seqList[si].objectUid === opts.sequenceId) {
        targetSeq = seqList[si];
        break;
      }
    }
  }
  if (!targetSeq) targetSeq = seqList[0];

  var trackGroups = findSequenceTrackGroupRefs(targetSeq.xml);
  var vtgBlock = null;
  var atgBlock = null;
  for (var gi = 0; gi < trackGroups.length; gi++) {
    var gBlk = parsed.byId[trackGroups[gi].objectId];
    if (!gBlk) continue;
    if (gBlk.tag === "VideoTrackGroup" && !vtgBlock) vtgBlock = gBlk;
    if (gBlk.tag === "AudioTrackGroup" && !atgBlock) atgBlock = gBlk;
  }
  if (!vtgBlock) throw new Error("VideoTrackGroup da sequencia nao encontrado no .prproj.");

  var frameRateTicks = toBigIntSafe(parseSimpleTagValue(vtgBlock.xml, "FrameRate"), DEFAULT_FRAME_RATE_TICKS);
  if (frameRateTicks <= 0n) frameRateTicks = DEFAULT_FRAME_RATE_TICKS;
  var rect = parseFrameRect(parseSimpleTagValue(vtgBlock.xml, "FrameRect"));

  var layers = findSelectedLayers(parsed, vtgBlock, atgBlock, frameRateTicks, opts);
  var videoLayers = layers.filter(function (l) { return !l.isAudio; });
  var audioLayers = layers.filter(function (l) { return l.isAudio; });
  if (videoLayers.length === 0) {
    throw new Error("Camada selecionada nao encontrada na sequencia exportada.");
  }

  var firstTicks = layers[0].startTicks;
  var lastTicks = layers[0].endTicks;
  layers.forEach(function (l) {
    if (l.startTicks < firstTicks) firstTicks = l.startTicks;
    if (l.endTicks > lastTicks) lastTicks = l.endTicks;
  });
  var durationTicks = lastTicks - firstTicks;
  if (durationTicks <= 0n) durationTicks = frameRateTicks;

  var keptTracks = groupByTrack(videoLayers);

  // Só o .mogrt usa estes dados, e ele guarda uma camada só
  var info = inspectTrackItemSubgraph(parsed, videoLayers[0].vti);

  // Clone mutable XML map keyed by block index
  var editedXml = new Array(parsed.blocks.length);
  for (var bi = 0; bi < parsed.blocks.length; bi++) {
    editedXml[bi] = parsed.blocks[bi].xml;
  }

  // 1) Strip personal/local paths from Project ObjectID="1"
  var projBlock = parsed.byId["1"] || (parsed.byTag.Project || []).find(function (b) { return b.objectId; });
  if (projBlock) {
    editedXml[projBlock.index] = cleanProjectPrivacyProperties(editedXml[projBlock.index]);
  }

  // 2) Locate Proxy Sequence chain: VideoSequenceSource -> VideoClip -> MasterClip -> ClipProjectItem
  var vssList = parsed.byTag.VideoSequenceSource || [];
  var seqVss = null;
  for (var v = 0; v < vssList.length; v++) {
    if (vssList[v].xml.indexOf("ObjectURef=\"" + targetSeq.objectUid + "\"") !== -1) {
      seqVss = vssList[v];
      break;
    }
  }
  var assList = parsed.byTag.AudioSequenceSource || [];
  var seqAss = null;
  for (var a = 0; a < assList.length; a++) {
    if (assList[a].xml.indexOf("ObjectURef=\"" + targetSeq.objectUid + "\"") !== -1) {
      seqAss = assList[a];
      break;
    }
  }

  var seqVideoClip = null;
  if (seqVss && seqVss.objectId) {
    var vcList = parsed.byTag.VideoClip || [];
    for (var vci = 0; vci < vcList.length; vci++) {
      if (vcList[vci].xml.indexOf("<Source ObjectRef=\"" + seqVss.objectId + "\"/>") !== -1) {
        seqVideoClip = vcList[vci];
        break;
      }
    }
  }
  var seqAudioClip = null;
  if (seqAss && seqAss.objectId) {
    var acList = parsed.byTag.AudioClip || [];
    for (var aci = 0; aci < acList.length; aci++) {
      if (acList[aci].xml.indexOf("<Source ObjectRef=\"" + seqAss.objectId + "\"/>") !== -1) {
        seqAudioClip = acList[aci];
        break;
      }
    }
  }

  var seqMasterClip = null;
  if (seqVideoClip && seqVideoClip.objectId) {
    var mcList = parsed.byTag.MasterClip || [];
    for (var mci = 0; mci < mcList.length; mci++) {
      if (mcList[mci].xml.indexOf("ObjectRef=\"" + seqVideoClip.objectId + "\"") !== -1) {
        seqMasterClip = mcList[mci];
        break;
      }
    }
  }

  var seqClipProjItem = null;
  if (seqMasterClip && seqMasterClip.objectUid) {
    var cpiList = parsed.byTag.ClipProjectItem || [];
    for (var cpi = 0; cpi < cpiList.length; cpi++) {
      if (cpiList[cpi].xml.indexOf("<MasterClip ObjectURef=\"" + seqMasterClip.objectUid + "\"/>") !== -1) {
        seqClipProjItem = cpiList[cpi];
        break;
      }
    }
  }

  var targetName = opts.forMogrt ? "Proxy Sequence" : String(opts.templateSeqName || opts.clipName || "Augustinus Layer");

  if (seqVss) {
    editedXml[seqVss.index] = replaceSimpleTagValue(editedXml[seqVss.index], "OriginalDuration", durationTicks.toString());
  }
  if (seqAss) {
    editedXml[seqAss.index] = replaceSimpleTagValue(editedXml[seqAss.index], "OriginalDuration", durationTicks.toString());
  }
  if (seqVideoClip) {
    var pvc = removeSimpleTag(editedXml[seqVideoClip.index], "InPoint");
    pvc = removeSimpleTag(pvc, "OutPoint");
    editedXml[seqVideoClip.index] = pvc;
  }
  if (seqAudioClip) {
    var pac = removeSimpleTag(editedXml[seqAudioClip.index], "InPoint");
    pac = removeSimpleTag(pac, "OutPoint");
    editedXml[seqAudioClip.index] = pac;
  }
  if (seqMasterClip) {
    var pmc = replaceSimpleTagValue(editedXml[seqMasterClip.index], "Name", escapeXml(targetName));
    pmc = removeSelfClosingTagPrefix(pmc, "Markers");
    editedXml[seqMasterClip.index] = pmc;
  }
  if (seqClipProjItem) {
    editedXml[seqClipProjItem.index] = replaceSimpleTagValue(editedXml[seqClipProjItem.index], "Name", escapeXml(targetName));
  }

  // 3) Prune RootProjectItem to only the sequence's ClipProjectItem (or MasterClip fallback)
  var rootProjItem = (parsed.byTag.RootProjectItem || [])[0];
  if (rootProjItem && seqClipProjItem && seqClipProjItem.objectUid) {
    editedXml[rootProjItem.index] = cleanSectionBlock(
      editedXml[rootProjItem.index],
      "Items",
      "\n\t\t\t\t<Item Index=\"0\" ObjectURef=\"" + seqClipProjItem.objectUid + "\"/>\n\t\t\t"
    );
  }

  // 4) Clean target Sequence
  var sXml = editedXml[targetSeq.index];
  sXml = replaceSimpleTagValue(sXml, "Name", escapeXml(targetName));
  sXml = cleanSectionBlock(sXml, "LinkContainer", "\n\t\t\t");
  // Grupos feitos pelo usuário (Group) puxariam para o arquivo clipes que não foram escolhidos
  sXml = removeSectionTagBlock(sXml, "Groups");
  sXml = removeSelfClosingTagPrefix(sXml, "Markers");
  sXml = cleanSequenceProperties(sXml);
  editedXml[targetSeq.index] = sXml;

  // 5) Keep ONLY the VideoClipTracks that hold the selected items, renumbered from 0
  var vtgXml = editedXml[vtgBlock.index];
  vtgXml = cleanSectionBlock(
    vtgXml,
    "Tracks",
    trackRefs(keptTracks, "Track", "\t\t\t\t") + "\n\t\t\t"
  );
  vtgXml = replaceSimpleTagValue(vtgXml, "NextTrackID", String(keptTracks.length + 2));
  editedXml[vtgBlock.index] = vtgXml;

  keptTracks.forEach(function (kept, n) {
    var keptVideoTrack = parsed.byUid[kept.uid];
    if (!keptVideoTrack) return;
    editedXml[keptVideoTrack.index] = keepTrackItems(editedXml[keptVideoTrack.index], n, kept.items,
      keepTransitions(parsed, editedXml, kept.items, firstTicks), VIDEO_MEDIA_TYPE);
  });

  // 6) Keep the AudioClipTracks with selected audio, or 1 empty one (zero audio clips/transitions)
  if (atgBlock) {
    var audioTrackUids = extractTrackUidsFromGroup(atgBlock.xml);
    var keptAudio = audioLayers.length ? groupByTrack(audioLayers) : (audioTrackUids[0] ? [{ uid: audioTrackUids[0], items: [] }] : []);
    if (keptAudio.length) {
      var atgXml = editedXml[atgBlock.index];
      atgXml = cleanSectionBlock(
        atgXml,
        "Tracks",
        trackRefs(keptAudio, "Track", "\t\t\t\t") + "\n\t\t\t"
      );
      atgXml = replaceSimpleTagValue(atgXml, "NextTrackID", String(keptAudio.length + 2));
      editedXml[atgBlock.index] = atgXml;

      keptAudio.forEach(function (kept, n) {
        var keptAudioTrack = parsed.byUid[kept.uid];
        if (keptAudioTrack) {
          editedXml[keptAudioTrack.index] = keepTrackItems(editedXml[keptAudioTrack.index], n, kept.items,
            keepTransitions(parsed, editedXml, kept.items, firstTicks), AUDIO_MEDIA_TYPE);
        }
      });

      // Prune AudioTrackInlet.Sources to ONLY the kept audio tracks (otherwise MasterTrack keeps all deleted audio tracks alive!)
      var mtIdx = atgXml.indexOf("<MasterTrack ");
      if (mtIdx !== -1) {
        var mtEnd = atgXml.indexOf("/>", mtIdx);
        var mtId = mtEnd !== -1 ? parseAttr(atgXml.slice(mtIdx, mtEnd + 2), "ObjectRef") : "";
        var mtBlk = mtId ? parsed.byId[mtId] : null;
        if (mtBlk) {
          var inIdx = mtBlk.xml.indexOf("<Inlet ");
          var inEnd = inIdx !== -1 ? mtBlk.xml.indexOf("/>", inIdx) : -1;
          var inId = inEnd !== -1 ? parseAttr(mtBlk.xml.slice(inIdx, inEnd + 2), "ObjectRef") : "";
          var inBlk = inId ? parsed.byId[inId] : null;
          if (inBlk) {
            editedXml[inBlk.index] = cleanSectionBlock(
              editedXml[inBlk.index],
              "Sources",
              trackRefs(keptAudio, "Source", "\t\t\t") + "\n\t\t"
            );
          }
        }
      }
    }
  }

  // 7) Move the items so the earliest one starts at 0, keeping the distance between them
  layers.forEach(function (l) {
    var vtiXml = editedXml[l.vti.index];
    var newStart = l.startTicks - firstTicks;
    var newEnd = l.endTicks - firstTicks;
    if (newEnd <= newStart) newEnd = newStart + frameRateTicks;
    vtiXml = shiftTrackItem(vtiXml, newStart, newEnd);
    vtiXml = removeSectionTagBlock(vtiXml, "Markers");
    editedXml[l.vti.index] = vtiXml;
  });

  // 8) Reachability BFS from Project (ObjectID="1") using edited XMLs
  var reachable = new Uint8Array(parsed.blocks.length);
  var startBlock = projBlock || parsed.blocks[0];
  var bfs = [];
  if (startBlock) {
    reachable[startBlock.index] = 1;
    bfs.push(startBlock);
  }
  while (bfs.length > 0) {
    var cur = bfs.shift();
    var curXml = editedXml[cur.index];
    var refs = collectObjectRefs(curXml).concat(collectObjectURefs(curXml));
    for (var r = 0; r < refs.length; r++) {
      var nb = parsed.byId[refs[r]] || parsed.byUid[refs[r]];
      if (nb && !reachable[nb.index]) {
        reachable[nb.index] = 1;
        bfs.push(nb);
      }
    }
  }

  // Um clipe desta timeline que não foi escolhido não pode ir: melhor avisar agora do que na hora de usar.
  // Os clipes de dentro de um Nest escolhido são de outra sequência e vão com ele.
  var chosen = Object.create(null);
  layers.forEach(function (l) { chosen[l.vti.objectId] = true; });
  [vtgBlock, atgBlock].forEach(function (group) {
    if (group) extractTrackUidsFromGroup(group.xml).forEach(function (uid) {
      if (parsed.byUid[uid]) extractTrackItemRefsFromTrack(parsed.byUid[uid].xml).forEach(function (id) {
        if (parsed.byId[id] && reachable[parsed.byId[id].index] && !chosen[id]) {
          throw new Error("Não consegui separar a seleção do resto da timeline. Nada foi salvo.");
        }
      });
    });
  });

  var outParts = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\" ?>",
    "<PremiereData Version=\"3\">",
    "\t<Project ObjectRef=\"" + ((projBlock && projBlock.objectId) || "1") + "\"/>"
  ];
  for (var oi = 0; oi < parsed.blocks.length; oi++) {
    var blkOut = parsed.blocks[oi];
    // Skip original self-closing <Project ObjectRef="1"/> since we emit it explicitly
    if (blkOut.tag === "Project" && !blkOut.objectId) continue;
    if (reachable[oi]) outParts.push(editedXml[oi]);
  }
  outParts.push("</PremiereData>");
  var finalXml = restoreSharedBinaries(outParts.join("\n") + "\n", parsed.blocks);

  return {
    xml: finalXml,
    gzBuffer: zlib.gzipSync(Buffer.from(finalXml, "utf8")),
    seqUid: targetSeq.objectUid,
    isGraphic: info.isGraphic,
    layerCount: videoLayers.length,
    audioCount: audioLayers.length,
    trackCount: keptTracks.length,
    audioTrackCount: groupByTrack(audioLayers).length,
    durationTicks: durationTicks,
    frameRateTicks: frameRateTicks,
    width: rect.width,
    height: rect.height,
    textComponents: info.textComponents,
    usedEffects: info.usedEffects,
    usedFonts: info.usedFonts
  };
}

var BINARY_TAG = /<([A-Za-z_][\w.]*)([^<>]*\sBinaryHash="([^"]+)"[^<>]*?)(?:\/>|>([^<]*)<\/\1>)/g;

/**
 * O Premiere grava um dado binário repetido uma vez só: nas outras vezes fica <Tag BinaryHash="..."/>.
 * Se o clipe que trazia o dado não vai junto, a primeira referência que sobra recebe o dado;
 * sem isso o Premiere diz que o arquivo está danificado.
 */
function restoreSharedBinaries(xml, sourceBlocks) {
  if (xml.indexOf("BinaryHash=") === -1) return xml;
  var data = Object.create(null);
  sourceBlocks.forEach(function (b) {
    if (b.xml.indexOf("BinaryHash=") === -1) return;
    b.xml.replace(BINARY_TAG, function (all, tag, attrs, hash, body) {
      if (body && body.trim() && !data[hash]) data[hash] = body;
      return all;
    });
  });
  var written = Object.create(null);
  return xml.replace(BINARY_TAG, function (all, tag, attrs, hash, body) {
    if (body && body.trim()) { written[hash] = true; return all; }
    if (written[hash]) return all;
    if (!data[hash]) throw new Error("O projeto exportado pelo Premiere veio sem parte dos dados de um efeito. Nada foi salvo; tente gravar de novo.");
    written[hash] = true;
    return "<" + tag + attrs + ">" + data[hash] + "</" + tag + ">";
  });
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildZipBuffer(entries) {
  var localParts = [];
  var centralParts = [];
  var offset = 0;

  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    var nameBuf = Buffer.from(String(entry.name || ""), "utf8");
    var dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || "");
    var shouldCompress = entry.compress !== false;
    var method = shouldCompress ? 8 : 0;
    var compBuf = shouldCompress ? zlib.deflateRawSync(dataBuf) : dataBuf;
    var sum = crc32(dataBuf);

    // Local File Header (30 bytes + name)
    var lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10); // mod time
    lh.writeUInt16LE(0x5421, 12); // mod date
    lh.writeUInt32LE(sum, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28); // extra len

    localParts.push(lh, nameBuf, compBuf);

    // Central Directory Header (46 bytes + name)
    var ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4); // version made by
    ch.writeUInt16LE(20, 6); // version needed
    ch.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(sum, 16);
    ch.writeUInt32LE(compBuf.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30); // extra len
    ch.writeUInt16LE(0, 32); // comment len
    ch.writeUInt16LE(0, 34); // disk start
    ch.writeUInt16LE(0, 36); // internal attrs
    ch.writeUInt32LE(0, 38); // external attrs
    ch.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + compBuf.length;
  }

  var cdBuf = Buffer.concat(centralParts);
  var eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat(localParts.concat([cdBuf, eocd]));
}

function makePngChunk(type, data) {
  var typeBuf = Buffer.from(type, "ascii");
  var lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  var crcInput = Buffer.concat([typeBuf, data]);
  var crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildMinimalPngBuffer(width, height) {
  var w = Math.max(16, Math.min(512, Math.floor(Number(width) || 160)));
  var h = Math.max(16, Math.min(512, Math.floor(Number(height) || 90)));
  var sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // Dark obsidian background (#0c0e14) with subtle gold border (#c9a24b)
  var stride = 1 + w * 3;
  var raw = Buffer.alloc(stride * h);
  for (var y = 0; y < h; y++) {
    var rowOff = y * stride;
    raw[rowOff] = 0; // filter type None
    for (var x = 0; x < w; x++) {
      var isBorder = (x === 1 || x === w - 2 || y === 1 || y === h - 2);
      var p = rowOff + 1 + x * 3;
      if (isBorder) {
        raw[p] = 0xc9;
        raw[p + 1] = 0xa2;
        raw[p + 2] = 0x4b;
      } else {
        raw[p] = 0x0c;
        raw[p + 1] = 0x0e;
        raw[p + 2] = 0x14;
      }
    }
  }
  var idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0))
  ]);
}

function generateUuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  var b = crypto.randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  var hex = b.toString("hex");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

function buildMogrtFromPrproj(prprojInput, opts) {
  opts = opts || {};
  var name = String(opts.name || opts.clipName || "Augustinus Layer").replace(/\0/g, "").trim() || "Augustinus Layer";
  var safeBase = sanitizeMogrtFileBase(name);
  if (Array.isArray(opts.layers) && opts.layers.length > 1) {
    throw new Error("O .mogrt guarda uma camada só. Para salvar as " + opts.layers.length + " camadas juntas, use a opção 'Camada como Nest (.prproj)'.");
  }
  var extracted = extractIsolatedLayerPrproj(prprojInput, Object.assign({}, opts, { forMogrt: true }));

  if (!extracted.isGraphic) {
    throw new Error("A camada selecionada não é um Texto/Graphic nativo do Premiere. Para vídeos ou camadas de ajuste, use a opção 'Camada como Nest (.prproj)'.");
  }

  var fpsExact = Number(TICKS_PER_SECOND) / Number(extracted.frameRateTicks);
  var fpsRounded = Math.max(1, Math.round(fpsExact || 30));
  var durationFrames = Math.max(1, Number((extracted.durationTicks + extracted.frameRateTicks / 2n) / extracted.frameRateTicks));

  var clientControls = [];
  for (var i = 0; i < extracted.textComponents.length; i++) {
    var tc = extracted.textComponents[i];
    clientControls.push({
      alternateRectInfo: { compId: -1, isEnabled: false, layerId: -1 },
      canAnimate: false,
      fonteditinfo: {
        capPropFontEdit: false,
        capPropFontFauxStyleEdit: false,
        capPropFontSizeEdit: false,
        fontEditValue: "",
        fontFSAllCapsValue: false,
        fontFSBoldValue: false,
        fontFSItalicValue: false,
        fontFSSmallCapsValue: false,
        fontSizeEditValue: 0
      },
      id: String(3 + i),
      type: 6,
      uiName: { strDB: [{ localeString: "en_US", str: "TextLayer" }] },
      uiSuffix: { strDB: [{ localeString: "en_US", str: "" }] },
      uiToolTip: { strDB: [{ localeString: "en_US", str: "" }] },
      value: { strDB: [{ localeString: "en_US", str: tc.instanceName || name }] }
    });
  }

  var tags = name.split(/\s+/).filter(Boolean).slice(0, 6);
  var definition = {
    aelibCompliantVersion: "0",
    apiVersion: "2.2",
    authorApp: "ppro",
    authorID: "",
    capsuleID: generateUuid(),
    capsuleName: name,
    capsuleNameLocalized: { strDB: [{ localeString: "en_US", str: name }] },
    capsuleTags: tags,
    clientControls: clientControls,
    description: "",
    internalEffectsOnlyVersion: "0",
    licenseID: "",
    mobileCompatibilityVersion: "0",
    platformSupport: [],
    responsiveDesignVersion: "0",
    sourceInfoLocalized: {
      en_US: {
        alphachanneltype: 1,
        alphamattecolorb: 0,
        alphamattecolorg: 0,
        alphamattecolorr: 0,
        anywhereassetrequestinfo: {
          mAssetInfo: { mAssetIdentifier: "", mProductionIdentifier: "", mProductionRevision: "" },
          mServerConnectInfo: { mAuthToken: "", mEARPort: "", mUserName: "" }
        },
        anywhereproductionrequestinfo: {
          mProductionInfo: { mDisplayName: "", mProductionIdentifier: "", mRevision: "" },
          mServerConnectInfo: { mAuthToken: "", mEARPort: "", mUserName: "" }
        },
        appspecificsourceinfo: "",
        audiochannellayout: [],
        audiosamplerate: { ticksperframe: 9223372036854775807 },
        capsuleparams: { capParams: [] },
        colorAwareEffectsEnabled: 0,
        colorSpace: {
          baseColorProfile: { colorProfileName: "BT.709 RGB Full" },
          baseProfileType: 1
        },
        contentcredentialsinfo: "",
        currenttime: { scale: 1, value: 0 },
        duration: { scale: fpsRounded, value: durationFrames },
        enableLogColorManagement: false,
        fieldtype: 0,
        framerate: { ticksperframe: Number(extracted.frameRateTicks) },
        framesize: {
          size: { x: extracted.width, y: extracted.height },
          topleft: { x: 0, y: 0 }
        },
        graphicsWhiteLuminance: 100,
        hasFrozenUnstretchableRegions: false,
        hasaudio: false,
        hasvideo: true,
        id: extracted.seqUid,
        initialcontentstate: "00000000-0000-0000-0000-000000000000",
        inpoint: { scale: 1, value: -400000 },
        isdropframe: false,
        ismedia: false,
        isxmpwritable: false,
        mediaproducerdescription: "",
        missingassets: {
          missAssetsOfflineMasks: false,
          missAssetsPropMissingFonts: [],
          missAssetsPropMissingFootage: [],
          missAssetsPropMissingPlugins: []
        },
        name: "",
        nativefieldtype: 4,
        outpoint: { scale: 1, value: -400000 },
        parentprojectfile: "",
        pixelaspectratio: { denominator: 1, numerator: 1 },
        pixelformatlist: [],
        sourceBitrate: 0,
        starttime: { scale: 1, value: 0 },
        supportsvideorenderingsessions: false,
        teamProjectName: "",
        workinpoint: { scale: 1, value: -400000 },
        workoutpoint: { scale: 1, value: -400000 }
      }
    },
    typekitOnlyVersion: "0",
    usedCompRenderers: [],
    usedEffects: extracted.usedEffects,
    usedFileTypes: [],
    usedFontsLocalized: { en_US: extracted.usedFonts }
  };

  var prgraphicBuf = buildZipBuffer([
    { name: safeBase + ".prproj", data: extracted.gzBuffer, compress: false }
  ]);
  var mogrtBuffer = buildZipBuffer([
    { name: "definition.json", data: Buffer.from(JSON.stringify(definition), "utf8"), compress: true },
    { name: "project.prgraphic", data: prgraphicBuf, compress: true },
    { name: "thumb.png", data: buildMinimalPngBuffer(160, 90), compress: true }
  ]);

  return {
    mogrtBuffer: mogrtBuffer,
    definition: definition,
    extracted: extracted,
    safeBase: safeBase
  };
}

function buildIsolatedPrprojFromExport(prprojInput, opts) {
  opts = opts || {};
  var extracted = extractIsolatedLayerPrproj(prprojInput, Object.assign({}, opts, { forMogrt: false }));
  return {
    prprojBuffer: extracted.gzBuffer,
    xml: extracted.xml,
    extracted: extracted
  };
}

module.exports = {
  sanitizeMogrtFileBase: sanitizeMogrtFileBase,
  resolveUniqueFilePath: resolveUniqueFilePath,
  readPrprojXml: readPrprojXml,
  parsePremiereDataBlocks: parsePremiereDataBlocks,
  buildZipBuffer: buildZipBuffer,
  buildMinimalPngBuffer: buildMinimalPngBuffer,
  extractIsolatedLayerPrproj: extractIsolatedLayerPrproj,
  buildMogrtFromPrproj: buildMogrtFromPrproj,
  buildIsolatedPrprojFromExport: buildIsolatedPrprojFromExport
};
