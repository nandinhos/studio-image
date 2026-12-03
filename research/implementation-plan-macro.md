# Nando Image Studio — Plano Macro de Implementação & Contrato de Execução (Para Loop Iterativo)

**Status:** `PROPOSED — AGUARDANDO VALIDAÇÃO HUMANA`  
**Base de Evidência:** [final-report.md](./final-report.md) (`10/10` Workloads `PASS`)  
**Arquitetura Alvo:** Monorepo Convergente (`Node.js v24.22.2 LTS + npm workspaces + TypeScript + Fastify Loopback + node:sqlite + Sharp + React`), iniciando pela **Alternativa B (Web Local)** nas Phases 1–4 e convergindo para a **Alternativa A (Tauri v2 Desktop)** na Phase 5.

---

## 1. Estrutura Macro do Monorepo (Alvo)

```text
studio-image/
├── package.json                  # npm workspaces (Node v24.22.2, npm 11.19.1)
├── tsconfig.base.json
├── packages/
│   ├── contracts/                # Contratos TS, schemas Zod/JSON, DTOs, eventos SSE
│   ├── core/                     # Casos de uso, SharpPipeline, SqliteStore (node:sqlite), Security Guards
│   └── provider-codex/           # CodexAppServerAdapter (primário) + CodexExecAdapter (fallback)
├── apps/
│   ├── server/                   # Fastify Loopback API + SSE + Static UI + CLI launcher
│   ├── web/                      # React + Vite + TypeScript (UI principal compartilhada)
│   └── desktop/                  # (Phase 5) Tauri v2 wrapper + Node Sidecar bundler
├── research/                     # Documentação do Gate (preservada para rastreabilidade)
├── evidence/                     # Evidências sanitizadas do Gate
└── poc/                          # PoCs descartáveis do Gate (arquivar/remover após Phase 2)
```

> **Decisão sobre `research/`, `evidence/` e `poc/`:** A Phase 0 inicializa o repositório Git (`dev` branch), protege `research/` e `evidence/` e mantém `poc/` apenas como referência até a Phase 2 validar o código produtivo equivalente.

---

## 2. Separação por Phases (Desenhada para Execução em Loop)

### Phase 0 — Fundação, Git, Workspaces e Guardrails de Qualidade
- **Objetivo:** Preparar o esqueleto do monorepo TypeScript, scripts canônicos de verificação (`typecheck`, `test`, `lint/check`) e inicialização limpa do controle de versão.
- **Pré-condição (Gate de Entrada):** Ratificação humana deste plano e do Contrato de Execução.
- **Tarefas Atômicas do Loop:**
  - `P0.T1`: Inicializar repositório Git (`main`/`dev`), `.gitignore` (ignorando `node_modules`, `dist`, `target`, arquivos `.sqlite`, diretórios temporários de jobs) e `package.json` raiz com `npm workspaces`.
  - `P0.T2`: Configurar `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess: true`) e estrutura vazia de `packages/contracts`, `packages/core`, `packages/provider-codex`, `apps/server`, `apps/web`.
  - `P0.T3`: Criar `packages/contracts` com interfaces congeladas (`IImageProviderAdapter`, `IDeterministicProcessor`, `IArtifactStore`, `IStudioTransport`, tipos de jobs, eventos SSE e erros normalizados) + testes de contrato/validação.
  - `P0.T4`: Criar arquivo de estado do loop (`loop/state.json` ou `.studio-loop/state.json`) e script único `npm run verify` que executa `typecheck + test` em todos os workspaces.
- **Gate de Saída (Determinístico):** `npm run verify` retorna `exit code 0` com 100% dos testes de contrato passando.

---

### Phase 1 — Core Engine: Segurança, Storage (`node:sqlite`) e Processamento Determinístico (`Sharp`)
- **Objetivo:** Implementar o núcleo 100% offline/local-first sem dependência de IA externa, garantindo preservação de originais, isolamento de diretórios e persistência ACID.
- **Pré-condição:** Phase 0 `DONE`.
- **Tarefas Atômicas do Loop:**
  - `P1.T1`: Implementar módulo de segurança em `packages/core/src/security/`: `buildSanitizedEnv()`, `resolveConfinedPath()`, `detectImageMime()` (magic bytes PNG/JPEG/WEBP) e `sha256File()`. Testes unitários cobrindo path traversal, symlinks externos, MIME spoofado e sanitização de `OPENAI_API_KEY`/`CODEX_API_KEY`.
  - `P1.T2`: Implementar `SharpPipeline` em `packages/core/src/imaging/`: brilho, contraste, saturação, resize, rotação, crop/flip e overlay de texto SVG com `escapeXml()`, com trava física contra sobrescrita do arquivo original e verificação SHA-256 `before === after`.
  - `P1.T3`: Implementar `SqliteDatabase` (`node:sqlite` `DatabaseSync` com WAL mode e migrações incrementais versionadas) + `WorkspaceArtifactStore` (projetos, assets, árvore de derivações `parentId`, histórico de operações).
  - `P1.T4`: Implementar casos de uso determinísticos (`ImportAssetUseCase`, `ApplyAdjustmentsUseCase`, `ListHistoryUseCase`, `ExportAssetUseCase`) com testes de integração em diretório temporário isolado.
