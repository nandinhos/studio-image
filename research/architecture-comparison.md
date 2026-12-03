# W10 — Convergência Arquitetural e Desacoplamento (`OBSERVED` / `INFERRED`)

## 1. Arquitetura Convergente Proposta (Monorepo / Workspace Compartilhado)

Tanto a **Edição Web Local (Alternativa B)** quanto a **Edição Desktop (Alternativa A)** compartilham exatamente o mesmo núcleo de aplicação, mudando apenas o **Host/Shell de entrega** e o **adaptador de transporte do frontend**:

```text
+-------------------------------------------------------------------+
|                     @nando/studio-ui (React + TS)                 |
|  Editor Canvas, Prompts, Histórico, Controles Sharp, Galeria      |
+----------------------------------+--------------------------------+
                                   | usa interface IStudioTransport
          +------------------------+------------------------+
          v                                                 v
+--------------------+                           +--------------------+
| WebHttpTransport   |                           | TauriBridgeTransport|
| (fetch/SSE loopback|                           | (invoke IPC p/ port |
|  + Bearer token)   |                           |  + token + loopback)|
+---------+----------+                           +---------+----------+
          |                                                |
          +------------------------+-----------------------+
                                   v
+-------------------------------------------------------------------+
|                 @nando/studio-core (Node.js LTS + TS)             |
|  - Casos de uso (GenerateImage, EditImage, AdjustDeterministic)   |
|  - Contratos & Schemas (Zod/TS)                                   |
|  - SharpPipeline (brilho, contraste, saturação, resize, texto)    |
|  - Storage (SQLite via node:sqlite + WorkspaceArtifactStore)      |
|  - Security Guards (realpath confinement, MIME magic bytes, env)  |
|  - Fastify Loopback Server + SSE Event Stream                     |
+----------------------------------+--------------------------------+
                                   | interface IImageProviderAdapter
          +------------------------+------------------------+
          v                        v                        v
+-------------------+   +--------------------+   +--------------------+
| CodexAppServer    |   | CodexExecAdapter   |   | FutureProvider     |
| Adapter (Primary) |   | (Fallback CLI/SDK) |   | (Gemini/Local/API) |
+-------------------+   +--------------------+   +--------------------+
```

## 2. Estimativa Fundamentada de Reuso (`INFERRED` com base nas PoCs W07 e W08)

| Camada | Escopo | Reuso Web ↔ Desktop | Específico Web | Específico Desktop (Tauri) |
|---|---|---|---|---|
| **UI / Frontend (`React + TS`)** | Canvas, controles determinísticos, timeline, fila, prompts | **~95%** | File picker HTML / download | Dialogs nativos Tauri (`open`/`save`) + bootstrap de token via `invoke` |
| **Contratos e Domínio (`TS`)** | DTOs, eventos SSE, casos de uso, validação | **100%** | — | — |
| **Motor Determinístico (`Sharp`)** | Luminosidade, contraste, saturação, resize, rotação, texto | **100%** | — | — |
| **Persistência (`node:sqlite` + FS)** | Projetos, histórico, hashes, versionamento não-destrutivo | **100%** | — | — |
| **Adapters IA (`Codex App Server` / `SDK`)** | Subprocesso seguro, JSON-RPC, stream, cancelamento | **100%** | — | — |
| **Transporte HTTP Loopback (`Fastify`)** | Endpoints `/api/*`, guardas `Host`/`Origin`/Bearer | **~95%** | Serve static bundle da UI + abre browser | Gerencia apenas API local; UI servida pelo protocolo `tauri://` |
| **Host / Empacotamento** | Ciclo de vida do processo e janela | **0%** | Script launcher CLI (`npx`/Node) | `src-tauri` (Rust, `capabilities`, `RunEvent::Exit`, `bundle.resources`) |
| **Total Ponderado Estimado** | Código de produto + motor + UI | **~85% a 92%** | ~5% (launcher + file UX) | ~10% (shell Rust + bundler) |

## 3. Contratos Mínimos de Desacoplamento

1. **`IImageProviderAdapter` (Provider-Agnostic):**
   - `getCapabilities(): Promise<ProviderCapabilities>` (suporta geração, edição, formatos, auth status)
   - `getAccountStatus(): Promise<AccountStatus>` (sem expor tokens; apenas modalidade, plano e `rateLimits`)
   - `generate(req, onProgress, signal): Promise<ImageArtifactResult>`
   - `edit(req, onProgress, signal): Promise<ImageArtifactResult>`
2. **`IDeterministicProcessor`:**
   - `applyAdjustments(inputRef, outputRef, params: DeterministicParams): Promise<ArtifactMetadata>`
   - Garantia contratual de imutabilidade do original (`sha256(before) === sha256(after)`).
3. **`IStudioTransport` (Frontend):**
   - Abstrai `getEndpointConfig()` (no Web vem da URL/session; no Tauri vem de `invoke('get_sidecar_status')`) e `selectLocalDirectory()` / `exportFile()`.
4. **`IArtifactStore`:**
   - Armazenamento confinado por projeto em `workspaceDir`, com registro em SQLite de `id`, `parentId`, `provider`, `prompt`, `revisedPrompt`, `sha256`, `mime`, `width`, `height`, `createdAt`.
