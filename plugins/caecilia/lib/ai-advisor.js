"use strict";

var fs = require("fs");
var path = require("path");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));
var sentiment = require("../client/shared/sentiment-engine");
var sourceSec = require("./source-security");
var geminiModel = require("./gemini-model");

var guard = require("./local-guard");
var MAX_FRAME_BYTES = 1536 * 1024; // 1.5 MB per PNG frame
var MAX_FRAMES = 4;

function buildEmotionalArc(energyBase, cutsPerMin, transcriptLen) {
  var bump = cutsPerMin >= 22 ? 0.25 : (cutsPerMin >= 12 ? 0.14 : 0.06);
  var peak = Math.min(0.95, Math.max(0.2, energyBase + bump));
  var intro = Math.max(0.12, energyBase - 0.16);
  var mid = Math.min(0.9, energyBase + (transcriptLen > 120 ? 0.08 : 0.02));
  var outro = Math.max(0.18, peak - 0.18);
  return [
    { label: "Intro", val: Math.round(intro * 100) / 100 },
    { label: "Desenvolvimento", val: Math.round(mid * 100) / 100 },
    { label: "Virada / Clímax", val: Math.round(peak * 100) / 100 },
    { label: "Fecho", val: Math.round(outro * 100) / 100 }
  ];
}

function analyzeLocal(timelineInfo, transcriptText) {
  var tl = timelineInfo || {};
  var transcript = String(transcriptText || "").trim();
  var markersText = Array.isArray(tl.markers)
    ? tl.markers.map(function (m) { return (m.name || "") + " " + (m.comments || ""); }).join(" ")
    : "";
  var clipText = Array.isArray(tl.clipNames) ? tl.clipNames.join(" ") : "";
  var combinedText = [transcript, markersText, clipText, tl.sequenceName || ""].join(" ");
  var expanded = sentiment.expandSentimentQuery(combinedText);

  var cutsPerMin = Number(tl.cutsPerMin || 0);
  var avgClipDur = Number(tl.avgClipDurSec || 0);
  var avoidVocals = Boolean(transcript.length >= 25 || tl.hasAudioTrackContent);

  // Derive BPM & energy from real cut cadence + mood families
  var bpmMin = 70;
  var bpmMax = 96;
  var energy = 0.42;
  var cadenceLabel = "Moderada";

  if (cutsPerMin >= 24 || (avgClipDur > 0 && avgClipDur < 2.5)) {
    bpmMin = 112; bpmMax = 142; energy = 0.78; cadenceLabel = "Rápida / Dinâmica";
  } else if (cutsPerMin >= 12) {
    bpmMin = 88; bpmMax = 116; energy = 0.58; cadenceLabel = "Equilibrada";
  } else if (cutsPerMin > 0) {
    bpmMin = 62; bpmMax = 88; energy = 0.34; cadenceLabel = "Contemplativa / Lenta";
  }

  if (expanded.bpmRange) {
    bpmMin = Math.round((bpmMin + expanded.bpmRange[0]) / 2);
    bpmMax = Math.round((bpmMax + expanded.bpmRange[1]) / 2);
  }

  var compass = expanded.compassHint || {
    x: cutsPerMin >= 24 ? 0.15 : 0.1,
    y: Math.round(((energy - 0.5) * 1.8) * 100) / 100
  };

  var dominantMood = expanded.matchedFamilies.length
    ? expanded.matchedFamilies.slice(0, 2).map(function (f) { return f.label; }).join(" + ")
    : (cutsPerMin >= 24 ? "Dinâmico & Cinematográfico" : "Documentário & Contemplativo");

  var primaryQuery = expanded.matchedFamilies.length && expanded.matchedFamilies[0].primaryTerm
    ? expanded.matchedFamilies[0].primaryTerm
    : (cutsPerMin >= 24 ? "epico" : "documentario");

  var recommendedQueries = [
    { category: "music", label: "Trilha Principal", query: primaryQuery + (avoidVocals ? " instrumental" : ""), reason: avoidVocals ? "Evita vocais concorrendo com a fala/áudio." : "Acompanha o ritmo médio de " + cutsPerMin + " cortes/min." },
    { category: "sfx", label: "Pontuação / Transição", query: energy >= 0.65 ? "impacto transicao" : "sino ambiente", reason: "Marca viradas de cena e cortes principais." },
    { category: "video", label: "B-Roll de Apoio", query: primaryQuery, reason: "Reforça o clima detectado nos marcadores e clipes." },
    { category: "historical", label: "Acervo Histórico", query: expanded.matchedFamilies.some(function (f) { return f.id === "medieval" || f.id === "sacred"; }) ? "medieval" : "arquivo historico", reason: "Opções de domínio público (CC0/PD) sem risco de copyright." }
  ];

  var summaryParts = [
    "Clima detectado: " + dominantMood + ".",
    "Cadência: " + cadenceLabel + " (" + cutsPerMin + " cortes/min" + (avgClipDur ? ", média " + avgClipDur + "s/clipe" : "") + ").",
    avoidVocals ? "Áudio/fala detectados → priorizar trilhas instrumentais." : "Pouca fala detectada → coral/vocais sutis podem funcionar bem.",
    "Faixa sugerida: " + bpmMin + "–" + bpmMax + " BPM."
  ];

  return {
    mode: "local",
    dominantMood: dominantMood,
    bpmRange: [bpmMin, bpmMax],
    avoidVocals: avoidVocals,
    compass: compass,
    arc: buildEmotionalArc(energy, cutsPerMin, transcript.length),
    summaryPtBr: summaryParts.join(" "),
    recommendedQueries: recommendedQueries,
    detectedTerms: expanded.expandedTerms.slice(0, 8),
    privacyNote: "Análise 100% local e offline. Nenhum dado saiu do seu computador."
  };
}

