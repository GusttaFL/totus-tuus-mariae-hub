"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var isHost = require("./helpers/url-host.js");
var fs = require("fs");
var path = require("path");
var os = require("os");

var ROOT = path.resolve(__dirname, "..");
var core = require(path.join(ROOT, "packages", "core-bridge"));
var sec = require(path.join(ROOT, "plugins", "caecilia", "lib", "source-security.js"));
var storeMod = require(path.join(ROOT, "plugins", "caecilia", "lib", "caecilia-store.js"));

test("source-security: blocks SSRF private/loopback/link-local/IPv4-mapped IPs", function () {
  var blocked = [
    "0.0.0.0", "10.0.0.1", "10.255.255.254",
    "100.64.0.1", "127.0.0.1", "127.1.2.3",
    "169.254.169.254", "172.16.0.1", "172.31.255.254",
    "192.168.1.10", "224.0.0.1", "240.0.0.1",
    "::", "::1", "fc00::1", "fd12::1", "fe80::1", "fe80::1%eth0", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:192.168.0.1", "::ffff:7f00:1", "not-an-ip"
  ];
  for (var i = 0; i < blocked.length; i++) {
    assert.equal(sec.isPrivateOrReservedIp(blocked[i]), true, "should block " + blocked[i]);
  }
  assert.equal(sec.isPrivateOrReservedIp("8.8.8.8"), false);
  assert.equal(sec.isPrivateOrReservedIp("151.101.1.140"), false);
  assert.equal(sec.isPrivateOrReservedIp("2606:2800:220:1:248:1893:25c8:1946"), false);
});

test("source-security: strict HTTPS allowlist, port, credentials, and bare IP checks", function () {
  assert.equal(sec.validateProviderUrl("https://api.openverse.org/v1/audio/", "openverse").ok, true);
  assert.equal(sec.validateProviderUrl("http://api.openverse.org/v1/audio/", "openverse").ok, false);
  assert.equal(sec.validateProviderUrl("https://evil.example.com/v1/audio/", "openverse").ok, false);
  assert.equal(sec.validateProviderUrl("https://api.openverse.org.evil.com/x", "openverse").ok, false);
  assert.equal(sec.validateProviderUrl("https://user:pass@api.openverse.org/v1/audio/", "openverse").ok, false);
  assert.equal(sec.validateProviderUrl("https://api.openverse.org:8443/v1/audio/", "openverse").ok, false);
  assert.equal(sec.validateProviderUrl("https://127.0.0.1/v1/audio/", "openverse").ok, false);
  assert.equal(sec.validateProviderUrl("https://api.openverse.org/x", "met").ok, false);
  assert.equal(sec.validateProviderUrl("https://images.metmuseum.org/a.jpg", "met").ok, true);
  assert.equal(sec.validateProviderUrl("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", "gemini").ok, true);
  assert.equal(sec.validateProviderUrl("https://generativelanguage.googleapis.com/x", "openverse").ok, false);
});

