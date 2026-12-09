# Handoff de Continuação — Nando Image Studio

**Data do Handoff:** `2026-12-09`
**Repositório Remoto:** `https://github.com/nandinhos/studio-image.git`
**Topologia Git (Modo Clássico):** `dev` (ativa) → `main`
**Fase Atual:** `Phase 5 CONCLUÍDA (P5.T1–P5.T3)` → **Pronto para Release `v1.0.0` (`dev → main`)**

---

## 1. Resumo do que já foi concluído (`OBSERVED`)

1. **Phases 0–4 (MVP Web Local completo):**
   - Contratos congelados (`@nando/contracts`), módulo de segurança, `SharpPipeline`, `node:sqlite` (WAL + Migrations `001` e `002`), casos de uso determinísticos, `CodexAppServerAdapter`, Fastify loopback + SSE + `JobQueueManager`, e UI React estilo Lightroom/Photoshop (`apps/web`).
2. **Phase 5 — `P5.T1` (Foundation Desktop + Multi-Provider + Estabilização + DX/CI):**
   - `@nando/provider-gemini` com `@google/genai` + `ProviderRegistry` e motor de prompt técnico NIS + UI 3 zonas com exclusão de edições.
   - Shell Tauri v2 (`apps/desktop/src-tauri`), `scripts/bundle-sidecar.mjs` e workflow `.github/workflows/release-desktop.yml`.
   - **Frente 1 (`7a8681f`):** CORS/Origin para `tauri://localhost` e `http(s)://tauri.localhost` + preflight `OPTIONS`, filtro de warnings não-fatais no `stderr` do sidecar Rust, correção do `bootstrap()`/`hasToken` no Tauri em `App.tsx`, e `hydrate()` + limpeza de `.studio-sandbox/<jobId>` no `JobQueueManager`.
   - **Frente 2:** Biome (`lint` + `format:check`), `scripts/dev.mjs` (`npm run dev`), `scripts/verify-desktop.mjs` (`cargo test` + `cargo clippy --all-targets -- -D warnings`), workflow contínuo `.github/workflows/ci.yml` em `dev`/`main` e atualização de governança.
3. **Phase 5 — `P5.T2` (Frente 3 — Desktop OAuth, Keyring, Diálogos Nativos & Sidecar):**
   - **Wave 0 (`80f4c3c`):** Contratos `ProviderAuthStartInput`, `ProviderAuthActionResult` e evento SSE `provider.auth.updated` em `@nando/contracts`.
   - **Bloco 3A (`2254561`):** Cofre nativo `keyring` (whitelist `gemini_api_key`), `tauri-plugin-dialog` (`pick_image_file` <= 25 MiB, `save_exported_file` <= 35 MiB com escrita atômica) e ponte `NANDO_GEMINI_API_KEY` no sidecar Tauri v2.
   - **Bloco 3B (`96f38cf`):** `CodexAppServerAdapter` (`isInstalled`, `codex login`/`logout` com `shell: false`), `GeminiImageProviderAdapter` (chave só em RAM), rotas `POST /api/providers/:id/auth/start|logout` + SSE `provider.auth.updated` e bloqueio de chaves sensíveis em `PUT /api/settings`.
   - **Bloco 3C (`ea55353`):** Bridge Tauri (`setSecret`/`deleteSecret`/`hasSecret`/`pickImageFile`/`saveExportedFile`), `AccountsModal` (Onboarding + Contas), botão Contas na `StatusBar` e integração de diálogos nativos em `App.tsx` mantendo fallback Web.
   - **Bloco 3D (`4d24531`):** `scripts/bundle-sidecar.mjs` otimizado (apenas runtime prod deps, sem `vite`/`react`/`typescript`/`@biomejs`) + smoke test determinístico `scripts/test-sidecar-bundle.mjs`.
   - **Auditoria Goldfish:** Veredito `APPROVE` (6/6 Hard Invariants `OBSERVED`, `npm run verify && node scripts/test-sidecar-bundle.mjs` exit code `0`).
4. **Phase 5 — `P5.T3` (Frente 4 — Refatoração & Release `v1.0.0`):**
   - **Bloco 4A (`c256c8b`):** `App.tsx` modularizado em `useStudioSession.ts`, `useStudioEvents.ts` e `StudioModals.tsx` (`838 → 532` linhas).
   - **Bloco 4B (`b38db55`):** `EXPORT_TMP_COUNTER` (`AtomicU64`) em `save_exported_file` (`main.rs`) e etapa `node scripts/test-sidecar-bundle.mjs` em `.github/workflows/release-desktop.yml`.
   - **Bloco 4C:** `CI Verification` verde na branch `dev` (run `48238895516`, `success` em `3m48s`).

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

## 4. Promoção & Release `v1.0.0`

- Enviar atualização de governança na `dev`, promover `dev → main` (PR/merge) e publicar a tag `v1.0.0` para disparar `.github/workflows/release-desktop.yml` (Windows `.msi`/`.exe` + Linux `.deb`/`.AppImage`).
