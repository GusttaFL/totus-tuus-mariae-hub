"use strict";

var https = require("https");
var dns = require("dns");
var net = require("net");
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var cp = require("child_process");
var guard = require("./local-guard");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));

var MAX_REDIRECTS = 3;
var DEFAULT_TIMEOUT_MS = 12000;
var MAX_SVG_BYTES = 2 * 1024 * 1024; // 2 MB

var MAX_DOWNLOAD_BYTES_BY_KIND = {
  json: 8 * 1024 * 1024,
  svg: MAX_SVG_BYTES,
  icon: 4 * 1024 * 1024,
  image: 25 * 1024 * 1024,
  audio: 40 * 1024 * 1024,
  video: 120 * 1024 * 1024
};

// Strict per-provider HTTPS domain allowlist (exact hostname or leading dot safe suffix)
var PROVIDER_ALLOWLIST = {
  openverse: ["api.openverse.org", ".openverse.org", "commons.wikimedia.org", "upload.wikimedia.org", ".wikimedia.org", "freesound.org", "cdn.freesound.org", "prod-1.storage.jamendo.com", "usercontent.jamendo.com", ".jamendo.com", "live.staticflickr.com", ".staticflickr.com", "images.rawpixel.com", "images.metmuseum.org", "www.artic.edu"],
  wikimedia: ["commons.wikimedia.org", "upload.wikimedia.org", ".wikimedia.org"],
  met: ["collectionapi.metmuseum.org", "images.metmuseum.org"],
  artic: ["api.artic.edu", "www.artic.edu", "lakeimagesweb.artic.edu"],
  cleveland: ["openaccess-api.clevelandart.org", "openaccess-cdn.clevelandart.org"],
  loc: ["www.loc.gov", "tile.loc.gov", "cdn.loc.gov"],
  archive: ["archive.org", ".archive.org"],
  incompetech: ["incompetech.com", "www.incompetech.com"],
  iconify: ["api.iconify.design"],
  simpleicons: ["cdn.jsdelivr.net", "cdn.simpleicons.org", "raw.githubusercontent.com"],
  nasa: ["images-api.nasa.gov", "images-assets.nasa.gov", "api.nasa.gov"],
  pixabay: ["pixabay.com", "cdn.pixabay.com", ".pixabay.com"],
  pexels: ["api.pexels.com", "images.pexels.com", "videos.pexels.com", ".pexels.com"],
  freesound: ["freesound.org", "cdn.freesound.org"],
  jamendo: ["api.jamendo.com", "prod-1.storage.jamendo.com", ".jamendo.com"],
  smithsonian: ["api.si.edu", "ids.si.edu", ".si.edu"],
  unsplash: ["api.unsplash.com", "images.unsplash.com", ".unsplash.com"],
  gemini: ["generativelanguage.googleapis.com"],
  lexicon_wiktionary_pt: ["pt.wiktionary.org"],
  lexicon_wiktionary_en: ["en.wiktionary.org"],
  lexicon_mymemory: ["api.mymemory.translated.net"],
  lexicon_dictionaryapi: ["api.dictionaryapi.dev"],
  lexicon_datamuse: ["api.datamuse.com"]
};

var WATCHDOG_PROBES = {
  openverse: { url: "https://api.openverse.org/v1/audio/?q=piano&page_size=1", expect: "json" },
  wikimedia: { url: "https://commons.wikimedia.org/w/api.php?action=query&meta=siteinfo&format=json", expect: "json" },
  met: { url: "https://collectionapi.metmuseum.org/public/collection/v1/departments", expect: "json" },
  artic: { url: "https://api.artic.edu/api/v1/artworks?limit=1&fields=id,title", expect: "json" },
  cleveland: { url: "https://openaccess-api.clevelandart.org/api/artworks/?limit=1", expect: "json" },
  loc: { url: "https://www.loc.gov/photos/?fo=json&c=1&q=history", expect: "json" },
  archive: { url: "https://archive.org/advancedsearch.php?q=mediatype%3Aaudio&output=json&rows=1", expect: "json" },
  incompetech: { url: "https://incompetech.com/music/royalty-free/pieces.json", expect: "json", maxBytes: 2 * 1024 * 1024 },
  iconify: { url: "https://api.iconify.design/collections", expect: "json" },
  simpleicons: { url: "https://cdn.simpleicons.org/youtube/ffffff", expect: "svg" },
  nasa: { url: "https://images-api.nasa.gov/search?q=earth&page_size=1", expect: "json" },
  pixabay: { url: "https://pixabay.com/api/", expect: "reachability" },
  pexels: { url: "https://api.pexels.com/v1/curated?per_page=1", expect: "reachability" },
  freesound: { url: "https://freesound.org/apiv2/search/text/?query=bell&page_size=1", expect: "reachability" },
  jamendo: { url: "https://api.jamendo.com/v3.0/tracks/?limit=1&format=json", expect: "reachability" },
  smithsonian: { url: "https://api.si.edu/openaccess/api/v1.0/search?q=art&rows=1", expect: "reachability" },
  unsplash: { url: "https://api.unsplash.com/photos?per_page=1", expect: "reachability" }
};

var DANGEROUS_SVG_TAGS = {
  script: true,
  foreignobject: true,
  iframe: true,
  object: true,
  embed: true,
  applet: true,
  meta: true,
  link: true,
  base: true,
  audio: true,
  video: true
};

function isHostInAllowlist(hostname, providerId) {
  var list = PROVIDER_ALLOWLIST[String(providerId || "").toLowerCase()];
  if (!list || !list.length) return false;
  var host = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.indexOf("..") !== -1) return false;
  if (net.isIP(host)) return false; // Never allow bare IP literals for external providers

  for (var i = 0; i < list.length; i++) {
    var rule = list[i].toLowerCase();
    if (rule.charAt(0) === ".") {
      var suffix = rule.slice(1);
      if (host === suffix || (host.length > rule.length && host.slice(-rule.length) === rule)) {
        return true;
      }
    } else if (host === rule) {
      return true;
    }
  }
  return false;
}

