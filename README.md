# Nando Image Studio — Research & Feasibility Gate

Área de pesquisa segregada, provas de conceito descartáveis e evidências auditáveis para validação de viabilidade técnica e arquitetural do **Nando Image Studio** (ferramenta pessoal, local-first, single-user, não comercial, provider-agnostic, usando contas individuais dos usuários).

> **Status do Gate:** Pesquisa e validação empírica concluídas. Nenhuma implementação do produto final foi iniciada; aguardando ratificação humana.

## Estrutura do Repositório de Pesquisa

- [research/environment.md](./research/environment.md) — Descoberta de ambiente, toolchains e dependências nativas (**W01**).
- [research/official-sources.md](./research/official-sources.md) — Fontes oficiais consultadas (documentação, schemas, CLI, SDK).
- [research/authentication-feasibility.md](./research/authentication-feasibility.md) — Autenticação ChatGPT individual via Codex CLI/App Server vs Sign in with ChatGPT (**W02**).
- [research/codex-image-feasibility.md](./research/codex-image-feasibility.md) — Geração nativa, edição multimodal, SDK TypeScript e App Server (**W03, W04, W05, W06**).
- [research/architecture-a-tauri.md](./research/architecture-a-tauri.md) — Avaliação da Alternativa A (Tauri v2 + Node.js Sidecar) (**W08**).
- [research/architecture-b-node.md](./research/architecture-b-node.md) — Avaliação da Alternativa B (Node.js LTS + Fastify + Loopback) (**W07, W09**).
- [research/architecture-comparison.md](./research/architecture-comparison.md) — Convergência arquitetural, reuso estimado e contratos de desacoplamento (**W10**).
- [research/test-matrix.md](./research/test-matrix.md) — Matriz consolidada de testes (`PASS` / `FAIL` / `BLOCKED` / `NOT TESTED`) e métricas.
- [research/security-assessment.md](./research/security-assessment.md) — Avaliação de segurança, isolamento, sandbox, MIME/hash e loopback.
- [research/final-report.md](./research/final-report.md) — Relatório final do Gate respondendo às 8 perguntas decisórias.
- [research/implementation-plan-macro.md](./research/implementation-plan-macro.md) — Plano macro por Phases (0–5) e Contrato de Execução para loop iterativo.
- [poc/node-local/](./poc/node-local/) — Prova de conceito descartável do adapter Node.js + Fastify + Sharp + Codex SDK/App Server (**W05, W06, W07, W09**).
- [poc/tauri-sidecar/](./poc/tauri-sidecar/) — Prova de conceito descartável do shell Tauri v2 + Node.js Sidecar (**W08**).
- [evidence/](./evidence/) — Logs, eventos JSONL, schemas extraídos, scripts de verificação e imagens sintéticas/geradas (sanitizados, sem credenciais ou PII).
