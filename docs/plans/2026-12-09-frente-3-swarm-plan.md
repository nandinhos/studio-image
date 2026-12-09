# Plano de Implementação Completo — Frente 3 (`P5.T2`) via Swarm

- **Projeto:** Nando Image Studio (`nando-image-studio`)
- **Data:** `2026-12-09`
- **Branch Base:** `dev` (após commit `3ff3c3f`)
- **Classificação de Risco (`Risk Dial`):** `HIGH` (credenciais no cofre nativo `keyring`, fluxo OAuth oficial do Codex CLI, permissões Tauri v2 e empacotamento de binários nativos)
- **Modelo de Autenticação Aprovado (Híbrido):**
  - **ChatGPT (`codex-app-server`):** OAuth 1-clique oficial via processo `codex` (`codex login` / `codex logout`), sem jamais ler `$CODEX_HOME/auth.json`.
  - **Google Gemini / Imagen (`google-gemini`):** API Key pessoal do Google AI Studio armazenada exclusivamente no cofre nativo do SO (`keyring`) e mantida apenas em memória RAM no sidecar Node.
- **Cadência de Versionamento:** **1 bloco integrado, verificado (`npm run verify`) e commitado por vez na branch `dev`** na ordem `Wave 0 (Contratos) → 3A → 3B → 3C → 3D → Auditoria Final`.

---

## 1. Os 6 Hard Invariants (Gate Bloqueante para Todos os Workers)

Nenhum worker pode violar qualquer um dos invariantes abaixo (violação = rejeição imediata no gate):

1. **Zero fallback pago silencioso** para `OPENAI_API_KEY`, `CODEX_API_KEY` ou `scripts/image_gen.py`.
2. **Zero leitura direta** de `$CODEX_HOME/auth.json`.
3. **Imutabilidade dos originais** (`sha256(before) === sha256(after)` obrigatório).
4. **Loopback exclusivo (`127.0.0.1`)** + `Host`, `Origin` (Web + Tauri v2) + `Authorization: Bearer` com `timingSafeEqual`.
5. **Confinamento estrito de paths** no servidor HTTP ao workspace local + validação MIME por magic bytes + `shell: false` em todo `spawn`.
   - *Decisão Arquitetural de Segurança (Diálogos Nativos):* `pick_image_file` (Rust) lê o arquivo explicitamente escolhido pelo usuário (limite `25 MB`) e devolve `{ fileName, dataBase64 }`; `save_exported_file` (Rust) grava os bytes recebidos do frontend no destino escolhido pelo usuário no diálogo nativo. Assim, o servidor Fastify permanece **100% confinado ao workspace**, sem jamais aceitar leitura/escrita em caminhos arbitrários do disco via HTTP.
6. **Zero vazamento de segredos ou PII** (`apiKey`, `token`, `email`, `userId`, `accountId` jamais persistem no SQLite, jamais aparecem em `GET /api/providers`, `GET /api/settings`, logs ou erros).

---

## 2. Topologia do Swarm, Ondas e Ownership Estrito de Arquivos

```mermaid
flowchart TD
  W0["Wave 0: worker-contracts (packages/contracts)"]
  W1A["Wave 1: worker-3a-desktop (apps/desktop)"]
  W1B["Wave 1: worker-3b-backend (providers + apps/server)"]
  W1D["Wave 1: worker-3d-bundler (scripts/bundle-sidecar)"]
  W2C["Wave 2: worker-3c-web (apps/web)"]
  W3["Wave 3: worker-auditor (Read-Only Goldfish Audit)"]

  W0 --> W1A
  W0 --> W1B
  W0 --> W1D
  W1A --> W2C
  W1B --> W2C
  W2C --> W3
  W1D --> W3
```

### Tabela de Ownership Exclusivo (Zero Conflito de Merge)

