# Roteiro Geral — Operação Nave Skeld (Among Us Educacional)

**Total de etapas do projeto:** **6 etapas** (Etapas 1, 2, 2.5, 3, 4 e 5).

| Etapa | Escopo Principal | Status | O que falta / Pendência |
| :--- | :--- | :---: | :--- |
| **Etapa 1 — Análise e Planejamento** | Análise da sequência didática (Proporção, Regra de Três, Tales), regras 7–12 jogadores, escolha GitHub Pages + Supabase Free, pesquisa de referência (Impostor/SkeldJS/Waterway). | **Concluída** | Nenhuma pendência. |
| **Etapa 2 — Protótipo Funcional** | Motor local (`rules.ts`, `taskValidator.ts`, `localMatchEngine.ts`), 4 salas independentes, Painel 2×2, diagramas SVG Tales/Sombras, votação, modo Disfarce e Fantasma. | **Concluída** | Nenhuma pendência. |
| **Etapa 2.5 — Identidade Visual** | Tema Neon + Cartoon (sem tokens do VIS), assets WebP/SVG otimizados em `public/assets/`, botão `"Sem movimento"`, responsividade `1280×800` e `390×844`. | **Concluída** | Nenhuma pendência. |
| **Etapa 3 — Backend Supabase Free, RLS e Deploy** | Schema `0001`–`0004` + canais privados RLS (`room:*`, `room:*:sector:*`, `telao:*`), RPCs transacionais, validação server-side passo a passo, auth professor+MFA, auth anônima + backoff `429`, keep-alive 3 dias, GitHub Pages deploy e PGlite local real. | **Implementada e verificada localmente (PGlite/Vitest/Build)** | Execução dos 2 bundles SQL no projeto Supabase real do professor, `verify:rls` ao vivo e secrets no GitHub. |
| **Etapa 4 — Painel do Professor, Telão, Diagnóstico e Modo Andar 2D** | Painel agregado do Telão (4 salas, barras, reconexões, relatório pedagógico), tela `/diagnostico`, tela amigável sem Supabase em produção, entrada escalonada em ondas, Modo Andar 2D + áudio + micro-animações. | **Implementada (Vitest/build OK); verificação visual P1/P2 pendente no browser** | Subagente de browser atingiu limite `429`; validar Telão, `/diagnostico` e Modo Andar visualmente antes da aula e com Supabase ativo. |
| **Etapa 5 — Testes Finais em Turma e Operação Real** | Simulação `49` conexões contra o projeto real (`npm run test:load`), piloto em sala com Chromebooks (7–12/equipe), validação do keep-alive e plano B de restauração. | **Pendente (depende do projeto real do professor)** | Configurar projeto Supabase + rodar `verify:rls` + aula piloto real. |