function createMcpContextPack(store, timelineInfo, transcriptText, framePaths) {
  var mcpCheck = coreSec.validateCommonPath(store && store.mcpDir);
  if (!mcpCheck.ok) {
    throw new Error("Diretório MCP inválido: " + mcpCheck.error);
  }
  var safeMcpDir = mcpCheck.path;
  store.ensureDir(safeMcpDir);
  var reqPath = path.join(safeMcpDir, "caecilia-mcp-request.json");
  var respPath = path.join(safeMcpDir, "caecilia-mcp-response.json");
  var pack = {
    schemaVersion: 1,
    pluginId: store.PLUGIN_ID,
    createdAt: new Date().toISOString(),
    timeline: timelineInfo || {},
    transcript: String(transcriptText || "").slice(0, 20000),
    frames: Array.isArray(framePaths) ? framePaths.slice(0, MAX_FRAMES) : [],
    responseOutputPath: respPath
  };
  fs.writeFileSync(reqPath, JSON.stringify(pack, null, 2), "utf8");

  var prompt = [
    "Analise o contexto do meu vídeo no Premiere Pro usando o premiere-super-mcp e salve o JSON de resposta em:",
    respPath,
    "",
    "Passos sugeridos (sem alterar a timeline):",
    "1. Use get_sequence_structure e analyze_loudness / detect_beats na faixa pedida.",
    "2. Use get_clip_transcript_uxp se disponível (NÃO use transcribe_audio/ElevenLabs sem minha permissão).",
    "3. Avalie os frames exportados em: " + (pack.frames.length ? pack.frames.join(", ") : "(nenhum frame capturado ainda)"),
    "4. Escreva o JSON em caecilia-mcp-response.json com: { dominantMood, bpmRange: [min,max], avoidVocals, compass: {x,y}, summaryPtBr, recommendedQueries: [{category,label,query,reason}] }."
  ].join("\n");

  return { ok: true, requestPath: reqPath, responsePath: respPath, prompt: prompt };
}

// Resposta de IA é texto de fora: só passam os campos esperados, com tipo e tamanho certos
var QUERY_CATEGORIES = { music: true, sfx: true, ambience: true, video: true, image: true, historical: true, maps: true, texture: true, icon: true, logo: true };

function cleanQueries(list) {
  return (Array.isArray(list) ? list : []).filter(function (q) { return q && typeof q === "object" && String(q.query || "").trim(); }).slice(0, 8).map(function (q) {
    return {
      category: QUERY_CATEGORIES[String(q.category)] === true ? String(q.category) : "ALL",
      label: String(q.label || "Sugestão da IA").slice(0, 48),
      query: String(q.query).slice(0, 80),
      reason: String(q.reason || "").slice(0, 180)
    };
  });
}

function cleanArc(list) {
  var out = (Array.isArray(list) ? list : []).filter(function (a) { return a && typeof a === "object" && isFinite(Number(a.val)); }).slice(0, 8).map(function (a) {
    return { label: String(a.label || "").slice(0, 24), val: Math.max(0, Math.min(1, Number(a.val))) };
  });
  return out.length ? out : null;
}

function readMcpResponsePack(store) {
  var mcpCheck = coreSec.validateCommonPath(store && store.mcpDir);
  if (!mcpCheck.ok) {
    return { ok: false, error: "Diretório MCP inválido: " + mcpCheck.error };
  }
  var respPath = path.join(mcpCheck.path, "caecilia-mcp-response.json");
  if (!fs.existsSync(respPath)) {
    return { ok: false, error: "Arquivo caecilia-mcp-response.json ainda não foi criado pelo MCP." };
  }
  try {
    var raw = guard.readJsonFile(respPath);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "Resposta MCP inválida." };
    }
    return {
      ok: true,
      result: {
        mode: "mcp",
        dominantMood: String(raw.dominantMood || "Definido via MCP").slice(0, 80),
        bpmRange: Array.isArray(raw.bpmRange) && raw.bpmRange.length === 2 ? [Number(raw.bpmRange[0]) || 70, Number(raw.bpmRange[1]) || 110] : [75, 110],
        avoidVocals: Boolean(raw.avoidVocals),
        compass: (raw.compass && typeof raw.compass.x === "number" && typeof raw.compass.y === "number")
          ? { x: Math.max(-1, Math.min(1, raw.compass.x)), y: Math.max(-1, Math.min(1, raw.compass.y)) }
          : { x: 0, y: 0 },
        arc: cleanArc(raw.arc) || buildEmotionalArc(0.5, 10, 100),
        summaryPtBr: String(raw.summaryPtBr || "Análise importada do premiere-super-mcp.").slice(0, 800),
        recommendedQueries: cleanQueries(raw.recommendedQueries),
        detectedTerms: (Array.isArray(raw.detectedTerms) ? raw.detectedTerms : []).slice(0, 8).map(function (t) { return String(t).slice(0, 48); }),
        privacyNote: "Análise carregada localmente via ponte premiere-super-mcp."
      }
    };
  } catch (e) {
    return { ok: false, error: "Falha ao ler resposta MCP: " + e.message };
  }
}

