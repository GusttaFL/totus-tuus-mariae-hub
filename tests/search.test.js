"use strict";

var test = require("node:test");
var assert = require("node:assert/strict");
var search = require("../packages/core-bridge/search.js");

test("search: ranks exact > prefix > word-start > acronym > substring > fuzzy", function () {
  var items = [
    { type: "FX", mediaType: "video", name: "Track Matte Key" },
    { type: "FX", mediaType: "video", name: "Brightness & Contrast" },
    { type: "FX", mediaType: "video", name: "Transform" },
    { type: "FX", mediaType: "video", name: "Gaussian Blur" },
    { type: "PREMIERE_PRESET", mediaType: "video", name: "BLUR 20" },
    { type: "FX", mediaType: "audio", name: "Parametric EQ" }
  ];

  // Accent-insensitive & case-insensitive prefix
  var rBri = search.searchCatalog("bri", items);
  assert.equal(rBri.flat.length, 1);
  assert.equal(rBri.flat[0].name, "Brightness & Contrast");

  // Unified MY_PRESETS group ordering (combines PREMIERE_PRESET + PRESET before FX_VIDEO)
  var rBlur = search.searchCatalog("blur", items);
  assert.equal(rBlur.groups.length, 2);
  assert.equal(rBlur.groups[0].key, "MY_PRESETS");
  assert.equal(rBlur.groups[0].title, "MEUS PRESETS");
  assert.equal(rBlur.groups[1].key, "FX_VIDEO");

  // Unified filter MY_PRESETS returns both Premiere and Augustinus user presets
  var mixed = items.concat([{ type: "PRESET", name: "My Custom Shake" }]);
  var rMy = search.searchCatalog("", mixed, { category: "MY_PRESETS" });
  assert.equal(rMy.flat.length, 2);

  // Acronym match ("gb" -> Gaussian Blur)
  var rAcr = search.searchCatalog("gb", items);
  assert.ok(rAcr.flat.some(function (i) { return i.name === "Gaussian Blur"; }));

  // Word-start ("tra" matches Transform and Track Matte Key)
  var rTra = search.searchCatalog("tra", items);
  assert.ok(rTra.flat.some(function (i) { return i.name === "Transform"; }));
  assert.ok(rTra.flat.some(function (i) { return i.name === "Track Matte Key"; }));

  // Category filter
  var rAudio = search.searchCatalog("", items, { category: "FX_AUDIO" });
  assert.equal(rAudio.flat.length, 1);
  assert.equal(rAudio.flat[0].name, "Parametric EQ");

  // Smart slot code suggestions
  assert.equal(search.suggestSlotCode("Brightness & Contrast"), "BRCO");
  assert.equal(search.suggestSlotCode("Gaussian Blur"), "GABL");
  assert.equal(search.suggestSlotCode("Transform"), "TRA");
});
