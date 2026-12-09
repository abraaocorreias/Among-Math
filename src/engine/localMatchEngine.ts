import { areSectorsAdjacent } from '../data/skeldMap';
import { SUIT_COLORS } from '../data/suitColors';
import {
  MODULE_METADATA,
  SABOTAGES_CATALOG,
  TASKS_CATALOG,
} from '../data/tasksCatalog';
import {
  ErrorCategory,
  MatchEventLog,
  MatchRoomState,
  PlayerPublic,
  PlayerSecret,
  RoomConfig,
  RoomSectorId,
  SabotageId,
  TaskAttemptLog,
} from '../types/game';
import {
  CHAT_RATE_LIMIT_MS,
  INITIAL_KILL_IMMUNITY_MS,
  MAX_PLAYERS_HARD,
  MAX_ROOMS,
  MIN_PLAYERS_HARD,
  checkVictory,
  getAllowedImpostorCounts,
  getDefaultImpostorCount,
  tallyVotes,
} from './rules';

export interface EngineResult<T = MatchRoomState> {
  ok: boolean;
  error?: string;
  state?: T;
}

export interface LocalHubState {
  rooms: Record<string, MatchRoomState>;
  roomOrder: string[];
}

const DEMO_NAMES = [
  'Ana Clara',
  'Bruno',
  'Camila',
  'Diego',
  'Eduarda',
  'Felipe',
  'Gabriela',
  'Henrique',
  'Isabela',
  'João Pedro',
  'Larissa',
  'Mateus',
];

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`;
}

function generateRoomCode(existingCodes: Set<string>): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 40; attempt++) {
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += letters[Math.floor(Math.random() * letters.length)];
    }
    const code = `SKD-${suffix}`;
    if (!existingCodes.has(code)) return code;
  }
  return `SKD-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function appendEvent(
  room: MatchRoomState,
  text: string,
  tone: MatchEventLog['tone'],
  now: number,
): MatchEventLog[] {
  const entry: MatchEventLog = {
    id: uid('evt'),
    timestamp: now,
    text,
    tone,
  };
  return [entry, ...room.events].slice(0, 30);
}

export function createInitialHubState(): LocalHubState {
  const hub: LocalHubState = { rooms: {}, roomOrder: [] };
  const created = createRoom(hub, 'Equipe Alfa (Sala 1)');
  if (created.ok && created.hub) {
    return created.hub;
  }
  return hub;
}

export function createRoom(
  hub: LocalHubState,
  label?: string,
): { ok: boolean; error?: string; hub?: LocalHubState; roomId?: string } {
  if (hub.roomOrder.length >= MAX_ROOMS) {
    return {
      ok: false,
      error: `Limite máximo de ${MAX_ROOMS} equipes simultâneas atingido.`,
    };
  }
  const existingCodes = new Set(
    Object.values(hub.rooms).map((r) => r.code.toUpperCase()),
  );
  const code = generateRoomCode(existingCodes);
  const roomId = uid('room');
  const teamIndex = hub.roomOrder.length + 1;
  const defaultConfig: RoomConfig = {
    missionModule: 'completa',
    impostorCount: 1,
    killCooldownSeconds: 35,
    sabotageCooldownSeconds: 60,
    discussionSeconds: 45,
    votingSeconds: 30,
    chatEnabledInMeetings: true,
    revealRoleOnEject: true,
    sabotageCanWin: true,
  };

  const room: MatchRoomState = {
    roomId,
    code,
    label: label?.trim() || `Equipe ${teamIndex}`,
    phase: 'lobby',
    config: defaultConfig,
    players: [],
    secrets: {},
    assignedTaskIds: [...MODULE_METADATA.completa.taskIds],
    completedTaskBlocks: 0,
    totalTaskBlocks: MODULE_METADATA.completa.totalBlocks,
    creditedPlayerTasks: [],
    bodies: [],
    activeSabotage: null,
    meeting: null,
    winner: null,
    victoryReason: null,
    startedAt: null,
    immunityEndsAt: null,
    attemptLogs: [],
    events: [
      {
        id: uid('evt'),
        timestamp: Date.now(),
        text: `Sala ${code} criada e pronta no Lobby.`,
        tone: 'info',
      },
    ],
  };

  return {
    ok: true,
    roomId,
    hub: {
      rooms: { ...hub.rooms, [roomId]: room },
      roomOrder: [...hub.roomOrder, roomId],
    },
  };
}

