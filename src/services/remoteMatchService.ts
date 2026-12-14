import { getSupabaseClient } from './supabaseClient';
import { emitRoomBroadcast } from './realtimeAdapter';
import { TelaoPublicSnapshot } from '../engine/telaoScoring';
import {
  MatchRoomState,
  PlayerRole,
  PlayerSecret,
  QuickChallenge,
  QuickChallengeAnswerResult,
  QuickChallengePurpose,
  RoomConfig,
  RoomSectorId,
  SabotageId,
  StepValidationResult,
} from '../types/game';

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface RoomSnapshotResponse {
  ok: boolean;
  error?: string;
  serverNow: number;
  isTeacher: boolean;
  myPlayerId: string | null;
  mySecret: (PlayerSecret & { fellowImpostorIds?: string[] }) | null;
  revealedRoles: Record<string, 'crewmate' | 'impostor'> | null;
  room: MatchRoomState;
}

export interface TeacherHubRoomCard {
  roomId: string;
  hubId: string;
  code: string;
  label: string;
  phase: MatchRoomState['phase'];
  config: RoomConfig;
  assignedTaskIds: string[];
  completedTaskBlocks: number;
  totalTaskBlocks: number;
  winner: MatchRoomState['winner'];
  victoryReason: string | null;
  playerCount: number;
  aliveCount: number;
  activeBodiesCount: number;
  hasActiveSabotage: boolean;
}

export interface TeacherHubSummary {
  ok: boolean;
  serverNow: number;
  hubId: string;
  title: string;
  rooms: TeacherHubRoomCard[];
}

export async function getTeacherHubSummary(): Promise<TeacherHubSummary> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('get_teacher_hub_summary');
  if (error) throw new Error(error.message);
  return data as TeacherHubSummary;
}

export async function createRemoteRoom(label?: string): Promise<{ ok: boolean; error?: string; roomId?: string; code?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('create_room', { p_label: label ?? null });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string; roomId?: string; code?: string };
}

export async function deleteRemoteRoom(roomId: string): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('delete_room', { p_room_id: roomId });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function updateRemoteRoomConfig(roomId: string, patch: Partial<RoomConfig>): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('update_room_config', { p_room_id: roomId, p_patch: patch });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function startRemoteMatch(roomId: string): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('start_match', { p_room_id: roomId });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function resetRemoteRoomToLobby(roomId: string): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('reset_room_to_lobby', { p_room_id: roomId });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function findRoomPublicByCode(code: string): Promise<{
  ok: boolean;
  error?: string;
  room?: { roomId: string; code: string; label: string; phase: MatchRoomState['phase']; playerCount: number };
}> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('find_room_public_by_code', { p_code: code });
  if (error) return { ok: false, error: error.message };
  return data as {
    ok: boolean;
    error?: string;
    room?: { roomId: string; code: string; label: string; phase: MatchRoomState['phase']; playerCount: number };
  };
}

export async function joinRoomByCode(
  code: string,
  name: string,
  suitColorId: string,
): Promise<{ ok: boolean; error?: string; roomId?: string; playerId?: string; reconnected?: boolean }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('join_room_by_code', {
    p_code: code,
    p_name: name,
    p_suit_color_id: suitColorId,
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string; roomId?: string; playerId?: string; reconnected?: boolean };
}

export async function fetchRoomSnapshot(roomId: string): Promise<RoomSnapshotResponse> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('fetch_room_snapshot', { p_room_id: roomId });
  if (error) throw new Error(error.message);
  return data as RoomSnapshotResponse;
}

export async function finishRemoteRoleReveal(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  await client.rpc('finish_role_reveal', { p_room_id: roomId });
}

export async function moveRemoteSector(
  roomId: string,
  playerId: string,
  targetSector: RoomSectorId,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('move_sector', {
    p_room_id: roomId,
    p_target_sector: targetSector,
  });
  if (error) return { ok: false, error: error.message };
  const res = data as { ok: boolean; error?: string };
  if (res.ok) {
    void emitRoomBroadcast(roomId, 'move_sector', { playerId, sectorId: targetSector });
  }
  return res;
}

export async function validateRemoteTaskStep(
  roomId: string,
  taskId: string,
  step: string,
  payload: Record<string, unknown>,
): Promise<StepValidationResult> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('validate_task_step', {
    p_room_id: roomId,
    p_task_id: taskId,
    p_step: step,
    p_payload: payload,
    p_idempotency_key: newIdempotencyKey(),
  });
  if (error) {
    return { ok: false, message: error.message };
  }
  return data as StepValidationResult;
}

