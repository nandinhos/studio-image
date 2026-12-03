# W01 — Environment Discovery (`OBSERVED`)

Data da verificação: `2026-12-03`  
Workspace: `/home/gacpac/projects/studio-image`

## 1. Sistema Operacional e Hardware/Runtime

| Componente | Valor Observado | Fonte / Comando |
|---|---|---|
| SO / Kernel | `Linux GACATI-02 6.18.58.1-microsoft-standard-WSL2 #1 SMP PREEMPT_DYNAMIC` (`x86_64`) | `uname -a` |
| Distribuição | `Ubuntu 24.04.1 LTS (Noble Numbat)` | `/etc/os-release` |
| Display Server | `DISPLAY=:0`, `WAYLAND_DISPLAY=wayland-0` (WSLg ativo), `xvfb-run` e `xdpyinfo` disponíveis | `printenv` / `which` |
| Espaço em disco | `771.8 GiB` livres | `codex doctor --summary` |

## 2. Toolchains e Ferramentas Principais

| Ferramenta | Versão Observada | Caminho / Status |
|---|---|---|
| Node.js | `v24.22.2` (inclui `node:sqlite` nativo embutido) | `/home/gacpac/.nvm/versions/node/v24.22.2/bin/node` |
| npm | `11.19.1` | `/home/gacpac/.nvm/versions/node/v24.22.2/bin/npm` |
| pnpm | Não instalado | `command not found` |
| Codex CLI | `codex-cli 0.170.0` (atualização `0.173.0` disponível; `@openai/codex-sdk` `0.173.0` no npm) | `/home/gacpac/.nvm/versions/node/v24.22.2/bin/codex` |
| Rust (`rustc`) | `1.96.0 (ac68faa20 2026-05-25)` | `/home/gacpac/.cargo/bin/rustc` |
| Cargo | `1.96.0 (30a34c682 2026-05-25)` | `/home/gacpac/.cargo/bin/cargo` |
| `cargo-tauri` (global) | Não instalado globalmente; `@tauri-apps/cli ^2.5.0` disponível via npm local | `cargo tauri --version` |

## 3. Dependências Nativas para Tauri v2, SQLite e Sharp

| Biblioteca / Pacote | Versão Observada | Finalidade |
|---|---|---|
| `webkit2gtk-4.1` (`libwebkit2gtk-4.1-dev`) | `2.52.6` (`2.52.6-0ubuntu0.24.04.1`) | WebView Tauri v2 no Linux |
| `gtk+-3.0` (`libgtk-3-dev`) | `3.24.41` (`3.24.41-4ubuntu1.3`) | Janelas GTK3 Tauri v2 |
| `librsvg-2.0` | `2.58.0` | Renderização SVG GTK |
| `openssl` | `3.0.13` | TLS / criptografia Rust |
| `sqlite3` (`libsqlite3-dev`) | `3.45.1` (`3.45.1-1ubuntu2.8`) | Banco local SQLite |
| `libayatana-appindicator3-dev` | `0.5.93-1build3` | Tray / indicadores Tauri |
| `build-essential` | `12.10ubuntu1` | Compilação nativa C/C++ |
| `patchelf` | Não instalado | Manipulação de RPATH em AppImage/binários Linux |
| `sharp` (npm) | `0.34.5` (`libvips 8.17.3`, `pango 1.57.0`, `cairo 1.18.4`, `librsvg 2.61.2`, `mozjpeg`, `webp`, `heif`) | Carregado via prebuilds `@img/sharp-linux-x64` sem compilação local |

## 4. Observações Críticas do Ambiente

1. **Node.js `v24.22.2` com `node:sqlite`**: O runtime já traz `DatabaseSync` nativo na stdlib, eliminando a necessidade de addons C++ externos como `better-sqlite3` no backend Node.js (reduzindo atrito de empacotamento).
2. **`npm 11.19.1` e `allowScripts`**: Durante `npm install`, o npm emitiu aviso de `install-scripts` para `sharp@0.34.5`, porém a biblioteca carregou integralmente usando os binários pré-compilados opcionais (`@img/sharp-linux-x64`).
3. **`patchelf` ausente**: Para empacotamento AppImage do Tauri v2 em Linux, seria necessário instalar `patchelf`; para execução em desenvolvimento (`cargo build` / `cargo run`) e binário nativo Linux ELF, as dependências GTK/WebKit2GTK já estão completas.
