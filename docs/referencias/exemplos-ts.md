# Exemplos e Estruturas TypeScript Originais — Operação Nave Skeld

Este documento reúne esboços arquiteturais **100% originais em TypeScript** para a evolução do projeto **Operação Nave Skeld** (Etapa 3 — multiplayer em sala de aula com Chromebooks e Supabase), reaproveitando diretamente os contratos de `src/types/game.ts`, `src/data/skeldMap.ts` e `src/engine/rules.ts`.

> **Referências estudadas (`SkeldJS/SkeldJS`, `GPL-3.0`, sem cópia de código ou assets):**
> - `packages/core/lib/StatefulRoom.ts` (gestão de sala e contagem de progresso)
> - `packages/core/lib/logic/normal/Flow.ts` (fluxo de fases da partida)
> - `packages/core/lib/objects/ShipStatus.ts` e `SkeldShipStatus.ts` (metadados de mapa e sistemas)
> - `packages/core/lib/objects/MeetingHud.ts` (estados de reunião e votação)
> - `packages/core/lib/objects/NetworkedPlayerInfo.ts` (separação público vs. estado privado)

---

## 1. Gerenciamento de Até 4 Salas (`MAX_ROOMS = 4`)

Em aula, o professor gerencia até `4` equipes simultâneas (`7–12` alunos por sala; teto `48` alunos + `1` Telão do professor $\approx 49$ conexões). Abaixo, um gerenciador tipado que controla criação, índice por código `SKD-XXXX`, limites de capacidade e projeção enxuta para o Telão sem vazar `PlayerSecret`.

```typescript
import {
  MatchPhase,
  MatchRoomState,
  MissionModule,
  PlayerPublic,
  RoomConfig,
} from '../../src/types/game';
import {
  IDEAL_MAX_PLAYERS,
  IDEAL_MIN_PLAYERS,
  MAX_PLAYERS_HARD,
  MAX_ROOMS,
  MIN_PLAYERS_HARD,
} from '../../src/engine/rules';

export interface TeacherRoomCardSummary {
  roomId: string;
  code: string;
  label: string;
  phase: MatchPhase;
  missionModule: MissionModule;
  totalPlayers: number;
  aliveCount: number;
  ghostOrEjectedCount: number;
  completedTaskBlocks: number;
  totalTaskBlocks: number;
  hasActiveSabotage: boolean;
  capacityBand: 'below_min' | 'below_ideal' | 'ideal' | 'above_ideal' | 'full';
}

export interface RoomHubRegistry {
  readonly maxRooms: number;
  roomsById: Map<string, MatchRoomState>;
  roomIdByCode: Map<string, string>;
}

export function createRoomHubRegistry(): RoomHubRegistry {
  return {
    maxRooms: MAX_ROOMS,
    roomsById: new Map(),
    roomIdByCode: new Map(),
  };
}

export function registerRoomInHub(
  hub: RoomHubRegistry,
  room: MatchRoomState,
): { ok: true } | { ok: false; reason: string } {
  if (hub.roomsById.size >= hub.maxRooms && !hub.roomsById.has(room.roomId)) {
    return {
      ok: false,
      reason: `Limite máximo de ${hub.maxRooms} salas simultâneas atingido.`,
    };
  }
  const normalizedCode = room.code.trim().toUpperCase();
  if (hub.roomIdByCode.has(normalizedCode) && hub.roomIdByCode.get(normalizedCode) !== room.roomId) {
    return { ok: false, reason: `Código de sala duplicado: ${normalizedCode}.` };
  }

  hub.roomsById.set(room.roomId, room);
  hub.roomIdByCode.set(normalizedCode, room.roomId);
  return { ok: true };
}

export function unregisterRoomFromHub(hub: RoomHubRegistry, roomId: string): void {
  const existing = hub.roomsById.get(roomId);
  if (!existing) return;
  hub.roomIdByCode.delete(existing.code.trim().toUpperCase());
  hub.roomsById.delete(roomId);
}

export function resolveRoomByCode(
  hub: RoomHubRegistry,
  rawCode: string,
): MatchRoomState | null {
  const id = hub.roomIdByCode.get(rawCode.trim().toUpperCase());
  return id ? hub.roomsById.get(id) ?? null : null;
}

export function classifyRoomCapacity(
  playerCount: number,
): TeacherRoomCardSummary['capacityBand'] {
  if (playerCount < MIN_PLAYERS_HARD) return 'below_min';
  if (playerCount < IDEAL_MIN_PLAYERS) return 'below_ideal';
  if (playerCount <= IDEAL_MAX_PLAYERS) return 'ideal';
  if (playerCount < MAX_PLAYERS_HARD) return 'above_ideal';
  return 'full';
}

export function buildTeacherHubProjection(
  hub: RoomHubRegistry,
): TeacherRoomCardSummary[] {
  return Array.from(hub.roomsById.values()).map((room) => {
    const aliveCount = room.players.filter((p) => p.status === 'alive').length;
    return {
      roomId: room.roomId,
      code: room.code,
      label: room.label,
      phase: room.phase,
      missionModule: room.config.missionModule,
      totalPlayers: room.players.length,
      aliveCount,
      ghostOrEjectedCount: room.players.length - aliveCount,
      completedTaskBlocks: room.completedTaskBlocks,
      totalTaskBlocks: room.totalTaskBlocks,
      hasActiveSabotage: Boolean(room.activeSabotage && !room.activeSabotage.resolved),
      capacityBand: classifyRoomCapacity(room.players.length),
    };
  });
}

export function canAcceptNewPlayer(
  room: MatchRoomState,
  configOverride?: Pick<RoomConfig, 'missionModule'>,
): { ok: true } | { ok: false; reason: string } {
  if (room.phase !== 'lobby') {
    return { ok: false, reason: 'Entrada bloqueada: partida já em andamento.' };
  }
  if (room.players.length >= MAX_PLAYERS_HARD) {
    return {
      ok: false,
      reason: `Sala lotada (${MAX_PLAYERS_HARD} jogadores no módulo ${configOverride?.missionModule ?? room.config.missionModule}).`,
    };
  }
  return { ok: true };
}

export function sanitizePlayersForPublicView(players: PlayerPublic[]): Array<
  Omit<PlayerPublic, 'completedTaskIds' | 'fakeTaskIds'>
> {
  return players.map(({ completedTaskIds: _c, fakeTaskIds: _f, ...publicFields }) => publicFields);
}
```