export function deleteRoom(hub: LocalHubState, roomId: string): LocalHubState {
  const nextRooms = { ...hub.rooms };
  delete nextRooms[roomId];
  return {
    rooms: nextRooms,
    roomOrder: hub.roomOrder.filter((id) => id !== roomId),
  };
}

export function findRoomByCode(
  hub: LocalHubState,
  rawCode: string,
): MatchRoomState | null {
  const normalized = rawCode.trim().toUpperCase();
  return (
    Object.values(hub.rooms).find((r) => r.code.toUpperCase() === normalized) ??
    null
  );
}

export function joinRoom(
  room: MatchRoomState,
  name: string,
  preferredColorId?: string,
): { ok: boolean; error?: string; state?: MatchRoomState; playerId?: string } {
  const cleanName = name.trim();
  if (cleanName.length < 2) {
    return { ok: false, error: 'Informe um nome com pelo menos 2 letras.' };
  }
  if (room.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Esta sala já está em partida. Aguarde a próxima rodada.',
    };
  }
  if (room.players.length >= MAX_PLAYERS_HARD) {
    return {
      ok: false,
      error: `Sala lotada (${MAX_PLAYERS_HARD}/${MAX_PLAYERS_HARD} jogadores).`,
    };
  }
  if (
    room.players.some(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: 'Já existe um jogador com esse nome nesta sala.',
    };
  }

  const usedColors = new Set(room.players.map((p) => p.suitColorId));
  const chosenColor =
    preferredColorId && !usedColors.has(preferredColorId)
      ? preferredColorId
      : (SUIT_COLORS.find((c) => !usedColors.has(c.id))?.id ??
        SUIT_COLORS[room.players.length % SUIT_COLORS.length].id);

  const playerId = uid('plr');
  const newPlayer: PlayerPublic = {
    id: playerId,
    name: cleanName.slice(0, 22),
    suitColorId: chosenColor,
    sectorId: 'cafeteria',
    status: 'alive',
    hasReportedBody: false,
    emergencyCallsUsed: 0,
    completedTaskIds: [],
    fakeTaskIds: [],
  };

  const nextPlayers = [...room.players, newPlayer];
  const recommendedImpostors = getDefaultImpostorCount(nextPlayers.length);

  return {
    ok: true,
    playerId,
    state: {
      ...room,
      players: nextPlayers,
      config: {
        ...room.config,
        impostorCount: recommendedImpostors,
      },
      events: appendEvent(
        room,
        `${newPlayer.name} entrou na equipe.`,
        'info',
        Date.now(),
      ),
    },
  };
}

export function populateDemoPlayers(
  room: MatchRoomState,
  targetCount = 8,
): EngineResult {
  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Só é possível preencher jogadores no Lobby.' };
  }
  let current = room;
  const clampedTarget = Math.min(MAX_PLAYERS_HARD, Math.max(MIN_PLAYERS_HARD, targetCount));
  for (const demoName of DEMO_NAMES) {
    if (current.players.length >= clampedTarget) break;
    const res = joinRoom(current, demoName);
    if (res.ok && res.state) {
      current = res.state;
    }
  }
  return { ok: true, state: current };
}

