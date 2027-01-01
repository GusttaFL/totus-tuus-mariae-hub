"use strict";

// Acutis em condições extremas: resoluções fora do 16:9 e 9:16, pixel não quadrado, nests de tamanhos diferentes, taxas de quadros,
// velocidades, clipe ao contrário e valores no limite. Quem julga é um renderizador escrito à parte, que só lê o que ficou gravado.
const test = require("node:test"), assert = require("node:assert/strict");
const { createPremiere, TICKS } = require("./helpers/premiere-sim.js");

const sec = (s) => Math.round(s * TICKS);
// [largura, altura, proporção do pixel]
const SEQS = [[1920, 1080], [1080, 1920], [1080, 1080], [1080, 1350], [2560, 1080], [3840, 1080], [4096, 1716], [1440, 1080, "4:3"], [720, 480, "10:11"], [720, 576, "1024:702"], [8192, 4320], [10240, 8192], [320, 240], [1081, 607], [10000, 500], [64, 2000]];
const MEDIA = [[1920, 1080], [1080, 1920], [3840, 2160], [4000, 3000], [3000, 4500], [12000, 300], [90, 4000], [16, 16], [1, 1], [1023, 767], [1440, 1080, "1.3333"], [720, 576, "1.0940"], [8192, 8192]];
const RATES = [TICKS * 1001 / 24000, TICKS / 24, TICKS / 25, TICKS * 1001 / 30000, TICKS / 30, TICKS / 50, TICKS * 1001 / 60000, TICKS / 60, TICKS * 1001 / 120000].map(Math.round);
const square = (s) => [s[0] * String(s[2] || 1).split(":").reduce((a, b) => a / b), s[1]];
/** "Scale to Frame Size": a imagem é ajustada ao quadro por baixo, com a Escala ainda em 100%. */
const fitted = (c) => { const k = Math.min(c.screen[0] / c.px[0], c.screen[1] / c.px[1]); c.fitted = true; c.px = c.px.map((v) => v * k); };

function generator(seed) {
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return { next, R: (a, b) => a + next() * (b - a), pick: (l) => l[Math.floor(next() * l.length)], chance: (p) => next() < p };
}
function world(seq = [1920, 1080], opts = {}) {
  const sim = createPremiere(Object.assign({ width: seq[0], height: seq[1], par: seq[2], timebase: Math.round(TICKS / 30), videoEffects: ["Horizontal Flip", "Vertical Flip"] }, opts));
  const host = sim.load("acutis"), screen = square(seq);
  const dress = (c, size) => {
    for (const n of ["Anti-flicker Filter", "Crop Left", "Crop Top", "Crop Right", "Crop Bottom"]) c.comps[1].properties.push(sim.prop(n, 0));
    c.m = c.comps[1].properties; c.px = square(size); c.screen = c.screen || screen;
    c.transform = (v = {}) => {
      const d = { 0: [0.5, 0.5], 1: [0.5, 0.5], 2: true, 3: 100, 4: 100, 5: 0, 6: 0, 7: 0, 8: 100, ...v };
      const comp = sim.comp("AE.ADBE Geometry2", "Transform", ["Anchor Point", "Position", "Uniform Scale", "Scale", "", "Skew", "Skew Axis", "Rotation", "Opacity"].map((n, i) => sim.prop(n, d[i])));
      c.comps.splice(2, 0, comp);
      return comp.properties;
    };
    return c;
  };
  const add = (o = {}) => {
    const size = o.nest ? [o.nest.seq.frameSizeHorizontal, o.nest.seq.frameSizeVertical, o.nest.par] : o.size || [1920, 1080];
    const item = o.nest ? o.nest.item : o.item || sim.Item(o.name || "clip", { size: o.text ? null : size.slice(0, 2), par: size[2], durSec: o.mediaSec || 60, mediaTc: o.mediaTc !== false, path: "C:/m/a.mp4" });
    const c = o.into ? o.into.put(o.track || 0, item, o.start || 0, o.dur || 2) : sim.put("video", o.track || 0, item, o.start || 0, o.dur || 2);
    if (o.into) c.screen = o.into.px;
    if (o.speed) c.speed = o.speed;
    c.reversed = Boolean(o.reversed); c.mediaSec = o.mediaSec || 60;
    c.inT = Math.round(sec(o.inSec || 0) * (o.speed || 1));
    return dress(c, o.text ? (o.into ? [o.into.seq.frameSizeHorizontal, o.into.seq.frameSizeVertical, o.into.par] : seq) : size);
  };
  const nest = (size, more = {}) => Object.assign(sim.addSequence(more.name || "Nest", size[0], size[1], { par: size[2], mediaTc: true, durSec: 60, ...more }), { px: square(size), par: size[2] });
  const run = (fn, a) => { const r = host(fn, a || {}); assert.equal(r.ok, true, fn + ": " + r.error); assert.deepEqual(r.data.errors || [], [], fn); return r.data; };
  return { sim, host, add, nest, run, screen };
}

