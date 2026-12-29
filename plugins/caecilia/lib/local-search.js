"use strict";

// Busca na biblioteca do PC. Regra: todas as palavras digitadas precisam aparecer (na palavra ou na
// tradução), e o nome do arquivo vale mais que etiqueta. Etiqueta que o próprio plugin deduziu do nome quase não conta.

var sentiment = require("../client/shared/sentiment-engine");
var audioAnalyzer = require("./audio-analyzer");
var soundRecognizer = require("./sound-recognizer");

var CATEGORY_WORDS = {
  musica: "music", musicas: "music", trilha: "music", music: "music", song: "music",
  efeito: "sfx", efeitos: "sfx", som: "sfx", sons: "sfx", sfx: "sfx"
};
var W = { title: 1, titleSyn: 0.82, folder: 0.55, tag: 0.68, tagSyn: 0.5, measured: 0.5, sound: 0.66, guess: 0.14 };
var COMMON_SHARE = 0.2;
var MAX_CACHED = 12000;

var itemCache = new Map();
var wordCache = new Map();

var AUDIO_CATEGORIES = { music: true, sfx: true, ambience: true };

// A IA julga pelo nome e já marcou vídeo como "música": o tipo do arquivo manda, salvo escolha feita à mão
function categoryOf(raw) {
  if (raw.categoryEdited) return raw.category;
  if (raw.mediaKind === "video") return "video";
  if (raw.mediaKind === "image" && AUDIO_CATEGORIES[raw.category]) return "image";
  return raw.category;
}

function tokens(text) {
  return sentiment.normalizeText(text).split(/[\s\-]+/).filter(function (w) { return w.length > 1; });
}

function stem(w) {
  if (w.length < 5) return w.length === 4 && /s$/.test(w) ? w.slice(0, -1) : w;
  var verb = w.replace(/(amento|imento|ando|endo|indo|ados|adas|idos|idas|ado|ada|ido|ida|ing|ed|ar|er|ir)$/, "");
  if (verb !== w && verb.length >= 5) return verb;
  var s = w.replace(/(es|as|os|s|a|e|o)$/, "");
  return s.length >= 4 ? s : w;
}

function wordMatch(token, needle) {
  if (token === needle) return 1;
  if (needle.length < 4 || token.length < 4) return 0;
  if (stem(token) === stem(needle)) return 0.92;
  if (token.indexOf(needle) === 0) return token.length - needle.length <= 2 ? 0.85 : 0.5;
  return 0;
}

function fieldMatch(field, needle) {
  if (needle.indexOf(" ") !== -1) return field.text.indexOf(" " + needle + " ") !== -1 ? 1 : 0;
  var best = 0;
  for (var i = 0; i < field.tok.length && best < 1; i++) {
    var m = wordMatch(field.tok[i], needle);
    if (m > best) best = m;
  }
  return best;
}

function makeField(text) {
  var tok = tokens(text);
  return { tok: tok, text: " " + tok.join(" ") + " " };
}

