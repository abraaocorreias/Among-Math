import {
  MatchPhase,
  MatchRoomState,
  PlayerRole,
  RoomConfig,
  RoomSectorId,
  SabotageId,
} from '../types/game';
import { LocalHubState } from './localMatchEngine';
import { UNIFIED_TOPIC_LABEL, UnifiedTopicKey, unifiedTopicForLog } from '../game/topics';

export interface TelaoActiveSabotage {
  id: SabotageId;
  sectorId: RoomSectorId;
  title: string;
  expiresAt: number;
}

export interface TelaoRoomCardData {
  roomId: string;
  label: string;
  code: string;
  codeHidden: boolean;
  phase: MatchPhase;
  isPaused: boolean;
  missionModule: RoomConfig['missionModule'];
  completedTaskBlocks: number;
  totalTaskBlocks: number;
  playerCount: number;
  livingCrewCount: number;
  impostorsRemaining: number;
  eliminatedCount: number;
  ejectedCount: number;
  meetingsHeld: number;
  winner: PlayerRole | null;
  victoryReason: string | null;
  startedAt: number | null;
  activeSabotage: TelaoActiveSabotage | null;
}

export interface TelaoTopicStat {
  mathTopic: string;
  /** Tema unificado (0009): potenciacao | radiciacao | proporcao | tales | integrada | outros. */
  topicKey?: string;
  attempts: number;
  correct: number;
  accuracyPct: number;
}

export interface TelaoEventItem {
  id: string;
  roomId: string;
  roomLabel: string;
  tone: 'info' | 'warning' | 'danger' | 'success';
  text: string;
  timestamp: number;
}

export interface TelaoPublicSnapshot {
  ok: boolean;
  serverNow: number;
  hubId: string;
  title: string;
  broadcast: { text: string; sentAt: number } | null;
  rooms: TelaoRoomCardData[];
  topics: TelaoTopicStat[];
  events: TelaoEventItem[];
}

export interface RankedTelaoRoom {
  room: TelaoRoomCardData;
  taskPct: number;
  crewWinScore: number;
  impostorThreat: number;
}

/**
 * Fórmula transparente "Quem está mais perto de vencer (Tripulação)"
 *   1. Critério primário (peso 1000 por %): porcentagem da Barra de Tasks (`0..100` -> `0..100_000`)
 *   2. 1º Desempate (peso 0..100): razão de tripulantes vivos (`livingCrew / totalCrewBase`)
 *   3. 2º Desempate (peso 0..60): estabilidade (sem sabotagem ativa = +40, e quanto mais cedo na partida mais margem = 0..20)
 * Partida já vencida pelos tripulantes recebe 200_000; vencida pelos impostores recebe -1.
 */
export function computeCrewWinScore(room: TelaoRoomCardData, nowMs = Date.now()): number {
  if (room.phase === 'ended' && room.winner === 'crewmate') return 200_000;
  if (room.phase === 'ended' && room.winner === 'impostor') return -1;

  const taskPct =
    room.totalTaskBlocks > 0
      ? Math.min(100, (room.completedTaskBlocks / room.totalTaskBlocks) * 100)
      : 0;

  const totalCrewAtStart = Math.max(1, room.playerCount - Math.max(1, room.impostorsRemaining));
  const livingRatio = Math.min(1, room.livingCrewCount / totalCrewAtStart);
  const sabotageBonus = room.activeSabotage ? 0 : 40;
  const elapsedMinutes = room.startedAt ? Math.max(0, (nowMs - room.startedAt) / 60000) : 0;
  const timeMarginBonus = room.startedAt ? Math.max(0, Math.round(20 - Math.min(20, elapsedMinutes))) : 20;

  return Math.round(taskPct * 1000 + livingRatio * 100 + sabotageBonus + timeMarginBonus);
}

/**
 * Medidor "Ameaça dos Impostores" (0..100):
 *  - Base na proporção `impostorsRemaining / max(1, livingCrewCount)` (quando = 1, risco de vitória imediata = 75)
 *  - +25 se houver sabotagem ativa sem desarme
 *  - 100 se Impostores venceram; 0 se todos os Impostores foram ejetados ou Tripulação venceu
 */
export function computeImpostorThreat(room: TelaoRoomCardData): number {
  if (room.phase === 'ended' && room.winner === 'impostor') return 100;
  if (room.phase === 'ended' && room.winner === 'crewmate') return 0;
  if (room.phase === 'lobby' || room.impostorsRemaining <= 0) return 0;

  const ratio = Math.min(1, room.impostorsRemaining / Math.max(1, room.livingCrewCount));
  const ratioScore = Math.round(ratio * 75);
  const sabotageScore = room.activeSabotage ? 25 : 0;
  return Math.max(5, Math.min(100, ratioScore + sabotageScore));
}

export function rankTelaoRooms(rooms: TelaoRoomCardData[], nowMs = Date.now()): RankedTelaoRoom[] {
  return rooms
    .map((room) => {
      const taskPct =
        room.totalTaskBlocks > 0
          ? Math.round((room.completedTaskBlocks / room.totalTaskBlocks) * 100)
          : 0;
      return {
        room,
        taskPct,
        crewWinScore: computeCrewWinScore(room, nowMs),
        impostorThreat: computeImpostorThreat(room),
      };
    })
    .sort((a, b) => b.crewWinScore - a.crewWinScore);
}

/**
 * Converte LocalHubState em snapshot público 100% sem spoilers (para modo DEV/demo).
 */
