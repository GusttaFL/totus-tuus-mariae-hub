"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var isHost = require("./helpers/url-host.js");
var fs = require("fs");
var path = require("path");
var os = require("os");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var sentiment = require(path.join(ROOT, "plugins", "caecilia", "client", "shared", "sentiment-engine.js"));
var storeMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "caecilia-store.js"));
var providersMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "media-providers.js"));
var aiMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "ai-advisor.js"));

test("sentiment-engine: bilingual PT-BR/EN expansion, BPM hint and 2D compass scoring", function () {
  var exp = sentiment.expandSentimentQuery("música sagrada e emocionante com sino");
  assert.ok(exp.matchedFamilies.length >= 2);
  assert.ok(exp.englishQuery.indexOf("bell") !== -1);
  assert.ok(exp.bpmRange && exp.bpmRange[0] > 40 && exp.bpmRange[1] < 140);
  assert.ok(exp.compassHint && typeof exp.compassHint.x === "number");

  var aCalm = { category: "music", title: "Gregorian Chant", tags: ["sacred", "organ"], moodCoords: { x: 0.35, y: -0.2 }, licenseInfo: sentiment.classifyLicense("CC0", "archive") };
  var aTense = { category: "music", title: "Dark Horror Pulse", tags: ["tension", "horror"], moodCoords: { x: -0.8, y: 0.7 }, licenseInfo: sentiment.classifyLicense("CC0", "openverse") };

  var sCalm = sentiment.scoreAsset(aCalm, exp, { x: 0.3, y: -0.2 }, { category: "music" });
  var sTense = sentiment.scoreAsset(aTense, exp, { x: 0.3, y: -0.2 }, { category: "music" });
  assert.ok(sCalm > sTense, "matching sacred/calm item must outrank horror item");

  // Conceptual bilingual phrases (NOT literal word-for-word)
  var bgExp = sentiment.expandSentimentQuery("musica de fundo para falar em cima");
  assert.ok(bgExp.englishQuery.indexOf("underscore") !== -1 || bgExp.englishQuery.indexOf("background") !== -1);
  var trExp = sentiment.expandSentimentQuery("som de transicao rapida");
  assert.ok(trExp.englishQuery.indexOf("whoosh") !== -1 || trExp.englishQuery.indexOf("transition") !== -1);

  // Reverse EN -> PT mood family bridging
  var enExp = sentiment.expandSentimentQuery("uplifting haunting");
  assert.ok(enExp.matchedFamilies.some(function (f) { return f.id === "hope"; }));
  assert.ok(enExp.matchedFamilies.some(function (f) { return f.id === "mystery"; }));

  // Typo correction & live suggestions
  var typo1 = sentiment.expandSentimentQuery("emocinate sagrdo");
  assert.ok(typo1.corrections.length >= 2);
  assert.ok(typo1.matchedFamilies.some(function (f) { return f.id === "emotional"; }));
  assert.ok(typo1.matchedFamilies.some(function (f) { return f.id === "sacred"; }));

  var typo2 = sentiment.expandSentimentQuery("whosh medival");
  assert.ok(typo2.corrections.length >= 1);

  var sug = sentiment.suggestAsYouType("emocinate", "music");
  assert.ok(sug.didYouMean.length > 0);
  assert.ok(sug.suggestions.length >= 2);

  // Short token boundary guard: "piano" MUST NOT match "tech" via substring "ia"
  var pianoExp = sentiment.expandSentimentQuery("piano");
  assert.equal(pianoExp.matchedFamilies.some(function (f) { return f.id === "tech"; }), false, '"ia" must never match inside "piano"');
  assert.equal(pianoExp.searchQuery, "piano");

  // High-recall searchQuery stays compact (<= 2 words)
  var cpExp = sentiment.expandSentimentQuery("cinematic piano");
  assert.ok(cpExp.searchQuery.split(" ").length <= 2);
  assert.ok(cpExp.searchQuery.indexOf("piano") !== -1);
});

