# Lacunas do Protótipo e Riscos em Produção (Etapa 3)

Este documento mapeia tudo o que o protótipo atual em memória (`src/engine/localMatchEngine.ts`, `src/engine/rules.ts`, `src/engine/taskValidator.ts`) ainda **não cobre** para operar em produção com **Chromebooks escolares**, **Wi-Fi instável** e **Supabase Free**, além de definir a ordem passo a passo recomendada para implementar a **Etapa 3** com checkpoints verificáveis.

> **Conformidade legal:** referências a `SkeldJS/Waterway` (GPL-3.0) limitam-se a conceitos arquiteturais e caminhos exatos de módulos estudados, sem cópia de código.

---

## 1. Lacunas Técnicas do `localMatchEngine.ts` vs. Produção Escolar

| Área | Como funciona hoje no protótipo (`localMatchEngine.ts`) | Lacuna em produção (Chromebooks + Wi-Fi + Supabase Free) |
| :--- | :--- | :--- |
| **Persistência e sessão** | Estado vive apenas em memória (`LocalHubState`); `uid('plr')` gera ID efêmero por chamada a `joinRoom`. | Recarregar a aba (`F5`), fechar a tampa do Chromebook ou oscilar o Wi-Fi perde o jogador e impede retornar com o mesmo papel (`role`) e progresso. |
| **Relógio e timers** | Usa `Date.now()` passado pelo cliente em `startMatch`, `attemptElimination`, `triggerSabotage`, `expireSabotageIfNeeded`, `startMeeting`, `sendMeetingChat`. | Relógios de Chromebooks podem estar dessincronizados (*clock skew*) ou ser manipulados no cliente; ninguém garante o disparo pontual de `expireSabotageIfNeeded` ou `finalizeVoting` se o cliente travar. |
| **Concorrência** | Funções puras síncronas sobre um único objeto JS em memória (`room => nextState`). | No Supabase multiusuário, até `48` alunos enviam ações paralelas: risco real de *lost updates* e condições de corrida sem lock no banco. |
| **Autoridade e sigilo** | `MatchRoomState.secrets` fica no mesmo objeto que `players` e os gabaritos estão no bundle cliente (`tasksCatalog.ts` + `taskValidator.ts`). | Um aluno com DevTools poderia ler `secrets`, pular etapas de matemática chamando a função de conclusão ou forjar o `playerId` de um colega. |
| **Ciclo de vida de host** | Não há distinção formal entre sessão do professor e sessão do aluno nas funções do engine. | Se o notebook do professor perder conexão ou reiniciar, as partidas das 4 salas precisam continuar vivas e o professor precisa retomar o controle sem nenhum aluno herdar privilégios de host. |
| **Disponibilidade do backend** | Roda 100% offline/local; não depende de nuvem. | O Supabase Free entra em **pausa automática após 7 dias de inatividade total** (ex.: recesso escolar, semana de provas ou férias), bloqueando a aula se não houver prevenção. |

---

## 2. Análise Detalhada de Riscos e Mitigações