---

## 2. Máquina de Estados Tipada (`MatchPhase`)

Inspirada no ciclo de fluxo de `NormalFlowLogicComponent` e `MeetingHud` (`SkeldJS`), a máquina abaixo garante que nenhuma transição ilegal ocorra no cliente ou em *edge workers*, exigindo guardas explícitas sobre `MatchRoomState`.

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> role_reveal: "START_MATCH (min 4 jogadores)"
  role_reveal --> playing: "FINISH_ROLE_REVEAL"
  playing --> meeting_discussion: "CALL_MEETING"
  playing --> ended: "VICTORY_OR_SABOTAGE_EXPIRED"
  meeting_discussion --> meeting_voting: "OPEN_VOTING"
  meeting_voting --> ejection: "FINALIZE_VOTING"
  ejection --> playing: "RESUME_MATCH"
  ejection --> ended: "VICTORY_REACHED"
  ended --> lobby: "RESET_TO_LOBBY"
```

```typescript
import { MatchPhase, MatchRoomState, PlayerRole, RoomSectorId } from '../../src/types/game';
import { MIN_PLAYERS_HARD, checkVictory } from '../../src/engine/rules';

export const VALID_PHASE_TRANSITIONS: Record<MatchPhase, readonly MatchPhase[]> = {
  lobby: ['role_reveal'],
  role_reveal: ['playing'],
  playing: ['meeting_discussion', 'ended'],
  meeting_discussion: ['meeting_voting', 'ended'],
  meeting_voting: ['ejection', 'ended'],
  ejection: ['playing', 'ended'],
  ended: ['lobby'],
};

export type MatchTransitionEvent =
  | { type: 'START_MATCH'; requestedByTeacher: boolean; now: number }
  | { type: 'FINISH_ROLE_REVEAL' }
  | {
      type: 'CALL_MEETING';
      callerId: string;
      reason: 'body_report' | 'emergency_button';
      sectorId: RoomSectorId;
    }
  | { type: 'OPEN_VOTING'; now: number }
  | { type: 'FINALIZE_VOTING'; now: number }
  | { type: 'RESUME_AFTER_EJECTION' }
  | { type: 'FORCE_END'; winner: PlayerRole; reason: string }
  | { type: 'RESET_TO_LOBBY' };

