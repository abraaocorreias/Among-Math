# Orçamento de Mensagens e Estratégia de Sincronização (Supabase Free)

Este documento define o orçamento de rede, a classificação de eventos e as estratégias de economia para levar o protótipo de **Operação Nave Skeld** (`src/engine/localMatchEngine.ts`, `src/engine/rules.ts`, `src/engine/taskValidator.ts`, `src/types/game.ts`, `src/data/skeldMap.ts`) para produção em sala de aula dentro dos limites do plano **Supabase Free**, incorporando lições arquiteturais estudadas em `SkeldJS/Waterway` (GPL-3.0).

> **Conformidade legal e escopo:** nenhum código ou ativo GPL-3.0 foi copiado. Os conceitos de confiabilidade, otimização de movimento e ciclo de vida de sala/sessão foram extraídos apenas como referência arquitetural dos arquivos de `SkeldJS/Waterway` citados na última seção.

---

## 1. Classificação dos Eventos do Jogo

A partir dos fluxos implementados em `src/engine/localMatchEngine.ts` e `src/engine/taskValidator.ts`, nem toda interação precisa gerar tráfego Realtime. Dividimos os eventos em **três classes**:

| Classe | Critério | Eventos do `localMatchEngine.ts` / `taskValidator.ts` | Mecanismo no Supabase |
| :--- | :--- | :--- | :--- |
| **1. Tempo real obrigatório** | Altera o estado compartilhado da partida ou exige reação imediata dos colegas na sala | • Entrada/saída no lobby e configuração (`joinRoom`, `updateRoomConfig`)<br>• Transições de fase (`startMatch`, `finishRoleReveal`, `advanceMeetingToVoting`, `finalizeVoting`, `resumeAfterEjection`, `resetRoomToLobby`)<br>• Movimentação discreta entre setores (`movePlayerToSector`)<br>• Eliminação e criação de corpo (`attemptElimination`, `bodies`)<br>• Acionamento e desarme de sabotagem (`triggerSabotage`, `resolveSabotage`, `expireSabotageIfNeeded`)<br>• Convocação de reunião (`startMeeting`) e registro de voto (`castVote` — sinaliza apenas que votou; voto detalhado só na apuração)<br>• Avanço de bloco na Barra de Tasks (`completedTaskBlocks`) e vitória (`checkVictory`)<br>• Chat em reunião (`sendMeetingChat`, quando `chatEnabledInMeetings = true`) | **RPC `SECURITY DEFINER`** para validar e persistir estado crítico + **`postgres_changes` seletivo** (apenas eventos críticos) ou **`Broadcast` efêmero** (movimentação discreta, chat e pings de voto) |
| **2. Derivado no cliente** | Pode ser calculado deterministicamente a partir do estado atual + relógio do servidor, sem tráfego de rede | • Contagem regressiva de timers (`immunityEndsAt`, `activeSabotage.expiresAt`, `meeting.discussionEndsAt`, `meeting.votingEndsAt`) usando *clock offset* do servidor<br>• Cooldowns locais (`lastKillAt`, `lastSabotageAt`, `lastChatAt` vs. `killCooldownSeconds`, `sabotageCooldownSeconds`, `CHAT_RATE_LIMIT_MS`)<br>• Validação interativa passo a passo dos painéis matemáticos (`validatePanel2x2Setup`, `validateImpostorShortCircuitSabotage`, `validateCrossMultiply`, `validateDivisionResult`, `validateFuelRatio`, `validateWarehouseStageA`, `validateDoubleRatio`)<br>• Checagem de adjacência no grafo (`areSectorsAdjacent`) e destaque de corredores no SVG<br>• Filtro visual de setor, animações de avatar e cálculo de porcentagem local da barra | **Zero mensagens** (cálculo 100% local no navegador do aluno) |
| **3. Em lote / RPC assíncrona** | Histórico pedagógico, leitura inicial ou atualização que não exige broadcast imediato a outros alunos | • Telemetria diagnóstica de erros (`recordTaskAttempt` -> `TaskAttemptLog`: `errorCategory`, `shortCircuitDetected`, `asImpostorDisguise`) acumulada em fila no cliente e enviada em lote ao concluir a tarefa, abrir reunião ou encerrar a partida<br>• Conclusão individual de tarefa pelo próprio jogador (ou disfarce do impostor): resposta HTTP direta da RPC; só dispara Realtime público quando `completedTaskBlocks` avança (máximo `totalTaskBlocks` vezes por partida) ou quando vence<br>• Hidratação inicial / snapshot de reconexão ao entrar ou recuperar conexão | **Chamada RPC / REST em lote** (sem publicação em canal Realtime dos alunos; resumo consultado/agregado apenas para o professor) |