### 2.1 Reconexão Automática e Recuperação de Sessão
- **O problema:** Em escolas públicas, alunos fecham a tampa do Chromebook ao levantar para conversar, trocam de ponto de acesso Wi-Fi ou atualizam a página por acidente.
- **Referência `SkeldJS/Waterway`:** Em `src/WaterwayServer.ts` (`pollClientReliability()`) e `src/Connection.ts` (`sentPackets`, `receivedPackets`, `disconnect()`), o servidor testa a saúde do cliente a cada `2000 ms`, reenvia pacotes confiáveis após `1500 ms` e só declara o cliente morto após `8` pacotes seguidos sem ACK (~12–16s).
- **Adaptação para nosso stack (HTTP/WebSocket + Supabase):**
  1. **Identidade persistente:** usar **Supabase Anonymous Auth** (`auth.uid()`) ou token de sessão assinado salvo em `sessionStorage`/`localStorage` vinculado à tabela `players (room_id, auth_user_id)`.
  2. **Janela de tolerância (*grace period*):** quando `Presence` detectar saída de um aluno durante `playing` ou `meeting_*`, **não** removê-lo nem transformá-lo em fantasma imediatamente. Marcar apenas `connection_status = 'reconnecting'` na UI; se o aluno reconectar antes do fim da partida (ou em até `45–60s` para fins de presença), reidrata o estado via RPC `fetch_room_snapshot` mantendo seu `role`, `sectorId`, `completedTaskIds` e voto pendente.
  3. **Recuperação por `visibilitychange` e `online`:** ao o Chromebook sair da suspensão ou voltar à aba, disparar ressincronização imediata (`fetch_room_snapshot`) em vez de depender só de eventos perdidos durante a queda do WebSocket.

### 2.2 Timers Autoritativos no Servidor e Relógio Único
- **O problema:** Hoje, `immunityEndsAt`, `activeSabotage.expiresAt`, `discussionEndsAt` e `votingEndsAt` dependem de `Date.now()` local e de chamadas manuais a `expireSabotageIfNeeded`, `advanceMeetingToVoting` e `finalizeVoting`.
- **Mitigação obrigatória:**
  1. **Fonte única de tempo:** toda RPC no Postgres calcula prazos com `now()` (UTC do servidor) e retorna `server_now` no snapshot/handshake para o cliente computar `clockOffset = serverNow - Date.now()`.
  2. **Transições guiadas por deadline (idempotentes):**
     - Ao atingir `expiresAt` (sabotagem) ou `discussionEndsAt`/`votingEndsAt` (reunião), os clientes conectados (ou o cliente do professor) chamam uma RPC idempotente `tick_room_phase(room_id)` — porém o Postgres **só aplica a transição se `now() >= deadline`**, sob lock `FOR UPDATE`, garantindo que 12 alunos chamando ao mesmo tempo resulte em **exatamente 1 transição**.
     - Adicionalmente, toda RPC de ação (`move_sector`, `submit_task`, `cast_vote`, `attempt_elimination`) verifica antes se já existe sabotagem expirada ou fase vencida para evitar ações tardias após o tempo esgotado.

### 2.3 Condições de Corrida (*Race Conditions*) Críticas
O protótipo assíncrono em rede estará sujeito a colisões simultâneas que não acontecem em chamadas síncronas locais:

1. **Eliminação vs. Movimentação / Botão de Emergência:** o Impostor clica em eliminar no instante em que a vítima sai do setor ou outro tripulante inicia uma reunião.
   - *Correção:* a RPC `attempt_elimination` executa `SELECT ... FROM rooms WHERE id = $1 FOR UPDATE`, revalida `phase = 'playing'`, `imp.sector_id = target.sector_id`, `now() >= immunity_ends_at` e `last_kill_at` dentro da mesma transação.
2. **Duplo reporte de corpo / duplo desarme de sabotagem:** dois tripulantes clicam no mesmo corpo ou resolvem a sabotagem ao mesmo tempo.
   - *Correção:* `DELETE ... RETURNING` / `UPDATE ... WHERE resolved = false` dentro da transação com lock da sala garante que apenas o primeiro vença e o segundo receba retorno amigável sem duplicar reuniões ou logs.
3. **Votos simultâneos e apuração duplicada:** o último aluno vota no mesmo milissegundo em que o timer de votação expira, disparando `finalizeVoting` duas vezes.
   - *Correção:* `UNIQUE (meeting_id, voter_id)` na tabela de votos + transição de fase atômica `UPDATE rooms SET phase = 'ejection' WHERE id = $1 AND phase = 'meeting_voting'`.