function isPrivateOrReservedIpv4(ip) {
  var parts = ip.split(".");
  if (parts.length !== 4) return true;
  var o = [];
  for (var i = 0; i < 4; i++) {
    var n = Number(parts[i]);
    if (!isFinite(n) || n < 0 || n > 255) return true;
    o.push(n);
  }
  if (o[0] === 0) return true;                              // 0.0.0.0/8
  if (o[0] === 10) return true;                             // 10.0.0.0/8
  if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return true; // CGNAT 100.64.0.0/10
  if (o[0] === 127) return true;                            // 127.0.0.0/8 loopback
  if (o[0] === 169 && o[1] === 254) return true;            // 169.254.0.0/16 link-local / cloud metadata
  if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return true; // 172.16.0.0/12
  if (o[0] === 192 && o[1] === 168) return true;            // 192.168.0.0/16
  if (o[0] === 192 && o[1] === 0 && o[2] === 2) return true; // TEST-NET-1
  if (o[0] === 198 && (o[1] === 18 || o[1] === 19)) return true; // benchmarking
  if (o[0] >= 224) return true;                             // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(rawIp) {
  var ip = String(rawIp || "").trim().toLowerCase();
  if (!ip) return true;
  // Strip IPv6 zone id (e.g., fe80::1%eth0)
  var pct = ip.indexOf("%");
  if (pct !== -1) ip = ip.slice(0, pct);

  var ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrReservedIpv4(ip);
  if (ver === 6) {
    if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.indexOf("::ffff:") === 0) {
      var tail = ip.slice(7);
      if (net.isIP(tail) === 4) return isPrivateOrReservedIpv4(tail);
      // Hex form ::ffff:7f00:0001
      var hexParts = tail.split(":");
      if (hexParts.length === 2) {
        var hi = parseInt(hexParts[0], 16);
        var lo = parseInt(hexParts[1], 16);
        if (isFinite(hi) && isFinite(lo)) {
          var v4 = ((hi >> 8) & 255) + "." + (hi & 255) + "." + ((lo >> 8) & 255) + "." + (lo & 255);
          return isPrivateOrReservedIpv4(v4);
        }
      }
      return true;
    }
    var first = parseInt(ip.split(":")[0] || "0", 16);
    if (!isFinite(first)) return true;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function validateProviderUrl(urlStr, providerId) {
  if (typeof urlStr !== "string" || !urlStr.trim()) {
    return { ok: false, reason: "invalid_url", error: "URL vazia ou inválida." };
  }
  var parsed;
  try {
    parsed = new URL(urlStr.trim());
  } catch (_e) {
    return { ok: false, reason: "invalid_url", error: "URL malformada." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "protocol_blocked", error: "Apenas HTTPS é permitido (bloqueado: " + parsed.protocol + ")." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials_blocked", error: "Credenciais embutidas na URL são bloqueadas." };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, reason: "port_blocked", error: "Porta não padrão bloqueada: " + parsed.port };
  }
  if (!isHostInAllowlist(parsed.hostname, providerId)) {
    return {
      ok: false,
      reason: "host_not_allowed",
      error: "Domínio fora da allowlist do provedor " + String(providerId) + ": " + parsed.hostname
    };
  }
  return { ok: true, url: parsed };
}

function asciiPrefix(buf, len) {
  var end = Math.min(buf.length, len || 64);
  return buf.slice(0, end).toString("latin1").toLowerCase();
}

function hasForbiddenExecutableSignature(buf) {
  if (!buf || buf.length < 2) return null;
  if (buf[0] === 0x4d && buf[1] === 0x5a) return "Executável Windows (MZ/PE) detectado";
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return "Executável ELF detectado";
  if (buf.length >= 4) {
    var be = buf.readUInt32BE(0);
    if (be === 0xfeedface || be === 0xfeedfacf || be === 0xcafebabe || be === 0xcffaedfe) {
      return "Binário Mach-O/Java detectado";
    }
    if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
      return "Arquivo ZIP/Office/JAR bloqueado (não é mídia pura)";
    }
    if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
      return "Arquivo PDF bloqueado (esperada mídia)";
    }
    if (buf[0] === 0x52 && buf[1] === 0x61 && buf[2] === 0x72 && buf[3] === 0x21) {
      return "Arquivo RAR bloqueado";
    }
    if (buf[0] === 0x37 && buf[1] === 0x7a && buf[2] === 0xbc && buf[3] === 0xaf) {
      return "Arquivo 7-Zip bloqueado";
    }
  }
  return null;
}

function containsScriptPolyglot(buf) {
  var head = asciiPrefix(buf, 2048);
  var tail = buf.length > 2048 ? buf.slice(Math.max(0, buf.length - 1024)).toString("latin1").toLowerCase() : "";
  var probes = ["<script", "javascript:", "vbscript:", "<!doctype html", "<html", "<?php"];
  for (var i = 0; i < probes.length; i++) {
    if (head.indexOf(probes[i]) !== -1 || tail.indexOf(probes[i]) !== -1) {
      return probes[i];
    }
  }
  return null;
}

function inspectMagicBytes(buf, expectedKind) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) {
    return { ok: false, reason: "empty_or_short", error: "Arquivo vazio ou truncado." };
  }
  var execHit = hasForbiddenExecutableSignature(buf);
  if (execHit) {
    return { ok: false, reason: "dangerous_signature", error: execHit };
  }

  var kind = String(expectedKind || "").toLowerCase();
  var head = asciiPrefix(buf, 256).replace(/^\s+/, "");

  // Reject HTML phishing/defacement disguised as media
  if (head.indexOf("<!doctype html") === 0 || head.indexOf("<html") === 0 || head.indexOf("<head") === 0 || head.indexOf("<script") === 0) {
    return { ok: false, reason: "html_spoof", error: "Página HTML/script disfarçada de arquivo de mídia." };
  }

  if (kind === "svg") {
    if (head.indexOf("<svg") === -1 && head.indexOf("<?xml") !== 0) {
      return { ok: false, reason: "invalid_svg", error: "Conteúdo não é um SVG válido." };
    }
    return { ok: true, detectedExt: ".svg" };
  }

  // Image signatures
  var isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  var isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  var isGif = head.indexOf("gif87a") === 0 || head.indexOf("gif89a") === 0;
  var isWebp = buf.length >= 12 && buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WEBP";
  var isTiff = (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) || (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a);

  // Audio / Video signatures
  var isId3 = buf.slice(0, 3).toString("ascii") === "ID3";
  var isMp3Sync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
  var isWav = buf.length >= 12 && buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WAVE";
  var isOgg = buf.slice(0, 4).toString("ascii") === "OggS";
  var isFlac = buf.slice(0, 4).toString("ascii") === "fLaC";
  var isMp4Ftyp = buf.length >= 12 && buf.slice(4, 8).toString("ascii") === "ftyp";
  var isWebmMkv = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;

  if (kind === "image" || kind === "icon") {
    if (isPng || isJpeg || isGif || isWebp || isTiff) {
      var poly = containsScriptPolyglot(buf);
      if (poly) {
        return { ok: false, reason: "polyglot_detected", error: "Imagem rejeitada: marcador suspeito detectado (" + poly + ")." };
      }
      var ext = isPng ? ".png" : (isJpeg ? ".jpg" : (isWebp ? ".webp" : (isGif ? ".gif" : ".tif")));
      return { ok: true, detectedExt: ext };
    }
    if (head.indexOf("<svg") !== -1 || head.indexOf("<?xml") === 0) {
      return { ok: true, detectedExt: ".svg" };
    }
    return { ok: false, reason: "bad_image_magic", error: "Assinatura binária de imagem inválida ou não suportada." };
  }

  if (kind === "audio") {
    if (isId3 || isMp3Sync) return { ok: true, detectedExt: ".mp3" };
    if (isWav) return { ok: true, detectedExt: ".wav" };
    if (isOgg) return { ok: true, detectedExt: ".ogg" };
    if (isFlac) return { ok: true, detectedExt: ".flac" };
    if (isMp4Ftyp) return { ok: true, detectedExt: ".m4a" };
    return { ok: false, reason: "bad_audio_magic", error: "Assinatura binária de áudio inválida ou não suportada." };
  }

  if (kind === "video") {
    var isOgv = isOgg;
    var movAtom = buf.length >= 8 ? buf.slice(4, 8).toString("ascii") : "";
    var isMov = (movAtom === "moov" || movAtom === "wide" || movAtom === "free" || movAtom === "mdat");
    var isAvi = buf.length >= 12 && buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "AVI ";
    if (isMp4Ftyp) return { ok: true, detectedExt: ".mp4" };
    if (isWebmMkv) return { ok: true, detectedExt: ".webm" };
    if (isOgv) return { ok: true, detectedExt: ".ogv" };
    if (isMov) return { ok: true, detectedExt: ".mov" };
    if (isAvi) return { ok: true, detectedExt: ".avi" };
    return { ok: false, reason: "bad_video_magic", error: "Assinatura binária de vídeo inválida ou não suportada." };
  }

  return { ok: false, reason: "unknown_kind", error: "Tipo de mídia esperado desconhecido." };
}

