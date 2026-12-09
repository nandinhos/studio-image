# Nando Image Studio v1.0 (Desktop Instalável + Multi-Provider OAuth) — Design — 2026-12-04

## Declaração do Problema

**Problema e Usuários:** Evoluir o MVP Web Local validado (Phases 0–4) para um **aplicativo desktop instalável de alto nível (v1.0)** voltado ao uso pessoal e compartilhamento direto com equipe próxima e amigos. O objetivo é eliminar 100% da fricção técnica atual (terminal, comando Node manual e cópia de `#token=`), oferecendo instalação padrão no PC e **onboarding OAuth em 1 clique dentro do próprio aplicativo**.

**Restrições e Ambiente:** O desenvolvimento ocorre em **WSL**, mas a v1.0 deve entregar instaladores oficiais para **Windows (`.msi`/`.exe`)** e **Linux nativo (`.AppImage`/`.deb`)**. A arquitetura permanece **local-first**, preservando os **6 Hard Invariants** (zero fallback pago silencioso, zero leitura de `$CODEX_HOME/auth.json`, imutabilidade SHA-256 dos originais, loopback exclusivo `127.0.0.1` + auth efêmera, confinamento de filesystem + `shell: false`, zero PII em logs/exports) e suportando dois provedores sob `IImageProviderAdapter`: **ChatGPT individual via OAuth oficial (Codex App Server)** e **Google Gemini / Imagen**.

**Critério de Sucesso (v1.0):** Instalação com duplo clique no Windows ou Linux, abertura sem terminal nem token manual, login OAuth 1-clique em ChatGPT e/ou Google Gemini, e fluxo completo (importar, gerar/editar IA, ajustar offline com Sharp, comparar Antes vs Depois e exportar) com confiabilidade de software desktop profissional.

---

## Solução Proposta

**Abordagem A — Tauri v2 + Sidecar Node 24 + Multi-Provider (`codex` + `gemini`) + CI Windows/Linux:**
- Reaproveita ~90% do monorepo já construído e testado (`@nando/contracts`, `@nando/core`, `@nando/provider-codex`, `@nando/server`, `@nando/web`).
- Empacota a UI React (`apps/web`) e o servidor Fastify/Sharp/SQLite (`apps/server`) dentro do shell nativo **Tauri v2** (`apps/desktop`), eliminando dependência de Node.js pré-instalado no PC do usuário final.
- Adiciona **`packages/provider-gemini`** (`@google/genai`) plugado no mesmo `IImageProviderAdapter` via `ProviderRegistry`.
- Resolve o desenvolvimento em WSL gerando instaladores nativos de Windows (`.msi`/`.exe`) e Linux (`.AppImage`/`.deb`) via **GitHub Actions** (`windows-latest` + `ubuntu-latest`).

---

## Detalhes Técnicos

### Visão Geral de Arquitetura

```mermaid
flowchart TD
  subgraph Desktop["App Instalável — Tauri v2 (Windows & Linux)"]
    Rust["Shell Rust (apps/desktop/src-tauri)"]
    WebUI["UI React + Vite (apps/web)"]
    Bridge["TauriBridgeTransport (IPC: porta + token + dialogs)"]
  end

  subgraph Sidecar["Sidecar Local (Node 24 — 127.0.0.1:ephemeral)"]
    Server["Fastify Loopback + SSE (apps/server)"]
    Queue["JobQueueManager + ProviderRegistry"]
    Core["@nando/core (Security + SharpPipeline + node:sqlite WAL)"]
    Codex["@nando/provider-codex (Codex App Server OAuth ChatGPT)"]
    Gemini["@nando/provider-gemini (Google Gemini / Imagen)"]
  end

  subgraph LocalOS["Sistema Operacional"]
    Browser["Navegador Padrão (Login OAuth 1-clique)"]
    Keyring["Cofre Nativo (Windows Credential Manager / Linux Secret Service)"]
    FS["Workspace Local (studio.sqlite + originals/ + derived/ + exports/)"]
  end

  Rust -->|"spawn sidecar + token efêmero"| Sidecar
  Rust <-->|"invoke('get_sidecar_status')"| Bridge
  Rust <--> Keyring
  WebUI --> Bridge
  Bridge -->|"HTTP Bearer + SSE (127.0.0.1)"| Server
  Server --> Queue
  Queue --> Core
  Queue --> Codex
  Queue --> Gemini
  Core --> FS
  Codex -.->|"codex login (OAuth ChatGPT)"| Browser
  Gemini -.->|"Google OAuth / Credencial"| Browser
```

### Modelo de Dados (Migration `002_v1_studio_metadata`)

Além das tabelas `projects` e `assets` (Migration `001`), a Migration `002` adiciona:
- **`jobs`:** `id PK`, `project_id FK`, `provider_id`, `kind`, `status`, `prompt`, `source_asset_id FK`, `result_asset_id FK`, `error_code`, `error_message`, `created_at`, `updated_at`. Permite histórico durável e recuperação limpa de jobs interrompidos no boot.
- **`app_settings`:** `key PK`, `value_json`, `updated_at` — armazena apenas preferências não-sensíveis (`activeProviderId`, `defaultModelByProvider`, `lastProjectId`, `defaultExportDir`, `theme`).
- **Invariante de Segredos/PII:** zero tokens ou API keys no SQLite; ChatGPT gerenciado exclusivamente pelo processo `codex`; credencial Google Gemini armazenada no cofre nativo do SO (`keyring`); `email`, `userId` e `accountId` sempre redatados.

### API / Interface

