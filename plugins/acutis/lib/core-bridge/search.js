(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TTMSearch = api;
  }
  if (typeof window !== "undefined") {
    window.TTMSearch = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var CATEGORY_META = {
    MY_PRESETS: { order: 1, title: "MEUS PRESETS", badge: "PRE" },
    MACRO: { order: 2, title: "MACROS", badge: "MAC" },
    FX_VIDEO: { order: 3, title: "EFEITOS DE VÍDEO", badge: "FX" },
    FX_AUDIO: { order: 4, title: "EFEITOS DE ÁUDIO", badge: "AUD" },
    TRANS: { order: 5, title: "TRANSIÇÕES", badge: "TRN" },
    HUB: { order: 6, title: "COMANDOS HUB", badge: "HUB" }
  };

  function normalizeText(str) {
    var s = String(str === undefined || str === null ? "" : str).toLowerCase();
    try {
      if (typeof s.normalize === "function") {
        s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      }
    } catch (_e) {
      // fallback for older engines without String.normalize
    }
    return s.replace(/\s+/g, " ").trim();
  }

  function buildAcronym(normalizedName) {
    var words = normalizedName.split(/[\s_\-./]+/);
    var out = "";
    for (var i = 0; i < words.length; i++) {
      if (words[i]) out += words[i].charAt(0);
    }
    return out;
  }

  function isSubsequence(needle, haystack) {
    var ni = 0;
    var hi = 0;
    while (ni < needle.length && hi < haystack.length) {
      if (needle.charAt(ni) === haystack.charAt(hi)) ni++;
      hi++;
    }
    return ni === needle.length;
  }

  function scoreMatch(rawQuery, rawName, rawExtra) {
    var q = normalizeText(rawQuery);
    if (!q) return 0;
    var name = normalizeText(rawName);
    if (!name) return 0;

    if (name === q) return 1000;
    if (name.indexOf(q) === 0) return 800 + Math.max(0, 50 - (name.length - q.length));

    var words = name.split(/[\s_\-./()]+/);
    for (var w = 0; w < words.length; w++) {
      if (words[w] && words[w] === q) {
        return 720 + Math.max(0, 40 - w * 5);
      }
    }
    for (var wp = 0; wp < words.length; wp++) {
      if (words[wp] && words[wp].indexOf(q) === 0) {
        return 650 + Math.max(0, 40 - wp * 5);
      }
    }

    var qTokens = q.split(" ");
    var allMatched = true;
    for (var t = 0; t < qTokens.length; t++) {
      if (!qTokens[t]) continue;
      if (name.indexOf(qTokens[t]) === -1) {
        allMatched = false;
        break;
      }
    }
    if (qTokens.length > 1 && allMatched) return 550;

    var acronym = buildAcronym(name);
    if (q.length >= 2 && acronym.indexOf(q) === 0) return 450;

    if (name.indexOf(q) !== -1) {
      return 350 + Math.max(0, 30 - name.indexOf(q));
    }

    if (q.length >= 2 && isSubsequence(q.replace(/\s+/g, ""), name.replace(/\s+/g, ""))) {
      return 200 + Math.max(0, 30 - (name.length - q.length));
    }

    if (rawExtra) {
      var extra = normalizeText(rawExtra);
      if (extra) {
        var extraAll = true;
        for (var k = 0; k < qTokens.length; k++) {
          if (qTokens[k] && extra.indexOf(qTokens[k]) === -1 && name.indexOf(qTokens[k]) === -1) {
            extraAll = false;
            break;
          }
        }
        if (extraAll) return 120;
      }
    }

    return 0;
  }

  function getCategoryKey(item) {
    if (!item) return "FX_VIDEO";
    if (item.type === "PREMIERE_PRESET" || item.type === "PRESET") return "MY_PRESETS";
    if (item.type === "MACRO") return "MACRO";
    if (item.type === "TRANS") return "TRANS";
    if (item.type === "HUB") return "HUB";
    if (item.type === "FX" && item.mediaType === "audio") return "FX_AUDIO";
    return "FX_VIDEO";
  }

  function suggestSlotCode(rawName) {
    var norm = normalizeText(rawName).replace(/[^a-z0-9\s]/g, " ").trim();
    if (!norm) return "FX";
    var words = norm.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      var combo = "";
      for (var i = 0; i < words.length && combo.length < 4; i++) {
        combo += words[i].slice(0, words.length === 2 ? 2 : 1);
      }
      if (combo.length >= 2) return combo.toUpperCase().slice(0, 4);
    }
    return words[0].toUpperCase().slice(0, 3);
  }

  function searchCatalog(query, items, options) {
    var opts = options || {};
    var maxResults = typeof opts.maxResults === "number" ? opts.maxResults : 40;
    var filterKey = opts.category || "ALL";
    var list = Array.isArray(items) ? items : [];
    var q = normalizeText(query);

    var scored = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var catKey = getCategoryKey(item);
      if (filterKey !== "ALL" && catKey !== filterKey) {
        if (!(filterKey === "FX" && (catKey === "FX_VIDEO" || catKey === "FX_AUDIO"))) {
          continue;
        }
      }
      if (!q) {
        scored.push({ item: item, score: 1, category: catKey });
        continue;
      }
      var s = scoreMatch(q, item.name, item.detail || item.matchName || "");
      if (s > 0) {
        scored.push({ item: item, score: s, category: catKey });
      }
    }

    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var oa = (CATEGORY_META[a.category] && CATEGORY_META[a.category].order) || 99;
      var ob = (CATEGORY_META[b.category] && CATEGORY_META[b.category].order) || 99;
      if (oa !== ob) return oa - ob;
      return String(a.item.name || "").localeCompare(String(b.item.name || ""));
    });

    // When there is a strong exact/prefix match, drop weak fuzzy noise (e.g. "MOTION TESTE" for "tint")
    var filteredScored = scored;
    if (q && scored.length > 0 && scored[0].score >= 800) {
      filteredScored = scored.filter(function (entry) { return entry.score >= 350; });
    }

    var trimmed = filteredScored.slice(0, maxResults);
    var groupMap = {};
    var groups = [];
    for (var j = 0; j < trimmed.length; j++) {
      var entry = trimmed[j];
      var meta = CATEGORY_META[entry.category] || { order: 99, title: entry.category, badge: "FX" };
      if (!groupMap[entry.category]) {
        groupMap[entry.category] = {
          key: entry.category,
          title: meta.title,
          order: meta.order,
          badge: meta.badge,
          maxScore: entry.score,
          items: []
        };
        groups.push(groupMap[entry.category]);
      } else if (entry.score > groupMap[entry.category].maxScore) {
        groupMap[entry.category].maxScore = entry.score;
      }
      groupMap[entry.category].items.push(entry.item);
    }

    groups.sort(function (a, b) {
      if (q && b.maxScore !== a.maxScore) return b.maxScore - a.maxScore;
      return a.order - b.order;
    });

    var flat = [];
    for (var g = 0; g < groups.length; g++) {
      for (var m = 0; m < groups[g].items.length; m++) {
        flat.push(groups[g].items[m]);
      }
    }

    return {
      totalMatched: filteredScored.length,
      groups: groups,
      flat: flat
    };
  }

  return {
    CATEGORY_META: CATEGORY_META,
    normalizeText: normalizeText,
    scoreMatch: scoreMatch,
    getCategoryKey: getCategoryKey,
    suggestSlotCode: suggestSlotCode,
    searchCatalog: searchCatalog
  };
});