- **Gate de Saída (Determinístico):** `npm run verify` passa com cobertura de happy path + unhappy path + edge cases (overwrite bloqueado, traversal bloqueado, MIME falso bloqueado, integridade SHA-256).

---

### Phase 2 — Provider Adapter: Codex App Server (Primário) & Codex Exec (Fallback)
- **Objetivo:** Integrar geração e edição assistida por IA usando exclusivamente a conta individual do usuário via binário oficial `codex`, com streaming de progresso, cancelamento e monitoramento de cota.
- **Pré-condição:** Phase 1 `DONE`.
- **Tarefas Atômicas do Loop:**
  - `P2.T1`: Implementar `CodexAppServerClient` (spawn único residente ou sob demanda com `shell: false` e `buildSanitizedEnv()`, JSON-RPC 2.0 sobre stdio, handshake `initialize`/`initialized`, timeout e shutdown limpo `SIGTERM->SIGKILL`).
  - `P2.T2`: Implementar `getAccountStatus()` (`account/read` com redação obrigatória de PII, `modelProvider/capabilities/read`, `account/rateLimits/read`) e `listModels()`.
  - `P2.T3`: Implementar `generate()` e `edit()` via `thread/start` + `turn/start` (usando `localImage` para edições, `cwd` isolado por job em `.studio-sandbox/<jobId>`, captura de `ImageGenerationThreadItem`, recuperação validada do PNG de `$CODEX_HOME/generated_images/...` para o `WorkspaceArtifactStore`, registro de `revisedPrompt` e `rateLimits/updated`).
  - `P2.T4`: Implementar cancelamento (`turn/interrupt`) + guarda contra fallback pago (abortar se detectar `commandExecution` tentando `scripts/image_gen.py` ou ausência de autenticação ChatGPT) + `CodexExecAdapter` como fallback explícito.
  - `P2.T5`: Testes automatizados com mock de JSON-RPC stdio (para CI rápido/determinístico) + 1 teste de integração opt-in (`RUN_LIVE_CODEX=1`) contra o `codex app-server` real.
- **Gate de Saída (Determinístico):** Suíte mockada 100% `PASS`; teste opt-in de capabilities/account/interrupt `PASS` sem `OPENAI_API_KEY`.

---

### Phase 3 — Local Backend Host: Fastify Loopback Server & SSE Streaming
- **Objetivo:** Expor o núcleo via HTTP exclusivamente em `127.0.0.1` com segurança de navegador, fila de jobs em memória/SQLite e stream de eventos em tempo real (SSE).
- **Pré-condição:** Phase 2 `DONE`.
- **Tarefas Atômicas do Loop:**
  - `P3.T1`: Criar servidor Fastify (`127.0.0.1:0`) com hooks de segurança: validação de `Host` (`127.0.0.1`/`localhost`), `Origin` loopback, `Authorization: Bearer <ephemeralToken>` (ou query token apenas para `EventSource` SSE com validação `timingSafeEqual` e headers `Cache-Control: no-store`).
  - `P3.T2`: Implementar `JobQueueManager` (fila sequencial/concorrência configurável para evitar saturação de rate limit, suporte a `POST /api/jobs/generate`, `POST /api/jobs/edit`, `POST /api/jobs/:id/cancel`).
  - `P3.T3`: Implementar endpoints de mídia e ajustes determinísticos (`/api/projects`, `/api/assets/import`, `/api/assets/:id/file`, `/api/assets/:id/adjust`, `/api/account/status`, `GET /api/events` SSE).
  - `P3.T4`: Implementar CLI launcher (`npx nando-studio` / `node apps/server/dist/cli.js`) que inicia o servidor, imprime a URL segura com token e abre o navegador local (opcional via flag `--no-open` para headless).
  - `P3.T5`: Testes E2E de API HTTP validando autenticação (`401`/`403`), upload/importação, ajuste Sharp via HTTP, fila/cancelamento de job e SSE stream.
