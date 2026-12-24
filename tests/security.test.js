"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var http = require("http");
var path = require("path");
var fs = require("fs");
var os = require("os");

var core = require("../packages/core-bridge");

function sendRawRequest(opts) {
  return new Promise(function (resolve, reject) {
    var req = http.request({
      hostname: "127.0.0.1",
      port: opts.port,
      path: opts.path || "/api/health",
      method: opts.method || "GET",
      headers: opts.headers || {}
    }, function (res) {
      var chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        var text = Buffer.concat(chunks).toString("utf8");
        var json = null;
        try { json = JSON.parse(text); } catch (_e) {}
        resolve({ status: res.statusCode, headers: res.headers, text: text, json: json });
      });
    });
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

test("security: hardened loopback server blocks hostile requests and stays healthy", async function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-sec-test-"));
  var storage = core.createStorage({ baseDir: tmpDir, pluginId: "com.totustuusmariae.augustinus" });
  var cfgBefore = storage.getConfig();
  storage.saveConfig(cfgBefore);
  var cfgFile = path.join(storage.dataDir, "config.json");
  var cfgContentBefore = fs.readFileSync(cfgFile, "utf8");

  var server = core.createHardenedServer({
    maxBodyBytes: 64,
    routes: {
      "GET /api/health": function () { return { ok: true, status: "alive" }; },
      "POST /api/echo": function (ctx) { return { ok: true, received: ctx.body }; }
    }
  });

  var info = await server.start(0);
  try {
    // 1. Missing token -> 401
    var r1 = await sendRawRequest({ port: info.port, path: "/api/health" });
    assert.equal(r1.status, 401);

    // 2. Wrong / short token -> 401
    var r2 = await sendRawRequest({ port: info.port, path: "/api/health", headers: { "X-TTM-Token": "short" } });
    assert.equal(r2.status, 401);

    // 3. Token in query string -> 401 even if header is also valid
    var r3 = await sendRawRequest({
      port: info.port,
      path: "/api/health?token=" + info.token,
      headers: { "X-TTM-Token": info.token }
    });
    assert.equal(r3.status, 401);

    // 4. Invalid Host header (DNS rebinding) -> 403
    var r4 = await sendRawRequest({
      port: info.port,
      path: "/api/health",
      headers: { "Host": "evil.example:" + info.port, "X-TTM-Token": info.token }
    });
    assert.equal(r4.status, 403);

    // 5. Origin: null -> 403
    var r5 = await sendRawRequest({
      port: info.port,
      path: "/api/health",
      headers: { "Origin": "null", "X-TTM-Token": info.token }
    });
    assert.equal(r5.status, 403);

    // 6. Browser Origin -> 403
    var r6 = await sendRawRequest({
      port: info.port,
      path: "/api/health",
      headers: { "Origin": "https://evil.example", "X-TTM-Token": info.token }
    });
    assert.equal(r6.status, 403);

    // 7. OPTIONS CORS preflight -> 403
    var r7 = await sendRawRequest({
      port: info.port,
      method: "OPTIONS",
      path: "/api/health",
      headers: { "X-TTM-Token": info.token }
    });
    assert.equal(r7.status, 403);

    // 8. Sec-Fetch-Site cross-site -> 403
    var r8 = await sendRawRequest({
      port: info.port,
      path: "/api/health",
      headers: { "Sec-Fetch-Site": "cross-site", "X-TTM-Token": info.token }
    });
    assert.equal(r8.status, 403);

    // 9. Malformed JSON -> 400
    var r9 = await sendRawRequest({
      port: info.port,
      method: "POST",
      path: "/api/echo",
      headers: { "X-TTM-Token": info.token, "Content-Type": "application/json" },
      body: "{bad json"
    });
    assert.equal(r9.status, 400);

    // 10. JSON array instead of object -> 400
    var r10 = await sendRawRequest({
      port: info.port,
      method: "POST",
      path: "/api/echo",
      headers: { "X-TTM-Token": info.token, "Content-Type": "application/json" },
      body: "[1,2,3]"
    });
    assert.equal(r10.status, 400);

    // 11. JSON primitive instead of object -> 400
    var r11 = await sendRawRequest({
      port: info.port,
      method: "POST",
      path: "/api/echo",
      headers: { "X-TTM-Token": info.token, "Content-Type": "application/json" },
      body: "\"hello\""
    });
    assert.equal(r11.status, 400);

    // 12. Oversized UTF-8 payload (chars < 64, bytes > 64) -> 413 with Connection: close, NO ECONNRESET
    var multiByte = JSON.stringify({ t: "éééééééééééééééééééééééééééééé" }); // ~38 chars, ~68 bytes
    assert.ok(multiByte.length < 64);
    assert.ok(Buffer.byteLength(multiByte, "utf8") > 64);
    var r12 = await sendRawRequest({
      port: info.port,
      method: "POST",
      path: "/api/echo",
      headers: { "X-TTM-Token": info.token, "Content-Type": "application/json" },
      body: multiByte
    });
    assert.equal(r12.status, 413);
    assert.equal(String(r12.headers.connection || "").toLowerCase(), "close");

    // 13. Server must still serve legitimate requests cleanly (200)
    var rOk = await sendRawRequest({
      port: info.port,
      path: "/api/health",
      headers: { "X-TTM-Token": info.token }
    });
    assert.equal(rOk.status, 200);
    assert.equal(rOk.json.ok, true);

    // 14. Config untouched
    assert.equal(fs.readFileSync(cfgFile, "utf8"), cfgContentBefore);
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("security: path validators block URLs, UNC, flags, NUL, and traversal; separate read vs write", function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-path-test-"));
  var existingFile = path.join(tmpDir, "preset.prfpset");
  var newOutputFile = path.join(tmpDir, "new-snap.png");
  fs.writeFileSync(existingFile, "<PremiereData/>", "utf8");

  try {
    var badPaths = [
      "http://evil.com/a.prfpset",
      "https://evil.com/a.prfpset",
      "file:///C:/Windows/win.ini",
      "pipe:0",
      "concat:a|b",
      "\\\\server\\share\\file.prfpset",
      "\\/servidor\\pasta",
      "/\\servidor\\pasta",
      "\\/servidor/share/a.png",
      "-flag-injection.prfpset",
      tmpDir + "\\..\\outside.prfpset",
      "bad\0path.prfpset",
      ""
    ];
    for (var i = 0; i < badPaths.length; i++) {
      assert.equal(core.validateLocalFilePath(badPaths[i]).ok, false, "read should block: " + badPaths[i]);
      assert.equal(core.validateOutputPath(badPaths[i]).ok, false, "write should block: " + badPaths[i]);
    }
    // Also verify allowedRoot containment even after path normalization
    var outsideNormalized = path.resolve(tmpDir, "..", "outside.prfpset");
    assert.equal(core.validateOutputPath(outsideNormalized, { allowedRoot: tmpDir }).ok, false);

    // Existing file passes read validation
    assert.equal(core.validateLocalFilePath(existingFile, { allowedExtensions: [".prfpset"] }).ok, true);
    // Directory rejected for read
    assert.equal(core.validateLocalFilePath(tmpDir).ok, false);
    // Non-existent file rejected for read, ACCEPTED for new output write
    assert.equal(core.validateLocalFilePath(newOutputFile).ok, false);
    assert.equal(core.validateOutputPath(newOutputFile, { allowedExtensions: [".png"] }).ok, true);
    // Wrong extension rejected
    assert.equal(core.validateOutputPath(path.join(tmpDir, "bad.exe"), { allowedExtensions: [".png"] }).ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("security: sanitizeChildEnv removes secrets and logger scrubs tokens", function () {
  var env = core.sanitizeChildEnv({
    PATH: "C:\\Windows",
    OPENAI_API_KEY: "sk-1234567890abcdef",
    TTM_SESSION_TOKEN: "abc",
    MY_SECRET: "xyz",
    NORMAL_VAR: "ok"
  });
  assert.equal(env.PATH, "C:\\Windows");
  assert.equal(env.NORMAL_VAR, "ok");
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.TTM_SESSION_TOKEN, undefined);
  assert.equal(env.MY_SECRET, undefined);

  var scrubbed = core.scrubSecrets("leak ghp_abcdefghijklmnopqrstuv and sk-1234567890abcdef");
  assert.ok(scrubbed.indexOf("ghp_") === -1);
  assert.ok(scrubbed.indexOf("sk-12345") === -1);
});