// Linear O(N) SVG sanitizer (NO backtracking regexes / ReDoS safe)
function sanitizeSvgContent(svgText) {
  if (typeof svgText !== "string") {
    return { ok: false, error: "SVG deve ser texto." };
  }
  var bytes = Buffer.byteLength(svgText, "utf8");
  if (bytes === 0 || bytes > MAX_SVG_BYTES) {
    return { ok: false, error: "SVG vazio ou excede o limite de 2 MB." };
  }
  if (svgText.indexOf("\0") !== -1) {
    return { ok: false, error: "SVG contém byte NUL inválido." };
  }
  var lower = svgText.toLowerCase();
  if (lower.indexOf("<svg") === -1) {
    return { ok: false, error: "Tag raiz <svg> ausente." };
  }

  var out = [];
  var i = 0;
  var len = svgText.length;
  var skipTagStack = null;
  var removedCount = 0;

  while (i < len) {
    var lt = svgText.indexOf("<", i);
    if (lt === -1) {
      if (!skipTagStack) out.push(svgText.slice(i));
      break;
    }
    if (!skipTagStack && lt > i) {
      out.push(svgText.slice(i, lt));
    }

    // XML comments
    if (svgText.slice(lt, lt + 4) === "<!--") {
      var cEnd = svgText.indexOf("-->", lt + 4);
      if (cEnd === -1) break;
      i = cEnd + 3;
      continue;
    }
    // Strip DOCTYPE / ENTITY / processing instructions
    if (svgText.slice(lt, lt + 2) === "<!" || svgText.slice(lt, lt + 2) === "<?") {
      var piEnd = svgText.indexOf(">", lt + 2);
      if (piEnd === -1) break;
      var header = svgText.slice(lt, lt + 10).toLowerCase();
      if (header.indexOf("<?xml") === 0 && !skipTagStack) {
        // Drop XML decl with external references; keep safe minimal none
        removedCount++;
      } else {
        removedCount++;
      }
      i = piEnd + 1;
      continue;
    }

    // Find end of tag respecting quotes (linear scan)
    var gt = -1;
    var quote = "";
    for (var p = lt + 1; p < len; p++) {
      var ch = svgText.charAt(p);
      if (quote) {
        if (ch === quote) quote = "";
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") { gt = p; break; }
      }
    }
    if (gt === -1) break;

    var inner = svgText.slice(lt + 1, gt);
    i = gt + 1;
    var trimmed = inner.trim();
    if (!trimmed) continue;

    var isClosing = trimmed.charAt(0) === "/";
    var isSelfClosing = trimmed.charAt(trimmed.length - 1) === "/";
    var body = isClosing ? trimmed.slice(1).trim() : (isSelfClosing ? trimmed.slice(0, -1).trim() : trimmed);

    // Extract tag name (first token)
    var sp = 0;
    while (sp < body.length && !/[\s/>]/.test(body.charAt(sp))) sp++;
    var tagName = body.slice(0, sp).toLowerCase();
    var localName = tagName.indexOf(":") !== -1 ? tagName.split(":").pop() : tagName;

    if (skipTagStack) {
      if (isClosing && localName === skipTagStack) {
        skipTagStack = null;
      }
      continue;
    }

    if (DANGEROUS_SVG_TAGS[localName]) {
      removedCount++;
      if (!isClosing && !isSelfClosing) {
        skipTagStack = localName;
      }
      continue;
    }

    if (isClosing) {
      out.push("</" + tagName + ">");
      continue;
    }

    // Parse attributes linearly and keep only safe ones
    var attrStr = body.slice(sp);
    var safeAttrs = [];
    var aIdx = 0;
    var aLen = attrStr.length;
    while (aIdx < aLen) {
      while (aIdx < aLen && /\s/.test(attrStr.charAt(aIdx))) aIdx++;
      if (aIdx >= aLen) break;
      var nameStart = aIdx;
      while (aIdx < aLen && !/[\s=]/.test(attrStr.charAt(aIdx))) aIdx++;
      var attrName = attrStr.slice(nameStart, aIdx);
      while (aIdx < aLen && /\s/.test(attrStr.charAt(aIdx))) aIdx++;
      if (attrStr.charAt(aIdx) !== "=") continue;
      aIdx++;
      while (aIdx < aLen && /\s/.test(attrStr.charAt(aIdx))) aIdx++;
      var attrVal = "";
      var qCh = attrStr.charAt(aIdx);
      if (qCh === '"' || qCh === "'") {
        aIdx++;
        var vStart = aIdx;
        while (aIdx < aLen && attrStr.charAt(aIdx) !== qCh) aIdx++;
        attrVal = attrStr.slice(vStart, aIdx);
        if (aIdx < aLen) aIdx++;
      } else {
        var uStart = aIdx;
        while (aIdx < aLen && !/\s/.test(attrStr.charAt(aIdx))) aIdx++;
        attrVal = attrStr.slice(uStart, aIdx);
      }

      var anLow = attrName.toLowerCase();
      var avLow = attrVal.trim().toLowerCase();

      // Block ALL inline event handlers (on*)
      if (anLow.indexOf("on") === 0) { removedCount++; continue; }
      // Block executable protocols anywhere
      if (avLow.indexOf("javascript:") !== -1 || avLow.indexOf("vbscript:") !== -1 || avLow.indexOf("data:text/html") !== -1) {
        removedCount++;
        continue;
      }
      // Block external URLs in href/xlink:href/src (allow only internal #id refs and safe xmlns)
      if (anLow === "href" || anLow === "xlink:href" || anLow === "src") {
        if (avLow.charAt(0) !== "#") {
          removedCount++;
          continue;
        }
      }
      // Block @import, expression(), or external url() inside style attribute
      if (anLow === "style") {
        if (avLow.indexOf("@import") !== -1 || avLow.indexOf("expression(") !== -1 || avLow.indexOf("url(http") !== -1 || avLow.indexOf("url(\"http") !== -1 || avLow.indexOf("url('http") !== -1 || avLow.indexOf("url(//") !== -1) {
          removedCount++;
          continue;
        }
      }

      var escapedVal = attrVal.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, "&amp;").replace(/"/g, "&quot;");
      safeAttrs.push(attrName + '="' + escapedVal + '"');
    }

    // Drop <style> text content containing @import/external urls
    if (localName === "style") {
      if (!isSelfClosing) {
        var styleClose = lower.indexOf("</style", i);
        if (styleClose !== -1) {
          var styleBody = svgText.slice(i, styleClose);
          var sbLow = styleBody.toLowerCase();
          var styleCloseEnd = svgText.indexOf(">", styleClose);
          if (sbLow.indexOf("@import") !== -1 || sbLow.indexOf("expression(") !== -1 || sbLow.indexOf("http://") !== -1 || sbLow.indexOf("https://") !== -1 || sbLow.indexOf("javascript:") !== -1) {
            removedCount++;
          } else {
            out.push("<style>" + styleBody + "</style>");
          }
          i = styleCloseEnd === -1 ? len : styleCloseEnd + 1;
          continue;
        }
      }
    }

    out.push("<" + tagName + (safeAttrs.length ? " " + safeAttrs.join(" ") : "") + (isSelfClosing ? " />" : ">"));
  }

  var sanitized = out.join("").trim();
  if (sanitized.toLowerCase().indexOf("<svg") === -1) {
    return { ok: false, error: "SVG inválido após sanitização." };
  }
  return { ok: true, svg: sanitized, removedCount: removedCount };
}

