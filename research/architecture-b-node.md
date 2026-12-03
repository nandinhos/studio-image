# Alternativa B — Arquitetura Web Local (Node.js LTS + Fastify + Loopback) (`OBSERVED`)

## 1. Visão Arquitetural

- **Runtime único de backend:** Node.js LTS (`v24.22.2`) com `node:sqlite` nativo embutido.
- **Servidor HTTP Local:** Fastify (`5.3.2`) vinculado exclusivamente a `127.0.0.1` (`port: 0` ou configurável), servindo os estáticos do frontend React + API JSON/SSE local.
- **Processamento Determinístico:** Sharp (`0.34.5`, `libvips 8.17.3`).
- **Orquestração IA:** `CodexAppServerAdapter` comunicando com `codex app-server --stdio` (JSON-RPC 2.0) e fallback opcional para `codex exec`.
- **Interface:** Navegador local do usuário apontando para `http://127.0.0.1:<port>/#token=<ephemeral-token>` (ou cookie `HttpOnly` `SameSite=Strict` trocado no bootstrap).

## 2. Resultados Empíricos das PoCs ([poc/node-local/](../poc/node-local/))

| Requisito W07 / W09 | Resultado | Evidência Observada |
|---|---|---|
| Execução segura de subprocessos (`spawn`, `shell: false`) | **PASS** | `codex` executado com `buildSanitizedEnv()` removendo `OPENAI_API_KEY`, `CODEX_API_KEY` e `OPENAI_BASE_URL`. |
| Captura de eventos JSONL | **PASS** | `codex exec` (`4` eventos, `5.218,4 ms`, exit `0`) e `codex app-server` (`13` tipos de notificação incluindo `ImageGenerationThreadItem`). |
| Tratamento de erros / Timeout / Cancelamento | **PASS** | `AbortController` cancelou em `307,63 ms` (`SIGTERM`); timeout encerrou em `327,04 ms` (`SIGTERM`); `turn/interrupt` no app-server retornou `turnStatus: "interrupted"`. |
| Recuperação de artefatos + MIME & SHA-256 | **PASS** | Validação por magic bytes (`PNG`/`JPEG`/`WEBP`) rejeitou payload `.png` falsificado; SHA-256 verificado bit-a-bit. |
| Isolamento de diretórios | **PASS** | `resolveConfinedPath` com `realpathSync` bloqueou `../../etc/passwd` e `/etc/hosts` tanto direto quanto via HTTP (`400`). |
| Loopback + proteção externa | **PASS** | Fastify em `127.0.0.1` rejeitou requisições sem token (`401`), token inválido (`401`) e `Origin` externo (`403`). |
| Processamento determinístico Sharp (W09) | **PASS** | Brilho, contraste, saturação, resize `384x384`, rotação `90°` e texto SVG em **`47,88 ms`** (`RSS: 82.12 MB`), mantendo SHA-256 original intacto e bloqueando sobrescrita no mesmo caminho. |

## 3. Métricas Coletadas (`OBSERVED`)

- **Startup do servidor Fastify + Sharp:** `< 100 ms`
- **Startup do `codex app-server --stdio`:** `124,77 ms`
- **RSS do processo Node.js (Fastify + Sharp + testes):** `82,12 MB` (Sharp isolado) a `115,07 MB` (suíte completa W07)
- **Latência pipeline Sharp completo:** `47,15 ms` (processamento) / `47,88 ms` (com hashing e asserções)

## 4. Vantagens e Limitações da Alternativa B

### Vantagens
1. **Menor complexidade operacional:** Apenas 1 linguagem/runtime no backend (TypeScript/Node.js v24) + React no frontend.
2. **Zero atrito de dependências nativas no Linux/WSL2:** Sem necessidade de `webkit2gtk`, `gtk-3`, `cargo`, `patchelf` ou empacotamento de sidecars.
3. **`node:sqlite` embutido:** Persistência local ACID sem compilar addons nativos extras de banco de dados.
4. **Mesmo núcleo que alimentará o sidecar da Alternativa A:** Tudo construído aqui é 100% reaproveitável caso a Edição Desktop seja ativada depois.

### Limitações
1. **UX de navegador:** Não possui ícone de bandeja/janela nativa dedicada, atalhos globais de SO ou file picker nativo de sistema (usa `<input type="file">` / File System Access API ou API local de seleção de workspace).
2. **Superfície de navegador:** Exige disciplina estrita de segurança HTTP local (Host/Origin/Bearer/CSP) pois outros sites abertos no mesmo navegador poderiam tentar sondar portas localhost sem proteção adequada.