export type TransitionOutcome =
  | { ok: true; nextPhase: MatchPhase; reason: string }
  | { ok: false; error: string };

export function isTransitionAllowed(from: MatchPhase, to: MatchPhase): boolean {
  return VALID_PHASE_TRANSITIONS[from].includes(to);
}

export function evaluatePhaseTransition(
  room: MatchRoomState,
  event: MatchTransitionEvent,
): TransitionOutcome {
  switch (event.type) {
    case 'START_MATCH': {
      if (!isTransitionAllowed(room.phase, 'role_reveal')) {
        return { ok: false, error: `Não é possível iniciar a partir da fase ${room.phase}.` };
      }
      if (!event.requestedByTeacher) {
        return { ok: false, error: 'Somente o professor pode iniciar a partida.' };
      }
      if (room.players.length < MIN_PLAYERS_HARD) {
        return { ok: false, error: `Mínimo de ${MIN_PLAYERS_HARD} jogadores não atingido.` };
      }
      return { ok: true, nextPhase: 'role_reveal', reason: 'Papéis sorteados.' };
    }

    case 'FINISH_ROLE_REVEAL': {
      if (!isTransitionAllowed(room.phase, 'playing')) {
        return { ok: false, error: 'Fase atual não é role_reveal.' };
      }
      return { ok: true, nextPhase: 'playing', reason: 'Exploração iniciada.' };
    }

    case 'CALL_MEETING': {
      if (!isTransitionAllowed(room.phase, 'meeting_discussion')) {
        return { ok: false, error: 'Reunião permitida apenas durante playing.' };
      }
      if (
        event.reason === 'emergency_button' &&
        room.activeSabotage &&
        !room.activeSabotage.resolved
      ) {
        return { ok: false, error: 'Botão bloqueado enquanto houver sabotagem ativa.' };
      }
      return {
        ok: true,
        nextPhase: 'meeting_discussion',
        reason: `Reunião convocada no setor ${event.sectorId}.`,
      };
    }

    case 'OPEN_VOTING': {
      if (!isTransitionAllowed(room.phase, 'meeting_voting') || !room.meeting) {
        return { ok: false, error: 'Discussão não está ativa.' };
      }
      if (event.now < room.meeting.discussionEndsAt) {
        return { ok: false, error: 'Tempo mínimo de discussão ainda em andamento.' };
      }
      return { ok: true, nextPhase: 'meeting_voting', reason: 'Urna de votação aberta.' };
    }

    case 'FINALIZE_VOTING': {
      if (!isTransitionAllowed(room.phase, 'ejection') || !room.meeting) {
        return { ok: false, error: 'Votação não está ativa.' };
      }
      return { ok: true, nextPhase: 'ejection', reason: 'Apuração concluída.' };
    }

    case 'RESUME_AFTER_EJECTION': {
      if (room.phase !== 'ejection') {
        return { ok: false, error: 'Partida não está na fase de ejeção.' };
      }
      const victory = checkVictory(
        room.players,
        room.secrets,
        room.completedTaskBlocks,
        room.totalTaskBlocks,
        false,
      );
      return victory
        ? { ok: true, nextPhase: 'ended', reason: victory.reason }
        : { ok: true, nextPhase: 'playing', reason: 'Retorno à exploração da Skeld.' };
    }

    case 'FORCE_END': {
      if (!isTransitionAllowed(room.phase, 'ended')) {
        return { ok: false, error: `A fase ${room.phase} já está encerrada ou no lobby.` };
      }
      return { ok: true, nextPhase: 'ended', reason: event.reason };
    }

    case 'RESET_TO_LOBBY': {
      if (!isTransitionAllowed(room.phase, 'lobby')) {
        return { ok: false, error: 'Reinício completo permitido somente após ended.' };
      }
      return { ok: true, nextPhase: 'lobby', reason: 'Sala devolvida ao Lobby.' };
    }
  }
}
```

---

## 3. Sincronização via Supabase Realtime (`Presence`, `Broadcast`, `postgres_changes` Seletivos)

Para operar confortavelmente dentro dos limites do **Supabase Free** (`200` conexões simultâneas, `100` msg/s, `2M` entregas/mês):
1. **Cada aluno abre apenas 1 socket** multiplexando até 2 canais lógicos (`room:${roomId}` para estado público + presença, e `ghost:${roomId}` **somente** se `status !== 'alive'`).
2. **`Presence`** carrega apenas metadados mínimos (`playerId`, `status`, `onlineAt`), com debounce no cliente.
3. **`Broadcast`** transporta eventos efêmeros sem gravação em disco (ex.: pista visual de caminhada no corredor, *typing* em reunião).
4. **`postgres_changes`** assina apenas tabelas críticas filtradas por `room_id=eq.${roomId}`, evitando *broadcast* de posição contínua (pois nosso mapa é discreto em 9 setores).
5. **Telão do Professor** usa um **canal agregado único** (`teacher:hub:${teacherId}`) ou assinatura por lote das até `4` salas ativas, evitando multiplicar conexões por aba.

```typescript
import {
  ChatMessage,
  MatchPhase,
  PlayerRole,
  PlayerSecret,
  PlayerStatus,
  RoomSectorId,
  SabotageId,
} from '../../src/types/game';

