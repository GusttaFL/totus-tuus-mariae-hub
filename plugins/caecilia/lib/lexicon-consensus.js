"use strict";

var sourceSec = require("./source-security");
var sentiment = require("../client/shared/sentiment-engine");

var DAY = 24 * 60 * 60 * 1000;
var CACHE_TTL_MS = 30 * DAY;

var COMMON_EN_WORDS = {
  "the": true, "and": true, "for": true, "with": true, "from": true,
  "music": true, "song": true, "track": true, "beat": true, "sound": true,
  "audio": true, "video": true, "clip": true, "photo": true, "image": true,
  "background": true, "ambient": true, "atmosphere": true, "cinematic": true,
  "trailer": true, "underscore": true, "instrumental": true, "orchestral": true,
  "strings": true, "piano": true, "guitar": true, "drums": true, "bass": true,
  "violin": true, "cello": true, "organ": true, "choir": true, "flute": true,
  "harp": true, "synth": true, "lofi": true, "rock": true, "pop": true,
  "jazz": true, "blues": true, "metal": true, "funk": true, "soul": true,
  "folk": true, "country": true, "reggae": true, "ska": true, "disco": true,
  "polka": true, "ragtime": true, "waltz": true, "classical": true, "acoustic": true,
  "electronic": true, "hiphop": true, "rap": true, "edm": true, "house": true,
  "techno": true, "bossa": true, "samba": true, "latin": true, "epic": true,
  "happy": true, "sad": true, "funny": true, "comedy": true, "humorous": true,
  "bouncy": true, "playful": true, "quirky": true, "dark": true, "bright": true,
  "calm": true, "soft": true, "slow": true, "fast": true, "loud": true,
  "quiet": true, "warm": true, "cold": true, "deep": true, "light": true,
  "heavy": true, "clean": true, "dirty": true, "rough": true, "smooth": true,
  "short": true, "long": true, "old": true, "new": true, "vintage": true,
  "retro": true, "modern": true, "medieval": true, "historical": true,
  "renaissance": true, "baroque": true, "ancient": true, "archival": true,
  "paper": true, "wood": true, "stone": true, "glass": true, "metal": true,
  "fire": true, "water": true, "rain": true, "wind": true, "snow": true,
  "ice": true, "storm": true, "thunder": true, "ocean": true, "river": true,
  "forest": true, "mountain": true, "beach": true, "desert": true, "sky": true,
  "clouds": true, "sun": true, "moon": true, "star": true, "stars": true,
  "space": true, "earth": true, "planet": true, "galaxy": true, "city": true,
  "street": true, "night": true, "morning": true, "sunset": true, "sunrise": true,
  "nature": true, "landscape": true, "people": true, "portrait": true,
  "whoosh": true, "swoosh": true, "riser": true, "boom": true, "hit": true,
  "impact": true, "click": true, "beep": true, "bell": true, "bells": true,
  "clock": true, "footsteps": true, "door": true, "thunderstorm": true,
  "applause": true, "laugh": true, "scream": true, "whisper": true, "siren": true,
  "alarm": true, "logo": true, "icon": true, "icons": true, "map": true,
  "maps": true, "texture": true, "grain": true, "overlay": true, "grunge": true,
  "parchment": true, "engraving": true, "painting": true, "statue": true,
  "sculpture": true, "youtube": true, "instagram": true, "tiktok": true,
  "spotify": true, "whatsapp": true, "discord": true, "github": true,
  "netflix": true, "twitter": true, "facebook": true, "linkedin": true,
  "reddit": true, "twitch": true, "telegram": true, "apple": true,
  "google": true, "windows": true, "adobe": true, "premiere": true
};

