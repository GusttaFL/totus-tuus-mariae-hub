"use strict";

var sourceSec = require("./source-security");
var sentiment = require("../client/shared/sentiment-engine");
var lexicon = require("./lexicon-consensus");
var localLib = require("./local-library");
var geminiModel = require("./gemini-model");

var HOUR = 60 * 60 * 1000;
var DAY = 24 * HOUR;

var INCOMPETECH_GENRE_MAP = {
  "2": "african tribal percussion ethnic world",
  "3": "blues upbeat game show",
  "4": "classical waltz orchestral chamber",
  "5": "acoustic folk guitar calm warm",
  "6": "disco funk dance bright groove",
  "7": "electronic synth hip hop rap techno edm house modern",
  "8": "funk groove brass jazz upbeat",
  "9": "holiday christmas festive",
  "10": "horror dark suspense eerie thriller",
  "11": "jazz swing saxophone piano lounge",
  "12": "latin bossa samba tropical",
  "13": "ambient modern calm synth background",
  "15": "comedy funny humorous polka quirky playful bouncy",
  "16": "pop upbeat bright catchy happy modern",
  "18": "reggae dub relaxed groove",
  "19": "rock electric guitar rock band driving metal",
  "20": "comedy funny humorous ragtime silent film playful",
  "21": "ska dub brass bouncy upbeat",
  "22": "soundtrack cinematic orchestral medieval comedy underscore",
  "23": "epic fanfare heroic trailer orchestral",
  "24": "piano chamber classical calm emotional",
  "25": "world tribal ethnic percussion",
  "26": "chill lounge relaxed calm groove"
};

var MUSIC_SFX_BLOCK_RE = /\b(roomtone|room tone|crumbling|foley|sound effect|sfx|footsteps|door slam|whoosh|buzzing|fridge|microphone noise|spoken word|audiobook|lecture|interview|rocks falling|falling rocks|moon rocks|white noise)\b/i;

var PROVIDERS = [
  { id: "openverse", name: "Openverse API", tier: 1, keyName: null, kinds: ["music", "sfx", "ambience", "image", "texture"], ttlMs: 6 * HOUR, licenseSummary: "CC0 / CC BY" },
  { id: "wikimedia", name: "Wikimedia Commons", tier: 1, keyName: null, kinds: ["historical", "maps", "image", "music", "sfx", "video", "texture"], ttlMs: DAY, licenseSummary: "PD / CC0 / CC BY" },
  { id: "met", name: "The Met Museum", tier: 1, keyName: null, kinds: ["historical", "image"], ttlMs: 7 * DAY, licenseSummary: "CC0 1.0" },
  { id: "artic", name: "Art Institute of Chicago", tier: 1, keyName: null, kinds: ["historical", "image"], ttlMs: 7 * DAY, licenseSummary: "CC0 1.0" },
  { id: "cleveland", name: "Cleveland Museum of Art", tier: 1, keyName: null, kinds: ["historical", "image"], ttlMs: 7 * DAY, licenseSummary: "CC0 1.0" },
  { id: "loc", name: "Library of Congress", tier: 1, keyName: null, kinds: ["historical", "maps", "image", "music", "sfx"], ttlMs: DAY, licenseSummary: "Domínio Público" },
  { id: "archive", name: "Internet Archive", tier: 1, keyName: null, kinds: ["music", "sfx", "ambience", "historical", "video"], ttlMs: 12 * HOUR, licenseSummary: "PD / CC" },
  { id: "incompetech", name: "Incompetech (Kevin MacLeod)", tier: 1, keyName: null, kinds: ["music", "ambience"], ttlMs: 7 * DAY, licenseSummary: "CC BY 4.0 (1.443 faixas)" },
  { id: "iconify", name: "Iconify (Open Icons)", tier: 1, keyName: null, kinds: ["icon"], ttlMs: 7 * DAY, licenseSummary: "MIT / Apache / CC0" },
  { id: "simpleicons", name: "Simple Icons (Logos)", tier: 1, keyName: null, kinds: ["logo"], ttlMs: 7 * DAY, licenseSummary: "CC0 1.0" },
  { id: "nasa", name: "NASA Image & Video", tier: 1, keyName: "nasa", kinds: ["image", "video", "historical", "texture"], ttlMs: DAY, licenseSummary: "Domínio Público" },
  { id: "pixabay", name: "Pixabay API", tier: 2, keyName: "pixabay", kinds: ["image", "video", "texture"], ttlMs: DAY, licenseSummary: "Licença Pixabay (cache ≥24h)" },
  { id: "pexels", name: "Pexels API", tier: 2, keyName: "pexels", kinds: ["video", "image"], ttlMs: DAY, licenseSummary: "Licença Pexels" },
  { id: "freesound", name: "Freesound APIv2", tier: 2, keyName: "freesound", kinds: ["sfx", "ambience"], ttlMs: 12 * HOUR, licenseSummary: "CC0 / CC BY" },
  { id: "jamendo", name: "Jamendo API", tier: 2, keyName: "jamendo", kinds: ["music"], ttlMs: 12 * HOUR, licenseSummary: "CC BY / CC" },
  { id: "smithsonian", name: "Smithsonian Open Access", tier: 2, keyName: "smithsonian", kinds: ["historical", "image", "maps"], ttlMs: 7 * DAY, licenseSummary: "CC0 1.0" },
  { id: "unsplash", name: "Unsplash API", tier: 2, keyName: "unsplash", kinds: ["image", "texture"], ttlMs: 12 * HOUR, licenseSummary: "Unsplash (crédito fotógrafo)" }
];

var PROVIDER_BY_ID = {};
for (var pIdx = 0; pIdx < PROVIDERS.length; pIdx++) {
  PROVIDER_BY_ID[PROVIDERS[pIdx].id] = PROVIDERS[pIdx];
}

function safeStr(v, max) {
  return String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max || 200);
}

