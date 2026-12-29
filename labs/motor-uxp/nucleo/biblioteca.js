"use strict";
// Monta o "projeto-biblioteca": um .prproj pequeno cujos keyframes já têm as alças desejadas.
// Só mexe em texto XML, para servir igual no Node do CEP e no UXP.
var PASSO = 8475667200; // 1 quadro a 29,97: distância entre os keyframes da biblioteca

function objetos(xml) {
  var mapa = {}, re = /\n\t<(\w+) (?:ObjectID|ObjectUID)="([^"]+)"[^>]*>[\s\S]*?\n\t<\/\1>/g, m;
  while ((m = re.exec(xml))) mapa[m[2]] = { tag: m[1], texto: m[0], ini: m.index, fim: m.index + m[0].length };
  return mapa;
}
function campo(t, tag) { var m = new RegExp("<" + tag + ">([^<]*)</" + tag + ">").exec(t); return m ? m[1] : null; }

// Número no formato do .prproj. Inteiro vira quase-inteiro: o Premiere lê "400." como 40 (achado da Sinuosa).
function num(v) {
  if (typeof v !== "number" || !isFinite(v)) throw new Error("valor inválido na curva");
  if (Math.abs(v) < 1e-12) return "0.";
  return String(Number.isInteger(v) ? v + 1e-8 * (v > 0 ? 1 : -1) : Number(v.toPrecision(15)));
}

/**
 * Trecho com curva CSS (x1,y1,x2,y2) entre dois valores -> alças do arquivo.
 * escrita "velocidade": altura = inclinação da alça (delta/duração do trecho). "deslocamento": como o Aquinas exporta hoje.
 * Devolve [saida do 1º keyframe, entrada do 2º], cada uma { v, x }.
 */
function alcas(curva, delta, segundos, escrita) {
  var ox = Math.min(1, Math.max(0.001, curva[0])), ix = Math.min(1, Math.max(0.001, 1 - curva[2]));
  var oy = curva[1] * delta, iy = (1 - curva[3]) * delta;
  if (escrita === "deslocamento") return [{ v: oy, x: ox }, { v: -iy, x: ix }];
  return [{ v: oy / (ox * segundos), x: ox }, { v: iy / (ix * segundos), x: ix }];
}

/** linhas: { indiceDoParametro: [[velEntrada, inflEntrada, velSaida, inflSaida], ...] } ; pontos: índices que são ponto (Position). */
function montar(xmlModelo, opts) {
  var xml = xmlModelo, novoId = opts.uuid;
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("modelo inválido");
  xml = xml.replace(/\r?\n\t*<Project\.Metadata\.Schema>[\s\S]*?<\/Project\.Metadata\.Schema>/, "");
  var mapa = objetos(xml), motion = null, qual;
  for (qual in mapa) if (mapa[qual].tag === "VideoFilterComponent" && campo(mapa[qual].texto, "MatchName") === "AE.ADBE Motion") { if (motion) throw new Error("modelo com mais de um Motion"); motion = mapa[qual]; }
  if (!motion) throw new Error("modelo sem Motion");
  var refs = {}, re = /<Param Index="(\d+)" ObjectRef="([^"]+)"\/>/g, m;
  while ((m = re.exec(motion.texto))) refs[m[1]] = m[2];
  var trocas = Object.keys(opts.linhas).map(function (i) {
    var o = mapa[refs[i]], ponto = (opts.pontos || []).indexOf(Number(i)) >= 0;
    if (!o) throw new Error("modelo sem o parâmetro " + i);
    var velho = campo(o.texto, "Keyframes");
    if (!velho) throw new Error("parâmetro " + i + " sem keyframes no modelo");
    var t0 = BigInt(velho.split(",")[0]);
    var kf = opts.linhas[i].map(function (r, n) {
      var v = ponto ? (n % 2 ? "0.7:0.6" : "0.3:0.3") : (Number(i) === 6 ? "0.5" : "100.");
      return (t0 + BigInt(n) * BigInt(PASSO)) + "," + v + ",5,0," + r.map(num).join(",") + (ponto ? ",5,4,0,0,0,0" : "");
    }).join(";") + ";";
    return { o: o, texto: o.texto.replace(/<Keyframes>[^<]*<\/Keyframes>/, "<Keyframes>" + kf + "</Keyframes>") };
  }).sort(function (a, b) { return b.o.ini - a.o.ini; });
  trocas.forEach(function (t) { xml = xml.slice(0, t.o.ini) + t.texto + xml.slice(t.o.fim); });
  // IDs novos: dois projetos importados não podem repetir ObjectUID.
  var ids = {};
  (xml.match(/ObjectUID="[^"]+"/g) || []).forEach(function (x) { ids[x.slice(11, -1)] = true; });
  Object.keys(ids).forEach(function (id) { xml = xml.split(id).join(novoId()); });
  return xml.split("<Name>" + opts.nomeModelo + "</Name>").join("<Name>" + opts.nome + "</Name>");
}

/** Valor exato da curva CSS no tempo t (0..1), por bisseção. É a régua da prova. */
function bezier(curva, t) {
  if (t <= 0) return 0; if (t >= 1) return 1;
  function b(a, c, s) { return 3 * a * s * (1 - s) * (1 - s) + 3 * c * s * s * (1 - s) + s * s * s; }
  var lo = 0, hi = 1, s, i;
  for (i = 0; i < 60; i++) { s = (lo + hi) / 2; if (b(curva[0], curva[2], s) < t) lo = s; else hi = s; }
  return b(curva[1], curva[3], s);
}

module.exports = { montar: montar, alcas: alcas, bezier: bezier, objetos: objetos, campo: campo, num: num };