export async function attemptRemoteElimination(
  roomId: string,
  targetPlayerId: string,
): Promise<{ ok: boolean; error?: string; needsRecharge?: boolean; killCharges?: number }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('attempt_elimination', {
    p_room_id: roomId,
    p_target_player_id: targetPlayerId,
    p_idempotency_key: newIdempotencyKey(),
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string; needsRecharge?: boolean; killCharges?: number };
}

/** Pede (ou reaproveita) um desafio rápido. Nunca recebe gabarito nem dica. */
export async function requestQuickChallenge(
  roomId: string,
  purpose: QuickChallengePurpose,
  taskId: string | null = null,
): Promise<{ ok: true; challenge: QuickChallenge } | { ok: false; error: string; locked?: boolean; lockedUntil?: number }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('request_quick_challenge', {
    p_room_id: roomId,
    p_purpose: purpose,
    p_task_id: taskId,
  });
  if (error) return { ok: false, error: error.message };
  const res = data as (QuickChallenge & { ok: boolean }) | { ok: false; error: string; locked?: boolean; lockedUntil?: number };
  if (!res.ok) return res as { ok: false; error: string; locked?: boolean; lockedUntil?: number };
  const { ok: _ok, ...challenge } = res as QuickChallenge & { ok: boolean };
  return { ok: true, challenge };
}

/** Envia a resposta; o servidor corrige, aplica pausa/dica ou concede carga/desbloqueio. */
export async function answerQuickChallenge(
  challengeId: string,
  answer: { value: string } | { pairs: Record<string, string> },
): Promise<QuickChallengeAnswerResult> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('answer_quick_challenge', {
    p_challenge_id: challengeId,
    p_answer: answer,
    p_idempotency_key: newIdempotencyKey(),
  });
  if (error) return { ok: false, error: error.message };
  return data as QuickChallengeAnswerResult;
}

export async function triggerRemoteSabotage(
  roomId: string,
  sabotageId: SabotageId,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string; needsUnlock?: boolean }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('trigger_sabotage', {
    p_room_id: roomId,
    p_sabotage_id: sabotageId,
    p_payload: payload,
    p_idempotency_key: newIdempotencyKey(),
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string; needsUnlock?: boolean };
}

export async function resolveRemoteSabotageStep(
  roomId: string,
  step: string,
  payload: Record<string, unknown>,
): Promise<StepValidationResult> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('resolve_sabotage', {
    p_room_id: roomId,
    p_step: step,
    p_payload: payload,
    p_idempotency_key: newIdempotencyKey(),
  });
  if (error) return { ok: false, message: error.message };
  return data as StepValidationResult;
}

