# Totus Tuus Mariae HUB — Plugins (Premiere Pro 2026)

Ecossistema modular de extensões para **Adobe Premiere Pro** (Windows), com **1 Release unificada por plugin** (todas as versões agrupadas na mesma página).

![Os três plugins do Totus Tuus Mariae HUB](docs/artes/capa.jpg)

## Instalar tudo (recomendado)

**[Baixar Instalar-TTM-HUB-Windows.zip](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/hub/Instalar-TTM-HUB-Windows.zip)**

1. Feche o Premiere Pro.
2. Extraia o ZIP (botão direito → **Extrair tudo**) e dê dois cliques em **`Instalar-TTM-HUB.bat`**.
   - Se o Windows mostrar o aviso azul (*"O Windows protegeu o computador"*): **Mais informações → Executar assim mesmo**.
3. Abra o Premiere. No Augustinus, selecione um clipe e aperte **`Ctrl + Espaço`**. Os painéis ficam em **`Janela > Extensões`**.

Não precisa instalar Node.js, Python nem ser administrador. Para atualizar ou consertar, rode de novo: presets, slots e configurações não são apagados.

### O que o instalador coloca no PC

| Item | Para que serve | De onde vem |
|---|---|---|
| Augustinus, Aquinas e Caecilia | Os plugins | [Releases](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases) deste repositório |
| Motor TTM | Curvas com as alças exatas. Precisa do Premiere 26.2 ou mais novo; sem ele, o resto funciona | Release do HUB, instalado pelo instalador oficial da Adobe |
| HUB | Atualizar, recuperar plugins e trocar tema (atalho na área de trabalho) | Release do HUB |
| WebView2 | Barra do Augustinus. Quase todo Windows já tem | Microsoft (assinatura conferida) |
| Node.js | Abrir o HUB. Só baixa se o PC não tiver | nodejs.org |
| Análise de som (opcional, ~116 MB) | A Caecilia reconhecer sons no próprio PC: Python, NumPy, ONNX Runtime, FFmpeg e o modelo CED-mini | python.org, PyPI e Hugging Face |

Tudo que é baixado é conferido por SHA-256 antes de ser usado (no WebView2, pela assinatura da Microsoft).

### Requisitos

Windows 10 ou 11 de 64 bits, Premiere Pro 24 ou mais novo e internet durante a instalação.

---

## Plugins e versões

| Plugin | Versão | Release |
|---|---|---|
| **Augustinus** | `v1.2.1` | [Augustinus](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/tag/augustinus) |
| **Aquinas** | `v1.1.1` | [Aquinas](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/tag/aquinas) |
| **Caecilia** | `v1.2.0` | [Caecilia](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/tag/caecilia) |
| **Acutis** | `v1.0.0` | [Acutis](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/tag/acutis) |
| **HUB + Motor TTM** | `v1.1.1` / `v1.0.1` | [HUB](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/tag/hub) |

Só quer o Augustinus? Na Release dele, use **`Instalar-Augustinus-Windows.zip`**.

**Acutis:** instale pelo HUB (atalho na área de trabalho → Acutis → Instalar). Ele entra no instalador único na próxima versão do HUB.

---

## Recursos do Augustinus v1.2.1 e 6 Temas Nativos

![Augustinus: barra de busca, presets e atalhos](docs/artes/augustinus.jpg)

