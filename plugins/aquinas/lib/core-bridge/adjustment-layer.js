"use strict";
/**
 * Gera um .prproj mínimo só com uma Camada de Ajuste, no tamanho e fps da sequência.
 * O ExtendScript não tem comando para criar uma; importar um projeto é o único caminho.
 */
var fs = require("fs");
var path = require("path");
var zlib = require("zlib");
var crypto = require("crypto");

function buildAdjustmentLayerPrproj(opts) {
  var o = opts || {};
  var w = Math.round(Number(o.width));
  var h = Math.round(Number(o.height));
  var ticks = String(o.frameTicks || "");
  if (!(w >= 16 && w <= 16384)) w = 1920;
  if (!(h >= 16 && h <= 16384)) h = 1080;
  if (!/^[1-9]\d{8,12}$/.test(ticks)) ticks = "8475667200";

  var xml = fs.readFileSync(path.join(__dirname, "adjustment-layer.template.xml"), "utf8");
  // IDs novos a cada geração: dois projetos importados não podem repetir ObjectUID
  var ids = {};
  (xml.match(/ObjectUID="[^"]+"/g) || []).forEach(function (m) { ids[m.slice(11, -1)] = crypto.randomUUID(); });
  Object.keys(ids).forEach(function (id) { xml = xml.split(id).join(ids[id]); });
  xml = xml.replace(/<ClipID>[^<]*<\/ClipID>/, "<ClipID>" + crypto.randomUUID() + "</ClipID>");
  xml = xml.replace(/(<VideoStream [\s\S]*?<FrameRate>)\d+([\s\S]*?<FrameRect>)[^<]*/, "$1" + ticks + "$2" + "0,0," + w + "," + h);
  xml = xml.replace(/<MediaFrameRate>\d+/, "<MediaFrameRate>" + ticks);
  return zlib.gzipSync(Buffer.from(xml, "utf8"));
}

module.exports = { buildAdjustmentLayerPrproj: buildAdjustmentLayerPrproj };
