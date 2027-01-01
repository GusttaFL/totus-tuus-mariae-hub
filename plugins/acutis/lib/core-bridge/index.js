"use strict";

var logger = require("./logger");
var storage = require("./storage");
var safeJson = require("./safe-json");
var prfpset = require("./prfpset-parser");
var prfpsetWriter = require("./prfpset-writer");
var mogrtWriter = require("./mogrt-writer");
var adjustmentLayer = require("./adjustment-layer");
var hubBus = require("./hub-bus");
var security = require("./security");
var search = require("./search");
var labelColors = require("./label-colors");
var motorCurve = require("./motor-curve");
var motorClient = require("./motor-client");
var undoCoordinator = require("./undo-coordinator");

module.exports = {
  createLogger: logger.createLogger,
  scrubSecrets: logger.scrubSecrets,
  createStorage: storage.createStorage,
  createSafeJsonIo: safeJson.createSafeJsonIo,
  STORAGE_BUSY_CODE: safeJson.BUSY_CODE,
  sanitizeId: storage.sanitizeId,
  validateHotkey: storage.validateHotkey,
  validateSnapshotDir: storage.validateSnapshotDir,
  validatePluginConfig: storage.validatePluginConfig,
  validateHubConfig: storage.validateHubConfig,
  validateSlots: storage.validateSlots,
  MAX_TOTAL_SLOTS: storage.MAX_TOTAL_SLOTS,
  MAX_BANKS: storage.MAX_BANKS,
  MAX_KEYBINDS: storage.MAX_KEYBINDS,
  validateKeybindTrigger: storage.validateKeybindTrigger,
  validateKeybinds: storage.validateKeybinds,
  defaultKeybinds: storage.defaultKeybinds,
  validateMacro: storage.validateMacro,
  validateMacros: storage.validateMacros,
  validatePresets: storage.validatePresets,
  getDefaultHubRoot: storage.getDefaultHubRoot,
  getDefaultMogrtDir: storage.getDefaultMogrtDir,
  assertSafeTestRoot: storage.assertSafeTestRoot,
  parsePrfpset: prfpset.parsePrfpset,
  sanitizePresetFileBase: prfpsetWriter.sanitizePresetFileBase,
  buildStandalonePrfpsetXml: prfpsetWriter.buildStandalonePrfpsetXml,
  injectPresetsIntoXml: prfpsetWriter.injectPresetsIntoXml,
  injectPresetsIntoPremiereFile: prfpsetWriter.injectPresetsIntoPremiereFile,
  sanitizeMogrtFileBase: mogrtWriter.sanitizeMogrtFileBase,
  resolveUniqueFilePath: mogrtWriter.resolveUniqueFilePath,
  buildZipBuffer: mogrtWriter.buildZipBuffer,
  buildMinimalPngBuffer: mogrtWriter.buildMinimalPngBuffer,
  extractIsolatedLayerPrproj: mogrtWriter.extractIsolatedLayerPrproj,
  buildMogrtFromPrproj: mogrtWriter.buildMogrtFromPrproj,
  buildIsolatedPrprojFromExport: mogrtWriter.buildIsolatedPrprojFromExport,
  buildAdjustmentLayerPrproj: adjustmentLayer.buildAdjustmentLayerPrproj,
  createHubBus: hubBus.createHubBus,
  createUndoCoordinator: undoCoordinator.createUndoCoordinator,
  generateToken: security.generateToken,
  timingSafeCompare: security.timingSafeCompare,
  sanitizeChildEnv: security.sanitizeChildEnv,
  validateCommonPath: security.validateCommonPath,
  validateLocalFilePath: security.validateLocalFilePath,
  validateOutputPath: security.validateOutputPath,
  createHardenedServer: security.createHardenedServer,
  normalizeText: search.normalizeText,
  scoreMatch: search.scoreMatch,
  searchCatalog: search.searchCatalog,
  suggestSlotCode: search.suggestSlotCode,
  DEFAULT_PREMIERE_LABELS: labelColors.DEFAULT_PREMIERE_LABELS,
  decodePremiereLabelColor: labelColors.decodePremiereLabelColor,
  parsePremierePrefsLabels: labelColors.parsePremierePrefsLabels,
  normalizeLabelList: labelColors.normalizeLabelList,
  MOTOR_ID: motorClient.MOTOR_ID,
  createMotorClient: motorClient.createMotorClient,
  applyNativeCurves: motorClient.applyNativeCurves,
  nativeHandlesForCurve: motorCurve.handlesForCurve
};