test("sentiment-engine: strict license classification separates free_no_attr vs cc_by and blocks NC/ND/ARR", function () {
  assert.equal(sentiment.classifyLicense("CC0 1.0", "openverse").tier, "free_no_attr");
  assert.equal(sentiment.classifyLicense("Public Domain", "loc").tier, "free_no_attr");
  assert.equal(sentiment.classifyLicense("Pixabay License", "pixabay").tier, "free_no_attr");
  assert.equal(sentiment.classifyLicense("Pexels License", "pexels").tier, "free_no_attr");
  assert.equal(sentiment.classifyLicense("MIT", "iconify").tier, "free_no_attr");

  assert.equal(sentiment.classifyLicense("CC BY 4.0", "openverse").tier, "cc_by");
  assert.equal(sentiment.classifyLicense("CC BY-SA 4.0", "wikimedia").tier, "cc_by");
  assert.equal(sentiment.classifyLicense("Unsplash License", "unsplash").tier, "cc_by");

  assert.equal(sentiment.classifyLicense("CC BY-NC 4.0", "openverse").tier, "blocked");
  assert.equal(sentiment.classifyLicense("CC BY-ND 3.0", "jamendo").tier, "blocked");
  assert.equal(sentiment.classifyLicense("All Rights Reserved", "unknown").tier, "blocked");
  assert.equal(sentiment.classifyLicense("", "unknown").tier, "blocked");

  var compiled = sentiment.compileProjectCredits([
    { id: "1", sourceId: "openverse", sourceName: "Openverse", title: "Cello CC0", author: "A", license: "CC0 1.0" },
    { id: "2", sourceId: "jamendo", sourceName: "Jamendo", title: "Piano Light", author: "B", license: "CC BY 4.0", pageUrl: "https://jamendo.com/track/2" },
    { id: "3", sourceId: "jamendo", sourceName: "Jamendo", title: "Blocked Track", author: "C", license: "CC BY-NC 4.0" }
  ]);
  assert.equal(compiled.freeCount, 1);
  assert.equal(compiled.ccByCount, 1);
  assert.ok(compiled.youtubeBlock.indexOf("Piano Light") !== -1);
  assert.equal(compiled.youtubeBlock.indexOf("Cello CC0"), -1);
  assert.equal(compiled.fullReport.indexOf("Blocked Track"), -1);
});