/** Estado privado hidratado via RPC get_my_player_state (nunca via SELECT aberto) */
export interface PrivatePlayerSelfState {
  playerId: string;
  secret: Pick<PlayerSecret, 'role' | 'lastKillAt' | 'lastSabotageAt' | 'lastChatAt'>;
  coImpostorIds: string[]; // vazio para 'crewmate'
  ownRoleLabel: PlayerRole;
}

/** Payload enxuto de Presence (sem role ou dados pesados) */
export interface RoomPresencePayload {
  playerId: string;
  status: PlayerStatus;
  onlineAt: string;
  deviceKind: 'chromebook' | 'tablet' | 'teacher_board';
}

/** Eventos efêmeros de Broadcast (não persistem no Postgres) */
export type RoomBroadcastEvent =
  | {
      event: 'corridor_step_hint';
      payload: {
        playerId: string;
        fromSector: RoomSectorId;
        toSector: RoomSectorId;
        startedAtMs: number;
      };
    }
  | {
      event: 'meeting_typing';
      payload: {
        playerId: string;
        isTyping: boolean;
      };
    }
  | {
      event: 'sabotage_pulse';
      payload: {
        sabotageId: SabotageId;
        sectorId: RoomSectorId;
      };
    };

/** Interface mínima compatível com @supabase/supabase-js RealtimeChannel */
export interface RealtimeChannelLike {
  on(
    type: 'presence',
    filter: { event: 'sync' | 'join' | 'leave' },
    cb: (payload: unknown) => void,
  ): this;
  on(
    type: 'broadcast',
    filter: { event: RoomBroadcastEvent['event'] },
    cb: (msg: { payload: RoomBroadcastEvent['payload'] }) => void,
  ): this;
  on(
    type: 'postgres_changes',
    filter: {
      event: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
      schema: 'public';
      table: string;
      filter?: string;
    },
    cb: (payload: { new: Record<string, unknown>; old: Record<string, unknown> }) => void,
  ): this;
  subscribe(cb?: (status: string) => void): this;
  track(payload: RoomPresencePayload): Promise<unknown>;
  send(msg: {
    type: 'broadcast';
    event: RoomBroadcastEvent['event'];
    payload: RoomBroadcastEvent['payload'];
  }): Promise<unknown>;
  unsubscribe(): Promise<unknown>;
}

export interface RoomSyncCallbacks {
  onPhaseChanged: (phase: MatchPhase, completedBlocks: number, totalBlocks: number) => void;
  onPlayerUpdated: (playerId: string, sectorId: RoomSectorId, status: PlayerStatus) => void;
  onChatInserted: (message: ChatMessage, channel: 'meeting_alive' | 'ghost') => void;
  onCorridorHint: (hint: Extract<RoomBroadcastEvent, { event: 'corridor_step_hint' }>['payload']) => void;
  onPresenceSynced: (onlinePlayerIds: string[]) => void;
}

export class SkeldRealtimeCoordinator {
  private roomChannel: RealtimeChannelLike | null = null;
  private ghostSubscribed = false;

  constructor(
    private readonly createChannel: (topic: string, opts?: { private?: boolean }) => RealtimeChannelLike,
    private readonly callbacks: RoomSyncCallbacks,
  ) {}