- **Gate de Saída (Determinístico):** `npm run verify` passa com 100% dos testes HTTP/SSE + testes negativos de segurança (`401`/`403`/`400`).

---

### Phase 4 — Frontend Compartilhado (`apps/web`): Estúdio Visual React + TS (MVP Web Local)
- **Objetivo:** Entregar a interface de estúdio completa servida pelo Fastify local (MVP utilizável ponta-a-ponta).
- **Pré-condição:** Phase 3 `DONE`.
- **Tarefas Atômicas do Loop:**
  - `P4.T1`: Setup Vite + React + TypeScript em `apps/web`, configurando proxy/build para `apps/server` servir o bundle estático e implementando `WebHttpTransport` (lê token do fragmento `#token=` e limpa `window.history.replaceState` para não vazar em histórico/referrer).
  - `P4.T2`: Layout de Estúdio (3 zonas): Barra superior (status da conta ChatGPT + barra de cota `rateLimits` + seleção de modelo/projeto), Painel esquerdo/inferior (Prompt de Geração/Edição, anexar imagem de referência/edição, botão Cancelar), Canvas central (visualização com zoom/comparador Antes vs Depois), Painel direito (sliders determinísticos Sharp com preview/aplicação não-destrutiva e histórico de versões `parentId`).
  - `P4.T3`: Integração SSE em tempo real (progresso do turno Codex, atualização de cota, atualização instantânea da galeria/histórico quando novo artefato é persistido).
  - `P4.T4`: Smoke test E2E automatizado (build frontend + boot do servidor + verificação de renderização/rotas e fluxo determinístico Sharp via browser ou headless check).
- **Gate de Saída (Determinístico - MVP Ready):** Build de produção (`apps/web` + `apps/server`) sobe via comando único em `127.0.0.1`, passa `npm run verify` e valida fluxo completo Importar -> Ajustar Sharp -> Gerar/Editar Codex -> Exportar sem tocar nos originais.

---

### Phase 5 — Convergência Desktop (`apps/desktop`): Tauri v2 + Sidecar Bundling (Opcional / Pós-MVP)
- **Objetivo:** Empacotar o mesmo `apps/web` e `apps/server` (modo sidecar) dentro do shell nativo Tauri v2 sem duplicar lógica de negócio.
- **Pré-condição:** Phase 4 `DONE` e decisão humana de distribuir versão Desktop.
- **Tarefas Atômicas do Loop:**
  - `P5.T1`: Implementar `TauriBridgeTransport` no frontend (obtendo porta + token efêmero via `invoke('get_sidecar_status')` em vez de URL hash) e dialogs nativos opcionais.
  - `P5.T2`: Configurar `apps/desktop/src-tauri` com `capabilities/default.json` mínimo (`withGlobalTauri: false`, CSP estrita), spawn do sidecar e shutdown limpo em `RunEvent::Exit`.
  - `P5.T3`: Resolver empacotamento de recursos nativos (`node` + bundle JS + `@img/sharp-*` via `bundle.resources` para target plataforma) e validar execução em `cargo build` + smoke test sem processos zumbis.
- **Gate de Saída (Determinístico):** Binário Tauri v2 compila, inicializa sidecar, comunica via IPC/loopback autenticado e encerra sem processos órfãos.

---

## 3. Contrato de Execução do Loop (`Execution Contract`)

Este contrato rege como um agente autônomo (ou humano + agente em loop) deve executar as tarefas das Phases 0–5.

### 3.1 Papéis e Propriedade
- **Orquestrador / Executor do Loop:** Executa exatamente **1 tarefa atômica (`P<x>.T<y>`) por iteração**, seguindo a ordem do plano e atualizando o registro de estado persistido.
- **Aprovador Humano (Owner):** Valida os **Gates de Phase** (ou autoriza execução contínua entre fases específicas) e decide sobre qualquer exceção de risco `HIGH`.