test("media-providers: normalizers handle all providers and strictly drop NC/ND/blocked items", function () {
  assert.equal(providersMod.PROVIDERS.length, 17);

  var ov = providersMod.normalizeByProvider("openverse", {
    results: [
      { id: "a", title: "Good CC0", license: "cc0", url: "https://cdn.freesound.org/a.mp3", thumbnail: "https://api.openverse.org/thumb.png", duration: 4000 },
      { id: "b", title: "Good BY", license: "by", license_version: "4.0", url: "https://cdn.freesound.org/b.mp3", duration: 5000 },
      { id: "c", title: "Bad NC", license: "by-nc", license_version: "4.0", url: "https://cdn.freesound.org/c.mp3" },
      { id: "d", title: "Evil Host", license: "cc0", url: "https://evil.example.com/d.mp3" }
    ]
  }, "music");
  assert.equal(ov.length, 2);
  assert.equal(ov[0].licenseInfo.tier, "free_no_attr");
  assert.equal(ov[0].previewUrl, "https://cdn.freesound.org/a.mp3", "audio previewUrl must be real audio URL, NEVER thumbnail PNG");
  assert.equal(ov[1].licenseInfo.tier, "cc_by");

  var met = providersMod.normalizeMetObject({
    objectID: 42, isPublicDomain: true, title: "Madonna", primaryImageSmall: "https://images.metmuseum.org/s.jpg",
    primaryImage: "https://images.metmuseum.org/l.jpg", objectURL: "https://www.metmuseum.org/art/42"
  });
  assert.ok(met && met.licenseInfo.tier === "free_no_attr");
  assert.equal(providersMod.normalizeMetObject({ objectID: 43, isPublicDomain: false, primaryImageSmall: "https://images.metmuseum.org/x.jpg" }), null);

  var ic = providersMod.normalizeByProvider("iconify", { icons: ["mdi:cross", "lucide:music"] }, "icon");
  assert.equal(ic.length, 2);
  assert.equal(ic[0].isSvg, true);

  var si = providersMod.normalizeSimpleIcons("YouTube");
  assert.equal(si.length, 1);
  assert.equal(si[0].licenseInfo.tier, "free_no_attr");

  // Incompetech (Kevin MacLeod) catalog matcher: parses duration/bpm/feel & official credit
  var incSample = [
    {
      title: "The Britons",
      filename: "The Britons.mp3",
      length: "00:05:07",
      instruments: "Lute, Recorder, Drums",
      bpm: "180",
      description: "Medieval tavern music.",
      feel: "Ren Faire, Medieval",
      isrc: "USUAN2600004",
      url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/The%20Britons.mp3",
      credit: '"The Britons" Kevin MacLeod (incompetech.com)\nLicensed under Creative Commons: By Attribution 4.0'
    },
    {
      title: "Calm Piano",
      filename: "Calm Piano.mp3",
      length: "00:02:30",
      instruments: "Piano",
      bpm: "72",
      description: "Soft peaceful piano.",
      feel: "Calming, Relaxed",
      isrc: "USUAN2600005",
      url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Calm%20Piano.mp3",
      credit: '"Calm Piano" Kevin MacLeod (incompetech.com)'
    }
  ];
  var incRes = providersMod.normalizeIncompetech(incSample, sentiment.expandSentimentQuery("piano calmo"), "music", 10);
  assert.ok(incRes.length >= 1);
  assert.equal(incRes[0].title, "Calm Piano");
  assert.equal(incRes[0].durationSec, 150);
  assert.equal(incRes[0].bpm, 72);
  assert.equal(incRes[0].licenseInfo.tier, "cc_by");
  assert.ok(incRes[0].attributionText.indexOf("Kevin MacLeod") !== -1);
  assert.equal(providersMod.normalizeIncompetech(incSample, sentiment.expandSentimentQuery("zzzznonexistent"), "music", 10).length, 2, "must provide curated fallback variety");

  // Generic/empty logo query returns 8 popular CC0 logos for immediate examples
  var siDefault = providersMod.normalizeSimpleIcons("");
  assert.ok(siDefault.length >= 6);

  // DEFAULT_CATEGORY_QUERIES covers every category & suggestAsYouType adapts to category
  assert.ok(sentiment.DEFAULT_CATEGORY_QUERIES && sentiment.DEFAULT_CATEGORY_QUERIES.ALL);
  sentiment.MEDIA_CATEGORIES.forEach(function (cat) {
    if (cat.id === "my_imports") {
      assert.equal(sentiment.DEFAULT_CATEGORY_QUERIES[cat.id], "", "my_imports defaults to empty (show all imported items)");
    } else {
      assert.ok(sentiment.DEFAULT_CATEGORY_QUERIES[cat.id], "missing default query for " + cat.id);
    }
    var catSug = sentiment.suggestAsYouType("", cat.id);
    assert.ok(catSug.suggestions.length >= 3, "expected broad initial suggestions for " + cat.id);
  });

  // Malformed/empty payloads never throw
  ["openverse", "wikimedia", "artic", "cleveland", "loc", "archive", "iconify", "nasa", "pixabay", "pexels", "freesound", "jamendo", "smithsonian", "unsplash"].forEach(function (pid) {
    assert.deepEqual(providersMod.normalizeByProvider(pid, null, "ALL"), []);
    assert.deepEqual(providersMod.normalizeByProvider(pid, { weird: 123 }, "ALL"), []);
  });
});

