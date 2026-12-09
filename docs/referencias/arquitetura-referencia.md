# Arquitetura de Referência — Missão Skeld (Proporcionalidade)

Este documento consolida os padrões arquiteturais estudados nos servidores e bibliotecas de referência para jogos de dedução social no estilo *Among Us*, traduzindo-os para a realidade técnica do nosso projeto: **aplicação web React + TypeScript com mapa em grafo discreto de 9 setores e backend serverless em Supabase (PostgreSQL + RLS + RPCs `SECURITY DEFINER` + Realtime)**.

---

## 1. Registro de Licenças e Módulos Estudados

Nenhuma linha de código ou asset GPL-3.0 foi copiada para este repositório. Todo o código futuro do projeto (TypeScript e SQL) será 100% original, adotando apenas os padrões conceituais e invariantes de engenharia observados.

| Referência | Licença | Papel no Estudo | Caminhos Reais Estudados |
| :--- | :--- | :--- | :--- |
| **[Impostor/Impostor](https://github.com/Impostor/Impostor)** (C# / .NET) | **GPL-3.0** | **Prioridade 1** — Máquina de estados de partida, autoridade de servidor, anti-cheat por RPC, gerenciamento de salas e votação. | `src/Impostor.Api/Innersloth/GameStates.cs`<br>`src/Impostor.Api/Config/AntiCheatConfig.cs`<br>`src/Impostor.Api/Config/TimeoutConfig.cs`<br>`src/Impostor.Server/Net/Manager/GameManager.cs`<br>`src/Impostor.Server/Net/Manager/ClientManager.cs`<br>`src/Impostor.Server/Net/State/Game.cs`<br>`src/Impostor.Server/Net/State/Game.State.cs`<br>`src/Impostor.Server/Net/State/Game.Incoming.cs`<br>`src/Impostor.Server/Net/State/Game.Api.cs`<br>`src/Impostor.Server/Net/State/Game.Data.cs`<br>`src/Impostor.Server/Net/State/ClientPlayer.cs`<br>`src/Impostor.Server/Net/Inner/InnerNetObject.cs`<br>`src/Impostor.Server/Net/Inner/InnerNetObject.Anticheat.cs`<br>`src/Impostor.Server/Net/Inner/Objects/InnerGameData.cs`<br>`src/Impostor.Server/Net/Inner/Objects/InnerPlayerInfo.cs`<br>`src/Impostor.Server/Net/Inner/Objects/InnerPlayerControl.cs`<br>`src/Impostor.Server/Net/Inner/Objects/InnerPlayerControl.Api.cs`<br>`src/Impostor.Server/Net/Inner/Objects/InnerMeetingHud.cs`<br>`src/Impostor.Server/Net/Inner/Objects/GameManager/InnerGameManager.cs`<br>`src/Impostor.Server/Net/Inner/Objects/GameManager/InnerNormalGameManager.cs`<br>`src/Impostor.Server/Net/Inner/Objects/GameManager/Logic/Normal/LogicGameFlowNormal.cs`<br>`src/Impostor.Server/Net/Inner/Objects/ShipStatus/InnerShipStatus.cs`<br>`src/Impostor.Server/Net/Inner/Objects/Components/InnerCustomNetworkTransform.cs` |
| **[SkeldJS/SkeldJS](https://github.com/SkeldJS/SkeldJS)** (TypeScript, `packages/core`) | **GPL-3.0** | **Prioridade 2** — Modelagem tipada de sistemas da nave, tasks, sabotagens, papéis vivos/fantasmas e `MeetingHud` (consolidado via `@skeld-core`). | `packages/core/lib/StatefulRoom.ts`<br>`packages/core/lib/objects/ShipStatus.ts`<br>`packages/core/lib/objects/SkeldShipStatus.ts`<br>`packages/core/lib/objects/MeetingHud.ts`<br>`packages/core/lib/objects/PlayerControl.ts`<br>`packages/core/lib/objects/NetworkedPlayerInfo.ts`<br>`packages/core/lib/objects/NormalGameManager.ts`<br>`packages/core/lib/logic/normal/RoleSelection.ts`<br>`packages/core/lib/logic/normal/Options.ts`<br>`packages/core/lib/logic/normal/Flow.ts`<br>`packages/core/lib/roles/BaseRole.ts`<br>`packages/core/lib/roles/Crewmate.ts`<br>`packages/core/lib/roles/CrewmateGhost.ts`<br>`packages/core/lib/roles/Impostor.ts`<br>`packages/core/lib/roles/ImpostorGhost.ts`<br>`packages/core/lib/systems/System.ts`<br>`packages/core/lib/systems/Sabotage.ts`<br>`packages/core/lib/systems/Reactor.ts`<br>`packages/core/lib/systems/Switch.ts`<br>`packages/core/lib/systems/LifeSupp.ts`<br>`packages/core/lib/systems/HudOverride.ts`<br>`packages/core/lib/systems/MedScan.ts` |
| **[SkeldJS/Waterway](https://github.com/SkeldJS/Waterway)** (TypeScript) | **GPL-3.0** | **Prioridade 3** — Gerenciamento de múltiplas salas/workers, sessões de conexão, detecção de queda/ping e seleção de host (consolidado via `@waterway-net`). | `src/WaterwayServer.ts`<br>`src/Connection.ts`<br>`src/Room.ts`<br>`src/Matchmaker.ts`<br>`src/handlers/PluginLoader.ts`<br>`src/api/events/worker/BeforeJoin.ts`<br>`src/api/events/worker/GetGameList.ts`<br>`src/api/events/worker/LoadPlugin.ts`<br>`src/api/events/room/BeforeCreate.ts`<br>`src/api/events/room/Create.ts`<br>`src/api/events/room/Destroy.ts`<br>`src/api/events/room/SelectHost.ts`<br>`src/api/events/room/GameStart.ts`<br>`src/api/events/room/GameEnd.ts`<br>`src/api/events/client/ClientConnect.ts`<br>`src/api/events/client/ClientDisconnect.ts`<br>`src/api/events/client/ClientLeave.ts`<br>`src/api/events/client/ClientBroadcast.ts` |
| `roobscoob/among-us-protocol` | **Sem licença explícita** | **Apenas referência conceitual** de nomenclatura de fluxos/RPCs (`CheckMurder`, `MurderPlayer`, `CompleteTask`, `ReportDeadBody`, `StartMeeting`, `CastVote`, `VotingComplete`). **Zero trechos literais ou código copiado.** | N/A (uso estritamente conceitual). |
| Implementações em Rust (ex.: servidores Hazel em Rust) | **Descartada** | Sem aderência ao ecossistema React/TypeScript + Supabase Serverless; exigiria infraestrutura dedicada de sockets UDP/TCP fora do orçamento escolar. | N/A (descartada na triagem inicial). |

Arquivos locais analisados para alinhamento:
- [`src/types/game.ts`](file:///Users/acs/Documents/Among%20Us/src/types/game.ts)
- [`src/engine/rules.ts`](file:///Users/acs/Documents/Among%20Us/src/engine/rules.ts)
- [`src/engine/localMatchEngine.ts`](file:///Users/acs/Documents/Among%20Us/src/engine/localMatchEngine.ts)

---

## 2. Padrões Arquiteturais Identificados

### 2.1. Padrão *State* (Máquina de Estados Explícita)
No `Impostor`, o ciclo de vida da sala é governado por `GameStates` (`NotStarted` → `Starting` → `Started` → `Ended` → `Destroyed`), complementado pelo estado individual do cliente (`LimboStates`: `PreSpawn`, `WaitingForHost`, `NotLimbo`). O `SkeldJS` replica essa máquina em `StatefulRoom.ts`.

No nosso projeto (`src/types/game.ts`), `MatchPhase` refina o que no `Impostor` fica implícito dentro de `Started`:
`lobby` → `role_reveal` → `playing` → `meeting_discussion` → `meeting_voting` → `ejection` → `ended`.
Essa granularidade no estado da sala simplifica o renderizador React e permite que políticas RLS no PostgreSQL liberem ou bloqueiem ações conforme a fase exata no banco.

### 2.2. Padrão *Command* (Solicitação Cliente → Validação Servidor → Evento de Confirmação)
Em `Impostor` (`InnerPlayerControl.cs`) e `SkeldJS` (`PlayerControl.ts`), ações críticas não são executadas diretamente pelo cliente com efeito global:
1. O cliente envia uma intenção (*command*), como `CheckMurder` ou `CastVote`.
2. O servidor verifica invariantes (propriedade, papel, cooldown, estado vivo, fase do jogo).
3. Somente após aprovação, o servidor aplica a mutação e emite a confirmação autoritativa (`ForceMurderPlayerAsync` / `MurderPlayer` ou `HandleVotingCompleteAsync` / `VotingComplete`).

**Tradução para o nosso modelo:** o cliente React nunca faz `UPDATE` direto em `rooms`, `players` ou `meetings`. Toda ação é uma **RPC PostgreSQL (`SECURITY DEFINER`)** (`move_sector`, `submit_task_step`, `attempt_elimination`, `trigger_sabotage`, `resolve_sabotage`, `call_meeting`, `send_meeting_chat`, `cast_vote`, `finalize_voting`), que valida o estado atual sob lock transacional (`SELECT ... FOR UPDATE`), persiste a mudança e dispara a notificação Realtime.

### 2.3. Padrão *Event-Driven* (Eventos Desacoplados e Canceláveis)
- No `Impostor`, `IEventManager` dispara eventos tipados (`GameStartingEvent`, `PlayerCheckMurderEvent`, `PlayerCompletedTaskEvent`, `MeetingStartedEvent`, `PlayerVotedEvent`) onde listeners podem inspecionar ou cancelar ações (`evt.IsCancelled`) antes da confirmação final.
- No `Waterway`, `src/api/events/{worker,room,client}/` desacopla criação de sala, eleição de host (`SelectHost.ts`) e desconexões.

**Tradução para o nosso modelo:**
- Eventos **duráveis/críticos** (mudança de fase, corpos, sabotagem, votos, resultado de ejeção) são gravados em tabela (`match_events`) e propagados seletivamente via `postgres_changes`.
- Eventos **efêmeros** (presença online, indicador de digitação, alertas visuais passageiros) usam `Broadcast` ou `Presence` no Supabase Realtime sem onerar o banco ou a cota de escrita.

### 2.4. Autoridade de Servidor e Defesa em Profundidade (*Anti-Cheat*)
O `Impostor` diferencia explicitamente `IsHostAuthoritive` (modo legado onde o host decide) de **Server Authority** (padrão moderno). Em `InnerNetObject.Anticheat.cs` e `AntiCheatConfig.cs`, toda RPC passa por validações ortogonais antes de surtir efeito:
- `ValidateOwnership`: o remetente é dono do objeto/jogador que tenta agir?
- `ValidateHost`: apenas o host pode alterar configurações, iniciar partida ou forçar transições administrativas?
- `ValidateRole` / `ValidateImpostor`: o remetente possui o papel necessário para eliminar ou sabotar?
- `ValidateTarget` / `ValidateBroadcast`: o alvo existe, está vivo e é válido?
- `GameFlow`: a ação é permitida no `GameState` atual (ex.: proibir troca de nome/cor durante `Started`, impedir `MurderPlayer` direto enviado por não-host, checar `CanMurder` contra `LastMurder` e `KillCooldown`)?

**Crítica de segurança importante (observada no `SkeldJS` e `Impostor`):** no protocolo original do *Among Us*, o cliente recebe a lista de papéis no início da partida (para renderizar visibilidade/menus) e o servidor confia no cliente para não vazar papéis alheios nem alterar respostas de tasks. Em ambiente escolar com navegador (DevTools aberto no Chromebook), **o cliente jamais pode receber papéis de outros jogadores nem gabaritos das tarefas matemáticas**. No Supabase:
- Papéis ficam isolados em `player_secrets` com RLS restrita (`auth.uid() = player_id` ou parceiros impostores somente se aplicável, e professor apenas na visão de auditoria/Telão ao fim ou em modo observador autorizado).
- Gabaritos de `tasksCatalog` / `Panel2x2Spec` nunca são enviados ao cliente para validação local; a RPC `submit_task_step` valida no servidor.

### 2.5. Padrão *ECS / Composição de Componentes*
O `Impostor` organiza objetos de rede como `InnerNetObject` contendo `Components`, e compõe a lógica de partida dentro de `InnerGameManager` por meio de `GameLogicComponent`s especializados (`LogicFlow`, `LogicMinigame`, `LogicRoleSelection`, `LogicUsables`, `LogicOptions`), assim como `InnerShipStatus` compõe sistemas independentes `ISystemType` (`ReactorSystemType`, `LifeSuppSystemType`, `SwitchSystem`, `HudOverrideSystemType`, `MedScanSystem`, `DoorsSystemType`).

**Tradução para o nosso modelo:** embora o banco relacional use tabelas normalizadas em vez de ECS em memória, mantemos a **separação modular por domínio** no motor TypeScript (`rules.ts` para invariantes puras, `taskValidator.ts` para gabaritos matemáticos, `skeldMap.ts` para topologia de 9 setores) e em tabelas/RPCs separadas no Postgres (sala, jogadores, segredos, sabotagem ativa, reunião/votos, logs pedagógicos).

---

## 3. Matriz Consolidada: Adotar / Adaptar / Descartar

| Origem | Módulo / Conceito | Decisão | Justificativa Técnica para Nosso Projeto |
| :--- | :--- | :---: | :--- |
| **Impostor** | `GameStates` + `InnerGameManager` / `LogicGameFlowNormal` | **Adaptar** | Adotar o ciclo formal de estados e separação de regras por fase, mas expandindo `Started` nos subestados explícitos de `MatchPhase` (`role_reveal`, `playing`, `meeting_discussion`, `meeting_voting`, `ejection`, `ended`) para dirigir a UI React e políticas RLS. |
| **Impostor** | `InnerNetObject.Anticheat.cs` + `AntiCheatConfig.cs` (`Ownership`, `Host`, `Role`, `Target`, `GameFlow`) | **Adotar** | Essencial em Chromebooks escolares com DevTools acessível. Cada RPC Supabase deve validar identidade (`auth.uid()`), vínculo à sala, papel em `player_secrets`, status `alive`, fase da partida, setor adjacente/mesmo setor e cooldowns usando relógio do servidor (`now()`). |
| **Impostor** | Fluxo em duas etapas `CheckMurder` → `ForceMurderPlayerAsync` (`InnerPlayerControl.cs`) | **Adotar** | O cliente envia intenção (`attempt_elimination(target_id)`), o servidor valida imunidade inicial (`20s`), cooldown (`killCooldownSeconds`), mesmo setor e estado vivo de ambos, grava no banco e emite atualização atômica. |
| **Impostor** | `InnerMeetingHud.cs` (timer autoritativo + encerramento antecipado se todos vivos votaram + cálculo de empate/skip) | **Adotar** | Garante que reuniões nunca travem se um aluno perder conexão: a votação encerra por unanimidade dos vivos conectados ou por expiração do relógio do servidor (`discussionEndsAt` / `votingEndsAt`). |
| **Impostor** | `ClientPlayer.cs` (`LimboStates`, `SpawnTimeout`) e `Game.Incoming.cs` (bloqueio de entrada em `GameStarted`) | **Adaptar** | No `Impostor`, quem cai no meio de `Started` não reconecta na mesma partida. Em Wi-Fi escolar instável, **precisamos permitir reconexão transparente** do aluno autenticado (mesmo `player_id` na sala) recuperando o snapshot atual via RPC/fetch inicial. |
| **Impostor** | `Game.State.cs` (`MigrateHost` automático quando o host sai) | **Adaptar** | No nosso cenário escolar, a autoridade administrativa pertence ao **Professor** (e não a um aluno aleatório). Em vez de promover um aluno a host via `MigrateHost`, o professor reconecta sem perder o controle da turma; se uma equipe rodar autônoma, as transições críticas dependem do servidor/professor, nunca de eleição P2P. |
| **Impostor** | `InnerGameData.cs` / `InnerPlayerInfo.cs` (estado completo replicado a todos os clientes) | **Descartar (visibilidade) / Adaptar (modelo)** | Replicar `IsImpostor` e `Tasks` para todos os clientes permite trapaça trivial via inspeção de rede/memória. Separamos em `players_public` (visível via RLS) e `player_secrets` (sigilo estrito por linha). |
| **SkeldJS** | `ShipStatus.ts` / `SkeldShipStatus.ts` + `systems/{Sabotage,Reactor,Switch,LifeSupp,HudOverride}.ts` | **Adaptar** | Reaproveitamos o conceito de sistemas sabotáveis com estado único ativo, timer crítico no servidor e reparo localizado em setor específico (`SabotageState` em `cafeteria` ou `eletrica`, resolvido por desafio matemático). Portas temporárias (`DoorsSystemType`) e câmeras (`SecurityCameraSystemType`) ficam fora do MVP por simplificação do grafo. |
| **SkeldJS** | `NetworkedPlayerInfo.ts` (`TaskState[]`) + `Flow.ts` (`countTasksRemaining`) | **Adaptar** | Adotamos a regra de que tarefas de impostor são apenas disfarce (`fakeTaskIds`) e nunca incrementam `completedTaskBlocks`, nem o `taskCount` total considera impostores (`crewmateIds.length * assignedTaskIds.length` em `localMatchEngine.ts`). |
| **SkeldJS** | `roles/{Crewmate,CrewmateGhost,Impostor,ImpostorGhost}.ts` + isolamento de chat | **Adotar** | Fantasmas (`ghost` / `ejected`) continuam podendo fazer tarefas para a barra da tripulação, mas são impedidos de votar, reportar corpos ou falar no chat dos vivos. Chat de fantasmas deve ficar isolado via RLS. |
| **Waterway** | `WaterwayServer.ts` (cluster/workers) e `Matchmaker.ts` (API REST HTTP Koa) | **Descartar** | Nossa escala é de até **4 salas simultâneas (`MAX_ROOMS = 4`)** e `~49` conexões por aula. O roteamento e descoberta por código `SKD-XXXX` são resolvidos diretamente por tabela `rooms` + RPC no Supabase, sem servidor Node/Koa dedicado. |
| **Waterway** | `Connection.ts` (ACK/nonce manual em UDP) + `pollClientReliability()` (heartbeat + desconexão após falha contínua) | **Adaptar** | O transporte confiável já é provido por HTTPS/WebSocket do Supabase, mas o conceito de *heartbeat* (`Presence` + `last_seen_at`) é adaptado para marcar alunos desconectados e evitar que votação ou barra de tasks travem por ausência de um Chromebook. |
| **Impostor & Waterway** | **Netcode de movimento contínuo 60Hz** (`InnerCustomNetworkTransform.cs`, `OptimizationsConfig.movement`), **interpolação/extrapolação de posição** e **colisão física (`Vector2`/colliders)** | **Descartar explicitamente** | **Nosso mapa é um grafo discreto de 9 setores** (`cafeteria`, `armazem`, `motores`, `navegacao`, `eletrica`, `reator`, `hangares`, `comunicacoes`, `medbay` em `src/types/game.ts`). O aluno se move clicando em corredores adjacentes (`areSectorsAdjacent`). Descartar ticks de 60Hz economiza >95% das mensagens, elimina jitter/rubber-banding em Wi-Fi escolar e garante conforto folgado no plano **Supabase Free** (`200` conexões, `2M` msgs/mês). |
| **Impostor & SkeldJS** | Papéis extras modernos (`Shapeshifter`, `Phantom`, `Viper`, `GuardianAngel`, `Detective`, `Judge`, `Scientist`, `Tracker`, `Noisemaker`) e modo `HideNSeek` | **Descartar** | Complexidade incompatível com aula de 50 minutos e com o foco pedagógico de proporcionalidade. Mantemos apenas `crewmate` e `impostor` (vivos, fantasmas e ejetados). |
| **Protocolo Original** | Protocolo binário UDP Hazel (`MessageWriter` / `MessageReader` byte-a-byte) | **Descartar** | Substituído por JSON sobre HTTPS (RPCs PostgreSQL) e WebSockets gerenciados (Supabase Realtime), 100% compatível com navegadores escolares atrás de firewall/NAT corporativo. |

---

## 4. Diretrizes de Tradução para Nossa Arquitetura Alvo

1. **Fonte Única de Verdade no Banco (`Postgres`):** o estado canônico de cada sala (`MatchPhase`, jogadores públicos, segredos, sabotagem, reunião, votos e logs pedagógicos) reside no PostgreSQL. O cliente React mantém apenas uma projeção sincronizada e estado efêmero de UI (ex.: rascunho no Painel 2x2 antes de submeter).
2. **Segredos e Gabaritos Blindados:** nenhuma política `SELECT` permite que um aluno leia o `role` de outro jogador ou os valores esperados (`expectedX`, `expectedWaterA`, etc.) das tarefas antes da tela final de revisão.
3. **Topologia Discreta de 9 Setores como Barreira Física:** proximidade para eliminação (`attempt_elimination`), reporte de corpo (`startMeeting`), botão de emergência (`cafeteria`), conclusão de tarefa (`player.sectorId === task.sectorId`) e reparo de sabotagem (`player.sectorId === activeSabotage.sectorId`) são validados no servidor por igualdade de `sector_id` e adjacência de grafo, dispensando qualquer cálculo geométrico contínuo.
4. **Visão Pedagógica do Professor (Telão / Painel):** diferenciando-se do *Among Us* comercial, o professor atua como observador administrativo fora do elenco de jogadores jogáveis, recebendo canal agregado das até 4 salas (`attemptLogs` e eventos públicos) sem vazar papéis no Telão projetado durante a partida.