export function updateRoomConfig(
  room: MatchRoomState,
  patch: Partial<RoomConfig>,
): EngineResult {
  if (room.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Configurações só podem ser alteradas antes de iniciar a partida.',
    };
  }
  const nextConfig: RoomConfig = { ...room.config, ...patch };
  const allowedImpostors = getAllowedImpostorCounts(room.players.length);
  if (!allowedImpostors.includes(nextConfig.impostorCount)) {
    nextConfig.impostorCount = getDefaultImpostorCount(room.players.length);
  }
  const moduleMeta = MODULE_METADATA[nextConfig.missionModule];

  return {
    ok: true,
    state: {
      ...room,
      config: nextConfig,
      assignedTaskIds: [...moduleMeta.taskIds],
      totalTaskBlocks: moduleMeta.totalBlocks,
    },
  };
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function startMatch(
  room: MatchRoomState,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'lobby') {
    return { ok: false, error: 'A partida já foi iniciada.' };
  }
  if (room.players.length < MIN_PLAYERS_HARD) {
    return {
      ok: false,
      error: `Mínimo de ${MIN_PLAYERS_HARD} jogadores exigido para iniciar (atual: ${room.players.length}).`,
    };
  }

  const allowedImpostors = getAllowedImpostorCounts(room.players.length);
  const impostorCount = allowedImpostors.includes(room.config.impostorCount)
    ? room.config.impostorCount
    : getDefaultImpostorCount(room.players.length);

  const shuffledIds = shuffleArray(room.players.map((p) => p.id));
  const impostorSet = new Set(shuffledIds.slice(0, impostorCount));

  const secrets: Record<string, PlayerSecret> = {};
  const resetPlayers: PlayerPublic[] = room.players.map((p) => {
    const isImp = impostorSet.has(p.id);
    secrets[p.id] = {
      role: isImp ? 'impostor' : 'crewmate',
      lastKillAt: null,
      lastSabotageAt: null,
      lastChatAt: null,
    };
    return {
      ...p,
      sectorId: 'cafeteria',
      status: 'alive',
      hasReportedBody: false,
      emergencyCallsUsed: 0,
      completedTaskIds: [],
      fakeTaskIds: [],
    };
  });

  const moduleMeta = MODULE_METADATA[room.config.missionModule];
  return {
    ok: true,
    state: {
      ...room,
      phase: 'role_reveal',
      config: { ...room.config, impostorCount },
      players: resetPlayers,
      secrets,
      assignedTaskIds: [...moduleMeta.taskIds],
      completedTaskBlocks: 0,
      totalTaskBlocks: moduleMeta.totalBlocks,
      creditedPlayerTasks: [],
      bodies: [],
      activeSabotage: null,
      meeting: null,
      winner: null,
      victoryReason: null,
      startedAt: now,
      immunityEndsAt: now + INITIAL_KILL_IMMUNITY_MS,
      attemptLogs: [],
      events: appendEvent(
        room,
        `Partida iniciada (${moduleMeta.label}) com ${resetPlayers.length} jogadores.`,
        'info',
        now,
      ),
    },
  };
}

export function finishRoleReveal(room: MatchRoomState): MatchRoomState {
  if (room.phase !== 'role_reveal') return room;
  return {
    ...room,
    phase: 'playing',
  };
}

export function movePlayerToSector(
  room: MatchRoomState,
  playerId: string,
  targetSector: RoomSectorId,
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Movimentação disponível apenas durante a exploração.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Jogador não encontrado.' };
  if (player.status === 'ejected') {
    return { ok: false, error: 'Jogador ejetado.' };
  }
  if (!areSectorsAdjacent(player.sectorId, targetSector)) {
    return {
      ok: false,
      error: 'Mova-se apenas para setores conectados por corredor.',
    };
  }
  if (player.sectorId === targetSector) return { ok: true, state: room };

  return {
    ok: true,
    state: {
      ...room,
      players: room.players.map((p) =>
        p.id === playerId ? { ...p, sectorId: targetSector } : p,
      ),
    },
  };
}

