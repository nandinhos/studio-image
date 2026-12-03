# W02 — Authentication Discovery & Feasibility (`OBSERVED`)

## 1. Resumo Executivo

**Viável com ressalvas de escopo pessoal/local (`PASS`).**  
O Codex CLI autenticado oficialmente via conta **ChatGPT individual (`planType: "plus"`)** expõe de forma oficial e autorizada a capacidade `imageGeneration: true` tanto via `codex exec` quanto via `codex app-server`, sem necessidade de `OPENAI_API_KEY` ou `CODEX_API_KEY` e sem cobrança adicional de créditos de API.

## 2. Evidências Coletadas (Sanitizadas)

### 2.1 Verificação via CLI
- `codex login status` retornou: `Logged in using ChatGPT`.
- Variáveis de ambiente verificadas no shell pai: nenhuma variável `OPENAI_API_KEY`, `CODEX_API_KEY` ou `OPENAI_BASE_URL` definida.
- `codex features list` confirmou habilitação nativa padrão:
  - `image_generation`: `stable` = `true`
  - `view_image`: `stable` = `true`

### 2.2 Verificação via `codex app-server` (`account/read`, `modelProvider/capabilities/read`, `account/rateLimits/read`)
Probe executado com remoção explícita de variáveis de API Key (`delete env.OPENAI_API_KEY`, `delete env.CODEX_API_KEY`, `delete env.OPENAI_BASE_URL`) em [evidence/scripts/probe_app_server.mjs](../evidence/scripts/probe_app_server.mjs):

- **Modo de autenticação:** `account.type = "chatgpt"`, `planType = "plus"`, `requiresOpenaiAuth = true` (dados pessoais como `email`, `userId` e `accountId` redatados nos artefatos de evidência).
- **Backend origin informado pelo protocolo:** `https://chatgpt.com` (gerenciado internamente pelo binário oficial do Codex).
- **Capacidades reportadas (`modelProvider/capabilities/read`):**
  ```json
  {
    "imageGeneration": true,
    "webSearch": true
  }
  ```
- **Modelos listados (`model/list`) com entrada multimodal (`["text", "image"]`):** `gpt-6.2-sol` (default), `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6.1-sol`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-5.6-luna`.

### 2.3 Medição de Consumo Antes vs Depois dos Testes de Imagem (W03 + W04)
- **Antes (W02):** janela primária (300 min / 5h): `0%`; janela secundária (10080 min / 7d): `3%`; `credits.hasCredits = false`, `credits.balance = "0"`.
- **Após W03 (1 geração) + W04 (1 edição):** janela primária (300 min / 5h): **`2%`**; janela secundária (10080 min / 7d): `3%`; `credits.hasCredits = false`, `credits.balance = "0"`.
- **Conclusão comprovada:** O consumo foi contabilizado integralmente dentro das janelas de taxa da assinatura **ChatGPT Plus individual**, sem saldo de créditos de API e sem fallback tarifado.

## 3. Fronteira de Uso Autorizado vs Não Autorizado

| Caminho | Status | Justificativa |
|---|---|---|
| Invocar o binário oficial `codex` (via `app-server` ou `exec`) autenticado pelo próprio usuário via `codex login` | **Permitido / Oficial** | O aplicativo atua como cliente/wrapper local do runtime oficial Codex no dispositivo do próprio usuário. |
| Ler/extrair tokens de `$CODEX_HOME/auth.json` para chamar `chatgpt.com` diretamente por HTTP | **Proibido** | Viola a regra de não extrair/reutilizar tokens privados nem acessar endpoints internos/não documentados. |
| Usar fluxo OAuth "Sign in with ChatGPT" de aplicações externas 3P | **Inviável para geração de imagens** | A documentação atual do fluxo externo não oferece suporte direto à ferramenta de geração de imagens do Codex. |
| Fallback automático para `OPENAI_API_KEY` (`scripts/image_gen.py`) | **Proibido sem consentimento** | Deve ser bloqueado no adapter (sanitização explícita de `env` + política `no silent fallback`). |