---

## 2. Por que Descartamos Posição Global Contínua e Como Viabilizamos o Modo Andar por Setor

Em `SkeldJS/Waterway` (`src/WaterwayServer.ts`, tipo `MovementOptimizations`), o jogo original envia posição global contínua (`x, y, vx, vy`) a `10–30 Hz` para **toda** a sala. Com `48` alunos em `4` salas, `10 Hz` globais gerariam `~2.073.600` entregas em **uma única partida de 12 minutos**, estourando o plano gratuito no primeiro dia.

Por isso adotamos uma **arquitetura híbrida autoritativa por setor** (`src/game/skeldWorld.ts`, `src/game/positionSync.ts`, `src/services/realtimeAdapter.ts`):
1. **Banco persiste APENAS setor discreto (9 setores):** a movimentação entre setores passa por `move_sector` (grafo `SKELD_CORRIDORS`), sem jamais gravar coordenadas `(x, y)` no Postgres.
2. **Canal privado efêmero por setor (`room:<id>:sector:<sectorId>`):** no **Modo Andar (padrão)**, o cliente transmite posição quantizada **sem `role`** somente para quem está no mesmo setor — e **não envia nada quando está sozinho** (`computeBroadcastIntervalMs`: `Infinity` para `<=1`, `333ms`/`3 Hz` para `2–3`, `667ms`/`1.5 Hz` para `4–6`, `1000ms`/`1 Hz` para `>=7`, mais 1 evento de parada).
3. **Modo Grafo como fallback instantâneo:** para Chromebooks fracos, acessibilidade ou economia máxima de cota, o aluno alterna com 1 clique para o Modo Grafo (`SkeldMap.tsx`), derrubando o tráfego para menos da metade.

---

## 3. Estimativa Numérica Recalculada (Modo Andar vs. Modo Grafo)

### 3.1 Parâmetros Oficiais do Supabase Free
- **Conexões simultâneas:** `200` (usamos `29` a `49` conexões em `4` salas × `7–12` alunos + `1` Telão; máx. `61` em `4×15+1`).
- **Mensagens Realtime / mês:** `2.000.000` entregas (`Broadcast` com `self: false` em subcanal de `K` ouvintes consome `1 + (K - 1) = K` mensagens por envio).
- **Rate limit instantâneo:** `100 msg/s` e `100 joins/s` · **Egress:** `5 GB/mês` · **Pausa inativa:** `7 dias`.

### 3.2 Consumo por Partida (~12 min, 1 Sala de 12 Alunos + Telão + Painel)

| Tipo de Evento | Modo Grafo (12 alunos) | Modo Andar 3 Hz **Ingênuo** (sala inteira) | Modo Andar **Por Setor + Taxa Adaptativa** (12 alunos) |
| :--- | :---: | :---: | :---: |
| Posição / Movimentação | `3.456` *(288 transições × 12)* | `77.760` *(6.480 × 12 — inviável)* | **`8.264`** *(50% silêncio sozinho; média fan-out ~2,4)* |
| Lobby, Tasks, Kills, Sabotagens, Reuniões, Votos, Chat ON, Presence | `1.951` | `1.951` | `1.951` |
| **Total / Sala / Partida (Chat ON)** | **`5.407`** | **`79.711`** | **`10.215`** |
| **Total / Sala / Partida (Chat OFF / Oral)** | `4.543` | `78.847` | `9.351` |

> **Impacto do Telão (`telao:<hubId>`) e do Painel de Comando do Professor:**
> - **Telão Público:** canal único `telao:<hubId>` com *throttle* de `2.000 ms` + flush em eventos críticos + snapshot inicial = **`~240` msgs/aula** (`120`/partida).
> - **Painel de Comando do Professor:** leitura e ações operacionais rodam via **RPCs HTTP** (`0` msgs Realtime); avisos em *broadcast* e reflexos na tabela `rooms` somam **`~480` msgs/aula** (`240`/partida).
> - **Acréscimo combinado (Telão + Painel):** **`+720` msgs/aula (`+360` msgs/partida)**.

