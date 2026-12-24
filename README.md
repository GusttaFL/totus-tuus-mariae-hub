# Totus Tuus Mariae HUB — Augustinus (Premiere Pro 2026)

Ecossistema modular de extensões para **Adobe Premiere Pro** (Windows):
- **HUB:** `Totus Tuus Mariae` (catálogo central para instalar e atualizar plugins futuros)
- **Plugin #1:** **`Augustinus` v1.0.0** — console flutuante **`Ctrl + Espaço`** com **5 bancos × 9 slots rápidos (45 atalhos)**, presets próprios, importação de `.prfpset`, macros e snapshot com importação automática em pasta (Bin) separada.

---

## Como Instalar o Augustinus (3 Passos — Recomendado)

> **Não precisa instalar Node.js, Git nem abrir terminal.** Também **não precisa de permissão de Administrador**.

1. Acesse a página oficial de **[Releases](https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/latest)** e baixe **`Instalar-Augustinus-Windows.zip`**.
2. Extraia o arquivo `.zip` em qualquer pasta e dê **duplo clique em `Instalar-Augustinus.bat`**.
   - Se o Windows mostrar o aviso azul do SmartScreen (*"O Windows protegeu o computador"*), clique em **Mais informações → Executar assim mesmo**.
   - O instalador baixa o pacote oficial da Release, confere a integridade **SHA-256**, instala em `%APPDATA%\Adobe\CEP\extensions\` e ativa o suporte de extensões (`PlayerDebugMode`).
3. **Abra (ou reinicie) o Adobe Premiere Pro**, selecione um clipe na timeline e aperte **`Ctrl + Espaço`**!
   - Para abrir a janela de configuração ou recuperação: clique no ícone **⚙** da barra, ou vá em **`Window > Extensions > Augustinus (Totus Tuus Mariae)`**.

---

## Como Usar o HUB Gráfico (`Totus Tuus Mariae HUB`)

Use o HUB se quiser uma tela gráfica para **instalar, atualizar, recuperar plugins e trocar temas** fora do Premiere:

- **Pré-requisito único:** [Node.js 18+](https://nodejs.org/) instalado no Windows.
- **Como abrir:**
  1. Na página do repositório, clique no botão verde **`<> Code` → `Download ZIP`**.
  2. Extraia a pasta.
  3. Dê **duplo clique em `Abrir-HUB.bat`** (ele sobe o mini-servidor local em `127.0.0.1` e abre o HUB no navegador).
  4. Ao terminar, clique em **Encerrar HUB**.

---

## Recursos do Augustinus e 4 Temas Nativos

- **Barra rápida (`Ctrl + Espaço`):** busca inteligente (acentos, siglas e palavras soltas), foco automático para sair digitando, arrastar pela área de busca e redimensionar pelos cantos.
- **5 bancos × 9 slots (45 atalhos):** troque de banco com as setas **`‹ ›`** ou teclas `←`/`→`.
- **Meus Presets unificados:** lista seus presets do Premiere (`.prfpset` lido automaticamente) junto com presets capturados do clipe selecionado.
- **Snapshot:** captura o frame atual (`.png` ou `.jpg`) na pasta escolhida e importa automaticamente para uma Bin separada (padrão: `_Snapshots`).
- **4 temas nativos compartilhados** (em `Config & Temas`):
  1. **Christ is King** *(padrão)* — Obsidiana, Azul de Maria e Roxo Litúrgico
  2. **Christ is King — Aurum** — Preto, Branco Marfim e Dourado Sacro
  3. **Gothic Relic** — Gravura P&B minimalista
  4. **Wireframe Low-Fi** — Visual tracejado do preview inicial
- **Artes personalizáveis por tela:** você pode escolher a imagem de fundo da **barra**, de **cada aba do painel**, do **HUB** e da **textura atrás dos slots** (todas com enquadramento automático focado na cabeça/rosto).

---

## Para Desenvolvedores (Onde Rodar os Comandos)

> **Editores não precisam rodar nenhum comando abaixo** — eles servem apenas para quem quiser alterar o código, compilar o overlay ou rodar a bateria de testes.

**Onde digitar esses comandos:**
1. Abra a pasta do projeto no Explorador de Arquivos.
2. Segure **`Shift`**, clique com o **botão direito** em um espaço vazio da pasta e escolha **Abrir no Terminal** (ou **Abrir janela do PowerShell aqui**).
3. Cole o comando desejado e aperte `Enter`:

```powershell
npm.cmd run sync                 # Sincroniza core-bridge e theme-engine para o plugin
npm.cmd run build:overlay        # Baixa WebView2 (NuGet oficial) e compila AugustinusOverlay.exe
npm.cmd run hub                  # Inicia o servidor local do HUB e abre no navegador
npm.cmd test                     # Roda testes de segurança, parser .prfpset, HUB e E2E virtual
npm.cmd run audit                # Checa sintaxe JS, ES3 do PPRO.jsx, privacidade e segredos
npm.cmd run package:augustinus   # Gera dist/com.totustuusmariae.augustinus-1.0.0.zip + SHA-256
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
  - Instalador 1-clique (`Instalar-Augustinus.bat`) e HUB validam **SHA-256**, bloqueiam **zip-slip** e limitam descompressão a `160 MB`.
- **Limitações reais da API do Adobe Premiere Pro 2026:**
  - Não existe função nativa `applyPreset()` para `.prfpset`; o plugin reconstrói efeitos, valores e keyframes via script.
  - Curvas/rodas do **Lumetri Color** e **Máscaras** não são totalmente graváveis via ExtendScript (use Clipe-Template `.prproj`).
  - Keyframes Bézier customizados tendem a entrar lineares pela API.
  - O `AugustinusOverlay.exe` já vai compilado dentro do pacote `.zip` da Release (WebView2 Runtime já vem instalado no Windows 11/10 moderno).
