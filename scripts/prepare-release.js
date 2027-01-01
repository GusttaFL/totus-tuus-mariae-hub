"use strict";

/*
 * Prepara a próxima versão SEM publicar nada: gera em dist/ os plugins, o Motor, o HUB e os instaladores, e grava
 * os mesmos SHA-256 em hub/catalog.json, hub/catalog.example.json e scripts/instalar-release.ps1 (tabela <pacotes>).
 * Rode sempre que o código mudar depois do último pacote. Catálogo e pacotes precisam subir juntos para o GitHub.
 * Com nomes (npm.cmd run prepare:release -- augustinus aquinas), só esses são gerados; os outros ficam como já publicados.
 */
var fs = require("fs");
var path = require("path");
var cp = require("child_process");
var crypto = require("crypto");
var core = require("../packages/core-bridge");

var ROOT = path.resolve(__dirname, "..");
var DIST = path.join(ROOT, "dist");
var PLUGINS = ["augustinus", "aquinas", "caecilia", "acutis"];
var RELEASE_BASE = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/";
var HUB_FOLDERS = ["hub", "packages/core-bridge", "packages/theme-engine"];
var INSTALLER = "scripts/instalar-release.ps1";
var LEIA_ME = [
  "TOTUS TUUS MARIAE HUB",
  "",
  "1. Feche o Premiere Pro.",
  "2. Extraia este ZIP (botão direito > Extrair tudo).",
  "3. Na pasta extraída, dê dois cliques no arquivo Instalar.",
  "   Se o Windows mostrar um aviso azul: Mais informações > Executar assim mesmo.",
  "",
  "Não precisa instalar mais nada nem ser administrador. É preciso internet.",
  "Para atualizar ou consertar, rode de novo. Seus presets, slots e configurações não são apagados.",
  ""
].join("\r\n");

function run(cmd, args, env) {
  var res = cp.spawnSync(cmd, args, { stdio: "inherit", env: Object.assign({}, process.env, env || {}) });
  if (res.status !== 0) {
    console.error("[release] Falhou: " + cmd + " " + args.join(" "));
    process.exit(res.status || 1);
  }
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function listFiles(rel) {
  return fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })
    .sort(function (a, b) { return a.name < b.name ? -1 : 1; })
    .reduce(function (out, e) {
      var child = rel + "/" + e.name;
      return out.concat(e.isDirectory() ? listFiles(child) : (e.isFile() ? [child] : []));
    }, []);
}

/** items: [{ name, data }]. O mesmo conteúdo sempre gera o mesmo SHA-256. */
function writeZip(fileName, items) {
  var zip = core.buildZipBuffer(items);
  fs.writeFileSync(path.join(DIST, fileName), zip);
  return { fileName: fileName, sizeBytes: zip.length, sha256: sha256(zip) };
}

/** HUB pronto para abrir em outro PC: só o que ele usa. */
function buildHubPackage() {
  var version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  var files = ["Abrir-HUB.bat"].concat(HUB_FOLDERS.reduce(function (all, dir) { return all.concat(listFiles(dir)); }, []))
    .filter(function (f) { return f !== "hub/catalog.example.json"; });
  var entry = writeZip("totus-tuus-mariae-hub-" + version + ".zip", files.map(function (f) {
    return { name: f, data: fs.readFileSync(path.join(ROOT, f)) };
  }));
  return Object.assign({ id: "hub", name: "HUB", version: version, downloadUrl: RELEASE_BASE + "hub/" + entry.fileName }, entry);
}