- **Barra rápida (`Ctrl + Espaço`):** busca inteligente (acentos, siglas e palavras soltas), foco automático para sair digitando, ícones SVG unificados, arrastar pela área de busca e redimensionar pelos cantos (borda inferior expande a barra de slots de 1 para 2 linhas).
- **Até 100 slots dinâmicos:** troque de banco com as setas **`‹ ›`**, teclas `←`/`→` ou **scroll do mouse**; clique com o botão direito em slots ocupados para *Mover / Trocar / Remover vínculo*.
- **Atalhos globais de teclado e mouse (Win32):** vincule efeitos, presets e macros a `Mouse4`, `Mouse5`, Botão do Meio, `F1–F12`, `Numpad` e combos com `Ctrl`/`Alt` (ativos apenas com o Premiere em foco).
- **UI Clean + janela sempre visível:** abas por sublinhado, seções retráteis, gerenciador que permanece visível sobre o Premiere (`SWP_NOACTIVATE`), barra de título nativa (DWM) adaptada ao tema e ícone próprio.
- **Meus Presets modulares + lixeira reversível:** captura seletiva de propriedades do clipe, importação `.prfpset` linear `O(N)` e lixeira reversível via `Ctrl+Z` (presets nativos do Premiere são apenas ocultados com segurança).
- **`Ctrl+Z` inteligente no Premiere + Desfazer interno:** desfaz em 1 passo efeitos, presets, macros e curvas aplicados pelos plugins, na ordem certa com as suas próprias edições (sem bloquear playback `Espaço`/`J`/`K`/`L`), além de `Ctrl+Z`/`Ctrl+Y` no painel com aviso de 10s.
- **Visual Macro Builder + 16 cores de Label reais:** criação inteligente de Camada de Ajuste (`HH:MM:SS:FF`) sincronizada ao vivo com as cores de Label do Premiere.
- **Snapshot:** captura o frame atual (`.png` ou `.jpg`) na pasta escolhida e importa automaticamente para uma Bin separada (padrão: `_Snapshots`).
- **Atualização 1-clique pelo HUB:** o HUB consulta `hub/catalog.json` remotamente no GitHub e atualiza os plugins validando SHA-256.
- **6 temas nativos compartilhados** (em `Config & Temas`):
  1. **Christ is King** *(padrão)* — Obsidiana, Azul de Maria e Roxo Litúrgico
  2. **Christ is King — Aurum** — Preto, Branco Marfim e Dourado Sacro
  3. **Gothic Relic** — Gravura P&B minimalista
  4. **Wireframe Low-Fi** — Visual tracejado do preview inicial
  5. **Caecilia Rubric** — Carmesim e Prata, como a rubrica litúrgica
  6. **Cathedral Vitral** — Vitral em Esmeralda e Aço
- **Artes personalizáveis por tela:** você pode escolher a imagem de fundo da **barra**, de **cada aba do painel**, do **HUB** e da **textura atrás dos slots** (todas com enquadramento automático focado na cabeça/rosto).

---

## Aquinas v1.1.1

![Aquinas: editor de curvas de animação](docs/artes/aquinas.jpg)

- **Curva nativa exata:** com o Motor TTM, a curva entra nas alças dos seus keyframes, sem criar outros. Sem o motor, o Aquinas usa o modo com keyframes extras.
- **Modos do gráfico:** Bézier, Velocidade, Valor + Velocidade, Multi-Ponto, Back, Bounce e Elastic.
- **Vários clipes de uma vez:** escolha na mini-timeline em quais trechos aplicar.
- **Um só desfazer:** gráfico e timeline voltam na ordem em que você fez, pelo botão ou por `Ctrl+Z` no Premiere (com o Augustinus instalado).

## Caecilia v1.2.0

![Caecilia: busca de sons com bússola de clima](docs/artes/caecilia.jpg)

- **Uma busca só** para o seu PC e para acervos livres da internet, com a licença de cada item à vista.
- **Análise de som no próprio PC:** reconhece o que toca em cada arquivo, sem enviar o áudio para lugar nenhum.
- **Bússola de clima, pasta ao vivo e créditos prontos** quando a licença pede atribuição.
- **IA opcional (Gemini):** usa a sua chave, guardada criptografada no seu Windows.

## Acutis v1.0.0

- **Anchor point sem susto:** muda o anchor de vários clipes de uma vez, no Motion e no Transform. A imagem fica onde está e a animação não muda.
- **Tamanho real:** conta Crop, Scale Height/Width, Transform e Scale to Frame Size. Em nests, o centro é o da imagem de dentro.
- **Atalhos:** alinhar, distribuir, caber, preencher, girar, espelhar, zerar, tela dividida, entrar um depois do outro e copiar o movimento.
- **Limites:** texto, gráfico e MOGRT não informam o tamanho, então vale o quadro inteiro, com aviso. Giro junto com zoom pode criar muitos keyframes.

