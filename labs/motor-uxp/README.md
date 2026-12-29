# Laboratório: motor UXP

Prova de que o Premiere aceita curvas Bézier **exatas com 2 keyframes** pela API oficial, sem DLL e sem copiar e colar.
É teste: não faz parte dos plugins, não entra nos ZIPs e só mexe em projetos dentro de `tmp/motor-lab/projetos`.

## Como funciona
1. `nucleo/biblioteca.js` grava um projeto pequeno (XML puro) cujos keyframes já têm as alças pedidas.
2. `motor/` (plugin UXP sem painel) importa esse projeto e lê os keyframes prontos.
3. `ponte-cep/` desfaz a importação, que assim não fica no projeto nem no histórico.
4. O motor troca tempo e valor dos keyframes lidos e os põe na propriedade do clipe, em uma transação.

## Rodar (Premiere fechado)
```powershell
node labs/motor-uxp/prepara.js
powershell -ExecutionPolicy Bypass -File labs/motor-uxp/instala.ps1
```
Abra `tmp/motor-lab/projetos/TTM Motor Lab.prproj` e rode `prova.js --modelo`, `prova2.js` ou `prova3.js` com o Node, cada um num projeto recém-criado (`reinicia.ps1` faz isso). Para tirar: `instala.ps1 -Remover`.

## Crédito
A ideia de reaproveitar keyframes lidos de outra sequência, e o cuidado com números inteiros no `.prproj`, vêm da [Sinuosa](https://github.com/FelyxArk/sinuosa), de Felix (FelyxArk), Apache 2.0. O código daqui foi escrito do zero.

## Prova da versão definitiva

O motor que vale está em `packages/motor-uxp`. Com o Premiere fechado:

- `prova-motor.ps1`: instala o motor, abre um projeto descartável, mede tudo e limpa. `-DeixarAberto` mantém aberto; `-SoLimpar` fecha e remove a ponte de teste.
- `prova-motor.ps1 -Prova prova-augustinus.js`: aplica cada preset com curva do seu Premiere (só leitura) pelo Augustinus e compara com as alças salvas; testa também desfazer, clipe acelerado, vários clipes e macro.
- `node estresse.js 250`: repete aplicações e desfazer no projeto deixado aberto, para achar erros raros.
