# Handoff de Continuação — Nando Image Studio

**Data do Handoff:** `2026-12-03`  
**Repositório Remoto:** `https://github.com/nandinhos/studio-image.git`  
**Topologia Git (Modo Clássico):** `dev` (ativa) → `main`  
**Fase Atual:** `Phase 0 CONCLUÍDA` → **Próxima tarefa: `Phase 1 / P1.T1`**

---

## 1. Resumo do que já foi concluído (`OBSERVED`)

1. **Research & Feasibility Gate (10/10 Workloads `PASS`):**
   - Comprovado que o **Codex CLI (`0.170.0+`)** autenticado via conta **ChatGPT individual** (`codex login`) gera e edita imagens nativamente sem `OPENAI_API_KEY`, sendo **`codex app-server --stdio`** a interface primária recomendada (`ImageGenerationThreadItem`, `account/rateLimits/read`, `turn/interrupt`).
   - Comprovado processamento determinístico local via **Sharp (`0.34.5`)** em `~48 ms` com preservação bit-a-bit do original.
   - Ratificada a **Arquitetura Convergente** iniciando pela **Alternativa B (Web Local: Node.js 24 LTS + Fastify Loopback + React/TS + `node:sqlite` + Sharp)** nas Phases 1–4, com convergência opcional para **Tauri v2 (Alternativa A)** na Phase 5 (`85%–92%` de reuso).
   - Documentação completa em [research/final-report.md](../research/final-report.md) e [research/implementation-plan-macro.md](../research/implementation-plan-macro.md).
2. **Phase 0 (`P0.T1`–`P0.T4`) Concluída na branch `dev`:**
   - Monorepo `npm workspaces` (`packages/contracts`, `packages/core`, `packages/provider-codex`, `apps/server`, `apps/web`) com `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess: true`).
   - Contratos congelados em `@nando/contracts` (`IImageProviderAdapter`, `IDeterministicProcessor`, `IArtifactStore`, `IStudioTransport`, `StudioError`, `StudioSseEvent` e validadores).
   - Pipeline canônico `npm run verify` (`build + typecheck + test`) verde (`7/7` testes passando, `exit code 0`).
   - Estado do loop inicializado em [loop/state.json](./state.json).

---

## 2. Estratégia Recomendada de Modelos & Metodologia Ponytail

Seguir estritamente a **Regra de Parcimônia (Ponytail Mode)** — **não** usar `/swarm` nem `gemini-orchestrator` nas Phases 1–4 (escopo enxuto e acoplamento sequencial entre pacotes; orquestração paralela gera gasto desnecessário de tokens).

| Fase / Escopo | Modelo Recomendado (Sessão Direta) | Justificativa |
|---|---|---|
| **Phase 1 (`P1.T1`–`P1.T4`)** — Segurança FS/MIME/env, `SharpPipeline`, `node:sqlite` + casos de uso | **Gemini 4 Neon (`Medium` ou `High`)** | Trabalho de engenharia crítico (fronteiras de segurança e schema SQLite). |
| **Phase 2 (`P2.T1`–`P2.T5`)** — `CodexAppServerAdapter` JSON-RPC 2.0, `turn/interrupt`, recovery, fallback | **Gemini 4 Neon (`Medium` ou `High`)** | Protocolo assíncrono stdio e controle de concorrência/cancelamento. |
| **Phase 3 (`P3.T1`–`P3.T2`)** — Hooks Fastify loopback (`Host`/`Origin`/Bearer) + Fila/SSE | **Gemini 4 Neon (`Medium`)** | Fronteira de segurança HTTP local e concorrência de jobs. |
| **Phase 3 (`P3.T3`–`P3.T5`) e Phase 4 (`P4.T1`–`P4.T4`)** — Rotas CRUD, CLI launcher e Frontend React + Vite + CSS | **Gemini 4 Hydrogen (`Medium` ou `High`)** | Execução rápida e econômica; validado na hora por `tsc --noEmit` + Vite + testes. |
| **Revisão / Gate Final do MVP** | **Gemini 4 Neon (`High`)** | Auditoria final do diff integrado e verificação dos 6 Hard Invariants. |

**Cota ChatGPT no Loop:** Usar sempre **mocks JSON-RPC** durante o desenvolvimento/testes (`0` consumo de cota ChatGPT). Executar smoke test real contra o Codex apenas nos Gates das Phases 2 e 4 (`RUN_LIVE_CODEX=1`).

---

## 3. Os 6 Hard Invariants do Contrato de Execução (`FAIL-CLOSED`)

1. **Zero fallback silencioso** para `OPENAI_API_KEY`, `CODEX_API_KEY` ou `scripts/image_gen.py`.
2. **Zero extração/leitura** de tokens privados em `$CODEX_HOME/auth.json`.
3. **Imutabilidade do arquivo original** (`sha256(before) === sha256(after)` obrigatório em toda edição).
4. **Loopback exclusivo (`127.0.0.1`)** + validação de `Host`, `Origin` e `Authorization: Bearer <token >= 24 bytes>` com `timingSafeEqual`.
5. **Confinamento estrito de paths** (`realpathSync`), validação de MIME por magic bytes e `shell: false` em qualquer `spawn`.
6. **Zero fake pass e zero PII** (`email`, `userId`, `accountId` sempre redatados em logs/exports).

---

## 4. Como Retomar de Casa (Passo a Passo)

### 4.1 Preparação no terminal local
```bash
git clone https://github.com/nandinhos/studio-image.git
cd studio-image
git checkout dev
node -v        # Requer Node.js >= 24.0.0 (node:sqlite embutido)
codex login status  # Deve retornar: Logged in using ChatGPT
npm install
npm run verify
```

### 4.2 Prompt pronto para colar na nova sessão (em `Gemini 4 Neon`)
```text
Leia `loop/HANDOFF.md`, `loop/state.json` e `research/implementation-plan-macro.md`.
Estamos na branch `dev` com a Phase 0 concluída e `npm run verify` verde.
Siga o Contrato de Execução (sem swarm, execução direta Ponytail, respeitando os 6 Hard Invariants) e execute a Phase 1 (`P1.T1` a `P1.T4`), atualizando `loop/state.json` e parando no Gate da Phase 1 com `npm run verify` verde.
```

---

## 5. Próxima Fila Imediata (`Phase 1`)

- **`P1.T1`:** `packages/core/src/security/` (`buildSanitizedEnv`, `resolveConfinedPath`, `detectImageMime`, `sha256File`) + testes negativos (traversal, symlink, MIME spoofado, stripping de API keys).
- **`P1.T2`:** `packages/core/src/imaging/` (`SharpPipeline` portado de [poc/node-local/src/sharp-processor.mjs](../poc/node-local/src/sharp-processor.mjs) para TS estrito com trava contra overwrite).
- **`P1.T3`:** `packages/core/src/storage/` (`SqliteDatabase` via `node:sqlite` WAL + `WorkspaceArtifactStore` com linhagem `parentAssetId`).
- **`P1.T4`:** Casos de uso determinísticos (`ImportAsset`, `ApplyAdjustments`, `ListHistory`, `ExportAsset`) + testes de integração em diretório temporário isolado.
