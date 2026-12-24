# Totus Tuus Mariae HUB — Augustinus (Premiere Pro 2026)

Ecossistema modular de extensões para Adobe Premiere Pro 2026:
- **HUB:** `Totus Tuus Mariae` (`com.totustuusmariae.*`)
- **Plugin #1:** `Augustinus` (`com.totustuusmariae.augustinus` v1.0.0)

## Estrutura do Projeto

- `packages/theme-engine/` — Motor de temas unificado (cores, bordas, fontes, ornamentos góticos, animações suaves e imagens de fundo em botões, slots, barra e painel) compartilhado entre o HUB e todos os plugins.
  - `themes/christ-is-king/` — Tema padrão *Catholic Gothic (Cathedral Nocturne)* com fonte **Poppins**, **Azul de Maria + Roxo Litúrgico**, e 6 artes monocromáticas exclusivas.
  - `themes/christ-is-king-aurum/` — Variação expressiva em **Preto, Branco Marfim e Dourado Sacro** com as 6 artes sagradas.
  - `themes/gothic-relic/` — Variação minimalista de gravura **Preto & Branco** com traço seco e destaque sutil apenas ao interagir.
  - `themes/wireframe-lowfi/` — O tema tracejado mostrado no preview inicial.
- `packages/core-bridge/` — SDK compartilhado (servidor HTTP loopback endurecido, logger com scrub de segredos, armazenamento atômico separado por namespace, parser XML `.prfpset` e barramento HUB Bus).
- `packages/overlay-host/` — Mini-overlay nativo Windows (WinForms + WebView2) que sobe invisível com o Premiere, responde ao `Ctrl + Espaço` e fecha junto com o Premiere.
- `plugins/augustinus/` — Plugin completo com:
  - Extensão `.bg` (`AutoVisible: false`, auto-start em `ApplicationInitialized`)
  - Painel de recuperação/configuração em `Window > Extensions > Augustinus (Totus Tuus Mariae)`
  - Barra flutuante com busca, ações rápidas e **5 bancos × 9 slots (45 atalhos)** com setas `‹ ›`
  - Captura de presets do clipe, importador `.prfpset`, macros multi-etapa e snapshot com importação automática em Bin separado.
- `hub/` — **Totus Tuus Mariae HUB** com instalador/catálogo (`hub-manager.js`), catálogo oficial (`catalog.json`), interface (`ui/index.html`) e servidor local endurecido (`hub-server.js` + `abrir-hub.ps1`) com validação SHA-256, bloqueio de zip-slip e limite de descompressão.
- `scripts/` — Sincronização de pacotes compartilhados, empacotamento `.zip` e instalação local sem Admin (`%APPDATA%\Adobe\CEP\extensions\`).

## Como Personalizar Temas (Cores e Imagens de Botões)

1. Copie uma pasta de tema (ex.: `packages/theme-engine/themes/christ-is-king`) para `%APPDATA%\TotusTuusMariaeHub\themes\meu-tema\`.
2. Coloque suas imagens (`.png`, `.jpg`, `.webp`, `.svg`) em `meu-tema/assets/`.
3. Edite `theme.json` definindo tokens como:
   - `"accent": "#d4af37"`
   - `"btn-bg-image": "assets/botao.png"`
   - `"slot-bg-image": "assets/slot.png"`
   - `"panel-bg-image": "assets/fundo.png"`
   - `"bg-overlay-opacity": "0.28"`
4. Opcionais: adicione regras extras em `theme.css`.
5. No painel `Window > Extensions > Augustinus`, aba **5. Config & Temas**, selecione o tema e clique em **Aplicar Tema em Todo o Ecossistema**.

Caminhos de imagem com `..`, absolutos, UNC ou URLs externas são bloqueados pelo `theme-engine`.

## Comandos Úteis

```powershell
npm run sync                 # Sincroniza core-bridge e theme-engine para o plugin
npm run build:overlay        # Baixa WebView2 (NuGet oficial) e compila AugustinusOverlay.exe
npm run hub                  # Inicia o servidor local do HUB e abre a interface no navegador
npm test                     # Roda testes de segurança, parser .prfpset, storage/temas, HUB e E2E virtual
npm run audit                # Checa sintaxe JS, ES3 do PPRO.jsx, privacidade e segredos
npm run package:augustinus   # Gera dist/com.totustuusmariae.augustinus-1.0.0.zip + SHA-256
npm run install:augustinus   # Instala em %APPDATA%\Adobe\CEP\extensions e ativa PlayerDebugMode
```

## Modelo de Segurança (Implementado)

- Servidor local vinculado estritamente a `127.0.0.1` em porta efêmera.
- Validação exata de `Host` (`127.0.0.1:<porta>` ou `localhost:<porta>`).
- Rejeição de `OPTIONS`, qualquer `Origin` (inclusive `Origin: null`) e `Sec-Fetch-Site` cross-site (`403`).
- Autenticação obrigatória *timing-safe* (`crypto.timingSafeEqual`) via cabeçalho `X-TTM-Token` em todas as rotas; tokens em query string são rejeitados (`401`).
- Limite de payload em bytes UTF-8 (`413 Payload Too Large` com `Connection: close`, sem destruir o socket abruptamente).
- Sem rota de execução livre de shell/ExtendScript.
- Validação estrita de caminhos locais (leitura exige arquivo regular existente; escrita de snapshot permite arquivo novo, bloqueando URLs, UNC inclusive barras mistas `\/`/`/\`, prefixo `-` e `..`).
- `importBackup` e `/api/config` validam integralmente todas as seções antes de gravar em disco; atalhos (`hotkey`) exigem `Ctrl` ou `Alt` tanto no Node quanto no `OverlayHost.cs`.
- Parser XML `.prfpset` estritamente linear `O(N)` sem regex com backtracking e com tetos de profundidade, objetos, presets, componentes e parâmetros.
- Tokens/segredos removidos do `env` do subprocesso overlay; configuração inicial enviada apenas via `stdin`.
- Encerramento limpo da árvore do overlay no Windows via `taskkill /PID <pid> /T /F`.

## Limitações Reais da API do Premiere Pro 2026

- Não existe função nativa `applyPreset()` para `.prfpset`; o plugin reconstrói efeitos, valores e keyframes via script a partir de JSON ou XML `.prfpset`.
- Curvas/rodas gráficas do **Lumetri Color** e **Máscaras** não são totalmente graváveis via ExtendScript; para esses casos use o cofre de Templates (`.prproj`).
- Keyframes Bézier customizados tendem a entrar lineares pela API; o modo *Bake Bézier* pode ser adicionado para casos avançados.
- Repositório público oficial: `https://github.com/GusttaFL/totus-tuus-mariae-hub`.
- `build:overlay` precisa de acesso à rede na primeira execução para baixar o pacote NuGet `Microsoft.Web.WebView2` e compilá-lo com o `csc.exe` do Windows.
- Nota sobre testes: `npm test` inclui testes unitários, ofensivos e a suíte E2E virtual (`tests/virtual-editing-e2e.test.js`), mas a aplicação visual real dentro do Premiere Pro 2026 deve ser confirmada no host após reiniciar o aplicativo.
