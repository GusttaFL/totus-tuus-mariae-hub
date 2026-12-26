"use strict";

var logger = require("./logger");
var storage = require("./storage");
var prfpset = require("./prfpset-parser");
var hubBus = require("./hub-bus");
var security = require("./security");
var search = require("./search");
var labelColors = require("./label-colors");

module.exports = {
  createLogger: logger.createLogger,
  scrubSecrets: logger.scrubSecrets,
  createStorage: storage.createStorage,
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
  getDefaultHubRoot: storage.getDefaultHubRoot,
  parsePrfpset: prfpset.parsePrfpset,
  createHubBus: hubBus.createHubBus,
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
  normalizeLabelList: labelColors.normalizeLabelList
};