4. **Atualização concorrente da Barra de Tasks (`creditedPlayerTasks`):** 4 tripulantes concluem tasks no mesmo segundo.
   - *Correção:* registrar conclusões em tabela normalizada `player_completed_tasks (room_id, player_id, task_id)` com `PRIMARY KEY (room_id, player_id, task_id)` e recalcular `completed_task_blocks` dentro da transação sob lock da sala, evitando perda de contagem por sobrescrita de array JSON.

### 2.4 Pausa Automática após 7 Dias de Inatividade (Supabase Free)
- **O risco:** Durante férias escolares, recessos ou semanas sem uso do jogo, o Supabase Free pausa automaticamente o projeto após `7 dias` sem atividade. Na manhã da aula, o professor encontra erro `503` / projeto pausado (a restauração manual no painel pode levar vários minutos).
- **Mitigações:**
  1. **Keep-alive automatizado:** configurar um job agendado externo leve (implementado: GitHub Actions `cron` ~6×/semana, com Auth + RPC `keepalive_ping` + leitura REST) executando uma consulta mínima de leitura (`GET /rest/v1/healthcheck?select=id&limit=1`) com a chave pública `anon` (sem expor dados nem chave administrativa secreta).
  2. **Indicador pré-aula no Painel do Professor:** exibir status da conexão com o backend ("Online" vs. "Despertando/Indisponível") já ao abrir a tela inicial antes dos alunos entrarem.
  3. **Fallback preservado:** manter `localMatchEngine.ts` intacto para demonstração/Telão guiado caso a internet da escola caia por completo no dia da aula.

### 2.5 Desconexão do Professor / Host
- **Diferença crítica em relação a `SkeldJS/Waterway`:**
  - Em `SkeldJS/Waterway` (`src/Room.ts` — `handleRemoteLeave()` — e `src/api/events/room/SelectHost.ts`), quando o host da sala desconecta, o servidor elege automaticamente o próximo jogador conectado (`connections.values()[0]`) como novo host ou *acting host*.
  - **Em sala de aula, isso é inaceitável:** um aluno jamais pode herdar privilégios de professor (ver `player_secrets`, encerrar salas, alterar `RoomConfig` ou acessar o Telão com os relatórios diagnósticos de erro da turma).
- **Mitigação:**
  - Adotar autoridade 100% no servidor (equivalente conceitual ao `SpecialClientId.ServerAuthority` de `src/Room.ts`, porém implementada em RPCs PostgreSQL `SECURITY DEFINER`).
  - As partidas dos alunos **não dependem** de o navegador do professor permanecer online: se o notebook do professor cair ou fechar, as 4 salas continuam executando normalmente no Postgres.
  - O professor autentica-se via conta/PIN docente (`teacher_user_id` na tabela de hubs/salas) e, ao reconectar de qualquer navegador, recupera imediatamente o Telão agregado e os controles das 4 salas.

### 2.6 Proteção contra Spam, Abuso e Manipulação
Considerando alunos curiosos explorando o navegador do Chromebook:
- **Falsificação de identidade (`playerId`):** nunca aceitar `playerId` arbitrário vindo do cliente; toda RPC deve inferir o jogador via `auth.uid()` na tabela `players`.
- **Bypass de gabarito (`completeTask` direto):** o protótipo recebe apenas `(playerId, taskId)` em `completeTask`. Em produção, a RPC `submit_task_step` deve validar a resposta matemática submetida contra o gabarito armazenado no banco (fora do bundle JS ou em tabela protegida sem `SELECT` público para `crewmate`/`impostor`), evitando que alunos concluam tasks via console sem resolver a Regra de Três / Teorema de Tales.
- **Salto de setores e cooldowns:** manter no Postgres as travas já existentes em `localMatchEngine.ts` (`areSectorsAdjacent`, `INITIAL_KILL_IMMUNITY_MS = 20_000`, `killCooldownSeconds`, `sabotageCooldownSeconds`, `CHAT_RATE_LIMIT_MS = 3_000`, `emergencyCallsUsed < 1`), mais limite de comprimento de texto (`180` chars) e *rate limit* para movimentação (`~600 ms` por jogador).
- **Flood no lobby / entrada em sala alheia:** código de sala (`SKD-XXXX`) gerado com aleatoriedade criptográfica no servidor (`gen_random_bytes`), trava rígida de `MAX_PLAYERS_HARD = 15` no banco e `UNIQUE (room_id, lower(name))`.