export function buildLocalTelaoSnapshot(hub: LocalHubState, nowMs = Date.now()): TelaoPublicSnapshot {
  const roomsList = hub.roomOrder
    .map((id) => hub.rooms[id])
    .filter((r): r is MatchRoomState => Boolean(r));

  const rooms: TelaoRoomCardData[] = roomsList.map((r) => {
    const livingCrewCount = r.players.filter(
      (p) => p.status === 'alive' && r.secrets[p.id]?.role !== 'impostor',
    ).length;
    const impostorsRemaining =
      r.phase === 'lobby'
        ? r.config.impostorCount
        : r.players.filter(
            (p) => p.status === 'alive' && r.secrets[p.id]?.role === 'impostor',
          ).length;

    return {
      roomId: r.roomId,
      label: r.label,
      code: r.codeHidden ? 'OCULTO' : r.code,
      codeHidden: Boolean(r.codeHidden),
      phase: r.phase,
      isPaused: Boolean(r.isPaused),
      missionModule: r.config.missionModule,
      completedTaskBlocks: r.completedTaskBlocks,
      totalTaskBlocks: r.totalTaskBlocks,
      playerCount: r.players.length,
      livingCrewCount,
      impostorsRemaining,
      eliminatedCount: r.players.filter((p) => p.status === 'ghost').length,
      ejectedCount: r.players.filter((p) => p.status === 'ejected').length,
      meetingsHeld: r.meeting ? 1 : 0,
      winner: r.winner,
      victoryReason: r.victoryReason,
      startedAt: r.startedAt,
      activeSabotage:
        r.activeSabotage && !r.activeSabotage.resolved
          ? {
              id: r.activeSabotage.id,
              sectorId: r.activeSabotage.sectorId,
              title: r.activeSabotage.title,
              expiresAt: r.activeSabotage.expiresAt,
            }
          : null,
    };
  });

  // Agregado por tópico sem nomes de alunos
  const topicAgg = new Map<UnifiedTopicKey, { attempts: number; correct: number }>();
  for (const r of roomsList) {
    for (const log of r.attemptLogs) {
      const topic = unifiedTopicForLog(log.taskId, log.mathTopic);
      const cur = topicAgg.get(topic) ?? { attempts: 0, correct: 0 };
      cur.attempts += 1;
      if (log.isCorrect) cur.correct += 1;
      topicAgg.set(topic, cur);
    }
  }

  const topics: TelaoTopicStat[] = [...topicAgg.entries()].map(([key, st]) => ({
    mathTopic: UNIFIED_TOPIC_LABEL[key],
    topicKey: key,
    attempts: st.attempts,
    correct: st.correct,
    accuracyPct: st.attempts > 0 ? Math.round((st.correct / st.attempts) * 100) : 0,
  }));

  // Apenas mensagens agregadas de sala sem spoilers/nomes
  const events: TelaoEventItem[] = [];
  for (const r of roomsList) {
    if (r.activeSabotage && !r.activeSabotage.resolved) {
      events.push({
        id: `sab_${r.roomId}`,
        roomId: r.roomId,
        roomLabel: r.label,
        tone: 'danger',
        text: `Sabotagem em ${r.label}: ${r.activeSabotage.title}!`,
        timestamp: nowMs,
      });
    }
    if (r.phase === 'meeting_discussion' || r.phase === 'meeting_voting') {
      events.push({
        id: `meet_${r.roomId}`,
        roomId: r.roomId,
        roomLabel: r.label,
        tone: 'warning',
        text:
          r.meeting?.reason === 'body_report'
            ? `Corpo reportado em ${r.label}!`
            : `Reunião de emergência na ${r.label}!`,
        timestamp: r.meeting?.startedAt ?? nowMs,
      });
    }
    if (r.totalTaskBlocks > 0 && r.completedTaskBlocks / r.totalTaskBlocks >= 0.7) {
      events.push({
        id: `prog_${r.roomId}`,
        roomId: r.roomId,
        roomLabel: r.label,
        tone: 'success',
        text: `${r.label} alcançou ${Math.round((r.completedTaskBlocks / r.totalTaskBlocks) * 100)}% das tasks!`,
        timestamp: nowMs - 1000,
      });
    }
  }

  const bcRoom = roomsList.find(
    (r) => r.broadcastShowOnTelao !== false && r.broadcastMessage?.trim(),
  );

  return {
    ok: true,
    serverNow: nowMs,
    hubId: 'local-hub',
    title: 'Operação Nave Skeld — Turma',
    broadcast: bcRoom?.broadcastMessage ? { text: bcRoom.broadcastMessage, sentAt: nowMs } : null,
    rooms,
    topics,
    events: events.slice(0, 12),
  };
}

function csvCell(val: string | number | null | undefined): string {
  const s = String(val ?? '');
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildGradebookCsv(rooms: MatchRoomState[]): string {
  const header = ['equipe', 'codigo', 'aluno', 'status', 'tasks_concluidas', 'tentativas', 'acertos', 'erros', 'aproveitamento_pct'].join(',');
  const rows: string[] = [header];

  for (const r of rooms) {
    for (const p of r.players) {
      const logs = r.attemptLogs.filter((l) => l.playerId === p.id);
      const correct = logs.filter((l) => l.isCorrect).length;
      const errors = logs.length - correct;
      const pct = logs.length > 0 ? Math.round((correct / logs.length) * 100) : 0;
      rows.push(
        [
          csvCell(r.label),
          csvCell(r.code),
          csvCell(p.name),
          csvCell(p.isAbsent ? 'ausente' : p.status),
          csvCell(p.completedTaskIds.length),
          csvCell(logs.length),
          csvCell(correct),
          csvCell(errors),
          csvCell(pct),
        ].join(','),
      );
    }
  }
  return rows.join('\n');
}
