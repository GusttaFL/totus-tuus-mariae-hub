/* Painel do Acutis. Os botões só montam o pedido; quem calcula e grava é o host (PPRO.jsx). */
(function () {
  "use strict";
  var ctx, app, lib, cfg, busy = false, asking = null, info = null;
  function $(id) { return document.getElementById(id); }

  // ---- tema: o mesmo do HUB
  function applyTheme() {
    var engine = window.TTMThemeEngine, hub = app.storage.getHubConfig() || {};
    if (!engine) return;
    var id = engine.sanitizeThemeId(hub.activeTheme || "") || engine.DEFAULT_THEME_ID;
    var dir = ctx.path.join(ctx.root, "client", "shared", "theme-engine", "themes", id), base = "../shared/theme-engine/themes/" + encodeURIComponent(id);
    if (!ctx.fs.existsSync(ctx.path.join(dir, "theme.json"))) {
      dir = ctx.path.join(app.storage.userThemesDir || "", id);
      base = ctx.fileUrl(dir);
    }
    try {
      var theme = JSON.parse(ctx.fs.readFileSync(ctx.path.join(dir, "theme.json"), "utf8"));
      engine.applyThemeToDocument(theme, { assetBaseUrl: base, overrides: hub.themeOverrides || {}, cssHref: ctx.fs.existsSync(ctx.path.join(dir, "theme.css")) ? base + "/theme.css" : null });
    } catch (e) { window.AcutisBoot.logFailure(e); }
  }

  // ---- mensagens: o rodapé mostra o último resultado e, com o cursor sobre um botão, a explicação dele
  var last = { text: "", kind: "" };
  function show(text, kind) {
    $("message").textContent = text || IDLE[cfg ? cfg.mode : "keep"]; // sem nada a dizer, lembra o que o clique faz
    $("message").className = "ac-message is-" + (kind || (text ? "ok" : "hint"));
  }
  var IDLE = {
    keep: "Clique em um ponto da grade: o anchor muda, a imagem e a animação ficam iguais. Passe o cursor em um botão para saber o que ele faz.",
    pivot: "Clique em um ponto da grade: a imagem não sai do lugar, e o zoom e o giro passam a sair do novo ponto."
  };
  function say(text, kind) { last = { text: text || "", kind: kind || "" }; show(last.text, last.kind); }
  function hint(e) {
    var el = e.target.closest && e.target.closest("[data-hint], [data-tool]");
    if (el) show(el.dataset.hint || explainTool(tools.filter(function (t) { return t.id === el.dataset.tool; })[0]), "hint"); else show(last.text, last.kind);
  }
  function report(r, done) {
    if (!r.ok) return say(r.error, r.confirm ? "warn" : "error");
    var d = r.data, lines = [done + (d.total > 1 ? " em " + d.done + " de " + d.total + " clipes." : ".")];
    if (d.bakedKeys) lines.push("A Position ganhou " + d.bakedKeys + " keyframes para a animação continuar igual.");
    if (d.motor === "missing") lines.push("Com o Motor TTM, instalado pelo HUB, seriam bem menos.");
    lines = lines.concat(d.errors || [], lib.describeWarnings(d.warnings));
    return say(lines.join("\n"), (d.errors || []).length || (d.warnings || []).length ? "warn" : "");
  }

  /** O botão clicado pisca: na cor do tema se deu certo, em vermelho se não deu. */
  function flash(b, ok) {
    if (!b) return;
    b.classList.remove("is-done", "is-failed");
    void b.offsetWidth; // recomeça a animação
    b.classList.add(ok ? "is-done" : "is-failed");
  }

  // ---- ações
  function run(fn, args, done, pressed) {
    if (busy) return Promise.resolve(null);
    pressed = pressed || (document.activeElement && document.activeElement.closest("button"));
    busy = true;
    say("Aplicando…");
    var full = app.argsFor(fn, args, cfg);
    return (cfg.trimPng && app.needsImage(fn) ? window.AcutisPng.forSelection(app, ctx.fs, cfg.nest) : Promise.resolve(null)).then(function (png) {
      if (png) full.boxes = png.boxes;
      return app.act(fn, full).then(function (r) {
        if (r.ok && png && png.skipped) r.data.warnings = (r.data.warnings || []).concat("png-skip");
        return r;
      });
    }).then(function (r) { busy = false; report(r, done); flash(pressed, r.ok); refresh(); return r; }, function (e) { busy = false; say(e.message, "error"); flash(pressed, false); });
  }
  function move(fx, fy, raw) {
    return run("moveAnchor", raw ? { fx: fx, fy: fy, mode: "raw" } : { fx: fx, fy: fy }, raw ? "Só o anchor mudou, e a imagem andou" : "Anchor movido");
  }
  function travel(job, done) {
    if (busy) return;
    busy = true;
    job.then(function (r) { busy = false; say(r.ok ? done + ": " + r.data.label + "." : r.error, r.ok ? "" : "error"); refresh(); });
  }

  // ---- estado da seleção
  function showInfo(d) {
    var first = d.clips[0], n = d.count;
    info = d;
    $("status").textContent = !d.sequence ? "Abra uma sequência" : (!n ? "Nenhum clipe" : (n > 1 ? n + " clipes" : (first ? first.name : "1 clipe")) + (first && first.nest ? " (nest)" : ""));
    $("status").title = $("status").textContent;
    $("undo").disabled = !d.undo;
    $("redo").disabled = !d.redo;
    $("undo").dataset.hint = d.undoLabel ? "Desfaz a última ação do Acutis: " + d.undoLabel + "." : "Desfaz a última ação do Acutis.";
    marks();
    var ratio = first && first.ratio > 0 ? Math.max(0.6, Math.min(2.2, first.ratio)) : 16 / 9;
    $("grid").style.setProperty("--r", ratio.toFixed(3));
    var a = first && first.anchor;
    $("marker").hidden = !a;
    if (a) {
      var x = Math.max(0, Math.min(1, a[0])), y = Math.max(0, Math.min(1, a[1]));
      $("marker").style.left = x * 100 + "%";
      $("marker").style.top = y * 100 + "%";
      $("marker").classList.toggle("is-out", Math.abs(x - a[0]) + Math.abs(y - a[1]) > 0.001);
    }
    Array.prototype.forEach.call(document.querySelectorAll(".ac-cell"), function (b) {
      b.classList.toggle("is-on", Boolean(a) && Math.abs(a[0] - Number(b.dataset.x)) < 0.002 && Math.abs(a[1] - Number(b.dataset.y)) < 0.002);
    });
  }
  var asked = false;
  function refresh() {
    if (asked || busy || document.hidden) return;
    asked = true;
    app.call("selectionInfo", { target: cfg.target, useCrop: cfg.useCrop, nest: cfg.nest }).then(function (r) {
      asked = false;
      if (r.ok) showInfo(r.data); else if (!info) say(r.error, "error");
    });
  }

  // ---- ferramentas
  var ARROW = "<path d=\"M12 19V5M6 11l6-6 6 6\"/>", DOT = "<circle cx=\"12\" cy=\"12\" r=\"4\"/>";
  var TURN = [-45, 0, 45, -90, 0, 90, -135, 180, 135];
  var COPY = "<path d=\"M9 9h11v11H9zM5 15H4V4h11v1\"/>", PASTE = "<path d=\"M8 5H5v16h14V5h-3M8 3h8v4H8zM12 11v6M9.5 14.5L12 17l2.5-2.5\"/>";
  var STAR = "<path d=\"M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9l-5.3 2.8 1.1-5.9-4.3-4.1 5.9-.8z\"/>";
  var COPY_FIRST = "Primeiro selecione um clipe e clique em Copiar. Depois selecione os outros e clique em Colar.";
  var ICONS = {
    "align-left": "<path d=\"M4 3v18M8 7h12v3H8zM8 14h7v3H8z\"/>", "align-hcenter": "<path d=\"M12 3v18M5 7h14v3H5zM8 14h8v3H8z\"/>", "align-right": "<path d=\"M20 3v18M4 7h12v3H4zM9 14h7v3H9z\"/>",
    "align-top": "<path d=\"M3 4h18M7 8v12h3V8zM14 8v7h3V8z\"/>", "align-vcenter": "<path d=\"M3 12h18M7 5v14h3V5zM14 8v8h3V8z\"/>", "align-bottom": "<path d=\"M3 20h18M7 4v12h3V4zM14 9v7h3V9z\"/>",
    "align-center": "<path d=\"M3 5h18v14H3zM9 12h6M12 9v6\"/>",
    "distribute-x": "<path d=\"M3 4v16M21 4v16M9 8h6v8H9z\"/>", "distribute-y": "<path d=\"M4 3h16M4 21h16M8 9v6h8V9z\"/>",
    "fit": "<path d=\"M3 5h18v14H3zM8 5v14M16 5v14\"/>", "fill": "<path d=\"M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5M8 9h8v6H8z\"/>",
    "flip-x": "<path d=\"M12 3v18M9 7v10H3zM15 7v10h6z\"/>", "flip-y": "<path d=\"M3 12h18M7 9h10V3zM7 15h10v6z\"/>",
    "copy-anchor": COPY, "copy-motion": COPY, "paste-anchor": PASTE, "paste-motion": PASTE,
    "stagger": "<path d=\"M3 15h8v4H3zM8 9h8v4H8zM13 3h8v4h-8z\"/>", "stagger-top": "<path d=\"M3 3h8v4H3zM8 9h8v4H8zM13 15h8v4h-8z\"/>", "start-together": "<path d=\"M4 3v18M8 4h12v4H8zM8 10h9v4H8zM8 16h11v4H8z\"/>",
    "reset-position": "<path d=\"M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5\"/>", "reset-scale": "<path d=\"M4 4h16v16H4zM8 16l8-8M11 8h5v5\"/>", "reset-rotation": "<path d=\"M19 12a7 7 0 1 1-2-5M19 3v5h-5M12 9v3h3\"/>", "reset-all": "<path d=\"M5 12a7 7 0 1 0 2-5M5 3v5h5M9.5 9.5l5 5M14.5 9.5l-5 5\"/>",
    "rotate-right": "<path d=\"M19 12a7 7 0 1 1-2-5M19 3v5h-5\"/>", "rotate-left": "<path d=\"M5 12a7 7 0 1 0 2-5M5 3v5h5\"/>"
  };
  /** Nome curto (dentro do grupo), nome completo (sozinho), explicação e outras palavras que a busca aceita. */
  var WORDS = {
    "align-left": ["Esquerda", "Alinhar à esquerda", "Encosta o clipe na esquerda. A animação vai junto."],
    "align-hcenter": ["Meio", "Centralizar na horizontal", "Centraliza o clipe na horizontal.", "lados"],
    "align-right": ["Direita", "Alinhar à direita", "Encosta o clipe na direita."],
    "align-top": ["Topo", "Alinhar no topo", "Encosta o clipe em cima.", "cima"],
    "align-vcenter": ["Meio", "Centralizar na vertical", "Centraliza o clipe na vertical.", "altura"],
    "align-bottom": ["Base", "Alinhar embaixo", "Encosta o clipe embaixo.", "baixo base"],
    "align-center": ["Centro", "Centralizar", "Centraliza o clipe nos dois sentidos.", "meio centro alinhar"],
    "distribute-x": ["Em linha", "Distribuir em linha", "Deixa o mesmo espaço entre os clipes, na horizontal.", "espaço lado"],
    "distribute-y": ["Em coluna", "Distribuir em coluna", "Deixa o mesmo espaço entre os clipes, na vertical.", "espaço"],
    "fit": ["Caber", "Caber na tela", "O clipe aparece inteiro na tela. Pode sobrar borda.", "fit ajustar escala"],
    "fill": ["Preencher", "Preencher a tela", "O clipe cobre a tela toda. Pode cortar as pontas.", "fill cobrir escala"],
    "rotate-right": ["+90°", "Girar +90°", "Gira 90° para a direita, sem sair do lugar.", "rotação rodar"],
    "rotate-left": ["-90°", "Girar -90°", "Gira 90° para a esquerda, sem sair do lugar.", "rotação rodar"],
    "flip-x": ["Espelhar", "Espelhar", "Troca a esquerda pela direita, sem sair do lugar. Clique de novo para voltar.", "flip inverter horizontal"],
    "flip-y": ["Virar", "Virar de cabeça para baixo", "Troca o topo pela base, sem sair do lugar. Clique de novo para voltar.", "flip inverter espelhar vertical"],
    "copy-anchor": ["Copiar", "Copiar anchor", "Guarda onde está o anchor do clipe selecionado."],
    "paste-anchor": ["Colar", "Colar anchor", "Põe o anchor no mesmo ponto da imagem nos clipes selecionados. Nada sai do lugar."],
    "copy-motion": ["Copiar", "Copiar movimento", "Guarda posição, tamanho, giro e anchor do clipe selecionado, com os keyframes.", "motion animação"],
    "paste-motion": ["Colar", "Colar movimento", "Substitui posição, tamanho, giro e anchor dos clipes selecionados pelos copiados.", "motion animação"],
    "stagger": ["De baixo", "Um a um, de baixo", "Move os clipes na timeline para começarem um depois do outro. O da trilha mais baixa entra primeiro. Deixe cada um em uma trilha.", "escalonar entrar sequência"],
    "stagger-top": ["De cima", "Um a um, de cima", "Move os clipes na timeline para começarem um depois do outro. O da trilha mais alta entra primeiro. Deixe cada um em uma trilha.", "escalonar entrar sequência"],
    "start-together": ["Juntos", "Começar juntos", "Move os clipes selecionados para começarem no mesmo instante.", "sincronizar"],
    "reset-position": ["Posição", "Zerar posição", "Volta o clipe para o meio da tela.", "resetar padrão"],
    "reset-scale": ["Tamanho", "Zerar tamanho", "Volta a Escala para 100%.", "resetar padrão escala"],
    "reset-rotation": ["Giro", "Zerar giro", "Volta a Rotação para 0°.", "resetar padrão rotação"],
    "reset-all": ["Tudo", "Zerar tudo", "Volta posição, tamanho, giro e anchor do Motion.", "resetar padrão"],
    "split-cols-2": ["2 colunas", "2 colunas", "", "dividir lado empilhado grade"], "split-rows-2": ["2 linhas", "2 linhas", "", "dividir lado empilhado grade"], "split-cols-3": ["3 colunas", "3 colunas", "", "dividir lado empilhado grade"],
    "split-rows-3": ["3 linhas", "3 linhas", "", "dividir lado empilhado grade"], "split-big-2": ["1 + 2", "1 grande + 2", "", "dividir lado empilhado grade"], "split-grid-4": ["4 partes", "4 partes", "", "dividir lado empilhado grade"]
  };
  var EXPLAIN = {
    reference: { clip: "Os cantos e o centro são os da própria imagem.", group: "Os clipes selecionados contam como uma imagem só e ganham o mesmo ponto.", frame: "Os cantos e o centro são os da tela do vídeo, mesmo que a imagem seja menor." },
    mode: { keep: "A tela continua idêntica em todos os quadros.", pivot: "A imagem não sai do lugar agora, mas o zoom e o giro passam a acontecer em volta do novo ponto." },
    target: { both: "Muda o anchor do Motion e o do efeito Transform, se houver.", motion: "Muda só o do Motion, o que aparece em todo clipe.", transform: "Muda só o do efeito Transform." }
  };
  var tools = [], paste = { "paste-anchor": "copiedAnchor", "paste-motion": "copiedMotion" };
  /** Explicação completa, com o que está escolhido agora. */
  function explainTool(t) {
    var text = WORDS[t.id][2];
    if (t.fn === "splitScreen") return "O clipe da trilha mais baixa vai para a primeira parte, à esquerda ou em cima. Cada clipe preenche uma parte da tela, e o que sobra é cortado. Pede até " + t.args.cells.length + " clipes.";
    if (t.fn === "align") return text + (cfg.alignTo === "frame" ? " Em relação à tela." : " Em relação aos clipes selecionados.");
    if (t.fn === "stagger" && t.id !== "start-together") return text + " Intervalo: " + cfg.frames + " quadros.";
    if (paste[t.id]) return info && info[paste[t.id]] ? text + " Copiado de " + info[paste[t.id]] + "." : COPY_FIRST;
    return text;
  }
  function use(t, b) {
    if (paste[t.id] && !(info && info[paste[t.id]])) return say(COPY_FIRST, "warn");
    if (t.fn !== "reset") return run(t.fn, t.args, WORDS[t.id][1] + ": feito", b);
    var sure = asking === t.id;
    ask(null);
    return run("reset", { what: t.args.what, force: sure }, WORDS[t.id][1] + ": feito", b).then(function (r) { if (r && r.confirm) ask(t.id); });
  }
  /** Apagar animação pede um segundo clique no mesmo botão, em até 5 segundos. */
  function ask(id) {
    clearTimeout(ask.timer);
    asking = id;
    marks();
    if (id) ask.timer = setTimeout(function () { ask(null); }, 5000);
  }
  /** Estado de cada botão, onde quer que ele esteja: Colar sem nada copiado, confirmação e estrela. */
  function marks() {
    each("[data-tool]", function (b) {
      var id = b.dataset.tool, on = asking === id;
      if (paste[id]) b.setAttribute("aria-disabled", String(!(info && info[paste[id]])));
      b.classList.toggle("is-asking", on);
      b.lastChild.textContent = on ? "Confirmar" : b.dataset.label;
    });
    each("[data-star]", function (b) {
      var on = cfg.favorites.indexOf(b.dataset.star) !== -1;
      b.setAttribute("aria-pressed", String(on));
      b.dataset.hint = on ? "Tira dos favoritos." : "Põe nos favoritos, a primeira tela do painel.";
    });
  }
  function each(selector, fn) { Array.prototype.forEach.call(document.querySelectorAll(selector), fn); }

  // ---- montagem
  function button(html, title, onClick, explain) {
    var b = document.createElement("button");
    b.type = "button";
    b.innerHTML = html; // só desenhos fixos deste arquivo
    b.setAttribute("aria-label", title);
    if (explain) b.dataset.hint = explain;
    b.addEventListener("click", onClick);
    return b;
  }
  function svg(d, turn) { return "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"" + (turn ? " style=\"transform:rotate(" + turn + "deg)\"" : "") + ">" + d + "</svg>"; }
  function layoutIcon(cells) {
    return cells.map(function (c) { return "<path d=\"M" + (2.5 + c[0] * 19) + " " + (4.5 + c[1] * 15) + "h" + (c[2] * 19) + "v" + (c[3] * 15) + "h-" + (c[2] * 19) + "z\"/>"; }).join("");
  }
  /** full: nome completo, para quando o botão aparece fora do grupo dele. */
  function toolButton(t, full, starred) {
    var box = document.createElement("div"), label = document.createElement("span");
    var b = button(svg(t.fn === "splitScreen" ? layoutIcon(t.args.cells) : ICONS[t.id]), WORDS[t.id][1], function () { use(t, b); });
    label.textContent = b.dataset.label = WORDS[t.id][full ? 1 : 0];
    b.dataset.tool = t.id;
    b.appendChild(label);
    box.className = "ac-tool";
    box.appendChild(b);
    if (starred) {
      var s = button(svg(STAR), "Favorito: " + WORDS[t.id][1], function () { star(t.id); });
      s.className = "ac-star";
      s.dataset.star = t.id;
      box.appendChild(s);
    }
    return box;
  }
  function star(id) {
    var on = cfg.favorites.indexOf(id) !== -1;
    cfg = app.saveConfig({ favorites: on ? cfg.favorites.filter(function (x) { return x !== id; }) : cfg.favorites.concat(id) });
    marks();
    say(WORDS[id][1] + (on ? " saiu dos favoritos." : " entrou nos favoritos."));
  }
  function build() {
    lib.COMMANDS.filter(function (c) { return c.fn === "moveAnchor"; }).forEach(function (c, i) {
      var title = c.name.replace("Acutis: ", ""), where = title.replace("Anchor ", "");
      var b = button(i === 4 ? svg(DOT) : svg(ARROW, TURN[i]), title, function (e) { move(c.args.fx, c.args.fy, e.altKey); },
        "Leva o anchor para o ponto " + where + ". A imagem não sai do lugar. Com Alt, a imagem anda junto.");
      b.className = "ac-cell";
      b.dataset.x = c.args.fx;
      b.dataset.y = c.args.fy;
      $("grid").insertBefore(b, $("marker"));
    });
    tools = lib.COMMANDS.filter(function (c) { return WORDS[c.id]; });
    tools.forEach(function (t) {
      var m = t.id.match(/^(align|distribute|split|reset)-/) || t.id.match(/-(anchor|motion)$/);
      var home = m ? (/^(copy|paste)/.test(t.id) ? "copy-" + m[1] : m[1]) : (t.fn === "stagger" ? "stagger" : "size");
      t.home = home;
      t.words = plain([t.name, WORDS[t.id].join(" "), $(home).parentNode.querySelector("h3").textContent].join(" "));
      $(home).appendChild(toolButton(t, false, true));
    });
  }

  // ---- telas: favoritos, todas, ajustes e o resultado da busca
  var view = "favorites";
  function plain(s) { return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  function found(text) {
    var words = plain(text).split(/\s+/).filter(Boolean);
    return tools.filter(function (t) { return words.every(function (w) { return t.words.indexOf(w) !== -1; }); });
  }
  function draw() {
    var query = $("search").value.trim(), favs = view === "favorites";
    var list = query ? found(query) : (favs ? cfg.favorites.map(function (id) { return tools.filter(function (t) { return t.id === id; })[0]; }) : []);
    $("title").textContent = query ? (list.length ? "Encontrei (Enter usa o primeiro)" : "Nada encontrado. Tente outra palavra.")
      : (favs ? (list.length ? "Seus favoritos" : "Sem favoritos. Abra todas e clique nas estrelas.") : (view === "all" ? "Clique na estrela para pôr nos favoritos" : "Ajustes do anchor"));
    $("tiles").hidden = !(query || favs);
    $("tiles").textContent = "";
    list.forEach(function (t) { $("tiles").appendChild(toolButton(t, true, Boolean(query))); });
    $("all").hidden = Boolean(query) || view !== "all";
    $("settings").hidden = Boolean(query) || view !== "adjust";
    $("more").textContent = query ? "Limpar a busca" : (favs ? "Ver todas as ferramentas" : "Voltar aos favoritos");
    $("adjust").setAttribute("aria-expanded", String(view === "adjust" && !query));
    marks();
    fit();
  }
  function open(name) { $("search").value = ""; view = name; draw(); }

  // ---- lupa: a mesma do Aquinas. Aumenta ou diminui a tela inteira
  var ZOOM_MIN = 0.6, ZOOM_MAX = 1.4, ZOOM_AUTO_MIN = 0.7, zoom = 1;
  function round(z) { return Math.round(z * 20) / 20; }
  /** A disposição depende do espaço que sobra depois da lupa, e não só do tamanho do painel. */
  function setZoom(z) {
    var shell = $("shell"), page = document.documentElement, w = page.clientWidth / z, h = page.clientHeight / z;
    var strip = w >= 640 && h < 270, side = !strip && (w >= 640 || (w >= 460 && h <= 560));
    zoom = z;
    shell.style.setProperty("--zoom", z);
    shell.style.setProperty("--w", w + "px");
    shell.style.setProperty("--h", h + "px");
    shell.classList.toggle("is-strip", strip);
    shell.classList.toggle("is-side", side);
    shell.classList.toggle("is-wide", w >= 640);
    shell.classList.toggle("is-low", !strip && !side && h < 460);
    arrange();
  }
  /** Colunas dos favoritos: as que deixam os botões bem proporcionados e com menos buracos. */
  function arrange() {
    var el = $("tiles"), n = el.children.length, w = el.clientWidth, h = $("shell").classList.contains("is-low") ? 1e6 : el.clientHeight;
    var best = 1, bestScore = Infinity;
    for (var c = 1; c <= Math.min(n, Math.max(2, Math.floor(w / 88))); c++) {
      var rows = Math.ceil(n / c), tall = Math.min(TILE_MAX, h / rows - 6);
      var score = Math.abs(Math.log(w / c / Math.max(20, tall) / 1.5)) + (rows * c - n) / c + (tall < TILE_MIN ? 5 : 0);
      if (score < bestScore) { bestScore = score; best = c; }
    }
    el.style.setProperty("--cols", best);
  }
  var TILE_MIN = 52, TILE_MAX = 168;
  function fit() {
    var auto = !cfg.uiZoom;
    if (!auto) setZoom(round(cfg.uiZoom));
    else if (view === "favorites" && !$("search").value.trim()) {
      for (var z = 1; z > ZOOM_AUTO_MIN - 0.001; z = round(z - 0.05)) {
        setZoom(z);
        var box = $("shell").classList.contains("is-low") ? $("shell") : $("tiles");
        if (box.scrollHeight <= box.clientHeight + 1) break;
      }
    } else setZoom(zoom);
    $("zoom-auto").textContent = auto ? "Auto" : Math.round(cfg.uiZoom * 100) + "%";
    $("zoom-auto").classList.toggle("is-on", auto);
  }
  function setUiZoom(z) { cfg = app.saveConfig({ uiZoom: z && Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, round(z))) }); fit(); }

  function save(patch) { cfg = app.saveConfig(patch); showConfig(); refresh(); }
  function showConfig() {
    each(".ac-seg button", function (b) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(cfg[b.parentNode.dataset.key] === b.dataset.value));
    });
    CHECKS.forEach(function (k) { $(k).checked = cfg[k]; });
    NUMBERS.forEach(function (k) { $(k).value = cfg[k]; });
    each("[data-explains]", function (p) { p.textContent = EXPLAIN[p.dataset.explains][cfg[p.dataset.explains]]; });
    // Fora do padrão, o botão diz o que mudou, mesmo com os ajustes fechados
    var parts = [];
    if (cfg.reference !== "clip") parts.push(cfg.reference === "group" ? "Pontos do grupo" : "Pontos da tela");
    if (cfg.mode !== "keep") parts.push("Zoom no novo ponto");
    if (cfg.target !== "both") parts.push(cfg.target === "motion" ? "Só Motion" : "Só Transform");
    $("adjust-label").textContent = parts.join(" · ") || "Ajustes do anchor";
    $("adjust").dataset.hint = (parts.length ? "Ligado agora: " + parts.join(", ") + ". " : "") + "Escolha em volta do que ficam os 9 pontos, qual anchor muda e o que conta como imagem.";
    show(last.text, last.kind);
  }
  var CHECKS = ["nest", "useCrop", "trimPng"], NUMBERS = ["gap", "margin", "splitGap", "frames"];
  function wire() {
    document.addEventListener("click", function (e) {
      var b = e.target.closest(".ac-seg button"), patch = {};
      if (!b) return;
      patch[b.parentNode.dataset.key] = b.dataset.value;
      save(patch);
    });
    $("adjust").addEventListener("click", function () { open(view === "adjust" ? "favorites" : "adjust"); });
    $("more").addEventListener("click", function () { open($("search").value.trim() ? view : (view === "favorites" ? "all" : "favorites")); });
    $("search").addEventListener("input", draw);
    $("search").addEventListener("keydown", function (e) {
      var first = $("tiles").querySelector("[data-tool]");
      if (e.key === "Escape") open(view);
      else if (e.key === "Enter" && first && $("search").value.trim()) first.click();
    });
    $("zoom-out").addEventListener("click", function () { setUiZoom(zoom - 0.1); });
    $("zoom-in").addEventListener("click", function () { setUiZoom(zoom + 0.1); });
    $("zoom-auto").addEventListener("click", function () { setUiZoom(0); });
    window.addEventListener("resize", fit);
    CHECKS.forEach(function (k) { $(k).addEventListener("change", function () { var p = {}; p[k] = $(k).checked; save(p); }); });
    NUMBERS.forEach(function (k) { $(k).addEventListener("change", function () { var p = {}; p[k] = $(k).value === "" ? "" : Number($(k).value); save(p); }); });
    document.addEventListener("mouseover", hint);
    document.addEventListener("focusin", hint);
    document.addEventListener("mouseleave", function () { show(last.text, last.kind); });
    var applyXY = function (e) {
      if ($("x").value === "" || $("y").value === "") return say("Preencha X e Y.", "error");
      return move(Number($("x").value) / 100, Number($("y").value) / 100, e.altKey);
    };
    $("apply-xy").addEventListener("click", applyXY);
    ["x", "y"].forEach(function (k) { $(k).addEventListener("keydown", function (e) { if (e.key === "Enter") applyXY(e); }); });
    $("undo").addEventListener("click", function () { travel(app.undo(true), "Desfeito"); });
    $("redo").addEventListener("click", function () { travel(app.redo(true), "Refeito"); });
  }

  try {
    ctx = window.AcutisBoot.start(".panel");
    app = ctx.app; lib = ctx.lib;
    cfg = app.getConfig();
    applyTheme();
    build();
    wire();
    showConfig();
    draw();
    app.listen(lib.PLUGIN_ID + ".panel.ping", function () { app.dispatch(lib.PLUGIN_ID + ".panel.pong"); });
    app.listen(lib.PLUGIN_ID + ".changed", refresh);
    // Comando usado pela barra do Augustinus ou por uma tecla: o resultado também aparece aqui
    app.listen(lib.PLUGIN_ID + ".result", function (d) {
      say(d.ok ? d.command + ": feito." : d.error + (d.confirm ? " Use o comando de novo em até 5 segundos para confirmar." : ""), d.ok ? "" : (d.confirm ? "warn" : "error"));
    });
    app.listen("com.totustuusmariae.hub.themeChanged", applyTheme);
    window.addEventListener("focus", function () { applyTheme(); refresh(); });
    document.addEventListener("visibilitychange", refresh);
    setInterval(refresh, 1200);
    refresh();
  } catch (err) {
    window.AcutisBoot.logFailure(err);
    say("O Acutis não abriu: " + err.message, "error");
  }
})();
