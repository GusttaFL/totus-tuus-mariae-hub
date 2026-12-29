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
    { id: "my_imports", label: "Minhas Importações" },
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
    my_imports: "",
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
    my_imports: [
      { label: "Músicas", query: "music", cat: "my_imports", reason: "Biblioteca local" },
      { label: "SFX", query: "sfx", cat: "my_imports", reason: "Efeitos locais" },
      { label: "Vídeos", query: "video", cat: "my_imports", reason: "B-roll local" },
      { label: "Fotos", query: "foto", cat: "my_imports", reason: "Imagens locais" },
      { label: "Engraçado", query: "engracada", cat: "my_imports", reason: "Humor / tags IA" },
      { label: "Épico", query: "epico", cat: "my_imports", reason: "Clímax / tags IA" }
    ],
    music: [
      { label: "Fundo para Narração", query: "musica de fundo", cat: "music", reason: "Instrumental" },
      { label: "Engraçado / Comédia", query: "engracada", cat: "music", reason: "Divertida" },
      { label: "Rock / Energia", query: "rock", cat: "music", reason: "Guitarras" },
      { label: "Piano Emocionante", query: "piano emocionante", cat: "music", reason: "Melodia" },
      { label: "Épico Cinematográfico", query: "epico cinema", cat: "music", reason: "Grandioso" },
      { label: "Calmo / Lo-Fi", query: "calmo lofi", cat: "music", reason: "Suave" },
      { label: "Tensão & Suspense", query: "tensao suspense", cat: "music", reason: "Clima tenso" }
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
      id: "funny",
      label: "Engraçado & Comédia",
      termsPt: ["engracado", "engracada", "comedia", "divertido", "divertida", "comico", "comica", "humor", "zoeira", "meme", "palhacada", "brincalhao", "trapalhada", "circo", "desenho"],
      termsEn: ["funny", "comedy", "humorous", "bouncy", "playful", "quirky", "comical", "goofy", "whimsical", "cartoon", "lighthearted"],
      bpm: [104, 142],
      x: 0.78,
      y: 0.55
    },
    {
      id: "romantic",
      label: "Romântico & Amor",
      termsPt: ["romantico", "romantica", "amor", "casamento", "carinho", "ternura", "paixao", "doce"],
      termsEn: ["romantic", "love", "warm", "tender", "sweet", "wedding", "affection"],
      bpm: [66, 94],
      x: 0.62,
      y: -0.30
    },
    {
      id: "corporate",
      label: "Corporativo & Negócios",
      termsPt: ["corporativo", "negocios", "empresa", "apresentacao", "institucional", "comercial", "marketing", "startup"],
      termsEn: ["corporate", "business", "modern", "clean", "upbeat", "presentation", "commercial"],
      bpm: [102, 128],
      x: 0.52,
      y: 0.25
    },
    {
      id: "hope",
      label: "Alegre & Positivo",
      termsPt: ["esperanca", "alegre", "alegria", "feliz", "animado", "animada", "amanhecer", "luz", "positivo", "otimista", "superacao", "renovacao", "sorriso", "luminoso", "motivacao", "motivacional", "inspirador", "viva"],
      termsEn: ["happy", "upbeat", "cheerful", "uplifting", "joyful", "bright", "positive", "hopeful", "optimistic", "inspiring", "sunrise", "warm"],
      bpm: [88, 124],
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
      label: "Energia & Ação",
      termsPt: ["energia", "energetico", "rapido", "dinamico", "acao", "adrenalina", "agitado", "corrida", "esporte", "vibrante", "batida", "frenetico", "empolgante", "viral", "shorts", "reels"],
      termsEn: ["energetic", "upbeat", "fast", "action", "dynamic", "percussion", "groove", "punchy", "beat", "driving", "intense"],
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
      label: "Vintage, Filme & Vinil",
      termsPt: ["vintage", "retro", "analogico", "vinil", "fita", "grao", "35mm", "super 8", "preto e branco", "sepia", "poeira"],
      termsEn: ["vintage", "retro", "analog", "vinyl", "tape", "film grain", "35mm", "scratch", "sepia", "dust", "overlay", "grunge"],
      bpm: [68, 96],
      x: -0.20,
      y: -0.40
    }
  ];

  // Disambiguated music genres (prevents literal noun hits like "rocks crumbling" for "rock")
  var MUSIC_GENRES = {
    "rock": { en: "rock", musicDisambiguated: "rock music", synonyms: ["rock", "electric guitar", "rock band", "driving"], incompetechGenres: ["19"], bpm: [110, 145], polysemous: true },
    "pop": { en: "pop", musicDisambiguated: "pop music", synonyms: ["pop", "upbeat", "catchy", "modern"], incompetechGenres: ["16"], bpm: [105, 128], polysemous: true },
    "jazz": { en: "jazz", musicDisambiguated: "jazz music", synonyms: ["jazz", "saxophone", "swing", "piano jazz"], incompetechGenres: ["11"], bpm: [80, 130], polysemous: false },
    "blues": { en: "blues", musicDisambiguated: "blues music", synonyms: ["blues", "guitar blues", "soulful"], incompetechGenres: ["11", "19"], bpm: [70, 108], polysemous: true },
    "metal": { en: "metal", musicDisambiguated: "heavy metal music", synonyms: ["metal", "heavy metal", "electric guitar", "aggressive"], incompetechGenres: ["19"], bpm: [120, 170], polysemous: true },
    "hiphop": { en: "hip hop", musicDisambiguated: "hip hop beat", synonyms: ["hip hop", "rap", "beat", "groove"], incompetechGenres: ["7"], bpm: [80, 105], polysemous: false },
    "rap": { en: "rap", musicDisambiguated: "rap beat", synonyms: ["rap", "hip hop", "beat", "urban"], incompetechGenres: ["7"], bpm: [82, 104], polysemous: false },
    "eletronica": { en: "electronic", musicDisambiguated: "electronic music", synonyms: ["electronic", "synth", "edm", "beat"], incompetechGenres: ["7", "16"], bpm: [118, 135], polysemous: false },
    "electronic": { en: "electronic", musicDisambiguated: "electronic music", synonyms: ["electronic", "synth", "edm", "beat"], incompetechGenres: ["7", "16"], bpm: [118, 135], polysemous: false },
    "edm": { en: "edm", musicDisambiguated: "edm music", synonyms: ["edm", "electronic", "dance", "synth"], incompetechGenres: ["7", "16"], bpm: [122, 134], polysemous: false },
    "house": { en: "house", musicDisambiguated: "house music", synonyms: ["house", "electronic", "dance", "groove"], incompetechGenres: ["7"], bpm: [118, 128], polysemous: true },
    "techno": { en: "techno", musicDisambiguated: "techno music", synonyms: ["techno", "electronic", "synth", "driving"], incompetechGenres: ["7"], bpm: [125, 140], polysemous: false },
    "classica": { en: "classical", musicDisambiguated: "classical music", synonyms: ["classical", "orchestral", "piano", "strings"], incompetechGenres: ["4", "24"], bpm: [60, 118], polysemous: false },
    "classical": { en: "classical", musicDisambiguated: "classical music", synonyms: ["classical", "orchestral", "piano", "strings"], incompetechGenres: ["4", "24"], bpm: [60, 118], polysemous: false },
    "orquestra": { en: "orchestral", musicDisambiguated: "orchestral music", synonyms: ["orchestral", "strings", "brass", "symphony"], incompetechGenres: ["22", "23", "4"], bpm: [70, 124], polysemous: false },
    "lofi": { en: "lofi", musicDisambiguated: "lofi chill", synonyms: ["lofi", "chill", "relaxed", "study beat"], incompetechGenres: ["26", "13"], bpm: [68, 92], polysemous: false },
    "lo-fi": { en: "lofi", musicDisambiguated: "lofi chill", synonyms: ["lofi", "chill", "relaxed", "study beat"], incompetechGenres: ["26", "13"], bpm: [68, 92], polysemous: false },
    "reggae": { en: "reggae", musicDisambiguated: "reggae music", synonyms: ["reggae", "dub", "groove", "relaxed"], incompetechGenres: ["18"], bpm: [72, 95], polysemous: false },
    "ska": { en: "ska", musicDisambiguated: "ska music", synonyms: ["ska", "brass", "bouncy", "upbeat"], incompetechGenres: ["21"], bpm: [120, 155], polysemous: false },
    "funk": { en: "funk", musicDisambiguated: "funk music", synonyms: ["funk", "groove", "bass", "brass"], incompetechGenres: ["8", "6"], bpm: [95, 125], polysemous: false },
    "disco": { en: "disco", musicDisambiguated: "disco music", synonyms: ["disco", "funk", "dance", "bright"], incompetechGenres: ["6"], bpm: [110, 128], polysemous: true },
    "soul": { en: "soul", musicDisambiguated: "soul music", synonyms: ["soul", "warm", "groove", "rnb"], incompetechGenres: ["8", "11"], bpm: [75, 108], polysemous: true },
    "folk": { en: "folk", musicDisambiguated: "folk music", synonyms: ["folk", "acoustic", "guitar", "warm"], incompetechGenres: ["5"], bpm: [78, 118], polysemous: false },
    "country": { en: "country", musicDisambiguated: "country music", synonyms: ["country", "acoustic guitar", "folk"], incompetechGenres: ["5"], bpm: [85, 125], polysemous: true },
    "bossa": { en: "bossa nova", musicDisambiguated: "bossa nova", synonyms: ["bossa nova", "latin", "guitar", "relaxed"], incompetechGenres: ["12"], bpm: [80, 120], polysemous: false },
    "samba": { en: "samba", musicDisambiguated: "samba music", synonyms: ["samba", "latin", "percussion", "bouncy"], incompetechGenres: ["12"], bpm: [95, 130], polysemous: false },
    "latin": { en: "latin", musicDisambiguated: "latin music", synonyms: ["latin", "bossa nova", "percussion", "groove"], incompetechGenres: ["12"], bpm: [90, 128], polysemous: false },
    "latina": { en: "latin", musicDisambiguated: "latin music", synonyms: ["latin", "bossa nova", "percussion", "groove"], incompetechGenres: ["12"], bpm: [90, 128], polysemous: false },
    "acustico": { en: "acoustic", musicDisambiguated: "acoustic music", synonyms: ["acoustic", "guitar", "folk", "warm"], incompetechGenres: ["5"], bpm: [72, 112], polysemous: false },
    "acoustic": { en: "acoustic", musicDisambiguated: "acoustic music", synonyms: ["acoustic", "guitar", "folk", "warm"], incompetechGenres: ["5"], bpm: [72, 112], polysemous: false },
    "polka": { en: "polka", musicDisambiguated: "polka music", synonyms: ["polka", "bouncy", "humorous", "funny"], incompetechGenres: ["15"], bpm: [115, 145], polysemous: false },
    "ragtime": { en: "ragtime", musicDisambiguated: "ragtime piano", synonyms: ["ragtime", "funny", "bouncy", "silent film"], incompetechGenres: ["20"], bpm: [100, 138], polysemous: false },
    "valsa": { en: "waltz", musicDisambiguated: "waltz music", synonyms: ["waltz", "classical", "piano", "graceful"], incompetechGenres: ["4", "24"], bpm: [80, 120], polysemous: false },
    "waltz": { en: "waltz", musicDisambiguated: "waltz music", synonyms: ["waltz", "classical", "piano", "graceful"], incompetechGenres: ["4", "24"], bpm: [80, 120], polysemous: false },
    "trilha": { en: "soundtrack", musicDisambiguated: "cinematic soundtrack", synonyms: ["soundtrack", "cinematic", "underscore", "orchestral"], incompetechGenres: ["22"], bpm: [75, 120], polysemous: false },
    "soundtrack": { en: "soundtrack", musicDisambiguated: "cinematic soundtrack", synonyms: ["soundtrack", "cinematic", "underscore", "orchestral"], incompetechGenres: ["22"], bpm: [75, 120], polysemous: false }
  };

  // Comprehensive Oxford / Cambridge / WordNet-aligned PT-BR <-> EN curated lexicon
  var CURATED_LEXICON = {
    "papel": { en: "paper", synonyms: ["parchment", "sheet", "cardboard", "stationery"], pt: "papel" },
    "pergaminho": { en: "parchment", synonyms: ["paper", "manuscript", "vellum"], pt: "pergaminho" },
    "textura": { en: "texture", synonyms: ["surface", "grain", "background", "pattern"], pt: "textura" },
    "madeira": { en: "wood", synonyms: ["wooden", "timber", "plank"], pt: "madeira" },
    "pedra": { en: "stone", synonyms: ["rock", "pebble", "masonry"], pt: "pedra" },
    "marmore": { en: "marble", synonyms: ["stone", "granite", "surface"], pt: "marmore" },
    "metal": { en: "metal", synonyms: ["steel", "iron", "metallic"], pt: "metal" },
    "concreto": { en: "concrete", synonyms: ["cement", "wall", "grunge"], pt: "concreto" },
    "tecido": { en: "fabric", synonyms: ["cloth", "textile", "linen"], pt: "tecido" },
    "couro": { en: "leather", synonyms: ["hide", "vintage texture", "brown"], pt: "couro" },
    "vidro": { en: "glass", synonyms: ["crystal", "window", "transparent"], pt: "vidro" },
    "ouro": { en: "gold", synonyms: ["golden", "gilded", "luxury"], pt: "ouro" },
    "prata": { en: "silver", synonyms: ["metallic", "chrome", "shine"], pt: "prata" },
    "fumaca": { en: "smoke", synonyms: ["fog", "mist", "haze"], pt: "fumaca" },
    "poeira": { en: "dust", synonyms: ["particles", "grain", "specks"], pt: "poeira" },
    "grao": { en: "film grain", synonyms: ["grain", "noise", "overlay"], pt: "grao" },
    "luz": { en: "light", synonyms: ["glow", "beam", "rays"], pt: "luz" },
    "sombra": { en: "shadow", synonyms: ["shade", "silhouette", "darkness"], pt: "sombra" },
    "nuvem": { en: "clouds", synonyms: ["cloud", "sky", "mist"], pt: "nuvem" },
    "ceu": { en: "sky", synonyms: ["clouds", "horizon", "atmosphere"], pt: "ceu" },
    "montanha": { en: "mountain", synonyms: ["peak", "alps", "landscape"], pt: "montanha" },
    "praia": { en: "beach", synonyms: ["coast", "sand", "shore"], pt: "praia" },
    "sol": { en: "sun", synonyms: ["sunlight", "sunrise", "sunset"], pt: "sol" },
    "lua": { en: "moon", synonyms: ["lunar", "night", "crescent"], pt: "lua" },
    "estrela": { en: "star", synonyms: ["stars", "galaxy", "night sky"], pt: "estrela" },
    "estrelas": { en: "stars", synonyms: ["star", "galaxy", "night sky"], pt: "estrelas" },
    "galaxia": { en: "galaxy", synonyms: ["nebula", "cosmos", "space"], pt: "galaxia" },
    "planeta": { en: "planet", synonyms: ["earth", "globe", "space"], pt: "planeta" },
    "agua": { en: "water", synonyms: ["liquid", "stream", "ripples"], pt: "agua" },
    "neve": { en: "snow", synonyms: ["winter", "frost", "snowfall"], pt: "neve" },
    "gelo": { en: "ice", synonyms: ["frost", "frozen", "crystal"], pt: "gelo" },
    "flor": { en: "flower", synonyms: ["blossom", "petal", "floral"], pt: "flor" },
    "arvore": { en: "tree", synonyms: ["forest", "branch", "oak"], pt: "arvore" },
    "folha": { en: "leaf", synonyms: ["foliage", "autumn", "plant"], pt: "folha" },
    "cachorro": { en: "dog", synonyms: ["puppy", "canine", "bark"], pt: "cachorro" },
    "gato": { en: "cat", synonyms: ["kitten", "feline", "meow"], pt: "gato" },
    "leao": { en: "lion", synonyms: ["roar", "wildlife", "safari"], pt: "leao" },
    "aguia": { en: "eagle", synonyms: ["hawk", "bird", "wings"], pt: "aguia" },
    "pomba": { en: "dove", synonyms: ["pigeon", "peace", "bird"], pt: "pomba" },
    "passaro": { en: "bird", synonyms: ["birds", "chirping", "wing"], pt: "passaro" },
    "passaros": { en: "birds", synonyms: ["bird", "chirping", "forest"], pt: "passaros" },
    "borboleta": { en: "butterfly", synonyms: ["wings", "insect", "nature"], pt: "borboleta" },
    "cavalo": { en: "horse", synonyms: ["gallop", "stallion", "hooves"], pt: "cavalo" },
    "carro": { en: "car", synonyms: ["vehicle", "engine", "traffic"], pt: "carro" },
    "aviao": { en: "airplane", synonyms: ["plane", "flight", "jet"], pt: "aviao" },
    "trem": { en: "train", synonyms: ["rail", "locomotive", "railway"], pt: "trem" },
    "navio": { en: "ship", synonyms: ["boat", "vessel", "sailing"], pt: "navio" },
    "relogio": { en: "clock", synonyms: ["watch", "ticking", "time"], pt: "relogio" },
    "ampulheta": { en: "hourglass", synonyms: ["sandglass", "time", "timer"], pt: "ampulheta" },
    "telefone": { en: "phone", synonyms: ["telephone", "ring", "call"], pt: "telefone" },
    "teclado": { en: "keyboard", synonyms: ["typing", "keys", "computer"], pt: "teclado" },
    "camera": { en: "camera", synonyms: ["shutter", "lens", "photo"], pt: "camera" },
    "microfone": { en: "microphone", synonyms: ["mic", "audio", "podcast"], pt: "microfone" },
    "dinheiro": { en: "money", synonyms: ["cash", "bills", "currency"], pt: "dinheiro" },
    "moeda": { en: "coin", synonyms: ["coins", "currency", "gold"], pt: "moeda" },
    "coroa": { en: "crown", synonyms: ["royal", "king", "gold"], pt: "coroa" },
    "castelo": { en: "castle", synonyms: ["fortress", "medieval", "tower"], pt: "castelo" },
    "ponte": { en: "bridge", synonyms: ["arch", "viaduct", "river"], pt: "ponte" },
    "estrada": { en: "road", synonyms: ["highway", "path", "street"], pt: "estrada" },
    "fogo": { en: "fire", synonyms: ["flames", "bonfire", "burn"], pt: "fogo" },
    "explosao": { en: "explosion", synonyms: ["blast", "boom", "detonation"], pt: "explosao" },
    "arma": { en: "gun", synonyms: ["weapon", "gunshot", "pistol"], pt: "arma" },
    "vinheta": { en: "jingle", synonyms: ["intro", "sting", "bumper"], pt: "vinheta" },
    "quebrar": { en: "break", synonyms: ["smash", "shatter", "crack"], pt: "quebrar" },
    "quebrando": { en: "breaking", synonyms: ["break", "smash", "shatter", "crack"], pt: "quebrando" },
    "soco": { en: "punch", synonyms: ["hit", "fight"], pt: "soco" },
    "beijo": { en: "kiss", synonyms: ["smooch"], pt: "beijo" },
    "bebe": { en: "baby", synonyms: ["infant"], pt: "bebe" },
    "moto": { en: "motorcycle", synonyms: ["motorbike"], pt: "moto" },
    "flash": { en: "flash", synonyms: ["camera shutter"], pt: "flash" },
    "erro": { en: "error", synonyms: ["wrong", "fail", "buzzer"], pt: "erro" },
    "acerto": { en: "correct", synonyms: ["ding", "success"], pt: "acerto" },
    "sucesso": { en: "success", synonyms: ["win", "victory"], pt: "sucesso" },
    "falha": { en: "fail", synonyms: ["error", "glitch"], pt: "falha" },
    "riso": { en: "laugh", synonyms: ["laughter", "giggle"], pt: "riso" },
    "susto": { en: "jumpscare", synonyms: ["scare", "stinger"], pt: "susto" },
    "violao": { en: "acoustic guitar", synonyms: ["guitar"], pt: "violao" },
    "natal": { en: "christmas", synonyms: ["xmas"], pt: "natal" },
    "monstro": { en: "monster", synonyms: ["creature", "roar"], pt: "monstro" },
    "zumbi": { en: "zombie", synonyms: ["undead"], pt: "zumbi" },
    "robo": { en: "robot", synonyms: ["robotic"], pt: "robo" },
    "laser": { en: "laser", synonyms: ["zap"], pt: "laser" },
    "glitch": { en: "glitch", synonyms: ["static", "digital noise"], pt: "glitch" },
    "chute": { en: "kick", synonyms: ["hit"], pt: "chute" },
    "vaia": { en: "boo", synonyms: ["booing", "crowd"], pt: "vaia" },
    "luta": { en: "fight", synonyms: ["punch", "battle"], pt: "luta" },
    "tiro": { en: "gunshot", synonyms: ["shot", "rifle", "bang"], pt: "tiro" },
    "risada": { en: "laugh", synonyms: ["laughter", "giggle", "chuckle"], pt: "risada" },
    "aplausos": { en: "applause", synonyms: ["clapping", "ovations", "crowd"], pt: "aplausos" },
    "palmas": { en: "clap", synonyms: ["clapping", "applause", "hands"], pt: "palmas" },
    "choro": { en: "cry", synonyms: ["crying", "sobbing", "tears"], pt: "choro" },
    "grito": { en: "scream", synonyms: ["shout", "yell", "cry"], pt: "grito" },
    "sirene": { en: "siren", synonyms: ["alarm", "police", "ambulance"], pt: "sirene" },
    "alarme": { en: "alarm", synonyms: ["bell", "alert", "siren"], pt: "alarme" },
    "notificacao": { en: "notification", synonyms: ["alert", "chime", "ping"], pt: "notificacao" },
    "clique": { en: "click", synonyms: ["button", "tap", "mouse"], pt: "clique" },
    "digitando": { en: "typing", synonyms: ["keyboard", "keys", "writing"], pt: "digitando" },
    "rasgar": { en: "tear", synonyms: ["rip", "paper tear", "shred"], pt: "rasgar" },
    "passos": { en: "footsteps", synonyms: ["walking", "steps", "foley"], pt: "passos" },
    "porta": { en: "door", synonyms: ["knock", "slam", "creak"], pt: "porta" },
    "chuva": { en: "rain", synonyms: ["drizzle", "raindrop", "downpour"], pt: "chuva" },
    "trovao": { en: "thunder", synonyms: ["storm", "lightning", "rumble"], pt: "trovao" },
    "vento": { en: "wind", synonyms: ["breeze", "gust", "howling"], pt: "vento" },
    "onda": { en: "waves", synonyms: ["wave", "surf", "ocean"], pt: "onda" },
    "floresta": { en: "forest", synonyms: ["woods", "trees", "jungle"], pt: "floresta" },
    "rio": { en: "river", synonyms: ["stream", "creek", "water"], pt: "rio" },
    "cachoeira": { en: "waterfall", synonyms: ["cascade", "river", "nature"], pt: "cachoeira" },
    "lareira": { en: "fireplace", synonyms: ["hearth", "crackling fire", "cozy"], pt: "lareira" },
    "multidao": { en: "crowd", synonyms: ["people", "audience", "murmur"], pt: "multidao" },
    "cafe": { en: "coffee", synonyms: ["cafe", "espresso", "cup"], pt: "cafe" },
    "livro": { en: "book", synonyms: ["page", "library", "reading"], pt: "livro" },
    "biblia": { en: "bible", synonyms: ["scripture", "book", "gospel"], pt: "biblia" },
    "mapa": { en: "map", synonyms: ["cartography", "atlas", "chart"], pt: "mapa" },
    "mapas": { en: "maps", synonyms: ["map", "cartography", "atlas"], pt: "mapas" },
    "globo": { en: "globe", synonyms: ["earth", "world", "sphere"], pt: "globo" },
    "bussola": { en: "compass", synonyms: ["navigation", "direction", "north"], pt: "bussola" },
    "cruz": { en: "cross", synonyms: ["crucifix", "symbol", "faith"], pt: "cruz" },
    "vela": { en: "candle", synonyms: ["flame", "wax", "candlelight"], pt: "vela" },
    "velas": { en: "candles", synonyms: ["candle", "flame", "wax"], pt: "velas" },
    "sino": { en: "bell", synonyms: ["chime", "church bell", "ring"], pt: "sino" },
    "sinos": { en: "bells", synonyms: ["bell", "chimes", "ringing"], pt: "sinos" },
    "espada": { en: "sword", synonyms: ["blade", "knight", "metal"], pt: "espada" },
    "escudo": { en: "shield", synonyms: ["armor", "defense", "crest"], pt: "escudo" },
    "coracao": { en: "heart", synonyms: ["heartbeat", "love", "pulse"], pt: "coracao" },
    "seta": { en: "arrow", synonyms: ["pointer", "direction", "cursor"], pt: "seta" },
    "casa": { en: "home", synonyms: ["house", "building", "roof"], pt: "casa" },
    "usuario": { en: "user", synonyms: ["person", "profile", "account"], pt: "usuario" },
    "lupa": { en: "search", synonyms: ["magnifying glass", "zoom", "find"], pt: "lupa" },
    "engrenagem": { en: "settings", synonyms: ["gear", "cog", "config"], pt: "engrenagem" },
    "calendario": { en: "calendar", synonyms: ["date", "schedule", "month"], pt: "calendario" },
    "grafico": { en: "chart", synonyms: ["graph", "analytics", "stats"], pt: "grafico" },
    "cadeado": { en: "lock", synonyms: ["padlock", "security", "safe"], pt: "cadeado" },
    "chave": { en: "key", synonyms: ["unlock", "access", "security"], pt: "chave" },
    "mensagem": { en: "message", synonyms: ["chat", "envelope", "mail"], pt: "mensagem" },
    "pasta": { en: "folder", synonyms: ["directory", "archive", "file"], pt: "pasta" },
    "arquivo": { en: "file", synonyms: ["document", "page", "record"], pt: "arquivo" },
    "lixeira": { en: "trash", synonyms: ["delete", "bin", "garbage"], pt: "lixeira" },
    "lapis": { en: "pencil", synonyms: ["pen", "draw", "sketch"], pt: "lapis" },
    "pintura": { en: "painting", synonyms: ["art", "canvas", "oil painting"], pt: "pintura" },
    "quadro": { en: "painting", synonyms: ["frame", "artwork", "canvas"], pt: "quadro" },
    "estatua": { en: "statue", synonyms: ["sculpture", "marble", "monument"], pt: "estatua" },
    "escultura": { en: "sculpture", synonyms: ["statue", "bust", "carving"], pt: "escultura" },
    "retrato": { en: "portrait", synonyms: ["face", "headshot", "painting"], pt: "retrato" },
    "guerra": { en: "war", synonyms: ["battle", "army", "conflict"], pt: "guerra" },
    "roma": { en: "rome", synonyms: ["roman", "colosseum", "italy"], pt: "roma" },
    "egito": { en: "egypt", synonyms: ["pyramid", "pharaoh", "nile"], pt: "egito" },
    "grecia": { en: "greece", synonyms: ["greek", "athens", "temple"], pt: "grecia" },
    "brasil": { en: "brazil", synonyms: ["rio", "south america", "map"], pt: "brasil" },
    "europa": { en: "europe", synonyms: ["european", "continent", "map"], pt: "europa" },
    "america": { en: "america", synonyms: ["continent", "map", "americas"], pt: "america" },
    "cidade": { en: "city", synonyms: ["urban", "skyline", "street"], pt: "cidade" },
    "noite": { en: "night", synonyms: ["evening", "dark", "moonlight"], pt: "noite" },
    "transicao": { en: "whoosh transition", synonyms: ["whoosh", "swoosh", "swish"], pt: "transicao" },
    "impacto": { en: "impact hit", synonyms: ["hit", "boom", "slam"], pt: "impacto" },
    "mar": { en: "ocean", synonyms: ["sea", "waves", "coast"], pt: "mar" },
    "violino": { en: "violin", synonyms: ["strings", "bow", "fiddle"], pt: "violino" },
    "violoncelo": { en: "cello", synonyms: ["strings", "orchestra", "solo"], pt: "violoncelo" },
    "orgao": { en: "organ", synonyms: ["pipe organ", "cathedral", "keys"], pt: "orgao" },
    "flauta": { en: "flute", synonyms: ["woodwind", "recorder", "melody"], pt: "flauta" },
    "harpa": { en: "harp", synonyms: ["strings", "angelic", "plucked"], pt: "harpa" },
    "guitarra": { en: "guitar", synonyms: ["electric guitar", "acoustic guitar", "strings"], pt: "guitarra" },
    "tambor": { en: "drum", synonyms: ["drums", "percussion", "beat"], pt: "tambor" },
    "icone": { en: "icon", synonyms: ["symbol", "svg", "ui"], pt: "icone" },
    "logotipo": { en: "logo", synonyms: ["brand", "emblem", "mark"], pt: "logotipo" },
    "piano": { en: "piano", synonyms: ["grand piano", "keys", "melody"], pt: "piano" },
    "instrumental": { en: "instrumental", synonyms: ["no vocals", "background", "score"], pt: "instrumental" },
    "bateria": { en: "drums", synonyms: ["drum kit", "percussion", "beat"], pt: "bateria" },
    "baixo": { en: "bass", synonyms: ["bass guitar", "low end", "groove"], pt: "baixo" },
    "ambiente": { en: "ambient", synonyms: ["ambience", "atmosphere", "background"], pt: "ambiente" },
    "paisagem": { en: "landscape", synonyms: ["scenery", "nature", "panorama"], pt: "paisagem" },
    "espaco": { en: "space", synonyms: ["cosmos", "universe", "nasa"], pt: "espaco" },
    "natureza": { en: "nature", synonyms: ["outdoors", "forest", "wildlife"], pt: "natureza" },
    "igreja": { en: "church", synonyms: ["chapel", "cathedral", "parish"], pt: "igreja" },
    "catedral": { en: "cathedral", synonyms: ["church", "gothic", "chapel"], pt: "catedral" },
    "rain": { en: "rain", synonyms: ["drizzle", "storm"], pt: "chuva" },
    "forest": { en: "forest", synonyms: ["woods", "trees"], pt: "floresta" },
    "space": { en: "space", synonyms: ["cosmos", "galaxy"], pt: "espaco" },
    "nature": { en: "nature", synonyms: ["outdoors", "landscape"], pt: "natureza" },
    "city": { en: "city", synonyms: ["urban", "street"], pt: "cidade" },
    "landscape": { en: "landscape", synonyms: ["scenery", "nature"], pt: "paisagem" },
    "ocean": { en: "ocean", synonyms: ["sea", "waves"], pt: "mar" },
    "wind": { en: "wind", synonyms: ["breeze", "gust"], pt: "vento" },
    "fire": { en: "fire", synonyms: ["flames", "bonfire"], pt: "fogo" },
    "bell": { en: "bell", synonyms: ["chime", "ring"], pt: "sino" },
    "whoosh": { en: "whoosh", synonyms: ["swoosh", "transition"], pt: "transicao" },
    "paper": { en: "paper", synonyms: ["parchment", "sheet"], pt: "papel" },
    "map": { en: "map", synonyms: ["atlas", "cartography"], pt: "mapa" },
    "medieval": { en: "medieval", synonyms: ["middle ages", "historical"], pt: "medieval" }
  };

  // Backwards-compatible alias
  var NOUN_HINTS = {};
  Object.keys(CURATED_LEXICON).forEach(function (k) {
    NOUN_HINTS[k] = CURATED_LEXICON[k].en;
  });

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
    "funny": "funny",
    "humorous": "funny",
    "comical": "funny",
    "quirky": "funny",
    "playful": "funny",
    "bouncy": "funny",
    "bell": "sacred",
    "bells": "sacred"
  };

  var PT_SPECIAL_MORPH = {
    "papeis": "papel",
    "coracoes": "coracao",
    "passaros": "passaro",
    "nuvens": "nuvem",
    "arvores": "arvore",
    "flores": "flor",
    "luzes": "luz",
    "sons": "som",
    "mar": "mar",
    "mares": "mar",
    "cores": "cor",
    "trovoes": "trovao",
    "leoes": "leao",
    "avioes": "aviao",
    "trens": "trem",
    "homens": "homem",
    "cruzada": "cruzada",
    "engracada": "engracado",
    "engracadas": "engracado",
    "engracados": "engracado",
    "divertida": "divertido",
    "divertidas": "divertido",
    "divertidos": "divertido",
    "animada": "animado",
    "animadas": "animado",
    "animados": "animado",
    "comica": "comico",
    "comicas": "comico",
    "comicos": "comico",
    "romantica": "romantico",
    "romanticas": "romantico",
    "romanticos": "romantico",
    "corporativa": "corporativo",
    "corporativas": "corporativo",
    "corporativos": "corporativo",
    "epica": "epico",
    "epicas": "epico",
    "epicos": "epico",
    "sagrada": "sagrado",
    "sagradas": "sagrado",
    "sagrados": "sagrado",
    "calma": "calmo",
    "calmas": "calmo",
    "calmos": "calmo",
    "tristes": "triste",
    "alegres": "alegre",
    "felizes": "feliz",
    "musicas": "musica",
    "texturas": "textura",
    "pedras": "pedra",
    "madeiras": "madeira",
    "estrelas": "estrela",
    "borboletas": "borboleta",
    "ampulhetas": "ampulheta",
    "moedas": "moeda",
    "portas": "porta",
    "janelas": "janela",
    "ondas": "onda",
    "folhas": "folha",
    "velas": "vela",
    "sinos": "sino",
    "mapas": "mapa"
  };

  function normalizePtToken(word) {
    var w = normalizeText(word);
    if (!w) return "";
    if (PT_SPECIAL_MORPH[w]) return PT_SPECIAL_MORPH[w];
    if (w.length >= 5) {
      if (w.slice(-2) === "es" && (CURATED_LEXICON[w.slice(0, -2)] || MUSIC_GENRES[w.slice(0, -2)])) return w.slice(0, -2);
      if (w.slice(-1) === "s" && (CURATED_LEXICON[w.slice(0, -1)] || MUSIC_GENRES[w.slice(0, -1)])) return w.slice(0, -1);
      if (w.slice(-2) === "as") {
        var mas = w.slice(0, -2) + "o";
        if (CURATED_LEXICON[mas] || MUSIC_GENRES[mas]) return mas;
      }
      if (w.slice(-1) === "a") {
        var mo = w.slice(0, -1) + "o";
        if (CURATED_LEXICON[mo] || MUSIC_GENRES[mo]) return mo;
      }
    }
    return w;
  }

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
    Object.keys(CURATED_LEXICON).forEach(function (k) {
      pushWord(k);
      pushWord(CURATED_LEXICON[k].en);
    });
    Object.keys(MUSIC_GENRES).forEach(function (k) { pushWord(k); });
    Object.keys(EN_MOOD_BRIDGE).forEach(function (k) { pushWord(k); });
    ["whoosh", "swoosh", "cinematic", "gregorian", "lofi", "ambient", "underscore", "cathedral"].forEach(pushWord);
    return out;
  })();

  var VOCAB_SET = (function () {
    var s = {};
    for (var i = 0; i < VOCAB_LIST.length; i++) s[VOCAB_LIST[i]] = true;
    return s;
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
    var corrected = [];
    var corrections = [];
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      var morph = normalizePtToken(w);
      if (
        !w ||
        w.length < 5 || // palavra curta vira outra com 1 letra: "arma" -> "alma", "boom" -> "book"
        STOP_WORDS[w] ||
        VOCAB_SET[w] ||
        VOCAB_SET[morph] ||
        CURATED_LEXICON[w] ||
        CURATED_LEXICON[morph] ||
        MUSIC_GENRES[w] ||
        MUSIC_GENRES[morph]
      ) {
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

  function expandSentimentQuery(rawQuery, category, externalLexiconMap, opts) {
    var cat = String(category || "").trim();
    var isMusicContext = (cat === "music");
    var allowBpm = (!cat || cat === "ALL" || cat === "music");
    var extMap = (externalLexiconMap && typeof externalLexiconMap === "object") ? externalLexiconMap : null;
    var skipTypo = Boolean(opts && opts.skipTypoCorrection);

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
        apiMusicQuery: "",
        englishQuery: "",
        matchedFamilies: [],
        matchedConcepts: [],
        matchedGenres: [],
        translationSource: "",
        consensusSources: 0,
        bpmRange: null,
        compassHint: null
      };
    }

    var rawTerms = norm.split(" ").filter(function (w) { return w.length > 1; });
    var typoRes = skipTypo ? { corrected: rawTerms.slice(), corrections: [] } : correctTypos(rawTerms);
    var baseTerms = typoRes.corrected;
    var morphTerms = baseTerms.map(normalizePtToken);
    var normCorrected = baseTerms.join(" ");
    var normMorphed = morphTerms.join(" ");

    var matchedFamilies = [];
    var matchedFamIds = {};
    var matchedConcepts = [];
    var matchedGenres = [];
    var matchedGenreIds = {};
    var expSet = {};
    var expList = [];
    var enTerms = [];
    var enSet = {};
    var xSum = 0;
    var ySum = 0;
    var bpmMinSum = 0;
    var bpmMaxSum = 0;
    var translationSource = "";
    var consensusSources = 0;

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

    // 0. Disambiguated music genres (e.g. "rock" in Música -> rock music, genre 19)
    var genreEnTerms = [];
    var apiMusicQuery = "";
    if (isMusicContext || !cat || cat === "ALL") {
      for (var gi = 0; gi < baseTerms.length; gi++) {
        var gw = baseTerms[gi];
        var gmw = morphTerms[gi];
        var gObj = MUSIC_GENRES[gw] || MUSIC_GENRES[gmw];
        if (gObj && !matchedGenreIds[gObj.en]) {
          matchedGenreIds[gObj.en] = true;
          matchedGenres.push({
            id: gObj.en,
            en: gObj.en,
            musicDisambiguated: gObj.musicDisambiguated,
            incompetechGenres: gObj.incompetechGenres.slice(),
            bpm: gObj.bpm.slice(),
            polysemous: Boolean(gObj.polysemous)
          });
          genreEnTerms.push(gObj.en);
          if (isMusicContext && gObj.polysemous && !apiMusicQuery) {
            apiMusicQuery = gObj.musicDisambiguated;
          }
          for (var gs = 0; gs < gObj.synonyms.length; gs++) addExp(gObj.synonyms[gs]);
          if (allowBpm) {
            bpmMinSum += gObj.bpm[0];
            bpmMaxSum += gObj.bpm[1];
          }
        }
      }
    }

    // 1. Match conceptual bilingual editorial phrases (PT-BR <-> EN)
    var conceptEnTerms = [];
    var conceptEnSet = {};
    for (var cp = 0; cp < CONCEPT_PHRASES.length; cp++) {
      var cObj = CONCEPT_PHRASES[cp];
      var cHit = false;
      for (var m = 0; m < cObj.match.length; m++) {
        var mp = normalizeText(cObj.match[m]);
        if (hasWholeWordOrPhrase(norm, mp, rawTerms) ||
            hasWholeWordOrPhrase(normCorrected, mp, baseTerms) ||
            hasWholeWordOrPhrase(normMorphed, mp, morphTerms)) {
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

    // 2. Match curated concrete nouns (e.g. "papel" -> "paper", NOT "vintage retro"!)
    var nounEnTerms = [];
    var nounEnSet = {};
    var consensusEnTerms = [];
    for (var n = 0; n < baseTerms.length; n++) {
      var word = baseTerms[n];
      var mWord = morphTerms[n];
      if (STOP_WORDS[word] || STOP_WORDS[mWord]) continue;
      if (isMusicContext && (MUSIC_GENRES[word] || MUSIC_GENRES[mWord])) continue;

      var lexEntry = CURATED_LEXICON[word] || CURATED_LEXICON[mWord];
      if (lexEntry) {
        if (!nounEnSet[lexEntry.en]) { nounEnSet[lexEntry.en] = true; nounEnTerms.push(lexEntry.en); }
        addExp(lexEntry.en);
        for (var ls = 0; ls < lexEntry.synonyms.length; ls++) addExp(lexEntry.synonyms[ls]);
        if (!translationSource) translationSource = "lexicon";
      } else if (extMap && (extMap[word] || extMap[mWord])) {
        var ceEntry = extMap[word] || extMap[mWord];
        if (ceEntry && ceEntry.en) {
          consensusEnTerms.push(ceEntry.en);
          addExp(ceEntry.en);
          if (Array.isArray(ceEntry.synonyms)) {
            for (var es = 0; es < ceEntry.synonyms.length; es++) addExp(ceEntry.synonyms[es]);
          }
          translationSource = "consensus";
          consensusSources = Math.max(consensusSources, Number(ceEntry.sourcesAgreed || 1));
        }
      }
    }

    // 3. Match sentiment families (with PT-BR gender/plural morphology + EN reverse bridge)
    // Skip mood-family matching for pure concrete lexicon noun queries in visual/texture categories
    var pureConcreteVisual = (
      (cat === "texture" || cat === "image" || cat === "icon" || cat === "logo" || cat === "maps") &&
      nounEnTerms.length > 0 &&
      matchedConcepts.length === 0
    );
    if (!pureConcreteVisual) {
      for (var i = 0; i < SENTIMENT_FAMILIES.length; i++) {
        var fam = SENTIMENT_FAMILIES[i];
        if (matchedFamIds[fam.id]) continue;
        var hit = false;
        var allTerms = fam.termsPt.concat(fam.termsEn);
        for (var t = 0; t < allTerms.length; t++) {
          var ft = normalizeText(allTerms[t]);
          if (hasWholeWordOrPhrase(norm, ft, rawTerms) ||
              hasWholeWordOrPhrase(normCorrected, ft, baseTerms) ||
              hasWholeWordOrPhrase(normMorphed, ft, morphTerms)) {
            hit = true;
            break;
          }
        }
        if (!hit) {
          for (var eb = 0; eb < baseTerms.length; eb++) {
            if (EN_MOOD_BRIDGE[baseTerms[eb]] === fam.id || EN_MOOD_BRIDGE[morphTerms[eb]] === fam.id) { hit = true; break; }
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
          for (var k = 0; k < fam.termsEn.length && k < 6; k++) {
            addExp(fam.termsEn[k]);
            if (k < 2) addEn(fam.termsEn[k]);
          }
          for (var p = 0; p < fam.termsPt.length && p < 3; p++) {
            addExp(fam.termsPt[p]);
          }
        }
      }
    }

    // 4. Keep unmatched words when nothing else matched
    if (genreEnTerms.length === 0 && nounEnTerms.length === 0 && consensusEnTerms.length === 0 && matchedFamilies.length === 0 && matchedConcepts.length === 0) {
      for (var u = 0; u < baseTerms.length; u++) {
        var uw = baseTerms[u];
        if (!STOP_WORDS[uw] && uw.length >= 3) {
          if (!nounEnSet[uw]) { nounEnSet[uw] = true; nounEnTerms.push(uw); }
        }
      }
    }

    var combinedEn = [];
    var cSeen = {};
    genreEnTerms.concat(nounEnTerms).concat(consensusEnTerms).concat(conceptEnTerms).concat(enTerms).forEach(function (term) {
      var nt = normalizeText(term);
      if (!nt || cSeen[nt] || STOP_WORDS[nt]) return;
      cSeen[nt] = true;
      combinedEn.push(term);
    });

    // Short, high-recall API searchQuery (max 2 terms) with strict precedence:
    // genres (when music) > curated lexicon nouns > consensus dictionary > concept phrases > mood families
    var searchCandidates = [];
    var sqSeen = {};
    function pushSq(term) {
      var nt = normalizeText(term);
      if (!nt || sqSeen[nt] || STOP_WORDS[nt] || searchCandidates.length >= 2) return;
      sqSeen[nt] = true;
      searchCandidates.push(term);
    }
    if (isMusicContext && genreEnTerms.length > 0) pushSq(genreEnTerms[0]);
    for (var ni = 0; ni < nounEnTerms.length; ni++) pushSq(nounEnTerms[ni]);
    for (var ci2 = 0; ci2 < consensusEnTerms.length; ci2++) pushSq(consensusEnTerms[ci2]);
    if (searchCandidates.length === 0 && genreEnTerms.length > 0) pushSq(genreEnTerms[0]);
    if (searchCandidates.length === 0 && conceptEnTerms.length > 0) pushSq(conceptEnTerms[0]);
    if (searchCandidates.length === 0 && enTerms.length > 0) pushSq(enTerms[0]);
    var searchQuery = searchCandidates.join(" ").trim() || normCorrected || norm;

    var bpmCount = matchedFamilies.length + (allowBpm ? matchedGenres.length : 0);
    var famCount = matchedFamilies.length;
    return {
      raw: String(rawQuery || "").trim(),
      normalized: normCorrected || norm,
      baseTerms: baseTerms,
      correctedTerms: baseTerms,
      corrections: typoRes.corrections,
      expandedTerms: expList.slice(0, 12),
      searchQuery: searchQuery,
      apiMusicQuery: apiMusicQuery || (isMusicContext ? searchQuery : ""),
      englishQuery: combinedEn.slice(0, 3).join(" ").trim() || normCorrected || norm,
      matchedFamilies: matchedFamilies,
      matchedConcepts: matchedConcepts,
      matchedGenres: matchedGenres,
      translationSource: translationSource,
      consensusSources: consensusSources,
      bpmRange: (allowBpm && bpmCount > 0)
        ? [Math.round(bpmMinSum / bpmCount), Math.round(bpmMaxSum / bpmCount)]
        : null,
      compassHint: famCount > 0
        ? { x: Math.round((xSum / famCount) * 100) / 100, y: Math.round((ySum / famCount) * 100) / 100 }
        : null
    };
  }

  function describeCompassZone(x, y) {
    var nx = Math.max(-1, Math.min(1, Number(x) || 0));
    var ny = Math.max(-1, Math.min(1, Number(y) || 0));
    var energy = ny > 0.35 ? "Energia Alta" : (ny < -0.35 ? "Energia Calma" : "Energia Média");
    var mood = nx > 0.3 ? "Clima Positivo" : (nx < -0.3 ? "Clima Tenso/Sombrio" : "Clima Neutro");

    if (nx >= 0.3 && ny >= 0.35) return { label: "Alegre & Animado", query: "engracada alegre", energy: energy, mood: mood };
    if (nx >= 0.3 && ny <= -0.35) return { label: "Calmo & Acolhedor", query: "calmo paz", energy: energy, mood: mood };
    if (nx <= -0.3 && ny >= 0.35) return { label: "Tenso & Ação", query: "tensao suspense", energy: energy, mood: mood };
    if (nx <= -0.3 && ny <= -0.35) return { label: "Triste & Melancólico", query: "triste melancolico", energy: energy, mood: mood };
    if (ny >= 0.45) return { label: "Épico & Intenso", query: "epico cinema", energy: energy, mood: mood };
    if (ny <= -0.45) return { label: "Suave & Contemplativo", query: "calmo ambient", energy: energy, mood: mood };
    if (nx >= 0.35) return { label: "Positivo & Inspirador", query: "alegre inspirador", energy: energy, mood: mood };
    if (nx <= -0.35) return { label: "Misterioso & Sombrio", query: "misterio sombrio", energy: energy, mood: mood };
    return { label: "Equilibrado & Narrativo", query: "documentario", energy: energy, mood: mood };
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

    var exp = expandSentimentQuery(trimmed, category);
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
    var rawTitle = String(asset.title || "");
    var titleNorm = normalizeText(rawTitle);
    var titleTokens = titleNorm ? titleNorm.split(" ") : [];
    var hay = normalizeText([
      rawTitle,
      asset.author,
      asset.sourceName,
      (asset.tags || []).join(" "),
      (asset.moods || []).join(" "),
      asset.description,
      asset.era,
      asset.instrument
    ].join(" "));
    var hayTokens = hay ? hay.split(" ") : [];

    if (expandedQuery && expandedQuery.baseTerms && expandedQuery.baseTerms.length > 0) {
      var titleDirectHits = 0;
      var metaDirectHits = 0;
      var synHits = 0;
      for (var i = 0; i < expandedQuery.baseTerms.length; i++) {
        var bt = expandedQuery.baseTerms[i];
        if (!bt || STOP_WORDS[bt] === true) continue; // "de", "para" não provam nada
        var isPhrase = bt.indexOf(" ") !== -1;
        var inTitleExact = isPhrase ? hasWholeWordOrPhrase(titleNorm, bt, titleTokens) : (titleTokens.indexOf(bt) !== -1);
        var inHayExact = isPhrase ? hasWholeWordOrPhrase(hay, bt, hayTokens) : (hayTokens.indexOf(bt) !== -1);
        if (inTitleExact) titleDirectHits++;
        else if (inHayExact) metaDirectHits++;
        else if (bt.length >= 5 && hasWholeWordOrPhrase(hay, bt, hayTokens)) synHits++;
      }
      for (var j = 0; j < expandedQuery.expandedTerms.length; j++) {
        var nt = normalizeText(expandedQuery.expandedTerms[j]);
        if (!nt) continue;
        var ntPhrase = nt.indexOf(" ") !== -1;
        var ntHit = ntPhrase ? hasWholeWordOrPhrase(hay, nt, hayTokens) : (hayTokens.indexOf(nt) !== -1);
        if (ntHit) synHits++;
      }
      score += titleDirectHits * 24 + metaDirectHits * 12 + Math.min(20, synHits * 5);
    }

    // Penalize noisy archival/vinyl scan filenames outside historical/maps
    if (f.category !== "historical" && f.category !== "maps") {
      if (/\b(side-[ab]|single|vinyl|record label|7-inch|45 rpm|djvu|scan page)\b/i.test(rawTitle + " " + (asset.tags || []).join(" ")) ||
          /\.(tiff?|pdf|djvu)(\?|$)/i.test(rawTitle) ||
          rawTitle.length > 72) {
        score -= 18;
      }
    }
    if ((!f.category || f.category === "ALL") && asset.sourceId === "wikimedia") {
      score -= 8;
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
    MUSIC_GENRES: MUSIC_GENRES,
    CURATED_LEXICON: CURATED_LEXICON,
    CONCEPT_PHRASES: CONCEPT_PHRASES,
    STOP_WORDS: STOP_WORDS,
    normalizeText: normalizeText,
    normalizePtToken: normalizePtToken,
    hasWholeWordOrPhrase: hasWholeWordOrPhrase,
    correctTypos: correctTypos,
    suggestAsYouType: suggestAsYouType,
    expandSentimentQuery: expandSentimentQuery,
    describeCompassZone: describeCompassZone,
    inferMoodCoords: inferMoodCoords,
    classifyLicense: classifyLicense,
    formatAttribution: formatAttribution,
    compileProjectCredits: compileProjectCredits,
    scoreAsset: scoreAsset,
    separateByLicenseTier: separateByLicenseTier
  };
});
