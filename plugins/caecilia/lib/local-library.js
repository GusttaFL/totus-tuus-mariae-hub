"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var crypto = require("crypto");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));
var sourceSec = require("./source-security");
var geminiModel = require("./gemini-model");
var localSearch = require("./local-search");
var audioAnalyzer = require("./audio-analyzer");
var soundRecognizer = require("./sound-recognizer");
var guard = require("./local-guard");
var sentiment = require("../client/shared/sentiment-engine");

var AUDIO_EXTS = { ".mp3": true, ".wav": true, ".ogg": true, ".flac": true, ".m4a": true, ".aac": true };
var VIDEO_EXTS = { ".mp4": true, ".webm": true, ".mov": true, ".avi": true, ".mkv": true };
var IMAGE_EXTS = { ".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".gif": true, ".svg": true };

// Regras de classificação enviadas à IA (Gemini e pacote para o chat): as duas usam o mesmo texto
var AI_RULES_PT = [
  "Regras:",
  "- Julgue cada arquivo pelo que ele É. Use fileName, folder, artist, genre, sizeKb e seu conhecimento da obra (jogo, filme, anime, artista). Não use a mesma resposta para todos.",
  "- audio (quando vier) foi medido no arquivo de verdade: confie nele para duração, energia, ritmo e tipo de som (seco, grave, cresce, ruído). O nome decide a origem e o que é. Se o nome não diz nada, descreva só o que o audio mostra (ex.: 'impacto grave', 'whoosh curto') com confidence até 0.6.",
  "- heard (quando vier) é o que um modelo OUVIU no arquivo, com a certeza em %. Acima de 50% vale muito; abaixo de 25% é só pista. 'Music' e 'Sound effect' sozinhos não dizem o que é o som, e som curto marcado como 'Music' continua sendo sfx.",
  "- compass.y (calmo a agitado) deve seguir audio.energy quando ele existir.",
  "- category: som curto isolado = sfx; som contínuo de lugar/natureza = ambience; só faixa musical = music. currentCategory é um palpite automático e pode estar errado.",
  "- Título com palavra enganosa não define a categoria: 'Genshin Impact' é um jogo, não um impacto; 'Soul' pode ser o filme.",
  "- tags: 4 a 8, específicas, metade em PT-BR e metade em EN: o que se ouve/vê (ex.: 'trovão', 'thunder'), instrumento, origem, uso na edição. PROIBIDO tag genérica: música, music, sfx, áudio, efeito sonoro, edição, fundo, background, trilha, versátil.",
  "- moods: 1 a 3 desta lista, só os que forem claros: alegre, engraçado, calmo, triste, emocionante, inspirador, épico, tenso, assustador, sombrio, misterioso, romântico, nostálgico, energético, agressivo, sagrado, neutro.",
  "- bpm: use audio.bpm se for maior que 0; senão só se você conhecer a faixa; senão 0. Nunca invente.",
  "- confidence: 0 a 1. Nome que não diz nada (ex.: '(45).mp3') e sem audio nem heard = abaixo de 0.4, com tags e moods vazios.",
  "- summaryPtBr: 1 frase curta e concreta sobre este arquivo."
];
// Suba quando a análise melhorar: o que foi feito com regra antiga volta a contar como "falta analisar"
var AI_RULES_VERSION = 2;
var AI_MIN_CONFIDENCE = 0.4;
var AI_BATCH_SIZE = 40; // lote grande faz a IA repetir respostas

var SKIP_DIRS = {
  "node_modules": true,
  ".git": true,
  "$recycle.bin": true,
  "system volume information": true,
  "__pycache__": true
};

var MAX_SCAN_DEPTH = 6;
var MAX_SCAN_FILES = 10000;
var MAX_MCP_BATCH = 2000;
var MCP_HEARTBEAT_FRESH_MS = 15000;

function isSupportedExt(ext) {
  var e = String(ext || "").toLowerCase();
  return Boolean(AUDIO_EXTS[e] || VIDEO_EXTS[e] || IMAGE_EXTS[e]);
}

function mediaKindFromExt(ext) {
  var e = String(ext || "").toLowerCase();
  if (AUDIO_EXTS[e]) return "audio";
  if (VIDEO_EXTS[e]) return "video";
  if (e === ".svg") return "icon";
  return "image";
}

function decodeSynchsafeInt(buf, offset) {
  return ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f);
}

function decodeId3Text(payload) {
  if (!payload || payload.length < 2) return "";
  var enc = payload[0];
  var body = payload.slice(1);
  var str = "";
  try {
    if (enc === 1 || enc === 2) {
      // UTF-16 with or without BOM
      if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
        str = body.slice(2).toString("utf16le");
      } else if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
        var swapped = Buffer.alloc(body.length - 2);
        for (var s = 2; s + 1 < body.length; s += 2) {
          swapped[s - 2] = body[s + 1];
          swapped[s - 1] = body[s];
        }
        str = swapped.toString("utf16le");
      } else {
        str = body.toString("utf16le");
      }
    } else if (enc === 3) {
      str = body.toString("utf8");
    } else {
      str = body.toString("latin1");
    }
  } catch (_e) {
    str = "";
  }
  return str.replace(/\0/g, "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120);
}

function readBasicAudioMeta(filePath) {
  var meta = { title: "", artist: "", genre: "", bpm: 0 };
  var ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext !== ".mp3") return meta;

  var chk = coreSec.validateLocalFilePath(filePath);
  if (!chk.ok || chk.size < 16) return meta;

  var fd = null;
  try {
    fd = fs.openSync(chk.path, "r");
    var readLen = Math.min(16384, chk.size);
    var buf = Buffer.alloc(readLen);
    var bytesRead = fs.readSync(fd, buf, 0, readLen, 0);
    if (bytesRead < 16) return meta;
    if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return meta; // "ID3"

    var majorVer = buf[3];
    if (majorVer !== 3 && majorVer !== 4) return meta;
    var tagSize = decodeSynchsafeInt(buf, 6);
    var limit = Math.min(bytesRead, 10 + Math.max(0, tagSize));
    var pos = 10;

    while (pos + 10 <= limit) {
      var frameId = buf.slice(pos, pos + 4).toString("ascii");
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      var frameSize = majorVer === 4 ? decodeSynchsafeInt(buf, pos + 4) : buf.readUInt32BE(pos + 4);
      if (frameSize <= 0 || frameSize > 8192 || pos + 10 + frameSize > bytesRead) break;
      var payload = buf.slice(pos + 10, pos + 10 + frameSize);
      if (frameId === "TIT2") meta.title = decodeId3Text(payload);
      else if (frameId === "TPE1") meta.artist = decodeId3Text(payload);
      else if (frameId === "TCON") meta.genre = decodeId3Text(payload);
      else if (frameId === "TBPM") {
        var bVal = parseInt(decodeId3Text(payload), 10);
        if (isFinite(bVal) && bVal >= 30 && bVal <= 260) meta.bpm = bVal;
      }
      pos += 10 + frameSize;
    }
  } catch (_e) {
    // Corrupt ID3 tags never abort folder scanning
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (_c) {}
    }
  }
  return meta;
}