test("store: validates config, isolates secrets, recovers corrupt JSON, blocks proto pollution & builds HUB Bus payload", function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-store-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    assert.equal(st.getConfig().syncGlobalHubTheme, true, "global HUB theme sync must be ON by default");
    assert.equal(st.getConfig().previewVolume, 0.5, "default preview volume must start at 50%");
    assert.equal(st.getConfig().bgArtOpacity, 12, "default bg art opacity must be subtle 12%");
    ["caecilia-rubric", "cathedral-vitral", "christ-is-king", "christ-is-king-aurum", "gothic-relic", "wireframe-lowfi"].forEach(function (tid) {
      assert.equal(st.saveConfig({ themePreset: tid }).ok, true, "theme " + tid + " must be accepted");
    });
    assert.equal(st.saveConfig({ previewVolume: 0, bgArtOpacity: 0, engravingOpacity: 0 }).ok, true);
    assert.equal(st.getConfig().previewVolume, 0, "0% volume must persist cleanly");
    assert.equal(st.getConfig().bgArtOpacity, 0, "0% art opacity must persist cleanly");
    assert.equal(st.getConfig().engravingOpacity, 0, "0% opacity must persist cleanly");
    assert.equal(st.saveConfig({ previewVolume: 1.5 }).ok, false);
    assert.equal(st.saveConfig({ engravingOpacity: 99 }).ok, false);
    assert.equal(st.saveConfig({ aiMode: "hacked" }).ok, false);
    assert.equal(st.saveConfig(JSON.parse('{"__proto__":{"polluted":true}}')).ok, false);

    // Secrets stored separately and never reflected in status value
    assert.equal(st.saveSecret("gemini", "FAKE-TEST-VALUE-ONLY").ok, true);
    assert.equal(st.getSecretStatus().gemini, true);
    assert.equal(st.getSecrets().gemini, "FAKE-TEST-VALUE-ONLY");
    assert.equal(st.saveSecret("unknown_key", "abc").ok, false);

    // Corrupt config auto-recovers with backup
    var cfgPath = path.join(st.dataDir, "caecilia-config.json");
    fs.writeFileSync(cfgPath, "{broken!!", "utf8");
    assert.equal(st.getConfig().themePreset, "wireframe-lowfi", "arquivo corrompido volta do último backup, não do padrão");
    assert.ok(fs.readdirSync(st.dataDir).some(function (f) { return f.indexOf(".corrupt-") !== -1; }));

    // Favorites & HUB Bus payload
    assert.equal(st.saveMoodSearch("sagrado coral", "music").ok, true);
    var bus = st.buildHubBusPayload();
    assert.equal(bus.pluginId, "com.totustuusmariae.caecilia");
    assert.ok(bus.commands.length >= 5);

    // sanitizeProjectKey blocks traversal sequences and leading dashes/dots
    var safePk = st.sanitizeProjectKey("my..evil..proj");
    assert.equal(safePk.indexOf(".."), -1);
    assert.equal(st.sanitizeProjectKey("-bad").charAt(0) === "-", false);
    assert.equal(st.sanitizeProjectKey("..."), "default");

    // downloadDir & firstImportNoticeAccepted validation and effective directory helper
    assert.equal(st.getConfig().downloadDir, "");
    assert.equal(st.getConfig().firstImportNoticeAccepted, false);
    assert.equal(st.getEffectiveDownloadDir(), path.join(st.cacheDir, "verified"));
    var customDir = path.join(tmp, "custom-downloads");
    assert.equal(st.saveConfig({ downloadDir: customDir, firstImportNoticeAccepted: true }).ok, true);
    assert.equal(st.getEffectiveDownloadDir(), path.resolve(customDir));
    assert.equal(st.saveConfig({ downloadDir: "\\\\attacker\\share\\evil" }).ok, false);
    assert.equal(st.saveConfig({ downloadDir: "C:\\tmp\\..\\evil" }).ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("ai-advisor: local heuristic, MCP pack roundtrip, and Gemini opt-in header-only enforcement", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-ai-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var tl = {
      sequenceName: "Documentario Catedral",
      cutsPerMin: 8,
      avgClipDurSec: 7.5,
      hasAudioTrackContent: true,
      clipNames: ["nave_candle.mp4", "archival_1648.jpg"],
      markers: [{ sec: 12, name: "Virada sagrada emocionante", comments: "" }]
    };
    var local = aiMod.analyzeLocal(tl, "Durante séculos a catedral permaneceu de pé em silêncio e oração.");
    assert.equal(local.mode, "local");
    assert.equal(local.avoidVocals, true);
    assert.ok(local.recommendedQueries.length === 4);

    // MCP context pack write & read
    var pack = aiMod.createMcpContextPack(st, tl, "texto teste", []);
    assert.ok(fs.existsSync(pack.requestPath));
    assert.equal(aiMod.readMcpResponsePack(st).ok, false);
    fs.writeFileSync(pack.responsePath, JSON.stringify({
      dominantMood: "Solene & Crescente",
      bpmRange: [66, 86],
      avoidVocals: true,
      compass: { x: 0.3, y: -0.1 },
      summaryPtBr: "Resumo vindo do MCP.",
      recommendedQueries: [{ category: "music", label: "Cordas", query: "strings sacred", reason: "Clima" }]
    }), "utf8");
    var readBack = aiMod.readMcpResponsePack(st);
    assert.equal(readBack.ok, true);
    assert.equal(readBack.result.mode, "mcp");

    // Gemini MUST refuse without optIn
    await assert.rejects(function () {
      return aiMod.analyzeWithGemini({ optIn: false, apiKey: "TESTKEY123", timelineInfo: tl });
    }, /Consentimento/i);

    // Gemini MUST send key in x-goog-api-key header, NEVER query string
    var capturedUrl = "";
    var capturedHeaders = null;
    var gem = await aiMod.analyzeWithGemini({
      optIn: true,
      apiKey: "TESTKEY123",
      model: "gemini-3.5-flash-lite",
      timelineInfo: tl,
      transcriptText: "Cena épica de superação",
      transport: function (url, reqOpts) {
        capturedUrl = url;
        capturedHeaders = reqOpts.headers;
        return {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ dominantMood: "Épico", bpmRange: [100, 128], avoidVocals: true, compass: { x: 0.5, y: 0.8 }, summaryPtBr: "OK", recommendedQueries: [] }) }] } }]
          })
        };
      }
    });
    assert.equal(gem.mode, "gemini");
    assert.equal(capturedUrl.indexOf("TESTKEY123"), -1, "API key must NEVER appear in URL");
    assert.equal(capturedHeaders["x-goog-api-key"], "TESTKEY123");

    // Hostile framePaths (UNC, traversal, dash-prefix, non-image ext) must be ignored silently without reading disk
    var txtFrame = path.join(tmp, "secret.txt");
    fs.writeFileSync(txtFrame, "DO_NOT_UPLOAD", "utf8");
    var capturedBody = null;
    await aiMod.analyzeWithGemini({
      optIn: true,
      apiKey: "TESTKEY123",
      model: "gemini-3.5-flash-lite",
      timelineInfo: tl,
      transcriptText: "Teste seguro",
      framePaths: [
        "\\\\attacker\\share\\x.png",
        "../../../etc/passwd",
        "-flag.png",
        txtFrame
      ],
      transport: function (_url, reqOpts) {
        capturedBody = JSON.parse(reqOpts.body);
        return {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ dominantMood: "Calmo", bpmRange: [60, 80], avoidVocals: true, compass: { x: 0, y: 0 }, summaryPtBr: "OK", recommendedQueries: [] }) }] } }]
          })
        };
      }
    });
    var sentParts = capturedBody.contents[0].parts;
    assert.equal(sentParts.length, 1, "hostile framePaths must never be attached as inlineData");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("media-providers: resolves NASA collection.json MP4 videos and Archive.org direct video files", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-vid-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var hub = providersMod.createMediaHub({
      store: st,
      transport: function (url) {
        if (url.indexOf("images-api.nasa.gov/search") !== -1) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              collection: {
                items: [{
                  href: "https://images-assets.nasa.gov/video/apollo11/collection.json",
                  data: [{ nasa_id: "apollo11", title: "Apollo 11 Launch", media_type: "video", date_created: "1969-07-16" }],
                  links: [{ href: "https://images-assets.nasa.gov/video/apollo11/apollo11~thumb.jpg" }]
                }]
              }
            })
          };
        }
        if (url.indexOf("collection.json") !== -1) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify([
              "https://images-assets.nasa.gov/video/apollo11/apollo11~orig.mp4",
              "https://images-assets.nasa.gov/video/apollo11/apollo11~medium.mp4",
              "https://images-assets.nasa.gov/video/apollo11/apollo11~small.mp4",
              "https://images-assets.nasa.gov/video/apollo11/apollo11~thumb.jpg"
            ])
          };
        }
        if (url.indexOf("archive.org/advancedsearch.php") !== -1) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              response: {
                docs: [{
                  identifier: "classic-film-01",
                  title: "Classic Film",
                  mediatype: "movies",
                  licenseurl: "https://creativecommons.org/publicdomain/mark/1.0/"
                }]
              }
            })
          };
        }
        if (url.indexOf("archive.org/metadata/classic-film-01/files") !== -1) {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              result: [
                { name: "classic-film-01__ia_thumb.jpg", size: "12000" },
                { name: "classic-film-01.mp4", size: "12000000" }
              ]
            })
          };
        }
        return { statusCode: 404, headers: {}, body: "{}" };
      }
    });

    var res = await hub.search({ query: "space", category: "video", providerIds: ["nasa", "archive"] });
    var nasaVid = res.freeNoAttr.find(function (x) { return x.sourceId === "nasa"; });
    var archVid = res.freeNoAttr.find(function (x) { return x.sourceId === "archive"; });
    assert.ok(nasaVid, "NASA video should be returned after collection.json resolution");
    assert.ok(/\.mp4$/i.test(nasaVid.downloadUrl), "NASA downloadUrl must be resolved MP4, NOT thumb JPG");
    assert.ok(nasaVid.videoPreviewUrl.indexOf("~small.mp4") !== -1);
    assert.ok(/\.jpg$/i.test(nasaVid.thumbUrl));
    assert.ok(archVid, "Archive.org video should be returned after /metadata/files resolution");
    assert.ok(archVid.downloadUrl.indexOf("classic-film-01.mp4") !== -1);
    assert.ok(archVid.videoPreviewUrl.indexOf("classic-film-01.mp4") !== -1);
    assert.ok(archVid.thumbUrl.indexOf("/services/img/classic-film-01") !== -1);

    // Archive.org query MUST include license filter and smart fallback triggers when 0 results
    var seenArchiveUrls = [];
    var fbHub = providersMod.createMediaHub({
      store: st,
      transport: function (url) {
        if (url.indexOf("archive.org/advancedsearch.php") !== -1) {
          seenArchiveUrls.push(decodeURIComponent(url));
          if (url.indexOf("zzzzrare") !== -1) {
            return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ response: { docs: [] } }) };
          }
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              response: {
                docs: [{ identifier: "sfx-fb", title: "Fallback Whoosh", mediatype: "audio", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }]
              }
            })
          };
        }
        if (url.indexOf("archive.org/metadata/sfx-fb/files") !== -1) {
          return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ result: [{ name: "whoosh.mp3", size: "50000" }] }) };
        }
        return { statusCode: 404, headers: {}, body: "{}" };
      }
    });
    var fbRes = await fbHub.search({ query: "zzzzrare", category: "sfx", providerIds: ["archive"] });
    assert.ok(seenArchiveUrls.some(function (u) { return u.indexOf("licenseurl:*publicdomain*") !== -1; }));
    assert.equal(fbRes.usedFallback, true);
    assert.ok(fbRes.totalVisible >= 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("sentiment-engine: papel -> paper (no vintage/BPM), engraçada -> funny, rock -> rock music genre", function () {
  var papelExp = sentiment.expandSentimentQuery("papel", "texture");
  assert.equal(papelExp.searchQuery, "paper");
  assert.equal(papelExp.bpmRange, null, "texture category must never show BPM");
  assert.equal(papelExp.matchedFamilies.some(function (f) { return f.id === "vintage"; }), false, "papel must NOT expand to vintage");
  assert.ok(papelExp.expandedTerms.indexOf("paper") !== -1);
  assert.ok(papelExp.expandedTerms.indexOf("parchment") !== -1);

  var funnyExp = sentiment.expandSentimentQuery("engraçada", "music");
  assert.equal(funnyExp.searchQuery, "funny");
  assert.ok(funnyExp.matchedFamilies.some(function (f) { return f.id === "funny"; }));
  assert.ok(funnyExp.expandedTerms.indexOf("humorous") !== -1);
  assert.ok(funnyExp.bpmRange && funnyExp.bpmRange[0] >= 90);

  var rockExp = sentiment.expandSentimentQuery("rock", "music");
  assert.equal(rockExp.searchQuery, "rock");
  assert.equal(rockExp.apiMusicQuery, "rock music");
  assert.ok(rockExp.matchedGenres && rockExp.matchedGenres[0].incompetechGenres.indexOf("19") !== -1);

  // Compass zone description
  var z1 = sentiment.describeCompassZone(0.8, 0.7);
  assert.ok(z1.label.indexOf("Alegre") !== -1);
  var z2 = sentiment.describeCompassZone(-0.8, -0.7);
  assert.ok(z2.label.indexOf("Triste") !== -1);
});

test("lexicon-consensus: multi-dictionary weighted vote picks consensus term and caches result", async function () {
  var lexicon = require(path.join(ROOT, "plugins", "caecilia", "lib", "lexicon-consensus.js"));
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-lex-"));
  try {
    var st = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var vote = lexicon.computeConsensus([
      { source: "wiktionary_pt", weight: 2, terms: ["paper", "role"] },
      { source: "wiktionary_en", weight: 2, terms: ["paper", "document"] },
      { source: "mymemory", weight: 1, terms: ["debt security", "paper"] }
    ]);
    assert.equal(vote.en, "paper");
    assert.equal(vote.sourcesAgreed, 3);

    var hits = 0;
    var resolved = await lexicon.resolveWordConsensus("caderno", {
      store: st,
      transport: function (url) {
        hits++;
        if (isHost(url, "pt.wiktionary.org")) {
          return { statusCode: 200, body: JSON.stringify({ parse: { wikitext: { "*": "{{trad|en|notebook}}\n{{trad|en|pad}}" } } }) };
        }
        if (isHost(url, "en.wiktionary.org")) {
          return { statusCode: 200, body: JSON.stringify({ parse: { wikitext: { "*": "==Portuguese==\n# [[notebook]]\n# [[exercise book]]" } } }) };
        }
        if (isHost(url, "api.mymemory.translated.net")) {
          return { statusCode: 200, body: JSON.stringify({ responseData: { translatedText: "notebook" }, matches: [{ translation: "notebook" }] }) };
        }
        if (isHost(url, "api.dictionaryapi.dev")) {
          return { statusCode: 200, body: JSON.stringify([{ word: "notebook", meanings: [{ synonyms: ["journal", "notepad"] }] }]) };
        }
        if (isHost(url, "api.datamuse.com")) {
          return { statusCode: 200, body: JSON.stringify([{ word: "diary" }, { word: "pad" }]) };
        }
        return { statusCode: 404, body: "{}" };
      }
    });
    assert.ok(resolved);
    assert.equal(resolved.en, "notebook");
    assert.equal(resolved.sourcesAgreed, 3);
    assert.equal(resolved.verifiedByDict, true);
    assert.ok(resolved.synonyms.indexOf("journal") !== -1);

    // Second call uses persistent cache (0 network hits)
    var hitsBefore = hits;
    var cached = await lexicon.resolveWordConsensus("caderno", { store: st });
    assert.equal(hits, hitsBefore);
    assert.equal(cached.en, "notebook");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("verifyApiKey: Pixabay valid/invalid/rate_limited and Gemini header-only without secret leak", async function () {
  var okRes = await providersMod.verifyApiKey("pixabay", "FAKE-KEY-123", {
    transport: function (url) {
      assert.ok(url.indexOf("pixabay.com/api/") !== -1);
      return { statusCode: 200, body: JSON.stringify({ hits: [{ id: 1 }, { id: 2 }, { id: 3 }] }) };
    }
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, "valid");
  assert.equal(okRes.sampleCount, 3);
  assert.ok(okRes.scopePtBr.indexOf("Vídeos") !== -1);

  var invRes = await providersMod.verifyApiKey("pixabay", "BAD-KEY-999", {
    transport: function () { return { statusCode: 400, body: JSON.stringify({ error: "invalid key" }) }; }
  });
  assert.equal(invRes.ok, false);
  assert.equal(invRes.status, "invalid");

  var rlRes = await providersMod.verifyApiKey("pixabay", "LIMIT-KEY-999", {
    transport: function () { return { statusCode: 429, body: "{}" }; }
  });
  assert.equal(rlRes.ok, false);
  assert.equal(rlRes.status, "rate_limited");

  var gemSecret = "VERY-FAKE-GEM-SECRET-000";
  var gemRes = await providersMod.verifyApiKey("gemini", gemSecret, {
    transport: function (url, reqOpts) {
      assert.equal(url.indexOf(gemSecret), -1, "Gemini key must NEVER be in URL query string");
      assert.equal(reqOpts.headers["x-goog-api-key"], gemSecret);
      throw new Error("Network boom with " + gemSecret);
    }
  });
  assert.equal(gemRes.ok, false);
  assert.equal(gemRes.message.indexOf(gemSecret), -1, "Error message must scrub API key");
});