function analyzeWithGemini(options) {
  var o = options || {};
  if (o.optIn !== true) {
    return Promise.reject(new Error("Consentimento explícito necessário para enviar metadados/frames para a Gemini API."));
  }
  var apiKey = String(o.apiKey || "").trim();
  if (!apiKey) {
    return Promise.reject(new Error("Configure sua chave Gemini API nas configurações de Segurança & Config."));
  }
  var model = geminiModel.resolveGeminiModel(o.model);
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(model)) {
    return Promise.reject(new Error("Nome de modelo Gemini inválido."));
  }

  var parts = [{
    text: [
      "Você é um diretor musical para edição de vídeo no Adobe Premiere Pro.",
      "Analise os metadados da timeline, a transcrição e os frames anexos (se houver).",
      "Responda EXCLUSIVAMENTE em JSON válido com as chaves:",
      '{ "dominantMood": string, "bpmRange": [min, max], "avoidVocals": boolean, "compass": {"x": -1..1, "y": -1..1}, "summaryPtBr": string, "recommendedQueries": [{"category":"music|sfx|video|historical|ambience","label":string,"query":string,"reason":string}] }',
      "Timeline: " + JSON.stringify(o.timelineInfo || {}).slice(0, 6000),
      "Transcrição: " + String(o.transcriptText || "").slice(0, 12000)
    ].join("\n")
  }];

  var framePaths = Array.isArray(o.framePaths) ? o.framePaths.slice(0, MAX_FRAMES) : [];
  for (var i = 0; i < framePaths.length; i++) {
    try {
      var fpCheck = coreSec.validateLocalFilePath(String(framePaths[i] || ""), {
        allowedExtensions: [".png", ".jpg", ".jpeg"]
      });
      if (!fpCheck.ok) continue;
      if (fpCheck.size <= 0 || fpCheck.size > MAX_FRAME_BYTES) continue;
      var fp = fpCheck.path;
      var buf = fs.readFileSync(fp);
      parts.push({
        inlineData: {
          mimeType: /\.jpe?g$/i.test(fp) ? "image/jpeg" : "image/png",
          data: buf.toString("base64")
        }
      });
    } catch (_e) {}
  }

  // Key sent ONLY in x-goog-api-key header (NEVER query string)
  var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
  return sourceSec.secureRequest(url, {
    providerId: "gemini",
    method: "POST",
    kind: "json",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.35 }
    }),
    transport: o.transport,
    dnsLookup: o.dnsLookup
  }).then(function (res) {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error("Gemini API retornou HTTP " + res.statusCode + ".");
    }
    var outer = JSON.parse(res.body.toString("utf8"));
    var text = outer && outer.candidates && outer.candidates[0] && outer.candidates[0].content && outer.candidates[0].content.parts && outer.candidates[0].content.parts[0] && outer.candidates[0].content.parts[0].text;
    if (!text) throw new Error("Resposta vazia da Gemini API.");
    var cleaned = String(text).replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    var parsed = JSON.parse(cleaned);
    return {
      mode: "gemini",
      dominantMood: String(parsed.dominantMood || "Analisado via Gemini").slice(0, 80),
      bpmRange: Array.isArray(parsed.bpmRange) && parsed.bpmRange.length === 2 ? [Number(parsed.bpmRange[0]) || 70, Number(parsed.bpmRange[1]) || 110] : [75, 110],
      avoidVocals: Boolean(parsed.avoidVocals),
      compass: (parsed.compass && typeof parsed.compass.x === "number" && typeof parsed.compass.y === "number")
        ? { x: Math.max(-1, Math.min(1, parsed.compass.x)), y: Math.max(-1, Math.min(1, parsed.compass.y)) }
        : { x: 0, y: 0 },
      arc: buildEmotionalArc(0.55, (o.timelineInfo && o.timelineInfo.cutsPerMin) || 12, String(o.transcriptText || "").length),
      summaryPtBr: String(parsed.summaryPtBr || "").slice(0, 800),
      recommendedQueries: cleanQueries(parsed.recommendedQueries),
      detectedTerms: [],
      privacyNote: "Análise feita via Gemini API (com seu consentimento explícito; chave enviada somente por cabeçalho)."
    };
  });
}

module.exports = {
  analyzeLocal: analyzeLocal,
  createMcpContextPack: createMcpContextPack,
  readMcpResponsePack: readMcpResponsePack,
  analyzeWithGemini: analyzeWithGemini
};