function inferLocalCategory(relPath, fileName, ext, sizeBytes, id3Genre) {
  var e = String(ext || "").toLowerCase();
  var hint = sentiment.normalizeText([relPath, fileName, id3Genre].join(" "));

  if (AUDIO_EXTS[e]) {
    if (/\b(sound effects?|sfx|foley|efeito|efeitos|whoosh|riser|boom|hit|click|ui)\b/.test(hint)) return "sfx";
    if (/\b(ambiente|ambience|ambient|rain|chuva|forest|floresta|nature|natureza|wind|vento|ocean|mar|roomtone)\b/.test(hint)) return "ambience";
    if (/\b(musica|musicas|music|beat|trilha|song|ost|instrumental|piano|rock|jazz|lofi)\b/.test(hint)) return "music";
    if (Number(sizeBytes) > 0 && Number(sizeBytes) < 350 * 1024) return "sfx";
    return "music";
  }

  if (VIDEO_EXTS[e]) {
    if (/\b(historico|historical|archive|arquivo)\b/.test(hint)) return "historical";
    return "video";
  }

  if (IMAGE_EXTS[e]) {
    if (/\b(logo|logos|marca|brand)\b/.test(hint)) return "logo";
    if (/\b(emoji|emojis|icon|icons|icone|icones|ui)\b/.test(hint) || e === ".svg") return "icon";
    if (/\b(textura|texturas|texture|overlay|grain|grao|papel|paper|grunge|pergaminho)\b/.test(hint)) return "texture";
    if (/\b(mapa|mapas|map|maps|cartografia)\b/.test(hint)) return "maps";
    if (/\b(historico|historical|vintage|medieval|gravura|engraving|museu)\b/.test(hint)) return "historical";
    return "image";
  }

  return "image";
}

function makeLocalItemId(filePath) {
  var norm = String(filePath || "").replace(/\\/g, "/").toLowerCase();
  return "loc-" + crypto.createHash("sha256").update(norm).digest("hex").slice(0, 14);
}

function enrichLocalItemOffline(item) {
  var seedText = [item.title, item.folderGroup, item.author, (item.tags || []).join(" ")].join(" ");
  var exp = sentiment.expandSentimentQuery(seedText, item.category, null, { skipTypoCorrection: true });
  var tagSet = {};
  var tags = [];
  function pushTag(t) {
    var s = String(t || "").trim().slice(0, 32);
    var nt = sentiment.normalizeText(s);
    if (!nt || nt.length < 2 || tagSet[nt] || tags.length >= 12) return;
    tagSet[nt] = true;
    tags.push(s);
  }
  (item.tags || []).forEach(pushTag);
  if (item.folderGroup && item.folderGroup !== "(raiz)") pushTag(item.folderGroup);
  (exp.expandedTerms || []).slice(0, 6).forEach(pushTag);

  var moods = (exp.matchedFamilies || []).map(function (f) { return f.id; }).slice(0, 4);
  if (Array.isArray(item.moods) && item.moods.length) {
    moods = item.moods.slice(0, 6);
  }

  return Object.assign({}, item, {
    tags: tags,
    moods: moods,
    moodCoords: exp.compassHint || item.moodCoords || { x: 0, y: 0 },
    bpm: item.bpm || (exp.bpmRange ? Math.round((exp.bpmRange[0] + exp.bpmRange[1]) / 2) : 0)
  });
}

function buildLocalItem(rootDir, filePath, st) {
  var name = path.basename(filePath);
  var ext = path.extname(name).toLowerCase();
  var relPath = rootDir ? path.relative(rootDir, filePath).replace(/\\/g, "/") : name;
  var segs = relPath.split("/");
  var id3 = AUDIO_EXTS[ext] ? readBasicAudioMeta(filePath) : { title: "", artist: "", genre: "", bpm: 0 };
  var baseTitle = id3.title || path.basename(name, ext).replace(/[_]+/g, " ").trim() || name;
  return enrichLocalItemOffline({
    id: makeLocalItemId(filePath),
    folderRoot: rootDir || "",
    filePath: filePath,
    relPath: relPath,
    folderGroup: rootDir ? (segs.length > 1 ? segs[0] : "(raiz)") : "(avulso)",
    fileName: name,
    ext: ext,
    title: baseTitle.slice(0, 120),
    author: (id3.artist || "Meu PC").slice(0, 80),
    category: inferLocalCategory(relPath, name, ext, st.size, id3.genre),
    mediaKind: mediaKindFromExt(ext),
    sizeBytes: st.size,
    mtimeMs: st.mtimeMs,
    bpm: id3.bpm || 0,
    tags: id3.genre ? [id3.genre] : [],
    moods: [],
    moodCoords: { x: 0, y: 0 },
    isSvg: ext === ".svg",
    aiAnalyzed: false,
    aiSummary: ""
  });
}