### 3.2 Invariantes Invioláveis (`HARD INVARIANTS — FAIL-CLOSED`)
Qualquer violação abaixo interrompe imediatamente a iteração do loop e exige intervenção humana:
1. **Zero Fallback Tarifado Silencioso:** O sistema nunca pode herdar ou usar `OPENAI_API_KEY` / `CODEX_API_KEY` / `scripts/image_gen.py` sem seleção explícita e consentida do usuário em um adapter BYOK separado.
2. **Zero Extração de Tokens Privados:** Proibido ler, copiar ou parsear `$CODEX_HOME/auth.json` ou tokens de sessão do ChatGPT; toda interação autenticada ocorre exclusivamente via processo oficial `codex`.
3. **Imutabilidade do Original:** Toda operação de edição (IA ou Sharp) deve produzir um novo arquivo/versão; `sha256(input_before) === sha256(input_after)` é asserção obrigatória.
4. **Loopback Exclusivo & Auth Efêmera:** O servidor HTTP nunca escuta em `0.0.0.0` nem sem validação de `Host` + `Origin` + Bearer token criptográfico (`>= 24 bytes`).
5. **Confinamento de Sistema de Arquivos & Sem Shell:** Nenhum path de entrada/saída pode escapar de `workspaceDir` (`realpathSync`) e nenhum subprocesso pode usar `shell: true`.
6. **Zero Fake Pass / Zero Dados Pessoais em Logs:** Testes só contam como `PASS` após execução observada pós-última edição; `email`, `userId` e `accountId` permanecem sempre redatados em logs/exports.

### 3.3 Máquina de Estados por Iteração do Loop

Cada volta do loop segue estritamente 6 etapas:

```text
1. READ_STATE      -> Ler `loop/state.json` + git status + identificar próxima task `pending`
2. INSPECT         -> Ler contratos afetados (`packages/contracts`) e arquivos alvo da task
3. IMPLEMENT       -> Aplicar mudança cirúrgica restrita estritamente ao escopo da task `P<x>.T<y>`
4. VERIFY          -> Executar comando canônico (`npm run verify` ou suíte da Phase) e observar exit code 0
5. AUDIT           -> Verificar `git diff --stat`, checar os 6 Hard Invariants e ausência de PII/segredos
6. COMMIT_OR_GATE  -> Atualizar `loop/state.json`, registrar commit atômico pt-BR (se Git ativo) e:
                      - se ainda há tasks na Phase -> continuar loop
                      - se concluiu a última task da Phase -> executar Gate de Saída da Phase e parar para checkpoint humano (salvo autorização explícita `autoAdvancePhases`)
```

### 3.4 Schema do Estado Persistido do Loop (`loop/state.json`)

```json
{
  "project": "nando-image-studio",
  "currentPhase": 0,
  "autoAdvancePhases": false,
  "maxRetriesPerTask": 2,
  "activeTaskId": "P0.T1",
  "tasks": {
    "P0.T1": {
      "status": "pending",
      "attempts": 0,
      "lastVerifyCmd": null,
      "lastExitCode": null,
      "commitHash": null,
      "notes": ""
    }
  }
}
```

### 3.5 Condições de Parada e Escalonamento (`STOP Conditions`)
O loop **DEVE** parar e devolver o controle ao usuário quando ocorrer qualquer um dos eventos:
1. **Conclusão de Gate de Phase** (quando `autoAdvancePhases === false`, padrão seguro).
2. **Falha Persistente (`attempts >= maxRetriesPerTask`, padrão `2`):** Se uma task falhar na verificação após 2 tentativas de correção fundamentadas em log/stack trace, marcar `status: "blocked"` e reportar causa raiz exata.
3. **Quebra de Contrato Externo (`Codex App Server`):** Se a versão instalada do `codex` divergir do schema esperado na Phase 2 (`codex app-server generate-json-schema`).
4. **Risco `HIGH` Não Previsto:** Necessidade de alterar permissões globais do sistema, instalar pacotes globais ou mudar invariantes de segurança.
5. **Ambiguidade de UX/Negócio:** Decisão visual ou de fluxo não coberta pelo escopo da task atual.

### 3.6 Política de Testes por Modo do Loop
- **Loop Rápido / Offline (padrão em cada task):** Executa `tsc --noEmit` + testes unitários/integração locais (`node:test`) com `CodexAppServerClient` usando mock de stdio JSON-RPC (`0` custo de cota ChatGPT, `< 5s`).
- **Validação Live (apenas no Gate das Phases 2 e 4, ou sob `RUN_LIVE_CODEX=1`):** Executa smoke test real controlado contra `codex app-server --stdio` para comprovar integração real com a conta individual do usuário.

### 3.7 Critério de Conclusão Global (`Mission Done`)
A missão de implementação do MVP é considerada concluída apenas quando:
- Phases 0 a 4 estiverem `DONE` em `loop/state.json` com `npm run verify` verde (`exit code 0`).
- Todos os 6 Hard Invariants estiverem comprovados por testes automatizados.
- O smoke test integrado ponta-a-ponta (UI Web Local -> Fastify Loopback -> Sharp + Codex App Server -> SQLite/Workspace) estiver executado e evidenciado.