### 3.3 Projeção Mensal (4 Salas × 12 Alunos + Telão + Painel = 49 Conexões, 2 Rodadas por Aula de 50 min)

| Modo de Operação | Msgs / Partida (4 salas + Telão/Painel) | Msgs / Aula de 50 min (2 rodadas) | Aulas de 50 min / Mês dentro de 2.000.000 msgs | Margem em 20 aulas/mês |
| :--- | :---: | :---: | :---: | :---: |
| **Modo Andar (Chat ON, 4 salas × 12 alunos)** | `41.220` | `82.440` | **~24 aulas/mês** (`~48` rodadas) | `17,6%` de folga (`1.648.800/2M`) |
| **Modo Andar (Chat OFF / Oral, 4 salas × 12 alunos)** | `37.764` | `75.528` | **~26 aulas/mês** (`~52` rodadas) | `24,5%` de folga (`1.510.560/2M`) |
| **Modo Andar (4 salas × 8 alunos — faixa média ideal)** | `~22.860` | `~45.720` | **~43 aulas/mês** (`~86` rodadas) | `54,3%` de folga (`914.400/2M`) |
| **Modo Grafo Fallback (Chat ON, 4 salas × 12 alunos)** | `21.988` | `43.976` | **~45 aulas/mês** (`~90` rodadas) | `56,0%` de folga (`879.520/2M`) |

> **Conclusão operacional:** O canal isolado por setor + taxa adaptativa + silêncio quando sozinho reduz em **87%** o tráfego do Modo Andar frente a um broadcast 3 Hz na sala inteira (`41.220` já somando Telão e Painel vs `318.844` msgs/partida). Até **24 aulas completas/mês** com todas as 4 salas lotadas em 12 alunos cabem com folga no Free Tier; se a escola aplicar em mais turmas por mês (>24 aulas), basta orientar o uso do **Modo Grafo** (`~45` aulas/mês) ou fechar o chat escrito (`Chat OFF`).

---

## 4. Estratégias Concretas de Economia de Mensagens

```mermaid
flowchart LR
    Aluno["Cliente Aluno (1 WebSocket)"] -->|"RPC (HTTP)"| DB["Postgres (Estado + RLS)"]
    Aluno -->|"Broadcast efemero (self:false)"| CanalSala["Canal room:{roomId}"]
    DB -->|"postgres_changes critico"| CanalSala
    DB -->|"postgres_changes resumo"| CanalTelao["Canal unico telao:{hubId}"]
    CanalTelao -->|"1 assinatura agregada"| Professor["Telao do Professor (1 WebSocket)"]
```

1. **`Presence` estritamente enxuto:**
   - Armazenar no `Presence` apenas `{ playerId, onlineAt }` (status de conexão).
   - **Nunca** replicar `sectorId`, `completedTaskIds`, `votes` ou `bodies` no estado de `Presence`, pois qualquer alteração em um atributo de Presence dispara um evento `sync` para todos os participantes da sala.
2. **`Broadcast` efêmero vs. `postgres_changes` apenas em estado crítico:**
   - **`postgres_changes` (com filtro `room_id=eq.<uuid>`):** restrito a mudanças críticas de fase (`rooms`), eliminação/corpos (`bodies`), sabotagens (`sabotages`), ejeção e avanço da Barra de Tasks. As tabelas `player_secrets` e `task_attempt_logs` **não** devem ter publicação Realtime habilitada (evita fan-out inútil e risco de vazamento).
   - **`Broadcast` (`config: { broadcast: { self: false } }`):** usado para movimentação visual entre setores (após ou junto ao registro), chat de reunião (já limitado por `CHAT_RATE_LIMIT_MS = 3_000 ms` em `src/engine/rules.ts`) e indicadores visuais leves ("digitando", "votou"). `Broadcast` não passa pelo WAL do Postgres nem executa RLS por destinatário, reduzindo latência e custo de CPU.
