# W03, W04, W05, W06 — Viabilidade de Geração e Edição de Imagens via Codex (`OBSERVED`)

## 1. W03 — Native Image Generation (`PASS`)

- **Comando executado:** `env -u OPENAI_API_KEY -u CODEX_API_KEY -u OPENAI_BASE_URL /usr/bin/time -v codex exec --skip-git-repo-check --ephemeral -s workspace-write -C .../w03 --json "..."`
- **Exit code:** `0`
- **Tempo de execução:** `41.07 s` (wall clock), CPU `3%` (`0.83s` user, `0.44s` sys)
- **Consumo máximo de memória (RSS):** `251.348 KB` (`~245.5 MB`)
- **Eventos JSONL observados:** `11` eventos (`thread.started`, `turn.started`, `item.started`, `item.completed`, `turn.completed`).
- **Tokens informados pelo provedor:** `input_tokens: 83018` (`cached_input_tokens: 71424`), `output_tokens: 916`, `reasoning_output_tokens: 220`.
- **Artefato gerado:**
  - Origem interna Codex: `$CODEX_HOME/generated_images/01a23cfa-0da3-7bd3-ac7e-d6fd8b86b047/exec-811d3328-d884-437e-a3b2-19bc4176c137.png`
  - Cópia no workspace: [evidence/codex-runs/w03/minimal-blue-cube.png](../evidence/codex-runs/w03/minimal-blue-cube.png)
  - Formato / Dimensões: `PNG image data, 1254 x 1254, 8-bit/color RGB, non-interlaced`
  - Tamanho: `1.449.755 bytes` (`~1.38 MiB`)
  - SHA-256: `b9403616f0e40d49cc682e65073e813070e3b0d482d86e5f57050d6bd5e7ad12`

## 2. W04 — Native Image Editing (`PASS`)

- **Entrada sintética:** [evidence/codex-runs/w04/input-synthetic.png](../evidence/codex-runs/w04/input-synthetic.png) (`512 x 512`, `8-bit RGBA`, `3.800 bytes`, SHA-256 `23be4bbd5bbc1cbe77209d60b033c23a2561970c09aba67bb3d4dceb70f1373d`), anexada via flag oficial `-i` (`localImage`).
- **Comando executado:** `env -u OPENAI_API_KEY -u CODEX_API_KEY -u OPENAI_BASE_URL /usr/bin/time -v codex exec --skip-git-repo-check --ephemeral -s workspace-write -C .../w04 -i .../input-synthetic.png --json "..."`
- **Exit code:** `0`
- **Tempo de execução:** `67.97 s` (`1:07.97` wall clock)
- **Consumo máximo de memória (RSS):** `248.348 KB` (`~242.5 MB`)
- **Tokens informados pelo provedor:** `input_tokens: 106352` (`cached_input_tokens: 93952`), `output_tokens: 1265`, `reasoning_output_tokens: 276`.
- **Artefato editado:**
  - Origem interna Codex: `$CODEX_HOME/generated_images/01a23cfc-0dec-7891-af6a-de8807f52521/exec-c7567421-b4ca-4ef1-b510-80f9d875917d.png`
  - Cópia no workspace: [evidence/codex-runs/w04/edited-output.png](../evidence/codex-runs/w04/edited-output.png)
  - Formato / Dimensões: `PNG image data, 1254 x 1254, 8-bit/color RGB, non-interlaced`
  - Tamanho: `1.203.476 bytes` (`~1.15 MiB`)
  - SHA-256: `aa14fc782ddd09e83455d8e2399ca3df03460956c6218bc1f53cd7becf766740`
- **Preservação do original:** Confirmada (`input-synthetic.png` manteve SHA-256 idêntico).
- **Achado importante:** Mesmo com entrada `512 x 512`, o gerador nativo do Codex produziu `1254 x 1254` (não preserva resolução exata de pixel automaticamente, nem expõe parâmetros de `size`/`quality`/`mask` no modo built-in). Redimensionamentos exatos devem ser feitos via **Sharp** (W09).