function scanLocalFolder(folderPath, opts) {
  var o = opts || {};
  var maxDepth = Math.max(1, Math.min(10, Number(o.maxDepth) || MAX_SCAN_DEPTH));
  var maxFiles = Math.max(1, Math.min(MAX_SCAN_FILES, Number(o.maxFiles) || MAX_SCAN_FILES));

  var folderCheck = coreSec.validateCommonPath(folderPath);
  if (!folderCheck.ok) {
    return { ok: false, error: "Pasta inválida: " + folderCheck.error };
  }
  var rootDir = folderCheck.path;
  if (!fs.existsSync(rootDir)) {
    return { ok: false, error: "Pasta não encontrada." };
  }
  var rootStat;
  try {
    rootStat = fs.lstatSync(rootDir);
  } catch (_e) {
    return { ok: false, error: "Não foi possível ler a pasta." };
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return { ok: false, error: "Selecione uma pasta local regular (não symlink/arquivo)." };
  }

  var items = [];
  var categoryCounts = {};
  var folderGroups = {};
  var discardedCount = 0;
  var discardedByExt = {};
  var discardedSamples = [];
  var truncated = false;

  function walk(currentDir, depth) {
    if (truncated || depth > maxDepth) return;
    var entries;
    try {
      entries = fs.readdirSync(currentDir);
    } catch (_re) {
      return;
    }
    for (var i = 0; i < entries.length; i++) {
      if (truncated) return;
      var name = entries[i];
      if (!name || name === "." || name === "..") continue;
      var fullPath = path.join(currentDir, name);
      var st;
      try {
        st = fs.lstatSync(fullPath);
      } catch (_se) {
        continue;
      }
      if (st.isSymbolicLink()) continue; // Never follow symlinks / junctions

      if (st.isDirectory()) {
        if (SKIP_DIRS[name.toLowerCase()]) continue;
        walk(fullPath, depth + 1);
        continue;
      }
      if (!st.isFile()) continue;

      var ext = path.extname(name).toLowerCase();
      var relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      if (!isSupportedExt(ext)) {
        discardedCount++;
        var extKey = ext || "(sem ext)";
        discardedByExt[extKey] = (discardedByExt[extKey] || 0) + 1;
        if (discardedSamples.length < 20) discardedSamples.push(relPath);
        continue;
      }

      if (items.length >= maxFiles) {
        truncated = true;
        return;
      }

      var fileChk = coreSec.validateLocalFilePath(fullPath);
      if (!fileChk.ok) continue;

      var enriched = buildLocalItem(rootDir, fileChk.path, st);
      items.push(enriched);
      categoryCounts[enriched.category] = (categoryCounts[enriched.category] || 0) + 1;
      folderGroups[enriched.folderGroup] = (folderGroups[enriched.folderGroup] || 0) + 1;
    }
  }

  walk(rootDir, 0);

  return {
    ok: true,
    folderPath: rootDir,
    items: items,
    categoryCounts: categoryCounts,
    folderGroups: folderGroups,
    acceptedCount: items.length,
    discardedCount: discardedCount,
    discardedByExt: discardedByExt,
    discardedSamples: discardedSamples,
    truncated: truncated
  };
}

function scanLocalFolderAsync(folderPath, opts) {
  var o = opts || {};
  var maxDepth = Math.max(1, Math.min(10, Number(o.maxDepth) || MAX_SCAN_DEPTH));
  var maxFiles = Math.max(1, Math.min(MAX_SCAN_FILES, Number(o.maxFiles) || MAX_SCAN_FILES));
  var abortRef = (o.abortRef && typeof o.abortRef === "object") ? o.abortRef : null;
  var onProgress = typeof o.onProgress === "function" ? o.onProgress : null;

  var folderCheck = coreSec.validateCommonPath(folderPath);
  if (!folderCheck.ok) {
    return Promise.resolve({ ok: false, error: "Pasta inválida: " + folderCheck.error });
  }
  var rootDir = folderCheck.path;
  if (!fs.existsSync(rootDir)) {
    return Promise.resolve({ ok: false, error: "Pasta não encontrada." });
  }
  var rootStat;
  try {
    rootStat = fs.lstatSync(rootDir);
  } catch (_e) {
    return Promise.resolve({ ok: false, error: "Não foi possível ler a pasta." });
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return Promise.resolve({ ok: false, error: "Selecione uma pasta local regular (não symlink/arquivo)." });
  }

  return new Promise(function (resolve) {
    var items = [];
    var categoryCounts = {};
    var folderGroups = {};
    var discardedCount = 0;
    var discardedByExt = {};
    var discardedSamples = [];
    var truncated = false;
    var scannedCount = 0;
    var lastProgTs = 0;

    var dirStack = [{ dir: rootDir, depth: 0, entries: null, idx: 0 }];

    function emitProgress(force, currentDir) {
      if (!onProgress) return;
      var now = Date.now();
      if (!force && now - lastProgTs < 80) return;
      lastProgTs = now;
      try {
        onProgress({
          scanned: scannedCount,
          accepted: items.length,
          discarded: discardedCount,
          currentFolder: currentDir ? path.basename(currentDir) : ""
        });
      } catch (_p) {}
    }

    function step() {
      if (abortRef && abortRef.aborted) {
        return resolve({ ok: false, aborted: true, error: "Varredura cancelada." });
      }
      var sliceStart = Date.now();
      var processed = 0;

      while (dirStack.length > 0 && !truncated) {
        if (abortRef && abortRef.aborted) {
          return resolve({ ok: false, aborted: true, error: "Varredura cancelada." });
        }
        var top = dirStack[dirStack.length - 1];
        if (top.entries === null) {
          try {
            top.entries = fs.readdirSync(top.dir);
          } catch (_re) {
            dirStack.pop();
            continue;
          }
        }
        if (top.idx >= top.entries.length) {
          dirStack.pop();
          continue;
        }
        var name = top.entries[top.idx++];
        if (!name || name === "." || name === "..") continue;

        var fullPath = path.join(top.dir, name);
        var st;
        try {
          st = fs.lstatSync(fullPath);
        } catch (_se) {
          continue;
        }
        if (st.isSymbolicLink()) continue;

        if (st.isDirectory()) {
          if (top.depth < maxDepth && !SKIP_DIRS[name.toLowerCase()]) {
            dirStack.push({ dir: fullPath, depth: top.depth + 1, entries: null, idx: 0 });
          }
        } else if (st.isFile()) {
          scannedCount++;
          var ext = path.extname(name).toLowerCase();
          var relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
          if (!isSupportedExt(ext)) {
            discardedCount++;
            var extKey = ext || "(sem ext)";
            discardedByExt[extKey] = (discardedByExt[extKey] || 0) + 1;
            if (discardedSamples.length < 20) discardedSamples.push(relPath);
          } else if (items.length >= maxFiles) {
            truncated = true;
            break;
          } else {
            var fileChk = coreSec.validateLocalFilePath(fullPath);
            if (fileChk.ok) {
              var enriched = buildLocalItem(rootDir, fileChk.path, st);
              items.push(enriched);
              categoryCounts[enriched.category] = (categoryCounts[enriched.category] || 0) + 1;
              folderGroups[enriched.folderGroup] = (folderGroups[enriched.folderGroup] || 0) + 1;
            }
          }
        }

        processed++;
        if (processed >= 20 || (Date.now() - sliceStart) >= 12) {
          emitProgress(false, top.dir);
          setTimeout(step, 0);
          return;
        }
      }

      emitProgress(true, rootDir);
      resolve({
        ok: true,
        folderPath: rootDir,
        items: items,
        categoryCounts: categoryCounts,
        folderGroups: folderGroups,
        acceptedCount: items.length,
        discardedCount: discardedCount,
        discardedByExt: discardedByExt,
        discardedSamples: discardedSamples,
        truncated: truncated
      });
    }

    step();
  });
}

