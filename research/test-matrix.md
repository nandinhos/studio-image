# Matriz Consolidada de Testes e Métricas (W01–W10)

Todos os testes listados abaixo foram executados diretamente no workspace `/home/gacpac/projects/studio-image` em `2026-12-03`, sem credenciais de API Key (`OPENAI_API_KEY` / `CODEX_API_KEY` removidas nos testes de execução) e com evidências preservadas em [evidence/](../evidence/).

## 1. Status por Workload

| Workload | Descrição | Status | Evidência Principal |
|---|---|---|---|
| **W01** | Environment Discovery | **PASS** | [environment.md](./environment.md) — Ubuntu 24.04.1 WSL2, Node `v24.22.2`, npm `11.19.1`, `codex-cli 0.170.0`, `rustc 1.96.0`, `cargo 1.96.0`, `webkit2gtk-4.1 2.52.6`, `libsqlite3-dev 3.45.1`, `sharp 0.34.5`. (`pnpm` e `patchelf` ausentes; `cargo-tauri` substituível por `@tauri-apps/cli`). |
| **W02** | Authentication Discovery | **PASS** | [w02-w06-probe.json](../evidence/w02-w06-probe.json) — `Logged in using ChatGPT`, `account.type: "chatgpt"`, `planType: "plus"`, `capabilities.imageGeneration: true`, `credits.balance: "0"`. |
| **W03** | Native Image Generation | **PASS** | [w03/events.jsonl](../evidence/codex-runs/w03/events.jsonl), [minimal-blue-cube.png](../evidence/codex-runs/w03/minimal-blue-cube.png) — `1254x1254` PNG (`1.449.755` bytes, exit `0`). |
| **W04** | Native Image Editing | **PASS** | [w04/events.jsonl](../evidence/codex-runs/w04/events.jsonl), [edited-output.png](../evidence/codex-runs/w04/edited-output.png) — Editou [input-synthetic.png](../evidence/codex-runs/w04/input-synthetic.png) (`512x512`) para `1254x1254` PNG (`1.203.476` bytes, exit `0`), preservando original intacto. |
| **W05** | Codex TypeScript SDK (`@openai/codex-sdk 0.173.0`) | **PASS** | [w05-result.json](../evidence/w05-codex-sdk/w05-result.json) — Entrada `local_image` + `outputSchema` + `runStreamed` + `AbortSignal` (`274,08 ms` abort). |
| **W06** | Codex App Server (`codex app-server --stdio`) | **PASS** | [w06-result.json](../evidence/w06-app-server/w06-result.json), [app-server-schema/](../evidence/app-server-schema/) — Boot `124,77 ms`, geração nativa via `turn/start` (`ImageGenerationThreadItem` com `savedPath` e `hasInlineResult: true`), `turn/interrupt` (`turnStatus: "interrupted"`). |
| **W07** | Node.js Local Adapter (`Fastify` + guards) | **PASS** | [w07-result.json](../evidence/w07-node-adapter/w07-result.json) — Subprocesso seguro, JSONL, timeout (`327,04 ms`), cancelamento (`307,63 ms`), MIME magic bytes, SHA-256, confinamento de diretórios, loopback HTTP + proteção Host/Origin/Bearer. |
| **W08** | Tauri v2 Sidecar PoC | **PASS** | [w08-result.json](../evidence/w08-tauri-sidecar/w08-result.json), [run.log](../evidence/w08-tauri-sidecar/run.log) — Build `2.35 s`, boot+ready+IPC+shutdown `0.35 s` sob `xvfb-run`, sidecar Node+Sharp `0.34.5`, zero processos zumbis. |
| **W09** | Deterministic Image Processing (`Sharp`) | **PASS** | [w09-result.json](../evidence/w09-sharp/w09-result.json), [processed-output.png](../evidence/w09-sharp/processed-output.png) — Brilho, contraste, saturação, resize `384x384`, rotação `90°`, texto SVG em `47,88 ms`, original preservado. |
| **W10** | Architecture Convergence | **PASS** | [architecture-comparison.md](./architecture-comparison.md) — Estimativa de `85%–92%` de reuso entre Edição Web Local e Edição Desktop, com contratos desacoplados definidos. |

## 2. Métricas Quantitativas Observadas

| Execução | Startup / Boot | Tempo Total | Memória Máx (RSS) | Artefato / Saída | SHA-256 / Integridade | Exit Code |
|---|---|---|---|---|---|---|
| **W02/W06 Probe** (`app-server`) | `133 ms` | `~0.4 s` | — | JSON capabilities + 8 modelos | PII redatado | `0` |
| **W03** (`codex exec` geração) | — | `41.07 s` | `251.348 KB` (`~245.5 MB`) | `1.449.755 B` (`1254x1254` PNG) | `b9403616f0e40d49cc682e65073e813070e3b0d482d86e5f57050d6bd5e7ad12` | `0` |
| **W04** (`codex exec` edição) | — | `67.97 s` | `248.348 KB` (`~242.5 MB`) | `1.203.476 B` (`1254x1254` PNG) | `aa14fc782ddd09e83455d8e2399ca3df03460956c6218bc1f53cd7becf766740` (input `23be4bbd...` intacto) | `0` |
| **W05** (`@openai/codex-sdk`) | — | `5.97 s` (multimodal) / `274 ms` (abort) | — | JSON `{"dominantColor":"red","shape":"circle"}` | Thread `01a23cfe-beb7-7db2-9e43-ed8c80000394` | `0` |
| **W06** (`app-server` gen + int) | `124.77 ms` | `26.90 s` (gen) | — | `ImageGenerationThreadItem` (`savedPath` + inline) | `turnStatus: "completed"` / `"interrupted"` | `0` |
| **W07** (suíte Node Adapter) | `< 100 ms` (Fastify) | `5.22 s` (exec) / `307 ms` (cancel) | `115.07 MB` | `36.827 B` (`processed-http.png`) | `401`/`403`/`400`/`200` validados | `0` |
| **W08** (Tauri v2 + Sidecar) | `< 0.35 s` | `0.35 s` (exec) | `189.132 KB` (Tauri RSS) | IPC roundtrip + `Sharp 0.34.5` | `TAURI_SIDECAR_KILLED_ON_EXIT` (`NO_ZOMBIE`) | `0` |
| **W09** (Sharp pipeline) | — | `47.88 ms` (`47.15 ms` pipeline) | `82.12 MB` | `7.478 B` (`384x384` PNG) | `d1cd8e13...` (input `23be4bbd...` intacto) | `0` |

## 3. Consumo Informado pelo Provedor (ChatGPT Plus)

- **Antes de W03/W04:** janela 5h `0%`, janela 7d `3%`, `credits.balance: "0"`.
- **Após W03 + W04:** janela 5h `2%` (+2 pontos percentuais para 1 geração + 1 edição), janela 7d `3%`, `credits.balance: "0"`.
- **Tokens reportados (W03 + W04):** W03 (`input: 83.018`, `cached: 71.424`, `output: 916`), W04 (`input: 106.352`, `cached: 93.952`, `output: 1.265`).