function folderText(raw) {
  var rel = String(raw.relPath || "").replace(/\\/g, "/");
  var cut = rel.lastIndexOf("/");
  return cut > 0 ? rel.slice(0, cut).replace(/\//g, " ") : "";
}

function getEntry(raw) {
  var tags = Array.isArray(raw.tags) ? raw.tags : [];
  var moods = Array.isArray(raw.moods) ? raw.moods : [];
  var heard = audioAnalyzer.searchWords(raw.audio);
  var sounds = soundRecognizer.searchWords(raw.sounds);
  var sig = [heard, sounds, raw.tagsEdited ? 1 : 0, raw.title, raw.fileName, raw.relPath, raw.author, raw.aiAnalyzed ? 1 : 0, tags.join("|"), moods.join("|")].join("\n");
  var hit = itemCache.get(raw.id);
  if (hit && hit.sig === sig) return hit;
  var entry = {
    sig: sig,
    title: makeField(String(raw.title || "") + " " + String(raw.fileName || "").replace(/\.[^.]+$/, "").replace(/_/g, " ")),
    titleLen: tokens(raw.title || raw.fileName).length || 1,
    plainTitle: tokens(raw.title || raw.fileName).join(" "),
    folder: makeField(folderText(raw) + " " + (raw.author && raw.author !== "Meu PC" ? raw.author : "")),
    tags: tags.map(makeField),
    moods: makeField(moods.join(" ")),
    heard: makeField(heard),
    sounds: makeField(sounds),
    guesses: null
  };
  if (itemCache.size >= MAX_CACHED) itemCache.clear();
  itemCache.set(raw.id, entry);
  return entry;
}

// Etiquetas que saíram do nome do arquivo (ex.: "Flame" virou "mistério"), não de uma análise
function getGuesses(raw, entry) {
  if (entry.guesses) return entry.guesses;
  entry.guesses = raw.tagsEdited ? {} : guessedTagSet(raw);
  return entry.guesses;
}

function guessedTagSet(raw) {
  var exp = sentiment.expandSentimentQuery(
    [raw.title, raw.folderGroup, raw.author].join(" "), raw.category, null, { skipTypoCorrection: true });
  var set = {};
  (exp.expandedTerms || []).forEach(function (t) { set[tokens(t).join(" ")] = true; });
  if (raw.folderGroup) set[tokens(raw.folderGroup).join(" ")] = true;
  return set;
}

function buildCommon(entries) {
  var df = {};
  for (var i = 0; i < entries.length; i++) {
    var seen = {};
    var e = entries[i];
    var all = e.folder.tok.slice();
    for (var t = 0; t < e.tags.length; t++) all = all.concat(e.tags[t].tok);
    for (var k = 0; k < all.length; k++) {
      if (seen[all[k]] === 1) continue;
      seen[all[k]] = 1;
      df[all[k]] = (Object.prototype.hasOwnProperty.call(df, all[k]) ? df[all[k]] : 0) + 1;
    }
  }
  var limit = Math.max(40, entries.length * COMMON_SHARE);
  var common = {};
  Object.keys(df).forEach(function (w) { if (df[w] > limit) common[w] = true; });
  return common;
}

function synonymsFor(word, lexiconMap) {
  var ext = lexiconMap && lexiconMap[word];
  if (!ext && wordCache.has(word)) return wordCache.get(word);
  var morph = sentiment.normalizePtToken(word);
  var strong = {};
  function add(t) { var n = tokens(t).join(" "); if (n) strong[n] = true; }
  var lex = sentiment.CURATED_LEXICON[word] || sentiment.CURATED_LEXICON[morph];
  if (lex) { add(lex.en); add(lex.pt || ""); (lex.synonyms || []).forEach(add); }
  if (ext && ext.en) { add(ext.en); (ext.synonyms || []).forEach(add); }
  var exp = sentiment.expandSentimentQuery(word, "ALL", null, { skipTypoCorrection: true });
  var out = Object.keys(strong).map(function (t) { return { t: t, w: 1 }; });
  (exp.expandedTerms || []).forEach(function (t, idx) {
    var n = tokens(t).join(" ");
    if (!n || strong[n]) return;
    // Clima amplo ("triste" -> "cello") ajuda pouco; os primeiros termos são os mais próximos
    strong[n] = true;
    out.push({ t: n, w: lex ? 0.3 : (idx < 3 ? 0.85 : 0.45) });
  });
  if (!ext) wordCache.set(word, out);
  return out;
}

function buildConcepts(expanded, titleWords, lexiconMap) {
  var typed = tokens(expanded && (expanded.raw || expanded.normalized) || "");
  var fixes = {};
  ((expanded && expanded.corrections) || []).forEach(function (c) { fixes[c.typed] = c.suggested; });
  var stop = sentiment.STOP_WORDS || {};
  var useful = typed.filter(function (w) { return stop[w] !== true && !CATEGORY_WORDS[w]; });
  var wantedCategory = "";
  typed.forEach(function (w) { if (!wantedCategory && CATEGORY_WORDS[w]) wantedCategory = CATEGORY_WORDS[w]; });
  if (!useful.length) useful = typed;
  var seen = {};
  var concepts = [];
  useful.forEach(function (w) {
    if (seen[w]) return;
    seen[w] = true;
    // Palavra que existe na biblioteca da pessoa não é erro de digitação
    var fix = fixes[w] && titleWords[w] !== true ? fixes[w] : "";
    var literals = [w];
    if (fix) literals.push(fix);
    concepts.push({ literals: literals, syn: synonymsFor(fix || w, lexiconMap) });
  });
  return { list: concepts, wantedCategory: wantedCategory, typedText: typed.join(" ") };
}

function isCommonNeedle(needle, common) {
  return needle.indexOf(" ") === -1 && common[needle] === true;
}

function scoreConcept(raw, entry, concept, common) {
  var best = 0;
  var i;
  for (i = 0; i < concept.literals.length; i++) {
    best = Math.max(best, fieldMatch(entry.title, concept.literals[i]) * W.title);
  }
  if (best >= 0.9) return best;
  for (i = 0; i < concept.literals.length; i++) {
    if (entry.heard.tok.indexOf(concept.literals[i]) !== -1) best = Math.max(best, W.measured);
    best = Math.max(best, fieldMatch(entry.sounds, concept.literals[i]) * W.sound);
  }
  for (i = 0; i < concept.syn.length; i++) {
    best = Math.max(best, fieldMatch(entry.title, concept.syn[i].t) * W.titleSyn * concept.syn[i].w);
  }
  for (i = 0; i < concept.syn.length; i++) {
    if (concept.syn[i].w >= 1) best = Math.max(best, fieldMatch(entry.sounds, concept.syn[i].t) * W.sound * 0.85);
  }
  if (best >= W.tag) return best;

  function meta(needle, tagW, folderW) {
    var share = isCommonNeedle(needle, common) ? 0.25 : 1;
    best = Math.max(best, fieldMatch(entry.folder, needle) * folderW * share);
    best = Math.max(best, fieldMatch(entry.moods, needle) * (raw.aiAnalyzed || raw.tagsEdited ? tagW : W.guess));
    for (var t = 0; t < entry.tags.length; t++) {
      var m = fieldMatch(entry.tags[t], needle);
      if (!m || m * tagW * share <= best) continue;
      var guessed = getGuesses(raw, entry)[entry.tags[t].tok.join(" ")] === true;
      best = Math.max(best, m * (guessed ? W.guess : tagW * share));
    }
  }
  concept.literals.forEach(function (n) { meta(n, W.tag, W.folder); });
  concept.syn.forEach(function (s) { meta(s.t, W.tagSyn * s.w, W.folder * 0.7 * s.w); });
  return best;
}

// Devolve [{ raw, relevance 0..1 }] do melhor para o pior
function rankLocalItems(items, expanded, category, opts) {
  var o = opts || {};
  var pool = [];
  var entries = [];
  var titleWords = {};
  for (var i = 0; i < items.length; i++) {
    var raw = items[i];
    if (!raw || !raw.filePath) continue;
    var en = getEntry(raw);
    entries.push(en);
    for (var t = 0; t < en.title.tok.length; t++) titleWords[en.title.tok[t]] = true;
    if (category === "sound" ? raw.mediaKind !== "audio" : category && category !== "ALL" && categoryOf(raw) !== category) continue;
    pool.push({ raw: raw, entry: en });
  }
  var q = buildConcepts(expanded, titleWords, o.lexiconMap);
  if (!q.list.length) return pool.map(function (p) { return { raw: p.raw, relevance: 0.5 }; });

  var common = buildCommon(entries);
  var full = [];
  var partial = [];
  pool.forEach(function (p) {
    var sum = 0;
    var hits = 0;
    q.list.forEach(function (c) {
      var s = scoreConcept(p.raw, p.entry, c, common);
      if (s > W.guess) hits++; // etiqueta deduzida sozinha não prova que o arquivo é aquilo
      sum += s;
    });
    if (!sum) return;
    var rel = sum / q.list.length;
    if (p.entry.plainTitle === q.typedText) rel += 0.15;
    rel += Math.max(0, 0.08 - p.entry.titleLen * 0.008);
    if (q.wantedCategory) rel += categoryOf(p.raw) === q.wantedCategory ? 0.05 : -0.2;
    var row = { raw: p.raw, relevance: Math.max(0.01, Math.min(1, rel)) };
    if (hits === q.list.length) full.push(row); else partial.push(row);
  });

  function byRel(a, b) { return b.relevance - a.relevance; }
  full.sort(byRel);
  if (full.length) {
    var floor = full[0].relevance * 0.42;
    full = full.filter(function (r) { return r.relevance >= floor; });
  }
  // Só mostra "quase" quando não há o bastante com todas as palavras
  if (full.length < 6 && partial.length) {
    partial.sort(byRel);
    var cap = full.length ? full[full.length - 1].relevance : 0.6;
    var pFloor = partial[0].relevance * 0.7;
    partial = partial.filter(function (r) { return r.relevance >= pFloor; }).slice(0, 24);
    partial.forEach(function (r) { r.relevance = Math.min(r.relevance, cap) * 0.8; r.partial = true; });
    full = full.concat(partial);
  }
  return full;
}

module.exports = {
  rankLocalItems: rankLocalItems,
  categoryOf: categoryOf,
  guessedTagSet: guessedTagSet,
  tokens: tokens
};