#### Comandos IPC Tauri v2 (`apps/desktop/src-tauri`)
- `get_sidecar_status`: retorna `{ baseUrl, token, workspaceDir, version }`.
- `open_external_url`: abre apenas URLs `https://` validadas no navegador padrão.
- `pick_image_file` / `pick_export_path`: diálogos nativos de abrir/salvar do Windows e Linux.
- `secret_set` / `secret_delete` / `secret_has`: grava/remove/verifica credencial Google Gemini no cofre nativo sem jamais retornar o segredo em texto para o frontend.

#### Novos Endpoints REST & SSE (`apps/server`)
- `GET /api/providers`: lista provedores (`codex-app-server`, `google-gemini`) com `{ id, displayName, installed, capabilities, accountStatus, models }`.
- `POST /api/providers/:id/auth/start`: dispara fluxo OAuth 1-clique (ChatGPT via `codex` / Google Gemini via OAuth PKCE ou credencial explícita no cofre) e emite SSE `provider.auth.updated`.
- `POST /api/providers/:id/auth/logout`: encerra sessão do provedor selecionado.
- `GET /api/settings` e `PUT /api/settings`: preferências locais não-sensíveis.
- `POST /api/jobs/generate` e `POST /api/jobs/edit`: passam a aceitar `providerId` opcional.

### UI/UX
- **Onboarding OAuth 1-Clique:** exibido na primeira abertura sem terminal nem tela manual de token, com cartões para ChatGPT, Google Gemini e opção offline (Sharp).
- **Estúdio Polido (3 Zonas):** seletor de provedor/modelo + indicador de cota + botão **Contas** na TopBar; Drag-and-Drop + diálogo nativo + atalho `Ctrl+Enter` no Painel Esquerdo; Zoom + comparador Antes vs Depois + selo `SHA-256` no Canvas; sliders Sharp + diálogo nativo de Exportação + histórico com miniaturas no Painel Direito.

### Stack e Bibliotecas
- **Desktop:** Tauri v2 (Rust, `withGlobalTauri: false`, CSP estrita), `tauri-plugin-dialog`, `tauri-plugin-opener`, crate `keyring`.
- **Google Provider:** `packages/provider-gemini` com SDK oficial `@google/genai`.
- **Empacotamento:** `scripts/bundle-sidecar.mjs` embarcando Node 24 portátil + bundle do servidor + binário nativo `@img/sharp-<platform>` em `bundle.resources`.
- **CI/CD Multi-SO:** `.github/workflows/release-desktop.yml` (`windows-latest` → `.msi`/`.exe`; `ubuntu-latest` → `.AppImage`/`.deb`).

---

## Alternativas Consideradas

1. **Electron + Node.js Integrado (Abordagem B):** descartada pelo peso do instalador (~130–180 MB), maior consumo de RAM e por abandonar a convergência Tauri v2 já validada no `poc/tauri-sidecar`.
2. **Web Local + Atalho de Navegador (Abordagem C):** descartada por depender de navegador/Node pré-instalado no PC de amigos e entregar experiência inferior a um aplicativo instalável nativo.

---

## Riscos e Mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| `codex` CLI ausente no PC de terceiros (Windows/Linux) | Alta | Médio | Onboarding detecta `installed: false`, guia instalação ou libera uso imediato do Google Gemini / Sharp offline. |
| Falha de binário nativo `sharp` (`libvips`) em cross-compile do WSL | Alta | Alto | Build nativo por plataforma em GitHub Actions (`windows-latest` e `ubuntu-latest`), nunca cross-compile do WSL. |
| Alerta Windows SmartScreen em instalador sem certificado EV | Alta | Baixo | Documentar passo de confiança para uso pessoal/equipe e manter pipeline pronto para code signing futuro. |
| Vazamento de credenciais Google Gemini ou PII | Baixa | Alto | Armazenamento exclusivo no `keyring` do SO, zero eco de segredos e cobertura nos testes dos 6 Hard Invariants. |
| Sidecar órfão após encerramento da janela | Média | Médio | Encerramento determinístico no `RunEvent::Exit` do Rust + teste automatizado sem processos zumbis. |

---

## Próximos Passos

1. **Plano de implementação (`writing-plans`):** decompor este design em tarefas atômicas e verificáveis (Migration `002` + `ProviderRegistry` → `packages/provider-gemini` → endpoints OAuth 1-clique → polimento UI + `TauriBridgeTransport` → `apps/desktop` Tauri v2 + sidecar bundler → GitHub Actions Windows/Linux).
2. **Implementar com TDD (`test-driven-development`):** executar mantendo `npm run verify` verde em cada etapa e os 6 Hard Invariants intactos.

### Status de Implementação (2026-12-09)

- [x] Migration `002_v1_studio_metadata`, `ProviderRegistry`, `packages/provider-gemini` (`@google/genai`), motor NIS + UI React (`apps/web`) e `TauriBridgeTransport`.
- [x] Shell desktop `apps/desktop` (Tauri v2), `scripts/bundle-sidecar.mjs` e `.github/workflows/release-desktop.yml`.
- [x] Estabilização crítica (Frente 1 — `7a8681f`: CORS/`Origin` Tauri v2, filtro de warnings no `stderr` Rust, `bootstrap()`/`hasToken` e hidratação/limpeza de sandbox no `JobQueueManager`).
- [x] Hardening de DX e CI contínua (Frente 2: `.github/workflows/ci.yml`, Biome lint/format, `npm run dev` e `verify:desktop` com `cargo test` + `cargo clippy`).
- [ ] **P5.T2 (Frente 3):** `keyring` + `tauri-plugin-dialog` no Tauri, rotas `POST /api/providers/:id/auth/start|logout`, UI de Onboarding/Contas e otimização de dependências de runtime em `scripts/bundle-sidecar.mjs`.
- [ ] **P5.T3 (Frente 4):** modularização de `App.tsx`, teste de `release-desktop.yml` via `workflow_dispatch` e promoção `dev -> main` (`v1.0.0`).
