"use strict";
// O link é deste site (ou de um subdomínio)? Procurar o nome em qualquer ponto do texto aceitaria outros sites.
module.exports = function isHost(link, host) {
  const name = new URL(String(link)).hostname;
  return name === host || name.endsWith("." + host);
};
