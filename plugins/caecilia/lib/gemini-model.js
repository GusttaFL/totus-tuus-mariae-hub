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

module.exports = {
  DEFAULT_GEMINI_MODEL: DEFAULT_GEMINI_MODEL,
  resolveGeminiModel: resolveGeminiModel
};
