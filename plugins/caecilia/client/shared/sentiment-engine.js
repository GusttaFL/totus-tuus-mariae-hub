(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CaeciliaSentimentEngine = api;
  }
  if (typeof window !== "undefined") {
    window.CaeciliaSentimentEngine = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MEDIA_CATEGORIES = [
    { id: "ALL", label: "Todos" },
    { id: "music", label: "Música" },
    { id: "sfx", label: "SFX" },
    { id: "ambience", label: "Ambientes" },
    { id: "video", label: "Vídeos" },
    { id: "image", label: "Fotos" },
    { id: "historical", label: "Histórico" },
    { id: "maps", label: "Mapas" },
    { id: "texture", label: "Texturas" },
    { id: "icon", label: "Ícones" },
    { id: "logo", label: "Logos PNG" }
  ];

  var DEFAULT_CATEGORY_QUERIES = {
    ALL: "cinematic",
    music: "piano",
    sfx: "whoosh",
    ambience: "rain",
    video: "space",
    image: "landscape",
    historical: "medieval",
    maps: "map",
    texture: "paper",
    icon: "play",
    logo: "youtube"
  };

  var INITIAL_SUGGESTIONS_BY_CAT = {
    ALL: [
      { label: "Cinematográfico", query: "cinematic", cat: "ALL", reason: "Clima geral" },
      { label: "Fundo para Narração", query: "musica de fundo", cat: "music", reason: "Instrumental suave" },
      { label: "Transição (Whoosh)", query: "som de transicao", cat: "sfx", reason: "SFX rápido" },
      { label: "Natureza & Paisagem", query: "natureza paisagem", cat: "ALL", reason: "Vídeo e fotos" },
      { label: "Épico & Impacto", query: "epico impacto", cat: "ALL", reason: "Clímax" },
      { label: "Histórico & Clássico", query: "medieval historico", cat: "historical", reason: "CC0 / Museus" }
    ],
    music: [
      { label: "Fundo para Narração", query: "musica de fundo", cat: "music", reason: "Instrumental" },
      { label: "Piano Emocionante", query: "piano emocionante", cat: "music", reason: "Melodia" },
      { label: "Épico Cinematográfico", query: "epico cinema", cat: "music", reason: "Grandioso" },
      { label: "Calmo / Lo-Fi", query: "calmo lofi", cat: "music", reason: "Suave" },
      { label: "Tensão & Suspense", query: "tensao suspense", cat: "music", reason: "Clima tenso" },
      { label: "Sagrado & Orquestral", query: "sagrado orquestral", cat: "music", reason: "Solene" }
    ],
    sfx: [
      { label: "Transição (Whoosh)", query: "som de transicao", cat: "sfx", reason: "Passagem rápida" },
      { label: "Impacto / Boom", query: "efeito de impacto", cat: "sfx", reason: "Batida forte" },
      { label: "Sino & Alerta", query: "sino", cat: "sfx", reason: "Pontuação" },
      { label: "Passos & Foley", query: "passos", cat: "sfx", reason: "Realismo" },
      { label: "Riser / Suspense", query: "riser tensao", cat: "sfx", reason: "Subida" },
      { label: "Clique / UI", query: "click button", cat: "sfx", reason: "Interface" }
    ],
    ambience: [
      { label: "Chuva Suave", query: "chuva na janela", cat: "ambience", reason: "Relaxante" },
      { label: "Floresta & Natureza", query: "floresta passaros", cat: "ambience", reason: "Ar livre" },
      { label: "Cidade & Rua", query: "city street ambience", cat: "ambience", reason: "Urbano" },
      { label: "Fogo & Lareira", query: "lareira fogo", cat: "ambience", reason: "Acolhedor" },
      { label: "Vento & Mar", query: "vento mar oceano", cat: "ambience", reason: "Costeiro" },
      { label: "Noite Calma", query: "night ambience crickets", cat: "ambience", reason: "Noturno" }
    ],
    video: [
      { label: "Natureza & Paisagem", query: "nature landscape", cat: "video", reason: "B-roll" },
      { label: "Espaço & Ciência", query: "space earth", cat: "video", reason: "NASA PD" },
      { label: "Cidade & Movimento", query: "city traffic", cat: "video", reason: "Urbano" },
      { label: "Arquivo Histórico", query: "historical archive", cat: "video", reason: "Clássico" },
      { label: "Abstrato & Luz", query: "abstract light", cat: "video", reason: "Fundo" },
      { label: "Oceano & Céu", query: "ocean sky clouds", cat: "video", reason: "Calmo" }
    ],
    image: [
      { label: "Paisagem & Natureza", query: "landscape nature", cat: "image", reason: "Cenário" },
      { label: "Arquitetura & Cidade", query: "architecture city", cat: "image", reason: "Urbano" },
      { label: "Arte Clássica", query: "classical painting", cat: "image", reason: "Museus CC0" },
      { label: "Espaço & Estrelas", query: "space stars galaxy", cat: "image", reason: "NASA PD" },
      { label: "Retrato & Pessoas", query: "portrait people", cat: "image", reason: "Editorial" },
      { label: "Minimalista", query: "minimalist", cat: "image", reason: "Clean" }
    ],
    historical: [
      { label: "Medieval & Iluminuras", query: "medieval", cat: "historical", reason: "Idade Média" },
      { label: "Renascimento & Barroco", query: "renaissance", cat: "historical", reason: "Obras clássicas" },
      { label: "Gravuras & Mapas", query: "engraving", cat: "historical", reason: "Antigas" },
      { label: "Século XIX", query: "19th century", cat: "historical", reason: "Acervo" },
      { label: "Espaço & Ciência", query: "space history", cat: "historical", reason: "NASA" }
    ],
    maps: [
      { label: "Mapa Mundi Antigo", query: "world map", cat: "maps", reason: "Global" },
      { label: "América & Brasil", query: "america brazil map", cat: "maps", reason: "Regional" },
      { label: "Europa Histórica", query: "europe map", cat: "maps", reason: "Histórico" },
      { label: "Cartografia Náutica", query: "nautical chart map", cat: "maps", reason: "Navegação" }
    ],
    texture: [
      { label: "Papel & Pergaminho", query: "paper parchment", cat: "texture", reason: "Fundo" },
      { label: "Filme 35mm / Grão", query: "film grain", cat: "texture", reason: "Cinema" },
      { label: "Madeira & Pedra", query: "wood stone texture", cat: "texture", reason: "Natural" },
      { label: "Grunge & Vintage", query: "vintage grunge", cat: "texture", reason: "Overlay" }
    ],
    icon: [
      { label: "Play & Mídia", query: "play video media", cat: "icon", reason: "Controles" },
      { label: "Setas & UI", query: "arrow check ui", cat: "icon", reason: "Interface" },
      { label: "Música & Áudio", query: "music audio mic", cat: "icon", reason: "Som" },
      { label: "Redes Sociais", query: "share social bell", cat: "icon", reason: "Engajamento" },
      { label: "Estrela & Símbolos", query: "star heart cross", cat: "icon", reason: "Destaques" }
    ],
    logo: [
      { label: "YouTube", query: "youtube", cat: "logo", reason: "CC0" },
      { label: "Instagram", query: "instagram", cat: "logo", reason: "CC0" },
      { label: "TikTok", query: "tiktok", cat: "logo", reason: "CC0" },
      { label: "Spotify", query: "spotify", cat: "logo", reason: "CC0" },
      { label: "WhatsApp", query: "whatsapp", cat: "logo", reason: "CC0" },
      { label: "GitHub", query: "github", cat: "logo", reason: "CC0" }
    ]
  };

  // Rich bilingual PT-BR <-> EN mood lexicon with 2D coordinates:
  // x: -1 (sombrio / tenso) .. +1 (luminoso / esperancoso)
  // y: -1 (calmo / contemplativo) .. +1 (epico / intenso)
  var SENTIMENT_FAMILIES = [
    {
      id: "sacred",
      label: "Sagrado & Litúrgico",
      termsPt: ["sagrado", "liturgico", "religioso", "igreja", "catedral", "missa", "coro", "gregoriano", "solene", "devocional", "oracao", "fe", "santo", "sacra", "hino"],
      termsEn: ["sacred", "liturgical", "gregorian", "cathedral", "choir", "organ", "hymn", "chapel", "monastery", "chant", "solemn", "church", "pipe organ", "holy"],
      bpm: [58, 84],
      x: 0.35,
      y: -0.15
    },
    {
      id: "epic",
      label: "Épico & Grandioso",
      termsPt: ["epico", "grandioso", "heroico", "batalha", "cinema", "cinematografico", "impactante", "poderoso", "triunfo", "vitoria", "trailer", "climax", "dramatico"],
      termsEn: ["epic", "cinematic", "heroic", "orchestral", "trailer", "brass", "drums", "triumphant", "battle", "powerful", "dramatic", "grand", "impact"],
      bpm: [96, 138],
      x: 0.25,
      y: 0.85
    },
    {
      id: "emotional",
      label: "Emocionante & Comovente",
      termsPt: ["emocionante", "comovente", "tocante", "arrepia", "sentimental", "profundo", "crescendo", "inspirador", "historia", "lagrima", "alma", "intimo"],
      termsEn: ["emotional", "moving", "touching", "inspiring", "strings", "piano", "crescendo", "heartfelt", "poignant", "cinematic strings", "warm"],
      bpm: [68, 96],
      x: 0.42,
      y: 0.12
    },
    {
      id: "sad",
      label: "Melancólico & Triste",
      termsPt: ["triste", "melancolico", "saudade", "nostalgia", "lamento", "perda", "solidao", "chuva", "chorar", "despedida", "dor", "sombrio suave"],
      termsEn: ["sad", "melancholic", "somber", "cello", "lament", "nostalgic", "lonely", "rain", "grief", "farewell", "sorrow", "piano sad"],
      bpm: [54, 78],
      x: -0.58,
      y: -0.42
    },
    {
      id: "calm",
      label: "Calmo & Contemplativo",
      termsPt: ["calmo", "paz", "tranquilo", "sereno", "meditativo", "suave", "leve", "silencio", "relaxar", "foco", "estudo", "contemplativo", "zen", "respirar"],
      termsEn: ["calm", "peaceful", "ambient", "gentle", "soft", "meditative", "serene", "quiet", "relaxing", "minimal", "contemplative", "pad"],
      bpm: [52, 82],
      x: 0.30,
      y: -0.78
    },
    {
      id: "hope",
      label: "Esperança & Luminoso",
      termsPt: ["esperanca", "alegre", "feliz", "amanhecer", "luz", "positivo", "otimista", "superacao", "renovacao", "sorriso", "luminoso", "motivacao", "viva"],
      termsEn: ["hopeful", "uplifting", "bright", "sunrise", "dawn", "positive", "joyful", "happy", "inspiring", "warm", "optimistic", "light"],
      bpm: [88, 122],
      x: 0.82,
      y: 0.18
    },
    {
      id: "tension",
      label: "Tensão & Suspense",
      termsPt: ["tensao", "suspense", "medo", "perigo", "alerta", "pressao", "urgencia", "pulso", "sombrio", "escuro", "terror", "thriller", "riser", "agressivo"],
      termsEn: ["tension", "suspense", "dark", "drone", "thriller", "ominous", "riser", "danger", "pulse", "heartbeat", "horror", "eerie", "build up"],
      bpm: [90, 145],
      x: -0.82,
      y: 0.68
    },
    {
      id: "mystery",
      label: "Mistério & Enigma",
      termsPt: ["misterio", "enigma", "secreto", "nevoa", "noite", "oculto", "curiosidade", "investigacao", "etereo", "antigo", "passado", "lenda"],
      termsEn: ["mystery", "mysterious", "ethereal", "fog", "nocturne", "secret", "investigation", "intrigue", "enigma", "whisper", "haunting", "atmospheric"],
      bpm: [66, 98],
      x: -0.42,
      y: 0.10
    },
    {
      id: "medieval",
      label: "Medieval & Histórico",
      termsPt: ["medieval", "historico", "antigo", "idade media", "pergaminho", "manuscrito", "castelo", "gravura", "renascimento", "barroco", "classico", "alaude", "cruzada", "arquivo", "seculo"],
      termsEn: ["medieval", "historical", "ancient", "lute", "harp", "parchment", "manuscript", "engraving", "renaissance", "baroque", "classical", "archival", "vintage", "antique"],
      bpm: [64, 108],
      x: 0.08,
      y: -0.20
    },
    {
      id: "documentary",
      label: "Documentário & Narrativo",
      termsPt: ["documentario", "narracao", "explicativo", "educativo", "reportagem", "entrevista", "fundo", "podcast", "ensaio", "biografia", "jornalismo"],
      termsEn: ["documentary", "background", "underscore", "interview", "narrative", "storytelling", "educational", "minimal piano", "neutral", "subtle"],
      bpm: [70, 104],
      x: 0.05,
      y: -0.35
    },
    {
      id: "energy",
      label: "Energia & Ritmo",
      termsPt: ["energia", "energetico", "rapido", "dinamico", "acao", "esporte", "vibrante", "batida", "frenetico", "empolgante", "viral", "shorts", "reels"],
      termsEn: ["energetic", "upbeat", "fast", "action", "dynamic", "percussion", "groove", "punchy", "beat", "driving", "active"],
      bpm: [118, 152],
      x: 0.55,
      y: 0.82
    },
    {
      id: "tech",
      label: "Tecnologia & Digital",
      termsPt: ["tecnologia", "futuro", "digital", "cyber", "ia", "codigo", "ciencia", "espaco", "moderno", "synth", "hud", "logo", "app", "rede"],
      termsEn: ["tech", "technology", "futuristic", "cyber", "synth", "digital", "science", "space", "modern", "electronic", "glitch", "ui", "minimal"],
      bpm: [100, 132],
      x: 0.12,
      y: 0.48
    },
    {
      id: "nature",
      label: "Natureza & Ambiente",
      termsPt: ["natureza", "floresta", "mar", "oceano", "vento", "montanha", "passaros", "fogo", "lareira", "tempestade", "rio", "cachoeira", "amanhecer"],
      termsEn: ["nature", "forest", "ocean", "waves", "wind", "mountain", "birds", "fire", "fireplace", "storm", "river", "waterfall", "ambience", "field recording"],
      bpm: [48, 76],
      x: 0.48,
      y: -0.62
    },
    {
      id: "vintage",
      label: "Vintage, Filme & Textura",
      termsPt: ["vintage", "retro", "analogico", "vinil", "fita", "grao", "textura", "papel", "35mm", "super 8", "preto e branco", "sepia", "poeira"],
      termsEn: ["vintage", "retro", "analog", "vinyl", "tape", "film grain", "texture", "paper", "35mm", "scratch", "sepia", "dust", "overlay", "grunge"],
      bpm: [68, 96],
      x: -0.20,
      y: -0.40
    }
  ];

  // Quick PT-BR -> EN direct translation hints for non-mood concrete nouns
  var NOUN_HINTS = {
    "sino": "bell",
    "sinos": "bells",
    "vela": "candle",
    "velas": "candles",
    "espada": "sword",
    "cruz": "cross",
    "livro": "book",
    "mapa": "map",
    "mapas": "maps",
    "pintura": "painting",
    "quadro": "painting",
    "estatua": "statue",
    "escultura": "sculpture",
    "navio": "ship",
    "cavalo": "horse",
    "cidade": "city",
    "noite": "night",
    "sol": "sun",
    "lua": "moon",
    "estrelas": "stars",
    "passos": "footsteps",
    "porta": "door",
    "vento": "wind",
    "chuva": "rain",
    "trovao": "thunder",
    "coracao": "heartbeat",
    "relogio": "clock",
    "transicao": "whoosh transition",
    "impacto": "impact hit",
    "explosao": "explosion",
    "floresta": "forest",
    "mar": "ocean",
    "fogo": "fire",
    "violino": "violin",
    "violoncelo": "cello",
    "orgao": "organ",
    "flauta": "flute",
    "harpa": "harp",
    "guitarra": "guitar",
    "tambor": "drum",
    "icone": "icon",
    "logotipo": "logo",
    "piano": "piano",
    "instrumental": "instrumental",
    "orquestra": "orchestral",
    "bateria": "drums",
    "baixo": "bass",
    "ambiente": "ambient",
    "paisagem": "landscape",
    "espaco": "space",
    "natureza": "nature",
    "igreja": "church",
    "catedral": "cathedral",
    "rain": "rain",
    "forest": "forest",
    "space": "space",
    "nature": "nature",
    "city": "city",
    "landscape": "landscape",
    "ocean": "ocean",
    "wind": "wind",
    "fire": "fire",
    "bell": "bell",
    "whoosh": "whoosh",
    "paper": "paper",
    "map": "map",
    "medieval": "medieval"
  };

  // Conceptual bilingual PT-BR <-> EN editorial phrases (NOT literal word-for-word translation)
  var CONCEPT_PHRASES = [
    { match: ["musica de fundo", "para falar em cima", "fundo para video", "trilha suave", "underscore", "background bed"], en: ["subtle", "background", "underscore", "instrumental"], label: "Fundo para Narração", cat: "music", family: "documentary" },
    { match: ["som de transicao", "passagem rapida", "efeito de passagem", "whoosh", "swoosh", "swish"], en: ["whoosh", "swoosh", "transition"], label: "Transição (Whoosh)", cat: "sfx", family: "energy" },
    { match: ["efeito de impacto", "batida forte", "impacto cinematografico", "boom", "hit", "slam", "sub drop"], en: ["cinematic", "impact", "boom", "hit"], label: "Impacto Cinematográfico", cat: "sfx", family: "epic" },
    { match: ["cena de superacao", "arrepia", "virada emocionante", "crescendo epico", "uplifting", "emotional climax"], en: ["inspiring", "uplifting", "strings", "crescendo"], label: "Superação & Crescendo", cat: "music", family: "hope" },
    { match: ["clima tenso", "suspense policial", "momento tenso", "dar medo", "haunting", "eerie", "ominous"], en: ["dark", "suspense", "tension", "drone"], label: "Clima Tenso & Drone", cat: "music", family: "tension" },
    { match: ["igreja antiga", "canto gregoriano", "musica sacra", "coro de igreja", "gregorian", "pipe organ"], en: ["gregorian", "cathedral", "organ", "sacred", "choir"], label: "Sagrado & Catedral", cat: "music", family: "sacred" },
    { match: ["chuva na janela", "som de chuva", "dia chuvoso", "rain ambience", "cozy rain"], en: ["rain", "ambience", "gentle", "window"], label: "Chuva & Ambiente", cat: "ambience", family: "nature" },
    { match: ["documentario historico", "video documentario", "arquivo antigo", "historical documentary", "archival"], en: ["documentary", "historical", "archival", "piano"], label: "Documentário Histórico", cat: "historical", family: "medieval" },
    { match: ["logo transparente", "rede social", "icone minimalista", "brand logo", "social icon"], en: ["logo", "icon", "minimal", "social"], label: "Ícones & Logos", cat: "icon", family: "tech" },
    { match: ["lofi", "lo-fi", "estudo relaxante", "batida calma", "chill beat", "study music"], en: ["lofi", "chill", "calm", "ambient"], label: "Lo-Fi / Foco Calmo", cat: "music", family: "calm" }
  ];

  // Reverse EN -> PT-BR quick labels so English searches also show Portuguese mood context
  var EN_MOOD_BRIDGE = {
    "uplifting": "hope",
    "hopeful": "hope",
    "inspiring": "emotional",
    "heartfelt": "emotional",
    "poignant": "emotional",
    "haunting": "mystery",
    "eerie": "tension",
    "ominous": "tension",
    "foreboding": "tension",
    "solemn": "sacred",
    "liturgical": "sacred",
    "reverent": "sacred",
    "serene": "calm",
    "tranquil": "calm",
    "melancholic": "sad",
    "somber": "sad",
    "grief": "sad",
    "whoosh": "energy",
    "cinematic": "epic",
    "underscore": "documentary",
    "medieval": "medieval",
    "archival": "medieval",
    "vintage": "vintage",
    "retro": "vintage",
    "bell": "sacred",
    "bells": "sacred"
  };

  var STOP_WORDS = {
    "de": true, "da": true, "do": true, "das": true, "dos": true,
    "com": true, "sem": true, "para": true, "pra": true, "por": true,
    "em": true, "no": true, "na": true, "nos": true, "nas": true,
    "um": true, "uma": true, "uns": true, "umas": true,
    "os": true, "as": true, "que": true, "e": true, "ou": true,
    "musica": true, "musicas": true, "som": true, "sons": true,
    "audio": true, "video": true, "efeito": true, "the": true,
    "of": true, "for": true, "with": true, "and": true, "a": true, "an": true
  };

  // Prebuilt normalized vocabulary for fast Damerau-Levenshtein typo correction
  var VOCAB_LIST = (function buildVocab() {
    var seen = {};
    var out = [];
    function pushWord(w) {
      var nw = normalizeText(w);
      if (!nw || nw.indexOf(" ") !== -1 || nw.length < 4 || seen[nw]) return;
      seen[nw] = true;
      out.push(nw);
    }
    for (var i = 0; i < SENTIMENT_FAMILIES.length; i++) {
      var f = SENTIMENT_FAMILIES[i];
      for (var p = 0; p < f.termsPt.length; p++) pushWord(f.termsPt[p]);
      for (var e = 0; e < f.termsEn.length; e++) pushWord(f.termsEn[e]);
    }
    Object.keys(NOUN_HINTS).forEach(function (k) { pushWord(k); pushWord(NOUN_HINTS[k]); });
    Object.keys(EN_MOOD_BRIDGE).forEach(function (k) { pushWord(k); });
    ["whoosh", "swoosh", "cinematic", "gregorian", "lofi", "ambient", "underscore", "cathedral"].forEach(pushWord);
    return out;
  })();

  function damerauLevenshtein(a, b) {
    var al = a.length;
    var bl = b.length;
    if (al === 0) return bl;
    if (bl === 0) return al;
    var d = [];
    var i, j;
    for (i = 0; i <= al; i++) {
      d[i] = [i];
    }
    for (j = 0; j <= bl; j++) {
      d[0][j] = j;
    }
    for (i = 1; i <= al; i++) {
      for (j = 1; j <= bl; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        var val = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) {
          val = Math.min(val, d[i - 2][j - 2] + 1);
        }
        d[i][j] = val;
      }
    }
    return d[al][bl];
  }

  function correctTypos(words) {
    var vocabSet = {};
    for (var v = 0; v < VOCAB_LIST.length; v++) vocabSet[VOCAB_LIST[v]] = true;

    var corrected = [];
    var corrections = [];
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w || w.length < 4 || STOP_WORDS[w] || vocabSet[w]) {
        corrected.push(w);
        continue;
      }
      var maxDist = w.length >= 6 ? 2 : 1;
      var bestWord = null;
      var bestDist = maxDist + 1;
      for (var k = 0; k < VOCAB_LIST.length; k++) {
        var cand = VOCAB_LIST[k];
        if (Math.abs(cand.length - w.length) > maxDist) continue;
        // Same first letter strongly preferred for short typos
        if (w.length <= 5 && cand.charAt(0) !== w.charAt(0)) continue;
        var dist = damerauLevenshtein(w, cand);
        if (dist < bestDist) {
          bestDist = dist;
          bestWord = cand;
          if (dist === 1 && cand.charAt(0) === w.charAt(0)) break;
        }
      }
      if (bestWord && bestDist <= maxDist) {
        corrected.push(bestWord);
        corrections.push({ typed: w, suggested: bestWord });
      } else {
        corrected.push(w);
      }
    }
    return { corrected: corrected, corrections: corrections };
  }

  function normalizeText(str) {
    var s = String(str || "").toLowerCase();
    try {
      s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    } catch (_e) {}
    return s.replace(/[^a-z0-9\s\-]/g, " ").replace(/\s+/g, " ").trim();
  }

  function hasWholeWordOrPhrase(haystackNorm, needleNorm, baseTerms) {
    if (!needleNorm) return false;
    if (needleNorm.indexOf(" ") !== -1) {
      return (" " + haystackNorm + " ").indexOf(" " + needleNorm + " ") !== -1;
    }
    var terms = Array.isArray(baseTerms) ? baseTerms : (haystackNorm ? haystackNorm.split(" ") : []);
    if (needleNorm.length <= 3) {
      for (var s = 0; s < terms.length; s++) {
        if (terms[s] === needleNorm) return true;
      }
      return false;
    }
    var ftStem = needleNorm.length >= 5 && /[aoe]$/.test(needleNorm) ? needleNorm.slice(0, -1) : needleNorm;
    for (var b = 0; b < terms.length; b++) {
      var bw = terms[b];
      if (!bw) continue;
      if (bw === needleNorm) return true;
      if (bw.length >= 4 && (needleNorm.indexOf(bw) === 0 || bw.indexOf(needleNorm) === 0 || (ftStem.length >= 4 && bw.indexOf(ftStem) === 0))) {
        return true;
      }
    }
    return false;
  }

  function expandSentimentQuery(rawQuery) {
    var norm = normalizeText(rawQuery);
    if (!norm) {
      return {
        raw: "",
        normalized: "",
        baseTerms: [],
        correctedTerms: [],
        corrections: [],
        expandedTerms: [],
        searchQuery: "",
        englishQuery: "",
        matchedFamilies: [],
        matchedConcepts: [],
        bpmRange: null,
        compassHint: null
      };
    }

    var rawTerms = norm.split(" ").filter(function (w) { return w.length > 1; });
    var typoRes = correctTypos(rawTerms);
    var baseTerms = typoRes.corrected;
    var normCorrected = baseTerms.join(" ");

    var matchedFamilies = [];
    var matchedFamIds = {};
    var matchedConcepts = [];
    var expSet = {};
    var expList = [];
    var enTerms = [];
    var enSet = {};
    var xSum = 0;
    var ySum = 0;
    var bpmMinSum = 0;
    var bpmMaxSum = 0;

    function addExp(term) {
      var nt = normalizeText(term);
      if (!nt || expSet[nt]) return;
      expSet[nt] = true;
      expList.push(term);
    }
    function addEn(term) {
      var nt = normalizeText(term);
      if (!nt || enSet[nt]) return;
      enSet[nt] = true;
      enTerms.push(term);
    }

    // 1. Match conceptual bilingual editorial phrases (PT-BR <-> EN)
    var conceptEnTerms = [];
    var conceptEnSet = {};
    for (var cp = 0; cp < CONCEPT_PHRASES.length; cp++) {
      var cObj = CONCEPT_PHRASES[cp];
      var cHit = false;
      for (var m = 0; m < cObj.match.length; m++) {
        var mp = normalizeText(cObj.match[m]);
        if (hasWholeWordOrPhrase(norm, mp, rawTerms) || hasWholeWordOrPhrase(normCorrected, mp, baseTerms)) {
          cHit = true;
          break;
        }
      }
      if (cHit) {
        matchedConcepts.push({ label: cObj.label, cat: cObj.cat, family: cObj.family, en: cObj.en.slice() });
        for (var ce = 0; ce < cObj.en.length; ce++) {
          var ceWord = cObj.en[ce];
          addExp(ceWord);
          if (!conceptEnSet[ceWord]) { conceptEnSet[ceWord] = true; conceptEnTerms.push(ceWord); }
        }
        // Also pull the linked mood family automatically
        if (cObj.family && !matchedFamIds[cObj.family]) {
          for (var fxi = 0; fxi < SENTIMENT_FAMILIES.length; fxi++) {
            if (SENTIMENT_FAMILIES[fxi].id === cObj.family) {
              var lf = SENTIMENT_FAMILIES[fxi];
              matchedFamIds[lf.id] = true;
              matchedFamilies.push({ id: lf.id, label: lf.label, primaryTerm: lf.termsPt[0], bpm: lf.bpm, x: lf.x, y: lf.y });
              xSum += lf.x; ySum += lf.y; bpmMinSum += lf.bpm[0]; bpmMaxSum += lf.bpm[1];
              for (var lpt = 0; lpt < lf.termsPt.length && lpt < 2; lpt++) addExp(lf.termsPt[lpt]);
              break;
            }
          }
        }
      }
    }

    // 2. Match sentiment families (with PT-BR gender/plural stem matching + EN reverse bridge)
    for (var i = 0; i < SENTIMENT_FAMILIES.length; i++) {
      var fam = SENTIMENT_FAMILIES[i];
      if (matchedFamIds[fam.id]) continue;
      var hit = false;
      var allTerms = fam.termsPt.concat(fam.termsEn);
      for (var t = 0; t < allTerms.length; t++) {
        var ft = normalizeText(allTerms[t]);
        if (hasWholeWordOrPhrase(norm, ft, rawTerms) || hasWholeWordOrPhrase(normCorrected, ft, baseTerms)) {
          hit = true;
          break;
        }
      }
      if (!hit) {
        for (var eb = 0; eb < baseTerms.length; eb++) {
          if (EN_MOOD_BRIDGE[baseTerms[eb]] === fam.id) { hit = true; break; }
        }
      }
      if (hit) {
        matchedFamIds[fam.id] = true;
        matchedFamilies.push({
          id: fam.id,
          label: fam.label,
          primaryTerm: fam.termsPt[0],
          bpm: fam.bpm,
          x: fam.x,
          y: fam.y
        });
        xSum += fam.x;
        ySum += fam.y;
        bpmMinSum += fam.bpm[0];
        bpmMaxSum += fam.bpm[1];
        for (var k = 0; k < fam.termsEn.length && k < 5; k++) {
          addExp(fam.termsEn[k]);
          if (k < 2) addEn(fam.termsEn[k]);
        }
        for (var p = 0; p < fam.termsPt.length && p < 3; p++) {
          addExp(fam.termsPt[p]);
        }
      }
    }

    // 3. Prioritize concrete PT-BR nouns (e.g. "sino" -> "bell") + conceptual English phrases FIRST
    var nounEnTerms = [];
    var nounEnSet = {};
    for (var n = 0; n < baseTerms.length; n++) {
      var word = baseTerms[n];
      if (STOP_WORDS[word]) continue;
      if (Object.prototype.hasOwnProperty.call(NOUN_HINTS, word)) {
        var mapped = NOUN_HINTS[word];
        if (!nounEnSet[mapped]) { nounEnSet[mapped] = true; nounEnTerms.push(mapped); }
        addExp(mapped);
      } else if (word.length >= 3 && matchedFamilies.length === 0 && matchedConcepts.length === 0) {
        if (!nounEnSet[word]) { nounEnSet[word] = true; nounEnTerms.push(word); }
      }
    }

    var combinedEn = [];
    var cSeen = {};
    nounEnTerms.concat(conceptEnTerms).concat(enTerms).forEach(function (term) {
      var nt = normalizeText(term);
      if (!nt || cSeen[nt] || STOP_WORDS[nt]) return;
      cSeen[nt] = true;
      combinedEn.push(term);
    });

    // Short, high-recall API searchQuery (max 2 terms) vs englishQuery (max 3 terms)
    var searchCandidates = [];
    var sqSeen = {};
    function pushSq(term) {
      var nt = normalizeText(term);
      if (!nt || sqSeen[nt] || STOP_WORDS[nt] || searchCandidates.length >= 2) return;
      sqSeen[nt] = true;
      searchCandidates.push(term);
    }
    for (var ni = 0; ni < nounEnTerms.length; ni++) pushSq(nounEnTerms[ni]);
    if (searchCandidates.length === 0 && conceptEnTerms.length > 0) pushSq(conceptEnTerms[0]);
    if (searchCandidates.length === 0 && enTerms.length > 0) pushSq(enTerms[0]);
    var searchQuery = searchCandidates.join(" ").trim() || normCorrected || norm;

    var famCount = matchedFamilies.length;
    return {
      raw: String(rawQuery || "").trim(),
      normalized: normCorrected || norm,
      baseTerms: baseTerms,
      correctedTerms: baseTerms,
      corrections: typoRes.corrections,
      expandedTerms: expList.slice(0, 12),
      searchQuery: searchQuery,
      englishQuery: combinedEn.slice(0, 3).join(" ").trim() || normCorrected || norm,
      matchedFamilies: matchedFamilies,
      matchedConcepts: matchedConcepts,
      bpmRange: famCount > 0
        ? [Math.round(bpmMinSum / famCount), Math.round(bpmMaxSum / famCount)]
        : null,
      compassHint: famCount > 0
        ? { x: Math.round((xSum / famCount) * 100) / 100, y: Math.round((ySum / famCount) * 100) / 100 }
        : null
    };
  }

  function suggestAsYouType(rawQuery, category) {
    var trimmed = String(rawQuery || "").trim();
    if (!trimmed) {
      var catKey = (category && Object.prototype.hasOwnProperty.call(INITIAL_SUGGESTIONS_BY_CAT, category))
        ? category
        : "ALL";
      return {
        corrections: [],
        didYouMean: "",
        suggestions: INITIAL_SUGGESTIONS_BY_CAT[catKey].slice()
      };
    }

    var exp = expandSentimentQuery(trimmed);
    var didYouMean = "";
    if (exp.corrections.length > 0) {
      didYouMean = exp.correctedTerms.join(" ");
    }

    var suggestions = [];
    var seenQ = {};
    function pushSug(label, q, cat, reason) {
      var k = normalizeText(q);
      if (!k || seenQ[k] || suggestions.length >= 5) return;
      seenQ[k] = true;
      suggestions.push({ label: label, query: q, cat: cat || category || "ALL", reason: reason || "" });
    }

    if (didYouMean && normalizeText(didYouMean) !== normalizeText(trimmed)) {
      pushSug('Corrigir: "' + didYouMean + '"', didYouMean, category || "ALL", "Correção de escrita");
    }

    for (var mc = 0; mc < exp.matchedConcepts.length; mc++) {
      var co = exp.matchedConcepts[mc];
      pushSug(co.label, co.en.slice(0, 3).join(" "), co.cat, "Expressão EN equivalente");
    }

    for (var mf = 0; mf < exp.matchedFamilies.length; mf++) {
      var fam = exp.matchedFamilies[mf];
      if (fam.id === "sacred") {
        pushSug("Órgão de Catedral", "organ cathedral sacred", "music", "Sagrado");
        pushSug("Sino de Igreja (SFX)", "sino catedral", "sfx", "Pontuação");
        pushSug("Gravura Sacra (CC0)", "cathedral engraving", "historical", "Museu");
      } else if (fam.id === "sad") {
        pushSug("Piano Melancólico", "sad piano melancholic", "music", "Triste");
        pushSug("Violoncelo Solo", "cello lament", "music", "Emotivo");
        pushSug("Chuva na Janela", "chuva na janela", "ambience", "Ambiente");
      } else if (fam.id === "epic") {
        pushSug("Cordas Épicas Crescendo", "epic orchestral strings", "music", "Clímax");
        pushSug("Impacto Cinematográfico", "efeito de impacto", "sfx", "Boom / Hit");
      } else if (fam.id === "tension") {
        pushSug("Drone Sombrio", "dark suspense drone", "music", "Tensão");
        pushSug("Riser de Suspense", "riser tension", "sfx", "Subida");
      } else if (fam.id === "medieval") {
        pushSug("Alaúde & Saltério", "medieval lute harp", "music", "Antigo");
        pushSug("Manuscrito / Iluminura", "medieval manuscript", "historical", "Domínio Público");
      } else if (fam.id === "hope" || fam.id === "emotional") {
        pushSug("Superação & Cordas", "uplifting inspiring strings", "music", "Crescente");
        pushSug("Piano Inspirador", "emotional warm piano", "music", "Caloroso");
      } else if (fam.id === "calm") {
        pushSug("Ambiente Contemplativo", "calm ambient peaceful", "music", "Suave");
        pushSug("Natureza & Paz", "nature forest birds", "ambience", "Fundo");
      }
    }

    // Prefix autocomplete from vocabulary when user is mid-word
    var lastWord = exp.normalized.split(" ").pop() || "";
    if (suggestions.length < 4 && lastWord.length >= 3) {
      for (var v = 0; v < VOCAB_LIST.length && suggestions.length < 5; v++) {
        var vw = VOCAB_LIST[v];
        if (vw.indexOf(lastWord) === 0 && vw !== lastWord) {
          pushSug(vw, vw, category || "ALL", "Sugestão");
        }
      }
    }

    if (suggestions.length === 0 && exp.englishQuery && normalizeText(exp.englishQuery) !== normalizeText(trimmed)) {
      pushSug('Buscar em EN: "' + exp.englishQuery + '"', exp.englishQuery, category || "ALL", "Tradução");
    }

    return {
      corrections: exp.corrections,
      didYouMean: didYouMean,
      suggestions: suggestions
    };
  }

  function inferMoodCoords(text) {
    var exp = expandSentimentQuery(text);
    if (exp.compassHint) return exp.compassHint;
    return { x: 0, y: 0 };
  }

  function classifyLicense(rawLicense, sourceId) {
    var raw = String(rawLicense || "").trim();
    var upper = raw.toUpperCase();
    var src = String(sourceId || "").toLowerCase();

    // STRICT HARD BLOCK: Non-Commercial, No-Derivatives, All Rights Reserved, Proprietary, Unknown
    if (
      !upper ||
      upper === "UNKNOWN" ||
      upper === "ARR" ||
      upper.indexOf("ALL RIGHTS RESERVED") !== -1 ||
      upper.indexOf("COPYRIGHTED") !== -1 ||
      upper.indexOf("BY-NC") !== -1 ||
      upper.indexOf("-NC") !== -1 ||
      upper.indexOf("NON-COMMERCIAL") !== -1 ||
      upper.indexOf("NONCOMMERCIAL") !== -1 ||
      upper.indexOf("BY-ND") !== -1 ||
      upper.indexOf("-ND") !== -1 ||
      upper.indexOf("NO DERIV") !== -1 ||
      upper.indexOf("NODERIV") !== -1 ||
      upper.indexOf("SAMPLING+") !== -1 ||
      upper.indexOf("FAIR USE") !== -1 ||
      upper.indexOf("RESTRICTED") !== -1
    ) {
      return {
        tier: "blocked",
        code: "BLOCKED",
        label: "Bloqueada (Restrita)",
        requiresAttribution: false,
        commercialOk: false,
        guidePtBr: "Licença não verificada ou com restrição comercial/derivados (NC/ND). Bloqueada automaticamente pelo Caecilia.",
        shortRule: "Uso bloqueado"
      };
    }

    // Tier 1: Free commercial use, NO mandatory attribution
    if (
      upper === "CC0" ||
      upper.indexOf("CC0") !== -1 ||
      upper.indexOf("ZERO/1.0") !== -1 ||
      upper === "PD" ||
      upper === "PDM" ||
      upper.indexOf("PUBLIC DOMAIN") !== -1 ||
      upper.indexOf("DOMINIO PUBLICO") !== -1 ||
      upper.indexOf("PUBLICDOMAIN") !== -1 ||
      upper === "MIT" ||
      upper === "APACHE-2.0" ||
      upper === "APACHE 2.0" ||
      upper === "ISC" ||
      upper === "BSD" ||
      upper === "UNLICENSE" ||
      upper === "PIXABAY" ||
      upper.indexOf("PIXABAY LICENSE") !== -1 ||
      upper === "PEXELS" ||
      upper.indexOf("PEXELS LICENSE") !== -1 ||
      upper === "NASA" ||
      upper === "SIMPLEICONS" ||
      (upper === "FREE" && (src === "met" || src === "artic" || src === "cleveland" || src === "smithsonian" || src === "nasa" || src === "simpleicons"))
    ) {
      var freeCode = "CC0 / PD";
      if (upper.indexOf("PIXABAY") !== -1) freeCode = "Pixabay";
      else if (upper.indexOf("PEXELS") !== -1) freeCode = "Pexels";
      else if (upper.indexOf("MIT") !== -1 || upper.indexOf("APACHE") !== -1 || upper.indexOf("ISC") !== -1 || upper.indexOf("BSD") !== -1) freeCode = upper.split(" ")[0];
      else if (upper.indexOf("PD") !== -1 || upper.indexOf("PUBLIC DOMAIN") !== -1 || upper === "NASA") freeCode = "Domínio Público";
      else if (upper.indexOf("CC0") !== -1 || upper.indexOf("ZERO") !== -1) freeCode = "CC0 1.0";

      var freeGuide = "Uso pessoal e comercial 100% liberado em vídeos, YouTube e redes sociais, sem obrigação de citar o autor.";
      if (freeCode === "Pixabay" || freeCode === "Pexels") {
        freeGuide = "Uso comercial e monetização liberados sem crédito obrigatório. Apenas não revenda o arquivo puro sem edição.";
      } else if (freeCode === "MIT" || freeCode === "Apache-2.0" || freeCode === "ISC") {
        freeGuide = "Ícone open-source livre para uso comercial em vídeos e interfaces (sem crédito obrigatório em vídeo renderizado).";
      }

      return {
        tier: "free_no_attr",
        code: freeCode,
        label: freeCode + " (Sem Crédito)",
        requiresAttribution: false,
        commercialOk: true,
        guidePtBr: freeGuide,
        shortRule: "Sem crédito obrigatório • Comercial OK"
      };
    }

    // Tier 2: Creative Commons Attribution (Commercial OK, REQUIRES attribution) & Unsplash API attribution
    if (
      upper.indexOf("CC BY-SA") !== -1 ||
      upper.indexOf("BY-SA") !== -1 ||
      upper.indexOf("CC-BY-SA") !== -1 ||
      upper.indexOf("CC BY") !== -1 ||
      upper.indexOf("CC-BY") !== -1 ||
      upper === "BY" ||
      upper.indexOf("/LICENSES/BY/") !== -1 ||
      upper.indexOf("UNSPLASH") !== -1
    ) {
      var isSa = upper.indexOf("SA") !== -1;
      var isUnsplash = upper.indexOf("UNSPLASH") !== -1;
      var code = isUnsplash ? "Unsplash" : (isSa ? "CC BY-SA" : "CC BY");
      if (!isUnsplash) {
        if (upper.indexOf("4.0") !== -1) code += " 4.0";
        else if (upper.indexOf("3.0") !== -1) code += " 3.0";
        else if (upper.indexOf("2.0") !== -1) code += " 2.0";
      }
      var guide = isSa
        ? "Uso comercial permitido, MAS exige crédito ao autor + link da licença. Se redistribuir o arquivo modificado isolado, mantenha CC BY-SA."
        : (isUnsplash
            ? "Uso comercial liberado na edição. Pela regra da API Unsplash, mantenha o crédito do fotógrafo e link da foto na descrição."
            : "Uso comercial e monetização liberados! Você SÓ precisa colar o texto de crédito pronto na descrição do vídeo (YouTube/Instagram/etc.).");

      return {
        tier: "cc_by",
        code: code,
        label: code + " (Requer Crédito)",
        requiresAttribution: true,
        commercialOk: true,
        guidePtBr: guide,
        shortRule: "Requer crédito na descrição • Comercial OK"
      };
    }

    // Unknown licenses fail closed
    return {
      tier: "blocked",
      code: "UNKNOWN",
      label: "Bloqueada (Não Verificada)",
      requiresAttribution: false,
      commercialOk: false,
      guidePtBr: "Licença desconhecida (" + raw.slice(0, 40) + "). Por segurança jurídica, este item foi ocultado.",
      shortRule: "Verificação necessária"
    };
  }

  function formatAttribution(item) {
    if (!item) return "";
    if (item.attributionText && typeof item.attributionText === "string" && item.attributionText.trim()) {
      return item.attributionText.trim();
    }
    var title = String(item.title || "Sem título").trim();
    var author = String(item.author || "Autor não informado").trim();
    var sourceName = String(item.sourceName || item.sourceId || "Fonte aberta").trim();
    var lic = (item.licenseInfo && item.licenseInfo.code) ? item.licenseInfo.code : String(item.license || "CC");
    var srcUrl = String(item.pageUrl || "").trim();
    var parts = ['"' + title + '" por ' + author + " (" + sourceName + ") — Licença: " + lic];
    if (srcUrl && /^https:\/\//i.test(srcUrl)) parts.push(srcUrl);
    return parts.join(" | ");
  }

  function compileProjectCredits(items) {
    var list = Array.isArray(items) ? items : [];
    var freeItems = [];
    var ccByItems = [];
    var seen = {};

    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      var dedupKey = String(it.sourceId || "") + ":" + String(it.id || it.title || i);
      if (seen[dedupKey]) continue;
      seen[dedupKey] = true;

      var lic = it.licenseInfo || classifyLicense(it.license, it.sourceId);
      if (lic.tier === "cc_by") {
        ccByItems.push({ item: it, licenseInfo: lic, credit: formatAttribution(it) });
      } else if (lic.tier === "free_no_attr") {
        freeItems.push({ item: it, licenseInfo: lic, credit: formatAttribution(it) });
      }
    }

    var lines = [];
    lines.push("========================================");
    lines.push("CRÉDITOS E LICENÇAS DE MÍDIA (CAECILIA)");
    lines.push("========================================");
    lines.push("");

    var youtubeLines = [];
    if (ccByItems.length > 0) {
      lines.push("[OBRIGATÓRIO COPIAR NA DESCRIÇÃO — CC BY / UNSPLASH]");
      youtubeLines.push("Créditos de mídia:");
      for (var c = 0; c < ccByItems.length; c++) {
        lines.push("- " + ccByItems[c].credit);
        youtubeLines.push("• " + ccByItems[c].credit);
      }
      lines.push("");
    } else {
      lines.push("[OBRIGATÓRIO COPIAR NA DESCRIÇÃO]");
      lines.push("Nenhum item CC BY neste projeto. Você não precisa colar créditos obrigatórios.");
      lines.push("");
    }

    if (freeItems.length > 0) {
      lines.push("[OPCIONAL — 100% SEM CRÉDITO OBRIGATÓRIO (CC0 / PD / PIXABAY / PEXELS)]");
      for (var f = 0; f < freeItems.length; f++) {
        lines.push("- " + freeItems[f].credit);
      }
    }

    return {
      freeCount: freeItems.length,
      ccByCount: ccByItems.length,
      freeItems: freeItems,
      ccByItems: ccByItems,
      youtubeBlock: youtubeLines.join("\n"),
      fullReport: lines.join("\n")
    };
  }

  function scoreAsset(asset, expandedQuery, compass, filters) {
    if (!asset) return -1;
    var f = filters || {};
    if (f.category && f.category !== "ALL" && asset.category !== f.category) return -1;

    var score = 40;
    var hay = normalizeText([
      asset.title,
      asset.author,
      asset.sourceName,
      (asset.tags || []).join(" "),
      (asset.moods || []).join(" "),
      asset.description,
      asset.era,
      asset.instrument
    ].join(" "));

    if (expandedQuery && expandedQuery.baseTerms && expandedQuery.baseTerms.length > 0) {
      var directHits = 0;
      var synHits = 0;
      for (var i = 0; i < expandedQuery.baseTerms.length; i++) {
        if (hay.indexOf(expandedQuery.baseTerms[i]) !== -1) directHits++;
      }
      for (var j = 0; j < expandedQuery.expandedTerms.length; j++) {
        var nt = normalizeText(expandedQuery.expandedTerms[j]);
        if (nt && hay.indexOf(nt) !== -1) synHits++;
      }
      score += directHits * 20 + Math.min(24, synHits * 6);
    }

    if (compass && typeof compass.x === "number" && typeof compass.y === "number") {
      var coords = (asset.moodCoords && typeof asset.moodCoords.x === "number")
        ? asset.moodCoords
        : inferMoodCoords((asset.title || "") + " " + (asset.tags || []).join(" "));
      var dx = coords.x - compass.x;
      var dy = coords.y - compass.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var proximity = Math.max(0, 1 - dist / 2.83);
      score += Math.round(proximity * 42);
    }

    // Slight boost for verified CC0/PD items when scores tie
    if (asset.licenseInfo && asset.licenseInfo.tier === "free_no_attr") score += 4;
    if (asset.bpm && f.bpmMin && f.bpmMax) {
      if (asset.bpm >= f.bpmMin && asset.bpm <= f.bpmMax) score += 10;
    }

    return Math.min(100, Math.max(0, score));
  }

  function separateByLicenseTier(items, licenseMode) {
    var mode = licenseMode || "separated_all";
    var freeNoAttr = [];
    var ccBy = [];
    var blockedCount = 0;
    var arr = Array.isArray(items) ? items : [];

    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it) continue;
      var lic = it.licenseInfo || classifyLicense(it.license, it.sourceId);
      if (lic.tier === "blocked") {
        blockedCount++;
        continue;
      }
      var enriched = Object.assign({}, it, { licenseInfo: lic });
      if (lic.tier === "free_no_attr") {
        if (mode !== "cc_by_only") freeNoAttr.push(enriched);
      } else if (lic.tier === "cc_by") {
        if (mode !== "strict_free") ccBy.push(enriched);
      }
    }

    return {
      freeNoAttr: freeNoAttr,
      ccBy: ccBy,
      blockedCount: blockedCount,
      totalVisible: freeNoAttr.length + ccBy.length
    };
  }

  return {
    MEDIA_CATEGORIES: MEDIA_CATEGORIES,
    DEFAULT_CATEGORY_QUERIES: DEFAULT_CATEGORY_QUERIES,
    SENTIMENT_FAMILIES: SENTIMENT_FAMILIES,
    CONCEPT_PHRASES: CONCEPT_PHRASES,
    normalizeText: normalizeText,
    correctTypos: correctTypos,
    suggestAsYouType: suggestAsYouType,
    expandSentimentQuery: expandSentimentQuery,
    inferMoodCoords: inferMoodCoords,
    classifyLicense: classifyLicense,
    formatAttribution: formatAttribution,
    compileProjectCredits: compileProjectCredits,
    scoreAsset: scoreAsset,
    separateByLicenseTier: separateByLicenseTier
  };
});