export function recordTaskAttempt(
  room: MatchRoomState,
  params: {
    playerId: string;
    taskId: string;
    isCorrect: boolean;
    errorCategory?: ErrorCategory;
    shortCircuitDetected?: boolean;
  },
  now = Date.now(),
): MatchRoomState {
  const player = room.players.find((p) => p.id === params.playerId);
  const task = TASKS_CATALOG[params.taskId];
  const secret = room.secrets[params.playerId];
  if (!player || !task || !secret) return room;

  const log: TaskAttemptLog = {
    id: uid('att'),
    playerId: player.id,
    playerName: player.name,
    taskId: task.id,
    taskTitle: task.title,
    mathTopic: task.mathTopic,
    isCorrect: params.isCorrect,
    errorCategory: params.errorCategory,
    shortCircuitDetected: params.shortCircuitDetected,
    timestamp: now,
    asImpostorDisguise: secret.role === 'impostor',
  };

  return {
    ...room,
    attemptLogs: [log, ...room.attemptLogs],
  };
}

export function completeTask(
  room: MatchRoomState,
  playerId: string,
  taskId: string,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Tarefas só podem ser entregues durante a exploração.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  const secret = room.secrets[playerId];
  const task = TASKS_CATALOG[taskId];
  if (!player || !secret || !task) {
    return { ok: false, error: 'Jogador ou tarefa inválida.' };
  }
  if (!room.assignedTaskIds.includes(taskId)) {
    return { ok: false, error: 'Esta tarefa não faz parte da missão atual.' };
  }
  if (player.sectorId !== task.sectorId) {
    return { ok: false, error: 'Você precisa estar no setor da tarefa para concluí-la.' };
  }

  let nextState = recordTaskAttempt(
    room,
    { playerId, taskId, isCorrect: true },
    now,
  );

  // Se for Impostor em modo disfarce: marca visualmente como "disfarce concluído",
  // mas NUNCA incrementa a Barra de Tasks real da tripulação.
  if (secret.role === 'impostor') {
    nextState = {
      ...nextState,
      players: nextState.players.map((p) =>
        p.id === playerId && !p.fakeTaskIds.includes(taskId)
          ? { ...p, fakeTaskIds: [...p.fakeTaskIds, taskId] }
          : p,
      ),
    };
    return { ok: true, state: nextState };
  }

  const alreadyCompletedByPlayer = player.completedTaskIds.includes(taskId);
  const nextPlayers = nextState.players.map((p) =>
    p.id === playerId && !alreadyCompletedByPlayer
      ? { ...p, completedTaskIds: [...p.completedTaskIds, taskId] }
      : p,
  );

  // Calcula blocos preenchidos proporcionalmente ao total de tarefas dos tripulantes
  const crewmateIds = nextPlayers
    .filter((p) => nextState.secrets[p.id]?.role === 'crewmate')
    .map((p) => p.id);

  const key = `${playerId}:${taskId}`;
  const credited = nextState.creditedPlayerTasks.includes(key)
    ? nextState.creditedPlayerTasks
    : [...nextState.creditedPlayerTasks, key];

  const totalCrewTasksPossible = Math.max(
    1,
    crewmateIds.length * nextState.assignedTaskIds.length,
  );
  const ratio = credited.length / totalCrewTasksPossible;
  const nextCompletedBlocks = Math.min(
    nextState.totalTaskBlocks,
    Math.floor(ratio * nextState.totalTaskBlocks + 1e-6),
  );

  const blockAdvanced = nextCompletedBlocks > nextState.completedTaskBlocks;
  let events = nextState.events;
  if (blockAdvanced) {
    events = appendEvent(
      nextState,
      `Barra de Tasks avançou (${nextCompletedBlocks}/${nextState.totalTaskBlocks} blocos verdes)!`,
      'success',
      now,
    );
  }

  const victory = checkVictory(
    nextPlayers,
    nextState.secrets,
    nextCompletedBlocks,
    nextState.totalTaskBlocks,
    false,
  );

  return {
    ok: true,
    state: {
      ...nextState,
      players: nextPlayers,
      creditedPlayerTasks: credited,
      completedTaskBlocks: nextCompletedBlocks,
      events,
      phase: victory ? 'ended' : nextState.phase,
      winner: victory ? victory.winner : nextState.winner,
      victoryReason: victory ? victory.reason : nextState.victoryReason,
    },
  };
}