function createSafeDnsLookup(customLookup) {
  var lookupFn = customLookup || dns.lookup;
  return function (hostname, opts, cb) {
    var callback = typeof opts === "function" ? opts : cb;
    var options = typeof opts === "object" && opts ? opts : {};
    lookupFn(hostname, Object.assign({}, options, { all: true }), function (err, addresses) {
      if (err) return callback(err);
      var list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: net.isIP(addresses) }];
      if (!list.length) {
        return callback(new Error("DNS não retornou endereço para " + hostname));
      }
      for (var i = 0; i < list.length; i++) {
        if (isPrivateOrReservedIp(list[i].address)) {
          var ssrfErr = new Error("SSRF/DNS rebinding bloqueado: IP privado/reservado (" + list[i].address + ") para " + hostname);
          ssrfErr.code = "TTM_SSRF_BLOCKED";
          return callback(ssrfErr);
        }
      }
      if (options.all) return callback(null, list);
      callback(null, list[0].address, list[0].family || 4);
    });
  };
}

function secureRequest(urlStr, opts) {
  var o = opts || {};
  var providerId = o.providerId;
  var method = (o.method || "GET").toUpperCase();
  var maxBytes = o.maxBytes || MAX_DOWNLOAD_BYTES_BY_KIND[o.kind || "json"] || (8 * 1024 * 1024);
  var timeoutMs = o.timeoutMs || DEFAULT_TIMEOUT_MS;
  var redirectsLeft = typeof o.redirectsLeft === "number" ? o.redirectsLeft : MAX_REDIRECTS;
  var onProgress = typeof o.onProgress === "function" ? o.onProgress : null;
  var abortRef = (o.abortRef && typeof o.abortRef === "object") ? o.abortRef : null;
  var headers = Object.assign({
    "User-Agent": "TotusTuusMariae-Caecilia/1.0 (+https://github.com/GusttaFL/totus-tuus-mariae-hub)",
    "Accept": o.accept || "*/*"
  }, o.headers || {});

  var check = validateProviderUrl(urlStr, providerId);
  if (!check.ok) {
    var err = new Error(check.error);
    err.code = "TTM_URL_BLOCKED";
    err.reason = check.reason;
    return Promise.reject(err);
  }

  if (abortRef && abortRef.aborted) {
    var preAbortErr = new Error("Requisição cancelada.");
    preAbortErr.code = "TTM_ABORTED";
    return Promise.reject(preAbortErr);
  }

  // Testable mock transport hook (never changes security validation above!)
  if (typeof o.transport === "function") {
    return new Promise(function (resolve, reject) {
      var settled = false;
      function doneOk(v) { if (!settled) { settled = true; resolve(v); } }
      function doneErr(e) { if (!settled) { settled = true; reject(e); } }
      if (abortRef) {
        abortRef.abort = function () {
          abortRef.aborted = true;
          var aErr = new Error("Requisição cancelada.");
          aErr.code = "TTM_ABORTED";
          doneErr(aErr);
        };
      }
      Promise.resolve().then(function () {
        return o.transport(check.url.toString(), {
          method: method,
          headers: headers,
          providerId: providerId,
          body: o.body,
          maxBytes: maxBytes,
          abortRef: abortRef
        });
      }).then(function (res) {
        if (settled) return;
        if (!res) throw new Error("Resposta vazia do transporte.");
        if (abortRef && abortRef.aborted) {
          var aErr2 = new Error("Requisição cancelada.");
          aErr2.code = "TTM_ABORTED";
          throw aErr2;
        }
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers && res.headers.location) {
          if (redirectsLeft <= 0) {
            var rErr = new Error("Limite de redirecionamentos excedido.");
            rErr.code = "TTM_REDIRECT_LIMIT";
            throw rErr;
          }
          var nextUrl = new URL(res.headers.location, check.url).toString();
          return secureRequest(nextUrl, Object.assign({}, o, {
            redirectsLeft: redirectsLeft - 1,
            headers: o.headers // never blindly carry sensitive headers if cross-host
          })).then(doneOk, doneErr);
        }
        var buf = Buffer.isBuffer(res.body) ? res.body : Buffer.from(String(res.body || ""), "utf8");
        if (buf.length > maxBytes) {
          var bErr = new Error("Resposta excede limite de " + maxBytes + " bytes.");
          bErr.code = "TTM_SIZE_LIMIT";
          throw bErr;
        }
        if (onProgress) {
          try { onProgress(buf.length, buf.length); } catch (_p) {}
        }
        doneOk({
          statusCode: res.statusCode || 200,
          headers: res.headers || {},
          body: buf,
          finalUrl: check.url.toString()
        });
      }).catch(doneErr);
    });
  }

  return new Promise(function (resolve, reject) {
    var finished = false;
    var req = null;
    function doneErr(e) {
      if (finished) return;
      finished = true;
      reject(e);
    }
    if (abortRef) {
      abortRef.abort = function () {
        abortRef.aborted = true;
        if (finished) return;
        finished = true;
        if (req) {
          try { req.destroy(); } catch (_d) {}
        }
        var aErr = new Error("Requisição cancelada.");
        aErr.code = "TTM_ABORTED";
        reject(aErr);
      };
    }

    var reqOpts = {
      protocol: "https:",
      hostname: check.url.hostname,
      port: 443,
      path: check.url.pathname + check.url.search,
      method: method,
      headers: headers,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      timeout: timeoutMs,
      lookup: createSafeDnsLookup(o.dnsLookup)
    };

    req = https.request(reqOpts, function (res) {
      var code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers && res.headers.location) {
        res.resume();
        if (finished) return;
        finished = true;
        if (redirectsLeft <= 0) {
          var rErr = new Error("Limite de redirecionamentos excedido.");
          rErr.code = "TTM_REDIRECT_LIMIT";
          return reject(rErr);
        }
        var nextUrl;
        try {
          nextUrl = new URL(res.headers.location, check.url).toString();
        } catch (_u) {
          var uErr = new Error("Redirect com URL inválida.");
          uErr.code = "TTM_URL_BLOCKED";
          return reject(uErr);
        }
        var nextHeaders = Object.assign({}, o.headers || {});
        try {
          if (new URL(nextUrl).hostname.toLowerCase() !== check.url.hostname.toLowerCase()) {
            delete nextHeaders.Authorization;
            delete nextHeaders.authorization;
            delete nextHeaders["x-goog-api-key"];
          }
        } catch (_h) {}
        return resolve(secureRequest(nextUrl, Object.assign({}, o, {
          redirectsLeft: redirectsLeft - 1,
          headers: nextHeaders,
          abortRef: abortRef
        })));
      }

      var contentLen = Number(res.headers && res.headers["content-length"]);
      if (isFinite(contentLen) && contentLen > maxBytes) {
        res.destroy();
        var clErr = new Error("Arquivo excede o limite de segurança (" + maxBytes + " bytes).");
        clErr.code = "TTM_SIZE_LIMIT";
        return doneErr(clErr);
      }
      var totalHint = (isFinite(contentLen) && contentLen > 0) ? contentLen : maxBytes;

      var chunks = [];
      var total = 0;
      res.on("data", function (chunk) {
        if (finished) return;
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          var szErr = new Error("Download abortado: excedeu " + maxBytes + " bytes.");
          szErr.code = "TTM_SIZE_LIMIT";
          return doneErr(szErr);
        }
        chunks.push(chunk);
        if (onProgress) {
          try { onProgress(total, totalHint); } catch (_p) {}
        }
      });
      res.on("error", doneErr);
      res.on("end", function () {
        if (finished) return;
        finished = true;
        resolve({
          statusCode: code,
          headers: res.headers || {},
          body: Buffer.concat(chunks),
          finalUrl: check.url.toString()
        });
      });
    });

    req.on("timeout", function () {
      req.destroy(Object.assign(new Error("Tempo esgotado ao acessar " + providerId + "."), { code: "TTM_TIMEOUT" }));
    });
    req.on("error", doneErr);

    if (o.body) {
      req.write(o.body);
    }
    req.end();
  });
}

function patchTruncatedWavHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return buf;
  if (buf.slice(0, 4).toString("ascii") !== "RIFF" || buf.slice(8, 12).toString("ascii") !== "WAVE") {
    return buf;
  }
  var copy = Buffer.from(buf);
  copy.writeUInt32LE(Math.max(36, copy.length - 8), 4);
  // Scan first 256 bytes linearly for the "data" subchunk
  var limit = Math.min(copy.length - 8, 256);
  var offset = 12;
  while (offset <= limit) {
    var chunkId = copy.slice(offset, offset + 4).toString("ascii");
    var chunkSize = copy.readUInt32LE(offset + 4);
    if (chunkId === "data") {
      var actualDataLen = Math.max(0, copy.length - (offset + 8));
      if (chunkSize > actualDataLen) {
        copy.writeUInt32LE(actualDataLen, offset + 4);
      }
      break;
    }
    var step = 8 + chunkSize + (chunkSize % 2);
    if (step <= 8) break;
    offset += step;
  }
  return copy;
}

function secureRequestPreview(urlStr, opts) {
  var o = opts || {};
  var providerId = o.providerId;
  var kind = (o.kind === "video") ? "video" : "audio";
  var maxPreviewBytes = Math.max(
    128 * 1024,
    Number(o.maxPreviewBytes || (kind === "video" ? 6 * 1024 * 1024 : 640 * 1024))
  );
  var timeoutMs = o.timeoutMs || 15000;
  var redirectsLeft = typeof o.redirectsLeft === "number" ? o.redirectsLeft : MAX_REDIRECTS;
  var onProgress = typeof o.onProgress === "function" ? o.onProgress : null;
  var abortRef = (o.abortRef && typeof o.abortRef === "object") ? o.abortRef : null;
  var headers = Object.assign({
    "User-Agent": "TotusTuusMariae-Caecilia/1.0 (+https://github.com/GusttaFL/totus-tuus-mariae-hub)",
    "Accept": "*/*",
    "Range": "bytes=0-" + String(maxPreviewBytes - 1)
  }, o.headers || {});

  var check = validateProviderUrl(urlStr, providerId);
  if (!check.ok) {
    var err = new Error(check.error);
    err.code = "TTM_URL_BLOCKED";
    err.reason = check.reason;
    return Promise.reject(err);
  }

  function finalizePreview(buf, statusCode, resHeaders, finalUrl, forcedPartial) {
    var magic = inspectMagicBytes(buf, kind);
    if (!magic.ok) {
      var mErr = new Error(magic.error);
      mErr.code = "TTM_MAGIC_BLOCKED";
      mErr.reason = magic.reason;
      throw mErr;
    }
    var contentRange = String((resHeaders && (resHeaders["content-range"] || resHeaders["Content-Range"])) || "");
    var isPartial = Boolean(forcedPartial || statusCode === 206 || contentRange.indexOf("bytes ") === 0);
    var totalRangeBytes = 0;
    var crMatch = contentRange.match(/\/(\d+)\s*$/);
    if (crMatch) totalRangeBytes = Number(crMatch[1]) || 0;
    var contentLenHeader = Number(resHeaders && (resHeaders["content-length"] || resHeaders["Content-Length"])) || buf.length;
    if (totalRangeBytes > 0 && buf.length >= totalRangeBytes) isPartial = false;
    var finalBuf = buf;
    if (magic.detectedExt === ".wav" && isPartial) {
      finalBuf = patchTruncatedWavHeader(buf);
    }
    return {
      statusCode: statusCode,
      headers: resHeaders || {},
      body: finalBuf,
      finalUrl: finalUrl,
      detectedExt: magic.detectedExt,
      partial: isPartial,
      contentLength: contentLenHeader,
      totalRangeBytes: totalRangeBytes
    };
  }

  if (typeof o.transport === "function") {
    return Promise.resolve().then(function () {
      return o.transport(check.url.toString(), {
        method: "GET",
        headers: headers,
        providerId: providerId,
        maxBytes: maxPreviewBytes
      });
    }).then(function (res) {
      if (!res) throw new Error("Resposta vazia do transporte.");
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers && res.headers.location) {
        if (redirectsLeft <= 0) {
          var rErr = new Error("Limite de redirecionamentos excedido.");
          rErr.code = "TTM_REDIRECT_LIMIT";
          throw rErr;
        }
        var nextUrl = new URL(res.headers.location, check.url).toString();
        return secureRequestPreview(nextUrl, Object.assign({}, o, {
          redirectsLeft: redirectsLeft - 1,
          headers: o.headers
        }));
      }
      var code = res.statusCode || 200;
      if (code < 200 || code >= 300) {
        var hErr = new Error("HTTP " + code);
        hErr.code = "TTM_HTTP_ERROR";
        throw hErr;
      }
      var rawBuf = Buffer.isBuffer(res.body) ? res.body : Buffer.from(String(res.body || ""), "utf8");
      var wasTruncated = rawBuf.length > maxPreviewBytes;
      var sliced = wasTruncated ? rawBuf.slice(0, maxPreviewBytes) : rawBuf;
      if (onProgress) {
        try { onProgress(sliced.length, rawBuf.length); } catch (_p) {}
      }
      return finalizePreview(sliced, code, res.headers, check.url.toString(), wasTruncated);
    });
  }

  return new Promise(function (resolve, reject) {
    var finished = false;
    var req = null;
    function doneErr(e) {
      if (finished) return;
      finished = true;
      reject(e);
    }
    if (abortRef) {
      abortRef.abort = function () {
        if (finished) return;
        finished = true;
        if (req) {
          try { req.destroy(); } catch (_d) {}
        }
        var aErr = new Error("Preview cancelado.");
        aErr.code = "TTM_ABORTED";
        reject(aErr);
      };
    }

    var reqOpts = {
      protocol: "https:",
      hostname: check.url.hostname,
      port: 443,
      path: check.url.pathname + check.url.search,
      method: "GET",
      headers: headers,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      timeout: timeoutMs,
      lookup: createSafeDnsLookup(o.dnsLookup)
    };

    req = https.request(reqOpts, function (res) {
      var code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers && res.headers.location) {
        res.resume();
        if (finished) return;
        finished = true;
        if (redirectsLeft <= 0) {
          var rErr = new Error("Limite de redirecionamentos excedido.");
          rErr.code = "TTM_REDIRECT_LIMIT";
          return reject(rErr);
        }
        var nextUrl;
        try {
          nextUrl = new URL(res.headers.location, check.url).toString();
        } catch (_u) {
          var uErr = new Error("Redirect com URL inválida.");
          uErr.code = "TTM_URL_BLOCKED";
          return reject(uErr);
        }
        var nextHeaders = Object.assign({}, o.headers || {});
        try {
          if (new URL(nextUrl).hostname.toLowerCase() !== check.url.hostname.toLowerCase()) {
            delete nextHeaders.Authorization;
            delete nextHeaders.authorization;
            delete nextHeaders["x-goog-api-key"];
          }
        } catch (_h) {}
        return resolve(secureRequestPreview(nextUrl, Object.assign({}, o, {
          redirectsLeft: redirectsLeft - 1,
          headers: nextHeaders
        })));
      }

      if (code < 200 || code >= 300) {
        res.resume();
        var hErr = new Error("HTTP " + code);
        hErr.code = "TTM_HTTP_ERROR";
        return doneErr(hErr);
      }

      var contentLen = Number(res.headers && res.headers["content-length"]);
      var totalHint = (isFinite(contentLen) && contentLen > 0) ? Math.min(contentLen, maxPreviewBytes) : maxPreviewBytes;
      var chunks = [];
      var total = 0;
      var headChecked = false;
      var truncated = false;

      res.on("data", function (chunk) {
        if (finished) return;
        var remaining = maxPreviewBytes - total;
        if (chunk.length >= remaining) {
          if (remaining > 0) {
            chunks.push(chunk.slice(0, remaining));
            total += remaining;
          }
          truncated = (chunk.length > remaining) || (isFinite(contentLen) && contentLen > maxPreviewBytes);
          if (onProgress) {
            try { onProgress(total, totalHint); } catch (_p1) {}
          }
          if (!headChecked) {
            var earlyAll = Buffer.concat(chunks);
            var earlyChk = inspectMagicBytes(earlyAll, kind);
            if (!earlyChk.ok) {
              res.destroy();
              var mEarly = new Error(earlyChk.error);
              mEarly.code = "TTM_MAGIC_BLOCKED";
              mEarly.reason = earlyChk.reason;
              return doneErr(mEarly);
            }
            headChecked = true;
          }
          finished = true;
          res.destroy();
          try {
            resolve(finalizePreview(Buffer.concat(chunks), code, res.headers, check.url.toString(), truncated));
          } catch (finErr) {
            reject(finErr);
          }
          return;
        }

        chunks.push(chunk);
        total += chunk.length;
        if (onProgress) {
          try { onProgress(total, totalHint); } catch (_p2) {}
        }

        // Fail-fast magic byte inspection on first >= 64 bytes
        if (!headChecked && total >= 64) {
          var headBuf = Buffer.concat(chunks);
          var headMagic = inspectMagicBytes(headBuf, kind);
          if (!headMagic.ok) {
            res.destroy();
            var mErr = new Error(headMagic.error);
            mErr.code = "TTM_MAGIC_BLOCKED";
            mErr.reason = headMagic.reason;
            return doneErr(mErr);
          }
          headChecked = true;
        }
      });

      res.on("error", function (streamErr) {
        if (finished) return;
        doneErr(streamErr);
      });
      res.on("end", function () {
        if (finished) return;
        finished = true;
        try {
          resolve(finalizePreview(Buffer.concat(chunks), code, res.headers, check.url.toString(), truncated));
        } catch (endErr) {
          reject(endErr);
        }
      });
    });

    req.on("timeout", function () {
      req.destroy(Object.assign(new Error("Tempo esgotado ao carregar preview de " + providerId + "."), { code: "TTM_TIMEOUT" }));
    });
    req.on("error", doneErr);
    req.end();
  });
}