// ---- renderizador independente
const M = { pos: 0, scale: 1, width: 2, uniform: 3, rot: 4, anchor: 5 }, T = { anchor: 0, pos: 1, uniform: 2, scale: 3, width: 4, skew: 5, rot: 7 };
function stage(p, i, t, size, posSize) {
  const at = (n) => p[n].raw.at(t), rad = at(i.rot) * Math.PI / 180, sy = at(i.scale) / 100, sx = at(i.uniform) ? sy : at(i.width) / 100;
  const A = at(i.anchor), P = at(i.pos), ax = i.skew ? -at(i.skew + 1) * Math.PI / 180 : 0, tan = i.skew ? Math.tan(at(i.skew) * Math.PI / 180) : 0;
  return ([x, y]) => {
    const dx = (x - A[0] * size[0]) * sx, dy = (y - A[1] * size[1]) * sy, u = [dx * Math.cos(rad) - dy * Math.sin(rad), dx * Math.sin(rad) + dy * Math.cos(rad)];
    const k = (u[0] * Math.cos(ax) + u[1] * Math.sin(ax)) * tan; // inclinação depois do giro, medida por imagem no 26.5.4
    return [P[0] * posSize[0] + u[0] - k * Math.sin(ax), P[1] * posSize[1] + u[1] + k * Math.cos(ax)];
  };
}
/** Leva um ponto da imagem (px) até a tela da sequência onde o clipe está, no instante t da mídia. */
function toScreen(c, t, p, from = c.comps.length) {
  for (let n = from - 1; n > 1; n--) {
    const m = c.comps[n].matchName;
    if (/Geometry2/.test(m)) p = stage(c.comps[n].properties, T, t, c.px, c.px)(p);
    else if (/Horizontal Flip/.test(m)) p = [c.px[0] - p[0], p[1]];
    else if (/Vertical Flip/.test(m)) p = [p[0], c.px[1] - p[1]];
  }
  return stage(c.m, M, t, c.px, c.screen)(p);
}
/** Instante da mídia (o relógio dos keyframes) de cada quadro da timeline. Ao contrário: duração − entrada − 1 quadro, andando para trás (regra 66). */
function frames(w, c) {
  const n = Math.round((c.end - c.start) / w.sim.frame), v = c.speed || 1;
  return Array.from({ length: n }, (_, f) => (c.reversed ? sec(c.mediaSec) - c.inT - w.sim.frame - f * w.sim.frame * v : c.inT + f * w.sim.frame * v));
}
const cornersOf = (c, t) => [[0, 0], [c.px[0], 0], c.px, [0, c.px[1]]].map((p) => toScreen(c, t, p));
const film = (w, c) => frames(w, c).map((t) => cornersOf(c, t));
function drift(a, b) {
  let worst = 0;
  a.forEach((q, f) => q.forEach((p, i) => { worst = Math.max(worst, Math.hypot(p[0] - b[f][i][0], p[1] - b[f][i][1])); }));
  return worst;
}
/** Retângulo visível na tela: a área da imagem (px), já com o Crop do Motion. */
function shown(c, t, area = [0, 0, c.px[0], c.px[1]]) {
  const at = (n) => c.m[n].raw.at(t) / 100, [W, H] = c.px;
  const b = [Math.max(area[0], W * at(7)), Math.max(area[1], H * at(8)), Math.min(area[2], W * (1 - at(9))), Math.min(area[3], H * (1 - at(10)))];
  const q = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map((p) => toScreen(c, t, p, 2)), x = q.map((p) => p[0]), y = q.map((p) => p[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}
const near = (a, b, tol, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, (msg || "") + " " + JSON.stringify(a) + " ≠ " + JSON.stringify(b)));
const each = (fn) => SEQS.forEach((s) => MEDIA.forEach((m) => fn(s, m, s.join("x") + " com " + m.join("x"))));
const loose = (...sizes) => 1e-7 * Math.max(1, ...sizes.flat().filter((v) => typeof v === "number")) + 0.001; // arredondamento, em px

test("toda resolução com toda imagem, parada: os 9 pontos não movem a imagem", () => {
  each((s, m, name) => {
    const w = world(s), c = w.add({ size: m });
    c.m[0].setValue([0.31, 0.74]); c.m[1].setValue(63); c.m[4].setValue(27);
    const before = film(w, c).slice(0, 1);
    w.sim.select(c);
    for (const fy of [0, 0.5, 1]) for (const fx of [0, 0.5, 1]) {
      w.run("moveAnchor", { fx, fy });
      near(c.m[5].getValue(), [fx, fy], 1e-6, name);
      assert.ok(drift(before, film(w, c).slice(0, 1)) < loose(s, m), name + " andou " + drift(before, film(w, c).slice(0, 1)));
    }
    w.run("moveAnchor", { fx: 0, fy: 1, reference: "frame" });
    near(c.m[0].getValue(), [0, 1], 1e-6, name + ", canto da tela");
    assert.ok(drift(before, film(w, c).slice(0, 1)) < loose(s, m) * 20, name);
  });
});

test("alinhar, caber, preencher, girar e dividir em toda resolução com toda imagem", () => {
  each((s, m, name) => {
    const w = world(s), c = w.add({ size: m }), [W, H] = w.screen, tol = loose(s, m) * 10, t = 0;
    w.sim.select(c);
    c.m[1].setValue(40); c.m[7].setValue(12); c.m[10].setValue(25);
    w.run("align", { side: "left" }); near([shown(c, t)[0]], [0], tol, name);
    w.run("align", { side: "bottom", margin: 5 }); near([shown(c, t)[3]], [H * 0.95], tol, name);
    w.run("align", { side: "center" }); let b = shown(c, t); near([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [W / 2, H / 2], tol, name);
    const fit = w.host("frameClip", { kind: "fit" }), need = Math.min(W / (c.px[0] * 0.88), H / (c.px[1] * 0.75)) * 100;
    b = shown(c, t);
    assert.equal(fit.ok, true, name + ": " + fit.error);
    near([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [W / 2, H / 2], tol, name + ", caber fica no centro");
    if (need <= 10000) assert.ok(Math.abs(b[2] - b[0] - W) < tol || Math.abs(b[3] - b[1] - H) < tol, name + ", caber encosta");
    else { near([c.m[1].getValue()], [10000], 1e-6, name); assert.ok(fit.data.warnings.includes("scale-limit"), name + " avisa que chegou no limite"); }
    c.m[4].setValue(33);
    const fill = w.host("frameClip", { kind: "fill" });
    if (!(fill.data.warnings || []).includes("scale-limit")) {
      // Cobrir: cada canto da tela cai dentro da imagem
      const r = -33 * Math.PI / 180, k = c.m[1].getValue() / 100, P = c.m[0].getValue(), A = c.m[5].getValue();
      for (const q of [[0, 0], [W, 0], [W, H], [0, H]]) {
        const dx = q[0] - P[0] * W, dy = q[1] - P[1] * H, x = (dx * Math.cos(r) - dy * Math.sin(r)) / k + A[0] * c.px[0], y = (dx * Math.sin(r) + dy * Math.cos(r)) / k + A[1] * c.px[1];
        assert.ok(x > c.px[0] * 0.12 - tol && x < c.px[0] + tol && y > -tol && y < c.px[1] * 0.75 + tol, name + ", preencher deixa buraco");
      }
    }
    const mid = (x) => [(x[0] + x[2]) / 2, (x[1] + x[3]) / 2], was = mid(shown(c, t));
    w.run("rotate", { degrees: 57 }); near(mid(shown(c, t)), was, tol, name + ", girar");
    c.m[4].setValue(0);
    const split = w.host("splitScreen", { cells: [[1 / 3, 0, 1 / 3, 1]], gap: 10 });
    assert.equal(split.ok, true, name + ": " + split.error);
    if (!split.data.warnings.includes("scale-limit") && W / 3 > 20) near(shown(c, t), [W / 3 + 5, 0, W * 2 / 3 - 5, H], tol, name + ", dividir");
    w.sim.stats.writes.length = 0;
    for (const p of c.m) for (const v of [].concat(p.getValue())) assert.ok(typeof v !== "number" || isFinite(v), name + ": " + p.displayName + " = " + v);
  });
});

test("nest de um tamanho em sequência de outro: o centro é o da imagem de dentro, e nada sai do lugar", () => {
  SEQS.forEach((outer) => SEQS.forEach((inner, n) => {
    const m = MEDIA[n % MEDIA.length], name = inner.join("x") + " dentro de " + outer.join("x") + ", imagem " + m.join("x");
    const w = world(outer), box = w.nest(inner), photo = w.add({ into: box, size: m }), c = w.add({ nest: box });
    photo.m[0].setValue([0.3, 0.6]); photo.m[1].setValue(Math.min(box.px[0] / photo.px[0], box.px[1] / photo.px[1]) * 40);
    c.m[0].setValue([0.7, 0.2]); c.m[1].setValue(130); c.m[4].setValue(-18);
    const before = film(w, c).slice(0, 1), center = toScreen(c, 0, toScreen(photo, 0, [photo.px[0] / 2, photo.px[1] / 2]));
    w.sim.select(c);
    w.run("moveAnchor", { fx: 0.5, fy: 0.5 });
    near(c.m[5].getValue(), [0.3, 0.6], 1e-6, name);
    near([c.m[0].getValue()[0] * w.screen[0], c.m[0].getValue()[1] * w.screen[1]], center, loose(outer, inner, m) * 10, name);
    assert.ok(drift(before, film(w, c).slice(0, 1)) < loose(outer, inner, m) * 10, name);
    c.m[4].setValue(0);
    const r = w.run("frameClip", { kind: "fit" });
    if (r.warnings.includes("scale-limit")) return near([c.m[1].getValue()], [10000], 1e-6, name);
    const p = shown(photo, 0), b = shown(c, 0, p);
    assert.ok(Math.abs(b[2] - b[0] - w.screen[0]) < 0.01 || Math.abs(b[3] - b[1] - w.screen[1]) < 0.01, name + ", caber usa a imagem de dentro " + b);
  }));
});

test("nest dentro de nest dentro de nest, cada uma com um tamanho e uma taxa de quadros", () => {
  const g = generator(11);
  for (let n = 0; n < 120; n++) {
    const w = world(g.pick(SEQS), { timebase: g.pick(RATES) }), sizes = [g.pick(SEQS), g.pick(SEQS), g.pick(SEQS)], name = "caso " + n + " " + JSON.stringify(sizes);
    const boxes = sizes.map((s, i) => w.nest(s, { name: "N" + i, timebase: g.pick(RATES) })), chain = [w.add({ nest: boxes[0] })];
    chain.push(w.add({ into: boxes[0], nest: boxes[1] }), w.add({ into: boxes[1], nest: boxes[2] }), w.add({ into: boxes[2], size: g.pick(MEDIA) }));
    chain.slice(1).forEach((c) => { c.m[0].setValue([g.R(0.4, 0.6), g.R(0.4, 0.6)]); c.m[1].setValue(Math.min(c.screen[0] / c.px[0], c.screen[1] / c.px[1]) * g.R(20, 60)); });
    chain[0].m[4].setValue(g.R(-180, 180)); chain[0].m[1].setValue(g.R(10, 400));
    // Imagem com menos de um vigésimo de pixel na nest de fora não aparece: ali vale a composição
    const k = chain.slice(1).reduce((s, c) => s * c.m[1].getValue() / 100, 1);
    if (Math.min(...chain[3].px) * k < 0.05) continue;
    const photo = chain[3], center = chain.reduceRight((p, c) => toScreen(c, 0, p), [photo.px[0] / 2, photo.px[1] / 2]), before = film(w, chain[0]).slice(0, 1);
    w.sim.select(chain[0]);
    w.run("moveAnchor", { fx: 0.5, fy: 0.5 });
    const P = chain[0].m[0].getValue(), tol = loose(...sizes, w.screen) * 20;
    near([P[0] * w.screen[0], P[1] * w.screen[1]], center, tol, name);
    assert.ok(drift(before, film(w, chain[0]).slice(0, 1)) < tol, name);
  }
});

/** Preenche um estágio com valores e animações sorteados. */
function randomize(g, w, c, p, i, mild) {
  const clock = frames(w, c), lo = Math.min(clock[0], clock[clock.length - 1]), hi = Math.max(clock[0], clock[clock.length - 1]);
  const anim = (prop, make) => {
    const n = 2 + Math.floor(g.next() * 4), list = [];
    let t = lo - (hi - lo) * g.R(0, 0.3);
    for (let k = 0; k < n && t >= 0; k++) { list.push({ t: Math.round(t), v: make(), i: g.pick([0, 0, 4, 5]), in: 0, out: 0 }); t += w.sim.frame * Math.max(1, (hi - lo) / w.sim.frame * g.R(0.05, 0.6)); }
    if (list.length > 1) prop.raw.set(list); else prop.setValue(make());
  };
  const set = (k, chance, make) => (g.chance(chance) ? anim(p[k], make) : p[k].setValue(make()));
  set(i.pos, 0.4, () => [g.R(-0.5, 1.5), g.R(-0.5, 1.5)]);
  set(i.scale, 0.4, () => g.R(5, mild ? 150 : 250));
  p[i.uniform].setValue(g.chance(0.6));
  set(i.width, 0.2, () => g.R(5, 200));
  set(i.rot, 0.3, () => g.R(-400, 400));
}

test("sorteio de 500 casos: resolução, taxa de quadros, velocidade, clipe ao contrário e efeitos misturados", () => {
  const g = generator(2027);
  let worst = 0, refused = 0;
  for (let n = 0; n < 500; n++) {
    const seq = g.pick(SEQS), m = g.pick(MEDIA), w = world(seq, { timebase: g.pick(RATES), curvedPath: g.chance(0.5), mediaInOut: g.chance(0.1) });
    const speed = g.pick([1, 1, 1, 0.1, 0.5, 0.8, 2, 3.7]), reversed = g.chance(0.3), dur = g.pick([0.05, 0.4, 1.5]);
    const c = w.add({ size: m, speed, reversed, inSec: g.R(0, 4), dur, start: g.pick([0, 7, 80000]), mediaSec: 60 });
    const name = "caso " + n + ": " + seq.join("x") + " com " + m.join("x") + ", velocidade " + speed + (reversed ? " ao contrário" : "");
    randomize(g, w, c, c.m, M);
    if (g.chance(0.25)) fitted(c);
    if (g.chance(0.4)) { const p = c.transform(); randomize(g, w, c, p, T, true); if (g.chance(0.5)) { p[5].setValue(g.R(-50, 50)); p[6].setValue(g.R(-180, 180)); } }
    if (g.chance(0.3)) { c.m[7].setValue(g.R(0, 60)); c.m[10].setValue(g.R(0, 60)); }
    const before = film(w, c), scale = Math.max(1, Math.max(m[0], m[1], seq[0], seq[1]) / 4000);
    w.sim.cti = c.start / TICKS + g.R(-1, dur + 1); w.sim.select(c);
    const o = { fx: g.pick([0, 0.5, 1, g.next()]), fy: g.pick([0, 0.5, 1]), reference: g.pick(["clip", "clip", "frame"]) }, r = w.host("moveAnchor", o);
    if (!r.ok) {
      assert.match(r.error, /escala 0/, name + ": " + r.error);
      assert.ok(drift(before, film(w, c)) / scale < 0.75, name + ", recusado mas mudou");
      refused++;
      continue;
    }
    const moved = drift(before, film(w, c)) / scale;
    assert.ok(moved < 0.75, name + " andou " + moved + " px");
    if (!r.data.armed) continue; // o anchor já estava no ponto pedido
    w.run("undoLast");
    const back = drift(before, film(w, c)) / scale;
    assert.ok(back < 0.75, name + ", desfazer deixou " + back + " px");
    w.run("redoLast");
    const again = drift(before, film(w, c)) / scale;
    assert.ok(again < 0.75, name + ", refazer deixou " + again + " px");
    worst = Math.max(worst, moved, back, again);
  }
  assert.ok(worst > 0 && refused < 50, "mediu de verdade: recusou " + refused + " de 500");
});

test("giro de voltas inteiras (360° a 3600°) não é confundido com clipe parado", () => {
  for (const turns of [1, 2, 3, 4, 8, 10]) for (const dur of [2, 9]) {
    const w = world([1080, 1350]), c = w.add({ size: [900, 700], dur });
    c.m[4].raw.set([{ t: 0, v: 0 }, { t: sec(dur), v: 360 * turns }]);
    const before = film(w, c);
    w.sim.select(c); w.run("moveAnchor", { fx: 0, fy: 0 });
    assert.ok(drift(before, film(w, c)) < 0.4, turns + " voltas: andou " + drift(before, film(w, c)) + " px");
  }
});

test("partir do novo ponto: a imagem fica parada no playhead em toda resolução, velocidade e sentido", () => {
  const g = generator(5);
  for (let n = 0; n < 200; n++) {
    const seq = g.pick(SEQS), m = g.pick(MEDIA), w = world(seq, { timebase: g.pick(RATES) }), speed = g.pick([1, 0.5, 2]), reversed = g.chance(0.4), c = w.add({ size: m, speed, reversed, inSec: 1, dur: 1 });
    const clock = frames(w, c), f = Math.floor(g.next() * clock.length), [a, b] = [Math.min(clock[0], clock[clock.length - 1]), Math.max(clock[0], clock[clock.length - 1])];
    c.m[1].raw.set([{ t: Math.round(a), v: g.R(20, 80) }, { t: Math.round(b), v: g.R(90, 200) }]); c.m[4].raw.set([{ t: Math.round(a), v: 0 }, { t: Math.round(b), v: g.R(-90, 90) }]);
    const was = [cornersOf(c, clock[f])];
    w.sim.cti = (c.start + f * w.sim.frame) / TICKS; w.sim.select(c);
    w.run("moveAnchor", { fx: g.pick([0, 1]), fy: g.pick([0, 1]), mode: "pivot" });
    assert.ok(drift(was, [cornersOf(c, clock[f])]) < loose(seq, m) * 20, "caso " + n + ", quadro " + f + (reversed ? " ao contrário" : "") + ": " + drift(was, [cornersOf(c, clock[f])]));
  }
});

test("copiar o movimento entre clipes de sentido, velocidade e resolução diferentes: mesmos valores em cada quadro", () => {
  for (const [ra, rb] of [[false, false], [true, false], [false, true], [true, true]]) for (const [va, vb] of [[1, 1], [0.5, 2], [3, 0.8]]) {
    const w = world([2560, 1080]), a = w.add({ size: [4000, 3000], reversed: ra, speed: va, inSec: 2 }), b = w.add({ track: 1, size: [500, 900], reversed: rb, speed: vb, inSec: 1 });
    const ca = frames(w, a), cb = frames(w, b), at = (f) => Math.round(ca[f]);
    a.m[1].raw.set([at(5), at(40)].sort((x, y) => x - y).map((t, i) => ({ t, v: i ? 150 : 30, i: 5, in: 0, out: 0 })));
    a.m[0].raw.set([at(0), at(20), at(50)].sort((x, y) => x - y).map((t, i) => ({ t, v: [[0, 0], [1, 0.2], [0.4, 0.9]][i] })));
    w.sim.select(a); w.run("copyMotion"); w.sim.select(b); w.run("pasteMotion");
    for (let f = 0; f < 60; f++) {
      assert.ok(Math.abs(b.m[1].raw.at(cb[f]) - a.m[1].raw.at(ca[f])) < 0.05, `quadro ${f}, ${ra}/${rb}, ${va}/${vb}: ${b.m[1].raw.at(cb[f])} em vez de ${a.m[1].raw.at(ca[f])}`);
      near(b.m[0].raw.at(cb[f]), a.m[0].raw.at(ca[f]), 0.0005, "Position no quadro " + f);
    }
  }
});

test("Scale to Frame Size: a imagem não anda, caber dá 100% e a nest usa a imagem de dentro", () => {
  each((s, m, name) => {
    const w = world(s); w.add({ size: [500, 500], dur: 1 }); const c = w.add({ size: m, start: 3 });
    fitted(c); w.sim.cti = 3; w.sim.select(c);
    c.m[0].setValue([0.4, 0.7]); c.m[1].setValue(70); c.m[4].setValue(-35);
    const before = film(w, c).slice(0, 1);
    w.run("moveAnchor", { fx: 1, fy: 0 });
    assert.ok(drift(before, film(w, c).slice(0, 1)) < loose(s, m) * 10, name);
    c.m[4].setValue(0); w.run("frameClip", { kind: "fit" });
    near([c.m[1].getValue()], [100], 0.001, name);
  });
  const w = world([1080, 1350]), box = w.nest([1920, 1080]), photo = w.add({ into: box, size: [4000, 3000] }), c = w.add({ nest: box });
  photo.m[0].setValue([0.35, 0.6]); photo.m[1].setValue(15); fitted(c); w.sim.select(c);
  w.run("moveAnchor", { fx: 0.5, fy: 0.5 }); near(c.m[5].getValue(), [0.35, 0.6], 1e-6, "centro da imagem de dentro");
});

test("texto que está em duas sequências de tamanhos diferentes: cada uma usa o seu quadro", () => {
  const w = world([1080, 1920]), item = w.sim.Item("Texto", {}), wide = w.nest([3840, 1080]), t = w.add({ item, text: true });
  w.sim.select(t);
  near([w.host("selectionInfo", {}).data.clips[0].ratio], [1080 / 1920], 1e-6);
  const inside = w.add({ into: wide, item, text: true }), c = w.add({ track: 1, nest: wide });
  inside.m[1].setValue(50);
  w.sim.select(c);
  near([w.host("selectionInfo", {}).data.clips[0].ratio], [3840 / 1080], 1e-4, "o tamanho guardado da outra sequência não vale aqui");
});

test("imagem quase toda fora da tela da nest, invisível ou minúscula: ação segura e número válido", () => {
  const cases = {
    "fora da tela": (p) => p.m[0].setValue([4, 4]), "um fio na borda": (p) => { p.m[0].setValue([-0.4999, 0.5]); }, "escala 0": (p) => p.m[1].setValue(0),
    "crop total": (p) => { p.m[7].setValue(100); }, "crop cruzado": (p) => { p.m[7].setValue(70); p.m[9].setValue(70); }, "transparente": (p) => p.comps[0].properties[0].setValue(0), "gigante": (p) => p.m[1].setValue(10000)
  };
  for (const [name, change] of Object.entries(cases)) {
    const w = world([1080, 1350]), box = w.nest([1920, 1080]), p = w.add({ into: box }), c = w.add({ nest: box });
    change(p); w.sim.select(c);
    const before = film(w, c).slice(0, 1);
    w.run("moveAnchor", { fx: 0, fy: 1 });
    assert.ok(drift(before, film(w, c).slice(0, 1)) < 0.01, name);
    for (const v of c.m[5].getValue()) assert.ok(v >= -1e-6 && v <= 1 + 1e-6, name + ": anchor em " + c.m[5].getValue());
    for (const fn of ["frameClip", "align", "rotate", "splitScreen"]) w.host(fn, { kind: "fill", side: "left", degrees: 90, cells: [[0, 0, 0.5, 1]], gap: 0 });
    for (const q of c.m) for (const v of [].concat(q.getValue())) assert.ok(typeof v !== "number" || isFinite(v), name + ": " + q.displayName);
    assert.equal(w.host("selectionInfo", { stills: true }).ok, true);
  }
  // Nest vazia
  const w = world(), c = w.add({ nest: w.nest([500, 900]) });
  w.sim.select(c); w.run("moveAnchor", { fx: 1, fy: 1 }); near(c.m[5].getValue(), [1, 1], 1e-6);
});

test("tela dividida: espaço maior que a parte é recusado com um aviso claro, em resolução pequena", () => {
  const w = world([320, 240]), c = w.add();
  w.sim.select(c);
  const state = w.sim.state(), r = w.host("splitScreen", { cells: [[1 / 3, 0, 1 / 3, 1]], gap: 400 });
  assert.equal(r.ok, false); assert.match(r.error, /[Ee]spaço/); assert.equal(w.sim.state(), state);
});

test("clipe ao contrário sem a duração da mídia: animado é recusado, parado funciona", () => {
  const w = world(), c = w.add({ reversed: true, mediaTc: false });
  w.sim.select(c); w.run("moveAnchor", { fx: 0, fy: 0 });
  c.m[1].raw.set([{ t: sec(50), v: 50 }, { t: sec(51), v: 90 }]);
  const state = w.sim.state(), r = w.host("moveAnchor", { fx: 1, fy: 1 });
  assert.equal(r.ok, false); assert.match(r.error, /ao contrário/); assert.equal(w.sim.state(), state);
});

test("limites: 1 quadro, keyframes fora do clipe, 600 keyframes e uma hora de animação", () => {
  let w = world([1080, 1350], { timebase: RATES[8] }), c = w.add({ dur: 0.001 });
  c.m[1].raw.set([{ t: 0, v: 50 }, { t: sec(1), v: 200 }]);
  let before = film(w, c); w.sim.select(c); w.run("moveAnchor", { fx: 0, fy: 0 }); assert.ok(drift(before, film(w, c)) < 0.4, "1 quadro");

  w = world([2560, 1080]); c = w.add({ inSec: 10 });
  c.m[4].raw.set([{ t: sec(1), v: 0, i: 5, in: 0, out: 0 }, { t: sec(30), v: 700, i: 5, in: 0, out: 0 }]);
  before = film(w, c); w.sim.select(c); w.run("moveAnchor", { fx: 1, fy: 0 }); assert.ok(drift(before, film(w, c)) < 0.4, "keyframes fora");

  w = world([1080, 1920]); c = w.add({ dur: 20 });
  c.m[1].raw.set(Array.from({ length: 600 }, (_, i) => ({ t: i * w.sim.frame, v: 50 + (i * 37) % 90, i: [0, 4][i % 2] })));
  before = film(w, c); w.sim.select(c); w.run("moveAnchor", { fx: 0, fy: 1 }); assert.ok(drift(before, film(w, c)) < 0.4, "600 keyframes");

  w = world(); c = w.add({ dur: 3600, mediaSec: 4000 });
  c.m[1].raw.set([{ t: 0, v: 100 }, { t: sec(3600), v: 130 }]);
  w.sim.select(c);
  const started = Date.now(), r = w.host("moveAnchor", { fx: 0, fy: 0 });
  assert.equal(r.ok, true, r.error); assert.ok(Date.now() - started < 5000, "uma hora de zoom lento em " + (Date.now() - started) + " ms");
  assert.equal(r.data.bakedKeys, 2);
});