/** Tabela do instalador: ela viaja dentro dele, então um pacote trocado no caminho não entra. */
function writeInstallerTable(packages) {
  var file = path.join(ROOT, INSTALLER);
  var text = fs.readFileSync(file, "utf8");
  var lines = Object.keys(packages).map(function (slug) {
    var p = packages[slug];
    return "  " + slug + " = @{ Id = \"" + p.id + "\"; Nome = \"" + p.name + "\"; Versao = \"" + p.version + "\"; Arquivo = \"" + p.fileName + "\"; Mb = " +
      Math.max(1, Math.round(p.sizeBytes / 1048576)) + "\r\n    Sha256 = \"" + p.sha256 + "\"\r\n    Url = \"" + p.downloadUrl + "\" }\r\n";
  });
  var re = /(# <pacotes>[^\r\n]*\r?\n)[\s\S]*?(# <\/pacotes>)/;
  if (!re.test(text)) throw new Error("Tabela <pacotes> não encontrada em " + INSTALLER);
  fs.writeFileSync(file, text.replace(re, function (_m, a, b) { return a + "$Pacotes = @{\r\n" + lines.join("") + "}\r\n" + b; }), "utf8");
}

function buildInstaller(batName, zipName) {
  return writeZip(zipName, [
    { name: batName, data: fs.readFileSync(path.join(ROOT, batName)) },
    { name: "instalar-release.ps1", data: fs.readFileSync(path.join(ROOT, INSTALLER)) },
    { name: "LEIA-ME.txt", data: Buffer.from("\ufeff" + LEIA_ME, "utf8") }
  ]);
}

function main() {
  if (!fs.existsSync(path.join(ROOT, "plugins", "augustinus", "bin", "AugustinusOverlay.exe"))) {
    console.error("[release] AugustinusOverlay.exe não compilado. Rode antes: npm.cmd run build:overlay");
    process.exit(1);
  }
  var only = process.argv.slice(2);
  var unknown = only.filter(function (s) { return PLUGINS.indexOf(s) === -1; });
  if (unknown.length) {
    console.error("[release] Plugin desconhecido: " + unknown.join(", "));
    process.exit(1);
  }
  var published = JSON.parse(fs.readFileSync(path.join(ROOT, "hub", "catalog.json"), "utf8")).plugins;
  var packages = {};
  PLUGINS.forEach(function (slug) {
    if (only.length && only.indexOf(slug) === -1) {
      packages[slug] = published.filter(function (p) { return p.id.split(".").pop() === slug; })[0];
      return;
    }
    run(process.execPath, [path.join(__dirname, "package-plugin.js"), slug], { TTM_DIST_DIR: DIST });
    packages[slug] = JSON.parse(fs.readFileSync(path.join(DIST, "catalog-entry-" + slug + ".json"), "utf8"));
    packages[slug].downloadUrl = RELEASE_BASE + slug + "/" + packages[slug].fileName;
  });
  var motor = require("./package-motor.js").buildMotorPackage(DIST);
  motor.description = "Motor sem painel que dá aos plugins as funções novas do Premiere, como a curva nativa exata do Aquinas e do Augustinus. Instale com o Premiere fechado.";
  motor.downloadUrl = RELEASE_BASE + "hub/" + motor.fileName;
  packages.motor = motor;

  ["catalog.json", "catalog.example.json"].forEach(function (name) {
    var file = path.join(ROOT, "hub", name);
    var catalog = JSON.parse(fs.readFileSync(file, "utf8"));
    var before = JSON.stringify(catalog);
    catalog.plugins.forEach(function (p) {
      var e = packages[p.id.split(".").pop()];
      if (!e) return;
      ["version", "fileName", "downloadUrl", "sizeBytes", "sha256"].forEach(function (k) { p[k] = e[k]; });
    });
    catalog.motor = motor;
    if (JSON.stringify(catalog) === before) return;
    catalog.updatedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    fs.writeFileSync(file, JSON.stringify(catalog, null, 2) + "\n", "utf8");
  });

  packages.hub = buildHubPackage(); // leva o catálogo, por isso vem depois dele
  writeInstallerTable(packages);
  var installers = [
    buildInstaller("Instalar-TTM-HUB.bat", "Instalar-TTM-HUB-Windows.zip"),
    buildInstaller("Instalar-Augustinus.bat", "Instalar-Augustinus-Windows.zip")
  ];

  console.log("\n[release] Pronto. Nada foi publicado. Envie primeiro estes arquivos de dist/ e só depois o catálogo:");
  Object.keys(packages).forEach(function (slug) {
    var p = packages[slug];
    console.log("  Release " + p.downloadUrl.slice(RELEASE_BASE.length).split("/")[0] + ": " + p.fileName + "  " + p.sizeBytes + "  " + p.sha256);
  });
  installers.forEach(function (i) { console.log("  Instalador: " + i.fileName + "  " + i.sizeBytes + "  " + i.sha256); });
}

module.exports = { listFiles: listFiles, HUB_FOLDERS: HUB_FOLDERS };
if (require.main === module) main();
