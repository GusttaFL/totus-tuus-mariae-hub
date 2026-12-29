"use strict";

// Mede o áudio no próprio PC (duração, energia, ritmo, brilho, forma da onda). O som nunca sai do computador.
// Usa o ffmpeg se estiver instalado; sem ele, o painel decodifica pelo navegador do CEP (opts.decodeFallback).

var fs = require("fs");
var os = require("os");
var path = require("path");
var childProcess = require("child_process");
var coreSec = require(path.join(__dirname, "core-bridge", "security.js"));

var RATE = 11025;
var MAX_SECONDS = 120;
var TIMEOUT_MS = 30000;
var PEAKS = 60;
var SAVE_EVERY = 40;
var FALLBACK_MAX_BYTES = 40 * 1024 * 1024;
var FFT_SIZE = 512;
var ENV_HOP = 128;
var VERSION = 1;

var cachedFfmpeg;

// Pasta que o instalador cria com Python, FFmpeg e o modelo de sons
function soundRuntimeDir() {
  return process.platform === "win32" && process.env.APPDATA ? path.join(process.env.APPDATA, "TotusTuusMariaeHub", "runtime", "sons") : "";
}

function findFfmpeg() {
  if (cachedFfmpeg !== undefined) return cachedFfmpeg;
  cachedFfmpeg = "";
  var exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  var dirs = String(process.env.PATH || process.env.Path || "").split(path.delimiter);
  if (soundRuntimeDir()) dirs.unshift(path.join(soundRuntimeDir(), "ffmpeg"));
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"));
  for (var i = 0; i < dirs.length; i++) {
    var d = dirs[i].replace(/^"|"$/g, "");
    if (!d || !path.isAbsolute(d)) continue; // nunca a pasta atual
    var full = path.join(d, exe);
    try { if (fs.existsSync(full)) { cachedFfmpeg = full; break; } } catch (_e) {}
  }
  return cachedFfmpeg;
}

function decodeWithFfmpeg(filePath, abortRef) {
  return new Promise(function (resolve, reject) {
    var child = childProcess.spawn(findFfmpeg(), [
      "-hide_banner", "-nostdin", "-protocol_whitelist", "file,pipe", "-t", String(MAX_SECONDS), "-i", filePath,
      "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "pipe:1"
    ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: coreSec.sanitizeChildEnv(process.env) });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_p) {}
    var chunks = [];
    var size = 0;
    var err = "";
    var done = false;
    var maxBytes = (MAX_SECONDS + 5) * RATE * 2;
    var timer = setTimeout(function () { finish(new Error("ffmpeg demorou demais")); }, TIMEOUT_MS);
    var poll = setInterval(function () { if (abortRef && abortRef.aborted) finish(new Error("cancelado")); }, 200);
    function finish(e, val) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      if (e) { try { child.kill(); } catch (_k) {} reject(e); } else resolve(val);
    }
    child.stdout.on("data", function (c) {
      size += c.length;
      if (size <= maxBytes) chunks.push(c);
    });
    child.stderr.on("data", function (c) { if (err.length < 16384) err += c.toString("utf8"); });
    child.on("error", finish);
    child.on("close", function (code) {
      var buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length < 200) return finish(new Error("Áudio ilegível"));
      var n = buf.length >> 1;
      var out = new Float32Array(n);
      for (var i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
      var m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      finish(null, { samples: out, rate: RATE, durationSec: m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : n / RATE });
    });
  });
}