function findWindowsDefenderCli() {
  if (process.platform !== "win32") return null;
  var candidates = [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Windows Defender", "MpCmdRun.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Defender", "MpCmdRun.exe")
  ];
  for (var i = 0; i < candidates.length; i++) {
    if (fs.existsSync(candidates[i])) return candidates[i];
  }
  return null;
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      cp.spawnSync(guard.systemExe("taskkill"), ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch (_e) {}
}

function scanWithDefenderIfEnabled(filePath, opts) {
  var o = opts || {};
  if (!o.enabled) return Promise.resolve({ scanned: false, clean: true, status: "disabled" });
  var cliPath = o.mpCmdRunPath || findWindowsDefenderCli();
  if (!cliPath) {
    return Promise.resolve({ scanned: false, clean: true, status: "unavailable" });
  }
  var fileCheck = coreSec.validateLocalFilePath(filePath);
  if (!fileCheck.ok) {
    return Promise.resolve({ scanned: false, clean: false, status: "invalid_path", error: fileCheck.error });
  }
  var safeFilePath = fileCheck.path;
  var safeEnv = typeof o.sanitizeChildEnv === "function" ? o.sanitizeChildEnv(process.env) : {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP
  };

  return new Promise(function (resolve) {
    var settled = false;
    var stderrText = "";
    var stdoutText = "";
    var child = cp.spawn(cliPath, ["-Scan", "-ScanType", "3", "-File", safeFilePath, "-DisableRemediation"], {
      env: safeEnv,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      killProcessTree(child.pid);
      resolve({ scanned: false, clean: true, status: "timeout" });
    }, o.timeoutMs || 20000);

    // Always drain stdout/stderr asynchronously to prevent pipe deadlocks
    if (child.stdout) child.stdout.on("data", function (d) { stdoutText += d.toString("utf8").slice(0, 1024); });
    if (child.stderr) child.stderr.on("data", function (d) { stderrText += d.toString("utf8").slice(0, 1024); });

    child.on("error", function () {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ scanned: false, clean: true, status: "spawn_error" });
    });
    child.on("close", function (code) {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve({ scanned: true, clean: true, status: "clean" });
      } else if (code === 2) {
        resolve({ scanned: true, clean: false, status: "threat_detected", detail: (stdoutText + " " + stderrText).trim().slice(0, 240) });
      } else {
        resolve({ scanned: false, clean: true, status: "exit_" + String(code) });
      }
    });
  });
}