export function attemptElimination(
  room: MatchRoomState,
  impostorId: string,
  targetId: string,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Eliminações só ocorrem durante a exploração.' };
  }
  const imp = room.players.find((p) => p.id === impostorId);
  const impSecret = room.secrets[impostorId];
  const target = room.players.find((p) => p.id === targetId);
  const targetSecret = room.secrets[targetId];

  if (!imp || !impSecret || impSecret.role !== 'impostor' || imp.status !== 'alive') {
    return { ok: false, error: 'Apenas um Impostor vivo pode eliminar.' };
  }
  if (!target || !targetSecret || target.status !== 'alive') {
    return { ok: false, error: 'Alvo inválido ou já eliminado.' };
  }
  if (targetSecret.role === 'impostor') {
    return { ok: false, error: 'Não é possível eliminar outro Impostor.' };
  }
  if (imp.sectorId !== target.sectorId) {
    return { ok: false, error: 'Você precisa estar no mesmo setor que o alvo.' };
  }
  if (room.immunityEndsAt && now < room.immunityEndsAt) {
    const secs = Math.ceil((room.immunityEndsAt - now) / 1000);
    return {
      ok: false,
      error: `Imunidade inicial ativa! Aguarde ${secs}s antes da primeira eliminação.`,
    };
  }
  if (impSecret.lastKillAt !== null) {
    const elapsed = (now - impSecret.lastKillAt) / 1000;
    if (elapsed < room.config.killCooldownSeconds) {
      const wait = Math.ceil(room.config.killCooldownSeconds - elapsed);
      return {
        ok: false,
        error: `Recarga de eliminação: aguarde ${wait}s.`,
      };
    }
  }

  const nextPlayers = room.players.map((p) =>
    p.id === targetId ? { ...p, status: 'ghost' as const } : p,
  );
  const nextSecrets: Record<string, PlayerSecret> = {
    ...room.secrets,
    [impostorId]: { ...impSecret, lastKillAt: now },
  };
  const body = {
    id: uid('body'),
    victimId: target.id,
    victimName: target.name,
    victimSuitColorId: target.suitColorId,
    sectorId: target.sectorId,
    createdAt: now,
  };

  const victory = checkVictory(
    nextPlayers,
    nextSecrets,
    room.completedTaskBlocks,
    room.totalTaskBlocks,
    false,
  );

  return {
    ok: true,
    state: {
      ...room,
      players: nextPlayers,
      secrets: nextSecrets,
      bodies: [...room.bodies, body],
      events: appendEvent(
        room,
        `Um alerta foi disparado perto de um setor...`,
        'warning',
        now,
      ),
      phase: victory ? 'ended' : room.phase,
      winner: victory ? victory.winner : room.winner,
      victoryReason: victory ? victory.reason : room.victoryReason,
    },
  };
}