function indexLocalFilesList(filePaths) {
  var list = Array.isArray(filePaths) ? filePaths : [];
  var items = [];
  var discardedCount = 0;
  var discardedByExt = {};
  var discardedSamples = [];

  for (var i = 0; i < list.length && items.length < MAX_SCAN_FILES; i++) {
    var rawPath = String(list[i] || "").trim();
    if (!rawPath) continue;
    var chk = coreSec.validateLocalFilePath(rawPath);
    if (!chk.ok) {
      discardedCount++;
      var badExt = path.extname(rawPath).toLowerCase() || "(inválido)";
      discardedByExt[badExt] = (discardedByExt[badExt] || 0) + 1;
      if (discardedSamples.length < 20) discardedSamples.push(path.basename(rawPath));
      continue;
    }
    var st;
    try {
      st = fs.lstatSync(chk.path);
    } catch (_e) {
      discardedCount++;
      continue;
    }
    if (!st.isFile() || st.isSymbolicLink()) {
      discardedCount++;
      continue;
    }
    var name = path.basename(chk.path);
    var ext = path.extname(name).toLowerCase();
    if (!isSupportedExt(ext)) {
      discardedCount++;
      var extKey = ext || "(sem ext)";
      discardedByExt[extKey] = (discardedByExt[extKey] || 0) + 1;
      if (discardedSamples.length < 20) discardedSamples.push(name);
      continue;
    }
    items.push(buildLocalItem("", chk.path, st));
  }

  return {
    ok: true,
    items: items,
    acceptedCount: items.length,
    discardedCount: discardedCount,
    discardedByExt: discardedByExt,
    discardedSamples: discardedSamples
  };
}

function usableAudio(it) {
  return it && it.audio && !it.audio.failed ? it.audio : null;
}

// Nunca analisado, ou analisado com regra antiga (só pelo nome). O que a pessoa corrigiu está pronto
function needsAi(it) {
  return Boolean(it && !it.tagsEdited && (!it.aiAnalyzed || it.aiV !== AI_RULES_VERSION));
}

function filterItemsForAiScope(items, scope) {
  var list = Array.isArray(items) ? items : [];
  var mode = String(scope || "all").trim();
  if (mode === "todo") return list.filter(needsAi);
  if (mode.indexOf("cat:") === 0) {
    var wanted = mode.slice(4);
    return list.filter(function (it) { return it && localSearch.categoryOf(it) === wanted; });
  }
  if (mode.indexOf("id:") === 0) {
    var wantedId = mode.slice(3);
    return list.filter(function (it) { return it && String(it.id) === wantedId; });
  }
  if (mode === "pending_all") {
    return list.filter(function (it) { return it && !it.aiAnalyzed; });
  }
  if (mode === "pending_audio") {
    return list.filter(function (it) { return it && it.mediaKind === "audio" && !it.aiAnalyzed; });
  }
  if (mode === "all_audio") {
    return list.filter(function (it) { return it && it.mediaKind === "audio"; });
  }
  return list.slice();
}

function getLocalMcpStatus(store, opts) {
  var o = opts || {};
  var lib = (store && typeof store.getLocalLibrary === "function") ? store.getLocalLibrary() : { items: [] };
  var items = Array.isArray(lib.items) ? lib.items : [];
  var audioCount = 0;
  var aiAnalyzedCount = 0;
  var pendingAudioCount = 0;
  var pendingAllCount = 0;
  var todoCount = 0;
  var oldAiCount = 0;
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it) continue;
    if (needsAi(it)) {
      todoCount++;
      if (it.aiAnalyzed) oldAiCount++;
    }
    if (it.aiAnalyzed) aiAnalyzedCount++;
    else pendingAllCount++;
    if (it.mediaKind === "audio") {
      audioCount++;
      if (!it.aiAnalyzed) pendingAudioCount++;
    }
  }

  var hasRequestFile = false;
  var hasResponseFile = false;
  var responseUpdatedAt = "";
  var responseMtimeMs = 0;
  if (store && store.mcpDir) {
    var mcpChk = coreSec.validateCommonPath(store.mcpDir);
    if (mcpChk.ok) {
      var reqP = path.join(mcpChk.path, "caecilia-local-mcp-request.json");
      var respP = path.join(mcpChk.path, "caecilia-local-mcp-response.json");
      try { hasRequestFile = fs.existsSync(reqP); } catch (_r1) {}
      try {
        if (fs.existsSync(respP)) {
          var rst = fs.statSync(respP);
          hasResponseFile = true;
          responseMtimeMs = Number(rst.mtimeMs || 0);
          responseUpdatedAt = rst.mtime.toISOString();
        }
      } catch (_r2) {}
    }
  }

  // Read-only heartbeat check against documented Premiere Super MCP runtime files
  var workspaceDir = String(o.workspaceDir || process.env.PREMIERE_SUPER_WORKSPACE || path.join(os.homedir(), "Documents", "PremiereSuperMCP"));
  var bridgeInstalled = false;
  var bridgeTempDir = String(o.bridgeTempDir || process.env.PREMIERE_TEMP_DIR || path.join(os.tmpdir(), "premiere-mcp-bridge"));
  try {
    var wsChk = coreSec.validateCommonPath(workspaceDir);
    if (wsChk.ok && fs.existsSync(wsChk.path)) {
      bridgeInstalled = true;
      var cfgPath = path.join(wsChk.path, ".runtime", "bridge-config.json");
      if (!o.bridgeTempDir && fs.existsSync(cfgPath)) {
        var bCfg = guard.readJsonFile(cfgPath, 1048576);
        if (bCfg && typeof bCfg.cepTempDir === "string" && bCfg.cepTempDir.trim()) {
          var tmpChk = coreSec.validateCommonPath(bCfg.cepTempDir.trim());
          if (tmpChk.ok) bridgeTempDir = tmpChk.path;
        }
      }
    }
  } catch (_wsErr) {}

  var bridgeConnected = false;
  var bridgeState = bridgeInstalled ? "stopped" : "missing";
  var bridgeHeartbeatAgeMs = -1;
  try {
    var btChk = coreSec.validateCommonPath(bridgeTempDir);
    if (btChk.ok) {
      var hbPath = path.join(btChk.path, "bridge-heartbeat.json");
      if (fs.existsSync(hbPath)) {
        var hbStat = fs.statSync(hbPath);
        var ageMs = Date.now() - Number(hbStat.mtimeMs || 0);
        var hb = guard.readJsonFile(hbPath, 1048576);
        bridgeHeartbeatAgeMs = Math.max(0, Math.round(ageMs));
        if (ageMs >= 0 && ageMs < MCP_HEARTBEAT_FRESH_MS && hb && String(hb.state || "") === "running") {
          bridgeConnected = true;
          bridgeState = "running";
        } else {
          bridgeState = "stopped";
          bridgeInstalled = true;
        }
      }
    }
  } catch (_hbErr) {}

  var hasGeminiKey = false;
  try {
    if (store && typeof store.getSecretStatus === "function") {
      hasGeminiKey = Boolean(store.getSecretStatus().gemini);
    }
  } catch (_gkErr) {}

  return {
    totalItems: items.length,
    audioCount: audioCount,
    aiAnalyzedCount: aiAnalyzedCount,
    pendingAudioCount: pendingAudioCount,
    pendingAllCount: pendingAllCount,
    todoCount: todoCount,
    oldAiCount: oldAiCount,
    hasRequestFile: hasRequestFile,
    hasResponseFile: hasResponseFile,
    responseUpdatedAt: responseUpdatedAt,
    responseMtimeMs: responseMtimeMs,
    bridgeInstalled: bridgeInstalled,
    bridgeConnected: bridgeConnected,
    bridgeState: bridgeState,
    bridgeHeartbeatAgeMs: bridgeHeartbeatAgeMs,
    hasGeminiKey: hasGeminiKey
  };
}

