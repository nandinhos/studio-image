# Fontes Oficiais Consultadas

Todas as conclusões desta investigação foram fundamentadas exclusivamente em artefatos oficiais do próprio fabricante, pacotes publicados oficialmente e saída observada dos binários instalados localmente:

1. **Codex CLI oficial (`codex-cli 0.170.0`)**
   - Binário oficial instalado via pacote npm `@openai/codex` (`@openai/codex-linux-x64`, `x86_64-unknown-linux-musl`).
   - Comandos inspecionados: `codex --help`, `codex exec --help`, `codex app-server --help`, `codex login status`, `codex features list`, `codex doctor --summary --ascii`.
2. **Protocolo oficial do Codex App Server (`v2`)**
   - Schemas JSON e bindings TypeScript gerados diretamente pelo comando oficial `codex app-server generate-json-schema` e `codex app-server generate-ts`.
   - Arquivos extraídos em [evidence/app-server-schema/](./evidence/app-server-schema/) e [evidence/app-server-ts/](./evidence/app-server-ts/).
   - Definições-chave verificadas: `ModelProviderCapabilitiesReadResponse`, `ImageGenerationThreadItem`, `ImageGenerationInputImage`, `ImageGenerationFailure`, `LocalImageUserInput`, `GetAccountResponse`, `Account`.
3. **Documentação interna oficial da skill `imagegen` distribuída com o Codex CLI**
   - Arquivo local oficial `/home/gacpac/.codex/skills/.system/imagegen/SKILL.md` (descreve explicitamente os dois modos: *Default built-in tool mode* `image_gen` sem `OPENAI_API_KEY` vs *Fallback CLI mode* `scripts/image_gen.py` que requer `OPENAI_API_KEY`).
4. **SDK oficial TypeScript (`@openai/codex-sdk` v0.173.0)**
   - Pacote oficial instalado via npm em [poc/node-local/node_modules/@openai/codex-sdk/](./poc/node-local/node_modules/@openai/codex-sdk/).
   - Inspecionados `README.md`, `dist/index.d.ts` e `dist/index.js` (repositório oficial `github.com/openai/codex`, diretório `sdk/typescript`).
5. **Documentação oficial OpenAI / Codex Developers**
   - Referências públicas sobre `@openai/codex`, `@openai/codex-sdk`, `codex app-server` e autenticação por plano ChatGPT vs `OPENAI_API_KEY` (`developers.openai.com` / `github.com/openai/codex`).
6. **Tauri v2 & Sharp**
   - Crates oficiais `tauri` v2 e `tauri-plugin-shell` v2 compiladas via `cargo` em [poc/tauri-sidecar/](./poc/tauri-sidecar/).
   - Pacotes oficiais `fastify` (`^5.3.2`) e `sharp` (`0.34.5`, `libvips 8.17.3`).
