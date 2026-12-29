"use strict";
// Impede a volta dos dois padrões que o code scanning do GitHub apontou.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (/^(node_modules|bin|\.)/.test(e.name) ? [] : e.isDirectory() ? walk(d + "/" + e.name) : /\.js$/.test(e.name) ? [d + "/" + e.name] : []));

test("caminho com aspas, barra, quebra de linha ou acento chega inteiro ao ExtendScript", () => {
  [["plugins/aquinas/client/bg/app.js", "escapeExtendScriptPath"], ["plugins/aquinas/client/panel/app.js", "escapeExtendScriptPath"], ["plugins/augustinus/client/bg/app.js", "escapeExtendScriptPath"], ["plugins/caecilia/client/panel/app.js", "escapeJsxPath"]].forEach(([f, name]) => {
    const esc = new Function(new RegExp("function " + name + "\\([\\s\\S]*?\\n *}").exec(read(f))[0] + "\nreturn " + name + ";")();
    ["C:\\Users\\José\\Ext (1)\\PPRO.jsx", 'a"+alert(1)+"', "fim\\", "x\ny\t'z'", ""].forEach((p) => assert.equal(new Function('return "' + esc(p) + '";')(), p.replace(/\\/g, "/"), f));
  });
});
test("link só é de um site quando o endereço é dele", () => {
  const isUrlOfHost = new Function(/function isUrlOfHost[\s\S]*?\n {2}}/.exec(read("plugins/caecilia/lib/media-providers.js"))[0] + "\nreturn isUrlOfHost;")();
  ["https://freesound.org/a.mp3", "https://cdn.freesound.org/a.mp3", "https://CDN.Freesound.org/x"].forEach((u) => assert.equal(isUrlOfHost(u, "freesound.org"), true, u));
  ["https://outro.com/?u=freesound.org", "https://freesound.org.outro.com/", "https://naofreesound.org/", "", null, "texto"].forEach((u) => assert.equal(isUrlOfHost(u, "freesound.org"), false, String(u)));
});
test("nenhum arquivo volta a procurar um site em qualquer ponto do link nem a escapar só aspas", () => {
  const bad = [];
  ["plugins", "hub", "packages", "scripts", "tests", "labs"].flatMap(walk).filter((f) => !/tests\/code-scanning/.test(f)).forEach((f) => read(f).split("\n").forEach((line, i) => {
    if (/\.(indexOf|includes)\("(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net|io|gov|edu|br)\/?"\)|\.(indexOf|includes)\("https?:\/\/[^"]+\.[^"]+"\)/i.test(line)) bad.push(f + ":" + (i + 1) + " site");
    if (/replace\(\/\\\\\/g, "\/"\)\.replace\(\/"\/g/.test(line)) bad.push(f + ":" + (i + 1) + " aspas");
  }));
  assert.deepEqual(bad, []);
});