function createLocalLibraryMcpPack(store, items, opts) {
  var o = opts || {};
  var mcpChk = coreSec.validateCommonPath(store && store.mcpDir);
  if (!mcpChk.ok) {
    throw new Error("Diretório MCP inválido: " + mcpChk.error);
  }
  var safeMcpDir = mcpChk.path;
  store.ensureDir(safeMcpDir);

  var rawList = Array.isArray(items) ? items : [];
  var scopedList = o.scope ? filterItemsForAiScope(rawList, o.scope) : rawList;
  var tracks = [];
  for (var i = 0; i < scopedList.length && tracks.length < MAX_MCP_BATCH; i++) {
    var it = scopedList[i];
    if (!it || !it.id || !it.title) continue;
    tracks.push({
      id: String(it.id),
      title: String(it.title).slice(0, 120),
      relPath: String(it.relPath || it.fileName || "").slice(0, 200),
      filePath: String(it.filePath || "").slice(0, 260),
      artist: it.author && it.author !== "Meu PC" ? String(it.author).slice(0, 80) : "",
      sizeKb: Math.round(Number(it.sizeBytes || 0) / 1024),
      currentCategory: String(it.category || "music"),
      audio: audioAnalyzer.forAi(usableAudio(it)) || undefined,
      heard: soundRecognizer.forAi(it.sounds)
    });
  }

  var reqPath = path.join(safeMcpDir, "caecilia-local-mcp-request.json");
  var respPath = path.join(safeMcpDir, "caecilia-local-mcp-response.json");
  var createdAtMs = Date.now();

  fs.writeFileSync(reqPath, JSON.stringify({
    schemaVersion: 1,
    pluginId: store.PLUGIN_ID,
    createdAt: new Date(createdAtMs).toISOString(),
    responseOutputPath: respPath,
    scope: o.scope || "custom",
    totalLibraryCount: rawList.length,
    trackCount: tracks.length,
    tracks: tracks
  }, null, 2), "utf8");

  var prompt = [
    "Analise os " + tracks.length + " arquivos da minha biblioteca local do PC listados em:",
    reqPath,
    "",
    "Salve o JSON categorizado (sem alterar meus arquivos originais nem a timeline) em:",
    respPath,
    "",
    "Leia os itens um a um, em blocos pequenos. NÃO escreva um script que classifica por palavra-chave: isso gera respostas repetidas e erradas.",
    "Se tiver ferramenta para medir o áudio (filePath), use; senão avalie nome e pasta.",
    ""].concat(AI_RULES_PT).concat([
    "",
    "Campos de cada item:",
    '- `category`: "music", "sfx", "ambience", "video", "image", "texture", "icon", "logo", "historical" ou "maps"',
    "- `bpm`: número estimado (0 para não-música)",
    "- `moods` e `tags`: conforme as regras acima",
    "- `compass`: { \"x\": -1..1 (triste/tenso -> alegre/positivo), \"y\": -1..1 (calmo -> agitado/intenso) }",
    "- `summaryPtBr`: descrição curta (1 frase)",
    "",
    "Formato obrigatório do JSON de saída:",
    '{ "items": [{ "id": "...", "category": "music", "bpm": 115, "moods": ["alegre"], "tags": ["rock", "guitarra"], "compass": { "x": 0.6, "y": 0.7 }, "confidence": 0.9, "summaryPtBr": "..." }] }'
  ]).join("\n");

  return {
    ok: true,
    requestPath: reqPath,
    responsePath: respPath,
    trackCount: tracks.length,
    totalLibraryCount: rawList.length,
    scope: o.scope || "custom",
    createdAtMs: createdAtMs,
    prompt: prompt
  };
}

var VALID_CATEGORIES = {
  music: true, sfx: true, ambience: true, video: true, image: true,
  historical: true, maps: true, texture: true, icon: true, logo: true
};