function safeHttpsUrl(u) {
  var s = String(u || "").trim();
  if (/^https:\/\//i.test(s)) return s;
  if (/^http:\/\//i.test(s)) return "https://" + s.slice(7);
  return "";
}

function buildItem(provider, partial) {
  var rawLic = partial.license || "";
  var licInfo = sentiment.classifyLicense(rawLic, provider.id);
  if (licInfo.tier === "blocked") return null;

  var dlUrl = safeHttpsUrl(partial.downloadUrl);
  if (!dlUrl) return null;
  var urlCheck = sourceSec.validateProviderUrl(dlUrl, provider.id);
  if (!urlCheck.ok) return null;

  var title = safeStr(partial.title, 120) || "Sem título";
  var author = safeStr(partial.author, 80) || provider.name;
  var tags = Array.isArray(partial.tags)
    ? partial.tags.map(function (t) { return safeStr(t, 32); }).filter(Boolean).slice(0, 12)
    : [];
  var category = partial.category || "image";
  var mediaKind = (category === "music" || category === "sfx" || category === "ambience")
    ? "audio"
    : (category === "video" ? "video" : ((category === "icon" || category === "logo") ? "icon" : "image"));

  var rawVideoPreview = safeHttpsUrl(partial.videoPreviewUrl);
  var videoPreviewUrl = "";
  if (rawVideoPreview && sourceSec.validateProviderUrl(rawVideoPreview, provider.id).ok) {
    videoPreviewUrl = rawVideoPreview;
  }

  var item = {
    id: safeStr(partial.id, 80) || (provider.id + "-" + Math.random().toString(36).slice(2, 10)),
    sourceId: provider.id,
    sourceName: provider.name,
    category: category,
    mediaKind: mediaKind,
    title: title,
    author: author,
    license: rawLic,
    licenseInfo: licInfo,
    durationSec: Number(partial.durationSec) > 0 ? Math.round(Number(partial.durationSec)) : 0,
    bpm: Number(partial.bpm) > 0 ? Math.round(Number(partial.bpm)) : 0,
    width: Number(partial.width) > 0 ? Math.round(Number(partial.width)) : 0,
    height: Number(partial.height) > 0 ? Math.round(Number(partial.height)) : 0,
    era: safeStr(partial.era, 48),
    instrument: safeStr(partial.instrument, 40),
    tags: tags,
    moods: tags.slice(0, 6),
    moodCoords: sentiment.inferMoodCoords(title + " " + tags.join(" ")),
    previewUrl: safeHttpsUrl(partial.previewUrl) || dlUrl,
    thumbUrl: safeHttpsUrl(partial.thumbUrl),
    videoPreviewUrl: videoPreviewUrl,
    assetManifestUrl: safeHttpsUrl(partial.assetManifestUrl),
    downloadUrl: dlUrl,
    pageUrl: safeHttpsUrl(partial.pageUrl),
    isSvg: Boolean(partial.isSvg || /\.svg(\?|$)/i.test(dlUrl)),
    attributionText: ""
  };
  item.attributionText = sentiment.formatAttribution(item);
  return item;
}

function parseJsonSafe(buf) {
  try {
    var obj = JSON.parse(Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf || ""));
    return (obj && typeof obj === "object") ? obj : null;
  } catch (_e) {
    return null;
  }
}

/* -------------------- NORMALIZERS (ALL 16 PROVIDERS) -------------------- */

function normalizeOpenverse(json, category) {
  var out = [];
  var results = (json && Array.isArray(json.results)) ? json.results : [];
  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    if (!r || !r.url) continue;
    var lic = String(r.license || "").toUpperCase();
    if (r.license_version) lic = (lic === "CC0" || lic === "PDM") ? lic : ("CC " + lic + " " + r.license_version);
    else if (lic && lic !== "CC0" && lic !== "PDM") lic = "CC " + lic;
    var tags = Array.isArray(r.tags) ? r.tags.map(function (t) { return t && (t.name || t); }) : [];
    var isAudioItem = Boolean(
      category === "music" || category === "sfx" || category === "ambience" ||
      (r.duration && Number(r.duration) > 0) ||
      /\.(mp3|ogg|wav|flac|m4a)(\?|$)/i.test(String(r.url || ""))
    );
    var audioPreviewUrl = r.url;
    if (isAudioItem && /\.(wav|flac)(\?|$)/i.test(String(r.url || "")) && Array.isArray(r.alt_files)) {
      for (var af = 0; af < r.alt_files.length; af++) {
        var alt = r.alt_files[af];
        var altUrl = alt && safeHttpsUrl(alt.url);
        if (altUrl && /\.(mp3|ogg)(\?|$)/i.test(altUrl) && sourceSec.validateProviderUrl(altUrl, "openverse").ok) {
          audioPreviewUrl = altUrl;
          break;
        }
      }
    }
    var it = buildItem(PROVIDER_BY_ID.openverse, {
      id: r.id,
      category: category === "ALL" ? (isAudioItem ? "music" : "image") : category,
      title: r.title,
      author: r.creator,
      license: lic,
      durationSec: r.duration ? Number(r.duration) / 1000 : 0,
      width: r.width,
      height: r.height,
      tags: tags,
      previewUrl: isAudioItem ? audioPreviewUrl : (r.thumbnail || r.url),
      thumbUrl: r.thumbnail || "",
      downloadUrl: r.url,
      pageUrl: r.foreign_landing_url
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeWikimedia(json, category) {
  var out = [];
  var seenStems = {};
  var pages = (json && json.query && json.query.pages && typeof json.query.pages === "object") ? json.query.pages : {};
  var keys = Object.keys(pages);
  for (var i = 0; i < keys.length; i++) {
    var pg = pages[keys[i]];
    var info = pg && Array.isArray(pg.imageinfo) ? pg.imageinfo[0] : null;
    if (!info || !info.url) continue;
    var rawPgTitle = String(pg.title || "").replace(/^File:/i, "");
    var rawUrlStr = String(info.url || "");
    var mime = String(info.mime || "").toLowerCase();
    // Skip unusable archival document/raw raster formats
    if (/\.(tiff?|pdf|djvu|xcf|stl|midi?|ogx)(\?|$)/i.test(rawUrlStr) || /\.(tiff?|pdf|djvu|xcf|stl|midi?|ogx)$/i.test(rawPgTitle)) continue;
    if (mime === "image/tiff" || mime === "application/pdf") continue;
    var meta = info.extmetadata || {};
    var lic = (meta.LicenseShortName && meta.LicenseShortName.value) || "";
    var authorRaw = (meta.Artist && meta.Artist.value) || "Wikimedia Commons";
    var author = authorRaw.replace(/<[^>]+>/g, " ").trim();
    var inferredCat = category;
    if (category === "ALL") {
      if (mime.indexOf("audio/") === 0) inferredCat = "music";
      else if (mime.indexOf("video/") === 0) inferredCat = "video";
      else inferredCat = "historical";
    }
    var wantAudio = (category === "music" || category === "sfx" || category === "ambience");
    var wantVideo = (category === "video");
    if (wantAudio) {
      var isPlayableAudio = (mime.indexOf("audio/") === 0) || /\.(mp3|wav|ogg|flac|m4a)(\?|$)/i.test(rawUrlStr);
      if (!isPlayableAudio) continue;
    }
    if (wantVideo) {
      var isPlayableVideo = (mime.indexOf("video/") === 0) || /\.(mp4|webm|ogv|mov)(\?|$)/i.test(rawUrlStr);
      if (!isPlayableVideo) continue;
    }
    var cleanTitle = rawPgTitle.replace(/\.(webp|jpe?g|png|gif|svg|mp3|wav|ogg|flac|m4a|mp4|webm|ogv|mov)$/i, "").replace(/_/g, " ").trim() || rawPgTitle;
    var baseStem = sentiment.normalizeText(cleanTitle);
    if (baseStem && seenStems[baseStem]) continue;
    if (baseStem) seenStems[baseStem] = true;
    var it = buildItem(PROVIDER_BY_ID.wikimedia, {
      id: String(pg.pageid || keys[i]),
      category: inferredCat,
      title: cleanTitle,
      author: author,
      license: lic,
      width: info.width,
      height: info.height,
      durationSec: info.duration,
      tags: [mime.split("/")[0], inferredCat],
      previewUrl: wantAudio ? info.url : (info.thumburl || (wantVideo ? "" : info.url)),
      thumbUrl: wantVideo ? (info.thumburl || "") : "",
      videoPreviewUrl: wantVideo ? info.url : "",
      downloadUrl: info.url,
      pageUrl: info.descriptionurl
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeMetObject(obj) {
  if (!obj || !obj.isPublicDomain || !obj.primaryImageSmall) return null;
  return buildItem(PROVIDER_BY_ID.met, {
    id: String(obj.objectID),
    category: "historical",
    title: obj.title,
    author: obj.artistDisplayName || "The Met Museum",
    license: "CC0 1.0",
    era: obj.objectDate || obj.period || "",
    tags: [obj.department, obj.culture, obj.classification, obj.period].filter(Boolean),
    previewUrl: obj.primaryImageSmall,
    downloadUrl: obj.primaryImage || obj.primaryImageSmall,
    pageUrl: obj.objectURL
  });
}

function normalizeArtic(json) {
  var out = [];
  var data = (json && Array.isArray(json.data)) ? json.data : [];
  for (var i = 0; i < data.length; i++) {
    var d = data[i];
    if (!d || !d.is_public_domain || !d.image_id) continue;
    var iiif = "https://www.artic.edu/iiif/2/" + encodeURIComponent(String(d.image_id)) + "/full/843,/0/default.jpg";
    var it = buildItem(PROVIDER_BY_ID.artic, {
      id: String(d.id),
      category: "historical",
      title: d.title,
      author: d.artist_title || "Art Institute of Chicago",
      license: "CC0 1.0",
      era: d.date_display || "",
      tags: [d.artwork_type_title, d.style_title, d.place_of_origin].filter(Boolean),
      previewUrl: iiif,
      downloadUrl: iiif,
      pageUrl: "https://www.artic.edu/artworks/" + encodeURIComponent(String(d.id))
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeCleveland(json) {
  var out = [];
  var data = (json && Array.isArray(json.data)) ? json.data : [];
  for (var i = 0; i < data.length; i++) {
    var d = data[i];
    if (!d || d.share_license_status !== "CC0" || !d.images || !d.images.web || !d.images.web.url) continue;
    var creator = (Array.isArray(d.creators) && d.creators[0] && d.creators[0].description) || "Cleveland Museum of Art";
    var it = buildItem(PROVIDER_BY_ID.cleveland, {
      id: String(d.id),
      category: "historical",
      title: d.title,
      author: creator,
      license: "CC0 1.0",
      era: d.creation_date || "",
      tags: [d.type, d.department].filter(Boolean),
      previewUrl: d.images.web.url,
      downloadUrl: (d.images.print && d.images.print.url) || d.images.web.url,
      pageUrl: d.url
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeLoc(json, category) {
  var out = [];
  var results = (json && Array.isArray(json.results)) ? json.results : [];
  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    if (!r) continue;
    var img = Array.isArray(r.image_url) ? r.image_url[r.image_url.length - 1] : "";
    if (!img) continue;
    if (r.access_restricted === true) continue;
    // O aviso de direitos vem em texto livre: sem uma liberação explícita, não dá para chamar de domínio público
    var advisory = [].concat(r.rights_advisory || []).join(" ").trim();
    if (advisory && !/no known (copyright )?restrictions|public domain|no copyright/i.test(advisory)) continue;
    var it = buildItem(PROVIDER_BY_ID.loc, {
      id: String(r.id || i),
      category: category === "maps" ? "maps" : "historical",
      title: r.title,
      author: (Array.isArray(r.contributor) && r.contributor[0]) || "Library of Congress",
      license: "Public Domain",
      era: r.date || "",
      tags: Array.isArray(r.subject) ? r.subject.slice(0, 5) : [],
      previewUrl: img,
      downloadUrl: img,
      pageUrl: r.url
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeArchive(json, category) {
  var out = [];
  var docs = (json && json.response && Array.isArray(json.response.docs)) ? json.response.docs : [];
  for (var i = 0; i < docs.length; i++) {
    var d = docs[i];
    if (!d || !d.identifier) continue;
    var licUrl = String(d.licenseurl || "").toLowerCase();
    var lic = "UNKNOWN";
    if (licUrl.indexOf("publicdomain/zero") !== -1 || licUrl.indexOf("cc0") !== -1) lic = "CC0 1.0";
    else if (licUrl.indexOf("publicdomain/mark") !== -1) lic = "Public Domain";
    else if (licUrl.indexOf("/by/") !== -1 && licUrl.indexOf("-nc") === -1 && licUrl.indexOf("-nd") === -1) lic = "CC BY 4.0";
    else if (licUrl.indexOf("/by-sa/") !== -1 && licUrl.indexOf("-nc") === -1) lic = "CC BY-SA 4.0";
    else if (!licUrl && String(d.mediatype || "") === "movies" && String(d.collection || "").toLowerCase().indexOf("prelinger") !== -1) lic = "Public Domain";
    var dl = "https://archive.org/download/" + encodeURIComponent(String(d.identifier));
    var it = buildItem(PROVIDER_BY_ID.archive, {
      id: String(d.identifier),
      category: category === "ALL" ? (d.mediatype === "movies" ? "video" : "music") : category,
      title: d.title,
      author: Array.isArray(d.creator) ? d.creator[0] : (d.creator || "Internet Archive"),
      license: lic,
      era: d.year || "",
      tags: Array.isArray(d.subject) ? d.subject.slice(0, 5) : (d.subject ? [String(d.subject)] : []),
      previewUrl: "https://archive.org/services/img/" + encodeURIComponent(String(d.identifier)),
      downloadUrl: dl,
      pageUrl: "https://archive.org/details/" + encodeURIComponent(String(d.identifier))
    });
    if (it) out.push(it);
  }
  return out;
}

function parseHmsDuration(hms) {
  var parts = String(hms || "").trim().split(":");
  if (parts.length === 3) {
    return (Number(parts[0]) || 0) * 3600 + (Number(parts[1]) || 0) * 60 + (Number(parts[2]) || 0);
  }
  if (parts.length === 2) {
    return (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0);
  }
  return Number(hms) || 0;
}

function normalizeIncompetech(pieces, expanded, category, limit) {
  var list = Array.isArray(pieces) ? pieces : [];
  if (!list.length) return [];
  var maxOut = Math.max(4, Math.min(24, Number(limit) || 12));
  var cat = (category === "ambience") ? "ambience" : "music";

  var primaryNeedles = [];
  var secondaryNeedles = [];
  var seenN = {};
  var targetGenreIds = {};
  function addNeedle(t, primary) {
    var nt = sentiment.normalizeText(t);
    if (!nt || nt.length < 3 || seenN[nt]) return;
    seenN[nt] = true;
    if (primary) primaryNeedles.push(nt);
    else secondaryNeedles.push(nt);
  }
  if (expanded) {
    if (Array.isArray(expanded.matchedGenres)) {
      for (var mg = 0; mg < expanded.matchedGenres.length; mg++) {
        var gObj = expanded.matchedGenres[mg];
        addNeedle(gObj.en, true);
        if (Array.isArray(gObj.incompetechGenres)) {
          for (var gi = 0; gi < gObj.incompetechGenres.length; gi++) {
            targetGenreIds[String(gObj.incompetechGenres[gi])] = true;
          }
        }
      }
    }
    (expanded.searchQuery ? expanded.searchQuery.split(" ") : []).forEach(function (t) { addNeedle(t, true); });
    (expanded.baseTerms || []).forEach(function (t) { addNeedle(t, true); });
    (expanded.expandedTerms || []).forEach(function (t) { addNeedle(t, false); });
  }

  var scored = [];
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (!p || !p.url || !p.title) continue;
    var gId = String(p.genre || "");
    var gWords = INCOMPETECH_GENRE_MAP[gId] || "";
    var feelNorm = sentiment.normalizeText(p.feel || "");
    var hay = sentiment.normalizeText([p.title, p.feel, p.instruments, p.description, gWords].join(" "));
    var hayTokens = hay ? hay.split(" ") : [];
    var feelTokens = feelNorm ? feelNorm.split(" ") : [];
    var sc = 0;

    // Strong boost for exact genre match (e.g. "rock" -> genre 19, "comedy" -> genres 15/20)
    if (targetGenreIds[gId]) sc += 45;

    for (var pn = 0; pn < primaryNeedles.length; pn++) {
      var pTerm = primaryNeedles[pn];
      if (sentiment.hasWholeWordOrPhrase(feelNorm, pTerm, feelTokens)) sc += 35;
      else if (sentiment.hasWholeWordOrPhrase(hay, pTerm, hayTokens)) sc += 25;
    }
    for (var sn = 0; sn < secondaryNeedles.length; sn++) {
      var sTerm = secondaryNeedles[sn];
      if (sentiment.hasWholeWordOrPhrase(feelNorm, sTerm, feelTokens)) sc += 24;
      else if (sentiment.hasWholeWordOrPhrase(hay, sTerm, hayTokens)) sc += 10;
    }
    if (cat === "ambience" && (
      sentiment.hasWholeWordOrPhrase(hay, "ambient", hayTokens) ||
      sentiment.hasWholeWordOrPhrase(hay, "calm", hayTokens) ||
      sentiment.hasWholeWordOrPhrase(hay, "calming", hayTokens) ||
      sentiment.hasWholeWordOrPhrase(hay, "relaxed", hayTokens) ||
      sentiment.hasWholeWordOrPhrase(hay, "drone", hayTokens)
    )) {
      sc += 15;
    }
    if (sc > 0) scored.push({ p: p, sc: sc });
  }

  scored.sort(function (a, b) { return b.sc - a.sc; });
  var chosen = scored.slice(0, maxOut).map(function (x) { return x.p; });
  if (chosen.length === 0) {
    var step = Math.max(1, Math.floor(list.length / maxOut));
    for (var f = 0; f < list.length && chosen.length < maxOut; f += step) {
      if (list[f] && list[f].url && list[f].title) chosen.push(list[f]);
    }
  }

  var out = [];
  for (var c = 0; c < chosen.length; c++) {
    var tr = chosen[c];
    var feels = String(tr.feel || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    var insts = String(tr.instruments || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    var gTag = INCOMPETECH_GENRE_MAP[String(tr.genre || "")];
    var tags = feels.concat(insts).concat(gTag ? [gTag.split(" ")[0]] : []).slice(0, 10);
    var it = buildItem(PROVIDER_BY_ID.incompetech, {
      id: String(tr.isrc || tr.filename || tr.title).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 60),
      category: cat,
      title: tr.title,
      author: "Kevin MacLeod (incompetech.com)",
      license: "CC BY 4.0",
      durationSec: parseHmsDuration(tr.length),
      bpm: Number(tr.bpm) || 0,
      instrument: insts.slice(0, 3).join(", "),
      tags: tags,
      previewUrl: tr.url,
      downloadUrl: tr.url,
      pageUrl: tr.filmmusicURL || tr.video || "https://incompetech.com/music/royalty-free/music.html"
    });
    if (it) {
      if (tr.credit && typeof tr.credit === "string") {
        it.attributionText = tr.credit.replace(/\r?\n/g, " — ").trim();
      }
      out.push(it);
    }
  }
  return out;
}

function normalizeIconify(json) {
  var out = [];
  var icons = (json && Array.isArray(json.icons)) ? json.icons : [];
  for (var i = 0; i < icons.length && out.length < 24; i++) {
    var full = String(icons[i] || "");
    if (full.indexOf(":") === -1) continue;
    var parts = full.split(":");
    var prefix = encodeURIComponent(parts[0]);
    var name = encodeURIComponent(parts[1]);
    var svgUrl = "https://api.iconify.design/" + prefix + "/" + name + ".svg?color=%23ffffff&height=512";
    var it = buildItem(PROVIDER_BY_ID.iconify, {
      id: full,
      category: "icon",
      title: parts[1].replace(/-/g, " ") + " (" + parts[0] + ")",
      author: parts[0],
      license: "MIT",
      tags: ["icon", "svg", parts[0], parts[1]],
      previewUrl: svgUrl,
      downloadUrl: svgUrl,
      pageUrl: "https://api.iconify.design/" + prefix + "/" + name + ".svg",
      isSvg: true
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeSimpleIcons(query) {
  var norm = sentiment.normalizeText(query);
  var generic = { "": true, "logo": true, "logos": true, "brand": true, "cinematic": true, "icon": true, "icons": true, "youtube": true };
  if (generic[norm] && norm !== "youtube") {
    var popular = ["YouTube", "Instagram", "TikTok", "Spotify", "WhatsApp", "Discord", "GitHub", "X"];
    var out = [];
    for (var i = 0; i < popular.length; i++) {
      var pName = popular[i];
      var pSlug = pName.toLowerCase().replace(/[^a-z0-9]/g, "");
      var pUrl = "https://cdn.simpleicons.org/" + encodeURIComponent(pSlug) + "/ffffff";
      var pIt = buildItem(PROVIDER_BY_ID.simpleicons, {
        id: "si-" + pSlug,
        category: "logo",
        title: "Logo " + pName,
        author: "Simple Icons",
        license: "CC0 1.0",
        tags: ["logo", "png", "svg", "marca", pSlug],
        previewUrl: pUrl,
        thumbUrl: pUrl,
        downloadUrl: pUrl,
        pageUrl: pUrl,
        isSvg: true
      });
      if (pIt) out.push(pIt);
    }
    return out;
  }
  var slug = norm.replace(/[^a-z0-9]/g, "");
  if (!slug) return [];
  var svgUrl = "https://cdn.simpleicons.org/" + encodeURIComponent(slug) + "/ffffff";
  var it = buildItem(PROVIDER_BY_ID.simpleicons, {
    id: "si-" + slug,
    category: "logo",
    title: "Logo " + String(query || "").trim(),
    author: "Simple Icons",
    license: "CC0 1.0",
    tags: ["logo", "png", "svg", "marca", slug],
    previewUrl: svgUrl,
    thumbUrl: svgUrl,
    downloadUrl: svgUrl,
    pageUrl: svgUrl,
    isSvg: true
  });
  return it ? [it] : [];
}

function normalizeNasa(json, category) {
  var out = [];
  var items = (json && json.collection && Array.isArray(json.collection.items)) ? json.collection.items : [];
  for (var i = 0; i < items.length; i++) {
    var entry = items[i];
    var data = entry && Array.isArray(entry.data) ? entry.data[0] : null;
    if (!data) continue;
    var link = entry && Array.isArray(entry.links) ? entry.links[0] : null;
    var imgUrl = link && link.href ? link.href : "";
    if (!imgUrl) continue;
    var isNasaVideo = data.media_type === "video";
    var it = buildItem(PROVIDER_BY_ID.nasa, {
      id: String(data.nasa_id || i),
      category: isNasaVideo ? "video" : (category === "historical" ? "historical" : "image"),
      title: data.title,
      author: data.photographer || data.center || "NASA",
      license: "NASA",
      era: data.date_created ? String(data.date_created).slice(0, 4) : "",
      tags: Array.isArray(data.keywords) ? data.keywords.slice(0, 5) : ["space", "nasa"],
      previewUrl: imgUrl,
      thumbUrl: imgUrl,
      assetManifestUrl: isNasaVideo ? safeHttpsUrl(entry.href) : "",
      downloadUrl: imgUrl,
      pageUrl: "https://images-assets.nasa.gov/" + encodeURIComponent(String(data.media_type || "image")) + "/" + encodeURIComponent(String(data.nasa_id || "")) + "/"
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizePixabay(json, isVideo) {
  var out = [];
  var hits = (json && Array.isArray(json.hits)) ? json.hits : [];
  for (var i = 0; i < hits.length; i++) {
    var h = hits[i];
    if (!h) continue;
    var dl = isVideo
      ? ((h.videos && ((h.videos.large && h.videos.large.url) || (h.videos.medium && h.videos.medium.url))) || "")
      : (h.largeImageURL || h.webformatURL || "");
    var pvThumb = isVideo
      ? ((h.videos && ((h.videos.medium && h.videos.medium.thumbnail) || (h.videos.tiny && h.videos.tiny.thumbnail))) || h.userImageURL || "")
      : (h.webformatURL || dl);
    var vPv = isVideo
      ? ((h.videos && ((h.videos.tiny && h.videos.tiny.url) || (h.videos.small && h.videos.small.url))) || dl)
      : "";
    var it = buildItem(PROVIDER_BY_ID.pixabay, {
      id: String(h.id),
      category: isVideo ? "video" : "image",
      title: h.tags ? String(h.tags).split(",")[0] : ("Pixabay #" + h.id),
      author: h.user || "Pixabay",
      license: "Pixabay License",
      durationSec: h.duration || 0,
      width: h.imageWidth || (h.videos && h.videos.medium && h.videos.medium.width) || 0,
      height: h.imageHeight || (h.videos && h.videos.medium && h.videos.medium.height) || 0,
      tags: h.tags ? String(h.tags).split(",").map(function (s) { return s.trim(); }) : [],
      previewUrl: pvThumb,
      thumbUrl: pvThumb,
      videoPreviewUrl: vPv,
      downloadUrl: dl,
      pageUrl: h.pageURL
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizePexels(json, isVideo) {
  var out = [];
  var list = (json && Array.isArray(isVideo ? json.videos : json.photos)) ? (isVideo ? json.videos : json.photos) : [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (!item) continue;
    var dl = "";
    var pv = "";
    var vPv = "";
    if (isVideo) {
      var files = Array.isArray(item.video_files) ? item.video_files : [];
      var best = files[0];
      var light = null;
      for (var f = 0; f < files.length; f++) {
        var vf = files[f];
        if (!vf || !vf.link) continue;
        if (vf.width >= 1280 && (!best || vf.width <= 1920)) best = vf;
        if (vf.width > 0 && vf.width <= 960 && (!light || vf.width < light.width)) light = vf;
      }
      dl = (best && best.link) || "";
      vPv = (light && light.link) || dl;
      pv = item.image || "";
    } else {
      dl = (item.src && (item.src.large2x || item.src.original || item.src.large)) || "";
      pv = (item.src && (item.src.medium || item.src.small)) || dl;
    }
    var it = buildItem(PROVIDER_BY_ID.pexels, {
      id: String(item.id),
      category: isVideo ? "video" : "image",
      title: item.alt || (isVideo ? ("Pexels Video #" + item.id) : ("Pexels Photo #" + item.id)),
      author: isVideo ? ((item.user && item.user.name) || "Pexels") : (item.photographer || "Pexels"),
      license: "Pexels License",
      durationSec: item.duration || 0,
      width: item.width,
      height: item.height,
      tags: [isVideo ? "video" : "photo", "pexels"],
      previewUrl: pv,
      thumbUrl: isVideo ? pv : "",
      videoPreviewUrl: vPv,
      downloadUrl: dl,
      pageUrl: item.url
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeFreesound(json, category) {
  var out = [];
  var list = (json && Array.isArray(json.results)) ? json.results : [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i];
    if (!r || !r.previews) continue;
    var dl = r.previews["preview-hq-mp3"] || r.previews["preview-lq-mp3"] || "";
    var licRaw = String(r.license || "");
    var lic = "UNKNOWN";
    if (licRaw.indexOf("publicdomain/zero") !== -1) lic = "CC0 1.0";
    else if (licRaw.indexOf("/by/") !== -1 && licRaw.indexOf("by-nc") === -1 && licRaw.indexOf("by-nd") === -1) lic = "CC BY 4.0";
    else if (licRaw.indexOf("/by-sa/") !== -1 && licRaw.indexOf("by-nc") === -1) lic = "CC BY-SA 4.0";
    var it = buildItem(PROVIDER_BY_ID.freesound, {
      id: String(r.id),
      category: category === "ambience" ? "ambience" : "sfx",
      title: r.name,
      author: r.username || "Freesound",
      license: lic,
      durationSec: r.duration || 0,
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 8) : [],
      previewUrl: dl,
      downloadUrl: dl,
      pageUrl: r.url
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeJamendo(json) {
  var out = [];
  var list = (json && Array.isArray(json.results)) ? json.results : [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i];
    if (!r || !r.audio) continue;
    var licUrl = String(r.license_ccurl || "").toLowerCase();
    var lic = "UNKNOWN";
    if (licUrl.indexOf("by-nc") !== -1 || licUrl.indexOf("by-nd") !== -1) lic = "BY-NC";
    else if (licUrl.indexOf("by-sa") !== -1) lic = "CC BY-SA 3.0";
    else if (licUrl.indexOf("/by/") !== -1) lic = "CC BY 3.0";
    var it = buildItem(PROVIDER_BY_ID.jamendo, {
      id: String(r.id),
      category: "music",
      title: r.name,
      author: r.artist_name || "Jamendo",
      license: lic,
      durationSec: r.duration || 0,
      tags: (r.musicinfo && r.musicinfo.tags && Array.isArray(r.musicinfo.tags.genres)) ? r.musicinfo.tags.genres : ["music"],
      previewUrl: r.audio,
      thumbUrl: r.image,
      downloadUrl: r.audio,
      pageUrl: r.shareurl
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeSmithsonian(json) {
  var out = [];
  var rows = (json && json.response && Array.isArray(json.response.rows)) ? json.response.rows : [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var media = row && row.content && row.content.descriptiveNonRepeating && row.content.descriptiveNonRepeating.online_media && row.content.descriptiveNonRepeating.online_media.media;
    var first = Array.isArray(media) ? media[0] : null;
    if (!first || !first.content) continue;
    var it = buildItem(PROVIDER_BY_ID.smithsonian, {
      id: String(row.id || i),
      category: "historical",
      title: row.title,
      author: "Smithsonian Institution",
      license: "CC0 1.0",
      tags: ["smithsonian", "cc0", "historical"],
      previewUrl: first.thumbnail || first.content,
      downloadUrl: first.content,
      pageUrl: row.content.descriptiveNonRepeating.record_link
    });
    if (it) out.push(it);
  }
  return out;
}

function normalizeUnsplash(json) {
  var out = [];
  var list = (json && Array.isArray(json.results)) ? json.results : [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i];
    if (!r || !r.urls || !r.urls.regular) continue;
    var it = buildItem(PROVIDER_BY_ID.unsplash, {
      id: String(r.id),
      category: "image",
      title: r.alt_description || r.description || ("Unsplash #" + r.id),
      author: (r.user && r.user.name) || "Unsplash Photographer",
      license: "Unsplash License",
      width: r.width,
      height: r.height,
      tags: ["photo", "unsplash"],
      previewUrl: r.urls.small || r.urls.regular,
      downloadUrl: r.urls.regular,
      pageUrl: r.links && r.links.html
    });
    if (it) out.push(it);
  }
  return out;
}

/* -------------------- PROVIDER SEARCH RUNNER -------------------- */

function buildProviderRequest(provider, queryEn, category, secrets, limit, expanded) {
  var qStr = queryEn || "ambient";
  var musicQ = (category === "music" && expanded && expanded.apiMusicQuery) ? expanded.apiMusicQuery : qStr;
  var q = encodeURIComponent(qStr);
  var mq = encodeURIComponent(musicQ);
  var lim = Math.max(4, Math.min(20, limit || 10));
  var headers = {};
  var url = "";

  switch (provider.id) {
    case "openverse": {
      var endpoint = (category === "music" || category === "sfx" || category === "ambience") ? "audio" : "images";
      var ovExtra = "";
      if (category === "music") ovExtra = "&category=music";
      else if (category === "sfx") ovExtra = "&category=sound_effect";
      url = "https://api.openverse.org/v1/" + endpoint + "/?q=" + (category === "music" ? mq : q) + ovExtra + "&page_size=" + Math.max(lim, 16) + "&license=cc0,pdm,by,by-sa";
      break;
    }
    case "wikimedia": {
      var wmType = (category === "music" || category === "sfx" || category === "ambience")
        ? "filetype:audio "
        : (category === "video" ? "filetype:video " : ((category === "ALL" || category === "image") ? "filetype:bitmap " : ""));
      var wmQuery = (category === "music") ? musicQ : qStr;
      url = "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=" + lim + "&gsrsearch=" + encodeURIComponent(wmType + (wmQuery || "history")) + "&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=640&format=json";
      break;
    }
    case "artic":
      url = "https://api.artic.edu/api/v1/artworks/search?q=" + q + "&query[term][is_public_domain]=true&limit=" + lim + "&fields=id,title,artist_title,date_display,image_id,is_public_domain,artwork_type_title,style_title,place_of_origin";
      break;
    case "cleveland":
      url = "https://openaccess-api.clevelandart.org/api/artworks/?q=" + q + "&cc0=1&has_image=1&limit=" + lim;
      break;
    case "loc":
      url = "https://www.loc.gov/" + (category === "maps" ? "maps" : "photos") + "/?q=" + q + "&fo=json&c=" + lim;
      break;
    case "archive": {
      var mt = (category === "video") ? "movies" : "audio";
      var cleanQ = String((category === "music" ? musicQ : qStr) || "ambient").replace(/[()":\/]/g, " ").trim() || "ambient";
      var topicClause = cleanQ;
      var excludeClause = "";
      if (category === "sfx") {
        topicClause = "(" + cleanQ + " AND (subject:\"sound effect\" OR subject:sfx OR subject:foley OR title:sfx))";
      } else if (category === "ambience") {
        topicClause = "(" + cleanQ + " OR ambience OR ambient OR nature)";
      } else if (category === "music") {
        excludeClause = " AND NOT (subject:\"sound effects\" OR subject:sfx OR subject:foley OR collection:librivoxaudio OR subject:audiobook OR subject:speech)";
      }
      var licClause = "(licenseurl:*publicdomain* OR licenseurl:*creativecommons*)";
      url = "https://archive.org/advancedsearch.php?q=" + encodeURIComponent(topicClause + " AND mediatype:" + mt + " AND " + licClause + excludeClause) + "&fl[]=identifier,title,creator,licenseurl,year,mediatype,subject,collection&rows=" + Math.max(lim, 14) + "&output=json";
      break;
    }
    case "incompetech":
      url = "https://incompetech.com/music/royalty-free/pieces.json";
      break;
    case "iconify":
      url = "https://api.iconify.design/search?query=" + q + "&limit=" + lim;
      break;
    case "simpleicons":
      return { directItems: normalizeSimpleIcons(queryEn) };
    case "nasa":
      url = "https://images-api.nasa.gov/search?q=" + q + "&media_type=" + (category === "video" ? "video" : "image") + "&page_size=" + lim;
      break;
    case "met":
      url = "https://collectionapi.metmuseum.org/public/collection/v1/search?hasImages=true&isPublicDomain=true&q=" + q;
      break;
    case "pixabay":
      if (!secrets.pixabay) return { skipped: "Sem chave Pixabay (opcional)." };
      url = "https://pixabay.com/api/" + (category === "video" ? "videos/" : "") + "?key=" + encodeURIComponent(secrets.pixabay) + "&q=" + q + "&per_page=" + lim + "&safesearch=true";
      break;
    case "pexels":
      if (!secrets.pexels) return { skipped: "Sem chave Pexels (opcional)." };
      headers.Authorization = secrets.pexels;
      url = "https://api.pexels.com/" + (category === "video" ? "videos/search" : "v1/search") + "?query=" + q + "&per_page=" + lim;
      break;
    case "freesound":
      if (!secrets.freesound) return { skipped: "Sem chave Freesound (opcional)." };
      headers.Authorization = "Token " + secrets.freesound;
      url = "https://freesound.org/apiv2/search/text/?query=" + q + "&page_size=" + lim + "&fields=id,name,username,duration,tags,license,previews,url";
      break;
    case "jamendo": {
      if (!secrets.jamendo) return { skipped: "Sem chave Jamendo (opcional)." };
      var jTags = "";
      if (expanded && ((expanded.matchedGenres && expanded.matchedGenres.length) || (expanded.matchedFamilies && expanded.matchedFamilies.length))) {
        var tagPool = [];
        if (expanded.matchedGenres) expanded.matchedGenres.forEach(function (g) { tagPool.push(g.en); });
        if (expanded.matchedFamilies) expanded.matchedFamilies.forEach(function (f) { tagPool.push(f.id); });
        jTags = "&fuzzytags=" + encodeURIComponent(tagPool.slice(0, 3).join("+"));
      }
      url = "https://api.jamendo.com/v3.0/tracks/?client_id=" + encodeURIComponent(secrets.jamendo) + "&format=json&limit=" + lim + "&include=musicinfo&search=" + q + jTags;
      break;
    }
    case "smithsonian":
      if (!secrets.smithsonian) return { skipped: "Sem chave Smithsonian (opcional)." };
      url = "https://api.si.edu/openaccess/api/v1.0/search?api_key=" + encodeURIComponent(secrets.smithsonian) + "&q=" + q + "&rows=" + lim;
      break;
    case "unsplash":
      if (!secrets.unsplash) return { skipped: "Sem chave Unsplash (opcional)." };
      headers.Authorization = "Client-ID " + secrets.unsplash;
      url = "https://api.unsplash.com/search/photos?query=" + q + "&per_page=" + lim;
      break;
    default:
      return { skipped: "Provedor desconhecido." };
  }

  return { url: url, headers: headers };
}

function normalizeByProvider(providerId, json, category) {
  switch (providerId) {
    case "openverse": return normalizeOpenverse(json, category);
    case "wikimedia": return normalizeWikimedia(json, category);
    case "artic": return normalizeArtic(json);
    case "cleveland": return normalizeCleveland(json);
    case "loc": return normalizeLoc(json, category);
    case "archive": return normalizeArchive(json, category);
    case "iconify": return normalizeIconify(json);
    case "nasa": return normalizeNasa(json, category);
    case "pixabay": return normalizePixabay(json, category === "video");
    case "pexels": return normalizePexels(json, category === "video");
    case "freesound": return normalizeFreesound(json, category);
    case "jamendo": return normalizeJamendo(json);
    case "smithsonian": return normalizeSmithsonian(json);
    case "unsplash": return normalizeUnsplash(json);
    default: return [];
  }
}

var KEY_SCOPES_PT = {
  pixabay: "Fotos, Texturas e Vídeos",
  pexels: "Vídeos e Fotos",
  freesound: "SFX e Ambientes",
  jamendo: "Música",
  nasa: "Espaço, Vídeo e Histórico",
  smithsonian: "Acervo Histórico CC0",
  unsplash: "Fotos (requer crédito)",
  gemini: "IA que organiza seus arquivos e sugere trilhas"
};

function verifyApiKey(keyName, apiKey, opts) {
  var k = String(keyName || "").trim().toLowerCase();
  var key = String(apiKey || "").trim();
  var o = opts || {};
  var scopePtBr = KEY_SCOPES_PT[k] || "API externa";
  if (!KEY_SCOPES_PT[k]) {
    return Promise.resolve({ ok: false, keyName: k, status: "invalid", scopePtBr: scopePtBr, message: "Chave não suportada." });
  }
  if (!key) {
    return Promise.resolve({ ok: false, keyName: k, status: "missing", scopePtBr: scopePtBr, message: "Não configurada" });
  }

  var url = "";
  var headers = {};
  var providerId = k;
  var method = "GET";
  var body = null;

  switch (k) {
    case "pixabay":
      url = "https://pixabay.com/api/?key=" + encodeURIComponent(key) + "&q=nature&per_page=3&safesearch=true";
      break;
    case "pexels":
      url = "https://api.pexels.com/v1/search?query=nature&per_page=1";
      headers.Authorization = key;
      break;
    case "freesound":
      url = "https://freesound.org/apiv2/search/text/?query=bell&page_size=1&fields=id,name";
      headers.Authorization = "Token " + key;
      break;
    case "jamendo":
      url = "https://api.jamendo.com/v3.0/tracks/?client_id=" + encodeURIComponent(key) + "&format=json&limit=1";
      break;
    case "nasa":
      url = "https://images-api.nasa.gov/search?q=earth&page_size=1";
      headers["x-api-key"] = key;
      break;
    case "smithsonian":
      url = "https://api.si.edu/openaccess/api/v1.0/search?api_key=" + encodeURIComponent(key) + "&q=art&rows=1";
      break;
    case "unsplash":
      url = "https://api.unsplash.com/search/photos?query=nature&per_page=1";
      headers.Authorization = "Client-ID " + key;
      break;
    case "gemini": {
      var model = geminiModel.resolveGeminiModel(String(o.model || "").replace(/[^a-zA-Z0-9._-]/g, ""));
      url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + "?fields=name";
      headers["x-goog-api-key"] = key;
      break;
    }
  }

  var t0 = Date.now();
  return sourceSec.secureRequest(url, {
    providerId: providerId,
    method: method,
    body: body,
    headers: headers,
    kind: "json",
    maxBytes: 256 * 1024,
    timeoutMs: 7000,
    transport: o.transport,
    dnsLookup: o.dnsLookup
  }).then(function (res) {
    var latencyMs = Date.now() - t0;
    var code = res.statusCode || 0;
    var json = parseJsonSafe(res.body);

    if (code === 429) {
      return { ok: false, keyName: k, status: "rate_limited", httpStatus: code, latencyMs: latencyMs, scopePtBr: scopePtBr, message: "Limite temporário (HTTP 429)" };
    }
    if (code === 400 || code === 401 || code === 403) {
      return { ok: false, keyName: k, status: "invalid", httpStatus: code, latencyMs: latencyMs, scopePtBr: scopePtBr, message: "Chave inválida ou rejeitada (HTTP " + code + ")" };
    }
    if (code < 200 || code >= 300 || !json) {
      return { ok: false, keyName: k, status: "network_error", httpStatus: code, latencyMs: latencyMs, scopePtBr: scopePtBr, message: "Resposta inesperada (HTTP " + code + ")" };
    }

    // Jamendo returns HTTP 200 with headers.code !== 0 on invalid client_id
    if (k === "jamendo" && json.headers && Number(json.headers.code || 0) !== 0) {
      return { ok: false, keyName: k, status: "invalid", httpStatus: code, latencyMs: latencyMs, scopePtBr: scopePtBr, message: "Client ID Jamendo inválido" };
    }

    var sampleCount = 0;
    if (Array.isArray(json.hits)) sampleCount = json.hits.length;
    else if (Array.isArray(json.photos)) sampleCount = json.photos.length;
    else if (Array.isArray(json.results)) sampleCount = json.results.length;
    else if (json.collection && Array.isArray(json.collection.items)) sampleCount = json.collection.items.length;
    else if (json.response && Array.isArray(json.response.rows)) sampleCount = json.response.rows.length;
    else if (json.name) sampleCount = 1;

    var msg = "Conectada (" + latencyMs + "ms" + (sampleCount > 0 ? (" · " + sampleCount + " teste)") : ")");
    return {
      ok: true,
      keyName: k,
      status: "valid",
      httpStatus: code,
      latencyMs: latencyMs,
      sampleCount: sampleCount,
      scopePtBr: scopePtBr,
      message: msg
    };
  }).catch(function (err) {
    var safeMsg = String((err && err.message) || "falha de rede");
    if (key.length >= 6) safeMsg = safeMsg.split(key).join("***");
    return {
      ok: false,
      keyName: k,
      status: "network_error",
      latencyMs: Date.now() - t0,
      scopePtBr: scopePtBr,
      message: "Erro de rede: " + safeMsg.slice(0, 90)
    };
  });
}

function createMediaHub(options) {
  var opts = options || {};
  var store = opts.store;
  var watchdog = opts.watchdog || null;
  var transport = opts.transport || null;
  var dnsLookup = opts.dnsLookup || null;
  var incompetechCatalogCache = null;
  var incompetechPromise = null;
  var openverseCooldownUntil = 0;

  function loadIncompetechCatalog(childAbort) {
    if (incompetechCatalogCache) return Promise.resolve(incompetechCatalogCache);
    if (store && typeof store.getSearchCacheEntry === "function") {
      var cachedCat = store.getSearchCacheEntry("incompetech_full_catalog_v1");
      if (Array.isArray(cachedCat) && cachedCat.length > 0) {
        incompetechCatalogCache = cachedCat;
        return Promise.resolve(cachedCat);
      }
    }
    if (incompetechPromise) return incompetechPromise;
    incompetechPromise = sourceSec.secureRequest("https://incompetech.com/music/royalty-free/pieces.json", {
      providerId: "incompetech",
      kind: "json",
      maxBytes: 2 * 1024 * 1024,
      timeoutMs: 9000,
      abortRef: childAbort,
      transport: transport,
      dnsLookup: dnsLookup
    }).then(function (res) {
      incompetechPromise = null;
      if (res.statusCode < 200 || res.statusCode >= 300) throw new Error("HTTP " + res.statusCode);
      var arr = parseJsonSafe(res.body);
      if (!Array.isArray(arr)) throw new Error("Catálogo Incompetech inválido");
      incompetechCatalogCache = arr;
      if (store && typeof store.setSearchCacheEntry === "function") {
        try { store.setSearchCacheEntry("incompetech_full_catalog_v1", arr, 7 * DAY); } catch (_c) {}
      }
      return arr;
    }).catch(function (err) {
      incompetechPromise = null;
      throw err;
    });
    return incompetechPromise;
  }

  function prewarmIncompetech() {
    return loadIncompetechCatalog(null).then(function (arr) {
      return { ok: true, count: arr.length };
    }).catch(function (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    });
  }

  function fetchProvider(provider, expanded, category, secrets, limit, childAbort) {
    if (childAbort && childAbort.aborted) {
      return Promise.resolve({ providerId: provider.id, aborted: true, items: [] });
    }
    if (watchdog && watchdog.isQuarantined(provider.id)) {
      return Promise.resolve({ providerId: provider.id, quarantined: true, items: [] });
    }
    if (provider.id === "openverse" && Date.now() < openverseCooldownUntil) {
      return Promise.resolve({ providerId: "openverse", error: "Openverse em pausa (HTTP 429)", items: [] });
    }
    var apiQuery = (expanded && (expanded.searchQuery || expanded.englishQuery)) || "";
    if (provider.id === "incompetech") {
      // O catálogo é compartilhado: cancelar uma busca não pode derrubar o download das outras
      return loadIncompetechCatalog(null).then(function (arr) {
        return {
          providerId: "incompetech",
          items: normalizeIncompetech(arr, expanded, category, limit || 12)
        };
      }).catch(function (err) {
        if (err && err.code === "TTM_ABORTED") return { providerId: "incompetech", aborted: true, items: [] };
        return { providerId: "incompetech", error: (err && err.message) || String(err), items: [] };
      });
    }

    var reqSpec = buildProviderRequest(provider, apiQuery, category, secrets, limit, expanded);
    if (reqSpec.directItems) {
      return Promise.resolve({ providerId: provider.id, items: reqSpec.directItems });
    }
    if (reqSpec.skipped) {
      return Promise.resolve({ providerId: provider.id, skipped: reqSpec.skipped, items: [] });
    }

    var cacheKey = provider.id + "|" + category + "|" + ((category === "music" && expanded && expanded.apiMusicQuery) || apiQuery).toLowerCase();
    if (store && typeof store.getSearchCacheEntry === "function") {
      var cached = store.getSearchCacheEntry(cacheKey);
      if (cached) {
        return Promise.resolve({ providerId: provider.id, fromCache: true, items: cached });
      }
    }

    return sourceSec.secureRequest(reqSpec.url, {
      providerId: provider.id,
      kind: "json",
      headers: reqSpec.headers,
      timeoutMs: 6500,
      abortRef: childAbort,
      transport: transport,
      dnsLookup: dnsLookup
    }).then(function (res) {
      if (childAbort && childAbort.aborted) return { providerId: provider.id, aborted: true, items: [] };
      if (res.statusCode === 429 && provider.id === "openverse") {
        openverseCooldownUntil = Date.now() + 10 * 60 * 1000;
        return { providerId: "openverse", error: "HTTP 429 (pausa de 10min)", items: [] };
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        return { providerId: provider.id, error: "HTTP " + res.statusCode, items: [] };
      }
      var json = parseJsonSafe(res.body);
      if (!json) {
        if (watchdog) watchdog.quarantineProvider(provider.id, "Resposta JSON inválida/corrompida durante busca.");
        return { providerId: provider.id, error: "JSON inválido (fonte colocada em quarentena).", quarantined: true, items: [] };
      }
      if (provider.id === "wikimedia" && json.error) {
        return { providerId: "wikimedia", error: "Wikimedia ocupado (tente novamente)", items: [] };
      }

      if (provider.id === "met") {
        var ids = Array.isArray(json.objectIDs) ? json.objectIDs.slice(0, 4) : [];
        return Promise.all(ids.map(function (oid) {
          return sourceSec.secureRequest("https://collectionapi.metmuseum.org/public/collection/v1/objects/" + encodeURIComponent(String(oid)), {
            providerId: "met",
            kind: "json",
            timeoutMs: 4500,
            abortRef: childAbort,
            transport: transport,
            dnsLookup: dnsLookup
          }).then(function (oRes) {
            return normalizeMetObject(parseJsonSafe(oRes.body));
          }).catch(function () { return null; });
        })).then(function (metItems) {
          var clean = metItems.filter(Boolean);
          if (store && clean.length) store.setSearchCacheEntry(cacheKey, clean, provider.ttlMs);
          return { providerId: "met", items: clean };
        });
      }

      var items = normalizeByProvider(provider.id, json, category);
      if (provider.id === "nasa" && items.some(function (x) { return x.mediaKind === "video" && x.assetManifestUrl; })) {
        var nasaTargets = items.slice(0, 5);
        return Promise.all(nasaTargets.map(function (it) {
          if (it.mediaKind !== "video" || !it.assetManifestUrl) return it;
          if (!sourceSec.validateProviderUrl(it.assetManifestUrl, "nasa").ok) return null;
          return sourceSec.secureRequest(it.assetManifestUrl, {
            providerId: "nasa",
            kind: "json",
            maxBytes: 256 * 1024,
            timeoutMs: 4500,
            abortRef: childAbort,
            transport: transport,
            dnsLookup: dnsLookup
          }).then(function (mRes) {
            var arr = parseJsonSafe(mRes.body);
            if (!Array.isArray(arr)) return null;
            var mp4s = arr.map(safeHttpsUrl).filter(function (u) {
              return u && /\.mp4(\?|$)/i.test(u) && sourceSec.validateProviderUrl(u, "nasa").ok;
            });
            if (!mp4s.length) return null;
            function pickMp4(patterns) {
              for (var pp = 0; pp < patterns.length; pp++) {
                for (var mi = 0; mi < mp4s.length; mi++) {
                  if (mp4s[mi].toLowerCase().indexOf(patterns[pp]) !== -1) return mp4s[mi];
                }
              }
              return mp4s[0];
            }
            var bestDl = pickMp4(["~medium.mp4", "~small.mp4", "~mobile.mp4", "~orig.mp4"]);
            var lightPv = pickMp4(["~mobile.mp4", "~small.mp4", "~medium.mp4"]);
            return Object.assign({}, it, {
              downloadUrl: bestDl,
              videoPreviewUrl: lightPv
            });
          }).catch(function () { return null; });
        })).then(function (resolvedNasa) {
          var cleanNasa = resolvedNasa.filter(Boolean);
          if (store && cleanNasa.length) store.setSearchCacheEntry(cacheKey, cleanNasa, provider.ttlMs);
          return { providerId: "nasa", items: cleanNasa };
        });
      }
      if (provider.id === "archive" && items.length > 0) {
        var topItems = items.slice(0, 5);
        return Promise.all(topItems.map(function (it) {
          var idEnc = encodeURIComponent(String(it.id));
          var isVidItem = (category === "video" || it.mediaKind === "video");
          return sourceSec.secureRequest("https://archive.org/metadata/" + idEnc + "/files", {
            providerId: "archive",
            kind: "json",
            maxBytes: 512 * 1024,
            timeoutMs: 4500,
            abortRef: childAbort,
            transport: transport,
            dnsLookup: dnsLookup
          }).then(function (fRes) {
            var fJson = parseJsonSafe(fRes.body);
            var files = (fJson && Array.isArray(fJson.result)) ? fJson.result : [];
            var bestFile = null;
            var lightVidFile = null;
            if (isVidItem) {
              var vidPrefs = [".mp4", ".webm", ".ogv"];
              var fallbackVid = null;
              var smallestSize = Infinity;
              for (var vp = 0; vp < vidPrefs.length; vp++) {
                for (var vi = 0; vi < files.length; vi++) {
                  var vf = files[vi];
                  var vName = String((vf && vf.name) || "");
                  var vLow = vName.toLowerCase();
                  if (vLow.slice(-vidPrefs[vp].length) !== vidPrefs[vp]) continue;
                  if (vLow.indexOf("_spectrogram") !== -1 || vLow.indexOf("__ia_thumb") !== -1) continue;
                  var vSize = Number((vf && vf.size) || 0);
                  if (!fallbackVid) fallbackVid = vName;
                  if (!bestFile && (vSize === 0 || vSize <= 60 * 1024 * 1024)) {
                    bestFile = vName;
                  }
                  if (vidPrefs[vp] === ".mp4" && vSize > 0 && vSize <= 12 * 1024 * 1024 && vSize < smallestSize) {
                    smallestSize = vSize;
                    lightVidFile = vName;
                  }
                }
              }
              if (!bestFile) bestFile = fallbackVid;
            } else {
              var prefOrder = [".mp3", ".ogg", ".wav", ".flac", ".m4a"];
              for (var p = 0; p < prefOrder.length && !bestFile; p++) {
                for (var fi = 0; fi < files.length; fi++) {
                  var fname = String((files[fi] && files[fi].name) || "");
                  if (fname.toLowerCase().slice(-prefOrder[p].length) === prefOrder[p] && fname.indexOf("_spectrogram") === -1) {
                    bestFile = fname;
                    break;
                  }
                }
              }
            }
            if (!bestFile) return null;
            var directUrl = "https://archive.org/download/" + idEnc + "/" + bestFile.split("/").map(encodeURIComponent).join("/");
            if (!sourceSec.validateProviderUrl(directUrl, "archive").ok) return null;
            if (isVidItem) {
              var pvFile = lightVidFile || bestFile;
              var pvUrl = "https://archive.org/download/" + idEnc + "/" + pvFile.split("/").map(encodeURIComponent).join("/");
              if (!sourceSec.validateProviderUrl(pvUrl, "archive").ok) pvUrl = directUrl;
              var thumb = "https://archive.org/services/img/" + idEnc;
              return Object.assign({}, it, {
                downloadUrl: directUrl,
                videoPreviewUrl: pvUrl,
                thumbUrl: thumb,
                previewUrl: thumb
              });
            }
            return Object.assign({}, it, { downloadUrl: directUrl, previewUrl: directUrl });
          }).catch(function () { return null; });
        })).then(function (resolved) {
          var playable = resolved.filter(Boolean);
          if (store && playable.length) store.setSearchCacheEntry(cacheKey, playable, provider.ttlMs);
          return { providerId: "archive", items: playable };
        });
      }
      if (store && items.length) store.setSearchCacheEntry(cacheKey, items, provider.ttlMs);
      return { providerId: provider.id, items: items };
    }).catch(function (err) {
      if (err && err.code === "TTM_ABORTED") return { providerId: provider.id, aborted: true, items: [] };
      var code = err && err.code;
      if (watchdog && (code === "TTM_URL_BLOCKED" || code === "TTM_SSRF_BLOCKED" || code === "TTM_REDIRECT_LIMIT")) {
        watchdog.quarantineProvider(provider.id, err.message);
        return { providerId: provider.id, error: err.message, quarantined: true, items: [] };
      }
      return { providerId: provider.id, error: (err && err.message) || String(err), items: [] };
    });
  }

  // O endereço precisa ser do site (ou de um subdomínio dele); aparecer em outro ponto do link não conta
  function isUrlOfHost(link, host) {
    try {
      var name = new URL(String(link || "")).hostname.toLowerCase();
      return name === host || name.slice(-host.length - 1) === "." + host;
    } catch (_e) { return false; }
  }

  function applyCategoryPurityScore(it, category) {
    if (!it) return true;
    var text = [it.title || "", (it.tags || []).join(" ")].join(" ");
    if (category === "music") {
      if (MUSIC_SFX_BLOCK_RE.test(text)) return false;
      if (it.sourceId === "openverse" && it.durationSec > 0 && it.durationSec < 25 && isUrlOfHost(it.downloadUrl, "freesound.org")) {
        it.affinityScore = Math.max(0, (it.affinityScore || 0) - 35);
      }
    } else if (category === "sfx") {
      if (it.durationSec > 90) {
        it.affinityScore = Math.max(0, (it.affinityScore || 0) - 25);
      }
    }
    return true;
  }

  function search(params) {
    var p = params || {};
    var query = String(p.query || "");
    var category = String(p.category || "ALL");
    // "sound" = todos os sons: música, efeito e ambiente juntos
    var isSound = category === "sound";
    var textCat = isSound ? "ALL" : category;
    var compass = p.compass || null;
    var cfg = store ? store.getConfig() : { enabledProviders: {}, licenseMode: "separated_all" };
    var secrets = {};
    var licenseMode = p.licenseMode || cfg.licenseMode || "separated_all";
    var onPartial = typeof p.onPartial === "function" ? p.onPartial : null;
    var masterAbort = (p.abortRef && typeof p.abortRef === "object") ? p.abortRef : null;
    var childAborts = [];
    var isAborted = false;

    if (masterAbort) {
      masterAbort.abort = function () {
        isAborted = true;
        masterAbort.aborted = true;
        for (var ca = 0; ca < childAborts.length; ca++) {
          if (childAborts[ca] && typeof childAborts[ca].abort === "function") {
            try { childAborts[ca].abort(); } catch (_a) {}
          }
        }
      };
    }

    var isMyImports = (category === "my_imports");
    var localOnlyReq = Boolean(isMyImports || p.localOnly || (Array.isArray(p.providerIds) && p.providerIds.length === 1 && p.providerIds[0] === "local_pc"));
    var localSubCat = isMyImports ? String(p.localSubCategory || "ALL") : category;

    var consensusPromise = (localOnlyReq || p.skipLexicon || p._isFallback || !query.trim())
      ? Promise.resolve({})
      : Promise.race([
          lexicon.resolveQueryConsensus(query, textCat, {
            store: store,
            transport: opts.lexiconTransport || null,
            dnsLookup: dnsLookup,
            abortRef: null
          }).catch(function () { return {}; }),
          new Promise(function (resolve) { setTimeout(function () { resolve({}); }, 1200); })
        ]);

    // Abre as chaves em segundo plano na primeira busca; busca só no PC não precisa delas
    var secretsReady = localOnlyReq || !store || typeof store.prepareSecrets !== "function" ? Promise.resolve() : store.prepareSecrets().catch(function () {});

    return Promise.all([consensusPromise, secretsReady]).then(function (ready) {
      var consensusMap = ready[0];
      if (store && !localOnlyReq) secrets = store.getSecrets();
      if (isAborted) {
        return {
          expanded: sentiment.expandSentimentQuery(query, isMyImports ? localSubCat : textCat),
          licenseMode: licenseMode,
          freeNoAttr: [],
          ccBy: [],
          blockedCount: 0,
          totalVisible: 0,
          sourceCounts: {},
          providerErrors: [],
          quarantinedSkipped: [],
          skippedOptional: [],
          aborted: true
        };
      }
      var expanded = sentiment.expandSentimentQuery(query, isMyImports ? localSubCat : textCat, consensusMap, localOnlyReq ? { skipTypoCorrection: false } : null);
      var localOnly = localOnlyReq;
      var includeLocal = localOnly || !p.excludeLocal && (!Array.isArray(p.providerIds) || p.providerIds.length === 0 || p.providerIds.indexOf("local_pc") !== -1);

      var targetProviders = localOnly ? [] : PROVIDERS.filter(function (prov) {
        if (cfg.enabledProviders && cfg.enabledProviders[prov.id] === false) return false;
        if (Array.isArray(p.providerIds) && p.providerIds.length && p.providerIds.indexOf(prov.id) === -1) return false;
        if (!isSound && category !== "ALL" && prov.kinds.indexOf(category) === -1) return false;
        return true;
      });
      var jobs = [];
      targetProviders.forEach(function (prov) {
        if (!isSound) return jobs.push({ prov: prov, cat: category });
        ["music", "sfx"].forEach(function (c) { if (prov.kinds.indexOf(c) !== -1) jobs.push({ prov: prov, cat: c }); });
      });

      var allItems = [];
      var seen = {};
      var sourceCounts = {};
      var providerErrors = [];
      var quarantinedSkipped = [];
      var skippedOptional = [];
      var partialTimer = null;

      if (includeLocal && store && typeof store.getLocalLibrary === "function") {
        var lib = store.getLocalLibrary();
        if (lib && Array.isArray(lib.items) && lib.items.length > 0) {
          var localHits = localLib.searchLocalLibrary(lib.items, expanded, localSubCat, compass, localOnly ? 200 : 24, { lexiconMap: consensusMap });
          for (var lh = 0; lh < localHits.length; lh++) {
            var lit = localHits[lh];
            var lk = lit.sourceId + ":" + lit.id;
            if (seen[lk]) continue;
            seen[lk] = true;
            allItems.push(lit);
          }
          if (localHits.length > 0) {
            sourceCounts.local_pc = localHits.length;
          }
        }
      }

      function buildSnapshot(isFinal) {
        if ((category === "ALL" || isSound) && !localOnly) {
          var baseSorted = allItems.slice().sort(function (a, b) { return (b.affinityScore || 0) - (a.affinityScore || 0); });
          var srcSeen = {};
          var decorated = baseSorted.map(function (it) {
            var sid = String(it.sourceId || "");
            var n = (srcSeen[sid] || 0) + 1;
            srcSeen[sid] = n;
            var penalty = n > 2 ? (n - 2) * 4 : 0;
            return { it: it, rank: (it.affinityScore || 0) - penalty };
          });
          decorated.sort(function (a, b) { return b.rank - a.rank; });
          allItems = decorated.map(function (d) { return d.it; });
        } else {
          allItems.sort(function (a, b) { return (b.affinityScore || 0) - (a.affinityScore || 0); });
        }
        var split = sentiment.separateByLicenseTier(allItems, licenseMode);
        return {
          expanded: expanded,
          licenseMode: licenseMode,
          freeNoAttr: split.freeNoAttr,
          ccBy: split.ccBy,
          blockedCount: split.blockedCount,
          totalVisible: split.totalVisible,
          sourceCounts: Object.assign({}, sourceCounts),
          providerErrors: providerErrors.slice(),
          quarantinedSkipped: quarantinedSkipped.slice(),
          skippedOptional: skippedOptional.slice(),
          usedFallback: Boolean(p._isFallback),
          isPartial: !isFinal
        };
      }

      function schedulePartial() {
        if (!onPartial || isAborted || partialTimer) return;
        partialTimer = setTimeout(function () {
          partialTimer = null;
          if (!isAborted && allItems.length > 0) {
            try { onPartial(buildSnapshot(false)); } catch (_op) {}
          }
        }, 45);
      }

      if (localOnly) {
        return Promise.resolve(buildSnapshot(true));
      }
      if (allItems.length > 0 && onPartial) {
        try { onPartial(buildSnapshot(false)); } catch (_lp) {}
      }

      return Promise.all(jobs.map(function (job) {
        var prov = job.prov;
        var cAbort = { abort: null, aborted: false };
        childAborts.push(cAbort);
        return fetchProvider(prov, expanded, job.cat, secrets, p.limitPerProvider || 8, cAbort).then(function (b) {
          if (isAborted || b.aborted) return b;
          if (b.quarantined) quarantinedSkipped.push(b.providerId);
          if (b.error) providerErrors.push({ providerId: b.providerId, error: b.error });
          if (b.skipped) skippedOptional.push(b.providerId);
          var added = 0;
          for (var j = 0; j < b.items.length; j++) {
            var it = Object.assign({}, b.items[j]);
            var dKey = it.sourceId + ":" + it.id;
            if (seen[dKey]) continue;
            it.affinityScore = sentiment.scoreAsset(it, expanded, compass, { category: job.cat });
            if (!applyCategoryPurityScore(it, job.cat)) continue;
            seen[dKey] = true;
            allItems.push(it);
            added++;
          }
          if (added > 0) {
            sourceCounts[b.providerId] = (sourceCounts[b.providerId] || 0) + added;
            schedulePartial();
          }
          return b;
        });
      })).then(function () {
        if (partialTimer) { clearTimeout(partialTimer); partialTimer = null; }
        var finalSnap = buildSnapshot(true);

        if (isAborted) return Object.assign({}, finalSnap, { aborted: true });

        if (finalSnap.totalVisible === 0 && expanded.baseTerms.length > 0 && !p._isFallback) {
          var fbQuery = (sentiment.DEFAULT_CATEGORY_QUERIES && sentiment.DEFAULT_CATEGORY_QUERIES[category]) || "ambient";
          if (sentiment.normalizeText(fbQuery) !== sentiment.normalizeText(expanded.searchQuery || query)) {
            return search(Object.assign({}, p, { query: fbQuery, _isFallback: true, onPartial: null })).then(function (fbRes) {
              return Object.assign({}, fbRes, {
                usedFallback: true,
                fallbackQuery: fbQuery,
                originalExpanded: expanded
              });
            });
          }
        }

        return finalSnap;
      });
    });
  }

  return {
    PROVIDERS: PROVIDERS,
    PROVIDER_BY_ID: PROVIDER_BY_ID,
    KEY_SCOPES_PT: KEY_SCOPES_PT,
    INCOMPETECH_GENRE_MAP: INCOMPETECH_GENRE_MAP,
    prewarmIncompetech: prewarmIncompetech,
    verifyApiKey: function (keyName, apiKey, vOpts) {
      return verifyApiKey(keyName, apiKey, Object.assign({ transport: transport, dnsLookup: dnsLookup }, vOpts || {}));
    },
    search: search
  };
}

module.exports = {
  PROVIDERS: PROVIDERS,
  PROVIDER_BY_ID: PROVIDER_BY_ID,
  KEY_SCOPES_PT: KEY_SCOPES_PT,
  INCOMPETECH_GENRE_MAP: INCOMPETECH_GENRE_MAP,
  normalizeByProvider: normalizeByProvider,
  normalizeIncompetech: normalizeIncompetech,
  normalizeMetObject: normalizeMetObject,
  normalizeSimpleIcons: normalizeSimpleIcons,
  verifyApiKey: verifyApiKey,
  createMediaHub: createMediaHub
};
