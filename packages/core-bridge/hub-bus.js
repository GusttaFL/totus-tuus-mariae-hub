"use strict";

var sanitizeId = require("./storage").sanitizeId;

/**
 * In-memory command registry for the Totus Tuus Mariae HUB event bus.
 * Future plugins broadcast commands on CSXSEvent "com.totustuusmariae.hub.register"
 * so Augustinus can search them in Ctrl+Space and bind them to quick slots 1-9.
 */
function createHubBus() {
  var plugins = {}; // pluginId -> { name, version, commands: [] }

  function registerCommands(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Invalid HUB register payload");
    }
    var pluginId = sanitizeId(payload.pluginId);
    if (!pluginId) {
      throw new Error("Invalid pluginId");
    }
    var cmds = Array.isArray(payload.commands) ? payload.commands : [];
    var cleanCommands = [];
    for (var i = 0; i < cmds.length && i < 200; i++) {
      var c = cmds[i];
      if (!c || typeof c !== "object") continue;
      var cmdId = sanitizeId(c.id);
      if (!cmdId || typeof c.name !== "string" || !c.name.trim()) continue;
      cleanCommands.push({
        id: pluginId + ":" + cmdId,
        pluginId: pluginId,
        pluginName: typeof payload.name === "string" ? payload.name.slice(0, 64) : pluginId,
        name: c.name.trim().slice(0, 80),
        description: typeof c.description === "string" ? c.description.trim().slice(0, 160) : "",
        eventName: "com.totustuusmariae.hub.cmd." + pluginId + "." + cmdId
      });
    }
    plugins[pluginId] = {
      pluginId: pluginId,
      name: typeof payload.name === "string" ? payload.name.slice(0, 64) : pluginId,
      version: typeof payload.version === "string" ? payload.version.slice(0, 24) : "1.0.0",
      commands: cleanCommands,
      registeredAt: new Date().toISOString()
    };
    return plugins[pluginId];
  }

  function unregisterPlugin(pluginId) {
    var safeId = sanitizeId(pluginId);
    if (!safeId || !plugins[safeId]) return false;
    delete plugins[safeId];
    return true;
  }

  function listPlugins() {
    var keys = Object.keys(plugins);
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      out.push(plugins[keys[i]]);
    }
    return out;
  }

  function listExternalCommands() {
    var out = [];
    var keys = Object.keys(plugins);
    for (var i = 0; i < keys.length; i++) {
      var cmds = plugins[keys[i]].commands;
      for (var j = 0; j < cmds.length; j++) {
        out.push(cmds[j]);
      }
    }
    return out;
  }

  return {
    BUS_NAMESPACE: "com.totustuusmariae.hub",
    REGISTER_EVENT: "com.totustuusmariae.hub.register",
    UNREGISTER_EVENT: "com.totustuusmariae.hub.unregister",
    registerCommands: registerCommands,
    unregisterPlugin: unregisterPlugin,
    listPlugins: listPlugins,
    listExternalCommands: listExternalCommands
  };
}

module.exports = {
  createHubBus: createHubBus
};