export function triggerSabotage(
  room: MatchRoomState,
  impostorId: string,
  sabotageId: SabotageId,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Sabotagens só podem ser acionadas em exploração.' };
  }
  if (room.activeSabotage && !room.activeSabotage.resolved) {
    return { ok: false, error: 'Já existe uma sabotagem ativa na nave.' };
  }
  const imp = room.players.find((p) => p.id === impostorId);
  const impSecret = room.secrets[impostorId];
  if (!imp || !impSecret || impSecret.role !== 'impostor' || imp.status !== 'alive') {
    return { ok: false, error: 'Apenas um Impostor vivo pode sabotar.' };
  }
  if (impSecret.lastSabotageAt !== null) {
    const elapsed = (now - impSecret.lastSabotageAt) / 1000;
    if (elapsed < room.config.sabotageCooldownSeconds) {
      const wait = Math.ceil(room.config.sabotageCooldownSeconds - elapsed);
      return { ok: false, error: `Recarga de sabotagem: aguarde ${wait}s.` };
    }
  }

  const def = SABOTAGES_CATALOG[sabotageId];
  return {
    ok: true,
    state: {
      ...room,
      secrets: {
        ...room.secrets,
        [impostorId]: { ...impSecret, lastSabotageAt: now },
      },
      activeSabotage: {
        id: sabotageId,
        sectorId: def.sectorId,
        title: def.title,
        triggeredByPlayerId: impostorId,
        expiresAt: now + def.durationSeconds * 1000,
        resolved: false,
      },
      events: appendEvent(
        room,
        `ALERTA DE SABOTAGEM: ${def.title}! Tripulantes devem reparar em ${def.durationSeconds}s.`,
        'danger',
        now,
      ),
    },
  };
}

export function resolveSabotage(
  room: MatchRoomState,
  playerId: string,
  now = Date.now(),
): EngineResult {
  if (!room.activeSabotage || room.activeSabotage.resolved) {
    return { ok: false, error: 'Nenhuma sabotagem ativa para desarmar.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.status !== 'alive') {
    return { ok: false, error: 'Apenas Tripulantes vivos podem desarmar sabotagens.' };
  }
  if (player.sectorId !== room.activeSabotage.sectorId) {
    return { ok: false, error: 'Vá até o setor sabotado para realizar o reparo.' };
  }

  return {
    ok: true,
    state: {
      ...room,
      activeSabotage: null,
      events: appendEvent(
        room,
        `${player.name} desarmou a sabotagem (${room.activeSabotage.title})!`,
        'success',
        now,
      ),
    },
  };
}

export function expireSabotageIfNeeded(
  room: MatchRoomState,
  now = Date.now(),
): MatchRoomState {
  if (
    room.phase !== 'playing' ||
    !room.activeSabotage ||
    room.activeSabotage.resolved ||
    !room.config.sabotageCanWin ||
    now < room.activeSabotage.expiresAt
  ) {
    return room;
  }

  const victory = checkVictory(
    room.players,
    room.secrets,
    room.completedTaskBlocks,
    room.totalTaskBlocks,
    true,
  );
  if (!victory) return room;

  return {
    ...room,
    phase: 'ended',
    winner: victory.winner,
    victoryReason: victory.reason,
    events: appendEvent(room, victory.reason, 'danger', now),
  };
}

export function startMeeting(
  room: MatchRoomState,
  callerId: string,
  reason: 'body_report' | 'emergency_button',
  bodyId?: string,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Reunião só pode ser convocada durante a partida.' };
  }
  const caller = room.players.find((p) => p.id === callerId);
  if (!caller || caller.status !== 'alive') {
    return { ok: false, error: 'Fantasmas não podem convocar reuniões.' };
  }

  let victimName: string | undefined;
  if (reason === 'emergency_button') {
    if (caller.sectorId !== 'cafeteria') {
      return {
        ok: false,
        error: 'O botão de emergência fica na Cafeteria.',
      };
    }
    if (caller.emergencyCallsUsed >= 1) {
      return {
        ok: false,
        error: 'Você já utilizou sua Reunião de Emergência nesta partida.',
      };
    }
    if (room.activeSabotage && !room.activeSabotage.resolved) {
      return {
        ok: false,
        error: 'Não é possível apertar o botão durante uma sabotagem ativa. Desarme primeiro!',
      };
    }
  } else {
    const body = room.bodies.find((b) => b.id === bodyId);
    if (!body || body.sectorId !== caller.sectorId) {
      return {
        ok: false,
        error: 'Nenhum colega caído encontrado neste setor para reportar.',
      };
    }
    victimName = body.victimName;
  }

  const discussionMs = room.config.discussionSeconds * 1000;
  const votingMs = room.config.votingSeconds * 1000;

  return {
    ok: true,
    state: {
      ...room,
      phase: 'meeting_discussion',
      bodies: [],
      activeSabotage: null,
      players: room.players.map((p) =>
        p.id === callerId && reason === 'emergency_button'
          ? { ...p, emergencyCallsUsed: p.emergencyCallsUsed + 1, sectorId: 'cafeteria' }
          : p.status === 'alive'
            ? { ...p, sectorId: 'cafeteria' }
            : p,
      ),
      meeting: {
        reason,
        calledByPlayerId: caller.id,
        calledByName: caller.name,
        victimName,
        sectorId: caller.sectorId,
        startedAt: now,
        discussionEndsAt: now + discussionMs,
        votingEndsAt: now + discussionMs + votingMs,
        votes: {},
        chatMessages: [],
      },
      events: appendEvent(
        room,
        reason === 'body_report'
          ? `${caller.name} reportou ${victimName ?? 'um tripulante'}!`
          : `${caller.name} convocou Reunião de Emergência!`,
        'warning',
        now,
      ),
    },
  };
}

