/* Mede onde está o desenho de um PNG com transparência. Devolve a caixa em frações do arquivo: [esquerda, topo, direita, base]. */
(function () {
  "use strict";
  var MAX_BYTES = 80 * 1024 * 1024, MAX_PIXELS = 8000000, MAX_OPEN = 150000000, MIN_ALPHA = 8;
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

  /** [largura, altura] que o PNG ou WebP diz ter, lida do começo do arquivo. null = não é um deles. */
  function sizeOf(b) {
    if (b.length < 30) return null;
    if (b.readUInt32BE(0) === 0x89504e47 && b.toString("latin1", 12, 16) === "IHDR") return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WEBP") return null;
    var kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    if (kind === "VP8L") { var bits = b.readUInt32LE(21); return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]; }
    return kind === "VP8 " ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff] : null;
  }

  /** Caixa do desenho, null se a imagem é toda transparente, ou false se não deu para medir. */
  function measure(fs, file) {
    // O caminho vem do projeto: só disco local. Um caminho de rede mandaria a senha do Windows, embaralhada, para o servidor dele
    if (!/^[a-zA-Z]:[\\/]/.test(file)) return Promise.resolve(false);
    var key, data, size;
    try {
      var stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > MAX_BYTES) return Promise.resolve(false);
      key = file + "|" + stat.mtimeMs + "|" + stat.size;
      if (cache[key] !== undefined) return Promise.resolve(cache[key]);
      data = fs.readFileSync(file);
      size = sizeOf(data);
    } catch (_e) { return Promise.resolve(false); }
    // Um arquivo pequeno pode dizer que tem bilhões de pixels e acabar com a memória do Premiere ao ser aberto
    if (!size || !(size[0] * size[1] > 0) || size[0] * size[1] > MAX_OPEN) return Promise.resolve(false);
    return createImageBitmap(new Blob([data])).then(function (bmp) {
      var k = Math.min(1, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
      var w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      var canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext("2d");
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      cache[key] = boxOf(ctx.getImageData(0, 0, w, h).data, w, h);
      return cache[key];
    }).catch(function () { return false; });
  }

  /** boxes: caixa de cada imagem selecionada, no formato que o host espera. skipped: quantas não deu para medir. */
  window.AcutisPng = {
    boxOf: boxOf,
    sizeOf: sizeOf,
    forSelection: function (app, fs, nest) {
      return app.call("selectionInfo", { stills: true, nest: nest }).then(function (r) {
        var out = { boxes: {}, skipped: 0 };
        // Uma por vez: abertas juntas, várias imagens grandes encheriam a memória
        return ((r.ok && r.data.stills) || []).reduce(function (before, s) {
          return before.then(function () { return measure(fs, s.path); }).then(function (b) {
            if (b) out.boxes[s.id] = b; else if (b === false) out.skipped++;
          });
        }, Promise.resolve()).then(function () { return out; });
      });
    }
  };
})();