function downloadToQuarantineAndVerify(urlStr, opts) {
  var o = opts || {};
  var providerId = o.providerId;
  var kind = o.kind || "image";
  var cacheDir = o.cacheDir;
  if (!cacheDir) return Promise.reject(new Error("cacheDir obrigatório para download seguro."));
  var cacheCheck = coreSec.validateCommonPath(cacheDir);
  if (!cacheCheck.ok) {
    var pErr = new Error("cacheDir inválido: " + cacheCheck.error);
    pErr.code = "TTM_PATH_BLOCKED";
    return Promise.reject(pErr);
  }
  var safeCacheDir = cacheCheck.path;

  var quarantineDir = path.join(safeCacheDir, ".quarantine");
  var verifiedDir = path.join(safeCacheDir, "verified");
  if (o.destDir) {
    var destCheck = coreSec.validateCommonPath(o.destDir);
    if (!destCheck.ok) {
      var dPathErr = new Error("destDir inválido: " + destCheck.error);
      dPathErr.code = "TTM_PATH_BLOCKED";
      return Promise.reject(dPathErr);
    }
    verifiedDir = destCheck.path;
  }
  fs.mkdirSync(quarantineDir, { recursive: true });
  fs.mkdirSync(verifiedDir, { recursive: true });

  var rand = crypto.randomBytes(12).toString("hex");
  var partPath = path.join(quarantineDir, rand + ".part");
  var maxBytes = o.maxBytes || MAX_DOWNLOAD_BYTES_BY_KIND[kind] || (25 * 1024 * 1024);

  function cleanupPart() {
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (_e) {}
  }

  return secureRequest(urlStr, {
    providerId: providerId,
    kind: kind,
    maxBytes: maxBytes,
    timeoutMs: o.timeoutMs,
    transport: o.transport,
    dnsLookup: o.dnsLookup,
    headers: o.headers
  }).then(function (res) {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      var hErr = new Error("Download falhou com HTTP " + res.statusCode + ".");
      hErr.code = "TTM_HTTP_ERROR";
      throw hErr;
    }

    var buf = res.body;
    // Write to isolated quarantine file first
    fs.writeFileSync(partPath, buf);

    // 1. Magic-byte verification + polyglot check
    var magic = inspectMagicBytes(buf, kind);
    if (!magic.ok) {
      cleanupPart();
      var mErr = new Error(magic.error);
      mErr.code = "TTM_MAGIC_BLOCKED";
      mErr.reason = magic.reason;
      throw mErr;
    }

    // 2. If SVG, run linear O(N) XSS sanitizer and overwrite quarantine file with clean SVG
    var finalBuf = buf;
    var svgRemoved = 0;
    if (magic.detectedExt === ".svg") {
      var san = sanitizeSvgContent(buf.toString("utf8"));
      if (!san.ok) {
        cleanupPart();
        var sErr = new Error(san.error);
        sErr.code = "TTM_SVG_BLOCKED";
        throw sErr;
      }
      svgRemoved = san.removedCount;
      finalBuf = Buffer.from(san.svg, "utf8");
      fs.writeFileSync(partPath, finalBuf);
    }

    // 3. Optional Windows Defender CLI scan
    return scanWithDefenderIfEnabled(partPath, {
      enabled: Boolean(o.defenderScan),
      sanitizeChildEnv: o.sanitizeChildEnv
    }).then(function (scanRes) {
      if (!scanRes.clean) {
        cleanupPart();
        var dErr = new Error("Arquivo bloqueado pelo Windows Defender: ameaça detectada.");
        dErr.code = "TTM_DEFENDER_BLOCKED";
        throw dErr;
      }

      // 4. SHA-256 + atomic move into verified cache directory
      var sha256 = crypto.createHash("sha256").update(finalBuf).digest("hex");
      var safePrefix = String(o.filePrefix || "asset")
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/\.{2,}/g, "_")
        .replace(/^[.-]+/, "")
        .slice(0, 32) || "asset";
      var finalPath = path.join(verifiedDir, safePrefix + "-" + sha256.slice(0, 16) + magic.detectedExt);
      if (fs.existsSync(finalPath)) {
        cleanupPart();
      } else {
        try {
          fs.renameSync(partPath, finalPath);
        } catch (mvErr) {
          if (mvErr && mvErr.code === "EXDEV") {
            var tmpDest = finalPath + ".tmp-" + rand;
            fs.copyFileSync(partPath, tmpDest);
            fs.renameSync(tmpDest, finalPath);
            cleanupPart();
          } else {
            throw mvErr;
          }
        }
      }

      return {
        ok: true,
        path: finalPath,
        sha256: sha256,
        bytes: finalBuf.length,
        ext: magic.detectedExt,
        svgSanitizedNodes: svgRemoved,
        defender: scanRes
      };
    });
  }).catch(function (err) {
    cleanupPart();
    throw err;
  });
}

