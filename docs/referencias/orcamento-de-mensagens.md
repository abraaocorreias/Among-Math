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
> - **Telão Público:** canal único `telao:<hubId>` com *throttle* de **`3.000 ms`** (`5.000 ms` no **Modo Economia**) + flush em eventos críticos + snapshot inicial = **`~180` msgs/aula** (`90`/partida).
> - **Painel de Comando do Professor:** leitura e ações operacionais rodam via **RPCs HTTP** (`0` msgs Realtime); avisos em *broadcast* e reflexos na tabela `rooms` somam **`~480` msgs/aula** (`240`/partida).
> - **Acréscimo combinado (Telão + Painel):** **`+660` msgs/aula (`+330` msgs/partida)**.

### 3.3 Projeção Mensal (4 Salas × 12 Alunos + Telão + Painel = 49 Conexões, 2 Rodadas por Aula de 50 min)

Com o novo perfil conservador de taxa adaptativa anti-pico (`800 ms`/`1,25 Hz` para 2–3 no setor, `1.500 ms`/`0,67 Hz` para 4–5 e pausa em aglomeração `>= 6`), reduzimos também o consumo mensal frente à versão inicial de 3 Hz (`~24 aulas/mês` antes → **`~41 aulas/mês`** agora no padrão, e **`~65+ aulas/mês`** no **Modo Economia**):

| Modo de Operação | Msgs / Partida (4 salas + Telão/Painel) | Msgs / Aula de 50 min (2 rodadas) | Aulas de 50 min / Mês dentro de 2.000.000 msgs | Margem em 20 aulas/mês |
| :--- | :---: | :---: | :---: | :---: |
| **Modo Andar Padrão (Chat ON, 4×12, pausa `>= 6`)** | `~24.300` | `~48.600` | **~41 aulas/mês** (`~82` rodadas) *(vs. ~24 aulas/mês antes do ajuste)* | `51,4%` de folga (`972.000/2M`) |
| **Modo Economia (0,67 Hz, pausa `>= 4`, Telão 5s, Chat OFF)** | `~14.900` | `~29.800` | **~67 aulas/mês** (`~134` rodadas) | `70,2%` de folga (`596.000/2M`) |
| **Modo Andar Padrão (4 salas × 8 alunos — faixa ideal)** | `~14.800` | `~29.600` | **~67 aulas/mês** | `70,4%` de folga |
| **Modo Grafo Fallback (Chat ON, 4 salas × 12 alunos)** | `~15.600` | `~31.200` | **~64 aulas/mês** | `68,8%` de folga |

### 3.4 Estimativa de PICO de Mensagens por Segundo (vs. Limite Oficial de `100 msg/s`)

Segundo a documentação oficial do **Supabase Realtime** (*Realtime Limits* e *Billing/Quotas*):
- O limite do plano **Free** é de **`100 messages per second`**, medido em **média móvel de 1 minuto**.
- **Como o Supabase conta:** conta **entregas (fan-out)**, não apenas envios! Enviar `1` mensagem de Broadcast ou mudança de banco recebida por `N` clientes ouvintes conta como **`N` mensagens** (ex.: 1 broadcast para 11 colegas = `11` mensagens).
- Se exceder `100 msg/s`, o servidor fecha conexões com erro `tenant_events` / `too_many_messages`.

Comparação de **PICO instantâneo** para **`4 salas × 12 alunos + Telão + Painel (49 conexões)`**:

