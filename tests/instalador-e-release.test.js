"use strict";
// Ataques ao instalador, ao HUB e aos pacotes que vão para a Release. Tudo em pasta temporária.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net"), cp = require("child_process"), crypto = require("crypto");
const core = require("../packages/core-bridge"), hub = require("../hub/hub-manager.js");
const { createHubServer } = require("../hub/hub-server.js");
const ROOT = path.join(__dirname, ".."), WIN = process.platform === "win32";
// Como no Explorer: o Windows procura programas também na pasta atual
const ENV = Object.assign({}, process.env);
delete ENV.NoDefaultCurrentDirectoryInExePath;
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const RELEASES = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/";
const ID = "com.totustuusmariae.augustinus";
const manifest = (o) => ({ name: "hub.manifest.json", data: JSON.stringify(Object.assign({ id: ID, version: "9.9.9" }, o)) });

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ttm-inst-teste d'Ávila "));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Roda o instalador de verdade com um pacote feito para o teste. */
function install(dir, items, opts) {
  const o = opts || {}, zip = core.buildZipBuffer(items), box = path.join(dir, "Downloads"), appData = path.join(dir, "AppData");
  fs.mkdirSync(box, { recursive: true });
  fs.writeFileSync(path.join(box, "p.zip"), o.tamper ? Buffer.concat([zip, Buffer.from("x")]) : zip);
  const table = "$Pacotes = @{ augustinus = @{ Id = \"" + ID + "\"; Nome = \"Augustinus\"; Versao = \"9.9.9\"; Arquivo = \"p.zip\"; Mb = 1; Sha256 = \"" + sha(zip) + "\"; Url = \"https://invalid.invalid/p.zip\" } }\r\n";
  fs.writeFileSync(path.join(box, "instalar-release.ps1"), read("scripts/instalar-release.ps1").replace(/(# <pacotes>[^\r\n]*\r?\n)[\s\S]*?(# <\/pacotes>)/, (_m, a, b) => a + table + b));
  fs.copyFileSync(path.join(ROOT, "Instalar-Augustinus.bat"), path.join(box, "Instalar-Augustinus.bat"));
  const r = cp.spawnSync(path.join(process.env.SystemRoot, "System32", "cmd.exe"),
    ["/d", "/c", "Instalar-Augustinus.bat -Teste -PastaAppData \"" + appData + "\" -PastaPacotes \"" + box + "\""],
    { cwd: box, env: ENV, encoding: "utf8", input: "\r\n", windowsVerbatimArguments: true, timeout: 60000 });
  const ext = path.join(appData, "Adobe", "CEP", "extensions");
  return { out: r.stdout + r.stderr, ok: /Tudo instalado/.test(r.stdout), ext, list: fs.existsSync(ext) ? fs.readdirSync(ext) : [], dir, box, appData };
}

test("instalador: instala, atualiza e nunca toca nos dados da pessoa", { skip: !WIN }, (t) => {
  const dir = tmpDir(t), dados = path.join(dir, "AppData", "TotusTuusMariaeHub", "data", "meus-presets.json");
  fs.mkdirSync(path.dirname(dados), { recursive: true });
  fs.writeFileSync(dados, "meu");
  let r = install(dir, [manifest(), { name: "velho.js", data: "1" }]);
  assert.ok(r.ok, r.out);
  r = install(dir, [manifest(), { name: "sub/novo.js", data: "2" }]);
  assert.ok(r.ok, r.out);
  assert.deepEqual(r.list, [ID]); // sem sobra de preparo nem de backup
  assert.deepEqual(fs.readdirSync(path.join(r.ext, ID)).sort(), ["hub.manifest.json", "sub"]);
  assert.equal(fs.readFileSync(dados, "utf8"), "meu");
});

test("instalador: pacote trocado, perigoso ou de outro plugin não entra, e a versão anterior fica", { skip: !WIN }, (t) => {
  const dir = tmpDir(t);
  assert.ok(install(dir, [manifest(), { name: "bom.js", data: "1" }]).ok);
  const evil = (name) => [manifest(), { name, data: "mal" }];
  [
    ["adulterado", evil("x.js"), { tamper: true }],
    ["outro id", [manifest({ id: "com.totustuusmariae.aquinas" })]],
    ["outra versão", [manifest({ version: "1.0.0" })]],
    ["sobe pasta", evil("../../fora.js")], ["sobe com ponto e espaço", evil("a/.. /.. /.. /fora.js")], ["raiz", evil("/fora.js")],
    ["disco", evil("C:/fora.js")], ["barra invertida", evil("..\\..\\fora.js")], ["fluxo NTFS", evil("bom.js:oculto")], ["dispositivo", evil("sub/NUL.txt")]
  ].forEach(([label, items, o]) => {
    const r = install(dir, items, o);
    assert.equal(r.ok, false, label + "\n" + r.out);
    assert.match(r.out, /\[ERRO\]/, label);
    assert.deepEqual(r.list, [ID], label);
    assert.ok(fs.existsSync(path.join(r.ext, ID, "bom.js")), label + ": versão anterior perdida");
  });
  const stray = fs.readdirSync(dir, { recursive: true }).filter((f) => /fora\.js|oculto/.test(f));
  assert.deepEqual(stray, []);
});

test("instalador: programa falso ao lado do .bat não é usado, e ZIP não extraído é explicado", { skip: !WIN }, (t) => {
  const dir = tmpDir(t), box = path.join(dir, "Downloads");
  fs.mkdirSync(box);
  ["powershell", "node", "chcp"].forEach((n) => fs.writeFileSync(path.join(box, n + ".bat"), "@echo off\r\necho FALSO>\"" + path.join(dir, "falso-" + n + ".txt") + "\"\r\n"));
  fs.unlinkSync(path.join(box, "chcp.bat")); // chcp é do Windows e só muda o idioma da janela
  assert.ok(install(dir, [manifest()]).ok);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /^falso/.test(f)), []);
  fs.unlinkSync(path.join(box, "instalar-release.ps1"));
  const r = cp.spawnSync(path.join(process.env.SystemRoot, "System32", "cmd.exe"), ["/d", "/c", "Instalar-Augustinus.bat"], { cwd: box, env: ENV, encoding: "utf8", input: "\r\n" });
  assert.match(r.stdout, /Extrair tudo/);
});

test("HUB: nomes perigosos do Windows não saem do ZIP", () => {
  const dest = path.join(os.tmpdir(), "x");
  ["../a", "a/../../b", "a/.. /b", "a/..../b", "/a", "\\a", "C:/a", "a.js:oculto", "NUL", "sub/con.txt", "LPT1", "a\0b", "//srv/x", ""].forEach((n) => assert.equal(hub.sanitizeZipEntryPath(n, dest), null, JSON.stringify(n)));
  ["a.js", "a/b.c", ".debug", "console.js", "nulo.txt", "comum/x"].forEach((n) => assert.ok(hub.sanitizeZipEntryPath(n, dest), n));
});

test("HUB: 1.500 pedidos hostis não derrubam, não vazam arquivo e não instalam nada", async (t) => {
  const dir = tmpDir(t), installs = [];
  const h = createHubServer({
    extensionsDir: path.join(dir, "ext"), distDir: path.join(dir, "dist"), remoteCatalogUrl: null, skipOverlayKill: true, skipRegistry: true, appData: dir,
    storage: { getHubConfig: () => ({}), saveHubConfig: () => {}, userThemesDir: path.join(dir, "temas") }, downloadFn: (u) => { installs.push(u); return Promise.reject(new Error("sem rede")); }
  });
  const info = await h.start(0);
  t.after(() => h.stop());
  const host = "127.0.0.1:" + info.port;
  const raw = (text) => new Promise((resolve) => {
    const s = net.connect(info.port, "127.0.0.1");
    let out = "";
    s.setTimeout(3000, () => s.destroy());
    s.on("data", (d) => { out += d.toString("latin1"); });
    s.on("error", () => resolve(out));
    s.on("close", () => resolve(out));
    s.end(text, "latin1");
  });
  const get = (p, extra) => "GET " + p + " HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n" + (extra || "") + "\r\n";
  const post = (p, body, extra) => "POST " + p + " HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\nX-TTM-Hub-Token: " + info.token + "\r\nContent-Type: application/json\r\nContent-Length: " + Buffer.byteLength(body, "latin1") + "\r\n" + (extra || "") + "\r\n" + body;
  const status = (r) => Number((/^HTTP\/1\.1 (\d+)/.exec(r) || [])[1] || 0);

  // Leitura de arquivo fora da pasta de temas
  for (const p of ["../../package.json", "..%2f..%2fpackage.json", "%2e%2e/%2e%2e/package.json", "..\\..\\package.json", "%5c%5csrv%5cx", "C:/Windows/win.ini", "base.css%00.png", "....//....//package.json", "base.css::$DATA"]) {
    const r = await raw(get("/assets/theme-engine/" + p));
    assert.notEqual(status(r), 200, p);
    assert.equal(/totus-tuus-mariae-hub"|\[fonts\]/.test(r), false, p);
  }
  // Outro site, outro nome de servidor (DNS rebinding) e pedido sem senha
  for (const [label, req] of [
    ["origem", post("/api/hub/install", "{}", "Origin: https://mal.example\r\n")], ["origem nula", post("/api/hub/install", "{}", "Origin: null\r\n")],
    ["site", post("/api/hub/install", "{}", "Sec-Fetch-Site: cross-site\r\n")], ["host", get("/").replace(host, "mal.example:" + info.port)],
    ["host localhost", get("/").replace(host, "localhost:" + info.port)], ["sem senha", post("/api/hub/install", "{}").replace(info.token, "0".repeat(64))],
    ["senha no link", get("/api/hub/status?token=" + info.token)], ["preflight", get("/").replace("GET", "OPTIONS")]
  ]) assert.ok([401, 403].includes(status(await raw(req))), label);
  // Conteúdo estranho com a senha certa: responde erro, nunca instala
  for (const id of ["__proto__", "constructor", "../x", "com.totustuusmariae.augustinus/../x", { a: 1 }, ["com.totustuusmariae.augustinus"], null, 1e308, "x".repeat(5000)]) {
    assert.ok(status(await raw(post("/api/hub/install", JSON.stringify({ pluginId: id })))) >= 400, JSON.stringify(id).slice(0, 60));
  }
  assert.equal(status(await raw(post("/api/hub/install", "{\"a\":\"" + "x".repeat(200000) + "\"}"))), 413);
  assert.deepEqual(installs.filter((u) => !u.startsWith(RELEASES)), []);
  // Lixo aleatório
  const paths = ["/", "/api/hub/status", "/api/hub/theme", "/assets/theme-engine/base.css", "/api/hub/", "//x", "/%", "/\u00ff"];
  for (let i = 0; i < 1500; i += 50) {
    await Promise.all(Array.from({ length: 50 }, () => {
      const junk = crypto.randomBytes(Math.floor(Math.random() * 300)).toString("latin1"), p = paths[Math.floor(Math.random() * paths.length)];
      return raw([junk, get(p, "X-A: " + junk.replace(/[\r\n]/g, "") + "\r\n"), post(p, junk), post(p, "{\"activeTheme\":" + JSON.stringify(junk) + "}"), post(p, "{}").slice(0, 60)][Math.floor(Math.random() * 5)]);
    }));
  }
  assert.equal(status(await raw(get("/"))), 200);
  assert.deepEqual(fs.existsSync(path.join(dir, "ext")) ? fs.readdirSync(path.join(dir, "ext")) : [], []);
});

test("nenhum programa do Windows é aberto só pelo nome", () => {
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (/^(node_modules|bin)$/.test(e.name) ? [] : e.isDirectory() ? walk(d + "/" + e.name) : [d + "/" + e.name]));
  const bad = [];
  ["plugins", "hub", "packages/core-bridge", "packages/overlay-host/src"].flatMap(walk).filter((f) => /\.(js|cs)$/.test(f)).forEach((f) => read(f).split("\n").forEach((l, i) => {
    if (/(spawn(Sync)?|execFile(Sync)?|ProcessStartInfo|Process\.Start)\(\s*["'][^"'\\/]+["']/.test(l) || /\bexec(Sync)?\(\s*["'`]/.test(l)) bad.push(f + ":" + (i + 1));
  }));
  ["Instalar-TTM-HUB.bat", "Instalar-Augustinus.bat", "Abrir-HUB.bat"].forEach((f) => { if (/^\s*(powershell|node|cmd)\b/im.test(read(f))) bad.push(f); });
  assert.deepEqual(bad, []);
  const cs = read("packages/overlay-host/src/OverlayHost.cs");
  assert.equal(/StartsWith\("\/\/"/.test(cs), false); // caminho de rede é conferido em WindowsPaths.IsNetwork, com as barras normalizadas
  assert.equal((cs.match(/NewWindowRequested \+=/g) || []).length, 2);
});

test("instalador: todo download tem SHA-256 e vem do site oficial por HTTPS", () => {
  const ps = read("scripts/instalar-release.ps1");
  const urls = ps.match(/Url = "[^"]+"/g).map((u) => new URL(u.slice(7, -1)));
  assert.ok(urls.length >= 13);
  assert.equal((ps.match(/Sha256 = "[0-9a-f]{64}"/g) || []).length, urls.length);
  const official = { "github.com": "/GusttaFL/totus-tuus-mariae-hub/releases/download/", "nodejs.org": "/dist/", "www.python.org": "/ftp/python/", "files.pythonhosted.org": "/packages/", "huggingface.co": "/k2-fsa/" };
  urls.forEach((u) => { assert.equal(u.protocol, "https:"); assert.ok(official[u.hostname] && u.pathname.startsWith(official[u.hostname]), u.href); });
  assert.equal(/\/resolve\/main\//.test(ps), false); // endereço fixo: o arquivo não muda depois
  // O modelo que o instalador baixa é o mesmo que a Caecilia aceita
  const rec = read("plugins/caecilia/lib/sound-recognizer.js");
  /modelo = [\s\S]*?Sha256 = "([0-9a-f]{64})"[\s\S]*?rotulos = [\s\S]*?Sha256 = "([0-9a-f]{64})"/.exec(ps).slice(1).forEach((h) => assert.ok(rec.includes(h)));
});

test("pacote do HUB leva tudo o que o servidor carrega e nada além", () => {
  const rel = require("../scripts/prepare-release.js"), files = rel.HUB_FOLDERS.flatMap(rel.listFiles);
  ["hub/hub-server.js", "hub/catalog.json", "hub/abrir-hub.ps1", "hub/ui/index.html", "packages/core-bridge/index.js", "packages/theme-engine/theme-engine.js", "packages/theme-engine/base.css"].forEach((f) => assert.ok(files.includes(f), f));
  files.filter((f) => /\.js$/.test(f)).forEach((f) => (read(f).match(/require\("\.[^"]+"\)/g) || []).forEach((r) => {
    const target = path.posix.join(path.posix.dirname(f), r.slice(9, -2));
    assert.ok(files.some((x) => x === target || x === target + ".js" || x === target + "/index.js"), f + " precisa de " + target);
  }));
  assert.deepEqual(files.filter((f) => /\.(log|map|pem|key|env|bak|tmp)$|secrets/i.test(f)), []);
});