function applyCategorizationPatchesToStore(store, patchArray) {
  var list = Array.isArray(patchArray) ? patchArray : [];
  var patchById = Object.create(null);
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (!p || typeof p !== "object" || !p.id) continue;
    patchById[String(p.id)] = p;
  }

  var lib = store.getLocalLibrary();
  var items = Array.isArray(lib.items) ? lib.items : [];
  var updatedCount = 0;
  var nextItems = items.map(function (it) {
    var patch = patchById[it.id];
    if (!patch) return it;
    var hasConf = patch.confidence !== undefined && patch.confidence !== null && isFinite(Number(patch.confidence));
    var conf = hasConf ? Math.max(0, Math.min(1, Number(patch.confidence))) : 1;
    var unsure = conf < AI_MIN_CONFIDENCE;
    // Categoria escolhida à mão vence a IA; palpite incerto da IA não troca nada
    var nextCat = (!it.categoryEdited && !unsure && patch.category && VALID_CATEGORIES[String(patch.category)]) ? String(patch.category) : it.category;
    var nextBpm = (isFinite(Number(patch.bpm)) && Number(patch.bpm) >= 0 && Number(patch.bpm) <= 280) ? Math.round(Number(patch.bpm)) : (it.bpm || 0);
    var nextMoods = Array.isArray(patch.moods)
      ? patch.moods.map(function (m) { return String(m || "").trim().slice(0, 32); }).filter(Boolean).slice(0, 8)
      : (it.moods || []);
    // Etiqueta deduzida do nome sai quando chega uma análise de verdade ("Flame" não é "mistério")
    var guessed = Array.isArray(patch.tags) && patch.tags.length ? localSearch.guessedTagSet(it) : {};
    var mergedTags = it.aiAnalyzed && Array.isArray(patch.tags) && patch.tags.length ? [] : (Array.isArray(it.tags) ? it.tags : []).filter(function (t) {
      return guessed[localSearch.tokens(t).join(" ")] !== true;
    });
    var tagSeen = {};
    mergedTags.forEach(function (t) { tagSeen[sentiment.normalizeText(t)] = true; });
    if (Array.isArray(patch.tags)) {
      patch.tags.forEach(function (t) {
        var s = String(t || "").trim().slice(0, 32);
        var nt = sentiment.normalizeText(s);
        if (nt && !tagSeen[nt] && mergedTags.length < 18) { tagSeen[nt] = true; mergedTags.push(s); }
      });
    }
    var nextCoords = (patch.compass && isFinite(Number(patch.compass.x)) && isFinite(Number(patch.compass.y)))
      ? {
          x: Math.max(-1, Math.min(1, Math.round(Number(patch.compass.x) * 100) / 100)),
          y: Math.max(-1, Math.min(1, Math.round(Number(patch.compass.y) * 100) / 100))
        }
      : (it.moodCoords || { x: 0, y: 0 });
    nextCat = localSearch.categoryOf({ category: nextCat, mediaKind: it.mediaKind, categoryEdited: it.categoryEdited });
    // Ritmo medido no arquivo vale mais que o palpite da IA
    if (usableAudio(it) && it.audio.bpm > 0 && nextCat === "music") nextBpm = it.audio.bpm;
    if (it.tagsEdited) { mergedTags = it.tags; nextMoods = it.moods; }
    updatedCount++;
    return Object.assign({}, it, {
      category: nextCat,
      bpm: nextBpm,
      moods: nextMoods,
      tags: mergedTags,
      moodCoords: nextCoords,
      aiSummary: String(patch.summaryPtBr || "").slice(0, 240),
      aiConfidence: conf,
      aiAnalyzed: true,
      aiV: AI_RULES_VERSION
    });
  });

  store.saveLocalLibrary({ folders: lib.folders || [], items: nextItems });
  return { ok: true, updatedCount: updatedCount, totalLocal: nextItems.length };
}

function applyLocalLibraryMcpResponse(store) {
  var mcpChk = coreSec.validateCommonPath(store && store.mcpDir);
  if (!mcpChk.ok) {
    return { ok: false, error: "Diretório MCP inválido: " + mcpChk.error };
  }
  var respPath = path.join(mcpChk.path, "caecilia-local-mcp-response.json");
  if (!fs.existsSync(respPath)) {
    return { ok: false, error: "Arquivo caecilia-local-mcp-response.json ainda não foi criado pela IA/MCP." };
  }
  try {
    var raw = guard.readJsonFile(respPath);
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) {
      return { ok: false, error: "Resposta MCP inválida: esperado { items: [...] }." };
    }
    return applyCategorizationPatchesToStore(store, raw.items);
  } catch (e) {
    return { ok: false, error: "Falha ao ler análise MCP: " + e.message };
  }
}

// Formato fixo da resposta: o Gemini fica impedido de inventar campos ou esquecer aspas
var AI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          category: { type: "STRING", enum: Object.keys(VALID_CATEGORIES) },
          bpm: { type: "NUMBER" },
          moods: { type: "ARRAY", items: { type: "STRING" } },
          tags: { type: "ARRAY", items: { type: "STRING" } },
          compass: { type: "OBJECT", properties: { x: { type: "NUMBER" }, y: { type: "NUMBER" } }, required: ["x", "y"] },
          confidence: { type: "NUMBER" },
          summaryPtBr: { type: "STRING" }
        },
        required: ["id", "category", "moods", "tags", "compass", "confidence", "summaryPtBr"]
      }
    }
  },
  required: ["items"]
};
var AI_MAX_REPEATS = 2;

