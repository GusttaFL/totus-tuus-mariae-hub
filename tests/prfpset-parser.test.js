"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var core = require("../packages/core-bridge");

test("prfpset: parses valid XML preset with static value and keyframes", function () {
  var xml = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<PremiereData Version=\"3\">",
    "  <FilterPreset>",
    "    <Name>Zoom Punch PT-BR &amp; FX</Name>",
    "    <Description>Rápido e suave</Description>",
    "    <AnchorType>1</AnchorType>",
    "  </FilterPreset>",
    "  <VideoFilterComponent>",
    "    <MatchName>AE.ADBE Geometry2</MatchName>",
    "    <DisplayName>Transform</DisplayName>",
    "    <VideoComponentParam>",
    "      <Name>Scale</Name>",
    "      <StartKeyframe>0,100,0</StartKeyframe>",
    "      <Keyframes>0,100,0;127008000000,118,0;</Keyframes>",
    "    </VideoComponentParam>",
    "  </VideoFilterComponent>",
    "</PremiereData>"
  ].join("\n");

  var presets = core.parsePrfpset(xml);
  assert.equal(presets.length, 1);
  assert.equal(presets[0].name, "Zoom Punch PT-BR & FX");
  assert.equal(presets[0].anchorMode, "anchor_in");
  assert.equal(presets[0].compatibility, "full");
  assert.equal(presets[0].components.length, 1);
  assert.equal(presets[0].components[0].params[0].keyframes.length, 2);
  assert.equal(presets[0].components[0].params[0].keyframes[1].timeSec, 0.5);
});

test("prfpset: flags Lumetri presets as template_recommended and Bezier as partial_bezier", function () {
  var lumXml = "<PremiereData><FilterPreset><Name>Cine</Name></FilterPreset><VideoFilterComponent><MatchName>AE.ADBE Lumetri</MatchName></VideoFilterComponent></PremiereData>";
  var r1 = core.parsePrfpset(lumXml);
  assert.equal(r1[0].compatibility, "template_recommended");

  var bezXml = "<PremiereData><FilterPreset><Name>Smooth</Name></FilterPreset><VideoFilterComponent><MatchName>AE.ADBE Geometry2</MatchName><VideoComponentParam><Name>Scale</Name><Keyframes>0,100,5;254016000000,120,5;</Keyframes></VideoComponentParam></VideoFilterComponent></PremiereData>";
  var r2 = core.parsePrfpset(bezXml);
  assert.equal(r2[0].compatibility, "partial_bezier");
});

test("prfpset: parses real Premiere Pro ObjectID/ObjectRef graph with ArbVideoComponentParam detection", function () {
  var graphXml = [
    "<PremiereData Version=\"3\">",
    "  <TreeItem ObjectID=\"5\" Version=\"3\">",
    "    <TreeItemBase Version=\"4\">",
    "      <Name>BLUR 20</Name>",
    "      <Node><Properties><MZ.EffectPresets.PresetUID>uid-123</MZ.EffectPresets.PresetUID></Properties></Node>",
    "      <Data ObjectRef=\"6\"/>",
    "    </TreeItemBase>",
    "  </TreeItem>",
    "  <FilterPresetItem ObjectID=\"6\" Version=\"2\">",
    "    <FilterPresets><FilterPreset Index=\"0\" ObjectRef=\"7\"/></FilterPresets>",
    "  </FilterPresetItem>",
    "  <FilterPreset ObjectID=\"7\" Version=\"3\">",
    "    <Component ObjectRef=\"8\"/>",
    "    <Type>1</Type>",
    "    <FilterMatchName>AE.ADBE Gaussian Blur 2</FilterMatchName>",
    "    <AnchorInPoint>254016000000</AnchorInPoint>",
    "    <AnchorOutPoint>508032000000</AnchorOutPoint>",
    "  </FilterPreset>",
    "  <VideoFilterComponent ObjectID=\"8\" Version=\"9\">",
    "    <Component><DisplayName>Gaussian Blur (Legacy)</DisplayName><Params><Param Index=\"0\" ObjectRef=\"9\"/></Params></Component>",
    "    <MatchName>AE.ADBE Gaussian Blur 2</MatchName>",
    "  </VideoFilterComponent>",
    "  <VideoComponentParam ObjectID=\"9\" Version=\"9\">",
    "    <Name>Blurriness</Name>",
    "    <CurrentValue>20</CurrentValue>",
    "    <Keyframes>254016000000,0,0;508032000000,20,0;</Keyframes>",
    "  </VideoComponentParam>",
    "</PremiereData>"
  ].join("\n");

  var res = core.parsePrfpset(graphXml, { source: "premiere_user" });
  assert.equal(res.length, 1);
  assert.equal(res[0].id, "ppro-uid-123");
  assert.equal(res[0].name, "BLUR 20");
  assert.equal(res[0].anchorMode, "anchor_in");
  assert.equal(res[0].compatibility, "full");
  assert.equal(res[0].components[0].matchName, "AE.ADBE Gaussian Blur 2");
  assert.equal(res[0].components[0].params[0].name, "Blurriness");
  assert.equal(res[0].components[0].params[0].keyframes.length, 2);
});

test("prfpset: rejects XXE DOCTYPE, malformed XML, NUL bytes, and oversized input", function () {
  assert.throws(function () { core.parsePrfpset("<!DOCTYPE foo [<!ENTITY xxe '1'>]><PremiereData/>"); });
  assert.throws(function () { core.parsePrfpset("not xml at all"); });
  assert.throws(function () { core.parsePrfpset("<PremiereData>\0</PremiereData>"); });
  assert.throws(function () { core.parsePrfpset("<PremiereData/>", { maxBytes: 5 }); });
  assert.throws(function () { core.parsePrfpset(""); });
});

test("prfpset: linear O(N) performance resists cubic XML DoS and ReDoS attacks", function () {
  // 76 KB legacy XML bomb (previously ~54 seconds)
  var legacyBomb = "<PremiereData>" +
    "<FilterPreset><Name>A</Name></FilterPreset>".repeat(400) +
    "<VideoFilterComponent><MatchName>AE.ADBE Geometry2</MatchName></VideoFilterComponent>".repeat(400) +
    "<VideoComponentParam><Name>Scale</Name><CurrentValue>100</CurrentValue></VideoComponentParam>".repeat(400) +
    "</PremiereData>";
  assert.ok(Buffer.byteLength(legacyBomb, "utf8") > 50000);
  var t0 = Date.now();
  var rLegacy = core.parsePrfpset(legacyBomb);
  var dtLegacy = Date.now() - t0;
  assert.ok(rLegacy.length > 0);
  assert.ok(dtLegacy < 500, "Legacy XML DoS took too long: " + dtLegacy + " ms");

  // ~2.3 MB whitespace/attribute bomb (previously ~67 seconds via regex backtracking)
  var spaceBomb = "<PremiereData><TreeItem ObjectID=\"1\"><Data " + " ".repeat(2300000) + "x=\"1\"/></TreeItem><FilterPresetItem ObjectID=\"2\"></FilterPresetItem><FilterPreset><Name>Safe</Name></FilterPreset></PremiereData>";
  var t1 = Date.now();
  try {
    core.parsePrfpset(spaceBomb);
  } catch (_e) {
    // Either parses fast or rejects fast — must never hang!
  }
  var dtSpace = Date.now() - t1;
  assert.ok(dtSpace < 500, "Whitespace ReDoS took too long: " + dtSpace + " ms");
});