| Worker | Onda | Workspace | Arquivos Exclusivos (Whitelist) | Proibido Tocar |
|---|---|---|---|---|
| `worker-contracts` | Wave 0 | `share` | `packages/contracts/src/provider.ts`, `packages/contracts/src/transport.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/test/contracts.test.ts` | `apps/**`, `packages/core/**`, `packages/provider-*/**`, `scripts/**` |
| `worker-3a-desktop` | Wave 1 | `share` | `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/Cargo.lock`, `apps/desktop/src-tauri/capabilities/default.json`, `apps/desktop/src-tauri/src/main.rs`, `apps/desktop/test/desktop-config.test.mjs` | `packages/**`, `apps/server/**`, `apps/web/**`, `scripts/**` |
| `worker-3b-backend` | Wave 1 | `share` | `packages/provider-codex/**`, `packages/provider-gemini/**`, `apps/server/**` | `packages/contracts/**`, `apps/desktop/**`, `apps/web/**`, `scripts/**` |
| `worker-3d-bundler` | Wave 1 | `share` | `scripts/bundle-sidecar.mjs`, `scripts/test-sidecar-bundle.mjs` | `packages/**`, `apps/**` |
| `worker-3c-web` | Wave 2 | `share` | `apps/web/**` | `packages/**`, `apps/server/**`, `apps/desktop/**`, `scripts/**` |
| `worker-auditor` | Wave 3 | `inherit` | Somente leitura (nenhuma edição) | Qualquer edição de arquivo |

> **Nota sobre modelos no Swarm:** deixar `model` padrão (herdado) para todos os workers, salvo orientação explícita do usuário. `worker-auditor` opera sob **Goldfish Isolation** (avalia apenas este plano, o diff Git integrado e os arquivos referenciados).

---

## 3. Contratos Congelados (Zero-Decision Spec)

### 3.1 Contratos TypeScript (`packages/contracts`)

Em `packages/contracts/src/provider.ts`:
```ts
export interface ProviderAuthStartInput {
  readonly apiKey?: string;
}

export interface ProviderAuthActionResult {
  readonly providerId: string;
  readonly installed: boolean;
  readonly account: AccountStatus;
  readonly authUrl?: string | null;
  readonly message: string;
}
```
- Métodos opcionais em `IImageProviderAdapter` (para retrocompatibilidade com mocks existentes):
  - `isInstalled?(): Promise<boolean>;`
  - `startAuth?(input?: ProviderAuthStartInput): Promise<ProviderAuthActionResult>;`
  - `logout?(): Promise<ProviderAuthActionResult>;`

Em `packages/contracts/src/transport.ts`:
- Adicionar ao union `StudioSseEvent`:
```ts
| {
    readonly type: 'provider.auth.updated';
    readonly providerId: string;
    readonly installed: boolean;
    readonly account: AccountStatus;
    readonly timestamp: string;
  }
```

### 3.2 Comandos IPC Tauri v2 (`apps/desktop/src-tauri/src/main.rs`)

Whitelist estrita de chaves permitidas no cofre (serviço `dev.nando.imagestudio`):
- Apenas `["gemini_api_key"]` (rejeitar qualquer outra chave com erro).

| Comando IPC | Argumentos | Retorno | Regra de Segurança |
|---|---|---|---|
| `secret_set` | `{ key: string, value: string }` | `Result<(), String>` | Valida chave na whitelist e `value.trim().len() >= 10`; grava no `keyring`; nunca loga `value`. |
| `secret_delete` | `{ key: string }` | `Result<(), String>` | Valida chave na whitelist; remove do `keyring` de forma idempotente (ausente = `Ok(())`). |
| `secret_has` | `{ key: string }` | `Result<bool, String>` | Valida chave na whitelist; retorna apenas `true`/`false` (jamais o segredo). |
| `pick_image_file` | nenhum | `Result<Option<PickedImagePayload>, String>` | Diálogo nativo filtrado (`png`, `jpg`, `jpeg`, `webp`); valida tamanho `<= 25 MiB`; retorna `{ fileName, dataBase64 }`. |
| `save_exported_file` | `{ defaultName: string, dataBase64: string }` | `Result<Option<String>, String>` | Diálogo nativo de salvar; decodifica base64 (limite `35 MiB`); grava arquivo atomicamente e retorna o caminho salvo ou `None` se cancelado. |