test("source-security: magic bytes block MZ/ELF/ZIP/PDF/HTML/polyglots and accept valid media", function () {
  assert.equal(sec.inspectMagicBytes(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), "image").ok, false);
  assert.equal(sec.inspectMagicBytes(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]), "audio").ok, false);
  assert.equal(sec.inspectMagicBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), "image").ok, false);
  assert.equal(sec.inspectMagicBytes(Buffer.from("%PDF-1.7\nhello"), "image").ok, false);
  assert.equal(sec.inspectMagicBytes(Buffer.from("<!DOCTYPE html><html><body>hacked</body></html>"), "image").ok, false);

  // Polyglot JPEG containing <script> tag in header/tail
  var polyJpg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from("<script>alert(1)</script>")
  ]);
  assert.equal(sec.inspectMagicBytes(polyJpg, "image").ok, false);

  // Valid PNG, JPEG, MP3(ID3), WAV, OGG, FLAC, MP4, SVG
  assert.equal(sec.inspectMagicBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]), "image").detectedExt, ".png");
  assert.equal(sec.inspectMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]), "image").detectedExt, ".jpg");
  assert.equal(sec.inspectMagicBytes(Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x20"), "audio").detectedExt, ".mp3");
  assert.equal(sec.inspectMagicBytes(Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt "), "audio").detectedExt, ".wav");
  assert.equal(sec.inspectMagicBytes(Buffer.from("OggS\x00\x02\x00\x00"), "audio").detectedExt, ".ogg");
  assert.equal(sec.inspectMagicBytes(Buffer.from("fLaC\x00\x00\x00\x22"), "audio").detectedExt, ".flac");
  assert.equal(sec.inspectMagicBytes(Buffer.from("\x00\x00\x00\x18ftypmp42"), "video").detectedExt, ".mp4");
  assert.equal(sec.inspectMagicBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>'), "svg").detectedExt, ".svg");
});

test("source-security: linear O(N) SVG sanitizer strips XSS, foreignObject, events, external refs & @import", function () {
  var evilSvg = [
    '<?xml version="1.0"?>',
    '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" width="24" height="24">',
    '<script>evil()</script>',
    '<foreignObject><body onload="pwn()"></body></foreignObject>',
    '<style>@import url("https://evil.com/x.css");</style>',
    '<a href="javascript:alert(2)"><path d="M0 0h10" onclick="boom()"/></a>',
    '<image href="https://evil.com/track.png" width="10" height="10"/>',
    '<use xlink:href="#ok"/>',
    '<circle id="ok" cx="12" cy="12" r="8" fill="#fff"/>',
    '</svg>'
  ].join("\n");

  var res = sec.sanitizeSvgContent(evilSvg);
  assert.equal(res.ok, true);
  assert.ok(res.removedCount >= 5);
  assert.equal(/<script/i.test(res.svg), false);
  assert.equal(/foreignobject/i.test(res.svg), false);
  assert.equal(/onload=/i.test(res.svg), false);
  assert.equal(/onclick=/i.test(res.svg), false);
  assert.equal(/javascript:/i.test(res.svg), false);
  assert.equal(/@import/i.test(res.svg), false);
  assert.equal(/evil\.com/i.test(res.svg), false);
  assert.ok(res.svg.indexOf('xlink:href="#ok"') !== -1);
  assert.ok(res.svg.indexOf('<circle id="ok"') !== -1);

  // Oversized SVG rejected cleanly
  var big = "<svg>" + "a".repeat(2 * 1024 * 1024 + 50) + "</svg>";
  assert.equal(sec.sanitizeSvgContent(big).ok, false);
});

test("source-security: download quarantine rejects rogue redirect, EXE payload, oversize and cleans .part", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-sec-"));
  try {
    // 1. Rogue redirect to evil domain
    await assert.rejects(function () {
      return sec.downloadToQuarantineAndVerify("https://images.metmuseum.org/art.jpg", {
        providerId: "met",
        kind: "image",
        cacheDir: tmp,
        transport: function () {
          return { statusCode: 302, headers: { location: "https://evil.attacker.example/payload.jpg" }, body: "" };
        }
      });
    }, /allowlist/i);

    // 2. EXE disguised as PNG
    await assert.rejects(function () {
      return sec.downloadToQuarantineAndVerify("https://images.metmuseum.org/art.png", {
        providerId: "met",
        kind: "image",
        cacheDir: tmp,
        transport: function () {
          return { statusCode: 200, headers: { "content-type": "image/png" }, body: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]) };
        }
      });
    }, /Executável/i);

    // 3. Oversized payload
    await assert.rejects(function () {
      return sec.downloadToQuarantineAndVerify("https://images.metmuseum.org/huge.png", {
        providerId: "met",
        kind: "image",
        maxBytes: 100,
        cacheDir: tmp,
        transport: function () {
          return { statusCode: 200, headers: {}, body: Buffer.alloc(250, 0x41) };
        }
      });
    }, /limite/i);

    // Quarantine folder must have ZERO leftover .part files
    var qDir = path.join(tmp, ".quarantine");
    var qFiles = fs.existsSync(qDir) ? fs.readdirSync(qDir) : [];
    assert.equal(qFiles.length, 0, "quarantine .part files must be cleaned up");

    // 4. Legitimate SVG gets sanitized + verified + SHA-256 hashed
    var good = await sec.downloadToQuarantineAndVerify("https://cdn.simpleicons.org/youtube/ffffff", {
      providerId: "simpleicons",
      kind: "svg",
      cacheDir: tmp,
      filePrefix: "yt",
      transport: function () {
        return {
          statusCode: 200,
          headers: { "content-type": "image/svg+xml" },
          body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M0 0h10"/></svg>'
        };
      }
    });
    assert.equal(good.ok, true);
    assert.equal(good.ext, ".svg");
    assert.equal(good.svgSanitizedNodes >= 1, true);
    assert.ok(fs.existsSync(good.path));
    assert.equal(/<script/i.test(fs.readFileSync(good.path, "utf8")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("watchdog: auto-quarantines compromised provider (HTML spoof & rogue redirect) and releases only when clean", async function () {
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-wd-"));
  try {
    var store = storeMod.createCaeciliaStore({ core: core, baseDir: tmp });
    var spoofed = true;
    var wd = sec.createSourceWatchdog({
      store: store,
      transport: function (url) {
        if (isHost(url, "openverse.org")) {
          if (spoofed) {
            return { statusCode: 200, headers: { "content-type": "text/html" }, body: "<!DOCTYPE html><html><script>phish()</script></html>" };
          }
          return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ results: [] }) };
        }
        if (isHost(url, "metmuseum.org")) {
          return { statusCode: 302, headers: { location: "https://hijacked.example.net/steal" }, body: "" };
        }
        return { statusCode: 200, headers: { "content-type": "application/json" }, body: "{}" };
      }
    });

    var r1 = await wd.probeProvider("openverse");
    assert.equal(r1.status, "quarantined");
    assert.equal(wd.isQuarantined("openverse"), true);

    var r2 = await wd.probeProvider("met");
    assert.equal(r2.status, "quarantined");

    // Releasing while still spoofed MUST stay quarantined
    var relFail = await wd.releaseQuarantine("openverse");
    assert.equal(relFail.ok, false);
    assert.equal(wd.isQuarantined("openverse"), true);

    // Fix upstream response and release succeeds
    spoofed = false;
    var relOk = await wd.releaseQuarantine("openverse");
    assert.equal(relOk.ok, true);
    assert.equal(wd.isQuarantined("openverse"), false);

    // Cloudflare/WAF HTTP 403 returning HTML challenge MUST be degraded, NOT quarantined!
    var wafWd = sec.createSourceWatchdog({
      store: store,
      transport: function () {
        return { statusCode: 403, headers: { "content-type": "text/html" }, body: "<!DOCTYPE html><html><title>Just a moment...</title></html>" };
      }
    });
    var wafRes = await wafWd.probeProvider("artic");
    assert.equal(wafRes.status, "degraded");
    assert.equal(wafWd.isQuarantined("artic"), false);

    // Verify Openverse & Incompetech allow real upstream audio hosts
    assert.equal(sec.isHostInAllowlist("cdn.freesound.org", "openverse"), true);
    assert.equal(sec.isHostInAllowlist("prod-1.storage.jamendo.com", "openverse"), true);
    assert.equal(sec.isHostInAllowlist("upload.wikimedia.org", "openverse"), true);
    assert.equal(sec.isHostInAllowlist("incompetech.com", "incompetech"), true);

    // Verify persistence in watchdog-state.json
    var reloaded = store.getWatchdogState();
    assert.equal(reloaded.providers.met.status, "quarantined");
    assert.equal(reloaded.providers.openverse.status, "healthy");
    assert.equal(reloaded.providers.artic.status, "degraded");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("source-security: blocks UNC, traversal, and dash-prefixed paths in cacheDir and Defender scan", async function () {
  var transportCalled = false;
  var badDirs = ["\\\\attacker\\share\\cache", "C:\\tmp\\..\\evil", "-flag"];
  for (var i = 0; i < badDirs.length; i++) {
    await assert.rejects(function () {
      return sec.downloadToQuarantineAndVerify("https://images.metmuseum.org/art.png", {
        providerId: "met",
        kind: "image",
        cacheDir: badDirs[i],
        transport: function () {
          transportCalled = true;
          return { statusCode: 200, headers: {}, body: Buffer.from([0x89, 0x50, 0x4e, 0x47]) };
        }
      });
    }, function (err) {
      return err && err.code === "TTM_PATH_BLOCKED";
    }, "should reject hostile cacheDir: " + badDirs[i]);
  }
  assert.equal(transportCalled, false, "must reject invalid cacheDir before issuing any network request");

  var badScanPaths = ["\\\\attacker\\share\\x.png", "-ScanType", path.join(os.tmpdir(), "nonexistent-ttm-scan-file.png")];
  for (var j = 0; j < badScanPaths.length; j++) {
    var sr = await sec.scanWithDefenderIfEnabled(badScanPaths[j], {
      enabled: true,
      mpCmdRunPath: process.execPath // ensures CLI availability check passes so path validation runs
    });
    assert.equal(sr.clean, false, "should block hostile/missing Defender scan path: " + badScanPaths[j]);
    assert.equal(sr.status, "invalid_path");
  }
});

test("source-security: extended video magic bytes, fast Range preview with WAV patch, and custom destDir", async function () {
  // Extended video formats accepted; JPEG/EXE still rejected as video
  assert.equal(sec.inspectMagicBytes(Buffer.from("OggS\x00\x02\x00\x00\x00"), "video").detectedExt, ".ogv");
  assert.equal(sec.inspectMagicBytes(Buffer.from("\x00\x00\x00\x14moov\x00\x00"), "video").detectedExt, ".mov");
  assert.equal(sec.inspectMagicBytes(Buffer.from("RIFF\x24\x00\x00\x00AVI LIST"), "video").detectedExt, ".avi");
  assert.equal(sec.inspectMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]), "video").ok, false);

  // Build valid minimal WAV claiming 10000 bytes of audio data, truncate to 120 bytes
  var wav = Buffer.alloc(120, 0);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(10036, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(10000, 40);

  var seenRangeHeader = "";
  var prevRes = await sec.secureRequestPreview("https://cdn.freesound.org/sample.wav", {
    providerId: "openverse",
    kind: "audio",
    maxPreviewBytes: 128 * 1024,
    transport: function (_u, reqOpts) {
      seenRangeHeader = reqOpts.headers.Range || "";
      return {
        statusCode: 206,
        headers: { "content-range": "bytes 0-119/10044" },
        body: wav
      };
    }
  });
  assert.equal(seenRangeHeader.indexOf("bytes=0-"), 0);
  assert.equal(prevRes.partial, true);
  assert.equal(prevRes.detectedExt, ".wav");
  assert.equal(prevRes.body.readUInt32LE(4), 120 - 8, "RIFF size must be patched to truncated buffer length");
  assert.equal(prevRes.body.readUInt32LE(40), 120 - 44, "data chunk size must be patched to actual received bytes");

  // Preview rejects disguised HTML / EXE
  await assert.rejects(function () {
    return sec.secureRequestPreview("https://cdn.freesound.org/evil.wav", {
      providerId: "openverse",
      kind: "audio",
      transport: function () {
        return { statusCode: 200, headers: {}, body: Buffer.from("<!DOCTYPE html><html><script>bad()</script></html>") };
      }
    });
  }, function (err) { return err && err.code === "TTM_MAGIC_BLOCKED"; });

  // Custom destDir saves file in chosen folder and rejects hostile UNC/traversal destDir
  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-cc-dest-"));
  var customDest = path.join(tmp, "meu-acervo");
  try {
    var dl = await sec.downloadToQuarantineAndVerify("https://images.metmuseum.org/art.png", {
      providerId: "met",
      kind: "image",
      cacheDir: path.join(tmp, "cache"),
      destDir: customDest,
      filePrefix: "Mapa_Brasil_1680",
      transport: function () {
        return { statusCode: 200, headers: {}, body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]) };
      }
    });
    assert.equal(path.dirname(dl.path), path.resolve(customDest));
    assert.ok(path.basename(dl.path).indexOf("Mapa_Brasil_1680-") === 0);

    await assert.rejects(function () {
      return sec.downloadToQuarantineAndVerify("https://images.metmuseum.org/art.png", {
        providerId: "met",
        kind: "image",
        cacheDir: path.join(tmp, "cache"),
        destDir: "\\\\attacker\\share\\out",
        transport: function () {
          return { statusCode: 200, headers: {}, body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]) };
        }
      });
    }, function (err) { return err && err.code === "TTM_PATH_BLOCKED"; });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
