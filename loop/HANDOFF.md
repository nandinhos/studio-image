# Handoff de Continuação — Nando Image Studio

**Data do Handoff:** `2026-12-09`
**Repositório Remoto:** `https://github.com/nandinhos/studio-image.git`
**Topologia Git (Modo Clássico):** `dev` (ativa) → `main`
**Fase Atual:** `Phase 5 / P5.T1 CONCLUÍDA (Frentes 1 e 2)` → **Próxima tarefa: `P5.T2` (Frente 3 — OAuth 1-Clique, Keyring & Sidecar)**

---

## 1. Resumo do que já foi concluído (`OBSERVED`)

1. **Phases 0–4 (MVP Web Local completo):**
   - Contratos congelados (`@nando/contracts`), módulo de segurança, `SharpPipeline`, `node:sqlite` (WAL + Migrations `001` e `002`), casos de uso determinísticos, `CodexAppServerAdapter`, Fastify loopback + SSE + `JobQueueManager`, e UI React estilo Lightroom/Photoshop (`apps/web`).
2. **Phase 5 — `P5.T1` (Foundation Desktop + Multi-Provider + Estabilização + DX/CI):**
   - `@nando/provider-gemini` com `@google/genai` + `ProviderRegistry` e motor de prompt técnico NIS + UI 3 zonas com exclusão de edições.
   - Shell Tauri v2 (`apps/desktop/src-tauri`), `scripts/bundle-sidecar.mjs` e workflow `.github/workflows/release-desktop.yml`.
   - **Frente 1 (`7a8681f`):** CORS/Origin para `tauri://localhost` e `http(s)://tauri.localhost` + preflight `OPTIONS`, filtro de warnings não-fatais no `stderr` do sidecar Rust, correção do `bootstrap()`/`hasToken` no Tauri em `App.tsx`, e `hydrate()` + limpeza de `.studio-sandbox/<jobId>` no `JobQueueManager`.
   - **Frente 2:** Biome (`lint` + `format:check`), `scripts/dev.mjs` (`npm run dev`), `scripts/verify-desktop.mjs` (`cargo test` + `cargo clippy --all-targets -- -D warnings`), workflow contínuo `.github/workflows/ci.yml` em `dev`/`main` e atualização de governança.

---

## 2. Os 6 Hard Invariants (`FAIL-CLOSED`)

1. **Zero fallback silencioso** para `OPENAI_API_KEY`, `CODEX_API_KEY` ou `scripts/image_gen.py`.
2. **Zero extração/leitura** de tokens privados em `$CODEX_HOME/auth.json`.
3. **Imutabilidade do arquivo original** (`sha256(before) === sha256(after)` obrigatório em toda edição).
4. **Loopback exclusivo (`127.0.0.1`)** + validação de `Host`, `Origin` (Web + Tauri) e `Authorization: Bearer <token >= 24 bytes>` com `timingSafeEqual`.
5. **Confinamento estrito de paths** (`realpathSync`), validação de MIME por magic bytes e `shell: false` em qualquer `spawn`.
6. **Zero fake pass e zero PII** (`email`, `userId`, `accountId` sempre redatados em logs/exports).

---

## 3. Comandos Canônicos do Projeto

```bash
npm install
npm run dev             # Sobe Server loopback (:4173) + Vite HMR (:5173)
npm run verify          # Build + Typecheck + Biome Lint + Testes Node + Cargo Test/Clippy
npm run lint            # Biome lint em packages/, apps/ e scripts/
npm run format:check    # Checagem de formatação Biome
npm run verify:desktop  # Cargo test + clippy (skip gracioso local se sem Cargo, fail-closed em CI)
```

---

## 4. Próxima Fila (`P5.T2` — Frente 3 & `P5.T3` — Frente 4)

- **`P5.T2` (Frente 3 — Fechamento v1.0 Desktop & OAuth):**
  - Integrar crate `keyring` e `tauri-plugin-dialog` em `apps/desktop/src-tauri` (`secret_set`/`secret_delete`/`secret_has`, `pick_image_file`, `pick_export_path`).
  - Implementar rotas `POST /api/providers/:id/auth/start` e `POST /api/providers/:id/auth/logout` em `apps/server` com eventos SSE `provider.auth.updated`.
  - Criar fluxo de Onboarding OAuth 1-clique e modal **Contas** na UI (`apps/web`).
  - Otimizar `scripts/bundle-sidecar.mjs` para empacotar apenas dependências de runtime (evitando `devDependencies` no instalador).
- **`P5.T3` (Frente 4 — Refatoração & Release `v1.0.0`):**
  - Modularizar `apps/web/src/App.tsx` em hooks (`useStudioSession`, `useStudioEvents`) e componentes de modal dedicados.
  - Validar `.github/workflows/release-desktop.yml` via `workflow_dispatch` e promover `dev → main` com tag `v1.0.0`.
