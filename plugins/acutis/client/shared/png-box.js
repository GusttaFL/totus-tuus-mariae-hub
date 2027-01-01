/* Mede onde está o desenho de um PNG com transparência. Devolve a caixa em frações do arquivo: [esquerda, topo, direita, base]. */
(function () {
  "use strict";
  var MAX_BYTES = 80 * 1024 * 1024, MAX_PIXELS = 8000000, MIN_ALPHA = 8;
  var cache = {};

  function boxOf(data, w, h) {
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] < MIN_ALPHA) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
    return x1 < 0 ? null : [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h];
  }

  function measure(fs, file) {
    var stat;
    try { stat = fs.statSync(file); } catch (_e) { return Promise.resolve(null); }
    if (!stat.isFile() || stat.size > MAX_BYTES) return Promise.resolve(null);
    var key = file + "|" + stat.mtimeMs + "|" + stat.size;
    if (cache[key] !== undefined) return Promise.resolve(cache[key]);
    return createImageBitmap(new Blob([fs.readFileSync(file)])).then(function (bmp) {
      var k = Math.min(1, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
      var w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      var canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext("2d");
      ctx.drawImage(bmp, 0, 0, w, h);
      cache[key] = boxOf(ctx.getImageData(0, 0, w, h).data, w, h);
      return cache[key];
    }).catch(function () { return null; });
  }

  /** Caixas de todos os PNGs selecionados, no formato que o host espera. */
  window.AcutisPng = {
    boxOf: boxOf,
    forSelection: function (app, fs, nest) {
      return app.call("selectionInfo", { stills: true, nest: nest }).then(function (r) {
        var stills = (r.ok && r.data.stills) || [];
        return Promise.all(stills.map(function (s) { return measure(fs, s.path); })).then(function (list) {
          var out = {};
          list.forEach(function (b, i) { if (b) out[stills[i].id] = b; });
          return out;
        });
      });
    }
  };
})();