function categorizeLocalLibraryWithGemini(store, opts) {
  var o = opts || {};
  if (o.confirmed !== true) {
    return Promise.reject(new Error("Confirmação explícita necessária antes de enviar metadados para a Gemini API."));
  }
  var apiKey = String(o.apiKey || (store && typeof store.getSecrets === "function" ? (store.getSecrets().gemini || "") : "")).trim();
  if (!apiKey) {
    return Promise.reject(new Error("Configure sua chave Gemini API em Segurança & Config."));
  }
  var model = geminiModel.resolveGeminiModel(o.model);
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(model)) {
    return Promise.reject(new Error("Nome de modelo Gemini inválido."));
  }

  var allItems = (store && typeof store.getLocalLibrary === "function") ? (store.getLocalLibrary().items || []) : [];
  var targets = filterItemsForAiScope(allItems, o.scope || "pending_all").slice(0, MAX_MCP_BATCH);
  if (!targets.length) {
    return Promise.resolve({ ok: true, totalCount: 0, processedCount: 0, updatedCount: 0, aborted: false });
  }

  var chunkSize = Math.max(10, Math.min(120, Math.floor(Number(o.chunkSize || AI_BATCH_SIZE))));
  var totalBatches = Math.ceil(targets.length / chunkSize);
  var abortRef = (o.abortRef && typeof o.abortRef === "object") ? o.abortRef : null;
  var onProgress = typeof o.onProgress === "function" ? o.onProgress : null;
  var processedCount = 0;
  var updatedTotal = 0;
  var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";

  var retryMs = Number(o.retryDelayMs) >= 0 && o.retryDelayMs !== undefined ? Number(o.retryDelayMs) : 20000;

  function waitOrAbort(ms) {
    return new Promise(function (resolve) {
      var end = Date.now() + ms;
      (function tick() {
        if ((abortRef && abortRef.aborted) || Date.now() >= end) return resolve();
        setTimeout(tick, Math.min(250, ms));
      })();
    });
  }

  // Limite por minuto do plano grátis (429) ou servidor cheio: espera e tenta de novo, até 3 vezes
  var useSchema = true;
  function sendBatch(promptText, attempt) {
    var generationConfig = { responseMimeType: "application/json", temperature: 0.25 };
    if (useSchema) generationConfig.responseSchema = AI_RESPONSE_SCHEMA;
    return sourceSec.secureRequest(url, {
      providerId: "gemini",
      method: "POST",
      kind: "json",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        generationConfig: generationConfig
      }),
      timeoutMs: 60000,
      abortRef: abortRef,
      transport: o.transport,
      dnsLookup: o.dnsLookup
    }).then(function (res) {
      // Modelo que não aceita o formato fixo: segue só com as instruções escritas
      if (res.statusCode === 400 && useSchema) {
        useSchema = false;
        return sendBatch(promptText, attempt);
      }
      if ((res.statusCode === 429 || res.statusCode >= 500) && attempt < 3) {
        if (onProgress) {
          try { onProgress({ waiting: true, processedCount: processedCount, totalCount: targets.length, updatedCount: updatedTotal }); } catch (_w) {}
        }
        return waitOrAbort(retryMs * (attempt + 1)).then(function () {
          return abortRef && abortRef.aborted ? null : sendBatch(promptText, attempt + 1);
        });
      }
      return res;
    });
  }

  function buildPrompt(slice) {
    var compact = slice.map(function (it, n) {
      return {
        id: String(n + 1), // número curto: a IA copiava errado o código longo
        title: String(it.title || "").slice(0, 100),
        fileName: String(it.fileName || "").slice(0, 140),
        folder: String(it.relPath || "").split("/").slice(0, -1).join("/").slice(-100),
        artist: it.author && it.author !== "Meu PC" ? String(it.author).slice(0, 60) : "",
        sizeKb: Math.round(Number(it.sizeBytes || 0) / 1024),
        currentCategory: String(it.category || "music"),
        audio: audioAnalyzer.forAi(usableAudio(it)) || undefined,
        heard: soundRecognizer.forAi(it.sounds)
      };
    });
    return [
      "Você organiza a biblioteca de um editor de vídeo brasileiro. Classifique cada arquivo para que ele o ache na busca.",
      "Responda EXCLUSIVAMENTE em JSON válido no formato:",
      '{ "items": [{ "id": "1", "category": "music|sfx|ambience|video|image|texture|icon|logo|historical|maps", "bpm": 115, "moods": ["alegre","happy"], "tags": ["rock","guitarra"], "compass": { "x": 0.5, "y": 0.6 }, "confidence": 0.9, "summaryPtBr": "1 frase curta" }] }',
      "Devolva um item para cada id recebido, com o mesmo id.",
      "compass: x de -1 (triste/tenso) a 1 (alegre); y de -1 (calmo) a 1 (agitado).",
      AI_RULES_PT.join("\n"),
      "Itens: " + JSON.stringify(compact)
    ].join("\n");
  }

  // Devolve { missing, patches }: só entram respostas sobre arquivos deste lote
  function readAnswer(slice, res) {
    var byKey = Object.create(null);
    slice.forEach(function (it) { byKey[String(it.id)] = it; });
    slice.forEach(function (it, n) { byKey[String(n + 1)] = it; });
    var got = Object.create(null);
    var patches = [];
    geminiModel.parseItems(geminiModel.responseText(res.body.toString("utf8"))).forEach(function (p) {
      var it = p && typeof p === "object" ? byKey[String(p.id)] : null;
      if (!it || got[it.id]) return;
      got[it.id] = true;
      patches.push(Object.assign({}, p, { id: it.id }));
    });
    return { patches: patches, missing: slice.filter(function (it) { return !got[it.id]; }) };
  }

  function isAborted() {
    return Boolean(abortRef && abortRef.aborted);
  }

  // Analisa a fatia e repete só o que faltou, em pedaços menores. Devolve quantos arquivos deram certo
  function analyzeSlice(slice, repeat) {
    if (isAborted()) return Promise.resolve(0);
    return sendBatch(buildPrompt(slice), 0).then(function (res) {
      if (!res) return 0;
      if (res.statusCode === 429) throw new Error("O Gemini atingiu o limite de uso da sua chave. Continue mais tarde.");
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error("O Gemini recusou o pedido (HTTP " + res.statusCode + ").");
      }
      var answer = readAnswer(slice, res);
      var done = answer.patches.length ? applyCategorizationPatchesToStore(store, answer.patches).updatedCount : 0;
      updatedTotal += done;
      if (!answer.missing.length || repeat >= AI_MAX_REPEATS) return done;
      var size = Math.max(5, Math.ceil(answer.missing.length / 2));
      var again = Promise.resolve(done);
      for (var at = 0; at < answer.missing.length; at += size) {
        (function (part) {
          again = again.then(function (sum) {
            return analyzeSlice(part, repeat + 1).then(function (n) { return sum + n; });
          });
        })(answer.missing.slice(at, at + size));
      }
      return again;
    });
  }

  var emptyBatches = 0;
  var chain = Promise.resolve();
  for (var b = 0; b < totalBatches; b++) {
    (function (batchIndex) {
      chain = chain.then(function () {
        if (isAborted()) return;
        var slice = targets.slice(batchIndex * chunkSize, (batchIndex + 1) * chunkSize);
        return analyzeSlice(slice, 0).then(function (done) {
          if (isAborted()) return;
          emptyBatches = done ? 0 : emptyBatches + 1;
          // Dois lotes seguidos sem nada aproveitável: insistir só gastaria o limite da chave
          if (emptyBatches >= 2) throw new Error("O Gemini está mandando respostas que não dá para ler. Tente de novo mais tarde.");
          processedCount += slice.length;
          if (onProgress) {
            try {
              onProgress({
                batchIndex: batchIndex + 1,
                totalBatches: totalBatches,
                processedCount: processedCount,
                totalCount: targets.length,
                updatedCount: updatedTotal
              });
            } catch (_p) {}
          }
        });
      });
    })(b);
  }

  return chain.then(function () {
    return {
      ok: true,
      aborted: isAborted(),
      totalCount: targets.length,
      processedCount: processedCount,
      updatedCount: updatedTotal,
      missingCount: Math.max(0, processedCount - updatedTotal),
      totalBatches: totalBatches
    };
  });
}