  connectToRoom(roomId: string, me: RoomPresencePayload): void {
    const channel = this.createChannel(`room:${roomId}`);

    // 1. Presence enxuto (detecção de queda de Wi-Fi em Chromebooks)
    channel.on('presence', { event: 'sync' }, () => {
      this.callbacks.onPresenceSynced([me.playerId]);
    });

    // 2. Broadcast efêmero para fluidez visual entre setores
    channel.on('broadcast', { event: 'corridor_step_hint' }, ({ payload }) => {
      this.callbacks.onCorridorHint(payload as Extract<RoomBroadcastEvent, { event: 'corridor_step_hint' }>['payload']);
    });

    // 3. postgres_changes seletivos por room_id (estado crítico)
    channel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
      ({ new: row }) => {
        this.callbacks.onPhaseChanged(
          row.phase as MatchPhase,
          Number(row.completed_task_blocks ?? 0),
          Number(row.total_task_blocks ?? 0),
        );
      },
    );

    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'match_players', filter: `room_id=eq.${roomId}` },
      ({ new: row }) => {
        if (!row.id) return;
        this.callbacks.onPlayerUpdated(
          String(row.id),
          row.sector_id as RoomSectorId,
          row.status as PlayerStatus,
        );
      },
    );

    // Chat filtrado no Postgres pela política RLS (vivos só recebem 'meeting_alive')
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'meeting_messages', filter: `room_id=eq.${roomId}` },
      ({ new: row }) => {
        const ch = (row.channel as 'meeting_alive' | 'ghost') ?? 'meeting_alive';
        if (ch === 'ghost' && !this.ghostSubscribed) return;
        this.callbacks.onChatInserted(
          {
            id: String(row.id),
            senderId: String(row.sender_id),
            senderName: String(row.sender_name),
            suitColorId: String(row.suit_color_id),
            text: String(row.body),
            timestamp: Date.parse(String(row.created_at)),
          },
          ch,
        );
      },
    );

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track(me);
      }
    });

    this.roomChannel = channel;
    this.ghostSubscribed = me.status !== 'alive';
  }

  enableGhostChannel(): void {
    this.ghostSubscribed = true;
  }

  async broadcastCorridorStep(
    playerId: string,
    fromSector: RoomSectorId,
    toSector: RoomSectorId,
  ): Promise<void> {
    if (!this.roomChannel) return;
    await this.roomChannel.send({
      type: 'broadcast',
      event: 'corridor_step_hint',
      payload: { playerId, fromSector, toSector, startedAtMs: Date.now() },
    });
  }

  async disconnect(): Promise<void> {
    if (this.roomChannel) {
      await this.roomChannel.unsubscribe();
      this.roomChannel = null;
    }
    this.ghostSubscribed = false;
  }
}
```

---

## 4. Estruturas de Dados para o Mapa React/SVG (`viewBox="0 0 960 540"`)

Estas estruturas complementam `SKELD_SECTORS` e `SKELD_CORRIDORS` (`src/data/skeldMap.ts`) e `src/components/SkeldMap.tsx` **sem copiar nenhum sprite, imagem ou asset externo**. Toda geometria é original para SVG/React.

### 4.1 Metadados Estendidos dos 9 Setores

```typescript
import { SKELD_SECTORS, SectorMeta } from '../../src/data/skeldMap';
import { RoomSectorId } from '../../src/types/game';

export interface SvgPoint {
  x: number;
  y: number;
}

export interface SectorRenderMetadata extends SectorMeta {
  /** Centro geométrico usado para corredores e trajetória de animação */
  center: SvgPoint;
  /** Âncora do ícone/botão interativo da tarefa ou emergência no setor */
  actionConsoleAnchor: SvgPoint;
  /** Âncora reservada para corpos não reportados sem cobrir o rótulo */
  bodyDropAnchor: SvgPoint;
  /** Grade local de deslocamentos (até 12 avatares sem sobreposição) */
  avatarSlotOffsets: readonly SvgPoint[];
  /** Cor de acento temática do setor na UI React/SVG */
  accentHex: string;
}

const DEFAULT_AVATAR_OFFSETS: readonly SvgPoint[] = [
  { x: -38, y: -14 }, { x: 0, y: -14 }, { x: 38, y: -14 },
  { x: -38, y: 18 },  { x: 0, y: 18 },  { x: 38, y: 18 },
  { x: -56, y: 2 },   { x: 56, y: 2 },  { x: -20, y: 38 },
  { x: 20, y: 38 },   { x: -20, y: -32 }, { x: 20, y: -32 },
];