3. **Debounce e agrupamento no cliente:**
   - **Movimentação:** impor *cooldown* mínimo de `600–800 ms` no cliente (e validação no servidor) para cliques consecutivos no mapa, evitando rajadas de um aluno clicando rápido entre dois setores adjacentes.
   - **Respostas matemáticas:** jamais enviar eventos por tecla digitada no Painel 2×2 ou nos campos de razão/proporção. Os validadores em `src/engine/taskValidator.ts` rodam localmente; apenas a conclusão bem-sucedida e o lote de `TaskAttemptLog` são enviados ao servidor.
4. **Estado derivado no cliente (zero polling de timer):**
   - Ao receber `startedAt`, `immunityEndsAt`, `activeSabotage.expiresAt` ou `meeting.discussionEndsAt` / `votingEndsAt` em UTC do servidor, o cliente calcula o tempo restante localmente usando o *offset* medido no handshake inicial (`serverNow - clientNow`). Nenhum "tick de relógio" é enviado pela rede.
5. **Canal único agregado para o Telão do Professor:**
   - Em vez de o navegador do professor abrir 4 conexões WebSocket ou assinar 4 canais completos recebendo cada movimento de 48 alunos e cada linha de chat, o professor usa **1 única conexão WebSocket** inscrita em um canal agregado (`telao:{hubId}`) ou em `postgres_changes` filtrado para uma tabela/visão resumida das 4 salas (fase, contagem de vivos, barra de tasks, sabotagens, corpos e eventos pedagógicos).
   - Isso economiza **~1.150+ entregas por partida** (nas 4 salas somadas) e evita travamentos no navegador do projetor.
6. **Alavanca pedagógica imediata (`chatEnabledInMeetings: false`):**
   - Quando a turma está presencialmente na mesma sala de aula, ativar o **Modo Discussão Oral** (já previsto em `RoomConfig.chatEnabledInMeetings`) elimina **100% do tráfego de chat** (`-864` mensagens por sala/partida = **`-16%` do orçamento mensal**) e ainda evita flood de mensagens em Chromebooks.

---

## 5. Referências Estudadas

- **Código-fonte local analisado:**
  - `src/engine/localMatchEngine.ts` (gestão de salas `MAX_ROOMS = 4`, ações de partida, logs e eventos)
  - `src/engine/rules.ts` (`MIN_PLAYERS_HARD = 4`, `MAX_PLAYERS_HARD = 15`, `IDEAL_MIN_PLAYERS = 7`, `IDEAL_MAX_PLAYERS = 12`, `CHAT_RATE_LIMIT_MS = 3_000`, `INITIAL_KILL_IMMUNITY_MS = 20_000`)
  - `src/engine/taskValidator.ts` (validadores matemáticos locais de Painel 2×2, Tales, proporção de combustível, armazém e scanner)
  - `src/types/game.ts` (`MatchRoomState`, `RoomConfig`, `PlayerPublic`, `PlayerSecret`, `TaskAttemptLog`)
  - `src/data/skeldMap.ts` (`SKELD_SECTORS`, `SKELD_CORRIDORS`, `areSectorsAdjacent`)
- **Arquivos estudados em `SkeldJS/Waterway` (GPL-3.0, sem cópia de código):**
  - `src/WaterwayServer.ts` — `pollClientReliability()` (batimento de 2000ms, reenvio após 1500ms, desconexão após 8 pacotes sem ACK) e `OptimizationsConfig` (`movement`, `disablePerspectives`)
  - `src/Connection.ts` — fila `sentPackets`, janela de `receivedPackets` (8 nonces) e `roundTripPing`
  - `src/Room.ts` — `processFixedUpdate()`, `createTimeout`, `handleRemoteLeave()`, `SpecialClientId.ServerAuthority`
  - `src/Matchmaker.ts` — endpoints HTTP (`/api/user`, `/api/games`, `/api/filters`) para descoberta de salas
  - `src/api/events/client/` (`ClientConnect.ts`, `ClientDisconnect.ts`, `ClientLeave.ts`, `ClientBroadcast.ts`), `src/api/events/room/` (`BeforeCreate.ts`, `Create.ts`, `Destroy.ts`, `SelectHost.ts`, `GameStart.ts`, `GameEnd.ts`), `src/api/events/worker/` (`BeforeJoin.ts`, `GetGameList.ts`, `LoadPlugin.ts`) e `src/handlers/PluginLoader.ts`