**Ponte Keyring → Sidecar no Boot (`main.rs`):**
- No `.setup()`, antes de spawnar o sidecar Node, tentar ler `gemini_api_key` do `keyring`. Se presente e não-vazio, passar via `.env("NANDO_GEMINI_API_KEY", secret)` apenas ao processo filho (mantendo `.env_remove("OPENAI_API_KEY")`, `.env_remove("CODEX_API_KEY")`, `.env_remove("OPENAI_BASE_URL")`).

### 3.3 Endpoints REST (`apps/server`)

| Rota | Método | Payload | Resposta | Efeitos |
|---|---|---|---|---|
| `/api/providers` | `GET` | — | `{ providers: ProviderSummary[], activeProviderId: string }` | Cada `ProviderSummary` inclui `installed: boolean`, `capabilities`, `account`, `models`. **Nunca** retorna segredos. |
| `/api/providers/:id/auth/start` | `POST` | `{ apiKey?: string }` (opcional) | `200 { auth: ProviderAuthActionResult }` | Para `codex-app-server`: executa `codex login` (ou retorna erro `PROVIDER_FAILURE` se `installed === false`). Para `google-gemini`: valida `apiKey` não-vazia, atualiza chave em memória RAM do adapter, testa formato básico sem vazar chave. Emite SSE `provider.auth.updated`. |
| `/api/providers/:id/auth/logout` | `POST` | `{}` | `200 { auth: ProviderAuthActionResult }` | Para `codex-app-server`: executa `codex logout` + fecha client RPC para limpar cache de sessão. Para `google-gemini`: zera chave em memória (`null`). Emite SSE `provider.auth.updated`. |

---

## 4. Briefs Prontos por Worker

### Brief 0 — `worker-contracts` (Wave 0)
- **Escopo exclusivo:** `packages/contracts/src/{provider.ts,transport.ts,index.ts}` e `packages/contracts/src/test/contracts.test.ts`.
- **Tarefas:**
  1. Adicionar `ProviderAuthStartInput`, `ProviderAuthActionResult` e os métodos opcionais `isInstalled?`, `startAuth?`, `logout?` em `IImageProviderAdapter` (`provider.ts`).
  2. Adicionar o evento `provider.auth.updated` ao union `StudioSseEvent` (`transport.ts`).
  3. Reexportar os novos tipos em `index.ts`.
  4. Adicionar teste unitário em `contracts.test.ts` validando tipagem/estrutura do novo evento e contratos.
- **Done:** `npm run build -w @nando/contracts && npm run typecheck -w @nando/contracts && npm run test -w @nando/contracts && npm run lint` com exit code `0`.
- **Commit (Coordenador):** integrado junto com o Bloco 3B ou como pré-commit `feat (contracts): adiciona contratos de autenticacao de provedores e SSE`.

---

