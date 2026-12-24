"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");
var zlib = require("zlib");

var hub = require("../hub/hub-manager.js");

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
