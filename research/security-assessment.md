# Avaliação de Segurança (`OBSERVED` & Controles Validados)

## 1. Superfícies de Risco Identificadas

| Vetor de Ameaça | Risco | Mitigação Validada nas PoCs | Status |
|---|---|---|---|
| **Vazamento ou extração de credenciais ChatGPT** | Alto | O app nunca lê `$CODEX_HOME/auth.json` nem extrai tokens; delega toda a autenticação ao processo oficial `codex` (que já possui storage gerenciado). Logs e respostas de `account/read` têm PII (`email`, `userId`, `accountId`) redatados antes de ir para UI/disco. | Mitigado (W02/W06) |
| **Fallback silencioso para API tarifada (`OPENAI_API_KEY`)** | Alto | `buildSanitizedEnv()` constrói um whitelist mínimo (`HOME`, `PATH`, `LANG`, `TERM`, `CODEX_HOME`) e deleta explicitamente `OPENAI_API_KEY`, `CODEX_API_KEY` e `OPENAI_BASE_URL` antes de spawnar o Codex. | Validado (W03/W04/W07) |
| **Command Injection via prompt ou paths** | Crítico | `spawn(codexBin, args, { shell: false })` passa argumentos em array literal; proibido concatenar shell strings. | Validado (W07) |
| **Path Traversal / Leitura arbitrária de arquivos** | Crítico | `resolveConfinedPath(rootDir, target)` resolve `realpathSync` do root e do alvo/pai, bloqueando `..`, paths absolutos externos e symlinks que apontem para fora do workspace (`400 Bad Request` via HTTP). | Validado (W07) |
| **Requisições externas / DNS Rebinding / CSRF contra servidor loopback** | Alto | Fastify escuta exclusivamente em `127.0.0.1` (`port: 0`), valida header `Host` (`127.0.0.1` / `localhost`), bloqueia `Origin` externo (`403`) e exige `Authorization: Bearer <token-efemero-24bytes>` comparado com `crypto.timingSafeEqual` (`401`). | Validado (W07) |
| **Upload/ingestão de arquivo malicioso mascarado de imagem** | Médio | `detectImageMime()` inspeciona magic bytes reais (`PNG`, `JPEG`, `WEBP`) no buffer antes de processar com Sharp ou enviar ao Codex; arquivo texto `.png` falso foi rejeitado. | Validado (W07) |
| **XSS / SVG Injection no overlay de texto** | Médio | `escapeXml()` sanitiza `&`, `<`, `>`, `"`, `'` antes de compor o SVG passado ao Sharp. No Tauri, CSP restritiva `default-src 'self'; connect-src 'self' http://127.0.0.1:*`. | Validado (W08/W09) |
| **Execução descontrolada do agente Codex no host** | Alto | Ao usar `codex app-server`, executar com `sandbox: "workspace-write"` (ou `"read-only"` quando apenas gerar) e `cwd` confinado a um diretório temporário/projeto dedicado, evitando acesso de escrita ao restante do sistema. | Validado (W03/W04/W06) |
| **Privilégios excessivos no Desktop (Tauri)** | Médio | `capabilities/default.json` concede exclusivamente `core:default` e `shell:allow-spawn` restrito ao binário nomeado `binaries/studio-sidecar` (`withGlobalTauri` deve ser `false` em produção com `@tauri-apps/api`). | Validado (W08) |

## 2. Recomendações Obrigatórias Antes do MVP

1. **Desabilitar `withGlobalTauri: true` em produção** (usado apenas na PoC estática sem bundler): usar `@tauri-apps/api` via módulo ES + CSP estrita sem `'unsafe-inline'`.
2. **Isolar o `cwd` de trabalho do Codex por job** (`/tmp/nando-studio/jobs/<job-id>` ou `<workspace>/.studio-sandbox/<job-id>`) com limpeza automática após ingestão validada do artefato no `ArtifactStore`.
3. **Bloquear execução de `scripts/image_gen.py`** via política de prompt/sandbox ou monitorar `item/started` (`commandExecution`) caso o modelo tente fallback não autorizado, abortando o turno se detectar tentativa de uso da API tarifada.
