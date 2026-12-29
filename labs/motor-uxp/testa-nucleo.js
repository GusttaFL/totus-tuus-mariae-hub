"use strict";
const test = require("node:test"), assert = require("node:assert"), N = require("./nucleo/biblioteca.js");
test("régua: linear e simetria", () => {
  assert.ok(Math.abs(N.bezier([1 / 3, 1 / 3, 2 / 3, 2 / 3], 0.37) - 0.37) < 1e-9);
  assert.ok(Math.abs(N.bezier([0.42, 0, 0.58, 1], 0.5) - 0.5) < 1e-9);
});
test("alças em velocidade: linear dá a velocidade média dos dois lados", () => {
  const [o, i] = N.alcas([1 / 3, 1 / 3, 2 / 3, 2 / 3], 100, 2, "velocidade");
  assert.ok(Math.abs(o.v - 50) < 1e-9 && Math.abs(i.v - 50) < 1e-9);
});
test("número inteiro vira quase-inteiro e inválido é recusado", () => {
  assert.notStrictEqual(N.num(400), "400."); assert.ok(Math.abs(Number(N.num(400)) - 400) < 1e-6);
  assert.throws(() => N.num(NaN)); assert.throws(() => N.num(Infinity));
});
