# Prova do Acutis no Premiere real

Monta um projeto descartável em `tmp/acutis-lab`, roda o Acutis desta pasta e confere tudo por imagem: as mídias têm quatro quadrados coloridos, e a foto exportada diz onde cada um foi parar.
É teste: não faz parte do plugin, não entra nos ZIPs e recusa qualquer projeto fora de `tmp/acutis-lab/projetos`.

Com o Premiere **fechado** (precisa do `ffmpeg`):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File labs/acutis-real/prova.ps1
```

- `-DeixarAberto`: mantém o projeto aberto. Aí `node labs/acutis-real/prova.js transform nest` repete só essas partes, já com o código atual do plugin.
- `-SoLimpar`: fecha o projeto de teste e tira a ponte.
- Partes: `leitura`, `resolucoes`, `pixel`, `transform`, `nest`, `animado`, `tempo`, `encaixe`, `ferramentas`.
