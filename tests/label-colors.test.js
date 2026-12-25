"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var labelColors = require("../packages/core-bridge/label-colors.js");

test("decodePremiereLabelColor decodes real Premiere Pro BGR COLORREF integers and hex strings", function () {
  // Real values decoded from Adobe Premiere Pro 26.0 Prefs (BGR 0x00BBGGRR)
  assert.equal(labelColors.decodePremiereLabelColor(1976040), "#e8261e");
  assert.equal(labelColors.decodePremiereLabelColor("1976040"), "#e8261e");
  assert.equal(labelColors.decodePremiereLabelColor(7815655), "#e74177");
  assert.equal(labelColors.decodePremiereLabelColor(12414503), "#276ebd");
  assert.equal(labelColors.decodePremiereLabelColor(436), "#b40100");
  assert.equal(labelColors.decodePremiereLabelColor(2350336), "#00dd23");
  assert.equal(labelColors.decodePremiereLabelColor(16711689), "#0900ff");
  assert.equal(labelColors.decodePremiereLabelColor(0), "#000000");
  assert.equal(labelColors.decodePremiereLabelColor(0xffffff), "#ffffff");
  assert.equal(labelColors.decodePremiereLabelColor("#3B82F6"), "#3b82f6");

  // Invalid values rejected
  assert.equal(labelColors.decodePremiereLabelColor(-1), null);
  assert.equal(labelColors.decodePremiereLabelColor(0x1000000), null);
  assert.equal(labelColors.decodePremiereLabelColor(NaN), null);
  assert.equal(labelColors.decodePremiereLabelColor("not-a-color"), null);
  assert.equal(labelColors.decodePremiereLabelColor("12.5"), null);
  assert.equal(labelColors.decodePremiereLabelColor("#12345"), null);
  assert.equal(labelColors.decodePremiereLabelColor(null), null);
});

test("parsePremierePrefsLabels parses 16 labels, XML entities, partials, NUL bytes, and resists huge malformed XML", function () {
  var xml = [
    "<PremiereData>",
    "<BE.Prefs.LabelNames.0>VERMELHO &amp; FORTE</BE.Prefs.LabelNames.0>",
    "<BE.Prefs.LabelColors.0>1976040</BE.Prefs.LabelColors.0>",
    "<BE.Prefs.LabelNames.1>ROSA\0TESTE</BE.Prefs.LabelNames.1>",
    "<BE.Prefs.LabelColors.1>7815655</BE.Prefs.LabelColors.1>",
    "<BE.Prefs.LabelNames.4>AZUL &lt;PRINCIPAL&gt;</BE.Prefs.LabelNames.4>",
    "<BE.Prefs.LabelColors.4>12414503</BE.Prefs.LabelColors.4>",
    "<BE.Prefs.LabelNames.15>B-CAM</BE.Prefs.LabelNames.15>",
    "<BE.Prefs.LabelColors.15>16711689</BE.Prefs.LabelColors.15>",
    "</PremiereData>"
  ].join("\n");

  var res = labelColors.parsePremierePrefsLabels(xml);
  assert.equal(res.source, "prefs_file");
  assert.equal(res.foundCount, 4);
  assert.equal(res.labels.length, 16);
  assert.deepEqual(res.labels[0], { idx: 0, name: "VERMELHO & FORTE", hex: "#e8261e" });
  assert.deepEqual(res.labels[1], { idx: 1, name: "ROSATESTE", hex: "#e74177" });
  assert.deepEqual(res.labels[4], { idx: 4, name: "AZUL <PRINCIPAL>", hex: "#276ebd" });
  assert.deepEqual(res.labels[15], { idx: 15, name: "B-CAM", hex: "#0900ff" });
  // Missing index falls back to Premiere default
  assert.deepEqual(res.labels[9], labelColors.DEFAULT_PREMIERE_LABELS[9]);

  // Empty XML returns defaults
  var empty = labelColors.parsePremierePrefsLabels("");
  assert.equal(empty.source, "default");
  assert.equal(empty.foundCount, 0);
  assert.equal(empty.labels.length, 16);

  // Hostile 2 MB malformed XML must stay strictly linear O(N) (< 100ms)
  var evil = "<BE.Prefs.LabelNames.0>".repeat(80000);
  var t0 = Date.now();
  var evilRes = labelColors.parsePremierePrefsLabels(evil);
  var elapsed = Date.now() - t0;
  assert.equal(evilRes.labels.length, 16);
  assert.ok(elapsed < 100, "parsePremierePrefsLabels took too long on hostile XML: " + elapsed + "ms");
});

test("normalizeLabelList merges live values over disk fallback and preserves 16-entry invariant", function () {
  var disk = labelColors.DEFAULT_PREMIERE_LABELS.map(function (it) {
    return it.idx === 2 ? { idx: 2, name: "DISK_TWO", hex: "#112233" } : Object.assign({}, it);
  });
  var live = [
    { idx: 0, name: "LIVE_RED", rawColor: "1976040" },
    { idx: 2, name: "", rawColor: "invalid" },
    { idx: 99, name: "OUT_OF_RANGE", rawColor: "0" }
  ];
  var norm = labelColors.normalizeLabelList(live, disk, "premiere_live");
  assert.equal(norm.source, "premiere_live");
  assert.equal(norm.labels.length, 16);
  assert.deepEqual(norm.labels[0], { idx: 0, name: "LIVE_RED", hex: "#e8261e" });
  assert.deepEqual(norm.labels[2], { idx: 2, name: "DISK_TWO", hex: "#112233" });
});
