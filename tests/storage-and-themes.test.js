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

    // Hotkey validation blocks bare keys and Shift-only keys
    assert.equal(core.validateHotkey("e").ok, false);
    assert.equal(core.validateHotkey("Shift+e").ok, false);
    assert.equal(core.validateHotkey("").ok, false);
    assert.equal(core.validateHotkey("Ctrl+Space").ok, true);
    assert.equal(core.validateHotkey("Alt+F").ok, true);
    assert.equal(core.validateHotkey("Ctrl+F12").ok, true);

    // importBackup strictly rejects UNC paths and bare hotkey WITHOUT touching saved config
    var beforeCfgRaw = fs.readFileSync(cfgPath, "utf8");
    var badUncBackup = s.exportBackup();
    badUncBackup.pluginConfig.snapshot.outputDir = "\\/servidor\\pasta";
    assert.throws(function () { s.importBackup(badUncBackup); }, /UNC/i);
    assert.equal(fs.readFileSync(cfgPath, "utf8"), beforeCfgRaw);

    var badKeyBackup = s.exportBackup();
    badKeyBackup.pluginConfig.hotkey = "e";
    assert.throws(function () { s.importBackup(badKeyBackup); }, /Ctrl ou Alt/i);
    assert.equal(fs.readFileSync(cfgPath, "utf8"), beforeCfgRaw);

    var badThemeBackup = s.exportBackup();
    badThemeBackup.hubConfig.themeOverrides = { "accent": "#fff;background:url(http://evil)" };
    assert.throws(function () { s.importBackup(badThemeBackup); });
    assert.equal(fs.readFileSync(cfgPath, "utf8"), beforeCfgRaw);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("theme-engine: validates all 4 native themes, 6 assets each, and safe paths", function () {
  var themesBase = path.join(__dirname, "..", "packages", "theme-engine", "themes");
  var expectedAssets = [
    "art-christ.jpg",
    "art-augustine.jpg",
    "art-aquinas.jpg",
    "art-caecilia.jpg",
    "art-archangel.jpg",
    "art-mary.jpg",
    "art-calvary.jpg",
    "art-tracery.jpg"
  ];
  ["christ-is-king", "christ-is-king-aurum", "caecilia-rubric", "cathedral-vitral", "gothic-relic"].forEach(function (id) {
    var dir = path.join(themesBase, id);
    var json = JSON.parse(fs.readFileSync(path.join(dir, "theme.json"), "utf8"));
    assert.equal(json.id, id);
    expectedAssets.forEach(function (fileName) {
      assert.ok(fs.existsSync(path.join(dir, "assets", fileName)), "missing asset " + fileName + " in " + id);
    });
  });

  var rubric = JSON.parse(fs.readFileSync(path.join(themesBase, "caecilia-rubric", "theme.json"), "utf8"));
  var vitral = JSON.parse(fs.readFileSync(path.join(themesBase, "cathedral-vitral", "theme.json"), "utf8"));
  assert.equal(rubric.tokens.accent, "#c9485b");
  assert.equal(vitral.tokens.accent, "#36b88c");

  var cik = JSON.parse(fs.readFileSync(path.join(themesBase, "christ-is-king", "theme.json"), "utf8"));
  var aurum = JSON.parse(fs.readFileSync(path.join(themesBase, "christ-is-king-aurum", "theme.json"), "utf8"));
  var relic = JSON.parse(fs.readFileSync(path.join(themesBase, "gothic-relic", "theme.json"), "utf8"));
  var wireframe = JSON.parse(fs.readFileSync(path.join(themesBase, "wireframe-lowfi", "theme.json"), "utf8"));
  assert.equal(cik.id, "christ-is-king");
  assert.equal(aurum.tokens.accent, "#e2b857");
  assert.equal(relic.tokens.accent, "#d8d2c5");
  assert.equal(themeEngine.DEFAULT_THEME_ID, "christ-is-king");
  assert.equal(wireframe.tokens["border-style"], "dashed");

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

  // Verify head-focused vertical framing for every sacred portrait (never 'center'/'50%')
  ["assets/art-christ.jpg", "assets/art-augustine.jpg", "assets/art-mary.jpg", "assets/art-archangel.jpg", "assets/art-calvary.jpg"].forEach(function (art) {
    var pos = themeEngine.getArtFocalPosition(art);
    assert.ok(pos.indexOf("right ") === 0 && pos.indexOf("center") === -1, "art must focus upper head: " + art + " -> " + pos);
    var pct = parseInt(pos.split(" ")[1], 10);
    assert.ok(!isNaN(pct) && pct > 0 && pct <= 36, "vertical focal % out of head range: " + art + " -> " + pos);
  });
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
