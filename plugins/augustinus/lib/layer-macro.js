"use strict";
/**
 * Macro de várias camadas soltas: o host abre espaço, o Motor TTM copia os clipes (com efeitos, keyframes e som) e o host anota para o Desfazer.
 * Sem o motor, ou se o Premiere não copiar tudo, a mesma macro entra como um bloco só (Nest), com aviso.
 */
function createLayerMacro(options) {
  var evalHost = options.evalHost;
  var motor = options.motor || options.core.createMotorClient({ premiereMajor: options.premiereMajor });

  function hostCall(name, payload) {
    return evalHost(name, payload).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || "O Premiere não respondeu.");
      return r.data;
    });
  }

  function asNest(macro, reason) {
    return evalHost("runMacro", macro).then(function (r) {
      if (r && r.ok && r.data) r.data.warnings = (r.data.warnings || []).concat("As camadas entraram juntas em um Nest: " + reason);
      return r;
    });
  }

  /**
   * audioFrom: primeira trilha de áudio que pode ser usada. Numa trilha 5.1, o Premiere desvia o som comum para a seguinte;
   * se ele cair em cima de outro clipe, desfaz e tenta depois dela.
   */
  function place(macro, audioFrom, tries) {
    return hostCall("prepareLayerMacro", Object.assign({}, macro, { audioFrom: audioFrom || 0 })).then(function (spot) {
      return motor.request("placeLayers", {
        sequenceId: spot.sequenceId, templateName: spot.templateName, startTicks: spot.startTicks,
        videoTrack: spot.videoTrack, audioTrack: spot.audioTrack, label: "Augustinus: " + String(macro.name || "Macro").slice(0, 60)
      }, 60000).catch(function (e) {
        // Recusado antes de escrever qualquer coisa: o bloco único ainda serve
        if (e.code === "REFUSED") return { refused: e.message };
        throw e;
      });
    }).then(function (r) {
      if (r.refused) return asNest(macro, r.refused);
      if (r.missing || r.extra || r.damaged) {
        return hostCall("motorUndoStep").then(function () {
          if ((r.again || r.nextAudioTrack > (audioFrom || 0)) && (tries || 0) < 3) return place(macro, r.nextAudioTrack || audioFrom, (tries || 0) + 1);
          return asNest(macro, "o Premiere não copiou todas separadas.");
        }, function () {
          throw new Error("As camadas entraram pela metade. Aperte Ctrl+Z uma vez e tente de novo.");
        });
      }
      return evalHost("finishLayerMacro", { name: macro.name, placed: r.placed }).then(function (f) {
        var noted = f && f.ok && f.data.recorded === r.placed.length;
        return { ok: true, data: {
          name: macro.name || "Macro", executedSteps: 1, placedLayerTemplates: r.placed.length, retries: tries || 0, stale: r.stale || 0,
          warnings: noted ? [] : ["Para desfazer esta macro, use o Ctrl+Z do Premiere: o botão Desfazer pode não tirar todas as camadas."]
        } };
      });
    });
  }

  function run(macro) {
    return motor.ping().then(function (hello) {
      if (!hello.capabilities || !hello.capabilities.placeLayers) return asNest(macro, "atualize o Motor TTM pelo HUB para elas entrarem separadas.");
      return place(macro);
    }, function (e) {
      return asNest(macro, e.message);
    }).catch(function (e) { return { ok: false, error: e.message }; });
  }

  return { run: run };
}

module.exports = { createLayerMacro: createLayerMacro };