function createSourceWatchdog(options) {
  var opts = options || {};
  var store = opts.store || null;
  var transport = opts.transport || null;
  var dnsLookup = opts.dnsLookup || null;
  var onUpdate = typeof opts.onUpdate === "function" ? opts.onUpdate : null;

  var state = (store && typeof store.getWatchdogState === "function")
    ? store.getWatchdogState()
    : { lastFullCheckAt: "", providers: {}, events: [] };

  function persist() {
    if (store && typeof store.saveWatchdogState === "function") {
      store.saveWatchdogState(state);
    }
    if (onUpdate) {
      try { onUpdate(getSummary()); } catch (_e) {}
    }
  }

  function pushEvent(providerId, severity, message) {
    if (!Array.isArray(state.events)) state.events = [];
    state.events.unshift({
      at: new Date().toISOString(),
      providerId: String(providerId || "system"),
      severity: String(severity || "info"),
      message: String(message || "").slice(0, 260)
    });
    if (state.events.length > 200) state.events = state.events.slice(0, 200);
  }

  function isQuarantined(providerId) {
    var rec = state.providers[String(providerId || "")];
    return Boolean(rec && rec.status === "quarantined");
  }

  function quarantineProvider(providerId, reason) {
    var pid = String(providerId || "");
    state.providers[pid] = Object.assign({}, state.providers[pid] || {}, {
      status: "quarantined",
      reason: String(reason || "Anomalia de segurança detectada.").slice(0, 220),
      lastCheckedAt: new Date().toISOString(),
      quarantinedAt: new Date().toISOString()
    });
    pushEvent(pid, "critical", "QUARENTENA ATIVADA: " + String(reason || "anomalia de segurança"));
    persist();
    return state.providers[pid];
  }

  // Queda de rede ou bloqueio temporário não prova que a fonte voltou a ser segura:
  // quem está em quarentena só sai com uma verificação íntegra.
  function markDegraded(pid, rec, eventText) {
    var cur = state.providers[pid];
    if (cur && cur.status === "quarantined") {
      state.providers[pid] = Object.assign({}, cur, { lastCheckedAt: rec.lastCheckedAt });
      pushEvent(pid, "warn", "Quarentena mantida. " + eventText);
    } else {
      state.providers[pid] = rec;
      pushEvent(pid, "warn", eventText);
    }
    persist();
    return Object.assign({ providerId: pid }, state.providers[pid]);
  }

  function probeProvider(providerId) {
    var pid = String(providerId || "");
    var spec = WATCHDOG_PROBES[pid];
    if (!spec) {
      return Promise.resolve({ providerId: pid, status: "disabled", reason: "Provedor sem sonda definida." });
    }
    var started = Date.now();
    return secureRequest(spec.url, {
      providerId: pid,
      kind: spec.expect === "svg" ? "svg" : "json",
      maxBytes: spec.maxBytes || (256 * 1024),
      timeoutMs: 9000,
      transport: transport,
      dnsLookup: dnsLookup
    }).then(function (res) {
      var latencyMs = Date.now() - started;
      var code = res.statusCode || 0;
      var ct = String((res.headers && (res.headers["content-type"] || res.headers["Content-Type"])) || "").toLowerCase();
      var bodyStr = res.body.toString("utf8");
      var low = bodyStr.trim().toLowerCase();

      // Security checks on returned content
      if (spec.expect === "json") {
        // Cloudflare / WAF / Rate-limit returning HTML on 403/429/503 is degraded, NOT compromised
        if (code === 403 || code === 429 || code === 503) {
          return markDegraded(pid, {
            status: "degraded",
            reason: "Site bloqueou acesso automático (HTTP " + code + ") — fonte segura, mas indisponível agora.",
            latencyMs: latencyMs,
            lastStatusCode: code,
            lastCheckedAt: new Date().toISOString(),
            contentType: ct.slice(0, 64)
          }, "Fonte degradada (WAF/limite): HTTP " + code);
        }
        // Only treat HTML/script as genuine hijack/compromise when endpoint returns HTTP 2xx!
        if (code >= 200 && code < 300) {
          if (low.indexOf("<!doctype html") === 0 || low.indexOf("<html") === 0 || low.indexOf("<script") !== -1) {
            return quarantineProvider(pid, "Resposta HTML/script suspeita em endpoint JSON HTTP " + code + " (possível comprometimento ou proxy).");
          }
          try {
            var parsed = JSON.parse(bodyStr);
            if (!parsed || typeof parsed !== "object") {
              return quarantineProvider(pid, "Schema JSON alterado inesperadamente.");
            }
          } catch (_j) {
            return quarantineProvider(pid, "JSON malformado retornado por API oficial.");
          }
          state.providers[pid] = {
            status: "healthy",
            reason: "API verificada e íntegra (" + latencyMs + "ms).",
            latencyMs: latencyMs,
            lastStatusCode: code,
            lastCheckedAt: new Date().toISOString(),
            contentType: ct.slice(0, 64)
          };
          persist();
          return Object.assign({ providerId: pid }, state.providers[pid]);
        }
      } else if (spec.expect === "svg") {
        if (code >= 200 && code < 300) {
          var san = sanitizeSvgContent(bodyStr);
          if (!san.ok || san.removedCount > 0) {
            return quarantineProvider(pid, san.ok ? "SVG remoto continha elementos ativos perigosos (removidos)." : san.error);
          }
          state.providers[pid] = {
            status: "healthy",
            reason: "SVG íntegro (" + latencyMs + "ms).",
            latencyMs: latencyMs,
            lastStatusCode: code,
            lastCheckedAt: new Date().toISOString(),
            contentType: ct.slice(0, 64)
          };
          persist();
          return Object.assign({ providerId: pid }, state.providers[pid]);
        }
      } else if (spec.expect === "reachability") {
        // Tier 2 APIs may legitimately return 401/403 when no API key is sent in probe
        if (code === 200 || code === 400 || code === 401 || code === 403) {
          if (low.indexOf("<script") !== -1 && code === 200) {
            return quarantineProvider(pid, "Script inesperado detectado na resposta do provedor.");
          }
          state.providers[pid] = {
            status: "healthy",
            reason: "Domínio HTTPS e TLS válidos (HTTP " + code + ", " + latencyMs + "ms).",
            latencyMs: latencyMs,
            lastStatusCode: code,
            lastCheckedAt: new Date().toISOString(),
            contentType: ct.slice(0, 64)
          };
          persist();
          return Object.assign({ providerId: pid }, state.providers[pid]);
        }
      }

      // Temporary outage / rate limit -> degraded (not quarantined)
      return markDegraded(pid, {
        status: "degraded",
        reason: "Resposta temporária inesperada (HTTP " + code + ").",
        latencyMs: latencyMs,
        lastStatusCode: code,
        lastCheckedAt: new Date().toISOString(),
        contentType: ct.slice(0, 64)
      }, "Fonte degradada: HTTP " + code);
    }).catch(function (err) {
      var code = err && err.code;
      var msg = (err && err.message) || String(err);
      // Hard security failures trigger immediate AUTO-QUARANTINE
      if (
        code === "TTM_URL_BLOCKED" ||
        code === "TTM_SSRF_BLOCKED" ||
        code === "TTM_REDIRECT_LIMIT" ||
        code === "TTM_MAGIC_BLOCKED" ||
        code === "TTM_SVG_BLOCKED" ||
        code === "CERT_HAS_EXPIRED" ||
        code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
        code === "ERR_TLS_CERT_ALTNAME_INVALID" ||
        code === "DEPTH_ZERO_SELF_SIGNED_CERT"
      ) {
        var qRec = quarantineProvider(pid, msg);
        return Object.assign({ providerId: pid }, qRec);
      }

      return markDegraded(pid, {
        status: "degraded",
        reason: "Sem conexão ou timeout: " + msg.slice(0, 140),
        lastCheckedAt: new Date().toISOString()
      }, "Falha de sonda: " + msg.slice(0, 120));
    });
  }

  function probeAllProviders(providerIds) {
    var ids = Array.isArray(providerIds) && providerIds.length ? providerIds : Object.keys(WATCHDOG_PROBES);
    var p = Promise.resolve();
    var results = {};
    for (var i = 0; i < ids.length; i++) {
      (function (pid) {
        p = p.then(function () {
          return probeProvider(pid).then(function (r) { results[pid] = r; });
        });
      })(ids[i]);
    }
    return p.then(function () {
      state.lastFullCheckAt = new Date().toISOString();
      persist();
      return { results: results, summary: getSummary() };
    });
  }

  function releaseQuarantine(providerId) {
    var pid = String(providerId || "");
    return probeProvider(pid).then(function (res) {
      if (res.status === "healthy") {
        pushEvent(pid, "info", "Quarentena liberada após nova verificação íntegra.");
        persist();
        return { ok: true, status: "healthy", providerId: pid };
      }
      return { ok: false, status: res.status, reason: res.reason, providerId: pid };
    });
  }

  function getSummary() {
    var healthy = 0;
    var degraded = 0;
    var quarantined = 0;
    var keys = Object.keys(state.providers);
    for (var i = 0; i < keys.length; i++) {
      var st = state.providers[keys[i]].status;
      if (st === "healthy") healthy++;
      else if (st === "degraded") degraded++;
      else if (st === "quarantined") quarantined++;
    }
    return {
      lastFullCheckAt: state.lastFullCheckAt || "",
      counts: { healthy: healthy, degraded: degraded, quarantined: quarantined },
      providers: state.providers,
      events: (state.events || []).slice(0, 60)
    };
  }

  return {
    isQuarantined: isQuarantined,
    quarantineProvider: quarantineProvider,
    probeProvider: probeProvider,
    probeAllProviders: probeAllProviders,
    releaseQuarantine: releaseQuarantine,
    getSummary: getSummary
  };
}

module.exports = {
  PROVIDER_ALLOWLIST: PROVIDER_ALLOWLIST,
  WATCHDOG_PROBES: WATCHDOG_PROBES,
  MAX_DOWNLOAD_BYTES_BY_KIND: MAX_DOWNLOAD_BYTES_BY_KIND,
  isHostInAllowlist: isHostInAllowlist,
  isPrivateOrReservedIp: isPrivateOrReservedIp,
  validateProviderUrl: validateProviderUrl,
  inspectMagicBytes: inspectMagicBytes,
  sanitizeSvgContent: sanitizeSvgContent,
  secureRequest: secureRequest,
  secureRequestPreview: secureRequestPreview,
  patchTruncatedWavHeader: patchTruncatedWavHeader,
  scanWithDefenderIfEnabled: scanWithDefenderIfEnabled,
  downloadToQuarantineAndVerify: downloadToQuarantineAndVerify,
  createSourceWatchdog: createSourceWatchdog
};
