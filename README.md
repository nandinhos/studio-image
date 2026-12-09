# Nando Image Studio

Estúdio pessoal **local-first**, *single-user* e *provider-agnostic* para geração e edição determinística de imagens com IA, operando em **Node.js 24 LTS + Fastify Loopback + React + `node:sqlite` + Sharp** e empacotável como aplicativo desktop nativo via **Tauri v2**.

---

## Arquitetura do Monorepo

- `packages/contracts` (`@nando/contracts`) — Contratos de domínio, erros estruturados (`StudioError`), tipos de transporte/SSE e validadores.
- `packages/core` (`@nando/core`) — Segurança (sanitização de env, path confinement, magic bytes MIME, SHA-256), `SharpPipeline`, persistência `node:sqlite` (WAL), casos de uso e motor de prompt técnico NIS + catálogo de presets.
- `packages/provider-codex` (`@nando/provider-codex`) — Adapter para **ChatGPT individual via OAuth oficial** (`codex app-server --stdio` JSON-RPC 2.0 + fallback `codex exec`).
- `packages/provider-gemini` (`@nando/provider-gemini`) — Adapter para **Google Gemini / Imagen** via `@google/genai`.
- `apps/server` (`@nando/server`) — Servidor Fastify loopback (`127.0.0.1`), fila de jobs assíncrona com SSE, `ProviderRegistry`, rotas REST e CLI `nando-studio`.
- `apps/web` (`@nando/web`) — Interface React + Vite estilo Lightroom/Photoshop com comparador Antes/Depois, sliders Sharp, histórico de versões e suporte Web/Tauri.
- `apps/desktop` (`@nando/desktop`) — Shell nativo **Tauri v2** (Rust) gerenciando sidecar Node 24 e bundle multiplataforma (Windows/Linux).
- `scripts/` — Automação de desenvolvimento (`dev.mjs`), verificação desktop (`verify-desktop.mjs`) e empacotamento sidecar (`bundle-sidecar.mjs`).

---

## Os 6 Hard Invariants

1. **Zero fallback silencioso** para `OPENAI_API_KEY`, `CODEX_API_KEY` ou scripts legados.
2. **Zero leitura direta** de tokens privados em `$CODEX_HOME/auth.json`.
3. **Imutabilidade do original** (`sha256(before) === sha256(after)` garantido em toda edição).
4. **Loopback exclusivo (`127.0.0.1`)** com validação de `Host`, `Origin` (incluindo `tauri://localhost` / `http(s)://tauri.localhost`) e Bearer token (`>= 24 bytes`) via `timingSafeEqual`.
5. **Confinamento estrito de paths** (`realpathSync`), verificação MIME por magic bytes e `shell: false` em qualquer `spawn`.
6. **Zero fake pass e zero PII** (`email`, `userId`, `accountId` sempre redatados em logs/exports).

---

## Pré-requisitos e Comandos Canônicos

- **Node.js `>= 24.0.0`** (obrigatório para `node:sqlite` nativo)
- **Rust / Cargo (`stable` + `clippy`)** (necessário apenas para build/testes de `apps/desktop`)
- **Codex CLI (`codex login`)** ou credencial **Google Gemini** (`NANDO_GEMINI_API_KEY`) para geração/edição com IA (ajustes via Sharp funcionam 100% offline)

```bash
# Instalar dependências
npm install

# Ambiente de desenvolvimento (Server loopback + Vite HMR em 127.0.0.1:5173)
npm run dev

# Verificação canônica completa (build + typecheck + biome lint + testes Node + Cargo test/clippy)
npm run verify

# Checagem individual de lint/formatação e desktop
npm run lint
npm run format:check
npm run verify:desktop

# Empacotar sidecar para build Tauri v2
npm run build && node scripts/bundle-sidecar.mjs
```

---

## Documentação de Design, Pesquisa & Evidências

- [docs/plans/2026-12-04-v1-desktop-oauth-design.md](./docs/plans/2026-12-04-v1-desktop-oauth-design.md) — Design da v1.0 Desktop Instalável + Multi-Provider OAuth.
- [loop/HANDOFF.md](./loop/HANDOFF.md) & [loop/state.json](./loop/state.json) — Estado atual e histórico de execução do projeto.
- [research/final-report.md](./research/final-report.md) — Relatório consolidado do Gate de Pesquisa e Viabilidade.
- [research/implementation-plan-macro.md](./research/implementation-plan-macro.md) — Plano macro por Phases (0–5).
- [research/security-assessment.md](./research/security-assessment.md) — Avaliação de segurança, isolamento, sandbox e loopback.
- [poc/](./poc/) & [evidence/](./evidence/) — Provas de conceito descartáveis e artefatos auditáveis do gate inicial.
