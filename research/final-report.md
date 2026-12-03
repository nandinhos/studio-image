# Nando Image Studio — Relatório Final do Research & Feasibility Gate

Data: `2026-12-03`  
Classificação Geral do Gate: **APROVADO PARA MVP COM ARQUITETURA CONVERGENTE (INICIANDO PELA ALTERNATIVA B)**

---

## 1. Respostas Diretas às 8 Perguntas do Gate Final

### 1. É possível gerar imagens usando a assinatura individual do ChatGPT por meio de uma interface oficial e autorizada?
**Sim (`PASS` — Comprovado em W02, W03 e W06).**  
O **Codex CLI (`0.170.0`)** autenticado oficialmente via `codex login` com conta ChatGPT Plus individual (`account.type = "chatgpt"`, `planType = "plus"`) expõe nativamente a capacidade `imageGeneration: true` sem qualquer `OPENAI_API_KEY` ou `CODEX_API_KEY`. A geração produziu um PNG válido de `1254x1254` (`1.449.755` bytes) com consumo contabilizado exclusivamente na janela de 5h da assinatura (`0% -> 2%` após W03+W04, `credits.balance = "0"`).

### 2. É possível editar fotografias existentes utilizando a mesma modalidade?
**Sim, com limitações operacionais conhecidas (`PASS` — Comprovado em W04).**  
Anexando uma imagem local via `-i` (`codex exec`) ou `localImage` (`codex app-server`), o Codex lê a imagem (`inputImages` com SHA-256) e aplica edições visuais usando a ferramenta nativa `image_gen`. Em W04, um círculo vermelho sintético (`512x512`) foi transformado em uma esfera de vidro rubi com anel dourado mantendo o fundo cinza e preservando o arquivo original intacto.  
**Ressalva:** A edição nativa **não** preserva automaticamente a resolução exata do arquivo de entrada (`512x512` virou `1254x1254`) e **não** expõe controles granulares de máscara binária/inpainting por coordenadas ou `size`/`quality` exatos no modo built-in.

### 3. É possível integrar o Codex CLI, SDK ou App Server ao motor local?
**Sim (`PASS` — Comprovado em W05, W06 e W07).**  
- **`codex app-server --stdio` (RECOMENDADO):** Interface JSON-RPC 2.0 oficial com boot de `124,77 ms`, `modelProvider/capabilities/read`, `account/rateLimits/read`, evento estruturado `ImageGenerationThreadItem` (`savedPath`, `generationId`, `revisedPrompt`, `result` inline, `failure: usageLimitExceeded`) e cancelamento não destrutivo via `turn/interrupt`.
- **`@openai/codex-sdk` (`0.173.0`):** Funciona (entrada `local_image`, `runStreamed`, `AbortSignal`), porém é um wrapper sobre `codex exec --experimental-json` que reinicia um processo por turno e **não** tipa nem emite o item estruturado `imageGeneration`.
- **`codex exec --json`:** Útil apenas como fallback simples; exige que o agente copie o arquivo de `$CODEX_HOME/generated_images/...` para o workspace.

### 4. Qual das arquiteturas apresenta menor complexidade?
**Alternativa B — Web Local (`Node.js LTS + Fastify + React + SQLite + Sharp` via loopback).**  
Opera com um único runtime de backend (`Node.js v24.22.2` com `node:sqlite` embutido), sem necessidade de toolchain Rust/Cargo, WebKit2GTK, IPC Rust↔WebView ou empacotamento complexo de `externalBin` com addons nativos `.node`/`libvips` do Sharp.

### 5. Quais componentes podem ser compartilhados?
Estimativa de **`85% a 92%` de reuso** entre Web Edition e Desktop Edition (W10):
- **100% compartilhados:** Contratos/schemas TypeScript, casos de uso, motor determinístico **Sharp**, persistência (`node:sqlite` + `ArtifactStore`), guardas de segurança (`realpath`, MIME magic bytes, sanitização de `env`) e `IImageProviderAdapter` (`CodexAppServerAdapter`).
- **~95% compartilhados:** Frontend React + TypeScript e servidor Fastify loopback (desacoplados por `IStudioTransport`).

### 6. Quais limitações permanecem?
1. **Latência generativa:** `27s` a `68s` por geração/edição no Codex (esperado para geração multimodal com agente).
2. **Resolução e formato fixos na saída built-in:** O gerador nativo do Codex produziu `1254x1254` RGB PNG mesmo para entrada `512x512` (redimensionamento, recorte, rotação e ajustes exatos devem ser delegados ao **Sharp**).
3. **Cotas da assinatura ChatGPT individual:** Sujeito às janelas de taxa de 5h e 7 dias da conta do usuário (tratável via `account/rateLimits/read` e `ImageGenerationFailure.usageLimitExceeded`).
4. **Dependência do Codex CLI instalado/autenticado localmente:** O usuário precisa ter `@openai/codex` instalado e autenticado via `codex login`.
5. **Empacotamento Tauri v2 + Sharp:** `externalBin` não empacota automaticamente `node_modules` nem binários `.node`/`libvips`; requer `bundle.resources` específico por plataforma e `patchelf` no Linux para AppImage.
6. **Observação sobre `codex app-server`:** Marcado como `[experimental]` no `--help` do Codex CLI (`0.170.0`), podendo evoluir assinatura de métodos entre versões (mitigado por interface `IImageProviderAdapter` isolada).

### 7. Quais adapters alternativos são viáveis?
Graças à interface `IImageProviderAdapter` (provider-agnostic):
1. **`CodexExecAdapter` / `@openai/codex-sdk`:** Fallback imediato caso `app-server` mude em alguma atualização.
2. **OpenAI Images API (`gpt-image-2` via `OPENAI_API_KEY` explícita e opt-in):** Para usuários que optarem por pagar por uso (habilitando máscaras, `quality` e `size` até 4K).
3. **Outros CLIs/APIs individuais ou locais:** Gemini/Imagen API (BYOK), Ollama/ComfyUI/Diffusers local (HTTP loopback em GPUs locais), ou fal.ai/Replicate (BYOK).

### 8. Qual arquitetura deverá ser ratificada para o MVP?
**Ratificar a Arquitetura Convergente iniciando pela Edição Web Local (Alternativa B) como MVP (`Phase 1`), mantendo fronteira limpa (`IStudioTransport` + monorepo `@nando/studio-core` / `@nando/studio-ui`) para empacotar a Edição Desktop Tauri v2 (Alternativa A) na `Phase 2`.**

**Justificativa baseada em evidências:**
- Entrega 100% do valor funcional (geração/edição via Codex ChatGPT Plus + edição não-destrutiva instantânea via Sharp em `~48 ms` + histórico SQLite nativo) com complexidade operacional mínima.
- Evita bloquear o MVP nos problemas de empacotamento multiplataforma de `Node + Sharp (.node/libvips) + WebKit2GTK` no Tauri v2 antes mesmo de validar o fluxo de estúdio com o usuário.
- Preserva `85%–92%` do código intacto caso o shell Desktop Tauri v2 seja ativado posteriormente.

---

## 2. Próximo Passo e Solicitação de Ratificação

Missão de pesquisa e validação técnica encerrada conforme o Gate.  
**Aguardando ratificação humana** para:
1. Confirmar a aprovação da **Arquitetura Convergente com MVP na Alternativa B (Web Local: Node.js 24 + Fastify Loopback + React/TS + `node:sqlite` + Sharp + `CodexAppServerAdapter`)**.
2. Autorizar (em ciclo futuro separado) o início do desenho de produto e implementação do MVP.