### Brief 1 — `worker-3a-desktop` (Wave 1 — Bloco 3A)
- **Escopo exclusivo:** `apps/desktop/src-tauri/{Cargo.toml,Cargo.lock,capabilities/default.json,src/main.rs}` e `apps/desktop/test/desktop-config.test.mjs`.
- **Proibido tocar:** `packages/**`, `apps/server/**`, `apps/web/**`, `scripts/**`.
- **Tarefas:**
  1. Em `Cargo.toml`, adicionar dependências: `keyring = "3"` (com features apropriadas para Windows/Linux, evitando exigir daemon D-Bus em testes unitários puros), `tauri-plugin-dialog = "2"`, `base64 = "0.22"`.
  2. Em `capabilities/default.json`, manter `windows: ["main"]` e atualizar `permissions` para `["core:default", "dialog:default"]`. Atualizar a asserção correspondente em `apps/desktop/test/desktop-config.test.mjs`.
  3. Em `src/main.rs`:
     - Registrar `.plugin(tauri_plugin_dialog::init())`.
     - Criar funções puras testáveis:
       - `validate_secret_key(key: &str) -> Result<&str, String>` (whitelist: apenas `"gemini_api_key"`).
       - `validate_secret_value(value: &str) -> Result<String, String>` (trim + tamanho `>= 10` e `<= 512`, sem caracteres de controle).
       - `decode_bounded_base64(raw: &str, max_bytes: usize) -> Result<Vec<u8>, String>` (suporta prefixo opcional `data:...;base64,`).
     - Implementar os 5 comandos IPC registrados no `generate_handler!`: `secret_set`, `secret_delete`, `secret_has`, `pick_image_file`, `save_exported_file`.
     - No `.setup()`, tentar carregar `gemini_api_key` do `keyring` (falha silenciosa se ausente/sem secret service em ambiente headless) e injetar `NANDO_GEMINI_API_KEY` apenas no `Command` do sidecar.
  4. Adicionar testes unitários Rust em `main.rs` cobrindo:
     - Whitelist de chaves (`gemini_api_key` aceito; chaves arbitrárias rejeitadas).
     - Validação de valor de segredo (vazio/curto/control chars rejeitados).
     - `decode_bounded_base64` (válido, prefixo data-URL, acima do limite rejeitado, base64 inválido rejeitado).
- **Done:** `npm run test -w @nando/desktop && node scripts/verify-desktop.mjs` (`cargo test` + `cargo clippy --all-targets -- -D warnings` com 0 warnings) e `npm run lint` com exit code `0`.
- **Commit sugerido (pt-BR):** `feat (desktop): adiciona cofre keyring e dialogos nativos no Tauri`

---

### Brief 2 — `worker-3b-backend` (Wave 1 — Bloco 3B)
- **Escopo exclusivo:** `packages/provider-codex/**`, `packages/provider-gemini/**`, `apps/server/**`.
- **Proibido tocar:** `packages/contracts/**`, `apps/desktop/**`, `apps/web/**`, `scripts/**`.
- **Tarefas:**
  1. **`packages/provider-codex`:**
     - Adicionar helper de detecção de binário (`isInstalled(): Promise<boolean>`) via `spawn` com `['--version']`, `shell: false`, `buildSanitizedEnv()` e timeout curto (`3000ms`), tratando `ENOENT` retornando `false` sem lançar exceção não tratada.
     - Em `CodexAppServerAdapter`: implementar `isInstalled()`, `startAuth()` (dispara `codex login` com `shell: false` e `buildSanitizedEnv()`, captura URL `https://` se impressa em stdout/stderr, aguarda ou valida `getAccountStatus()` sem nunca ler `$CODEX_HOME/auth.json`) e `logout()` (executa `codex logout` + `await this.close()` para recriar cliente limpo).
     - Atualizar `packages/provider-codex/src/test/fixtures/mock-codex-cli.ts` para suportar subcomandos `--version`, `login` e `logout` e adicionar testes unitários em `app-server-account.test.ts`.
  2. **`packages/provider-gemini`:**
     - Em `GeminiImageProviderAdapter`: suportar estado mutável em memória (`private runtimeApiKey: string | null`) com `setApiKey(key: string | null)`, `isInstalled()` (sempre `true`, pois usa `@google/genai` embarcado), `startAuth({ apiKey })` (valida tamanho `>= 10`, armazena só em memória, retorna `ProviderAuthActionResult` sem ecoar `apiKey`) e `logout()` (zera chave em memória e desabilita fallback de env após logout explícito na sessão).
     - Adicionar testes em `gemini-adapter.test.ts` cobrindo `startAuth`, `logout`, `getAccountStatus` e bloqueio de `generate()` pós-logout.
  3. **`apps/server`:**
     - Em `ProviderSummary` (`provider-registry.ts`): incluir `installed: boolean` (fallback `true` se o adapter não implementar `isInstalled`).
     - Em `api-routes.ts`:
       - Implementar `POST /api/providers/:id/auth/start` e `POST /api/providers/:id/auth/logout`, emitindo SSE `provider.auth.updated` no `deps.eventBus`.
       - Garantir que `PUT /api/settings` rejeita qualquer tentativa de gravar chaves sensíveis (`apiKey`, `geminiApiKey`, `token`, `secret`, `password` — case-insensitive) com `VALIDATION_ERROR` (`400`).
     - Adicionar testes E2E em `apps/server/src/test/nis-phase-b.e2e.test.ts` (ou novo `provider-auth.e2e.test.ts`) cobrindo:
       - `GET /api/providers` retornando `installed` e sem segredos.
       - Ciclo completo `POST /api/providers/google-gemini/auth/start` → SSE `provider.auth.updated` → `GET /api/providers` (`authenticated: true`, sem eco da chave) → `POST /api/providers/google-gemini/auth/logout` → SSE `provider.auth.updated` (`authenticated: false`).
       - Teste negativo: `PUT /api/settings` rejeita payload com `geminiApiKey`/`token` (`400`) e SQLite não armazena a chave.