const SECTOR_ACCENTS: Record<RoomSectorId, string> = {
  cafeteria: '#38BDF8',
  armazem: '#F59E0B',
  motores: '#FB7185',
  navegacao: '#22D3EE',
  eletrica: '#FACC15',
  reator: '#A855F7',
  hangares: '#34D399',
  comunicacoes: '#60A5FA',
  medbay: '#2DD4BF',
};

export const SKELD_RENDER_META: Record<RoomSectorId, SectorRenderMetadata> = (
  Object.keys(SKELD_SECTORS) as RoomSectorId[]
).reduce((acc, sectorId) => {
  const base = SKELD_SECTORS[sectorId];
  const cx = Math.round(base.x + base.width / 2);
  const cy = Math.round(base.y + base.height / 2);
  acc[sectorId] = {
    ...base,
    center: { x: cx, y: cy },
    actionConsoleAnchor: { x: base.x + base.width - 22, y: base.y + 24 },
    bodyDropAnchor: { x: base.x + 24, y: base.y + base.height - 22 },
    avatarSlotOffsets: DEFAULT_AVATAR_OFFSETS,
    accentHex: SECTOR_ACCENTS[sectorId],
  };
  return acc;
}, {} as Record<RoomSectorId, SectorRenderMetadata>);
```

### 4.2 Estados de Animação por Personagem (Derivados no Cliente)

Em vez de transmitir coordenadas `(x, y)` por rede, o cliente interpola visualmente a transição entre `fromSector` e `toSector` ao longo da aresta de `SKELD_CORRIDORS` por ~450 ms sempre que `PlayerPublic.sectorId` muda.

```typescript
import { PlayerPublic, PlayerStatus, RoomSectorId } from '../../src/types/game';

export type CharacterAnimState =
  | 'idle'
  | 'walking_corridor'
  | 'working_task'
  | 'reporting'
  | 'ghost_floating'
  | 'ejected_spin';

export interface CharacterVisualState {
  playerId: string;
  animState: CharacterAnimState;
  renderPos: { x: number; y: number };
  facing: 'left' | 'right';
  opacity: number;
  transitionFromSector?: RoomSectorId;
  transitionToSector?: RoomSectorId;
  transitionProgress: number; // 0..1
}

export function deriveCharacterVisualState(
  player: PlayerPublic,
  slotIndexInSector: number,
  options: {
    previousSector?: RoomSectorId;
    transitionProgress?: number;
    isSolvingTask?: boolean;
    isReporting?: boolean;
    viewerStatus: PlayerStatus;
  },
): CharacterVisualState {
  const targetMeta = SKELD_RENDER_META[player.sectorId];
  const offset =
    targetMeta.avatarSlotOffsets[slotIndexInSector % targetMeta.avatarSlotOffsets.length];
  const targetPoint = {
    x: targetMeta.center.x + offset.x,
    y: targetMeta.center.y + offset.y,
  };

  if (player.status === 'ejected') {
    return {
      playerId: player.id,
      animState: 'ejected_spin',
      renderPos: targetPoint,
      facing: 'right',
      opacity: options.viewerStatus === 'alive' ? 0 : 0.42,
      transitionProgress: 1,
    };
  }

  if (player.status === 'ghost') {
    return {
      playerId: player.id,
      animState: 'ghost_floating',
      renderPos: targetPoint,
      facing: 'right',
      // Jogadores vivos não enxergam fantasmas no mapa tático
      opacity: options.viewerStatus === 'alive' ? 0 : 0.55,
      transitionProgress: 1,
    };
  }

  const t = Math.max(0, Math.min(1, options.transitionProgress ?? 1));
  if (options.previousSector && options.previousSector !== player.sectorId && t < 1) {
    const fromCenter = SKELD_RENDER_META[options.previousSector].center;
    return {
      playerId: player.id,
      animState: 'walking_corridor',
      renderPos: {
        x: fromCenter.x + (targetPoint.x - fromCenter.x) * t,
        y: fromCenter.y + (targetPoint.y - fromCenter.y) * t,
      },
      facing: targetPoint.x >= fromCenter.x ? 'right' : 'left',
      opacity: 1,
      transitionFromSector: options.previousSector,
      transitionToSector: player.sectorId,
      transitionProgress: t,
    };
  }

  const animState: CharacterAnimState = options.isReporting
    ? 'reporting'
    : options.isSolvingTask
      ? 'working_task'
      : 'idle';

  return {
    playerId: player.id,
    animState,
    renderPos: targetPoint,
    facing: 'right',
    opacity: 1,
    transitionProgress: 1,
  };
}
```

### 4.3 Camadas de Renderização (`Sorting Layers`) e Áreas Clicáveis SVG

No SVG declarativo do React (`SkeldMap.tsx`), a ordem de pintura segue a ordem do DOM. Definir constantes numéricas de `SortingLayer` garante consistência entre camadas, ordenação por eixo Y para avatares vivos e *hitboxes* acessíveis ($\ge 44\text{ px}$ para Chromebooks e tablets).

```typescript
import { areSectorsAdjacent } from '../../src/data/skeldMap';
import { RoomSectorId, SabotageState } from '../../src/types/game';