| Cenário | Posição 2D (entregas/s) | Eventos de Sala + Chat + Presence (entregas/s) | Telão `telao:<hubId>` | PICO Total Estimado | % do Limite (`100 msg/s`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Antes — Sem pausa de aglomeração (12 juntos na Cafeteria a 3 Hz / 1 Hz)** | `~576 msg/s` *(12 × 1 Hz × 11 ouvintes × 4 salas = estouro imediato!)* | `~10 msg/s` | `0,5 msg/s` | **`~586 msg/s`** | **586% (reprovado / desconexão certa)** |
| **Depois — Modo Andar Padrão (1,25 Hz em 2–3, 0,67 Hz em 4–5, pausa `>= 6`)** | **`~38 msg/s`** | `~10 msg/s` | `0,35 msg/s` (`3s`) | **`~48,4 msg/s`** | **`48%` (folga segura abaixo de 60%)** |
| **Modo Economia ATIVO (0,67 Hz em 2–3, pausa `>= 4`, Chat OFF)** | **`~16 msg/s`** | `~4 msg/s` | `0,2 msg/s` (`5s`) | **`~20,2 msg/s`** | **`20%` (máxima estabilidade)** |
| **Fallback Automático — Modo Grafo (`CHANNEL_ERROR`/`too_many_messages`)** | **`0 msg/s`** | `~10 msg/s` | `0,35 msg/s` | **`~10,4 msg/s`** | **`10%` (virtualmente à prova de pico)** |

> **Conclusão:** A pausa automática quando `>= 6` jogadores ocupam o mesmo setor elimina o pico quadrático de spawn na Cafeteria (`576 msg/s` → `~38 msg/s` no uso distribuído pelas 9 salas), mantendo o **pico total em ~48% do teto gratuito de `100 msg/s`** (e apenas ~`20%` no Modo Economia ou ~`10%` no fallback automático em **Modo Grafo**). Detalhes financeiros e operacionais completos em `docs/CUSTO-ZERO.md`.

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

## 4.1 Atualização Etapas 1–5 (estabilidade + desafios rápidos) — mensagens Realtime **não aumentam**

| Fluxo novo / alterado | Mecanismo | Msgs Realtime | Observação |
| :--- | :--- | :---: | :--- |
| Relógio da sala (`tick_room_phase`) | RPC HTTP; **1 líder por sala** (menor `playerId` no Presence) a cada 15–20 s, demais a cada 90–120 s; sem Presence: 20–30 s | `0` | A RPC devolve `changed:false` sem travar `rooms` quando nada venceu; só gera `postgres_changes` quando muda de fase (igual a antes) |
| Atualização do snapshot após evento | `createCoalescedRunner`: debounce 250 ms + jitter 0–600 ms, 1 busca em voo, respostas antigas descartadas (`createLatestOnlyGate`) | `0` | Evita que 12 alunos busquem o snapshot no mesmo milissegundo após cada evento crítico |
| Reconexão do canal | `subscribeResilientChannel`: remove o canal antigo e reassina com backoff 4–30 s ± 20%; resync único ao voltar | `~1 join` por queda | Sem "abrir e fechar tela"; respeita o limite de `100 joins/s` mesmo com o Wi-Fi da escola caindo para todos |
| Estação de Potência & Raiz | `request_quick_challenge` + `answer_quick_challenge` (HTTP) | `0` | Realtime só quando a Barra de Tasks sobe 1 bloco (máx. 6 por partida) |
| Recarga da eliminação / liberação da sabotagem | Mesmas 2 RPCs (HTTP) | `0` | Cargas e liberação ficam em `player_secrets`, **sem** Realtime publicado e **sem** Presence/Broadcast — nada vaza para tripulantes nem para o Telão |
| Pausa anti-chute (4–6 s) e dica | Calculada no servidor, exibida no cliente com o relógio do servidor | `0` | Também reduz o número de RPCs por aluno (sem chute em sequência) |
| Cantinho Pedagógico por tema (`0009`) | Mesma leitura agregada do Telão | `0` extra | Recargas do Impostor (`quick:imp:*`) só entram após o fim da partida |

> **Resultado:** a projeção de `~41 aulas/mês` (Modo Andar padrão) e o pico de `~48 msg/s` da seção 3 continuam válidos; o ganho real das Etapas 1–5 está no **Postgres Nano** (menos *locks* e ~85% menos RPCs de relógio), não no orçamento de mensagens.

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