- **Done:** `npm run build && npm run typecheck && npm run lint && npm run test` com exit code `0`.
- **Commit sugerido (pt-BR):** `feat (server): adiciona endpoints de autenticacao de provedores e SSE`

---

### Brief 3 — `worker-3d-bundler` (Wave 1 — Bloco 3D)
- **Escopo exclusivo:** `scripts/bundle-sidecar.mjs` e novo `scripts/test-sidecar-bundle.mjs`.
- **Proibido tocar:** `packages/**`, `apps/**`.
- **Tarefas:**
  1. Refatorar `scripts/bundle-sidecar.mjs` para **não copiar o `node_modules` inteiro da raiz** (`135 MB`):
     - Em um diretório de staging/target (`apps/desktop/src-tauri/resources/sidecar`), copiar `package.json` dos workspaces de runtime (`packages/contracts`, `packages/core`, `packages/provider-codex`, `packages/provider-gemini`, `apps/server`) + respectivos `dist/`.
     - Copiar apenas as dependências de produção necessárias ao runtime do sidecar (usando resolução determinística offline a partir de `package-lock.json` ou `npm ci --omit=dev --ignore-scripts` + cópia dos pacotes `@img/sharp-*` e `sharp` já presentes no `node_modules` local, garantindo que `vite`, `react`, `typescript`, `@biomejs/biome` e `@types/*` **não** entrem no bundle).
     - Registrar no `manifest.json` o tamanho total/contagem de pacotes de runtime e `serverCliSha256`.
  2. Criar `scripts/test-sidecar-bundle.mjs` (smoke test determinístico):
     - Executa `node scripts/bundle-sidecar.mjs`.
     - Verifica que `resources/sidecar/node_modules` **não** contém `typescript`, `vite`, `@biomejs/biome` nem `react`.
     - Spawna o binário `node` empacotado apontando para `resources/sidecar/apps/server/dist/cli.js --sidecar --port 0 --workspace <tmpDir>` em um diretório de trabalho isolado (`os.tmpdir()`), lê a linha JSON `sidecar.ready`, chama `GET /health` com Bearer token, valida `200 OK` e encerra o processo filho sem zumbi.
     - Limpa `resources/sidecar` ao final deixando apenas `.gitkeep` (para não sujar o working tree).