function toCaeciliaAsset(item) {
  var id = String(item.id || "");
  var fileUrl = "local://" + id;
  return {
    id: id,
    sourceId: "local_pc",
    sourceName: "Meu PC",
    category: localSearch.categoryOf(item) || "music",
    mediaKind: item.mediaKind || mediaKindFromExt(item.ext),
    title: item.title || item.fileName || "Arquivo local",
    author: item.author || "Meu PC",
    license: "Arquivo Local (PC)",
    licenseInfo: {
      tier: "free_no_attr",
      code: item.aiAnalyzed ? "PC • IA" : "Meu PC",
      label: "Meu PC (Biblioteca Local)",
      requiresAttribution: false,
      commercialOk: true,
      guidePtBr: "Arquivo da sua biblioteca local do PC (" + (item.relPath || item.fileName || "") + "). Confirme a licença original do local onde você baixou o arquivo.",
      shortRule: "Biblioteca local • Preview instantâneo"
    },
    durationSec: usableAudio(item) ? Math.max(1, Math.round(item.audio.durationSec)) : 0,
    peaks: usableAudio(item) && item.audio.peaks.length ? item.audio.peaks : null,
    audioText: audioAnalyzer.describe(usableAudio(item)),
    soundText: soundRecognizer.describe(item.sounds),
    bpm: usableAudio(item) && item.category === "music" && item.audio.bpm ? item.audio.bpm : Number(item.bpm || 0),
    width: 0,
    height: 0,
    era: item.folderGroup && item.folderGroup !== "(raiz)" ? item.folderGroup : "",
    instrument: "",
    tags: Array.isArray(item.tags) ? item.tags : [],
    moods: Array.isArray(item.moods) ? item.moods : [],
    moodCoords: item.moodCoords || { x: 0, y: 0 },
    previewUrl: fileUrl,
    thumbUrl: (item.mediaKind === "image" || item.mediaKind === "icon") ? fileUrl : "",
    videoPreviewUrl: item.mediaKind === "video" ? fileUrl : "",
    downloadUrl: fileUrl,
    pageUrl: "",
    isSvg: Boolean(item.isSvg || item.ext === ".svg"),
    isLocal: true,
    localPath: item.filePath,
    relPath: item.relPath || "",
    aiAnalyzed: Boolean(item.aiAnalyzed),
    aiSummary: item.aiSummary || "",
    attributionText: ""
  };
}

function searchLocalLibrary(items, expanded, category, compass, limit, opts) {
  var list = Array.isArray(items) ? items : [];
  if (!list.length) return [];
  var maxOut = Math.max(1, Math.min(200, Number(limit) || 30));
  var hasTerms = Boolean(expanded && expanded.baseTerms && expanded.baseTerms.length > 0);
  var ranked = localSearch.rankLocalItems(list, expanded, category, opts);

  var hits = ranked.map(function (row, order) {
    var score = hasTerms ? 34 + row.relevance * 66 : 50;
    if (compass) {
      var c = row.raw.moodCoords || { x: 0, y: 0 };
      // Agitado ou calmo: metade vem da energia medida no arquivo
      if (usableAudio(row.raw) && isFinite(row.raw.audio.energy)) {
        var loudY = row.raw.audio.energy * 2 - 1;
        c = { x: Number(c.x || 0), y: row.raw.aiAnalyzed ? (Number(c.y || 0) + loudY) / 2 : loudY };
      }
      var dist = Math.sqrt(Math.pow(Number(c.x || 0) - compass.x, 2) + Math.pow(Number(c.y || 0) - compass.y, 2));
      var near = Math.max(0, 1 - dist / 1.6);
      score = hasTerms ? score * 0.7 + near * 30 : near * 100;
    }
    return { raw: row.raw, score: score, order: order };
  });
  hits.sort(function (a, b) { return b.score - a.score || a.order - b.order; });
  return hits.slice(0, maxOut).map(function (h) {
    var asset = toCaeciliaAsset(h.raw);
    asset.affinityScore = Math.max(0, Math.min(100, Math.round(h.score)));
    return asset;
  });
}

module.exports = {
  AUDIO_EXTS: AUDIO_EXTS,
  VIDEO_EXTS: VIDEO_EXTS,
  IMAGE_EXTS: IMAGE_EXTS,
  MAX_MCP_BATCH: MAX_MCP_BATCH,
  isSupportedExt: isSupportedExt,
  mediaKindFromExt: mediaKindFromExt,
  readBasicAudioMeta: readBasicAudioMeta,
  inferLocalCategory: inferLocalCategory,
  enrichLocalItemOffline: enrichLocalItemOffline,
  filterItemsForAiScope: filterItemsForAiScope,
  scanLocalFolder: scanLocalFolder,
  scanLocalFolderAsync: scanLocalFolderAsync,
  indexLocalFilesList: indexLocalFilesList,
  buildLocalItem: buildLocalItem,
  SKIP_DIRS: SKIP_DIRS,
  MAX_SCAN_DEPTH: MAX_SCAN_DEPTH,
  MAX_SCAN_FILES: MAX_SCAN_FILES,
  AI_BATCH_SIZE: AI_BATCH_SIZE,
  getLocalMcpStatus: getLocalMcpStatus,
  createLocalLibraryMcpPack: createLocalLibraryMcpPack,
  applyLocalLibraryMcpResponse: applyLocalLibraryMcpResponse,
  categorizeLocalLibraryWithGemini: categorizeLocalLibraryWithGemini,
  toCaeciliaAsset: toCaeciliaAsset,
  categoryOf: localSearch.categoryOf,
  searchLocalLibrary: searchLocalLibrary
};