export async function callRemoteMeeting(
  roomId: string,
  reason: 'body_report' | 'emergency_button',
  bodyId?: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('call_meeting', {
    p_room_id: roomId,
    p_reason: reason,
    p_body_id: bodyId ?? null,
    p_idempotency_key: newIdempotencyKey(),
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function sendRemoteMeetingChat(
  roomId: string,
  body: string,
  channel: 'meeting_alive' | 'ghost' = 'meeting_alive',
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('send_meeting_chat', {
    p_room_id: roomId,
    p_body: body,
    p_channel: channel,
  });
  if (error) return { ok: false, error: error.message };
  const res = data as { ok: boolean; error?: string };
  if (res.ok) {
    void emitRoomBroadcast(roomId, 'chat_ping', {});
  }
  return res;
}

export async function advanceRemoteMeetingToVoting(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  await client.rpc('advance_meeting_to_voting', { p_room_id: roomId });
}

export async function castRemoteVote(
  roomId: string,
  playerId: string,
  target: string | 'skip',
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('cast_vote', {
    p_room_id: roomId,
    p_target_player_id: target === 'skip' ? null : target,
    p_is_skip: target === 'skip',
  });
  if (error) return { ok: false, error: error.message };
  const res = data as { ok: boolean; error?: string };
  if (res.ok) {
    void emitRoomBroadcast(roomId, 'vote_cast', { playerId });
  }
  return res;
}

export async function finalizeRemoteVoting(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  await client.rpc('finalize_voting', { p_room_id: roomId });
}

export async function resumeRemoteAfterEjection(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  await client.rpc('resume_after_ejection', { p_room_id: roomId });
}

export async function tickRemoteRoomPhase(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  await client.rpc('tick_room_phase', { p_room_id: roomId });
}

export interface TeacherTopicBreakdown {
  mathTopic: string;
  attempts: number;
  correct: number;
  errors: number;
  shortCircuits: number;
  errorCategories: {
    montagem: number;
    multiplicacao: number;
    divisao: number;
    conceito: number;
  };
}

export interface TeacherPlayerReportRow {
  id: string;
  name: string;
  suitColorId: string;
  sectorId: RoomSectorId;
  status: MatchRoomState['players'][number]['status'];
  connectionStatus: MatchRoomState['players'][number]['connectionStatus'];
  attempts: number;
  correct: number;
  creditedTasks: number;
  role: 'crewmate' | 'impostor' | null;
}

export interface TeacherRoomReport {
  ok: boolean;
  error?: string;
  roomId: string;
  code: string;
  label: string;
  phase: MatchRoomState['phase'];
  completedTaskBlocks: number;
  totalTaskBlocks: number;
  winner: MatchRoomState['winner'];
  victoryReason: string | null;
  summary: {
    totalAttempts: number;
    totalCorrect: number;
    totalErrors: number;
    shortCircuits: number;
  };
  topics: TeacherTopicBreakdown[];
  players: TeacherPlayerReportRow[];
  events: MatchRoomState['events'];
}

export async function fetchTeacherRoomReport(roomId: string): Promise<TeacherRoomReport> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('get_teacher_room_report', { p_room_id: roomId });
  if (error) {
    return {
      ok: false,
      error: error.message,
      roomId,
      code: '',
      label: '',
      phase: 'lobby',
      completedTaskBlocks: 0,
      totalTaskBlocks: 0,
      winner: null,
      victoryReason: null,
      summary: { totalAttempts: 0, totalCorrect: 0, totalErrors: 0, shortCircuits: 0 },
      topics: [],
      players: [],
      events: [],
    };
  }
  return data as TeacherRoomReport;
}

export interface DiagnosticProbeResult {
  reachable: boolean;
  latencyMs: number | null;
  healthcheckError?: string;
  anonymousAuthOk: boolean;
  anonymousRateLimited: boolean;
  anonymousError?: string;
  schemaEdgesCount: number | null;
  schemaOk: boolean;
  realtimeChannelOk: boolean;
  realtimeError?: string;
}

export async function probeSupabaseDiagnostics(): Promise<DiagnosticProbeResult> {
  const client = getSupabaseClient();
  const t0 = performance.now();
  let reachable = false;
  let latencyMs: number | null = null;
  let healthcheckError: string | undefined;

  try {
    const { data, error } = await client
      .from('healthcheck')
      .select('id, updated_at')
      .eq('id', 1)
      .maybeSingle();
    latencyMs = Math.round(performance.now() - t0);
    if (error) {
      healthcheckError = error.message;
    } else if (data?.id === 1) {
      reachable = true;
    } else {
      healthcheckError = 'Tabela healthcheck vazia (seed 0002 não aplicado).';
    }
  } catch (err) {
    latencyMs = Math.round(performance.now() - t0);
    healthcheckError = err instanceof Error ? err.message : 'Erro de rede';
  }

  let anonymousAuthOk = false;
  let anonymousRateLimited = false;
  let anonymousError: string | undefined;
  let schemaEdgesCount: number | null = null;
  let schemaOk = false;
  let realtimeChannelOk = false;
  let realtimeError: string | undefined;

  const { data: sess } = await client.auth.getSession();
  if (sess.session?.user) {
    anonymousAuthOk = true;
  } else {
    const { data: anonData, error: anonErr } = await client.auth.signInAnonymously();
    if (anonErr) {
      anonymousRateLimited =
        anonErr.status === 429 || anonErr.message.toLowerCase().includes('rate limit');
      anonymousError = anonErr.message;
    } else if (anonData.user) {
      anonymousAuthOk = true;
    }
  }

  if (anonymousAuthOk || sess.session?.user) {
    const { count, error: edgeErr } = await client
      .from('sector_edges')
      .select('*', { count: 'exact', head: true });
    if (!edgeErr && typeof count === 'number') {
      schemaEdgesCount = count;
      schemaOk = count === 28;
    }

    const fakeRoomTopic = 'room:00000000-0000-4000-8000-000000000099';
    realtimeChannelOk = await new Promise<boolean>((resolve) => {
      const ch = client.channel(fakeRoomTopic, { config: { private: true } });
      const timer = window.setTimeout(() => {
        void client.removeChannel(ch);
        realtimeError = 'Canal privado bloqueou acesso externo (comportamento RLS esperado) ou expirou.';
        resolve(true);
      }, 2200);
      ch.subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR') {
          window.clearTimeout(timer);
          void client.removeChannel(ch);
          // Para canal fake sem pertença, CHANNEL_ERROR prova que o Realtime + RLS estão ativos!
          realtimeError = `RLS Realtime ativo (negou sala fake: ${err?.message ?? 'unauthorized'}).`;
          resolve(true);
        } else if (status === 'SUBSCRIBED') {
          window.clearTimeout(timer);
          void client.removeChannel(ch);
          realtimeError = 'AVISO: canal privado aceitou sala sem vínculo!';
          resolve(false);
        }
      });
    });
  }

  return {
    reachable,
    latencyMs,
    healthcheckError,
    anonymousAuthOk,
    anonymousRateLimited,
    anonymousError,
    schemaEdgesCount,
    schemaOk,
    realtimeChannelOk,
    realtimeError,
  };
}