### 2.7 Especificidades de Chromebooks Escolares e Wi-Fi Instável
- **Throttling de abas em segundo plano:** o Chrome reduz timers (`setInterval`/`setTimeout`) para `1x/min` quando a aba perde foco. Por isso, todo timer visual deve calcular `Math.max(0, endsAt - (Date.now() + clockOffset))` em vez de decrementar contadores `secs -= 1`.
- **NAT escolar único (todos os 49 dispositivos no mesmo IP público):** jamais configurar bloqueio agressivo por IP único para os alunos; aplicar rate-limiting por `auth.uid()` / `player_id` no Postgres.
- **Pacotes perdidos / fila offline acidental:** desabilitar botões de ação crítica enquanto a requisição RPC está em voo (*in-flight lock* + timeout curto de 5s) e usar *idempotency key* (UUID por ação) nas RPCs de criação/voto/task para evitar duplicidade caso o aluno clique 3 vezes durante um engasgo do Wi-Fi.

---

## 3. Ordem Sugerida Passo a Passo para Implementar a Etapa 3

```mermaid
flowchart LR
    P1["3.1 Schema e RLS"] --> P2["3.2 Auth e Sessao"]
    P2 --> P3["3.3 RPCs com Locks"]
    P3 --> P4["3.4 Realtime e Telao"]
    P4 --> P5["3.5 Reconexao e Clock"]
    P5 --> P6["3.6 Anti-cheat e Gabaritos"]
    P6 --> P7["3.7 Carga 49 Clientes"]
```

### Passo 3.1 — Schema Relacional, Tabela de Segredos e Políticas RLS
- **Escopo:** criar migrações SQL com `hubs`, `rooms` (até 4 por hub), `players`, `player_secrets`, `player_completed_tasks`, `task_attempt_logs`, `bodies`, `sabotages`, `meetings`, `meeting_votes`, `meeting_messages` e `healthcheck`. Habilitar RLS em **todas** as tabelas.
- **Checkpoint verificável:**
  - `SELECT` autenticado como aluno em `player_secrets` retorna `0` linhas de outros jogadores e bloqueia escrita direta (`INSERT`/`UPDATE`/`DELETE`) em todas as tabelas de jogo;
  - `vitest` dos testes locais existentes continua 100% verde (motor local preservado para testes unitários/fallback).

### Passo 3.2 — Autenticação Anônima, Vinculação de Professor e Sessão Persistente
- **Escopo:** habilitar Anonymous Sign-In no Supabase para alunos e Auth (e-mail/PIN) para o professor; salvar vínculo `(room_id, player_id, auth_uid)` e implementar `fetch_room_snapshot()` que filtra segredos conforme papel (`crewmate` vê só o próprio papel; `impostor` vê colegas impostores; professor vê resumo pedagógico).
- **Checkpoint verificável:**
  - Abrir 2 abas (aluno e professor), recarregar a página (`F5`) no meio de uma partida simulada e confirmar que o aluno retorna exatamente ao mesmo setor, papel e tarefas concluídas sem duplicar jogador no lobby.