export const SKELD_SORTING_LAYERS = {
  BACKGROUND_GRID: 10,
  SHIP_HULL: 20,
  CORRIDORS: 30,
  SECTOR_SURFACES: 40,
  SECTOR_HITBOXES: 45,
  BODIES_ON_FLOOR: 50,
  SABOTAGE_FX: 60,
  ALIVE_AVATARS_YSORT: 70,
  GHOST_AVATARS: 80,
  SECTOR_BADGES: 90,
  TACTICAL_OVERLAY: 100,
} as const;

export type SkeldSortingLayerKey = keyof typeof SKELD_SORTING_LAYERS;

export type SectorInteractionState =
  | 'current'
  | 'adjacent'
  | 'unreachable'
  | 'sabotaged_alert';

export interface SectorHitboxSpec {
  sectorId: RoomSectorId;
  shape: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
  minTouchTargetPx: 44;
  interactionState: SectorInteractionState;
  clickable: boolean;
  cursor: 'pointer' | 'default' | 'not-allowed';
  ariaLabel: string;
}

export function buildSectorHitboxes(
  currentSectorId: RoomSectorId,
  activeSabotage: SabotageState | null,
  playerCanMove: boolean,
): SectorHitboxSpec[] {
  return (Object.keys(SKELD_RENDER_META) as RoomSectorId[]).map((sectorId) => {
    const meta = SKELD_RENDER_META[sectorId];
    const isCurrent = sectorId === currentSectorId;
    const isAdjacent = !isCurrent && areSectorsAdjacent(currentSectorId, sectorId);
    const isSabotaged = Boolean(
      activeSabotage && !activeSabotage.resolved && activeSabotage.sectorId === sectorId,
    );

    let interactionState: SectorInteractionState = 'unreachable';
    if (isSabotaged) interactionState = 'sabotaged_alert';
    else if (isCurrent) interactionState = 'current';
    else if (isAdjacent) interactionState = 'adjacent';

    const clickable = playerCanMove && isAdjacent;

    return {
      sectorId,
      shape: 'rect',
      x: meta.x,
      y: meta.y,
      width: Math.max(44, meta.width),
      height: Math.max(44, meta.height),
      rx: 14,
      minTouchTargetPx: 44,
      interactionState,
      clickable,
      cursor: clickable ? 'pointer' : isCurrent ? 'default' : 'not-allowed',
      ariaLabel: isCurrent
        ? `${meta.name}: setor atual`
        : isAdjacent
          ? `Mover para ${meta.name}`
          : `${meta.name}: fora de alcance direto`,
    };
  });
}

/** Ordena avatares vivos por coordenada Y para profundidade 2.5D consistente */
export function sortVisualCharactersForLayer(
  characters: readonly CharacterVisualState[],
): CharacterVisualState[] {
  return [...characters]
    .filter((c) => c.opacity > 0)
    .sort((a, b) => {
      const aIsGhost = a.animState === 'ghost_floating' || a.animState === 'ejected_spin';
      const bIsGhost = b.animState === 'ghost_floating' || b.animState === 'ejected_spin';
      if (aIsGhost !== bIsGhost) return aIsGhost ? 1 : -1;
      return a.renderPos.y - b.renderPos.y;
    });
}
```