- **Done:** `node --check scripts/bundle-sidecar.mjs && node --check scripts/test-sidecar-bundle.mjs && node scripts/test-sidecar-bundle.mjs && npm run lint` com exit code `0`.
- **Commit sugerido (pt-BR):** `perf (desktop): otimiza dependencias runtime do sidecar e adiciona smoke test`

---

### Brief 4 — `worker-3c-web` (Wave 2 — Bloco 3C)
- **Pré-requisito:** Wave 0, Bloco 3A e Bloco 3B já integrados na branch base.
- **Escopo exclusivo:** `apps/web/**`.
- **Proibido tocar:** `packages/**`, `apps/server/**`, `apps/desktop/**`, `scripts/**`.
- **Tarefas:**
  1. **`apps/web/src/transport/tauri-bridge-transport.ts`:**
     - Expor métodos tipados chamando os IPCs do Bloco 3A: `setSecret(key, value)`, `deleteSecret(key)`, `hasSecret(key)`, `pickImageFile()`, `saveExportedFile(defaultName, dataBase64)`.
     - Adicionar testes em `apps/web/src/test/tauri-bridge.test.ts` com `invokeImpl` mockado.
  2. **`apps/web/src/transport/web-http-transport.ts`:**
     - Atualizar `ProviderSummaryDto` para incluir `installed: boolean`.
     - Adicionar `startProviderAuth(providerId, input?)`, `logoutProvider(providerId)` e `getSettings()`.
     - Adicionar assinatura do evento SSE `provider.auth.updated` em `subscribeEvents`.
     - Cobrir os novos métodos em `apps/web/src/test/web-transport.test.ts`.
  3. **Novo componente `apps/web/src/components/AccountsModal.tsx`:**
     - Modal unificado usado tanto como **Onboarding na primeira abertura** (quando nenhum provedor está autenticado e `settings.onboardingDismissed !== true`) quanto como modal **Contas** acionado pela `StatusBar`.
     - Cartão **ChatGPT (Codex OAuth):**
       - Se `installed === false`: mostra aviso objetivo e link seguro (`https://github.com/openai/codex`) via `openExternalUrl` (Desktop) ou `<a target="_blank" rel="noreferrer">` (Web).
       - Se `installed === true`: botão **Conectar com ChatGPT (1-clique)** ou **Desconectar**.
     - Cartão **Google Gemini / Imagen:**
       - Link para `https://aistudio.google.com/apikey`, input `type="password"` para API Key, botão **Salvar e Conectar** (no Tauri chama `secret_set` + `startProviderAuth`; no Web chama `startProviderAuth` em memória com aviso de sessão temporária) e botão **Remover Credencial** (`secret_delete` + `logoutProvider`).
     - Opção explícita **Continuar Offline (apenas Sharp)** que salva `onboardingDismissed: true` em `PUT /api/settings`.
  4. **`apps/web/src/components/StatusBar.tsx`, `StudioSidebar.tsx` e `App.tsx`:**
     - Em `StatusBar.tsx`: adicionar botão **Contas** exibindo quantidade de provedores conectados.
     - Em `App.tsx`:
       - Carregar `getSettings()` no `bootstrap()` e abrir o Onboarding automaticamente se nenhum provedor estiver autenticado e `onboardingDismissed !== true`.
       - Tratar evento SSE `provider.auth.updated` atualizando `providers` e `account` em tempo real sem reload.
       - Integrar `pickImageFile()` (importar) e `saveExportedFile()` (exportar) quando `inTauri === true`, mantendo 100% do fallback Web intacto.
     - Manter `biome lint` com 0 erros.
- **Done:** `npm run build && npm run typecheck && npm run lint && npm run test` com exit code `0`.
- **Commit sugerido (pt-BR):** `feat (web): adiciona onboarding OAuth, modal de contas e dialogos nativos`

---

