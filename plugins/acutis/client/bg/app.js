/* Segundo plano do Acutis: põe os comandos na barra do Augustinus e atende o Ctrl+Z. Sem servidor e sem porta aberta. */
(function () {
  "use strict";
  try {
    var ctx = window.AcutisBoot.start(".bg"), lib = ctx.lib, app = ctx.app, ID = lib.PLUGIN_ID;
    var logFile = ctx.path.join(app.storage.logsDir, "acutis.log"), line = window.AcutisBoot.oneLine;
    window.AcutisBoot.trimLog(logFile);
    var log = ctx.core.createLogger({ logFile: logFile, maxEntries: 200 });
    var opening = null, resetAsked = {};

    // Se o painel já está aberto ele responde ao ping. A espera deixa a barra do Augustinus devolver o foco (regra 18)
    var openPanel = function () {
      if (opening) return;
      opening = setTimeout(function () { opening = null; ctx.cep.requestOpenExtension(ID + ".panel", ""); }, 320);
      app.dispatch(ID + ".panel.ping");
    };

    var run = function (cmd) {
      if (cmd.id === "open-panel") return openPanel();
      var cfg = app.getConfig(), args = app.argsFor(cmd.fn, cmd.args, cfg);
      var ready = cfg.trimPng && app.needsImage(cmd.fn) ? window.AcutisPng.forSelection(app, ctx.fs, cfg.nest) : Promise.resolve(null);
      return ready.then(function (png) {
        if (png) args.boxes = png.boxes;
        // Zerar um clipe animado pede o comando duas vezes em 5 segundos
        if (cmd.fn === "reset" && Date.now() - (resetAsked[cmd.id] || 0) < 5000) args.force = true;
        return app.act(cmd.fn, args);
      }).then(function (r) {
        delete resetAsked[cmd.id];
        if (r.confirm) resetAsked[cmd.id] = Date.now();
        app.dispatch(ID + ".result", { command: cmd.name, ok: r.ok, error: r.error || "", confirm: r.confirm === true });
        if (!r.ok) log.warn(cmd.name, line(r.error));
      });
    };

    var register = function () { app.dispatch("com.totustuusmariae.hub.register", lib.hubPayload()); };
    lib.COMMANDS.forEach(function (cmd) {
      app.listen("com.totustuusmariae.hub.cmd." + ID + "." + cmd.id, function () { run(cmd); });
    });
    app.listen(ID + ".panel.pong", function () { clearTimeout(opening); opening = null; });
    app.listen("com.totustuusmariae.augustinus.bg.ready", register);

    var answer = function (data, job) {
      job.then(function (r) {
        app.dispatch("com.totustuusmariae.hub.undo.done", { reqId: data.reqId, pluginId: ID, ok: r.ok === true, retryable: r.retryable === true, error: r.error || "" });
        if (!r.ok) log.warn("Ctrl+Z", line(r.error));
      });
    };
    // Quem decide a ordem do Ctrl+Z é o undo-coordinator, então aqui não se confere edição posterior
    app.listen("com.totustuusmariae.hub.undo.execute", function (d) { if (d.pluginId === ID) answer(d, d.drop === true ? app.call("dropLast") : app.undo(false, true)); });
    app.listen("com.totustuusmariae.hub.undo.redo", function (d) { if (d.pluginId === ID) answer(d, app.redo(false)); });

    register();
    setTimeout(register, 1500);
    window.addEventListener("beforeunload", function () { app.dispatch("com.totustuusmariae.hub.unregister", { pluginId: ID }); });
  } catch (err) {
    window.AcutisBoot.logFailure(err);
  }
})();
