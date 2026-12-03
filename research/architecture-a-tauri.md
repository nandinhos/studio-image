# Alternativa A — Arquitetura Desktop (Tauri v2 + Node.js Sidecar) (`OBSERVED`)

## 1. Visão Arquitetural

- **Shell Nativo:** Tauri v2 (`tauri 2.13.0`, `tauri-plugin-shell 2.6.0`) em Rust + WebKit2GTK (`2.52.6` no Linux).
- **Frontend:** React + TypeScript servido a partir de `frontendDist` estático embutido no binário Tauri.
- **Backend Auxiliar (Sidecar):** Processo Node.js (`v24.22.2`) executado via `app.shell().sidecar("studio-sidecar")`, expondo o motor Sharp, SQLite (`node:sqlite`), adapters de IA (`codex app-server`) e API loopback protegida por token efêmero.

## 2. Resultados Empíricos da PoC ([poc/tauri-sidecar/](../poc/tauri-sidecar/))

| Requisito W08 | Resultado | Evidência Observada |
|---|---|---|
| Inicialização do sidecar | **PASS** | `TAURI_SIDECAR_READY` emitido via stdout em `< 350 ms` totais (`pid: 2667270`, `port: 36881`). |
| Comunicação IPC | **PASS** | WebView chamou `window.__TAURI__.core.invoke("get_sidecar_status")` e `report_ipc_test` (`TAURI_IPC_ROUNDTRIP_OK`). |
| Execução controlada de subprocessos | **PASS** | `tauri-plugin-shell` executando apenas o sidecar declarado em `tauri.conf.json`. |
| Encerramento do sidecar | **PASS** | `RunEvent::Exit` invocou `child.kill()`, emitindo `TAURI_SIDECAR_KILLED_ON_EXIT`; `ps -p` confirmou ausência de processo zumbi. |
| Permissões mínimas | **PASS** | `capabilities/default.json` restrito a `core:default` e `shell:allow-spawn` apenas para `binaries/studio-sidecar`. |
| Compatibilidade Node.js + Sharp | **PASS** | Sidecar carregou `sharp 0.34.5` (`libvips 8.17.3`) e Fastify em porta loopback dinâmica. |
| Empacotamento e dependências nativas | **PASS com ressalva** | `externalBin` exige sufixo de target triple (`studio-sidecar-x86_64-unknown-linux-gnu`) e copia apenas o arquivo principal para `target/debug/studio-sidecar`; addons `.node`/`libvips` do Sharp e `node_modules` não são embutidos automaticamente em um único binário sem `bundle.resources`. |

## 3. Métricas Coletadas (`OBSERVED`)

- **Tempo de build incremental Rust (após cache de crates):** `2.35 s`
- **Tempo de boot + ready + IPC roundtrip + shutdown (`xvfb-run`):** `0.35 s`
- **Consumo de memória (RSS) do processo Tauri + WebKit2GTK:** `189.132 KB` (`~184.7 MB`) + sidecar Node (`~82–115 MB`) ≈ `~267–300 MB` combinados.

## 4. Atritos e Custos Específicos da Alternativa A

1. **Empacotamento de binários nativos (`Sharp` + `Node` + `@openai/codex`):** `externalBin` no Tauri v2 não empacota árvores `node_modules` com addons `.node` nativos; em distribuição multiplataforma, exige empacotar runtime Node + `node_modules/@img/sharp-*` via `bundle.resources` ou compilar bundle customizado.
2. **Dupla pilha de runtime:** Exige toolchain Rust/Cargo + dependências de sistema (`libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `patchelf` para AppImage no Linux) além de Node.js.
3. **Ponte de autenticação/porta:** O Rust gera ou recebe o token efêmero e a porta dinâmica do sidecar via stdout e os entrega ao frontend via IPC (`invoke`), exigindo coordenação de ciclo de vida.
