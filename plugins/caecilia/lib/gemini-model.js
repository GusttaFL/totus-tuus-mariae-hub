"use strict";

// Único lugar onde o modelo do Gemini é definido. Quando o Google desligar outro, basta mexer aqui.
var DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

// Modelos que o Google já desligou e que podem estar salvos na configuração de quem atualiza
var RETIRED_GEMINI_MODELS = {
  "gemini-2.5-flash": true
};

function resolveGeminiModel(name) {
  var model = String(name || "").trim();
  if (!model || RETIRED_GEMINI_MODELS[model] === true) return DEFAULT_GEMINI_MODEL;
  return model;
}

// Texto da resposta. O Gemini pode dividir em várias partes; as de raciocínio não contam
function responseText(body) {
  var outer;
  try { outer = JSON.parse(String(body || "")); } catch (_e) { return ""; }
  var cand = outer && Array.isArray(outer.candidates) ? outer.candidates[0] : null;
  var parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  return parts.filter(function (p) { return p && p.thought !== true && typeof p.text === "string"; })
    .map(function (p) { return p.text; }).join("")
    .replace(/^\s*```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
}

// Lista de itens mesmo quando o JSON veio quebrado: cada item válido é aproveitado, o estragado fica de fora
function parseItems(text) {
  var raw = String(text || "");
  try {
    var whole = JSON.parse(raw);
    return Array.isArray(whole) ? whole : (whole && Array.isArray(whole.items) ? whole.items : []);
  } catch (_e) {}
  var starts = [];
  var re = /\{\s*"id"\s*:/g;
  var m;
  while ((m = re.exec(raw))) starts.push(m.index);
  var out = [];
  starts.forEach(function (from, i) {
    var piece = raw.slice(from, i + 1 < starts.length ? starts[i + 1] : raw.length);
    for (var end = piece.lastIndexOf("}"), tries = 0; end > 0 && tries < 6; end = piece.lastIndexOf("}", end - 1), tries++) {
      try { out.push(JSON.parse(piece.slice(0, end + 1))); return; } catch (_e) {}
    }
  });
  return out;
}

module.exports = {
  responseText: responseText,
  parseItems: parseItems,
  DEFAULT_GEMINI_MODEL: DEFAULT_GEMINI_MODEL,
  resolveGeminiModel: resolveGeminiModel
};