## HUB v1.1.1

![HUB: instalar, atualizar e trocar o tema dos plugins](docs/artes/hub.jpg)

---

## Para Desenvolvedores (Onde Rodar os Comandos)

> **Editores não precisam rodar nenhum comando abaixo** — eles servem apenas para quem quiser alterar o código, compilar o overlay ou rodar a bateria de testes.

**Onde digitar esses comandos:**
1. Abra a pasta do projeto no Explorador de Arquivos.
2. Segure **`Shift`**, clique com o **botão direito** em um espaço vazio da pasta e escolha **Abrir no Terminal** (ou **Abrir janela do PowerShell aqui**).
3. Cole o comando desejado e aperte `Enter`:

```powershell
npm.cmd run sync:all             # Sincroniza core-bridge e theme-engine para todos os plugins
npm.cmd run build:overlay        # Baixa WebView2 (NuGet oficial) e compila AugustinusOverlay.exe
npm.cmd run hub                  # Inicia o servidor local do HUB e abre no navegador
npm.cmd test                     # Roda testes de segurança, parser .prfpset, HUB e E2E virtual
npm.cmd run audit                # Checa sintaxe JS, ES3 do PPRO.jsx, privacidade e segredos
npm.cmd run package:augustinus   # Gera só o ZIP do Augustinus em dist/ + SHA-256
npm.cmd run prepare:release      # Gera plugins, Motor, HUB e instaladores em dist/ e grava os SHA-256 (não publica nada)
npm.cmd run install:augustinus   # Instala localmente em %APPDATA%\Adobe\CEP\extensions
```

*(Usamos `npm.cmd` porque o Windows PowerShell bloqueia `npm.ps1` por padrão em muitos PCs.)*

---

## Segurança e Limitações Reais

- **Segurança (implementada no código):**
  - Servidores locais vinculados estritamente a `127.0.0.1` em porta efêmera, com validação exata de `Host`/`Origin`/`Sec-Fetch-Site`, bloqueio de `OPTIONS` e autenticação *timing-safe* via cabeçalho (nunca em query string).
  - Limite de payload UTF-8 (`413` com `Connection: close`) e `req.resume()` em rejeições antecipadas.
  - Sem rota de execução livre de shell/ExtendScript.
  - Validação de caminhos locais bloqueando URLs, UNC (inclusive barras mistas `\/` e `/\`), prefixo `-` e `..`.
  - `importBackup` e `/api/config` validam todas as seções antes de gravar em disco; atalhos (`hotkey`) exigem `Ctrl` ou `Alt` tanto no Node quanto no `OverlayHost.cs`.
  - Parser XML `.prfpset` estritamente linear `O(N)` sem regex com backtracking e com tetos de profundidade, objetos, presets, componentes e parâmetros.
  - Instaladores e HUB validam **SHA-256**, bloqueiam **zip-slip**, nomes especiais do Windows e pacotes grandes demais, e devolvem a versão anterior se algo falhar.
  - Programas do Windows são abertos pelo caminho completo, nunca só pelo nome.
  - As chaves de API da Caecilia ficam criptografadas pela conta do Windows (DPAPI).
- **Limitações reais da API do Adobe Premiere Pro 2026:**
  - Não existe função nativa `applyPreset()` para `.prfpset`; o plugin reconstrói efeitos, valores e keyframes via script.
  - Curvas/rodas do **Lumetri Color** e **Máscaras** não são totalmente graváveis via ExtendScript (use Clipe-Template `.prproj`).
  - A API comum não grava as alças das curvas: por isso existe o **Motor TTM** (Premiere 26.2 ou mais novo). Sem ele, a curva entra aproximada, com aviso.
  - As extensões não são assinadas pela Adobe: o instalador liga o `PlayerDebugMode` do usuário, que permite ao Premiere carregar extensões sem assinatura.
  - O `AugustinusOverlay.exe` já vai compilado dentro do pacote `.zip` da Release (o instalador confere se o Windows já tem o WebView2).
