"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var os = require("os");

var core = require("../packages/core-bridge");
var themeEngine = require("../packages/theme-engine/theme-engine.js");

test("storage: 5 banks x 9 slots, dirty-check avoids redundant writes, corrupt recovery & backup", function () {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-stor-test-"));
  try {
    var s = core.createStorage({ baseDir: tmpDir, pluginId: "com.totustuusmariae.augustinus" });
    var slots = s.getSlots();
    assert.equal(slots.banks.length, 5);
    assert.equal(slots.banks[0].slots.length, 9);

    var w1 = s.saveSlots(slots);
    assert.equal(w1.written, true);
    var w2 = s.saveSlots(slots);
    assert.equal(w2.written, false, "identical data should not rewrite file");

    // Corrupt config file and verify automatic backup + recovery
    var cfgPath = path.join(s.dataDir, "config.json");
    fs.writeFileSync(cfgPath, "{corrupt json!!!", "utf8");
    var recovered = s.getConfig();
    assert.equal(recovered.hotkey, "Ctrl+Space");
    var files = fs.readdirSync(s.dataDir);
    assert.ok(files.some(function (f) { return f.indexOf(".corrupt-") !== -1; }));

    // Backup export/import
    var backup = s.exportBackup();
    assert.equal(backup.brand, "Totus Tuus Mariae");
    backup.slots.banks[4].name = "Meu Banco 5";
    var after = s.importBackup(backup);
    assert.equal(after.slots.banks[4].name, "Meu Banco 5");

    // Path traversal ID blocked
    assert.equal(s.sanitizeId("../evil"), null);
    assert.equal(s.sanitizeId("a\\b"), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("theme-engine: validates Christ is King default theme, all 6 assets, wireframe option, and safe paths", function () {
  var cikDir = path.join(__dirname, "..", "packages", "theme-engine", "themes", "christ-is-king");
  var cik = JSON.parse(fs.readFileSync(path.join(cikDir, "theme.json"), "utf8"));
  var wireframe = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "packages", "theme-engine", "themes", "wireframe-lowfi", "theme.json"), "utf8"));
  assert.equal(cik.id, "christ-is-king");
  assert.equal(themeEngine.DEFAULT_THEME_ID, "christ-is-king");
  assert.equal(wireframe.tokens["border-style"], "dashed");

  // Verify all 6 bespoke Catholic Gothic artworks exist
  var expectedAssets = [
    "art-christ.jpg",
    "art-augustine.jpg",
    "art-archangel.jpg",
    "art-mary.jpg",
    "art-calvary.jpg",
    "art-tracery.jpg"
  ];
  expectedAssets.forEach(function (fileName) {
    var full = path.join(cikDir, "assets", fileName);
    assert.ok(fs.existsSync(full), "missing theme asset: " + fileName);
  });

  // Verify legacy ttm-obsidian migration on storage read
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-mig-test-"));
  try {
    var s = core.createStorage({ baseDir: tmpDir, pluginId: "com.totustuusmariae.augustinus" });
    s.saveHubConfig({ brand: "Totus Tuus Mariae", activeTheme: "ttm-obsidian", themeOverrides: {} });
    assert.equal(s.getHubConfig().activeTheme, "christ-is-king");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.equal(themeEngine.sanitizeAssetPath("assets/btn.png"), "assets/btn.png");
  assert.equal(themeEngine.sanitizeAssetPath("../secret.png"), null);
  assert.equal(themeEngine.sanitizeAssetPath("https://evil.com/x.png"), null);
  assert.equal(themeEngine.sanitizeAssetPath("javascript:alert(1).png"), null);
  assert.equal(themeEngine.sanitizeAssetPath("data:image/png;base64,abc.png"), null);
  assert.equal(themeEngine.sanitizeAssetPath("\\\\server\\share\\x.png"), null);
  assert.equal(themeEngine.sanitizeAssetPath("assets/script.exe"), null);
  assert.equal(themeEngine.sanitizeTokenValue("accent", "#fff;background:url(http://evil)"), null);
});

test("hub-bus: registers and lists external plugin commands safely", function () {
  var bus = core.createHubBus();
  bus.registerCommands({
    pluginId: "com.totustuusmariae.demo",
    name: "Demo Plugin",
    version: "1.0.0",
    commands: [{ id: "auto-cut", name: "Corte Automático", description: "Remove silêncios" }]
  });
  var cmds = bus.listExternalCommands();
  assert.equal(cmds.length, 1);
  assert.equal(cmds[0].id, "com.totustuusmariae.demo:auto-cut");
  assert.equal(bus.unregisterPlugin("com.totustuusmariae.demo"), true);
  assert.equal(bus.listExternalCommands().length, 0);
});
