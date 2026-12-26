"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var zlib = require("zlib");
var http = require("http");

var hub = require("../hub/hub-manager.js");
var hubServer = require("../hub/hub-server.js");
var core = require("../packages/core-bridge");

// Pure-Node helper to build a minimal valid ZIP buffer for testing (supports deflate)
function buildZip(entries) {
  var localParts = [];
  var cdParts = [];
  var offset = 0;

  for (var i = 0; i < entries.length; i++) {
    var nameBuf = Buffer.from(entries[i].name, "utf8");
    var rawData = Buffer.isBuffer(entries[i].data) ? entries[i].data : Buffer.from(String(entries[i].data || ""), "utf8");
    var compData = zlib.deflateRawSync(rawData);

    var lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(compData.length, 18);
    lh.writeUInt32LE(rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compData);

    var cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compData.length, 20);
    cd.writeUInt32LE(rawData.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compData.length;
  }

  var cdBuf = Buffer.concat(cdParts);
  var eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat(localParts.concat([cdBuf, eocd]));
}

test("hub-manager: installs valid plugin zip with SHA-256 and detects updates", function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-hub-test-"));
  try {
    var manifestJson = JSON.stringify({ id: "com.totustuusmariae.augustinus", name: "Augustinus", version: "1.0.0" });
    var zip = buildZip([{ name: "hub.manifest.json", data: manifestJson }]);
    var hash = hub.sha256Hex(zip);

    // Bad hash rejected
    assert.throws(function () {
      hub.installFromZipBuffer("com.totustuusmariae.augustinus", zip, { expectedSha256: "0000", extensionsDir: tmpDir });
    });

    // Valid install
    var res = hub.installFromZipBuffer("com.totustuusmariae.augustinus", zip, { expectedSha256: hash, extensionsDir: tmpDir });
    assert.equal(res.ok, true);
    assert.ok(fs.existsSync(path.join(tmpDir, "com.totustuusmariae.augustinus", "hub.manifest.json")));

    // Catalog status detects installed vs update_available
    var st1 = hub.computeCatalogStatus({ plugins: [{ id: "com.totustuusmariae.augustinus", name: "Augustinus", version: "1.0.0" }] }, tmpDir);
    assert.equal(st1[0].status, "installed");
    var st2 = hub.computeCatalogStatus({ plugins: [{ id: "com.totustuusmariae.augustinus", name: "Augustinus", version: "1.1.0" }] }, tmpDir);
    assert.equal(st2[0].status, "update_available");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("hub-manager: blocks zip-slip path traversal and oversized decompression", function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-hub-sec-"));
  try {
    var evilZip = buildZip([{ name: "../escape.txt", data: "pwn" }]);
    assert.throws(function () {
      hub.installFromZipBuffer("com.totustuusmariae.augustinus", evilZip, {
        expectedSha256: hub.sha256Hex(evilZip),
        extensionsDir: tmpDir
      });
    }, /Zip-slip/i);

    var bigData = Buffer.alloc(1024 * 64, "A");
    var bigZip = buildZip([{ name: "big.txt", data: bigData }]);
    assert.throws(function () {
      hub.installFromZipBuffer("com.totustuusmariae.augustinus", bigZip, {
        expectedSha256: hub.sha256Hex(bigZip),
        extensionsDir: tmpDir,
        maxEntryBytes: 1024
      });
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("hub-server: enforces loopback security headers/token and installs plugin from local dist", async function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-hubsrv-"));
  var extDir = path.join(tmpDir, "extensions");
  var distDir = path.join(tmpDir, "dist");
  var dataDir = path.join(tmpDir, "appdata");
  fs.mkdirSync(extDir, { recursive: true });
  fs.mkdirSync(distDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  var augManifestJson = JSON.stringify({ id: "com.totustuusmariae.augustinus", name: "Augustinus", version: "1.0.0" });
  var augZip = buildZip([{ name: "hub.manifest.json", data: augManifestJson }]);
  var augHash = hub.sha256Hex(augZip);
  fs.writeFileSync(path.join(distDir, "com.totustuusmariae.augustinus-1.0.0.zip"), augZip);

  var aqManifestJson = JSON.stringify({ id: "com.totustuusmariae.aquinas", name: "Aquinas", version: "1.0.0" });
  var aqZip = buildZip([{ name: "hub.manifest.json", data: aqManifestJson }]);
  var aqHash = hub.sha256Hex(aqZip);
  fs.writeFileSync(path.join(distDir, "com.totustuusmariae.aquinas-1.0.0.zip"), aqZip);

  var catalogPath = path.join(tmpDir, "catalog.json");
  fs.writeFileSync(catalogPath, JSON.stringify({
    plugins: [
      {
        id: "com.totustuusmariae.augustinus",
        name: "Augustinus",
        version: "1.0.0",
        fileName: "com.totustuusmariae.augustinus-1.0.0.zip",
        downloadUrl: "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/augustinus-v1.0.0/com.totustuusmariae.augustinus-1.0.0.zip",
        sha256: augHash
      },
      {
        id: "com.totustuusmariae.aquinas",
        name: "Aquinas",
        version: "1.0.0",
        fileName: "com.totustuusmariae.aquinas-1.0.0.zip",
        downloadUrl: "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/aquinas-v1.0.0/com.totustuusmariae.aquinas-1.0.0.zip",
        sha256: aqHash
      }
    ]
  }));

  var srv = hubServer.createHubServer({
    catalogPath: catalogPath,
    extensionsDir: extDir,
    distDir: distDir,
    storage: core.createStorage({ baseDir: dataDir, pluginId: "com.totustuusmariae.augustinus" }),
    skipOverlayKill: true,
    skipRegistry: true
  });

  function req(method, p, headers, body) {
    return new Promise(function (resolve, reject) {
      var r = http.request({
        hostname: "127.0.0.1",
        port: info.port,
        path: p,
        method: method,
        headers: headers || {}
      }, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          var txt = Buffer.concat(chunks).toString("utf8");
          var json = null;
          try { json = JSON.parse(txt); } catch (_e) {}
          resolve({ status: res.statusCode, headers: res.headers, text: txt, json: json });
        });
      });
      r.on("error", reject);
      if (body) r.write(body);
      r.end();
    });
  }

  var info = await srv.start(0);
  try {
    // Reject bad Host, Origin: null, external Origin, OPTIONS, missing token, query token
    assert.equal((await req("GET", "/api/hub/status", { Host: "evil.test:" + info.port, "X-TTM-Hub-Token": info.token })).status, 403);
    assert.equal((await req("GET", "/api/hub/status", { Origin: "null", "X-TTM-Hub-Token": info.token })).status, 403);
    assert.equal((await req("GET", "/api/hub/status", { Origin: "https://evil.test", "X-TTM-Hub-Token": info.token })).status, 403);
    assert.equal((await req("OPTIONS", "/api/hub/status", { "X-TTM-Hub-Token": info.token })).status, 403);
    assert.equal((await req("GET", "/api/hub/status", {})).status, 401);
    assert.equal((await req("GET", "/api/hub/status?token=" + info.token, { "X-TTM-Hub-Token": info.token })).status, 401);

    // HTML shell injects token via meta tag + CSP headers + dynamic multi-plugin renderer
    var home = await req("GET", "/", {});
    assert.equal(home.status, 200);
    assert.ok(home.text.indexOf("ttm-hub-token") !== -1);
    assert.ok(home.text.indexOf("function renderPlugins(") !== -1);
    assert.equal(home.text.indexOf('{ pluginId: "com.totustuusmariae.augustinus" }'), -1);
    assert.equal(home.headers["x-frame-options"], "DENY");

    // Status + real local dist install for BOTH augustinus and aquinas
    var stBefore = await req("GET", "/api/hub/status", { "X-TTM-Hub-Token": info.token });
    assert.equal(stBefore.status, 200);
    assert.equal(stBefore.json.plugins.length, 2);
    assert.equal(stBefore.json.plugins[0].status, "available");
    assert.equal(stBefore.json.plugins[1].id, "com.totustuusmariae.aquinas");
    assert.equal(stBefore.json.plugins[1].status, "available");
    assert.equal(stBefore.json.themes.length, 6);
    var themeIds = stBefore.json.themes.map(function (t) { return t.id; });
    assert.ok(themeIds.indexOf("caecilia-rubric") !== -1);
    assert.ok(themeIds.indexOf("cathedral-vitral") !== -1);

    var instBody = JSON.stringify({ pluginId: "com.totustuusmariae.augustinus" });
    var inst = await req("POST", "/api/hub/install", {
      "X-TTM-Hub-Token": info.token,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(instBody, "utf8")
    }, instBody);
    assert.equal(inst.status, 200);
    assert.equal(inst.json.ok, true);
    assert.equal(inst.json.source, "local_dist");

    var aqInstBody = JSON.stringify({ pluginId: "com.totustuusmariae.aquinas" });
    var aqInst = await req("POST", "/api/hub/install", {
      "X-TTM-Hub-Token": info.token,
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(aqInstBody, "utf8")
    }, aqInstBody);
    assert.equal(aqInst.status, 200);
    assert.equal(aqInst.json.ok, true);
    assert.equal(aqInst.json.source, "local_dist");

    var stAfter = await req("GET", "/api/hub/status", { "X-TTM-Hub-Token": info.token });
    assert.equal(stAfter.json.plugins[0].status, "installed");
    assert.equal(stAfter.json.plugins[1].status, "installed");
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("hub-server: remote catalog refresh detects 1.0.0 -> 1.1.0, blocks rogue URLs, and falls back offline", async function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-hubrem-"));
  var extDir = path.join(tmpDir, "extensions");
  var distDir = path.join(tmpDir, "dist");
  var dataDir = path.join(tmpDir, "appdata");
  fs.mkdirSync(extDir, { recursive: true });
  fs.mkdirSync(distDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  var v1Zip = buildZip([{ name: "hub.manifest.json", data: JSON.stringify({ id: "com.totustuusmariae.augustinus", name: "Augustinus", version: "1.0.0" }) }]);
  hub.installFromZipBuffer("com.totustuusmariae.augustinus", v1Zip, { expectedSha256: hub.sha256Hex(v1Zip), extensionsDir: extDir });

  var v11Zip = buildZip([{ name: "hub.manifest.json", data: JSON.stringify({ id: "com.totustuusmariae.augustinus", name: "Augustinus", version: "1.1.0" }) }]);
  var v11Hash = hub.sha256Hex(v11Zip);
  var v11Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/augustinus-v1.1.0/com.totustuusmariae.augustinus-1.1.0.zip";

  var localCatalogPath = path.join(tmpDir, "catalog.json");
  fs.writeFileSync(localCatalogPath, JSON.stringify({
    plugins: [{
      id: "com.totustuusmariae.augustinus",
      name: "Augustinus",
      version: "1.0.0",
      fileName: "com.totustuusmariae.augustinus-1.0.0.zip",
      downloadUrl: "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/augustinus-v1.0.0/com.totustuusmariae.augustinus-1.0.0.zip",
      sha256: hub.sha256Hex(v1Zip)
    }]
  }));

  var mode = "offline";
  var srv = hubServer.createHubServer({
    catalogPath: localCatalogPath,
    remoteCatalogUrl: hubServer.OFFICIAL_REMOTE_CATALOG_URL,
    extensionsDir: extDir,
    distDir: distDir,
    storage: core.createStorage({ baseDir: dataDir, pluginId: "com.totustuusmariae.augustinus" }),
    skipOverlayKill: true,
    skipRegistry: true,
    downloadFn: function (url) {
      if (mode === "offline") return Promise.reject(new Error("offline"));
      if (mode === "rogue") {
        return Promise.resolve(Buffer.from(JSON.stringify({
          plugins: [{
            id: "com.totustuusmariae.augustinus",
            name: "Augustinus",
            version: "1.1.0",
            downloadUrl: "https://evil.example/payload.zip",
            sha256: v11Hash
          }]
        }), "utf8"));
      }
      if (url === hubServer.OFFICIAL_REMOTE_CATALOG_URL) {
        return Promise.resolve(Buffer.from(JSON.stringify({
          hub: "Totus Tuus Mariae",
          schemaVersion: 1,
          plugins: [{
            id: "com.totustuusmariae.augustinus",
            name: "Augustinus",
            version: "1.1.0",
            fileName: "com.totustuusmariae.augustinus-1.1.0.zip",
            downloadUrl: v11Url,
            sha256: v11Hash
          }]
        }), "utf8"));
      }
      if (url === v11Url) return Promise.resolve(v11Zip);
      return Promise.reject(new Error("unexpected url: " + url));
    }
  });

  function postJson(p, body) {
    return new Promise(function (resolve, reject) {
      var payload = JSON.stringify(body || {});
      var r = http.request({
        hostname: "127.0.0.1",
        port: info.port,
        path: p,
        method: "POST",
        headers: {
          "X-TTM-Hub-Token": info.token,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload, "utf8")
        }
      }, function (res) {
        var chunks = [];
        res.on("data", function (c) { chunks.push(c); });
        res.on("end", function () {
          resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        });
      });
      r.on("error", reject);
      r.write(payload);
      r.end();
    });
  }

  var info = await srv.start(0);
  try {
    // 1. Offline falls back safely to local catalog
    var off = await postJson("/api/hub/refresh-catalog", {});
    assert.equal(off.status, 200);
    assert.equal(off.json.source, "local_fallback");
    assert.equal(off.json.plugins[0].status, "installed");

    // 2. Rogue downloadUrl outside official repo is rejected
    mode = "rogue";
    var rg = await postJson("/api/hub/refresh-catalog", {});
    assert.equal(rg.status, 200);
    assert.equal(rg.json.source, "local_fallback");
    assert.match(rg.json.warning, /oficial/i);

    // 3. Valid remote catalog detects update_available 1.0.0 -> 1.1.0 and installs with SHA-256!
    mode = "ok";
    var ok = await postJson("/api/hub/refresh-catalog", {});
    assert.equal(ok.status, 200);
    assert.equal(ok.json.source, "remote_github");
    assert.equal(ok.json.plugins[0].status, "update_available");
    assert.equal(ok.json.plugins[0].version, "1.1.0");
    assert.equal(ok.json.plugins[0].installedVersion, "1.0.0");

    var up = await postJson("/api/hub/install", { pluginId: "com.totustuusmariae.augustinus" });
    assert.equal(up.status, 200);
    assert.equal(up.json.ok, true);
    assert.equal(up.json.version, "1.1.0");
    assert.equal(up.json.source, "github_release");

    var installed = hub.listInstalledPlugins(extDir);
    assert.equal(installed[0].version, "1.1.0");
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