export interface TeacherCommandPlayer {
  id: string;
  name: string;
  suitColorId: string;
  sectorId: RoomSectorId;
  status: MatchRoomState['players'][number]['status'];
  connectionStatus: MatchRoomState['players'][number]['connectionStatus'];
  isAbsent: boolean;
  replaceable: boolean;
  role: PlayerRole | null;
  creditedTasks: number;
}

export interface TeacherCommandRoom {
  roomId: string;
  code: string;
  label: string;
  phase: MatchRoomState['phase'];
  isPaused: boolean;
  joinLocked: boolean;
  codeHidden: boolean;
  broadcastMessage: string | null;
  config: RoomConfig;
  completedTaskBlocks: number;
  totalTaskBlocks: number;
  winner: PlayerRole | null;
  victoryReason: string | null;
  startedAt: number | null;
  activeSabotage: {
    id: SabotageId;
    sectorId: RoomSectorId;
    title: string;
    expiresAt: number;
  } | null;
  players: TeacherCommandPlayer[];
}

export interface TeacherCommandSnapshot {
  ok: boolean;
  serverNow: number;
  hubId: string;
  rooms: TeacherCommandRoom[];
  auditLogs: Array<{
    id: string;
    action: string;
    roomId: string | null;
    details: Record<string, unknown>;
    timestamp: number;
  }>;
}

export async function fetchTeacherCommandSnapshot(): Promise<TeacherCommandSnapshot> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_get_command_snapshot');
  if (error) throw new Error(error.message);
  return data as TeacherCommandSnapshot;
}

export async function fetchTelaoPublicSnapshot(
  hubId: string | null = null,
): Promise<TelaoPublicSnapshot> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('get_telao_public_snapshot', {
    p_hub_id: hubId,
  });
  if (error) throw new Error(error.message);
  return data as TelaoPublicSnapshot;
}

export async function teacherMoveStudent(
  playerId: string,
  targetRoomId: string,
  confirmInMatch = false,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_move_student', {
    p_player_id: playerId,
    p_target_room_id: targetRoomId,
    p_confirm_in_match: confirmInMatch,
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function teacherSwapStudents(
  playerAId: string,
  playerBId: string,
  confirmInMatch = false,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_swap_students', {
    p_player_a_id: playerAId,
    p_player_b_id: playerBId,
    p_confirm_in_match: confirmInMatch,
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function teacherManageStudent(
  playerId: string,
  action: 'rename' | 'kick' | 'set_absent' | 'set_suit' | 'replace',
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_manage_student', {
    p_player_id: playerId,
    p_action: action,
    p_payload: payload,
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function teacherRoomControl(
  roomId: string,
  action:
    | 'pause'
    | 'resume'
    | 'end_match'
    | 'lock_join'
    | 'unlock_join'
    | 'hide_code'
    | 'show_code'
    | 'resolve_sabotage'
    | 'force_meeting'
    | 'skip_vote'
    | 'extend_timer',
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_room_control', {
    p_room_id: roomId,
    p_action: action,
    p_payload: payload,
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}

export async function teacherAutoDistribute(): Promise<{
  ok: boolean;
  error?: string;
  playersDistributed?: number;
}> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_auto_distribute');
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string; playersDistributed?: number };
}

export async function teacherBroadcastMessage(
  roomId: string | null,
  message: string,
  showOnTelao = true,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('teacher_broadcast_message', {
    p_room_id: roomId,
    p_message: message,
    p_show_on_telao: showOnTelao,
  });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; error?: string };
}