export function advanceMeetingToVoting(room: MatchRoomState): MatchRoomState {
  if (room.phase !== 'meeting_discussion' || !room.meeting) return room;
  return {
    ...room,
    phase: 'meeting_voting',
  };
}

export function sendMeetingChat(
  room: MatchRoomState,
  senderId: string,
  text: string,
  now = Date.now(),
): EngineResult {
  if (
    (room.phase !== 'meeting_discussion' && room.phase !== 'meeting_voting') ||
    !room.meeting
  ) {
    return { ok: false, error: 'O chat só é liberado durante reuniões.' };
  }
  if (!room.config.chatEnabledInMeetings) {
    return {
      ok: false,
      error: 'O professor ativou o Modo Discussão Oral (chat desativado).',
    };
  }
  const sender = room.players.find((p) => p.id === senderId);
  const secret = room.secrets[senderId];
  if (!sender || !secret || sender.status !== 'alive') {
    return { ok: false, error: 'Apenas jogadores vivos podem enviar mensagens na reunião.' };
  }
  const clean = text.trim();
  if (!clean) return { ok: false, error: 'Mensagem vazia.' };

  if (secret.lastChatAt !== null && now - secret.lastChatAt < CHAT_RATE_LIMIT_MS) {
    const wait = Math.ceil((CHAT_RATE_LIMIT_MS - (now - secret.lastChatAt)) / 1000);
    return { ok: false, error: `Aguarde ${wait}s antes de enviar outra mensagem.` };
  }

  return {
    ok: true,
    state: {
      ...room,
      secrets: {
        ...room.secrets,
        [senderId]: { ...secret, lastChatAt: now },
      },
      meeting: {
        ...room.meeting,
        chatMessages: [
          ...room.meeting.chatMessages,
          {
            id: uid('msg'),
            senderId: sender.id,
            senderName: sender.name,
            suitColorId: sender.suitColorId,
            text: clean.slice(0, 180),
            timestamp: now,
          },
        ],
      },
    },
  };
}

export function castVote(
  room: MatchRoomState,
  voterId: string,
  target: string | 'skip',
): EngineResult {
  if (room.phase !== 'meeting_voting' || !room.meeting) {
    return { ok: false, error: 'A votação ainda não está aberta.' };
  }
  const voter = room.players.find((p) => p.id === voterId);
  if (!voter || voter.status !== 'alive') {
    return { ok: false, error: 'Apenas jogadores vivos podem votar.' };
  }
  if (target !== 'skip') {
    const targetPlayer = room.players.find((p) => p.id === target);
    if (!targetPlayer || targetPlayer.status !== 'alive') {
      return { ok: false, error: 'Só é possível votar em jogadores vivos.' };
    }
  }

  return {
    ok: true,
    state: {
      ...room,
      meeting: {
        ...room.meeting,
        votes: {
          ...room.meeting.votes,
          [voterId]: target,
        },
      },
    },
  };
}