function fftMagnitudes(re, im) {
  var n = re.length;
  var i, j, k;
  for (i = 1, j = 0; i < n; i++) {
    var bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (var len = 2; len <= n; len <<= 1) {
    var ang = -2 * Math.PI / len;
    for (i = 0; i < n; i += len) {
      for (k = 0; k < len / 2; k++) {
        var c = Math.cos(ang * k);
        var s = Math.sin(ang * k);
        var a = i + k;
        var b = a + len / 2;
        var xr = re[b] * c - im[b] * s;
        var xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

function round(v, d) { var p = Math.pow(10, d || 0); return Math.round(v * p) / p; }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function toDb(v) { return 20 * Math.log10(Math.max(v, 1e-6)); }

function estimateTempo(flux, fps) {
  var n = flux.length;
  if (n / fps < 12) return { bpm: 0, confidence: 0 };
  var mean = 0;
  var i;
  for (i = 0; i < n; i++) mean += flux[i];
  mean /= n;
  var x = new Float32Array(n);
  var zero = 0;
  for (i = 0; i < n; i++) { x[i] = flux[i] - mean; zero += x[i] * x[i]; }
  if (zero <= 0) return { bpm: 0, confidence: 0 };
  function corr(lag) {
    var lo = Math.floor(lag);
    var f = lag - lo;
    var sum = 0;
    for (var k = 0; k + lo + 1 < n; k++) sum += x[k] * (x[k + lo] * (1 - f) + x[k + lo + 1] * f);
    return sum / zero;
  }
  var best = 0;
  var bestRank = -1;
  var bestCorr = 0;
  for (var bpm = 60; bpm <= 180; bpm += 1) {
    var lag = 60 * fps / bpm;
    var c = corr(lag);
    // Reforço no dobro do tempo e leve preferência pela faixa comum (evita achar metade/dobro)
    var rank = (c + 0.5 * corr(lag * 2)) * Math.exp(-0.5 * Math.pow(Math.log(bpm / 115) / Math.LN2 / 0.9, 2));
    if (rank > bestRank) { bestRank = rank; best = bpm; bestCorr = c; }
  }
  return { bpm: best, confidence: round(clamp01(bestCorr * 2.2), 2) };
}

function analyzeSamples(samples, rate, durationSec) {
  var n = samples.length;
  var i, j;
  var envN = Math.max(1, Math.floor(n / ENV_HOP));
  var env = new Float32Array(envN);
  var peak = 0;
  for (i = 0; i < envN; i++) {
    var sum = 0;
    for (j = 0; j < ENV_HOP; j++) {
      var v = samples[i * ENV_HOP + j] || 0;
      sum += v * v;
      if (v > peak) peak = v; else if (-v > peak) peak = -v;
    }
    env[i] = Math.sqrt(sum / ENV_HOP);
  }
  if (peak < 0.0005) return { v: VERSION, durationSec: round(durationSec, 2), silent: true, peaks: [] };

  var fps = rate / ENV_HOP;
  var maxEnv = 0;
  for (i = 0; i < envN; i++) if (env[i] > maxEnv) maxEnv = env[i];
  var gate = maxEnv * 0.03;
  var active = 0;
  var actSum = 0;
  var firstActive = -1;
  for (i = 0; i < envN; i++) {
    if (env[i] < gate) continue;
    if (firstActive < 0) firstActive = i;
    active++;
    actSum += env[i] * env[i];
  }
  var rms = Math.sqrt(actSum / Math.max(1, active));
  // Tempo até chegar perto da força máxima pela primeira vez
  var strongAt = Math.max(0, firstActive);
  while (strongAt < envN - 1 && env[strongAt] < maxEnv * 0.6) strongAt++;

  // Ataques: subida rápida em dB
  var flux = new Float32Array(envN);
  for (i = 2; i < envN; i++) flux[i] = Math.max(0, Math.log(env[i] + gate) - Math.log(env[i - 2] + gate));
  var onsets = 0;
  var lastOn = -999;
  for (i = 1; i < envN - 1; i++) {
    if (flux[i] > 0.45 && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && i - lastOn > fps * 0.09) { onsets++; lastOn = i; }
  }
  var seconds = n / rate;

  // Espectro: brilho (centroide) e quanto parece ruído (planicidade), em até 300 janelas
  var frames = Math.max(1, Math.floor(n / FFT_SIZE));
  var stride = Math.max(1, Math.floor(frames / 300));
  var cenSum = 0;
  var flatSum = 0;
  var wSum = 0;
  for (var f = 0; f < frames; f += stride) {
    var re = new Float32Array(FFT_SIZE);
    var im = new Float32Array(FFT_SIZE);
    var e = 0;
    for (j = 0; j < FFT_SIZE; j++) {
      var s = samples[f * FFT_SIZE + j] || 0;
      e += s * s;
      re[j] = s * (0.5 - 0.5 * Math.cos(2 * Math.PI * j / FFT_SIZE));
    }
    if (Math.sqrt(e / FFT_SIZE) < gate) continue;
    fftMagnitudes(re, im);
    var pSum = 0;
    var fSum = 0;
    var logSum = 0;
    for (j = 2; j < FFT_SIZE / 2; j++) {
      var p = re[j] * re[j] + im[j] * im[j] + 1e-12;
      pSum += p; fSum += p * j; logSum += Math.log(p);
    }
    var bins = FFT_SIZE / 2 - 2;
    var w = Math.sqrt(pSum);
    cenSum += w * (fSum / pSum) * rate / FFT_SIZE;
    flatSum += w * Math.exp(logSum / bins) / (pSum / bins);
    wSum += w;
  }
  var brightness = wSum ? cenSum / wSum : 0;
  var noise = wSum ? flatSum / wSum : 0;
  var tempo = estimateTempo(flux, fps);

  var loud = toDb(rms);
  var onsetRate = onsets / Math.max(0.5, seconds);
  // Volume sozinho engana (faixa antiga é baixa): junta volume, ataques e brilho
  var energy = clamp01(0.45 * clamp01((loud + 36) / 28) + 0.35 * clamp01(onsetRate / 5) + 0.2 * clamp01(brightness / 2200));

  var peaks = [];
  for (i = 0; i < PEAKS; i++) {
    var a = Math.floor(i * envN / PEAKS);
    var b = Math.max(a + 1, Math.floor((i + 1) * envN / PEAKS));
    var m = 0;
    for (j = a; j < b && j < envN; j++) if (env[j] > m) m = env[j];
    peaks.push(Math.round(m / maxEnv * 99));
  }
  return {
    v: VERSION,
    durationSec: round(durationSec, 2),
    loudnessDb: round(loud, 1),
    energy: round(energy, 2),
    onsetsPerSec: round(onsetRate, 2),
    brightnessHz: Math.round(brightness),
    noise: round(noise, 2),
    attackMs: Math.round(Math.max(0, strongAt - Math.max(0, firstActive)) / fps * 1000),
    activeRatio: round(active / envN, 2),
    bpm: tempo.confidence >= 0.35 ? tempo.bpm : 0,
    bpmConfidence: tempo.confidence,
    peaks: peaks
  };
}

// Frase curta para a IA e para a tela
function describe(a) {
  if (!a) return "";
  if (a.silent) return "silêncio";
  var out = [];
  out.push(a.durationSec < 1.5 ? "muito curto" : a.durationSec < 6 ? "curto" : a.durationSec < 45 ? "médio" : "longo");
  out.push(a.energy >= 0.65 ? "intenso" : a.energy <= 0.32 ? "suave" : "energia média");
  out.push(a.brightnessHz < 450 ? "grave" : a.brightnessHz > 1500 ? "agudo" : "médio-grave");
  if (a.noise > 0.3) out.push("ruidoso (vento, whoosh, explosão)");
  if (a.durationSec < 6) out.push(a.attackMs < 60 ? "ataque seco (batida, impacto, clique)" : a.attackMs > 500 ? "cresce aos poucos" : "ataque suave");
  if (a.bpm) out.push("batida regular " + a.bpm + " BPM");
  return out.join(", ");
}

// Só adjetivos medidos: "impacto" ou "whoosh" aqui seria palpite e sujaria a busca
function searchWords(a) {
  if (!a || a.failed || a.silent) return "";
  var out = [a.durationSec < 6 ? "curto curta short" : a.durationSec >= 45 ? "longo longa long" : ""];
  if (a.energy >= 0.65) out.push("intenso intensa forte");
  else if (a.energy <= 0.32) out.push("suave leve soft");
  if (a.brightnessHz < 450) out.push("grave low");
  else if (a.brightnessHz > 1500) out.push("agudo aguda");
  return out.join(" ").trim();
}

function forAi(a) {
  if (!a) return null;
  if (a.silent) return { durationSec: a.durationSec, silent: true };
  return { durationSec: round(a.durationSec, 1), energy: a.energy, onsetsPerSec: a.onsetsPerSec, bpm: a.bpm, sound: describe(a) };
}

function analyzeFile(filePath, opts) {
  var o = opts || {};
  var chk = coreSec.validateLocalFilePath(filePath);
  if (!chk.ok) return Promise.reject(new Error(chk.error));
  var useFfmpeg = o.ffmpeg !== false && Boolean(findFfmpeg());
  var decoded;
  if (useFfmpeg) decoded = decodeWithFfmpeg(chk.path, o.abortRef);
  else if (typeof o.decodeFallback === "function") {
    if (chk.size > FALLBACK_MAX_BYTES) return Promise.reject(new Error("Arquivo grande demais para medir sem o ffmpeg"));
    decoded = Promise.resolve(chk.path).then(o.decodeFallback); // erro aqui é só deste arquivo
  } else return Promise.reject(new Error("ffmpeg não encontrado"));
  return decoded.then(function (d) { return analyzeSamples(d.samples, d.rate, d.durationSec); });
}

function needsAnalysis(it) {
  return Boolean(it && it.filePath && it.mediaKind === "audio" && !(it.audio && it.audio.v === VERSION && it.audio.sizeBytes === it.sizeBytes));
}

// opts: { ids, abortRef, onProgress, concurrency, decodeFallback }
function analyzeLibrary(store, opts) {
  var o = opts || {};
  var only = null;
  if (Array.isArray(o.ids)) { only = {}; o.ids.forEach(function (id) { only["i:" + id] = true; }); }
  var todo = store.getLocalLibrary().items.filter(function (it) { return needsAnalysis(it) && (!only || only["i:" + it.id]); });
  var total = todo.length;
  var next = 0;
  var done = 0;
  var failed = 0;
  var pending = {};
  var pendingCount = 0;

  function flush() {
    if (!pendingCount) return;
    store.applyAudioAnalysis(pending);
    pending = {};
    pendingCount = 0;
  }
  function worker() {
    if ((o.abortRef && o.abortRef.aborted) || next >= todo.length) return Promise.resolve();
    var it = todo[next++];
    return analyzeFile(it.filePath, o).catch(function () {
      if (o.abortRef && o.abortRef.aborted) return null;
      failed++;
      return { v: VERSION, failed: true, durationSec: 0, peaks: [] };
    }).then(function (a) {
      if (!a) return;
      done++;
      a.sizeBytes = it.sizeBytes;
      pending[it.id] = a;
      pendingCount++;
      if (pendingCount >= SAVE_EVERY) flush();
      if (typeof o.onProgress === "function") o.onProgress({ done: done, total: total, failed: failed, fileName: it.fileName });
      return new Promise(function (r) { setTimeout(r, 0); }).then(worker);
    });
  }
  var lanes = [];
  for (var i = 0; i < Math.max(1, Math.min(4, o.concurrency || 2)); i++) lanes.push(worker());
  return Promise.all(lanes).then(function () {
    flush();
    return { ok: true, total: total, doneCount: done, failedCount: failed, aborted: Boolean(o.abortRef && o.abortRef.aborted) };
  }, function (e) { try { flush(); } catch (_f) {} throw e; });
}

module.exports = {
  findFfmpeg: findFfmpeg,
  soundRuntimeDir: soundRuntimeDir,
  analyzeSamples: analyzeSamples,
  analyzeFile: analyzeFile,
  analyzeLibrary: analyzeLibrary,
  needsAnalysis: needsAnalysis,
  describe: describe,
  searchWords: searchWords,
  forAi: forAi
};