### Passo 3.3 — RPCs Autoritativas `SECURITY DEFINER`, Locks e Idempotência
- **Escopo:** portar as regras de `src/engine/localMatchEngine.ts` e `src/engine/rules.ts` para RPCs SQL (`create_room`, `join_room`, `start_match`, `move_sector`, `attempt_elimination`, `trigger_sabotage`, `resolve_sabotage`, `call_meeting`, `cast_vote`, `finalize_voting`, `tick_room_phase`, `submit_task_batch`) usando `SELECT ... FOR UPDATE` na linha da sala, `now()` do Postgres e chaves de idempotência.
- **Checkpoint verificável:**
  - Teste automatizado disparando 2 chamadas simultâneas (`Promise.all`) para `cast_vote` do mesmo jogador, 2 `resolve_sabotage` concorrentes e `attempt_elimination` simultâneo a `call_meeting`: o banco aceita apenas o estado consistente sem erro de integridade ou dupla ejeção.

### Passo 3.4 — Realtime Seletivo (`Broadcast` + `postgres_changes`) e Canal Único do Telão
- **Escopo:** ativar publicação Realtime **apenas** nas tabelas/colunas públicas críticas (`rooms`, `bodies`, `sabotages`, `meetings`), nunca em `player_secrets` ou `task_attempt_logs`. Implementar `Broadcast` (`self: false`) para movimentação discreta, chat (respeitando `CHAT_RATE_LIMIT_MS`) e indicador "já votou", além de `Presence` enxuto (`{ playerId, onlineAt }`) e canal agregado único `telao:{hubId}` para o professor.
- **Checkpoint verificável:**
  - Inspecionar frames WebSocket no DevTools durante 1 partida simulada de 12 jogadores: confirmar zero mensagens Realtime por tecla digitada em tasks, zero vazamento de `role` no payload Realtime e média `< 450` publicações por sala/partida.

### Passo 3.5 — Cliente de Reconexão, *Clock Offset*, Debounce e Keep-Alive Free Tier
- **Escopo:** criar adaptador de rede no frontend (mantendo `localMatchEngine.ts` como modo offline/demo), calcular `clockOffset` no handshake, escutar eventos `visibilitychange` e `online` para ressincronização automática, aplicar debounce de `600 ms` em movimentos, enviar `TaskAttemptLog` em lote e configurar workflow cron (hoje ~6×/semana) consultando `healthcheck` para impedir a pausa de 7 dias do Supabase Free.
- **Checkpoint verificável:**
  - Simular modo offline por 15s no DevTools durante `playing` e restaurar rede: o cliente exibe aviso transitório de reconexão e ressincroniza fase/timers sem erro de estado; workflow de keep-alive executa com HTTP `200`.

### Passo 3.6 — Validação de Gabaritos Server-Side e Endurecimento Anti-Cheat
- **Escopo:** mover a validação definitiva das respostas das tasks e sabotagens para tabela/RPC protegida no Postgres (mantendo feedback instantâneo de UI onde não comprometer o gabarito, ou validando etapas na RPC), adicionar *rate limit* por `auth.uid()` para movimentos/chat e auditoria de entrada em salas (`SKD-XXXX` + `MAX_PLAYERS_HARD = 15`).
- **Checkpoint verificável:**
  - Tentar chamar a RPC de conclusão de task via `curl`/console enviando `taskId` sem resposta válida ou `sectorId` não adjacente: todas as chamadas adulteradas falham com erro explícito e não incrementam `completed_task_blocks`.

### Passo 3.7 — Teste de Carga e Caos Escolar (49 Conexões)
- **Escopo:** script de simulação com `4` salas × `12` bots + `1` cliente Telão (`49` WebSockets simultâneos) executando uma aula simulada de 50 min (2 rodadas completas), incluindo desconexões aleatórias de 10% dos bots e queda/retorno do cliente do professor.
- **Checkpoint verificável:**
  - `0` falhas de estado inconsistente nas 4 salas;
  - Picos abaixo de `100 msg/s` e consumo total da aula abaixo de `~45.000` entregas Realtime (confirmando folga dentro do limite mensal de `2.000.000` do Supabase Free);
  - Reconexão limpa do Telão do professor retomando placares e logs pedagógicos das 4 salas.