export function finalizeVoting(
  room: MatchRoomState,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'meeting_voting' || !room.meeting) {
    return { ok: false, error: 'Nenhuma votação ativa.' };
  }

  const aliveIds = room.players
    .filter((p) => p.status === 'alive')
    .map((p) => p.id);

  const result = tallyVotes(room.meeting.votes, aliveIds);

  let nextPlayers = room.players;
  let ejectionReason = 'Ninguém foi ejetado (empate).';
  let ejectedName: string | null = null;
  let revealedRole = null;

  if (result.isSkipMajority) {
    ejectionReason = 'A tripulação decidiu pular a votação. Ninguém foi ejetado.';
  } else if (result.ejectedPlayerId) {
    const ejected = room.players.find((p) => p.id === result.ejectedPlayerId);
    if (ejected) {
      ejectedName = ejected.name;
      revealedRole = room.config.revealRoleOnEject
        ? room.secrets[ejected.id]?.role ?? null
        : null;
      nextPlayers = room.players.map((p) =>
        p.id === ejected.id ? { ...p, status: 'ejected' as const } : p,
      );
      ejectionReason = revealedRole
        ? `${ejected.name} foi ejetado! Papel revelado: ${revealedRole === 'impostor' ? 'IMPOSTOR' : 'TRIPULANTE'}.`
        : `${ejected.name} foi ejetado! (Papéis ocultos até o fim.)`;
    }
  }

  return {
    ok: true,
    state: {
      ...room,
      phase: 'ejection',
      players: nextPlayers,
      meeting: {
        ...room.meeting,
        ejectionResult: {
          ejectedPlayerId: result.ejectedPlayerId,
          ejectedPlayerName: ejectedName,
          revealedRole,
          reasonText: ejectionReason,
        },
      },
      events: appendEvent(room, ejectionReason, 'info', now),
    },
  };
}

export function resumeAfterEjection(
  room: MatchRoomState,
  now = Date.now(),
): MatchRoomState {
  if (room.phase !== 'ejection') return room;

  const victory = checkVictory(
    room.players,
    room.secrets,
    room.completedTaskBlocks,
    room.totalTaskBlocks,
    false,
  );

  if (victory) {
    return {
      ...room,
      phase: 'ended',
      meeting: null,
      winner: victory.winner,
      victoryReason: victory.reason,
      events: appendEvent(room, victory.reason, 'info', now),
    };
  }

  return {
    ...room,
    phase: 'playing',
    meeting: null,
  };
}

export function resetRoomToLobby(room: MatchRoomState): MatchRoomState {
  const moduleMeta = MODULE_METADATA[room.config.missionModule];
  return {
    ...room,
    phase: 'lobby',
    players: room.players.map((p) => ({
      ...p,
      sectorId: 'cafeteria',
      status: 'alive',
      hasReportedBody: false,
      emergencyCallsUsed: 0,
      completedTaskIds: [],
      fakeTaskIds: [],
    })),
    secrets: {},
    assignedTaskIds: [...moduleMeta.taskIds],
    completedTaskBlocks: 0,
    totalTaskBlocks: moduleMeta.totalBlocks,
    creditedPlayerTasks: [],
    bodies: [],
    activeSabotage: null,
    meeting: null,
    winner: null,
    victoryReason: null,
    startedAt: null,
    immunityEndsAt: null,
    events: appendEvent(
      room,
      'Sala reiniciada para o Lobby.',
      'info',
      Date.now(),
    ),
  };
}
