"use strict";
// Imagens e vídeos de teste: fundo cinza e quatro quadrados coloridos em lugares conhecidos. A foto exportada diz onde cada um foi parar.
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const PASTA = path.resolve(__dirname, "../../tmp/acutis-lab/midia");
/** Centro de cada quadrado, em fração da imagem. */
const MARCAS = { vermelho: [0.25, 0.25], verde: [0.75, 0.25], azul: [0.5, 0.75], amarelo: [0.5, 0.5] };
const COR = { vermelho: "0xFF0000", verde: "0x00FF00", azul: "0x0000FF", amarelo: "0xFFFF00" };
/** nome: [largura, altura, proporção do pixel, segundos, fps]. Sem segundos = foto PNG. */
const MIDIA = {
  "hd.mp4": [1920, 1080, "1/1", 12, 30], "vertical.mp4": [1080, 1920, "1/1", 12, 30], "foto43.png": [4000, 3000], "retrato.png": [3000, 4500], "faixa.png": [6000, 300], "coluna.png": [200, 4000],
  "mini.png": [64, 64], "impar.png": [1023, 767], "hdv.mp4": [1440, 1080, "4/3", 6, 30], "pal.mp4": [720, 576, "1024/702", 6, 25], "quadrado.png": [3000, 3000], "celular.mp4": [1080, 1920, null, 12, 30], "ultra.mp4": [2560, 1080, "1/1", 6, 24], "cinema24.mp4": [1920, 1080, "1/1", 12, 24]
};
function cria() {
  fs.mkdirSync(PASTA, { recursive: true });
  for (const [nome, [w, h, sar, seg, fps]] of Object.entries(MIDIA)) {
    const alvo = path.join(PASTA, nome);
    if (fs.existsSync(alvo) || nome === "celular.mp4") continue;
    const par = sar ? sar.split("/").reduce((a, b) => a / b) : 1, lado = Math.max(8, Math.round(Math.min(w * par, h) * 0.08 / 2) * 2), lx = Math.round(lado / par / 2) * 2;
    const caixas = Object.entries(MARCAS).map(([c, [x, y]]) => `drawbox=x=${Math.round(x * w - lx / 2)}:y=${Math.round(y * h - lado / 2)}:w=${lx}:h=${lado}:color=${COR[c]}:t=fill`).join(",");
    const base = ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x505050:s=${w}x${h}:r=${fps || 1}:d=${seg || 1},format=rgb24,${caixas}` + (sar ? `,setsar=${sar}` : "")];
    execFileSync("ffmpeg", seg ? [...base, "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-g", "15", "-pix_fmt", "yuv420p", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", alvo] : [...base, "-frames:v", "1", alvo]);
  }
  // Vídeo de celular: gravado deitado, com a marca de girar 90 graus
  const cel = path.join(PASTA, "celular.mp4");
  if (!fs.existsSync(cel)) execFileSync("ffmpeg", ["-v", "error", "-y", "-display_rotation", "90", "-i", path.join(PASTA, "hd.mp4"), "-c", "copy", cel]);
}
/** Centro de cada cor numa foto exportada, em px da foto, e se ela aparece inteira. */
function centros(arquivo) {
  const [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", arquivo]).toString().trim().split(",").map(Number);
  const b = execFileSync("ffmpeg", ["-v", "error", "-i", arquivo, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 30 }), s = {};
  for (let i = 0, p = 0; p < w * h; p++, i += 3) {
    const r = b[i], g = b[i + 1], z = b[i + 2], c = r > 130 && g < 90 && z < 90 ? "vermelho" : g > 130 && r < 110 && z < 110 ? "verde" : z > 130 && r < 90 && g < 90 ? "azul" : r > 130 && g > 130 && z < 110 ? "amarelo" : null;
    if (!c) continue;
    const x = p % w, y = (p - x) / w, a = (s[c] = s[c] || { n: 0, x: 0, y: 0, b: [w, h, 0, 0] });
    a.n++; a.x += x + 0.5; a.y += y + 0.5; a.b = [Math.min(a.b[0], x), Math.min(a.b[1], y), Math.max(a.b[2], x), Math.max(a.b[3], y)];
  }
  const out = {};
  for (const c of Object.keys(s)) { const a = s[c]; if (a.n > 12) out[c] = { p: [a.x / a.n, a.y / a.n], n: a.n, inteiro: a.b[0] > 1 && a.b[1] > 1 && a.b[2] < w - 2 && a.b[3] < h - 2 }; }
  return { w, h, cores: out };
}
module.exports = { MIDIA, MARCAS, PASTA, cria, centros };
if (require.main === module) { cria(); console.log(fs.readdirSync(PASTA).join(", ")); }
