# Ciclo de Vida da Partida — Estados, Transições e Sincronização

Este documento descreve a máquina de estados completa da partida no projeto **Missão Skeld (Proporcionalidade)**, o fluxo de sincronização de rede na stack **React + Supabase (RPC / Postgres / RLS / Realtime)** e a comparação detalhada entre a referência autoritativa (`Impostor/Impostor`) e o protótipo atual em [`src/engine/localMatchEngine.ts`](file:///Users/acs/Documents/Among%20Us/src/engine/localMatchEngine.ts).

---

## 1. Diagrama de Estados da Partida (`stateDiagram-v2`)

Todos os estados correspondem exatamente ao tipo `MatchPhase` definido em [`src/types/game.ts`](file:///Users/acs/Documents/Among%20Us/src/types/game.ts#L20-L27).

```mermaid
stateDiagram-v2
    [*] --> lobby : "createRoom (Sala criada)"

    state "Lobby (lobby)" as lobby
    state "Revelação de Papel (role_reveal)" as role_reveal
    state "Exploração Ativa (playing)" as playing
    state "Reunião — Discussão (meeting_discussion)" as meeting_discussion
    state "Reunião — Votação (meeting_voting)" as meeting_voting
    state "Ejeção (ejection)" as ejection
    state "Fim de Jogo (ended)" as ended

    lobby --> lobby : "joinRoom / updateRoomConfig"
    lobby --> role_reveal : "startMatch (min 4 jogadores)"

    role_reveal --> playing : "finishRoleReveal (timer ~5s)"

    playing --> playing : "movePlayerToSector / completeTask / triggerSabotage / resolveSabotage"
    playing --> meeting_discussion : "startMeeting (reporte de corpo ou botão na cafeteria)"
    playing --> ended : "completeTask (barra 100%) / attemptElimination (imp >= crew) / expireSabotageIfNeeded"

    meeting_discussion --> meeting_discussion : "sendMeetingChat (se chat habilitado)"
    meeting_discussion --> meeting_voting : "advanceMeetingToVoting (fim do timer de discussão)"

    meeting_voting --> meeting_voting : "castVote / sendMeetingChat"
    meeting_voting --> ejection : "finalizeVoting (timer expirado ou todos vivos votaram)"

    ejection --> playing : "resumeAfterEjection (partida continua)"
    ejection --> ended : "resumeAfterEjection (0 impostores ou imp >= crew)"

    ended --> lobby : "resetRoomToLobby (nova rodada)"
    ended --> [*] : "Encerramento / exclusão da sala"
```

---

## 2. Diagrama de Sequência da Sincronização de Rede (Modelo Alvo Supabase)

O modelo alvo substitui o estado local em memória (`LocalHubState`) por comandos transacionais em RPCs `SECURITY DEFINER`, isolamento por RLS e entrega seletiva via Supabase Realtime.

```mermaid
sequenceDiagram
    autonumber
    actor Aluno as "Cliente React (Aluno)"
    actor Prof as "Cliente React (Professor / Telão)"
    participant RT as "Supabase Realtime (Presence / Broadcast / Changes)"
    participant RPC as "RPC Supabase (SECURITY DEFINER)"
    participant DB as "PostgreSQL + RLS"

    Note over Aluno,Prof: Conexão inicial e Presence enxuto por sala
    Aluno->>RT: Subscribe canal sala + Presence (player_id, status_online)
    Prof->>RT: Subscribe canal agregado (ate 4 salas, sem segredos no Telão)

    Note over Aluno,DB: Exemplo 1 — Ação discreta de jogo (mover setor ou eliminar)
    Aluno->>RPC: invoke rpc_move_sector / rpc_attempt_elimination
    RPC->>DB: SELECT sala e player_secrets FOR UPDATE
    DB-->>RPC: Estado atual + papel + cooldowns + relógio now()
    alt Validação falhou (fase errada, setor não adjacente, cooldown ou morto)
        RPC-->>Aluno: Erro tipado (nenhuma mutação gravada)
    else Validação aprovada
        RPC->>DB: UPDATE players / bodies + INSERT match_events
        DB-->>RT: postgres_changes (apenas tabelas públicas permitidas por RLS)
        RPC-->>Aluno: OK + snapshot atualizado
        RT-->>Aluno: Evento público (sem vazar player_secrets)
        RT-->>Prof: Atualização do painel / log de eventos
    end

    Note over Aluno,DB: Exemplo 2 — Tarefa matemática com gabarito protegido
    Aluno->>RPC: invoke rpc_submit_task_step (task_id, respostas do aluno)
    RPC->>DB: Consulta gabarito privado no banco + player_secrets
    RPC->>DB: INSERT task_attempt_logs (para diagnóstico do professor)
    alt Tripulante acertou e concluiu todas as etapas
        RPC->>DB: Atualiza completedTaskBlocks e avalia checkVictory
    else Impostor em disfarce
        RPC->>DB: Registra apenas fakeTaskIds (não altera barra real)
    end
    RPC-->>Aluno: Feedback pedagógico (sem enviar gabarito completo)
    DB-->>RT: postgres_changes (barra de tasks / evento)

    Note over Aluno,DB: Exemplo 3 — Reunião e Votação com timer autoritativo
    Aluno->>RPC: invoke rpc_cast_vote (target_id ou skip)
    RPC->>DB: Valida phase = meeting_voting e status = alive
    RPC->>DB: Upsert voto; verifica se todos vivos votaram
    opt Todos votaram ou voting_ends_at expirou
        RPC->>DB: Apura votos (tallyVotes), atualiza status ejected e checa vitória
        DB-->>RT: postgres_changes (phase = ejection / ended)
    end
```

---

## 3. Análise Detalhada por Estado e Transição

### 3.1. `lobby` (Sala de Espera e Configuração)
- **Quem dispara:** Professor/Host cria a sala (`createRoom`), altera configurações (`updateRoomConfig`) e inicia a partida (`startMatch`); alunos entram com código `SKD-XXXX` (`joinRoom`).
- **O que o servidor valida:**
  - *Referência `Impostor`:* `GameManager.cs` / `Game.Incoming.cs` (`AddClientSafeAsync`) verifica limite de salas/jogadores, versão compatível, se a partida ainda está em `GameStates.NotStarted`, se a cor já está em uso (`HandleSetColor` em `InnerPlayerControl.cs`) e se o nome respeita limites e unicidade. Somente o host altera opções (`Game.Api.cs` / `ValidateHost`).
  - *Nosso servidor alvo:* máximo de `4` salas (`MAX_ROOMS`), mínimo `4` e máximo `15` jogadores (`MIN_PLAYERS_HARD` / `MAX_PLAYERS_HARD` em `rules.ts`), unicidade de nome e cor na sala, `impostorCount` compatível com a invariante `crewmates >= 2 * impostors + 1` (`getAllowedImpostorCounts`).
- **Comparação com `localMatchEngine.ts`:**
  - `createRoom` (linhas 98–164), `joinRoom` (186–259), `populateDemoPlayers` (261–278) e `updateRoomConfig` (280–306) já implementam essas travas de forma pura.
- **Lacunas encontradas:**
  - Não há remoção voluntária ou por timeout de jogador no lobby (`leaveRoom`), nem bloqueio de criação/edição exclusiva pelo papel do professor (em `localMatchEngine.ts` qualquer chamada de UI pode invocar `updateRoomConfig`).
  - Códigos gerados com `Math.random()` sem garantia de unicidade distribuída no banco (no Postgres, usar constraint `UNIQUE (code)`).

### 3.2. `lobby` → `role_reveal` (Início da Partida e Sorteio de Papéis)
- **Quem dispara:** Professor aciona `startMatch`.
- **O que o servidor valida:**
  - *Referência `Impostor`:* `Game.Incoming.cs` (`HandleStartGame`) muda `GameState` para `Starting`, aguarda todos os jogadores receberem `Rpc44SetRole` (`InnerPlayerControl.cs` linha 404) e só então `Game.StartedAsync()` coloca todos nos spawns iniciais e muda para `Started`.
  - *Nosso servidor alvo:* verifica `phase === 'lobby'`, `players.length >= 4`, sorteia impostores no servidor (`ORDER BY random()` ou CSPRNG), grava os papéis exclusivamente em `player_secrets` (nunca exposto no payload público da sala), inicializa `immunityEndsAt = now() + 20s` (`INITIAL_KILL_IMMUNITY_MS`), posiciona todos na `cafeteria` e grava `role_reveal_ends_at`.
- **Comparação com `localMatchEngine.ts`:**
  - `startMatch` (linhas 317–388) sorteia os papéis, reseta todos os jogadores para `cafeteria` e `alive`, define `phase: 'role_reveal'` e `immunityEndsAt = now + 20_000`.
- **Lacunas encontradas:**
  - `secrets` é retornado dentro do próprio `MatchRoomState` (`src/types/game.ts#L270`). No protótipo local isso é intencional para espelhar a separação futura, mas em rede `secrets` deve ser estritamente substituído por leitura individual via RLS.
  - Falta timestamp autoritativo `roleRevealEndsAt` no estado da sala para sincronizar o fim da revelação entre dispositivos com relógios diferentes.

### 3.3. `role_reveal` → `playing` (Início da Exploração)
- **Quem dispara:** Timer automático (~4–5s após início) ou confirmação do servidor/professor.
- **O que o servidor valida:** apenas permite transição se `phase === 'role_reveal'` (e, no modelo em rede, se `now() >= role_reveal_ends_at` ou se o professor forçou avanço).
- **Comparação com `localMatchEngine.ts`:**
  - `finishRoleReveal` (linhas 390–396) apenas verifica `room.phase === 'role_reveal'` e muda para `'playing'`.
- **Lacunas encontradas:**
  - Sem timestamp `roleRevealEndsAt` no servidor, cada cliente no navegador pode disparar `finishRoleReveal` em momentos ligeiramente distintos se não houver coordenação central.

### 3.4. `playing` (Exploração, Movimento Discreto, Tarefas, Eliminação e Sabotagens)
Durante `playing`, ocorrem quatro fluxos paralelos autoritativos:

1. **Movimentação no grafo de 9 setores (`movePlayerToSector`):**
   - *Impostor:* valida velocidade/posição contínua apenas via plugins ou confia no cliente via `InnerCustomNetworkTransform`.
   - *Nosso modelo / `localMatchEngine.ts` (398–428):* valida `phase === 'playing'`, `player.status !== 'ejected'` (fantasmas continuam podendo se mover entre setores para terminar tasks!) e `areSectorsAdjacent(player.sectorId, targetSector)`.
   - *Lacuna:* no modelo em rede, falta verificar se o jogador não está preso em cooldown de movimentação anti-spam ou desconectado.

2. **Execução e entrega de tarefas (`recordTaskAttempt` / `completeTask`):**
   - *Impostor:* `InnerPlayerControl.HandleCompleteTask` valida que o `taskIndex` pertence ao `InnerPlayerInfo.Tasks` do jogador e dispara `PlayerCompletedTaskEvent`, mas não valida o conteúdo matemático/puzzle no servidor.
   - *Nosso modelo / `localMatchEngine.ts` (430–567):* valida `phase === 'playing'`, tarefa dentro de `assignedTaskIds` e presença no setor (`player.sectorId === task.sectorId`). Registra tentativas corretas/incorretas em `attemptLogs`. Se for impostor (`secret.role === 'impostor'`), atualiza apenas `fakeTaskIds` e **nunca** incrementa `completedTaskBlocks`. Para tripulantes, calcula blocos proporcionais e avalia `checkVictory`.
   - *Lacunas:*
     - `completeTask` no protótipo recebe apenas `(playerId, taskId)` e assume que o componente React já validou o gabarito (`taskValidator.ts`). Em produção, **a RPC precisa validar as respostas enviadas pelo aluno no servidor** para impedir chamada direta da RPC via console.
     - `recordTaskAttempt` grava `asImpostorDisguise: secret.role === 'impostor'` no `TaskAttemptLog`. Se `attemptLogs` for sincronizado para todos os clientes durante a partida, vaza quem é impostor! Em produção, essa coluna só pode ser visível ao professor ou após `phase === 'ended'`.
     - Fantasmas desconectados (que fecharam a aba e não voltaram) continuam contando no denominador `crewmateIds.length * assignedTaskIds.length`, o que pode travar a vitória por tasks em 100% — requer política de reajuste ou exclusão de desconectados persistentes.

3. **Eliminação (`attemptElimination`):**
   - *Impostor:* fluxo em 2 passos `HandleCheckMurder` → `ValidateMurderPlayer` → `ForceMurderPlayerAsync` (`InnerPlayerControl.cs` e `.Api.cs`), checando `IsImpostor`, `!IsDead`, alvo `!IsImpostor` e `!IsDead`, e `PlayerInfo.CanMurder` contra `LastMurder`.
   - *Nosso modelo / `localMatchEngine.ts` (569–655):* valida `phase === 'playing'`, atacante `impostor` e `alive`, alvo `crewmate` e `alive`, mesmo setor (`imp.sectorId === target.sectorId`), expiração de `immunityEndsAt` (20s) e `killCooldownSeconds`, muda o alvo para `'ghost'`, cria `BodyAlert` e avalia `checkVictory` (`aliveImpostors >= aliveCrewmates`).
   - *Lacunas:*
     - Sem lock transacional (`FOR UPDATE`) no banco, dois cliques rápidos ou dois impostores no mesmo setor podem eliminar o mesmo alvo simultaneamente ou duplicar corpos.
     - O evento público gerado (`"Um alerta foi disparado perto de um setor..."`) é vago no log, mas `bodies` carrega `sectorId`, `victimName` e `victimSuitColorId`; no cliente, corpos só devem ser exibidos se o jogador estiver no mesmo setor (ou para fantasmas/Telão conforme regra pedagógica), exigindo filtro ou visão adequada.

4. **Sabotagens críticas (`triggerSabotage` / `resolveSabotage` / `expireSabotageIfNeeded`):**
   - *Impostor:* sistemas em `InnerShipStatus` (`ReactorSystemType`, `LifeSuppSystemType`, `SwitchSystem`, `HudOverrideSystemType`) gerenciam contagem regressiva de crises e exigem interação nos locais definidos.
   - *Nosso modelo / `localMatchEngine.ts` (657–770):* impede duas sabotagens simultâneas, exige impostor vivo e `sabotageCooldownSeconds`, cria `activeSabotage` com `expiresAt = now + durationSeconds * 1000`. O reparo (`resolveSabotage`) exige jogador `alive` no mesmo setor (`player.sectorId === room.activeSabotage.sectorId`). Se `expiresAt` vencer e `sabotageCanWin` for `true`, `expireSabotageIfNeeded` encerra a partida com vitória dos impostores.
   - *Lacunas:*
     - `resolveSabotage` no protótipo não valida a resposta matemática da sabotagem no backend, nem `expireSabotageIfNeeded` roda automaticamente em servidor sem que algum cliente chame a função de tick. Em produção, toda RPC em `playing` deve verificar antes se `now() >= active_sabotage.expires_at` (expiração *lazy* autoritativa no Postgres) ou contar com trigger/timer de apoio.

### 3.5. `playing` → `meeting_discussion` (Convocação de Reunião)
- **Quem dispara:** Qualquer jogador vivo via botão na `cafeteria` (`emergency_button`) ou ao reportar um corpo no mesmo setor (`body_report`).
- **O que o servidor valida:**
  - *Impostor:* `InnerPlayerControl.HandleStartMeeting` valida autoridade e referencia o `deadPlayer` se houver; `InnerMeetingHud` inicia um timer server-side (`CancellationTokenSource`) com `AnimationTime + DiscussionTime + VotingTime`.
  - *Nosso modelo / `localMatchEngine.ts` (772–857):* exige `phase === 'playing'` e `caller.status === 'alive'`. Para botão de emergência: exige `caller.sectorId === 'cafeteria'`, `emergencyCallsUsed < 1` e **nenhuma sabotagem ativa**. Para reporte de corpo: exige `body` existente no mesmo setor do `caller`. Ao iniciar, limpa `bodies` e `activeSabotage`, teleporta todos os jogadores **vivos** para `'cafeteria'`, calcula `discussionEndsAt` e `votingEndsAt`, e entra em `meeting_discussion`.
- **Lacunas encontradas:**
  - Condição de corrida: se um impostor eliminar o último tripulante necessário para vitória no mesmo instante em que outro tripulante aperta o botão/reporta, o banco precisa serializar por `FOR UPDATE` na linha da sala.
  - `hasReportedBody` existe em `PlayerPublic` (`src/types/game.ts#L181`), mas não é atualizado em `startMeeting` nem usado em regra alguma em `localMatchEngine.ts`.

### 3.6. `meeting_discussion` → `meeting_voting` (Discussão e Abertura das Urnas)
- **Quem dispara:** Expiração de `discussionEndsAt` (automático) ou comando do professor.
- **O que o servidor valida:**
  - *Impostor:* mantém um único `InnerMeetingHud` com tempo combinado de discussão e votação; rejeita votos antecipados no cliente.
  - *Nosso modelo / `localMatchEngine.ts` (859–922):* `advanceMeetingToVoting` muda `meeting_discussion` → `meeting_voting`. `sendMeetingChat` aceita mensagens em ambas as fases de reunião (`meeting_discussion` e `meeting_voting`) desde que `chatEnabledInMeetings === true`, `sender.status === 'alive'`, texto não vazio (cortado em 180 chars) e respeitando `CHAT_RATE_LIMIT_MS` (`3.000 ms`).
- **Lacunas encontradas:**
  - `advanceMeetingToVoting` no protótipo não checa `now >= meeting.discussionEndsAt` — qualquer chamada prematura avança a fase. Na RPC, validar `now() >= discussion_ends_at` (salvo override explícito do professor).
  - Não existe canal/lista de chat para **fantasmas** (`ghost` / `ejected`) conversarem entre si durante a reunião sem vazar para os vivos.

### 3.7. `meeting_voting` → `ejection` (Votação e Apuração)
- **Quem dispara:** `castVote` pelos jogadores vivos; `finalizeVoting` quando todos os vivos votarem ou quando `votingEndsAt` expirar.
- **O que o servidor valida:**
  - *Impostor:* `InnerMeetingHud.HandleCastVoteAsync` valida ownership do votante (`ValidateCmd` / `ValidateOwnership`), impede votos de mortos, executa `CheckForEndVotingAsync` (encerra se `_playerStates.All(ps => ps.IsDead || ps.DidVote)`), e em `HandleVotingCompleteAsync` cancela `_timerToken`, marca não-votantes como `Missed`, executa `CalculateVotes` / `MaxPair` e aplica empate (`tie`) ou ejeção (`ExileAsync`).
  - *Nosso modelo / `localMatchEngine.ts` (924–1013):* `castVote` exige `phase === 'meeting_voting'`, votante `alive` e alvo `'skip'` ou jogador `alive` (permite sobrescrever o próprio voto até `finalizeVoting`!). `finalizeVoting` usa `tallyVotes` (`rules.ts#L152-L199`): maioria simples, empate ou maioria `skip` resulta em `ejectedPlayerId: null`; caso contrário muda o ejetado para `status: 'ejected'` e revela papel somente se `config.revealRoleOnEject === true`.
- **Lacunas encontradas:**
  - Em `castVote`, permitir trocar voto após já ter votado difere do *Among Us* clássico (onde o voto é travado); se o design pedagógico quiser voto definitivo, a RPC deve checar `votes[voterId] === undefined`.
  - Em `finalizeVoting`, não há verificação automática de "todos os vivos votaram" nem bloqueio por timestamp `now() >= votingEndsAt`, dependendo de o front-end chamar `finalizeVoting`.
  - Se um jogador vivo cair da rede durante a votação e nunca mais voltar, `allAliveVoted` nunca dispara até o fim do timer (`votingSeconds`).

### 3.8. `ejection` → `playing` ou `ended` (Resultado da Ejeção)
- **Quem dispara:** Expiração do tempo de animação/leitura da ejeção (~5s) ou avanço do professor via `resumeAfterEjection`.
- **O que o servidor valida:**
  - *Impostor:* `LogicGameFlowNormal` verifica condições de fim de jogo após a animação de ejeção (`CheckGameEnd`).
  - *Nosso modelo / `localMatchEngine.ts` (1015–1045):* `resumeAfterEjection` executa `checkVictory`:
    - `aliveImpostors === 0` → vitória `'crewmate'`.
    - `aliveImpostors >= aliveCrewmates` → vitória `'impostor'`.
    - Caso contrário, limpa `meeting: null` e retorna a `phase: 'playing'`.
- **Lacunas encontradas:**
  - Quando a transição volta para `playing`, os **cooldowns** de eliminação (`lastKillAt`) e sabotagem (`lastSabotageAt`) não são resetados ou ajustados após a duração da reunião — no *Among Us* clássico o cooldown de kill reinicia após cada reunião para evitar eliminação instantânea na saída da Cafeteria.

### 3.9. `ended` → `lobby` (Fim de Jogo e Reinício)
- **Quem dispara:** Vitória por qualquer critério (`checkVictory`) encerra em `ended`; o professor aciona `resetRoomToLobby` para iniciar nova rodada com a mesma equipe.
- **O que o servidor valida:**
  - *Impostor:* `HandleEndGame` muda `GameState` para `Ended` e coloca clientes em `LimboStates.PreSpawn`; na volta ao lobby (`HandleJoinGameNext`), somente após o host retornar é que `GameState` volta a `NotStarted` e `CheckLimboPlayers()` libera os demais clientes.
  - *Nosso modelo / `localMatchEngine.ts` (1047–1080):* `resetRoomToLobby` limpa `secrets`, `bodies`, `activeSabotage`, `meeting`, `winner`, `creditedPlayerTasks`, reseta jogadores para `cafeteria` e `alive`, e retorna a `phase: 'lobby'`.
- **Lacunas encontradas:**
  - `resetRoomToLobby` preserva `attemptLogs` da partida anterior (ou não os limpa explicitamente na linha 1049–1079, ao contrário de `startMatch` linha 379). Em produção, cada partida deve possuir um `match_id` próprio para preservar histórico pedagógico das rodadas sem misturar logs na UI da nova partida.
  - Em `ended`, os papéis de todos os jogadores e o resumo pedagógico devem finalmente ser liberados pela RLS para exibição no Telão e nos dispositivos dos alunos.

---

## 4. Resumo das Lacunas Prioritárias de `localMatchEngine.ts` para Produção

| Categoria | Estado/Função Afetada | Lacuna no Protótipo Local | Correção Requerida na Etapa 3 (Supabase) |
| :--- | :--- | :--- | :--- |
| **Sigilo e Gabarito** | `MatchRoomState.secrets`, `completeTask`, `recordTaskAttempt` | `secrets` e `asImpostorDisguise` trafegam no mesmo objeto; `completeTask` confia no resultado enviado pelo cliente. | Isolar `player_secrets` via RLS; validar respostas matemáticas dentro das RPCs; restringir `asImpostorDisguise` ao professor ou pós-jogo. |
| **Relógio Autoritativo** | `role_reveal`, `playing`, `meeting_*`, `ejection` | Timers usam `Date.now()` local e dependem de chamadas manuais (`finishRoleReveal`, `expireSabotageIfNeeded`, `advanceMeetingToVoting`, `finalizeVoting`). | Gravar timestamps de expiração com `now()` do PostgreSQL e aplicar verificação *lazy* em toda RPC + sincronia visual no cliente com offset de relógio. |
| **Concorrência / Idempotência** | `attemptElimination`, `startMeeting`, `finalizeVoting` | Funções puras síncronas sem lock transacional; chamadas simultâneas podem duplicar eventos ou sobrescrever transições. | Envolver transições em transações SQL com `SELECT ... FOR UPDATE` na linha da sala e verificação estrita da `phase` esperada. |
| **Reconexão e Quedas** | `joinRoom`, `completeTask`, `castVote` | Sem `Presence`, sem `leaveRoom` e sem recuperação de sessão após queda de Wi-Fi em Chromebook. | Vincular jogador à sessão/token persistente na sala, permitir reconexão com reidratação completa e tratar jogadores offline no denominador de tasks e votação. |
| **Cooldown Pós-Reunião** | `resumeAfterEjection` | `lastKillAt` não é reiniciado ao voltar da reunião para `playing`. | Resetar `last_kill_at = now()` (ou aplicar janela de graça pós-reunião) na transição `ejection` → `playing`. |