function cleanCandidateTerm(raw) {
  var s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/[?!.,;:()\[\]{}"'«»„“”]/g, " ").replace(/\s+/g, " ").trim();
  // Strip leading English articles "a ", "an ", "the ", "to "
  s = s.replace(/^(?:the|an|a|to)\s+/i, "").trim();
  if (!s || s.length < 2 || s.length > 36) return "";
  if (!/^[a-z][a-z\s-]*$/.test(s)) return "";
  if (s.split(" ").length > 3) return "";
  return s;
}

function extractWiktionaryPtTranslations(wikitext) {
  var text = String(wikitext || "");
  if (!text) return [];
  var out = [];
  var seen = {};
  var re = /\{\{(?:trad|t\+?|xlat)\|en\|([^}|]+)/gi;
  var m;
  while ((m = re.exec(text)) !== null && out.length < 8) {
    var cand = cleanCandidateTerm(m[1]);
    if (cand && !seen[cand]) {
      seen[cand] = true;
      out.push(cand);
    }
  }
  return out;
}

function extractWiktionaryEnPortuguese(wikitext) {
  var text = String(wikitext || "");
  if (!text) return [];
  var sectionMatch = text.match(/==Portuguese==[\s\S]*?(?=\n==[^=]|$)/);
  if (!sectionMatch) return [];
  var lines = sectionMatch[0].split("\n");
  var out = [];
  var seen = {};
  for (var i = 0; i < lines.length && out.length < 8; i++) {
    var line = lines[i];
    if (!/^#\s+[^:*#]/.test(line)) continue;
    var stripped = line
      .replace(/^#\s+/, "")
      .replace(/\{\{[^}]+\}\}/g, " ");
    var linkRe = /\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g;
    var lm;
    var foundLink = false;
    while ((lm = linkRe.exec(stripped)) !== null && out.length < 8) {
      foundLink = true;
      var lc = cleanCandidateTerm(lm[1]);
      if (lc && !seen[lc]) {
        seen[lc] = true;
        out.push(lc);
      }
    }
    if (!foundLink) {
      var plain = stripped.split(/[;,]/)[0];
      var pc = cleanCandidateTerm(plain);
      if (pc && !seen[pc]) {
        seen[pc] = true;
        out.push(pc);
      }
    }
  }
  return out;
}

function extractMyMemoryTranslations(json) {
  if (!json || typeof json !== "object") return [];
  var out = [];
  var seen = {};
  function push(raw) {
    var c = cleanCandidateTerm(raw);
    if (c && !seen[c] && out.length < 8) {
      seen[c] = true;
      out.push(c);
    }
  }
  if (json.responseData && json.responseData.translatedText) {
    push(json.responseData.translatedText);
  }
  if (Array.isArray(json.matches)) {
    for (var i = 0; i < json.matches.length && out.length < 8; i++) {
      var m = json.matches[i];
      if (m && m.translation) push(m.translation);
    }
  }
  return out;
}

function computeConsensus(sourceResults) {
  var list = Array.isArray(sourceResults) ? sourceResults : [];
  var tally = {};

  for (var i = 0; i < list.length; i++) {
    var src = list[i];
    if (!src || !Array.isArray(src.terms) || !src.terms.length) continue;
    var weight = Number(src.weight) > 0 ? Number(src.weight) : 1.0;
    var seenInSrc = {};
    for (var j = 0; j < src.terms.length; j++) {
      var cand = cleanCandidateTerm(src.terms[j]);
      if (!cand || seenInSrc[cand]) continue;
      seenInSrc[cand] = true;

      var words = cand.split(" ").length;
      // Slightly prefer concise 1-word dictionary headwords and earlier primary senses
      var posFactor = j === 0 ? 1.0 : (j === 1 ? 0.85 : 0.65);
      var brevityBonus = words === 1 ? 1.15 : (words === 2 ? 0.9 : 0.65);

      if (!tally[cand]) {
        tally[cand] = { term: cand, score: 0, sources: {}, sourceCount: 0, words: words };
      }
      tally[cand].score += weight * posFactor * brevityBonus;
      if (!tally[cand].sources[src.source]) {
        tally[cand].sources[src.source] = true;
        tally[cand].sourceCount++;
      }
    }
  }

  var ranked = Object.keys(tally).map(function (k) { return tally[k]; });
  if (!ranked.length) return null;

  ranked.sort(function (a, b) {
    // Sources agreed (>= 2) always beats single-source outlier
    var aMulti = a.sourceCount >= 2 ? 1 : 0;
    var bMulti = b.sourceCount >= 2 ? 1 : 0;
    if (aMulti !== bMulti) return bMulti - aMulti;
    if (b.sourceCount !== a.sourceCount) return b.sourceCount - a.sourceCount;
    if (Math.abs(b.score - a.score) > 0.01) return b.score - a.score;
    return a.words - b.words;
  });

  var winner = ranked[0];
  var alts = ranked.slice(1, 5).map(function (x) { return x.term; });
  return {
    en: winner.term,
    synonyms: alts,
    sourcesAgreed: winner.sourceCount,
    sources: Object.keys(winner.sources)
  };
}

function parseJsonBody(buf) {
  try {
    var obj = JSON.parse(Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf || ""));
    return (obj && typeof obj === "object") ? obj : null;
  } catch (_e) {
    return null;
  }
}

function isKnownLocally(word, category) {
  var norm = sentiment.normalizeText(word);
  if (!norm || norm.length < 3) return true;
  if (COMMON_EN_WORDS[norm]) return true;
  var morph = sentiment.normalizePtToken(norm);
  if (sentiment.CURATED_LEXICON && (sentiment.CURATED_LEXICON[norm] || sentiment.CURATED_LEXICON[morph])) return true;
  if (sentiment.MUSIC_GENRES && (sentiment.MUSIC_GENRES[norm] || sentiment.MUSIC_GENRES[morph])) return true;
  var exp = sentiment.expandSentimentQuery(norm, category);
  if ((exp.matchedFamilies && exp.matchedFamilies.length > 0) ||
      (exp.matchedConcepts && exp.matchedConcepts.length > 0) ||
      (exp.matchedGenres && exp.matchedGenres.length > 0)) {
    return true;
  }
  return false;
}

function resolveWordConsensus(rawWord, opts) {
  var o = opts || {};
  var store = o.store || null;
  var transport = o.transport || null;
  var dnsLookup = o.dnsLookup || null;
  var abortRef = o.abortRef || null;

  var norm = sentiment.normalizeText(rawWord);
  if (!norm || norm.length < 3 || norm.indexOf(" ") !== -1) {
    return Promise.resolve(null);
  }
  var lookupWord = String(rawWord || "").trim().toLowerCase();
  var cacheKey = norm;

  if (store && typeof store.getLexiconEntry === "function") {
    var cached = store.getLexiconEntry(cacheKey);
    if (cached && cached.en) {
      return Promise.resolve(cached);
    }
  }

  function safeFetch(url, providerId, timeoutMs) {
    return sourceSec.secureRequest(url, {
      providerId: providerId,
      kind: "json",
      maxBytes: 256 * 1024,
      timeoutMs: timeoutMs || 2500,
      transport: transport,
      dnsLookup: dnsLookup,
      abortRef: abortRef
    }).then(function (res) {
      if (res.statusCode < 200 || res.statusCode >= 300) return null;
      return parseJsonBody(res.body);
    }).catch(function () { return null; });
  }

  var enc = encodeURIComponent(lookupWord);
  var ptWiktUrl = "https://pt.wiktionary.org/w/api.php?action=parse&page=" + enc + "&prop=wikitext&format=json&redirects=1";
  var enWiktUrl = "https://en.wiktionary.org/w/api.php?action=parse&page=" + enc + "&prop=wikitext&format=json&redirects=1";
  var mmUrl = "https://api.mymemory.translated.net/get?q=" + enc + "&langpair=pt-BR|en";

  return Promise.all([
    safeFetch(ptWiktUrl, "lexicon_wiktionary_pt", 2500),
    safeFetch(enWiktUrl, "lexicon_wiktionary_en", 2500),
    safeFetch(mmUrl, "lexicon_mymemory", 2500)
  ]).then(function (results) {
    var ptJson = results[0];
    var enJson = results[1];
    var mmJson = results[2];

    var ptTerms = (ptJson && ptJson.parse && ptJson.parse.wikitext && ptJson.parse.wikitext["*"])
      ? extractWiktionaryPtTranslations(ptJson.parse.wikitext["*"])
      : [];
    var enTerms = (enJson && enJson.parse && enJson.parse.wikitext && enJson.parse.wikitext["*"])
      ? extractWiktionaryEnPortuguese(enJson.parse.wikitext["*"])
      : [];
    var mmTerms = extractMyMemoryTranslations(mmJson);

    var consensus = computeConsensus([
      { source: "wiktionary_pt", weight: 2.0, terms: ptTerms },
      { source: "wiktionary_en", weight: 2.0, terms: enTerms },
      { source: "mymemory", weight: 1.0, terms: mmTerms }
    ]);

    if (!consensus || !consensus.en) return null;

    var enEnc = encodeURIComponent(consensus.en);
    var dictUrl = "https://api.dictionaryapi.dev/api/v2/entries/en/" + enEnc;
    var dmUrl = "https://api.datamuse.com/words?ml=" + enEnc + "&max=6";

    return Promise.all([
      safeFetch(dictUrl, "lexicon_dictionaryapi", 1800),
      safeFetch(dmUrl, "lexicon_datamuse", 1800)
    ]).then(function (enVerify) {
      var dictJson = enVerify[0];
      var dmJson = enVerify[1];
      var verifiedByDict = false;
      var synSeen = {};
      var synonyms = [];
      function addSyn(t) {
        var c = cleanCandidateTerm(t);
        if (!c || c === consensus.en || synSeen[c] || synonyms.length >= 5) return;
        synSeen[c] = true;
        synonyms.push(c);
      }

      if (Array.isArray(dictJson) && dictJson.length > 0) {
        verifiedByDict = true;
        var entry0 = dictJson[0];
        if (entry0 && Array.isArray(entry0.meanings)) {
          for (var m = 0; m < entry0.meanings.length && synonyms.length < 4; m++) {
            var mg = entry0.meanings[m];
            if (mg && Array.isArray(mg.synonyms)) {
              for (var si = 0; si < mg.synonyms.length; si++) addSyn(mg.synonyms[si]);
            }
          }
        }
      }
      if (Array.isArray(dmJson)) {
        for (var di = 0; di < dmJson.length && synonyms.length < 5; di++) {
          if (dmJson[di] && dmJson[di].word) addSyn(dmJson[di].word);
        }
      }
      for (var cs = 0; cs < consensus.synonyms.length && synonyms.length < 5; cs++) {
        addSyn(consensus.synonyms[cs]);
      }

      var finalEntry = {
        pt: norm,
        en: consensus.en,
        synonyms: synonyms,
        sourcesAgreed: consensus.sourcesAgreed,
        sources: consensus.sources,
        verifiedByDict: verifiedByDict,
        checkedAt: new Date().toISOString()
      };

      if (store && typeof store.setLexiconEntry === "function") {
        try { store.setLexiconEntry(cacheKey, finalEntry, CACHE_TTL_MS); } catch (_c) {}
      }
      return finalEntry;
    });
  }).catch(function () {
    return null;
  });
}

function resolveQueryConsensus(rawQuery, category, opts) {
  var raw = String(rawQuery || "").trim();
  if (!raw) return Promise.resolve({});
  var rawTokens = raw.split(/\s+/).filter(Boolean);
  var unknown = [];
  var seen = {};
  for (var i = 0; i < rawTokens.length && unknown.length < 2; i++) {
    var cleanTok = rawTokens[i].replace(/[^a-zA-ZÀ-ÿ-]/g, "");
    var normTok = sentiment.normalizeText(cleanTok);
    if (!normTok || normTok.length < 3 || seen[normTok]) continue;
    seen[normTok] = true;
    if (!isKnownLocally(cleanTok, category)) {
      unknown.push({ raw: cleanTok.toLowerCase(), norm: normTok });
    }
  }
  if (!unknown.length) return Promise.resolve({});

  return Promise.all(unknown.map(function (u) {
    return resolveWordConsensus(u.raw, opts).then(function (entry) {
      return entry ? { norm: u.norm, entry: entry } : null;
    });
  })).then(function (resolved) {
    var map = {};
    for (var r = 0; r < resolved.length; r++) {
      if (resolved[r]) {
        map[resolved[r].norm] = resolved[r].entry;
      }
    }
    return map;
  });
}

module.exports = {
  COMMON_EN_WORDS: COMMON_EN_WORDS,
  extractWiktionaryPtTranslations: extractWiktionaryPtTranslations,
  extractWiktionaryEnPortuguese: extractWiktionaryEnPortuguese,
  extractMyMemoryTranslations: extractMyMemoryTranslations,
  computeConsensus: computeConsensus,
  isKnownLocally: isKnownLocally,
  resolveWordConsensus: resolveWordConsensus,
  resolveQueryConsensus: resolveQueryConsensus
};
