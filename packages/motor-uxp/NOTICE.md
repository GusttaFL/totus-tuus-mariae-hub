# Motor TTM

Motor sem painel que os plugins do Totus Tuus Mariae HUB usam para falar com a API nova (UXP) do Premiere.

- Só lê e grava na própria pasta de dados (permissão `plugin`). Não acessa rede nem outros arquivos.
- Só aceita os comandos da lista `COMMANDS` em `main.js`. Nenhum deles roda código recebido.
- Nunca recebe valores de keyframe: usa os que já estão no clipe.

Créditos: a técnica de reaproveitar keyframes lidos de outra sequência, para levar as alças Bézier junto,
foi publicada na Sinuosa, de Felix (FelyxArk), sob licença Apache 2.0. Este código foi escrito do zero.