### Brief 5 — `worker-auditor` (Wave 3 — Auditoria Adversarial Goldfish)
- **Escopo:** somente leitura (`workspace: "inherit"`). Recebe apenas este plano, o `git diff` acumulado da Frente 3 e os arquivos alterados.
- **Checklist Obrigatório:**
  1. Verificar cada um dos **6 Hard Invariants** com evidência (`OBSERVED`).
  2. Confirmar ausência absoluta de eco/persistência de `apiKey` em `GET /api/providers`, `GET /api/settings`, SQLite, console/stderr e testes.
  3. Confirmar `withGlobalTauri: false`, CSP loopback-only e `permissions: ["core:default", "dialog:default"]`.
  4. Executar `npm run verify` e `node scripts/test-sidecar-bundle.mjs` observando `exit code 0`.
  5. Emitir veredito `APPROVE` ou `REQUEST_CHANGES` com lista de achados (`BLOCKER`/`HIGH`/`MEDIUM`/`LOW`).

---

## 5. Protocolo de Integração Cadenciada do Coordenador

Para preservar o ritmo cadenciado com 1 commit limpo e verificado por bloco na branch `dev`:

1. **Wave 0 (`worker-contracts`):** integrar no workspace raiz → rodar `npm run verify` → (opcionalmente manter staged para 3B ou commitar `feat (contracts): ...`).
2. **Wave 1 em paralelo:** disparar `worker-3a-desktop`, `worker-3b-backend` e `worker-3d-bundler` simultaneamente em `workspace: "share"` (zero sobreposição de arquivos).
3. **Merge & Commit Bloco 3A:** integrar `worker-3a-desktop` → rodar `npm run verify` → commitar Bloco 3A (`feat (desktop): ...`) → `kill` no `worker-3a-desktop`.
4. **Merge & Commit Bloco 3B:** integrar `worker-3b-backend` → rodar `npm run verify` → commitar Bloco 3B (`feat (server): ...`) → `kill` no `worker-3b-backend`.
5. **Wave 2 (`worker-3c-web`):** disparar `worker-3c-web` em `workspace: "share"` (já partindo da `dev` com 3A + 3B commitados) → integrar → rodar `npm run verify` → commitar Bloco 3C (`feat (web): ...`) → `kill` no `worker-3c-web`.
6. **Merge & Commit Bloco 3D:** integrar `worker-3d-bundler` → rodar `npm run verify && node scripts/test-sidecar-bundle.mjs` → commitar Bloco 3D (`perf (desktop): ...`) → `kill` no `worker-3d-bundler`.
7. **Wave 3 (`worker-auditor`) + Governança:** rodar auditoria adversarial; se `APPROVE`, atualizar `loop/state.json` (`P5.T2: done`, `activeTaskId: "P5.T3"`), `loop/HANDOFF.md` e `docs/plans/2026-12-04-v1-desktop-oauth-design.md`, rodar `npm run verify` e fechar com commit documental (`docs (loop): registra conclusao da Frente 3 P5.T2`).

> **Regra de Git:** nunca incluir `docs/prototypes/` nos commits e nunca executar `git push` sem solicitação explícita do usuário.

---

## 6. Prompt Pronto para Iniciar o `/swarm`

```text
/swarm Execute o plano completo da Frente 3 descrito em docs/plans/2026-12-09-frente-3-swarm-plan.md na branch dev.
Siga estritamente:
1. A topologia de ondas (Wave 0 -> Wave 1 paralela [3A, 3B, 3D] -> Wave 2 [3C] -> Wave 3 [auditor read-only]) e o ownership exclusivo de arquivos em workspaces share.
2. Os 6 Hard Invariants e o modelo de autenticacao hibrido (ChatGPT via codex login + Google Gemini via keyring).
3. Ritmo cadenciado: integre, valide com npm run verify e faca 1 commit em pt-BR (sem emojis e sem Co-Authored-By) por bloco (3A -> 3B -> 3C -> 3D), sem incluir docs/prototypes/ e sem executar git push.
```