## 3. W05 — Codex TypeScript SDK (`@openai/codex-sdk` v0.173.0) (`PASS`)

Inspeção direta do código compilado em [poc/node-local/node_modules/@openai/codex-sdk/dist/index.js](../poc/node-local/node_modules/@openai/codex-sdk/dist/index.js) e execução real em [poc/node-local/src/test-w05.mjs](../poc/node-local/src/test-w05.mjs):

- **Arquitetura interna:** O SDK **não** chama a API HTTP diretamente; ele executa `spawn(codexBinary, ["exec", "--experimental-json", ...])` sobre `@openai/codex` (`0.173.0` empacotado ou `codexPathOverride`).
- **Capacidades validadas em teste real:**
  - Entrada multimodal (`{ type: "local_image", path }`, convertida para `--image`).
  - Streaming de eventos (`runStreamed()`), schema estruturado (`outputSchema`) — identificou `{"dominantColor": "red", "shape": "circle"}` em `5.970,57 ms`.
  - Cancelamento via `AbortSignal` (`abort()` encerrou o turno em `274,08 ms`).
  - Isolamento de ambiente via `CodexOptions.env` (impede herança de `OPENAI_API_KEY`).
- **Limitações observadas do SDK vs App Server:**
  1. `ThreadItem` no `index.d.ts` **não tipa** `image_generation` como item estruturado.
  2. Não passa `--ephemeral` nem expõe o caminho interno `$CODEX_HOME/generated_images/...` diretamente em eventos tipados.
  3. Dispara um novo processo CLI por turno (`startThread`/`resumeThread`), gerando overhead de startup por requisição.

## 4. W06 — Codex App Server (`codex app-server --stdio`) (`PASS`)

Teste vivo executado em [poc/node-local/src/test-w06.mjs](../poc/node-local/src/test-w06.mjs) e schema em [evidence/app-server-schema/codex_app_server_protocol.v2.schemas.json](../evidence/app-server-schema/codex_app_server_protocol.v2.schemas.json):

- **Startup do servidor residente:** `124,77 ms` (`initialize` -> `initialized`).
- **Descoberta de capacidades:** `modelProvider/capabilities/read` retornou `{"imageGeneration": true, "webSearch": true}`.
- **Geração nativa via `thread/start` + `turn/start`:**
  - Tempo do turno: `26.895,8 ms` (`turnStatus: "completed"`).
  - Emitiu notificação tipada `item/completed` com `item.type === "imageGeneration"` (`ImageGenerationThreadItem`), trazendo:
    - `savedPath`: caminho absoluto do PNG em `$CODEX_HOME/generated_images/...`
    - `generationId` e `revisedPrompt`
    - `result` inline (base64, `hasInlineResult: true`) ou `fileId`
    - `failure` tipado para limite de cota (`usageLimitExceeded` com `limitId` e `resetsAt`)
    - `inputImages` (com `path` e `sha256` em edições!)
  - Emitiu `account/rateLimits/updated` em tempo real.
- **Cancelamento nativo (`turn/interrupt`):** Interrompeu um turno ativo retornando `turnStatus: "interrupted"` sem matar o daemon app-server.

## 5. Comparativo Técnico para Integração no Motor Local

| Critério | `codex exec` / `@openai/codex-sdk` | `codex app-server --stdio` |
|---|---|---|
| Autenticação ChatGPT individual sem API Key | Sim | Sim |
| Evento tipado de imagem (`savedPath`, `result`, `failure`) | Não (depende de o agente copiar e responder texto) | **Sim (`ImageGenerationThreadItem`)** |
| Leitura programática de plano e cotas (`account/read`, `rateLimits`) | Não | **Sim** |
| Cancelamento sem matar processo servidor | Não (mata o processo `codex exec`) | **Sim (`turn/interrupt`)** |
| Overhead por requisição | Novo processo CLI a cada turno | Processo residente (`125 ms` boot único) |
| **Recomendação técnica** | Fallback / diagnóstico simples | **Interface principal recomendada para o Adapter Codex** |
